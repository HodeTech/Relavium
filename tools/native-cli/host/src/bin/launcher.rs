use relavium_delivery::{
    ENTRY, HELPER, Layout, TARGET, archive, delivery, digest, local, ordinary, owned_dir, recovery,
    require,
};
#[cfg(windows)]
use relavium_delivery::{takeover, windows};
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

fn resume_maintenance(layout: &Layout) -> io::Result<()> {
    let writer = layout.lock("writer")?;
    writer.try_lock()?;
    delivery::resume_recovery(layout)?;
    recovery::resume_repair(layout)
}

fn maintenance(layout: &Layout) -> io::Result<()> {
    use std::io::IsTerminal;
    let repair = layout.root.join("repair-next").try_exists()?;
    if (repair || layout.root.join(delivery::RECOVERING).try_exists()?)
        && let Err(error) = resume_maintenance(layout)
    {
        if repair && delivery::reason(&error) != "busy" {
            return Err(error);
        }
        if io::stderr().is_terminal() {
            eprintln!(
                "Maintenance waiting. Close other Relavium sessions and start again to retry."
            );
        }
        return Ok(());
    }
    if layout.root.join("pending.json").try_exists()?
        && apply_pending(layout).is_err()
        && io::stderr().is_terminal()
    {
        eprintln!("Update waiting. Opening your installed version. Check /update before retrying.");
    }
    Ok(())
}

#[cfg(unix)]
fn inherited_session(lease: impl std::os::fd::AsFd) -> io::Result<std::os::fd::OwnedFd> {
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    // F_DUPFD shares the lock, leaves closed standard streams alone and
    // creates an inheritable descriptor without overwriting any existing fd.
    // SAFETY: lease owns the source. A successful call yields a new owned fd.
    let fd = unsafe { libc::fcntl(lease.as_fd().as_raw_fd(), libc::F_DUPFD, 3) };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the new descriptor has no other owner.
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

fn launch() -> io::Result<ExitCode> {
    let layout = Layout::discover(false)?;
    let mut sessions = session(&layout)?;
    // Maintenance may need the exclusive lease. Validate the command again
    // under the new reader lease before using the updated selection.
    if layout.root.join("repair-next").try_exists()?
        || layout.root.join(delivery::RECOVERING).try_exists()?
        || layout.root.join("pending.json").try_exists()?
    {
        drop(sessions);
        maintenance(&layout)?;
        sessions = session(&layout)?;
    }
    let selected = layout.selection()?;
    let folder = selected.current.dir(&layout)?;
    if layout.root.join("repair-next").try_exists()? {
        // A contended repair may be fixing a damaged live tree. Only fall
        // back to an intact installation, under the reacquired reader lease.
        local::check_launcher(&layout.command, &selected.launcher)?;
        archive::verify(
            &folder,
            TARGET,
            &selected.current.version,
            &selected.current.manifest,
        )?;
    }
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
        let inherited = inherited_session(sessions)?;
        cmd.env(
            "RELAVIUM_NATIVE_SESSION_FD",
            inherited.as_raw_fd().to_string(),
        );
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_busy_repair_is_deferred_without_ignoring_other_errors() -> io::Result<()> {
        let home = tempfile::tempdir()?;
        let layout = Layout {
            root: home.path().into(),
            command: home.path().join("unused"),
        };
        let next = layout.root.join("repair-next");
        std::fs::create_dir(&next)?;
        let writer = layout.lock("writer")?;
        writer.try_lock()?;
        maintenance(&layout)?;
        drop(writer);
        let reader = layout.lock("sessions")?;
        reader.lock_shared()?;
        maintenance(&layout)?;
        assert!(next.is_dir());
        drop(reader);
        // Without contention the missing selection must still stop startup.
        assert!(maintenance(&layout).is_err());
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn a_low_session_fd_is_duplicated_and_keeps_the_lease() -> io::Result<()> {
        use std::os::fd::AsRawFd;
        let copy = inherited_session(io::stdin())?;
        assert!(copy.as_raw_fd() >= 3);
        // SAFETY: copy owns the descriptor.
        assert_eq!(unsafe { libc::fcntl(copy.as_raw_fd(), libc::F_GETFD) }, 0);
        let home = tempfile::tempdir()?;
        let layout = Layout {
            root: home.path().into(),
            command: home.path().join("unused"),
        };
        let reader = layout.lock("sessions")?;
        reader.lock_shared()?;
        let inherited = inherited_session(reader)?;
        assert_eq!(
            layout.exclusive().unwrap_err().kind(),
            io::ErrorKind::WouldBlock
        );
        drop(inherited);
        layout.exclusive()?;
        Ok(())
    }
}
