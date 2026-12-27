import io
from pathlib import Path
import tarfile
import tempfile
import unittest
import zipfile

from bundle import check_path, encode, inventory, seal, sha, write_archive


class Bundling(unittest.TestCase):
    def test_windows_aliases_and_unsafe_paths(self):
        for name in ["", ".","a/../b","a//b","c:foo","bad\\file","nUL.js","foo. ",
                     "sub/PRN","COM1.log","Lpt3","file\n","/absolute","a/x.", "a/CONIN$",
                     "a/aux .txt", "a/<", "b/"+"x"*241]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                check_path(name)
        check_path("node_modules/@relavium/example/index.js")

    def test_ordinary_files_only(self):
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            (folder / "bad.map").write_bytes(b"map")
            with self.assertRaises(ValueError):
                inventory(folder)

    def test_host_rejects_private_build_paths(self):
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            for encoding in ["utf8", "utf-16le"]:
                (folder / "maintain").write_bytes(str(Path.home()).encode(encoding))
                with self.assertRaises(ValueError):
                    inventory(folder)

    def test_fixture_is_distinct_from_candidate_and_missing_notices_refuse(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / "tree"
            target = "aarch64-apple-darwin"
            for name in ["launcher", "maintain", "runtime/Relavium", "runtime/LICENSE",
                         "sbom.json", "node_modules/relavium/dist/index.js",
                         "node_modules/relavium/package.json", "node_modules/relavium/LICENSE"]:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"test")
            props = [{"name": "relavium:" + k, "value": v} for k, v in
                     [("target", target), ("cargo-lock-sha256", "0" * 64),
                      ("notices-sha256", sha(b"notices"))]]
            rust = encode({"metadata": {"properties": props}})
            (root / "rust-sbom.json").write_bytes(rust)
            info = {"version": "0.2.0", "target": target, "scope": "release-complete",
                    "hostProfile": "local-fixtures", "hostLockSha256": "0" * 64,
                    "rustSbomSha256": sha(rust), "sbomSha256": sha(b"test")}
            (root / "build.json").write_bytes(encode(info))
            out = Path(temp) / "out"
            with self.assertRaises(ValueError):
                seal(root, out)
            (root / "rust-notices.txt").write_bytes(b"notices")
            result = seal(root, out)
            self.assertEqual(result["build"]["hostProfile"], "local-fixtures")
            (root / "rust-notices.txt").write_bytes(b"tampered")
            with self.assertRaisesRegex(ValueError, "notices"):
                seal(root, out)

    def test_stable_modes_and_paths(self):
        for windows in [True,False]:
            entries = [("files.json",b"{}",0o644), ("launcher",b"cli",0o755)]
            first,second = io.BytesIO(),io.BytesIO()
            for stream in (first,second):
                write_archive(stream, entries, windows)
            self.assertEqual(first.getvalue(), second.getvalue())
            first.seek(0)
            if windows:
                with zipfile.ZipFile(first) as z:
                    self.assertEqual(z.read("relavium/launcher"), b"cli")
            else:
                with tarfile.open(fileobj=first) as z:
                    self.assertEqual(z.getmember("relavium/launcher").mode, 0o755)
