//! A writer may stage alongside readers. Selection always requires exclusivity.
mod transfer;
use crate::channel::{Channel, Release, number};
use crate::trust::{self, Source, Verified};
use crate::{
    LAUNCHER, Layout, Selection, TARGET, Version, archive, atomic, digest, local, ordinary,
    owned_dir, progress, read_record, recovery, require, stable_version, sync_dir, takeover,
    valid_hash,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Error, ErrorKind};
use std::path::Path;

const PENDING: &str = "pending.json";
pub const RECOVERING: &str = "recovering.json";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Pending {
    from: Version,
    to: Version,
    automatic: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    request: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    held: Option<String>,
}

pub(crate) fn clear(layout: &Layout) -> io::Result<()> {
    let path = layout.root.join(PENDING);
    if path.try_exists()? {
        ordinary(&path, 8192)?;
        fs::remove_file(path)?;
        sync_dir(&layout.root)?;
    }
    Ok(())
}

fn selected(layout: &Layout) -> io::Result<Selection> {
    let value = layout.selection()?;
    local::check_launcher(&layout.command, &value.launcher)?;
    Ok(value)
}

fn checked(layout: &Layout, v: &Version) -> io::Result<()> {
    let dir = v.dir(layout)?;
    archive::verify(&dir, TARGET, &v.version, &v.manifest)?;
    local::smoke(&dir, v)
}

fn consent(record: &Value, version: Option<&str>) -> io::Result<()> {
    let permitted = |v: &Value| {
        v.as_str()
            .is_some_and(|s| stable_version(s).is_ok() && Some(s) != version)
    };
    if (record["mode"] == "automatic" || (version.is_none() && record["mode"] == "notify"))
        && record.get("revision").is_none_or(|n| {
            n.as_u64()
                .is_some_and(|revision| revision <= 9_007_199_254_740_991)
        })
        && record.get("skippedVersions").is_none_or(|values| {
            values
                .as_array()
                .is_some_and(|skipped| skipped.len() <= 128 && skipped.iter().all(permitted))
        })
        && record.get("skipped").is_none_or(permitted)
    {
        Ok(())
    } else {
        Err(Error::other("cancelled"))
    }
}

fn compatible(layout: &Layout, current: &Version, release: &Release) -> io::Result<()> {
    if release.min_launcher > 1 {
        return Err(Error::other("launcher"));
    }
    if archive::data(layout, current)? != release.data {
        return Err(Error::other("migration"));
    }
    Ok(())
}

pub(crate) fn background_grant(version: Option<&str>) -> io::Result<()> {
    let home = std::env::home_dir().ok_or_else(|| Error::other("permissions"))?;
    owned_dir(&home, false)?;
    let folder = home.join(".relavium");
    owned_dir(&folder, false)?;
    grant_at(&folder.join("cli-native-updates.json"), version)
}

fn grant_at(path: &Path, version: Option<&str>) -> io::Result<()> {
    // Deleted or malformed operator preferences revoke background access.
    // A parse error here says nothing about the signed release metadata.
    let prefs: Value = read_record(path).map_err(|e| match e.kind() {
        ErrorKind::NotFound | ErrorKind::InvalidData | ErrorKind::UnexpectedEof => {
            Error::other("cancelled")
        }
        _ => e,
    })?;
    consent(&prefs, version)
}

fn policy(layout: &Layout, c: &Channel, task: &Pending) -> io::Result<()> {
    let to = c.find(&task.to.version)?;
    require(to.identity() == task.to)?;
    compatible(layout, &task.from, to)?;
    if number(&task.to.version)? <= number(&task.from.version)? {
        return Err(Error::other("older"));
    }
    if task.automatic {
        if c.recommended(&task.from.version)? != Some(&task.to.version) {
            return Err(Error::other("withdrawn"));
        }
        background_grant(Some(&task.to.version))?;
    }
    Ok(())
}

