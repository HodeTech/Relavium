"""Build an immutable, independently recoverable native inventory (ADR-0276).

The caller supplies a private vault outside the signing workspace. Only approved
public object names can enter the upload set. Never execute package contents.
"""
import gzip
import io
import json
import tarfile
import os
import re
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path

from build import PINS, adapter_name, digest, require
from host_tools import check_toolchain
from local_files import private_directory, read_file, sync_directory, write_file as write
from bundle import MAX_ARCHIVE, encode
from r2 import METADATA_LIMIT, TIMESTAMP, limit, split_key
from repository import Checkpoint, Repository, Sign, _object, verified_files, verify_repository
from signing import SigningReceipt, required_checks
from trust_status import PIN, production_root

NPM_ARCHIVE = "npm.tgz"
REHEARSAL = "isolated-native-rehearsal"
PRODUCTION = "native-production-release"


@dataclass(frozen=True)
class ReleaseAttempt:
    source: str
    tag: str
    run: int
    attempt: int
    targets: tuple[str, ...]
    npm_sha256: str
    previous: str | None = None  # Last promoted inventory, from the private ledger
    action: str = "release"

    def checked(self):
        require(re.fullmatch("[0-9a-f]{40}", self.source)
                and re.fullmatch(r"v0(?:\.(?:0|[1-9]\d{0,8})){2}", self.tag, re.ASCII)
                and all(type(i) is int and i > 0 for i in (self.run, self.attempt))
                and self.action in {"release", "renew", "withdraw", "rotate"}, "invalid attempt")
        require((self.targets or self.action != "release")
                and tuple(sorted(set(self.targets))) == self.targets
                and all(PINS["targets"].get(t) for t in self.targets),
                "expected a sorted, complete target set")
        sha(self.npm_sha256)
        if self.previous is not None:
            sha(self.previous)
        return {**asdict(self), "targets": list(self.targets)}


# Preserve callers' constructor and the signed plan's "attempt" field.
Attempt = ReleaseAttempt


@dataclass(frozen=True)
class Qualification:
    receipt: Path
    helper: Path
    checks: dict[str, str]  # Test evidence references, including the exact tested bytes
    signing: SigningReceipt | None = None  # Only local fixtures omit verifier evidence.


def sha(value):
    require(isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value),
            "missing or malformed SHA-256")
    return value


def read(path, maximum=METADATA_LIMIT):
    return read_file(path, maximum, private=True)


def pin(data):
    return {"sha256": digest(data), "bytes": len(data)}


def pinned(directory, key, expected):
    if key != NPM_ARCHIVE:
        split_key(key)
    data = read(directory / key, limit(key))
    require(pin(data) == expected, "release object changed")
    return data


def reviewed(vault, identity, *, purpose=REHEARSAL):
    private_directory(vault)
    raw = read(vault / sha(identity) / "inventory.json")
    require(digest(raw) == identity, "changed inventory")
    record = json.loads(raw)
    require(purpose in (REHEARSAL, PRODUCTION) and record["purpose"] == purpose, "unsupported release authority")
    # A frozen generation contains exactly its approved object set. Unlike a
    # working repository it never accumulates retained metadata or helpers.
    directory = vault / identity
    actual = set()
    for group in ("metadata", "targets"):
        private_directory(directory / group)
        actual.update(f"{group}/{path.name}" for path in (directory / group).iterdir())
    if record["objects"].keys() - actual:
        raise FileNotFoundError("missing frozen object")
    require(actual == record["objects"].keys(), "changed frozen object set")
    return record


def _approval_digest(vault, identity):
    private_directory(vault)
    raw = read(vault / sha(identity) / "approval.json")
    approval = json.loads(raw)
    require(isinstance(approval, dict) and approval.keys() == {
                "inventory_sha256", "native_evidence_sha256", "npm_evidence_sha256"}
            and approval["inventory_sha256"] == identity
            and encode(approval) == raw, "invalid stored approval")
    sha(approval["native_evidence_sha256"])
    sha(approval["npm_evidence_sha256"])
    return digest(raw)


