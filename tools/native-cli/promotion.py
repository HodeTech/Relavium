"""Serialize rehearsal promotions. There is no production or npm publish entry point.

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
from r2 import TIMESTAMP, Conflict, Origin, Uncertain
from repository import verify_freshness, verify_repository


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


@contextmanager
def _serialized(directory):
    # A separate database holds the process lock: the intent log must commit
    # *before* each external effect, even while this lock is held.
    with closing(sqlite3.connect(directory / "writer", timeout=0)) as lock:
        lock.execute("BEGIN EXCLUSIVE")
        with closing(sqlite3.connect(directory / "events.sqlite", isolation_level=None)) as db:
            db.execute("PRAGMA synchronous=FULL")
            db.execute("""CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY, inventory TEXT NOT NULL, action TEXT NOT NULL,
                object TEXT NOT NULL, sha256 TEXT NOT NULL)""")
            yield db


def _review(vault, trusted_root, attempt, approval):
    identity = sha(approval.inventory_sha256)
    sha(approval.native_evidence_sha256)
    sha(approval.npm_evidence_sha256)
    record = history(vault, trusted_root, identity)
    require(record["plan"] == attempt.checked() and digest(trusted_root) == record["root"],
            "review does not authorize this attempt")
    return record


def _admit(db, vault, trusted_root, attempt, approval):
    record = _review(vault, trusted_root, attempt, approval)
    identity = approval.inventory_sha256
    require(verify_repository(vault / identity, trusted_root) == record["channels"],
            "changed signed recommendations")
    last = db.execute("SELECT inventory, action, object FROM events ORDER BY id DESC LIMIT 1").fetchone()
    if last and last[0] != identity:
        require(last[1] in {"complete", "reconciled"} and last[0] == attempt.previous,
                "prior promotion requires reconciliation")
    evidence = encode(asdict(approval))
    path = vault / identity / "approval.json"
    if not path.exists():
        write(path, evidence)
    require(read(path) == evidence, "approval changed")
    return record, last


def _metadata_order(key):
    number, role, _ = key.removeprefix("metadata/").split(".")
    return ("root", "targets", "snapshot").index(role), int(number)


def _registry_proof(observed, attempt, record):
    require(observed.version == attempt.tag[1:] and observed.source == attempt.source
            and pin(observed.archive) == record["npm"], "npm publication differs")
    return sha(observed.provenance_sha256)


def reconcile(vault: Path, journal: Path, trusted_root: bytes, attempt: Attempt,
              approval: Approval, origin: Origin, registry: Registry):
    """Resolve a lost timestamp response by observation only, even after expiry.

    This establishes what committed. It grants no right to serve or write an
    expired release. Only a fresh successor can subsequently be promoted.
    """
    with _serialized(journal) as db:
        record = _review(vault, trusted_root, attempt, approval)
        identity = approval.inventory_sha256
        evidence = encode(asdict(approval))
        expected = record["objects"][TIMESTAMP]
        require(read(vault / identity / "approval.json") == evidence, "approval changed")
        last = db.execute("SELECT inventory FROM events ORDER BY id DESC LIMIT 1").fetchone()
        require(last == (identity,), "not the current journal attempt")
        for action, key, checksum in (("admitted", "approval", digest(evidence)),
                                      ("intent", TIMESTAMP, expected["sha256"])):
            require(db.execute(
                "SELECT 1 FROM events WHERE inventory=? AND action=? AND object=? AND sha256=?",
                (identity, action, key, checksum)).fetchone(), "missing release intent")
        if attempt.action == "release":
            observed = registry.read(attempt.tag[1:])
            if not observed:
                raise Uncertain("npm publication unresolved")
            _registry_proof(observed, attempt, record)
        for key, info in record["objects"].items():
            remote = origin.read(key)
            if remote is None:
                raise Uncertain("R2 publication unresolved")
            require(pin(remote.data) == info, "R2 disagrees with approved bytes")
            for cold in (True, False):
                require(pin(origin.public(key, cold=cold)) == info, "public bytes differ")
        current = origin.read(TIMESTAMP)
        require(current and pin(current.data) == expected, "timestamp changed during reconciliation")
        db.execute("INSERT INTO events(inventory, action, object, sha256) VALUES (?,?,?,?)",
                   (identity, "reconciled", TIMESTAMP, expected["sha256"]))


def promote(vault: Path, journal: Path, trusted_root: bytes, attempt: Attempt,
            approval: Approval, origin: Origin, registry: Registry):
    """Verify, promote and reconcile one approved set. All retries re-read both origins."""
    with _serialized(journal) as db:
        record, last = _admit(db, vault, trusted_root, attempt, approval)
        identity = approval.inventory_sha256
        directory = vault / identity
        objects = record["objects"]
        version = attempt.tag[1:]

        def log(action, key, checksum):
            db.execute("INSERT INTO events(inventory, action, object, sha256) VALUES (?,?,?,?)",
                       (identity, action, key, checksum))

        def npm_visible():
            observed = registry.read(version)
            if observed is None:
                exposed = db.execute(
                    "SELECT 1 FROM events WHERE inventory=? AND action='exposed'", (identity,)
                ).fetchone()
                if exposed:
                    raise Uncertain("previously visible npm publication disappeared")
                return False
            # Even a wrong or incompletely attested version is externally visible.
            log("exposed", "npm", digest(observed.archive))
            log("provenance", "npm", _registry_proof(observed, attempt, record))
            return True

        def confirmed(key):
            remote = origin.read(key)
            if remote is None:
                raise Uncertain("write unresolved: absence alone is inconclusive")
            require(pin(remote.data) == objects[key], "R2 disagrees with approved bytes")
            log("confirmed", key, objects[key]["sha256"])

        # No further side effect until a possibly lost reply has been reconciled.
        if last and last[1] == "intent":
            pending = last[2]
            if pending == "npm":
                if not npm_visible():
                    raise Uncertain("npm publication unresolved")
            else:
                confirmed(pending)

        current = origin.read(TIMESTAMP)
        before = (reviewed(vault, attempt.previous)["objects"][TIMESTAMP]
                  if attempt.previous else None)
        actual = pin(current.data) if current else None
        already_visible = actual == objects[TIMESTAMP]
        require(actual == before or already_visible, "unexpected timestamp baseline")
        log("admitted", "approval", digest(encode(asdict(approval))))

        def put(key, previous=None):
            checksum = objects[key]["sha256"]
            data = pinned(directory, key, objects[key])
            verify_freshness(directory, trusted_root, checkpoint(record))
            log("intent", key, checksum)
            try:
                origin.put(key, data, previous)
            except Conflict:
                # Lost races can only converge on the approved length and digest.
                pass
            confirmed(key)

        def verify(key):
            for cold in (True, False):
                require(pin(origin.public(key, cold=cold)) == objects[key],
                        "public bytes differ from approval")
                log("cold" if cold else "warm", key, objects[key]["sha256"])

        def immutable(key, create):
            prior = origin.read(key)
            if prior is None:
                require(create and not already_visible, "required immutable object missing")
                put(key)
            else:
                require(pin(prior.data) == objects[key], "immutable object conflict")
                log("matched", key, objects[key]["sha256"])
            verify(key)

        release = attempt.action == "release"
        npm_seen = release and npm_visible()
        for key in sorted(k for k in objects if k.startswith("targets/")):
            immutable(key, release or (attempt.action == "withdraw" and ".channel-" in key))

        if release:
            if not npm_seen:
                require(not already_visible, "npm missing for a public timestamp")
                package = pinned(directory, "npm.tgz", record["npm"])
                verify_freshness(directory, trusted_root, checkpoint(record))
                log("intent", "npm", attempt.npm_sha256)
                registry.publish(attempt, package)
            if not npm_visible():
                raise Uncertain("cannot verify npm publication")
            log("verified", "npm", attempt.npm_sha256)

        numbered = (k for k in objects if k.startswith("metadata/") and k != TIMESTAMP)
        for key in sorted(numbered, key=_metadata_order):
            immutable(key, True)
        if not already_visible:
            # Recheck expiry and authorization immediately before changing the tip.
            require(verify_repository(directory, trusted_root) == record["channels"],
                    "authorization changed")
            put(TIMESTAMP, current.etag if current else None)
        verify(TIMESTAMP)
        confirmed(TIMESTAMP)
        log("complete", TIMESTAMP, objects[TIMESTAMP]["sha256"])
