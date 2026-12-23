import { InteractionEpoch, ModelInteraction } from '../interaction.js';
import { describe, expect, it, vi } from 'vitest';
import {
  ProviderDefinitionV1Schema,
  resolveProviderProfile,
} from '@relavium/shared/provider-definition';

import type { CapabilityFlags, LlmRequest, StreamChunk } from '../types.js';
import { FallbackChain, type AttemptRecord } from '../fallback-chain.js';
import type { ProviderFetch } from './invocation-work.js';
import { createOpenAiResponsesAdapter } from './openai-responses.js';

const model = 'lab/model-v1';
const baseUrl = 'https://relay.example.test/v1';
const xai = { id: 'xai', baseUrl: 'https://api.x.ai/v1' };
const supports: CapabilityFlags = {
  tools: true,
  streaming: true,
  parallelToolCalls: false,
  vision: false,
  promptCache: false,
  reasoning: true,
  media: {
    input: { image: false, audio: false, video: false, document: false },
    outputCombinations: [],
  },
};
const request: LlmRequest = {
  model,
  system: 'Respond briefly.',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }],
  maxTokens: 32,
};
const nativeUsage = {
  input_tokens: 16,
  input_tokens_details: { cached_tokens: 3 },
  output_tokens: 4,
  output_tokens_details: { reasoning_tokens: 1 },
  total_tokens: 20,
};
const completed = {
  id: 'resp_fixture',
  model,
  status: 'completed',
  output: [{ type: 'message', content: [{ type: 'output_text', text: 'pong' }] }],
  usage: nativeUsage,
};

function adapter(
  fetch: ProviderFetch,
  reportedInputLimit?: number,
  route = { id: 'laboratory', baseUrl },
) {
  const definition = ProviderDefinitionV1Schema.parse({
    schema_version: 1,
    id: 'laboratory',
    name: 'Laboratory',
    protocol: 'openai-responses',
    base_url: baseUrl,
    auth: { mode: 'bearer' },
    compat: { reasoning_continuation: 'responses-encrypted' },
  });
  const profile = resolveProviderProfile(definition, 'default', model);
  if (profile === undefined) throw new Error('Fixture profile is invalid.');
  return createOpenAiResponsesAdapter({
    ...route,
    model,
    profile,
    credentialMode: 'none',
    support: supports,
    structuredOutput: true,
    effortValues: { low: 'low' },
    ...(reportedInputLimit === undefined ? {} : { reportedInputLimit }),
    fetch,
  });
}

const tool = {
  id: 'fc_1:46',
  call_id: 'call_1',
  type: 'function_call',
  name: 'echo',
  arguments: '{"word":"çiçek"}',
};
const toolStart = {
  type: 'response.output_item.added',
  output_index: 1,
  item: { ...tool, arguments: '' },
};
const responseStart = { type: 'response.created', response: { id: completed.id } };
const definitions: NonNullable<LlmRequest['tools']> = [
  { name: 'echo', description: 'Echo a synthetic word.', parameters: { type: 'object' } },
];

function wireEvents(events: readonly object[]): Response {
  const encoder = new TextEncoder();
  const source = events
    .map(
      (event, sequence_number) =>
        'data: ' + JSON.stringify({ ...event, sequence_number }) + '\r\n\r\n',
    )
    .join('');
  const bytes = encoder.encode(source);
  let offset = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) {
          controller.close();
          return;
        }
        controller.enqueue(bytes.subarray(offset, offset + 7));
        offset += 7;
      },
    }),
    { headers: { 'content-type': 'text/event-stream; charset=utf-8' } },
  );
}

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

