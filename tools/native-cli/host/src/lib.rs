pub mod archive;
pub mod channel;
pub mod delivery;
pub mod local;
pub mod progress;
pub mod recovery;
pub mod takeover;
pub mod trust;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Error};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub const TARGET: &str = env!("RELAVIUM_TARGET");
pub const ENTRY: &str = "node_modules/relavium/dist/index.js";
pub const RUNTIME: &str = if cfg!(windows) {
    "runtime/Relavium.exe"
} else {
    "runtime/Relavium"
};
pub const LAUNCHER: &str = if cfg!(windows) {
    "launcher.exe"
} else {
    "launcher"
};
pub const HELPER: &str = if cfg!(windows) {
    "maintain.exe"
} else {
    "maintain"
};

pub fn require(ok: bool) -> io::Result<()> {
    if ok {
        Ok(())
    } else {
        Err(Error::other("delivery check failed"))
    }
}

pub fn digest(file: &Path, limit: u64) -> io::Result<String> {
    ordinary(file, limit)?;
    let mut hash = Sha256::new();
    let count = io::copy(&mut File::open(file)?.take(limit + 1), &mut hash)?;
    require(count <= limit)?;
    Ok(hex::encode(hash.finalize()))
}

fn regular(info: &fs::Metadata) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // SAFETY: getuid has no arguments or preconditions.
        require(info.uid() == unsafe { libc::getuid() } && info.mode() & 0o022 == 0)?;
        if info.is_file() {
            require(info.nlink() == 1)?;
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        require(info.file_attributes() & 0x400 == 0)?;
    }
    require(!info.is_symlink())
}

pub fn ordinary(file: &Path, limit: u64) -> io::Result<()> {
    #[cfg(windows)]
    windows::validate(file)?;
    let info = file.symlink_metadata()?;
    regular(&info)?;
    require(info.is_file() && info.len() <= limit)
}

pub fn owned_dir(path: &Path, create: bool) -> io::Result<()> {
    if create && !path.try_exists()? {
        let builder = fs::DirBuilder::new();
        #[cfg(unix)]
        let mut builder = builder;
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        match builder.create(path) {
            Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(e),
            _ => {}
        }
    }
    #[cfg(windows)]
    windows::validate(path)?;
    let info = path.symlink_metadata()?;
    regular(&info)?;
    require(info.is_dir())
}

pub fn sync_dir(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        File::open(path)?.sync_all()?;
    }
    #[cfg(windows)]
    let _ = path;
    Ok(())
}

pub fn atomic(file: &Path, bytes: &[u8]) -> io::Result<()> {
    let parent = file.parent().ok_or_else(|| Error::other("no parent"))?;
    owned_dir(parent, false)?;
    if file.try_exists()? {
        ordinary(file, 8 << 20)?;
    }
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    tmp.persist(file)?;
    sync_dir(parent)
}

