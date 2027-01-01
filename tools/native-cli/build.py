"""Build an unpublished native payload in an isolated workspace.

Fetch the reviewed runtime separately. All package assembly is offline. Populate
the pnpm store first with the repository's frozen install on the target host.
"""
import argparse
import hashlib
import io
import json
import os
import platform
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

from local_files import ordinary, publish_tree, read_file, write_file

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CLI = ROOT / "apps/cli"
PINS = json.loads((HERE / "runtime-pins.json").read_bytes())
KEYRING = {
    f"node_modules/@napi-rs/keyring-{tag}/keyring.{tag}.node": checksum
    for tag, checksum in json.loads((HERE / "keyring-pins.json").read_bytes()).items()
}
LIMIT = 128 * 1024 * 1024
WINDOWS = sys.platform == "win32"
NODE = "node.exe" if WINDOWS else "bin/node"
RUNTIME = "Relavium.exe" if WINDOWS else "Relavium"
SQLITE = "better-sqlite3/build/Release/better_sqlite3.node"

PACKAGE_JSON = "package.json"
MODULES_PREFIX = "node_modules/"
SQLITE_MODULE = MODULES_PREFIX + SQLITE
ADAPTERS = {f"node_modules/relavium/dist/native-fs/{t}.node" for t in PINS["targets"]}
MAGIC = (b"MZ", b"\x7fELF", b"!<arch>\n", *(bytes.fromhex(value) for value in (
    "feedface", "feedfacf", "cefaedfe", "cffaedfe", "cafebabe", "bebafeca", "cafebabf", "bfbafeca")))


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, value):
    path.write_bytes((json.dumps(value, sort_keys=True, indent=2) + "\n").encode("utf-8"))


def environment():
    # Keep only host tools, pnpm store discovery, compiler and CI receipt inputs.
    keep = {"PATH", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "SYSTEMROOT",
            "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR", "PATHEXT", "PROGRAMFILES",
            "PROGRAMFILES(X86)", "PROGRAMDATA", "PNPM_HOME", "XDG_DATA_HOME",
            "GITHUB_ACTIONS", "GITHUB_REPOSITORY", "GITHUB_WORKFLOW", "GITHUB_RUN_ID",
            "GITHUB_RUN_ATTEMPT", "GITHUB_EVENT_NAME", "GITHUB_SHA",
            "RELAVIUM_PACKAGE_SOURCE_SHA", "CI", "LANG", "LC_ALL"}
    if WINDOWS:
        # MSBuild's FileTracker resolves CommonApplicationData through the
        # Windows known-folder service, which expands these system variables.
        keep.update({"SYSTEMDRIVE", "ALLUSERSPROFILE"})
    return {k: v for k, v in os.environ.items() if k.upper() in keep}


def run(args, cwd=ROOT, *, quiet=False):
    env = environment()
    result = subprocess.run(args, cwd=cwd, env=env, check=True, timeout=600,
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE if quiet else sys.stderr)
    return result.stdout.decode("utf-8").strip() if quiet else None


def target_id(system, machine, libc=""):
    cpu = {"arm64": "aarch64", "aarch64": "aarch64", "x86_64": "x86_64",
           "amd64": "x86_64"}.get(machine.lower())
    suffix = {"darwin": "apple-darwin", "win32": "pc-windows-msvc",
              "linux": f"unknown-linux-{libc}"}.get(system)
    target = f"{cpu}-{suffix}"
    require(target in PINS["targets"], "unrecognized architecture or libc")
    require(PINS["targets"][target], "no verified Node distribution for target")
    return target


