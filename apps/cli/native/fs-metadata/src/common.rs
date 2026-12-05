//! Joined Node-API tasks for prepared metadata, staged publication and recovery.
use std::fs::{File, OpenOptions};
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
#[cfg(windows)]
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use napi::bindgen_prelude::{AsyncTask, External};
use napi::{Env, Error, Result, Status, Task};
use napi_derive::napi;

#[cfg(target_os = "linux")]
use crate::linux::LinuxProfile as CurrentProfile;
#[cfg(target_os = "macos")]
use crate::macos::MacosProfile as CurrentProfile;
use crate::profile_api::{NativeIdentity, Profile, WriteOperation};
#[cfg(windows)]
use crate::windows::WindowsProfile as CurrentProfile;

#[cfg(unix)]
fn open_source(path: &Path) -> std::io::Result<File> {
    OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
}
#[cfg(windows)]
fn open_source(path: &Path) -> std::io::Result<File> {
    use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
    OpenOptions::new()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
}

pub struct PreparedSource {
    source: File,
    path: PathBuf,
    operation: WriteOperation,
    snapshot: <CurrentProfile as Profile>::ExistingSnapshot,
    identity: NativeIdentity,
    parent: File,
    parent_path: PathBuf,
    parent_snapshot: <CurrentProfile as Profile>::ParentSnapshot,
}

type SharedPrepared = Arc<Mutex<Option<PreparedSource>>>;

fn refusal() -> Error {
    Error::new(
        Status::GenericFailure,
        "filesystem metadata preparation refused",
    )
}

pub struct PrepareExistingTask {
    path: PathBuf,
    operation: WriteOperation,
    mask: Option<u32>,
}

impl Task for PrepareExistingTask {
    type Output = SharedPrepared;
    type JsValue = External<SharedPrepared>;

    fn compute(&mut self) -> Result<Self::Output> {
        if !self.path.is_absolute() {
            return Err(refusal());
        }
        let source = open_source(&self.path).map_err(|_| refusal())?;
        let snapshot = CurrentProfile::capture_existing(&source, &self.path, self.operation)
            .map_err(|_| refusal())?;
        let identity = CurrentProfile::identity(&source).map_err(|_| refusal())?;
        let parent_path = self.path.parent().ok_or_else(refusal)?.to_path_buf();
        let parent = CurrentProfile::open_parent(&parent_path).map_err(|_| refusal())?;
        let parent_snapshot =
            CurrentProfile::capture_parent(&parent, self.mask).map_err(|_| refusal())?;
        Ok(Arc::new(Mutex::new(Some(PreparedSource {
            source,
            path: self.path.clone(),
            operation: self.operation,
            snapshot,
            identity,
            parent,
            parent_path,
            parent_snapshot,
        }))))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(External::new(output))
    }
}

#[napi(object)]
pub struct PreparedIdentity {
    pub dev: String,
    pub ino: String,
}

#[napi(object)]
pub struct PublishedIdentity {
    pub dev: String,
    pub ino: String,
    pub birth_ns: String,
}

#[napi(object)]
#[derive(Clone)]
pub struct StructuralParent {
    pub path: String,
    pub dev: String,
    pub ino: String,
    pub birth_ns: String,
}

#[napi(object)]
pub struct StructuralObject {
    pub dev: String,
    pub ino: String,
    pub birth_ns: String,
    pub size: String,
    pub mtime_ns: String,
    pub ctime_ns: String,
}

#[napi(object)]
pub struct StructuralTarget {
    pub parent: StructuralParent,
    pub name: String,
    pub case_only: bool,
}

#[napi(object)]
pub struct SkillPublicationEntry {
    pub parts: Vec<String>,
    pub expected: StructuralObject,
    pub directory: bool,
}

#[napi(object)]
pub struct SkillManifestPublication {
    pub expected: StructuralObject,
    pub entries: Vec<SkillPublicationEntry>,
}

pub fn is_skill_stage(stage: &str) -> bool {
    stage
        .strip_prefix(".relavium-skill-import-")
        .is_some_and(|nonce| {
            nonce.len() == 32 && nonce.bytes().all(|byte| byte.is_ascii_hexdigit())
        })
}

pub fn valid_skill_publication(stage: &str, name: &str, entries: &[SkillPublicationEntry]) -> bool {
    is_skill_stage(stage)
        && !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        && (1..=80).contains(&entries.len())
        && entries
            .iter()
            .all(|entry| (1..=8).contains(&entry.parts.len()))
}

#[napi(object)]
pub struct UndoMetadataProfile {
    pub uid: u32,
    pub gid: u32,
    pub mode: u32,
}

impl From<crate::profile_api::UndoCreationProfile> for UndoMetadataProfile {
    fn from(value: crate::profile_api::UndoCreationProfile) -> Self {
        Self {
            uid: value.uid,
            gid: value.gid,
            mode: value.mode,
        }
    }
}

impl From<&UndoMetadataProfile> for crate::profile_api::UndoCreationProfile {
    fn from(value: &UndoMetadataProfile) -> Self {
        Self {
            uid: value.uid,
            gid: value.gid,
            mode: value.mode,
        }
    }
}

pub(crate) fn published_identity(file: &File) -> Option<PublishedIdentity> {
    let identity = CurrentProfile::identity(file).ok()?;
    let birth_ns = descriptor_birth_ns(file)?;
    if birth_ns == 0 {
        return None;
    }
    Some(PublishedIdentity {
        dev: identity.node_dev.to_string(),
        ino: identity.node_ino.to_string(),
        birth_ns: birth_ns.to_string(),
    })
}

#[cfg(not(all(target_os = "linux", target_env = "musl")))]
fn descriptor_birth_ns(file: &File) -> Option<u128> {
    Some(
        file.metadata()
            .ok()?
            .created()
            .ok()?
            .duration_since(std::time::UNIX_EPOCH)
            .ok()?
            .as_nanos(),
    )
}

#[cfg(all(target_os = "linux", target_env = "musl"))]
fn descriptor_birth_ns(file: &File) -> Option<u128> {
    use std::mem::MaybeUninit;
    use std::os::fd::AsRawFd;

    // Rust's musl Metadata omits birth time. Ask the kernel about the held object.
    let mut stat = MaybeUninit::<libc::statx>::zeroed();
    if unsafe {
        libc::syscall(
            libc::SYS_statx,
            file.as_raw_fd(),
            c"".as_ptr(),
            libc::AT_EMPTY_PATH,
            libc::STATX_BTIME,
            stat.as_mut_ptr(),
        )
    } != 0
    {
        return None;
    }
    let stat = unsafe { stat.assume_init() };
    if stat.stx_mask & libc::STATX_BTIME == 0 || stat.stx_btime.tv_nsec >= 1_000_000_000 {
        return None;
    }
    let seconds = u128::try_from(stat.stx_btime.tv_sec).ok()?;
    Some(seconds * 1_000_000_000 + u128::from(stat.stx_btime.tv_nsec))
}

pub struct PreparedIdentityTask {
    prepared: SharedPrepared,
}

impl Task for PreparedIdentityTask {
    type Output = (String, String);
    type JsValue = PreparedIdentity;

    fn compute(&mut self) -> Result<Self::Output> {
        let guard = self.prepared.lock().map_err(|_| refusal())?;
        let identity = guard.as_ref().ok_or_else(refusal)?.identity;
        Ok((identity.node_dev.to_string(), identity.node_ino.to_string()))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<PreparedIdentity> {
        Ok(PreparedIdentity {
            dev: output.0,
            ino: output.1,
        })
    }
}

/// Host-local identity binds the opaque source to the TypeScript byte snapshot.
#[napi]
pub fn existing_metadata_identity(
    prepared: External<SharedPrepared>,
) -> AsyncTask<PreparedIdentityTask> {
    AsyncTask::new(PreparedIdentityTask {
        prepared: Arc::clone(prepared.as_ref()),
    })
}

/// Capture the existing-file metadata and parent policy before approval.
#[napi]
pub fn prepare_existing_metadata(
    path: String,
    append: bool,
    mask: Option<u32>,
) -> AsyncTask<PrepareExistingTask> {
    let operation = if append {
        WriteOperation::Append
    } else {
        WriteOperation::Replace
    };
    AsyncTask::new(PrepareExistingTask {
        path: Path::new(&path).to_path_buf(),
        operation,
        mask,
    })
}

pub struct RecheckExistingTask {
    prepared: SharedPrepared,
}

impl Task for RecheckExistingTask {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        let guard = self.prepared.lock().map_err(|_| refusal())?;
        let state = guard.as_ref().ok_or_else(refusal)?;
        CurrentProfile::recheck_existing(
            &state.snapshot,
            &state.source,
            &state.path,
            state.operation,
        )
        .map_err(|_| refusal())?;
        Ok(true)
    }

    fn resolve(&mut self, _env: Env, output: bool) -> Result<bool> {
        Ok(output)
    }
}

/// Revalidation remains read-only and does not publish or consume a preparation.
#[napi]
pub fn recheck_existing_metadata(
    prepared: External<SharedPrepared>,
) -> AsyncTask<RecheckExistingTask> {
    AsyncTask::new(RecheckExistingTask {
        prepared: Arc::clone(prepared.as_ref()),
    })
}

pub struct ReleaseExistingTask {
    prepared: SharedPrepared,
}

impl Task for ReleaseExistingTask {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut guard = self.prepared.lock().map_err(|_| refusal())?;
        guard.take();
        Ok(true)
    }

    fn resolve(&mut self, _env: Env, output: bool) -> Result<bool> {
        Ok(output)
    }
}

/// Release joins the actual owned work before dropping the preparation.
#[napi]
pub fn release_existing_metadata(
    prepared: External<SharedPrepared>,
) -> AsyncTask<ReleaseExistingTask> {
    AsyncTask::new(ReleaseExistingTask {
        prepared: Arc::clone(prepared.as_ref()),
    })
}

// Private native state, accessed only through the trusted CLI adapter.
#[allow(dead_code)]
pub struct StagedExisting {
    prepared: PreparedSource,
    stage_directory: File,
    payload: File,
    #[cfg(target_os = "macos")]
    payload_length: u64,
    owned: crate::stage_index::OwnedStage<CurrentProfile>,
}

#[allow(dead_code)]
fn stage_existing(
    mut prepared: PreparedSource,
    home: &Path,
    before: &[u8],
    after: &[u8],
    nonce: &str,
    mask: Option<u32>,
    cancelled: &std::sync::atomic::AtomicBool,
) -> std::result::Result<StagedExisting, crate::profile_api::NativeFailure> {
    use crate::profile_api::NativeFailure;
    use std::io::{Read, Seek, SeekFrom, Write};
    use std::sync::atomic::Ordering;
    let check = || {
        if cancelled.load(Ordering::Acquire) {
            Err(NativeFailure::Cancelled)
        } else {
            Ok(())
        }
    };
    if before.len() > 8 * 1024 * 1024 || after.len() > 8 * 1024 * 1024 || !home.is_absolute() {
        return Err(NativeFailure::Unsupported);
    }
    check()?;
    trace_failure!(
        "first-source-recheck",
        CurrentProfile::recheck_existing(
            &prepared.snapshot,
            &prepared.source,
            &prepared.path,
            prepared.operation,
        )
    )?;
    let mut source = prepared
        .source
        .try_clone()
        .map_err(|_| NativeFailure::Unsupported)?;
    source
        .seek(SeekFrom::Start(0))
        .map_err(|_| NativeFailure::Unsupported)?;
    let mut actual = Vec::with_capacity(before.len());
    source
        .take((before.len() + 1) as u64)
        .read_to_end(&mut actual)
        .map_err(|_| NativeFailure::Unsupported)?;
    if actual != before {
        return Err(NativeFailure::Changed);
    }
    trace_failure!(
        "first-source-recheck",
        CurrentProfile::recheck_existing(
            &prepared.snapshot,
            &prepared.source,
            &prepared.path,
            prepared.operation,
        )
    )?;
    trace_failure!(
        "first-parent-recheck",
        CurrentProfile::recheck_parent(&prepared.parent_snapshot, &prepared.parent, mask)
    )?;
    if CurrentProfile::identity(&CurrentProfile::open_parent(&prepared.parent_path)?)?
        != CurrentProfile::identity(&prepared.parent)?
    {
        return Err(NativeFailure::Changed);
    }
    if let Some((source, snapshot)) = CurrentProfile::admit_existing(
        &prepared.snapshot,
        &prepared.source,
        &prepared.path,
        prepared.operation,
        before,
    )? {
        prepared.source = source;
        prepared.snapshot = snapshot;
    }
    #[cfg(all(test, target_os = "linux"))]
    {
        if crate::test_hooks::fail("after-admission-error") {
            return Err(NativeFailure::Unsupported);
        }
        if crate::test_hooks::fail("after-admission-cancel") {
            cancelled.store(true, Ordering::Release);
        }
    }
    check()?;
    #[cfg(test)]
    crate::test_hooks::checkpoint("stage-recover");
    trace_failure!(
        "first-recover",
        crate::stage_index::recover_with_cancel::<CurrentProfile>(home, cancelled)
    )?;
    check()?;
    #[cfg(test)]
    crate::test_hooks::checkpoint("stage-reserve");
    let mut owned = trace_failure!(
        "first-reserve",
        crate::stage_index::OwnedStage::<CurrentProfile>::reserve_with_cancel(
            home,
            &prepared.parent,
            &prepared.parent_path,
            nonce,
            cancelled,
        )
    )?;
    let stage_path = owned.stage_path().to_path_buf();
    let payload_path = stage_path.join("payload");
    let setup: std::result::Result<_, NativeFailure> = (|| {
        #[cfg(test)]
        crate::test_hooks::checkpoint("stage-directory-create");
        let stage_directory = trace_failure!(
            "first-stage-directory",
            CurrentProfile::create_private_directory_owned(&stage_path, &mut |directory| {
                #[cfg(test)]
                if crate::test_hooks::fail("private-dir-adoption") {
                    return Err(NativeFailure::Unsupported);
                }
                owned.adopt_directory(directory)
            })
        )?;
        #[cfg(test)]
        crate::test_hooks::checkpoint("stage-file-create");
        let payload = trace_failure!(
            "first-stage-payload",
            CurrentProfile::create_private_file_owned(
                &stage_directory,
                std::ffi::OsStr::new("payload"),
                &mut |payload| {
                    #[cfg(test)]
                    if crate::test_hooks::fail("private-file-adoption") {
                        return Err(NativeFailure::Unsupported);
                    }
                    owned.adopt_empty(&stage_directory, payload)
                },
            )
        )?;
        trace_failure!(
            "first-source-recheck",
            CurrentProfile::recheck_existing(
                &prepared.snapshot,
                &prepared.source,
                &prepared.path,
                prepared.operation,
            )
        )?;
        trace_failure!(
            "first-parent-recheck",
            CurrentProfile::recheck_parent(&prepared.parent_snapshot, &prepared.parent, mask)
        )?;
        #[cfg(test)]
        crate::test_hooks::checkpoint("stage-pin");
        trace_failure!(
            "first-pin",
            owned.pin_empty_with_cancel(&stage_directory, &payload, &stage_path, cancelled)
        )?;
        #[cfg(test)]
        crate::test_hooks::checkpoint("stage-metadata");
        trace_failure!(
            "first-metadata",
            CurrentProfile::apply_and_verify_existing(
                &prepared.snapshot,
                &prepared.source,
                &payload,
                &payload_path,
            )
        )?;
        Ok((stage_directory, payload))
    })();
    let (stage_directory, mut payload) = match setup {
        Ok(value) => value,
        Err(error) => {
            #[cfg(test)]
            crate::test_hooks::remember_failure("first-setup", error);
            if error.cleanup_uncertain() {
                return Err(error);
            }
            return Err(error.with_cleanup(owned.cleanup().is_err()));
        }
    };
    let result: std::result::Result<(), NativeFailure> = (|| {
        check()?;
        #[cfg(test)]
        if crate::test_hooks::selected("partial-payload") && after.len() > 1 {
            let split = after.len() / 2;
            trace_failure!(
                "first-payload-write",
                payload
                    .write_all(&after[..split])
                    .map_err(|_| NativeFailure::Unsupported)
            )?;
            trace_failure!(
                "first-payload-flush",
                payload.sync_all().map_err(|_| NativeFailure::Unsupported)
            )?;
            crate::test_hooks::hit("partial-payload");
            trace_failure!(
                "first-payload-write",
                payload
                    .write_all(&after[split..])
                    .map_err(|_| NativeFailure::Unsupported)
            )?;
        } else {
            trace_failure!(
                "first-payload-write",
                payload
                    .write_all(after)
                    .map_err(|_| NativeFailure::Unsupported)
            )?;
        }
        #[cfg(not(test))]
        payload
            .write_all(after)
            .map_err(|_| NativeFailure::Unsupported)?;
        trace_failure!(
            "first-payload-flush",
            payload.sync_all().map_err(|_| NativeFailure::Unsupported)
        )?;
        check()?;
        trace_failure!(
            "first-payload-verify",
            CurrentProfile::verify_existing_stage(&prepared.snapshot, &payload, &payload_path)
        )?;
        #[cfg(target_os = "macos")]
        crate::macos::verify_payload_length(&payload, after.len() as u64)?;
        Ok(())
    })();
    if let Err(error) = result {
        #[cfg(test)]
        crate::test_hooks::remember_failure("first-payload-result", error);
        return Err(error.with_cleanup(owned.cleanup().is_err()));
    }
    Ok(StagedExisting {
        prepared,
        stage_directory,
        payload,
        #[cfg(target_os = "macos")]
        payload_length: after.len() as u64,
        owned,
    })
}

