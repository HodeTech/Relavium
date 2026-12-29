//! Explicit first installation may replace one proven, operator-owned npm
//! command. Never execute the old package, import preferences, or change PATH.
use crate::{
    ENTRY, LAUNCHER, Layout, Selection, TARGET, Version, archive, atomic, channel, digest, local,
    ordinary, owned_dir, require, stable_version, sync_dir, valid_hash,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Error};
use std::path::{Path, PathBuf};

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

// The website launcher is an exact generated program. Its only variable
// fields are the issuing Node ABI, architecture and verified npm version.
fn website_wrapper(text: &str, version: &str) -> bool {
    let Some((abi, rest)) = text
        .strip_prefix("#!/usr/bin/env node\nif (process.versions.modules !== '")
        .and_then(|s| s.split_once("' || process.arch !== '"))
    else {
        return false;
    };
    let Some((arch, body)) = rest.split_once("') {\n") else {
        return false;
    };
    let retry = if cfg!(windows) {
        "irm https://relavium.ai/install.ps1 | iex".to_owned()
    } else {
        format!(
            "(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash -s -- --version {version})"
        )
    };
    matches!(arch, "arm64" | "x64")
        && abi
            .parse::<u16>()
            .is_ok_and(|n| n > 0 && n.to_string() == abi)
        && body
            == format!(
                "  console.error('Node.js changed. Reinstall Relavium with the active Node.js (22 or newer) to rebuild SQLite.');\n  console.error('  {retry}');\n  process.exitCode = 1;\n}} else {{\n  await import('./{ENTRY}');\n}}\n"
            )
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
        require(website_wrapper(&text, &parsed.version))?;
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

fn receipt(path: &Path, selection: Option<&Selection>) -> io::Result<Backup> {
    ordinary(path, 32 << 10)?;
    let bytes = fs::read(path)?;
    if let Some(s) = selection {
        let hash = hex::encode(Sha256::digest(&bytes));
        require(s.npm_backup.as_ref() == Some(&hash))?;
    }
    let b: Backup = serde_json::from_slice(&bytes)?;
    require(valid_hash(&b.launcher) && selection.is_none_or(|s| s.launcher == b.launcher))?;
    Ok(b)
}

fn selected_backup(layout: &Layout, selection: &Selection) -> io::Result<Option<Backup>> {
    let saved = layout.root.join(SAVED);
    let pending = layout.root.join(PENDING);
    match (
        selection.npm_backup.is_some(),
        exists(&saved)?,
        exists(&pending)?,
    ) {
        (false, false, false) => Ok(None),
        (true, true, false) => receipt(&saved, Some(selection)).map(Some),
        (true, false, true) => {
            // The final switch completed before a crash, but the receipt
            // might still have its intent name. Never trust a partial set.
            let b = receipt(&pending, Some(selection))?;
            require(b.old.command.active(layout, selection)?)?;
            Ok(Some(b))
        }
        _ => Err(Error::other("backup")),
    }
}

pub fn verify_backup(layout: &Layout, selection: &Selection) -> io::Result<()> {
    if let Some(b) = selected_backup(layout, selection)? {
        require(
            b.old.package == b.old.command.validate(layout)?
                && b.old.command.active(layout, selection)?,
        )?;
    }
    Ok(())
}

/// Preflight the recorded command before publishing a repair intent. Only a
/// missing alias is repairable. Never replace a conflicting command.
pub(crate) fn missing_alias(layout: &Layout, selection: &Selection) -> io::Result<Option<PathBuf>> {
    let check = || {
        let Some(b) = selected_backup(layout, selection)? else {
            return Ok(None);
        };
        let cmd = &b.old.command;
        require(cmd.validate(layout)? == b.old.package)?;
        if cmd.primary(layout) {
            return Ok(None);
        }
        let path = cmd.alias_path()?;
        if !exists(&path)? {
            return Ok(Some(path));
        }
        require(cmd.active(layout, selection)?)?;
        Ok(None)
    };
    check().map_err(|_: Error| Error::other("backup"))
}

/// The active installation may be damaged. Use the verified repair payload
/// to acquire the same coordinator as the npm installer.
pub(crate) fn repair_alias(layout: &Layout, selection: &Selection, fresh: &Path) -> io::Result<()> {
    let Some(path) = missing_alias(layout, selection)? else {
        return Ok(());
    };
    let mut claim = claim::Claim::acquire(fresh)?;
    require(missing_alias(layout, selection)?.as_ref() == Some(&path))?;
    local::check_launcher(&layout.command, &selection.launcher)?;
    claim.held()?;
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&layout.command, &path)?;
        sync_dir(path.parent().ok_or_else(|| Error::other("backup"))?)?;
    }
    #[cfg(windows)]
    local::restore_missing_launcher(
        &Layout {
            root: layout.root.clone(),
            command: path,
        },
        selection,
        &layout.command,
    )?;
    verify_backup(layout, selection)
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
    let record = Backup {
        old,
        launcher: digest(&source, 32 << 20)?,
    };
    let bytes = serde_json::to_vec(&record)?;
    let selection = Selection {
        protocol: 1,
        current: v.clone(),
        previous: None,
        launcher: record.launcher.clone(),
        npm_backup: Some(hex::encode(Sha256::digest(&bytes))),
    };
    let pending = layout.root.join(PENDING);
    require(!exists(&pending)? && !exists(&layout.root.join("selection.json"))?)?;
    fresh()?;
    atomic(&pending, &bytes)?;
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
        rollback(layout, &record, Some(&mut claim))?;
        return Err(e);
    }
    finish(layout)
}

