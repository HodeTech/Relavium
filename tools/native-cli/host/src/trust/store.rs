//! The TUF datastore writes roles separately, normalizing their JSON. Keep it
//! private to one attempt. Atomically checkpoint the original signed bytes
//! for replay, including a verified parent when fetching its child fails.
use super::{LIMITS, METADATA, TARGET, TARGETS, check, invalid};
use crate::{atomic, ordinary};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::{self, Error, ErrorKind};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tough::schema::key::Key;
use tough::schema::{Metafile, Role, RoleType, Root, Signed, Snapshot, Targets, Timestamp};

const STORE_LIMIT: u64 = 8 << 20;
pub(super) const EPOCH: u64 = 1_798_329_600; // 2026-12-27, earliest supported build.

pub(super) fn clock_error() -> Error {
    Error::new(ErrorKind::InvalidInput, "invalid update clock")
}

pub(super) fn now(previous: u64) -> io::Result<u64> {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| clock_error())?
        .as_secs();
    if seconds < previous.max(EPOCH) {
        return Err(clock_error());
    }
    Ok(seconds)
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Checkpoint {
    anchor: String,
    time: u64,
    roots: Vec<String>,
    timestamp: String,
    snapshot: String,
    targets: String,
    channel: String,
}

#[derive(Clone, Copy)]
pub(super) enum Metadata {
    Root(u64),
    Timestamp,
    Snapshot(u64),
    Targets(u64),
}

impl Metadata {
    pub fn parse(name: &str) -> io::Result<Self> {
        if name == "timestamp.json" {
            return Ok(Self::Timestamp);
        }
        let (version, role) = name.split_once('.').ok_or_else(invalid)?;
        let number: u64 = version.parse().map_err(|_| invalid())?;
        check(number > 0 && version == number.to_string())?;
        match role {
            "root.json" if (2..=LIMITS.max_root_updates + 1).contains(&number) => {
                Ok(Self::Root(number))
            }
            "snapshot.json" => Ok(Self::Snapshot(number)),
            "targets.json" => Ok(Self::Targets(number)),
            _ => Err(invalid()),
        }
    }

    pub fn limit(self) -> u64 {
        match self {
            Self::Root(_) => LIMITS.max_root_size,
            Self::Timestamp => LIMITS.max_timestamp_size,
            Self::Snapshot(_) => LIMITS.max_snapshot_size,
            Self::Targets(_) => LIMITS.max_targets_size,
        }
    }

    fn file(self) -> &'static str {
        match self {
            Self::Root(_) => "root.json",
            Self::Timestamp => "timestamp.json",
            Self::Snapshot(_) => "snapshot.json",
            Self::Targets(_) => "targets.json",
        }
    }
}

fn parse<T: DeserializeOwned>(bytes: &[u8]) -> io::Result<Signed<T>> {
    serde_json::from_slice(bytes).map_err(|_| invalid())
}

fn root_profile(bytes: &[u8], version: u64) -> io::Result<()> {
    let root = parse::<Root>(bytes)?.signed;
    check(root.version.get() == version && root.consistent_snapshot)?;
    check(root.roles.len() == 4 && root.keys.len() == 6)?;
    let mut public = HashSet::new();
    for role in [
        RoleType::Root,
        RoleType::Timestamp,
        RoleType::Snapshot,
        RoleType::Targets,
    ] {
        let keys = root.roles.get(&role).ok_or_else(invalid)?;
        let expected = if role == RoleType::Root {
            (2, 3)
        } else {
            (1, 1)
        };
        check((keys.threshold.get(), keys.keyids.len()) == expected)?;
        for id in &keys.keyids {
            let Some(Key::Ed25519 { keyval, .. }) = root.keys.get(id) else {
                return Err(invalid());
            };
            check(keyval.public.len() == 32 && public.insert(keyval.public.as_ref()))?;
        }
    }
    Ok(())
}

