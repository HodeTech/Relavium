"""Seal one ordinary-file CLI tree. No publishing authority or signing keys."""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import stat
import tarfile
import tempfile
import zipfile

from build import adapter_name, inspect_file
from host_build import REPO, check_host
from host_tools import check_toolchain
from local_files import ordinary, private_directory, read_file, sync_directory, writer


MAX_BYTES = 512 * 1024 * 1024
MAX_FILES = 25000
MAX_FILE = 192 * 1024 * 1024
MAX_ARCHIVE = 128 * 1024 * 1024
RESERVED = re.compile(r"(?:con|conin\$|conout\$|prn|aux|nul|com\d|lpt\d)(?:\..*)?", re.I | re.ASCII)
BUILD_RECORD = "build.json"
RUST_SBOM = "rust-sbom.json"
ENTRY = "node_modules/relavium/dist/index.js"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encode(data):
    return (json.dumps(data, separators=(",", ":"), sort_keys=True) + "\n").encode()


def check_path(name):
    if len(name) > 768 or not name.isascii():
        raise ValueError("unsupported package path")
    for part in name.split("/"):
        if (not part or len(part) > 240 or part.endswith((".", " "))
                or RESERVED.fullmatch(part.split(".")[0].rstrip())
                or re.search(r'[\x00-\x1f\x7f\\:*?"<>|]', part)):
            raise ValueError("unsafe package path")


def _entry_info(root, path, names):
    name = path.relative_to(root).as_posix()
    check_path(name)
    if name.lower() in names or name.lower() == "files.json":
        raise ValueError("ambiguous file")
    names.add(name.lower())
    info = path.lstat()
    if getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError("reparse point")
    if stat.S_ISDIR(info.st_mode):
        return name, None
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise ValueError("expected ordinary unlinked file")
    return name, info


def inventory(root, *, signed_output=False):
    ordinary(root, directory=True)
    record = root / BUILD_RECORD
    raw = read_file(record, 1 << 20) if os.path.lexists(record) else None
    target = json.loads(raw)["target"] if raw else ""
    files, names, size = {}, set(), 0
    for path in sorted(root.rglob("*")):
        name, info = _entry_info(root, path, names)
        if info is None:
            continue
        size += info.st_size
        if len(files) >= MAX_FILES - 1 or size > MAX_BYTES or info.st_size > MAX_FILE:
            raise ValueError("package too large")
        data = read_file(path, MAX_FILE, empty=True)
        if len(data) != info.st_size:
            raise ValueError("changed during inspection")
        inspect_file(name, data, root.parent, target, with_host=True, signed_output=signed_output)
        if name in {"launcher", "maintain", "launcher.exe", "maintain.exe"}:
            check_host(data)
        files[name] = sha(data)
    if raw is not None and files.get(BUILD_RECORD) != sha(raw):
        raise ValueError("changed build receipt")
    return files, size


def contents(root, files, manifest):
    yield "files.json", manifest, 0o644
    for name, digest in files.items():
        data = read_file(root / name, MAX_FILE, empty=True)
        if sha(data) != digest:
            raise ValueError("changed after inspection")
        executable = name in {ENTRY, "runtime/Relavium", "maintain", "launcher"}
        yield name, data, 0o755 if executable else 0o644


def write_archive(stream, entries, windows):
    if windows:
        with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, data, mode in entries:
                info = zipfile.ZipInfo("relavium/" + name)
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | mode) << 16
                archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
    else:
        with (gzip.GzipFile(filename="", mode="wb", fileobj=stream, mtime=0, compresslevel=6) as gz,
              tarfile.open(fileobj=gz, mode="w|", format=tarfile.PAX_FORMAT) as archive):
            for name, data, mode in entries:
                info = tarfile.TarInfo("relavium/" + name)
                info.size, info.mode = len(data), mode
                archive.addfile(info, io.BytesIO(data))


def data_contract(files):
    prefix = "node_modules/relavium/drizzle/"
    migrations = sorted((key[len(prefix):], value) for key, value in files.items() if key.startswith(prefix))
    if not any(name == "meta/_journal.json" for name, _ in migrations) or not any(
            name.endswith(".sql") for name, _ in migrations):
        raise ValueError("missing migration set")
    return sha(b"".join(name.encode() + b"\0" + value.encode() for name, value in migrations))


