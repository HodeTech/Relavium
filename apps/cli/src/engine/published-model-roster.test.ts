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
    expect(openai).toHaveLength(12);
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
    expect(bedrock?.models).toHaveLength(26);
    const deprecated = (bedrock?.models ?? [])
      .filter(({ status }) => status === 'deprecated')
      .map(({ id, route }) => [route ?? 'default', id]);
    expect(deprecated).toEqual([
      ['default', 'mistral.devstral-2-123b'],
      ['default', 'qwen.qwen3-coder-480b-a35b-v1:0'],
    ]);
    expect(bedrock?.models?.filter(({ status }) => status === 'active')).toHaveLength(24);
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
