import { lstatSync } from 'node:fs';
import { join } from 'node:path';

import Database from 'better-sqlite3';

import {
  appendStateFile,
  assertStateFilePath,
  sameStateFileSnapshot,
  withStateFile,
  type InstructionStateDirectory,
} from './owned-state.js';

const CLAIM_WAIT_MS = 100;
const held = new Set<string>();

export class OwnedStateBusyError extends Error {
  constructor() {
    super('The state claim is busy.');
  }
}

/** Use SQLite's kernel-backed exclusion with a coordinator that holds zero data bytes. */
export function withOwnedStateClaim<T>(
  folder: InstructionStateDirectory,
  name: string,
  run: () => T,
  timeout = CLAIM_WAIT_MS,
  checkFile?: (fd: number, path: string) => void,
): T {
  const release = acquire(folder, name, timeout, checkFile);
  try {
    return run();
  } finally {
    release();
  }
}

/** Hold the claim until asynchronous work settles. Never block the event loop waiting for another owner. */
export async function withOwnedAsyncClaim<T>(
  folder: InstructionStateDirectory,
  name: string,
  run: () => Promise<T>,
): Promise<T> {
  let release: () => void;
  try {
    release = acquire(folder, name, 0);
  } catch (error) {
    if (error instanceof Database.SqliteError && error.code.startsWith('SQLITE_BUSY'))
      throw new OwnedStateBusyError();
    throw error;
  }
  try {
    return await run();
  } finally {
    release();
  }
}

function acquire(
  folder: InstructionStateDirectory,
  name: string,
  timeout: number,
  checkFile?: (fd: number, path: string) => void,
): () => void {
  const path = join(folder.path, name);
  // On POSIX closing a second descriptor can release the process's SQLite lock.
  // Check the inode before opening, including through case-insensitive aliases.
  const existing = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (existing && held.has(existing.dev + ':' + existing.ino)) throw new OwnedStateBusyError();
  const prepare = () =>
    withStateFile(folder, name, 'append', (file) => {
      if (file.stat.size !== 0n) throw new Error('The state claim is invalid.');
      checkFile?.(file.fd, file.path);
      if (file.created) appendStateFile(file, file.stat, []);
      return file.stat;
    });
  const prepared = (() => {
    try {
      return prepare();
    } catch (cause) {
      // Another process can publish this zero-byte coordinator between lstat and O_EXCL.
      // The reopen still follows the same owner, type, mode and inode checks.
      if (
        typeof cause !== 'object' ||
        cause === null ||
        !('code' in cause) ||
        cause.code !== 'EEXIST'
      )
        throw cause;
      return prepare();
    }
  })();
  if (prepared === undefined) throw new Error('The state claim is unavailable.');
  const key = prepared.dev + ':' + prepared.ino;
  const lock = new Database(path, { fileMustExist: true, timeout });
  try {
    // The coordinator is always empty. Do not leave a disk journal on abrupt exit.
    lock.exec('PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE');
    if (!sameStateFileSnapshot(prepared, assertStateFilePath(folder, path, prepared)))
      throw new Error('The state claim changed.');
  } catch (error) {
    lock.close();
    throw error;
  }
  held.add(key);
  return () => {
    held.delete(key);
    lock.close();
  };
}
