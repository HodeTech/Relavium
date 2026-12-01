import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, parse } from 'node:path';

import { trustedExecutableRoute } from '../executable-route.js';
import { isWithinFsRoot } from '../fs-policy.js';
import type { ConfinementAvailability, ConfinementState } from './state.js';

interface Launch {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

export interface SessionConfinement extends ConfinementAvailability {
  readonly wrap: (command: Launch) => Promise<Launch>;
  readonly startFailed: () => void;
  readonly close: () => Promise<void>;
}

type Mechanism = Extract<ConfinementState, { kind: 'active' }>['mechanism'];
type Unavailable = Extract<ConfinementState, { kind: 'unavailable' }>['reason'];

interface Backend {
  readonly executable: string;
  readonly mechanism: Mechanism;
  readonly version: string;
}

interface Workspace {
  readonly root: string;
  readonly home: string;
}

const LINUX_WRAPPERS = [
  '/usr/bin/bwrap',
  '/usr/local/bin/bwrap',
  '/bin/bwrap',
  '/run/current-system/sw/bin/bwrap',
];
const PROTECTED_ROOTS = ['.git', '.relavium', 'AGENTS.md', 'AGENTS.local.md', '.agents'];
const CREDENTIAL_DIRECTORIES = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.azure',
  '.kube',
  '.docker',
  '.terraform.d',
  '.password-store',
  '.relavium',
  '.config/gcloud',
  '.config/gh',
  '.config/op',
  '.config/gnupg',
  '.local/share/keyrings',
  '.config/google-chrome',
  '.mozilla',
  'Library/Keychains',
  'Library/Cookies',
  'Library/Safari',
  'Library/Messages',
  'Library/Mail',
  'Library/Application Support/Google/Chrome',
];
const CREDENTIAL_FILES = [
  '.netrc',
  '.pypirc',
  '.git-credentials',
  '.pgpass',
  '.dockercfg',
  '.terraformrc',
  '.envrc',
];

const protect = (name: string) => `(subpath (string-append (param "WORKSPACE") "/${name}"))`;
const denyRead = (name: string) => `(subpath (string-append (param "OPERATOR_HOME") "/${name}"))`;
const SEATBELT = `
(version 1)
(deny default)
(allow file-read* process-exec* process-fork sysctl-read)
(allow signal (target same-sandbox))
(deny file-read* ${[...CREDENTIAL_DIRECTORIES, ...CREDENTIAL_FILES].map(denyRead).join(' ')})
(allow file-write* (subpath (param "WORKSPACE")) (subpath (param "SCRATCH")) (literal "/dev/null"))
(deny file-write* ${PROTECTED_ROOTS.map(protect).join(' ')})
(deny network*)
`;

const PROBE = `
const fs = require('node:fs');
const [workspace, scratch, protectedPath, outside, port] = process.argv.slice(1);
const denies = path => {
  try { fs.writeFileSync(path, 'test'); return false; }
  catch (error) { return ['EACCES', 'EPERM', 'EROFS'].includes(error.code); }
};
fs.writeFileSync(workspace, 'test');
fs.writeFileSync(scratch, 'test');
if (!denies(protectedPath) || !denies(outside)) process.exit(1);
const socket = require('node:net').createConnection(Number(port), '127.0.0.1');
socket.once('connect', () => { socket.destroy(); process.exit(1); });
socket.once('error', error => {
  if (!['EACCES', 'EPERM', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH'].includes(error.code))
    process.exit(1);
  process.stdout.write('confined');
});
socket.setTimeout(500, () => process.exit(1));
`;

function unavailable(reason: Unavailable): ConfinementState {
  return { kind: 'unavailable', reason };
}

