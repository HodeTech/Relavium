//! Private CLI diagnostic storage. Synchronous only in the dedicated child.
//! The home lock always precedes the destination lock (ADR-0250).
#[cfg(target_os = "linux")]
use crate::linux::LinuxProfile as Platform;
#[cfg(target_os = "macos")]
use crate::macos::MacosProfile as Platform;
use crate::profile_api::Profile;
use napi::{
    bindgen_prelude::{Buffer, External},
    Error, Result, Status,
};
use napi_derive::napi;
use std::{
    ffi::{CString, OsStr},
    fs::File,
    io::{Read, Write},
    os::unix::{
        ffi::OsStrExt,
        fs::MetadataExt,
        io::{AsRawFd, FromRawFd},
    },
    path::{Component, Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

const LOCK: &str = ".diagnose.lock";
const CONTROL: &str = "diagnose-control";
const LIMIT: u64 = 2 * 1024 * 1024;
const MAX_NAMES: usize = 768;

fn fault() -> Error {
    Error::new(Status::GenericFailure, "diagnostic storage unavailable")
}
fn require(condition: bool) -> Result<()> {
    if condition {
        Ok(())
    } else {
        Err(fault())
    }
}
fn text(name: &OsStr) -> Result<CString> {
    CString::new(name.as_bytes()).map_err(|_| fault())
}
fn identity(file: &File) -> Result<String> {
    let m = file.metadata().map_err(|_| fault())?;
    let birth = m
        .created()
        .ok()
        .and_then(|v| v.duration_since(UNIX_EPOCH).ok())
        .ok_or_else(fault)?;
    Ok(format!(
        "{:x}.{:x}.{:x}",
        m.dev(),
        m.ino(),
        birth.as_nanos()
    ))
}

// Every traversal begins at the root. A writable ancestor can redirect the
// destination. The root-owned sticky temp area is usable only as an ancestor.
fn ancestry(path: &Path) -> Result<File> {
    require(path.is_absolute() && path.as_os_str().len() <= 4096)?;
    let mut dir = File::open("/").map_err(|_| fault())?;
    let owner = unsafe { libc::geteuid() };
    for component in path.components().skip(1) {
        let Component::Normal(name) = component else {
            return Err(fault());
        };
        let name = text(name)?;
        // SAFETY: the parent and the NUL-terminated single component outlive openat.
        let fd = unsafe {
            libc::openat(
                dir.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY
                    | libc::O_CLOEXEC
                    | libc::O_NOFOLLOW
                    | libc::O_DIRECTORY
                    | libc::O_NONBLOCK,
            )
        };
        require(fd >= 0)?;
        // SAFETY: the successful open transfers this new descriptor exactly once.
        dir = unsafe { File::from_raw_fd(fd) };
        let m = dir.metadata().map_err(|_| fault())?;
        for entry in [c".git", c".hg", c".svn"] {
            let mut info = std::mem::MaybeUninit::<libc::stat>::uninit();
            require(
                unsafe {
                    libc::fstatat(
                        fd,
                        entry.as_ptr(),
                        info.as_mut_ptr(),
                        libc::AT_SYMLINK_NOFOLLOW,
                    )
                } < 0
                    && std::io::Error::last_os_error().kind() == std::io::ErrorKind::NotFound,
            )?;
        }
        require(
            m.is_dir()
                && (m.uid() == owner || m.uid() == 0)
                && (m.mode() & 0o022 == 0 || (m.uid() == 0 && m.mode() & 0o1000 != 0)),
        )?;
        #[cfg(target_os = "macos")]
        if m.uid() == owner {
            crate::macos::verify_permission_state(&dir).map_err(|_| fault())?;
        } else {
            require(
                crate::macos::capture_acl(fd)
                    .map_err(|_| fault())?
                    .is_none(),
            )?;
        }
    }
    let info = dir.metadata().map_err(|_| fault())?;
    require(info.uid() == owner && info.mode() & 0o022 == 0)?;
    let local = Platform::open_parent(path).map_err(|_| fault())?;
    require(identity(&local)? == identity(&dir)?)?;
    Ok(dir)
}

fn mkdir(dir: &File, name: &OsStr) -> Result<()> {
    let name = text(name)?;
    if unsafe { libc::mkdirat(dir.as_raw_fd(), name.as_ptr(), 0o700) } != 0 {
        return Err(fault());
    }
    sync(dir)
}
fn sync(file: &File) -> Result<()> {
    file.sync_all().map_err(|_| fault())
}
fn missing(path: &Path) -> bool {
    matches!(std::fs::symlink_metadata(path), Err(ref e) if e.kind()==std::io::ErrorKind::NotFound)
}
fn role(path: &Path, home: bool) -> Result<&Path> {
    let parent = path.parent().ok_or_else(fault)?;
    let leaf = path.file_name().and_then(OsStr::to_str).ok_or_else(fault)?;
    let root = parent.file_name() == Some(OsStr::new(".relavium"));
    require(if home {
        leaf == CONTROL && root
    } else {
        (leaf == "diagnostics" && root) || leaf == ".relavium-diagnostics"
    })?;
    Ok(parent)
}
fn open(dir: &File, name: &str) -> Result<Option<File>> {
    open_mode(dir, name, libc::O_RDWR)
}
fn open_mode(dir: &File, name: &str, mode: i32) -> Result<Option<File>> {
    let name = text(OsStr::new(name))?;
    let mut info = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe {
        libc::fstatat(
            dir.as_raw_fd(),
            name.as_ptr(),
            info.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    } != 0
    {
        if std::io::Error::last_os_error().kind() == std::io::ErrorKind::NotFound {
            return Ok(None);
        }
        return Err(fault());
    }
    // SAFETY: fstatat initialized the full struct. Refuse devices before opening.
    let before = unsafe { info.assume_init() };
    require(before.st_mode & libc::S_IFMT == libc::S_IFREG && before.st_nlink == 1)?;
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            name.as_ptr(),
            libc::O_NOFOLLOW | libc::O_CLOEXEC | libc::O_NONBLOCK | mode | libc::O_NOCTTY,
        )
    };
    if fd < 0 {
        if std::io::Error::last_os_error().kind() == std::io::ErrorKind::NotFound {
            return Ok(None);
        }
        return Err(fault());
    }
    // SAFETY: owned descriptor from the successful openat.
    let file = unsafe { File::from_raw_fd(fd) };
    verify(&file)?;
    let opened = file.metadata().map_err(|_| fault())?;
    require(before.st_dev as u64 == opened.dev() && before.st_ino as u64 == opened.ino())?;
    Ok(Some(file))
}
// A content-free marker follows an inode, including a full-access hard-link
// alias outside a managed folder. It is only a reason to deny access.
#[napi]
pub fn diagnose_marked(fd: i32) -> Result<bool> {
    require(fd >= 0)?;
    let name = c"user.relavium.diagnostic";
    #[cfg(target_os = "macos")]
    let result = unsafe { libc::fgetxattr(fd, name.as_ptr(), std::ptr::null_mut(), 0, 0, 0) };
    #[cfg(target_os = "linux")]
    let result = unsafe { libc::fgetxattr(fd, name.as_ptr(), std::ptr::null_mut(), 0) };
    if result >= 0 {
        return Ok(true);
    }
    #[cfg(target_os = "macos")]
    let absent = libc::ENOATTR;
    #[cfg(target_os = "linux")]
    let absent = libc::ENODATA;
    require(std::io::Error::last_os_error().raw_os_error() == Some(absent))?;
    Ok(false)
}
fn mark(file: &File) -> Result<()> {
    let fd = file.as_raw_fd();
    let name = c"user.relavium.diagnostic";
    let data = b"1";
    #[cfg(target_os = "macos")]
    let result = unsafe {
        libc::fsetxattr(
            fd,
            name.as_ptr(),
            data.as_ptr().cast(),
            1,
            0,
            libc::XATTR_CREATE,
        )
    };
    #[cfg(target_os = "linux")]
    let result = unsafe {
        libc::fsetxattr(
            fd,
            name.as_ptr(),
            data.as_ptr().cast(),
            1,
            libc::XATTR_CREATE,
        )
    };
    require(result == 0)
}
fn verify(file: &File) -> Result<()> {
    let m = file.metadata().map_err(|_| fault())?;
    require(
        m.is_file() && m.nlink() == 1 && m.len() <= LIMIT && diagnose_marked(file.as_raw_fd())?,
    )?;
    Platform::verify_private_file(file).map_err(|_| fault())
}
fn claim(file: &File) -> Result<()> {
    file.try_lock().map_err(|err| match err {
        std::fs::TryLockError::WouldBlock => {
            Error::new(Status::GenericFailure, "diagnostic storage busy")
        }
        _ => fault(),
    })
}
// Roll back only the empty object still held by this failed initialization.
// Never adopt a pre-existing directory or unlink an entry by name alone.
fn rollback_empty(dir: &File, name: &OsStr, owned: &File) -> Result<()> {
    let m = owned.metadata().map_err(|_| fault())?;
    let flags = if m.is_dir() {
        libc::AT_REMOVEDIR
    } else {
        require(m.is_file() && m.nlink() == 1 && m.len() == 0)?;
        claim(owned)?;
        0
    };
    let leaf = text(name)?;
    let mut info = std::mem::MaybeUninit::<libc::stat>::uninit();
    // SAFETY: dir and leaf are live, and a successful fstatat initializes info.
    require(
        unsafe {
            libc::fstatat(
                dir.as_raw_fd(),
                leaf.as_ptr(),
                info.as_mut_ptr(),
                libc::AT_SYMLINK_NOFOLLOW,
            )
        } == 0,
    )?;
    let current = unsafe { info.assume_init() };
    require(current.st_dev as u64 == m.dev() && current.st_ino as u64 == m.ino())?;
    // SAFETY: the same held parent and single name are used. The kernel
    // refuses removal of a directory that acquired any children.
    require(unsafe { libc::unlinkat(dir.as_raw_fd(), leaf.as_ptr(), flags) } == 0)?;
    sync(dir)
}
fn create(dir: &File, name: &str) -> Result<File> {
    initialize_file(dir, name, mark)
}
fn initialize_file(dir: &File, name: &str, stamp: fn(&File) -> Result<()>) -> Result<File> {
    let file = Platform::create_private_file(dir, OsStr::new(name)).map_err(|_| fault())?;
    let ready = stamp(&file)
        .and_then(|_| verify(&file))
        .and_then(|_| sync(&file))
        .and_then(|_| sync(dir));
    if let Err(error) = ready {
        let _ = rollback_empty(dir, OsStr::new(name), &file);
        return Err(error);
    }
    Ok(file)
}

struct Folder {
    path: PathBuf,
    dir: File,
    lock: File,
}
impl Folder {
    fn acquire(path: PathBuf, home: bool, init: bool) -> Result<Self> {
        let parent = role(&path, home)?;
        if home && init && missing(parent) {
            let ancestor = ancestry(parent.parent().ok_or_else(fault)?)?;
            mkdir(&ancestor, OsStr::new(".relavium"))?;
        }
        let root = ancestry(parent)?;
        let fresh = init && missing(&path);
        let leaf = path.file_name().ok_or_else(fault)?;
        if fresh {
            let name = text(leaf)?;
            require(unsafe { libc::mkdirat(root.as_raw_fd(), name.as_ptr(), 0o700) } == 0)?;
        }
        let dir = ancestry(&path)?;
        let verify_dir = || Platform::verify_private_directory(&path, &dir).map_err(|_| fault());
        let lock = if fresh {
            match verify_dir()
                .and_then(|_| sync(&root))
                .and_then(|_| create(&dir, LOCK))
            {
                Ok(lock) => lock,
                Err(error) => {
                    let _ = rollback_empty(&root, leaf, &dir);
                    return Err(error);
                }
            }
        } else {
            verify_dir()?;
            open(&dir, LOCK)?.ok_or_else(fault)?
        };
        claim(&lock)?;
        let result = Self { path, dir, lock };
        result.check()?;
        Ok(result)
    }
    fn check(&self) -> Result<()> {
        let held = ancestry(&self.path)?;
        require(identity(&held)? == identity(&self.dir)?)?;
        Platform::verify_private_directory(&self.path, &self.dir).map_err(|_| fault())?;
        self.exact(LOCK, &identity(&self.lock)?)?;
        Ok(())
    }
    fn id(&self) -> Result<String> {
        Ok(format!(
            "{}-{}",
            identity(&self.dir)?,
            identity(&self.lock)?
        ))
    }
    fn exact(&self, name: &str, id: &str) -> Result<File> {
        let file = open(&self.dir, name)?.ok_or_else(fault)?;
        require(identity(&file)? == id)?;
        Ok(file)
    }
    fn expect(&self, name: &str, id: &str) -> Result<()> {
        if id.is_empty() {
            require(open(&self.dir, name)?.is_none())
        } else {
            self.exact(name, id).map(drop)
        }
    }
    fn names(&self) -> Result<Vec<String>> {
        let mut names = Vec::new();
        // A new file description gives every scan its own directory offset.
        let fd = unsafe {
            libc::openat(
                self.dir.as_raw_fd(),
                c".".as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_CLOEXEC,
            )
        };
        require(fd >= 0)?;
        let stream = unsafe { libc::fdopendir(fd) };
        if stream.is_null() {
            unsafe { libc::close(fd) };
            return Err(fault());
        }
        struct Stream(*mut libc::DIR);
        impl Drop for Stream {
            fn drop(&mut self) {
                unsafe { libc::closedir(self.0) };
            }
        }
        let owner = Stream(stream);
        loop {
            // SAFETY: readdir's borrowed entry stays valid until the next read.
            // POSIX returns NULL at EOF and leaves errno unchanged in that case.
            #[cfg(target_os = "macos")]
            let errno = unsafe { libc::__error() };
            #[cfg(target_os = "linux")]
            let errno = unsafe { libc::__errno_location() };
            unsafe { *errno = 0 };
            let ptr = unsafe { libc::readdir(owner.0) };
            if ptr.is_null() {
                require(unsafe { *errno } == 0)?;
                break;
            }
            let name = unsafe { std::ffi::CStr::from_ptr((*ptr).d_name.as_ptr()) }
                .to_str()
                .map_err(|_| fault())?;
            if name != "." && name != ".." && name != LOCK {
                require(names.len() < MAX_NAMES)?;
                names.push(name.to_owned());
            }
        }
        self.check()?;
        Ok(names)
    }
}
pub struct Guard {
    home: Folder,
    target: Option<Folder>,
}
impl Guard {
    fn folder(&self, target: bool) -> Result<&Folder> {
        if target {
            self.target.as_ref().ok_or_else(fault)
        } else {
            Ok(&self.home)
        }
    }
    fn check(&self, target: bool) -> Result<&Folder> {
        self.home.check()?;
        let dir = self.folder(target)?;
        if target {
            dir.check()?;
        }
        Ok(dir)
    }
}
type Held = External<Mutex<Option<Guard>>>;
type Lease = External<Mutex<Option<File>>>;

fn access<T>(held: Held, f: impl FnOnce(&mut Guard) -> Result<T>) -> Result<T> {
    let mut lock = held.lock().map_err(|_| fault())?;
    f(lock.as_mut().ok_or_else(fault)?)
}

// The protocol has no caller-defined directory entries. Control files can
// only be accessed under the home guard, payloads only under its bound target.
fn generated(name: &str, prefix: &str, suffix: &str) -> bool {
    name.strip_prefix(prefix)
        .and_then(|n| n.strip_suffix(suffix))
        .is_some_and(|id| {
            id.len() == 32
                && id
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        })
}
fn stage(name: &str) -> bool {
    generated(name, ".stage-", ".tmp")
}
fn payload(name: &str) -> bool {
    generated(name, "log-", ".jsonl") || generated(name, "support-", ".txt")
}
fn marker(name: &str) -> bool {
    generated(name, "claim-", ".open")
}
fn managed(target: bool, name: &str) -> bool {
    if target {
        name == "inventory.json" || payload(name) || marker(name)
    } else {
        matches!(name, "settings.json" | "consent.json")
    }
}

#[napi]
pub fn diagnose_begin(home: String, init: bool) -> Result<Held> {
    Ok(External::new(Mutex::new(Some(Guard {
        home: Folder::acquire(home.into(), true, init)?,
        target: None,
    }))))
}
#[napi]
pub fn diagnose_end(held: Held) -> Result<()> {
    drop(held.lock().map_err(|_| fault())?.take());
    Ok(())
}
#[napi]
pub fn diagnose_parent(path: String) -> Result<String> {
    let parent = role(Path::new(&path), false)?;
    identity(&ancestry(parent)?)
}
#[napi]
pub fn diagnose_destination(path: String) -> Result<String> {
    let dest = PathBuf::from(path);
    let parent = role(&dest, false)?;
    ancestry(parent)?;
    if missing(&dest) {
        return Ok(String::new());
    }
    Folder::acquire(dest, false, false)?.id()
}
#[napi]
pub fn diagnose_attach(held: Held, path: String, parent_id: String, init: bool) -> Result<()> {
    access(held, |g| {
        g.home.check()?;
        require(g.target.is_none())?;
        let path = PathBuf::from(path);
        let parent = role(&path, false)?;
        require(identity(&ancestry(parent)?)? == parent_id)?;
        let target = Folder::acquire(path.clone(), false, init)?;
        require(identity(&ancestry(parent)?)? == parent_id)?;
        g.target = Some(target);
        Ok(())
    })
}
#[napi(object)]
pub struct DiagnosticFolder {
    pub id: String,
    pub names: Vec<String>,
}
#[napi]
pub fn diagnose_inspect(held: Held, target: bool) -> Result<DiagnosticFolder> {
    access(held, |g| {
        let d = g.check(target)?;
        Ok(DiagnosticFolder {
            id: d.id()?,
            names: d.names()?,
        })
    })
}

#[napi(object)]
pub struct DiagnosticFile {
    pub id: String,
    pub bytes: u32,
    pub body: Buffer,
}
#[napi]
pub fn diagnose_read(
    held: Held,
    target: bool,
    name: String,
    contents: bool,
) -> Result<Option<DiagnosticFile>> {
    access(held, |g| {
        require(managed(target, &name) || stage(&name))?;
        let folder = g.check(target)?;
        let Some(file) = open_mode(&folder.dir, &name, libc::O_RDONLY)? else {
            return Ok(None);
        };
        let meta = file.metadata().map_err(|_| fault())?;
        let id = identity(&file)?;
        let mut body = Vec::new();
        if contents {
            file.take(LIMIT + 1)
                .read_to_end(&mut body)
                .map_err(|_| fault())?;
            require(body.len() as u64 == meta.len())?;
            let checked = open_mode(&folder.dir, &name, libc::O_RDONLY)?.ok_or_else(fault)?;
            require(identity(&checked)? == id)?;
            let after = checked.metadata().map_err(|_| fault())?;
            require(
                after.ctime() == meta.ctime()
                    && after.ctime_nsec() == meta.ctime_nsec()
                    && after.len() == meta.len(),
            )?;
        }
        Ok(Some(DiagnosticFile {
            id,
            bytes: meta.len() as u32,
            body: body.into(),
        }))
    })
}

#[napi]
pub fn diagnose_reserve(held: Held, target: bool, name: String) -> Result<String> {
    access(held, |g| {
        require(stage(&name) || (target && marker(&name)))?;
        let d = g.check(target)?;
        let file = create(&d.dir, &name)?;
        let id = identity(&file)?;
        d.exact(&name, &id)?;
        Ok(id)
    })
}
#[napi]
pub fn diagnose_probe(held: Held, name: String, id: String) -> Result<()> {
    access(held, |g| {
        require(stage(&name))?;
        let folder = g.check(true)?;
        let mut file = folder.exact(&name, &id)?;
        require(file.metadata().map_err(|_| fault())?.len() == 0)?;
        file.write_all(b"\n").map_err(|_| fault())?;
        sync(&file)?;
        g.check(true)?.exact(&name, &id)?;
        Ok(())
    })
}
#[napi]
pub fn diagnose_claim(held: Held, name: String, id: String) -> Result<Lease> {
    access(held, |g| {
        require(marker(&name))?;
        let folder = g.check(true)?;
        let file = folder.exact(&name, &id)?;
        claim(&file)?;
        folder.exact(&name, &id)?;
        Ok(External::new(Mutex::new(Some(file))))
    })
}
#[napi]
pub fn diagnose_release(lease: Lease) -> Result<()> {
    drop(lease.lock().map_err(|_| fault())?.take());
    Ok(())
}
#[napi]
pub fn diagnose_remove(held: Held, target: bool, name: String, id: String) -> Result<()> {
    access(held, |g| {
        require(stage(&name) || (target && (payload(&name) || marker(&name))))?;
        let folder = g.check(target)?;
        let path = text(OsStr::new(&name))?;
        let file = folder.exact(&name, &id)?;
        require(unsafe { libc::unlinkat(folder.dir.as_raw_fd(), path.as_ptr(), 0) } == 0)?;
        sync(&folder.dir)?;
        require(file.metadata().map_err(|_| fault())?.nlink() == 0)?;
        folder.expect(&name, "")
    })
}

#[napi(object)]
pub struct DiagnosticClock {
    pub wall: f64,
    pub elapsed: f64,
}
#[napi]
pub fn diagnose_clock() -> Result<DiagnosticClock> {
    #[cfg(target_os = "macos")]
    // Darwin clock_gettime(3): only CLOCK_UPTIME_RAW excludes sleep.
    let clock = libc::CLOCK_MONOTONIC_RAW;
    #[cfg(target_os = "linux")]
    let clock = libc::CLOCK_BOOTTIME;
    let mut value = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    require(unsafe { libc::clock_gettime(clock, &mut value) } == 0)?;
    let wall = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| fault())?;
    Ok(DiagnosticClock {
        wall: wall.as_millis() as f64,
        elapsed: value.tv_sec as f64 * 1000.0 + (value.tv_nsec / 1_000_000) as f64,
    })
}

