//! Candidate non-forced teardown for an enrolled, locally attached sparse APFS image.
use std::ffi::CStr;

use super::project_lease::{verify_private_route, ProjectLeaseHandle};
use super::*;

// Darwin SDK <sys/disk.h>: _IO('d', 21). No payload, force, or retry.
const DISK_EJECT: libc::c_ulong = 0x2000_6415;

#[link(name = "IOKit", kind = "framework")]
extern "C" {
    fn IOBSDNameMatching(port: u32, options: u32, name: *const libc::c_char) -> *mut libc::c_void;
    fn IORegistryEntryIDMatching(identifier: u64) -> *mut libc::c_void;
    fn IOServiceGetMatchingServices(
        port: u32,
        matching: *mut libc::c_void,
        iterator: *mut u32,
    ) -> i32;
    fn IOIteratorNext(iterator: u32) -> u32;
    fn IOIteratorIsValid(iterator: u32) -> u32;
    fn IOObjectConformsTo(object: u32, class: *const libc::c_char) -> u32;
    fn IORegistryEntryGetRegistryEntryID(object: u32, identifier: *mut u64) -> i32;
    fn IORegistryEntryGetParentEntry(
        object: u32,
        plane: *const libc::c_char,
        parent: *mut u32,
    ) -> i32;
    fn IORegistryEntryCreateCFProperty(
        object: u32,
        key: *const libc::c_void,
        alloc: *const libc::c_void,
        options: u32,
    ) -> *const libc::c_void;
    fn IOObjectRelease(object: u32) -> i32;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFStringCreateWithCString(
        alloc: *const libc::c_void,
        value: *const libc::c_char,
        encoding: u32,
    ) -> *const libc::c_void;
    fn CFGetTypeID(value: *const libc::c_void) -> usize;
    fn CFNumberGetTypeID() -> usize;
    fn CFNumberGetValue(number: *const libc::c_void, kind: isize, value: *mut libc::c_void) -> u8;
    fn CFDataGetTypeID() -> usize;
    fn CFDataGetLength(data: *const libc::c_void) -> isize;
    fn CFDataGetBytePtr(data: *const libc::c_void) -> *const u8;
    fn CFRelease(object: *const libc::c_void);
}

struct CfObject(*const libc::c_void);

impl CfObject {
    fn owned(pointer: *const libc::c_void) -> Result<Self> {
        if pointer.is_null() {
            return Err(refused());
        }
        Ok(Self(pointer))
    }
}

impl Drop for CfObject {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) };
    }
}

struct Service(u32);

impl Drop for Service {
    fn drop(&mut self) {
        unsafe { IOObjectRelease(self.0) };
    }
}

struct DeviceRoute {
    path: CString,
    name: CString,
}

impl DeviceRoute {
    fn new(path: &str) -> Result<Self> {
        let name = path.strip_prefix("/dev/disk").ok_or_else(refused)?;
        if path.len() > 64
            || !name.split('s').all(|part| {
                !part.is_empty()
                    && part.len() <= 10
                    && part.bytes().all(|byte| byte.is_ascii_digit())
            })
        {
            return Err(refused());
        }
        Ok(Self {
            path: CString::new(path).map_err(|_| refused())?,
            name: CString::new(&path[5..]).map_err(|_| refused())?,
        })
    }

    fn stat(&self) -> Result<Option<libc::stat>> {
        let mut stat = MaybeUninit::<libc::stat>::uninit();
        if unsafe { libc::lstat(self.path.as_ptr(), stat.as_mut_ptr()) } == 0 {
            Ok(Some(unsafe { stat.assume_init() }))
        } else if io::Error::last_os_error().raw_os_error() == Some(libc::ENOENT) {
            Ok(None)
        } else {
            Err(refused())
        }
    }
}

fn valid_boot_identifier(text: &str) -> bool {
    text.len() == 36
        && text.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        })
}

fn boot_identifier() -> Result<String> {
    let mut bytes = [0u8; 64];
    let mut length = bytes.len();
    if unsafe {
        libc::sysctlbyname(
            c"kern.bootsessionuuid".as_ptr(),
            bytes.as_mut_ptr().cast(),
            &mut length,
            std::ptr::null_mut(),
            0,
        )
    } != 0
        || length > bytes.len()
    {
        return Err(refused());
    }
    let value = CStr::from_bytes_with_nul(&bytes[..length]).map_err(|_| refused())?;
    let text = value.to_str().map_err(|_| refused())?;
    if !valid_boot_identifier(text) {
        return Err(refused());
    }
    Ok(text.to_owned())
}

#[napi]
pub fn read_macos_managed_boot() -> Result<String> {
    boot_identifier()
}

pub struct VerifyOriginalMedia {
    identity: String,
    helper: String,
    prior_boot_only: bool,
}