pub(crate) fn verified_stage(layout: &Layout, repo: &Verified, r: &Release) -> io::Result<Version> {
    if r.min_launcher > 1 {
        return Err(Error::other("launcher"));
    }
    let v = r.identity();
    let destination = layout.root.join("versions").join(&r.version);
    if destination.try_exists()? {
        checked(layout, &v)?;
    } else {
        trust::require_space(&layout.root, r.bytes + r.expanded + (64 << 20))?;
        let temp = transfer::begin(layout)?;
        let archive = temp.path().join("archive");
        repo.download(&r.archive, &r.sha256, r.bytes, &archive)?;
        require(archive.metadata()?.len() == r.bytes && digest(&archive, 128 << 20)? == r.sha256)?;
        progress::checkpoint()?;
        local::stage_in(layout, &archive, &v, temp.path())?;
        temp.close()?;
        transfer::reap(layout)?;
    }
    require(archive::data(layout, &v)? == r.data)?;
    recovery::remember(layout, &v)?;
    Ok(v)
}

fn hold(layout: &Layout, task: &mut Pending, error: &Error) -> io::Result<()> {
    let reason = reason(error);
    if task.held.as_deref() != Some(reason) {
        task.held = Some(reason.into());
        atomic(&layout.root.join(PENDING), &serde_json::to_vec(task)?)?;
    }
    Ok(())
}

fn activate(layout: &Layout) -> io::Result<Value> {
    let result = try_activate(layout);
    if let Err(error) = &result
        && let Ok(mut task) = read_record::<Pending>(&layout.root.join(PENDING))
        && task.held.is_none()
    {
        hold(layout, &mut task, error)?;
    }
    result
}

fn try_activate(layout: &Layout) -> io::Result<Value> {
    let task: Pending = read_record(&layout.root.join(PENDING))?;
    let _sessions = match layout.exclusive() {
        Ok(f) => f,
        Err(e) if e.kind() == ErrorKind::WouldBlock => {
            return Ok(json!({"state":"pending","version":task.to.version}));
        }
        Err(e) => return Err(e),
    };
    let current = selected(layout)?;
    if current.current == task.to {
        clear(layout)?;
        return Ok(json!({"state":"current","version":task.to.version}));
    }
    require(current.current == task.from)?;
    if let Some(reason) = task.held {
        return Err(Error::other(reason));
    }
    // Recheck trust and consent after every other process has left. No remote fetch.
    let repo = trust::open(layout, Source::Cached)?;
    let channel = Channel::verified(&repo)?;
    policy(layout, &channel, &task)?;
    checked(layout, &task.to)?;
    require(archive::data(layout, &task.to)? == channel.find(&task.to.version)?.data)?;
    // A damaged or withdrawn installation must not evict a known good
    // recovery copy merely because it was still selected.
    let previous = if channel
        .find(&current.current.version)
        .is_ok_and(|r| r.identity() == current.current)
        && checked(layout, &current.current).is_ok()
    {
        Some(current.current)
    } else {
        current.previous
    };
    local::existing_history(&task.to.dir(layout)?)?;
    policy(layout, &channel, &task)?;
    repo.require_fresh()?;
    layout.select(&Selection {
        protocol: 1,
        current: task.to.clone(),
        previous,
        launcher: current.launcher,
        npm_backup: current.npm_backup,
    })?;
    clear(layout)?;
    let _ = recovery::prune(layout, &layout.selection()?);
    Ok(json!({"state":"installed","version":task.to.version}))
}

