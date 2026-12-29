"""Build and verify local TUF repositories (ADR-0276, ADR-0277).

No network or private key files. The signing callback gets only a role and the
canonical TUF payload. Keep the bootstrap root and last successful Checkpoint
outside the repository, under independent custody. Rehearsal discards its keys.
"""
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

from local_files import ordinary as _ordinary, private_directory, read_file as _read
from local_files import reader, sync_directory, write_file as _write, writer

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from securesystemslib.signer import CryptoSigner, Key, Signature, SSlibKey
from tuf.api.exceptions import UnsignedMetadataError
from tuf.api.metadata import Metadata, MetaFile, Root, Snapshot, TargetFile, Targets, Timestamp
# The pinned python-tuf client's in-memory verifier. Using it directly keeps
# network, metadata cache writes and symlink requirements out of offline checks.
from tuf.ngclient._internal.trusted_metadata_set import TrustedMetadataSet
from tuf.ngclient.config import EnvelopeType


MIB = 1024 * 1024
TIMESTAMP_NAME = "timestamp.json"
TARGETS_NAME = "targets.json"
MAX_ROOTS = 33  # Embedded root, 32 rotations and one final 404 on the client.
LIMIT = {"root": 65536, "timestamp": 65536, "snapshot": 65536, "targets": MIB}
LIFETIME = {"root": 365, "targets": 90, "snapshot": 14, "timestamp": 2}
TARGET = re.compile(r"(?:aarch64|x86_64)-(?:apple-darwin|pc-windows-msvc|unknown-linux-(?:gnu|musl))")
VERSION = re.compile(r"0(?:\.(?:0|[1-9]\d{0,8})){2}", re.ASCII)
SHA256 = re.compile("[0-9a-f]{64}")
Sign = Callable[[str, bytes], Iterable[Signature]]


def _require(ok, message):
    if not ok:
        raise ValueError(message)


def _positive(value, limit):
    return type(value) is int and 1 <= value <= limit


def _digest(data):
    return hashlib.sha256(data).hexdigest()


def _unique(pairs):
    result = dict(pairs)
    _require(len(result) == len(pairs), "duplicate JSON field")
    return result


def _object(data):
    value = json.loads(data.decode("utf-8"), object_pairs_hook=_unique)
    _require(isinstance(value, dict), "expected JSON object")
    return value


def _copy_verified(source, dest, info):
    with reader(source, info.length) as (src, size), writer(dest) as out:
        _require(size == info.length, "file length mismatch")
        remaining = info.length
        while remaining:
            chunk = src.read(min(remaining, MIB))
            _require(chunk, "file truncated")
            out.write(chunk)
            remaining -= len(chunk)
        _require(not src.read(1), "file grew")
        info.verify_length_and_hashes(out)


def _archive_name(target, version):
    _require(isinstance(target, str) and TARGET.fullmatch(target), "invalid target")
    _require(isinstance(version, str) and VERSION.fullmatch(version), "invalid release version")
    extension = "zip" if target.endswith("-windows-msvc") else "tar.gz"
    return f"relavium-{version}-{target}.{extension}"


def _archive_info(target, item):
    fields = {"version", "archive", "bytes", "expanded", "sha256", "manifest", "data",
              "notes", "minLauncher"}
    _require(isinstance(item, dict) and item.keys() == fields, "invalid release")
    name = _archive_name(target, item["version"])
    notes = item["notes"]
    _require(item["archive"] == name and _positive(item["bytes"], 128 * MIB)
             and _positive(item["expanded"], 512 * MIB)
             and _positive(item["minLauncher"], 2**32 - 1)
             and isinstance(notes, str) and len(notes) <= 240 and notes.isprintable()
             and all(isinstance(item[k], str) and SHA256.fullmatch(item[k])
                     for k in ("sha256", "manifest", "data")), "invalid archive binding")
    return TargetFile(item["bytes"], {"sha256": item["sha256"]}, name)


@dataclass(frozen=True)
class Release:
    receipt: Path
    data: str | None = None
    notes: str = ""
    min_launcher: int = 1

    def read(self):
        record = _object(_read(self.receipt, MIB))
        build = record["build"]
        target = build["target"]
        if self.data is not None and "data" in record:
            _require(self.data == record["data"], "data contract mismatch")
        row = {key: record[key] for key in ("archive", "bytes", "expanded", "sha256", "manifest")}
        row.update(version=build["version"], data=record.get("data", self.data),
                   notes=self.notes, minLauncher=self.min_launcher)
        return target, row, _archive_info(target, row)


