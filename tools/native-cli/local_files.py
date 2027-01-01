"""Bounded reads and owner-only writes shared by the native release tools."""
from contextlib import contextmanager
import os
from pathlib import Path
import stat
import time


def _check(info, directory, private):
    if (getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or not (stat.S_ISDIR(info.st_mode) if directory else
                    stat.S_ISREG(info.st_mode) and info.st_nlink == 1)):
        raise ValueError("expected ordinary directory or independent file")
    if private and os.name == "posix" and (
            info.st_uid != os.geteuid() or info.st_mode & 0o077):
        raise ValueError("expected private owner-only storage")


def ordinary(path, *, directory=False, private=False):
    info = path.lstat()
    _check(info, directory, private)
    return info.st_size


def private_directory(path):
    ordinary(path, directory=True, private=True)


def sync_directory(path):
    if os.name == "posix":
        fd = os.open(path, os.O_DIRECTORY | os.O_RDONLY | os.O_NOFOLLOW)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def _close_parent(fd, created):
    if fd is None:
        return
    try:
        # The leaf has closed. Sync its original directory even if writing
        # failed or the directory was renamed while the file was open.
        if created:
            os.fsync(fd)
    finally:
        os.close(fd)


@contextmanager
def _open_file(path, mode, private):
    # Keep a POSIX directory handle across the leaf open. A replacement
    # of the directory cannot redirect this read or creation to a symlink.
    parent = path.parent.lstat()
    _check(parent, True, private)
    fd = None
    if os.name == "posix":
        fd = os.open(path.parent, os.O_DIRECTORY | os.O_RDONLY | os.O_NOFOLLOW)

    def opener(name, flags):
        if fd is None:
            return os.open(name, flags, 0o600)
        return os.open(path.name, flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=fd)

    def same(info):
        _check(info, True, private)
        if not os.path.samestat(parent, info):
            raise ValueError("directory changed")

    created = False
    try:
        if fd is not None:
            same(os.fstat(fd))
        with open(path, mode, opener=opener) as stream:
            created = "x" in mode
            yield stream
        same(path.parent.lstat())
    finally:
        _close_parent(fd, created)


@contextmanager
def reader(path, limit, *, private=False, empty=False):
    before = path.lstat()
    _check(before, False, private)
    if not (0 if empty else 1) <= before.st_size <= limit:
        raise ValueError("file outside size bound")

    def unchanged(info):
        _check(info, False, private)
        if (not os.path.samestat(info, before) or info.st_size != before.st_size
                or info.st_mtime_ns != before.st_mtime_ns):
            raise ValueError("changed file")

    with _open_file(path, "rb", private) as stream:
        unchanged(os.fstat(stream.fileno()))
        yield stream, before.st_size
        unchanged(os.fstat(stream.fileno()))
        unchanged(path.lstat())


def read_file(path, limit, *, private=False, empty=False):
    with reader(path, limit, private=private, empty=empty) as (stream, size):
        data = stream.read(size + 1)
        if len(data) != size:
            raise ValueError("changed file")
        return data


@contextmanager
def writer(path):
    with _open_file(path, "xb+", True) as stream:
        if os.name == "posix":
            os.fchmod(stream.fileno(), 0o600)
        try:
            yield stream
        finally:
            stream.flush()
            os.fsync(stream.fileno())


def write_file(path, data):
    with writer(path) as stream:
        stream.write(data)


def _publish_entry(entry, output):
    # On Windows a recently executed runtime can briefly keep its parent
    # directory busy. Retry only that rename, never the claim or receipt.
    destination = output / entry.name
    if entry.name != "runtime":
        entry.rename(destination)
        return
    move_runtime_tree(entry, destination)


def move_runtime_tree(entry, destination):
    """Only retry a busy runtime directory, never a release action."""
    source = entry.lstat()
    claimed = destination.parent.lstat()
    _check(source, True, False)
    _check(claimed, True, False)
    for delay in (0.05, 0.1, 0.2, 0.4, 0.8, 1.6):
        try:
            entry.rename(destination)
            return
        except OSError as error:
            if getattr(error, "winerror", None) not in (5, 32, 33):
                raise
        time.sleep(delay)
        if not (os.path.samestat(source, entry.lstat())
                and os.path.samestat(claimed, destination.parent.lstat())):
            raise OSError("staging or output changed")
    entry.rename(destination)


def publish_tree(stage: Path, output: Path):
    """Claim a fresh directory exclusively. Never replace even an empty directory."""
    output.mkdir(mode=0o700)
    try:
        # Publish the receipt last. A failed move leaves an uncommitted tree.
        for entry in sorted(stage.iterdir(), key=lambda item: item.name == "build.json"):
            _publish_entry(entry, output)
        sync_directory(output)
        sync_directory(output.parent)
    except OSError as error:
        # Never remove a claimed directory that another process may now reference.
        code = getattr(error, "winerror", None)
        detail = f" (Windows error {code})" if code is not None else ""
        raise OSError(f"Build output incomplete or unconfirmed{detail}. "
                      "Retry with a fresh --output path.") from None
