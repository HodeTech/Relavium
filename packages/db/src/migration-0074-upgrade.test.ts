import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { it, expect } from 'vitest';
import { createClient, runMigrations } from './client.js';
import { createSessionArtifactStore } from './session-artifacts.js';
import { createSessionUsageStore } from './session-usage-store.js';
import { createSessionReviewStore } from './session-review.js';

it('rolls back an interrupted 0074, retains a reader 1 set and permits a compatible retry', () => {
  const directory = mkdtempSync(join(tmpdir(), 'review-upgrade-'));
  const dbPath = join(directory, 'history.db');
  const previous = join(directory, 'migration');
  const client = createClient(dbPath);
  try {
    mkdirSync(join(previous, 'meta'), { recursive: true });
    const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));
    const files = readdirSync(migrationsFolder)
      .filter((name) => /^\d{4}_.*\.sql$/u.test(name))
      .sort()
      .slice(0, 75);
    const batch = readMigrationFiles({ migrationsFolder });
    const next = files[74];
    if (next !== '0074_review_inspection.sql') throw Error('Missing 0074');
    const journal = (count: number) =>
      writeFileSync(
        join(previous, 'meta', '_journal.json'),
        JSON.stringify({
          version: '7',
          dialect: 'sqlite',
          entries: files.slice(0, count).map((name, idx) => ({
            idx,
            version: '6',
            when: batch[idx]?.folderMillis,
            tag: name.slice(0, -4),
            breakpoints: true,
          })),
        }),
      );
    for (const name of files.slice(0, 74))
      copyFileSync(join(migrationsFolder, name), join(previous, name));
    journal(74);
    migrate(client.db, { migrationsFolder: previous });
    createSessionUsageStore(client.db).createFreshSession({
      id: 's',
      agentSlug: 'chat',
      context: { workingDir: '/project', fsScopeTier: 'project' },
      createdAt: '2026-12-30T00:00:00.000Z',
    });
    const old = createSessionArtifactStore(client.db, () => 10);
    const key = old.create('s', 'a'.repeat(64), 1, 500).key;
    const source = readFileSync(join(migrationsFolder, next), 'utf8');
    writeFileSync(
      join(previous, next),
      source + '\n--> statement-breakpoint\nSELECT * FROM interrupted_upgrade;',
    );
    journal(75);
    expect(() => migrate(client.db, { migrationsFolder: previous })).toThrow(
      /interrupted_upgrade/u,
    );
    expect(
      client.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE name LIKE 'session_review_%'")
        .all(),
    ).toEqual([]);
    expect(old.inspect(key).items).toHaveLength(1);
    runMigrations(client.db, { dbPath });
    const store = createSessionReviewStore(client.db, () => 10);
    const writer = store.create(
      { sessionId: 's', project: 'a'.repeat(64), recipient: 'b'.repeat(64) },
      'c'.repeat(64),
      [{ requirement: 'row', allowance: 2048 }],
      1000,
    );
    expect(() => old.inspect(writer.key)).toThrow();
    expect(old.inspect(key).items).toHaveLength(1);
    runMigrations(client.db, { dbPath });
    expect(store.inspect(writer.key).items[0]?.state).toBe('unstarted');
    expect(client.sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    client.sqlite.close();
    rmSync(directory, { recursive: true, force: true });
  }
}, 30000);
