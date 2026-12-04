//! One pinned local Git checkout, materialized and published beneath a held APFS root.
use std::ffi::CStr;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};

use super::checkout_process::{self, GitRun};
use super::inputs::DirectoryStream;
use super::*;

const MAX_OBJECT_FILES: usize = 65_536;
const MAX_SELECTED_OBJECTS: usize = 16_384;
const MAX_CHECKOUT_ENTRIES: usize = 16_384;
const MAX_CHECKOUT_BYTES: u64 = 128 * 1024 * 1024;
const MAX_PACK_BYTES: usize = 64 * 1024 * 1024;
const FILE_FLAGS: libc::c_int =
    libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK;

#[napi(object)]
pub struct CheckoutRequest {
    pub source: String,
    pub revision: String,
    pub operation: String,
    pub git: String,
    pub git_identity: String,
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

fn check_work(deadline: Instant, cancelled: &AtomicBool) -> Result<()> {
    check_deadline(deadline)?;
    if cancelled.load(Ordering::Acquire) {
        return Err(refused());
    }
    Ok(())
}

fn check_objects(
    directory: &File,
    volume: &Filesystem,
    owner: libc::uid_t,
    deadline: Instant,
    cancelled: &AtomicBool,
) -> Result<()> {
    let mut count = 0;
    let mut roots = DirectoryStream::open(directory)?;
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
        let child = open_at(directory, &name, DIR_FLAGS)?;
        ordinary(&child, volume, owner, true)?;
        let mut files = DirectoryStream::open(&child)?;
        while let Some(file) = files.next()? {
            if !checked_name(&file) {
                continue;
            }
            check_work(deadline, cancelled)?;
            count += 1;
            let leaf = file.to_bytes();
            let allowed = match label {
                b"info" => matches!(leaf, b"packs" | b"commit-graph"),
                b"pack" => {
                    leaf.starts_with(b"pack-")
                        && [b".pack".as_slice(), b".idx", b".rev", b".bitmap"]
                            .iter()
                            .any(|extension| leaf.ends_with(extension))
                }
                _ => hexadecimal(leaf, 38) || hexadecimal(leaf, 62),
            };
            if count > MAX_OBJECT_FILES || !allowed {
                return Err(refused());
            }
            let handle = open_at(&child, &file, FILE_FLAGS)?;
            ordinary(&handle, volume, owner, false)?;
        }
    }
    Ok(())
}

fn durable_tree(
    directory: &File,
    volume: &Filesystem,
    owner: libc::uid_t,
    depth: usize,
    entries: &mut usize,
    bytes: &mut u64,
    deadline: Instant,
    cancelled: &AtomicBool,
) -> Result<()> {
    if depth > 24 {
        return Err(refused());
    }
    let mut children = DirectoryStream::open(directory)?;
    while let Some(name) = children.next()? {
        if !checked_name(&name) {
            continue;
        }
        check_work(deadline, cancelled)?;
        *entries += 1;
        if *entries > MAX_CHECKOUT_ENTRIES {
            return Err(refused());
        }
        let entry = named_stat(directory, &name)?.ok_or_else(refused)?;
        let is_dir = Binding::new(&entry).is_directory();
        let item = open_at(
            directory,
            &name,
            if is_dir { DIR_FLAGS } else { FILE_FLAGS },
        )?;
        let held = ordinary(&item, volume, owner, is_dir)?;
        if Binding::new(&held) != Binding::new(&entry) {
            return Err(refused());
        }
        if is_dir {
            durable_tree(
                &item,
                volume,
                owner,
                depth + 1,
                entries,
                bytes,
                deadline,
                cancelled,
            )?;
        } else {
            *bytes = bytes
                .checked_add(u64::try_from(held.st_size).map_err(|_| refused())?)
                .ok_or_else(refused)?;
            if *bytes > MAX_CHECKOUT_BYTES {
                return Err(refused());
            }
            item.sync_all().map_err(|_| refused())?;
        }
    }
    directory.sync_all().map_err(|_| refused())
}

