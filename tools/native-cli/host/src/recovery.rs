//! Local maintenance uses the same writer and session guards as activation.
//! Keep the user's data, trust checkpoint and unrecognized files untouched.
use crate::channel::Channel;
use crate::trust::{self, Source};
use crate::{
    LAUNCHER, Layout, Selection, TARGET, Version, archive, atomic, delivery, digest, local,
    owned_dir, read_record, require, sync_dir, takeover, valid_hash,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs;
use std::io::{self, Error};
use std::path::PathBuf;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DataCheckpoint {
    pub version: String,
    pub data: String,
}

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
        if !path
            .file_name()
            .and_then(|s| s.to_str())
            .is_some_and(|s| semver::Version::parse(s).is_ok())
        {
            continue;
        }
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
    let intent = layout.root.join("removing.json");
    let state = layout.root.join("selection.json");
    let removals = verified_removals(layout, &[])?;
    let starting = !intent.try_exists()?;
    let selection = if !starting {
        let v: Selection = read_record(&intent)?;
        v.current.validate()?;
        require(
            v.protocol == 1
                && valid_hash(&v.launcher)
                && v.npm_backup.as_deref().is_none_or(valid_hash),
        )?;
        if state.try_exists()? {
            require(layout.selection()? == v)?;
        }
        v
    } else {
        let v = layout.selection()?;
        require(removals.iter().any(|(_, r)| r == &v.current))?;
        if layout.command.symlink_metadata().is_ok() {
            local::check_launcher(&layout.command, &v.launcher)?;
        }
        let saved = layout.root.join("bootstrap");
        if saved.try_exists()? {
            require(digest(&saved, 32 << 20)? == v.launcher)?;
        }
        v
    };
    let primary = takeover::restore(layout, &selection, starting, || {
        if !starting {
            return Ok(());
        }
        let v = &selection;
        let checkpoint = DataCheckpoint {
            version: v.current.version.clone(),
            data: archive::data(layout, &v.current)?,
        };
        atomic(
            &layout.root.join("data.json"),
            &serde_json::to_vec(&checkpoint)?,
        )?;
        atomic(&intent, &serde_json::to_vec(v)?)
    })?;
    if !primary && layout.command.symlink_metadata().is_ok() {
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
    let saved = layout.root.join("bootstrap");
    if saved.try_exists()? {
        require(digest(&saved, 32 << 20)? == selection.launcher)?;
        fs::remove_file(saved)?;
    }
    if state.try_exists()? {
        fs::remove_file(state)?;
    }
    sync_dir(&layout.root)?;
    fs::remove_file(intent)?;
    takeover::forget(layout)?;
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
    require(layout.selection()? == old)?;
    takeover::missing_alias(layout, &old)?;
    if layout.command.symlink_metadata().is_ok() {
        local::check_launcher(&layout.command, &old.launcher)?;
    }
    let source = if layout.command.symlink_metadata().is_ok() {
        layout.command.clone()
    } else {
        fresh.join(LAUNCHER)
    };
    local::preserve_launcher(layout, &old, &source)?;
    remember(layout, &v)?;
    let next = layout.root.join("repair-next");
    repo.require_fresh()?;
    fs::rename(&fresh, &next)?;
    sync_dir(&layout.root)?;
    finish_repair(layout, &old)?;
    Ok(json!({"state":"repaired","version":v.version}))
}

/// The verified replacement directory is the intent. Old and new must have
/// exactly the selected manifest. Only this code may move the old directory.
pub fn resume_repair(layout: &Layout) -> io::Result<()> {
    if layout.root.join("repair-next").try_exists()? {
        let _sessions = layout.exclusive()?;
        let old = layout.selection()?;
        if let Err(error) = finish_repair(layout, &old) {
            if delivery::reason(&error) == "busy" {
                return Err(error);
            }
            // Only set aside a failed intent when the live selection is intact.
            let v = &old.current;
            archive::verify(&v.dir(layout)?, TARGET, &v.version, &v.manifest)?;
            local::check_launcher(&layout.command, &old.launcher)?;
            let next = layout.root.join("repair-next");
            if !next.try_exists()? {
                return Err(error);
            }
            owned_dir(&next, false)?;
            let saved = tempfile::Builder::new()
                .prefix("quarantine-")
                .tempdir_in(&layout.root)?
                .keep();
            fs::rename(&next, saved.join("repair-next"))?;
            sync_dir(&saved)?;
            sync_dir(&layout.root)?;
        }
    }
    Ok(())
}

fn finish_repair(layout: &Layout, old: &Selection) -> io::Result<()> {
    let next = layout.root.join("repair-next");
    let v = &old.current;
    let parent = layout.root.join("versions");
    let dest = parent.join(&v.version);
    archive::verify(&next, TARGET, &v.version, &v.manifest)?;
    if layout.command.symlink_metadata().is_ok() {
        local::check_launcher(&layout.command, &old.launcher)?;
        local::preserve_launcher(layout, old, &layout.command)?;
    } else {
        let saved = layout.root.join("bootstrap");
        if !saved.try_exists()? {
            local::preserve_launcher(layout, old, &next.join(LAUNCHER))?;
        }
        local::restore_missing_launcher(layout, old, &saved)?;
    }
    takeover::repair_alias(layout, old, &next)?;
    remember(layout, v)?;
    if dest.try_exists()? {
        owned_dir(&dest, false)?;
        let quarantine = tempfile::Builder::new()
            .prefix("quarantine-")
            .tempdir_in(&layout.root)?
            .keep();
        fs::rename(&dest, quarantine.join(&v.version))?;
        sync_dir(&quarantine)?;
        sync_dir(&parent)?;
    }
    fs::rename(&next, &dest)?;
    sync_dir(&parent)?;
    sync_dir(&layout.root)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remove_resumes_after_content_and_receipts_are_gone() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        let layout = Layout {
            command: root.join("unused"),
            root,
        };
        for dir in ["versions", "installed"] {
            owned_dir(&layout.root.join(dir), true).unwrap();
        }
        let selection = Selection {
            protocol: 1,
            current: Version {
                version: "0.2.0".into(),
                manifest: "0".repeat(64),
            },
            previous: None,
            launcher: "a".repeat(64),
            npm_backup: None,
        };
        layout.select(&selection).unwrap();
        assert!(remove(&layout).is_err());
        let intent = layout.root.join("removing.json");
        atomic(&intent, &serde_json::to_vec(&selection).unwrap()).unwrap();
        remove(&layout).unwrap();
        assert!(!intent.exists() && !layout.root.join("selection.json").exists());
    }
}
