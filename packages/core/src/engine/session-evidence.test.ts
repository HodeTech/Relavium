import { makeLlmError, type LlmProvider, type LlmRequest, type StreamChunk } from '@relavium/llm';
import {
  AgentSchema,
  SessionContextSchema,
  type Memory,
  type SessionEvidenceScope,
  type SessionEvidenceInput,
} from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { markUntrusted } from '../tools/untrusted.js';
import { AgentSession, type SessionDeps } from './agent-session.js';
import { DEFAULT_AGENT_TURN_LIMITS } from './agent-turn.js';
import { createAbortController } from './execution-host.js';
import { noRequestContext } from './request-context.js';
import type { TurnFailureObservation } from './turn-failure.js';

const scope: SessionEvidenceScope = {
  audience: 'a'.repeat(32),
  reuse: 'live-parent',
  retention: 'local',
  export: 'omit',
};
const strict: SessionEvidenceScope = { ...scope, export: 'refuse' };
const recipientError =
  'Evidence unavailable for this recipient. Review the selected model and permissions.';
function source(attachment = false): SessionEvidenceInput {
  const frames = [
    {
      assignment: 'b'.repeat(32),
      source: 'worker-result' as const,
      revision: 1,
      scope,
      clipped: false,
      excerpt: '[Historical data]\n"report"\n[End]',
    },
  ];
  return attachment
    ? {
        type: 'session_evidence',
        version: 1,
        purpose: 'attachment',
        instruction: 'Compare these.',
        frames,
      }
    : { type: 'session_evidence', version: 1, purpose: 'automatic', frames };
}

const usage = { kind: 'complete' as const, usage: { inputTokens: 4, outputTokens: 3 } };
const answer = (text: string): StreamChunk[] => [
  ...(text ? [{ type: 'text_delta' as const, text }] : []),
  { type: 'stop', stopReason: 'stop', usage },
];
const tools: StreamChunk[] = [
  { type: 'tool_call_start', id: 'read', name: 'delegation_status' },
  { type: 'tool_call_end', id: 'read' },
  { type: 'tool_call_start', id: 'question', name: 'ask_user' },
  { type: 'tool_call_end', id: 'question' },
  { type: 'stop', stopReason: 'tool_use', usage },
];
const unavailable: StreamChunk[] = [
  {
    type: 'error',
    error: makeLlmError({
      provider: 'anthropic',
      kind: 'transport',
      message: 'private diagnostic',
    }),
  },
];

