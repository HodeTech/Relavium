use super::{Package, exists, home, package, small, stage_name};
use crate::{Layout, Selection, local, owned_dir, require, windows};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Error, Write};
use std::path::{Path, PathBuf};

// npm cmd-shim 7.0.0 for a "#!/usr/bin/env node" entry at
// node_modules/relavium/dist/index.js. A partial or modified set is a conflict.
const SHIMS: [(&str, &str); 3] = [
    (
        "relavium.cmd",
        "179b52674f1ff9f2517707c89b01226b49fff77e3d459a61ef3e7c0234d018bf",
    ),
    (
        "relavium",
        "10eeaf6a950d18cf334b90b8e2eb189f38d55139c8ca8f1e94d7c8aa66d09afb",
    ),
    (
        "relavium.ps1",
        "7d3235a9cddde3e87fd81c18570beebec0a9c5ccf053ef24cb0f0e827507ea3a",
    ),
];

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Command {
    shims: Vec<String>,
}

fn directory() -> io::Result<Option<PathBuf>> {
    let Some(data) = std::env::var_os("APPDATA") else {
        return Ok(None);
    };
    npm_directory(&home()?, Path::new(&data), windows::roaming_folder)
}

fn npm_directory(
    home: &Path,
    roaming: &Path,
    known: impl FnOnce() -> io::Result<PathBuf>,
) -> io::Result<Option<PathBuf>> {
    windows::local_path(roaming)?;
    if !exists(roaming)? {
        return Ok(None);
    }
    owned_dir(roaming, false)?;
    let canonical = roaming.canonicalize()?;
    let standard = home.canonicalize()?.join("AppData").join("Roaming");
    // Resolve casing and short names, but do not treat an arbitrary APPDATA
    // as authority to edit a command in another directory.
    if canonical == standard {
        owned_dir(&home.join("AppData"), false)?;
    } else {
        let redirected = known()?;
        owned_dir(&redirected, false)?;
        require(redirected.canonicalize()? == canonical)?;
    }
    let bin = canonical.join("npm");
    if !exists(&bin)? {
        return Ok(None);
    }
    owned_dir(&bin, false)?;
    Ok(Some(bin))
}

pub(super) fn alias() -> io::Result<PathBuf> {
    let bin = directory()?.ok_or_else(|| Error::other("conflict"))?;
    for file in ["relavium.bat", "relavium.com"] {
        require(!exists(&bin.join(file))?)?;
    }
    Ok(bin.join("relavium.exe"))
}

