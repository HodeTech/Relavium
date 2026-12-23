import { fileURLToPath } from 'node:url';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';

import journal from '../drizzle/meta/_journal.json' with { type: 'json' };
import { createClient } from './client.js';
import { migrations } from './migration-stamp.js';

it('pins every predecessor cutoff to its immutable journal identity', () => {
  expect(Object.isFrozen(migrations)).toBe(true);
  for (const [tag, when] of Object.entries(migrations)) {
    expect(journal.entries.filter((entry) => entry.tag === tag)).toEqual([
      expect.objectContaining({ when }),
    ]);
  }
});

it('executes every migration fragment with SQLite, including trigger bodies', () => {
  const batch = readMigrationFiles({
    migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
  });
  expect(batch).toHaveLength(journal.entries.length);
  const { sqlite } = createClient();
  try {
    sqlite.transaction(() => {
      let previous = -1;
      for (const [index, migration] of batch.entries()) {
        const entry = journal.entries[index];
        expect(entry?.idx).toBe(index);
        expect(migration.folderMillis).toBeGreaterThan(previous);
        previous = migration.folderMillis;
        for (const [part, statement] of migration.sql.entries()) {
          // prepare rejects whitespace, bare semicolons and comment-only fragments.
          expect(
            () => sqlite.prepare(statement).run(),
            `${entry?.tag} fragment ${part + 1}`,
          ).not.toThrow();
        }
      }
    })();
  } finally {
    sqlite.close();
  }
});