def _channel(target, releases):
    _require(isinstance(releases, list) and 1 <= len(releases) <= 1024, "invalid release count")
    versions = set()
    for item in releases:
        _archive_info(target, item)
        _require(item["version"] not in versions, "duplicate release")
        versions.add(item["version"])
    ordered = sorted(releases, key=lambda row: tuple(map(int, row["version"].split("."))))
    lines = {row["version"].rsplit(".", 1)[0]: row["version"] for row in ordered}
    return {"protocol": 1, "target": target, "stable": ordered[-1]["version"],
            "lines": lines, "releases": ordered}


def _profile(root):
    _require(root.consistent_snapshot is True and len(root.keys) == 6, "invalid root profile")
    assigned = set()
    for role, binding in root.roles.items():
        count, threshold = (3, 2) if role == "root" else (1, 1)
        _require(len(binding.keyids) == count and type(binding.threshold) is int
                 and binding.threshold == threshold, "invalid role threshold")
        for keyid in binding.keyids:
            _require(keyid in root.keys and keyid not in assigned, "overlapping role keys")
            assigned.add(keyid)
            key = root.keys[keyid]
            # Enforce the same key ID that tough derives from the public key.
            raw = Ed25519PublicKey.from_public_bytes(bytes.fromhex(key.keyval["public"]))
            _require(key == SSlibKey.from_crypto(raw), "expected canonical Ed25519 public key")


def _expires(role):
    return datetime.now(timezone.utc) + timedelta(days=LIFETIME[role])


def _root(public_keys: dict[str, list[Key]], version):
    root = Root(version=version, expires=_expires("root"))
    root.roles["root"].threshold = 2
    for role, keys in public_keys.items():
        for key in keys:
            root.add_key(key, role)
    _profile(root)
    return root


def _signed(payload, root, sign: Sign, previous=None):
    metadata = Metadata(payload)
    role, data = payload.type, metadata.signed_bytes
    authorities = [(root, sign)] if previous is None else [previous, (root, sign)]
    for authority, request in authorities:
        try:
            signatures = tuple(request(role, data))
        except Exception:
            # A protected signing service may include credential details in an error.
            raise RuntimeError(f"{role} signing failed") from None
        for sig in signatures:
            _require(sig.keyid in authority.roles[role].keyids and not sig.unrecognized_fields,
                     "unexpected signer")
            authority.keys[sig.keyid].verify_signature(sig, data)
            metadata.signatures[sig.keyid] = sig
        authority.verify_delegate(role, data, metadata.signatures)
    encoded = metadata.to_bytes()
    _require(len(encoded) <= LIMIT[role], "oversized metadata")
    return encoded


@dataclass(frozen=True)
class Checkpoint:
    root_sha256: str
    timestamp_sha256: str | None
    withdrawn: frozenset[str] = frozenset()


@dataclass
class _State:
    roles: dict[str, Root | Timestamp | Snapshot | Targets]
    metadata: dict[str, bytes]
    channels: dict[str, dict]
    reference_time: datetime

    def checkpoint(self, withdrawn=frozenset()):
        ts = self.metadata.get(TIMESTAMP_NAME)
        root = self.metadata[f"{self.roles['root'].version}.root.json"]
        return Checkpoint(_digest(root), _digest(ts) if ts else None, withdrawn)


def _trusted_roots(folder, trusted_root):
    _require(len(trusted_root) <= LIMIT["root"], "oversized trusted root")
    _object(trusted_root)
    trust = TrustedMetadataSet(trusted_root, EnvelopeType.METADATA)
    _require(trust.root.version == 1, "expected initial trust anchor")
    _profile(trust.root)
    roots = list(folder.glob("*.root.json"))
    _require(1 <= len(roots) <= MAX_ROOTS, "invalid root history")
    selected = {}
    for v in range(1, len(roots) + 1):
        name = f"{v}.root.json"
        data = selected[name] = _read(folder / name, LIMIT["root"], private=True)
        if v == 1:
            _require(data == trusted_root, "wrong initial root")
        else:
            _object(data)
            _profile(trust.update_root(data))
    return trust, selected


