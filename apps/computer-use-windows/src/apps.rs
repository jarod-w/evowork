use crate::{native, state::*, trust};
use serde_json::{json, Value};
use std::rc::Rc;
use std::{
    collections::{HashMap, HashSet},
    fs::{File, OpenOptions},
    os::windows::fs::OpenOptionsExt,
    path::Path,
    sync::LazyLock,
    thread,
    time::Duration,
};
use windows::{
    core::{w, Interface, HSTRING, PCWSTR, PWSTR, VARIANT},
    ApplicationModel::{AppInfo, PackageSignatureKind},
    Win32::{
        Foundation::*,
        Graphics::Dwm::*,
        Storage::{FileSystem::*, Packaging::Appx::*},
        System::{Com::*, Registry::*, SystemInformation::GetWindowsDirectoryW, Threading::*},
        UI::{HiDpi::GetDpiForWindow, Shell::*, WindowsAndMessaging::*},
    },
};

static BLOCKED: LazyLock<HashSet<String>> = LazyLock::new(|| {
    let by_kind: HashMap<String, Vec<String>> = serde_json::from_str(include_str!(
        "../../../services/policy/src/computer-use-windows.json"
    ))
    .expect("invalid restrictions");
    by_kind.into_values().flatten().collect()
});
// §6.3 的窗口与位置检查保留在原生侧，评审前与宿主一同关闭。
const EXPLORER_REVIEWED: bool = false;
fn restricted(name: &str) -> bool {
    let normalized = name.to_lowercase().replace(' ', "");
    let stem = normalized.strip_suffix(".exe").unwrap_or(&normalized);
    BLOCKED.contains(stem) && !(EXPLORER_REVIEWED && stem == "explorer")
}
fn part(s: &str) -> Res<String> {
    if s.is_empty() || s.trim() != s || s.contains(['\\', '/']) || s.chars().any(char::is_control) {
        return Err(DENY);
    }
    Ok(s.to_lowercase())
}

pub struct App {
    pub id: String,
    pub identity: String,
    name: String,
    path: Option<String>,
    _lock: Option<File>,
    pub explorer: bool,
}
impl App {
    pub fn info(&self) -> Value {
        json!({"app":self.id,"identity":self.identity,"name":self.name,"kind":"ordinary"})
    }
    pub fn matches(&self, args: &Value) -> bool {
        args["app"] == self.id && args["identity"] == self.identity
    }
}

fn package(id: &str, running: Option<(&str, &str)>) -> Res<App> {
    let (family, entry) = id.split_once('!').ok_or(DENY)?;
    let (name, _) = family.rsplit_once('_').ok_or(DENY)?;
    if entry.is_empty()
        || restricted(name)
        || restricted(entry)
        || id.len() > 256
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-!".contains(&b))
    {
        return Err(DENY);
    }
    let app = AppInfo::GetFromAppUserModelId(&HSTRING::from(id)).map_err(|_| "APP_NOT_FOUND")?;
    let pkg = app.Package().map_err(|_| DENY)?;
    let pkgid = pkg.Id().map_err(|_| DENY)?;
    if app.AppUserModelId().map_err(|_| DENY)? != id
        || pkgid.FamilyName().map_err(|_| DENY)? != family
        || !matches!(
            pkg.SignatureKind().map_err(|_| DENY)?,
            PackageSignatureKind::Store
                | PackageSignatureKind::System
                | PackageSignatureKind::Enterprise
        )
        || !pkg.Status().and_then(|s| s.VerifyIsOK()).unwrap_or(false)
    {
        return Err(DENY);
    }
    if let Some((full, path)) = running {
        let dir = pkg
            .InstalledLocation()
            .and_then(|d| d.Path())
            .map_err(|_| DENY)?
            .to_string()
            .to_lowercase();
        if dir.is_empty()
            || pkgid.FullName().map_err(|_| DENY)? != full
            || !Path::new(&path.to_lowercase()).starts_with(&dir)
        {
            return Err(DENY);
        }
    }
    let publisher = pkgid.Publisher().map_err(|_| DENY)?.to_string();
    let label = app
        .DisplayInfo()
        .and_then(|d| d.DisplayName())
        .map_err(|_| DENY)?
        .to_string();
    if publisher.is_empty() || restricted(&label) {
        return Err(DENY);
    }
    Ok(App {
        id: id.into(),
        identity: digest(json!([family, publisher]).to_string().as_bytes()),
        name: label,
        path: None,
        _lock: None,
        explorer: false,
    })
}

