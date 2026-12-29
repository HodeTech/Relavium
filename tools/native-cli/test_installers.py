"""Native bootstrap previews use disposable payloads and never contact a service."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import test_promotion as publication

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "website"))
from native_installers import (HERE, TARGET, approved, handoff, preview, preview_output, production_preview,
                               scripts, sha, windows_commands)


BASH_INSTALLER = "install-v1.sh"


def release(target, content):
    ext = ".exe" if "windows" in target else ""
    helper = f"targets/{sha(content)}.relavium-installer-1-{target}{ext}"
    return {"version": "0.2.1", "helper": helper, "size": len(content), "bytes": 1048576}


class Preview(unittest.TestCase):
    def test_preview_requires_a_fresh_destination_in_a_private_workspace(self):
        with tempfile.TemporaryDirectory() as temp:
            parent = Path(temp).resolve()
            out = parent / "İstanbul preview"
            self.assertEqual(preview_output(out), out)
            for bad in (parent, parent / ".." / "preview", HERE / "preview"):
                with self.subTest(path=bad), self.assertRaises(ValueError):
                    preview_output(bad)
            if os.name != "nt":
                alias = parent / "alias"
                alias.symlink_to(parent)
                with self.assertRaises(ValueError):
                    preview_output(alias / "other")
                parent.chmod(0o750)
                with self.assertRaises(ValueError):
                    preview_output(out)

    def approved_fixture(self):
        case = publication.PromotionTest()
        case.setUp()
        self.addCleanup(case.doCleanups)
        key = case.approve()
        case.promote()
        approval = sha((case.vault / key / "approval.json").read_bytes())
        return case, key, approval

    def test_require_pinned_approval_and_checked_installer(self):
        case, key, approval = self.approved_fixture()
        args = case.vault, case.repo.root_path, key
        with self.assertRaises(ValueError):
            approved(*args, "0" * 64)
        releases = approved(*args, approval)
        directory = case.home / "preview"
        with patch.dict(sys.modules, {"fcntl": None}):
            self.assertEqual(len(preview(directory, releases)), 64)
        for name, data in scripts(releases).items():
            self.assertEqual((directory / name).read_bytes(), data)
        helper = case.vault / key / releases[publication.LINUX]["helper"]
        helper.write_bytes(b"changed")
        with self.assertRaises(ValueError):
            approved(*args, approval)

    def test_rehearsal_cli_reads_the_local_root_and_rejects_path_overrides(self):
        case, key, approval = self.approved_fixture()
        directory = case.home / "cli-preview"
        command = [sys.executable, "-B", HERE / "native_installers.py", "--rehearsal",
                   "--vault", case.vault, "--inventory", key, "--approval", approval, "--out", directory]
        folder = case.repo.root_path.parent
        refused = subprocess.run([*command, "--root", "../other.json"], cwd=folder,
                                 capture_output=True, timeout=30)
        self.assertEqual(refused.returncode, 2)
        self.assertFalse(directory.exists())
        rendered = subprocess.run(command, cwd=folder, capture_output=True, check=True, timeout=60)
        self.assertRegex(rendered.stdout.strip(), rb"^[0-9a-f]{64}$")
        self.assertTrue((directory / BASH_INSTALLER).is_file())

    def test_production_does_not_accept_a_rehearsal_or_root_override(self):
        case, key, approval = self.approved_fixture()
        directory = case.home / "preview"
        with self.assertRaises(ValueError):
            production_preview(directory, case.vault, key, approval)
        result = subprocess.run([
            sys.executable, "-B", HERE / "native_installers.py", "--production-preview",
            "--root", case.repo.root_path, "--vault", case.vault, "--inventory", key,
            "--approval", approval, "--out", directory], capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 2)
        self.assertIn(b"--root", result.stderr)
        self.assertFalse(directory.exists())

    def test_reviewed_production_preview_pins_all_entry_points(self):
        case, key, approval = self.approved_fixture()
        directory = case.home / "preview"
        head = publication.reviewed(case.vault, key)
        # Only the renderer is exercised with this synthetic production authority.
        # Never install a test root in the production trust path.
        with patch("inventory.production_review", return_value=head) as review:
            def render():
                return production_preview(directory, case.vault, key, approval)

            with self.assertRaises(ValueError):
                render()
            head["purpose"] = "native-production-release"
            proof = head["proofs"][publication.LINUX]
            for obj, change in [
                (head, {"proofs": {}}),
                (head["plan"], {"targets": [publication.LINUX, publication.WINDOWS]}),
                (head["plan"], {"action": "withdraw"}),
                (proof, {"signing": None}),
                (proof["build"], {"testRootSha256": head["root"]}),
                (proof["build"], {"hostProfile": "local-fixtures"}),
                (proof["build"], {"rootSha256": "0" * 64}),
                (proof["checks"], {"helper": "0" * 64}),
                (head["channels"][publication.LINUX], {"stable": "0.2.2"}),
            ]:
                with self.subTest(fields=list(change)), patch.dict(obj, change):
                    with self.assertRaises(ValueError):
                        render()
                    self.assertFalse(directory.exists())
            review.reset_mock()
            self.assertEqual(len(render()), 64)
            review.assert_called_once_with(case.vault, key, approval)
        page = (directory / "index.html").read_bytes()
        controls = (directory / "script.js").read_bytes()
        bash = (directory / BASH_INSTALLER).read_bytes()
        ps = (directory / "install-v1.ps1").read_bytes()
        cmd = (directory / "install-v1.cmd").read_bytes()
        self.assertIn(proof["helper"].encode(), page)
        self.assertIn(proof["checks"]["helper"].encode(), bash)
        self.assertIn(sha(bash).encode(), page)
        self.assertIn(b"https://relavium.ai/install-v1.sh", page)
        for entry in (controls, cmd):
            self.assertIn(sha(ps).encode(), entry)
            self.assertIn(b"https://relavium.ai/install-v1.ps1", entry)
        self.assertIn(b'<bdi dir="ltr">https://downloads.relavium.ai</bdi>', page)
        for entry in (controls, bash, ps):
            self.assertIn(b"https://downloads.relavium.ai/", entry)
        self.assertNotIn(b"rehearsal.invalid", page + controls + bash + ps + cmd)
        for name in ("install.sh", "install.ps1", "install.cmd"):
            self.assertEqual((directory / name).read_bytes(), (HERE.parents[1] / "site" / name).read_bytes())

    def test_require_exact_names_and_windows_handoff(self):
        target = publication.WINDOWS
        valid = release(target, b"fixture")
        result = scripts({target: valid})
        self.assertIn(sha(result["install-v1.ps1"]).encode(), result["install-v1.cmd"])
        self.assertNotIn(b"bypass", result["install-v1.cmd"].lower())
        script = result["install-v1.ps1"]
        ps, cmd = windows_commands(script)
        self.assertIn(ps, cmd)
        self.assertEqual(cmd, result["install-v1.cmd"].decode("ascii").splitlines()[2])
        self.assertIn(f"MaxResponseContentBufferSize={len(script)};", ps)
        self.assertIn("AllowAutoRedirect=$false", ps)
        self.assertIn("StatusCode -ne 200", ps)
        self.assertIn("Timeout=", ps)
        self.assertIn(b"Get-CimInstance -ClassName Win32_Processor", script)
        self.assertNotIn(b"PROCESSOR_ARCHITECTURE", script)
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
test "$3" = "-w" && test "$4" = "%{http_code}" || exit 1
cp input "$2"
wc -c < "$2" > received
printf '%s' "$STATUS"
exit "$CODE" """)
            data = b'#!/bin/sh\nprintf "%s" "$1" > ran\n'
            targets = ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu", "x86_64-unknown-linux-musl"]
            file = scripts({t: release(t, data) for t in targets})[BASH_INSTALLER]
            if shutil.which("shellcheck"):
                subprocess.run(["shellcheck", "-"], input=file, check=True)

            def attempt(expected=None, content=data, **settings):
                (work / "request").unlink(missing_ok=True)
                (work / "ran").unlink(missing_ok=True)
                (work / "input").write_bytes(content)
                env = dict(SYSTEM="Linux", ARCH="x86_64", LIBC="glibc 2.34", CODE="0", STATUS="200",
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
            for status in ("", "206", "302", "404"):
                attempt(STATUS=status)
            attempt(content=data * 128)
            self.assertLessEqual(int((work / "received").read_text()), 1024)
            attempt(content=data[:-1])
            attempt(content=data.replace(b"ran", b"bad"))

    @unittest.skipUnless(os.name == "nt" and all(shutil.which(name)
                          for name in ("rustc", "pwsh", "powershell", "cmd")),
                         "Windows with Rust, PowerShell and CMD")
    def test_windows_native_and_emulated_shells(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            (work / "stub.rs").write_text(
                'fn main(){assert_eq!(std::env::args().nth(1).unwrap(),"setup");'
                'std::fs::write("ran","ok").unwrap();}')
            subprocess.run(["rustc", "stub.rs", "-o", "input.exe"], cwd=work, check=True)
            binary = (work / "input.exe").read_bytes()
            # These runners are elevated. Mock only elevation, the native CPU
            # report and the HTTP replies. Keep the command, pin, status check,
            # real file lock, executable launch and cleanup under test.
            def local(source, needle, reply, name, status):
                self.assertEqual(source.count(needle), 1)
                body = (f"${reply}=[Net.Http.HttpResponseMessage]::new([Net.HttpStatusCode][int]$env:{status}); "
                        f"${reply}.Content=[Net.Http.ByteArrayContent]::new([IO.File]::ReadAllBytes('{name}'))")
                return source.replace(needle, body)

            def fixture(target):
                original = scripts({target: release(target, binary)})["install-v1.ps1"].decode("ascii")
                body = original[:original.index("    $user =")] + original[original.index("    $url ="):]
                cpu = """function Get-CimInstance {
    param($ClassName,$Property,$OperationTimeoutSec)
    if ($ClassName -ne 'Win32_Processor' -or $Property -ne 'Architecture') { throw 'CPU query' }
    $env:TEST_CPU.Split(',') | ForEach-Object { [pscustomobject]@{ Architecture = [int]$_ } }
}
"""
                return local(cpu + body, "$reply = $client.GetAsync($url).GetAwaiter().GetResult()",
                             "reply", "input.exe", "TEST_REPLY").encode("ascii")

            x64 = fixture(publication.WINDOWS)
            arm = fixture("aarch64-pc-windows-msvc")
            env = dict(os.environ, PROCESSOR_ARCHITECTURE="x86", PROCESSOR_ARCHITEW6432="AMD64",
                       TEST_CPU="9", TEST_REPLY="200", TEST_SCRIPT="200")

            def attempt(args, success, script=x64, content=binary, **changes):
                (work / "ran").unlink(missing_ok=True)
                (work / "input.exe").write_bytes(content)
                (work / "test.ps1").write_bytes(script)
                r = subprocess.run(args, cwd=work, env={**env, **changes}, timeout=35, capture_output=True)
                self.assertEqual(r.returncode == 0, success, r.stderr[:256])
                self.assertEqual((work / "ran").exists(), success)

            for host in ("powershell", "pwsh"):
                args = [host, "-NoProfile", "-NonInteractive", "-File", "test.ps1"]
                attempt(args, True)
                attempt(args, False, content=binary[:-1])
                attempt(args, False, content=binary[:-1] + bytes([binary[-1] ^ 1]))
                attempt(args, False, TEST_REPLY="302")
                attempt(args, False, TEST_CPU="9,12")
                attempt(args, False, TEST_CPU="0")
                # Emulating x64 must select only the native ARM64 download.
                attempt(args, False, TEST_CPU="12", PROCESSOR_ARCHITECTURE="AMD64")
                attempt(args, True, script=arm, TEST_CPU="12", PROCESSOR_ARCHITECTURE="AMD64")

            def local_bootstrap(command):
                return local(command, "$r=$c.GetAsync('https://site.rehearsal.invalid/install-v1.ps1')"
                             ".GetAwaiter().GetResult()", "r", "test.ps1", "TEST_SCRIPT")

            ps, _ = windows_commands(x64)
            cmd = local_bootstrap(handoff(x64).decode("ascii"))
            (work / "test.cmd").write_bytes(cmd.encode("ascii"))
            for args in (["cmd", "/d", "/c", "test.cmd"],
                         *([host, "-NoProfile", "-NonInteractive", "-Command", local_bootstrap(ps)]
                           for host in ("powershell", "pwsh"))):
                attempt(args, True)
                attempt(args, False, script=x64 + b"# different bytes")
                attempt(args, False, TEST_SCRIPT="206")