def cli_paths(payload, output):
    """Place generated artifacts next to the input in one private build directory."""
    if (".." in output.parts or not output.name or payload.is_symlink() or output.parent.is_symlink()
            or (os.name == "nt" and (payload.is_junction() or output.parent.is_junction()))):
        raise ValueError("Expected an ordinary payload and a new sibling directory")
    tree = payload.resolve(strict=True)
    parent = tree.parent
    if (not tree.is_dir() or tree.is_relative_to(REPO) or parent == parent.parent
            or output.parent.resolve(strict=True) != parent or os.path.lexists(output)):
        raise ValueError("Choose a new directory beside the payload outside the checkout")
    info = parent.stat()
    if os.name != "nt" and (info.st_uid != os.geteuid() or info.st_mode & 0o077):
        raise ValueError("Expected a private build directory")
    return tree, parent / output.name


def seal(root, output):
    return _seal(root, output, signed_output=False)


def _verified_build(root, files):
    raw = read_file(root / BUILD_RECORD, 1 << 20)
    if sha(raw) != files[BUILD_RECORD]:
        raise ValueError("changed build receipt")
    build = json.loads(raw)
    version, target = build["version"], build["target"]
    if (not re.fullmatch(r"0(?:\.(?:0|[1-9]\d{0,8})){2}", version, re.ASCII)
            or not re.fullmatch(r"(?:aarch64|x86_64)-(?:apple-darwin|pc-windows-msvc|unknown-linux-(?:gnu|musl))", target)):
        raise ValueError("unsupported package")
    check_toolchain(build)
    if files.get(adapter_name(target)) != build["adapterSha256"]:
        raise ValueError("changed npm adapter")
    data = data_contract(files)
    windows = target.endswith("-windows-msvc")
    ext = ".exe" if windows else ""
    required = {ENTRY, "sbom.json", BUILD_RECORD, RUST_SBOM, "rust-notices.txt",
                "node_modules/relavium/LICENSE", "runtime/LICENSE", "runtime/Relavium" + ext,
                "node_modules/relavium/package.json", "launcher" + ext, "maintain" + ext}
    if not required <= files.keys():
        raise ValueError("incomplete payload")
    if (build.get("hostProfile") not in {"local-fixtures", "distribution"}
            or files["sbom.json"] != build.get("sbomSha256")
            or files[RUST_SBOM] != build.get("rustSbomSha256")):
        raise ValueError("unbound package inventory")
    rust = read_file(root / RUST_SBOM, MAX_FILE)
    if sha(rust) != files[RUST_SBOM]:
        raise ValueError("changed Rust inventory")
    props = json.loads(rust)["metadata"]["properties"]
    bindings = {row["name"]: row["value"] for row in props}
    if bindings != {"relavium:notices-sha256": files["rust-notices.txt"], "relavium:target": target,
                    "relavium:cargo-lock-sha256": build["hostLockSha256"]}:
        raise ValueError("unbound Rust notices")
    return build, data


def _seal(root, output, *, signed_output):
    files, size = inventory(root, signed_output=signed_output)
    build, data = _verified_build(root, files)
    version, target = build["version"], build["target"]
    windows = target.endswith("-windows-msvc")
    manifest = encode({"protocol": 1, "version": version, "target": target, "files": files})
    if len(manifest) > 8 * 1024 * 1024 or size + len(manifest) > MAX_BYTES:
        raise ValueError("manifest exceeds package bounds")
    name = f"relavium-{version}-{target}" + (".zip" if windows else ".tar.gz")
    if os.path.lexists(output):
        private_directory(output)
    path = output / name
    # Publish complete files without replacing a previous seal. A failed
    # encoding or size check leaves neither a receipt nor a partial archive.
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        package = Path(temp) / name
        record = Path(temp) / (name + ".json")
        with writer(package) as stream:
            write_archive(stream, contents(root, files, manifest), windows)
            if stream.tell() > MAX_ARCHIVE:
                raise ValueError("archive exceeds size limit")
            length = stream.tell()
            stream.seek(0)
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        receipt = {"archive": name, "sha256": digest, "bytes": length,
                   "files": len(files) + 1, "expanded": size + len(manifest),
                   "manifest": sha(manifest), "data": data, "build": build}
        with writer(record) as stream:
            stream.write(encode(receipt))
        output.mkdir(mode=0o700, exist_ok=True)
        private_directory(output)
        os.link(package, path)
        try:
            os.link(record, output / record.name)
        except BaseException:
            if path.samefile(package):
                path.unlink()
            raise
    sync_directory(output)
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--payload", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(seal(*cli_paths(args.payload, args.output))))
