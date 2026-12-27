"""Run the local-only installer against a private versioned tree, then test the launcher."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

from bundle import seal
from cargo_notices import write_notices


HERE = Path(__file__).resolve().parent
WINDOWS = os.name == "nt"
EXT = ".exe" if WINDOWS else ""


def run(command, env, cwd, *, success=True):
    result = subprocess.run(command, env=env, cwd=cwd, stdin=subprocess.DEVNULL,
                            capture_output=True, timeout=300)
    if (result.returncode == 0) != success:
        raise RuntimeError("unexpected outcome during " + Path(command[0]).name)
    return result.stdout


def exercise(payload, output, pairs):
    host = HERE / "host"
    subprocess.run(["cargo", "build", "--release", "--locked", "--features", "local-fixtures"],
                   cwd=host, check=True)
    for name in ["launcher" + EXT, "maintain" + EXT]:
        src = host / "target/release" / name
        with (payload / name).open("xb") as target, src.open("rb") as source:
            shutil.copyfileobj(source, target)
        (payload / name).chmod(0o755)
    write_notices(payload, host, features="local-fixtures")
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
        run([*command[:3], "0"*64, *command[4:]], env, work, success=False)
        if launcher.exists():
            raise RuntimeError("bad archive activated")
        run(command, env, work)
        installed = root / "versions" / version
        run([helper, "verify"], env, work)
        check = subprocess.run([sys.executable, HERE / "smoke.py", "--payload", installed,
                                "--home", home, "--launcher", launcher, "--pairs", str(pairs)],
                               check=True, stdout=subprocess.PIPE, timeout=1200)
        measurements = json.loads(check.stdout)
        previous = launcher.read_bytes()
        launcher.write_bytes(b"foreign")
        run(command, env, work, success=False)
        if launcher.read_bytes() != b"foreign":
            raise RuntimeError("unowned launcher replaced")
        launcher.write_bytes(previous)
        (installed / "sbom.json").write_bytes(b"changed")
        run([helper, "verify"], env, work, success=False)
        return {"scope": "local-fixtures", "receipt": receipt, "measurements": measurements}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--payload", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--pairs", type=int, default=0)
    args = parser.parse_args()
    print(json.dumps(exercise(args.payload.resolve(), args.output.resolve(), args.pairs)))
