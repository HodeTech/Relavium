"""Exercise an unpacked native payload, optionally through its installed launcher.

Run in an isolated test account. A synthetic HOME alone does not isolate the OS
keychain, so the local PTY loads the existing credential/network guard before Home.
The CLI under test never needs a system Node, npm, compiler or writable project.
"""

import argparse
import errno
import json
import math
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
PROBES = ROOT / "tools/cli-package/smoke"
MARKER = ".relavium-native-smoke"
SAMPLE = "hello.relavium.yaml"
LIMIT = 512 * 1024
TIMEOUT = 45
WINDOWS = os.name == "nt"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def ordinary(path):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and
            not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT,
            "Expected an ordinary, private file")


def disposable(path):
    require(path.is_absolute() and not path.is_symlink(), "Expected an absolute smoke home")
    home = path.resolve(strict=True)
    root = Path(tempfile.gettempdir()).resolve(strict=True)
    require(root in home.parents and home != Path.home().resolve()
            and not home.is_relative_to(ROOT), "Smoke home must be outside the checkout in temp")
    if not WINDOWS:
        info = home.stat()
        require(info.st_uid == os.geteuid() and not info.st_mode & 0o077, "Expected private smoke home")
    marker = home / MARKER
    ordinary(marker)
    require(marker.stat().st_size == 11 and marker.read_bytes() == b"disposable\n",
            "Smoke home must be marked disposable")
    state = home / ".relavium"
    if state.exists() or state.is_symlink():
        require(not state.is_symlink() and state.is_dir() and state.resolve() == state,
                "Unsafe state directory")
    return home


def clean_environment(home, work):
    env = {name: os.environ[name] for name in ("SystemRoot", "WINDIR") if name in os.environ}
    env.update(HOME=str(home), USERPROFILE=str(home), APPDATA=str(home / "AppData/Roaming"),
               LOCALAPPDATA=str(home / "AppData/Local"), TMPDIR=str(work), TEMP=str(work),
               TMP=str(work), PATH=str(work / "empty-path"), NO_COLOR="1", TERM="xterm-256color",
               LANG="en_US.UTF-8", RELAVIUM_PACKAGE_SMOKE_LOG=str(work / "guard.ndjson"))
    return env


def elapsed(start):
    return round((time.perf_counter() - start) * 1000, 2)


def invoke(command, cwd, env, expected=0):
    start = time.perf_counter()
    # Never relay untrusted diagnostic or terminal bytes through the CI log.
    result = subprocess.run(command, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                            capture_output=True, timeout=TIMEOUT)
    duration = elapsed(start)
    require(len(result.stdout) + len(result.stderr) <= LIMIT, "Excessive output")
    require(result.returncode == expected, f"Unexpected CLI exit {result.returncode}")
    require(b"\x1b" not in result.stdout + result.stderr, "Terminal escapes in pipe mode")
    if expected == 0:
        require(not result.stderr, "Unexpected diagnostics")
    else:
        require(result.stderr and not result.stdout, "Invalid option must diagnose on stderr")
    return duration, result.stdout.decode("utf8")


def check_result(lines, run_id=None):
    rows = [json.loads(line) for line in lines.splitlines()]
    require(rows and rows[0]["type"] == "run:started" and rows[-1]["type"] == "run:completed",
            "Missing completed run")
    actual = rows[-1]["runId"]
    require(str(uuid.UUID(actual)) == actual and all(row["runId"] == actual for row in rows)
            and (run_id is None or actual == run_id), "Changed history identity")
    require(rows[-1]["outputs"]["out"] == {"greeting": "Hello, Ada!", "count": 6},
            "QuickJS transform or persisted output mismatch")
    return actual


def _terminal_chunk(master):
    try:
        return os.read(master, 16384)
    except OSError as error:
        if error.errno != errno.EIO:
            raise
        return b""


def _terminal_reader(master, start):
    import select

    data = bytearray()
    offset = 0

    def wait_for(pattern):
        nonlocal offset
        while time.perf_counter() - start < TIMEOUT:
            match = re.search(pattern, data[offset:])
            if match:
                offset += match.end()
                return elapsed(start)
            if select.select([master], [], [], 0.2)[0]:
                chunk = _terminal_chunk(master)
                if not chunk:
                    break
                data.extend(chunk)
                require(len(data) <= LIMIT, "Excessive terminal output")
        raise ValueError("Home did not reach the expected interactive state")

    return wait_for


