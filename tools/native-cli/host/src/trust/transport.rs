use super::store::{Metadata, Store};
use super::{
    ARCHIVE_LIMIT, CHANNEL_LIMIT, LIMITS, METADATA, Source, TARGET, TARGETS, check, invalid,
    offline,
};
use crate::{ordinary, owned_dir, valid_hash};
use futures::{TryStreamExt, stream};
use reqwest::{Client, StatusCode, header};
use std::fs::{self, File};
use std::io::{self, ErrorKind, Read};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tough::{Bytes, Transport, TransportError, TransportErrorKind, TransportStream, async_trait};
use url::Url;

pub(super) fn flat(name: &str) -> bool {
    (1..=240).contains(&name.len())
        && !name.starts_with('.')
        && !name.ends_with('.')
        && !name.contains("..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

#[derive(Clone, Copy)]
struct Request<'a> {
    name: &'a str,
    role: Option<Metadata>,
    limit: u64,
}

impl<'a> Request<'a> {
    fn parse(url: &'a Url) -> io::Result<Self> {
        if let Some(name) = url.as_str().strip_prefix(METADATA) {
            let role = Metadata::parse(name)?;
            return Ok(Self {
                name,
                role: Some(role),
                limit: role.limit(),
            });
        }
        let name = url.as_str().strip_prefix(TARGETS).ok_or_else(invalid)?;
        let (digest, file) = name.split_once('.').ok_or_else(invalid)?;
        check(flat(name) && valid_hash(digest))?;
        let channel = file == format!("channel-{TARGET}.json");
        Ok(Self {
            name,
            role: None,
            limit: if channel {
                CHANNEL_LIMIT
            } else {
                ARCHIVE_LIMIT
            },
        })
    }

    fn next_root(&self) -> bool {
        matches!(self.role, Some(Metadata::Root(_)))
    }
}

#[derive(Clone)]
enum Input {
    Https(Client, Arc<dyn Fn() -> io::Result<()> + Send + Sync>),
    Kit(PathBuf),
    Cache,
}

#[derive(Clone)]
pub(super) struct Delivery {
    input: Input,
    store: Arc<Mutex<Store>>,
}

// Never print the client, proxy credentials, paths or contents of metadata.
impl std::fmt::Debug for Delivery {
    fn fmt(&self, fmt: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        fmt.write_str("Delivery")
    }
}

fn https() -> reqwest::ClientBuilder {
    // reqwest's rustls backend uses the platform verifier. Preserve system
    // proxy support. No cookies, content decoding, redirects or retries.
    Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(300))
}

fn single(item: Result<Bytes, TransportError>) -> TransportStream {
    Box::pin(stream::iter([item]))
}

fn transfer(error: io::Error) -> TransportError {
    TransportError::new_with_cause(TransportErrorKind::Other, "delivery", error)
}

fn kit_file(dir: &std::path::Path, request: Request<'_>) -> io::Result<Option<TransportStream>> {
    let parent = dir.join(if request.role.is_some() {
        "metadata"
    } else {
        "targets"
    });
    owned_dir(&parent, false)?;
    let path = parent.join(request.name);
    if request.next_root()
        && matches!(path.symlink_metadata(), Err(e) if e.kind() == ErrorKind::NotFound)
    {
        return Ok(None);
    }
    ordinary(&path, request.limit)?;
    let file = File::open(path)?;
    let chunks = stream::try_unfold(file, |mut file| async move {
        let mut chunk = vec![0; 64 << 10];
        let n = file.read(&mut chunk).map_err(transfer)?;
        chunk.truncate(n);
        Ok((n != 0).then(|| (Bytes::from(chunk), file)))
    });
    Ok(Some(Box::pin(chunks)))
}

async fn network(
    client: &Client,
    url: &Url,
    request: Request<'_>,
) -> io::Result<Option<TransportStream>> {
    let response = client
        .get(url.clone())
        .header(header::ACCEPT_ENCODING, "identity")
        .send()
        .await
        .map_err(|_| offline())?;
    if !accept_response(
        request,
        response.status(),
        response.headers(),
        response.content_length(),
    )? {
        return Ok(None);
    }
    Ok(Some(Box::pin(
        response.bytes_stream().map_err(|_| transfer(offline())),
    )))
}