#[allow(dead_code)]
fn publish_staged_existing(
    mut state: StagedExisting,
    mask: Option<u32>,
    cancelled: &std::sync::atomic::AtomicBool,
) -> std::result::Result<Option<PublishedIdentity>, crate::profile_api::NativeFailure> {
    use crate::profile_api::NativeFailure;
    use std::sync::atomic::Ordering;
    let result = (|| {
        if cancelled.load(Ordering::Acquire) {
            return Err(NativeFailure::Cancelled);
        }
        if CurrentProfile::identity(&CurrentProfile::open_parent(&state.prepared.parent_path)?)?
            != CurrentProfile::identity(&state.prepared.parent)?
        {
            return Err(NativeFailure::Changed);
        }
        CurrentProfile::recheck_parent(
            &state.prepared.parent_snapshot,
            &state.prepared.parent,
            mask,
        )?;
        CurrentProfile::recheck_existing(
            &state.prepared.snapshot,
            &state.prepared.source,
            &state.prepared.path,
            state.prepared.operation,
        )?;
        CurrentProfile::verify_private_directory(state.owned.stage_path(), &state.stage_directory)?;
        CurrentProfile::verify_existing_stage(
            &state.prepared.snapshot,
            &state.payload,
            &state.owned.stage_path().join("payload"),
        )?;
        #[cfg(target_os = "macos")]
        crate::macos::verify_payload_length(&state.payload, state.payload_length)?;
        let target = state
            .prepared
            .path
            .file_name()
            .ok_or(NativeFailure::Unsupported)?;
        state.owned.recheck_authority()?;
        CurrentProfile::publish_existing(
            &state.payload,
            &state.stage_directory,
            std::ffi::OsStr::new("payload"),
            &state.prepared.parent,
            target,
        )?;
        #[cfg(target_os = "macos")]
        crate::macos::PublicationProof {
            payload: &state.payload,
            parent: &state.prepared.parent,
            parent_path: &state.prepared.parent_path,
            target,
            parent_snapshot: &state.prepared.parent_snapshot,
            payload_length: state.payload_length,
            mask,
        }
        .existing(&state.prepared.snapshot)
        .map_err(|_| NativeFailure::PossiblyPublished)?;
        state
            .owned
            .recheck_authority()
            .map_err(|_| NativeFailure::PossiblyPublished)
    })();
    let witness = result
        .as_ref()
        .ok()
        .and_then(|()| published_identity(&state.payload));
    let cleanup = state.owned.cleanup();
    match (result, cleanup) {
        (Ok(()), Ok(())) => Ok(witness),
        (Ok(()), Err(_)) => Err(NativeFailure::PossiblyPublished.with_cleanup(true)),
        (Err(error), cleanup) => Err(error.with_cleanup(cleanup.is_err())),
    }
}

#[cfg(all(test, target_os = "macos"))]
mod producer_tests {
    use super::*;
    use std::os::unix::fs::DirBuilderExt;
    use std::sync::atomic::AtomicBool;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn owned_existing_stage_publishes_reviewed_bytes_after_pin() {
        let root = std::env::temp_dir().join(format!(
            "relavium-producer-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("clock")
                .as_nanos()
        ));
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&root)
            .expect("fixture");
        let home = root.join("home");
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&home)
            .expect("home");
        let path = root.join("target");
        std::fs::write(&path, b"before").expect("source");
        let attribute = std::ffi::CString::new("user.relavium.note").expect("attribute name");
        let attribute_value = b"synthetic policy";
        let fixture_file = File::open(&path).expect("fixture source");
        use std::os::fd::AsRawFd;
        assert_eq!(
            unsafe {
                libc::fsetxattr(
                    fixture_file.as_raw_fd(),
                    attribute.as_ptr(),
                    attribute_value.as_ptr().cast(),
                    attribute_value.len(),
                    0,
                    0,
                )
            },
            0
        );
        let second = std::ffi::CString::new("user.workflow.origin").expect("second name");
        let second_value = b"second opaque value";
        let quarantine = std::ffi::CString::new("com.apple.quarantine").expect("quarantine name");
        let quarantine_value = b"0081;00000000;RelaviumProbe;";
        for (name, value) in [
            (&second, second_value.as_slice()),
            (&quarantine, quarantine_value.as_slice()),
        ] {
            assert_eq!(
                unsafe {
                    libc::fsetxattr(
                        fixture_file.as_raw_fd(),
                        name.as_ptr(),
                        value.as_ptr().cast(),
                        value.len(),
                        0,
                        0,
                    )
                },
                0
            );
        }
        assert_eq!(
            unsafe { libc::fchflags(fixture_file.as_raw_fd(), libc::UF_NODUMP | libc::UF_HIDDEN) },
            0
        );
        let acl_setup = std::process::Command::new("/bin/chmod")
            .arg("+a")
            .arg("everyone allow read")
            .arg(&path)
            .output()
            .expect("fixture ACL");
        assert!(acl_setup.status.success());
        let original_acl = crate::macos::capture_acl(fixture_file.as_raw_fd()).expect("source ACL");
        let source = File::open(&path).expect("open");
        let operation = WriteOperation::Replace;
        let snapshot =
            CurrentProfile::capture_existing(&source, &path, operation).expect("source snapshot");
        let identity = CurrentProfile::identity(&source).expect("identity");
        let parent = CurrentProfile::open_parent(&root).expect("parent");
        let mask_output = std::process::Command::new("/bin/sh")
            .args(["-c", "umask"])
            .output()
            .expect("fixture mask");
        let mask = u32::from_str_radix(
            std::str::from_utf8(&mask_output.stdout)
                .expect("text")
                .trim(),
            8,
        )
        .expect("octal");
        let parent_snapshot =
            CurrentProfile::capture_parent(&parent, Some(mask)).expect("parent snapshot");
        let prepared = PreparedSource {
            source,
            path: path.clone(),
            operation,
            snapshot,
            identity,
            parent,
            parent_path: root.clone(),
            parent_snapshot,
        };
        let cancelled = AtomicBool::new(false);
        let stage = stage_existing(
            prepared,
            &home,
            b"before",
            b"reviewed",
            "0123456789abcdef0123456789abcdef",
            Some(mask),
            &cancelled,
        )
        .expect("stage");
        assert_eq!(std::fs::read(&path).expect("source remains"), b"before");
        publish_staged_existing(stage, Some(mask), &cancelled).expect("publish");
        assert_eq!(std::fs::read(&path).expect("published"), b"reviewed");
        let published = File::open(&path).expect("published source");
        assert!(
            crate::macos::capture_acl(published.as_raw_fd()).expect("published ACL")
                == original_acl
        );
        let mut copied = [0_u8; 64];
        let length = unsafe {
            libc::fgetxattr(
                published.as_raw_fd(),
                attribute.as_ptr(),
                copied.as_mut_ptr().cast(),
                copied.len(),
                0,
                0,
            )
        };
        assert_eq!(length, attribute_value.len() as isize);
        assert_eq!(&copied[..attribute_value.len()], attribute_value);
        for (name, value) in [
            (&second, second_value.as_slice()),
            (&quarantine, quarantine_value.as_slice()),
        ] {
            let length = unsafe {
                libc::fgetxattr(
                    published.as_raw_fd(),
                    name.as_ptr(),
                    copied.as_mut_ptr().cast(),
                    copied.len(),
                    0,
                    0,
                )
            };
            assert_eq!(length, value.len() as isize);
            assert_eq!(&copied[..value.len()], value);
        }
        let mut metadata = std::mem::MaybeUninit::<libc::stat>::uninit();
        assert_eq!(
            unsafe { libc::fstat(published.as_raw_fd(), metadata.as_mut_ptr()) },
            0
        );
        assert_eq!(
            unsafe { metadata.assume_init() }.st_flags,
            libc::UF_NODUMP | libc::UF_HIDDEN
        );
        std::fs::remove_dir_all(root).expect("fixture cleanup");
    }
    #[test]
    fn owned_new_stage_uses_actual_parent_inheritance_and_exclusive_publish() {
        let root = std::env::temp_dir().join(format!(
            "relavium-producer-new-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("clock")
                .as_nanos()
        ));
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&root)
            .expect("fixture");
        let home = root.join("home");
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&home)
            .expect("home");
        let parent = CurrentProfile::open_parent(&root).expect("parent");
        let mask_output = std::process::Command::new("/bin/sh")
            .args(["-c", "umask"])
            .output()
            .expect("fixture mask");
        let mask = u32::from_str_radix(
            std::str::from_utf8(&mask_output.stdout)
                .expect("text")
                .trim(),
            8,
        )
        .expect("octal");
        let parent_snapshot =
            CurrentProfile::capture_parent(&parent, Some(mask)).expect("parent snapshot");
        let prepared = PreparedNew {
            parent,
            parent_path: root.clone(),
            parent_snapshot,
            target: "target".into(),
            private: false,
            executable: false,
        };
        let cancelled = AtomicBool::new(false);
        let stage = stage_new(
            prepared,
            &home,
            b"reviewed",
            "fedcba9876543210fedcba9876543210",
            Some(mask),
            &cancelled,
        )
        .expect("stage");
        assert!(!root.join("target").exists());
        publish_staged_new(stage, Some(mask), &cancelled).expect("publish");
        assert_eq!(
            std::fs::read(root.join("target")).expect("published"),
            b"reviewed"
        );
        let parent = CurrentProfile::open_parent(&root).expect("parent");
        let parent_snapshot =
            CurrentProfile::capture_parent(&parent, Some(mask)).expect("parent snapshot");
        let prepared = PreparedNew {
            parent,
            parent_path: root.clone(),
            parent_snapshot,
            target: "cancelled".into(),
            private: false,
            executable: false,
        };
        let staged = stage_new(
            prepared,
            &home,
            b"never published",
            "00112233445566778899aabbccddeeff",
            Some(mask),
            &cancelled,
        )
        .expect("second stage");
        let stage_path = staged.owned.stage_path().to_owned();
        cancelled.store(true, std::sync::atomic::Ordering::Release);
        assert!(matches!(
            publish_staged_new(staged, Some(mask), &cancelled),
            Err(crate::profile_api::NativeFailure::CleanupFacts {
                primary: crate::profile_api::NativePrimary::Cancelled,
                uncertain: false
            })
        ));
        assert!(!root.join("cancelled").exists());
        assert!(!stage_path.exists());
        std::fs::remove_dir_all(root).expect("fixture cleanup");
    }
    #[test]
    fn private_access_and_new_file_policy_hold_under_child_umasks() {
        for mask in ["0022", "0077", "0002", "0777"] {
            let status =
                std::process::Command::new(std::env::current_exe().expect("test executable"))
                    .args([
                        "--ignored",
                        "--exact",
                        "common::producer_tests::private_umask_child",
                    ])
                    .env("RELAVIUM_TEST_CREATION_MASK", mask)
                    .status()
                    .expect("joined test child");
            assert!(status.success());
        }
    }

    #[test]
    #[ignore = "subprocess fixture run by private_access_and_new_file_policy_hold_under_child_umasks"]
    fn private_umask_child() {
        use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
        let mask = u32::from_str_radix(
            &std::env::var("RELAVIUM_TEST_CREATION_MASK").expect("fixture mask"),
            8,
        )
        .expect("octal");
        let root =
            std::env::temp_dir().join(format!("relavium-umask-child-{}", std::process::id()));
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&root)
            .expect("parent");
        unsafe {
            libc::umask(mask.try_into().expect("mode mask"));
        }
        let acl = std::process::Command::new("/bin/chmod")
            .arg("+a")
            .arg("everyone allow read,file_inherit,directory_inherit")
            .arg(&root)
            .output()
            .expect("fixture inherited ACL");
        assert!(acl.status.success());
        let parent = CurrentProfile::open_parent(&root).expect("parent handle");
        let policy = CurrentProfile::capture_parent(&parent, Some(mask));
        if mask & 0o700 != 0 {
            assert!(matches!(
                policy,
                Err(crate::profile_api::NativeFailure::Unsupported)
            ));
            assert!(!root.join("private").exists());
            std::fs::remove_dir_all(root).expect("cleanup");
            return;
        }
        let snapshot = policy.expect("policy");
        let private_path = root.join("private");
        let private =
            CurrentProfile::create_private_directory(&private_path).expect("private directory");
        let private_file =
            CurrentProfile::create_private_file(&private, std::ffi::OsStr::new("private-file"))
                .expect("private file");
        CurrentProfile::verify_private_file(&private_file).expect("private file policy");
        let direct = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .mode(0o666)
            .open(root.join("direct"))
            .expect("kernel policy");
        let inherited = CurrentProfile::create_inherited_empty(
            &parent,
            &snapshot,
            Some(mask),
            &private,
            std::ffi::OsStr::new(".relavium-fs-stage-v1.template"),
            std::ffi::OsStr::new("payload"),
            &mut |_| Ok(()),
        )
        .expect("inherited file");
        let expected = direct.metadata().expect("direct metadata");
        let actual = inherited.metadata().expect("inherited metadata");
        assert_eq!(expected.mode() & 0o7777, actual.mode() & 0o7777);
        assert_eq!(expected.gid(), actual.gid());
        use std::os::fd::AsRawFd;
        assert!(
            crate::macos::capture_acl(direct.as_raw_fd()).expect("direct ACL")
                == crate::macos::capture_acl(inherited.as_raw_fd()).expect("inherited ACL")
        );
        drop(inherited);
        drop(private_file);
        drop(private);
        drop(direct);
        std::fs::remove_dir_all(root).expect("cleanup");
    }
}

