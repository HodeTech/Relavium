"""Build only reviewed host sources with remapped dependency and checkout paths."""
import os
import json
import hashlib
from pathlib import Path
import re
import shutil
import subprocess

from cargo_notices import write_notices

REPO = Path(__file__).resolve().parents[2]
HOST = Path(__file__).resolve().parent / "host"


def prefixes():
    home = Path.home()
    return [(home, "home"), (Path(os.getenv("CARGO_HOME", home / ".cargo")), "registry"),
            (Path(os.getenv("RUSTUP_HOME", home / ".rustup")), "toolchains"),
            (REPO, "relavium"), (HOST, "delivery")]


def build_host(payload, *, fixtures=False):
    env = {k: v for k, v in os.environ.items()
           if not re.match(r"^(RUSTC|RUSTFLAGS|RUSTDOCFLAGS|CARGO_(?!HOME$))", k, flags=re.I)}
    flags = [f"--remap-path-prefix={path.resolve()}={alias}" for path, alias in prefixes()]
    env["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join(flags)
    args = ["cargo", "build", "--release", "--locked", "--jobs", "3"]
    if fixtures:
        args.extend(["--features", "local-fixtures"])
    subprocess.run(args, cwd=HOST, env=env, check=True)
    for binary in ["launcher", "maintain"]:
        name = binary + (".exe" if os.name == "nt" else "")
        src = HOST / "target/release" / name
        with (payload / name).open("xb") as target, src.open("rb") as source:
            shutil.copyfileobj(source, target)
        (payload / name).chmod(0o755)
    write_notices(payload, HOST, features="local-fixtures" if fixtures else "")
    path = payload / "build.json"
    info = json.loads(path.read_bytes())
    info["hostProfile"] = "local-fixtures" if fixtures else "distribution"
    info["rustSbomSha256"] = hashlib.sha256((payload / "rust-sbom.json").read_bytes()).hexdigest()
    info["hostLockSha256"] = hashlib.sha256((HOST / "Cargo.lock").read_bytes()).hexdigest()
    path.write_bytes((json.dumps(info, indent=2, sort_keys=True) + "\n").encode())


def check_host(data):
    for prefix, _ in prefixes():
        for part in {str(prefix), str(prefix.resolve()), prefix.as_posix()}:
            if len(part) > 3 and (part.encode() in data or part.encode("utf-16le") in data):
                raise ValueError("private build path in native tool")