fn unique_service(matching: *mut libc::c_void) -> Result<Option<Service>> {
    if matching.is_null() {
        return Err(refused());
    }
    let mut iterator = 0;
    if unsafe { IOServiceGetMatchingServices(0, matching, &mut iterator) } != 0 {
        return Err(refused());
    }
    if iterator == 0 {
        return Ok(None);
    }
    let iterator = Service(iterator);
    let matched = unsafe { IOIteratorNext(iterator.0) };
    if matched != 0 {
        let matched = Service(matched);
        let duplicate = unsafe { IOIteratorNext(iterator.0) };
        if duplicate != 0 {
            drop(Service(duplicate));
            return Err(refused());
        }
        if unsafe { IOIteratorIsValid(iterator.0) } == 0 {
            return Err(refused());
        }
        return Ok(Some(matched));
    }
    if unsafe { IOIteratorIsValid(iterator.0) } == 0 {
        return Err(refused());
    }
    Ok(None)
}

fn service_absent(number: u64) -> Result<bool> {
    Ok(unique_service(unsafe { IORegistryEntryIDMatching(number) })?.is_none())
}

impl Task for VerifyOriginalMedia {
    type Output = bool;
    type JsValue = bool;
    fn compute(&mut self) -> Result<Self::Output> {
        let mut ids = self.identity.split(':');
        let boot = ids.next().ok_or_else(refused)?;
        let mut expected = [0; 3];
        for value in &mut expected {
            *value = ids
                .next()
                .and_then(|text| text.parse::<u64>().ok())
                .filter(|value| *value != 0)
                .ok_or_else(refused)?;
        }
        if ids.next().is_some() || !valid_boot_identifier(boot) {
            return Err(refused());
        }
        if !boot.eq_ignore_ascii_case(&boot_identifier()?) {
            return Ok(true);
        }
        if self.prior_boot_only {
            return Ok(false);
        }
        for value in expected {
            if !service_absent(value)? {
                return Ok(false);
            }
        }
        Ok(image_owner::helper_exited(&self.helper) == Some(true))
    }
    fn resolve(&mut self, _env: Env, absent: Self::Output) -> Result<Self::JsValue> {
        Ok(absent)
    }
}

#[napi]
pub fn macos_managed_media_absent(
    identity: String,
    helper: String,
    prior_boot_only: bool,
) -> AsyncTask<VerifyOriginalMedia> {
    AsyncTask::new(VerifyOriginalMedia {
        identity,
        helper,
        prior_boot_only,
    })
}

pub struct CheckManagedDeviceAbsence {
    devices: Vec<String>,
    deadline: Instant,
}

impl Task for CheckManagedDeviceAbsence {
    type Output = bool;
    type JsValue = bool;
    fn compute(&mut self) -> Result<Self::Output> {
        if self.devices.is_empty() || self.devices.len() > 32 {
            return Err(refused());
        }
        for path in &self.devices {
            check_deadline(self.deadline)?;
            let route = DeviceRoute::new(path)?;
            if route.stat()?.is_some()
                || Service::find_named(&route.name)?.is_some()
                || route.stat()?.is_some()
            {
                return Ok(false);
            }
        }
        check_deadline(self.deadline)?;
        Ok(true)
    }
    fn resolve(&mut self, _env: Env, value: Self::Output) -> Result<Self::JsValue> {
        Ok(value)
    }
}

#[napi]
pub fn macos_managed_devices_absent(devices: Vec<String>) -> AsyncTask<CheckManagedDeviceAbsence> {
    AsyncTask::new(CheckManagedDeviceAbsence {
        devices,
        deadline: Instant::now() + MAX_WORK_TIME,
    })
}

impl Service {
    fn named(bsd: &CStr) -> Result<Self> {
        Self::find_named(bsd)?.ok_or_else(refused)
    }

    fn find_named(bsd: &CStr) -> Result<Option<Self>> {
        unique_service(unsafe { IOBSDNameMatching(0, 0, bsd.as_ptr()) })
    }

    fn parent(&self) -> Result<Self> {
        let mut parent = 0;
        if unsafe { IORegistryEntryGetParentEntry(self.0, c"IOService".as_ptr(), &mut parent) } != 0
            || parent == 0
        {
            return Err(refused());
        }
        Ok(Self(parent))
    }

    fn is(&self, class: &CStr) -> bool {
        unsafe { IOObjectConformsTo(self.0, class.as_ptr()) != 0 }
    }

    fn id(&self) -> Result<u64> {
        let mut value = 0;
        if unsafe { IORegistryEntryGetRegistryEntryID(self.0, &mut value) } != 0 || value == 0 {
            return Err(refused());
        }
        Ok(value)
    }

