import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, createSessionReviewStore, runMigrations } from '@relavium/db';
import { expect, it } from 'vitest';
import { recoveryHistory } from './review-recovery.js';

const worker = fileURLToPath(new URL('./fixtures/review-interruption.mjs', import.meta.url));
it.each([
  ['created', 0, 0, 0],
  ['assigned', 185, 186, 185],
  ['invoked', 185, 186, 185],
  ['charged', 185, 186, 186],
  ['capturing', 185, 186, 186],
  ['captured', 186, 186, 186],
  ['removing', 186, 186, 186],
  ['removed', 184, 186, 186],
] as const)(
  'reopens twice after terminating the review writer at %s',
  (cut, supported, attempts, paid) => {
    const cost = (paid * (paid + 1)) / 2;
    const dir = mkdtempSync(join(tmpdir(), 'review-interruption-'));
    const path = join(dir, 'history.db');
    try {
      const outcome = spawnSync(process.execPath, [worker, path, cut], {
        encoding: 'utf8',
        timeout: 30000,
        killSignal: 'SIGKILL',
      });
      expect(outcome.error).toBeUndefined();
      expect(outcome.stdout, outcome.stderr).toBe(cut);
      if (process.platform !== 'win32') expect(outcome.signal).toBe('SIGKILL');
      else expect(outcome.status).not.toBe(0);
      for (let pass = 0; pass < 2; pass++) {
        const client = createClient(path);
        try {
          runMigrations(client.db, { dbPath: path });
          let time = 101;
          let allowed = true;
          const access = {
            sessionId: 'review',
            project: 'a'.repeat(64),
            recipient: 'b'.repeat(64),
            permits: () => allowed,
            current: () => true,
            now: () => time,
          };
          const reader = recoveryHistory(client.db, access);
          const [entry] = reader.list();
          if (!entry) throw Error('Missing review');
          const { key } = entry;
          const view = reader.inspect(key);
          expect(view).toMatchObject({ attempts, cost, uncertain: attempts - paid });
          expect(view.report).toMatchObject({
            complete: false,
            supported,
            observations: supported * 5,
          });
          expect(view.report.results.map((row) => row.state)).toEqual(
            Array.from({ length: 200 }, (_, i) => {
              if (i >= attempts) return 'unstarted';
              if (cut === 'removed' && (i === 1 || i === 2)) return 'withdrawn';
              if (i === 185 && supported === 185) return 'pending';
              return 'supported';
            }),
          );
          if (cut === 'captured' && pass === 1) {
            allowed = false;
            expect(view.evidence(186)).toBeUndefined();
            expect(reader.inspect(key).report.results[185]?.state).toBe('withheld');
            allowed = true;
            client.sqlite.exec("UPDATE session_artifacts SET payload='damaged' WHERE position=186");
            const damaged = reader.inspect(key);
            expect(damaged.report.results[185]?.state).toBe('lost');
            expect(damaged.report.supported).toBe(185);
            expect(damaged.cost).toBe(cost);
          }
          time = 50000;
          expect(reader.list()).toEqual([]);
          expect(() => reader.inspect(key)).toThrow();
          const charges = createSessionReviewStore(client.db, access.now).usage(
            access.sessionId,
            key.operation,
          );
          expect(
            charges.map((r) => [
              r.position,
              r.childRunId,
              r.attempt,
              r.revision,
              r.assignment,
              r.usage?.costMicrocents ?? 0,
            ]),
          ).toEqual(
            Array.from({ length: attempts }, (_, i) => [
              i + 1,
              'child' + (i + 1),
              i + 1,
              1,
              1,
              i < paid ? i + 1 : 0,
            ]),
          );
          expect(charges.reduce((n, r) => n + (r.usage?.costMicrocents ?? 0), 0)).toBe(cost);
        } finally {
          client.sqlite.close();
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  45000,
);
