//! Bounded observations of ordinary source and view trees beneath held APFS directories.
use std::collections::BTreeMap;
use std::ffi::{CStr, CString};
use std::fs::File;
use std::os::fd::{AsRawFd, FromRawFd, IntoRawFd};
use std::os::unix::fs::FileExt;
use std::ptr::NonNull;
use std::time::Instant;

use napi::Result;
use napi_derive::napi;

use super::{
    check_deadline, file_stat, filesystem, named_stat, open_at, private_metadata, refused, Binding,
    Filesystem,
};

const MAX_ENTRIES: usize = 8192;
const MAX_DEPTH: usize = 24;
const MAX_FILE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_TREE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_OUTPUT_FILES: usize = 64;
const OPEN_FLAGS: libc::c_int =
    libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK;

#[derive(Clone, Copy, PartialEq, Eq)]
struct Stamp {
    binding: Binding,
    links: libc::nlink_t,
    bytes: i64,
    modified: (i64, i64),
    changed: (i64, i64),
}

impl From<libc::stat> for Stamp {
    fn from(stat: libc::stat) -> Self {
        Self {
            binding: Binding::new(&stat),
            links: stat.st_nlink,
            bytes: stat.st_size,
            modified: (stat.st_mtime, stat.st_mtime_nsec),
            changed: (stat.st_ctime, stat.st_ctime_nsec),
        }
    }
}

impl Stamp {
    fn parent_receipt(self) -> String {
        let binding = self.binding;
        format!(
            "{}:{}:{}:{}:{}:{}:{}:{}",
            binding.device,
            binding.inode,
            binding.birth.0,
            binding.birth.1,
            binding.mode,
            binding.uid,
            binding.gid,
            binding.flags
        )
    }

    fn target_receipt(self) -> String {
        format!(
            "{}:{}:{}:{}:{}:{}:{}",
            self.parent_receipt(),
            self.links,
            self.bytes,
            self.modified.0,
            self.modified.1,
            self.changed.0,
            self.changed.1
        )
    }
}

pub(crate) fn writer_parent_receipt(file: &File) -> Result<String> {
    Ok(held(file)?.parent_receipt())
}

pub(crate) fn writer_target_receipt(file: &File) -> Result<String> {
    Ok(held(file)?.target_receipt())
}

#[napi(object)]
pub struct ManagedOutput {
    pub path: String,
    pub contents: String,
    pub parent: String,
    pub mode: u32,
    pub output: String,
    pub target: Option<String>,
}

fn named(parent: &File, name: &CStr) -> Result<Stamp> {
    named_stat(parent, name)?
        .map(Stamp::from)
        .ok_or_else(refused)
}

fn held(file: &File) -> Result<Stamp> {
    file_stat(file).map(Stamp::from)
}

pub(super) struct DirectoryStream(NonNull<libc::DIR>);

impl DirectoryStream {
    pub(super) fn open(directory: &File) -> Result<Self> {
        let scan = open_at(directory, c".", OPEN_FLAGS | libc::O_DIRECTORY)?;
        let cursor =
            NonNull::new(unsafe { libc::fdopendir(scan.as_raw_fd()) }).ok_or_else(refused)?;
        // fdopendir owns the descriptor after it succeeds and closes it through closedir.
        let _ = scan.into_raw_fd();
        Ok(Self(cursor))
    }

    pub(super) fn next(&mut self) -> Result<Option<CString>> {
        let entry = unsafe {
            *libc::__error() = 0;
            let entry = libc::readdir(self.0.as_ptr());
            if entry.is_null() {
                return if *libc::__error() == 0 {
                    Ok(None)
                } else {
                    Err(refused())
                };
            }
            entry
        };
        // Darwin returns variable-length records. Only the header fields and
        // indicated name bytes are valid, even though libc models a full array.
        let len = usize::from(unsafe { std::ptr::addr_of!((*entry).d_namlen).read_unaligned() });
        let record = usize::from(unsafe { std::ptr::addr_of!((*entry).d_reclen).read_unaligned() });
        if len == 0 || len > 255 || record < std::mem::offset_of!(libc::dirent, d_name) + len + 1 {
            return Err(refused());
        }
        let name = unsafe {
            let base = std::ptr::addr_of!((*entry).d_name).cast::<u8>();
            std::slice::from_raw_parts(base, len + 1)
        };
        std::str::from_utf8(&name[..len]).map_err(|_| refused())?;
        Ok(Some(
            CString::from_vec_with_nul(name.to_vec()).map_err(|_| refused())?,
        ))
    }
}

