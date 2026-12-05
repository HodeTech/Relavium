//! Private Linux output check. A positive result only means that this refusal check passed.

use std::mem::MaybeUninit;

use napi_derive::napi;

/// The synchronous caller keeps the read descriptor alive and checks its route and identity.
#[napi]
pub fn linux_overlay_entry_has_no_attributes(fd: i32) -> bool {
    inspect(fd, Kind::Plain)
}

/// Bounded kernel bookkeeping can accompany an independently verified merged view.
#[napi]
pub fn linux_overlay_bookkeeping_attributes_supported(fd: i32, role: u32) -> bool {
    let profile = match role {
        0 => Kind::Root,
        1 => Kind::Directory,
        2 => Kind::Replacement,
        _ => return false,
    };
    inspect(fd, profile)
}

#[derive(Clone, Copy)]
enum Kind {
    Plain,
    Root,
    Directory,
    Replacement,
}

fn inspect(fd: i32, profile: Kind) -> bool {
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
    let file = kind == libc::S_IFREG && stat.st_nlink == 1;
    let directory = kind == libc::S_IFDIR;
    let matches = match profile {
        Kind::Plain => directory || file,
        Kind::Root | Kind::Directory => directory,
        Kind::Replacement => file,
    };
    if !matches {
        return false;
    }
    let size = unsafe { libc::flistxattr(fd, std::ptr::null_mut(), 0) };
    if size == 0 {
        return true;
    }
    let mut names = [0; 128];
    if matches!(profile, Kind::Plain) || size < 0 || size as usize > names.len() {
        return false;
    }
    // Read bounded names only. Bookkeeping never authorizes a change on its own.
    let actual = unsafe { libc::flistxattr(fd, names.as_mut_ptr().cast(), names.len()) };
    if actual != size || names[size as usize - 1] != 0 {
        return false;
    }
    let mut seen = 0u8;
    for name in names[..size as usize - 1].split(|byte| *byte == 0) {
        let tag = match (profile, name) {
            (Kind::Root, b"user.overlay.uuid") => 1,
            (Kind::Root | Kind::Directory, b"user.overlay.impure") => 2,
            (Kind::Directory | Kind::Replacement, b"user.overlay.origin") => 4,
            _ => return false,
        };
        if seen & tag != 0 {
            return false;
        }
        seen |= tag;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::{
        linux_overlay_bookkeeping_attributes_supported, linux_overlay_entry_has_no_attributes,
    };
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
        assert!(linux_overlay_bookkeeping_attributes_supported(
            read.as_raw_fd(),
            2
        ));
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
        assert!(!linux_overlay_bookkeeping_attributes_supported(
            read.as_raw_fd(),
            2
        ));
        std::fs::remove_file(&path).expect("unlink fixture");
    }
}
