import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, lstatSync, realpathSync, type BigIntStats } from 'node:fs';
import {
  access,
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  opendir,
  readFile,
  realpath,
  rm,
  stat,
  type FileHandle,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, release, tmpdir } from 'node:os';
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
} from 'node:path';
import { Readable } from 'node:stream';

import type { FsCapability } from '@relavium/core';
import { byCodeUnit, foldPathComponent, type AbortSignalLike } from '@relavium/shared';

import { namesInstructionPath } from '../../../instructions/write-floor.js';
import {
  LOCAL_INSTRUCTION_FILE,
  PROJECT_INSTRUCTION_FILE,
  PROJECT_SKILLS_PATH,
} from '../../../instructions/path-names.js';
import {
  confirmNativeGroupAbsent,
  createNativeProcessController,
  type NativeProcessController,
} from '../../../process/native-process-owner.js';
import { throwIfAborted } from '../errors.js';
import { trustedExecutableRoute } from '../executable-route.js';
import { offlineProfile } from './offline-profile.js';
import { createNodeFsCapability, isProtectedPath, type NodeFsCapability } from '../fs.js';
import {
  loadLinuxOverlayInspection,
  loadNativeMetadataProtocol,
  macosImageBackingObserver,
  loadNativeMetadataWriteAdapter,
  preparePermissionState,
  nativeMetadataRuntimeRoot,
  type LinuxOverlayInspection,
} from '../fs-native-metadata.js';
import { FS_NATIVE_LOADER_SHA256 } from '../fs-native-loader-integrity.js';
import { findOnPath } from '../../find-on-path.js';
import { inProcessNodeTestMajor } from '../../../chat/command-classifier.js';
import { createFsPathPolicy, isWithinFsRoot } from '../fs-policy.js';
import { createNodeGitReadCapability } from '../git-read.js';
import {
  LINUX_OBSERVER,
  type LinuxMountReceipt,
  type LinuxOutputReceipt,
} from './linux-observation.js';
import { linuxOverlayArgs, type LinuxOverlayLayout } from './linux-overlay.js';
import {
  LINUX_NPM_ENV,
  LINUX_PACKAGE_PROFILES,
  LINUX_PNPM_HELPERS,
  LinuxPackageRuntimeChangedError,
  hasLinuxPackageProfile,
  linuxVerifiedLaunch,
  prepareLinuxPackageRuntime,
  rootOwnedRuntime,
  type LinuxPackageProfile,
} from './linux-package-runtime.js';
import { awaitConfinementCheck } from './await-check.js';
import { createLinuxWorkspace, pinLinuxLayers } from './linux-run.js';
import {
  expectedLinuxView,
  inspectLinuxUpperTree,
  linuxOutputReceipts,
  LINUX_OPEN_PATH,
  LinuxWorkspaceUnsupportedError,
  prepareLinuxLowerTree,
  sameLinuxFileVersion,
} from './linux-worktree.js';
import { otherPrivateNodeTarget } from './node-artifact.js';
import { currentProjectNodeVersions, hostNodeRelease } from './node-distribution.js';
import { nodeSignatureFailure, mismatchedNodeVersion } from './macos-node-diagnostic.js';
import {
  assertRuntimeProof,
  checkRuntimeReceipt,
  claimRuntimeUse,
  isPrivateRuntime,
} from './node-install.js';
import { hasCode, localNodePath, NodeSetupError } from './node-local.js';
import { createMacDeveloperToolVerifier } from './macos-developer-tools.js';
import { createMacosAttachmentInspector } from './macos-attachment-inspector.js';
import { macosAttachmentIdentity, type OwnedMacosAttachment } from './macos-managed-attachment.js';
import {
  createCurrentProjectConfinement,
  type ProjectConfinementObservation,
} from './macos-current-project.js';
import { prepareMacosManagedView, type MacosManagedView } from './macos-managed-view.js';
import {
  namesProjectCredentialPath,
  OPERATOR_CREDENTIAL_PATHS,
} from './operator-protected-paths.js';
import {
  ConfinementToolchainUnavailableError,
  CurrentProjectConfinementRefusal,
  LinuxToolchainUnavailableError,
  LinuxWorkspaceUnavailableError,
  supportsNodeTestMajor,
  type ConfinementAvailability,
  type ConfinementState,
  type NodeCheck,
  type NodeRuntimeProbe,
} from './state.js';
import { confinedCompletion } from './status.js';

