import contextlib
from datetime import timedelta
from email.message import Message
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import repository as repo
import trust_status as status


class Response(io.BytesIO):
    def __init__(self, data, code=200):
        super().__init__(data)
        self.status = code
        self.headers = Message()
        self.headers["Content-Length"] = str(len(data))
        self.headers["Cache-Control"] = "no-store, no-transform"

    def getheader(self, name, default=None):
        return self.headers.get(name, default)


class TrustStatus(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        directory = Path(work.name)
        self.authority = repo.Rehearsal(directory / "public")
        self.pin = directory / "pin" / "1.root.json"
        self.pin.parent.mkdir()
        self.pin.write_bytes(self.authority.trusted_root)
        self.enterContext(patch.object(status, "PIN", self.pin))
        self.connect = self.enterContext(patch.object(status.http.client, "HTTPSConnection"))
        self.connect.return_value.getresponse.side_effect = self.response
        self.overrides = {}
        self.calls = []

    def publish(self):
        directory = self.pin.parent
        target = "x86_64-unknown-linux-gnu"
        name = f"relavium-0.2.1-{target}.tar.gz"
        (directory / name).write_bytes(b"test")
        receipt = directory / "archive.json"
        receipt.write_text(json.dumps(dict(
            archive=name, bytes=4, expanded=100, manifest="a"*64,
            sha256=hashlib.sha256(b"test").hexdigest(), data="b"*64,
            build=dict(version="0.2.1", target=target))))
        self.authority.publish([repo.Release(receipt)])

    def response(self):
        method, path = self.connect.return_value.request.call_args.args
        self.assertEqual(method, "GET")
        self.assertTrue(path.startswith("/metadata/"))
        name = path.removeprefix("/metadata/")
        self.calls.append(name)
        if name in self.overrides:
            return self.overrides[name]
        source = self.authority.root_path.parent / name
        return Response(source.read_bytes()) if source.exists() else Response(b"", 404)

    def run_command(self, check, expected):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = status.main([check])
        self.assertEqual(code, expected, err.getvalue())
        return out.getvalue(), err.getvalue()

    def test_offline_pin_and_missing_pin_never_use_network(self):
        self.assertEqual(status.production_root(), self.authority.trusted_root)
        out, _ = self.run_command("root", 0)
        self.assertEqual(json.loads(out)["pinSha256"],
                         hashlib.sha256(self.authority.trusted_root).hexdigest())
        self.pin.unlink()
        with patch.dict("os.environ", RELAVIUM_TEST_ROOT=str(self.authority.root_path)):
            _, err = self.run_command("watch", 1)
            self.assertIn("Missing reviewed production pin", err)
        self.connect.assert_not_called()

    def test_rejects_bad_quorum_and_extra_fields_before_network(self):
        incomplete = json.loads(self.authority.trusted_root)
        incomplete["signatures"].pop()
        root = repo.Metadata.from_bytes(self.authority.trusted_root).signed
        root.roles["root"].threshold = 1
        weakened = repo._signed(root, root, self.authority.sign)
        for data in (weakened, json.dumps(incomplete).encode(), b" " * (repo.LIMIT["root"] + 1),
                     b'{"secret":"CANARY",' + self.authority.trusted_root[1:],
                     b'{"signed":null,' + self.authority.trusted_root[1:]):
            with self.subTest(length=len(data)):
                self.pin.write_bytes(data)
                out, err = self.run_command("watch", 1)
                self.assertIn("Invalid production pin", err)
                self.assertNotIn("CANARY", out + err)
        self.connect.assert_not_called()

    def test_rejects_linked_pin(self):
        self.pin.unlink()
        self.pin.hardlink_to(self.authority.root_path)
        with self.assertRaisesRegex(ValueError, "Invalid production pin"):
            status.production_root()

    def test_expired_initial_root_needs_successor_with_both_quorums(self):
        self.publish()
        root = repo.Metadata.from_bytes(self.authority.trusted_root).signed
        root.expires -= timedelta(days=366)
        expired = repo._signed(root, root, self.authority.sign)
        self.pin.write_bytes(expired)
        self.run_command("root", 1)
        self.overrides["1.root.json"] = Response(expired)
        self.run_command("watch", 1)
        self.authority.rotate()
        self.overrides["1.root.json"] = Response(expired)
        self.run_command("watch", 0)
        successor = json.loads((self.authority.root_path.parent / "2.root.json").read_bytes())
        successor["signatures"] = [sig for sig in successor["signatures"]
                                    if sig["keyid"] not in root.keys]
        self.overrides["1.root.json"] = Response(expired)
        self.overrides["2.root.json"] = Response(json.dumps(successor).encode())
        self.run_command("watch", 1)

    def test_root_rotation_and_exact_fixed_endpoint(self):
        self.publish()
        self.authority.rotate()
        self.authority.renew()
        out, _ = self.run_command("watch", 0)
        report = json.loads(out)["roles"]
        self.assertEqual({name: row["version"] for name, row in report.items()},
                         dict(root=2, targets=2, snapshot=2, timestamp=3))
        self.assertEqual(self.calls, ["1.root.json", "2.root.json", "3.root.json",
                                      "timestamp.json", "2.snapshot.json", "2.targets.json"])
        for call in self.connect.call_args_list:
            self.assertEqual(call.args, ("updates.relavium.ai",))
            self.assertTrue(call.kwargs["context"].check_hostname)
        for call in self.connect.return_value.request.call_args_list:
            self.assertEqual(call.kwargs["headers"], {"Cache-Control": "no-cache",
                                                      "Accept-Encoding": "identity"})

    def test_rejects_public_pin_mismatch_and_mixed_generations(self):
        self.publish()
        self.overrides["1.root.json"] = Response(self.authority.trusted_root + b" ")
        self.run_command("watch", 1)
        self.assertEqual(self.calls, ["1.root.json"])
        self.overrides.clear()
        metadata = self.authority.root_path.parent
        for role in ("snapshot", "targets"):
            self.overrides[f"1.{role}.json"] = Response(
                (metadata / f"1.{role}.json").read_bytes() + b" ")
            self.run_command("watch", 1)
            self.overrides.clear()
        foreign = repo.Rehearsal(self.pin.parent / "untrusted")
        self.overrides["2.root.json"] = Response(foreign.trusted_root)
        self.run_command("watch", 1)

    def test_refuses_cached_absence_redirect_and_unbounded_responses(self):
        self.publish()
        for header, value, code in (("Age", "20", 404), ("CF-Cache-Status", "HIT", 404),
                                    ("Location", "https://CANARY", 302)):
            response = Response(b"", code)
            response.headers[header] = value
            self.overrides["2.root.json"] = response
            out, err = self.run_command("watch", 1)
            self.assertNotIn("CANARY", out + err)
            self.assertEqual(self.calls[-1], "2.root.json")
        self.overrides.clear()
        timestamp = (self.authority.root_path.parent / "timestamp.json").read_bytes()
        for header, value in (("Content-Length", "1"), ("Content-Encoding", "gzip"),
                              ("Transfer-Encoding", "chunked")):
            response = Response(timestamp)
            if header in response.headers:
                response.headers.replace_header(header, value)
            else:
                response.headers[header] = value
            self.overrides["timestamp.json"] = response
            self.run_command("watch", 1)
        self.overrides["timestamp.json"] = Response(b" " * repo.LIMIT["timestamp"] + timestamp)
        self.run_command("watch", 1)

    def test_renewal_deadlines_and_expiry(self):
        self.publish()
        roles = status._live_roles(self.authority.trusted_root)
        for name, margin in status.RENEW.items():
            role = roles[name]
            due = role.expires - margin
            self.assertEqual(status._report({name: role}, due)[name]["status"], "due")
            with self.assertRaises(ValueError):
                status._report({name: role}, role.expires)
        now = roles["timestamp"].expires - timedelta(hours=20)
        with patch.object(status, "datetime") as clock:
            clock.now.return_value = now
            out, _ = self.run_command("watch", 1)
        self.assertEqual(json.loads(out)["roles"]["timestamp"]["status"], "page")


if __name__ == "__main__":
    unittest.main()