fn accept_response(
    request: Request<'_>,
    status: StatusCode,
    headers: &header::HeaderMap,
    length: Option<u64>,
) -> io::Result<bool> {
    match status {
        StatusCode::NOT_FOUND if request.next_root() => return Ok(false),
        StatusCode::OK => {}
        status if status.is_server_error() || status == StatusCode::TOO_MANY_REQUESTS => {
            return Err(offline());
        }
        _ => return Err(invalid()),
    }
    check(!headers.contains_key(header::CONTENT_ENCODING))?;
    check(length.is_none_or(|length| length <= request.limit))?;
    Ok(true)
}

impl Delivery {
    pub fn new(source: Source, store: Store, pin: &[u8]) -> io::Result<Self> {
        let input = match source {
            Source::Cached => Input::Cache,
            Source::Offline(dir) => {
                check(dir.is_absolute())?;
                owned_dir(&dir, false)?;
                owned_dir(&dir.join("metadata"), false)?;
                owned_dir(&dir.join("targets"), false)?;
                let first = dir.join("metadata/1.root.json");
                ordinary(&first, LIMITS.max_root_size)?;
                check(fs::read(first)? == pin)?;
                Input::Kit(dir)
            }
            Source::Online => {
                Input::Https(https().build().map_err(|_| offline())?, Arc::new(|| Ok(())))
            }
            Source::Background(version) => Input::Https(
                https().build().map_err(|_| offline())?,
                Arc::new(move || crate::delivery::background_grant(version.as_deref())),
            ),
        };
        Ok(Self {
            input,
            store: Arc::new(Mutex::new(store)),
        })
    }

    #[cfg(test)]
    pub(super) fn loopback(
        store: Store,
        address: std::net::SocketAddr,
        certificate: reqwest::Certificate,
        grant: impl Fn() -> io::Result<()> + Send + Sync + 'static,
    ) -> Self {
        assert!(address.ip().is_loopback());
        let mut builder = https()
            .no_proxy()
            .tls_certs_only([certificate])
            .timeout(Duration::from_secs(5));
        for base in [METADATA, TARGETS] {
            let url = Url::parse(base).unwrap();
            builder = builder.resolve(url.host_str().unwrap(), address);
        }
        Self {
            input: Input::Https(builder.build().unwrap(), Arc::new(grant)),
            store: Arc::new(Mutex::new(store)),
        }
    }

    pub fn store(&self) -> io::Result<MutexGuard<'_, Store>> {
        self.store.lock().map_err(|_| invalid())
    }

    async fn get(&self, url: &Url) -> io::Result<Option<TransportStream>> {
        let request = Request::parse(url)?;
        let cached = if let Some(role) = request.role {
            let mut store = self.store()?;
            store.commit_pending()?;
            store.cached(role, matches!(self.input, Input::Cache))?
        } else {
            None
        };
        let input = match &self.input {
            Input::Kit(dir) => kit_file(dir, request)?,
            _ if cached.is_some() => cached.clone().map(|raw| single(Ok(raw.into()))),
            Input::Cache if request.next_root() => None,
            Input::Cache if request.role.is_none() && request.limit == CHANNEL_LIMIT => {
                Some(single(Ok(self.store()?.channel()?.into())))
            }
            Input::Cache => return Err(invalid()),
            Input::Https(client, grant) => {
                // A check can span several roles and two hosts. Consent to the
                // first request cannot authorize later requests after revocation.
                grant()
                    .and_then(|()| crate::progress::checkpoint())
                    .map_err(|_| io::Error::from(ErrorKind::Interrupted))?;
                network(client, url, request).await?
            }
        };
        let Some(role) = request.role else {
            // The loader wraps target streams in its signed size and digest adapters.
            return Ok(input);
        };
        let Some(mut input) = input else {
            check(request.next_root() && cached.is_none())?;
            return Ok(None);
        };
        let mut raw = Vec::new();
        while let Some(chunk) = input.try_next().await.map_err(|_| offline())? {
            check((raw.len() + chunk.len()) as u64 <= request.limit)?;
            raw.extend_from_slice(&chunk);
        }
        check(cached.is_none_or(|old| old == raw))?;
        self.store()?.stage(role, &raw)?;
        Ok(Some(single(Ok(raw.into()))))
    }
}

