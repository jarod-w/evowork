use crate::state::{Res, DENY};
use std::{fs::File, mem::size_of, os::windows::io::AsRawHandle};
use windows::core::{w, HSTRING, PCWSTR, PWSTR};
use windows::Win32::{
    Foundation::*,
    Security::{
        Cryptography::{Catalog::*, *},
        WinTrust::*,
    },
    System::{Diagnostics::ToolHelp::*, Threading::*},
};

pub struct Owned(pub HANDLE);
impl Drop for Owned {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}
pub fn open(pid: u32, access: PROCESS_ACCESS_RIGHTS) -> Res<Owned> {
    unsafe {
        OpenProcess(access | PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
            .map(Owned)
            .map_err(|_| DENY)
    }
}
pub fn path(process: HANDLE) -> Res<String> {
    let mut buf = vec![0u16; 32768];
    let mut n = buf.len() as u32;
    unsafe {
        QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut n)
    }
    .map_err(|_| DENY)?;
    String::from_utf16(&buf[..n as usize]).map_err(|_| DENY)
}

pub fn parent(pid: u32) -> Res<u32> {
    unsafe {
        let snapshot = Owned(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).map_err(|_| DENY)?);
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        Process32FirstW(snapshot.0, &mut entry).map_err(|_| DENY)?;
        loop {
            if entry.th32ProcessID == pid {
                return Ok(entry.th32ParentProcessID);
            }
            Process32NextW(snapshot.0, &mut entry).map_err(|_| DENY)?;
        }
    }
}

pub struct Signer {
    pub der: Vec<u8>,
    pub publisher: String,
    pub subject: Vec<u8>,
}
pub fn signed_process(process: HANDLE) -> Res<Signer> {
    let exe = path(process)?;
    embedded(&exe, None).map_err(|_| DENY)
}
pub fn same_parent_signer() -> bool {
    let check = || -> Res<bool> {
        let me = unsafe { GetCurrentProcessId() };
        let parent = open(parent(me)?, PROCESS_ACCESS_RIGHTS(0))?;
        Ok(signed_process(parent.0)?.der == signed_process(unsafe { GetCurrentProcess() })?.der)
    };
    check().unwrap_or(false)
}

fn embedded(name: &str, file: Option<&File>) -> Result<Signer, i32> {
    let path = HSTRING::from(name);
    let mut info = WINTRUST_FILE_INFO {
        cbStruct: size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: PCWSTR(path.as_ptr()),
        hFile: file.map(|f| HANDLE(f.as_raw_handle())).unwrap_or_default(),
        ..Default::default()
    };
    unsafe { verify(WTD_CHOICE_FILE, WINTRUST_DATA_0 { pFile: &mut info }) }
}

// 只有确实缺少签名的映像才能进入临时授权分支。损坏、过期、撤销和未知信任一律拒绝。
pub fn target_signer(name: &str, file: &File, system: bool) -> Res<Option<Signer>> {
    match embedded(name, Some(file)) {
        Ok(s) => Ok(Some(s)),
        Err(status) if status == TRUST_E_NOSIGNATURE.0 => {
            if system {
                unsafe { catalog(name, file) }.map(Some)
            } else {
                Ok(None)
            }
        }
        _ => Err(DENY),
    }
}