impl Drop for DirectoryStream {
    fn drop(&mut self) {
        unsafe { libc::closedir(self.0.as_ptr()) };
    }
}

pub(super) fn is_empty_directory(directory: &File) -> Result<bool> {
    let mut entries = DirectoryStream::open(directory)?;
    while let Some(name) = entries.next()? {
        if name.as_c_str() != c"." && name.as_c_str() != c".." {
            return Ok(false);
        }
    }
    Ok(true)
}

struct Budget<'a> {
    device: libc::dev_t,
    volume: &'a Filesystem,
    uid: libc::uid_t,
    deadline: Instant,
    max_depth: usize,
    source_entries: usize,
    view_entries: usize,
    bytes: u64,
    git: Option<Binding>,
}

impl Budget<'_> {
    fn list(&mut self, directory: &File, source: bool, root: bool) -> Result<Vec<CString>> {
        check_deadline(self.deadline)?;
        let total = if source {
            &mut self.source_entries
        } else {
            &mut self.view_entries
        };
        let mut scan = DirectoryStream::open(directory)?;
        let mut names = Vec::new();
        loop {
            check_deadline(self.deadline)?;
            let Some(name) = scan.next()? else { break };
            let bytes = name.as_bytes();
            if bytes == b"." || bytes == b".." {
                continue;
            }
            *total += 1;
            if *total > MAX_ENTRIES {
                return Err(refused());
            }
            if bytes.eq_ignore_ascii_case(b".git") {
                if !source || !root || bytes != b".git" {
                    return Err(refused());
                }
                let git = named(directory, &name)?.binding;
                if !git.is_directory() || git.device != self.device {
                    return Err(refused());
                }
                verify_git(directory, git, self.volume)?;
                self.git = Some(git);
                continue;
            }
            names.push(name);
        }
        names.sort_unstable();
        // A scan that repeats a name while the directory is changing is ambiguous.
        if names.windows(2).any(|pair| pair[0] == pair[1]) {
            return Err(refused());
        }
        Ok(names)
    }
}

fn verify_git(root: &File, expected: Binding, volume: &Filesystem) -> Result<()> {
    // The excluded Git directory is visited for identity only.
    let git = open_at(root, c".git", OPEN_FLAGS | libc::O_DIRECTORY)?;
    if held(&git)?.binding != expected
        || filesystem(&git)? != *volume
        || named(root, c".git")?.binding != expected
    {
        return Err(refused());
    }
    Ok(())
}

struct Entry {
    name: CString,
    source: Stamp,
    view: Stamp,
    children: Option<Vec<Entry>>,
}

fn stable(file: &File, parent: &File, name: &CStr, expected: Stamp) -> Result<()> {
    if held(file)? != expected || named(parent, name)? != expected {
        return Err(refused());
    }
    Ok(())
}

fn check_shape(source: Stamp, view: Stamp, budget: &Budget<'_>) -> Result<bool> {
    let from = source.binding;
    let to = view.binding;
    if from.device != budget.device
        || to.device != budget.device
        || from.inode == to.inode
        || from.uid != budget.uid
        || to.uid != budget.uid
        || from.gid != to.gid
        || from.mode != to.mode
        || from.mode & 0o7022 != 0
        || from.flags != 0
        || to.flags != 0
    {
        return Err(refused());
    }
    if from.is_directory() && to.is_directory() {
        return Ok(true);
    }
    if from.is_regular()
        && to.is_regular()
        && source.links == 1
        && view.links == 1
        && source.bytes == view.bytes
    {
        return Ok(false);
    }
    Err(refused())
}

fn compare_bytes(from: &File, to: &File, size: i64, budget: &mut Budget<'_>) -> Result<()> {
    let length = u64::try_from(size).map_err(|_| refused())?;
    if length > MAX_FILE_BYTES || length > MAX_TREE_BYTES - budget.bytes {
        return Err(refused());
    }
    let (mut left, mut right) = ([0; 16_384], [0; 16_384]);
    let mut offset = 0;
    while offset < length {
        check_deadline(budget.deadline)?;
        let count = (length - offset).min(left.len() as u64) as usize;
        from.read_exact_at(&mut left[..count], offset)
            .map_err(|_| refused())?;
        to.read_exact_at(&mut right[..count], offset)
            .map_err(|_| refused())?;
        if left[..count] != right[..count] {
            return Err(refused());
        }
        offset += count as u64;
    }
    budget.bytes += length;
    Ok(())
}