fn link(meta: Option<&Metafile>, limit: u64) -> io::Result<&Metafile> {
    let meta = meta.ok_or_else(invalid)?;
    check(meta.length.is_some_and(|n| (1..=limit).contains(&n)))?;
    check(meta.hashes.as_ref().is_some_and(|h| h.sha256.len() == 32))?;
    Ok(meta)
}

fn forward<T: Role + DeserializeOwned>(bytes: &[u8], trusted: &str) -> io::Result<T> {
    let new = parse::<T>(bytes)?.signed;
    if !trusted.is_empty() && bytes != trusted.as_bytes() {
        check(new.version() > parse::<T>(trusted.as_bytes())?.signed.version())?;
    }
    Ok(new)
}

pub(super) struct Store {
    path: PathBuf,
    pub scratch: PathBuf,
    state: Checkpoint,
    pending: Option<(Metadata, String)>,
}

impl Store {
    pub fn open(root: &Path, scratch: &Path, pin: &[u8]) -> io::Result<Self> {
        root_profile(pin, 1)?;
        let mut hash = Sha256::new();
        hash.update(format!("v1|{METADATA}|{TARGETS}|{TARGET}|"));
        hash.update(pin);
        let anchor = hex::encode(hash.finalize());
        let path = root.join("trust.json");
        let state = match path.symlink_metadata() {
            Ok(_) => {
                ordinary(&path, STORE_LIMIT)?;
                let state: Checkpoint =
                    serde_json::from_slice(&fs::read(&path)?).map_err(|_| invalid())?;
                check(state.anchor == anchor && state.time >= EPOCH)?;
                check(state.roots.len() < LIMITS.max_root_updates as usize)?;
                for (file, text) in [
                    ("timestamp.json", &state.timestamp),
                    ("snapshot.json", &state.snapshot),
                ] {
                    if !text.is_empty() {
                        fs::write(scratch.join(file), text)?;
                    }
                }
                state
            }
            Err(e) if e.kind() == ErrorKind::NotFound => {
                // Loss of the installed trust store is a repair case.
                for name in ["selection.json", "data.json"] {
                    check(
                        matches!(root.join(name).symlink_metadata(), Err(e) if e.kind() == ErrorKind::NotFound),
                    )?;
                }
                Checkpoint {
                    anchor,
                    time: EPOCH,
                    roots: Vec::new(),
                    timestamp: String::new(),
                    snapshot: String::new(),
                    targets: String::new(),
                    channel: String::new(),
                }
            }
            Err(e) => return Err(e),
        };
        let mut store = Store {
            path,
            scratch: scratch.to_owned(),
            state,
            pending: None,
        };
        store.persist()?;
        Ok(store)
    }

    fn persist(&mut self) -> io::Result<()> {
        now(self.state.time)?;
        let bytes = serde_json::to_vec(&self.state)?;
        check(bytes.len() as u64 <= STORE_LIMIT)?;
        atomic(&self.path, &bytes)
    }

    pub fn channel(&self) -> io::Result<Vec<u8>> {
        check(!self.state.channel.is_empty())?;
        Ok(self.state.channel.as_bytes().to_owned())
    }

    pub fn save_channel(&mut self, bytes: &[u8]) -> io::Result<u64> {
        // A failed refresh must not pin an untrusted local clock reading.
        // Keep accepted version floors independently during partial downloads.
        self.state.time = now(self.state.time)?;
        self.state.channel = std::str::from_utf8(bytes)
            .map_err(|_| invalid())?
            .to_owned();
        self.persist()?;
        Ok(self.state.time)
    }

    // Always replay accepted roots from the pin. Only Cached may supply the
    // other roles locally. Missing or stale bytes never trigger a fallback.
    pub fn cached(&self, role: Metadata, cached_only: bool) -> io::Result<Option<Vec<u8>>> {
        let raw = match role {
            Metadata::Root(n) => self.state.roots.get((n - 2) as usize),
            _ if !cached_only => return Ok(None),
            Metadata::Timestamp => Some(&self.state.timestamp),
            Metadata::Snapshot(_) => Some(&self.state.snapshot),
            Metadata::Targets(_) => Some(&self.state.targets),
        };
        if let Some(raw) = raw {
            check(!raw.is_empty() && raw.len() as u64 <= role.limit())?;
        }
        Ok(raw.map(|s| s.as_bytes().to_owned()))
    }

