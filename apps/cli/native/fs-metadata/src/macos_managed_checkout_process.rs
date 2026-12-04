//! Bounded child custody for the fixed managed checkout Git operations.
use std::ffi::{CStr, CString};
use std::io::{Read, Write};
use std::net::Shutdown;
use std::os::unix::net::UnixStream;
use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};

use super::*;

#[path = "macos_managed_checkout_signature.rs"]
mod signature;
pub(super) use signature::SigningIdentity;

type AddFchdir =
    unsafe extern "C" fn(*mut libc::posix_spawn_file_actions_t, libc::c_int) -> libc::c_int;

fn descriptor_cwd_action() -> Result<AddFchdir> {
    for name in [
        c"posix_spawn_file_actions_addfchdir",
        c"posix_spawn_file_actions_addfchdir_np",
    ] {
        let symbol = unsafe { libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()) };
        if !symbol.is_null() {
            return Ok(unsafe { std::mem::transmute::<*mut libc::c_void, AddFchdir>(symbol) });
        }
    }
    Err(refused())
}

pub(super) fn available() -> bool {
    descriptor_cwd_action().is_ok()
}

struct SpawnSetup {
    actions: libc::posix_spawn_file_actions_t,
    attr: libc::posix_spawnattr_t,
}

fn succeeded(code: libc::c_int) -> Result<()> {
    if code == 0 {
        Ok(())
    } else {
        Err(refused())
    }
}

impl SpawnSetup {
    fn new() -> Result<Self> {
        let mut setup = Self {
            actions: ptr::null_mut(),
            attr: ptr::null_mut(),
        };
        succeeded(unsafe { libc::posix_spawn_file_actions_init(&mut setup.actions) })?;
        succeeded(unsafe { libc::posix_spawnattr_init(&mut setup.attr) })?;
        Ok(setup)
    }

    fn start(
        mut self,
        executable: &CStr,
        arguments: &[CString],
        environment: &[CString],
        directory: &File,
        input: &UnixStream,
        output: &UnixStream,
    ) -> Result<libc::pid_t> {
        let fchdir = descriptor_cwd_action()?;
        let argv: Vec<_> = std::iter::once(executable.as_ptr())
            .chain(arguments.iter().map(|argument| argument.as_ptr()))
            .chain(std::iter::once(ptr::null()))
            .collect();
        let env: Vec<_> = environment
            .iter()
            .map(|entry| entry.as_ptr())
            .chain(std::iter::once(ptr::null()))
            .collect();
        // The fresh process group owns these fixed Git operations. Darwin closes
        // every unrelated descriptor after applying the explicit file actions.
        let flags = libc::POSIX_SPAWN_SETPGROUP
            | libc::POSIX_SPAWN_CLOEXEC_DEFAULT
            | libc::POSIX_SPAWN_START_SUSPENDED;
        succeeded(unsafe { libc::posix_spawnattr_setflags(&mut self.attr, flags as i16) })?;
        succeeded(unsafe { libc::posix_spawnattr_setpgroup(&mut self.attr, 0) })?;
        succeeded(unsafe { fchdir(&mut self.actions, directory.as_raw_fd()) })?;
        for (from, to) in [(input.as_raw_fd(), 0), (output.as_raw_fd(), 1)] {
            succeeded(unsafe {
                libc::posix_spawn_file_actions_adddup2(&mut self.actions, from, to)
            })?;
        }
        succeeded(unsafe {
            libc::posix_spawn_file_actions_addopen(
                &mut self.actions,
                2,
                c"/dev/null".as_ptr(),
                libc::O_WRONLY,
                0,
            )
        })?;
        let mut pid = 0;
        succeeded(unsafe {
            libc::posix_spawn(
                &mut pid,
                executable.as_ptr(),
                &self.actions,
                &self.attr,
                argv.as_ptr().cast(),
                env.as_ptr().cast(),
            )
        })?;
        if pid <= 1 {
            return Err(refused());
        }
        Ok(pid)
    }
}

