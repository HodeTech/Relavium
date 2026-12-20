import type { EgressDeps } from '@relavium/db';
import { FallbackChain, type AttemptRecord } from '@relavium/llm';
import { protectScopedProvider, type ScopedSpendReceipt } from '@relavium/llm/scoped-spending';
import {
  ProviderDefinitionV1Schema,
  providerRouteCoordinates,
} from '@relavium/shared/provider-definition';
import { expect, it, vi } from 'vitest';
import type { AdmittedProviderRoute } from './approved-route.js';
import { buildProviderRouteAdapter } from './route-adapter.js';
import { prepareProviderRouteReview } from './route-preview.js';
import { hasRouteCapacity } from './route-transport.js';

const model = 'local-chat';
const request = {
  model,
  system: 'Name the topic.',
  messages: [
    { role: 'user' as const, content: [{ type: 'text' as const, text: 'An offline fixture.' }] },
  ],
  maxTokens: 28,
  temperature: 0,
  exactOneShot: true as const,
};
const response = {
  id: 'controlled-reply',
  model,
  choices: [
    { index: 0, message: { role: 'assistant', content: 'Late title' }, finish_reason: 'stop' },
  ],
  usage: {
    prompt_tokens: 16,
    prompt_tokens_details: { cached_tokens: 0 },
    completion_tokens: 4,
    total_tokens: 20,
  },
};
const reply = JSON.stringify(response);
async function* unusedBody() {
  yield await Promise.resolve(new Uint8Array());
}

function fixture(body: AsyncIterable<Uint8Array> = unusedBody(), shared?: number | 'local') {
  const definition = ProviderDefinitionV1Schema.parse({
    schema_version: 1,
    id: 'offline-title',
    name: 'Test title route',
    protocol: 'openai-chat',
    base_url: 'http://127.0.0.1:11434/v1',
    auth: { mode: 'none' },
    models: [{ id: model, kind: 'chat', local_execution: true, capabilities: { streaming: true } }],
  });
  const route = providerRouteCoordinates(definition, 'default');
  const review = prepareProviderRouteReview(definition, 'default');
  if (!route || !review) throw new Error('Missing fixture route.');
  const current = vi.fn<(signal: AbortSignal) => void>();
  const connection = {
    operation: 'generate',
    definition,
    route,
    discovery: undefined,
    limits: undefined,
    providerUuid: 'fixture-owner',
    draftRevision: 1,
    definitionSha256: 'a'.repeat(64),
    routeKey: review.routeKey,
    approvalRevision: 1,
    keyBindingRevision: undefined,
    credentialSource: 'none',
    assertCurrent: current,
    assertSnapshot: vi.fn(),
    startConnection: (_signal, start) => start(),
  } satisfies AdmittedProviderRoute;
  const dispose = vi.fn();
  const openConnection = vi.fn<EgressDeps['openConnection']>(() =>
    Promise.resolve({
      status: 200,
      location: undefined,
      headers: { 'content-type': 'application/json' },
      body,
      dispose,
    }),
  );
  const provider = buildProviderRouteAdapter(
    connection,
    model,
    { resolveHost: vi.fn(), openConnection },
    4096,
    undefined,
    undefined,
    undefined,
    undefined,
    typeof shared === 'number' ? { context: shared } : undefined,
    shared === 'local' ? { defaultOutput: 28 } : undefined,
  );
  if (!provider) throw new Error('Missing fixture adapter.');
  return {
    provider,
    current,
    dispose,
    openConnection,
    available: () => hasRouteCapacity(route.provider, route.route, 1),
  };
}

function protectedFixture(route: ReturnType<typeof fixture>, settle: () => ScopedSpendReceipt) {
  return protectScopedProvider(
    route.provider,
    () => ({
      estimate: {
        unit: 'USD',
        scale: 8,
        reserved: 0,
        routeKey: 'local',
        priceSha256: 'zero',
        inputLimit: 4096,
        outputLimit: 28,
      },
      open: () => ({ beforeDispatch: () => {}, finish: settle }),
    }),
    () => {},
  );
}

it.each(['headers', 'body'] as const)(
  'settles a late title receipt once after cancellation at %s',
  async (stage) => {
    const controller = new AbortController();
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const route = fixture({
      async *[Symbol.asyncIterator]() {
        const bytes = new TextEncoder().encode(reply);
        if (stage === 'body') yield bytes.subarray(0, 20);
        controller.abort();
        await gate;
        yield stage === 'body' ? bytes.subarray(20) : bytes;
      },
    });
    const records: AttemptRecord[] = [];
    const retained: Promise<unknown>[] = [];
    const settle = vi.fn(() => ({ kind: 'settled' as const, amount: 0 }));
    const provider = protectedFixture(route, settle);
    const chain = new FallbackChain([{ provider, model, maxAttempts: 1 }], {
      scopedSpendOwner: {
        kind: 'session',
        id: 'local-chat',
        chatTitle: { attemptId: 'title', purpose: 'automatic' },
      },
      keyFor: () => '',
      sleep: () => Promise.resolve(),
      beginUsageInvocation: () =>
        Promise.resolve({
          producerId: 'receipt',
          ordinal: 1,
          dispatchId: 'title',
          round: 1,
          chainAttempt: 1,
        }),
      newAbortController: () => new AbortController(),
      setTimer: () => () => undefined,
      retainWork(factory) {
        const pending = factory();
        retained.push(pending);
        void pending.catch(() => undefined);
        return pending;
      },
      onAttempt: (record) => records.push(record),
    });
    try {
      await expect(chain.generate({ ...request, signal: controller.signal })).rejects.toBeDefined();
      expect(controller.signal.aborted).toBe(true);
      expect(records[0]?.receiptPending).toBe(true);
      expect(route.available()).toBe(false);
    } finally {
      finish();
      await Promise.allSettled(retained);
    }
    const usage = {
      kind: 'complete',
      usage: { inputTokens: 16, outputTokens: 4, cacheReadTokens: 0 },
    };
    expect(settle).toHaveBeenCalledOnce();
    expect(settle).toHaveBeenCalledWith({ kind: 'measured', usage });
    expect(records).toHaveLength(2);
    expect(records[1]).toMatchObject({ receiptFinal: true, coverageOnly: true, usage });
    expect(route.openConnection).toHaveBeenCalledOnce();
    expect(route.dispose).toHaveBeenCalledOnce();
    expect(route.available()).toBe(true);
  },
);

