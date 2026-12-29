import json
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from build import KEYRING, PINS, SQLITE, keyring_name
from bundle import encode, seal, sha
from signing import (Authenticode, DeveloperID, _has_runtime_flag, _probe, request, required_checks,
                     seal_signed, verify_linux)

MAC = "aarch64-apple-darwin"
WIN = "x86_64-pc-windows-msvc"
LINUX = "x86_64-unknown-linux-gnu"
MAC_ID = DeveloperID("TEST123456", "RUNT123456")
WINDOWS_ID = Authenticode("c"*64, "d"*64, "10.0.22621.0", sha(b"sdk"))
INPUTS = dict(source="a"*40, npm_sha256="b"*64, run=5, attempt=2)


def fixture_keyrings():
    return {keyring_name(t): sha(keyring_name(t).encode()) for t in (MAC, LINUX, WIN)}


def make_payload(tree, target, **fields):
    cpu = {MAC: "darwin-arm64", WIN: "win32-x64-msvc", LINUX: "linux-x64-gnu"}[target]
    ext = ".exe" if target == WIN else ""
    for name in ["launcher" + ext, "maintain" + ext, "runtime/Relavium" + ext,
                 "runtime/LICENSE", "sbom.json", "node_modules/relavium/dist/index.js",
                 "node_modules/relavium/drizzle/meta/_journal.json",
                 "node_modules/relavium/drizzle/0001.sql",
                 "node_modules/relavium/package.json", "node_modules/relavium/LICENSE",
                 "node_modules/" + SQLITE, f"node_modules/@napi-rs/keyring-{cpu}/keyring.{cpu}.node",
                 f"node_modules/relavium/dist/native-fs/{target}.node"]:
        path = tree / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(name.encode())
    props = [{"name": "relavium:" + k, "value": v} for k, v in
             [("target", target), ("cargo-lock-sha256", "0" * 64), ("notices-sha256", sha(b"notice"))]]
    rust = encode({"metadata": {"properties": props}})
    (tree / "rust-sbom.json").write_bytes(rust)
    (tree / "rust-notices.txt").write_bytes(b"notice")
    info = {"version": "0.2.0", "target": target, "scope": "release-complete",
            "adapterSha256": sha(f"node_modules/relavium/dist/native-fs/{target}.node".encode()),
            "rust": "1.98.0", "platformSdk": "15.1",
            "hostProfile": "distribution", "rootSha256": "1" * 64, "hostLockSha256": "0" * 64,
            "runtimeSha256": PINS["targets"][target]["sha256"], "missingNotices": [],
            "source": INPUTS["source"], "npmSha256": INPUTS["npm_sha256"],
            "rustSbomSha256": sha(rust), "sbomSha256": sha(b"sbom.json")}
    info.update(fields)
    (tree / "build.json").write_bytes(encode(info))


