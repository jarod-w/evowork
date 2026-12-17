use crate::{monitor, state::*};
use std::{mem::size_of, thread, time::Duration};
use windows::{
    core::w,
    Win32::{
        Foundation::*,
        System::{DataExchange::*, Memory::*, Ole::CF_UNICODETEXT},
    },
};

const LIMIT: usize = 16 * 1024 * 1024;
// 只覆盖原剪贴板可能被替换的时间。取消时不等被阻塞的 UIA，只等恢复线程收尾。
static TEMPORARY: std::sync::Mutex<()> = std::sync::Mutex::new(());
pub fn wait_for_restore() {
    let start = std::time::Instant::now();
    while TEMPORARY.try_lock().is_err() && start.elapsed() < Duration::from_millis(600) {
        thread::sleep(Duration::from_millis(5));
    }
}
struct Allocation {
    format: u32,
    memory: HGLOBAL,
}
impl Drop for Allocation {
    fn drop(&mut self) {
        if !self.memory.is_invalid() {
            unsafe {
                let _ = GlobalFree(self.memory);
            }
        }
    }
}
impl Allocation {
    unsafe fn new(format: u32, bytes: &[u8]) -> Res<Self> {
        if format == 0 || bytes.is_empty() {
            return Err(DENY);
        }
        let item = Self {
            format,
            memory: GlobalAlloc(GHND, bytes.len()).map_err(|_| DENY)?,
        };
        let dest = GlobalLock(item.memory);
        if dest.is_null() {
            return Err(DENY);
        }
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), dest.cast(), bytes.len());
        let _ = GlobalUnlock(item.memory);
        Ok(item)
    }
    unsafe fn transfer(&mut self) -> Res<()> {
        SetClipboardData(self.format, HANDLE(self.memory.0)).map_err(|_| DENY)?;
        self.memory = HGLOBAL::default();
        Ok(())
    }
}
struct Open;
impl Drop for Open {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
        }
    }
}
impl Open {
    unsafe fn acquire() -> Res<Self> {
        if monitor::owner().is_invalid() {
            return Err(DENY);
        }
        for _ in 0..20 {
            if OpenClipboard(monitor::owner()).is_ok() {
                return Ok(Self);
            }
            thread::sleep(Duration::from_millis(10));
        }
        Err(DENY)
    }
    unsafe fn snapshot(&self) -> Res<Vec<Allocation>> {
        let mut format = 0;
        let mut items = vec![];
        let mut total = 0usize;
        loop {
            SetLastError(ERROR_SUCCESS);
            format = EnumClipboardFormats(format);
            if format == 0 {
                if GetLastError() != ERROR_SUCCESS {
                    return Err(DENY);
                }
                break;
            }
            // GDI、所有者显示和私有句柄不能当作 HGLOBAL 复制。此时不清空剪贴板。
            if matches!(
                format,
                2 | 3 | 9 | 14 | 0x80 | 0x82 | 0x83 | 0x8e | 0x200..=0x3ff
            ) {
                return Err(DENY);
            }
            let data = HGLOBAL(GetClipboardData(format).map_err(|_| DENY)?.0);
            let n = GlobalSize(data);
            total = total.checked_add(n).ok_or(DENY)?;
            if n == 0 || total > LIMIT {
                return Err(DENY);
            }
            let ptr = GlobalLock(data);
            if ptr.is_null() {
                return Err(DENY);
            }
            let copy = Allocation::new(format, std::slice::from_raw_parts(ptr.cast(), n));
            let _ = GlobalUnlock(data);
            items.push(copy?);
        }
        if CountClipboardFormats() != items.len() as i32 {
            return Err(DENY);
        }
        Ok(items)
    }
    unsafe fn replace(&self, items: &mut [Allocation], protect: bool) -> Res<()> {
        EmptyClipboard().map_err(|_| DENY)?;
        let mut result = Ok(());
        for item in items {
            if item.transfer().is_err() {
                if protect {
                    return Err(DENY);
                }
                result = Err(DENY)
            }
        }
        result
    }
}
unsafe fn protected_text(text: &str) -> Res<Vec<Allocation>> {
    let units = text.encode_utf16().chain([0]).collect::<Vec<_>>();
    let bytes =
        std::slice::from_raw_parts(units.as_ptr().cast::<u8>(), units.len() * size_of::<u16>());
    let mut items = vec![];
    for name in [
        w!("ExcludeClipboardContentFromMonitorProcessing"),
        w!("CanIncludeInClipboardHistory"),
        w!("CanUploadToCloudClipboard"),
    ] {
        items.push(Allocation::new(
            RegisterClipboardFormatW(name),
            &0u32.to_le_bytes(),
        )?);
    }
    items.push(Allocation::new(CF_UNICODETEXT.0 as u32, bytes)?);
    Ok(items)
}

fn owns(sequence: u32) -> bool {
    unsafe {
        clipboard_unchanged(
            sequence,
            GetClipboardSequenceNumber(),
            GetClipboardOwner().ok() == Some(monitor::owner()),
        )
    }
}

// UIA 复核焦点可能挂起。独立线程持有原始格式，即使主线程未能发出 Ctrl+V 也会恢复。
pub fn paste(text: &str, send: impl FnOnce(&dyn Fn() -> Res<()>) -> Res<()>) -> Res<()> {
    use std::{sync::mpsc, time::Instant};
    let (ready, receive) = mpsc::channel();
    let (done, wait) = mpsc::channel();
    thread::scope(|scope| {
        let backup = scope.spawn(move || unsafe {
            let mut temp = protected_text(text)?;
            let clip = Open::acquire()?;
            let mut saved = clip.snapshot()?;
            let _temporary = TEMPORARY.lock().map_err(|_| DENY)?;
            monitor::guard()?;
            if let Err(error) = clip.replace(&mut temp, true) {
                clip.replace(&mut saved, false)?;
                return Err(error);
            }
            let sequence = GetClipboardSequenceNumber();
            if sequence == 0 {
                clip.replace(&mut saved, false)?;
                return Err(DENY);
            }
            drop(clip);
            let _ = ready.send((sequence, Instant::now()));
            let start = Instant::now();
            let sent = loop {
                match wait.recv_timeout(Duration::from_millis(10)) {
                    Ok(value) => break value,
                    Err(mpsc::RecvTimeoutError::Disconnected) => break false,
                    Err(_)
                        if monitor::check().is_err()
                            || start.elapsed() >= Duration::from_millis(350) =>
                    {
                        break false
                    }
                    Err(_) => {}
                }
            };
            if sent {
                thread::sleep(Duration::from_millis(120));
            }
            let clip = Open::acquire()?;
            if owns(sequence) {
                clip.replace(&mut saved, false)?;
            }
            Ok(())
        });
        let result = match receive.recv() {
            Ok((sequence, start)) => send(&|| {
                monitor::guard()?;
                if start.elapsed() >= Duration::from_millis(300) || !owns(sequence) {
                    return Err(STALE);
                }
                Ok(())
            }),
            Err(_) => Err(DENY),
        };
        let _ = done.send(result.is_ok());
        backup.join().map_err(|_| INTERNAL)??;
        result
    })
}

#[test]
fn text_has_three_exclusion_formats() {
    let items = unsafe { protected_text("合成文本").unwrap() };
    assert_eq!(items.len(), 4);
    assert!(items[..3].iter().all(|x| x.format >= 0xc000));
    assert_eq!(items[3].format, CF_UNICODETEXT.0 as u32);
}
