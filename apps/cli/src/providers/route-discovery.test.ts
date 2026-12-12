import type { EgressDeps } from '@relavium/db';
import {
  ProviderDefinitionV1Schema,
  providerRouteCoordinates,
} from '@relavium/shared/provider-definition';
import { describe, expect, it, vi } from 'vitest';

import { ProviderRouteAdmissionError } from './approved-route.js';
import { discoverRouteModels } from './route-discovery.js';

const providerInput = {
  schema_version: 1,
  id: 'fixture-provider',
  name: 'Fixture',
  protocol: 'anthropic-messages',
  base_url: 'https://test.example.com/v1',
  auth: { mode: 'x-api-key' },
  discovery: {
    enabled: true,
    field_map: {
      id: '/id',
      context_tokens: '/limits/entire~1window',
      max_output_tokens: '/limits/max',
      tools: '/features/tools',
    },
  },
};
const ownedKey = 'fake-route-discovery-key';

function fixture(values: readonly unknown[], type = 'application/json') {
  const resolveHost = vi.fn<EgressDeps['resolveHost']>(() => Promise.resolve(['93.184.216.34']));
  let index = 0;
  const openConnection = vi.fn<EgressDeps['openConnection']>(() => {
    const body = new TextEncoder().encode(JSON.stringify(values[index++]));
    return Promise.resolve({
      status: 200,
      location: undefined,
      headers: { 'content-type': type },
      body: {
        async *[Symbol.asyncIterator]() {
          yield await Promise.resolve(body);
        },
      },
      dispose: vi.fn(),
    });
  });
  return { resolveHost, openConnection };
}

const first = {
  data: [
    {
      id: 'Example/Model',
      limits: { 'entire/window': 4096, max: 256 },
      features: { tools: false },
    },
  ],
  has_more: true,
  last_id: 'Example/Model',
};
const second = { data: [{ id: 'Example/model' }], has_more: false };

function request(input: unknown = providerInput) {
  const parsed = ProviderDefinitionV1Schema.parse(input);
  const route = providerRouteCoordinates(parsed, 'default');
  if (route === undefined) throw new Error('Missing route.');
  return {
    operation: 'discover' as const,
    route,
    discovery: parsed.discovery,
    assertCurrent: vi.fn(() => undefined),
    readCredential: vi.fn(() => Promise.resolve(ownedKey)),
  };
}

