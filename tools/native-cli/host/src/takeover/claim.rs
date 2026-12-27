//! Hold the same SQLite BEGIN EXCLUSIVE as the npm updater. Never import
//! JavaScript or native modules from the installation we are replacing.
use super::*;
use std::process::{Child, Stdio};
use std::time::{Duration, Instant};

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
            if exists(&sidecar)? {
                // Some SQLite builds create the rollback journal at BEGIN.
                // Never open or remove a sidecar left by a different owner.
                ordinary(&sidecar, 64 << 10)?;
                return Err(Error::other("busy"));
            }
        }
        let scratch = local::private_temp(&std::env::temp_dir())?;
        let mut cmd = local::runtime(folder)?;
        local::isolate(&mut cmd, scratch.path());
        let script = r#"
const req = require('node:module').createRequire(process.argv[1]);
const fs = require('node:fs'), path=process.argv[2];
const before = fs.lstatSync(path,{bigint:true});
if(!before.isFile() || before.nlink!==1n || before.size!==0n ||
  (process.getuid && (before.uid!==BigInt(process.getuid()) || (before.mode&511n)!==384n))) process.exit(1);
const db = new (req('better-sqlite3'))(path,{fileMustExist:true,timeout:0});
try { db.exec('BEGIN EXCLUSIVE'); }
catch (e) { process.exit(e.code==='SQLITE_BUSY'?2:1); }
function check() {
  const after=fs.lstatSync(path,{bigint:true});
  if(!db.inTransaction) process.exit(1);
  for (const k of ['dev','ino','nlink','size','mode','ctimeNs']) if(before[k]!==after[k]) process.exit(1);
  fs.writeFileSync('proof','',{flag:'wx'});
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
        while !ready.try_exists()? {
            self.live()?;
            if Instant::now() >= until {
                self.0.kill()?;
                return Err(Error::other("busy"));
            }
            std::thread::sleep(Duration::from_millis(10));
        }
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
