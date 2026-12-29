"""Exercise the piped Bash installer offline, including npm's directory rebuild."""

import html
import json
import os
from pathlib import Path
import shutil
import sys
import subprocess
import tempfile
import time
import unittest

INSTALLER = (Path(__file__).resolve().parents[2] / "site/install.sh").read_text()
NODE = shutil.which("node")
NPM = shutil.which("npm")

# No registry requests. The double creates local packages for the install phase.
# The rebuild phase uses the real npm on synthetic packages with marker hooks.
FAKE_NPM = r"""#!/usr/bin/env node
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const tools = __dirname;
const scenario = fs.readFileSync(path.join(tools, 'scenario'), 'utf8');
const args = process.argv.slice(2);
const json = (name, data) => fs.writeFileSync(name, JSON.stringify(data));
fs.appendFileSync(path.join(tools, 'calls'), JSON.stringify(args) + '\n');
assert.ok(!process.env.NPM_TOKEN && !process.env.NODE_OPTIONS && !process.env.NODE_PATH);
assert.ok(fs.existsSync('package.json'));
if (args[0] === 'config') {
  if (scenario === 'broken') process.exit(17);
  if (scenario === 'prefix') {
    require('node:child_process').execFileSync(path.join(tools, 'real-npm'), args,
      {stdio: 'inherit'});
    process.exit(0);
  }
  console.log('ignore-scripts=' + (process.env.npm_config_ignore_scripts || 'false'));
  console.log('strict-allow-scripts=' + (scenario === 'strict'));
  console.log('allow-scripts=' + (process.env.npm_config_allow_scripts ?? ''));
  process.exit(0);
}
assert.equal(args[args.indexOf('--prefix') + 1], process.cwd());
assert.equal(args[args.indexOf('--registry') + 1], 'https://registry.npmjs.org/');
assert.equal(process.env.HOME, path.join(process.cwd(), 'temporary'));
assert.ok(!process.env.NPM_CONFIG_REGISTRY);
if (scenario === 'transport') {
  for (const key of ['HTTP_PROXY', 'https_proxy', 'ALL_PROXY', 'no_proxy']) {
    assert.equal(process.env[key], key + '.invalid');
  }
  assert.equal(process.env.NODE_EXTRA_CA_CERTS, path.join(tools, 'ca.pem'));
  assert.equal(process.env.SSL_CERT_FILE, path.join(tools, 'ca.pem'));
  assert.equal(process.env.SSL_CERT_DIR, tools);
  for (const key of ['npm_config_proxy', 'NPM_CONFIG_CAFILE', 'npm_config_strict_ssl',
                     'NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_AUTH_TOKEN']) {
    assert.equal(process.env[key], undefined);
  }
}
if (args[0] === 'rebuild') {
  assert.equal(args[1], './node_modules/better-sqlite3');
  if (scenario === 'no-build') process.exit(0);
  if (scenario === 'fail-build') process.exit(65);
  require('node:child_process').execFileSync(path.join(tools, 'real-npm'), args, {
    env: { ...process.env, npm_config_offline: 'true', PATH: tools + ':/usr/bin:/bin' }
  });
  for (const dir of ['other', 'other/node_modules/better-sqlite3']) {
    assert.ok(!fs.existsSync('node_modules/' + dir + '/ran'));
  }
  process.exit(0);
}
assert.equal(args[0], 'install');
assert.ok(args.includes('--ignore-scripts') && args.includes('--omit=dev'));
assert.ok(args.includes('--engine-strict'));
assert.ok(args.includes('--package-lock=true') && args.includes('--save-exact'));
if (scenario === 'fail') { console.error('PRIVATE_OUTPUT'); process.exit(42); }
if (scenario === 'grandchild') {
  require('node:child_process').spawn(process.execPath, ['-e', `
    process.on('SIGTERM', () => {});
    const root = process.argv[1] + '/';
    const fs = require('node:fs');
    fs.writeFileSync(root + 'waiting', '');
    setTimeout(() => fs.writeFileSync(root + 'survived', ''), 3000);
  `, tools], {stdio: 'ignore'});
  return;
}
if (scenario === 'wait' || scenario === 'timeout') {
  process.on('SIGTERM', () => { if (scenario === 'timeout') process.exit(0); });
  fs.writeFileSync(path.join(tools, 'waiting'), '');
  setInterval(() => {}, 1000);
  return;
}
const target = args.find(s => s.startsWith('relavium@')).split('@')[1];
const version = target === 'latest' ? '0.2.0' : target;
const root = JSON.parse(fs.readFileSync('package.json', 'utf8'));
root.dependencies = { relavium: version, other: '1.0.0' };
json('package.json', root);
const packages = { '': root };
function fixture(dir, name, version, extra) {
  const key = 'node_modules/' + dir;
  fs.mkdirSync(key, {recursive: true});
  json(key + '/package.json', {name, version, ...extra});
  packages[key] = {version, ...extra, integrity: 'sha512-' + 'A'.repeat(86) + '==',
    resolved: 'https://registry.npmjs.org/' + name + '/-/' + name + '-' + version + '.tgz'};
}
fixture('relavium', 'relavium', version, {bin: {relavium: 'dist/index.js'},
  dependencies: {'better-sqlite3': '12.11.1'}});
const hook = { scripts: {install: `node -e "require('fs').writeFileSync('ran','1')"`} };
fixture('better-sqlite3', 'better-sqlite3', '12.11.1', hook);
fixture('other', 'other', '1.0.0', {...hook, dependencies: {'better-sqlite3': '12.11.1'}});
fixture('other/node_modules/better-sqlite3', 'better-sqlite3', '12.11.1', hook);
if (scenario === 'nested') fixture('relavium/node_modules/better-sqlite3', 'better-sqlite3', '12.11.1', hook);
if (scenario === 'metadata') packages['node_modules/better-sqlite3'].resolved = 'file:other';
if (scenario === 'integrity') delete packages['node_modules/relavium'].integrity;
json('package-lock.json', {lockfileVersion: 3, packages});
json('node_modules/.package-lock.json', {lockfileVersion: 3, packages});
fs.mkdirSync('node_modules/relavium/dist');
const reported = scenario === 'mismatch' ? '0.0.0' : version;
fs.writeFileSync('node_modules/relavium/dist/index.js',
  '#!/usr/bin/env node\nif (process.argv[2] !== "--version" || process.env.https_proxy) process.exit(2);\nconsole.log("' + reported + '");\n',
  {mode: 0o700});
fs.writeFileSync('node_modules/better-sqlite3/index.js', `
module.exports = class {
  constructor(name) {
    if (name !== ':memory:') return new (require('node:sqlite').DatabaseSync)(name);
    if (!require('node:fs').existsSync(__dirname + '/ran')) throw Error();
  }
  prepare(q) { if (q !== 'SELECT 1') throw Error(); return this; }
  pluck() { return this; }
  get() { return 1; }
  close() {}
};`);
"""


class InstallerTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="relavium test ")
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.tools = self.root / "bin"
        self.tools.mkdir()
        self.home = self.root / "home"
        self.home.mkdir()
        self.project = self.root / "project"
        self.project.mkdir()
        self.launcher = self.home / ".local/bin/relavium"
        self.store = self.home / ".local/share/relavium-cli"
        self.assertTrue(NODE and NPM)
        (self.tools / "node").symlink_to(NODE)
        (self.tools / "real-npm").symlink_to(NPM)
        (self.tools / "npm").write_text(FAKE_NPM)
        (self.tools / "npm").chmod(0o700)
        self.calls = self.tools / "calls"

    def pipe(self, *args, scenario="", script=INSTALLER, **changes):
        (self.tools / "scenario").write_text(scenario)
        env = dict(PATH=str(self.tools), HOME=str(self.home), NPM_TOKEN="PRIVATE",
                   NPM_CONFIG_REGISTRY="invalid", NODE_OPTIONS="-invalid", NODE_PATH=".")
        result = subprocess.run(["/bin/bash", "-s", "--", *args], input=script,
                                cwd=self.project, text=True, timeout=25,
                                capture_output=True, env={**env, **changes})
        self.assertNotIn("PRIVATE", result.stderr + result.stdout)
        self.assertEqual(list(self.project.iterdir()), [])
        return result

    def refused(self, result, reason):
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(reason, result.stderr)
        self.assertFalse(self.calls.exists())
        self.assertFalse(self.launcher.is_symlink())

    def test_published_pipeline_reports_download_and_install_failures(self):
        command = "(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash)"
        root = Path(__file__).resolve().parents[2]
        # The terminal selector restores the single HTML command when switching back to Bash.
        for file, count in (("README.md", 1), ("site/index.html", 1), ("site/docs/index.html", 2),
                            ("site/script.js", 0), ("docs/usermanuals/en/getting-started/installation.md", 1),
                            ("docs/usermanuals/tr/getting-started/installation.md", 1)):
            text = " ".join(html.unescape((root / file).read_text()).split())
            self.assertEqual(text.count(command), count, file)
        # Only run the fixed command with a shell function in place of the network client.
        for download, status, output in (("return 22", 22, ""),
                                         ("echo 'exit 7'", 7, ""),
                                         ("echo 'echo installed'", 0, "installed")):
            with self.subTest(download=download):
                result = subprocess.run(["/bin/bash", "-c", "curl() { " + download + "; }\n" + command],
                                        env={"PATH": "/bin:/usr/bin"}, capture_output=True, text=True, timeout=5)
                self.assertEqual(result.returncode, status, result.stderr)
                self.assertEqual(result.stdout.strip(), output)

    def test_usage_and_truncated_pipe(self):
        self.assertIn("--version", self.pipe("--help").stdout)
        self.assertIn("--version", self.pipe("-h").stdout)
        for args in [("--help", "extra"), ("--version",), ("--version", "../local"), ("--version", "1.2.3", "extra"),
                     ("--version", "latest"), ("--force",), ("--version", "01.2.3")]:
            self.refused(self.pipe(*args), "Usage")
        self.refused(self.pipe(SUDO_USER="user"), "without sudo")
        self.pipe(script=INSTALLER[:INSTALLER.rindex("\nRELAVIUM_INSTALL")])
        self.pipe(script=INSTALLER.rsplit("\nif [[", 1)[0])
        self.assertFalse(self.calls.exists())

    def cancel(self, scenario):
        (self.tools / "scenario").write_text(scenario)
        script = self.root / "install.sh"
        script.write_text(INSTALLER)
        with subprocess.Popen(["/bin/bash", script], cwd=self.project, text=True,
                              env=dict(HOME=str(self.home), PATH=str(self.tools)),
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as job:
            try:
                deadline = time.monotonic() + 10
                while not (self.tools / "waiting").exists():
                    self.assertIsNone(job.poll())
                    self.assertLess(time.monotonic(), deadline)
                    time.sleep(0.05)
                job.terminate()
                out, err = job.communicate(timeout=10)
            finally:
                if job.poll() is None:
                    job.kill()
        self.assertNotEqual(job.returncode, 0)
        self.assertIn("cancelled", err)
        self.assertNotIn("Installed", out)
        self.assertFalse(self.launcher.is_symlink())
        self.assertEqual(list(self.store.iterdir()), [])

    def test_cancel_install(self):
        self.cancel("wait")

    def test_cancel_hook_after_npm_exits(self):
        self.cancel("grandchild")
        time.sleep(3.1)
        self.assertFalse((self.tools / "survived").exists())

    def test_missing_and_old_node(self):
        self.refused(self.pipe(PATH=""), "Node.js 22")
        self.refused(self.pipe(PATH="../bin:."), "Node.js 22")
        node = self.tools / "node"
        node.unlink()
        self.refused(self.pipe(), "Node.js 22")
        node.write_text("""#!/bin/bash
[[ "$1" == -e ]] || exit 2
exec "$REAL_NODE" -e 'Object.defineProperty(process.versions, "node", {value:"21.7.3"});'"$2"
""")
        node.chmod(0o700)
        self.refused(self.pipe(REAL_NODE=NODE), "Node.js 22")

    def test_timeout_is_not_success_even_if_child_exits_zero(self):
        short = INSTALLER.replace("}, 300000);", "}, args[0] === 'install' ? 1200 : 300000);")
        self.assertNotEqual(short, INSTALLER)
        result = self.pipe(scenario="timeout", script=short)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("timed out", result.stderr)
        self.assertNotIn("Installed", result.stdout)
        self.assertEqual(list(self.store.iterdir()), [])

    def test_missing_npm(self):
        (self.tools / "npm").unlink()
        self.refused(self.pipe(), "npm")

    def test_policy_and_failed_download(self):
        for options, code, reason in [
                ({"scenario": "broken"}, 17, "npm --version"),
                ({"npm_config_ignore_scripts": "true"}, 1, "restricts"),
                ({"scenario": "strict"}, 1, "restricts"),
                ({"scenario": "fail"}, 42, "Download failed")]:
            result = self.pipe(**options)
            self.assertEqual(result.returncode, code, result.stderr)
            self.assertIn(reason, result.stderr)
            self.assertNotIn("Installed", result.stdout)
            self.assertEqual(list(self.store.iterdir()), [])
        self.assertEqual(self.calls.read_text().count('"install"'), 1)

    def test_package_checks_precede_build(self):
        for scenario in ["metadata", "integrity", "nested"]:
            with self.subTest(scenario=scenario):
                result = self.pipe(scenario=scenario)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Unexpected", result.stderr)
                self.assertNotIn("rebuild", self.calls.read_text())
                self.assertEqual(list(self.store.iterdir()), [])

    def test_explicit_script_policy(self):
        self.assertIn("restricts", self.pipe(npm_config_allow_scripts="").stderr)
        for packages in ["other", "better-sqlite3@12.11.0", "better-sqlite3@^12.0.0 || 12.11.1"]:
            result = self.pipe(npm_config_allow_scripts=packages)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("restricts", result.stderr)
            self.assertNotIn("rebuild", self.calls.read_text())
        for packages in ["better-sqlite3", "other, better-sqlite3@12.11.1",
                         "better-sqlite3@*", "better-sqlite3@12.11.0 || 12.11.1"]:
            result = self.pipe(npm_config_allow_scripts=packages)
            self.assertEqual(result.returncode, 0, result.stderr)

    def test_prefix_policy(self):
        config = self.root / "prefix/etc/npmrc"
        config.parent.mkdir(parents=True)
        config.write_text("ignore-scripts=true\n")
        result = self.pipe(scenario="prefix", NPM_CONFIG_PREFIX="../prefix")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("restricts", result.stderr)
        self.assertNotIn('"install"', self.calls.read_text())

    def test_transport_only_for_download_and_build(self):
        (self.tools / "ca.pem").touch()
        proxies = {key: key + ".invalid" for key in ("HTTP_PROXY", "https_proxy", "ALL_PROXY", "no_proxy")}
        result = self.pipe(scenario="transport", **proxies, NODE_EXTRA_CA_CERTS="../bin/ca.pem",
                           SSL_CERT_FILE="../bin/ca.pem", SSL_CERT_DIR="../bin", NODE_AUTH_TOKEN="PRIVATE",
                           npm_config_proxy="invalid", NPM_CONFIG_CAFILE="invalid",
                           npm_config_strict_ssl="false", NODE_TLS_REJECT_UNAUTHORIZED="0")
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_launcher_checks_abi_before_starting_cli(self):
        result = self.pipe("--version", "0.2.0")
        self.assertEqual(result.returncode, 0, result.stderr)
        probe = self.tools / "abi.cjs"
        probe.write_text("Object.defineProperty(process.versions, 'modules', {value: 'different'});")
        result = subprocess.run([NODE, "--require", probe, self.launcher, "--version"],
                                cwd=self.project, capture_output=True, text=True, timeout=10)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, "")
        self.assertIn("SQLite", result.stderr)
        self.assertIn("install.sh | bash -s -- --version 0.2.0", result.stderr)

    def test_protect_unrelated_files(self):
        self.launcher.parent.mkdir(parents=True)
        self.launcher.write_text("keep")
        self.refused(self.pipe(), "already exists")
        self.assertEqual(self.launcher.read_text(), "keep")
        self.launcher.unlink()
        self.launcher.symlink_to(self.root / "missing")
        self.assertIn("already exists", self.pipe().stderr)
        self.assertEqual(os.readlink(self.launcher), str(self.root / "missing"))
        self.launcher.unlink()
        self.store.rmdir()
        self.store.symlink_to(self.project)
        self.refused(self.pipe(), "permissions")

    def test_refuse_a_stage_redirected_outside_the_store(self):
        result = self.pipe()
        self.assertEqual(result.returncode, 0, result.stderr)
        before = self.launcher.readlink()
        outside = self.root / "unmanaged"
        before.parent.rename(outside)
        before.parent.symlink_to(outside, target_is_directory=True)
        self.assertIn("already exists", self.pipe().stderr)
        self.assertEqual(self.launcher.readlink(), before)
        self.assertTrue((outside / "relavium.mjs").is_file())

    def test_embedded_update_handoff(self):
        first = self.pipe("--version", "0.1.1")
        self.assertEqual(first.returncode, 0, first.stderr)
        previous = self.launcher.resolve(strict=True)
        request = dict(stage=str(previous.parent), version="0.2.0", integrity="sha512-" + "A"*86 + "==")
        # The two generated downloads inline the same modules as the CLI bundle.
        # Apply its one request substitution and point execPath at the fixture's Node/npm pair.
        program = INSTALLER.split("<<'RELAVIUM_INSTALL'\n")[1].split("\nRELAVIUM_INSTALL\n")[0]
        marker = "const updateRequest = null;"
        self.assertEqual(program.count(marker), 1)
        program = program.replace(marker, "const updateRequest = JSON.parse(process.env.RELAVIUM_UPDATE_REQUEST);")
        driver = """
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const child = spawn(process.execPath, ['--input-type=commonjs', '-', '--version', '0.2.0'], {
  stdio: ['pipe', 'ignore', 'inherit', 'ipc'],
});
child.stdin.end("process.execPath = process.env.PATH + '/node';\\n" + fs.readFileSync(0));
child.on('message', message => {
  console.log(message);
  if (process.argv[1] === 'disconnect') child.disconnect();
  else child.send(process.argv[1]);
});
process.exitCode = 12;
child.on('exit', code => { process.exitCode = code ?? 1; });
"""
        for answer in ("integrity", "stage", "disconnect", "deny", "activate"):
            with self.subTest(answer=answer):
                data = request.copy()
                if answer == "integrity":
                    data["integrity"] = "sha512-" + "B"*86 + "=="
                if answer == "stage":
                    data["stage"] = str(self.project)
                result = subprocess.run([NODE, "-e", driver, answer], text=True, input=program,
                                        capture_output=True, timeout=25, cwd=previous.parent,
                                        env=dict(PATH=str(self.tools), HOME=str(self.home),
                                                 RELAVIUM_UPDATE_REQUEST=json.dumps(data)))
                expected = "" if answer in ("integrity", "stage") else "ready"
                self.assertEqual(result.stdout.strip(), expected, result.stderr)
                self.assertEqual(result.returncode == 0, answer == "activate", result.stderr)
                if answer != "activate":
                    self.assertEqual(self.launcher.resolve(strict=True), previous)
                    self.assertEqual(list(self.store.iterdir()), [previous.parent])
        self.assertNotEqual(self.launcher.resolve(strict=True), previous)
        self.assertTrue(previous.exists())

    def test_activation_and_rollback(self):
        profile = self.home / ".zshrc"
        profile.write_text("keep")
        result = self.pipe("--version", "0.1.1")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('"$HOME/.local/bin/relavium" --help', result.stdout)
        self.assertIn("export PATH", result.stdout)
        first = self.launcher.resolve(strict=True)
        self.assertIn("relavium@0.1.1", self.calls.read_text())
        for scenario in ["no-build", "fail-build", "mismatch", "fail"]:
            with self.subTest(scenario=scenario):
                result = self.pipe(scenario=scenario)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn("Installed", result.stdout)
                self.assertEqual(self.launcher.resolve(strict=True), first)
                self.assertEqual(len(list(self.store.iterdir())), 1)
        result = self.pipe(PATH=str(self.launcher.parent) + ":" + str(self.tools))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Open Home: relavium", result.stdout)
        self.assertIn("back up", result.stdout)
        self.assertNotIn("export PATH", result.stdout)
        self.assertNotEqual(self.launcher.resolve(strict=True), first)
        self.assertTrue(first.is_file())
        self.assertFalse(list(self.store.glob("*/temporary")))
        self.assertEqual(profile.read_text(), "keep")
        coordinator = self.home / ".relavium" / "cli-install.lock"
        self.assertEqual(list(coordinator.parent.iterdir()), [coordinator])
        self.assertEqual(coordinator.read_bytes(), b"")
        import sqlite3
        db = sqlite3.connect(coordinator)
        try:
            db.execute("PRAGMA journal_mode=MEMORY")
            db.execute("BEGIN EXCLUSIVE")
            stages = set(self.store.iterdir())
            current = self.launcher.resolve(strict=True)
            result = self.pipe()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Close other installers", result.stderr)
            self.assertEqual(self.launcher.resolve(strict=True), current)
            self.assertEqual(set(self.store.iterdir()), stages)
        finally:
            db.close()
        journal = coordinator.with_name(coordinator.name + "-journal")
        journal.write_bytes(b"other application")
        self.assertNotEqual(self.pipe().returncode, 0)
        self.assertEqual(journal.read_bytes(), b"other application")
        journal.unlink()
        # Simulate a prior installer that died during a disk-backed claim.
        crash = "import os, sqlite3, sys; db = sqlite3.connect(sys.argv[1]); db.execute('BEGIN EXCLUSIVE'); os._exit(9)"
        self.assertEqual(subprocess.run([sys.executable, "-c", crash, coordinator],
                                        timeout=5).returncode, 9)
        result = self.pipe()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(journal.exists())
        self.assertEqual(coordinator.read_bytes(), b"")

    def test_shadowed_command(self):
        (self.tools / "relavium").write_text("#!/bin/bash\nexit 9\n")
        (self.tools / "relavium").chmod(0o700)
        result = self.pipe(SHELL="/usr/bin/fish")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("comes first", result.stdout)
        self.assertIn("fish_add_path --move", result.stdout)
        self.assertIn('Open Home: "$HOME/.local/bin/relavium"', result.stdout)

    def test_previous_global_command(self):
        (self.tools / "relavium").symlink_to(NODE)
        result = self.pipe(PATH=str(self.launcher.parent) + ":" + str(self.tools))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("hash -r", result.stdout)
        self.assertIn("back up", result.stdout)
        self.assertIn("Open Home: relavium", result.stdout)


if __name__ == "__main__":
    unittest.main()
