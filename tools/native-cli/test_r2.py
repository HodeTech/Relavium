"""Check boto3 serialization on loopback and intercept production requests before I/O."""
import io
import ipaddress
import os
import ssl
import tempfile
import threading
import unittest
from dataclasses import replace
from datetime import datetime, timezone
from email.message import Message
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from botocore.awsrequest import AWSResponse
from botocore.httpsession import URLLib3Session
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

from build import digest
from r2 import (TIMESTAMP, Conflict, ProductionR2, RehearsalR2, SessionScope, TemporarySession,
                Uncertain)


def tls_fixture(path):
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "local rehearsal")])
    alt = x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))])
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .serial_number(x509.random_serial_number()).public_key(key.public_key())
            .not_valid_before(datetime(2020, 1, 1, tzinfo=timezone.utc))
            .not_valid_after(datetime(2100, 1, 1, tzinfo=timezone.utc))
            .add_extension(alt, critical=False).sign(key, hashes.SHA256()))
    # SSLContext accepts a certificate chain only from a file. Remove the
    # ephemeral server key before the clients start and retain only its public cert.
    private = path / "ephemeral"
    with private.open("xb") as stream:
        private.chmod(0o600)
        stream.write(key.private_bytes(serialization.Encoding.PEM,
                                       serialization.PrivateFormat.PKCS8,
                                       serialization.NoEncryption()))
    ca = path / "loopback.crt"
    ca.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(ca, private)
    private.unlink()
    return context, ca


