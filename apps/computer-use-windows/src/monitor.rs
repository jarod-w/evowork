use crate::{native, state::*};
use evowork_computer_use::{interrupt_key, interrupt_pointer, pointer_delta, PointerEvent};
use std::{
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicU8, AtomicUsize, Ordering::SeqCst},
        mpsc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use windows::{
    core::{w, HSTRING},
    Win32::{
        Foundation::*,
        System::{LibraryLoader::GetModuleHandleW, RemoteDesktop::*},
        UI::{
            Shell::{DefSubclassProc, SetWindowSubclass},
            WindowsAndMessaging::*,
        },
    },
};

static CANCELLED: AtomicU8 = AtomicU8::new(0);
static PAUSED: AtomicBool = AtomicBool::new(false);
static POINTER: AtomicBool = AtomicBool::new(false);
static LAST_POINT: AtomicU64 = AtomicU64::new(0);
static PHYSICAL: AtomicU64 = AtomicU64::new(0);
fn pack((x, y): (i32, i32)) -> u64 {
    (x as u32 as u64) << 32 | y as u32 as u64
}
fn unpack(p: u64) -> (i32, i32) {
    ((p >> 32) as i32, p as i32)
}
static FOREGROUND: AtomicUsize = AtomicUsize::new(0);
static OWNER: AtomicUsize = AtomicUsize::new(0);
static FRAME: Mutex<Option<Window>> = Mutex::new(None);
static BUSY: AtomicBool = AtomicBool::new(false);
pub fn busy(value: bool) {
    BUSY.store(value, SeqCst);
}
pub fn stop() {
    let _ = CANCELLED.compare_exchange(0, 1, SeqCst, SeqCst);
}
pub fn check() -> Res<()> {
    match CANCELLED.load(SeqCst) {
        0 => Ok(()),
        2 => Err("SCREEN_LOCKED"),
        _ => Err("USER_STOPPED"),
    }
}
pub fn guard() -> Res<()> {
    check()?;
    if !native::local_desktop() {
        CANCELLED.store(2, SeqCst);
        return Err("SCREEN_LOCKED");
    }
    Ok(())
}
pub fn owner() -> HWND {
    HWND(OWNER.load(SeqCst) as _)
}
pub fn pause() {
    PAUSED.store(true, SeqCst);
    FOREGROUND.store(0, SeqCst);
    *FRAME.lock().unwrap() = None;
}
// 切换目标期间只解除旧窗口的前台约束。只有宿主在等用户审批时才能暂停真人输入检测。
pub fn prepare() -> Res<()> {
    guard()?;
    FOREGROUND.store(0, SeqCst);
    *FRAME.lock().unwrap() = None;
    PAUSED.store(false, SeqCst);
    if OWNER.load(SeqCst) == 0 {
        let (tx, rx) = mpsc::sync_channel(1);
        thread::spawn(move || unsafe {
            if run(tx).is_err() {
                stop();
                terminate();
            }
        });
        rx.recv_timeout(Duration::from_secs(1)).map_err(|_| DENY)?;
    }
    guard()
}
pub fn activate(hwnd: HWND, win: &Window, background: bool) -> Res<()> {
    guard()?;
    let foreground = unsafe { GetForegroundWindow() };
    if foreground.is_invalid() || (!background && foreground != hwnd) {
        return Err(STALE);
    }
    FOREGROUND.store(foreground.0 as usize, SeqCst);
    *FRAME.lock().unwrap() = Some(win.clone());
    PAUSED.store(false, SeqCst);
    check()
}

pub struct Pointer;
impl Pointer {
    pub fn begin() -> Res<Self> {
        let mut point = POINT::default();
        unsafe { GetCursorPos(&mut point) }.map_err(|_| DENY)?;
        LAST_POINT.store(pack((point.x, point.y)), SeqCst);
        PHYSICAL.store(0, SeqCst);
        POINTER.store(true, SeqCst);
        Ok(Self)
    }
}
impl Drop for Pointer {
    fn drop(&mut self) {
        POINTER.store(false, SeqCst);
    }
}

unsafe extern "system" fn keyboard(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && matches!(w.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN) {
        let k = &*(l.0 as *const KBDLLHOOKSTRUCT);
        if (!PAUSED.load(SeqCst) || k.vkCode == 0x1b) && interrupt_key(k.vkCode as u16, k.flags.0) {
            stop();
        }
    }
    CallNextHookEx(None, code, w, l)
}
unsafe extern "system" fn mouse(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && !PAUSED.load(SeqCst) {
        let m = &*(l.0 as *const MSLLHOOKSTRUCT);
        let event = if w.0 as u32 == WM_MOUSEMOVE {
            if !POINTER.load(SeqCst) {
                return CallNextHookEx(None, code, w, l);
            }
            let position = (m.pt.x, m.pt.y);
            let previous = unpack(LAST_POINT.swap(pack(position), SeqCst));
            let delta = pointer_delta(previous, position, unpack(PHYSICAL.load(SeqCst)), m.flags);
            PHYSICAL.store(pack(delta), SeqCst);
            PointerEvent::Move {
                origin: Some((0, 0)),
                position: delta,
            }
        } else {
            PointerEvent::ClickOrWheel
        };
        if interrupt_pointer(event, m.flags) {
            stop();
        }
    }
    CallNextHookEx(None, code, w, l)
}

