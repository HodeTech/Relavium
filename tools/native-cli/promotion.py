"""Serialize promotions. Only the rehearsal simulator can write to its npm registry.

The journal is private, shared by releases, withdrawals, rotations and renewals.
An unresolved write is a barrier even after process death. A new attempt must
obtain fresh review of a new inventory before it can be admitted.
"""
import sqlite3
from contextlib import closing, contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Protocol

from build import digest, require
from bundle import encode
from inventory import Attempt, checkpoint, history, pin, pinned, read, reviewed, sha, write
from inventory import NPM_ARCHIVE, PRODUCTION, REHEARSAL, same_release, verify_production
from local_files import ordinary, private_directory, write_file
from r2 import TIMESTAMP, Conflict, Origin, ProductionR2, Uncertain
from trust_status import production_root
from repository import verify_freshness, verify_repository


R2_MISMATCH = "R2 disagrees with approved bytes"


@dataclass(frozen=True)
class Approval:
    inventory_sha256: str
    native_evidence_sha256: str
    npm_evidence_sha256: str


@dataclass(frozen=True)
class Published:
    version: str
    source: str
    archive: bytes
    provenance_sha256: str


class Registry(Protocol):
    """Isolated simulator. The existing protected npm publisher retains authority."""

    def read(self, version: str) -> Published | None: ...

    def publish(self, attempt: Attempt, package: bytes) -> None: ...


def _registry_call(operation, *args):
    try:
        return operation(*args)
    except Exception:
        raise Uncertain("npm registry confirmation unavailable") from None


def _database(directory, name):
    path = directory / name
    try:
        write_file(path, b"")
    except FileExistsError:
        ordinary(path, private=True)
    # Disallow SQLite's create-on-open fallback and reject linked sidecars.
    for suffix in ("-journal", "-wal", "-shm"):
        sidecar = directory / (name + suffix)
        try:
            ordinary(sidecar, private=True)
        except FileNotFoundError:
            continue
    return path.absolute().as_uri() + "?mode=rw"


@contextmanager
def _serialized(directory):
    # A separate database holds the process lock: the intent log must commit
    # *before* each external effect, even while this lock is held.
    private_directory(directory)
    with closing(sqlite3.connect(_database(directory, "writer"), uri=True, timeout=0)) as lock:
        lock.execute("BEGIN EXCLUSIVE")
        uri = _database(directory, "events.sqlite")
        with closing(sqlite3.connect(uri, uri=True, isolation_level=None)) as db:
            db.execute("PRAGMA synchronous=FULL")
            db.execute("""CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY, inventory TEXT NOT NULL, action TEXT NOT NULL,
                object TEXT NOT NULL, sha256 TEXT NOT NULL)""")
            yield db


def _admitted(db, identity):
    return db.execute(
        "SELECT sha256 FROM events WHERE inventory=? AND action='admitted' AND object='approval' "
        "ORDER BY id LIMIT 1", (identity,)).fetchone()


def _staged(db, identity, npm_sha256):
    return db.execute(
        "SELECT 1 FROM events WHERE inventory=? AND action='staged' AND object='targets' AND sha256=?",
        (identity, npm_sha256)).fetchone() is not None


def _review(db, vault, trusted_root, attempt, approval, purpose):
    identity = sha(approval.inventory_sha256)
    sha(approval.native_evidence_sha256)
    sha(approval.npm_evidence_sha256)
    record = history(vault, trusted_root, identity, purpose=purpose, audit=purpose == REHEARSAL)
    require(record["plan"] == attempt.checked() and digest(trusted_root) == record["root"],
            "review does not authorize this attempt")
    if attempt.previous:
        require(_admitted(db, attempt.previous) == (record["previousApprovalSha256"],),
                "predecessor approval differs from journal")
    return record


