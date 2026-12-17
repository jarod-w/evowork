use crate::{
    apps, clipboard, monitor,
    state::*,
    uia::{self, Node},
};
use evowork_computer_use::virtual_keys;
use serde_json::Value;
use std::{mem::size_of, thread, time::Duration};
use windows::Win32::{
    Foundation::*,
    UI::{Accessibility::IUIAutomation, Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};

static DRAG: std::sync::Mutex<bool> = std::sync::Mutex::new(false);
pub fn release_drag() -> Res<()> {
    let mut held = DRAG.lock().map_err(|_| DENY)?;
    if *held {
        send(&[mouse(MOUSEEVENTF_LEFTUP, 0, 0, 0)])?;
        *held = false;
    }
    Ok(())
}
fn key(code: u16, unicode: bool, up: bool) -> INPUT {
    let mut flags = if unicode {
        KEYEVENTF_UNICODE
    } else if matches!(code, 0x21..=0x28 | 0x2e) {
        KEYEVENTF_EXTENDEDKEY
    } else {
        KEYBD_EVENT_FLAGS(0)
    };
    if up {
        flags |= KEYEVENTF_KEYUP
    }
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(if unicode { 0 } else { code }),
                wScan: if unicode { code } else { 0 },
                dwFlags: flags,
                ..Default::default()
            },
        },
    }
}
fn mouse(flags: MOUSE_EVENT_FLAGS, data: i32, x: i32, y: i32) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 {
            mi: MOUSEINPUT {
                dx: x,
                dy: y,
                mouseData: data as u32,
                dwFlags: flags,
                ..Default::default()
            },
        },
    }
}
fn send(events: &[INPUT]) -> Res<()> {
    if unsafe { SendInput(events, size_of::<INPUT>() as i32) } as usize == events.len() {
        Ok(())
    } else {
        Err(DENY)
    }
}
fn modifiers_clear() -> Res<()> {
    monitor::check()?;
    for k in [VK_LWIN, VK_RWIN, VK_MENU, VK_CONTROL, VK_SHIFT] {
        if unsafe { GetAsyncKeyState(k.0 as i32) } < 0 {
            return Err(DENY);
        }
    }
    Ok(())
}
fn paired(down: &[INPUT], up: &[INPUT]) -> Res<()> {
    modifiers_clear()?;
    let events = [down, up].concat();
    let sent = unsafe { SendInput(&events, size_of::<INPUT>() as i32) } as usize;
    if sent == events.len() {
        return Ok(());
    }
    // 部分注入时只释放本次成功按下且尚未松开的键。
    if sent > 0 {
        let _ = send(unreleased(up, sent));
    }
    Err(DENY)
}
fn chord(name: &str) -> Res<()> {
    let keys = virtual_keys(name).ok_or(DENY)?;
    let down = keys
        .iter()
        .map(|k| key(*k, false, false))
        .collect::<Vec<_>>();
    let up = keys
        .iter()
        .rev()
        .map(|k| key(*k, false, true))
        .collect::<Vec<_>>();
    paired(&down, &up)
}