def host():
    machine, libc = platform.machine(), ""
    if sys.platform == "linux":
        # A musl ldd returns 1 for --version. Never guess from a missing glibc.
        report = subprocess.run(["/usr/bin/ldd", "--version"], capture_output=True, timeout=5,
                                env={"LC_ALL": "C", "PATH": "/usr/bin:/bin"})
        banner = (report.stdout + report.stderr).lower()
        if b"musl libc" in banner:
            libc = "musl"
        elif b"glibc" in banner or b"gnu libc" in banner:
            libc = "gnu"
    if sys.platform == "darwin":
        require(run(["/usr/sbin/sysctl", "-in", "sysctl.proc_translated"], quiet=True) != "1",
                "run the build on native hardware")
    if WINDOWS:
        require(not os.environ.get("PROCESSOR_ARCHITEW6432"), "use a native Windows shell")
    return target_id(sys.platform, machine, libc)


def windows_inputs(target):
    cpu = "arm64" if target.startswith("aarch64") else "x64"
    return [PINS["headers"], PINS["libraries"][cpu]]


def verify(data, pin):
    require(len(data) <= LIMIT and digest(data) == pin["sha256"], "runtime digest mismatch")
    return data


def verified(path, pin):
    require(stat.S_ISREG(path.lstat().st_mode), "runtime must be an ordinary file")
    with path.open("rb") as handle:
        return verify(handle.read(LIMIT + 1), pin)


def fetch(folder, target):
    # The committed digest pins come from the signer's verified SHASUMS256.txt.asc.
    # The server never supplies trust material to the build.
    class Direct(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *_args):
            raise ValueError("unexpected runtime source")

    opener = urllib.request.build_opener(Direct())
    pin = PINS["targets"][target]
    for item in [pin] + (windows_inputs(target) if WINDOWS else []):
        out = folder / item["file"]
        out.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        url = f"https://nodejs.org/dist/v{PINS['version']}/{item['file']}"
        with opener.open(url, timeout=90) as response:
            require(response.url == url, "unexpected runtime source")
            data = verify(response.read(LIMIT + 1), item)
        with out.open("xb") as handle:
            handle.write(data)
    print(folder / pin["file"])
    return folder / pin["file"]


def unpack(data, root, is_zip=False):
    # Immutable upstream archives contain aliases for npm and npx. Never
    # extract links or invoke those commands. Copy regular files only.
    def copy(name, src):
        path = PurePosixPath(name)
        require(not path.is_absolute() and ".." not in path.parts and
                ":" not in name and "\\" not in name, "invalid runtime entry")
        dest = root.joinpath(*path.parts[1:])
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("xb") as out:
            shutil.copyfileobj(src, out)

    if is_zip:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for info in archive.infolist():
                if not info.is_dir():
                    with archive.open(info) as src:
                        copy(info.filename, src)
    else:
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
            for info in archive:
                if info.isfile():
                    with archive.extractfile(info) as src:
                        copy(info.name, src)


def runtime(archive, target, root):
    unpack(verified(archive, PINS["targets"][target]), root, WINDOWS)
    if WINDOWS:
        headers, lib = windows_inputs(target)
        unpack(verified(archive.parent / headers["file"], headers), root)
        dest = root / "Release/node.lib"
        dest.parent.mkdir()
        dest.write_bytes(verified(archive.parent / lib["file"], lib))
    node = root / NODE
    node.chmod(0o755)
    info = json.loads(run([node, "-p", "JSON.stringify([process.versions.node,"
                           "process.versions.modules,process.platform,process.arch])"], quiet=True))
    arch = "arm64" if target.startswith("aarch64") else "x64"
    require(info == [PINS["version"], str(PINS["abi"]), sys.platform, arch], "wrong Node ABI")
    return node


