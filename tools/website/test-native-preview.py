"""Exercise the unpublished website with fake pins, without publishing any files."""
from html import unescape
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

from native_installers import ROOT, preview, sha


def fixtures():
    targets = json.loads((ROOT / "tools/native-cli/runtime-pins.json").read_bytes())["targets"]
    for target, pin in targets.items():
        if not pin:
            continue
        ext = ".exe" if "windows" in target else ""
        key = f"targets/{sha(target.encode())}.relavium-installer-1-{target}{ext}"
        yield target, {"version": "0.2.1", "helper": key, "size": 12456789, "bytes": 73400320}


def check_bash(site):
    # The browser test separately checks the clipboard against this exact code element.
    source = (site / "index.html").read_text(encoding="utf-8")
    block = source.partition("data-install-command>")[2].partition("</div>")[0]
    match = re.search(r'<code[^>]*>([^<]+)</code', block)
    if not match:
        raise AssertionError("Missing Bash command")
    command = unescape(match[1])
    script = site / "install-v1.sh"
    body = script.read_bytes()
    if not body or sha(body) not in command:
        raise AssertionError("Missing script digest")

    work = site.parent
    # Record any attempt to launch Bash on downloaded bytes, even when a failed
    # transfer supplied the complete script. Never run the installer itself.
    bash = work / "bash"
    bash.write_text('''#!/bin/sh
if [ "$1" = -c ]; then exec /bin/bash "$@"; fi
: > launched
cmp "$1" "$SCRIPT"
''')
    curl = work / "curl"
    curl.write_text('''#!/bin/sh
set -eu
[ "$1" = -q ]
while [ "$#" -gt 0 ]; do
    case "$1" in
        -q|-fsS) ;;
        -m) shift; [ "$1" = 30 ];;
        --max-filesize) shift; [ "$1" = "$SIZE" ];;
        -o) shift; output="$1";;
        -w) shift; [ "$1" = "%{http_code}" ];;
        https://site.rehearsal.invalid/install-v1.sh) ;;
        *) exit 2;;
    esac
    shift
done
echo "$output" > destination
cat response > "$output"
printf "%s" "$STATUS"
exit "$RESULT"
''')
    for executable in (bash, curl):
        executable.chmod(0o700)
    env = {"PATH": f"{work}:/usr/bin:/bin:/sbin", "SCRIPT": str(script), "SIZE": str(len(body))}
    for name, data, status, result in (
        ("ok", body, 200, 0),
        ("no content", b"", 200, 0),
        ("incomplete", body[:-1], 200, 0),
        ("wrong digest", body[:-1] + b"x", 200, 0),
        ("too large", body * 4, 200, 0),
        ("late failure", body, 200, 18),
        ("interrupted transfer", body[:80], 200, 28),
        ("partial response", body, 206, 0),
        ("redirect", body, 302, 0),
        ("bad status", body, 500, 0),
    ):
        (work / "response").write_bytes(data)
        attempted = work / "launched"
        attempted.unlink(missing_ok=True)
        destination = work / "destination"
        destination.unlink(missing_ok=True)
        run = subprocess.run(["/bin/bash", "-c", command], cwd=work, capture_output=True,
                             env={**env, "STATUS": str(status), "RESULT": str(result)}, timeout=10)
        expected = name == "ok"
        if attempted.exists() != expected or (run.returncode == 0) != expected:
            raise AssertionError((name, run.returncode, attempted.exists(), run.stderr))
        if Path(destination.read_text().strip()).exists():
            raise AssertionError(f"Temporary installer retained after {name}")


def run():
    targets = dict(fixtures())
    for releases in (targets, {t: v for t, v in targets.items() if "windows" in t}):
        with tempfile.TemporaryDirectory() as home:
            site = Path(home) / "preview"
            preview(site, releases)
            if releases == targets:
                check_bash(site)
            subprocess.run(["node", "tools/website/smoke.mjs"], check=True, cwd=ROOT,
                           env={**os.environ, "RELAVIUM_WEBSITE_ROOT": str(site)}, timeout=150)


if __name__ == "__main__":
    run()