struct Hooks(HHOOK, HHOOK);
impl Hooks {
    unsafe fn install() -> Res<Self> {
        let module = GetModuleHandleW(None).map_err(|_| DENY)?;
        let k = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard), module, 0).map_err(|_| DENY)?;
        let m = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse), module, 0).map_err(|_| {
            let _ = UnhookWindowsHookEx(k);
            DENY
        })?;
        Ok(Self(k, m))
    }
}
impl Drop for Hooks {
    fn drop(&mut self) {
        unsafe {
            let a = UnhookWindowsHookEx(self.0);
            let b = UnhookWindowsHookEx(self.1);
            if a.is_err() || b.is_err() {
                stop()
            }
        }
    }
}

unsafe fn overlay(bar: bool) -> Res<HWND> {
    let mut style = WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOPMOST | WS_EX_TOOLWINDOW;
    if !bar {
        style |= WS_EX_TRANSPARENT;
    }
    let window = CreateWindowExW(
        style,
        w!("STATIC"),
        w!(""),
        WS_POPUP | WINDOW_STYLE(if bar { 1 } else { 4 }),
        0,
        0,
        1,
        1,
        None,
        None,
        None,
        None,
    )
    .map_err(|_| DENY)?;
    SetLayeredWindowAttributes(window, COLORREF(0), if bar { 245 } else { 150 }, LWA_ALPHA)
        .map_err(|_| DENY)?;
    SetWindowDisplayAffinity(window, WDA_EXCLUDEFROMCAPTURE).map_err(|_| DENY)?;
    Ok(window)
}
unsafe fn draw(views: &[HWND; 5], window: Option<&Window>) -> Res<()> {
    let Some(win) = window else {
        for hwnd in views {
            let _ = ShowWindow(*hwnd, SW_HIDE);
        }
        return Ok(());
    };
    let (x, y, w, h) = (win.x, win.y, win.width, win.height);
    let label = HSTRING::from("EvoWork 正在操作  ·  点击停止或按 Esc");
    SetWindowTextW(views[0], &label).map_err(|_| DENY)?;
    for (hwnd, (x, y, w, h)) in views.iter().zip([
        (
            x + (w - 320).max(0) / 2,
            if y >= 32 { y - 30 } else { y },
            320,
            28,
        ),
        (x - 3, y - 3, w + 6, 3),
        (x - 3, y + h, w + 6, 3),
        (x - 3, y, 3, h),
        (x + w, y, 3, h),
    ]) {
        SetWindowPos(
            *hwnd,
            HWND_TOPMOST,
            x,
            y,
            w,
            h,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        )
        .map_err(|_| DENY)?;
    }
    Ok(())
}
// WTS 消息可以直接送达窗口过程，不能只检查 PeekMessage 返回的排队消息。
unsafe extern "system" fn bar_proc(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    match msg {
        WM_WTSSESSION_CHANGE
            if matches!(
                w.0 as u32,
                WTS_SESSION_LOCK
                    | WTS_CONSOLE_DISCONNECT
                    | WTS_REMOTE_DISCONNECT
                    | WTS_SESSION_LOGOFF
            ) =>
        {
            CANCELLED.store(2, SeqCst);
        }
        WM_CLOSE | WM_LBUTTONDOWN => {
            stop();
            return LRESULT(0);
        }
        _ => {}
    }
    DefSubclassProc(hwnd, msg, w, l)
}

unsafe fn pump_messages() {
    let mut msg = MSG::default();
    while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
        if msg.message == WM_QUIT || msg.message == WM_CLOSE {
            stop()
        }
        let _ = DispatchMessageW(&msg);
    }
}
unsafe fn run(ready: mpsc::SyncSender<()>) -> Res<()> {
    let views = [
        overlay(true)?,
        overlay(false)?,
        overlay(false)?,
        overlay(false)?,
        overlay(false)?,
    ];
    if !SetWindowSubclass(views[0], Some(bar_proc), 1, 0).as_bool() {
        return Err(DENY);
    }
    WTSRegisterSessionNotification(views[0], NOTIFY_FOR_THIS_SESSION).map_err(|_| DENY)?;
    let mut hooks = Hooks::install()?;
    OWNER.store(views[0].0 as usize, SeqCst);
    ready.send(()).map_err(|_| DENY)?;
    let mut last = None;
    let mut since = Instant::now();
    loop {
        pump_messages();
        if !native::local_desktop() {
            CANCELLED.store(2, SeqCst);
        }
        let expected = FOREGROUND.load(SeqCst);
        if !PAUSED.load(SeqCst) && expected != 0 && GetForegroundWindow().0 as usize != expected {
            stop()
        }
        if check().is_err() {
            break;
        }
        let next = FRAME.lock().unwrap().clone();
        if next != last {
            draw(&views, next.as_ref())?;
            last = next;
        }
        // 先安装再卸下，旧钩子已被系统移除时按中断处理。
        if since.elapsed() > Duration::from_millis(250) {
            let replacement = Hooks::install()?;
            drop(std::mem::replace(&mut hooks, replacement));
            since = Instant::now();
        }
        thread::sleep(Duration::from_millis(12));
    }
    drop(hooks);
    let _ = draw(&views, None);
    let _ = WTSUnRegisterSessionNotification(views[0]);
    terminate()
}
fn terminate() -> ! {
    let _ = crate::input::release_drag();
    // 停止条也是剪贴板所有者。恢复线程 EmptyClipboard 会同步通知它，不能在此线程等待恢复锁。
    // 协议线程等待恢复并写完中断帧后才会清除 BUSY。
    while BUSY.load(SeqCst) {
        unsafe { pump_messages() }
        thread::sleep(Duration::from_millis(10));
    }
    std::process::exit(if CANCELLED.load(SeqCst) == 2 { 24 } else { 23 })
}
