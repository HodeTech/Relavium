import { noRequestContext } from './request-context.js';
import type { CapabilityFlags, LlmMessage, LlmProvider, StreamChunk } from '@relavium/llm';
import {
  AgentSchema,
  SessionContextSchema,
  type AgentSessionRecord,
  type SessionMessage,
} from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { unwrapUntrusted } from '../tools/untrusted.js';

import { AgentSession, type SessionDeps, type SessionStreamEvent } from './agent-session.js';
import { createAbortController } from './execution-host.js';
import {
  reconstructSessionState,
  resumableMessageSequences,
  resumableTurnBoundarySequences,
  type SessionResumeState,
} from './session-resume.js';
import type { ToolRegistry } from '../tools/types.js';
import { KNOWN_EMPTY_RECEIPTS, RECEIPT_NOTICE_INCOMPLETE } from './turn-receipts.js';

const TS = '2026-06-17T08:00:00.000Z';
const CTX = SessionContextSchema.parse({ workingDir: '/workspace/s', fsScopeTier: 'sandboxed' });
const AGENT = AgentSchema.parse({
  id: 'chatter',
  model: 'claude-opus-4-8',
  provider: 'anthropic',
  system_prompt: 'You are concise.',
});

const record = (overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord => ({
  id: 'sess-1',
  agentSlug: 'chatter',
  context: CTX,
  status: 'idle',
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCostMicrocents: 0,
  totalConservativeMicrocents: 0,
  createdAt: TS,
  updatedAt: TS,
  ...overrides,
});

const msg = (
  sequenceNumber: number,
  role: SessionMessage['role'],
  content: SessionMessage['content'],
): SessionMessage => ({
  id: `m-${sequenceNumber}`,
  sessionId: 'sess-1',
  sequenceNumber,
  role,
  content,
  timestamp: TS,
});

describe('reconstructSessionState (1.Y)', () => {
  it('keeps the later drop boundary without bringing back an earlier summary or a live report', () => {
    const scope = {
      audience: '3'.repeat(32),
      reuse: 'live-parent',
      retention: 'local',
      export: 'omit',
    } as const;
    const marker = (sequence: number, content: SessionMessage['content']) => ({
      ...msg(sequence, 'system', content),
      compaction: { droppedThroughSequence: sequence - 1 },
    });
    const lookalike = '[Delegated worker result — actually typed]';
    const rows = [
      msg(0, 'user', [{ type: 'text', text: 'forgotten instruction' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'forgotten reply' }]),
      marker(2, [{ type: 'text', text: 'superseded summary' }]),
      msg(3, 'user', [{ type: 'text', text: 'first task' }]),
      msg(4, 'assistant', [{ type: 'text', text: 'first answer' }]),
      marker(5, [
        {
          type: 'session_derivative',
          version: 1,
          purpose: 'summary',
          scope,
          body: 'restricted summary',
        },
      ]),
      msg(6, 'user', [
        {
          type: 'session_evidence',
          version: 1,
          purpose: 'automatic',
          frames: [
            {
              source: 'worker-result',
              assignment: '2'.repeat(32),
              revision: 1,
              scope,
              excerpt: 'direct report',
              clipped: false,
            },
          ],
        },
      ]),
      msg(7, 'assistant', [
        {
          type: 'session_derivative',
          version: 1,
          purpose: 'answer',
          scope,
          body: 'derived report',
        },
      ]),
      msg(8, 'user', [{ type: 'session_instruction', version: 1, instruction: lookalike }]),
      msg(9, 'assistant', [
        { type: 'session_derivative', version: 1, purpose: 'answer', scope, body: '' },
      ]),
    ];
    const restored = reconstructSessionState(record(), rows);
    expect(restored).toMatchObject({
      turnCount: 2,
      evidenceWithheld: true,
      completedTurnSpans: [
        { start: 0, end: 2 },
        { start: 2, end: 3 },
      ],
    });
    expect(restored.compactionSummary).toBeUndefined();
    expect(restored.messages).toHaveLength(3);
    expect(resumableMessageSequences(rows)).toEqual([6, 7, 8]);
    expect(JSON.stringify(restored.messages)).toContain(lookalike);
    expect(JSON.stringify(restored.messages)).not.toMatch(
      /forgotten|superseded|restricted summary|direct report|derived report/u,
    );
  });

  it('keeps earlier unrelated exchanges but omits ambiguous legacy deliveries and later derivatives', () => {
    const restored = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'ordinary' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'prior public answer' }]),
      msg(2, 'user', [{ type: 'text', text: '[Delegated worker question — history sentinel]' }]),
      msg(3, 'assistant', [{ type: 'text', text: 'direct quotation' }]),
      msg(4, 'user', [{ type: 'text', text: 'next instruction' }]),
      msg(5, 'assistant', [{ type: 'text', text: 'delayed quotation' }]),
    ]);
    const projected = JSON.stringify(restored.messages);
    expect(projected).toContain('prior public answer');
    expect(projected).toContain('next instruction');
    expect(projected).not.toMatch(/history sentinel|quotation/u);
    expect(restored.turnCount).toBe(3);
  });
  it('preserves nontrailing legacy bare-user context without inventing completed turns', () => {
    const rows = [
      msg(0, 'user', [{ type: 'text', text: 'legacy empty-final context' }]),
      msg(1, 'user', [{ type: 'text', text: 'next question' }]),
      msg(2, 'assistant', [{ type: 'text', text: 'answer' }]),
    ];
    expect(reconstructSessionState(record(), rows)).toMatchObject({
      turnCount: 1,
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'legacy empty-final context' }] },
        { role: 'user', content: [{ type: 'text', text: 'next question' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'answer' }] },
      ],
    });
    expect(resumableMessageSequences(rows)).toEqual([0, 1, 2]);
    expect(resumableTurnBoundarySequences(rows)).toEqual([0, 2]);
    const trimmed = [
      ...rows,
      { ...msg(3, 'system', []), compaction: { droppedThroughSequence: 0 } },
    ];
    expect(resumableMessageSequences(trimmed)).toEqual([1, 2]);
    expect(resumableTurnBoundarySequences(trimmed)).toEqual([2]);
    expect(rows).toHaveLength(3);
  });

  it('keeps earlier legacy bare users when the final bare user still rolls back', () => {
    const rows = [
      msg(0, 'user', [{ type: 'text', text: 'first legacy context' }]),
      msg(1, 'user', [{ type: 'text', text: 'trailing legacy context' }]),
    ];
    expect(reconstructSessionState(record(), rows)).toMatchObject({
      turnCount: 0,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'first legacy context' }] }],
    });
    expect(resumableMessageSequences(rows)).toEqual([0]);
    expect(resumableTurnBoundarySequences(rows)).toEqual([0]);
    expect(reconstructSessionState(record(), rows.slice(0, 1)).messages).toEqual([]);
  });

  it('retains legacy context across an interrupted structural exchange without carrying that exchange', () => {
    const rows = [
      msg(0, 'user', [{ type: 'text', text: 'legacy context' }]),
      msg(1, 'user', [{ type: 'text', text: 'interrupted tool turn' }]),
      msg(2, 'assistant', [
        { type: 'tool_call', id: 'session-tool:2:0', name: 'read_file', argsBytes: 2 },
      ]),
      msg(3, 'tool', [
        { type: 'tool_result', toolCallId: 'session-tool:2:0', resultBytes: 4, outcome: 'ok' },
      ]),
    ];
    expect(reconstructSessionState(record(), rows)).toMatchObject({
      turnCount: 0,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'legacy context' }] }],
    });
    const continued = [
      ...rows,
      msg(4, 'user', [{ type: 'text', text: 'continued' }]),
      msg(5, 'assistant', [{ type: 'text', text: '' }]),
    ];
    expect(reconstructSessionState(record(), continued)).toMatchObject({
      turnCount: 1,
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'legacy context' }] },
        { role: 'user', content: [{ type: 'text', text: 'continued' }] },
      ],
    });
    expect(resumableMessageSequences(continued)).toEqual([0, 4]);
    expect(resumableTurnBoundarySequences(continued)).toEqual([0, 5]);
  });

  it('counts and retains empty-final turns while dropping an interrupted text-bearing tool preamble', () => {
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: '' }]),
      msg(1, 'assistant', [{ type: 'text', text: '' }]),
      msg(2, 'user', [{ type: 'text', text: 'interrupted' }]),
      msg(3, 'assistant', [
        { type: 'text', text: 'preamble' },
        { type: 'tool_call', id: 'session-tool:2:0', name: 'read_file', argsBytes: 2 },
      ]),
    ]);
    expect(state.turnCount).toBe(1);
    expect(state.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: '' }] }]);
  });

  it('never resumes a partial turn whose user is before a boundary but terminal is after it', () => {
    const messages = [
      msg(0, 'user', [{ type: 'text', text: 'old' }]),
      msg(1, 'assistant', [
        { type: 'tool_call', id: 'session-tool:1:0', name: 'read_file', argsBytes: 2 },
      ]),
      msg(2, 'tool', [
        { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 4, outcome: 'ok' },
      ]),
      msg(3, 'assistant', [{ type: 'text', text: 'old answer' }]),
      { ...msg(4, 'system', []), compaction: { droppedThroughSequence: 1 } },
      msg(5, 'user', [{ type: 'text', text: 'kept' }]),
      msg(6, 'assistant', [{ type: 'text', text: '' }]),
    ];
    expect(resumableMessageSequences(messages)).toEqual([5]);
    expect(reconstructSessionState(record(), messages).turnCount).toBe(1);
  });
  it('projects user/assistant text turns and re-seeds turnCount + cost', () => {
    const state = reconstructSessionState(record({ totalCostMicrocents: 4200 }), [
      msg(0, 'user', [{ type: 'text', text: 'hi' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'hello' }]),
      msg(2, 'user', [{ type: 'text', text: 'more' }]),
      msg(3, 'assistant', [{ type: 'text', text: 'sure' }]),
    ]);
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'hello' }] },
      { role: 'user', content: [{ type: 'text', text: 'more' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'sure' }] },
    ]);
    expect(state.turnCount).toBe(2);
    expect(state.cumulativeCostMicrocents).toBe(4200);
  });

  it('rolls back a trailing unanswered user turn (the incomplete-turn idempotency)', () => {
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'hi' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'hello' }]),
      msg(2, 'user', [{ type: 'text', text: 'interrupted — no reply persisted' }]),
    ]);
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'hello' }] },
    ]);
    expect(state.turnCount).toBe(1);
  });

  it('drops system/tool-role messages and non-text parts (text-only in-flight transcript)', () => {
    const state = reconstructSessionState(record(), [
      msg(0, 'system', [{ type: 'text', text: 'system prompt' }]),
      msg(1, 'user', [{ type: 'text', text: 'q' }]),
      msg(2, 'assistant', [
        { type: 'reasoning', text: 'thinking' },
        { type: 'text', text: 'a' },
      ]),
    ]);
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'q' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'a' }] },
    ]);
  });

  it('sorts by sequenceNumber before reconstructing', () => {
    const state = reconstructSessionState(record(), [
      msg(1, 'assistant', [{ type: 'text', text: 'hello' }]),
      msg(0, 'user', [{ type: 'text', text: 'hi' }]),
    ]);
    expect(state.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('rolls back an interrupted tool-loop turn ending in a tool result — no dangling user', () => {
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'q1' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'a1' }]), // a completed exchange
      msg(2, 'user', [{ type: 'text', text: 'q2 — use a tool' }]), // the interrupted turn begins
      msg(3, 'assistant', [
        { type: 'tool_call', id: 'session-tool:1:0', name: 'read_file', argsBytes: 12 },
      ]),
      msg(4, 'tool', [
        { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 4, outcome: 'ok' },
      ]), // died here
    ]);
    // the entire interrupted turn (user + tool_call + tool) is rolled back — the projection drops the
    // tool/text-less-assistant rows and the trailing-user rollback removes the originating q2.
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'q1' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'a1' }] },
    ]);
    expect(state.turnCount).toBe(1);
  });

  it('rolls back a turn whose assistant produced only a tool_call (no committed text)', () => {
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'q' }]),
      msg(1, 'assistant', [
        { type: 'tool_call', id: 'session-tool:1:0', name: 'read_file', argsBytes: 2 },
      ]),
    ]);
    expect(state.messages).toEqual([]); // no completed exchange survives
    expect(state.turnCount).toBe(0);
  });

  it('counts a completed tool-loop turn once (assistant tool_call → tool → assistant text)', () => {
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'q' }]),
      msg(1, 'assistant', [
        { type: 'tool_call', id: 'session-tool:1:0', name: 'read_file', argsBytes: 2 },
      ]), // within-turn
      msg(2, 'tool', [
        { type: 'tool_result', toolCallId: 'session-tool:1:0', resultBytes: 4, outcome: 'ok' },
      ]),
      msg(3, 'assistant', [{ type: 'text', text: 'final answer' }]), // the completing text
    ]);
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'q' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'final answer' }] },
    ]);
    expect(state.turnCount).toBe(1); // one logical turn — the tool_call-only assistant row is not counted
  });
});