async function platformBackend(
  workspace: Workspace,
  qualified: ReadonlySet<Mechanism>,
): Promise<Backend | Unavailable> {
  const host = process.platform;
  if (host === 'win32') return 'windows-platform';
  if (host !== 'darwin' && host !== 'linux') return 'platform';
  if (host === 'darwin') {
    const version = await run('/usr/bin/sw_vers', ['-productVersion']);
    const major = /^(\d+)(?:\.\d+)+\n?$/u.exec(version.stdout.trim())?.[1];
    if (version.code !== 0 || major === undefined) return 'macos-version-unknown';
    if (Number(major) < 15) return 'macos-version';
    if (!qualified.has('seatbelt')) return 'qualification-pending';
    const executable = '/usr/bin/sandbox-exec';
    if ((await existing(executable)) === undefined) return 'seatbelt-missing';
    const build = await run('/usr/bin/sw_vers', ['-buildVersion']);
    if (build.code !== 0 || !/^[a-z0-9]+$/iu.test(build.stdout.trim())) return 'probe-failed';
    return { executable, mechanism: 'seatbelt', version: build.stdout.trim() };
  }
  if (!qualified.has('bubblewrap')) return 'qualification-pending';
  const path = (process.env['PATH'] ?? '').split(delimiter).filter(isAbsolute);
  const excludedRoots = [
    workspace.root,
    workspace.home,
    await realpath(tmpdir()),
    await realpath('/var/tmp'),
  ];
  for (const candidate of new Set([...LINUX_WRAPPERS, ...path.map((dir) => join(dir, 'bwrap'))])) {
    const executable = await trustedExecutableRoute(candidate, excludedRoots);
    if (executable === undefined) continue;
    const entry = await existing(executable);
    if (entry?.isFile() !== true || entry.uid !== 0 || (entry.mode & 0o022) !== 0) continue;
    if (!(await systemOwnedParents(executable))) continue;
    const version = await run(executable, ['--version']);
    if (version.code === 0 && /^bubblewrap [\d.]+$/u.test(version.stdout.trim()))
      return {
        executable,
        mechanism: 'bubblewrap',
        version: version.stdout.trim().slice('bubblewrap '.length),
      };
  }
  return 'bubblewrap-missing';
}

async function systemOwnedParents(executable: string): Promise<boolean> {
  let current = dirname(executable);
  for (;;) {
    const entry = await existing(current);
    if (entry?.isDirectory() !== true || entry.uid !== 0 || (entry.mode & 0o022) !== 0)
      return false;
    const parent = dirname(current);
    if (parent === current) return true;
    current = parent;
  }
}

