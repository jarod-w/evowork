// 仅在测试二进制中编译。只使用本进程创建的合成窗口，不接受外部 HWND。
#[cfg(windows)]
mod desktop {
    use crate::{apps, capture, state, uia};
    use std::{sync::mpsc, thread, time::Duration};
    use windows::{
        core::w,
        Win32::{
            Foundation::*, Graphics::Gdi::UpdateWindow, System::WinRT::*,
            UI::WindowsAndMessaging::*,
        },
    };

    // UIA 客户端使用独立 MTA 线程，界面线程持续泵消息。
    #[test]
    fn local_window_cache_and_capture() {
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || unsafe {
            let hwnd = CreateWindowExW(
                WS_EX_NOACTIVATE,
                w!("STATIC"),
                w!("EvoWork UIA test"),
                WS_OVERLAPPEDWINDOW | WS_VISIBLE,
                60,
                60,
                360,
                180,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            let button = CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                w!("BUTTON"),
                w!("Probe"),
                WS_CHILD | WS_VISIBLE,
                10,
                10,
                120,
                36,
                hwnd,
                None,
                None,
                None,
            )
            .unwrap();
            CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                w!("EDIT"),
                w!("synthetic"),
                WS_CHILD | WS_VISIBLE | WINDOW_STYLE(ES_PASSWORD as u32),
                10,
                55,
                180,
                32,
                hwnd,
                None,
                None,
                None,
            )
            .unwrap();
            let _ = UpdateWindow(hwnd);
            tx.send((hwnd.0 as usize, button.0 as usize)).unwrap();
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                if msg.message == WM_CLOSE && msg.hwnd == hwnd {
                    break;
                }
                let _ = DispatchMessageW(&msg);
            }
            let _ = DestroyWindow(hwnd);
        });
        let (addr, button) = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || unsafe {
            let hwnd = HWND(addr as _);
            RoInitialize(RO_INIT_MULTITHREADED).unwrap();
            let mut r = RECT::default();
            GetWindowRect(hwnd, &mut r).unwrap();
            let (w, h) = (r.right - r.left, r.bottom - r.top);
            let win = state::Window {
                app: "probe".into(),
                window_id: addr.to_string(),
                x: r.left,
                y: r.top,
                width: w,
                height: h,
                scale: 1.0,
                process_id: apps::pid(hwnd),
                born: 0,
                location: None,
            };
            let text = {
                let ui = uia::create().unwrap();
                let view = uia::read(&ui, hwnd, &win, None).unwrap();
                assert!(view.sensitive());
                let id_for = |needle: &str| {
                    let row = view
                        .tree
                        .text
                        .lines()
                        .position(|line| line.contains(needle))
                        .unwrap();
                    serde_json::json!({"element_index":view.tree.ids[row]})
                };
                let password = id_for("passwordField");
                let click = id_for("Probe");
                let reread = || uia::read(&ui, hwnd, &win, Some(&view.tree.slots)).unwrap();
                let current = reread();
                assert!(matches!(
                    current.target(&ui, &view, &win, &password),
                    Err(state::DENY)
                ));
                let target = current.target(&ui, &view, &win, &click).unwrap().unwrap();
                target.check_live(&win).unwrap();
                SetWindowTextW(HWND(button as _), w!("Changed")).unwrap();
                assert_eq!(target.check_live(&win), Err(state::STALE));
                assert!(matches!(
                    reread().target(&ui, &view, &win, &click),
                    Err(state::STALE)
                ));
                view.tree.text
            };
            let print = capture::print(hwnd, w, h)
                .and_then(|pixels| state::image(w, h, pixels))
                .is_ok();
            let capture = capture::wgc(hwnd, w, h)
                .ok()
                .flatten()
                .is_some_and(|p| state::image(w, h, p).is_ok());
            RoUninitialize();
            let _ = tx.send((text, print, capture));
        });
        let results = rx.recv_timeout(Duration::from_secs(5));
        unsafe {
            let _ = PostMessageW(HWND(addr as _), WM_CLOSE, WPARAM(0), LPARAM(0));
        }
        let (text, print, capture) = results.expect("原生探针超时");
        assert!(text.contains("Probe") && text.contains("Invoke"));
        assert!(text.contains("passwordField") && !text.contains("synthetic"));
        assert!(print, "PrintWindow 未返回有效像素");
        assert!(capture, "WGC 未取得有效帧");
    }
}
