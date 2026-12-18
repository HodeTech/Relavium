import { createClient, createProviderObservationStore, runMigrations } from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import type { ProviderDefinitionV1 } from '@relavium/shared/provider-definition';
import { expect, it } from 'vitest';

import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { readReviewedModelChoices } from './reviewed-model-catalog-view.js';
import type { PublishedModelRoster } from './published-model-roster.js';

const model = {
  id: 'North/Exact',
  alias: 'my-alias',
  kind: 'chat' as const,
  capabilities: { streaming: true, reasoning: true, tools: true, prompt_cache: true },
  reasoning: { effortValues: ['low', 'high'] },
  limits: { context_tokens: 8192, max_output_tokens: 512 },
};
const definition: ProviderDefinitionV1 = {
  schema_version: 1,
  id: 'north',
  name: 'North',
  protocol: 'openai-chat',
  compat: { reasoning_control: 'openai-effort', prompt_cache: 'provider_default' },
  base_url: 'https://north.example.test/v1',
  auth: { mode: 'bearer' },
  models: [model],
};
const release = (published: ProviderDefinitionV1): PublishedModelRoster => ({
  definitions: [published],
  catalogProviderIds: new Set(['north']),
  hasToolQualification: () => true,
});
const moved: ProviderDefinitionV1 = {
  ...definition,
  routes: [
    {
      id: 'responses',
      protocol: 'openai-responses',
      base_url: 'https://next.example.test/v1',
      auth: { mode: 'bearer' },
    },
  ],
  models: [{ ...model, route: 'responses' }],
};
const expansion = { ...definition, models: [{ ...model, id: 'North/New' }] };
const collision = {
  ...definition,
  base_url: 'https://elsewhere.example.test/v1',
  models: [{ ...model, id: 'Public/Other', alias: 'public-alias' }],
};

type Origin = 'catalog' | 'operator' | 'legacy' | 'legacy-managed';

async function exercise(origin: Origin) {
  const { db, sqlite } = createClient(':memory:');
  try {
    runMigrations(db);
    const drafts = createProviderDraftStore(db, () => 100);
    const managedBit = origin === 'catalog' || origin === 'legacy-managed';
    const staged = drafts.stage(definition, managedBit ? { catalogManaged: true } : undefined);
    const route = prepareProviderRouteReview(definition, 'default');
    if (staged.kind !== 'created' || route === undefined) throw new Error('Missing draft.');
    const snapshot = {
      routeKey: route.routeKey,
      draftRevision: staged.draft.revision,
      definitionSha256: staged.draft.definitionSha256,
    };
    const approval = await drafts.approveRoute({
      ...snapshot,
      provider: definition.id,
      route: 'default',
      expectedApprovalRevision: null,
      authority: { kind: 'interactive', credentialSource: 'keychain' },
    });
    const providerUuid = drafts.inspect(definition.id)?.providerUuid;
    if (approval.kind !== 'approved' || providerUuid === undefined)
      throw new Error('Missing approval.');
    if (origin === 'legacy' || origin === 'legacy-managed')
      sqlite.prepare('DELETE FROM provider_draft_origins WHERE provider_id=?').run(definition.id);
    const key = {
      providerUuid,
      routeId: 'default',
      approvalRevision: approval.approval.revision,
      bindingRevision: 1,
    };
    const view = (roster?: PublishedModelRoster, unit = 'USD') =>
      readReviewedModelChoices(
        db,
        {
          inspectReviewedRoute: (provider, routeId) =>
            provider !== definition.id || routeId !== key.routeId
              ? undefined
              : {
                  ...snapshot,
                  ...key,
                  catalogToolQualification: managedBit,
                  modelPrices: () => () => ({
                    kind: 'metered',
                    source: 'operator',
                    label: unit + ' schedule',
                    unit,
                    selectable: true,
                    effectiveFrom: '2026-12-01T00:00:00Z',
                  }),
                },
        },
        150,
        true,
        roster,
        true,
      );
    if (origin !== 'catalog') {
      const manual = view();
      const sameTarget = view(release(definition));
      const published = view(release(collision));
      const withdrawn = view({ definitions: [], catalogProviderIds: new Set(['north']) });
      return { manual, sameTarget, published, withdrawn };
    }
    const updated = view(release(moved));
    // Simulate the predecessor's filtered list and a failed refresh after publication grew.
    sqlite
      .prepare(
        `INSERT INTO provider_discovery_refreshes
     (provider_uuid, route_id, approval_revision, binding_revision, checked_at, status, last_complete_at)
     VALUES (?, ?, ?, ?, 110, 'complete', 110)`,
      )
      .run(key.providerUuid, key.routeId, key.approvalRevision, key.bindingRevision);
    const accounts = createProviderObservationStore(db);
    const current = () => undefined;
    const start = () => accounts.start(key, current);
    accounts.record(
      key,
      { start: start(), checkedAt: 120, status: 'failed', reason: 'deadline', models: [] },
      current,
    );
    const filtered = view(release(expansion));
    const excluded = view(release(definition));
    accounts.record(
      key,
      { start: start(), checkedAt: 125, status: 'complete', models: [] },
      current,
    );
    const covered = view(release(expansion));
    const observed = { id: model.id, contextTokens: 4096, maxOutputTokens: 256, capabilities: {} };
    accounts.record(
      key,
      { start: start(), checkedAt: 130, status: 'complete', models: [observed] },
      current,
    );
    const listed = view(release(definition));
    const credits = view(release(definition), 'credits');
    accounts.record(
      key,
      {
        start: start(),
        checkedAt: 140,
        status: 'complete',
        models: [
          {
            ...observed,
            capabilities: { tools: false, reasoning: false, prompt_cache: false, streaming: false },
          },
        ],
      },
      current,
    );
    const restricted = view(release(definition));
    return { updated, filtered, excluded, covered, listed, credits, restricted };
  } finally {
    sqlite.close();
  }
}