def startup(command, project, env, first_run):
    """Real 80x24 POSIX terminal. Time actual content and an acknowledged palette key."""
    import fcntl
    import pty
    import struct
    import termios

    master, slave = pty.openpty()
    try:
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
        start = time.perf_counter()
        proc = subprocess.Popen(command, stdin=slave, stdout=slave, stderr=slave,
                                env=env, cwd=project, start_new_session=True)
    except BaseException:
        os.close(master)
        raise
    finally:
        os.close(slave)
    try:
        wait_for = _terminal_reader(master, start)
        frame = wait_for(rb"R +E +L +A +V +I +U +M")
        # The rendered first frame can precede raw-mode input ownership.
        # Terminal echo of a typed character alone is not a response.
        wait_for(rb"\x1b\[\?2004h")
        if first_run:
            wait_for(b"skip setup")
            os.write(master, b"\x1b")
            wait_for(rb"R +E +L +A +V +I +U +M")
        os.write(master, b"/")
        ready = wait_for(b"/resume")
        wait_for(rb"\x1b\[\?2026l")
        proc.terminate()
        wait_for(rb"\x1b\[\?1049l")
        require(proc.wait(timeout=10) == 143, "Home did not handle SIGTERM cleanly")
        return {"home": frame, "input": ready}
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        os.close(master)


def stats(values):
    ordered = sorted(values)
    return {f"p{p}": ordered[math.ceil(len(values) * p / 100) - 1] for p in (50, 95)}


def guarded_start(command, project, env, first_run):
    log = Path(env["RELAVIUM_PACKAGE_SMOKE_LOG"])
    log.unlink(missing_ok=True)
    timings = startup(command, project, env, first_run)
    events = [json.loads(line) for line in log.read_text(encoding="utf8").splitlines()]
    # Home samples providers on first draw. The existing package guard replaces
    # the keyring and refuses the host capability probe instead of running it.
    require(any(row["operation"] == "keyring.Entry" for row in events)
            and all(row["operation"] == "external-module" or
                    (row["operation"] in ("keyring.Entry", "child_process.spawn") and row.get("denied"))
                    for row in events), "Unexpected Home operation")
    return timings


def _verify_runtime(payload, runtime, package, entry, project, env):
    native = json.loads(invoke([runtime, PROBES / "native-load.mjs", package], project, env)[1])
    require(native["metadataProtocol"] == 1 and native["sqliteValue"] == 42 and
            all(Path(path).resolve().is_relative_to(payload) for path in native["nativeModules"]),
            "Unexpected native resolution")
    child = "require('node:child_process').execFileSync(process.execPath,['-e','process.exit(0)'])"
    invoke([runtime, "-e", child], project, env)
    guarded = [runtime, "--import", (PROBES / "preload.mjs").as_uri(), entry]
    logs = Path(env["RELAVIUM_PACKAGE_SMOKE_LOG"])
    sample = ["run", "./" + SAMPLE, "--input", "who=Ada", "--input", "times=3", "--json"]
    # Exercise the guard before running the exact sample outside instrumentation.
    check_result(invoke(guarded + sample, project, env)[1])
    events = [json.loads(line) for line in logs.read_text(encoding="utf8").splitlines()]
    require(events and not any(row.get("denied") or row["operation"] == "sdk-fetch"
                               for row in events), "Unexpected sample side effect")
    return guarded, sample


def _verify_commands(commands, project, env, version, sample):
    for name, command in commands.items():
        require(invoke(command + ["--version"], project, env)[1].strip() == version, "Version mismatch")
        invoke(command + ["--does-not-exist"], project, env, expected=2)
        if name == "launcher":
            invoke(command + ["--version"], project, {**env, "NODE_OPTIONS": "--invalid-for-smoke"})
        run_id = check_result(invoke(command + sample, project, env)[1])
        for _ in range(2):
            check_result(invoke(command + ["logs", run_id, "--json"], project, env)[1], run_id)


