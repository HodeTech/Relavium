use relavium_delivery::*;
use std::io;
use std::process::ExitCode;

fn launch() -> io::Result<ExitCode> {
    let layout = Layout::discover(false)?;
    ordinary(&layout.command, 32 << 20)?;
    require(layout.command.canonicalize()? == std::env::current_exe()?.canonicalize()?)?;
    let sessions = layout.lock("sessions")?;
    sessions.lock_shared()?;
    let selected = layout.selection()?;
    let folder = selected.current.dir(&layout)?;
    for part in [
        "node_modules",
        "node_modules/relavium",
        "node_modules/relavium/dist",
    ] {
        owned_dir(&folder.join(part), false)?;
    }
    ordinary(&folder.join(ENTRY), 16 << 20)?;
    let mut cmd = local::runtime(&folder)?;
    cmd.arg(folder.join(ENTRY))
        .args(std::env::args_os().skip(1));
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        use std::os::unix::process::CommandExt;
        // SAFETY: sessions owns this live fd. Only the foreground runtime inherits
        // the read lease across exec. The OS releases it even on abrupt exit.
        if unsafe { libc::fcntl(sessions.as_raw_fd(), libc::F_SETFD, 0) } < 0 {
            return Err(io::Error::last_os_error());
        }
        Err(cmd.exec())
    }
    #[cfg(windows)]
    {
        let _lease = windows::runtime_lease(&layout)?;
        let status = windows::status(&mut cmd)?;
        drop(sessions);
        std::process::exit(status.code().unwrap_or(1))
    }
}

fn main() -> ExitCode {
    launch().unwrap_or_else(|_|{
        eprintln!("Relavium could not start. Use the verified installer to repair this installation. Your history is unchanged.");
        ExitCode::FAILURE
    })
}