// Captured by running fdb20f406's readReviewedModelChoices on the same DB
// and evidence in exercise(). Keep these literal results independent of profile,
// identity, pricing and projection helpers in the installed build.
const base = {
  modelId: 'North/Exact',
  displayName: 'North/Exact',
  provider: 'north',
  routeId: 'default',
  alias: 'my-alias',
  contextWindowTokens: 8192,
  maxOutputTokens: 512,
  pricingSource: 'none',
  lifecycle: 'active',
  deprecated: false,
};
const rate = {
  destination: 'https://north.example.test:443/v1',
  priceKnown: true,
  effectiveRateLabel: 'USD schedule',
  priceKind: 'metered',
  verifiedUsd: true,
  rateEffectiveFrom: '2026-12-01T00:00:00Z',
  routePriceSource: 'operator',
};
const deployment = {
  provider: 'north',
  model: 'North/Exact',
  route: 'default',
  routeKey: '6b6849649a121eea3870c1c0ad0ea7fec1c8a646b066125ec1e67cd0254f9a55',
};
const controls = {
  connectionCapabilities: { streaming: true, tools: true, reasoning: true },
  features: ['reasoning', 'tools'],
  effortTiers: ['low', 'high'],
  promptCacheSupported: true,
};
const pending = {
  ...base,
  connectionCapabilities: { streaming: undefined, tools: undefined, reasoning: undefined },
  features: [],
  effortTiers: [],
  available: false,
  priceKnown: false,
  connectionStatus: 'catalog_update',
  metadataSource: 'published-catalog',
};
const expanded = { ...pending, ...rate, modelId: 'North/New', displayName: 'North/New' };
const managed = {
  ...base,
  ...rate,
  ...controls,
  metadataSource: 'published-catalog',
  toolsQualified: true,
};
const account = {
  ...managed,
  contextWindowTokens: 4096,
  maxOutputTokens: 256,
  observedAt: 130,
  accountListing: 'listed',
};
const listed = { ...account, available: true, deployment };
const priorCatalog = {
  updated: [{ ...pending, routeId: 'responses', promptCacheSupported: true }],
  filtered: [
    { ...expanded, promptCacheSupported: true, observedAt: 110, accountListing: 'not-listed' },
  ],
  excluded: [
    {
      ...managed,
      available: false,
      unavailableReason: 'not-on-key',
      observedAt: 110,
      accountListing: 'not-listed',
    },
  ],
  covered: [
    { ...expanded, promptCacheSupported: true, observedAt: 125, accountListing: 'not-listed' },
  ],
  listed: [listed],
  credits: [
    {
      ...account,
      effectiveRateLabel: 'credits schedule',
      verifiedUsd: false,
      connectionStatus: 'usd_rate_required',
      available: false,
    },
  ],
  restricted: [{ ...listed, observedAt: 140 }],
};
const priorLocal = {
  manual: [{ ...base, ...rate, ...controls, deployment, available: true }],
  sameTarget: [
    {
      ...base,
      ...rate,
      ...controls,
      metadataSource: 'published-catalog',
      deployment,
      available: true,
    },
  ],
  published: [
    {
      ...pending,
      modelId: 'Public/Other',
      displayName: 'Public/Other',
      alias: 'public-alias',
      promptCacheSupported: true,
    },
  ],
  withdrawn: [],
};

const priorLegacyManaged = {
  ...priorLocal,
  manual: [],
  sameTarget: [{ ...managed, available: true, deployment }],
};

it('preserves catalog repair, controls, rates, aliases and restrictions under a changed release', async () => {
  const actual = await exercise('catalog');
  expect(actual).toStrictEqual({
    ...priorCatalog,
    // A supported move still needs an update. Neither it nor an expanded
    // roster has the local proof needed to offer a cache control.
    updated: [{ ...pending, routeId: 'responses' }],
    // The old filtered list cannot speak for North/New. An ordered complete
    // inventory can. The declared model retains its prior exclusion.
    filtered: [expanded],
    covered: [{ ...expanded, observedAt: 125, accountListing: 'not-listed' }],
    // Negative account facts narrow the reviewed flags. Keep the rate for
    // inspection, withhold the deployment and remove its control ladder.
    restricted: [
      {
        ...base,
        ...rate,
        contextWindowTokens: 4096,
        maxOutputTokens: 256,
        observedAt: 140,
        metadataSource: 'published-catalog',
        accountListing: 'listed',
        available: false,
        connectionStatus: 'streaming_required',
        features: [],
        effortTiers: [],
        promptCacheSupported: false,
        connectionCapabilities: { streaming: false, tools: false, reasoning: false },
      },
    ],
  });
});

it.each(['operator', 'legacy', 'legacy-managed'] as const)(
  'keeps the %s registration separate from a public namesake',
  async (origin) => {
    const actual = await exercise(origin);
    // Only a proven separate host preserves private authority. An identical target
    // or a missing recipient history cannot prove a private origin.
    const unavailable = {
      ...base,
      ...controls,
      available: false,
      priceKnown: false,
      connectionStatus: origin === 'operator' ? 'origin_conflict' : 'review_origin',
    };
    expect(actual).toStrictEqual({
      ...(origin === 'legacy-managed' ? priorLegacyManaged : priorLocal),
      // A predecessor could set the managed bit by name alone. Without a
      // matching origin even an identical public recipient needs review.
      ...(origin === 'legacy-managed' ? { manual: [unavailable] } : {}),
      sameTarget: [unavailable],
      published: origin === 'operator' ? priorLocal.manual : [unavailable],
      withdrawn: [unavailable],
    });
  },
);
