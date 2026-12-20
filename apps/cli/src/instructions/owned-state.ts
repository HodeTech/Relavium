import {
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  writeSync,
  type BigIntStats,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { globalConfigDir } from '../config/paths.js';
import { DIR_MODE, FILE_MODE } from '../permissions/file-state.js';

const uid = process.geteuid?.();
const SAFE_OPEN = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

export interface InstructionStateDirectory {
  readonly path: string;
  readonly stat: BigIntStats;
  readonly allowReadable?: true;
}

export interface StateFile {
  readonly fd: number;
  readonly path: string;
  readonly folder: InstructionStateDirectory;
  readonly stat: BigIntStats;
  readonly created: boolean;
}

function refused(): Error {
  return new Error('The instruction store could not be opened safely.');
}

/** Windows storage uses the operator's profile ACL, as the existing local state does. */
function owned(stat: BigIntStats, requiredMode: number): boolean {
  return (
    uid === undefined || (stat.uid === BigInt(uid) && (stat.mode & 0o777n) === BigInt(requiredMode))
  );
}

function canRepairMode(stat: BigIntStats): boolean {
  return uid === undefined || (stat.uid === BigInt(uid) && (stat.mode & 0o022n) === 0n);
}

function sameObject(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

export function sameStateFileSnapshot(a: BigIntStats, b: BigIntStats): boolean {
  return (
    sameObject(a, b) &&
    a.nlink === b.nlink &&
    a.uid === b.uid &&
    a.mode === b.mode &&
    a.size === b.size &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs
  );
}

function inspectDirectory(
  path: string,
  create: boolean,
  allowReadable?: true,
): InstructionStateDirectory | undefined {
  let stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (stat === undefined) {
    if (!create) return undefined;
    let created = false;
    try {
      mkdirSync(path, { mode: DIR_MODE });
      created = true;
    } catch (cause) {
      if (
        typeof cause !== 'object' ||
        cause === null ||
        !('code' in cause) ||
        cause.code !== 'EEXIST'
      )
        throw cause;
    }
    stat = lstatSync(path, { bigint: true });
    if (created && stat.isDirectory() && canRepairMode(stat) && !owned(stat, DIR_MODE)) {
      chmodSync(path, DIR_MODE);
      const repaired = lstatSync(path, { bigint: true });
      if (!sameObject(stat, repaired)) throw refused();
      stat = repaired;
    }
  }
  if (!stat.isDirectory() || !(allowReadable ? canRepairMode(stat) : owned(stat, DIR_MODE)))
    throw refused();
  const canonical = realpathSync.native(path);
  if (
    dirname(canonical) !== dirname(path) ||
    !sameObject(stat, lstatSync(canonical, { bigint: true }))
  )
    throw refused();
  return { path: canonical, stat, ...(allowReadable === undefined ? {} : { allowReadable }) };
}

export function instructionStateDirectory(
  home: string,
  create: boolean,
  previouslySynced?: InstructionStateDirectory,
  allowReadable?: true,
  checkDirectory?: StateSync,
  createMissingHome = false,
): InstructionStateDirectory | undefined {
  const canonicalHome = resolveStateHome(home, create && createMissingHome, checkDirectory);
  const stat = lstatSync(canonicalHome, { bigint: true });
  if (!stat.isDirectory() || !canRepairMode(stat)) throw refused();
  if (checkDirectory !== undefined) syncDirectory({ path: canonicalHome, stat }, checkDirectory);
  const folder = inspectDirectory(globalConfigDir(canonicalHome), create, allowReadable);
  if (folder !== undefined && checkDirectory !== undefined) syncDirectory(folder, checkDirectory);
  // Also flush on a retry that observed a directory left by an interrupted writer.
  if (
    create &&
    (folder?.path !== previouslySynced?.path ||
      folder === undefined ||
      previouslySynced === undefined ||
      !sameObject(folder.stat, previouslySynced.stat))
  )
    syncDirectory({ path: canonicalHome, stat });
  return folder;
}

function resolveStateHome(path: string, create: boolean, checkDirectory?: StateSync): string {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if (
      !create ||
      !error ||
      typeof error !== 'object' ||
      !('code' in error) ||
      error.code !== 'ENOENT'
    )
      throw error;
    const parentPath = dirname(path);
    if (parentPath === path) throw error;
    const parent = resolveStateHome(parentPath, create, checkDirectory);
    const stat = lstatSync(parent, { bigint: true });
    if (!stat.isDirectory() || !canRepairMode(stat)) throw refused();
    if (checkDirectory !== undefined) syncDirectory({ path: parent, stat }, checkDirectory);
    const folder = inspectDirectory(join(parent, basename(path)), true);
    if (folder === undefined) throw refused();
    if (checkDirectory !== undefined) syncDirectory(folder, checkDirectory);
    syncDirectory({ path: parent, stat });
    return folder.path;
  }
}

export function instructionStateChild(
  folder: InstructionStateDirectory,
  name: string,
  create: boolean,
): InstructionStateDirectory | undefined {
  assertStateDirectory(folder);
  return inspectDirectory(join(folder.path, name), create);
}

export function assertStateDirectory(folder: InstructionStateDirectory): void {
  const current = inspectDirectory(folder.path, false, folder.allowReadable);
  if (current?.path !== folder.path || !sameObject(folder.stat, current.stat)) throw refused();
}

/** Verify the pathname remains the regular owner-only entry associated with the descriptor. */
export function assertStateFilePath(
  folder: InstructionStateDirectory,
  path: string,
  identity: BigIntStats,
): BigIntStats {
  assertStateDirectory(folder);
  return currentStateFilePath(folder, path, identity);
}

function currentStateFilePath(
  folder: InstructionStateDirectory,
  path: string,
  identity: BigIntStats,
): BigIntStats {
  const current = lstatSync(path, { bigint: true });
  if (
    !current.isFile() ||
    current.nlink !== 1n ||
    !owned(current, FILE_MODE) ||
    !sameObject(identity, current) ||
    dirname(path) !== folder.path
  )
    throw refused();
  return current;
}

/** Read/append one existing private file or create it exclusively while holding the writer claim. */
export function withStateFile<T>(
  folder: InstructionStateDirectory,
  name: string,
  access: 'read' | 'append' | 'new',
  run: (file: StateFile) => T,
): T | undefined {
  assertStateDirectory(folder);
  return withCheckedStateFile(folder, name, access, run, assertStateFilePath);
}

type VerifyStatePath = typeof assertStateFilePath;

function withCheckedStateFile<T>(
  folder: InstructionStateDirectory,
  name: string,
  access: 'read' | 'append' | 'new',
  run: (file: StateFile) => T,
  verifyPath: VerifyStatePath,
): T | undefined {
  const path = join(folder.path, name);
  if (dirname(path) !== folder.path) throw refused();
  const seen = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (seen === undefined && access === 'read') return undefined;
  if (
    seen !== undefined &&
    (!seen.isFile() || seen.nlink !== 1n || !canRepairMode(seen) || access === 'new')
  )
    throw refused();

  const created = seen === undefined;
  const flags = access === 'read' ? constants.O_RDONLY : constants.O_RDWR | constants.O_APPEND;
  const fd = openSync(
    path,
    SAFE_OPEN | flags | (created ? constants.O_CREAT | constants.O_EXCL : 0),
    FILE_MODE,
  );
  try {
    let stat = fstatSync(fd, { bigint: true });
    if (
      !stat.isFile() ||
      stat.nlink !== 1n ||
      !canRepairMode(stat) ||
      (seen !== undefined && !sameObject(seen, stat))
    )
      throw refused();
    if (access !== 'read' && !owned(stat, FILE_MODE)) {
      fchmodSync(fd, FILE_MODE);
      stat = fstatSync(fd, { bigint: true });
    }
    if (!owned(stat, FILE_MODE)) throw refused();
    const route = verifyPath(folder, path, stat);
    if (!sameStateFileSnapshot(stat, route)) throw refused();
    return run({ fd, path, stat, folder, created });
  } finally {
    closeSync(fd);
  }
}

export function readStateFile(
  file: StateFile,
  limit: number,
): { bytes: Uint8Array; stat: BigIntStats } {
  return readCheckedStateFile(file, limit, assertStateFilePath);
}

function readCheckedStateFile(
  file: StateFile,
  limit: number,
  verifyPath: VerifyStatePath,
  before = fstatSync(file.fd, { bigint: true }),
): { bytes: Uint8Array; stat: BigIntStats } {
  if (
    !before.isFile() ||
    before.nlink !== 1n ||
    !owned(before, FILE_MODE) ||
    !sameObject(file.stat, before) ||
    before.size > limit
  )
    throw refused();
  const size = Number(before.size);
  const buffer = Buffer.alloc(size + 1);
  let offset = 0;
  while (offset < buffer.length) {
    const count = readSync(file.fd, buffer, offset, buffer.length - offset, offset);
    if (count === 0) break;
    offset += count;
  }
  const route = verifyPath(file.folder, file.path, before);
  if (
    offset !== size ||
    !sameStateFileSnapshot(before, route) ||
    !sameStateFileSnapshot(before, fstatSync(file.fd, { bigint: true }))
  )
    throw refused();
  return { bytes: buffer.subarray(0, size), stat: before };
}

export type ReadStateEntry = (
  name: string,
  limit: number,
) => ReturnType<typeof readStateFile> | undefined;

/** Pin a checked private directory for a batch under its cooperating process claim. */
export function withStateReadBatch<T>(
  folder: InstructionStateDirectory,
  run: (read: ReadStateEntry) => T,
): T {
  assertStateDirectory(folder);
  const result = run((name, limit) =>
    withCheckedStateFile(
      folder,
      name,
      'read',
      // No intervening caller or await since the descriptor and path matched.
      // Both are checked again after reading, even on a short read.
      (file) => readCheckedStateFile(file, limit, currentStateFilePath, file.stat),
      currentStateFilePath,
    ),
  );
  assertStateDirectory(folder);
  return result;
}

export function appendStateFile(
  file: StateFile,
  before: BigIntStats,
  frames: readonly Uint8Array[],
  flush: boolean | StateSync = true,
): BigIntStats {
  if (!sameStateFileSnapshot(before, assertStateFilePath(file.folder, file.path, before)))
    throw refused();
  let size = before.size;
  for (const bytes of frames) {
    let offset = 0;
    while (offset < bytes.length) {
      const written = writeSync(file.fd, bytes, offset, bytes.length - offset);
      if (written === 0) throw refused();
      offset += written;
    }
    size += BigInt(bytes.length);
  }
  if (typeof flush === 'function') flush(file.fd, file.path);
  else if (flush) fsyncSync(file.fd);
  const after = fstatSync(file.fd, { bigint: true });
  if (
    after.size !== size ||
    !sameObject(before, after) ||
    !sameStateFileSnapshot(after, assertStateFilePath(file.folder, file.path, before))
  )
    throw refused();
  return after;
}

type StateSync = (fd: number, path: string) => void;

export function syncStateDirectory(folder: InstructionStateDirectory, flush?: StateSync): void {
  assertStateDirectory(folder);
  syncDirectory(folder, flush);
}

function syncDirectory(folder: InstructionStateDirectory, flush?: StateSync): void {
  // Node does not expose a directory handle suitable for this flush on Windows.
  if (process.platform === 'win32') return;
  const fd = openSync(folder.path, constants.O_RDONLY | SAFE_OPEN | (constants.O_DIRECTORY ?? 0));
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isDirectory() || !canRepairMode(stat) || !sameObject(folder.stat, stat))
      throw refused();
    if (flush === undefined) fsyncSync(fd);
    else flush(fd, folder.path);
  } finally {
    closeSync(fd);
  }
}
