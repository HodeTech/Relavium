"""Run the piped Bash installer offline, with only test doubles on PATH."""

from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


INSTALLER = (Path(__file__).resolve().parents[2] / "site/install.sh").read_text()
NODE = shutil.which("node")


class InstallerTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.assertIsNotNone(NODE)
        # Exercise the actual version predicate against a simulated Node version.
        self.program("node", """
[[ "$1" == -e ]] || exit 2
exec "$NODE" -e 'Object.defineProperty(process.versions, "node", {value: process.env.VERSION});'"$2"
""")
        self.program("npm", """
if [[ "$1" == --version ]]; then exit "$NPM_STATUS"; fi
printf '%s\\n' "$@" >> arguments
exit "$INSTALL_STATUS"
""")

    def program(self, name, content):
        path = self.root / name
        path.write_text("#!/bin/bash\n" + content)
        path.chmod(0o700)

    def pipe(self, script=INSTALLER, **changes):
        env = dict(PATH=str(self.root), NODE=NODE, VERSION="22.0.0", NPM_STATUS="0",
                   INSTALL_STATUS="0", HOME=str(self.root))
        return subprocess.run(["/bin/bash"], input=script, cwd=self.root, text=True,
                              capture_output=True, env={**env, **changes})

    def refused(self, result, reason):
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(reason, result.stderr)
        self.assertFalse((self.root / "arguments").exists())

    def test_missing_node(self):
        (self.root / "node").unlink()
        self.refused(self.pipe(), "Node.js 22")

    def test_old_node(self):
        self.refused(self.pipe(VERSION="21.7.3"), "Node.js 22")

    def test_missing_npm(self):
        (self.root / "npm").unlink()
        self.refused(self.pipe(), "npm")

    def test_broken_npm(self):
        self.refused(self.pipe(NPM_STATUS="1"), "npm")

    def test_failure_propagates(self):
        result = self.pipe(INSTALL_STATUS="42")
        self.assertEqual(result.returncode, 42)
        self.assertNotIn("Installed", result.stdout)

    def test_incomplete_pipe(self):
        self.pipe(script=INSTALLER.rsplit("install_relavium", 1)[0])
        self.assertFalse((self.root / "arguments").exists())

    def test_install(self):
        for version in ("22.0.0", "24.5.0"):
            with self.subTest(version=version):
                result = self.pipe(VERSION=version)
                self.assertEqual(result.returncode, 0, result.stderr)
                args = self.root / "arguments"
                self.assertEqual(args.read_text().splitlines(), ["install", "-g", "relavium"])
                args.unlink()


if __name__ == "__main__":
    unittest.main()