describe('route-bound stateless Responses', () => {
  it('cancels the caller promptly while retaining the stream until the reader closes', async () => {
    const controller = new AbortController();
    let release = () => {};
    const cleanup = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reading = () => {};
    const started = new Promise<void>((resolve) => {
      reading = resolve;
    });
    const cancel = vi.fn(() => cleanup);
    const body = new ReadableStream<Uint8Array>({ pull: reading, cancel }, { highWaterMark: 0 });
    const provider = adapter(() =>
      Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } })),
    );
    const retained: Promise<unknown>[] = [];
    const chain = new FallbackChain([{ provider, model, maxAttempts: 2 }], {
      keyFor: () => '',
      sleep: () => Promise.resolve(),
      newAbortController: () => new AbortController(),
      setTimer: (ms, fire) => {
        const timer = setTimeout(fire, ms);
        return () => clearTimeout(timer);
      },
      retainWork: (factory) => {
        const work = factory();
        retained.push(work);
        return work;
      },
    });
    const chunks = collect(chain.stream({ ...request, signal: controller.signal }));
    try {
      await started;
      controller.abort();
      await expect(chunks).resolves.toMatchObject([
        { type: 'error', error: { kind: 'cancelled' } },
      ]);
      expect(cancel).toHaveBeenCalledOnce();
      expect(body.locked).toBe(true);
    } finally {
      release();
      await Promise.allSettled(retained);
    }
    expect(body.locked).toBe(false);
  });

  it.each(['abort', 'return'])(
    'closes a response arriving after %s before retiring work',
    async (action) => {
      const controller = new AbortController();
      const cancel = vi.fn();
      let release = () => {};
      const opened = new Promise<Response>((resolve) => {
        release = () =>
          resolve(
            new Response(new ReadableStream<Uint8Array>({ cancel }), {
              headers: { 'content-type': 'text/event-stream' },
            }),
          );
      });
      const fetch = vi.fn(() => opened);
      const stream = adapter(fetch).stream({ ...request, signal: controller.signal }, '');
      const reader = stream[Symbol.asyncIterator]();
      const pending = reader.next();
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
      const stopping = action === 'abort' ? controller.abort() : reader.return?.();
      release();
      await Promise.all([pending, stopping]);
      expect(cancel).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    { input_tokens: 17, output_tokens: 4, total_tokens: 21 },
    { total_tokens: 999 },
    { input_tokens: 1, total_tokens: 50 },
    { input_tokens_details: { cached_tokens: 17 } },
    { input_tokens_details: { audio_tokens: 17 } },
    { output_tokens_details: { audio_tokens: 33 } },
  ])('checks aggregate and subset limits before usage normalization (%j)', async (usage) => {
    const excessive = { ...completed, usage };
    const provider = adapter(() => Promise.resolve(Response.json(excessive)), 16);
    await expect(provider.generate(request, '')).rejects.toMatchObject({
      llmError: { code: 'route_usage_limit', kind: 'unknown', retryable: false },
    });
    const streaming = adapter(
      () =>
        Promise.resolve(
          wireEvents([responseStart, { type: 'response.completed', response: excessive }]),
        ),
      16,
    );
    expect(await collect(streaming.stream(request, ''))).toMatchObject([
      { type: 'error', error: { code: 'route_usage_limit', retryable: false } },
    ]);
  });

  it.each([
    { usage: ['invalid'] },
    { usage: 'invalid' },
    { usage: { input_tokens: 10, input_tokens_details: [] } },
  ])('marks a present malformed receipt invalid (%j)', async ({ usage }) => {
    const provider = adapter(() => Promise.resolve(Response.json({ ...completed, usage })), 16);
    const output = await provider.generate(request, '');
    expect(output.usage).toMatchObject({ kind: 'missing', reason: 'invalid_fields' });
  });
  it('sends typed inputs and the authorized cap and accounts for disjoint usage', async () => {
    const fetch = vi.fn<ProviderFetch>(() => Promise.resolve(Response.json(completed)));
    const provider = adapter(fetch);
    const result = await provider.generate(
      {
        ...request,
        reasoningEffort: 'low',
        responseFormat: {
          type: 'json',
          name: 'short json',
          schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
          strict: true,
        },
      },
      'the-seam-key-is-never-sent',
    );
    expect(result).toEqual({
      content: [{ type: 'text', text: 'pong' }],
      requestEvidence: { effort: 'low', outputTokens: 32 },
      stopReason: 'stop',
      usage: {
        kind: 'complete',
        usage: {
          inputTokens: 13,
          cacheReadTokens: 3,
          outputTokens: 4,
          reasoningTokens: 1,
        },
      },
      raw: undefined,
    });
    const [target, init] = fetch.mock.calls[0] ?? [];
    expect(target).toBe(baseUrl + '/responses');
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
    const wire: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '');
    expect(wire).toEqual({
      model,
      store: false,
      stream: false,
      instructions: request.system,
      input: [{ role: 'user', content: 'ping' }],
      max_output_tokens: 32,
      text: {
        format: {
          type: 'json_schema',
          name: 'short_json',
          schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
          strict: true,
        },
      },
      reasoning: { effort: 'low' },
      include: ['reasoning.encrypted_content'],
    });
  });

  it('refuses a mismatched model, a small cap and unowned options before fetch', async () => {
    const fetch = vi.fn<ProviderFetch>();
    const provider = adapter(fetch);
    const mismatches = [
      { ...request, model: 'lab/other' },
      { ...request, maxTokens: 15 },
      { ...request, providerOptions: { previous_response_id: 'foreign-response' } },
      { ...request, reasoningEffort: 'max' as const },
    ];
    for (const invalid of mismatches)
      await expect(provider.generate(invalid, '')).rejects.toMatchObject({
        llmError: { kind: 'bad_request' },
      });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('commits fragmented UTF-8 and a correlated tool call after its final result', async () => {
    const stream = wireEvents([
      responseStart,
      { type: 'response.output_text.delta', delta: 'çiçek' },
      toolStart,
      {
        type: 'response.function_call_arguments.delta',
        output_index: 1,
        item_id: tool.id,
        delta: '{"word":',
      },
      {
        type: 'response.function_call_arguments.delta',
        output_index: 1,
        item_id: tool.id,
        delta: '"çiçek"}',
      },
      {
        type: 'response.function_call_arguments.done',
        output_index: 1,
        item_id: tool.id,
        arguments: tool.arguments,
      },
      { type: 'response.output_item.done', output_index: 1, item: tool },
      {
        type: 'response.completed',
        response: {
          ...completed,
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'çiçek' }] }, tool],
        },
      },
    ]);
    const provider = adapter(() => Promise.resolve(stream));
    const chunks = await collect(
      provider.stream(
        {
          ...request,
          tools: [
            { name: 'echo', description: 'Echo a synthetic word.', parameters: { type: 'object' } },
          ],
        },
        '',
      ),
    );
    expect(chunks).toEqual([
      { type: 'text_delta', text: 'çiçek' },
      { type: 'tool_call_start', id: 'call_1', name: 'echo' },
      { type: 'tool_call_delta', id: 'call_1', argsJsonDelta: tool.arguments },
      { type: 'tool_call_end', id: 'call_1' },
      {
        type: 'stop',
        requestEvidence: { effort: 'omitted', outputTokens: 32 },
        stopReason: 'tool_use',
        usage: {
          kind: 'complete',
          usage: {
            inputTokens: 13,
            cacheReadTokens: 3,
            outputTokens: 4,
            reasoningTokens: 1,
          },
        },
      },
    ]);
  });

  it.each([
    [
      'late event',
      [
        { type: 'response.completed', response: completed },
        { type: 'response.output_text.delta', delta: 'late' },
      ],
    ],
    [
      'changed item suffix',
      [
        responseStart,
        toolStart,
        {
          type: 'response.function_call_arguments.done',
          output_index: 1,
          item_id: 'fc_1:47',
          arguments: tool.arguments,
        },
        { type: 'response.output_item.done', output_index: 1, item: tool },
        {
          type: 'response.completed',
          response: { ...completed, output: [...completed.output, tool] },
        },
      ],
    ],
    ['unconfirmed stop', [{ type: 'response.output_text.delta', delta: 'pong' }]],
    ['mismatched status', [{ type: 'response.incomplete', response: completed }]],
    [
      'mismatched model',
      [{ type: 'response.completed', response: { ...completed, model: 'lab/other' } }],
    ],
    [
      'mismatched tool arguments',
      [
        {
          type: 'response.function_call_arguments.delta',
          output_index: 1,
          item_id: tool.id,
          delta: '{}',
        },
        {
          type: 'response.function_call_arguments.done',
          item_id: tool.id,
          arguments: '{"changed":true}',
        },
      ],
    ],
  ])('does not acknowledge an ambiguous result with %s', async (_, events) => {
    const provider = adapter(() => Promise.resolve(wireEvents(events)));
    const chunks = await collect(provider.stream(request, ''));
    expect(chunks.some(({ type }) => type === 'stop' || type === 'tool_call_start')).toBe(false);
    expect(chunks.at(-1)).toMatchObject({
      type: 'error',
      error: { kind: 'unknown', retryable: false },
    });
  });

  it.each([
    {
      type: 'response.output_item.done',
      item: { ...completed.output[0], id: 'msg_1', role: 'user' },
    },
    {
      type: 'response.output_item.done',
      item: { ...completed.output[0], id: 'msg_1', status: 'incomplete' },
    },
    {
      type: 'response.output_item.done',
      item: { type: 'message', id: 'msg_1', content: [{ type: 'refusal', refusal: 'denied' }] },
    },
    { type: 'response.output_text.done', content_index: 0, item_id: 'msg_1', text: 'different' },
    {
      type: 'response.content_part.done',
      content_index: 0,
      item_id: 'msg_1',
      part: { type: 'output_text', text: 'different' },
    },
    {
      type: 'response.output_item.added',
      item: { ...completed.output[0], id: 'msg_1', status: 'incomplete' },
    },
    { type: 'response.in_progress', response: { id: completed.id, model: 'wrong' } },
    { type: 'response.refusal.delta', item_id: 'msg_1', delta: 'denied' },
    {
      type: 'response.content_part.done',
      item_id: 'msg_1',
      part: { type: 'refusal', refusal: 'denied' },
    },
  ])('never lets a completed tool override earlier message evidence %#', async (frame) => {
    const provider = adapter(() =>
      Promise.resolve(
        wireEvents([
          responseStart,
          { ...frame, output_index: 0 },
          toolStart,
          {
            type: 'response.function_call_arguments.done',
            item_id: tool.id,
            output_index: 1,
            arguments: tool.arguments,
          },
          { type: 'response.output_item.done', output_index: 1, item: tool },
          {
            type: 'response.completed',
            response: { ...completed, output: [{ ...completed.output[0], id: 'msg_1' }, tool] },
          },
        ]),
      ),
    );
    const chunks = await collect(provider.stream({ ...request, tools: definitions }, ''));
    expect(chunks.some((chunk) => chunk.type === 'tool_call_start' || chunk.type === 'stop')).toBe(
      false,
    );
    expect(chunks.at(-1)).toMatchObject({ type: 'error', error: { code: 'protocol_invalid' } });
  });

  it.each([
    ['completed', 'stop'],
    ['incomplete', 'length'],
    ['refusal', 'content_filter'],
  ] as const)('preserves a consistent %s message item', async (outcome, stopReason) => {
    const status = outcome === 'incomplete' ? 'incomplete' : 'completed';
    const message = {
      type: 'message',
      id: 'msg_1',
      role: 'assistant',
      status,
      content:
        outcome === 'refusal'
          ? [{ type: 'refusal', refusal: 'denied' }]
          : [{ type: 'output_text', text: 'pong' }],
    };
    const response = {
      ...completed,
      status,
      output: [message],
      ...(status === 'incomplete' ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
    };
    const provider = adapter(() =>
      Promise.resolve(
        wireEvents([
          responseStart,
          {
            type: 'response.output_item.added',
            output_index: 0,
            item: { ...message, status: 'in_progress', content: [] },
          },
          ...(outcome === 'refusal'
            ? []
            : [
                {
                  type: 'response.output_text.done',
                  item_id: 'msg_1',
                  content_index: 0,
                  text: 'pong',
                },
                {
                  type: 'response.content_part.done',
                  output_index: 0,
                  content_index: 0,
                  part: message.content[0],
                },
              ]),
          { type: 'response.output_item.done', output_index: 0, item: message },
          { type: 'response.' + status, response },
        ]),
      ),
    );
    const req: LlmRequest = { ...request, reasoningEffort: 'low' };
    const generated = await adapter(() => Promise.resolve(Response.json(response))).generate(
      req,
      '',
    );
    const chunks = await collect(provider.stream(req, ''));
    const expected = {
      stopReason,
      requestEvidence: { effort: 'low', outputTokens: 32 },
      usage: { kind: 'complete', usage: { outputTokens: 4, reasoningTokens: 1 } },
    };
    expect(generated).toMatchObject(expected);
    expect(chunks.at(-1)).toMatchObject({ type: 'stop', ...expected });
  });

  it.each(['done', 'terminal', 'error', 'details'])(
    'never releases a conflicting function call at %s',
    async (at) => {
      const partial = { ...tool, status: 'incomplete' };
      const terminal = {
        ...completed,
        output: [...completed.output, at === 'terminal' ? partial : tool],
        ...(at === 'error' ? { error: { code: 'failure' } } : {}),
        ...(at === 'details' ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
      };
      const provider = adapter(() =>
        Promise.resolve(
          wireEvents([
            responseStart,
            toolStart,
            {
              type: 'response.function_call_arguments.done',
              item_id: tool.id,
              output_index: 1,
              arguments: tool.arguments,
            },
            {
              type: 'response.output_item.done',
              output_index: 1,
              item: at === 'done' ? partial : tool,
            },
            { type: 'response.completed', response: terminal },
          ]),
        ),
      );
      const chunks = await collect(provider.stream({ ...request, tools: definitions }, ''));
      expect(
        chunks.some((chunk) => chunk.type === 'tool_call_start' || chunk.type === 'stop'),
      ).toBe(false);
      expect(chunks.at(-1)).toMatchObject({
        type: 'error',
        error: { code: 'protocol_invalid', retryable: false },
      });
      if (at !== 'done') {
        const buffered = adapter(() => Promise.resolve(Response.json(terminal)));
        await expect(
          buffered.generate({ ...request, tools: definitions }, ''),
        ).rejects.toMatchObject({ llmError: { code: 'protocol_invalid' } });
      }
    },
  );

  it.each([
    ['completed', 0],
    ['completed', undefined],
    ['incomplete', 0],
    ['incomplete', undefined],
  ] as const)(
    'rejects a changed message identity with matching text on %s at index %s',
    async (status, output_index) => {
      const provider = adapter(() =>
        Promise.resolve(
          wireEvents([
            {
              type: 'response.output_text.delta',
              output_index,
              item_id: 'msg_1:123',
              delta: 'pong',
            },
            {
              type: 'response.' + status,
              response: {
                ...completed,
                status,
                output: [{ ...completed.output[0], id: 'msg_1:456' }],
              },
            },
          ]),
        ),
      );
      expect((await collect(provider.stream(request, ''))).at(-1)).toMatchObject({
        type: 'error',
        error: { code: 'protocol_invalid' },
      });
    },
  );

  it.each([
    [{}, 'stop'],
    [{ id: 'fc_1:47' }, 'error'],
    [{ call_id: 'call_2' }, 'error'],
    [{ name: 'other' }, 'error'],
  ] as const)(
    'checks incomplete function identity without executing an unfinished call %#',
    async (fields, end) => {
      const response = {
        ...completed,
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
        output: [...completed.output, { ...tool, status: 'incomplete', arguments: '{', ...fields }],
      };
      const provider = adapter(() =>
        Promise.resolve(
          wireEvents([responseStart, toolStart, { type: 'response.incomplete', response }]),
        ),
      );
      const chunks = await collect(provider.stream({ ...request, tools: definitions }, ''));
      expect(chunks.some((chunk) => chunk.type === 'tool_call_start')).toBe(false);
      expect(chunks.at(-1)).toMatchObject(
        end === 'stop'
          ? { type: 'stop', stopReason: 'length', usage: { kind: 'complete' } }
          : { type: 'error', error: { code: 'protocol_invalid', usage: { kind: 'partial' } } },
      );
    },
  );

  it.each([
    'response.output_text.done',
    'response.content_part.added',
    'response.content_part.done',
    'response.refusal.delta',
    'response.refusal.done',
    'response.output_text.annotation.added',
  ])('blocks a tool after a message identity conflict on %s', async (type) => {
    const provider = adapter(() =>
      Promise.resolve(
        wireEvents([
          responseStart,
          {
            type: 'response.output_text.delta',
            output_index: 0,
            item_id: 'msg_1:123',
            delta: 'pong',
          },
          { type, output_index: 0, item_id: 'msg_1:456', text: 'pong' },
          toolStart,
          {
            type: 'response.function_call_arguments.done',
            item_id: tool.id,
            output_index: 1,
            arguments: tool.arguments,
          },
          { type: 'response.output_item.done', output_index: 1, item: tool },
          {
            type: 'response.completed',
            response: { ...completed, output: [{ ...completed.output[0], id: 'msg_1:123' }, tool] },
          },
        ]),
      ),
    );
    const chunks = await collect(provider.stream({ ...request, tools: definitions }, ''));
    expect(chunks.some((chunk) => chunk.type === 'tool_call_start')).toBe(false);
    expect(chunks.at(-1)).toMatchObject({ type: 'error', error: { code: 'protocol_invalid' } });
  });

  it('refuses a changed response or function identity even when the final tool is allowed', async () => {
    const provider = adapter(() =>
      Promise.resolve(
        wireEvents([
          responseStart,
          toolStart,
          {
            type: 'response.function_call_arguments.done',
            item_id: tool.id,
            output_index: 1,
            arguments: tool.arguments,
          },
          { type: 'response.output_item.done', output_index: 1, item: tool },
          {
            type: 'response.completed',
            response: {
              ...completed,
              output: [completed.output[0], { ...tool, call_id: 'changed' }],
            },
          },
        ]),
      ),
    );
    const chunks = await collect(provider.stream({ ...request, tools: definitions }, ''));
    expect(chunks).toMatchObject([
      {
        type: 'error',
        error: { code: 'protocol_invalid' },
      },
    ]);
  });

  it('retains reasoning for long tool turns while another turn shares the adapter', async () => {
    const reply = {
      ...completed,
      output: [
        {
          type: 'reasoning',
          id: 'reasoning_fixture',
          summary: [],
          encrypted_content: 'opaque-fixture-value',
        },
        ...completed.output,
      ],
    };
    const send = vi.fn<ProviderFetch>(() => Promise.resolve(Response.json(reply)));
    const provider = adapter(send);
    const session = new AbortController().signal;
    const otherSession = new AbortController().signal;
    const turns = await Promise.all(
      Array.from({ length: 33 }, async () => {
        const [first] = await Promise.all([
          provider.generate({ ...request, signal: session }, ''),
          provider.generate({ ...request, signal: otherSession }, ''),
        ]);
        return first;
      }),
    );
    await provider.generate(
      {
        ...request,
        signal: session,
        messages: [
          ...request.messages,
          ...turns.map(({ content }) => ({ role: 'assistant' as const, content })),
        ],
      },
      '',
    );
    const raw = send.mock.lastCall?.[1]?.body;
    expect(typeof raw).toBe('string');
    expect(typeof raw === 'string' && raw.match(/opaque-fixture-value/gu)?.length).toBe(33);
  });

  it('replays typed local functions and keeps encrypted continuation scoped to its original adapter', async () => {
    const returned = {
      ...completed,
      output: [
        {
          type: 'reasoning',
          id: 'reason_1',
          summary: [],
          encrypted_content: 'fixture-encrypted-state',
        },
        tool,
      ],
    };
    const fetch = vi
      .fn<ProviderFetch>()
      .mockImplementationOnce(() => Promise.resolve(Response.json(returned)))
      .mockImplementation(() => Promise.resolve(Response.json(completed)));
    const provider = adapter(fetch);
    const result = await provider.generate({ ...request, tools: definitions }, '');
    const next: LlmRequest = {
      ...request,
      tools: definitions,
      messages: [
        ...request.messages,
        { role: 'assistant', content: result.content },
        {
          role: 'tool',
          content: [{ type: 'tool_result', toolCallId: tool.call_id, result: 'echoed' }],
        },
      ],
    };
    await provider.generate(next, '');
    await adapter(fetch).generate(next, '');
    const body = (index: number): unknown => {
      const raw = fetch.mock.calls[index]?.[1]?.body;
      return JSON.parse(typeof raw === 'string' ? raw : '');
    };
    expect(body(1)).toMatchObject({
      input: [
        { role: 'user', content: 'ping' },
        { type: 'reasoning', id: 'reason_1', encrypted_content: 'fixture-encrypted-state' },
        { type: 'function_call', call_id: tool.call_id },
        { type: 'function_call_output', call_id: tool.call_id, output: 'echoed' },
      ],
    });
    expect(body(2)).toMatchObject({
      input: [
        { role: 'user', content: 'ping' },
        { type: 'function_call', call_id: tool.call_id },
        { type: 'function_call_output', call_id: tool.call_id },
      ],
    });
  });

  it('rejects a schema the strict profile cannot honor before dispatch', async () => {
    const send = vi.fn<ProviderFetch>();
    await expect(
      adapter(send).generate(
        {
          ...request,
          responseFormat: { type: 'json', schema: { type: 'object' }, strict: true },
        },
        '',
      ),
    ).rejects.toMatchObject({ llmError: { kind: 'bad_request' } });
    expect(send).not.toHaveBeenCalled();
  });

  it('settles a large repeated terminal text without waiting for the connection to close', async () => {
    const delta = 'x'.repeat(8192);
    const text = delta.repeat(32);
    const frames = [
      ...Array.from({ length: 32 }, () => ({ type: 'response.output_text.delta', delta })),
      {
        type: 'response.completed',
        response: {
          ...completed,
          output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
        },
      },
    ];
    const cancel = vi.fn();
    const wire = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const [sequence_number, frame] of frames.entries()) {
          controller.enqueue(
            new TextEncoder().encode(
              'data: ' + JSON.stringify({ ...frame, sequence_number }) + '\n\n',
            ),
          );
        }
      },
      cancel,
    });
    const provider = adapter(() =>
      Promise.resolve(new Response(wire, { headers: { 'content-type': 'text/event-stream' } })),
    );
    const chunks = await collect(provider.stream(request, ''));
    expect(
      chunks
        .filter((chunk) => chunk.type === 'text_delta')
        .map((chunk) => chunk.text)
        .join(''),
    ).toBe(text);
    expect(chunks.at(-1)).toMatchObject({
      type: 'stop',
      stopReason: 'stop',
      usage: { kind: 'complete', usage: { inputTokens: 13, outputTokens: 4 } },
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('retains the terminal usage of a failed response only for the bound model', async () => {
    const failure = { ...completed, status: 'failed', output: [] };
    for (const deliveredModel of [model, 'lab/other']) {
      const response = { ...failure, model: deliveredModel };
      const kind = deliveredModel === model ? 'complete' : 'partial';
      const provider = adapter(() => Promise.resolve(Response.json(response)));
      await expect(provider.generate(request, '')).rejects.toMatchObject({
        llmError: { usage: { kind } },
      });
      const stream = adapter(() =>
        Promise.resolve(wireEvents([{ type: 'response.failed', response }])),
      );
      expect((await collect(stream.stream(request, ''))).at(-1)).toMatchObject({
        type: 'error',
        error: { usage: { kind } },
      });
    }
  });

  it.each([false, true])(
    'accepts a confirmed Responses stream with a final marker (split=%s)',
    async (split) => {
      const terminal = {
        ...completed,
        output: [{ type: 'reasoning', id: 'rs_1', summary: null }, ...completed.output],
      };
      const frames = [
        { type: 'response.output_text.delta', delta: 'pong' },
        { type: 'response.completed', response: terminal },
      ]
        .map(
          (event, sequence_number) =>
            'event: ' +
            event.type +
            '\ndata: ' +
            JSON.stringify({ ...event, sequence_number }) +
            '\n\n',
        )
        .join('');
      const marker = 'data: [DONE]\n\n';
      const provider = adapter(() =>
        Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                for (const piece of split ? [frames + 'data: [D', 'ONE]\n\n'] : [frames + marker])
                  controller.enqueue(new TextEncoder().encode(piece));
                controller.close();
              },
            }),
            { headers: { 'content-type': 'text/event-stream' } },
          ),
        ),
      );
      const chunks = await collect(provider.stream(request, ''));
      expect(chunks.at(-1)).toMatchObject({
        type: 'stop',
        usage: {
          kind: 'complete',
          usage: {
            inputTokens: 13,
            cacheReadTokens: 3,
            outputTokens: 4,
            reasoningTokens: 1,
          },
        },
      });
    },
  );

  it.each([
    { incomplete_details: { reason: 'max_output_tokens' } },
    { error: { code: 'internal_error' } },
    { output: [{ ...completed.output[0], status: 'incomplete' }] },
    { output: [{ type: 'reasoning', id: 'rs_1', status: 'incomplete' }, ...completed.output] },
    { output: [{ ...completed.output[0], role: 'user' }] },
  ])('refuses contradictory completed response metadata in JSON and SSE %#', async (override) => {
    const response = { ...completed, ...override };
    const provider = adapter(() => Promise.resolve(Response.json(response)));
    const stream = adapter(() =>
      Promise.resolve(wireEvents([{ type: 'response.completed', response }])),
    );
    const expected = { code: 'protocol_invalid', retryable: false, usage: { kind: 'partial' } };
    await expect(provider.generate({ ...request, exactOneShot: true }, '')).rejects.toMatchObject({
      llmError: expected,
    });
    await expect(provider.generate(request, '')).rejects.toMatchObject({ llmError: expected });
    expect(await collect(stream.stream(request, ''))).toMatchObject([
      { type: 'error', error: expected },
    ]);
  });

  it('finishes a marker split across asynchronous transport reads', async () => {
    const frame = JSON.stringify({
      type: 'response.completed',
      response: completed,
      sequence_number: 1,
    });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: ' + frame + '\n\ndata: [D'));
      },
      async pull(controller) {
        await new Promise<void>((resolve) => setTimeout(resolve, 5));
        controller.enqueue(new TextEncoder().encode('ONE]\n\n'));
        controller.close();
      },
    });
    const provider = adapter(() =>
      Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } })),
    );
    expect((await collect(provider.stream(request, ''))).at(-1)).toMatchObject({
      type: 'stop',
      usage: { kind: 'complete' },
    });
  });

  it.each([
    [
      'xai',
      'https://api.x.ai/v1',
      'invalid-argument',
      'Incorrect API key provided. PRIVATE',
      'auth',
    ],
    [
      'other',
      'https://api.x.ai/v1',
      'invalid-argument',
      'Incorrect API key provided. PRIVATE',
      'bad_request',
    ],
    [
      'xai',
      'https://other.example/v1',
      'invalid-argument',
      'Incorrect API key provided. PRIVATE',
      'bad_request',
    ],
    ['xai', 'https://api.x.ai/v1', 'other', 'Incorrect API key provided. PRIVATE', 'bad_request'],
    ['xai', 'https://api.x.ai/v1', 'invalid-argument', 'other PRIVATE', 'bad_request'],
    [
      'xai',
      'https://api.x.ai/v1',
      'invalid-argument',
      'Incorrect API key provided. PRIVATE' + 'x'.repeat(4096),
      'bad_request',
    ],
  ] as const)(
    'narrows an xAI key refusal only at its verified origin %#',
    async (id, baseUrl, code, error, kind) => {
      const send = vi.fn<ProviderFetch>(() =>
        Promise.resolve(Response.json({ code, error }, { status: 400 })),
      );
      const provider = adapter(send, undefined, { id, baseUrl });
      const chunks = await collect(provider.stream(request, ''));
      expect(chunks.at(-1)).toMatchObject({
        type: 'error',
        error: {
          kind,
          status: 400,
          code: kind === 'auth' ? 'invalid_key' : 'route_request_rejected',
          retryable: false,
        },
      });
      expect(JSON.stringify(chunks)).not.toContain('PRIVATE');
      expect(send).toHaveBeenCalledOnce();
    },
  );

  it.each([true, false])(
    'stops xAI classification at 4096 bytes and requires a closed envelope (closed=%s)',
    async (closed) => {
      const text = JSON.stringify({
        code: 'invalid-argument',
        error: 'Incorrect API key provided. PRIVATE',
      });
      const bytes = new TextEncoder().encode(text.padEnd(4096));
      const cancel = vi.fn();
      const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
        if (pull.mock.calls.length > 1) {
          controller.close();
          return;
        }
        controller.enqueue(bytes);
        if (closed) controller.close();
      });
      const body = new ReadableStream<Uint8Array>({ pull, cancel }, { highWaterMark: 0 });
      const provider = adapter(
        () => Promise.resolve(new Response(body, { status: 400 })),
        undefined,
        xai,
      );
      const chunks = await collect(provider.stream(request, ''));
      expect(chunks).toMatchObject([
        {
          type: 'error',
          error: { status: 400, code: closed ? 'invalid_key' : 'route_request_rejected' },
        },
      ]);
      expect(pull).toHaveBeenCalledOnce();
      expect(cancel).toHaveBeenCalledTimes(closed ? 0 : 1);
      expect(body.locked).toBe(false);
      expect(JSON.stringify(chunks)).not.toContain('PRIVATE');
    },
  );

  it('cancels an xAI error body when abort wins before diagnostic work can start', async () => {
    const controller = new AbortController();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const provider = adapter(
      () => {
        controller.abort();
        return Promise.resolve(new Response(body, { status: 400 }));
      },
      undefined,
      xai,
    );
    await expect(
      provider.generate({ ...request, signal: controller.signal }, ''),
    ).rejects.toMatchObject({
      llmError: { code: 'outcome_unknown', retryable: false },
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it.each(['abort', 'return'] as const)(
    'joins pending xAI diagnostic cleanup after %s without classifying a truncated envelope',
    async (stop) => {
      const controller = new AbortController();
      let release = () => {};
      const cancel = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(
            new TextEncoder().encode(
              JSON.stringify({
                code: 'invalid-argument',
                error: 'Incorrect API key provided. PRIVATE',
              }),
            ),
          );
        },
        cancel,
      });
      const send = vi.fn<ProviderFetch>(() => Promise.resolve(new Response(body, { status: 400 })));
      const provider = adapter(send, undefined, xai);
      const iterator = provider
        .stream({ ...request, signal: controller.signal }, '')
        [Symbol.asyncIterator]();
      const next = iterator.next();
      await vi.waitFor(() => expect(body.locked).toBe(true));
      const ending = stop === 'return' ? iterator.return?.() : controller.abort();
      expect(cancel).toHaveBeenCalledOnce();
      await Promise.resolve();
      expect(body.locked).toBe(true);
      release();
      const [result] = await Promise.all([next, ending]);
      expect(result.value).toMatchObject({
        type: 'error',
        error: { code: 'outcome_unknown', retryable: false },
      });
      expect(JSON.stringify(result)).not.toContain('PRIVATE');
      await iterator.return?.();
      expect(body.locked).toBe(false);
      expect(send).toHaveBeenCalledOnce();
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it.each(['auto', 'none', 'required', { name: 'echo' }] as const)(
    'uses only automatic Meta wire selection and enforces %j locally',
    async (toolChoice) => {
      const send = vi.fn<ProviderFetch>(() =>
        Promise.resolve(
          Response.json({
            ...completed,
            output: toolChoice === 'none' ? completed.output : [tool],
          }),
        ),
      );
      const provider = adapter(send, undefined, {
        id: 'meta',
        baseUrl: 'https://api.meta.ai:443/v1',
      });
      const tools = [...definitions, { name: 'other', parameters: { type: 'object' as const } }];
      await provider.generate({ ...request, tools, toolChoice }, '');
      const body = send.mock.calls[0]?.[1]?.body;
      const wire: unknown = JSON.parse(typeof body === 'string' ? body : '');
      expect(wire).not.toHaveProperty('tool_choice');
      if (toolChoice === 'none') expect(wire).not.toHaveProperty('tools');
      else expect(wire).toHaveProperty('tools.length', typeof toolChoice === 'object' ? 1 : 2);
      if (typeof toolChoice === 'object') expect(wire).toHaveProperty('tools.0.name', 'echo');
      expect(send).toHaveBeenCalledOnce();
    },
  );
  it.each([
    ['private-alias', 'https://api.meta.ai/v1/', true],
    ['meta', 'https://api.meta.ai.example.test/v1', false],
    ['meta', 'https://api.meta.ai:8443/v1', false],
    ['meta', 'https://api.meta.ai/v1/other', false],
  ] as const)(
    'uses the Meta selector rule only at its reviewed endpoint %#',
    async (id, baseUrl, automatic) => {
      const send = vi.fn<ProviderFetch>(() =>
        Promise.resolve(Response.json({ ...completed, output: [tool] })),
      );
      const provider = adapter(send, undefined, { id, baseUrl });
      await provider.generate({ ...request, tools: definitions, toolChoice: 'required' }, '');
      const body = send.mock.calls[0]?.[1]?.body;
      const wire: unknown = JSON.parse(typeof body === 'string' ? body : '');
      if (automatic) expect(wire).not.toHaveProperty('tool_choice');
      else expect(wire).toHaveProperty('tool_choice', 'required');
    },
  );

  it('rejects a missing named call from Meta without repeating the request', async () => {
    const send = vi.fn<ProviderFetch>(() => Promise.resolve(Response.json(completed)));
    const provider = adapter(send, undefined, {
      id: 'meta',
      baseUrl: 'https://api.meta.ai:443/v1',
    });
    await expect(
      provider.generate({ ...request, tools: definitions, toolChoice: { name: 'echo' } }, ''),
    ).rejects.toMatchObject({ llmError: { code: 'protocol_invalid' } });
    expect(send).toHaveBeenCalledOnce();
  });

  it.each([400, 409, 413, 422])(
    'classifies HTTP %s without exposing the response body',
    async (status) => {
      const provider = adapter(() =>
        Promise.resolve(Response.json({ error: 'PRIVATE' }, { status })),
      );
      const chunks = await collect(provider.stream(request, ''));
      expect(chunks.at(-1)).toMatchObject({
        type: 'error',
        error: { status, code: 'route_request_rejected', retryable: false },
      });
      expect(JSON.stringify(chunks)).not.toContain('PRIVATE');
    },
  );

  it.each([
    [{ id: '?PRIVATE' }, 'The response had an invalid identifier.'],
    [
      { output: [{ type: 'reasoning', id: 'rs_1', summary: 'PRIVATE' }] },
      'The response had invalid reasoning metadata.',
    ],
    [
      { output: [{ type: 'message', content: [{ type: 'PRIVATE' }] }] },
      'The response had invalid message content.',
    ],
    [{ output: [{ type: 'PRIVATE' }] }, 'The response had an invalid output item.'],
  ] as const)(
    'classifies invalid terminal data without exposing its value %#',
    async (fields, message) => {
      const provider = adapter(() =>
        Promise.resolve(
          wireEvents([{ type: 'response.completed', response: { ...completed, ...fields } }]),
        ),
      );
      const chunks = await collect(provider.stream(request, ''));
      expect(chunks.at(-1)).toMatchObject({
        type: 'error',
        error: { code: 'protocol_invalid', message, retryable: false },
      });
      expect(JSON.stringify(chunks)).not.toContain('PRIVATE');
    },
  );

  it('reports an incomplete stream without repeating the provider text', async () => {
    const provider = adapter(() =>
      Promise.resolve(wireEvents([{ type: 'response.output_text.delta', delta: 'private-text' }])),
    );
    expect((await collect(provider.stream(request, ''))).at(-1)).toMatchObject({
      type: 'error',
      error: {
        code: 'protocol_invalid',
        message: 'The provider stream ended before the response was confirmed.',
        retryable: false,
      },
    });
  });

  it.each(['early', 'duplicate', 'named', 'changed', 'malformed', 'late'])(
    'rejects a %s Responses marker or terminal',
    async (kind) => {
      const terminal =
        'data: ' +
        JSON.stringify({
          type: 'response.completed',
          sequence_number: 1,
          response: {
            ...completed,
            ...(kind === 'changed' ? { model: 'other' } : {}),
            ...(kind === 'malformed'
              ? { output: [{ type: 'reasoning', id: 'rs_1', summary: {} }] }
              : {}),
          },
        }) +
        '\n\n';
      const marker = 'data: [DONE]\n\n';
      const body =
        (kind === 'early' ? '' : terminal) +
        (kind === 'named' ? 'event: error\n' : '') +
        marker +
        (kind === 'duplicate' ? marker : kind === 'late' ? terminal : '');
      const provider = adapter(() =>
        Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } })),
      );
      expect((await collect(provider.stream(request, ''))).at(-1)).toMatchObject({
        type: 'error',
        error: {
          code: 'protocol_invalid',
          retryable: false,
        },
      });
    },
  );

  it('does not promote missing cache counts to zero on a valid completion', async () => {
    const provider = adapter(() =>
      Promise.resolve(
        wireEvents([
          {
            type: 'response.completed',
            response: {
              ...completed,
              usage: { input_tokens: 16, output_tokens: 4, total_tokens: 20 },
            },
          },
        ]),
      ),
    );
    expect((await collect(provider.stream(request, ''))).at(-1)).toMatchObject({
      type: 'stop',
      usage: { kind: 'partial', reason: 'missing_fields', known: { outputTokens: 4 } },
    });
  });

  it('retains a complete usage receipt when the trailing wire is malformed', async () => {
    const provider = adapter(() =>
      Promise.resolve(
        wireEvents([
          { type: 'response.completed', response: completed },
          { type: 'response.output_text.delta', delta: 'late' },
        ]),
      ),
    );
    const chunks = await collect(provider.stream(request, ''));
    expect(chunks).toMatchObject([
      {
        type: 'error',
        error: { usage: { kind: 'complete', usage: { inputTokens: 13, outputTokens: 4 } } },
      },
    ]);
  });

  it('keeps a conflicting receipt for the same response from settling complete usage', async () => {
    const alternate = {
      ...completed,
      usage: { ...nativeUsage, output_tokens: 7, total_tokens: 23 },
    };
    type NativeReply = Omit<typeof completed, 'usage'> & { readonly usage?: unknown };
    const stream = (second: NativeReply, first: NativeReply = completed) =>
      collect(
        adapter(() =>
          Promise.resolve(
            wireEvents([
              { type: 'response.completed', response: first },
              { type: 'response.completed', response: second },
            ]),
          ),
        ).stream(request, ''),
      );
    expect((await stream(alternate)).at(-1)).toMatchObject({
      type: 'error',
      error: {
        usage: {
          kind: 'partial',
          reason: 'contradictory_fields',
          known: { inputTokens: 13, outputTokens: 4 },
        },
      },
    });
    expect((await stream({ ...alternate, id: 'resp_other' })).at(-1)).toMatchObject({
      type: 'error',
      error: { usage: { kind: 'complete', usage: { inputTokens: 13, outputTokens: 4 } } },
    });
    for (const trailingUsage of [
      undefined,
      {},
      'unusable',
      { output_tokens: 7, input_tokens: 'invalid' },
      { input_tokens_details: { cached_tokens: 5 }, total_tokens: 4 },
      { input_tokens_details: { cached_tokens: 5 }, output_tokens: 4, total_tokens: 8 },
      { output_tokens_details: { reasoning_tokens: 7 }, total_tokens: 6 },
      { input_tokens: 8, output_tokens_details: { reasoning_tokens: 7 }, total_tokens: 14 },
      { output_tokens: 4 },
    ]) {
      expect((await stream({ ...completed, usage: trailingUsage })).at(-1)).toMatchObject({
        type: 'error',
        error: { usage: { kind: 'complete', usage: { inputTokens: 13, outputTokens: 4 } } },
      });
    }
    expect(
      (await stream(completed, { ...completed, usage: { input_tokens: 17 } })).at(-1),
    ).toMatchObject({
      type: 'error',
      error: { usage: { kind: 'missing', reason: 'contradictory_fields' } },
    });
    for (const usage of [
      { output_tokens: 8 },
      { input_tokens: 17 },
      { input_tokens_details: { cached_tokens: 4 } },
      { total_tokens: 21 },
    ]) {
      expect((await stream({ ...completed, usage })).at(-1)).toMatchObject({
        type: 'error',
        error: { usage: { kind: 'partial', reason: 'contradictory_fields' } },
      });
    }
  });

  it('rejects a credential reflected in opaque state or typed tool parameters', async () => {
    const numeric = '640113';
    const other = 'synthetic-private-opaque';
    const bodies = [
      { key: numeric, output: [{ ...tool, arguments: '{"n":16401130}' }] },
      {
        key: other,
        output: [{ type: 'reasoning', id: 'reason_1', summary: [], encrypted_content: other }],
      },
    ];
    for (const fixture of bodies) {
      const provider = adapter((_url, _init, work) => {
        work?.protectResponseCredential?.(fixture.key);
        return Promise.resolve(Response.json({ ...completed, output: fixture.output }));
      });
      const failed: unknown = await provider
        .generate({ ...request, tools: definitions }, '')
        .catch((error: unknown) => error);
      expect(failed).toMatchObject({ llmError: { code: 'protocol_invalid', retryable: false } });
      expect(JSON.stringify(failed)).not.toContain(fixture.key);
    }
  });

  it('preserves partial usage for contradictory totals', async () => {
    const provider = adapter(() =>
      Promise.resolve(
        Response.json({ ...completed, usage: { ...nativeUsage, total_tokens: 400 } }),
      ),
    );
    await expect(provider.generate(request, '')).resolves.toMatchObject({
      usage: { kind: 'partial', reason: 'contradictory_fields' },
    });
  });
});

