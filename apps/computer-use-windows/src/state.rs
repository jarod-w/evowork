use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::HashSet;

pub type Res<T> = Result<T, &'static str>;
pub const DENY: &str = "POLICY_DENIED";
pub const STALE: &str = "STALE_STATE";
pub const MISSING: &str = "ELEMENT_NOT_FOUND";
pub const INTERNAL: &str = "INTERNAL";
pub fn arg<'a>(args: &'a Value, key: &str) -> Res<&'a str> {
    args[key].as_str().filter(|s| !s.contains('\0')).ok_or(DENY)
}

// 抬键顺序与按下顺序相反，前半段仅部分按下时应释放抬键列表的尾部。
pub fn unreleased<T>(up: &[T], sent: usize) -> &[T] {
    &up[up.len().abs_diff(sent).min(up.len())..]
}

pub fn clipboard_unchanged(initial: u32, current: u32, same_owner: bool) -> bool {
    initial != 0 && current == initial && same_owner
}

pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub app: String,
    pub process_id: u32,
    pub window_id: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub scale: f64,
    #[serde(skip)]
    pub born: u64,
    #[serde(skip)]
    pub location: Option<String>,
}

impl Window {
    pub fn point(&self, x: f64, y: f64) -> Res<(i32, i32)> {
        if !(0.0..self.width as f64).contains(&x) || !(0.0..self.height as f64).contains(&y) {
            return Err(DENY);
        }
        Ok((
            self.x.checked_add(x as i32).ok_or(DENY)?,
            self.y.checked_add(y as i32).ok_or(DENY)?,
        ))
    }
}

pub fn absolute(pixel: i32, origin: i32, extent: i32) -> Res<i32> {
    let delta = i64::from(pixel) - i64::from(origin);
    if extent <= 1 || !(0..i64::from(extent)).contains(&delta) {
        return Err(DENY);
    }
    // SendInput 将 0..65535 划为 extent 个区间，取像素区间中心防止边界舍入到相邻像素。
    if extent > 65536 {
        return Err(DENY);
    }
    Ok(if delta == 0 {
        0
    } else if delta == i64::from(extent) - 1 {
        65535
    } else {
        ((2 * delta + 1) * 32768 / i64::from(extent)) as i32
    })
}

#[derive(Clone)]
pub struct Slot {
    id: u32,
    label_hash: [u8; 32],
}

#[derive(Default)]
pub struct Tree {
    pub slots: Vec<Slot>,
    pub text: String,
    pub ids: Vec<u32>,
    pub truncated: bool,
    seen: HashSet<u32>,
}
const MARK: &str = "[界面树已截断]\n";
impl Tree {
    pub fn push(&mut self, previous: Option<&Slot>, label: &str, password: bool) -> Res<bool> {
        let label_hash: [u8; 32] = Sha256::digest(if password {
            b"passwordField"
        } else {
            label.as_bytes()
        })
        .into();
        let mut id = previous
            .filter(|p| p.label_hash == label_hash)
            .map_or(0, |p| p.id);
        while id == 0
            || self.seen.contains(&id)
            || previous.is_some_and(|p| p.id == id && p.label_hash != label_hash)
        {
            let mut bytes = [0u8; 4];
            getrandom::fill(&mut bytes).map_err(|_| INTERNAL)?;
            id = u32::from_le_bytes(bytes) & 0x7fff_ffff;
        }
        let row = if password {
            format!("[{id}] passwordField\n")
        } else {
            format!("[{id}] {}\n", label.replace(['\n', '\r'], " "))
        };
        if self.ids.len() >= 1999 || self.text.len() + row.len() + MARK.len() > 65536 {
            if !self.truncated {
                self.text.push_str(MARK);
                self.truncated = true;
            }
            return Ok(false);
        }
        self.seen.insert(id);
        self.ids.push(id);
        self.slots.push(Slot { id, label_hash });
        self.text.push_str(&row);
        Ok(true)
    }
}

pub fn image(width: i32, height: i32, mut bgra: Vec<u8>) -> Res<(String, String)> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    if bgra.len() != pixel_len(width, height)? {
        return Err(DENY);
    }
    let mut visible = false;
    for pixel in bgra.chunks_exact_mut(4) {
        pixel.swap(0, 2);
        pixel[3] = 255;
        visible |= pixel[..3] != [0, 0, 0];
    }
    if !visible {
        return Err(DENY);
    }
    let hash = digest(&bgra);
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, width as u32, height as u32);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    encoder
        .write_header()
        .map_err(|_| INTERNAL)?
        .write_image_data(&bgra)
        .map_err(|_| INTERNAL)?;
    if bytes.len() > 11 * 1024 * 1024 {
        return Err(DENY);
    }
    Ok((STANDARD.encode(bytes), hash))
}

