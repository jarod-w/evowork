//! 宿主启动同一二进制的监督进程。只有监督进程持有作业句柄。
use crate::{
    native,
    state::*,
    trust::{self, Owned},
};
use std::{
    mem::{size_of, size_of_val},
    path::Path,
};
use windows::{
    core::{HSTRING, PWSTR},
    Win32::{
        Foundation::*,
        Security::{Authorization::*, *},
        Storage::FileSystem::*,
        System::{Console::*, JobObjects::*, Pipes::*, Threading::*},
    },
};

unsafe fn host(worker: bool) -> Res<(Owned, u32, [HANDLE; 2])> {
    let me = GetCurrentProcess();
    let signer = trust::signed_process(me)?;
    let mut pid = trust::parent(GetCurrentProcessId())?;
    if worker {
        let broker = trust::open(pid, PROCESS_SYNCHRONIZE)?;
        let mut in_job = BOOL::default();
        IsProcessInJob(me, None, &mut in_job).map_err(|_| DENY)?;
        if !in_job.as_bool()
            || trust::path(me)? != trust::path(broker.0)?
            || signer.der != trust::signed_process(broker.0)?.der
        {
            return Err(DENY);
        }
        pid = trust::parent(pid)?;
    }
    let parent = trust::open(pid, PROCESS_SYNCHRONIZE)?;
    let path = trust::path(parent.0)?;
    let name = Path::new(&path)
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or(DENY)?;
    if !name.eq_ignore_ascii_case("EvoWork.exe")
        || signer.der != trust::signed_process(parent.0)?.der
        || native::process_integrity(parent.0) != native::integrity()
        || WaitForSingleObject(parent.0, 0) != WAIT_TIMEOUT
    {
        return Err(DENY);
    }
    let pipes = [
        GetStdHandle(STD_INPUT_HANDLE).map_err(|_| DENY)?,
        GetStdHandle(STD_OUTPUT_HANDLE).map_err(|_| DENY)?,
    ];
    if pipes[0] == pipes[1] {
        return Err(DENY);
    }
    for pipe in pipes {
        let mut server = 0;
        if GetFileType(pipe) != FILE_TYPE_PIPE
            || GetNamedPipeServerProcessId(pipe, &mut server).is_err()
            || server != pid
        {
            return Err(DENY);
        }
    }
    Ok((parent, pid, pipes))
}
pub fn worker() -> Res<u32> {
    unsafe {
        let (_, pid, pipes) = host(true)?;
        for pipe in pipes {
            SetHandleInformation(pipe, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0)).map_err(|_| DENY)?;
        }
        Ok(pid)
    }
}

pub fn broker() -> Res<u32> {
    unsafe {
        let (parent, _, pipes) = host(false)?;
        let job = Owned(CreateJobObjectW(None, None).map_err(|_| DENY)?);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
        SetInformationJobObject(
            job.0,
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            size_of_val(&limits) as u32,
        )
        .map_err(|_| DENY)?;
        let mut size = 0;
        let _ = InitializeProcThreadAttributeList(Default::default(), 2, 0, &mut size);
        if size == 0 {
            return Err(DENY);
        }
        let mut buffer = vec![0usize; size.div_ceil(size_of::<usize>())];
        let list = LPPROC_THREAD_ATTRIBUTE_LIST(buffer.as_mut_ptr().cast());
        InitializeProcThreadAttributeList(list, 2, 0, &mut size).map_err(|_| DENY)?;
        struct Attributes(LPPROC_THREAD_ATTRIBUTE_LIST);
        impl Drop for Attributes {
            fn drop(&mut self) {
                unsafe { DeleteProcThreadAttributeList(self.0) }
            }
        }
        let _attributes = Attributes(list);
        for pipe in pipes {
            SetHandleInformation(pipe, HANDLE_FLAG_INHERIT.0, HANDLE_FLAG_INHERIT)
                .map_err(|_| DENY)?;
        }
        let jobs = [job.0];
        // 作业和句柄列表在创建时原子绑定，避免主进程崩溃留下孤儿进程。
        for (attr, handles) in [
            (PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &pipes[..]),
            (PROC_THREAD_ATTRIBUTE_JOB_LIST, &jobs[..]),
        ] {
            UpdateProcThreadAttribute(
                list,
                0,
                attr as usize,
                Some(handles.as_ptr().cast()),
                size_of_val(handles),
                None,
                None,
            )
            .map_err(|_| DENY)?;
        }
        let startup = STARTUPINFOEXW {
            lpAttributeList: list,
            StartupInfo: STARTUPINFOW {
                cb: size_of::<STARTUPINFOEXW>() as u32,
                dwFlags: STARTF_USESTDHANDLES,
                hStdInput: pipes[0],
                hStdOutput: pipes[1],
                ..Default::default()
            },
        };
        let exe = trust::path(GetCurrentProcess())?;
        let mut cmd = format!("\"{exe}\" --worker\0")
            .encode_utf16()
            .collect::<Vec<_>>();
        let mut process = PROCESS_INFORMATION::default();
        CreateProcessW(
            &HSTRING::from(exe),
            PWSTR(cmd.as_mut_ptr()),
            None,
            None,
            true,
            CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT,
            None,
            None,
            &startup.StartupInfo,
            &mut process,
        )
        .map_err(|_| DENY)?;
        let worker = Owned(process.hProcess);
        drop(Owned(process.hThread));
        if WaitForMultipleObjects(&[worker.0, parent.0], false, INFINITE) != WAIT_OBJECT_0 {
            return Err(DENY);
        }
        let mut code = 1;
        GetExitCodeProcess(worker.0, &mut code).map_err(|_| DENY)?;
        Ok(code)
    }
}

