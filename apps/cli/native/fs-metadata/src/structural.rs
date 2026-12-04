use std::ffi::CString;
use std::fs::{File, Metadata};
use std::io::{self, Read};
use std::mem::MaybeUninit;
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path};
use std::sync::{atomic::Ordering, Arc};

use napi::bindgen_prelude::{AsyncTask, Buffer, External};
use napi::{Env, Result, Task};
use napi_derive::napi;

use crate::common::{
    is_skill_stage, native_error, published_identity, valid_skill_publication, Cancellation,
    PublishedIdentity, SkillPublicationEntry, StructuralObject, StructuralParent, StructuralTarget,
    UndoMetadataProfile,
};
use crate::profile_api::{NativeFailure, Profile};

#[cfg(target_os = "linux")]
use crate::linux::LinuxProfile as CurrentProfile;
#[cfg(target_os = "macos")]
use crate::macos::MacosProfile as CurrentProfile;

fn matches_identity(meta: &Metadata, dev: &str, ino: &str, birth_ns: &str) -> bool {
    let birth = meta
        .created()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_nanos());
    birth.is_some_and(|value| value != 0 && value.to_string() == birth_ns)
        && meta.dev().to_string() == dev
        && meta.ino().to_string() == ino
}

fn name(value: &str) -> std::result::Result<CString, NativeFailure> {
    let mut parts = Path::new(value).components();
    if !matches!(parts.next(), Some(Component::Normal(part)) if part == value)
        || parts.next().is_some()
    {
        return Err(NativeFailure::Unsupported);
    }
    CString::new(value).map_err(|_| NativeFailure::Unsupported)
}

fn check_parent(witness: &StructuralParent) -> std::result::Result<File, NativeFailure> {
    let path = Path::new(&witness.path);
    if !path.is_absolute() {
        return Err(NativeFailure::Unsupported);
    }
    let parent = CurrentProfile::open_parent(path)?;
    let meta = parent.metadata().map_err(|_| NativeFailure::Changed)?;
    if !meta.is_dir() || !matches_identity(&meta, &witness.dev, &witness.ino, &witness.birth_ns) {
        return Err(NativeFailure::Changed);
    }
    #[cfg(target_os = "macos")]
    crate::macos::capture_acl(parent.as_raw_fd()).map_err(|_| NativeFailure::Unsupported)?;
    Ok(parent)
}

fn check_route(
    parent: &File,
    name: &CString,
    meta: &Metadata,
) -> std::result::Result<(), NativeFailure> {
    let mut observed = MaybeUninit::<libc::stat>::uninit();
    if unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            name.as_ptr(),
            observed.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    } != 0
    {
        return Err(NativeFailure::Changed);
    }
    let observed = unsafe { observed.assume_init() };
    if observed.st_dev as u64 != meta.dev()
        || observed.st_ino as u64 != meta.ino()
        || observed.st_mode as u32 & libc::S_IFMT as u32 != meta.mode() & libc::S_IFMT as u32
        || observed.st_nlink as u64 != meta.nlink()
    {
        return Err(NativeFailure::Changed);
    }
    Ok(())
}

fn ns(seconds: i64, nanoseconds: i64) -> i128 {
    i128::from(seconds) * 1_000_000_000 + i128::from(nanoseconds)
}

fn check_object(
    file: &File,
    expected: &StructuralObject,
    directory: bool,
) -> std::result::Result<Metadata, NativeFailure> {
    let meta = file.metadata().map_err(|_| NativeFailure::Changed)?;
    if !matches_identity(&meta, &expected.dev, &expected.ino, &expected.birth_ns)
        || if directory {
            !meta.is_dir()
        } else {
            !meta.is_file()
                || meta.nlink() != 1
                || meta.size().to_string() != expected.size
                || ns(meta.mtime(), meta.mtime_nsec()).to_string() != expected.mtime_ns
                || ns(meta.ctime(), meta.ctime_nsec()).to_string() != expected.ctime_ns
        }
    {
        return Err(NativeFailure::Changed);
    }
    Ok(meta)
}

