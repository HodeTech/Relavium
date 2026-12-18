import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';

import { createClient, runMigrations } from './client.js';
import { createChatNameStore } from './chat-name-store.js';
import { createSessionStore } from './session-store.js';
const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

it('rolls back incomplete name storage and safely reopens pre-0062 history twice', () => {
  const root = mkdtempSync(join(tmpdir(), 'relavium-migration-0062-'));
  const dbPath = join(root, 'history.db');
  const client = createClient(dbPath);
  const state =
    'SELECT id,title,updated_at,usage_mutation_revision,usage_ack_revision FROM agent_sessions ORDER BY id';
  try {
    const previous = join(root, 'before-migration');
    mkdirSync(join(previous, 'meta'), { recursive: true });
    const migrations = readMigrationFiles({ migrationsFolder });
    const names = readdirSync(migrationsFolder)
      .filter((name) => /^\d{4}_.*\.sql$/u.test(name))
      .sort()
      .slice(0, 62);
    expect(names.at(-1)).toMatch(/^0061_/u);
    for (const name of names) copyFileSync(join(migrationsFolder, name), join(previous, name));
    writeFileSync(
      join(previous, 'meta/_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'sqlite',
        entries: names.map((name, idx) => ({
          idx,
          version: '6',
          when: migrations[idx]?.folderMillis,
          tag: name.slice(0, -4),
          breakpoints: true,
        })),
      }),
    );
    migrate(client.db, { migrationsFolder: previous });

    const insert = client.sqlite.prepare(
      'INSERT INTO agent_sessions (id,agent_slug,working_dir,fs_scope_tier,context_json,created_at,updated_at,title,usage_mutation_revision,usage_ack_revision) ' +
        "VALUES (?, 'chat', '/workspace', 'project', ?, 0, 700, ?, 4, 3)",
    );
    const context = JSON.stringify({ workingDir: '/workspace', fsScopeTier: 'project' });
    insert.run('first', context, 'Legacy marker');
    insert.run('second', context, null);
    const before = client.sqlite.prepare(state).all();
    // Conflict on the final DDL statement, after the data copy.
    client.sqlite.exec(
      'CREATE TRIGGER session_seed_fixed BEFORE DELETE ON agent_sessions BEGIN SELECT 1; END',
    );
    expect(() => runMigrations(client.db, { dbPath })).toThrow();
    expect(client.sqlite.inTransaction).toBe(false);
    client.sqlite.close();
    const recovered = createClient(dbPath);
    try {
      expect(
        recovered.sqlite
          .prepare("SELECT name FROM sqlite_master WHERE name IN ('session_names','chat_removals')")
          .all(),
      ).toEqual([]);
      expect(recovered.sqlite.prepare(state).all()).toEqual(before);
      recovered.sqlite.exec('DROP TRIGGER session_seed_fixed');
      runMigrations(recovered.db, { dbPath });
      runMigrations(recovered.db, { dbPath });
      expect(recovered.sqlite.prepare(state).all()).toEqual(before);
      const names = createChatNameStore(recovered.db);
      for (const id of ['first', 'second']) {
        const row = names.read(id, '/workspace');
        expect(row).toMatchObject({ seed: 'legacy', source: 'none', revision: 0 });
        expect(row?.hidden === true).toBe(id === 'first');
        expect(row?.title).toBeUndefined();
      }
      const rows = createSessionStore(recovered.db).listSessions();
      expect(rows).toHaveLength(2);
      expect(rows.every((row) => row.title === undefined)).toBe(true);
      expect(recovered.sqlite.pragma('foreign_key_check')).toEqual([]);
    } finally {
      recovered.sqlite.close();
    }
  } finally {
    if (client.sqlite.open) client.sqlite.close();
    rmSync(root, { recursive: true, force: true });
  }
});
