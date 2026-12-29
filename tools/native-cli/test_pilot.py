"""Native runners must exercise their own target, in disposable directories."""
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import pilot


class PilotTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.base = Path(scratch.name).resolve()
        self.target = "aarch64-unknown-linux-gnu"
        self.enterContext(patch.dict(os.environ, RUNNER_TEMP=str(self.base),
                                     EXPECTED_TARGET=self.target))
        self.host = self.enterContext(patch("build.host", return_value=self.target))
        self.node = self.enterContext(patch("build.run", return_value="arm64"))
        self.fetch = self.enterContext(patch("build.fetch"))
        self.build = self.enterContext(patch("build.build"))
        self.exercise = self.enterContext(patch("pilot.exercise"))
        self.updates = Mock()
        self.enterContext(patch.dict("sys.modules", {"rehearse": self.updates}))

    def test_wrong_host_or_emulated_node_stops_before_download(self):
        self.host.return_value = "x86_64-unknown-linux-gnu"
        with self.assertRaisesRegex(ValueError, "unexpected host"):
            pilot.pilot()
        self.host.return_value = self.target
        self.node.return_value = "x64"
        with self.assertRaisesRegex(ValueError, "architecture"):
            pilot.pilot()
        self.fetch.assert_not_called()

    def test_all_update_hosts_rehearse_the_candidate(self):
        for target, arch in [
                ("x86_64-unknown-linux-gnu", "x64"), ("aarch64-unknown-linux-gnu", "arm64"),
                ("aarch64-apple-darwin", "arm64"), ("x86_64-pc-windows-msvc", "x64"),
                ("aarch64-pc-windows-msvc", "arm64")]:
            with self.subTest(target=target), patch.dict(os.environ, EXPECTED_TARGET=target):
                self.host.return_value = target
                self.node.return_value = arch
                self.updates.rehearse.reset_mock()
                pilot.pilot()
                self.updates.rehearse.assert_called_once()
                tree, = self.updates.rehearse.call_args.args
                self.assertEqual((tree.name, tree.parent.parent), ("tree", self.base))
                self.assertFalse(tree.parent.exists())
                self.fetch.assert_called_with(tree.parent, target)
                self.build.assert_called_with(self.fetch.return_value, tree, self.base / "native-candidate")
                self.exercise.assert_not_called()

    def test_update_failure_never_falls_back_to_installation(self):
        self.updates.rehearse.side_effect = RuntimeError("update failed")
        with self.assertRaisesRegex(RuntimeError, "update failed"):
            pilot.pilot()
        tree, = self.updates.rehearse.call_args.args
        self.fetch.assert_called_once_with(tree.parent, self.target)
        self.build.assert_called_once_with(self.fetch.return_value, tree, self.base / "native-candidate")
        self.exercise.assert_not_called()
        self.assertFalse(tree.parent.exists())

    def test_intel_mac_runs_installation_without_importing_the_signer(self):
        target = "x86_64-apple-darwin"
        self.host.return_value = target
        self.node.return_value = "x64"
        self.exercise.return_value = {"receipt": {"build": {"version": "0.2.0"}, "sha256": "a"*64}}
        with patch.dict(os.environ, EXPECTED_TARGET=target), patch.dict("sys.modules", {"rehearse": None}), \
                patch("sys.stdout", new_callable=io.StringIO) as output:
            pilot.pilot()
        tree = self.build.call_args.args[1]
        self.exercise.assert_called_once_with(tree, tree.parent / "artifacts", pairs=0)
        self.assertEqual(json.loads(output.getvalue())["scope"], "isolated-install-only")
        self.assertFalse(tree.parent.exists())
