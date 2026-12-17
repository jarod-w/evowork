//! Windows Helper 可跨平台测试的输入和状态规则。
pub mod state;
const CTRL: u16 = 0x11;
const SHIFT: u16 = 0x10;
const ESCAPE: u16 = 0x1b;

/// 返回按下顺序。组合键只使用 Ctrl 和 Shift，抬起顺序相反。
pub fn virtual_keys(name: &str) -> Option<&'static [u16]> {
    Some(match name {
        "Enter" => &[0x0d],
        "Tab" => &[0x09],
        "Shift+Tab" => &[SHIFT, 0x09],
        "Escape" => &[ESCAPE],
        "Backspace" => &[0x08],
        "Delete" => &[0x2e],
        "ArrowLeft" => &[0x25],
        "ArrowUp" => &[0x26],
        "ArrowRight" => &[0x27],
        "ArrowDown" => &[0x28],
        "Home" => &[0x24],
        "End" => &[0x23],
        "PageUp" => &[0x21],
        "PageDown" => &[0x22],
        "Meta+A" => &[CTRL, 0x41],
        "Meta+C" => &[CTRL, 0x43],
        "Meta+V" => &[CTRL, 0x56],
        "Meta+X" => &[CTRL, 0x58],
        "Meta+Z" => &[CTRL, 0x5a],
        "Meta+Shift+Z" => &[CTRL, 0x59],
        "Meta+S" => &[CTRL, 0x53],
        _ => return None,
    })
}

pub fn interrupt_key(vk: u16, flags: u32) -> bool {
    const INJECTED: u32 = 0x10; // LLKHF_INJECTED
    flags & INJECTED == 0 && !matches!(vk, 0x10..=0x12 | 0x5b | 0x5c | 0xa0..=0xa5)
}

pub enum PointerEvent {
    ClickOrWheel,
    Move {
        origin: Option<(i32, i32)>,
        position: (i32, i32),
    },
}

const MOUSE_INJECTED: u32 = 1; // LLMHF_INJECTED

/// 拖拽中仅累计真人造成的位移。Helper 移动光标不计入距离，也不抹掉已发生的真人位移。
pub fn pointer_delta(
    previous: (i32, i32),
    current: (i32, i32),
    physical: (i32, i32),
    flags: u32,
) -> (i32, i32) {
    if flags & MOUSE_INJECTED != 0 {
        return physical;
    }
    (
        physical
            .0
            .saturating_add(current.0.saturating_sub(previous.0)),
        physical
            .1
            .saturating_add(current.1.saturating_sub(previous.1)),
    )
}
pub fn interrupt_pointer(event: PointerEvent, flags: u32) -> bool {
    if flags & MOUSE_INJECTED != 0 {
        return false;
    }
    match event {
        PointerEvent::ClickOrWheel => true,
        PointerEvent::Move { origin: None, .. } => false,
        PointerEvent::Move {
            origin: Some((x, y)),
            position: (nx, ny),
        } => {
            let dx = x.abs_diff(nx);
            let dy = y.abs_diff(ny);
            dx > 24 || dy > 24 || dx * dx + dy * dy > 24 * 24
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meta_is_control_never_windows_key() {
        for key in ["A", "C", "V", "X", "Z", "S"] {
            assert_eq!(
                virtual_keys(&format!("Meta+{key}")).unwrap(),
                [CTRL, key.as_bytes()[0] as u16]
            );
        }
        assert_eq!(virtual_keys("Meta+Shift+Z").unwrap(), [CTRL, 0x59]);
        assert_eq!(virtual_keys("Shift+Tab").unwrap(), [SHIFT, 9]);
        for key in [
            "Meta",
            "Win",
            "Meta+R",
            "Alt+Tab",
            "F1",
            "Ctrl+C",
            "Meta+Shift+S",
        ] {
            assert!(virtual_keys(key).is_none());
        }
    }

    #[test]
    fn only_physical_non_modifier_keys_interrupt() {
        assert!(interrupt_key(ESCAPE, 0));
        assert!(interrupt_key(0x41, 0));
        assert!(!interrupt_key(0x41, 0x12));
        for key in [CTRL, SHIFT, 0x12, 0x5b, 0xa3] {
            assert!(!interrupt_key(key, 0));
        }
    }

    #[test]
    fn injected_drag_does_not_count_towards_threshold() {
        let a = pointer_delta((-200, 400), (900, 20), (0, 0), 1);
        assert_eq!(a, (0, 0));
        let b = pointer_delta((900, 20), (913, 20), a, 0);
        let c = pointer_delta((913, 20), (100, 0), b, 1);
        assert_eq!(c, (13, 0));
        let d = pointer_delta((100, 0), (112, 0), c, 0);
        assert!(interrupt_pointer(
            PointerEvent::Move {
                origin: Some((0, 0)),
                position: d
            },
            0
        ));
    }
    #[test]
    fn pointer_threshold_is_physical_and_relative_to_start() {
        let moved = |position| PointerEvent::Move {
            origin: Some((-100, 200)),
            position,
        };
        assert!(!interrupt_pointer(moved((-76, 200)), 0));
        assert!(interrupt_pointer(moved((-80, 220)), 0));
        assert!(!interrupt_pointer(moved((-80, 220)), 1));
        assert!(!interrupt_pointer(
            PointerEvent::Move {
                origin: None,
                position: (1, 1)
            },
            0
        ));
        assert!(interrupt_pointer(PointerEvent::ClickOrWheel, 0));
        assert!(!interrupt_pointer(PointerEvent::ClickOrWheel, 1));
    }
}

/// Explorer Shell 视图仅允许带本地盘符的文件 URL。
pub fn filesystem_location(url: &str) -> bool {
    let Some(path) = url.strip_prefix("file:///") else {
        return false;
    };
    let bytes = path.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1..3] == *b":/"
        && !path[2..].contains([':', '?', '#', '\\'])
        && !path.contains("..")
        && !path.chars().any(char::is_control)
}

#[test]
fn explorer_namespaces_are_denied() {
    assert!(filesystem_location("file:///C:/Work%20Files"));
    for url in [
        "shell:ControlPanelFolder",
        "file://host/share",
        "file:///{guid}",
        "file:///C:/../a",
        "about:blank",
    ] {
        assert!(!filesystem_location(url));
    }
}