describe('reviewed account discovery dialects', () => {
  it.each([{ has_more: 'true' }, { next_cursor: 25 }, { nextPageToken: [] }, { has_more: true }])(
    'requires a complete terminal page from OpenAI-style listings (%j)',
    async (pagination) => {
      const input = request({
        ...providerInput,
        protocol: 'openai-chat',
        auth: { mode: 'bearer' },
      });
      const result = await discoverRouteModels(input, fixture([{ data: [], ...pagination }]));
      expect(result).toMatchObject({ kind: 'failed', reason: 'invalid_response' });
    },
  );

  it('follows only the native Anthropic cursor and preserves exact case and observed fields', async () => {
    const deps = fixture([first, second]);
    const input = request();
    const result = await discoverRouteModels(input, deps);
    expect(result).toEqual({
      kind: 'complete',
      models: [
        {
          id: 'Example/Model',
          contextTokens: 4096,
          maxOutputTokens: 256,
          capabilities: { tools: false },
        },
        { id: 'Example/model', capabilities: {} },
      ],
    });
    const hops = deps.openConnection.mock.calls.map(([hop]) => hop);
    expect(hops.map(({ url }) => url)).toEqual([
      'https://test.example.com/v1/models',
      'https://test.example.com/v1/models?after_id=Example%2FModel',
    ]);
    for (const hop of hops)
      expect(hop.headers).toMatchObject({
        'x-api-key': ownedKey,
        'anthropic-version': '2023-06-01',
      });
  });

  it('does not turn a Gemini input limit into a context window or infer support', async () => {
    const deps = fixture([
      {
        models: [{ name: 'models/gemini-fixture', inputTokenLimit: 2048, outputTokenLimit: 256 }],
      },
    ]);
    const input = request({
      ...providerInput,
      protocol: 'gemini',
      auth: { mode: 'x-goog-api-key' },
      discovery: {},
    });
    await expect(discoverRouteModels(input, deps)).resolves.toEqual({
      kind: 'complete',
      models: [{ id: 'gemini-fixture', maxOutputTokens: 256, capabilities: {} }],
    });
    expect(deps.openConnection.mock.calls[0]?.[0].headers).toEqual({
      accept: 'application/json',
      'x-goog-api-key': ownedKey,
    });
  });

  it.each(['credential_missing', 'keychain_unavailable'] as const)(
    'returns a local %s failure before opening the provider connection',
    async (reason) => {
      const deps = fixture([]);
      const input = request();
      input.readCredential.mockRejectedValueOnce(new ProviderRouteAdmissionError(reason));
      await expect(discoverRouteModels(input, deps)).resolves.toEqual({
        kind: 'failed',
        reason,
        models: [],
      });
      expect(deps.openConnection).not.toHaveBeenCalled();
    },
  );

  it('retains partial evidence for a repeated cursor without reaching a third page', async () => {
    const deps = fixture([first, { ...second, has_more: true, last_id: first.last_id }]);
    await expect(discoverRouteModels(request(), deps)).resolves.toMatchObject({
      kind: 'partial',
      reason: 'invalid_response',
    });
    expect(deps.openConnection).toHaveBeenCalledTimes(2);
  });

  it('never reuses or emits a returned secret, including cursor text', async () => {
    const deps = fixture([
      {
        ...first,
        data: [...first.data, { id: ownedKey }],
        last_id: ownedKey,
      },
    ]);
    const result = await discoverRouteModels(request(), deps);
    expect(result).toMatchObject({ kind: 'partial', reason: 'invalid_response' });
    expect(JSON.stringify(result)).not.toContain(ownedKey);
    expect(deps.openConnection).toHaveBeenCalledOnce();
  });

  it('discards cross-account pages when the environment credential changes', async () => {
    const deps = fixture([first, second]);
    const input = request();
    input.readCredential.mockResolvedValueOnce(ownedKey).mockResolvedValueOnce('other-fixture-key');
    await expect(discoverRouteModels(input, deps)).resolves.toMatchObject({
      kind: 'failed',
      reason: 'route_changed',
      models: [],
    });
    expect(deps.openConnection).toHaveBeenCalledOnce();
  });

  it('refuses the wrong operation and screens numeric limits before publication', async () => {
    const deps = fixture([
      { data: [{ id: 'Lab/Model', limits: { 'entire/window': 1731980 } }], has_more: false },
    ]);
    await expect(discoverRouteModels({ ...request(), operation: 'probe' }, deps)).resolves.toEqual({
      kind: 'failed',
      reason: 'operation_refused',
      models: [],
    });
    expect(deps.openConnection).not.toHaveBeenCalled();
    const selection = request();
    selection.readCredential.mockResolvedValue('73198');
    await expect(discoverRouteModels(selection, deps)).resolves.toEqual({
      kind: 'failed',
      reason: 'invalid_response',
      models: [],
    });
  });

  it('refuses a paginated result for a shape with no owned continuation operation', async () => {
    const deps = fixture([{ data: [{ id: 'Lab/UntrustedPage' }], has_more: true }]);
    const selection = request({
      ...providerInput,
      protocol: 'openai-chat',
      auth: { mode: 'bearer' },
      discovery: {},
    });
    await expect(discoverRouteModels(selection, deps)).resolves.toMatchObject({
      kind: 'partial',
      reason: 'invalid_response',
    });
    expect(deps.openConnection).toHaveBeenCalledOnce();
  });

  it('accepts a schema-valid empty result and leaves disabled discovery unsupported', async () => {
    const deps = fixture([{ data: [], has_more: false }]);
    await expect(discoverRouteModels(request(), deps)).resolves.toEqual({
      kind: 'complete',
      models: [],
    });
    await expect(
      discoverRouteModels({ ...request(), discovery: { enabled: false } }, deps),
    ).resolves.toEqual({ kind: 'unsupported' });
    expect(deps.openConnection).toHaveBeenCalledOnce();
  });

  it('cannot use a response with a missing inventory field as an empty account', async () => {
    const deps = fixture([{ has_more: false }]);
    await expect(discoverRouteModels(request(), deps)).resolves.toMatchObject({
      kind: 'failed',
      reason: 'invalid_response',
    });
  });
});