it.each([
  ['delivered', 1],
  ['pending', 1],
  ['conflicting', 1],
  ['failed', 1],
  ['failed conflicting', 1],
  ['duplicate conflicting', 1],
  ['other model', 1],
  ['delivered', 255],
  ['delivered', 256],
  ['delivered', 257],
  ['conflicting', 257],
] as const)(
  'accounts only delivered Responses receipts on an early consumer return (%s, %i deltas)',
  async (kind, count) => {
    const failed = kind.startsWith('failed') || kind === 'other model';
    const delta = count === 1 ? 'pong' : 'x';
    const response = failed
      ? {
          ...completed,
          status: 'failed',
          model: kind === 'other model' ? 'lab/other' : model,
          output: [],
        }
      : {
          ...completed,
          output: [
            { type: 'message', content: [{ type: 'output_text', text: delta.repeat(count) }] },
          ],
        };
    const terminal = {
      type: failed ? 'response.failed' : 'response.completed',
      response,
      sequence_number: count,
    };
    const frames = [
      ...Array.from({ length: count }, (_, sequence_number) => ({
        type: 'response.output_text.delta',
        delta,
        sequence_number,
      })),
      ...(kind === 'pending' ? [] : [terminal]),
      ...(kind === 'duplicate conflicting' ? [terminal] : []),
      ...(kind.endsWith('conflicting')
        ? [
            {
              ...terminal,
              sequence_number: count + 1,
              response: {
                ...response,
                usage: { ...nativeUsage, output_tokens: 5, total_tokens: 21 },
              },
            },
          ]
        : []),
    ];
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            frames.map((frame) => 'data: ' + JSON.stringify(frame) + '\n\n').join(''),
          ),
        );
      },
      cancel,
    });
    const provider = adapter(() =>
      Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } })),
    );
    const records: AttemptRecord[] = [];
    const retained: Promise<unknown>[] = [];
    const chain = new FallbackChain([{ provider, model, maxAttempts: 2 }], {
      keyFor: () => '',
      sleep: () => Promise.resolve(),
      retainWork: (factory) => {
        const promise = factory();
        retained.push(promise);
        return promise;
      },
      onAttempt: (record) => records.push(record),
    });
    for await (const chunk of chain.stream(request)) {
      expect(chunk).toEqual({ type: 'text_delta', text: delta });
      break;
    }
    await Promise.allSettled(retained);
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
    expect(records).toHaveLength(1);
    expect(records[0]?.usage).toMatchObject(
      kind === 'delivered' || kind === 'failed'
        ? { kind: 'complete', usage: { outputTokens: 4 } }
        : kind.endsWith('conflicting')
          ? { kind: 'partial', reason: 'contradictory_fields' }
          : { kind: 'missing' },
    );
  },
);

