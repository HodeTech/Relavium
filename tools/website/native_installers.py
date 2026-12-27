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
VERSION = re.compile(r"0(?:\.(?:0|[1-9][0-9]{0,8})){2}")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def approved(vault, root, identity, approval):
    # Import the pinned rehearsal dependencies only in the private build job.
    sys.path.insert(0, str(HERE.parent / "native-cli"))
    from inventory import read, restore, reviewed
    if not HASH.fullmatch(identity) or sha(read(vault / identity / "approval.json")) != approval:
        raise ValueError("Expected independent inventory and approval digests")
    with tempfile.TemporaryDirectory() as temp:
        restore(vault, Path(temp) / "restored", read(root), identity)
    head = reviewed(vault, identity)
    releases = {}
    for target, channel in head["channels"].items():
        stable = channel["stable"]
        row = next(r for r in channel["releases"] if r["version"] == stable)
        record = head
        while record["plan"]["action"] != "release" or record["plan"]["tag"] != "v" + stable:
            record = reviewed(vault, record["plan"]["previous"])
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


def windows_commands(script):
    """The clipboard and CMD file run the same pinned PowerShell bytes."""
    if not script or not script.isascii():
        raise ValueError("Missing or invalid PowerShell installer")
    ps = (
        "& { $ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Net.Http; "
        "$h=[Net.Http.HttpClientHandler]::new(); $h.AllowAutoRedirect=$false; "
        "$c=[Net.Http.HttpClient]::new($h); try { $c.Timeout='00:00:30'; "
        f"$c.MaxResponseContentBufferSize={len(script)}; "
        "$r=$c.GetAsync('https://site.rehearsal.invalid/install-v1.ps1').GetAwaiter().GetResult(); "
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


def handoff(script):
    _, cmd = windows_commands(script)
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
    if not releases:
        raise ValueError("No approved targets")
    shell = []
    windows = []
    for target, spec in sorted(releases.items()):
        ext, size, digest = validate_release(target, spec)
        if ext:
            windows.append(f"        '{target}' {{ $hash = '{digest}'; $size = {size} }}")
        else:
            shell.append(f"    {target}) hash={digest}; size={size} ;;")

    def fill(ext, lines):
        template = (HERE / f"native-install.{ext}").read_text(encoding="ascii")
        if template.count("@PINS@") != 1:
            raise ValueError("Missing installer pins")
        return template.replace("@PINS@", "\n".join(lines)).encode("ascii")

    ps = fill("ps1", windows)
    return {"install-v1.sh": fill("sh", shell), "install-v1.ps1": ps, "install-v1.cmd": handoff(ps)}


def preview(out, releases):
    from native_preview import render
    if os.path.lexists(out) or out.resolve().is_relative_to(ROOT):
        raise ValueError("Use a new private directory outside the checkout")
    files = scripts(releases)
    spec = importlib.util.spec_from_file_location("deploy", ROOT / "infra/hetzner/website-deploy.py")
    deploy = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(deploy)
    with tempfile.TemporaryDirectory(dir=out.parent) as scratch:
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
        render(work, releases)
        names = [p.relative_to(work).as_posix() for p in work.rglob("*") if p.is_file()]
        archive = deploy.release_bytes(work, names, rehearsal=True)
        deploy.inspect_archive(archive, rehearsal=True)
        work.rename(out)
    return sha(archive)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("vault", "root", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--inventory", required=True)
    parser.add_argument("--approval", required=True)
    args = parser.parse_args()
    print(preview(args.out, approved(args.vault, args.root, args.inventory, args.approval)))
