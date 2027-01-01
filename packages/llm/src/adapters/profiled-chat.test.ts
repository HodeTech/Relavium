import {
  ProviderDefinitionV1Schema,
  resolveProviderProfile,
} from '@relavium/shared/provider-definition';
import { describe, expect, it, vi } from 'vitest';

import { LlmProviderError } from '../llm-error.js';
import { prepareOutputCapPlan } from '../output-cap.js';
import { validTitleWire } from '../title-route.js';
import { CostTracker } from '../cost-tracker.js';
import { bindReviewedEfforts } from '../reasoning-wire.js';
import { FallbackChain } from '../fallback-chain.js';
import {
  protectScopedProvider,
  prepareScopedSpend,
  bindScopedSpend,
  scopedChargeUncertainty,
  routeInputLimit,
  type ScopedSpendOwner,
  supportsChatTitle,
} from '../scoped-spending.js';
import type { LlmRequest, StreamChunk } from '../types.js';
import { withChatDispatchObserver, type ProviderFetch } from './invocation-work.js';
import type { ProfiledRouteBinding } from './profiled-route-call.js';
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
function adapter(
  fetch: ProviderFetch,
  named: boolean | 'deepseek' | 'evren' | 'buffered' | 'nested' | 'tokenhub' = false,
  authenticated = false,
  singleToolCallOnly = false,
  limits: Pick<
    ProfiledRouteBinding,
    | 'defaultChatOutput'
    | 'outputLimit'
    | 'accountOutputLimit'
    | 'reportedInputLimit'
    | 'sharedContextLimit'
  > = {},
  endpoint?: string,
) {
  const definition = ProviderDefinitionV1Schema.parse({
    schema_version: 1,
    id: 'controlled-chat',
    name: 'Controlled Chat',
    protocol: 'openai-chat',
    base_url: 'https://chat.example.test/api',
    auth: { mode: 'bearer' },
    ...(named === 'buffered'
      ? { compat: { parallel_tools: 'boolean', reasoning_field: 'reasoning_content' } }
      : named === 'evren'
        ? {
            compat: {
              usage_layout: named,
              reasoning_control: 'evren-thinking',
              reasoning_field: 'reasoning_content',
              stream_usage: 'include_usage',
            },
          }
        : named === 'deepseek'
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
    ...limits,
    id: definition.id,
    model,
    baseUrl: endpoint ?? definition.base_url,
    ...(endpoint ? { fetchChecksBeforeDispatch: true } : {}),
    profile,
    ...(named === 'evren'
      ? { effortValues: { off: 'disabled', medium: 'medium', high: 'high' } }
      : {}),
    ...(named === 'nested'
      ? { nestedReasoningEffort: true as const, effortValues: { high: 'high' } }
      : {}),
    ...(named === 'tokenhub' ? { effortValues: { off: 'no_think', high: 'high' } } : {}),
    ...(singleToolCallOnly ? { singleToolCallOnly: true as const } : {}),
    ...(authenticated ? {} : { credentialMode: 'none' as const }),
    fetch,
    support: {
      tools: true,
      streaming: true,
      parallelToolCalls: named === 'buffered',
      vision: named === 'evren',
      reasoning: named === 'evren' || named === 'nested' || named === 'tokenhub',
      promptCache: named === 'evren',
      media: {
        input: {
          image: named === 'evren',
          video: named === 'evren',
          audio: false,
          document: false,
        },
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

function heldRoute(
  fetch: ProviderFetch,
  buffered = false,
  amount?: number,
  sharedContextLimit?: number,
  accountCurrent?: () => boolean,
  reserved = 51,
  noCharge = false,
  unit: 'USD' | 'UNPRICED' = 'USD',
) {
  const beforeDispatch = vi.fn();
  const finish = vi.fn(() =>
    amount === undefined ? { kind: 'uncertain' as const } : { kind: 'settled' as const, amount },
  );
  const provider = protectScopedProvider(
    adapter(
      fetch,
      false,
      false,
      false,
      sharedContextLimit === undefined ? {} : { sharedContextLimit },
    ),
    () => ({
      estimate: {
        unit,
        scale: unit === 'USD' ? 8 : 0,
        reserved,
        ...(noCharge ? { noCharge: true as const } : {}),
        routeKey: 'fixture',
        priceSha256: 'fixture-price',
        inputLimit: 150,
        outputLimit: 28,
      },
      ...(buffered ? { requireUsageResponse: true as const } : {}),
      open: () => ({ beforeDispatch, finish }),
    }),
    () => undefined,
    undefined,
    accountCurrent,
  );
  return { provider, beforeDispatch, finish };
}

describe('portable Chat Completions wire', () => {
  it('checks only the session that used a reviewed account', () => {
    const current = vi.fn(() => true);
    const { provider } = heldRoute(
      () => Promise.reject(new Error('Unexpected request')),
      false,
      undefined,
      undefined,
      current,
    );
    const lifetime = {};
    expect(provider.recipientCurrent?.(lifetime)).toBe(true);
    expect(current).not.toHaveBeenCalled();
    expect(provider.credentialCurrent?.('fixture', lifetime)).toBe(true);
    expect(provider.recipientCurrent?.(lifetime)).toBe(true);
    current.mockReturnValue(false);
    expect(provider.recipientCurrent?.(lifetime)).toBe(false);
    expect(provider.recipientCurrent?.({})).toBe(true);
    expect(current).toHaveBeenCalledTimes(2);
  });

  it('uses the preferred bound only for omitted output, independently of the hard ceiling', async () => {
    const send = vi.fn<ProviderFetch>(() => Promise.resolve(Response.json(structuredReply)));
    const chat = adapter(send, false, false, false, { defaultChatOutput: 16, outputLimit: 32 });
    await chat.generate({ model, messages: request.messages }, '');
    await chat.generate(request, '');
    await expect(chat.generate({ ...request, maxTokens: 33 }, '')).rejects.toBeInstanceOf(
      LlmProviderError,
    );
    expect(send).toHaveBeenCalledTimes(2);
    const wires = send.mock.calls.map(([, init]): unknown =>
      JSON.parse(typeof init?.body === 'string' ? init.body : '{}'),
    );
    expect(wires).toMatchObject([{ max_tokens: 16 }, { max_tokens: 28 }]);
  });

  it.each([
    ['stop', '', 0],
    ['length', null, 28],
    ['length', 'fragment', 20],
    ['stop', 'complete', 20],
  ] as const)(
    'keeps the terminal reason and usage for JSON and SSE (%s, content %s)',
    async (finish_reason, content, reasoning) => {
      const usage = {
        prompt_tokens: 12,
        prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens: 28,
        completion_tokens_details: { reasoning_tokens: reasoning },
        total_tokens: 40,
      };
      const json = adapter(() =>
        Promise.resolve(
          Response.json({
            ...structuredReply,
            choices: [{ index: 0, finish_reason, message: { content } }],
            usage,
          }),
        ),
      );
      const stream = adapter(() =>
        Promise.resolve(
          events([
            event({ content }, finish_reason),
            { id: 'fixture-stream', model, choices: [], usage },
          ]),
        ),
      );
      const expected = {
        requestEvidence: { effort: 'omitted', outputTokens: 28 },
        stopReason: finish_reason,
        usage: {
          kind: 'complete',
          usage: { inputTokens: 12, outputTokens: 28, reasoningTokens: reasoning },
        },
      };
      const result = await json.generate(request, '');
      expect(result).toMatchObject(expected);
      expect(result.content).toEqual(content ? [{ type: 'text', text: content }] : []);
      const chunks = await collect(stream.stream(request, ''));
      expect(chunks.at(-1)).toMatchObject({ type: 'stop', ...expected });
      expect(chunks.slice(0, -1)).toEqual(content ? [{ type: 'text_delta', text: content }] : []);
    },
  );

  it.each([
    [undefined, 4096, 'high'],
    [16384, 16384, 'high'],
    [512, 512, 'high'],
    [32768, 16384, 'omitted'],
  ] as const)(
    'matches both terminal receipts to the reviewed wire for %s requested tokens',
    async (maxTokens, outputTokens, effort) => {
      const usage = {
        prompt_tokens: 30,
        prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens: 12,
        completion_tokens_details: { reasoning_tokens: 12 },
        total_tokens: 42,
      };
      const message = { content: null };
      const send = vi
        .fn<ProviderFetch>()
        .mockResolvedValueOnce(
          Response.json({
            ...structuredReply,
            choices: [{ index: 0, finish_reason: 'length', message }],
            usage,
          }),
        )
        .mockResolvedValueOnce(
          events([event(message, 'length'), { id: 'fixture-stream', model, choices: [], usage }]),
        );
      const provider = bindReviewedEfforts(
        adapter(send, 'nested', false, false, {
          defaultChatOutput: 4096,
          outputLimit: 65536,
          accountOutputLimit: 16384,
        }),
        model,
        { high: 'high' },
      );
      const chain = new FallbackChain([{ provider, model, maxAttempts: 1 }], {
        keyFor: () => '',
        sleep: () => Promise.resolve(),
      });
      const req: LlmRequest = {
        model,
        messages: request.messages,
        maxTokens,
        reasoningEffort: effort === 'omitted' ? 'medium' : effort,
      };
      const result = await chain.generate(req);
      const chunks = await collect(chain.stream(req));
      const expected = {
        stopReason: 'length',
        requestEvidence: { effort, outputTokens },
        usage: {
          kind: 'complete',
          usage: { inputTokens: 30, outputTokens: 12, reasoningTokens: 12 },
        },
      };
      expect(result).toMatchObject({ ...expected, content: [] });
      expect(chunks).toMatchObject([{ type: 'stop', ...expected }]);
      expect(send).toHaveBeenCalledTimes(2);
      for (const [, init] of send.mock.calls) {
        const body: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
        expect(body).toMatchObject({ max_completion_tokens: outputTokens });
        if (effort === 'omitted') expect(body).not.toHaveProperty('reasoning');
        else expect(body).toMatchObject({ reasoning: { effort } });
      }
    },
  );

  it('keeps refusals distinct from empty answers when neither transport has usage', async () => {
    const message = { content: null, refusal: 'private refusal' };
    const send = vi
      .fn<ProviderFetch>()
      .mockResolvedValueOnce(
        Response.json({
          ...structuredReply,
          choices: [{ index: 0, finish_reason: 'stop', message }],
        }),
      )
      .mockResolvedValueOnce(events([event(message, 'stop')]));
    const chat = adapter(send);
    const expected = {
      stopReason: 'content_filter',
      requestEvidence: { effort: 'omitted', outputTokens: 28 },
      usage: { kind: 'missing' },
    };
    expect(await chat.generate(request, '')).toMatchObject({ ...expected, content: [] });
    expect(await collect(chat.stream(request, ''))).toMatchObject([{ type: 'stop', ...expected }]);
  });

  it('refuses cap omission without a reviewed output bound in either transport', async () => {
    const send = vi.fn<ProviderFetch>();
    const provider = adapter(send);
    const uncapped = { model, messages: request.messages };
    await expect(provider.generate(uncapped, '')).rejects.toMatchObject({
      llmError: { kind: 'bad_request' },
    });
    expect(await collect(provider.stream(uncapped, ''))).toMatchObject([
      { type: 'error', error: { kind: 'bad_request' } },
    ]);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    { error: { code: 'failure' } },
    { choice: { error: {} } },
    { message: { error: {} } },
    { message: { function_call: { name: 'extra', arguments: '{}' } } },
    { message: { audio: {} } },
  ])(
    'rejects conflicting fields before projecting a JSON or streaming reply %#',
    async ({ error, choice, message }) => {
      const part = { role: 'assistant', content: 'PRIVATE', ...message };
      const base = { index: 0, finish_reason: 'stop', ...choice };
      const payload = { ...structuredReply, error, choices: [{ ...base, message: part }] };
      const json = adapter(() => Promise.resolve(Response.json(payload)));
      const stream = adapter(() =>
        Promise.resolve(events([{ ...payload, choices: [{ ...base, delta: part }] }])),
      );
      const expected = { code: 'protocol_invalid', retryable: false };
      for (const req of [request, { ...request, exactOneShot: true as const }]) {
        await expect(json.generate(req, 'fixture')).rejects.toMatchObject({ llmError: expected });
        const chunks = await collect(stream.stream(req, 'fixture'));
        expect(chunks).toMatchObject([{ type: 'error', error: expected }]);
        expect(JSON.stringify(chunks)).not.toContain('PRIVATE');
      }
    },
  );

  it.each(['delta', 'done'])('rejects an SSE error on a tool %s frame', async (at) => {
    const call = { index: 0, id: 'f1', function: { name: 'echo', arguments: '{}' } };
    const data = JSON.stringify(event({ tool_calls: [call] }, 'tool_calls'));
    const failure = 'event: error\n';
    const wire =
      (at === 'delta' ? failure : '') +
      'data: ' +
      data +
      '\n\n' +
      (at === 'done' ? failure : '') +
      'data: [DONE]\n\n';
    const provider = adapter(() =>
      Promise.resolve(
        new Response(wire, {
          headers: { 'content-type': 'text/event-stream' },
        }),
      ),
    );
    const tools = [{ name: 'echo', parameters: { type: 'object' as const } }];
    expect(await collect(provider.stream({ ...request, tools }, ''))).toMatchObject([
      { type: 'error', error: { code: 'protocol_invalid', retryable: false } },
    ]);
  });

  it('withholds a pending tool call if a usage footer also reports an error', async () => {
    const call = { index: 0, id: 'f1', function: { name: 'echo', arguments: '{}' } };
    const provider = adapter(() =>
      Promise.resolve(
        events([
          event({ tool_calls: [call] }, 'tool_calls'),
          {
            id: 'fixture-stream',
            model,
            choices: [],
            usage: {
              prompt_tokens: 2,
              completion_tokens: 3,
              prompt_tokens_details: { cached_tokens: 0 },
            },
            error: { message: 'PRIVATE' },
          },
        ]),
      ),
    );
    const tools = [{ name: 'echo', parameters: { type: 'object' as const } }];
    expect(await collect(provider.stream({ ...request, tools }, ''))).toMatchObject([
      { type: 'error', error: { code: 'protocol_invalid', usage: { kind: 'partial' } } },
    ]);
  });

  it.each(['off', 'high'] as const)(
    'accounts for a missing reasoning subtotal with TokenHub effort %s',
    async (reasoningEffort) => {
      const usage = {
        prompt_tokens: 12,
        prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens: 3,
        total_tokens: 15,
      };
      const send = vi.fn<ProviderFetch>(() =>
        Promise.resolve(
          events([
            event({ content: 'ok', error: null, function_call: null, audio: null }, 'stop'),
            { id: 'fixture-stream', model, choices: [], usage, error: null },
          ]),
        ),
      );
      const chunks = await collect(
        adapter(send, 'tokenhub').stream({ ...request, reasoningEffort }, ''),
      );
      const body = send.mock.calls[0]?.[1]?.body;
      expect(JSON.parse(typeof body === 'string' ? body : '')).toHaveProperty(
        'reasoning_effort',
        reasoningEffort === 'off' ? 'no_think' : 'high',
      );
      expect(chunks.at(-1)).toMatchObject({
        type: 'stop',
        usage:
          reasoningEffort === 'off'
            ? { kind: 'complete', usage: { inputTokens: 12, outputTokens: 3 } }
            : { kind: 'partial', reason: 'missing_fields' },
      });
    },
  );

  it('sends only the requested nested reasoning effort on a reviewed Chat route', async () => {
    const send = vi.fn<ProviderFetch>(() => Promise.resolve(Response.json(structuredReply)));
    await adapter(send, 'nested').generate({ ...request, reasoningEffort: 'high' }, 'fixture');
    const init = send.mock.calls[0]?.[1];
    const body: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '');
    expect(body).toHaveProperty('reasoning.effort', 'high');
    expect(body).not.toHaveProperty('reasoning_effort');
  });
  it.each([
    { status: 400, refusal: 400 },
    { status: 409, refusal: 409 },
    { status: 413, refusal: 413 },
    { status: 422, refusal: 422 },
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
        usage: { kind: 'missing', reason: 'not_reported' },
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

  it('rejects an unprotected reply from an authenticated transport before exposing output', async () => {
    const provider = adapter(
      () => Promise.resolve(events([event({ content: 'unverified' }, 'stop')])),
      false,
      true,
    );
    expect(await collect(provider.stream(request, ''))).toMatchObject([
      { type: 'error', error: { code: 'protocol_invalid' } },
    ]);
  });

  it('projects a single metered JSON reply into reasoning, text, parallel tools and the usage stop', async () => {
    const usage = {
      prompt_tokens: 8,
      prompt_tokens_details: { cached_tokens: 0 },
      completion_tokens: 4,
    };
    const send = vi.fn<ProviderFetch>(() =>
      Promise.resolve(
        Response.json({
          ...structuredReply,
          usage,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                content: 'ok',
                reasoning_content: 'thinking',
                tool_calls: ['a', 'b'].map((id) => ({
                  id,
                  type: 'function',
                  function: { name: 'echo', arguments: '{}' },
                })),
              },
            },
          ],
        }),
      ),
    );
    const finish = vi.fn(() => ({ kind: 'settled' as const, amount: 12 }));
    const provider = protectScopedProvider(
      adapter(send, 'buffered'),
      () => ({
        estimate: {
          unit: 'fixture:credit',
          scale: 3,
          reserved: 100,
          routeKey: 'fixture',
          priceSha256: 'test',
          inputLimit: 100,
          outputLimit: 28,
        },
        requireUsageResponse: true,
        open: () => ({ beforeDispatch: () => undefined, finish }),
      }),
      () => undefined,
    );
    const onAttempt = vi.fn();
    const recordScopedUsd = vi.fn();
    const chain = new FallbackChain([{ provider, model, maxAttempts: 2 }], {
      keyFor: () => '',
      sleep: () => Promise.resolve(),
      onAttempt,
      costTracker: { record: vi.fn(), recordScopedUsd },
    });
    const chunks = await collect(
      chain.stream({
        ...request,
        tools: [{ name: 'echo', description: 'Echo', parameters: { type: 'object' } }],
      }),
    );
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[1]?.body).toContain('"stream":false');
    expect(finish).toHaveBeenCalledExactlyOnceWith({
      kind: 'measured',
      usage: { kind: 'complete', usage: { inputTokens: 8, cacheReadTokens: 0, outputTokens: 4 } },
    });
    expect(chunks.map((chunk) => chunk.type)).toEqual([
      'reasoning_start',
      'reasoning_delta',
      'reasoning_end',
      'text_delta',
      'tool_call_start',
      'tool_call_delta',
      'tool_call_end',
      'tool_call_start',
      'tool_call_delta',
      'tool_call_end',
      'stop',
    ]);
    expect(chunks.at(-1)).toMatchObject({
      stopReason: 'tool_use',
      requestEvidence: { effort: 'omitted', outputTokens: 28 },
      usage: { kind: 'complete' },
    });
    expect(recordScopedUsd).not.toHaveBeenCalled();
    expect(onAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'succeeded', priced: false }),
    );
  });

  it('keeps the actionable refusal status on a held generated charge', async () => {
    const { provider, finish } = heldRoute(() =>
      Promise.resolve(new Response(null, { status: 402 })),
    );
    const chain = new FallbackChain([{ provider, model, maxAttempts: 1 }], {
      keyFor: () => '',
      sleep: () => Promise.resolve(),
    });
    const diagnostic = await chain.generate(request).catch((cause: unknown) => cause);
    if (!(diagnostic instanceof LlmProviderError)) throw new Error('Expected a refusal');
    expect(scopedChargeUncertainty(diagnostic.llmError)).toEqual({ refusalStatus: 402 });
    expect(finish).toHaveBeenCalledExactlyOnceWith({ kind: 'uncertain' });
  });

  it('accepts ordinary CRLF and directional marks while screening displayed text', async () => {
    for (const text of ['one\r\ntwo\u200e', 'opaque-\u200ekey']) {
      const provider = adapter((_url, _init, work) => {
        work?.protectResponseCredential?.('opaque-key');
        return Promise.resolve(events([event({ content: text }, 'stop')]));
      });
      const chunks = await collect(provider.stream(request, ''));
      if (text.startsWith('one')) {
        expect(
          chunks
            .filter((chunk) => chunk.type === 'text_delta')
            .map((chunk) => chunk.text)
            .join(''),
        ).toBe('one\ntwo');
        expect(chunks.at(-1)).toMatchObject({ type: 'stop' });
      } else expect(chunks).toMatchObject([{ type: 'error', error: { code: 'protocol_invalid' } }]);
    }
  });

  it('closes a keep-alive stream after the done marker', async () => {
    const cancel = vi.fn();
    const wire = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            'data: ' + JSON.stringify(event({ content: 'ok' }, 'stop')) + '\n\ndata: [DONE]\n\n',
          ),
        );
      },
      cancel,
    });
    const provider = adapter(() =>
      Promise.resolve(new Response(wire, { headers: { 'content-type': 'text/event-stream' } })),
    );
    expect((await collect(provider.stream(request, ''))).at(-1)).toMatchObject({ type: 'stop' });
    expect(cancel).toHaveBeenCalledOnce();
  }, 1000);

  it.each([
    { unit: 'USD', noCharge: true },
    { unit: 'USD', noCharge: false },
    { unit: 'UNPRICED', noCharge: false },
  ] as const)(
    'reports a zero reservation as free only with a reviewed marker ($unit, $noCharge)',
    async ({ unit, noCharge }) => {
      const send = vi.fn<ProviderFetch>(() => Promise.reject(new Error('private failure')));
      const { provider, finish } = heldRoute(
        send,
        false,
        undefined,
        undefined,
        undefined,
        0,
        noCharge,
        unit,
      );
      const fallbackSend = vi.fn<ProviderFetch>();
      const chain = new FallbackChain(
        [
          { provider, model, maxAttempts: 3 },
          { provider: adapter(fallbackSend), model, maxAttempts: 1 },
        ],
        { keyFor: () => '', sleep: () => Promise.resolve() },
      );
      const result = await collect(chain.stream({ ...request, exactOneShot: true }));
      const terminal = result.at(-1);
      if (terminal?.type !== 'error') throw new Error('No terminal failure');
      expect(terminal.error.message.includes('No-charge route. No amount reserved.')).toBe(
        noCharge,
      );
      expect(terminal.error.message).not.toContain('remains held');
      expect(scopedChargeUncertainty(terminal.error)).toEqual(noCharge ? { noCharge: true } : {});
      expect(terminal.error.retryable).toBe(false);
      expect(send).toHaveBeenCalledOnce();
      expect(finish).toHaveBeenCalledOnce();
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

  it.each(['off', 'medium', undefined] as const)(
    'passes EVREN effort %s once and reads cache and reasoning frames',
    async (effort) => {
      const send = vi.fn<ProviderFetch>(() =>
        Promise.resolve(
          events([
            event({ reasoning: 'trace' }),
            event({ content: 'done' }, 'stop'),
            {
              id: 'fixture-stream',
              model,
              choices: [],
              usage: {
                prompt_tokens: 12,
                prompt_tokens_details: { cached_tokens: 5 },
                completion_tokens_details: { reasoning_tokens: 1 },
                completion_tokens: 3,
                total_tokens: 15,
              },
            },
          ]),
        ),
      );
      const chunks = await collect(
        adapter(send, 'evren').stream(
          { ...request, ...(effort ? { reasoningEffort: effort } : {}) },
          'fixture',
        ),
      );
      const raw = send.mock.calls[0]?.[1]?.body;
      const body: unknown = JSON.parse(typeof raw === 'string' ? raw : '');
      expect(body).toMatchObject({ stream_options: { include_usage: true } });
      if (effort === 'off') expect(body).toHaveProperty('thinking', false);
      else expect(body).not.toHaveProperty('thinking');
      if (effort === 'medium') expect(body).toHaveProperty('reasoning_effort', 'medium');
      else expect(body).not.toHaveProperty('reasoning_effort');
      expect(chunks).toContainEqual(
        expect.objectContaining({ type: 'reasoning_delta', text: 'trace' }),
      );
      expect(chunks.at(-1)).toMatchObject({
        type: 'stop',
        usage: { kind: 'complete', usage: { inputTokens: 7, cacheReadTokens: 5, outputTokens: 3 } },
      });
    },
  );

  it('sends only inline user media on EVREN and refuses surplus videos before fetch', async () => {
    const send = vi.fn<ProviderFetch>(() => Promise.resolve(Response.json(structuredReply)));
    const provider = adapter(send, 'evren');
    const media = {
      type: 'media',
      mimeType: 'video/mp4',
      source: { kind: 'base64', data: 'YQ==' },
    } as const;
    await provider.generate(
      { ...request, messages: [{ role: 'user', content: [media] }] },
      'fixture',
    );
    expect(send.mock.calls[0]?.[1]?.body).toContain('data:video/mp4;base64,YQ==');
    await expect(
      provider.generate(
        { ...request, messages: [{ role: 'user', content: [media, media] }] },
        'fixture',
      ),
    ).rejects.toThrow();
    expect(send).toHaveBeenCalledOnce();
  });

  it('preserves inline EVREN text and images and counts the image limit across messages', async () => {
    const send = vi.fn<ProviderFetch>(() => Promise.resolve(Response.json(structuredReply)));
    const provider = adapter(send, 'evren');
    const image = {
      type: 'media',
      mimeType: 'image/png',
      source: { kind: 'base64', data: 'YQ==' },
    } as const;
    const first = {
      role: 'user' as const,
      content: [
        { type: 'text' as const, text: 'compare' },
        ...Array.from({ length: 8 }, () => image),
      ],
    };
    await provider.generate({ ...request, messages: [first] }, '');
    const body = send.mock.calls[0]?.[1]?.body;
    const wire: unknown = JSON.parse(typeof body === 'string' ? body : '');
    expect(wire).toHaveProperty('messages.1.content.0', { type: 'text', text: 'compare' });
    expect(wire).toHaveProperty('messages.1.content.8.image_url.url', 'data:image/png;base64,YQ==');
    const invalid: LlmRequest['messages'][] = [
      [first, { role: 'user', content: [image] }],
      [{ role: 'assistant', content: [image] }],
      [
        {
          role: 'user',
          content: [{ ...image, source: { kind: 'url', url: 'https://example.test' } }],
        },
      ],
    ];
    for (const messages of invalid) {
      await expect(provider.generate({ ...request, messages }, '')).rejects.toMatchObject({
        llmError: { kind: 'bad_request' },
      });
    }
    expect(send).toHaveBeenCalledOnce();
  });

  it('prefers the configured EVREN reasoning field and rejects reasoning after text', async () => {
    const provider = adapter(
      () =>
        Promise.resolve(
          events([
            event({ reasoning_content: 'primary', reasoning: 'fallback' }),
            event({ content: 'visible' }),
            event({ reasoning: 'late' }, 'stop'),
          ]),
        ),
      'evren',
    );
    const chunks = await collect(provider.stream(request, ''));
    expect(chunks).toMatchObject([
      { type: 'reasoning_start' },
      { type: 'reasoning_delta', text: 'primary' },
      { type: 'reasoning_end' },
      { type: 'text_delta', text: 'visible' },
      { type: 'error', error: { code: 'protocol_invalid' } },
    ]);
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

  const echoRequest: LlmRequest = {
    ...request,
    tools: [{ name: 'echo', description: 'Echo', parameters: { type: 'object' } }],
  };
  const call = (index: number, id: string) => ({
    index,
    id,
    type: 'function',
    function: { name: 'echo', arguments: null },
  });
  const more = (index: number, args: string) => ({
    index,
    id: null,
    type: null,
    function: { name: null, arguments: args },
  });
  it('accepts ordered EVREN calls with nullable continuation fields and opaque IDs', async () => {
    const send = vi.fn<ProviderFetch>(() =>
      Promise.resolve(
        events([
          event({ tool_calls: [call(1, 'functions.echo:1'), call(0, 'functions.echo:0')] }),
          event({ tool_calls: [more(0, '{"n":'), more(1, '{"n":1}')] }),
          event({ tool_calls: [more(0, '0}')] }),
          event({}, 'tool_calls'),
          {
            id: 'fixture-stream',
            model,
            choices: [],
            usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
          },
        ]),
      ),
    );
    const chunks = await collect(adapter(send, 'evren').stream(echoRequest, 'fixture'));
    expect(chunks.filter((chunk) => chunk.type === 'tool_call_delta')).toEqual([
      { type: 'tool_call_delta', id: 'functions.echo:0', argsJsonDelta: '{"n":0}' },
      { type: 'tool_call_delta', id: 'functions.echo:1', argsJsonDelta: '{"n":1}' },
    ]);
    expect(chunks.at(-1)).toMatchObject({ type: 'stop' });
    expect(send).toHaveBeenCalledOnce();
  });
  it('rejects an explicit account denial even with no parallelism wire control', async () => {
    const send = vi.fn<ProviderFetch>(() =>
      Promise.resolve(
        events([
          event({ tool_calls: [call(0, 'one'), more(0, '{}'), call(1, 'two'), more(1, '{}')] }),
          event({}, 'tool_calls'),
        ]),
      ),
    );
    const chunks = await collect(
      adapter(send, 'evren', false, true).stream(echoRequest, 'fixture'),
    );
    expect(chunks.at(-1)).toMatchObject({ type: 'error' });
    expect(chunks.some((chunk) => chunk.type === 'tool_call_start')).toBe(false);
  });
  it.each([
    [
      'private-name',
      '{}',
      'tool_calls',
      'The provider returned an unknown or duplicate tool call.',
    ],
    ['echo', '["private-value"]', 'tool_calls', 'Tool arguments must be an object.'],
    ['echo', '{}', 'stop', 'The provider returned a tool call with a different finish reason.'],
  ] as const)(
    'returns a fixed tool diagnostic for %s %s %s',
    async (name, args, finish, message) => {
      const tool_calls = [{ ...call(0, 'f1'), function: { name, arguments: args } }];
      const send = vi.fn<ProviderFetch>(() =>
        Promise.resolve(events([event({ tool_calls }), event({}, finish)])),
      );
      const chunks = await collect(adapter(send, 'evren').stream(echoRequest, 'fixture'));
      expect(chunks.at(-1)).toMatchObject({
        type: 'error',
        error: { code: 'protocol_invalid', message },
      });
      expect(chunks.some((chunk) => chunk.type === 'tool_call_start')).toBe(false);
      expect(JSON.stringify(chunks)).not.toContain('private-');
    },
  );

  it.each([
    [call(0, 'abc'), call(1, 'abc')],
    [call(0, 'unsafe\n'), more(0, '{}')],
    [more(0, '{}')],
    [call(0, 'one'), { ...more(0, '{}'), id: 'two' }],
    [call(1, 'gap'), more(1, '{}')],
    [call(0, 'one'), more(0, '{}'), call(1, 'two'), more(1, '[')],
  ])('never exposes a partial or ambiguous batch %j', async (...tool_calls) => {
    const send = vi.fn<ProviderFetch>(() =>
      Promise.resolve(events([event({ tool_calls }), event({}, 'tool_calls')])),
    );
    const seen: StreamChunk[] = [];
    const read = async () => {
      for await (const chunk of adapter(send, 'evren').stream(echoRequest, 'fixture'))
        seen.push(chunk);
    };
    await read();
    expect(seen.at(-1)).toMatchObject({ type: 'error' });
    expect(seen.some((chunk) => chunk.type === 'tool_call_start')).toBe(false);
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

  const windowLimits = { reportedInputLimit: 8192, sharedContextLimit: 8192 };
  const windowRequest = { ...request, maxTokens: 4096 };
  const atWindow = {
    prompt_tokens: 8000,
    prompt_tokens_details: { cached_tokens: 300 },
    completion_tokens: 192,
    completion_tokens_details: { reasoning_tokens: 180 },
    total_tokens: 8192,
  };

  it.each([
    { ...atWindow, completion_tokens: 500, total_tokens: 8500 },
    { total_tokens: 8193 },
    { prompt_tokens_details: { audio_tokens: 8000 }, completion_tokens: 193 },
    { prompt_tokens: 8000, completion_tokens_details: { audio_tokens: 193 } },
    { prompt_cache_hit_tokens: 3000, prompt_cache_miss_tokens: 5000, completion_tokens: 193 },
    { prompt_tokens: 8000, completion_tokens: 193 },
    {
      prompt_tokens_details: { cached_tokens: 8000 },
      completion_tokens_details: { reasoning_tokens: 193 },
    },
  ])('rejects usage above a shared context before settlement (%j)', async (usage) => {
    const send = vi
      .fn<ProviderFetch>()
      .mockResolvedValueOnce(Response.json({ ...structuredReply, usage }))
      .mockResolvedValueOnce(events([{ ...event({ content: 'pong' }, 'stop'), usage }]));
    const provider = adapter(send, false, false, false, windowLimits);
    const error = { code: 'route_usage_limit', kind: 'unknown', retryable: false };
    await expect(provider.generate(windowRequest, '')).rejects.toMatchObject({ llmError: error });
    expect((await collect(provider.stream(windowRequest, ''))).at(-1)).toMatchObject({
      type: 'error',
      error,
    });
  });

  it('counts cache and reasoning once and keeps separate limits on other routes', async () => {
    const send = vi
      .fn<ProviderFetch>()
      .mockResolvedValueOnce(Response.json({ ...structuredReply, usage: atWindow }))
      .mockResolvedValueOnce(events([{ ...event({ content: 'pong' }, 'stop'), usage: atWindow }]))
      .mockResolvedValueOnce(
        Response.json({
          ...structuredReply,
          usage: { ...atWindow, completion_tokens: 500, total_tokens: 8500 },
        }),
      );
    const provider = adapter(send, false, false, false, windowLimits);
    const expected = {
      usage: {
        kind: 'complete',
        usage: {
          inputTokens: 7700,
          cacheReadTokens: 300,
          outputTokens: 192,
          reasoningTokens: 180,
        },
      },
    };
    await expect(provider.generate(windowRequest, '')).resolves.toMatchObject(expected);
    expect((await collect(provider.stream(windowRequest, ''))).at(-1)).toMatchObject({
      type: 'stop',
      ...expected,
    });
    const other = adapter(send, false, false, false, { reportedInputLimit: 8192 });
    await expect(other.generate(windowRequest, '')).resolves.toMatchObject({
      usage: { kind: 'complete', usage: { outputTokens: 500 } },
    });
  });

  it('checks shared context usage split across partial stream receipts', async () => {
    const provider = adapter(
      () =>
        Promise.resolve(
          events([
            {
              ...event({ content: 'pong' }),
              usage: { prompt_tokens: 8000, prompt_tokens_details: { cached_tokens: 20 } },
            },
            { ...event({}, 'stop'), usage: { completion_tokens: 193 } },
          ]),
        ),
      false,
      false,
      false,
      windowLimits,
    );
    expect((await collect(provider.stream(windowRequest, ''))).at(-1)).toMatchObject({
      type: 'error',
      error: { code: 'route_usage_limit', retryable: false },
    });
  });

  const originalInput = { prompt_tokens: 8181, prompt_tokens_details: { cached_tokens: 300 } };
  const revisedInput = { prompt_tokens: 1, prompt_tokens_details: { cached_tokens: 0 } };
  const inputSubset = { prompt_tokens_details: { cached_tokens: 8181 } };
  const smallCompletion = { completion_tokens: 12 };
  const finalInput = { prompt_tokens: 4202, prompt_tokens_details: { cached_tokens: 0 } };
  async function sequence(first: object, revision: object, terminal: object) {
    const send = () =>
      Promise.resolve(
        events([
          { ...event({}), usage: first },
          { ...event({}), usage: revision },
          { ...event({}, 'stop'), usage: terminal },
        ]),
      );
    const provider = adapter(send, false, false, false, windowLimits);
    return (await collect(provider.stream(windowRequest, ''))).at(-1);
  }

  it.each([
    [originalInput, { prompt_tokens: 1 }, smallCompletion],
    [inputSubset, { prompt_tokens: 1 }, smallCompletion],
    [originalInput, { prompt_tokens: 1 }, { completion_tokens_details: { reasoning_tokens: 12 } }],
    [
      { completion_tokens: 3991 },
      { completion_tokens_details: { reasoning_tokens: 1 } },
      finalInput,
    ],
  ])(
    'checks retained quantities after incomplete shared context updates (%#)',
    async (first, revision, last) => {
      expect(await sequence(first, revision, last)).toMatchObject({
        type: 'error',
        error: { code: 'route_usage_limit', retryable: false },
      });
    },
  );

  it.each([
    [{ prompt_tokens: 8181 }, { prompt_tokens: 1 }, smallCompletion, 'partial'],
    [originalInput, revisedInput, smallCompletion, 'partial'],
    [inputSubset, { prompt_tokens_details: { cached_tokens: 1 } }, smallCompletion, 'partial'],
    [{ completion_tokens: 3991 }, { completion_tokens: 1 }, finalInput, 'partial'],
    [
      { completion_tokens_details: { reasoning_tokens: 3991 } },
      { completion_tokens_details: { reasoning_tokens: 1 } },
      finalInput,
      'partial',
    ],
    [originalInput, { prompt_tokens: 1 }, { ...revisedInput, ...smallCompletion }, 'complete'],
    [
      { completion_tokens: 3991 },
      { completion_tokens: 1 },
      { ...finalInput, completion_tokens: 1 },
      'complete',
    ],
  ] as const)('allows valid shared context revisions (%#)', async (first, revision, last, kind) => {
    expect(await sequence(first, revision, last)).toMatchObject({ type: 'stop', usage: { kind } });
  });

  const audioInput = (audio_tokens: number) => ({ prompt_tokens_details: { audio_tokens } });
  const audioOutput = (audio_tokens: number) => ({ completion_tokens_details: { audio_tokens } });
  const hit = (prompt_cache_hit_tokens: number) => ({ prompt_cache_hit_tokens });
  const miss = (prompt_cache_miss_tokens: number) => ({ prompt_cache_miss_tokens });

  it.each([
    [originalInput, { prompt_tokens: 1, ...hit(1) }, smallCompletion],
    [originalInput, { prompt_tokens: 1, ...miss(1) }, smallCompletion],
    [audioInput(8181), {}, smallCompletion],
    [audioOutput(3991), {}, finalInput],
    [hit(8181), {}, smallCompletion],
    [miss(8181), {}, smallCompletion],
    [hit(3181), miss(5000), smallCompletion],
    [miss(5000), hit(3181), smallCompletion],
    [audioInput(8181), { prompt_tokens_details: { cached_tokens: 1 } }, smallCompletion],
    [audioOutput(3991), { completion_tokens_details: { reasoning_tokens: 1 } }, finalInput],
  ])('refuses split usage above the shared window (%#)', async (first, revision, terminal) => {
    expect(await sequence(first, revision, terminal)).toMatchObject({
      type: 'error',
      error: { code: 'route_usage_limit', retryable: false },
    });
  });

  it.each([
    [audioInput(8181), audioInput(0), smallCompletion],
    [audioOutput(3991), audioOutput(0), finalInput],
    [hit(8181), hit(0), smallCompletion],
    [miss(8181), miss(0), smallCompletion],
    [{ ...hit(3181), ...miss(5000) }, hit(0), smallCompletion],
    [audioInput(8180), { prompt_tokens_details: { cached_tokens: 8180 } }, smallCompletion],
    [audioOutput(3990), { completion_tokens_details: { reasoning_tokens: 3990 } }, finalInput],
    [hit(8180), { prompt_tokens_details: { cached_tokens: 8180 } }, smallCompletion],
    [miss(8181), revisedInput, smallCompletion],
  ])(
    'allows revised or overlapping subsets in the shared window (%#)',
    async (first, revision, terminal) => {
      expect(await sequence(first, revision, terminal)).toMatchObject({ type: 'stop' });
    },
  );

  it.each([
    [
      { ...event({ content: 'pong' }, 'stop'), usage: atWindow },
      { id: 'fixture-stream', model, choices: [], usage: { total_tokens: 8193 } },
      192,
    ],
    [
      { ...event({ content: 'pong' }, 'stop'), usage: audioInput(8181) },
      { id: 'fixture-stream', model, choices: [], usage: smallCompletion },
      undefined,
    ],
  ] as const)(
    'withdraws a shared context receipt before a consumer can stop on queued text (%#)',
    async (first, last, priorOutput) => {
      const send = () => Promise.resolve(events([first, last]));
      const provider = adapter(send, false, false, false, windowLimits);
      const observe = vi.fn();
      const options = withChatDispatchObserver(
        { retainWork: (factory) => factory() },
        undefined,
        undefined,
        observe,
      );
      const partial = {
        kind: 'partial',
        reason: 'contradictory_fields',
        known:
          priorOutput === undefined
            ? { mediaUnits: [{ direction: 'input', units: 8181 }] }
            : { outputTokens: priorOutput },
      };
      const seen: StreamChunk[] = [];
      for await (const chunk of provider.stream(windowRequest, '', options)) {
        expect(observe.mock.calls.at(-1)?.[0]).toMatchObject(partial);
        seen.push(chunk);
      }
      expect(seen).toMatchObject([
        { type: 'text_delta', text: 'pong' },
        { type: 'error', error: { code: 'route_usage_limit', usage: partial } },
      ]);
    },
  );

  it('keeps the scoped receipt uncertain after a split overrun', async () => {
    const send = vi.fn(() =>
      Promise.resolve(
        events([
          { ...event({ content: 'pong' }, 'stop'), usage: audioInput(147) },
          { id: 'fixture-stream', model, choices: [], usage: { completion_tokens: 4 } },
        ]),
      ),
    );
    const { provider, finish } = heldRoute(send, false, undefined, 150);
    const costTracker = new CostTracker();
    const attempts: unknown[] = [];
    const chain = new FallbackChain([{ provider, model, maxAttempts: 2 }], {
      keyFor: () => '',
      sleep: () => Promise.resolve(),
      costTracker,
      onAttempt: (record) => attempts.push(record),
    });
    const result = await collect(chain.stream(request));
    const usage = { kind: 'partial', reason: 'contradictory_fields' };
    expect(result.at(-1)).toMatchObject({ type: 'error', error: { retryable: false, usage } });
    expect(send).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledOnce();
    expect(finish.mock.calls[0]).toMatchObject([{ kind: 'measured', usage }]);
    expect(attempts).toMatchObject([{ usage }]);
    expect(costTracker.cumulativeCostMicrocents).toBe(0);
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

  it.each([
    ['input', false],
    ['input', true],
    ['output', false],
    ['output', true],
  ] as const)(
    'reconciles %s audio on the only permitted footer (on finish=%s)',
    async (direction, onFinish) => {
      const counters = {
        prompt_tokens: 11,
        prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens: 4,
      };
      const audio = {
        ...counters,
        ...(direction === 'input'
          ? { prompt_tokens_details: { cached_tokens: 0, audio_tokens: 2 } }
          : { completion_tokens_details: { audio_tokens: 2 } }),
      };
      const terminal = {
        ...event({ content: 'pong' }, 'stop'),
        usage: onFinish ? audio : counters,
      };
      const footer = { ...terminal, choices: [], usage: onFinish ? counters : audio };
      const send = vi.fn(() => Promise.resolve(events([terminal, footer])));
      const attempts: unknown[] = [];
      const chain = new FallbackChain([{ provider: adapter(send), model, maxAttempts: 2 }], {
        keyFor: () => '',
        sleep: () => Promise.resolve(),
        onAttempt: (record) => attempts.push(record),
      });
      const result = await collect(chain.stream(request));
      const quantities = {
        inputTokens: 11,
        cacheReadTokens: 0,
        outputTokens: 4,
        mediaUnits: [{ modality: 'audio', direction, unit: 'count', units: 2 }],
      };
      const usage = onFinish
        ? { kind: 'partial', known: quantities, reason: 'missing_fields' }
        : { kind: 'complete', usage: quantities };
      expect(result.at(-1)).toMatchObject({ type: 'stop', usage });
      expect(attempts).toMatchObject([{ usage }]);
      expect(send).toHaveBeenCalledOnce();
    },
  );

  const trusted = {
    prompt_tokens: 11,
    prompt_tokens_details: { cached_tokens: 0 },
    completion_tokens: 4,
  };
  const audioDelta = { audio: { id: 'audio-id' } };
  const audioFooter = (input: boolean, units: unknown) => ({
    ...event({}),
    choices: [],
    usage: {
      ...trusted,
      ...(input
        ? { prompt_tokens_details: { cached_tokens: 0, audio_tokens: units } }
        : { completion_tokens_details: { audio_tokens: units } }),
    },
  });
  for (const [issue, tail, outcome] of [
    ['content', event(audioDelta), 'error'],
    ['index', { ...event({}), choices: [{ index: 1, delta: audioDelta }] }, 'error'],
    [
      'multiple',
      {
        ...event({}),
        choices: [
          { index: 0, delta: {} },
          { index: 1, delta: audioDelta },
        ],
      },
      'error',
    ],
    [
      'rejected input counter',
      { ...audioFooter(true, 2), choices: [{ index: 1, delta: {} }] },
      'error',
    ],
    [
      'rejected output counter',
      { ...audioFooter(false, 2), choices: [{ index: 0, delta: {} }] },
      'error',
    ],
    [
      'repeated finish',
      {
        ...event({}, 'stop'),
        usage: {
          prompt_tokens_details: { audio_tokens: 9 },
          completion_tokens: 2,
          total_tokens: 10,
        },
      },
      'error',
    ],
    ['negative input', audioFooter(true, -1), 'stop'],
    ['negative output', audioFooter(false, -1), 'stop'],
    ['invalid input', audioFooter(true, 'bad'), 'stop'],
    ['invalid output', audioFooter(false, false), 'stop'],
  ] as const) {
    it(`withdraws the receipt before publishing late profile audio with ${issue}`, async () => {
      const frames = [{ ...event({ content: 'pong' }, 'stop'), usage: trusted }, tail];
      const provider = adapter(() => Promise.resolve(events(frames)));
      const observe = vi.fn();
      const options = withChatDispatchObserver(
        { retainWork: (factory) => factory() },
        undefined,
        undefined,
        observe,
      );
      const partial = {
        kind: 'partial',
        known: { inputTokens: 11, outputTokens: 4, cacheReadTokens: 0 },
      };
      const seen: StreamChunk[] = [];
      for await (const chunk of provider.stream(request, '', options)) {
        seen.push(chunk);
        expect(observe.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining(partial));
      }
      expect(seen.at(-1)?.type).toBe(outcome);
      expect(observe.mock.calls).toMatchObject([[{ kind: 'complete' }], [partial]]);
      const attempts: unknown[] = [];
      const record = vi.fn(() => {
        throw new Error('Partial media must not be priced');
      });
      const chain = new FallbackChain([{ provider, model, maxAttempts: 1 }], {
        keyFor: () => '',
        sleep: () => Promise.resolve(),
        onAttempt: (attempt) => attempts.push(attempt),
        costTracker: { record },
      });
      const result = await collect(chain.stream(request));
      expect(result.at(-1)?.type).toBe(outcome);
      expect(attempts).toMatchObject([{ usage: partial }]);
      expect(record).not.toHaveBeenCalled();
    });
  }

  it('keeps earlier audio uncertain when a token-only finish omits it', async () => {
    const frames = [
      { ...event({ content: 'pong' }), usage: audioInput(2) },
      {
        ...event({}, 'stop'),
        usage: {
          prompt_tokens: 11,
          prompt_tokens_details: { cached_tokens: 0 },
          completion_tokens: 4,
        },
      },
    ];
    const provider = adapter(() => Promise.resolve(events(frames)));
    const observe = vi.fn();
    const options = withChatDispatchObserver(
      { retainWork: (factory) => factory() },
      undefined,
      undefined,
      observe,
    );
    const result = await collect(provider.stream(request, '', options));
    const usage = {
      kind: 'partial',
      reason: 'missing_fields',
      known: {
        inputTokens: 11,
        outputTokens: 4,
        mediaUnits: [{ direction: 'input', units: 2 }],
      },
    };
    expect(result.at(-1)).toMatchObject({ type: 'stop', usage });
    expect(observe.mock.calls).toMatchObject([[usage]]);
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

  it('keeps trusted cache partitions but withdraws pricing when impossible audio first appears', async () => {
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
      usage: {
        kind: 'partial',
        reason: 'missing_fields',
        known: { inputTokens: 13, cacheReadTokens: 3, outputTokens: 4 },
      },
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

  it.each(['deadline', 'cancel'] as const)(
    'holds a buffered charge without replay on %s',
    async (mode) => {
      const controller = new AbortController();
      let started = () => {};
      const ready = new Promise<void>((resolve) => {
        started = resolve;
      });
      const send = vi.fn<ProviderFetch>((_url, _init, work) => {
        started();
        return new Promise<Response>((_resolve, reject) => {
          work?.signal.addEventListener('abort', () => reject(new Error('controlled close')), {
            once: true,
          });
        });
      });
      const { provider, finish } = heldRoute(send, true);
      const next = vi.fn<ProviderFetch>();
      let expire = () => {};
      const chain = new FallbackChain(
        [
          { provider, model, maxAttempts: 2 },
          { provider: adapter(next), model, maxAttempts: 1 },
        ],
        {
          keyFor: () => '',
          sleep: () => Promise.resolve(),
          newAbortController: () => new AbortController(),
          setTimer(_ms, fire) {
            expire = fire;
            return () => undefined;
          },
        },
      );
      const result = collect(chain.stream({ ...request, signal: controller.signal }));
      await ready;
      if (mode === 'cancel') controller.abort();
      else expire();
      expect((await result).at(-1)).toMatchObject({ type: 'error', error: { retryable: false } });
      expect(send).toHaveBeenCalledOnce();
      expect(next).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(finish).toHaveBeenCalledOnce());
      expect(finish).not.toHaveBeenCalledWith({ kind: 'unsent' });
    },
  );

  it.each(['generate', 'stream'] as const)(
    'does not advance an already dispatched %s after the chain deadline',
    async (mode) => {
      let sent: () => void = () => undefined;
      const started = new Promise<void>((resolve) => {
        sent = resolve;
      });
      const primary = adapter((_url, _init, work) => {
        // A third-party fetcher may never acknowledge a wire start.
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

it.each([true, false])(
  'retains terminal usage delivered with abort (combined=%s) without yielding content',
  async (combined) => {
    const caller = new AbortController();
    const frame = {
      ...event({ content: 'withheld' }, 'stop'),
      usage: {
        prompt_tokens: 16,
        completion_tokens: 4,
        total_tokens: 20,
        prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens_details: { reasoning_tokens: 1 },
      },
    };
    const prefix = combined ? 'data: ' + JSON.stringify(event({ content: 'hidden' })) + '\n\n' : '';
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          controller.enqueue(
            new TextEncoder().encode(prefix + 'data: ' + JSON.stringify(frame) + '\n\n'),
          );
          caller.abort();
        },
      },
      { highWaterMark: 0 },
    );
    const provider = adapter(() =>
      Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } })),
    );
    const chunks = await collect(provider.stream({ ...request, signal: caller.signal }, ''));
    expect(chunks).toMatchObject([
      {
        type: 'error',
        error: { usage: { kind: 'complete', usage: { inputTokens: 16, outputTokens: 4 } } },
      },
    ]);
    expect(body.locked).toBe(false);
  },
);

it.each([
  ['abort', 0],
  ['break', 0],
  ['abort', 1],
  ['conflict', 0],
  ['scoped', 0],
  ['break', 255],
  ['abort', 256],
  ['scoped', 257],
  ['conflict', 255],
  ['scoped-conflict', 256],
  ['scoped-duplicate-conflict', 1],
  ['scoped-paid-break', 1],
  ['scoped-paid-abort', 0],
  ['partial', 0],
] as const)(
  'owns delivered terminal usage before yielding text through a retained chain (%s, %i deltas)',
  async (exit, count) => {
    const controller = new AbortController();
    const usage = {
      prompt_tokens: 16,
      completion_tokens: 4,
      total_tokens: 20,
      prompt_tokens_details: { cached_tokens: 0 },
      completion_tokens_details: { reasoning_tokens: 1 },
    };
    const response = events([
      ...Array.from({ length: count }, () => event({ content: 'first' })),
      ...(exit === 'partial'
        ? [{ ...event({ content: 'hello' }), usage }, event({}, 'stop')]
        : [{ ...event({ content: 'hello' }, 'stop'), usage }]),
      ...(exit === 'scoped-duplicate-conflict' ? [{ ...event({}, 'stop'), usage }] : []),
      ...(exit.endsWith('conflict')
        ? [
            {
              id: 'fixture-stream',
              model,
              choices: [],
              usage: { ...usage, completion_tokens: 5, total_tokens: 21 },
            },
          ]
        : []),
    ]);
    const send = vi.fn(() => Promise.resolve(response));
    const metered = exit.startsWith('scoped-paid');
    const costTracker = new CostTracker();
    const scoped = heldRoute(send, false, metered ? 37 : undefined);
    const provider = exit.startsWith('scoped') ? scoped.provider : adapter(send);
    const attempts: unknown[] = [];
    const retained: Promise<unknown>[] = [];
    const chain = new FallbackChain([{ provider, model, maxAttempts: 2 }], {
      keyFor: () => '',
      sleep: () => Promise.resolve(),
      ...(metered ? { costTracker } : {}),
      beginUsageInvocation: () =>
        Promise.resolve({
          producerId: 'test',
          ordinal: 1,
          dispatchId: 'turn',
          round: 0,
          chainAttempt: 1,
        }),
      retainWork: (factory) => {
        const promise = factory();
        retained.push(promise);
        return promise;
      },
      newAbortController: () => new AbortController(),
      setTimer: () => () => undefined,
      onAttempt: (record) => attempts.push(record),
    });
    const seen: string[] = [];
    for await (const chunk of chain.stream({ ...request, signal: controller.signal })) {
      if (chunk.type !== 'text_delta') continue;
      seen.push(chunk.text);
      if (exit === 'break' || (exit.startsWith('scoped') && !exit.endsWith('abort'))) break;
      controller.abort();
    }
    await Promise.allSettled(retained);
    expect(seen).toEqual([count > 0 ? 'first' : 'hello']);
    expect(send).toHaveBeenCalledOnce();
    expect(response.body?.locked).toBe(false);
    const expected =
      exit === 'partial'
        ? { kind: 'partial', known: { inputTokens: 16, outputTokens: 4 } }
        : exit.endsWith('conflict')
          ? { kind: 'partial', reason: 'contradictory_fields' }
          : { kind: 'complete', usage: { inputTokens: 16, outputTokens: 4 } };
    expect(attempts.at(-1)).toMatchObject({ usage: expected });
    if (metered) {
      const paid = { cost: { costMicrocents: 37 } };
      if (exit === 'scoped-paid-abort') {
        expect(attempts).toMatchObject([
          { receiptPending: true, usage: { kind: 'missing' } },
          { receiptFinal: true, ...paid },
        ]);
        expect(attempts[0]).not.toHaveProperty('cost');
      } else {
        expect(attempts).toMatchObject([paid]);
      }
      expect(costTracker.cumulativeCostMicrocents).toBe(37);
    }
    if (exit.startsWith('scoped')) {
      expect(scoped.finish).toHaveBeenCalledOnce();
      expect(scoped.finish.mock.calls[0]).toMatchObject([{ kind: 'measured', usage: expected }]);
    }
  },
);

describe('ADR-0244 title route isolation', () => {
  const local = 'http://127.0.0.1:11434/v1';
  it('requires the exact scoped keyless loopback deployment with a fenced transport', () => {
    const fetch = vi.fn<ProviderFetch>();
    const guard = (endpoint?: string, keyed = false) =>
      protectScopedProvider(
        adapter(fetch, false, keyed, false, {}, endpoint),
        () => {
          throw new Error('no request');
        },
        () => {},
      );
    const eligible = guard(local);
    expect(supportsChatTitle(eligible, model)).toBe(true);
    const safe = { ...request, exactOneShot: true, temperature: 0 } as const;
    expect(validTitleWire(eligible, safe)).toBe(true);
    const refused: Partial<LlmRequest>[] = [
      { model: 'other' },
      { messages: [] },
      { messages: [...request.messages, ...request.messages] },
      { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'reply' }] }] },
      { messages: [{ role: 'user', content: [{ type: 'text', text: 'ş'.repeat(1025) }] }] },
      { maxTokens: 129 },
      { maxTokens: 0 },
      { maxTokens: 1.5 },
      { system: '' },
      { messages: [{ role: 'user', content: [{ type: 'text', text: '' }] }] },
      { tools: [{ name: 'echo', description: 'Echo', parameters: { type: 'object' } }] },
      { outputModalities: [] },
      { responseFormat: { type: 'text' } },
      { stopSequences: ['stop'] },
      { toolChoice: 'auto' },
      { reasoningEffort: 'high' },
      { temperature: 1 },
      { providerOptions: { max_tokens: 500 } },
      { cache: { enabled: true } },
    ];
    expect(validTitleWire(eligible, request)).toBe(false);
    for (const overrides of refused)
      expect(validTitleWire(eligible, { ...safe, ...overrides })).toBe(false);
    expect(supportsChatTitle({ ...eligible }, model)).toBe(false);
    expect(supportsChatTitle(eligible, 'other')).toBe(false);
    for (const candidate of [
      guard(),
      guard(local, true),
      guard('https://example.com'),
      guard('http://127.0.0.1.example.com'),
      guard('http://localhost:11434/v1'),
      adapter(fetch, false, false, false, {}, local),
    ])
      expect(supportsChatTitle(candidate, model)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('allows only one zero USD title call within the reviewed output limit', async () => {
    const fetch = vi.fn<ProviderFetch>((_url, _init, work) => {
      work?.assertChatDispatch?.();
      work?.markChatDispatched?.();
      return Promise.resolve(
        Response.json({
          ...structuredReply,
          usage: {
            prompt_tokens: 16,
            prompt_tokens_details: { cached_tokens: 0 },
            completion_tokens: 4,
            total_tokens: 20,
          },
        }),
      );
    });
    const finish = vi.fn(() => ({ kind: 'settled' as const, amount: 0 }));
    const open = vi.fn(() => ({
      beforeDispatch: () => {},
      finish,
    }));
    const safe = { ...request, exactOneShot: true, temperature: 0, maxTokens: 28 } as const;
    const owner = {
      kind: 'session',
      id: 'chat',
      chatTitle: { attemptId: 'title', purpose: 'automatic' },
    } as const;
    const estimate = {
      unit: 'USD',
      scale: 8,
      reserved: 0,
      routeKey: 'route',
      priceSha256: 'price',
      inputLimit: 2048,
      outputLimit: 28,
    };
    const provider = protectScopedProvider(
      adapter(fetch, false, false, false, {}, local),
      () => ({ estimate, open }),
      () => {},
    );
    const plan = prepareOutputCapPlan({
      provider: provider.id,
      model,
      maxTokens: 28,
      providerOptions: undefined,
      endpoint: 'custom',
    });
    const prepare = () => prepareScopedSpend(provider, safe, plan, owner);
    expect(() => prepareScopedSpend(provider, request, plan, owner)).toThrow(LlmProviderError);
    for (const unit of ['CREDIT', 'USD']) {
      estimate.unit = unit;
      estimate.reserved = unit === 'USD' ? 1 : 0;
      expect(prepare).toThrow(LlmProviderError);
    }
    estimate.reserved = 0;
    estimate.outputLimit = 27;
    expect(prepare).toThrow(LlmProviderError);
    estimate.outputLimit = 28;
    const options = () =>
      bindScopedSpend({ retainWork: (factory) => factory() }, prepare(), { owner });
    await expect(collect(provider.stream(safe, '', options()))).rejects.toThrow(LlmProviderError);
    await expect(provider.generate({ ...safe, maxTokens: 29 }, '', options())).rejects.toThrow(
      LlmProviderError,
    );
    const inflated = prepareOutputCapPlan({ ...plan, maxTokens: 512 });
    expect(() => prepareScopedSpend(provider, safe, inflated, owner)).toThrow(LlmProviderError);
    await expect(
      provider.generate({ ...safe, preparedOutputCaps: [inflated] }, '', options()),
    ).rejects.toThrow(LlmProviderError);
    expect(open).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    const approved = options();
    const capped = { ...safe, preparedOutputCaps: [plan] };
    await expect(provider.generate(capped, '', approved)).resolves.toMatchObject({
      stopReason: 'stop',
    });
    await expect(provider.generate(capped, '', approved)).rejects.toThrow(LlmProviderError);
    expect(open).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    const body = fetch.mock.calls[0]?.[1]?.body;
    expect(JSON.parse(typeof body === 'string' ? body : '{}')).toMatchObject({ max_tokens: 28 });
    expect(finish.mock.calls).toMatchObject([
      [
        {
          kind: 'measured',
          usage: {
            kind: 'complete',
            usage: { inputTokens: 16, outputTokens: 4 },
          },
        },
      ],
    ]);
  });
  it('attributes an unsent local input limit only to the owning chat', async () => {
    const safe = { ...request, exactOneShot: true, temperature: 0, maxTokens: 28 } as const;
    const finish = vi.fn(() => ({ kind: 'unsent' as const }));
    const provider = protectScopedProvider(
      adapter(
        () => Promise.reject(routeInputLimit('anthropic', 'limit')),
        false,
        false,
        false,
        {},
        local,
      ),
      () => ({
        estimate: {
          unit: 'USD',
          scale: 8,
          reserved: 0,
          routeKey: 'route',
          priceSha256: 'price',
          inputLimit: 2048,
          outputLimit: 28,
        },
        open: () => ({ beforeDispatch: () => {}, finish }),
      }),
      () => {},
    );
    const plan = prepareOutputCapPlan({
      provider: provider.id,
      model,
      maxTokens: 28,
      providerOptions: undefined,
      endpoint: 'custom',
    });
    const root: ScopedSpendOwner = { kind: 'session', id: 'chat' };
    const owners: ScopedSpendOwner[] = [
      root,
      { ...root, reviewer: true },
      { ...root, inlineSessionId: 'other' },
      { ...root, chatTitle: { attemptId: 'title', purpose: 'automatic' } },
      { kind: 'run', id: 'workflow' },
    ];
    for (const owner of owners) {
      const options = bindScopedSpend(
        { retainWork: (factory) => factory() },
        prepareScopedSpend(provider, safe, plan, owner),
        { owner },
      );
      const error: unknown = await provider
        .generate(safe, '', options)
        .catch((cause: unknown) => cause);
      if (!(error instanceof LlmProviderError)) throw new Error('Expected local refusal');
      expect(error.llmError.code).toBe('route_request_limit');
      expect(error.llmError.cause).toBe(owner === root ? owner : undefined);
    }
    expect(finish).toHaveBeenCalledTimes(owners.length);
    expect(finish).toHaveBeenCalledWith({ kind: 'unsent' });
  });
  it.each(['fragmented', 'large', 'late-last-read'])(
    'preserves normal one-shot receipt capacity until cancellation (%s)',
    async (mode) => {
      const controller = new AbortController();
      const body = new TextEncoder().encode(
        JSON.stringify({
          ...structuredReply,
          usage: {
            prompt_tokens: 16,
            prompt_tokens_details: { cached_tokens: 0 },
            completion_tokens: 4,
            total_tokens: 20,
          },
        }).padEnd(mode === 'fragmented' ? 300 : 65537, ' '),
      );
      let at = 0;
      const provider = adapter(
        () =>
          Promise.resolve(
            new Response(
              new ReadableStream<Uint8Array>(
                {
                  pull(stream) {
                    if (at === body.byteLength) {
                      if (mode === 'late-last-read') controller.abort();
                      stream.close();
                      return;
                    }
                    const end = mode === 'fragmented' ? at + 1 : body.byteLength;
                    stream.enqueue(body.subarray(at, end));
                    at = end;
                  },
                },
                { highWaterMark: 0 },
              ),
            ),
          ),
        false,
        false,
        false,
        {},
        local,
      );
      await expect(
        provider.generate({ ...request, exactOneShot: true, signal: controller.signal }, ''),
      ).resolves.toMatchObject({
        usage: { kind: 'complete', usage: { inputTokens: 16, outputTokens: 4 } },
      });
    },
  );
  it('reads bounded usage from a completed late response', async () => {
    const controller = new AbortController();
    const provider = adapter(
      () => {
        controller.abort();
        return Promise.resolve(
          Response.json({
            ...structuredReply,
            usage: {
              prompt_tokens: 16,
              prompt_tokens_details: { cached_tokens: 0 },
              completion_tokens: 4,
              total_tokens: 20,
            },
          }),
        );
      },
      false,
      false,
      false,
      {},
      local,
    );
    await expect(
      provider.generate({ ...request, exactOneShot: true, signal: controller.signal }, ''),
    ).resolves.toMatchObject({
      usage: { kind: 'complete', usage: { inputTokens: 16, outputTokens: 4 } },
    });
  });
  it.each(['stalled', 'stuck-cancel', 'oversize', 'fragmented', 'malformed'] as const)(
    'bounds a %s body arriving after cancellation',
    async (mode) => {
      const controller = new AbortController();
      const cancel = vi.fn(() =>
        mode === 'stuck-cancel' ? new Promise<void>(() => {}) : Promise.resolve(),
      );
      const fetch = vi.fn<ProviderFetch>((_url, _init, work) => {
        work?.markChatDispatched?.();
        controller.abort();
        return Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(stream) {
                if (mode === 'oversize') stream.enqueue(new Uint8Array(65537));
                if (mode === 'fragmented') {
                  for (let i = 0; i < 300; i++) stream.enqueue(Uint8Array.of(32));
                }
                if (mode === 'malformed') {
                  stream.enqueue(new TextEncoder().encode('{'));
                  stream.close();
                }
              },
              cancel,
            }),
          ),
        );
      });
      const provider = adapter(fetch, false, false, false, {}, local);
      await expect(
        provider.generate({ ...request, exactOneShot: true, signal: controller.signal }, ''),
      ).rejects.toBeDefined();
      expect(fetch).toHaveBeenCalledOnce();
      if (mode !== 'malformed') expect(cancel).toHaveBeenCalledOnce();
    },
  );
  it.each(['opaque-fixture', 'ｏｐａｑｕｅ-fixture', 'ordinary text'])(
    'withholds one-shot output and retains usage if a key was unexpectedly attached (%s)',
    async (content) => {
      const provider = adapter((_input, _init, work) => {
        work?.protectResponseCredential?.('opaque-fixture');
        return Promise.resolve(
          Response.json({
            ...structuredReply,
            choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
            usage: {
              prompt_tokens: 16,
              prompt_tokens_details: { cached_tokens: 0 },
              completion_tokens: 4,
              total_tokens: 20,
            },
          }),
        );
      });
      const pending = provider.generate({ ...request, exactOneShot: true }, '');
      await expect(pending).rejects.toMatchObject({
        llmError: { usage: { kind: 'partial', known: { inputTokens: 16, outputTokens: 4 } } },
      });
      await expect(pending).rejects.not.toThrow(/opaque-fixture|ｏｐａｑｕｅ|ordinary text/);
    },
  );
});
it.each(
  [
    { text: false, second: 10 },
    { text: true, second: 10 },
    { text: true, second: 3 },
  ].flatMap((test) => [true, false].map((tracked) => ({ ...test, tracked }))),
)(
  'closes the scoped lease on the last delivered evidence at abort ($text, $second, tracked=$tracked)',
  async ({ text, second, tracked }) => {
    const controller = new AbortController();
    const usage = (count: number) => ({
      prompt_tokens: 16,
      completion_tokens: count,
      total_tokens: 16 + count,
      prompt_tokens_details: { cached_tokens: 0 },
      completion_tokens_details: { reasoning_tokens: 1 },
    });
    let pulls = 0;
    const response = new Response(
      new ReadableStream<Uint8Array>(
        {
          pull(body) {
            const first = ++pulls === 1;
            const frame = first
              ? { ...event(text ? { content: 'seen' } : {}, 'stop'), usage: usage(3) }
              : { id: 'fixture-stream', model, choices: [], usage: usage(second) };
            body.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(frame) + '\n\n'));
            if (!first) controller.abort();
          },
        },
        { highWaterMark: 0 },
      ),
      { headers: { 'content-type': 'text/event-stream' } },
    );
    const scoped = heldRoute(() => Promise.resolve(response), false, 37);
    const attempts: unknown[] = [];
    const retained: Promise<unknown>[] = [];
    const costTracker = new CostTracker();
    const chain = new FallbackChain([{ provider: scoped.provider, model, maxAttempts: 1 }], {
      keyFor: () => '',
      sleep: () => Promise.resolve(),
      costTracker,
      ...(tracked
        ? {
            beginUsageInvocation: () =>
              Promise.resolve({
                producerId: 'test',
                ordinal: 1,
                dispatchId: 'turn',
                round: 0,
                chainAttempt: 1,
              }),
          }
        : {}),
      retainWork: (start) => {
        const promise = start();
        retained.push(promise);
        return promise;
      },
      newAbortController: () => new AbortController(),
      setTimer: () => () => undefined,
      onAttempt: (record) => attempts.push(record),
    });
    const chunks = await collect(chain.stream({ ...request, signal: controller.signal }));
    await Promise.allSettled(retained);
    expect(chunks.at(-1)).toMatchObject({ type: 'error', error: { kind: 'cancelled' } });
    expect(pulls).toBe(2);
    expect(response.body?.locked).toBe(false);
    if (!tracked) {
      const interrupted = { kind: 'missing', reason: 'interrupted' };
      expect(attempts).toMatchObject([{ usage: interrupted }]);
      expect(scoped.finish).toHaveBeenCalledOnce();
      expect(scoped.finish.mock.calls[0]).toMatchObject([{ kind: 'measured', usage: interrupted }]);
      expect(costTracker.cumulativeCostMicrocents).toBe(0);
      return;
    }
    const expected =
      second === 3
        ? { kind: 'complete', usage: { inputTokens: 16, outputTokens: 3 } }
        : { kind: 'partial', reason: 'contradictory_fields' };
    expect(attempts).toMatchObject([
      { receiptPending: true, usage: { kind: 'missing' } },
      { receiptFinal: true, usage: expected },
    ]);
    expect(scoped.finish).toHaveBeenCalledOnce();
    expect(scoped.finish.mock.calls[0]).toMatchObject([{ kind: 'measured', usage: expected }]);
    expect(costTracker.cumulativeCostMicrocents).toBe(second === 3 ? 37 : 0);
  },
);

it('keeps the settled price when an untracked buffered reply is cancelled after text', async () => {
  const controller = new AbortController();
  const send = vi.fn<ProviderFetch>(() =>
    Promise.resolve(
      Response.json({
        ...structuredReply,
        usage: {
          prompt_tokens: 16,
          completion_tokens: 4,
          total_tokens: 20,
          prompt_tokens_details: { cached_tokens: 0 },
          completion_tokens_details: { reasoning_tokens: 1 },
        },
      }),
    ),
  );
  const scoped = heldRoute(send, true, 37);
  const costTracker = new CostTracker();
  const attempts: unknown[] = [];
  const chain = new FallbackChain([{ provider: scoped.provider, model, maxAttempts: 1 }], {
    keyFor: () => '',
    sleep: () => Promise.resolve(),
    costTracker,
    newAbortController: () => new AbortController(),
    setTimer: () => () => undefined,
    onAttempt: (record) => attempts.push(record),
  });
  for await (const chunk of chain.stream({ ...request, signal: controller.signal })) {
    if (chunk.type === 'text_delta') controller.abort();
  }
  expect(controller.signal.aborted).toBe(true);
  expect(send).toHaveBeenCalledOnce();
  expect(scoped.finish).toHaveBeenCalledOnce();
  expect(attempts).toMatchObject([
    { usage: { kind: 'complete', usage: { inputTokens: 16, outputTokens: 4 } } },
  ]);
  expect(costTracker.cumulativeCostMicrocents).toBe(37);
});
