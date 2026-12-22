import { RoutePriceRecordSchema } from '@relavium/shared/route-price';
import { catalogDeploymentId } from '@relavium/shared/signed-catalog';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createClient, runMigrations, type DbClient } from './client.js';
import {
  readCatalogPriceAdmission,
  recordCatalogPriceCandidates,
  type SignedPriceCandidate,
} from './catalog-price-admission-store.js';
import { createSignedCatalogStore } from './signed-catalog-store.js';
import { SignedCatalogStateError } from './signed-catalog-state-error.js';

const now = Date.parse('2026-12-07T00:00:00Z');
const day = 86_400_000;
const routeKey = 'e'.repeat(64);
const deployment = catalogDeploymentId('openai', 'default', 'fixture/model');
const first = 'a'.repeat(64);
const second = 'b'.repeat(64);
const third = 'c'.repeat(64);

let client: DbClient;
beforeEach(() => {
  client = createClient();
  runMigrations(client.db);
  const store = createSignedCatalogStore(client.db);
  const channel = 'stable';
  const key = { channel, version: 1, sha256: 'f'.repeat(64), envelope: '{}' } as const;
  let anchor = store.acceptKeys(channel, [key], undefined, now);
  for (const [index, sha256] of [first, second, third].entries()) {
    anchor = store.acceptManifest(
      {
        channel,
        epoch: 1,
        sequence: index + 1,
        signedAgainstVersion: key.version,
        sha256,
        bundleSha256: sha256,
        envelope: '{}',
        admittedAt: now,
      },
      anchor,
    );
  }
});
afterEach(() => client.sqlite.close());

function candidate(amount: string, evidenceRef = 'reviewed'): SignedPriceCandidate {
  return {
    routeKey,
    meteredBuiltIn: true,
    bootstrapQualified: true,
    price: RoutePriceRecordSchema.parse({
      provider: 'openai',
      route: 'default',
      model: 'fixture/model',
      unit: 'USD',
      scale: 8,
      effectiveFrom: new Date(now).toISOString(),
      rates: [{ meter: 'input_tokens', amount, per: 1000000, quantityUnit: 'tokens' }],
      contextTiers: [],
      evidenceRef,
    }),
  };
}

function install(manifest: string, previous: string | null, entry: SignedPriceCandidate, at = now) {
  client.db.transaction(
    (tx) => recordCatalogPriceCandidates(tx, 'stable', manifest, previous, [entry], at),
    { behavior: 'immediate' },
  );
}
function read(manifest: string, at = now, route = routeKey) {
  return readCatalogPriceAdmission(client.db, 'stable', deployment, manifest, route, at);
}

it.each(['8.00', '7'])(
  'binds the pending decline to its economic facts when reissued at %s',
  (amount) => {
    install(first, null, candidate('10'));
    install(second, first, candidate('8'));
    install(third, second, candidate(amount, 'renewed'), now + day / 2);
    expect(read(second, now + day)).toBeUndefined();
    expect(read(third, now + day, 'other-route')).toBeUndefined();
    const changed = amount === '7';
    const firstSeenAt = changed ? now + day / 2 : now;
    expect(read(third, firstSeenAt + day - 1)).toMatchObject({
      kind: 'pending',
      firstSeenAt,
      retryAt: firstSeenAt + day,
      price: { rates: [{ amount: '10' }] },
    });
    expect(read(third, firstSeenAt + day)).toMatchObject({
      kind: 'applied',
      firstSeenAt,
      price: { rates: [{ amount }] },
    });
  },
);

it.each(['catalog_price_history', 'catalog_price_admissions'])(
  'rolls back a missing write to %s with its previous floor intact',
  (table) => {
    install(first, null, candidate('10'));
    client.sqlite.exec(
      'CREATE TEMP TRIGGER skipped BEFORE INSERT ON ' + table + ' BEGIN SELECT RAISE(IGNORE); END',
    );
    expect(() => install(second, first, candidate('8'), now + 1)).toThrow(SignedCatalogStateError);
    expect(read(first, now + 1)).toMatchObject({
      kind: 'applied',
      price: { rates: [{ amount: '10' }] },
    });
    expect(read(second, now + 1)).toBeUndefined();
    expect(client.sqlite.prepare('select count(*) as n from catalog_price_history').get()).toEqual({
      n: 0,
    });
  },
);
