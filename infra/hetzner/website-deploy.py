"""Package a tracked static site and receive reviewed releases over SSH."""

import hashlib
from html.parser import HTMLParser
import http.client
import io
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.parse import urlsplit


ROOT = Path("/srv/relavium-website")
MAX_ARCHIVE = 8 * 1024 * 1024
MAX_FILES = 128
RELEASE = re.compile(r"[0-9a-f]{64}")
ROOT_FILES = {"index.html", "404.html", "styles.css", "script.js", "workflow.js", "hello.relavium.yaml",
              "docs/index.html", "docs.css", "docs.js", "install.sh", "install.ps1", "install.cmd"}
PREVIEW_INSTALLERS = {"install-v1.sh", "install-v1.ps1", "install-v1.cmd"}
ASSET = re.compile(r"assets/[a-z0-9][a-z0-9-]*[.](avif|gif|ico|jpe?g|png|svg|txt|webp|woff2)")
CANONICAL = "https://relavium.ai/"
PREVIEW_SECONDS = 60


class Page(HTMLParser):
    """Check the site's static markup. No DOM, script or external URL execution."""

    def __init__(self):
        super().__init__()
        self.canonical = []
        self.references = set()

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "link" and "canonical" in (attrs.get("rel") or "").lower().split():
            self.canonical.append(attrs.get("href"))
        for key in ("src", "href"):
            value = attrs.get(key)
            if value and not value.startswith("#"):
                self.add_reference(value)
        for candidate in (attrs.get("srcset") or "").split(","):
            if candidate.strip():
                self.add_reference(candidate.split()[0])

    def add_reference(self, value):
        if value.lower().startswith("https://"):
            url = urlsplit(value)
            if url.hostname != "relavium.ai" or url.port not in (None, 443):
                return
            value = url.path or "/"
        self.references.add(value)


def verify_references(pages, seen):
    references = set()
    for name in ("index.html", "404.html", "docs/index.html"):
        page = Page()
        page.feed(pages[name])
        page.close()
        if name == "index.html" and page.canonical != [CANONICAL]:
            raise ValueError("Expected the relavium.ai canonical URL")
        if name == "docs/index.html" and page.canonical != [CANONICAL + "docs"]:
            raise ValueError("Expected the relavium.ai/docs canonical URL")
        if name in ("404.html", "docs/index.html") and any(not url.startswith("/") for url in page.references):
            raise ValueError("A nested page reference must start at the site root")
        references.update(page.references)
    # Static CSS uses file URLs and an embedded SVG checkmark.
    for url in re.findall(r"""url\(\s*["']?([^"')\s]+)""", pages["styles.css"] + pages["docs.css"], re.I):
        if not url.startswith("data:image/"):
            references.add(url)
    for url in references:
        path = re.split(r"[?#]", url, maxsplit=1)[0]
        if path in ("/docs", "/docs/"):
            path = "/docs/index.html"
        if path != "/" and path.removeprefix("/") not in seen:
            raise ValueError("Missing local website reference")


def is_public_file(name, *, rehearsal=False):
    return name in ROOT_FILES or (rehearsal and name in PREVIEW_INSTALLERS) or ASSET.fullmatch(name) is not None


def stage_entry(target, content):
    target.parent.mkdir(mode=0o755, exist_ok=True)
    target.parent.chmod(0o755)
    target.write_bytes(content)
    target.chmod(0o644)


def read_entry(archive, entry, seen, limit, *, rehearsal):
    if (
        not is_public_file(entry.name, rehearsal=rehearsal)
        or entry.name in seen
        or len(seen) >= MAX_FILES
        or entry.type not in (tarfile.REGTYPE, tarfile.AREGTYPE)
        or entry.issparse()
        or not 0 < entry.size <= limit
    ):
        raise ValueError("Unexpected, duplicate or oversized website entry")
    with archive.extractfile(entry) as source:
        content = source.read()
    if len(content) != entry.size:
        raise ValueError("Truncated website entry")
    return content


def inspect_archive(data, stage=None, *, rehearsal=False):
    if not data or len(data) > MAX_ARCHIVE:
        raise ValueError("Invalid website archive size")
    seen = set()
    pages = {}
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:") as archive:
        for entry in archive:
            name = entry.name
            content = read_entry(archive, entry, seen, len(data), rehearsal=rehearsal)
            seen.add(name)
            if name in ("index.html", "404.html", "docs/index.html", "styles.css", "docs.css"):
                pages[name] = content.decode("utf-8")
            if stage is not None:
                stage_entry(stage / name, content)
    if not ROOT_FILES <= seen or not any(ASSET.fullmatch(name) for name in seen):
        raise ValueError("Missing website files or assets")
    if rehearsal and not PREVIEW_INSTALLERS <= seen:
        raise ValueError("Missing rehearsal installer")
    verify_references(pages, seen)
    return seen


def release_bytes(directory, names, *, rehearsal=False):
    # Git paths here are allowlisted ASCII. Preserve the original sorted
    # USTAR format so that the release name also verifies older rollbacks.
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        for name in sorted(names):
            path = directory / name
            if not is_public_file(name, rehearsal=rehearsal) or path.is_symlink() or not path.is_file():
                raise ValueError("Unexpected website file")
            size = path.stat().st_size
            if not 0 < size <= MAX_ARCHIVE - archive.offset:
                raise ValueError("Website bundle limits exceeded")
            entry = tarfile.TarInfo(name)
            entry.size = size
            entry.mode = 0o644
            with path.open("rb") as source:
                archive.addfile(entry, source)
    return buffer.getvalue()


