//! A disposable test repository signed in memory. Exercise the real loader
//! on every platform, including hosts without the operator Python environment.
use super::*;
use rustls::crypto::aws_lc_rs;
use rustls::pki_types::PrivatePkcs8KeyDer;
use rustls::sign::Signer;
use serde_json::{Value, json};
use tough::schema::{Role, Root, Snapshot, Targets, Timestamp, key::Key};

struct SigningKey {
    id: String,
    key: Key,
    signer: Box<dyn Signer>,
}

impl SigningKey {
    fn new() -> Self {
        // RFC 8410 PKCS#8 envelope for a fresh test seed. The locked rustls
        // provider supplies the CSPRNG, Ed25519 keys and all signatures.
        let mut bytes = hex::decode("302e020100300506032b657004220420").unwrap();
        let offset = bytes.len();
        bytes.resize(offset + 32, 0);
        aws_lc_rs::default_provider()
            .secure_random
            .fill(&mut bytes[offset..])
            .unwrap();
        let pair = aws_lc_rs::sign::any_eddsa_type(&PrivatePkcs8KeyDer::from(bytes)).unwrap();
        let spki = pair.public_key().unwrap();
        let public = spki.as_ref().last_chunk::<32>().unwrap();
        let key: Key = serde_json::from_value(json!({
            "keytype":"ed25519","scheme":"ed25519","keyval":{"public":hex::encode(public)}
        }))
        .unwrap();
        let id = hex::encode(key.key_id().unwrap());
        let signer = pair
            .choose_scheme(&[rustls::SignatureScheme::ED25519])
            .unwrap();
        Self { id, key, signer }
    }
}

fn signed<'a, R: Role + serde::de::DeserializeOwned>(
    mut role: Value,
    keys: impl IntoIterator<Item = &'a SigningKey>,
) -> Vec<u8> {
    role["spec_version"] = json!("1.0.31");
    if role.get("version").is_none() {
        role["version"] = json!(1);
    }
    role["expires"] = json!("2099-01-01T00:00:00Z");
    let role: R = serde_json::from_value(role).unwrap();
    let data = role.canonical_form().unwrap();
    let signatures = keys
        .into_iter()
        .map(|k| {
            json!({
                "keyid":k.id, "sig":hex::encode(k.signer.sign(&data).unwrap())
            })
        })
        .collect::<Vec<_>>();
    serde_json::to_vec(&json!({"signed":role,"signatures":signatures})).unwrap()
}

fn link(data: &[u8]) -> Value {
    json!({"length":data.len(), "hashes":{"sha256":hex::encode(Sha256::digest(data))}})
}

fn root_role(version: u32, roots: &[SigningKey], keys: &[SigningKey]) -> Value {
    let mut public = json!({});
    for k in roots.iter().chain(&keys[3..]) {
        public[&k.id] = json!(k.key);
    }
    json!({
        "_type":"root", "version":version, "consistent_snapshot":true, "keys":public,
        "roles":{
            "root":{"threshold":2, "keyids":[roots[0].id, roots[1].id, roots[2].id]},
            "timestamp":{"threshold":1, "keyids":[keys[3].id]},
            "snapshot":{"threshold":1, "keyids":[keys[4].id]},
            "targets":{"threshold":1, "keyids":[keys[5].id]}
        }
    })
}

pub(super) fn kit(dir: &Path, rotate: bool) -> (Vec<u8>, String) {
    let keys: Vec<_> = (0..6).map(|_| SigningKey::new()).collect();
    let root = signed::<Root>(root_role(1, &keys[..3], &keys), &keys[..2]);
    let metadata = dir.join("metadata");
    let targets = dir.join("targets");
    fs::create_dir(&metadata).unwrap();
    fs::create_dir(&targets).unwrap();
    fs::write(metadata.join("1.root.json"), &root).unwrap();
    if rotate {
        let new: Vec<_> = (0..3).map(|_| SigningKey::new()).collect();
        let rotated = signed::<Root>(root_role(2, &new, &keys), keys[..2].iter().chain(&new[..2]));
        fs::write(metadata.join("2.root.json"), rotated).unwrap();
    }
    let channel = format!("channel-{TARGET}.json");
    let ext = if cfg!(windows) { "zip" } else { "tar.gz" };
    let archive = format!("relavium-0.2.0-{TARGET}.{ext}");
    let body = json!({
        "protocol":1, "target":TARGET, "stable":"0.2.0","lines":{"0.2":"0.2.0"},
        "releases":[{"version":"0.2.0","archive":archive,"bytes":7,"expanded":8,
            "sha256":hex::encode(Sha256::digest(b"archive")), "manifest":"a".repeat(64),
            "data":"b".repeat(64), "notes":"Fixture", "minLauncher":1}]
    })
    .to_string();
    let mut entries = json!({});
    for (name, bytes) in [(&channel, body.as_bytes()), (&archive, b"archive")] {
        entries[name] = link(bytes);
        let digest = hex::encode(Sha256::digest(bytes));
        fs::write(targets.join(format!("{digest}.{name}")), bytes).unwrap();
    }
    let targets = signed::<Targets>(json!({"_type":"targets", "targets":entries}), &keys[5..]);
    let mut child = link(&targets);
    child["version"] = json!(1);
    let snapshot = signed::<Snapshot>(
        json!({"_type":"snapshot", "meta":{"targets.json":child}}),
        &keys[4..5],
    );
    let mut child = link(&snapshot);
    child["version"] = json!(1);
    let timestamp = signed::<Timestamp>(
        json!({"_type":"timestamp", "meta":{"snapshot.json":child}}),
        &keys[3..4],
    );
    fs::write(metadata.join("1.targets.json"), targets).unwrap();
    fs::write(metadata.join("1.snapshot.json"), snapshot).unwrap();
    fs::write(metadata.join("timestamp.json"), timestamp).unwrap();
    (root, archive)
}

