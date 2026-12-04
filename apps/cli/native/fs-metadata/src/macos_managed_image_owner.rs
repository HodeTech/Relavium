//! Read-only proof that the identified system image helper holds the pinned backing vnode.
use std::ffi::CStr;
use std::mem::{size_of, MaybeUninit};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::time::Instant;

use napi::bindgen_prelude::AsyncTask;
use napi::{Env, Result, Task};
use napi_derive::napi;

use super::check_deadline;

const MAX_PROCESS_FILES: usize = 128;
// From the macOS SDK's <sys/proc_info.h>. libc supplies the enclosing vnode metadata.
const PROC_PIDFDVNODEINFO: libc::c_int = 1;
const SYSTEM_HELPER: &[u8] = b"/System/Library/PrivateFrameworks/DiskImages.framework/Versions/A/Resources/diskimages-helper";

pub(super) fn helper_exited(witness: &str) -> Option<bool> {
    let mut parts = witness.split(':');
    let pid = parts
        .next()?
        .parse::<i32>()
        .ok()
        .filter(|value| *value > 0)?;
    let seconds = parts.next()?.parse::<u64>().ok()?;
    let micros = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() || micros > 999_999 {
        return None;
    }
    let mut info = MaybeUninit::<libc::proc_bsdinfo>::uninit();
    let length = size_of::<libc::proc_bsdinfo>() as i32;
    let read = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTBSDINFO,
            0,
            info.as_mut_ptr().cast(),
            length,
        )
    };
    if read == length {
        let info = unsafe { info.assume_init() };
        return (info.pbi_pid == pid as u32)
            .then_some((info.pbi_start_tvsec, info.pbi_start_tvusec) != (seconds, micros));
    }
    if unsafe { libc::kill(pid, 0) } != 0
        && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
    {
        return Some(true);
    }
    None
}

#[repr(C)]
struct ProcFileInfo {
    open_flags: u32,
    status: u32,
    offset: libc::off_t,
    kind: i32,
    guard_flags: u32,
}

#[repr(C)]
struct VnodeFileInfo {
    file: ProcFileInfo,
    vnode: libc::vnode_info,
}

pub(super) fn process_start_stamp(pid: i32, owner: u32) -> Option<(u64, u64)> {
    if pid <= 0 {
        return None;
    }
    let mut info = MaybeUninit::<libc::proc_bsdinfo>::uninit();
    let length = size_of::<libc::proc_bsdinfo>() as i32;
    if unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTBSDINFO,
            0,
            info.as_mut_ptr().cast(),
            length,
        )
    } != length
    {
        return None;
    }
    let info = unsafe { info.assume_init() };
    if info.pbi_pid != pid as u32 || info.pbi_uid != owner || info.pbi_ruid != owner {
        return None;
    }
    Some((info.pbi_start_tvsec, info.pbi_start_tvusec))
}

fn process_identity(pid: i32, owner: u32) -> Option<(u64, u64)> {
    let start = process_start_stamp(pid, owner)?;
    let mut path = [0; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    let found = unsafe { libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) };
    if found <= 0 || found as usize >= path.len() {
        return None;
    }
    if CStr::from_bytes_until_nul(&path).ok()?.to_bytes() != SYSTEM_HELPER {
        return None;
    }
    Some(start)
}

fn descriptor_stat(fd: RawFd) -> Option<libc::stat> {
    let mut stat = MaybeUninit::<libc::stat>::uninit();
    if unsafe { libc::fstat(fd, stat.as_mut_ptr()) } != 0 {
        return None;
    }
    Some(unsafe { stat.assume_init() })
}

fn has_backing_descriptor(pid: i32, backing: &libc::stat, deadline: Instant) -> Option<bool> {
    let mut files = [const { MaybeUninit::<libc::proc_fdinfo>::uninit() }; MAX_PROCESS_FILES + 1];
    let capacity = size_of::<libc::proc_fdinfo>() * files.len();
    let read = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDLISTFDS,
            0,
            files.as_mut_ptr().cast(),
            capacity as i32,
        )
    };
    let entry_size = size_of::<libc::proc_fdinfo>();
    if read <= 0 || read as usize % entry_size != 0 || read as usize >= capacity {
        return None;
    }
    for file in &files[..read as usize / entry_size] {
        check_deadline(deadline).ok()?;
        let file = unsafe { file.assume_init_ref() };
        if file.proc_fdtype != libc::PROX_FDTYPE_VNODE as u32 {
            continue;
        }
        let mut vnode = MaybeUninit::<VnodeFileInfo>::uninit();
        let length = size_of::<VnodeFileInfo>() as i32;
        if unsafe {
            libc::proc_pidfdinfo(
                pid,
                file.proc_fd,
                PROC_PIDFDVNODEINFO,
                vnode.as_mut_ptr().cast(),
                length,
            )
        } != length
        {
            return None;
        }
        let stat = unsafe { vnode.assume_init() }.vnode.vi_stat;
        if stat.vst_dev == backing.st_dev as u32
            && stat.vst_ino == backing.st_ino
            && stat.vst_birthtime == backing.st_birthtime
            && stat.vst_birthtimensec == backing.st_birthtime_nsec
            && stat.vst_mode == backing.st_mode
            && stat.vst_uid == backing.st_uid
            && stat.vst_gid == backing.st_gid
            && stat.vst_nlink == 1
        {
            return Some(true);
        }
    }
    Some(false)
}

pub(super) fn prove_backing(backing: &impl AsRawFd, pid: i32, deadline: Instant) -> Option<String> {
    check_deadline(deadline).ok()?;
    let initial = descriptor_stat(backing.as_raw_fd())?;
    let operator = unsafe { libc::geteuid() };
    if initial.st_uid != operator
        || initial.st_nlink != 1
        || initial.st_mode & libc::S_IFMT != libc::S_IFREG
        || initial.st_mode & 0o7077 != 0
    {
        return None;
    }
    let start = process_identity(pid, operator)?;
    if !has_backing_descriptor(pid, &initial, deadline)?
        || process_identity(pid, operator)? != start
    {
        return None;
    }
    let final_stat = descriptor_stat(backing.as_raw_fd())?;
    if super::Binding::new(&final_stat) != super::Binding::new(&initial) || final_stat.st_nlink != 1
    {
        return None;
    }
    check_deadline(deadline).ok()?;
    Some(format!("{pid}:{}:{}", start.0, start.1))
}

pub struct ObserveImageOwner {
    backing: Option<OwnedFd>,
    pid: i32,
    deadline: Instant,
}

impl Task for ObserveImageOwner {
    type Output = Option<String>;
    type JsValue = Option<String>;

    fn compute(&mut self) -> Result<Self::Output> {
        Ok(self
            .backing
            .take()
            .and_then(|file| prove_backing(&file, self.pid, self.deadline)))
    }

    fn resolve(&mut self, _env: Env, proof: Self::Output) -> Result<Self::JsValue> {
        Ok(proof)
    }
}

#[napi]
pub fn check_macos_image_backing(fd: i32, pid: i32) -> AsyncTask<ObserveImageOwner> {
    // Duplicate on the caller's thread before the worker can outlive the original descriptor.
    let duplicate = unsafe { libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 0) };
    let backing = (duplicate >= 0).then(|| unsafe { OwnedFd::from_raw_fd(duplicate) });
    AsyncTask::new(ObserveImageOwner {
        backing,
        pid,
        deadline: Instant::now() + super::MAX_WORK_TIME,
    })
}
