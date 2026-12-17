use crate::{monitor, state::*};
use serde_json::{json, Value};
use std::time::Duration;
use windows::{
    core::{Interface, BSTR},
    Win32::{Foundation::*, System::Com::*, UI::Accessibility::*},
};

pub type Element = IUIAutomationElement;

#[derive(PartialEq)]
pub struct Snapshot {
    role: &'static str,
    label: String,
    description: String,
    patterns: Vec<&'static str>,
    pub rect: RECT,
    enabled: bool,
    focused: bool,
    editable: bool,
    password: bool,
}
pub struct Node {
    pub element: Element,
    pub snapshot: Snapshot,
}
pub struct View {
    pub tree: Tree,
    pub nodes: Vec<Node>,
    foreign_content: bool,
}

pub fn create() -> Res<IUIAutomation> {
    unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }.map_err(|_| DENY)
}
#[allow(non_upper_case_globals)] // Windows SDK 的 UIA_*ControlTypeId 常量。
fn role(kind: UIA_CONTROLTYPE_ID) -> &'static str {
    match kind {
        UIA_ButtonControlTypeId => "AXButton",
        UIA_EditControlTypeId => "AXTextField",
        UIA_DocumentControlTypeId => "AXTextArea",
        UIA_ComboBoxControlTypeId => "AXComboBox",
        UIA_CheckBoxControlTypeId => "AXCheckBox",
        UIA_RadioButtonControlTypeId => "AXRadioButton",
        UIA_TabItemControlTypeId => "AXTab",
        UIA_MenuItemControlTypeId => "AXMenuItem",
        UIA_HyperlinkControlTypeId => "link",
        UIA_DataItemControlTypeId => "AXCell",
        UIA_WindowControlTypeId => "window",
        UIA_ListItemControlTypeId => "listItem",
        UIA_TextControlTypeId => "AXStaticText",
        _ => "unknown",
    }
}
const PATTERNS: [(UIA_PATTERN_ID, &str); 8] = [
    (UIA_InvokePatternId, "Invoke"),
    (UIA_ValuePatternId, "Value"),
    (UIA_TogglePatternId, "Toggle"),
    (UIA_ExpandCollapsePatternId, "ExpandCollapse"),
    (UIA_SelectionItemPatternId, "SelectionItem"),
    (UIA_ScrollPatternId, "Scroll"),
    (UIA_TextPatternId, "Text"),
    (UIA_RangeValuePatternId, "RangeValue"),
];

#[allow(non_upper_case_globals)]
unsafe fn read_node(element: &Element) -> Res<Snapshot> {
    let password = element.CachedIsPassword().map_err(|_| DENY)?.as_bool();
    let rect = element.CachedBoundingRectangle().map_err(|_| STALE)?;
    let focused = element
        .CachedHasKeyboardFocus()
        .map_err(|_| STALE)?
        .as_bool();
    let enabled = element.CachedIsEnabled().map_err(|_| STALE)?.as_bool();
    if password {
        return Ok(Snapshot {
            role: "passwordField",
            label: String::new(),
            description: String::new(),
            patterns: vec![],
            rect,
            enabled,
            focused,
            editable: false,
            password,
        });
    }
    let kind = element.CachedControlType().map_err(|_| STALE)?;
    let role = role(kind);
    let label = element.CachedName().map_err(|_| STALE)?.to_string();
    let id = element.CachedAutomationId().map_err(|_| STALE)?.to_string();
    let patterns = PATTERNS
        .iter()
        .filter_map(|(key, name)| element.GetCachedPattern(*key).ok().map(|_| *name))
        .collect::<Vec<_>>();
    let mut value = String::new();
    let mut editable = false;
    if let Ok(p) = element.GetCachedPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId) {
        editable = p.CachedIsReadOnly().is_ok_and(|flag| !flag.as_bool());
        value = p.CachedValue().map_err(|_| STALE)?.to_string();
    } else if matches!(kind, UIA_DocumentControlTypeId | UIA_EditControlTypeId) {
        if let Ok(p) = element.GetCachedPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) {
            value = p
                .DocumentRange()
                .and_then(|r| r.GetText(65537))
                .map_err(|_| STALE)?
                .to_string();
        }
    }
    let description=format!("{role} {label:?} id={id:?} value={value:?} rect={},{},{},{} enabled={enabled} focused={focused} editable={editable} patterns={patterns:?}",
        rect.left,rect.top,rect.right,rect.bottom);
    Ok(Snapshot {
        role,
        label,
        description,
        patterns,
        rect,
        enabled,
        focused,
        editable,
        password,
    })
}

