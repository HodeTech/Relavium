//! Host-private descriptor admission for an already attached managed APFS image.
use std::collections::HashMap;
use std::ffi::CString;
use std::fs::File;
use std::io;
use std::mem::MaybeUninit;
use std::os::fd::{AsRawFd, FromRawFd};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use napi::bindgen_prelude::{AsyncTask, External};
use napi::{Env, Error, Result, Status, Task};
use napi_derive::napi;

#[path = "macos_managed_checkout.rs"]
mod checkout;
#[path = "macos_managed_checkout_process.rs"]
mod checkout_process;
#[path = "macos_managed_image_owner.rs"]
mod image_owner;
#[path = "macos_managed_inputs.rs"]
mod inputs;
#[path = "macos_managed_project_lease.rs"]
mod project_lease;
#[path = "macos_managed_teardown.rs"]
mod teardown;

pub(crate) use inputs::{writer_parent_receipt, writer_target_receipt};

const MAX_PATH: usize = 4096;
const MAX_DEPTH: usize = 32;
// The remaining descriptor belongs to the image itself.
const MAX_DIRECTORIES: usize = 127;
const MAX_PROTECTED_PATHS: usize = 128;
const MAX_ROUTES: usize = 512;
const MAX_WORK_TIME: Duration = Duration::from_secs(3);
const DIR_FLAGS: libc::c_int =
    libc::O_RDONLY | libc::O_CLOEXEC | libc::O_DIRECTORY | libc::O_NOFOLLOW;
const METADATA_FLAGS: libc::c_int = libc::O_EVTONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW;

fn refused() -> Error {
    Error::new(Status::GenericFailure, "managed macOS admission refused")
}

// The fixed Node bootstrap applies Seatbelt to itself before any project code.
// Unlike launching through sandbox-exec, this policy can deny every later exec.
unsafe extern "C" {
    fn sandbox_init_with_parameters(
        profile: *const libc::c_char,
        flags: u64,
        parameters: *const *const libc::c_char,
        error: *mut *mut libc::c_char,
    ) -> libc::c_int;
    fn sandbox_free_error(error: *mut libc::c_char);
}

#[napi]
pub fn apply_macos_managed_workload_profile(
    profile: String,
    parameters: Vec<String>,
) -> Result<()> {
    if profile.is_empty()
        || profile.len() > 32_768
        || parameters.len() > 512
        || parameters.len() % 2 != 0
    {
        return Err(refused());
    }
    let profile = CString::new(profile).map_err(|_| refused())?;
    let parameters: Vec<CString> = parameters
        .into_iter()
        .map(|value| {
            if value.is_empty() || value.len() > MAX_PATH {
                return Err(refused());
            }
            CString::new(value).map_err(|_| refused())
        })
        .collect::<Result<_>>()?;
    let mut pointers: Vec<_> = parameters.iter().map(|value| value.as_ptr()).collect();
    pointers.push(std::ptr::null());
    let mut diagnostic = std::ptr::null_mut();
    // The C strings and their terminated pointer array outlive the call.
    // Seatbelt applies this policy to the calling process only.
    let result = unsafe {
        sandbox_init_with_parameters(profile.as_ptr(), 0, pointers.as_ptr(), &mut diagnostic)
    };
    if !diagnostic.is_null() {
        unsafe { sandbox_free_error(diagnostic) };
    }
    if result != 0 {
        return Err(refused());
    }
    Ok(())
}

fn check_deadline(deadline: Instant) -> Result<()> {
    if Instant::now() >= deadline {
        return Err(refused());
    }
    Ok(())
}

fn path_parts(path: &str, absolute: bool) -> Result<Vec<CString>> {
    if path.len() > MAX_PATH || path.starts_with('/') != absolute {
        return Err(refused());
    }
    let relative = if absolute { &path[1..] } else { path };
    let parts: Vec<_> = relative.split('/').collect();
    if parts.len() > MAX_DEPTH {
        return Err(refused());
    }
    parts
        .into_iter()
        .map(|part| {
            if part.is_empty() || part == "." || part == ".." || part.len() > 255 {
                return Err(refused());
            }
            CString::new(part).map_err(|_| refused())
        })
        .collect()
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Binding {
    device: libc::dev_t,
    inode: libc::ino_t,
    birth: (i64, i64),
    mode: libc::mode_t,
    uid: libc::uid_t,
    gid: libc::gid_t,
    flags: u32,
}

impl Binding {
    fn new(stat: &libc::stat) -> Self {
        Self {
            device: stat.st_dev,
            inode: stat.st_ino,
            birth: (stat.st_birthtime, stat.st_birthtime_nsec),
            mode: stat.st_mode,
            uid: stat.st_uid,
            gid: stat.st_gid,
            flags: stat.st_flags,
        }
    }

    fn is_directory(self) -> bool {
        self.mode & libc::S_IFMT == libc::S_IFDIR
    }

    fn is_regular(self) -> bool {
        self.mode & libc::S_IFMT == libc::S_IFREG
    }
}

fn file_stat(file: &File) -> Result<libc::stat> {
    let mut result = MaybeUninit::<libc::stat>::uninit();
    if unsafe { libc::fstat(file.as_raw_fd(), result.as_mut_ptr()) } != 0 {
        return Err(refused());
    }
    Ok(unsafe { result.assume_init() })
}

fn named_stat(parent: &File, name: &std::ffi::CStr) -> Result<Option<libc::stat>> {
    let mut result = MaybeUninit::<libc::stat>::uninit();
    let status = unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            name.as_ptr(),
            result.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    };
    if status == 0 {
        Ok(Some(unsafe { result.assume_init() }))
    } else if io::Error::last_os_error().raw_os_error() == Some(libc::ENOENT) {
        Ok(None)
    } else {
        Err(refused())
    }
}

fn entry(parent: &File, name: &CString) -> Result<Option<Binding>> {
    Ok(named_stat(parent, name)?.map(|stat| Binding::new(&stat)))
}