fn compare(
    source: &File,
    view: &File,
    depth: usize,
    budget: &mut Budget<'_>,
) -> Result<Vec<Entry>> {
    if depth > budget.max_depth {
        return Err(refused());
    }
    let before = [held(source)?, held(view)?];
    if filesystem(source)? != *budget.volume || filesystem(view)? != *budget.volume {
        return Err(refused());
    }
    let names = budget.list(source, true, depth == 0)?;
    if names != budget.list(view, false, depth == 0)? {
        return Err(refused());
    }
    let mut entries = Vec::with_capacity(names.len());
    for name in names {
        check_deadline(budget.deadline)?;
        let source_stamp = named(source, &name)?;
        let view_stamp = named(view, &name)?;
        let directory = check_shape(source_stamp, view_stamp, budget)?;
        let flags = OPEN_FLAGS | if directory { libc::O_DIRECTORY } else { 0 };
        let from = open_at(source, &name, flags)?;
        let to = open_at(view, &name, flags)?;
        if held(&from)? != source_stamp
            || held(&to)? != view_stamp
            || private_metadata(&from)? != private_metadata(&to)?
        {
            return Err(refused());
        }
        let children = if directory {
            Some(compare(&from, &to, depth + 1, budget)?)
        } else {
            compare_bytes(&from, &to, source_stamp.bytes, budget)?;
            None
        };
        stable(&from, source, &name, source_stamp)?;
        stable(&to, view, &name, view_stamp)?;
        entries.push(Entry {
            name,
            source: source_stamp,
            view: view_stamp,
            children,
        });
    }
    if [held(source)?, held(view)?] != before {
        return Err(refused());
    }
    Ok(entries)
}

fn verify(
    root: &File,
    stamp: Stamp,
    entries: &[Entry],
    source: bool,
    volume: &Filesystem,
    deadline: Instant,
) -> Result<()> {
    check_deadline(deadline)?;
    if held(root)? != stamp || filesystem(root)? != *volume {
        return Err(refused());
    }
    for entry in entries {
        check_deadline(deadline)?;
        let expected = if source { entry.source } else { entry.view };
        if named(root, &entry.name)? != expected {
            return Err(refused());
        }
        if let Some(children) = &entry.children {
            let directory = open_at(root, &entry.name, OPEN_FLAGS | libc::O_DIRECTORY)?;
            verify(&directory, expected, children, source, volume, deadline)?;
            stable(&directory, root, &entry.name, expected)?;
        }
    }
    if held(root)? != stamp {
        return Err(refused());
    }
    Ok(())
}

struct Outputs<'a> {
    budget: Budget<'a>,
    path: Vec<String>,
    files: Vec<ManagedOutput>,
}

