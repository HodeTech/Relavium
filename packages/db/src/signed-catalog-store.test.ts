import { migrations } from './migration-stamp.js';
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

function priceFixture() {
  const store = createSignedCatalogStore(client.db);
  const now = Date.parse('2026-12-07T00:00:00Z');
  let anchor = store.acceptKeys(channel, [key], undefined, now);
  const iso = (h: number) => new Date(now + h * 3600000).toISOString();
  const period = (rate: string, h: number, end?: number, input = '1', tier?: string) => ({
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
        { meter: 'input_tokens', amount: input, per: 1000000, quantityUnit: 'tokens' },
        { meter: 'output_tokens', amount: rate, per: 1000000, quantityUnit: 'tokens' },
      ],
      evidenceRef: 'reviewed-fixture',
      contextTiers:
        tier === undefined
          ? []
          : [
              {
                minInputTokens: 1024,
                rates: [
                  { meter: 'input_tokens', amount: tier, per: 1000000, quantityUnit: 'tokens' },
                  { meter: 'output_tokens', amount: rate, per: 1000000, quantityUnit: 'tokens' },
                ],
              },
            ],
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
  const priceAt = (delta: number) =>
    store.price(channel, 'openai/default/fixture/model', 'r', now + delta);
  return { period, activate, priceAt, now };
}

it.each(['replaced', 'inserted'])('rechecks a future price after a %s predecessor', (change) => {
  const { period, activate, priceAt } = priceFixture();
  if (change === 'inserted') {
    const future = period('2', 4);
    activate('a', 1, 1, [{ ...period('1', 0, 4), bootstrapQualified: true }, future]);
    activate('b', 2, 2, [period('1', 0, 2), period('100', 2, 4), future]);
    const rateAt = (h: number) => priceAt(h * 3600000)?.price?.rates[1]?.amount;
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
  expect(priceAt(55 * 3600000)?.price?.rates[1]?.amount).toBe('50');
});

it.each(['meter', 'tier'])('expires each high independently after mixed %s waits', (change) => {
  const { period, activate, priceAt } = priceFixture();
  const day = 86_400_000;
  const mixed = (ordinary: string, steep: string) =>
    change === 'meter'
      ? period(steep, 0, undefined, ordinary)
      : period('1', 0, undefined, ordinary, steep);
  activate('a', 1, 0, [{ ...mixed('100', '100'), bootstrapQualified: true }]);
  activate('b', 2, 0, [mixed('50', '20')]);
  const rates = (at: number) => {
    const price = priceAt(at)?.price;
    return [
      price?.rates[0]?.amount,
      change === 'meter' ? price?.rates[1]?.amount : price?.contextTiers[0]?.rates[0]?.amount,
    ];
  };
  expect(rates(day)).toEqual(['50', '100']);
  expect(rates(7 * day)).toEqual(['50', '20']);
  activate('c', 3, 8 * day, [mixed('8', '8')]);
  expect(rates(31 * day - 2)).toEqual(['50', '20']);
  expect(rates(31 * day - 1)).toEqual(['8', '20']);
  expect(rates(37 * day - 1)).toEqual(['8', '8']);
  // Reconstruct the preceding generation before pruning the observations
  // that delayed its reductions. Their effects span a second history window.
  activate('d', 4, 39 * day, [mixed('2', '1')]);
  expect(rates(46 * day)).toEqual(['8', '8']);
  expect(rates(61 * day - 2)).toEqual(['2', '8']);
  expect(rates(67 * day - 2)).toEqual(['2', '1']);
});

it('replays mixed waits in memory for subsequent periods without recording any history on read', () => {
  const { period, activate, priceAt } = priceFixture();
  const day = 86_400_000;
  activate('a', 1, 0, [{ ...period('100', 0, undefined, '100'), bootstrapQualified: true }]);
  activate('b', 2, 0, [
    period('20', 0, 8 * 24, '50'),
    period('20', 8 * 24, 32 * 24, '8'),
    period('20', 32 * 24, undefined, '0.1'),
  ]);
  const changes = () => client.sqlite.prepare('SELECT total_changes()').pluck().get();
  const before = changes();
  expect(priceAt(31 * day)?.price?.rates[0]?.amount).toBe('8');
  expect(priceAt(32 * day)?.price?.rates[0]?.amount).toBe('8');
  expect(changes()).toBe(before);
});

it('keeps the effect of an expired reference on the following history window without a refresh', () => {
  const { period, activate, priceAt } = priceFixture();
  const day = 86_400_000;
  activate('a', 1, 0, [{ ...period('100', 0, undefined, '100'), bootstrapQualified: true }]);
  activate('b', 2, 0, [
    period('20', 0, 8 * 24, '50'),
    period('8', 8 * 24, 39 * 24, '8'),
    period('1', 39 * 24, undefined, '2'),
  ]);
  const rates = (at: number) => priceAt(at)?.price?.rates.map(({ amount }) => amount);
  expect(rates(46 * day)).toEqual(['8', '8']);
  expect(rates(61 * day - 2)).toEqual(['2', '8']);
  expect(rates(67 * day - 2)).toEqual(['2', '1']);
});

it('reassesses an unchanged active price after a correction to its preceding period', () => {
  const { period, activate, priceAt, now } = priceFixture();
  const hour = 3_600_000;
  const active = period('20', 1);
  activate('a', 1, 0, [{ ...period('1', 0, 1), bootstrapQualified: true }, active]);
  expect(priceAt(hour)?.price?.rates[1]?.amount).toBe('20');
  activate('b', 2, 2 * hour, [period('100', 0, 1), active]);
  expect(priceAt(2 * hour)).toMatchObject({
    firstSeenAt: now,
    kind: 'pending',
    retryAt: now + 7 * 24 * hour,
    price: { rates: [{ amount: '1' }, { amount: '100' }] },
  });
  activate('c', 3, 3 * hour, [period('1', 0, 1), active]);
  expect(priceAt(3 * hour)?.price?.rates[1]?.amount).toBe('100');
  expect(priceAt(7 * 24 * hour)?.price?.rates[1]?.amount).toBe('20');
});

it('holds a corrected price when the active boundary also moves', () => {
  const { period, activate, priceAt, now } = priceFixture();
  const hour = 3_600_000;
  activate('a', 1, 0, [{ ...period('1', 0, 1), bootstrapQualified: true }, period('20', 1)]);
  activate('b', 2, 3 * hour, [period('100', 0, 2), period('20', 2)]);
  expect(priceAt(3 * hour)).toMatchObject({
    kind: 'pending',
    retryAt: now + 171 * hour,
    price: { rates: [{ amount: '1' }, { amount: '100' }] },
  });
});

it('does not restart a seed on identical reissue with an elapsed predecessor', () => {
  const { period, activate, priceAt } = priceFixture();
  const hour = 3_600_000;
  const schedule = [period('100', 0, 1), { ...period('20', 1), bootstrapQualified: true }];
  activate('a', 1, 2 * hour, schedule);
  expect(priceAt(2 * hour)?.price?.rates[1]?.amount).toBe('20');
  activate('b', 2, 3 * hour, schedule);
  expect(priceAt(3 * hour)).toMatchObject({
    kind: 'applied',
    price: { rates: [{ amount: '1' }, { amount: '20' }] },
  });
});

it('keeps a corrected output bound when the active input changes at the same time', () => {
  const { period, activate, priceAt, now } = priceFixture();
  const hour = 3_600_000;
  activate('a', 1, 0, [{ ...period('1', 0, 1), bootstrapQualified: true }, period('20', 1)]);
  activate('b', 2, 2 * hour, [period('100', 0, 1), period('20', 1, undefined, '2')]);
  expect(priceAt(2 * hour)).toMatchObject({
    firstSeenAt: now + 2 * hour,
    kind: 'pending',
    retryAt: now + 170 * hour,
    price: { rates: [{ amount: '2' }, { amount: '100' }] },
  });
  expect(priceAt(170 * hour)?.price?.rates[1]?.amount).toBe('20');
});

it('distinguishes a pre-catalog history from damaged or partially removed trust tables', () => {
  const store = createSignedCatalogStore(client.db);
  client.sqlite.exec('DROP TABLE signed_catalog_heads');
  expect(() => store.head(channel)).toThrow(SignedCatalogStateError);
  expect(
    client.sqlite
      .prepare('DELETE FROM __drizzle_migrations WHERE created_at >= ?')
      .run(migrations['0037_signed_catalog_installation']).changes,
  ).toBeGreaterThan(0);
  expect(() => store.snapshot(channel)).toThrow(SignedCatalogStateError);
  for (const name of ['withdrawals', 'provider_ids', 'receipts', 'key_sets'])
    client.sqlite.exec('DROP TABLE signed_catalog_' + name);
  for (const table of [
    'catalog_price_admissions',
    'catalog_price_history',
    'catalog_retry_windows',
  ]) {
    expect(() => store.head(channel)).toThrow(SignedCatalogStateError);
    client.sqlite.exec('DROP TABLE ' + table);
  }
  expect(store.head(channel)).toBeUndefined();
  expect(store.snapshot(channel)).toMatchObject({ head: undefined, keys: [], withdrawals: [] });
  expect(store.price(channel, 'deployment', 'route', 1)).toBeUndefined();
  expect(() => store.acceptKeys(channel, [key], undefined, 1)).toThrow(SignedCatalogStateError);
  client.sqlite.exec('DELETE FROM __drizzle_migrations');
  expect(() => store.head(channel)).toThrow(SignedCatalogStateError);
});

it('keeps SQLite schema failures as internal causes on both read and write paths', () => {
  const store = createSignedCatalogStore(client.db);
  client.sqlite.exec('DROP TABLE signed_catalog_heads');
  expect.assertions(16);
  for (const run of [
    () => store.head(channel),
    () => store.snapshot(channel),
    () => store.price(channel, 'deployment', 'route', 1),
    () => store.acceptKeys(channel, [key], undefined, 1),
  ]) {
    try {
      run();
    } catch (error) {
      expect(error).toBeInstanceOf(SignedCatalogStateError);
      expect(error).toMatchObject({ reason: 'unavailable', cause: { code: 'SQLITE_ERROR' } });
      expect(String(error)).not.toContain('signed_catalog_heads');
      expect(JSON.stringify(error)).not.toContain('SQLITE_ERROR');
    }
  }
});

it('allows a first download to be rate limited before accepting any keys', () => {
  const store = createSignedCatalogStore(client.db);
  const origin = 'd'.repeat(64);
  store.deferOrigin(channel, origin, 1, 50);
  expect(store.retryAt(channel, origin)).toBe(50);
  expect(store.head(channel)).toBeUndefined();
  expect(store.acceptKeys(channel, [key], undefined, 60)).toMatchObject({ keySetVersion: 1 });
});

it.each([
  "INSERT INTO catalog_price_history VALUES ('stable','deployment','route','price',1,'{}')",
  "INSERT INTO catalog_price_admissions VALUES ('stable','deployment','manifest','route','price',2,2,NULL,'{}',NULL,0,1)",
])('refuses a missing head with isolated retained price state (%s)', (insert) => {
  const store = createSignedCatalogStore(client.db);
  client.sqlite.exec('PRAGMA foreign_keys=OFF');
  client.sqlite.exec(insert);
  client.sqlite.exec('PRAGMA foreign_keys=ON');
  expect(store.head('staging')).toBeUndefined();
  expect(() => store.head(channel)).toThrow(SignedCatalogStateError);
  expect(() => store.acceptKeys(channel, [key], undefined, 1)).toThrow(SignedCatalogStateError);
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
