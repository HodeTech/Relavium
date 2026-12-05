//! One pinned local Git checkout, materialized and published beneath a held APFS root.
use std::ffi::CStr;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};

use super::checkout_process::{self, GitRun};
use super::inputs::DirectoryStream;
use super::*;

const MAX_OBJECT_FILES: usize = 65_536;
const MAX_SOURCE_OBJECT_BYTES: u64 = 128 * 1024 * 1024;
const SOURCE_OBJECTS: &CStr = c"relavium-source-objects";
const MAX_SELECTED_OBJECTS: usize = 16_384;
const MAX_CHECKOUT_ENTRIES: usize = 16_384;
const MAX_CHECKOUT_BYTES: u64 = 128 * 1024 * 1024;
const MAX_PACK_BYTES: usize = 64 * 1024 * 1024;
const FILE_FLAGS: libc::c_int =
    libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK;

#[napi(object)]
pub struct CheckoutRequest {
    pub private_volume_only: Option<bool>,
    pub source: String,
    pub source_identity: Option<String>,
    pub revision: String,
    pub image_size_mib: Option<u32>,
    pub operation: String,
    pub git: String,
    pub git_identity: String,
}

fn check_capacity(volume: &File, approved_mib: u32) -> Result<()> {
    if !(128..=2048).contains(&approved_mib) {
        return Err(refused());
    }
    let mut information = MaybeUninit::<libc::statfs>::uninit();
    if unsafe { libc::fstatfs(volume.as_raw_fd(), information.as_mut_ptr()) } != 0 {
        return Err(refused());
    }
    let information = unsafe { information.assume_init() };
    let capacity = information
        .f_blocks
        .checked_mul(u64::from(information.f_bsize))
        .ok_or_else(refused)?;
    if capacity == 0 || capacity > u64::from(approved_mib) * 1024 * 1024 {
        return Err(refused());
    }
    Ok(())
}

#[napi(object)]
pub struct CheckoutPreparation {
    pub identity: String,
    pub digest: String,
}

// CommonCrypto's public CC_SHA256_CTX layout from CommonDigest.h.
#[repr(C)]
struct Sha256 {
    count: [u32; 2],
    hash: [u32; 8],
    block: [u32; 16],
}

extern "C" {
    fn CC_SHA256_Init(context: *mut Sha256) -> libc::c_int;
    fn CC_SHA256_Update(context: *mut Sha256, data: *const libc::c_void, size: u32) -> libc::c_int;
    fn CC_SHA256_Final(output: *mut u8, context: *mut Sha256) -> libc::c_int;
}

impl Sha256 {
    fn new() -> Result<Self> {
        let mut context = MaybeUninit::uninit();
        if unsafe { CC_SHA256_Init(context.as_mut_ptr()) } != 1 {
            return Err(refused());
        }
        Ok(unsafe { context.assume_init() })
    }

    fn update(&mut self, bytes: &[u8]) -> Result<()> {
        let size = u32::try_from(bytes.len()).map_err(|_| refused())?;
        if unsafe { CC_SHA256_Update(self, bytes.as_ptr().cast(), size) } != 1 {
            return Err(refused());
        }
        Ok(())
    }

    fn finish(mut self) -> Result<String> {
        let mut bytes = [0u8; 32];
        if unsafe { CC_SHA256_Final(bytes.as_mut_ptr(), &mut self) } != 1 {
            return Err(refused());
        }
        Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
    }
}

struct Anchor {
    graph: Graph,
    index: usize,
}

impl Anchor {
    fn open(path: &str, deadline: Instant) -> Result<Self> {
        let names = path_parts(path, true)?;
        let mut graph = Graph::new()?;
        let index = graph.open_path(0, &names, deadline)?;
        if super::teardown::descriptor_path(&graph.dirs[index].file)? != path.as_bytes() {
            return Err(refused());
        }
        Ok(Self { graph, index })
    }

    fn directory(&self) -> &Directory {
        &self.graph.dirs[self.index]
    }
}

fn ordinary(
    file: &File,
    volume: &Filesystem,
    owner: libc::uid_t,
    directory: bool,
) -> Result<libc::stat> {
    let stat = file_stat(file)?;
    let binding = Binding::new(&stat);
    if binding.uid != owner
        || binding.mode & 0o7022 != 0
        || (if directory {
            !binding.is_directory()
        } else {
            !binding.is_regular() || stat.st_nlink != 1
        })
        || filesystem(file)? != *volume
    {
        return Err(refused());
    }
    Ok(stat)
}

