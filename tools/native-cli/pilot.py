"""Run from a clean CI checkout. Never expose a rehearsal package as an artifact."""
import json
import os
from pathlib import Path
import tempfile

import build
from exercise import exercise


def pilot():
    base = Path(os.environ["RUNNER_TEMP"]).resolve()
    target = build.host()
    build.require(target == os.environ["EXPECTED_TARGET"], "unexpected host")
    arch = "arm64" if target.startswith("aarch64-") else "x64"
    build.require(build.run(["node", "-p", "process.arch"], quiet=True) == arch,
                  "unexpected build Node architecture")
    with tempfile.TemporaryDirectory(dir=base) as temp:
        work = Path(temp)
        tree = work / "tree"
        archive = build.fetch(work, target)
        build.build(archive, tree, base / "native-candidate")
        if target == "x86_64-apple-darwin":
            # The locked Python signer has no Intel Mac wheel. Never fall back
            # to this narrower check on a host that should test updates.
            result = exercise(tree, work / "artifacts", pairs=0)
            receipt = result["receipt"]
            print(json.dumps({"scope": "isolated-install-only", "target": target,
                              "version": receipt["build"]["version"], "sha256": receipt["sha256"],
                              "result": "pass"}))
            return
        from rehearse import rehearse
        rehearse(tree)


if __name__ == "__main__":
    pilot()
