import { expect, it, vi } from 'vitest';
import { createProfiledProvider, type StreamChunk } from '@relavium/llm';
import {
  ProviderDefinitionV1Schema,
  providerRouteCoordinates,
  resolveProviderProfile,
} from '@relavium/shared/provider-definition';

import { createProviderRouteTransport } from './route-transport.js';

const model = 'fixture';
const baseUrl = 'https://relay.example.com/v1';
const definition = ProviderDefinitionV1Schema.parse({
  schema_version: 1,
  id: 'laboratory',
  name: 'Laboratory',
  protocol: 'openai-responses',
  base_url: baseUrl,
  auth: { mode: 'bearer' },
});

function reviewed(body: Uint8Array, contentType: string, maxBytes?: number, path = '/responses') {
  const route = providerRouteCoordinates(definition, 'default');
  if (route === undefined) throw new Error('Missing fixture route.');
  const dispose = vi.fn();
  const fetch = createProviderRouteTransport(
    {
      route,
      operations: [{ method: 'POST', path }],
      assertCurrent: () => undefined,
      readCredential: () => Promise.resolve('synthetic-credential'),
      ...(maxBytes === undefined ? {} : { limits: { maxBytes } }),
    },
    {
      resolveHost: () => Promise.resolve(['93.184.216.34']),
      openConnection: () =>
        Promise.resolve({
          status: 200,
          location: undefined,
          headers: { 'content-type': contentType, 'content-length': String(body.byteLength) },
          body: {
            async *[Symbol.asyncIterator]() {
              for (let offset = 0; offset < body.length; offset += 65536)
                yield await Promise.resolve(body.subarray(offset, offset + 65536));
            },
          },
          dispose,
        }),
    },
  );
  return { fetch, dispose };
}

it('settles the maximum text after a Responses stream larger than the ordinary route budget', async () => {
  const profile = resolveProviderProfile(definition, 'default', model);
  if (profile === undefined) throw new Error('Missing fixture profile.');
  const delta = 'x'.repeat(16384);
  const text = delta.repeat(256);
  const events = [
    ...Array.from({ length: 256 }, () => ({ type: 'response.output_text.delta', delta })),
    {
      type: 'response.completed',
      response: {
        id: 'resp_fixture',
        model,
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
        usage: {
          input_tokens: 16,
          input_tokens_details: { cached_tokens: 3 },
          output_tokens: 4,
          output_tokens_details: { reasoning_tokens: 1 },
          total_tokens: 20,
        },
      },
    },
  ];
  const wire = Buffer.from(
    events
      .map(
        (event, sequence_number) =>
          'data: ' + JSON.stringify({ ...event, sequence_number }) + '\n\n',
      )
      .join(''),
  );
  expect(wire.byteLength).toBeGreaterThan(8 * 1024 * 1024);
  const { fetch, dispose } = reviewed(wire, 'text/event-stream; charset=utf-8');
  const adapter = createProfiledProvider({
    id: 'laboratory',
    model,
    baseUrl,
    profile,
    fetch,
    fetchChecksBeforeDispatch: true,
    support: {
      tools: false,
      streaming: true,
      parallelToolCalls: false,
      vision: false,
      promptCache: false,
      reasoning: false,
      media: {
        input: { image: false, audio: false, video: false, document: false },
        outputCombinations: [],
      },
    },
  });
  if (adapter === undefined) throw new Error('Missing fixture adapter.');
  let length = 0;
  let last: StreamChunk | undefined;
  for await (const chunk of adapter.stream(
    {
      model,
      system: '',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }],
      maxTokens: 32,
    },
    '',
  )) {
    if (chunk.type === 'text_delta') length += chunk.text.length;
    last = chunk;
  }
  expect(last).toMatchObject({
    type: 'stop',
    usage: { kind: 'complete', usage: { inputTokens: 13, outputTokens: 4 } },
  });
  expect(length).toBe(text.length);
  expect(dispose).toHaveBeenCalledOnce();
});

it.each([
  ['/responses', 'application/json', undefined],
  ['/chat/completions', 'text/event-stream', undefined],
  ['/responses', 'text/event-stream', 128],
] as const)('keeps the limit for %s %s (%s)', async (path, contentType, limit) => {
  const { fetch, dispose } = reviewed(
    Buffer.alloc((limit ?? 8 * 1024 * 1024) + 1),
    contentType,
    limit,
    path,
  );
  await expect(
    fetch(
      baseUrl + path,
      { method: 'POST', body: '{}' },
      { protectResponseCredential: () => undefined },
    ),
  ).rejects.toThrow(/configured limit/);
  expect(dispose).toHaveBeenCalledOnce();
});