def _admit(db, vault, trusted_root, attempt, approval, purpose):
    record = _review(db, vault, trusted_root, attempt, approval, purpose)
    identity = approval.inventory_sha256
    require(verify_repository(vault / identity, trusted_root) == record["channels"],
            "changed signed recommendations")
    last = db.execute("SELECT inventory, action, object FROM events ORDER BY id DESC LIMIT 1").fetchone()
    if last and last[0] != identity:
        require(last[1] in {"complete", "reconciled", "partial", "unpublished"}
                and last[0] == attempt.previous,
                "prior promotion requires reconciliation")
    continuation = _continuation(db, vault, record)
    evidence = encode(asdict(approval))
    path = vault / identity / "approval.json"
    if last and last[0] == identity:
        require(last[1] not in {"partial", "unpublished"}, "fresh approval required after disposition")
        require(_admitted(db, identity) == (digest(evidence),), "approval changed since admission")
    elif not path.exists():
        write(path, evidence)
    require(read(path) == evidence, "approval changed")
    return record, last, continuation


def _metadata_order(key):
    number, role, _ = key.removeprefix("metadata/").split(".")
    return ("root", "targets", "snapshot").index(role), int(number)


def _observed(db, identity):
    # Absence cannot settle an intent or erase a previous positive observation.
    return {key for key, in db.execute(
        "SELECT DISTINCT object FROM events WHERE inventory=? AND object!='approval'", (identity,))}


def _tip_pin(current):
    # Bind the conditional write to the generation seen during reconciliation.
    return digest(encode([current.etag, pin(current.data)] if current else []))


@dataclass(frozen=True)
class _Continuation:
    before: dict | None
    tip_pin: str | None
    required: set[str]
    objects: dict
    package: dict | None
    withdrawal: bool

    def withdrawal_channel(self, key):
        return self.withdrawal and ".channel-" in key

    def check_baseline(self, current):
        require((pin(current.data) if current else None) == self.before
                and (self.tip_pin is None or _tip_pin(current) == self.tip_pin),
                "unexpected timestamp baseline")


def _partial_package(db, previous, prior, objects, package):
    # Maintenance inventories omit the installer and npm package. Their
    # original approval still governs both when native isn't visible yet.
    if not prior["npm"]:
        return package
    if prior["purpose"] == PRODUCTION and not _staged(db, previous, prior["plan"]["npm_sha256"]):
        raise Uncertain("partial release lacks staging evidence")
    for proof in prior["proofs"].values():
        helper = proof["helper"]
        objects[helper] = prior["objects"][helper]
    return prior["npm"]


def _continuation(db, vault, record):
    """Follow unfinished reissues back to the actual remote predecessor."""
    before = tip_pin = None
    required = set()
    objects = dict(record["objects"])
    package = record["npm"]
    plan = record["plan"]
    withdrawal = plan["action"] == "withdraw"
    while previous := plan["previous"]:
        prior = reviewed(vault, previous, purpose=record["purpose"])
        last = db.execute(
            "SELECT action, sha256 FROM events WHERE inventory=? ORDER BY id DESC LIMIT 1",
            (previous,)).fetchone()
        require(last, "missing predecessor in journal")
        state, checksum = last
        if state == "unpublished":
            require(plan["action"] == "release" and same_release(plan, prior),
                    "new release approval required")
        elif state == "partial":
            require(plan["action"] in {"renew", "rotate"}, "reissue the partial promotion first")
            package = _partial_package(db, previous, prior, objects, package)
            withdrawal |= prior["plan"]["action"] == "withdraw"
        else:
            require(state in {"complete", "reconciled"}, "prior promotion requires reconciliation")
            require(plan["action"] != "release" or prior["plan"]["tag"] != plan["tag"],
                    "release already published")
            before = prior["objects"][TIMESTAMP]
            break
        require(prior["channels"] == record["channels"], "partial release changed")
        require(tip_pin is None or tip_pin == checksum, "changed timestamp baseline")
        tip_pin = checksum
        required.update(_observed(db, previous))
        plan = prior["plan"]
    return _Continuation(before, tip_pin, required, objects, package, withdrawal)


