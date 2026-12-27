//! Native delivery authorization (ADR-0276, ADR-0277).
//!
//! Call under the installation writer lock. A new load, including cached
//! activation, always starts at the embedded pin and runs the full TUF client.
mod space;
mod store;
mod transport;

use crate::{Layout, TARGET, owned_dir, sync_dir};
use futures::TryStreamExt;
use sha2::{Digest, Sha256};
pub use space::require_space;
use std::io::{self, Error, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;
use store::Store;
use tokio::runtime::Runtime;
use tough::{IntoVec, Limits, Repository, RepositoryLoader, TargetName};
use transport::Delivery;
use url::Url;

// Production needs an independent root ceremony and approval of both origins.
// There is no runtime override, including for offline kits.
#[cfg(not(feature = "local-fixtures"))]
const PIN: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/release-root.json"));
#[cfg(feature = "local-fixtures")]
const PIN: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/test-root.json"));

const METADATA: &str = if cfg!(feature = "local-fixtures") {
    "https://updates.rehearsal.invalid/metadata/"
} else {
    "https://updates.relavium.ai/metadata/"
};
const TARGETS: &str = if cfg!(feature = "local-fixtures") {
    "https://downloads.rehearsal.invalid/targets/"
} else {
    "https://downloads.relavium.ai/targets/"
};

const CHANNEL_LIMIT: u64 = 1 << 20;
const ARCHIVE_LIMIT: u64 = 128 << 20;
const LIMITS: Limits = Limits {
    max_root_size: 64 << 10,
    max_timestamp_size: 64 << 10,
    max_snapshot_size: 64 << 10,
    max_targets_size: 1 << 20,
    max_root_updates: 33,
};

pub enum Source {
    Online,
    Background(Option<String>),
    Offline(PathBuf),
    Cached,
}

pub struct Verified {
    accepted_at: u64,
    channel: Vec<u8>,
    repository: Repository,
    runtime: Runtime,
    // Keep tough's scratch datastore alive through all target reads.
    _scratch: tempfile::TempDir,
}

fn invalid() -> Error {
    Error::new(ErrorKind::InvalidData, "untrusted update")
}

fn check(condition: bool) -> io::Result<()> {
    if condition { Ok(()) } else { Err(invalid()) }
}

fn offline() -> Error {
    Error::new(ErrorKind::NotConnected, "update service unavailable")
}

fn failure(error: tough::error::Error) -> io::Error {
    use std::error::Error as _;
    use tough::error::Error as TufError;

    match error {
        TufError::ExpiredMetadata { .. } => Error::new(ErrorKind::TimedOut, "metadata expired"),
        TufError::SystemTimeSteppedBackward { .. } => store::clock_error(),
        TufError::Transport { source, .. } => {
            let kind = source
                .source()
                .and_then(|e| e.downcast_ref::<io::Error>())
                .map_or(ErrorKind::InvalidData, io::Error::kind);
            Error::new(kind, "update transfer failed")
        }
        _ => invalid(),
    }
}

/// Fixed protocol labels only. Never forward transport details, URLs or paths.
pub fn category(error: &io::Error) -> Option<&'static str> {
    match error.kind() {
        ErrorKind::Interrupted => Some("cancelled"),
        ErrorKind::InvalidData => Some("trust"),
        ErrorKind::NotConnected => Some("connectivity"),
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => Some("space"),
        ErrorKind::TimedOut => Some("expired"),
        ErrorKind::InvalidInput => Some("clock"),
        _ => None,
    }
}

pub fn open(layout: &Layout, source: Source) -> io::Result<Verified> {
    load(layout, source, PIN)
}

fn load(layout: &Layout, source: Source, pin: &[u8]) -> io::Result<Verified> {
    check(!pin.is_empty())?;
    owned_dir(&layout.root, false)?;
    require_space(&layout.root, 24 << 20)?;
    let scratch = crate::local::private_temp(&layout.root)?;
    let store = Store::open(&layout.root, scratch.path(), pin)?;
    let delivery = Delivery::new(source, store, pin)?;
    verify(pin, delivery, scratch)
}

fn verify(pin: &[u8], delivery: Delivery, scratch: tempfile::TempDir) -> io::Result<Verified> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let (repository, channel, accepted_at) = runtime.block_on(async {
        tokio::time::timeout(Duration::from_secs(90), authorize(pin, delivery))
            .await
            .map_err(|_| offline())?
    })?;
    Ok(Verified {
        accepted_at,
        channel,
        repository,
        runtime,
        _scratch: scratch,
    })
}

