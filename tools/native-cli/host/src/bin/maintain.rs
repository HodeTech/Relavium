use relavium_delivery::*;
use std::{io, process::ExitCode};

#[cfg(feature = "local-fixtures")]
fn exercise(args: &[String]) -> io::Result<()> {
    use std::{fs, path::Path};
    require(args.len() == 5)?;
    let home = std::env::home_dir().ok_or_else(|| io::Error::other("no home"))?;
    require(
        home.canonicalize()?
            .starts_with(std::env::temp_dir().canonicalize()?)
            && fs::read(home.join(".relavium-native-smoke"))? == b"disposable\n",
    )?;
    #[cfg(windows)]
    {
        let local = home.join("AppData/Local");
        owned_dir(&home.join("AppData"), false)?;
        owned_dir(&local, false)?;
        require(std::env::var_os("LOCALAPPDATA").as_deref() == Some(local.as_os_str()))?;
    }
    let layout = Layout::discover(true)?;
    require(
        layout
            .root
            .canonicalize()?
            .starts_with(home.canonicalize()?),
    )?;
    let writer = layout.lock("writer")?;
    writer.try_lock()?;
    let file = Path::new(&args[1]);
    require(digest(file, 128 << 20)? == args[2])?;
    let v = Version {
        version: args[3].clone(),
        manifest: args[4].clone(),
    };
    local::stage(&layout, file, &v)?;
    local::first_install(&layout, &v)
}

fn main() -> ExitCode {
    let Some(args) = std::env::args_os()
        .skip(1)
        .take(6)
        .map(|v| v.into_string().ok().filter(|arg| arg.len() <= 32768))
        .collect::<Option<Vec<_>>>()
    else {
        println!(
            "{}",
            serde_json::json!({"state":"error","reason":"changed"})
        );
        return ExitCode::FAILURE;
    };
    let result = match args.first().map(String::as_str) {
        #[cfg(feature = "local-fixtures")]
        Some("exercise") => exercise(&args),
        Some("setup" | "setup-offline") if args.len() == 1 => return setup(&args[0]),
        Some("verify") if args.len() == 1 => verify(),
        Some("install" | "offline") if !native_host() => {
            println!(
                "{}",
                serde_json::json!({"state":"error","reason":"launcher"})
            );
            return ExitCode::FAILURE;
        }
        _ => match delivery::run(&args) {
            Ok(message) => {
                println!("{message}");
                return ExitCode::SUCCESS;
            }
            Err(error) => {
                println!(
                    "{}",
                    serde_json::json!({"state":"error","reason":delivery::reason(&error)})
                );
                return ExitCode::FAILURE;
            }
        },
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => {
            eprintln!(
                "Installation could not be verified. Check the package and available space, then retry."
            );
            ExitCode::FAILURE
        }
    }
}

fn verify() -> io::Result<()> {
    let dirs = Layout::discover(false)?;
    let lock = dirs.lock("sessions")?;
    lock.lock_shared()?;
    let value = dirs.selection()?;
    local::check_launcher(&dirs.command, &value.launcher)?;
    takeover::verify_backup(&dirs, &value)?;
    let v = value.current;
    let folder = v.dir(&dirs)?;
    archive::verify(&folder, TARGET, &v.version, &v.manifest)?;
    local::smoke(&folder, &v)
}

// Check the first command on PATH without executing it. The user's shell
// might also have an alias or a cached path, so verify again on a new shell.
fn on_path(layout: &Layout) -> bool {
    let Some(paths) = std::env::var_os("PATH") else {
        return false;
    };
    on_search_path(layout, &paths)
}

fn on_search_path(layout: &Layout, paths: &std::ffi::OsStr) -> bool {
    let Ok(expected) = layout.command.canonicalize() else {
        return false;
    };
    #[cfg(unix)]
    let names = ["relavium"];
    #[cfg(windows)]
    let names = [
        "relavium.ps1",
        "relavium.com",
        "relavium.exe",
        "relavium.bat",
        "relavium.cmd",
    ];
    for bin in std::env::split_paths(paths) {
        for name in names {
            let file = bin.join(name);
            if file.is_file() {
                let Ok(exe) = file.canonicalize() else {
                    return false;
                };
                if exe == expected {
                    return true;
                }
                #[cfg(windows)]
                if takeover::alias(layout, &exe).is_ok() {
                    return true;
                }
                return false;
            }
        }
    }
    false
}

// Refuse translated helpers even for direct offline downloads, before any
// changes to the user's installation or contact with a distribution service.
#[cfg(windows)]
fn native_host() -> bool {
    use windows_sys::Win32::System::{
        SystemInformation::{IMAGE_FILE_MACHINE_AMD64, IMAGE_FILE_MACHINE_ARM64},
        Threading::{GetCurrentProcess, IsWow64Process2},
    };
    let (mut process, mut native) = (0, 0);
    // SAFETY: the pseudo-handle is for this process and both outputs are valid.
    let ok = unsafe { IsWow64Process2(GetCurrentProcess(), &mut process, &mut native) };
    ok != 0
        && matches!(
            (std::env::consts::ARCH, native),
            ("x86_64", IMAGE_FILE_MACHINE_AMD64) | ("aarch64", IMAGE_FILE_MACHINE_ARM64)
        )
}

