//! Private Linux output check. A positive result only means that this refusal check passed.

use std::mem::MaybeUninit;

use napi_derive::napi;

/// The synchronous caller keeps the read descriptor alive and checks its route and identity.
#[napi]
pub fn linux_overlay_entry_has_no_attributes(fd: i32) -> bool {
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    if flags < 0 || flags & (libc::O_PATH | libc::O_ACCMODE) != libc::O_RDONLY {
        return false;
    }
    let mut stat = MaybeUninit::<libc::stat>::uninit();
    if unsafe { libc::fstat(fd, stat.as_mut_ptr()) } != 0 {
        return false;
    }
    let stat = unsafe { stat.assume_init() };
    let kind = stat.st_mode & libc::S_IFMT;
    if kind != libc::S_IFDIR && (kind != libc::S_IFREG || stat.st_nlink != 1) {
        return false;
    }
    // Size-only query. Attribute contents never enter the host or change plan.
    unsafe { libc::flistxattr(fd, std::ptr::null_mut(), 0) == 0 }
}

#[cfg(test)]
mod tests {
    use super::linux_overlay_entry_has_no_attributes;
    use std::fs::{File, OpenOptions};
    use std::os::fd::AsRawFd;

    #[test]
    fn ordinary_metadata_passes_and_an_attribute_refuses() {
        let path = std::env::temp_dir().join(format!("relavium-attribute-{}", std::process::id()));
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .expect("private fixture");
        let read = File::open(&path).expect("read fixture");
        assert!(linux_overlay_entry_has_no_attributes(read.as_raw_fd()));
        assert!(!linux_overlay_entry_has_no_attributes(file.as_raw_fd()));
        assert_eq!(
            unsafe {
                libc::fsetxattr(
                    file.as_raw_fd(),
                    c"user.relavium_fixture".as_ptr(),
                    b"fixture".as_ptr().cast(),
                    b"fixture".len(),
                    0,
                )
            },
            0
        );
        assert!(!linux_overlay_entry_has_no_attributes(read.as_raw_fd()));
        assert!(!linux_overlay_entry_has_no_attributes(-1));
        std::fs::remove_file(&path).expect("unlink fixture");
    }
}
