use crate::{
    ENTRY, LAUNCHER, Layout, RUNTIME, Selection, TARGET, Version, archive, digest, ordinary,
    owned_dir, progress, require, sync_dir,
};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Error};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub fn runtime(folder: &Path) -> io::Result<Command> {
    owned_dir(&folder.join("runtime"), false)?;
    ordinary(&folder.join(RUNTIME), 192 << 20)?;
    let mut cmd = Command::new(folder.join(RUNTIME));
    filter_environment(&mut cmd, std::env::vars_os().map(|(key, _)| key));
    Ok(cmd)
}

fn filter_environment(cmd: &mut Command, keys: impl IntoIterator<Item = std::ffi::OsString>) {
    for key in keys {
        let name = key.to_string_lossy().to_ascii_uppercase();
        if name.starts_with("DYLD_")
            || name.starts_with("LD_")
            || name.starts_with("NAPI_RS_")
            || (name.starts_with("NODE_")
                && !matches!(
                    name.as_str(),
                    "NODE_EXTRA_CA_CERTS"
                        | "NODE_USE_SYSTEM_CA"
                        | "NODE_USE_ENV_PROXY"
                        | "NODE_USE_OPENSSL_CA"
                ))
            || matches!(
                name.as_str(),
                "OPENSSL_CONF"
                    | "OPENSSL_MODULES"
                    | "UV_THREADPOOL_SIZE"
                    | "V8_COVERAGE"
                    | "ICU_DATA"
            )
        {
            cmd.env_remove(key);
        }
    }
}

pub(crate) fn isolate(command: &mut Command, home: &Path) {
    command.current_dir(home).env_clear();
    for key in ["SystemRoot", "WINDIR"] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    for key in [
        "HOME",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "TMPDIR",
        "TEMP",
        "TMP",
    ] {
        command.env(key, home);
    }
    command.env("PATH", "");
}