function fixture(scripts: StreamChunk[][], memory?: Memory, fallback = false, bound = false) {
  const agent = AgentSchema.parse({
    id: 'speaker',
    provider: 'anthropic',
    model: 'claude-opus-4-8',
    system_prompt: 'Review the report.',
    tools: ['delegation_status', 'ask_user'],
    memory,
    ...(fallback
      ? { fallback_chain: [{ provider: 'openai', model: 'gpt-5', max_attempts: 1 }] }
      : {}),
  });
  const recipient: (id: LlmProvider['id'], lifetime: object) => boolean = () => true;
  const state = {
    bound: bound ? true : undefined,
    verify: (): Promise<boolean> | undefined => undefined,
    failures: new Array<TurnFailureObservation>(),
    turn: true,
    summary: true,
    missing: 0,
    separate: false,
    reads: new Map<object, ('summary' | 'turn')[]>(),
    freshChecks: 0,
    active: undefined as SessionEvidenceScope | undefined,
    recipient,
    onKey: () => {},
    onAdmission: () => {},
    onTool: () => {},
  };
  const toolEvents: string[] = [];
  const terminals: { scope: SessionEvidenceScope | undefined; event: string }[] = [];
  const requests: LlmRequest[] = [];
  const admissions: string[] = [];
  const provider = (id: LlmProvider['id']): LlmProvider => ({
    id,
    recipientCurrent: (lifetime) => state.recipient(id, lifetime),
    supports: {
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
    },
    generate: () => {
      throw new Error('unused');
    },
    stream: async function* (request) {
      requests.push(request);
      await Promise.resolve();
      yield* scripts.shift() ?? answer('default');
    },
    contextLimit: () => 1_000_000,
    managesOwnContext: () => false,
  });
  let key = 0;
  const deps: SessionDeps = {
    onTurnFailure: (fact) => {
      state.failures.push(fact);
    },
    liveEvidence: {
      boundRequest: () => state.bound,
      verifySources: () => state.verify(),
      summaryEffort: () => 'off',
      separateDirectReads: () => state.separate,
      select: (value) => {
        state.active = value;
      },
      current: () => state.active,
      allows: (item, purpose, model, id, historyRead) => {
        if (historyRead)
          state.reads.set(historyRead, [...(state.reads.get(historyRead) ?? []), purpose]);
        else state.freshChecks++;
        return (
          item.audience === scope.audience &&
          state[purpose] &&
          model === agent.model &&
          id === agent.provider
        );
      },
      inert: (text) => text.replaceAll('live-id', '(inert)'),
      withheld: () => {
        state.missing++;
      },
    },
    resolveProvider: provider,
    registry: {
      list: () => [],
      has: () => true,
      dispatch: async (call) => {
        await Promise.resolve();
        if (call.name === 'delegation_status') {
          state.active = strict;
          state.onTool();
        }
        return {
          output: 'tool evidence',
          mediaAttachments: markUntrusted([]),
          toolResult: markUntrusted({
            type: 'tool_result' as const,
            toolCallId: call.id,
            result: 'tool evidence',
          }),
          truncated: false,
          ...(call.name === 'ask_user'
            ? {
                ask: {
                  status: 'answered' as const,
                  items: [{ header: 'Scope', question: 'private quotation', selected: ['yes'] }],
                },
              }
            : {}),
          events: {
            call: { toolId: call.name, toolInput: { report: 'private quotation' } },
            result: { toolId: call.name, success: true, outputSummary: 'private quotation' },
          },
        };
      },
    },
    preEgress: async (info) => {
      admissions.push(info.model);
      await Promise.resolve();
      state.onAdmission();
    },
    requestContext: noRequestContext,
    tools: [],
    limits: DEFAULT_AGENT_TURN_LIMITS,
    maxTurns: 30,
    reserveEffectTurnKey: () => ++key,
    keyFor: () => {
      state.onKey();
      return 'test';
    },
    sleep: () => Promise.resolve(),
    newAbortController: createAbortController,
    afterTurnCompaction: false,
    emit: (event) => {
      if (event.type === 'agent:tool_call' || event.type === 'agent:tool_result')
        toolEvents.push(JSON.stringify(event));
      if (event.type === 'session:turn_completed' || event.type === 'session:compacted')
        terminals.push({ scope: state.active, event: JSON.stringify(event) });
    },
  };
  const session = new AgentSession({
    sessionId: 'session',
    agentRef: agent.id,
    agent,
    context: SessionContextSchema.parse({ workingDir: '/workspace', fsScopeTier: 'sandboxed' }),
    deps,
  });
  session.start();
  return {
    state,
    session,
    requests,
    admissions,
    terminals,
    toolEvents,
    wire: (i: number) => JSON.stringify(requests.at(i)?.messages),
  };
}

