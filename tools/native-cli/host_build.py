"""Build only reviewed host sources with remapped dependency and checkout paths."""
import ctypes
import hashlib
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile

from build import contains_private_path, host
from host_tools import HOST, RUST, check_toolchain, host_environment, platform_sdk, rust_tools
from local_files import ordinary, read_file

from cargo_notices import write_notices

REPO = Path(__file__).resolve().parents[2]
CARGO_DIR = ".cargo"


def _short_path(path):
    if os.name != "nt" or not path.is_dir():
        return path
    # The Windows builder can hand 8.3 paths to the C compiler.
    short_name = ctypes.windll.kernel32.GetShortPathNameW
    short_name.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint32]
    short_name.restype = ctypes.c_uint32
    result = ctypes.create_unicode_buffer(32768)
    length = short_name(str(path), result, len(result))
    if not 0 < length < len(result):
        raise ValueError("cannot determine Windows build alias")
    return Path(result.value)


def aliases(path):
    paths = [path, path.resolve()]
    return dict.fromkeys([*paths, *map(_short_path, paths)])


def configure_windows_c_paths(env):
    # rustc remaps Rust source paths only. The locked C dependency passes
    # absolute source names to the MSVC driver, including in __FILE__.
    compiler = (Path(os.environ["ProgramFiles"]) / "LLVM/bin/clang-cl.exe").resolve()
    if not compiler.is_file() or compiler.is_relative_to(REPO):
        raise ValueError("expected external Windows LLVM clang-cl")
    registry = Path(env.get("CARGO_HOME", Path.home() / CARGO_DIR))
    env["AWS_LC_SYS_CC"] = str(compiler)
    env["CC_SHELL_ESCAPED_FLAGS"] = "1"
    env["AWS_LC_SYS_CFLAGS"] = shlex.join(
        f"/clang:-ffile-prefix-map={path}=registry" for path in aliases(registry)
    )


def prefixes():
    home = Path.home()
    paths = [(home, "home"), (Path(os.getenv("CARGO_HOME", home / CARGO_DIR)), "registry"),
             (Path(os.getenv("RUSTUP_HOME", home / ".rustup")), "toolchains"),
             (REPO, "relavium"), (HOST, "delivery")]
    return [(item, alias) for path, alias in paths for item in aliases(path)]


def _approved_root(release_root, env):
    if not os.path.lexists(release_root):
        raise ValueError("missing release root")
    ordinary(release_root.parent, directory=True)
    pin = read_file(release_root, 65536)
    approved = subprocess.check_output(
        ["git", "--no-replace-objects", "show", "HEAD:tools/native-cli/host/production/1.root.json"],
        cwd=HOST, env=env, timeout=10)
    if pin != approved:
        raise ValueError("release trust must match the checked out revision")
    return approved


def _compile_host(payload, target, env, fixtures):
    config_dirs = [Path(env.get("CARGO_HOME", Path.home() / CARGO_DIR)),
                   *(directory / CARGO_DIR for directory in (HOST, *HOST.parents))]
    if any(os.path.lexists(folder / f) for folder in config_dirs for f in ("config", "config.toml")):
        raise ValueError("unexpected Cargo configuration")
    if target.endswith("windows-msvc"):
        configure_windows_c_paths(env)
    cargo = rust_tools(env, target)
    toolchain = check_toolchain({"rust": RUST, "platformSdk": platform_sdk(target, env)})
    flags = [f"--remap-path-prefix={path}={alias}" for path, alias in prefixes()]
    env["CARGO_ENCODED_RUSTFLAGS"] = "\x1f".join(flags)
    args = [cargo, "build", "--release", "--locked", "--jobs", "3"]
    if fixtures:
        args.extend(["--features", "local-fixtures"])
    # Cargo releases its output lock before the two executables are copied.
    # A private target directory prevents cross-profile or concurrent reuse.
    with tempfile.TemporaryDirectory(prefix="delivery-") as build:
        for directory in aliases(Path(build)):
            env["CARGO_ENCODED_RUSTFLAGS"] += f"\x1f--remap-path-prefix={directory}=output"
        subprocess.run([*args, "--offline", "--target", target, "--target-dir", build], cwd=HOST, env=env, check=True)
        for binary in ["launcher", "maintain"]:
            name = binary + (".exe" if os.name == "nt" else "")
            src = Path(build) / target / "release" / name
            if contains_private_path(src.read_bytes(), aliases(Path(build))):
                raise ValueError("private host output directory")
            with (payload / name).open("xb") as destination, src.open("rb") as source:
                shutil.copyfileobj(source, destination)
            (payload / name).chmod(0o755)
    return toolchain


def build_host(payload, *, fixtures=False, test_root=None):
    env = host_environment()
    release_root = HOST / "production/1.root.json"
    if test_root is not None and not fixtures:
        raise ValueError("test trust cannot enter a distribution build")
    if not fixtures:
        approved = _approved_root(release_root, env)
    if test_root is not None:
        env["RELAVIUM_TEST_ROOT"] = str(test_root.resolve())
        root_hash = hashlib.sha256(read_file(test_root, 65536)).hexdigest()
    target = host()
    if json.loads((payload / "build.json").read_bytes())["target"] != target:
        raise ValueError("mismatched build host")
    toolchain = _compile_host(payload, target, env, fixtures)
    write_notices(payload, HOST, features="local-fixtures" if fixtures else "")
    path = payload / "build.json"
    info = json.loads(path.read_bytes())
    info.update(toolchain)
    info["hostProfile"] = "local-fixtures" if fixtures else "distribution"
    if not fixtures:
        if read_file(release_root, 65536) != approved:
            raise ValueError("release root changed")
        info["rootSha256"] = hashlib.sha256(approved).hexdigest()
    if test_root is not None:
        if hashlib.sha256(read_file(test_root, 65536)).hexdigest() != root_hash:
            raise ValueError("rehearsal root changed")
        info["testRootSha256"] = root_hash
    info["rustSbomSha256"] = hashlib.sha256((payload / "rust-sbom.json").read_bytes()).hexdigest()
    info["hostLockSha256"] = hashlib.sha256((HOST / "Cargo.lock").read_bytes()).hexdigest()
    path.write_bytes((json.dumps(info, indent=2, sort_keys=True) + "\n").encode())


def check_host(data):
    if contains_private_path(data, [prefix for prefix, _ in prefixes()]):
        raise ValueError("private build path in native tool")
