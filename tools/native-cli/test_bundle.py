import io
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch
from host_build import host_environment, build_host
import zipfile

from bundle import check_path, cli_paths, encode, inventory, seal, sha, write_archive
from exercise import exercise, main


class Bundling(unittest.TestCase):
    def test_cli_only_writes_new_siblings_in_a_private_workspace(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp).resolve()
            tree = work / "tree"
            tree.mkdir()
            out = work / "artifacts"
            self.assertEqual(cli_paths(tree, out), (tree, out))
            for invalid in (tree, tree / "sub", tree / ".." / "other", work.parent / "other"):
                with self.subTest(path=invalid), self.assertRaises(ValueError):
                    cli_paths(tree, invalid)
            if os.name != "nt":
                out.symlink_to(work / "missing")
                with self.assertRaises(ValueError):
                    cli_paths(tree, out)
                out.unlink()
                work.chmod(0o750)
                with self.assertRaises(ValueError):
                    cli_paths(tree, out)

    def test_exercise_cli_uses_only_fixed_private_workspace_paths(self):
        with tempfile.TemporaryDirectory() as temp:
            work = Path(temp).resolve()
            (work / "tree").mkdir()
            with patch.object(Path, "cwd", return_value=work), patch("exercise.exercise", return_value={}) as run, \
                    patch("sys.stdout", io.StringIO()), patch("sys.stderr", io.StringIO()):
                for option in ("--payload", "--output"):
                    with self.assertRaises(SystemExit):
                        main([option, "../other"])
                run.assert_not_called()
                main(["--pairs", "30"])
                run.assert_called_once_with(work / "tree", work / "artifacts", 30)

    def test_exercise_rejects_invalid_counts_before_building(self):
        with patch("exercise.build_host") as build:
            for pairs in (-1, 101, False, "--help", "1", 1.0):
                with self.subTest(pairs=pairs), self.assertRaisesRegex(ValueError, "pairs"):
                    exercise(Path("tree"), Path("artifacts"), pairs)
            build.assert_not_called()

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
                         "node_modules/relavium/drizzle/meta/_journal.json", "node_modules/relavium/drizzle/0001.sql",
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

    def test_build_environment_and_isolated_cargo_output(self):
        with patch.dict("os.environ", {"NPM_TOKEN": "fixture", "RUSTFLAGS": "untrusted",
                                      "AWS_SESSION_TOKEN": "test"}, clear=True):
            self.assertEqual(host_environment(), {})
        with tempfile.TemporaryDirectory() as directory, patch("host_build.subprocess.run") as run, \
                patch("host_build.host", return_value="aarch64-apple-darwin"):
            (Path(directory) / "build.json").write_bytes(encode({"target":"aarch64-apple-darwin"}))
            targets = set()
            for fixture in [True, False]:
                with self.assertRaises(FileNotFoundError):
                    build_host(Path(directory), fixtures=fixture)
                args = run.call_args.args[0]
                self.assertIn("--offline", args)
                targets.add(args[args.index("--target-dir") + 1])
            self.assertEqual(len(targets), 2)

    def test_host_copies_both_executables(self):
        import os
        def compile(args, **kwargs):
            path = Path(args[args.index("--target-dir") + 1]) / "aarch64-apple-darwin/release"
            path.mkdir(parents=True)
            for name in ["launcher", "maintain"]:
                (path / (name + (".exe" if os.name == "nt" else ""))).write_bytes(b"host")
        with tempfile.TemporaryDirectory() as directory, patch("host_build.subprocess.run", compile), \
                patch("host_build.write_notices"), patch("host_build.host", return_value="aarch64-apple-darwin"):
            root = Path(directory)
            (root / "build.json").write_bytes(encode({"target": "aarch64-apple-darwin"}))
            (root / "rust-sbom.json").write_bytes(b"{}")
            build_host(root)
            self.assertEqual(len(list(root.glob("launcher*")) + list(root.glob("maintain*"))), 2)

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
