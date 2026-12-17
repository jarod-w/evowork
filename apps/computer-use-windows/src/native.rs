use serde_json::{json, Value};
use std::mem::size_of_val;
use windows::Graphics::Capture::GraphicsCaptureSession;
use windows::Win32::{
    Foundation::{CloseHandle, HANDLE},
    Security::*,
    System::{Com::*, StationsAndDesktops::*, Threading::*, WinRT::*},
    UI::{Accessibility::*, WindowsAndMessaging::*},
};

pub fn health() -> Value {
    let integrity = integrity().unwrap_or("unknown");
    let (uia, wgc) = unsafe {
        if RoInitialize(RO_INIT_MULTITHREADED).is_err() {
            (false, false)
        } else {
            let uia =
                CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                    .and_then(|a| a.CreateCacheRequest())
                    .is_ok();
            let wgc = GraphicsCaptureSession::IsSupported().unwrap_or(false);
            RoUninitialize();
            (uia, wgc)
        }
    };
    let local = local_desktop();
    let print = unsafe {
        use windows::{
            core::{s, w},
            Win32::System::LibraryLoader::*,
        };
        GetModuleHandleW(w!("user32.dll"))
            .is_ok_and(|module| GetProcAddress(module, s!("PrintWindow")).is_some())
    };
    json!({
        "protocolVersion":1, "buildVersion": option_env!("EVOWORK_CUA_BUILD_VERSION").unwrap_or("dev"),
        "platform":"windows", "integrity":integrity,
        "accessibility":uia && local && integrity == "medium",
        "screenRecording":(wgc||print) && local && integrity == "medium",
        "sameSigner":crate::trust::same_parent_signer()
    })
}

pub fn integrity() -> Option<&'static str> {
    unsafe { process_integrity(GetCurrentProcess()) }
}
pub fn process_integrity(process: HANDLE) -> Option<&'static str> {
    // TOKEN_MANDATORY_LABEL 后跟 SID，缓冲区按指针对齐；任何查询失败都不得推断为普通权限。
    let mut buffer = [0usize; 64];
    let mut len = 0;
    let mut token = HANDLE::default();
    unsafe {
        OpenProcessToken(process, TOKEN_QUERY, &mut token).ok()?;
        let result = GetTokenInformation(
            token,
            TokenIntegrityLevel,
            Some(buffer.as_mut_ptr().cast()),
            size_of_val(&buffer) as u32,
            &mut len,
        );
        let _ = CloseHandle(token);
        result.ok()?;
        let sid = (*buffer.as_ptr().cast::<TOKEN_MANDATORY_LABEL>()).Label.Sid;
        if !IsValidSid(sid).as_bool() {
            return None;
        }
        let index = (*GetSidSubAuthorityCount(sid)).checked_sub(1)?;
        match *GetSidSubAuthority(sid, index.into()) {
            0x2000 => Some("medium"),
            0x3000.. => Some("high"),
            _ => None,
        }
    }
}

pub fn local_desktop() -> bool {
    unsafe {
        if GetSystemMetrics(SM_REMOTESESSION) != 0 {
            return false;
        }
        let Ok(desktop) = OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_READOBJECTS)
        else {
            return false;
        };
        let mut name = [0u16; 64];
        let result = GetUserObjectInformationW(
            HANDLE(desktop.0),
            UOI_NAME,
            Some(name.as_mut_ptr().cast()),
            size_of_val(&name) as u32,
            None,
        );
        let _ = CloseDesktop(desktop);
        result.is_ok() && name.starts_with(windows::core::w!("Default").as_wide()) && name[7] == 0
    }
}
