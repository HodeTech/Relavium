"""R2's conditional S3 operations. Only a disposable loopback configuration exists."""
import http.client
import re
import ssl
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from secrets import token_hex
from typing import Protocol

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from build import PINS, digest, require
from bundle import MAX_ARCHIVE
from repository import TARGET, VERSION

TIMESTAMP = "metadata/timestamp.json"
METADATA_LIMIT = 8 * 1024 * 1024
DOWNLOAD = re.compile(
    rf"[0-9a-f]{{64}}\.(?:(channel)-|(relavium-installer-1)-|relavium-{VERSION.pattern}-)"
    rf"({TARGET.pattern})(\.json|\.tar\.gz|\.zip|\.exe)?")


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
            r"[1-9][0-9]{0,15}\.(root|snapshot|targets)\.json", name),
            "unrecognized metadata path")
    else:
        match = DOWNLOAD.fullmatch(name)
        require(group == "targets" and match, "unrecognized download path")
        channel, helper, target, extension = match.groups()
        windows = target.endswith("windows-msvc")
        suffix = ".zip" if windows else ".tar.gz"
        if channel:
            suffix = ".json"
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


def _client(port, ca, bucket):
    # Never read ambient credentials or discover a configured production endpoint.
    endpoint = _loopback(port)
    client = boto3.Session().client(
        "s3", endpoint_url=endpoint, region_name="auto", verify=str(ca),
        aws_access_key_id="rehearsal-" + bucket, aws_secret_access_key=token_hex(),
        aws_session_token=token_hex(),
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                      connect_timeout=5, read_timeout=60, retries={"total_max_attempts": 1},
                      ignore_configured_endpoint_urls=True, proxies={},
                      request_checksum_calculation="when_required",
                      response_checksum_validation="when_required"))

    def restrict(request, **_):
        prefix = endpoint + "/" + bucket + "/"
        require(request.url.startswith(prefix) and request.method in {"GET", "PUT"},
                "unexpected S3 request")
        group, _ = split_key(request.url[len(prefix):])
        require(bucket == "rehearsal-" + group, "incorrect R2 bucket")

    client.meta.events.register("before-send.s3", restrict)
    return client


class RehearsalR2:
    """Two buckets on a test S3 server and two anonymous HTTPS read-back ports."""

    def __init__(self, s3: int, downloads: int, updates: int, ca: Path):
        require(len({s3, downloads, updates}) == 3, "separate rehearsal origins required")
        self._ports = {"targets": downloads, "metadata": updates}
        for port in self._ports.values():
            _loopback(port)
        self._tls = ssl.create_default_context(cafile=str(ca))
        self._clients = {group: _client(s3, ca, "rehearsal-" + group)
                         for group in self._ports}

    def read(self, key):
        group, _ = split_key(key)
        try:
            obj = self._clients[group].get_object(Bucket="rehearsal-" + group, Key=key)
            with closing(obj["Body"]) as body:
                require(obj["ResponseMetadata"]["HTTPStatusCode"] == 200
                        and not obj.get("ContentEncoding")
                        and 0 < obj["ContentLength"] <= limit(key), "bad R2 object")
                data = body.read(obj["ContentLength"] + 1)
                require(len(data) == obj["ContentLength"], "truncated R2 object")
                return Stored(data, etag(obj["ETag"]))
        except ClientError as error:
            if (error.response["ResponseMetadata"]["HTTPStatusCode"] == 404
                    and error.response["Error"]["Code"] == "NoSuchKey"):
                return None
            raise Uncertain("R2 read refused") from None
        except (OSError, BotoCoreError):
            raise Uncertain("R2 read failed") from None

    def put(self, key, data, previous):
        group, name = split_key(key)
        require(0 < len(data) <= limit(key), "invalid upload size")
        if group == "targets":
            require(name.startswith(digest(data) + "."), "download name mismatch")
        condition = {"IfNoneMatch": "*"}
        if previous is not None:
            require(key == TIMESTAMP, "immutable key")
            condition = {"IfMatch": etag(previous)}
        cache = ("no-store, no-transform" if group == "metadata" else
                 "public, max-age=31536000, immutable, no-transform")
        try:
            result = self._clients[group].put_object(
                Bucket="rehearsal-" + group, Key=key, Body=data, ContentLength=len(data),
                CacheControl=cache, ContentType=("application/json" if name.endswith(".json")
                                                else "application/octet-stream"), **condition)
            if result["ResponseMetadata"]["HTTPStatusCode"] != 200:
                raise Uncertain("unconfirmed R2 write")
        except ClientError as error:
            if error.response["ResponseMetadata"]["HTTPStatusCode"] == 412:
                raise Conflict("R2 precondition failed") from None
            raise Uncertain("unconfirmed R2 write") from None
        except (OSError, BotoCoreError):
            raise Uncertain("unconfirmed R2 write") from None

    def public(self, key, *, cold):
        group, _ = split_key(key)
        # A direct HTTPS request: no proxy, authentication, cookies or redirects.
        headers = {"Cache-Control": "no-cache"} if cold else {}
        with closing(http.client.HTTPSConnection(
                "127.0.0.1", self._ports[group], context=self._tls, timeout=60)) as conn:
            conn.request("GET", "/" + key, headers=headers)
            with conn.getresponse() as response:
                sizes = response.headers.get_all("Content-Length", [])
                require(response.status == 200 and not response.getheader("Content-Encoding")
                        and not response.getheader("Transfer-Encoding") and len(sizes) == 1
                        and re.fullmatch("[0-9]{1,10}", sizes[0])
                        and 0 < int(sizes[0]) <= limit(key), "invalid public read")
                if group == "metadata":
                    policy = response.getheader("Cache-Control", "").lower().split(",")
                    require("no-store" in {p.strip() for p in policy}
                            and response.getheader("Age", "0") == "0", "cached metadata")
                data = response.read(int(sizes[0]) + 1)
                require(len(data) == int(sizes[0]), "truncated public read")
                return data
