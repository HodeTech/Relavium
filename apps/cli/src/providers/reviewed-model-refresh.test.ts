import { createClient, createProviderObservationStore, runMigrations, type Db } from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { providerRouteCoordinates } from '@relavium/shared/provider-definition';
import { expect, it, vi } from 'vitest';

import type { AdmittedProviderRoute } from './approved-route.js';
import { refreshReviewedProviderModels } from './reviewed-model-refresh.js';
import * as discovery from './route-discovery.js';
import { prepareProviderRouteReview } from './route-preview.js';
import { readRouteAccountLimits } from './route-spending.js';

async function fixture(db: Db): Promise<AdmittedProviderRoute> {
  runMigrations(db);
  const drafts = createProviderDraftStore(db);
  const staged = drafts.stage({
    schema_version: 1,
    id: 'fixture-provider',
    name: 'Fixture',
    protocol: 'openai-chat',
    base_url: 'https://fixture.example.com/v1',
    auth: { mode: 'bearer' },
    models: [{ id: 'A', kind: 'chat' }],
  });
  if (staged.kind !== 'created') throw new Error('Missing draft');
  const { definition, definitionSha256, revision } = staged.draft;
  const route = providerRouteCoordinates(definition, 'default');
  const review = prepareProviderRouteReview(definition, 'default');
  if (route === undefined || review === undefined) throw new Error('Missing route');
  const approval = await drafts.approveRoute({
    provider: definition.id,
    route: 'default',
    routeKey: review.routeKey,
    definitionSha256,
    draftRevision: revision,
    authority: { kind: 'interactive', credentialSource: 'keychain' },
    expectedApprovalRevision: null,
  });
  const providerUuid = drafts.inspect(definition.id)?.providerUuid;
  if (approval.kind !== 'approved' || providerUuid === undefined)
    throw new Error('Missing approval');
  return {
    operation: 'discover',
    route,
    definition,
    definitionSha256,
    draftRevision: revision,
    discovery: definition.discovery,
    limits: definition.limits,
    routeKey: review.routeKey,
    credentialSource: 'keychain',
    providerUuid,
    keyBindingRevision: 1,
    approvalRevision: approval.approval.revision,
    assertCurrent: (signal) => signal.throwIfAborted(),
    assertSnapshot: (_tx, signal) => signal.throwIfAborted(),
    startConnection: (_signal, start) => start(),
  };
}

it('shares one start across waiters and retains inventory independently of the public projection', async () => {
  const { db, sqlite } = createClient();
  let finish: ((result: discovery.RouteDiscovery) => void) | undefined;
  const response = new Promise<discovery.RouteDiscovery>((resolve) => {
    finish = resolve;
  });
  const list = vi.spyOn(discovery, 'discoverApprovedProviderModels').mockReturnValue(response);
  try {
    const route = await fixture(db);
    const first = new AbortController();
    const second = new AbortController();
    const a = refreshReviewedProviderModels(db, route, Date.now, first.signal);
    const b = refreshReviewedProviderModels(db, route, Date.now, second.signal);
    expect(list).toHaveBeenCalledTimes(1);
    first.abort();
    await expect(a).rejects.toBe(first.signal.reason);
    expect(list.mock.calls[0]?.[1].aborted).toBe(false);
    finish?.({
      kind: 'complete',
      models: [
        { id: 'A', capabilities: {} },
        { id: 'B', contextTokens: 256, capabilities: {} },
      ],
    });
    const { result, saved } = await b;
    expect(saved).toBe(true);
    expect(discovery.matchPublishedDiscovery(result, route)).toMatchObject({
      models: [{ id: 'A' }],
    });
    expect(discovery.matchPublishedDiscovery(result, route, new Set(['B']))).toMatchObject({
      models: [{ id: 'B' }],
    });
    const key = {
      providerUuid: route.providerUuid,
      routeId: 'default',
      approvalRevision: 1,
      bindingRevision: 1,
    };
    expect(createProviderObservationStore(db).header(key)).toMatchObject({
      lastAttempt: 1,
      lastComplete: 1,
      coverage: 'inventory',
    });
    list.mockResolvedValue({
      kind: 'partial',
      reason: 'invalid_response',
      models: [{ id: 'A', capabilities: {} }],
    });
    const partial = await refreshReviewedProviderModels(db, route, Date.now, second.signal);
    expect(partial.saved).toBe(true);
    expect(createProviderObservationStore(db).header(key)).toMatchObject({ lastComplete: 1 });
    list.mockResolvedValue({ kind: 'failed', reason: 'deadline', models: [] });
    await refreshReviewedProviderModels(db, route, Date.now, second.signal);
    expect(readRouteAccountLimits(db, route, 'B', true)).toMatchObject({
      context: 256,
      excluded: false,
    });
    expect(readRouteAccountLimits(db, route, 'C', true).excluded).toBe(true);
    expect(readRouteAccountLimits(db, route, 'C', false).excluded).toBe(false);
  } finally {
    list.mockRestore();
    sqlite.close();
  }
});

it('cancels orphaned work, isolates another binding and keeps environment results transient', async () => {
  const { db, sqlite } = createClient();
  const list = vi
    .spyOn(discovery, 'discoverApprovedProviderModels')
    .mockImplementationOnce(
      (_route, signal) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => resolve({ kind: 'complete', models: [] }), {
            once: true,
          });
        }),
    )
    .mockResolvedValue({ kind: 'complete', models: [] });
  try {
    const route = await fixture(db);
    const first = new AbortController();
    const other = new AbortController();
    const a = refreshReviewedProviderModels(db, route, Date.now, first.signal);
    const b = refreshReviewedProviderModels(
      db,
      { ...route, keyBindingRevision: 2 },
      Date.now,
      other.signal,
    );
    first.abort();
    await expect(a).rejects.toBe(first.signal.reason);
    await expect(b).resolves.toMatchObject({ saved: true });
    expect(list.mock.calls[0]?.[1].aborted).toBe(true);
    expect(readRouteAccountLimits(db, route, 'A', true).excluded).toBe(false);
    const env = {
      ...route,
      credentialSource: 'environment' as const,
      keyBindingRevision: undefined,
    };
    await expect(
      refreshReviewedProviderModels(db, env, Date.now, other.signal),
    ).resolves.toMatchObject({ saved: false });
    expect(
      sqlite
        .prepare(
          'SELECT binding_revision, last_complete FROM provider_discovery_order ORDER BY binding_revision',
        )
        .all(),
    ).toEqual([
      { binding_revision: 1, last_complete: 0 },
      { binding_revision: 2, last_complete: 1 },
    ]);
  } finally {
    list.mockRestore();
    sqlite.close();
  }
});

it('uses legacy omissions only within the reviewed declaration set, including after failure', async () => {
  const { db, sqlite } = createClient();
  const list = vi
    .spyOn(discovery, 'discoverApprovedProviderModels')
    .mockResolvedValue({ kind: 'failed', reason: 'deadline', models: [] });
  try {
    const route = await fixture(db);
    sqlite
      .prepare(
        `INSERT INTO provider_discovery_refreshes
      (provider_uuid, route_id, approval_revision, binding_revision, status, checked_at, last_complete_at)
      VALUES (?, 'default', 1, 1, 'complete', 300, 300)`,
      )
      .run(route.providerUuid);
    await refreshReviewedProviderModels(db, route, () => 200, new AbortController().signal);
    expect(readRouteAccountLimits(db, route, 'A', true).excluded).toBe(true);
    expect(readRouteAccountLimits(db, route, 'B', true).excluded).toBe(false);
  } finally {
    list.mockRestore();
    sqlite.close();
  }
});
