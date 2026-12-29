"""Exercise the unpublished website with fake pins, without publishing any files."""
from html import unescape
import json
import os
from pathlib import Path
import re
import subprocess
import shutil
import unittest
import tempfile

from native_installers import ROOT, _preview, _scripts, preview, sha, site_origin
from native_preview import SOURCE, render


def fixtures():
    targets = json.loads((ROOT / "tools/native-cli/runtime-pins.json").read_bytes())["targets"]
    for target, pin in targets.items():
        if not pin:
            continue
        ext = ".exe" if "windows" in target else ""
        key = f"targets/{sha(target.encode())}.relavium-installer-1-{target}{ext}"
        yield target, {"version": "0.2.1", "helper": key, "size": 12456789, "bytes": 73400320}


def check_bash(site, production=False):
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
        --proto) shift; [ "$1" = =https ];;
        --connect-timeout) shift; [ "$1" = 10 ];;
        --max-time) shift; [ "$1" = 30 ];;
        --max-filesize) shift; [ "$1" = "$SIZE" ];;
        -o) shift; output="$1";;
        -w) shift; [ "$1" = "%{http_code}" ];;
        "$URL") ;;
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
    private = work / "temp space"
    private.mkdir()
    env = {"TMPDIR": str(private), "URL": site_origin(production) + "/install-v1.sh",
           "PATH": f"{work}:/usr/bin:/bin:/sbin", "SCRIPT": str(script), "SIZE": str(len(body))}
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
        location = Path(destination.read_text().strip())
        if location.parent != private or location.exists():
            raise AssertionError(f"Temporary installer retained after {name}")


class PreviewTests(unittest.TestCase):
    def test_source_and_linked_files_stay_unchanged(self):
        def snapshot():
            return [(f.stat().st_mtime_ns, f.read_bytes()) for f in
                    (SOURCE / "index.html", SOURCE / "styles.css", SOURCE / "script.js")]
        before = snapshot()
        releases = dict(fixtures())
        with self.assertRaisesRegex(ValueError, "separate site copy"):
            render(SOURCE, releases)
        for kind in ("hardlink", "symlink"):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory(dir=SOURCE.parent) as tmp:
                site = Path(tmp)
                for name in ("script.js", "index.html"):
                    shutil.copyfile(SOURCE / name, site / name)
                link = os.link if kind == "hardlink" else os.symlink
                link(SOURCE / "styles.css", site / "styles.css")
                with self.assertRaisesRegex(ValueError, "independent"):
                    render(site, releases)
                self.assertEqual(snapshot(), before)

    def test_production_handoff_uses_pinned_publishers(self):
        targets = dict(fixtures())
        for target, spec in targets.items():
            if target.endswith(("darwin", "msvc")):
                with self.assertRaises(ValueError):
                    _scripts({target: spec}, production=True)
                spec["publisher"] = {"team": "A123456789", "certificate": "e" * 64}
        scripts = _scripts(targets, production=True)
        shell = scripts["install-v1.sh"]
        ps = scripts["install-v1.ps1"]
        for check in [b"team=A123456789", b"/usr/bin/codesign", b"/usr/sbin/spctl"]:
            self.assertLess(shell.index(check), shell.index(b'"$file" setup'))
        for check in [b"e"*64, b"Get-AuthenticodeSignature", b"SignerCertificate.RawData",
                      b"$actual -ne $publisher"]:
            self.assertLess(ps.index(check), ps.index(b"& $file setup"))
        with tempfile.TemporaryDirectory() as home:
            site = Path(home).resolve() / "preview"
            _preview(site, targets, production=True)
            check_bash(site, production=True)
            check_browser(site, production=True)

    def test_browser(self):
        run()


def run():
    targets = dict(fixtures())
    for releases in (targets, {t: v for t, v in targets.items() if "windows" in t}):
        with tempfile.TemporaryDirectory() as home:
            site = Path(home) / "preview"
            preview(site, releases)
            if releases == targets:
                check_bash(site)
            check_browser(site)


def check_browser(site, *, production=False):
    command = ["node", "tools/website/smoke.mjs"]
    if production:
        command.append("--production-preview")
    subprocess.run(command, check=True, cwd=ROOT,
                   env={**os.environ, "RELAVIUM_WEBSITE_ROOT": str(site)}, timeout=150)


if __name__ == "__main__":
    unittest.main()
