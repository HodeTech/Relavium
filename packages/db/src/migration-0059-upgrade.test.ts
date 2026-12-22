import { fileURLToPath } from 'node:url';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';
import { createClient } from './client.js';

const migrations = readMigrationFiles({
  migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
});

it('preserves earlier triggers, rowids, receipts and foreign keys on upgrade from 0058', () => {
  const { sqlite } = createClient();
  try {
    const apply = (index: number) => {
      const migration = migrations[index];
      if (!migration) throw new Error('Missing migration');
      for (const statement of migration.sql) sqlite.exec(statement);
    };
    sqlite.transaction(() => {
      for (let i = 0; i < 59; i++) apply(i);
    })();
    const upgrade = sqlite.transaction(() => apply(59));
    const triggers = () =>
      sqlite
        .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
        .all();
    const original = triggers();
    // Use the 0058 owner shape. The current writer also creates name
    // metadata in a table that does not exist at this boundary.
    sqlite.exec(`INSERT INTO agent_sessions
      (id, agent_slug, working_dir, context_json, created_at, updated_at)
      VALUES ('s', 'chat','/work','{"workingDir":"/work","fsScopeTier":"sandboxed"}',1797033600000,1797033600000)`);
    sqlite.exec(`
      INSERT INTO session_model_attempts VALUES ('s',1,'producer',1,0,'{}','a','complete',20,4,1,1);
      INSERT INTO session_model_attempts VALUES ('s',2,'producer',1,0,'{}','a','pending',NULL,NULL,NULL,NULL);
      INSERT INTO model_diagnostics(rowid,id,provider,model,route_key,billing,operation,binding_revision,status,started_at) VALUES
        (3,'old','p','a','r','priced','probe',1,'pending',20),
        (9,'new','p','a','r','priced','probe',1,'pending',10);
      INSERT INTO signed_catalog_receipts VALUES ('stable',hex(zeroblob(32)),1,1,1,'{}',hex(zeroblob(32)),1,2,1);
      INSERT INTO catalog_price_admissions VALUES ('stable','d',hex(zeroblob(32)),'r','price',1,1,NULL,'{}',NULL,1,0);
    `);
    const snapshot = () =>
      ['model_diagnostics', 'session_model_attempts', 'catalog_price_admissions'].map((table) =>
        sqlite.prepare('SELECT rowid,* FROM ' + table + ' ORDER BY rowid').all(),
      );

    // Corrupt legacy data must abort the whole migration instead of discarding a row.
    sqlite.exec('UPDATE catalog_price_admissions SET metered_built_in=2');
    const invalid = snapshot();
    expect(upgrade).toThrow('catalog_price_admission_flags');
    expect(snapshot()).toEqual(invalid);
    expect(triggers()).toEqual(original);
    sqlite.exec('UPDATE catalog_price_admissions SET metered_built_in=1');
    const before = snapshot();
    upgrade();
    expect(snapshot()).toEqual(before);
    expect(triggers()).toEqual(expect.arrayContaining(original));
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
    expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);

    for (const change of [
      'input_tokens=-1',
      'output_tokens=0.5',
      'cost_microcents=9007199254740992',
      'priced=2',
      'priced=NULL',
      'ordinal=0',
      'selection_revision=0',
      'slot=-1',
    ])
      expect(() =>
        sqlite.exec('UPDATE session_model_attempts SET ' + change + ' WHERE ordinal=1'),
      ).toThrow(/session_model_attempt/);
    expect(() => sqlite.exec('UPDATE session_model_attempts SET priced=0 WHERE ordinal=2')).toThrow(
      'session_model_attempt_outcome',
    );
    for (const change of [
      'binding_revision=-1',
      'started_at=1.5',
      'started_at=9007199254740992',
      "status='unknown',finished_at=1",
    ])
      expect(() => sqlite.exec('UPDATE model_diagnostics SET ' + change)).toThrow(
        'model_diagnostic_bounds',
      );
    for (const flag of ['metered_built_in', 'bootstrap_qualified'])
      expect(() => sqlite.exec('UPDATE catalog_price_admissions SET ' + flag + '=2')).toThrow(
        'catalog_price_admission_flags',
      );
    expect(() =>
      sqlite.exec("INSERT INTO local_model_selections VALUES ('project','x',1,NULL,2)"),
    ).toThrow('Invalid model selection state');
    sqlite.exec("INSERT INTO local_model_selections VALUES ('project','x',1,NULL,0)");
    expect(() => sqlite.exec('UPDATE local_model_selections SET writing=2')).toThrow(
      'Invalid model selection state',
    );
    expect(snapshot()).toEqual(before);
  } finally {
    sqlite.close();
  }
});
