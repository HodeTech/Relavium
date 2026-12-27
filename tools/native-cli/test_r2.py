"""Exercise real boto3 request serialization against a disposable TLS origin."""
import ipaddress
import ssl
import tempfile
import threading
import unittest
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

from build import digest
from r2 import TIMESTAMP, Conflict, RehearsalR2, Uncertain


def tls_fixture(path):
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "local rehearsal")])
    alt = x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address("127.0.0.1"))])
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .serial_number(x509.random_serial_number()).public_key(key.public_key())
            .not_valid_before(now - timedelta(minutes=1)).not_valid_after(now + timedelta(hours=1))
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