it('stops a keyless one-shot before native dispatch when cancellation arrives during admission', async () => {
  const controller = new AbortController();
  const route = fixture();
  route.current.mockImplementationOnce(() => controller.abort());
  await expect(
    route.provider.generate({ ...request, signal: controller.signal }, ''),
  ).rejects.toBeDefined();
  expect(route.openConnection).not.toHaveBeenCalled();
});

it.each([4092, 4093])(
  'checks the combined local window for a one-shot reply with %i input tokens',
  async (input) => {
    const usage = { ...response.usage, prompt_tokens: input, total_tokens: input + 4 };
    const route = fixture(
      {
        async *[Symbol.asyncIterator]() {
          yield await Promise.resolve(
            new TextEncoder().encode(JSON.stringify({ ...response, usage })),
          );
        },
      },
      'local',
    );
    const call = route.provider.generate(request, '');
    if (input === 4092) await expect(call).resolves.toBeDefined();
    else await expect(call).rejects.toMatchObject({ llmError: { code: 'route_usage_limit' } });
    expect(route.openConnection).toHaveBeenCalledOnce();
  },
);

it('explains a refusal of a shared prompt and completion window before dispatch', async () => {
  const route = fixture(undefined, 64);
  await expect(route.provider.generate(request, '')).rejects.toMatchObject({
    llmError: {
      code: 'route_request_limit',
      message:
        'The prompt and output allowance share one context window. Shorten the prompt or lower max_tokens.',
    },
  });
  expect(route.openConnection).not.toHaveBeenCalled();
});

it('aborts a stalled receipt at the drain limit and never treats cancellation as EOF', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const controller = new AbortController();
    let stalled!: () => void;
    const stuck = new Promise<void>((resolve) => {
      stalled = resolve;
    });
    let release!: () => void;
    const closed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const route = fixture({
      async *[Symbol.asyncIterator]() {
        yield new TextEncoder().encode(reply);
        controller.abort();
        stalled();
        await closed;
      },
    });
    route.dispose.mockImplementation(release);
    const call = route.provider.generate({ ...request, signal: controller.signal }, '');
    const failure = expect(call).rejects.toMatchObject({ llmError: { code: 'outcome_unknown' } });
    await stuck;
    await vi.advanceTimersByTimeAsync(49);
    expect(route.dispose).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await failure;
    expect(route.dispose).toHaveBeenCalledOnce();
    expect(route.available()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('aborts the native connection immediately until response headers arrive', async () => {
  const controller = new AbortController();
  const route = fixture();
  let cancelled = false;
  route.openConnection.mockImplementationOnce((_request, signal) => {
    controller.abort();
    cancelled = signal.aborted;
    return Promise.reject(new Error('no headers'));
  });
  await expect(
    route.provider.generate({ ...request, signal: controller.signal }, ''),
  ).rejects.toBeDefined();
  expect(cancelled).toBe(true);
});

it.each(['generate', 'stream'] as const)(
  'binds an unsent serialized limit to this chat only (%s)',
  async (kind) => {
    const route = fixture();
    const owner = { kind: 'session', id: 'local-chat', chatTurn: true } as const;
    const finish = vi.fn(() => ({ kind: 'unsent' as const }));
    const provider = protectedFixture(route, finish);
    const chain = new FallbackChain([{ provider, model, maxAttempts: 1 }], {
      scopedSpendOwner: owner,
      keyFor: () => '',
      sleep: () => Promise.resolve(),
      beginUsageInvocation: () =>
        Promise.resolve({
          producerId: 'chat',
          ordinal: 1,
          dispatchId: 'chat',
          round: 1,
          chainAttempt: 1,
        }),
      newAbortController: () => new AbortController(),
      setTimer: () => () => undefined,
    });
    const input = { model, messages: request.messages, maxTokens: 28, system: 'x'.repeat(4096) };
    if (kind === 'generate') {
      await expect(chain.generate(input)).rejects.toMatchObject({
        llmError: { code: 'route_request_limit', cause: owner },
      });
    } else {
      const chunks = [];
      for await (const chunk of chain.stream(input)) chunks.push(chunk);
      expect(chunks.at(-1)).toMatchObject({
        type: 'error',
        error: { code: 'route_request_limit', cause: owner },
      });
    }
    expect(finish).toHaveBeenCalledWith({ kind: 'unsent' });
    expect(route.openConnection).not.toHaveBeenCalled();
  },
);