interface Launch {
  readonly executable: string;
  readonly canonicalExecutable?: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

export interface ConfinedLaunch extends Launch {
  readonly mechanism: Mechanism;
  readonly seatbeltReceiptBeforeExec?: true;
  readonly managedMacosReceipt?: true;
  readonly managedSingleProcess?: true;
  readonly currentProjectSnapshot?: true;
  readonly enterCurrentProject?: <T>(enter: () => T) => T;
  readonly verifyManagedWorkload?: (pid: number, deadline: number) => Promise<boolean>;
  readonly runtimeFds?: readonly number[];
  readonly verifiesRuntimeBeforeExec?: boolean;
  /** Joined by the command host before the final synchronous spawn checks. */
  readonly verifyInputsBeforeSpawn?: (
    signal: AbortSignalLike | undefined,
    deadline?: number,
  ) => Promise<void>;
  readonly finishExecution?: () => void;
  readonly holdUnconfirmedWork?: () => void;
  readonly recheck?: () => void;
  readonly publish?: (
    signal: AbortSignalLike | undefined,
    output: 'publish' | 'require-empty',
    deadline: number,
    recordWrite?: (
      confirmed: number,
      pending: boolean,
      publication?: 'complete' | 'refused',
    ) => Promise<void>,
  ) => Promise<void>;
  readonly cleanup?: () => Promise<void>;
}

export interface LaunchConfinement extends ConfinementAvailability {
  readonly wrap: (
    command: Launch,
    signal?: AbortSignalLike,
    deadline?: number,
  ) => Promise<ConfinedLaunch>;
  readonly startFailed: () => void;
  readonly outcomeUnverified?: () => void;
}

export interface SessionConfinement extends LaunchConfinement {
  /** Host-only. A reviewed project runtime is never a local executable fallback. */
  readonly projectTestRuntime?: (major: '22' | '24') => string | undefined;
  /** Typed Git uses the checked live repository without a writable command view. */
  readonly gitRead?: LaunchConfinement;
  readonly close: () => Promise<void>;
}

type Mechanism = Extract<ConfinementState, { kind: 'active' }>['mechanism'];
type Unavailable = Extract<ConfinementState, { kind: 'unavailable' }>['reason'];
type ManagedProbePhase = 'prepare' | 'inputs' | 'launch' | 'publish' | 'cleanup';
type StoppedReason = Extract<
  Unavailable,
  'start-failed' | 'workspace-protection' | 'linux-workspace-output'
>;

// A host can be replaced inside a single chat. Its stop must survive the
// replacement without becoming a global failure for unrelated conversations.
const stoppedProjectGit = new WeakSet<ProjectConfinementObservation>();
const projectStops = new WeakMap<ProjectConfinementObservation, StoppedReason>();

interface Backend {
  readonly executable: string;
  readonly mechanism: Mechanism;
  readonly version: string;
  readonly identity?: BigIntStats;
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
const LINUX_DASH = '/usr/bin/dash';
const LINUX_DASH_ALIASES = ['/bin/sh', '/usr/bin/sh'];
const WORKSPACE_METADATA_ROOTS = ['.git', '.relavium'];
const PROTECTED_ROOTS = [
  ...WORKSPACE_METADATA_ROOTS,
  PROJECT_INSTRUCTION_FILE,
  LOCAL_INSTRUCTION_FILE,
  PROJECT_SKILLS_PATH[0],
];
const INSTRUCTION_SUFFIXES = [
  PROJECT_INSTRUCTION_FILE,
  LOCAL_INSTRUCTION_FILE,
  PROJECT_SKILLS_PATH.join('/'),
];
function operatorCredentialPath(home: string, path: string): boolean {
  return OPERATOR_CREDENTIAL_PATHS.some((name) => isWithinFsRoot(join(home, name), path));
}

function seatbeltWorkspaceOverlapsCredentials(home: string, root: string): boolean {
  const fold = (value: string): string =>
    value.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');
  const foldedRoot = fold(root);
  return OPERATOR_CREDENTIAL_PATHS.some((name) => {
    const credentialPath = fold(join(home, name));
    return isWithinFsRoot(credentialPath, foldedRoot) || isWithinFsRoot(foldedRoot, credentialPath);
  });
}

function seatbeltProtectsOperatorConfig(
  home: string,
  configuredHome: string,
  selected: string,
): boolean {
  const protectedDirectory = join(home, '.relavium');
  const configuredDirectory = join(configuredHome, '.relavium');
  if (
    !isWithinFsRoot(protectedDirectory, selected) &&
    !isWithinFsRoot(configuredDirectory, selected)
  )
    return false;
  try {
    const parent = dirname(selected);
    if (lstatSync(parent, { throwIfNoEntry: false }) === undefined)
      return (
        parent === protectedDirectory ||
        (parent === configuredDirectory && realpathSync.native(configuredHome) === home)
      );
    if (!isWithinFsRoot(protectedDirectory, realpathSync.native(parent))) return false;
    if (lstatSync(selected, { throwIfNoEntry: false }) === undefined) return true;
    return isWithinFsRoot(protectedDirectory, realpathSync.native(selected));
  } catch {
    return false;
  }
}

function seatbeltProfile(
  protectedNames: readonly string[],
  suffixNames: readonly string[],
  workspaceWrites: boolean,
): string {
  const suffixes = suffixNames.map(
    (name) =>
      `(string-append "^" (regex-quote (param "WORKSPACE")) "/(.*/)?" (param "${name}") "(/|$)")`,
  );
  const operatorPaths = OPERATOR_CREDENTIAL_PATHS.map(
    (name) => `(subpath (string-append (param "OPERATOR_HOME") "/${name}"))`,
  ).join(' ');
  return `
(version 1)
(define operator-paths
  (require-any
    ${operatorPaths}
    (regex (string-append "^" (regex-quote (param "OPERATOR_HOME"))
                         "/(" (param "OPERATOR_CREDENTIAL_SUFFIXES") ")(/|$)"))))
(deny default)
(allow file-read* process-exec* process-fork)
(allow sysctl-read
  (sysctl-name "kern.osrelease" "kern.ostype" "kern.osversion" "kern.osproductversion"
               "kern.version" "kern.hostname" "kern.boottime" "kern.argmax" "kern.maxfilesperproc")
  (sysctl-name-regex "^hw[.]"))
(allow signal (target same-sandbox))
(deny file-read* operator-paths)
(allow file-write* ${workspaceWrites ? '(subpath (param "WORKSPACE")) ' : ''}(subpath (param "SCRATCH")) (literal "/dev/null"))
(deny file-link)
(deny file-write* operator-paths)
(deny file-write* ${protectedNames.map((name) => `(subpath (param "${name}"))`).join(' ')})
(deny file-write* (regex ${suffixes.join(' ')}))
(deny network*)
`;
}

function seatbeltSuffixPattern(suffix: string): string {
  return Array.from(suffix, (character) => {
    if (/^[A-Za-z]$/u.test(character))
      return `[${character.toUpperCase()}${character.toLowerCase()}]`;
    return /[\\^$.*+?()[\]{}|]/u.test(character) ? `\\${character}` : character;
  }).join('');
}

const OPERATOR_CREDENTIAL_PATTERN = OPERATOR_CREDENTIAL_PATHS.map(seatbeltSuffixPattern).join('|');

const managedSystemCommands = new Set(['/usr/bin/true', '/usr/bin/awk', '/bin/bash']);
const managedShell = '/bin/bash';
const managedStat = '/usr/bin/stat';
const managedProtectedOutputs = ['node_modules', '.cache', '.npm', '.pnpm-store', '.venv', '.tox'];
const managedSeatbeltProfile = (inProcess: boolean) => `
(version 1)
(deny default)
${
  inProcess
    ? '(deny process-exec* process-fork)'
    : `
(allow process-exec* (literal (param "EXECUTABLE")) (literal "/bin/bash") (literal "/usr/bin/stat"))
(allow process-fork)`
}
(allow signal (target same-sandbox))
(allow file-read-data (literal "/") (literal "/dev/null"))
(allow file-read* (literal (param "EXECUTABLE")) ${inProcess ? '' : '(literal "/bin/bash") (literal "/usr/bin/stat")'}
  (subpath (param "VIEW")) (subpath (param "SCRATCH")))
(allow file-write* (subpath (param "VIEW")) (subpath (param "SCRATCH")))
(deny file-write* (regex (string-append "^" (regex-quote (param "VIEW")) "/(.*/)?(" (param "PROTECTED_COMPONENTS") ")(/|$)")))
(deny file-link network*)
`;
const managedNodeLibraries = `
(allow sysctl-read
  (sysctl-name "kern.ostype") (sysctl-name "kern.hostname")
  (sysctl-name "kern.osrelease") (sysctl-name "kern.version") (sysctl-name "hw.machine"))
(allow file-read*
  (subpath "/System/Library/Frameworks/CoreFoundation.framework")
  (subpath "/System/Library/Frameworks/Security.framework")
  (literal "/usr/lib/libc++.1.dylib")
  (literal "/usr/lib/libSystem.B.dylib"))
`;
/** The native probe and the product launch compile the same in-process profile. */
function managedProfileFor(
  executable: string,
  view: string,
  scratch: string,
  blocked: readonly string[],
  instructionSuffixes: readonly string[],
  isNode: boolean,
  inProcess: boolean,
) {
  const protectedRules = blocked
    .map((_, index) => `(subpath (param "PROTECTED_${index}"))`)
    .join(' ');
  const traversals = new Set<string>();
  if (isNode) {
    for (const leaf of [view, scratch, executable]) {
      for (let parent = dirname(leaf); parent !== '/'; parent = dirname(parent))
        traversals.add(parent);
    }
  }
  const traversalRules = [...traversals].map((_, index) => `(literal (param "TRAVERSE_${index}"))`);
  const metadata =
    traversalRules.length === 0 ? '' : `(allow file-read-metadata ${traversalRules.join(' ')})`;
  const parameters: [string, string][] = [
    ['EXECUTABLE', executable],
    ['VIEW', view],
    ['SCRATCH', scratch],
    [
      'PROTECTED_COMPONENTS',
      [...managedProtectedOutputs, ...WORKSPACE_METADATA_ROOTS, ...instructionSuffixes]
        .map(seatbeltSuffixPattern)
        .join('|'),
    ],
    ...blocked.map((path, index): [string, string] => [`PROTECTED_${index}`, join(view, path)]),
    ...[...traversals].map((path, index): [string, string] => [`TRAVERSE_${index}`, path]),
  ];
  const profile = `${managedSeatbeltProfile(inProcess)}${isNode ? managedNodeLibraries : ''}${metadata}${protectedRules === '' ? '' : `(deny file-write* ${protectedRules})`}`;
  return { profile, parameters };
}
const managedNodePrelude = `
import { closeSync, createReadStream, writeSync } from 'node:fs';
import { spawn } from 'node:child_process';
writeSync(4, 'R\\n');
const control = createReadStream(null, { fd: 5 });
const { value, done } = await control[Symbol.asyncIterator]().next();
control.destroy();
if (done || value.toString('ascii') !== 'G') process.exit(125);
const result = await new Promise((resolve, reject) => {
  const child = spawn(process.execPath, process.argv.slice(1), { stdio: 'inherit' });
  child.once('error', reject);
  child.once('close', resolve);
});
if (result === null) process.exit(125);
writeSync(4, 'E' + String(result) + '\\n');
closeSync(4);
process.exitCode = result;
`;

/** Startup is host-authored. Wait for verification and close the receipt pipes before entering project tests. */
const managedSingleProcessPrelude = `
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, lstatSync, readFileSync, statSync, writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isMainThread } from 'node:worker_threads';
if (isMainThread) await prepare();
async function prepare() {
const stamp = (path) => {
  const info = statSync(path, { bigint: true });
  return String(info.dev) + ':' + String(info.ino) + ':' + String(info.birthtimeNs / 1000000000n);
};
let ready = false;
try {
  if (process.versions.node !== startup.nodeVersion ||
      stamp('.') !== startup.cwd || stamp(startup.scratchPath) !== startup.scratch ||
      stamp(process.execPath) !== startup.executable) throw new Error('startup identity mismatch');
  const loaderFile = lstatSync(startup.loader);
  if (!loaderFile.isFile() || loaderFile.size < 1 || loaderFile.size > 65536 ||
      createHash('sha256').update(readFileSync(startup.loader)).digest('hex') !== startup.loaderDigest)
    throw new Error('startup loader unavailable');
  const loader = createRequire(startup.loader)(startup.loader);
  loader.loadFsMetadataAddon().applyMacosManagedWorkloadProfile(startup.profile, startup.parameters);
  writeSync(3, 'relavium-ready\\n');
  ready = true;
  closeSync(3);
  writeSync(4, 'R\\n');
  const control = createReadStream(null, { fd: 5, autoClose: false });
  let grant = '';
  for await (const chunk of control) {
    grant += chunk.toString('ascii');
    if (grant.length > 1) process.exit(125);
  }
  closeSync(5);
  if (grant !== 'G') process.exit(125);
  writeSync(4, 'A\\n');
  closeSync(4);
} catch {
  if (!ready) {
    try { writeSync(3, 'relavium-refused\\n'); } catch { /* No complete receipt. */ }
  }
  process.exit(125);
}
}
`;

/** The fixed Seatbelt helper reports after the profile applies. It closes the side channel before exec. */
const SEATBELT_STARTED = `printf 'relavium-ready\\n' >&3 || exit 125; exec 3>&-; exec "$@"`;
const MANAGED_SEATBELT_STARTED = `
cwd_stamp=$1; scratch_path=$2; scratch_stamp=$3; executable_stamp=$4; shift 4
if [ "$(/usr/bin/stat -f '%d:%i:%B' .)" != "$cwd_stamp" ] ||
   [ "$(/usr/bin/stat -f '%d:%i:%B' "$scratch_path")" != "$scratch_stamp" ] ||
   [ "$(/usr/bin/stat -f '%d:%i:%B' "$1")" != "$executable_stamp" ]; then
    printf 'relavium-refused\\n' >&3
    exit 125
fi
${SEATBELT_STARTED}`;

const PROBE = `
const fs = require('node:fs');
const [workspace, scratch, protectedPath, outside, port, nested, readOnlyCredential] = process.argv.slice(1);
const denies = (path, allowMissing = false) => {
  try { fs.writeFileSync(path, 'test'); return false; }
  catch (error) { return ['EACCES', 'EPERM', 'EROFS'].includes(error.code) || (allowMissing && error.code === 'ENOENT'); }
};
if (readOnlyCredential === undefined) {
  fs.writeFileSync(workspace, 'test');
  if (nested !== undefined) fs.writeFileSync(nested, 'nested');
} else {
  if (fs.readFileSync(workspace, 'utf8') !== 'fixture' || !denies(workspace)) process.exit(1);
  try { fs.readFileSync(readOnlyCredential); process.exit(1); }
  catch (error) { if (!['EACCES', 'EPERM'].includes(error.code)) process.exit(1); }
}
fs.writeFileSync(scratch, 'test');
if (!denies(protectedPath) || !denies(outside, true)) process.exit(1);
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

function unavailablePlatform(
  qualified: ReadonlySet<Mechanism> | undefined,
  currentProject: boolean,
): Unavailable | undefined {
  switch (process.platform) {
    case 'darwin':
      if (currentProject && qualified === undefined)
        return hostNodeRelease() ? undefined : 'current-project-qualification-pending';
      return (qualified?.has('seatbelt') ??
        qualifications.some(
          ({ mechanism, arch, kernel }) =>
            mechanism === 'seatbelt' && arch === process.arch && kernel === release(),
        ))
        ? undefined
        : 'qualification-pending';
    case 'linux':
      // No Linux production profile is admissible yet. Avoid starting wrapper discovery
      // from the Home or a chat when only a candidate evidence run can use its result.
      return qualified?.has('bubblewrap') === true ? undefined : 'qualification-pending';
    case 'win32':
      return 'windows-platform';
    default:
      return 'platform';
  }
}

interface ProbeWork {
  readonly deadline: number;
  readonly native: NativeProcessController;
  readonly signal?: AbortSignalLike | undefined;
  readonly cwd?: string;
  readonly verifyRetirement?: true;
}

export function parseMacBuildFacts(stdout: string): {
  readonly major: number | undefined;
  readonly build: string | undefined;
} {
  const fields = stdout.split('\n');
  const products = fields.filter((line) => /^[\t ]*ProductVersion(?:[:\t ]|$)/u.test(line));
  const versions = fields.filter((line) => /^[\t ]*BuildVersion(?:[:\t ]|$)/u.test(line));
  const major = Number(
    products.length === 1
      ? /^ProductVersion:[\t ]+(\d+)(?:\.\d+)+[\t ]*$/u.exec(products[0] ?? '')?.[1]
      : undefined,
  );
  return {
    major: Number.isSafeInteger(major) ? major : undefined,
    build:
      versions.length === 1
        ? /^BuildVersion:[\t ]+([A-Za-z0-9]+)[\t ]*$/u.exec(versions[0] ?? '')?.[1]
        : undefined,
  };
}

async function platformBackend(
  workspace: Workspace,
  work: ProbeWork,
): Promise<Backend | Unavailable> {
  const host = process.platform;
  if (host === 'win32') return 'windows-platform';
  if (host !== 'darwin' && host !== 'linux') return 'platform';
  if (host === 'darwin') {
    const version = await run(work, '/usr/bin/sw_vers', []);
    const { major, build } = parseMacBuildFacts(version.stdout);
    if (version.code !== 0 || major === undefined) return 'macos-version-unknown';
    if (major < 15) return 'macos-version';
    const executable = '/usr/bin/sandbox-exec';
    if ((await existing(executable)) === undefined) return 'seatbelt-missing';
    if (build === undefined) return 'probe-failed';
    return { executable, mechanism: 'seatbelt', version: build };
  }
  const path = (process.env['PATH'] ?? '').split(delimiter).filter(isAbsolute);
  const excludedRoots = [
    workspace.root,
    workspace.home,
    await realpath(tmpdir()),
    await realpath('/var/tmp'),
  ];
  const candidates = [...LINUX_WRAPPERS, ...path.slice(0, 32).map((dir) => join(dir, 'bwrap'))];
  let missingOverlay = false;
  for (const candidate of new Set(candidates)) {
    if (performance.now() >= work.deadline) return 'probe-failed';
    const executable = await trustedExecutableRoute(candidate, excludedRoots);
    if (executable === undefined) continue;
    const entry = await existing(executable);
    if (entry?.isFile() !== true || entry.uid !== 0 || (entry.mode & 0o022) !== 0) continue;
    if (!(await systemOwnedParents(executable))) continue;
    if ((entry.mode & 0o6000) !== 0) {
      missingOverlay = true;
      continue;
    }
    const identity = await lstat(executable, { bigint: true });
    const version = await run(work, executable, ['--version']);
    if (version.code === 0 && /^bubblewrap [\d.]+$/u.test(version.stdout.trim())) {
      const help = await run(work, executable, ['--help']);
      if (
        help.code !== 0 ||
        !/^\s+--overlay-src\s/mu.test(help.stdout) ||
        !/^\s+--overlay\s/mu.test(help.stdout) ||
        !/^\s+--ro-bind-fd\s/mu.test(help.stdout) ||
        !/^\s+--as-pid-1\s/mu.test(help.stdout)
      ) {
        missingOverlay = true;
        continue;
      }
      if (!sameLinuxFileVersion(identity, await lstat(executable, { bigint: true }))) continue;
      return {
        executable,
        mechanism: 'bubblewrap',
        version: version.stdout.trim().slice('bubblewrap '.length),
        identity,
      };
    }
  }
  return missingOverlay ? 'overlay-unavailable' : 'bubblewrap-missing';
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

async function run(
  work: ProbeWork,
  executable: string,
  args: readonly string[],
  launch?: ConfinedLaunch,
) {
  throwIfAborted(work.signal, 'Confinement check cancelled.');
  if (work.deadline <= performance.now()) throw new Error('Confinement check timed out.');
  const owner = await work.native.reserve('group');
  try {
    throwIfAborted(work.signal, 'Confinement check cancelled.');
    const timeout = Math.min(2_500, Math.ceil(work.deadline - performance.now()));
    if (timeout <= 0) throw new Error('Confinement check timed out.');
    owner.assertAdmitting();
    launch?.recheck?.();
    const child = spawn(executable, args, {
      ...(launch === undefined
        ? { cwd: work.cwd, env: { PATH: '/usr/bin:/bin', LANG: 'C' } }
        : { cwd: launch.cwd, env: launch.env }),
      detached: true,
      stdio:
        launch === undefined
          ? ['ignore', 'pipe', 'pipe']
          : ['ignore', 'pipe', 'pipe', 'pipe', ...(launch.runtimeFds ?? [])],
    });
    owner.bindChild(child);
    return new Promise<{
      code: number | null;
      stdout: string;
      stderr: string;
      verified: boolean;
      retired: boolean;
    }>((resolveResult) => {
      let stdout = '';
      let stderr = '';
      let receipt = '';
      let overflow = false;
      const collect = (current: string, chunk: Buffer, limit = 16_384): string => {
        if (current.length + chunk.length <= limit) return current + chunk.toString('utf8');
        if (!overflow) {
          overflow = true;
          void owner.stop();
        }
        return current;
      };
      child.stdout?.on('data', (chunk: Buffer) => (stdout = collect(stdout, chunk)));
      child.stderr?.on('data', (chunk: Buffer) => (stderr = collect(stderr, chunk)));
      const status = child.stdio[3];
      if (status instanceof Readable)
        status.on('data', (chunk: Buffer) => (receipt = collect(receipt, chunk, 4096)));
      const timer = setTimeout(() => void owner.stop(), timeout);
      const cancel = (): void => {
        void owner.stop();
      };
      work.signal?.addEventListener('abort', cancel);
      if (work.signal?.aborted) cancel();
      child.once('error', () => void owner.stop());
      child.once('close', (code) => {
        clearTimeout(timer);
        work.signal?.removeEventListener('abort', cancel);
        void owner.whenClosed.then(async () => {
          const needsRetirement =
            launch?.managedMacosReceipt === true || work.verifyRetirement === true;
          const retired =
            !needsRetirement ||
            (await confirmNativeGroupAbsent(owner.groupIsAbsent, work.deadline));
          resolveResult({
            code: overflow ? null : code,
            stdout,
            stderr,
            retired,
            verified:
              launch === undefined ||
              (code !== null && confinedCompletion(launch.mechanism, receipt, code)),
          });
        });
      });
    });
  } catch (cause) {
    owner.abandon();
    throw cause;
  }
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
    YARN_CACHE_FOLDER: join(scratch, 'yarn-cache'),
    YARN_GLOBAL_FOLDER: join(scratch, 'yarn-global'),
    YARN_PREFIX: join(scratch, 'yarn-prefix'),
    NO_UPDATE_NOTIFIER: '1',
    GOCACHE: join(scratch, 'go'),
    GOTELEMETRYDIR: join(scratch, 'go-telemetry'),
    GOPROXY: 'off',
    GOTOOLCHAIN: 'local',
    CARGO_NET_OFFLINE: 'true',
    CLANG_MODULE_CACHE_PATH: join(scratch, 'clang'),
  };
}

function buildLaunch(
  backend: Backend,
  workspace: Workspace,
  scratch: string,
  command: Launch,
  protectedPaths: readonly string[] = PROTECTED_ROOTS,
  instructionSuffixes: readonly string[] = INSTRUCTION_SUFFIXES,
  workspaceWrites = true,
): ConfinedLaunch {
  if (!isAbsolute(command.executable) || !isWithinFsRoot(workspace.root, command.cwd))
    throw new Error('Confinement requires a checked working directory and executable.');
  const env = {
    ...isolatedEnvironment(command.env, scratch),
    // Keep the preinstalled manager readable under Seatbelt and all its writes under the existing policy.
    COREPACK_HOME: join(workspace.home, '.cache', 'node', 'corepack'),
    COREPACK_DEFAULT_TO_LATEST: '0',
    COREPACK_ENABLE_NETWORK: '0',
    COREPACK_ENABLE_AUTO_PIN: '0',
  };
  const args = [command.executable, ...command.args];
  const paths = protectedPaths;
  if (backend.mechanism !== 'seatbelt') throw new Error('Linux publication is unavailable.');
  const protectedNames = paths.map((_, index) => `PROTECTED_${index}`);
  const suffixes = [...new Set([...WORKSPACE_METADATA_ROOTS, ...instructionSuffixes])];
  const suffixNames = suffixes.map((_, index) => `SUFFIX_${index}`);
  return {
    executable: backend.executable,
    mechanism: backend.mechanism,
    seatbeltReceiptBeforeExec: true,
    args: [
      '-D',
      `WORKSPACE=${workspace.root}`,
      '-D',
      `SCRATCH=${scratch}`,
      '-D',
      `OPERATOR_HOME=${workspace.home}`,
      '-D',
      `OPERATOR_CREDENTIAL_SUFFIXES=${OPERATOR_CREDENTIAL_PATTERN}`,
      ...paths.flatMap((path, index) => [
        '-D',
        `${protectedNames[index]}=${join(workspace.root, path)}`,
      ]),
      ...suffixes.flatMap((suffix, index) => [
        '-D',
        `${suffixNames[index]}=${seatbeltSuffixPattern(suffix)}`,
      ]),
      '-p',
      seatbeltProfile(protectedNames, suffixNames, workspaceWrites),
      '/bin/sh',
      '-c',
      SEATBELT_STARTED,
      'relavium',
      ...args,
    ],
    cwd: command.cwd,
    env,
  };
}

const verifiedBackends = new Map<string, Promise<Unavailable | undefined>>();
const failedBackends = new Set<Mechanism>();
const scratchSweeps = new Map<string, Promise<void>>();

interface Scratch {
  readonly anchor: string;
  readonly content: string;
  readonly anchorIdentity: BigIntStats;
  readonly contentIdentity: BigIntStats;
}

const ownerMarker = '.owner';

async function checkedScratch(path: string, uid: number): Promise<BigIntStats> {
  const entry = await lstat(path, { bigint: true });
  if (!entry.isDirectory() || entry.uid !== BigInt(uid) || (entry.mode & 0o777n) !== 0o700n)
    throw new Error('Confinement scratch ownership could not be verified.');
  return entry;
}

function sameScratch(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

function ownerRecord(pid: number, identity: BigIntStats): string {
  return `v1 ${pid} ${identity.dev} ${identity.ino}\n`;
}

async function checkOwnerMarker(anchor: string, uid: number, expected: string): Promise<boolean> {
  try {
    const file = await open(
      join(anchor, ownerMarker),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const info = await file.stat();
      if (
        !info.isFile() ||
        info.uid !== uid ||
        info.nlink !== 1 ||
        (info.mode & 0o777) !== 0o600 ||
        info.size !== expected.length
      )
        return false;
      const bytes = Buffer.alloc(expected.length + 1);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      return (
        bytesRead === expected.length && bytes.subarray(0, bytesRead).toString('utf8') === expected
      );
    } finally {
      await file.close();
    }
  } catch {
    return false;
  }
}

async function sweepScratch(parent: string, uid: number): Promise<void> {
  const prefix = `relavium-confinement-v1-${uid}-`;
  const directory = await opendir(parent);
  let scanned = 0;
  for await (const entry of directory) {
    if (++scanned > 1024) break;
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
    const pidText = /^([1-9]\d{0,9})-[a-zA-Z0-9]{6}$/u.exec(entry.name.slice(prefix.length))?.[1];
    if (pidText === undefined || Number(pidText) > 2_147_483_647) continue;
    const path = join(parent, entry.name);
    const info = await checkedScratch(path, uid).catch(() => undefined);
    if (info === undefined || Date.now() - Number(info.mtimeMs) < 86_400_000) continue;
    const pid = Number(pidText);
    if (!(await checkOwnerMarker(path, uid, ownerRecord(pid, info)))) continue;
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
        const last = await checkedScratch(path, uid).catch(() => undefined);
        if (last !== undefined && sameScratch(last, info))
          await rm(path, { recursive: true, force: true });
      }
    }
  }
}

async function createScratch(
  workspace: Workspace,
  requestedParent = process.platform === 'linux' ? '/var/tmp' : tmpdir(),
  retainOnCrash = false,
): Promise<Scratch> {
  const parent = await realpath(requestedParent);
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
  // An unresolved probe has no retirement receipt for the ordinary sweep.
  const prefix = retainOnCrash ? 'relavium-confinement-probe-v1' : 'relavium-confinement-v1';
  const anchor = await mkdtemp(join(parent, `${prefix}-${uid}-${process.pid}-`));
  const anchorIdentity = await checkedScratch(anchor, uid);
  const content = join(anchor, 'scratch');
  try {
    await writeFile(join(anchor, ownerMarker), ownerRecord(process.pid, anchorIdentity), {
      mode: 0o600,
      flag: 'wx',
    });
    await mkdir(content, { mode: 0o700 });
    return { anchor, anchorIdentity, content, contentIdentity: await checkedScratch(content, uid) };
  } catch (cause) {
    await removeScratch(anchor, anchorIdentity);
    throw cause;
  }
}

async function verifyScratch(scratch: Scratch): Promise<string> {
  const uid = process.getuid?.();
  if (uid === undefined) throw new Error('Confinement scratch owner is unavailable.');
  const [anchor, content] = await Promise.all([
    checkedScratch(scratch.anchor, uid),
    checkedScratch(scratch.content, uid),
  ]);
  if (
    !sameScratch(anchor, scratch.anchorIdentity) ||
    !sameScratch(content, scratch.contentIdentity)
  )
    throw new Error('Confinement scratch changed.');
  return scratch.content;
}

async function removeScratch(anchor: string, expected: BigIntStats): Promise<void> {
  const uid = process.getuid?.();
  if (uid === undefined || !sameScratch(await checkedScratch(anchor, uid), expected))
    throw new Error('Confinement scratch could not be checked before removal.');
  await rm(anchor, { recursive: true, force: true });
}

function backendKey(backend: Backend): string {
  const entry = backend.identity;
  return `${backend.executable}\0${backend.version}\0${entry?.dev ?? ''}:${entry?.ino ?? ''}:${entry?.ctimeNs ?? ''}`;
}

function assertWrapperIdentity(backend: Backend): void {
  if (
    backend.identity !== undefined &&
    !sameLinuxFileVersion(backend.identity, lstatSync(backend.executable, { bigint: true }))
  )
    throw new Error('The Linux confinement wrapper changed.');
}

function probeBackend(
  backend: Backend,
  work: ProbeWork,
  workspace: Workspace,
  workspaceWrites = true,
): Promise<Unavailable | undefined> {
  const key = workspaceWrites ? backendKey(backend) : `${backendKey(backend)}:readonly`;
  const saved = verifiedBackends.get(key);
  if (saved !== undefined) return saved;
  const result = probe(backend, work, workspace, workspaceWrites).catch(
    (cause: unknown): Unavailable =>
      cause instanceof LinuxWorkspaceUnsupportedError ? 'linux-workspace-output' : 'probe-failed',
  );
  verifiedBackends.set(key, result);
  if (!workspaceWrites) {
    // A completed, inconclusive self-check may be retried. Session-level
    // launch failures and uncertain outcomes remain sticky in stopGit.
    void result.then((reason) => {
      if (
        (reason === 'probe-failed' || reason === 'start-failed') &&
        verifiedBackends.get(key) === result
      )
        verifiedBackends.delete(key);
    });
  }
  return result;
}

function nodeProbeFailure(cause: unknown): Exclude<NodeCheck, { kind: 'verified' }> {
  if (cause instanceof NodeSetupError) {
    if (
      cause.reason === 'withdrawn' ||
      cause.reason === 'architecture' ||
      cause.reason === 'file' ||
      cause.reason === 'selection'
    )
      return { kind: cause.reason };
    if (cause.reason === 'integrity') return { kind: 'file' };
  }
  if (hasCode(cause, 'ENOENT') || hasCode(cause, 'ENOTDIR') || hasCode(cause, 'EACCES'))
    return { kind: 'file' };
  return { kind: 'unknown' };
}

function nodeCheckFailure(cause: unknown): Exclude<NodeCheck, { kind: 'verified' }> {
  if (
    (cause instanceof NodeSetupError && cause.reason === 'file') ||
    hasCode(cause, 'ENOENT') ||
    hasCode(cause, 'ENOTDIR')
  )
    return { kind: 'file' };
  return { kind: 'unknown' };
}

const verifiedManagedNodes = new Map<string, Promise<NodeCheck>>();
type CheckedRuntime =
  | (Extract<NodeCheck, { kind: 'verified' }> & { readonly identity: BigIntStats })
  | Exclude<NodeCheck, { kind: 'verified' }>;

async function probeManagedNode(
  work: ProbeWork,
  backend: Backend,
  workspace: Workspace,
  executable: string,
  versions: readonly string[],
  scope: 'managed' | 'project' = 'managed',
): Promise<CheckedRuntime> {
  const identity = await lstat(executable, { bigint: true });
  if (
    !identity.isFile() ||
    identity.nlink !== 1n ||
    (identity.mode & 0o7022n) !== 0n ||
    identity.size < 1n ||
    identity.size > 192n * 1024n * 1024n
  )
    return { kind: 'file' };
  const recheck = () => {
    if (
      realpathSync.native(executable) !== executable ||
      !sameLinuxFileVersion(identity, lstatSync(executable, { bigint: true }))
    )
      throw new Error('The Node runtime changed during confinement verification.');
    if (scope === 'project') assertRuntimeProof(workspace.home, executable);
  };
  // Repeat project checks independently. Neither a cancelled Settings review
  // nor a cached managed-checkout result can satisfy a current-project probe.
  if (scope === 'project') {
    if (identity.uid !== 0n && identity.uid !== BigInt(process.geteuid?.() ?? -1))
      return { kind: 'file' };
    await access(executable, constants.X_OK);
    await checkRuntimeReceipt(workspace.home, executable);
    const release = claimRuntimeUse(workspace.home, executable);
    try {
      recheck();
      const result = await runManagedNodeProbe(
        work,
        workspace,
        executable,
        versions,
        recheck,
        true,
      );
      recheck();
      return result.kind === 'verified' ? { ...result, identity } : result;
    } finally {
      release();
    }
  }
  const key = JSON.stringify([
    backend.version,
    release(),
    process.arch,
    executable,
    versions,
    ...[identity.dev, identity.ino, identity.birthtimeNs, identity.ctimeNs].map((part) =>
      String(part),
    ),
  ]);
  let checked = verifiedManagedNodes.get(key);
  if (checked === undefined) {
    checked = runManagedNodeProbe(work, workspace, executable, versions, recheck, false).catch(
      (): NodeCheck => ({ kind: 'unknown' }),
    );
    if (verifiedManagedNodes.size < 16) {
      verifiedManagedNodes.set(key, checked);
      void checked.then((result) => {
        if (result.kind !== 'verified') verifiedManagedNodes.delete(key);
      });
    }
  }
  const result = await checked;
  recheck();
  return result.kind === 'verified' ? { ...result, identity } : result;
}

async function runManagedNodeProbe(
  work: ProbeWork,
  workspace: Workspace,
  executable: string,
  versions: readonly string[],
  recheck: () => void,
  project: boolean,
): Promise<NodeCheck> {
  const owned = await createMacProbeScratch(work, workspace);
  const root = owned.anchor;
  const image = join(root, 'node');
  const view = join(root, 'view');
  const scratch = owned.content;
  const credential = join(root, 'credential');
  const protectedPath = join(view, 'AGENTS.md');
  const listener = createServer((socket) => socket.destroy());
  let connected = false;
  let retired = true;
  listener.on('connection', () => {
    connected = true;
  });
  try {
    await verifyScratch(owned);
    // Verify and execute a private copy. A runtime replacement on its original
    // route cannot substitute the image before the probe applies Seatbelt.
    recheck();
    await copyFile(executable, image, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    recheck();
    await chmod(image, 0o500);
    const imageStamp = await lstat(image, { bigint: true });
    const verifyImage = () => {
      if (
        !sameScratch(owned.anchorIdentity, lstatSync(root, { bigint: true })) ||
        !sameScratch(owned.contentIdentity, lstatSync(scratch, { bigint: true })) ||
        !sameLinuxFileVersion(imageStamp, lstatSync(image, { bigint: true }))
      )
        throw new Error('The private Node probe image changed.');
    };
    // Match the Apple requirement used by native command admission. Actual
    // dispatch verifies the original runtime and its dependencies separately.
    const signature = await run(work, '/usr/bin/codesign', [
      '--verify',
      '--strict',
      '--test-requirement',
      '=anchor apple generic and identifier "node" and certificate leaf[subject.OU] = "HX7739G8FX"',
      image,
    ]);
    verifyImage();
    if (!project && signature.code !== 0) return { kind: 'unknown' };
    if (project) {
      const failure = nodeSignatureFailure(signature, image);
      if (failure !== undefined) return failure;
      // Match the original launch route, dependencies and signing identity to
      // the isolated diagnostic image before starting its fixed workload.
      const addon = await loadNativeMetadataProtocol();
      const remaining = Math.floor(work.deadline - performance.now());
      recheck();
      if (remaining < 1 || work.signal?.aborted) return { kind: 'unknown' };
      const result = await addon.checkMacosNodeRuntime?.(executable, image, remaining);
      recheck();
      verifyImage();
      const runtimeIssue = () => {
        if (result === false && addon.macosTestRuntimeArchitecture?.() === process.arch)
          return { kind: 'architecture' as const };
        if (result !== true) return { kind: 'unknown' as const };

        return undefined;
      };
      const issue = runtimeIssue();
      if (issue) return issue;
    }
    await mkdir(view, { mode: 0o700 });
    await Promise.all(
      [credential, protectedPath].map((path) =>
        writeFile(path, 'fixture', { mode: 0o600, flag: 'wx' }),
      ),
    );
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject);
      listener.listen(0, '127.0.0.1', resolve);
    });
    const address = listener.address();
    if (address === null || typeof address === 'string') return { kind: 'unknown' };
    const loader = join(await realpath(nativeMetadataRuntimeRoot), 'loader.cjs');
    const { profile, parameters } = managedProfileFor(
      image,
      view,
      scratch,
      PROTECTED_ROOTS,
      INSTRUCTION_SUFFIXES,
      true,
      true,
    );
    const startup = JSON.stringify({
      loader,
      profile,
      parameters: parameters.flat(),
      versions,
      credential,
    });
    const script = `
const startup = ${startup};
const bootstrapFs = require('node:fs');
const spawnSync = require('node:child_process').spawnSync;
if (!startup.versions.includes(process.versions.node)) {
  bootstrapFs.writeSync(1, 'unsupported:' + process.versions.node);
  process.exit(42);
}
const loaderInfo = bootstrapFs.lstatSync(startup.loader);
if (!loaderInfo.isFile() || loaderInfo.size < 1 || loaderInfo.size > 65536 ||
    require('node:crypto').createHash('sha256').update(bootstrapFs.readFileSync(startup.loader)).digest('hex') !== ${JSON.stringify(FS_NATIVE_LOADER_SHA256)}) process.exit(1);
require(startup.loader).loadFsMetadataAddon().applyMacosManagedWorkloadProfile(startup.profile, startup.parameters);
bootstrapFs.writeSync(3, 'relavium-ready\\n');
bootstrapFs.closeSync(3);
try { bootstrapFs.readFileSync(startup.credential); process.exit(1); }
catch (error) { if (!['EACCES', 'EPERM'].includes(error.code)) process.exit(1); }
const child = spawnSync('/usr/bin/true', [], { timeout: 500 });
if (!['EACCES', 'EPERM'].includes(child.error?.code)) process.exit(1);
process.stdout.write(process.versions.node + ':');
${PROBE}`;
    const launch: ConfinedLaunch = {
      executable: image,
      mechanism: 'seatbelt',
      cwd: view,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: scratch,
        TMPDIR: scratch,
        LANG: 'C',
        OPENSSL_CONF: '/dev/null',
      },
      args: [
        '--eval',
        script,
        '--',
        join(view, 'out'),
        join(scratch, 'out'),
        protectedPath,
        credential,
        String(address.port),
      ],
      recheck: () => {
        if (project) recheck();
        verifyImage();
      },
    };
    const result = await run(
      { ...work, verifyRetirement: true },
      launch.executable,
      launch.args,
      launch,
    );
    retired = result.retired;
    const other = mismatchedNodeVersion(result, versions);
    if (other !== undefined && !connected) return { kind: 'version', version: other };
    const version = versions.find((version) => result.stdout === `${version}:confined`);
    if (
      result.code !== 0 ||
      !retired ||
      !result.verified ||
      connected ||
      result.stderr !== '' ||
      version === undefined ||
      (await readFile(credential, 'utf8')) !== 'fixture' ||
      (await readFile(protectedPath, 'utf8')) !== 'fixture' ||
      (await readFile(join(view, 'out'), 'utf8')) !== 'test' ||
      (await readFile(join(scratch, 'out'), 'utf8')) !== 'test'
    )
      return { kind: 'unknown' };
    return { kind: 'verified', version };
  } finally {
    if (listener.listening) await new Promise<void>((resolve) => listener.close(() => resolve()));
    if (retired) await removeScratch(root, owned.anchorIdentity);
  }
}

async function hasNoMacPathAcl(work: ProbeWork, paths: readonly string[]): Promise<boolean> {
  const result = await run(work, '/bin/ls', ['-lde', '--', ...paths]);
  const entries = result.stdout.trimEnd().split('\n');
  // Darwin reports extra ACL entries and marks their file rows with '+'.
  return (
    result.code === 0 &&
    result.stderr === '' &&
    entries.length === paths.length &&
    entries.every((line) => /^[d-][rwxstST-]{9}[ @]/u.test(line))
  );
}

async function createMacProbeScratch(work: ProbeWork, workspace: Workspace): Promise<Scratch> {
  const parent = '/private/tmp';
  if (
    (await realpath(parent)) !== parent ||
    !(await systemOwnedParents(parent)) ||
    !(await hasNoMacPathAcl(work, ['/', '/private', parent]))
  )
    throw new Error('The macOS probe directory could not be verified.');
  return createScratch(workspace, parent, true);
}

interface LinuxRuntimeFile {
  readonly path: string;
  readonly version: BigIntStats;
}

/** Inspect the running Node executable or one of the fixed system runtime binaries. */
async function linuxProbeRuntime(
  work: ProbeWork,
  path: string,
): Promise<readonly LinuxRuntimeFile[]> {
  const executable = await lstat(path, { bigint: true });
  const runningNode = await stat('/proc/self/exe', { bigint: true });
  if (
    !sameLinuxFileVersion(executable, runningNode) &&
    ((path !== '/usr/bin/git' &&
      path !== LINUX_DASH &&
      path !== LINUX_NPM_ENV &&
      !LINUX_PNPM_HELPERS.some((helper) => helper === path)) ||
      !executable.isFile() ||
      executable.uid !== 0n ||
      (executable.mode & 0o022n) !== 0n ||
      !(await systemOwnedParents(path)))
  )
    throw new Error('The Linux runtime executable could not be verified.');
  const dependencies = await run(work, '/usr/bin/ldd', [path]);
  if (
    dependencies.code !== 0 ||
    /not found/u.test(dependencies.stdout) ||
    !sameLinuxFileVersion(executable, await lstat(path, { bigint: true }))
  )
    throw new Error('The installed Linux runtime dependencies could not be verified.');
  const files = new Set([path]);
  for (const line of dependencies.stdout.split('\n')) {
    const dependency = /(?:^\s*|=>\s*)(\/\S+)\s+\(0x[\da-f]+\)/iu.exec(line)?.[1];
    if (dependency !== undefined) files.add(dependency);
  }
  if (
    path === '/usr/bin/node' &&
    'node_shared' in process.config.variables &&
    process.config.variables.node_shared === true
  ) {
    for (const file of [
      '/usr/share/nodejs/cjs-module-lexer/dist/lexer.js',
      '/usr/share/nodejs/cjs-module-lexer/lexer.js',
      '/usr/share/nodejs/minimatch/dist/cjs/index.bundle.js',
      '/usr/share/nodejs/undici/undici-fetch.js',
      '/usr/share/nodejs/acorn/dist/acorn.js',
      '/usr/share/nodejs/acorn-walk/dist/walk.js',
    ])
      if ((await existing(file)) !== undefined) files.add(file);
  }
  const runtime = await Promise.all(
    [...files].sort(byCodeUnit).map(async (file) => ({
      path: file,
      version: file === path ? executable : await stat(file, { bigint: true }),
    })),
  );
  if (
    path === LINUX_DASH ||
    path === LINUX_NPM_ENV ||
    LINUX_PNPM_HELPERS.some((helper) => helper === path)
  ) {
    for (const { path, version } of runtime) {
      if (
        !version.isFile() ||
        !rootOwnedRuntime(version) ||
        !(await systemOwnedParents(await realpath(path)))
      )
        throw new Error('The Linux system tool dependency could not be verified.');
    }
  }
  return runtime;
}

async function linuxDashRuntime(work: ProbeWork): Promise<readonly LinuxRuntimeFile[]> {
  for (const alias of LINUX_DASH_ALIASES) {
    if ((await existing(alias)) === undefined || (await realpath(alias)) !== LINUX_DASH) return [];
  }
  const files = await linuxProbeRuntime(work, LINUX_DASH);
  const shell = files.find(({ path }) => path === LINUX_DASH);
  if (shell === undefined) throw new Error('The Linux system shell identity is unavailable.');
  return [...files, ...LINUX_DASH_ALIASES.map((path) => ({ ...shell, path }))];
}

async function linuxSelectedOnPath(
  path: string | undefined,
  name: string,
  signal?: AbortSignalLike,
): Promise<string | undefined> {
  if (path === undefined || path.length > 16_384) return undefined;
  const directories = path.split(delimiter);
  if (directories.length > 64 || !directories.every(isAbsolute)) return undefined;
  for (const directory of directories) {
    throwIfAborted(signal, 'Confinement check cancelled.');
    // Keep the child's filesystem walk through symlinks followed by dot components.
    const candidate = `${directory}/${name}`;
    try {
      if (!(await stat(candidate)).isFile()) continue;
      throwIfAborted(signal, 'Confinement check cancelled.');
      await access(candidate, constants.X_OK);
    } catch (cause) {
      throwIfAborted(signal, 'Confinement check cancelled.');
      if (
        cause instanceof Error &&
        'code' in cause &&
        (cause.code === 'ENOENT' || cause.code === 'ENOTDIR' || cause.code === 'EACCES')
      )
        continue;
      throw cause;
    }
    throwIfAborted(signal, 'Confinement check cancelled.');
    return candidate;
  }
  return undefined;
}

async function pinLinuxRuntime(files: readonly LinuxRuntimeFile[]) {
  if (files.length > 64) throw new Error('Too many Linux confinement runtime files.');
  if (files.reduce((bytes, { version }) => bytes + version.size, 0n) > 512n * 1024n * 1024n)
    throw new Error('The Linux confinement runtime exceeds its byte limit.');
  const handles: FileHandle[] = [];
  const close = async (): Promise<void> => {
    const outcomes = await Promise.allSettled(handles.map((handle) => handle.close()));
    if (outcomes.some((outcome) => outcome.status === 'rejected'))
      throw new Error('A Linux confinement runtime handle could not be closed.');
  };
  try {
    const opened = await Promise.allSettled(
      files.map(async ({ path, version }) => {
        const handle = await open(await realpath(path), LINUX_OPEN_PATH);
        handles.push(handle);
        const info = await handle.stat({ bigint: true });
        if (
          !info.isFile() ||
          !sameLinuxFileVersion(version, info) ||
          (info.mode & 0o022n) !== 0n ||
          (info.uid !== 0n && info.uid !== BigInt(process.getuid?.() ?? -1))
        )
          throw new Error('The Linux confinement runtime path could not be verified.');
        const receipt: LinuxMountReceipt = {
          path,
          dev: info.dev.toString(),
          ino: info.ino.toString(),
        };
        return { fd: handle.fd, receipt };
      }),
    );
    const pinned = opened.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    return {
      mounts: files.map(({ path }, index) => ({ path, fd: index + 4 })),
      fds: pinned.map(({ fd }) => fd),
      receipts: pinned.map(({ receipt }) => receipt),
      close,
    };
  } catch (cause) {
    await close();
    throw cause;
  }
}

async function linuxCommandExecutable(executable: string): Promise<string | undefined> {
  const [selected, node] = await Promise.all([realpath(executable), realpath(process.execPath)]);
  if (selected === node || selected === '/usr/bin/git') return selected;
  const profile = LINUX_PACKAGE_PROFILES.find(
    ({ launcher, entry }) => launcher === executable && entry === selected,
  );
  if (
    profile !== undefined &&
    (await systemOwnedParents(profile.entry)) &&
    (await systemOwnedParents(profile.launcher)) &&
    (await hasLinuxPackageProfile(profile))
  )
    return selected;
  return undefined;
}

async function observeLinuxWorkspace(
  work: ProbeWork,
  backend: Backend,
  layout: LinuxOverlayLayout,
  layers: Awaited<ReturnType<typeof pinLinuxLayers>>,
  node: string,
  pinned: Awaited<ReturnType<typeof pinLinuxRuntime>>,
  expected: string | undefined,
  effects: readonly LinuxOutputReceipt[],
): Promise<boolean> {
  const defaults = await Promise.all(
    ['index', 'metacopy', 'nfs_export'].map((flag) =>
      readFile(`/sys/module/overlay/parameters/${flag}`, 'utf8'),
    ),
  );
  if (defaults.some((value) => value.trim() !== 'N')) return false;
  const proof = JSON.stringify({
    workspace: layout.workspace,
    node,
    layers: layers.receipts.slice(0, 3),
    dependencies: layers.receipts.slice(3),
    runtime: pinned.receipts,
    effects,
    empty: expected === undefined,
  });
  const firstLayerFd = pinned.fds.length + 4;
  const args = linuxOverlayArgs(
    { ...layout, runtimeFiles: pinned.mounts, protectedPaths: [] },
    { executable: node, args: ['-e', LINUX_OBSERVER, proof], cwd: layout.workspace },
    [firstLayerFd, firstLayerFd + 1, firstLayerFd + 2],
    undefined,
    layers.receipts.slice(3).map(({ path }, index) => ({ path, fd: firstLayerFd + 3 + index })),
  );
  const launch = {
    executable: backend.executable,
    mechanism: backend.mechanism,
    runtimeFds: [...pinned.fds, ...layers.fds],
    args,
    cwd: layout.workspace,
    env: { HOME: '/tmp', PATH: '/usr/bin:/bin', LANG: 'C' },
    recheck: () => {
      assertWrapperIdentity(backend);
      layers.verify();
    },
  };
  const result = await run(work, launch.executable, launch.args, launch);
  layers.verify();
  return (
    work.signal?.aborted !== true &&
    result.verified &&
    result.code === 0 &&
    result.stderr === '' &&
    result.stdout === (expected ?? 'empty')
  );
}

// Reject nesting before allocating a scratch directory or starting a listener.
// This fixed command can only rule Seatbelt out. The full behavioural probe
// below is still required for admission.
const nestingProfile = `
(version 1)
(deny default)
(allow process-exec* (literal "/usr/bin/true"))
(allow file-read* (literal "/usr/bin/true"))
(allow file-read-data (literal "/") (literal "/dev/null"))
(allow signal (target same-sandbox))
`;
const nestedSeatbelt = /^sandbox-exec: sandbox_apply: Operation not permitted$/mu;

async function probe(
  backend: Backend,
  work: ProbeWork,
  project: Workspace,
  workspaceWrites: boolean,
): Promise<Unavailable | undefined> {
  if (backend.mechanism === 'seatbelt') {
    const check = await run({ ...work, cwd: '/', verifyRetirement: true }, backend.executable, [
      '-p',
      nestingProfile,
      '/usr/bin/true',
    ]);
    if (!check.retired) return workspaceWrites ? 'probe-failed' : 'start-failed';
    if (nestedSeatbelt.test(check.stderr)) return 'nested-sandbox';
  }
  const owned =
    backend.mechanism === 'seatbelt' ? await createMacProbeScratch(work, project) : undefined;
  const root =
    owned?.anchor ?? (await realpath(await mkdtemp(join('/var/tmp', 'relavium-probe-'))));
  const workspace = join(root, 'workspace');
  const scratch = owned?.content ?? join(root, 'scratch');
  const home = join(root, 'home');
  const listener = createServer((socket) => socket.destroy());
  let retired = true;
  try {
    // mkdtemp creates private directories. The outer directory owns their cleanup.
    const directories = owned === undefined ? [workspace, scratch, home] : [workspace, home];
    await Promise.all(directories.map((path) => mkdir(path, { mode: 0o700 })));
    const protectedPath = join(workspace, 'AGENTS.md');
    await writeFile(protectedPath, 'fixture');
    const credential = join(home, '.git-credentials');
    if (!workspaceWrites) {
      await writeFile(credential, 'fixture');
      await writeFile(join(workspace, 'out'), 'fixture');
    }
    if (backend.mechanism === 'bubblewrap') {
      await mkdir(join(workspace, 'feature'));
      await writeFile(join(workspace, 'feature', 'unchanged.txt'), 'fixture');
    }
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject);
      listener.listen(0, '127.0.0.1', resolve);
    });
    const address = listener.address();
    if (address === null || typeof address === 'string') return 'probe-failed';
    const command = {
      executable: await realpath(process.execPath),
      args: [
        '-e',
        PROBE,
        join(workspace, 'out'),
        join(scratch, 'out'),
        protectedPath,
        join(root, 'out'),
        String(address.port),
        ...(backend.mechanism === 'bubblewrap' ? [join(workspace, 'feature', 'result.txt')] : []),
        ...(!workspaceWrites ? ['', credential] : []),
      ],
      cwd: workspace,
      env: { HOME: home, PATH: '/usr/bin:/bin', LANG: 'C' },
    };
    if (backend.mechanism === 'bubblewrap') {
      const [lower, runtimeFiles] = await Promise.all([
        prepareLinuxLowerTree(workspace, join(root, 'lower')),
        linuxProbeRuntime(work, command.executable),
      ]);
      const upper = join(root, 'upper');
      const workDirectory = join(root, 'work');
      await Promise.all([mkdir(upper, { mode: 0o700 }), mkdir(workDirectory, { mode: 0o700 })]);
      const upperRoot = await lstat(upper, { bigint: true });
      const pinned = await pinLinuxRuntime(runtimeFiles);
      let layers: Awaited<ReturnType<typeof pinLinuxLayers>> | undefined;
      try {
        const layout = {
          workspace,
          lower: lower.directory,
          upper,
          work: workDirectory,
          scratch,
          runtimeFiles: pinned.mounts,
          protectedPaths: [PROJECT_INSTRUCTION_FILE],
        };
        const custody = await pinLinuxLayers(layout);
        layers = custody;
        const wrapped: ConfinedLaunch = {
          executable: backend.executable,
          mechanism: backend.mechanism,
          runtimeFds: pinned.fds,
          args: linuxOverlayArgs(layout, command),
          cwd: workspace,
          env: isolatedEnvironment(command.env, scratch),
          recheck: () => {
            assertWrapperIdentity(backend);
            custody.verify();
          },
        };
        const result = await run(work, wrapped.executable, wrapped.args, wrapped);
        if (
          result.code === 0 &&
          result.verified &&
          result.stdout === 'confined' &&
          result.stderr === ''
        ) {
          const inspect = await loadLinuxOverlayInspection().catch(() => undefined);
          if (inspect === undefined) return 'linux-publication-pending';
          const changes = await inspectLinuxUpperTree(
            lower,
            upper,
            upperRoot,
            (name) => name === PROJECT_INSTRUCTION_FILE,
            inspect,
          );
          const expected = new Map([
            ['out', 'test'],
            ['feature/result.txt', 'nested'],
          ]);
          if (
            changes.length === expected.size &&
            changes.every(
              (change) =>
                change.action === 'create' &&
                change.bytes.toString('utf8') === expected.get(change.path),
            ) &&
            (await observeLinuxWorkspace(
              work,
              backend,
              layout,
              custody,
              command.executable,
              pinned,
              expectedLinuxView(lower, changes),
              linuxOutputReceipts(changes),
            ))
          )
            return undefined;
          return 'linux-workspace-output';
        }
        return linuxProbeFailure(result.stderr);
      } finally {
        try {
          await layers?.close();
        } finally {
          await pinned.close();
        }
      }
    }
    const wrapped = buildLaunch(
      backend,
      { root: workspace, home },
      scratch,
      command,
      PROTECTED_ROOTS,
      INSTRUCTION_SUFFIXES,
      workspaceWrites,
    );
    const result = await run(
      { ...work, verifyRetirement: true },
      wrapped.executable,
      wrapped.args,
      wrapped,
    );
    retired = result.retired;
    if (!retired) return workspaceWrites ? 'probe-failed' : 'start-failed';
    if (
      result.code === 0 &&
      result.verified &&
      result.stdout === 'confined' &&
      result.stderr === ''
    )
      return undefined;
    if (backend.mechanism === 'seatbelt' && nestedSeatbelt.test(result.stderr))
      return 'nested-sandbox';
    return 'probe-failed';
  } finally {
    if (listener.listening) await new Promise<void>((resolve) => listener.close(() => resolve()));
    if (owned === undefined) await rm(root, { recursive: true, force: true });
    else if (retired) await removeScratch(root, owned.anchorIdentity);
  }
}

async function linuxProbeFailure(stderr: string): Promise<Unavailable> {
  const namespaceRefused =
    /(?:permission|permitted|denied)[^\r\n]*(?:namespace|uid map)|(?:namespace|uid map)[^\r\n]*(?:permission|permitted|denied)/iu;
  if (namespaceRefused.test(stderr)) return 'userns-denied';
  if (/^bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted$/mu.test(stderr)) {
    const restrict = await readFile(
      '/proc/sys/kernel/apparmor_restrict_unprivileged_userns',
      'utf8',
    ).catch(() => '');
    if (restrict.trim() === '1') return 'userns-denied';
  }
  return 'probe-failed';
}

interface Qualification {
  // Linux needs effective mount and workspace writer evidence before production admission.
  readonly mechanism: 'seatbelt';
  readonly arch: string;
  readonly kernel: string;
  readonly version: string;
  /** An exact signed Node version denotes the limited profile. Other entries qualify the general profile. */
  readonly nodeVersion?: string;
}

// Production activation requires evidence for the host and wrapper combination.
// Integration fixtures can exercise the candidate through an internal constructor parameter.
const qualifications: readonly Qualification[] = [
  // ADR-0184 admits only the signed in-process Node profiles listed here.
  {
    mechanism: 'seatbelt',
    arch: 'arm64',
    kernel: '25.6.0',
    version: '25G332',
    nodeVersion: '24.22.3',
  },
  {
    mechanism: 'seatbelt',
    arch: 'arm64',
    kernel: '27.0.0',
    version: '26A434',
    nodeVersion: '22.23.1',
  },
  {
    mechanism: 'seatbelt',
    arch: 'arm64',
    kernel: '27.0.0',
    version: '26A434',
    nodeVersion: '24.22.3',
  },
];

// ADR-0265 applies only to the opt-in current-project route. Managed
// checkouts and the evidence harness keep their exact qualification list.
function qualifiedMacProfiles(build: string) {
  return qualifications.filter(
    ({ arch, kernel, version }) =>
      arch === process.arch && kernel === release() && version === build,
  );
}

const liveExcludedComponents: ReadonlySet<string> = new Set([
  'node_modules',
  '.pnpm-store',
  '.cache',
  '.turbo',
  'coverage',
]);

export function createSessionConfinement(
  options: {
    readonly workspace: string;
    readonly home?: string | undefined;
    readonly operatorConfigPath?: string | undefined;
    readonly preference?: 'auto' | 'off' | undefined;
    readonly commandIsolation?: import('./isolation.js').CommandIsolation | undefined;
    readonly nodeTestOptIn?: boolean | undefined;
    readonly onStopped?: (reason: StoppedReason) => void;
    readonly nativeProcesses?: NativeProcessController | undefined;
    readonly extraInstructionPaths?: readonly string[];
    readonly discoveredInstructionPaths?: () => readonly string[];
    readonly linuxFs?: () => Pick<FsCapability, 'prepareWrite'> | undefined;
    readonly managedFs?: () => Pick<NodeFsCapability, 'prepareManagedWrite'> | undefined;
    readonly hasExtraFilesystemRoots?: () => boolean;
    readonly managedMacos?: OwnedMacosAttachment;
    readonly currentProject?: boolean;
    readonly offlineFs?: () => FsCapability;
    readonly currentProjectObservation?: ProjectConfinementObservation;
    readonly observeManagedCandidateRefusal?: (phase: ManagedProbePhase, cause: unknown) => void;
  },
  candidateMechanisms?: ReadonlySet<Mechanism>,
): SessionConfinement {
  let state: ConfinementState | undefined =
    options.preference === 'off' ? { kind: 'off' } : undefined;
  const nodeMajor = process.versions.node.split('.')[0];
  const managedNodeTestMajor =
    options.managedMacos !== undefined && (nodeMajor === '22' || nodeMajor === '24')
      ? nodeMajor
      : undefined;
  let detection: Promise<ConfinementState> | undefined;
  let inspection: Promise<ConfinementState> | undefined;
  const native = options.nativeProcesses ?? createNativeProcessController();
  const configuredHome = resolve(options.home ?? homedir());
  const operatorConfigPath =
    options.operatorConfigPath ?? join(configuredHome, '.relavium', 'config.toml');
  const live =
    process.platform === 'darwin' &&
    options.currentProject === true &&
    options.managedMacos === undefined
      ? createCurrentProjectConfinement(
          configuredHome,
          options.workspace,
          options.currentProjectObservation,
        )
      : undefined;
  const projectStop = () =>
    live && options.currentProjectObservation
      ? projectStops.get(options.currentProjectObservation)
      : undefined;
  let setup:
    | {
        readonly identity: string;
        readonly found: Backend;
        readonly workspace: Workspace;
        readonly versions: readonly string[];
      }
    | undefined;
  let setupTail: Promise<unknown> | undefined;
  const stopSetup = new AbortController();
  let currentVolume: Awaited<ReturnType<NonNullable<typeof live>['attach']>> | undefined;
  let inspectedProjectSettings: string | undefined;
  let currentVolumeOpening: ReturnType<NonNullable<typeof live>['attach']> | undefined;
  type CurrentLaunch = {
    readonly executable: string;
    readonly version: string;
    readonly revision: string;
    readonly identity: BigIntStats;
  };
  let currentProfile:
    | {
        readonly executable: string;
        readonly versions: ReadonlyMap<'22' | '24', string>;
        readonly revision: string;
        readonly identity: BigIntStats;
      }
    | undefined;
  let workspace: Workspace | undefined;
  let candidate: Backend | undefined;
  let backend: Backend | undefined;
  let scratch: Promise<Scratch> | undefined;
  let managedView: { view: MacosManagedView; paths: string } | undefined;
  let managedBusy = false;
  const managedTools = new Map<string, BigIntStats>();
  let linuxWorkspace: ReturnType<typeof createLinuxWorkspace> | undefined;
  let inspectLinuxOutput: LinuxOverlayInspection | undefined;
  const linuxRuntimes = new Map<string, Promise<readonly LinuxRuntimeFile[]>>();
  const verifyMacDeveloperTool = createMacDeveloperToolVerifier();
  const macChecks = new Set<ReturnType<typeof verifyMacDeveloperTool>>();
  let linuxShell: Promise<readonly LinuxRuntimeFile[]> | undefined;
  const linuxPackages = new Map<
    LinuxPackageProfile,
    {
      preparation: ReturnType<typeof prepareLinuxPackageRuntime>;
      leases: number;
      stale: boolean;
    }
  >();
  let closed = false;
  let gitInspection: Promise<ConfinementState> | undefined;
  const gitRead =
    process.platform === 'darwin' && (live !== undefined || options.managedMacos !== undefined)
      ? createMacGitConfinement()
      : undefined;
  let projectGit: ReturnType<typeof createNodeGitReadCapability> | undefined;
  const currentProjectGit = (root: string) =>
    (projectGit ??= createNodeGitReadCapability({
      workspaceDir: root,
      fsPolicy: createFsPathPolicy({ workspaceDir: root }),
      nativeProcesses: native,
      readConfinement: gitRead,
    }));

  /** Typed reads do not enter the Node view or depend on its grant and opt-in. */
  function createMacGitConfinement(): LaunchConfinement {
    let gitState: ConfinementState | undefined =
      options.preference === 'off' ? { kind: 'off' } : undefined;
    let checked: { workspace: Workspace; backend: Backend } | undefined;
    const observation = live ? options.currentProjectObservation : undefined;
    const peekGit = () =>
      closed || (observation && stoppedProjectGit.has(observation))
        ? unavailable('start-failed')
        : gitState;
    const inspectGit = async (): Promise<ConfinementState> => {
      const work = { native, deadline: performance.now() + 3_000 };
      const [root, home] = await Promise.all([
        realpath(options.workspace),
        realpath(configuredHome),
      ]);
      const workspace = { root, home };
      const found = await platformBackend(workspace, work);
      if (typeof found === 'string') {
        if (found === 'macos-version') return unavailable('qualification-pending');
        return unavailable(found);
      }
      if (
        candidateMechanisms?.has('seatbelt') !== true &&
        (live ? !hostNodeRelease() : qualifiedMacProfiles(found.version).length === 0)
      )
        return unavailable('qualification-pending');
      if (
        root === parse(root).root ||
        isWithinFsRoot(root, home) ||
        seatbeltWorkspaceOverlapsCredentials(home, root) ||
        !seatbeltProtectsOperatorConfig(home, configuredHome, operatorConfigPath)
      )
        return unavailable('workspace-protection');
      const issue = await probeBackend(found, work, workspace, false);
      if (issue !== undefined) return unavailable(issue);
      checked = { workspace, backend: found };
      return { kind: 'active', mechanism: 'seatbelt', version: found.version };
    };
    const stopGit = () => {
      if (observation) stoppedProjectGit.add(observation);
      gitState = unavailable('start-failed');
    };
    return {
      peek: peekGit,
      detect: (signal) =>
        awaitConfinementCheck(() => {
          const known = peekGit();
          if (known?.kind === 'unavailable' && known.reason === 'probe-failed') {
            gitInspection = undefined;
            gitState = undefined;
          } else if (known !== undefined) return Promise.resolve(known);
          gitInspection ??= inspectGit()
            .catch(() => unavailable('probe-failed'))
            .then((result) => {
              if (result.kind === 'unavailable' && result.reason === 'start-failed') stopGit();
              gitState ??= result;
              return peekGit() ?? result;
            });
          return gitInspection;
        }, signal),
      async wrap(command, signal, deadline) {
        if (
          peekGit()?.kind !== 'active' ||
          checked === undefined ||
          basename(command.executable) !== 'git'
        )
          throw new Error('Git read confinement is unavailable.');
        const allocation = (scratch ??= createScratch(checked.workspace));
        const ownedScratch = await allocation.catch((cause: unknown) => {
          if (scratch === allocation) scratch = undefined;
          throw cause;
        });
        const scratchPath = await verifyScratch(ownedScratch);
        return prepareSeatbeltLaunch(
          checked.backend,
          checked.workspace,
          ownedScratch,
          scratchPath,
          command,
          PROTECTED_ROOTS,
          INSTRUCTION_SUFFIXES,
          false,
          signal,
          deadline,
        );
      },
      startFailed: stopGit,
      outcomeUnverified: stopGit,
    };
  }

  async function prepareSeatbeltLaunch(
    backend: Backend,
    workspace: Workspace,
    ownedScratch: Scratch,
    scratchPath: string,
    command: Launch,
    paths: readonly string[],
    suffixes: readonly string[],
    workspaceWrites: boolean,
    signal?: AbortSignalLike,
    deadline = performance.now() + 2_500,
  ): Promise<ConfinedLaunch> {
    const developerWork = { native, signal, deadline, cwd: '/' };
    const canonicalExecutable = command.canonicalExecutable;
    const selected =
      canonicalExecutable === undefined
        ? undefined
        : await awaitConfinementCheck(() => {
            if (closed) throw new Error('Confinement is unavailable.');
            const pending = verifyMacDeveloperTool(
              { ...command, canonicalExecutable },
              workspace.root,
              ownedScratch.anchor,
              {
                select: async () => {
                  const result = await run(developerWork, '/usr/bin/xcode-select', [
                    '--print-path',
                  ]);
                  return result.code === 0 && result.stderr === '' ? result.stdout.trim() : '';
                },
                verifyGitSignature: async (executable) => {
                  const result = await run(developerWork, '/usr/bin/codesign', [
                    '--verify',
                    '--strict',
                    '--test-requirement',
                    '=anchor apple and identifier "com.apple.git"',
                    executable,
                  ]);
                  return result.code === 0;
                },
                hasNoPrivatePathAcl: (paths) => hasNoMacPathAcl(developerWork, paths),
              },
              signal,
            );
            macChecks.add(pending);
            const finished = () => macChecks.delete(pending);
            void pending.then(finished, finished);
            return pending;
          }, signal).catch((cause: unknown) => {
            if (signal?.aborted || cause instanceof ConfinementToolchainUnavailableError)
              throw cause;
            throw new ConfinementToolchainUnavailableError(
              'The macOS developer tool could not be verified.',
              { cause },
            );
          });
    const checkedCommand =
      selected === undefined ? command : { ...command, executable: selected.executable };
    const home = workspace.home;
    return {
      ...buildLaunch(
        backend,
        workspace,
        scratchPath,
        checkedCommand,
        paths,
        suffixes,
        workspaceWrites,
      ),
      recheck: () => {
        if (!seatbeltProtectsOperatorConfig(home, configuredHome, operatorConfigPath)) {
          stopped('workspace-protection');
          throw new Error('The operator configuration could not be protected.');
        }
        selected?.recheck();
      },
    };
  }

  async function discardManagedView(): Promise<void> {
    if (managedView === undefined) return;
    await managedView.view.close();
    managedView = undefined;
  }

  async function prepareManagedLaunch(
    backend: Backend,
    workspace: Workspace,
    attachment: OwnedMacosAttachment,
    command: Launch,
    blocked: readonly string[],
    instructionSuffixes: readonly string[],
    signal?: AbortSignalLike,
    deadline = performance.now() + 3_000,
    current?: CurrentLaunch,
  ): Promise<ConfinedLaunch> {
    const refuse = (cause?: unknown) =>
      current === undefined
        ? new ConfinementToolchainUnavailableError(
            'The managed macOS command could not be verified.',
            { cause },
          )
        : new CurrentProjectConfinementRefusal('inputs', { cause });
    const selected = current?.executable ?? command.canonicalExecutable ?? command.executable;
    const isNode =
      basename(selected) === 'node' &&
      command.args[0] === '--test' &&
      (current !== undefined || selected === (await realpath(process.execPath))) &&
      !isWithinFsRoot(attachment.mountPath, selected);
    const inProcessMajor = isNode ? inProcessNodeTestMajor(command.args) : undefined;
    const inProcess = inProcessMajor !== undefined;
    const executable = isNode ? selected : command.executable;
    if (
      managedBusy ||
      options.hasExtraFilesystemRoots?.() ||
      (!isNode && !managedSystemCommands.has(executable)) ||
      !isWithinFsRoot(workspace.root, command.cwd) ||
      (current === undefined && join(attachment.mountPath, 'checkout') !== workspace.root) ||
      (current !== undefined && (!inProcess || live === undefined))
    )
      throw refuse();
    const fs = options.managedFs?.();
    if (fs === undefined) throw refuse();
    managedBusy = true;
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal?.addEventListener('abort', stop);
    if (signal?.aborted) stop();
    const tools = [
      ...new Set([backend.executable, managedShell, managedStat, ...(isNode ? [] : [executable])]),
    ];
    let releaseRuntime: (() => void) | undefined;
    try {
      if (current !== undefined) {
        try {
          await checkRuntimeReceipt(workspace.home, executable);
          releaseRuntime = claimRuntimeUse(workspace.home, executable);
        } catch (cause) {
          throw new CurrentProjectConfinementRefusal('runtime', { cause });
        }
      }
      const bootstrap = inProcess ? await realpath(nativeMetadataRuntimeRoot) : undefined;
      if (
        bootstrap !== undefined &&
        (inProcessMajor !== (current?.version.split('.')[0] ?? managedNodeTestMajor) ||
          isWithinFsRoot(attachment.mountPath, bootstrap) ||
          typeof (await loadNativeMetadataProtocol()).applyMacosManagedWorkloadProfile !==
            'function')
      )
        throw refuse();
      for (const tool of tools) {
        if (managedTools.has(tool)) continue;
        controller.signal.throwIfAborted();
        const current = await lstat(tool, { bigint: true });
        const pairedStat =
          tool === managedStat &&
          current.nlink === 2n &&
          sameLinuxFileVersion(current, await lstat('/usr/bin/readlink', { bigint: true }));
        if (
          current.uid !== 0n ||
          !current.isFile() ||
          (current.nlink !== 1n && !pairedStat) ||
          (current.mode & 0o7022n) !== 0n ||
          !(await systemOwnedParents(tool)) ||
          (await realpath(tool)) !== tool
        )
          throw refuse(new Error(`Could not verify the ownership and file identity of ${tool}.`));
        // Apple uses the same Mach-O file for these two command names on some builds.
        // Only the verified inode pair may carry the signature's readlink identifier.
        const identifier = pairedStat
          ? '(identifier "com.apple.stat" or identifier "com.apple.readlink")'
          : `identifier "com.apple.${basename(tool)}"`;
        const result = await run(
          { native, deadline: performance.now() + 2500, signal },
          '/usr/bin/codesign',
          ['--verify', '--strict', '--test-requirement', `=anchor apple and ${identifier}`, tool],
        );
        if (result.code !== 0)
          throw refuse(new Error(`Could not verify the signature of ${tool}.`));
        managedTools.set(tool, current);
      }
      const recheck = () => {
        if (current !== undefined) {
          try {
            assertRuntimeProof(workspace.home, executable);
            if (!sameLinuxFileVersion(current.identity, lstatSync(executable, { bigint: true })))
              throw new Error('The Node runtime changed.');
          } catch (cause) {
            throw new CurrentProjectConfinementRefusal('runtime', { cause });
          }
        }
        for (const tool of tools) {
          const previous = managedTools.get(tool);
          const current = lstatSync(tool, { bigint: true });
          if (previous === undefined || !sameLinuxFileVersion(previous, current))
            throw refuse(new Error(`The verified system command changed at ${tool}.`));
        }
      };
      recheck();
      const paths = JSON.stringify([blocked, instructionSuffixes]);
      const checkGrant = () => {
        if (current !== undefined) {
          try {
            if (live?.grant().revision === current.revision) return;
          } catch (cause) {
            throw new CurrentProjectConfinementRefusal('grant', { cause });
          }
          throw new CurrentProjectConfinementRefusal('grant');
        }
      };
      checkGrant();
      if (managedView !== undefined) {
        const reusable =
          !inProcess &&
          managedView.paths === paths &&
          (await managedView.view.verify(deadline).then(
            () => true,
            () => false,
          ));
        if (!reusable) await discardManagedView();
      }
      if (managedView === undefined) {
        const liveProject =
          current === undefined
            ? undefined
            : await (async () => {
                const root = workspace.root;
                const git = currentProjectGit(root);
                const foldPath = (path: string) =>
                  path
                    .split('/')
                    .map((component) => foldPathComponent(component))
                    .join('/');
                const protectedNames = blocked.map(foldPath);
                const inventory = async (cancel?: AbortSignalLike) =>
                  (await git.confinementInventory(cancel)).filter((name) => {
                    const full = join(root, name);
                    const folded = foldPath(name);
                    return (
                      !isProtectedPath(full) &&
                      !namesProjectCredentialPath(name) &&
                      !namesInstructionPath(full, root, instructionSuffixes) &&
                      !protectedNames.some(
                        (path) => folded === path || folded.startsWith(`${path}/`),
                      ) &&
                      !folded.split('/').some((part) => liveExcludedComponents.has(part))
                    );
                  });
                const paths = await inventory(controller.signal);
                return {
                  input: {
                    root,
                    identity:
                      live?.grant().identity ??
                      macosAttachmentIdentity(await lstat(root, { bigint: true })),
                    paths,
                  },
                  async verifyInventory(cancel?: AbortSignalLike) {
                    const latest = await inventory(cancel);
                    if (
                      latest.length !== paths.length ||
                      latest.some((name, index) => name !== paths[index])
                    )
                      throw refuse();
                  },
                  checkGrant,
                  enterWrite: (execute: () => Promise<void>) => {
                    if (live === undefined) throw refuse();
                    return live.enter(current.revision, execute);
                  },
                };
              })();
        const view = await prepareMacosManagedView({
          attachment,
          inspector: createMacosAttachmentInspector(native),
          checkout: workspace.root,
          ...(liveProject === undefined ? {} : { liveProject }),
          protected: [
            join(workspace.home, '.relavium'),
            operatorConfigPath,
            ...OPERATOR_CREDENTIAL_PATHS.map((path) => join(workspace.home, path)),
          ],
          excludedOutputs: blocked,
          excludedOutputComponents: managedProtectedOutputs,
          instructionSuffixes,
          publishWith: fs,
          signal: controller.signal,
          deadline,
        });
        managedView = { view, paths };
      }
      const { view } = managedView;
      const relativeCwd = relative(workspace.root, command.cwd);
      const cwd = join(view.path, relativeCwd);
      if (inProcess) {
        // Node can exit without a launch receipt when a literal test operand is missing.
        for (const testPath of command.args.slice(2)) {
          controller.signal.throwIfAborted();
          const target = resolve(cwd, testPath);
          if (!isWithinFsRoot(view.path, target)) throw refuse();
          const info = await stat(target);
          if (!info.isFile() && !info.isDirectory()) throw refuse();
        }
      }
      const receipt = await view
        .prepareLaunch(relativeCwd, executable, isNode, deadline)
        .catch((cause: unknown) => {
          if (current !== undefined)
            throw new CurrentProjectConfinementRefusal('runtime', { cause });
          throw cause;
        });
      const { profile, parameters } = managedProfileFor(
        executable,
        view.path,
        view.scratch,
        blocked,
        instructionSuffixes,
        isNode,
        inProcess,
      );
      const preload =
        bootstrap !== undefined
          ? {
              nodeVersion: current?.version ?? process.versions.node,
              loader: join(bootstrap, 'loader.cjs'),
              loaderDigest: FS_NATIVE_LOADER_SHA256,
              profile,
              parameters: parameters.flat(),
              scratchPath: view.scratch,
              ...receipt,
            }
          : undefined;
      let reuse = false;
      let launchHeld = true;
      const releaseLaunch = () => {
        if (!launchHeld) return;
        view.releaseLaunch();
        launchHeld = false;
      };
      return {
        mechanism: 'seatbelt',
        managedMacosReceipt: true,
        ...(current === undefined || live === undefined
          ? {}
          : {
              currentProjectSnapshot: true as const,
              enterCurrentProject: <T>(enter: () => T) => live.enter(current.revision, enter),
            }),
        ...(inProcess
          ? { managedSingleProcess: true as const }
          : { seatbeltReceiptBeforeExec: true as const }),
        ...(isNode
          ? {
              async verifyManagedWorkload(pid: number, limit: number) {
                const stamp = await view.verifyWorkload(pid, limit);
                if (stamp === undefined) return false;
                if (inProcess) await view.recordWorkload(stamp);
                return performance.now() < limit;
              },
            }
          : {}),
        executable: inProcess ? executable : backend.executable,
        cwd,
        env: isolatedEnvironment(
          {
            PATH: '/usr/bin:/bin',
            HOME: view.scratch,
            LANG: 'C',
            ...(isNode ? { OPENSSL_CONF: '/dev/null' } : {}),
          },
          view.scratch,
        ),
        args:
          preload === undefined
            ? [
                ...parameters.flatMap(([key, value]) => ['-D', `${key}=${value}`]),
                '-p',
                profile,
                managedShell,
                '--noprofile',
                '--norc',
                '-c',
                MANAGED_SEATBELT_STARTED,
                'relavium',
                receipt.cwd,
                view.scratch,
                receipt.scratch,
                receipt.executable,
                executable,
                ...(isNode ? ['--input-type=module', '--eval', managedNodePrelude, '--'] : []),
                ...command.args,
              ]
            : [
                '--import',
                `data:text/javascript;base64,${Buffer.from(`const startup = ${JSON.stringify(preload)};\n${managedSingleProcessPrelude}`).toString('base64')}`,
                ...command.args,
              ],
        async verifyInputsBeforeSpawn(cancel, boundary = deadline) {
          await view.verify(boundary);
          if (cancel?.aborted === true || !(await view.recheckLaunch(boundary))) throw refuse();
          if (current !== undefined) {
            try {
              await checkRuntimeReceipt(workspace.home, executable);
            } catch (cause) {
              throw new CurrentProjectConfinementRefusal('runtime', { cause });
            }
          }
        },
        recheck() {
          recheck();
          checkGrant();
        },
        finishExecution: releaseLaunch,
        ...(attachment.holdUnconfirmedCommand === undefined
          ? {}
          : { holdUnconfirmedWork: attachment.holdUnconfirmedCommand }),
        publish: async (current, output, deadline, recordWrite) => {
          recheck();
          if (command.executable === '/usr/bin/true') {
            await view.verify(deadline);
            reuse = true;
          } else {
            const changed = await view.publish(
              output === 'publish',
              deadline,
              current,
              recordWrite,
            );
            reuse = !inProcess && !changed;
          }
        },
        cleanup: async () => {
          try {
            releaseLaunch();
            if (reuse)
              reuse = await view.clearScratch().then(
                () => true,
                () => false,
              );
            if (!reuse) await discardManagedView();
          } catch (cause) {
            throw new Error('Managed macOS workspace cleanup is unconfirmed.', { cause });
          } finally {
            managedBusy = false;
            releaseRuntime?.();
          }
        },
      };
    } catch (cause) {
      try {
        await discardManagedView();
      } finally {
        managedBusy = false;
        releaseRuntime?.();
      }
      if (signal?.aborted || cause instanceof ConfinementToolchainUnavailableError) throw cause;
      throw refuse(cause);
    } finally {
      signal?.removeEventListener('abort', stop);
    }
  }

  function linuxRuntime(work: ProbeWork, executable: string): Promise<readonly LinuxRuntimeFile[]> {
    const cached = linuxRuntimes.get(executable);
    if (cached !== undefined) return cached;
    const pending = linuxProbeRuntime(work, executable);
    linuxRuntimes.set(executable, pending);
    void pending.catch(() => {
      if (linuxRuntimes.get(executable) === pending) linuxRuntimes.delete(executable);
    });
    return pending;
  }

  function sharedLinuxShell(work: ProbeWork): Promise<readonly LinuxRuntimeFile[]> {
    if (linuxShell !== undefined) return linuxShell;
    const pending = linuxDashRuntime(work);
    linuxShell = pending;
    const discard = () => {
      if (linuxShell === pending) linuxShell = undefined;
    };
    void pending.then((files) => {
      if (files.length === 0) discard();
    }, discard);
    return pending;
  }

  async function pinPackageTree(
    profile: LinuxPackageProfile,
    anchor: string,
    signal?: AbortSignalLike,
  ) {
    throwIfAborted(signal, 'Confinement check cancelled.');
    const prior = linuxPackages.get(profile);
    if (closed || prior?.stale === true) throw new LinuxPackageRuntimeChangedError();
    const generation = prior ?? {
      preparation: prepareLinuxPackageRuntime(anchor, profile),
      leases: 0,
      stale: false,
    };
    if (prior === undefined) linuxPackages.set(profile, generation);
    const discard = () => {
      if (linuxPackages.get(profile) === generation) linuxPackages.delete(profile);
    };
    if (prior === undefined) void generation.preparation.catch(discard);
    generation.leases++;
    const release = async (): Promise<void> => {
      generation.leases--;
      if (generation.stale && generation.leases === 0) {
        await (await generation.preparation).close();
        discard();
      }
    };
    try {
      const runtime = await awaitConfinementCheck(() => generation.preparation, signal);
      const tree = await runtime.pin(signal);
      return {
        ...tree,
        close: async () => {
          try {
            await tree.handle.close();
          } finally {
            await release();
          }
        },
      };
    } catch (cause) {
      if (cause instanceof LinuxPackageRuntimeChangedError) generation.stale = true;
      await release();
      throw cause;
    }
  }

  async function pinCommandRuntime(
    command: Launch,
    executable: string,
    anchor: string,
    dependencies: readonly LinuxMountReceipt[],
    signal?: AbortSignalLike,
  ) {
    const runtimeWork = { native, deadline: performance.now() + 3_000 };
    const node = await realpath(process.execPath);
    const profile = LINUX_PACKAGE_PROFILES.find(({ entry }) => executable === entry);
    const verifyRuntime = profile !== undefined || dependencies.length !== 0;
    const primaryExecutable = profile === undefined ? executable : node;
    let primary: Promise<readonly LinuxRuntimeFile[]> | undefined;
    let shell: Promise<readonly LinuxRuntimeFile[]> | undefined;
    let envRuntime: Promise<readonly LinuxRuntimeFile[]> | undefined;
    let verifierRuntime: Promise<readonly LinuxRuntimeFile[]> | undefined;
    const helperRuntimes = new Map<string, Promise<readonly LinuxRuntimeFile[]>>();
    const helperAliases: string[] = [];
    let verifyingFiles = false;
    try {
      if (
        profile !== undefined &&
        (await awaitConfinementCheck(
          () => linuxSelectedOnPath(command.env['PATH'], 'node', signal),
          signal,
        )) !== node
      )
        throw new Error('The installed package launcher is outside the verified runtime profile.');
      const primaryFiles = await awaitConfinementCheck(() => {
        if (closed) throw new Error('Confinement is unavailable.');
        primary = linuxRuntime(runtimeWork, primaryExecutable);
        return primary;
      }, signal);
      const files = [...primaryFiles];
      if (closed) throw new Error('Confinement is unavailable.');
      let additionalFiles: readonly LinuxRuntimeFile[] = [];
      if (verifyRuntime || primaryExecutable === node) {
        const selected =
          verifyRuntime && profile === undefined
            ? undefined
            : await awaitConfinementCheck(
                () => linuxSelectedOnPath(command.env['PATH'], 'sh', signal),
                signal,
              );
        if (
          (verifyRuntime && profile === undefined) ||
          (selected !== undefined && LINUX_DASH_ALIASES.includes(selected))
        ) {
          additionalFiles = await awaitConfinementCheck(() => {
            if (closed) throw new Error('Confinement is unavailable.');
            shell = sharedLinuxShell(runtimeWork);
            return shell;
          }, signal);
        }
      }
      if (verifyRuntime && additionalFiles.length === 0)
        throw new Error('The Linux launch verification shell could not be verified.');
      if (profile !== undefined) {
        const environment = await awaitConfinementCheck(() => {
          if (closed) throw new Error('Confinement is unavailable.');
          envRuntime = linuxRuntime(runtimeWork, LINUX_NPM_ENV);
          return envRuntime;
        }, signal);
        additionalFiles = [...additionalFiles, ...environment];
      }
      if (profile?.name === 'pnpm') {
        for (const helper of LINUX_PNPM_HELPERS) {
          const name = basename(helper);
          const selectedHelper = await awaitConfinementCheck(
            () => linuxSelectedOnPath(command.env['PATH'], name, signal),
            signal,
          );
          const alias = `/bin/${name}`;
          if (
            selectedHelper !== helper &&
            (selectedHelper !== alias || (await realpath(alias)) !== helper)
          )
            throw new Error('A pnpm helper executable could not be verified.');
          const files = await awaitConfinementCheck(() => {
            if (closed) throw new Error('Confinement is unavailable.');
            const pending = linuxRuntime(runtimeWork, helper);
            helperRuntimes.set(helper, pending);
            return pending;
          }, signal);
          additionalFiles = [...additionalFiles, ...files];
          if (selectedHelper === alias) {
            const source = files.find(({ path }) => path === helper);
            if (source === undefined) throw new Error('The pnpm helper identity is missing.');
            helperAliases.push(alias);
            additionalFiles = [...additionalFiles, { ...source, path: alias }];
          }
        }
      }
      if (verifyRuntime && primaryExecutable !== node) {
        const verifier = await awaitConfinementCheck(() => {
          if (closed) throw new Error('Confinement is unavailable.');
          verifierRuntime = linuxRuntime(runtimeWork, node);
          return verifierRuntime;
        }, signal);
        additionalFiles = [...additionalFiles, ...verifier];
      }
      verifyingFiles = true;
      for (const file of additionalFiles) {
        const prior = files.find(({ path }) => path === file.path);
        if (prior === undefined) files.push(file);
        else if (!sameLinuxFileVersion(prior.version, file.version))
          throw new Error('A shared Linux runtime dependency changed during verification.');
      }
      if (profile === undefined && !files.some(({ path }) => path === command.executable)) {
        const selected = files.find(({ path }) => path === executable);
        if (selected === undefined) throw new Error('The Linux runtime identity is unavailable.');
        files.push({ ...selected, path: command.executable });
      }
      throwIfAborted(signal, 'Confinement check cancelled.');
      const pinned = await pinLinuxRuntime(files);
      verifyingFiles = false;
      if (!verifyRuntime)
        return {
          node,
          observerCanReuse: command.executable === node && additionalFiles.length === 0,
          pinned,
          program: command,
          verifyRuntime,
          runtimeAlias: undefined,
        };
      let tree: Awaited<ReturnType<typeof pinPackageTree>> | undefined;
      try {
        const interpreters = new Set([node, ...LINUX_DASH_ALIASES, ...helperAliases]);
        if (profile !== undefined) interpreters.add(LINUX_NPM_ENV);
        if (profile?.name === 'pnpm') for (const path of LINUX_PNPM_HELPERS) interpreters.add(path);
        const receipts = pinned.receipts.filter(({ path }) => interpreters.has(path));
        if (receipts.length !== interpreters.size)
          throw new Error('The Linux launch interpreter could not be verified.');
        tree = profile === undefined ? undefined : await pinPackageTree(profile, anchor, signal);
        return {
          node,
          observerCanReuse: false,
          pinned: {
            ...pinned,
            fds: [...pinned.fds, ...(tree === undefined ? [] : [tree.handle.fd])],
            // The attempted startup proof owns fd 4 until the launcher starts.
            mounts: [
              ...pinned.mounts.map(({ path, fd }) => ({ path, fd: fd + 1 })),
              ...(profile === undefined
                ? []
                : [{ path: profile.directory, fd: pinned.fds.length + 5 }]),
            ],
            close: async () => {
              try {
                await tree?.close();
              } finally {
                await pinned.close();
              }
            },
          },
          program: {
            ...command,
            ...linuxVerifiedLaunch(
              node,
              receipts,
              command,
              dependencies,
              tree === undefined || profile === undefined
                ? undefined
                : { receipt: tree.receipt, target: profile.entry },
            ),
          },
          ...(profile === undefined
            ? {}
            : { runtimeAlias: { path: profile.launcher, target: profile.entry } }),
          verifyRuntime,
        };
      } catch (cause) {
        try {
          await tree?.close();
        } finally {
          await pinned.close();
        }
        throw cause;
      }
    } catch (cause) {
      if (signal?.aborted === true) throw cause;
      if (verifyingFiles) {
        if (linuxRuntimes.get(primaryExecutable) === primary)
          linuxRuntimes.delete(primaryExecutable);
        if (linuxRuntimes.get(LINUX_NPM_ENV) === envRuntime) linuxRuntimes.delete(LINUX_NPM_ENV);
        if (linuxRuntimes.get(node) === verifierRuntime) linuxRuntimes.delete(node);
        for (const [path, pending] of helperRuntimes) {
          if (linuxRuntimes.get(path) === pending) linuxRuntimes.delete(path);
        }
        if (linuxShell === shell) linuxShell = undefined;
      }
      throw new LinuxToolchainUnavailableError('The Linux toolchain could not be verified.', {
        cause,
      });
    }
  }

  async function pinObserverRuntime(node: string, signal?: AbortSignalLike) {
    let receipt: Promise<readonly LinuxRuntimeFile[]> | undefined;
    try {
      const files = await awaitConfinementCheck(() => {
        if (closed) throw new Error('Confinement is unavailable.');
        receipt = linuxRuntime({ native, deadline: performance.now() + 3_000 }, node);
        return receipt;
      }, signal);
      throwIfAborted(signal, 'Confinement check cancelled.');
      return await pinLinuxRuntime(files);
    } catch (cause) {
      if (signal?.aborted === true) throw cause;
      if (linuxRuntimes.get(node) === receipt) linuxRuntimes.delete(node);
      throw new LinuxToolchainUnavailableError(
        'The Linux observation runtime could not be verified.',
        { cause },
      );
    }
  }

  function projectSettingsStamp(status: ReturnType<NonNullable<typeof live>['status']>): string {
    return status.kind === 'unavailable'
      ? status.kind
      : JSON.stringify([
          status.kind,
          status.identity,
          status.revision,
          status.runtime,
          status.replaced,
        ]);
  }

  function currentSetup() {
    if (
      closed ||
      projectStop() !== undefined ||
      setup === undefined ||
      state === undefined ||
      state.kind === 'off' ||
      (state.kind === 'unavailable' &&
        ['start-failed', 'workspace-protection', 'probe-failed'].includes(state.reason)) ||
      failedBackends.has('seatbelt') ||
      options.hasExtraFilesystemRoots?.()
    )
      return undefined;
    const status = live?.status();
    if (
      status === undefined ||
      status.kind === 'unavailable' ||
      status.replaced === true ||
      status.identity !== setup.identity
    )
      return undefined;
    return setup;
  }

  function queueSetupCheck<T>(inspect: () => Promise<T>) {
    const check = Promise.resolve(setupTail).then(inspect);
    setupTail = check;
    const retire = () => {
      if (setupTail === check) setupTail = undefined;
    };
    void check.then(retire, retire);
    return check;
  }

  let downloadCheck: object | undefined;
  const nodeSetup: NodeRuntimeProbe = {
    async prepareDownload(signal) {
      const generation = {};
      downloadCheck = generation;
      const context = currentSetup();
      if (!context || !gitRead) return undefined;
      const cancel = AbortSignal.any([signal, stopSetup.signal, AbortSignal.timeout(3000)]);
      // Only after an explicit scan with no local match. Check the same
      // read-only Git launcher used for inventory, without reading project data.
      const inspect = async () => {
        cancel.throwIfAborted();
        const path = process.env['PATH'] ?? process.env['Path'];
        const ready = await currentProjectGit(context.workspace.root).availability?.(cancel);
        if (ready === 'missing') return 'git-missing' as const;
        if (ready === 'unsupported') return 'git-unsupported' as const;
        const guard = () =>
          downloadCheck === generation &&
          currentSetup() === context &&
          (process.env['PATH'] ?? process.env['Path']) === path &&
          gitRead.peek()?.kind === 'active';
        return !cancel.aborted && ready === 'ready' && guard() ? guard : undefined;
      };
      const check = queueSetupCheck(() => inspect().catch(() => undefined));
      const result = await awaitConfinementCheck(() => check, cancel).catch(() => undefined);
      const git = gitRead.peek();
      if (git?.kind === 'unavailable') {
        if (git.reason === 'start-failed') return 'git-stopped';
        if (git.reason === 'nested-sandbox') return 'git-nested';
      }
      return result;
    },
    profile() {
      const context = currentSetup();
      return context === undefined
        ? undefined
        : { versions: [...context.versions], home: context.workspace.home };
    },
    async check(path, signal) {
      const context = currentSetup();
      if (context === undefined) return { kind: 'unknown' };
      const cancel = AbortSignal.any([signal, stopSetup.signal, AbortSignal.timeout(3_000)]);
      const work = { native, signal: cancel, deadline: performance.now() + 3_000 };
      const inspectCandidate = async (): Promise<NodeCheck> => {
        const { found, workspace, versions } = context;
        cancel.throwIfAborted();
        const canonical = await localNodePath(workspace.home, workspace.root, path).catch(
          nodeCheckFailure,
        );
        if (typeof canonical !== 'string') return canonical;
        if (canonical !== path) return { kind: 'file' };
        cancel.throwIfAborted();
        const result = await probeManagedNode(work, found, workspace, path, versions, 'project');
        if (currentSetup() !== context || cancel.aborted) return { kind: 'unknown' };
        // An identity held by the probe is never authority to launch a command.
        return result.kind === 'verified' ? { kind: 'verified', version: result.version } : result;
      };
      // Race only the caller's wait. A second check on this provider joins
      // the previous scratch cleanup even after cancellation or a timeout.
      const check = queueSetupCheck(() => inspectCandidate().catch(nodeProbeFailure));
      return awaitConfinementCheck(() => check, cancel).catch(
        (): NodeCheck => ({ kind: 'unknown' }),
      );
    },
  };

  async function inspectCurrentProject(
    found: Backend,
    workspace: Workspace,
    work: ProbeWork,
  ): Promise<ConfinementState> {
    const { root } = workspace;
    if (live === undefined) return unavailable('managed-checkout-required');
    const git = await lstat(join(root, '.git')).catch(() => undefined);
    if (git?.isDirectory() !== true) return unavailable('current-project-git-directory-required');
    await preparePermissionState();
    const current = live.status();
    inspectedProjectSettings = projectSettingsStamp(current);
    if (current.kind === 'unavailable') return unavailable('current-project-unverified');
    const eligible =
      candidateMechanisms?.has('seatbelt') === true
        ? qualifiedMacProfiles(found.version).flatMap(({ nodeVersion }) =>
            nodeVersion ? [nodeVersion] : [],
          )
        : currentProjectNodeVersions(process.platform, process.arch, release(), found.version);
    if (eligible.length === 0) return unavailable('current-project-qualification-pending');
    if (failedBackends.has(found.mechanism)) return unavailable('start-failed');
    if (options.hasExtraFilesystemRoots?.()) return unavailable('workspace-extra-roots');
    const adapter = await loadNativeMetadataProtocol();
    if (
      !adapter.checkMacosNodeRuntime ||
      !adapter.applyMacosManagedWorkloadProfile ||
      !(await macosImageBackingObserver())
    )
      return unavailable('probe-failed');
    setup = { identity: current.identity, found, workspace, versions: eligible };
    const selected = await localNodePath(
      workspace.home,
      root,
      current.runtime ?? process.execPath,
    ).catch(nodeCheckFailure);
    if (typeof selected !== 'string')
      return {
        kind: 'unavailable',
        reason: 'current-project-runtime-required',
        nodeIssue: selected,
      };
    if (otherPrivateNodeTarget(workspace.home, selected))
      return {
        kind: 'unavailable',
        reason: 'current-project-runtime-required',
        nodeIssue: { kind: 'architecture' },
      };
    if (current.runtime === undefined && isPrivateRuntime(workspace.home, selected))
      return {
        kind: 'unavailable',
        reason: 'current-project-runtime-required',
        nodeIssue: { kind: 'selection' },
      };
    if (current.runtime !== undefined && selected !== current.runtime)
      return {
        kind: 'unavailable',
        reason: 'current-project-runtime-required',
        nodeIssue: { kind: 'file' },
      };
    const versions: (readonly ['22' | '24', string])[] = [];
    for (const nodeVersion of eligible) {
      const major = nodeVersion.split('.')[0];
      if (
        (major === '22' || major === '24') &&
        (current.runtime !== undefined || nodeVersion === process.versions.node)
      ) {
        versions.push([major, nodeVersion]);
      }
    }
    const major = versions[0]?.[0];
    if (major === undefined && current.runtime === undefined)
      return {
        kind: 'unavailable',
        reason: 'current-project-runtime-required',
        nodeIssue: { kind: 'version', version: process.versions.node },
      };
    if (
      major === undefined ||
      basename(selected) !== 'node' ||
      isProtectedPath(selected) ||
      isWithinFsRoot(root, selected)
    )
      return unavailable('current-project-runtime-required');
    const knownMajor = current.runtime === undefined ? { nodeTestMajor: major } : {};
    if (current.kind !== 'granted' || current.revision === undefined)
      return { kind: 'unavailable', reason: 'current-project-grant-required', ...knownMajor };
    if (options.nodeTestOptIn !== true && candidateMechanisms === undefined)
      return { kind: 'unavailable', reason: 'node-test-opt-in', ...knownMajor };
    const checked = await probeManagedNode(
      work,
      found,
      workspace,
      selected,
      versions.map(([, version]) => version),
      'project',
    ).catch(nodeProbeFailure);
    if (checked.kind !== 'verified')
      return { kind: 'unavailable', reason: 'node-launch-unverified', nodeIssue: checked };
    try {
      const remaining = Math.ceil(work.deadline - performance.now());
      if (
        remaining < 1 ||
        (await currentProjectGit(root).availability?.(AbortSignal.timeout(remaining))) !== 'ready'
      )
        return unavailable('current-project-git-unverified');
    } catch {
      return unavailable('current-project-git-unverified');
    }
    const admitted = versions.filter(([, version]) => version === checked.version);
    if (admitted.length !== 1) return unavailable('node-launch-unverified');
    currentProfile = {
      executable: selected,
      versions: new Map(admitted),
      revision: current.revision,
      identity: checked.identity,
    };
    backend = found;
    return {
      kind: 'active',
      mechanism: 'seatbelt',
      version: found.version,
      nodeTestsOnly: true,
      ...knownMajor,
      currentProjectNodeMajors: [...currentProfile.versions.keys()],
      currentProject: true,
    };
  }

  async function inspect(deadline: number): Promise<ConfinementState> {
    const work = { deadline, native };
    const [root, home] = await Promise.all([realpath(options.workspace), realpath(configuredHome)]);
    if (root === parse(root).root || isWithinFsRoot(root, home))
      return unavailable('workspace-too-broad');
    if (
      (process.platform === 'darwin' &&
        (seatbeltWorkspaceOverlapsCredentials(home, root) ||
          !seatbeltProtectsOperatorConfig(home, configuredHome, operatorConfigPath))) ||
      (process.platform === 'linux' && operatorCredentialPath(home, root))
    )
      return unavailable('workspace-protection');
    if (process.platform === 'linux' && options.hasExtraFilesystemRoots?.())
      return unavailable('workspace-extra-roots');
    workspace = { root, home };
    const found = await platformBackend(workspace, work);
    if (typeof found === 'string') return unavailable(found);
    if (found.mechanism === 'seatbelt' && live !== undefined)
      return inspectCurrentProject(found, workspace, work);
    if (
      found.mechanism === 'seatbelt' &&
      candidateMechanisms === undefined &&
      options.managedMacos === undefined
    )
      return unavailable('managed-checkout-required');
    const matches = qualifications.filter(
      ({ mechanism, arch, kernel, version }) =>
        mechanism === found.mechanism &&
        arch === process.arch &&
        kernel === release() &&
        version === found.version,
    );
    const generalQualified = matches.some(({ nodeVersion }) => nodeVersion === undefined);
    let nodeTestQualified =
      managedNodeTestMajor !== undefined &&
      matches.some(({ nodeVersion }) => nodeVersion === process.versions.node);
    if (candidateMechanisms === undefined && !generalQualified && !nodeTestQualified)
      return unavailable('qualification-pending');
    if (failedBackends.has(found.mechanism)) return unavailable('start-failed');
    candidate = found;
    const issue = await probeBackend(found, work, workspace);
    if (issue !== undefined) return unavailable(issue);
    if (found.mechanism === 'seatbelt' && options.managedMacos !== undefined) {
      let phase: ManagedProbePhase = 'prepare';
      try {
        const launch = await prepareManagedLaunch(
          found,
          workspace,
          options.managedMacos,
          {
            executable: '/usr/bin/true',
            args: [],
            cwd: root,
            env: {},
          },
          PROTECTED_ROOTS,
          INSTRUCTION_SUFFIXES,
          AbortSignal.timeout(Math.max(1, Math.ceil(deadline - performance.now()))),
          deadline,
        );
        let retired = true;
        try {
          phase = 'inputs';
          await launch.verifyInputsBeforeSpawn?.(undefined, deadline);
          phase = 'launch';
          const checked = await run(work, launch.executable, launch.args, launch);
          retired = checked.retired;
          if (!retired) {
            launch.holdUnconfirmedWork?.();
            return unavailable('start-failed');
          }
          if (!checked.verified || checked.code !== 0) return unavailable('start-failed');
          launch.finishExecution?.();
          phase = 'publish';
          await launch.publish?.(undefined, 'require-empty', deadline);
        } finally {
          if (retired) {
            const previousPhase = phase;
            phase = 'cleanup';
            await launch.cleanup?.();
            phase = previousPhase;
          }
        }
      } catch (cause) {
        if (candidateMechanisms !== undefined)
          options.observeManagedCandidateRefusal?.(phase, cause);
        return unavailable('workspace-protection');
      }
    }
    if (found.mechanism === 'bubblewrap') {
      const prepareWrite = options.linuxFs?.()?.prepareWrite;
      if (prepareWrite === undefined) return unavailable('linux-publication-pending');
      try {
        await loadNativeMetadataWriteAdapter();
        inspectLinuxOutput = await loadLinuxOverlayInspection();
        if (inspectLinuxOutput === undefined) return unavailable('linux-publication-pending');
      } catch {
        return unavailable('linux-publication-pending');
      }
      try {
        await access(root, constants.W_OK | constants.X_OK);
        const check = await prepareWrite({
          kind: 'write',
          path: `relavium-confinement-fixture-${randomUUID()}.txt`,
          content: '',
        });
        try {
          if (check.before !== null) return unavailable('workspace-write-unverified');
        } finally {
          await check.release();
        }
      } catch {
        return unavailable('workspace-write-unverified');
      }
    }
    if (nodeTestQualified) {
      const view = managedView?.view;
      if (view === undefined) return unavailable('workspace-protection');
      try {
        if (
          typeof (await loadNativeMetadataProtocol()).applyMacosManagedWorkloadProfile !==
          'function'
        )
          throw new Error('The native in-process profile is unavailable.');
        const executable = await realpath(process.execPath);
        await view.prepareLaunch('', executable, true, deadline);
      } catch {
        nodeTestQualified = false;
        if (!generalQualified) return unavailable('node-launch-unverified');
      }
      if (nodeTestQualified) {
        try {
          view.releaseLaunch();
        } catch {
          return unavailable('workspace-protection');
        }
      }
    }
    if (
      nodeTestQualified &&
      options.nodeTestOptIn === true &&
      (
        await probeManagedNode(work, found, workspace, await realpath(process.execPath), [
          process.versions.node,
        ])
      ).kind !== 'verified'
    )
      return unavailable('node-launch-unverified');
    if (failedBackends.has(found.mechanism)) return unavailable('start-failed');
    const nodeTestExecution =
      candidateMechanisms !== undefined || (nodeTestQualified && options.nodeTestOptIn === true)
        ? managedNodeTestMajor
        : undefined;
    const nodeTestsOnly = candidateMechanisms === undefined && !generalQualified;
    if (nodeTestsOnly && nodeTestExecution === undefined)
      return {
        kind: 'unavailable',
        reason: 'node-test-opt-in',
        nodeTestMajor: managedNodeTestMajor,
      };
    backend = found;
    return {
      kind: 'active',
      mechanism: found.mechanism,
      version: found.version,
      ...(nodeTestsOnly ? { nodeTestsOnly: true } : {}),
      ...(nodeTestQualified ? { nodeTestMajor: managedNodeTestMajor } : {}),
      ...(nodeTestExecution === undefined ? {} : { nodeTestExecution }),
    };
  }

  function peek(): ConfinementState | undefined {
    const stop = projectStop();
    const initial = stop === undefined ? state : unavailable(stop);
    if (initial === undefined) return undefined;
    let result = initial;
    if (result.kind === 'active' && failedBackends.has(result.mechanism))
      result = unavailable('start-failed');
    if (result.kind === 'active' && result.currentProject === true) {
      const current = live?.status();
      if (current?.kind !== 'granted' || current.revision !== currentProfile?.revision)
        result = unavailable('current-project-grant-changed');
      else if (gitRead?.peek()?.kind !== 'active')
        result = unavailable('current-project-git-unverified');
    }
    if (
      result.kind === 'unavailable' &&
      live &&
      inspectedProjectSettings !== undefined &&
      !refreshBlocked() &&
      projectSettingsStamp(live.status()) !== inspectedProjectSettings
    )
      result = unavailable('current-project-grant-changed');
    return live?.requiresConfinement() === true
      ? { ...result, currentProjectRequired: true }
      : result;
  }

  function detectShared(): Promise<ConfinementState> {
    if (closed) return Promise.resolve(unavailable('start-failed'));
    if (live !== undefined && inspectedProjectSettings !== undefined && state !== undefined) {
      const latest = live.status();
      if (projectSettingsStamp(latest) !== inspectedProjectSettings && !refreshBlocked()) {
        // A timed-out inspection may still be retiring its processes and view.
        if (state.kind === 'unavailable' && state.reason === 'probe-failed') return refresh();
        // A new grant or runtime selection can come from another invocation.
        // The prepared launch still retains its original revision independently.
        state = undefined;
        detection = undefined;
        currentProfile = undefined;
        inspectedProjectSettings = undefined;
      }
    }
    const previous = peek();
    if (previous !== undefined) return Promise.resolve(previous);
    if (detection !== undefined) return detection;
    const platform = unavailablePlatform(candidateMechanisms, live !== undefined);
    if (platform !== undefined) {
      state = unavailable(platform);
      return Promise.resolve(peek() ?? state);
    }
    // A managed cold probe includes the opened APFS view and its native launch
    // lease. Ordinary platform detection keeps its existing budget.
    const budgetMs = options.managedMacos === undefined ? 3_000 : 8_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setup = undefined;
    inspection = inspect(performance.now() + budgetMs).catch(() => unavailable('probe-failed'));
    detection = Promise.race([
      inspection,
      new Promise<ConfinementState>((resolve) => {
        timer = setTimeout(() => resolve(unavailable('probe-failed')), budgetMs);
        timer.unref();
      }),
    ])
      .then((value) => {
        state ??= value;
        return peek() ?? state;
      })
      .finally(() => clearTimeout(timer));
    return detection;
  }

  const detect = (signal?: AbortSignalLike): Promise<ConfinementState> =>
    awaitConfinementCheck(detectShared, signal);

  function refreshBlocked(): boolean {
    return (
      closed ||
      projectStop() !== undefined ||
      state?.kind === 'off' ||
      (state?.kind === 'unavailable' &&
        (state.reason === 'start-failed' ||
          state.reason === 'workspace-protection' ||
          state.reason === 'linux-workspace-output')) ||
      (backend !== undefined && failedBackends.has(backend.mechanism))
    );
  }
  let refreshing: Promise<ConfinementState> | undefined;
  function refresh(): Promise<ConfinementState> {
    if (refreshBlocked()) return detect().then(present);
    if (refreshing !== undefined) return refreshing;
    refreshing = (async () => {
      // After a timeout the inspection still owns its resources. Never allow
      // it to race a new inspection or undo a stop recorded during the wait.
      const pending = inspection;
      const joined = Promise.all([pending, detection]);
      if (live === undefined) await joined;
      else {
        const settled = await awaitConfinementCheck(() => joined, AbortSignal.timeout(3_000)).catch(
          () => undefined,
        );
        if (settled === undefined)
          return live.requiresConfinement()
            ? { ...unavailable('probe-failed'), currentProjectRequired: true as const }
            : unavailable('probe-failed');
      }
      if (refreshBlocked() || pending !== inspection) return detect();
      if (candidate !== undefined) verifiedBackends.delete(backendKey(candidate));
      state = undefined;
      detection = undefined;
      currentProfile = undefined;
      inspectedProjectSettings = undefined;
      return detect();
    })()
      .then(present)
      .finally(() => {
        refreshing = undefined;
      });
    return refreshing;
  }

  function stopped(reason: StoppedReason): void {
    if (live && options.currentProjectObservation)
      projectStops.set(options.currentProjectObservation, reason);
    if (state?.kind === 'unavailable' && state.reason === reason) return;
    state = unavailable(reason);
    try {
      options.onStopped?.(reason);
    } catch {
      // The denial survives loss of the notification sink.
    }
  }

  let offlineReader: ReturnType<typeof createNodeFsCapability> | undefined;
  const offline =
    options.currentProject && options.home && options.commandIsolation
      ? offlineProfile({
          workspace: options.workspace,
          home: options.home,
          interactive: options.offlineFs !== undefined,
          preparePackages: options.commandIsolation !== 'standard',
          observation: options.currentProjectObservation,
          fs:
            options.offlineFs ??
            (() =>
              (offlineReader ??= createNodeFsCapability({
                workspaceDir: options.workspace,
                tier: 'sandboxed',
                operatorHomeDir: configuredHome,
                readOnly: true,
              }))),
          extraInstructions: () => [
            ...(options.extraInstructionPaths ?? []),
            ...(options.discoveredInstructionPaths?.() ?? []),
          ],
        })
      : undefined;
  const present = (value: ConfinementState): ConfinementState =>
    options.commandIsolation === undefined
      ? value
      : {
          ...value,
          commandIsolation: options.commandIsolation,
          nodeRequested: options.nodeTestOptIn === true,
          ...(offline && options.commandIsolation !== 'standard'
            ? { offlineTools: offline.state() }
            : {}),
        };
  return {
    ...(offline ? { offline } : {}),
    detect: (signal) => detect(signal).then(present),
    ...(gitRead === undefined ? {} : { gitRead }),
    ...(live === undefined
      ? {}
      : {
          currentProject: live,
          projectTestRuntime(major: '22' | '24') {
            const ready = peek();
            return ready?.kind === 'active' &&
              ready.currentProject &&
              currentProfile?.versions.has(major)
              ? currentProfile.executable
              : undefined;
          },
          nodeSetup,
          async requiresCurrentProjectConfinement() {
            await preparePermissionState();
            return live.requiresConfinement();
          },
        }),
    async commandAvailable(name, cwd) {
      const current = peek();
      if (current?.kind !== 'active') return false;
      if (current.mechanism === 'seatbelt') {
        if (current.currentProject === true) return name === 'node';
        if (options.managedMacos === undefined) return true;
        const executable = name.includes('/') ? resolve(cwd, name) : await findOnPath(name);
        if (executable === undefined) return false;
        if (managedSystemCommands.has(executable)) return true;
        try {
          const selected = await realpath(executable);
          return (
            basename(selected) === 'node' &&
            selected === (await realpath(process.execPath)) &&
            !isWithinFsRoot(options.managedMacos.mountPath, selected)
          );
        } catch {
          return false;
        }
      }
      try {
        const selected =
          name.includes('/') || name.includes('\\') ? resolve(cwd, name) : await findOnPath(name);
        return selected !== undefined && (await linuxCommandExecutable(selected)) !== undefined;
      } catch {
        return false;
      }
    },
    refresh,
    /* Cached reads never start a subprocess. */
    peek: () => {
      const value = peek();
      return value && present(value);
    },
    wrap: async (command, signal, deadline) => {
      const ready = peek();
      if (closed || ready?.kind !== 'active' || workspace === undefined || backend === undefined)
        throw new Error('Confinement is unavailable.');
      const nodeTests =
        basename(command.canonicalExecutable ?? command.executable) === 'node'
          ? inProcessNodeTestMajor(command.args)
          : undefined;
      if (
        (ready.nodeTestsOnly === true || nodeTests !== undefined) &&
        (nodeTests === undefined || !supportsNodeTestMajor(ready, nodeTests))
      )
        throw new ConfinementToolchainUnavailableError(
          'This profile supports explicit in-process Node tests.',
        );
      let launch: ConfinedLaunch;
      try {
        const root = workspace.root;
        const extraNames = options.extraInstructionPaths ?? [];
        const extras = extraNames.map((extra) => resolve(root, extra));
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
        const suffixes = [
          ...new Set([
            ...INSTRUCTION_SUFFIXES,
            ...extraNames.flatMap((name) => [name.normalize('NFC'), name.normalize('NFD')]),
          ]),
        ];
        if (backend.mechanism === 'seatbelt' && ready.currentProject === true) {
          const profile = currentProfile;
          const version = nodeTests === undefined ? undefined : profile?.versions.get(nodeTests);
          const current =
            profile === undefined || version === undefined ? undefined : { ...profile, version };
          if (
            current === undefined ||
            live === undefined ||
            live.grant().revision !== current.revision
          )
            throw new CurrentProjectConfinementRefusal('grant');
          if (managedBusy || currentVolumeOpening !== undefined)
            throw new CurrentProjectConfinementRefusal('busy');
          if (currentVolume === undefined) {
            const controller = new AbortController();
            const stop = () => controller.abort();
            signal?.addEventListener('abort', stop);
            if (signal?.aborted) stop();
            currentVolumeOpening = live.attach(native, controller.signal);
            try {
              currentVolume = await currentVolumeOpening.catch((cause: unknown) => {
                throw new CurrentProjectConfinementRefusal('storage', { cause });
              });
            } finally {
              currentVolumeOpening = undefined;
              signal?.removeEventListener('abort', stop);
            }
          }
          if (closed || peek()?.kind !== 'active')
            throw new CurrentProjectConfinementRefusal('grant');
          return await prepareManagedLaunch(
            backend,
            workspace,
            currentVolume.attachment,
            command,
            paths,
            suffixes,
            signal,
            deadline,
            current,
          );
        }
        if (backend.mechanism === 'seatbelt' && options.managedMacos !== undefined) {
          const prepared = await prepareManagedLaunch(
            backend,
            workspace,
            options.managedMacos,
            command,
            paths,
            suffixes,
            signal,
            deadline,
          );
          if (closed || peek()?.kind !== 'active') {
            await prepared.cleanup?.();
            throw new Error('Confinement is unavailable.');
          }
          return prepared;
        }
        scratch ??= createScratch(workspace);
        const ownedScratch = await scratch;
        const scratchPath = await verifyScratch(ownedScratch);
        if (backend.mechanism === 'seatbelt') {
          launch = await prepareSeatbeltLaunch(
            backend,
            workspace,
            ownedScratch,
            scratchPath,
            command,
            paths,
            suffixes,
            true,
            signal,
            deadline,
          );
        } else {
          const selectedBackend = backend;
          const inspect = inspectLinuxOutput;
          if (inspect === undefined) throw new Error('Linux output inspection is unavailable.');
          const fs = options.linuxFs?.();
          if (fs === undefined) throw new Error('Linux publication is unavailable.');
          const foldPath = (path: string): string =>
            path
              .replaceAll('\\', '/')
              .split('/')
              .map((component) => foldPathComponent(component))
              .join('/');
          const fixed = paths.map(foldPath);
          const suffixRules = suffixes.map(foldPath);
          const protects = (path: string): boolean => {
            const folded = foldPath(path);
            return (
              folded.split('/').some((name) => WORKSPACE_METADATA_ROOTS.includes(name)) ||
              fixed.some((name) => folded === name || folded.startsWith(`${name}/`)) ||
              suffixRules.some(
                (name) =>
                  folded === name || folded.endsWith(`/${name}`) || folded.includes(`/${name}/`),
              )
            );
          };
          const home = workspace.home;
          const executable = await awaitConfinementCheck(
            () => linuxCommandExecutable(command.executable),
            signal,
          ).catch((cause: unknown) => {
            if (signal?.aborted) throw cause;
            throw new LinuxToolchainUnavailableError('The Linux command could not be verified.', {
              cause,
            });
          });
          const profile = LINUX_PACKAGE_PROFILES.find(({ entry }) => entry === executable);
          if (executable === undefined || profile?.accepts(command.args) === false)
            throw new LinuxToolchainUnavailableError(
              'The Linux command is outside the verified runtime profile.',
            );
          linuxWorkspace ??= createLinuxWorkspace(root, ownedScratch.anchor, (path) =>
            operatorCredentialPath(home, path),
          );
          let runtime: Awaited<ReturnType<typeof pinCommandRuntime>> | undefined;
          let extraObserver: Awaited<ReturnType<typeof pinLinuxRuntime>> | undefined;
          const closeRuntimes = async (): Promise<void> => {
            try {
              await extraObserver?.close();
            } finally {
              await runtime?.pinned.close();
            }
          };
          const prepared = await linuxWorkspace
            .prepare({
              command,
              fs,
              signal,
              runtimeFiles: [],
              protects,
              protectionStamp: JSON.stringify([fixed, suffixRules]),
              inspect,
              observe: (layout, layers, expected, effects, signal) => {
                const observerRuntime = extraObserver ?? runtime?.pinned;
                if (runtime === undefined || observerRuntime === undefined)
                  return Promise.resolve(false);
                return observeLinuxWorkspace(
                  { native, deadline: performance.now() + 2_500, signal },
                  selectedBackend,
                  layout,
                  layers,
                  runtime.node,
                  observerRuntime,
                  expected,
                  effects,
                );
              },
              scratch: scratchPath,
              onUnsupportedOutput: () => stopped('linux-workspace-output'),
            })
            .catch((cause: unknown) => {
              if (signal?.aborted) throw cause;
              stopped('workspace-protection');
              throw new LinuxWorkspaceUnavailableError(
                'The Linux workspace could not be verified.',
                { cause },
              );
            });
          try {
            runtime = await pinCommandRuntime(
              command,
              executable,
              ownedScratch.anchor,
              prepared.dependencyReceipts,
              signal,
            );
            const { node, observerCanReuse, pinned, program, runtimeAlias, verifyRuntime } =
              runtime;
            if (!observerCanReuse) extraObserver = await pinObserverRuntime(node, signal);
            launch = {
              ...prepared,
              args: prepared.launchArgs(program, pinned.mounts, runtimeAlias),
              executable: backend.executable,
              mechanism: backend.mechanism,
              runtimeFds: [...pinned.fds, ...prepared.dependencyFds],
              ...(verifyRuntime ? { verifiesRuntimeBeforeExec: true } : {}),
              recheck: () => {
                assertWrapperIdentity(selectedBackend);
                prepared.recheck();
              },
              cwd: command.cwd,
              env: isolatedEnvironment(command.env, scratchPath),
              cleanup: async () => {
                try {
                  try {
                    await prepared.cleanup();
                  } finally {
                    await closeRuntimes();
                  }
                } catch {
                  // Session teardown still owns the scratch. Retain the command's primary outcome.
                  if (peek()?.kind === 'active') stopped('workspace-protection');
                }
              },
            };
          } catch (cause) {
            try {
              await prepared.cleanup();
            } finally {
              await closeRuntimes();
            }
            throw cause;
          }
        }
      } catch (cause) {
        if (signal?.aborted !== true && !(cause instanceof ConfinementToolchainUnavailableError))
          stopped('workspace-protection');
        throw cause;
      }
      if (closed || peek()?.kind !== 'active') {
        await launch.cleanup?.();
        throw new Error('Confinement is unavailable.');
      }
      return launch;
    },
    startFailed: () => {
      if (backend !== undefined) failedBackends.add(backend.mechanism);
      stopped('start-failed');
    },
    outcomeUnverified: () => stopped('start-failed'),
    close: async () => {
      closed = true;
      stopSetup.abort();
      offline?.close();
      await Promise.all([inspection, gitInspection, setupTail]);
      await Promise.allSettled([
        ...macChecks,
        ...linuxRuntimes.values(),
        linuxShell,
        ...[...linuxPackages.values()].map(({ preparation }) => preparation),
      ]);
      if (managedBusy) throw new Error('The managed command view is still in use.');
      await currentVolumeOpening?.catch(() => undefined);
      try {
        await discardManagedView();
      } finally {
        await currentVolume?.close();
      }
      const retained = await scratch?.catch(() => undefined);
      if (retained !== undefined) await removeScratch(retained.anchor, retained.anchorIdentity);
    },
  };
}
