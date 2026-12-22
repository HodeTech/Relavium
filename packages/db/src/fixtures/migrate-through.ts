import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Db } from '../client.js';

const source = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Exercise the real predecessor journal. Undoing later DDL by hand silently omits new guards. */
export function migrateThrough(db: Db, lastTag: string): void {
  const journal: unknown = JSON.parse(readFileSync(join(source, 'meta/_journal.json'), 'utf8'));
  if (
    typeof journal !== 'object' ||
    !journal ||
    !('entries' in journal) ||
    !Array.isArray(journal.entries)
  )
    throw new Error('Invalid fixture migration journal.');
  const folder = mkdtempSync(join(tmpdir(), 'relavium-migration-prefix-'));
  try {
    const entries: unknown[] = [];
    const all: readonly unknown[] = journal.entries;
    for (const entry of all) {
      if (
        typeof entry !== 'object' ||
        !entry ||
        !('tag' in entry) ||
        typeof entry.tag !== 'string' ||
        !/^\d{4}_[a-z0-9_]+$/u.test(entry.tag)
      )
        throw new Error('Invalid fixture migration tag.');
      const file = entry.tag + '.sql';
      copyFileSync(join(source, file), join(folder, file));
      entries.push(entry);
      if (entry.tag === lastTag) {
        mkdirSync(join(folder, 'meta'));
        writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
        migrate(db, { migrationsFolder: folder });
        return;
      }
    }
    throw new Error('Missing predecessor migration.');
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}