struct Local(HLOCAL);
impl Drop for Local {
    fn drop(&mut self) {
        unsafe {
            let _ = LocalFree(self.0);
        }
    }
}
// 只接受宿主本次创建的本机管道，DACL 只给当前用户。MCP 仍需通过会话 token 和序号检查。
pub fn secure_pipe(pid: u32, name: &str) -> Res<()> {
    let nonce = name
        .strip_prefix(&format!(r"\\.\pipe\ew-cua-{pid}-"))
        .ok_or(DENY)?;
    if nonce.len() != 32 || !nonce.bytes().all(|x| x.is_ascii_hexdigit()) {
        return Err(DENY);
    }
    unsafe {
        let pipe = Owned(
            CreateFileW(
                &HSTRING::from(name),
                WRITE_DAC.0 | GENERIC_READ.0 | GENERIC_WRITE.0,
                FILE_SHARE_NONE,
                None,
                OPEN_EXISTING,
                SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION,
                None,
            )
            .map_err(|_| DENY)?,
        );
        let mut server = 0;
        GetNamedPipeServerProcessId(pipe.0, &mut server).map_err(|_| DENY)?;
        if server != pid {
            return Err(DENY);
        }
        let mut handle = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut handle).map_err(|_| DENY)?;
        let token = Owned(handle);
        let mut info = [0usize; 64];
        let mut size = 0;
        GetTokenInformation(
            token.0,
            TokenUser,
            Some(info.as_mut_ptr().cast()),
            size_of_val(&info) as u32,
            &mut size,
        )
        .map_err(|_| DENY)?;
        let mut sid = PWSTR::null();
        ConvertSidToStringSidW((*info.as_ptr().cast::<TOKEN_USER>()).User.Sid, &mut sid)
            .map_err(|_| DENY)?;
        let _sid = Local(HLOCAL(sid.0.cast()));
        let sddl = HSTRING::from(format!(
            "D:P(A;;GA;;;{})",
            sid.to_string().map_err(|_| DENY)?
        ));
        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            &sddl,
            SDDL_REVISION_1,
            &mut descriptor,
            None,
        )
        .map_err(|_| DENY)?;
        let _descriptor = Local(HLOCAL(descriptor.0));
        let mut present = BOOL::default();
        let mut defaulted = BOOL::default();
        let mut acl = std::ptr::null_mut();
        GetSecurityDescriptorDacl(descriptor, &mut present, &mut acl, &mut defaulted)
            .map_err(|_| DENY)?;
        if !present.as_bool() || acl.is_null() {
            return Err(DENY);
        }
        SetSecurityInfo(
            pipe.0,
            SE_KERNEL_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            None,
            None,
            Some(acl),
            None,
        )
        .ok()
        .map_err(|_| DENY)
    }
}
