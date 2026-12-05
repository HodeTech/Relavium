import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';

import { createClient } from './client.js';
import { createSessionStore } from './session-store.js';

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));
const oldInsert = `INSERT INTO session_costs
  (id, session_id, model, input_tokens, output_tokens, cost_microcents, call_count, created_at, updated_at)
  VALUES (?, 'legacy', 'fixture', 10, 2, 0, 1, 0, 0)`;

it('adds cache columns in place, keeps old writers working, and folds known counts', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'relavium-migration-0024-'));
  const client = createClient(join(temporary, 'history.db'));
  try {
    const oldMigrations = join(temporary, 'previous');
    mkdirSync(join(oldMigrations, 'meta'), { recursive: true });
    const metadata = readMigrationFiles({ migrationsFolder });
    const names = readdirSync(migrationsFolder)
      .filter((name) => /^\d{4}_.*\.sql$/u.test(name))
      .sort()
      .slice(0, 24);
    expect(names.at(-1)).toMatch(/^0023_/u);
    for (const name of names) copyFileSync(join(migrationsFolder, name), join(oldMigrations, name));
    writeFileSync(
      join(oldMigrations, 'meta/_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'sqlite',
        entries: names.map((name, idx) => ({
          idx,
          version: '6',
          when: metadata[idx]?.folderMillis,
          tag: name.slice(0, -4),
          breakpoints: true,
        })),
      }),
    );
    migrate(client.db, { migrationsFolder: oldMigrations });
    client.sqlite
      .prepare(
        `INSERT INTO agent_sessions
      (id, agent_slug, working_dir, fs_scope_tier, context_json, created_at, updated_at)
      VALUES ('legacy', 'chat', '/workspace', 'project', '{}', 0, 0)`,
      )
      .run();
    client.sqlite.prepare(oldInsert).run('legacy-row');

    const schema = () =>
      client.sqlite
        .prepare(
          `SELECT type, name, rootpage FROM sqlite_master
      WHERE tbl_name = 'session_costs' ORDER BY type, name`,
        )
        .all();
    const previous = schema();
    expect(previous).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'trigger', name: 'session_costs_usage_insert' }),
        expect.objectContaining({ type: 'trigger', name: 'session_costs_usage_update' }),
        expect.objectContaining({ type: 'trigger', name: 'session_costs_usage_delete' }),
      ]),
    );
    migrate(client.db, { migrationsFolder });
    expect(schema()).toEqual(previous);

    const store = createSessionStore(client.db);
    expect(store.loadSessionCosts('legacy')).toEqual([
      expect.objectContaining({
        inputTokens: 10,
        outputTokens: 2,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      }),
    ]);
    client.sqlite.prepare(oldInsert.replace("'fixture'", "'old-writer'")).run('old-writer-row');
    const cost = {
      sessionId: 'legacy',
      model: 'fixture',
      inputTokens: 3,
      outputTokens: 1,
      costMicrocents: 9,
      priced: true,
      ts: 1,
    };
    expect(
      store.recordSessionCost({
        ...cost,
        id: 'new-cache',
        cacheReadTokens: 20,
        cacheWriteTokens: 6,
      }),
    ).toBe(true);
    expect(store.recordSessionCost({ ...cost, id: 'new-usage' })).toBe(true);
    expect(store.loadSessionCosts('legacy')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          model: 'fixture',
          inputTokens: 16,
          outputTokens: 4,
          cacheReadTokens: 20,
          cacheWriteTokens: 6,
          costMicrocents: 18,
        }),
        expect.objectContaining({ model: 'old-writer', cacheReadTokens: 0, cacheWriteTokens: 0 }),
      ]),
    );
    expect(
      client.sqlite
        .prepare('SELECT total_cost_microcents AS total FROM agent_sessions WHERE id = ?')
        .get('legacy'),
    ).toEqual({ total: 18 });
  } finally {
    client.sqlite.close();
    rmSync(temporary, { recursive: true, force: true });
  }
});

it('marks an overflowing cache total without changing the other counters or money', () => {
  const client = createClient(':memory:');
  try {
    migrate(client.db, { migrationsFolder });
    client.sqlite
      .prepare(
        `INSERT INTO agent_sessions
      (id, agent_slug, working_dir, fs_scope_tier, context_json, created_at, updated_at)
      VALUES ('fixture', 'chat', '/workspace', 'project', '{}', 0, 0)`,
      )
      .run();
    const store = createSessionStore(client.db);
    const cost = {
      sessionId: 'fixture',
      model: 'fixture',
      inputTokens: 3,
      outputTokens: 1,
      costMicrocents: 9,
      priced: true,
      ts: 1,
    };
    const max = Number.MAX_SAFE_INTEGER;
    expect(
      store.recordSessionCost({
        ...cost,
        id: 'first',
        cacheReadTokens: max - 2,
        cacheWriteTokens: 1,
      }),
    ).toBe(true);
    expect(
      store.recordSessionCost({ ...cost, id: 'exact', cacheReadTokens: 2, cacheWriteTokens: 1 }),
    ).toBe(true);
    expect(store.loadSessionCosts('fixture')).toEqual([
      expect.objectContaining({ cacheReadTokens: max, cacheWriteTokens: 2 }),
    ]);
    expect(store.recordSessionCost({ ...cost, id: 'overflow', cacheReadTokens: 3 })).toBe(true);
    expect(
      store.recordSessionCost({ ...cost, id: 'later', cacheReadTokens: 1, cacheWriteTokens: 2 }),
    ).toBe(true);
    expect(store.loadSessionCosts('fixture')).toEqual([
      expect.objectContaining({
        inputTokens: 12,
        outputTokens: 4,
        cacheReadTokens: max + 1,
        cacheWriteTokens: 4,
        callCount: 4,
        costMicrocents: 36,
      }),
    ]);
    expect(
      client.sqlite
        .prepare(
          `SELECT CAST(cache_read_tokens AS TEXT) AS value,
      typeof(cache_read_tokens) AS storage FROM session_costs`,
        )
        .get(),
    ).toEqual({
      value: '9007199254740992',
      storage: 'integer',
    });
    expect(
      client.sqlite.prepare('SELECT total_cost_microcents AS total FROM agent_sessions').get(),
    ).toEqual({ total: 36 });
  } finally {
    client.sqlite.close();
  }
});