fn version(path: &str) -> Res<(String, String)> {
    let path = HSTRING::from(path);
    unsafe {
        let n = GetFileVersionInfoSizeW(&path, None);
        if n == 0 || n > 4 * 1024 * 1024 {
            return Err(DENY);
        }
        let mut data = vec![0u32; (n as usize).div_ceil(4)];
        GetFileVersionInfoW(&path, 0, n, data.as_mut_ptr().cast()).map_err(|_| DENY)?;
        let query = |key: &str, translation: bool| -> Option<&[u16]> {
            let mut ptr = std::ptr::null_mut();
            let mut len = 0;
            if !VerQueryValueW(
                data.as_ptr().cast(),
                &HSTRING::from(key),
                &mut ptr,
                &mut len,
            )
            .as_bool()
                || ptr.is_null()
            {
                return None;
            }
            let count = if translation { len / 2 } else { len };
            let end = (ptr as usize).checked_add(count as usize * 2)?;
            if (ptr as usize) < data.as_ptr() as usize
                || end > data.as_ptr() as usize + n as usize
                || !(ptr as usize).is_multiple_of(2)
            {
                return None;
            }
            Some(std::slice::from_raw_parts(ptr.cast(), count as usize))
        };
        for lang in query(r"\VarFileInfo\Translation", true)
            .ok_or(DENY)?
            .chunks_exact(2)
        {
            let get = |key: &str| {
                query(
                    &format!(r"\StringFileInfo\{:04x}{:04x}\{}", lang[0], lang[1], key),
                    false,
                )
                .and_then(|u| String::from_utf16(u.strip_suffix(&[0]).unwrap_or(u)).ok())
            };
            if let Some(product) = get("ProductName") {
                return Ok((product, get("OriginalFilename").unwrap_or_default()));
            }
        }
        Err(DENY)
    }
}

fn windows_dir() -> Res<String> {
    let mut buf = [0u16; 1024];
    let n = unsafe { GetWindowsDirectoryW(Some(&mut buf)) } as usize;
    if n == 0 || n >= buf.len() {
        return Err(DENY);
    }
    Ok(String::from_utf16_lossy(&buf[..n]).to_lowercase())
}

fn executable(path: &str, instance: Option<(u32, u64)>) -> Res<App> {
    let file_name = Path::new(path)
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or(DENY)?;
    let binary = part(file_name)?;
    if restricted(file_name)
        || !binary.ends_with(".exe")
        || path.as_bytes().get(1) != Some(&b':')
        || !Path::new(path).is_absolute()
    {
        return Err(DENY);
    }
    let file = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ.0)
        .open(path)
        .map_err(|_| DENY)?;
    let system = Path::new(&path.to_lowercase()).starts_with(windows_dir()?);
    let signer = trust::target_signer(path, &file, system)?;
    let (product, original) = version(path).unwrap_or_default();
    if restricted(&product) || restricted(&original) {
        return Err(DENY);
    }
    let (id, identity, name) = if let Some(signer) = signer {
        let publisher = part(&signer.publisher)?;
        let id = format!("exe:{publisher}/{}/{binary}", part(&product)?);
        let identity = digest(
            json!([digest(&signer.subject), product.to_lowercase(), binary])
                .to_string()
                .as_bytes(),
        );
        (id, identity, product)
    } else {
        // 无签名应用只绑定到当前运行实例，不能由模型指定路径启动。
        let (pid, born) = instance.ok_or(DENY)?;
        let identity = digest(json!([path, pid, born]).to_string().as_bytes());
        (
            format!("unsigned:{identity}/{binary}"),
            identity,
            format!("{file_name}（未签名，仅本次任务）"),
        )
    };
    if id.encode_utf16().count() > 256 {
        return Err(DENY);
    }
    Ok(App {
        id,
        identity,
        name,
        path: Some(path.into()),
        _lock: Some(file),
        explorer: binary == "explorer.exe",
    })
}

