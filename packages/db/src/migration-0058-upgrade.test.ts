import { fileURLToPath } from 'node:url';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';
import { createClient } from './client.js';

it('rebuilds route approvals only when all binding revisions and mutations can be restored', () => {
  const { sqlite } = createClient();
  try {
    const migrations = readMigrationFiles({
      migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
    });
    const capacity = migrations[58];
    if (!capacity) throw new Error('Missing migration 0058');
    sqlite.transaction(() => {
      for (const migration of migrations.slice(0, 58))
        for (const statement of migration.sql) sqlite.exec(statement);
    })();
    sqlite.exec(`
      INSERT INTO provider_definition_drafts (provider_id,schema_version,revision,definition_json,definition_sha256,created_at)
        VALUES ('example-ai',1,1,'{}',hex(zeroblob(32)),1),
               ('second-ai',1,1,'{}',hex(zeroblob(32)),1);
      INSERT INTO provider_route_approvals VALUES
        ('example-ai','default',1,1,hex(zeroblob(32)),hex(zeroblob(32)),'{}',1),
        ('example-ai','other',1,1,hex(zeroblob(32)),hex(zeroblob(32)),'{}',1),
        ('second-ai','default',1,1,hex(zeroblob(32)),hex(zeroblob(32)),'{}',1);
      INSERT INTO provider_route_bindings VALUES
        ('example-ai','default',1,1,'keychain','old',1,2,NULL,'registry'),
        ('example-ai','default',2,1,'environment',NULL,2,NULL,NULL,NULL),
        ('example-ai','other',1,1,'environment',NULL,1,NULL,NULL,NULL),
        ('second-ai','default',1,1,'environment',NULL,1,NULL,NULL,NULL);
      INSERT INTO provider_mutations VALUES
        ('previous','example-ai','default',1,1,1,'cleanup',1,'registry'),
        ('current','example-ai','default',1,2,1,'writing',2,NULL);
    `);
    const snapshot = () => [
      sqlite
        .prepare('SELECT * FROM provider_route_approvals ORDER BY provider_id, route_id, revision')
        .all(),
      sqlite
        .prepare('SELECT * FROM provider_route_bindings ORDER BY provider_id, route_id, revision')
        .all(),
      sqlite.prepare('SELECT * FROM provider_mutations ORDER BY id').all(),
    ];
    const upgrade = sqlite.transaction((omit?: 'binding' | 'mutation') => {
      for (const statement of capacity.sql) {
        sqlite.exec(statement);
        // Simulate a partial copy. The unsaved child must keep the parent from being dropped.
        if (omit === 'binding' && statement.includes('CREATE TEMP TABLE saved_provider_bindings'))
          sqlite.exec(`DELETE FROM temp.saved_provider_bindings
            WHERE provider_id = 'example-ai' AND route_id = 'default' AND revision = 1`);
        if (omit === 'mutation' && statement.includes('CREATE TEMP TABLE saved_provider_mutations'))
          sqlite.exec("DELETE FROM temp.saved_provider_mutations WHERE id = 'current'");
      }
    });
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    const before = snapshot();
    for (const omit of ['binding', 'mutation'] as const) {
      expect(() => upgrade(omit)).toThrow('FOREIGN KEY constraint failed');
      expect(snapshot()).toEqual(before);
    }
    upgrade();
    expect(snapshot()).toEqual(before);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    sqlite.close();
  }
});
