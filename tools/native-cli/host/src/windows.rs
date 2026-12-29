//! Check file identity and access on the same open handle. Installation paths
//! are local to this user's account. Callers check the directory chain in order.
use crate::require;
use std::fs::OpenOptions;
use std::io::{self, Error};
use std::mem::{offset_of, size_of};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Component, Path, PathBuf, Prefix};
use std::process::{Command, ExitStatus};
use std::ptr;
use std::sync::OnceLock;
use windows_sys::Win32::Foundation::{
    ERROR_INVALID_HANDLE, ERROR_SUCCESS, GENERIC_ALL, GENERIC_WRITE, LocalFree,
};
use windows_sys::Win32::Security::Authorization::{GetSecurityInfo, SE_FILE_OBJECT};
use windows_sys::Win32::Security::*;
use windows_sys::Win32::Storage::FileSystem::*;
use windows_sys::Win32::System::Console::{CTRL_BREAK_EVENT, CTRL_C_EVENT, SetConsoleCtrlHandler};
use windows_sys::Win32::System::SystemServices::{ACCESS_ALLOWED_ACE_TYPE, ACCESS_DENIED_ACE_TYPE};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

// A generic read grant also includes READ_CONTROL and SYNCHRONIZE, so do
// not use FILE_GENERIC_WRITE as the mask for a possible write.
const MODIFY: u32 = GENERIC_ALL
    | GENERIC_WRITE
    | WRITE_DAC
    | WRITE_OWNER
    | DELETE
    | FILE_WRITE_DATA
    | FILE_APPEND_DATA
    | FILE_WRITE_ATTRIBUTES
    | FILE_WRITE_EA
    | FILE_DELETE_CHILD;

struct Descriptor(PSECURITY_DESCRIPTOR);

impl Drop for Descriptor {
    fn drop(&mut self) {
        // SAFETY: GetSecurityInfo allocates one descriptor with LocalAlloc.
        unsafe { LocalFree(self.0) };
    }
}

// Cache only the process principal. The file's owner and DACL are always
// read from the live handle. CopySid preserves alignment and avoids caching
// a pointer into a temporary TOKEN_USER buffer.
type Principal = [u64; (SECURITY_MAX_SID_SIZE as usize).div_ceil(8)];

fn principal() -> io::Result<Principal> {
    let mut handle = ptr::null_mut();
    // SAFETY: On success the token is an owned kernel handle. TokenUser
    // writes the SID into the aligned buffer and points to it from TOKEN_USER.
    unsafe {
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut handle) == 0 {
            return Err(Error::last_os_error());
        }
        let token = OwnedHandle::from_raw_handle(handle);
        const SIZE: usize = size_of::<TOKEN_USER>() + SECURITY_MAX_SID_SIZE as usize;
        let mut buf = [0u64; SIZE.div_ceil(8)];
        let mut used = 0;
        if GetTokenInformation(
            token.as_raw_handle(),
            TokenUser,
            buf.as_mut_ptr().cast(),
            SIZE as u32,
            &mut used,
        ) == 0
        {
            return Err(Error::last_os_error());
        }
        require(used as usize >= size_of::<TOKEN_USER>())?;
        let sid = (*buf.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        require(!sid.is_null() && IsValidSid(sid) != 0)?;
        let mut copy = Principal::default();
        require(CopySid(SECURITY_MAX_SID_SIZE, copy.as_mut_ptr().cast(), sid) != 0)?;
        Ok(copy)
    }
}

// SAFETY: owner must refer to a validated SID in a live descriptor.
unsafe fn check_owner(owner: PSID) -> io::Result<()> {
    static USER: OnceLock<Principal> = OnceLock::new();
    let sid = match USER.get() {
        Some(sid) => sid,
        None => {
            let value = principal()?;
            USER.get_or_init(|| value)
        }
    };
    // SAFETY: EqualSid only reads the two valid SIDs.
    require(unsafe { EqualSid(owner, sid.as_ptr().cast_mut().cast()) } != 0)
}

