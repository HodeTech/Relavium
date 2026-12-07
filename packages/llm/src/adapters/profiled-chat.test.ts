import {
  ProviderDefinitionV1Schema,
  resolveProviderProfile,
} from '@relavium/shared/provider-definition';
import { describe, expect, it, vi } from 'vitest';

import type { LlmRequest, StreamChunk } from '../types.js';
import type { ProviderFetch } from './invocation-work.js';
import { createProfiledChatAdapter } from './profiled-chat.js';

const model = 'family/specific';
const request: LlmRequest = {
  model,
  system: 'Return a short reply.',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }],
  maxTokens: 28,
};
const structuredReply = {
  id: 'controlled-reply',
  model,
  choices: [{ index: 0, finish_reason: 'stop', message: { content: 'pong' } }],
};
function adapter(fetch: ProviderFetch, named = false) {
  const definition = ProviderDefinitionV1Schema.parse({
    schema_version: 1,
    id: 'controlled-chat',
    name: 'Controlled Chat',
    protocol: 'openai-chat',
    base_url: 'https://chat.example.test/api',
    auth: { mode: 'bearer' },
    ...(named
      ? {
          preset: 'openai-official-chat-v1',
          compat: { system_role: 'developer', text_parts: 'parts', tool_strict: false },
        }
      : {}),
  });
  const profile = resolveProviderProfile(definition, 'default', model);
  if (profile === undefined) throw new Error('Fixture profile unavailable.');
  return createProfiledChatAdapter({
    id: definition.id,
    model,
    baseUrl: definition.base_url,
    profile,
    fetch,
    support: {
      tools: true,
      streaming: true,
      parallelToolCalls: false,
      vision: false,
      reasoning: false,
      promptCache: false,
      media: {
        input: { image: false, video: false, audio: false, document: false },
        outputCombinations: [],
      },
    },
  });
}

function event(delta: object, finish_reason: string | null = null) {
  return {
    id: 'fixture-stream',
    model,
    choices: [{ index: 0, delta, finish_reason }],
  };
}

function events(chunks: readonly object[], done = true) {
  const data = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('');
  return new Response(data + (done ? 'data: [DONE]\n\n' : ''), {
    headers: { 'content-type': 'text/event-stream' },
  });
}

async function collect(iterable: AsyncIterable<StreamChunk>) {
  const chunks: StreamChunk[] = [];
  for await (const chunk of iterable) chunks.push(chunk);
  return chunks;
}

describe('portable Chat Completions wire', () => {
  it('serializes a named profile and protects the exact configured output cap', async () => {
    const send = vi.fn<ProviderFetch>(() => Promise.resolve(Response.json(structuredReply)));
    const provider = adapter(send, true);
    await provider.generate(request, 'unbound');
    const init = send.mock.calls[0]?.[1];
    expect(JSON.parse(typeof init?.body === 'string' ? init.body : '')).toEqual({
      model,
      messages: [
        { role: 'developer', content: [{ type: 'text', text: request.system }] },
        { role: 'user', content: [{ type: 'text', text: 'ping' }] },
      ],
      stream: false,
      max_completion_tokens: 28,
    });
    await expect(
      provider.generate({ ...request, providerOptions: { max_completion_tokens: 256 } }, ''),
    ).rejects.toMatchObject({ llmError: { kind: 'bad_request' } });
    expect(send).toHaveBeenCalledOnce();
  });

  it('normalizes a fragmented local function only after terminal data and omits generic optional fields', async () => {
    const reply = events([
      event({
        tool_calls: [{ index: 0, id: 'call_1', function: { name: 'echo', arguments: '{"text":' } }],
      }),
      event({ tool_calls: [{ index: 0, function: { arguments: '"çiçek"}' } }] }),
      event({}, 'tool_calls'),
    ]);
    const send = vi.fn<ProviderFetch>(() => Promise.resolve(reply));
    const chunks = await collect(
      adapter(send).stream(
        {
          ...request,
          toolChoice: 'auto',
          tools: [
            { name: 'echo', description: 'Echo a synthetic word.', parameters: { type: 'object' } },
          ],
        },
        '',
      ),
    );
    expect(chunks.map(({ type }) => type)).toEqual([
      'tool_call_start',
      'tool_call_delta',
      'tool_call_end',
      'stop',
    ]);
    expect(chunks[1]).toEqual({
      type: 'tool_call_delta',
      id: 'call_1',
      argsJsonDelta: '{"text":"çiçek"}',
    });
    const init = send.mock.calls[0]?.[1];
    const wire: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '');
    expect(wire).toMatchObject({ model, stream: true, max_tokens: 28 });
    for (const option of [
      'tool_choice',
      'parallel_tool_calls',
      'stream_options',
      'max_completion_tokens',
    ])
      expect(wire).not.toHaveProperty(option);
  });

  it('preserves an uncertain terminal reason without committing or falling back', async () => {
    const cases = [
      events([event({ content: 'partial' })], false),
      events([event({ content: 'pong' }, 'stop'), event({ content: 'late' })]),
      events([event({ content: 'pong' }, 'unknown')]),
    ];
    for (const reply of cases) {
      const chunks = await collect(adapter(() => Promise.resolve(reply)).stream(request, ''));
      expect(chunks.some(({ type }) => type === 'stop')).toBe(false);
      expect(chunks.at(-1)).toMatchObject({
        type: 'error',
        error: { kind: 'unknown', retryable: false },
      });
    }
  });
});