impl Outputs<'_> {
    fn bytes(&mut self, file: &File, size: i64) -> Result<Vec<u8>> {
        let length = u64::try_from(size).map_err(|_| refused())?;
        if length > MAX_FILE_BYTES || length > MAX_TREE_BYTES - self.budget.bytes {
            return Err(refused());
        }
        self.budget.bytes += length;
        let mut bytes = vec![0; length as usize];
        for (index, chunk) in bytes.chunks_mut(16_384).enumerate() {
            check_deadline(self.budget.deadline)?;
            file.read_exact_at(chunk, (index * 16_384) as u64)
                .map_err(|_| refused())?;
        }
        Ok(bytes)
    }

    fn scan(
        &mut self,
        source: &File,
        view: &File,
        source_stamp: Stamp,
        original_view: Stamp,
        entries: &[Entry],
    ) -> Result<()> {
        let view_stamp = held(view)?;
        if view_stamp.binding != original_view.binding
            || filesystem(view)? != *self.budget.volume
            || held(source)? != source_stamp
        {
            return Err(refused());
        }
        private_metadata(view)?;
        let names = self.budget.list(view, false, false)?;
        let mut original = entries.iter().peekable();
        for name in names {
            check_deadline(self.budget.deadline)?;
            let entry = match original.peek() {
                Some(entry) if entry.name < name => return Err(refused()),
                Some(entry) if entry.name == name => original.next(),
                _ => None,
            };
            let now = named(view, &name)?;
            if entry.is_some_and(|previous| previous.view == now && previous.children.is_none()) {
                continue;
            }
            self.path
                .push(name.to_str().map_err(|_| refused())?.to_owned());
            if let Some(previous) = entry.filter(|entry| entry.children.is_some()) {
                let from = open_at(source, &name, OPEN_FLAGS | libc::O_DIRECTORY)?;
                let to = open_at(view, &name, OPEN_FLAGS | libc::O_DIRECTORY)?;
                self.scan(
                    &from,
                    &to,
                    previous.source,
                    previous.view,
                    previous.children.as_deref().ok_or_else(refused)?,
                )?;
                stable(&from, source, &name, previous.source)?;
                stable(&to, view, &name, now)?;
            } else {
                self.file(source, view, &name, source_stamp, now, entry)?;
            }
            self.path.pop();
        }
        if original.next().is_some() || held(view)? != view_stamp || held(source)? != source_stamp {
            return Err(refused());
        }
        Ok(())
    }

    fn file(
        &mut self,
        source: &File,
        view: &File,
        name: &CString,
        parent: Stamp,
        now: Stamp,
        previous: Option<&Entry>,
    ) -> Result<()> {
        if previous.is_none() && named_stat(source, name)?.is_some() {
            return Err(refused());
        }
        let binding = now.binding;
        if !binding.is_regular()
            || binding.device != self.budget.device
            || binding.uid != self.budget.uid
            || binding.gid != held(view)?.binding.gid
            || binding.mode & 0o7022 != 0
            || binding.flags != 0
            || now.links != 1
            || previous.is_some_and(|entry| entry.view.binding != binding)
        {
            return Err(refused());
        }
        let file = open_at(view, name, OPEN_FLAGS)?;
        if held(&file)? != now {
            return Err(refused());
        }
        private_metadata(&file)?;
        let bytes = self.bytes(&file, now.bytes)?;
        stable(&file, view, name, now)?;
        if let Some(entry) = previous {
            let original = open_at(source, name, OPEN_FLAGS)?;
            if held(&original)? != entry.source {
                return Err(refused());
            }
            let unchanged = bytes == self.bytes(&original, entry.source.bytes)?;
            stable(&original, source, name, entry.source)?;
            if unchanged {
                return Ok(());
            }
        }
        let path = self.path.join("/");
        if path.len() > super::MAX_PATH
            || self.files.len() == MAX_OUTPUT_FILES
            || bytes.contains(&0)
        {
            return Err(refused());
        }
        self.files.push(ManagedOutput {
            path,
            contents: String::from_utf8(bytes).map_err(|_| refused())?,
            parent: parent.parent_receipt(),
            mode: u32::from(binding.mode & 0o777),
            output: now.target_receipt(),
            target: previous.map(|entry| entry.source.target_receipt()),
        });
        Ok(())
    }
}

// A Git name list is a selection only. The source and the private destination
// are opened independently beneath the admitted descriptors.
#[derive(Default)]
struct Selection {
    children: BTreeMap<CString, Selection>,
    file: bool,
}

impl Selection {
    fn parse(paths: &[String]) -> Result<Self> {
        let mut tree = Self::default();
        let mut count = 0;
        if paths.is_empty() || paths.len() > MAX_ENTRIES {
            return Err(refused());
        }
        for path in paths {
            let names = super::path_parts(path, false)?;
            if names.len() > MAX_DEPTH {
                return Err(refused());
            }
            let mut level = &mut tree;
            for (index, name) in names.iter().enumerate() {
                if level.file || name.as_bytes().eq_ignore_ascii_case(b".git") {
                    return Err(refused());
                }
                let exists = level.children.contains_key(name);
                if (index + 1 == names.len() && exists) || count >= MAX_ENTRIES {
                    return Err(refused());
                }
                count += usize::from(!exists);
                level = level.children.entry(name.clone()).or_default();
                level.file = index + 1 == names.len();
            }
        }
        Ok(tree)
    }
}

