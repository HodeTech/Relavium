"""Isolated ADR-0276 drills. No real keys, registry access or public endpoints."""
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch
from tuf.api.exceptions import ExpiredMetadataError

from build import PINS, digest
from inventory import Attempt, Qualification, prepare, restore, restore_for_reissue, reviewed
from promotion import Approval, Published, promote, reconcile
from r2 import TIMESTAMP, Conflict, Stored, Uncertain
from repository import Rehearsal, Release, verify_repository
from test_repository import after_outage

LINUX = "x86_64-unknown-linux-gnu"
MAC = "aarch64-apple-darwin"
WINDOWS = "x86_64-pc-windows-msvc"


class Origin:
    def __init__(self):
        self.objects = {}
        self.calls = []

    def read(self, key):
        return self.objects.get(key)

    def put(self, key, data, previous):
        self.calls.append(("put", key, previous))
        existing = self.read(key)
        if previous != (existing.etag if existing else None):
            raise Conflict()
        self.objects[key] = Stored(data, f'"generation-{len(self.calls)}"')

    def public(self, key, *, cold):
        self.calls.append(("public", key, cold))
        return self.objects[key].data


class Registry:
    def __init__(self, calls):
        self.objects = {}
        self.calls = calls

    def read(self, version):
        return self.objects.get(version)

    def publish(self, attempt, package):
        version = attempt.tag[1:]
        self.calls.append(("npm", version, None))
        if version in self.objects:
            raise Conflict()
        self.objects[version] = Published(version, attempt.source, package, "d" * 64)


class PromotionTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.home = Path(work.name)
        self.repo = Rehearsal(self.home / "signed")
        self.trust = self.repo.root_path.read_bytes()
        self.vault = self.home / "private"
        self.journal = self.home / "ledger"
        self.vault.mkdir()
        self.journal.mkdir()
        self.origin = Origin()
        self.registry = Registry(self.origin.calls)
        self.npm = self.home / "original.tgz"
        self.release("0.2.1")

    def release(self, version, previous=None, targets=(LINUX,), profile="distribution"):
        self.npm.write_bytes(b"original package " + version.encode())
        self.attempt = Attempt("e" * 40, "v" + version, 456, 1, targets,
                               digest(self.npm.read_bytes()), previous)
        self.proofs = {}
        for target in targets:
            windows = target == WINDOWS
            name = f"relavium-{version}-{target}" + (".zip" if windows else ".tar.gz")
            package = self.home / name
            package.write_bytes(name.encode())
            build = dict(scope="release-complete", hostProfile=profile, target=target,
                         source=self.attempt.source, version=version, node=PINS["version"],
                         abi=PINS["abi"], pnpm="9.12.3", npmSha256=self.attempt.npm_sha256,
                         runtimeSha256=PINS["targets"][target]["sha256"], missingNotices=[],
                         lockSha256="a"*64, sbomSha256="b"*64, rustSbomSha256="c"*64,
                         hostLockSha256="d"*64)
            anchor = "rootSha256" if profile == "distribution" else "testRootSha256"
            build[anchor] = digest(self.trust)
            receipt = self.home / (name + ".json")
            archive = digest(package.read_bytes())
            receipt.write_text(json.dumps(dict(archive=name, sha256=archive, manifest="0"*64,
                                              data="1"*64, expanded=64, bytes=len(name), build=build)))
            helper = self.home / ("helper-" + target)
            helper.write_bytes(target.encode())
            proofs = {WINDOWS: ("authenticode", "timestamp"),
                      MAC: ("developerId", "notarization", "gatekeeper"),
                      LINUX: ("detachedSignature",)}
            checks = {k: digest(k.encode()) for k in
                      (*proofs[target], "cleanInstall", "upgrade", "nativeModules", "provenance")}
            checks.update(archive=archive, helper=digest(helper.read_bytes()))
            self.proofs[target] = Qualification(receipt, helper, checks)
        self.repo.publish([Release(p.receipt, notes="Update") for p in self.proofs.values()])

    def approve(self):
        inputs = dict(npm=self.npm, proofs=self.proofs) if self.attempt.action == "release" else {}
        identity = prepare(self.vault, self.repo.directory, self.trust, self.attempt, **inputs)
        self.approval = Approval(identity, "e" * 64, "f" * 64)
        return identity

    def promote(self):
        promote(self.vault, self.journal, self.trust, self.attempt, self.approval,
                self.origin, self.registry)

    def events(self):
        with closing(sqlite3.connect(self.journal / "events.sqlite")) as db:
            return db.execute("SELECT action, object, sha256 FROM events ORDER BY id").fetchall()

    def test_release_order_bootstrap_binding_and_idempotency(self):
        identity = self.approve()
        self.assertEqual(self.approve(), identity)
        self.npm.unlink()
        self.proofs[LINUX].helper.unlink()
        self.promote()
        inventory = reviewed(self.vault, identity)
        self.assertEqual(self.origin.objects.keys(), inventory["objects"].keys())
        self.assertEqual(self.registry.read("0.2.1").archive, b"original package 0.2.1")
        installer = inventory["proofs"][LINUX]["helper"]
        self.assertEqual(self.origin.read(installer).data, LINUX.encode())
        calls = self.origin.calls
        self.assertEqual([key for op, key, _ in calls if op != "public"][-5:],
                         ["0.2.1", "metadata/1.root.json", "metadata/1.targets.json",
                          "metadata/1.snapshot.json", TIMESTAMP])
        for key in inventory["objects"]:
            index = calls.index(("put", key, None))
            self.assertEqual(calls[index+1:index+3],
                             [("public", key, True), ("public", key, False)])
        self.assertEqual(self.events()[-1][0], "complete")
        calls.clear()
        self.promote()
        self.assertTrue(all(op == "public" for op, _, _ in calls))

    def test_reject_substitution_dropped_target_and_old_review(self):
        self.approve()
        old = self.attempt
        for override in (dict(attempt=2), dict(run=789), dict(targets=(MAC, LINUX)),
                         dict(npm_sha256="f"*64), dict(source="b"*40), dict(tag="v1.0.0")):
            self.attempt = replace(old, **override)
            with self.assertRaises(ValueError):
                self.promote()
        self.attempt = old
        self.approval = replace(self.approval, native_evidence_sha256="")
        with self.assertRaises(ValueError):
            self.promote()
        self.assertFalse(self.origin.calls)

    def test_missing_or_unbound_platform_proof(self):
        proof = self.proofs[LINUX]
        for k in tuple(proof.checks):
            old = proof.checks.pop(k)
            with self.assertRaises(ValueError):
                self.approve()
            proof.checks[k] = old
        proof.helper.write_bytes(b"other")
        with self.assertRaises(ValueError):
            self.approve()
        proof.helper.write_bytes(LINUX.encode())
        original = json.loads(proof.receipt.read_bytes())
        for key in ("scope", "hostProfile", "source", "target", "version", "node",
                    "abi", "runtimeSha256", "npmSha256", "pnpm", "missingNotices"):
            altered = {**original, "build": {**original["build"], key: "bad"}}
            proof.receipt.write_text(json.dumps(altered))
            with self.assertRaises(ValueError):
                self.approve()
        proof.receipt.write_text(json.dumps(original))
        self.npm.write_bytes(b"different")
        with self.assertRaises(ValueError):
            self.approve()
        self.assertFalse(self.origin.calls)

    def test_required_targets_and_platform_specific_proofs(self):
        first = self.approve()
        self.promote()
        self.release("0.2.2", first, (MAC, WINDOWS, LINUX), profile="local-fixtures")
        original = self.attempt
        self.attempt = replace(original, targets=(LINUX,))
        with self.assertRaisesRegex(ValueError, "target set"):
            self.approve()
        self.attempt = original
        for target, check in ((MAC, "notarization"), (WINDOWS, "authenticode")):
            evidence = self.proofs[target].checks
            value = evidence.pop(check)
            with self.assertRaisesRegex(ValueError, "qualification"):
                self.approve()
            evidence[check] = value
        self.approve()
        self.promote()
        self.assertEqual(len(self.registry.objects), 2)

    def test_wrong_anchor_or_test_root_on_distribution_is_refused(self):
        path = self.proofs[LINUX].receipt
        record = json.loads(path.read_bytes())
        build = record["build"]
        for profile, fields in (
            ("distribution", {}),
            ("distribution", {"rootSha256": "0" * 64}),
            ("distribution", {"rootSha256": digest(self.trust), "testRootSha256": "1" * 64}),
            ("local-fixtures", {"testRootSha256": "1" * 64}),
            ("local-fixtures", {"rootSha256": digest(self.trust)}),
        ):
            updated = {k: v for k, v in build.items() if k != "rootSha256"}
            updated.update(fields, hostProfile=profile)
            path.write_text(json.dumps({**record, "build": updated}))
            with self.assertRaisesRegex(ValueError, "trust root"):
                self.approve()

    def test_conflicting_immutable_and_412_convergence(self):
        identity = self.approve()
        key = reviewed(self.vault, identity)["proofs"][LINUX]["helper"]
        self.origin.objects[key] = Stored(b"wrong", '"opaque"')
        with self.assertRaisesRegex(ValueError, "immutable"):
            self.promote()
        self.assertFalse(self.registry.objects)
        del self.origin.objects[key]
        put = self.origin.put

        def race(k, data, previous):
            put(k, data, previous)
            raise Conflict()

        with patch.object(self.origin, "put", race):
            self.promote()
        self.assertEqual(self.events()[-1][0], "complete")

    def test_lost_response_and_one_or_more_404s_do_not_repeat_a_write(self):
        self.approve()
        with patch.object(self.origin, "put", side_effect=Uncertain()) as put:
            for _ in range(3):
                with self.assertRaises(Uncertain):
                    self.promote()
            self.assertEqual(put.call_count, 1)
        self.assertFalse(self.registry.objects)
        self.assertEqual(self.events()[-1][0], "intent")
        self.origin.put(*put.call_args.args)
        self.promote()
        self.assertEqual(self.events()[-1][0], "complete")

    def test_inflight_write_blocks_new_inventory_and_serializes_local_writers(self):
        identity = self.approve()
        with patch.object(self.origin, "put", side_effect=Uncertain()):
            with self.assertRaises(Uncertain):
                self.promote()
        self.release("0.2.2", identity)
        self.approve()
        with self.assertRaisesRegex(ValueError, "reconciliation"):
            self.promote()
        with closing(sqlite3.connect(self.journal / "writer")) as lock:
            lock.execute("BEGIN EXCLUSIVE")
            with self.assertRaises(sqlite3.OperationalError):
                self.promote()

    def test_stale_public_read_blocks_npm_or_native(self):
        self.approve()
        public = self.origin.public

        def stale(k, *, cold):
            return public(k, cold=cold) if cold else b"stale"

        with patch.object(self.origin, "public", stale):
            with self.assertRaisesRegex(ValueError, "public bytes"):
                self.promote()
        self.assertFalse(self.registry.objects)

        def hidden(k, *, cold):
            return b"404" if k.startswith("metadata/") else public(k, cold=cold)

        with patch.object(self.origin, "public", hidden):
            with self.assertRaisesRegex(ValueError, "public bytes"):
                self.promote()
        self.assertTrue(self.registry.objects)
        self.assertNotIn(TIMESTAMP, self.origin.objects)
        self.assertIn(("exposed", "npm", self.attempt.npm_sha256), self.events())
        self.promote()
        self.assertEqual(sum(op == "npm" for op, *_ in self.origin.calls), 1)

    def test_npm_lost_reply_missing_and_wrong_provenance(self):
        self.approve()
        with patch.object(self.registry, "publish", side_effect=Uncertain()) as send:
            for _ in range(2):
                with self.assertRaises(Uncertain):
                    self.promote()
            self.assertEqual(send.call_count, 1)
        self.registry.publish(*send.call_args.args)
        proof = self.registry.objects["0.2.1"]
        for override in (dict(provenance_sha256=""), dict(source="d"*40),
                         dict(version="0.2.2"), dict(archive=b"substituted")):
            self.registry.objects["0.2.1"] = replace(proof, **override)
            with self.assertRaises(ValueError):
                self.promote()
            self.assertFalse(any(k.startswith("metadata/") for k in self.origin.objects))
        self.registry.objects.clear()
        with self.assertRaises(Uncertain):
            self.promote()
        self.registry.objects["0.2.1"] = proof
        self.promote()
        self.assertEqual(self.events()[-1][0], "complete")

    def test_no_blind_rebase_on_concurrent_timestamp_or_restart(self):
        identity = self.approve()
        self.promote()
        prior = self.origin.read(TIMESTAMP)
        self.release("0.2.2", identity)
        self.approve()
        put = self.origin.put

        def race(key, data, previous):
            if key == TIMESTAMP:
                self.assertEqual(previous, prior.etag)
                put(key, b"another publisher", previous)
            put(key, data, previous)

        with patch.object(self.origin, "put", race):
            with self.assertRaisesRegex(ValueError, "disagrees"):
                self.promote()
        with self.assertRaisesRegex(ValueError, "disagrees"):
            self.promote()
        self.assertEqual(self.origin.read(TIMESTAMP).data, b"another publisher")

    def test_lost_timestamp_response_reconciles_without_second_commit(self):
        self.approve()
        put = self.origin.put

        def lost(key, data, previous):
            put(key, data, previous)
            if key == TIMESTAMP:
                raise Uncertain()

        with patch.object(self.origin, "put", lost):
            with self.assertRaises(Uncertain):
                self.promote()
        self.promote()
        self.assertEqual(self.origin.calls.count(("put", TIMESTAMP, None)), 1)

    def test_lost_timestamp_then_expiry_reconciles_without_writing_and_reissues_only_tip(self):
        identity = self.approve()
        put = self.origin.put

        def lost(key, data, previous):
            put(key, data, previous)
            if key == TIMESTAMP:
                raise Uncertain()

        with patch.object(self.origin, "put", lost), self.assertRaises(Uncertain):
            self.promote()
        self.assertEqual(self.events()[-1][:2], ("intent", TIMESTAMP))
        self.origin.calls.clear()
        output = self.home / "recovery"
        params = self.vault, output, self.trust, identity

        def resolve():
            reconcile(self.vault, self.journal, self.trust, self.attempt,
                      self.approval, self.origin, self.registry)

        with after_outage(3):
            with self.assertRaises(ExpiredMetadataError):
                self.promote()
            with self.assertRaises(ExpiredMetadataError):
                restore(*params)
            self.assertFalse(output.exists())
            original = self.origin.objects.pop(TIMESTAMP)
            with self.assertRaises(Uncertain):
                resolve()
            self.origin.objects[TIMESTAMP] = Stored(b"another release", original.etag)
            with self.assertRaisesRegex(ValueError, "disagrees"):
                resolve()
            self.assertEqual(self.events()[-1][:2], ("intent", TIMESTAMP))
            self.origin.objects[TIMESTAMP] = original
            resolve()
            self.assertEqual(self.events()[-1][:2], ("reconciled", TIMESTAMP))
            self.assertTrue(all(op == "public" for op, *_ in self.origin.calls))
            with self.assertRaises(ExpiredMetadataError):
                self.promote()
            self.repo = restore_for_reissue(*params, self.repo.sign)
            self.attempt = replace(self.attempt, action="renew", previous=identity)
            fresh = self.approve()
            self.promote()
            self.assertEqual([call for call in self.origin.calls if call[0] != "public"],
                             [("put", TIMESTAMP, original.etag)])
            restore(self.vault, self.home / "checked", self.trust, fresh)
            self.assertEqual(verify_repository(self.home / "checked", self.trust)[LINUX]["stable"],
                             "0.2.1")

    def test_broken_ancestor_prevents_any_second_release_effect(self):
        first = self.approve()
        self.promote()
        self.release("0.2.2", first)
        self.approve()
        self.origin.calls.clear()
        (self.vault / first / "metadata/1.targets.json").unlink()
        with self.assertRaises(FileNotFoundError):
            self.promote()
        self.assertFalse(self.origin.calls)
        self.assertIsNone(self.registry.read("0.2.2"))

    def test_renewal_cannot_introduce_a_target(self):
        first = self.approve()
        self.promote()
        self.release("0.2.2", first)
        self.attempt = replace(self.attempt, action="renew")
        with self.assertRaisesRegex(ValueError, "authorization"):
            self.approve()

    def test_recovery_from_independent_history_after_rotation_renewal_and_withdrawal(self):
        first = self.approve()
        self.promote()
        self.release("0.2.2", first)
        identity = self.approve()
        self.promote()
        for action in ("rotate", "renew", "withdraw"):
            if action == "withdraw":
                self.repo.withdraw(LINUX, "0.2.2")
            elif action == "renew":
                self.repo.renew("snapshot")
            else:
                self.repo.rotate()
            self.attempt = replace(self.attempt, previous=identity, action=action)
            identity = self.approve()
            self.promote()
        self.assertEqual(sum(op == "npm" for op, *_ in self.origin.calls), 2)
        restored = self.home / "restored"
        restore(self.vault, restored, self.trust, identity)
        actual = {p.relative_to(restored).as_posix(): p.read_bytes()
                  for p in restored.rglob("*") if p.is_file()}
        self.assertEqual(actual, {k: obj.data for k, obj in self.origin.objects.items()})
        self.assertEqual(verify_repository(restored, self.trust)[LINUX]["stable"], "0.2.1")
        with self.assertRaises(ValueError):
            restore(self.vault, restored, self.trust, identity)
        (self.vault / first / "metadata/1.targets.json").write_bytes(b"corrupt")
        with self.assertRaisesRegex(ValueError, "changed"):
            restore(self.vault, self.home / "wrong", self.trust, identity)
        self.assertFalse((self.home / "wrong").exists())

    def test_recovery_and_admission_refuse_untrusted_bytes(self):
        identity = self.approve()
        folder = self.vault / identity
        for name in ("npm.tgz", "inventory.json", reviewed(self.vault, identity)["proofs"][LINUX]["helper"]):
            file = folder / name
            original = file.read_bytes()
            file.write_bytes(b"corrupt")
            with self.assertRaisesRegex(ValueError, "changed"):
                self.promote()
            file.write_bytes(original)
        with self.assertRaises(ValueError):
            restore(self.vault, self.home / "new", b"other", identity)
        self.assertFalse(self.origin.calls)
