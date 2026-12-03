//! Host-private descriptor admission for an already attached managed APFS image.
use std::collections::HashMap;
use std::ffi::CString;
use std::fs::File;
use std::io;
use std::mem::MaybeUninit;
use std::os::fd::{AsRawFd, FromRawFd};
use std::sync::Mutex;

use napi::bindgen_prelude::{AsyncTask, External};
use napi::{Env, Error, Result, Status, Task};
use napi_derive::napi;

const MAX_PATH: usize = 4096;
const MAX_DEPTH: usize = 32;
const MAX_DIRECTORIES: usize = 128;
const MAX_PROTECTED_PATHS: usize = 128;
const MAX_ROUTES: usize = 512;
const DIR_FLAGS: libc::c_int =
    libc::O_RDONLY | libc::O_CLOEXEC | libc::O_DIRECTORY | libc::O_NOFOLLOW;
const METADATA_FLAGS: libc::c_int = libc::O_EVTONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW;

fn refused() -> Error {
    Error::new(Status::GenericFailure, "managed macOS admission refused")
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

fn entry(parent: &File, name: &CString) -> Result<Option<Binding>> {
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
        Ok(Some(Binding::new(&unsafe { result.assume_init() })))
    } else if io::Error::last_os_error().raw_os_error() == Some(libc::ENOENT) {
        Ok(None)
    } else {
        Err(refused())
    }
}

