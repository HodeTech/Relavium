import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Database from 'better-sqlite3';
import { sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { describe, expect, it } from 'vitest';

import { createClient, runMigrations } from './client.js';

/**
 * ADR-0073 / finding #99 — the REAL two-process migration race the acceptance clause names: *"two processes
 * racing `runMigrations` against a fresh `history.db` no longer crash either one, proven by a two-process
 * regression test."*
 *
 * A single Node process cannot reproduce it. `better-sqlite3` is synchronous, so two in-process
 * `runMigrations` calls can only ever run one after the other — the interleaving that makes drizzle's
 * decide-outside-the-transaction migrator unsafe requires two OS processes with their own SQLite instances and
 * real OS file locks. So: two children spawned together against one brand-new file.
 *
 * It needs the BUILT `@relavium/db` (the child cannot use vitest's source resolution) and is visibly SKIPPED —
 * never silently passed — when the dist is absent, mirroring `apps/cli/src/harness/concurrency.e2e.test.ts`.
 * A `pnpm turbo run build` produces it; CI builds upstream packages first.
 *
 * The READY barrier aligns either the two opens or the two migrations. Scheduling after release
 * is still OS-owned. The live-holder case in migrate-lock.test.ts forces contention separately.
 */

// The child receives the built db as a file:// URL (its `import()` needs a URL — a bare Windows path like
// `C:\…` is not a valid import specifier); the path form is only for the existence gate.
const DB_DIST_URL = new URL('../dist/index.js', import.meta.url);
const DB_DIST_PATH = fileURLToPath(DB_DIST_URL);
const CHILD_SCRIPT = fileURLToPath(new URL('./fixtures/migrate-racer.mjs', import.meta.url));

function racer(dbPath: string, barrier: 'open' | 'migrate') {
  const child = spawn(process.execPath, [CHILD_SCRIPT, DB_DIST_URL.href, dbPath, barrier], {
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 20_000,
    killSignal: 'SIGKILL',
  });
  let out = '';
  let err = '';
  const ready = new Promise<void>((resolve, reject) => {
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      out = (out + chunk).slice(0, 4096);
      if (out === 'READY\n') resolve();
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      err = (err + chunk).slice(0, 4096);
    });
    child.once('error', reject);
    child.stdin.once('error', reject);
    child.once('close', () => reject(new Error('Racer exited before READY: ' + err)));
  });
  const closed = new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    child.once('close', (code) => resolve({ code, out, err }));
  });
  return { child, ready, closed };
}

async function race(dbPath: string, barrier: 'open' | 'migrate') {
  const first = racer(dbPath, barrier);
  const second = racer(dbPath, barrier);
  const both = Promise.all([first.closed, second.closed] as const);
  try {
    await Promise.all([first.ready, second.ready]);
    first.child.stdin.end('GO\n');
    second.child.stdin.end('GO\n');
    return await both;
  } finally {
    for (const { child } of [first, second]) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    await both;
  }
}

describe('runMigrations — the two-process race (#99)', () => {
  it.skipIf(!existsSync(DB_DIST_PATH))(
    'a fresh database survives many SIMULTANEOUS opens — the WAL-conversion race (#99b)',
    async () => {
      // The open half, isolated from the migration half and repeated, because one pair caught the defect
      // only ~60% of the time. Six pairs make a regression a near-certainty rather than a coin flip, and
      // this asserts the property `createClient` actually owes: two Relavium processes starting at the same
      // moment against one fresh `history.db` both get a usable connection.
      const dir = mkdtempSync(join(tmpdir(), 'relavium-open-race-'));
      try {
        for (let round = 0; round < 6; round += 1) {
          const dbPath = join(dir, `round-${String(round)}.db`);
          const [first, second] = await race(dbPath, 'open');
          expect(first.code, first.err).toBe(0);
          expect(second.code, second.err).toBe(0);
          expect(first.out, `round ${String(round)} first: ${first.err}`).toBe('READY\nOK');
          expect(second.out, `round ${String(round)} second: ${second.err}`).toBe('READY\nOK');
          const opened = new Database(dbPath, { readonly: true, fileMustExist: true });
          try {
            expect(
              opened.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all(),
            ).toEqual([]);
          } finally {
            opened.close();
          }
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    60_000,
  );

  it.skipIf(!existsSync(DB_DIST_PATH))(
    'two concurrent processes BOTH succeed against one fresh history.db',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'relavium-migrate-race-'));
      const dbPath = join(dir, 'history.db');
      try {
        const [first, second] = await race(dbPath, 'migrate');

        for (const [label, result] of [
          ['first', first],
          ['second', second],
        ] as const) {
          // Assert on stdout too, not just the exit code: a child that silently did nothing would also exit 0.
          expect(result.out, `${label} child stderr: ${result.err}`).toBe('READY\nOK');
          expect(result.code, `${label} child stderr: ${result.err}`).toBe(0);
        }

        // The schema really landed, exactly once, and a third pass is still a clean no-op.
        const client = createClient(dbPath);
        try {
          const migrations = readMigrationFiles({
            migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
          });
          const applied = () =>
            client.db.all<{ stamp: number; hash: string }>(
              sql`select created_at as stamp, hash from __drizzle_migrations order by created_at`,
            );
          const expected = migrations.map(({ folderMillis: stamp, hash }) => ({ stamp, hash }));
          // Assert before a third migration could repair a missing batch.
          expect(applied()).toEqual(expected);
          expect(() => runMigrations(client.db, { dbPath: client.path })).not.toThrow();
          expect(applied()).toEqual(expected);
          const tables = client.db
            .all<{ name: string }>(sql`select name from sqlite_master where type = 'table'`)
            .map((row) => row.name);
          expect(tables).toContain('runs');
          expect(tables).toContain('agent_sessions');
        } finally {
          client.sqlite.close();
        }
        // The lock file is a SQLite database, so it legitimately REMAINS on disk after a clean pair of runs —
        // what must not remain is a held lock. Prove it is released by acquiring it: a stuck EXCLUSIVE would
        // make this throw SQLITE_BUSY instead.
        const probe = new Database(`${dbPath}.migrate.lock`);
        try {
          probe.pragma('busy_timeout = 0');
          expect(() => probe.exec('BEGIN EXCLUSIVE')).not.toThrow();
          probe.exec('COMMIT');
        } finally {
          probe.close();
        }
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    },
    60_000,
  );
});