fn probe(command: &mut Command, home: &Path) -> io::Result<()> {
    isolate(command, home);
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if let Some(status) = child.try_wait()? {
            return require(status.success());
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            child.wait()?;
            return Err(Error::other("package check timed out"));
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

pub fn private_temp(parent: &Path) -> io::Result<tempfile::TempDir> {
    let mut builder = tempfile::Builder::new();
    builder.prefix("stage-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    let temp = builder.tempdir_in(parent)?;
    owned_dir(temp.path(), false)?;
    Ok(temp)
}

pub fn smoke(folder: &Path, version: &Version) -> io::Result<()> {
    let home = private_temp(&std::env::temp_dir())?;
    let sample = home.path().join("sample.relavium.yaml");
    fs::write(
        &sample,
        include_bytes!("../../../../site/hello.relavium.yaml"),
    )?;
    let entry = folder.join(ENTRY);
    let script = r#"
const assert = require('node:assert/strict');
const req = require('node:module').createRequire(process.argv[1]);
const {spawnSync}=require('node:child_process');
const run=spawnSync(process.execPath,[process.argv[1],'--version'],{encoding:'utf8',timeout:8000});
assert.equal(run.status,0);
assert.equal(run.stdout.trim(),process.argv[2]);
assert.equal(req('./native-fs/loader.cjs').loadFsMetadataAddon().protocolVersion(),1);
assert.equal(typeof req('@napi-rs/keyring').Entry,'function');
const db=new (req('better-sqlite3'))(':memory:');
assert.equal(db.prepare('select 1 n').get().n,1);
db.close();
"#;
    probe(
        runtime(folder)?
            .arg("-e")
            .arg(script)
            .arg(&entry)
            .arg(&version.version),
        home.path(),
    )?;
    probe(
        runtime(folder)?
            .arg(entry)
            .arg("run")
            .arg(sample)
            .args(["--input", "who=Ada", "--input", "times=3", "--json"]),
        home.path(),
    )
}

fn flush(folder: &Path) -> io::Result<()> {
    for child in folder.read_dir()? {
        progress::checkpoint()?;
        let item = child?;
        if item.file_type()?.is_dir() {
            flush(&item.path())?;
        } else {
            let mut opts = OpenOptions::new();
            opts.read(true);
            #[cfg(windows)]
            opts.write(true);
            opts.open(item.path())?.sync_all()?;
        }
    }
    sync_dir(folder)
}

/// Caller holds the single-writer lock and has authenticated the archive and manifest.
pub fn stage(layout: &Layout, archive_path: &Path, v: &Version) -> io::Result<PathBuf> {
    stage_in(layout, archive_path, v, &layout.root.join("versions"))
}
pub fn stage_in(
    layout: &Layout,
    archive_path: &Path,
    v: &Version,
    scratch: &Path,
) -> io::Result<PathBuf> {
    v.validate()?;
    let parent = layout.root.join("versions");
    let final_dir = parent.join(&v.version);
    if final_dir.try_exists()? {
        owned_dir(&final_dir, false)?;
        archive::verify(&final_dir, TARGET, &v.version, &v.manifest)?;
        smoke(&final_dir, v)?;
    } else {
        let temp = private_temp(scratch)?;
        archive::extract(archive_path, temp.path(), TARGET, &v.version, &v.manifest)?;
        smoke(temp.path(), v)?;
        archive::verify(temp.path(), TARGET, &v.version, &v.manifest)?;
        flush(temp.path())?;
        progress::checkpoint()?;
        fs::rename(temp.path(), &final_dir)?;
        sync_dir(&parent)?;
    }
    Ok(final_dir)
}

pub fn check_launcher(path: &Path, hash: &str) -> io::Result<()> {
    require(digest(path, 32 << 20)? == hash)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        require(path.symlink_metadata()?.permissions().mode() & 0o7777 == 0o700)?;
    }
    Ok(())
}

/// No replacement of an unrecognized command, including on a retry after interruption.
#[cfg(feature = "local-fixtures")]
pub fn first_install(layout: &Layout, v: &Version) -> io::Result<()> {
    let _sessions = layout.exclusive()?;
    first_install_locked(layout, v)
}

pub(crate) fn first_install_locked(layout: &Layout, v: &Version) -> io::Result<()> {
    let folder = v.dir(layout)?;
    let launcher = folder.join(LAUNCHER);
    let hash = digest(&launcher, 32 << 20)?;
    let state = layout.root.join("selection.json");
    if state.try_exists()? {
        let old = layout.selection()?;
        require(old.current == *v && old.launcher == hash)?;
    }
    if layout.command.symlink_metadata().is_ok() {
        require(state.try_exists()?)?;
        check_launcher(&layout.command, &hash)?;
        return Ok(());
    }
    let selection = Selection {
        protocol: 1,
        current: v.clone(),
        previous: None,
        launcher: hash,
        npm_backup: None,
    };
    if !state.try_exists()? {
        layout.select(&selection)?;
    }
    preserve_launcher(layout, &selection, &launcher)?;
    restore_missing_launcher(layout, &selection, &launcher)
}

pub fn restore_missing_launcher(
    layout: &Layout,
    selection: &Selection,
    launcher: &Path,
) -> io::Result<()> {
    let parent = layout
        .command
        .parent()
        .ok_or_else(|| Error::other("missing bin"))?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)?;
    io::copy(&mut File::open(launcher)?, &mut temp)?;
    require(digest(temp.path(), 32 << 20)? == selection.launcher)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        temp.as_file()
            .set_permissions(fs::Permissions::from_mode(0o700))?;
    }
    temp.as_file().sync_all()?;
    temp.persist_noclobber(&layout.command)?;
    sync_dir(parent)
}

/// Protocol 1 keeps the bootstrap stable across application updates. Keep a
/// verified copy after the application which shipped it ages out of retention.
pub fn preserve_launcher(layout: &Layout, selection: &Selection, source: &Path) -> io::Result<()> {
    let saved = layout.root.join("bootstrap");
    if !saved.try_exists()? {
        let mut tmp = tempfile::NamedTempFile::new_in(&layout.root)?;
        ordinary(source, 32 << 20)?;
        io::copy(&mut File::open(source)?, &mut tmp)?;
        tmp.as_file().sync_all()?;
        require(digest(tmp.path(), 32 << 20)? == selection.launcher)?;
        tmp.persist_noclobber(&saved)?;
        sync_dir(&layout.root)?;
    }
    require(digest(&saved, 32 << 20)? == selection.launcher)
}

