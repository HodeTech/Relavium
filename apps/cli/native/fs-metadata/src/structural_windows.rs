use std::ffi::OsStr;
use std::fs::File;
use std::io::Read;
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle};
use std::path::Path;
use std::ptr;
use std::sync::{atomic::Ordering, Arc};

use napi::bindgen_prelude::{AsyncTask, Buffer, External};
use napi::{Env, Result, Task};
use napi_derive::napi;
use windows_sys::Wdk::Foundation::OBJECT_ATTRIBUTES;
use windows_sys::Wdk::Storage::FileSystem::{
    NtCreateFile, NtOpenFile, FILE_CREATE, FILE_DIRECTORY_FILE, FILE_DISPOSITION_DELETE,
    FILE_DISPOSITION_POSIX_SEMANTICS, FILE_NON_DIRECTORY_FILE, FILE_OPEN_REPARSE_POINT,
    FILE_SYNCHRONOUS_IO_NONALERT,
};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Storage::FileSystem::*;
use windows_sys::Win32::System::IO::IO_STATUS_BLOCK;

use crate::common::{
    is_skill_stage, native_error, published_identity, valid_skill_publication, Cancellation,
    PublishedIdentity, SkillPublicationEntry, StructuralObject, StructuralParent, StructuralTarget,
    UndoMetadataProfile,
};
use crate::profile_api::{NativeFailure, Profile};
use crate::windows::{component, info, path_for, private_security, rename, WindowsProfile};

const READ_CONTROL_ACCESS: u32 = 0x0002_0000;
const DELETE_ACCESS: u32 = 0x0001_0000;
const SHARE: u32 = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
const TIME_OFFSET: i128 = 116_444_736_000_000_000;

type Checked<T> = std::result::Result<T, NativeFailure>;

fn matches(file: &File, dev: &str, ino: &str, birth: &str) -> bool {
    published_identity(file)
        .is_some_and(|actual| actual.dev == dev && actual.ino == ino && actual.birth_ns == birth)
}

fn parent(expected: &StructuralParent) -> Checked<File> {
    let path = Path::new(&expected.path);
    if !path.is_absolute() {
        return Err(NativeFailure::Unsupported);
    }
    let held = WindowsProfile::open_parent(path)?;
    if !matches(&held, &expected.dev, &expected.ino, &expected.birth_ns) {
        return Err(NativeFailure::Changed);
    }
    Ok(held)
}

fn nt_failure(status: NTSTATUS) -> NativeFailure {
    match status {
        STATUS_OBJECT_NAME_COLLISION
        | STATUS_OBJECT_NAME_NOT_FOUND
        | STATUS_OBJECT_PATH_NOT_FOUND
        | STATUS_DIRECTORY_NOT_EMPTY => NativeFailure::Changed,
        STATUS_ACCESS_DENIED | STATUS_SHARING_VIOLATION | STATUS_FILE_LOCK_CONFLICT => {
            NativeFailure::AccessDenied
        }
        _ => NativeFailure::Unsupported,
    }
}

fn relative_file(
    parent: &File,
    name: &OsStr,
    directory: bool,
    create: bool,
    access: u32,
) -> Checked<File> {
    component(name)?;
    let mut private = (create && directory && name.to_str().is_some_and(is_skill_stage))
        .then(private_security)
        .transpose()?;
    let mut name: Vec<u16> = name.encode_wide().collect();
    let length = (name.len() * size_of::<u16>()) as u16;
    let name = UNICODE_STRING {
        Length: length,
        MaximumLength: length,
        Buffer: name.as_mut_ptr(),
    };
    let attrs = OBJECT_ATTRIBUTES {
        Length: size_of::<OBJECT_ATTRIBUTES>() as u32,
        RootDirectory: parent.as_raw_handle(),
        ObjectName: &name,
        Attributes: OBJ_CASE_INSENSITIVE | OBJ_DONT_REPARSE,
        SecurityDescriptor: private
            .as_mut()
            .map_or(ptr::null_mut(), |(descriptor, ..)| {
                std::ptr::from_mut(descriptor).cast()
            }),
        ..Default::default()
    };
    let mut result = ptr::null_mut();
    let mut iosb = IO_STATUS_BLOCK::default();
    let options = FILE_OPEN_REPARSE_POINT
        | FILE_SYNCHRONOUS_IO_NONALERT
        | if directory {
            FILE_DIRECTORY_FILE
        } else {
            FILE_NON_DIRECTORY_FILE
        };
    let status = unsafe {
        if create {
            NtCreateFile(
                &mut result,
                access | SYNCHRONIZE,
                &attrs,
                &mut iosb,
                ptr::null(),
                FILE_ATTRIBUTE_NORMAL,
                SHARE,
                FILE_CREATE,
                options,
                ptr::null(),
                0,
            )
        } else {
            NtOpenFile(
                &mut result,
                access | SYNCHRONIZE,
                &attrs,
                &mut iosb,
                SHARE,
                options,
            )
        }
    };
    if status != STATUS_SUCCESS {
        return Err(nt_failure(status));
    }
    if result.is_null() {
        return Err(if create {
            NativeFailure::PossiblyPublished
        } else {
            NativeFailure::Changed
        });
    }
    Ok(unsafe { File::from_raw_handle(result) })
}

