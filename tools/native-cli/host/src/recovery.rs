//! Local maintenance uses the same writer and session guards as activation.
//! Keep the user's data, trust checkpoint and unrecognized files untouched.
use crate::channel::Channel;
use crate::trust::{self, Source};
use crate::*;
use serde_json::{Value, json};

pub fn remember(layout: &Layout, v: &Version) -> io::Result<()> {
    v.validate()?;
    let receipts = layout.root.join("installed");
    owned_dir(&receipts, true)?;
    let path = receipts.join(&v.version);
    if path.try_exists()? {
        return require(read_record::<Version>(&path)? == *v);
    }
    atomic(&path, &serde_json::to_vec(v)?)
}

fn verified_removals(layout: &Layout, keep: &[&Version]) -> io::Result<Vec<(PathBuf, Version)>> {
    let receipts = layout.root.join("installed");
    owned_dir(&receipts, false)?;
    let mut removals = Vec::new();
    for item in receipts.read_dir()? {
        let path = item?.path();
        let v: Version = read_record(&path)?;
        v.validate()?;
        require(path == receipts.join(&v.version))?;
        if keep.contains(&&v) {
            continue;
        }
        if layout.root.join("versions").join(&v.version).try_exists()? {
            archive::verify(&v.dir(layout)?, TARGET, &v.version, &v.manifest)?;
        }
        removals.push((path, v));
    }
    Ok(removals)
}

fn delete(layout: &Layout, removals: Vec<(PathBuf, Version)>) -> io::Result<()> {
    for (path, v) in removals {
        let folder = layout.root.join("versions").join(&v.version);
        if folder.try_exists()? {
            // Never traverse a foreign or changed version. A private rename
            // detaches the complete directory before deleting verified files.
            archive::verify(&v.dir(layout)?, TARGET, &v.version, &v.manifest)?;
            let trash = local::private_temp(&layout.root)?;
            fs::rename(&folder, trash.path().join("old"))?;
            trash.close()?;
        }
        fs::remove_file(path)?;
    }
    sync_dir(&layout.root.join("versions"))?;
    sync_dir(&layout.root.join("installed"))
}

/// A post-commit housekeeping error must never report a failed selection.
pub fn prune(layout: &Layout, selection: &Selection) -> io::Result<()> {
    let mut keep = vec![&selection.current];
    if let Some(previous) = &selection.previous {
        keep.push(previous);
    }
    delete(layout, verified_removals(layout, &keep)?)
}

pub fn remove(layout: &Layout) -> io::Result<Value> {
    let _sessions = layout.exclusive()?;
    let selection = layout.selection()?;
    let removals = verified_removals(layout, &[])?;
    require(removals.iter().any(|(_, v)| v == &selection.current))?;
    // Resume after an interruption between unlink and selection removal.
    if layout.command.symlink_metadata().is_ok() {
        local::check_launcher(&layout.command, &selection.launcher)?;
        fs::remove_file(&layout.command)?;
        sync_dir(
            layout
                .command
                .parent()
                .ok_or_else(|| Error::other("missing bin"))?,
        )?;
    }
    delivery::clear(layout)?;
    delete(layout, removals)?;
    fs::remove_file(layout.root.join("selection.json"))?;
    sync_dir(&layout.root)?;
    Ok(json!({"state":"removed"}))
}

pub fn repair(layout: &Layout, source: Source) -> io::Result<Value> {
    let old = layout.selection()?;
    let repo = trust::open(layout, source)?;
    let channel = Channel::verified(&repo)?;
    let r = channel.find(&old.current.version)?;
    require(r.identity() == old.current && r.min_launcher <= 1)?;
    // A damaged version stays in quarantine. The installer never deletes
    // extra files or tries to infer the cause of corruption.
    let temp = local::private_temp(&layout.root)?;
    let staging = Layout {
        root: temp.path().into(),
        command: temp.path().join("unused"),
    };
    owned_dir(&staging.root.join("versions"), true)?;
    let v = delivery::verified_stage(&staging, &repo, r)?;
    let fresh = v.dir(&staging)?;
    let _sessions = layout.exclusive()?;
    require(layout.selection()?.current == v)?;
    if layout.command.symlink_metadata().is_ok() {
        local::check_launcher(&layout.command, &old.launcher)?;
    }
    let parent = layout.root.join("versions");
    let dest = parent.join(&v.version);
    let backup = if dest.try_exists()? {
        owned_dir(&dest, false)?;
        let path = tempfile::Builder::new()
            .prefix("quarantine-")
            .tempdir_in(&layout.root)?
            .keep()
            .join(&v.version);
        fs::rename(&dest, &path)?;
        Some(path)
    } else {
        None
    };
    if let Err(e) = fs::rename(fresh, &dest) {
        if let Some(path) = backup {
            fs::rename(path, dest)?;
        }
        return Err(e);
    }
    sync_dir(&parent)?;
    remember(layout, &v)?;
    if !layout.command.try_exists()? {
        local::restore_missing_launcher(layout, &old, &dest.join(LAUNCHER))?;
    }
    Ok(json!({"state":"repaired","version":v.version}))
}
