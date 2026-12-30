import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
} from '@relavium/db';
import type { UsageEvidence } from '@relavium/shared';
import { expect, it, vi } from 'vitest';
import { resolveConfig } from '../config/resolve.js';
import { noInstructions } from '../instructions/options.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { transcriptDocument, wrapTranscript } from '../render/tui/chat-projection.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { createSessionPersister } from './persister.js';
import { buildChatSession } from './session-host.js';
import { scriptedResolver } from './test-support.js';

const missing = { kind: 'missing', reason: 'not_reported' } as const;
const partial = {
  kind: 'partial',
  reason: 'missing_fields',
  known: { inputTokens: 127, cacheReadTokens: 5 },
} as const;
const zero = { kind: 'complete', usage: { inputTokens: 0, outputTokens: 0 } } as const;

async function fixture(scripts: readonly UsageEvidence[]) {
  const client = createClient();
  runMigrations(client.db);
  const store = createSessionStore(client.db);
  const view = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  let seq = 0;
  const uuid = () => 'turn-' + String(++seq);
  const providers = scriptedResolver(
    scripts.map((usage) => [
      { type: 'text_delta', text: 'useful' },
      { type: 'stop', stopReason: 'stop', usage },
    ]),
  );
  const built = await buildChatSession({
    requestContext: 'none',
    instructions: noInstructions,
    chat: resolveConfig({}).chat,
    agentRef: undefined,
    cwd: '/tmp',
    projectConfigDir: undefined,
    now: Date.now,
    uuid,
    providers,
  });
  const persister = createSessionPersister({
    mode: 'fresh',
    store,
    usageStore: createSessionUsageStore(client.db),
    governor: built.governor,
    onUsageSnapshot: view.stageUsage,
    attachUsageWriter: built.attachUsageWriter,
    attachEffectTurnAllocator: built.attachEffectTurnAllocator,
    attachDurabilityProbe: built.attachDurabilityProbe,
    handle: built.handle,
    sessionId: built.sessionId,
    agent: built.agent,
    context: built.context,
    now: Date.now,
    uuid,
  });
  const off = built.handle.subscribe(view.apply);
  persister.start();
  built.session.start();
  return {
    async send(withWorker = false) {
      let workerFinished = false;
      if (withWorker) {
        const worker = built.delegatedUsage;
        const provider = providers.resolveProvider('anthropic');
        if (!worker || !provider) throw new Error('missing worker or scripted provider');
        const stream = provider.stream.bind(provider);
        vi.spyOn(provider, 'stream').mockImplementationOnce(async function* (...args) {
          const draft = {
            nodeId: 'relavium-chat',
            model: built.agent.model,
            round: 0,
            chainAttempt: 1,
          };
          const owner = worker.bindChild?.({
            workerId: 'work-concurrent',
            childRunId: 'concurrent',
          });
          if (!owner) throw new Error('missing worker binding');
          const invocation = await worker.begin(draft, { owner, assignment: 1 });
          await worker.disposition({
            nodeId: draft.nodeId,
            model: draft.model,
            invocation,
            disposition: { kind: 'incomplete', evidence: partial },
          });
          workerFinished = true;
          yield* stream(...args);
        });
      }
      persister.beginUserTurn('question');
      await built.session.sendMessage('question');
      if (withWorker) expect(workerFinished).toBe(true);
      view.flush();
      const entry = view.getSnapshot().state.transcript.at(-1);
      if (entry?.role !== 'assistant') throw new Error('missing assistant reply');
      return [
        transcriptDocument([entry]),
        ...[false, true].map((color) =>
          wrapTranscript([entry], 68, color)
            .map((row) => row.text)
            .join(' '),
        ),
      ];
    },
    async close() {
      built.session.cancel();
      await built.whenHostSafeToClose();
      off();
      persister.close();
      client.sqlite.close();
    },
  };
}

