import { execFile } from 'node:child_process';
import {
  lstat,
  mkdir,
  mkdtemp,
  opendir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';

import type { AbortSignalLike } from '@relavium/shared';

import {
  LOCAL_INSTRUCTION_FILE,
  PROJECT_INSTRUCTION_FILE,
  PROJECT_SKILLS_PATH,
} from '../../../instructions/path-names.js';
import { trustedExecutableRoute } from '../executable-route.js';
import { isWithinFsRoot } from '../fs-policy.js';
import type { ConfinementAvailability, ConfinementState } from './state.js';

interface Launch {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

export interface ConfinedLaunch extends Launch {
  readonly mechanism: Mechanism;
}

export interface SessionConfinement extends ConfinementAvailability {
  readonly wrap: (command: Launch) => Promise<ConfinedLaunch>;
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
const PROTECTED_ROOTS = [
  '.git',
  '.relavium',
  PROJECT_INSTRUCTION_FILE,
  LOCAL_INSTRUCTION_FILE,
  PROJECT_SKILLS_PATH[0],
];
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

const denyRead = (name: string) => `(subpath (string-append (param "OPERATOR_HOME") "/${name}"))`;

function seatbeltProfile(protectedNames: readonly string[]): string {
  return `
(version 1)
(deny default)
(allow file-read* process-exec* process-fork sysctl-read)
(allow signal (target same-sandbox))
(deny file-read* ${[...CREDENTIAL_DIRECTORIES, ...CREDENTIAL_FILES].map(denyRead).join(' ')})
(allow file-write* (subpath (param "WORKSPACE")) (subpath (param "SCRATCH")) (literal "/dev/null"))
(deny file-write* ${protectedNames.map((name) => `(subpath (param "${name}"))`).join(' ')})
(deny network*)
`;
}

/** The fixed Seatbelt helper reports after the profile applies. It closes the side channel before exec. */
const SEATBELT_STARTED = `printf 'relavium-ready\\n' >&3 || exit 125; exec 3>&-; exec "$@"`;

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

function unqualifiedPlatform(qualified: ReadonlySet<Mechanism>): Unavailable | undefined {
  switch (process.platform) {
    case 'darwin':
      return qualified.has('seatbelt') ? undefined : 'qualification-pending';
    case 'linux':
      return qualified.has('bubblewrap') ? undefined : 'qualification-pending';
    case 'win32':
      return 'windows-platform';
    default:
      return 'platform';
  }
}

async function platformBackend(workspace: Workspace): Promise<Backend | Unavailable> {
  const host = process.platform;
  if (host === 'win32') return 'windows-platform';
  if (host !== 'darwin' && host !== 'linux') return 'platform';
  if (host === 'darwin') {
    const version = await run('/usr/bin/sw_vers', ['-productVersion']);
    const major = /^(\d+)(?:\.\d+)+\n?$/u.exec(version.stdout.trim())?.[1];
    if (version.code !== 0 || major === undefined) return 'macos-version-unknown';
    if (Number(major) < 15) return 'macos-version';
    const executable = '/usr/bin/sandbox-exec';
    if ((await existing(executable)) === undefined) return 'seatbelt-missing';
    const build = await run('/usr/bin/sw_vers', ['-buildVersion']);
    if (build.code !== 0 || !/^[a-z0-9]+$/iu.test(build.stdout.trim())) return 'probe-failed';
    return { executable, mechanism: 'seatbelt', version: build.stdout.trim() };
  }
  const path = (process.env['PATH'] ?? '').split(delimiter).filter(isAbsolute);
  const excludedRoots = [
    workspace.root,
    workspace.home,
    await realpath(tmpdir()),
    await realpath('/var/tmp'),
  ];
  const candidates = [...LINUX_WRAPPERS, ...path.slice(0, 32).map((dir) => join(dir, 'bwrap'))];
  for (const candidate of new Set(candidates)) {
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
  protectedPaths?: readonly string[],
): Promise<ConfinedLaunch> {
  if (!isAbsolute(command.executable) || !isWithinFsRoot(workspace.root, command.cwd))
    throw new Error('Confinement requires a checked working directory and executable.');
  const env = isolatedEnvironment(command.env, scratch);
  const args = [command.executable, ...command.args];
  const paths = protectedPaths ?? PROTECTED_ROOTS;
  if (backend.mechanism === 'seatbelt') {
    const protectedNames = paths.map((_, index) => `PROTECTED_${index}`);
    return {
      executable: backend.executable,
      mechanism: backend.mechanism,
      args: [
        '-D',
        `WORKSPACE=${workspace.root}`,
        '-D',
        `SCRATCH=${scratch}`,
        '-D',
        `OPERATOR_HOME=${workspace.home}`,
        ...paths.flatMap((path, index) => [
          '-D',
          `${protectedNames[index]}=${join(workspace.root, path)}`,
        ]),
        '-p',
        seatbeltProfile(protectedNames),
        ...(protectedPaths === undefined
          ? args
          : ['/bin/sh', '-c', SEATBELT_STARTED, 'relavium', ...args]),
      ],
      cwd: command.cwd,
      env,
    };
  }
  const [protectedMounts, privateMounts] = await Promise.all([
    maskedMounts(workspace.root, paths, true),
    maskedMounts(workspace.home, [...CREDENTIAL_DIRECTORIES, ...CREDENTIAL_FILES], false),
  ]);
  return {
    executable: backend.executable,
    mechanism: backend.mechanism,
    args: [
      ...(protectedPaths === undefined ? [] : ['--json-status-fd', '3']),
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
      ...args,
    ],
    cwd: command.cwd,
    env,
  };
}

const verifiedBackends = new Map<string, Promise<Unavailable | undefined>>();
const failedBackends = new Set<Mechanism>();
const scratchSweeps = new Map<string, Promise<void>>();

async function sweepScratch(parent: string, uid: number): Promise<void> {
  const prefix = `relavium-confinement-${uid}-`;
  const directory = await opendir(parent);
  let scanned = 0;
  for await (const entry of directory) {
    if (++scanned > 1024) break;
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
    const pid = /^([1-9]\d*)-[a-zA-Z0-9]{6}$/u.exec(entry.name.slice(prefix.length))?.[1];
    if (pid === undefined) continue;
    const path = join(parent, entry.name);
    const info = await existing(path);
    if (!isPrivateScratch(info, uid) || Date.now() - info.mtimeMs < 86_400_000) continue;
    try {
      process.kill(Number(pid), 0);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ESRCH')
        await rm(path, { recursive: true, force: true });
    }
  }
}

function isPrivateScratch(
  info: Awaited<ReturnType<typeof existing>>,
  uid: number,
): info is NonNullable<typeof info> {
  return info?.isDirectory() === true && info.uid === uid && (info.mode & 0o777) === 0o700;
}

async function createScratch(workspace: Workspace): Promise<string> {
  const parent = await realpath(process.platform === 'linux' ? '/var/tmp' : tmpdir());
  const uid = process.getuid?.();
  const parentInfo = await existing(parent);
  if (
    uid === undefined ||
    parentInfo?.isDirectory() !== true ||
    isWithinFsRoot(workspace.root, parent)
  )
    throw new Error('Confinement could not verify the scratch directory parent.');
  if ((parentInfo.mode & 0o022) !== 0 && (parentInfo.mode & 0o1000) === 0)
    throw new Error('Confinement requires a protected scratch directory parent.');
  if (parentInfo.uid !== 0 && parentInfo.uid !== uid)
    throw new Error('Confinement could not verify the scratch directory owner.');
  let sweep = scratchSweeps.get(parent);
  if (sweep === undefined) {
    sweep = sweepScratch(parent, uid).catch(() => undefined);
    scratchSweeps.set(parent, sweep);
  }
  await sweep;
  const path = await mkdtemp(join(parent, `relavium-confinement-${uid}-${process.pid}-`));
  if (isPrivateScratch(await existing(path), uid)) return path;
  throw new Error('Confinement could not verify the new scratch directory.');
}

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
    readonly onStartFailed?: () => void;
    readonly extraInstructionPaths?: readonly string[];
    readonly discoveredInstructionPaths?: () => readonly string[];
  },
  qualified: ReadonlySet<Mechanism> = qualifiedPlatforms,
): SessionConfinement {
  let state: ConfinementState | undefined =
    options.preference === 'off' ? { kind: 'off' } : undefined;
  let detection: Promise<ConfinementState> | undefined;
  let inspection: Promise<ConfinementState> | undefined;
  let workspace: Workspace | undefined;
  let backend: Backend | undefined;
  let scratch: Promise<string> | undefined;
  let closed = false;

  async function inspect(): Promise<ConfinementState> {
    const [root, home] = await Promise.all([
      realpath(options.workspace),
      realpath(options.home ?? homedir()),
    ]);
    if (root === parse(root).root || isWithinFsRoot(root, home))
      return unavailable('workspace-too-broad');
    workspace = { root, home };
    const found = await platformBackend(workspace);
    if (typeof found === 'string') return unavailable(found);
    if (failedBackends.has(found.mechanism)) return unavailable('start-failed');
    const issue = await probeBackend(found);
    if (issue !== undefined) return unavailable(issue);
    if (failedBackends.has(found.mechanism)) return unavailable('start-failed');
    backend = found;
    return { kind: 'active', mechanism: found.mechanism, version: found.version };
  }

  function peek(): ConfinementState | undefined {
    return state?.kind === 'active' && failedBackends.has(state.mechanism)
      ? unavailable('start-failed')
      : state;
  }

  function detectShared(): Promise<ConfinementState> {
    const previous = peek();
    if (previous !== undefined) return Promise.resolve(previous);
    if (closed) return Promise.resolve(unavailable('start-failed'));
    if (detection !== undefined) return detection;
    const platform = unqualifiedPlatform(qualified);
    if (platform !== undefined) return Promise.resolve((state = unavailable(platform)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    inspection = inspect().catch(() => unavailable('probe-failed'));
    detection = Promise.race([
      inspection,
      new Promise<ConfinementState>((resolve) => {
        timer = setTimeout(() => resolve(unavailable('probe-failed')), 3_000);
        timer.unref();
      }),
    ])
      .then((value) => (state ??= value))
      .finally(() => clearTimeout(timer));
    return detection;
  }

  async function detect(signal?: AbortSignalLike): Promise<ConfinementState> {
    if (signal?.aborted === true)
      throw new DOMException('Confinement check cancelled.', 'AbortError');
    if (signal === undefined) return detectShared();
    let cancel: (() => void) | undefined;
    const cancelled = new Promise<never>((_resolve, reject) => {
      cancel = () => reject(new DOMException('Confinement check cancelled.', 'AbortError'));
      signal.addEventListener('abort', cancel);
    });
    try {
      return await Promise.race([detectShared(), cancelled]);
    } finally {
      if (cancel !== undefined) signal.removeEventListener('abort', cancel);
    }
  }

  return {
    detect,
    refresh: async () => {
      if (
        closed ||
        state?.kind === 'off' ||
        (state?.kind === 'unavailable' && state.reason === 'start-failed') ||
        (backend !== undefined && failedBackends.has(backend.mechanism))
      )
        return detect();
      await Promise.all([inspection, detection]);
      if (closed) return detect();
      if (backend !== undefined)
        verifiedBackends.delete(`${backend.executable}\0${backend.version}`);
      state = undefined;
      detection = undefined;
      return detect();
    },
    /* Cached reads never start a subprocess. */
    peek,
    wrap: async (command) => {
      if (closed || peek()?.kind !== 'active' || workspace === undefined || backend === undefined)
        throw new Error('Confinement is unavailable.');
      const root = workspace.root;
      const extras = (options.extraInstructionPaths ?? []).map((extra) => resolve(root, extra));
      const discovered = options.discoveredInstructionPaths?.() ?? [];
      const paths = [
        ...new Set([
          ...PROTECTED_ROOTS,
          ...[...extras, ...discovered]
            .filter((path) => path !== root && isWithinFsRoot(root, path))
            .map((path) => relative(root, path)),
        ]),
      ];
      if (paths.length > 128)
        throw new Error('Confinement could not verify the protected path set.');
      scratch ??= createScratch(workspace);
      return buildLaunch(backend, workspace, await scratch, command, paths);
    },
    startFailed: () => {
      if (state?.kind === 'unavailable' && state.reason === 'start-failed') return;
      if (backend !== undefined) failedBackends.add(backend.mechanism);
      state = unavailable('start-failed');
      try {
        options.onStartFailed?.();
      } catch {
        // The denial survives loss of the notification sink.
      }
    },
    close: async () => {
      closed = true;
      await inspection;
      const path = await scratch?.catch(() => undefined);
      if (path === undefined) return;
      const entry = await existing(path);
      if (entry === undefined) return;
      const uid = process.getuid?.();
      if (uid === undefined || !isPrivateScratch(entry, uid))
        throw new Error('Confinement could not verify the scratch directory before removal.');
      await rm(path, { recursive: true, force: true });
    },
  };
}
