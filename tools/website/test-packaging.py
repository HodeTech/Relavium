"""Local packaging checks for Linux and macOS. No deployment or network access."""

import contextlib
import importlib.util
import io
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
BUNDLE = [sys.executable, "infra/hetzner/website-deploy.py", "bundle"]


class WebsitePackaging(unittest.TestCase):
    def check_icons(self, root):
        brand = root / "assets/brand"
        site = root / "site/assets"

        def check_png(image, size):
            data = image.read_bytes()
            self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
            self.assertEqual(struct.unpack_from(">II", data, 16), (size, size))
            return data

        sizes = (16, 20, 24, 32, 40, 48, 64, 96, 128, 180, 192, 256, 512, 1024)
        png = {n: check_png(brand / f"png/relavium-{n}.png", n) for n in sizes}
        self.assertEqual(check_png(site / "favicon-32.png", 32), png[32])
        check_png(site / "apple-touch-icon.png", 180)
        self.assertEqual((site / "favicon.svg").read_bytes(), (brand / "relavium.svg").read_bytes())
        ico = (brand / "relavium.ico").read_bytes()
        self.assertEqual(struct.unpack_from("<HHH", ico), (0, 1, 7))
        for i, size in enumerate((16, 24, 32, 48, 64, 128, 256)):
            width, height, length, start = struct.unpack_from("<BB6xII", ico, 6 + 16 * i)
            self.assertEqual((width or 256, height or 256), (size, size))
            self.assertEqual(ico[start:start + length], png[size])
        icns = (brand / "relavium.icns").read_bytes()
        self.assertEqual(struct.unpack_from(">4sI", icns), (b"icns", len(icns)))
        self.assertIn(b"ic10", icns)

    def test_release_manual_uses_the_reviewed_revision(self):
        spec = importlib.util.spec_from_file_location("manual", ROOT / "tools/website/build-docs.py")
        manual = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(manual)
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "release.html"
            revision = "0123456789" * 4
            manual.main(["--revision", revision], target)
            contents = target.read_text(encoding="utf-8")
            self.assertIn(f'data-revision="{revision}"', contents)
            self.assertIn(f'/blob/{revision}/', contents)
            self.assertNotIn('/blob/main/', contents)
            with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                manual.main(["--revision", "main"], target)
            self.assertEqual(target.read_text(encoding="utf-8"), contents)
            with patch.object(Path, "replace", side_effect=OSError("no space")), self.assertRaises(OSError):
                manual.main([], target)
            self.assertEqual(target.read_text(encoding="utf-8"), contents)
            self.assertEqual(list(target.parent.iterdir()), [target])

    def test_tracked_icons(self):
        self.check_icons(ROOT)

    def test_rejects_an_output_path(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "existing"
            target.write_bytes(b"keep")
            result = subprocess.run([*BUNDLE, target], cwd=ROOT, capture_output=True, timeout=10)
            self.assertEqual(target.read_bytes(), b"keep")
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, b"")
            self.assertIn(b"Unsupported", result.stderr)

    def test_bundle_uses_the_checkout_even_from_another_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            result = subprocess.run([sys.executable, ROOT / BUNDLE[1], "bundle"], cwd=directory,
                                    capture_output=True, timeout=45, check=True)
            self.assertTrue(result.stdout)
            with tarfile.open(fileobj=io.BytesIO(result.stdout), mode="r:") as archive:
                names = archive.getnames()
            self.assertIn("docs/index.html", names)
            stations = [name for name in names if name.startswith("assets/station")]
            self.assertEqual(stations, ["assets/station.jpg"])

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
        version = subprocess.check_output([node, "-p", "process.versions.node"], text=True)
        if tuple(map(int, version.strip().split("."))) < (22, 18, 0):
            self.skipTest("brand export requires Node 22.18 or newer")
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
            self.check_icons(root)
            self.assertFalse(list(brand.glob(".export-*")))


if __name__ == "__main__":
    unittest.main()