// 实际执行动作也会再次读树，不能沿用整个动作的较长超时。
static READ_START: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);
pub fn read_expired() -> bool {
    READ_START
        .lock()
        .unwrap()
        .is_some_and(|start| start.elapsed() >= Duration::from_secs(5))
}
pub fn read(ui: &IUIAutomation, hwnd: HWND, win: &Window, prev: Option<&[Slot]>) -> Res<View> {
    struct Reading;
    impl Drop for Reading {
        fn drop(&mut self) {
            *READ_START.lock().unwrap() = None;
        }
    }
    *READ_START.lock().unwrap() = Some(std::time::Instant::now());
    let _reading = Reading;
    let result = read_with_retry(ui, hwnd, win, prev);
    if read_expired() {
        return Err("TIMEOUT");
    }
    result
}
fn read_with_retry(
    ui: &IUIAutomation,
    hwnd: HWND,
    win: &Window,
    prev: Option<&[Slot]>,
) -> Res<View> {
    let initial = unsafe { scan(ui, hwnd, win, prev) }?;
    if initial.nodes.len() <= 1 && prev.is_none() {
        std::thread::sleep(Duration::from_millis(300));
        return unsafe { scan(ui, hwnd, win, prev) };
    }
    Ok(initial)
}

unsafe fn scan(
    ui: &IUIAutomation,
    hwnd: HWND,
    win: &Window,
    previous: Option<&[Slot]>,
) -> Res<View> {
    let req = ui.CreateCacheRequest().map_err(|_| DENY)?;
    req.SetTreeFilter(&ui.ControlViewCondition().map_err(|_| DENY)?)
        .map_err(|_| DENY)?;
    req.SetTreeScope(TreeScope_Subtree).map_err(|_| DENY)?;
    for prop in [
        UIA_ValueValuePropertyId,
        UIA_ValueIsReadOnlyPropertyId,
        UIA_ProcessIdPropertyId,
        UIA_NamePropertyId,
        UIA_AutomationIdPropertyId,
        UIA_BoundingRectanglePropertyId,
        UIA_IsEnabledPropertyId,
        UIA_IsOffscreenPropertyId,
        UIA_ControlTypePropertyId,
        UIA_IsPasswordPropertyId,
        UIA_HasKeyboardFocusPropertyId,
    ] {
        req.AddProperty(prop).map_err(|_| DENY)?;
    }
    for (pattern, _) in PATTERNS {
        req.AddPattern(pattern).map_err(|_| DENY)?;
    }
    let root = ui
        .ElementFromHandleBuildCache(hwnd, &req)
        .map_err(|_| STALE)?;
    if root.CachedProcessId().map_err(|_| STALE)? as u32 != win.process_id {
        return Err(STALE);
    }
    let mut pending = vec![root];
    let mut tree = Tree::default();
    let mut nodes = vec![];
    let mut visited = 0;
    let mut foreign_content = false;
    while let Some(element) = pending.pop() {
        monitor::check()?;
        visited += 1;
        if visited > 4000 {
            tree.truncated = true;
            break;
        }
        if element.CachedIsOffscreen().map_err(|_| STALE)?.as_bool() {
            continue;
        }
        if element.CachedProcessId().map_err(|_| STALE)? as u32 != win.process_id {
            // 嵌入的另一个进程不在本次准入范围内，不能通过整窗截图带出。
            foreign_content = true;
            continue;
        }
        let snapshot = read_node(&element)?;
        let id = previous.and_then(|ids| ids.get(nodes.len()));
        if !tree.push(id, &snapshot.description, snapshot.password)? {
            break;
        }
        if !snapshot.password {
            if let Ok(children) = element.GetCachedChildren() {
                let count = children.Length().map_err(|_| STALE)?;
                let limit = count.min(4000 - pending.len() as i32);
                if count > limit {
                    tree.truncated = true;
                }
                for i in (0..limit).rev() {
                    pending.push(children.GetElement(i).map_err(|_| STALE)?);
                }
            }
        }
        nodes.push(Node { element, snapshot });
    }

    if tree.truncated && !tree.text.ends_with("[界面树已截断]\n") {
        tree.text.push_str("[界面树已截断]\n");
    }
    Ok(View {
        tree,
        nodes,
        foreign_content,
    })
}

