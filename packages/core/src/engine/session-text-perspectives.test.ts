import { describe, expect, it, vi } from 'vitest';
import type { CapabilityFlags, LlmProvider, LlmRequest, StreamChunk } from '@relavium/llm';
import { AgentSchema, SessionContextSchema } from '@relavium/shared';
import { BUILTIN_TOOLS } from '../tools/builtins.js';
import { createToolRegistry } from '../tools/registry.js';
import { AgentSession, type SessionDeps, type SessionStreamEvent } from './agent-session.js';
import { createAbortController } from './execution-host.js';
import { noRequestContext } from './request-context.js';
import { DEFAULT_AGENT_TURN_LIMITS } from './agent-turn.js';

const CAPS: CapabilityFlags = {
  tools: true,
  streaming: true,
  parallelToolCalls: true,
  vision: false,
  promptCache: false,
  reasoning: false,
  media: {
    input: { image: false, audio: false, video: false, document: false },
    outputCombinations: [],
  },
};
const agent = AgentSchema.parse({
  id: 'text-review',
  model: 'claude-opus-4-8',
  provider: 'anthropic',
  system_prompt: 'Main planning assistant.',
  tools: ['text_perspectives'],
});
const TEXT = 'Help organize this neighborhood garden plan. Volunteers arrive on weekends.';
const usage = { kind: 'complete' as const, usage: { inputTokens: 5, outputTokens: 3 } };
const tool = (id = 'p'): StreamChunk[] => [
  { type: 'tool_call_start', id, name: 'text_perspectives' },
  {
    type: 'tool_call_delta',
    id,
    argsJsonDelta: JSON.stringify({ perspectives: ['summary', 'questions'] }),
  },
  { type: 'tool_call_end', id },
  { type: 'stop', stopReason: 'tool_use', usage },
];
const done = (): StreamChunk[] => [
  { type: 'text_delta', text: 'Report composed.' },
  { type: 'stop', stopReason: 'stop', usage },
];
async function* streamOf(chunks: readonly StreamChunk[]) {
  await Promise.resolve();
  for (const chunk of chunks) yield chunk;
}
function rig(
  scripts: readonly StreamChunk[][],
  customEndpoint = false,
  overrides: Partial<SessionDeps> = {},
) {
  const main: LlmRequest[] = [],
    workers: LlmRequest[] = [],
    events: SessionStreamEvent[] = [];
  const provider: LlmProvider = {
    id: 'anthropic',
    supports: CAPS,
    customEndpoint,
    generate: (request) => {
      workers.push(request);
      return Promise.resolve({
        content: [{ type: 'text', text: `Assessment ${workers.length}` }],
        stopReason: 'stop',
        usage,
      });
    },
    stream: (request) => {
      main.push(request);
      return streamOf(scripts[main.length - 1] ?? []);
    },
    contextLimit: () => 1_000_000,
    managesOwnContext: () => false,
    estimateTokens: () => 0,
  };
  let key = 0;
  const deps: SessionDeps = {
    resolveProvider: () => provider,
    registry: createToolRegistry({ tools: BUILTIN_TOOLS, host: {} }),
    tools: BUILTIN_TOOLS,
    requestContext: noRequestContext,
    reserveEffectTurnKey: () => ++key,
    keyFor: () => 'fixture',
    sleep: () => Promise.resolve(),
    newAbortController: createAbortController,
    emit: (e) => events.push(e),
    limits: { ...DEFAULT_AGENT_TURN_LIMITS, recoverToolFailures: true },
    ...overrides,
  };
  const session = new AgentSession({
    sessionId: 'session-perspectives',
    agentRef: agent.id,
    agent,
    context: SessionContextSchema.parse({ workingDir: '/workspace', fsScopeTier: 'sandboxed' }),
    deps,
  });
  session.start();
  return { session, main, workers, events };
}
const toolsOf = (request: LlmRequest | undefined) => (request?.tools ?? []).map(({ name }) => name);

