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

struct Admission {
    graph: Graph,
    image: File,
    image_binding: Binding,
    image_filesystem: Filesystem,
    image_metadata: Option<Vec<u8>>,
    private_routes: Vec<(usize, Option<Vec<u8>>)>,
    checkout: usize,
    view: usize,
    inputs: Option<inputs::Receipt>,
    custody_valid: bool,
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

    fn check_inputs(&mut self, check: InputCheck, deadline: Instant) -> Result<()> {
        self.verify_routes(deadline)?;
        let source = &self.graph.dirs[self.checkout].file;
        let view = &self.graph.dirs[self.view].file;
        let volume = &self.graph.dirs[self.checkout].filesystem;
        match check {
            InputCheck::Prepare => {
                self.inputs = None;
                let descriptors = MAX_DIRECTORIES - self.graph.dirs.len();
                let proof = inputs::Receipt::capture(source, view, volume, descriptors, deadline)?;
                self.verify_routes(deadline)?;
                self.inputs = Some(proof);
            }
            InputCheck::Both | InputCheck::Source => {
                self.inputs.as_ref().ok_or_else(refused)?.verify(
                    source,
                    view,
                    volume,
                    matches!(check, InputCheck::Source),
                    deadline,
                )?;
                self.verify_routes(deadline)?;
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
    let view_route = graph.open_project_route(mount_index, &view_parts, &mount, deadline)?;
    let checkout_index = *checkout_route.last().ok_or_else(refused)?;
    let view_index = *view_route.last().ok_or_else(refused)?;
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
    let lease = Admission {
        graph,
        image,
        image_binding,
        image_filesystem,
        image_metadata,
        private_routes,
        checkout: checkout_index,
        view: view_index,
        inputs: None,
        custody_valid: true,
    };
    lease.recheck(deadline)?;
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
    14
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
        admission.verify_routes(self.deadline)?;
        let source = &admission.graph.dirs[admission.checkout];
        let view = &admission.graph.dirs[admission.view];
        let outputs = admission.inputs.as_ref().ok_or_else(refused)?.outputs(
            &source.file,
            &view.file,
            &source.filesystem,
            self.deadline,
        )?;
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
) -> AsyncTask<ReadManagedOutputs> {
    AsyncTask::new(ReadManagedOutputs {
        held: Arc::clone(&handle.0),
        deadline: Instant::now() + MAX_WORK_TIME,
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
) -> Result<AsyncTask<RecheckManagedAdmission>> {
    let inputs = match phase {
        0 => InputCheck::Prepare,
        1 => InputCheck::Both,
        2 => InputCheck::Source,
        _ => return Err(refused()),
    };
    Ok(AsyncTask::new(RecheckManagedAdmission {
        held: Arc::clone(&handle.0),
        deadline: Instant::now() + MAX_WORK_TIME,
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