def _measure(commands, project, env, home, pairs, guarded, sample):
    measurements = {name: {"help": [], "workflow": []} for name in commands}
    first_open = None
    if not WINDOWS:
        first_run = not (home / ".relavium/config.toml").exists()
        first_open = guarded_start(guarded, project, env, first_run)
        measurements["guardedRuntime"] = {"home": [], "input": []}
    for index in range(pairs or 1):
        # Alternate the order to distribute warm filesystem effects.
        for name in (reversed(commands) if index % 2 else commands):
            command = commands[name]
            duration, text = invoke(command + ["--help"], project, env)
            require("Usage: relavium" in text, "Missing CLI help")
            measurements[name]["help"].append(duration)
            duration, text = invoke(command + sample, project, env)
            check_result(text)
            measurements[name]["workflow"].append(duration)
        if not WINDOWS:
            for key, value in guarded_start(guarded, project, env, False).items():
                measurements["guardedRuntime"][key].append(value)
    return first_open, measurements


def exercise(payload, launcher, home, work, pairs):
    require(not payload.is_relative_to(ROOT), "Unpack the candidate outside the workspace")
    runtime = payload / ("runtime/Relavium.exe" if WINDOWS else "runtime/Relavium")
    package = payload / "node_modules/relavium"
    entry = package / "dist/index.js"
    for path in [runtime, entry, payload / "build.json"]:
        ordinary(path)
        require(path.resolve().is_relative_to(payload), "Payload escape")
    version = json.loads((payload / "build.json").read_text(encoding="utf8"))["version"]
    require(re.fullmatch(r"0(?:\.(?:0|[1-9]\d{0,8})){2}", version, re.ASCII), "Invalid build version")
    project = work / "İstanbul 中文"
    project.mkdir()
    shutil.copyfile(ROOT / "site" / SAMPLE, project / SAMPLE)
    if not WINDOWS:
        (project / SAMPLE).chmod(0o400)
        project.chmod(0o500)
    (work / "empty-path").mkdir()
    env = clean_environment(home, work)
    direct = [runtime, entry]
    commands = {"direct": direct}
    if launcher:
        ordinary(launcher)
        installed = (home / "AppData/Local/Relavium/bin/relavium.exe" if WINDOWS
                     else home / ".local/bin/relavium")
        require(launcher.is_absolute() and launcher.resolve() == installed,
                "Expected a native launcher installed under the disposable home")
        commands["launcher"] = [launcher]
    require(not pairs or launcher, "Paired measurements require a launcher")
    guarded, sample = _verify_runtime(payload, runtime, package, entry, project, env)
    _verify_commands(commands, project, env, version, sample)
    first_open, measurements = _measure(commands, project, env, home, pairs, guarded, sample)
    require(list(project.iterdir()) == [project / SAMPLE] and
            (project / SAMPLE).read_bytes() == (ROOT / "site" / SAMPLE).read_bytes(),
            "Unexpected project changes")
    return {"version": version, "pairs": pairs, "samples": pairs or 1,
            "guardedFirstOpenMs": first_open, "readOnlyProject": not WINDOWS,
            "terminal": "requires Windows console trial" if WINDOWS else "guarded runtime PTY",
            "milliseconds": {name: {key: stats(values) for key, values in timings.items()}
                             for name, timings in measurements.items()}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--payload", type=Path, required=True)
    parser.add_argument("--launcher", type=Path)
    parser.add_argument("--home", type=Path)
    parser.add_argument("--pairs", type=int, default=0)
    args = parser.parse_args()
    if bool(args.launcher) != bool(args.home) or not 0 <= args.pairs <= 100:
        parser.error("Supply launcher and home together. Use 0 to 100 pairs.")
    with tempfile.TemporaryDirectory(prefix="relavium smoke ") as directory:
        work = Path(directory).resolve()
        if args.home:
            home = disposable(args.home)
        else:
            home = work / "İzmir home"
            home.mkdir(mode=0o700)
        try:
            result = exercise(args.payload.resolve(strict=True), args.launcher, home, work, args.pairs)
        finally:
            project = work / "İstanbul 中文"
            if project.is_dir() and not project.is_symlink():
                project.chmod(0o700)
        print(json.dumps(result))


if __name__ == "__main__":
    main()
