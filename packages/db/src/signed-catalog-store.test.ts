import { RoutePriceRecordSchema } from '@relavium/shared/route-price';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createClient, runMigrations, type DbClient } from './client.js';
import { createSignedCatalogStore, SignedCatalogStateError } from './signed-catalog-store.js';

const channel = 'stable';
const key = { channel, version: 1, sha256: 'a'.repeat(64), envelope: '{}' } as const;
const manifest = {
  channel,
  epoch: 1,
  sequence: 1,
  signedAgainstVersion: 1,
  sha256: 'b'.repeat(64),
  bundleSha256: 'c'.repeat(64),
  envelope: '{}',
  admittedAt: 1,
} as const;
let client: DbClient;
beforeEach(() => {
  client = createClient();
  runMigrations(client.db);
});
afterEach(() => client.sqlite.close());

it('requires a head and rolls back the receipt when head publication is suppressed', () => {
  const store = createSignedCatalogStore(client.db);
  expect(() =>
    store.acceptManifest(manifest, {
      keySetVersion: key.version,
      keySetSha256: key.sha256,
      latestSha256: null,
    }),
  ).toThrow(SignedCatalogStateError);
  const anchor = store.acceptKeys(channel, [key], undefined, 1);
  client.sqlite.exec(
    'CREATE TEMP TRIGGER skip_publication BEFORE UPDATE ON signed_catalog_heads BEGIN SELECT RAISE(IGNORE); END;',
  );
  expect(() => store.acceptManifest(manifest, anchor)).toThrow(SignedCatalogStateError);
  expect(store.generation(channel, manifest.sha256)).toBeUndefined();
  expect(store.head(channel)?.latestSha256).toBeNull();
});

it('retains the 32-key wire limit and refuses mismatched identities without advancing the head', () => {
  const store = createSignedCatalogStore(client.db);
  const keys = Array.from({ length: 33 }, (_, index) => ({
    ...key,
    version: index + 1,
    sha256: (index + 1).toString(16).padStart(64, '0'),
  }));
  expect(() => store.acceptKeys(channel, keys, undefined, 1)).toThrow(SignedCatalogStateError);
  for (const invalid of [
    { ...key, sha256: 'invalid' },
    { ...key, envelope: 'x'.repeat(65537) },
  ])
    expect(() => store.acceptKeys(channel, [invalid], undefined, 1)).toThrow(
      SignedCatalogStateError,
    );
  expect(store.head(channel)).toBeUndefined();
  const anchor = store.acceptKeys(channel, keys.slice(0, 32), undefined, 1);
  const first = { ...manifest, signedAgainstVersion: 32 };
  const current = store.acceptManifest(first, anchor);
  expect(store.acceptManifest({ ...first, admittedAt: 2 }, current)).toEqual(current);
  for (const change of [
    { sequence: 2 },
    { epoch: 0 },
    { sequence: Number.MAX_SAFE_INTEGER + 1 },
    { bundleSha256: 'd'.repeat(64) },
    { envelope: 'x'.repeat(65537) },
  ])
    expect(() => store.acceptManifest({ ...first, ...change }, current)).toThrow(
      SignedCatalogStateError,
    );
  expect(store.snapshot(channel).latest).toMatchObject(first);
  client.sqlite.exec('UPDATE signed_catalog_receipts SET provider_scope_recorded = 2');
  expect(() => store.providerScopeRecorded(channel, first.sha256)).toThrow(SignedCatalogStateError);
});

it('classifies malformed retained prices as unavailable without exposing stored text', () => {
  const store = createSignedCatalogStore(client.db);
  const keys = store.acceptKeys(channel, [key], undefined, 1);
  const admitted = store.acceptManifest(manifest, keys);
  store.activate(channel, admitted, 2);
  const insert = client.sqlite.prepare(
    "INSERT INTO catalog_price_admissions VALUES ('stable','deployment',?,'route','price',2,2,NULL,?,NULL,0,1)",
  );
  for (const document of ['private input', '{"invalid":"private input"}']) {
    insert.run(manifest.sha256, document);
    expect(() => store.price(channel, 'deployment', 'route', 3)).toThrow(SignedCatalogStateError);
    client.sqlite.exec('DELETE FROM catalog_price_admissions');
  }
});

it.each(['INSERT ON signed_catalog_key_sets', 'INSERT ON signed_catalog_heads'])(
  'rolls back a missed %s',
  (operation) => {
    const store = createSignedCatalogStore(client.db);
    client.sqlite.exec(
      `CREATE TEMP TRIGGER skipped BEFORE ${operation} BEGIN SELECT RAISE(IGNORE); END`,
    );
    expect(() => store.acceptKeys(channel, [key], undefined, 1)).toThrow(SignedCatalogStateError);
    expect(store.head(channel)).toBeUndefined();
    client.sqlite.exec('DROP TRIGGER skipped');
    store.acceptKeys(channel, [key], undefined, 1);
  },
);

it.each([
  'INSERT ON signed_catalog_provider_ids',
  'UPDATE OF installed_at ON signed_catalog_receipts',
  'UPDATE OF provider_scope_recorded ON signed_catalog_receipts',
  'UPDATE OF active_sha256 ON signed_catalog_heads',
])('does not activate after a missed %s', (operation) => {
  const store = createSignedCatalogStore(client.db);
  const keys = store.acceptKeys(channel, [key], undefined, 1);
  const current = store.acceptManifest(manifest, keys);
  client.sqlite.exec(
    `CREATE TEMP TRIGGER skipped BEFORE ${operation} BEGIN SELECT RAISE(IGNORE); END`,
  );
  const activate = () => store.activate(channel, current, 2, [], undefined, ['evren']);
  expect(activate).toThrow(SignedCatalogStateError);
  expect(store.snapshot(channel).latest?.installedAt).toBeNull();
  client.sqlite.exec('DROP TRIGGER skipped');
  activate();
  expect(store.providerScopeRecorded(channel, manifest.sha256)).toBe(true);
});

