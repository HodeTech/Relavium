"""Verify independently signed inputs in isolation. No keys, signing or upload.

Review request() before releasing any binaries to external signers. Keep the
approved input and returned digests in separate custody. macOS and Windows
sign before seal_signed(). Linux signs the final archive and helper separately
after bundle.seal(). Authority pins always come from outside the payload.
"""
from dataclasses import asdict, dataclass
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from build import ADAPTERS, KEYRING, PINS, SQLITE, adapter_name, host, keyring_name, require
from host_tools import check_toolchain
from bundle import MAX_ARCHIVE, _seal, encode, inventory, sha
from repository import SHA256, VERSION, _read


INVALID_ENTITLEMENTS = "invalid release entitlements"
WINDOWS_SDK = re.compile(r"10\.0\.\d+\.\d+", re.ASCII)


def required_checks(target: str) -> set[str]:
    require(PINS["targets"].get(target), "unqualified runtime")
    if target.endswith("-apple-darwin"):
        return {"developerId", "notarization", "gatekeeper"}
    if target.endswith("-windows-msvc"):
        return {"authenticode", "timestamp"}
    return {"detachedSignature"}


def _names(target, files):
    ext = ".exe" if target.endswith("-windows-msvc") else ""
    modules = [name for name in files if name.endswith(".node")]
    selected = adapter_name(target)
    dependencies = set(modules) - ADAPTERS
    sqlite = "node_modules/" + SQLITE
    require(selected in modules and sqlite in dependencies and len(dependencies) == 2,
            "native module inventory mismatch")
    keyring = keyring_name(target)
    require(keyring in dependencies, "expected the target keyring module")
    return {"launcher": "launcher" + ext, "helper": "maintain" + ext,
            "runtime": "runtime/Relavium" + ext, "adapter": selected,
            "sqlite": sqlite, "keyring": keyring}


def _inspect(payload, *, source, npm_sha256, run, attempt, signed_output=False):
    files, _ = inventory(payload, signed_output=signed_output)
    raw = _read(payload / "build.json", 1 << 20)
    require(files["build.json"] == sha(raw), "changed build receipt")
    build = json.loads(raw)
    target = host()
    require(build.get("hostProfile") == "distribution" and "testRootSha256" not in build
            and SHA256.fullmatch(build.get("rootSha256", "")), "refuse unsigned trust profile")
    require(build["scope"] == "release-complete" and build["target"] == target
            and VERSION.fullmatch(build["version"]) and re.fullmatch("[a-f0-9]{40}", source)
            and source == build["source"] and SHA256.fullmatch(npm_sha256)
            and npm_sha256 == build["npmSha256"] and not build["missingNotices"]
            and build["runtimeSha256"] == PINS["targets"][target]["sha256"]
            and all(type(n) is int and n > 0 for n in (run, attempt)), "unbound signing inputs")
    toolchain = check_toolchain(build)
    names = _names(target, files)
    require(build["adapterSha256"] == files[names["adapter"]], "npm adapter inputs changed")
    # The npm adapter is already covered by native-assets.json. Changing it
    # here would break npm custody. Its platform signature must precede npm.
    fixed = {name: digest for name, digest in files.items()
             if name not in names.values() or name == names["adapter"]}
    record = {"purpose": "isolated-native-signing", "source": source, "npm_sha256": npm_sha256,
              "run": run, "attempt": attempt, "target": target, "version": build["version"],
              "unchanged": sha(encode(fixed)), **toolchain,
              "binaries": {kind: {"path": name, "sha256": files[name]} for kind, name in names.items()}}
    manifest = sha(encode({"protocol": 1, "target": target, "version": build["version"], "files": files}))
    return record, manifest


def request(payload: Path, *, source: str, npm_sha256: str, run: int, attempt: int,
            signed_output=False):
    """Review sha(encode(request(...))). Use signed_output only for returned signatures."""
    return _inspect(payload, source=source, npm_sha256=npm_sha256, run=run, attempt=attempt,
                    signed_output=signed_output)[0]


def _approved(payload, original, approved_request, approved_result):
    require(sha(encode(original)) == approved_request, "wrong signing request")
    keyring = keyring_name(original["target"])
    require(original["binaries"]["keyring"] == {"path": keyring, "sha256": KEYRING[keyring]},
            "unverified original keyring")
    inputs = {k: original[k] for k in ("source", "npm_sha256", "run", "attempt")}
    final, manifest = _inspect(payload, signed_output=True, **inputs)
    require(sha(encode(final)) == approved_result, "wrong signed outputs")
    require({**original, "binaries": final["binaries"]} == final
            and {k: b["path"] for k, b in original["binaries"].items()}
            == {k: b["path"] for k, b in final["binaries"].items()}, "inputs changed during signing")
    return final, manifest


