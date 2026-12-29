"""Conditional R2 operations for isolated rehearsals and a protected publisher."""
from collections.abc import Callable, Mapping
import http.client
import logging
import os
import re
import ssl
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from secrets import token_hex
from time import time
from typing import Literal, Protocol, TypedDict

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from botocore.loaders import Loader
from botocore.session import Session

from build import PINS, digest, require
from bundle import MAX_ARCHIVE
from repository import LIMIT, SHA256, TARGET, VERSION

JSON_SUFFIX = ".json"
TIMESTAMP = "metadata/timestamp.json"
METADATA_LIMIT = 8 * 1024 * 1024
DOWNLOAD = re.compile(
    rf"[0-9a-f]{{64}}\.(?:(channel)-|(relavium-installer-1)-|relavium-{VERSION.pattern}-)"
    rf"({TARGET.pattern})(\.json|\.tar\.gz|\.zip|\.exe)?", re.ASCII)


@dataclass(frozen=True)
class Stored:
    data: bytes
    etag: str


class Origin(Protocol):
    """Separate authorization for targets, metadata and public read-back."""

    def read(self, key: str) -> Stored | None: ...

    def put(self, key: str, data: bytes, previous: str | None) -> None: ...

    def public(self, key: str, *, cold: bool) -> bytes: ...


class Conflict(RuntimeError):
    """The condition lost. Reconcile committed bytes before proceeding."""


class Uncertain(RuntimeError):
    """The operation could have committed. Never retry automatically."""


def split_key(key):
    group, _, name = key.partition("/")
    if group == "metadata":
        require(key == TIMESTAMP or re.fullmatch(
            r"[1-9]\d{0,15}\.(root|snapshot|targets)\.json", name, re.ASCII),
            "unrecognized metadata path")
    else:
        match = DOWNLOAD.fullmatch(name)
        require(group == "targets" and match, "unrecognized download path")
        channel, helper, target, extension = match.groups()
        windows = target.endswith("windows-msvc")
        suffix = ".zip" if windows else ".tar.gz"
        if channel:
            suffix = JSON_SUFFIX
        elif helper:
            suffix = ".exe" if windows else None
        require(PINS["targets"].get(target) and suffix == extension, "unsupported download")
    return group, name


def limit(key):
    return METADATA_LIMIT if key.startswith("metadata/") else MAX_ARCHIVE


def etag(value):
    require(isinstance(value, str) and re.fullmatch(r'"[!#-~]{1,256}"', value),
            "a single strong ETag is required")
    return value


def _loopback(port):
    require(type(port) is int and 1024 <= port <= 65535, "invalid rehearsal port")
    return f"https://127.0.0.1:{port}"


class ObjectPin(TypedDict):
    sha256: str
    bytes: int


@dataclass(frozen=True)
class SessionScope:
    account_id: str
    bucket: str
    key: str
    action: Literal["GetObject", "PutObject"]


@dataclass(frozen=True, repr=False)
class TemporarySession:
    """An external issuer must bind one action and one exact object. UTC Unix expiry."""
    scope: SessionScope
    access_key_id: str
    secret_access_key: str
    session_token: str
    expires_at: int


class _IsolatedSession(Session):
    """Never load local AWS profiles, credentials, bearer tokens or custom models."""
    @property
    def full_config(self):
        return {"profiles": {}}

    def get_credentials(self):
        raise ValueError("implicit credentials disabled")

    def get_auth_token(self, **kwargs):
        return None


def _sdk():
    session = _IsolatedSession(session_vars={"profile": (None, None, None, None)})
    session.register_component("data_loader", Loader(
        extra_search_paths=[Loader.BUILTIN_DATA_PATH], include_default_search_paths=False))
    return boto3.Session(botocore_session=session)


def _client(sdk, endpoint, verify, scope, grant):
    client = sdk.client(
        "s3", endpoint_url=endpoint, region_name="auto", verify=verify,
        aws_access_key_id=grant.access_key_id, aws_secret_access_key=grant.secret_access_key,
        aws_session_token=grant.session_token,
        config=Config(signature_version="s3v4", s3={"addressing_style": "path",
                                                  "payload_signing_enabled": True},
                      connect_timeout=5, read_timeout=60, retries={"total_max_attempts": 1},
                      defaults_mode="legacy", ignore_configured_endpoint_urls=True, proxies={},
                      request_checksum_calculation="when_required",
                      response_checksum_validation="when_required"))

    sent = False

    def restrict(request, **_):
        # The S3 region handler can attempt a redirect even with retries disabled.
        nonlocal sent
        method = "GET" if scope.action == "GetObject" else "PUT"
        require(not sent and time() < grant.expires_at and request.method == method
                and request.url == f"{endpoint}/{scope.bucket}/{scope.key}"
                and request.headers.get("X-Amz-Security-Token") == grant.session_token.encode()
                and request.headers.get("Authorization", b"").startswith(b"AWS4-HMAC-SHA256 "),
                "unexpected S3 request")
        sent = True

    client.meta.events.register_first("before-send.s3", restrict)
    return client