def _registry_proof(observed, attempt, package):
    require(observed.version == attempt.tag[1:] and observed.source == attempt.source
            and pin(observed.archive) == package, "npm publication differs")
    return sha(observed.provenance_sha256)


@dataclass(frozen=True)
class _Events:
    db: sqlite3.Connection
    identity: str

    def log(self, action, key, checksum):
        self.db.execute("INSERT INTO events(inventory, action, object, sha256) VALUES (?,?,?,?)",
                        (self.identity, action, key, checksum))

    def exposed(self):
        return self.db.execute("SELECT 1 FROM events WHERE inventory=? AND action='exposed'",
                               (self.identity,)).fetchone() is not None

    def staged(self, attempt):
        return _staged(self.db, self.identity, attempt.npm_sha256)


def reconcile(vault: Path, journal: Path, trusted_root: bytes, attempt: Attempt,
              approval: Approval, origin: Origin, registry: Registry):
    """Reconcile a committed or interrupted promotion by observation, even after expiry.

    This establishes what committed. It grants no right to serve or write an
    expired release. Only a fresh successor can subsequently be promoted.
    """
    _reconcile(vault, journal, trusted_root, attempt, approval, origin, registry, REHEARSAL)


def _reconcile_timestamp(current, intent, expected, continuation, last):
    if intent:
        require(intent == (expected["sha256"],), "wrong timestamp intent")
        if current is None:
            raise Uncertain("timestamp publication unresolved")
        require(pin(current.data) == expected, R2_MISMATCH)
        return "reconciled", expected["sha256"]
    continuation.check_baseline(current)
    checksum = _tip_pin(current)
    if last[1] in {"partial", "unpublished"}:
        require(last[2] == checksum, "changed timestamp baseline")
    return "partial", checksum


def _reconcile_objects(origin, continuation, intent, required):
    missing_target = False
    for key, info in continuation.objects.items():
        if key == TIMESTAMP:
            continue
        remote = origin.read(key)
        if remote is None:
            if intent or key in required:
                raise Uncertain("R2 publication unresolved")
            missing_target |= key.startswith("targets/") and not continuation.withdrawal_channel(key)
            continue  # No write or positive observation for this object.
        require(pin(remote.data) == info, R2_MISMATCH)
        for cold in (True, False):
            require(pin(origin.public(key, cold=cold)) == info, "public bytes differ")
    return missing_target


def _reconcile_package(events, registry, attempt, record, package, intent, required):
    production = record["purpose"] == PRODUCTION
    observed = _registry_call(registry.read, attempt.tag[1:])
    if observed is None:
        if intent or "npm" in required or attempt.action != "release":
            raise Uncertain("npm publication unresolved")
        if production and events.staged(attempt):
            confirm = getattr(registry, "confirm_not_dispatched", None)
            if not callable(confirm) or _registry_call(confirm, attempt) is not True:
                raise Uncertain("npm dispatch requires independent reconciliation")
        return False

    # A failed publish may have left only an intent. Preserve any newly
    # observed exposure even if the provenance check fails.
    if not events.exposed():
        events.log("exposed", "npm", digest(observed.archive))
    _registry_proof(observed, attempt, package)
    if production and record["npm"] and not events.staged(attempt):
        raise Uncertain("npm exposed without completed staging")
    return True


