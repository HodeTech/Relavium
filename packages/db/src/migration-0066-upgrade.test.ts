import { fileURLToPath } from 'node:url';

import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';

import { createClient, runMigrations } from './client.js';

it('upgrades a mixed-writer 0065 atomically while preserving title owners and their generation', () => {
  const { sqlite } = createClient();
  try {
    const migrations = readMigrationFiles({
      migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
    });
    const apply = (index: number) => {
      const migration = migrations[index];
      if (!migration) throw new Error('Missing fixture migration');
      for (const statement of migration.sql) sqlite.exec(statement);
    };
    sqlite.transaction(() => {
      for (let index = 0; index < 66; index++) apply(index);
    })();
    sqlite.exec(`INSERT INTO agent_sessions(id,agent_slug,created_at,updated_at)
      VALUES ('s','chat',1,2), ('other','chat',1,2);
      INSERT INTO session_names(session_id, seed, title_generation) VALUES ('s','pending','');
      UPDATE agent_sessions SET title='Earlier choice' WHERE id='s';`);
    const snapshot = () =>
      sqlite
        .prepare(
          "SELECT a.rowid, a.*, n.* FROM agent_sessions a JOIN session_names n ON a.id=n.session_id WHERE a.id='s'",
        )
        .get();
    const before = snapshot();
    const upgrade = sqlite.transaction(() => apply(66));
    sqlite.exec(
      'CREATE TRIGGER session_title_usage_bounds_update BEFORE DELETE ON agent_sessions BEGIN SELECT 1; END',
    );
    expect(upgrade).toThrow(/already exists/);
    expect(sqlite.inTransaction).toBe(false);
    expect(
      sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE name='session_pending_title_fixed'").get(),
    ).toBeUndefined();
    expect(snapshot()).toEqual(before);
    sqlite.exec('DROP TRIGGER session_title_usage_bounds_update');
    upgrade();
    expect(snapshot()).toEqual(before);
    expect(() => sqlite.exec("UPDATE agent_sessions SET title='Next' WHERE id='s'")).toThrow(
      'already fixed',
    );
    sqlite.pragma('recursive_triggers = OFF');
    for (const mutation of [
      'UPDATE session_names SET title_generation=NULL',
      "UPDATE session_names SET session_id='other'",
      "DELETE FROM session_names WHERE session_id='s'",
      "INSERT OR REPLACE INTO session_names(session_id) VALUES ('s')",
    ])
      expect(() => sqlite.exec(mutation)).toThrow('Title creation scope is fixed');
    expect(snapshot()).toEqual(before);
    sqlite.exec("DELETE FROM agent_sessions WHERE id='s'");
    expect(sqlite.prepare('SELECT 1 FROM session_names').get()).toBeUndefined();
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    sqlite.close();
  }
});

it('bounds receipt bytes on insert and update and rejects embedded NULs and binary fields', () => {
  const { db, sqlite } = createClient();
  try {
    runMigrations(db);
    sqlite.exec(
      "INSERT INTO agent_sessions(id,agent_slug,created_at,updated_at) VALUES ('s','chat',1,2)",
    );
    const insert = sqlite.prepare(`INSERT INTO session_title_usage
        (session_id,purpose,state,revision,invocation,attempt_id,started_at,charged_at)
      VALUES ('s','automatic','pending',0,?,?,?,?)`);
    const update = sqlite.prepare(`UPDATE session_title_usage
      SET invocation=?,attempt_id=?,started_at=?,charged_at=?`);
    const accepted = ['{"a":"' + 'x'.repeat(4088) + '"}', 'a'.repeat(64), 's'.repeat(64), null];
    const invalid = [
      [JSON.stringify({ a: '字'.repeat(1400) }), 'id', 'start', null],
      ['{}', 'id', 'start', ''],
      ['{}', 'id', 's'.repeat(65), null],
      ['{}', 'i'.repeat(65), 'start', null],
      ['{}', 'id', 'start', 'end\0x'],
      ['{}', 'id', Buffer.from('start'), null],
      ['{}', Buffer.from('id'), 'start', null],
      ['{}', 'id', 'start', Buffer.from('end')],
    ];
    for (const values of invalid)
      expect(() => insert.run(...values)).toThrow('invalid_session_title_usage_shape');
    insert.run(...accepted);
    for (const values of invalid)
      expect(() => update.run(...values)).toThrow('invalid_session_title_usage_shape');
    expect(update.run('{}', 'id', 'start', 'end').changes).toBe(1);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    sqlite.close();
  }
});
