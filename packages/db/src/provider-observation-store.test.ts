import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { createClient, runMigrations } from './client.js';
import { createProviderDraftStore } from './provider-draft-store.js';
import {
  createProviderObservationStore,
  readCompleteProviderModelObservation,
} from './provider-observation-store.js';
import { ProviderDraftStorageError } from './provider-registry-error.js';
import {
  operatorProviderIdentities,
  providerDiscoveryRefreshes,
  providerModelObservations,
} from './schema.js';

const key = {
  providerUuid: '78c95cd2-52f3-4493-988f-f083c99cdb51',
  routeId: 'default',
  approvalRevision: 1,
  bindingRevision: 7,
};
const active = () => undefined;
const complete = (start: number, checkedAt: number, id: string) => ({
  status: 'complete' as const,
  start,
  checkedAt,
  models: [{ id, contextTokens: 1024, capabilities: {} }],
});

function fixture(path?: string) {
  const opened = createClient(path);
  runMigrations(opened.db);
  const id = 'discovery-fixture';
  expect(
    createProviderDraftStore(opened.db).stage({
      schema_version: 1,
      id,
      name: 'Fixture',
      protocol: 'openai-chat',
      base_url: 'https://fixture.example.com/v1',
      auth: { mode: 'bearer' },
    }),
  ).toMatchObject({ kind: 'created' });
  opened.db
    .insert(operatorProviderIdentities)
    .values({ id: key.providerUuid, providerSlug: id, createdAt: 1 })
    .run();
  return { ...opened, store: createProviderObservationStore(opened.db) };
}

