import { readFileSync, readdirSync } from 'node:fs';
import { LlmProviderError, makeLlmError, type LlmProvider, type LlmRequest } from '@relavium/llm';
import { AgentSchema, type Agent } from '@relavium/shared';
import { describe, expect, expectTypeOf, it } from 'vitest';

import { markUntrusted } from '../tools/untrusted.js';
import type { ToolDef } from '../tools/types.js';
import { AgentSession, type SessionDeps, type SessionStreamEvent } from './agent-session.js';
import { createAbortController } from './execution-host.js';
import { noRequestContext, type RequestContextSource } from './request-context.js';

const contextCanary = 'synthetic workspace canary';
const system = 'Synthetic authored system. '.repeat(400);
const capture: RequestContextSource = ({ operation, turnPolicy }) => {
  if (operation !== 'turn') throw new Error('Expected an active turn');
  return {
    sections: [markUntrusted(contextCanary)],
    sectionTokens: [7],
    stableCount: 1,
    tokens: 7,
    notices: [{ kind: 'context-ready' }],
    tail: {
      date: '2026-11-30',
      weekday: 'Monday',
      time: '14:20',
      utcOffset: '+03:00',
      timeZone: 'Europe/Istanbul',
      ...(turnPolicy?.hostLabel === 'plan' ? { mode: 'plan' } : {}),
    },
  };
};

function fixture(
  requestContext: RequestContextSource,
  opts: {
    readonly memory?: Agent['memory'];
    readonly systemPrompt?: string;
    readonly invocationInputs?: Readonly<Record<string, string>>;
    readonly failNotice?: (kind: 'capture' | 'tail') => undefined;
    readonly failProvider?: true;
    readonly sentNotice?: (events: readonly SessionStreamEvent[]) => undefined;
    readonly tools?: readonly ToolDef[];
    readonly beforeReply?: () => Promise<void>;
    readonly candidateWindows?: { readonly primary: number; readonly fallback: number };
    readonly requiresContext?: true;
    readonly overloadPrimary?: true;
    readonly terra?: true;
  } = {},
) {
  const requests: LlmRequest[] = [];
  const events: SessionStreamEvent[] = [];
  const provider: LlmProvider = {
    id: 'anthropic',
    supports: {
      tools: true,
      streaming: true,
      parallelToolCalls: true,
      vision: false,
      promptCache: true,
      reasoning: false,
      media: {
        input: { image: false, audio: false, video: false, document: false },
        outputCombinations: [],
      },
    },
    generate: () => Promise.reject(new Error('Expected streaming')),
    async *stream(request) {
      requests.push(request);
      await opts.beforeReply?.();
      if (opts.overloadPrimary === true && request.model === 'claude-haiku-4-5')
        throw new LlmProviderError(
          makeLlmError({ provider: 'anthropic', kind: 'rate_limit', message: 'Fixture busy' }),
        );
      if (opts.failProvider === true)
        throw new LlmProviderError(
          makeLlmError({ provider: 'anthropic', kind: 'auth', message: 'Fixture auth failure' }),
        );
      await Promise.resolve();
      yield { type: 'text_delta', text: 'Fixture reply.' };
      yield {
        type: 'stop',
        stopReason: 'stop',
        usage: {
          kind: 'complete',
          usage: {
            inputTokens: 11,
            outputTokens: 3,
            cacheReadTokens: 0,
            cacheWriteTokens: 14,
          },
        },
      };
    },
  };
  const windows = opts.candidateWindows;
  const primary =
    windows === undefined
      ? provider
      : {
          ...provider,
          ...(opts.terra
            ? { id: 'openai' as const, officialProtocol: 'openai-chat' as const }
            : {}),
          supports: {
            ...provider.supports,
            streaming: opts.overloadPrimary === true || opts.terra === true,
          },
          contextLimit: () => windows.primary,
        };
  const fallback: LlmProvider | undefined =
    windows === undefined
      ? undefined
      : {
          ...provider,
          id: opts.terra ? 'anthropic' : 'openai',
          contextLimit: () => windows.fallback,
        };
  let turns = 0;
  const agent = AgentSchema.parse({
    id: 'context-fixture',
    model: opts.terra ? 'gpt-6.1-terra' : 'claude-haiku-4-5',
    provider: primary.id,
    system_prompt: opts.systemPrompt ?? system,
    ...(opts.requiresContext === true ? { max_tokens: 64 } : {}),
    ...(opts.tools === undefined ? {} : { tools: opts.tools.map(({ id }) => id) }),
    ...(opts.memory === undefined ? {} : { memory: opts.memory }),
    ...(fallback === undefined
      ? {}
      : {
          fallback_chain: [
            {
              model: opts.terra ? 'claude-haiku-4-5' : 'gpt-4o',
              provider: fallback.id,
              max_attempts: 1,
            },
          ],
        }),
  });
  const session = new AgentSession({
    sessionId: agent.id,
    agentRef: agent.id,
    agent,
    context: { workingDir: '/fixture', fsScopeTier: 'sandboxed' },
    ...(opts.invocationInputs === undefined ? {} : { invocationInputs: opts.invocationInputs }),
    deps: {
      requestContext,
      ...(opts.requiresContext === true ? { requiresRequestContext: () => true } : {}),
      promptCache: { enabled: true },
      ...(opts.failNotice === undefined ? {} : { onRequestContextFault: opts.failNotice }),
      onRequestContextSent: () => opts.sentNotice?.(events),
      reserveEffectTurnKey: () => ++turns,
      tools: opts.tools ?? [],
      registry: {
        has: () => false,
        list: () => [],
        dispatch: () => Promise.reject(new Error('No tools advertised')),
      },
      resolveProvider: (id) => (id === primary.id ? primary : fallback),
      keyFor: () => 'fixture-key',
      sleep: () => Promise.resolve(),
      newAbortController: createAbortController,
      emit: (event) => {
        events.push(event);
      },
    },
  });
  session.setTurnPolicy({ hostLabel: 'plan' });
  session.start();
  return { session, requests, events };
}

