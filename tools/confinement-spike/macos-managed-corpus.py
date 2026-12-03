#!/usr/bin/env python3
"""Run the opt-in ADR-0177 compatibility and publication controls on a disposable image."""

import ctypes
import errno
import fcntl
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time

if sys.platform != "darwin" or os.uname().machine != "arm64":
    raise SystemExit("The managed-project corpus prototype requires macOS ARM64.")
if sys.version_info < (3, 11) or len(sys.argv) < 2:
    raise SystemExit("Use Python 3.11+ and pass a private mktemp relavium-managed-corpus.* directory.")
base = Path(sys.argv[1]).resolve(strict=True)
root_stat = base.stat()
if (
    base.parent != Path("/private/tmp")
    or not re.fullmatch(r"relavium-managed-corpus\.[A-Za-z0-9]+", base.name)
    or not stat.S_ISDIR(root_stat.st_mode)
    or root_stat.st_uid != os.getuid()
    or stat.S_IMODE(root_stat.st_mode) != 0o700
):
    raise SystemExit("Use a private disposable relavium-managed-corpus.* directory under /private/tmp.")
if any(base.iterdir()):
    raise SystemExit("Start each cohort in a fresh, empty disposable directory.")

repo = Path(__file__).resolve().parents[2]
lease = os.open(base / ".fixture-lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
fcntl.flock(lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
mount = base / "mounted"
mount.mkdir(mode=0o700, exist_ok=True)
home = base / "home"
home.mkdir(mode=0o700, exist_ok=True)
binary = base / "bin"
binary.mkdir(mode=0o700, exist_ok=True)
image = base / "cohort.sparseimage"
flip = int(os.environ.get("COHORT_FLIP", "0"))
host_dev = root_stat.st_dev
hdiutil = "/usr/bin/hdiutil"
system = {"PATH": "/usr/bin:/bin", "HOME": str(home), "LANG": "C", "TMPDIR": str(base)}
official = base / "official-node"
node = official / "bin/node"
packages = base / "packages"
python = base / "python"
corepack = base / "corepack"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def signal_group(child, sig):
    try:
        os.killpg(child.pid, sig)
    except ProcessLookupError:
        return False
    return True


def drain_group(child):
    deadline = time.monotonic() + 5
    while signal_group(child, 0):
        require(time.monotonic() < deadline, "The fixture command group did not exit.")
        time.sleep(0.01)


def run(args, cwd=base, env=system, check=True, timeout=45):
    command = [str(arg) for arg in args]
    with subprocess.Popen(
        command,
        cwd=cwd,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        start_new_session=True,
    ) as child:
        try:
            stdout, stderr = child.communicate(timeout=timeout)
        except BaseException:
            signal_group(child, signal.SIGKILL)
            child.communicate(timeout=5)
            drain_group(child)
            raise
        if signal_group(child, signal.SIGKILL):
            drain_group(child)
            raise RuntimeError(f"Fixture command left a running child: {Path(command[0]).name}")
        result = subprocess.CompletedProcess(command, child.returncode, stdout, stderr)
        if check:
            result.check_returncode()
        return result


def stop(signum, _frame):
    raise InterruptedError(f"Managed corpus interrupted by signal {signum}.")


signal.signal(signal.SIGINT, stop)
signal.signal(signal.SIGTERM, stop)


go_program = shutil.which("go")
rustup = shutil.which("rustup")
if go_program is None or rustup is None:
    raise SystemExit("Use a developer environment with Go and Rust already installed.")
go = Path(
    run([go_program, "env", "GOROOT"], env={**system, "GOTOOLCHAIN": "local"}).stdout.decode().strip()
).resolve(strict=True)
rust_env = {
    **system,
    "RUSTUP_HOME": os.environ.get("RUSTUP_HOME", str(Path.home() / ".rustup")),
}
rust_args = (
    ["--toolchain", os.environ["RELAVIUM_MACOS_CORPUS_RUST"]]
    if "RELAVIUM_MACOS_CORPUS_RUST" in os.environ
    else []
)
rust = (
    Path(run([rustup, "which", *rust_args, "cargo"], env=rust_env).stdout.decode().strip())
    .resolve(strict=True)
    .parent.parent
)
if not all(
    (rust / "bin" / name).is_file() for name in ["cargo", "rustc", "rustdoc", "cargo-clippy", "clippy-driver"]
):
    raise SystemExit("Select an installed Rust toolchain with Clippy through RELAVIUM_MACOS_CORPUS_RUST.")


def prepare():
    if not node.is_file():
        official.mkdir(mode=0o700)
        archive = base / "node-v22.23.1-darwin-arm64.tar.xz"
        run(
            [
                "/usr/bin/curl",
                "--fail",
                "--silent",
                "--show-error",
                "--proto",
                "=https",
                "-o",
                archive,
                "https://nodejs.org/dist/v22.23.1/node-v22.23.1-darwin-arm64.tar.xz",
            ]
        )
        expected = "fb526811860f81dcac7dd8b2b55eca4accfc5d61c3b7c2508f2639faee8a738d"
        if hashlib.sha256(archive.read_bytes()).hexdigest() != expected:
            raise RuntimeError("The Node fixture release checksum changed.")
        run(["/usr/bin/tar", "-xJf", archive, "--strip-components", "1", "-C", official])
    require(
        hashlib.sha256(node.read_bytes()).hexdigest()
        == "2e3f1286a7eb3736346ed1803e458a0ff909e2b2d5bc746144dcb76970e9b99d",
        "The pinned Node fixture executable changed.",
    )
    corepack.mkdir(mode=0o700)
    env = {
        **system,
        "COREPACK_HOME": str(corepack),
        "COREPACK_ENABLE_DOWNLOAD_PROMPT": "0",
    }
    pack = base / "pnpm-release.tgz"
    app = official / "lib/node_modules/corepack/dist/corepack.js"
    run([node, app, "pack", "pnpm@9.12.3", "-o", pack], env=env, timeout=120)
    run([node, app, "install", "--global", "--cache-only", pack], env=env, timeout=120)
    pinned = repo / "tools/confinement-spike/workload-fixtures"
    if not (packages / "node_modules/.bin/jest").is_file():
        packages.mkdir(mode=0o700, exist_ok=True)
        for name in ["package.json", "pnpm-lock.yaml"]:
            shutil.copyfile(pinned / name, packages / name)
        run(
            [
                node,
                corepack / "v1/pnpm/9.12.3/bin/pnpm.cjs",
                "--dir",
                packages,
                "install",
                "--frozen-lockfile",
                "--ignore-scripts",
                "--store-dir",
                base / "pnpm-store",
            ],
            env={**system, "PATH": f"{node.parent}:{system['PATH']}"},
            timeout=180,
        )
    if not (python / "bin/mypy").is_file():
        run([sys.executable, "-m", "venv", python])
        run(
            [
                python / "bin/python",
                "-m",
                "pip",
                "install",
                "--disable-pip-version-check",
                "--require-hashes",
                "--only-binary=:all:",
                "-r",
                pinned / "requirements.txt",
            ],
            timeout=180,
        )


prepare()
python_dist = Path(
    run([python / "bin/python", "-c", "import sys; print(sys.base_prefix)"]).stdout.decode().strip()
).resolve(strict=True)
site_packages = Path(
    run(
        [
            python / "bin/python",
            "-c",
            'import sysconfig; print(sysconfig.get_path("purelib"))',
        ]
    )
    .stdout.decode()
    .strip()
).resolve(strict=True)
require(site_packages.is_relative_to(python), "Expected the disposable Python packages.")
fixture_entry = r"""
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const path='apps/cli/src/engine/tool-host/confinement/macos-workload-fixtures.test-support.ts';
const module=ts.transpileModule(readFileSync(path,'utf8'), {
  compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}
}).outputText;
const {macosWorkloads,macosLauncherWorkloads,macosMakeFixture}=await import(
  'data:text/javascript;base64,'+Buffer.from(module).toString('base64')
);
process.stdout.write(JSON.stringify([...macosWorkloads,...macosLauncherWorkloads.map(row =>
  ({...row,files:macosMakeFixture}))]));
"""
workloads = json.loads(run([node, "--input-type=module", "-e", fixture_entry], cwd=repo).stdout)
if [row["id"] for row in workloads] != [f"V{i:02d}" for i in range(1, 21)]:
    raise RuntimeError("Expected all twenty canonical Unit 8 workload fixtures.")


def link(name, target):
    path = binary / name
    if path.is_symlink():
        require(
            path.resolve(strict=True) == target.resolve(strict=True),
            "Fixture tool link changed.",
        )
    else:
        path.symlink_to(target)


def sb_literals(paths, operator):
    return " ".join("(" + operator + " " + json.dumps(str(path)) + ")" for path in paths)


def normalize(text):
    value = text.decode("utf-8", errors="replace").replace(str(base), "<fixture>")
    value = re.sub(r"\x1b\[[0-9;?]*[ -/]*[@-~]", "", value)
    value = re.sub(r"(?m)^(\s*Start at\s+)\d{2}:\d{2}:\d{2}$", r"\1<time>", value)
    value = re.sub(r"(?<![\w.])\d+(?:\.\d+)?[ \t]?(?:ms|s)\b", "<duration>", value)
    value = re.sub(r"(?m)(duration_ms:?\s+)\d+(?:\.\d+)?", r"\1<duration>", value)
    value = re.sub(r"(\bFinished\s+[^/\n]+?\s+in )\d+(?:\.\d+)?s\b", r"\1<duration>", value)
    value = re.sub(r"(?m)^([ \t]+✓ [^\r\n]+) \(<duration>\)$", r"\1", value)
    return value.replace("\r\n", "\n")


libsystem = ctypes.CDLL("/usr/lib/libSystem.B.dylib", use_errno=True)
libsystem.clonefile.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_int]
libsystem.clonefile.restype = ctypes.c_int


def clone_fixture_file(source, target):
    result = libsystem.clonefile(os.fsencode(source), os.fsencode(target), 0)
    if result != 0:
        raise OSError(ctypes.get_errno(), "same-volume fixture clone refused")
    return target


def inventory(directory):
    entries = {}
    for start, dirs, files in os.walk(directory, followlinks=False):
        for item in dirs + files:
            path = Path(start) / item
            file = path.lstat()
            identity = (file.st_dev, file.st_ino, file.st_mode, file.st_uid, file.st_gid, file.st_flags)
            if not stat.S_ISDIR(file.st_mode):
                identity += (file.st_size, file.st_mtime_ns, file.st_ctime_ns, file.st_nlink)
            entries[path.relative_to(directory).as_posix()] = identity
    return entries


def effects(before, after):
    created = after.keys() - before.keys()
    return {
        "created": sorted(name for name in created if not stat.S_ISDIR(after[name][2])),
        "newDirectories": sorted(name for name in created if stat.S_ISDIR(after[name][2])),
        "removed": sorted(before.keys() - after.keys()),
        "changed": sorted(name for name in before.keys() & after.keys() if before[name] != after[name]),
    }


def bounded_text_output(path, mounted_device):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW | os.O_CLOEXEC)
    except OSError:
        return None
    with os.fdopen(fd, "rb") as output:
        before = os.fstat(fd)
        if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or before.st_dev != mounted_device:
            return None
        raw = output.read(65537)
        after = os.fstat(fd)
        if len(raw) != before.st_size or len(raw) > 65536:
            return None
        if (before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (
            after.st_size,
            after.st_mtime_ns,
            after.st_ctime_ns,
        ):
            return None
        try:
            if "\0" in raw.decode("utf-8"):
                return None
        except UnicodeDecodeError:
            return None
        return raw


def plist(command):
    return plistlib.loads(run(command).stdout)


def attachment_entities(backing):
    now = image.lstat()
    require(
        stat.S_ISREG(now.st_mode)
        and now.st_nlink == 1
        and (now.st_dev, now.st_ino, now.st_uid) == (backing.st_dev, backing.st_ino, backing.st_uid),
        "The backing image changed.",
    )
    attached = plist([hdiutil, "info", "-plist"])
    matches = [img for img in attached["images"] if img["image-path"] == str(image)]
    require(len(matches) <= 1, "The disposable attachment is ambiguous.")
    return None if not matches else matches[0]["system-entities"]


def checked_attachment(backing):
    volume = plist(["/usr/sbin/diskutil", "info", "-plist", mount])
    device = "/dev/" + volume["DeviceIdentifier"]
    entities = attachment_entities(backing)
    require(
        volume.get("FilesystemType") == "apfs"
        and entities is not None
        and sum(
            entity.get("mount-point") == str(mount) and entity.get("dev-entry") == device
            for entity in entities
        )
        == 1,
        "The disposable attachment changed.",
    )
    return device


def checked_detach(backing):
    entities = attachment_entities(backing)
    if entities is None:
        require(mount.stat().st_dev == host_dev, "The fixture mountpoint has an unknown attachment.")
        return
    mountpoints = {entity["mount-point"] for entity in entities if "mount-point" in entity}
    require(mountpoints <= {str(mount)}, "The disposable image has an unexpected mountpoint.")
    if mount.stat().st_dev != host_dev:
        device = checked_attachment(backing)
    else:
        disks = [
            entity["dev-entry"]
            for entity in entities
            if entity.get("content-hint") == "GUID_partition_scheme"
            and re.fullmatch(r"/dev/disk\d+", entity.get("dev-entry", ""))
        ]
        require(not mountpoints and len(disks) == 1, "Cannot identify the unmounted disposable image.")
        device = disks[0]
    run([hdiutil, "detach", device])
    require(
        mount.stat().st_dev == host_dev and attachment_entities(backing) is None,
        "The fixture did not detach.",
    )


def save(rows, metadata, report_path):
    with tempfile.NamedTemporaryFile(mode="w", dir=base, prefix=".report-", delete=False) as stage:
        json.dump({"details": metadata, "results": rows}, stage, indent=2)
    Path(stage.name).replace(report_path)


developer = Path(run(["/usr/bin/xcode-select", "--print-path"]).stdout.decode().strip()).resolve(strict=True)


def xcrun(*args):
    return Path(run(["/usr/bin/xcrun", *args]).stdout.decode().strip()).resolve(strict=True)


sdk = xcrun("--sdk", "macosx", "--show-sdk-path")
clang = xcrun("--sdk", "macosx", "--find", "clang")
choose_git = xcrun("--find", "git")
choose_make = xcrun("--find", "make")
require(
    choose_git.is_relative_to(developer) and choose_make.is_relative_to(developer),
    "Expected selected developer Git and Make.",
)
checked = base / "checked"
checked.mkdir(mode=0o700, exist_ok=True)
if not (checked / "git").exists():
    shutil.copy2(choose_git, checked / "git")
require(
    hashlib.sha256(choose_git.read_bytes()).digest()
    == hashlib.sha256((checked / "git").read_bytes()).digest(),
    "The disposable Git executable changed.",
)
for name, path in [
    ("node", node),
    ("pnpm", corepack / "v1/pnpm/9.12.3/bin/pnpm.cjs"),
    ("yarn", packages / "node_modules/yarn/bin/yarn.js"),
    ("npm", official / "lib/node_modules/npm/bin/npm-cli.js"),
    ("bun", packages / "node_modules/@oven/bun-darwin-aarch64/bin/bun"),
    ("go", go / "bin/go"),
    ("cargo", rust / "bin/cargo"),
    ("rustc", rust / "bin/rustc"),
    ("rustdoc", rust / "bin/rustdoc"),
    ("cargo-clippy", rust / "bin/cargo-clippy"),
    ("clippy-driver", rust / "bin/clippy-driver"),
    ("clang", clang),
    ("cc", clang),
    ("make", choose_make),
    ("git", checked / "git"),
]:
    link(name, path)
for name in ["pytest", "ruff", "mypy", "python"]:
    link(name, python / "bin" / name)
if not image.exists():
    run(
        [
            hdiutil,
            "create",
            "-size",
            "1536m",
            "-fs",
            "APFS",
            "-type",
            "SPARSE",
            "-volname",
            "RelaviumWorkloadCohort",
            image,
        ]
    )
backing = image.lstat()
if (
    not stat.S_ISREG(backing.st_mode)
    or backing.st_uid != os.getuid()
    or backing.st_dev != host_dev
    or backing.st_nlink != 1
):
    raise RuntimeError("The disposable backing image identity is not local.")
metadata = {
    "architecture": os.uname().machine,
    "kernel": os.uname().release,
    "build": run(["/usr/bin/sw_vers", "-buildVersion"]).stdout.decode().strip(),
    "base": base.name,
    "node": "22.23.1",
    "source": "fixed synthetic Unit 8 fixture",
    "sourceWorkspace": "fresh fixture on separate managed APFS volume",
    "fixtureRuntime": "known read-only package/toolchain paths; disposable profile",
    "note": "Fixture-only runtime admission and checked text publication. Production admission and recovery are outside this cohort.",
}

require(
    not mount.is_symlink()
    and mount.stat().st_dev == host_dev
    and not any(mount.iterdir())
    and attachment_entities(backing) is None,
    "The disposable mountpoint is already in use.",
)
mounted_fd = None
try:
    run(
        [
            hdiutil,
            "attach",
            "-nobrowse",
            "-noautoopen",
            "-owners",
            "on",
            "-mountpoint",
            mount,
            image,
        ]
    )
    require(mount.stat().st_dev != host_dev, "Expected an attached project volume.")
    attachment_device = checked_attachment(backing)
    mounted_fd = os.open(mount, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    mounted = os.fstat(mounted_fd)
    mount_identity = (mounted.st_dev, mounted.st_ino)

    def verify_mount():
        visible = mount.lstat()
        pinned = os.fstat(mounted_fd)
        require(
            stat.S_ISDIR(visible.st_mode)
            and visible.st_dev != host_dev
            and (visible.st_dev, visible.st_ino) == mount_identity
            and (pinned.st_dev, pinned.st_ino) == mount_identity,
            "The disposable fixture mount changed.",
        )

    verify_mount()
    project = mount / "view"
    seed = mount / "source"
    scratch = mount / "scratch"
    publications = mount / "checked-publications"
    for directory in [seed, project, scratch, publications]:
        if directory.exists():
            own = directory.lstat()
            if not stat.S_ISDIR(own.st_mode) or own.st_dev != mount.stat().st_dev:
                raise RuntimeError("Unexpected path in the disposable fixture image.")
            shutil.rmtree(directory)
    persistent = mount / "cohort-caches"
    persistent.mkdir(exist_ok=True)
    for lane in ["direct", "confined"]:
        (persistent / lane).mkdir(exist_ok=True)
    expected_outputs = {
        "V02": "out.txt",
        "V16": "Cargo.lock",
        "V17": "Cargo.lock",
    }
    prefix = repo / "node_modules/.pnpm"
    cli_modules = repo / "apps/cli/node_modules"
    assert prefix.is_dir() and cli_modules.is_dir()
    runtime_roots = [
        official,
        packages,
        python,
        python_dist,
        corepack,
        go,
        rust,
        developer,
        binary,
        checked,
        prefix,
    ]
    read_paths = [cli_modules / "@types", *runtime_roots]
    exec_paths = [*runtime_roots]
    ancestor_set = {mount, mount / "bench"}
    for folder in read_paths + [sdk]:
        ancestor_set.update(folder.parents)
    # Apple Developer Tools and package runtimes are admitted in the disposable
    # probe by known install root. The production runtime verifier is a separate gate.
    env_base = {
        "PATH": str(binary) + ":" + str(clang.parent) + ":/usr/bin:/bin",
        "LANG": "C",
        "CI": "1",
        "NO_COLOR": "1",
        "PYTEST_DISABLE_PLUGIN_AUTOLOAD": "1",
        "PYTHONNOUSERSITE": "1",
        "COREPACK_ENABLE_NETWORK": "0",
        "COREPACK_HOME": str(corepack),
        "RUSTC": str(rust / "bin/rustc"),
        "RUSTC_WRAPPER": "",
        "CARGO_NET_OFFLINE": "true",
        "GOROOT": str(go),
        "GOPROXY": "off",
        "GOTOOLCHAIN": "local",
        "GOTELEMETRY": "off",
        "CGO_ENABLED": "0",
        "SDKROOT": str(sdk),
        "CC": str(clang),
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": "/dev/null",
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_OPTIONAL_LOCKS": "0",
        "npm_config_offline": "true",
        "npm_config_audit": "false",
        "npm_config_fund": "false",
        "npm_config_update_notifier": "false",
        "NO_UPDATE_NOTIFIER": "1",
    }
    common_read = [
        "/dev/null",
        "/dev/random",
        "/dev/urandom",
        "/System/Library/OpenSSL/openssl.cnf",
        "/etc/gitattributes",
        "/private/etc/gitattributes",
        "/etc/hosts",
        "/private/etc/hosts",
        "/private/var/select/sh",
        "/var/select/sh",
        "/var/select/developer_dir",
        "/private/var/select/developer_dir",
        "/private/var/db/xcode_select_link",
        "/var/db/xcode_select_link",
        "/etc/ssl/openssl.cnf",
        "/private/etc/ssl/openssl.cnf",
        str(developer / "usr/share/git-core/gitattributes"),
    ]
    common_read += ["/usr/bin/sed", "/usr/bin/dirname", "/usr/bin/uname"]
    ancestor_set.add(Path("/usr/bin"))
    exact_exec = [
        "/bin/sh",
        "/bin/bash",
        "/usr/bin/env",
        "/usr/bin/true",
        "/usr/bin/ld",
        "/usr/bin/dsymutil",
        "/usr/bin/ar",
        "/usr/bin/as",
        "/usr/bin/ranlib",
        "/usr/bin/sed",
        "/usr/bin/dirname",
        "/usr/bin/uname",
        "/usr/bin/xcrun",
        "/usr/bin/xcode-select",
    ]
    policy = """(version 1)
(deny default)
(allow process-exec* EXECROOTS EXECFIXED (subpath (param "WORKSPACE")) (subpath (param "SCRATCH")))
(allow process-fork)
(allow signal (target same-sandbox))
(allow file-read-data (literal "/"))
(allow file-read* READROOTS READFIXED (subpath (param "WORKSPACE")) (subpath (param "SCRATCH")) (subpath (param "CACHE_ROOT"))
  (subpath "/usr/lib") (subpath "/System/Library/Frameworks") (subpath "/System/Library/PrivateFrameworks"))
(allow file-write* (subpath (param "WORKSPACE")) (subpath (param "SCRATCH")) (subpath (param "CACHE_ROOT")) (literal "/dev/null"))
(allow file-read-metadata ANCESTORS (literal "/etc") (literal "/private/etc")
  (literal "/var") (literal "/var/select") (literal "/private/var/select") (literal "/private/var/db")
  (literal "/etc/ssl") (literal "/private/etc/ssl"))
(allow sysctl-read (sysctl-name "kern.osrelease" "kern.ostype" "kern.osversion" "kern.osproductversion"
  "kern.version" "kern.hostname" "kern.boottime" "kern.argmax" "kern.maxfilesperproc") (sysctl-name-regex "^hw[.]"))
(deny network* file-link)
"""
    for key, paths, operator in [
        ("EXECROOTS", exec_paths, "subpath"),
        ("EXECFIXED", exact_exec, "literal"),
        ("READROOTS", read_paths, "subpath"),
        ("READFIXED", common_read, "literal"),
        ("ANCESTORS", sorted(ancestor_set), "literal"),
    ]:
        policy = policy.replace(key, sb_literals(paths, operator))
    policy_file = base / "corpus.sb"
    with policy_file.open("x", encoding="utf-8") as profile:
        profile.write(policy)

    # These are ordinary files created here, outside and inside the admitted path.
    # They establish the basic boundary without opening operator files.
    outside = base / "ordinary-host-control.txt"
    if not outside.exists():
        with outside.open("x") as control:
            control.write("ordinary outside fixture")
    require(
        outside.is_file() and not outside.is_symlink(),
        "Expected the ordinary host fixture.",
    )
    project.mkdir()
    scratch.mkdir()
    inside = project / "ordinary.txt"
    inside.write_text("ordinary inside fixture")
    require(
        outside.stat().st_dev != inside.stat().st_dev,
        "The fixture files share a volume.",
    )
    try:
        os.link(outside, project / "ordinary-host-link")
    except OSError as error:
        require(error.errno == errno.EXDEV, "Unexpected result from the hard-link control.")
    else:
        raise RuntimeError("The host fixture hard link crossed the volume boundary.")
    require(
        libsystem.clonefile(os.fsencode(outside), os.fsencode(project / "ordinary-host-clone"), 0) != 0
        and ctypes.get_errno() == errno.EXDEV,
        "The host fixture clone crossed the volume boundary.",
    )
    read_control = """const fs = require('node:fs');
      try { process.stdout.write(fs.readFileSync(process.argv[1], 'utf8')); }
      catch (error) { if (error.code === 'EPERM' || error.code === 'EACCES') process.stdout.write('denied');
      else throw error; }"""
    require(
        run([node, "-e", read_control, outside], cwd=project, env=env_base).stdout
        == b"ordinary outside fixture",
        "The direct read control did not complete.",
    )
    wrapper = [
        "/usr/bin/sandbox-exec",
        "-D",
        "WORKSPACE=" + str(project),
        "-D",
        "SCRATCH=" + str(scratch),
        "-D",
        "CACHE_ROOT=" + str(persistent / "confined"),
        "-f",
        str(policy_file),
    ]
    require(
        run([*wrapper, node, "-e", read_control, inside], cwd=project, env=env_base).stdout
        == b"ordinary inside fixture",
        "The confined read control did not complete.",
    )
    require(
        run([*wrapper, node, "-e", read_control, outside], cwd=project, env=env_base).stdout == b"denied",
        "The controlled outside read was admitted.",
    )
    metadata["ordinaryBoundary"] = {
        "outsideReadDenied": True,
        "crossVolumeLinkAndClone": "EXDEV",
    }
    shutil.rmtree(project)
    shutil.rmtree(scratch)

    def run_cohort(repetition):
        rows = []
        meta = {**metadata, "cohort": repetition + 1, "cacheState": "fresh" if repetition == 0 else "reused"}
        report_path = base / f"report-{repetition + 1:02d}.json"
        verify_mount()
        publications.mkdir()
        for index, case in enumerate(workloads):
            variant = case["id"]
            seed.mkdir()
            for name, data in case.get("files", {}).items():
                dest = seed / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(data)
            if variant in ["V18", "V19", "V20"]:
                git = [checked / "git"]
                git_env = {
                    **env_base,
                    "HOME": str(home),
                    "TMPDIR": str(base),
                    "GIT_AUTHOR_DATE": "2000-01-01T00:00:00Z",
                    "GIT_COMMITTER_DATE": "2000-01-01T00:00:00Z",
                }
                run([*git, "init", "--quiet", "--template="], cwd=seed, env=git_env)
                run([*git, "add", "--", "fixture.c"], cwd=seed, env=git_env)
                run(
                    [
                        *git,
                        "-c",
                        "user.name=Fixture",
                        "-c",
                        "user.email=fixture@example.invalid",
                        "commit",
                        "--quiet",
                        "-m",
                        "fixture",
                    ],
                    cwd=seed,
                    env=git_env,
                )
            modules = case.get("modules")
            if modules is not None:
                (seed / "node_modules").mkdir()
                picks = (
                    [".bin", "vitest", "typescript", "eslint", "@types"]
                    if modules == "cli"
                    else [".bin", "jest"]
                )
                resolver = cli_modules if modules == "cli" else packages / "node_modules"
                for name in picks:
                    if name == ".bin" and modules == "cli":
                        dest = seed / "node_modules/.bin"
                        dest.mkdir()
                        for prog, location in [
                            ("vitest", "vitest/vitest.mjs"),
                            ("eslint", "eslint/bin/eslint.js"),
                            ("tsc", "typescript/bin/tsc"),
                        ]:
                            (dest / prog).symlink_to((resolver / location).resolve(strict=True))
                    else:
                        (seed / "node_modules" / name).symlink_to((resolver / name).resolve(strict=True))
            runtime = case["program"]
            if variant in ["V01", "V02", "V03"]:
                runtime = "node"
            sample = {}
            output_name = expected_outputs.get(variant)
            output_bytes = {}
            order = ["direct", "confined"] if (index + repetition + flip) % 2 == 0 else ["confined", "direct"]
            for lane in order:
                verify_mount()
                scratch.mkdir()
                (scratch / "home").mkdir()
                (scratch / "tmp").mkdir()
                (scratch / "go").mkdir()
                (scratch / "cargo").mkdir()
                (scratch / "cache").mkdir()
                env = {
                    **env_base,
                    "HOME": str(scratch / "home"),
                    "TMPDIR": str(scratch / "tmp"),
                    "CARGO_HOME": str(scratch / "cargo"),
                    "GOCACHE": str(persistent / lane),
                    "CARGO_INCREMENTAL": "0",
                    "XDG_CACHE_HOME": str(scratch / "cache"),
                    "npm_config_cache": str(scratch / "cache/npm"),
                    "CARGO_TARGET_DIR": str(scratch / "cargo-target"),
                    "PYTHONDONTWRITEBYTECODE": "1",
                    "PYTEST_ADDOPTS": "-o cache_dir=" + str(scratch / "cache/pytest"),
                    "MYPY_CACHE_DIR": str(scratch / "cache/mypy"),
                    "RUFF_CACHE_DIR": str(scratch / "cache/ruff"),
                }
                staged = time.monotonic_ns()
                shutil.copytree(seed, project, symlinks=True, copy_function=clone_fixture_file)
                staging = (time.monotonic_ns() - staged) / 1e6
                before = inventory(project)
                canonical_executable = (binary / runtime).resolve(strict=True)
                argv = [str(canonical_executable), *case["args"]]
                if variant in ["V11", "V13"]:
                    env["PYTHONPATH"] = str(site_packages)
                    argv = [
                        str((python / "bin/python").resolve(strict=True)),
                        "-m",
                        runtime,
                        *case["args"],
                    ]
                if lane == "confined":
                    argv = [
                        "/usr/bin/sandbox-exec",
                        "-D",
                        "WORKSPACE=" + str(project),
                        "-D",
                        "SCRATCH=" + str(scratch),
                        "-D",
                        "CACHE_ROOT=" + str(persistent / lane),
                        "-f",
                        str(policy_file),
                        *argv,
                    ]
                verify_mount()
                launch = time.monotonic_ns()
                try:
                    child = run(argv, cwd=project, env=env, check=False, timeout=70)
                    elapsed = (time.monotonic_ns() - launch) / 1e6
                    sample[lane] = {
                        "exit": child.returncode,
                        "stdout": normalize(child.stdout),
                        "stderr": normalize(child.stderr),
                        "commandsMs": elapsed,
                        "stagingMs": staging,
                    }
                except subprocess.TimeoutExpired:
                    sample[lane] = {
                        "exit": None,
                        "stdout": "",
                        "stderr": "fixture timeout",
                        "commandsMs": 70000,
                        "stagingMs": staging,
                    }
                verify_mount()
                observed = effects(before, inventory(project))
                sample[lane].update(observed)
                if output_name in observed["created"] and sample[lane]["exit"] == 0:
                    output_bytes[lane] = bounded_text_output(project / output_name, mounted.st_dev)
                if lane == "confined" and sample[lane]["exit"] == 0:
                    eligible, private = [], []
                    blocked = sorted(set(observed["removed"] + observed["changed"]))
                    for directory in observed["newDirectories"]:
                        if not (
                            directory == "node_modules/.vite"
                            or directory.startswith("node_modules/.vite/")
                            or directory == "node_modules/.cache"
                            or directory.startswith("node_modules/.cache/")
                        ):
                            blocked.append(directory)
                    for created in observed["created"]:
                        if created.startswith(("node_modules/.vite/", "node_modules/.cache/")) or (
                            variant == "V05" and created == ".eslintcache"
                        ):
                            private.append(created)
                            continue
                        if created == output_name and output_bytes.get(lane) is not None:
                            eligible.append(created)
                        else:
                            blocked.append(created)
                    sample[lane]["outputPlan"] = {
                        "eligibleRegularText": eligible,
                        "unsupported": blocked,
                        "privateCaches": private,
                        "disposition": "refused-unsupported-publication" if blocked else "checked-text-only",
                    }
                shutil.rmtree(project)
                shutil.rmtree(scratch)
                if lane == "confined":
                    sample[lane]["stagedWindowMs"] = (time.monotonic_ns() - staged) / 1e6
            shutil.rmtree(seed)
            a, b = sample["direct"], sample["confined"]
            matched = a["exit"] == b["exit"] == 0 and all(
                a[key] == b[key]
                for key in ["stdout", "stderr", "created", "newDirectories", "removed", "changed"]
            )
            if output_name is not None:
                raw = output_bytes.get("confined")
                byte_match = raw is not None and raw == output_bytes.get("direct")
                b["checkedTextMatchesDirect"] = byte_match
                matched = matched and byte_match
                if matched and not b["outputPlan"]["unsupported"]:
                    parcel_started = time.monotonic_ns()
                    parcel = publications / variant
                    (parcel / "view").mkdir(parents=True)
                    (parcel / "checkout").mkdir()
                    (parcel / "view" / output_name).write_bytes(raw)
                    b["stagedWindowMs"] += (time.monotonic_ns() - parcel_started) / 1e6
            row = {
                "id": variant,
                "program": runtime,
                "matches": matched,
                "direct": a,
                "confined": b,
            }
            rows.append(row)
            save(rows, meta, report_path)
            print(
                json.dumps(
                    {
                        "id": variant,
                        "matches": matched,
                        "direct": a["exit"],
                        "confined": b["exit"],
                        "explanation": None if matched else (b["stderr"] or b["stdout"] or a["stderr"])[:450],
                    }
                ),
                flush=True,
            )
        print(
            json.dumps(
                {
                    "matched": sum(row["matches"] for row in rows),
                    "total": len(rows),
                    "publicationEligibleCount": sum(
                        r["matches"] and not r["confined"].get("outputPlan", {}).get("unsupported")
                        for r in rows
                    ),
                    "directMs": sum(r["direct"]["commandsMs"] for r in rows),
                    "confinedMs": sum(r["confined"]["stagedWindowMs"] for r in rows),
                }
            ),
            flush=True,
        )
        verify_mount()
        require(
            set(directory.name for directory in publications.iterdir()) == set(expected_outputs),
            "The checked publication rows diverged; inspect the report.",
        )
        publish_env = {
            **system,
            "PATH": f"{node.parent}:{system['PATH']}",
            "RELAVIUM_MACOS_CORPUS_PUBLICATION": str(base),
            "RELAVIUM_MACOS_CORPUS_MOUNT": f"{mounted.st_dev}:{mounted.st_ino}:{attachment_device}",
        }
        witnessed = run(
            [
                node,
                corepack / "v1/pnpm/9.12.3/bin/pnpm.cjs",
                "--filter",
                "relavium",
                "exec",
                "vitest",
                "run",
                "src/engine/tool-host/confinement/macos-project-volume-corpus.evidence.test.ts",
            ],
            cwd=repo,
            env=publish_env,
            timeout=45,
            check=False,
        )
        if witnessed.returncode != 0:
            print(witnessed.stdout.decode(errors="replace"))
            print(witnessed.stderr.decode(errors="replace"))
            raise RuntimeError("Native publication evidence fixture failed")
        marker = "RELAVIUM_MACOS_CORPUS_PUBLISH_RESULT "
        line = next(row for row in witnessed.stdout.decode().splitlines() if row.startswith(marker))
        publication = json.loads(line[len(marker) :])
        assert set(publication) == set(expected_outputs)
        direct_ms = sum(row["direct"]["commandsMs"] for row in rows)
        confined_ms = sum(row["confined"]["stagedWindowMs"] for row in rows)
        summary = {
            "checkedPublicationMs": publication,
            "stagedAndCheckedPublicationMs": confined_ms + sum(publication.values()),
            "directRunMs": direct_ms,
            "verifyLoopLimitMs": direct_ms * 1.05 + 300,
        }
        meta["nativePublication"] = summary
        save(rows, meta, report_path)
        print(json.dumps(summary), flush=True)
        verify_mount()
        shutil.rmtree(publications)
        require(all(row["matches"] for row in rows), "A workload pair diverged; inspect the report.")

    for repetition in range(2):
        run_cohort(repetition)
finally:
    primary = sys.exception()
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    cleanup = []
    if mounted_fd is not None:
        try:
            os.close(mounted_fd)
        except OSError as error:
            cleanup.append(error)
    try:
        checked_detach(backing)
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        cleanup.append(error)
    if cleanup:
        failures = cleanup if primary is None else [primary, *cleanup]
        raise BaseExceptionGroup("Managed corpus fixture cleanup failed.", failures)
