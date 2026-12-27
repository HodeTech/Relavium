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
        Some("verify") if args.len() == 1 => verify(),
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
    let v = value.current;
    let folder = v.dir(&dirs)?;
    archive::verify(&folder, TARGET, &v.version, &v.manifest)?;
    local::smoke(&folder, &v)
}
