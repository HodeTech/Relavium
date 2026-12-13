import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  openSync,
  realpathSync,
  unlinkSync,
  type BigIntStats,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import {
  appendStateFile,
  assertStateDirectory,
  assertStateFilePath,
  instructionStateChild,
  instructionStateDirectory,
  sameStateFileSnapshot,
  syncStateDirectory,
  withStateFile,
} from '../instructions/owned-state.js';
import { checkedPermissionStateSync } from '../engine/tool-host/fs-native-metadata.js';

const uid = process.geteuid?.();
const NOFOLLOW = (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK;
const sameObject = (a: BigIntStats, b: BigIntStats): boolean => a.dev === b.dev && a.ino === b.ino;

export class ConfigRecoveryError extends Error {
  readonly unconfirmedCopyPath?: string | undefined;

  constructor(cause?: unknown, unconfirmedCopyPath?: string) {
    super('Could not verify a private recovery copy. No preferences were reset.', { cause });
    this.name = 'ConfigRecoveryError';
    this.unconfirmedCopyPath = unconfirmedCopyPath;
  }
}

export interface ConfigRecovery {
  readonly path: string;
  verify(): void;
}

export class RetainedConfigRecoveryError extends Error {
  readonly recoveryPath: string;
  readonly failure: unknown;

  constructor(recoveryPath: string, failure: unknown) {
    super('Preferences were not reset. The original file was retained.', { cause: failure });
    this.name = 'RetainedConfigRecoveryError';
    this.recoveryPath = recoveryPath;
    this.failure = failure;
  }
}

function verifyDirectory(fd: number, path: string, flush = false): void {
  checkedPermissionStateSync()?.(fd, path, flush);
}

/** Refuse inherited grants before placing any config bytes in the staging file. */
export function verifyPreferenceStage(fd: number, path: string): void {
  try {
    verifyDirectory(fd, path);
  } catch (cause) {
    throw new ConfigRecoveryError(cause);
  }
}

/** Check the directory route before staging next to an authored operator file. */
function guardOwnedRoute(path: string, resolved = realpathSync.native(path)): () => void {
  if (uid === undefined) throw new ConfigRecoveryError();
  const operator = BigInt(uid);
  const route: { path: string; stat: BigIntStats }[] = [];
  for (let dir = resolved; ; dir = dirname(dir)) {
    route.unshift({ path: dir, stat: lstatSync(dir, { bigint: true }) });
    if (dirname(dir) === dir) break;
  }
  return () => {
    if (realpathSync.native(path) !== resolved) throw new ConfigRecoveryError();
    for (const { path: dir, stat } of route) {
      const fd = openSync(dir, constants.O_RDONLY | constants.O_DIRECTORY | NOFOLLOW);
      try {
        const current = fstatSync(fd, { bigint: true });
        const shared = (current.mode & 0o022n) !== 0n;
        // System sticky directories (for example /tmp) protect entries owned by the operator.
        const systemSticky =
          dir !== resolved && current.uid === 0n && (current.mode & 0o1000n) !== 0n;
        if (
          !current.isDirectory() ||
          !sameObject(stat, current) ||
          (current.uid !== operator && current.uid !== 0n) ||
          (shared && !systemSticky) ||
          (dir === resolved && current.uid !== operator)
        )
          throw new ConfigRecoveryError();
        if (current.uid === operator && !systemSticky) verifyDirectory(fd, dir);
      } finally {
        closeSync(fd);
      }
    }
  };
}

/** The reset replaces an ordinary, exclusively owned file under the operator's authority. */
export function guardPreferenceRestore(
  path: string,
  original: BigIntStats,
): {
  readonly target: string;
  verify(): void;
} {
  try {
    const dir = dirname(path);
    const canonical = realpathSync.native(dir);
    // Use the held canonical route for publication even if the supplied spelling contains aliases.
    const target = join(canonical, basename(path));
    const route = guardOwnedRoute(dir, canonical);
    const verify = () => {
      try {
        route();
        const fd = openSync(path, constants.O_RDWR | NOFOLLOW);
        try {
          const current = fstatSync(fd, { bigint: true });
          if (
            !current.isFile() ||
            !sameObject(current, original) ||
            current.nlink !== 1n ||
            current.uid !== BigInt(uid ?? -1) ||
            (current.mode & 0o200n) === 0n ||
            (current.mode & 0o7133n) !== 0n ||
            (current.mode & 0o400n) === 0n
          )
            throw new ConfigRecoveryError();
          verifyDirectory(fd, path);
        } finally {
          closeSync(fd);
        }
      } catch (cause) {
        if (cause instanceof ConfigRecoveryError) throw cause;
        throw new ConfigRecoveryError(cause);
      }
    };
    verify();
    return { target, verify };
  } catch (cause) {
    if (cause instanceof ConfigRecoveryError) throw cause;
    throw new ConfigRecoveryError(cause);
  }
}

/** Use the operator state directory even when the selected config lives elsewhere. */
export function saveConfigRecovery(home: string, bytes: Uint8Array): ConfigRecovery {
  try {
    const route = guardOwnedRoute(resolve(home));
    route();
    const state = instructionStateDirectory(home, true, undefined, true, verifyDirectory);
    if (state === undefined) throw new ConfigRecoveryError();
    const folder = instructionStateChild(state, 'settings-recovery', true);
    if (folder === undefined) throw new ConfigRecoveryError();
    const name = `config-${randomUUID()}.toml`;
    const path = join(folder.path, name);
    syncStateDirectory(folder, verifyDirectory);
    const snapshot = withStateFile(folder, `${name}.pending`, 'new', (file) => {
      try {
        verifyDirectory(file.fd, file.path);
        const written = appendStateFile(file, file.stat, [bytes]);
        route();
        assertStateDirectory(state);
        syncStateDirectory(folder, verifyDirectory);
        // Publish a named copy only after the file is synced, without replacing any entry.
        linkSync(file.path, path);
        unlinkSync(file.path);
        const published = assertStateFilePath(folder, path, written);
        if (published.size !== written.size || published.mtimeNs !== written.mtimeNs)
          throw new ConfigRecoveryError();
        return published;
      } catch (cause) {
        try {
          route();
          assertStateFilePath(folder, file.path, file.stat);
          unlinkSync(file.path);
        } catch {
          // A missing or replaced entry is outside this operation's cleanup authority.
        }
        throw cause;
      }
    });
    if (snapshot === undefined) throw new ConfigRecoveryError();
    try {
      syncStateDirectory(folder);
      syncStateDirectory(state);
    } catch (cause) {
      try {
        route();
        const named = assertStateFilePath(folder, path, snapshot);
        if (!sameStateFileSnapshot(named, snapshot)) throw new ConfigRecoveryError();
        unlinkSync(path);
        syncStateDirectory(folder);
      } catch {
        throw new ConfigRecoveryError(cause, path);
      }
      throw cause;
    }
    return {
      path,
      verify() {
        try {
          route();
          assertStateDirectory(state);
          syncStateDirectory(state, verifyDirectory);
          syncStateDirectory(folder, verifyDirectory);
          if (!sameStateFileSnapshot(snapshot, assertStateFilePath(folder, path, snapshot)))
            throw new ConfigRecoveryError();
        } catch (cause) {
          if (cause instanceof ConfigRecoveryError) throw cause;
          throw new ConfigRecoveryError(cause);
        }
      },
    };
  } catch (cause) {
    if (cause instanceof ConfigRecoveryError) throw cause;
    throw new ConfigRecoveryError(cause);
  }
}