fn eligible(layout: &Layout, channel: &Channel, current: &Version) -> io::Result<Value> {
    let summary = |r: &Release| -> io::Result<Value> {
        let state = match compatible(layout, current, r) {
            Ok(()) => "compatible",
            Err(e) if e.to_string() == "migration" => "migration",
            Err(e) if e.to_string() == "launcher" => "launcher",
            Err(e) => return Err(e),
        };
        Ok(json!({"version":r.version,"bytes":r.bytes,"notes":r.notes,"compatibility":state}))
    };
    if layout.root.join(PENDING).try_exists()? {
        let mut task: Pending = read_record(&layout.root.join(PENDING))?;
        // Only a new authenticated check can release an activation hold.
        // A failed network check alone must not strand a ready installation.
        let result = policy(layout, channel, &task).and_then(|()| {
            require(*current == task.from)?;
            if task.held.is_some() {
                checked(layout, &task.to)?;
                local::existing_history(&task.to.dir(layout)?)?;
            }
            Ok(())
        });
        progress::checkpoint()?;
        if let Err(error) = result {
            hold(layout, &mut task, &error)?;
        } else if task.held.take().is_some() {
            atomic(&layout.root.join(PENDING), &serde_json::to_vec(&task)?)?;
        }
    }
    let stable = summary(channel.find(&channel.stable)?)?;
    let patch = channel
        .recommended(&current.version)?
        .map(|v| summary(channel.find(v)?))
        .transpose()?;
    Ok(json!({"state":"checked","stable":stable,"line":patch}))
}

fn install(
    layout: &Layout,
    source: Source,
    requested: Option<&str>,
    automatic: bool,
    expected: Option<&str>,
    request: Option<&str>,
) -> io::Result<Value> {
    let missing = expected.is_none() && !layout.command.try_exists()?;
    let current = if layout.root.join("selection.json").try_exists()? {
        if missing {
            Some(layout.selection()?)
        } else {
            Some(selected(layout)?)
        }
    } else {
        None
    };
    if let Some(version) = expected {
        require(
            current
                .as_ref()
                .is_some_and(|old| old.current.version == version),
        )?;
    }
    if automatic {
        background_grant(Some(requested.ok_or_else(|| Error::other("cancelled"))?))?;
    }
    let repo = trust::open(layout, source)?;
    let channel = Channel::verified(&repo)?;
    let release = channel.find(requested.unwrap_or(&channel.stable))?;
    crate::progress::release(release);
    let Some(old) = current else {
        let checkpoint = layout.root.join("data.json");
        if checkpoint.try_exists()? {
            let last: recovery::DataCheckpoint = read_record(&checkpoint)?;
            if last.data != release.data {
                return Err(Error::other("migration"));
            }
            if number(&last.version)? > number(&release.version)? {
                return Err(Error::other("older"));
            }
        }
        let before = takeover::inspect(layout)?;
        let version = verified_stage(layout, &repo, release)?;
        takeover::install(layout, &version, before, || repo.require_fresh())?;
        return Ok(json!({"state":"installed","version":version.version}));
    };
    if missing {
        // Interrupted first install. Authorize both the request and the
        // selected tree before running its probe or restoring either copy.
        let _sessions = layout.exclusive()?;
        require(layout.selection()? == old)?;
        let selected_release = channel.find(&old.current.version)?;
        require(selected_release.identity() == old.current && selected_release.min_launcher <= 1)?;
        compatible(layout, &old.current, release)?;
        require(selected_release.data == release.data)?;
        if number(&old.current.version)? > number(&release.version)? {
            return Err(Error::other("older"));
        }
        checked(layout, &old.current)?;
        let tree = old.current.dir(layout)?;
        local::existing_history(&tree)?;
        repo.require_fresh()?;
        local::preserve_launcher(layout, &old, &tree.join(LAUNCHER))?;
        repo.require_fresh()?;
        local::restore_missing_launcher(layout, &old, &layout.root.join("bootstrap"))?;
        require(selected(layout)? == old)?;
    }
    if old.current == release.identity() {
        if !missing {
            checked(layout, &old.current)?;
        }
        return Ok(json!({"state":"current","version":release.version}));
    }
    progress::checkpoint()?;
    let task = Pending {
        request: request.map(String::from),
        held: None,
        from: old.current,
        to: release.identity(),
        automatic,
    };
    policy(layout, &channel, &task)?;
    if request.is_some() && layout.root.join(PENDING).try_exists()? {
        return Err(Error::other("busy"));
    }
    if automatic && layout.root.join(PENDING).try_exists()? {
        let prior: Pending = read_record(&layout.root.join(PENDING))?;
        if !prior.automatic {
            return Err(Error::other("busy"));
        }
    }
    verified_stage(layout, &repo, release)?;
    policy(layout, &channel, &task)?;
    require(selected(layout)?.current == task.from)?;
    progress::checkpoint()?;
    repo.require_fresh()?;
    atomic(&layout.root.join(PENDING), &serde_json::to_vec(&task)?)?;
    if let Err(e) = progress::checkpoint() {
        clear(layout)?;
        return Err(e);
    }
    if request.is_some() {
        return Ok(json!({"state":"pending","version":task.to.version}));
    }
    activate(layout)
}