def _qualification(target, proof, release, plan, stage, root_sha256):
    raw = read_file(proof.receipt, METADATA_LIMIT)
    receipt = json.loads(raw)
    build = receipt["build"]
    fields = _build_fields(build, target, plan, root_sha256)
    require(all(receipt[k] == release[k] for k in
                ("archive", "sha256", "bytes", "manifest", "expanded", "data")),
            "receipt does not match the signed release")
    helper = read_file(proof.helper, MAX_ARCHIVE)
    windows = target.endswith("windows-msvc")
    name = "relavium-installer-1-" + target + (".exe" if windows else "")
    _checks(target, proof.checks)
    require(proof.checks["archive"] == release["sha256"]
            and proof.checks["helper"] == digest(helper), "incomplete platform qualification")
    signing = None
    if build["hostProfile"] == "distribution":
        require(isinstance(proof.signing, SigningReceipt), "missing signing receipt")
        signing = proof.signing.checked(proof.checks, digest(raw), source=plan.source,
                                        npm_sha256=plan.npm_sha256, run=plan.run,
                                        attempt=plan.attempt, target=target, version=plan.tag[1:])
    else:
        require(proof.signing is None, "fixture cannot claim signing evidence")
    key = f"targets/{digest(helper)}.{name}"
    split_key(key)
    write(stage / key, helper)
    return {"receipt": digest(raw), "build": fields, "helper": key, "checks": proof.checks,
            "signing": signing}


def _checks(target, evidence):
    checks = {"archive", "helper", "provenance", "cleanInstall", "upgrade", "nativeModules"}
    require(evidence.keys() == checks | required_checks(target)
            and all(sha(v) for v in evidence.values()), "incomplete platform qualification")


def _build_fields(build, target, plan, root_sha256):
    expected = {"scope": "release-complete", "source": plan.source, "target": target,
                "version": plan.tag[1:], "npmSha256": plan.npm_sha256,
                "node": PINS["version"], "abi": PINS["abi"], "pnpm": "9.12.3",
                "runtimeSha256": PINS["targets"][target]["sha256"], "missingNotices": []}
    require(all(build[k] == v for k, v in expected.items())
            and build["hostProfile"] in {"distribution", "local-fixtures"},
            "wrong candidate or toolchain")
    fields = {"rootSha256", "testRootSha256"}
    anchor = "rootSha256" if build["hostProfile"] == "distribution" else "testRootSha256"
    require(fields.intersection(build) == {anchor} and build[anchor] == root_sha256,
            "bootstrap trust root mismatch")
    for field in ("lockSha256", "sbomSha256", "hostLockSha256", "rustSbomSha256"):
        sha(build[field])
    expected.update(check_toolchain(build), adapterSha256=sha(build["adapterSha256"]))
    return {k: build[k] for k in (*expected, "hostProfile", anchor, "lockSha256",
                                  "sbomSha256", "hostLockSha256", "rustSbomSha256")}


def _transition(plan, previous, channels, versions):
    old = previous["channels"] if previous else {}
    require(set(channels) == set(plan.targets), "signed target set differs from approval")
    if previous:
        counters = previous["versions"]
        require(versions["timestamp"] > counters["timestamp"]
                and all(versions[k] >= counters[k] for k in versions), "metadata rollback")
    else:
        require(plan.action == "release", "no previous release")
    if _release_reissue(plan, previous):
        # A release stalled before npm may need fresh metadata. Only the
        # protected promotion journal can admit this continuation.
        require(previous["plan"]["action"] == "release" and channels == old
                and same_release(plan.checked(), previous),
                "release reissue would change authorization")
        return
    if plan.action in {"renew", "rotate"}:
        require(channels == old and
                (versions["root"] > counters["root"]) == (plan.action == "rotate"),
                "renewal would change authorization")
        return
    _check_channel_changes(plan, old, channels)
    if plan.action == "release":
        require(old.keys() <= channels.keys(), "silent target removal")
        if previous:
            require(not _archives(channels).intersection(previous["withdrawn"]),
                    "withdrawn release")


def _check_channel_changes(plan, old, channels):
    if plan.action == "withdraw":
        require(channels.keys() <= old.keys() and channels != old, "invalid withdrawal")
    for target in plan.targets:
        prior = old.get(target, {}).get("releases", [])
        current = channels[target]["releases"]
        if plan.action == "withdraw":
            require(all(row in prior for row in current), "withdrawal would add a release")
        else:
            existing = [row for row in current if row["version"] != plan.tag[1:]]
            require(existing == prior and len(current) == len(prior) + 1,
                    "unexpected release outside the attempt")


def _archives(channels):
    return {row["archive"] for c in channels.values() for row in c["releases"]}


def same_release(plan, previous):
    """Only the private journal can prove non-dispatch and allow another attempt."""
    old = previous["plan"]
    expected = {**old, "previous": plan["previous"]}
    if previous["purpose"] == PRODUCTION:
        if plan["attempt"] <= old["attempt"]:
            return False
        expected["attempt"] = plan["attempt"]
    return plan == expected