#[allow(dead_code)]
pub struct PreparedNew {
    parent: File,
    parent_path: PathBuf,
    parent_snapshot: <CurrentProfile as Profile>::ParentSnapshot,
    target: std::ffi::OsString,
    private: bool,
    executable: bool,
}

#[cfg(all(test, target_os = "macos"))]
mod macos_publication_tests {
    use super::*;
    use crate::profile_api::{NativeFailure, NativePrimary};
    use std::sync::atomic::AtomicBool;

    struct Fixture(PathBuf);
    impl Drop for Fixture {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).expect("owned fixture cleanup");
        }
    }
    fn fixture(existing: bool, bytes: &[u8]) -> (Fixture, OwnedPreparedStage, u32) {
        fixture_with_attributes(existing, bytes, false)
    }
    fn dense_attributes(file: &File) {
        use std::os::fd::AsRawFd;
        for index in 0..64 {
            let name = std::ffi::CString::new(format!("user.relavium.bench{index}")).expect("name");
            let value = b"synthetic-value";
            assert_eq!(
                unsafe {
                    libc::fsetxattr(
                        file.as_raw_fd(),
                        name.as_ptr(),
                        value.as_ptr().cast(),
                        value.len(),
                        0,
                        0,
                    )
                },
                0
            );
        }
    }
    fn fixture_with_attributes(
        existing: bool,
        bytes: &[u8],
        dense: bool,
    ) -> (Fixture, OwnedPreparedStage, u32) {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "relavium-macos-publication-{}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("clock")
                .as_nanos(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&root)
            .expect("fixture");
        let fixture = Fixture(root);
        let home = fixture.0.join("home");
        drop(CurrentProfile::create_private_directory(&home).expect("private home"));
        let output = std::process::Command::new("/bin/sh")
            .args(["-c", "umask"])
            .output()
            .expect("mask");
        assert!(output.status.success());
        let mask = u32::from_str_radix(
            std::str::from_utf8(&output.stdout)
                .expect("mask text")
                .trim(),
            8,
        )
        .expect("mask value");
        let parent = CurrentProfile::open_parent(&fixture.0).expect("parent");
        if dense {
            dense_attributes(&parent);
        }
        let parent_snapshot =
            CurrentProfile::capture_parent(&parent, Some(mask)).expect("parent policy");
        let cancellation = AtomicBool::new(false);
        let state = if existing {
            let path = fixture.0.join("target");
            std::fs::write(&path, b"before").expect("source");
            let source = File::open(&path).expect("source handle");
            if dense {
                dense_attributes(&source);
            }
            let operation = WriteOperation::Replace;
            let snapshot =
                CurrentProfile::capture_existing(&source, &path, operation).expect("source policy");
            let identity = CurrentProfile::identity(&source).expect("source identity");
            OwnedPreparedStage::Existing(
                stage_existing(
                    PreparedSource {
                        source,
                        path,
                        operation,
                        snapshot,
                        identity,
                        parent,
                        parent_path: fixture.0.clone(),
                        parent_snapshot,
                    },
                    &home,
                    b"before",
                    bytes,
                    "0123456789abcdef0123456789abcdef",
                    Some(mask),
                    &cancellation,
                )
                .expect("owned existing stage"),
            )
        } else {
            OwnedPreparedStage::New(
                stage_new(
                    PreparedNew {
                        parent,
                        parent_path: fixture.0.clone(),
                        parent_snapshot,
                        target: "target".into(),
                        private: false,
                        executable: false,
                    },
                    &home,
                    bytes,
                    "0123456789abcdef0123456789abcdef",
                    Some(mask),
                    &cancellation,
                )
                .expect("owned new stage"),
            )
        };
        (fixture, state, mask)
    }
    fn publish(state: OwnedPreparedStage, mask: u32) -> std::result::Result<(), NativeFailure> {
        match state {
            OwnedPreparedStage::Existing(state) => {
                publish_staged_existing(state, Some(mask), &AtomicBool::new(false)).map(|_| ())
            }
            OwnedPreparedStage::New(state) => {
                publish_staged_new(state, Some(mask), &AtomicBool::new(false)).map(|_| ())
            }
        }
    }

    #[test]
    fn empty_and_multibyte_publication_use_completed_payload_length() {
        for existing in [false, true] {
            for bytes in [b"".as_slice(), "é🙂".as_bytes()] {
                let (fixture, stage, mask) = fixture(existing, bytes);
                publish(stage, mask).expect("verified publication");
                assert_eq!(
                    std::fs::read(fixture.0.join("target")).expect("published bytes"),
                    bytes
                );
            }
        }
    }

    #[test]
    fn payload_length_change_refuses_before_publication() {
        for existing in [false, true] {
            let (fixture, stage, mask) = fixture(existing, b"reviewed");
            match &stage {
                OwnedPreparedStage::Existing(state) => {
                    state.payload.set_len(2).expect("controlled stage change")
                }
                OwnedPreparedStage::New(state) => {
                    state.payload.set_len(2).expect("controlled stage change")
                }
            }
            assert!(publish(stage, mask).is_err());
            if existing {
                assert_eq!(
                    std::fs::read(fixture.0.join("target")).expect("unchanged"),
                    b"before"
                );
            } else {
                assert!(!fixture.0.join("target").exists());
            }
        }
    }

    #[test]
    fn post_publication_failure_is_uncertain_without_rollback() {
        for existing in [false, true] {
            let (fixture, stage, mask) = fixture(existing, b"reviewed");
            crate::test_hooks::inject_failure(Some("macos-post-publish-proof"));
            let result = publish(stage, mask);
            crate::test_hooks::inject_failure(None);
            assert!(matches!(
                result,
                Err(NativeFailure::CleanupFacts {
                    primary: NativePrimary::PossiblyPublished,
                    uncertain: false
                })
            ));
            assert_eq!(
                std::fs::read(fixture.0.join("target")).expect("already published"),
                b"reviewed"
            );
        }
    }

    #[test]
    fn macl_prepublication_changes_preserve_target() {
        use crate::macos::{
            with_test_macl_inspection, AttributeRole, TestMaclObservation as Observation,
        };
        for existing in [false, true] {
            for (before, after) in [
                (Observation::Absent, Observation::Value(b"synthetic-added")),
                (Observation::Value(b"synthetic-before"), Observation::Absent),
                (
                    Observation::Value(b"synthetic-before"),
                    Observation::Value(b"synthetic-after"),
                ),
                (
                    Observation::Value(b"synthetic-before"),
                    Observation::UnreadableLength,
                ),
                (
                    Observation::Value(b"synthetic-before"),
                    Observation::UnreadableValue,
                ),
                (
                    Observation::Value(b"synthetic-before"),
                    Observation::Oversized,
                ),
            ] {
                with_test_macl_inspection(AttributeRole::Parent, None, before, None, || {
                    let (fixture, state, mask) = fixture(existing, b"reviewed");
                    let result =
                        with_test_macl_inspection(AttributeRole::Parent, None, after, None, || {
                            publish(state, mask)
                        });
                    assert!(result.is_err());
                    if existing {
                        assert_eq!(
                            std::fs::read(fixture.0.join("target")).expect("unchanged"),
                            b"before"
                        );
                    } else {
                        assert!(!fixture.0.join("target").exists());
                    }
                    assert!(!std::fs::read_dir(&fixture.0)
                        .expect("parent")
                        .any(|entry| entry
                            .expect("entry")
                            .file_name()
                            .to_string_lossy()
                            .starts_with(".relavium-fs-stage-v1.")));
                });
            }
        }
    }

    #[test]
    fn template_macl_refuses_before_payload_publication() {
        use crate::macos::{with_test_macl_inspection, AttributeRole, TestMaclObservation};
        let (fixture, state, mask) = fixture(false, b"reviewed");
        let OwnedPreparedStage::New(mut state) = state else {
            panic!("new stage");
        };
        state.owned.cleanup().expect("baseline stage cleanup");
        let result = with_test_macl_inspection(
            AttributeRole::File,
            None,
            TestMaclObservation::Value(b"synthetic-template-label"),
            None,
            || {
                stage_new(
                    state.prepared,
                    &fixture.0.join("home"),
                    b"reviewed",
                    "0123456789abcdef0123456789abcdef",
                    Some(mask),
                    &AtomicBool::new(false),
                )
            },
        );
        assert!(matches!(
            result,
            Err(NativeFailure::CleanupFacts {
                primary: NativePrimary::Unsupported,
                uncertain: false
            })
        ));
        assert!(!fixture.0.join("target").exists());
        assert!(!std::fs::read_dir(&fixture.0)
            .expect("parent")
            .any(|entry| entry
                .expect("entry")
                .file_name()
                .to_string_lossy()
                .starts_with(".relavium-fs-stage-v1.")));
    }

    #[test]
    fn macl_postpublication_faults_are_possible_publication() {
        use crate::macos::{
            with_test_macl_inspection, AttributeRole, TestMaclObservation as Observation,
        };
        for existing in [false, true] {
            for (role, before, after) in [
                (
                    AttributeRole::Parent,
                    Observation::Absent,
                    Observation::Value(b"synthetic-added"),
                ),
                (
                    AttributeRole::Parent,
                    Observation::Value(b"synthetic-before"),
                    Observation::Absent,
                ),
                (
                    AttributeRole::Parent,
                    Observation::Value(b"synthetic-before"),
                    Observation::Value(b"synthetic-after"),
                ),
                (
                    AttributeRole::Parent,
                    Observation::Value(b"synthetic-before"),
                    Observation::UnreadableLength,
                ),
                (
                    AttributeRole::Parent,
                    Observation::Value(b"synthetic-before"),
                    Observation::UnreadableValue,
                ),
                (
                    AttributeRole::Parent,
                    Observation::Value(b"synthetic-before"),
                    Observation::Oversized,
                ),
                (
                    AttributeRole::File,
                    Observation::Absent,
                    Observation::Value(b"synthetic-file-label"),
                ),
            ] {
                with_test_macl_inspection(role, None, before, Some(after), || {
                    let (fixture, state, mask) = fixture(existing, b"reviewed");
                    assert!(matches!(
                        publish(state, mask),
                        Err(NativeFailure::CleanupFacts {
                            primary: NativePrimary::PossiblyPublished,
                            uncertain: false
                        })
                    ));
                    assert_eq!(
                        std::fs::read(fixture.0.join("target")).expect("published bytes retained"),
                        b"reviewed"
                    );
                });
            }
        }
    }

    #[test]
    #[ignore = "contributor-only verifier timing; no wall-clock acceptance threshold"]
    fn bounded_post_publication_proof_timing() {
        for existing in [false, true] {
            for dense in [false, true] {
                let (_fixture, state, mask) =
                    fixture_with_attributes(existing, &vec![b'x'; 65536], dense);
                let mut samples = Vec::new();
                match state {
                    OwnedPreparedStage::Existing(mut state) => {
                        CurrentProfile::publish_existing(
                            &state.payload,
                            &state.stage_directory,
                            std::ffi::OsStr::new("payload"),
                            &state.prepared.parent,
                            state.prepared.path.file_name().expect("name"),
                        )
                        .expect("rename");
                        let proof = crate::macos::PublicationProof {
                            payload: &state.payload,
                            parent: &state.prepared.parent,
                            parent_path: &state.prepared.parent_path,
                            target: state.prepared.path.file_name().expect("target"),
                            parent_snapshot: &state.prepared.parent_snapshot,
                            payload_length: state.payload_length,
                            mask: Some(mask),
                        };
                        for index in 0..110 {
                            let started = std::time::Instant::now();
                            proof
                                .existing(&state.prepared.snapshot)
                                .expect("verified published target");
                            if index >= 10 {
                                samples.push(started.elapsed().as_nanos());
                            }
                        }
                        state.owned.cleanup().expect("joined cleanup");
                    }
                    OwnedPreparedStage::New(mut state) => {
                        CurrentProfile::publish_new(
                            &state.payload,
                            &state.stage_directory,
                            std::ffi::OsStr::new("payload"),
                            &state.prepared.parent,
                            &state.prepared.target,
                        )
                        .expect("rename");
                        let proof = crate::macos::PublicationProof {
                            payload: &state.payload,
                            parent: &state.prepared.parent,
                            parent_path: &state.prepared.parent_path,
                            target: &state.prepared.target,
                            parent_snapshot: &state.prepared.parent_snapshot,
                            payload_length: state.payload_length,
                            mask: Some(mask),
                        };
                        for index in 0..110 {
                            let started = std::time::Instant::now();
                            proof
                                .new_file(state.snapshot.as_ref().expect("inherited fixture"))
                                .expect("verified published target");
                            if index >= 10 {
                                samples.push(started.elapsed().as_nanos());
                            }
                        }
                        state.owned.cleanup().expect("joined cleanup");
                    }
                }
                samples.sort_unstable();
                println!(
                    "RELAVIUM_MACOS_PROOF_TIMING:{existing}:{dense}:100:{}:{}",
                    samples[49], samples[94]
                );
            }
        }
    }
}

