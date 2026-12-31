import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { migrateThrough } from '../test-support/migrate-through.js';
import { createClient, runMigrations } from './client.js';
import { comparisonContinuity } from './run-history-store.js';

it('retries interrupted 0075 without inventing predecessors for old stream gaps', () => {
  const directory = mkdtempSync(join(tmpdir(), 'history-upgrade-'));
  const dbPath = join(directory, 'history.db');
  const { db, sqlite } = createClient(dbPath);
  try {
    migrateThrough(db, '0074_review_inspection');
    sqlite.exec(`
      INSERT INTO workflows(id,name,slug,definition,created_at,updated_at) VALUES('w','Demo','demo','{}',1,1);
      INSERT INTO runs(id,workflow_id,workflow_definition_snapshot,project_root,status,input_json,created_at,updated_at)
        VALUES ('run','w','{}','/project','completed','{}',1,1), ('gap','w','{}','/project','completed','{}',1,1);
    `);
    const insert = sqlite.prepare(
      'INSERT INTO run_events(id,run_id,seq,event_type,ts) VALUES(?,?,?,?,1)',
    );
    const seed = sqlite.transaction((id: string, skip: number) =>
      Array.from({ length: 1003 }, (_, i) => {
        const seq = i < 1000 ? i : i + skip;
        const type = i === 0 ? 'run:started' : i === 1002 ? 'run:completed' : 'node:started';
        insert.run(id + i, id, seq, type);
        return { seq, type };
      }),
    );
    const full = seed('run', 0),
      gap = seed('gap', 1);
    const inspect = sqlite.transaction(() => {
      expect(comparisonContinuity(db, 'run', full)).toEqual({ jumps: 0 });
      expect(comparisonContinuity(db, 'gap', gap)).toBeUndefined();
      expect(comparisonContinuity(db, 'run', full.slice(0, -1))).toBeUndefined();
    });
    expect(comparisonContinuity(db, 'run', full)).toBeUndefined();
    inspect();
    const journal = () =>
      sqlite.prepare('SELECT * FROM __drizzle_migrations ORDER BY created_at').all();
    const before = journal();
    expect(() =>
      migrateThrough(db, '0075_checked_event_predecessor', 'interrupt-last-step'),
    ).toThrow(/interrupted_upgrade/u);
    expect(journal()).toEqual(before);
    expect(() => sqlite.prepare('SELECT checked_previous_seq FROM run_events')).toThrow(
      /no such column/u,
    );
    inspect();
    runMigrations(db, { dbPath });
    const after = journal();
    expect(after.length).toBeGreaterThan(before.length);
    runMigrations(db, { dbPath });
    expect(journal()).toEqual(after);
    expect(
      sqlite
        .prepare('SELECT count(*) AS total, count(checked_previous_seq) AS linked FROM run_events')
        .get(),
    ).toEqual({ total: 2006, linked: 0 });
    inspect();
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    sqlite.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
