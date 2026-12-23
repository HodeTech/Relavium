import { expect, it } from 'vitest';

import { migrateThrough } from '../test-support/migrate-through.js';
import { migrations } from './migration-stamp.js';

import { createModelSelectionStore, ModelSelectionError } from './model-selection-store.js';
import { createClient, runMigrations } from './client.js';
import { createModelPickerPreferenceStore } from './model-picker-preferences.js';

it('distinguishes earlier project schemas from loss of a migrated default or effort', () => {
  const client = createClient();
  try {
    const store = createModelPickerPreferenceStore(client.db);
    const key = 'a'.repeat(64);
    const { sqlite } = client;
    expect(store.readProject(key)).toBeUndefined();
    sqlite.exec(
      'CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)',
    );
    expect(store.readProject(key)).toBeUndefined();
    runMigrations(client.db);
    const choice = { provider: 'openai', model: 'gpt-5' };
    expect(store.setProject(key, choice)).toBe(true);
    sqlite.exec('ALTER TABLE project_chat_model_defaults DROP COLUMN reasoning_effort');
    expect(() => store.readProject(key)).toThrow(ModelSelectionError);
    expect(
      sqlite
        .prepare('DELETE FROM __drizzle_migrations WHERE created_at >= ?')
        .run(migrations['0049_project_model_effort']).changes,
    ).toBeGreaterThan(0);
    // Truncating the journal cannot turn a post-0049 layout into a legacy one.
    expect(() => store.readProject(key)).toThrow(ModelSelectionError);
    sqlite.exec('DROP TABLE project_chat_model_defaults');
    expect(() => store.readProject(key)).toThrow(ModelSelectionError);
    expect(
      sqlite
        .prepare('DELETE FROM __drizzle_migrations WHERE created_at >= ?')
        .run(migrations['0047_model_picker_preferences']).changes,
    ).toBeGreaterThan(0);
    expect(() => store.readProject(key)).toThrow(ModelSelectionError);
    sqlite.exec('DROP TABLE __drizzle_migrations');
    expect(() => store.readProject(key)).toThrow(ModelSelectionError);
  } finally {
    client.sqlite.close();
  }
});

it('still reads a genuine pre-effort project layout', () => {
  const client = createClient();
  try {
    const key = 'a'.repeat(64);
    migrateThrough(client.db, '0047_model_picker_preferences');
    client.sqlite
      .prepare(
        "INSERT INTO project_chat_model_defaults (project_key,provider,model) VALUES (?, 'openai', 'gpt-5')",
      )
      .run(key);
    expect(createModelPickerPreferenceStore(client.db).readProject(key)).toEqual({
      provider: 'openai',
      model: 'gpt-5',
    });
  } finally {
    client.sqlite.close();
  }
});

it('does not report a saved or cleared project when storage ignores the write', () => {
  const client = createClient();
  try {
    runMigrations(client.db);
    const store = createModelPickerPreferenceStore(client.db);
    const project = 'a'.repeat(64);
    const choice = { provider: 'openai', model: 'gpt-5' };
    expect(store.setProject(project, choice)).toBe(true);
    for (const operation of ['UPDATE', 'DELETE'])
      client.sqlite.exec(`CREATE TEMP TRIGGER skip_${operation} BEFORE ${operation}
        ON project_chat_model_defaults BEGIN SELECT RAISE(IGNORE); END;`);
    expect(store.setProject(project, { ...choice, model: 'other' })).toBe(false);
    expect(store.clearProject(project)).toBe(false);
    expect(store.readProject(project)).toEqual(choice);
  } finally {
    client.sqlite.close();
  }
});