async fn authorize(pin: &[u8], delivery: Delivery) -> io::Result<(Repository, Vec<u8>, u64)> {
    let scratch = delivery.store()?.scratch.clone();
    let repository = RepositoryLoader::new(
        &pin,
        Url::parse(METADATA).map_err(|_| invalid())?,
        Url::parse(TARGETS).map_err(|_| invalid())?,
    )
    .limits(LIMITS)
    .datastore(scratch)
    .transport(delivery.clone())
    .load()
    .await
    .map_err(failure)?;
    // Persist the verified version floors even when this target was withdrawn.
    delivery.store()?.commit_pending()?;
    let name = format!("channel-{TARGET}.json");
    let (key, length, digest) = target(&repository, &name, CHANNEL_LIMIT, 0)?;
    let channel = repository
        .read_target(&key)
        .await
        .map_err(failure)?
        .ok_or_else(invalid)?
        .into_vec()
        .await
        .map_err(failure)?;
    check(channel.len() as u64 == length && hex::encode(Sha256::digest(&channel)) == digest)?;
    fresh(&repository, 0)?;
    let accepted_at = delivery.store()?.save_channel(&channel)?;
    Ok((repository, channel, accepted_at))
}

// The loader and read_target check at the start of their operations. Also
// refuse a response that crosses an expiry boundary during transfer.
fn fresh(repository: &Repository, accepted_at: u64) -> io::Result<()> {
    let wall = store::now(accepted_at)?;
    for expires in [
        repository.root().signed.expires,
        repository.timestamp().signed.expires,
        repository.snapshot().signed.expires,
        repository.targets().signed.expires,
    ] {
        if u64::try_from(expires.as_second()).unwrap_or_default() <= wall {
            return Err(Error::new(ErrorKind::TimedOut, "metadata expired"));
        }
    }
    Ok(())
}

fn target(
    repository: &Repository,
    name: &str,
    limit: u64,
    accepted_at: u64,
) -> io::Result<(TargetName, u64, String)> {
    fresh(repository, accepted_at)?;
    check(transport::flat(name))?;
    let key = TargetName::new(name).map_err(failure)?;
    let (raw, target) = repository
        .targets()
        .signed
        .targets
        .get_key_value(&key)
        .ok_or_else(invalid)?;
    check(raw.raw() == name && (1..=limit).contains(&target.length))?;
    Ok((key, target.length, hex::encode(&target.hashes.sha256)))
}

impl Verified {
    pub fn require_fresh(&self) -> io::Result<()> {
        fresh(&self.repository, self.accepted_at)
    }

    pub fn channel(&self) -> &[u8] {
        &self.channel
    }

    /// Reused installations must also retain a live archive authorization.
    pub fn authorize_target(&self, name: &str, sha256: &str, bytes: u64) -> io::Result<()> {
        let (_, length, digest) = target(&self.repository, name, ARCHIVE_LIMIT, self.accepted_at)?;
        check(length == bytes && digest == sha256)
    }

    /// The descriptor and targets role must agree before opening the stream.
    /// Keep partial bytes private until digest, exact length and EOF all pass.
    pub fn download(&self, name: &str, sha256: &str, bytes: u64, dest: &Path) -> io::Result<()> {
        let (key, length, digest) =
            target(&self.repository, name, ARCHIVE_LIMIT, self.accepted_at)?;
        check(length == bytes && digest == sha256)?;
        let parent = dest.parent().ok_or_else(invalid)?;
        owned_dir(parent, false)?;
        require_space(parent, bytes)?;
        let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
        self.runtime.block_on(async {
            let stream = self
                .repository
                .read_target(&key)
                .await
                .map_err(failure)?
                .ok_or_else(invalid)?;
            futures::pin_mut!(stream);
            let mut remaining = length;
            while let Some(chunk) = stream.try_next().await.map_err(failure)? {
                crate::progress::checkpoint()?;
                let before = remaining;
                remaining = remaining
                    .checked_sub(chunk.len() as u64)
                    .ok_or_else(invalid)?;
                tmp.write_all(&chunk)?;
                crate::progress::transferred(before, remaining, length);
            }
            check(remaining == 0)
        })?;
        self.require_fresh()?;
        tmp.as_file().sync_all()?;
        tmp.persist_noclobber(dest)?;
        sync_dir(parent)
    }
}

#[cfg(test)]
mod tests;