#[napi(object)]
pub struct DiagnosticPublication {
    pub target: bool,
    pub name: String,
    pub prior: String,
    pub stage: String,
    pub identity: String,
    pub grant: String,
    pub body: Buffer,
    pub earliest: f64,
    pub deadline: f64,
    pub elapsed_limit: f64,
}
fn before_deadline(op: &DiagnosticPublication) -> Result<()> {
    let now = diagnose_clock()?;
    require(
        op.earliest.is_finite()
            && op.deadline.is_finite()
            && op.elapsed_limit.is_finite()
            && op.earliest > 0.0
            && now.wall >= op.earliest
            && now.wall < op.deadline
            && now.elapsed < op.elapsed_limit,
    )
}

fn move_file(dir: &File, source: &CString, dest: &CString, exclusive: bool) -> bool {
    let fd = dir.as_raw_fd();
    // SAFETY: same held, locked directory and two distinct managed components.
    if !exclusive {
        return unsafe { libc::renameat(fd, source.as_ptr(), fd, dest.as_ptr()) == 0 };
    }
    #[cfg(target_os = "macos")]
    return unsafe {
        libc::renameatx_np(fd, source.as_ptr(), fd, dest.as_ptr(), libc::RENAME_EXCL) == 0
    };
    #[cfg(target_os = "linux")]
    return crate::linux::rename_noreplace(dir, source, dir, dest) == 0;
}

