//! Exercise recovery with the real symlink exchange in an isolated operator home.
//! Use a child test process so neither HOME nor PATH changes under other tests.
use super::{Backup, PENDING, claim, home, inspect, resume};
use crate::{
    ENTRY, Layout, RUNTIME, Selection, Version, atomic, delivery, digest, local, owned_dir, require,
};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Error};
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::Path;
use std::process::Command;

fn disposable(run: impl FnOnce(&Path) -> io::Result<()>) -> io::Result<()> {
    let name = std::thread::current().name().unwrap().to_owned();
    if std::env::var("TEST_TAKEOVER_CHILD").as_ref() == Ok(&name) {
        let home = home()?;
        require(
            home.starts_with(std::env::temp_dir())
                && fs::read(home.join("fixture"))? == b"disposable",
        )?;
        run(&home)?;
        return fs::write(home.join("done"), b"checked");
    }
    let dir = tempfile::tempdir()?;
    fs::write(dir.path().join("fixture"), b"disposable")?;
    let child = Command::new(std::env::current_exe()?)
        .args(["--exact", &name])
        .env("TEST_TAKEOVER_CHILD", &name)
        .env("HOME", dir.path())
        .output()?;
    assert!(
        child.status.success(),
        "{} {}",
        String::from_utf8_lossy(&child.stdout),
        String::from_utf8_lossy(&child.stderr)
    );
    assert_eq!(fs::read(dir.path().join("done"))?, b"checked");
    Ok(())
}

#[test]
fn an_unchanged_npm_command_recovers_without_running_a_damaged_staged_runtime() -> io::Result<()> {
    disposable(|home| {
        let layout = Layout::discover(true)?;
        let base = home.join(".local/lib");
        fs::create_dir_all(base.join("node_modules/relavium/dist"))?;
        fs::write(
            base.join("node_modules/relavium/package.json"),
            r#"{"name":"relavium","version":"0.2.0","bin":{"relavium":"dist/index.js"}}"#,
        )?;
        fs::write(base.join(ENTRY), "old command")?;
        fs::set_permissions(base.join(ENTRY), fs::Permissions::from_mode(0o755))?;
        let old_link = format!("../lib/{ENTRY}");
        symlink(&old_link, &layout.command)?;
        let old = inspect(&layout)?.unwrap();
        let launcher = hex::encode(Sha256::digest(b"launcher"));
        let receipt = Backup {
            old,
            launcher: launcher.clone(),
        };
        let bytes = serde_json::to_vec(&receipt)?;
        let version = Version {
            version: "0.2.1".into(),
            manifest: "a".repeat(64),
        };
        let staged = layout.root.join("versions").join(&version.version);
        let selection = Selection {
            protocol: 1,
            current: version,
            previous: None,
            launcher,
            npm_backup: Some(hex::encode(Sha256::digest(&bytes))),
        };
        let pending = layout.root.join(PENDING);
        let bootstrap = layout.root.join("bootstrap");
        for damaged in [false, true] {
            if damaged {
                fs::create_dir(&staged)?;
                fs::write(staged.join("files.json"), "corrupt")?;
            }
            atomic(&pending, &bytes)?;
            fs::write(&bootstrap, "launcher")?;
            layout.select(&selection)?;
            if damaged {
                // A live native command must not be retired without a claim,
                // or accepted without a verified staged manifest.
                receipt.old.command.change(&layout, &selection, true)?;
                assert!(resume(&layout).is_err());
                assert!(pending.exists());
                assert!(receipt.old.command.active(&layout, &selection)?);
                receipt.old.command.change(&layout, &selection, false)?;
            }
            resume(&layout)?;
            assert_eq!(fs::read_link(&layout.command)?, Path::new(&old_link));
            assert!(
                !pending.exists()
                    && !bootstrap.exists()
                    && !layout.root.join("selection.json").exists()
            );
            assert_eq!(staged.exists(), damaged);
            assert!(!home.join(".relavium").exists());
        }
        Ok(())
    })
}

// CI checks the host before building the packaged SQLite addon. Adapt the
// workspace Node's built-in SQLite for the same synchronous test operations.
fn sqlite_runtime(folder: &Path) -> io::Result<()> {
    let node = Command::new("node")
        .args(["-p", "process.execPath"])
        .output()?;
    require(node.status.success())?;
    let executable = String::from_utf8(node.stdout).map_err(Error::other)?;
    require(Path::new(executable.trim()).is_absolute())?;
    fs::create_dir_all(folder.join("runtime"))?;
    let script = format!(
        "#!/bin/sh\nexec '{}' \"$@\"\n",
        executable.trim().replace('\'', "'\\''")
    );
    fs::write(folder.join(RUNTIME), script)?;
    fs::set_permissions(folder.join(RUNTIME), fs::Permissions::from_mode(0o700))?;
    let module = folder.join("node_modules/better-sqlite3");
    fs::create_dir_all(&module)?;
    fs::create_dir_all(folder.join("node_modules/relavium/dist"))?;
    fs::write(
        module.join("index.js"),
        r#"
const {DatabaseSync} = require('node:sqlite');
module.exports = class extends DatabaseSync {
  constructor(path, options) { super(path,{readOnly:!!options.readonly}); }
  get inTransaction() { return this.isTransaction; }
  pragma(statement) { return this.exec('PRAGMA '+statement); }
  exec(sql) {
    try { return super.exec(sql); }
    catch (error) { if (error.errcode===5) error.code='SQLITE_BUSY'; throw error; }
  }
};
"#,
    )
}

#[test]
fn installation_claim_excludes_another_writer_and_rechecks_file_identity() -> io::Result<()> {
    disposable(|home| {
        let folder = home.join("runtime-fixture");
        sqlite_runtime(&folder)?;
        let mut claim = claim::Claim::acquire(&folder)?;
        claim.held()?;
        let blocked = claim::Claim::acquire(&folder).err().unwrap();
        assert_eq!(delivery::reason(&blocked), "busy");
        let lock = home.join(".relavium/cli-install.lock");
        fs::rename(&lock, home.join("previous"))?;
        atomic(&lock, b"")?;
        assert!(claim.held().is_err());
        Ok(())
    })
}

#[test]
fn an_existing_history_must_match_the_complete_migration_ledger() -> io::Result<()> {
    disposable(|home| {
        let folder = home.join("runtime-fixture");
        sqlite_runtime(&folder)?;
        let migrations = folder.join("node_modules/relavium/drizzle");
        fs::create_dir_all(migrations.join("meta"))?;
        fs::write(
            migrations.join("meta/_journal.json"),
            r#"{"entries":[{"tag":"001","when":17}]}"#,
        )?;
        let sql = migrations.join("001.sql");
        fs::write(&sql, "expected")?;
        owned_dir(&home.join(".relavium"), true)?;
        let db = home.join(".relavium/history.db");
        let create = Command::new("node")
            .args([
                "-e",
                r#"
const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
db.exec('CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER)');
db.prepare('INSERT INTO __drizzle_migrations VALUES (?,17)').run(process.argv[2]);
db.close();
"#,
            ])
            .arg(&db)
            .arg(digest(&sql, 128)?)
            .output()?;
        require(create.status.success())?;
        let before = fs::read(&db)?;
        local::existing_history(&folder)?;
        fs::write(&sql, "changed")?;
        assert_eq!(
            delivery::reason(&local::existing_history(&folder).unwrap_err()),
            "migration"
        );
        assert_eq!(fs::read(db)?, before);
        Ok(())
    })
}