/// A pre-existing npm install can share this operator home. Read only the
/// migration ledger. Never run migrations, provider startup or a repair here.
pub fn existing_history(folder: &Path) -> io::Result<()> {
    let home = std::env::home_dir().ok_or_else(|| Error::other("permissions"))?;
    owned_dir(&home, false)?;
    let state = home.join(".relavium");
    if !state.try_exists()? {
        return Ok(());
    }
    owned_dir(&state, false)?;
    let db = state.join("history.db");
    if !db.try_exists()? {
        return Ok(());
    }
    ordinary(&db, u64::MAX)?;
    for suffix in ["-wal", "-shm", "-journal"] {
        let path = state.join(format!("history.db{suffix}"));
        if path.symlink_metadata().is_ok() {
            ordinary(&path, u64::MAX)?;
        }
    }
    let temp = private_temp(&std::env::temp_dir())?;
    let script = r#"
const assert=require('node:assert/strict');
const req=require('node:module').createRequire(process.argv[1]);
const fs=require('node:fs'), path=require('node:path');
const app=path.dirname(path.dirname(process.argv[1]));
const migrations=path.join(app,'drizzle');
const expected=JSON.parse(fs.readFileSync(path.join(migrations,'meta','_journal.json'),'utf8')).entries;
const db=new (req('better-sqlite3'))(process.argv[2],{readonly:true,fileMustExist:true,timeout:500});
db.pragma('trusted_schema=OFF');
const rows=db.prepare('SELECT hash,created_at FROM __drizzle_migrations ORDER BY created_at LIMIT ?').all(expected.length+1);
db.close();
assert.equal(rows.length,expected.length);
expected.forEach(({tag,when},i)=>{
 const sql=fs.readFileSync(path.join(migrations,tag+'.sql'),'utf8');
 assert.equal(rows[i].created_at,when);
 assert.equal(rows[i].hash,require('node:crypto').createHash('sha256').update(sql).digest('hex'));
});
"#;
    probe(
        runtime(folder)?
            .arg("-e")
            .arg(script)
            .arg(folder.join(ENTRY))
            .arg(db),
        temp.path(),
    )
    .map_err(|_| Error::other("migration"))
}

#[cfg(all(test, unix))]
#[test]
fn restored_launcher_is_executable_only_by_the_owner() -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let temp = tempfile::tempdir()?;
    let layout = Layout {
        root: temp.path().to_owned(),
        command: temp.path().join("relavium"),
    };
    let source = layout.root.join("bootstrap");
    fs::write(&source, b"launcher")?;
    let selection = Selection {
        protocol: 1,
        current: Version {
            version: "0.2.0".into(),
            manifest: "0".repeat(64),
        },
        previous: None,
        launcher: digest(&source, 32 << 20)?,
        npm_backup: None,
    };
    restore_missing_launcher(&layout, &selection, &source)?;
    check_launcher(&layout.command, &selection.launcher)?;
    assert_eq!(
        layout.command.metadata()?.permissions().mode() & 0o7777,
        0o700
    );
    fs::set_permissions(&layout.command, fs::Permissions::from_mode(0o600))?;
    assert!(check_launcher(&layout.command, &selection.launcher).is_err());
    Ok(())
}

#[cfg(test)]
#[test]
fn runtime_strips_injection_options_and_probes_keep_only_isolated_paths() {
    let mut command = Command::new("unused");
    let remove = [
        "DYLD_INSERT_LIBRARIES",
        "ld_preload",
        "LD_LIBRARY_PATH",
        "NAPI_RS_NATIVE_LIBRARY_PATH",
        "Node_Options",
        "NODE_PATH",
        "NODE_DEBUG",
        "OPENSSL_CONF",
        "OPENSSL_MODULES",
        "UV_THREADPOOL_SIZE",
        "V8_COVERAGE",
        "ICU_DATA",
    ];
    let retain = [
        "PATH",
        "NODE_EXTRA_CA_CERTS",
        "NODE_USE_SYSTEM_CA",
        "NODE_USE_ENV_PROXY",
        "NODE_USE_OPENSSL_CA",
        "SSL_CERT_FILE",
        "SSL_CERT_DIR",
    ];
    filter_environment(
        &mut command,
        remove.into_iter().chain(retain).map(Into::into),
    );
    let removals = command.get_envs().collect::<Vec<_>>();
    assert_eq!(removals.len(), remove.len());
    for name in remove {
        assert!(removals.contains(&(std::ffi::OsStr::new(name), None)));
    }
    let scratch = tempfile::tempdir().unwrap();
    command.env("SECRET", "never inherited");
    isolate(&mut command, scratch.path());
    for (key, value) in command.get_envs() {
        match key.to_str().unwrap() {
            "SystemRoot" | "WINDIR" => {}
            "PATH" => assert!(value.unwrap().is_empty()),
            "HOME" | "USERPROFILE" | "APPDATA" | "LOCALAPPDATA" | "TMPDIR" | "TEMP" | "TMP" => {
                assert_eq!(value.unwrap(), scratch.path().as_os_str())
            }
            _ => panic!("unexpected inherited variable"),
        }
    }
}