class Loopback(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass  # Never echo request headers or paths.

    def reply(self, status, data, **headers):
        self.send_response(status)
        self.send_header("Connection", "close")
        self.send_header("Content-Length", str(len(data)))
        for name, value in headers.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)

    def do_PUT(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        self.server.writes.append((self.path, self.headers.get("If-Match"),
                                   self.headers.get("If-None-Match"),
                                   self.headers.get("Cache-Control")))
        if self.server.failure:
            self.reply(503, b"<Error><Code>ServiceUnavailable</Code></Error>")
            return
        old = self.server.objects.get(self.path)
        if (self.headers.get("If-None-Match") == "*" and old or
                self.headers.get("If-Match") and self.headers["If-Match"] != old[0]):
            self.reply(412, b"<Error><Code>PreconditionFailed</Code></Error>")
            return
        tag = f'"tag-{len(self.server.writes)}"'
        self.server.objects[self.path] = tag, body
        self.reply(200, b"", ETag=tag)

    def do_GET(self):
        path = self.path
        if self.server.group:
            self.server.reads.append((path, self.headers.get("Cache-Control"),
                                      "Authorization" in self.headers))
            path = "/rehearsal-" + self.server.group + path
        if self.server.failure:
            self.reply(301, b"", Location="https://127.0.0.1:1/unexpected")
        elif path not in self.server.objects:
            self.reply(404, b"<Error><Code>NoSuchKey</Code></Error>")
        else:
            tag, data = self.server.objects[path]
            self.reply(200, data, ETag=tag, **{"Cache-Control": self.server.cache})


class R2Test(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        ctx, cert = tls_fixture(Path(work.name))
        objects = {}

        def start(group):
            server = ThreadingHTTPServer(("127.0.0.1", 0), Loopback)
            server.socket = ctx.wrap_socket(server.socket, server_side=True)
            server.writes = []
            server.reads = []
            server.cache = "no-store, no-transform"
            server.failure = False
            server.group = group
            server.objects = objects
            thread = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
            thread.start()
            self.addCleanup(server.server_close)
            self.addCleanup(thread.join)
            self.addCleanup(server.shutdown)
            return server

        self.s3, self.downloads, self.updates = map(start, ("", "targets", "metadata"))
        self.origin = RehearsalR2(self.s3.server_port, self.downloads.server_port,
                                  self.updates.server_port, cert)

    def test_create_only_and_conditional_replacement_on_wire(self):
        self.assertIsNone(self.origin.read(TIMESTAMP))
        data = b"immutable"
        archive = "targets/" + digest(data) + ".relavium-0.3.0-x86_64-unknown-linux-gnu.tar.gz"
        self.origin.put(archive, data, None)
        with self.assertRaises(Conflict):
            self.origin.put(archive, data, None)
        with self.assertRaises(ValueError):
            self.origin.put(archive, data, '"tag-1"')
        self.origin.put(TIMESTAMP, b"one", None)
        first = self.origin.read(TIMESTAMP)
        self.origin.put(TIMESTAMP, b"two", first.etag)
        with self.assertRaises(Conflict):
            self.origin.put(TIMESTAMP, b"three", first.etag)
        self.assertEqual(self.origin.read(TIMESTAMP).data, b"two")
        self.assertEqual(self.s3.writes[0][:3], ("/rehearsal-targets/" + archive, None, "*"))
        self.assertIn("immutable", self.s3.writes[0][-1])
        self.assertEqual(self.s3.writes[-1], ("/rehearsal-metadata/" + TIMESTAMP, first.etag,
                                             None, "no-store, no-transform"))
        for cold in (True, False):
            self.assertEqual(self.origin.public(archive, cold=cold), data)
            self.assertEqual(self.origin.public(TIMESTAMP, cold=cold), b"two")
        self.assertEqual(self.updates.reads, [("/metadata/timestamp.json", "no-cache", False),
                                             ("/metadata/timestamp.json", None, False)])
        self.assertEqual(self.downloads.reads, [("/" + archive, "no-cache", False),
                                               ("/" + archive, None, False)])

    def test_fail_closed_on_redirect_cache_and_unconfirmed_write(self):
        self.origin.put(TIMESTAMP, b"one", None)
        self.updates.cache = "public, max-age=9999"
        with self.assertRaisesRegex(ValueError, "cached metadata"):
            self.origin.public(TIMESTAMP, cold=False)
        self.updates.failure = True
        with self.assertRaisesRegex(ValueError, "invalid public"):
            self.origin.public(TIMESTAMP, cold=True)
        self.s3.failure = True
        with self.assertRaises(Uncertain):
            self.origin.put("metadata/1.root.json", b"root", None)
        self.assertEqual(len(self.s3.writes), 2)

    def test_no_paths_outside_the_rehearsal_profile(self):
        for key in ("metadata/bootstrap", "targets/../credentials", "metadata/0.root.json",
                    "targets/example", "targets/" + "a"*64 + ".relavium-x.exe"):
            with self.assertRaises(ValueError):
                self.origin.put(key, b"bad", None)
        for tag in ("*", "", "unquoted", '"a","b"', '"a"\r\nBad:header'):
            with self.assertRaises(ValueError):
                self.origin.put(TIMESTAMP, b"bad", tag)
        self.assertFalse(self.s3.writes)


def pin(data):
    return dict(bytes=len(data), sha256=digest(data))


class Body(io.BytesIO):
    def stream(self):
        yield self.read()


class PublisherTransport(unittest.TestCase):
    account = "a"*32
    endpoint = f"https://{account}.r2.cloudflarestorage.com"
    archive = "targets/" + digest(b"archive") + ".relavium-0.3.0-x86_64-unknown-linux-gnu.tar.gz"

    def setUp(self):
        self.enterContext(patch("socket.getaddrinfo", side_effect=AssertionError("unexpected DNS")))
        self.send = self.enterContext(patch.object(URLLib3Session, "send", autospec=True))
        self.now = 1_798_329_600
        self.enterContext(patch("r2.time", return_value=self.now))
        self.scopes = []
        self.objects = {TIMESTAMP: pin(b"new"), self.archive: pin(b"archive")}
        self.origin = ProductionR2(self.account, self.objects, self.issue)

    def issue(self, scope):
        self.scopes.append(scope)
        return TemporarySession(scope, "fixture", "test-only", f"session-{len(self.scopes)}",
                                self.now + 300)

    def respond(self, data=b"", status=200, **extra):
        headers = {"content-length": str(len(data)), "etag": '"observed"', **extra}
        self.send.return_value = AWSResponse(self.endpoint, status, headers, Body(data))

    def test_reviewed_uploads_and_reads_only_with_object_bound_fresh_sessions(self):
        with patch.dict(os.environ, {"AWS_PROFILE": "missing", "AWS_ENDPOINT_URL": "http://bad",
                                     "AWS_ACCESS_KEY_ID": "wrong", "AWS_SECRET_ACCESS_KEY": "wrong",
                                     "AWS_CA_BUNDLE": "/unused", "HTTPS_PROXY": "http://bad"}):
            origin = ProductionR2(self.account, self.objects, self.issue)
            self.respond()
            origin.put(self.archive, b"archive", None)
            self.respond(b"archive")
            self.assertEqual(origin.read(self.archive).data, b"archive")
            self.respond()
            origin.put(TIMESTAMP, b"new", None)
        self.assertEqual(self.scopes, [
            SessionScope(self.account, "relavium-downloads", self.archive, "PutObject"),
            SessionScope(self.account, "relavium-downloads", self.archive, "GetObject"),
            SessionScope(self.account, "relavium-updates", TIMESTAMP, "PutObject")])
        self.assertEqual(self.send.call_count, 3)
        for i, call in enumerate(self.send.call_args_list):
            scope = self.scopes[i]
            transport, request = call.args
            self.assertTrue(transport._verify)
            self.assertIsNone(transport._proxy_config.proxy_url_for(request.url))
            self.assertEqual(request.url, f"{self.endpoint}/{scope.bucket}/{scope.key}")
            self.assertEqual(request.headers["X-Amz-Security-Token"], f"session-{i + 1}".encode())
            self.assertIn(b"Credential=fixture/", request.headers["Authorization"])
            if request.method == "PUT":
                self.assertEqual(request.headers["If-None-Match"], b"*")
                self.assertEqual(request.headers["X-Amz-Content-SHA256"],
                                 self.objects[scope.key]["sha256"].encode())

    def test_previous_timestamp_is_read_only_and_etag_consumed_once(self):
        origin = ProductionR2(self.account, self.objects, self.issue, before=pin(b"previous"))
        with self.assertRaises(ValueError):
            origin.put(TIMESTAMP, b"new", '"observed"')
        self.respond(b"previous")
        old = origin.read(TIMESTAMP)
        for previous, body in ((None, b"new"), ('"other"', b"new"), (old.etag, old.data)):
            with self.assertRaises(ValueError):
                origin.put(TIMESTAMP, body, previous)
        self.respond(b"<Error><Code>PreconditionFailed</Code></Error>", 412)
        with self.assertRaises(Conflict):
            origin.put(TIMESTAMP, b"new", old.etag)
        self.assertEqual(self.send.call_args.args[1].headers["If-Match"], old.etag.encode())
        with self.assertRaises(ValueError):
            origin.put(TIMESTAMP, b"new", old.etag)
        self.assertEqual(self.send.call_count, 2)

    def test_invalid_pins_and_unreviewed_bytes_stop_before_issue(self):
        for account, objects in (("account.invalid", self.objects), (self.account, {}),
                                 (self.account, {TIMESTAMP: {"bytes": True, "sha256": "a"*64}}),
                                 (self.account, {**self.objects, self.archive: pin(b"other")}),
                                 (self.account, {**self.objects, "metadata/debug": pin(b"x")})):
            with self.assertRaises(ValueError):
                ProductionR2(account, objects, self.issue)
        # Mutating the caller's mapping cannot expand the reviewed grant.
        self.objects[TIMESTAMP].update(pin(b"substitute"))
        self.objects["metadata/2.root.json"] = pin(b"root")
        with self.assertRaises(ValueError):
            self.origin.put(TIMESTAMP, b"substitute", None)
        with self.assertRaises(ValueError):
            self.origin.read("metadata/2.root.json")
        with self.assertRaises(ValueError):
            self.origin.public("metadata/2.root.json", cold=True)
        with self.assertRaises(ValueError):
            self.origin.put(self.archive, b"archive", '"etag"')
        self.assertFalse(self.scopes)
        self.send.assert_not_called()

    def test_refuses_missing_expired_and_broader_sessions_and_redacts_errors(self):
        def unavailable(_):
            raise RuntimeError("CANARY")

        now = self.now
        for issuer in (unavailable, lambda _: None,
                       lambda s: replace(self.issue(s), session_token=""),
                       lambda s: replace(self.issue(s), expires_at=now),
                       lambda s: replace(self.issue(s), expires_at=now + 3600),
                       lambda s: replace(self.issue(s), scope=replace(s, key="metadata/*")),
                       lambda s: replace(self.issue(s), scope=replace(s, action="PutObject"))):
            origin = ProductionR2(self.account, self.objects, issuer)
            with self.assertRaises(Uncertain) as failure:
                origin.read(TIMESTAMP)
            self.assertNotIn("CANARY", str(failure.exception))
        with patch.dict(os.environ, {"SSLKEYLOGFILE": "CANARY"}):
            with self.assertRaises(Uncertain):
                self.origin.put(TIMESTAMP, b"new", None)
        for name in ("botocore.auth", "botocore.signers.details", "urllib3.util.retry", None):
            with self.subTest(name=name), self.assertNoLogs(name, level="DEBUG"), self.assertRaises(Uncertain):
                self.origin.read(TIMESTAMP)
        self.send.assert_not_called()

    def test_no_discovery_redirect_or_retry_and_no_raw_sdk_errors(self):
        self.respond(b"<Error><Code>PermanentRedirect</Code></Error>", 301,
                     **{"x-amz-bucket-region": "us-east-1", "location": "https://bad"})
        with self.assertRaises(Uncertain):
            self.origin.read(TIMESTAMP)
        self.send.assert_called_once()
        self.respond(b"<Error><Code>NoSuchKey</Code></Error>", 404)
        self.assertIsNone(self.origin.read(TIMESTAMP))
        self.respond(b"old")
        with self.assertRaisesRegex(ValueError, "differ"):
            self.origin.read(TIMESTAMP)
        self.send.side_effect = RuntimeError("CANARY")
        with self.assertRaises(Uncertain) as failure:
            self.origin.put(TIMESTAMP, b"new", None)
        self.assertNotIn("CANARY", str(failure.exception))
        self.assertEqual(self.send.call_count, 4)

    def test_anonymous_fixed_public_hosts_validate_bytes_and_cache(self):
        with patch("r2.http.client.HTTPSConnection") as connection:
            conn = connection.return_value
            response = conn.getresponse.return_value.__enter__.return_value

            def serve(data, policy, edge):
                headers = Message()
                headers["Content-Length"] = str(len(data))
                headers["Cache-Control"] = policy
                headers["CF-Cache-Status"] = edge
                response.headers = headers
                response.getheader.side_effect = headers.get
                response.status = 200
                response.read.return_value = data

            meta = "no-store, no-transform"
            immutable = "public, max-age=31536000, immutable, no-transform"
            for key, data, host, policy, edge in (
                    (TIMESTAMP, b"new", "updates.relavium.ai", meta, "DYNAMIC"),
                    (self.archive, b"archive", "downloads.relavium.ai", immutable, "HIT")):
                serve(data, policy, edge)
                self.assertEqual(self.origin.public(key, cold=True), data)
                self.assertEqual(connection.call_args.args, (host, 443))
                self.assertTrue(connection.call_args.kwargs["context"].check_hostname)
                conn.request.assert_called_with("GET", "/" + key, headers={"Cache-Control": "no-cache"})
            for key, data, policy, edge in ((TIMESTAMP, b"new", meta, "HIT"),
                                            (TIMESTAMP, b"old", meta, "DYNAMIC"),
                                            (self.archive, b"archive", immutable, "STALE"),
                                            (self.archive, b"archive", meta, "BYPASS")):
                serve(data, policy, edge)
                with self.assertRaises(ValueError):
                    self.origin.public(key, cold=False)
            serve(b"archive", immutable, "HIT")
            response.headers["Age"] = "31536001"
            with self.assertRaises(ValueError):
                self.origin.public(self.archive, cold=False)
        self.assertFalse(self.scopes)