def _same_qualification(proofs, previous):
    prior = previous["proofs"]
    if previous["purpose"] == REHEARSAL:
        return proofs == prior
    # The verifier rebinds the exact signed files to a fresh attempt. Its evidence
    # digests change, but the platform, publisher, build and sealed bytes may not.
    return proofs.keys() == prior.keys() and all(
        all(proof[k] == prior[target][k] for k in ("receipt", "build", "helper"))
        and all(proof["signing"][k] == prior[target]["signing"][k] for k in ("archive", "publisher"))
        for target, proof in proofs.items())


def _release_reissue(plan, previous):
    return previous is not None and plan.action == "release" and previous["plan"]["tag"] == plan.tag


def prepare(vault: Path, repo: Path, trusted_root: bytes, attempt: Attempt, *,
            npm: Path | None = None, proofs: dict[str, Qualification] | None = None) -> str:
    """Freeze the review inputs. No network, storage credentials or signing keys."""
    return _prepare(vault, repo, trusted_root, attempt, npm, proofs, REHEARSAL)


def prepare_production(vault, repo, attempt, *, npm=None, proofs=None):
    """Only the source-reviewed trust anchor and publisher set can enter a release."""
    return _prepare(vault, repo, production_root(), attempt, npm, proofs, PRODUCTION)


def _freeze_release(stage, attempt, channels, npm, proofs, trusted_root, previous):
    require(proofs and proofs.keys() == channels.keys() and npm,
            "missing required target or npm candidate")
    package = read_file(npm, MAX_ARCHIVE)
    require(digest(package) == attempt.npm_sha256, "npm archive mismatch")
    write(stage / NPM_ARCHIVE, package)
    evidence = {}
    for target, channel in channels.items():
        matches = [r for r in channel["releases"] if r["version"] == attempt.tag[1:]]
        require(len(matches) == 1, "expected one approved version in signed channel")
        release = matches[0]
        evidence[target] = _qualification(target, proofs[target], release, attempt, stage,
                                          digest(trusted_root))
    require(len({item["build"]["hostProfile"] for item in evidence.values()}) == 1,
            "mixed host profiles")
    if _release_reissue(attempt, previous):
        require(_same_qualification(evidence, previous),
                "release reissue would change qualification")
    return pin(package), evidence


def _prepare(vault, repo, trusted_root, attempt, npm, proofs, purpose):
    private_directory(vault)
    plan = attempt.checked()
    previous = reviewed(vault, attempt.previous, purpose=purpose) if attempt.previous else None
    previous_approval = _approval_digest(vault, attempt.previous) if previous else None
    require(not previous or previous["root"] == digest(trusted_root), "wrong bootstrap root")
    keys, versions = verified_files(repo, trusted_root)
    with tempfile.TemporaryDirectory(dir=vault) as scratch:
        stage = Path(scratch)
        for folder in ("metadata", "targets"):
            (stage / folder).mkdir(mode=0o700)
        for key in keys:
            split_key(key)
            write(stage / key, read(repo / key, limit(key)))
        require(verified_files(stage, trusted_root) == (keys, versions), "changed repository")
        channels = verify_repository(stage, trusted_root)
        _transition(attempt, previous, channels, versions)
        withdrawn = set(previous["withdrawn"]) if previous else set()
        if attempt.action == "withdraw":
            withdrawn |= _archives(previous["channels"]) - _archives(channels)
        if attempt.action == "release":
            package_pin, evidence = _freeze_release(stage, attempt, channels, npm, proofs,
                                                    trusted_root, previous)
        else:
            require(previous and npm is None and proofs is None and all(
                previous["plan"][k] == plan[k] for k in ("npm_sha256", "source", "tag")),
                "maintenance cannot change a release")
            package_pin, evidence = None, {}
        objects = {f"{group}/{p.name}": pin(read(p, limit(group + "/")))
                   for group in ("metadata", "targets") for p in (stage / group).iterdir()}
        record = encode({"purpose": purpose, "plan": plan,
                         "previousApprovalSha256": previous_approval,
                         "versions": versions, "channels": channels, "proofs": evidence,
                         "withdrawn": sorted(withdrawn),
                         "npm": package_pin,
                         "objects": objects, "root": digest(trusted_root)})
        if purpose == PRODUCTION:
            _check_production(json.loads(record), stage, trusted_root)
        require(len(record) <= METADATA_LIMIT, "inventory too large")
        write(stage / "inventory.json", record)
        identity = digest(record)
        if (vault / identity).exists():
            reviewed(vault, identity, purpose=purpose)
        else:
            stage.rename(vault / identity)
            sync_directory(vault)
        return identity