#[allow(dead_code)]
pub struct StagedNew {
    prepared: PreparedNew,
    stage_directory: File,
    payload: File,
    #[cfg(target_os = "macos")]
    payload_length: u64,
    snapshot: Option<<CurrentProfile as Profile>::NewFileSnapshot>,
    owned: crate::stage_index::OwnedStage<CurrentProfile>,
}

#[allow(dead_code)]
fn stage_new(
    prepared: PreparedNew,
    home: &Path,
    after: &[u8],
    nonce: &str,
    mask: Option<u32>,
    cancelled: &std::sync::atomic::AtomicBool,
) -> std::result::Result<StagedNew, crate::profile_api::NativeFailure> {
    use crate::profile_api::NativeFailure;
    use std::io::Write;
    use std::sync::atomic::Ordering;
    if after.len() > 8 * 1024 * 1024 || !home.is_absolute() {
        return Err(NativeFailure::Unsupported);
    }
    if cancelled.load(Ordering::Acquire) {
        return Err(NativeFailure::Cancelled);
    }
    trace_failure!(
        "first-parent-recheck",
        CurrentProfile::recheck_parent(&prepared.parent_snapshot, &prepared.parent, mask)
    )?;
    if CurrentProfile::identity(&CurrentProfile::open_parent(&prepared.parent_path)?)?
        != CurrentProfile::identity(&prepared.parent)?
    {
        return Err(NativeFailure::Changed);
    }
    #[cfg(test)]
    crate::test_hooks::checkpoint("stage-recover");
    trace_failure!(
        "first-recover",
        crate::stage_index::recover_with_cancel::<CurrentProfile>(home, cancelled)
    )?;
    #[cfg(test)]
    crate::test_hooks::checkpoint("stage-reserve");
    let mut owned = trace_failure!(
        "first-reserve",
        crate::stage_index::OwnedStage::<CurrentProfile>::reserve_with_cancel(
            home,
            &prepared.parent,
            &prepared.parent_path,
            nonce,
            cancelled,
        )
    )?;
    let stage_path = owned.stage_path().to_path_buf();
    let payload_path = stage_path.join("payload");
    let setup: std::result::Result<_, NativeFailure> = (|| {
        #[cfg(test)]
        crate::test_hooks::checkpoint("stage-directory-create");
        let stage_directory = trace_failure!(
            "first-stage-directory",
            CurrentProfile::create_private_directory_owned(&stage_path, &mut |directory| {
                #[cfg(test)]
                if crate::test_hooks::fail("private-dir-adoption") {
                    return Err(NativeFailure::Unsupported);
                }
                owned.adopt_directory(directory)
            })
        )?;
        let template = format!(".relavium-fs-stage-v1.template.{nonce}");
        #[cfg(test)]
        crate::test_hooks::checkpoint("stage-template-create");
        let payload = if prepared.private {
            CurrentProfile::create_private_file_owned(
                &stage_directory,
                std::ffi::OsStr::new("payload"),
                &mut |payload| owned.adopt_empty(&stage_directory, payload),
            )?
        } else {
            trace_failure!(
                "first-template",
                CurrentProfile::create_inherited_empty(
                    &prepared.parent,
                    &prepared.parent_snapshot,
                    mask,
                    &stage_directory,
                    std::ffi::OsStr::new(&template),
                    std::ffi::OsStr::new("payload"),
                    &mut |payload| {
                        #[cfg(test)]
                        if crate::test_hooks::fail("template-adoption-hardlink") {
                            std::fs::hard_link(
                                &payload_path,
                                prepared.parent_path.join("fixture-alias"),
                            )
                            .map_err(|_| NativeFailure::Unsupported)?;
                            return Err(NativeFailure::Changed);
                        }
                        #[cfg(test)]
                        if crate::test_hooks::fail("template-adoption") {
                            return Err(NativeFailure::Unsupported);
                        }
                        owned.adopt_empty(&stage_directory, payload)
                    },
                )
            )?
        };
        #[cfg(unix)]
        if prepared.executable {
            use std::os::unix::fs::PermissionsExt;
            let metadata = payload.metadata().map_err(|_| NativeFailure::Unsupported)?;
            let mode = (metadata.permissions().mode() & 0o777) | 0o100;
            payload
                .set_permissions(std::fs::Permissions::from_mode(mode))
                .map_err(|_| NativeFailure::Unsupported)?;
        }
        #[cfg(test)]
        if crate::test_hooks::fail("diagnostic-unwrapped-primary") {
            return Err(NativeFailure::Changed);
        }
        let snapshot = if prepared.private {
            CurrentProfile::verify_private_file(&payload)?;
            None
        } else {
            Some(CurrentProfile::capture_inherited_stage(
                &prepared.parent_snapshot,
                &payload,
                &payload_path,
            )?)
        };
        #[cfg(test)]
        crate::test_hooks::checkpoint("stage-pin");
        trace_failure!(
            "first-pin",
            owned.pin_empty_with_cancel(&stage_directory, &payload, &stage_path, cancelled)
        )?;
        Ok((stage_directory, payload, snapshot))
    })();
    let (stage_directory, mut payload, snapshot) = match setup {
        Ok(value) => value,
        Err(error) => {
            #[cfg(test)]
            crate::test_hooks::remember_failure("first-setup", error);
            if error.cleanup_uncertain() {
                return Err(error);
            }
            return Err(error.with_cleanup(owned.cleanup().is_err()));
        }
    };
    let result = (|| {
        if cancelled.load(Ordering::Acquire) {
            return Err(NativeFailure::Cancelled);
        }
        #[cfg(test)]
        if crate::test_hooks::selected("partial-payload") && after.len() > 1 {
            let split = after.len() / 2;
            trace_failure!(
                "first-payload-write",
                payload
                    .write_all(&after[..split])
                    .map_err(|_| NativeFailure::Unsupported)
            )?;
            trace_failure!(
                "first-payload-flush",
                payload.sync_all().map_err(|_| NativeFailure::Unsupported)
            )?;
            crate::test_hooks::hit("partial-payload");
            trace_failure!(
                "first-payload-write",
                payload
                    .write_all(&after[split..])
                    .map_err(|_| NativeFailure::Unsupported)
            )?;
        } else {
            trace_failure!(
                "first-payload-write",
                payload
                    .write_all(after)
                    .map_err(|_| NativeFailure::Unsupported)
            )?;
        }
        #[cfg(not(test))]
        payload
            .write_all(after)
            .map_err(|_| NativeFailure::Unsupported)?;
        trace_failure!(
            "first-payload-flush",
            payload.sync_all().map_err(|_| NativeFailure::Unsupported)
        )?;
        if cancelled.load(Ordering::Acquire) {
            return Err(NativeFailure::Cancelled);
        }
        trace_failure!(
            "first-payload-verify",
            verify_new_payload(snapshot.as_ref(), &payload, &payload_path)
        )?;
        #[cfg(target_os = "macos")]
        crate::macos::verify_payload_length(&payload, after.len() as u64)?;
        Ok(())
    })();
    if let Err(error) = result {
        #[cfg(test)]
        crate::test_hooks::remember_failure("first-payload-result", error);
        return Err(error.with_cleanup(owned.cleanup().is_err()));
    }
    Ok(StagedNew {
        prepared,
        stage_directory,
        payload,
        #[cfg(target_os = "macos")]
        payload_length: after.len() as u64,
        snapshot,
        owned,
    })
}

fn verify_new_payload(
    snapshot: Option<&<CurrentProfile as Profile>::NewFileSnapshot>,
    payload: &File,
    path: &Path,
) -> std::result::Result<(), crate::profile_api::NativeFailure> {
    match snapshot {
        Some(snapshot) => CurrentProfile::verify_inherited_stage(snapshot, payload, path),
        None => CurrentProfile::verify_private_file(payload),
    }
}

#[allow(dead_code)]
fn publish_staged_new(
    state: StagedNew,
    mask: Option<u32>,
    cancelled: &std::sync::atomic::AtomicBool,
) -> std::result::Result<Option<PublishedIdentity>, crate::profile_api::NativeFailure> {
    publish_checked_new(state, mask, cancelled, None)
}

fn publish_checked_new(
    mut state: StagedNew,
    mask: Option<u32>,
    cancelled: &std::sync::atomic::AtomicBool,
    skill: Option<&SkillManifestPublication>,
) -> std::result::Result<Option<PublishedIdentity>, crate::profile_api::NativeFailure> {
    use crate::profile_api::NativeFailure;
    use std::sync::atomic::Ordering;
    let result = (|| {
        if cancelled.load(Ordering::Acquire) {
            return Err(NativeFailure::Cancelled);
        }
        if CurrentProfile::identity(&CurrentProfile::open_parent(&state.prepared.parent_path)?)?
            != CurrentProfile::identity(&state.prepared.parent)?
        {
            return Err(NativeFailure::Changed);
        }
        CurrentProfile::recheck_parent(
            &state.prepared.parent_snapshot,
            &state.prepared.parent,
            mask,
        )?;
        CurrentProfile::verify_private_directory(state.owned.stage_path(), &state.stage_directory)?;
        verify_new_payload(
            state.snapshot.as_ref(),
            &state.payload,
            &state.owned.stage_path().join("payload"),
        )?;
        #[cfg(target_os = "macos")]
        crate::macos::verify_payload_length(&state.payload, state.payload_length)?;
        state.owned.recheck_authority()?;
        if let Some(skill) = skill {
            if state.prepared.target != std::ffi::OsStr::new("SKILL.md") {
                return Err(NativeFailure::Unsupported);
            }
            crate::structural::verify_skill_entries(
                &state.prepared.parent,
                &skill.expected,
                &skill.entries,
            )?;
        }
        if cancelled.load(Ordering::Acquire) {
            return Err(NativeFailure::Cancelled);
        }
        CurrentProfile::publish_new(
            &state.payload,
            &state.stage_directory,
            std::ffi::OsStr::new("payload"),
            &state.prepared.parent,
            &state.prepared.target,
        )?;
        #[cfg(target_os = "macos")]
        {
            let proof = crate::macos::PublicationProof {
                payload: &state.payload,
                parent: &state.prepared.parent,
                parent_path: &state.prepared.parent_path,
                target: &state.prepared.target,
                parent_snapshot: &state.prepared.parent_snapshot,
                payload_length: state.payload_length,
                mask,
            };
            match state.snapshot.as_ref() {
                Some(snapshot) => proof.new_file(snapshot),
                None => proof.private_file(),
            }
            .map_err(|_| NativeFailure::PossiblyPublished)?;
        }
        #[cfg(not(target_os = "macos"))]
        if state.prepared.private {
            CurrentProfile::verify_published_private(
                &state.payload,
                &state.prepared.parent,
                &state.prepared.target,
            )
            .map_err(|_| NativeFailure::PossiblyPublished)?;
            let named_parent = CurrentProfile::open_parent(&state.prepared.parent_path)
                .and_then(|parent| CurrentProfile::identity(&parent))
                .map_err(|_| NativeFailure::PossiblyPublished)?;
            let pinned_parent = CurrentProfile::identity(&state.prepared.parent)
                .map_err(|_| NativeFailure::PossiblyPublished)?;
            if named_parent != pinned_parent {
                return Err(NativeFailure::PossiblyPublished);
            }
        }
        state
            .owned
            .recheck_authority()
            .map_err(|_| NativeFailure::PossiblyPublished)
    })();
    let witness = result
        .as_ref()
        .ok()
        .and_then(|()| published_identity(&state.payload));
    let cleanup = state.owned.cleanup();
    match (result, cleanup) {
        (Ok(()), Ok(())) => Ok(witness),
        (Ok(()), Err(_)) => Err(NativeFailure::PossiblyPublished.with_cleanup(true)),
        (Err(error), cleanup) => Err(error.with_cleanup(cleanup.is_err())),
    }
}

// These native methods are host-private building blocks. The CLI must keep the
// model write gate closed until the complete adapter and target controls pass.
pub(crate) type Cancellation = Arc<std::sync::atomic::AtomicBool>;
type SharedNew = Arc<Mutex<Option<PreparedNew>>>;
pub enum OwnedPreparedStage {
    Existing(StagedExisting),
    New(StagedNew),
}
type SharedStage = Arc<Mutex<Option<OwnedPreparedStage>>>;

pub(crate) fn native_error(error: crate::profile_api::NativeFailure) -> Error {
    use crate::profile_api::{NativeFailure, NativePrimary};
    let (primary, cleanup) = match error {
        NativeFailure::CleanupFacts { primary, uncertain } => {
            (primary, if uncertain { "uncertain" } else { "proven" })
        }
        NativeFailure::CleanupUncertain => (NativePrimary::Unknown, "uncertain"),
        other => {
            let primary = match other {
                NativeFailure::Unsupported => NativePrimary::Unsupported,
                NativeFailure::AccessDenied => NativePrimary::AccessDenied,
                NativeFailure::Changed => NativePrimary::Changed,
                NativeFailure::Cancelled => NativePrimary::Cancelled,
                NativeFailure::PossiblyPublished => NativePrimary::PossiblyPublished,
                NativeFailure::LegacyRecoveryRequired => NativePrimary::LegacyRecoveryRequired,
                NativeFailure::CleanupUncertain | NativeFailure::CleanupFacts { .. } => {
                    NativePrimary::Unknown
                }
            };
            (primary, "not_needed")
        }
    };
    let primary = match primary {
        NativePrimary::None => "none",
        NativePrimary::Unsupported => "unsupported",
        NativePrimary::AccessDenied => "access_denied",
        NativePrimary::Changed => "changed",
        NativePrimary::Cancelled => "cancelled",
        NativePrimary::PossiblyPublished => "possibly_published",
        NativePrimary::LegacyRecoveryRequired => "legacy_recovery_required",
        NativePrimary::Unknown => "unknown",
    };
    Error::new(
        Status::GenericFailure,
        format!("RELAVIUM_NATIVE_WRITE:{primary}:{cleanup}"),
    )
}