// A post-dispatch error intentionally gives no negative receipt. The caller
// must reconcile the registered identity and bytes under a new transaction.
#[napi]
pub fn diagnose_commit(held: Held, op: DiagnosticPublication) -> Result<()> {
    access(held, |g| {
        require(managed(op.target, &op.name) && !marker(&op.name) && stage(&op.stage))?;
        require(!op.body.is_empty() && op.body.len() <= LIMIT as usize)?;
        if !payload(&op.name) {
            require(op.body.len() <= 512 * 1024)?;
        }
        if op.name.starts_with("log-") {
            require(!op.grant.is_empty())?;
        }
        if op.name.starts_with("support-") {
            require(op.prior.is_empty())?;
        }
        let dir = g.check(op.target)?;
        dir.expect(&op.name, &op.prior)?;
        g.home.expect("consent.json", &op.grant)?;
        let source = text(OsStr::new(&op.stage))?;
        let dest = text(OsStr::new(&op.name))?;
        let mut file = dir.exact(&op.stage, &op.identity)?;
        require(file.metadata().map_err(|_| fault())?.len() == 0)?;
        before_deadline(&op)?;
        file.write_all(&op.body).map_err(|_| fault())?;
        sync(&file)?;
        verify(&file)?;
        let dir = g.check(op.target)?;
        if !op.target && op.name == "consent.json" {
            if let Some(destination) = g.target.as_ref() {
                destination.check()?;
            }
        }
        let staged = dir.exact(&op.stage, &op.identity)?;
        require(staged.metadata().map_err(|_| fault())?.len() == op.body.len() as u64)?;
        dir.expect(&op.name, &op.prior)?;
        g.home.expect("consent.json", &op.grant)?;
        before_deadline(&op)?;
        require(move_file(&dir.dir, &source, &dest, op.prior.is_empty()))?;
        sync(&dir.dir)?;
        g.check(op.target)?.exact(&op.name, &op.identity)?;
        Ok(())
    })
}