class PublisherChecks(unittest.TestCase):
    """OS probes are simulated. Linux uses real, disposable Ed25519 signatures."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enterContext(patch.dict(KEYRING, fixture_keyrings()))
        self.work = Path(temp.name)
        self.tree = self.work / "private ' Ü"
        self.out = self.work / "sealed"

    def payload(self, target):
        mocked = patch("signing.host", return_value=target)
        mocked.start()
        self.addCleanup(mocked.stop)
        make_payload(self.tree, target)
        return request(self.tree, **INPUTS)

    def signed(self, original, identity=MAC_ID):
        output = request(self.tree, signed_output=True, **INPUTS)
        return seal_signed(self.tree, self.out, original, approved_request=sha(encode(original)),
                           approved_result=sha(encode(output)), identity=identity)

    @staticmethod
    def mac_probe(args):
        if "--display" in args:
            raw = (plistlib.dumps({"com.apple.security.cs.allow-jit": True})
                   if args[-1].name == "Relavium" else b"")
            return raw, b"CodeDirectory v=20500 size=341 flags=0x10000(runtime)\nTimestamp=Today\n"
        return b"", b""

    def test_no_signing_request_for_fixture_or_unpinned_build(self):
        self.payload(MAC)
        path = self.tree / "build.json"
        info = json.loads(path.read_bytes())
        del info["rootSha256"]
        for unsafe in (info, {**info, "hostProfile": "local-fixtures", "testRootSha256": "b" * 64}):
            path.write_bytes(encode(unsafe))
            with self.assertRaisesRegex(ValueError, "trust profile"):
                request(self.tree, **INPUTS)

    def test_every_signing_and_sealing_boundary_rejects_unreviewed_payload_changes(self):
        self.payload(MAC)
        for name, content in [
                ("extra.exe", b"other"), ("evil.DLL", b"MZ"), ("object.o", b"bad"),
                ("library.a", b"bad"), ("foreign.node", b"MZ"),
                ("extra", b"\x7fELF"), ("other", b"\xca\xfe\xba\xbe"),
                ("extra.js", b"//# sourceMappingURL = data:application/json"),
                ("cache.cjs", str(self.work).encode("utf-16le"))]:
            file = self.tree / name
            file.write_bytes(content)
            with self.subTest(name=name):
                with self.assertRaises(ValueError):
                    request(self.tree, **INPUTS)
                with self.assertRaises(ValueError):
                    seal(self.tree, self.out)
                self.assertFalse(self.out.exists())
            file.unlink()

    def test_changed_keyring_requires_an_independently_approved_signed_result(self):
        original = self.payload(MAC)
        (self.tree / keyring_name(MAC)).write_bytes(b"returned platform signature")
        with self.assertRaisesRegex(ValueError, "keyring"):
            request(self.tree, **INPUTS)
        with self.assertRaisesRegex(ValueError, "keyring"):
            seal(self.tree, self.out)
        with patch("signing._probe", side_effect=self.mac_probe):
            wrong = request(self.tree, signed_output=True, **INPUTS)
            with self.assertRaisesRegex(ValueError, "original keyring"):
                self.signed(wrong)
            with self.assertRaisesRegex(ValueError, "wrong signed outputs"):
                seal_signed(self.tree, self.out, original, approved_request=sha(encode(original)),
                            approved_result=sha(encode(original)), identity=MAC_ID)
            self.signed(original)

    def test_entitlements_are_closed_for_executables_and_addons(self):
        original = self.payload(MAC)
        for kind, capability in [
                ("runtime", "cs.disable-library-validation"), ("helper", "cs.allow-dyld-environment-variables"),
                ("launcher", "cs.allow-unsigned-executable-memory"), ("sqlite", "get-task-allow"),
                ("keyring", "cs.allow-jit"), ("adapter", "other")]:
            def extra(args):
                raw, report = self.mac_probe(args)
                if "--display" in args and args[-1] == self.tree / original["binaries"][kind]["path"]:
                    permissions = plistlib.loads(raw) if raw else {}
                    permissions["com.apple.security." + capability] = True
                    raw = plistlib.dumps(permissions)
                return raw, report
            with self.subTest(kind=kind), patch("signing._probe", side_effect=extra), \
                    self.assertRaisesRegex(ValueError, "entitlements"):
                self.signed(original)
            self.assertFalse(self.out.exists())

    def test_external_mac_signing_verifies_nested_modules_before_sealing(self):
        original = self.payload(MAC)
        (self.tree / "maintain").write_bytes(b"externally signed")
        with patch("signing._probe", side_effect=self.mac_probe) as probe:
            receipt, signing = self.signed(original)
        checks = signing.checks()
        signing.checked(checks, sha(encode(receipt)), target=MAC, version="0.2.0", **INPUTS)
        calls = [call.args[0] for call in probe.call_args_list]
        signatures = [args for args in calls if "--verify" in args]
        self.assertEqual(len(signatures), 6)
        for args in signatures:
            self.assertEqual(args[:4], ["/usr/bin/codesign", "--verify", "--strict", "--all-architectures"])
            expected = MAC_ID.runtime_team if args[-1].name == "Relavium" else MAC_ID.team
            self.assertIn('subject.OU] = "' + expected + '" and notarized', args[-2])
        self.assertEqual(sum("--assess" in args for args in calls), 3)
        self.assertEqual(set(checks), required_checks(MAC) | {"archive", "helper"})
        self.assertEqual(checks["archive"], sha((self.out / receipt["archive"]).read_bytes()))
        self.assertEqual(checks["helper"], sha(b"externally signed"))

    def test_runtime_flag_requires_a_complete_code_directory_field(self):
        header = b"CodeDirectory v=20500 size=341 flags=0x10000("
        for report in [
            header + b"runtime",
            header + b"none\nIdentifier=runtime)",
            header + b"none) runtime",
            header + b"no_runtime)",
            header + b"no-runtime)",
            header + b"runtime-disabled)",
            b"Info " + header + b"runtime)",
            b"Identifier=example flags=0x10000(runtime)",
        ]:
            with self.subTest(report=report):
                self.assertFalse(_has_runtime_flag(report))
        valid = header + b"adhoc,runtime,linker-signed) hashes=3+2"
        self.assertTrue(_has_runtime_flag(b"Executable=example\n" + valid))
        self.assertTrue(_has_runtime_flag(header + b"adhoc, runtime)"))
        self.assertTrue(_has_runtime_flag(header + b"none)\n" + valid))

    def test_missing_authority_jit_or_hardened_runtime_refuses(self):
        original = self.payload(MAC)
        with self.assertRaisesRegex(ValueError, "missing platform"):
            self.signed(original, identity=None)
        with patch("signing._probe", return_value=(b"", b"")):
            with self.assertRaisesRegex(ValueError, "hardened"):
                self.signed(original)
        with patch("signing._probe", return_value=(b"", self.mac_probe(["--display", Path("x")])[1])):
            with self.assertRaisesRegex(ValueError, "JIT"):
                self.signed(original)
        self.assertFalse(self.out.exists())

    def test_request_cannot_substitute_an_attempt_or_mutate_npm_bytes(self):
        original = self.payload(MAC)
        with self.assertRaisesRegex(ValueError, "unbound signing"):
            request(self.tree, **{**INPUTS, "source": "e"*40})
        with self.assertRaisesRegex(ValueError, "wrong signing request"):
            seal_signed(self.tree, self.out, {**original, "attempt": 3},
                        approved_request=sha(encode(original)), approved_result=sha(encode(original)),
                        identity=MAC_ID)
        (self.tree / original["binaries"]["adapter"]["path"]).write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "inputs changed"):
            self.signed(original)

    def test_changed_bytes_after_platform_checks_cannot_get_proofs(self):
        original = self.payload(MAC)

        def changed(args):
            (self.tree / "maintain").write_bytes(b"other helper")
            return self.mac_probe(args)

        with patch("signing._probe", side_effect=changed):
            with self.assertRaisesRegex(ValueError, "changed after platform"):
                self.signed(original)
        self.assertFalse(self.out.exists())

    def test_windows_all_signatures_timestamp_and_pinned_publisher(self):
        original = self.payload(WIN)
        sdk = self.work / "Windows Kits/10/bin" / WINDOWS_ID.sdk_version / "x64/signtool.exe"
        sdk.parent.mkdir(parents=True)
        sdk.write_bytes(b"sdk")

        def inspect(args, env):
            if args[0] == sdk:
                self.assertEqual(args[1:5], ["verify", "/pa", "/all", "/tw"])
                return b"", b""
            self.assertIn("-NoProfile", args)
            self.assertIn("TimeStamperCertificate", args[-1])
            self.assertIn("SignatureType", args[-1])
            self.assertNotIn("private", args[-1])
            runtime = env["RELAVIUM_BINARY"].endswith("Relavium.exe")
            return (("d" if runtime else "c")*64).encode(), b""

        env = {"SystemRoot": str(self.work), "ProgramFiles(x86)": str(self.work)}
        with patch.dict(os.environ, env):
            with patch("signing._probe", return_value=(b"wrong", b"")):
                with self.assertRaisesRegex(ValueError, "unexpected Authenticode"):
                    self.signed(original, WINDOWS_ID)
            with patch("signing._probe", side_effect=inspect) as probe:
                receipt, signing = self.signed(original, WINDOWS_ID)
                checks = signing.checks()
                signing.checked(checks, sha(encode(receipt)), target=WIN, version="0.2.0", **INPUTS)
                self.assertEqual(probe.call_count, 12)
            self.assertEqual(set(checks), required_checks(WIN) | {"archive", "helper"})
            sdk.write_bytes(b"other sdk")
            with self.assertRaisesRegex(ValueError, "unverified Windows SDK"):
                self.signed(original, WINDOWS_ID)

    def test_verifier_failures_warnings_and_environment(self):
        with patch.dict(os.environ, {"AWS_SESSION_TOKEN": "private"}):
            with patch("signing.subprocess.run") as run:
                run.return_value = subprocess.CompletedProcess([], 2, b"", b"private")
                with self.assertRaisesRegex(ValueError, "^platform signature verification failed$"):
                    _probe(["/usr/bin/codesign"])
                self.assertNotIn("AWS_SESSION_TOKEN", run.call_args.kwargs["env"])
                run.side_effect = subprocess.TimeoutExpired("path", 90)
                with self.assertRaisesRegex(ValueError, "^platform verifier unavailable$"):
                    _probe(["/usr/bin/codesign"])

    def test_detached_linux_archive_and_helper_are_separately_authenticated(self):
        original = self.payload(LINUX)
        receipt = seal(self.tree, self.out)
        archive = self.out / receipt["archive"]
        key = Ed25519PrivateKey.generate()
        params = dict(approved_request=sha(encode(original)), approved_receipt=sha(encode(receipt)),
                      public_key=key.public_key().public_bytes_raw(),
                      archive_signature=key.sign(archive.read_bytes()),
                      helper_signature=key.sign((self.tree / "maintain").read_bytes()))
        signing = verify_linux(self.tree, archive, original, **params)
        checks = signing.checks()
        signing.checked(checks, sha(encode(receipt)), target=LINUX, version="0.2.0", **INPUTS)
        self.assertEqual(set(checks), {"archive", "helper", "detachedSignature"})
        self.assertEqual(checks["archive"], receipt["sha256"])
        for change in (dict(public_key=Ed25519PrivateKey.generate().public_key().public_bytes_raw()),
                       dict(archive_signature=params["helper_signature"]),
                       dict(helper_signature=params["archive_signature"])):
            with self.assertRaises(InvalidSignature):
                verify_linux(self.tree, archive, original, **{**params, **change})
        archive.write_bytes(b"different")
        with self.assertRaisesRegex(ValueError, "changed Linux"):
            verify_linux(self.tree, archive, original, **params)
        (self.tree / "maintain").write_bytes(b"different")
        with self.assertRaisesRegex(ValueError, "wrong signed outputs"):
            verify_linux(self.tree, archive, original, **params)


if __name__ == "__main__":
    unittest.main()