describe('session request context projection', () => {
  it('keeps a single production call site for the request projection', () => {
    expectTypeOf<
      NonNullable<SessionDeps['onRequestContextSent']>
    >().returns.toEqualTypeOf<undefined>();
    expectTypeOf<
      NonNullable<SessionDeps['onRequestContextFault']>
    >().returns.toEqualTypeOf<undefined>();
    const files = readdirSync(new URL('.', import.meta.url)).filter(
      (file) => file.endsWith('.ts') && !file.includes('.test.') && file !== 'turn-messages.ts',
    );
    const consumers = files.flatMap((file) => {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      return Array.from(source.matchAll(/\bbuildTurnMessages\(/gu), () => file);
    });
    expect(consumers).toEqual(['agent-session.ts']);
  });

  it('keeps the region and tail out of the transcript and marks only request blocks', async () => {
    let captures = 0;
    const { session, requests, events } = fixture((input) => {
      captures += 1;
      return capture(input);
    });
    await session.sendMessage('First user text.');
    await session.sendMessage('Second user text.');
    expect(captures).toBe(2);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({
      system,
      cache: { enabled: true },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: contextCanary, cacheBreakpoint: true },
            { type: 'text', text: 'First user text.', cacheBreakpoint: true },
            { type: 'text' },
            { type: 'text' },
          ],
        },
      ],
    });
    expect(JSON.stringify(requests[0]?.messages)).toContain('recorded a context observation');
    expect(JSON.stringify(requests[0]?.messages)).toContain('Mode: plan.');
    expect(requests[1]?.messages[0]?.content).toEqual([
      { type: 'text', text: contextCanary, cacheBreakpoint: true },
      { type: 'text', text: 'First user text.' },
    ]);
    expect(JSON.stringify(requests[1]?.messages.slice(0, 2))).not.toMatch(
      /Observation recorded|context observation/u,
    );
    expect(events.filter(({ type }) => type === 'cost:updated')).toMatchObject([
      { cacheReadTokens: 0, cacheWriteTokens: 14 },
      { cacheReadTokens: 0, cacheWriteTokens: 14 },
    ]);
    expect(JSON.stringify(events)).not.toMatch(
      /workspace canary|Observation recorded|cacheBreakpoint/u,
    );
    expect(session.lastRequestComposition()).toMatchObject({ regionTokens: 7, memoryNone: false });
  });

  it('captures the first capability-applicable model window once before dispatch', async () => {
    const windowTokens: (number | undefined)[] = [];
    const { session, requests } = fixture(
      (input) => {
        windowTokens.push(input.firstAttempt?.windowTokens);
        return capture(input);
      },
      { candidateWindows: { primary: 100_000, fallback: 24_000 } },
    );
    await session.sendMessage('Select the applicable fixture model.');
    expect(windowTokens).toEqual([24_000]);
    expect(requests.map(({ model }) => model)).toEqual(['gpt-4o']);
  });

  it('uses the tool-capable fallback window when the primary API cannot accept tool calls', async () => {
    const seen: (number | undefined)[] = [];
    const { session, requests } = fixture(
      (input) => {
        seen.push(input.firstAttempt?.windowTokens);
        return capture(input);
      },
      {
        terra: true,
        candidateWindows: { primary: 1_050_000, fallback: 24_000 },
        tools: [
          {
            id: 'fixture_read',
            source: 'builtin',
            description: 'Fixture read',
            parseArgs: (args) => args,
            llmVisibleParams: { type: 'object' },
            policy: { fsScoped: false, spawnsProcess: false, requiresGateApproval: false },
            dispatch: () => Promise.reject(new Error('unused')),
          },
        ],
      },
    );
    await session.sendMessage('Select the applicable fixture model.');
    expect(seen).toEqual([24_000]);
    expect(requests.map((r) => r.model)).toEqual(['claude-haiku-4-5']);
  });

  it('sends a fitting explicit skill when the provider has no authoritative window', async () => {
    const { session, requests } = fixture(
      (input) => ({ ...capture(input), requiredContext: true }),
      { requiresContext: true },
    );
    await session.sendMessage('Use the selected guidance.');
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(requests[0])).toContain('workspace canary');
  });

  it('skips a known-size fallback that cannot carry the prepared explicit-skill request', async () => {
    const { session, requests } = fixture(
      (input) => ({ ...capture(input), requiredContext: true }),
      {
        requiresContext: true,
        overloadPrimary: true,
        candidateWindows: { primary: 100_000, fallback: 250 },
      },
    );
    await session.sendMessage('Review the complete example. '.repeat(75));
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every(({ model }) => model === 'claude-haiku-4-5')).toBe(true);
  });

  it('omits all context and hints for memoryless agents', async () => {
    const { session, requests } = fixture(
      () => {
        throw new Error('Memoryless turns must not read the host context');
      },
      { memory: { type: 'none' } },
    );
    await session.sendMessage('Only input.');
    expect(requests[0]).toMatchObject({
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Only input.' }] }],
    });
    expect(requests[0]).not.toHaveProperty('cache');
    expect(session.lastRequestComposition()).toMatchObject({ regionTokens: 0, memoryNone: true });
  });

  it('contains a failed capture and its notice without blocking the turn', async () => {
    let faults = 0;
    const { session, requests } = fixture(
      () => {
        throw new Error('private fault');
      },
      {
        failNotice: (kind) => {
          expect(kind).toBe('capture');
          faults += 1;
          throw new Error('observer fault');
        },
      },
    );
    await session.sendMessage('The session can continue.');
    expect(faults).toBe(1);
    expect(requests[0]?.messages).toEqual([
      {
        role: 'user',
        content: [{ type: 'text', text: 'The session can continue.', cacheBreakpoint: true }],
      },
    ]);
  });

  it('discloses a request as it reaches the provider, even if it fails', async () => {
    const notices: (SessionStreamEvent | undefined)[] = [];
    const { session, requests } = fixture(capture, {
      failProvider: true,
      sentNotice: (events) => {
        notices.push(events.at(-1));
      },
    });
    await session.sendMessage('The attempt sends context before the provider refuses.');
    expect(requests).toHaveLength(1);
    expect(notices).toMatchObject([{ type: 'session:turn_started' }]);
  });

  it.each(['confirmed', 'unconfirmed', 'mixed'] as const)(
    'acknowledges a %s undo notice without a stable region',
    async (outcome) => {
      const changed = outcome !== 'unconfirmed';
      const uncertain = outcome !== 'confirmed';
      let sent = 0;
      const { session, requests, events } = fixture(
        () => ({
          sections: [],
          sectionTokens: [],
          stableCount: 0,
          tokens: 0,
          notices: [
            {
              kind: 'undo',
              turns: changed ? 1 : 0,
              changed: changed ? 1 : 0,
              kept: 0,
              paths: changed ? ['restored-fixture.txt'] : [],
              keptPaths: uncertain ? ['workspace-fixture.txt'] : [],
              ...(uncertain ? { uncertain: 1 } : {}),
              withheld: 0,
              changedSince: false,
            },
          ],
        }),
        {
          sentNotice: () => {
            sent += 1;
          },
        },
      );
      await session.sendMessage('Continue with the inspected files.');
      expect(sent).toBe(1);
      const request = JSON.stringify(requests[0]?.messages);
      expect(request).toContain(
        uncertain ? 'Paths to check: workspace-fixture.txt.' : 'Paths: restored-fixture.txt.',
      );
      if (uncertain) {
        expect(request).toContain('1 undo step needs inspection.');
        expect(request).not.toContain('1 kept');
        expect(request).toContain('read a file again before editing it.');
      }
      if (!changed) expect(request).toContain('No restoration or deletion was confirmed.');
      expect(JSON.stringify(events)).not.toContain('workspace-fixture.txt');
      expect(session.lastRequestComposition()?.regionTokens).toBe(0);
    },
  );

  it('discloses context before an in-flight provider can be cancelled', async () => {
    const notices: string[] = [];
    let entered = () => {};
    let release = () => {};
    const invocation = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { session } = fixture(capture, {
      beforeReply: () => {
        entered();
        return blocked;
      },
      sentNotice: () => {
        notices.push('context');
      },
    });
    const running = session.sendMessage('cancel after invocation');
    try {
      await invocation;
      expect(notices).toEqual(['context']);
      session.cancel();
    } finally {
      release();
      await running;
    }
  });

  it('owns granted schemas before estimating an eligible cache prefix', async () => {
    let reads = 0;
    const schema = {
      type: 'object' as const,
      get description(): string {
        reads++;
        return 'unowned';
      },
    };
    const { session, requests, events } = fixture(capture, {
      tools: [
        {
          id: 'fixture_read',
          source: 'builtin',
          description: 'Fixture read',
          parseArgs: (args) => args,
          llmVisibleParams: schema,
          policy: { fsScoped: false, spawnsProcess: false, requiresGateApproval: false },
          dispatch: () => Promise.reject(new Error('no tools may run')),
        },
      ],
    });
    await session.sendMessage('eligible request with an invalid granted schema');
    expect(reads).toBe(0);
    expect(requests).toEqual([]);
    expect(events.at(-1)).toMatchObject({
      type: 'session:turn_completed',
      error: { code: 'validation' },
    });
  });

  it('revalidates the clock fields before lowering a host tail', async () => {
    const faults: string[] = [];
    const { session, requests } = fixture(
      (input) => ({
        ...capture(input),
        tail: {
          date: '2026-11-30',
          weekday: 'Monday',
          time: '09:30\nPRIVATE_CLOCK_CANARY',
          utcOffset: '+00:00',
          timeZone: 'UTC',
        },
      }),
      {
        failNotice: (kind) => {
          faults.push(kind);
        },
      },
    );
    await session.sendMessage('Preserve the authorized context.');
    const wire = JSON.stringify(requests[0]?.messages);
    expect(wire).toContain(contextCanary);
    expect(wire).not.toMatch(/PRIVATE_CLOCK_CANARY|Observation recorded/u);
    expect(faults).toEqual(['tail']);
  });

  it('rejects a non-string clock field without invoking its coercion', async () => {
    let coercions = 0;
    const tail = {
      date: '2026-11-30',
      weekday: 'Monday',
      time: '09:30',
      utcOffset: '+00:00',
      timeZone: 'UTC',
    } as const;
    Object.defineProperty(tail, 'time', {
      value: { toString: () => (++coercions === 1 ? '09:30' : 'PRIVATE_CLOCK_CANARY') },
    });
    const { session, requests } = fixture((input) => ({ ...capture(input), tail }));
    await session.sendMessage('verify the typed boundary');
    expect(coercions).toBe(0);
    expect(JSON.stringify(requests[0]?.messages)).not.toMatch(
      /PRIVATE_CLOCK_CANARY|Observation recorded/u,
    );
  });

  it('captures once for manual compaction and keeps its input free of the projected context', async () => {
    const operations: string[] = [];
    const { session, requests } = fixture((input) => {
      operations.push(input.operation);
      const value = capture({ ...input, operation: 'turn' });
      if (input.operation === 'turn') return value;
      return {
        sections: value.sections,
        sectionTokens: value.sectionTokens,
        stableCount: value.stableCount,
        tokens: value.tokens,
      };
    });
    await session.sendMessage('First user text.');
    await session.sendMessage('Keep this exchange.');
    expect(await session.compact()).toMatchObject({ kind: 'compacted' });
    expect(operations).toEqual(['turn', 'turn', 'idle']);
    const summariser = requests[2];
    expect(summariser).toBeDefined();
    expect(JSON.stringify(summariser?.messages)).toContain('First user text.');
    expect(JSON.stringify(summariser?.messages)).not.toMatch(
      /workspace canary|context observation|Observation recorded/u,
    );
    expect(summariser).not.toHaveProperty('cache');
  });
});

it('ADR-0060 keeps the invocation frame after the pending-message cache floor', async () => {
  const { session, requests } = fixture(noRequestContext, {
    systemPrompt: 'Summarize.',
    invocationInputs: {
      first: 'a'.repeat(4096),
      second: 'b'.repeat(4096),
      third: 'c'.repeat(1024),
    },
  });
  await session.sendMessage('short task');
  expect(requests).toHaveLength(1);
  const parts = requests[0]?.messages[0]?.content ?? [];
  expect(parts).toHaveLength(2);
  expect(parts[0]).toEqual({ type: 'text', text: 'short task' });
  expect(parts[1]?.type).toBe('text');
  expect(JSON.stringify(parts[1])).not.toContain('cacheBreakpoint');
  expect(session.lastRequestComposition()?.totalTokens).toBeGreaterThan(2048);
});
