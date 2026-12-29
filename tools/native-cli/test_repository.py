import hashlib
import json
import os
import shutil
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from securesystemslib.signer import CryptoSigner
from tuf.api import exceptions
from tuf.api.metadata import Metadata, MetaFile, TargetFile

import repository
from repository import (Release, Rehearsal, Repository, export_kit, verified_files,
                        verify_repository)


LINUX = "x86_64-unknown-linux-gnu"
WINDOWS = "aarch64-pc-windows-msvc"


def sha(data):
    return hashlib.sha256(data).hexdigest()


@contextmanager
def after_outage(days):
    now = datetime.now(timezone.utc) + timedelta(days=days)
    verifier = repository.TrustedMetadataSet

    def at_recovery(*args):
        trust = verifier(*args)
        trust.reference_time = now
        return trust

    def expires(role):
        return now + timedelta(days=repository.LIFETIME[role])

    with patch.object(repository, "TrustedMetadataSet", at_recovery), \
            patch.object(repository, "_expires", expires):
        yield


class SignedReleases(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name)
        self.repo = Rehearsal(self.work / "repository")
        self.root = self.repo.root_path.read_bytes()
        self.path = self.repo.directory
        self.meta = self.path / "metadata"
        self.timestamp = self.meta / "timestamp.json"

    def release(self, version="0.2.1", target=LINUX, *, notes="Patch", **changes):
        ext = "zip" if target == WINDOWS else "tar.gz"
        archive = self.work / f"relavium-{version}-{target}.{ext}"
        data = archive.name.encode()
        archive.write_bytes(data)
        record = dict(archive=archive.name, bytes=len(data), expanded=100, manifest="b"*64,
                      sha256=sha(data), data="d"*64, build=dict(version=version, target=target))
        record.update(changes)
        receipt = self.work / (archive.name + ".json")
        receipt.write_text(json.dumps(record))
        return Release(receipt, notes=notes)

    def channels(self):
        return verify_repository(self.path, self.root)

    def versions(self):
        return verified_files(self.path, self.root)[1]

    def test_disposable_root_and_signed_targets(self):
        other = Rehearsal(self.work / "other")
        self.assertNotEqual(self.root, other.trusted_root)
        root = Metadata.from_bytes(self.root)
        self.assertEqual(len(root.signed.keys), 6)
        self.assertEqual(len(root.signed.roles["root"].keyids), 3)
        self.assertEqual(len(root.signatures), 2)
        self.assertEqual(root.signed.roles["root"].threshold, 2)
        self.repo.publish([self.release(), self.release(target=WINDOWS)])
        with self.assertRaises(ValueError):
            verify_repository(self.path, other.trusted_root)
        paths, versions = verified_files(self.path, self.root)
        self.assertEqual(versions, dict(root=1, targets=1, timestamp=1, snapshot=1))
        self.assertEqual(len(paths), 8)
        actual = {p.relative_to(self.path).as_posix() for p in self.path.rglob("*") if p.is_file()}
        self.assertEqual(actual, set(paths))
        for name in paths:
            data = (self.path / name).read_bytes()
            if name.startswith("targets/"):
                self.assertEqual(name.split("/", 1)[1].split(".", 1)[0], sha(data))
            self.assertNotIn(b"private", data)
        self.assertTrue(self.channels()[WINDOWS]["releases"][0]["archive"].endswith(".zip"))

    def test_numeric_lines_and_selective_withdrawal(self):
        self.repo.publish([self.release("0.2.9"), self.release("0.3.0"),
                           self.release("0.2.10"), self.release(target=WINDOWS)])
        active = self.channels()[LINUX]
        self.assertEqual(active["stable"], "0.3.0")
        self.assertEqual(active["lines"], {"0.2": "0.2.10", "0.3": "0.3.0"})
        self.repo.withdraw(LINUX, "0.2.10")
        self.assertEqual(self.channels()[LINUX]["lines"]["0.2"], "0.2.9")
        names = verified_files(self.path, self.root)[0]
        self.assertFalse(any("0.2.10" in name for name in names))
        self.assertTrue(list((self.path / "targets").glob("*0.2.10*")))
        self.repo.withdraw(WINDOWS, "0.2.1")
        self.assertNotIn(WINDOWS, self.channels())
        with self.assertRaisesRegex(ValueError, "unknown withdrawal"):
            self.repo.withdraw(WINDOWS, "0.2.1")
        withdrawn = self.release("0.2.10")
        with self.assertRaisesRegex(ValueError, "withdrawn version"):
            self.repo.publish([withdrawn])
        self.repo.withdraw(LINUX, "0.3.0")
        self.repo.withdraw(LINUX, "0.2.9")
        self.assertEqual(self.channels(), {})
        self.assertEqual(self.versions()["timestamp"], 5)

    def test_only_the_necessary_roles_sign_renewals(self):
        self.repo.publish([self.release()])
        original = self.channels()
        calls = []
        sign = self.repo.sign

        def isolated(role, data):
            calls.append(role)
            return sign(role, data)

        resumed = Repository(self.path, self.root, self.repo.checkpoint, isolated)
        resumed.renew()
        self.assertEqual(calls, ["timestamp"])
        self.assertEqual(self.versions(), dict(root=1, targets=1, snapshot=1, timestamp=2))
        calls.clear()
        resumed.renew("snapshot")
        self.assertEqual(calls, ["snapshot", "timestamp"])
        calls.clear()
        resumed.renew("targets")
        self.assertEqual(calls, ["targets", "snapshot", "timestamp"])
        self.assertEqual(self.versions(), dict(root=1, targets=2, snapshot=3, timestamp=4))
        self.assertEqual(self.channels(), original)
        with self.assertRaisesRegex(ValueError, "protected checkpoint"):
            self.repo.renew()
        unexpected = self.release("0.3.0")
        with self.assertRaises(TypeError):
            resumed.renew("timestamp", releases=[unexpected])

    def test_signed_but_replayed_checkpoint_cannot_be_renewed(self):
        self.repo.publish([self.release()])
        previous = self.work / "old"
        shutil.copytree(self.path, previous)
        self.repo.withdraw(LINUX, "0.2.1")
        # Replay the entire earlier view, without later numbered files.
        shutil.rmtree(self.path)
        previous.rename(self.path)
        self.assertIn(LINUX, self.channels())  # Fresh client alone cannot know a later version.
        with patch.object(self.repo, "sign") as signer:
            with self.assertRaisesRegex(ValueError, "protected checkpoint"):
                self.repo.renew()
            signer.assert_not_called()

    def test_external_signing_without_exporting_private_keys(self):
        # Only public keys and standard TUF signatures cross this callback.
        private = {role: [CryptoSigner.generate_ed25519() for _ in range(count)]
                   for role, count in (("root", 3), ("targets", 1), ("timestamp", 1), ("snapshot", 1))}
        public = {role: [k.public_key for k in group] for role, group in private.items()}

        def offline(role, payload):
            self.assertEqual(json.loads(payload)["_type"], role)
            # Simulate a lost first root key.
            return [signer.sign(payload) for signer in private[role][-2:]]

        external = self.work / "external"
        repo = Repository.create(external, public, offline)
        repo.publish([self.release()])
        self.assertIn(LINUX, verify_repository(external, repo.trusted_root))
        one = lambda role, payload: [private[role][0].sign(payload)]
        with self.assertRaises(exceptions.UnsignedMetadataError):
            Repository.create(self.work / "single", public, one)
        with self.assertRaisesRegex(ValueError, "root profile|overlapping"):
            Repository.create(self.work / "overlap", {**public, "snapshot": public["targets"]}, offline)

    def test_rotation_requires_old_and_new_quorums_and_revokes_old_signers(self):
        self.repo.publish([self.release()])
        old = self.repo.sign
        saved = self.channels()
        public, new = repository._disposable()
        with self.assertRaises(TypeError):
            self.repo.rotate(public, new)
        with self.assertRaises(TypeError):
            self.repo.rotate(None, None)
        deficient = lambda role, data: new(role, data)[:1]
        with self.assertRaises(exceptions.UnsignedMetadataError):
            Repository.rotate(self.repo, public, deficient)
        with patch.object(self.repo, "sign", lambda r, d: old(r, d)[:1]):
            with self.assertRaises(exceptions.UnsignedMetadataError):
                Repository.rotate(self.repo, public, new)
        self.assertFalse((self.meta / "2.root.json").exists())
        self.repo.rotate()
        self.repo.rotate()
        self.assertEqual(self.channels(), saved)
        self.assertEqual(self.versions(), dict(root=3, targets=3, snapshot=3, timestamp=3))
        with patch.object(self.repo, "sign", old):
            with self.assertRaisesRegex(ValueError, "unexpected signer"):
                self.repo.renew()
        (self.meta / "2.root.json").unlink()
        with self.assertRaises(FileNotFoundError):
            self.channels()

    def test_invalid_signing_response_does_not_publish_or_leak_details(self):
        self.repo.publish([self.release()])
        before = self.timestamp.read_bytes()
        with patch.object(self.repo, "sign", side_effect=RuntimeError("sensitive detail")):
            with self.assertRaisesRegex(RuntimeError, "^timestamp signing failed$"):
                self.repo.renew()
        self.assertEqual(self.timestamp.read_bytes(), before)

    def test_expiry_blocks_verification_and_renewal(self):
        self.repo.publish([self.release()])
        timestamp = Metadata.from_bytes(self.timestamp.read_bytes())
        timestamp.signed.expires = timestamp.signed.expires.replace(year=2000)
        self.timestamp.write_bytes(repository._signed(
            timestamp.signed, Metadata.from_bytes(self.root).signed, self.repo.sign))
        with self.assertRaises(exceptions.ExpiredMetadataError):
            self.channels()
        with self.assertRaises(exceptions.ExpiredMetadataError):
            self.repo.renew()
        with self.assertRaisesRegex(ValueError, "protected checkpoint"):
            self.repo.reissue()

    def test_reissue_requires_every_expired_role_and_exact_checkpoint(self):
        self.repo.publish([self.release()])
        original = self.channels()
        with after_outage(15):
            with self.assertRaises(exceptions.ExpiredMetadataError):
                self.repo.renew("snapshot")
            with self.assertRaises(exceptions.ExpiredMetadataError):
                self.repo.rotate()
            with patch.object(self.repo, "sign") as signer:
                with self.assertRaisesRegex(ValueError, "expired roles"):
                    self.repo.reissue()
                signer.assert_not_called()
            self.repo.reissue("snapshot")
            self.assertEqual(self.channels(), original)
            self.assertEqual(self.versions(), dict(root=1, targets=1, snapshot=2, timestamp=2))
        with after_outage(95):
            with self.assertRaisesRegex(ValueError, "expired roles"):
                self.repo.reissue("snapshot")
            self.repo.reissue("targets")
            self.assertEqual(self.channels(), original)
        with after_outage(370):
            with self.assertRaisesRegex(ValueError, "expired roles"):
                self.repo.reissue("targets")
            public, sign = repository._disposable()
            with self.assertRaises(exceptions.UnsignedMetadataError):
                self.repo.reissue(successor=(public, lambda r, d: sign(r, d)[:1]))
            self.repo.reissue(successor=(public, sign))
            self.assertEqual(self.versions()["root"], 2)
            self.assertEqual(self.channels(), original)

    def test_reissue_refuses_changed_archive_or_corrupt_signed_links_before_signing(self):
        self.repo.publish([self.release()])
        archive = next((self.path / "targets").glob("*.tar.gz"))
        with after_outage(3), patch.object(self.repo, "sign") as signer:
            for path in (archive, self.meta / "1.snapshot.json", self.meta / "1.targets.json"):
                original = path.read_bytes()
                path.write_bytes(b"x" * len(original))
                with self.assertRaises((ValueError, exceptions.RepositoryError)):
                    self.repo.reissue()
                path.write_bytes(original)
            signer.assert_not_called()

    def test_stale_mixed_missing_and_changed_objects(self):
        self.repo.publish([self.release()])
        self.repo.publish([self.release("0.2.2")])
        paths, _ = verified_files(self.path, self.root)
        for name in paths:
            path = self.path / name
            original = path.read_bytes()
            with self.subTest(name=name):
                path.unlink()
                with self.assertRaises((FileNotFoundError, ValueError)):
                    self.channels()
                path.touch(mode=0o600)
                path.write_bytes(original + b"x")
                with self.assertRaises((ValueError, exceptions.RepositoryError)):
                    self.channels()
                path.write_bytes(original)
        (self.meta / "2.snapshot.json").write_bytes((self.meta / "1.snapshot.json").read_bytes())
        with self.assertRaises(exceptions.LengthOrHashMismatchError):
            self.repo.renew()

    def test_immutable_conflict_and_concurrent_claim_preserve_timestamp(self):
        self.repo.publish([self.release()])
        before = self.timestamp.read_bytes()
        claim = self.path / ".publishing"
        claim.write_bytes(b"other")
        with self.assertRaises(FileExistsError):
            self.repo.renew()
        self.assertEqual(claim.read_bytes(), b"other")
        claim.unlink()
        (self.meta / "2.snapshot.json").write_bytes(b"conflict")
        conflict = self.release("0.2.2")
        with self.assertRaisesRegex(ValueError, "immutable metadata conflict"):
            self.repo.publish([conflict])
        self.assertFalse((self.meta / "2.targets.json").exists())
        self.assertEqual(self.timestamp.read_bytes(), before)
        with self.assertRaisesRegex(ValueError, "immutable metadata conflict"):
            self.channels()
        (self.meta / "2.snapshot.json").unlink()
        self.assertEqual(self.channels()[LINUX]["stable"], "0.2.1")

    def test_extra_metadata_targets_and_unbound_history_are_rejected(self):
        self.repo.publish([self.release()])
        for name in ("metadata/notes.txt", "metadata/2.targets.json", "targets/extra.js",
                     "targets/" + "a" * 64 + ".relavium-installer-1-" + LINUX):
            with self.subTest(name=name):
                path = self.path / name
                repository._write(path, b"extra")
                with self.assertRaises(ValueError):
                    self.channels()
                path.unlink()

    def test_bad_receipts_stop_before_signing(self):
        with patch.object(self.repo, "sign") as signer:
            for bad in ({"archive": "../unrelated"}, {"manifest": "a"}, {"expanded": 0},
                        {"bytes": True}, {"bytes": (128 << 20) + 1}, {"expanded": (512 << 20) + 1},
                        {"notes": "control\x1b[30m"}, {"notes": "x"*241}, {"notes": "hidden\u202e"},
                        {"build": {"target": "plan9", "version": "0.1.1"}}, {"data": "bad"}):
                with self.subTest(bad=bad):
                    invalid = self.release(**bad)
                    with self.assertRaises(ValueError):
                        self.repo.publish([invalid])
            mismatch = Release(self.release().receipt, data="c"*64)
            with self.assertRaisesRegex(ValueError, "data contract mismatch"):
                self.repo.publish([mismatch])
            duplicates = [self.release(), self.release()]
            with self.assertRaisesRegex(ValueError, "duplicate version"):
                self.repo.publish(duplicates)
            wrong_hash = self.release(sha256="a"*64)
            with self.assertRaises(exceptions.LengthOrHashMismatchError):
                self.repo.publish([wrong_hash])
            signer.assert_not_called()
        self.assertFalse(self.timestamp.exists())

    def test_timestamp_only_names_the_current_snapshot(self):
        self.repo.publish([self.release()])
        timestamp = json.loads(self.timestamp.read_bytes())
        timestamp["signed"]["meta"]["extra.json"] = timestamp["signed"]["meta"]["snapshot.json"]
        self.timestamp.write_text(json.dumps(timestamp))
        with self.assertRaisesRegex(ValueError, "unexpected timestamp"):
            self.channels()

    def test_signed_metadata_requires_all_hashes_and_the_exact_target_set(self):
        self.repo.publish([self.release()])
        timestamp = Metadata.from_bytes(self.timestamp.read_bytes())
        timestamp.signed.snapshot_meta = MetaFile(version=1)
        root = Metadata.from_bytes(self.root).signed
        self.timestamp.write_bytes(repository._signed(timestamp.signed, root, self.repo.sign))
        with self.assertRaisesRegex(ValueError, "missing metadata hash"):
            self.channels()
        targets = Metadata.from_bytes((self.meta / "1.targets.json").read_bytes())
        targets.signed.targets["unreviewed"] = TargetFile.from_data("unreviewed", b"extra")
        self.replace_targets(targets)
        with self.assertRaisesRegex(ValueError, "signed target set"):
            self.channels()

    def replace_targets(self, targets):
        root = Metadata.from_bytes(self.root).signed
        data = repository._signed(targets.signed, root, self.repo.sign)
        (self.meta / "1.targets.json").write_bytes(data)
        snapshot = Metadata.from_bytes((self.meta / "1.snapshot.json").read_bytes())
        snapshot.signed.meta["targets.json"] = MetaFile.from_data(1, data, ["sha256"])
        data = repository._signed(snapshot.signed, root, self.repo.sign)
        (self.meta / "1.snapshot.json").write_bytes(data)
        timestamp = Metadata.from_bytes(self.timestamp.read_bytes())
        timestamp.signed.snapshot_meta = MetaFile.from_data(1, data, ["sha256"])
        self.timestamp.write_bytes(repository._signed(timestamp.signed, root, self.repo.sign))

    def test_offline_kit_requires_independent_helper_and_excludes_history(self):
        self.repo.publish([self.release(), self.release("0.2.2")])
        self.repo.withdraw(LINUX, "0.2.1")
        self.repo.rotate()
        helper = self.work / "source"
        helper.write_bytes(b"bootstrap")
        kit = self.work / "kit"
        params = dict(helper=helper, length=9, target=LINUX)
        with self.assertRaises(exceptions.LengthOrHashMismatchError):
            export_kit(self.path, self.root, kit, **params, sha256="a"*64)
        self.assertFalse(kit.exists())
        mask = os.umask(0o002)
        try:
            export_kit(self.path, self.root, kit, **params, sha256=sha(b"bootstrap"))
        finally:
            os.umask(mask)
        if os.name != "nt":
            for path in (kit, kit / "metadata", kit / "targets"):
                self.assertEqual(path.stat().st_mode & 0o777, 0o700)
        self.assertEqual(verify_repository(kit, self.root), self.channels())
        self.assertTrue((kit / "metadata/2.root.json").is_file())
        self.assertFalse(list((kit / "targets").glob("*0.2.1*")))
        self.assertEqual((kit / "maintain").read_bytes(), b"bootstrap")
        self.assertFalse((kit / "metadata/1.targets.json").exists())


if __name__ == "__main__":
    unittest.main()
