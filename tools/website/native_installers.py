"""Render a private site from a separately approved, restorable release inventory."""
import argparse
import hashlib
import importlib.util
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
WINDOWS = "-pc-windows-msvc"
TARGET = re.compile(r"(?:aarch64|x86_64)-(?:pc-windows-msvc|apple-darwin|unknown-linux-gnu)|x86_64-unknown-linux-musl")
HASH = re.compile(r"[0-9a-f]{64}")
VERSION = re.compile(r"0(?:\.(?:0|[1-9]\d{0,8})){2}", re.ASCII)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def site_origin(production):
    return "https://relavium.ai" if production else "https://site.rehearsal.invalid"


def pin_downloads(template, production):
    if template.count("@DOWNLOADS@") != 1:
        raise ValueError("Expected a single installer download origin")
    origin = "https://downloads.relavium.ai" if production else "https://downloads.rehearsal.invalid"
    return template.replace("@DOWNLOADS@", origin)


def approved(vault, root, identity, approval):
    """Only a rehearsal may use a caller-supplied root."""
    sys.path.insert(0, str(HERE.parent / "native-cli"))
    from inventory import REHEARSAL, read, restore, reviewed
    if not HASH.fullmatch(identity) or sha(read(vault / identity / "approval.json")) != approval:
        raise ValueError("Expected independent inventory and approval digests")
    with tempfile.TemporaryDirectory() as temp:
        restore(vault, Path(temp) / "restored", read(root), identity)
    head = reviewed(vault, identity)
    if head["purpose"] != REHEARSAL:
        raise ValueError("Expected a rehearsal inventory")
    return _releases(head, previous=lambda key: reviewed(vault, key))


def _releases(head, *, previous=None):
    releases = {}
    for target, channel in head["channels"].items():
        stable = channel["stable"]
        rows = [r for r in channel["releases"] if r["version"] == stable]
        if len(rows) != 1:
            raise ValueError("Expected one stable release per target")
        row = rows[0]
        record = head
        while record["plan"]["action"] != "release" or record["plan"]["tag"] != "v" + stable:
            if previous is None or record["plan"]["previous"] is None:
                raise ValueError("Missing stable release in the approved inventory")
            record = previous(record["plan"]["previous"])
        proof = record["proofs"][target]
        helper = proof["helper"]
        obj = record["objects"][helper]
        if (proof["checks"]["archive"] != row["sha256"]
                or proof["checks"]["helper"] != obj["sha256"]
                or not helper.startswith("targets/" + obj["sha256"] + ".")
                or row["minLauncher"] > 1):
            raise ValueError("Unverified installer or unsupported launcher")
        releases[target] = {"version": stable, "bytes": row["bytes"], "helper": helper, "size": obj["bytes"]}
    return releases


def windows_commands(script, *, production=False):
    """The clipboard and CMD file run the same pinned PowerShell bytes."""
    if not script or not script.isascii():
        raise ValueError("Missing or invalid PowerShell installer")
    ps = (
        "& { $ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Net.Http; "
        "$h=[Net.Http.HttpClientHandler]::new(); $h.AllowAutoRedirect=$false; "
        "$c=[Net.Http.HttpClient]::new($h); try { $c.Timeout='00:00:30'; "
        f"$c.MaxResponseContentBufferSize={len(script)}; "
        f"$r=$c.GetAsync('{site_origin(production)}/install-v1.ps1').GetAwaiter().GetResult(); "
        "if ([int]$r.StatusCode -ne 200) { throw 'Unexpected response' }; "
        "$b=$r.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult() "
        "} finally { $c.Dispose() }; "
        "$hash=(Get-FileHash -InputStream ([IO.MemoryStream]::new($b)) -Algorithm SHA256).Hash; "
        f"if ($hash -ne '{sha(script)}') {{ throw 'Installer verification failed' }}; "
        "& ([ScriptBlock]::Create([Text.Encoding]::ASCII.GetString($b))) }"
    )
    cmd = ('"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" '
           f'-NoLogo -NoProfile -NonInteractive -Command "{ps}"')
    return ps, cmd


def handoff(script, *, production=False):
    _, cmd = windows_commands(script, production=production)
    return ('@echo off\r\nsetlocal DisableDelayedExpansion\r\n'
            f'{cmd}\r\n'
            'if errorlevel 1 exit /b 1\r\nexit /b 0\r\n').encode("ascii")


def validate_release(target, spec):
    """Check a release before interpolating it into the page or shell scripts."""
    if (not isinstance(target, str) or not TARGET.fullmatch(target)
            or not isinstance(spec, dict) or not isinstance(spec.get("helper"), str)
            or not isinstance(spec.get("version"), str)):
        raise ValueError("Malformed installer reference")
    size = spec.get("size")
    digest = spec["helper"].removeprefix("targets/").split(".")[0]
    ext = ".exe" if target.endswith(WINDOWS) else ""
    if (not HASH.fullmatch(digest)
            or spec["helper"] != f"targets/{digest}.relavium-installer-1-{target}{ext}"
            or not VERSION.fullmatch(spec["version"])
            or type(size) is not int or not 0 < size <= 32 << 20
            or type(spec.get("bytes")) is not int or not 0 < spec["bytes"] <= 128 << 20):
        raise ValueError("Malformed installer reference")
    return ext, size, digest


def scripts(releases):
    return _scripts(releases, production=False)


