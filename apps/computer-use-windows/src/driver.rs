use crate::{apps, capture, input, monitor, native, state::*, uia};
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use windows::Win32::{
    Foundation::HWND,
    UI::{Accessibility::IUIAutomation, WindowsAndMessaging::GetForegroundWindow},
};

struct Observation {
    hwnd: HWND,
    win: Window,
    view: uia::View,
    shot: Option<String>,
    identity: String,
    background: bool,
    at: Instant,
    approval: Approval,
}

impl Observation {
    fn validate(&self, args: &Value, require_focus: bool) -> Res<()> {
        monitor::guard()?;
        if self.at.elapsed() >= Duration::from_secs(30)
            || args["identity"] != self.identity
            || apps::recheck(self.hwnd, args)? != self.win
            || (require_focus && !self.background && unsafe { GetForegroundWindow() } != self.hwnd)
        {
            return Err(STALE);
        }
        monitor::guard()
    }
    fn inspect(&mut self, ui: &IUIAutomation, method: &str, args: &Value) -> Res<Value> {
        let inspecting = method == "inspect_action";
        if inspecting {
            if self.approval.inspect(args)? {
                monitor::prepare()?;
                self.validate(args, false)?;
                if !self.background {
                    apps::activate(self.hwnd)?;
                }
                monitor::activate(self.hwnd, &self.win, self.background)?;
            }
        } else {
            self.approval.action(method, args)?;
        }
        self.validate(args, true)?;
        let current = uia::read(ui, self.hwnd, &self.win, Some(&self.view.tree.slots))?;
        let node = current.target(ui, &self.view, &self.win, args)?;
        if node.is_none() {
            if current.sensitive() {
                return Err(DENY);
            }
            let digest = self.shot.as_ref().ok_or(DENY)?;
            if capture::capture(self.hwnd, &self.win).map_err(|_| STALE)?.1 != *digest {
                return Err(STALE);
            }
        }
        self.validate(args, true)?;
        if inspecting {
            return Ok(
                json!({"window":self.win,"text":current.tree.text,"targetUnchanged":true,
                "target":uia::target_info(node,&self.win)}),
            );
        }
        input::Target {
            hwnd: self.hwnd,
            win: &self.win,
            ui,
            node,
            background: self.background,
            shot: self.shot.is_some(),
        }
        .perform(method, args)?;
        monitor::guard()?;
        Ok(json!({}))
    }
}

#[derive(Default)]
pub struct Driver {
    ui: Option<IUIAutomation>,
    last: Option<Observation>,
    // 同一窗口保留随机编号，使无变化检测和增量 diff 不受随机数影响。动作权限仍由一次性的观测提供。
    ids: Option<(Window, Vec<Slot>)>,
}
impl Driver {
    fn observe(&mut self, args: &Value) -> Res<Value> {
        self.last = None;
        monitor::prepare()?;
        let mut windows = apps::running(args)?;
        if windows.len() > 1 {
            let foreground = unsafe { GetForegroundWindow() };
            windows.retain(|(h, _, _)| *h == foreground);
        }
        let (hwnd, app, _) = windows.pop().ok_or("WINDOW_NOT_FOUND")?;
        let background = args["background"] == true;
        let win = apps::recheck(hwnd, args)?;
        if !background {
            apps::activate(hwnd)?;
        }
        monitor::activate(hwnd, &win, background)?;
        if self.ui.is_none() {
            self.ui = Some(uia::create()?);
        }
        let prior = self.ids.take();
        let ids = prior
            .as_ref()
            .filter(|(previous, _)| previous == &win)
            .map(|(_, ids)| ids.as_slice());
        let ui = self.ui.as_ref().ok_or(DENY)?;
        let view = uia::read(ui, hwnd, &win, ids)?;
        let requested = args["include_screenshot"] == true;
        let mut observation = Observation {
            hwnd,
            win,
            view,
            background,
            shot: None,
            identity: app.identity.clone(),
            at: Instant::now(),
            approval: Approval::default(),
        };
        observation.validate(args, true)?;
        let tree = &observation.view.tree;
        let mut result = json!({"window":observation.win,"elements":tree.ids,"text":tree.text,
            "coordinateFallback":false,"requiresScreenshot":!requested&&!observation.view.sensitive()&&tree.ids.len()<=1});
        if requested {
            if !observation.view.sensitive() {
                if let Ok((data, hash)) = capture::capture(hwnd, &observation.win) {
                    // 捕获期间可能出现密码框或嵌入窗口，必须确认像素仍对应同一份观测。
                    observation.validate(args, true)?;
                    let after = uia::read(ui, hwnd, &observation.win, Some(&tree.slots))?;
                    if !after.sensitive() {
                        after.unchanged(&observation.view)?;
                        result["screenshot"] = data.into();
                        result["coordinateFallback"] = true.into();
                        observation.shot = Some(hash);
                    }
                }
            }
            if observation.shot.is_none() {
                result["screenshotUnavailable"] = true.into();
            }
            observation.validate(args, true)?;
        }
        self.ids = Some((observation.win.clone(), observation.view.tree.slots.clone()));
        self.last = Some(observation);
        Ok(result)
    }
    pub fn handle(&mut self, method: &str, args: &Value) -> Res<Value> {
        if native::integrity() != Some("medium") {
            return Err(DENY);
        }
        monitor::guard()?;
        match method {
            "request_permissions" => Ok(json!({})),
            "list_apps" => apps::list(None, args["requestedApp"].as_str()),
            "list_windows" => apps::list(Some(args), None),
            "inspect_installed_app" => apps::inspect(arg(args, "app")?),
            "launch_app" => {
                self.last = None;
                monitor::prepare()?;
                apps::launch(args)
            }
            "get_app_state" => self.observe(args),
            "window_identity" => {
                let old = self.last.as_ref().ok_or(STALE)?;
                old.validate(args, true)?;
                Ok(json!(old.win))
            }
            "pause_for_approval" if args["scope"] == "application" => {
                self.last = None;
                monitor::pause();
                Ok(json!({}))
            }
            "pause_for_approval" => {
                let old = self.last.as_mut().ok_or(STALE)?;
                old.validate(args, true)?;
                old.approval.pause(args)?;
                monitor::pause();
                Ok(json!({}))
            }
            "inspect_action"
            | "click"
            | "drag"
            | "paste"
            | "perform_secondary_action"
            | "press_key"
            | "scroll"
            | "select_text"
            | "set_value"
            | "type_text" => {
                let mut old = self.last.take().ok_or(STALE)?;
                let value = old.inspect(self.ui.as_ref().ok_or(STALE)?, method, args)?;
                if method == "inspect_action" {
                    self.last = Some(old);
                }
                Ok(value)
            }
            _ => Err(DENY),
        }
    }
}