def _load_metadata(directory, trusted_root, *, initial=False, recovery=None):
    folder = directory / "metadata"
    for path in (directory, folder, directory / "targets"):
        private_directory(path)
    trust, selected = _trusted_roots(folder, trusted_root)
    if initial:
        _require(len(selected) == 1 and not os.path.lexists(folder / TIMESTAMP_NAME)
                 and not trust.root.is_expired(), "unexpected repository state")
        return _State({"root": trust.root}, selected, {}, trust.reference_time)

    def fetch(name, role):
        data = selected[name] = _read(folder / name, LIMIT[role], private=True)
        _object(data)
        return data

    def numbered(role, link):
        _require(_positive(link.length, LIMIT[role]) and link.hashes
                 and set(link.hashes) == {"sha256"}, "missing metadata hash or length")
        return fetch(f"{link.version}.{role}.json", role)

    timestamp_bytes = fetch(TIMESTAMP_NAME, "timestamp")
    if recovery is not None:
        # Independent custody pins both ends of the old signed set. This
        # read-only historical inspection cannot authorize any client or PUT.
        _require(_digest(selected[f"{trust.root.version}.root.json"]) == recovery.root_sha256
                 and _digest(timestamp_bytes) == recovery.timestamp_sha256,
                 "wrong protected checkpoint")

    def verify(role, data, update, link=None):
        if recovery is None:
            return update(data)
        # An archive can outlive its validity window. Authenticate it with
        # python-tuf without changing the client verification clock.
        if link is not None:
            link.verify_length_and_hashes(data)
        item = Metadata.from_bytes(data)
        _require(item.signed.type == role
                 and (link is None or item.signed.version == link.version),
                 "wrong archived metadata role or version")
        trust.root.verify_delegate(role, item.signed_bytes, item.signatures)
        return item.signed

    _require(_object(timestamp_bytes)["signed"]["meta"].keys() == {"snapshot.json"},
             "unexpected timestamp entry")
    timestamp = verify("timestamp", timestamp_bytes, trust.update_timestamp)
    link = timestamp.snapshot_meta
    snapshot = verify("snapshot", numbered("snapshot", link), trust.update_snapshot, link)
    _require(set(snapshot.meta) == {TARGETS_NAME}, "unexpected snapshot entry")
    link = snapshot.meta[TARGETS_NAME]
    targets = verify("targets", numbered("targets", link), trust.update_targets, link)
    _require(targets.delegations is None, "delegations are disabled")
    roles = {"root": trust.root, "timestamp": timestamp, "snapshot": snapshot, "targets": targets}
    return _State(roles, selected, {}, trust.reference_time)


def _historical_record(path, state, roots):
    match = re.fullmatch(r"([1-9]\d{0,15})\.(snapshot|targets)\.json", path.name, re.ASCII)
    _require(match and int(match[1]) < state.roles[match[2]].version,
             "unexpected file or immutable metadata conflict")
    role = match[2]
    data = _read(path, LIMIT[role], private=True)
    _object(data)
    record = Metadata.from_bytes(data)
    _require(record.signed.type == role and record.signed.version == int(match[1]),
             "unexpected historical metadata")
    for root in roots:
        try:
            root.verify_delegate(role, record.signed_bytes, record.signatures)
            return role, record
        except UnsignedMetadataError:
            continue
    raise ValueError("unverified historical metadata")


def _check_retained_files(directory, state):
    """Keep only active objects, authenticated history and pinned bootstrap helpers."""
    active = {item.get_prefixed_paths()[0] for item in state.roles["targets"].targets.values()}
    history = {}
    roots = [Metadata.from_bytes(data).signed for name, data in state.metadata.items()
             if name.endswith(".root.json")]
    for path in (directory / "metadata").iterdir():
        if path.name in state.metadata:
            continue
        role, record = _historical_record(path, state, roots)
        if role == "targets":
            for item in record.signed.targets.values():
                history[item.get_prefixed_paths()[0]] = item
    for path in (directory / "targets").iterdir():
        if path.name in active:
            continue
        if path.name in history:
            item = history[path.name]
            with reader(path, min(item.length, 128 * MIB), private=True) as (stream, _):
                item.verify_length_and_hashes(stream)
            continue
        # Frozen inventories and full restores retain the separately
        # qualified bootstrap. It is never part of the TUF upload selection.
        match = re.fullmatch(rf"([0-9a-f]{{64}})\.relavium-installer-1-({TARGET.pattern})(\.exe)?",
                             path.name)
        _require(match and bool(match[3]) == match[2].endswith("windows-msvc"),
                 "unexpected target file")
        with reader(path, 128 * MIB, private=True) as (stream, _):
            _require(hashlib.file_digest(stream, "sha256").hexdigest() == match[1],
                     "changed bootstrap helper")