#[napi]
pub fn create_write_cancellation() -> External<Cancellation> {
    External::new(Arc::new(std::sync::atomic::AtomicBool::new(false)))
}

#[napi]
pub fn cancel_write(cancellation: External<Cancellation>) {
    cancellation
        .as_ref()
        .store(true, std::sync::atomic::Ordering::Release);
}

pub struct PrepareNewTask {
    path: PathBuf,
    mask: Option<u32>,
    expected_parent: Option<(u64, u64)>,
    expected_skill_parent: Option<PublishedIdentity>,
    executable: bool,
}
impl Task for PrepareNewTask {
    type Output = SharedNew;
    type JsValue = External<SharedNew>;
    fn compute(&mut self) -> Result<Self::Output> {
        if !self.path.is_absolute() {
            return Err(refusal());
        }
        match std::fs::symlink_metadata(&self.path) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            _ => return Err(refusal()),
        }
        let parent_path = self.path.parent().ok_or_else(refusal)?.to_path_buf();
        let target = self.path.file_name().ok_or_else(refusal)?.to_os_string();
        let parent = CurrentProfile::open_parent(&parent_path).map_err(native_error)?;
        if let Some(expected) = self.expected_parent {
            let observed = CurrentProfile::identity(&parent).map_err(native_error)?;
            if (observed.node_dev, observed.node_ino) != expected {
                return Err(native_error(crate::profile_api::NativeFailure::Changed));
            }
        }
        if let Some(expected) = &self.expected_skill_parent {
            if !published_identity(&parent).is_some_and(|observed| {
                observed.dev == expected.dev
                    && observed.ino == expected.ino
                    && observed.birth_ns == expected.birth_ns
            }) {
                return Err(native_error(crate::profile_api::NativeFailure::Changed));
            }
        }
        let parent_snapshot =
            CurrentProfile::capture_parent(&parent, self.mask).map_err(native_error)?;
        Ok(Arc::new(Mutex::new(Some(PreparedNew {
            parent,
            parent_path,
            parent_snapshot,
            target,
            private: self.expected_parent.is_some(),
            executable: self.executable,
        }))))
    }
    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(External::new(output))
    }
}

#[napi]
pub fn prepare_new_metadata(path: String, mask: Option<u32>) -> AsyncTask<PrepareNewTask> {
    AsyncTask::new(PrepareNewTask {
        path: PathBuf::from(path),
        mask,
        expected_parent: None,
        expected_skill_parent: None,
        executable: false,
    })
}

#[napi]
pub fn prepare_skill_new_metadata(
    path: String,
    mask: Option<u32>,
    parent: PublishedIdentity,
    executable: bool,
) -> AsyncTask<PrepareNewTask> {
    AsyncTask::new(PrepareNewTask {
        path: PathBuf::from(path),
        mask,
        expected_parent: None,
        expected_skill_parent: Some(parent),
        executable,
    })
}

#[cfg(target_os = "macos")]
pub struct CheckManagedWriteReceipt {
    source: Option<SharedPrepared>,
    create: Option<SharedNew>,
    parent: String,
    target: Option<String>,
    creation: Option<(u32, Option<u32>)>,
}

#[cfg(target_os = "macos")]
fn managed_parent_writable(parent: &File) -> bool {
    use std::os::fd::AsRawFd;
    unsafe {
        libc::faccessat(
            parent.as_raw_fd(),
            c".".as_ptr(),
            libc::W_OK | libc::X_OK,
            libc::AT_EACCESS,
        ) == 0
    }
}

#[cfg(target_os = "macos")]
impl Task for CheckManagedWriteReceipt {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        use crate::macos_managed_admission::{writer_parent_receipt, writer_target_receipt};
        match (&self.source, &self.create, &self.target) {
            (Some(source), None, Some(target)) => {
                let guard = source.lock().map_err(|_| refusal())?;
                let prepared = guard.as_ref().ok_or_else(refusal)?;
                Ok(writer_parent_receipt(&prepared.parent)? == self.parent
                    && writer_target_receipt(&prepared.source)? == *target
                    && managed_parent_writable(&prepared.parent))
            }
            (None, Some(create), None) => {
                let guard = create.lock().map_err(|_| refusal())?;
                let prepared = guard.as_ref().ok_or_else(refusal)?;
                let (mode, mask) = self.creation.ok_or_else(refusal)?;
                let current_mask = crate::macos::observed_mask(mask).map_err(native_error)?;
                Ok(mode == (0o666 & !current_mask)
                    && writer_parent_receipt(&prepared.parent)? == self.parent
                    && managed_parent_writable(&prepared.parent))
            }
            _ => Err(refusal()),
        }
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[cfg(target_os = "macos")]
#[napi]
pub fn check_macos_managed_existing_write(
    prepared: External<SharedPrepared>,
    parent: String,
    target: String,
) -> AsyncTask<CheckManagedWriteReceipt> {
    AsyncTask::new(CheckManagedWriteReceipt {
        source: Some(Arc::clone(prepared.as_ref())),
        create: None,
        parent,
        target: Some(target),
        creation: None,
    })
}

#[cfg(target_os = "macos")]
#[napi]
pub fn check_macos_managed_new_write(
    prepared: External<SharedNew>,
    parent: String,
    mode: u32,
    mask: Option<u32>,
) -> AsyncTask<CheckManagedWriteReceipt> {
    AsyncTask::new(CheckManagedWriteReceipt {
        source: None,
        create: Some(Arc::clone(prepared.as_ref())),
        parent,
        target: None,
        creation: Some((mode, mask)),
    })
}

#[napi]
pub fn prepare_private_new_metadata(
    path: String,
    mask: Option<u32>,
    parent_dev: String,
    parent_ino: String,
) -> Result<AsyncTask<PrepareNewTask>> {
    let expected_parent = (
        parent_dev.parse::<u64>().map_err(|_| refusal())?,
        parent_ino.parse::<u64>().map_err(|_| refusal())?,
    );
    Ok(AsyncTask::new(PrepareNewTask {
        path: PathBuf::from(path),
        mask,
        expected_parent: Some(expected_parent),
        expected_skill_parent: None,
        executable: false,
    }))
}

pub struct StageExistingTask {
    prepared: SharedPrepared,
    home: PathBuf,
    before: Vec<u8>,
    after: Vec<u8>,
    nonce: String,
    mask: Option<u32>,
    cancelled: Cancellation,
}
impl Task for StageExistingTask {
    type Output = SharedStage;
    type JsValue = External<SharedStage>;
    fn compute(&mut self) -> Result<Self::Output> {
        let mut guard = self
            .prepared
            .lock()
            .map_err(|_| native_error(crate::profile_api::NativeFailure::CleanupUncertain))?;
        let state = guard
            .take()
            .ok_or_else(|| native_error(crate::profile_api::NativeFailure::CleanupUncertain))?;
        let staged = stage_existing(
            state,
            &self.home,
            &self.before,
            &self.after,
            &self.nonce,
            self.mask,
            &self.cancelled,
        )
        .map_err(native_error)?;
        Ok(Arc::new(Mutex::new(Some(OwnedPreparedStage::Existing(
            staged,
        )))))
    }
    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(External::new(output))
    }
}
#[napi]
pub fn stage_existing_metadata(
    prepared: External<SharedPrepared>,
    home: String,
    before: napi::bindgen_prelude::Buffer,
    after: napi::bindgen_prelude::Buffer,
    nonce: String,
    mask: Option<u32>,
    cancellation: External<Cancellation>,
) -> AsyncTask<StageExistingTask> {
    AsyncTask::new(StageExistingTask {
        prepared: Arc::clone(prepared.as_ref()),
        home: PathBuf::from(home),
        before: before.to_vec(),
        after: after.to_vec(),
        nonce,
        mask,
        cancelled: Arc::clone(cancellation.as_ref()),
    })
}

pub struct StageNewTask {
    prepared: SharedNew,
    home: PathBuf,
    after: Vec<u8>,
    nonce: String,
    mask: Option<u32>,
    cancelled: Cancellation,
}
impl Task for StageNewTask {
    type Output = SharedStage;
    type JsValue = External<SharedStage>;
    fn compute(&mut self) -> Result<Self::Output> {
        let mut guard = self
            .prepared
            .lock()
            .map_err(|_| native_error(crate::profile_api::NativeFailure::CleanupUncertain))?;
        let state = guard
            .take()
            .ok_or_else(|| native_error(crate::profile_api::NativeFailure::CleanupUncertain))?;
        let staged = stage_new(
            state,
            &self.home,
            &self.after,
            &self.nonce,
            self.mask,
            &self.cancelled,
        )
        .map_err(native_error)?;
        Ok(Arc::new(Mutex::new(Some(OwnedPreparedStage::New(staged)))))
    }
    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(External::new(output))
    }
}
#[napi]
pub fn stage_new_metadata(
    prepared: External<SharedNew>,
    home: String,
    after: napi::bindgen_prelude::Buffer,
    nonce: String,
    mask: Option<u32>,
    cancellation: External<Cancellation>,
) -> AsyncTask<StageNewTask> {
    AsyncTask::new(StageNewTask {
        prepared: Arc::clone(prepared.as_ref()),
        home: PathBuf::from(home),
        after: after.to_vec(),
        nonce,
        mask,
        cancelled: Arc::clone(cancellation.as_ref()),
    })
}

pub struct PublishTask {
    stage: SharedStage,
    mask: Option<u32>,
    cancelled: Cancellation,
    skill: Option<SkillManifestPublication>,
}
impl Task for PublishTask {
    type Output = Option<PublishedIdentity>;
    type JsValue = Option<PublishedIdentity>;
    fn compute(&mut self) -> Result<Self::Output> {
        let mut guard = self
            .stage
            .lock()
            .map_err(|_| native_error(crate::profile_api::NativeFailure::CleanupUncertain))?;
        if self.skill.is_some() && !matches!(guard.as_ref(), Some(OwnedPreparedStage::New(_))) {
            return Err(native_error(crate::profile_api::NativeFailure::Unsupported));
        }
        let state = guard
            .take()
            .ok_or_else(|| native_error(crate::profile_api::NativeFailure::CleanupUncertain))?;
        match state {
            OwnedPreparedStage::Existing(state) => {
                publish_staged_existing(state, self.mask, &self.cancelled)
            }
            OwnedPreparedStage::New(state) => {
                publish_checked_new(state, self.mask, &self.cancelled, self.skill.as_ref())
            }
        }
        .map_err(native_error)
    }
    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}
#[napi]
pub fn publish_metadata(
    stage: External<SharedStage>,
    mask: Option<u32>,
    cancellation: External<Cancellation>,
) -> AsyncTask<PublishTask> {
    AsyncTask::new(PublishTask {
        stage: Arc::clone(stage.as_ref()),
        mask,
        cancelled: Arc::clone(cancellation.as_ref()),
        skill: None,
    })
}

#[napi]
pub fn publish_skill_manifest(
    stage: External<SharedStage>,
    mask: Option<u32>,
    cancellation: External<Cancellation>,
    skill: SkillManifestPublication,
) -> Result<AsyncTask<PublishTask>> {
    if skill.entries.len() >= 80
        || skill
            .entries
            .iter()
            .any(|entry| !(1..=8).contains(&entry.parts.len()))
    {
        return Err(native_error(crate::profile_api::NativeFailure::Unsupported));
    }
    Ok(AsyncTask::new(PublishTask {
        stage: Arc::clone(stage.as_ref()),
        mask,
        cancelled: Arc::clone(cancellation.as_ref()),
        skill: Some(skill),
    }))
}

pub struct VerifyUndoProfileTask {
    stage: SharedStage,
    expected: UndoMetadataProfile,
}

