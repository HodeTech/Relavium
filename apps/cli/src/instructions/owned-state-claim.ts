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
): T {
  const prepared = withStateFile(folder, name, 'append', (file) => {
    if (file.stat.size !== 0n) throw new Error('The state claim is invalid.');
    if (file.created) appendStateFile(file, file.stat, []);
    return file.stat;
  });
  if (prepared === undefined) throw new Error('The state claim is unavailable.');
  const path = join(folder.path, name);
  // Do not open another process-local descriptor while SQLite owns the coordinator.
  const lock = new Database(path, { fileMustExist: true, timeout: CLAIM_WAIT_MS });
  try {
    lock.exec('BEGIN EXCLUSIVE');
    if (!sameStateFileSnapshot(prepared, assertStateFilePath(folder, path, prepared)))
      throw new Error('The state claim changed.');
    return run();
  } finally {
    lock.close();
  }
}
