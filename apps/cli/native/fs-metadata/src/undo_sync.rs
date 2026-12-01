use std::fs::File;
use std::io;
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::fs::MetadataExt;
use std::path::PathBuf;

use napi::bindgen_prelude::AsyncTask;
use napi::{Env, Error, Result, Status, Task};
use napi_derive::napi;

use crate::macos::MacosProfile;
use crate::profile_api::Profile;

fn refused() -> Error {
    Error::new(Status::GenericFailure, "undo state could not be synced")
}

pub struct SyncUndoStateTask {
    file: File,
    path: PathBuf,
    flush: bool,
}

impl Task for SyncUndoStateTask {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<()> {
        let held = self.verify_named_object()?;
        if held.is_dir() {
            MacosProfile::verify_private_directory(&self.path, &self.file)
        } else {
            MacosProfile::verify_private_file(&self.file)
        }
        .map_err(|_| refused())?;
        self.flush()
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

impl SyncUndoStateTask {
    fn verify_named_object(&self) -> Result<std::fs::Metadata> {
        let held = self.file.metadata().map_err(|_| refused())?;
        let named = self.path.symlink_metadata().map_err(|_| refused())?;
        if named.is_symlink() || held.dev() != named.dev() || held.ino() != named.ino() {
            return Err(refused());
        }
        Ok(held)
    }

    fn flush(&self) -> Result<()> {
        if !self.flush {
            return Ok(());
        }
        loop {
            // ADR-0155 defines a process-crash barrier. libuv's macOS path
            // tries F_FULLFSYNC first, which has a different latency contract.
            if unsafe { libc::fsync(self.file.as_raw_fd()) } == 0 {
                return Ok(());
            }
            if io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
                return Err(refused());
            }
        }
    }
}

/// Duplicate before leaving the caller's stack, so a closed or reused JS descriptor
/// cannot retarget a queued blocking task.
#[napi]
pub fn sync_private_undo_descriptor(
    fd: i32,
    path: String,
    flush: Option<bool>,
) -> Result<AsyncTask<SyncUndoStateTask>> {
    Ok(AsyncTask::new(checked_descriptor(fd, path, flush)?))
}

/// The permission writer holds a short kernel claim on the calling thread.
#[napi]
pub fn sync_private_undo_descriptor_now(fd: i32, path: String, flush: Option<bool>) -> Result<()> {
    checked_descriptor(fd, path, flush)?.compute()
}

/// Also admits legacy owner-controlled readable directories for command permissions.
#[napi]
pub fn sync_permission_state_now(fd: i32, path: String, flush: bool) -> Result<()> {
    let state = checked_descriptor(fd, path, Some(flush))?;
    state.verify_named_object()?;
    crate::macos::verify_permission_state(&state.file).map_err(|_| refused())?;
    state.flush()
}

fn checked_descriptor(fd: i32, path: String, flush: Option<bool>) -> Result<SyncUndoStateTask> {
    let path = PathBuf::from(path);
    if fd < 0 || !path.is_absolute() {
        return Err(refused());
    }
    let duplicate = unsafe { libc::fcntl(fd, libc::F_DUPFD_CLOEXEC, 0) };
    if duplicate < 0 {
        return Err(refused());
    }
    Ok(SyncUndoStateTask {
        file: unsafe { File::from_raw_fd(duplicate) },
        path,
        flush: flush.unwrap_or(true),
    })
}
