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

/** Use SQLite's kernel-backed exclusion with a coordinator that holds zero data bytes. */
export function withOwnedStateClaim<T>(
  folder: InstructionStateDirectory,
  name: string,
  run: () => T,
  timeout = CLAIM_WAIT_MS,
  checkFile?: (fd: number, path: string) => void,
): T {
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
  const path = join(folder.path, name);
  // Do not open another process-local descriptor while SQLite owns the coordinator.
  const lock = new Database(path, { fileMustExist: true, timeout });
  try {
    lock.exec('BEGIN EXCLUSIVE');
    if (!sameStateFileSnapshot(prepared, assertStateFilePath(folder, path, prepared)))
      throw new Error('The state claim changed.');
    return run();
  } finally {
    lock.close();
  }
}
