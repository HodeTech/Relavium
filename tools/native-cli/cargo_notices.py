"""Collect notices for the current native binaries, offline and without build paths.

Run after the locked host build with the same target and features. Include
normal edges (including generated code from proc macros), excluding crates
used solely by build scripts, development tools or other targets.
"""
import hashlib
import json
import re
import stat
import subprocess
from pathlib import Path


from host_tools import host_environment, rust_tools

# Exact expressions reviewed in the locked normal dependency graph.
LICENSES = {
    "CC0-1.0 OR MIT-0 OR Apache-2.0",
    "0BSD OR MIT OR Apache-2.0", "Unlicense OR MIT", "MIT OR Apache-2.0", "Apache-2.0 OR MIT",
    "MIT", "MIT/Apache-2.0", "Apache-2.0 OR ISC OR MIT", "Unicode-3.0", "MIT OR Zlib OR Apache-2.0",
    "Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT", "ISC", "Unlicense/MIT", "BSD-3-Clause",
    "Apache-2.0", "Zlib OR Apache-2.0 OR MIT", "(MIT OR Apache-2.0) AND Unicode-3.0", "Zlib",
}
COMBINED = {
    ("aws-lc-sys", "0.48.0"): (
        "ISC AND (Apache-2.0 OR ISC) AND Apache-2.0 AND MIT AND BSD-3-Clause AND "
        "(Apache-2.0 OR ISC OR MIT) AND (Apache-2.0 OR ISC OR MIT-0)",
        "728536b4160e051f86d7c9c388f704866b3d512cd7df97ac3516c65279523c4e"),
    ("aws-lc-rs", "1.20.0"): ("ISC AND (Apache-2.0 OR ISC)",
        "b50b376e7d24a0598488b730c3034ffcd0b58dd36c0913a24b9903a3cfd04bf7"),
}

REGISTRY = "registry+https://github.com/rust-lang/crates.io-index"
ROW = re.compile(r"([a-zA-Z0-9_-]+) v(\d[0-9a-zA-Z.+-]*)(?: \(proc-macro\))?(?: \(\*\))?", re.ASCII)
NOTICE = re.compile(r"(?:licen[cs]e|unlicense|copyright|copying|notice)(?:[._-][a-z0-9._-]+)?",
                    re.IGNORECASE | re.ASCII)


def cargo(host, *args, target):
    env = host_environment()
    binary = rust_tools(env, target)
    result = subprocess.run(
        [binary, *args, "--locked", "--offline", "--color", "never"], cwd=host, env=env,
        check=False, stdin=subprocess.DEVNULL, capture_output=True, timeout=60,
    )
    if result.returncode:
        raise ValueError("locked Cargo graph unavailable for native notices")
    return result.stdout.decode("utf-8")


def dependencies(host, target, features):
    flags = ["--features", features] if features else []
    metadata = json.loads(cargo(host, "metadata", "--format-version", "1",
                                "--filter-platform", target, *flags, target=target))
    tree = cargo(host, "tree", "--target", target, "--edges", "normal",
                 "--prefix", "none", "--format", "{p}", *flags, target=target).splitlines()
    # The first line contains the private absolute workspace path. Never emit
    # cargo output, package descriptions, repository fields or source paths.
    if len(tree) < 2 or not tree[0].startswith("relavium-delivery v"):
        raise ValueError("unexpected native workspace")
    selected = set()
    for row in tree[1:]:
        match = ROW.fullmatch(row)
        if not match:
            raise ValueError("unsupported native dependency source")
        selected.add(match.groups())
    packages = {}
    for package in metadata["packages"]:
        identity = (package["name"], package["version"])
        if identity not in selected:
            continue
        if package["source"] != REGISTRY or identity in packages:
            raise ValueError("ambiguous native crate identity")
        packages[identity] = package
    if packages.keys() != selected:
        raise ValueError("incomplete native dependency metadata")
    return [packages[key] for key in sorted(packages)]