def _history_objects(directory, objects, immutable, stage, audit):
    for key, expected in objects.items():
        if key in immutable and not audit:
            # The newest copy already supplied the authenticated bytes. A full
            # restore drill also reads redundant copies in older inventories.
            require(immutable[key] == expected, "inconsistent immutable history")
            continue
        data = pinned(directory, key, expected)
        if key == TIMESTAMP:
            continue
        if key in immutable:
            require(immutable[key] == expected, "inconsistent immutable history")
        else:
            immutable[key] = expected
            if stage:
                write(stage / key, data)


def history(vault, trusted_root, identity, *, stage=None, purpose=REHEARSAL, audit=True):
    """The publication gate and restore drill must validate exactly the same history."""
    head = reviewed(vault, identity, purpose=purpose)
    immutable = {}
    record = head
    while True:
        require(record["root"] == digest(trusted_root), "incorrect restore root")
        if record["npm"] is not None:
            pinned(vault / identity, NPM_ARCHIVE, record["npm"])
        _history_objects(vault / identity, record["objects"], immutable, stage, audit)
        identity = record["plan"]["previous"]
        if identity is None:
            require(record["previousApprovalSha256"] is None, "unexpected predecessor approval")
            return head
        require(_approval_digest(vault, identity) == record["previousApprovalSha256"],
                "predecessor approval changed")
        record = reviewed(vault, identity, purpose=purpose)


def checkpoint(head):
    root = f"metadata/{head['versions']['root']}.root.json"
    return Checkpoint(head["objects"][root]["sha256"], head["objects"][TIMESTAMP]["sha256"],
                      frozenset(head["withdrawn"]))


def _restore(vault, output, trusted_root, identity, *, reissue=None, purpose=REHEARSAL, audit=True):
    private_directory(output.parent)
    require(not os.path.lexists(output), "restore requires a fresh directory")
    with tempfile.TemporaryDirectory(dir=output.parent) as scratch:
        stage = Path(scratch)
        for group in ("metadata", "targets"):
            (stage / group).mkdir(mode=0o700)
        head = history(vault, trusted_root, identity, stage=stage, purpose=purpose, audit=audit)
        # Admission receives the current approval directly. Independent
        # recovery must find it in the private copy as well.
        _approval_digest(vault, identity)
        write(stage / TIMESTAMP, pinned(vault / identity, TIMESTAMP, head["objects"][TIMESTAMP]))
        if reissue:
            sign, role, successor = reissue
            repo = Repository(stage, trusted_root, checkpoint(head), sign)
            repo.reissue(role, successor=successor)
        require(verify_repository(stage, trusted_root) == head["channels"],
                "restored repository disagrees with approval")
        require(not os.path.lexists(output), "restore requires a fresh directory")
        stage.rename(output)
        sync_directory(output.parent)
        if reissue:
            return Repository(output, trusted_root, repo.checkpoint, repo.sign)


def restore(vault: Path, output: Path, trusted_root: bytes, approved_inventory_sha256: str):
    """Restore public objects to an absent directory. All current metadata must be fresh."""
    _restore(vault, output, trusted_root, approved_inventory_sha256)


def restore_for_reissue(vault: Path, output: Path, trusted_root: bytes,
                        approved_inventory_sha256: str, sign: Sign, *, role="timestamp",
                        successor=None) -> Repository:
    """Recover a pinned, possibly expired set privately, checking freshness before rename.

    The result still needs a new maintenance inventory, independent approval
    and a conditional promotion. No old, expired metadata is republished.
    """
    return _restore(vault, output, trusted_root, approved_inventory_sha256,
                    reissue=(sign, role, successor))


def _publishers():
    """One source-reviewed publisher per required target. No runtime override."""
    try:
        raw = read_file(PIN.with_name("publishers.json"), 65536)
    except FileNotFoundError:
        raise ValueError("Missing reviewed production publishers") from None
    publishers = _object(raw)
    require(publishers and all(PINS["targets"].get(t) for t in publishers),
            "invalid production target set")
    return publishers


def _npm_adapters(package, targets):
    """Cross-check the admitted npm bytes without extracting or running them.

    The package-test job enforces the strict USTAR dialect. Repeat its size
    limits here before independently comparing each selected adapter.
    """
    require(len(package) <= 16 << 20, "oversize npm artifact")
    with gzip.GzipFile(fileobj=io.BytesIO(package)) as compressed:
        expanded = compressed.read((32 << 20) + 1)
    require(len(expanded) <= 32 << 20, "oversize expanded npm artifact")
    selected = {f"package/dist/native-fs/{t}.node": t for t in targets}
    result = {}
    names = set()
    with tarfile.open(fileobj=io.BytesIO(expanded), mode="r:") as archive:
        for item in archive:
            require(item.type == tarfile.REGTYPE and not item.pax_headers
                    and item.size <= 8 << 20 and len(names) < 1024 and item.name.lower() not in names,
                    "invalid npm artifact")
            names.add(item.name.lower())
            if item.name in selected:
                require(item.size > 0, "empty npm adapter")
                with archive.extractfile(item) as stream:
                    result[selected[item.name]] = digest(stream.read(item.size))
    require(result.keys() == targets.keys(), "missing npm adapter")
    return result