it('keeps presentation data route-scoped and project defaults isolated', () => {
  const client = createClient(':memory:');
  try {
    runMigrations(client.db);
    const store = createModelPickerPreferenceStore(client.db);
    const first = { provider: 'local-lab', model: 'Lab/Model', route: 'first' };
    const second = { ...first, route: 'second' };
    expect(store.change(first, { favorite: true, alias: 'Studio' })).toBe('saved');
    expect(store.change(first, { hidden: true })).toBe('saved');
    expect(store.change(second, { alias: 'STUDIO' })).toBe('alias_in_use');
    expect(store.change(second, { favorite: true })).toBe('saved');
    expect(store.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ...first, alias: 'Studio', favorite: true, hidden: true }),
        expect.objectContaining({ ...second, alias: null, favorite: true, hidden: false }),
      ]),
    );
    expect(store.change(first, { alias: null, hidden: false })).toBe('saved');
    expect(store.change(second, { alias: 'Studio' })).toBe('saved');
    const projectKey = 'a'.repeat(64);
    const choice = {
      provider: first.provider,
      model: first.model,
      reasoningEffort: 'high' as const,
      deployment: { ...second, routeKey: 'b'.repeat(64) },
    };
    expect(store.setProject(projectKey, choice)).toBe(true);
    expect(store.readProject(projectKey)).toEqual(choice);
    expect(store.readProject('c'.repeat(64))).toBeUndefined();
    expect(store.setProject(projectKey, { ...choice, model: 'Lab/Other' })).toBe(false);
    expect(store.clearProject(projectKey)).toBe(true);
    expect(store.readProject(projectKey)).toBeUndefined();
    expect(store.clearProject(projectKey)).toBe(true);
  } finally {
    client.sqlite.close();
  }
});

it('compares the project, every prior choice field and the protected revision in the write transaction', () => {
  const client = createClient(':memory:');
  try {
    runMigrations(client.db);
    const store = createModelPickerPreferenceStore(client.db);
    const key = 'a'.repeat(64);
    const empty = { key, revision: 0, choice: undefined };
    const before = { provider: 'openai', model: 'gpt-5', reasoningEffort: 'low' as const };
    const after = { ...before, reasoningEffort: 'high' as const };
    expect(store.setProject('b'.repeat(64), before, empty)).toBe(false);
    expect(store.setProject(key, before, empty)).toBe(true);
    expect(store.setProject(key, after, empty)).toBe(false);
    const observed = { ...empty, choice: store.readProject(key) };
    expect(store.setProject(key, after, observed)).toBe(true);
    expect(store.setProject(key, before, observed)).toBe(false);
    expect(store.readProject(key)).toEqual(after);
    const owner = { scope: 'project' as const, ownerId: 'c'.repeat(64) };
    const selections = createModelSelectionStore(client.db);
    selections.compareAndSet(owner, 0, null);
    expect(store.setProject(owner.ownerId, before, { ...empty, key: owner.ownerId })).toBe(false);
    expect(
      store.setProject(owner.ownerId, before, { ...empty, key: owner.ownerId, revision: 1 }),
    ).toBe(false);
    expect(store.setProject(owner.ownerId, before)).toBe(false);
    expect(store.clearProject(owner.ownerId)).toBe(false);
    expect(selections.read(owner)).toEqual({ revision: 1, selection: null });
    expect(store.readProject(owner.ownerId)).toBeUndefined();
  } finally {
    client.sqlite.close();
  }
});

it('rejects malformed saved choices as typed model selection failures', () => {
  const client = createClient();
  try {
    runMigrations(client.db);
    const db = client.sqlite;
    const store = createModelPickerPreferenceStore(client.db);
    const project = 'a'.repeat(64);
    db.prepare(
      "INSERT INTO project_chat_model_defaults(project_key,provider,model) VALUES (?,'','x')",
    ).run(project);
    expect(() => store.readProject(project)).toThrow(ModelSelectionError);
    db.exec(
      "UPDATE project_chat_model_defaults SET provider='custom',route='work',route_key='invalid'",
    );
    expect(() => store.readProject(project)).toThrow(ModelSelectionError);
  } finally {
    client.sqlite.close();
  }
});

it.each([
  'ALTER TABLE __drizzle_migrations DROP COLUMN created_at',
  `UPDATE __drizzle_migrations SET created_at=NULL WHERE created_at >= ${String(migrations['0049_project_model_effort'])}`,
])('rejects damaged migration evidence before reading a legacy project (%s)', (damage) => {
  const { db, sqlite } = createClient();
  try {
    runMigrations(db);
    const store = createModelPickerPreferenceStore(db);
    sqlite.exec('ALTER TABLE project_chat_model_defaults DROP COLUMN reasoning_effort');
    sqlite.exec(damage);
    expect(() => store.readProject('a'.repeat(64))).toThrow(ModelSelectionError);
  } finally {
    sqlite.close();
  }
});
