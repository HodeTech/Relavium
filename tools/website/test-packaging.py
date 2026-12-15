"""Local packaging checks for Linux and macOS. No deployment or network access."""

import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
BUNDLE = [sys.executable, "infra/hetzner/website-deploy.py", "bundle"]


class WebsitePackaging(unittest.TestCase):
    def test_rejects_an_output_path(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "existing"
            target.write_bytes(b"keep")
            result = subprocess.run([*BUNDLE, target], cwd=ROOT, capture_output=True, timeout=10)
            self.assertEqual(target.read_bytes(), b"keep")
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, b"")
            self.assertIn(b"Unsupported", result.stderr)

    def test_rejects_a_terminal(self):
        master, slave = os.openpty()
        try:
            result = subprocess.run(
                BUNDLE, cwd=ROOT, stdout=slave, stderr=subprocess.PIPE, timeout=10
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"Redirect", result.stderr)
        finally:
            os.close(slave)
            os.close(master)

    @unittest.skipUnless(sys.platform == "darwin", "requires macOS image utilities")
    def test_export_without_path_lookup(self):
        node = shutil.which("node")
        self.assertIsNotNone(node)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            brand = root / "assets/brand"
            site = root / "site/assets"
            brand.mkdir(parents=True)
            site.mkdir(parents=True)
            for name in ("export.ts", "relavium.svg"):
                shutil.copyfile(ROOT / "assets/brand" / name, brand / name)
            subprocess.run(
                [node, brand / "export.ts"], cwd=root, check=True, timeout=60,
                env={"PATH": str(root), "TMPDIR": str(root)},
            )
            for image in (brand / "relavium.icns", brand / "relavium.ico", site / "favicon-32.png"):
                self.assertGreater(image.stat().st_size, 0)


if __name__ == "__main__":
    unittest.main()