def configure_windows_sqlite(addon, toolchain):
    # Both inputs are disposable private copies. Only the SQLite build uses
    # this SDK. A literal registration name is independent of MSVC's __FILE__
    # expansion, including when the compiler receives absolute source paths.
    header = toolchain / "include/node/node.h"
    body = read_file(header, 1 << 20, empty=True)
    marker = b"#define NODE_MODULE_CONTEXT_AWARE_X("
    require(body.count(marker) == 1, "review SQLite registration")
    before, _, rest = body.partition(marker)
    newline = b"\r\n" if b"\r\n" in rest else b"\n"
    macro, boundary, after = rest.partition(newline * 2)
    require(boundary and macro.count(b"__FILE__") == 1, "review SQLite registration")
    registration = macro.replace(b"__FILE__", b'"better_sqlite3.cpp"')

    # Node's common.gypi enables /DEBUG even for Release. Override the
    # SQLite target directly, preserving the compiler and delay-load flags.
    binding = addon / "binding.gyp"
    project = read_file(binding, 1 << 20, empty=True)
    settings = b"'msvs_settings': {"
    require(project.count(settings) == 1 and b"VCLinkerTool" not in project,
            "review SQLite linker settings")
    linker = (b" 'VCLinkerTool': {'GenerateDebugInformation': 'false', "
              b"'AdditionalOptions': ['/DEBUG:NONE', '/PDBALTPATH:better_sqlite3.pdb']},")
    header.write_bytes(before + marker + registration + boundary + after)
    binding.write_bytes(project.replace(settings, settings + linker))


def dependencies(work, toolchain, node):
    # Reproduce the workspace importer graph without copying sources, build
    # outputs, npm settings, or any developer node_modules into the product.
    manifests = [ROOT / name for name in ("pnpm-workspace.yaml", "pnpm-lock.yaml", PACKAGE_JSON)]
    for path in [*manifests, CLI / PACKAGE_JSON, *ROOT.glob("packages/*/package.json")]:
        dest = work / path.relative_to(ROOT)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, dest)
    pnpm = shutil.which("pnpm")
    require(pnpm and run([pnpm, "--version"], work, quiet=True) == "9.12.3", "wrong pnpm version")
    run([pnpm, "--filter", "relavium", "install", "--prod", "--ignore-scripts",
         "--frozen-lockfile", "--offline", "--config.node-linker=hoisted",
         "--config.package-import-method=copy"], work)
    require(not (work / "apps/cli/node_modules").exists(), "unexpected nested dependency layout")
    modules = work / "node_modules"
    npm = toolchain / ("" if WINDOWS else "lib") / "node_modules/npm"
    gyp = npm / "node_modules/node-gyp/bin/node-gyp.js"
    addon = modules / "better-sqlite3"
    if WINDOWS:
        configure_windows_sqlite(addon, toolchain)
    run([node, gyp, "rebuild", f"--nodedir={toolchain}", "--jobs=2",
         f"--python={sys.executable}"], addon)
    if WINDOWS:
        verify_build_paths(SQLITE_MODULE, (modules / SQLITE).read_bytes(), work.parent)
    return modules


def development(dest):
    for name in ["CHANGELOG.md", "README.md", PACKAGE_JSON]:
        shutil.copyfile(CLI / name, dest / name)
    shutil.copyfile(ROOT / "LICENSE", dest / "LICENSE")
    for folder in ["drizzle", "dist"]:
        shutil.copytree(CLI / folder, dest / folder, symlinks=True,
                        ignore=shutil.ignore_patterns("metafile-esm.json"))


def stage_candidate(artifact, scratch):
    """Bound the copy before the independent package, archive and origin checks."""
    ordinary(artifact, directory=True)
    receipt = "package-test-receipt.json"
    with os.scandir(artifact) as entries:
        names = []
        for entry in entries:
            require(len(names) < 2, "unexpected package inputs")
            names.append(entry.name)
    require(len(names) == 2 and receipt in names, "missing package inputs")
    names.remove(receipt)
    archive = names[0]
    require(re.fullmatch(r"relavium-[0-9][0-9a-zA-Z.+-]*\.tgz", archive),
            "unexpected package name")
    staged = scratch / "package-input"
    staged.mkdir(mode=0o700)
    # Match the limits in verifyPackageArtifact. The JS verifier rechecks the
    # receipt, exact name, source binding and archive contents before extraction.
    for name, limit in ((receipt, 512 * 1024), (archive, 16 * 1024 * 1024)):
        write_file(staged / name, read_file(artifact / name, limit))