/// An environment variable alone cannot authorize a redirected command
/// switch. Ask Windows for the actual redirected folder.
pub(crate) fn roaming_folder() -> io::Result<PathBuf> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::System::Com::CoTaskMemFree;
    use windows_sys::Win32::UI::Shell::{FOLDERID_RoamingAppData, SHGetKnownFolderPath};
    let mut path = ptr::null_mut();
    // SAFETY: the OS allocates a terminated string on success. Free its
    // allocation even on failure, after copying any successful result.
    unsafe {
        let result = SHGetKnownFolderPath(&FOLDERID_RoamingAppData, 0, ptr::null_mut(), &mut path);
        let folder = if result == 0 && !path.is_null() {
            let mut len = 0;
            while *path.add(len) != 0 {
                len += 1;
            }
            Ok(PathBuf::from(OsString::from_wide(
                std::slice::from_raw_parts(path, len),
            )))
        } else {
            Err(Error::other("permissions"))
        };
        CoTaskMemFree(path.cast());
        folder
    }
}

// Reject ambiguous grants rather than trying to compute an effective ACL
// for every other account and every possible group membership.
// SAFETY: owner and acl must be borrowed from a live descriptor.
unsafe fn check_acl(owner: PSID, acl: *mut ACL) -> io::Result<()> {
    // SAFETY: Both pointers borrow a live GetSecurityInfo descriptor. Validate
    // the ACL and ACE kind/size before reading the corresponding variable SID.
    unsafe {
        require(!acl.is_null() && IsValidAcl(acl) != 0)?;
        for index in 0..u32::from((*acl).AceCount) {
            let mut entry = ptr::null_mut();
            require(GetAce(acl, index, &mut entry) != 0 && !entry.is_null())?;
            let header = &*entry.cast::<ACE_HEADER>();
            if u32::from(header.AceType) == ACCESS_DENIED_ACE_TYPE {
                continue;
            }
            let offset = offset_of!(ACCESS_ALLOWED_ACE, SidStart);
            let size = usize::from(header.AceSize);
            require(u32::from(header.AceType) == ACCESS_ALLOWED_ACE_TYPE && size >= offset + 8)?;
            if (*entry.cast::<ACCESS_ALLOWED_ACE>()).Mask & MODIFY == 0 {
                continue;
            }
            let sid = entry.cast::<u8>().add(offset).cast();
            require(IsValidSid(sid) != 0 && GetLengthSid(sid) as usize <= size - offset)?;
            require(
                EqualSid(owner, sid) != 0
                    // Python 3.13 creates private directories with OWNER RIGHTS.
                    // validate() requires this object's owner to be the current user.
                    || IsWellKnownSid(sid, WinCreatorOwnerRightsSid) != 0
                    || IsWellKnownSid(sid, WinLocalSystemSid) != 0
                    || IsWellKnownSid(sid, WinBuiltinAdministratorsSid) != 0
                    || (u32::from(header.AceFlags) & INHERIT_ONLY_ACE != 0
                        && IsWellKnownSid(sid, WinCreatorOwnerSid) != 0),
            )?;
        }
    }
    Ok(())
}

pub(crate) fn local_path(path: &Path) -> io::Result<()> {
    let mut parts = path.components();
    require(matches!(parts.next(), Some(Component::Prefix(p))
        if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))))?;
    require(parts.next() == Some(Component::RootDir))?;
    for part in parts {
        require(
            matches!(part, Component::Normal(name) if !name.as_encoded_bytes().contains(&b':')),
        )?;
    }
    Ok(())
}