fn check_directory_version(
    meta: &Metadata,
    expected: &StructuralObject,
) -> std::result::Result<(), NativeFailure> {
    if ns(meta.mtime(), meta.mtime_nsec()).to_string() != expected.mtime_ns
        || ns(meta.ctime(), meta.ctime_nsec()).to_string() != expected.ctime_ns
    {
        return Err(NativeFailure::Changed);
    }
    Ok(())
}

fn verify_skill_entries(
    root: &File,
    expected: &StructuralObject,
    entries: &[SkillPublicationEntry],
) -> std::result::Result<(), NativeFailure> {
    for entry in entries {
        let mut held = root.try_clone().map_err(|_| NativeFailure::Changed)?;
        for (index, part) in entry.parts.iter().enumerate() {
            let directory = entry.directory || index + 1 < entry.parts.len();
            let part = name(part)?;
            let flags = libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC;
            let flags = if directory {
                flags | libc::O_DIRECTORY
            } else {
                flags
            };
            let fd = unsafe { libc::openat(held.as_raw_fd(), part.as_ptr(), flags) };
            if fd < 0 {
                return Err(failure());
            }
            held = unsafe { File::from_raw_fd(fd) };
        }
        let meta = check_object(&held, &entry.expected, entry.directory)?;
        if entry.directory {
            check_directory_version(&meta, &entry.expected)?;
        }
    }
    check_directory_version(&check_object(root, expected, true)?, expected)
}

fn failure() -> NativeFailure {
    match io::Error::last_os_error().raw_os_error() {
        Some(libc::EEXIST | libc::ENOENT | libc::ENOTEMPTY) => NativeFailure::Changed,
        Some(libc::EPERM | libc::EACCES) => NativeFailure::AccessDenied,
        _ => NativeFailure::Unsupported,
    }
}

pub struct DirectoryTask {
    parent: StructuralParent,
    component: String,
    mask: Option<u32>,
    cancelled: Cancellation,
}

impl DirectoryTask {
    fn apply(&self) -> std::result::Result<PublishedIdentity, NativeFailure> {
        let parent = check_parent(&self.parent)?;
        let policy = CurrentProfile::capture_parent(&parent, self.mask)?;
        let child = name(&self.component)?;
        let _ = check_parent(&self.parent)?;
        CurrentProfile::recheck_parent(&policy, &parent, self.mask)?;
        if self.cancelled.load(Ordering::Acquire) {
            return Err(NativeFailure::Cancelled);
        }
        if is_skill_stage(&self.component) {
            let path = Path::new(&self.parent.path).join(&self.component);
            let file = CurrentProfile::create_private_directory_owned(&path, &mut |directory| {
                check_parent(&self.parent)?;
                let meta = directory.metadata().map_err(|_| NativeFailure::Changed)?;
                check_route(&parent, &child, &meta)
            })?;
            return published_identity(&file).ok_or(NativeFailure::PossiblyPublished);
        }
        if unsafe { libc::mkdirat(parent.as_raw_fd(), child.as_ptr(), 0o700) } != 0 {
            return Err(failure());
        }
        let flags = libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC;
        let held = unsafe { libc::openat(parent.as_raw_fd(), child.as_ptr(), flags) };
        if held < 0 {
            return Err(NativeFailure::PossiblyPublished);
        }
        let file = unsafe { File::from_raw_fd(held) };
        let current = file
            .metadata()
            .map_err(|_| NativeFailure::PossiblyPublished)?;
        check_route(&parent, &child, &current).map_err(|_| NativeFailure::PossiblyPublished)?;
        check_parent(&self.parent).map_err(|_| NativeFailure::PossiblyPublished)?;
        published_identity(&file).ok_or(NativeFailure::PossiblyPublished)
    }
}

impl Task for DirectoryTask {
    type Output = PublishedIdentity;
    type JsValue = PublishedIdentity;