def candidate(dest, artifact, source, target, node):
    require(dest.name == "relavium", "unexpected candidate destination")
    args = [node.absolute(), HERE / "candidate.mjs", source, target]
    if artifact:
        require(not run(["git", "status", "--porcelain"], quiet=True), "dirty candidate checkout")
        require(dest.parent.name == "node_modules" and dest.parent.parent.name == "payload",
                "unexpected package workspace")
        stage_candidate(artifact.absolute(), dest.parents[2])
        args.append("--artifact")
    else:
        dest.mkdir()
        development(dest)
    return json.loads(run(args, cwd=dest.parent, quiet=True))["npmSha256"]


def materialize(modules, out, keyring):
    # Keep dependency code, assets, metadata and notices. Only SQLite is built.
    ignored = {".pnpm", ".bin", ".modules.yaml", ".github", ".git", ".npmignore"}
    allowed = {SQLITE, keyring}
    require((modules / keyring).is_file(), "matching keyring missing")
    for folder, names, files in os.walk(modules):
        base = Path(folder)
        rel = base.relative_to(modules)
        names[:] = [n for n in names if n not in ignored]
        # pnpm can materialize both Linux variants when the optional dependency
        # metadata constrains OS and CPU alone. Ship exactly the selected libc.
        if rel.as_posix() == "@napi-rs":
            names[:] = [n for n in names if not n.startswith("keyring-") or
                        n == PurePosixPath(keyring).parent.name]
        if rel.as_posix() == "better-sqlite3":
            names[:] = ["lib"]
        for name in names:
            require(stat.S_ISDIR((base / name).lstat().st_mode), "linked dependency directory")
        for name in files:
            src = base / name
            if name in ignored or name.endswith((".map", ".ts", ".cts", ".mts", ".tsbuildinfo",
                                                ".tar", ".gyp", ".sh", ".cpp", ".hpp")):
                continue
            require(stat.S_ISREG(src.lstat().st_mode), "linked dependency file")
            dest = out / rel / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dest)
    for package, pin in PINS["supplementalNotices"].items():
        info = json.loads((out / package / PACKAGE_JSON).read_bytes())
        require(info["version"] == pin["version"], "review supplemental notice for new version")
        notice = (HERE / "notices" / package / "LICENSE").read_bytes().replace(b"\r\n", b"\n")
        with (out / package / "LICENSE").open("xb") as handle:
            handle.write(verify(notice, pin))
    native = out / SQLITE
    require(stat.S_ISREG((modules / SQLITE).lstat().st_mode), "invalid SQLite build output")
    native.parent.mkdir(parents=True)
    shutil.copyfile(modules / SQLITE, native)
    require({f.relative_to(out).as_posix() for f in out.rglob("*.node")} == allowed,
            "unexpected or missing native dependency")


def _contains_mount(data, token, encoding):
    # Top-level mounts /root and /workspace can also be path fragments in
    # official binaries and SDK examples. Require a path boundary before them.
    boundaries = [c.encode(encoding) for c in ("\0", " ", "'", "\n", '"', "=", ":", "(")]
    for sep in ("/", chr(92)):
        suffix = sep.encode(encoding)
        pattern = token + suffix
        pos = data.find(pattern)
        while pos >= 0:
            if pos < len(suffix) or data[pos - len(suffix):pos] in boundaries:
                return True
            pos = data.find(pattern, pos + 1)
    return False


def _contains_prefix(data, prefix, base):
    if len(base) <= 3:
        return False
    for encoding in ("utf8", "utf-16le"):
        token = base.encode(encoding)
        if token not in data:
            continue
        if len(prefix.parts) > 2 or data == token or _contains_mount(data, token, encoding):
            return True
    return False


def contains_private_path(data, prefixes):
    return any(_contains_prefix(data, prefix, base)
               for prefix in prefixes for base in {str(prefix), prefix.as_posix()})


