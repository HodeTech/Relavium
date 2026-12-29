use std::io;
use std::path::Path;

#[cfg(unix)]
fn available(dir: &Path) -> io::Result<u128> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(dir.as_os_str().as_bytes())?;
    let mut info = std::mem::MaybeUninit::<libc::statvfs>::uninit();
    // SAFETY: path is a live C string, info points to writable storage.
    if unsafe { libc::statvfs(path.as_ptr(), info.as_mut_ptr()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: statvfs initialized info on success.
    let info = unsafe { info.assume_init() };
    Ok(u128::from(info.f_bavail) * u128::from(info.f_frsize))
}

#[cfg(windows)]
fn available(dir: &Path) -> io::Result<u128> {
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::null_mut;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

    let mut path: Vec<_> = dir.as_os_str().encode_wide().collect();
    if path.contains(&0) {
        return Err(io::Error::from(io::ErrorKind::InvalidInput));
    }
    path.push(0);
    let mut bytes = 0;
    // SAFETY: path is NUL-terminated. Only the caller quota output is requested.
    if unsafe { GetDiskFreeSpaceExW(path.as_ptr(), &mut bytes, null_mut(), null_mut()) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(u128::from(bytes))
}

/// Check the caller's quota on the destination volume before starting a transfer.
pub fn require_space(dir: &Path, bytes: u64) -> io::Result<()> {
    if available(dir)? < u128::from(bytes) {
        Err(io::Error::from(io::ErrorKind::StorageFull))
    } else {
        Ok(())
    }
}
