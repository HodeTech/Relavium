"""Build only reviewed host sources with remapped dependency and checkout paths."""
import os
import json
import hashlib
from pathlib import Path
import shutil
import subprocess
import tempfile

from build import contains_private_path, environment, host

from cargo_notices import write_notices

REPO = Path(__file__).resolve().parents[2]
HOST = Path(__file__).resolve().parent / "host"


def prefixes():
    home = Path.home()
    return [(home, "home"), (Path(os.getenv("CARGO_HOME", home / ".cargo")), "registry"),
            (Path(os.getenv("RUSTUP_HOME", home / ".rustup")), "toolchains"),
            (REPO, "relavium"), (HOST, "delivery")]


def host_environment():
    env = environment()
    for var in ["RUSTUP_HOME", "CARGO_HOME", "SDKROOT", "DEVELOPER_DIR",
                "MACOSX_DEPLOYMENT_TARGET", "VCToolsInstallDir", "INCLUDE", "LIB"]:
        if var in os.environ:
            env[var] = os.environ[var]
    return env


def build_host(payload, *, fixtures=False, test_root=None):
    env = host_environment()
    release_root = HOST / "production/1.root.json"
    if not fixtures and release_root.exists():
        if release_root.is_symlink() or not release_root.is_file():
            raise ValueError("invalid release root")
        approved = subprocess.check_output(["git", "show", "HEAD:tools/native-cli/host/production/1.root.json"],
                                           cwd=HOST, env=env, timeout=10)
        if not approved or release_root.read_bytes() != approved:
            raise ValueError("release trust must match the checked out revision")
    else:
        approved = None
    if test_root is not None:
        if not fixtures:
            raise ValueError("test trust cannot enter a distribution build")
        env["RELAVIUM_TEST_ROOT"] = str(test_root.resolve())
        root_hash = hashlib.sha256(test_root.read_bytes()).hexdigest()
    target = host()
    if json.loads((payload / "build.json").read_bytes())["target"] != target:
        raise ValueError("mismatched build host")
    config_dirs = [Path(env.get("CARGO_HOME", Path.home() / ".cargo")),
                   *(directory / ".cargo" for directory in (HOST, *HOST.parents))]
    if any(os.path.lexists(folder / f) for folder in config_dirs for f in ("config", "config.toml")):
        raise ValueError("unexpected Cargo configuration")
    flags = [f"--remap-path-prefix={path.resolve()}={alias}" for path, alias in prefixes()]
    env["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join(flags)
    args = ["cargo", "build", "--release", "--locked", "--jobs", "3"]
    if fixtures:
        args.extend(["--features", "local-fixtures"])
    # Cargo releases its output lock before the two executables are copied.
    # A private target directory prevents cross-profile or concurrent reuse.
    with tempfile.TemporaryDirectory(prefix="delivery-") as build:
        env["CARGO_ENCODED_RUSTFLAGS"] += "\x1f--remap-path-prefix=" + str(Path(build).resolve()) + "=output"
        subprocess.run([*args, "--offline", "--target", target, "--target-dir", build], cwd=HOST, env=env, check=True)
        for binary in ["launcher", "maintain"]:
            name = binary + (".exe" if os.name == "nt" else "")
            src = Path(build) / target / "release" / name
            if contains_private_path(src.read_bytes(), [Path(build)]):
                raise ValueError("private host output directory")
            with (payload / name).open("xb") as destination, src.open("rb") as source:
                shutil.copyfileobj(source, destination)
            (payload / name).chmod(0o755)
    write_notices(payload, HOST, features="local-fixtures" if fixtures else "")
    path = payload / "build.json"
    info = json.loads(path.read_bytes())
    info["hostProfile"] = "local-fixtures" if fixtures else "distribution"
    if not fixtures and (release_root.exists() or approved is not None):
        if not approved or release_root.read_bytes() != approved:
            raise ValueError("release root changed")
        info["rootSha256"] = hashlib.sha256(approved).hexdigest()
    if test_root is not None:
        if hashlib.sha256(test_root.read_bytes()).hexdigest() != root_hash:
            raise ValueError("rehearsal root changed")
        info["testRootSha256"] = root_hash
    info["rustSbomSha256"] = hashlib.sha256((payload / "rust-sbom.json").read_bytes()).hexdigest()
    info["hostLockSha256"] = hashlib.sha256((HOST / "Cargo.lock").read_bytes()).hexdigest()
    path.write_bytes((json.dumps(info, indent=2, sort_keys=True) + "\n").encode())


def check_host(data):
    if contains_private_path(data, [prefix.resolve() for prefix, _ in prefixes()]):
        raise ValueError("private build path in native tool")
