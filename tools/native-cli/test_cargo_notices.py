"""Offline checks for the normal-edge crate inventory and distributable notices."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from cargo_notices import REGISTRY, dependencies, notice_for, write_notices


class CargoNotices(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.target = "aarch64-apple-darwin"
        self.package = {
            "name": "library", "version": "1.2.3", "license": "MIT",
            "source": REGISTRY, "manifest_path": str(self.root / "Cargo.toml"),
        }
        (self.root / "Cargo.lock").write_bytes(b"test lock")
        (self.root / "build.json").write_text(json.dumps({"target": self.target}))
        (self.root / "LICENSE-MIT").write_bytes(
            (Path(__file__).parent / "notices/yoga-layout/LICENSE").read_bytes()
        )
        self.tree = (f"relavium-delivery v0.1.0 ({self.root})\n"
                     "library v1.2.3 (proc-macro)\nlibrary v1.2.3 (proc-macro) (*)")

    def test_only_selected_target_licenses_and_no_absolute_paths(self):
        other = {**self.package, "name": "other"}
        graph = json.dumps({"packages": [self.package, other]})
        with patch("cargo_notices.cargo", side_effect=[graph, self.tree]) as invoke:
            write_notices(self.root, self.root, features="local-fixtures")
        for call in invoke.call_args_list:
            self.assertIn(self.target, call.args)
            self.assertIn("local-fixtures", call.args)
        notice = (self.root / "rust-notices.txt").read_bytes()
        sbom = (self.root / "rust-sbom.json").read_bytes()
        self.assertNotIn(str(self.root).encode(), notice + sbom)
        self.assertIn(b"library 1.2.3 (MIT)", notice)
        self.assertIn(hashlib.sha256(notice).hexdigest().encode(), sbom)
        report = json.loads(sbom)
        self.assertEqual([entry["purl"] for entry in report["components"]], ["pkg:cargo/library@1.2.3"])

    def test_incomplete_or_unpinned_source_stops(self):
        for packages in [[], [self.package] * 2, [{**self.package, "source": None}]]:
            graph = json.dumps({"packages": packages})
            with patch("cargo_notices.cargo", side_effect=[graph, self.tree]), self.assertRaises(ValueError):
                dependencies(self.root, self.target, "")
        self.assertFalse((self.root / "rust-notices.txt").exists())

    def test_missing_or_unsafe_text_blocks_assembly(self):
        path = self.root / "LICENSE-MIT"
        path.unlink()
        (self.root / "NOTICE").write_bytes(b"X" * 800)
        with self.assertRaises(ValueError):
            notice_for(self.package, ())
        for sample in ("", "MIT", str(self.root), "\x00" * 400):
            path.write_text(sample)
            with self.assertRaises(ValueError):
                notice_for(self.package, ())

    def test_licenses_and_combined_notices_require_explicit_review(self):
        for expression in ("GPL-3.0-only", "MIT OR unknown", "MIT AND Apache-2.0", "MIT "):
            with self.subTest(expression=expression), self.assertRaisesRegex(ValueError, "license"):
                notice_for({**self.package, "license": expression}, ())
        combined = dict(self.package, name="aws-lc-rs", version="1.20.0",
                        license="ISC AND (Apache-2.0 OR ISC)")
        (self.root / "LICENSE").write_bytes(b"substitute" * 100)
        with self.assertRaisesRegex(ValueError, "AWS-LC"):
            notice_for(combined, ())
        with patch.object(Path, "read_text", return_value="changed"), self.assertRaisesRegex(
                ValueError, "Apache"):
            notice_for(dict(self.package, name="typed-path", version="0.9.3",
                            license="MIT OR Apache-2.0"), ())

    def test_archive_dependency_keeps_all_alternative_licenses(self):
        package = dict(self.package, name="constant_time_eq", version="0.6.2",
                       license="CC0-1.0 OR MIT-0 OR Apache-2.0")
        (self.root / "LICENSE-MIT").unlink()
        names = ("LICENSE-APACHE", "LICENSE-CC0", "LICENSE-MIT0")
        for name in names:
            (self.root / name).write_text(name * 40)
        notice = notice_for(package, ())
        self.assertIn(package["license"], notice)
        for name in names:
            self.assertIn(name * 40, notice)
        with self.assertRaisesRegex(ValueError, "license"):
            notice_for(dict(package, license="CC0-1.0 OR unknown OR Apache-2.0"), ())

    def test_additional_license_is_required(self):
        package = {**self.package, "license": "(MIT OR Apache-2.0) AND Unicode-3.0"}
        with self.assertRaisesRegex(ValueError, "additional"):
            notice_for(package, ())
        with self.assertRaisesRegex(ValueError, "declared"):
            notice_for({**self.package, "license_file": "../license.txt"}, ())


if __name__ == "__main__":
    unittest.main()