// --- AgentSession.resume integration (stub provider, mirroring agent-session.test.ts) ----------------

const CAPS: CapabilityFlags = {
  tools: true,
  streaming: true,
  parallelToolCalls: true,
  vision: false,
  promptCache: false,
  reasoning: true,
  media: {
    input: { image: false, audio: false, video: false, document: false },
    outputCombinations: [],
  },
};

async function* streamOf(chunks: readonly StreamChunk[]): AsyncGenerator<StreamChunk> {
  await Promise.resolve();
  for (const chunk of chunks) yield chunk;
}

const textTurn = (text: string): StreamChunk[] => [
  { type: 'text_delta', text },
  {
    type: 'stop',
    stopReason: 'stop',
    usage: { kind: 'complete', usage: { inputTokens: 5, outputTokens: 3 } },
  },
];

const noToolRegistry: ToolRegistry = {
  has: () => false,
  list: () => [],
  dispatch: () => Promise.reject(new Error('no tool dispatch expected')),
};

/** A provider that records the `messages` of each request and replies with a fixed text turn. */
function capturingProvider(seen: LlmMessage[][]): LlmProvider {
  return {
    id: 'anthropic',
    supports: CAPS,
    generate: () => {
      throw new Error('unused');
    },
    stream: (req) => {
      seen.push(req.messages.map((m) => ({ role: m.role, content: [...m.content] })));
      return streamOf(textTurn('resumed reply'));
    },
  };
}

