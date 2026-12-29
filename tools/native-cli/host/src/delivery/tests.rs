use super::*;
#[test]
fn automatic_requires_current_permission_and_a_matching_skip_blocks_activation() {
    for prefs in [
        json!({}),
        json!({"mode":"manual"}),
        json!({"mode":"notify"}),
        json!({"mode":"automatic","skipped":"0.3.2"}),
        json!({"mode":"automatic","skipped":null}),
        json!({"mode":"automatic","skippedVersions":["0.3.2","0.4.0"],"skipped":"0.4.0"}),
        json!({"mode":"automatic","skippedVersions":"0.4.0"}),
    ] {
        assert!(consent(&prefs, Some("0.3.2")).is_err());
    }
    assert!(
        consent(
            &json!({"mode":"automatic","skipped":"0.3.1"}),
            Some("0.3.2")
        )
        .is_ok()
    );
}

#[test]
fn preferences_are_checked_again_without_reporting_a_metadata_failure() -> io::Result<()> {
    let dir = tempfile::tempdir()?;
    let prefs = dir.path().join("cli-native-updates.json");
    let stage = Some("0.3.2");
    assert_eq!(reason(&grant_at(&prefs, stage).unwrap_err()), "cancelled");
    for invalid in [
        "{",
        "?",
        r#"{"mode":"automatic","revision":-1}"#,
        r#"{"mode":"automatic","revision":9007199254740992}"#,
        r#"{"mode":"automatic","revision":null}"#,
        r#"{"mode":"automatic","skippedVersions":[0]}"#,
    ] {
        fs::write(&prefs, invalid)?;
        assert_eq!(reason(&grant_at(&prefs, None).unwrap_err()), "cancelled");
        assert_eq!(reason(&grant_at(&prefs, stage).unwrap_err()), "cancelled");
    }
    fs::write(&prefs, r#"{"mode":"automatic","revision":3}"#)?;
    grant_at(&prefs, stage)?;
    fs::write(&prefs, r#"{"mode":"notify","revision":4}"#)?;
    grant_at(&prefs, None)?;
    assert_eq!(reason(&grant_at(&prefs, stage).unwrap_err()), "cancelled");
    Ok(())
}

fn installation(root: &Path) -> io::Result<(Layout, Selection, Pending)> {
    let layout = Layout {
        root: root.into(),
        command: root.join("relavium"),
    };
    let index = json!({
        "protocol":1, "target":TARGET, "version":"0.3.1",
        "files":{
            "node_modules/relavium/drizzle/001.sql":"b".repeat(64),
            "node_modules/relavium/drizzle/meta/_journal.json":"a".repeat(64),
        }
    })
    .to_string();
    let from = Version {
        version: "0.3.1".into(),
        manifest: hex::encode(Sha256::digest(&index)),
    };
    let dir = root.join("versions").join(&from.version);
    fs::create_dir_all(&dir)?;
    fs::write(dir.join("files.json"), index)?;
    let pending = Pending {
        from: from.clone(),
        to: Version {
            version: "0.3.2".into(),
            manifest: "d".repeat(64),
        },
        automatic: false,
        request: None,
        held: None,
    };
    atomic(&root.join(PENDING), &serde_json::to_vec(&pending)?)?;
    let source = root.join("bootstrap");
    fs::write(&source, "launcher")?;
    let selection = Selection {
        protocol: 1,
        current: from,
        previous: None,
        launcher: digest(&source, 1024)?,
        npm_backup: None,
    };
    local::restore_missing_launcher(&layout, &selection, &source)?;
    layout.select(&selection)?;
    Ok((layout, selection, pending))
}

#[test]
fn a_failed_freshness_or_selection_write_preserves_the_pending_intent() -> io::Result<()> {
    let dir = tempfile::tempdir()?;
    let (layout, mut selection, task) = installation(dir.path())?;
    let pending = layout.root.join(PENDING);
    let before = fs::read(&pending)?;
    selection.current = Version {
        version: "0.3.0".into(),
        manifest: "e".repeat(64),
    };
    let expired = commit_recovery(&layout, &task.from, &selection, || {
        Err(ErrorKind::TimedOut.into())
    });
    assert_eq!(reason(&expired.unwrap_err()), "expired");
    assert_eq!(layout.selection()?.current, task.from);
    resume_recovery(&layout)?;
    assert_eq!(fs::read(&pending)?, before);
    let state = layout.root.join("selection.json");
    let other = layout.root.join("other");
    fs::hard_link(&state, &other)?;
    assert!(commit_recovery(&layout, &task.from, &selection, || Ok(())).is_err());
    assert_eq!(fs::read(&pending)?, before);
    fs::remove_file(other)?;
    resume_recovery(&layout)?;
    commit_recovery(&layout, &task.from, &selection, || Ok(()))?;
    assert_eq!(layout.selection()?, selection);
    assert!(!pending.exists());
    Ok(())
}

#[test]
fn interrupted_recovery_retires_only_the_displaced_request() -> io::Result<()> {
    for replaced in [false, true] {
        let dir = tempfile::tempdir()?;
        let (layout, mut next, mut task) = installation(dir.path())?;
        let writer = layout.lock("writer")?;
        writer.try_lock()?;
        next.current = Version {
            version: "0.3.0".into(),
            manifest: "e".repeat(64),
        };
        // Interrupt after writing the journal. Perform only the selection
        // write to simulate a crash before the old intent is removed.
        assert!(
            commit_recovery(&layout, &task.from, &next, || Err(Error::other(
                "interrupted"
            )))
            .is_err()
        );
        layout.select(&next)?;
        let pending = layout.root.join(PENDING);
        if replaced {
            task.from = next.current.clone();
            task.request = Some("1".repeat(32));
            atomic(&pending, &serde_json::to_vec(&task)?)?;
        }
        resume_recovery(&layout)?;
        resume_recovery(&layout)?;
        assert!(!layout.root.join(RECOVERING).exists());
        assert_eq!(layout.selection()?, next);
        assert_eq!(pending.exists(), replaced);
        if replaced {
            assert_eq!(fs::read(pending)?, serde_json::to_vec(&task)?);
        }
    }
    Ok(())
}

#[test]
fn activation_preserves_a_hold_and_waits_for_sessions() -> io::Result<()> {
    let dir = tempfile::tempdir()?;
    let (layout, mut selection, mut task) = installation(dir.path())?;
    let reader = layout.lock("sessions")?;
    reader.lock_shared()?;
    assert_eq!(activate(&layout)?["state"], "pending");
    drop(reader);
    for (kind, label) in [
        (ErrorKind::StorageFull, "space"),
        (ErrorKind::QuotaExceeded, "space"),
        (ErrorKind::PermissionDenied, "permissions"),
        (ErrorKind::InvalidData, "trust"),
        (ErrorKind::TimedOut, "expired"),
        (ErrorKind::InvalidInput, "clock"),
        (ErrorKind::NotConnected, "connectivity"),
        (ErrorKind::Interrupted, "cancelled"),
    ] {
        hold(&layout, &mut task, &kind.into())?;
        assert_eq!(reason(&activate(&layout).unwrap_err()), label);
        assert_eq!(layout.selection()?, selection);
    }
    assert_eq!(reason(&Error::other("untrusted path")), "changed");
    // Crash after the durable selection, before the intent was retired.
    selection.current = task.to;
    layout.select(&selection)?;
    assert_eq!(activate(&layout)?["state"], "current");
    assert!(!layout.root.join(PENDING).exists());
    Ok(())
}

#[test]
fn policy_and_eligibility_distinguish_release_and_migration_failures() -> io::Result<()> {
    let dir = tempfile::tempdir()?;
    let (layout, selection, mut task) = installation(dir.path())?;
    let current = selection.current;
    let data = archive::data(&layout, &current)?;
    let channel = |min_launcher, data: &str| -> Channel {
        serde_json::from_value(json!({
            "protocol":1, "target":TARGET, "stable":"0.3.2", "lines":{"0.3":"0.3.2"},
            "releases":[{"version":"0.3.2","archive":"fixture","bytes":42,"expanded":50,
                "sha256":"c".repeat(64), "manifest":"d".repeat(64),
                "data":data, "notes":"Patch", "minLauncher":min_launcher}]
        }))
        .unwrap()
    };
    let good = channel(1, &data);
    policy(&layout, &good, &task)?;
    let status = eligible(&layout, &good, &current)?;
    assert_eq!(status["line"]["compatibility"], "compatible");
    for (other, label) in [
        (channel(2, &data), "launcher"),
        (channel(1, &"e".repeat(64)), "migration"),
    ] {
        assert_eq!(reason(&policy(&layout, &other, &task).unwrap_err()), label);
        assert_eq!(
            eligible(&layout, &other, &current)?["stable"]["compatibility"],
            label
        );
        let intent: Pending = read_record(&layout.root.join(PENDING))?;
        assert_eq!(intent.held.as_deref(), Some(label));
    }
    task.to.version = "0.3.3".into();
    assert_eq!(
        reason(&policy(&layout, &good, &task).unwrap_err()),
        "withdrawn"
    );
    Ok(())
}

#[test]
fn invalid_actions_and_unbound_stage_requests_stop_before_discovery() {
    for args in [
        vec!["unsupported"],
        vec!["remove"],
        vec!["remove", "no"],
        vec!["check", "../other"],
        vec!["check", "0.3.0", "unknown"],
        vec!["stage", "0.3.0", "0.3.1", "auto"],
        vec!["stage", "0.3.0", "0.3.1", "automatic", "none"],
        vec!["cancel", "0.3.0", "0.3.1", "manual", "unbound"],
    ] {
        let args = args.into_iter().map(String::from).collect::<Vec<_>>();
        assert!(validate_request(&args).is_err());
    }
}
