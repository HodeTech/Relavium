"""Offline checks for manual Node runtime pin rotation."""
from contextlib import chdir
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from build import PINS, digest
from verify_pins import verify_pins


FIXTURES = Path(__file__).resolve().parent / "fixtures" / "checksums"
KEYRING = "reviewed.gpg"
MANIFEST = "SHASUMS256.txt.asc"


class RuntimePins(unittest.TestCase):
    def setUp(self):
        self.work = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(chdir(self.work))
        self.keys = self.work / KEYRING
        self.manifest = self.work / MANIFEST

    def test_manifest_must_match_reviewed_digest_before_verification(self):
        self.manifest.write_bytes(b"wrong")
        with patch("subprocess.run") as verify, self.assertRaisesRegex(ValueError, "digest"):
            verify_pins()
        verify.assert_not_called()

    def test_verifier_rejects_command_line_paths(self):
        script = Path(__file__).resolve().with_name("verify_pins.py")
        result = subprocess.run([sys.executable, "-B", script, "../other.gpg", MANIFEST],
                                capture_output=True, timeout=15)
        self.assertEqual(result.returncode, 2)

    def test_manifest_name_cannot_redirect_the_read(self):
        with (patch.dict(PINS["signedChecksums"], file="../outside"),
              self.assertRaisesRegex(ValueError, "invalid checksum inputs")):
            verify_pins()

    def test_each_configured_archive_and_library_is_required(self):
        # Hold the verifier's output fixed while varying every configured pin.
        pin = PINS["signedChecksums"]
        items = [item for item in PINS["targets"].values() if item is not None]
        items.extend([PINS["headers"], *PINS["libraries"].values()])
        checksums = "".join(f"{item['sha256']}  {item['file']}\n" for item in items)
        status = f"[GNUPG:] VALIDSIG {pin['signer']} 2026-01-01 0 0 4 0 22 8 01\n"
        verified = subprocess.CompletedProcess(["gpgv"], 0, checksums.encode(), status.encode())
        signed = (FIXTURES / MANIFEST).read_bytes()
        self.keys.write_bytes((FIXTURES / KEYRING).read_bytes())
        self.manifest.write_bytes(signed)
        with patch.dict(pin, sha256=digest(signed)), patch("subprocess.run", return_value=verified):
            verify_pins()
            for item in items:
                self._check_mismatch(item)

    def _check_mismatch(self, item):
        with (self.subTest(file=item["file"]), patch.dict(item, sha256="0" * 64),
              self.assertRaisesRegex(ValueError, "pin mismatch")):
            verify_pins()

    @unittest.skipUnless(shutil.which("gpgv"), "offline GnuPG verifier")
    def test_public_fixture_signer_and_all_archive_and_library_pins(self):
        # A fixed, synthetic clear-signed list and its public key work without
        # gpg-agent, pinentry or local key generation on the Windows runners.
        self.keys.write_bytes((FIXTURES / KEYRING).read_bytes())
        signed = (FIXTURES / MANIFEST).read_bytes()
        self.manifest.write_bytes(signed)
        pin = {"file": MANIFEST, "sha256": digest(signed),
               "signer": "04E6E58FAC5C7FCF09EB4CA520FFC580031C7AB3"}
        archives = {"linux": {"file": "linux.tar.gz", "sha256": "a" * 64}, "absent": None}
        headers = {"file": "headers.tar.gz", "sha256": "b" * 64}
        libraries = {"x64": {"file": "win-x64/node.lib", "sha256": "c" * 64},
                     "arm64": {"file": "win-arm64/node.lib", "sha256": "d" * 64}}
        with patch.dict(PINS, signedChecksums=pin, targets=archives, headers=headers, libraries=libraries):
            verify_pins()
            with patch.dict(pin, signer="F" * 40), self.assertRaisesRegex(ValueError, "signer"):
                verify_pins()
            for item in [headers, *libraries.values(), archives["linux"]]:
                self._check_mismatch(item)
            altered = signed.replace(b"linux.tar.gz", b"other.tar.gz", 1)
            self.manifest.write_bytes(altered)
            with patch.dict(pin, sha256=digest(altered)), self.assertRaisesRegex(ValueError, "signer"):
                verify_pins()
