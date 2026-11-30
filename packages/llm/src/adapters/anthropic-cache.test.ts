import { describe, expect, it, vi } from 'vitest';

import type { LlmRequest } from '../types.js';
import { createAnthropicAdapter } from './anthropic.js';

const model = 'claude-haiku-5-5';
const text = (value: string) => ({
  type: 'text' as const,
  text: value,
  cacheBreakpoint: true as const,
});
const base: LlmRequest = {
  model,
  system: 'Synthetic system.',
  maxTokens: 43,
  messages: [{ role: 'user', content: [text('Prefix.')] }],
};
const directive = { type: 'ephemeral' };

async function capture(request: LlmRequest): Promise<unknown> {
  let sent: unknown;
  const provider = createAnthropicAdapter({
    fetch: (_input, init) => {
      if (typeof init?.body !== 'string') throw new Error('Expected a JSON request.');
      sent = JSON.parse(init.body);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: 'msg_fixture',
            type: 'message',
            role: 'assistant',
            model: request.model,
            content: [{ type: 'text', text: 'done' }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: {
              input_tokens: 2,
              output_tokens: 1,
              cache_read_input_tokens: 3,
              cache_creation_input_tokens: 4,
            },
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
      );
    },
  });
  await provider.generate(request, 'fixture');
  if (sent === undefined) throw new Error('The SDK never sent a request.');
  return sent;
}

describe('Anthropic native cache controls', () => {
  it('rejects invalid cache options before the SDK sends a request', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const provider = createAnthropicAdapter({ fetch });
    const invalid = { ...base };
    Object.defineProperty(invalid, 'cache', {
      enumerable: true,
      value: { enabled: true, ttl: '2h' },
    });
    await expect(provider.generate(invalid, 'fixture')).rejects.toMatchObject({
      code: 'unsupported_request_data',
    });
    const chunks = [];
    for await (const chunk of provider.stream(invalid, 'fixture')) chunks.push(chunk);
    expect(chunks).toMatchObject([{ type: 'error', error: { kind: 'bad_request' } }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps exactly three explicit boundaries in the folded messages and uses one TTL', async () => {
    const body = await capture({
      ...base,
      cache: { enabled: true, ttl: '1h' },
      messages: [
        { role: 'user', content: [text(''), text('First.')] },
        { role: 'user', content: [text('Second.'), text('Third.'), text('Fourth.')] },
      ],
    });
    const oneHour = { ...directive, ttl: '1h' };
    expect(body).toEqual({
      model,
      max_tokens: 43,
      system: 'Synthetic system.',
      stream: false,
      cache_control: oneHour,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '' },
            { type: 'text', text: 'First.', cache_control: oneHour },
            { type: 'text', text: 'Second.', cache_control: oneHour },
            { type: 'text', text: 'Third.', cache_control: oneHour },
            { type: 'text', text: 'Fourth.' },
          ],
        },
      ],
    });
  });

  it.each([
    { label: 'absent', request: base },
    { label: 'off', request: { ...base, cache: { enabled: false } } },
    {
      label: 'an unpriced model',
      request: { ...base, model: 'unpriced-model', cache: { enabled: true } },
    },
    {
      label: 'priced by a different provider',
      request: { ...base, model: 'gpt-5.6', cache: { enabled: true } },
    },
  ])('removes every native directive when the hint is $label', async ({ request }) => {
    const body = await capture({
      ...request,
      providerOptions: {
        cache_control: { ...directive, ttl: '1h' },
        tools: [
          { name: 'native_tool', input_schema: { type: 'object' }, cache_control: directive },
        ],
        extra: { levels: [[{ cache_control: directive, unrelated: 'preserved' }]] },
        metadata: { user_id: 'synthetic-user' },
      },
    });
    expect(JSON.stringify(body)).not.toContain('"cache_control"');
    expect(body).toMatchObject({
      max_tokens: 43,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Prefix.' }] }],
      tools: [{ name: 'native_tool', input_schema: { type: 'object' } }],
      extra: { levels: [[{ unrelated: 'preserved' }]] },
      metadata: { user_id: 'synthetic-user' },
    });
  });

  it('preserves authored data and keeps the canonical directive authoritative', async () => {
    const value = { cache_control: 'application data', status: 'same value' };
    const body = await capture({
      ...base,
      cache: { enabled: true },
      messages: [
        ...base.messages,
        {
          role: 'assistant',
          content: [{ type: 'tool_call', id: 'doc_fixture', name: 'set_value', args: value }],
        },
        {
          role: 'tool',
          content: [{ type: 'tool_result', toolCallId: 'doc_fixture', result: 'ok' }],
        },
      ],
      providerOptions: {
        cache_control: { ...directive, ttl: '1h' },
        extra: { aliased: value },
        tools: [
          {
            name: 'set_value',
            input_schema: { type: 'object', properties: { cache_control: { type: 'string' } } },
            cache_control: { ...directive, ttl: '1h' },
          },
        ],
      },
    });
    expect(body).toMatchObject({
      cache_control: directive,
      messages: [
        { content: [{ type: 'text', text: 'Prefix.', cache_control: directive }] },
        { content: [{ type: 'tool_use', input: value }] },
        { content: [{ type: 'tool_result' }] },
      ],
      extra: { aliased: { status: 'same value' } },
      tools: [{ input_schema: { properties: { cache_control: { type: 'string' } } } }],
    });
    expect(JSON.stringify(body)).not.toContain('"ttl"');
    expect(value.cache_control).toBe('application data');
  });
});