it('keeps absent and partial usage distinct from a confirmed zero on screen and in /copy', async () => {
  const f = await fixture([missing, partial, zero]);
  try {
    for (const text of await f.send()) {
      expect(text).toContain('useful');
      expect(text).toContain('token usage unconfirmed');
      expect(text).not.toMatch(/↑0|0 in/);
    }
    for (const text of await f.send()) {
      expect(text).toContain('usage incomplete');
      expect(text).toContain('127 in');
      expect(text).toContain('5 cache read');
      expect(text).not.toMatch(/↓0|0 out/);
    }
    for (const text of await f.send()) {
      expect(text).toMatch(/↑0 ↓0|0 in 0 out/);
      expect(text).not.toMatch(/incomplete|unconfirmed/);
    }
  } finally {
    await f.close();
  }
});

it('keeps a concurrent worker’s partial usage out of the foreground summary', async () => {
  const f = await fixture([zero]);
  try {
    for (const text of await f.send(true)) {
      expect(text).toContain('useful');
      expect(text).toMatch(/↑0 ↓0|0 in 0 out/);
      expect(text).not.toMatch(/127 in|incomplete|unconfirmed/);
    }
  } finally {
    await f.close();
  }
});

it('matches late settlements only to their own invocation within the current turn', () => {
  const view = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  let seq = 0;
  const stamp = () => ({
    sessionId: 's',
    sequenceNumber: seq++,
    timestamp: new Date().toISOString(),
  });
  const call = (ordinal: number, model = 'model') => ({
    nodeId: 'n',
    model,
    invocation: { producerId: 'p', dispatchId: 'd', ordinal, round: 0, chainAttempt: 1 },
  });
  const start = () => {
    view.apply({ type: 'session:turn_started', ...stamp() });
    view.apply({ type: 'agent:token', nodeId: 'n', model: 'model', token: 'reply', ...stamp() });
  };
  const end = (input = 0, output = 0) => {
    view.apply({
      type: 'session:turn_completed',
      stopReason: 'stop',
      tokensUsed: { input, output },
      ...stamp(),
    });
    view.flush();
    return transcriptDocument(view.getSnapshot().state.transcript.slice(-1));
  };
  const pending = (draft: ReturnType<typeof call>) =>
    view.apply({ type: 'cost:usage_pending', ...draft, ...stamp() });
  const provisional = (draft: ReturnType<typeof call>) =>
    view.apply({
      type: 'cost:usage_disposition',
      ...draft,
      ...stamp(),
      disposition: { kind: 'incomplete', evidence: partial },
      receiptPending: true,
    });
  const settle = (draft: ReturnType<typeof call>, cacheReadTokens = 0) =>
    view.apply({
      type: 'cost:updated',
      ...draft,
      ...stamp(),
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens,
      costMicrocents: 0,
      cumulativeCostMicrocents: 0,
    });
  start();
  const old = call(1, 'previous');
  pending(old);
  provisional(old);
  const original = end();
  expect(original).toContain('partial 127 in');
  start();
  const current = call(2);
  pending(current);
  provisional(current);
  settle(current);
  settle(old, 777);
  const next = end(10, 5);
  expect(next).toContain('↑10 ↓5');
  expect(next).not.toMatch(/unconfirmed|incomplete|cache|127|previous/);
  expect(transcriptDocument(view.getSnapshot().state.transcript.slice(0, 1))).toBe(original);
  start();
  pending(call(3));
  settle(call(3));
  pending(call(4));
  provisional(call(4));
  const mixed = end(10, 5);
  expect(mixed).toContain('↑10 ↓5');
  expect(mixed).toContain('partial 127 in');
  expect(mixed).toContain('usage incomplete');
  start();
  pending(call(5));
  expect(end()).toContain('token usage unconfirmed');
  start();
  pending(call(6));
  view.apply({
    type: 'cost:usage_disposition',
    ...call(6),
    ...stamp(),
    disposition: { kind: 'not_invoked', reason: 'cancelled' },
  });
  pending(call(7));
  settle(call(7));
  expect(end(10, 5)).not.toMatch(/unconfirmed|incomplete/);
});
