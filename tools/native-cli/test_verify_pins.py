"""Offline checks for manual Node runtime pin rotation."""
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from build import PINS, digest
from verify_pins import verify_pins


class RuntimePins(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name).resolve()
        self.keys = self.work / "reviewed.gpg"
        self.manifest = self.work / PINS["signedChecksums"]["file"]
        pins = [*PINS["targets"].values(), PINS["headers"], *PINS["libraries"].values()]
        self.checksums = "".join(f"{p['sha256']}  {p['file']}\n" for p in pins if p).encode()

    def test_manifest_must_match_reviewed_digest_before_verification(self):
        self.manifest.write_bytes(b"wrong")
        with patch("subprocess.run") as verify, self.assertRaisesRegex(ValueError, "digest"):
            verify_pins(self.keys, self.manifest)
        verify.assert_not_called()

    @unittest.skipUnless(shutil.which("gpg") and shutil.which("gpgv"), "offline GnuPG tools")
    def test_disposable_signature_signer_and_all_archive_and_library_pins(self):
        # No access to the operator's keyring, no network or external issuers.
        def gpg(*args, data=None):
            return subprocess.run(
                ["gpg", "--homedir", self.work, "--no-options", "--batch",
                 "--pinentry-mode", "loopback", "--passphrase", "", *args],
                input=data, capture_output=True, timeout=20, check=True).stdout

        gpg("--quick-generate-key", "fixture@invalid.example", "ed25519", "sign", "1d")
        self.keys.write_bytes(gpg("--export"))
        listing = gpg("--with-colons", "--list-keys").decode().splitlines()
        signer = next(line.split(":")[9] for line in listing if line.startswith("fpr:"))
        signed = gpg("--clearsign", data=self.checksums)
        self.manifest.write_bytes(signed)
        pin = PINS["signedChecksums"]
        with patch.dict(pin, sha256=digest(signed), signer=signer):
            verify_pins(self.keys, self.manifest)
            with patch.dict(pin, signer="F"*40), self.assertRaisesRegex(ValueError, "signer"):
                verify_pins(self.keys, self.manifest)
            for item in [PINS["headers"], *PINS["libraries"].values(), *PINS["targets"].values()]:
                if item is not None:
                    with patch.dict(item, sha256="a"*64), self.assertRaisesRegex(ValueError, "pin mismatch"):
                        verify_pins(self.keys, self.manifest)
            altered = signed.replace(b"node-v", b"node-x", 1)
            self.manifest.write_bytes(altered)
            with patch.dict(pin, sha256=digest(altered)), self.assertRaisesRegex(ValueError, "signer"):
                verify_pins(self.keys, self.manifest)
