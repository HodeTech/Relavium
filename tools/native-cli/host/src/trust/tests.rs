mod fixture;
mod https;
use super::*;
use std::fs;

fn layout(root: &Path) -> Layout {
    Layout {
        root: root.to_owned(),
        command: root.join("unused"),
    }
}

#[test]
fn no_pin_never_attempts_a_request_or_creates_trust() {
    let dir = tempfile::tempdir().unwrap();
    let layout = layout(dir.path());
    assert!(load(&layout, Source::Online, &[]).is_err());
    assert!(!layout.root.join("trust.json").exists());
    assert_eq!(
        category(&require_space(dir.path(), u64::MAX).unwrap_err()),
        Some("space")
    );
}

#[test]
#[ignore = "requires the locked operator Python environment"]
fn python_tuf() {
    // Keep private signer objects in this short-lived operator process only.
    // No checked-in public key or expiry date. Test the actual serialized bytes.
    let temp = crate::local::private_temp(&std::env::temp_dir())
        .expect("the verifier needs an operator-owned temporary directory");
    let dir = temp.path();
    let suffix = if cfg!(windows) { "zip" } else { "tar.gz" };
    let archive = format!("relavium-0.2.0-{TARGET}.{suffix}");
    let status = std::process::Command::new(std::env::var_os("PYTHON").expect("pinned PYTHON"))
        .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap())
        .args([
            "-c",
            r#"
import hashlib, json, shutil, sys
from pathlib import Path
import repository as repo
from datetime import datetime, timezone, timedelta
from tuf.api.metadata import Metadata

base = Path(sys.argv[1])
target, archive = sys.argv[2:]
payload = b'archive'
(base / archive).write_bytes(payload)
receipt = base / 'receipt.json'
receipt.write_text(json.dumps(dict(archive=archive, sha256=hashlib.sha256(payload).hexdigest(),
    bytes=len(payload), manifest='a'*64, expanded=42, data='b'*64,
    build=dict(version='0.2.0',target=target))))
active = repo.Rehearsal(base / 'latest')
(base / 'trusted-root.json').write_bytes(active.trusted_root)
active.publish([repo.Release(receipt)])
def save(name):
    return shutil.copytree(active.directory, base / name)
repo.export_kit(active.directory, active.trusted_root, base / 'first',
                helper=base / archive, target=target, length=len(payload),
                sha256=hashlib.sha256(payload).hexdigest())
stale = save('expired') / 'metadata/timestamp.json'
timestamp = Metadata.from_bytes(stale.read_bytes()).signed
timestamp.expires = datetime.now(timezone.utc) - timedelta(days=1)
root = Metadata.from_bytes(active.trusted_root).signed
stale.write_bytes(repo._signed(timestamp, root, active.sign))
active.renew()
save('refresh')
active.rotate()
active.rotate()
save('rotated')
active.withdraw(target, '0.2.0')
"#,
        ])
        .arg(dir)
        .args([TARGET, &archive])
        .status()
        .unwrap();
    assert!(status.success());
    let pin = fs::read(dir.join("trusted-root.json")).unwrap();
    https::exercise(&dir.join("first"), &pin, &archive);
    let private = crate::local::private_temp(dir).unwrap();
    let layout = layout(private.path());
    let kit = |name: &str| load(&layout, Source::Offline(dir.join(name)), &pin);
    let cached = || load(&layout, Source::Cached, &pin);
    assert!(cached().is_err());
    assert_eq!(category(&kit("expired").err().unwrap()), Some("expired"));
    let initial: serde_json::Value =
        serde_json::from_slice(&fs::read(layout.root.join("trust.json")).unwrap()).unwrap();
    assert_eq!(initial["time"], store::EPOCH);
    let mut verified = kit("first").unwrap();
    let valid = verified.channel().to_owned();
    let digest = hex::encode(Sha256::digest(b"archive"));
    let dest = private.path().join("download");
    assert!(verified.authorize_target(&archive, &digest, 7).is_ok());
    assert!(verified.authorize_target(&archive, &digest, 8).is_err());
    assert!(verified.authorize_target("../file", &digest, 7).is_err());
    assert!(
        verified
            .download(&archive, &"0".repeat(64), 7, &dest)
            .is_err()
    );
    assert!(!dest.exists());
    verified.download(&archive, &digest, 7, &dest).unwrap();
    assert_eq!(fs::read(&dest).unwrap(), b"archive");
    assert!(verified.download(&archive, &digest, 7, &dest).is_err());
    fs::remove_file(&dest).unwrap();
    let payload = dir
        .join("first/targets")
        .join(format!("{digest}.{archive}"));
    fs::write(payload, b"archivE").unwrap();
    assert!(verified.download(&archive, &digest, 7, &dest).is_err());
    assert!(!dest.exists());
    // Simulate a backward correction after this load, without changing the host clock.
    verified.accepted_at = store::now(0).unwrap() + 3600;
    assert_eq!(
        category(&verified.require_fresh().unwrap_err()),
        Some("clock")
    );
    assert_eq!(
        category(&verified.authorize_target(&archive, &digest, 7).unwrap_err()),
        Some("clock")
    );
    assert_eq!(
        category(&verified.download(&archive, &digest, 7, &dest).unwrap_err()),
        Some("clock")
    );
    assert!(!dest.exists());
    drop(verified);

    assert_eq!(cached().unwrap().channel(), valid);
    assert_eq!(kit("refresh").unwrap().channel(), valid);
    assert!(kit("first").is_err());
    assert_eq!(cached().unwrap().channel(), valid);
    let root2 = dir.join("rotated/metadata/2.root.json");
    let signed = fs::read(&root2).unwrap();
    for index in [0, 3] {
        let mut broken: serde_json::Value = serde_json::from_slice(&signed).unwrap();
        broken["signatures"].as_array_mut().unwrap().remove(index);
        fs::write(&root2, broken.to_string()).unwrap();
        assert!(kit("rotated").is_err());
        assert_eq!(cached().unwrap().channel(), valid);
    }
    fs::write(&root2, signed).unwrap();
    let rotated = dir.join("rotated/metadata/timestamp.json");
    let signed = fs::read(&rotated).unwrap();
    fs::remove_file(&rotated).unwrap();
    assert!(kit("rotated").is_err());
    assert!(kit("refresh").is_err());
    assert!(cached().is_err());
    crate::atomic(&rotated, &signed).unwrap();
    assert_eq!(kit("rotated").unwrap().channel(), valid);
    assert!(kit("refresh").is_err());
    assert_eq!(cached().unwrap().channel(), valid);

    // Interrupt after accepting the timestamp. The prior snapshot can no
    // longer authorize activation or roll back this partially completed check.
    let snapshot = dir.join("latest/metadata/4.snapshot.json");
    let raw = fs::read(&snapshot).unwrap();
    fs::remove_file(&snapshot).unwrap();
    assert!(kit("latest").is_err());
    let checkpoint: serde_json::Value =
        serde_json::from_slice(&fs::read(layout.root.join("trust.json")).unwrap()).unwrap();
    assert_eq!(
        checkpoint["timestamp"].as_str().unwrap().as_bytes(),
        fs::read(dir.join("latest/metadata/timestamp.json")).unwrap(),
        "the new timestamp must be accepted before the missing snapshot stops the check"
    );
    assert!(kit("rotated").is_err());
    assert!(cached().is_err());
    crate::atomic(&snapshot, &raw).unwrap();
    // No channel is a genuine withdrawal, even when the old bytes are present.
    assert!(kit("latest").is_err());
    assert!(kit("rotated").is_err());
    assert!(cached().is_err());

    let state = layout.root.join("trust.json");
    let mut other_pin = pin.clone();
    other_pin.push(b' ');
    let before = fs::read(&state).unwrap();
    assert!(load(&layout, Source::Cached, &other_pin).is_err());
    assert_eq!(fs::read(&state).unwrap(), before);
    let mut record: serde_json::Value = serde_json::from_slice(&fs::read(&state).unwrap()).unwrap();
    record["time"] = u64::MAX.into();
    fs::write(&state, record.to_string()).unwrap();
    assert_eq!(category(&kit("latest").err().unwrap()), Some("clock"));
    fs::write(&state, "{}").unwrap();
    assert!(kit("first").is_err());
    fs::remove_file(&state).unwrap();
    fs::write(layout.root.join("data.json"), "{}").unwrap();
    assert!(kit("first").is_err());
    assert!(!state.exists());
    fs::remove_file(layout.root.join("data.json")).unwrap();
    fs::write(layout.root.join("selection.json"), "{}").unwrap();
    assert!(kit("first").is_err());
}