impl Drop for SpawnSetup {
    fn drop(&mut self) {
        unsafe {
            if !self.attr.is_null() {
                libc::posix_spawnattr_destroy(&mut self.attr);
            }
            if !self.actions.is_null() {
                libc::posix_spawn_file_actions_destroy(&mut self.actions);
            }
        }
    }
}

fn exited(pid: libc::pid_t) -> Result<bool> {
    let mut info = unsafe { std::mem::zeroed::<libc::siginfo_t>() };
    // Leave the leader unreaped until after any group signal.
    loop {
        if unsafe {
            libc::waitid(
                libc::P_PID,
                pid as libc::id_t,
                &mut info,
                libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
            )
        } == 0
        {
            return Ok(unsafe { info.si_pid() } == pid
                && matches!(
                    info.si_code,
                    libc::CLD_EXITED | libc::CLD_KILLED | libc::CLD_DUMPED
                ));
        }
        if io::Error::last_os_error().kind() != io::ErrorKind::Interrupted {
            return Err(refused());
        }
    }
}

pub(super) struct Group {
    pid: libc::pid_t,
    reaped: Option<libc::c_int>,
}

impl Group {
    fn cancel(&self) -> Result<()> {
        if self.reaped.is_some() {
            return Ok(());
        }
        let already_exited = exited(self.pid)?;
        if unsafe { libc::kill(-self.pid, libc::SIGKILL) } != 0 {
            let error = io::Error::last_os_error().raw_os_error();
            // Darwin can return EPERM for a group with only an unreaped zombie.
            if error != Some(libc::ESRCH) && !(already_exited && error == Some(libc::EPERM)) {
                return Err(refused());
            }
        }
        Ok(())
    }

    pub(super) fn retire(&mut self, deadline: Instant) -> Result<libc::c_int> {
        self.cancel()?;
        while self.reaped.is_none() {
            check_deadline(deadline)?;
            let mut status = 0;
            let result = unsafe { libc::waitpid(self.pid, &mut status, libc::WNOHANG) };
            if result == self.pid {
                self.reaped = Some(status);
            } else if result < 0 && io::Error::last_os_error().kind() != io::ErrorKind::Interrupted
            {
                return Err(refused());
            } else {
                std::thread::sleep(Duration::from_millis(2));
            }
        }
        loop {
            check_deadline(deadline)?;
            if unsafe { libc::kill(-self.pid, 0) } != 0 {
                return if io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH) {
                    self.reaped.ok_or_else(refused)
                } else {
                    Err(refused())
                };
            }
            std::thread::sleep(Duration::from_millis(2));
        }
    }
}

impl Drop for Group {
    fn drop(&mut self) {
        // This is a last finite signal attempt, never a retirement observation.
        let _ = self.cancel();
    }
}

pub(super) struct GitRun<'a> {
    pub(super) executable: &'a CStr,
    pub(super) signature: Option<&'a SigningIdentity>,
    pub(super) directory: &'a File,
    pub(super) arguments: &'a [CString],
    pub(super) environment: &'a [CString],
    pub(super) input: &'a [u8],
    pub(super) output_bound: usize,
    pub(super) deadline: Instant,
    pub(super) cancelled: &'a AtomicBool,
}

pub(super) fn verify_directory(pid: libc::pid_t, directory: &File) -> Result<()> {
    let mut reported = MaybeUninit::<libc::proc_vnodepathinfo>::uninit();
    let size = std::mem::size_of::<libc::proc_vnodepathinfo>() as libc::c_int;
    let read = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDVNODEPATHINFO,
            0,
            reported.as_mut_ptr().cast(),
            size,
        )
    };
    if read != size {
        return Err(refused());
    }
    let child = unsafe { reported.assume_init() }.pvi_cdir.vip_vi.vi_stat;
    let owned = file_stat(directory)?;
    if child.vst_dev != owned.st_dev as u32
        || child.vst_ino != owned.st_ino
        || (child.vst_birthtime, child.vst_birthtimensec)
            != (owned.st_birthtime, owned.st_birthtime_nsec)
    {
        return Err(refused());
    }
    Ok(())
}