fn installed(id: &str) -> Res<App> {
    if id.contains('!') && !id.starts_with("exe:") {
        return package(id, None);
    }
    let rest = id.strip_prefix("exe:").ok_or("APP_NOT_FOUND")?;
    let parts: Vec<_> = rest.split('/').collect();
    if parts.len() != 3 {
        return Err(DENY);
    }
    let binary = parts[2];
    if !binary.ends_with(".exe")
        || binary.contains(['\\', ':'])
        || restricted(binary)
        || restricted(parts[1])
    {
        return Err(DENY);
    }
    let key = HSTRING::from(format!(
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{binary}"
    ));
    let mut paths = vec![format!(r"{}\System32\{binary}", windows_dir()?)];
    for hive in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        let mut buf = [0u16; 32768];
        let mut size = std::mem::size_of_val(&buf) as u32;
        if unsafe {
            RegGetValueW(
                hive,
                &key,
                PCWSTR::null(),
                RRF_RT_REG_SZ,
                None,
                Some(buf.as_mut_ptr().cast()),
                Some(&mut size),
            )
        } == ERROR_SUCCESS
        {
            let n = buf.iter().position(|&c| c == 0).ok_or(DENY)?;
            paths.push(String::from_utf16_lossy(&buf[..n]).trim_matches('"').into());
        }
    }
    for path in paths {
        if let Ok(app) = executable(&path, None) {
            if app.id == id {
                return Ok(app);
            }
        }
    }
    Err("APP_NOT_FOUND")
}

pub fn pid(hwnd: HWND) -> u32 {
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
    }
    pid
}
pub fn born(process: HANDLE) -> Res<u64> {
    let mut times = [FILETIME::default(); 4];
    let [created, exited, kernel, user] = &mut times;
    unsafe { GetProcessTimes(process, created, exited, kernel, user) }.map_err(|_| DENY)?;
    Ok((created.dwHighDateTime as u64) << 32 | created.dwLowDateTime as u64)
}
fn identify(pid: u32, requested: Option<&str>) -> Res<(App, u64)> {
    let process = trust::open(pid, PROCESS_ACCESS_RIGHTS(0))?;
    if native::process_integrity(process.0) != Some("medium") {
        return Err(DENY);
    }
    let path = trust::path(process.0)?;
    let binary = Path::new(&path)
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or(DENY)?;
    if restricted(binary) {
        return Err(DENY);
    }
    let born = born(process.0)?;
    let mut full = [0u16; 256];
    let mut n = 256;
    let app = match unsafe { GetPackageFullName(process.0, &mut n, PWSTR(full.as_mut_ptr())) } {
        APPMODEL_ERROR_NO_PACKAGE => {
            // 文件名只用于跳过不相干的窗口。准入仍需完整验签及核对 app 和 identity。
            if requested.is_some_and(|id| {
                id.rsplit_once('/')
                    .is_none_or(|(_, file)| file != binary.to_lowercase())
            }) {
                return Err("APP_NOT_FOUND");
            }
            executable(&path, Some((pid, born)))?
        }
        ERROR_SUCCESS => {
            let mut id = [0u16; 256];
            let mut count = 256;
            if unsafe { GetApplicationUserModelId(process.0, &mut count, PWSTR(id.as_mut_ptr())) }
                != ERROR_SUCCESS
            {
                return Err(DENY);
            }
            if count < 2 || n < 2 || count as usize > id.len() || n as usize > full.len() {
                return Err(DENY);
            }
            let aumid = String::from_utf16(&id[..count as usize - 1]).map_err(|_| DENY)?;
            if requested.is_some_and(|id| id != aumid) {
                return Err("APP_NOT_FOUND");
            }
            package(
                &aumid,
                Some((&String::from_utf16_lossy(&full[..n as usize - 1]), &path)),
            )?
        }
        _ => return Err(DENY),
    };
    Ok((app, born))
}

fn class(hwnd: HWND) -> String {
    let mut name = [0u16; 256];
    let n = unsafe { GetClassNameW(hwnd, &mut name) };
    String::from_utf16_lossy(&name[..n as usize])
}
fn explorer_location(hwnd: HWND) -> Res<String> {
    if class(hwnd) != "CabinetWClass" {
        return Err(DENY);
    }
    unsafe {
        let shell: IShellWindows =
            CoCreateInstance(&ShellWindows, None, CLSCTX_LOCAL_SERVER).map_err(|_| DENY)?;
        for index in 0..shell.Count().map_err(|_| DENY)? {
            let Ok(view) = shell
                .Item(&VARIANT::from(index))
                .and_then(|v| v.cast::<IWebBrowser2>())
            else {
                continue;
            };
            if view.HWND().map_err(|_| DENY)?.0 == hwnd.0 as isize {
                let location = view.LocationURL().map_err(|_| DENY)?.to_string();
                if evowork_computer_use::filesystem_location(&location) {
                    return Ok(location);
                }
                return Err(DENY);
            }
        }
    }
    Err(DENY)
}
fn visible(hwnd: HWND) -> bool {
    unsafe {
        let mut cloak = 0u32;
        IsWindowVisible(hwnd).as_bool()
            && !IsIconic(hwnd).as_bool()
            && GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 == 0
            && DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, (&mut cloak as *mut u32).cast(), 4)
                .is_ok()
            && cloak == 0
            && !matches!(
                class(hwnd).as_str(),
                "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
            )
    }
}
pub fn all() -> Res<Vec<HWND>> {
    unsafe extern "system" fn collect(hwnd: HWND, data: LPARAM) -> BOOL {
        let out = &mut *(data.0 as *mut Vec<HWND>);
        if visible(hwnd) {
            out.push(hwnd);
        }
        BOOL(1)
    }
    let mut out = vec![];
    unsafe { EnumWindows(Some(collect), LPARAM(&mut out as *mut _ as isize)) }
        .map_err(|_| INTERNAL)?;
    Ok(out)
}