_CACHE = {"metadata": "no-store, no-transform",
          "targets": "public, max-age=31536000, immutable, no-transform"}


def _policy(value):
    return sorted(item.strip() for item in value.lower().split(","))


class _R2:
    """Common one-shot S3 and anonymous HTTPS protocol."""

    def _client(self, scope):
        raise NotImplementedError

    def _scope(self, key, action):
        group, _ = split_key(key)
        return SessionScope(self._account, self._buckets[group], key, action)

    def _maximum(self, key):
        return limit(key)

    def _verify_upload(self, key, data):
        group, name = split_key(key)
        require(0 < len(data) <= self._maximum(key), "invalid upload size")
        if group == "targets":
            require(name.startswith(digest(data) + "."), "download name mismatch")

    def read(self, key):
        scope = self._scope(key, "GetObject")
        try:
            with closing(self._client(scope)) as client:
                obj = client.get_object(Bucket=scope.bucket, Key=key)
                with closing(obj["Body"]) as body:
                    require(obj["ResponseMetadata"]["HTTPStatusCode"] == 200
                            and not obj.get("ContentEncoding")
                            and 0 < obj["ContentLength"] <= self._maximum(key), "bad R2 object")
                    data = body.read(obj["ContentLength"] + 1)
                    require(len(data) == obj["ContentLength"], "truncated R2 object")
                    return Stored(data, etag(obj["ETag"]))
        except ClientError as error:
            if (error.response.get("ResponseMetadata", {}).get("HTTPStatusCode") == 404
                    and error.response.get("Error", {}).get("Code") == "NoSuchKey"):
                return None
            raise Uncertain("R2 read refused") from None
        except Exception:
            raise Uncertain("R2 read failed") from None

    def _condition(self, key, previous):
        if previous is None:
            return {"IfNoneMatch": "*"}
        require(key == TIMESTAMP, "immutable key")
        return {"IfMatch": etag(previous)}

    def put(self, key, data, previous):
        scope = self._scope(key, "PutObject")
        self._verify_upload(key, data)
        group, _, name = key.partition("/")
        content_type = "application/json" if name.endswith(JSON_SUFFIX) else "application/octet-stream"
        condition = self._condition(key, previous)
        try:
            with closing(self._client(scope)) as client:
                result = client.put_object(
                    Bucket=scope.bucket, Key=key, Body=data, ContentLength=len(data),
                    CacheControl=_CACHE[group], ContentType=content_type, **condition)
                require(result["ResponseMetadata"]["HTTPStatusCode"] == 200, "unconfirmed write")
        except ClientError as error:
            if error.response.get("ResponseMetadata", {}).get("HTTPStatusCode") == 412:
                raise Conflict("R2 precondition failed") from None
            raise Uncertain("unconfirmed R2 write") from None
        except Exception:
            raise Uncertain("unconfirmed R2 write") from None

    def _cache(self, response, group):
        if group == "metadata":
            require("no-store" in _policy(response.getheader("Cache-Control", ""))
                    and response.getheader("Age", "0") == "0", "cached metadata")

    def public(self, key, *, cold):
        group, _ = split_key(key)
        # A direct HTTPS request: no proxy, authentication, cookies or redirects.
        headers = {"Cache-Control": "no-cache"} if cold else {}
        with closing(http.client.HTTPSConnection(
                *self._origins[group], context=self._tls, timeout=60)) as conn:
            conn.request("GET", "/" + key, headers=headers)
            with conn.getresponse() as response:
                sizes = response.headers.get_all("Content-Length", [])
                require(response.status == 200 and not response.getheader("Content-Encoding")
                        and not response.getheader("Transfer-Encoding") and len(sizes) == 1
                        and re.fullmatch(r"\d{1,10}", sizes[0], re.ASCII)
                        and 0 < int(sizes[0]) <= self._maximum(key), "invalid public read")
                self._cache(response, group)
                data = response.read(int(sizes[0]) + 1)
                require(len(data) == int(sizes[0]), "truncated public read")
                return data


class RehearsalR2(_R2):
    """Two buckets on a test S3 server and two anonymous HTTPS read-back ports."""

    _account = "rehearsal"
    _buckets = {"targets": "rehearsal-targets", "metadata": "rehearsal-metadata"}

    def __init__(self, s3: int, downloads: int, updates: int, ca: Path):
        require(len({s3, downloads, updates}) == 3, "separate rehearsal origins required")
        for port in (downloads, updates):
            _loopback(port)
        self._origins = {"targets": ("127.0.0.1", downloads), "metadata": ("127.0.0.1", updates)}
        self._endpoint = _loopback(s3)
        self._ca = str(ca)
        self._tls = ssl.create_default_context(cafile=self._ca)
        self._sdk = _sdk()

    def _client(self, scope):
        grant = TemporarySession(scope, scope.bucket, token_hex(), token_hex(), int(time()) + 300)
        return _client(self._sdk, self._endpoint, self._ca, scope, grant)