    fn verify_disk_image(&self, path: &[u8], pid: i32) -> Result<[u64; 3]> {
        let driver = self.parent()?;
        let provider = driver.parent()?;
        let drive = provider.parent()?;
        if !self.is(c"IOMedia")
            || !driver.is(c"IOBlockStorageDriver")
            || !provider.is(c"IODiskImageBlockStorageDeviceOutKernel")
            || !drive.is(c"IOHDIXHDDriveOutKernel")
            || !drive.parent()?.is(c"IOHDIXController")
            || drive.number(c"hdid-pid")? != pid
            || drive.number(c"owner-uid")? as u32 != unsafe { libc::geteuid() }
            || !drive.path_matches(path)?
        {
            return Err(refused());
        }
        Ok([self.id()?, provider.id()?, drive.id()?])
    }

    fn property(&self, key: &CStr) -> Result<CfObject> {
        // CFString.h kCFStringEncodingUTF8 and CFNumber.h kCFNumberSInt32Type.
        let key = CfObject::owned(unsafe {
            CFStringCreateWithCString(std::ptr::null(), key.as_ptr(), 0x0800_0100)
        })?;
        CfObject::owned(unsafe {
            IORegistryEntryCreateCFProperty(self.0, key.0, std::ptr::null(), 0)
        })
    }

    fn path_matches(&self, expected: &[u8]) -> Result<bool> {
        let data = self.property(c"image-path")?;
        if unsafe { CFGetTypeID(data.0) != CFDataGetTypeID() } {
            return Err(refused());
        }
        let length = unsafe { CFDataGetLength(data.0) };
        if length <= 0 || length as usize > MAX_PATH + 1 {
            return Err(refused());
        }
        let pointer = unsafe { CFDataGetBytePtr(data.0) };
        if pointer.is_null() {
            return Err(refused());
        }
        let stored = unsafe { std::slice::from_raw_parts(pointer, length as usize) };
        Ok(stored == expected || stored.strip_suffix(&[0]) == Some(expected))
    }

    fn number(&self, key: &CStr) -> Result<i32> {
        let property = self.property(key)?;
        let mut result = 0i32;
        if unsafe {
            CFGetTypeID(property.0) != CFNumberGetTypeID()
                || CFNumberGetValue(property.0, 3, (&mut result as *mut i32).cast()) == 0
        } {
            return Err(refused());
        }
        Ok(result)
    }

    fn device(&self) -> Result<libc::dev_t> {
        let major = self.number(c"BSD Major")?;
        let minor = self.number(c"BSD Minor")?;
        if !(1..=255).contains(&major) || !(0..=0x00ff_ffff).contains(&minor) {
            return Err(refused());
        }
        Ok(libc::makedev(major, minor))
    }
}

type Unmount = unsafe extern "C" fn(libc::c_int, libc::c_int) -> libc::c_int;

fn unmount_function() -> Option<Unmount> {
    // macOS 26 and newer. Link lazily so older supported CLI hosts can still load the addon.
    let symbol = unsafe { libc::dlsym(libc::RTLD_DEFAULT, c"funmount".as_ptr()) };
    (!symbol.is_null())
        .then(|| unsafe { std::mem::transmute::<*mut libc::c_void, Unmount>(symbol) })
}

#[napi]
pub fn supports_macos_managed_teardown() -> bool {
    unmount_function().is_some()
}

#[napi(object)]
pub struct MountRouteRequest {
    pub path: String,
    pub parent_identity: String,
    pub directory_identity: String,
}

struct MountRoute {
    path: String,
    graph: Graph,
    parent: usize,
    parent_metadata: Option<Vec<u8>>,
    name: CString,
    base: File,
    base_binding: Binding,
    base_metadata: Option<Vec<u8>>,
}

impl MountRoute {
    fn parent(&self) -> &Directory {
        &self.graph.dirs[self.parent]
    }

    fn verify(&self, deadline: Instant) -> Result<()> {
        if verify_private_route(&self.graph, self.parent, deadline)? != self.parent_metadata
            || Binding::new(&file_stat(&self.base)?) != self.base_binding
            || private_metadata(&self.base)? != self.base_metadata
            || descriptor_path(&self.base)? != self.path.as_bytes()
        {
            return Err(refused());
        }
        check_deadline(deadline)
    }

    fn covered(&self) -> Result<bool> {
        // Ask the kernel about the original vnode through the descriptor opened before attach.
        let mut attributes = libc::attrlist {
            bitmapcount: libc::ATTR_BIT_MAP_COUNT,
            reserved: 0,
            commonattr: libc::ATTR_CMN_RETURNED_ATTRS,
            volattr: 0,
            dirattr: libc::ATTR_DIR_MOUNTSTATUS,
            fileattr: 0,
            forkattr: 0,
        };
        let mut reply = [0u32; 7];
        let size = std::mem::size_of_val(&reply);
        if unsafe {
            libc::fgetattrlist(
                self.base.as_raw_fd(),
                std::ptr::addr_of_mut!(attributes).cast(),
                reply.as_mut_ptr().cast(),
                size,
                0,
            )
        } != 0
            || reply[..6]
                != [
                    size as u32,
                    libc::ATTR_CMN_RETURNED_ATTRS,
                    0,
                    libc::ATTR_DIR_MOUNTSTATUS,
                    0,
                    0,
                ]
            || reply[6] & !libc::DIR_MNTSTATUS_MNTPOINT != 0
        {
            return Err(refused());
        }
        Ok(reply[6] == libc::DIR_MNTSTATUS_MNTPOINT)
    }

