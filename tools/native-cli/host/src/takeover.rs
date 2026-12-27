//! Explicit first installation may replace one proven, operator-owned npm
//! command. Never execute the old package, import preferences, or change PATH.
use crate::*;

mod claim;
#[cfg(unix)]
#[path = "takeover/unix.rs"]
mod platform;
#[cfg(windows)]
#[path = "takeover/win.rs"]
mod platform;

const PENDING: &str = "npm-switch.json";
const SAVED: &str = "npm-command.json";

fn exists(path: &Path) -> io::Result<bool> {
    match path.symlink_metadata() {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

fn home() -> io::Result<PathBuf> {
    let home = std::env::home_dir().ok_or_else(|| Error::other("permissions"))?;
    require(home.is_absolute() && home.parent().is_some())?;
    owned_dir(&home, false)?;
    Ok(home)
}

fn small(path: &Path) -> io::Result<String> {
    ordinary(path, 4096)?;
    fs::read_to_string(path)
}

fn stage_name(s: &str) -> bool {
    s.strip_prefix("install-")
        .is_some_and(|id| id.len() == 6 && id.bytes().all(|b| b.is_ascii_alphanumeric()))
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Package {
    version: String,
    manifest: String,
    entry: String,
    wrapper: Option<String>,
}

fn package(base: &Path, managed: bool) -> io::Result<Package> {
    owned_dir(base, false)?;
    for dir in [
        "node_modules",
        "node_modules/relavium",
        "node_modules/relavium/dist",
    ] {
        owned_dir(&base.join(dir), false)?;
    }
    let manifest = base.join("node_modules/relavium/package.json");
    ordinary(&manifest, 128 << 10)?;
    #[derive(Deserialize)]
    struct Manifest {
        name: String,
        version: String,
        bin: Bin,
    }
    #[derive(Deserialize)]
    struct Bin {
        relavium: String,
    }
    let bytes = fs::read(manifest)?;
    let parsed: Manifest = serde_json::from_slice(&bytes)?;
    require(
        parsed.name == "relavium"
            && matches!(
                parsed.bin.relavium.as_str(),
                "dist/index.js" | "./dist/index.js"
            ),
    )?;
    stable_version(&parsed.version)?;
    let wrapper = if managed {
        let text = small(&base.join("relavium.mjs"))?;
        require(
            text.starts_with("#!/usr/bin/env node\nif (process.versions.modules !== '")
                && text.ends_with(
                    "} else {\n  await import('./node_modules/relavium/dist/index.js');\n}\n",
                ),
        )?;
        Some(hex::encode(Sha256::digest(text.as_bytes())))
    } else {
        None
    };
    Ok(Package {
        version: parsed.version,
        manifest: hex::encode(Sha256::digest(&bytes)),
        entry: digest(&base.join(ENTRY), 16 << 20)?,
        wrapper,
    })
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Snapshot {
    command: platform::Command,
    package: Package,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Backup {
    old: Snapshot,
    launcher: String,
}

fn conflict(_: Error) -> Error {
    Error::other("conflict")
}

pub(crate) fn inspect(layout: &Layout) -> io::Result<Option<Snapshot>> {
    let result = || {
        require(!exists(&layout.root.join(SAVED))?)?;
        platform::discover(layout)?
            .map(|command| {
                let package = command.validate(layout)?;
                Ok(Snapshot { command, package })
            })
            .transpose()
    };
    result().map_err(conflict)
}

fn backup(path: &Path, layout: &Layout) -> io::Result<Backup> {
    ordinary(path, 32 << 10)?;
    let b: Backup = serde_json::from_slice(&fs::read(path)?)?;
    require(valid_hash(&b.launcher) && b.old.package == b.old.command.validate(layout)?)?;
    Ok(b)
}

/// Only a deliberate install or offline request can initiate a switch.
/// The authenticated, tested version is immutable while the writer is held.
pub(crate) fn install(
    layout: &Layout,
    v: &Version,
    before: Option<Snapshot>,
    fresh: impl Fn() -> io::Result<()>,
) -> io::Result<()> {
    let _sessions = layout.exclusive()?;
    let folder = v.dir(layout)?;
    local::existing_history(&folder)?;
    let Some(old) = before else {
        if inspect(layout)?.is_some() {
            return Err(Error::other("conflict"));
        }
        fresh()?;
        return local::first_install_locked(layout, v);
    };
    if channel::number(&v.version)? < channel::number(&old.package.version)? {
        return Err(Error::other("older"));
    }
    let mut claim = claim::Claim::acquire(&folder)?;
    if inspect(layout)?.as_ref() != Some(&old) {
        return Err(Error::other("conflict"));
    }
    require(!exists(&layout.root.join("bootstrap"))?)?;
    let source = folder.join(LAUNCHER);
    let selection = Selection {
        protocol: 1,
        current: v.clone(),
        previous: None,
        launcher: digest(&source, 32 << 20)?,
    };
    let pending = layout.root.join(PENDING);
    require(!exists(&pending)? && !exists(&layout.root.join("selection.json"))?)?;
    let record = Backup {
        old,
        launcher: selection.launcher.clone(),
    };
    fresh()?;
    atomic(&pending, &serde_json::to_vec(&record)?)?;
    let mut switch = || {
        local::preserve_launcher(layout, &selection, &source)?;
        layout.select(&selection)?;
        if !record.old.command.primary(layout) {
            local::restore_missing_launcher(layout, &selection, &source)?;
        }
        require(record.old.command.validate(layout)? == record.old.package)?;
        fresh()?;
        claim.held()?;
        record.old.command.change(layout, &selection, true)
    };
    let result = switch();
    if let Err(e) = result {
        rollback(layout, &record)?;
        return Err(e);
    }
    finish(layout)
}

fn finish(layout: &Layout) -> io::Result<()> {
    require(!exists(&layout.root.join(SAVED))?)?;
    fs::rename(layout.root.join(PENDING), layout.root.join(SAVED))?;
    sync_dir(&layout.root)
}

fn rollback(layout: &Layout, b: &Backup) -> io::Result<()> {
    let state = layout.root.join("selection.json");
    if exists(&state)? {
        let selection = layout.selection()?;
        require(selection.launcher == b.launcher && selection.previous.is_none())?;
        b.old.command.change(layout, &selection, false)?;
        if !b.old.command.primary(layout) && exists(&layout.command)? {
            local::check_launcher(&layout.command, &b.launcher)?;
            fs::remove_file(&layout.command)?;
            sync_dir(
                layout
                    .command
                    .parent()
                    .ok_or_else(|| Error::other("conflict"))?,
            )?;
        }
        fs::remove_file(state)?;
        sync_dir(&layout.root)?;
    }
    let bootstrap = layout.root.join("bootstrap");
    if exists(&bootstrap)? {
        require(digest(&bootstrap, 32 << 20)? == b.launcher)?;
        fs::remove_file(bootstrap)?;
    }
    fs::remove_file(layout.root.join(PENDING))?;
    sync_dir(&layout.root)
}

/// A crash can leave the original command live, a partially switched set of
/// Windows shims, or a complete switch awaiting its receipt rename.
pub(crate) fn resume(layout: &Layout) -> io::Result<()> {
    let pending = layout.root.join(PENDING);
    if !exists(&pending)? {
        // A confirmed removal can finish just before retiring its receipt.
        let saved = layout.root.join(SAVED);
        if exists(&saved)?
            && !exists(&layout.root.join("selection.json"))?
            && exists(&layout.root.join("data.json"))?
            && !exists(&layout.root.join("bootstrap"))?
        {
            require(backup(&saved, layout)?.old.command.restored(layout)?)?;
            forget(layout)?;
            sync_dir(&layout.root)?;
        }
        return Ok(());
    }
    let _sessions = layout.exclusive()?;
    let b = backup(&pending, layout).map_err(conflict)?;
    require(!exists(&layout.root.join(SAVED))?)?;
    if !exists(&layout.root.join("selection.json"))? {
        return rollback(layout, &b);
    }
    let selection = layout.selection()?;
    require(selection.launcher == b.launcher && selection.previous.is_none())?;
    let v = &selection.current;
    let folder = v.dir(layout)?;
    archive::verify(&folder, TARGET, &v.version, &v.manifest)?;
    let _claim = claim::Claim::acquire(&folder)?;
    if b.old.command.active(layout, &selection)? {
        local::check_launcher(&layout.command, &b.launcher)?;
        return finish(layout);
    }
    rollback(layout, &b)
}

/// Validate the previous package and acquire its coordinator *before* the
/// removal intent makes the current version unavailable to new sessions.
pub(crate) fn restore(
    layout: &Layout,
    selection: &Selection,
    starting: bool,
    commit: impl FnOnce() -> io::Result<()>,
) -> io::Result<bool> {
    let path = layout.root.join(SAVED);
    if !exists(&path)? {
        commit()?;
        return Ok(false);
    }
    let refused = |_: Error| Error::other("backup");
    let b = backup(&path, layout).map_err(refused)?;
    require(selection.launcher == b.launcher).map_err(refused)?;
    let cmd = &b.old.command;
    if !starting && cmd.restored(layout).map_err(refused)? {
        return Ok(cmd.primary(layout));
    }
    let mut claim = claim::Claim::acquire(&selection.current.dir(layout)?)?;
    if starting && !cmd.active(layout, selection).map_err(refused)? {
        return Err(Error::other("backup"));
    }
    require(cmd.validate(layout).map_err(refused)? == b.old.package).map_err(refused)?;
    claim.held()?;
    commit()?;
    cmd.change(layout, selection, false).map_err(refused)?;
    Ok(cmd.primary(layout))
}

pub(crate) fn forget(layout: &Layout) -> io::Result<()> {
    let path = layout.root.join(SAVED);
    if exists(&path)? {
        ordinary(&path, 32 << 10)?;
        fs::remove_file(path)?;
    }
    Ok(())
}

#[cfg(windows)]
pub fn alias(layout: &Layout, exe: &Path) -> io::Result<()> {
    let selection = layout.selection()?;
    let path = layout.root.join(SAVED);
    ordinary(&path, 32 << 10)?;
    let b: Backup = serde_json::from_slice(&fs::read(path)?)?;
    let fixed = platform::alias()?;
    // Inspect the actual npm directory entry before resolving the executable.
    // A reparse point to another copy must not enroll a second location.
    local::check_launcher(&fixed, &selection.launcher)?;
    require(b.launcher == selection.launcher && exe == fixed.canonicalize()?)?;
    local::check_launcher(&layout.command, &selection.launcher)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn global_install_needs_the_named_command_and_ordinary_entry() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path();
        let folder = base.join("node_modules/relavium");
        fs::create_dir_all(folder.join("dist")).unwrap();
        let entry = base.join(ENTRY);
        fs::write(&entry, b"#!/usr/bin/env node\n").unwrap();
        let manifest = folder.join("package.json");
        for bin in [
            "./dist/index.js",
            "dist/index.js",
            "elsewhere",
            "../dist/index.js",
        ] {
            let data =
                serde_json::json!({"name":"relavium","version":"0.2.0","bin":{"relavium":bin}});
            fs::write(&manifest, data.to_string()).unwrap();
            assert_eq!(
                package(base, false).is_ok(),
                matches!(bin, "dist/index.js" | "./dist/index.js")
            );
        }
        fs::write(
            &manifest,
            r#"{"name":"relavium","version":"0.2.0","bin":{"relavium":"dist/index.js"}}"#,
        )
        .unwrap();
        assert!(package(base, true).is_err());
        fs::hard_link(&entry, base.join("second")).unwrap();
        assert!(package(base, false).is_err());
    }
}