def _check_production(head, directory, root):
    plan = head["plan"]
    action = plan["action"]
    attempt = Attempt(**{**plan, "targets": tuple(plan["targets"])})
    require(attempt.checked() == plan and head["root"] == digest(root), "invalid production plan")
    keys, versions = verified_files(directory, root)
    expected = set(keys)
    require(versions == head["versions"] and sorted(head["channels"]) == plan["targets"]
            and verify_repository(directory, root) == head["channels"], "invalid production channels")
    if action == "release":
        publishers = _publishers()
        require(sorted(publishers) == plan["targets"] == sorted(head["proofs"])
                and head["npm"]["sha256"] == plan["npm_sha256"], "incomplete production release")
        adapters = _npm_adapters(pinned(directory, NPM_ARCHIVE, head["npm"]), publishers)
        for target, publisher in publishers.items():
            proof = head["proofs"][target]
            require(proof["build"]["adapterSha256"] == adapters[target]
                    and proof["signing"] and proof["signing"]["final"]["binaries"]["adapter"] == {
                        "path": adapter_name(target), "sha256": adapters[target]},
                    "signed adapter differs from npm artifact")
            expected.add(_check_publisher(head, target, publisher, attempt))
    else:
        require(not head["proofs"] and head["npm"] is None, "unexpected maintenance inputs")
    require(set(head["objects"]) == expected, "unexpected production object set")


def _check_publisher(head, target, publisher, attempt):
    plan = head["plan"]
    proof = head["proofs"][target]
    build = proof["build"]
    require(build["hostProfile"] == "distribution" and build["rootSha256"] == head["root"]
            and proof["signing"], "production requires platform signatures")
    _build_fields(build, target, attempt, head["root"])
    _checks(target, proof["checks"])
    sha(proof["receipt"])
    receipt = SigningReceipt(**proof["signing"])
    receipt.checked(proof["checks"], proof["receipt"], source=plan["source"],
                    npm_sha256=plan["npm_sha256"], run=plan["run"], attempt=plan["attempt"],
                    target=target, version=plan["tag"][1:])
    require(check_toolchain(receipt.final) == check_toolchain(build), "inconsistent signing toolchain")
    actual = receipt.publisher
    if "-unknown-linux-" in target:
        actual = {"key": actual["key"]}
    require(actual == publisher, "unapproved platform publisher")
    helper = proof["checks"]["helper"]
    suffix = ".exe" if target.endswith("-windows-msvc") else ""
    name = f"targets/{helper}.relavium-installer-1-{target}{suffix}"
    require(proof["helper"] == name and head["objects"][name]["sha256"] == helper
            and any(r["sha256"] == receipt.archive and r["version"] == plan["tag"][1:]
                    for r in head["channels"][target]["releases"]), "wrong signed release bytes")
    return name


def _approved_root(vault, identity, approval):
    root = production_root()
    require(_approval_digest(vault, identity) == sha(approval), "production approval changed")
    return root


def restore_production(vault, output, identity, approval):
    """Audit every retained copy under a separate production approval."""
    root = _approved_root(vault, identity, approval)
    _restore(vault, output, root, identity, purpose=PRODUCTION)


def restore_production_for_reissue(vault, output, identity, approval, sign, *,
                                    role="timestamp", successor=None):
    """Allow a private, checkpoint-bound renewal after an outage, never an expired export."""
    root = _approved_root(vault, identity, approval)
    return _restore(vault, output, root, identity, purpose=PRODUCTION,
                    reissue=(sign, role, successor))


def verify_production(vault, identity, approval):
    """Independently supplied approval digest, never inferred from candidate bytes."""
    root = _approved_root(vault, identity, approval)
    head = reviewed(vault, identity, purpose=PRODUCTION)
    _check_production(head, vault / identity, root)
    with tempfile.TemporaryDirectory() as work:
        _restore(vault, Path(work) / "restored", root, identity, purpose=PRODUCTION, audit=False)
    return head


def production_review(vault: Path, identity: str, approval: str) -> dict:
    """Only a fresh reviewed release head may render a first-install preview."""
    head = verify_production(vault, identity, approval)
    require(head["plan"]["action"] == "release", "expected a production release")
    return head
