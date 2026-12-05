import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, rename, unlink, type FileHandle } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { loadNativeMetadataProtocol } from '../engine/tool-host/fs-native-metadata.js';
import {
  assertStateDirectory,
  assertStateFilePath,
  sameStateFileSnapshot,
  type InstructionStateDirectory,
} from '../instructions/owned-state.js';

const PRIVATE_FLAGS = (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK;
const uid = process.geteuid?.();
let syncAdapter: ReturnType<typeof loadNativeMetadataProtocol> | undefined;

function denied(): Error {
  return new Error('The private undo state could not be used.');
}

function sameIdentity(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

function privateFile(stat: BigIntStats): boolean {
  return (
    stat.isFile() &&
    stat.nlink === 1n &&
    (uid === undefined || (stat.uid === BigInt(uid) && (stat.mode & 0o7777n) === 0o600n))
  );
}

function checkedName(folder: InstructionStateDirectory, name: string): string {
  if (basename(name) !== name || name === '' || name === '.' || name === '..') throw denied();
  assertStateDirectory(folder);
  return join(folder.path, name);
}

async function flushOwned(file: FileHandle, path: string, flush = true): Promise<void> {
  if (process.platform !== 'darwin') {
    if (flush) await file.sync();
    return;
  }
  syncAdapter ??= loadNativeMetadataProtocol().catch((error: unknown) => {
    syncAdapter = undefined;
    throw error;
  });
  const adapter = await syncAdapter;
  if (typeof adapter.syncPrivateUndoDescriptor !== 'function') throw denied();
  await adapter.syncPrivateUndoDescriptor(file.fd, path, flush);
}

export async function flushUndoDirectory(folder: InstructionStateDirectory): Promise<void> {
  assertStateDirectory(folder);
  if (process.platform === 'win32') return;
  const file = await open(folder.path, constants.O_RDONLY | PRIVATE_FLAGS | constants.O_DIRECTORY);
  try {
    const held = await file.stat({ bigint: true });
    if (!held.isDirectory() || !sameIdentity(held, folder.stat)) throw denied();
    await flushOwned(file, folder.path);
    assertStateDirectory(folder);
  } finally {
    await file.close();
  }
}

export async function readUndoFile(
  folder: InstructionStateDirectory,
  name: string,
  maxBytes: number,
): Promise<Buffer | undefined> {
  const path = checkedName(folder, name);
  let observed: BigIntStats;
  try {
    observed = await lstat(path, { bigint: true });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')
      return undefined;
    throw error;
  }
  if (!privateFile(observed) || observed.size > BigInt(maxBytes)) throw denied();
  const file = await open(path, constants.O_RDONLY | PRIVATE_FLAGS);
  try {
    const before = await file.stat({ bigint: true });
    if (!sameStateFileSnapshot(observed, before)) throw denied();
    await flushOwned(file, path, false);
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let count = 0;
    while (count < bytes.length) {
      const result = await file.read(bytes, count, bytes.length - count, count);
      if (result.bytesRead === 0) break;
      count += result.bytesRead;
    }
    const after = await file.stat({ bigint: true });
    if (
      count !== Number(before.size) ||
      !sameStateFileSnapshot(before, after) ||
      !sameStateFileSnapshot(after, assertStateFilePath(folder, path, after))
    )
      throw denied();
    return bytes.subarray(0, count);
  } finally {
    await file.close();
  }
}

export async function appendUndoRecord(
  folder: InstructionStateDirectory,
  name: string,
  bytes: Buffer,
  offset: number,
): Promise<void> {
  const path = checkedName(folder, name);
  const flags = constants.O_WRONLY | constants.O_APPEND | PRIVATE_FLAGS;
  let newFile = offset === 0;
  if (newFile) {
    // An interrupted exclusive open can leave an empty, valid index.
    newFile = (await readUndoFile(folder, name, 0)) === undefined;
  }
  const file = await open(
    path,
    newFile ? flags | constants.O_CREAT | constants.O_EXCL : flags,
    0o600,
  );
  try {
    const before = await file.stat({ bigint: true });
    if (!privateFile(before) || before.size !== BigInt(offset)) throw denied();
    if (!sameStateFileSnapshot(before, assertStateFilePath(folder, path, before))) throw denied();
    await flushOwned(file, path, false);
    await file.writeFile(bytes);
    if (offset === 0) {
      await joinUndoFlushes([flushOwned(file, path), flushUndoDirectory(folder)]);
    } else {
      await flushOwned(file, path);
    }
    const after = await file.stat({ bigint: true });
    if (
      after.size !== before.size + BigInt(bytes.length) ||
      !sameStateFileSnapshot(after, assertStateFilePath(folder, path, before))
    )
      throw denied();
  } finally {
    await file.close();
  }
}

export async function saveUndoImage(
  folder: InstructionStateDirectory,
  entry: number,
  bytes: Buffer,
): Promise<void> {
  const name = `${entry}.pre`;
  const tempName = `${name}.tmp`;
  const path = checkedName(folder, name);
  const temp = checkedName(folder, tempName);
  if ((await readUndoFile(folder, name, 0)) !== undefined) throw denied();
  // The session owner is the only permitted writer. The deterministic name is
  // never reused after an uncertain failure.
  const file = await open(
    temp,
    constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | PRIVATE_FLAGS,
    0o600,
  );
  try {
    const held = await file.stat({ bigint: true });
    if (!privateFile(held)) throw denied();
    assertStateFilePath(folder, temp, held);
    await flushOwned(file, temp, false);
    await file.writeFile(bytes);
    await rename(temp, path);
    assertStateFilePath(folder, path, held);
    await joinUndoFlushes([flushOwned(file, path), flushUndoDirectory(folder)]);
  } finally {
    await file.close();
  }
}

export async function unlinkUndoImage(
  folder: InstructionStateDirectory,
  entry: number,
  temporary = false,
): Promise<void> {
  const path = checkedName(folder, `${entry}.pre${temporary ? '.tmp' : ''}`);
  try {
    const seen = await lstat(path, { bigint: true });
    if (!privateFile(seen)) throw denied();
    assertStateFilePath(folder, path, seen);
    await unlink(path);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')
      return;
    throw error;
  }
}

/** A sibling flush may still hold a descriptor when an earlier flush fails. */
export async function joinUndoFlushes(writes: readonly Promise<void>[]): Promise<void> {
  const results = await Promise.allSettled(writes);
  if (results.some((result) => result.status === 'rejected')) throw denied();
}
