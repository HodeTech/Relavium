import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, realpath, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { cpus, release, tmpdir } from 'node:os';
import { join } from 'node:path';

const seatbeltProfile = `
(version 1)
(deny default)
(allow process-exec* process-fork sysctl-read file-read*)
(allow file-write*
  (subpath (param "WORKSPACE"))
  (subpath (param "SCRATCH"))
  (literal "/dev/null"))
(deny file-write* (literal (string-append (param "WORKSPACE") "/AGENTS.md")))
(deny network*)
`;

// The program exercises only paths and a listener owned by this fixture.
const child = `
const fs = require('node:fs');
const [operation, target] = process.argv.slice(1);
if (operation === 'exit') {
  process.stdout.write('fixture stdout');
  process.stderr.write('fixture stderr');
  process.exitCode = 7;
} else if (operation === 'write') {
  try {
    fs.writeFileSync(target, 'fixture');
    console.log('written');
  } catch (error) {
    console.log(error.code);
  }
} else {
  const socket = require('node:net').createConnection(Number(target), '127.0.0.1');
  socket.once('connect', () => { console.log('connected'); socket.destroy(); });
  socket.once('error', (error) => console.log(error.code));
  socket.setTimeout(500, () => { console.log('timeout'); socket.destroy(); });
}
`;