fn from_filetime(ticks: i64) -> String {
    ((i128::from(ticks) - TIME_OFFSET) * 100).to_string()
}

fn check_object(file: &File, expected: &StructuralObject, directory: bool) -> Checked<()> {
    let file_info = info(file)?;
    if (file_info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) != directory
        || !matches(file, &expected.dev, &expected.ino, &expected.birth_ns)
    {
        return Err(NativeFailure::Changed);
    }
    if directory {
        return Ok(());
    }
    let size = (u64::from(file_info.nFileSizeHigh) << 32) | u64::from(file_info.nFileSizeLow);
    if file_info.nNumberOfLinks != 1 || expected.size != size.to_string() {
        return Err(NativeFailure::Changed);
    }
    check_version(file, expected)
}

fn check_version(file: &File, expected: &StructuralObject) -> Checked<()> {
    let mut basic = FILE_BASIC_INFO::default();
    if unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(),
            FileBasicInfo,
            (&mut basic as *mut FILE_BASIC_INFO).cast(),
            size_of::<FILE_BASIC_INFO>() as u32,
        )
    } == 0
        || expected.mtime_ns != from_filetime(basic.LastWriteTime)
        || expected.ctime_ns != from_filetime(basic.ChangeTime)
    {
        return Err(NativeFailure::Changed);
    }
    Ok(())
}

pub(crate) fn verify_skill_entries(
    root: &File,
    expected: &StructuralObject,
    entries: &[SkillPublicationEntry],
) -> Checked<()> {
    for entry in entries {
        let mut held = root.try_clone().map_err(|_| NativeFailure::Changed)?;
        for (index, part) in entry.parts.iter().enumerate() {
            held = relative_file(
                &held,
                OsStr::new(part),
                entry.directory || index + 1 < entry.parts.len(),
                false,
                FILE_READ_ATTRIBUTES,
            )?;
        }
        check_object(&held, &entry.expected, entry.directory)?;
        if entry.directory {
            check_version(&held, &entry.expected)?;
        }
    }
    check_object(root, expected, true)?;
    check_version(root, expected)
}

pub struct StructuralTask {
    from: StructuralParent,
    source: String,
    expected: StructuralObject,
    before: Option<Buffer>,
    destination: Option<StructuralTarget>,
    directory: bool,
    skill_entries: Option<Vec<SkillPublicationEntry>>,
    restore: Option<UndoMetadataProfile>,
    cancelled: Cancellation,
}