// Recovery can select A while an unrelated B → C update is pending. Unlike
// activation, the new selection alone cannot identify that obsolete request.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Recovery {
    selection: String,
    pending: String,
}

fn commit_recovery(
    layout: &Layout,
    from: &Version,
    next: &Selection,
    fresh: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let pending = layout.root.join(PENDING);
    if pending.try_exists()? {
        require(read_record::<Pending>(&pending)?.from == *from && next.current != *from)?;
        let proof = Recovery {
            selection: hex::encode(Sha256::digest(serde_json::to_vec(next)?)),
            pending: digest(&pending, 8192)?,
        };
        atomic(&layout.root.join(RECOVERING), &serde_json::to_vec(&proof)?)?;
    }
    fresh()?;
    layout.select(next)?;
    resume_recovery(layout)
}

/// With the writer held, retire only the exact intent displaced by a durable
/// recovery. This never changes the selection or executes a staged helper.
pub fn resume_recovery(layout: &Layout) -> io::Result<()> {
    let path = layout.root.join(RECOVERING);
    if !path.try_exists()? {
        return Ok(());
    }
    let proof: Recovery = read_record(&path)?;
    require(valid_hash(&proof.selection) && valid_hash(&proof.pending))?;
    let pending = layout.root.join(PENDING);
    if pending.try_exists()?
        && digest(&layout.root.join("selection.json"), 8192)? == proof.selection
        && digest(&pending, 8192)? == proof.pending
    {
        clear(layout)?;
    }
    fs::remove_file(path)?;
    sync_dir(&layout.root)
}

fn recover(layout: &Layout) -> io::Result<Value> {
    let _sessions = layout.exclusive()?;
    let old = selected(layout)?;
    let previous = old.previous.ok_or_else(|| Error::other("withdrawn"))?;
    let repo = trust::open(layout, Source::Cached)?;
    let c = Channel::verified(&repo)?;
    let r = c.find(&previous.version)?;
    require(r.identity() == previous && archive::data(layout, &previous)? == r.data)?;
    compatible(layout, &old.current, r)?;
    checked(layout, &previous)?;
    local::existing_history(&previous.dir(layout)?)?;
    commit_recovery(
        layout,
        &old.current,
        &Selection {
            protocol: 1,
            current: previous.clone(),
            previous: None,
            launcher: old.launcher,
            npm_backup: old.npm_backup,
        },
        || repo.require_fresh(),
    )?;
    Ok(json!({"state":"recovered","version":previous.version}))
}

fn validate_request(args: &[String]) -> io::Result<&str> {
    let action = args
        .first()
        .ok_or_else(|| Error::other("missing operation"))?
        .as_str();
    match (action, &args[1..]) {
        (
            "install" | "offline" | "activate" | "cancel" | "recover" | "repair" | "repair-offline",
            [],
        ) => (),
        ("install" | "offline" | "check", [version]) => stable_version(version)?,
        ("check", [version, mode]) if mode == "background" => stable_version(version)?,
        ("stage" | "cancel", [running, to, mode, nonce @ ..])
            if matches!(mode.as_str(), "manual" | "automatic") =>
        {
            require(
                nonce.is_empty()
                    || (action == "cancel" && nonce.len() == 1 && nonce[0] == "none")
                    || (nonce.len() == 1
                        && nonce[0].len() == 32
                        && nonce[0]
                            .bytes()
                            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))),
            )?;
            stable_version(running)?;
            stable_version(to)?;
        }
        ("remove", [flag]) if flag == "--confirm" => (),
        _ => return Err(Error::other("unsupported")),
    }
    Ok(action)
}

