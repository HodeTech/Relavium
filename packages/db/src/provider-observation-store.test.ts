import { createClient, runMigrations } from './client.js';
import { createProviderDraftStore } from './provider-draft-store.js';
import { createProviderObservationStore } from './provider-observation-store.js';
import { operatorProviderIdentities } from './schema.js';
import { expect, it } from 'vitest';

it('orders refresh status and complete model snapshots independently', () => {
  const opened = createClient();
  try {
    runMigrations(opened.db);
    const id = 'discovery-fixture';
    const providerUuid = '78c95cd2-52f3-4493-988f-f083c99cdb51';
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
      .values({ id: providerUuid, providerSlug: id, createdAt: 1 })
      .run();
    const store = createProviderObservationStore(opened.db);
    const key = { providerUuid, routeId: 'default', approvalRevision: 1, bindingRevision: 7 };
    expect(
      store.record(
        key,
        {
          status: 'partial',
          checkedAt: 200,
          reason: 'invalid_response',
          models: [{ id: 'Partial', capabilities: {} }],
        },
        () => undefined,
      ),
    ).toBe('stored');
    expect(
      store.record(
        key,
        {
          status: 'complete',
          checkedAt: 100,
          finishedAt: 240,
          models: [{ id: 'LastComplete', contextTokens: 1024, capabilities: {} }],
        },
        () => undefined,
      ),
    ).toBe('stored');
    expect(
      store.record(
        key,
        {
          status: 'complete',
          checkedAt: 90,
          models: [{ id: 'Superseded', capabilities: {} }],
        },
        () => undefined,
      ),
    ).toBe('superseded');
    expect(store.load(key)).toMatchObject({
      refresh: {
        checkedAt: 200,
        status: 'partial',
        lastCompleteAt: 100,
        lastCompleteFinishedAt: 240,
      },
      models: [{ id: 'LastComplete', contextTokens: 1024 }],
    });
  } finally {
    opened.sqlite.close();
  }
});
