"""Offline package controls. A real payload must also pass the installed commands."""
import io
import re
import os
import subprocess
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import MagicMock, patch

import build


class BuildTests(unittest.TestCase):
    def test_windows_build_keeps_known_folder_roots_without_compiler_overrides(self):
        folders = {"SYSTEMDRIVE": "C:", "ALLUSERSPROFILE": r"C:\ProgramData",
                   "PROGRAMDATA": r"C:\ProgramData"}
        with patch.object(build, "WINDOWS", True), patch.dict(
                os.environ, {**folders, "CL": "external", "LINK": "external", "_LINK_": "external"}, clear=True):
            self.assertEqual(build.environment(), folders)

    @unittest.skipUnless(os.name == "nt", "Windows MSBuild known folders")
    def test_msbuild_can_resolve_the_shared_application_folder(self):
        shell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
        build.run([shell, "-NoProfile", "-NonInteractive", "-Command",
                   "$dir = [Environment]::GetFolderPath('CommonApplicationData'); "
                   "if (![IO.Path]::IsPathRooted($dir) -or ![IO.Directory]::Exists($dir)) { exit 1 }"])

    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)

    def test_private_windows_addon_uses_logical_paths_and_keeps_other_build_options(self):
        header = self.root / "include/node/node.h"
        header.parent.mkdir(parents=True)
        binding = self.root / "binding.gyp"
        for newline in (b"\r\n", b"\n"):
            preamble = b"#define UNRELATED __FILE__" + newline
            macro = b"#define NODE_MODULE_CONTEXT_AWARE_X(a) \\" + newline + b"  __FILE__, a" + newline
            header.write_bytes(preamble + macro + newline + preamble)
            options = b"'VCCLCompilerTool': {'AdditionalOptions': ['/std:c++20']}"
            binding.write_bytes(b"{'msvs_settings': {" + newline + options + b"}}")
            build.configure_windows_sqlite(self.root, self.root)
            self.assertEqual(header.read_bytes(), preamble + macro.replace(
                b"__FILE__", b'"better_sqlite3.cpp"') + newline + preamble)
            project = binding.read_bytes()
            self.assertIn(options, project)
            self.assertIn(b"'GenerateDebugInformation': 'false'", project)
            self.assertIn(b"'/DEBUG:NONE'", project)
            self.assertIn(b"'/PDBALTPATH:better_sqlite3.pdb'", project)

    def test_windows_sqlite_rejects_layout_drift_and_linked_inputs_before_writing(self):
        header = self.root / "include/node/node.h"
        header.parent.mkdir(parents=True)
        binding = self.root / "binding.gyp"
        macro = b"#define NODE_MODULE_CONTEXT_AWARE_X(a) __FILE__\n\n"
        settings = b"{'msvs_settings': {}}"
        for h, g in [(b"", settings), (macro * 2, settings), (macro.rstrip(), settings),
                     (macro.replace(b"__FILE__", b"other"), settings),
                     (macro.replace(b"__FILE__", b"__FILE__, __FILE__"), settings),
                     (macro, b"{}"),
                     (macro, settings * 2), (macro, settings + b"'VCLinkerTool'")]:
            header.write_bytes(h)
            binding.write_bytes(g)
            with self.assertRaisesRegex(ValueError, "review SQLite"):
                build.configure_windows_sqlite(self.root, self.root)
            self.assertEqual((header.read_bytes(), binding.read_bytes()), (h, g))
        header.write_bytes(macro)
        binding.write_bytes(settings)
        for source in (binding, header):
            alias = self.root / "shared"
            os.link(source, alias)
            with self.assertRaisesRegex(ValueError, "independent"):
                build.configure_windows_sqlite(self.root, self.root)
            alias.unlink()
            self.assertEqual((header.read_bytes(), binding.read_bytes()), (macro, settings))

    def test_sqlite_path_scan_rejects_source_and_debug_records_in_both_encodings(self):
        for name in ("src/better_sqlite3.cpp", "build/Release/better_sqlite3.pdb"):
            for encoding in ("utf8", "utf-16le"):
                data = b"MZ" + str(self.root / name).encode(encoding) + b"\0"
                with self.assertRaisesRegex(ValueError, "SQLite addon"):
                    build.verify_build_paths(build.SQLITE_MODULE, data, self.root)

    def test_target_matrix_is_explicit_and_unsupported_inputs_stop(self):
        catalog = (build.HERE.parent / "native-fs/catalog.mjs").read_text()
        names = catalog.split("NATIVE_TARGETS = Object.freeze([", 1)[1].split("]);", 1)[0]
        self.assertEqual(set(build.PINS["targets"]), set(re.findall("'([^']+)'", names)))
        for platform, machine, libc in [
                ("darwin", "arm64", ""), ("darwin", "x86_64", ""),
                ("win32", "ARM64", ""), ("win32", "AMD64", ""),
                ("linux", "x86_64", "gnu"), ("linux", "aarch64", "gnu"),
                ("linux", "x86_64", "musl")]:
            target = build.target_id(platform, machine, libc)
            self.assertRegex(build.PINS["targets"][target]["sha256"], "^[a-f0-9]{64}$")
        for inputs in [("linux", "aarch64", "musl"), ("linux", "arm", "gnu"),
                       ("linux", "x86_64", ""), ("sunos", "x64", "")]:
            with self.assertRaises(ValueError):
                build.target_id(*inputs)

    def test_host_detects_architecture_and_never_guesses_libc_or_translation(self):
        with patch.object(build, "WINDOWS", False), patch.object(build.platform, "machine", return_value="x86_64"):
            with patch("sys.platform", "linux"), patch("build.subprocess.run") as probe:
                for banner, libc in ((b"musl libc", "musl"), (b"ldd (GNU libc) 2.41", "gnu")):
                    probe.return_value = subprocess.CompletedProcess([], 1, b"", banner)
                    self.assertEqual(build.host(), "x86_64-unknown-linux-" + libc)
                probe.return_value = subprocess.CompletedProcess([], 0, b"unknown", b"")
                with self.assertRaises(ValueError):
                    build.host()
            with patch("sys.platform", "darwin"), patch("build.run", return_value="1"):
                with self.assertRaisesRegex(ValueError, "native hardware"):
                    build.host()
            with patch.object(build, "WINDOWS", True), patch("sys.platform", "win32"), \
                    patch.dict(os.environ, PROCESSOR_ARCHITEW6432="ARM64"):
                with self.assertRaisesRegex(ValueError, "native Windows"):
                    build.host()

    def test_fetch_never_follows_redirects_or_writes_unverified_bytes(self):
        target = "aarch64-apple-darwin"
        item = build.PINS["targets"][target]
        url = f"https://nodejs.org/dist/v{build.PINS['version']}/{item['file']}"
        with patch("urllib.request.build_opener") as factory, patch.object(build, "WINDOWS", False):
            response = MagicMock(url=url)
            factory.return_value.open.return_value.__enter__.return_value = response
            response.read.return_value = b"other"
            with self.assertRaisesRegex(ValueError, "digest"):
                build.fetch(self.root, target)
            factory.return_value.open.assert_called_once_with(url, timeout=90)
            response.read.assert_called_once_with(build.LIMIT + 1)
            with self.assertRaisesRegex(ValueError, "source"):
                factory.call_args.args[0].redirect_request(None, None, 302, "", {}, "https://example.invalid/")
            response.url = "https://example.invalid/"
            with self.assertRaisesRegex(ValueError, "source"):
                build.fetch(self.root, target)
            self.assertFalse(any(self.root.iterdir()))

    def test_output_claim_preserves_a_concurrent_empty_directory(self):
        stage = self.root / "staging"
        stage.mkdir()
        (stage / "build.json").write_bytes(b"record")
        target = self.root / "claimed"
        target.mkdir()
        with self.assertRaises(FileExistsError):
            build.publish_tree(stage, target)
        self.assertFalse(any(target.iterdir()))

    def test_busy_windows_runtime_moves_before_receipt(self):
        stage = self.root / "stage"
        (stage / "runtime").mkdir(parents=True)
        (stage / "build.json").write_bytes(b"complete")
        target = self.root / "claimed"
        moved = []
        rename = Path.rename

        def busy_once(source, destination):
            moved.append(source.name)
            if len(moved) == 1:
                error = PermissionError()
                error.winerror = 32
                raise error
            return rename(source, destination)

        with patch.object(Path, "rename", busy_once), patch("local_files.time.sleep") as wait:
            build.publish_tree(stage, target)
        wait.assert_called_once()
        self.assertEqual(moved, ["runtime", "runtime", "build.json"])
        self.assertTrue((target / "runtime").is_dir())
        self.assertTrue((target / "build.json").is_file())

    def test_permanent_or_unrelated_error_never_publishes_receipt(self):
        for code, retries in ((5, 6), (32, 6), (33, 6), (17, 0), (None, 0)):
            with self.subTest(code=code):
                stage = self.root / f"stage-{code}"
                (stage / "runtime").mkdir(parents=True)
                (stage / "build.json").write_bytes(b"complete")
                target = self.root / f"claimed-{code}"
                error = PermissionError()
                if code is not None:
                    error.winerror = code
                with patch.object(Path, "rename", side_effect=error) as rename, \
                        patch("local_files.time.sleep") as wait, \
                        self.assertRaisesRegex(OSError, "fresh --output"):
                    build.publish_tree(stage, target)
                self.assertEqual(wait.call_count, retries)
                self.assertEqual(rename.call_count, retries + 1)
                self.assertTrue(target.is_dir())
                self.assertFalse((target / "build.json").exists())

    def test_replaced_output_during_retry_is_not_used(self):
        stage = self.root / "stage"
        (stage / "runtime").mkdir(parents=True)
        target = self.root / "claimed"
        error = PermissionError()
        error.winerror = 32

        def replace_output(_delay):
            os.rename(target, self.root / "original")
            target.mkdir()

        with patch.object(Path, "rename", side_effect=error) as rename, \
                patch("local_files.time.sleep", replace_output), \
                self.assertRaisesRegex(OSError, "fresh --output"):
            build.publish_tree(stage, target)
        rename.assert_called_once()

    def test_partial_output_has_no_receipt_and_requires_a_fresh_path(self):
        stage = self.root / "staging"
        stage.mkdir()
        for name in ("build.json", "payload", "evidence"):
            (stage / name).write_bytes(b"data")
        target = self.root / "claimed"
        rename = Path.rename
        moved = []

        def interrupt(source, destination):
            if moved:
                raise OSError("interrupted")
            moved.append(source.name)
            return rename(source, destination)

        with patch.object(Path, "rename", interrupt), self.assertRaisesRegex(OSError, "fresh --output"):
            build.publish_tree(stage, target)
        self.assertEqual([item.name for item in target.iterdir()], moved)
        self.assertTrue((stage / "build.json").exists())
        with self.assertRaises(FileExistsError):
            build.publish_tree(stage, target)

    def test_signed_manifest_pins_and_notice_bytes(self):
        for name, pin in build.PINS["supplementalNotices"].items():
            data = (build.HERE / "notices" / name / "LICENSE").read_bytes().replace(b"\r\n", b"\n")
            self.assertEqual(build.verify(data, pin), data)
        with self.assertRaises(ValueError):
            build.verify(b"wrong architecture", build.PINS["headers"])
        for arch in ("x64", "arm64"):
            self.assertEqual(build.PINS["libraries"][arch]["file"], f"win-{arch}/node.lib")

    def test_reject_unpinned_runtime_before_unpack_or_execution(self):
        output = self.root / "payload"
        path = self.root / "bad-node.zip"
        path.write_bytes(b"MZ")
        with patch.object(build, "unpack") as unpack, self.assertRaisesRegex(ValueError, "digest"):
            build.runtime(path, "x86_64-pc-windows-msvc", output)
        unpack.assert_not_called()
        self.assertFalse(output.exists())

    def test_archive_escape_stops_both_formats(self):
        raw = io.BytesIO()
        with zipfile.ZipFile(raw, "w") as archive:
            archive.writestr("runtime/../outside", "bad")
        payload = raw.getvalue()
        with self.assertRaises(ValueError):
            build.unpack(payload, self.root / "zip", True)
        raw = io.BytesIO()
        with tarfile.open(fileobj=raw, mode="w:gz") as archive:
            archive.addfile(tarfile.TarInfo("runtime/../outside"), io.BytesIO())
        payload = raw.getvalue()
        with self.assertRaises(ValueError):
            build.unpack(payload, self.root / "tar")
        self.assertFalse((self.root / "outside").exists())

    @unittest.skipIf(os.name == "nt", "POSIX build paths")
    def test_top_level_mounts_are_not_path_fragments(self):
        roots = [Path("/root"), Path("/workspace")]
        self.assertFalse(build.contains_private_path(b"/gcc/root/usr/include", roots))
        self.assertFalse(build.contains_private_path(b"command-grants/root/v1", roots))
        self.assertTrue(build.contains_private_path(b"path=/root/code", roots))
        self.assertTrue(build.contains_private_path(b"/workspace/secret", roots))

    def test_existing_output_is_never_replaced(self):
        marker = self.root / "payload"
        marker.write_bytes(b"mine")
        with self.assertRaisesRegex(ValueError, "already exists"):
            build.build(self.root / "bad", marker, None)
        self.assertEqual(marker.read_bytes(), b"mine")

    def test_binaries_private_paths_and_source_maps_are_not_shipped(self):
        for filename, data in [("bad.js", b"MZ"), ("bad.cjs", b"\x7fELF"),
                               ("bad.js", b"//# sourceMappingURL=data:hello"),
                               ("bad.js.map", b"{}"), ("trace.txt", str(build.ROOT).encode())]:
            path = self.root / filename
            path.write_bytes(data)
            with self.assertRaises(ValueError):
                build.inventory(self.root)
            path.unlink()

    @unittest.skipIf(os.name == "nt", "Windows link creation depends on developer mode")
    def test_symlink_is_not_materialized(self):
        (self.root / "link").symlink_to(build.ROOT)
        with self.assertRaisesRegex(ValueError, "ordinary"):
            build.inventory(self.root)

    def test_hard_links_are_not_inventory_entries(self):
        file = self.root / "data"
        file.write_bytes(b"ordinary")
        os.link(file, self.root / "alias")
        with self.assertRaisesRegex(ValueError, "ordinary"):
            build.inventory(self.root)

    def test_only_exact_upstream_bytes_can_share_a_runner_home(self):
        self.assertEqual(set(build.KEYRING), {build.keyring_name(t) for t in build.PINS["targets"]})
        name = next(iter(build.KEYRING))
        data = str(Path.home() / ".cargo" / "registry").encode()
        with patch.dict(build.KEYRING, {name: build.digest(data)}):
            build.verify_build_paths(name, data, self.root)
            with self.assertRaisesRegex(ValueError, "keyring"):
                build.verify_build_paths(name, data + b"changed", self.root)
            with self.assertRaisesRegex(ValueError, "private build"):
                build.verify_build_paths("runtime/other.node", data, self.root)
            cargo_home = Path.home() / ".cargo"
            with self.assertRaisesRegex(ValueError, "private build"):
                build.verify_build_paths(name, data, cargo_home)

    def test_native_keyring_selection_keeps_one_linux_libc(self):
        modules = self.root / "inputs"
        for name in ["gnu", "musl"]:
            path = modules / f"@napi-rs/keyring-linux-x64-{name}/keyring.linux-x64-{name}.node"
            path.parent.mkdir(parents=True)
            path.write_bytes(b"synthetic")
        sqlite = modules / build.SQLITE
        sqlite.parent.mkdir(parents=True)
        sqlite.write_bytes(b"synthetic")
        (modules / "better-sqlite3/lib").mkdir()
        out = self.root / "output"
        with patch.dict(build.PINS, {"supplementalNotices": {}}):
            build.materialize(modules, out, "@napi-rs/keyring-linux-x64-gnu/keyring.linux-x64-gnu.node")
        self.assertFalse((out / "@napi-rs/keyring-linux-x64-musl").exists())
        self.assertTrue((out / build.SQLITE).is_file())

    def test_build_disallows_host_injection_settings(self):
        keys = ["NODE_OPTIONS", "NODE_PATH", "NODE_TLS_REJECT_UNAUTHORIZED",
                "NAPI_RS_NATIVE_LIBRARY_PATH", "npm_config_registry"]
        with patch.dict(os.environ, dict.fromkeys(keys, "untrusted")):
            self.assertTrue(set(keys).isdisjoint(build.environment()))

    def test_candidate_uses_the_private_sibling_and_a_fixed_mode(self):
        modules = self.root / "payload/node_modules"
        modules.mkdir(parents=True)
        artifact = self.root / "external input"
        artifact.mkdir()
        (artifact / "package-test-receipt.json").write_bytes(b"{}")
        (artifact / "relavium-0.2.0.tgz").write_bytes(b"archive")
        node = self.root / "node"
        target = "aarch64-apple-darwin"
        with patch.object(build, "run", side_effect=["", '{"npmSha256":"verified"}']) as run:
            digest = build.candidate(modules / "relavium", artifact, "a" * 40, target, node)
        self.assertEqual(digest, "verified")
        run.assert_called_with([node.absolute(), build.HERE / "candidate.mjs",
                                "a" * 40, target, "--artifact"], cwd=modules, quiet=True)
        staged = self.root / "package-input"
        self.assertEqual((staged / "relavium-0.2.0.tgz").read_bytes(), b"archive")
        self.assertFalse((modules / "package-input").exists())

    def test_private_candidate_stages_only_the_bounded_pair(self):
        source = self.root / "source"
        source.mkdir()
        archive = source / "relavium-0.2.0.tgz"
        archive.write_bytes(b"fixture")
        receipt = source / "package-test-receipt.json"
        receipt.write_bytes(b"{}")
        extra = source / "extra"
        extra.touch()
        with self.assertRaises(ValueError):
            build.stage_candidate(source, self.root)
        extra.unlink()
        archive.rename(source / "other.tgz")
        with self.assertRaises(ValueError):
            build.stage_candidate(source, self.root)
        (source / "other.tgz").rename(archive)
        build.stage_candidate(source, self.root)
        receipt.write_bytes(b"changed")
        self.assertEqual((self.root / "package-input" / receipt.name).read_bytes(), b"{}")
        self.assertEqual((self.root / "package-input" / archive.name).read_bytes(), b"fixture")
        with self.assertRaises(FileExistsError):
            build.stage_candidate(source, self.root)

    def test_candidate_copy_rejects_oversized_or_shared_files(self):
        for mode in ("size", "link"):
            scratch = self.root / mode
            source = scratch / "source"
            source.mkdir(parents=True)
            receipt = source / "package-test-receipt.json"
            receipt.write_bytes(b"{}")
            archive = source / "relavium-0.2.0.tgz"
            if mode == "size":
                with archive.open("wb") as stream:
                    stream.truncate(16 * 1024 * 1024 + 1)
            else:
                os.link(receipt, archive)
            with self.assertRaises(ValueError):
                build.stage_candidate(source, scratch)
            self.assertFalse((scratch / "package-input" / archive.name).exists())

    def test_invalid_candidate_is_not_extracted(self):
        modules = self.root / "payload/node_modules"
        modules.mkdir(parents=True)
        (self.root / "package-input").mkdir()
        dest = modules / "relavium"
        process = subprocess.run(["node", build.HERE / "candidate.mjs", "a" * 40,
                                  "aarch64-apple-darwin", "--artifact"], cwd=modules, capture_output=True)
        self.assertNotEqual(process.returncode, 0)
        self.assertIn(b"ARTIFACT_FILES", process.stderr)
        self.assertFalse(dest.exists())


if __name__ == "__main__":
    unittest.main()
