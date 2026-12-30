import { incident } from '../diagnostics/source.js';
import { join } from 'node:path';

import {
  createClient,
  maintainSessionArtifacts,
  runMigrations,
  type Db,
  type SessionEffectCheckpoint,
} from '@relavium/db';

import { globalConfigDir } from '../config/paths.js';
import {
  chmodForStorage,
  mkdirForStorage,
  storageBoundaryError,
} from '../process/owned-storage.js';
import { processIo } from '../process/io.js';
import { CHECKPOINT_DEFERRED } from './privacy-notice.js';
import { CliError } from '../process/cli-error.js';
import { deliverCheckpointNotice, type LocalDbNoticeContext } from './checkpoint-notice.js';

/** An opened local database plus the close capability for all of its actual native connections. */
export interface OpenedDb {
  readonly db: Db;
  readonly close: () => void;
}

/**
 * Open `~/.relavium/history.db` for the CLI (workstreams **2.H** run history, **2.C** the `llm_providers`
 * registry — both tables live in this one file): lazy-create + `0700` the home dir, open via
 * `better-sqlite3`, apply migrations, then `0600` the db + its `-wal`/`-shm` sidecars — the unencrypted
 * at-rest CLI posture guarded by OS permissions ([ADR-0050](../../../../docs/decisions/0050-cli-history-db-at-rest-posture.md)).
 */
export function openLocalDb(
  homeDir: string,
  notice?: (text: string) => void | Promise<void>,
  captureClose?: (close: () => void) => void,
  noticeContext?: LocalDbNoticeContext,
): OpenedDb {
  const dir = globalConfigDir(homeDir);
  mkdirForStorage(dir);
  chmodForStorage(dir, 0o700);
  const path = join(globalConfigDir(homeDir), 'history.db');
  let client: ReturnType<typeof createClient>;
  const nativeCloses = new Set<() => void>();
  const close = (): void => {
    const failures: unknown[] = [];
    // A failed auxiliary close must not prevent an independent main-connection release.
    for (const release of [...nativeCloses].reverse()) {
      try {
        release();
        nativeCloses.delete(release);
      } catch (cause) {
        failures.push(cause);
      }
    }
    if (failures.length !== 0) {
      throw new AggregateError(failures, 'Local database cleanup failed.');
    }
  };
  let transferred = false;
  const captureNativeClose = (release: () => void): void => {
    nativeCloses.add(release);
    if (!transferred) {
      transferred = true;
      // Transfer one composite, not competing callbacks that can overwrite the original main handle.
      // Later auxiliary construction adds to this already-owned capability before its own setup.
      captureClose?.(close);
    }
  };
  try {
    client = createClient(path, captureNativeClose);
  } catch (error) {
    throw storageBoundaryError(error);
  }
  let checkpoint: SessionEffectCheckpoint;
  // If setup (migrations / the at-rest chmod) throws, close the just-opened handle before propagating —
  // otherwise the SQLite connection leaks for the lifetime of the failing process.
  try {
    // The original owner receives the actual native capability BEFORE setup can throw.
    // Legacy injected factories may not implement the optional early handoff.
    if (!transferred) {
      captureNativeClose(() => {
        if (client.sqlite.open) client.sqlite.close();
      });
    }
    // #28: the 0600 runs BEFORE the migrations, and again after. Before, because `createClient` has already
    // CREATED the file at the process umask — typically 644 — and a migration that throws (disk full, an
    // interrupted first run) used to leave it there, world-readable, for the lifetime of the install. The
    // ADR-0050 at-rest guarantee cannot be conditional on the migration succeeding. After, because the WAL
    // and SHM sidecars only come into existence once SQLite actually writes.
    hardenAtRest(path);
    // The batch is serialized across processes (ADR-0073): two `relavium` invocations racing a fresh
    // `history.db` wait for each other instead of one dying on a duplicate `CREATE TABLE` (#99).
    checkpoint = runMigrations(client.db, {
      dbPath: client.path,
      captureClose: captureNativeClose,
    });
    hardenAtRest(path);
    captureNativeClose(maintainSessionArtifacts(client.db, Date.now));
  } catch (err) {
    try {
      close();
    } catch (cleanupCause) {
      throw new CliError('cli_internal', '', {
        cause: new AggregateError([err, cleanupCause], 'Local database cleanup failed.', {
          cause: err,
        }),
      });
    }
    throw storageBoundaryError(err);
  }
  if (checkpoint === 'deferred') {
    incident('checkpoint_deferred');
    // Logical suppression succeeded; only physical erasure awaits a reader. Diagnostic failure
    // cannot reject this successful open, close its caller-owned connection or repeat maintenance.
    try {
      const write =
        notice ?? ((text: string) => (noticeContext?.io ?? processIo()).writeErrAcknowledged(text));
      const delivery = deliverCheckpointNotice(
        write,
        `${CHECKPOINT_DEFERRED}\n`,
        noticeContext?.invocation,
      );
      if (delivery !== undefined) void delivery.catch(() => undefined);
    } catch {
      // Best-effort diagnostic only; no stored content or raw driver error is surfaced.
    }
  }
  return {
    db: client.db,
    // Idempotent: better-sqlite3's close() throws on an already-closed handle, so guard on `.open`
    // — a double close (e.g. an error-recovery path that also closes in a finally) is then a no-op.
    close,
  };
}

/**
 * Apply the ADR-0050 at-rest mode to `history.db` and its sidecars. The db file itself is guaranteed to exist
 * (`createClient` opened it), so a chmod failure on IT is LOUD — the whole at-rest guarantee rests on this
 * `0600`. The `-wal`/`-shm` sidecars may legitimately not exist yet (no checkpoint), so `ENOENT` on them is
 * expected and ignored; any other error still propagates.
 *
 * Idempotent, so it is safe to call on both sides of the migration batch.
 */
function hardenAtRest(path: string): void {
  chmodForStorage(path, 0o600);
  for (const suffix of ['-wal', '-shm']) {
    try {
      chmodForStorage(`${path}${suffix}`, 0o600);
    } catch (err) {
      if (errnoCode(err) !== 'ENOENT') {
        throw err;
      }
    }
  }
}

/** The `errno` code of a Node fs error (`ENOENT`, `EPERM`, …), or `undefined` if it is not one. */
function errnoCode(err: unknown): string | undefined {
  try {
    if (typeof err === 'object' && err !== null) {
      const descriptor = Object.getOwnPropertyDescriptor(err, 'code');
      if (descriptor !== undefined && 'value' in descriptor) {
        const code: unknown = descriptor.value;
        return typeof code === 'string' ? code : undefined;
      }
    }
  } catch {
    // An uninspectable failure is not a benign absent sidecar.
  }
  return undefined;
}