describe('text perspectives in the real chat turn', () => {
  it('returns real independent tool-free results to the parent and consumes only one batch', async () => {
    const f = rig([tool(), tool('again'), done()]);
    f.session.setTurnPolicy({ hostLabel: 'auto', canAnswer: true });
    const progress = vi.fn();
    await f.session.sendMessage(TEXT, { onProgress: progress });
    expect(toolsOf(f.main[0])).toEqual(['text_perspectives']);
    expect(f.workers).toHaveLength(2);
    for (const [index, request] of f.workers.entries()) {
      expect(request.system).toContain('bounded independent evaluator');
      expect(request.system).not.toContain(agent.system_prompt);
      expect(request.tools ?? []).toEqual([]);
      expect(request.exactOneShot).toBe(true);
      expect(request.messages).toEqual([
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                perspective: index === 0 ? 'summary' : 'questions',
                text: TEXT,
              }),
            },
          ],
        },
      ]);
    }
    const result = JSON.stringify(f.main[1]?.messages);
    expect(result).toContain('Assessment 1');
    expect(result).toContain('Assessment 2');
    expect(JSON.stringify(f.main[2]?.messages)).toContain('already_used');
    expect(f.session.completedTurnCount).toBe(1);
    expect(progress).toHaveBeenCalledTimes(6);
    expect(JSON.stringify(progress.mock.calls)).not.toContain(TEXT);
  });
  it.each([
    { mode: 'auto', canAnswer: false },
    { mode: 'plan', canAnswer: true },
    { mode: 'ask', canAnswer: true },
  ])(
    'does not advertise outside admitted interactive Auto: $mode/$canAnswer',
    async ({ mode, canAnswer }) => {
      const f = rig([done()]);
      f.session.setTurnPolicy({ hostLabel: mode, canAnswer });
      await f.session.sendMessage(TEXT, { onProgress: vi.fn() });
      expect(toolsOf(f.main[0])).toEqual([]);
      expect(f.workers).toEqual([]);
    },
  );
  it('ends the owning turn on an accounting durability fault instead of correcting the tool', async () => {
    const flushBudgetCommitments = vi
      .fn()
      .mockRejectedValueOnce(new Error('fixture durability fault'))
      .mockResolvedValue(undefined);
    const f = rig([tool(), done()], false, { flushBudgetCommitments });
    f.session.setTurnPolicy({ hostLabel: 'auto', canAnswer: true });
    await f.session.sendMessage(TEXT, { onProgress: vi.fn() });
    expect(f.workers).toHaveLength(1);
    expect(f.main).toHaveLength(1);
    expect(f.events.findLast((event) => event.type === 'session:turn_completed')).toMatchObject({
      stopReason: 'error',
    });
  });

  it('does not continue after a captured synchronous accounting observer fault', async () => {
    let records = 0;
    const money = {
      record: () => {
        if (++records === 2) throw new Error('fixture accounting observer fault');
      },
      join: () => Promise.resolve(),
    };
    const f = rig([tool(), done()], false, { money });
    f.session.setTurnPolicy({ hostLabel: 'auto', canAnswer: true });
    await f.session.sendMessage(TEXT, { onProgress: vi.fn() });
    expect(f.workers).toHaveLength(1);
    expect(f.main).toHaveLength(1);
    expect(f.events.findLast((event) => event.type === 'session:turn_completed')).toMatchObject({
      stopReason: 'error',
    });
  });

  it('Escape stops the active batch before the next inference', async () => {
    const f = rig([tool(), done()]);
    f.session.setTurnPolicy({ hostLabel: 'auto', canAnswer: true });
    await f.session.sendMessage(TEXT, {
      onProgress: (event) => {
        if (event.kind === 'running' && event.index === 2) f.session.abort();
      },
    });
    expect(f.workers).toHaveLength(1);
    expect(f.main).toHaveLength(1);
    expect(f.events.findLast((event) => event.type === 'session:turn_completed')).toMatchObject({
      stopReason: 'aborted',
    });
  });
  it('does not issue an independent call on a custom endpoint even if the host supplies options', async () => {
    const f = rig([tool(), done()], true);
    f.session.setTurnPolicy({ hostLabel: 'auto', canAnswer: true });
    await f.session.sendMessage(TEXT, { onProgress: vi.fn() });
    expect(f.workers).toHaveLength(0);
  });

  it('requires a fresh host capture on every turn', async () => {
    const f = rig([done(), done()]);
    f.session.setTurnPolicy({ hostLabel: 'auto', canAnswer: true });
    await f.session.sendMessage(TEXT, { onProgress: vi.fn() });
    await f.session.sendMessage('Do not use prior text.');
    expect(toolsOf(f.main[0])).toEqual(['text_perspectives']);
    expect(toolsOf(f.main[1])).toEqual([]);
  });
});