def _publisher_pin(target, spec, production):
    if not production:
        return ""
    publisher = spec.get("publisher", {})
    if not isinstance(publisher, dict):
        raise ValueError("Missing approved publisher")
    if target.endswith(WINDOWS):
        cert = publisher.get("certificate")
        if not isinstance(cert, str) or not HASH.fullmatch(cert):
            raise ValueError("Missing approved Authenticode publisher")
        return f"; $publisher = '{cert}'"
    if target.endswith("-apple-darwin"):
        team = publisher.get("team")
        if not isinstance(team, str) or not re.fullmatch("[A-Z0-9]{10}", team):
            raise ValueError("Missing approved Developer ID team")
        return f"; team={team}"
    return ""


def _scripts(releases, *, production):
    if not releases:
        raise ValueError("No approved targets")
    shell = []
    windows = []
    for target, spec in sorted(releases.items()):
        ext, size, digest = validate_release(target, spec)
        pin = _publisher_pin(target, spec, production)
        if ext:
            windows.append(f"        '{target}' {{ $hash = '{digest}'; $size = {size}{pin} }}")
        else:
            shell.append(f"    {target}) hash={digest}; size={size}{pin} ;;")

    def fill(ext, lines):
        template = pin_downloads((HERE / f"native-install.{ext}").read_text(encoding="ascii"), production)
        if template.count("# @PINS@") != 1:
            raise ValueError("Missing installer pins")
        return template.replace("# @PINS@", "\n".join(lines)).encode("ascii")

    ps = fill("ps1", windows)
    return {"install-v1.sh": fill("sh", shell), "install-v1.ps1": ps,
            "install-v1.cmd": handoff(ps, production=production)}


def preview(out, releases):
    return _preview(out, releases, production=False)


def production_preview(out, vault, identity, approval):
    """Use a restored, approved production head. Never accept a root or target override."""
    sys.path.insert(0, str(HERE.parent / "native-cli"))
    from inventory import PRODUCTION, production_review
    head = production_review(vault, identity, approval)
    targets = sorted(head["channels"])
    if (head["purpose"] != PRODUCTION or not targets
            or head["plan"]["targets"] != targets or sorted(head["proofs"]) != targets):
        raise ValueError("Expected an approved production release for every selected platform")
    for target, proof in head["proofs"].items():
        build = proof["build"]
        if (build["hostProfile"] != "distribution" or "testRootSha256" in build
                or build.get("rootSha256") != head["root"] or not proof.get("signing")
                or build["target"] != target or build["version"] != head["channels"][target]["stable"]):
            raise ValueError("Installer lacks production qualification")
    releases = _releases(head)
    for target, row in releases.items():
        # production_review has matched the receipt against the tracked target pins.
        row["publisher"] = head["proofs"][target]["signing"]["publisher"]
    return _preview(out, releases, production=True)


def preview_output(out):
    if not out.name or ".." in out.parts or os.path.lexists(out):
        raise ValueError("Use a new private directory outside the checkout")
    parent = out.parent.resolve(strict=True)
    if (parent == parent.parent or parent.is_relative_to(ROOT) or not parent.is_dir()
            or out.parent.is_symlink() or (os.name == "nt" and out.parent.is_junction())):
        raise ValueError("Expected an ordinary preview workspace outside the checkout")
    info = parent.stat()
    if os.name != "nt" and (info.st_uid != os.geteuid() or info.st_mode & 0o077):
        raise ValueError("Expected a private preview workspace")
    return parent / out.name


def _preview(out, releases, *, production):
    from native_preview import render
    destination = preview_output(out)
    parent = destination.parent.stat()
    files = _scripts(releases, production=production)
    spec = importlib.util.spec_from_file_location("deploy", ROOT / "infra/hetzner/website-deploy.py")
    deploy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(deploy)
    with tempfile.TemporaryDirectory(dir=destination.parent) as scratch:
        work = Path(scratch) / "site"
        work.mkdir(mode=0o700)
        original = ROOT / "site"
        for file in original.rglob("*"):
            name = file.relative_to(original).as_posix()
            if file.is_file() and not file.is_symlink() and deploy.is_public_file(name):
                (work / name).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(file, work / name)
        for name, data in files.items():
            with (work / name).open("xb") as stream:
                stream.write(data)
        render(work, releases, production=production)
        names = [p.relative_to(work).as_posix() for p in work.rglob("*") if p.is_file()]
        # Both modes stay private. The live receiver rejects the extra installer files.
        archive = deploy.release_bytes(work, names, rehearsal=True)
        deploy.inspect_archive(archive, rehearsal=True)
        if (preview_output(out) != destination
                or not os.path.samestat(parent, destination.parent.stat())):
            raise ValueError("Preview directory changed during rendering")
        work.rename(destination)
    return sha(archive)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--rehearsal", action="store_true",
                      help="Read 1.root.json from the private rehearsal working directory")
    mode.add_argument("--production-preview", action="store_true",
                      help="Use the approved production root and origins in a private preview only")
    for name in ("vault", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--inventory", required=True)
    parser.add_argument("--approval", required=True)
    args = parser.parse_args()
    if args.production_preview:
        print(production_preview(args.out, args.vault, args.inventory, args.approval))
    else:
        rehearsal_root = Path.cwd() / "1.root.json"
        print(preview(args.out, approved(args.vault, rehearsal_root, args.inventory, args.approval)))
