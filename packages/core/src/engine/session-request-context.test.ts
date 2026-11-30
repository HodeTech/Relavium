import { readFileSync, readdirSync } from 'node:fs';
import { LlmProviderError, makeLlmError, type LlmProvider, type LlmRequest } from '@relavium/llm';
import { AgentSchema, type Agent } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { markUntrusted } from '../tools/untrusted.js';
import { AgentSession, type SessionStreamEvent } from './agent-session.js';
import { createAbortController } from './execution-host.js';
import type { RequestContextSource } from './request-context.js';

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
    readonly failNotice?: () => void;
    readonly failProvider?: true;
    readonly sentNotice?: (events: readonly SessionStreamEvent[]) => void;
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
  let turns = 0;
  const agent = AgentSchema.parse({
    id: 'context-fixture',
    model: 'claude-haiku-4-5',
    provider: 'anthropic',
    system_prompt: system,
    ...(opts.memory === undefined ? {} : { memory: opts.memory }),
  });
  const session = new AgentSession({
    sessionId: agent.id,
    agentRef: agent.id,
    agent,
    context: { workingDir: '/fixture', fsScopeTier: 'sandboxed' },
    deps: {
      requestContext,
      promptCache: { enabled: true },
      ...(opts.failNotice === undefined ? {} : { onRequestContextFault: opts.failNotice }),
      onRequestContextSent: () => opts.sentNotice?.(events),
      reserveEffectTurnKey: () => ++turns,
      tools: [],
      registry: {
        has: () => false,
        list: () => [],
        dispatch: () => Promise.reject(new Error('No tools advertised')),
      },
      resolveProvider: () => provider,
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
        failNotice: () => {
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

  it('discloses a request that reached the provider when the turn ends in an error', async () => {
    const notices: (SessionStreamEvent | undefined)[] = [];
    const { session, requests } = fixture(capture, {
      failProvider: true,
      sentNotice: (events) => notices.push(events.at(-1)),
    });
    await session.sendMessage('The attempt sends context before the provider refuses.');
    expect(requests).toHaveLength(1);
    expect(notices).toMatchObject([{ type: 'session:turn_completed', stopReason: 'error' }]);
  });

  it('revalidates the clock fields before lowering a host tail', async () => {
    let faults = 0;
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
      { failNotice: () => faults++ },
    );
    await session.sendMessage('Preserve the authorized context.');
    const wire = JSON.stringify(requests[0]?.messages);
    expect(wire).toContain(contextCanary);
    expect(wire).not.toMatch(/PRIVATE_CLOCK_CANARY|Observation recorded/u);
    expect(faults).toBe(1);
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