def verify_build_paths(path, data, workspace, *, signing=False):
    # The upstream binaries embed their own GitHub runner's home. Only the
    # exact locked file may contain it. Scan our checkout and scratch anyway.
    expected = KEYRING.get(path)
    if expected is not None and (not signing or digest(data) == expected):
        require(digest(data) == expected, "unrecognized upstream keyring")
        prefixes = (ROOT, workspace)
    else:
        prefixes = (ROOT, workspace, Path.home())
    component = "SQLite addon" if path == SQLITE_MODULE else "payload"
    require(not contains_private_path(data, {p for raw in prefixes for p in (raw, raw.resolve())}),
            f"private build path in {component}")


def adapter_name(target):
    return f"node_modules/relavium/dist/native-fs/{target}.node"


def keyring_name(target):
    cpu = "arm64" if target.startswith("aarch64") else "x64"
    if target.endswith("windows-msvc"):
        platform_id = f"win32-{cpu}-msvc"
    elif target.endswith("darwin"):
        platform_id = f"darwin-{cpu}"
    else:
        platform_id = f"linux-{cpu}-{target.split('-')[-1]}"
    return f"node_modules/@napi-rs/keyring-{platform_id}/keyring.{platform_id}.node"


def inspect_file(path, data, workspace, target, *, with_host=False, signed_output=False):
    """Keep build, signing and final archive inspection on the same allowlist."""
    require(re.fullmatch(r"[A-Za-z0-9@._/-]+", path), "non-portable package path")
    lower = path.lower()
    require(not lower.endswith((".map", ".dll", ".dylib", ".so", ".a", ".o", ".pdb", ".pem", ".key")),
            "unapproved binary or map")
    windows = target.endswith("-windows-msvc")
    ext = ".exe" if windows else ""
    # A signed module can differ from the upstream distribution. Only the
    # pinned upstream bytes qualify for the shared runner-home exception.
    verify_build_paths(path, data, workspace, signing=signed_output and (windows or target.endswith("darwin")))
    if lower.endswith((".js", ".cjs", ".mjs")):
        require(not re.search(rb"sourceMappingURL\s*=\s*data:", data, re.I), "inline map in payload")
    if lower.endswith((".exe", ".node")) or data.startswith(MAGIC):
        require(path in ADAPTERS or path in {"runtime/Relavium" + ext, SQLITE_MODULE,
                                              keyring_name(target)}
                or with_host and path in {"launcher" + ext, "maintain" + ext}, "unexpected executable")


