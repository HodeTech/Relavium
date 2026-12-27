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
import zipfile

from host_build import REPO, check_host


MAX_BYTES = 512 * 1024 * 1024
MAX_FILES = 25000
MAX_FILE = 192 * 1024 * 1024
MAX_ARCHIVE = 128 * 1024 * 1024
RESERVED = re.compile(r"(?:con|conin\$|conout\$|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?", re.I)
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


def inventory(root):
    if root.is_symlink() or not root.is_dir():
        raise ValueError("expected an ordinary directory")
    files, names, size = {}, set(), 0
    for path in sorted(root.rglob("*")):
        name = path.relative_to(root).as_posix()
        check_path(name)
        if name.lower() in names or name.lower() == "files.json":
            raise ValueError("ambiguous file")
        names.add(name.lower())
        info = path.lstat()
        if getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("reparse point")
        if stat.S_ISDIR(info.st_mode):
            continue
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError("expected ordinary unlinked file")
        size += info.st_size
        if len(files) >= MAX_FILES - 1 or size > MAX_BYTES or info.st_size > MAX_FILE:
            raise ValueError("package too large")
        if name.lower().endswith((".map", ".pdb", ".dylib", ".so", ".pem", ".key")):
            raise ValueError("forbidden package content")
        data = path.read_bytes()
        if name in {"launcher", "maintain", "launcher.exe", "maintain.exe"}:
            check_host(data)
        files[name] = sha(data)
    return files, size


def contents(root, files, manifest):
    yield "files.json", manifest, 0o644
    for name, digest in files.items():
        data = (root / name).read_bytes()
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
        with gzip.GzipFile(filename="", mode="wb", fileobj=stream, mtime=0, compresslevel=6) as gz:
            with tarfile.open(fileobj=gz, mode="w|", format=tarfile.PAX_FORMAT) as archive:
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
    files, size = inventory(root)
    build = json.loads((root / "build.json").read_text(encoding="utf8"))
    version, target = build["version"], build["target"]
    if (not re.fullmatch(r"0(?:\.(?:0|[1-9]\d{0,8})){2}", version, re.ASCII)
            or not re.fullmatch(r"(?:aarch64|x86_64)-(?:apple-darwin|pc-windows-msvc|unknown-linux-(?:gnu|musl))", target)):
        raise ValueError("unsupported package")
    data = data_contract(files)
    windows = target.endswith("-windows-msvc")
    ext = ".exe" if windows else ""
    required = {ENTRY, "sbom.json", "build.json", "rust-sbom.json", "rust-notices.txt",
                "node_modules/relavium/LICENSE", "runtime/LICENSE", "runtime/Relavium" + ext,
                "node_modules/relavium/package.json", "launcher" + ext, "maintain" + ext}
    if not required <= files.keys():
        raise ValueError("incomplete payload")
    if (build.get("hostProfile") not in {"local-fixtures", "distribution"}
            or files["sbom.json"] != build.get("sbomSha256")
            or files["rust-sbom.json"] != build.get("rustSbomSha256")):
        raise ValueError("unbound package inventory")
    props = json.loads((root / "rust-sbom.json").read_bytes())["metadata"]["properties"]
    bindings = {row["name"]: row["value"] for row in props}
    if bindings != {"relavium:notices-sha256": files["rust-notices.txt"], "relavium:target": target,
                    "relavium:cargo-lock-sha256": build["hostLockSha256"]}:
        raise ValueError("unbound Rust notices")
    manifest = encode({"protocol": 1, "version": version, "target": target, "files": files})
    if len(manifest) > 8 * 1024 * 1024 or size + len(manifest) > MAX_BYTES:
        raise ValueError("manifest exceeds package bounds")
    name = f"relavium-{version}-{target}" + (".zip" if windows else ".tar.gz")
    output.mkdir(mode=0o700, exist_ok=True)
    if output.is_symlink() or (os.name == "nt" and output.is_junction()):
        raise ValueError("Expected an ordinary output directory")
    path = output / name
    with path.open("xb") as stream:
        path.chmod(0o600)
        write_archive(stream, contents(root, files, manifest), windows)
    if path.stat().st_size > MAX_ARCHIVE:
        raise ValueError("archive exceeds size limit")
    receipt = {"archive": name, "sha256": sha(path.read_bytes()), "bytes": path.stat().st_size,
               "files": len(files) + 1, "expanded": size + len(manifest),
               "manifest": sha(manifest), "data": data, "build": build}
    with (output / (name + ".json")).open("xb") as record:
        Path(record.name).chmod(0o600)
        record.write(encode(receipt))
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--payload", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(seal(*cli_paths(args.payload, args.output))))
