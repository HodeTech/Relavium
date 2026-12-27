"""Run from a clean CI checkout. Never expose a rehearsal package as an artifact."""
import os
from pathlib import Path
import tempfile

import build
from rehearse import rehearse


def pilot():
    base = Path(os.environ["RUNNER_TEMP"]).resolve()
    build.require(build.host() == os.environ["EXPECTED_TARGET"], "unexpected host")
    with tempfile.TemporaryDirectory(dir=base) as temp:
        work = Path(temp)
        tree = work / "tree"
        archive = build.fetch(work, build.host())
        build.build(archive, tree, base / "native-candidate")
        rehearse(tree)


if __name__ == "__main__":
    pilot()