def _checked_pin(key, pin):
    require(type(key) is str, "invalid object key")
    group, name = split_key(key)
    maximum = LIMIT[name.split(".")[-2]] if group == "metadata" else limit(key)
    if group == "targets" and name.endswith(JSON_SUFFIX):
        maximum = LIMIT["targets"]
    require(isinstance(pin, dict) and pin.keys() == {"sha256", "bytes"}
            and type(pin["bytes"]) is int and 0 < pin["bytes"] <= maximum
            and type(pin["sha256"]) is str and SHA256.fullmatch(pin["sha256"])
            and (group != "targets" or name.startswith(pin["sha256"] + ".")),
            "invalid reviewed object pin")
    return pin["bytes"], pin["sha256"]


class ProductionR2(_R2):
    """Use only with reviewed inventory, its actual predecessor and a protected issuer."""

    _buckets = {"targets": "relavium-downloads", "metadata": "relavium-updates"}
    _origins = {"targets": ("downloads.relavium.ai", 443), "metadata": ("updates.relavium.ai", 443)}

    def __init__(self, account_id: str, objects: Mapping[str, ObjectPin],
                 issue: Callable[[SessionScope], TemporarySession], *, before: ObjectPin | None = None):
        require(type(account_id) is str and re.fullmatch("[0-9a-f]{32}", account_id)
                and callable(issue) and TIMESTAMP in objects, "invalid publisher configuration")
        self._account = account_id
        self._issue = issue
        self._pins = {key: _checked_pin(key, pin) for key, pin in objects.items()}
        self._before = None if before is None else _checked_pin(TIMESTAMP, before)
        require(self._before != self._pins[TIMESTAMP], "expected a new timestamp")
        self._baseline = None
        self._tls = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        self._tls.load_default_certs()
        self._sdk = _sdk()

    def _client(self, scope):
        # Fail before issuing credentials if SDK or TLS tracing could record them.
        require(not os.environ.get("SSLKEYLOGFILE") and not http.client.HTTPConnection.debuglevel
                and not http.client.HTTPSConnection.debuglevel
                and not logging.getLogger().isEnabledFor(logging.DEBUG)
                and not any(logger.isEnabledFor(logging.DEBUG) for name, logger in
                            logging.Logger.manager.loggerDict.copy().items()
                            if isinstance(logger, logging.Logger) and
                            name.split(".", 1)[0] in {"boto3", "botocore", "urllib3"}),
                "unsafe transport logging")
        try:
            grant = self._issue(scope)
        except Exception:
            raise Uncertain("R2 issuer unavailable") from None
        now = time()
        require(type(grant) is TemporarySession and grant.scope == scope
                and type(grant.expires_at) is int and now < grant.expires_at <= now + 900
                and all(type(value) is str and re.fullmatch("[!-~]{1,16384}", value)
                        for value in (grant.access_key_id, grant.secret_access_key,
                                      grant.session_token)), "invalid temporary session")
        endpoint = f"https://{self._account}.r2.cloudflarestorage.com"
        return _client(self._sdk, endpoint, True, scope, grant)

    def _maximum(self, key):
        size = self._pins[key][0]
        return max(size, self._before[0]) if key == TIMESTAMP and self._before else size

    def _check(self, key, data):
        actual = (len(data), digest(data))
        if key == TIMESTAMP and actual == self._before:
            return True
        require(actual == self._pins[key], "R2 bytes differ from approved inventory")
        return False

    def read(self, key):
        require(key in self._pins, "object outside approval")
        if key == TIMESTAMP:
            self._baseline = None
        stored = super().read(key)
        if stored is not None and self._check(key, stored.data):
            self._baseline = stored.etag
        return stored

    def _verify_upload(self, key, data):
        require(key in self._pins and type(data) is bytes
                and self._pins[key] == (len(data), digest(data)), "upload outside approval")

    def _condition(self, key, previous):
        if key == TIMESTAMP:
            require((self._before is None and previous is None)
                    or (self._before is not None and self._baseline is not None
                        and previous == self._baseline), "unverified timestamp generation")
            self._baseline = None
        return super()._condition(key, previous)

    def _cache(self, response, group):
        super()._cache(response, group)
        status = response.getheader("CF-Cache-Status", "").upper()
        age = response.getheader("Age", "0")
        require(_policy(response.getheader("Cache-Control", "")) == _policy(_CACHE[group])
                and re.fullmatch(r"\d{1,8}", age, re.ASCII) and int(age) < 31536000
                and (status in {"", "BYPASS", "DYNAMIC"} or
                     group == "targets" and status in {"HIT", "MISS", "EXPIRED", "REVALIDATED"}),
                "unexpected public cache policy")

    def public(self, key, *, cold):
        require(key in self._pins, "object outside approval")
        data = super().public(key, cold=cold)
        if self._check(key, data):
            require(self._baseline is not None, "public timestamp is stale")
        return data
