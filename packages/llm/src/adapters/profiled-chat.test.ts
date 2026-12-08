import {
  ProviderDefinitionV1Schema,
  resolveProviderProfile,
} from '@relavium/shared/provider-definition';
import { describe, expect, it, vi } from 'vitest';

import { FallbackChain } from '../fallback-chain.js';
import { protectScopedProvider, scopedChargeUncertainty } from '../scoped-spending.js';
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
function adapter(fetch: ProviderFetch, named: boolean | 'deepseek' | 'evren' = false) {
  const definition = ProviderDefinitionV1Schema.parse({
    schema_version: 1,
    id: 'controlled-chat',
    name: 'Controlled Chat',
    protocol: 'openai-chat',
    base_url: 'https://chat.example.test/api',
    auth: { mode: 'bearer' },
    ...(named === 'deepseek' || named === 'evren'
      ? { compat: { usage_layout: named } }
      : named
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

function heldRoute(fetch: ProviderFetch) {
  const beforeDispatch = vi.fn();
  const finish = vi.fn(() => ({ kind: 'uncertain' as const }));
  const provider = protectScopedProvider(
    adapter(fetch),
    () => ({
      estimate: {
        unit: 'USD',
        scale: 8,
        reserved: 51,
        routeKey: 'fixture',
        priceSha256: 'fixture-price',
        inputLimit: 150,
        outputLimit: 28,
      },
      open: () => ({ beforeDispatch, finish }),
    }),
    () => undefined,
  );
  return { provider, beforeDispatch, finish };
}

describe('portable Chat Completions wire', () => {
  it.each([
    { status: 401, refusal: 401 },
    { status: 402, refusal: 402 },
    { status: 403, refusal: 403 },
    { status: 404, refusal: 404 },
    { status: 429, refusal: undefined },
    { status: 503, refusal: undefined },
  ])(
    'keeps the priced lease held on HTTP $status while preserving only an approved refusal status',
    async ({ status, refusal }) => {
      const send = vi.fn<ProviderFetch>(() =>
        Promise.resolve(
          Response.json({ status: 401, error: 'private provider payload' }, { status }),
        ),
      );
      const fallbackSend = vi.fn<ProviderFetch>();
      const { provider, beforeDispatch, finish } = heldRoute(send);
      const onAuthError = vi.fn(() => true);
      const sleep = vi.fn(() => Promise.resolve());
      const chain = new FallbackChain(
        [
          { provider, model, maxAttempts: 3 },
          { provider: adapter(fallbackSend), model, maxAttempts: 1 },
        ],
        { keyFor: () => '', onAuthError, sleep },
      );
      const result = await collect(chain.stream({ ...request, exactOneShot: true }));
      const publicError = {
        provider: provider.id,
        kind: 'bad_request',
        code: 'route_spend_uncertain',
        message: 'The provider charge could not be confirmed. The reservation remains held.',
        retryable: false,
        usage: { kind: 'missing', reason: 'invalid_fields' },
      };
      expect(result).toEqual([{ type: 'error', error: publicError }]);
      const error = result[0];
      if (error?.type !== 'error') throw new Error('Fixture expected a provider error.');
      expect(scopedChargeUncertainty(error.error)).toEqual(
        refusal === undefined ? {} : { refusalStatus: refusal },
      );
      expect(JSON.stringify(error.error)).not.toContain('private provider payload');
      expect(beforeDispatch).toHaveBeenCalledOnce();
      expect(finish).toHaveBeenCalledExactlyOnceWith({ kind: 'uncertain' });
      expect(send).toHaveBeenCalledOnce();
      expect(onAuthError).not.toHaveBeenCalled();
      expect(sleep).not.toHaveBeenCalled();
      expect(fallbackSend).not.toHaveBeenCalled();
    },
  );

  it('retains the governed charge uncertainty when earlier stream content committed the attempt', async () => {
    const send = vi.fn<ProviderFetch>(() =>
      Promise.resolve(events([event({ content: 'partial' })], false)),
    );
    const { provider, beforeDispatch, finish } = heldRoute(send);
    const chain = new FallbackChain([{ provider, model, maxAttempts: 3 }], {
      keyFor: () => '',
      sleep: () => Promise.resolve(),
    });
    const result = await collect(chain.stream(request));
    expect(result[0]).toEqual({ type: 'text_delta', text: 'partial' });
    const terminal = result.at(-1);
    if (terminal?.type !== 'error') throw new Error('Fixture expected a provider error.');
    expect(terminal.error).toMatchObject({ code: 'route_spend_uncertain', contentCommitted: true });
    expect(scopedChargeUncertainty(terminal.error)).toEqual({});
    expect(finish).toHaveBeenCalledOnce();
    expect(beforeDispatch).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  });

  it('retains terminal EVREN token usage independently of charge evidence', async () => {
    const usage = {
      prompt_tokens: 12,
      prompt_tokens_details: { cached_tokens: 0 },
      completion_tokens: 3,
      total_tokens: 15,
    };
    const provider = adapter(
      () =>
        Promise.resolve(
          events([
            event({ content: 'ok' }, 'stop'),
            { id: 'fixture-stream', model, choices: [], usage },
          ]),
        ),
      'evren',
    );
    const stop = (await collect(provider.stream(request, 'fixture'))).find(
      (chunk) => chunk.type === 'stop',
    );
    expect(stop?.usage).toMatchObject({
      kind: 'complete',
      usage: { inputTokens: 12, outputTokens: 3 },
    });
  });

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

  it('requires terminal usage evidence and retains counters when shape verification fails', async () => {
    const usage = {
      prompt_tokens: 8,
      prompt_tokens_details: { cached_tokens: 1 },
      completion_tokens: 3,
      total_tokens: 11,
    };
    const probe = (frames: readonly object[]) =>
      collect(adapter(() => Promise.resolve(events(frames))).stream(request, ''));
    const intermediate = await probe([{ ...event({ content: 'pong' }), usage }, event({}, 'stop')]);
    expect(intermediate.at(-1)).toMatchObject({
      type: 'stop',
      usage: { kind: 'partial', reason: 'interrupted', known: { inputTokens: 7 } },
    });
    const terminal = await probe([{ ...event({ content: 'pong' }, 'stop'), usage }]);
    expect(terminal.at(-1)).toMatchObject({ type: 'stop', usage: { kind: 'complete' } });
    const falseTotal = await probe([
      {
        ...event({ content: 'pong' }, 'stop'),
        usage: { ...usage, total_tokens: 900 },
      },
    ]);
    expect(falseTotal.at(-1)).toMatchObject({
      type: 'stop',
      usage: { kind: 'partial', reason: 'contradictory_fields' },
    });
    const invalid = await probe([{ ...event({ content: 'undelivered' }, 'invalid'), usage }]);
    expect(invalid.at(-1)).toMatchObject({
      type: 'error',
      error: { usage: { kind: 'partial', known: { inputTokens: 7 } } },
    });
  });

  it('preserves authoritative counters after a malformed tail and refuses a conflicting receipt', async () => {
    const usage = {
      prompt_tokens: 10,
      prompt_tokens_details: { cached_tokens: 0 },
      completion_tokens: 10,
      total_tokens: 20,
    };
    const terminal = { ...event({ content: 'pong' }, 'stop'), usage };
    const malformed = await collect(
      adapter(() => Promise.resolve(events([terminal, {}]))).stream(request, ''),
    );
    expect(malformed.at(-1)).toMatchObject({
      type: 'error',
      error: { usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 10 } } },
    });
    for (const trailingUsage of [
      {},
      'unusable',
      { completion_tokens: 2, prompt_tokens: 'invalid' },
      { prompt_tokens_details: { cached_tokens: 5 }, total_tokens: 4 },
      { prompt_tokens_details: { cached_tokens: 5 }, completion_tokens: 4, total_tokens: 8 },
      { completion_tokens_details: { reasoning_tokens: 7 }, total_tokens: 6 },
      { prompt_tokens: 8, completion_tokens_details: { reasoning_tokens: 7 }, total_tokens: 14 },
      { prompt_tokens_details: { audio_tokens: 9 }, completion_tokens: 2, total_tokens: 10 },
      { completion_tokens: 10 },
    ]) {
      const replay = { ...terminal, usage: trailingUsage };
      const provider = adapter(() => Promise.resolve(events([terminal, replay])));
      expect((await collect(provider.stream(request, ''))).at(-1)).toMatchObject({
        type: 'error',
        error: { usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 10 } } },
      });
    }
    const alternateUsage = { ...usage, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    for (const choices of [[], terminal.choices]) {
      const conflicting = await collect(
        adapter(() =>
          Promise.resolve(events([terminal, { ...terminal, choices, usage: alternateUsage }])),
        ).stream(request, ''),
      );
      expect(conflicting.at(-1)).toMatchObject({
        type: 'error',
        error: {
          usage: {
            kind: 'partial',
            reason: 'contradictory_fields',
            known: { inputTokens: 10, outputTokens: 10 },
          },
        },
      });
    }
    for (const usage of [
      { completion_tokens: 11 },
      { prompt_tokens: 11 },
      { prompt_tokens_details: { cached_tokens: 1 } },
      { total_tokens: 21 },
    ]) {
      const footer = { ...terminal, choices: [], usage };
      const conflictingPartial = adapter(() => Promise.resolve(events([terminal, footer])));
      expect((await collect(conflictingPartial.stream(request, ''))).at(-1)).toMatchObject({
        type: 'error',
        error: { usage: { kind: 'partial', reason: 'contradictory_fields' } },
      });
    }
    const incompleteFirst = adapter(() =>
      Promise.resolve(
        events([
          { ...terminal, usage: { prompt_tokens: 11 } },
          { ...terminal, choices: [] },
        ]),
      ),
    );
    expect((await collect(incompleteFirst.stream(request, ''))).at(-1)).toMatchObject({
      type: 'error',
      error: { usage: { kind: 'missing', reason: 'contradictory_fields' } },
    });
  });

  it('checks native cache partitions even when the provider omits gross input', async () => {
    const terminal = {
      ...event({ content: 'pong' }, 'stop'),
      usage: {
        prompt_cache_hit_tokens: 3,
        prompt_cache_miss_tokens: 13,
        completion_tokens: 4,
        total_tokens: 20,
      },
    };
    const footer = {
      ...terminal,
      choices: [],
      usage: {
        prompt_cache_hit_tokens: 1,
        prompt_cache_miss_tokens: 1,
        prompt_tokens_details: { audio_tokens: 3 },
        total_tokens: 3,
      },
    };
    const provider = adapter(() => Promise.resolve(events([terminal, footer])), 'deepseek');
    expect((await collect(provider.stream(request, ''))).at(-1)).toMatchObject({
      type: 'stop',
      usage: { kind: 'complete', usage: { inputTokens: 13, cacheReadTokens: 3, outputTokens: 4 } },
    });
  });

  it('keeps typed credential echoes out of observations and rejects display control sequences', async () => {
    const usage = {
      prompt_tokens: 1499710,
      prompt_tokens_details: { cached_tokens: 0 },
      completion_tokens: 2,
    };
    const byNumber = adapter((_target, _init, work) => {
      work?.protectResponseCredential?.('49971');
      return Promise.resolve(Response.json({ ...structuredReply, usage }));
    });
    const failure: unknown = await byNumber.generate(request, '').catch((error: unknown) => error);
    expect(failure).toMatchObject({ llmError: { code: 'protocol_invalid' } });
    expect(JSON.stringify(failure)).not.toContain('49971');
    const byDisplay = adapter((_target, _init, work) => {
      work?.protectResponseCredential?.('opaque-key');
      return Promise.resolve(events([event({ content: 'opaque-\u001b[0mkey' }, 'stop')]));
    });
    const chunks = await collect(byDisplay.stream(request, ''));
    expect(chunks.some(({ type }) => type === 'text_delta')).toBe(false);
    expect(chunks.at(-1)).toMatchObject({ type: 'error', error: { code: 'protocol_invalid' } });
  });

  it('refuses the exact dispatched credential even split across text frames', async () => {
    const nativeKey = 'synthetic-opaque-credential';
    const provider = adapter((_input, _init, work) => {
      work?.protectResponseCredential?.(nativeKey);
      return Promise.resolve(
        events([
          event({ content: 'readable synthetic-' }),
          event({ content: 'opaque-credential' }, 'stop'),
        ]),
      );
    });
    const chunks = await collect(provider.stream(request, 'unused'));
    expect(chunks[0]).toEqual({ type: 'text_delta', text: 'readable ' });
    expect(chunks.at(-1)).toMatchObject({
      type: 'error',
      error: { kind: 'unknown', code: 'protocol_invalid' },
    });
    expect(JSON.stringify(chunks)).not.toContain(nativeKey);
  });

  it.each(['generate', 'stream'] as const)(
    'does not advance an already dispatched %s after the chain deadline',
    async (mode) => {
      let sent: () => void = () => undefined;
      const started = new Promise<void>((resolve) => {
        sent = resolve;
      });
      const primary = adapter((_url, _init, work) => {
        work?.markChatDispatched?.();
        sent();
        return new Promise<Response>((_resolve, reject) => {
          work?.signal.addEventListener('abort', () => reject(new Error('controlled close')), {
            once: true,
          });
        });
      });
      const nextFetch = vi.fn<ProviderFetch>(() => Promise.resolve(Response.json(structuredReply)));
      const fallback = adapter(nextFetch);
      let expire: () => void = () => undefined;
      const chain = new FallbackChain(
        [
          { provider: primary, model, maxAttempts: 1 },
          { provider: fallback, model, maxAttempts: 1 },
        ],
        {
          keyFor: () => 'unused',
          sleep: () => Promise.resolve(),
          newAbortController: () => new AbortController(),
          setTimer(_ms, fire) {
            expire = fire;
            return () => undefined;
          },
        },
      );
      if (mode === 'generate') {
        const outcome = expect(chain.generate(request)).rejects.toMatchObject({
          llmError: { kind: 'unknown', code: 'outcome_unknown', retryable: false },
        });
        await started;
        expire();
        await outcome;
      } else {
        const outcome = collect(chain.stream(request));
        await started;
        expire();
        expect((await outcome).at(-1)).toMatchObject({
          type: 'error',
          error: { kind: 'unknown', code: 'outcome_unknown', retryable: false },
        });
      }
      expect(nextFetch).not.toHaveBeenCalled();
    },
  );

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