function depsFor(
  provider: LlmProvider,
  events: SessionStreamEvent[],
  maxTurns?: number,
): SessionDeps {
  return {
    resolveProvider: () => provider,
    registry: noToolRegistry,
    tools: [],
    requestContext: noRequestContext,
    reserveEffectTurnKey: (() => {
      let key = 0;
      return () => ++key;
    })(),
    keyFor: () => 'key',
    sleep: () => Promise.resolve(),
    newAbortController: createAbortController,
    emit: (event) => {
      events.push(event);
    },
    ...(maxTurns === undefined ? {} : { maxTurns }),
  };
}

const params = (deps: SessionDeps) => ({
  sessionId: 'sess-1',
  agentRef: AGENT.id,
  agent: AGENT,
  context: CTX,
  deps,
});

describe('AgentSession.resume (1.Y)', () => {
  it('window excludes unproven legacy prefix, gaps and tail while preserving the resume archive', async () => {
    const rows = [
      msg(0, 'user', [{ type: 'text', text: 'legacy prefix' }]),
      msg(1, 'user', [{ type: 'text', text: 'first' }]),
      msg(2, 'assistant', [{ type: 'text', text: 'answer' }]),
      msg(3, 'user', [{ type: 'text', text: 'legacy gap' }]),
      msg(4, 'user', [{ type: 'text', text: 'empty-final' }]),
      msg(5, 'assistant', [{ type: 'text', text: '' }]),
      msg(6, 'user', [{ type: 'text', text: 'legacy tail' }]),
      msg(7, 'user', [{ type: 'text', text: 'rolled back' }]),
    ];
    const state = reconstructSessionState(record(), rows);
    // Rows carry no tool structure, so each restored turn is ambiguous: no completeness marker exists.
    expect(state.completedTurnSpans).toEqual([
      { start: 1, end: 3, receipts: { records: [], omitted: 0, incomplete: true } },
      { start: 4, end: 5, receipts: { records: [], omitted: 0, incomplete: true } },
    ]);
    const archive = JSON.stringify(state.messages);
    const seen: LlmMessage[][] = [];
    const agent = AgentSchema.parse({ ...AGENT, memory: { type: 'window', window_size: 2 } });
    const s = AgentSession.resume(
      { ...params(depsFor(capturingProvider(seen), [])), agent },
      state,
    );
    await s.sendMessage('current');
    expect(
      seen[0]?.map((message) =>
        message.content.map((part) => (part.type === 'text' ? part.text : '')).join(''),
      ),
    ).toEqual([`${RECEIPT_NOTICE_INCOMPLETE}\n\nfirst`, 'answer', 'empty-final\n\ncurrent']);
    expect(JSON.stringify(state.messages)).toBe(archive);
  });

  it.each([
    { spans: [{ start: -1, end: 1, receipts: KNOWN_EMPTY_RECEIPTS }] },
    { spans: [{ start: 0, end: 3, receipts: KNOWN_EMPTY_RECEIPTS }] },
    { spans: [{ start: 1, end: 2, receipts: KNOWN_EMPTY_RECEIPTS }] },
    { spans: [{ start: 0, end: Number.NaN, receipts: KNOWN_EMPTY_RECEIPTS }] },
    { spans: [{ start: 0, end: Number.MAX_SAFE_INTEGER + 1, receipts: KNOWN_EMPTY_RECEIPTS }] },
    {
      spans: [
        { start: 0, end: 2, receipts: KNOWN_EMPTY_RECEIPTS },
        { start: 0, end: 2, receipts: KNOWN_EMPTY_RECEIPTS },
      ],
    },
  ])('refuses invalid completed-turn spans before any host budget callback (%o)', ({ spans }) => {
    const costs: number[] = [];
    const p = params({
      ...depsFor(capturingProvider([]), []),
      updateCost: (cost) => costs.push(cost),
    });
    expect(() =>
      AgentSession.resume(p, {
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'q' }] },
          { role: 'assistant', content: [{ type: 'text', text: 'a' }] },
        ],
        completedTurnSpans: spans,
        turnCount: 3,
        cumulativeCostMicrocents: 0,
        conservativeCostMicrocents: 0,
      }),
    ).toThrow('resumed completed-turn metadata is invalid');
    expect(costs).toEqual([]);
  });

  it('copies resumed messages and turn metadata before a caller can mutate them', async () => {
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'past' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'answer' }]),
    ]);
    const spans = [{ start: 0, end: 2, receipts: KNOWN_EMPTY_RECEIPTS }];
    const seen: LlmMessage[][] = [];
    const agent = AgentSchema.parse({ ...AGENT, memory: { type: 'window', window_size: 1 } });
    const s = AgentSession.resume(
      { ...params(depsFor(capturingProvider(seen), [])), agent },
      { ...state, completedTurnSpans: spans },
    );
    const firstSpan = spans[0];
    if (firstSpan === undefined) throw new Error('expected span');
    firstSpan.end = 99;
    const part = state.messages[0]?.content[0];
    if (part?.type !== 'text') throw new Error('expected text');
    part.text = 'mutated';
    await s.sendMessage('current');
    expect(seen[0]?.map((message) => message.content)).toEqual([
      [{ type: 'text', text: 'past' }],
      [{ type: 'text', text: 'answer' }],
      [{ type: 'text', text: 'current' }],
    ]);
  });

  it('resumes without re-emitting session:started, and the next turn sees the prior transcript', async () => {
    const seen: LlmMessage[][] = [];
    const events: SessionStreamEvent[] = [];
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'hi' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'hello' }]),
    ]);
    const session = AgentSession.resume(params(depsFor(capturingProvider(seen), events)), state);

    // resume does NOT re-emit session:started (the session already started in the prior process).
    expect(events.map((e) => e.type)).not.toContain('session:started');

    await session.sendMessage('again');

    // the provider's call saw the resumed transcript followed by the new user message.
    // A restored turn with zero tool rows is ambiguous, so exactly one fixed notice heads the request.
    expect(seen[0]).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: `${RECEIPT_NOTICE_INCOMPLETE}\n\n` },
          { type: 'text', text: 'hi' },
        ],
      },
      { role: 'assistant', content: [{ type: 'text', text: 'hello' }] },
      { role: 'user', content: [{ type: 'text', text: 'again' }] },
    ]);
    const types = events.map((e) => e.type);
    expect(types).toContain('session:turn_started');
    expect(types).toContain('session:turn_completed');
  });

  it('honors the hard turn cap across a restart (the resumed turnCount counts)', async () => {
    const seen: LlmMessage[][] = [];
    const events: SessionStreamEvent[] = [];
    // maxTurns 1, resumed already at 1 completed turn → the next turn is over the cap.
    const state: SessionResumeState = {
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'hi' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'hello' }] },
      ],
      completedTurnSpans: [{ start: 0, end: 2, receipts: KNOWN_EMPTY_RECEIPTS }],
      turnCount: 1,
      cumulativeCostMicrocents: 0,
      conservativeCostMicrocents: 0,
    };
    const session = AgentSession.resume(params(depsFor(capturingProvider(seen), events, 1)), state);

    await session.sendMessage('again');

    expect(seen).toHaveLength(0); // blocked loud BEFORE any egress — the provider was never called
    const completed = events.filter((e) => e.type === 'session:turn_completed');
    expect(completed).toHaveLength(1);
    const only = completed[0];
    expect(only?.type === 'session:turn_completed' && only.error?.code).toBe('turn_limit');
  });

  it('emits the turn terminal only AFTER flushBudgetCommitments resolves (#W15-19, ADR-0074 §2)', async () => {
    // §2's turn-boundary half. Before it, a chat reported a turn complete — `sendMessage` returned, the
    // process could exit — while the commitment for a possibly-billed call had not reached the database.
    //
    // The first attempt at this test tried to count microtask ticks before asserting, which is both fragile
    // and VACUOUS in the failure direction: drain too few and the turn has not started, so "no terminal yet"
    // passes for the wrong reason. The barrier itself is the signal instead — the hook records that it was
    // called, and the assertion runs only once the turn is provably parked on it.
    const events: SessionStreamEvent[] = [];
    let release!: () => void;
    const flushed = new Promise<void>((resolve) => {
      release = resolve;
    });
    let atBarrier = false;
    const deps: SessionDeps = {
      ...depsFor(capturingProvider([]), events),
      flushBudgetCommitments: () => {
        atBarrier = true;
        return flushed;
      },
    };
    const session = new AgentSession(params(deps));
    session.start();

    const sent = session.sendMessage('go');
    // Bounded drain: yield until the turn reaches the barrier. It cannot loop forever on a passing run —
    // and on a run where the `await` was removed, `atBarrier` still flips, so the assertion below is the
    // thing that decides, not the loop.
    for (let i = 0; i < 100 && !atBarrier; i += 1) await Promise.resolve();
    expect(atBarrier).toBe(true);
    // Let any queued continuation run: if the terminal were emitted without waiting, it would land here.
    for (let i = 0; i < 10; i += 1) await Promise.resolve();

    // `finally`, because a FAILING assertion here would otherwise leave `flushed` unresolved and `sent`
    // pending for the life of the worker — a real failure reported as a hang.
    try {
      expect(events.filter((e) => e.type === 'session:turn_completed')).toHaveLength(0);
    } finally {
      release();
    }
    await sent;
    expect(events.filter((e) => e.type === 'session:turn_completed')).toHaveLength(1);
  });

  it('restores the CONSERVATIVE total too, and keeps it apart from the realized one (ADR-0074 §4)', () => {
    // §2 requires BOTH totals back before any resumed work is scheduled. Restoring only the realized figure
    // hands already-owed money back to the cap as headroom on the very first resumed turn — the bypass the ADR
    // exists to close. They travel through SEPARATE hooks because they are separate kinds of money: folding an
    // estimate into a realized total would present an upper bound as an invoice.
    const events: SessionStreamEvent[] = [];
    const costs: number[] = [];
    const conservative: number[] = [];
    const deps: SessionDeps = {
      ...depsFor(capturingProvider([]), events),
      updateCost: (cost) => {
        costs.push(cost);
      },
      restoreConservativeCost: (amount) => {
        conservative.push(amount);
      },
    };
    AgentSession.resume(params(deps), {
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      completedTurnSpans: [{ start: 0, end: 1, receipts: KNOWN_EMPTY_RECEIPTS }],
      turnCount: 1,
      cumulativeCostMicrocents: 4200,
      conservativeCostMicrocents: 900,
    });
    expect(costs).toEqual([4200]);
    expect(conservative).toEqual([900]); // seeded once, with the absolute total — never summed into the above
  });

  it('carries a pre-ADR-0074 session through as zero committed, not as unknown', () => {
    // Every session written before §4 has `total_conservative_microcents = 0`, and that is the TRUTH for it —
    // nothing was ever committed. It must seed 0 rather than being skipped, so the governor's state is explicit.
    const events: SessionStreamEvent[] = [];
    const conservative: number[] = [];
    const deps: SessionDeps = {
      ...depsFor(capturingProvider([]), events),
      restoreConservativeCost: (amount) => {
        conservative.push(amount);
      },
    };
    AgentSession.resume(params(deps), {
      messages: [],
      completedTurnSpans: [],
      turnCount: 0,
      cumulativeCostMicrocents: 0,
      conservativeCostMicrocents: 0,
    });
    expect(conservative).toEqual([0]);
  });

  it('syncs a host-wired budget governor with the carried-over cost on resume', () => {
    const events: SessionStreamEvent[] = [];
    const costs: number[] = [];
    const deps: SessionDeps = {
      ...depsFor(capturingProvider([]), events),
      updateCost: (cost) => {
        costs.push(cost);
      },
    };
    AgentSession.resume(params(deps), {
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
      completedTurnSpans: [{ start: 0, end: 1, receipts: KNOWN_EMPTY_RECEIPTS }],
      turnCount: 1,
      cumulativeCostMicrocents: 4200,
      conservativeCostMicrocents: 0,
    });
    // the governor is seeded once, at resume, with the absolute cumulative — so the first resumed turn's
    // pre-egress check sees the real spend, not 0 (before any cost:updated fires).
    expect(costs).toEqual([4200]);
  });
});

