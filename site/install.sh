#!/usr/bin/env bash
# Keep the invocation last so a partial download cannot start an installation.
install_relavium() {
  set -eu
  if [[ $# == 1 && ( "${1-}" == -h || "${1-}" == --help ) ]]; then
    printf '%s\n' 'Usage: bash install.sh [--version X.Y.Z]' \
      'Install the latest published Relavium CLI or an exact release.' \
      'Requires Node.js 22+ and npm on macOS or Linux. No sudo needed.' \
      'Creates ~/.local/bin/relavium and leaves shell profiles unchanged.'
    return
  fi
  if [[ -n "${SUDO_USER-}" ]]; then
    echo 'Run this installer as your own user without sudo.' >&2
    return 1
  fi
  unset NODE_OPTIONS NODE_PATH
  # Do not look up a runtime relative to the caller's project.
  local dir safe_path=''
  local -a dirs
  IFS=: read -r -a dirs <<< "${PATH-}"
  for dir in "${dirs[@]-}"; do
    if [[ "$dir" == /* ]]; then safe_path="${safe_path:+$safe_path:}$dir"; fi
  done
  export PATH="$safe_path"
  if [[ -z "$PATH" ]] || ! type -P node >/dev/null || ! command node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
    echo 'Install Node.js 22 or newer from https://nodejs.org/ and try again.' >&2
    return 1
  fi
  if ! type -P npm >/dev/null; then
    echo 'Install npm with Node.js and check npm --version.' >&2
    return 1
  fi

  # Use Node's filesystem and process APIs on both macOS and Linux. No shell
  # evaluation of versions, paths or registry metadata. Children get no stdin.
  exec node --input-type=commonjs - "$@" <<'RELAVIUM_INSTALL'
'use strict';
// BEGIN common installer
// The website installer and the external package consumer own their temporary
// projects. Keep the engine checks strict in both. SDK 1.32.2 and 1.32.3
// accept ^1.19.9 || ^2.0.5, but node-server 2.2.0 requires Node >=22.12.
// Limit the selection to these verified parents; never rewrite a new SDK's range.
const installCompat = function installCompat(version) {
  const [major, minor] = version.split('.').map(Number);
  if (major !== 22 || minor >= 12) return {};
  const parent = '@modelcontextprotocol/sdk@1.32.2 || 1.32.3';
  const child = '@hono/node-server';
  const compatible = '~2.1.13';
  return {
    npm: { [parent]: { [child]: compatible } },
    pnpm: { [parent + '>' + child]: compatible },
  };
};
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawn } = require('node:child_process');
const windows = process.platform === 'win32';
const { PATH } = process.env;
const HOME = windows ? process.env.USERPROFILE : process.env.HOME;
const { clearTimeout, setTimeout } = require('node:timers');
const env = { PATH, LANG: 'C' };
if (windows) {
  env.SystemRoot = process.env.SystemRoot;
  env.ComSpec = path.join(env.SystemRoot, 'System32', 'cmd.exe');
  env.PATHEXT = '.COM;.EXE;.BAT;.CMD';
}
const release = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const entry = 'node_modules/relavium/dist/index.js';
const marker = '.relavium-install';
// Only the CLI build supplies an update request. Website installs have no implicit overrides.
const updateRequest = null;
const registry = 'https://registry.npmjs.org/';
const check = (ok, message) => {
  if (!ok) throw new Error(message);
};
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

let stopped = false;
let cancel;
// An in-app update must still have a live owner just before the atomic switch.
if (updateRequest) {
  process.once('disconnect', () => {
    stopped = true;
    cancel?.();
  });
}
async function authorizeActivation() {
  if (!updateRequest) return;
  check(!stopped && process.connected, 'Update cancelled.');
  const result = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 10000);
    const finish = (ok) => {
      clearTimeout(timer);
      resolve(ok);
    };
    process.once('message', (message) => finish(message === 'activate'));
    process.once('disconnect', () => finish(false));
    process.send('ready', (error) => {
      if (error) finish(false);
    });
  });
  check(result && !stopped, 'Update cancelled.');
}
// A crashed older SQLite claim may leave only the empty database's journal
// header. Allow SQLite to recover that file. Never remove sidecars ourselves.
function emptyJournal(file) {
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info) return true;
  if (
    !info.isFile() ||
    info.nlink !== 1 ||
    fs.realpathSync(file) !== file ||
    (!windows && (info.uid !== process.getuid() || (info.mode & 0o777) !== 0o600))
  )
    return false;
  const n = info.size;
  if (!n) return true;
  if (n < 512 || n > 65536 || (n & (n - 1)) !== 0) return false;
  const header = fs.readFileSync(file);
  return (
    header.length === n &&
    header.readUInt32BE(20) === n &&
    header.every((b, i) => b === 0 || (i >= 12 && i < 16) || (i >= 20 && i < 28))
  );
}

// The in-app updater already owns this SQLite claim. On the website route
// keep the same claim across the last identity check and atomic replacement.
// A new link uses no-clobber semantics, including when no state folder exists.
async function switchCommand(stage, before, publish) {
  if (updateRequest || !before) return publish();
  const message =
    'Close other installers and check ownership and permissions on ' +
    (windows
      ? String.raw`%USERPROFILE%\.relavium\cli-install.lock`
      : '~/.relavium/cli-install.lock') +
    '.';
  const dir = path.join(fs.realpathSync(HOME), '.relavium');
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })) fs.mkdirSync(dir, { mode: 0o700 });
  const info = fs.lstatSync(dir);
  check(
    info.isDirectory() &&
      fs.realpathSync(dir) === dir &&
      (windows || (info.uid === process.getuid() && (info.mode & 0o777) === 0o700)),
    message,
  );
  const lock = path.join(dir, 'cli-install.lock');
  if (!fs.lstatSync(lock, { throwIfNoEntry: false }))
    fs.writeFileSync(lock, '', { flag: 'wx', mode: 0o600 });
  const stat = fs.lstatSync(lock, { bigint: true });
  check(
    stat.isFile() &&
      stat.size === 0n &&
      stat.nlink === 1n &&
      fs.realpathSync(lock) === lock &&
      (windows || (stat.uid === BigInt(process.getuid()) && (stat.mode & 0o777n) === 0o600n)) &&
      emptyJournal(lock + '-journal') &&
      ['-wal', '-shm'].every((suffix) => !fs.lstatSync(lock + suffix, { throwIfNoEntry: false })),
    message,
  );
  // Windows keeps native DLLs loaded for the lifetime of the process.
  // Let a child own the driver and wait for its exit before discarding a stage.
  const script = `
    const Driver = require('node:module').createRequire(process.argv[1])('better-sqlite3');
    const claim = new Driver(process.argv[2], { fileMustExist: true, timeout: 0 });
    claim.exec('PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE');
    process.stdin.resume().once('end', () => claim.close());
    process.stdout.write('1');
  `;
  const child = spawn(process.execPath, ['-e', script, path.join(stage, entry), lock], {
    cwd: stage,
    env,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  });
  let switched = false;
  let failure;
  const timer = setTimeout(() => child.kill(), 10000);
  try {
    await new Promise((resolve) => {
      child.on('error', () => {
        failure = new Error(message);
      });
      child.stdin.on('error', () => child.kill());
      child.once('close', () => resolve());
      child.stdout.once('data', (ready) => {
        try {
          check(ready.toString() === '1' && !child.killed && child.exitCode === null, message);
          const held = fs.lstatSync(lock, { bigint: true });
          check(
            ['dev', 'ino', 'mode', 'size', 'ctimeNs', 'nlink'].every(
              (key) => stat[key] === held[key],
            ),
            message,
          );
          publish();
          switched = true;
        } catch (error) {
          failure = error;
        } finally {
          child.stdin.end();
        }
      });
    });
  } finally {
    clearTimeout(timer);
  }
  if (!switched) throw failure ?? new Error(message);
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    stopped = true;
    cancel?.();
  });
}

async function run(program, args, cwd, environment, hint) {
  check(!stopped, 'Installation cancelled.');
  if (updateRequest && !windows && program === 'npm') {
    // Do not resolve npm against a project-controlled PATH during an update.
    const bin = path.dirname(process.execPath);
    const bundled = path.resolve(bin, '../lib/node_modules/npm/bin/npm-cli.js');
    program = path.join(bin, 'npm');
    if (!fs.existsSync(program)) {
      check(
        fs.existsSync(bundled),
        'Use Node.js with bundled npm or update from the installation guide.',
      );
      program = process.execPath;
      args = [bundled, ...args];
    }
  }
  if (windows && program === 'npm') {
    // Use the npm shipped with this Node installation. Never invoke npm.cmd through a shell.
    const npmCli = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    check(fs.existsSync(npmCli), 'Install Node.js with bundled npm, or follow the npm guide.');
    program = process.execPath;
    args = [npmCli, ...args];
  }
  const job = spawn(program, args, {
    cwd,
    env: environment,
    stdio: ['ignore', 'pipe', 'ignore'],
    detached: !windows,
    windowsHide: true,
  });
  let force,
    timedOut = false;
  function signalGroup(signal) {
    if (!job.pid) return;
    if (windows) {
      // The group signal used on Unix is unavailable on Windows.
      const kill = path.join(env.SystemRoot, 'System32', 'taskkill.exe');
      const result = require('node:child_process').spawnSync(
        kill,
        ['/pid', String(job.pid), '/T', '/F'],
        { windowsHide: true, stdio: 'ignore', timeout: 5000 },
      );
      if (result.status !== 0) job.kill();
      return;
    }
    try {
      process.kill(-job.pid, signal);
    } catch (error) {
      if (error.code !== 'ESRCH') job.kill(signal);
    }
  }
  cancel = () => {
    if (force) return;
    signalGroup('SIGTERM');
    if (!windows) force = setTimeout(() => signalGroup('SIGKILL'), 2000);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    cancel();
  }, 300000);
  let output = '';
  job.stdout.on('data', (part) => {
    if (output.length < 4096) output += part;
  });
  const code = await new Promise((resolve) => {
    job.on('error', () => resolve(1));
    job.on('close', resolve);
  });
  clearTimeout(timer);
  // A child with its own stdio can outlive a cancelled npm group leader.
  if (force) signalGroup('SIGKILL');
  clearTimeout(force);
  cancel = undefined;
  check(!stopped, 'Installation cancelled.');
  check(!timedOut, 'Installation timed out. Check your connection and try again.');
  if (code !== 0) {
    process.exitCode = code || 1;
    throw new Error(hint);
  }
  return output.trim();
}

function verifyPackage(directory, packages, name) {
  const key = 'node_modules/' + name;
  const manifest = read(path.join(directory, key, 'package.json'));
  const record = packages[key];
  check(
    manifest.name === name &&
      release.test(manifest.version) &&
      record?.version === manifest.version &&
      record.resolved === registry + name + '/-/' + name + '-' + manifest.version + '.tgz' &&
      /^sha512-[A-Za-z0-9+/]{86}==$/.test(record.integrity),
    'Unexpected package metadata for ' + name + '. Check the release and try again.',
  );
  return manifest;
}

// Preserve config selectors for the policy query only. Resolve relative paths
// before changing npm's working directory from the caller's to the stage.
function policyEnvironment(scratch) {
  const policy = { ...env, HOME, npm_config_cache: scratch };
  if (windows) {
    policy.USERPROFILE = HOME;
    policy.APPDATA = process.env.APPDATA;
    policy.LOCALAPPDATA = process.env.LOCALAPPDATA;
    policy.TEMP = policy.TMP = scratch;
  }
  for (const [key, value] of Object.entries(process.env)) {
    const name = key.toLowerCase().replaceAll('-', '_');
    if (name === 'npm_config_allow_scripts' && !value?.trim())
      throw new Error('An empty npm allow-scripts policy restricts installation scripts.');
    if (!value) continue;
    if (key === 'PREFIX' || key === 'DESTDIR') {
      policy[key] = path.resolve(value);
    } else if (/^npm_config_(prefix|userconfig|globalconfig)$/.test(name)) {
      policy[name] = path.resolve(value);
    } else if (/^npm_config_(ignore_scripts|allow_scripts|strict_allow_scripts)$/.test(name)) {
      policy[name] = value;
    }
  }
  return policy;
}

function allowsDriver(spec, version) {
  if (spec === 'better-sqlite3' || spec === 'better-sqlite3@*') return true;
  if (!spec.startsWith('better-sqlite3@')) return false;
  const versions = spec
    .slice('better-sqlite3@'.length)
    .split('||')
    .map((pin) => pin.trim());
  return versions.every((pin) => release.test(pin)) && versions.includes(version);
}

// Only npm and its native build need network access. Never import npm config
// or TLS verification overrides into the staged install.
function transportEnvironment(home) {
  const network = { ...home };
  for (const key of [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'NO_PROXY',
    'http_proxy',
    'https_proxy',
    'all_proxy',
    'no_proxy',
    'NODE_USE_ENV_PROXY',
    'NODE_USE_SYSTEM_CA',
  ]) {
    if (process.env[key]) network[key] = process.env[key];
  }
  for (const key of ['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE']) {
    if (process.env[key]) network[key] = path.resolve(process.env[key]);
  }
  if (process.env.SSL_CERT_DIR)
    network.SSL_CERT_DIR = process.env.SSL_CERT_DIR.split(path.delimiter)
      .filter(Boolean)
      .map((p) => path.resolve(p))
      .join(path.delimiter);
  return network;
}

const launcher = 'relavium.mjs';
function writeLauncher(stage, version) {
  const retry = windows
    ? 'irm https://relavium.ai/install.ps1 | iex'
    : '(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash -s -- --version ' +
      version +
      ')';
  const file = path.join(stage, launcher);
  fs.writeFileSync(
    file,
    `#!/usr/bin/env node
if (process.versions.modules !== '${process.versions.modules}' || process.arch !== '${process.arch}') {
  console.error('Node.js changed. Reinstall Relavium with the active Node.js (22 or newer) to rebuild SQLite.');
  console.error('  ${retry}');
  process.exitCode = 1;
} else {
  await import('./${entry}');
}
`,
    { flag: 'wx', mode: 0o700 },
  );
  return file;
}

function stagingHome(scratch) {
  const home = { ...env, HOME: scratch, TMPDIR: scratch };
  if (windows) {
    home.USERPROFILE = home.APPDATA = home.LOCALAPPDATA = home.TEMP = home.TMP = scratch;
  }
  return home;
}

async function install(stage, scratch, target) {
  const home = stagingHome(scratch);
  fs.writeFileSync(
    path.join(stage, 'package.json'),
    JSON.stringify({
      name: 'relavium-install',
      private: true,
      version: '1.0.0',
      allowScripts: { 'better-sqlite3': true },
      overrides: installCompat(process.versions.node).npm,
    }),
  );
  const settings = await run(
    'npm',
    ['config', 'get', 'ignore-scripts', 'strict-allow-scripts', 'allow-scripts'],
    stage,
    policyEnvironment(scratch),
    'Check npm --version and your npm configuration.',
  );
  const restriction =
    'npm restricts installation scripts. Use your managed npm setup for the SQLite driver.';
  const allow = /^allow-scripts=(.*)$/m.exec(settings)?.[1];
  check(
    settings.length < 4096 &&
      // npm 11 returns an empty string for its default. Older npm returns "undefined".
      allow !== undefined &&
      /^ignore-scripts=false$/m.test(settings) &&
      !settings.includes('strict-allow-scripts=true'),
    restriction,
  );
  const network = transportEnvironment(home);
  const npm = (args, message) =>
    run(
      'npm',
      [
        ...args,
        '--prefix',
        stage,
        '--registry',
        registry,
        '--globalconfig',
        path.join(scratch, 'globalrc'),
        '--userconfig',
        path.join(scratch, 'userrc'),
        '--no-audit',
        '--no-fund',
      ],
      stage,
      network,
      message,
    );

  console.log('Downloading Relavium (' + target + ') from npm...');
  await npm(
    [
      'install',
      '--ignore-scripts',
      '--engine-strict',
      '--omit=dev',
      '--save-exact',
      '--package-lock=true',
      'relavium@' + target,
    ],
    'Download failed. Check your connection, npm and Node.js compatibility. Try a current Node.js LTS.',
  );

  const { packages } = read(path.join(stage, 'package-lock.json'));
  const cli = verifyPackage(stage, packages, 'relavium');
  if (updateRequest) {
    check(
      cli.version === updateRequest.version &&
        packages['node_modules/relavium'].integrity === updateRequest.integrity,
      'The package changed after verification. Check for updates again.',
    );
  }
  const driver = verifyPackage(stage, packages, 'better-sqlite3');
  if (allow && allow !== 'undefined') {
    check(
      allow.split(',').some((name) => allowsDriver(name.trim(), driver.version)),
      restriction,
    );
  }
  const file = path.join(stage, entry);
  check(
    (target === 'latest' || cli.version === target) &&
      ['dist/index.js', './dist/index.js'].includes(cli.bin?.relavium) &&
      fs.realpathSync(file) === file &&
      fs.statSync(file).isFile(),
    'The downloaded CLI does not match the requested release.',
  );
  const resolved = createRequire(file).resolve('better-sqlite3/package.json');
  check(
    resolved === path.join(stage, 'node_modules/better-sqlite3/package.json'),
    'Unexpected SQLite package location. The launcher has not changed.',
  );
  console.log('Preparing local history (better-sqlite3 ' + driver.version + ')...');
  const nativeHint = 'SQLite setup failed. Try a supported Node.js LTS with native build tools.';
  await npm(['rebuild', './node_modules/better-sqlite3'], nativeHint);
  await run(
    process.execPath,
    [
      '-e',
      `
    const load = require('node:module').createRequire(process.argv[1]);
    const db = new (load('better-sqlite3'))(':memory:');
    if (db.prepare('SELECT 1').pluck().get() !== 1) process.exit(1);
    db.close();
  `,
      file,
    ],
    stage,
    home,
    nativeHint,
  );
  if (!windows) fs.accessSync(file, fs.constants.X_OK);
  const start = writeLauncher(stage, cli.version);
  const version = await run(
    process.execPath,
    [start, '--version'],
    stage,
    home,
    'The installed CLI could not start.',
  );
  check(version === cli.version, 'The installed CLI reported an unexpected version.');
  return version;
}

module.exports = { install, marker, launcher, authorizeActivation, switchCommand };
// END common installer
/* global switchCommand, HOME, PATH, authorizeActivation, check, entry, fs, install, launcher, marker, path, release, stopped, updateRequest */
const dirs = PATH.split(path.delimiter);

function directory(parent, name, privateOnly = false) {
  const dir = path.join(parent, name);
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) fs.mkdirSync(dir, { mode: 0o700 });
  else
    check(
      stat.isDirectory() &&
        stat.uid === process.getuid() &&
        !(stat.mode & (privateOnly ? 0o077 : 0o022)),
      'Check ownership and permissions under ~/.local or use the npm installation.',
    );
  return dir;
}

function previous(bin, store) {
  const stat = fs.lstatSync(bin, { throwIfNoEntry: false });
  if (!stat) return;
  const conflict = '~/.local/bin/relavium already exists. Keep it or move it before installing.';
  check(stat.isSymbolicLink(), conflict);
  const target = fs.readlinkSync(bin);
  const [folder] = path.relative(store, target).split('/');
  const stage = path.join(store, folder);
  const proof = path.join(stage, marker);
  check(
    /^install-[a-zA-Z0-9]{6}$/.test(folder) &&
      [entry, launcher].some((name) => target === path.join(store, folder, name)) &&
      fs.lstatSync(stage, { throwIfNoEntry: false })?.isDirectory() &&
      fs.lstatSync(proof, { throwIfNoEntry: false })?.isFile() &&
      fs.lstatSync(target, { throwIfNoEntry: false })?.isFile() &&
      fs.realpathSync(target) === target,
    conflict,
  );
  return target;
}

function commandOnPath() {
  for (const dir of dirs) {
    try {
      const file = path.join(dir, 'relavium');
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return fs.realpathSync(file);
    } catch {
      /* Skip missing or inaccessible PATH entries. */
    }
  }
}

function reportInstallation(version, file, before, existing) {
  console.log('Installed Relavium ' + version + ' in ~/.local/bin.');
  const first = commandOnPath();
  const onPath = first === file;
  if (!onPath) {
    console.log(first ? 'Another relavium comes first on PATH.' : 'Add ~/.local/bin to PATH.');
    console.log(
      process.env.SHELL?.endsWith('/fish')
        ? '  fish_add_path --move "$HOME/.local/bin"'
        : 'For this terminal or your shell startup file:\n  export PATH="$HOME/.local/bin:$PATH"',
    );
  }
  if (existing && existing !== before && onPath) {
    console.log(
      'Reopen your terminal or run hash -r in Bash or Zsh, then check command -v relavium.',
    );
  }
  if (before || existing || fs.existsSync(path.join(HOME, '.relavium'))) {
    console.log('Before opening, close other sessions and back up ~/.relavium.');
  }
  if (before)
    console.log('Previous build retained. Cleanup: https://relavium.ai/docs#installation');
  const command = onPath ? 'relavium' : '"$HOME/.local/bin/relavium"';
  console.log(/^0\.[01]\./.test(version) ? 'Run: ' + command + ' --help' : 'Open Home: ' + command);
}

async function main() {
  const args = process.argv.slice(2);
  check(
    !args.length || (args.length === 2 && args[0] === '--version' && release.test(args[1])),
    'Usage: bash install.sh [--version X.Y.Z]',
  );
  check(
    ['darwin', 'linux'].includes(process.platform) && ['x64', 'arm64'].includes(process.arch),
    'Use the npm installation for this platform. See https://relavium.ai/docs#installation',
  );
  check(HOME && path.isAbsolute(HOME) && HOME !== '/', 'Set HOME to your home directory.');
  process.umask(0o077);
  const local = directory(fs.realpathSync(HOME), '.local');
  const store = directory(directory(local, 'share'), 'relavium-cli', true);
  const bin = path.join(directory(local, 'bin'), 'relavium');
  const before = previous(bin, store);
  if (updateRequest) {
    check(before === path.join(updateRequest.stage, launcher), 'The active installation changed.');
  }
  const existing = commandOnPath();
  const stage = fs.mkdtempSync(path.join(store, 'install-'));
  let activated = false;
  try {
    const scratch = directory(stage, 'temporary', true);
    const version = await install(stage, scratch, args[1] || 'latest');
    fs.rmSync(scratch, { recursive: true });
    fs.writeFileSync(path.join(stage, marker), version + '\n', { flag: 'wx' });
    const file = path.join(stage, launcher);
    await authorizeActivation();
    await switchCommand(stage, before, () => {
      check(
        !stopped && previous(bin, store) === before,
        'Installation interrupted or launcher changed. Please try again.',
      );
      if (before) {
        const link = path.join(stage, 'launcher');
        fs.symlinkSync(file, link);
        fs.renameSync(link, bin);
      } else {
        try {
          fs.symlinkSync(file, bin);
        } catch (error) {
          if (error.code === 'EEXIST')
            throw new Error(
              '~/.local/bin/relavium appeared during setup. Check it before retrying.',
            );
          throw error;
        }
      }
      activated = true;
    });
    reportInstallation(version, file, before, existing);
  } finally {
    if (!activated) fs.rmSync(stage, { recursive: true, force: true });
  }
}

main()
  .catch((error) => {
    console.error(
      'Relavium: ' +
        (error.code
          ? 'Check npm, free space and write access to ~/.local (' + error.code + ').'
          : error.message),
    );
    process.exitCode ||= 1;
  })
  .finally(() => {
    if (updateRequest && process.connected) process.disconnect();
  });
RELAVIUM_INSTALL
}
if [[ $- != *i* && "${BASH_SOURCE[0]:-$0}" == "$0" ]]; then install_relavium "$@"; fi