// Only ordinary source files may carry quarantine into a live-project view.
fn has_live_quarantine(file: &File) -> Result<bool> {
    let mut names = [0_u8; 64];
    let count = unsafe {
        libc::flistxattr(
            file.as_raw_fd(),
            names.as_mut_ptr().cast(),
            names.len(),
            libc::XATTR_SHOWCOMPRESSION,
        )
    };
    let names = names
        .get(..usize::try_from(count).map_err(|_| refused())?)
        .ok_or_else(refused)?;
    let mut quarantine = false;
    let mut provenance = false;
    for name in names.split_inclusive(|&byte| byte == 0) {
        match name {
            b"com.apple.provenance\0" if !provenance => provenance = true,
            b"com.apple.quarantine\0" if !quarantine => quarantine = true,
            _ => return Err(refused()),
        }
    }
    if quarantine && !matches!(crate::macos::capture_acl(file.as_raw_fd()), Ok(None)) {
        return Err(refused());
    }
    Ok(quarantine)
}

struct LiveCopy<'a> {
    source_volume: &'a Filesystem,
    view_volume: &'a Filesystem,
    uid: libc::uid_t,
    max_depth: usize,
    bytes: u64,
    deadline: Instant,
}

impl LiveCopy<'_> {
    fn bytes(&mut self, from: &File, to: &File, size: i64) -> Result<()> {
        let size = u64::try_from(size).map_err(|_| refused())?;
        if size > 32 * 1024 * 1024 || size > 128 * 1024 * 1024 - self.bytes {
            return Err(refused());
        }
        let mut block = [0; 65_536];
        let mut offset = 0;
        while offset < size {
            check_deadline(self.deadline)?;
            let count = (size - offset).min(block.len() as u64) as usize;
            from.read_exact_at(&mut block[..count], offset)
                .map_err(|_| refused())?;
            to.write_all_at(&block[..count], offset)
                .map_err(|_| refused())?;
            offset += count as u64;
        }
        self.bytes += size;
        Ok(())
    }

    fn tree(
        &mut self,
        source: &File,
        view: &File,
        selection: &Selection,
        depth: usize,
    ) -> Result<Vec<Entry>> {
        if depth > self.max_depth
            || filesystem(source)? != *self.source_volume
            || filesystem(view)? != *self.view_volume
            || !is_empty_directory(view)?
        {
            return Err(refused());
        }
        let before = held(source)?;
        let mut entries = Vec::with_capacity(selection.children.len());
        let mut seen = 0;
        let mut directory = DirectoryStream::open(source)?;
        let mut exact = std::collections::BTreeSet::new();
        while let Some(name) = directory.next()? {
            check_deadline(self.deadline)?;
            seen += 1;
            if seen > MAX_ENTRIES + 2 {
                return Err(refused());
            }
            if selection.children.contains_key(&name) {
                exact.insert(name);
            }
        }
        drop(directory);
        if exact.len() != selection.children.len() {
            return Err(refused());
        }
        for (name, node) in &selection.children {
            check_deadline(self.deadline)?;
            let source_stamp = named(source, name)?;
            let from = source_stamp.binding;
            let directory = !node.file;
            if from.uid != self.uid
                || from.device != before.binding.device
                || from.mode & 0o7022 != 0
                || from.flags != 0
                || (if directory {
                    !from.is_directory()
                } else {
                    !from.is_regular() || source_stamp.links != 1
                })
            {
                return Err(refused());
            }
            let flags = OPEN_FLAGS | if directory { libc::O_DIRECTORY } else { 0 };
            let input = open_at(source, name, flags)?;
            if held(&input)? != source_stamp {
                return Err(refused());
            }
            let quarantined = !directory && has_live_quarantine(&input)?;
            if !quarantined {
                private_metadata(&input)?;
            }
            let output = if directory {
                if unsafe { libc::mkdirat(view.as_raw_fd(), name.as_ptr(), 0o700) } != 0 {
                    return Err(refused());
                }
                open_at(view, name, flags)?
            } else {
                let fd = unsafe {
                    libc::openat(
                        view.as_raw_fd(),
                        name.as_ptr(),
                        libc::O_WRONLY
                            | libc::O_CREAT
                            | libc::O_EXCL
                            | libc::O_CLOEXEC
                            | libc::O_NOFOLLOW,
                        0o600,
                    )
                };
                if fd < 0 {
                    return Err(refused());
                }
                unsafe { File::from_raw_fd(fd) }
            };
            let children = if directory {
                Some(self.tree(&input, &output, node, depth + 1)?)
            } else {
                self.bytes(&input, &output, source_stamp.bytes)?;
                if quarantined {
                    crate::macos::copy_metadata_with_quarantine(
                        input.as_raw_fd(),
                        output.as_raw_fd(),
                    )
                    .map_err(|_| refused())?;
                }
                None
            };
            if unsafe { libc::fchmod(output.as_raw_fd(), from.mode & 0o777) } != 0 {
                return Err(refused());
            }
            stable(&input, source, name, source_stamp)?;
            let view_stamp = held(&output)?;
            stable(&output, view, name, view_stamp)?;
            entries.push(Entry {
                name: name.clone(),
                source: source_stamp,
                view: view_stamp,
                children,
            });
        }
        if held(source)? != before {
            return Err(refused());
        }
        Ok(entries)
    }
}