    fn verify_mounted(&self, deadline: Instant) -> Result<()> {
        self.verify(deadline)?;
        if !self.covered()? {
            return Err(refused());
        }
        check_deadline(deadline)
    }

    fn verify_unmounted(&self, deadline: Instant) -> Result<()> {
        self.verify(deadline)?;
        if self.covered()?
            || named_stat(&self.parent().file, &self.name)?.map(|stat| Binding::new(&stat))
                != Some(self.base_binding)
            || !inputs::is_empty_directory(&self.base)?
        {
            return Err(refused());
        }
        check_deadline(deadline)
    }
}

pub struct MountRouteHandle(Arc<Mutex<Option<Arc<MountRoute>>>>);

pub struct OpenMountRoute {
    lease: ProjectLeaseHandle,
    request: MountRouteRequest,
    deadline: Instant,
}

impl Task for OpenMountRoute {
    type Output = MountRouteHandle;
    type JsValue = External<MountRouteHandle>;

    fn compute(&mut self) -> Result<Self::Output> {
        self.lease.verified_directory(self.deadline)?;
        let req = &self.request;
        let parts = path_parts(&req.path, true)?;
        let (name, parent_parts) = parts.split_last().ok_or_else(refused)?;
        if parts
            .iter()
            .any(|part| part.as_bytes().eq_ignore_ascii_case(b".relavium"))
        {
            return Err(refused());
        }
        let mut graph = Graph::new()?;
        let parent = graph.open_path(0, parent_parts, self.deadline)?;
        let directory = &graph.dirs[parent];
        if !matches_identity(directory.binding, &req.parent_identity) {
            return Err(refused());
        }
        let parent_metadata = verify_private_route(&graph, parent, self.deadline)?;
        let base = open_at(
            &directory.file,
            name,
            libc::O_EVTONLY | libc::O_CLOEXEC | libc::O_DIRECTORY | libc::O_NOFOLLOW,
        )?;
        let base_binding = Binding::new(&file_stat(&base)?);
        if !base_binding.is_directory()
            || base_binding.device != directory.binding.device
            || base_binding.uid != directory.binding.uid
            || base_binding.mode & 0o7777 != 0o700
            || filesystem(&base)? != directory.filesystem
            || !matches_identity(base_binding, &req.directory_identity)
        {
            return Err(refused());
        }
        let base_metadata = private_metadata(&base)?;
        crate::stage_index::lock(&base).map_err(|_| refused())?;
        let route = MountRoute {
            path: req.path.clone(),
            graph,
            parent,
            parent_metadata,
            name: name.clone(),
            base,
            base_binding,
            base_metadata,
        };
        route.verify_unmounted(self.deadline)?;
        Ok(MountRouteHandle(Arc::new(Mutex::new(Some(Arc::new(
            route,
        ))))))
    }

    fn resolve(&mut self, _env: Env, value: Self::Output) -> Result<Self::JsValue> {
        Ok(External::new(value))
    }
}

#[napi]
pub fn open_macos_managed_mount_route(
    lease: External<ProjectLeaseHandle>,
    request: MountRouteRequest,
) -> AsyncTask<OpenMountRoute> {
    AsyncTask::new(OpenMountRoute {
        lease: (*lease).clone(),
        request,
        deadline: Instant::now() + MAX_WORK_TIME,
    })
}

pub struct CheckMountRoute {
    route: Arc<Mutex<Option<Arc<MountRoute>>>>,
    unmounted: bool,
    deadline: Instant,
}

impl Task for CheckMountRoute {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        let state = self.route.try_lock().map_err(|_| refused())?;
        let route = state.as_ref().ok_or_else(refused)?;
        if self.unmounted {
            route.verify_unmounted(self.deadline)?;
        } else {
            route.verify_mounted(self.deadline)?;
        }
        Ok(true)
    }

    fn resolve(&mut self, _env: Env, value: Self::Output) -> Result<Self::JsValue> {
        Ok(value)
    }
}

#[napi]
pub fn check_macos_managed_mount_route(
    handle: External<MountRouteHandle>,
    unmounted: bool,
) -> AsyncTask<CheckMountRoute> {
    AsyncTask::new(CheckMountRoute {
        route: Arc::clone(&handle.0),
        unmounted,
        deadline: Instant::now() + MAX_WORK_TIME,
    })
}

#[napi]
pub fn release_macos_managed_mount_route(handle: External<MountRouteHandle>) -> bool {
    handle.0.try_lock().is_ok_and(|mut route| {
        route.take();
        true
    })
}