pub fn compare(ui: &IUIAutomation, a: &Element, b: &Element) -> Res<()> {
    if unsafe { ui.CompareElements(a, b) }.is_ok_and(|v| v.as_bool()) {
        Ok(())
    } else {
        Err(STALE)
    }
}
pub fn validate(node: &Element, win: &Window) -> Res<()> {
    unsafe {
        if node.CurrentProcessId().map_err(|_| STALE)? as u32 != win.process_id
            || node.CurrentIsPassword().map_err(|_| DENY)?.as_bool()
            || !node.CurrentIsEnabled().map_err(|_| DENY)?.as_bool()
            || node.CurrentIsOffscreen().map_err(|_| DENY)?.as_bool()
        {
            return Err(DENY);
        }
    }
    Ok(())
}

impl Node {
    // UIA 模式查询和验签都可能等待。最终调用前再核对实时目标，避免控件被复用。
    pub fn check_live(&self, win: &Window) -> Res<()> {
        validate(&self.element, win)?;
        unsafe {
            if self.element.CurrentBoundingRectangle().map_err(|_| STALE)? != self.snapshot.rect
                || self
                    .element
                    .CurrentHasKeyboardFocus()
                    .map_err(|_| STALE)?
                    .as_bool()
                    != self.snapshot.focused
                || self.element.CurrentName().map_err(|_| STALE)? != self.snapshot.label.as_str()
            {
                return Err(STALE);
            }
        }
        Ok(())
    }
}

impl View {
    pub fn sensitive(&self) -> bool {
        self.foreign_content
            || self.tree.truncated
            || self.nodes.iter().any(|n| n.snapshot.password)
    }
    pub fn unchanged(&self, old: &View) -> Res<()> {
        if self.tree.truncated || old.tree.truncated {
            return Err(DENY);
        }
        if self.foreign_content != old.foreign_content
            || self.tree.text != old.tree.text
            || self.nodes.len() != old.nodes.len()
            || self
                .nodes
                .iter()
                .zip(&old.nodes)
                .any(|(a, b)| a.snapshot != b.snapshot)
        {
            return Err(STALE);
        }
        Ok(())
    }
    pub fn target(
        &self,
        ui: &IUIAutomation,
        old: &View,
        win: &Window,
        args: &Value,
    ) -> Res<Option<&Node>> {
        self.unchanged(old)?;
        let focus = self.nodes.iter().position(|n| n.snapshot.focused);
        if let Some(index) = focus {
            let n = &self.nodes[index];
            if n.snapshot.password {
                return Err(DENY);
            }
            compare(ui, &n.element, &old.nodes[index].element)?;
            if unsafe { n.element.CurrentHasKeyboardFocus() }
                .map_err(|_| STALE)?
                .as_bool()
            {
                compare(
                    ui,
                    &n.element,
                    &unsafe { ui.GetFocusedElement() }.map_err(|_| STALE)?,
                )?;
            } else {
                return Err(STALE);
            }
        }
        if args.get("x").is_some() || args.get("from_x").is_some() {
            return Ok(None);
        }
        let index = if let Some(id) = args.get("element_index") {
            let id = u32::try_from(id.as_u64().ok_or(DENY)?).map_err(|_| DENY)?;
            old.tree.ids.iter().position(|v| *v == id).ok_or(MISSING)?
        } else {
            focus.ok_or(STALE)?
        };
        let node = &self.nodes[index];
        if node.snapshot.password || !node.snapshot.enabled {
            return Err(DENY);
        }
        if node.snapshot != old.nodes[index].snapshot {
            return Err(STALE);
        }
        compare(ui, &node.element, &old.nodes[index].element)?;
        validate(&node.element, win)?;
        Ok(Some(node))
    }
}
pub fn target_info(node: Option<&Node>, win: &Window) -> Value {
    let snapshot = node.map(|n| &n.snapshot);
    json!({"app":win.app,"role":snapshot.map_or("unknown",|n|n.role),
        "label":snapshot.map_or("窗口坐标（用途未知）",|n|&n.label),
        "editable":snapshot.is_some_and(|n|n.editable)})
}

