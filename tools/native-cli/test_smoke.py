"""Offline checks for native CLI smoke acceptance and diagnostic handling."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import smoke


class SmokeTests(unittest.TestCase):
    def test_home_requires_an_ordinary_private_marker_and_never_real_home(self):
        with tempfile.TemporaryDirectory() as folder:
            home = Path(folder).resolve()
            marker = home / smoke.MARKER
            with self.assertRaises(FileNotFoundError):
                smoke.disposable(home)
            marker.write_bytes(b"disposable\n")
            self.assertEqual(smoke.disposable(home), home)
            with tempfile.TemporaryDirectory() as other:
                with patch.object(tempfile, "gettempdir", return_value=other), self.assertRaises(ValueError):
                    smoke.disposable(home)
            with patch.object(Path, "home", return_value=home), self.assertRaises(ValueError):
                smoke.disposable(home)
            marker.write_bytes(b"untrusted\n")
            with self.assertRaises(ValueError):
                smoke.disposable(home)
            if not smoke.WINDOWS:
                marker.unlink()
                marker.symlink_to(home / "other")
                with self.assertRaises(ValueError):
                    smoke.disposable(home)

    def test_environment_has_no_parent_node_path_or_credentials(self):
        with patch.dict(os.environ, {"NODE_OPTIONS": "x", "PATH": "host", "API_KEY": "x"}):
            env = smoke.clean_environment(Path("home"), Path("work"))
        self.assertEqual(env["PATH"], str(Path("work/empty-path")))
        self.assertFalse({"NODE_OPTIONS", "API_KEY", "NODE_PATH"} & env.keys())

    def test_process_exit_diagnostics_and_pipe_contract(self):
        def invoke(code, stdout, stderr, expected=0):
            process = subprocess.CompletedProcess([], code, stdout, stderr)
            with patch.object(subprocess, "run", return_value=process):
                return smoke.invoke(["relavium"], Path("."), {}, expected)[1]

        self.assertEqual(invoke(0, b"0.2.0\n", b""), "0.2.0\n")
        self.assertEqual(invoke(2, b"", b"bad option", expected=2), "")
        for args in [(1, b"0.2.0", b""), (0, b"\x1b]2;title", b""),
                     (0, b"", b"warning"), (2, b"bad", b"", 2), (0, b"a" * (smoke.LIMIT + 1), b"")]:
            with self.subTest(args=args[:1]), self.assertRaises(ValueError):
                invoke(*args)

    def test_history_requires_complete_transform_and_same_run(self):
        run = "d8758637-71d9-4d7f-9bc8-e6c7849d17a0"
        start = {"type": "run:started", "runId": run}
        end = {"type": "run:completed", "runId": run,
               "outputs": {"out": {"greeting": "Hello, Ada!", "count": 6}}}
        lines = json.dumps(start) + "\n" + json.dumps(end)
        self.assertEqual(smoke.check_result(lines), run)
        for data, expected in [(lines, "other-run"), (lines.replace("Ada!", "World!"), run),
                               (json.dumps(start), run), (lines.replace(run, "other", 1), run)]:
            with self.assertRaises(ValueError):
                smoke.check_result(data, expected)

    def test_nearest_rank_uses_upper_sample_for_tail(self):
        self.assertEqual(smoke.stats(list(range(30, 0, -1))), {"p50": 15, "p95": 29})

    @unittest.skipIf(os.name == "nt", "POSIX pseudo terminal")
    def test_guard_observes_a_real_terminal_frame_key_and_shutdown(self):
        child = r"""
import os, signal, sys, tty
tty.setraw(0)
def done(*_):
    os.write(1, b"\x1b[?1049l")
    os._exit(int(sys.argv[2]))
signal.signal(signal.SIGTERM, done)
assert tuple(os.get_terminal_size(0)) == (80, 24)
os.write(1, b"R E L A V I U M\x1b[?2004hskip setup")
assert os.read(0, 1) == b"\x1b"
os.write(1, b"R E L A V I U M")
assert os.read(0, 1) == b"/"
with open(os.environ["RELAVIUM_PACKAGE_SMOKE_LOG"], "x") as stream:
    stream.write(sys.argv[1])
os.write(1, b"/resume\x1b[?2026l")
signal.pause()
"""
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            env = smoke.clean_environment(work, work)
            accepted = json.dumps({"operation": "keyring.Entry", "denied": True})
            command = [sys.executable, "-I", "-B", "-c", child]
            result = smoke.guarded_start([*command, accepted, "143"], work, env, True)
            self.assertGreaterEqual(result["input"], result["home"])
            unexpected = json.dumps({"operation": "net"})
            with self.assertRaisesRegex(ValueError, "Unexpected Home"):
                smoke.guarded_start([*command, unexpected, "143"], work, env, True)
            with self.assertRaisesRegex(ValueError, "SIGTERM"):
                smoke.guarded_start([*command, accepted, "0"], work, env, True)
            with patch.object(smoke, "TIMEOUT", 0), self.assertRaisesRegex(ValueError, "interactive"):
                smoke.guarded_start([*command, accepted, "143"], work, env, True)

    def test_guard_is_required_on_every_home_open(self):
        with tempfile.TemporaryDirectory() as folder:
            log = Path(folder) / "guard.ndjson"
            env = {"RELAVIUM_PACKAGE_SMOKE_LOG": str(log)}
            keyring = {"operation": "keyring.Entry", "denied": True}

            def observe(rows):
                def write_events(*_):
                    self.assertFalse(log.exists())
                    log.write_text("\n".join(map(json.dumps, rows)), encoding="utf8")
                    return {}

                with patch.object(smoke, "startup", side_effect=write_events):
                    return smoke.guarded_start([], None, env, True)

            observe([keyring])
            for rows in [[], [{"operation": "keyring.Entry"}],
                         [keyring, {"operation": "net.connect", "denied": True}]]:
                with self.assertRaises(ValueError):
                    observe(rows)


if __name__ == "__main__":
    unittest.main()