def _notice_files(root, private_paths, package, expression):
    files = []
    for path in sorted(root.iterdir()):
        if not NOTICE.fullmatch(path.name):
            continue
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= 1024 * 1024:
            raise ValueError("invalid Rust notice file")
        text = path.read_bytes().decode("utf-8").replace("\r\n", "\n")
        if any(str(p) in text for p in (*private_paths, root)) or "\x00" in text:
            raise ValueError("invalid Rust notice content")
        files.append((path.name, text))
    # typed-path's README explicitly offers Apache-2.0, but the published
    # crate omits the standard text. Supply the reviewed Apache copy.
    if (package["name"], package["version"], expression) == ("typed-path", "0.9.3", "MIT OR Apache-2.0"):
        text = (Path(__file__).parent / "notices/typed-path/LICENSE").read_text(encoding="utf8")
        if hashlib.sha256(text.encode()).hexdigest() != "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30":
            raise ValueError("unverified Apache license")
        files.append(("LICENSE-APACHE", text))
    return files


def _check_licenses(package, expression, reviewed, files):
    names = {name for name, _ in files}
    if package.get("license_file") and package["license_file"] not in names:
        raise ValueError("missing declared Rust license file")
    if not any(name.lower().startswith(("licen", "copying", "unlicense")) and
               len(text.strip()) >= 300 for name, text in files):
        raise ValueError("missing Rust redistribution license for " + package["name"])
    # The normal graph contains an additional mandatory Unicode data license.
    # Other conjunctions need a new review before admitting the dependency.
    if reviewed and (expression != reviewed[0] or
                     hashlib.sha256(dict(files).get("LICENSE", "").encode()).hexdigest() != reviewed[1]):
        raise ValueError("unverified AWS-LC notices")
    if " AND " in expression and not reviewed and not (
        expression == "(MIT OR Apache-2.0) AND Unicode-3.0"
        and "LICENSE-UNICODE" in names and ("LICENSE-MIT" in names or "LICENSE-APACHE" in names)
    ):
        raise ValueError("unverified additional Rust license")


def notice_for(package, private_paths):
    root = Path(package["manifest_path"]).parent
    expression = package["license"] or ""
    reviewed = COMBINED.get((package["name"], package["version"]))
    if expression not in LICENSES and not (reviewed and reviewed[0] == expression):
        raise ValueError("missing or unsupported Rust license declaration")
    files = _notice_files(root, private_paths, package, expression)
    _check_licenses(package, expression, reviewed, files)
    label = f"{package['name']} {package['version']} ({expression})"
    return label + "\n" + "".join(f"\n--- {name} ---\n{text}\n" for name, text in files)


def write_notices(payload: Path, host: Path, *, features=""):
    target = json.loads((payload / "build.json").read_bytes())["target"]
    if not re.fullmatch(r"(?:aarch64|x86_64)-(?:apple-darwin|pc-windows-msvc|unknown-linux-(?:gnu|musl))",
                        target):
        raise ValueError("invalid native package target")
    lock = host / "Cargo.lock"
    original = lock.read_bytes()
    packages = dependencies(host, target, features)
    fragments, components = [], []
    for package in packages:
        fragments.append(notice_for(package, (host.resolve(), payload.resolve(), Path.home())))
        components.append({
            "type": "library", "name": package["name"], "version": package["version"],
            "purl": f"pkg:cargo/{package['name']}@{package['version']}",
            "licenses": [{"expression": package["license"].replace("/", " OR ")}],
        })
    if lock.read_bytes() != original:
        raise ValueError("native lockfile changed")
    notices = "\n".join(fragments).encode("utf-8")
    sbom = {
        "bomFormat": "CycloneDX", "specVersion": "1.5", "version": 1,
        "metadata": {"properties": [
            {"name": "relavium:target", "value": target},
            {"name": "relavium:cargo-lock-sha256", "value": hashlib.sha256(original).hexdigest()},
            {"name": "relavium:notices-sha256", "value": hashlib.sha256(notices).hexdigest()},
        ]},
        "components": components,
    }
    with (payload / "rust-notices.txt").open("xb") as out:
        out.write(notices)
    with (payload / "rust-sbom.json").open("xb") as out:
        out.write((json.dumps(sbom, indent=2, sort_keys=True) + "\n").encode("utf-8"))
