"""Exercise the unpublished website with fake pins, without publishing any files."""
import json
import os
from pathlib import Path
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


def run():
    targets = dict(fixtures())
    for releases in (targets, {t: v for t, v in targets.items() if "windows" in t}):
        with tempfile.TemporaryDirectory() as home:
            site = Path(home) / "preview"
            preview(site, releases)
            subprocess.run(["node", "tools/website/smoke.mjs"], check=True, cwd=ROOT,
                           env={**os.environ, "RELAVIUM_WEBSITE_ROOT": str(site)}, timeout=150)


if __name__ == "__main__":
    run()