#[napi]
pub fn diagnose_confirm(held: Held, target: bool, name: String, id: String) -> Result<()> {
    access(held, |g| {
        require(managed(target, &name))?;
        let folder = g.check(target)?;
        let file = folder.exact(&name, &id)?;
        sync(&file)?;
        sync(&folder.dir)?;
        g.check(target)?.exact(&name, &id)?;
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, DirBuilderExt};

    #[test]
    fn failed_stamp_releases_only_its_own_empty_entry() {
        let base = std::env::temp_dir().join(format!(
            "relavium-diagnostic-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::DirBuilder::new()
            .mode(0o700)
            .create(&base)
            .unwrap();
        let dir = File::open(&base).unwrap();
        let path = base.join(LOCK);
        assert!(initialize_file(&dir, LOCK, |_| Err(fault())).is_err());
        assert!(!path.exists());
        let file = create(&dir, LOCK).unwrap();
        assert!(diagnose_marked(file.as_raw_fd()).unwrap());
        let alias = base.join("alias");
        std::fs::hard_link(&path, &alias).unwrap();
        assert!(open(&dir, LOCK).is_err());
        assert!(rollback_empty(&dir, OsStr::new(LOCK), &file).is_err());
        std::fs::remove_file(&path).unwrap();
        symlink(&alias, &path).unwrap();
        assert!(open(&dir, LOCK).is_err());
        assert!(rollback_empty(&dir, OsStr::new(LOCK), &file).is_err());
        assert!(path.is_symlink());
        std::fs::remove_dir_all(base).unwrap();
    }
}