pub(super) fn prepare(
    root: &File,
    request: &CheckoutRequest,
    verify_mount: impl Fn() -> Result<()>,
    deadline: Instant,
    cancelled: &AtomicBool,
    uncertain: &mut bool,
) -> Result<Stage> {
    let rev = request.revision.as_bytes();
    if !(hexadecimal(rev, 40) || hexadecimal(rev, 64))
        || !hexadecimal(request.operation.as_bytes(), 32)
    {
        return Err(refused());
    }
    check_work(deadline, cancelled)?;
    verify_mount()?;
    let volume = filesystem(root)?;
    let owner = unsafe { libc::geteuid() };
    let source = Anchor::open(&request.source, deadline)?;
    let source_root = source.directory();
    if source_root.filesystem == volume || source_root.binding.uid != owner {
        return Err(refused());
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
        check_objects(
            &objects,
            &source_root.filesystem,
            owner,
            deadline,
            cancelled,
        )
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
    let git_binding = Binding::new(&git_entry);
    if !matches_identity(git_binding, &request.git_identity) {
        return Err(refused());
    }
    let name = CString::new(format!(".relavium-provision-{}", request.operation))
        .map_err(|_| refused())?;
    if named_stat(root, c"checkout")?.is_some()
        || unsafe { libc::mkdirat(root.as_raw_fd(), name.as_ptr(), 0o700) } != 0
    {
        return Err(refused());
    }
    let directory = open_at(root, &name, DIR_FLAGS)?;
    let binding = Binding::new(&ordinary(&directory, &volume, owner, true)?);
    let stage = Stage {
        name,
        directory,
        binding,
        volume,
    };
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
    let mut run = |source_read: bool, args: &[&str], input: &[u8], output| -> Result<Vec<u8>> {
        check_work(deadline, cancelled)?;
        verify_mount()?;
        stage.verify(root)?;
        git_route.recheck(deadline)?;
        if named_stat(&git_dir.file, git_leaf)?.map(|s| Binding::new(&s)) != Some(git_binding)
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
        if source_read {
            // Git uses the clean staging config. The only source data it can
            // address as its object directory is relative to the held cwd.
            verify_source()?;
            let path = super::teardown::descriptor_path(&stage.directory)?;
            let mut git_dir = b"GIT_DIR=".to_vec();
            git_dir.extend(path);
            git_dir.extend(b"/.git");
            local_env.push(CString::new(git_dir).map_err(|_| refused())?);
            local_env.push(c"GIT_OBJECT_DIRECTORY=.".to_owned());
        }
        checkout_process::run(
            GitRun {
                executable: &git_name,
                directory: if source_read {
                    &objects
                } else {
                    &stage.directory
                },
                arguments: &args,
                environment: &local_env,
                input,
                output_bound: output,
                deadline,
                cancelled,
            },
            uncertain,
        )
    };
    let format = if rev.len() == 64 {
        "--object-format=sha256"
    } else {
        "--object-format=sha1"
    };
    run(
        false,
        &["init", "--quiet", "--template=", format],
        &[],
        4096,
    )?;
    let ids = run(
        true,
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
        true,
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
    verify_source()?;
    let git_data = open_at(&stage.directory, c".git", DIR_FLAGS)?;
    let fd = unsafe {
        libc::openat(
            git_data.as_raw_fd(),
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
    run(false, &["index-pack", "--stdin", "--strict"], &pack, 4096)?;
    run(
        false,
        &["checkout", "--quiet", "--detach", &request.revision, "--"],
        &[],
        4096,
    )?;
    let head = run(false, &["rev-parse", "HEAD"], &[], 4096)?;
    if head.strip_suffix(b"\n") != Some(rev)
        || !run(
            false,
            &["status", "--porcelain", "--untracked-files=all"],
            &[],
            4096,
        )?
        .is_empty()
    {
        return Err(refused());
    }
    durable_tree(
        &stage.directory,
        &stage.volume,
        owner,
        0,
        &mut 0,
        &mut 0,
        deadline,
        cancelled,
    )?;
    root.sync_all().map_err(|_| refused())?;
    verify_mount()?;
    stage.verify(root)?;
    Ok(stage)
}
