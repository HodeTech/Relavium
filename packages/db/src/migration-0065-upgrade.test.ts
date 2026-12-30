import { fileURLToPath } from 'node:url';

import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';

import { createChatHistoryStore } from './chat-history-store.js';
import { HistoryArchiveError } from './history-archive-store.js';
import { createChatNameStore } from './chat-name-store.js';
import { createClient, runMigrations } from './client.js';
import { assertSessionUsageColumnInventory } from './fixtures/session-usage-column-inventory.js';
import { createSessionStore } from './session-store.js';

const migrations = readMigrationFiles({
  migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
});

it('upgrades 0064 atomically without rewriting titles or granting title coverage to predecessor owners', () => {
  const { db, sqlite } = createClient();
  try {
    function apply(index: number) {
      const migration = migrations[index];
      if (!migration) throw new Error('Missing fixture migration');
      for (const statement of migration.sql) sqlite.exec(statement);
    }
    sqlite.transaction(() => {
      for (let i = 0; i < 65; i++) apply(i);
    })();
    const upgrade = sqlite.transaction(() => apply(65));
    const addOwner = sqlite.prepare(`INSERT INTO agent_sessions
      (id, agent_slug, working_dir, context_json, title, created_at, updated_at)
      VALUES (?, 'chat','/work','{"workingDir":"/work","fsScopeTier":"sandboxed"}',?,1,2)`);
    addOwner.run('prior', 'Clipped text');
    addOwner.run('edited', null);
    addOwner.run('damaged-generation', null);
    addOwner.run('legacy-model', null);
    sqlite.exec(
      "INSERT INTO session_names(session_id,seed,source,revision,value,comparison) VALUES ('legacy-model','legacy','model',1,'Old','Old')",
    );
    sqlite.exec(`INSERT INTO session_names(session_id,seed,source,revision,value,comparison)
      VALUES ('edited','fixed','user',1,'Keep','Keep');
      INSERT INTO session_names(session_id,title_generation) VALUES ('damaged-generation','broken')`);
    const addGrant = sqlite.prepare(`INSERT INTO route_unpriced_grants
      (grant_sha256, invocation_id, route_key, provider, route, model, max_input_tokens, max_output_tokens,
        expires_at, claimed_at, status, owner_scope_sha256, run_node_id)
      VALUES (?, 'invoked', ?, 'provider', 'default', 'model', 5, 6, 8, 7, 'uncertain', ?, 'read')`);
    addGrant.run('a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64));
    const snapshot = () => sqlite.prepare('SELECT rowid,* FROM agent_sessions ORDER BY id').all();
    const prior = snapshot();
    sqlite.exec(
      'CREATE TRIGGER route_unpriced_grants_shape_update BEFORE DELETE ON agent_sessions BEGIN SELECT 1; END',
    );
    expect(upgrade).toThrow(/already exists/);
    expect(sqlite.inTransaction).toBe(false);
    expect(
      sqlite.prepare("SELECT 1 FROM session_names WHERE session_id='prior'").get(),
    ).toBeUndefined();
    expect(
      sqlite
        .prepare(
          "SELECT 1 FROM pragma_table_info('route_unpriced_grants') WHERE name='parent_session_scope_sha256'",
        )
        .get(),
    ).toBeUndefined();
    expect(snapshot()).toEqual(prior);
    sqlite.exec('DROP TRIGGER route_unpriced_grants_shape_update');
    upgrade();
    expect(snapshot()).toEqual(prior);
    const names = createChatNameStore(db);
    expect(names.read('edited', '/work')).toMatchObject({
      title: 'Keep',
      revision: 1,
      source: 'user',
    });
    expect(names.read('prior', '/work')).toMatchObject({
      seed: 'legacy',
      source: 'none',
      hidden: true,
    });
    expect(sqlite.prepare("SELECT seed FROM session_names WHERE session_id='prior'").get()).toEqual(
      { seed: 'legacy' },
    );
    const sessions = createSessionStore(db);
    const malformed = sessions.listSessions().find((row) => row.id === 'legacy-model');
    expect(malformed).toBeDefined();
    expect(malformed?.title).toBeUndefined();
    for (const id of ['prior', 'damaged-generation']) {
      expect(
        sessions.loadSessionCostBreakdown(id, { includeTitles: true }).titles?.fromCreation,
      ).toBe(false);
    }
    addOwner.run('later', null);
    addGrant.run('d'.repeat(64), 'b'.repeat(64), 'e'.repeat(64));
    expect(names.read('later', '/work')).toMatchObject({
      seed: 'legacy',
      source: 'none',
      hidden: false,
    });
    expect(
      sqlite
        .prepare(
          "SELECT count(*) AS n FROM route_unpriced_grants WHERE parent_session_scope_sha256 IS NULL AND status='uncertain'",
        )
        .get(),
    ).toEqual({ n: 2 });
    expect(() =>
      sqlite.exec("UPDATE route_unpriced_grants SET parent_session_scope_sha256='bad'"),
    ).toThrow('invalid_route_unpriced_grants_shape');
    expect(() => assertSessionUsageColumnInventory(sqlite)).not.toThrow();
    // Verify the 0065 boundary above, then open the current maintenance
    // reader against the full schema, including pending private deliveries.
    sqlite.transaction(() => {
      for (let i = 66; i < migrations.length; i++) apply(i);
    })();
    const maintenance = createChatHistoryStore(db, '/work', {
      uuid: () => 'unused',
      now: () => 3,
      heldSessions: () => new Set(),
      writerHeld: () => false,
    });
    expect(() => maintenance.list('move')).toThrow(HistoryArchiveError);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    sqlite.close();
  }
});

it('rejects impossible names, fractional counters, malformed JSON and invalid removal timestamps at the SQL boundary', () => {
  const { db, sqlite } = createClient();
  try {
    runMigrations(db);
    sqlite.exec(
      `INSERT INTO agent_sessions(id,agent_slug,created_at,updated_at) VALUES ('s','chat',1,2)`,
    );
    const name =
      sqlite.prepare(`INSERT INTO session_names(session_id,seed,source,revision,value,comparison,title_generation)
      VALUES ('s',?,?,?,?,?,?)`);
    for (const args of [
      ['pending', 'local', 1, 'X', 'X', null],
      ['legacy', 'model', 1, 'X', 'X', null],
      ['fixed', 'user', 1.5, 'X', 'X', null],
      ['fixed', 'user', 1, '字'.repeat(180), 'X', null],
      ['fixed', 'user', 1, 'X', 'X', 'not-a-generation'],
    ])
      expect(() => name.run(...args)).toThrow('invalid_session_names_shape');
    name.run('pending', 'user', 1, 'X', 'X', '');
    expect(() => sqlite.exec('UPDATE session_names SET revision=1.25')).toThrow(
      'invalid_session_names_shape',
    );
    expect(() => sqlite.exec("INSERT INTO title_activations VALUES ('operator','[1]')")).toThrow(
      'invalid_title_activations_shape',
    );
    const usage =
      sqlite.prepare(`INSERT INTO session_title_usage(session_id,purpose,attempt_id,invocation,state,revision,input,started_at)
      VALUES ('s','automatic','attempt',?,'pending',0,?,'start')`);
    expect(() => usage.run('broken', 0)).toThrow('invalid_session_title_usage_shape');
    expect(() => usage.run('{}', 1.5)).toThrow('invalid_session_title_usage_shape');
    usage.run('{}', 1);
    for (const field of ['input', 'output', 'calls', 'unknown', 'cost_microcents', 'revision']) {
      expect(() => sqlite.exec('UPDATE session_title_usage SET ' + field + '=0.5')).toThrow(
        'invalid_session_title_usage_shape',
      );
    }
    for (const table of ['chat_removals', 'run_removals']) {
      const insert = sqlite.prepare('INSERT INTO ' + table + " VALUES ('s','op','/work',?)");
      for (const time of ['abc', 0, 1.5, 9007199254740992]) {
        expect(() => insert.run(time)).toThrow('invalid_' + table + '_shape');
      }
    }
    const activity = sqlite.prepare(
      `INSERT INTO removed_session_activity VALUES ('a','s','worker','task','closed',?,1,2,'/work','op',?)`,
    );
    expect(() => activity.run('bad', 3)).toThrow('invalid_removed_session_activity_shape');
    expect(() => activity.run('{}', 'abc')).toThrow('invalid_removed_session_activity_shape');
    activity.run('{}', 3);
    expect(() => sqlite.exec('UPDATE removed_session_activity SET removed_at=4.5')).toThrow(
      'invalid_removed_session_activity_shape',
    );
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    sqlite.close();
  }
});
