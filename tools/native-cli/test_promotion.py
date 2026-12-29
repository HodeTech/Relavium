"""Isolated ADR-0276 drills. No real keys, registry access or public endpoints."""
import io
import json
import os
import tarfile
import sqlite3
import tempfile
import unittest
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from tuf.api.exceptions import ExpiredMetadataError

from build import KEYRING, PINS, digest
from bundle import encode, seal
from inventory import Attempt, Qualification, prepare, restore, restore_for_reissue, reviewed
from promotion import Approval, Published, promote, reconcile
from r2 import TIMESTAMP, Conflict, Stored, Uncertain
from repository import Rehearsal, Release, verify_repository
from signing import request, required_checks, verify_linux
from test_repository import after_outage
from test_signing import fixture_keyrings, make_payload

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
        self.enterContext(patch.dict(KEYRING, fixture_keyrings()))
        self.home = Path(work.name)
        self.repo = Rehearsal(self.home / "signed")
        self.trust = self.repo.root_path.read_bytes()
        self.vault = self.home / "private"
        self.journal = self.home / "ledger"
        self.vault.mkdir(mode=0o700)
        self.journal.mkdir(mode=0o700)
        self.origin = Origin()
        self.registry = Registry(self.origin.calls)
        self.npm = self.home / "original.tgz"
        self.release("0.2.1")

    def release(self, version, previous=None, targets=(LINUX,), profile="distribution", *, adapter=None):
        with tarfile.open(self.npm, "w:gz", format=tarfile.USTAR_FORMAT) as package:
            for target in targets:
                name = f"dist/native-fs/{target}.node"
                data = adapter or ("node_modules/relavium/" + name).encode()
                info = tarfile.TarInfo("package/" + name)
                info.size = len(data)
                package.addfile(info, io.BytesIO(data))
            info = tarfile.TarInfo("package/version")
            info.size = len(version)
            package.addfile(info, io.BytesIO(version.encode()))
        self.attempt = Attempt("e" * 40, "v" + version, 456, 1, targets,
                               digest(self.npm.read_bytes()), previous)
        self.proofs = {}
        for target in targets:
            tree = self.home / version / target
            make_payload(tree, target, hostProfile=profile, rootSha256=digest(self.trust),
                         version=version, source=self.attempt.source, npmSha256=self.attempt.npm_sha256,
                         node=PINS["version"], abi=PINS["abi"], pnpm="9.12.3", lockSha256="a" * 64)
            helper = tree / ("maintain.exe" if target == WINDOWS else "maintain")
            helper.write_bytes(target.encode())
            if profile == "local-fixtures":
                build = json.loads((tree / "build.json").read_bytes())
                build["testRootSha256"] = build.pop("rootSha256")
                (tree / "build.json").write_bytes(encode(build))
            output = self.home / "sealed"
            record = seal(tree, output)
            package = output / record["archive"]
            receipt = output / (package.name + ".json")
            checks = {k: digest(k.encode()) for k in
                      ("cleanInstall", "upgrade", "nativeModules", "provenance")}
            signing = None
            if profile == "distribution":
                key = Ed25519PrivateKey.generate()
                with patch("signing.host", return_value=target):
                    original = request(tree, source=self.attempt.source, npm_sha256=self.attempt.npm_sha256,
                                       run=self.attempt.run, attempt=self.attempt.attempt)
                    signing = verify_linux(tree, package, original, approved_request=digest(encode(original)),
                                           approved_receipt=digest(receipt.read_bytes()),
                                           public_key=key.public_key().public_bytes_raw(),
                                           archive_signature=key.sign(package.read_bytes()),
                                           helper_signature=key.sign(helper.read_bytes()))
                checks.update(signing.checks())
            else:
                checks.update({k: digest(k.encode()) for k in required_checks(target)})
                checks.update(archive=record["sha256"], helper=digest(helper.read_bytes()))
            self.proofs[target] = Qualification(receipt, helper, checks, signing)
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
        original = self.npm.read_bytes()
        self.npm.unlink()
        self.proofs[LINUX].helper.unlink()
        self.promote()
        inventory = reviewed(self.vault, identity)
        self.assertEqual(self.origin.objects.keys(), inventory["objects"].keys())
        self.assertEqual(self.registry.read("0.2.1").archive, original)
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
                    "abi", "runtimeSha256", "npmSha256", "pnpm", "missingNotices",
                    "rust", "platformSdk", "adapterSha256"):
            altered = {**original, "build": {**original["build"], key: "bad"}}
            proof.receipt.write_text(json.dumps(altered))
            with self.assertRaises(ValueError):
                self.approve()
        proof.receipt.write_text(json.dumps(original))
        self.npm.write_bytes(b"different")
        with self.assertRaises(ValueError):
            self.approve()
        self.assertFalse(self.origin.calls)

    def test_even_a_content_addressed_extra_helper_cannot_enter_the_vault(self):
        identity = self.approve()
        extra = digest(b"extra") + ".relavium-installer-1-" + LINUX
        (self.vault / identity / "targets" / extra).write_bytes(b"extra")
        with self.assertRaisesRegex(ValueError, "changed frozen object set"):
            self.promote()
        self.assertFalse(self.origin.calls)

    def test_registry_failures_are_uncertain_and_private(self):
        self.approve()
        for action in ("read", "publish"):
            with self.subTest(action=action), patch.object(
                    self.registry, action, side_effect=RuntimeError("private")), \
                    self.assertRaisesRegex(Uncertain, "^npm registry confirmation unavailable$") as error:
                self.promote()
            self.assertTrue(error.exception.__suppress_context__)
        self.assertEqual(self.events()[-1][:2], ("intent", "npm"))
        self.assertNotIn(TIMESTAMP, self.origin.objects)

    @unittest.skipUnless(os.name == "posix", "private Unix modes")
    def test_private_operator_directories_files_and_ledger(self):
        for folder in (self.vault, self.repo.directory, self.repo.directory / "metadata",
                       self.repo.directory / "targets"):
            folder.chmod(0o750)
            with self.subTest(folder=folder.name), self.assertRaisesRegex(ValueError, "private"):
                self.approve()
            folder.chmod(0o700)
        identity = self.approve()
        self.journal.chmod(0o755)
        with self.assertRaisesRegex(ValueError, "private"):
            self.promote()
        self.journal.chmod(0o700)
        for name in ("writer", "events.sqlite", "events.sqlite-journal"):
            path = self.journal / name
            if path.exists():
                path.unlink()
            path.symlink_to(self.npm)
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "ordinary"):
                self.promote()
            path.unlink()
        self.assertFalse(self.origin.calls)
        self.promote()
        for parent in (self.vault, self.journal, self.repo.directory):
            for path in parent.rglob("*"):
                self.assertEqual(path.stat().st_mode & 0o777, 0o700 if path.is_dir() else 0o600)
        shared = self.home / "shared"
        shared.mkdir()
        shared.chmod(0o755)
        with self.assertRaisesRegex(ValueError, "private"):
            restore(self.vault, shared / "recovered", self.trust, identity)
        approval = self.vault / identity / "approval.json"
        approval.chmod(0o644)
        with self.assertRaisesRegex(ValueError, "private"):
            self.promote()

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
        (self.journal / "writer").touch(mode=0o600, exist_ok=True)
        with closing(sqlite3.connect(self.journal / "writer")) as lock:
            lock.execute("BEGIN EXCLUSIVE")
            with self.assertRaises(sqlite3.OperationalError):
                self.promote()

    def reconcile(self):
        reconcile(self.vault, self.journal, self.trust, self.attempt,
                  self.approval, self.origin, self.registry)

    def reissue(self, action="renew", role="timestamp"):
        previous = self.approval.inventory_sha256
        self.repo = restore_for_reissue(self.vault, self.home / previous, self.trust,
                                        previous, self.repo.sign, role=role)
        self.attempt = replace(self.attempt, previous=previous, action=action)
        return self.approve()

    def test_stale_public_read_blocks_npm_or_native(self):
        identity = self.approve()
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
        count = len(self.origin.calls)
        with after_outage(3):
            with self.assertRaises(ExpiredMetadataError):
                self.promote()
            with patch.object(self.origin, "public", hidden), self.assertRaisesRegex(
                    ValueError, "public bytes"):
                self.reconcile()
            self.reconcile()
            self.assertEqual(self.events()[-1][:2], ("partial", TIMESTAMP))
            self.assertTrue(all(op == "public" for op, *_ in self.origin.calls[count:]))
            with self.assertRaises(ExpiredMetadataError):
                self.promote()
            fresh = self.reissue()
            self.assertNotEqual(fresh, identity)
            package = self.registry.objects.pop("0.2.1")
            with self.assertRaises(Uncertain):
                self.promote()
            self.registry.objects["0.2.1"] = package
            helper = reviewed(self.vault, identity)["proofs"][LINUX]["helper"]
            stored = self.origin.objects.pop(helper)
            with self.assertRaises((ValueError, Uncertain)):
                self.promote()
            self.origin.objects[helper] = stored
            self.promote()
            self.assertEqual(self.events()[-1][0], "complete")
            self.assertEqual(self.origin.read(TIMESTAMP).data,
                             (self.vault / fresh / TIMESTAMP).read_bytes())
        self.assertEqual(sum(op == "npm" for op, *_ in self.origin.calls), 1)

    def test_partial_release_preserves_original_timestamp_and_rejects_rebase(self):
        initial = self.approve()
        self.promote()
        prior = self.origin.read(TIMESTAMP)
        self.release("0.2.2", initial)
        stalled = self.approve()
        public = self.origin.public

        def offline(key, *, cold):
            return b"stale" if key.endswith(".snapshot.json") else public(key, cold=cold)

        with patch.object(self.origin, "public", offline), self.assertRaisesRegex(
                ValueError, "public bytes"):
            self.promote()
        self.origin.calls.clear()
        with after_outage(16):
            self.origin.objects[TIMESTAMP] = Stored(b"changed", prior.etag)
            with self.assertRaisesRegex(ValueError, "baseline"):
                self.reconcile()
            self.origin.objects[TIMESTAMP] = prior
            self.reconcile()
            self.reissue(role="snapshot")
            self.origin.objects[TIMESTAMP] = Stored(prior.data, '"other"')
            with self.assertRaisesRegex(ValueError, "baseline"):
                self.promote()
            self.origin.objects[TIMESTAMP] = prior
            self.assertTrue(all(op == "public" for op, *_ in self.origin.calls))
            with patch.object(self.origin, "public", offline), self.assertRaisesRegex(
                    ValueError, "public bytes"):
                self.promote()
            self.promote()
            self.assertEqual(self.attempt.previous, stalled)
            self.assertEqual([call for call in self.origin.calls if call[0] != "public"],
                             [("put", "metadata/3.snapshot.json", None),
                              ("put", TIMESTAMP, prior.etag)])

    def test_unpublished_release_needs_new_release_approval(self):
        self.approve()
        with patch.object(self.origin, "public", return_value=b"stale"), self.assertRaisesRegex(
                ValueError, "public bytes"):
            self.promote()
        with after_outage(3):
            self.reconcile()
            self.assertEqual(self.events()[-1][:2], ("unpublished", TIMESTAMP))
            self.reissue()
            with self.assertRaisesRegex(ValueError, "release approval"):
                self.promote()
            self.assertFalse(self.registry.objects)
            self.attempt = replace(self.attempt, action="release")
            self.approve()
            self.promote()
            self.assertEqual(self.events()[-1][0], "complete")
            self.assertEqual(sum(op == "npm" for op, *_ in self.origin.calls), 1)
            self.reissue(action="release")
            with self.assertRaisesRegex(ValueError, "already published"):
                self.promote()

    def test_expiry_cannot_clear_an_unobserved_immutable_or_npm_intent(self):
        self.approve()
        with patch.object(self.origin, "put", side_effect=Uncertain()) as put:
            with self.assertRaises(Uncertain):
                self.promote()
        with after_outage(3), self.assertRaises(Uncertain):
            self.reconcile()
        self.origin.put(*put.call_args.args)
        with patch.object(self.registry, "publish", side_effect=Uncertain()) as publish:
            with self.assertRaises(Uncertain):
                self.promote()
        with after_outage(3):
            with self.assertRaises(Uncertain):
                self.reconcile()
            self.assertEqual(self.events()[-1][:2], ("intent", "npm"))
            self.registry.publish(*publish.call_args.args)
            self.reconcile()
            self.reissue()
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

    def test_distribution_checks_cannot_be_reused_for_a_new_attempt_or_helper(self):
        original = self.attempt
        proof = self.proofs[LINUX]
        for change in (dict(attempt=2), dict(run=789)):
            self.attempt = replace(original, **change)
            with self.assertRaisesRegex(ValueError, "signing"):
                self.approve()
        proof.helper.write_bytes(b"another helper")
        proof.checks["helper"] = digest(proof.helper.read_bytes())
        for attempt in (original, replace(original, attempt=2)):
            self.attempt = attempt
            with self.assertRaisesRegex(ValueError, "signing"):
                self.approve()
        self.assertFalse(list(self.vault.iterdir()))

    def test_distribution_requires_the_exact_verifier_receipt(self):
        proof = self.proofs[LINUX]
        signing = proof.signing
        publisher = {**signing.publisher, "key": "0" * 64}
        for altered in (None, replace(signing, publisher=publisher), replace(signing, publisher={}),
                        replace(signing, final={**signing.final, "target": MAC}),
                        *(replace(signing, **{key: "0" * 64}) for key in
                          ("request", "result", "receipt", "archive"))):
            self.proofs[LINUX] = replace(proof, signing=altered)
            with self.assertRaisesRegex(ValueError, "signing"):
                self.approve()
        self.proofs[LINUX] = proof
        raw = proof.receipt.read_bytes()
        proof.receipt.write_bytes(raw + b" ")
        with self.assertRaisesRegex(ValueError, "signing"):
            self.approve()
        proof.receipt.write_bytes(raw)
        saved = reviewed(self.vault, self.approve())["proofs"][LINUX]["signing"]
        self.assertEqual(saved["publisher"], signing.publisher)
        self.assertEqual(saved["result"], digest(encode(saved["final"])))
        self.assertEqual(saved["receipt"], digest(raw))

    def test_release_reissue_preserves_even_a_fixture_helper(self):
        first = self.approve()
        self.promote()
        self.release("0.2.2", first, profile="local-fixtures")
        second = self.approve()
        self.promote()
        self.repo.renew()
        self.attempt = replace(self.attempt, previous=second)
        proof = self.proofs[LINUX]
        proof.helper.write_bytes(b"replacement")
        proof.checks["helper"] = digest(proof.helper.read_bytes())
        with self.assertRaisesRegex(ValueError, "reissue would change qualification"):
            self.approve()

    def test_missing_or_changed_approval_breaks_admission_and_independent_recovery(self):
        first = self.approve()
        self.promote()
        self.release("0.2.2", first)
        second = self.approve()
        path = self.vault / first / "approval.json"
        original = path.read_bytes()
        changed = encode({**json.loads(original), "native_evidence_sha256": "c" * 64})
        self.origin.calls.clear()
        path.unlink()
        with self.assertRaises(FileNotFoundError):
            self.promote()
        path.touch(mode=0o600)
        path.write_bytes(changed)
        with self.assertRaisesRegex(ValueError, "approval"):
            self.promote()
        self.assertFalse(self.origin.calls)
        path.write_bytes(original)
        self.promote()
        output = self.home / "recovered"
        for damage, error in ((None, FileNotFoundError), (changed, ValueError)):
            path.unlink()
            if damage:
                path.touch(mode=0o600)
                path.write_bytes(damage)
            with self.assertRaises(error):
                restore(self.vault, output, self.trust, second)
            with self.assertRaises(error):
                restore_for_reissue(self.vault, output, self.trust, second, self.repo.sign)
            self.assertFalse(output.exists())
            path.touch(mode=0o600)
            path.write_bytes(original)
        restore(self.vault, output, self.trust, second)

    def test_ledger_rejects_a_replaced_approval_even_before_successor_freeze(self):
        first = self.approve()
        self.promote()
        path = self.vault / first / "approval.json"
        original = path.read_bytes()
        self.origin.calls.clear()
        path.unlink()
        with self.assertRaises((ValueError, FileNotFoundError)):
            self.promote()
        self.assertFalse(path.exists())
        path.touch(mode=0o600)
        path.write_bytes(encode({**json.loads(original), "npm_evidence_sha256": "c" * 64}))
        self.approval = replace(self.approval, npm_evidence_sha256="c" * 64)
        with self.assertRaisesRegex(ValueError, "approval"):
            self.promote()
        self.release("0.2.2", first)
        self.approve()
        with self.assertRaisesRegex(ValueError, "approval"):
            self.promote()
        self.assertFalse(self.origin.calls)
