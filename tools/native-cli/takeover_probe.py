"""Synthetic, disposable npm commands. Never invoke a pre-existing launcher."""
import contextlib
import json
import os
import sqlite3

from exercise import WINDOWS, run


def exercise_takeover(work, helper, version):
    print("Verify reversible npm command replacement in disposable homes", flush=True)
    for kind in (["managed"] if WINDOWS else ["managed", "global"]):
        home = work / ("npm İstanbul " + kind)
        home.mkdir(mode=0o700)
        app = home / "AppData"
        local = app / "Local"
        local.mkdir(parents=True)
        roaming = app / "Roaming"
        state = home / ".relavium"
        state.mkdir(mode=0o700)
        preferences = state / "cli-updates.json"
        consent = b'{"mode":"automatic","skipped":"0.2.1"}'
        preferences.write_bytes(consent)
        preferences.chmod(0o600)
        root = local / "Relavium" if WINDOWS else home / ".local/share/relavium-native"
        prefix = home / (".local" if kind == "managed" else ".npm-global")
        folder = roaming / "npm" if WINDOWS else prefix / "bin"
        folder.mkdir(parents=True)
        command = folder / ("relavium.cmd" if WINDOWS else "relavium")
        env = {k: os.environ[k] for k in ("SystemRoot", "WINDIR", "TMPDIR", "TEMP", "TMP") if k in os.environ}
        env.update(HOME=str(home), USERPROFILE=str(home), LOCALAPPDATA=str(local),
                   APPDATA=str(roaming), PATH=str(folder))

        def expect(ok, label):
            if not ok:
                raise RuntimeError("takeover " + kind + ": " + label)

        def request(*args, status, reason=None):
            result = json.loads(run([helper, *args], env, work, success=status != "error"))
            expect(result.get("state") == status and result.get("reason") == reason,
                   f"{args[0]} returned {result.get('state')} {result.get('reason')}")

        command.write_bytes(b"unrelated")
        if kind == "managed":
            request("offline", status="error", reason="conflict")
        expect(command.read_bytes() == b"unrelated", "overwrote unrelated command")
        command.unlink()
        if kind == "managed":
            store = folder / "relavium-cli" if WINDOWS else prefix / "share/relavium-cli"
            base = store / "install-ABC123"
            base.mkdir(parents=True, mode=0o700)
            wrapper = base / "relavium.mjs"
            wrapper.write_bytes(b"#!/usr/bin/env node\nif (process.versions.modules !== '137') {\n"
                                b"} else {\n  await import('./node_modules/relavium/dist/index.js');\n}\n")
            wrapper.chmod(0o700)
            if WINDOWS:
                content = ('@echo off\r\nsetlocal DisableDelayedExpansion\r\nset "RELAVIUM_NODE="\r\n'
                           'for %%N in (node.exe) do set "RELAVIUM_NODE=%%~$PATH:N"\r\n'
                           'if not defined RELAVIUM_NODE (echo Install Node.js 22 or newer and reopen this terminal. 1>&2 & exit /b 1)\r\n'
                           '"%RELAVIUM_NODE%" "%~dp0relavium-cli\\install-ABC123\\relavium.mjs" %*\r\n')
                command.write_bytes(content.encode())
                (base / ".relavium-install").write_bytes(command.read_bytes())
            else:
                command.symlink_to(wrapper)
                (base / ".relavium-install").write_bytes((version + "\n").encode())
        else:
            base = prefix / "lib"
            command.symlink_to("../lib/node_modules/relavium/dist/index.js")
        package = base / "node_modules/relavium"
        (package / "dist").mkdir(parents=True)
        entry = package / "dist/index.js"
        entry.write_bytes(b"#!/usr/bin/env node\nthrow Error('do not execute old code');\n")
        entry.chmod(0o755)
        manifest = package / "package.json"
        doc = {"name": "relavium", "version": version, "bin": {"relavium": "./dist/index.js"}}
        manifest.write_text(json.dumps(dict(doc, name="another")))
        request("offline", status="error", reason="conflict")
        manifest.write_text(json.dumps(doc))
        previous = command.read_bytes() if WINDOWS else os.readlink(command)
        lock = state / "cli-install.lock"
        lock.touch(mode=0o600)
        with contextlib.closing(sqlite3.connect(lock)) as db:
            db.execute("BEGIN EXCLUSIVE")
            request("offline", status="error", reason="busy")
        expect(not (root / "selection.json").exists(), "selected while npm installer active")
        request("offline", status="installed")
        receipt = root / "npm-command.json"
        expect(receipt.is_file(), "missing recovery receipt")
        active = folder / "relavium.exe" if WINDOWS else command
        for _ in range(2):
            expect(run([active, "--version"], env, work).decode().strip() == version, "launch")
        request("recover", status="error", reason="withdrawn")
        expect(receipt.exists(), "recovery fell back to npm")
        receipt.rename(root / "npm-switch.json")
        request("offline", status="current")
        manifest.write_text(json.dumps(dict(doc, name="changed")))
        request("remove", "--confirm", status="error", reason="backup")
        expect(receipt.is_file() and not (root / "removing.json").exists(), "lost backup")
        manifest.write_text(json.dumps(doc))
        with contextlib.closing(sqlite3.connect(lock)) as db:
            db.execute("BEGIN EXCLUSIVE")
            request("remove", "--confirm", status="error", reason="busy")
        expect(not (root / "removing.json").exists(), "busy removal disabled the command")
        request("remove", "--confirm", status="removed")
        restored = command.read_bytes() if WINDOWS else os.readlink(command)
        expect(previous == restored and entry.is_file(), "lost previous install")
        expect(preferences.read_bytes() == consent and not (state / "cli-native-updates.json").exists(),
               "imported network preferences")