// Ok(false) 只表示没有可用模式。已开始的操作失败时不能再用坐标重复执行。
pub unsafe fn pattern(
    method: &str,
    node: &Node,
    args: &Value,
    guard: &dyn Fn() -> Res<()>,
) -> Res<bool> {
    let el = &node.element;
    macro_rules! get {
        ($ty:ty,$id:expr) => {
            el.GetCurrentPatternAs::<$ty>($id)
        };
    }
    macro_rules! apply {
        ($operation:expr) => {{
            guard()?;
            $operation.map_err(|_| DENY)?;
            return Ok(true);
        }};
    }
    match method {
        "click"
            if args["click_count"].as_u64().unwrap_or(1) == 1
                && args["button"].as_str().unwrap_or("left") == "left" =>
        {
            // 只执行刚复核的模式。模式消失或查询失败不代表可以改用鼠标。
            if node.snapshot.patterns.contains(&"Invoke") {
                let p = get!(IUIAutomationInvokePattern, UIA_InvokePatternId).map_err(|_| STALE)?;
                apply!(p.Invoke())
            }
            if node.snapshot.patterns.contains(&"Toggle") {
                let p = get!(IUIAutomationTogglePattern, UIA_TogglePatternId).map_err(|_| STALE)?;
                apply!(p.Toggle())
            }
            if node.snapshot.patterns.contains(&"SelectionItem") {
                let p = get!(
                    IUIAutomationSelectionItemPattern,
                    UIA_SelectionItemPatternId
                )
                .map_err(|_| STALE)?;
                apply!(p.Select())
            }
        }
        "set_value" => {
            let value = BSTR::from(arg(args, "value")?);
            let p = get!(IUIAutomationValuePattern, UIA_ValuePatternId).map_err(|_| MISSING)?;
            if p.CurrentIsReadOnly().map_err(|_| DENY)?.as_bool() {
                return Err(DENY);
            }
            apply!(p.SetValue(&value))
        }
        "perform_secondary_action" => match arg(args, "action")? {
            "Increment" | "Decrement" => {
                let p = get!(IUIAutomationRangeValuePattern, UIA_RangeValuePatternId)
                    .map_err(|_| MISSING)?;
                if p.CurrentIsReadOnly().map_err(|_| DENY)?.as_bool() {
                    return Err(DENY);
                }
                let step = p.CurrentSmallChange().map_err(|_| DENY)?;
                if !step.is_finite() || step <= 0.0 {
                    return Err(DENY);
                }
                let v = p.CurrentValue().map_err(|_| DENY)?
                    + if args["action"] == "Increment" {
                        step
                    } else {
                        -step
                    };
                apply!(p.SetValue(v))
            }
            "ShowMenu" => {
                if node.snapshot.patterns.contains(&"ExpandCollapse") {
                    let p = get!(
                        IUIAutomationExpandCollapsePattern,
                        UIA_ExpandCollapsePatternId
                    )
                    .map_err(|_| STALE)?;
                    apply!(p.Expand())
                }
                let p = el.cast::<IUIAutomationElement3>().map_err(|_| MISSING)?;
                apply!(p.ShowContextMenu())
            }
            "Confirm" => {
                let p =
                    get!(IUIAutomationInvokePattern, UIA_InvokePatternId).map_err(|_| MISSING)?;
                apply!(p.Invoke())
            }
            "Cancel" => {
                let p = get!(
                    IUIAutomationExpandCollapsePattern,
                    UIA_ExpandCollapsePatternId
                )
                .map_err(|_| MISSING)?;
                apply!(p.Collapse())
            }
            _ => return Err(DENY),
        },
        "scroll" if node.snapshot.patterns.contains(&"Scroll") => {
            let p = get!(IUIAutomationScrollPattern, UIA_ScrollPatternId).map_err(|_| STALE)?;
            let direction = arg(args, "direction")?;
            let delta = match direction {
                "up" | "left" => ScrollAmount_LargeDecrement,
                "down" | "right" => ScrollAmount_LargeIncrement,
                _ => return Err(DENY),
            };
            let (h, v) = if matches!(direction, "up" | "down") {
                (ScrollAmount_NoAmount, delta)
            } else {
                (delta, ScrollAmount_NoAmount)
            };
            for _ in 0..pages(args)? {
                guard()?;
                p.Scroll(h, v).map_err(|_| DENY)?;
            }
            return Ok(true);
        }
        "select_text" => {
            let p = get!(IUIAutomationTextPattern, UIA_TextPatternId).map_err(|_| MISSING)?;
            let text = arg(args, "text")?;
            if text.is_empty() {
                return Err(DENY);
            }
            let prefix = args["prefix"].as_str().unwrap_or_default();
            let suffix = args["suffix"].as_str().unwrap_or_default();
            let full = format!("{prefix}{text}{suffix}");
            let range = p
                .DocumentRange()
                .and_then(|r| r.FindText(&BSTR::from(full.as_str()), false, false))
                .map_err(|_| MISSING)?;
            let (start, end) = (TextPatternRangeEndpoint_Start, TextPatternRangeEndpoint_End);
            for (edge, count) in [
                (start, prefix.chars().count() as i32),
                (end, -(suffix.chars().count() as i32)),
            ] {
                if count != 0
                    && range
                        .MoveEndpointByUnit(edge, TextUnit_Character, count)
                        .map_err(|_| MISSING)?
                        != count
                {
                    return Err(MISSING);
                }
            }
            if range.GetText(-1).map_err(|_| MISSING)? != text {
                return Err(MISSING);
            }
            match arg(args, "mode")? {
                "extend" => {
                    let current = p
                        .GetSelection()
                        .and_then(|s| s.GetElement(0))
                        .map_err(|_| MISSING)?;
                    if range
                        .CompareEndpoints(start, &current, start)
                        .map_err(|_| STALE)?
                        > 0
                    {
                        range
                            .MoveEndpointByRange(start, &current, start)
                            .map_err(|_| MISSING)?;
                    }
                    if range
                        .CompareEndpoints(end, &current, end)
                        .map_err(|_| STALE)?
                        < 0
                    {
                        range
                            .MoveEndpointByRange(end, &current, end)
                            .map_err(|_| MISSING)?;
                    }
                }
                "replace" => {}
                _ => return Err(DENY),
            }
            apply!(range.Select())
        }
        _ => {}
    }
    Ok(false)
}

pub fn pages(args: &Value) -> Res<u64> {
    args["pages"]
        .as_u64()
        .filter(|n| (1..=5).contains(n))
        .ok_or(DENY)
}
