"""Private end-to-end TUF rehearsal. No production keys, domains, or package uploads."""
import argparse
import contextlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile

from bundle import seal, sha, encode
from exercise import run, writer_lease_test, WINDOWS, EXT, HERE
from local_files import move_runtime_tree
from host_build import build_host
from smoke import check_result, SAMPLE, ROOT
from repository import Rehearsal, Release, export_kit
from takeover_probe import exercise_takeover


HISTORY_MARKER = b"must survive every transition"


def expect(ok, label):
    if not ok:
        raise RuntimeError(label)


@contextlib.contextmanager
def active_session(root):
    with (root / "sessions").open("r+b") as stream:
        if WINDOWS:
            import msvcrt
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(stream, fcntl.LOCK_SH)
        yield


def simulated_patch(tree, output, version, *, incompatible=False):
    """Change only the version constant in an isolated simulation, never in a candidate."""
    path = tree / "build.json"
    build = json.loads(path.read_bytes())
    expect(build["hostProfile"] == "local-fixtures", "refuse a real distribution")
    before = build["version"]
    app = tree / "node_modules/relavium"
    # Preserve the real CLI. Only the standalone tsup version module should match.
    pattern = rb'var (\w+)="' + re.escape(before.encode()) + rb'";export\{\1 as \w+\};\s*'
    modules = [f for f in (app / "dist").glob("*.js") if f.stat().st_size < 512
               and re.fullmatch(pattern, f.read_bytes())]
    expect(len(modules) == 1, "cannot identify the isolated version constant")
    module = modules[0]
    module.write_bytes(module.read_bytes().replace(before.encode(), version.encode()))
    build.update(version=version, scope="simulated-version")
    path.write_bytes(encode(build))
    if incompatible:
        (app / "drizzle/9999_rehearsal.sql").write_bytes(b"-- different migration set\n")
    return seal(tree, output)


def enroll(repo, output, receipt):
    repo.publish([Release(output / (receipt["archive"] + ".json"), notes="Test update")])


def _check_ledger(operation, database, selection, request, updated):
    before = selection.read_bytes()
    with contextlib.closing(sqlite3.connect(database)) as db, db:
        db.execute("INSERT INTO __drizzle_migrations (hash,created_at) VALUES ('later',9999999999999)")
    try:
        expect(request(updated, [operation], "error")["reason"] == "migration", "missed ledger change")
        expect(selection.read_bytes() == before, "changed incompatible selection")
    finally:
        with contextlib.closing(sqlite3.connect(database)) as db, db:
            db.execute("DELETE FROM __drizzle_migrations WHERE hash='later'")


def _reject_invalid_requests(request, origin, version, second):
    for args in (["install", "invalid"], ["stage", version, "1.0.0", "manual"],
                 ["offline", version, second], ["check", version + "-rc"]):
        request(origin, args, "error")
    if not WINDOWS:
        request(origin, ["install", b"\xff"], "error")


