import type { ProviderDefinitionV1 } from '@relavium/shared/provider-definition';
import { describe, expect, it } from 'vitest';

import {
  permitsPublishedRouteModel,
  publishedRouteModelIds,
  type PublishedModelRoster,
} from './published-model-roster.js';

type Model = NonNullable<ProviderDefinitionV1['models']>[number];
const model: Model = {
  id: 'Vendor/Exact',
  kind: 'chat',
  capabilities: { streaming: true },
  limits: { context_tokens: 4096, max_output_tokens: 128 },
};
const provider: ProviderDefinitionV1 = {
  schema_version: 1,
  id: 'fixture-provider',
  name: 'Fixture provider',
  protocol: 'openai-chat',
  base_url: 'https://api.example.test/v1',
  auth: { mode: 'bearer' },
  routes: [
    {
      id: 'second',
      protocol: 'openai-chat',
      base_url: 'https://second.example.test/v1',
      auth: { mode: 'bearer' },
    },
  ],
  models: [model, { ...model, route: 'second' }],
};
const roster = (models: readonly Model[]): PublishedModelRoster => ({
  catalogProviderIds: new Set([provider.id]),
  definitions: [{ ...provider, models: [...models] }],
});

describe('catalog-backed execution qualification', () => {
  it('keeps a listed deployment visible but refuses a stale local positive flag', () => {
    const published = roster([
      { ...model, capabilities: {} },
      { ...model, route: 'second' },
    ]);
    expect(publishedRouteModelIds(published, provider.id, 'default')).toEqual(new Set([model.id]));
    expect(permitsPublishedRouteModel(published, provider, 'default', model.id)).toBe(false);
    expect(permitsPublishedRouteModel(published, provider, 'second', model.id)).toBe(true);
  });

  it('requires the exact published and reviewed local model, limits, lifecycle and route', () => {
    for (const unqualified of [
      { ...model, capabilities: {} },
      { ...model, limits: { context_tokens: 4096 } },
      { ...model, status: 'retired' as const },
    ]) {
      expect(permitsPublishedRouteModel(roster([unqualified]), provider, 'default', model.id)).toBe(
        false,
      );
      expect(
        permitsPublishedRouteModel(
          roster([model]),
          { ...provider, models: [unqualified] },
          'default',
          model.id,
        ),
      ).toBe(false);
    }
    expect(
      permitsPublishedRouteModel(roster([model]), { ...provider, models: [] }, 'default', model.id),
    ).toBe(false);
    expect(
      permitsPublishedRouteModel(
        roster([model]),
        { ...provider, base_url: 'https://other.example.test/v1' },
        'default',
        model.id,
      ),
    ).toBe(false);
    expect(permitsPublishedRouteModel(roster([model]), provider, 'default', model.id)).toBe(true);
  });

  it('preserves separately registered manual and local connections', () => {
    expect(
      permitsPublishedRouteModel(
        roster([]),
        { ...provider, id: 'private-gateway' },
        'default',
        model.id,
      ),
    ).toBe(true);
  });
});