def _probe(args, env=None):
    # Run only OS tools from a clean directory. Do not expose native diagnostics,
    # private build paths, ambient service credentials or user profiles.
    with tempfile.TemporaryDirectory() as scratch:
        try:
            proc = subprocess.run(args, cwd=scratch, stdin=subprocess.DEVNULL,
                                  capture_output=True, timeout=90,
                                  env=env or {"PATH": "/usr/bin:/bin:/usr/sbin", "LC_ALL": "C"})
        except (OSError, subprocess.TimeoutExpired):
            raise ValueError("platform verifier unavailable") from None
    require(proc.returncode == 0 and len(proc.stdout) + len(proc.stderr) <= 1 << 20,
            "platform signature verification failed")
    return proc.stdout, proc.stderr


@dataclass(frozen=True)
class DeveloperID:
    team: str
    runtime_team: str


def _has_runtime_flag(report):
    # Walk each flags field once, even if the report contains repeated or
    # unterminated fields. Only CodeDirectory entries can open a field.
    in_directory = in_flags = False
    for match in re.finditer(rb"(?:^CodeDirectory )| flags=0x[0-9a-f]+\(|\n|\)|\bruntime\b", report, re.M):
        token = match[0]
        if token == b"CodeDirectory ":
            in_directory = True
        elif token == b"\n":
            in_directory = False
        elif token == b")":
            in_flags = False
        elif token == b"runtime":
            if in_flags:
                return True
        elif in_directory:
            in_flags = True
    return False


def _mac(path, kind, identity):
    team = identity.runtime_team if kind == "runtime" else identity.team
    require(re.fullmatch("[A-Z0-9]{10}", team), "expected Developer ID team")
    requirement = ('anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] '
                   'exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists '
                   f'and certificate leaf[subject.OU] = "{team}" and notarized')
    _probe(["/usr/bin/codesign", "--verify", "--strict", "--all-architectures",
            "-R=" + requirement, path])
    raw, report = _probe(["/usr/bin/codesign", "--display", "--verbose=4",
                          "--entitlements", "-", "--xml", path])
    entitlements = plistlib.loads(raw, fmt=plistlib.FMT_XML) if raw else {}
    require(isinstance(entitlements, dict), INVALID_ENTITLEMENTS)
    if kind in ("launcher", "helper", "runtime"):
        require(_has_runtime_flag(report)
                and re.search(rb"^Timestamp=.+$", report, re.M), "hardened timestamped code required")
    if kind == "runtime":
        jit = "com.apple.security.cs.allow-jit"
        require(entitlements.get(jit) is True, "JIT entitlement missing")
        require(entitlements.keys() == {jit}, INVALID_ENTITLEMENTS)
    else:
        require(not entitlements, INVALID_ENTITLEMENTS)
    if kind in ("launcher", "helper", "runtime"):
        _probe(["/usr/sbin/spctl", "--assess", "--type", "execute",
                "--ignore-cache", "--no-cache", path])


@dataclass(frozen=True)
class Authenticode:
    certificate: str
    runtime_certificate: str
    sdk_version: str
    signtool_sha256: str


# No interpolation of paths, public pins or package input into script text.
_AUTHENTICODE = r"""
$ErrorActionPreference = 'Stop'
$s = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $env:RELAVIUM_BINARY
if ($s.Status -ne 'Valid' -or $s.SignatureType -ne 'Authenticode' -or
    $null -eq $s.TimeStamperCertificate -or $null -eq $s.SignerCertificate) { exit 1 }
$sha = [Security.Cryptography.SHA256]::Create()
$hex = [BitConverter]::ToString($sha.ComputeHash($s.SignerCertificate.RawData))
[Console]::WriteLine($hex.Replace('-', '').ToLowerInvariant())
"""


def _windows(path, kind, identity, target):
    expected = identity.runtime_certificate if kind == "runtime" else identity.certificate
    require(SHA256.fullmatch(expected) and WINDOWS_SDK.fullmatch(identity.sdk_version),
            "expected certificate pin and SDK version")
    system = Path(os.environ["SystemRoot"]) / "System32"
    tools = Path(os.environ["ProgramFiles(x86)"]) / "Windows Kits/10/bin" / identity.sdk_version
    arch = "arm64" if target.startswith("aarch64") else "x64"
    signtool = tools / arch / "signtool.exe"
    require(system.is_absolute() and signtool.is_absolute()
            and sha(_read(signtool, 64 << 20)) == identity.signtool_sha256, "unverified Windows SDK")
    ps = system / "WindowsPowerShell/v1.0"
    env = {"SystemRoot": str(system.parent), "PATH": str(system),
           "PSModulePath": str(ps / "Modules"), "RELAVIUM_BINARY": str(path)}
    _probe([signtool, "verify", "/pa", "/all", "/tw", path], env)
    digest, _ = _probe([ps / "powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive",
                        "-Command", _AUTHENTICODE], env)
    require(digest.strip() == expected.encode(), "unexpected Authenticode publisher")