fn open_at(parent: &File, name: &CString, flags: libc::c_int) -> Result<File> {
    let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
    if fd < 0 {
        return Err(refused());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

#[derive(PartialEq, Eq)]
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
        Ok(Self {
            dirs: vec![Directory { file, binding }],
            routes: HashMap::new(),
        })
    }

    fn observe(&mut self, parent: usize, name: &CString) -> Result<Option<Binding>> {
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

    fn open_directory(&mut self, parent: usize, name: &CString) -> Result<usize> {
        let observed = self.observe(parent, name)?.ok_or_else(refused)?;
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
        let index = self.dirs.len();
        self.dirs.push(Directory {
            file,
            binding: observed,
        });
        route.directory = Some(index);
        Ok(index)
    }

    fn open_path(&mut self, anchor: usize, names: &[CString]) -> Result<usize> {
        names
            .iter()
            .try_fold(anchor, |parent, name| self.open_directory(parent, name))
    }

    fn recheck(&self) -> Result<()> {
        for directory in &self.dirs {
            if Binding::new(&file_stat(&directory.file)?) != directory.binding {
                return Err(refused());
            }
        }
        for ((parent, name), route) in &self.routes {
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
    ) -> Result<Vec<usize>> {
        let mut ancestors = Vec::with_capacity(names.len());
        let mut parent = anchor;
        for name in names {
            parent = self.open_directory(parent, name)?;
            let directory = &self.dirs[parent];
            if directory.binding.device != mount.device
                || filesystem(&directory.file)? != mount.filesystem
            {
                return Err(refused());
            }
            ancestors.push(parent);
        }
        Ok(ancestors)
    }

    fn protect(&mut self, names: &[CString], project: &DirectoryIdentity) -> Result<usize> {
        let mut parent = 0;
        for (index, name) in names.iter().enumerate() {
            let current = self.observe(parent, name)?;
            if let Some(current) = current {
                if current.device == project.device {
                    return Err(refused());
                }
                if current.is_directory() {
                    parent = self.open_directory(parent, name)?;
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
        Ok(parent)
    }
}

struct DirectoryIdentity {
    device: libc::dev_t,
    filesystem: Filesystem,
}

struct Admission {
    graph: Graph,
    image: File,
    image_binding: Binding,
    mount_index: usize,
    mount: DirectoryIdentity,
    protected: HashMap<usize, Filesystem>,
}

impl Admission {
    fn recheck(&self) -> Result<()> {
        self.graph.recheck()?;
        let current = file_stat(&self.image)?;
        if Binding::new(&current) != self.image_binding || current.st_nlink != 1 {
            return Err(refused());
        }
        let mounted = &self.graph.dirs[self.mount_index];
        if filesystem(&mounted.file)? != self.mount.filesystem {
            return Err(refused());
        }
        for (&index, expected) in &self.protected {
            if filesystem(&self.graph.dirs[index].file)? != *expected {
                return Err(refused());
            }
        }
        Ok(())
    }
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
    pub protected_paths: Vec<String>,
}

pub struct OpenManagedAdmission {
    request: MacosManagedAdmissionRequest,
}

/// Owns the descriptors for a single attachment. Only the CLI stores this handle.
pub struct ManagedAdmissionHandle(Mutex<Option<Admission>>);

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

fn capture(request: &MacosManagedAdmissionRequest) -> Result<Admission> {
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
    let image_parent = graph.open_path(0, &image_parts[..image_parts.len() - 1])?;
    let image_binding = graph
        .observe(image_parent, image_name)?
        .ok_or_else(refused)?;
    if !image_binding.is_regular()
        || image_binding.uid != uid
        || (image_binding.mode & 0o7077) != 0
        || !matches_identity(image_binding, &request.image_identity)
    {
        return Err(refused());
    }
    let image = open_at(&graph.dirs[image_parent].file, image_name, METADATA_FLAGS)?;
    let mount_index = graph.open_path(0, &mount_parts)?;
    let mounted = &graph.dirs[mount_index];
    let mount = DirectoryIdentity {
        device: mounted.binding.device,
        filesystem: filesystem(&mounted.file)?,
    };
    if mount.filesystem.kind != b"apfs"
        || !matches_identity(mounted.binding, &request.mount_identity)
        || mount.filesystem.target != request.mount_path.as_bytes()
        || mount.filesystem.source != request.mounted_device.as_bytes()
        || mount.filesystem.flags & (libc::MNT_IGNORE_OWNERSHIP | libc::MNT_RDONLY) as u32 != 0
        || mount.device == image_binding.device
        || filesystem(&graph.dirs[image_parent].file)?.id == mount.filesystem.id
    {
        return Err(refused());
    }

    let checkout_route = graph.open_project_route(mount_index, &checkout_parts, &mount)?;
    let view_route = graph.open_project_route(mount_index, &view_parts, &mount)?;
    let checkout = graph.dirs[*checkout_route.last().ok_or_else(refused)?].binding;
    let view = graph.dirs[*view_route.last().ok_or_else(refused)?].binding;
    // Comparing identities also covers alternate APFS case and normalization spellings.
    if checkout_route
        .iter()
        .any(|&index| graph.dirs[index].binding == view)
        || view_route
            .iter()
            .any(|&index| graph.dirs[index].binding == checkout)
        || checkout.uid != uid
        || checkout.mode & 0o7022 != 0
        || view.uid != uid
        || view.mode & 0o7077 != 0
    {
        return Err(refused());
    }
    let mut protected = HashMap::new();
    for path in &request.protected_paths {
        let index = graph.protect(&path_parts(path, true)?, &mount)?;
        if let std::collections::hash_map::Entry::Vacant(slot) = protected.entry(index) {
            let directory = &graph.dirs[index];
            let observed = filesystem(&directory.file)?;
            if directory.binding.device == mount.device || observed.id == mount.filesystem.id {
                return Err(refused());
            }
            slot.insert(observed);
        }
    }
    let lease = Admission {
        graph,
        image,
        image_binding,
        mount_index,
        mount,
        protected,
    };
    lease.recheck()?;
    Ok(lease)
}

impl Task for OpenManagedAdmission {
    type Output = ManagedAdmissionHandle;
    type JsValue = External<ManagedAdmissionHandle>;

    fn compute(&mut self) -> Result<Self::Output> {
        Ok(ManagedAdmissionHandle(Mutex::new(Some(capture(
            &self.request,
        )?))))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(External::new(output))
    }
}

#[napi]
pub fn open_macos_managed_admission(
    request: MacosManagedAdmissionRequest,
) -> AsyncTask<OpenManagedAdmission> {
    AsyncTask::new(OpenManagedAdmission { request })
}

#[napi]
pub fn recheck_macos_managed_admission(handle: External<ManagedAdmissionHandle>) -> bool {
    handle.0.try_lock().ok().is_some_and(|held| {
        held.as_ref()
            .is_some_and(|admission| admission.recheck().is_ok())
    })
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