def _reconcile(vault, journal, trusted_root, attempt, approval, origin, registry, purpose):
    with _serialized(journal) as db:
        record = _review(db, vault, trusted_root, attempt, approval, purpose)
        identity = approval.inventory_sha256
        evidence = encode(asdict(approval))
        expected = record["objects"][TIMESTAMP]
        require(read(vault / identity / "approval.json") == evidence, "approval changed")
        last = db.execute(
            "SELECT inventory, action, sha256 FROM events ORDER BY id DESC LIMIT 1").fetchone()
        require(last and last[0] == identity and _admitted(db, identity) == (digest(evidence),),
                "not the current journal attempt")
        continuation = _continuation(db, vault, record)
        if purpose == PRODUCTION:
            origin = origin(continuation)
        required = _observed(db, identity) | continuation.required
        intent = db.execute(
            "SELECT sha256 FROM events WHERE inventory=? AND action='intent' AND object=?",
            (identity, TIMESTAMP)).fetchone()
        current = origin.read(TIMESTAMP)
        events = _Events(db, identity)
        disposition, checksum = _reconcile_timestamp(current, intent, expected, continuation, last)
        missing_target = _reconcile_objects(origin, continuation, intent, required)
        if current:
            for cold in (True, False):
                require(origin.public(TIMESTAMP, cold=cold) == current.data, "public bytes differ")
        if continuation.package and not _reconcile_package(
                events, registry, attempt, record, continuation.package, intent, required):
            disposition = "unpublished"
        if missing_target and disposition != "unpublished":
            raise Uncertain("R2 publication unresolved")
        require(origin.read(TIMESTAMP) == current, "timestamp changed during reconciliation")
        events.log(disposition, TIMESTAMP, checksum)


def promote(vault: Path, journal: Path, trusted_root: bytes, attempt: Attempt,
            approval: Approval, origin: Origin, registry: Registry):
    """Verify, promote and reconcile one approved set. All retries re-read both origins."""
    _promote(vault, journal, trusted_root, attempt, approval, origin, registry, "rehearse")


def operate(vault, journal, attempt, approval, *, phase, account_id, issue, registry):
    """Custodian only. A protected approval and a read-only provenance verifier are required."""
    require(phase in {"stage", "finalize", "maintain", "reconcile"}, "unknown delivery phase")
    require(phase == "reconcile" or (phase == "maintain") == (attempt.action != "release"),
            "wrong delivery phase")
    root = production_root()

    def storage(continuation):
        return ProductionR2(account_id, continuation.objects, issue, before=continuation.before)

    args = (vault, journal, root, attempt, approval, storage, registry)
    if phase == "reconcile":
        return _reconcile(*args, PRODUCTION)
    verify_production(vault, approval.inventory_sha256, digest(encode(asdict(approval))))
    _promote(*args, phase)


