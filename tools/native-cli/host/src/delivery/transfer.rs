//! Only the writer creates or retires a transfer. Never scan for old directories
//! by prefix. Only the private scratch area in the durable intent is disposable.
use crate::{Layout, atomic, local, ordinary, owned_dir, read_record, require, sync_dir};
use std::fs;
use std::io::{self, Error};

const INTENT: &str = "transfer.json";

pub(super) fn begin(layout: &Layout) -> io::Result<tempfile::TempDir> {
    reap(layout)?;
    let mut builder = tempfile::Builder::new();
    builder.prefix("transfer-").rand_bytes(20);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    let temp = builder.tempdir_in(&layout.root)?;
    owned_dir(temp.path(), false)?;
    let name = temp
        .path()
        .file_name()
        .and_then(|v| v.to_str())
        .ok_or_else(|| Error::other("changed"))?;
    let marker = serde_json::to_vec(name)?;
    // TempDir recursively deletes its contents on drop, even on errors. Keep
    // its work in a child so that cleanup cannot retire the proof first.
    let work = local::private_temp(temp.path())?;
    atomic(&temp.path().join(INTENT), &marker)?;
    publish(layout, temp, &marker)?;
    Ok(work)
}

fn publish(layout: &Layout, temp: tempfile::TempDir, marker: &[u8]) -> io::Result<()> {
    atomic(&layout.root.join(INTENT), marker)?;
    let _ = temp.keep();
    Ok(())
}

pub(super) fn reap(layout: &Layout) -> io::Result<()> {
    let path = layout.root.join(INTENT);
    if !path.try_exists()? {
        return Ok(());
    }
    let name: String = read_record(&path)?;
    require(
        name.strip_prefix("transfer-")
            .is_some_and(|v| v.len() == 20 && v.bytes().all(|b| b.is_ascii_alphanumeric())),
    )?;
    let dir = layout.root.join(&name);
    if dir.try_exists()? {
        owned_dir(&dir, false)?;
        require(read_record::<String>(&dir.join(INTENT))? == name)?;
        // Retain both proofs until recursive cleanup is durable. An interruption
        // after retiring the root record can leave an empty marker directory.
        // Never infer permission to delete a directory from its name alone.
        for item in dir.read_dir()? {
            let entry = item?;
            if entry.file_name() == INTENT {
                continue;
            }
            let child = entry.path();
            if entry.file_type()?.is_dir() {
                owned_dir(&child, false)?;
                fs::remove_dir_all(child)?;
            } else {
                ordinary(&child, 128 << 20)?;
                fs::remove_file(child)?;
            }
        }
        sync_dir(&dir)?;
        fs::remove_file(path)?;
        sync_dir(&layout.root)?;
        fs::remove_file(dir.join(INTENT))?;
        fs::remove_dir(dir)?;
    } else {
        fs::remove_file(path)?;
    }
    sync_dir(&layout.root)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failed_intent_write_drops_the_private_tree() -> io::Result<()> {
        let home = tempfile::tempdir()?;
        let layout = Layout {
            root: home.path().into(),
            command: home.path().join("unused"),
        };
        fs::create_dir(layout.root.join(INTENT))?;
        let temp = tempfile::tempdir_in(&layout.root)?;
        let path = temp.path().to_owned();
        fs::write(path.join(INTENT), "marker")?;
        assert!(publish(&layout, temp, b"marker").is_err());
        assert!(!path.exists());
        assert!(layout.root.join(INTENT).is_dir());
        Ok(())
    }
    #[test]
    fn reap_only_interrupted_private_work() {
        let home = tempfile::tempdir().unwrap();
        let layout = Layout {
            root: home.path().into(),
            command: home.path().join("unused"),
        };
        let other = layout.root.join("transfer-00000000000000000000");
        fs::create_dir(&other).unwrap();
        let scratch = begin(&layout).unwrap().keep();
        let parent = scratch.parent().unwrap();
        fs::write(scratch.join("archive"), b"partial").unwrap();
        assert!(parent.join(INTENT).is_file());
        reap(&layout).unwrap();
        assert!(!parent.exists() && other.exists());
        let work = begin(&layout).unwrap();
        let parent = work.path().parent().unwrap().to_owned();
        work.close().unwrap();
        // Simulate an interruption after deleting the work and before retiring
        // the root record. A second cleanup can still authenticate the marker.
        assert!(parent.join(INTENT).is_file());
        reap(&layout).unwrap();
        assert!(!parent.exists() && !layout.root.join(INTENT).exists());
        for name in ["../versions", "transfer-00000000000000000000"] {
            atomic(
                &layout.root.join(INTENT),
                &serde_json::to_vec(name).unwrap(),
            )
            .unwrap();
            assert!(reap(&layout).is_err());
            assert!(other.exists());
        }
    }
}
