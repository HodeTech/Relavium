"""Exercise the installed receiver's boundaries with synthetic archives and loopback responses."""

import fcntl
import hashlib
import importlib.util
import io
import os
from pathlib import Path
import signal
import tarfile
import tempfile
import unittest
from unittest.mock import Mock, call, patch


SCRIPT = Path(__file__).resolve().parents[2] / "infra/hetzner/website-deploy.py"
spec = importlib.util.spec_from_file_location("website_deploy", SCRIPT)
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)

INDEX = b'<link href="https://relavium.ai/" rel="canonical"><img src="assets/one.png">'
MANUAL = b'<link rel="canonical" href="https://relavium.ai/docs"><a href="/docs#home">Home</a>'
FILES = {
    "docs/index.html": MANUAL, "docs.js": b"x", "docs.css": b"y", "install.sh": b"z",
    "install.ps1": b"ps", "install.cmd": b"cmd",
    "index.html": INDEX, "404.html": b'<a href="/#top">Home</a>',
    "script.js": b"x", "workflow.js": b"y", "hello.relavium.yaml": b"z",
    "styles.css": b"a { background: url('assets/one.png') }", "assets/one.png": b"img",
}


def archive(files=FILES, extras=()):
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w") as tar:
        for name, content in [*sorted(files.items()), *extras]:
            entry = tarfile.TarInfo(name) if isinstance(name, str) else name
            entry.size = len(content)
            tar.addfile(entry, io.BytesIO(content))
    return data.getvalue()


class Archive(unittest.TestCase):
    def test_cache_only_successful_public_assets(self):
        caddy = SCRIPT.with_name("website-preview.caddy").read_text(encoding="utf-8")
        self.assertIn('header Cache-Control "public, no-cache, must-revalidate"', caddy)
        # One expression, locked to the receiver's public filenames. In particular
        # .jpeg, .gif, .ico and font licenses share the revalidated asset lifetime.
        self.assertIn(f"@static path_regexp asset ^/{deploy.ASSET.pattern}$", caddy)
        self.assertRegex(
            caddy, r'header @static \{\s*Cache-Control "public, max-age=3600, must-revalidate"'
                   r'\s*match status 2xx 304\s*\}',
        )
        self.assertEqual(caddy.count("max-age="), 1)
        for extension in ["avif", "gif", "ico", "jpeg", "jpg", "png", "svg", "txt", "webp", "woff2"]:
            self.assertTrue(deploy.is_public_file("assets/name." + extension))

    def test_complete(self):
        self.assertEqual(deploy.inspect_archive(archive()), set(FILES))

    def test_paths_types_sizes_and_duplicates(self):
        for name in ("assets/../index.html", "/index.html", "../assets/file.png",
                     "assets//extra.png", "assets/.git", "assets/a.js", "other.html", "404.html",
                     "docs/private.html", "docs/../install.sh", "assets/install.sh", "docs/index.html"):
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "Unexpected"):
                deploy.inspect_archive(archive(extras=[(name, b"x")]))
        for kind in (tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.CHRTYPE, tarfile.BLKTYPE,
                     tarfile.DIRTYPE, tarfile.FIFOTYPE, tarfile.GNUTYPE_SPARSE):
            member = tarfile.TarInfo("assets/two.png")
            member.type = kind
            member.linkname = "index.html"
            with self.subTest(kind=kind), self.assertRaisesRegex(ValueError, "Unexpected"):
                deploy.inspect_archive(archive(extras=[(member, b"x")]))
        sparse = tarfile.TarInfo("assets/two.png")
        sparse.pax_headers = {"GNU.sparse.map": "0,1", "GNU.sparse.size": "1"}
        for entry in [(sparse, b"x"), ("assets/empty.png", b"")]:
            with self.assertRaisesRegex(ValueError, "Unexpected"):
                deploy.inspect_archive(archive(extras=[entry]))

    def test_limits_and_truncation(self):
        for data in (b"", bytes(deploy.MAX_ARCHIVE + 1)):
            with self.assertRaisesRegex(ValueError, "archive size"):
                deploy.inspect_archive(data)
        files = [(f"assets/{n}.jpg", b"x") for n in range(deploy.MAX_FILES - len(FILES))]
        self.assertEqual(len(deploy.inspect_archive(archive(extras=files))), deploy.MAX_FILES)
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            deploy.inspect_archive(archive(extras=[*files, ("assets/over.png", b"x")]))
        for data in (archive()[:515], b"invalid tar"):
            with self.assertRaises((ValueError, tarfile.TarError)):
                deploy.inspect_archive(data)

    def test_missing_files(self):
        for missing in FILES:
            with self.subTest(missing=missing), self.assertRaisesRegex(ValueError, "Missing"):
                deploy.inspect_archive(archive({k: v for k, v in FILES.items() if k != missing}))

    def test_canonical_and_local_references(self):
        for html in (b"no canonical", b"<!--" + INDEX + b"-->", INDEX * 2,
                     INDEX.replace(b"relavium.ai", b"other.invalid")):
            with self.assertRaisesRegex(ValueError, "canonical"):
                deploy.inspect_archive(archive({**FILES, "index.html": html}))
        for name, content in [
            ("index.html", INDEX + b'<script src="gone.js"></script>'),
            ("index.html", INDEX + b'<img srcset="absent.jpg 480w">'),
            ("docs/index.html", MANUAL + b'<a href="script.js">'),
            ("docs/index.html", MANUAL + b'<a href="/missing.pdf">'),
            ("docs.css", b'p {background:url("/assets/missing.jpg")}'),
            ("404.html", b'<a href="/missing.pdf">'),
            ("404.html", b'<img src="assets/one.png">'),
            ("404.html", b'<img src="https://relavium.ai/assets/missing.jpg">'),
            ("index.html", INDEX + b'<a href="https://Relavium.AI:443/gone.html">'),
            ("styles.css", b'@font-face{src:url("/assets/absent.woff2")}'),
        ]:
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "reference"):
                deploy.inspect_archive(archive({**FILES, name: content}))