it('orders starts across connections independently of the clock and reverse completion', () => {
  const root = mkdtempSync(join(tmpdir(), 'relavium-observation-'));
  const path = join(root, 'history.db');
  const first = fixture(path);
  const second = createClient(path);
  try {
    const peer = createProviderObservationStore(second.db);
    const stale = first.store.start(key, active);
    const success = peer.start(key, active);
    const failed = first.store.start(key, active);
    expect([stale, success, failed]).toEqual([1, 2, 3]);
    expect(peer.load(key)).toBeUndefined();
    expect(
      first.store.record(
        key,
        {
          status: 'partial',
          start: failed,
          checkedAt: 100,
          reason: 'invalid_response',
          models: [{ id: 'Partial', capabilities: {} }],
        },
        active,
      ),
    ).toBe('stored');
    expect(
      peer.record(
        key,
        {
          ...complete(success, 100, 'LastComplete'),
          finishedAt: 240,
        },
        active,
      ),
    ).toBe('stored');
    expect(first.store.record(key, complete(stale, 300, 'Superseded'), active)).toBe('superseded');
    expect(first.store.load(key)).toMatchObject({
      refresh: {
        checkedAt: 100,
        status: 'partial',
        lastAttempt: failed,
        lastComplete: success,
        lastCompleteAt: 100,
        lastCompleteFinishedAt: 240,
        coverage: 'inventory',
        listScope: 'route-models',
        formatVersion: 1,
      },
      models: [{ id: 'LastComplete', contextTokens: 1024 }],
    });
    const newer = peer.start(key, active);
    expect(peer.record(key, { ...complete(newer, 50, 'Empty'), models: [] }, active)).toBe(
      'stored',
    );
    expect(first.store.load(key)).toMatchObject({
      refresh: { lastComplete: newer, lastAttempt: newer, lastCompleteAt: 50 },
      models: [],
    });
    expect(first.store.start({ ...key, bindingRevision: 8 }, active)).toBe(1);
    expect(first.store.start({ ...key, approvalRevision: 2 }, active)).toBe(1);
    expect(first.store.start({ ...key, routeId: 'other' }, active)).toBe(1);
  } finally {
    first.sqlite.close();
    second.sqlite.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it('preserves a legacy filtered list through a failed refresh and fences predecessor writes', () => {
  const { db, store, sqlite } = fixture();
  try {
    const prior = { ...key, checkedAt: 400, lastCompleteAt: 400, status: 'complete' as const };
    db.insert(providerDiscoveryRefreshes).values(prior).run();
    const model = {
      ...key,
      modelId: 'A',
      observationJson: JSON.stringify(complete(1, 400, 'A').models[0]),
    };
    db.insert(providerModelObservations).values(model).run();
    expect(store.header(key)).toMatchObject({ coverage: 'legacy-filtered', lastComplete: 0 });
    const write = sqlite.prepare('UPDATE provider_discovery_refreshes SET checked_at = 501');
    const first = store.start(key, active);
    store.record(
      key,
      { start: first, checkedAt: 100, status: 'failed', reason: 'deadline', models: [] },
      active,
    );
    expect(
      store.readSnapshot((tx) => readCompleteProviderModelObservation(tx, key, 'B')),
    ).toMatchObject({
      refresh: { coverage: 'legacy-filtered', status: 'failed', lastCompleteAt: 400 },
      model: undefined,
    });
    expect(store.load(key)?.models).toMatchObject([{ id: 'A', contextTokens: 1024 }]);
    const next = store.start(key, active);
    store.record(key, complete(next, 200, 'B'), active);
    const guarded = 'Ordered provider discovery requires a compatible writer';
    expect(() => write.run()).toThrow(guarded);
    expect(() => sqlite.exec('DELETE FROM provider_discovery_refreshes')).toThrow(guarded);
    expect(() => sqlite.exec('DELETE FROM provider_model_observations')).toThrow(guarded);
    expect(() => sqlite.exec("UPDATE provider_model_observations SET model_id='B2'")).toThrow(
      guarded,
    );
    expect(() =>
      sqlite.exec(
        'INSERT OR REPLACE INTO provider_discovery_refreshes SELECT * FROM provider_discovery_refreshes',
      ),
    ).toThrow(guarded);
    expect(() =>
      sqlite.exec(
        'INSERT OR REPLACE INTO provider_model_observations SELECT * FROM provider_model_observations',
      ),
    ).toThrow(guarded);
    expect(store.load(key)).toMatchObject({
      refresh: { coverage: 'inventory', lastComplete: 2 },
      models: [{ id: 'B' }],
    });
    expect(db.select().from(providerModelObservations).all()).toMatchObject([{ modelId: 'B' }]);
  } finally {
    sqlite.close();
  }
});

it('rolls back the header, inventory and guard on retirement, and rejects unallocated starts', () => {
  const { store, sqlite } = fixture();
  try {
    const retired = () => {
      throw new ProviderDraftStorageError();
    };
    expect(() => store.start(key, retired)).toThrow(ProviderDraftStorageError);
    const initial = store.start(key, active);
    expect(initial).toBe(1);
    store.record(key, complete(initial, 1, 'A'), active);
    const second = store.start(key, active);
    const previous = store.load(key);
    expect(() => store.record(key, complete(second + 1, 2, 'B'), active)).toThrow(
      ProviderDraftStorageError,
    );
    expect(() => store.record(key, complete(second, 2, 'B'), retired)).toThrow(
      ProviderDraftStorageError,
    );
    let checked = 0;
    expect(() =>
      store.record(key, complete(second, 2, 'B'), () => {
        if (++checked === 2) retired();
      }),
    ).toThrow(ProviderDraftStorageError);
    expect(store.load(key)).toEqual(previous);
    expect(() => sqlite.exec('DELETE FROM provider_model_observations')).toThrow(
      'compatible writer',
    );
    expect(store.start(key, active)).toBe(3);
  } finally {
    sqlite.close();
  }
});

it('reads a pre-order inventory conservatively and refuses writes with incomplete fencing', () => {
  const { db, store, sqlite } = fixture();
  try {
    db.insert(providerDiscoveryRefreshes)
      .values({
        ...key,
        checkedAt: 100,
        lastCompleteAt: 100,
        status: 'complete',
      })
      .run();
    const start = store.start(key, active);
    sqlite.exec('DROP TRIGGER provider_model_observations_admission_delete');
    expect(() => store.record(key, complete(start, 200, 'B'), active)).toThrow(
      ProviderDraftStorageError,
    );
    expect(() => store.start(key, active)).toThrow(ProviderDraftStorageError);
    sqlite.exec('DROP TABLE provider_discovery_order');
    expect(store.load(key)).toMatchObject({
      refresh: { coverage: 'legacy-filtered', lastCompleteAt: 100, formatVersion: 0 },
      models: [],
    });
    expect(() => store.assertAvailable()).toThrow(ProviderDraftStorageError);
  } finally {
    sqlite.close();
  }
});

it('batches current header evidence across chunk boundaries and never borrows another binding', () => {
  const { sqlite, store } = fixture();
  try {
    const other = { ...key, bindingRevision: 999 };
    store.record(key, complete(store.start(key, active), 100, 'A'), active);
    store.record(other, complete(store.start(other, active), 90, 'B'), active);
    const keys = [
      key,
      ...Array.from({ length: 200 }, (_, i) => ({ ...key, bindingRevision: 20 + i })),
      other,
    ];
    const headers = store.headers(keys);
    expect(headers.size).toBe(2);
    expect(headers.get(key)).toEqual(store.header(key));
    expect(headers.get(other)).toEqual(store.header(other));
    expect(headers.get(key)?.checkedAt).toBe(100);
    expect(headers.get(other)?.checkedAt).toBe(90);
  } finally {
    sqlite.close();
  }
});

it('keeps explicit capability denials across sparse refreshes until positive evidence', () => {
  const { store, sqlite } = fixture();
  try {
    for (const tools of [false, undefined, true]) {
      const result = complete(store.start(key, active), 100, 'same-id');
      store.record(
        key,
        {
          ...result,
          models: [{ id: 'same-id', capabilities: tools === undefined ? {} : { tools } }],
        },
        active,
      );
      expect(store.load(key)?.models[0]?.capabilities.tools).toBe(tools === true);
    }
  } finally {
    sqlite.close();
  }
});

it('keeps limits and denials across complete exclusions on the same account only', () => {
  const { store, sqlite } = fixture();
  try {
    const sparse = { id: 'same-id', capabilities: {} };
    const record = (models: Parameters<typeof store.record>[1]['models'], scope = key) =>
      store.record(
        scope,
        { ...complete(store.start(scope, active), 100, 'same-id'), models },
        active,
      );
    const original = {
      ...sparse,
      contextTokens: 1024,
      maxOutputTokens: 128,
      capabilities: { tools: false },
    };
    record([original]);
    record([sparse]);
    expect(store.load(key)?.models).toEqual([original]);
    record([]);
    expect(store.load(key)?.models).toEqual([]);
    expect(
      store.readSnapshot((tx) => readCompleteProviderModelObservation(tx, key, sparse.id))?.model,
    ).toBeUndefined();
    const other = { ...key, bindingRevision: 8 };
    record([sparse], other);
    expect(store.load(other)?.models).toEqual([sparse]);
    record([sparse]);
    expect(store.load(key)?.models).toEqual([original]);
    const revised = {
      ...original,
      contextTokens: 2048,
      maxOutputTokens: 512,
      capabilities: { tools: true },
    };
    record([revised]);
    expect(store.load(key)?.models).toEqual([revised]);
  } finally {
    sqlite.close();
  }
});

it('clamps only the visible output and restores the latest explicit limit after a context rebound', () => {
  const { store, sqlite } = fixture();
  try {
    const model = { id: 'A', capabilities: {} };
    const record = (limits?: { contextTokens?: number; maxOutputTokens?: number }) => {
      const start = store.start(key, active);
      store.record(
        key,
        {
          start,
          checkedAt: start,
          status: 'complete',
          models: limits === undefined ? [] : [{ ...model, ...limits }],
        },
        active,
      );
      const exact = store.readSnapshot((tx) => readCompleteProviderModelObservation(tx, key, 'A'));
      expect(store.load(key)?.models[0]).toEqual(exact?.model);
      return exact?.model?.maxOutputTokens;
    };
    expect(record({ contextTokens: 4096, maxOutputTokens: 2048 })).toBe(2048);
    expect(record({ contextTokens: 1024 })).toBe(1024);
    expect(record({ contextTokens: 4096 })).toBe(2048);
    expect(record({ contextTokens: 1024 })).toBe(1024);
    expect(record({ maxOutputTokens: 3072 })).toBe(1024);
    expect(record()).toBeUndefined();
    expect(record({})).toBe(1024);
    expect(record({ contextTokens: 4096 })).toBe(3072);
    expect(record({ maxOutputTokens: 128 })).toBe(128);
    expect(record({ contextTokens: 2048 })).toBe(128);
  } finally {
    sqlite.close();
  }
});

it('fences the absent inventory and refuses an incomplete set of guards', () => {
  const { store, sqlite } = fixture();
  try {
    store.record(key, complete(store.start(key, active), 1, 'A'), active);
    store.record(key, complete(store.start(key, active), 2, 'B'), active);
    const table = 'provider_absent_model_restrictions';
    for (const statement of [
      'DELETE FROM ' + table,
      'UPDATE ' + table + " SET model_id='C'",
      'INSERT OR REPLACE INTO ' + table + ' SELECT * FROM ' + table,
    ])
      expect(() => sqlite.exec(statement)).toThrow('compatible writer');
    const next = store.start(key, active);
    sqlite.exec('DROP TRIGGER provider_absent_model_restrictions_admission_delete');
    expect(() => store.assertAvailable()).toThrow(ProviderDraftStorageError);
    expect(() => store.start(key, active)).toThrow(ProviderDraftStorageError);
    expect(() => store.record(key, complete(next, 3, 'C'), active)).toThrow(
      ProviderDraftStorageError,
    );
  } finally {
    sqlite.close();
  }
});

it.each([
  'INSERT ON provider_absent_model_restrictions',
  'DELETE ON provider_absent_model_restrictions',
  'INSERT ON provider_model_observations',
  'DELETE ON provider_model_observations',
  'UPDATE ON provider_discovery_refreshes',
  'UPDATE OF last_complete ON provider_discovery_order',
])('rolls back both inventories and the order after an ignored %s', (operation) => {
  const { store, sqlite } = fixture();
  try {
    store.record(key, complete(store.start(key, active), 1, 'A'), active);
    store.record(key, complete(store.start(key, active), 2, 'B'), active);
    const before = store.load(key);
    const next = store.start(key, active);
    sqlite.exec(`CREATE TEMP TRIGGER skip BEFORE ${operation} BEGIN SELECT RAISE(IGNORE); END`);
    expect(() => store.record(key, complete(next, 3, 'C'), active)).toThrow(
      ProviderDraftStorageError,
    );
    expect(store.load(key)).toEqual(before);
    sqlite.exec('DROP TRIGGER skip');
    store.record(
      key,
      { ...complete(next, 3, 'A'), models: [{ id: 'A', capabilities: {} }] },
      active,
    );
    expect(store.load(key)?.models[0]?.contextTokens).toBe(1024);
  } finally {
    sqlite.close();
  }
});