pub fn bounds(hwnd: HWND, app: &App, created: u64) -> Res<Window> {
    if !visible(hwnd) {
        return Err(STALE);
    }
    let mut rect = RECT::default();
    unsafe { GetWindowRect(hwnd, &mut rect) }.map_err(|_| STALE)?;
    let dpi = unsafe { GetDpiForWindow(hwnd) };
    if dpi == 0 || rect.right <= rect.left || rect.bottom <= rect.top {
        return Err(STALE);
    }
    Ok(Window {
        window_id: (hwnd.0 as usize).to_string(),
        app: app.id.clone(),
        process_id: pid(hwnd),
        x: rect.left,
        y: rect.top,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top,
        scale: dpi as f64 / 96.,
        born: created,
        location: if app.explorer {
            Some(explorer_location(hwnd)?)
        } else {
            None
        },
    })
}

pub fn recheck(hwnd: HWND, args: &Value) -> Res<Window> {
    let p = pid(hwnd);
    if p == 0 || !visible(hwnd) {
        return Err(STALE);
    }
    let (app, created) = identify(p, None)?;
    if !app.matches(args) || p != pid(hwnd) {
        return Err(STALE);
    }
    bounds(hwnd, &app, created)
}

// 显式请求的高权限应用与查不到的应用分开处理。名称只用于拒绝，不能用于准入。
fn check_requested(id: &str) -> Res<()> {
    for hwnd in all()? {
        let Ok(process) = trust::open(pid(hwnd), PROCESS_ACCESS_RIGHTS(0)) else {
            continue;
        };
        if native::process_integrity(process.0) == Some("medium") {
            continue;
        }
        if let Some(binary) = id.strip_prefix("exe:").and_then(|s| s.rsplit('/').next()) {
            if trust::path(process.0).is_ok_and(|p| {
                Path::new(&p)
                    .file_name()
                    .is_some_and(|s| s.to_string_lossy().to_lowercase() == binary.to_lowercase())
            }) {
                return Err(DENY);
            }
        } else if id.contains('!') {
            let mut buf = [0u16; 256];
            let mut n = 256;
            if unsafe { GetApplicationUserModelId(process.0, &mut n, PWSTR(buf.as_mut_ptr())) }
                == ERROR_SUCCESS
                && n > 0
                && String::from_utf16_lossy(&buf[..n as usize - 1]).eq_ignore_ascii_case(id)
            {
                return Err(DENY);
            }
        }
    }
    Ok(())
}
pub fn running(args: &Value) -> Res<Vec<(HWND, Rc<App>, u64)>> {
    matching(Some(args), Some(arg(args, "app")?))
}
fn matching(args: Option<&Value>, requested: Option<&str>) -> Res<Vec<(HWND, Rc<App>, u64)>> {
    let mut identities = HashMap::new();
    let mut result = vec![];
    for hwnd in all()? {
        crate::monitor::check()?;
        let p = pid(hwnd);
        if let Some(id) = args.and_then(|a| a.get("window_id")) {
            if id.as_str() != Some((hwnd.0 as usize).to_string().as_str()) {
                continue;
            }
            let process = trust::open(p, PROCESS_ACCESS_RIGHTS(0))?;
            if native::process_integrity(process.0) != Some("medium") {
                return Err(DENY);
            }
        }
        let Some((app, created)) = identities
            .entry(p)
            .or_insert_with(|| identify(p, requested).ok().map(|(a, t)| (Rc::new(a), t)))
            .clone()
        else {
            continue;
        };
        if p != pid(hwnd)
            || requested.is_some_and(|id| id != app.id)
            || args.is_some_and(|a| !app.matches(a))
            || bounds(hwnd, &app, created).is_err()
        {
            continue;
        }
        result.push((hwnd, app, created));
    }
    Ok(result)
}