fn open_at(parent: &File, name: &std::ffi::CStr, flags: libc::c_int) -> Result<File> {
    let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
    if fd < 0 {
        return Err(refused());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

fn private_metadata(file: &File) -> Result<Option<Vec<u8>>> {
    let fd = file.as_raw_fd();
    if !matches!(crate::macos::capture_acl(fd), Ok(None)) {
        return Err(refused());
    }
    // The OS can add provenance to an otherwise ordinary managed file or directory.
    // Refuse other attribute profiles and bind the bytes of any observed provenance.
    let provenance = c"com.apple.provenance";
    let spelling = provenance.to_bytes_with_nul();
    let mut names = [0; c"com.apple.provenance".to_bytes_with_nul().len()];
    let count = unsafe {
        libc::flistxattr(
            fd,
            names.as_mut_ptr().cast(),
            names.len(),
            libc::XATTR_SHOWCOMPRESSION,
        )
    };
    if count == 0 {
        return Ok(None);
    }
    if count != spelling.len() as isize || names != spelling {
        return Err(refused());
    }
    let mut bytes = [0; 128];
    let count = unsafe {
        libc::fgetxattr(
            fd,
            provenance.as_ptr(),
            bytes.as_mut_ptr().cast(),
            bytes.len(),
            0,
            0,
        )
    };
    let length = usize::try_from(count).map_err(|_| refused())?;
    Ok(Some(bytes.get(..length).ok_or_else(refused)?.to_vec()))
}

#[derive(Clone, PartialEq, Eq)]
struct Filesystem {
    id: [i32; 2],
    source: Vec<u8>,
    target: Vec<u8>,
    kind: Vec<u8>,
    flags: u32,
}

fn filesystem(file: &File) -> Result<Filesystem> {
    fn bytes(value: &[libc::c_char]) -> Result<Vec<u8>> {
        let end = value
            .iter()
            .position(|byte| *byte == 0)
            .ok_or_else(refused)?;
        if end == 0 {
            return Err(refused());
        }
        Ok(value[..end].iter().map(|byte| *byte as u8).collect())
    }
    let mut result = MaybeUninit::<libc::statfs>::uninit();
    if unsafe { libc::fstatfs(file.as_raw_fd(), result.as_mut_ptr()) } != 0 {
        return Err(refused());
    }
    let stat = unsafe { result.assume_init() };
    // Darwin fsid_t is a C structure wrapping two 32-bit values. libc keeps
    // its fields private, and this conversion has a compile-time size check.
    let id = unsafe { std::mem::transmute::<libc::fsid_t, [i32; 2]>(stat.f_fsid) };
    if id == [0, 0] || stat.f_flags & libc::MNT_LOCAL as u32 == 0 {
        return Err(refused());
    }
    Ok(Filesystem {
        id,
        source: bytes(&stat.f_mntfromname)?,
        target: bytes(&stat.f_mntonname)?,
        kind: bytes(&stat.f_fstypename)?,
        flags: stat.f_flags,
    })
}

struct Directory {
    file: File,
    binding: Binding,
    filesystem: Filesystem,
}

struct ObservedRoute {
    expected: Option<Binding>,
    directory: Option<usize>,
}

struct Graph {
    dirs: Vec<Directory>,
    routes: HashMap<(usize, CString), ObservedRoute>,
}

impl Graph {
    fn new() -> Result<Self> {
        let fd = unsafe { libc::open(c"/".as_ptr(), DIR_FLAGS) };
        if fd < 0 {
            return Err(refused());
        }
        let file = unsafe { File::from_raw_fd(fd) };
        let binding = Binding::new(&file_stat(&file)?);
        let mounted = filesystem(&file)?;
        Ok(Self {
            dirs: vec![Directory {
                file,
                binding,
                filesystem: mounted,
            }],
            routes: HashMap::new(),
        })
    }

    fn observe(
        &mut self,
        parent: usize,
        name: &CString,
        deadline: Instant,
    ) -> Result<Option<Binding>> {
        check_deadline(deadline)?;
        let key = (parent, name.clone());
        if let Some(route) = self.routes.get(&key) {
            return Ok(route.expected);
        }
        if self.routes.len() >= MAX_ROUTES {
            return Err(refused());
        }
        let expected = entry(&self.dirs[parent].file, name)?;
        self.routes.insert(
            key,
            ObservedRoute {
                expected,
                directory: None,
            },
        );
        Ok(expected)
    }

    fn open_directory(
        &mut self,
        parent: usize,
        name: &CString,
        deadline: Instant,
    ) -> Result<usize> {
        let observed = self.observe(parent, name, deadline)?.ok_or_else(refused)?;
        if !observed.is_directory() {
            return Err(refused());
        }
        let route = self
            .routes
            .get_mut(&(parent, name.clone()))
            .ok_or_else(refused)?;
        if let Some(index) = route.directory {
            return Ok(index);
        }
        if self.dirs.len() >= MAX_DIRECTORIES {
            return Err(refused());
        }
        let file = open_at(&self.dirs[parent].file, name, DIR_FLAGS)?;
        if Binding::new(&file_stat(&file)?) != observed {
            return Err(refused());
        }
        let mounted = filesystem(&file)?;
        let index = self.dirs.len();
        self.dirs.push(Directory {
            file,
            binding: observed,
            filesystem: mounted,
        });
        route.directory = Some(index);
        Ok(index)
    }

    fn open_path(&mut self, anchor: usize, names: &[CString], deadline: Instant) -> Result<usize> {
        names.iter().try_fold(anchor, |parent, name| {
            self.open_directory(parent, name, deadline)
        })
    }

    fn recheck(&self, deadline: Instant) -> Result<()> {
        for directory in &self.dirs {
            check_deadline(deadline)?;
            if Binding::new(&file_stat(&directory.file)?) != directory.binding
                || filesystem(&directory.file)? != directory.filesystem
            {
                return Err(refused());
            }
        }
        for ((parent, name), route) in &self.routes {
            check_deadline(deadline)?;
            if entry(&self.dirs[*parent].file, name)? != route.expected {
                return Err(refused());
            }
        }
        Ok(())
    }

    fn open_project_route(
        &mut self,
        anchor: usize,
        names: &[CString],
        mount: &DirectoryIdentity,
        deadline: Instant,
    ) -> Result<Vec<usize>> {
        let mut ancestors = Vec::with_capacity(names.len());
        let mut parent = anchor;
        for name in names {
            parent = self.open_directory(parent, name, deadline)?;
            let directory = &self.dirs[parent];
            if directory.binding.device != mount.device || directory.filesystem != mount.filesystem
            {
                return Err(refused());
            }
            ancestors.push(parent);
        }
        Ok(ancestors)
    }

    fn protect(
        &mut self,
        names: &[CString],
        project: &DirectoryIdentity,
        deadline: Instant,
    ) -> Result<()> {
        let mut parent = 0;
        if self.dirs[parent].binding.device == project.device
            || self.dirs[parent].filesystem.id == project.filesystem.id
        {
            return Err(refused());
        }
        for (index, name) in names.iter().enumerate() {
            let current = self.observe(parent, name, deadline)?;
            if let Some(current) = current {
                if current.device == project.device {
                    return Err(refused());
                }
                if current.is_directory() {
                    parent = self.open_directory(parent, name, deadline)?;
                    if self.dirs[parent].filesystem.id == project.filesystem.id {
                        return Err(refused());
                    }
                } else if index + 1 != names.len()
                    || !current.is_regular()
                    || self.dirs[parent].binding.device != current.device
                {
                    // A special node or alias does not establish a protected route.
                    return Err(refused());
                }
            } else {
                // Observe only the nearest verified parent of a genuinely absent name.
                break;
            }
        }
        Ok(())
    }
}

struct DirectoryIdentity {
    device: libc::dev_t,
    filesystem: Filesystem,
}

struct LiveSource {
    graph: Graph,
    root: usize,
    paths: Vec<String>,
}

struct Admission {
    graph: Graph,
    image: File,
    image_binding: Binding,
    image_filesystem: Filesystem,
    image_metadata: Option<Vec<u8>>,
    private_routes: Vec<(usize, Option<Vec<u8>>)>,
    checkout: usize,
    live_source: Option<LiveSource>,
    view: usize,
    view_anchor: Option<usize>,
    scratch: Option<LaunchDirectory>,
    recovery: Option<ManagedViewRecovery>,
    view_emptied: bool,
    inputs: Option<inputs::Receipt>,
    launch: Option<ManagedLaunch>,
    custody_valid: bool,
}

struct LaunchDirectory {
    file: File,
    binding: Binding,
    name: CString,
    metadata: Option<Vec<u8>>,
}

impl LaunchDirectory {
    fn open(parent: &File, name: CString, volume: &Filesystem) -> Result<Self> {
        let file = open_at(parent, &name, DIR_FLAGS)?;
        let binding = Binding::new(&file_stat(&file)?);
        if binding.uid != unsafe { libc::geteuid() }
            || binding.mode & 0o7022 != 0
            || filesystem(&file)? != *volume
            || entry(parent, &name)? != Some(binding)
        {
            return Err(refused());
        }
        let metadata = private_metadata(&file)?;
        Ok(Self {
            file,
            binding,
            name,
            metadata,
        })
    }

    fn verify(&self, parent: &File) -> Result<()> {
        if Binding::new(&file_stat(&self.file)?) != self.binding
            || entry(parent, &self.name)? != Some(self.binding)
            || private_metadata(&self.file)? != self.metadata
        {
            return Err(refused());
        }
        Ok(())
    }
}

struct ManagedLaunch {
    cwd: Vec<LaunchDirectory>,
    runtime: File,
    executable: CString,
    runtime_version: String,
    runtime_route: Option<Graph>,
    node: Option<checkout_process::SigningIdentity>,
}

const OFFICIAL_NODE_SIGNATURE: &std::ffi::CStr =
    c"anchor apple generic and identifier \"node\" and certificate leaf[subject.OU] = \"HX7739G8FX\"";

fn node_header(runtime: &File) -> Result<[u8; 32]> {
    use std::os::unix::fs::FileExt;
    let mut header = [0; 32];
    runtime
        .read_exact_at(&mut header, 0)
        .map_err(|_| refused())?;
    Ok(header)
}

fn matches_node_target(header: &[u8; 32]) -> Result<bool> {
    let (_, cpu) = test_runtime_target()?;
    Ok(header[..4] == 0xfeed_facfu32.to_le_bytes() && header[4..8] == cpu.to_le_bytes())
}

fn check_node_libraries(runtime: &File) -> Result<()> {
    use std::os::unix::fs::FileExt;
    const LIBRARIES: [&[u8]; 4] = [
        b"/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation",
        b"/System/Library/Frameworks/Security.framework/Versions/A/Security",
        b"/usr/lib/libc++.1.dylib",
        b"/usr/lib/libSystem.B.dylib",
    ];
    let word = |bytes: &[u8], offset: usize| -> Result<u32> {
        let field = bytes
            .get(offset..offset + 4)
            .and_then(|data| data.try_into().ok())
            .ok_or_else(refused)?;
        Ok(u32::from_le_bytes(field))
    };
    let header = node_header(runtime)?;
    let count = word(&header, 16)?;
    let length = word(&header, 20)? as usize;
    if !matches_node_target(&header)? || word(&header, 12)? != 2 || count > 128 || length > 262_144
    {
        return Err(refused());
    }
    let mut bytes = vec![0; length];
    runtime
        .read_exact_at(&mut bytes, header.len() as u64)
        .map_err(|_| refused())?;
    let mut commands = bytes.as_slice();
    let mut observed = [false; LIBRARIES.len()];
    for _ in 0..count {
        let kind = word(commands, 0)?;
        let size = word(commands, 4)? as usize;
        if size < 8 || size % 8 != 0 || size > commands.len() {
            return Err(refused());
        }
        let (command, rest) = commands.split_at(size);
        match kind {
            0x0c | 0x8000_0018 | 0x8000_001f | 0x20 | 0x8000_0023 => {
                let start = word(command, 8)? as usize;
                if start < 24 {
                    return Err(refused());
                }
                let name =
                    std::ffi::CStr::from_bytes_until_nul(command.get(start..).ok_or_else(refused)?)
                        .map_err(|_| refused())?;
                let index = LIBRARIES
                    .iter()
                    .position(|&library| library == name.to_bytes())
                    .ok_or_else(refused)?;
                if observed[index] {
                    return Err(refused());
                }
                observed[index] = true;
            }
            0x8000_001c | 0x27 => return Err(refused()), // rpath and dyld environment
            _ => (),
        }
        commands = rest;
    }
    if commands.is_empty() && observed.into_iter().all(|loaded| loaded) {
        Ok(())
    } else {
        Err(refused())
    }
}

fn check_runtime_route(graph: &Graph, runtime: &File, deadline: Instant) -> Result<()> {
    let user = unsafe { libc::geteuid() };
    for directory in &graph.dirs {
        check_deadline(deadline)?;
        let binding = directory.binding;
        let sticky_system_directory = binding.uid == 0 && binding.mode & 0o1000 != 0;
        if directory.filesystem.kind != b"apfs"
            || directory.filesystem.flags & libc::MNT_IGNORE_OWNERSHIP as u32 != 0
            || (binding.uid != 0 && binding.uid != user)
            || (binding.mode & 0o022 != 0 && !sticky_system_directory)
        {
            return Err(refused());
        }
        if binding.uid == user {
            crate::macos::verify_permission_state(&directory.file).map_err(|_| refused())?;
        } else if !matches!(
            crate::macos::capture_acl(directory.file.as_raw_fd()),
            Ok(None)
        ) {
            return Err(refused());
        }
    }
    if Binding::new(&file_stat(runtime)?).uid == user {
        crate::macos::verify_permission_state(runtime).map_err(|_| refused())?;
    } else if !matches!(crate::macos::capture_acl(runtime.as_raw_fd()), Ok(None)) {
        return Err(refused());
    }
    graph.recheck(deadline)
}

fn node_runtime_route(
    path: &str,
    runtime: &File,
    expected: Binding,
    deadline: Instant,
) -> Result<Graph> {
    let parts = path_parts(path, true)?;
    let (leaf, parents) = parts.split_last().ok_or_else(refused)?;
    let mut graph = Graph::new()?;
    let parent = graph.open_path(0, parents, deadline)?;
    if graph.observe(parent, leaf, deadline)? != Some(expected) {
        return Err(refused());
    }
    check_runtime_route(&graph, runtime, deadline)?;
    Ok(graph)
}

// Use the same dependencies, route and Apple requirement as launch, without
// attaching a volume or opening project files. No launch handle leaves this task.
fn inspect_node_runtime(
    path: &str,
    deadline: Instant,
) -> Result<Option<checkout_process::SigningIdentity>> {
    check_deadline(deadline)?;
    path_parts(path, true)?;
    let executable = CString::new(path).map_err(|_| refused())?;
    let runtime = ManagedLaunch::runtime(&executable, true)?;
    let binding = Binding::new(&file_stat(&runtime)?);
    let route = node_runtime_route(path, &runtime, binding, deadline)?;
    let version = writer_target_receipt(&runtime)?;
    if !matches_node_target(&node_header(&runtime)?)? {
        return Ok(None);
    }
    check_node_libraries(&runtime)?;
    let signature = checkout_process::SigningIdentity::read_matching(
        &executable,
        Some(OFFICIAL_NODE_SIGNATURE),
    )?;
    check_runtime_route(&route, &runtime, deadline)?;
    if writer_target_receipt(&runtime)? != version
        || writer_target_receipt(&ManagedLaunch::runtime(&executable, true)?)? != version
    {
        return Err(refused());
    }
    check_deadline(deadline)?;
    Ok(Some(signature))
}

pub struct CheckNodeRuntime {
    executable: String,
    image: String,
    deadline: Instant,
}

impl Task for CheckNodeRuntime {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        let original = inspect_node_runtime(&self.executable, self.deadline)?;
        let image = inspect_node_runtime(&self.image, self.deadline)?;
        // Only a confirmed target mismatch is a conclusive negative. Never
        // equate two absent signatures or admit a changed original.
        match (original, image) {
            (Some(a), Some(b)) if a == b => Ok(true),
            (None, None) => Ok(false),
            _ => Err(refused()),
        }
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn check_macos_node_runtime(
    executable: String,
    image: String,
    remaining_ms: u32,
) -> AsyncTask<CheckNodeRuntime> {
    AsyncTask::new(CheckNodeRuntime {
        executable,
        image,
        deadline: Instant::now()
            + MAX_WORK_TIME.min(Duration::from_millis(u64::from(remaining_ms))),
    })
}

// The Mach-O check and the only permitted installation name must agree
// with the loaded addon, including when the CLI runs as an x64 process.
fn test_runtime_target() -> Result<(&'static str, u32)> {
    match std::env::consts::ARCH {
        "aarch64" => Ok(("arm64", 0x0100_000c)),
        "x86_64" => Ok(("x64", 0x0100_0007)),
        _ => Err(refused()),
    }
}

#[napi]
pub fn macos_test_runtime_architecture() -> Result<String> {
    Ok(test_runtime_target()?.0.to_owned())
}

// Keep the directory transition synchronous inside the host's grant/usage
// barrier. Both names are relative to the same verified, open parent.
#[napi]
pub fn move_macos_test_runtime(
    parent: String,
    temporary: String,
    expected: String,
    publish: bool,
) -> Result<bool> {
    let prefix = if publish { ".stage-" } else { ".removing-" };
    let id = temporary.strip_prefix(prefix).ok_or_else(refused)?;
    let (base, version) = parent.rsplit_once('/').ok_or_else(refused)?;
    if !base.ends_with("/Library/Application Support/Relavium/Test Runtimes")
        || !version.bytes().all(|b| b.is_ascii_digit() || b == b'.')
        || id.len() != 36
        || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
    {
        return Err(refused());
    }
    let temporary = CString::new(temporary).map_err(|_| refused())?;
    let installed = CString::new(test_runtime_target()?.0).map_err(|_| refused())?;
    let (from, to) = if publish {
        (temporary, installed)
    } else {
        (installed, temporary)
    };
    let deadline = Instant::now() + MAX_WORK_TIME;
    let mut graph = Graph::new()?;
    let anchor = graph.open_path(0, &path_parts(&parent, true)?, deadline)?;
    let source = graph.open_directory(anchor, &from, deadline)?;
    let item = &graph.dirs[source];
    let owner = unsafe { libc::geteuid() };
    for directory in [&graph.dirs[anchor], item] {
        if directory.binding.uid != owner || directory.binding.mode & 0o7777 != 0o700 {
            return Err(refused());
        }
    }
    let binding = item.binding;
    let (seconds, nanos) = binding.birth;
    let birth = i128::from(seconds) * 1_000_000_000 + i128::from(nanos);
    if format!("{}:{}:{birth}", binding.device, binding.inode) != expected {
        return Err(refused());
    }
    check_runtime_route(&graph, &item.file, deadline)?;
    let parent = &graph.dirs[anchor].file;
    let fd = parent.as_raw_fd();
    if unsafe { libc::renameatx_np(fd, from.as_ptr(), fd, to.as_ptr(), libc::RENAME_EXCL) } != 0 {
        return Err(refused());
    }
    // A post-rename failure is uncertain. Never roll it back by pathname.
    Ok(parent.sync_all().is_ok()
        && entry(parent, &to).is_ok_and(|current| current == Some(binding)))
}

impl ManagedLaunch {
    fn runtime(path: &std::ffi::CStr, node: bool) -> Result<File> {
        let allowed = matches!(
            path.to_bytes(),
            b"/usr/bin/true" | b"/usr/bin/awk" | b"/bin/bash"
        );
        if !allowed && (!node || !path.to_bytes().ends_with(b"/node")) {
            return Err(refused());
        }
        let flags = if node {
            libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | libc::O_NONBLOCK
        } else {
            METADATA_FLAGS
        };
        let fd = unsafe { libc::open(path.as_ptr(), flags) };
        if fd < 0 {
            return Err(refused());
        }
        let file = unsafe { File::from_raw_fd(fd) };
        let stat = file_stat(&file)?;
        let binding = Binding::new(&stat);
        if !binding.is_regular()
            || binding.mode & 0o7022 != 0
            || stat.st_nlink != 1
            || (if node {
                binding.uid != 0 && binding.uid != unsafe { libc::geteuid() }
            } else {
                binding.uid != 0 || filesystem(&file)?.flags & libc::MNT_RDONLY as u32 == 0
            })
        {
            return Err(refused());
        }
        Ok(file)
    }

    fn verify(&self, admission: &Admission, deadline: Instant) -> Result<()> {
        let mut parent = &admission.graph.dirs[admission.view].file;
        let anchor = admission.view_anchor.ok_or_else(refused)?;
        let scratch = admission.scratch.as_ref().ok_or_else(refused)?;
        scratch.verify(&admission.graph.dirs[anchor].file)?;
        if !inputs::is_empty_directory(&scratch.file)? {
            return Err(refused());
        }
        for directory in &self.cwd {
            check_deadline(deadline)?;
            directory.verify(parent)?;
            parent = &directory.file;
        }
        self.verify_runtime(deadline)
    }

    fn verify_runtime(&self, deadline: Instant) -> Result<()> {
        if let Some(route) = &self.runtime_route {
            check_runtime_route(route, &self.runtime, deadline)?;
        }
        let named = Self::runtime(&self.executable, self.node.is_some())?;
        if writer_target_receipt(&self.runtime)? != self.runtime_version
            || writer_target_receipt(&named)? != self.runtime_version
        {
            return Err(refused());
        }
        Ok(())
    }
}

#[napi(object)]
pub struct ManagedLaunchReceipt {
    pub cwd: String,
    pub scratch: String,
    pub executable: String,
}

fn child_stamp(binding: Binding) -> String {
    format!("{}:{}:{}", binding.device, binding.inode, binding.birth.0)
}

impl Admission {
    fn recheck(&self, deadline: Instant) -> Result<()> {
        self.graph.recheck(deadline)?;
        let current = file_stat(&self.image)?;
        if Binding::new(&current) != self.image_binding || current.st_nlink != 1 {
            return Err(refused());
        }
        if filesystem(&self.image)? != self.image_filesystem {
            return Err(refused());
        }
        if private_metadata(&self.image)? != self.image_metadata {
            return Err(refused());
        }
        for (index, expected) in &self.private_routes {
            check_deadline(deadline)?;
            if private_metadata(&self.graph.dirs[*index].file)? != *expected {
                return Err(refused());
            }
        }
        check_deadline(deadline)
    }

    fn verify_routes(&mut self, deadline: Instant) -> Result<()> {
        if !self.custody_valid || self.recheck(deadline).is_err() {
            self.custody_valid = false;
            return Err(refused());
        }
        Ok(())
    }

    fn source(&self) -> &Directory {
        match &self.live_source {
            Some(live) => &live.graph.dirs[live.root],
            None => &self.graph.dirs[self.checkout],
        }
    }

    fn recheck_source(&self, deadline: Instant) -> Result<()> {
        if let Some(live) = &self.live_source {
            live.graph.recheck(deadline)?;
        }
        Ok(())
    }

    fn check_inputs(&mut self, check: InputCheck, deadline: Instant) -> Result<()> {
        self.verify_routes(deadline)?;
        self.recheck_source(deadline)?;
        if matches!(check, InputCheck::Prepare) {
            self.inputs = None;
        }
        let source = self.source();
        let view = &self.graph.dirs[self.view];
        match check {
            InputCheck::Prepare => {
                let source_descriptors = self
                    .live_source
                    .as_ref()
                    .map_or(0, |live| live.graph.dirs.len());
                let descriptors = MAX_DIRECTORIES
                    .checked_sub(
                        self.graph.dirs.len()
                            + source_descriptors
                            + usize::from(self.scratch.is_some()),
                    )
                    .ok_or_else(refused)?;
                let proof = if let Some(live) = &self.live_source {
                    inputs::Receipt::capture_live(
                        &source.file,
                        &view.file,
                        &source.filesystem,
                        &view.filesystem,
                        &live.paths,
                        descriptors,
                        deadline,
                    )?
                } else {
                    inputs::Receipt::capture(
                        &source.file,
                        &view.file,
                        &source.filesystem,
                        descriptors,
                        deadline,
                    )?
                };
                self.recheck_source(deadline)?;
                self.verify_routes(deadline)?;
                self.inputs = Some(proof);
            }
            InputCheck::Both | InputCheck::Source => {
                self.inputs.as_ref().ok_or_else(refused)?.verify(
                    &source.file,
                    &view.file,
                    &source.filesystem,
                    &view.filesystem,
                    matches!(check, InputCheck::Source),
                    deadline,
                )?;
                self.recheck_source(deadline)?;
                self.verify_routes(deadline)?;
            }
        }
        Ok(())
    }
}

#[napi(object)]
#[derive(Clone)]
pub struct ManagedViewRecovery {
    pub anchor: String,
    pub tree: String,
    pub scratch: String,
}

#[napi(object)]
pub struct LiveProjectInput {
    pub root: String,
    pub identity: String,
    pub paths: Vec<String>,
}

#[napi(object)]
pub struct MacosManagedAdmissionRequest {
    pub image_path: String,
    pub mount_path: String,
    /// Exact BSD device obtained by the host from the owned attachment.
    pub mounted_device: String,
    /// Decimal values observed for the host-owned backing image and mount.
    pub image_identity: String,
    pub mount_identity: String,
    pub checkout: String,
    pub view: String,
    pub recovery: Option<ManagedViewRecovery>,
    pub live_project: Option<LiveProjectInput>,
    pub protected_paths: Vec<String>,
}

pub struct OpenManagedAdmission {
    request: MacosManagedAdmissionRequest,
    deadline: Instant,
}

/// Owns the descriptors for a single attachment. Only the CLI stores this handle.
pub struct ManagedAdmissionHandle(Arc<Mutex<Option<Admission>>>);

fn matches_identity(binding: Binding, expected: &str) -> bool {
    expected.len() <= 100
        && format!(
            "{}:{}:{}",
            binding.device,
            binding.inode,
            i128::from(binding.birth.0) * 1_000_000_000 + i128::from(binding.birth.1)
        ) == expected
}

fn is_mounted_device(device: &str) -> bool {
    device.len() <= 64
        && device.strip_prefix("/dev/disk").is_some_and(|suffix| {
            let mut parts = suffix.split('s');
            let digits =
                |part: &str| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit());
            parts.next().is_some_and(digits)
                && parts.next().is_some_and(digits)
                && parts.all(digits)
        })
}

fn capture(request: &MacosManagedAdmissionRequest, deadline: Instant) -> Result<Admission> {
    check_deadline(deadline)?;
    if request.protected_paths.is_empty()
        || request.protected_paths.len() > MAX_PROTECTED_PATHS
        || !is_mounted_device(&request.mounted_device)
    {
        return Err(refused());
    }
    let mount_parts = path_parts(&request.mount_path, true)?;
    let image_parts = path_parts(&request.image_path, true)?;
    let checkout_parts = path_parts(&request.checkout, false)?;
    let view_parts = path_parts(&request.view, false)?;
    if checkout_parts.starts_with(&view_parts) || view_parts.starts_with(&checkout_parts) {
        return Err(refused());
    }
    let uid = unsafe { libc::geteuid() };
    let mut graph = Graph::new()?;
    let image_name = image_parts.last().ok_or_else(refused)?;
    let image_parent = graph.open_path(0, &image_parts[..image_parts.len() - 1], deadline)?;
    let owner = graph.dirs[image_parent].binding;
    if owner.uid != uid || owner.mode & 0o7077 != 0 {
        return Err(refused());
    }
    let image_binding = graph
        .observe(image_parent, image_name, deadline)?
        .ok_or_else(refused)?;
    if !image_binding.is_regular()
        || image_binding.uid != uid
        || (image_binding.mode & 0o7077) != 0
        || !matches_identity(image_binding, &request.image_identity)
    {
        return Err(refused());
    }
    let image = open_at(&graph.dirs[image_parent].file, image_name, METADATA_FLAGS)?;
    let image_filesystem = filesystem(&image)?;
    if image_filesystem.flags & libc::MNT_IGNORE_OWNERSHIP as u32 != 0
        || graph.dirs[image_parent].filesystem != image_filesystem
    {
        return Err(refused());
    }
    let mount_index = graph.open_path(0, &mount_parts, deadline)?;
    let mounted = &graph.dirs[mount_index];
    let mount = DirectoryIdentity {
        device: mounted.binding.device,
        filesystem: mounted.filesystem.clone(),
    };
    if mount.filesystem.kind != b"apfs"
        || !matches_identity(mounted.binding, &request.mount_identity)
        || mount.filesystem.target != request.mount_path.as_bytes()
        || mount.filesystem.source != request.mounted_device.as_bytes()
        || mount.filesystem.flags & (libc::MNT_IGNORE_OWNERSHIP | libc::MNT_RDONLY) as u32 != 0
        || mount.device == image_binding.device
        || image_filesystem.id == mount.filesystem.id
    {
        return Err(refused());
    }

    let checkout_route =
        graph.open_project_route(mount_index, &checkout_parts, &mount, deadline)?;
    let view_route = if request.recovery.is_some() {
        if view_parts.len() != 2
            || !view_parts[0].as_bytes().starts_with(b".relavium-view-")
            || view_parts[1].as_c_str() != c"tree"
        {
            return Err(refused());
        }
        graph.open_project_route(mount_index, &view_parts[..1], &mount, deadline)?
    } else {
        graph.open_project_route(mount_index, &view_parts, &mount, deadline)?
    };
    let checkout_index = *checkout_route.last().ok_or_else(refused)?;
    let live_source = if let Some(live) = &request.live_project {
        if request.recovery.is_some() {
            return Err(refused());
        }
        let parts = path_parts(&live.root, true)?;
        if parts.starts_with(&mount_parts) || mount_parts.starts_with(&parts) {
            return Err(refused());
        }
        let mut source_graph = Graph::new()?;
        let root = source_graph.open_path(0, &parts, deadline)?;
        let source = &source_graph.dirs[root];
        if !matches_identity(source.binding, &live.identity)
            || source.binding.uid != uid
            || source.binding.mode & 0o7022 != 0
            || source.binding.device == mount.device
            || source.filesystem.id == mount.filesystem.id
            || source.filesystem.flags & libc::MNT_IGNORE_OWNERSHIP as u32 != 0
        {
            return Err(refused());
        }
        // The source root is a routing descriptor. Only its admitted children
        // are copied. Its host-local extended attributes stay on the original.
        if !matches!(crate::macos::capture_acl(source.file.as_raw_fd()), Ok(None)) {
            return Err(refused());
        }
        Some(LiveSource {
            graph: source_graph,
            root,
            paths: live.paths.clone(),
        })
    } else {
        None
    };
    let view_index = *view_route.last().ok_or_else(refused)?;
    let view_anchor = view_parts
        .len()
        .checked_sub(2)
        .filter(|&index| {
            index == 0
                && view_parts[index].as_bytes().starts_with(b".relavium-view-")
                && view_parts[index + 1].as_c_str() == c"tree"
        })
        .map(|index| view_route[index]);
    if let Some(expected) = &request.recovery {
        let anchor = graph.dirs[view_anchor.ok_or_else(refused)?].binding;
        if !matches_view_identity(anchor, &expected.anchor) {
            return Err(refused());
        }
    }
    let checkout = graph.dirs[checkout_index].binding;
    let view = graph.dirs[view_index].binding;
    // Comparing identities also covers alternate APFS case and normalization spellings.
    if checkout_route
        .iter()
        .any(|&index| graph.dirs[index].binding == view)
        || view_route
            .iter()
            .any(|&index| graph.dirs[index].binding == checkout)
        || view.mode & 0o7077 != 0
    {
        return Err(refused());
    }
    let mut private_routes = checkout_route;
    private_routes.extend(view_route);
    private_routes.push(mount_index);
    private_routes.sort_unstable();
    private_routes.dedup();
    for &index in &private_routes {
        let binding = graph.dirs[index].binding;
        if binding.uid != uid || binding.mode & 0o7022 != 0 {
            return Err(refused());
        }
    }
    private_routes.push(image_parent);
    let private_routes = private_routes
        .into_iter()
        .map(|index| {
            check_deadline(deadline)?;
            Ok((index, private_metadata(&graph.dirs[index].file)?))
        })
        .collect::<Result<_>>()?;
    for path in &request.protected_paths {
        graph.protect(&path_parts(path, true)?, &mount, deadline)?;
    }
    let image_metadata = private_metadata(&image)?;
    let scratch = view_anchor
        .filter(|_| request.recovery.is_none())
        .map(|index| {
            let anchor = &graph.dirs[index];
            LaunchDirectory::open(&anchor.file, c"scratch".to_owned(), &anchor.filesystem)
        })
        .transpose()?;
    if graph.dirs.len() + usize::from(scratch.is_some()) > MAX_DIRECTORIES {
        return Err(refused());
    }
    let lease = Admission {
        graph,
        image,
        image_binding,
        image_filesystem,
        image_metadata,
        private_routes,
        checkout: checkout_index,
        live_source,
        view: view_index,
        view_anchor,
        scratch,
        recovery: request.recovery.clone(),
        view_emptied: false,
        inputs: None,
        launch: None,
        custody_valid: true,
    };
    lease.recheck(deadline)?;
    lease.recheck_source(deadline)?;
    Ok(lease)
}

impl Task for OpenManagedAdmission {
    type Output = ManagedAdmissionHandle;
    type JsValue = External<ManagedAdmissionHandle>;

    fn compute(&mut self) -> Result<Self::Output> {
        Ok(ManagedAdmissionHandle(Arc::new(Mutex::new(Some(capture(
            &self.request,
            self.deadline,
        )?)))))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(External::new(output))
    }
}

#[napi]
pub fn macos_managed_admission_version() -> u32 {
    21
}

fn matches_view_identity(binding: Binding, identity: &str) -> bool {
    let nanos = i128::from(binding.birth.0) * 1_000_000_000 + i128::from(binding.birth.1);
    format!("{}:{}", binding.inode, nanos) == identity
}

struct ViewRemoval {
    device: libc::dev_t,
    uid: libc::uid_t,
    deadline: Instant,
    remaining: usize,
    max_depth: usize,
}

impl ViewRemoval {
    fn remove_contents(&mut self, folder: &File, depth: usize) -> Result<()> {
        if depth > self.max_depth {
            return Err(refused());
        }
        let binding = Binding::new(&file_stat(folder)?);
        if binding.device != self.device || binding.uid != self.uid || binding.flags != 0 {
            return Err(refused());
        }
        if binding.mode & 0o700 != 0o700
            && unsafe { libc::fchmod(folder.as_raw_fd(), (binding.mode & 0o777) | 0o700) } != 0
        {
            return Err(refused());
        }
        let mut entries = inputs::DirectoryStream::open(folder)?;
        let mut names = Vec::new();
        while let Some(name) = entries.next()? {
            check_deadline(self.deadline)?;
            if name.as_c_str() == c"." || name.as_c_str() == c".." {
                continue;
            }
            self.remaining = self.remaining.checked_sub(1).ok_or_else(refused)?;
            names.push(name);
        }
        drop(entries);
        for name in names {
            check_deadline(self.deadline)?;
            self.remove_entry(folder, &name, depth)?;
        }
        if !inputs::is_empty_directory(folder)? {
            return Err(refused());
        }
        Ok(())
    }

    fn remove_entry(&mut self, folder: &File, name: &CString, depth: usize) -> Result<()> {
        let observed = named_stat(folder, name)?.ok_or_else(refused)?;
        let mut expected = Binding::new(&observed);
        if expected.device != self.device || expected.uid != self.uid || expected.flags != 0 {
            return Err(refused());
        }
        let flags = if expected.is_directory() {
            let child = open_at(folder, name, DIR_FLAGS)?;
            if Binding::new(&file_stat(&child)?) != expected {
                return Err(refused());
            }
            self.remove_contents(&child, depth + 1)?;
            if expected.mode & 0o700 != 0o700 {
                expected.mode = (expected.mode & libc::S_IFMT) | (expected.mode & 0o777) | 0o700;
            }
            if Binding::new(&file_stat(&child)?) != expected {
                return Err(refused());
            }
            libc::AT_REMOVEDIR
        } else {
            if expected.is_regular() && observed.st_nlink != 1 {
                return Err(refused());
            }
            0
        };
        if entry(folder, name)? != Some(expected)
            || unsafe { libc::unlinkat(folder.as_raw_fd(), name.as_ptr(), flags) } != 0
        {
            return Err(refused());
        }
        Ok(())
    }
}

fn remove_bound_directory(
    parent: &File,
    name: &std::ffi::CStr,
    directory: &File,
    expected: Binding,
) -> Result<()> {
    if Binding::new(&file_stat(directory)?) != expected
        || entry(parent, &name.to_owned())? != Some(expected)
        || !inputs::is_empty_directory(directory)?
        || unsafe { libc::unlinkat(parent.as_raw_fd(), name.as_ptr(), libc::AT_REMOVEDIR) } != 0
    {
        return Err(refused());
    }
    Ok(())
}

fn clear_recovered_view(admission: &mut Admission, deadline: Instant, step: u32) -> Result<()> {
    let proof = admission.recovery.as_ref().ok_or_else(refused)?;
    let index = admission.view_anchor.ok_or_else(refused)?;
    let anchor = &admission.graph.dirs[index];
    let ((parent, name), _) = admission
        .graph
        .routes
        .iter()
        .find(|(_, route)| route.directory == Some(index))
        .ok_or_else(refused)?;
    let parent = &admission.graph.dirs[*parent].file;
    let mut entries = inputs::DirectoryStream::open(&anchor.file)?;
    let mut children = Vec::with_capacity(2);
    while let Some(name) = entries.next()? {
        check_deadline(deadline)?;
        let expected = match name.as_c_str() {
            name if name == c"." || name == c".." => continue,
            name if name == c"tree" => &proof.tree,
            name if name == c"scratch" => &proof.scratch,
            _ => return Err(refused()),
        };
        if step == 2 || children.len() == 2 {
            return Err(refused());
        }
        let child = LaunchDirectory::open(&anchor.file, name, &anchor.filesystem)?;
        if !matches_view_identity(child.binding, expected) {
            return Err(refused());
        }
        children.push(child);
    }
    drop(entries);
    let max_depth = MAX_DIRECTORIES
        .checked_sub(admission.graph.dirs.len() + 3)
        .ok_or_else(refused)?;
    for child in children {
        child.verify(&anchor.file)?;
        let mut cleanup = ViewRemoval {
            device: anchor.binding.device,
            uid: anchor.binding.uid,
            deadline,
            remaining: 8256,
            max_depth: max_depth.min(24),
        };
        cleanup.remove_contents(&child.file, 0)?;
        remove_bound_directory(&anchor.file, &child.name, &child.file, child.binding)?;
    }
    if step == 1 {
        if !inputs::is_empty_directory(&anchor.file)? {
            return Err(refused());
        }
        return admission.verify_routes(deadline);
    }
    remove_bound_directory(parent, name, &anchor.file, anchor.binding)?;
    if entry(parent, name)?.is_some() {
        return Err(refused());
    }
    admission.custody_valid = false;
    Ok(())
}

pub struct ClearManagedView {
    held: Arc<Mutex<Option<Admission>>>,
    scratch_only: bool,
    recovery_step: u32,
    deadline: Instant,
}

impl Task for ClearManagedView {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut guard = self.held.try_lock().map_err(|_| refused())?;
        let admission = guard.as_mut().ok_or_else(refused)?;
        if admission.launch.is_some() {
            return Err(refused());
        }
        admission.verify_routes(self.deadline)?;
        if admission.recovery.is_some() {
            if self.scratch_only || self.recovery_step > 2 {
                return Err(refused());
            }
            clear_recovered_view(admission, self.deadline, self.recovery_step)?;
            return Ok(true);
        }
        if self.recovery_step > 2 || (self.scratch_only && self.recovery_step != 0) {
            return Err(refused());
        }
        let index = admission.view_anchor.ok_or_else(refused)?;
        let anchor = &admission.graph.dirs[index];
        if self.recovery_step == 2 {
            if !admission.view_emptied {
                return Err(refused());
            }
            let ((parent, name), _) = admission
                .graph
                .routes
                .iter()
                .find(|(_, route)| route.directory == Some(index))
                .ok_or_else(refused)?;
            let parent = &admission.graph.dirs[*parent].file;
            remove_bound_directory(parent, name, &anchor.file, anchor.binding)?;
            if entry(parent, name)?.is_some() {
                return Err(refused());
            }
            admission.custody_valid = false;
            return Ok(true);
        }
        if admission.view_emptied {
            if self.recovery_step == 1 && inputs::is_empty_directory(&anchor.file)? {
                return Ok(true);
            }
            return Err(refused());
        }
        let max_depth = MAX_DIRECTORIES
            .checked_sub(admission.graph.dirs.len() + 2)
            .ok_or_else(refused)?;
        let mut cleanup = ViewRemoval {
            device: anchor.binding.device,
            uid: anchor.binding.uid,
            deadline: self.deadline,
            remaining: 8192,
            max_depth: max_depth.min(24),
        };
        let scratch = admission.scratch.as_ref().ok_or_else(refused)?;
        scratch.verify(&anchor.file)?;
        cleanup.remove_contents(&scratch.file, 0)?;
        scratch.verify(&anchor.file)?;
        if self.scratch_only {
            admission.verify_routes(self.deadline)?;
        } else {
            let ((parent, name), _) = admission
                .graph
                .routes
                .iter()
                .find(|(_, route)| route.directory == Some(index))
                .ok_or_else(refused)?;
            let view = &admission.graph.dirs[admission.view];
            cleanup.remaining = 8256;
            cleanup.remove_contents(&view.file, 0)?;
            remove_bound_directory(&anchor.file, &scratch.name, &scratch.file, scratch.binding)?;
            remove_bound_directory(&anchor.file, c"tree", &view.file, view.binding)?;
            if self.recovery_step == 1 {
                if !inputs::is_empty_directory(&anchor.file)? {
                    return Err(refused());
                }
                let route = admission
                    .graph
                    .routes
                    .get_mut(&(index, c"tree".to_owned()))
                    .ok_or_else(refused)?;
                if route.directory != Some(admission.view) {
                    return Err(refused());
                }
                route.expected = None;
                route.directory = None;
                admission
                    .private_routes
                    .retain(|(index, _)| *index != admission.view);
                admission.scratch = None;
                admission.inputs = None;
                admission.view_emptied = true;
                return admission.verify_routes(self.deadline).map(|()| true);
            }
            remove_bound_directory(
                &admission.graph.dirs[*parent].file,
                name,
                &anchor.file,
                anchor.binding,
            )?;
            if entry(&admission.graph.dirs[*parent].file, name)?.is_some() {
                return Err(refused());
            }
            admission.custody_valid = false;
        }
        Ok(true)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn clear_macos_managed_view(
    handle: External<ManagedAdmissionHandle>,
    scratch_only: bool,
    recovery_step: Option<u32>,
) -> AsyncTask<ClearManagedView> {
    AsyncTask::new(ClearManagedView {
        held: Arc::clone(&handle.0),
        scratch_only,
        recovery_step: recovery_step.unwrap_or(0),
        deadline: Instant::now() + MAX_WORK_TIME,
    })
}

pub struct PrepareManagedLaunch {
    held: Arc<Mutex<Option<Admission>>>,
    cwd: String,
    executable: String,
    node: bool,
    deadline: Instant,
}

impl Task for PrepareManagedLaunch {
    type Output = ManagedLaunchReceipt;
    type JsValue = ManagedLaunchReceipt;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut guard = self.held.try_lock().map_err(|_| refused())?;
        let admission = guard.as_mut().ok_or_else(refused)?;
        if admission.recovery.is_some() || admission.launch.is_some() || admission.inputs.is_none()
        {
            return Err(refused());
        }
        admission.verify_routes(self.deadline)?;
        let view = &admission.graph.dirs[admission.view];
        let scratch = admission.scratch.as_ref().ok_or_else(refused)?;
        if scratch.binding.mode & 0o7077 != 0 || !inputs::is_empty_directory(&scratch.file)? {
            return Err(refused());
        }
        let parts = if self.cwd.is_empty() {
            Vec::new()
        } else {
            path_parts(&self.cwd, false)?
        };
        if admission.graph.dirs.len() + parts.len() + 3 > MAX_DIRECTORIES + 1 {
            return Err(refused());
        }
        let mut cwd: Vec<LaunchDirectory> = Vec::with_capacity(parts.len());
        for name in parts {
            check_deadline(self.deadline)?;
            let parent = cwd.last().map_or(&view.file, |item| &item.file);
            cwd.push(LaunchDirectory::open(parent, name, &view.filesystem)?);
        }
        let executable = CString::new(self.executable.as_bytes()).map_err(|_| refused())?;
        if self.node {
            path_parts(&self.executable, true)?;
        }
        let runtime = ManagedLaunch::runtime(&executable, self.node)?;
        let executable_binding = Binding::new(&file_stat(&runtime)?);
        let runtime_route = if admission.live_source.is_some() && self.node {
            Some(node_runtime_route(
                &self.executable,
                &runtime,
                executable_binding,
                self.deadline,
            )?)
        } else {
            None
        };
        let runtime_version = writer_target_receipt(&runtime)?;
        let node = if self.node {
            check_node_libraries(&runtime)?;
            Some(checkout_process::SigningIdentity::read_matching(
                &executable,
                Some(OFFICIAL_NODE_SIGNATURE),
            )?)
        } else {
            None
        };
        let receipt = ManagedLaunchReceipt {
            cwd: child_stamp(cwd.last().map_or(view.binding, |item| item.binding)),
            scratch: child_stamp(scratch.binding),
            executable: child_stamp(executable_binding),
        };
        let launch = ManagedLaunch {
            cwd,
            runtime,
            executable,
            runtime_version,
            runtime_route,
            node,
        };
        launch.verify(admission, self.deadline)?;
        admission.verify_routes(self.deadline)?;
        admission.launch = Some(launch);
        Ok(receipt)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn prepare_macos_managed_launch(
    handle: External<ManagedAdmissionHandle>,
    cwd: String,
    executable: String,
    node: bool,
    remaining_ms: u32,
) -> AsyncTask<PrepareManagedLaunch> {
    AsyncTask::new(PrepareManagedLaunch {
        held: Arc::clone(&handle.0),
        cwd,
        executable,
        node,
        deadline: Instant::now()
            + MAX_WORK_TIME.min(Duration::from_millis(u64::from(remaining_ms))),
    })
}

pub struct RecheckManagedLaunch {
    held: Arc<Mutex<Option<Admission>>>,
    deadline: Instant,
}

impl Task for RecheckManagedLaunch {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        let guard = self.held.try_lock().map_err(|_| refused())?;
        let admission = guard.as_ref().ok_or_else(refused)?;
        Ok(admission.recheck(self.deadline).is_ok()
            && admission
                .launch
                .as_ref()
                .is_some_and(|launch| launch.verify(admission, self.deadline).is_ok()))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn recheck_macos_managed_launch(
    handle: External<ManagedAdmissionHandle>,
    remaining_ms: u32,
) -> AsyncTask<RecheckManagedLaunch> {
    AsyncTask::new(RecheckManagedLaunch {
        held: Arc::clone(&handle.0),
        deadline: Instant::now()
            + MAX_WORK_TIME.min(Duration::from_millis(u64::from(remaining_ms))),
    })
}

pub struct VerifyManagedWorkload {
    held: Arc<Mutex<Option<Admission>>>,
    pid: libc::pid_t,
    deadline: Instant,
}

impl Task for VerifyManagedWorkload {
    type Output = Option<String>;
    type JsValue = Option<String>;

    fn compute(&mut self) -> Result<Self::Output> {
        let guard = self.held.try_lock().map_err(|_| refused())?;
        let admission = guard.as_ref().ok_or_else(refused)?;
        let launch = admission.launch.as_ref().ok_or_else(refused)?;
        let node = launch.node.as_ref().ok_or_else(refused)?;
        check_deadline(self.deadline)?;
        if self.pid <= 1
            || unsafe { libc::getpgid(self.pid) } != self.pid
            || unsafe { libc::getsid(self.pid) } != self.pid
        {
            return Ok(None);
        }
        let uid = unsafe { libc::geteuid() };
        let start = image_owner::process_start_stamp(self.pid, uid).ok_or_else(refused)?;
        launch.verify_runtime(self.deadline)?;
        node.verify_matching(self.pid, &launch.executable, OFFICIAL_NODE_SIGNATURE)?;
        let view = &admission.graph.dirs[admission.view];
        let directory = launch.cwd.last().map_or(&view.file, |item| &item.file);
        checkout_process::verify_directory(self.pid, directory)?;
        launch.verify_runtime(self.deadline)?;
        check_deadline(self.deadline)?;
        if image_owner::process_start_stamp(self.pid, uid) != Some(start) {
            return Ok(None);
        }
        Ok(Some(format!("{}:{}:{}", self.pid, start.0, start.1)))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn verify_macos_managed_workload(
    handle: External<ManagedAdmissionHandle>,
    pid: i32,
    remaining_ms: u32,
) -> AsyncTask<VerifyManagedWorkload> {
    AsyncTask::new(VerifyManagedWorkload {
        held: Arc::clone(&handle.0),
        pid,
        deadline: Instant::now()
            + MAX_WORK_TIME.min(Duration::from_millis(u64::from(remaining_ms))),
    })
}

#[napi]
pub fn release_macos_managed_launch(handle: External<ManagedAdmissionHandle>) -> bool {
    if let Ok(mut guard) = handle.0.try_lock() {
        if let Some(admission) = guard.as_mut() {
            return admission.launch.take().is_some();
        }
    }
    false
}

pub struct ReadManagedOutputs {
    held: Arc<Mutex<Option<Admission>>>,
    deadline: Instant,
}

impl Task for ReadManagedOutputs {
    type Output = Vec<inputs::ManagedOutput>;
    type JsValue = Vec<inputs::ManagedOutput>;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut guard = self.held.try_lock().map_err(|_| refused())?;
        let admission = guard.as_mut().ok_or_else(refused)?;
        if admission.launch.is_some() {
            return Err(refused());
        }
        admission.verify_routes(self.deadline)?;
        admission.recheck_source(self.deadline)?;
        let source = admission.source();
        let view = &admission.graph.dirs[admission.view];
        let outputs = admission.inputs.as_ref().ok_or_else(refused)?.outputs(
            &source.file,
            &view.file,
            &source.filesystem,
            &view.filesystem,
            self.deadline,
        )?;
        admission.recheck_source(self.deadline)?;
        admission.verify_routes(self.deadline)?;
        Ok(outputs)
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn read_macos_managed_outputs(
    handle: External<ManagedAdmissionHandle>,
    remaining_ms: u32,
) -> AsyncTask<ReadManagedOutputs> {
    AsyncTask::new(ReadManagedOutputs {
        held: Arc::clone(&handle.0),
        deadline: Instant::now()
            + MAX_WORK_TIME.min(Duration::from_millis(u64::from(remaining_ms))),
    })
}

#[napi]
pub fn supports_macos_managed_checkout() -> bool {
    checkout_process::available()
}

#[napi]
pub fn open_macos_managed_admission(
    request: MacosManagedAdmissionRequest,
) -> AsyncTask<OpenManagedAdmission> {
    AsyncTask::new(OpenManagedAdmission {
        request,
        deadline: Instant::now() + MAX_WORK_TIME,
    })
}

pub struct RecheckManagedAdmission {
    held: Arc<Mutex<Option<Admission>>>,
    deadline: Instant,
    inputs: Option<InputCheck>,
}

#[derive(Clone, Copy)]
enum InputCheck {
    Prepare,
    Both,
    Source,
}

impl Task for RecheckManagedAdmission {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        Ok(self.held.try_lock().ok().is_some_and(|mut held| {
            let Some(admission) = held.as_mut() else {
                return false;
            };
            if let Some(check) = self.inputs {
                if admission.recovery.is_some() || admission.view_emptied {
                    return false;
                }
                if admission.check_inputs(check, self.deadline).is_err() {
                    admission.inputs = None;
                    return false;
                }
                return true;
            }
            admission.verify_routes(self.deadline).is_ok()
        }))
    }

    fn resolve(&mut self, _env: Env, valid: Self::Output) -> Result<Self::JsValue> {
        Ok(valid)
    }
}

#[napi]
pub fn recheck_macos_managed_admission(
    handle: External<ManagedAdmissionHandle>,
) -> AsyncTask<RecheckManagedAdmission> {
    AsyncTask::new(RecheckManagedAdmission {
        held: Arc::clone(&handle.0),
        deadline: Instant::now() + MAX_WORK_TIME,
        inputs: None,
    })
}

#[napi]
pub fn check_macos_managed_inputs(
    handle: External<ManagedAdmissionHandle>,
    phase: u32,
    remaining_ms: Option<u32>,
) -> Result<AsyncTask<RecheckManagedAdmission>> {
    let inputs = match phase {
        0 => InputCheck::Prepare,
        1 => InputCheck::Both,
        2 => InputCheck::Source,
        _ => return Err(refused()),
    };
    Ok(AsyncTask::new(RecheckManagedAdmission {
        held: Arc::clone(&handle.0),
        deadline: Instant::now()
            + remaining_ms.map_or(MAX_WORK_TIME, |time| {
                MAX_WORK_TIME.min(Duration::from_millis(u64::from(time)))
            }),
        inputs: Some(inputs),
    }))
}

#[napi]
pub fn release_macos_managed_admission(handle: External<ManagedAdmissionHandle>) -> bool {
    match handle.0.try_lock() {
        Ok(mut held) => {
            held.take();
            true
        }
        Err(_) => false,
    }
}

#[cfg(test)]
mod node_setup_tests {
    use super::*;

    #[test]
    fn installation_and_thin_mach_header_match_the_native_target() {
        let mut header = [0; 32];
        let (name, cpu, other) = if cfg!(target_arch = "aarch64") {
            ("arm64", 0x0100_000cu32, 0x0100_0007u32)
        } else {
            ("x64", 0x0100_0007u32, 0x0100_000cu32)
        };
        assert_eq!(macos_test_runtime_architecture().unwrap(), name);
        header[..4].copy_from_slice(&0xfeed_facfu32.to_le_bytes());
        header[4..8].copy_from_slice(&cpu.to_le_bytes());
        assert!(matches_node_target(&header).unwrap());
        header[4..8].copy_from_slice(&other.to_le_bytes());
        assert!(!matches_node_target(&header).unwrap());
        header[..4].copy_from_slice(&0xcafe_babeu32.to_be_bytes());
        assert!(!matches_node_target(&header).unwrap());
    }

    #[test]
    fn diagnostic_is_async_and_rejects_expired_or_noncanonical_inputs() {
        // The JS host awaits a worker. Keeping the export asynchronous lets the
        // popup handle cancellation while the native task checks its deadline.
        let _: fn(String, String, u32) -> AsyncTask<CheckNodeRuntime> = check_macos_node_runtime;
        for (executable, deadline) in [
            ("/usr/bin/true", Instant::now()),
            ("relative/node", Instant::now() + MAX_WORK_TIME),
            ("/tmp/../node", Instant::now() + MAX_WORK_TIME),
        ] {
            let mut check = CheckNodeRuntime {
                executable: executable.into(),
                image: "/unread/node".into(),
                deadline,
            };
            assert!(check.compute().is_err());
        }
    }

    #[test]
    fn private_copy_transition_requires_the_right_directory_and_direction() {
        let root = "/Users/example/Library/Application Support/Relavium/Test Runtimes/22.24.0";
        let id = "01234567-89ab-cdef-0123-456789abcdef";
        for (parent, name, publish) in [
            ("/Users/example", format!(".stage-{id}"), true),
            (root, format!(".removing-{id}"), true),
            (root, format!(".stage-{id}"), false),
            (root, ".stage-subdir/other".into(), true),
        ] {
            assert!(move_macos_test_runtime(parent.into(), name, String::new(), publish).is_err());
        }
    }
}