it.each([true, false])(
  'retains terminal usage delivered with abort (combined=%s) without yielding content',
  async (combined) => {
    const caller = new AbortController();
    const frame = {
      type: 'response.completed',
      sequence_number: combined ? 1 : 0,
      response: {
        ...completed,
        usage: { ...nativeUsage, input_tokens_details: { cached_tokens: 0 } },
      },
    };
    const prefix = combined
      ? 'data: ' +
        JSON.stringify({ type: 'response.output_text.delta', delta: 'pong', sequence_number: 0 }) +
        '\n\n'
      : '';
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

describe('Responses interaction layout', () => {
  const thought = { type: 'reasoning' as const, text: 'summary' };
  const call = {
    type: 'tool_call' as const,
    name: tool.name,
    id: tool.call_id,
    args: { word: 'çiçek' },
  };
  it('reassembles grouped stream chunks in the order of assistant items, once', async () => {
    const response = {
      ...completed,
      output: [
        { type: 'message', content: [{ type: 'output_text', text: '🍎' }] },
        tool,
        {
          type: 'reasoning',
          id: 'reason_1',
          summary: [{ type: 'summary_text', text: thought.text }],
        },
        { type: 'message', content: [{ type: 'output_text', text: 'bitir' }] },
      ],
    };
    const provider = adapter(() =>
      Promise.resolve(
        wireEvents([
          responseStart,
          toolStart,
          {
            type: 'response.function_call_arguments.done',
            output_index: 1,
            item_id: tool.id,
            arguments: tool.arguments,
          },
          { type: 'response.output_item.done', output_index: 1, item: tool },
          { type: 'response.completed', response },
        ]),
      ),
    );
    const interaction = new ModelInteraction();
    const chain = new FallbackChain([{ provider, model, maxAttempts: 1 }], {
      keyFor: () => '',
      sleep: () => Promise.resolve(),
      interaction,
    });
    try {
      const chunks = await collect(chain.stream({ ...request, tools: definitions }));
      expect(chunks.at(-1)).toMatchObject({ type: 'stop', stopReason: 'tool_use' });
      const text = chunks
        .flatMap((chunk) => (chunk.type === 'text_delta' ? chunk.text : []))
        .join('');
      const parts = [{ type: 'text' as const, text }, thought, call];
      expect(chain.orderedAssistantParts(parts)).toEqual([
        { type: 'text', text: '🍎' },
        call,
        thought,
        { type: 'text', text: 'bitir' },
      ]);
      expect(chain.orderedAssistantParts(parts)).toBe(parts);
    } finally {
      interaction.close();
    }
  });
  it('rejects an unexpected role, a missing slot or a changed stream length', () => {
    const epoch = new InteractionEpoch();
    expect(() =>
      epoch.recordLayout([{ type: 'tool_result', toolCallId: '1', result: 'ignored' }]),
    ).toThrow('Unexpected assistant');
    epoch.recordLayout([call, thought]);
    expect(() => epoch.consumeLayout([call])).toThrow('incomplete');
    epoch.recordLayout([{ type: 'text', text: 'short' }]);
    expect(() => epoch.consumeLayout([{ type: 'text', text: 'longer' }])).toThrow('disagrees');
    epoch.recordLayout([thought]);
    expect(() => epoch.consumeLayout([thought, call])).toThrow('disagrees');
  });
});

it('does not expose a reflected credential split between response deltas', async () => {
  const planted = 'synthetic-credential-canary';
  const provider = adapter((_url, _init, work) => {
    work?.protectResponseCredential?.(planted);
    return Promise.resolve(
      wireEvents([
        responseStart,
        { type: 'response.output_text.delta', delta: planted.slice(0, 10) },
        { type: 'response.output_text.delta', delta: planted.slice(10) },
        {
          type: 'response.completed',
          response: {
            ...completed,
            output: [{ type: 'message', content: [{ type: 'output_text', text: planted }] }],
          },
        },
      ]),
    );
  });
  const chunks = await collect(provider.stream(request, ''));
  expect(chunks.at(-1)).toMatchObject({ type: 'error', error: { retryable: false } });
  expect(JSON.stringify(chunks)).not.toContain(planted);
  expect(chunks.filter((chunk) => chunk.type === 'text_delta')).toEqual([]);
});

it.each([false, true])(
  'preserves a classified response despite a throwing signal detach (refused=%s)',
  async (refused) => {
    const signal = {
      aborted: false,
      addEventListener: () => {},
      removeEventListener: () => {
        throw new Error('host fault');
      },
    };
    const provider = adapter(() => Promise.resolve(Response.json(refused ? {} : completed)));
    const operation = provider.generate({ ...request, signal }, '');
    if (refused)
      await expect(operation).rejects.toMatchObject({ llmError: { code: 'protocol_invalid' } });
    else
      await expect(operation).rejects.toMatchObject({
        llmError: {
          kind: 'unknown',
          retryable: false,
          message: 'The provider attempt cleanup could not be completed.',
          usage: { kind: 'complete', usage: { outputTokens: 4 } },
        },
      });
  },
);