def perform(work, tree, repo, output, first, *, smoke=True):
    target = first["build"]["target"]
    version = first["build"]["version"]
    major, minor, patch = map(int, version.split("."))
    second = f"{major}.{minor}.{patch + 1}"
    third = f"{major}.{minor+1}.0"
    home = work / "İstanbul Home"
    home.mkdir(mode=0o700)
    (home / ".relavium-native-smoke").write_bytes(b"disposable\n")
    local = home / "AppData/Local"
    local.mkdir(parents=True)
    state = home / ".relavium"
    state.mkdir(mode=0o700)
    history = state / "rehearsal-history"
    history.write_bytes(HISTORY_MARKER)
    env = {k: os.environ[k] for k in ["SystemRoot", "WINDIR", "TMPDIR", "TEMP", "TMP"] if k in os.environ}
    env.update(HOME=str(home), USERPROFILE=str(home), LOCALAPPDATA=str(local),
               APPDATA=str(home / "AppData/Roaming"), PATH=str(work / "empty"))
    root = local / "Relavium" if WINDOWS else home / ".local/share/relavium-native"
    command = root / "bin/relavium.exe" if WINDOWS else home / ".local/bin/relavium"
    helper = tree / ("maintain" + EXT)
    public = repo.root_path.read_bytes()

    def kit(name):
        dest = work / name
        export_kit(work / "repository", public, dest, helper=helper, target=target,
                   length=helper.stat().st_size, sha256=sha(helper.read_bytes()))
        return dest / helper.name

    def request(binary, args, expected):
        result = json.loads(run([binary, *args], env, work, success=expected != "error"))
        expect(result["state"] == expected, f"{args[0]}: {result.get('reason',result['state'])}")
        return result

    saved_run = None

    def current(wanted):
        for _ in range(2):
            expect(run([command, "--version"], env, work).decode().strip() == wanted, "wrong activation")
            if saved_run:
                text = run([command, "logs", saved_run, "--json"], env, work).decode()
                check_result(text, saved_run)
        expect(history.read_bytes() == HISTORY_MARKER, "operator state changed")

    enroll(repo, output, first)
    origin = kit("first")
    exercise_takeover(work, origin, version)
    _reject_invalid_requests(request, origin, version, second)
    expect(not root.exists(), "invalid request changed installation state")
    print("Install the original bytes", flush=True)
    request(origin, ["offline"], "installed")
    current(version)
    # Interrupted first install, before creating either launcher copy.
    command.unlink()
    (root / "bootstrap").unlink()
    timestamp = origin.parent / "metadata/timestamp.json"
    signed_timestamp = timestamp.read_bytes()
    timestamp.write_bytes(b"{}")
    request(origin, ["offline"], "error")
    expect(not command.exists() and not (root / "bootstrap").exists(),
           "rejected retry restored launcher")
    timestamp.write_bytes(signed_timestamp)
    result = run([origin, "setup-offline"], env, work)
    expect(b"Already installed" in result and version.encode() in result and b"PATH" in result,
           "setup should explain missing PATH without changing shell settings")
    expect(b"relavium --version shows" not in result, "advised running a missing command")
    current(version)
    if smoke:
        subprocess.run([sys.executable, HERE / "smoke.py", "--payload", root / "versions" / version,
                        "--home", home, "--launcher", command, "--pairs", "0"],
                       check=True, timeout=900)
    shutil.copyfile(ROOT / "site" / SAMPLE, work / SAMPLE)
    saved_run = check_result(run([command, "run", "./" + SAMPLE, "--input", "who=Ada",
                                  "--input", "times=3", "--json"], env, work).decode())
    simulation = work / "simulated"
    shutil.copytree(tree, simulation)
    repo.rotate()
    repo.rotate()
    enroll(repo, output, simulated_patch(simulation, output, second))
    enroll(repo, output, simulated_patch(simulation, output, third, incompatible=True))
    updated = kit("second")
    print("Reject incompatible data and interrupted transfers", flush=True)
    expect(request(updated, ["offline"], "error")["reason"] == "migration", "migration gate")
    target_path, = (updated.parent / "targets").glob(f"*.relavium-{second}-{target}.*")
    original = target_path.read_bytes()
    target_path.write_bytes(original[:-1])
    request(updated, ["offline", second], "error")
    current(version)
    target_path.write_bytes(original)

    database = state / "history.db"
    selection = root / "selection.json"
    pending = root / "pending.json"
    print("Stage during an active session, activate offline and recover", flush=True)
    with active_session(root):
        request(updated, ["offline", second], "pending")
        request(updated, ["cancel", version, second, "manual", "0"*32], "error")
        request(updated, ["cancel", version, second, "automatic"], "error")
        request(updated, ["cancel", version, third, "manual"], "error")
        original_pending = pending.read_bytes()
        pending.write_text(json.dumps({**json.loads(original_pending), "request": "1"*32}))
        request(updated, ["cancel", version, second, "manual", "none"], "error")
        request(updated, ["cancel", version, second, "manual"], "error")
        pending.write_bytes(original_pending)
        request(updated, ["cancel", version, second, "manual", "none"], "cancelled")
        expect(not pending.exists(), "did not cancel reviewed selection")
        request(updated, ["offline", second], "pending")
        expect(json.loads(selection.read_bytes())["current"]["version"] == version,
               "live session changed")
    _check_ledger("activate", database, selection, request, updated)
    current(version)
    expect(json.loads(pending.read_bytes()).get("held") == "migration", "lost activation hold")
    request(updated, ["offline", second], "installed")
    current(second)
    # A crash after the old directory was moved must finish on the next launch.
    move_runtime_tree(root / "versions" / second, root / "repair-next")
    current(second)
    request(origin, ["offline"], "error")
    current(second)
    _check_ledger("recover", database, selection, request, updated)
    request(updated, ["recover"], "recovered")
    current(version)
    print("Withdraw pending release and block stale kit", flush=True)
    with active_session(root):
        request(updated, ["offline", second], "pending")
    repo.withdraw(target, second)
    withdrawn = kit("withdrawn")
    request(withdrawn, ["offline", second], "error")
    current(version)
    request(updated, ["offline", second], "error")
    expect(json.loads(pending.read_bytes()).get("held") == "withdrawn",
           "rejected activation still marked ready")
    request(withdrawn, ["cancel"], "cancelled")
    current(version)
    run([withdrawn, "verify"], env, work)
    print("Repair a damaged tree without deleting unexpected files", flush=True)
    backup = root / "bootstrap"
    original = backup.read_bytes()
    backup.write_bytes(b"changed")
    request(withdrawn, ["repair-offline"], "error")
    request(withdrawn, ["remove", "--confirm"], "error")
    expect(not (root / "repair-next").exists() and not (root / "removing.json").exists(),
           "failed preflight published an intent")
    current(version)
    backup.write_bytes(original)
    (root / "repair-next").mkdir()
    current(version)
    expect(not (root / "repair-next").exists(), "failed repair blocked future attempts")
    damaged = root / "versions" / version / "sbom.json"
    damaged.write_bytes(b"changed")
    run([withdrawn, "verify"], env, work, success=False)
    request(withdrawn, ["repair-offline"], "repaired")
    current(version)
    expect(any(p.read_bytes() == b"changed" for p in root.glob("quarantine-*/*/sbom.json")),
           "lost quarantine")
    with active_session(root):
        request(withdrawn, ["remove", "--confirm"], "error")
    request(withdrawn, ["remove", "--confirm"], "removed")
    expect(not command.exists() and not list((root / "versions").iterdir()), "incomplete removal")
    expect(history.read_bytes() == HISTORY_MARKER and (root / "trust.json").is_file(),
           "lost history or trust")
    expect(request(withdrawn, ["offline", third], "error")["reason"] == "migration",
           "removal lost compatibility checkpoint")
    request(withdrawn, ["offline", version], "installed")
    current(version)
    if not WINDOWS:
        writer_lease_test(root / "versions" / version / "node_modules/relavium/dist/index.js",
                          command, root, env, work)
    print(json.dumps({"scope": "isolated", "target": target, "version": version, "sha256": first["sha256"],
                      "simulated": [second, third], "result": "pass"}))


def rehearse(tree):
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp).resolve()
        repo = Rehearsal(work / "repository")
        build_host(tree, fixtures=True, test_root=repo.root_path)
        output = work / "artifacts"
        perform(work, tree, repo, output, seal(tree, output))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--payload", type=Path, required=True)
    rehearse(parser.parse_args().payload.resolve())