def _inspect(directory, trusted_root, *, recovery=None):
    state = _load_metadata(directory, trusted_root, recovery=recovery)
    targets = state.roles["targets"].targets
    expected = {}
    for name, info in targets.items():
        if not name.startswith("channel-"):
            continue
        target = name.removeprefix("channel-").removesuffix(".json")
        _require(TARGET.fullmatch(target) and name == f"channel-{target}.json"
                 and set(info.hashes) == {"sha256"} and SHA256.fullmatch(info.hashes["sha256"]),
                 "invalid channel target")
        data = _read(directory / "targets" / info.get_prefixed_paths()[0], MIB, private=True)
        info.verify_length_and_hashes(data)
        channel = _object(data)
        _require(type(channel["protocol"]) is int
                 and channel == _channel(target, channel["releases"]), "invalid recommendations")
        expected[name] = TargetFile.from_data(name, data)
        for item in channel["releases"]:
            archive = _archive_info(target, item)
            expected[archive.path] = archive
        state.channels[target] = channel
    _require(expected == targets, "signed target set does not match channels")
    for name, info in expected.items():
        if not name.startswith("channel-"):
            path = directory / "targets" / info.get_prefixed_paths()[0]
            _require(_ordinary(path) == info.length, "archive size mismatch")
            with reader(path, info.length, private=True) as (archive, _):
                info.verify_length_and_hashes(archive)
    _check_retained_files(directory, state)
    return state


def verify_repository(directory: Path, trusted_root: bytes) -> dict[str, dict]:
    """Verify the current active set and all its bytes against a separate root."""
    return _inspect(directory, trusted_root).channels


def verify_freshness(directory: Path, trusted_root: bytes, expected: Checkpoint):
    """Check the original authorization again immediately before a remote effect."""
    state = _load_metadata(directory, trusted_root)
    _require(state.checkpoint(expected.withdrawn) == expected, "metadata changed since review")


def verified_files(directory: Path, trusted_root: bytes) -> tuple[list[str], dict[str, int]]:
    """Inventory only the active immutable files, full root chain and timestamp."""
    state = _inspect(directory, trusted_root)
    paths = ["metadata/" + name for name in state.metadata]
    paths.extend("targets/" + info.get_prefixed_paths()[0]
                 for info in state.roles["targets"].targets.values())
    return sorted(paths), {role: state.roles[role].version for role in LIMIT}


def _next_metadata(old, first, targets, root, sign):
    """Each parent signs the exact serialized child, including all signatures."""
    created = {}
    initialized = TIMESTAMP_NAME in old.metadata

    def next_version(role):
        return old.roles[role].version + 1 if initialized else 1

    def child(role, payload):
        if payload is not None:
            version = payload.version
            data = created[f"{version}.{role}.json"] = _signed(payload, root, sign)
        else:
            version = old.roles[role].version
            data = old.metadata[f"{version}.{role}.json"]
        return MetaFile.from_data(version, data, ["sha256"])

    if first == "targets":
        info = Targets(next_version("targets"), expires=_expires("targets"), targets=targets)
        link = child("targets", info)
    if first in ("targets", "snapshot"):
        if first == "snapshot":
            link = child("targets", None)
        snapshot = Snapshot(next_version("snapshot"), expires=_expires("snapshot"),
                            meta={TARGETS_NAME: link})
        link = child("snapshot", snapshot)
    else:
        link = child("snapshot", None)
    timestamp = Timestamp(next_version("timestamp"), expires=_expires("timestamp"), snapshot_meta=link)
    created[TIMESTAMP_NAME] = _signed(timestamp, root, sign)
    return created


def _make_targets(staging, channels):
    targets = {}
    for target, items in channels.items():
        channel = _channel(target, items)
        name = f"channel-{target}.json"
        data = (json.dumps(channel, sort_keys=True, separators=(",", ":")) + "\n").encode()
        _require(len(data) <= MIB, "oversized channel")
        info = targets[name] = TargetFile.from_data(name, data)
        _write(staging / info.get_prefixed_paths()[0], data)
        for item in items:
            archive = _archive_info(target, item)
            targets[archive.path] = archive
    return targets


