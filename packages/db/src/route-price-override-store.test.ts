import { expect, it } from 'vitest';
import { createClient, runMigrations } from './client.js';
import { createProviderDraftStore } from './provider-draft-store.js';
import { createRoutePriceOverrideStore } from './route-price-override-store.js';
import { operatorProviderIdentities } from './schema.js';

it('projects the latest override on each exact route, including clears and binding changes', () => {
  const { db, sqlite } = createClient();
  try {
    runMigrations(db);
    const provider = 'price-fixture';
    const providerUuid = '78c95cd2-52f3-4493-988f-f083c99cdb51';
    const drafts = createProviderDraftStore(db);
    expect(
      drafts.stage({
        schema_version: 1,
        id: provider,
        name: 'Price fixture',
        protocol: 'openai-chat',
        base_url: 'https://fixture.example.com/v1',
        auth: { mode: 'bearer' },
      }).kind,
    ).toBe('created');
    db.insert(operatorProviderIdentities)
      .values({ id: providerUuid, providerSlug: provider, createdAt: 1 })
      .run();
    const store = createRoutePriceOverrideStore(db);
    const scope = {
      providerUuid,
      provider,
      route: 'default',
      routeKey: 'a'.repeat(64),
      approvalRevision: 1,
      bindingRevision: 1,
    };
    const current = () => undefined;
    for (const model of ['Team/Name', 'team/Name']) {
      store.replace(
        { ...scope, model },
        {
          provider,
          route: 'default',
          model,
          unit: 'USD',
          scale: 8,
          effectiveFrom: '2026-01-01T00:00:00Z',
          rates: [
            { meter: 'input_tokens', amount: '1', quantityUnit: 'tokens', per: 1000000 },
            { meter: 'output_tokens', amount: '2', quantityUnit: 'tokens', per: 1000000 },
          ],
          contextTiers: [],
          evidenceRef: 'fixture',
        },
        undefined,
        1,
        current,
      );
    }
    store.replace({ ...scope, model: 'Team/Name' }, null, 1, 2, current);
    const read = store.routeReader(scope);
    expect(read('Team/Name')).toMatchObject({ status: 'cleared', revision: 2 });
    expect(read('team/Name')).toEqual(store.latest({ ...scope, model: 'team/Name' }));
    expect(read('team/name')).toBeUndefined();
    expect(store.routeReader({ ...scope, route: 'other' })('Team/Name')).toBeUndefined();
    expect(store.routeReader({ ...scope, bindingRevision: 2 })('team/Name')).toMatchObject({
      status: 'review_required',
    });
  } finally {
    sqlite.close();
  }
});