async function existing(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

function run(executable: string, args: readonly string[], launch?: Launch) {
  return new Promise<{ code: number | string | null; stdout: string; stderr: string }>(
    (resolve) => {
      execFile(
        executable,
        args,
        {
          ...(launch === undefined
            ? { env: { PATH: '/usr/bin:/bin', LANG: 'C' } }
            : { cwd: launch.cwd, env: launch.env }),
          timeout: 2_500,
          maxBuffer: 16 * 1024,
          killSignal: 'SIGKILL',
        },
        (error, stdout, stderr) => {
          resolve({ code: error === null ? 0 : (error.code ?? null), stdout, stderr });
        },
      );
    },
  );
}

function isolatedEnvironment(env: Launch['env'], scratch: string): Launch['env'] {
  return {
    ...env,
    TMPDIR: scratch,
    XDG_CACHE_HOME: scratch,
    XDG_STATE_HOME: scratch,
    npm_config_cache: join(scratch, 'npm'),
    npm_config_update_notifier: 'false',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_offline: 'true',
    NO_UPDATE_NOTIFIER: '1',
    GOCACHE: join(scratch, 'go'),
    GOTELEMETRYDIR: join(scratch, 'go-telemetry'),
    GOPROXY: 'off',
    GOTOOLCHAIN: 'local',
    CARGO_NET_OFFLINE: 'true',
    CLANG_MODULE_CACHE_PATH: join(scratch, 'clang'),
  };
}

async function maskedMounts(base: string, paths: readonly string[], protectWrites: boolean) {
  const mounts = await Promise.all(
    paths.map(async (relativePath) => {
      const path = join(base, relativePath);
      const entry = await existing(path);
      if (entry === undefined) return [];
      const physical = await realpath(path);
      if (physical !== path || !isWithinFsRoot(base, physical))
        throw new Error('Confinement could not verify a protected path.');
      if (protectWrites) return ['--ro-bind', path, path];
      if (entry.isDirectory()) return ['--tmpfs', path];
      if (entry.isFile()) return ['--ro-bind', '/dev/null', path];
      throw new Error('Confinement could not mask a protected path.');
    }),
  );
  return mounts.flat();
}

async function buildLaunch(
  backend: Backend,
  workspace: Workspace,
  scratch: string,
  command: Launch,
): Promise<Launch> {
  if (!isAbsolute(command.executable) || !isWithinFsRoot(workspace.root, command.cwd))
    throw new Error('Confinement requires a checked working directory and executable.');
  const env = isolatedEnvironment(command.env, scratch);
  if (backend.mechanism === 'seatbelt') {
    return {
      executable: backend.executable,
      args: [
        '-D',
        `WORKSPACE=${workspace.root}`,
        '-D',
        `SCRATCH=${scratch}`,
        '-D',
        `OPERATOR_HOME=${workspace.home}`,
        '-p',
        SEATBELT,
        command.executable,
        ...command.args,
      ],
      cwd: command.cwd,
      env,
    };
  }
  const [protectedMounts, privateMounts] = await Promise.all([
    maskedMounts(workspace.root, PROTECTED_ROOTS, true),
    maskedMounts(workspace.home, [...CREDENTIAL_DIRECTORIES, ...CREDENTIAL_FILES], false),
  ]);
  return {
    executable: backend.executable,
    args: [
      '--die-with-parent',
      '--new-session',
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
      '--tmpfs',
      '/tmp',
      '--tmpfs',
      '/run',
      '--bind',
      workspace.root,
      workspace.root,
      '--bind',
      scratch,
      scratch,
      ...protectedMounts,
      ...privateMounts,
      '--chdir',
      command.cwd,
      '--',
      command.executable,
      ...command.args,
    ],
    cwd: command.cwd,
    env,
  };
}

const verifiedBackends = new Map<string, Promise<Unavailable | undefined>>();

function probeBackend(backend: Backend): Promise<Unavailable | undefined> {
  const key = `${backend.executable}\0${backend.version}`;
  const saved = verifiedBackends.get(key);
  if (saved !== undefined) return saved;
  const result = probe(backend).catch((): Unavailable => 'probe-failed');
  verifiedBackends.set(key, result);
  return result;
}

async function probe(backend: Backend): Promise<Unavailable | undefined> {
  const root = await realpath(
    await mkdtemp(join(process.platform === 'linux' ? '/var/tmp' : tmpdir(), 'relavium-probe-')),
  );
  const workspace = join(root, 'workspace');
  const scratch = join(root, 'scratch');
  const home = join(root, 'home');
  const listener = createServer((socket) => socket.destroy());
  try {
    // mkdtemp creates private directories. The outer directory owns their cleanup.
    await Promise.all([workspace, scratch, home].map((path) => mkdir(path, { mode: 0o700 })));
    const protectedPath = join(workspace, 'AGENTS.md');
    await writeFile(protectedPath, 'fixture');
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject);
      listener.listen(0, '127.0.0.1', resolve);
    });
    const address = listener.address();
    if (address === null || typeof address === 'string') return 'probe-failed';
    const wrapped = await buildLaunch(backend, { root: workspace, home }, scratch, {
      executable: await realpath(process.execPath),
      args: [
        '-e',
        PROBE,
        join(workspace, 'out'),
        join(scratch, 'out'),
        protectedPath,
        join(root, 'out'),
        String(address.port),
      ],
      cwd: workspace,
      env: { HOME: home, PATH: '/usr/bin:/bin', LANG: 'C' },
    });
    const result = await run(wrapped.executable, wrapped.args, wrapped);
    if (result.code === 0 && result.stdout === 'confined' && result.stderr === '') return undefined;
    if (backend.mechanism === 'bubblewrap') {
      const namespaceRefused =
        /(?:permission|permitted|denied)[^\r\n]*(?:namespace|uid map)|(?:namespace|uid map)[^\r\n]*(?:permission|permitted|denied)/iu;
      if (namespaceRefused.test(result.stderr)) return 'userns-denied';
      if (/^bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted$/mu.test(result.stderr)) {
        const restrict = await readFile(
          '/proc/sys/kernel/apparmor_restrict_unprivileged_userns',
          'utf8',
        ).catch(() => '');
        if (restrict.trim() === '1') return 'userns-denied';
      }
    }
    if (
      backend.mechanism === 'seatbelt' &&
      /^sandbox-exec: sandbox_apply: Operation not permitted$/mu.test(result.stderr)
    )
      return 'nested-sandbox';
    return 'probe-failed';
  } finally {
    if (listener.listening) await new Promise<void>((resolve) => listener.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
}

// Platform qualification is a release decision. Internal integration tests may
// exercise a real backend without exposing a runtime switch that skips the gate.
const qualifiedPlatforms: ReadonlySet<Mechanism> = new Set();

export function createSessionConfinement(
  options: {
    readonly workspace: string;
    readonly home?: string | undefined;
    readonly preference?: 'auto' | 'off' | undefined;
  },
  qualified: ReadonlySet<Mechanism> = qualifiedPlatforms,
): SessionConfinement {
  let state: ConfinementState | undefined =
    options.preference === 'off' ? { kind: 'off' } : undefined;
  let detection: Promise<ConfinementState> | undefined;
  let workspace: Workspace | undefined;
  let backend: Backend | undefined;
  let scratch: Promise<string> | undefined;
  let closed = false;

  async function inspect(): Promise<ConfinementState> {
    if (process.platform === 'win32') return unavailable('windows-platform');
    if (process.platform !== 'darwin' && process.platform !== 'linux')
      return unavailable('platform');
    const [root, home] = await Promise.all([
      realpath(options.workspace),
      realpath(options.home ?? homedir()),
    ]);
    if (root === parse(root).root || isWithinFsRoot(root, home))
      return unavailable('workspace-too-broad');
    workspace = { root, home };
    const found = await platformBackend(workspace, qualified);
    if (typeof found === 'string') return unavailable(found);
    const issue = await probeBackend(found);
    if (issue !== undefined) return unavailable(issue);
    backend = found;
    return { kind: 'active', mechanism: found.mechanism, version: found.version };
  }

  function detect(): Promise<ConfinementState> {
    if (state !== undefined) return Promise.resolve(state);
    if (closed) return Promise.resolve(unavailable('start-failed'));
    if (detection !== undefined) return detection;
    let timer: ReturnType<typeof setTimeout> | undefined;
    detection = Promise.race([
      inspect().catch(() => unavailable('probe-failed')),
      new Promise<ConfinementState>((resolve) => {
        timer = setTimeout(() => resolve(unavailable('probe-failed')), 3_000);
        timer.unref();
      }),
    ])
      .then((value) => (state ??= value))
      .finally(() => clearTimeout(timer));
    return detection;
  }

  return {
    detect,
    refresh: async () => {
      if (closed || state?.kind === 'off') return detect();
      await detection;
      if (backend !== undefined)
        verifiedBackends.delete(`${backend.executable}\0${backend.version}`);
      state = undefined;
      detection = undefined;
      return detect();
    },
    /* Cached reads never start a subprocess. */
    peek: () => state,
    wrap: async (command) => {
      if (closed || state?.kind !== 'active' || workspace === undefined || backend === undefined)
        throw new Error('Confinement is unavailable.');
      scratch ??= mkdtemp(
        join(process.platform === 'linux' ? '/var/tmp' : tmpdir(), 'relavium-confinement-'),
      ).then((path) => realpath(path));
      return buildLaunch(backend, workspace, await scratch, command);
    },
    startFailed: () => {
      state = unavailable('start-failed');
    },
    close: async () => {
      closed = true;
      const path = await scratch?.catch(() => undefined);
      if (path !== undefined) await rm(path, { recursive: true, force: true });
    },
  };
}