def _inspect_entry(root, f, directory, seen, target):
    entry = f.lstat()
    mode = entry.st_mode
    require(not (getattr(entry, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)
            and (stat.S_ISDIR(mode) if directory else
                 stat.S_ISREG(mode) and entry.st_nlink == 1),
            "payload must contain only ordinary files")
    path = f.relative_to(root).as_posix()
    require(path.lower() not in seen and re.fullmatch(r"[A-Za-z0-9@._/-]+", path),
            "non-portable package path")
    seen.add(path.lower())
    if stat.S_ISDIR(mode):
        return
    inspect_file(path, read_file(f, 192 << 20, empty=True), root.parent, target)
    executable = path == "runtime/" + RUNTIME
    f.chmod(0o755 if executable else 0o644)


def _record_package(base, files, components, missing):
    if PACKAGE_JSON not in files:
        return
    if base.parent.name != "node_modules" and not (
            base.parent.name.startswith("@") and base.parent.parent.name == "node_modules"):
        return
    info = json.loads((base / PACKAGE_JSON).read_bytes())
    require(info.get("license") and info.get("name") and info.get("version"),
            "missing package metadata")
    components.append({"type": "library", "name": info["name"], "version": info["version"],
                       "licenses": [{"license": {"name": info["license"]}}]})
    if not any(n.lower().startswith(("licen", "copying", "copyright", "notice")) for n in files):
        if info["name"].startswith("@napi-rs/keyring-"):
            require((base.parent / "keyring/LICENSE").is_file(), "keyring license missing")
        elif not (info["name"] == "data-uri-to-buffer" and
                  "Permission is hereby granted" in (base / "README.md").read_text()):
            missing.append(info["name"])


def inventory(root, target=None):
    target = target or host()
    components, missing, seen = [], [], set()
    for folder, names, files in os.walk(root):
        base = Path(folder)
        directories = set(names)
        for name in names + files:
            _inspect_entry(root, base / name, name in directories, seen, target)
        _record_package(base, files, components, missing)
    components.append({"type": "application", "name": "node", "version": PINS["version"]})
    return sorted(components, key=lambda x: (x["name"], x["version"])), sorted(missing)


def build(archive, out, artifact):
    target = host()
    pin = PINS["targets"][target]
    source = run(["git", "--no-replace-objects", "rev-parse", "HEAD"], quiet=True)
    require(not out.exists() and not out.is_symlink(), "output already exists")
    require(ROOT not in out.parent.resolve().parents and ROOT != out.parent.resolve(),
            "choose output outside the checkout")
    with tempfile.TemporaryDirectory(dir=out.parent) as temp:
        scratch = Path(temp)
        root = scratch / "payload"
        toolchain = scratch / "toolchain"
        node = runtime(archive, target, toolchain)
        (root / "runtime").mkdir(parents=True)
        shutil.copyfile(node, root / "runtime" / RUNTIME)
        shutil.copyfile(toolchain / "LICENSE", root / "runtime/LICENSE")
        modules = dependencies(scratch / "workspace", toolchain, node)
        output_modules = root / "node_modules"
        keyring = keyring_name(target)
        require(keyring in KEYRING, "missing upstream keyring pin")
        materialize(modules, output_modules, keyring.removeprefix(MODULES_PREFIX))
        app = output_modules / "relavium"
        sha = candidate(app, artifact, source, target, node)
        manifest = json.loads((app / PACKAGE_JSON).read_bytes())
        require(all((output_modules / n / PACKAGE_JSON).is_file()
                    for n in manifest["dependencies"]), "missing production dependency")
        components, missing = inventory(root, target)
        require(not missing, "missing dependency license text")
        sbom = root / "sbom.json"
        write_json(sbom, {"bomFormat": "CycloneDX", "specVersion": "1.5", "version": 1,
                          "components": components})
        record = {"scope": "release-complete" if artifact else "development-current",
                  "version": manifest["version"], "target": target, "source": source,
                  "npmSha256": sha, "node": PINS["version"], "abi": PINS["abi"],
                  "adapterSha256": digest(read_file(root / adapter_name(target), 8 << 20)),
                  "runtimeSha256": pin["sha256"], "pnpm": "9.12.3",
                  "lockSha256": digest((ROOT / "pnpm-lock.yaml").read_bytes()),
                  "sbomSha256": digest(sbom.read_bytes()), "missingNotices": missing}
        write_json(root / "build.json", record)
        run([root / "runtime" / RUNTIME, ROOT / "tools/cli-package/smoke/native-load.mjs", app],
            scratch, quiet=True)
        require(run([root / "runtime" / RUNTIME, app / "dist/index.js", "--version"],
                    scratch, quiet=True).split()[-1] == manifest["version"], "CLI version mismatch")
        publish_tree(root, out)
        print(json.dumps(record, sort_keys=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fetch-runtime", type=Path)
    parser.add_argument("--runtime", type=Path)
    parser.add_argument("--output", type=Path)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--candidate", type=Path)
    source.add_argument("--development", action="store_true")
    args = parser.parse_args()
    if args.fetch_runtime and not any([args.runtime, args.output, args.candidate, args.development]):
        fetch(args.fetch_runtime, host())
    elif not args.fetch_runtime and args.runtime and args.output and (args.development or args.candidate):
        build(args.runtime.absolute(), args.output.absolute(),
              args.candidate.absolute() if args.candidate else None)
    else:
        parser.error("use --fetch-runtime DIR or --runtime FILE --output DIR "
                     "(--development | --candidate DIR)")


if __name__ == "__main__":
    main()