describe('reconstructSessionState — context-compaction boundary markers (ADR-0062)', () => {
  const marker = (
    sequenceNumber: number,
    summary: string,
    droppedThroughSequence: number,
  ): SessionMessage => ({
    ...msg(sequenceNumber, 'system', summary.length > 0 ? [{ type: 'text', text: summary }] : []),
    compaction: { droppedThroughSequence },
  });

  it('drops the folded prefix and restores the compact summary as the preamble', () => {
    // A `/compact` folded seq 0..1 into 'S1' (marker@4, D=1) and kept the last exchange (u2/a3); then u5/a6.
    const state = reconstructSessionState(record({ totalCostMicrocents: 10 }), [
      msg(0, 'user', [{ type: 'text', text: 'old-q' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'old-a' }]),
      msg(2, 'user', [{ type: 'text', text: 'kept-q' }]),
      msg(3, 'assistant', [{ type: 'text', text: 'kept-a' }]),
      marker(4, 'S1', 1),
      msg(5, 'user', [{ type: 'text', text: 'new-q' }]),
      msg(6, 'assistant', [{ type: 'text', text: 'new-a' }]),
    ]);
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'kept-q' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'kept-a' }] },
      { role: 'user', content: [{ type: 'text', text: 'new-q' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'new-a' }] },
    ]);
    expect(state.compactionSummary && unwrapUntrusted(state.compactionSummary)).toBe('S1');
    expect(state.turnCount).toBe(2); // two surviving assistant turns
  });

  it('a later summary-less /trim advances the boundary but does NOT blank the prior compact summary (B4)', () => {
    // compact@2 ('S1', D=1) → u3/a4 → trim@5 (no summary, D=4) → u6/a7.
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'q0' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'a1' }]),
      marker(2, 'S1', 1),
      msg(3, 'user', [{ type: 'text', text: 'q3' }]),
      msg(4, 'assistant', [{ type: 'text', text: 'a4' }]),
      marker(5, '', 4), // a /trim marker: empty summary, boundary advanced to 4
      msg(6, 'user', [{ type: 'text', text: 'q6' }]),
      msg(7, 'assistant', [{ type: 'text', text: 'a7' }]),
    ]);
    // Boundary = max(1, 4) = 4 → only seq > 4 survive; preamble = newest marker WITH a summary = 'S1'.
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'q6' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'a7' }] },
    ]);
    expect(state.compactionSummary && unwrapUntrusted(state.compactionSummary)).toBe('S1');
  });

  it('uses the NEWEST summary-bearing marker as the preamble across multiple compactions', () => {
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'q0' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'a1' }]),
      marker(2, 'S1', 1),
      msg(3, 'user', [{ type: 'text', text: 'q3' }]),
      msg(4, 'assistant', [{ type: 'text', text: 'a4' }]),
      marker(5, 'S2', 4),
      msg(6, 'user', [{ type: 'text', text: 'q6' }]),
      msg(7, 'assistant', [{ type: 'text', text: 'a7' }]),
    ]);
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'q6' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'a7' }] },
    ]);
    expect(state.compactionSummary && unwrapUntrusted(state.compactionSummary)).toBe('S2');
  });

  it('no markers ⇒ no preamble (backward-compatible with a never-compacted session)', () => {
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'q' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'a' }]),
    ]);
    expect(state.compactionSummary).toBeUndefined();
    expect(state.messages).toHaveLength(2);
  });

  it('a trim-only session applies the boundary with NO preamble', () => {
    // A summary-less /trim marker@2 dropped through seq 1 (u0/a1); u3/a4 survive; never compacted ⇒ no preamble.
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'q0' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'a1' }]),
      marker(2, '', 1),
      msg(3, 'user', [{ type: 'text', text: 'q3' }]),
      msg(4, 'assistant', [{ type: 'text', text: 'a4' }]),
    ]);
    expect(state.compactionSummary).toBeUndefined();
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'q3' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'a4' }] },
    ]);
  });

  it('honors a droppedThroughSequence of 0 (a falsy-but-valid boundary — not treated as "no boundary")', () => {
    // marker@1 drops through seq 0 (the first user); the rest survive. 0 must NOT collapse to -1/"none".
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'dropped' }]),
      marker(1, 'S', 0),
      msg(2, 'user', [{ type: 'text', text: 'kept-q' }]),
      msg(3, 'assistant', [{ type: 'text', text: 'kept-a' }]),
    ]);
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'kept-q' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'kept-a' }] },
    ]);
    expect(state.compactionSummary && unwrapUntrusted(state.compactionSummary)).toBe('S');
  });

  it('takes the MAX boundary across multiple trim markers', () => {
    const state = reconstructSessionState(record(), [
      msg(0, 'user', [{ type: 'text', text: 'q0' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'a1' }]),
      marker(2, '', 1),
      msg(3, 'user', [{ type: 'text', text: 'q3' }]),
      msg(4, 'assistant', [{ type: 'text', text: 'a4' }]),
      marker(5, '', 4), // a second trim advances the boundary to 4
      msg(6, 'user', [{ type: 'text', text: 'q6' }]),
      msg(7, 'assistant', [{ type: 'text', text: 'a7' }]),
    ]);
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'q6' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'a7' }] },
    ]);
    expect(state.compactionSummary).toBeUndefined();
  });
});

