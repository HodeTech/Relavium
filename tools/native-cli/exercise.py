"""Run the local-only installer against a private versioned tree, then test the launcher."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from bundle import cli_paths, seal
from host_build import build_host


HERE = Path(__file__).resolve().parent
WINDOWS = os.name == "nt"
EXT = ".exe" if WINDOWS else ""
PAIR_OPTIONS = {count: f"--pairs={count}" for count in range(101)}


def run(command, env, cwd, *, success=True):
    result = subprocess.run(command, env=env, cwd=cwd, stdin=subprocess.DEVNULL,
                            capture_output=True, timeout=300, **({} if WINDOWS else {"umask": 0o002}))
    if (result.returncode == 0) != success:
        raise RuntimeError("unexpected outcome during " + Path(command[0]).name)
    return result.stdout


def lease_test(entry, launcher, root, env, work):
    """Post-smoke disposable mutation proves the real exec retains the OS lease."""
    import fcntl
    import signal

    entry.write_text("console.log('ready');process.stdin.resume()", encoding="utf8")
    with (root / "sessions").open() as lock:
        with subprocess.Popen([launcher], env=env, cwd=work, stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE) as process:
            import select
            try:
                if not select.select([process.stdout], [], [], 10)[0] or process.stdout.readline() != b"ready\n":
                    raise RuntimeError("lease probe did not start")
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    pass
                else:
                    raise RuntimeError("running process lost session lock")
            finally:
                process.terminate()
                if process.wait(timeout=10) != -signal.SIGTERM:
                    raise RuntimeError("launcher signal delivery failed")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)


def writer_lease_test(entry, launcher, root, env, work):
    """Exercise the actual launcher and writer fork in a disposable installation."""
    import fcntl
    import select
    import time

    original = entry.read_bytes()
    fixture = (HERE / "writer-lease.mjs").as_uri()
    release = entry.parent / "release-writer"
    try:
        entry.write_text(f"import {json.dumps(fixture)};\n", encoding="utf8")
        with (root / "sessions").open() as lock, (root / "selection.json").open() as unrelated:
            for kind in ("title", "diagnostic"):
                release.unlink(missing_ok=True)
                # Reserve an unrelated fd and supply a false hint. Neither is authority.
                extra = unrelated.fileno()
                with subprocess.Popen([launcher, kind], cwd=work, stdout=subprocess.PIPE,
                                      env={**env, "RELAVIUM_NATIVE_SESSION_FD": str(extra)},
                                      pass_fds=(extra,)) as process:
                    try:
                        if not select.select([process.stdout], [], [], 10)[0] or process.stdout.readline() != b"ready\n":
                            raise RuntimeError("writer lease probe failed")
                    finally:
                        process.kill()
                        process.wait(timeout=10)
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    pass
                else:
                    raise RuntimeError("writer lost the native session after foreground exit")
                release.touch()
                until = time.monotonic() + 10
                while True:
                    try:
                        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        fcntl.flock(lock, fcntl.LOCK_UN)
                        break
                    except BlockingIOError:
                        if time.monotonic() >= until:
                            raise RuntimeError("writer retained the native session after exit")
                        time.sleep(0.02)
    finally:
        entry.write_bytes(original)
        release.unlink(missing_ok=True)


def exercise(payload, output, pairs):
    if type(pairs) is not int or pairs not in PAIR_OPTIONS:
        raise ValueError("Use 0 to 100 pairs")
    build_host(payload, fixtures=True)
    receipt = seal(payload, output)
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp).resolve()
        home = work / "İstanbul Home"
        home.mkdir(mode=0o700)
        (home / ".relavium-native-smoke").write_bytes(b"disposable\n")
        local = home / "AppData/Local"
        local.mkdir(parents=True)
        env = {k: os.environ[k] for k in ["SystemRoot", "WINDIR", "TMPDIR", "TEMP", "TMP"] if k in os.environ}
        env.update(HOME=str(home), USERPROFILE=str(home), LOCALAPPDATA=str(local),
                   APPDATA=str(home / "AppData/Roaming"), PATH=str(work / "empty"))
        version = receipt["build"]["version"]
        helper = payload / ("maintain" + EXT)
        command = [helper, "exercise", output / receipt["archive"],
                   receipt["sha256"], version, receipt["manifest"]]
        root = local / "Relavium" if WINDOWS else home / ".local/share/relavium-native"
        launcher = root / "bin/relavium.exe" if WINDOWS else home / ".local/bin/relavium"
        if WINDOWS:
            foreign = work / "outside"
            foreign.mkdir()
            run(command, {**env, "LOCALAPPDATA": str(foreign)}, work, success=False)
            if list(foreign.iterdir()):
                raise RuntimeError("created installation outside disposable home")
        run([*command[:3], "0"*64, *command[4:]], env, work, success=False)
        if launcher.exists():
            raise RuntimeError("bad archive activated")
        run(command, env, work)
        installed = root / "versions" / version
        run([helper, "verify"], env, work)
        check = subprocess.run([sys.executable, HERE / "smoke.py", "--payload", installed,
                                "--home", home, "--launcher", launcher, PAIR_OPTIONS[pairs]],
                               check=True, stdout=subprocess.PIPE, timeout=1200)
        measurements = json.loads(check.stdout)
        if not WINDOWS:
            if launcher.stat().st_mode & 0o7777 != 0o700:
                raise RuntimeError("launcher must be executable only by its owner")
            launcher.chmod(0o600)
            run([helper, "verify"], env, work, success=False)
            launcher.chmod(0o700)
        previous = launcher.read_bytes()
        launcher.write_bytes(b"foreign")
        run(command, env, work, success=False)
        if launcher.read_bytes() != b"foreign":
            raise RuntimeError("unowned launcher replaced")
        launcher.write_bytes(previous)
        (installed / "sbom.json").write_bytes(b"changed")
        run([helper, "verify"], env, work, success=False)
        if not WINDOWS:
            if installed.stat().st_mode & 0o077:
                raise RuntimeError("installation must be private even under group-writable umask")
            lease_test(installed / "node_modules/relavium/dist/index.js", launcher, root, env, work)
        return {"scope": "local-fixtures", "receipt": receipt, "measurements": measurements}


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Run in a private build directory with a fresh tree/ payload. Creates artifacts/.")
    parser.add_argument("--pairs", type=int, default=0, help="benchmark pairs (0 to 100)")
    args = parser.parse_args(argv)
    workspace = Path.cwd()
    tree, artifacts = cli_paths(workspace / "tree", workspace / "artifacts")
    print(json.dumps(exercise(tree, artifacts, args.pairs)))


if __name__ == "__main__":
    main()