it('cannot advance a generation after a missed withdrawal', () => {
  const store = createSignedCatalogStore(client.db);
  const keys = store.acceptKeys(channel, [key], undefined, 1);
  client.sqlite.exec(
    'CREATE TEMP TRIGGER skipped BEFORE INSERT ON signed_catalog_withdrawals BEGIN SELECT RAISE(IGNORE); END',
  );
  expect(() =>
    store.acceptManifest(manifest, keys, undefined, [
      { kind: 'provider', id: 'evren', reason: 'security' },
    ]),
  ).toThrow(SignedCatalogStateError);
  expect(store.head(channel)?.latestSha256).toBeNull();
});

it.each(['replaced', 'inserted'])('rechecks a future price after a %s predecessor', (change) => {
  const store = createSignedCatalogStore(client.db);
  const now = Date.parse('2026-12-07T00:00:00Z');
  let anchor = store.acceptKeys(channel, [key], undefined, now);
  const iso = (h: number) => new Date(now + h * 3600000).toISOString();
  const period = (rate: string, h: number, end?: number) => ({
    routeKey: 'r',
    bootstrapQualified: false,
    meteredBuiltIn: true,
    price: RoutePriceRecordSchema.parse({
      provider: 'openai',
      route: 'default',
      model: 'fixture/model',
      unit: 'USD',
      scale: 8,
      effectiveFrom: iso(h),
      ...(end ? { effectiveUntil: iso(end) } : {}),
      rates: [
        { meter: 'input_tokens', amount: '1', per: 1000000, quantityUnit: 'tokens' },
        { meter: 'output_tokens', amount: rate, per: 1000000, quantityUnit: 'tokens' },
      ],
      evidenceRef: 'reviewed-fixture',
      contextTiers: [],
    }),
  });
  const activate = (
    id: string,
    sequence: number,
    delta: number,
    prices: ReturnType<typeof period>[],
  ) => {
    anchor = store.acceptManifest(
      {
        ...manifest,
        sequence,
        sha256: id.repeat(64),
        bundleSha256: id.repeat(64),
        admittedAt: now + delta,
      },
      anchor,
    );
    store.activate(channel, anchor, now + delta, prices);
  };
  if (change === 'inserted') {
    const future = period('2', 4);
    activate('a', 1, 1, [{ ...period('1', 0, 4), bootstrapQualified: true }, future]);
    activate('b', 2, 2, [period('1', 0, 2), period('100', 2, 4), future]);
    const rateAt = (h: number) =>
      store.price(channel, 'openai/default/fixture/model', 'r', Date.parse(iso(h)))?.price?.rates[1]
        ?.amount;
    expect([1, 3, 5].map(rateAt)).toEqual(['1', '100', '100']);
    return;
  }
  const periods = [
    period('1', 0, 1),
    period('100', 1, 2),
    period('50', 2, 30),
    period('30', 30, 54),
  ];
  activate('c', 1, 0, [{ ...period('1', 0), bootstrapQualified: true }]);
  activate('a', 2, 1, [...periods, period('20', 54)]);
  activate('b', 3, 1000, [...periods, period('19', 54)]);
  expect(
    store.price(channel, 'openai/default/fixture/model', 'r', Date.parse(iso(55)))?.price?.rates[1]
      ?.amount,
  ).toBe('50');
});

it('distinguishes a pre-catalog history from damaged or partially removed trust tables', () => {
  const store = createSignedCatalogStore(client.db);
  client.sqlite.exec('DROP TABLE signed_catalog_heads');
  expect(() => store.head(channel)).toThrow(SignedCatalogStateError);
  client.sqlite.exec('DELETE FROM __drizzle_migrations WHERE created_at >= 1796617124542');
  expect(() => store.snapshot(channel)).toThrow(SignedCatalogStateError);
  for (const name of ['withdrawals', 'provider_ids', 'receipts', 'key_sets'])
    client.sqlite.exec('DROP TABLE signed_catalog_' + name);
  expect(store.head(channel)).toBeUndefined();
  expect(store.snapshot(channel)).toMatchObject({ head: undefined, keys: [], withdrawals: [] });
  client.sqlite.exec('DELETE FROM __drizzle_migrations');
  expect(() => store.head(channel)).toThrow(SignedCatalogStateError);
});

it('refuses a missing head with retained authority instead of restarting trust', () => {
  const store = createSignedCatalogStore(client.db);
  store.acceptKeys(channel, [key], undefined, 1);
  client.sqlite.exec('DELETE FROM signed_catalog_heads');
  expect(store.head('staging')).toBeUndefined();
  expect(() => store.head(channel)).toThrow(SignedCatalogStateError);
  expect(() => store.snapshot(channel)).toThrow(SignedCatalogStateError);
  expect(() => store.acceptKeys(channel, [key], undefined, 2)).toThrow(SignedCatalogStateError);
  client.sqlite.exec('DELETE FROM signed_catalog_key_sets');
  client.sqlite.exec(
    "INSERT INTO signed_catalog_withdrawals VALUES ('stable',1,'provider','evren','security')",
  );
  expect(() => store.head(channel)).toThrow(SignedCatalogStateError);
});
