import io
import json
import os
from pathlib import Path
import shlex
import tarfile
import tempfile
import unittest
from unittest.mock import patch
from host_build import host_environment, build_host, check_host, configure_windows_c_paths, prefixes
from host_tools import RUST, platform_sdk, rust_tools
import zipfile

from bundle import contents, check_path, cli_paths, encode, inventory, seal, sha, write_archive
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

    def test_c_dependency_maps_long_and_short_windows_registry_paths(self):
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            compiler = base / "LLVM/bin/clang-cl.exe"
            compiler.parent.mkdir(parents=True)
            compiler.write_bytes(b"fixture")
            cargo = base / "User Name/.cargo"
            short = base / "USERNA~1/CARGO~1"
            settings = {"ProgramFiles": temp, "CARGO_HOME": str(cargo),
                        "AWS_LC_SYS_CC": "other", "AWS_LC_SYS_CFLAGS": "-other"}
            with patch.dict(os.environ, settings), patch("host_build._short_path", return_value=short):
                env = host_environment()
                self.assertFalse(any(key.startswith("AWS_LC_SYS_") for key in env))
                configure_windows_c_paths(env)
                self.assertEqual(env["AWS_LC_SYS_CC"], str(compiler.resolve()))
                self.assertTrue(env["CC_SHELL_ESCAPED_FLAGS"])
                for path in (cargo, short):
                    self.assertIn(f"/clang:-ffile-prefix-map={path}=registry",
                                  shlex.split(env["AWS_LC_SYS_CFLAGS"]))
                    encoded_path = str(path / "src/example.c").encode()
                    with self.assertRaisesRegex(ValueError, "private build"):
                        check_host(encoded_path)
                compiler.unlink()
                with self.assertRaisesRegex(ValueError, "clang-cl"):
                    configure_windows_c_paths(env)

    def test_host_rejects_private_build_paths(self):
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            for encoding in ["utf8", "utf-16le"]:
                (folder / "maintain").write_bytes(str(Path.home()).encode(encoding))
                with self.assertRaises(ValueError):
                    inventory(folder)

    def test_hidden_binary_and_limits_apply_before_encoding(self):
        with tempfile.TemporaryDirectory() as temp:
            tree = Path(temp)
            hidden = tree / ".unreviewed"
            hidden.write_bytes(b"\x7fELF")
            with self.assertRaisesRegex(ValueError, "unexpected executable"):
                inventory(tree)
            hidden.write_bytes(b"data")
            for bound in ("MAX_FILE", "MAX_FILES", "MAX_BYTES"):
                with patch("bundle." + bound, 1), self.assertRaisesRegex(ValueError, "large"):
                    inventory(tree)
            files, _ = inventory(tree)
            hidden.write_bytes(b"diff")
            with self.assertRaisesRegex(ValueError, "changed"):
                list(contents(tree, files, b"{}"))
            hidden.write_bytes(b"data")
            os.link(hidden, tree / "link")
            with self.assertRaisesRegex(ValueError, "ordinary"):
                list(contents(tree, files, b"{}"))

    @unittest.skipIf(os.name == "nt", "symlinks require developer mode")
    def test_both_symlink_spellings_are_remapped_and_rejected(self):
        with tempfile.TemporaryDirectory() as temp:
            home = Path(temp) / "linked-cargo"
            actual = Path(temp) / "real-cargo"
            actual.mkdir()
            home.symlink_to(actual)
            with patch.dict(os.environ, CARGO_HOME=str(home)):
                for path in (home, actual.resolve()):
                    self.assertIn((path, "registry"), prefixes())
                    encoded_path = str(path).encode()
                    with self.assertRaisesRegex(ValueError, "private build"):
                        check_host(encoded_path)

    def test_fixture_is_distinct_from_candidate_and_missing_notices_refuse(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / "tree"
            target = "aarch64-apple-darwin"
            for name in [f"node_modules/relavium/dist/native-fs/{target}.node",
                         "launcher", "maintain", "runtime/Relavium", "runtime/LICENSE",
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
                    "adapterSha256": sha(b"test"),
                    "rust": "1.98.0", "platformSdk": "15.1",
                    "hostProfile": "local-fixtures", "hostLockSha256": "0" * 64,
                    "rustSbomSha256": sha(rust), "sbomSha256": sha(b"test")}
            (root / "build.json").write_bytes(encode(info))
            out = Path(temp) / "out"
            with self.assertRaises(ValueError):
                seal(root, out)
            (root / "rust-notices.txt").write_bytes(b"notices")
            def interrupted(stream, entries, windows):
                stream.write(b"partial")
                raise OSError("interrupted")
            with patch("bundle.write_archive", side_effect=interrupted), self.assertRaises(OSError):
                seal(root, out)
            self.assertFalse(out.exists())
            with patch("bundle.MAX_ARCHIVE", 1), self.assertRaisesRegex(ValueError, "size limit"):
                seal(root, out)
            self.assertFalse(out.exists())
            result = seal(*cli_paths(root, out))
            complete = {file.name: file.read_bytes() for file in out.iterdir()}
            self.assertEqual(sha(complete[result["archive"]]), result["sha256"])
            with self.assertRaises(FileExistsError):
                seal(root, out)
            self.assertEqual(complete, {file.name: file.read_bytes() for file in out.iterdir()})
            if os.name == "posix":
                self.assertEqual({p.stat().st_mode & 0o777 for p in out.iterdir()}, {0o600})
            self.assertEqual(result["build"]["hostProfile"], "local-fixtures")
            (root / "rust-notices.txt").write_bytes(b"tampered")
            with self.assertRaisesRegex(ValueError, "notices"):
                seal(root, out)

    def test_build_environment_and_isolated_cargo_output(self):
        with patch.dict("os.environ", {"NPM_TOKEN": "fixture", "RUSTFLAGS": "untrusted",
                                      "CC": "other", "CXX": "other", "SDKROOT": "other",
                                      "DEVELOPER_DIR": "other", "RUSTUP_TOOLCHAIN": "nightly",
                                      "AWS_SESSION_TOKEN": "test"}, clear=True):
            self.assertEqual(host_environment(), {})
        with tempfile.TemporaryDirectory() as directory, patch("host_build.subprocess.run") as run, \
                patch("host_build.host", return_value="aarch64-apple-darwin"), \
                patch("host_build.rust_tools", return_value=Path("/toolchain/cargo")), \
                patch("host_build.platform_sdk", return_value="15.1"):
            (Path(directory) / "build.json").write_bytes(encode({"target":"aarch64-apple-darwin"}))
            targets = set()
            for _ in range(2):
                with self.assertRaises(FileNotFoundError):
                    build_host(Path(directory), fixtures=True)
                args = run.call_args.args[0]
                self.assertIn("--offline", args)
                targets.add(args[args.index("--target-dir") + 1])
            self.assertEqual(len(targets), 2)

    def test_windows_sdk_records_a_complete_kit_for_the_right_target(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {"ProgramFiles(x86)": folder}):
            root = Path(folder) / "Windows Kits/10/Lib"
            env = {}
            for version in ("10.0.9.0", "10.0.10.0", "10.0.22.0"):
                for file in ("um/arm64/kernel32.lib", "ucrt/arm64/ucrt.lib"):
                    path = root / version / file
                    path.parent.mkdir(parents=True)
                    path.touch()
            (root / "10.0.22.0/ucrt/arm64/ucrt.lib").unlink()
            with self.assertRaisesRegex(ValueError, "Windows SDK"):
                platform_sdk("x86_64-pc-windows-msvc", env)
            self.assertEqual(platform_sdk("aarch64-pc-windows-msvc", env), "10.0.10.0")
            self.assertEqual(env["WindowsSDKVersion"], "10.0.10.0\\")

    def test_release_requires_reviewed_root_and_rejects_test_trust_before_build(self):
        with tempfile.TemporaryDirectory() as directory, patch("host_build.HOST", Path(directory)), \
                patch("host_build.subprocess.run") as run:
            root = Path(directory)
            pin = root / "production" / "1.root.json"
            with self.assertRaisesRegex(ValueError, "missing release"):
                build_host(root)
            with self.assertRaisesRegex(ValueError, "test trust"):
                build_host(root, test_root=pin)
            pin.parent.mkdir()
            pin.write_bytes(b"test-only")
            with patch("host_build.subprocess.check_output", return_value=b"other"):
                with self.assertRaisesRegex(ValueError, "checked out"):
                    build_host(root)
            run.assert_not_called()

    def test_pinned_compiler_and_cargo_must_agree_on_release_and_host(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            tools = root / "bin"
            tools.mkdir()
            for tool in ("rustup", "rustc", "cargo"):
                (tools / (tool + (".exe" if os.name == "nt" else ""))).touch()
            def probe(args, env):
                if args[1] == "which":
                    self.assertEqual(args[2:4], ["--toolchain", RUST])
                    return str(tools / (args[4] + args[0].suffix))
                return f"{args[0].stem} {version} (fixture)\nhost: native"
            env = {"CARGO_HOME": str(root)}
            with patch("host_tools._probe", side_effect=probe):
                version = "nightly"
                with self.assertRaisesRegex(ValueError, "toolchain"):
                    rust_tools(env, "native")
                version = RUST
                with self.assertRaisesRegex(ValueError, "toolchain"):
                    rust_tools(env, "emulated")
                self.assertEqual(rust_tools(env, "native").parent, tools)
                self.assertEqual(Path(env["RUSTC"]).parent, tools)
                self.assertEqual(env["RUSTUP_TOOLCHAIN"], RUST)

    def test_host_copies_both_executables(self):
        import os
        def compile(args, **kwargs):
            path = Path(args[args.index("--target-dir") + 1]) / "aarch64-apple-darwin/release"
            path.mkdir(parents=True)
            for name in ["launcher", "maintain"]:
                (path / (name + (".exe" if os.name == "nt" else ""))).write_bytes(b"host")
        with tempfile.TemporaryDirectory() as directory, patch("host_build.subprocess.run", compile), \
                patch("host_build.write_notices"), patch("host_build.host", return_value="aarch64-apple-darwin"), \
                patch("host_build.rust_tools", return_value=Path("/toolchain/cargo")), \
                patch("host_build.platform_sdk", return_value="15.1"):
            root = Path(directory)
            (root / "build.json").write_bytes(encode({"target": "aarch64-apple-darwin"}))
            (root / "rust-sbom.json").write_bytes(b"{}")
            build_host(root, fixtures=True)
            receipt = json.loads((root / "build.json").read_bytes())
            self.assertEqual((receipt["rust"], receipt["platformSdk"]), (RUST, "15.1"))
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