unsafe fn catalog(name: &str, file: &File) -> Res<Signer> {
    struct Cat(isize, isize);
    impl Drop for Cat {
        fn drop(&mut self) {
            unsafe {
                if self.1 != 0 {
                    let _ = CryptCATAdminReleaseCatalogContext(self.0, self.1, 0);
                }
                let _ = CryptCATAdminReleaseContext(self.0, 0);
            }
        }
    }
    let mut admin = 0;
    CryptCATAdminAcquireContext2(&mut admin, None, w!("SHA256"), None, 0).map_err(|_| DENY)?;
    let mut cat = Cat(admin, 0);
    let handle = HANDLE(file.as_raw_handle());
    let mut hash = [0u8; 32];
    let mut len = 32;
    CryptCATAdminCalcHashFromFileHandle2(admin, handle, &mut len, Some(hash.as_mut_ptr()), 0)
        .map_err(|_| DENY)?;
    if len != 32 {
        return Err(DENY);
    }
    cat.1 = CryptCATAdminEnumCatalogFromHash(admin, &hash, 0, None);
    if cat.1 == 0 {
        return Err(DENY);
    }
    let mut info = CATALOG_INFO {
        cbStruct: size_of::<CATALOG_INFO>() as u32,
        ..Default::default()
    };
    CryptCATCatalogInfoFromContext(cat.1, &mut info, 0).map_err(|_| DENY)?;
    let tag = HSTRING::from(hash.iter().map(|b| format!("{b:02X}")).collect::<String>());
    let name = HSTRING::from(name);
    let mut member = WINTRUST_CATALOG_INFO {
        cbStruct: size_of::<WINTRUST_CATALOG_INFO>() as u32,
        pcwszCatalogFilePath: PCWSTR(info.wszCatalogFile.as_ptr()),
        pcwszMemberTag: PCWSTR(tag.as_ptr()),
        pcwszMemberFilePath: PCWSTR(name.as_ptr()),
        hMemberFile: handle,
        pbCalculatedFileHash: hash.as_mut_ptr(),
        cbCalculatedFileHash: len,
        hCatAdmin: admin,
        ..Default::default()
    };
    verify(
        WTD_CHOICE_CATALOG,
        WINTRUST_DATA_0 {
            pCatalog: &mut member,
        },
    )
    .map_err(|_| DENY)
}

unsafe fn verify(choice: WINTRUST_DATA_UNION_CHOICE, info: WINTRUST_DATA_0) -> Result<Signer, i32> {
    let mut data = WINTRUST_DATA {
        cbStruct: size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        fdwRevocationChecks: WTD_REVOKE_WHOLECHAIN,
        dwUnionChoice: choice,
        Anonymous: info,
        dwStateAction: WTD_STATEACTION_VERIFY,
        dwProvFlags: WTD_CACHE_ONLY_URL_RETRIEVAL | WTD_REVOCATION_CHECK_CHAIN_EXCLUDE_ROOT,
        ..Default::default()
    };
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    let status = WinVerifyTrustEx(HWND::default(), &mut action, &mut data);
    let leaf = if status == 0 && !data.hWVTStateData.is_invalid() {
        copy_leaf(data.hWVTStateData)
    } else {
        None
    };
    data.dwStateAction = WTD_STATEACTION_CLOSE;
    WinVerifyTrustEx(HWND::default(), &mut action, &mut data);
    leaf.ok_or(status)
}

unsafe fn copy_leaf(state: HANDLE) -> Option<Signer> {
    let provider = WTHelperProvDataFromStateData(state);
    if provider.is_null() {
        return None;
    }
    let signer = WTHelperGetProvSignerFromChain(provider, 0, false, 0);
    if signer.is_null() {
        return None;
    }
    let cert = WTHelperGetProvCertFromChain(signer, 0)
        .as_ref()?
        .pCert
        .as_ref()?;
    let subject = cert.pCertInfo.as_ref()?.Subject;
    if cert.pbCertEncoded.is_null()
        || cert.cbCertEncoded == 0
        || subject.pbData.is_null()
        || subject.cbData == 0
    {
        return None;
    }
    let mut buf = [0u16; 512];
    let n = CertGetNameStringW(cert, CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, None, Some(&mut buf));
    if n <= 1 || n as usize >= buf.len() {
        return None;
    }
    Some(Signer {
        publisher: String::from_utf16(&buf[..n as usize - 1]).ok()?,
        der: std::slice::from_raw_parts(cert.pbCertEncoded, cert.cbCertEncoded as usize).to_vec(),
        subject: std::slice::from_raw_parts(subject.pbData, subject.cbData as usize).to_vec(),
    })
}