impl Task for VerifyUndoProfileTask {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<()> {
        use crate::profile_api::NativeFailure;
        let guard = self
            .stage
            .lock()
            .map_err(|_| native_error(NativeFailure::Changed))?;
        let Some(OwnedPreparedStage::New(state)) = guard.as_ref() else {
            return Err(native_error(NativeFailure::Changed));
        };
        let actual = CurrentProfile::plain_undo_file(&state.payload).map_err(native_error)?;
        if actual != Some((&self.expected).into()) {
            return Err(native_error(NativeFailure::Changed));
        }
        Ok(())
    }
    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn verify_undo_restore_profile(
    stage: External<SharedStage>,
    expected: UndoMetadataProfile,
) -> AsyncTask<VerifyUndoProfileTask> {
    AsyncTask::new(VerifyUndoProfileTask {
        stage: Arc::clone(stage.as_ref()),
        expected,
    })
}

pub struct ReleaseStageTask {
    stage: SharedStage,
}
impl Task for ReleaseStageTask {
    type Output = bool;
    type JsValue = bool;
    fn compute(&mut self) -> Result<bool> {
        let state = self
            .stage
            .lock()
            .map_err(|_| native_error(crate::profile_api::NativeFailure::CleanupUncertain))?
            .take();
        match state {
            Some(OwnedPreparedStage::Existing(mut state)) => {
                state.owned.cleanup().map_err(|_| {
                    native_error(crate::profile_api::NativeFailure::CleanupFacts {
                        primary: crate::profile_api::NativePrimary::None,
                        uncertain: true,
                    })
                })?
            }
            Some(OwnedPreparedStage::New(mut state)) => state.owned.cleanup().map_err(|_| {
                native_error(crate::profile_api::NativeFailure::CleanupFacts {
                    primary: crate::profile_api::NativePrimary::None,
                    uncertain: true,
                })
            })?,
            None => (),
        }
        Ok(true)
    }
    fn resolve(&mut self, _env: Env, output: bool) -> Result<bool> {
        Ok(output)
    }
}
#[napi]
pub fn release_metadata_stage(stage: External<SharedStage>) -> AsyncTask<ReleaseStageTask> {
    AsyncTask::new(ReleaseStageTask {
        stage: Arc::clone(stage.as_ref()),
    })
}

pub struct ReleaseNewTask {
    prepared: SharedNew,
}
impl Task for ReleaseNewTask {
    type Output = bool;
    type JsValue = bool;
    fn compute(&mut self) -> Result<bool> {
        self.prepared.lock().map_err(|_| refusal())?.take();
        Ok(true)
    }
    fn resolve(&mut self, _env: Env, output: bool) -> Result<bool> {
        Ok(output)
    }
}
#[napi]
pub fn release_new_metadata(prepared: External<SharedNew>) -> AsyncTask<ReleaseNewTask> {
    AsyncTask::new(ReleaseNewTask {
        prepared: Arc::clone(prepared.as_ref()),
    })
}

#[napi(object)]
pub struct RecoveryCounts {
    pub removed: u32,
    pub retained: u32,
}
pub struct RecoveryTask {
    home: PathBuf,
    cancelled: Cancellation,
}
impl Task for RecoveryTask {
    type Output = (u32, u32);
    type JsValue = RecoveryCounts;
    fn compute(&mut self) -> Result<Self::Output> {
        if !self.home.is_absolute() {
            return Err(refusal());
        }
        let counts =
            crate::stage_index::recover_with_cancel::<CurrentProfile>(&self.home, &self.cancelled)
                .map_err(native_error)?;
        Ok((
            u32::try_from(counts.removed).map_err(|_| refusal())?,
            u32::try_from(counts.retained).map_err(|_| refusal())?,
        ))
    }
    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(RecoveryCounts {
            removed: output.0,
            retained: output.1,
        })
    }
}
/// Trusted-host operator recovery; it cannot publish or retry payloads.
#[napi]
pub fn recover_metadata_staging(
    home: String,
    cancellation: External<Cancellation>,
) -> AsyncTask<RecoveryTask> {
    AsyncTask::new(RecoveryTask {
        home: PathBuf::from(home),
        cancelled: Arc::clone(cancellation.as_ref()),
    })
}

pub struct RecheckNewTask {
    prepared: SharedNew,
    mask: Option<u32>,
}
impl Task for RecheckNewTask {
    type Output = bool;
    type JsValue = bool;
    fn compute(&mut self) -> Result<bool> {
        let guard = self.prepared.lock().map_err(|_| refusal())?;
        let state = guard.as_ref().ok_or_else(refusal)?;
        if CurrentProfile::identity(
            &CurrentProfile::open_parent(&state.parent_path).map_err(native_error)?,
        )
        .map_err(native_error)?
            != CurrentProfile::identity(&state.parent).map_err(native_error)?
        {
            return Err(native_error(crate::profile_api::NativeFailure::Changed));
        }
        CurrentProfile::recheck_parent(&state.parent_snapshot, &state.parent, self.mask)
            .map_err(native_error)?;
        Ok(true)
    }
    fn resolve(&mut self, _env: Env, output: bool) -> Result<bool> {
        Ok(output)
    }
}
#[napi]
pub fn recheck_new_metadata(
    prepared: External<SharedNew>,
    mask: Option<u32>,
) -> AsyncTask<RecheckNewTask> {
    AsyncTask::new(RecheckNewTask {
        prepared: Arc::clone(prepared.as_ref()),
        mask,
    })
}

#[cfg(test)]
mod producer_crash_tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::sync::atomic::AtomicBool;
    use std::sync::mpsc;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    enum Receipt {
        Phase(String),
        Checkpoint(&'static str),
    }
    const CHECKPOINTS: &[&str] = &[
        "case-new-payload",
        "case-existing-metadata",
        "case-existing-payload",
        "first-metadata-protected-changed",
        "first-metadata-auto-inherited-changed",
        "first-metadata-dacl-changed",
        "first-metadata-final-attribute-changed",
        "first-metadata-final-attribute-read",
        "first-metadata-final-bind",
        "first-metadata-final-context-changed",
        "first-metadata-final-credentials",
        "first-metadata-final-stream-changed",
        "first-metadata-final-stream-read",
        "first-metadata-group-changed",
        "first-metadata-owner-changed",
        "first-metadata-policy-readback",
        "first-metadata-security-set",
        "metadata-security-set",
        "rename-invalid-parameter",
        "rename-not-supported",
        "rename-invalid-name",
        "rename-not-same-device",
        "rename-privilege-not-held",
        "rename-access-denied",
        "rename-sharing-violation",
        "rename-lock-violation",
        "rename-source-missing",
        "rename-destination-exists",
        "rename-other",
        "first-metadata-context-changed",
        "first-metadata-credentials",
        "first-metadata-source-changed",
        "first-metadata-source-identity",
        "first-metadata-source-policy",
        "first-metadata-source-streams",
        "first-metadata-stage-bind",
        "first-metadata-stage-identity",
        "first-metadata-stage-streams",
        "first-metadata-stage-unexpected-stream",
        "first-metadata-zone-flush",
        "first-metadata-zone-identity",
        "first-metadata-zone-mismatch",
        "first-metadata-zone-open",
        "first-metadata-zone-write",
        "first-pin-context-after-remove",
        "first-pin-context-before-remove",
        "first-pin-final-flush",
        "first-pin-postflush-budget",
        "first-pin-postflush-recheck",
        "first-pin-rename",
        "first-pin-reservation-remove",
        "first-stream-no-data-header",
        "failure-access-denied",
        "failure-cancelled",
        "failure-changed",
        "failure-cleanup-uncertain",
        "failure-legacy-recovery-required",
        "failure-possibly-published",
        "failure-unsupported",
        "first-index-open",
        "first-lock-acquire",
        "first-lock-directory-flush",
        "first-lock-file-flush",
        "first-lock-open",
        "first-lock-recheck",
        "first-lock-verify",
        "first-metadata",
        "first-parent-recheck",
        "first-payload-flush",
        "first-payload-result",
        "first-payload-verify",
        "first-payload-write",
        "first-pin",
        "first-pin-directory",
        "first-pin-directory-flush",
        "first-pin-index",
        "first-pin-index-flush",
        "first-pin-owned-payload",
        "first-pin-parent-flush",
        "first-pin-payload-flush",
        "first-pin-record-create",
        "first-pin-record-flush",
        "first-pin-record-write",
        "first-pin-reservation",
        "first-recover",
        "first-reservation-create",
        "first-reservation-finish",
        "first-reserve",
        "first-reserve-entries",
        "first-reserve-lock",
        "first-setup",
        "first-source-recheck",
        "first-stage-directory",
        "first-stage-payload",
        "first-template",
        "first-unclassified",
        "child-parent-open",
        "child-parent-capture",
        "child-source-open",
        "child-source-capture",
        "child-stage-new",
        "child-stage-existing",
        "child-stage-error",
        "stage-recover",
        "stage-reserve",
        "index-parent-open",
        "index-home-flush",
        "index-directory-open",
        "index-parent-flush",
        "index-parent-flush-done",
        "index-first-recheck",
        "index-first-recheck-done",
        "recheck-home-path",
        "recheck-held-identities",
        "recheck-home-reopen",
        "recheck-parent-private",
        "recheck-index-private",
        "reserve-lock",
        "reserve-entries",
        "lock-create",
        "lock-file-flush",
        "lock-directory-flush",
        "lock-existing-open",
        "lock-private-verify",
        "lock-acquire",
        "lock-recheck",
        "private-policy-read",
        "private-expected-build",
        "private-owner-mismatch",
        "private-protection-mismatch",
        "private-dacl-mismatch",
        "private-file-parent-check",
        "private-file-open",
        "private-file-verify",
        "stage-directory-create",
        "stage-file-create",
        "stage-template-create",
        "stage-pin",
        "stage-metadata",
        "pin-record-flush",
        "pin-payload-flush",
        "pin-stage-flush",
        "pin-parent-flush",
        "pin-index-flush",
    ];

    struct TestChild(std::process::Child);
    impl Drop for TestChild {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    #[test]
    #[ignore = "owned subprocess fixture run by native_producer_partial_crashes_recover"]
    fn crash_child() {
        let root =
            PathBuf::from(std::env::var_os("RELAVIUM_TEST_NATIVE_ROOT").expect("fixture root"));
        let is_new = std::env::var("RELAVIUM_TEST_NATIVE_NEW").expect("fixture case") == "1";
        let target = root.join("target");
        let home = root.join("home");
        #[cfg(target_os = "macos")]
        let mask = {
            let output = std::process::Command::new("/bin/sh")
                .args(["-c", "umask"])
                .output()
                .expect("fixture mask");
            Some(
                u32::from_str_radix(
                    std::str::from_utf8(&output.stdout)
                        .expect("mask text")
                        .trim(),
                    8,
                )
                .expect("mask"),
            )
        };
        #[cfg(not(target_os = "macos"))]
        let mask = None;
        crate::test_hooks::checkpoint("child-parent-open");
        let parent = CurrentProfile::open_parent(&root).expect("parent");
        crate::test_hooks::checkpoint("child-parent-capture");
        let parent_snapshot =
            CurrentProfile::capture_parent(&parent, mask).expect("parent snapshot");
        let cancelled = AtomicBool::new(false);
        let after = vec![b'x'; 1024 * 1024];
        if is_new {
            let prepared = PreparedNew {
                parent,
                parent_path: root.clone(),
                parent_snapshot,
                target: "target".into(),
                private: false,
                executable: false,
            };
            crate::test_hooks::checkpoint("child-stage-new");
            let result = stage_new(
                prepared,
                &home,
                &after,
                "00112233445566778899aabbccddeeff",
                mask,
                &cancelled,
            );
            if let Err(error) = &result {
                crate::test_hooks::checkpoint("case-new-payload");
                crate::test_hooks::emit_first_failure(*error);
                crate::test_hooks::checkpoint("child-stage-error");
            }
            let _stage = result.expect("stage new");
            #[cfg(target_os = "macos")]
            if crate::test_hooks::selected("macos-published-before-proof") {
                publish_staged_new(_stage, mask, &cancelled).expect("published proof cut");
            }
        } else {
            crate::test_hooks::checkpoint("child-source-open");
            let source = open_source(&target).expect("source");
            let operation = WriteOperation::Replace;
            crate::test_hooks::checkpoint("child-source-capture");
            let snapshot = CurrentProfile::capture_existing(&source, &target, operation)
                .expect("source snapshot");
            let identity = CurrentProfile::identity(&source).expect("source identity");
            let prepared = PreparedSource {
                source,
                path: target,
                operation,
                snapshot,
                identity,
                parent,
                parent_path: root.clone(),
                parent_snapshot,
            };
            crate::test_hooks::checkpoint("child-stage-existing");
            let result = stage_existing(
                prepared,
                &home,
                b"before",
                &after,
                "00112233445566778899aabbccddeeff",
                mask,
                &cancelled,
            );
            if let Err(error) = &result {
                crate::test_hooks::checkpoint(if crate::test_hooks::selected("partial-metadata") {
                    "case-existing-metadata"
                } else {
                    "case-existing-payload"
                });
                crate::test_hooks::emit_first_failure(*error);
                crate::test_hooks::checkpoint("child-stage-error");
            }
            let _stage = result.expect("stage existing");
            #[cfg(target_os = "macos")]
            if crate::test_hooks::selected("macos-published-before-proof") {
                publish_staged_existing(_stage, mask, &cancelled).expect("published proof cut");
            }
        }
        panic!("configured phase was not reached");
    }

    #[test]
    fn native_producer_partial_crashes_recover() {
        for (phase, is_new) in [
            ("partial-metadata", false),
            ("partial-payload", false),
            ("partial-payload", true),
        ] {
            native_producer_partial_crash_case(phase, is_new);
        }
        #[cfg(target_os = "macos")]
        for is_new in [false, true] {
            native_producer_partial_crash_case("macos-published-before-proof", is_new);
        }
    }

    fn native_producer_partial_crash_case(phase: &str, is_new: bool) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let root = std::env::temp_dir().join(format!(
            "relavium-native-cut-{}-{nonce}",
            std::process::id()
        ));
        std::fs::create_dir(&root).expect("fixture root");
        let home = root.join("home");
        drop(CurrentProfile::create_private_directory(&home).expect("private home"));
        let target = root.join("target");
        if !is_new {
            std::fs::write(&target, b"before").expect("fixture target");
        }
        seed_partial_metadata(&root, &target, phase);
        let mut child = TestChild(
            std::process::Command::new(std::env::current_exe().expect("test executable"))
                .args([
                    "--ignored",
                    "--exact",
                    "common::producer_crash_tests::crash_child",
                    "--nocapture",
                ])
                .env("RELAVIUM_TEST_NATIVE_ROOT", &root)
                .env("RELAVIUM_TEST_NATIVE_NEW", if is_new { "1" } else { "0" })
                .env("RELAVIUM_TEST_NATIVE_PHASE", phase)
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .spawn()
                .expect("fixture child"),
        );
        let pid = child.0.id();
        let stdout = child.0.stdout.take().expect("child stdout");
        let (send, receive) = mpsc::channel();
        let reader = std::thread::spawn(move || forward_phase_receipts(stdout, send));
        let deadline = std::time::Instant::now() + Duration::from_secs(15);
        let mut checkpoints = Vec::new();
        let receipt = loop {
            match receive
                .recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
            {
                Ok(Receipt::Phase(receipt)) => break Some(receipt),
                Ok(Receipt::Checkpoint(code)) => {
                    if checkpoints.len() == 16 {
                        checkpoints.remove(0);
                    }
                    checkpoints.push(code);
                }
                Err(_) => break None,
            }
        };
        if receipt.is_none() {
            let _ = child.0.kill();
            let _ = child.0.wait();
            let _ = reader.join();
            eprintln!("RELAVIUM_NATIVE_DIAGNOSTIC:{}", checkpoints.join(","));
            panic!("native phase did not arrive");
        }
        assert!(receipt.expect("phase").contains(&format!("{phase}:{pid}")));
        let stage = root.join(format!(
            ".relavium-fs-stage-v1.{pid}.00112233445566778899aabbccddeeff"
        ));
        let published = phase == "macos-published-before-proof";
        let length = std::fs::metadata(if published {
            target.clone()
        } else {
            stage.join("payload")
        })
        .expect("pinned payload")
        .len();
        if published {
            assert_eq!(length, 1024 * 1024);
        } else if phase == "partial-payload" {
            assert_eq!(length, 512 * 1024);
        } else {
            assert_eq!(length, 0);
        }
        child.0.kill().expect("kill child");
        child.0.wait().expect("join child");
        reader.join().expect("join receipt reader");
        if published {
            assert_eq!(
                std::fs::read(&target).expect("published bytes"),
                vec![b'x'; 1024 * 1024]
            );
        } else if is_new {
            assert!(!target.exists());
        } else {
            assert_eq!(std::fs::read(&target).expect("unchanged target"), b"before");
        }
        let recovered = crate::stage_index::recover::<CurrentProfile>(&home).expect("recovery");
        assert_eq!(recovered.removed, 1);
        assert!(!stage.exists());
        if published {
            assert_eq!(
                std::fs::read(&target).expect("publication survives recovery"),
                vec![b'x'; 1024 * 1024]
            );
        }
        std::fs::remove_dir_all(root).expect("fixture cleanup");
    }
    fn forward_phase_receipts(stdout: std::process::ChildStdout, send: mpsc::Sender<Receipt>) {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if let Some((_, code)) = line.split_once("RELAVIUM_NATIVE_CHECKPOINT:") {
                if let Some(known) = CHECKPOINTS.iter().copied().find(|known| *known == code) {
                    let _ = send.send(Receipt::Checkpoint(known));
                }
            }
            if let Some((_, receipt)) = line.split_once("RELAVIUM_NATIVE_PHASE:") {
                let _ = send.send(Receipt::Phase(receipt.to_owned()));
                break;
            }
        }
    }
    fn seed_partial_metadata(_root: &Path, _target: &Path, phase: &str) {
        #[cfg(target_os = "macos")]
        if phase == "partial-metadata" {
            use std::os::fd::AsRawFd;
            let source = File::open(_target).expect("source");
            let name = std::ffi::CString::new("com.apple.quarantine").expect("name");
            let value = b"0081;00000000;RelaviumProbe;";
            assert_eq!(
                unsafe {
                    libc::fsetxattr(
                        source.as_raw_fd(),
                        name.as_ptr(),
                        value.as_ptr().cast(),
                        value.len(),
                        0,
                        0,
                    )
                },
                0
            );
        }
        #[cfg(target_os = "linux")]
        if phase == "partial-metadata" {
            use std::os::fd::AsRawFd;
            let source = File::open(_target).expect("source");
            let name = std::ffi::CString::new("user.relavium.fixture").expect("name");
            let value = b"synthetic";
            assert_eq!(
                unsafe {
                    libc::fsetxattr(
                        source.as_raw_fd(),
                        name.as_ptr(),
                        value.as_ptr().cast(),
                        value.len(),
                        0,
                    )
                },
                0
            );
        }
        #[cfg(windows)]
        if phase == "partial-metadata" {
            std::fs::write(
                _root.join("target:Zone.Identifier"),
                b"[ZoneTransfer]\r\nZoneId=3\r\n",
            )
            .expect("fixture zone");
        }
    }
}