#[napi(object)]
pub struct TeardownRequest {
    pub mount_path: String,
    pub mount_identity: String,
    pub mounted_device: String,
    pub whole_disk: String,
    pub image_identity: String,
    pub image_pid: i32,
    pub backing_owner: String,
}

enum Phase {
    Mounted,
    Unmounted,
    Settled,
}

struct Teardown {
    lease: ProjectLeaseHandle,
    root: File,
    image: File,
    image_binding: Binding,
    route: Arc<MountRoute>,
    mount: Option<File>,
    mount_binding: Binding,
    mount_fs: Filesystem,
    disk: Service,
    media: [u64; 3],
    image_path: Vec<u8>,
    bsd: CString,
    raw: CString,
    image_pid: i32,
    backing_owner: String,
    unmount: Unmount,
    phase: Phase,
    checkout_stage: Option<checkout::Stage>,
    checkout_group: Option<checkout_process::Group>,
}

pub struct TeardownHandle(Arc<Mutex<Option<Teardown>>>, String);

pub struct OpenTeardown {
    lease: ProjectLeaseHandle,
    route: Arc<Mutex<Option<Arc<MountRoute>>>>,
    request: TeardownRequest,
    deadline: Instant,
}

pub(super) fn descriptor_path(file: &File) -> Result<Vec<u8>> {
    let mut path = [0u8; libc::PATH_MAX as usize];
    if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, path.as_mut_ptr()) } < 0 {
        return Err(refused());
    }
    let path = CStr::from_bytes_until_nul(&path)
        .map_err(|_| refused())?
        .to_bytes();
    if !path.starts_with(b"/") {
        return Err(refused());
    }
    Ok(path.to_vec())
}

impl OpenTeardown {
    fn capture(&self) -> Result<Teardown> {
        let req = &self.request;
        check_deadline(self.deadline)?;
        let unmount = unmount_function().ok_or_else(refused)?;
        let suffix = req
            .whole_disk
            .strip_prefix("/dev/disk")
            .ok_or_else(refused)?;
        if suffix.is_empty()
            || suffix.len() > 10
            || !suffix.bytes().all(|byte| byte.is_ascii_digit())
            || !is_mounted_device(&req.mounted_device)
            || req.mount_path.len() > MAX_PATH
            || req.backing_owner.len() > 40
        {
            return Err(refused());
        }
        let bsd = CString::new(format!("disk{suffix}")).map_err(|_| refused())?;
        let raw = CString::new(format!("/dev/rdisk{suffix}")).map_err(|_| refused())?;
        let root = self.lease.verified_directory(self.deadline)?;
        let image = open_at(
            &root,
            c"project.sparseimage",
            libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NONBLOCK | libc::O_NOFOLLOW,
        )?;
        let image_binding = Binding::new(&file_stat(&image)?);
        if !matches_identity(image_binding, &req.image_identity) {
            return Err(refused());
        }
        let route = self
            .route
            .try_lock()
            .map_err(|_| refused())?
            .clone()
            .ok_or_else(refused)?;
        if route.path != req.mount_path {
            return Err(refused());
        }
        route.verify_mounted(self.deadline)?;
        // O_EVTONLY retains the root vnode while allowing non-forced APFS unmount once users close.
        let mount = open_at(
            &route.parent().file,
            &route.name,
            libc::O_EVTONLY | libc::O_CLOEXEC | libc::O_DIRECTORY | libc::O_NOFOLLOW,
        )?;
        let mount_binding = Binding::new(&file_stat(&mount)?);
        let mount_fs = filesystem(&mount)?;
        if !matches_identity(mount_binding, &req.mount_identity)
            || !mount_binding.is_directory()
            || mount_binding.device == image_binding.device
            || mount_fs.kind != b"apfs"
            || mount_fs.target != req.mount_path.as_bytes()
            || mount_fs.source != req.mounted_device.as_bytes()
            || mount_fs.flags & (libc::MNT_IGNORE_OWNERSHIP | libc::MNT_RDONLY) as u32 != 0
        {
            return Err(refused());
        }
        let disk = Service::named(&bsd)?;
        let image_path = descriptor_path(&image)?;
        let media = disk.verify_disk_image(&image_path, req.image_pid)?;
        let result = Teardown {
            lease: self.lease.clone(),
            root,
            image,
            image_binding,
            route,
            mount: Some(mount),
            mount_binding,
            mount_fs,
            disk,
            media,
            image_path,
            bsd,
            raw,
            image_pid: req.image_pid,
            backing_owner: req.backing_owner.clone(),
            unmount,
            phase: Phase::Mounted,
            checkout_stage: None,
            checkout_group: None,
        };
        result.verify_image(self.deadline)?;
        result.verify_mount()?;
        Ok(result)
    }
}