pub fn list(args: Option<&Value>, requested: Option<&str>) -> Res<Value> {
    let mut seen = HashSet::new();
    let mut result = vec![];
    let filter = if let Some(a) = args {
        Some(arg(a, "app")?)
    } else {
        requested
    };
    for (hwnd, app, created) in matching(args, filter)? {
        if args.is_some() {
            let win = bounds(hwnd, &app, created)?;
            result.push(json!({"window_id":win.window_id,"x":win.x,"y":win.y,"width":win.width,"height":win.height,
                "scale":win.scale,"focused":unsafe{GetForegroundWindow()}==hwnd}));
        } else if seen.insert(app.id.clone()) {
            result.push(app.info());
        }
    }
    if result.is_empty() {
        if args.is_some() {
            return Err("WINDOW_NOT_FOUND");
        }
        if let Some(id) = requested {
            check_requested(id)?;
        }
    }
    Ok(Value::Array(result))
}

pub fn activate(hwnd: HWND) -> Res<()> {
    crate::monitor::guard()?;
    unsafe {
        if GetForegroundWindow() != hwnd {
            let _ = SetForegroundWindow(hwnd);
            for _ in 0..12 {
                if GetForegroundWindow() == hwnd {
                    break;
                }
                thread::sleep(Duration::from_millis(20));
            }
        }
        if GetForegroundWindow() != hwnd {
            return Err(STALE);
        }
    }
    Ok(())
}

pub fn inspect(id: &str) -> Res<Value> {
    Ok(installed(id)?.info())
}
pub fn launch(args: &Value) -> Res<Value> {
    let id = arg(args, "app")?;
    let bg = args["background"] == true;
    let mut existing = running(args)?;
    let already = !existing.is_empty();
    if !already {
        let app = installed(id)?;
        if !app.matches(args) {
            return Err(DENY);
        }
        if let Some(path) = app.path.as_ref() {
            let dir = Path::new(path)
                .parent()
                .and_then(Path::to_str)
                .ok_or(DENY)?;
            let startup = STARTUPINFOW {
                cb: std::mem::size_of::<STARTUPINFOW>() as u32,
                dwFlags: STARTF_USESHOWWINDOW,
                wShowWindow: if bg { SW_SHOWNOACTIVATE } else { SW_SHOWNORMAL }.0 as u16,
                ..Default::default()
            };
            let mut process = PROCESS_INFORMATION::default();
            let mut command = format!("\"{path}\"\0").encode_utf16().collect::<Vec<_>>();
            crate::monitor::guard()?;
            unsafe {
                CreateProcessW(
                    &HSTRING::from(path),
                    PWSTR(command.as_mut_ptr()),
                    None,
                    None,
                    false,
                    CREATE_BREAKAWAY_FROM_JOB,
                    None,
                    &HSTRING::from(dir),
                    &startup,
                    &mut process,
                )
                .map_err(|_| DENY)?;
                drop(trust::Owned(process.hProcess));
                drop(trust::Owned(process.hThread));
            }
        } else {
            unsafe {
                if bg {
                    return Err(DENY);
                } // 包激活接口不能保证后台启动。
                crate::monitor::guard()?;
                let manager: IApplicationActivationManager =
                    CoCreateInstance(&ApplicationActivationManager, None, CLSCTX_LOCAL_SERVER)
                        .map_err(|_| DENY)?;
                manager
                    .ActivateApplication(&HSTRING::from(id), w!(""), AO_NOERRORUI)
                    .map_err(|_| DENY)?;
            }
        }
        for _ in 0..20 {
            crate::monitor::guard()?;
            thread::sleep(Duration::from_millis(150));
            existing = running(args)?;
            if !existing.is_empty() {
                break;
            }
        }
    }
    let (hwnd, app, _) = existing.first().ok_or("TIMEOUT")?;
    let win = recheck(*hwnd, args)?;
    if !bg {
        activate(*hwnd)?;
    }
    if recheck(*hwnd, args)? != win {
        return Err(STALE);
    }
    crate::monitor::activate(*hwnd, &win, bg)?;
    let mut info = app.info();
    info["alreadyRunning"] = already.into();
    Ok(info)
}