@dataclass
class Repository:
    directory: Path
    trusted_root: bytes
    checkpoint: Checkpoint
    sign: Sign

    @property
    def root_path(self):
        return self.directory / "metadata/1.root.json"

    @classmethod
    def create(cls, directory: Path, public_keys: dict[str, list[Key]], sign: Sign):
        """Start an isolated signing workspace. Resume with the ordinary constructor."""
        root = _root(public_keys, 1)
        data = _signed(root, root, sign)
        directory.mkdir(mode=0o700, exist_ok=True)
        private_directory(directory)
        _require(not any(directory.iterdir()), "choose an empty signing workspace")
        (directory / "metadata").mkdir(mode=0o700)
        (directory / "targets").mkdir(mode=0o700)
        _write(directory / "metadata/1.root.json", data)
        return cls(directory, data, Checkpoint(_digest(data), None), sign)

    def publish(self, releases: Iterable[Release]):
        batch = tuple(releases)
        _require(batch, "expected release receipts")
        return self._advance("targets", batch=batch)

    def withdraw(self, target: str, version: str):
        return self._advance("targets", withdraw=_archive_name(target, version))

    def renew(self, role="timestamp"):
        """Refresh only this role and its parents, preserving the complete target set."""
        _require(role in ("timestamp", "snapshot", "targets"), "unknown role")
        return self._advance(role)

    def rotate(self, public_keys: dict[str, list[Key]], sign: Sign):
        """Authorize a successor under both quorums. Reissue all dependent roles."""
        return self._advance("targets", successor=(public_keys, sign))

    def reissue(self, role="timestamp", *, successor=None):
        """Recover exactly the separately pinned set. Only freshly valid output commits.

        Select the oldest expired role. An expired root requires a successor
        signed under both quorums, and all dependent roles must be reissued.
        """
        _require(role in ("timestamp", "snapshot", "targets")
                 and self.checkpoint.timestamp_sha256, "missing recovery checkpoint")
        return self._advance("targets" if successor else role, successor=successor,
                             recovery=self.checkpoint)

    def _current(self, recovery=None):
        if self.checkpoint.timestamp_sha256 is None:
            state = _load_metadata(self.directory, self.trusted_root, initial=True)
            _require({p.name for p in (self.directory / "metadata").iterdir()} == set(state.metadata)
                     and not any((self.directory / "targets").iterdir()), "unexpected initial repository")
        else:
            state = _inspect(self.directory, self.trusted_root, recovery=recovery)
        _require(state.checkpoint(self.checkpoint.withdrawn) == self.checkpoint,
                 "workspace changed since last protected checkpoint")
        return state

    def _advance(self, first, *, batch=(), withdraw=None, successor=None, recovery=None):
        # Local publishers serialize here. If a writer dies, reconcile its claim
        # and numbered objects before retrying. Storage uses a separate CAS.
        claim = self.directory / ".publishing"
        private_directory(self.directory)
        _write(claim, b"reconcile interrupted local preparation before retry\n")
        try:
            old = self._current(recovery)
            if recovery is not None:
                _require(not batch and not withdraw, "recovery cannot change targets")
                roles = ("root", "targets", "snapshot", "timestamp")
                retained = () if successor else roles[:roles.index(first)]
                _require(all(not old.roles[role].is_expired(old.reference_time) for role in retained),
                         "reissue all expired roles")
            _require(batch or self.checkpoint.timestamp_sha256, "nothing published")
            with tempfile.TemporaryDirectory(dir=self.directory) as scratch:
                staging = Path(scratch)
                (staging / "targets").mkdir(mode=0o700)
                (staging / "metadata").mkdir(mode=0o700)
                targets = self._prepare(old, staging / "targets", batch, withdraw)
                root, sign = old.roles["root"], self.sign
                metadata = {}
                if successor:
                    keys, sign = successor
                    _require(root.version < MAX_ROOTS, "root rotation limit")
                    root = _root(keys, root.version + 1)
                    metadata[f"{root.version}.root.json"] = _signed(
                        root, root, sign, previous=(old.roles["root"], self.sign))
                metadata.update(_next_metadata(old, first, targets, root, sign))
                # Validate every signature, link and expiration before changing the view.
                for name, data in (old.metadata | metadata).items():
                    _write(staging / "metadata" / name, data)
                confirmed = _load_metadata(staging, self.trusted_root)
                _require(confirmed.roles["targets"].targets == targets, "changed target set")
                self._commit(staging, old, metadata, targets, recovery)
                withdrawn = self.checkpoint.withdrawn
                if withdraw:
                    withdrawn = withdrawn | {withdraw}
                self.checkpoint = confirmed.checkpoint(withdrawn)
                self.sign = sign
                return self.checkpoint
        finally:
            claim.unlink()

    def _prepare(self, old, staging, batch, withdraw):
        if not batch and not withdraw:
            return old.roles["targets"].targets
        channels = {target: channel["releases"] for target, channel in old.channels.items()}
        if withdraw:
            for target, items in list(channels.items()):
                kept = [item for item in items if item["archive"] != withdraw]
                if len(kept) < len(items):
                    if kept:
                        channels[target] = kept
                    else:
                        del channels[target]
                    break
            else:
                raise ValueError("unknown withdrawal")
        for release in batch:
            target, item, archive = release.read()
            _require(archive.path not in self.checkpoint.withdrawn, "withdrawn version")
            entries = channels.setdefault(target, [])
            _require(all(row["version"] != item["version"] for row in entries), "duplicate version")
            _copy_verified(release.receipt.parent / archive.path,
                           staging / archive.get_prefixed_paths()[0], archive)
            entries.append(item)
        return _make_targets(staging, channels)

    def _commit(self, staging, old, metadata, targets, recovery):
        folder = self.directory / "metadata"
        for info in targets.values():
            name = info.get_prefixed_paths()[0]
            dest = self.directory / "targets" / name
            if os.path.lexists(dest):
                _require(_ordinary(dest) == info.length, "target collision")
                with reader(dest, info.length, private=True) as (existing, _):
                    info.verify_length_and_hashes(existing)
            else:
                (staging / "targets" / name).rename(dest)
        sync_directory(self.directory / "targets")
        for name in metadata:
            if name != TIMESTAMP_NAME:
                _require(not os.path.lexists(folder / name), "immutable metadata conflict")
        # An external signature can take time. Check the original view again
        # before advancing any trust metadata in the local workspace.
        current = _load_metadata(self.directory, self.trusted_root,
                                 initial=TIMESTAMP_NAME not in old.metadata, recovery=recovery)
        _require(current.metadata == old.metadata, "metadata changed while signing")
        for name, data in metadata.items():
            if name != TIMESTAMP_NAME:
                _write(folder / name, data)
        # Only the mutable timestamp is replaced. Never regenerate a numbered object.
        (staging / "metadata" / TIMESTAMP_NAME).replace(folder / TIMESTAMP_NAME)
        sync_directory(folder)


