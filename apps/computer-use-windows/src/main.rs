#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod apps;
#[cfg(windows)]
mod capture;
#[cfg(windows)]
mod clipboard;
#[cfg(windows)]
mod input;
#[cfg(windows)]
mod monitor;
#[cfg(windows)]
mod native;
#[cfg(windows)]
mod uia;
#[cfg(windows)]
use evowork_computer_use::state;
#[cfg(windows)]
mod driver;
#[cfg(windows)]
mod launch;
#[cfg(test)]
mod probe;
#[cfg(any(windows, test))]
mod protocol;
#[cfg(windows)]
mod trust;

#[cfg(windows)]
fn main() {
    use windows::Win32::UI::HiDpi::*;
    unsafe {
        use windows::Win32::System::Diagnostics::Debug::*;
        use windows::Win32::System::LibraryLoader::{
            SetDefaultDllDirectories, LOAD_LIBRARY_SEARCH_SYSTEM32,
        };
        if SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32).is_err() {
            return;
        }
        let _ =
            SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
        if SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).is_err() {
            return;
        }
    }
    use serde_json::Value;
    use std::{
        io::{self, Read},
        sync::mpsc,
        thread,
        time::Duration,
    };
    use windows::Win32::System::WinRT::*;
    let mode = std::env::args_os().nth(1);
    if mode.as_deref() == Some("--broker".as_ref()) {
        std::process::exit(launch::broker().unwrap_or(1) as i32);
    }
    let host = if mode.as_deref() == Some("--worker".as_ref()) {
        launch::worker().ok()
    } else {
        None
    };
    let (tx, rx) = mpsc::sync_channel::<(String, Value)>(1);
    let (reply, receive) = mpsc::sync_channel(1);
    // UIA 对象始终留在同一个 MTA 线程。被目标程序卡住时丢弃整次会话。
    thread::spawn(move || {
        let initialized = unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_ok();
        let mut driver = driver::Driver::default();
        while let Ok((method, params)) = rx.recv() {
            let result = if method == "health" {
                let mut value = native::health();
                value["trustedHost"] = host.is_some().into();
                Ok(value)
            } else if !initialized || native::integrity() != Some("medium") {
                Err(state::DENY)
            } else if method == "secure_pipe" {
                host.ok_or(state::DENY)
                    .and_then(|pid| {
                        state::arg(&params, "name").and_then(|name| launch::secure_pipe(pid, name))
                    })
                    .map(|()| Value::Bool(true))
            } else {
                driver.handle(&method, &params)
            };
            if reply.send(result).is_err() {
                break;
            }
        }
        drop(driver);
        if initialized {
            unsafe { RoUninitialize() }
        }
    });
    // 宿主关闭输入流时，即使 UIA 正阻塞也要令后续注入失效。
    let (write, read) = mpsc::sync_channel(2);
    thread::spawn(move || {
        let mut stdin = io::stdin().lock();
        let mut buf = [0; 8192];
        while let Ok(n) = stdin.read(&mut buf) {
            if n == 0 || write.send(buf[..n].to_vec()).is_err() {
                break;
            }
        }
        if host.is_some() {
            monitor::stop();
        }
    });
    struct Stream(mpsc::Receiver<Vec<u8>>, io::Cursor<Vec<u8>>);
    impl Read for Stream {
        fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
            if self.1.position() as usize == self.1.get_ref().len() {
                let Ok(next) = self.0.recv() else {
                    return Ok(0);
                };
                self.1 = io::Cursor::new(next);
            }
            self.1.read(bytes)
        }
    }
    let input = Stream(read, io::Cursor::new(vec![]));
    let _ = protocol::serve(
        input,
        io::stdout().lock(),
        host.is_some(),
        |method, params| {
            monitor::busy(true);
            tx.send((method.to_owned(), params.clone()))
                .map_err(|_| state::INTERNAL)?;
            let timeout = match method {
                "get_app_state" | "inspect_action" => 5,
                "launch_app" => 20,
                _ => 10,
            };
            let result = protocol::wait_for_reply(&receive, Duration::from_secs(timeout), || {
                monitor::check()?;
                if uia::read_expired() {
                    return Err("TIMEOUT");
                }
                Ok(())
            });
            if matches!(result, Err("TIMEOUT" | "USER_STOPPED" | "SCREEN_LOCKED")) {
                monitor::stop();
                let _ = input::release_drag();
                clipboard::wait_for_restore();
            }

            result
        },
    );
    monitor::stop();
    let _ = input::release_drag();
}

#[cfg(not(windows))]
fn main() {
    std::process::exit(1);
}
