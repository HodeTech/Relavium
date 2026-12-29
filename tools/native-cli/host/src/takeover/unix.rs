use super::{Package, exists, home, package, small, stage_name};
use crate::{ENTRY, Layout, Selection, local, owned_dir, require, sync_dir};
use serde::{Deserialize, Serialize};
use std::ffi::OsStr;
use std::fs;
use std::io::{self, Error};
use std::os::unix::{
    ffi::OsStrExt,
    fs::{MetadataExt, symlink},
};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Command {
    prefix: String,
    target: String,
}

// PATH selects a candidate only within known per-user global npm roots.
// It never grants permission to edit a checkout or shared system prefix.
fn supported(prefix: &str) -> bool {
    matches!(prefix, ".local" | ".npm-global" | ".npm-packages" | ".npm")
        || prefix
            .strip_prefix(".nvm/versions/node/v")
            .is_some_and(|v| {
                semver::Version::parse(v).is_ok_and(|n| n.pre.is_empty() && n.build.is_empty())
            })
}

fn link(path: &Path) -> io::Result<PathBuf> {
    let info = path.symlink_metadata()?;
    // SAFETY: getuid takes no arguments.
    require(info.is_symlink() && info.nlink() == 1 && info.uid() == unsafe { libc::getuid() })?;
    fs::read_link(path)
}

pub(super) fn discover(layout: &Layout) -> io::Result<Option<Command>> {
    let home = home()?;
    let mut prefix = exists(&layout.command)?.then_some(".local".to_owned());
    for bin in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        if !bin.is_absolute() {
            continue;
        }
        let exe = bin.join("relavium");
        if !exe
            .metadata()
            .is_ok_and(|m| m.is_file() && m.mode() & 0o111 != 0)
        {
            continue;
        }
        if let Ok(path) = bin.strip_prefix(&home)
            && let Some(name) = path
                .to_str()
                .and_then(|p| p.strip_suffix("/bin"))
                .filter(|s| supported(s))
        {
            require(prefix.as_deref().is_none_or(|old| old == name))?;
            prefix = Some(name.to_owned());
        }
        break;
    }
    prefix
        .map(|prefix| {
            let target = link(&home.join(&prefix).join("bin/relavium"))?
                .into_os_string()
                .into_string()
                .map_err(|_| Error::other("conflict"))?;
            Ok(Command { prefix, target })
        })
        .transpose()
}

impl Command {
    pub(super) fn primary(&self, _: &Layout) -> bool {
        self.prefix == ".local"
    }

    pub(super) fn alias_path(&self) -> io::Result<PathBuf> {
        Ok(self.bin()?.join("relavium"))
    }

    fn bin(&self) -> io::Result<PathBuf> {
        require(supported(&self.prefix))?;
        let mut dir = home()?;
        for part in self.prefix.split('/').chain(["bin"]) {
            dir.push(part);
            owned_dir(&dir, false)?;
        }
        Ok(dir)
    }

    pub(super) fn validate(&self, layout: &Layout) -> io::Result<Package> {
        let bin = self.bin()?;
        let prefix = bin.parent().ok_or_else(|| Error::other("conflict"))?;
        let target = Path::new(&self.target);
        let global = prefix.join("lib").join(ENTRY);
        let result = if target.as_os_str() == global.as_os_str()
            || self.target == format!("../lib/{ENTRY}")
        {
            package(&prefix.join("lib"), false)?
        } else {
            require(self.primary(layout))?;
            let store = prefix.join("share/relavium-cli");
            owned_dir(&store, false)?;
            let stage = target.parent().ok_or_else(|| Error::other("conflict"))?;
            let name = stage
                .file_name()
                .and_then(OsStr::to_str)
                .ok_or_else(|| Error::other("conflict"))?;
            require(
                stage_name(name)
                    && store.join(name).join("relavium.mjs").as_os_str() == target.as_os_str(),
            )?;
            let pkg = package(stage, true)?;
            require(small(&stage.join(".relavium-install"))? == format!("{}\n", pkg.version))?;
            pkg
        };
        require(target.is_absolute() || self.target == format!("../lib/{ENTRY}"))?;
        require(bin.join(target).metadata()?.mode() & 0o111 != 0)?;
        Ok(result)
    }

    fn native(&self, path: &Path, layout: &Layout, s: &Selection) -> io::Result<()> {
        if self.primary(layout) {
            local::check_launcher(path, &s.launcher)
        } else {
            require(link(path)?.as_os_str() == layout.command.as_os_str())
        }
    }
    fn old(&self, path: &Path) -> io::Result<()> {
        require(link(path)?.as_os_str() == Path::new(&self.target).as_os_str())
    }
    pub(super) fn active(&self, layout: &Layout, s: &Selection) -> io::Result<bool> {
        let p = self.bin()?.join("relavium");
        if self.native(&p, layout, s).is_ok() {
            return Ok(true);
        }
        self.old(&p)?;
        Ok(false)
    }
    pub(super) fn restored(&self, _: &Layout) -> io::Result<bool> {
        Ok(self.old(&self.bin()?.join("relavium")).is_ok())
    }

    pub(super) fn change(&self, layout: &Layout, s: &Selection, forward: bool) -> io::Result<()> {
        let bin = self.bin()?;
        let path = bin.join("relavium");
        if !forward && self.restored(layout)? {
            return Ok(());
        }
        let scratch = local::private_temp(&bin)?;
        let next = scratch.path().join("next");
        if !forward {
            symlink(&self.target, &next)?;
        } else if self.primary(layout) {
            let stage = Layout {
                root: layout.root.clone(),
                command: next.clone(),
            };
            local::restore_missing_launcher(&stage, s, &layout.root.join("bootstrap"))?;
        } else {
            symlink(&layout.command, &next)?;
        }
        let check = |p: &Path, native| {
            if native {
                self.native(p, layout, s)
            } else {
                self.old(p)
            }
        };
        check(&path, !forward)?;
        check(&next, forward)?;
        swap(&next, &path)?;
        // Never let TempDir cleanup delete an object that changed mid-switch.
        let saved = scratch.keep();
        if check(&next, !forward).is_err() || check(&path, forward).is_err() {
            check(&path, forward)?;
            swap(&next, &path)?;
            return Err(Error::other("conflict"));
        }
        sync_dir(&bin)?;
        fs::remove_file(next)?;
        fs::remove_dir(saved)
    }
}

fn swap(a: &Path, b: &Path) -> io::Result<()> {
    let a = std::ffi::CString::new(a.as_os_str().as_bytes())?;
    let b = std::ffi::CString::new(b.as_os_str().as_bytes())?;
    // SAFETY: both path buffers remain NUL-terminated through the atomic exchange.
    #[cfg(target_os = "macos")]
    let code = unsafe { libc::renamex_np(a.as_ptr(), b.as_ptr(), libc::RENAME_SWAP) };
    #[cfg(target_os = "linux")]
    let code = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            a.as_ptr(),
            libc::AT_FDCWD,
            b.as_ptr(),
            libc::RENAME_EXCHANGE,
        )
    };
    if code == 0 {
        Ok(())
    } else {
        Err(Error::last_os_error())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_global_locations() {
        for candidate in [".local", ".npm-global", ".nvm/versions/node/v22.24.0"] {
            assert!(supported(candidate));
        }
        for other in [
            "repo",
            "node_modules/.bin",
            "/usr/local",
            "..",
            ".npm-global/..",
            ".nvm/versions/node/v24/../x",
        ] {
            assert!(!supported(other));
        }
    }
}
