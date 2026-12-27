"""Native bootstrap previews use disposable payloads and never contact a service."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

import test_promotion as publication

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "website"))
from native_installers import approved, handoff, preview, scripts, sha, TARGET


def release(target, content):
    ext = ".exe" if "windows" in target else ""
    helper = f"targets/{sha(content)}.relavium-installer-1-{target}{ext}"
    return {"version": "0.2.1", "helper": helper, "size": len(content), "bytes": 1048576}


class Preview(unittest.TestCase):
    def test_require_pinned_approval_and_checked_installer(self):
        case = publication.PromotionTest()
        case.setUp()
        self.addCleanup(case.doCleanups)
        key = case.approve()
        case.promote()
        approval = sha((case.vault / key / "approval.json").read_bytes())
        args = case.vault, case.repo.root_path, key
        with self.assertRaises(ValueError):
            approved(*args, "0" * 64)
        releases = approved(*args, approval)
        directory = case.home / "preview"
        self.assertEqual(len(preview(directory, releases)), 64)
        for name, data in scripts(releases).items():
            self.assertEqual((directory / name).read_bytes(), data)
        helper = case.vault / key / releases[publication.LINUX]["helper"]
        helper.write_bytes(b"changed")
        with self.assertRaises(ValueError):
            approved(*args, approval)

    def test_require_exact_names_and_windows_handoff(self):
        target = publication.WINDOWS
        valid = release(target, b"fixture")
        result = scripts({target: valid})
        self.assertIn(sha(result["install-v1.ps1"]).encode(), result["install-v1.cmd"])
        self.assertNotIn(b"bypass", result["install-v1.cmd"].lower())
        for field, value in [("size", False), ("version", "0.0.1\n"),
                             ("bytes", 0), ("helper", valid["helper"] + "& other")]:
            with self.assertRaises(ValueError):
                scripts({target: {**valid, field: value}})
        self.assertIsNone(TARGET.fullmatch("aarch64-unknown-linux-musl"))

    @unittest.skipIf(os.name == "nt" or getattr(os, "geteuid", lambda: 0)() == 0, "non-root Unix")
    def test_shell_detection_and_integrity_before_execution(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp).resolve()
            path = work / "tools"
            path.mkdir()

            def tool(name, body):
                file = path / name
                file.write_text("#!/bin/sh\n" + body + "\n")
                file.chmod(0o700)

            tool("uname", 'if [ "$1" = -m ]; then echo "$ARCH"; else echo "$SYSTEM"; fi')
            tool("sysctl", 'echo "$TRANSLATED"')
            tool("getconf", 'echo "$LIBC"')
            tool("ldd", 'echo "$LIBC" >&2; exit 1')
            tool("curl", """while [ "$1" != "-o" ]; do echo "$1" >> request; shift; done
cp input "$2"
exit "$CODE" """)
            data = b'#!/bin/sh\nprintf "%s" "$1" > ran\n'
            targets = ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu", "x86_64-unknown-linux-musl"]
            file = scripts({t: release(t, data) for t in targets})["install-v1.sh"]
            if shutil.which("shellcheck"):
                subprocess.run(["shellcheck", "-"], input=file, check=True)

            def attempt(expected=None, content=data, **settings):
                (work / "request").unlink(missing_ok=True)
                (work / "ran").unlink(missing_ok=True)
                (work / "input").write_bytes(content)
                env = dict(SYSTEM="Linux", ARCH="x86_64", LIBC="glibc 2.34", CODE="0",
                           PATH=str(path) + os.pathsep + "/usr/bin:/bin", TMPDIR=str(work))
                result = subprocess.run(["bash"], cwd=work, env={**env, **settings}, input=file,
                                        capture_output=True, timeout=15)
                self.assertFalse(list(work.glob("relavium.*")))
                if expected:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual((work / "ran").read_text(), "setup")
                    self.assertIn("https://downloads.rehearsal.invalid/" + release(expected, data)["helper"],
                                  (work / "request").read_text())
                else:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertFalse((work / "ran").exists())

            attempt(targets[0], SYSTEM="Darwin", TRANSLATED="1")
            attempt(targets[1])
            attempt(targets[2], LIBC="musl libc")
            attempt(ARCH="i386")
            attempt(LIBC="glibc 2.33")
            attempt(ARCH="arm64", LIBC="musl libc")
            self.assertFalse((work / "request").exists())
            attempt(CODE="22")
            attempt(content=data[:-1])
            attempt(content=data.replace(b"ran", b"bad"))

    @unittest.skipUnless(os.name == "nt", "Windows PowerShell and CMD")
    def test_windows_native_and_emulated_shells(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            (work / "stub.rs").write_text(
                'fn main(){assert_eq!(std::env::args().nth(1).unwrap(),"setup");'
                'std::fs::write("ran","ok").unwrap();}')
            subprocess.run(["rustc", "stub.rs", "-o", "input.exe"], cwd=work, check=True)
            binary = (work / "input.exe").read_bytes()
            result = scripts({publication.WINDOWS: release(publication.WINDOWS, binary)})
            # Exercise the real verification, executable launch and cleanup with
            # local bytes instead of an HTTP request in elevated hosted runners.
            original = result["install-v1.ps1"].decode("ascii")
            fixture = (original[:original.index("    $user =")] +
                       original[original.index("    $url ="):original.index("            $request =")] +
                       "            $output.Write([IO.File]::ReadAllBytes('input.exe'),0,$size)\n" +
                       original[original.index("        } catch {"):])
            (work / "test.ps1").write_text(fixture)
            env = dict(os.environ, PROCESSOR_ARCHITECTURE="x86", PROCESSOR_ARCHITEW6432="AMD64")
            for host in ("powershell", "pwsh"):
                args = [host, "-NoProfile", "-NonInteractive", "-File", "test.ps1"]
                for content in [binary, binary[:-1], binary[:-1] + bytes([binary[-1] ^ 1])]:
                    (work / "ran").unlink(missing_ok=True)
                    (work / "input.exe").write_bytes(content)
                    r = subprocess.run(args, cwd=work, env=env, timeout=30, capture_output=True)
                    self.assertEqual(r.returncode == 0, content == binary, r.stderr[:256])
                    self.assertEqual((work / "ran").exists(), content == binary)

            # Preserve the CMD handoff, including the digest check, while
            # substituting local bytes for its PowerShell download.
            cmd = handoff(fixture.encode("ascii")).decode("ascii")
            local = (cmd[:cmd.index("$r=")] + "$b=[IO.File]::ReadAllBytes('test.ps1');" +
                     cmd[cmd.index("$h="):])
            (work / "test.cmd").write_bytes(local.encode("ascii"))
            (work / "input.exe").write_bytes(binary)
            for content in [fixture, fixture + "# different bytes"]:
                (work / "ran").unlink(missing_ok=True)
                (work / "test.ps1").write_bytes(content.encode("ascii"))
                r = subprocess.run(["cmd", "/d", "/c", "test.cmd"], cwd=work, env=env,
                                   timeout=35, capture_output=True)
                self.assertEqual(r.returncode == 0, content == fixture, r.stderr[:256])
                self.assertEqual((work / "ran").exists(), content == fixture)
