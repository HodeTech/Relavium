"""Select the pinned compiler and Cargo for both builds and dependency inventories."""
import os
from pathlib import Path
import re
import subprocess
import tomllib

from build import ROOT, environment, require

HOST = Path(__file__).resolve().parent / "host"
RUST = tomllib.loads((HOST / "rust-toolchain.toml").read_text())["toolchain"]["channel"]


def host_environment():
    env = environment()
    for var in ("RUSTUP_HOME", "CARGO_HOME"):
        if var in os.environ:
            env[var] = os.environ[var]
    return env


def _probe(command, env):
    return subprocess.check_output(command, cwd=HOST, env=env, stdin=subprocess.DEVNULL,
                                   stderr=subprocess.STDOUT, timeout=15, encoding="utf8").strip()


def rust_tools(env, target):
    homes = [Path(env.get("CARGO_HOME", Path.home() / ".cargo")), Path.home() / ".cargo"]
    if os.name == "posix":
        homes.extend(Path(p) for p in ("/usr/local/cargo", "/opt/homebrew/opt/rustup",
                                      "/usr/local/opt/rustup"))
    exe = ".exe" if os.name == "nt" else ""
    candidates = [home / "bin" / ("rustup" + exe) for home in homes if home.is_absolute()]
    rustup = next((p.resolve() for p in candidates if p.is_file()), None)
    require(rustup and not rustup.is_relative_to(ROOT), "missing external rustup")
    require(re.fullmatch(r"\d+\.\d+\.\d+", RUST, re.ASCII), "expected a pinned toolchain")
    tools = {}
    for name in ("rustc", "cargo"):
        path = Path(_probe([rustup, "which", "--toolchain", RUST, name], env))
        require(path.is_absolute() and path.is_file() and not path.resolve().is_relative_to(ROOT),
                "invalid Rust tool location")
        path = path.resolve()
        report = _probe([path, "--version", "--verbose"], env)
        require(report.startswith(f"{name} {RUST} ") and f"host: {target}" in report.splitlines(),
                "unexpected Rust toolchain")
        tools[name] = path
    require(tools["rustc"].parent == tools["cargo"].parent, "mixed Rust toolchains")
    env["RUSTC"] = str(tools["rustc"])
    env["RUSTUP_TOOLCHAIN"] = RUST
    # Calling Cargo directly bypasses rustup's loader setup for rust-objcopy.
    # Only expose the selected toolchain, never inherited loader overrides.
    folder = tools["cargo"].parent
    if target.endswith("windows-msvc"):
        env["PATH"] = str(folder) + os.pathsep + env["PATH"]
    else:
        key = "DYLD_FALLBACK_LIBRARY_PATH" if target.endswith("apple-darwin") else "LD_LIBRARY_PATH"
        env[key] = str(folder.parent / "lib")
    return tools["cargo"]


def platform_sdk(target, env):
    if target.endswith("apple-darwin"):
        return _probe(["/usr/bin/xcrun", "--sdk", "macosx", "--show-sdk-version"], env)
    if target.endswith("windows-msvc"):
        # Record the newest installed kit with both architecture libraries.
        lib = Path(os.environ["ProgramFiles(x86)"]) / "Windows Kits/10/Lib"
        arch = "arm64" if target.startswith("aarch64-") else "x64"
        kits = [p.name for p in lib.iterdir() if re.fullmatch(r"10\.0\.\d+\.\d+", p.name)
                and (p / "um" / arch / "kernel32.lib").is_file()
                and (p / "ucrt" / arch / "ucrt.lib").is_file()]
        require(kits, "missing Windows SDK")
        sdk = max(kits, key=lambda v: tuple(map(int, v.split("."))))
        env.update(WindowsSdkDir=str(lib.parent) + "\\", WindowsSDKVersion=sdk + "\\", UCRTVersion=sdk)
        return sdk
    if target.endswith("-gnu"):
        return os.confstr("CS_GNU_LIBC_VERSION").removeprefix("glibc ")
    result = subprocess.run(["/usr/bin/ldd", "--version"], env=env, capture_output=True, timeout=5)
    match = re.search(rb"Version ([0-9.]+)", result.stdout + result.stderr)
    require(match, "unrecognized musl SDK")
    return match[1].decode("ascii")


def check_toolchain(build):
    sdk = build.get("platformSdk")
    require(build.get("rust") == RUST and isinstance(sdk, str)
            and re.fullmatch(r"\d{1,8}(?:\.\d{1,8}){1,3}", sdk, re.ASCII), "invalid host toolchain")
    return {"rust": RUST, "platformSdk": sdk}
