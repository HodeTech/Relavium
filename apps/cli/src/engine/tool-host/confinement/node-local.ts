import { lstatSync, realpathSync, type BigIntStats } from 'node:fs';
import { lstat, opendir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize } from 'node:path';

import { isWithinFsRoot } from '../fs-policy.js';
import { isProtectedPath } from '../fs.js';

import { namesProjectCredentialPath } from './operator-protected-paths.js';
const failureText = {
  'git-missing': 'Isolated tests need Git. Install Git 2.32 or newer and restart Relavium.',
  'git-unsupported':
    'Git can’t run isolated tests here. Check that Git 2.32 or newer is available, then try again.',
  'git-stopped': 'Git isolation stopped in this session. Restart Relavium before trying again.',
  'git-nested':
    'Git isolation can’t start inside another sandbox. Reopen Relavium in a local terminal.',
  'git-check':
    'Couldn’t run Git in isolation. Choose Check again. If this persists, restart Relavium.',
  selection: 'Review this private copy for the current project first.',
  withdrawn: 'This Node release was withdrawn. Choose another copy.',
  file: 'Choose a local executable named node outside the project. Use its full path without links.',
  architecture: 'This Node build doesn’t match this session. Choose a compatible copy.',
  signature: 'This copy did not pass the Node publisher check. Choose another copy.',
  version: 'This version cannot run isolated tests here. Choose a listed version.',
  unknown: 'Couldn’t finish checking Node. Check again.',
  stale: 'The project or Node changed. Check again before saving.',
  space: 'Not enough space for a private copy. Free space or choose an existing file.',
  unavailable: 'This download is unavailable. Choose an existing file.',
  network: 'Couldn’t download Node. Check your connection or choose an existing file.',
  integrity: 'Couldn’t verify the download. Choose an existing file or review a new download.',
  storage: 'Couldn’t prepare the private copy. Check local storage and permissions.',
  retained: 'A private copy may remain. No project change. Check again.',
  referenced:
    'Another project still selects this copy. Reset its Node selection in /settings safeguards before downloading again.',
  busy: 'Couldn’t confirm this copy is unused. Check project selections and active tests, then try again.',
  cleanup: 'Couldn’t confirm cleanup of the private files. Check local storage before retrying.',
};

export class NodeSetupError extends Error {
  readonly reason: keyof typeof failureText;

  readonly version: string | undefined;
  constructor(reason: keyof typeof failureText, version?: string) {
    super(failureText[reason]);
    this.reason = reason;
    this.version = version && /^\d{1,5}\.\d{1,5}\.\d{1,5}$/u.test(version) ? version : undefined;
  }
}

export function nodeSetupFailure(error: unknown): string {
  if (error instanceof NodeSetupError) {
    if (error.reason === 'version' && error.version)
      return 'Node ' + error.version + ' cannot run isolated tests here.';
    return failureText[error.reason];
  }
  if (hasCode(error, 'ENOSPC')) return failureText.space;
  return failureText.unknown;
}

export function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function folded(path: string) {
  return path.normalize('NFD').toLowerCase();
}

export function checkNodeLocation(project: string, path: string): void {
  if (
    !isAbsolute(path) ||
    path !== normalize(path) ||
    Buffer.byteLength(path) > 1023 ||
    /[\p{Cc}\p{Cf}]/u.test(path) ||
    namesProjectCredentialPath(path) ||
    isProtectedPath(path) ||
    isWithinFsRoot(folded(project), folded(path)) ||
    /^\/(?:net|Network|Volumes|automount|System\/Volumes|dev)(?:\/|$)/iu.test(path)
  ) {
    throw new NodeSetupError('file');
  }
}

// Stay on the local startup volume. Never follow a symlink, even for completion.
// Only the native route check can authorize execution, including ACL and library checks.
async function localRoute(home: string, project: string, path: string, file: boolean) {
  checkNodeLocation(project, path);
  const parts = path.split('/').filter(Boolean);
  if (parts.length > 40) throw new NodeSetupError('file');
  const device = (await lstat('/')).dev;
  if ((await lstat(home)).dev !== device) throw new NodeSetupError('file');
  let cursor = '/';
  for (const part of parts) {
    cursor = join(cursor, part);
    const stat = await lstat(cursor);
    const leaf = file && cursor === path;
    const sticky = stat.uid === 0 && (stat.mode & 0o1000) !== 0 && !leaf;
    if (
      stat.dev !== device ||
      (stat.uid !== 0 && stat.uid !== process.geteuid?.()) ||
      (!sticky && (stat.mode & 0o002) !== 0) ||
      (leaf
        ? !stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o111) === 0
        : !stat.isDirectory()) ||
      (await realpath(cursor)) !== cursor
    )
      throw new NodeSetupError('file');
  }
}

export async function localNodePath(home: string, project: string, path: string): Promise<string> {
  if (!path.endsWith('/node')) throw new NodeSetupError('file');
  await localRoute(home, project, path, true);
  return path;
}

export function fileStamp(info: BigIntStats): string {
  return [
    info.dev,
    info.ino,
    info.birthtimeNs,
    info.ctimeNs,
    info.mtimeNs,
    info.size,
    info.mode,
    info.uid,
    info.nlink,
  ].join(':');
}

export function runtimeStamp(path: string): string {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || realpathSync.native(path) !== path)
    throw new NodeSetupError('file');
  return fileStamp(stat);
}

export function expandNodePath(home: string, path: string): string {
  return path.startsWith('~/') ? home + path.slice(1) : path;
}

export async function completeNodePath(
  home: string,
  project: string,
  value: string,
  signal: AbortSignal,
) {
  const prefix = expandNodePath(home, value);
  checkNodeLocation(project, prefix);
  const parent = prefix.endsWith('/') ? prefix.slice(0, -1) : dirname(prefix);
  if (!parent || parent === '/') return undefined;
  await localRoute(home, project, parent, false);
  let checked = 0;
  let match: string | undefined;
  for await (const entry of await opendir(parent)) {
    signal.throwIfAborted();
    if (++checked > 256) return undefined;
    const path = join(parent, entry.name);
    if (
      !path.startsWith(prefix) ||
      !(entry.isDirectory() || (entry.isFile() && entry.name === 'node'))
    )
      continue;
    try {
      checkNodeLocation(project, path);
    } catch {
      continue;
    }
    if (match !== undefined) return undefined;
    match = entry.isDirectory() ? path + '/' : path;
  }
  return match;
}
