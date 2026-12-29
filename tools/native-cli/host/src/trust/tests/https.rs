//! Private HTTPS rehearsal. Both fixed names resolve only to this listener.
//! Generate a separate disposable TLS key over a pipe, never a key file.
use super::*;
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use rustls::{ServerConfig, ServerConnection, StreamOwned};
use std::io::{BufRead, BufReader};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::time::Instant;

fn hostname(origin: &str) -> String {
    Url::parse(origin).unwrap().host_str().unwrap().to_owned()
}

fn accept(listener: &TcpListener) -> TcpStream {
    listener.set_nonblocking(true).unwrap();
    let start = Instant::now();
    loop {
        match listener.accept() {
            Ok((socket, _)) => {
                socket.set_nonblocking(false).unwrap();
                let timeout = Some(Duration::from_secs(5));
                socket.set_read_timeout(timeout).unwrap();
                socket.set_write_timeout(timeout).unwrap();
                return socket;
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                assert!(
                    start.elapsed() < Duration::from_secs(10),
                    "no loopback request"
                );
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(e) => panic!("loopback listener failed: {e}"),
        }
    }
}

fn identity() -> (Arc<ServerConfig>, reqwest::Certificate) {
    let output = std::process::Command::new(std::env::var_os("PYTHON").unwrap())
        .args([
            "-c",
            r#"
import sys
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization as s
from cryptography.hazmat.primitives.asymmetric import ec
from datetime import datetime, timedelta, timezone
key = ec.generate_private_key(ec.SECP256R1())
now = datetime.now(timezone.utc)
name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "Test only")])
cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
    .public_key(key.public_key()).serial_number(x509.random_serial_number())
    .not_valid_before(now - timedelta(minutes=5)).not_valid_after(now + timedelta(minutes=5))
    .add_extension(x509.SubjectAlternativeName([x509.DNSName(h) for h in sys.argv[1:]]), False)
    .sign(key, hashes.SHA256()))
sys.stdout.buffer.write(cert.public_bytes(s.Encoding.DER).hex().encode() + b'\n')
sys.stdout.buffer.write(key.private_bytes(s.Encoding.DER, s.PrivateFormat.PKCS8, s.NoEncryption()))
"#,
        ])
        .args([hostname(METADATA), hostname(TARGETS)])
        .output()
        .unwrap();
    assert!(output.status.success());
    let mut parts = output.stdout.splitn(2, |b| *b == b'\n');
    let cert = hex::decode(parts.next().unwrap()).unwrap();
    let key = PrivatePkcs8KeyDer::from(parts.next().unwrap().to_vec());
    server(CertificateDer::from(cert), key.into())
}

fn server(
    cert: CertificateDer<'static>,
    key: PrivateKeyDer<'static>,
) -> (Arc<ServerConfig>, reqwest::Certificate) {
    let root = reqwest::Certificate::from_der(cert.as_ref()).unwrap();
    let server = ServerConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_no_client_auth()
    .with_single_cert(vec![cert], key)
    .unwrap();
    (Arc::new(server), root)
}

pub(super) fn exercise(dir: &Path, pin: &[u8], archive: &str) {
    exercise_with(dir, pin, archive, identity());
}

// The operator Python stack has no wheel on Intel macOS. Exercise the same
// rustls server with a disposable certificate from the macOS system tool.
#[cfg(target_os = "macos")]
#[test]
fn loopback_https_without_operator_tools() {
    use rustls::pki_types::pem::PemObject;
    let dir = tempfile::tempdir().unwrap();
    let (pin, archive) = super::fixture::kit(dir.path(), false);
    let names = format!(
        "subjectAltName=DNS:{},DNS:{}",
        hostname(METADATA),
        hostname(TARGETS)
    );
    let output = std::process::Command::new("/usr/bin/openssl")
        .args([
            "req",
            "-x509",
            "-nodes",
            "-newkey",
            "rsa:2048",
            "-days",
            "1",
            "-subj",
            "/CN=Test only",
            "-addext",
            &names,
            "-addext",
            "basicConstraints=critical,CA:FALSE",
            "-keyout",
            "/dev/stdout",
        ])
        .current_dir(dir.path())
        .output()
        .unwrap();
    assert!(output.status.success());
    let cert = CertificateDer::from_pem_slice(&output.stdout).unwrap();
    let key = PrivateKeyDer::from_pem_slice(&output.stdout).unwrap();
    exercise_with(dir.path(), &pin, &archive, server(cert, key));
}