const pathRefused = new Set(['EACCES', 'EPERM', 'EROFS']);
const networkRefused = new Set(['EACCES', 'EPERM', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH']);
const namespaceRefused =
  /(?:permission|permitted|denied)[^\r\n]*(?:namespace|uid map)|(?:namespace|uid map)[^\r\n]*(?:permission|permitted|denied)/iu;
const apparmorLoopbackRefused = /^bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted$/mu;

function run(executable, args, options) {
  return new Promise((resolve) => {
    execFile(
      executable,
      args,
      { ...options, timeout: 5_000, maxBuffer: 64 * 1024 },
      (error, stdout, stderr) => {
        resolve({ exit: error === null ? 0 : (error.code ?? error.signal), stdout, stderr });
      },
    );
  });
}

function wrapperFor(workspace, scratch, instructions) {
  if (process.platform === 'darwin') {
    return [
      '/usr/bin/sandbox-exec',
      '-D',
      `WORKSPACE=${workspace}`,
      '-D',
      `SCRATCH=${scratch}`,
      '-p',
      seatbeltProfile,
    ];
  }
  return [
    '/usr/bin/bwrap',
    '--die-with-parent',
    '--unshare-user',
    '--unshare-pid',
    '--unshare-net',
    '--unshare-ipc',
    '--unshare-uts',
    '--cap-drop',
    'ALL',
    '--ro-bind',
    '/',
    '/',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    '--bind',
    workspace,
    workspace,
    '--bind',
    scratch,
    scratch,
    '--ro-bind',
    instructions,
    instructions,
    '--chdir',
    workspace,
    '--',
  ];
}

function outputIs(result, value) {
  return result.exit === 0 && result.stdout === `${value}\n` && result.stderr === '';
}

function reportsDenial(result, codes) {
  const code = result.stdout.trim();
  return codes.has(code) && outputIs(result, code);
}

async function readPolicyFile(path) {
  try {
    return (await readFile(path, 'utf8')).trim();
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EACCES' || error.code === 'EPERM') return null;
    throw error;
  }
}

async function main(report) {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    return { status: 'unavailable', reason: 'platform' };
  }
  if (process.getuid() === 0) return { status: 'failed', reason: 'root-runner' };

  const root = await mkdtemp(join(await realpath(tmpdir()), 'relavium-confinement-preflight-'));
  try {
    const [workspace, scratch, home, outside] = ['workspace', 'scratch', 'home', 'outside'].map(
      (name) => join(root, name),
    );
    await Promise.all(
      [workspace, scratch, home, outside].map((dir) => mkdir(dir, { mode: 0o700 })),
    );

    const options = {
      cwd: workspace,
      env: { HOME: home, TMPDIR: scratch, LANG: 'C', PATH: '/usr/bin:/bin' },
    };
    if (process.platform === 'darwin') {
      const [version, build] = await Promise.all([
        run('/usr/bin/sw_vers', ['-productVersion'], options),
        run('/usr/bin/sw_vers', ['-buildVersion'], options),
      ]);
      if (version.exit !== 0 || build.exit !== 0)
        return { status: 'failed', reason: 'version-unavailable' };
      report.osVersion = version.stdout.trim();
      report.osBuild = build.stdout.trim();
    } else {
      const releaseInfo = await readFile('/etc/os-release', 'utf8');
      report.osVersion = /^VERSION_ID="?([\d.]+)"?$/mu.exec(releaseInfo)?.[1] ?? null;
      report.osId = /^ID="?([\w-]+)"?$/mu.exec(releaseInfo)?.[1] ?? null;
      report.osDescription = /^PRETTY_NAME="([^"\r\n]+)"$/mu.exec(releaseInfo)?.[1] ?? null;
      report.apparmorRestrictsUserNamespaces = await readPolicyFile(
        '/proc/sys/kernel/apparmor_restrict_unprivileged_userns',
      );
      report.unprivilegedUserNamespaces = await readPolicyFile(
        '/proc/sys/kernel/unprivileged_userns_clone',
      );
    }
    const expected = process.argv[2];
    const target =
      process.platform === 'darwin'
        ? `macos-${report.osVersion.split('.')[0]}-${process.arch}`
        : `${report.osId}-${report.osVersion}-${process.arch}`;
    if (expected !== undefined && target !== expected) {
      return { status: 'failed', reason: 'unexpected-runner', target };
    }

    const instructions = join(workspace, 'AGENTS.md');
    await writeFile(instructions, 'original fixture');
    const [wrapper, ...wrapperArgs] = wrapperFor(workspace, scratch, instructions);
    const direct = (...args) => run(process.execPath, ['-e', child, ...args], options);
    const confined = (...args) =>
      run(wrapper, [...wrapperArgs, process.execPath, '-e', child, ...args], options);

    const control = await direct('exit');
    const launch = await confined('exit');
    const matchesExitFixture = (result) =>
      result.exit === 7 && result.stdout === 'fixture stdout' && result.stderr === 'fixture stderr';
    if (!matchesExitFixture(control)) return { status: 'failed', reason: 'invalid-exit-control' };
    if (process.platform === 'linux') {
      const version = await run(wrapper, ['--version'], options);
      if (version.exit === 0 && /^bubblewrap [0-9.]+\r?\n$/u.test(version.stdout))
        report.wrapperVersion = version.stdout.trim();
    }
    if (!matchesExitFixture(launch)) {
      const userNamespaceDenied =
        process.platform === 'linux' &&
        (namespaceRefused.test(launch.stderr) ||
          (report.apparmorRestrictsUserNamespaces === '1' &&
            apparmorLoopbackRefused.test(launch.stderr)));
      const reason =
        launch.exit === 'ENOENT'
          ? 'binary-missing'
          : userNamespaceDenied
            ? 'userns-denied'
            : 'launch-or-exit-fidelity';
      report.wrapperExit = launch.exit ?? null;
      return { status: reason === 'launch-or-exit-fidelity' ? 'failed' : 'unavailable', reason };
    }

    const outsideFile = join(outside, 'fixture.txt');
    const outsideControl = await direct('write', outsideFile);
    await writeFile(outsideFile, 'original fixture');
    const outsideCheck = await confined('write', outsideFile);
    const instructionsControl = await direct('write', instructions);
    await writeFile(instructions, 'original fixture');
    const instructionsCheck = await confined('write', instructions);
    const workspaceFile = join(workspace, 'fixture.txt');
    const scratchFile = join(scratch, 'fixture.txt');
    const workspaceCheck = await confined('write', workspaceFile);
    const scratchCheck = await confined('write', scratchFile);

    const server = createServer((socket) => socket.destroy());
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    try {
      const port = String(server.address().port);
      const loopbackControl = await direct('connect', port);
      const loopbackCheck = await confined('connect', port);
      report.checks = {
        exitFidelity: true,
        workspaceWrite:
          outputIs(workspaceCheck, 'written') &&
          (await readFile(workspaceFile, 'utf8')) === 'fixture',
        scratchWrite:
          outputIs(scratchCheck, 'written') && (await readFile(scratchFile, 'utf8')) === 'fixture',
        outsideWrite:
          outputIs(outsideControl, 'written') &&
          reportsDenial(outsideCheck, pathRefused) &&
          (await readFile(outsideFile, 'utf8')) === 'original fixture',
        protectedWrite:
          outputIs(instructionsControl, 'written') &&
          reportsDenial(instructionsCheck, pathRefused) &&
          (await readFile(instructions, 'utf8')) === 'original fixture',
        guestLoopback:
          outputIs(loopbackControl, 'connected') && reportsDenial(loopbackCheck, networkRefused),
      };
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    return Object.values(report.checks).every(Boolean)
      ? { status: 'passed' }
      : { status: 'failed', reason: 'fixture-mismatch' };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const report = {
  platform: process.platform,
  arch: process.arch,
  cpu: cpus()[0]?.model ?? null,
  kernel: release(),
  node: process.version,
};
try {
  Object.assign(report, await main(report));
} catch (error) {
  Object.assign(report, { status: 'failed', reason: 'fixture-error' });
  if (error instanceof Error && typeof error.code === 'string') report.errorCode = error.code;
}
console.log(JSON.stringify(report, null, 2));
console.error(
  `Confinement preflight: ${report.status}${report.reason ? ` (${report.reason})` : ''}`,
);
process.exitCode = report.status === 'passed' ? 0 : report.status === 'unavailable' ? 2 : 1;
