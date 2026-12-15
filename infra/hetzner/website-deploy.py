"""Package a tracked static site and receive reviewed releases over SSH."""

import fcntl
import hashlib
import http.client
import io
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile


ROOT = Path("/srv/relavium-website")
MAX_ARCHIVE = 8 * 1024 * 1024
MAX_FILES = 128
RELEASE = re.compile(r"[0-9a-f]{64}")
ROOT_FILES = {"index.html", "404.html", "styles.css", "script.js", "workflow.js", "hello.relavium.yaml"}
ASSET = re.compile(r"assets/[a-z0-9][a-z0-9-]*\.(?:avif|gif|ico|jpe?g|png|svg|txt|webp|woff2)")
CANONICAL = 'rel="canonical" href="https://relavium.ai/"'


def is_public_file(name):
    return name in ROOT_FILES or ASSET.fullmatch(name) is not None


def inspect_archive(data, stage=None):
    if not data or len(data) > MAX_ARCHIVE:
        raise ValueError("Invalid website archive size")
    seen = set()
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
        for entry in archive:
            name = entry.name
            if (
                not is_public_file(name)
                or name in seen
                or len(seen) >= MAX_FILES
                or entry.type not in (tarfile.REGTYPE, tarfile.AREGTYPE)
                or entry.issparse()
                or not 0 < entry.size <= len(data)
            ):
                raise ValueError("Unexpected, duplicate or oversized website entry")
            seen.add(name)
            with archive.extractfile(entry) as source:
                content = source.read()
            if len(content) != entry.size:
                raise ValueError("Truncated website entry")
            if name == "index.html" and CANONICAL not in content.decode("utf-8"):
                raise ValueError("Expected the relavium.ai canonical URL")
            if stage is not None:
                target = stage / name
                target.parent.mkdir(mode=0o755, exist_ok=True)
                target.parent.chmod(0o755)
                target.write_bytes(content)
                target.chmod(0o644)
    if not ROOT_FILES <= seen or not any(ASSET.fullmatch(name) for name in seen):
        raise ValueError("Missing website files or assets")
    return seen


def bundle():
    if sys.stdout.isatty():
        raise ValueError("Redirect the website archive to a file or pipe")
    tracked = subprocess.check_output(["git", "ls-files", "-z", "--", "site"]).split(b"\0")
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        for raw_path in tracked:
            if not raw_path:
                continue
            path = Path(os.fsdecode(raw_path))
            name = path.relative_to("site").as_posix()
            if name == "README.md":
                continue
            if not is_public_file(name) or path.is_symlink() or not path.is_file():
                raise ValueError("Unexpected tracked website file")
            if len(archive.members) >= MAX_FILES or archive.offset + path.stat().st_size > MAX_ARCHIVE:
                raise ValueError("Website bundle limits exceeded")
            entry = tarfile.TarInfo(name)
            entry.size = path.stat().st_size
            entry.mode = 0o644
            with path.open("rb") as source:
                archive.addfile(entry, source)
    data = buffer.getvalue()
    names = inspect_archive(data)
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()
    print(f"Validated {len(names)} files ({len(data)} bytes)", file=sys.stderr)


def point_to(current, target, scratch):
    pointer = scratch / "pointer"
    pointer.symlink_to(target)
    pointer.replace(current)


def check_preview(directory):
    connection = http.client.HTTPConnection("127.0.0.1", 7080, timeout=4)

    def verify(url, status, path):
        expected = path.read_bytes()
        connection.request("GET", url)
        response = connection.getresponse()
        if response.status != status or response.read(len(expected) + 1) != expected:
            raise ValueError(f"Caddy preview did not serve {url} with status {status}")

    try:
        for path in sorted(directory.rglob("*")):
            if path.is_file():
                relative = path.relative_to(directory).as_posix()
                url = "/" if relative == "index.html" else "/" + relative
                verify(url, 404 if relative == "404.html" else 200, path)
        # Retained releases from before the custom page can still be rolled back.
        missing = directory / "404.html"
        if missing.is_file():
            verify("/missing/preview-check", 404, missing)
    finally:
        connection.close()


def activate(root, release, scratch):
    current = root / "current"
    target = Path("releases") / release
    if not (root / target / "index.html").is_file():
        raise ValueError("Website release is missing")
    previous = current.readlink() if current.is_symlink() else None
    point_to(current, target, scratch)
    try:
        check_preview(root / target)
    except (ValueError, OSError, http.client.HTTPException):
        if previous is None:
            current.unlink()
        else:
            point_to(current, previous, scratch)
        raise
    return previous


def prune(root, current, previous):
    releases = sorted(
        (path for path in (root / "releases").iterdir() if RELEASE.fullmatch(path.name)),
        key=lambda path: path.stat().st_mtime_ns,
        reverse=True,
    )
    protected = {current, previous}
    for path in releases[5:]:
        if path.relative_to(root) not in protected:
            shutil.rmtree(path)


def publish(root, data):
    with (root / ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        with tempfile.TemporaryDirectory(dir=root, prefix=".incoming-") as temporary:
            scratch = Path(temporary)
            content = scratch / "site"
            content.mkdir()
            inspect_archive(data, content)
            release = hashlib.sha256(data).hexdigest()
            target = Path("releases") / release
            if not (root / target).exists():
                content.rename(root / target)
            previous = activate(root, release, scratch)
            prune(root, target, previous)
    print(f"Published website release {release}", flush=True)


def main():
    command = os.environ.get("SSH_ORIGINAL_COMMAND")
    if command == "check" and len(sys.argv) == 1:
        print("Relavium website upload endpoint ready")
    elif command == "publish" and len(sys.argv) == 1:
        publish(ROOT, sys.stdin.buffer.read(MAX_ARCHIVE + 1))
    elif command is None and len(sys.argv) == 2 and sys.argv[1] == "bundle":
        bundle()
    elif command is None and len(sys.argv) == 3 and sys.argv[1] == "rollback":
        release = sys.argv[2]
        if not RELEASE.fullmatch(release):
            raise ValueError("Invalid website release digest")
        with (ROOT / ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            with tempfile.TemporaryDirectory(dir=ROOT) as scratch:
                activate(ROOT, release, Path(scratch))
        print(f"Restored website release {release}")
    else:
        raise ValueError("Unsupported website deployment command")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, http.client.HTTPException, tarfile.TarError) as error:
        sys.exit(f"Website deployment failed: {error}")