describe('resumableMessageSequences (ADR-0062 — the host boundary-mapping seed)', () => {
  const marker = (
    seq: number,
    summary: string,
    droppedThroughSequence: number,
  ): SessionMessage => ({
    ...msg(seq, 'system', summary.length > 0 ? [{ type: 'text', text: summary }] : []),
    compaction: { droppedThroughSequence },
  });

  it('mirrors the engine projection: drops a trailing dangling user (an empty-text turn) + empty rows', () => {
    // A prior process ended on an empty-text turn ⇒ a dangling `user` row with no assistant. The engine rolls
    // it back (reconstructSessionState); the host seed MUST match — else a compaction's boundary maps over
    // [0,1,2,3,4] instead of [0,1,2,3] and silently drops a kept message (the step-3 review data-loss trap).
    const rows = [
      msg(0, 'user', [{ type: 'text', text: 'q0' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'a1' }]),
      msg(2, 'user', [{ type: 'text', text: 'q2' }]),
      msg(3, 'assistant', [{ type: 'text', text: 'a3' }]),
      msg(4, 'user', [{ type: 'text', text: 'unanswered' }]), // trailing dangling user
    ];
    expect(resumableMessageSequences(rows)).toEqual([0, 1, 2, 3]);
    // And it agrees with reconstructSessionState exactly (one projection, no drift).
    expect(reconstructSessionState(record(), rows).messages).toHaveLength(4);
  });

  it('excludes pre-boundary rows and system marker rows', () => {
    const seqs = resumableMessageSequences([
      msg(0, 'user', [{ type: 'text', text: 'old' }]),
      msg(1, 'assistant', [{ type: 'text', text: 'old-a' }]),
      marker(2, 'S', 1),
      msg(3, 'user', [{ type: 'text', text: 'kept' }]),
      msg(4, 'assistant', [{ type: 'text', text: 'kept-a' }]),
    ]);
    expect(seqs).toEqual([3, 4]); // seq > boundary(1); the marker (seq 2, role system) is excluded
  });
});