pub(super) struct Receipt {
    source: Stamp,
    view: Stamp,
    entries: Vec<Entry>,
    git: Option<Binding>,
}

impl Receipt {
    pub(super) fn capture(
        source: &File,
        view: &File,
        volume: &Filesystem,
        remaining_descriptors: usize,
        deadline: Instant,
    ) -> Result<Self> {
        // Each recursion holds two child descriptors. Enumeration or a leaf
        // comparison also needs at most two descriptors at the current depth.
        let max_depth = remaining_descriptors.checked_sub(2).ok_or_else(refused)? / 2;
        let mut budget = Budget {
            device: held(source)?.binding.device,
            volume,
            uid: unsafe { libc::geteuid() },
            deadline,
            max_depth: MAX_DEPTH.min(max_depth),
            source_entries: 0,
            view_entries: 0,
            bytes: 0,
            git: None,
        };
        let proof = Self {
            source: held(source)?,
            view: held(view)?,
            entries: compare(source, view, 0, &mut budget)?,
            git: budget.git,
        };
        proof.verify(source, view, volume, volume, false, deadline)?;
        Ok(proof)
    }

    pub(super) fn capture_live(
        source: &File,
        view: &File,
        source_volume: &Filesystem,
        view_volume: &Filesystem,
        paths: &[String],
        remaining_descriptors: usize,
        deadline: Instant,
    ) -> Result<Self> {
        let max_depth = remaining_descriptors.checked_sub(2).ok_or_else(refused)? / 2;
        let tree = Selection::parse(paths)?;
        let before = held(source)?;
        let git = named(source, c".git")?.binding;
        verify_git(source, git, source_volume)?;
        let entries = LiveCopy {
            source_volume,
            view_volume,
            uid: unsafe { libc::geteuid() },
            max_depth: max_depth.min(MAX_DEPTH),
            bytes: 0,
            deadline,
        }
        .tree(source, view, &tree, 0)?;
        let receipt = Self {
            source: before,
            view: held(view)?,
            entries,
            git: Some(git),
        };
        receipt.verify(source, view, source_volume, view_volume, false, deadline)?;
        Ok(receipt)
    }

    pub(super) fn verify(
        &self,
        source: &File,
        view: &File,
        source_volume: &Filesystem,
        view_volume: &Filesystem,
        source_only: bool,
        deadline: Instant,
    ) -> Result<()> {
        verify(
            source,
            self.source,
            &self.entries,
            true,
            source_volume,
            deadline,
        )?;
        if let Some(git) = self.git {
            verify_git(source, git, source_volume)?;
        }
        if !source_only {
            verify(view, self.view, &self.entries, false, view_volume, deadline)?;
        }
        check_deadline(deadline)
    }

    pub(super) fn outputs(
        &self,
        source: &File,
        view: &File,
        source_volume: &Filesystem,
        view_volume: &Filesystem,
        deadline: Instant,
    ) -> Result<Vec<ManagedOutput>> {
        self.verify(source, view, source_volume, view_volume, true, deadline)?;
        let mut outputs = Outputs {
            budget: Budget {
                device: self.view.binding.device,
                volume: view_volume,
                uid: self.view.binding.uid,
                deadline,
                max_depth: MAX_DEPTH,
                source_entries: 0,
                view_entries: 0,
                bytes: 0,
                git: None,
            },
            path: Vec::new(),
            files: Vec::new(),
        };
        outputs.scan(source, view, self.source, self.view, &self.entries)?;
        self.verify(source, view, source_volume, view_volume, true, deadline)?;
        Ok(outputs.files)
    }
}