def _publisher_matches(target, publisher):
    if not isinstance(publisher, dict) or not all(isinstance(v, str) for v in publisher.values()):
        return False
    if target.endswith("-apple-darwin"):
        return publisher.keys() == {"team", "runtime_team"} and all(
            re.fullmatch("[A-Z0-9]{10}", team) for team in publisher.values())
    if target.endswith("-windows-msvc"):
        pins = {"certificate", "runtime_certificate", "signtool_sha256"}
        return (publisher.keys() == pins | {"sdk_version"}
                and WINDOWS_SDK.fullmatch(publisher["sdk_version"])
                and all(SHA256.fullmatch(publisher[k]) for k in pins))
    return publisher.keys() == {"key", "archiveSignature", "helperSignature"} and all(
        SHA256.fullmatch(v) for v in publisher.values())


@dataclass(frozen=True)
class SigningReceipt:
    """Private verifier output. Keep the approved digests under independent custody."""
    request: str
    result: str
    publisher: dict[str, str]
    receipt: str
    final: dict
    archive: str

    def checks(self):
        evidence = {"request": self.request, "result": self.result, "publisher": self.publisher,
                    "receipt": self.receipt}
        checks = {name: sha(encode({**evidence, "check": name}))
                  for name in required_checks(self.final["target"])}
        return {**checks, "archive": self.archive, "helper": self.final["binaries"]["helper"]["sha256"]}

    def checked(self, checks, receipt_sha256, *, source, npm_sha256, run, attempt, target, version):
        """Rebind the verifier's result to the actual qualification inputs at freeze time."""
        expected = {"purpose": "isolated-native-signing", "source": source, "npm_sha256": npm_sha256,
                    "run": run, "attempt": attempt, "target": target, "version": version}
        require(self.receipt == receipt_sha256 and isinstance(self.request, str)
                and SHA256.fullmatch(self.request) and _publisher_matches(target, self.publisher)
                and isinstance(self.final, dict) and self.result == sha(encode(self.final))
                and all(self.final.get(k) == v for k, v in expected.items())
                and all(type(self.final[k]) is int for k in ("run", "attempt")),
                "signing result does not match the release attempt")
        if "-unknown-linux-" in target:
            require(self.request == self.result, "unexpected Linux signing result")
        require(all(checks.get(k) == v for k, v in self.checks().items()),
                "signing checks do not match the verified bytes")
        return asdict(self)


def _signing_receipt(record, approved_request, receipt, identity):
    return SigningReceipt(approved_request, sha(encode(record)), identity, sha(encode(receipt)),
                          record, receipt["sha256"])


def seal_signed(payload: Path, output: Path, original: dict, *, approved_request: str,
                approved_result: str, identity: DeveloperID | Authenticode):
    """Verify externally signed binaries before producing exactly one final archive."""
    final, manifest = _approved(payload, original, approved_request, approved_result)
    target = final["target"]
    mac = target.endswith("-apple-darwin")
    require((mac and isinstance(identity, DeveloperID))
            or (target.endswith("-windows-msvc") and isinstance(identity, Authenticode)),
            "missing platform signing authority")
    for kind, binary in final["binaries"].items():
        path = (payload / binary["path"]).absolute()
        if mac:
            _mac(path, kind, identity)
        else:
            _windows(path, kind, identity, target)
    # A changed tree must never leave a usable receipt in the handoff folder.
    with tempfile.TemporaryDirectory(dir=output.parent) as scratch:
        stage = Path(scratch) / "signed"
        receipt = _seal(payload, stage, signed_output=True)
        require(receipt["manifest"] == manifest, "changed after platform verification")
        evidence = _signing_receipt(final, approved_request, receipt, asdict(identity))
        require(not os.path.lexists(output), "choose a fresh signing output directory")
        stage.rename(output)
    return receipt, evidence


def verify_linux(payload: Path, archive: Path, original: dict, *, approved_request: str,
                 approved_receipt: str,
                 public_key: bytes, archive_signature: bytes, helper_signature: bytes):
    """Verify detached Ed25519 signatures over the exact archive and installer bytes."""
    final, manifest = _approved(payload, original, approved_request, approved_request)
    require("-unknown-linux-" in final["target"], "Linux target required")
    raw = _read(archive.with_name(archive.name + ".json"), 1 << 20)
    receipt = json.loads(raw)
    require(raw == encode(receipt) and sha(raw) == approved_receipt, "wrong approved seal receipt")
    helper = final["binaries"]["helper"]
    data = _read(archive, MAX_ARCHIVE)
    require(receipt["archive"] == archive.name and receipt["manifest"] == manifest
            and receipt["build"]["target"] == final["target"]
            and receipt["build"]["version"] == final["version"]
            and len(data) == receipt["bytes"] and sha(data) == receipt["sha256"],
            "changed Linux package")
    executable = _read(payload / helper["path"], MAX_ARCHIVE)
    require(sha(executable) == helper["sha256"], "changed Linux helper")
    publisher = Ed25519PublicKey.from_public_bytes(public_key)
    publisher.verify(archive_signature, data)
    publisher.verify(helper_signature, executable)
    identity = {"key": sha(public_key), "archiveSignature": sha(archive_signature),
                "helperSignature": sha(helper_signature)}
    return _signing_receipt(final, approved_request, receipt, identity)
