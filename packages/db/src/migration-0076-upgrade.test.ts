import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { migrateThrough } from '../test-support/migrate-through.js';
import { createClient, runMigrations } from './client.js';
it('rolls back both width columns on interrupted upgrade and can retry', () => {
  const directory = mkdtempSync(join(tmpdir(), 'width-upgrade-'));
  const dbPath = join(directory, 'history.db');
  const { db, sqlite } = createClient(dbPath);
  try {
    migrateThrough(db, '0075_checked_event_predecessor');
    const columns = () =>
      sqlite
        .prepare(
          "SELECT name FROM pragma_table_info('session_messages') WHERE name LIKE 'response_%' ORDER BY name",
        )
        .all();
    expect(columns()).toEqual([]);
    expect(() => migrateThrough(db, '0076_response_width', 'interrupt-last-step')).toThrow(
      /interrupted_upgrade/u,
    );
    expect(columns()).toEqual([]);
    runMigrations(db, { dbPath });
    runMigrations(db, { dbPath });
    expect(columns()).toEqual([{ name: 'response_allowed' }, { name: 'response_requested' }]);
  } finally {
    sqlite.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
