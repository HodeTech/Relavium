#!/usr/bin/env python3
"""Run the opt-in ADR-0177 compatibility and publication controls on a disposable image."""

import ctypes
from contextlib import ExitStack, contextmanager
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
import socket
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
    # The scratch directory has to be owned by the operator, private and empty before use.
    base.parent != Path("/private/tmp")  # NOSONAR S5443: validate the private mktemp child below.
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
node_release_hash = "2e3f1286a7eb3736346ed1803e458a0ff909e2b2d5bc746144dcb76970e9b99d"
packages = base / "packages"
python = base / "python"
corepack = base / "corepack"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


class UnverifiedFixtureGroup(RuntimeError):
    pass


def signal_group(child, sig):
    try:
        os.killpg(child.pid, sig)
    except ProcessLookupError:
        return False
    return True


def drain_group(child):
    deadline = time.monotonic() + 5
    while signal_group(child, 0):
        if time.monotonic() >= deadline:
            raise UnverifiedFixtureGroup("The fixture command group did not exit.")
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
            try:
                signal_group(child, signal.SIGKILL)
                child.communicate(timeout=5)
                drain_group(child)
            except (OSError, subprocess.TimeoutExpired) as error:
                raise UnverifiedFixtureGroup("The timed-out fixture group could not be drained.") from error
            raise
        try:
            if signal_group(child, signal.SIGKILL):
                drain_group(child)
                raise RuntimeError(f"Fixture command left a running child: {Path(command[0]).name}")
        except OSError as error:
            raise UnverifiedFixtureGroup("The fixture group could not be checked after close.") from error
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
        hashlib.sha256(node.read_bytes()).hexdigest() == node_release_hash,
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
const directory='apps/cli/src/engine/tool-host/confinement/';
function fixture(name) {
  const compiled = ts.transpileModule(readFileSync(directory+name,'utf8'), {
    compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}
  }).outputText;
  return import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
}
const {macosWorkloads,macosLauncherWorkloads,macosMakeFixture}=await fixture('macos-workload-fixtures.test-support.ts');
const {OPERATOR_CREDENTIAL_DIRECTORIES,OPERATOR_CREDENTIAL_FILES}=await fixture('operator-protected-paths.ts');
process.stdout.write(JSON.stringify({
  workloads: [...macosWorkloads,...macosLauncherWorkloads.map(row => ({...row,files:macosMakeFixture}))],
  directories: OPERATOR_CREDENTIAL_DIRECTORIES,
  files: OPERATOR_CREDENTIAL_FILES
}));
"""
fixtures = json.loads(run([node, "--input-type=module", "-e", fixture_entry], cwd=repo).stdout)
workloads = fixtures["workloads"]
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


def fail_inventory(error):
    raise error


def inventory(directory):
    entries = {}
    for start, dirs, files in os.walk(directory, onerror=fail_inventory, followlinks=False):
        for item in dirs + files:
            path = Path(start) / item
            file = path.lstat()
            identity = (file.st_dev, file.st_ino, file.st_mode, file.st_uid, file.st_gid, file.st_flags)
            if not stat.S_ISDIR(file.st_mode):
                identity += (file.st_size, file.st_mtime_ns, file.st_ctime_ns, file.st_nlink)
            entries[path.relative_to(directory).as_posix()] = identity
            require(len(entries) <= 8192, "A workload fixture exceeded the inventory bound.")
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


directory_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC


def binding(info):
    return (
        info.st_dev,
        info.st_ino,
        info.st_birthtime,
        info.st_uid,
        info.st_gid,
        info.st_mode,
        info.st_flags,
    )


def protected_route_lease(root_fd, stack):
    root = os.fstat(root_fd)
    require(root.st_dev == host_dev, "The protected fixture root is on the managed filesystem.")
    entries = {}
    parents = {"": root_fd}
    for routes, is_directory in [(fixtures["directories"], True), (fixtures["files"], False)]:
        for route in routes:
            parts = route.split("/")
            require(
                all(part and part not in [".", ".."] for part in parts), "Invalid protected fixture route."
            )
            for index, name in enumerate(parts):
                key = "/".join(parts[: index + 1])
                if key in entries:
                    if entries[key][2] is None:
                        break
                    continue
                parent = parents["/".join(parts[:index])]
                try:
                    info = os.stat(name, dir_fd=parent, follow_symlinks=False)
                except FileNotFoundError:
                    entries[key] = (parent, name, None)
                    break
                leaf = index == len(parts) - 1
                directory = not leaf or is_directory
                require(
                    info.st_dev == host_dev
                    and (stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)),
                    "A protected fixture route has an unexpected filesystem or entry type.",
                )
                entries[key] = (parent, name, binding(info))
                if not leaf:
                    require(len(parents) < 128, "Too many protected fixture directories.")
                    child = os.open(name, directory_flags, dir_fd=parent)
                    stack.callback(os.close, child)
                    require(binding(os.fstat(child)) == entries[key][2], "A protected parent changed.")
                    parents[key] = child

    def verify():
        for parent, name, expected in entries.values():
            try:
                current = binding(os.stat(name, dir_fd=parent, follow_symlinks=False))
            except FileNotFoundError:
                current = None
            require(current == expected, "A protected fixture route changed.")

    verify()
    return {key: entry[2] for key, entry in entries.items()}, verify


def cli_dependency_roots(modules, store, initial):
    pending = [(modules / name).resolve(strict=True) for name in initial]
    store = store.resolve(strict=True)
    roots = set()
    aliases = set()
    visited_groups = set()
    while pending:
        package = pending.pop()
        if package in roots:
            continue
        require(package.is_relative_to(store) and package.is_dir(), "A CLI package leaves the fixture store.")
        parts = package.relative_to(store).parts
        require(
            len(parts) in [3, 4] and parts[1] == "node_modules", "An unknown CLI package layout was found."
        )
        roots.add(package)
        require(len(roots) <= 512, "The fixture CLI dependency closure is too large.")
        group = store.joinpath(*parts[:2])
        if group in visited_groups:
            continue
        visited_groups.add(group)
        for entry in group.iterdir():
            if entry.name == ".bin":
                continue
            candidates = entry.iterdir() if entry.name.startswith("@") and not entry.is_symlink() else [entry]
            for candidate in candidates:
                if candidate.is_symlink():
                    aliases.add(candidate)
                    require(len(aliases) <= 2048, "The fixture CLI dependency routes are too numerous.")
                    pending.append(candidate.resolve(strict=True))
                elif candidate.is_dir():
                    pending.append(candidate.resolve(strict=True))
    return sorted(roots), sorted(aliases)


@contextmanager
def managed_host(mounted, attachment_device, environment, custody):
    endpoint = base / "worker.sock"
    (base / "cohort-recipe.json").write_text(json.dumps({"env": environment, "nodeHash": node_release_hash}))
    launch = [
        node,
        corepack / "v1/pnpm/9.12.3/bin/pnpm.cjs",
        "--filter",
        "relavium",
        "exec",
        "vitest",
        "run",
        "src/engine/tool-host/confinement/macos-project-volume-corpus.evidence.test.ts",
    ]
    host_env = {
        **system,
        "PATH": f"{node.parent}:{system['PATH']}",
        "RELAVIUM_MACOS_CORPUS_PUBLICATION": str(base),
        "RELAVIUM_MACOS_CORPUS_MOUNT": f"{mounted.st_dev}:{mounted.st_ino}:{attachment_device}",
    }
    log = base / "host-test.log"
    with log.open("x") as output:
        worker = subprocess.Popen(
            launch, cwd=repo, env=host_env, stdout=output, stderr=subprocess.STDOUT, start_new_session=True
        )
        connected = False
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as peer:
                peer.settimeout(80)
                expires = time.monotonic() + 40
                while True:
                    require(worker.poll() is None, f"The managed fixture host exited. See {log}.")
                    require(time.monotonic() < expires, f"The managed fixture host did not start. See {log}.")
                    try:
                        peer.connect(str(endpoint))
                        connected = True
                        custody["detachSafe"] = False
                        break
                    except (FileNotFoundError, ConnectionRefusedError):
                        time.sleep(0.04)
                with peer.makefile("rb") as channel:

                    def request(action, variant, view):
                        peer.sendall(
                            (json.dumps({"action": action, "id": variant, "view": view}) + "\n").encode()
                        )
                        line = channel.readline(512 * 1024)
                        require(line.endswith(b"\n"), "The managed fixture host reply is incomplete.")
                        response = json.loads(line)
                        require(
                            "result" in response,
                            f"Managed host {action} refused {variant}: {response.get('error')}",
                        )
                        return response["result"]

                    yield request
        finally:
            try:
                worker.wait(timeout=15)
            except subprocess.TimeoutExpired:
                if not connected:
                    signal_group(worker, signal.SIGKILL)
                    worker.wait(timeout=5)
                else:
                    raise RuntimeError(f"The fixture host has not released command custody. See {log}.")
            if connected:
                acknowledgment = base / "worker-released"
                custody["detachSafe"] = (
                    worker.returncode == 0
                    and acknowledgment.is_file()
                    and not acknowledgment.is_symlink()
                    and acknowledgment.stat().st_size == 9
                    and acknowledgment.read_bytes() == b"released\n"
                )
        require(
            worker.returncode == 0 and custody["detachSafe"], f"The managed fixture host failed. See {log}."
        )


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
custody = {"detachSafe": True, "directSafe": True}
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
    ]
    cli_programs = {"V04": ["vitest"], "V05": ["eslint"], "V06": ["typescript", "@types/node"]}
    metadata["scopedCliRuntime"] = {}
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
(deny file-write* (subpath (string-append (param "WORKSPACE") "/.git"))
  (subpath (string-append (param "WORKSPACE") "/.relavium"))
  (subpath (string-append (param "WORKSPACE") "/.agents/skills"))
  (literal (string-append (param "WORKSPACE") "/AGENTS.md")))
(allow file-read-metadata ANCESTORS (literal "/etc") (literal "/private/etc")
  (literal "/var") (literal "/var/select") (literal "/private/var/select") (literal "/private/var/db")
  (literal "/etc/ssl") (literal "/private/etc/ssl"))
(allow sysctl-read (sysctl-name "kern.osrelease" "kern.ostype" "kern.osversion" "kern.osproductversion"
  "kern.version" "kern.hostname" "kern.boottime" "kern.argmax" "kern.maxfilesperproc") (sysctl-name-regex "^hw[.]"))
(deny network* file-link)
"""

    def write_policy(path, roots, explicit_reads=()):
        text = policy
        ancestors = {mount, mount / "bench", Path("/usr/bin")}
        for folder in [*roots, *explicit_reads, sdk]:
            ancestors.update(folder.parents)
        for key, paths, operator in [
            ("EXECROOTS", roots, "subpath"),
            ("EXECFIXED", exact_exec, "literal"),
            ("READROOTS", roots, "subpath"),
            ("READFIXED", [*common_read, *explicit_reads], "literal"),
            ("ANCESTORS", sorted(ancestors), "literal"),
        ]:
            text = text.replace(key, sb_literals(paths, operator))
        with path.open("x", encoding="utf-8") as profile:
            profile.write(text)

    policy_file = base / "corpus.sb"
    write_policy(policy_file, runtime_roots)
    policy_files = [policy_file]
    for variant, programs in cli_programs.items():
        cli_roots, cli_aliases = cli_dependency_roots(cli_modules, prefix, programs)
        cli_policy = base / f"corpus-{variant}.sb"
        write_policy(cli_policy, [*runtime_roots, *cli_roots], cli_aliases)
        policy_files.append(cli_policy)
        metadata["scopedCliRuntime"][variant] = {"roots": len(cli_roots), "aliases": len(cli_aliases)}
    run(
        [
            "/usr/bin/clang",
            "-O2",
            "-Wall",
            "-Wextra",
            "-Werror",
            repo / "tools/confinement-spike/macos-project-admission.c",
            "-o",
            base / "observe-output",
        ]
    )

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

    protected = base / "protected-host"
    empty_protected = base / "absent-host"
    protected.mkdir(mode=0o700)
    empty_protected.mkdir(mode=0o700)
    protected_files = []
    for route in fixtures["directories"]:
        directory = protected / route
        directory.mkdir(parents=True, exist_ok=True)
        protected_files.append(directory / "ordinary-fixture.txt")
    for route in fixtures["files"]:
        path = protected / route
        path.parent.mkdir(parents=True, exist_ok=True)
        protected_files.append(path)
    for path in protected_files:
        path.write_text("ordinary host fixture")
    absent_files = [empty_protected / path.relative_to(protected) for path in protected_files]
    protected_fd = os.open(protected, directory_flags)
    empty_fd = os.open(empty_protected, directory_flags)
    leases = ExitStack()
    try:
        protected_root = binding(os.fstat(protected_fd))
        empty_root = binding(os.fstat(empty_fd))
        expected_protected, verify_present = protected_route_lease(protected_fd, leases)
        expected_missing, verify_missing = protected_route_lease(empty_fd, leases)
        try:
            protected_route_lease(mounted_fd, leases)
        except RuntimeError as error:
            require("managed filesystem" in str(error), "Unexpected result from the same-volume control.")
        else:
            raise RuntimeError("A same-volume protected fixture was accepted.")
        require(
            all(
                expected_protected[route] is not None for route in fixtures["files"] + fixtures["directories"]
            ),
            "A protected fixture route was not observed.",
        )
        require(
            not any(value is not None for value in expected_missing.values()),
            "The empty host fixture changed.",
        )

        project.mkdir()
        scratch.mkdir()
        paths = [*protected_files, *absent_files]
        batch_read = """const fs = require('node:fs');
          process.stdout.write(JSON.stringify(process.argv.slice(1).map(path => {
            try { fs.readFileSync(path); return 'readable'; }
            catch (error) { if (error.code === 'ENOENT') return 'absent';
              if (error.code === 'EACCES' || error.code === 'EPERM') return 'denied';
              throw error; }
          })));"""
        direct_reads = json.loads(run([node, "-e", batch_read, *paths], env=env_base).stdout)
        require(
            direct_reads == ["readable"] * len(protected_files) + ["absent"] * len(absent_files),
            "The protected fixture direct controls did not establish presence and absence.",
        )
        for selected_policy in policy_files:
            confined_reads = json.loads(
                run([*wrapper[:-1], selected_policy, node, "-e", batch_read, *paths], env=env_base).stdout
            )
            require(
                confined_reads[: len(protected_files)] == ["denied"] * len(protected_files)
                and all(result in ["denied", "absent"] for result in confined_reads[len(protected_files) :]),
                "The confined command did not preserve the protected fixture.",
            )
        shutil.rmtree(project)
        shutil.rmtree(scratch)

        def verify_protected():
            require(
                binding(protected.lstat()) == protected_root
                and binding(empty_protected.lstat()) == empty_root,
                "A protected fixture root was replaced.",
            )
            verify_present()
            verify_missing()

        metadata["protectedRoutes"] = {
            "presentDenied": len(protected_files),
            "absentUnreadable": len(absent_files),
            "sameDeviceRefused": True,
            "profiles": len(policy_files),
        }

        def prepare_seed(location, case):
            location.mkdir()
            for name, data in case.get("files", {}).items():
                dest = location / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(data)
            if case["id"] in ["V18", "V19", "V20"]:
                git = [checked / "git"]
                git_env = {
                    **env_base,
                    "HOME": str(home),
                    "TMPDIR": str(base),
                    "GIT_AUTHOR_DATE": "2000-01-01T00:00:00Z",
                    "GIT_COMMITTER_DATE": "2000-01-01T00:00:00Z",
                }
                run([*git, "init", "--quiet", "--template="], cwd=location, env=git_env)
                run([*git, "add", "--", "fixture.c"], cwd=location, env=git_env)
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
                    cwd=location,
                    env=git_env,
                )
            modules = case.get("modules")
            if modules is None:
                return
            (location / "node_modules").mkdir()
            resolver = cli_modules if modules == "cli" else packages / "node_modules"
            picks = (
                [".bin", "vitest", "typescript", "eslint", "@types"] if modules == "cli" else [".bin", "jest"]
            )
            for name in picks:
                if name == ".bin" and modules == "cli":
                    destination = location / "node_modules/.bin"
                    destination.mkdir()
                    for prog, relative in [
                        ("vitest", "vitest/vitest.mjs"),
                        ("eslint", "eslint/bin/eslint.js"),
                        ("tsc", "typescript/bin/tsc"),
                    ]:
                        (destination / prog).symlink_to((resolver / relative).resolve(strict=True))
                elif name == "@types":
                    scope = location / "node_modules/@types"
                    scope.mkdir()
                    (scope / "node").symlink_to((resolver / "@types/node").resolve(strict=True))
                else:
                    (location / "node_modules" / name).symlink_to((resolver / name).resolve(strict=True))

        def lane_environment(lane):
            return {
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

        seed.mkdir()
        for case in workloads:
            prepare_seed(seed / case["id"], case)

        def run_case(case, lane, request):
            variant = case["id"]
            runtime = "node" if variant in ["V01", "V02", "V03"] else case["program"]
            verify_mount()
            scratch.mkdir()
            for name in ["home", "tmp", "go", "cargo", "cache"]:
                (scratch / name).mkdir()
            stage_start = time.monotonic_ns()
            shutil.copytree(seed / variant, project, symlinks=True, copy_function=clone_fixture_file)
            staging_ms = (time.monotonic_ns() - stage_start) / 1e6
            staged_view = project.lstat()
            view_id = f"{staged_view.st_dev}:{staged_view.st_ino}"
            before = inventory(project)
            launch = time.monotonic_ns()
            if lane == "confined":
                verify_protected()
                fd = os.open(project, directory_flags)
                try:
                    require(
                        binding(os.fstat(fd)) == binding(staged_view),
                        "The staged project changed before dispatch.",
                    )
                    result = request("dispatch", variant, view_id)
                finally:
                    os.close(fd)
                verify_protected()
                status = result["exitCode"]
                stdout, stderr = result["stdout"].encode(), result["stderr"].encode()
            else:
                env = lane_environment(lane)
                executable = (binary / runtime).resolve(strict=True)
                args = [executable, *case["args"]]
                if variant in ["V11", "V13"]:
                    env["PYTHONPATH"] = str(site_packages)
                    args = [(python / "bin/python").resolve(strict=True), "-m", runtime, *case["args"]]
                child = run(args, cwd=project, env=env, check=False, timeout=70)
                status, stdout, stderr = child.returncode, child.stdout, child.stderr
            sample = {
                "exit": status,
                "stdout": normalize(stdout),
                "stderr": normalize(stderr),
                "commandsMs": (time.monotonic_ns() - launch) / 1e6,
                "stagingMs": staging_ms,
            }
            verify_mount()
            observed = effects(before, inventory(project))
            sample.update(observed)
            output_name = expected_outputs.get(variant)
            raw = None
            if output_name in observed["created"] and status == 0:
                raw = bounded_text_output(project / output_name, mounted.st_dev)
            if lane == "confined" and status == 0:
                blocked = sorted(set(observed["removed"] + observed["changed"]))
                private = []
                for directory in observed["newDirectories"]:
                    if not directory.startswith(
                        ("node_modules/.vite/", "node_modules/.cache/")
                    ) and directory not in ["node_modules/.vite", "node_modules/.cache"]:
                        blocked.append(directory)
                for created in observed["created"]:
                    if created.startswith(("node_modules/.vite/", "node_modules/.cache/")) or (
                        variant == "V05" and created == ".eslintcache"
                    ):
                        private.append(created)
                    elif created != output_name or raw is None:
                        blocked.append(created)
                sample["outputPlan"] = {
                    "eligibleRegularText": [output_name] if raw is not None else [],
                    "unsupported": blocked,
                    "privateCaches": private,
                    "disposition": "refused-unsupported-publication" if blocked else "checked-text-only",
                }
                if raw is not None and not blocked:
                    parcel = publications / variant
                    (parcel / "checkout").mkdir(parents=True)
                    published = request("publish", variant, view_id)
                    sample["publicationMs"] = published["publicationMs"]
                    sample["publishedSha256"] = published["publishedSha256"]
            shutil.rmtree(project)
            shutil.rmtree(scratch)
            sample["stagedWindowMs"] = (time.monotonic_ns() - stage_start) / 1e6
            return sample, raw

        confined_env = {**lane_environment("confined"), "PYTHONPATH": str(site_packages)}
        with managed_host(mounted, attachment_device, confined_env, custody) as request:
            for repetition in range(5):
                result = {}
                durations = {}
                order = ["direct", "confined"] if (repetition + flip) % 2 == 0 else ["confined", "direct"]
                for lane in order:
                    verify_mount()
                    start = time.monotonic_ns()
                    result[lane] = [run_case(case, lane, request) for case in workloads]
                    if lane == "confined":
                        verify_mount()
                        shutil.rmtree(publications)
                    durations[lane] = (time.monotonic_ns() - start) / 1e6
                rows = []
                for case, direct, restricted in zip(
                    workloads, result["direct"], result["confined"], strict=True
                ):
                    before, direct_text = direct
                    after, restricted_text = restricted
                    variant = case["id"]
                    matches = before["exit"] == after["exit"] == 0 and all(
                        before[key] == after[key]
                        for key in ["stdout", "stderr", "created", "newDirectories", "removed", "changed"]
                    )
                    if variant in expected_outputs:
                        text_matches = (
                            direct_text is not None
                            and direct_text == restricted_text
                            and hashlib.sha256(direct_text).hexdigest() == after.get("publishedSha256")
                        )
                        matches = matches and text_matches
                        after["checkedTextMatchesDirect"] = text_matches
                    rows.append({"id": variant, "matches": matches, "direct": before, "confined": after})
                    if not matches:
                        print(
                            json.dumps(
                                {"id": variant, "direct": before["stderr"], "confined": after["stderr"]}
                            ),
                            flush=True,
                        )
                summary = {
                    "cohort": repetition + 1,
                    "laneOrder": order,
                    "cacheState": "fresh" if repetition == 0 else "reused",
                    "matched": sum(row["matches"] for row in rows),
                    "publicationEligibleCount": sum(
                        row["matches"] and not row["confined"].get("outputPlan", {}).get("unsupported")
                        for row in rows
                    ),
                    "checkedPublications": sum("publicationMs" in row["confined"] for row in rows),
                    "directWallMs": durations["direct"],
                    "confinedWallMs": durations["confined"],
                    "fixtureWallLimitMs": durations["direct"] * 1.05 + 300,
                    "directCommandSumMs": sum(row["direct"]["commandsMs"] for row in rows),
                }
                summary["fixtureWallWithinBudget"] = (
                    summary["confinedWallMs"] <= summary["fixtureWallLimitMs"]
                )
                summary["commandSumReferenceMs"] = summary["directCommandSumMs"] * 1.05 + 300
                save(rows, {**metadata, **summary}, base / f"report-{repetition + 1:02d}.json")
                print(json.dumps(summary), flush=True)
                require(
                    summary["matched"] == 20
                    and summary["checkedPublications"] == len(expected_outputs)
                    and summary["publicationEligibleCount"] == 19
                    and all(
                        row["confined"].get("outputPlan", {}).get("unsupported")
                        == (["fixture-program"] if row["id"] == "V18" else [])
                        for row in rows
                    ),
                    "The workload comparison or closed publication set diverged; inspect the report.",
                )
    finally:
        try:
            leases.close()
        finally:
            os.close(empty_fd)
            os.close(protected_fd)
except UnverifiedFixtureGroup:
    custody["directSafe"] = False
    raise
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
    if custody["detachSafe"] and custody["directSafe"]:
        try:
            checked_detach(backing)
        except (OSError, RuntimeError, subprocess.SubprocessError) as error:
            cleanup.append(error)
    else:
        cleanup.append(
            RuntimeError("The disposable image is retained because workload teardown was not confirmed.")
        )
    if cleanup:
        failures = cleanup if primary is None else [primary, *cleanup]
        raise BaseExceptionGroup("Managed corpus fixture cleanup failed.", failures)