fn exercise_with(
    dir: &Path,
    pin: &[u8],
    archive: &str,
    (server, certificate): (Arc<ServerConfig>, reqwest::Certificate),
) {
    let digest = hex::encode(Sha256::digest(b"archive"));
    let channel = fs::read_dir(dir.join("targets"))
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .find(|name| name.contains(".channel-"))
        .unwrap();
    let expected = [
        "metadata/2.root.json".to_owned(),
        "metadata/timestamp.json".to_owned(),
        "metadata/1.snapshot.json".to_owned(),
        "metadata/1.targets.json".to_owned(),
        format!("targets/{channel}"),
        format!("targets/{digest}.{archive}"),
    ];

    for (fault, reason) in [
        ("302 Found\r\nLocation: /elsewhere", "trust"),
        ("429 Too Many Requests", "connectivity"),
        ("503 Service Unavailable", "connectivity"),
        ("200 OK\r\nContent-Length: 65537", "trust"),
        ("200 OK\r\nContent-Encoding: gzip", "trust"),
        ("revoke", "cancelled"),
        ("", ""),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let server = server.clone();
        let dir = dir.to_owned();
        let requests = expected.clone();
        let handler = std::thread::spawn(move || {
            for path in requests {
                let socket = accept(&listener);
                let conn = ServerConnection::new(server.clone()).unwrap();
                let mut stream = StreamOwned::new(conn, socket);
                let mut lines = BufReader::new(&mut stream).lines();
                assert_eq!(
                    lines.next().unwrap().unwrap(),
                    format!("GET /{path} HTTP/1.1")
                );
                let mut host = None;
                for line in &mut lines {
                    let line = line.unwrap().to_ascii_lowercase();
                    if line.is_empty() {
                        break;
                    }
                    assert!(!line.starts_with("authorization:") && !line.starts_with("cookie:"));
                    if let Some(h) = line.strip_prefix("host: ") {
                        host = Some(h.to_owned());
                    }
                }
                assert_eq!(
                    host.unwrap(),
                    hostname(if path.starts_with("metadata/") {
                        METADATA
                    } else {
                        TARGETS
                    })
                );
                if !fault.is_empty() && fault != "revoke" {
                    write!(stream, "HTTP/1.1 {fault}\r\nConnection: close\r\n\r\n").unwrap();
                    stream.flush().unwrap();
                    break;
                }
                let (status, body) = if path == "metadata/2.root.json" {
                    ("404 Not Found", vec![])
                } else {
                    ("200 OK", fs::read(dir.join(path)).unwrap())
                };
                write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                )
                .unwrap();
                stream.write_all(&body).unwrap();
                stream.flush().unwrap();
                if fault == "revoke" {
                    break;
                }
            }
        });
        let root = tempfile::tempdir().unwrap();
        let scratch = crate::local::private_temp(root.path()).unwrap();
        let store = Store::open(root.path(), scratch.path(), pin).unwrap();
        let first = std::sync::atomic::AtomicBool::new(true);
        let delivery = Delivery::loopback(store, addr, certificate.clone(), move || {
            if fault != "revoke" || first.swap(false, std::sync::atomic::Ordering::Relaxed) {
                Ok(())
            } else {
                Err(Error::other("cancelled"))
            }
        });
        let result = verify(pin, delivery, scratch);
        if fault.is_empty() {
            let dst = root.path().join("archive");
            result.unwrap().download(archive, &digest, 7, &dst).unwrap();
            assert_eq!(fs::read(dst).unwrap(), b"archive");
        } else {
            assert_eq!(category(&result.err().unwrap()), Some(reason));
        }
        handler.join().unwrap();
    }
}
