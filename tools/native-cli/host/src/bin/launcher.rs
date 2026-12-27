use relavium_delivery::*;
use std::io;
use std::process::ExitCode;

fn apply_pending(layout: &Layout) -> io::Result<()> {
    let current = layout.selection()?.current;
    let helper = current.dir(layout)?.join(HELPER);
    require(digest(&helper, 32 << 20)? == archive::member(layout, &current, HELPER)?)?;
    let mut command = std::process::Command::new(helper);
    command
        .arg("activate")
        .env_clear()
        .current_dir(&layout.root);
    for key in [
        "HOME",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "TMPDIR",
        "TEMP",
        "TMP",
        "SystemRoot",
        "WINDIR",
    ] {
        if let Some(v) = std::env::var_os(key) {
            command.env(key, v);
        }
    }
    let result = command.output()?;
    require(result.status.success())
}

fn session(layout: &Layout) -> io::Result<std::fs::File> {
    let sessions = layout.lock("sessions")?;
    sessions.lock_shared()?;
    ordinary(&layout.command, 32 << 20)?;
    let exe = std::env::current_exe()?.canonicalize()?;
    if layout.command.canonicalize()? != exe {
        #[cfg(unix)]
        return Err(io::Error::other("conflict"));
        #[cfg(windows)]
        takeover::alias(layout, &exe)?;
    }
    require(!layout.root.join("removing.json").try_exists()?)?;
    Ok(sessions)
}

fn launch() -> io::Result<ExitCode> {
    let layout = Layout::discover(false)?;
    let mut sessions = session(&layout)?;
    // Maintenance may need the exclusive lease. Validate the command again
    // under the new reader lease before using the updated selection.
    if layout.root.join("repair-next").try_exists()?
        || layout.root.join("pending.json").try_exists()?
    {
        drop(sessions);
        if layout.root.join("repair-next").try_exists()? {
            let writer = layout.lock("writer")?;
            writer.try_lock()?;
            recovery::resume_repair(&layout)?;
        }
        if layout.root.join("pending.json").try_exists()? && apply_pending(&layout).is_err() {
            use std::io::IsTerminal;
            if io::stderr().is_terminal() {
                eprintln!(
                    "Update waiting. Opening your installed version. Check /update before retrying."
                );
            }
        }
        sessions = session(&layout)?;
    }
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
        // Never replace another inherited descriptor. The runtime consumes the
        // hint at startup and checks the open object before a private writer fork.
        let fd = sessions.as_raw_fd();
        require(fd >= 3)?;
        cmd.env("RELAVIUM_NATIVE_SESSION_FD", fd.to_string());
        // SAFETY: sessions owns the live fd until this process execs or returns.
        if unsafe { libc::fcntl(fd, libc::F_SETFD, 0) } < 0 {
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