fn finish(layout: &Layout) -> io::Result<()> {
    require(!exists(&layout.root.join(SAVED))?)?;
    fs::rename(layout.root.join(PENDING), layout.root.join(SAVED))?;
    sync_dir(&layout.root)
}

fn rollback(layout: &Layout, b: &Backup, claim: Option<&mut claim::Claim>) -> io::Result<()> {
    let state = layout.root.join("selection.json");
    if exists(&state)? {
        let selection = layout.selection()?;
        require(selection.launcher == b.launcher && selection.previous.is_none())?;
        // A crash before switching needs only native state cleanup. Never
        // modify npm files without a live coordinator, even if they changed
        // between the initial inspection and this check.
        if !b.old.command.restored(layout)? {
            let claim = claim.ok_or_else(|| Error::other("conflict"))?;
            claim.held()?;
            b.old.command.change(layout, &selection, false)?;
        }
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
            let b = receipt(&saved, None)?;
            require(
                b.old.package == b.old.command.validate(layout)?
                    && b.old.command.restored(layout)?,
            )?;
            forget(layout)?;
            sync_dir(&layout.root)?;
        }
        return Ok(());
    }
    let _sessions = layout.exclusive()?;
    require(!exists(&layout.root.join(SAVED))?)?;
    if !exists(&layout.root.join("selection.json"))? {
        let b = receipt(&pending, None).map_err(conflict)?;
        require(
            b.old.package == b.old.command.validate(layout)? && b.old.command.restored(layout)?,
        )?;
        return rollback(layout, &b, None);
    }
    let selection = layout.selection()?;
    let b = receipt(&pending, Some(&selection)).map_err(conflict)?;
    require(selection.previous.is_none() && b.old.package == b.old.command.validate(layout)?)?;
    // An unchanged npm command remains usable even when the staged runtime
    // has since disappeared. A partial Windows switch still requires a claim.
    if b.old.command.restored(layout)? {
        return rollback(layout, &b, None);
    }
    let v = &selection.current;
    let folder = v.dir(layout)?;
    archive::verify(&folder, TARGET, &v.version, &v.manifest)?;
    let mut claim = claim::Claim::acquire(&folder)?;
    require(b.old.package == b.old.command.validate(layout)?)?;
    if b.old.command.active(layout, &selection)? {
        local::check_launcher(&layout.command, &b.launcher)?;
        claim.held()?;
        return finish(layout);
    }
    rollback(layout, &b, Some(&mut claim))
}