pub struct Target<'a> {
    pub hwnd: HWND,
    pub win: &'a Window,
    pub ui: &'a IUIAutomation,
    pub node: Option<&'a Node>,
    pub background: bool,
    pub shot: bool,
}
impl Target<'_> {
    fn guard(&self, hardware: bool) -> Res<()> {
        monitor::guard()?;
        let h = self.hwnd;
        unsafe {
            let mut rect = RECT::default();
            GetWindowRect(h, &mut rect).map_err(|_| STALE)?;
            if apps::pid(h) != self.win.process_id
                || IsIconic(h).as_bool()
                || !IsWindowVisible(h).as_bool()
                || (
                    rect.left,
                    rect.top,
                    rect.right - rect.left,
                    rect.bottom - rect.top,
                ) != (self.win.x, self.win.y, self.win.width, self.win.height)
                || windows::Win32::UI::HiDpi::GetDpiForWindow(h) as f64 / 96. != self.win.scale
                || ((hardware || !self.background) && GetForegroundWindow() != h)
            {
                return Err(STALE);
            }
            if let Some(n) = self.node {
                n.check_live(self.win)?;
            }
            if hardware {
                if self.background {
                    return Err(DENY);
                }
                modifiers_clear()?;
            }
        }
        monitor::guard()?;
        if (hardware || !self.background) && unsafe { GetForegroundWindow() } != h {
            return Err(STALE);
        }
        Ok(())
    }
    fn keyboard(&self, name: &str) -> Res<()> {
        let target = self.node.ok_or(DENY)?;
        self.guard(true)?;
        let focus = unsafe { self.ui.GetFocusedElement() }.map_err(|_| STALE)?;
        uia::validate(&focus, self.win)?;
        uia::compare(self.ui, &target.element, &focus)?;
        monitor::guard()?;
        if unsafe { GetForegroundWindow() } != self.hwnd {
            return Err(STALE);
        }
        if !name.is_empty() {
            chord(name)?
        }
        Ok(())
    }
    fn hit(&self, x: i32, y: i32) -> Res<()> {
        self.guard(true)?;
        unsafe {
            let pt = POINT { x, y };
            if GetAncestor(WindowFromPoint(pt), GA_ROOT) != self.hwnd {
                return Err(STALE);
            }
            let hit = self.ui.ElementFromPoint(pt).map_err(|_| DENY)?;
            uia::validate(&hit, self.win)?;
            if let Some(n) = self.node {
                uia::compare(self.ui, &n.element, &hit)?;
            }
        }
        monitor::guard()?;
        if unsafe { GetForegroundWindow() } != self.hwnd {
            return Err(STALE);
        }
        Ok(())
    }
    fn point(&self, args: &Value, x: &str, y: &str) -> Res<(i32, i32)> {
        if let Some(n) = self.node {
            let r = n.snapshot.rect;
            if r.left >= r.right || r.top >= r.bottom {
                return Err(STALE);
            }
            let x = r.left.midpoint(r.right);
            let y = r.top.midpoint(r.bottom);
            return self
                .win
                .point(x as f64 - self.win.x as f64, y as f64 - self.win.y as f64);
        }
        if !self.shot {
            return Err(DENY);
        }
        self.win
            .point(args[x].as_f64().ok_or(DENY)?, args[y].as_f64().ok_or(DENY)?)
    }
    fn at_cursor(&self, x: i32, y: i32) -> Res<()> {
        self.hit(x, y)?;
        let mut position = POINT::default();
        unsafe { GetCursorPos(&mut position) }.map_err(|_| STALE)?;
        if position != (POINT { x, y }) {
            return Err(STALE);
        }
        monitor::check()
    }
    fn move_to(&self, x: i32, y: i32) -> Res<()> {
        self.hit(x, y)?;
        unsafe {
            let x = absolute(
                x,
                GetSystemMetrics(SM_XVIRTUALSCREEN),
                GetSystemMetrics(SM_CXVIRTUALSCREEN),
            )?;
            let y = absolute(
                y,
                GetSystemMetrics(SM_YVIRTUALSCREEN),
                GetSystemMetrics(SM_CYVIRTUALSCREEN),
            )?;
            send(&[mouse(
                MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
                0,
                x,
                y,
            )])
        }
    }
    fn drag(&self, args: &Value) -> Res<()> {
        let (x, y) = self.point(args, "from_x", "from_y")?;
        let (end_x, end_y) = self.point(args, "to_x", "to_y")?;
        self.hit(end_x, end_y)?;
        let ms = args
            .get("duration_ms")
            .map_or(Some(400), Value::as_u64)
            .filter(|n| (100..=2000).contains(n))
            .ok_or(DENY)?;
        let steps = (ms / 16) as i32;
        self.move_to(x, y)?;
        self.at_cursor(x, y)?;
        {
            let mut held = DRAG.lock().map_err(|_| DENY)?;
            modifiers_clear()?;
            send(&[mouse(MOUSEEVENTF_LEFTDOWN, 0, 0, 0)])?;
            *held = true;
        }
        let result = (|| {
            for i in 1..=steps {
                thread::sleep(Duration::from_millis(ms / steps as u64));
                self.move_to(x + (end_x - x) * i / steps, y + (end_y - y) * i / steps)?;
            }
            Ok(())
        })();
        release_drag()?;
        result
    }

    pub fn perform(&self, method: &str, args: &Value) -> Res<()> {
        self.guard(false)?;
        if args.get("element_index").is_some() {
            let n = self.node.ok_or(MISSING)?;
            if unsafe { uia::pattern(method, n, args, &|| self.guard(false)) }? {
                return Ok(());
            }
        }
        self.guard(true)?;
        match method {
            "press_key" => self.keyboard(arg(args, "key")?),
            "paste" if args["format"] == "plain" => {
                self.keyboard("")?;
                clipboard::paste(arg(args, "text")?, |validate| {
                    self.keyboard("")?;
                    validate()?;
                    chord("Meta+V")
                })
            }
            "type_text" => {
                for ch in arg(args, "text")?.chars() {
                    self.keyboard("")?;
                    for u in ch.encode_utf16(&mut [0; 2]) {
                        paired(&[key(*u, true, false)], &[key(*u, true, true)])?;
                    }
                }
                Ok(())
            }
            "drag" | "scroll" | "click" => {
                if [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON]
                    .iter()
                    .any(|k| unsafe { GetAsyncKeyState(k.0 as i32) } < 0)
                {
                    return Err(DENY);
                }
                let _pointer = monitor::Pointer::begin()?;
                if method == "drag" {
                    return self.drag(args);
                }
                let (x, y) = self.point(args, "x", "y")?;
                self.move_to(x, y)?;
                if method == "scroll" {
                    let (flag, amount) = match arg(args, "direction")? {
                        "up" => (MOUSEEVENTF_WHEEL, 120),
                        "down" => (MOUSEEVENTF_WHEEL, -120),
                        "left" => (MOUSEEVENTF_HWHEEL, -120),
                        "right" => (MOUSEEVENTF_HWHEEL, 120),
                        _ => return Err(DENY),
                    };
                    self.at_cursor(x, y)?;
                    modifiers_clear()?;
                    return send(&[mouse(flag, amount * uia::pages(args)? as i32, 0, 0)]);
                }
                let (down, up) = match args["button"].as_str().unwrap_or("left") {
                    "left" => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
                    "right" => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
                    "middle" => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
                    _ => return Err(DENY),
                };
                let count = args["click_count"].as_u64().unwrap_or(1);
                if !(1..=3).contains(&count) {
                    return Err(DENY);
                }
                for _ in 0..count {
                    self.at_cursor(x, y)?;
                    paired(&[mouse(down, 0, 0, 0)], &[mouse(up, 0, 0, 0)])?;
                }
                Ok(())
            }
            _ => Err(DENY),
        }
    }
}
