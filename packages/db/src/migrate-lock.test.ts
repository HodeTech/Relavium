import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { withMigrationLock } from './migrate-lock.js';
import { isOwnedStorageFailure } from './storage-failure-facts.js';

/**
 * The ADR-0073 migration lock. It is an OS advisory lock (`BEGIN EXCLUSIVE` on a dedicated SQLite lock file),
 * so most of what the previous lock-file protocol needed tests for — staleness, takeover, pid handling — no
 * longer exists: the kernel releases the lock on process death. What remains testable in-process is the
 * mutual-exclusion contract, the release, and the two fall-through paths.
 *
 * The REAL two-process race (#99's acceptance clause) lives in `migrate-lock.e2e.test.ts`.
 */

let dir: string;
let dbPath: string;
let lockPath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'relavium-migrate-lock-'));
  dbPath = join(dir, 'history.db');
  lockPath = `${dbPath}.migrate.lock`;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('withMigrationLock (ADR-0073)', () => {
  it.each([false, true])(
    'preserves the primary while failed native release stays infrastructure (body fails=%s)',
    (bodyFails) => {
      const lock = new Database(lockPath);
      const nativeClose = lock.close.bind(lock);
      const primary = new Error('synthetic migration failure');
      const secondary = new Database.SqliteError('synthetic close failure', 'SQLITE_IOERR_CLOSE');
      let captured: (() => void) | undefined;
      let setupEntered = false;
      let capturedBeforeSetup = false;
      const nativePragma = lock.pragma.bind(lock);
      lock.pragma = (...args: Parameters<Database.Database['pragma']>) => {
        capturedBeforeSetup = typeof captured === 'function';
        setupEntered = true;
        return nativePragma(...args);
      };
      lock.close = () => {
        throw secondary;
      };
      try {
        let failure: unknown;
        try {
          withMigrationLock(
            dbPath,
            () => {
              if (bodyFails) throw primary;
              return 'ok';
            },
            {
              openLock: () => lock,
              captureClose: (close) => {
                captured = close;
              },
            },
          );
        } catch (cause) {
          failure = cause;
        }
        expect(capturedBeforeSetup, 'LOCK_CLOSE_CAPABILITY_PRECEDES_SETUP').toBe(true);
        expect(setupEntered).toBe(true);
        expect(failure).toBeInstanceOf(AggregateError);
        if (!(failure instanceof AggregateError)) throw new Error('Expected cleanup failure.');
        expect(failure.errors).toEqual(bodyFails ? [primary, secondary] : [secondary]);
        expect(failure.cause).toBe(bodyFails ? primary : secondary);
        expect(isOwnedStorageFailure(failure)).toBe(false);
        expect(lock.open).toBe(true);
        lock.close = nativeClose;
        captured?.();
        expect(lock.open).toBe(false);
        expect(() => captured?.()).not.toThrow();
      } finally {
        if (lock.open) nativeClose();
      }
    },
  );

  it('runs the body and releases the lock afterwards', () => {
    expect(withMigrationLock(dbPath, () => 'ok')).toBe('ok');
    // Released: a second acquisition succeeds promptly rather than waiting out the timeout.
    const started = Date.now();
    expect(withMigrationLock(dbPath, () => 'again')).toBe('again');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('releases the lock even when the body throws — a failed migration must not wedge the install', () => {
    expect(() =>
      withMigrationLock(dbPath, () => {
        throw new Error('disk full');
      }),
    ).toThrow('disk full');
    expect(withMigrationLock(dbPath, () => 'ok')).toBe('ok');
  });

  it('sets the ten-second busy timeout before entering a migration by default', () => {
    const lock = new Database(lockPath);
    withMigrationLock(
      dbPath,
      () => {
        expect(lock.pragma('busy_timeout', { simple: true })).toBe(10_000);
        expect(lock.inTransaction).toBe(true);
      },
      { openLock: () => lock },
    );
    expect(lock.open).toBe(false);
  });

  it.each([0, 50])('does not migrate unlocked when a live holder outlasts %i ms', (timeoutMs) => {
    const holder = new Database(lockPath);
    let attempts = 0;
    const run = () => ++attempts;
    try {
      holder.exec('BEGIN EXCLUSIVE');
      // Same SQLITE_BUSY as a migration outlasting the normal 10s deadline.
      try {
        withMigrationLock(dbPath, run, { timeoutMs });
        expect.unreachable('Contended migration should have been refused.');
      } catch (cause) {
        expect(cause).toMatchObject({ code: 'SQLITE_BUSY' });
        expect(isOwnedStorageFailure(cause)).toBe(true);
      }
      expect(attempts).toBe(0);
    } finally {
      holder.close();
    }
    expect(withMigrationLock(dbPath, run, { timeoutMs: 0 })).toBe(1);
  });

  it('refuses extended contention at open without granting a test seam native origin', () => {
    const cause = new Database.SqliteError('busy', 'SQLITE_BUSY_RECOVERY');
    const fail = () => {
      throw cause;
    };
    expect(() => withMigrationLock(dbPath, () => 'unlocked', { openLock: fail })).toThrow(cause);
    expect(isOwnedStorageFailure(cause)).toBe(false);
  });

  it('is a NO-OP for an in-memory database — a `:memory:.migrate.lock` would be nonsense', () => {
    let ran = false;
    withMigrationLock(':memory:', () => {
      ran = true;
    });
    expect(ran).toBe(true);
    expect(existsSync(':memory:.migrate.lock')).toBe(false);
  });

  it('is a NO-OP when no path is supplied (every unit test takes this path)', () => {
    let ran = false;
    withMigrationLock(undefined, () => {
      ran = true;
    });
    expect(ran).toBe(true);
  });

  it('reconciles when the lock file cannot be opened at all (a read-only directory)', () => {
    let attempts = 0;
    const result = withMigrationLock(
      dbPath,
      () => {
        attempts += 1;
        if (attempts === 1) throw new Error('table `runs` already exists');
        return 'reconciled';
      },
      {
        openLock: () => {
          throw new Error('EROFS: read-only file system');
        },
      },
    );
    expect(result).toBe('reconciled');
    expect(attempts).toBe(2);
  });

  it('still FAILS LOUD through the fallback, rethrowing the FIRST error, not the second', () => {
    let attempts = 0;
    expect(
      () =>
        withMigrationLock(
          dbPath,
          () => {
            attempts += 1;
            throw new Error(attempts === 1 ? 'the real cause' : 'a vaguer second failure');
          },
          {
            openLock: () => {
              throw new Error('EROFS: read-only file system');
            },
          },
        ),
      // Reconcile must not launder a genuine migration failure into a different message.
    ).toThrow('the real cause');
    expect(attempts).toBe(2); // exactly one retry — bounded, never a loop
  });
});