#[test]
fn rotation_requires_the_old_and_new_quorums_and_replays_the_accepted_root() -> io::Result<()> {
    let dir = tempfile::tempdir()?;
    let (pin, _) = kit(dir.path(), true);
    let state = tempfile::tempdir()?;
    let layout = layout(state.path());
    let load_kit = || load(&layout, Source::Offline(dir.path().into()), &pin);
    let path = dir.path().join("metadata/2.root.json");
    let good = fs::read(&path)?;
    for missing in [0, 2] {
        let mut bad: Value = serde_json::from_slice(&good)?;
        bad["signatures"].as_array_mut().unwrap().remove(missing);
        fs::write(&path, bad.to_string())?;
        assert!(load_kit().is_err());
    }
    fs::write(&path, good)?;
    let channel = load_kit()?.channel().to_owned();
    fs::remove_file(path)?;
    assert!(load_kit().is_err());
    assert_eq!(load(&layout, Source::Cached, &pin)?.channel(), channel);
    Ok(())
}

#[test]
fn offline_chain_and_authenticated_download_use_the_accepted_checkpoint() -> io::Result<()> {
    let dir = tempfile::tempdir()?;
    let (pin, archive) = kit(dir.path(), false);
    let state = tempfile::tempdir()?;
    let layout = layout(state.path());
    let load_kit = || load(&layout, Source::Offline(dir.path().into()), &pin);
    let repo = load_kit()?;
    let channel = repo.channel().to_owned();
    assert_eq!(crate::channel::Channel::verified(&repo)?.stable, "0.2.0");
    let digest = hex::encode(Sha256::digest(b"archive"));
    let output = state.path().join("verified");
    assert!(repo.authorize_target(&archive, &digest, 8).is_err());
    assert!(
        repo.download(&archive, &"0".repeat(64), 7, &output)
            .is_err()
    );
    assert!(!output.exists());
    repo.download(&archive, &digest, 7, &output)?;
    assert_eq!(fs::read(&output)?, b"archive");
    fs::remove_file(&output)?;
    fs::write(
        dir.path().join(format!("targets/{digest}.{archive}")),
        b"changed",
    )?;
    assert!(repo.download(&archive, &digest, 7, &output).is_err());
    assert!(!output.exists());
    drop(repo);
    assert_eq!(load(&layout, Source::Cached, &pin)?.channel(), channel);

    let timestamp = dir.path().join("metadata/timestamp.json");
    let mut invalid: Value = serde_json::from_slice(&fs::read(&timestamp)?)?;
    invalid["signed"]["version"] = json!(2);
    let checkpoint = state.path().join("trust.json");
    let before = fs::read(&checkpoint)?;
    fs::write(timestamp, invalid.to_string())?;
    assert!(load_kit().is_err());
    assert_eq!(fs::read(&checkpoint)?, before);
    assert_eq!(load(&layout, Source::Cached, &pin)?.channel(), channel);
    Ok(())
}

#[test]
fn root_profile_and_parent_checkpoint_refuse_unverified_or_ambiguous_roles() -> io::Result<()> {
    use super::store::Metadata;
    let dir = tempfile::tempdir()?;
    let (pin, _) = kit(dir.path(), false);
    let state = tempfile::tempdir()?;
    let scratch = tempfile::tempdir()?;
    let open = |pin: &[u8]| Store::open(state.path(), scratch.path(), pin);
    for (ptr, value) in [
        ("/signed/consistent_snapshot", json!(false)),
        ("/signed/version", json!(2)),
        ("/signed/roles/root/threshold", json!(1)),
        ("/signed/roles/root/keyids", json!([])),
    ] {
        let mut edited: Value = serde_json::from_slice(&pin)?;
        *edited.pointer_mut(ptr).unwrap() = value;
        assert!(open(&serde_json::to_vec(&edited)?).is_err());
    }
    let mut store = open(&pin)?;
    let checkpoint = state.path().join("trust.json");
    let before = fs::read(&checkpoint)?;
    let timestamp = fs::read(dir.path().join("metadata/timestamp.json"))?;
    let mut invalid: Value = serde_json::from_slice(&timestamp)?;
    invalid["signed"]["meta"]["other.json"] = invalid["signed"]["meta"]["snapshot.json"].clone();
    assert!(
        store
            .stage(Metadata::Timestamp, invalid.to_string().as_bytes())
            .is_err()
    );
    store.stage(Metadata::Timestamp, &timestamp)?;
    assert!(store.commit_pending().is_err());
    assert_eq!(fs::read(checkpoint)?, before);
    Ok(())
}