fn hexadecimal(bytes: &[u8], count: usize) -> bool {
    bytes.len() == count && bytes.iter().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn checked_name(name: &CStr) -> bool {
    !matches!(name.to_bytes(), b"." | b"..")
}

pub(super) struct Stage {
    name: CString,
    directory: File,
    binding: Binding,
    volume: Filesystem,
}

impl Stage {
    pub(super) fn identity(&self) -> String {
        let (seconds, nanos) = self.binding.birth;
        let timestamp = i128::from(seconds) * 1_000_000_000 + i128::from(nanos);
        format!("{}:{timestamp}", self.binding.inode)
    }

    fn verify(&self, root: &File) -> Result<()> {
        if Binding::new(&file_stat(&self.directory)?) != self.binding
            || filesystem(&self.directory)? != self.volume
            || entry(root, &self.name)? != Some(self.binding)
        {
            return Err(refused());
        }
        Ok(())
    }

    pub(super) fn publish(&self, root: &File) -> Result<()> {
        self.verify(root)?;
        let fd = root.as_raw_fd();
        if unsafe {
            libc::renameatx_np(
                fd,
                self.name.as_ptr(),
                fd,
                c"checkout".as_ptr(),
                libc::RENAME_EXCL,
            )
        } != 0
        {
            return Err(refused());
        }
        root.sync_all().map_err(|_| refused())?;
        if named_stat(root, c"checkout")?.map(|info| Binding::new(&info)) != Some(self.binding) {
            return Err(refused());
        }
        Ok(())
    }
}

fn stage_name(operation: &str) -> Result<CString> {
    if !hexadecimal(operation.as_bytes(), 32) {
        return Err(refused());
    }
    CString::new(format!(".relavium-provision-{operation}")).map_err(|_| refused())
}

fn version(stat: &libc::stat) -> (Binding, i64, i64, i64, i64, i64, libc::nlink_t) {
    (
        Binding::new(stat),
        stat.st_size,
        stat.st_ctime,
        stat.st_ctime_nsec,
        stat.st_mtime,
        stat.st_mtime_nsec,
        stat.st_nlink,
    )
}

fn check_work(deadline: Instant, cancelled: &AtomicBool) -> Result<()> {
    check_deadline(deadline)?;
    if cancelled.load(Ordering::Acquire) {
        return Err(refused());
    }
    Ok(())
}

fn make_directory(parent: &File, name: &CStr) -> Result<File> {
    if unsafe { libc::mkdirat(parent.as_raw_fd(), name.as_ptr(), 0o700) } != 0 {
        return Err(refused());
    }
    open_at(parent, name, DIR_FLAGS)
}

fn remove(parent: &File, name: &CStr, flags: libc::c_int) -> Result<()> {
    if unsafe { libc::unlinkat(parent.as_raw_fd(), name.as_ptr(), flags) } != 0 {
        return Err(refused());
    }
    Ok(())
}

struct ObjectSnapshot {
    directory: File,
    copied: Vec<(CString, Vec<CString>)>,
}

impl ObjectSnapshot {
    fn verify(&self, parent: &File) -> Result<()> {
        let held = Binding::new(&file_stat(&self.directory)?);
        if named_stat(parent, SOURCE_OBJECTS)?.map(|stat| Binding::new(&stat)) != Some(held) {
            return Err(refused());
        }
        Ok(())
    }

    fn remove(self, parent: &File) -> Result<()> {
        for (name, files) in self.copied {
            let child = open_at(&self.directory, &name, DIR_FLAGS)?;
            for file in files {
                remove(&child, &file, 0)?;
            }
            remove(&self.directory, &name, libc::AT_REMOVEDIR)?;
        }
        remove(parent, SOURCE_OBJECTS, libc::AT_REMOVEDIR)
    }
}

struct GitRepository {
    metadata: File,
    binding: Binding,
    config: File,
    config_stat: libc::stat,
}

impl GitRepository {
    fn open(root: &File, owner: libc::uid_t) -> Result<Self> {
        let volume = filesystem(root)?;
        let metadata = open_at(root, c".git", DIR_FLAGS)?;
        let binding = Binding::new(&ordinary(&metadata, &volume, owner, true)?);
        let config = open_at(&metadata, c"config", FILE_FLAGS)?;
        let config_stat = ordinary(&config, &volume, owner, false)?;
        Ok(Self {
            metadata,
            binding,
            config,
            config_stat,
        })
    }

    fn verify(&self, root: &File) -> Result<()> {
        if named_stat(root, c".git")?.map(|stat| Binding::new(&stat)) != Some(self.binding)
            || Binding::new(&file_stat(&self.metadata)?) != self.binding
            || named_stat(&self.metadata, c"config")?.map(|stat| version(&stat))
                != Some(version(&self.config_stat))
            || version(&file_stat(&self.config)?) != version(&self.config_stat)
        {
            return Err(refused());
        }
        Ok(())
    }
}

fn copy_objects(
    source: &File,
    destination: &File,
    volume: &Filesystem,
    owner: libc::uid_t,
    hash_length: usize,
    deadline: Instant,
    cancelled: &AtomicBool,
) -> Result<ObjectSnapshot> {
    let mut snapshot = ObjectSnapshot {
        directory: make_directory(destination, SOURCE_OBJECTS)?,
        copied: Vec::new(),
    };
    let mut count = 0;
    let mut remaining = MAX_SOURCE_OBJECT_BYTES;
    let before = file_stat(source)?;
    let mut roots = DirectoryStream::open(source)?;
    while let Some(name) = roots.next()? {
        if !checked_name(&name) {
            continue;
        }
        check_work(deadline, cancelled)?;
        count += 1;
        let label = name.to_bytes();
        if count > MAX_OBJECT_FILES
            || !(hexadecimal(label, 2) || matches!(label, b"pack" | b"info"))
        {
            return Err(refused());
        }
        let child = open_at(source, &name, DIR_FLAGS)?;
        let stamp = ordinary(&child, volume, owner, true)?;
        if crate::macos::capture_acl(child.as_raw_fd())
            .map_err(|_| refused())?
            .is_some()
        {
            return Err(refused());
        }
        let output = if label == b"info" {
            None
        } else {
            Some(make_directory(&snapshot.directory, &name)?)
        };
        let mut copied = Vec::new();
        let mut files = DirectoryStream::open(&child)?;
        while let Some(file) = files.next()? {
            if !checked_name(&file) {
                continue;
            }
            check_work(deadline, cancelled)?;
            count += 1;
            let leaf = file.to_bytes();
            let include = match label {
                b"info" if matches!(leaf, b"packs" | b"commit-graph") => false,
                b"pack" => {
                    let (index, extension) = leaf
                        .strip_prefix(b"pack-")
                        .and_then(|base| base.split_at_checked(hash_length))
                        .ok_or_else(refused)?;
                    if !hexadecimal(index, hash_length) {
                        return Err(refused());
                    }
                    match extension {
                        b".pack" | b".idx" => true,
                        b".rev" | b".bitmap" => false,
                        _ => return Err(refused()),
                    }
                }
                dir if dir != b"info" && hexadecimal(leaf, hash_length - 2) => true,
                _ => return Err(refused()),
            };
            if count > MAX_OBJECT_FILES {
                return Err(refused());
            }
            if include {
                let target = output.as_ref().ok_or_else(refused)?;
                let before = named_stat(&child, &file)?.ok_or_else(refused)?;
                if !Binding::new(&before).is_regular() {
                    return Err(refused());
                }
                let handle = open_at(&child, &file, FILE_FLAGS)?;
                let current = ordinary(&handle, volume, owner, false)?;
                if version(&before) != version(&current) {
                    return Err(refused());
                }
                let size = u64::try_from(current.st_size).map_err(|_| refused())?;
                remaining = remaining.checked_sub(size).ok_or_else(refused)?;
                let fd = unsafe {
                    libc::openat(
                        target.as_raw_fd(),
                        file.as_ptr(),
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
                let mut output = unsafe { File::from_raw_fd(fd) };
                read_file(&handle, size, deadline, cancelled, |bytes| {
                    output.write_all(bytes).map_err(|_| refused())
                })?;
                if version(&file_stat(&handle)?) != version(&current)
                    || version(&named_stat(&child, &file)?.ok_or_else(refused)?)
                        != version(&current)
                {
                    return Err(refused());
                }
                copied.push(file);
            }
        }
        if version(&file_stat(&child)?) != version(&stamp)
            || version(&named_stat(source, &name)?.ok_or_else(refused)?) != version(&stamp)
        {
            return Err(refused());
        }
        if output.is_some() {
            snapshot.copied.push((name, copied));
        }
    }
    if version(&file_stat(source)?) != version(&before) {
        return Err(refused());
    }
    Ok(snapshot)
}

fn read_file(
    file: &File,
    size: u64,
    deadline: Instant,
    cancelled: &AtomicBool,
    mut write: impl FnMut(&[u8]) -> Result<()>,
) -> Result<()> {
    let mut block = [0u8; 32 * 1024];
    let mut reader = file.take(size);
    while reader.limit() != 0 {
        check_work(deadline, cancelled)?;
        let length = reader.read(&mut block).map_err(|_| refused())?;
        if length == 0 {
            return Err(refused());
        }
        write(&block[..length])?;
    }
    Ok(())
}

struct CheckoutScan<'a> {
    volume: &'a Filesystem,
    owner: libc::uid_t,
    deadline: Instant,
    cancelled: &'a AtomicBool,
    flush: bool,
    entries: usize,
    bytes: u64,
    digest: Sha256,
}

impl CheckoutScan<'_> {
    fn node(&mut self, file: &File, name: &[u8], stat: &libc::stat, depth: usize) -> Result<()> {
        check_work(self.deadline, self.cancelled)?;
        let is_dir = Binding::new(stat).is_directory();
        let provenance = private_metadata(file)?.unwrap_or_default();
        self.digest.update(if is_dir { b"D" } else { b"F" })?;
        self.digest.update(&(name.len() as u32).to_be_bytes())?;
        self.digest.update(name)?;
        self.digest.update(&stat.st_mode.to_be_bytes())?;
        self.digest.update(&stat.st_uid.to_be_bytes())?;
        self.digest.update(&stat.st_gid.to_be_bytes())?;
        self.digest.update(&stat.st_flags.to_be_bytes())?;
        self.digest
            .update(&(provenance.len() as u32).to_be_bytes())?;
        self.digest.update(&provenance)?;
        if is_dir {
            self.children(file, depth)?;
            self.digest.update(b"E")?;
        } else {
            let size = u64::try_from(stat.st_size).map_err(|_| refused())?;
            self.bytes = self.bytes.checked_add(size).ok_or_else(refused)?;
            if self.bytes > MAX_CHECKOUT_BYTES {
                return Err(refused());
            }
            self.digest.update(&size.to_be_bytes())?;
            read_file(file, size, self.deadline, self.cancelled, |bytes| {
                self.digest.update(bytes)
            })?;
        }
        if self.flush {
            file.sync_all().map_err(|_| refused())?;
        }
        if version(&file_stat(file)?) != version(stat) {
            return Err(refused());
        }
        Ok(())
    }

    fn children(&mut self, directory: &File, depth: usize) -> Result<()> {
        if depth > 24 {
            return Err(refused());
        }
        let mut children = DirectoryStream::open(directory)?;
        let mut names = Vec::new();
        while let Some(name) = children.next()? {
            if checked_name(&name) {
                check_work(self.deadline, self.cancelled)?;
                self.entries += 1;
                if self.entries > MAX_CHECKOUT_ENTRIES {
                    return Err(refused());
                }
                names.push(name);
            }
        }
        names.sort_unstable();
        for name in names {
            let entry = named_stat(directory, &name)?.ok_or_else(refused)?;
            let kind = Binding::new(&entry);
            let flags = if kind.is_directory() {
                DIR_FLAGS
            } else if kind.is_regular() {
                FILE_FLAGS
            } else {
                return Err(refused());
            };
            let item = open_at(directory, &name, flags)?;
            let held = ordinary(&item, self.volume, self.owner, kind.is_directory())?;
            if version(&held) != version(&entry) {
                return Err(refused());
            }
            self.node(&item, name.to_bytes(), &held, depth + 1)?;
            if version(&named_stat(directory, &name)?.ok_or_else(refused)?) != version(&held) {
                return Err(refused());
            }
        }
        Ok(())
    }
}

impl Stage {
    fn inspect(&self, deadline: Instant, cancelled: &AtomicBool, flush: bool) -> Result<String> {
        let owner = unsafe { libc::geteuid() };
        let stat = ordinary(&self.directory, &self.volume, owner, true)?;
        if Binding::new(&stat) != self.binding || stat.st_mode & 0o077 != 0 {
            return Err(refused());
        }
        let mut scan = CheckoutScan {
            volume: &self.volume,
            owner,
            deadline,
            cancelled,
            flush,
            entries: 0,
            bytes: 0,
            digest: Sha256::new()?,
        };
        scan.digest.update(b"relavium managed checkout v1\0")?;
        scan.node(&self.directory, b"", &stat, 0)?;
        scan.digest.finish()
    }

    pub(super) fn commit(
        &self,
        root: &File,
        expected: &CheckoutPreparation,
        deadline: Instant,
        cancelled: &AtomicBool,
    ) -> Result<()> {
        self.verify(root)?;
        if self.identity() != expected.identity
            || self.inspect(deadline, cancelled, false)? != expected.digest
        {
            return Err(refused());
        }
        check_work(deadline, cancelled)?;
        self.publish(root)?;
        // After promotion the caller's cancellation does not erase the effect.
        if self.inspect(deadline, &AtomicBool::new(false), false)? != expected.digest {
            return Err(refused());
        }
        let published = named_stat(root, c"checkout")?.ok_or_else(refused)?;
        if Binding::new(&published) != self.binding {
            return Err(refused());
        }
        Ok(())
    }
}

pub(super) fn recover(
    root: &File,
    operation: &str,
    expected: &CheckoutPreparation,
    deadline: Instant,
    cancelled: &AtomicBool,
) -> Result<()> {
    let staged = stage_name(operation)?;
    let (name, published) = match (entry(root, &staged)?, named_stat(root, c"checkout")?) {
        (Some(_), None) => (staged, false),
        (None, Some(_)) => (c"checkout".to_owned(), true),
        _ => return Err(refused()),
    };
    let directory = open_at(root, &name, DIR_FLAGS)?;
    let stage = Stage {
        name,
        binding: Binding::new(&file_stat(&directory)?),
        directory,
        volume: filesystem(root)?,
    };
    if !published {
        return stage.commit(root, expected, deadline, cancelled);
    }
    stage.verify(root)?;
    if stage.identity() != expected.identity
        || stage.inspect(deadline, cancelled, true)? != expected.digest
    {
        return Err(refused());
    }
    root.sync_all().map_err(|_| refused())?;
    stage.verify(root)
}

pub(super) fn prepare(
    root: &File,
    request: &CheckoutRequest,
    verify_mount: impl Fn() -> Result<()>,
    deadline: Instant,
    cancelled: &AtomicBool,
    group: &mut Option<checkout_process::Group>,
) -> Result<(Stage, CheckoutPreparation)> {
    let rev = request.revision.as_bytes();
    if !(hexadecimal(rev, 40) || hexadecimal(rev, 64))
        || !hexadecimal(request.operation.as_bytes(), 32)
    {
        return Err(refused());
    }
    check_work(deadline, cancelled)?;
    verify_mount()?;
    if let Some(approved_mib) = request.image_size_mib {
        check_capacity(root, approved_mib)?;
    }
    let volume = filesystem(root)?;
    let owner = unsafe { libc::geteuid() };
    let source = Anchor::open(&request.source, deadline)?;
    let source_root = source.directory();
    if source_root.filesystem == volume || source_root.binding.uid != owner {
        return Err(refused());
    }
    if let Some(expected) = &request.source_identity {
        if !matches_identity(source_root.binding, expected) {
            return Err(refused());
        }
    }
    let make_stage = || -> Result<Stage> {
        let name = stage_name(&request.operation)?;
        if named_stat(root, c"checkout")?.is_some()
            || unsafe { libc::mkdirat(root.as_raw_fd(), name.as_ptr(), 0o700) } != 0
        {
            return Err(refused());
        }
        let directory = open_at(root, &name, DIR_FLAGS)?;
        let binding = Binding::new(&ordinary(&directory, &volume, owner, true)?);
        Ok(Stage {
            name,
            directory,
            binding,
            volume: volume.clone(),
        })
    };
    if request.private_volume_only == Some(true) {
        source.graph.recheck(deadline)?;
        let stage = make_stage()?;
        let proof = CheckoutPreparation {
            identity: stage.identity(),
            digest: stage.inspect(deadline, cancelled, true)?,
        };
        verify_mount()?;
        return Ok((stage, proof));
    }
    let metadata = open_at(&source_root.file, c".git", DIR_FLAGS)?;
    ordinary(&metadata, &source_root.filesystem, owner, true)?;
    let objects = open_at(&metadata, c"objects", DIR_FLAGS)?;
    ordinary(&objects, &source_root.filesystem, owner, true)?;
    let metadata_id = Binding::new(&file_stat(&metadata)?);
    let object_id = Binding::new(&file_stat(&objects)?);
    let verify_source = || -> Result<()> {
        source.graph.recheck(deadline)?;
        if named_stat(&source_root.file, c".git")?.map(|s| Binding::new(&s)) != Some(metadata_id)
            || named_stat(&metadata, c"objects")?.map(|s| Binding::new(&s)) != Some(object_id)
        {
            return Err(refused());
        }
        Ok(())
    };
    verify_source()?;
    let git_name = CString::new(request.git.as_bytes()).map_err(|_| refused())?;
    let git_path = path_parts(&request.git, true)?;
    let (git_leaf, git_parts) = git_path.split_last().ok_or_else(refused)?;
    if git_leaf.as_c_str() != c"git" {
        return Err(refused());
    }
    let mut git_route = Graph::new()?;
    let git_parent = git_route.open_path(0, git_parts, deadline)?;
    let git_dir = &git_route.dirs[git_parent];
    let git = open_at(&git_dir.file, git_leaf, FILE_FLAGS)?;
    let git_entry = ordinary(&git, &git_dir.filesystem, owner, false)?;
    if git_identity(&git_entry) != request.git_identity || git_entry.st_mode & 0o777 != 0o500 {
        return Err(refused());
    }
    let signed_git = checkout_process::SigningIdentity::read(&git_name)?;
    check_work(deadline, cancelled)?;
    let stage = make_stage()?;
    let environment = [
        c"PATH=/usr/bin:/bin",
        c"LANG=C",
        c"HOME=/var/empty",
        c"GIT_CONFIG_NOSYSTEM=1",
        c"GIT_CONFIG_GLOBAL=/dev/null",
        c"GIT_ATTR_NOSYSTEM=1",
        c"GIT_ALLOW_PROTOCOL=",
        c"GIT_NO_LAZY_FETCH=1",
        c"GIT_NO_REPLACE_OBJECTS=1",
        c"GIT_TERMINAL_PROMPT=0",
    ];
    let mut local_env: Vec<_> = environment.iter().map(|item| (*item).to_owned()).collect();
    let mut run = |directory: &File,
                   repository: Option<&GitRepository>,
                   snapshot: Option<&ObjectSnapshot>,
                   args: &[&str],
                   input: &[u8],
                   output|
     -> Result<Vec<u8>> {
        check_work(deadline, cancelled)?;
        verify_mount()?;
        stage.verify(root)?;
        git_route.recheck(deadline)?;
        if named_stat(&git_dir.file, git_leaf)?.map(|s| version(&s)) != Some(version(&git_entry))
            || version(&file_stat(&git)?) != version(&git_entry)
            || super::teardown::descriptor_path(&git)? != request.git.as_bytes()
        {
            return Err(refused());
        }
        let fixed = [
            "--no-pager",
            "--no-optional-locks",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.attributesFile=/dev/null",
            "-c",
            "gc.auto=0",
        ];
        let args: Vec<_> = fixed
            .iter()
            .copied()
            .chain(args.iter().copied())
            .map(|value| CString::new(value).map_err(|_| refused()))
            .collect::<Result<_>>()?;
        local_env.truncate(environment.len());
        let verify_repository = || -> Result<()> {
            if let Some(repository) = repository {
                repository.verify(directory)?;
                if let Some(snapshot) = snapshot {
                    snapshot.verify(&repository.metadata)?;
                }
            }
            Ok(())
        };
        verify_repository()?;
        if repository.is_some() {
            local_env.push(c"GIT_DIR=.git".to_owned());
        }
        if snapshot.is_some() {
            local_env.push(c"GIT_OBJECT_DIRECTORY=.git/relavium-source-objects".to_owned());
        }
        let bytes = checkout_process::run(
            GitRun {
                executable: &git_name,
                signature: Some(&signed_git),
                directory,
                arguments: &args,
                environment: &local_env,
                input,
                output_bound: output,
                deadline,
                cancelled,
            },
            group,
        )?;
        verify_repository()?;
        Ok(bytes)
    };
    let format = if rev.len() == 64 {
        "--object-format=sha256"
    } else {
        "--object-format=sha1"
    };
    run(
        &git_dir.file,
        None,
        None,
        &["init", "--quiet", "--template=", format],
        &[],
        4096,
    )?;
    // Only approved commit objects cross to the image. The broad snapshot can
    // contain source-only staged objects and stays under the private host root.
    let source_repository = GitRepository::open(&git_dir.file, owner)?;
    let snapshot = copy_objects(
        &objects,
        &source_repository.metadata,
        &source_root.filesystem,
        owner,
        rev.len(),
        deadline,
        cancelled,
    )?;
    verify_source()?;
    let ids = run(
        &git_dir.file,
        Some(&source_repository),
        Some(&snapshot),
        &[
            "-c",
            "core.bare=true",
            "rev-list",
            "--no-walk",
            "--objects",
            "--no-object-names",
            &request.revision,
            "--",
        ],
        &[],
        MAX_SELECTED_OBJECTS * 65,
    )?;
    let ids_text = ids.strip_suffix(b"\n").ok_or_else(refused)?;
    let mut lines = ids_text.split(|b| *b == b'\n');
    if lines.next() != Some(rev)
        || lines.count() >= MAX_SELECTED_OBJECTS
        || !ids_text
            .split(|b| *b == b'\n')
            .all(|id| hexadecimal(id, rev.len()))
    {
        return Err(refused());
    }
    let pack = run(
        &git_dir.file,
        Some(&source_repository),
        Some(&snapshot),
        &[
            "-c",
            "core.bare=true",
            "pack-objects",
            "--stdout",
            "--no-reuse-delta",
            "--window=0",
        ],
        &ids,
        MAX_PACK_BYTES,
    )?;
    snapshot.remove(&source_repository.metadata)?;
    run(
        &stage.directory,
        None,
        None,
        &["init", "--quiet", "--template=", format],
        &[],
        4096,
    )?;
    let destination = GitRepository::open(&stage.directory, owner)?;
    let mut write = |args: &[&str], input: &[u8]| {
        run(
            &stage.directory,
            Some(&destination),
            None,
            args,
            input,
            4096,
        )
    };
    let fd = unsafe {
        libc::openat(
            destination.metadata.as_raw_fd(),
            c"shallow".as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_CLOEXEC | libc::O_NOFOLLOW,
            0o600,
        )
    };
    if fd < 0 {
        return Err(refused());
    }
    let mut shallow = unsafe { File::from_raw_fd(fd) };
    shallow
        .write_all(rev)
        .and_then(|()| shallow.write_all(b"\n"))
        .map_err(|_| refused())?;
    drop(shallow);
    write(&["index-pack", "--stdin", "--strict"], &pack)?;
    write(
        &["checkout", "--quiet", "--detach", &request.revision, "--"],
        &[],
    )?;
    let head = write(&["rev-parse", "HEAD"], &[])?;
    if head.strip_suffix(b"\n") != Some(rev)
        || !write(&["status", "--porcelain", "--untracked-files=all"], &[])?.is_empty()
    {
        return Err(refused());
    }
    let prepared = CheckoutPreparation {
        identity: stage.identity(),
        digest: stage.inspect(deadline, cancelled, true)?,
    };
    root.sync_all().map_err(|_| refused())?;
    verify_mount()?;
    stage.verify(root)?;
    Ok((stage, prepared))
}

fn git_identity(stat: &libc::stat) -> String {
    let nanos = |seconds, subsecond| i128::from(seconds) * 1_000_000_000 + i128::from(subsecond);
    format!(
        "{}:{}:{}:{}:{}:{}",
        stat.st_dev,
        stat.st_ino,
        nanos(stat.st_birthtime, stat.st_birthtime_nsec),
        stat.st_size,
        nanos(stat.st_mtime, stat.st_mtime_nsec),
        nanos(stat.st_ctime, stat.st_ctime_nsec)
    )
}