pub fn validate(path: &Path) -> io::Result<()> {
    local_path(path)?;
    let file = OpenOptions::new()
        .read(true)
        .access_mode(READ_CONTROL | FILE_READ_ATTRIBUTES)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)?;
    let handle = file.as_raw_handle();
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    let (mut owner, mut acl, mut allocated) = (ptr::null_mut(), ptr::null_mut(), ptr::null_mut());
    // SAFETY: file owns handle until the end of this function. Owner and DACL
    // are borrowed from the returned descriptor until Descriptor::drop.
    unsafe {
        require(GetFileType(handle) == FILE_TYPE_DISK)?;
        if GetFileInformationByHandle(handle, &mut info) == 0 {
            return Err(Error::last_os_error());
        }
        require(
            info.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DEVICE) == 0,
        )?;
        require(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0 || info.nNumberOfLinks == 1)?;
        let status = GetSecurityInfo(
            handle,
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            &mut owner,
            ptr::null_mut(),
            &mut acl,
            ptr::null_mut(),
            &mut allocated,
        );
        if status != ERROR_SUCCESS {
            return Err(Error::from_raw_os_error(status as i32));
        }
        let descriptor = Descriptor(allocated);
        require(!descriptor.0.is_null() && IsValidSecurityDescriptor(descriptor.0) != 0)?;
        require(!owner.is_null() && IsValidSid(owner) != 0)?;
        check_owner(owner)?;
        check_acl(owner, acl)
    }
}

pub fn runtime_lease(layout: &crate::Layout) -> io::Result<std::fs::File> {
    use windows_sys::Win32::Foundation::{HANDLE_FLAG_INHERIT, SetHandleInformation};
    let path = layout.root.join("runtime-lease");
    crate::ordinary(&path, 0)?;
    let handle = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    // SAFETY: This single-threaded launcher creates only the private Node
    // process. Windows keeps the file's share reservation in the child.
    if unsafe {
        SetHandleInformation(
            handle.as_raw_handle(),
            HANDLE_FLAG_INHERIT,
            HANDLE_FLAG_INHERIT,
        )
    } == 0
    {
        return Err(Error::last_os_error());
    }
    Ok(handle)
}

unsafe extern "system" fn hold_session(event: u32) -> i32 {
    i32::from(matches!(event, CTRL_C_EVENT | CTRL_BREAK_EVENT))
}