#[cfg(test)]
mod template_cleanup_tests {
    use super::*;
    use crate::profile_api::NativeFailure;
    use std::sync::atomic::AtomicBool;
    use std::time::{SystemTime, UNIX_EPOCH};
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("clock")
                .as_nanos();
            let root = std::env::temp_dir().join(format!(
                "relavium-template-cleanup-{}-{nonce}-{}",
                std::process::id(),
                NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
            ));
            std::fs::create_dir(&root).expect("fixture root");
            drop(
                CurrentProfile::create_private_directory(&root.join("home")).expect("private home"),
            );
            Self(root)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    struct ClearFailure;
    impl Drop for ClearFailure {
        fn drop(&mut self) {
            crate::test_hooks::inject_failure(None);
        }
    }
    fn mask() -> Option<u32> {
        #[cfg(target_os = "macos")]
        {
            let output = std::process::Command::new("/bin/sh")
                .args(["-c", "umask"])
                .output()
                .expect("fixture mask");
            Some(
                u32::from_str_radix(
                    std::str::from_utf8(&output.stdout)
                        .expect("mask text")
                        .trim(),
                    8,
                )
                .expect("mask"),
            )
        }
        #[cfg(not(target_os = "macos"))]
        {
            None
        }
    }
    fn prepare(root: &Path, mask: Option<u32>) -> PreparedNew {
        let parent = CurrentProfile::open_parent(root).expect("parent");
        let parent_snapshot = CurrentProfile::capture_parent(&parent, mask).expect("parent policy");
        PreparedNew {
            parent,
            parent_path: root.to_owned(),
            parent_snapshot,
            target: "target".into(),
            private: false,
            executable: false,
        }
    }

    #[test]
    fn write_failure_tokens_preserve_primary_and_cleanup() {
        use crate::profile_api::NativePrimary;
        let error = native_error(NativeFailure::CleanupFacts {
            primary: NativePrimary::Cancelled,
            uncertain: true,
        });
        assert_eq!(error.reason, "RELAVIUM_NATIVE_WRITE:cancelled:uncertain");
        let error = native_error(NativeFailure::Changed.with_cleanup(false));
        assert_eq!(error.reason, "RELAVIUM_NATIVE_WRITE:changed:proven");
        let error = native_error(NativeFailure::CleanupUncertain);
        assert_eq!(error.reason, "RELAVIUM_NATIVE_WRITE:unknown:uncertain");
    }

    #[test]
    fn diagnostic_unwrapped_source_error_precedes_cleanup_failure() {
        let fixture = Fixture::new();
        let mask = mask();
        let cancelled = AtomicBool::new(false);
        let _reset = ClearFailure;
        crate::test_hooks::clear_first_failure();
        crate::test_hooks::inject_failure(Some("diagnostic-unwrapped-primary"));
        let result = stage_new(
            prepare(&fixture.0, mask),
            &fixture.0.join("home"),
            b"never published",
            "77777777777777777777777777777777",
            mask,
            &cancelled,
        );
        assert!(matches!(
            result,
            Err(NativeFailure::CleanupFacts {
                primary: crate::profile_api::NativePrimary::Changed,
                uncertain: true
            })
        ));
        assert_eq!(
            crate::test_hooks::observed_first_failure(),
            Some(("first-setup", NativeFailure::Changed))
        );
        assert!(!fixture.0.join("target").exists());
        crate::test_hooks::clear_first_failure();
    }

    #[test]
    fn private_creation_opened_handle_failures_leave_no_owned_artifacts() {
        let _reset = ClearFailure;
        for phase in [
            "private-dir-open",
            "private-dir-adoption",
            "private-file-open",
            "private-file-adoption",
            "private-marker-adopted",
        ] {
            let fixture = Fixture::new();
            let mask = mask();
            let path = fixture.0.join("target");
            std::fs::write(&path, b"before").expect("fixture source");
            let source = open_source(&path).expect("source");
            let operation = WriteOperation::Replace;
            let snapshot =
                CurrentProfile::capture_existing(&source, &path, operation).expect("source policy");
            let identity = CurrentProfile::identity(&source).expect("source identity");
            let parent = CurrentProfile::open_parent(&fixture.0).expect("parent");
            let parent_snapshot =
                CurrentProfile::capture_parent(&parent, mask).expect("parent policy");
            let prepared = PreparedSource {
                source,
                path: path.clone(),
                operation,
                snapshot,
                identity,
                parent,
                parent_path: fixture.0.clone(),
                parent_snapshot,
            };
            crate::test_hooks::inject_failure(Some(phase));
            let result = stage_existing(
                prepared,
                &fixture.0.join("home"),
                b"before",
                b"never published",
                "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                mask,
                &AtomicBool::new(false),
            );
            assert!(matches!(
                result,
                Err(NativeFailure::CleanupFacts {
                    primary: crate::profile_api::NativePrimary::Unsupported,
                    uncertain: false
                })
            ));
            assert_eq!(std::fs::read(path).expect("source remains"), b"before");
            assert!(!std::fs::read_dir(&fixture.0)
                .expect("root")
                .any(|entry| entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".relavium-fs-stage-v1.")));
            let index = fixture.0.join("home/.relavium-fs-private-v1/fs-staging-v1");
            assert!(!std::fs::read_dir(index)
                .expect("inventory")
                .any(|entry| entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .ends_with(".reserved")));
        }
        crate::test_hooks::inject_failure(None);
        let fixture = Fixture::new();
        let stage_path = fixture.0.join(".relavium-fs-stage-v1.private-negative");
        let stage = CurrentProfile::create_private_directory(&stage_path).expect("private stage");
        for scenario in ["hardlink", "swap"] {
            let payload = stage_path.join("payload");
            let alternate = fixture.0.join(format!("private-{scenario}-alternate"));
            let result = CurrentProfile::create_private_file_owned(
                &stage,
                std::ffi::OsStr::new("payload"),
                &mut |_| {
                    if scenario == "hardlink" {
                        std::fs::hard_link(&payload, &alternate).expect("fixture hardlink");
                    } else {
                        std::fs::rename(&payload, &alternate).expect("move held file");
                        std::fs::write(&payload, b"foreign").expect("foreign replacement");
                    }
                    Err(NativeFailure::Changed)
                },
            );
            assert!(matches!(
                result,
                Err(NativeFailure::CleanupFacts {
                    primary: crate::profile_api::NativePrimary::Changed,
                    uncertain: true
                })
            ));
            assert!(alternate.exists());
            if scenario == "swap" {
                assert_eq!(std::fs::read(&payload).expect("foreign"), b"foreign");
            } else {
                assert_eq!(std::fs::metadata(&payload).expect("payload").len(), 0);
            }
            std::fs::remove_file(alternate).expect("alternate cleanup");
            std::fs::remove_file(payload).expect("payload cleanup");
        }
        drop(stage);
        std::fs::remove_dir(stage_path).expect("stage cleanup");
        let unknown_directory = fixture.0.join(".relavium-fs-stage-v1.private-child");
        let result =
            CurrentProfile::create_private_directory_owned(&unknown_directory, &mut |directory| {
                drop(CurrentProfile::create_private_file(
                    directory,
                    std::ffi::OsStr::new("foreign-child"),
                )?);
                Err(NativeFailure::Changed)
            });
        assert!(matches!(
            result,
            Err(NativeFailure::CleanupFacts {
                primary: crate::profile_api::NativePrimary::Changed,
                uncertain: true
            })
        ));
        assert!(unknown_directory.join("foreign-child").exists());
    }

    #[test]
    fn private_directory_unopened_identity_preserves_reservation() {
        let fixture = Fixture::new();
        let _reset = ClearFailure;
        let mask = mask();
        crate::test_hooks::inject_failure(Some("private-dir-preopen"));
        let result = stage_new(
            prepare(&fixture.0, mask),
            &fixture.0.join("home"),
            b"never published",
            "cccccccccccccccccccccccccccccccc",
            mask,
            &AtomicBool::new(false),
        );
        assert!(matches!(result, Err(NativeFailure::CleanupUncertain)));
        assert!(!fixture.0.join("target").exists());
        assert!(fixture
            .0
            .join("home/.relavium-fs-private-v1/fs-staging-v1/cccccccccccccccccccccccccccccccc.reserved")
            .exists());
        assert!(std::fs::read_dir(&fixture.0)
            .expect("root")
            .any(|entry| entry
                .expect("entry")
                .file_name()
                .to_string_lossy()
                .starts_with(".relavium-fs-stage-v1.")));
    }

    #[cfg(windows)]
    #[test]
    fn windows_changed_current_token_context_preserves_stage_until_restored() {
        let fixture = Fixture::new();
        let cancelled = AtomicBool::new(false);
        let _reset = ClearFailure;
        let mut stage = stage_new(
            prepare(&fixture.0, None),
            &fixture.0.join("home"),
            b"owned payload",
            "abababababababababababababababab",
            None,
            &cancelled,
        )
        .expect("stage with current effective token");
        let stage_path = stage.owned.stage_path().to_owned();
        crate::test_hooks::inject_failure(Some("changed-token-context"));
        assert!(stage.owned.cleanup().is_err());
        assert!(stage_path.join("payload").exists());
        assert!(!fixture.0.join("target").exists());
        crate::test_hooks::inject_failure(None);
        stage
            .owned
            .cleanup()
            .expect("cleanup with unchanged authority restored");
        assert!(!stage_path.exists());
    }

    #[test]
    fn ordinary_template_failures_cleanup_before_next_operation() {
        let fixture = Fixture::new();
        let mask = mask();
        let cancelled = AtomicBool::new(false);
        let _reset = ClearFailure;
        for index in 0..132_u32 {
            let phase = [
                "template-created",
                "template-moved",
                "template-adoption",
                "template-adopted",
            ][(index as usize) % 4];
            crate::test_hooks::inject_failure(Some(phase));
            let result = stage_new(
                prepare(&fixture.0, mask),
                &fixture.0.join("home"),
                b"never published",
                &format!("{index:032x}"),
                mask,
                &cancelled,
            );
            assert!(matches!(
                result,
                Err(NativeFailure::CleanupFacts {
                    primary: crate::profile_api::NativePrimary::Unsupported,
                    uncertain: false
                })
            ));
            assert!(!fixture.0.join("target").exists());
            assert!(!std::fs::read_dir(&fixture.0)
                .expect("fixture entries")
                .any(|entry| entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".relavium-fs-stage-v1.")));
            let index_path = fixture.0.join("home/.relavium-fs-private-v1/fs-staging-v1");
            assert!(!std::fs::read_dir(index_path)
                .expect("inventory")
                .any(|entry| {
                    let name = entry
                        .expect("entry")
                        .file_name()
                        .to_string_lossy()
                        .into_owned();
                    name.ends_with(".reserved")
                        || name.ends_with(".prepare")
                        || name.ends_with(".record")
                }));
        }
        crate::test_hooks::inject_failure(None);
        let stage = stage_new(
            prepare(&fixture.0, mask),
            &fixture.0.join("home"),
            b"published",
            "ffffffffffffffffffffffffffffffff",
            mask,
            &cancelled,
        )
        .expect("next stage");
        publish_staged_new(stage, mask, &cancelled).expect("next publication");
        assert_eq!(
            std::fs::read(fixture.0.join("target")).expect("target"),
            b"published"
        );
    }

    #[test]
    fn template_guard_preserves_hardlinked_and_replaced_objects() {
        let fixture = Fixture::new();
        let mask = mask();
        for scenario in ["hardlink", "swap"] {
            let parent = CurrentProfile::open_parent(&fixture.0).expect("parent");
            let snapshot = CurrentProfile::capture_parent(&parent, mask).expect("policy");
            let stage_path = fixture.0.join(format!(".relavium-fs-stage-v1.{scenario}"));
            let stage = CurrentProfile::create_private_directory(&stage_path).expect("stage");
            let payload = stage_path.join("payload");
            let alternate = fixture.0.join(format!("{scenario}-alternate"));
            let result = CurrentProfile::create_inherited_empty(
                &parent,
                &snapshot,
                mask,
                &stage,
                std::ffi::OsStr::new(".relavium-fs-stage-v1.guard-template"),
                std::ffi::OsStr::new("payload"),
                &mut |_| {
                    if scenario == "hardlink" {
                        std::fs::hard_link(&payload, &alternate).expect("fixture hardlink");
                    } else {
                        std::fs::rename(&payload, &alternate).expect("move held object");
                        std::fs::write(&payload, b"foreign").expect("foreign replacement");
                    }
                    Err(NativeFailure::Changed)
                },
            );
            assert!(matches!(
                result,
                Err(NativeFailure::CleanupFacts {
                    primary: crate::profile_api::NativePrimary::Changed,
                    uncertain: true
                })
            ));
            assert!(alternate.exists());
            if scenario == "hardlink" {
                assert_eq!(std::fs::metadata(&payload).expect("payload").len(), 0);
            } else {
                assert_eq!(
                    std::fs::read(&payload).expect("foreign remains"),
                    b"foreign"
                );
            }
            std::fs::remove_file(&alternate).expect("fixture alternate");
            std::fs::remove_file(&payload).expect("fixture payload");
            drop(stage);
            std::fs::remove_dir(stage_path).expect("fixture stage");
        }
    }

    #[test]
    fn uncertain_template_cleanup_retains_reservation_and_alias() {
        let fixture = Fixture::new();
        let mask = mask();
        let _reset = ClearFailure;
        crate::test_hooks::inject_failure(Some("template-adoption-hardlink"));
        let result = stage_new(
            prepare(&fixture.0, mask),
            &fixture.0.join("home"),
            b"never published",
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            mask,
            &AtomicBool::new(false),
        );
        assert!(matches!(
            result,
            Err(NativeFailure::CleanupFacts {
                primary: crate::profile_api::NativePrimary::Changed,
                uncertain: true
            })
        ));
        assert!(!fixture.0.join("target").exists());
        assert!(fixture.0.join("fixture-alias").exists());
        assert!(fixture
            .0
            .join("home/.relavium-fs-private-v1/fs-staging-v1/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.reserved")
            .exists());
        assert!(std::fs::read_dir(&fixture.0)
            .expect("root entries")
            .any(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".relavium-fs-stage-v1.")
            }));
    }
}

