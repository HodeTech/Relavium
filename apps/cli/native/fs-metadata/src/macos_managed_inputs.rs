//! Bounded observations of ordinary source and view trees beneath held APFS directories.
use std::ffi::{CStr, CString};
use std::fs::File;
use std::os::fd::{AsRawFd, IntoRawFd};
use std::os::unix::fs::FileExt;
use std::ptr::NonNull;
use std::time::Instant;

use napi::Result;

use super::{
    check_deadline, file_stat, filesystem, named_stat, open_at, private_metadata, refused, Binding,
    Filesystem,
};

const MAX_ENTRIES: usize = 8192;
const MAX_DEPTH: usize = 24;
const MAX_FILE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_TREE_BYTES: u64 = 64 * 1024 * 1024;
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
        proof.verify(source, view, volume, false, deadline)?;
        Ok(proof)
    }

    pub(super) fn verify(
        &self,
        source: &File,
        view: &File,
        volume: &Filesystem,
        source_only: bool,
        deadline: Instant,
    ) -> Result<()> {
        verify(source, self.source, &self.entries, true, volume, deadline)?;
        if let Some(git) = self.git {
            verify_git(source, git, volume)?;
        }
        if !source_only {
            verify(view, self.view, &self.entries, false, volume, deadline)?;
        }
        check_deadline(deadline)
    }
}
