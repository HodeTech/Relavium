import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type { Db } from './client.js';

interface FileIdentity {
  readonly device: bigint;
  readonly inode: bigint;
}

interface Location {
  readonly path: string;
  readonly parent: FileIdentity;
  readonly file?: FileIdentity;
}

const openedLocations = new WeakMap<Db, Location>();

/** Match the file and its directory without following a final symlink or accepting hard links. */
export function databaseLocation(path: string): Location | undefined {
  if (path === ':memory:') return undefined;
  try {
    const absolute = resolve(path);
    const folder = realpathSync.native(dirname(absolute));
    const canonical = join(folder, basename(absolute));
    const parent = lstatSync(folder, { bigint: true });
    const file = lstatSync(canonical, { bigint: true, throwIfNoEntry: false });
    if (
      !parent.isDirectory() ||
      parent.ino === 0n ||
      (file !== undefined && (!file.isFile() || file.nlink !== 1n || file.ino === 0n))
    )
      return undefined;
    return {
      path: canonical,
      parent: { device: parent.dev, inode: parent.ino },
      ...(file === undefined ? {} : { file: { device: file.dev, inode: file.ino } }),
    };
  } catch {
    // Existing database consumers can continue. Maintenance requires an admitted location.
    return undefined;
  }
}

/** Retain the file admitted by the original open, before unrelated Home setup can run. */
export function rememberDatabaseLocation(db: Db, before?: Location, after?: Location): void {
  if (
    before !== undefined &&
    after?.file !== undefined &&
    before.path === after.path &&
    isDeepStrictEqual(before.parent, after.parent) &&
    (before.file === undefined || isDeepStrictEqual(before.file, after.file))
  )
    openedLocations.set(db, after);
}

export function verifyDatabaseLocation(db: Db): boolean {
  if (db.$client.memory) return true;
  const admitted = openedLocations.get(db);
  if (admitted === undefined || !isDeepStrictEqual(databaseLocation(db.$client.name), admitted))
    return false;
  // SQLite resolves its own path. A symlink before a '..' can differ from lexical resolution.
  const opened: unknown = db.$client
    .prepare("SELECT file FROM pragma_database_list WHERE name = 'main'")
    .pluck()
    .get();
  return typeof opened === 'string' && isDeepStrictEqual(databaseLocation(opened), admitted);
}