#[cfg(all(test, target_os = "linux"))]
mod linux_lower_admission_tests {
    use super::*;
    use crate::profile_api::NativeFailure;
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    use std::sync::atomic::AtomicBool;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn lower() -> Option<PathBuf> {
        std::env::var_os("RELAVIUM_TEST_LOWER_ROOT").map(PathBuf::from)
    }
    fn home() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "relavium-lower-home-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("clock")
                .as_nanos()
        ));
        std::fs::create_dir(&path).expect("home parent");
        let home = path.join("home");
        drop(CurrentProfile::create_private_directory(&home).expect("private home"));
        home
    }
    fn prepare(path: &Path) -> PreparedSource {
        let source = open_source(path).expect("source");
        let operation = WriteOperation::Replace;
        let snapshot =
            CurrentProfile::capture_existing(&source, path, operation).expect("read-only prepare");
        let identity = CurrentProfile::identity(&source).expect("identity");
        let parent_path = path.parent().expect("parent").to_path_buf();
        let parent = CurrentProfile::open_parent(&parent_path).expect("parent open");
        let parent_snapshot = CurrentProfile::capture_parent(&parent, None).expect("parent policy");
        PreparedSource {
            source,
            path: path.to_owned(),
            operation,
            snapshot,
            identity,
            parent,
            parent_path,
            parent_snapshot,
        }
    }
    fn run(
        prepared: PreparedSource,
        home: &Path,
        cancel: &AtomicBool,
    ) -> std::result::Result<StagedExisting, NativeFailure> {
        stage_existing(
            prepared,
            home,
            b"before",
            b"after",
            "12121212121212121212121212121212",
            None,
            cancel,
        )
    }
    #[test]
    #[ignore = "subprocess controlled by linux_image_lower_full_admission_and_failure_cuts"]
    fn linux_image_lower_crash_child() {
        let root = lower().expect("lower fixture");
        let home = PathBuf::from(std::env::var_os("RELAVIUM_TEST_LOWER_HOME").expect("home"));
        let _ = run(prepare(&root.join("crash")), &home, &AtomicBool::new(false));
        panic!("admission crash checkpoint did not stop child");
    }

    #[test]
    #[ignore = "subprocess controlled by linux_image_lower_full_admission_and_failure_cuts"]
    fn linux_faccessat2_unavailable_child() {
        let path = lower().expect("lower fixture").join("unavailable");
        let source = open_source(&path).expect("source");
        let before = std::fs::metadata(&path).expect("metadata");
        let filter = [
            libc::sock_filter {
                code: 0x20,
                jt: 0,
                jf: 0,
                k: 0,
            },
            libc::sock_filter {
                code: 0x15,
                jt: 0,
                jf: 1,
                k: libc::SYS_faccessat2 as u32,
            },
            libc::sock_filter {
                code: 0x06,
                jt: 0,
                jf: 0,
                k: 0x0005_0000 | libc::ENOSYS as u32,
            },
            libc::sock_filter {
                code: 0x06,
                jt: 0,
                jf: 0,
                k: 0x7fff_0000,
            },
        ];
        let program = libc::sock_fprog {
            len: filter.len() as u16,
            filter: filter.as_ptr().cast_mut(),
        };
        assert_eq!(
            unsafe { libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) },
            0
        );
        assert_eq!(
            unsafe { libc::prctl(libc::PR_SET_SECCOMP, libc::SECCOMP_MODE_FILTER, &program) },
            0
        );
        assert!(matches!(
            CurrentProfile::capture_existing(&source, &path, WriteOperation::Replace),
            Err(NativeFailure::Unsupported)
        ));
        let after = std::fs::metadata(&path).expect("metadata after refusal");
        assert_eq!(
            (
                before.dev(),
                before.ino(),
                before.ctime(),
                before.ctime_nsec()
            ),
            (after.dev(), after.ino(), after.ctime(), after.ctime_nsec())
        );
        assert_eq!(std::fs::read(path).expect("unchanged"), b"before");
    }

    fn unavailable_query_refuses() {
        let status = std::process::Command::new(std::env::current_exe().expect("test executable"))
            .args([
                "--ignored",
                "--exact",
                "common::linux_lower_admission_tests::linux_faccessat2_unavailable_child",
            ])
            .output()
            .expect("seccomp child");
        assert!(
            status.status.success(),
            "faccessat2 unavailable child: {}",
            String::from_utf8_lossy(&status.stderr)
        );
    }

    fn killed_after_write_open(root: &Path, home: &Path) {
        use std::io::{BufRead, BufReader};
        use std::process::{Command, Stdio};
        let mut child = Command::new(std::env::current_exe().expect("test executable"))
            .args([
                "--ignored",
                "--exact",
                "common::linux_lower_admission_tests::linux_image_lower_crash_child",
                "--nocapture",
            ])
            .env("RELAVIUM_TEST_LOWER_HOME", home)
            .env("RELAVIUM_TEST_NATIVE_PHASE", "admitted-write-open")
            .stdout(Stdio::piped())
            .spawn()
            .expect("spawn admission child");
        let stdout = child.stdout.take().expect("child output");
        let (send, receive) = std::sync::mpsc::channel();
        let reader = std::thread::spawn(move || {
            for line in BufReader::new(stdout)
                .lines()
                .map_while(std::result::Result::ok)
            {
                if line.contains("RELAVIUM_NATIVE_PHASE:admitted-write-open:") {
                    let _ = send.send(());
                    break;
                }
            }
        });
        if receive
            .recv_timeout(std::time::Duration::from_secs(30))
            .is_err()
        {
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            panic!("admitted open receipt missing");
        }
        child.kill().expect("kill admitted child");
        child.wait().expect("join child");
        reader.join().expect("join output reader");
        assert_eq!(
            std::fs::read(root.join("crash")).expect("target after kill"),
            b"before"
        );
        assert!(!std::fs::read_dir(root)
            .expect("fixture entries")
            .any(|entry| entry
                .expect("entry")
                .file_name()
                .to_string_lossy()
                .starts_with(".relavium-fs-stage-v1.")));
    }

    #[test]
    fn linux_image_lower_full_admission_and_failure_cuts() {
        let Some(root) = lower() else {
            assert!(
                std::env::var_os("RELAVIUM_REQUIRE_LOWER").is_none(),
                "required lower fixture unavailable"
            );
            return;
        };
        let home = home();
        let success = root.join("success");
        let before = std::fs::metadata(&success).expect("lower metadata");
        let prepared = prepare(&success);
        let mut statfs = std::mem::MaybeUninit::<libc::statfs>::uninit();
        use std::os::fd::AsRawFd;
        assert_eq!(
            unsafe { libc::fstatfs(prepared.source.as_raw_fd(), statfs.as_mut_ptr()) },
            0
        );
        assert_eq!(
            unsafe { statfs.assume_init() }.f_type as u64,
            0x794c_7630,
            "fixture must be overlayfs"
        );
        let after_prepare = std::fs::metadata(&success).expect("prepared metadata");
        assert_eq!(
            (
                before.dev(),
                before.ino(),
                before.ctime(),
                before.ctime_nsec()
            ),
            (
                after_prepare.dev(),
                after_prepare.ino(),
                after_prepare.ctime(),
                after_prepare.ctime_nsec()
            )
        );
        assert_eq!(std::fs::read(&success).expect("prepared bytes"), b"before");
        let stage = run(prepared, &home, &AtomicBool::new(false)).expect("admitted stage");
        assert_eq!(
            std::fs::read(&success).expect("unchanged until publish"),
            b"before"
        );
        let admitted = std::fs::metadata(&success).expect("post-admission metadata");
        assert_eq!(
            (
                before.dev(),
                before.ino(),
                before.mode(),
                before.uid(),
                before.gid(),
                before.size(),
                before.mtime(),
                before.mtime_nsec()
            ),
            (
                admitted.dev(),
                admitted.ino(),
                admitted.mode(),
                admitted.uid(),
                admitted.gid(),
                admitted.size(),
                admitted.mtime(),
                admitted.mtime_nsec()
            )
        );
        // Overlay copy-up may change ctime; it is intentionally not asserted equal.

        publish_staged_existing(stage, None, &AtomicBool::new(false)).expect("publish");
        assert_eq!(std::fs::read(&success).expect("published bytes"), b"after");
        let append_path = root.join("append");
        let mut append = prepare(&append_path);
        append.operation = WriteOperation::Append;
        append.snapshot =
            CurrentProfile::capture_existing(&append.source, &append.path, append.operation)
                .expect("append prepare");
        let append_stage = stage_existing(
            append,
            &home,
            b"before",
            b"before+append",
            "34343434343434343434343434343434",
            None,
            &AtomicBool::new(false),
        )
        .expect("append admission");
        publish_staged_existing(append_stage, None, &AtomicBool::new(false))
            .expect("append publish");
        assert_eq!(
            std::fs::read(append_path).expect("append bytes"),
            b"before+append"
        );
        for (name, hook) in [
            ("cancel", "after-admission-cancel"),
            ("error", "after-admission-error"),
        ] {
            let path = root.join(name);
            let prepared = prepare(&path);
            crate::test_hooks::inject_failure(Some(hook));
            let result = run(prepared, &home, &AtomicBool::new(false));
            crate::test_hooks::inject_failure(None);
            assert!(matches!(
                (name, result),
                ("cancel", Err(NativeFailure::Cancelled))
                    | ("error", Err(NativeFailure::Unsupported))
            ));
            assert_eq!(std::fs::read(path).expect("unchanged target"), b"before");
        }
        for name in [
            "changed-bytes",
            "changed-mode",
            "changed-mtime",
            "changed-identity",
            "changed-xattr",
            "changed-nlink",
            "changed-ctime",
        ] {
            let path = root.join(name);
            let prepared = prepare(&path);
            match name {
                "changed-bytes" => std::fs::write(&path, b"other!").expect("change bytes"),
                "changed-mode" => {
                    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o400))
                        .expect("change mode")
                }
                "changed-xattr" => {
                    let name = std::ffi::CString::new("user.relavium.changed").expect("name");
                    assert_eq!(
                        unsafe {
                            libc::fsetxattr(
                                prepared.source.as_raw_fd(),
                                name.as_ptr(),
                                b"changed".as_ptr().cast(),
                                7,
                                0,
                            )
                        },
                        0
                    );
                }
                "changed-nlink" => {
                    std::fs::hard_link(&path, root.join("extra-link")).expect("hardlink")
                }
                "changed-ctime" => assert_eq!(
                    unsafe { libc::fchmod(prepared.source.as_raw_fd(), 0o600) },
                    0
                ),
                "changed-mtime" => {
                    use std::os::fd::AsRawFd;
                    let times = [
                        libc::timespec {
                            tv_sec: 1,
                            tv_nsec: 0,
                        },
                        libc::timespec {
                            tv_sec: 1,
                            tv_nsec: 1,
                        },
                    ];
                    assert_eq!(
                        unsafe { libc::futimens(prepared.source.as_raw_fd(), times.as_ptr()) },
                        0
                    );
                }
                _ => {
                    std::fs::rename(&path, root.join("moved-identity")).expect("move original");
                    std::fs::write(&path, b"before").expect("replacement");
                }
            }
            assert!(run(prepared, &home, &AtomicBool::new(false)).is_err());
        }
        unavailable_query_refuses();
        killed_after_write_open(&root, &home);
        std::fs::remove_dir_all(home.parent().expect("fixture root")).expect("cleanup home");
    }
}