impl Teardown {
    fn verify_image(&self, deadline: Instant) -> Result<()> {
        self.route.verify(deadline)?;
        let project = self.lease.verified_directory(deadline)?;
        if Binding::new(&file_stat(&project)?) != Binding::new(&file_stat(&self.root)?)
            || named_stat(&self.root, c"project.sparseimage")?.map(|s| Binding::new(&s))
                != Some(self.image_binding)
            || image_owner::prove_backing(&self.image, self.image_pid, deadline).as_deref()
                != Some(self.backing_owner.as_str())
            || self
                .disk
                .verify_disk_image(&self.image_path, self.image_pid)?
                != self.media
            || descriptor_path(&self.image)? != self.image_path
            || Service::named(&self.bsd)?.id()? != self.media[0]
        {
            return Err(refused());
        }
        check_deadline(deadline)
    }

    fn verify_mount(&self) -> Result<()> {
        let mount = self.mount.as_ref().ok_or_else(refused)?;
        if !self.route.covered()?
            || Binding::new(&file_stat(mount)?) != self.mount_binding
            || filesystem(mount)? != self.mount_fs
            || named_stat(&self.route.parent().file, &self.route.name)?.map(|s| Binding::new(&s))
                != Some(self.mount_binding)
        {
            return Err(refused());
        }
        // Bind the held filesystem's APFS volume through its physical-store ancestry
        // to the exact disk-image driver retained when the attachment was admitted.
        let leaf = self
            .mount_fs
            .source
            .strip_prefix(b"/dev/")
            .ok_or_else(refused)?;
        let leaf = CString::new(leaf).map_err(|_| refused())?;
        let service = Service::named(&leaf)?;
        if !service.is(c"AppleAPFSVolume") {
            return Err(refused());
        }
        self.verify_device_lineage(service)
    }

    fn verify_device_lineage(&self, mut service: Service) -> Result<()> {
        for _ in 0..=8 {
            if service.id()? == self.media[0] {
                return Ok(());
            }
            service = service.parent()?;
        }
        Err(refused())
    }

    fn verify_named_devices(&self, devices: &[String], deadline: Instant) -> Result<()> {
        if !matches!(self.phase, Phase::Mounted) || devices.is_empty() || devices.len() > 32 {
            return Err(refused());
        }
        self.verify_image(deadline)?;
        self.verify_mount()?;
        for path in devices {
            check_deadline(deadline)?;
            let route = DeviceRoute::new(path)?;
            match (route.stat()?, Service::find_named(&route.name)?) {
                (None, None) if route.stat()?.is_none() => (),
                (Some(stat), Some(service)) => {
                    if stat.st_mode & libc::S_IFMT != libc::S_IFBLK
                        || stat.st_rdev != service.device()?
                    {
                        return Err(refused());
                    }
                    self.verify_device_lineage(service)?;
                    let current = route.stat()?.ok_or_else(refused)?;
                    if Binding::new(&stat) != Binding::new(&current)
                        || stat.st_rdev != current.st_rdev
                    {
                        return Err(refused());
                    }
                }
                _ => return Err(refused()),
            }
        }
        self.verify_mount()?;
        self.verify_image(deadline)
    }

    fn unmount(&mut self, deadline: Instant) -> Result<&'static str> {
        if !matches!(self.phase, Phase::Mounted) {
            return Err(refused());
        }
        if self.checkout_group.is_some() {
            return Ok("busy");
        }
        // An unpublished stage stays on disk for receipt reconciliation.
        self.checkout_stage.take();
        self.verify_image(deadline)?;
        self.verify_mount()?;
        check_deadline(deadline)?;
        let mount = self.mount.as_ref().ok_or_else(refused)?;
        if unsafe { (self.unmount)(mount.as_raw_fd(), 0) } == 0 {
            // The mounted filesystem proof has retired. Release its last retained
            // descriptor before acquiring exclusive access to the bound raw media.
            drop(self.mount.take());
            self.phase = Phase::Unmounted;
            return Ok("unmounted");
        }
        if io::Error::last_os_error().raw_os_error() == Some(libc::EBUSY) {
            return Ok("busy");
        }
        self.phase = Phase::Settled;
        Ok("uncertain")
    }

    fn eject(&mut self, deadline: Instant) -> Result<&'static str> {
        if !matches!(self.phase, Phase::Unmounted) {
            return Err(refused());
        }
        self.verify_image(deadline)?;
        self.route.verify_unmounted(deadline)?;
        // Acquire exclusive storage access after the filesystem is unmounted. Observe the
        // same live I/O Kit object before and after opening, and keep the descriptor through
        // this sole dispatch. Eject can orphan a minor even when the syscall reports failure.
        let fd = unsafe {
            libc::open(
                self.raw.as_ptr(),
                libc::O_RDONLY
                    | libc::O_EXLOCK
                    | libc::O_CLOEXEC
                    | libc::O_NONBLOCK
                    | libc::O_NOFOLLOW,
            )
        };
        if fd < 0 {
            return if matches!(
                io::Error::last_os_error().raw_os_error(),
                Some(libc::EBUSY | libc::EWOULDBLOCK)
            ) {
                Ok("busy")
            } else {
                Err(refused())
            };
        }
        let raw = unsafe { File::from_raw_fd(fd) };
        let bound = file_stat(&raw)?;
        let mut named = MaybeUninit::<libc::stat>::uninit();
        if bound.st_mode & libc::S_IFMT != libc::S_IFCHR
            || bound.st_rdev != self.disk.device()?
            || unsafe { libc::lstat(self.raw.as_ptr(), named.as_mut_ptr()) } != 0
        {
            return Err(refused());
        }
        let named = unsafe { named.assume_init() };
        if Binding::new(&named) != Binding::new(&bound) || named.st_rdev != bound.st_rdev {
            return Err(refused());
        }
        self.verify_image(deadline)?;
        self.route.verify_unmounted(deadline)?;
        self.phase = Phase::Settled;
        if unsafe { libc::ioctl(raw.as_raw_fd(), DISK_EJECT) } == 0 {
            Ok("ejected")
        } else {
            Ok("uncertain")
        }
    }
}

