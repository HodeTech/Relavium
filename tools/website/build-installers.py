"""Embed one reviewed installer into both standalone downloads and pin the CMD handoff."""

import argparse
import hashlib
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "site"
START = "// BEGIN common installer\n"
END = "// END common installer\n"


def update(path, text, check):
    if path.read_bytes() == text.encode("utf-8"):
        return
    if check:
        raise SystemExit(f"Regenerate {path.name} with python3 tools/website/build-installers.py")
    path.write_bytes(text.encode("utf-8"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    check = parser.parse_args().check
    common = Path(__file__).with_name("install-common.cjs").read_text(encoding="ascii")
    # Keep downloads self-contained, including the package consumer's Node floor policy.
    policy = (ROOT / "tools/cli-package/install-compat.cjs").read_text(encoding="ascii")
    reference = "const installCompat = require('../cli-package/install-compat.cjs');"
    if common.count(reference) != 1 or policy.count("module.exports = ") != 1:
        raise SystemExit("Invalid Node compatibility module")
    common = common.replace(reference, policy.replace("module.exports = ", "const installCompat = ").rstrip())
    for name in ("install.sh", "install.ps1"):
        script = SITE / name
        source = script.read_text(encoding="ascii")
        if source.count(START) != 1 or source.count(END) != 1:
            raise SystemExit(f"Invalid markers in {name}")
        platform, stop = ("unix", "\nRELAVIUM_INSTALL\n") if name == "install.sh" else ("windows", "\n'@\n")
        body = Path(__file__).with_name(f"install-{platform}.cjs").read_text(encoding="ascii")
        if source.count(stop) != 1:
            raise SystemExit(f"Invalid program boundary in {name}")
        update(script, source.split(START)[0] + START + common + END + body.rstrip() + stop +
               source.split(stop)[1], check)
    digest = hashlib.sha256((SITE / "install.ps1").read_bytes()).hexdigest()
    cmd = SITE / "install.cmd"
    content, count = re.subn(r"\$hash -ne '(?:SHA256|[a-f0-9]{64})'", f"$hash -ne '{digest}'",
                             cmd.read_text(encoding="ascii"))
    if count != 1:
        raise SystemExit("Missing installer digest")
    update(cmd, content, check)


if __name__ == "__main__":
    main()