describe('origin checks across whole resumed exchanges', () => {
  const id = 'session-tool:1:0';
  const askId = 'session-tool:1:1';
  const question = [
    msg(3, 'assistant', [{ type: 'tool_call', id: askId, name: 'ask_user', argsBytes: 16 }]),
    msg(4, 'tool', [
      {
        type: 'tool_result',
        toolCallId: askId,
        resultBytes: 32,
        outcome: 'ok',
        ask: {
          status: 'answered',
          items: [{ header: 'Report', question: 'Quoted question?', selected: ['Yes'] }],
        },
      },
    ]),
  ];
  const inspect = (name: string, resultBytes: number) => [
    msg(1, 'assistant', [{ type: 'tool_call', id, name, argsBytes: 31 }]),
    msg(2, 'tool', [{ type: 'tool_result', toolCallId: id, resultBytes, outcome: 'ok' }]),
  ];
  const instruction = msg(0, 'user', [{ type: 'text', text: 'Check the worker' }]);
  const answer = msg(5, 'assistant', [{ type: 'text', text: 'Quoted answer' }]);
  const later = [
    msg(7, 'user', [{ type: 'text', text: 'What did we find?' }]),
    msg(8, 'assistant', [{ type: 'text', text: 'Quoted later' }]),
  ];
  it.each(['delegation_status', 'delegation_control'])(
    'protects a legacy %s even after compaction',
    (name) => {
      const rows = [instruction, ...inspect(name, 415), ...question, answer];
      const state = reconstructSessionState(record(), [...rows, ...later]);
      expect(state.evidenceWithheld).toBe(true);
      expect(JSON.stringify(state)).not.toContain('Quoted');
      expect(state.completedTurnSpans[0]?.receipts.records).toEqual([
        { label: name, outcome: 'ok' },
        { label: 'ask_user', outcome: 'ok' },
      ]);
      const compacted = reconstructSessionState(record(), [
        ...rows,
        {
          ...msg(6, 'system', [{ type: 'text', text: 'Quoted summary' }]),
          compaction: { droppedThroughSequence: 5 },
        },
        ...later,
      ]);
      expect(compacted.compactionSummary).toBeUndefined();
      expect(JSON.stringify(compacted)).not.toContain('Quoted');
      expect(JSON.stringify(compacted)).toContain('What did we find?');
    },
  );
  it('withholds legacy recorded questions but keeps a content-free interruption independent', () => {
    const stop = { ...msg(5, 'system', []), interruption: { reason: 'aborted' as const } };
    const prefix = [instruction, ...inspect('delegation_status', 415)];
    const old = reconstructSessionState(record(), [...prefix, ...question, stop, ...later]);
    expect(old.completedTurnSpans[0]?.interruption).toEqual(stop.interruption);
    expect(JSON.stringify(old)).not.toContain('Quoted');
    const clean = reconstructSessionState(record(), [...prefix, stop, ...later]);
    expect(clean.evidenceWithheld).toBeUndefined();
    expect(JSON.stringify(clean)).toContain('Quoted later');
  });
  it('preserves the reply and recorded question after an empty status read', () => {
    const state = reconstructSessionState(record(), [
      instruction,
      ...inspect('delegation_status', 2),
      ...question,
      answer,
    ]);
    expect(state.evidenceWithheld).toBeUndefined();
    expect(JSON.stringify(state)).toContain('Quoted question?');
    expect(JSON.stringify(state)).toContain('Quoted answer');
  });
  it.each(['automatic', 'attachment'] as const)(
    'withholds a plain reply paired with %s evidence',
    (purpose) => {
      const scope = {
        audience: '3'.repeat(32),
        reuse: 'live-parent',
        retention: 'local',
        export: 'omit',
      } as const;
      const frames = [
        {
          source: 'worker-result' as const,
          assignment: '2'.repeat(32),
          revision: 1,
          scope,
          excerpt: 'Quoted source',
          clipped: false,
        },
      ];
      const source = msg(0, 'user', [
        {
          type: 'session_evidence',
          version: 1,
          frames,
          ...(purpose === 'automatic' ? { purpose } : { purpose, instruction: 'Inspect this' }),
        },
      ]);
      const state = reconstructSessionState(record(), [
        source,
        ...inspect('read_file', 100),
        ...question,
        answer,
        ...later,
      ]);
      expect(JSON.stringify(state)).not.toContain('Quoted');
      expect(state.turnCount).toBe(2);
      expect(JSON.stringify(state)).toContain('What did we find?');
      if (purpose === 'attachment') expect(JSON.stringify(state)).toContain('Inspect this');
      const mixed = reconstructSessionState(record(), [
        msg(0, 'user', [
          { type: 'session_instruction', version: 1, instruction: 'Check the source' },
          ...source.content,
        ]),
        msg(1, 'assistant', [{ type: 'text', text: 'done' }]),
      ]);
      expect(mixed.evidenceWithheld).toBe(true);
      expect(JSON.stringify(mixed)).toContain('Check the source');
      expect(JSON.stringify(mixed)).not.toContain('Quoted source');
    },
  );
});