pub struct RetireCheckout {
    held: Arc<Mutex<Option<Teardown>>>,
    deadline: Instant,
}

impl Task for RetireCheckout {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut ownership = self.held.try_lock().map_err(|_| refused())?;
        let session = ownership.as_mut().ok_or_else(refused)?;
        if let Some(group) = &mut session.checkout_group {
            group.retire(self.deadline)?;
            session.checkout_group.take();
        }
        Ok(true)
    }

    fn resolve(&mut self, _env: Env, retired: Self::Output) -> Result<Self::JsValue> {
        Ok(retired)
    }
}

#[napi]
pub fn retire_macos_managed_checkout_child(
    handle: External<TeardownHandle>,
) -> AsyncTask<RetireCheckout> {
    AsyncTask::new(RetireCheckout {
        held: Arc::clone(&handle.0),
        deadline: Instant::now() + MAX_WORK_TIME,
    })
}

impl Task for OpenTeardown {
    type Output = TeardownHandle;
    type JsValue = External<TeardownHandle>;
    fn compute(&mut self) -> Result<Self::Output> {
        let teardown = self.capture()?;
        let [whole, provider, drive] = teardown.media;
        let identity = format!("{}:{whole}:{provider}:{drive}", boot_identifier()?);
        Ok(TeardownHandle(
            Arc::new(Mutex::new(Some(teardown))),
            identity,
        ))
    }
    fn resolve(&mut self, _env: Env, value: Self::Output) -> Result<Self::JsValue> {
        Ok(External::new(value))
    }
}

#[napi]
pub fn read_macos_managed_teardown_identity(handle: External<TeardownHandle>) -> String {
    handle.1.clone()
}

#[napi]
pub fn open_macos_managed_teardown(
    lease: External<ProjectLeaseHandle>,
    route: External<MountRouteHandle>,
    request: TeardownRequest,
) -> AsyncTask<OpenTeardown> {
    AsyncTask::new(OpenTeardown {
        lease: (*lease).clone(),
        route: Arc::clone(&route.0),
        request,
        deadline: Instant::now() + MAX_WORK_TIME,
    })
}

pub struct TeardownStep {
    held: Arc<Mutex<Option<Teardown>>>,
    eject: bool,
    deadline: Instant,
}

impl Task for TeardownStep {
    type Output = String;
    type JsValue = String;
    fn compute(&mut self) -> Result<Self::Output> {
        let mut ownership = self.held.try_lock().map_err(|_| refused())?;
        let session = ownership.as_mut().ok_or_else(refused)?;
        let outcome = if self.eject {
            session.eject(self.deadline)?
        } else {
            session.unmount(self.deadline)?
        };
        Ok(outcome.to_owned())
    }
    fn resolve(&mut self, _env: Env, value: Self::Output) -> Result<Self::JsValue> {
        Ok(value)
    }
}

#[napi]
pub fn step_macos_managed_teardown(
    handle: External<TeardownHandle>,
    eject: bool,
) -> AsyncTask<TeardownStep> {
    AsyncTask::new(TeardownStep {
        held: Arc::clone(&handle.0),
        eject,
        deadline: Instant::now() + MAX_WORK_TIME,
    })
}

pub struct CheckTeardownDeviceBindings {
    held: Arc<Mutex<Option<Teardown>>>,
    devices: Vec<String>,
    deadline: Instant,
}

impl Task for CheckTeardownDeviceBindings {
    type Output = bool;
    type JsValue = bool;
    fn compute(&mut self) -> Result<Self::Output> {
        let ownership = self.held.try_lock().map_err(|_| refused())?;
        let session = ownership.as_ref().ok_or_else(refused)?;
        session.verify_named_devices(&self.devices, self.deadline)?;
        Ok(true)
    }
    fn resolve(&mut self, _env: Env, value: Self::Output) -> Result<Self::JsValue> {
        Ok(value)
    }
}