    fn compute(&mut self) -> Result<Self::Output> {
        self.apply().map_err(native_error)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn make_checked_directory(
    parent: StructuralParent,
    component: String,
    mask: Option<u32>,
    cancellation: External<Cancellation>,
) -> AsyncTask<DirectoryTask> {
    AsyncTask::new(DirectoryTask {
        parent,
        component,
        mask,
        cancelled: Arc::clone(cancellation.as_ref()),
    })
}

pub struct StructuralTask {
    parent: StructuralParent,
    source: String,
    expected: StructuralObject,
    before: Option<Buffer>,
    destination: Option<StructuralTarget>,
    directory: bool,
    skill_entries: Option<Vec<SkillPublicationEntry>>,
    restore: Option<UndoMetadataProfile>,
    mask: Option<u32>,
    cancelled: Cancellation,
}

impl StructuralTask {
    fn apply(&self) -> std::result::Result<(), NativeFailure> {
        let from_parent = check_parent(&self.parent)?;
        let from = name(&self.source)?;
        let flags = libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC | libc::O_RDONLY;
        let fd = unsafe { libc::openat(from_parent.as_raw_fd(), from.as_ptr(), flags) };
        if fd < 0 {
            return Err(failure());
        }
        let file = unsafe { File::from_raw_fd(fd) };
        let initial = check_object(&file, &self.expected, self.directory)?;
        if let Some(before) = &self.before {
            if self.directory || before.len() > 8 * 1024 * 1024 {
                return Err(NativeFailure::Unsupported);
            }
            let mut actual = Vec::with_capacity(before.len() + 1);
            (&file)
                .take(before.len() as u64 + 1)
                .read_to_end(&mut actual)
                .map_err(|_| NativeFailure::Changed)?;
            if actual.as_slice() != before.as_ref() {
                return Err(NativeFailure::Changed);
            }
        }
        let target = self
            .destination
            .as_ref()
            .map(|dst| Ok((dst, check_parent(&dst.parent)?, name(&dst.name)?)))
            .transpose()?;
        let _ = check_parent(&self.parent)?;
        check_object(&file, &self.expected, self.directory)?;
        if let Some(profile) = &self.restore {
            if self.destination.is_some()
                || self.directory
                || CurrentProfile::plain_undo_file(&file)? != Some(profile.into())
                || CurrentProfile::plain_undo_creation(&from_parent, self.mask)?
                    != Some(profile.into())
            {
                return Err(NativeFailure::Changed);
            }
        }
        check_route(&from_parent, &from, &initial)?;
        if let Some(entries) = &self.skill_entries {
            let stage = Path::new(&self.parent.path).join(&self.source);
            CurrentProfile::verify_private_directory(&stage, &file)?;
            verify_skill_entries(&file, &self.expected, entries)?;
            check_route(&from_parent, &from, &initial)?;
        }
        if self.cancelled.load(Ordering::Acquire) {
            return Err(NativeFailure::Cancelled);
        }
        if let Some((dst, into_parent, into)) = target {
            if (self.directory && self.skill_entries.is_none())
                || (dst.parent.path == self.parent.path && self.source == dst.name)
            {
                return Err(NativeFailure::Unsupported);
            }
            if dst.case_only {
                if dst.parent.path != self.parent.path
                    || !self.source.eq_ignore_ascii_case(&dst.name)
                {
                    return Err(NativeFailure::Unsupported);
                }
                check_route(&into_parent, &into, &initial)?;
            }
            #[cfg(target_os = "macos")]
            let result = unsafe {
                libc::renameatx_np(
                    from_parent.as_raw_fd(),
                    from.as_ptr(),
                    into_parent.as_raw_fd(),
                    into.as_ptr(),
                    libc::RENAME_EXCL,
                )
            };
            #[cfg(target_os = "linux")]
            let result = crate::linux::rename_noreplace(&from_parent, &from, &into_parent, &into);
            if result != 0 {
                return Err(failure());
            }
            check_parent(&dst.parent).map_err(|_| NativeFailure::PossiblyPublished)?;
            check_route(&into_parent, &into, &initial)
                .map_err(|_| NativeFailure::PossiblyPublished)?;
            #[cfg(target_os = "macos")]
            if dst.case_only {
                use std::os::unix::ffi::OsStrExt;
                let mut path = [0u8; libc::PATH_MAX as usize];
                if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, path.as_mut_ptr()) } < 0
                {
                    return Err(NativeFailure::PossiblyPublished);
                }
                let length = path
                    .iter()
                    .position(|byte| *byte == 0)
                    .ok_or(NativeFailure::PossiblyPublished)?;
                let actual = Path::new(std::ffi::OsStr::from_bytes(&path[..length]));
                if actual.file_name().map(OsStrExt::as_bytes) != Some(into.as_bytes()) {
                    return Err(NativeFailure::PossiblyPublished);
                }
            }
        } else {
            let flags = if self.directory {
                libc::AT_REMOVEDIR
            } else {
                0
            };
            if unsafe { libc::unlinkat(from_parent.as_raw_fd(), from.as_ptr(), flags) } != 0 {
                return Err(failure());
            }
            let mut observed = MaybeUninit::<libc::stat>::uninit();
            let still_named = unsafe {
                libc::fstatat(
                    from_parent.as_raw_fd(),
                    from.as_ptr(),
                    observed.as_mut_ptr(),
                    libc::AT_SYMLINK_NOFOLLOW,
                )
            };
            if still_named != -1 || io::Error::last_os_error().raw_os_error() != Some(libc::ENOENT)
            {
                return Err(NativeFailure::PossiblyPublished);
            }
            if !self.directory
                && file
                    .metadata()
                    .map_err(|_| NativeFailure::PossiblyPublished)?
                    .nlink()
                    != 0
            {
                return Err(NativeFailure::PossiblyPublished);
            }
        }
        check_parent(&self.parent).map_err(|_| NativeFailure::PossiblyPublished)?;
        Ok(())
    }
}

