import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClient, runMigrations, type DbClient } from './client.js';
import { createModelCatalogStore } from './model-catalog-store.js';
import { llmProviders } from './schema.js';
import {
  createProviderStore,
  NativeProviderStateError,
  type ProviderStore,
} from './provider-store.js';

const TS_MS = new Date('2026-06-23T12:00:00.000Z').getTime();

describe('createProviderStore', () => {
  let client: DbClient;
  let store: ProviderStore;
  let next: number;

  beforeEach(() => {
    client = createClient(':memory:');
    runMigrations(client.db);
    next = 0;
    store = createProviderStore(client.db, {
      uuid: () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`,
      now: () => TS_MS,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    client.sqlite.close();
  });

  it('prepares one lookup per store and rebinds the name on each read', () => {
    const provider = { name: 'alpha', displayName: 'Alpha', baseUrl: 'https://a.invalid' };
    const first = store.upsert(provider);
    const second = store.upsert({ ...provider, name: 'beta' });
    const prepare = vi.spyOn(client.sqlite, 'prepare');
    const reader = createProviderStore(client.db, { uuid: randomUUID, now: () => TS_MS });
    expect(prepare).not.toHaveBeenCalled();
    expect(reader.get('unknown')).toBeUndefined();
    expect(reader.get('alpha')).toEqual(first);
    expect(reader.get('beta')).toEqual(second);
    const result = reader.get('alpha');
    if (!result) throw new Error('Missing provider');
    result.defaultHeaders['local'] = 'changed';
    expect(reader.get('alpha')).toEqual(first);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(() =>
      client.db.transaction(() => {
        store.upsert({ ...provider, baseUrl: 'https://changed.invalid' });
        expect(reader.get('alpha')?.baseUrl).toBe('https://changed.invalid');
        throw new Error('rollback');
      }),
    ).toThrow('rollback');
    expect(reader.get('alpha')).toEqual(first);
  });

  it('prepares the listing once while seeing changes, rollback and independent results', () => {
    const prepare = vi.spyOn(client.sqlite, 'prepare');
    const before = store.list();
    const count = prepare.mock.calls.length;
    expect(count).toBeGreaterThan(0);
    expect(store.list()).toEqual(before);
    expect(prepare).toHaveBeenCalledTimes(count);
    const provider = {
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
    };
    expect(() =>
      client.db.transaction(() => {
        store.upsert(provider);
        expect(store.list()).toMatchObject([{ name: 'openai' }]);
        throw new Error('rollback');
      }),
    ).toThrow('rollback');
    expect(store.list()).toEqual(before);
    store.upsert(provider);
    const saved = store.list();
    expect(saved).toMatchObject([{ name: 'openai' }]);
    store.setKeychainRef('openai', 'openai:default');
    expect(store.list()[0]?.apiKeyKeychainRef).toBe('openai:default');
    expect(saved[0]?.apiKeyKeychainRef).toBeUndefined();
  });

  it('keeps the original binding failure when restoring durability also fails', () => {
    const primary = new Error('binding failed');
    const cleanup = new Error('restore failed');
    const broken = createProviderStore(client.db, {
      uuid: randomUUID,
      now: () => {
        throw primary;
      },
    });
    const pragma = client.sqlite.pragma.bind(client.sqlite);
    pragma('synchronous = NORMAL');
    vi.spyOn(client.sqlite, 'pragma').mockImplementation((setting, options) => {
      if (setting === 'synchronous = 1') throw cleanup;
      return pragma(setting, options);
    });
    try {
      broken.clearKeychainRef('anthropic');
      expect.unreachable('Expected both database failures.');
    } catch (cause) {
      if (!(cause instanceof AggregateError)) throw cause;
      expect(cause.cause).toBe(primary);
      expect(cause.errors).toEqual([primary, cleanup]);
    }
  });

  it('upsert opens an IMMEDIATE write transaction (2.5.I — read-then-write serialized, no lock-upgrade race)', () => {
    const txnSpy = vi.spyOn(client.db, 'transaction');
    store.upsert({
      name: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
    });
    // The read (`activeRow`) then write (insert/update) run under one BEGIN IMMEDIATE; a DEFERRED begin would
    // drop this config arg (and reintroduce the read→write upgrade race two concurrent writers could hit).
    expect(txnSpy).toHaveBeenCalledWith(expect.any(Function), { behavior: 'immediate' });
  });

  it('upserts a provider row and reads it back', () => {
    const rec = store.upsert({
      name: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
    });
    expect(rec.name).toBe('anthropic');
    expect(rec.baseUrl).toBe('https://api.anthropic.com');
    expect(rec.apiKeyKeychainRef).toBeUndefined(); // no key set yet
    expect(store.get('anthropic')?.id).toBe(rec.id);
  });

  it('upsert is idempotent by name (updates, never duplicates)', () => {
    const a = store.upsert({
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
    });
    const b = store.upsert({
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://proxy.example/v1',
    });
    expect(b.id).toBe(a.id); // same row
    expect(b.baseUrl).toBe('https://proxy.example/v1'); // updated
    expect(b.defaultHeaders).toEqual({}); // not double-encoded into a "{}" string on update
    expect(store.list()).toHaveLength(1);
  });

  it('preserves non-empty defaultHeaders verbatim across an update that omits them', () => {
    store.upsert({
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
    });
    // Historical/direct SQLite data remains readable; new nonempty maps are refused by ADR-0108.
    client.db
      .update(llmProviders)
      .set({ defaultHeaders: JSON.stringify({ 'x-org': 'acme', 'x-beta': 'on' }) })
      .where(eq(llmProviders.name, 'openai'))
      .run();
    // An update that omits defaultHeaders must keep the stored object — never drop it, never re-encode
    // the already-JSON string into a `"{...}"` string (the regression fixed in 8ae794c).
    const b = store.upsert({
      name: 'openai',
      displayName: 'OpenAI (proxied)',
      baseUrl: 'https://proxy.example/v1',
    });
    expect(b.defaultHeaders).toEqual({ 'x-org': 'acme', 'x-beta': 'on' });
    expect(typeof b.defaultHeaders).toBe('object'); // a parsed object, not a double-encoded string
  });

  it('round-trips the provider kind + pricingReferenceUrl, preserving them on an update that omits them (ADR-0065 §5)', () => {
    store.upsert({
      name: 'deepseek',
      displayName: 'DeepSeek',
      baseUrl: 'https://my-proxy.example/v1',
      kind: 'openai-compatible',
      pricingReferenceUrl: 'https://prices.example',
    });
    const got = store.get('deepseek');
    expect(got?.kind).toBe('openai-compatible');
    expect(got?.pricingReferenceUrl).toBe('https://prices.example');
    // An update that omits kind / pricingReferenceUrl keeps the stored values (like defaultHeaders).
    const updated = store.upsert({
      name: 'deepseek',
      displayName: 'DeepSeek (proxied)',
      baseUrl: 'https://my-proxy.example/v1',
    });
    expect(updated.kind).toBe('openai-compatible');
    expect(updated.pricingReferenceUrl).toBe('https://prices.example');
  });

  it('reads an absent kind / pricingReferenceUrl as undefined (a plain add omits them)', () => {
    store.upsert({
      name: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
    });
    const got = store.get('anthropic');
    expect(got?.kind).toBeUndefined();
    expect(got?.pricingReferenceUrl).toBeUndefined();
  });

  it('coerces a FOREIGN stored kind to undefined at the read boundary (fail-closed, no DB CHECK)', () => {
    const rec = store.upsert({
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
    });
    // Simulate a tampered/foreign value written outside the typed setter (no DB CHECK on the ALTER-ADD column).
    client.db.run(sql`update llm_providers set kind = 'rogue-protocol' where id = ${rec.id}`);
    expect(store.get('openai')?.kind).toBeUndefined(); // a non-PROVIDER_KINDS value is never trusted
  });

  it('preserves createdAt and advances updatedAt on update', () => {
    let clock = 1_000;
    const timed = createProviderStore(client.db, {
      uuid: () => '00000000-0000-4000-8000-000000000abc',
      now: () => clock,
    });
    const a = timed.upsert({ name: 'gemini', displayName: 'Gemini', baseUrl: 'https://g.example' });
    clock = 2_000;
    const b = timed.upsert({
      name: 'gemini',
      displayName: 'Gemini 2',
      baseUrl: 'https://g.example',
    });
    expect(b.createdAt).toBe(a.createdAt); // createdAt is never clobbered on update
    expect(new Date(b.updatedAt).getTime()).toBeGreaterThan(new Date(a.updatedAt).getTime());
  });

  it('rejects a corrupt default_headers value at the read boundary (loud, not silent)', () => {
    store.upsert({ name: 'openai', displayName: 'OpenAI', baseUrl: 'https://api.openai.com/v1' });
    // Simulate a corrupt/foreign-shaped column (a direct edit / bad migration) — the read must abort.
    client.db
      .update(llmProviders)
      .set({ defaultHeaders: '["not","an","object"]' })
      .where(eq(llmProviders.name, 'openai'))
      .run();
    expect(() => store.get('openai')).toThrowError('Stored provider headers are invalid.');
  });

  it('records and clears the keychain ref — and NEVER stores a key value', () => {
    store.upsert({
      name: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
    });
    store.setKeychainRef('anthropic', 'anthropic:default');
    expect(store.get('anthropic')?.apiKeyKeychainRef).toBe('anthropic:default');

    // The raw row holds only the ref — the schema has no column for a key value.
    const row = client.db
      .select()
      .from(llmProviders)
      .where(eq(llmProviders.name, 'anthropic'))
      .get();
    expect(row?.apiKeyKeychainRef).toBe('anthropic:default');
    expect(JSON.stringify(row)).not.toContain('sk-'); // no key-shaped material anywhere on the row

    store.clearKeychainRef('anthropic');
    expect(store.get('anthropic')?.apiKeyKeychainRef).toBeUndefined(); // ref cleared, row stays registered
    expect(store.get('anthropic')).toBeDefined();
  });

  it('upgrades only a saved canonical reference without inventing inventory, including on rerun', () => {
    for (const name of ['openai', 'anthropic', 'deepseek', 'gemini']) {
      store.upsert({ name, displayName: name, baseUrl: 'https://provider.invalid' });
      store.setKeychainRef(name, name === 'gemini' ? 'gemini:other' : name + ':default');
    }
    client.sqlite.exec("UPDATE llm_providers SET native_binding_revision=0 WHERE name<>'deepseek'");
    client.sqlite.exec("UPDATE llm_providers SET native_binding_pending=1 WHERE name='anthropic'");
    const upgrade = readFileSync(
      new URL('../drizzle/0057_native_reference_upgrade.sql', import.meta.url),
      'utf8',
    );
    client.sqlite.exec(upgrade);
    client.sqlite.exec(upgrade);
    expect(store.get('openai')?.nativeBindingRevision).toBe(1);
    expect(store.get('anthropic')?.nativeBindingRevision).toBe(0);
    expect(store.get('gemini')?.nativeBindingRevision).toBe(0);
    expect(store.get('deepseek')?.nativeBindingRevision).toBe(1);
    expect(client.sqlite.prepare('SELECT * FROM native_keychain_discovery').all()).toEqual([]);
  });

  it('lists active providers by name', () => {
    store.upsert({ name: 'openai', displayName: 'OpenAI', baseUrl: 'https://api.openai.com/v1' });
    store.upsert({
      name: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
    });
    expect(store.list().map((p) => p.name)).toEqual(['anthropic', 'openai']); // sorted by name
  });

  it('retires only the changed account’s live rows, including an old writer publishing the same ref', () => {
    const catalog = createModelCatalogStore(client.db, { now: () => TS_MS, uuid: randomUUID });
    const a = store.upsert({ name: 'openai', displayName: 'A', baseUrl: 'https://a.invalid' });
    const b = store.upsert({ name: 'gemini', displayName: 'B', baseUrl: 'https://b.invalid' });
    expect(a.nativeBindingRevision).toBe(0);
    store.setKeychainRef(a.name, 'openai:default');
    const live = [{ modelId: 'seen', displayName: 'Seen' }];
    catalog.replaceProviderModels(a.id, live, TS_MS);
    catalog.replaceProviderModels(b.id, live, TS_MS);
    catalog.upsert({ providerId: a.id, source: 'static', modelId: 'seed' });
    catalog.upsert({
      providerId: a.id,
      source: 'user',
      modelId: 'price',
      inputCostPerMtokMicrocents: 25,
    });
    const observed = client.sqlite.prepare(
      "SELECT id, is_active FROM model_catalog WHERE model_id = 'seen' AND provider_id = ?",
    );
    const original = observed.get(a.id);
    expect(original).toMatchObject({ is_active: 1 });
    client.sqlite.exec(
      "UPDATE llm_providers SET api_key_keychain_ref = 'openai:default' WHERE name = 'openai'",
    );
    expect(store.get(a.name)).toMatchObject({ nativeBindingRevision: 2, updatedAt: a.updatedAt });
    expect(catalog.providerRefreshedAt(a.id)).toBeUndefined();
    expect(catalog.providerRefreshedAt(b.id)).toBe(TS_MS);
    expect(observed.get(a.id)).toMatchObject({ is_active: 0 });
    expect(catalog.listByProvider(a.id)).toMatchObject([
      { modelId: 'price', inputCostPerMtokMicrocents: 25 },
      { modelId: 'seed' },
    ]);
    catalog.replaceProviderModels(a.id, live, TS_MS);
    expect(observed.get(a.id)).toEqual(original);
    store.clearKeychainRef(a.name);
    expect(store.get(a.name)?.nativeBindingRevision).toBe(3);
    expect(catalog.providerRefreshedAt(a.id)).toBeUndefined();
  });

  it('commits first-key intent and publication at full durability, then restores the history settings', () => {
    store.upsert({ name: 'openai', displayName: 'A', baseUrl: 'https://a.invalid' });
    const mode = () => client.sqlite.pragma('synchronous', { simple: true });
    const before = mode();
    const samples = () => client.sqlite.prepare('SELECT mode FROM sync_samples').pluck().all();
    client.sqlite.exec(`
      CREATE TEMP TABLE sync_samples(mode INTEGER);
      CREATE TEMP TRIGGER sample_custody AFTER UPDATE OF native_binding_pending, api_key_keychain_ref
      ON llm_providers BEGIN INSERT INTO sync_samples SELECT * FROM pragma_synchronous; END;`);
    store.beginNativeKeyChange('openai');
    expect(samples()).toEqual([2]);
    expect(mode()).toBe(before);
    expect(store.get('openai')?.nativeBindingPending).toBe(true);
    expect(store.get('openai')?.apiKeyKeychainRef).toBeUndefined();
    store.setKeychainRef('openai', 'openai:default');
    expect(samples()).toEqual([2, 2, 2]);
    expect(store.get('openai')?.nativeBindingPending).toBeUndefined();
    expect(mode()).toBe(before);
    expect(() => client.sqlite.transaction(() => store.beginNativeKeyChange('openai'))()).toThrow(
      'own commit',
    );
  });

  it('rolls back revision and evidence together if the writer cannot commit', () => {
    const a = store.upsert({ name: 'openai', displayName: 'A', baseUrl: 'https://a.invalid' });
    const catalog = createModelCatalogStore(client.db, { now: () => TS_MS, uuid: randomUUID });
    catalog.replaceProviderModels(a.id, [{ modelId: 'seen', displayName: 'Seen' }], TS_MS);
    client.sqlite.exec(
      "CREATE TRIGGER stop_invalidation BEFORE UPDATE ON model_catalog BEGIN SELECT RAISE(ABORT, 'write failed'); END;",
    );
    expect(() => store.setKeychainRef(a.name, 'openai:default')).toThrow();
    expect(store.get(a.name)).toEqual(a);
    expect(catalog.providerRefreshedAt(a.id)).toBe(TS_MS);
  });

  it('refuses corrupt or exhausted publication counters instead of reusing a prior revision', () => {
    store.upsert({ name: 'openai', displayName: 'A', baseUrl: 'https://a.invalid' });
    for (const corrupt of [
      'native_binding_revision = -1',
      'native_binding_revision = 1.5',
      'native_binding_revision = 9007199254740992',
      'native_binding_pending = 2',
    ])
      expect(() => client.sqlite.exec(`UPDATE llm_providers SET ${corrupt}`)).toThrow(
        'Invalid native binding state',
      );
    // Simulate data from a pre-0059 database. Reads still validate the raw flag and revision.
    client.sqlite.exec('DROP TRIGGER native_binding_integrity_update');
    client.sqlite.exec('UPDATE llm_providers SET native_binding_pending = 2');
    expect(() => store.list()).toThrow(NativeProviderStateError);
    client.sqlite.exec(
      'UPDATE llm_providers SET native_binding_pending = 0, native_binding_revision = -1',
    );
    expect(() => store.get('openai')).toThrow(NativeProviderStateError);
    expect(() => store.setKeychainRef('openai', 'openai:default')).toThrow();
    client.sqlite.exec('UPDATE llm_providers SET native_binding_revision = 9007199254740991');
    expect(() => store.setKeychainRef('openai', 'openai:default')).toThrow();
    expect(store.get('openai')?.nativeBindingRevision).toBe(Number.MAX_SAFE_INTEGER);
  });
});

it('observes a peer replacing a native binding and re-registering the same name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'relavium-provider-lookup-'));
  const path = join(dir, 'history.db');
  const deps = { now: () => TS_MS, uuid: randomUUID };
  const client = createClient(path);
  try {
    runMigrations(client.db);
    const reader = createProviderStore(client.db, deps);
    const peer = createClient(path);
    try {
      const writer = createProviderStore(peer.db, deps);
      const provider = { name: 'alpha', displayName: 'Alpha', baseUrl: 'https://a.invalid' };
      const first = writer.upsert(provider);
      writer.setKeychainRef('alpha', 'alpha:default');
      expect(reader.get('alpha')?.nativeBindingRevision).toBe(1);
      writer.beginNativeKeyChange('alpha');
      expect(reader.get('alpha')?.nativeBindingPending).toBe(true);
      writer.setKeychainRef('alpha', 'alpha:default');
      expect(reader.get('alpha')?.nativeBindingRevision).toBe(2);
      writer.archive('alpha');
      expect(reader.get('alpha')).toBeUndefined();
      const replacement = writer.upsert(provider);
      expect(replacement.id).not.toBe(first.id);
      expect(reader.get('alpha')).toEqual(replacement);
    } finally {
      peer.sqlite.close();
    }
  } finally {
    client.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('keeps publication order across a restart, remove and re-add with an unchanged clock', () => {
  const dir = mkdtempSync(join(tmpdir(), 'relavium-native-revision-'));
  const path = join(dir, 'history.db');
  const deps = { now: () => TS_MS, uuid: randomUUID };
  const first = createClient(path);
  try {
    runMigrations(first.db);
    const store = createProviderStore(first.db, deps);
    store.upsert({ name: 'openai', displayName: 'A', baseUrl: 'https://a.invalid' });
    store.setKeychainRef('openai', 'openai:default');
    store.clearKeychainRef('openai');
    store.beginNativeKeyChange('openai');
    first.sqlite.close();
    const reopened = createClient(path);
    try {
      runMigrations(reopened.db);
      const next = createProviderStore(reopened.db, deps);
      expect(next.get('openai')?.nativeBindingPending).toBe(true);
      expect(next.get('openai')?.nativeBindingRevision).toBe(0);
      next.setKeychainRef('openai', 'openai:default');
      expect(next.get('openai')?.nativeBindingRevision).toBe(3);
      next.archive('openai');
      expect(
        reopened.sqlite.prepare('SELECT native_binding_revision FROM llm_providers').get(),
      ).toEqual({ native_binding_revision: 4 });
    } finally {
      reopened.sqlite.close();
    }
  } finally {
    if (first.sqlite.open) first.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