impl StructuralTask {
    fn apply(&self) -> Checked<()> {
        // A Windows delete is uncovered until the inherited security descriptor
        // can be proven equivalent to the deleted file.
        if self.restore.is_some() {
            return Err(NativeFailure::Unsupported);
        }
        let from = parent(&self.from)?;
        let source = OsStr::new(&self.source);
        let access = FILE_READ_ATTRIBUTES
            | READ_CONTROL_ACCESS
            | DELETE_ACCESS
            | if self.before.is_some() {
                FILE_READ_DATA
            } else {
                0
            };
        let file = relative_file(&from, source, self.directory, false, access)?;
        check_object(&file, &self.expected, self.directory)?;
        if let Some(before) = &self.before {
            let mut found = Vec::with_capacity(before.len() + 1);
            (&file)
                .take(before.len() as u64 + 1)
                .read_to_end(&mut found)
                .map_err(|_| NativeFailure::Changed)?;
            if found.as_slice() != before.as_ref() {
                return Err(NativeFailure::Changed);
            }
        }
        parent(&self.from)?;
        check_object(&file, &self.expected, self.directory)?;
        if path_for(&file)?.file_name() != Some(source) {
            return Err(NativeFailure::Changed);
        }
        if let Some(entries) = &self.skill_entries {
            let stage = Path::new(&self.from.path).join(&self.source);
            WindowsProfile::verify_private_directory(&stage, &file)?;
            verify_skill_entries(&file, &self.expected, entries)?;
        }
        if let Some(target) = &self.destination {
            let to = parent(&target.parent)?;
            let target_name = OsStr::new(&target.name);
            if (self.directory && self.skill_entries.is_none())
                || target_name == source && target.parent.path == self.from.path
            {
                return Err(NativeFailure::Unsupported);
            }
            if target.case_only {
                if target.parent.path != self.from.path
                    || !self.source.eq_ignore_ascii_case(&target.name)
                {
                    return Err(NativeFailure::Unsupported);
                }
                let alias = relative_file(&to, target_name, false, false, FILE_READ_ATTRIBUTES)?;
                check_object(&alias, &self.expected, false)?;
            }
            if self.cancelled.load(Ordering::Acquire) {
                return Err(NativeFailure::Cancelled);
            }
            rename(&file, &to, target_name, false)?;
            parent(&target.parent).map_err(|_| NativeFailure::PossiblyPublished)?;
            let actual = path_for(&file).map_err(|_| NativeFailure::PossiblyPublished)?;
            if actual.file_name() != Some(target_name) {
                return Err(NativeFailure::PossiblyPublished);
            }
            let named = relative_file(
                &to,
                target_name,
                self.directory,
                false,
                FILE_READ_ATTRIBUTES,
            )
            .map_err(|_| NativeFailure::PossiblyPublished)?;
            if !matches(
                &named,
                &self.expected.dev,
                &self.expected.ino,
                &self.expected.birth_ns,
            ) {
                return Err(NativeFailure::PossiblyPublished);
            }
        } else {
            if self.cancelled.load(Ordering::Acquire) {
                return Err(NativeFailure::Cancelled);
            }
            let mut disposition = FILE_DISPOSITION_INFO_EX {
                Flags: FILE_DISPOSITION_DELETE | FILE_DISPOSITION_POSIX_SEMANTICS,
            };
            if unsafe {
                SetFileInformationByHandle(
                    file.as_raw_handle(),
                    FileDispositionInfoEx,
                    (&mut disposition as *mut FILE_DISPOSITION_INFO_EX).cast(),
                    size_of::<FILE_DISPOSITION_INFO_EX>() as u32,
                )
            } == 0
            {
                return Err(match unsafe { GetLastError() } {
                    ERROR_ACCESS_DENIED | ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION => {
                        NativeFailure::AccessDenied
                    }
                    ERROR_DIR_NOT_EMPTY => NativeFailure::Changed,
                    _ => NativeFailure::Unsupported,
                });
            }
            drop(file);
            match relative_file(&from, source, self.directory, false, FILE_READ_ATTRIBUTES) {
                Err(NativeFailure::Changed) => (),
                _ => return Err(NativeFailure::PossiblyPublished),
            }
        }
        parent(&self.from).map_err(|_| NativeFailure::PossiblyPublished)?;
        Ok(())
    }
}

impl Task for StructuralTask {
    type Output = ();
    type JsValue = ();
    fn compute(&mut self) -> Result<()> {
        self.apply().map_err(native_error)
    }
    fn resolve(&mut self, _env: Env, output: ()) -> Result<()> {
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
    _mask: Option<u32>,
) -> AsyncTask<StructuralTask> {
    AsyncTask::new(StructuralTask {
        from: parent,
        source,
        expected,
        before,
        destination,
        directory,
        skill_entries: None,
        restore,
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
        from: parent,
        source: stage,
        expected,
        before: None,
        directory: true,
        skill_entries: Some(entries),
        restore: None,
        cancelled: Arc::clone(cancellation.as_ref()),
    }))
}

pub struct DirectoryTask {
    parent: StructuralParent,
    component: String,
    cancelled: Cancellation,
}

impl DirectoryTask {
    fn apply(&self) -> Checked<PublishedIdentity> {
        let held = parent(&self.parent)?;
        let policy = WindowsProfile::capture_parent(&held, None)?;
        parent(&self.parent)?;
        WindowsProfile::recheck_parent(&policy, &held, None)?;
        if self.cancelled.load(Ordering::Acquire) {
            return Err(NativeFailure::Cancelled);
        }
        let file = relative_file(
            &held,
            OsStr::new(&self.component),
            true,
            true,
            FILE_READ_ATTRIBUTES | READ_CONTROL_ACCESS,
        )?;
        parent(&self.parent).map_err(|_| NativeFailure::PossiblyPublished)?;
        if is_skill_stage(&self.component) {
            let path = Path::new(&self.parent.path).join(&self.component);
            WindowsProfile::verify_private_directory(&path, &file)
                .map_err(|_| NativeFailure::PossiblyPublished)?;
        }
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
    _mask: Option<u32>,
    cancellation: External<Cancellation>,
) -> AsyncTask<DirectoryTask> {
    AsyncTask::new(DirectoryTask {
        parent,
        component,
        cancelled: Arc::clone(cancellation.as_ref()),
    })
}