// Retain the exact owned group until a successful retirement observation.
pub(super) fn run(request: GitRun<'_>, owner: &mut Option<Group>) -> Result<Vec<u8>> {
    check_deadline(request.deadline)?;
    if owner.is_some() || request.cancelled.load(Ordering::Acquire) {
        return Err(refused());
    }
    let (mut incoming, child_input) = UnixStream::pair().map_err(|_| refused())?;
    let (mut outgoing, child_output) = UnixStream::pair().map_err(|_| refused())?;
    incoming.set_nonblocking(true).map_err(|_| refused())?;
    outgoing.set_nonblocking(true).map_err(|_| refused())?;
    let pid = SpawnSetup::new()?.start(
        request.executable,
        request.arguments,
        request.environment,
        request.directory,
        &child_input,
        &child_output,
    )?;
    let group = owner.insert(Group { pid, reaped: None });
    drop(child_input);
    drop(child_output);
    let bytes = (|| {
        verify_directory(pid, request.directory)?;
        if let Some(signature) = request.signature {
            signature.verify(pid, request.executable)?;
        }
        check_deadline(request.deadline)?;
        if request.cancelled.load(Ordering::Acquire) || exited(pid)? {
            return Err(refused());
        }
        succeeded(unsafe { libc::kill(pid, libc::SIGCONT) })?;
        exchange(&request, pid, &mut incoming, &mut outgoing)
    })();
    drop(incoming);
    drop(outgoing);
    let status = group.retire(Instant::now() + MAX_WORK_TIME)?;
    owner.take();
    let bytes = bytes?;
    if !libc::WIFEXITED(status) || libc::WEXITSTATUS(status) != 0 {
        return Err(refused());
    }
    Ok(bytes)
}

fn exchange(
    request: &GitRun<'_>,
    pid: libc::pid_t,
    input: &mut UnixStream,
    output: &mut UnixStream,
) -> Result<Vec<u8>> {
    let mut pending = request.input;
    let mut input_closed = false;
    let mut output_closed = false;
    let mut bytes = Vec::new();
    let mut block = [0u8; 32 * 1024];
    loop {
        check_deadline(request.deadline)?;
        if request.cancelled.load(Ordering::Acquire) {
            return Err(refused());
        }
        let mut progress = false;
        if !pending.is_empty() {
            match input.write(pending) {
                Ok(0) => return Err(refused()),
                Ok(count) => {
                    pending = &pending[count..];
                    progress = true;
                }
                Err(error) if retryable(&error) => (),
                Err(_) => return Err(refused()),
            }
        } else if !input_closed {
            input.shutdown(Shutdown::Write).map_err(|_| refused())?;
            input_closed = true;
        }
        if !output_closed {
            match output.read(&mut block) {
                Ok(0) => output_closed = true,
                Ok(count) if count <= request.output_bound.saturating_sub(bytes.len()) => {
                    bytes.extend_from_slice(&block[..count]);
                    progress = true;
                }
                Ok(_) => return Err(refused()),
                Err(error) if retryable(&error) => (),
                Err(_) => return Err(refused()),
            }
        }
        if output_closed && exited(pid)? {
            if !pending.is_empty() {
                return Err(refused());
            }
            return Ok(bytes);
        }
        if !progress {
            std::thread::sleep(Duration::from_millis(2));
        }
    }
}

fn retryable(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn descriptor_cwd_and_reaped_group_are_confirmed() {
        let directory = File::open("/").unwrap();
        let cancelled = AtomicBool::new(false);
        let mut owner = None;
        let output = run(
            GitRun {
                executable: c"/bin/pwd",
                signature: None,
                directory: &directory,
                arguments: &[],
                environment: &[c"LANG=C".to_owned()],
                input: &[],
                output_bound: 128,
                deadline: Instant::now() + MAX_WORK_TIME,
                cancelled: &cancelled,
            },
            &mut owner,
        )
        .unwrap();
        assert_eq!(output, b"/\n");
        assert!(owner.is_none());
    }
}