def _disposable():
    keys = {role: [CryptoSigner.generate_ed25519() for _ in range(3 if role == "root" else 1)]
            for role in LIMIT}
    public = {role: [key.public_key for key in group] for role, group in keys.items()}

    def sign(role, data):
        return [signer.sign(data) for signer in keys[role][:2]]

    return public, sign


_UNSET = object()


class Rehearsal(Repository):
    """Disposable only. Supply root_path to a local-fixtures build before sealing."""

    def __init__(self, directory: Path):
        repo = Repository.create(directory, *_disposable())
        super().__init__(directory, repo.trusted_root, repo.checkpoint, repo.sign)

    def rotate(self, public_keys=_UNSET, sign=_UNSET):
        if public_keys is not _UNSET or sign is not _UNSET:
            raise TypeError("rehearsal rotation uses disposable keys only")
        return super().rotate(*_disposable())


def export_kit(directory: Path, trusted_root: bytes, destination: Path, *,
               helper: Path, target: str, sha256: str, length: int):
    """Copy the active repository and one independently pinned bootstrap helper."""
    state = _inspect(directory, trusted_root)
    _require(target in state.channels and SHA256.fullmatch(sha256)
             and _positive(length, 128 * MIB), "invalid helper pin")
    _require(not os.path.lexists(destination), "choose a new kit destination")
    name = "maintain.exe" if target.endswith("-windows-msvc") else "maintain"
    with tempfile.TemporaryDirectory(dir=destination.parent) as scratch:
        kit = Path(scratch) / "kit"
        kit.mkdir(mode=0o700)
        (kit / "metadata").mkdir(mode=0o700)
        (kit / "targets").mkdir(mode=0o700)
        _copy_verified(helper, kit / name, TargetFile(length, {"sha256": sha256}, name))
        (kit / name).chmod(0o700)
        for filename, data in state.metadata.items():
            _write(kit / "metadata" / filename, data)
        for info in state.roles["targets"].targets.values():
            filename = info.get_prefixed_paths()[0]
            _copy_verified(directory / "targets" / filename, kit / "targets" / filename, info)
        verify_repository(kit, trusted_root)
        kit.rename(destination)
