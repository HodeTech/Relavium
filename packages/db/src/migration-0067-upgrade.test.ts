import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';

import { createClient, runMigrations } from './client.js';
import { createSessionUsageStore } from './session-usage-store.js';
import { createSessionStore } from './session-store.js';
const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

it('preserves unlabelled historical charges and pending receipts through migration 0067', () => {
  const root = mkdtempSync(join(tmpdir(), 'relavium-migration-0067-'));
  const dbPath = join(root, 'history.db');
  const client = createClient(dbPath);

  try {
    const previous = join(root, 'before-migration');
    mkdirSync(join(previous, 'meta'), { recursive: true });
    const migrations = readMigrationFiles({ migrationsFolder });
    const names = readdirSync(migrationsFolder)
      .filter((name) => /^\d{4}_.*\.sql$/u.test(name))
      .sort()
      .slice(0, 67);
    expect(names.at(-1)).toMatch(/^0066_/u);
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

    const usage = createSessionUsageStore(client.db);
    usage.createFreshSession({
      id: 'r',
      agentSlug: 'chat',
      context: { workingDir: '/project', fsScopeTier: 'project' },
      createdAt: '2026-12-30T00:00:00.000Z',
    });
    const begin = () =>
      usage.beginInvocation({
        sessionId: 'r',
        model: 'example',
        producerId: 'p',
        dispatchId: 'd',
        round: 1,
        chainAttempt: 1,
      });
    const costs = createSessionStore(client.db);
    costs.recordSessionCost({
      id: 'c',
      sessionId: 'r',
      model: 'example',
      inputTokens: 1,
      outputTokens: 2,
      costMicrocents: 7,
      priced: true,
      ts: 1,
      usageReceipt: begin(),
    });
    begin();
    const before = costs.loadSessionCostBreakdown('r');
    const pending = () => client.sqlite.prepare('SELECT * FROM session_usage_invocations').all();
    const outstanding = pending();
    expect(outstanding).toHaveLength(1);
    for (let pass = 0; pass < 2; pass++) {
      runMigrations(client.db, { dbPath });
      expect(costs.loadSessionCostBreakdown('r')).toEqual(before);
      expect(pending()).toEqual(outstanding);
      expect(usage.loadChildCosts({ sessionId: 'r' })).toEqual({ rows: [], more: false });
      expect(client.sqlite.pragma('foreign_key_check')).toEqual([]);
    }
  } finally {
    client.sqlite.close();
    rmSync(root, { recursive: true, force: true });
  }
});