pub fn pixel_len(w: i32, h: i32) -> Res<usize> {
    if w <= 0 || h <= 0 || w as i64 * h as i64 > 20_000_000 {
        return Err(DENY);
    }
    Ok((w * h * 4) as usize)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn partial_input_releases_only_held_keys() {
        let up = ["V", "Ctrl"];
        assert!(unreleased(&up, 0).is_empty());
        assert_eq!(unreleased(&up, 1), ["Ctrl"]);
        assert_eq!(unreleased(&up, 2), up);
        assert_eq!(unreleased(&up, 3), ["Ctrl"]);
        assert!(unreleased(&up, 4).is_empty());
    }
    #[test]
    fn clipboard_restore_requires_unchanged_owner_and_sequence() {
        assert!(clipboard_unchanged(42, 42, true));
        assert!(!clipboard_unchanged(42, 43, true));
        assert!(!clipboard_unchanged(42, 42, false));
        assert!(!clipboard_unchanged(0, 0, true));
    }
    #[test]
    fn physical_coordinates_and_negative_monitor() {
        let win = Window {
            app: "app".into(),
            window_id: "123".into(),
            process_id: 10,
            x: -1250,
            y: 0,
            width: 1250,
            height: 900,
            scale: 1.5,
            born: 11,
            location: None,
        };
        assert_eq!(win.point(10., 120.), Ok((-1240, 120)));
        assert_eq!(win.point(1250., 0.), Err(DENY));
        assert_eq!(absolute(-1920, -1920, 3840), Ok(0));
        assert_eq!(absolute(1919, -1920, 3840), Ok(65535));
        assert_eq!(absolute(-1921, -1920, 3840), Err(DENY));
        for width in [1920, 3840, 5120, 7680] {
            for x in 0..width {
                assert_eq!(absolute(x, 0, width).unwrap() * width / 65536, x);
            }
        }
        let mut changed = win.clone();
        changed.born += 1;
        assert_ne!(changed, win);
        changed = win.clone();
        changed.scale = 1.0;
        assert_ne!(changed, win);
    }
    #[test]
    fn diff_reuses_only_unchanged_rows() {
        let mut a = Tree::default();
        a.push(None, "Save", false).unwrap();
        let mut b = Tree::default();
        b.push(a.slots.first(), "Save", false).unwrap();
        assert_eq!(a.text, b.text);
        let mut c = Tree::default();
        c.push(a.slots.first(), "Delete", false).unwrap();
        assert_ne!(a.ids, c.ids);
    }
    #[test]
    fn redaction_and_budgets() {
        let mut tree = Tree::default();
        tree.push(None, "secret", true).unwrap();
        assert!(!tree.text.contains("secret"));
        assert!(!tree.push(None, &"字".repeat(22000), false).unwrap());
        assert!(tree.truncated && tree.text.len() <= 65536);
        let mut tree = Tree::default();
        while tree.push(None, "row", false).unwrap() {}
        assert!(tree.text.lines().count() <= 2000 && tree.truncated);
        assert_eq!(tree.seen.len(), tree.ids.len());
    }
    #[test]
    fn window_pixels_only() {
        assert_eq!(image(1, 1, vec![0, 0, 0, 255]), Err(DENY));
        assert_eq!(image(2, 2, vec![255; 4]), Err(DENY));
        assert!(image(1, 1, vec![1, 2, 3, 0])
            .unwrap()
            .0
            .starts_with("iVBOR"));
        assert_eq!(pixel_len(i32::MAX, i32::MAX), Err(DENY));
    }
}

// 审批只适用于已检查的动作、state_id 和完整参数。恢复焦点不能顺带换目标。
#[derive(Default)]
pub struct Approval {
    inspected: Option<Value>,
    paused: bool,
}
impl Approval {
    pub fn inspect(&mut self, args: &Value) -> Res<bool> {
        let mut exact = args.clone();
        let restore = exact.as_object_mut().ok_or(DENY)?.remove("restore_focus");
        arg(args, "action_method")?;
        arg(args, "state_id")?;
        if self.paused {
            if restore != Some(Value::Bool(true)) || self.inspected.as_ref() != Some(&exact) {
                return Err(STALE);
            }
        } else if restore.is_some() {
            return Err(STALE);
        }
        let was_paused = self.paused;
        self.paused = false;
        self.inspected = Some(exact);
        Ok(was_paused)
    }
    pub fn pause(&mut self, args: &Value) -> Res<()> {
        if self.paused || self.inspected.as_ref() != Some(args) {
            return Err(STALE);
        }
        self.paused = true;
        Ok(())
    }
    pub fn action(&self, method: &str, args: &Value) -> Res<()> {
        if self.paused || self.inspected.as_ref() != Some(args) || args["action_method"] != method {
            return Err(STALE);
        }
        Ok(())
    }
}
#[test]
fn approval_binds_method_params_and_state() {
    let mut a = Approval::default();
    let args = serde_json::json!({"action_method":"paste","state_id":"s","text":"one"});
    assert!(a.action("paste", &args).is_err());
    assert_eq!(a.inspect(&args), Ok(false));
    assert!(a.action("type_text", &args).is_err());
    a.pause(&args).unwrap();
    assert!(a.action("paste", &args).is_err());
    assert!(a.inspect(&args).is_err());
    let mut after = args.clone();
    after["restore_focus"] = true.into();
    for key in ["state_id", "text", "action_method"] {
        let mut changed = after.clone();
        changed[key] = "different".into();
        assert_eq!(a.inspect(&changed), Err(STALE));
    }
    assert_eq!(a.inspect(&after), Ok(true));
    assert!(a.inspect(&after).is_err());
    a.action("paste", &args).unwrap();
}
