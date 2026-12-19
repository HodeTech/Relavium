import { createHash } from 'node:crypto';
import { canonicalJson } from '@relavium/shared';
import type { LlmRequest } from '@relavium/llm';
import {
  resolveProviderProfile,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import { describe, expect, it, vi } from 'vitest';

import {
  projectPublishedBuiltInModels,
  permitsPublishedRouteModel,
  publishedRouteModelIds,
  type PublishedModelRoster,
} from './published-model-roster.js';
import { createProviderResolver, KNOWN_PROVIDERS, KNOWN_PROVIDER_IDS } from './providers.js';
import { bundledProviderDefinitions } from './signed-catalog/setup-proposals.js';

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

it('keeps all four starters and records the actual native transport for each packaged OpenAI model', async () => {
  const paths: string[] = [];
  vi.stubGlobal('fetch', (input: string | Request | URL) => {
    paths.push(new URL(input instanceof Request ? input.url : input).pathname);
    return Promise.resolve(Response.json({ error: { message: 'fixture' } }, { status: 400 }));
  });
  try {
    const resolver = createProviderResolver({});
    const entries = projectPublishedBuiltInModels({
      roster: { definitions: bundledProviderDefinitions(), catalogProviderIds: new Set() },
      observations: [],
      providerSlug: (id) => id,
      endpointBaseIdentity: resolver.endpointBaseIdentity,
      now: Date.parse('2026-12-12T09:00:00Z'),
    });
    for (const provider of KNOWN_PROVIDER_IDS) {
      const modelId = KNOWN_PROVIDERS[provider].starterModel;
      const starter = entries.find(
        (item) => item.provider === provider && item.modelId === modelId,
      );
      expect(starter?.available).toBe(true);
      expect(typeof starter?.nativeApi).toBe('string');
      expect(resolver.resolveProvider(provider, modelId)?.id).toBe(provider);
    }
    const openai = entries.filter((item) => item.provider === 'openai');
    expect(openai).toHaveLength(13);
    for (const entry of openai) {
      const model = entry.modelId;
      expect(entry).toMatchObject({ catalogRouteId: 'responses', nativeApi: 'Chat Completions' });
      const adapter = resolver.resolveProvider('openai', model);
      if (adapter === undefined) throw new Error('Missing built-in adapter.');
      const request: LlmRequest = {
        model,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
        reasoningEffort: 'medium',
      };
      const tools: LlmRequest['tools'] = [{ name: 'read_fixture', parameters: { type: 'object' } }];
      const before = paths.length;
      if (model === 'gpt-6.1-terra') {
        expect(entry.toolRestriction).toContain('Responses API');
        expect(entry.features).not.toContain('tools');
        expect(() => adapter.stream({ ...request, tools }, 'fixture')).toThrow(/Responses/);
        expect(paths).toHaveLength(before);
      } else expect(entry.toolRestriction).toBeUndefined();
      const events = [];
      for await (const event of adapter.stream(
        { ...request, tools: model === 'gpt-6.1-terra' ? [] : tools },
        'fixture',
      ))
        events.push(event.type);
      expect(events.at(-1)).toBe('error');
      expect(paths).toHaveLength(before + 1);
      expect(paths.at(-1)).toBe('/v1/chat/completions');
    }
  } finally {
    vi.unstubAllGlobals();
  }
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

  it.each([
    'vision',
    'tools',
    'reasoning',
    'parallel_tools',
    'structured_output',
    'prompt_cache',
    'audio_input',
  ])('holds previous approvals when a publication now explicitly denies %s', (flag) => {
    const narrowed = { ...model, capabilities: { streaming: true, [flag]: false } };
    const current = roster([narrowed]);
    expect(permitsPublishedRouteModel(current, provider, 'default', model.id)).toBe(false);
    expect(
      permitsPublishedRouteModel(current, { ...provider, models: [narrowed] }, 'default', model.id),
    ).toBe(true);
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

  it('holds a stale declaration with larger bounds or a changed wire profile', () => {
    const narrower = { ...model, limits: { context_tokens: 2048, max_output_tokens: 64 } };
    expect(permitsPublishedRouteModel(roster([narrower]), provider, 'default', model.id)).toBe(
      false,
    );
    expect(
      permitsPublishedRouteModel(
        roster([model]),
        { ...provider, models: [narrower] },
        'default',
        model.id,
      ),
    ).toBe(true);
    expect(
      permitsPublishedRouteModel(
        roster([model]),
        { ...provider, compat: { stream_usage: 'include_usage' } },
        'default',
        model.id,
      ),
    ).toBe(false);
    const retiredAt = '2026-12-07T12:00:00Z';
    const dated = roster([{ ...model, retires_at: retiredAt }]);
    expect(
      permitsPublishedRouteModel(dated, provider, 'default', model.id, Date.parse(retiredAt) - 1),
    ).toBe(true);
    expect(
      permitsPublishedRouteModel(dated, provider, 'default', model.id, Date.parse(retiredAt)),
    ).toBe(false);
    expect(
      permitsPublishedRouteModel(roster([model]), provider, 'default', model.id.toLowerCase()),
    ).toBe(false);
  });

  it('retains published lifecycle facts without admitting the Bedrock deployments', () => {
    const definitions = bundledProviderDefinitions();
    const bedrock = definitions.find(({ id }) => id === 'amazon-bedrock');
    expect(bedrock?.models).toHaveLength(28);
    const deprecated = (bedrock?.models ?? [])
      .filter(({ status }) => status === 'deprecated')
      .map(({ id, route }) => [route ?? 'default', id]);
    expect(deprecated).toEqual([
      ['default', 'mistral.devstral-2-123b'],
      ['default', 'qwen.qwen3-coder-480b-a35b-v1:0'],
    ]);
    expect(bedrock?.models?.filter(({ status }) => status === 'active')).toHaveLength(26);
    expect(bedrock?.models?.every(({ capabilities }) => capabilities?.streaming !== true)).toBe(
      true,
    );
  });

  it('bundles five EVREN text deployments and four exact tool qualifications', () => {
    const definitions = bundledProviderDefinitions();
    const streamable = definitions.flatMap((definition) =>
      (definition.models ?? [])
        .filter((entry) => entry.capabilities?.streaming === true)
        .map((entry) => [
          definition.id,
          entry.route ?? 'default',
          entry.id,
          entry.capabilities?.tools,
        ]),
    );
    expect(streamable).toEqual([
      ['evren', 'default', 'deepseek-v4.1-flash', true],
      ['evren', 'default', 'gemma-4-31b', true],
      ['evren', 'default', 'glm-5.3', undefined],
      ['evren', 'default', 'qwen3-vl-30b', true],
      ['evren', 'default', 'qwen3.8-flash-next', true],
    ]);
  });

  it('preserves the effective EVREN wire profile qualified by the catalog receipts', () => {
    const evren = bundledProviderDefinitions().find(({ id }) => id === 'evren');
    if (evren === undefined) throw new Error('Missing EVREN catalog definition');
    for (const { id, route = 'default' } of evren.models ?? []) {
      expect(resolveProviderProfile(evren, route, id), id).toEqual({
        route: 'default',
        protocol: 'openai-chat',
        preset: 'openai-chat-compatible-v1',
        compat: {
          output_field: 'max_tokens',
          system_role: 'system',
          text_parts: 'string',
          stream_usage: 'include_usage',
          usage_layout: 'evren',
          tool_choice: 'omit',
          parallel_tools: 'omit',
          tool_strict: 'omit',
          structured_output: 'omit',
          reasoning_control: 'omit',
          reasoning_field: 'none',
          reasoning_continuation: 'off',
          prompt_cache: 'omit',
          error_profile: 'evren',
        },
      });
    }
  });
});

it('collapses only the shipped Anthropic display pair and keeps inventory and custom routes exact', () => {
  const alias = 'claude-haiku-4-5';
  const pin = alias + '-20251001';
  const lookalike = alias + '-20990101';
  const anthropic: ProviderDefinitionV1 = {
    ...provider,
    id: 'anthropic',
    protocol: 'anthropic-messages',
    auth: { mode: 'x-api-key' },
    base_url: 'https://api.anthropic.com/v1',
    models: [alias, pin, lookalike].map((id) => ({ ...model, id })),
  };
  const names = (presentation: 'picker' | 'inventory', official = true) =>
    projectPublishedBuiltInModels({
      presentation,
      roster: { definitions: [anthropic], catalogProviderIds: new Set(['anthropic']) },
      now: 123,
      providerSlug: (id) => id,
      observations: [],
      endpointBaseIdentity: () => (official ? 'https://api.anthropic.com' : undefined),
    }).map((row) => row.modelId);
  expect(names('picker')).toEqual([alias, lookalike]);
  expect(names('inventory')).toEqual([alias, pin, lookalike]);
  expect(names('picker', false)).toEqual([alias, pin, lookalike]);
});

// Golden evidence from fdb20f406, before evaluator extraction. All 29 rows
// include the effective protocol, controls, pricing disposition and limits.
it('preserves the packaged native inventory on official and custom connections', () => {
  const resolver = createProviderResolver({});
  const snapshot = {
    roster: { definitions: bundledProviderDefinitions(), catalogProviderIds: new Set<string>() },
    observations: [],
    providerSlug: (id: string) => id,
    now: Date.parse('2026-12-12T09:00:00Z'),
  };
  const digest = (endpointBaseIdentity: typeof resolver.endpointBaseIdentity) => {
    const entries = projectPublishedBuiltInModels({ ...snapshot, endpointBaseIdentity });
    expect(entries).toHaveLength(30);
    return createHash('sha256').update(canonicalJson(entries)).digest('hex');
  };
  expect(digest(resolver.endpointBaseIdentity)).toBe(
    '010f4e03970768f94bb3473e424419b5cf3906f6e8e4804912fe8748a62da154',
  );
  expect(digest(() => undefined)).toBe(
    '9d2e90a587ee9912657fd40bdc0f8eb2184d5376941ba401e054fe9e9d5638c2',
  );
});

it('isolates the eight catalog context references from runtime limits and custom endpoints', () => {
  const resolver = createProviderResolver({});
  const input = {
    roster: { definitions: bundledProviderDefinitions(), catalogProviderIds: new Set<string>() },
    observations: [],
    providerSlug: (id: string) => id,
    presentation: 'picker' as const,
    now: Date.parse('2026-12-19T09:00:00Z'),
  };
  const rows = projectPublishedBuiltInModels({
    ...input,
    endpointBaseIdentity: resolver.endpointBaseIdentity,
  });
  expect(
    rows.filter((row) => row.catalogRouteId !== 'default').map((row) => row.modelId),
  ).toContain('gpt-6.3-astra');
  for (const row of rows)
    expect(row.unverifiedWindow === true, row.modelId).toBe(row.catalogRouteId !== 'default');
  expect(rows.find((row) => row.modelId === 'gpt-5.4-mini')?.contextWindowTokens).toBe(400_000);
  const listed = rows.filter((entry) => entry.catalogContextReference !== undefined);
  expect(listed).toHaveLength(8);
  for (const entry of listed) {
    expect(entry).toMatchObject({
      provider: 'anthropic',
      catalogRouteId: 'default',
      catalogContextReference: 1_000_000,
    });
    expect(entry.contextWindowTokens).toBeUndefined();
  }
  for (const endpointBaseIdentity of [undefined, () => undefined, () => 'https://other.example']) {
    expect(
      projectPublishedBuiltInModels({ ...input, endpointBaseIdentity }).every(
        (entry) => entry.catalogContextReference === undefined && entry.unverifiedWindow,
      ),
    ).toBe(true);
  }
});
