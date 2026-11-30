import { lstat, opendir, realpath, stat } from 'node:fs/promises';
import { basename, delimiter, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import type { GitInspectRequest, GitInspectResult, GitReadCapability } from '@relavium/core';
import type { AbortSignalLike } from '@relavium/shared';

import { findOnPath } from '../find-on-path.js';
import { throwIfAborted } from './errors.js';
import {
  assertFsPolicyPath,
  fsPolicyFloorPaths,
  fsPolicyScopeRoots,
  isWithinFsRoot,
  type FsPathPolicy,
} from './fs-policy.js';
import { isSensitiveReadPath } from './fs.js';
import { containingCheckout } from './git-checkout.js';
import {
  createGitReadLauncher,
  ProcessCapabilityError,
  ProcessDeniedError,
  type NodeProcessCapabilityConfig,
} from './process.js';

const GIT_TIMEOUT_MS = 30_000;
const MAX_DIFF_PATHS = 200;
const MAX_NAME_RECORDS = 16_384;
const MAX_PATH_BYTES = 4096;
const MIN_SHARED_STATUS_PATHS = 32;
const GIT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';
const READ_FLAGS = [
  '--no-pager',
  '--literal-pathspecs',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.untrackedCache=false',
  '-c',
  'core.hooksPath=' + NULL_DEVICE,
  '-c',
  'core.quotePath=true',
  '-c',
  'color.ui=false',
  '-c',
  'diff.renames=false',
  '-c',
  'submodule.recurse=false',
];
const DIFF_FLAGS = [
  '--relative',
  '--no-renames',
  '--no-ext-diff',
  '--no-textconv',
  '--ignore-submodules=all',
];
const LOG_FORMAT = '%H%x09%aI%x09%an%x09%s';

type Launcher = ReturnType<typeof createGitReadLauncher>;
type GitCall = (args: string[]) => ReturnType<Launcher>;
type FileIdentity = Awaited<ReturnType<typeof identify>>;
type CheckPath = (path: string) => Promise<boolean>;

export interface GitReadConfig extends Pick<NodeProcessCapabilityConfig, 'nativeProcesses'> {
  readonly workspaceDir: string;
  readonly fsPolicy?: FsPathPolicy;
}

function noEntry(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

async function identify(path: string) {
  const info = await stat(path, { bigint: true });
  return {
    dev: info.dev,
    ino: info.ino,
    size: info.size,
    mtime: info.mtimeNs,
    ctime: info.ctimeNs,
    file: info.isFile(),
  };
}

function sameFile(before: FileIdentity, after: FileIdentity): boolean {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.file === after.file &&
    before.size === after.size &&
    before.mtime === after.mtime &&
    before.ctime === after.ctime
  );
}

function absolutePathEntries(): string[] {
  return (process.env['PATH'] ?? process.env['Path'] ?? '').split(delimiter).filter(isAbsolute);
}

async function selectGit(roots: readonly string[]): Promise<string | undefined> {
  for (const dir of absolutePathEntries()) {
    if (roots.some((root) => isWithinFsRoot(root, dir))) continue;
    const found = await findOnPath(process.platform === 'win32' ? 'git.exe' : 'git', {
      path: dir,
      platform: process.platform,
      pathExt: '.EXE',
    });
    if (found === undefined) continue;
    const physical = await realpath(found).catch(() => undefined);
    if (physical !== undefined && !roots.some((root) => isWithinFsRoot(root, physical)))
      return physical;
  }
  return undefined;
}

function gitVersionSupported(stdout: string): boolean {
  const match = /^git version (\d+)\.(\d+)\.\d+/u.exec(stdout);
  if (match === null) return false;
  const major = Number(match[1]);
  return major > 2 || (major === 2 && Number(match[2]) >= 32);
}

function profileFor(checkout: string): Readonly<Record<string, string>> {
  const ceiling = dirname(checkout);
  if (ceiling.includes(delimiter) || /\p{Cc}/u.test(ceiling))
    throw new ProcessDeniedError('Git checkout is unavailable');
  return {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: NULL_DEVICE,
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_CEILING_DIRECTORIES: ceiling,
    GIT_ATTR_NOSYSTEM: '1',
    LC_ALL: 'C',
  };
}

function outputPath(value: string): boolean {
  return (
    Buffer.byteLength(value) <= MAX_PATH_BYTES &&
    !/[\\:\p{Cc}\ufffd]/u.test(value) &&
    value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

function pathVisible(target: string, policy: FsPathPolicy | undefined): boolean {
  return policy === undefined
    ? !isSensitiveReadPath(target)
    : !fsPolicyFloorPaths(policy, target).some(isSensitiveReadPath);
}

/**
 * Check the lexical name and its physical destination using the filesystem capability's read floor.
 * The nearest existing directory owns a deleted or historic path that has no working-tree entry.
 */
async function pathAllowed(
  workspace: string,
  path: string,
  policy: FsPathPolicy | undefined,
): Promise<boolean> {
  if (!outputPath(path)) return false;
  const lexical = resolve(workspace, ...path.split('/'));
  try {
    if (!isWithinFsRoot(workspace, lexical) || !pathVisible(lexical, policy)) return false;
    let ancestor = lexical;
    for (;;) {
      const current = await lstat(ancestor).catch((error: unknown) => {
        if (noEntry(error)) return undefined;
        throw error;
      });
      if (current !== undefined) {
        const canonical = await realpath(ancestor);
        const destination = resolve(canonical, relative(ancestor, lexical));
        if (!isWithinFsRoot(workspace, destination) || !pathVisible(destination, policy))
          return false;
        const physical = current.isSymbolicLink() ? await stat(canonical) : current;
        if (!physical.isDirectory() && (!physical.isFile() || physical.nlink > 1)) return false;
        if (policy !== undefined) assertFsPolicyPath(policy, lexical, destination);
        return true;
      }
      if (ancestor === workspace) return false;
      ancestor = dirname(ancestor);
    }
  } catch {
    return false;
  }
}

/** Share exact directory entries within this result while retaining the read floor for every name. */
function statusPathCheck(
  workspace: string,
  policy: FsPathPolicy | undefined,
  paths: readonly string[],
  assertActive: () => void,
  checkPath: CheckPath,
): CheckPath {
  const counts = new Map<string, number>();
  for (const path of paths) {
    const directory = path.slice(0, path.lastIndexOf('/') + 1);
    counts.set(directory, (counts.get(directory) ?? 0) + 1);
  }
  type DirectoryView = { readonly path: string; readonly plain: ReadonlySet<string> };
  const directories = new Map<string, Promise<DirectoryView | undefined>>();
  let remainingEntries = MAX_NAME_RECORDS;
  const readDirectory = async (directory: string): Promise<DirectoryView | undefined> => {
    try {
      const physical = await realpath(directory);
      if (!isWithinFsRoot(workspace, physical)) return undefined;
      const dir = await opendir(physical, { bufferSize: 128 });
      const plain = new Set<string>();
      for await (const entry of dir) {
        if (entry.isFile() || entry.isDirectory()) plain.add(entry.name);
        if (--remainingEntries <= 0) return undefined;
      }
      return { path: physical, plain };
    } catch {
      return undefined;
    }
  };
  return async (path) => {
    assertActive();
    const directory = path.slice(0, path.lastIndexOf('/') + 1);
    if ((counts.get(directory) ?? 0) < MIN_SHARED_STATUS_PATHS) return checkPath(path);
    if (!outputPath(path)) return false;
    const lexical = resolve(workspace, ...path.split('/'));
    try {
      if (!isWithinFsRoot(workspace, lexical) || !pathVisible(lexical, policy)) return false;
      const parent = dirname(lexical);
      let reading = directories.get(parent);
      if (reading === undefined) {
        reading = readDirectory(parent);
        directories.set(parent, reading);
      }
      const view = await reading;
      const name = basename(lexical);
      if (view === undefined || !view.plain.has(name)) return checkPath(path);
      const canonical = resolve(view.path, name);
      const info = await lstat(canonical);
      if (!info.isDirectory() && (!info.isFile() || info.nlink > 1)) return false;
      if (canonical !== lexical && !pathVisible(canonical, policy)) return false;
      if (policy !== undefined) assertFsPolicyPath(policy, lexical, canonical);
      return true;
    } catch {
      return false;
    }
  };
}

function sanitizedFailure(result: GitInspectResult): GitInspectResult {
  return { ...result, stdout: '', stderr: 'Git could not inspect the requested workspace data.' };
}

function requireMetadata(value: boolean): asserts value {
  if (!value) throw new ProcessDeniedError('Git returned invalid or incomplete path metadata');
}

function nulRecords(stdout: string, complete: boolean): string[] {
  if (stdout === '' && complete) return [];
  requireMetadata(complete && stdout.endsWith('\0'));
  const records = stdout.slice(0, -1).split('\0');
  requireMetadata(records.length <= MAX_NAME_RECORDS && records.every((entry) => entry !== ''));
  return records;
}

async function filterNames(
  names: readonly string[],
  allowed: CheckPath,
  limit = MAX_NAME_RECORDS,
): Promise<string[]> {
  const selected: string[] = [];
  const unique = [...new Set(names)];
  requireMetadata(unique.length === names.length && unique.length <= MAX_NAME_RECORDS);
  for (let start = 0; start < unique.length; start += 16) {
    const batch = unique.slice(start, start + 16);
    const pass = await Promise.all(batch.map(allowed));
    selected.push(...batch.filter((_, index) => pass[index]));
    if (selected.length >= limit) return selected.slice(0, limit);
  }
  return selected;
}

function finish(
  result: GitInspectResult,
  startedAt: number,
  stdout: string,
  omittedPaths?: number,
): GitInspectResult {
  if (performance.now() - startedAt >= GIT_TIMEOUT_MS)
    throw new ProcessCapabilityError('Git inspection timed out');
  return {
    exitCode: result.exitCode,
    stdout:
      omittedPaths === undefined || omittedPaths === 0
        ? stdout
        : stdout +
          (stdout === '' || stdout.endsWith('\n') ? '' : '\n') +
          String(omittedPaths) +
          ' protected or out-of-scope paths omitted.\n',
    stderr: '',
    durationMs: Math.floor(performance.now() - startedAt),
    ...(omittedPaths === undefined ? {} : { omittedPaths }),
  };
}

function statusEntry(record: string): { readonly headline: string; readonly path: string } {
  const normal =
    /^(1 [ .MTADRCU]{2} [NS][.CMU]{3}(?: [0-7]{6}){3}(?: [0-9a-f]{40,64}){2}) ([\s\S]+)$/u.exec(
      record,
    );
  if (normal?.[1] !== undefined && normal[2] !== undefined)
    return { headline: normal[1], path: normal[2] };
  const conflict =
    /^(u [ .MTADRCU]{2} [NS][.CMU]{3}(?: [0-7]{6}){4}(?: [0-9a-f]{40,64}){3}) ([\s\S]+)$/u.exec(
      record,
    );
  if (conflict?.[1] !== undefined && conflict[2] !== undefined)
    return { headline: conflict[1], path: conflict[2] };
  requireMetadata(record.startsWith('? ') || record.startsWith('! '));
  return { headline: record.slice(0, 1), path: record.slice(2) };
}

async function inspectStatus(
  call: GitCall,
  request: Extract<GitInspectRequest, { op: 'status' }>,
  prefix: string,
  allowed: (paths: readonly string[]) => CheckPath,
  startedAt: number,
): Promise<GitInspectResult> {
  const { result, stdoutComplete } = await call([
    'status',
    '--porcelain=v2',
    '-z',
    '--branch',
    '--no-renames',
    '--ignore-submodules=all',
    '--untracked-files=all',
    '--',
    ...(request.paths ?? ['.']),
  ]);
  if (result.exitCode !== 0) return sanitizedFailure(result);
  const records = nulRecords(result.stdout, stdoutComplete);
  const header: string[] = [];
  const entries: { readonly headline: string; readonly path: string }[] = [];
  const outOfScope = new Set<string>();
  for (const record of records) {
    if (record.startsWith('# ')) {
      if (request.short !== true) header.push(record);
      continue;
    }
    const { headline, path } = statusEntry(record);
    if (!path.startsWith(prefix)) {
      outOfScope.add(path);
      continue;
    }
    entries.push({ headline, path: path.slice(prefix.length) });
  }
  const paths = [...new Set(entries.map(({ path }) => path))];
  const admitted = new Set(await filterNames(paths, allowed(paths)));
  const visible = entries
    .filter(({ path }) => admitted.has(path))
    .map(({ headline, path }) => {
      const text = JSON.stringify(path);
      if (request.short !== true) return headline + ' ' + text;
      const status =
        headline === '?'
          ? '??'
          : headline === '!'
            ? '!!'
            : headline.slice(2, 4).replaceAll('.', ' ');
      return status + ' ' + text;
    });
  const stdout = [...header, ...visible].join('\n');
  return finish(
    result,
    startedAt,
    stdout === '' ? '' : stdout + '\n',
    paths.length - admitted.size + outOfScope.size,
  );
}

async function resolveRevisions(call: GitCall, rev: string): Promise<string> {
  const parts = rev.split(/(\.{2,3})/u);
  const resolved: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (index === 1) {
      resolved.push(part);
      continue;
    }
    const { result, stdoutComplete } = await call([
      'rev-parse',
      '--verify',
      '--end-of-options',
      part + '^{commit}',
    ]);
    const id = result.stdout.trimEnd();
    if (result.exitCode !== 0 || !stdoutComplete || !GIT_ID.test(id))
      throw new ProcessDeniedError('Git revision is unavailable or does not name a commit');
    resolved.push(id);
  }
  return resolved.join('');
}

/** Parse the raw output from the same Git invocation that generated the patch/stat. */
function takeResultPaths(stdout: string): { readonly paths: string[]; readonly body: string } {
  const paths: string[] = [];
  let index = 0;
  while (stdout[index] === ':') {
    const metadataEnd = stdout.indexOf('\0', index + 1);
    const metadata = stdout.slice(index, metadataEnd);
    const pathEnd = stdout.indexOf('\0', metadataEnd + 1);
    requireMetadata(
      metadataEnd > index &&
        pathEnd > metadataEnd + 1 &&
        /^:[0-7]{6} [0-7]{6} [0-9a-f]{4,64} [0-9a-f]{4,64} [AMDTUXB]$/u.test(metadata),
    );
    paths.push(stdout.slice(metadataEnd + 1, pathEnd));
    requireMetadata(paths.length <= MAX_DIFF_PATHS);
    index = pathEnd + 1;
  }
  const start = stdout[index] === '\0' ? index + 1 : index;
  const body = stdout.slice(start);
  requireMetadata(paths.length !== 0 || body === '');
  return { paths, body };
}

async function inspectDiff(
  call: GitCall,
  request: Extract<GitInspectRequest, { op: 'diff' | 'show' }>,
  allowed: CheckPath,
  startedAt: number,
): Promise<GitInspectResult> {
  const endpoint =
    request.rev === undefined && request.op === 'diff'
      ? undefined
      : await resolveRevisions(call, request.rev ?? 'HEAD');
  let merge = false;
  if (request.op === 'show') {
    const { result, stdoutComplete } = await call([
      'rev-list',
      '--parents',
      '-n',
      '1',
      endpoint ?? 'HEAD',
      '--',
    ]);
    const parents = result.stdout.trimEnd().split(' ');
    requireMetadata(
      stdoutComplete &&
        result.exitCode === 0 &&
        parents[0] === endpoint &&
        parents.every((id) => GIT_ID.test(id)),
    );
    merge = parents.length > 2;
  }
  const query =
    request.op === 'show'
      ? ['show', '--format=', '--diff-merges=first-parent', ...DIFF_FLAGS]
      : ['diff', ...DIFF_FLAGS, ...(request.staged === true ? ['--cached'] : [])];
  const revision = endpoint === undefined ? [] : [endpoint];
  const scan = await call([
    ...query,
    '--name-only',
    '-z',
    ...revision,
    '--',
    ...(request.paths ?? ['.']),
  ]);
  if (scan.result.exitCode !== 0) return sanitizedFailure(scan.result);
  const all = nulRecords(scan.result.stdout, scan.stdoutComplete);
  const names = await filterNames(all, allowed, MAX_DIFF_PATHS);
  const omitted = all.length - names.length;
  const mergeNote = merge ? 'Merge commit compared with its first parent.\n' : '';
  if (names.length === 0) return finish(scan.result, startedAt, mergeNote, omitted);
  if (request.op === 'diff' && request.namesOnly === true)
    return finish(
      scan.result,
      startedAt,
      names.map((path) => JSON.stringify(path)).join('\n') + '\n',
      omitted,
    );
  // Merge shows use one first-parent stat. Combined patches can name multiple distinct parent paths.
  const useStat = request.stat === true || merge;
  const patch = await call([
    ...query,
    '--raw',
    '-z',
    useStat ? '--stat' : '--patch',
    ...revision,
    '--',
    ...names,
  ]);
  if (patch.result.exitCode !== 0) return sanitizedFailure(patch.result);
  const final = takeResultPaths(patch.result.stdout);
  const admitted = new Set(names);
  requireMetadata(final.paths.every((path) => admitted.has(path)));
  requireMetadata((await filterNames(final.paths, allowed)).length === final.paths.length);
  return finish(patch.result, startedAt, mergeNote + final.body, omitted);
}

export function createNodeGitReadCapability(config: GitReadConfig): GitReadCapability {
  const launch = createGitReadLauncher(config);
  let version:
    | { readonly executable: string; readonly identity: FileIdentity; readonly supported: boolean }
    | undefined;
  return {
    availability: async (signal) => {
      throwIfAborted(signal, 'Git inspection was cancelled');
      const workspace = await realpath(config.workspaceDir);
      const checkout = await containingCheckout(workspace);
      const roots =
        config.fsPolicy === undefined
          ? [checkout ?? workspace]
          : [
              checkout ?? workspace,
              ...fsPolicyScopeRoots(config.fsPolicy, config.workspaceDir, 'project'),
            ];
      const executable = await selectGit(roots);
      if (executable === undefined) return 'missing';
      const identity = await identify(executable);
      if (version?.executable === executable && sameFile(version.identity, identity))
        return version.supported ? 'ready' : 'unsupported';
      const check = await launch(
        executable,
        ['--version'],
        workspace,
        profileFor(checkout ?? workspace),
        2000,
        signal,
      );
      if (!sameFile(identity, await identify(executable)))
        throw new ProcessDeniedError('Git executable changed during inspection');
      const supported =
        check.result.exitCode === 0 &&
        check.stdoutComplete &&
        gitVersionSupported(check.result.stdout);
      version = { executable, identity, supported };
      return supported ? 'ready' : 'unsupported';
    },
    inspect: async (request: GitInspectRequest, signal?: AbortSignalLike) => {
      const start = performance.now();
      throwIfAborted(signal, 'Git inspection was cancelled');
      const workspace = await realpath(config.workspaceDir).catch(() => undefined);
      if (workspace === undefined) throw new ProcessDeniedError('Git workspace is unavailable');
      const checkout = await containingCheckout(workspace);
      if (checkout === undefined)
        return {
          exitCode: 128,
          stdout: '',
          stderr: 'No Git checkout in the workspace.',
          durationMs: 0,
        };
      const marker = resolve(checkout, '.git');
      const roots =
        config.fsPolicy === undefined
          ? [checkout]
          : [checkout, ...fsPolicyScopeRoots(config.fsPolicy, config.workspaceDir, 'project')];
      const [workspaceIdentity, checkoutIdentity, markerIdentity, executable] = await Promise.all([
        identify(workspace),
        identify(checkout),
        identify(marker),
        selectGit(roots),
      ]);
      if (executable === undefined)
        throw new ProcessDeniedError('A trusted Git executable is unavailable');
      const executableIdentity = await identify(executable);
      const profile = profileFor(checkout);
      const assertIdentity = async () => {
        const [currentWorkspace, currentCheckout, currentMarker, currentExecutable] =
          await Promise.all([
            identify(workspace),
            identify(checkout),
            identify(marker),
            identify(executable),
          ]);
        if (
          currentWorkspace.dev !== workspaceIdentity.dev ||
          currentWorkspace.ino !== workspaceIdentity.ino ||
          currentCheckout.dev !== checkoutIdentity.dev ||
          currentCheckout.ino !== checkoutIdentity.ino ||
          currentMarker.dev !== markerIdentity.dev ||
          currentMarker.ino !== markerIdentity.ino ||
          (markerIdentity.file && !sameFile(markerIdentity, currentMarker)) ||
          !sameFile(executableIdentity, currentExecutable)
        )
          throw new ProcessDeniedError('Git executable or checkout changed during inspection');
      };
      const assertActive = (): void => {
        throwIfAborted(signal, 'Git inspection was cancelled');
        if (performance.now() - start >= GIT_TIMEOUT_MS)
          throw new ProcessCapabilityError('Git inspection timed out');
      };
      const allowed: CheckPath = (path) => {
        assertActive();
        return pathAllowed(workspace, path, config.fsPolicy);
      };
      if (
        request.paths !== undefined &&
        !(await Promise.all(request.paths.map(allowed))).every(Boolean)
      )
        throw new ProcessDeniedError('Git path is unavailable within the workspace');
      const capture: GitCall = async (args) => {
        throwIfAborted(signal, 'Git inspection was cancelled');
        await assertIdentity();
        const remaining = Math.floor(GIT_TIMEOUT_MS - (performance.now() - start));
        if (remaining < 1) throw new ProcessCapabilityError('Git inspection timed out');
        const result = await launch(executable, args, workspace, profile, remaining, signal);
        await assertIdentity();
        assertActive();
        return result;
      };
      if (version?.executable !== executable || !sameFile(version.identity, executableIdentity)) {
        const probe = await capture(['--version']);
        const supported =
          probe.result.exitCode === 0 &&
          probe.stdoutComplete &&
          gitVersionSupported(probe.result.stdout);
        version = { executable, identity: executableIdentity, supported };
      }
      if (!version.supported)
        throw new ProcessDeniedError('Git inspection requires Git 2.32 or newer');
      const call: GitCall = (args) => capture([...READ_FLAGS, ...args]);
      const metadata = await call(['rev-parse', '--show-toplevel', '--show-prefix']);
      const reported = metadata.result.stdout.split('\n');
      const reportRoot = reported[0];
      const prefix = relative(checkout, workspace).split(sep).join('/');
      const gitPrefix = prefix === '' ? '' : prefix + '/';
      requireMetadata(
        metadata.result.exitCode === 0 &&
          metadata.stdoutComplete &&
          reportRoot !== undefined &&
          isAbsolute(reportRoot) &&
          relative(checkout, reportRoot) === '' &&
          reported.length === 3 &&
          reported[1] === gitPrefix &&
          reported[2] === '',
      );
      if (request.op === 'status')
        return inspectStatus(
          call,
          request,
          gitPrefix,
          (paths) => statusPathCheck(workspace, config.fsPolicy, paths, assertActive, allowed),
          start,
        );
      if (request.op === 'diff' || request.op === 'show')
        return inspectDiff(call, request, allowed, start);
      const endpoint = await resolveRevisions(call, request.rev ?? 'HEAD');
      const log = await call([
        'log',
        '--format=' + (request.oneline === true ? '%h %s' : LOG_FORMAT),
        '--no-notes',
        '--max-count=' + String(request.maxCount ?? 20),
        endpoint,
        '--',
        ...(request.paths ?? ['.']),
      ]);
      if (log.result.exitCode !== 0) return sanitizedFailure(log.result);
      return finish(log.result, start, log.result.stdout);
    },
  };
}