    pub fn stage(&mut self, role: Metadata, bytes: &[u8]) -> io::Result<()> {
        // Enforce the narrower release profile. tough checks signatures,
        // role versions, hashes, continuity and expiry before acceptance.
        check(self.pending.is_none() && bytes.len() as u64 <= role.limit())?;
        match role {
            Metadata::Root(n) => {
                check(n <= LIMITS.max_root_updates)?;
                root_profile(bytes, n)?;
            }
            Metadata::Timestamp => {
                let new = forward::<Timestamp>(bytes, &self.state.timestamp)?;
                check(new.meta.len() == 1)?;
                let next = link(new.meta.get("snapshot.json"), LIMITS.max_snapshot_size)?;
                if !self.state.timestamp.is_empty() {
                    let old = parse::<Timestamp>(self.state.timestamp.as_bytes())?.signed;
                    let prior = link(old.meta.get("snapshot.json"), LIMITS.max_snapshot_size)?;
                    check(next == prior || next.version > prior.version)?;
                }
            }
            Metadata::Snapshot(n) => {
                let parent = parse::<Timestamp>(self.state.timestamp.as_bytes())?.signed;
                let meta = link(parent.meta.get("snapshot.json"), LIMITS.max_snapshot_size)?;
                check(meta.version.get() == n && meta.length == Some(bytes.len() as u64))?;
                let new = forward::<Snapshot>(bytes, &self.state.snapshot)?;
                check(new.meta.len() == 1)?;
                let next = link(new.meta.get("targets.json"), LIMITS.max_targets_size)?;
                if !self.state.snapshot.is_empty() {
                    let old = parse::<Snapshot>(self.state.snapshot.as_bytes())?.signed;
                    let prior = link(old.meta.get("targets.json"), LIMITS.max_targets_size)?;
                    check(next == prior || next.version > prior.version)?;
                }
            }
            Metadata::Targets(n) => {
                let parent = parse::<Snapshot>(self.state.snapshot.as_bytes())?.signed;
                let meta = link(parent.meta.get("targets.json"), LIMITS.max_targets_size)?;
                check(meta.version.get() == n && meta.length == Some(bytes.len() as u64))?;
                let new = forward::<Targets>(bytes, &self.state.targets)?;
                check(new.delegations.is_none())?;
            }
        }
        self.pending = Some((
            role,
            std::str::from_utf8(bytes)
                .map_err(|_| invalid())?
                .to_owned(),
        ));
        Ok(())
    }

    // tough 0.24.1 verifies and writes each role before requesting the next.
    // Check that exact role was accepted into its scratch datastore before
    // making any new bytes durable. Never save the last failed candidate.
    pub fn commit_pending(&mut self) -> io::Result<()> {
        let Some((role, text)) = self.pending.take() else {
            return Ok(());
        };
        use Metadata::*;
        let dst = match role {
            Root(n) => {
                if let Some(old) = self.state.roots.get((n - 2) as usize) {
                    return check(*old == text);
                }
                check(n == self.state.roots.len() as u64 + 2)?;
                self.state.roots.push(String::new());
                self.state.roots.last_mut().ok_or_else(invalid)?
            }
            Timestamp => &mut self.state.timestamp,
            Snapshot(_) => &mut self.state.snapshot,
            Targets(_) => &mut self.state.targets,
        };
        if text == *dst {
            return Ok(());
        }
        let accepted = fs::read(self.scratch.join(role.file()))?;
        let accepted: serde_json::Value = serde_json::from_slice(&accepted)?;
        check(accepted == serde_json::from_str::<serde_json::Value>(&text)?)?;
        *dst = text;
        self.persist()
    }
}