/// Keep the session lease while the child processes console interrupts.
/// Register a real handler. The null-handler "ignore" flag is inherited.
pub fn status(cmd: &mut Command) -> io::Result<ExitStatus> {
    // SAFETY: The handler uses no captured data, allocation or blocking I/O.
    if unsafe { SetConsoleCtrlHandler(Some(hold_session), 1) } == 0 {
        let error = Error::last_os_error();
        if error.raw_os_error() == Some(ERROR_INVALID_HANDLE as i32) {
            return cmd.status(); // Detached from a console.
        }
        return Err(error);
    }
    let result = cmd.status();
    // SAFETY: Remove exactly the handler installed by this launcher.
    unsafe { SetConsoleCtrlHandler(Some(hold_session), 0) };
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_holds_an_independent_lease() {
        use std::process::Stdio;
        // Isolate the inheritable handle from parallel tests spawning children.
        if std::env::var_os("TEST_SINGLE_LAUNCHER").is_none() {
            let status = Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "windows::tests::runtime_holds_an_independent_lease",
                ])
                .env("TEST_SINGLE_LAUNCHER", "1")
                .status()
                .unwrap();
            assert!(status.success());
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let layout = crate::Layout {
            root: tmp.path().into(),
            command: tmp.path().join("unused"),
        };
        drop(layout.exclusive().unwrap());
        let lease = runtime_lease(&layout).unwrap();
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "windows::tests::wait_for_input"])
            .env("DELIVERY_WAIT_FOR_INPUT", "1")
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        drop(lease);
        let blocked = layout.exclusive().unwrap_err();
        drop(child.stdin.take());
        assert!(child.wait().unwrap().success());
        assert_eq!(blocked.kind(), io::ErrorKind::WouldBlock);
        assert_eq!(crate::delivery::reason(&blocked), "busy");
        drop(layout.exclusive().unwrap());
    }

    #[test]
    fn wait_for_input() {
        if std::env::var_os("DELIVERY_WAIT_FOR_INPUT").is_some() {
            use std::io::Read;
            std::io::stdin().read_to_end(&mut Vec::new()).unwrap();
        }
    }

    #[test]
    fn access_grants_restrict_writers_including_inherited_grants() {
        use windows_sys::Win32::Security::Authorization::{
            ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
        };
        for (grants, expected) in [
            ("(A;;FA;;;SY)(A;;FA;;;BA)(A;;FR;;;WD)", true),
            ("P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;OW)", true),
            ("(A;;FA;;;OW)(A;;FW;;;BU)", false),
            ("(A;OICIIO;FA;;;CO)", true),
            ("(A;;FW;;;WD)", false),
            ("(A;OICIIO;FW;;;BU)", false),
            ("(A;;WD;;;AU)", false),
            ("(A;;0x40;;;WD)", false),
        ] {
            let text: Vec<_> = format!("O:SYD:{grants}\0").encode_utf16().collect();
            let (mut allocated, mut owner, mut acl) =
                (ptr::null_mut(), ptr::null_mut(), ptr::null_mut());
            let (mut defaulted, mut present) = (0, 0);
            // SAFETY: SDDL input is terminated and the descriptor owns both pointers.
            unsafe {
                assert_ne!(
                    ConvertStringSecurityDescriptorToSecurityDescriptorW(
                        text.as_ptr(),
                        SDDL_REVISION_1,
                        &mut allocated,
                        ptr::null_mut()
                    ),
                    0
                );
                let descriptor = Descriptor(allocated);
                assert_ne!(
                    GetSecurityDescriptorOwner(descriptor.0, &mut owner, &mut defaulted),
                    0
                );
                assert_ne!(
                    GetSecurityDescriptorDacl(descriptor.0, &mut present, &mut acl, &mut defaulted),
                    0
                );
                assert_ne!(present, 0);
                assert_eq!(check_acl(owner, acl).is_ok(), expected, "{grants}");
            }
        }
    }

    #[test]
    fn windows_lease_handles_only_interrupts() {
        unsafe {
            assert_eq!(hold_session(CTRL_C_EVENT), 1);
            assert_eq!(hold_session(CTRL_BREAK_EVENT), 1);
            assert_eq!(hold_session(2), 0);
        }
        assert_eq!(MODIFY & FILE_GENERIC_READ, 0);
        assert_ne!(MODIFY & FILE_GENERIC_WRITE, 0);
    }

    #[test]
    fn validate_checks_the_live_file_dacl() -> io::Result<()> {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Security::Authorization::{
            ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
        };
        let root = tempfile::tempdir()?;
        let path = root.path().join("empty");
        std::fs::write(&path, [])?;
        validate(&path)?;
        let name: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
        // Deny the same write before granting it. The verifier must reject
        // the ambiguous ACL without giving anyone write access to this file.
        let acl: Vec<_> = "D:P(D;;0x4;;;BU)(A;;FA;;;OW)(A;;0x4;;;BU)\0"
            .encode_utf16()
            .collect();
        let mut allocated = ptr::null_mut();
        // SAFETY: both strings are terminated. The descriptor stays alive
        // until the file's new DACL has been applied.
        unsafe {
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                acl.as_ptr(),
                SDDL_REVISION_1,
                &mut allocated,
                ptr::null_mut(),
            ) == 0
            {
                return Err(Error::last_os_error());
            }
            let descriptor = Descriptor(allocated);
            if SetFileSecurityW(name.as_ptr(), DACL_SECURITY_INFORMATION, descriptor.0) == 0 {
                return Err(Error::last_os_error());
            }
        }
        assert!(validate(&path).is_err());
        Ok(())
    }

    #[test]
    fn ordinary_command_rejects_an_extra_link() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("Relavium Çalıştır.exe");
        std::fs::write(&path, b"test").unwrap();
        validate(&path).unwrap();
        std::fs::hard_link(&path, root.path().join("another")).unwrap();
        assert!(validate(&path).is_err());
    }
}