def bundle():
    if sys.stdout.isatty():
        raise ValueError("Redirect the website archive to a file or pipe")
    project = Path(__file__).resolve().parents[2]
    if not (project / "site/index.html").is_file():
        raise ValueError("Bundle the website from the Relavium source checkout")
    tracked = subprocess.check_output(["git", "ls-files", "-z", "--", "site"], cwd=project, timeout=30).split(b"\0")
    names = [Path(os.fsdecode(path)).relative_to("site").as_posix()
             for path in tracked if path and path != b"site/README.md"]
    if len(names) > MAX_FILES:
        raise ValueError("Website bundle limits exceeded")
    data = release_bytes(project / "site", names)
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

    def timed_out(*_):
        raise TimeoutError("Website preview deadline exceeded")

    def verify(url, status, path):
        expected = path.read_bytes()
        connection.request("GET", url)
        response = connection.getresponse()
        if response.status != status or response.read(len(expected) + 1) != expected:
            raise ValueError(f"Caddy preview did not serve {url} with status {status}")

    # This single-purpose receiver runs on the main thread. Bound the entire
    # comparison, including trickled responses, inside the SSH command limit.
    handler = signal.signal(signal.SIGALRM, timed_out)
    signal.alarm(PREVIEW_SECONDS)
    try:
        for path in sorted(directory.rglob("*")):
            if path.is_file():
                relative = path.relative_to(directory).as_posix()
                url = "/" if relative == "index.html" else "/" + relative
                verify(url, 404 if relative == "404.html" else 200, path)
        manual = directory / "docs/index.html"
        if manual.is_file():
            verify("/docs", 200, manual)
            verify("/docs/?lang=tr", 200, manual)
        # Retained releases from before the custom page can still be rolled back.
        missing = directory / "404.html"
        if missing.is_file():
            verify("/missing/preview-check", 404, missing)
    finally:
        signal.alarm(0)
        signal.signal(signal.SIGALRM, handler)
        connection.close()


def activate(root, release, scratch):
    current = root / "current"
    preview = root / "preview"
    target = Path("releases") / release
    if (
        not RELEASE.fullmatch(release)
        or (root / target).is_symlink()
        or not (root / target / "index.html").is_file()
    ):
        raise ValueError("Website release is missing")
    files = set()
    for path in (root / target).rglob("*"):
        relative = path.relative_to(root / target).as_posix()
        if path.is_symlink() or not (
            (relative in ("assets", "docs") and path.is_dir()) or (is_public_file(relative) and path.is_file())
        ):
            raise ValueError("Invalid retained website file")
        if path.is_file():
            files.add(relative)
            if len(files) > MAX_FILES:
                raise ValueError("Too many retained website files")
    if hashlib.sha256(release_bytes(root / target, files)).hexdigest() != release:
        raise ValueError("Retained website does not match the archive")
    previous = current.readlink() if current.is_symlink() else None
    # Only the loopback listener sees this pointer. Even SIGKILL before
    # verification leaves the public listener on the last accepted release.
    point_to(preview, target, scratch)
    try:
        check_preview(root / target)
    finally:
        preview.unlink()
    point_to(current, target, scratch)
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


def prune_incoming(root, now):
    """Called under the upload lock before allocating the current stage."""
    for path in root.iterdir():
        if not re.fullmatch(r"\.incoming-[a-z0-9_]{8}", path.name):
            continue
        if path.is_symlink() or not path.is_dir():
            continue
        metadata = path.stat()
        if (metadata.st_uid == os.geteuid() and metadata.st_mode & 0o777 == 0o700
                and now - metadata.st_mtime > 86400):
            shutil.rmtree(path)


def lock_upload(lock):
    # Only the Linux receiver takes this lock. Portable previews just inspect bytes.
    import fcntl
    fcntl.flock(lock, fcntl.LOCK_EX)


def publish(root, data):
    with (root / ".lock").open("a") as lock:
        lock_upload(lock)
        try:
            prune_incoming(root, time.time())
        except OSError:
            print("Warning: upload cleanup needs attention", file=sys.stderr)
        with tempfile.TemporaryDirectory(dir=root, prefix=".incoming-") as temporary:
            scratch = Path(temporary)
            content = scratch / "site"
            content.mkdir()
            names = inspect_archive(data, content)
            release = hashlib.sha256(data).hexdigest()
            target = Path("releases") / release
            if not (root / target).exists():
                if release_bytes(content, names) != data:
                    raise ValueError("Website archive does not match canonical release format")
                content.rename(root / target)
            previous = activate(root, release, scratch)
            try:
                # An idempotent upload cannot tell which distinct release
                # preceded this one. Preserve the existing rollback set.
                if previous != target:
                    prune(root, target, previous)
            except OSError:
                print("Warning: published successfully, release cleanup needs attention", file=sys.stderr)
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
            lock_upload(lock)
            with tempfile.TemporaryDirectory(dir=ROOT, prefix=".incoming-") as scratch:
                activate(ROOT, release, Path(scratch))
        print(f"Restored website release {release}")
    else:
        raise ValueError("Unsupported website deployment command")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, http.client.HTTPException, tarfile.TarError) as error:
        sys.exit(f"Website deployment failed: {error}")