#[cfg(all(target_os = "macos", target_arch = "x86_64"))]
fn native_host() -> bool {
    let mut translated: libc::c_int = 0;
    let mut len = std::mem::size_of_val(&translated);
    // SAFETY: the output and byte count describe the same live integer.
    let result = unsafe {
        libc::sysctlbyname(
            c"sysctl.proc_translated".as_ptr(),
            std::ptr::from_mut(&mut translated).cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    if result == 0 {
        len == std::mem::size_of_val(&translated) && translated == 0
    } else {
        io::Error::last_os_error().raw_os_error() == Some(libc::ENOENT)
    }
}

#[cfg(not(any(windows, all(target_os = "macos", target_arch = "x86_64"))))]
fn native_host() -> bool {
    true
}

fn setup(request: &str) -> ExitCode {
    if !native_host() {
        eprintln!(
            "This installer does not match your computer. Download the installer for your native processor and try again."
        );
        return ExitCode::FAILURE;
    }
    let offline = request == "setup-offline";
    progress::start();
    let operation = if offline { "offline" } else { "install" };
    match delivery::run(&[operation.into()]) {
        Ok(result) => {
            let state = result["state"].as_str().unwrap_or_default();
            let version = result["version"].as_str().unwrap_or_default();
            if state == "pending" {
                println!(
                    "Relavium {version} is ready for next start. Close open Relavium sessions when ready."
                );
            } else {
                let label = if state == "current" {
                    "Already installed"
                } else {
                    "Installed"
                };
                let layout = Layout::discover(false).ok();
                let ready = layout.as_ref().is_some_and(on_path);
                if ready {
                    println!("{label} · Relavium {version} · Run relavium");
                } else {
                    println!("{label} · Relavium {version} · Run {}", progress::DEST);
                }
                if layout
                    .as_ref()
                    .is_some_and(|l| l.root.join("npm-command.json").is_file())
                {
                    println!(
                        "Replaced the previous Relavium command. Its backup and your npm package are preserved."
                    );
                }
                if !ready {
                    if cfg!(windows) {
                        println!(
                            r#"In PowerShell run & "$env:LOCALAPPDATA\Relavium\bin\relavium.exe""#
                        );
                    }
                    println!("Check {} --version for {version}.", progress::DEST);
                    let lookup = if cfg!(windows) {
                        "Get-Command relavium in PowerShell"
                    } else {
                        "command -v relavium"
                    };
                    println!(
                        "The short command does not resolve here. Put this bin folder first in your user PATH and check with {lookup} in a new terminal."
                    );
                } else {
                    println!("In a new terminal, check that relavium --version shows {version}.");
                }
            }
            ExitCode::SUCCESS
        }
        Err(e) => {
            let advice = match delivery::reason(&e) {
                "busy" => "Wait for the other installation to finish, then retry.",
                "space" => "Free up space on your installation drive and try again.",
                "permissions" => {
                    "Check write access in your home folder and retry without elevated privileges."
                }
                "connectivity" => "Check your connection and proxy or use a complete offline kit.",
                "clock" => "Check your device date and time before trying again.",
                "older" => "Keep the newer installation and check for updates with /update.",
                "migration" => {
                    "Your history needs a compatible release. Keep the current version and back up your data."
                }
                "launcher" => "Get the latest installer from the Relavium installation guide.",
                "conflict" | "backup" => {
                    "Check which relavium command is on PATH. Resolve the conflicting installation before retrying."
                }
                "withdrawn" | "trust" | "expired" => {
                    "Get a fresh installer or offline kit from the official distribution."
                }
                _ if offline => {
                    "Check the files in your offline kit and the existing command, then retry."
                }
                _ => {
                    "Check the existing relavium command and verify your installation before retrying."
                }
            };
            eprintln!("\nCould not install Relavium. {advice}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_resolution_never_runs_a_conflicting_command() -> io::Result<()> {
        let home = tempfile::tempdir()?;
        let other = tempfile::tempdir()?;
        let name = if cfg!(windows) {
            "relavium.exe"
        } else {
            "relavium"
        };
        let layout = Layout {
            root: home.path().into(),
            command: home.path().join(name),
        };
        let search = std::env::join_paths([other.path(), home.path()]).unwrap();
        assert!(!on_search_path(&layout, &search));
        std::fs::write(&layout.command, b"verified")?;
        assert!(on_search_path(&layout, &search));
        std::fs::write(other.path().join(name), b"unrelated")?;
        assert!(!on_search_path(&layout, &search));
        assert!(on_search_path(
            &layout,
            &std::env::join_paths([home.path(), other.path()]).unwrap()
        ));
        Ok(())
    }
}