pub fn run(args: &[String]) -> io::Result<Value> {
    let action = validate_request(args)?;
    let layout = Layout::discover(matches!(action, "install" | "offline"))?;
    let writer = layout.lock("writer")?;
    writer.try_lock().map_err(|_| Error::other("busy"))?;
    resume_recovery(&layout)?;
    transfer::reap(&layout)?;
    if action != "remove" {
        require(!layout.root.join("removing.json").try_exists()?)?;
    }
    if matches!(action, "offline" | "install") {
        takeover::resume(&layout)?;
    } else {
        require(!layout.root.join("npm-switch.json").try_exists()?)?;
    }
    recovery::resume_repair(&layout)?;
    match (action, &args[1..]) {
        ("check", [running, mode @ ..]) => {
            let current = selected(&layout)?.current;
            require(&current.version == running)?;
            let source = if mode.is_empty() {
                Source::Online
            } else {
                progress::watch_parent();
                Source::Background(None)
            };
            let repo = trust::open(&layout, source)?;
            progress::checkpoint()?;
            eligible(&layout, &Channel::verified(&repo)?, &current)
        }
        ("stage", [running, to, mode, nonce @ ..]) => {
            if !nonce.is_empty() {
                progress::watch_parent();
            }
            install(
                &layout,
                if mode == "automatic" {
                    Source::Background(Some(to.clone()))
                } else {
                    Source::Online
                },
                Some(to),
                mode == "automatic",
                Some(running),
                nonce.first().map(String::as_str),
            )
        }
        ("install", rest) if rest.len() <= 1 => install(
            &layout,
            Source::Online,
            rest.first().map(String::as_str),
            false,
            None,
            None,
        ),
        ("offline", rest) if rest.len() <= 1 => {
            let exe = std::env::current_exe()?;
            let kit = exe.parent().ok_or_else(|| Error::other("missing kit"))?;
            install(
                &layout,
                Source::Offline(kit.into()),
                rest.first().map(String::as_str),
                false,
                None,
                None,
            )
        }
        ("activate", []) => activate(&layout),
        ("recover", []) => recover(&layout),
        ("remove", [flag]) if flag == "--confirm" => recovery::remove(&layout),
        ("repair", []) => recovery::repair(&layout, Source::Online),
        ("repair-offline", []) => {
            let exe = std::env::current_exe()?;
            let kit = exe.parent().ok_or_else(|| Error::other("missing kit"))?;
            recovery::repair(&layout, Source::Offline(kit.into()))
        }
        ("cancel", [running, to, mode, nonce @ ..]) => {
            let pending: Pending = read_record(&layout.root.join(PENDING))?;
            require(
                nonce.first().filter(|s| *s != "none") == pending.request.as_ref()
                    && &pending.from.version == running
                    && &pending.to.version == to
                    && pending.automatic == (mode == "automatic")
                    && selected(&layout)?.current == pending.from,
            )?;
            clear(&layout)?;
            Ok(json!({"state":"cancelled"}))
        }
        ("cancel", []) => {
            clear(&layout)?;
            Ok(json!({"state":"cancelled"}))
        }
        _ => Err(Error::other("unsupported")),
    }
}

pub fn reason(e: &Error) -> &'static str {
    // Activation can replay any previously persisted failure from pending.json.
    // Never forward arbitrary strings from the intent, even on a retry.
    const REASONS: &[&str] = &[
        "conflict",
        "backup",
        "older",
        "launcher",
        "migration",
        "withdrawn",
        "busy",
        "cancelled",
        "space",
        "permissions",
        "trust",
        "connectivity",
        "expired",
        "clock",
    ];
    match e.kind() {
        ErrorKind::PermissionDenied => "permissions",
        ErrorKind::WouldBlock => "busy",
        ErrorKind::Other => {
            let label = e.to_string();
            REASONS
                .iter()
                .copied()
                .find(|&name| name == label)
                .unwrap_or("changed")
        }
        _ => trust::category(e).unwrap_or("changed"),
    }
}

#[cfg(test)]
mod tests;