class Receiver(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.releases = self.root / "releases"
        self.releases.mkdir()
        self.current = self.root / "current"
        self.preview = self.root / "preview"
        self.output = io.StringIO()
        for mock in [patch.object(deploy, "ROOT", self.root), patch("sys.stdout", self.output),
                     patch.dict(os.environ, {}, clear=True)]:
            mock.start()
            self.addCleanup(mock.stop)
        self.data = archive()
        self.digest = hashlib.sha256(self.data).hexdigest()
        self.target = Path("releases") / self.digest

    def invoke(self, command=None, *args):
        env = {} if command is None else {"SSH_ORIGINAL_COMMAND": command}
        with patch.dict(os.environ, env), patch("sys.argv", [str(SCRIPT), *args]):
            deploy.main()

    def test_forced_command_and_rollback_arguments(self):
        self.invoke("check")
        self.assertIn("ready", self.output.getvalue())
        for args in [("bundle",), ("publish ",), ("rollback", self.digest), ("check", "bundle"),
                     ("publish", "bundle"), (None,), (None, "rollback", "../current"),
                     (None, "rollback", self.digest.upper()), (None, "rollback", self.digest[:-1]),
                     (None, "rollback", self.digest + "0")]:
            with self.subTest(args=args), self.assertRaises(ValueError):
                self.invoke(*args)
        with self.assertRaisesRegex(ValueError, "missing"):
            self.invoke(None, "rollback", self.digest)

    def test_publish_lock_preview_then_switch_and_rollback(self):
        def preview(path):
            self.assertEqual(path, self.root / self.target)
            self.assertEqual(self.preview.readlink(), self.target)
            self.assertFalse(self.current.is_symlink())
            lock.assert_called_once()
            self.assertEqual(lock.call_args.args[1], fcntl.LOCK_EX)

        stream = io.BytesIO(self.data)
        with patch.object(deploy, "check_preview", side_effect=preview) as check, \
             patch("sys.stdin", Mock(buffer=stream)), patch.object(fcntl, "flock") as lock:
            self.invoke("publish")
            check.assert_called_once()
        self.assertEqual(self.current.readlink(), self.target)
        self.assertFalse(self.preview.is_symlink())
        self.assertEqual((self.current / "index.html").read_bytes(), INDEX)
        with patch.object(deploy, "check_preview"):
            deploy.publish(self.root, self.data)
            deploy.publish(self.root, archive({**FILES, "script.js": b"updated"}))
            self.assertNotEqual(self.current.readlink(), self.target)
            self.invoke(None, "rollback", self.digest)
            self.assertEqual(self.current.readlink(), self.target)

    def test_failed_first_preview_and_interrupted_replacement(self):
        with patch.object(deploy, "check_preview", side_effect=ValueError("bad preview")):
            with self.assertRaisesRegex(ValueError, "bad preview"):
                deploy.publish(self.root, self.data)
            self.assertFalse(self.current.is_symlink())
        with patch.object(deploy, "check_preview"):
            deploy.publish(self.root, self.data)
        replacement = archive({**FILES, "script.js": b"new"})

        def interrupted(path):
            self.assertEqual(self.current.readlink(), self.target)
            self.assertNotEqual(self.preview.readlink(), self.target)
            raise KeyboardInterrupt()

        with patch.object(deploy, "check_preview", side_effect=interrupted):
            with self.assertRaises(KeyboardInterrupt):
                deploy.publish(self.root, replacement)
            with self.assertRaises(KeyboardInterrupt):
                self.invoke(None, "rollback", hashlib.sha256(replacement).hexdigest())
        self.assertEqual(self.current.readlink(), self.target)
        self.assertFalse(self.preview.is_symlink())

    def test_original_bundle_without_custom_404_can_still_be_restored(self):
        files = {k: v for k, v in FILES.items() if k not in {"404.html", "docs/index.html", "docs.js", "docs.css", "install.sh", "install.ps1", "install.cmd"}}
        release = hashlib.sha256(archive(files)).hexdigest()
        folder = self.releases / release
        for name, content in files.items():
            path = folder / name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(content)
        with patch.object(deploy, "check_preview"):
            self.invoke(None, "rollback", release)
        self.assertEqual(self.current.readlink(), Path("releases") / release)

    def test_rehearsal_installers_cannot_be_published_or_restored(self):
        extras = {name: b"private" for name in deploy.PREVIEW_INSTALLERS}
        files = {**FILES, **extras}
        payload = archive(files)
        self.assertEqual(deploy.inspect_archive(payload, rehearsal=True), set(files))
        for name in extras:
            with self.subTest(name=name):
                public = archive({**FILES, name: b"private"})
                incomplete = archive({k: v for k, v in files.items() if k != name})
                with self.assertRaises(ValueError):
                    deploy.inspect_archive(public)
                with self.assertRaisesRegex(ValueError, "Missing rehearsal installer"):
                    deploy.inspect_archive(incomplete, rehearsal=True)
        with self.assertRaises(ValueError):
            deploy.publish(self.root, payload)
        self.assertFalse(self.current.is_symlink())
        self.assertEqual(list(self.releases.iterdir()), [])
        digest = hashlib.sha256(payload).hexdigest()
        release = self.releases / digest
        release.mkdir()
        deploy.inspect_archive(payload, release, rehearsal=True)
        with self.assertRaisesRegex(ValueError, "Unexpected website file"):
            deploy.release_bytes(release, files)
        with self.assertRaisesRegex(ValueError, "Invalid retained"):
            deploy.activate(self.root, digest, self.root)
        self.assertFalse(self.current.is_symlink())
        self.assertFalse(self.preview.is_symlink())

    def test_noncanonical_input_is_not_retained(self):
        # A valid archive with surplus padding cannot be reproduced from its files.
        padded = self.data + bytes(512)
        with self.assertRaises(ValueError):
            deploy.publish(self.root, padded)
        self.assertEqual(list(self.releases.iterdir()), [])

    def test_failed_inspection_and_modified_retained_files(self):
        with patch.object(deploy, "check_preview") as check:
            outside = archive(extras=[("../index.html", b"x")])
            with self.assertRaises(ValueError):
                deploy.publish(self.root, outside)
            self.assertFalse((self.root / "index.html").exists())
            self.assertEqual(list(self.releases.iterdir()), [])
            target = self.root / self.target
            deploy.inspect_archive(self.data, self.create_directory(target))
            script = target / "script.js"
            script.write_bytes(b"corrupted")
            with self.assertRaisesRegex(ValueError, "match"):
                deploy.publish(self.root, self.data)
            with self.assertRaisesRegex(ValueError, "match"):
                self.invoke(None, "rollback", self.digest)
            script.unlink()
            with self.assertRaisesRegex(ValueError, "match"):
                self.invoke(None, "rollback", self.digest)
            self.assertFalse(self.current.is_symlink())
            script.symlink_to("index.html")
            with self.assertRaisesRegex(ValueError, "retained"):
                self.invoke(None, "rollback", self.digest)
            check.assert_not_called()
            self.assertFalse(self.current.is_symlink())

    @staticmethod
    def create_directory(path):
        path.mkdir()
        return path

    def test_repeated_publish_preserves_last_distinct_rollback(self):
        with patch.object(deploy, "check_preview"):
            for n in range(5):
                data = archive({**FILES, "script.js": str(n).encode()})
                deploy.publish(self.root, data)
                target = self.root / self.current.readlink()
                os.utime(target, (n, n))
                if n == 0:
                    oldest = target
            self.invoke(None, "rollback", oldest.name)
            deploy.publish(self.root, self.data)
            deploy.publish(self.root, self.data)
            self.invoke(None, "rollback", oldest.name)
            self.assertEqual(self.root / self.current.readlink(), oldest)

    def test_publish_cleans_under_lock_and_recovers_from_cleanup_failure(self):
        def fail_cleanup(root, now):
            handle, operation = lock.call_args.args
            self.assertEqual(Path(handle.name), self.root / ".lock")
            self.assertFalse(handle.closed)
            self.assertEqual(operation, fcntl.LOCK_EX)
            self.assertEqual(root, self.root)
            self.assertFalse(list(root.glob(".incoming-*")))
            raise OSError("cleanup unavailable")

        with patch.object(fcntl, "flock", wraps=fcntl.flock) as lock, \
             patch.object(deploy, "prune_incoming", side_effect=fail_cleanup) as cleanup, \
             patch("sys.stderr", io.StringIO()) as stderr, patch.object(deploy, "check_preview"):
            deploy.publish(self.root, self.data)
            cleanup.assert_called_once()
            self.assertIn("upload cleanup", stderr.getvalue())
            self.assertEqual(self.current.readlink(), self.target)

    def test_rollback_scratch_uses_the_recoverable_stage_namespace(self):
        with patch.object(deploy, "activate") as activate:
            self.invoke(None, "rollback", self.digest)
        root, release, scratch = activate.call_args.args
        self.assertEqual((root, release, scratch.parent), (self.root, self.digest, self.root))
        self.assertRegex(scratch.name, r"^\.incoming-[a-z0-9_]{8}$")
        self.assertFalse(scratch.exists())

    def test_removes_only_stale_owned_incoming_directories(self):
        old = self.root / ".incoming-abc1_234"
        fresh = self.root / ".incoming-fresh123"
        other = self.root / ".incoming-not-a-stage"
        alias = self.root / ".incoming-12345678"
        mode = self.root / ".incoming-87654321"
        for folder in [old, fresh, other, mode]:
            folder.mkdir(mode=0o700)
        mode.chmod(0o755)
        alias.symlink_to(other)
        for folder in [old, other, mode]:
            os.utime(folder, (1, 1))
        with patch.object(os, "geteuid", return_value=old.stat().st_uid + 1):
            deploy.prune_incoming(self.root, 86402)
        self.assertTrue(old.is_dir())
        deploy.prune_incoming(self.root, 86402)
        self.assertFalse(old.exists())
        self.assertTrue(mode.is_dir())
        self.assertTrue(fresh.is_dir() and other.is_dir() and alias.is_symlink())

    def test_prune_protects_both_pointers_and_ignores_other_paths(self):
        paths = [self.releases / f"{n:064x}" for n in range(8)]
        for n, path in enumerate(paths):
            path.mkdir()
            os.utime(path, (n, n))
        unrelated = self.releases / "other"
        unrelated.mkdir()
        deploy.prune(self.root, paths[0].relative_to(self.root), paths[1].relative_to(self.root))
        self.assertEqual(set(self.releases.iterdir()), set(paths) - {paths[2]} | {unrelated})
        with patch.object(deploy, "check_preview"), patch.object(deploy, "prune", side_effect=OSError()), \
             patch("sys.stderr", io.StringIO()) as stderr:
            deploy.publish(self.root, self.data)
            self.assertEqual(self.current.readlink(), self.target)
            self.assertIn("cleanup", stderr.getvalue())

    def test_loopback_bytes_status_and_deadline(self):
        directory = self.root / self.target
        directory.mkdir()
        deploy.inspect_archive(self.data, directory)
        requests = [("/" if name == "index.html" else "/" + name, 404 if name == "404.html" else 200,
                     FILES[name]) for name in sorted(FILES, key=Path)]
        requests.extend([("/docs", 200, MANUAL), ("/docs/?lang=tr", 200, MANUAL)])
        requests.append(("/missing/preview-check", 404, FILES["404.html"]))
        for failure in (None, "status", "extra", "short", "timeout"):
            with (self.subTest(failure=failure), patch.object(deploy.http.client, "HTTPConnection") as http,
                  patch.object(signal, "alarm", wraps=signal.alarm) as alarm):
                connection = http.return_value
                responses = []
                for url, status, data in requests:
                    response = Mock(status=status)
                    response.read.return_value = data
                    responses.append(response)
                if failure == "status":
                    responses[-1].status = 200
                if failure == "extra":
                    responses[-1].read.return_value += b"!"
                if failure == "short":
                    responses[-1].read.return_value = b""
                if failure == "timeout":
                    connection.request.side_effect = lambda *_: signal.raise_signal(signal.SIGALRM)
                connection.getresponse.side_effect = responses
                if failure:
                    with self.assertRaises((ValueError, TimeoutError)):
                        deploy.check_preview(directory)
                else:
                    deploy.check_preview(directory)
                    self.assertEqual(connection.request.call_args_list,
                                     [call("GET", url) for url, _, _ in requests])
                http.assert_called_once_with("127.0.0.1", 7080, timeout=4)
                connection.close.assert_called_once()
                self.assertEqual(alarm.call_args_list, [call(60), call(0)])


if __name__ == "__main__":
    unittest.main()
