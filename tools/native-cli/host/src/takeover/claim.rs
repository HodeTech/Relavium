//! Hold the same SQLite BEGIN EXCLUSIVE as the npm updater. Never import
//! JavaScript or native modules from the installation we are replacing.
use super::{exists, home};
#[cfg(unix)]
use crate::require;
use crate::{ENTRY, local, ordinary, owned_dir, sync_dir};
use std::fs::{self, OpenOptions};
use std::io::{self, Error, Write};
use std::path::Path;
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

// A crash in a user of the old disk journal can leave SQLite's initial
// rollback header. The zero-byte coordinator has no pages to journal.
// Let SQLite decide if it is still in use. Never unlink a sidecar ourselves.
fn empty_journal(path: &Path) -> io::Result<bool> {
    ordinary(path, 64 << 10)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        require(path.metadata()?.permissions().mode() & 0o777 == 0o600)?;
    }
    let bytes = fs::read(path)?;
    let size = bytes.len();
    Ok(size == 0
        || ((512..=65536).contains(&size)
            && size.is_power_of_two()
            && bytes[..12] == [0; 12]
            && bytes[16..20] == [0; 4]
            && bytes[20..24] == (size as u32).to_be_bytes()
            && bytes[28..].iter().all(|b| *b == 0)))
}

pub(super) struct Claim(Child, tempfile::TempDir);
impl Drop for Claim {
    fn drop(&mut self) {
        drop(self.0.stdin.take());
        let _ = self.0.wait();
    }
}

impl Claim {
    pub fn acquire(folder: &Path) -> io::Result<Self> {
        let home = home()?;
        let state = home.join(".relavium");
        owned_dir(&state, true)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            require(state.metadata()?.permissions().mode() & 0o777 == 0o700)?;
        }
        let lock = state.join("cli-install.lock");
        if !exists(&lock)? {
            let mut opts = OpenOptions::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            opts.write(true).create_new(true).open(&lock)?.sync_all()?;
            sync_dir(&state)?;
        }
        ordinary(&lock, 0)?;
        for suffix in ["-wal", "-shm", "-journal"] {
            let sidecar = state.join(format!("cli-install.lock{suffix}"));
            if exists(&sidecar)? && (suffix != "-journal" || !empty_journal(&sidecar)?) {
                return Err(Error::other("busy"));
            }
        }
        // Keep the proof under the same validated private directory as the
        // coordinator. Do not let an ambient scratch path choose its parent.
        let scratch = local::private_temp(&state)?;
        let mut cmd = local::runtime(folder)?;
        local::isolate(&mut cmd, scratch.path());
        let script = r#"
const req = require('node:module').createRequire(process.argv[1]);
const fs = require('node:fs'), path=process.argv[2];
const before = fs.lstatSync(path,{bigint:true});
if(!before.isFile() || before.nlink!==1n || before.size!==0n ||
  (process.getuid && (before.uid!==BigInt(process.getuid()) || (before.mode&511n)!==384n))) process.exit(1);
const db = new (req('better-sqlite3'))(path,{fileMustExist:true,timeout:0});
try { db.exec('PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE'); }
catch (e) { process.exit(e.code==='SQLITE_BUSY'?2:1); }
function check() {
  const after=fs.lstatSync(path,{bigint:true});
  if(!db.inTransaction) process.exit(1);
  for (const k of ['dev','ino','nlink','size','mode','ctimeNs']) if(before[k]!==after[k]) process.exit(1);
  // The host refuses group-writable files even under a collaborative umask.
  fs.writeFileSync('proof','',{flag:'wx',mode:0o600});
  fs.renameSync('proof','ready');
}
process.stdin.on('data',check).on('end',()=>db.close());
check();
"#;
        let mut claim = Self(
            cmd.arg("-e")
                .arg(script)
                .arg(folder.join(ENTRY))
                .arg(lock)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()?,
            scratch,
        );
        claim.wait_for_proof()?;
        Ok(claim)
    }
    /// Check the transaction AND the file identity again just before the
    /// switch. A new zero-byte file at the same name has a different lock.
    pub fn held(&mut self) -> io::Result<()> {
        self.0
            .stdin
            .as_mut()
            .ok_or_else(|| Error::other("conflict"))?
            .write_all(b"?")?;
        self.wait_for_proof()
    }
    fn wait_for_proof(&mut self) -> io::Result<()> {
        let ready = self.1.path().join("ready");
        let until = Instant::now() + Duration::from_secs(10);
        while !exists(&ready)? {
            self.live()?;
            if Instant::now() >= until {
                self.0.kill()?;
                return Err(Error::other("busy"));
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        ordinary(&ready, 0)?;
        fs::remove_file(ready)?;
        self.live()
    }
    fn live(&mut self) -> io::Result<()> {
        match self.0.try_wait()? {
            None => Ok(()),
            Some(status) if status.code() == Some(2) => Err(Error::other("busy")),
            _ => Err(Error::other("conflict")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{OpenOptions, empty_journal, fs};

    #[test]
    fn only_empty_coordinator_journals_are_eligible_for_sqlite_recovery() {
        let temp = tempfile::tempdir().unwrap();
        let p = temp.path().join("cli-install.lock-journal");
        let mut opts = OpenOptions::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        opts.create_new(true).write(true).open(&p).unwrap();
        assert!(empty_journal(&p).unwrap());
        let mut header = vec![0; 512];
        header[12..16].copy_from_slice(&[1, 2, 3, 4]);
        header[20..24].copy_from_slice(&512_u32.to_be_bytes());
        header[24..28].copy_from_slice(&4096_u32.to_be_bytes());
        fs::write(&p, &header).unwrap();
        assert!(empty_journal(&p).unwrap());
        for i in [0, 11, 19, 20, 28, 511] {
            header[i] ^= 1;
            fs::write(&p, &header).unwrap();
            assert!(!empty_journal(&p).unwrap());
            header[i] ^= 1;
        }
        fs::write(&p, b"unrelated").unwrap();
        assert!(!empty_journal(&p).unwrap());
        fs::hard_link(&p, temp.path().join("other")).unwrap();
        assert!(empty_journal(&p).is_err());
    }
}