impl Task for StructuralTask {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<()> {
        self.apply().map_err(native_error)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn apply_structural_change(
    parent: StructuralParent,
    source: String,
    expected: StructuralObject,
    before: Option<Buffer>,
    destination: Option<StructuralTarget>,
    directory: bool,
    cancellation: External<Cancellation>,
    restore: Option<UndoMetadataProfile>,
    mask: Option<u32>,
) -> AsyncTask<StructuralTask> {
    AsyncTask::new(StructuralTask {
        parent,
        source,
        expected,
        before,
        destination,
        directory,
        skill_entries: None,
        restore,
        mask,
        cancelled: Arc::clone(cancellation.as_ref()),
    })
}

#[napi]
pub fn publish_skill_directory(
    parent: StructuralParent,
    stage: String,
    expected: StructuralObject,
    target: String,
    entries: Vec<SkillPublicationEntry>,
    cancellation: External<Cancellation>,
) -> Result<AsyncTask<StructuralTask>> {
    if !valid_skill_publication(&stage, &target, &entries) {
        return Err(native_error(NativeFailure::Unsupported));
    }
    Ok(AsyncTask::new(StructuralTask {
        destination: Some(StructuralTarget {
            parent: parent.clone(),
            name: target,
            case_only: false,
        }),
        parent,
        source: stage,
        expected,
        before: None,
        directory: true,
        skill_entries: Some(entries),
        restore: None,
        mask: None,
        cancelled: Arc::clone(cancellation.as_ref()),
    }))
}

pub struct DeleteProfileTask {
    parent: StructuralParent,
    source: String,
    expected: StructuralObject,
    mask: Option<u32>,
}

impl DeleteProfileTask {
    fn profile(&self) -> std::result::Result<Option<UndoMetadataProfile>, NativeFailure> {
        let parent = check_parent(&self.parent)?;
        let source = name(&self.source)?;
        let flags = libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC | libc::O_RDONLY;
        let fd = unsafe { libc::openat(parent.as_raw_fd(), source.as_ptr(), flags) };
        if fd < 0 {
            return Err(failure());
        }
        let file = unsafe { File::from_raw_fd(fd) };
        check_object(&file, &self.expected, false)?;
        let actual = CurrentProfile::plain_undo_file(&file)?;
        let proposed = CurrentProfile::plain_undo_creation(&parent, self.mask)?;
        check_object(&file, &self.expected, false)?;
        if actual != proposed {
            return Ok(None);
        }
        Ok(actual.map(Into::into))
    }
}

impl Task for DeleteProfileTask {
    type Output = Option<UndoMetadataProfile>;
    type JsValue = Option<UndoMetadataProfile>;

    fn compute(&mut self) -> Result<Self::Output> {
        Ok(self.profile().unwrap_or(None))
    }
    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn undo_delete_profile(
    parent: StructuralParent,
    source: String,
    expected: StructuralObject,
    mask: Option<u32>,
) -> AsyncTask<DeleteProfileTask> {
    AsyncTask::new(DeleteProfileTask {
        parent,
        source,
        expected,
        mask,
    })
}