describe('live session evidence (ADR-0245)', () => {
  it('separates completed direct history without hiding current input or changing compaction', async () => {
    const h = fixture([
      answer('private reply'),
      answer('ordinary'),
      answer('private summary'),
      answer('fresh'),
      answer('review'),
    ]);
    h.state.separate = true;
    await h.session.sendMessage('initial live-id', undefined, source());
    expect(h.wire(0)).toContain('initial live-id');
    await h.session.sendMessage('new task');
    expect(h.wire(1)).toContain('Earlier single-read');
    expect(h.wire(1)).not.toContain('private reply');
    expect(h.state.missing).toBe(0);
    expect((await h.session.compact()).kind).toBe('compacted');
    expect(h.wire(2)).toContain('private reply');
    await h.session.sendMessage('other task');
    expect(h.wire(3)).not.toContain('private summary');
    expect(h.wire(3)).toContain('Earlier single-read');
    h.state.separate = false;
    await h.session.sendMessage('continue');
    expect(h.wire(4)).toContain('private summary');
  });

  it('keeps the initial route transient, combines scope, and withholds the entire chain of derived answers', async () => {
    const h = fixture([answer('reply live-id'), answer('derived'), answer('fresh')]);
    const input = source(true);
    input.frames.push({
      source: 'worker-result',
      revision: 2,
      clipped: false,
      assignment: 'c'.repeat(32),
      excerpt: 'second report',
      scope: strict,
    });
    const pending = h.session.sendMessage('initial live-id', undefined, input);
    input.frames.length = 0;
    await pending;
    expect(h.wire(0)).toContain('initial live-id');
    await h.session.sendMessage('continue');
    expect(h.wire(1)).toContain('Historical data');
    expect(h.wire(1)).toContain('second report');
    expect(h.wire(1)).toContain('reply (inert)');
    expect(h.wire(1)).not.toContain('live-id');
    h.state.turn = false;
    await h.session.sendMessage('unrelated');
    expect(h.wire(2)).toContain('Compare these.');
    expect(h.wire(2)).toContain('withheld');
    expect(h.wire(2)).not.toMatch(/report|derived|reply|live-id/u);
    expect(h.state.missing).toBeGreaterThan(0);
    expect(h.terminals.map((t) => t.scope)).toEqual([strict, strict, undefined]);
  });

  it.each(['onKey', 'onAdmission'] as const)(
    'holds a stale pending frame after %s without changing the foreground observation',
    async (hook) => {
      const h = fixture([answer('prior')]);
      await h.session.sendMessage('before');
      const before = h.session.lastRequestComposition();
      h.state[hook] = () => {
        h.state.turn = false;
      };
      await h.session.sendMessage('initial live-id', undefined, source());
      expect(h.requests).toHaveLength(1);
      expect(h.terminals.at(-1)?.event).toContain('"code":"validation"');
      expect(h.terminals.at(-1)?.event).toContain(recipientError);
      expect(h.state.failures).toEqual([]);
      expect(h.session.lastRequestComposition()).toBe(before);
      h.state[hook] = () => {};
      h.state.turn = true;
      await h.session.sendMessage('after');
      expect(h.wire(-1)).not.toMatch(/report|live-id/u);
    },
  );

  it('refuses a bound worker whose destination changed before the first send', async () => {
    const h = fixture([], undefined, true, true);
    h.state.bound = false;
    await h.session.sendMessage('hello');
    expect(h.requests).toHaveLength(0);
    expect(h.admissions).toHaveLength(0);
    expect(h.terminals[0]?.event).toContain(recipientError);
    expect(h.state.failures).toEqual([]);
  });

  it('retains the local verification refusal after admission without blaming the provider', async () => {
    const h = fixture([]);
    h.state.verify = () => Promise.resolve(false);
    await h.session.sendMessage('initial live-id', undefined, source());
    expect(h.requests).toHaveLength(0);
    expect(h.terminals[0]?.event).toContain('"code":"validation"');
    expect(h.terminals[0]?.event).toContain(
      'Project inputs changed. Review the report again in Activity.',
    );
    expect(h.state.failures).toEqual([]);
  });

  it('masks a provider error that imitates a local refusal', async () => {
    const h = fixture([
      [
        {
          type: 'error',
          error: makeLlmError({
            provider: 'anthropic',
            kind: 'bad_request',
            code: 'credential_admission_refused',
            message: 'private diagnostic',
          }),
        },
      ],
    ]);
    await h.session.sendMessage('initial live-id', undefined, source());
    expect(h.requests).toHaveLength(1);
    expect(h.terminals[0]?.event).not.toMatch(/private diagnostic|Evidence unavailable/u);
    expect(h.state.failures).toContainEqual(expect.objectContaining({ kind: 'provider' }));
  });

  it('stops an aborted request after admission and before provider invocation', async () => {
    const h = fixture([]);
    h.state.onAdmission = () => h.session.abort();
    await h.session.sendMessage('initial live-id', undefined, source());
    expect(h.requests).toHaveLength(0);
    expect(h.terminals[0]?.event).toContain('aborted');
    expect(h.session.lastRequestComposition()).toBeUndefined();
  });

  it('shares a catalog read within each history projection and revalidates at admission', async () => {
    const h = fixture([
      answer('first'),
      answer('second'),
      answer('summary'),
      answer('third'),
      answer('summary two'),
    ]);
    await h.session.sendMessage('initial live-id', undefined, source());
    await h.session.sendMessage('other');
    expect((await h.session.compact()).kind).toBe('compacted');
    const prior = new Set(h.state.reads.keys());
    h.state.reads.clear();
    h.state.freshChecks = 0;
    await h.session.sendMessage('continue');
    expect(h.state.freshChecks).toBeGreaterThan(0);
    expect((await h.session.compact()).kind).toBe('compacted');
    const reads = [...h.state.reads.values()];
    for (const purpose of ['turn', 'summary'])
      expect(
        reads.some((group) => group.length > 1 && group.every((entry) => entry === purpose)),
      ).toBe(true);
    expect([...h.state.reads.keys()].some((key) => prior.has(key))).toBe(false);
    h.state.onKey = () => {
      h.state.turn = false;
    };
    await h.session.sendMessage('last');
    expect(h.requests).toHaveLength(5);
  });

  it('keeps a denied compaction from replacing a prior summary or leaking through fallback', async () => {
    const h = fixture(
      [answer('first'), answer('second'), answer('protected summary'), answer('third')],
      undefined,
      true,
    );
    await h.session.sendMessage('initial live-id', undefined, source());
    await h.session.sendMessage('other');
    expect((await h.session.compact()).kind).toBe('compacted');
    expect(h.requests.at(-1)?.reasoningEffort).toBe('off');
    await h.session.sendMessage('continue');
    h.state.onKey = () => {
      h.state.summary = false;
    };
    expect((await h.session.compact()).kind).toBe('failed');
    expect(h.requests).toHaveLength(4);
    expect(h.admissions).not.toContain('gpt-5');
    expect(h.state.active).toBeUndefined();
    await h.session.sendMessage('new');
    expect(h.wire(-1)).toContain('protected summary');
    expect(h.wire(-1)).toContain('second');
  });

  it('keeps tool-acquired restrictions and strips ask quotes from live receipts', async () => {
    const h = fixture([tools, answer('synthesis live-id'), answer('later')], undefined, true);
    await h.session.sendMessage('ordinary');
    expect(h.wire(1)).toContain('tool evidence');
    expect(h.toolEvents).toHaveLength(4);
    expect(h.toolEvents.join('')).not.toContain('private quotation');
    expect(h.terminals[0]?.scope).toEqual(strict);
    expect(h.terminals[0]?.event).not.toContain('private quotation');
    await h.session.sendMessage('next');
    expect(h.wire(-1)).toContain('synthesis (inert)');
    expect(h.wire(-1)).not.toMatch(/private quotation|tool evidence/u);
    expect(h.terminals[1]?.scope).toEqual(strict);
  });

  it('keeps structural interruption evidence without exposing a stale source on the next turn', async () => {
    const h = fixture([tools, answer('fresh')]);
    h.state.onTool = () => {
      h.state.turn = false;
    };
    await h.session.sendMessage('initial live-id', undefined, source());
    expect(h.requests).toHaveLength(1);
    expect(h.terminals[0]?.scope).toEqual(strict);
    expect(h.terminals[0]?.event).toContain('interruption');
    expect(h.terminals[0]?.event).not.toContain('private quotation');
    await h.session.sendMessage('fresh');
    expect(h.wire(1)).toContain('withheld');
    expect(h.wire(1)).not.toMatch(/live-id|report|private quotation/u);
  });

  it('retains a live comparison for the same recipient lifetime across fallback and release', async () => {
    const h = fixture([unavailable, unavailable, answer('alternate')], undefined, true);
    expect(h.session.canContinueRecipient()).toBe(true);
    const before = h.session.captureRecipientCheck();
    await h.session.sendMessage('plain');
    expect(before()).toBe(false);
    const seen = new Set<object>();
    h.state.recipient = (_id, lifetime) => {
      seen.add(lifetime);
      return true;
    };
    expect(h.session.canContinueRecipient()).toBe(true);
    const current = h.session.captureRecipientCheck();
    h.session.cancel();
    expect(current()).toBe(true);
    expect(seen.size).toBe(1);
    for (const changed of ['openai', 'anthropic']) {
      h.state.recipient = (id) => id !== changed;
      expect(current()).toBe(false);
    }
    h.state.recipient = () => {
      throw new Error('unavailable');
    };
    expect(current()).toBe(false);
  });

  it('preserves ordinary fallback but excludes it from a protected attempt and a later protected tool round', async () => {
    const plain = fixture([unavailable, unavailable, answer('alternate')], undefined, true);
    await plain.session.sendMessage('plain');
    expect(plain.admissions).toContain('gpt-5');
    for (const fromTool of [false, true]) {
      const h = fixture(
        [...(fromTool ? [tools] : []), unavailable, unavailable, answer('alternate')],
        undefined,
        true,
      );
      await h.session.sendMessage('message', undefined, fromTool ? undefined : source());
      expect(h.admissions).not.toContain('gpt-5');
      expect(h.requests.some((r) => r.model === 'gpt-5')).toBe(false);
      expect(h.terminals[0]?.event).not.toContain('private diagnostic');
    }
  });

  it('narrows a bound worker before the first turn and before compaction', async () => {
    const h = fixture(
      [
        answer('a'),
        answer('b'),
        answer('first summary'),
        unavailable,
        unavailable,
        answer('wrong'),
      ],
      undefined,
      true,
      true,
    );
    await h.session.sendMessage('one');
    await h.session.sendMessage('two');
    expect(await h.session.compact()).toMatchObject({
      kind: 'compacted',
      summary: 'first summary',
    });
    await h.session.sendMessage('three');
    expect(h.admissions).not.toContain('gpt-5');
    expect(h.requests.length).toBeGreaterThan(3);
    expect(h.requests.every((request) => request.model === 'claude-opus-4-8')).toBe(true);
  });

  it('guards summaries separately, preserves the newest boundary and never calls a model for a denied fold', async () => {
    const h = fixture([
      answer('first'),
      answer('second'),
      answer('compressed live-id'),
      answer('third'),
      answer('fresh'),
    ]);
    await h.session.sendMessage('initial live-id', undefined, source());
    await h.session.sendMessage('other');
    h.state.summary = false;
    expect((await h.session.compact()).kind).toBe('nothing_to_compact');
    expect(h.requests).toHaveLength(2);
    h.state.summary = true;
    const before = h.session.lastRequestComposition();
    const gap = '[Earlier evidence withheld. Do not assume its contents.]';
    expect(await h.session.compact()).toMatchObject({ kind: 'compacted', summary: gap });
    expect(h.session.lastRequestComposition()).toBe(before);
    expect(h.wire(2)).toContain('Historical data');
    expect(h.wire(2)).not.toMatch(/live-id|second/u);
    expect(h.terminals[2]?.scope).toEqual(scope);
    expect(h.terminals[2]?.event).toContain(gap);
    expect(h.terminals[2]?.event).not.toMatch(/live-id|compressed/u);
    expect(h.state.active).toBeUndefined();
    await h.session.sendMessage('continue');
    expect(h.wire(3)).toContain('compressed (inert)');
    h.state.turn = false;
    await h.session.sendMessage('fresh');
    expect(h.wire(4)).not.toMatch(/compressed|Historical data|first|second|third/u);
    expect(h.terminals.at(-1)?.scope).toBeUndefined();
  });

  it.each([{ type: 'none' }, { type: 'window', window_size: 1 }] as const)(
    'selects only the allowed memory and preserves an empty answer under $type',
    async (memory) => {
      const h = fixture([answer('outside'), answer(''), answer('fresh')], memory);
      await h.session.sendMessage('older');
      await h.session.sendMessage('initial live-id', undefined, source());
      h.state.turn = false;
      await h.session.sendMessage('fresh');
      expect(h.wire(2)).not.toMatch(/outside|older|live-id|report/u);
      expect(h.wire(2).includes('withheld')).toBe(memory.type === 'window');
      expect(h.terminals.at(-1)?.scope).toBeUndefined();
    },
  );
});