#[napi]
pub fn check_macos_teardown_device_bindings(
    handle: External<TeardownHandle>,
    devices: Vec<String>,
) -> AsyncTask<CheckTeardownDeviceBindings> {
    AsyncTask::new(CheckTeardownDeviceBindings {
        held: Arc::clone(&handle.0),
        devices,
        deadline: Instant::now() + MAX_WORK_TIME,
    })
}

#[napi]
pub fn release_macos_managed_teardown(handle: External<TeardownHandle>) -> bool {
    handle.0.try_lock().is_ok_and(|mut ownership| {
        if ownership
            .as_ref()
            .is_some_and(|session| session.checkout_group.is_some())
        {
            return false;
        }
        ownership.take();
        true
    })
}

type CheckoutCancellation = crate::common::Cancellation;

pub struct PrepareCheckout {
    held: Arc<Mutex<Option<Teardown>>>,
    request: checkout::CheckoutRequest,
    cancelled: CheckoutCancellation,
    deadline: Instant,
}

impl Task for PrepareCheckout {
    type Output = checkout::CheckoutPreparation;
    type JsValue = checkout::CheckoutPreparation;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut ownership = self.held.try_lock().map_err(|_| refused())?;
        let session = ownership.as_mut().ok_or_else(refused)?;
        if !matches!(session.phase, Phase::Mounted)
            || session.checkout_group.is_some()
            || session.checkout_stage.is_some()
        {
            return Err(refused());
        }
        session.verify_image(self.deadline)?;
        session.verify_mount()?;
        let root = open_at(session.mount.as_ref().ok_or_else(refused)?, c".", DIR_FLAGS)?;
        if Binding::new(&file_stat(&root)?) != session.mount_binding {
            return Err(refused());
        }
        let mut group = None;
        let staged = checkout::prepare(
            &root,
            &self.request,
            || {
                session.verify_image(self.deadline)?;
                session.verify_mount()
            },
            self.deadline,
            &self.cancelled,
            &mut group,
        );
        session.checkout_group = group;
        let (staged, proof) = staged?;
        session.checkout_stage = Some(staged);
        Ok(proof)
    }

    fn resolve(&mut self, _env: Env, proof: Self::Output) -> Result<Self::JsValue> {
        Ok(proof)
    }
}

#[napi]
pub fn prepare_macos_managed_checkout(
    handle: External<TeardownHandle>,
    request: checkout::CheckoutRequest,
    cancelled: External<CheckoutCancellation>,
) -> AsyncTask<PrepareCheckout> {
    AsyncTask::new(PrepareCheckout {
        held: Arc::clone(&handle.0),
        request,
        cancelled: Arc::clone(&cancelled),
        deadline: Instant::now() + Duration::from_secs(25),
    })
}

pub struct PublishCheckout {
    held: Arc<Mutex<Option<Teardown>>>,
    expected: checkout::CheckoutPreparation,
    recovery: Option<String>,
    cancelled: CheckoutCancellation,
    deadline: Instant,
}

impl Task for PublishCheckout {
    type Output = String;
    type JsValue = String;

    fn compute(&mut self) -> Result<Self::Output> {
        let mut ownership = self.held.try_lock().map_err(|_| refused())?;
        let session = ownership.as_mut().ok_or_else(refused)?;
        if !matches!(session.phase, Phase::Mounted) || session.checkout_group.is_some() {
            return Err(refused());
        }
        session.verify_image(self.deadline)?;
        session.verify_mount()?;
        let root = open_at(session.mount.as_ref().ok_or_else(refused)?, c".", DIR_FLAGS)?;
        if Binding::new(&file_stat(&root)?) != session.mount_binding
            || self.cancelled.load(std::sync::atomic::Ordering::Acquire)
        {
            return Err(refused());
        }
        if let Some(operation) = &self.recovery {
            if session.checkout_stage.is_some() {
                return Err(refused());
            }
            checkout::recover(
                &root,
                operation,
                &self.expected,
                self.deadline,
                &self.cancelled,
            )?;
        } else {
            let staged = session.checkout_stage.as_ref().ok_or_else(refused)?;
            staged.commit(&root, &self.expected, self.deadline, &self.cancelled)?;
            session.checkout_stage.take();
        }
        session.verify_image(self.deadline)?;
        session.verify_mount()?;
        Ok(self.expected.identity.clone())
    }

    fn resolve(&mut self, _env: Env, identity: Self::Output) -> Result<Self::JsValue> {
        Ok(identity)
    }
}

#[napi]
pub fn publish_macos_managed_checkout(
    handle: External<TeardownHandle>,
    expected: checkout::CheckoutPreparation,
    recovery: Option<String>,
    cancelled: External<CheckoutCancellation>,
) -> AsyncTask<PublishCheckout> {
    AsyncTask::new(PublishCheckout {
        held: Arc::clone(&handle.0),
        expected,
        recovery,
        cancelled: Arc::clone(&cancelled),
        deadline: Instant::now() + Duration::from_secs(10),
    })
}