@dataclass(frozen=True)
class _Publication:
    """One admitted inventory, valid only while holding the journal lock."""
    events: _Events
    directory: Path
    trusted_root: bytes
    record: dict
    continuation: _Continuation
    origin: Origin
    registry: Registry
    attempt: Attempt

    @property
    def objects(self):
        return self.continuation.objects

    def _npm_visible(self):
        observed = _registry_call(self.registry.read, self.attempt.tag[1:])
        if observed is None:
            if self.events.exposed():
                raise Uncertain("previously visible npm publication disappeared")
            return False
        # Even a wrong or incompletely attested version is externally visible.
        self.events.log("exposed", "npm", digest(observed.archive))
        proof = _registry_proof(observed, self.attempt, self.continuation.package)
        self.events.log("provenance", "npm", proof)
        return True

    def _confirm(self, key):
        remote = self.origin.read(key)
        if remote is None:
            raise Uncertain("write unresolved: absence alone is inconclusive")
        require(pin(remote.data) == self.objects[key], R2_MISMATCH)
        self.events.log("confirmed", key, self.objects[key]["sha256"])

    def _resolve_pending(self, last):
        # No further side effect until a possibly lost reply has been reconciled.
        if last and last[1] == "intent":
            pending = last[2]
            if pending != "npm":
                self._confirm(pending)
            elif not self._npm_visible():
                raise Uncertain("npm publication unresolved")

    def _fresh(self):
        verify_freshness(self.directory, self.trusted_root, checkpoint(self.record))

    def _put(self, key, previous=None):
        checksum = self.objects[key]["sha256"]
        data = pinned(self.directory, key, self.objects[key])
        self._fresh()
        self.events.log("intent", key, checksum)
        try:
            self.origin.put(key, data, previous)
        except Conflict:
            # Lost races can only converge on the approved length and digest.
            pass
        self._confirm(key)

    def _verify(self, key):
        for cold in (True, False):
            require(pin(self.origin.public(key, cold=cold)) == self.objects[key],
                    "public bytes differ from approval")
            self.events.log("cold" if cold else "warm", key, self.objects[key]["sha256"])

    def _immutable(self, key, create, already_visible):
        prior = self.origin.read(key)
        if prior is None:
            if key in self.continuation.required:
                raise Uncertain("previously observed immutable object missing")
            require(create and not already_visible, "required immutable object missing")
            self._put(key)
        else:
            require(pin(prior.data) == self.objects[key], "immutable object conflict")
            self.events.log("matched", key, self.objects[key]["sha256"])
        self._verify(key)

    def _targets(self, phase, already_visible):
        release = self.attempt.action == "release"
        npm_seen = self.continuation.package and self._npm_visible()
        if self.continuation.package and not release and not npm_seen:
            raise Uncertain("previously visible npm publication disappeared")
        if phase == "stage":
            require(not npm_seen and not already_visible, "release already exposed")
        if phase == "finalize":
            require(npm_seen and self.events.staged(self.attempt), "missing staging or npm evidence")
        for key in sorted(k for k in self.objects if k.startswith("targets/")):
            create = (release and phase != "finalize") or self.continuation.withdrawal_channel(key)
            self._immutable(key, create, already_visible)
        return npm_seen

    def _verify_package(self, phase, npm_seen, already_visible):
        if not npm_seen:
            require(phase == "rehearse" and not already_visible, "npm missing for a public timestamp")
            package = pinned(self.directory, NPM_ARCHIVE, self.record["npm"])
            self._fresh()
            self.events.log("intent", "npm", self.attempt.npm_sha256)
            _registry_call(self.registry.publish, self.attempt, package)
        if not self._npm_visible():
            raise Uncertain("cannot verify npm publication")
        self.events.log("verified", "npm", self.attempt.npm_sha256)

    def publish(self, phase, last, approval):
        self._resolve_pending(last)
        current = self.origin.read(TIMESTAMP)
        actual = pin(current.data) if current else None
        already_visible = actual == self.objects[TIMESTAMP]
        if not already_visible:
            self.continuation.check_baseline(current)
        self.events.log("admitted", "approval", digest(encode(asdict(approval))))

        npm_seen = self._targets(phase, already_visible)
        if phase == "stage":
            self._fresh()
            self.events.log("staged", "targets", self.attempt.npm_sha256)
            return

        if self.continuation.package:
            self._verify_package(phase, npm_seen, already_visible)

        numbered = (k for k in self.objects if k.startswith("metadata/") and k != TIMESTAMP)
        for key in sorted(numbered, key=_metadata_order):
            self._immutable(key, True, already_visible)
        if not already_visible:
            # Recheck expiry and authorization immediately before changing the tip.
            require(verify_repository(self.directory, self.trusted_root) == self.record["channels"],
                    "authorization changed")
            self._put(TIMESTAMP, current.etag if current else None)
        self._verify(TIMESTAMP)
        self._confirm(TIMESTAMP)
        self.events.log("complete", TIMESTAMP, self.objects[TIMESTAMP]["sha256"])


def _promote(vault, journal, trusted_root, attempt, approval, origin, registry, phase):
    purpose = REHEARSAL if phase == "rehearse" else PRODUCTION
    with _serialized(journal) as db:
        record, last, continuation = _admit(db, vault, trusted_root, attempt, approval, purpose)
        if purpose == PRODUCTION:
            origin = origin(continuation)
        identity = approval.inventory_sha256
        publication = _Publication(_Events(db, identity), vault / identity, trusted_root,
                                   record, continuation, origin, registry, attempt)
        publication.publish(phase, last, approval)
