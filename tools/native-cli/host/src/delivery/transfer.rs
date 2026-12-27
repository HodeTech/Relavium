//! Only the writer creates or retires a transfer. Never scan for old directories
//! by prefix. Only the private scratch area in the durable intent is disposable.
use crate::*;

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
    atomic(&temp.path().join(INTENT), &marker)?;
    atomic(&layout.root.join(INTENT), &marker)?;
    Ok(temp)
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
        fs::remove_dir_all(dir)?;
    }
    fs::remove_file(path)?;
    sync_dir(&layout.root)
}

#[cfg(test)]
mod tests {
    use super::*;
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
        fs::write(scratch.join("archive"), b"partial").unwrap();
        reap(&layout).unwrap();
        assert!(!scratch.exists() && other.exists());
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