/// Validate the previous package and acquire its coordinator *before* the
/// removal intent makes the current version unavailable to new sessions.
pub(crate) fn restore(
    layout: &Layout,
    selection: &Selection,
    starting: bool,
    commit: impl FnOnce() -> io::Result<()>,
) -> io::Result<bool> {
    let refused = |_: Error| Error::other("backup");
    require(!exists(&layout.root.join(PENDING))?).map_err(refused)?;
    let Some(b) = selected_backup(layout, selection).map_err(refused)? else {
        commit()?;
        return Ok(false);
    };
    let cmd = &b.old.command;
    require(cmd.validate(layout).map_err(refused)? == b.old.package).map_err(refused)?;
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
    require(selected_backup(layout, &selection)?.is_some())?;
    let fixed = platform::alias()?;
    // Inspect the actual npm directory entry before resolving the executable.
    // A reparse point to another copy must not enroll a second location.
    local::check_launcher(&fixed, &selection.launcher)?;
    require(exe == fixed.canonicalize()?)?;
    local::check_launcher(&layout.command, &selection.launcher)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn managed_wrapper_matches_the_website_template_only() {
        let source = include_str!("../../../website/install-common.cjs");
        let start = source.find("#!/usr/bin/env node").unwrap();
        let (template, _) = source[start..].split_once('`').unwrap();
        let retry = if cfg!(windows) {
            "irm https://relavium.ai/install.ps1 | iex"
        } else {
            "(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash -s -- --version 0.2.0)"
        };
        for (abi, arch, valid) in [
            ("127", "x64", true),
            ("137", "arm64", true),
            ("127'", "x64", false),
            ("", "x64", false),
            ("137", "ia32", false),
        ] {
            let text = template
                .replace("${process.versions.modules}", abi)
                .replace("${process.arch}", arch)
                .replace("${retry}", retry)
                .replace("${entry}", ENTRY);
            assert_eq!(website_wrapper(&text, "0.2.0"), valid);
            assert!(!website_wrapper(
                &text.replace("process.exitCode = 1", "process.exitCode = 0"),
                "0.2.0"
            ));
            if cfg!(unix) {
                assert!(!website_wrapper(&text, "0.2.1"));
            }
        }
    }

    #[test]
    fn a_bound_backup_must_exist_and_match_the_exact_receipt() {
        let temp = tempfile::tempdir().unwrap();
        let layout = Layout {
            root: temp.path().to_owned(),
            command: temp.path().join("unused"),
        };
        let mut selection = Selection {
            protocol: 1,
            current: Version {
                version: "0.2.0".into(),
                manifest: "a".repeat(64),
            },
            previous: None,
            launcher: "b".repeat(64),
            npm_backup: None,
        };
        assert!(
            serde_json::to_value(&selection)
                .unwrap()
                .get("npmBackup")
                .is_none()
        );
        verify_backup(&layout, &selection).unwrap();
        selection.npm_backup = Some("c".repeat(64));
        assert_eq!(
            serde_json::to_value(&selection).unwrap()["npmBackup"],
            "c".repeat(64)
        );
        assert!(verify_backup(&layout, &selection).is_err());
        let removed = || panic!("missing backups must stop before removal");
        assert!(restore(&layout, &selection, true, removed).is_err());
        fs::write(layout.root.join(SAVED), b"{}").unwrap();
        assert!(verify_backup(&layout, &selection).is_err());
        assert!(restore(&layout, &selection, true, removed).is_err());
        selection.npm_backup = None;
        assert!(verify_backup(&layout, &selection).is_err());
    }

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

#[cfg(all(test, unix))]
mod lifecycle;