fn managed(text: &str) -> io::Result<&str> {
    let mut lines = text.split("\r\n");
    require(
        lines.next() == Some("@echo off")
            && lines.next() == Some("setlocal DisableDelayedExpansion")
            && lines.next() == Some(r#"set "RELAVIUM_NODE=""#),
    )?;
    let node = lines.next().unwrap_or_default();
    require(
        node == r#"for %%N in (node.exe) do set "RELAVIUM_NODE=%%~$PATH:N""#
            || node
                .strip_prefix(r#"set "RELAVIUM_NODE="#)
                .and_then(|p| p.strip_suffix('"'))
                .is_some_and(|p| {
                    Path::new(p).is_absolute()
                        && p.ends_with(r"\node.exe")
                        && p.bytes()
                            .all(|c| (32..127).contains(&c) && !matches!(c, b'"' | b'%'))
                }),
    )?;
    require(
        lines.next()
            == Some(
                "if not defined RELAVIUM_NODE (echo Install Node.js 22 or newer and reopen this terminal. 1>&2 & exit /b 1)",
            ),
    )?;
    let name = lines
        .next()
        .and_then(|v| v.strip_prefix(r#""%RELAVIUM_NODE%" "%~dp0relavium-cli\"#))
        .and_then(|v| v.strip_suffix(r#"\relavium.mjs" %*"#))
        .ok_or_else(|| Error::other("conflict"))?;
    require(stage_name(name) && lines.next() == Some("") && lines.next().is_none())?;
    Ok(name)
}

pub(super) fn discover(layout: &Layout) -> io::Result<Option<Command>> {
    require(!exists(&layout.command)?)?;
    let Some(bin) = directory()? else {
        return Ok(None);
    };
    require(!exists(&alias()?)?)?;
    let mut shims = vec![];
    for (i, (name, _)) in SHIMS.iter().enumerate() {
        let file = bin.join(name);
        if exists(&file)? {
            require(i == shims.len())?;
            shims.push(small(&file)?);
        }
    }
    Ok((!shims.is_empty()).then_some(Command { shims }))
}

impl Command {
    pub(super) fn primary(&self, _: &Layout) -> bool {
        false
    }

    pub(super) fn alias_path(&self) -> io::Result<PathBuf> {
        // Repair may restore the missing executable only. A new shim means
        // that another installation may have reclaimed this command.
        for (path, _) in self.files()? {
            require(!exists(&path)?)?;
        }
        alias()
    }

    pub(super) fn validate(&self, _: &Layout) -> io::Result<Package> {
        let bin = directory()?.ok_or_else(|| Error::other("conflict"))?;
        if let [cmd] = &self.shims[..] {
            let name = managed(cmd)?;
            let store = bin.join("relavium-cli");
            owned_dir(&store, false)?;
            let stage = store.join(name);
            owned_dir(&stage, false)?;
            require(&small(&stage.join(".relavium-install"))? == cmd)?;
            return package(&stage, true);
        }
        require(self.shims.len() == SHIMS.len())?;
        for ((_, hash), text) in SHIMS.iter().zip(&self.shims) {
            require(hex::encode(Sha256::digest(text.as_bytes())) == *hash)?;
        }
        package(&bin, false)
    }

    fn files(&self) -> io::Result<Vec<(PathBuf, &str)>> {
        let bin = directory()?.ok_or_else(|| Error::other("conflict"))?;
        let mut files = vec![];
        for (i, (name, _)) in SHIMS.iter().enumerate() {
            let file = bin.join(name);
            if let Some(bytes) = self.shims.get(i) {
                if exists(&file)? {
                    require(small(&file)? == *bytes)?;
                }
                files.push((file, bytes.as_str()));
            } else {
                require(!exists(&file)?)?;
            }
        }
        Ok(files)
    }

    pub(super) fn active(&self, _: &Layout, s: &Selection) -> io::Result<bool> {
        let exe = alias()?;
        if !exists(&exe)? {
            return Ok(false);
        }
        local::check_launcher(&exe, &s.launcher)?;
        for (file, _) in self.files()? {
            if exists(&file)? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    pub(super) fn restored(&self, _: &Layout) -> io::Result<bool> {
        if exists(&alias()?)? {
            return Ok(false);
        }
        for (file, _) in self.files()? {
            if !exists(&file)? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    pub(super) fn change(
        &self,
        layout: &Layout,
        selection: &Selection,
        forward: bool,
    ) -> io::Result<()> {
        let exe = alias()?;
        let bin = exe.parent().ok_or_else(|| Error::other("conflict"))?;
        let files = self.files()?;
        if forward {
            for (file, _) in &files {
                require(exists(file)?)?;
            }
            let dest = Layout {
                root: layout.root.clone(),
                command: exe.clone(),
            };
            local::restore_missing_launcher(&dest, selection, &layout.command)?;
            for (file, expected) in files {
                let temp = local::private_temp(bin)?;
                require(small(&file)? == expected)?;
                let saved = temp.keep();
                let shim = saved.join("previous");
                fs::rename(&file, &shim)?;
                // A file that changed during the rename stays in quarantine.
                require(small(&shim)? == expected)?;
                fs::remove_file(shim)?;
                fs::remove_dir(saved)?;
            }
            require(self.active(layout, selection)?)
        } else {
            if exists(&exe)? {
                local::check_launcher(&exe, &selection.launcher)?;
            }
            for (file, text) in files {
                if !exists(&file)? {
                    let mut copy = tempfile::NamedTempFile::new_in(bin)?;
                    copy.write_all(text.as_bytes())?;
                    copy.as_file().sync_all()?;
                    copy.persist_noclobber(file)?;
                }
            }
            if exists(&exe)? {
                local::check_launcher(&exe, &selection.launcher)?;
                fs::remove_file(exe)?;
            }
            require(self.restored(layout)?)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redirected_and_case_variant_roaming_paths_still_require_operator_authority() {
        let home = tempfile::tempdir().unwrap();
        let roaming = home.path().join("AppData/Roaming");
        fs::create_dir_all(roaming.join("npm")).unwrap();
        let bin = npm_directory(
            home.path(),
            &home.path().join("APPDATA/ROAMING"),
            || panic!(),
        )
        .unwrap();
        assert_eq!(bin.unwrap(), roaming.canonicalize().unwrap().join("npm"));
        let outside = tempfile::tempdir().unwrap();
        assert!(npm_directory(outside.path(), &roaming, || Ok(outside.path().into())).is_err());
        let bin = npm_directory(outside.path(), &roaming, || Ok(roaming.clone())).unwrap();
        assert_eq!(bin.unwrap(), roaming.canonicalize().unwrap().join("npm"));
        for invalid in [r"relative", r"C:\tmp\..\other", r"\\example.invalid\share"] {
            assert!(npm_directory(home.path(), Path::new(invalid), || panic!()).is_err());
        }
    }

    #[test]
    fn exact_managed_windows_template() {
        for node in [
            r#"for %%N in (node.exe) do set "RELAVIUM_NODE=%%~$PATH:N""#,
            r#"set "RELAVIUM_NODE=C:\Program Files\nodejs\node.exe""#,
        ] {
            let text = [
                "@echo off",
                "setlocal DisableDelayedExpansion",
                r#"set "RELAVIUM_NODE=""#,
                node,
                "if not defined RELAVIUM_NODE (echo Install Node.js 22 or newer and reopen this terminal. 1>&2 & exit /b 1)",
                r#""%RELAVIUM_NODE%" "%~dp0relavium-cli\install-ABC123\relavium.mjs" %*"#,
                "",
            ].join("\r\n");
            assert_eq!(managed(&text).unwrap(), "install-ABC123");
            assert!(managed(&text.replace("ABC123", "abc..d")).is_err());
            assert!(managed(&(text + "echo changed")).is_err());
        }
    }
}