pub fn read_record<T: serde::de::DeserializeOwned>(file: &Path) -> io::Result<T> {
    ordinary(file, 8192)?;
    Ok(serde_json::from_slice(&fs::read(file)?)?)
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Version {
    pub version: String,
    pub manifest: String,
}

pub fn stable_version(version: &str) -> io::Result<()> {
    let n = semver::Version::parse(version).map_err(Error::other)?;
    require(
        n.pre.is_empty()
            && n.build.is_empty()
            && n.major == 0
            && n.minor < 1_000_000_000
            && n.patch < 1_000_000_000,
    )
}

impl Version {
    pub fn validate(&self) -> io::Result<()> {
        stable_version(&self.version)?;
        require(valid_hash(&self.manifest))
    }
    pub fn dir(&self, dirs: &Layout) -> io::Result<PathBuf> {
        self.validate()?;
        let folder = dirs.root.join("versions").join(&self.version);
        owned_dir(&folder, false)?;
        Ok(folder)
    }
}

pub fn valid_hash(text: &str) -> bool {
    text.len() == 64
        && text
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    pub protocol: u32,
    pub current: Version,
    pub previous: Option<Version>,
    pub launcher: String,
    #[serde(default, rename = "npmBackup", skip_serializing_if = "Option::is_none")]
    pub npm_backup: Option<String>,
}

pub struct Layout {
    pub root: PathBuf,
    pub command: PathBuf,
}
impl Layout {
    pub fn discover(create: bool) -> io::Result<Self> {
        #[cfg(unix)]
        let home = std::env::home_dir().ok_or_else(|| Error::other("home unavailable"))?;
        #[cfg(windows)]
        let home = PathBuf::from(
            std::env::var_os("LOCALAPPDATA")
                .ok_or_else(|| Error::other("local app data unavailable"))?,
        );
        require(home.is_absolute())?;
        owned_dir(&home, false)?;
        #[cfg(unix)]
        let (root, bin) = {
            let local = home.join(".local");
            owned_dir(&local, create)?;
            owned_dir(&local.join("share"), create)?;
            (local.join("share/relavium-native"), local.join("bin"))
        };
        #[cfg(windows)]
        let (root, bin) = (home.join("Relavium"), home.join("Relavium/bin"));
        owned_dir(&root, create)?;
        owned_dir(&bin, create)?;
        owned_dir(&root.join("versions"), create)?;
        Ok(Self {
            root,
            command: bin.join(if cfg!(windows) {
                "relavium.exe"
            } else {
                "relavium"
            }),
        })
    }

    pub fn lock(&self, name: &str) -> io::Result<File> {
        let path = self.root.join(name);
        let mut opts = OpenOptions::new();
        opts.read(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        if !path.try_exists()? {
            opts.create_new(true);
        } else {
            ordinary(&path, 0)?;
        }
        let fd = opts.open(&path)?;
        regular(&fd.metadata()?)?;
        #[cfg(windows)]
        windows::validate(&path)?;
        Ok(fd)
    }

    /// Keep this guard through selection changes. On Windows the runtime
    /// retains an inherited deny-write handle even if its launcher exits.
    pub fn exclusive(&self) -> io::Result<File> {
        let sessions = self.lock("sessions")?;
        sessions.try_lock()?;
        #[cfg(windows)]
        if let Err(error) = self.lock("runtime-lease") {
            use windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION;
            if error.raw_os_error() == Some(ERROR_SHARING_VIOLATION as i32) {
                return Err(io::ErrorKind::WouldBlock.into());
            }
            return Err(error);
        }
        Ok(sessions)
    }

    pub fn selection(&self) -> io::Result<Selection> {
        let value: Selection = read_record(&self.root.join("selection.json"))?;
        require(value.protocol == 1 && valid_hash(&value.launcher))?;
        require(value.npm_backup.as_deref().is_none_or(valid_hash))?;
        value.current.validate()?;
        if let Some(prev) = &value.previous {
            prev.validate()?;
        }
        Ok(value)
    }

    pub fn select(&self, value: &Selection) -> io::Result<()> {
        atomic(
            &self.root.join("selection.json"),
            &serde_json::to_vec(value)?,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_ambiguous_version_paths() {
        for version in [
            "../x",
            "0.2.0/dev",
            "1.0.0",
            "0.1.1-a",
            "0.1.1+meta",
            "0.001.1",
            "0.3.4",
        ] {
            let v = Version {
                version: version.into(),
                manifest: "a".repeat(64),
            };
            assert_eq!(v.validate().is_ok(), version == "0.3.4");
        }
    }
    #[test]
    fn lock_excludes_activators() {
        let d = tempfile::tempdir().unwrap();
        let layout = Layout {
            root: d.path().to_path_buf(),
            command: d.path().join("unused"),
        };
        let reader = layout.lock("sessions").unwrap();
        reader.lock_shared().unwrap();
        let writer = layout.lock("sessions").unwrap();
        assert!(writer.try_lock().is_err());
        drop(reader);
        writer.try_lock().unwrap();
    }
}

#[cfg(windows)]
pub mod windows;