#[async_trait]
impl Transport for Delivery {
    async fn fetch(&self, url: Url) -> Result<TransportStream, TransportError> {
        // tough 0.24.1 treats any initial fetch error as "no next root".
        // Report failures inside the stream so only a genuine absence ends rotation.
        Ok(match self.get(&url).await {
            Ok(Some(stream)) => stream,
            Ok(None) => single(Err(TransportError::new(
                TransportErrorKind::FileNotFound,
                "next root",
            ))),
            Err(error) => single(Err(transfer(error))),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_missing_next_root_may_end_rotation() {
        let request = Request {
            name: "2.root.json",
            role: Some(Metadata::Root(2)),
            limit: LIMITS.max_root_size,
        };
        let mut headers = header::HeaderMap::new();
        assert!(!accept_response(request, StatusCode::NOT_FOUND, &headers, None).unwrap());
        assert!(
            accept_response(
                Request {
                    role: Some(Metadata::Timestamp),
                    ..request
                },
                StatusCode::NOT_FOUND,
                &headers,
                None
            )
            .is_err()
        );
        for (status, kind) in [
            (StatusCode::FOUND, ErrorKind::InvalidData),
            (StatusCode::PARTIAL_CONTENT, ErrorKind::InvalidData),
            (StatusCode::SERVICE_UNAVAILABLE, ErrorKind::NotConnected),
            (StatusCode::TOO_MANY_REQUESTS, ErrorKind::NotConnected),
        ] {
            assert_eq!(
                accept_response(request, status, &headers, None)
                    .unwrap_err()
                    .kind(),
                kind
            );
        }
        assert!(accept_response(request, StatusCode::OK, &headers, Some(request.limit)).unwrap());
        assert!(
            accept_response(request, StatusCode::OK, &headers, Some(request.limit + 1)).is_err()
        );
        headers.insert(header::CONTENT_ENCODING, "gzip".parse().unwrap());
        assert!(accept_response(request, StatusCode::OK, &headers, None).is_err());
    }

    #[test]
    fn flat_names_are_bounded_to_single_ascii_components() {
        for valid in ["a", "A_1-b.json", &"x".repeat(240)] {
            assert!(flat(valid));
        }
        for invalid in [
            "",
            ".x",
            "x.",
            "x..y",
            "x/y",
            "x\\y",
            "é",
            "%2e",
            &"x".repeat(241),
        ] {
            assert!(!flat(invalid));
        }
    }

    #[test]
    fn https_client_refuses_cleartext_before_opening_a_socket() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let url = Url::parse(&format!(
            "http://{}/timestamp.json",
            listener.local_addr().unwrap()
        ))
        .unwrap();
        let request = Request {
            name: "timestamp.json",
            role: Some(Metadata::Timestamp),
            limit: LIMITS.max_timestamp_size,
        };
        let client = https()
            .no_proxy()
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let error = runtime
            .block_on(network(&client, &url, request))
            .err()
            .unwrap();
        assert_eq!(error.kind(), ErrorKind::NotConnected);
        assert_eq!(listener.accept().unwrap_err().kind(), ErrorKind::WouldBlock);
    }

    #[test]
    fn accepts_only_the_two_exact_origins_and_the_expected_name_layout() {
        let name = format!("{}.channel-{TARGET}.json", "b".repeat(64));
        for good in [
            format!("{METADATA}timestamp.json"),
            format!("{METADATA}2.root.json"),
            format!("{METADATA}42.snapshot.json"),
            format!("{METADATA}4.targets.json"),
            format!("{TARGETS}{name}"),
        ] {
            assert!(Request::parse(&Url::parse(&good).unwrap()).is_ok());
        }
        for bad in [
            format!("file:///tmp/{name}"),
            format!("{TARGETS}plain.tar.gz"),
            format!("{TARGETS}{name}?key=1"),
            format!("{TARGETS}{name}#secret"),
            format!("{TARGETS}{name}%2fhidden"),
            format!("{TARGETS}nested/{name}"),
            format!("{TARGETS}{}", "a".repeat(256)),
            format!("{METADATA}timestamp.json?mirror"),
            format!("{METADATA}targets.json"),
            format!("{METADATA}3.delegation.json"),
            format!("{METADATA}01.snapshot.json"),
            format!(
                "{}timestamp.json",
                METADATA.replace("https://", "https://user@")
            ),
            format!("{}timestamp.json", METADATA.replace("https://", "http://")),
            format!(
                "{}timestamp.json",
                METADATA.replace("/metadata/", ".other.invalid/metadata/")
            ),
        ] {
            assert!(Request::parse(&Url::parse(&bad).unwrap()).is_err());
        }
    }
}
