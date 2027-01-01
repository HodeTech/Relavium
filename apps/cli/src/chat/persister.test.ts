import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { prepareOutputCapPlan } from '@relavium/llm';
import { noInstructions } from '../instructions/options.js';
import { DEFAULT_CHAT_MODEL } from './default-agent.js';
import type { PreEgressInfo, SessionStreamHandleEvent } from '@relavium/core';
import { reconstructSessionState, unwrapUntrusted } from '@relavium/core';
import type { StreamChunk } from '@relavium/llm';
import {
  createChatNameStore,
  createClient,
  createModelCatalogStore,
  createProviderStore,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  type DbClient,
  type SessionStore,
} from '@relavium/db';
import type { AgentSessionRecord, SessionContentPart, SessionMessage } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ResolvedChatConfig } from '../config/resolve.js';
import { authoredChatName } from './session-title.js';
import { buildDefaultChatAgent } from './default-agent.js';
import { createSessionPersister, makeCatalogIdResolver } from './persister.js';
import { buildChatSession, buildGovernorWiring, buildResumedChatSession } from './session-host.js';
import {
  scriptedProvider,
  scriptedResolver,
  stop,
  textTurn,
  unresolvedResolver,
} from './test-support.js';
import type { ProviderResolver } from '../engine/providers.js';

const EMPTY_CHAT: ResolvedChatConfig = {
  defaultMode: 'ask',
  defaultModeSource: 'fallback',
  defaultModel: undefined,
  defaultProvider: undefined,
  fsScope: undefined,
  maxTurns: undefined,
  maxMessages: undefined,
  autoCompact: undefined,
  compactThreshold: undefined,
  maxCostMicrocents: undefined,
  maxTokens: undefined,
  onExceed: undefined,
  strictCostCap: false,
  allowedCommands: undefined,
  allowedCommandGlobs: undefined,
  reasoningEffort: undefined,
};

const textOf = (content: readonly SessionContentPart[]): string =>
  content.map((part) => (part.type === 'text' ? part.text : '')).join('');

describe('createSessionPersister', () => {
  let client: DbClient;
  let store: SessionStore;
  beforeEach(() => {
    client = createClient(':memory:');
    runMigrations(client.db);
    store = createSessionStore(client.db);
  });
  afterEach(() => {
    client.sqlite.close();
    // Suite-level, not per-test. Several tests below spy `updateSession`/`recordSessionCost` into a throwing
    // SQLITE_BUSY stub; a test-local `vi.restoreAllMocks()` at the END of the test is skipped the moment an
    // assertion above it fails, and the stub then leaks into every later test in the file — turning one real
    // failure into a cascade whose reported causes are all fictional.
    vi.restoreAllMocks();
  });

  /**
   * Notes the bus's `onListenerError` sink reported during a test. Wiring the sink is not cosmetic: a persister
   * write that throws travels out of a `RunEventBus` subscriber, and with NO sink the bus deliberately
   * re-throws out-of-band (session-host.ts) — which vitest counts as an unhandled rejection and turns into a
   * non-zero exit even while every summary line says "passed". So the tests that provoke a write failure MUST
   * wire it, and asserting on what it reported also pins the #228 fail-loud path the atomicity fix leans on.
   */
  let listenerNotes: string[];
  beforeEach(() => {
    listenerNotes = [];
  });

  async function setup(
    providers: ProviderResolver,
    initialSequenceNumber?: number,
    mode: 'fresh' | 'adopt' = 'fresh',
    stopOnUnknownUsage = false,
  ) {
    let tick = Date.parse('2026-06-25T00:00:00.000Z');
    const now = () => tick++;
    let msgId = 0;
    const built = await buildChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: { ...EMPTY_CHAT, stopOnUnknownUsage },
      agentRef: undefined,
      cwd: '/workspace',
      projectConfigDir: undefined,
      now,
      uuid: () => 'sess-1',
      providers,
      onListenerError: (note: string) => listenerNotes.push(note),
    });
    const usageStore = createSessionUsageStore(client.db);
    const persister = createSessionPersister({
      usageStore,
      mode,
      attachUsageWriter: built.attachUsageWriter,
      governor: undefined,
      store,
      handle: built.handle,
      attachEffectTurnAllocator: built.attachEffectTurnAllocator,
      attachDurabilityProbe: built.attachDurabilityProbe,
      sessionId: built.sessionId,
      agent: built.agent,
      context: built.context,
      now,
      uuid: () => `msg-${msgId++}`,
      ...(initialSequenceNumber === undefined ? {} : { initialSequenceNumber }),
    });
    return { built, persister, store, usageStore };
  }

  it('binds explicit display to the actual persisted user identity for repeated prompts, with no canonical fallback', async () => {
    const { built, persister } = await setup(
      scriptedResolver([textTurn('first'), textTurn('second'), textTurn('third')]),
    );
    try {
      persister.start();
      built.session.start();
      expect(persister.hasSavedTurns).toBe(false);
      for (const display of ['first marker', '', undefined]) {
        persister.beginUserTurn('same expanded PRIVATE context', display);
        await built.session.sendMessage('same expanded PRIVATE context');
      }
      const users = store.loadMessages(built.sessionId).filter((row) => row.role === 'user');
      expect(users.map((row) => textOf(row.content))).toEqual(
        Array.from({ length: 3 }, () => 'same expanded PRIVATE context'),
      );
      expect(new Set(users.map((row) => row.id)).size).toBe(3);
      expect([
        ...store.loadUserDisplayTexts(
          built.sessionId,
          users.map((row) => row.sequenceNumber),
        ),
      ]).toEqual([
        [0, 'first marker'],
        [2, ''],
      ]);
      expect(persister.hasSavedTurns).toBe(true);
      expect(listenerNotes).toEqual([]);
    } finally {
      built.session.cancel();
      await built.whenHostSafeToClose();
      persister.close();
    }
  });

  it('retains typed worker evidence without persisting its live wrapper, title or reference', async () => {
    const { built, persister } = await setup(
      scriptedResolver([textTurn('report from LIVE_ID'), textTurn('received')]),
    );
    const scope = {
      audience: 'a'.repeat(32),
      reuse: 'live-parent',
      retention: 'local',
      export: 'omit',
    } as const;
    const excerpt = 'inert report';
    const frame = {
      source: 'worker-result',
      assignment: 'b'.repeat(32),
      revision: 1,
      scope,
      excerpt,
      clipped: false,
    } as const;
    const evidence = {
      type: 'session_evidence',
      purpose: 'automatic',
      version: 1,
      frames: [frame],
    } as const;
    const binding = {
      current: () => scope,
      inert: (text: string) => text.replaceAll('LIVE_ID', '[worker]'),
    };
    try {
      persister.start();
      built.session.start();
      const live = '[Delegated worker result] LIVE_ID ' + excerpt;
      persister.beginUserTurn(live, 'Worker result', binding, { ...evidence, frames: [frame] });
      await built.session.sendMessage(live);
      const first = store.loadFull(built.sessionId);
      expect(first?.messages.map((m) => m.content)).toEqual([
        [evidence],
        [
          {
            type: 'session_derivative',
            version: 1,
            purpose: 'answer',
            scope,
            body: 'report from [worker]',
          },
        ],
      ]);
      expect(first?.session.title).toBeUndefined();
      const typed = '[Delegated worker result] I typed';
      persister.beginUserTurn(
        typed,
        undefined,
        binding,
        undefined,
        undefined,
        authoredChatName([{ text: typed }]),
      );
      await built.session.sendMessage(typed);
      const saved = store.loadFull(built.sessionId);
      // The retained delivery fixed an ID seed. The later authored task supplies a display name only.
      expect(saved?.session.title).toBeUndefined();
      expect(
        createChatNameStore(client.db).read(built.sessionId, built.context.workingDir)?.title,
      ).toBe(typed);
      expect(saved?.messages[2]?.content).toEqual([
        { type: 'session_instruction', version: 1, instruction: typed },
      ]);
      expect(saved?.messages[3]?.content[0]).toMatchObject({
        type: 'session_derivative',
        body: 'received',
      });
      const rows = client.db.$client
        .prepare('SELECT * FROM session_messages WHERE session_id = ? ORDER BY sequence_number')
        .all(built.sessionId);
      expect(JSON.stringify(rows)).not.toContain('LIVE_ID');
      expect(rows[0]).toMatchObject({ content: null, user_display_text: 'Worker result' });
      expect(listenerNotes).toEqual([]);
    } finally {
      built.session.cancel();
      await built.whenHostSafeToClose();
      persister.close();
    }
  });

  it('persists a protected summary through the private binding while public consumers see the omission', async () => {
    const { built, persister } = await setup(
      scriptedResolver([textTurn('first'), textTurn('second'), textTurn('protected excerpt')]),
    );
    const live = built.liveEvidence;
    if (!live) throw new Error('Expected a live host.');
    const events: SessionStreamHandleEvent[] = [];
    const off = built.handle.subscribe((event) => events.push(event));
    try {
      persister.start();
      built.session.start();
      live.protectLaunch();
      const scope = live.current();
      if (!scope) throw new Error('Missing scope.');
      const input = {
        type: 'session_evidence' as const,
        version: 1 as const,
        purpose: 'automatic' as const,
        frames: [
          {
            source: 'worker-result' as const,
            assignment: 'a'.repeat(32),
            revision: 1,
            scope,
            excerpt: 'report',
            clipped: false,
          },
        ],
      };
      persister.beginUserTurn('first', undefined, live, input);
      await built.session.sendMessage('first', undefined, input);
      persister.beginUserTurn('second', undefined, live);
      await built.session.sendMessage('second');
      const result = await built.session.compact();
      expect(result).toMatchObject({
        kind: 'compacted',
        summary: '[Earlier evidence withheld. Do not assume its contents.]',
      });
      expect(JSON.stringify(events)).not.toContain('protected excerpt');
      expect(live.retainedSummary()).toBeUndefined();
      expect(store.loadMessages(built.sessionId).at(-1)?.content).toEqual([
        {
          type: 'session_derivative',
          version: 1,
          purpose: 'summary',
          scope,
          body: 'protected excerpt',
        },
      ]);
      expect(listenerNotes).toEqual([]);
    } finally {
      off();
      built.session.cancel();
      await built.whenHostSafeToClose();
      persister.close();
    }
  });

  it('binds an attachment to its instruction and combines all frame restrictions before the write', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('answer')]));
    const scope = {
      audience: 'a'.repeat(32),
      reuse: 'live-parent',
      retention: 'local',
      export: 'omit',
    } as const;
    const frame = {
      source: 'worker-result',
      assignment: 'c'.repeat(32),
      revision: 1,
      scope,
      excerpt: 'bounded',
      clipped: false,
    } as const;
    const stronger = { ...scope, export: 'refuse' } as const;
    const evidence = {
      type: 'session_evidence' as const,
      purpose: 'attachment' as const,
      version: 1 as const,
      instruction: 'Compare',
      frames: [frame, { ...frame, assignment: 'd'.repeat(32), scope: stronger }],
    };
    try {
      persister.start();
      built.session.start();
      persister.beginUserTurn(
        'combined wrapper',
        'Compare',
        { current: () => scope, inert: (value) => value },
        evidence,
        undefined,
        authoredChatName([{ text: 'Compare' }]),
      );
      await built.session.sendMessage('combined wrapper');
      const saved = store.loadFull(built.sessionId);
      expect(saved?.session.title).toBe('Compare');
      expect(saved?.messages[0]?.content).toEqual([evidence]);
      expect(saved?.messages[1]?.content[0]).toMatchObject({
        type: 'session_derivative',
        scope: stronger,
      });
      expect(listenerNotes).toEqual([]);
    } finally {
      built.session.cancel();
      await built.whenHostSafeToClose();
      persister.close();
    }
  });

  it('keeps reasoning live-only while durably recording the completed answer', async () => {
    const privateThinking = 'live reasoning sentinel';
    const { built, persister } = await setup(
      scriptedResolver([
        [
          { type: 'reasoning_delta', id: 'thinking-1', text: privateThinking },
          { type: 'text_delta', text: 'durable answer' },
          stop(),
        ],
      ]),
    );
    const observed: SessionStreamHandleEvent[] = [];
    const off = built.handle.subscribe((event) => observed.push(event));
    try {
      persister.start();
      built.session.start();
      persister.beginUserTurn('hello');
      await built.session.sendMessage('hello');
      expect(
        observed.some(
          (event) => event.type === 'agent:reasoning' && event.text === privateThinking,
        ),
      ).toBe(true);
      const loaded = store.loadMessages(built.sessionId);
      expect(store.loadSession(built.sessionId)).toBeDefined();
      expect(loaded.map((message) => textOf(message.content))).toEqual(['hello', 'durable answer']);
      expect(JSON.stringify(loaded)).not.toContain(privateThinking);
      expect(listenerNotes).toEqual([]);
    } finally {
      built.session.cancel();
      await built.whenHostSafeToClose();
      persister.close();
      off();
    }
  });

  it.each([6, 8, 12])(
    'retains the %i-row first pass separately from a deliberate short recovery',
    async (size) => {
      const rows = Array.from({ length: size }, (_, i) => 'item-' + String(i + 1));
      const cut = size === 6 ? 0 : size === 8 ? size / 2 : size;
      const initial = ['Checks', ...rows.slice(0, cut)].join('\n');
      const recovered = [...rows.slice(cut), 'Decision held'].join('\n');
      const sent = vi.fn();
      const { built, persister, store } = await setup(
        scriptedResolver(
          [
            [
              { type: 'text_delta', text: initial },
              {
                type: 'stop',
                stopReason: 'length',
                usage: { kind: 'complete', usage: { inputTokens: 12, outputTokens: 9 } },
              },
            ],
            textTurn(recovered),
          ],
          'anthropic',
          sent,
        ),
      );
      try {
        persister.start();
        built.session.start();
        for (const line of [
          'review',
          'Only missing items and verdict from existing evidence without tools',
        ]) {
          persister.beginUserTurn(line);
          await built.session.sendMessage(line);
          expect(sent).toHaveBeenCalledTimes(line === 'review' ? 1 : 2);
        }
        const messages = store.loadMessages(built.sessionId);
        expect(
          messages.filter((row) => row.role === 'assistant').map((row) => textOf(row.content)),
        ).toEqual([initial, recovered]);
        expect(messages.some((row) => row.role === 'tool')).toBe(false);
        const finishes: string[] = [];
        store.loadUserDisplayTexts(built.sessionId, [1, 3], (_, reason) => finishes.push(reason));
        expect(finishes).toEqual(['length', 'stop']);
        expect(store.loadSessionCosts(built.sessionId)).toMatchObject([{ callCount: 2 }]);
      } finally {
        built.session.cancel();
        await built.whenHostSafeToClose();
        persister.close();
      }
    },
  );

  it('stops on unknown usage and preserves the partial reply', async () => {
    const { built, persister, store } = await setup(
      scriptedResolver([
        [
          { type: 'text_delta', text: 'partial' },
          {
            type: 'stop',
            stopReason: 'length',
            usage: { kind: 'missing', reason: 'not_reported' },
          },
        ],
        textTurn('never'),
      ]),
      undefined,
      'fresh',
      true,
    );
    try {
      persister.start();
      built.session.start();
      for (const line of ['first', 'second']) {
        persister.beginUserTurn(line);
        await built.session.sendMessage(line);
      }
      expect(store.loadSessionCostBreakdown(built.sessionId).coverage.unknownCalls).toBe(1);
      expect(store.loadSessionCosts(built.sessionId)).toHaveLength(0);
      expect(store.loadMessages(built.sessionId)).toHaveLength(2);
      const reasons: string[] = [];
      store.loadUserDisplayTexts(built.sessionId, [0, 1], (_, reason) => reasons.push(reason));
      expect(reasons).toEqual(['length']);
    } finally {
      built.session.cancel();
      await built.whenHostSafeToClose();
      persister.close();
    }
  });

  it.each([true, false])(
    'shares worker uncertainty with the root under operator stop %s',
    async (enabled) => {
      const { built, persister, store } = await setup(
        scriptedResolver([textTurn('answer')]),
        undefined,
        'fresh',
        enabled,
      );
      try {
        persister.start();
        built.session.start();
        const usage = built.delegatedUsage;
        const owner = usage?.bindChild?.({ workerId: 'one', childRunId: 'worker-1' });
        if (!usage || !owner) throw Error('missing owner');
        const start = (model: string) =>
          usage.begin(
            { model, nodeId: 'reader', round: 0, chainAttempt: 1 },
            { owner, assignment: 1 },
          );
        const settled = await start('priced');
        await usage.record({
          nodeId: 'reader',
          model: 'priced',
          invocation: settled,
          attemptNumber: 1,
          inputTokens: 1,
          outputTokens: 1,
          costMicrocents: 1,
          priced: true,
        });
        await usage.disposition({
          nodeId: 'reader',
          model: 'priced',
          invocation: settled,
          disposition: {
            kind: 'incomplete',
            evidence: { kind: 'missing', reason: 'not_reported' },
          },
        });
        expect(usage.usageStop?.stopped() ?? false).toBe(false);
        const pending = await start('first');
        const sibling = await start('second');
        expect(usage.usageStop?.stopped() ?? false).toBe(false);
        await usage.disposition({
          nodeId: 'reader',
          model: 'first',
          invocation: pending,
          disposition: {
            kind: 'incomplete',
            evidence: { kind: 'missing', reason: 'not_reported' },
          },
        });
        await usage.record({
          nodeId: 'reader',
          model: 'second',
          invocation: sibling,
          attemptNumber: 1,
          inputTokens: 1,
          outputTokens: 2,
          costMicrocents: 17,
          priced: true,
        });
        expect(usage.usageStop?.stopped() ?? false).toBe(enabled);
        persister.beginUserTurn('next');
        await built.session.sendMessage('next');
        for (let n = 0; n < 2; n++) {
          const ledger = store.loadSessionCostBreakdown(built.sessionId);
          expect(ledger.coverage).toEqual({
            unverified: false,
            pendingInvocations: 0,
            unknownCalls: 1,
          });
          expect(store.loadMessages(built.sessionId)).toHaveLength(enabled ? 0 : 2);
          expect(ledger.totalCostMicrocents).toBeGreaterThanOrEqual(17);
        }
      } finally {
        built.session.cancel();
        await built.whenHostSafeToClose();
        persister.close();
      }
    },
  );
  it('publishes typed session usage events only after their native SQLite coverage ACK', async () => {
    const { built, persister } = await setup(
      scriptedResolver([
        [
          { type: 'text_delta', text: 'offline' },
          { type: 'stop', stopReason: 'stop', usage: { kind: 'missing', reason: 'not_reported' } },
        ],
      ]),
    );
    const observed: SessionStreamHandleEvent[] = [];
    const boundaries: { ordinal: number; disposition: string; pending: number; unknown: number }[] =
      [];
    const off = built.handle.subscribe((event) => {
      observed.push(event);
      if (event.type === 'cost:usage_pending' || event.type === 'cost:usage_disposition') {
        const durable = store.loadSessionCostBreakdown(built.sessionId).coverage;
        boundaries.push({
          ordinal: event.invocation.ordinal,
          disposition: event.type === 'cost:usage_pending' ? 'pending' : event.disposition.kind,
          pending: durable.pendingInvocations,
          unknown: durable.unknownCalls,
        });
        expect(event.usageCoverage).toEqual(durable);
      }
    });
    try {
      persister.start();
      built.session.start();
      persister.beginUserTurn('offline');
      await built.session.sendMessage('offline');
      built.session.cancel();
      await built.whenHostSafeToClose();
      expect(boundaries).toEqual([
        { ordinal: 1, disposition: 'pending', pending: 1, unknown: 0 },
        { ordinal: 1, disposition: 'incomplete', pending: 0, unknown: 1 },
      ]);
      expect(observed.map((event) => event.type)).not.toContain('cost:coverage_started');
      expect(observed.map((event) => event.type)).not.toContain('cost:attempt_settled');
      expect(store.loadSessionCostBreakdown(built.sessionId).coverage).toEqual({
        unverified: false,
        pendingInvocations: 0,
        unknownCalls: 1,
      });
      expect(store.loadSessionCosts(built.sessionId)).toEqual([]);
      expect(listenerNotes).toEqual([]);
    } finally {
      off();
      persister.close();
    }
  });

  it('retains the raw session receipt through cancellation and atomically refines late complete usage', async () => {
    let resolveRead!: (value: IteratorResult<StreamChunk>) => void;
    const read = new Promise<IteratorResult<StreamChunk>>((resolve) => {
      resolveRead = resolve;
    });
    let markEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const provider = {
      ...scriptedProvider([]),
      stream: () => ({
        [Symbol.asyncIterator]() {
          return this;
        },
        next: () => {
          markEntered();
          return read;
        },
        return: () => Promise.resolve({ done: true as const, value: undefined }),
      }),
    };
    const { built, persister, usageStore } = await setup({
      resolveProvider: () => provider,
      keyFor: () => 'offline',
    });
    persister.start();
    built.session.start();
    const turn = built.session.sendMessage('cancel with raw read pending');
    await entered;
    built.session.cancel();
    await turn;
    expect(usageStore.loadCoverage(built.sessionId)?.coverage).toEqual({
      unverified: false,
      pendingInvocations: 0,
      unknownCalls: 1,
    });
    let safe = false;
    const closed = built.whenHostSafeToClose().then(() => {
      safe = true;
    });
    await Promise.resolve();
    expect(safe).toBe(false);
    resolveRead({ done: false, value: stop() });
    await closed;
    expect(usageStore.loadCoverage(built.sessionId)?.coverage).toEqual({
      unverified: false,
      pendingInvocations: 0,
      unknownCalls: 0,
    });
    expect(store.loadSessionCosts(built.sessionId)).toMatchObject([{ callCount: 1 }]);
    expect(store.loadSession(built.sessionId)?.totalCostMicrocents).toBeGreaterThan(0);
    persister.close();
  });

  /** {@link setup} against a caller-supplied store — for a scenario that must not share a session row. */
  async function setupWith(
    target: SessionStore,
    providers: ProviderResolver,
    targetClient: DbClient,
  ) {
    let tick = Date.parse('2026-06-25T00:00:00.000Z');
    const now = () => tick++;
    let msgId = 0;
    const built = await buildChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      agentRef: undefined,
      cwd: '/workspace',
      projectConfigDir: undefined,
      now,
      uuid: () => 'sess-1',
      providers,
      onListenerError: (note: string) => listenerNotes.push(note),
    });
    const persister = createSessionPersister({
      usageStore: createSessionUsageStore(targetClient.db),
      mode: 'fresh',
      attachUsageWriter: built.attachUsageWriter,
      governor: undefined,
      store: target,
      handle: built.handle,
      attachEffectTurnAllocator: built.attachEffectTurnAllocator,
      attachDurabilityProbe: built.attachDurabilityProbe,
      sessionId: built.sessionId,
      agent: built.agent,
      context: built.context,
      now,
      uuid: () => `msg-${msgId++}`,
    });
    return { built, persister };
  }

  it('unknown uncapped usage is durable without manufacturing an actual model cost', async () => {
    const { built, persister, usageStore } = await setup(
      scriptedResolver([
        [
          { type: 'text_delta', text: 'useful' },
          { type: 'stop', stopReason: 'stop', usage: { kind: 'missing', reason: 'not_reported' } },
        ],
      ]),
    );
    persister.start();
    built.session.start();
    persister.beginUserTurn('question');
    await built.session.sendMessage('question');
    await built.whenHostSafeToClose();
    expect(usageStore.loadCoverage(built.sessionId)?.coverage).toEqual({
      unverified: false,
      pendingInvocations: 0,
      unknownCalls: 1,
    });
    expect(store.loadSession(built.sessionId)?.totalCostMicrocents).toBe(0);
    expect(store.loadSessionCosts(built.sessionId)).toEqual([]);
    persister.close();
    expect(usageStore.loadCoverage(built.sessionId)?.coverage.unknownCalls).toBe(1);
  });

  it('refuses uncapped provider egress when the pending transaction is rejected', async () => {
    const resolver = scriptedResolver([textTurn('must not run')]);
    const provider = resolver.resolveProvider('anthropic');
    if (provider === undefined) throw new Error('missing fixture provider');
    const stream = vi.spyOn(provider, 'stream');
    const { built, persister, usageStore } = await setup(resolver);
    persister.start();
    built.session.start();
    vi.spyOn(usageStore, 'beginInvocation').mockImplementation(() => {
      throw new Error('pending refused');
    });
    await built.session.sendMessage('question');
    expect(stream).not.toHaveBeenCalled();
    expect(persister.durabilityFailure?.message).toBe('pending refused');
    persister.close();
  });

  recordingCase(
    'records one failed durable turn while preserving the original failure latch',
    async () => {
      await verifyRecording(['persistence_failed'], async () => {
        const { built, persister } = await setup(scriptedResolver([textTurn('PRIVATE_REPLY')]));
        built.session.start();
        persister.start();
        const blocked = new Error('PRIVATE_DB_FAILURE');
        vi.spyOn(store, 'writeTurn').mockImplementationOnce(() => {
          throw blocked;
        });
        persister.beginUserTurn('PRIVATE_INPUT');
        await built.session.sendMessage('PRIVATE_INPUT');
        expect(persister.durabilityFailure).toBe(blocked);
        expect(listenerNotes).toHaveLength(1);
        expect(store.loadMessages('sess-1')).toHaveLength(0);
      });
    },
  );
  /* --- #228: a failed turn write must leave NOTHING, not half a turn --- */

  it('SELF-ATTACHES to a real governor, so a commitment reaches the db with no manual wiring', async () => {
    // The gap that let the original bug ship: every other test here either passes `governor: undefined` (so the
    // real writer runs but the attach does not) or hand-builds a fake writer (so the attach runs but the real
    // writer does not). Nothing crossed both at once — which is why `attachConservativeWriter` being wired at
    // one of five construction sites was caught by a manual audit rather than by the suite.
    //
    // This drives the REAL chain: a real `buildGovernorWiring`, a real admission, a real
    // `settleAtReservedEstimate`, and the persister's own self-attach — then asserts the money in the store.
    const { built, store } = await setup(scriptedResolver([textTurn('hi')]));
    const governor = buildGovernorWiring({
      ...EMPTY_CHAT,
      maxCostMicrocents: 10_000_000,
      onExceed: 'fail',
    });
    expect(governor).toBeDefined();
    const persister = createSessionPersister({
      usageStore: createSessionUsageStore(client.db),
      mode: 'fresh',
      attachUsageWriter: built.attachUsageWriter,
      governor, // NOT undefined — the whole point
      store,
      handle: built.handle,
      attachEffectTurnAllocator: built.attachEffectTurnAllocator,
      attachDurabilityProbe: built.attachDurabilityProbe,
      sessionId: built.sessionId,
      agent: built.agent,
      context: built.context,
      now: () => Date.parse('2026-06-25T00:00:00.000Z'),
      uuid: () => 'commit-1',
    });
    persister.start();

    const admission = await governor?.preEgress(
      requestInfo({ model: 'claude-haiku-4-5', maxTokens: 1000 }),
    );
    expect(admission).toBeDefined(); // pins that the emit path is reachable at all (a priced model)
    admission?.settleAtReservedEstimate();
    // The §2 barrier is what forces the durable write to have completed before the next admission.
    await governor?.preEgress(requestInfo({ model: 'claude-haiku-4-5', maxTokens: 1000 }));

    const total = store.loadSession(built.sessionId)?.totalConservativeMicrocents ?? 0;
    expect(total).toBeGreaterThan(0);
    expect(governor?.conservativeState().durabilityBroken).toBe(false); // it wrote, it did not reject
  });

  it('carries a conservative commitment through to history.db (ADR-0074 §4)', async () => {
    // The seam nothing crossed before: persister → store → the two columns. Every other test of this path drove
    // a FAKE writer, which is exactly how five unwired construction sites shipped green.
    const { persister, store } = await setup(scriptedResolver([textTurn('hi')]));
    persister.start();
    await persister.recordConservativeCommitment({
      model: 'claude-haiku-4-5',
      estimateMicrocents: 900,
    });

    expect(store.loadSession('sess-1')?.totalConservativeMicrocents).toBe(900);
    const row = store.loadSessionCosts('sess-1').find((r) => r.model === 'claude-haiku-4-5');
    expect(row?.conservativeMicrocents).toBe(900);
    // An ESTIMATE — the realized side is untouched, which is ADR-0070's invariant surviving ADR-0074.
    expect(store.loadSession('sess-1')?.totalCostMicrocents).toBe(0);
    expect(row?.costMicrocents).toBe(0);
    expect(row?.callCount).toBe(0);
  });

  it('writes a turn ATOMICALLY — a mid-turn failure persists neither message', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('hi'), textTurn('again')]));
    built.session.start();
    persister.start();
    // Fail the FIRST turn's write outright. Before the atomic write this was three auto-committed
    // statements, so the `user` row landed and the `assistant` row did not.
    const boom = Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
    const writeTurn = vi.spyOn(store, 'writeTurn').mockImplementationOnce(() => {
      throw boom;
    });
    persister.beginUserTurn('first');
    await built.session.sendMessage('first');
    expect(store.loadMessages('sess-1')).toHaveLength(0); // all of it, or none of it
    // …and the user was TOLD. A silently dropped turn is the other half of #228.
    expect(listenerNotes.join('\n')).toMatch(/database is locked/);

    // The session survives (that is the point of #228's other layers) and the NEXT turn must be clean —
    // this is where the old behaviour buried an orphan `user` row mid-transcript, which resume does not
    // roll back and which replays as two consecutive `user` messages a provider rejects.
    writeTurn.mockRestore();
    persister.beginUserTurn('second');
    await built.session.sendMessage('second');
    const roles = store.loadMessages('sess-1').map((m) => m.role);
    expect(roles).toEqual([]); // the failure latch prevents any subsequent egress
    // No gap: the surviving rows are contiguous from 0, because the failed turn advanced nothing.
    expect(store.loadMessages('sess-1').map((m) => m.sequenceNumber)).toEqual([]);
  });

  it('LATCHES a durable-write failure and stops the session spending (#W15-4)', async () => {
    // `RunEventBus` isolates listener errors by design, so a persister that could not write still let the turn
    // report success — and the conversation carried on above a transcript and a cost total that had fallen
    // behind. The failure is now latched and the host's pre-egress gate reads it.
    const { built } = await setup(scriptedResolver([textTurn('hi'), textTurn('again')]));
    const persister = createSessionPersister({
      usageStore: createSessionUsageStore(client.db),
      mode: 'fresh',
      attachUsageWriter: built.attachUsageWriter,
      governor: undefined,
      attachDurabilityProbe: built.attachDurabilityProbe, // the wiring under test
      store,
      handle: built.handle,
      attachEffectTurnAllocator: built.attachEffectTurnAllocator,
      sessionId: built.sessionId,
      agent: built.agent,
      context: built.context,
      now: () => Date.parse('2026-06-25T00:00:00.000Z'),
      uuid: () => 'msg-x',
    });
    built.session.start();
    persister.start();
    vi.spyOn(store, 'writeTurn').mockImplementationOnce(() => {
      throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
    });

    persister.beginUserTurn('first');
    await built.session.sendMessage('first');
    vi.restoreAllMocks();

    expect(persister.durabilityFailure?.message).toContain('database is locked');
    // …and the user was still TOLD: latching must not remove #228's notice.
    expect(listenerNotes.join('\n')).toMatch(/database is locked/);

    // No further egress, even though the store would now accept the write. A session whose record is already
    // lost must not spend more — that is the difference between degrading and pretending.
    const terminals: string[] = [];
    built.handle.subscribe((e) => {
      if (e.type === 'session:turn_completed' && e.error !== undefined)
        terminals.push(e.error.message);
    });
    persister.beginUserTurn('second');
    await built.session.sendMessage('second');

    expect(terminals.join('\n')).toMatch(/could not be reserved/);
    expect(store.loadMessages('sess-1')).toHaveLength(0); // and nothing new was written
    persister.close();
  });

  it('LATCHES a failed session:cancelled write, and still detaches the listener (CR-01)', async () => {
    // The one arm that still called the store bare. `RunEventBus` isolates a listener throw from the
    // producer, so a failing terminal write let the cancel path report success while the latch never set —
    // and the latch is what refuses the next egress. A session whose terminal row never landed would resume
    // believing it had ended cleanly.
    const { built } = await setup(scriptedResolver([textTurn('hi')]));
    const persister = createSessionPersister({
      usageStore: createSessionUsageStore(client.db),
      mode: 'fresh',
      attachUsageWriter: built.attachUsageWriter,
      governor: undefined,
      attachDurabilityProbe: built.attachDurabilityProbe,
      store,
      handle: built.handle,
      attachEffectTurnAllocator: built.attachEffectTurnAllocator,
      sessionId: built.sessionId,
      agent: built.agent,
      context: built.context,
      now: () => Date.parse('2026-06-25T00:00:00.000Z'),
      uuid: () => 'msg-x',
    });
    // Observe the DETACH directly by wrapping the unsubscribe the handle hands back. Nothing else can see
    // it: a second `cancel()` emits no event on an already-cancelled session, and `close()` calls the same
    // idempotent unsubscribe, so both of those pass whether or not the listener leaked.
    let unsubscribed = 0;
    const realSubscribe = built.handle.subscribe.bind(built.handle);
    vi.spyOn(built.handle, 'subscribe').mockImplementation((listener) => {
      const off = realSubscribe(listener);
      return () => {
        unsubscribed += 1;
        off();
      };
    });
    built.session.start();
    persister.start();
    const updateSpy = vi.spyOn(store, 'updateSession').mockImplementation(() => {
      throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
    });

    built.session.cancel();

    expect(persister.durabilityFailure?.message).toContain('database is locked');
    // …and the user was still told: latching must not remove the listener-error notice.
    expect(listenerNotes.join('\n')).toMatch(/database is locked/);

    // **The half that actually matters, asserted directly.** The self-detach is in a `finally`, so a throwing
    // write cannot jump over it and leave this persister attached to the bus. An earlier version of this test
    // asserted `close()` does not throw — which is true whether or not the listener leaked, because `close()`
    // calls the same idempotent unsubscribe. The real evidence is that a SUBSEQUENT event does not re-enter a
    // persister that cannot write, so `updateSession` is never called again. Deliberately WITHOUT `close()`.
    expect(updateSpy).toHaveBeenCalledTimes(1); // the failing write happened exactly once
    // THE assertion: the throw did not jump over the unsubscribe. Without the `finally` this is 0, and the
    // persister stays on the bus — so every later event re-enters one that cannot write.
    expect(unsubscribed).toBe(1);
  });

  it('does not let a failed cost write advance the in-memory total (#W15-4)', async () => {
    // `mutableSessionColumns` makes `recordSessionCost` the SINGLE writer of the durable total, so a total
    // advanced past a write that did not land can never be repaired by a later flush — and a resume then
    // restores a cap that has forgotten real spend.
    const { built, persister } = await setup(scriptedResolver([textTurn('hi')]));
    built.session.start();
    persister.start();
    const record = vi.spyOn(store, 'recordSessionCost').mockImplementation(() => {
      throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
    });

    persister.beginUserTurn('first');
    await expect(built.session.sendMessage('first')).rejects.toThrow('ledger');

    // The spy is asserted BEFORE the restore, because without it this test passes when no `cost:updated` was
    // emitted at all — which is the vacuous reading its earlier comment settled for rather than closed.
    expect(record).toHaveBeenCalled();
    expect(persister.durabilityFailure?.message).toContain('database is locked');
    vi.restoreAllMocks();
    expect(store.loadSession('sess-1')?.totalCostMicrocents).toBe(0);
    persister.close();
  });

  it('a FAILED turn contributes NO tokens to the session totals (the write LANDED; only the turn failed)', async () => {
    // The bug this pins was real and mine: the totals were assigned BEFORE `writeTurn`, so a failed write left
    // them advanced and the next turn's row claimed two turns' tokens for one visible exchange. No magic
    // numbers — a control run of ONE clean turn establishes what a turn is worth, and failed-then-clean must
    // match it exactly. `stop()`'s usage is fixed, so a leak shows up as double.
    const control = await setup(scriptedResolver([textTurn('hi')]));
    control.built.session.start();
    control.persister.start();
    control.persister.beginUserTurn('only');
    await control.built.session.sendMessage('only');
    const oneTurn = store.loadSession('sess-1');

    // A separate DB so the two scenarios cannot share a session row.
    const other = createClient(':memory:');
    runMigrations(other.db);
    const store2 = createSessionStore(other.db);
    try {
      const { built, persister } = await setupWith(
        store2,
        scriptedResolver([textTurn('hi'), textTurn('again')]),
        other,
      );
      built.session.start();
      persister.start();
      vi.spyOn(store2, 'writeTurn').mockImplementationOnce(() => {
        throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
      });
      persister.beginUserTurn('first');
      await built.session.sendMessage('first');
      vi.restoreAllMocks();
      persister.beginUserTurn('second');
      await built.session.sendMessage('second');

      const after = store2.loadSession('sess-1');
      expect(after?.totalInputTokens).toBe(0);
      expect(after?.totalOutputTokens).toBe(0);
      expect(oneTurn?.totalInputTokens).toBeGreaterThan(0);
      expect(store2.loadMessages('sess-1')).toEqual([]);
    } finally {
      other.sqlite.close();
    }
  });

  it('leaves the in-memory sequence untouched when a turn write fails (no phantom seq)', async () => {
    // `realMessageSeqs` is the ADR-0062 compaction boundary seed, so a phantom entry from a turn that never
    // landed shifts `realMessageSeqs[length - keptMessageCount - 1]` on every later /compact and /trim — a
    // silent kept-message loss (the "step-3 review data-loss trap" this file's own comment warns about).
    //
    // #W15-4 changed how this is observed. The compaction that used to expose it ran AFTER a recovery turn on
    // the same persister, and a latched durability failure now ends that session instead — which removes the
    // path the phantom could travel, but not the reason to pin the bookkeeping. What is asserted here is the
    // bookkeeping itself: nothing about the failed turn reached the store, and nothing in it was adopted.
    const { built, persister } = await setup(scriptedResolver([textTurn('hi')]));
    built.session.start();
    persister.start();
    vi.spyOn(store, 'writeTurn').mockImplementationOnce(() => {
      throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
    });
    persister.beginUserTurn('first');
    await built.session.sendMessage('first');
    vi.restoreAllMocks();

    expect(store.loadMessages('sess-1')).toHaveLength(0); // no rows, so no seq was consumed durably
    expect(store.loadSession('sess-1')?.title).toBeUndefined(); // the failed turn never titled the session
    // A FRESH persister over the same store re-seeds from the rows that exist — which is none, so the next
    // turn starts at 0 rather than at a phantom offset. This is the real recovery path now.
    const recovered = createSessionPersister({
      usageStore: createSessionUsageStore(client.db),
      mode: 'adopt',
      attachUsageWriter: built.attachUsageWriter,
      governor: undefined,
      store,
      handle: built.handle,
      attachEffectTurnAllocator: built.attachEffectTurnAllocator,
      attachDurabilityProbe: built.attachDurabilityProbe,
      sessionId: built.sessionId,
      agent: built.agent,
      context: built.context,
      now: () => Date.parse('2026-06-25T00:01:00.000Z'),
      uuid: () => 'msg-r',
    });
    persister.close();
    recovered.start();
    expect(store.loadMessages('sess-1')).toHaveLength(0);
    recovered.close();
  });

  it('a FAILED turn contributes NO tokens to the session totals', async () => {
    // The bug this pins was real and mine: the totals were assigned BEFORE `writeTurn`, so a failed write left
    // them advanced and the next turn's row claimed two turns' tokens for one visible exchange. No magic
    // numbers — a control run of ONE clean turn establishes what a turn is worth, and failed-then-clean must
    // match it exactly. `stop()`'s usage is fixed, so a leak shows up as double.
    const control = await setup(scriptedResolver([textTurn('hi')]));
    control.built.session.start();
    control.persister.start();
    control.persister.beginUserTurn('only');
    await control.built.session.sendMessage('only');
    const oneTurn = store.loadSession('sess-1');

    // A separate DB so the two scenarios cannot share a session row.
    const other = createClient(':memory:');
    runMigrations(other.db);
    const store2 = createSessionStore(other.db);
    try {
      const { built, persister } = await setupWith(
        store2,
        scriptedResolver([textTurn('hi'), textTurn('again')]),
        other,
      );
      built.session.start();
      persister.start();
      vi.spyOn(store2, 'writeTurn').mockImplementationOnce(() => {
        throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
      });
      persister.beginUserTurn('first');
      await built.session.sendMessage('first');
      vi.restoreAllMocks();
      persister.beginUserTurn('second');
      await built.session.sendMessage('second');

      const after = store2.loadSession('sess-1');
      expect(after?.totalInputTokens).toBe(0);
      expect(after?.totalOutputTokens).toBe(0);
      expect(oneTurn?.totalInputTokens).toBeGreaterThan(0);
      expect(store2.loadMessages('sess-1')).toEqual([]);
    } finally {
      other.sqlite.close();
    }
  });

  it('persists the session row eagerly on start (auto-persisted from the moment it starts)', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('hi')]));
    persister.start();
    const full = store.loadFull('sess-1');
    expect(full).toBeDefined();
    expect(full?.session.status).toBe('active');
    expect(full?.session.agentSlug).toBe('relavium-chat');
    // The full bound agent is frozen into agent_snapshot (for reproducible resume/export).
    expect(full?.session.agentSnapshot).toEqual(built.agent);
    expect(full?.messages).toHaveLength(0); // no turn yet
  });

  it('adopts an existing row on start instead of re-INSERTing (resume does not hit the UNIQUE pk)', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('hi')]), 5, 'adopt');
    // Simulate the prior process: the session row already exists in history.db before this resume starts.
    store.createSession({
      id: built.sessionId,
      agentSlug: built.agent.id,
      agentSnapshot: built.agent,
      context: built.context,
      status: 'ended',
      totalInputTokens: 7,
      totalOutputTokens: 11,
      totalCostMicrocents: 1300,
      totalConservativeMicrocents: 0,
      createdAt: '2026-06-24T00:00:00.000Z',
      updatedAt: '2026-06-24T00:00:00.000Z',
    });
    expect(() => persister.start()).not.toThrow(); // a re-INSERT would be a UNIQUE constraint failure
    const full = store.loadFull(built.sessionId);
    expect(full).toBeDefined();
    // The existing row is adopted untouched here — start() hydrates the persister's running totals from it
    // (not reset to the fresh record's 0), so the next turn flushes prior+new rather than just the delta.
    expect(full?.session.totalCostMicrocents).toBe(1300);
  });

  describe('a /models reseat is durable before its first completed turn', () => {
    const stored = (
      built: {
        sessionId: string;
        agent: AgentSessionRecord['agentSnapshot'];
        context: AgentSessionRecord['context'];
      },
      model: string,
    ): AgentSessionRecord => ({
      id: built.sessionId,
      agentSlug: built.agent?.id ?? 'chat',
      ...(built.agent === undefined ? {} : { agentSnapshot: { ...built.agent, model } }),
      context: built.context,
      status: 'ended',
      totalInputTokens: 7,
      totalOutputTokens: 11,
      totalCostMicrocents: 1300,
      totalConservativeMicrocents: 0,
      createdAt: '2026-06-24T00:00:00.000Z',
      updatedAt: '2026-06-24T00:00:00.000Z',
    });

    it('writes the switched model to the adopted row when it differs, keeping its totals and title', async () => {
      const { built, persister } = await setup(scriptedResolver([textTurn('hi')]), 5, 'adopt');
      store.createSession({ ...stored(built, 'a-model-the-person-left'), title: 'My chat' });
      persister.start();
      const after = store.loadFull(built.sessionId)?.session;
      expect(after?.agentSnapshot?.model).toBe(built.agent.model);
      expect(after?.title).toBe('My chat');
      expect(after?.totalCostMicrocents).toBe(1300);
      expect(after?.totalInputTokens).toBe(7);
      persister.close();
    });

    it('writes it when only the provider differs (the same model name under another provider)', async () => {
      const { built, persister } = await setup(scriptedResolver([textTurn('hi')]), 5, 'adopt');
      const row = stored(built, built.agent.model);
      store.createSession({
        ...row,
        ...(row.agentSnapshot === undefined
          ? {}
          : { agentSnapshot: { ...row.agentSnapshot, provider: 'openai' as const } }),
      });
      expect(built.agent.provider).not.toBe('openai');
      persister.start();
      expect(store.loadFull(built.sessionId)?.session.agentSnapshot?.provider).toBe(
        built.agent.provider,
      );
      persister.close();
    });

    it('leaves the row untouched on a plain resume (same model and provider)', async () => {
      const { built, persister } = await setup(scriptedResolver([textTurn('hi')]), 5, 'adopt');
      store.createSession(stored(built, built.agent.model));
      persister.start();
      expect(store.loadFull(built.sessionId)?.session.updatedAt).toBe('2026-06-24T00:00:00.000Z');
      expect(store.loadFull(built.sessionId)?.session.status).toBe('ended');
      persister.close();
    });

    // The Home's `/models` reseat is build-first: the NEW persister adopts the row (naming the new model) and only then is
    // the old session torn down, whose persister handles `session:cancelled`. The old persister used to write its own
    // (old) model and `ended` back, undoing the adopt write. These two tests drive that order against the real store; the
    // adopt write itself is simulated by writing the row the new persister writes.
    it('does not put the old model back when the old session ends after a build-first reseat (the Home order)', async () => {
      const { built, persister } = await setup(scriptedResolver([textTurn('hi')]));
      persister.start();
      built.session.start();
      const row = store.loadFull(built.sessionId)?.session;
      expect(row?.agentSnapshot?.model).toBe(built.agent.model);
      // What the new persister's adopt write leaves on the row: the switched model, still active.
      store.updateSession({
        ...(row as AgentSessionRecord),
        agentSnapshot: { ...built.agent, model: 'the-model-the-person-switched-to' },
        status: 'active',
      });
      built.session.cancel(); // the old session's teardown: its persister handles `session:cancelled`
      const after = store.loadFull(built.sessionId)?.session;
      expect(after?.agentSnapshot?.model).toBe('the-model-the-person-switched-to');
      expect(after?.status).toBe('active');
    });

    // A failed read is not "not superseded": writing blind could put the old model and `ended` back over a reseated
    // row, so the terminal write is skipped (a stale `active` row is the cost) and the failure is surfaced and latched
    // like any failed durable write instead of vanishing.
    it('skips the terminal write and surfaces the failure when the reseat check cannot read the row', async () => {
      const { built, persister } = await setup(scriptedResolver([textTurn('hi')]));
      persister.start();
      built.session.start();
      const row = store.loadFull(built.sessionId)?.session;
      store.updateSession({
        ...(row as AgentSessionRecord),
        agentSnapshot: { ...built.agent, model: 'the-model-the-person-switched-to' },
        status: 'active',
      });
      const update = vi.spyOn(store, 'updateSession');
      const load = vi.spyOn(store, 'loadSession').mockImplementation(() => {
        throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
      });
      built.session.cancel();
      expect(load, 'the reseat check really tried to read the row').toHaveBeenCalled();
      expect(update, 'no blind terminal write over the reseated row').not.toHaveBeenCalled();
      expect(persister.durabilityFailure?.message).toContain('database is locked');
      expect(listenerNotes.join('\n')).toMatch(/database is locked/);
      load.mockRestore();
      const after = store.loadFull(built.sessionId)?.session;
      expect(after?.agentSnapshot?.model).toBe('the-model-the-person-switched-to');
      expect(after?.status).toBe('active');
    });

    it('still writes the terminal row when the row is simply not found (not a read failure)', async () => {
      const { built, persister } = await setup(scriptedResolver([textTurn('hi')]));
      persister.start();
      built.session.start();
      const update = vi.spyOn(store, 'updateSession');
      vi.spyOn(store, 'loadSession').mockReturnValue(undefined);
      built.session.cancel();
      expect(update).toHaveBeenCalledOnce();
      expect(update.mock.calls[0]?.[0].status).toBe('ended');
      expect(persister.durabilityFailure).toBeUndefined();
    });

    it('still marks the session ended when the row names its own model (the standalone teardown-first order)', async () => {
      const { built, persister } = await setup(scriptedResolver([textTurn('hi')]));
      persister.start();
      built.session.start();
      built.session.cancel();
      const after = store.loadFull(built.sessionId)?.session;
      expect(after?.status).toBe('ended');
      expect(after?.agentSnapshot?.model).toBe(built.agent.model);
    });

    it('refuses adoption if the new binding could not be published', async () => {
      const { built, persister } = await setup(scriptedResolver([textTurn('hi')]), 5, 'adopt');
      store.createSession(stored(built, 'a-model-the-person-left'));
      vi.spyOn(store, 'updateSession').mockImplementation(() => {
        throw new Error('SQLITE_BUSY');
      });
      expect(() => persister.start()).toThrow('SQLITE_BUSY');
      expect(store.loadSession(built.sessionId)?.agentSnapshot?.model).toBe(
        'a-model-the-person-left',
      );
      persister.close();
    });
  });

  it('a resumed session keeps the workflow path `chat export` recorded through a completed turn', async () => {
    // The live effect of the persister's row carrying no `exportedWorkflowPath`: export, resume, complete a turn.
    const { built, persister } = await setup(scriptedResolver([textTurn('go')]), 5, 'adopt');
    store.createSession({
      id: built.sessionId,
      agentSlug: built.agent.id,
      agentSnapshot: built.agent,
      context: built.context,
      status: 'exported',
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCostMicrocents: 0,
      totalConservativeMicrocents: 0,
      exportedWorkflowPath: 'flows/chat.relavium.yaml',
      createdAt: '2026-06-24T00:00:00.000Z',
      updatedAt: '2026-06-24T00:00:00.000Z',
    });
    persister.start();
    built.session.start();
    persister.beginUserTurn('go');
    await built.session.sendMessage('go');
    const row = store.loadFull(built.sessionId)?.session;
    expect(row?.status, 'the turn flush really rewrote the row').toBe('active');
    expect(row?.exportedWorkflowPath).toBe('flows/chat.relavium.yaml');
  });

  it('resumed persister folds new-turn tokens ON TOP of the adopted row totals, not from zero', async () => {
    // Simulate 2.N resume: a row with prior totals already exists; start() adopts it and hydrates the totals.
    const { built, persister } = await setup(scriptedResolver([textTurn('go')]), 5, 'adopt');
    store.createSession({
      id: built.sessionId,
      agentSlug: built.agent.id,
      agentSnapshot: built.agent,
      context: { ...built.context, variables: { old: 'historical-marker' } },
      status: 'ended',
      totalInputTokens: 100,
      totalOutputTokens: 50,
      totalCostMicrocents: 1300,
      totalConservativeMicrocents: 0,
      createdAt: '2026-06-24T00:00:00.000Z',
      updatedAt: '2026-06-24T00:00:00.000Z',
    });
    persister.start();
    built.session.start();
    persister.beginUserTurn('go');
    await built.session.sendMessage('go');

    const full = store.loadFull(built.sessionId);
    // The scripted turn adds {input:10, output:5}; hydrated 100/50 ⇒ 110/55, NOT 10/5 (the un-hydrated regression).
    expect(full?.session.totalInputTokens).toBe(110);
    expect(full?.session.totalOutputTokens).toBe(55);
    expect(full?.session.context.variables).toEqual({ old: 'historical-marker' });
    expect(built.context.variables).toBeUndefined();
  });

  it('resumed persister carries the adopted-row cost through a zero-egress turn (no cost:updated ⇒ it survives)', async () => {
    // A turn with no provider egress emits NO cost:updated, so the cost flush relies entirely on the hydrated
    // total. unresolvedResolver fails the turn `internal` before any egress; the prior row cost (1300) must
    // survive — without start()'s hydration the unconditional flush would reset it to 0.
    const { built, persister } = await setup(unresolvedResolver(), 5, 'adopt');
    store.createSession({
      id: built.sessionId,
      agentSlug: built.agent.id,
      agentSnapshot: built.agent,
      context: built.context,
      status: 'ended',
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCostMicrocents: 1300,
      totalConservativeMicrocents: 0,
      createdAt: '2026-06-24T00:00:00.000Z',
      updatedAt: '2026-06-24T00:00:00.000Z',
    });
    persister.start();
    built.session.start();
    persister.beginUserTurn('go');
    await built.session.sendMessage('go'); // fails internal — no provider egress, so no cost:updated fires

    const full = store.loadFull(built.sessionId);
    expect(full?.session.totalCostMicrocents).toBe(1300); // the hydrated cost survived (would be 0 without it)
  });

  it('persists a completed turn as a user + text-only assistant pair, and folds the token totals', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('hi there')]));
    persister.start();
    built.session.start();
    persister.beginUserTurn('hello');
    await built.session.sendMessage('hello');

    const full = store.loadFull('sess-1');
    expect(full?.messages).toHaveLength(2);
    expect(full?.messages[0]?.role).toBe('user');
    expect(textOf(full?.messages[0]?.content ?? [])).toBe('hello');
    expect(full?.messages[1]?.role).toBe('assistant');
    expect(textOf(full?.messages[1]?.content ?? [])).toBe('hi there');
    // sequenceNumber is monotonic 0,1 across the turn.
    expect(full?.messages.map((m) => m.sequenceNumber)).toEqual([0, 1]);
    // The scripted stop reports usage {input:10, output:5}; the persister folds it into the session totals.
    expect(full?.session.totalInputTokens).toBe(10);
    expect(full?.session.totalOutputTokens).toBe(5);
  });

  it('attributes the assistant + session rows to the producing model’s catalog id (ADR-0059)', async () => {
    // Seed the default model into the catalog so the resolver maps its STRING → the FK-target UUID; the assistant
    // row (from cost:updated.model) + the session row (the bound model) both carry that id, the user row none.
    const provider = createProviderStore(client.db, { uuid: () => 'p-1', now: () => 0 }).upsert({
      name: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: 'https://api.anthropic.com',
    });
    const catalog = createModelCatalogStore(client.db, { uuid: () => 'm-1', now: () => 0 });
    catalog.upsert({
      providerId: provider.id,
      // The producing model is the zero-config chat agent's: the starter table's Anthropic entry (Haiku 5.5).
      modelId: DEFAULT_CHAT_MODEL,
      displayName: 'Default chat model',
      contextWindowTokens: 200_000,
      maxOutputTokens: 8_192,
    });
    const sonnetId = catalog.catalogIdByModelId(DEFAULT_CHAT_MODEL);
    expect(sonnetId).toBeDefined();

    let tick = Date.parse('2026-06-25T00:00:00.000Z');
    const now = (): number => tick++;
    let msgId = 0;
    const built = await buildChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      agentRef: undefined,
      cwd: '/workspace',
      projectConfigDir: undefined,
      now,
      uuid: () => 'sess-attr',
      providers: scriptedResolver([textTurn('hi there')]),
    });
    const persister = createSessionPersister({
      usageStore: createSessionUsageStore(client.db),
      mode: 'fresh',
      attachUsageWriter: built.attachUsageWriter,
      governor: undefined,
      store,
      handle: built.handle,
      attachEffectTurnAllocator: built.attachEffectTurnAllocator,
      attachDurabilityProbe: built.attachDurabilityProbe,
      sessionId: built.sessionId,
      agent: built.agent,
      context: built.context,
      now,
      uuid: () => `attr-${msgId++}`,
      resolveModelCatalogId: makeCatalogIdResolver(client.db, { uuid: () => 'unused', now }),
    });
    persister.start();
    built.session.start();
    persister.beginUserTurn('hello');
    await built.session.sendMessage('hello');

    const full = store.loadFull('sess-attr');
    expect(full?.messages[0]?.role).toBe('user');
    expect(full?.messages[0]?.modelId).toBeUndefined(); // user text has no producing model
    expect(full?.messages[1]?.role).toBe('assistant');
    expect(full?.messages[1]?.modelId).toBe(sonnetId); // the resolved catalog id of the producing model
    expect(full?.session.modelId).toBe(sonnetId); // the session's coarse primary
  });

  it('leaves modelId NULL with no resolver — an uncataloged model degrades to the unknown bucket (ADR-0059)', async () => {
    // No `resolveModelCatalogId` wired ⇒ every attribution column stays NULL (the safe default), and the FK is
    // never violated by writing a raw model string.
    const { built, persister } = await setup(scriptedResolver([textTurn('hi there')]));
    persister.start();
    built.session.start();
    persister.beginUserTurn('hello');
    await built.session.sendMessage('hello');

    const full = store.loadFull('sess-1');
    expect(full?.messages[1]?.role).toBe('assistant');
    expect(full?.messages[1]?.modelId).toBeUndefined(); // no resolver ⇒ NULL, never the raw model string
    expect(full?.session.modelId).toBeUndefined();
  });

  it('derives the session title from the FIRST user message, and a later message does not overwrite it', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('a'), textTurn('b')]));
    persister.start();
    built.session.start();
    persister.beginUserTurn(
      'Plan the launch for next week',
      undefined,
      undefined,
      undefined,
      undefined,
      authoredChatName([{ text: 'Plan the launch for next week' }]),
    );
    await built.session.sendMessage('Plan the launch for next week');
    persister.beginUserTurn(
      'and a follow-up question',
      undefined,
      undefined,
      undefined,
      undefined,
      authoredChatName([{ text: 'and a follow-up question' }]),
    );
    await built.session.sendMessage('and a follow-up question');

    // The title is the (trimmed, ~40-char) FIRST message — the second turn must not re-title the session.
    expect(store.loadFull('sess-1')?.session.title).toBe('Plan the launch for next week');
  });

  it('persists an explicit empty terminal when a successful turn produces no assistant text', async () => {
    // A turn that emits only a stop chunk still persists an explicit empty terminal. The in-memory
    // projection retains only its user, while durable completion survives resume and boundary mapping.
    const { built, persister } = await setup(scriptedResolver([[stop('stop')]]));
    persister.start();
    built.session.start();
    persister.beginUserTurn('hello');
    await built.session.sendMessage('hello');

    const full = store.loadFull('sess-1');
    expect(full?.messages).toHaveLength(2);
    expect(full?.messages[1]?.content).toEqual([{ type: 'text', text: '' }]);
    if (full !== undefined)
      expect(reconstructSessionState(full.session, full.messages).turnCount).toBe(1);
    expect(full?.messages[0]?.role).toBe('user');
    // The turn still engaged the provider, so its usage folds into the totals even with no text.
    expect(full?.session.totalInputTokens).toBe(10);
  });

  it('stores the post-tool answer as the assistant text, dropping a pre-tool preamble (mirrors result.text)', async () => {
    // A turn that streams a preamble, then calls a tool, then (turn 2) streams the final answer. The engine
    // keeps only the final result.text, so the persister must reset its accumulator on the tool call.
    const preToolTurn: StreamChunk[] = [
      { type: 'text_delta', text: 'let me check… ' },
      { type: 'tool_call_start', id: 'c1', name: 'read_file' },
      { type: 'tool_call_end', id: 'c1' },
      stop('tool_use'),
    ];
    const { built, persister } = await setup(
      scriptedResolver([preToolTurn, textTurn('the answer')]),
    );
    persister.start();
    built.session.start();
    persister.beginUserTurn('go');
    await built.session.sendMessage('go');

    const full = store.loadFull('sess-1');
    expect(full?.messages).toHaveLength(4);
    expect(full?.messages[1]?.content[0]).toMatchObject({
      type: 'tool_call',
      name: 'read_file',
      id: 'session-tool:1:0',
    });
    expect(full?.messages[2]?.content[0]).toMatchObject({ type: 'tool_result', outcome: 'error' });
    expect(textOf(full?.messages[3]?.content ?? [])).toBe('the answer'); // NOT "let me check… the answer"
  });

  it('persists nothing for a failed turn (the engine rolls its user message back)', async () => {
    const { built, persister } = await setup(unresolvedResolver()); // every turn fails `internal`
    persister.start();
    built.session.start();
    persister.beginUserTurn('hello');
    await built.session.sendMessage('hello');

    const full = store.loadFull('sess-1');
    expect(full?.messages).toHaveLength(0); // an error turn keeps the transcript to completed exchanges
    expect(full?.session.status).toBe('active');
  });

  it('persists NO messages for a mid-turn ABORTED turn (EA7), then the next turn persists cleanly', async () => {
    // An aborted turn (stopReason:'aborted', error:undefined — ADR-0057) is rolled back by the engine just
    // like an error turn, so the persister must NOT write its rows: gating only on `error === undefined`
    // would orphan the user message in history.db (no in-memory counterpart on chat-resume).
    const { built, persister } = await setup(scriptedResolver([textTurn('kept-reply')]));
    persister.start();
    built.session.start();
    persister.beginUserTurn(
      'abort me',
      undefined,
      undefined,
      undefined,
      undefined,
      authoredChatName([{ text: 'abort me' }]),
    );
    const p = built.session.sendMessage('abort me');
    built.session.abort(); // mid-turn abort (pre-egress → the turn settles 'aborted', no provider script used)
    await p;
    expect(store.loadFull('sess-1')?.messages).toHaveLength(0); // the aborted turn left no rows

    // pendingUserText was reset by the aborted turn, so the next successful turn persists cleanly.
    persister.beginUserTurn(
      'kept',
      undefined,
      undefined,
      undefined,
      undefined,
      authoredChatName([{ text: 'kept' }]),
    );
    await built.session.sendMessage('kept');
    const full = store.loadFull('sess-1');
    expect(full?.messages).toHaveLength(2); // ONLY the kept turn's user + assistant
    expect(textOf(full?.messages[0]?.content ?? [])).toBe('kept'); // user
    expect(textOf(full?.messages[1]?.content ?? [])).toBe('kept-reply'); // assistant (the first script)
    // The title is derived from the first COMPLETED exchange, never the aborted prompt ('abort me') whose rows
    // were rolled back — so a session's label always has a transcript behind it.
    expect(full?.session.title).toBe('kept');
  });

  describe('a RETAINED interrupted turn (ADR-0119)', () => {
    const toolThenFailure = (): StreamChunk[][] => [
      [
        { type: 'tool_call_start', id: 'c1', name: 'read_file' },
        { type: 'tool_call_end', id: 'c1' },
        stop('tool_use'),
      ],
      [
        {
          type: 'error',
          error: { kind: 'auth', retryable: false, provider: 'anthropic', message: 'refused' },
        },
      ],
    ];

    it('writes the user message, the content-free tool structure and ONE interruption row, atomically', async () => {
      const { built, persister } = await setup(scriptedResolver(toolThenFailure()));
      persister.start();
      built.session.start();
      const receipt = { saved: false };
      persister.beginUserTurn('read it', 'read it (display)', undefined, undefined, receipt);
      await built.session.sendMessage('read it');

      expect(receipt).toMatchObject({
        saved: true,
        earlier: false,
        sessionId: 'sess-1',
      });
      expect(receipt).toHaveProperty('sequenceNumber');
      const full = store.loadFull('sess-1');
      expect(full?.messages.map((message) => message.role)).toEqual([
        'user',
        'assistant',
        'tool',
        'system',
      ]);
      const terminal = full?.messages[3];
      expect(terminal?.content).toEqual([]);
      expect(terminal?.interruption).toMatchObject({ reason: 'failed' });
      expect(terminal?.interruption?.code).toBeDefined();
      expect(terminal?.modelId).toBeUndefined();
      // The exchange now exists, so its real usage accumulates into the session; the display text landed with it.
      expect(full?.session.totalInputTokens).toBeGreaterThan(0);
      expect([...store.loadUserDisplayTexts('sess-1', [0])]).toEqual([[0, 'read it (display)']]);
      expect(persister.hasSavedTurns).toBe(true);
      expect(listenerNotes).toEqual([]);
    });

    it('reconstructs as a counted turn whose span carries the interruption', async () => {
      const { built, persister } = await setup(scriptedResolver(toolThenFailure()));
      persister.start();
      built.session.start();
      persister.beginUserTurn('read it');
      await built.session.sendMessage('read it');
      const full = store.loadFull('sess-1');
      if (full === undefined) throw new Error('missing session');
      const state = reconstructSessionState(full.session, full.messages);
      expect(state.turnCount).toBe(1);
      expect(state.messages).toEqual([
        { role: 'user', content: [{ type: 'text', text: 'read it' }] },
      ]);
      expect(state.completedTurnSpans).toHaveLength(1);
      expect(state.completedTurnSpans[0]).toMatchObject({
        start: 0,
        end: 1,
        interruption: { reason: 'failed' },
      });
    });

    it('LATCHES a failed interrupted-turn write: nothing is written, the failure is latched and the user is told', async () => {
      const { built, persister } = await setup(scriptedResolver(toolThenFailure()));
      persister.start();
      built.session.start();
      const boom = Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
      vi.spyOn(store, 'writeTurn').mockImplementationOnce(() => {
        throw boom;
      });
      const receipt = { saved: false };
      persister.beginUserTurn('read it', 'read it (display)', undefined, undefined, receipt);
      await built.session.sendMessage('read it');
      // All of the turn or none of it: not the user row, not the call/result pairs, not the interruption row, and
      // not the display text that would have ridden the same transaction.
      expect(store.loadMessages('sess-1')).toHaveLength(0);
      expect([...store.loadUserDisplayTexts('sess-1', [0])]).toEqual([]);
      expect(receipt).toEqual({ saved: false, earlier: false });
      expect(persister.durabilityFailure).toBe(boom);
      expect(listenerNotes.join('\n')).toMatch(/database is locked/);
      expect(persister.hasSavedTurns).toBe(false);
    });

    it('persists an abort that landed after a provider engaged', async () => {
      const { built, persister } = await setup(
        scriptedResolver([
          [
            { type: 'tool_call_start', id: 'c1', name: 'read_file' },
            { type: 'tool_call_end', id: 'c1' },
            stop('tool_use'),
          ],
          textTurn('never streamed to completion'),
        ]),
      );
      persister.start();
      built.session.start();
      const unsubscribe = built.handle.subscribe((event) => {
        if (event.type === 'agent:tool_result') built.session.abort();
      });
      persister.beginUserTurn('stop me');
      await built.session.sendMessage('stop me');
      unsubscribe();
      const full = store.loadFull('sess-1');
      expect(full?.messages.map((message) => message.role)).toEqual([
        'user',
        'assistant',
        'tool',
        'system',
      ]);
      expect(full?.messages.at(-1)?.interruption).toEqual({ reason: 'aborted' });
    });

    it.each([
      [
        'an abort stop paired with a failed interruption',
        { stopReason: 'aborted', interruption: { reason: 'failed', code: 'internal' } },
      ],
      [
        'a failure naming another code than the error',
        {
          stopReason: 'error',
          error: { code: 'tool_failed', message: 'x', retryable: false },
          interruption: { reason: 'failed', code: 'internal' },
        },
      ],
      [
        'an interruption on a normal stop',
        { stopReason: 'stop', interruption: { reason: 'aborted' } },
      ],
    ] as const)(
      'fails closed instead of writing an interruption row its event contradicts (%s)',
      async (_name, shape) => {
        const { built, persister } = await setup(scriptedResolver([]));
        persister.start();
        built.session.start();
        persister.beginUserTurn('a request');
        // A synthetic completion event through the host's own sink: the bus validates the schema, which cannot carry
        // the cross-field rule, so the persister is the check that stands between the event and the database.
        built.emitSessionEvent({
          type: 'session:turn_completed',
          tokensUsed: { input: 1, output: 1 },
          ...shape,
        } as never);
        expect(store.loadMessages('sess-1')).toHaveLength(0);
        expect(persister.durabilityFailure?.message).toMatch(/contradicts/u);
        expect(listenerNotes.join('\n')).toMatch(/contradicts/u);
      },
    );

    it('rolls the whole turn back when the transaction fails on its LAST row (a real database failure, not a mocked store)', async () => {
      const { built, persister } = await setup(scriptedResolver(toolThenFailure()));
      persister.start();
      built.session.start();
      const realWriteTurn = store.writeTurn.bind(store);
      // Give the interruption row the user row's sequence number: the user, call and result rows insert fine and the
      // LAST insert violates the (session, sequence) uniqueness, so only a real transaction rollback leaves nothing.
      vi.spyOn(store, 'writeTurn').mockImplementationOnce((input) =>
        realWriteTurn({
          ...input,
          messages: input.messages.map((entry, index, all) =>
            index === all.length - 1
              ? { ...entry, message: { ...entry.message, sequenceNumber: 0 } }
              : entry,
          ),
        }),
      );
      persister.beginUserTurn('read it');
      await built.session.sendMessage('read it');
      expect(store.loadMessages('sess-1')).toHaveLength(0);
      expect(persister.durabilityFailure).toBeInstanceOf(Error);
      expect(persister.hasSavedTurns).toBe(false);
    });

    it('stores no partial answer text for an aborted turn', async () => {
      const { built, persister } = await setup(
        scriptedResolver([textTurn('PARTIAL-VISIBLE-ANSWER and more words')]),
      );
      persister.start();
      built.session.start();
      const unsubscribe = built.handle.subscribe((event) => {
        if (event.type === 'agent:token') built.session.abort();
      });
      persister.beginUserTurn('stop while you talk');
      await built.session.sendMessage('stop while you talk');
      unsubscribe();
      const rows = store.loadMessages('sess-1');
      expect(rows.map((row) => row.role)).toEqual(['user', 'system']);
      expect(rows[1]?.interruption).toEqual({ reason: 'aborted' });
      expect(JSON.stringify(rows)).not.toContain('PARTIAL-VISIBLE-ANSWER');
    });

    it('counts an interrupted-only session as having saved turns when it is adopted', async () => {
      const first = await setup(scriptedResolver(toolThenFailure()));
      first.persister.start();
      first.built.session.start();
      first.persister.beginUserTurn('read it');
      await first.built.session.sendMessage('read it');
      first.persister.close();
      const adopted = await setup(scriptedResolver([]), undefined, 'adopt');
      adopted.persister.start();
      expect(adopted.persister.hasSavedTurns).toBe(true);
      adopted.persister.close();
    });

    it('maps a trim boundary over an interrupted turn: the retained suffix keeps it, a resume sees it', async () => {
      const { built, persister } = await setup(
        scriptedResolver([textTurn('r1'), ...toolThenFailure(), textTurn('r3')]),
      );
      persister.start();
      built.session.start();
      for (const text of ['q1', 'q2 interrupted', 'q3']) {
        persister.beginUserTurn(text);
        await built.session.sendMessage(text);
      }
      // 5 in-memory messages (q1 a1 q2 q3 a3): keeping 3 keeps q2's turn and q3's, and drops q1's.
      expect(built.session.trimHistory(3)).toMatchObject({ kind: 'trimmed' });
      const messages = store.loadMessages('sess-1');
      const marker = messages.find((message) => message.compaction !== undefined);
      const q1Terminal = messages.find(
        (message) => message.role === 'assistant' && message.content[0]?.type === 'text',
      );
      expect(marker?.compaction?.droppedThroughSequence).toBe(q1Terminal?.sequenceNumber);
      const state = reconstructSessionState(
        store.loadFull('sess-1')?.session as AgentSessionRecord,
        messages,
      );
      expect(state.messages.map((message) => message.content[0])).toEqual([
        { type: 'text', text: 'q2 interrupted' },
        { type: 'text', text: 'q3' },
        { type: 'text', text: 'r3' },
      ]);
      expect(state.completedTurnSpans.map((span) => span.interruption?.reason)).toEqual([
        'failed',
        undefined,
      ]);
    });

    it('maps a later compaction boundary over the interruption row as a turn slot', async () => {
      const { built, persister } = await setup(
        scriptedResolver([
          textTurn('r1'),
          ...toolThenFailure(),
          textTurn('r3'),
          textTurn('SUMMARY'),
        ]),
      );
      persister.start();
      built.session.start();
      persister.beginUserTurn('q1');
      await built.session.sendMessage('q1');
      persister.beginUserTurn('q2 interrupted');
      await built.session.sendMessage('q2 interrupted');
      persister.beginUserTurn('q3');
      await built.session.sendMessage('q3');
      expect((await built.session.compact('manual')).kind).toBe('compacted');
      const messages = store.loadMessages('sess-1');
      const marker = messages.find((message) => message.compaction !== undefined);
      // q3 is kept; the boundary sits at q2's interruption row (sequence 5), not at a "real message".
      const interruptionRow = messages.find((message) => message.interruption !== undefined);
      expect(marker?.compaction?.droppedThroughSequence).toBe(interruptionRow?.sequenceNumber);
      // A resume sees only q3's exchange past the boundary.
      const reconstructed = reconstructSessionState(
        store.loadFull('sess-1')?.session as AgentSessionRecord,
        messages,
      );
      expect(reconstructed.messages.map((message) => message.content[0])).toEqual([
        { type: 'text', text: 'q3' },
        { type: 'text', text: 'r3' },
      ]);
    });
  });

  it('marks the session ended on cancel (its sole terminal), leaving it resumable', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('hi')]));
    persister.start();
    built.session.start();
    built.session.cancel();
    expect(store.loadFull('sess-1')?.session.status).toBe('ended');
  });

  it('produces a transcript reconstructSessionState round-trips into a resumable state', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('hi there')]));
    persister.start();
    built.session.start();
    persister.beginUserTurn('hello');
    await built.session.sendMessage('hello');

    const full = store.loadFull('sess-1');
    expect(full).toBeDefined();
    const state = reconstructSessionState(full!.session, full!.messages);
    // The text-only user+assistant pair reconstructs; one completed turn ⇒ turnCount 1.
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'hello' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'hi there' }] },
    ]);
    expect(state.turnCount).toBe(1);
    // claude-sonnet-4-6 is priced, so a real turn produces a non-zero session cost the resume seeds from.
    expect(state.cumulativeCostMicrocents).toBeGreaterThan(0);
  });

  it('accumulates sequenceNumber and token totals across consecutive turns', async () => {
    const { built, persister } = await setup(
      scriptedResolver([textTurn('reply 1'), textTurn('reply 2')]),
    );
    persister.start();
    built.session.start();
    persister.beginUserTurn('first');
    await built.session.sendMessage('first');
    persister.beginUserTurn('second');
    await built.session.sendMessage('second');

    const full = store.loadFull('sess-1');
    // sequenceNumber is continuous across turns; roles alternate user/assistant.
    expect(full?.messages.map((m) => m.sequenceNumber)).toEqual([0, 1, 2, 3]);
    expect(full?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    // {input:10, output:5} per turn × 2 completed turns folds into the session totals.
    expect(full?.session.totalInputTokens).toBe(20);
    expect(full?.session.totalOutputTokens).toBe(10);
    // The cost column is folded from cost:updated; claude-sonnet-4-6 is priced ⇒ a non-zero running total.
    expect(full?.session.totalCostMicrocents).toBeGreaterThan(0);
  });

  it('seeds the first sequenceNumber from initialSequenceNumber (the 2.N resume injection point)', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('hi')]), 5);
    persister.start();
    built.session.start();
    persister.beginUserTurn('go');
    await built.session.sendMessage('go');
    // A resumed persister continues past the persisted MAX rather than colliding at 0.
    expect(store.loadFull('sess-1')?.messages.map((m) => m.sequenceNumber)).toEqual([5, 6]);
  });

  it('start() is idempotent — a second call neither duplicates the row nor double-subscribes', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('hi')]));
    persister.start();
    persister.start(); // a duplicate createSession would PK-violate; a double-subscribe would double-write
    built.session.start();
    persister.beginUserTurn('go');
    await built.session.sendMessage('go');
    expect(store.loadFull('sess-1')?.messages).toHaveLength(2);
  });

  it('close() unsubscribes — turns after close are not persisted (the session stays in the db)', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('one'), textTurn('two')]));
    persister.start();
    built.session.start();
    persister.beginUserTurn('first');
    await built.session.sendMessage('first');
    expect(store.loadFull('sess-1')?.messages).toHaveLength(2);

    persister.close();
    persister.beginUserTurn('second');
    await built.session.sendMessage('second');
    expect(store.loadFull('sess-1')?.messages).toHaveLength(2); // unchanged — close() stopped persistence
  });

  it('flushes the running cost on a failed turn so a resumed budget governor sees the true spend', async () => {
    // Turn 1 succeeds and incurs a real (priced) cost; turn 2 is unscripted, so the provider throws and the
    // turn settles as an error. The d6b975b unconditional flush must keep the turn-1 cost durable (not 0).
    const { built, persister } = await setup(scriptedResolver([textTurn('hi')]));
    persister.start();
    built.session.start();
    persister.beginUserTurn('first');
    await built.session.sendMessage('first');
    const afterSuccess = store.loadFull('sess-1')?.session.totalCostMicrocents ?? 0;
    expect(afterSuccess).toBeGreaterThan(0);

    persister.beginUserTurn('second');
    // The 2nd (unscripted) turn fails; whether it settles or rethrows, turn_completed flushes the row first.
    await built.session.sendMessage('second').catch(() => undefined);
    const after = store.loadFull('sess-1');
    expect(after?.session.totalCostMicrocents).toBe(afterSuccess); // cost did NOT regress to 0 on the error
    // ADR-0119: the unscripted provider returned no content at all, so the turn is not retained — nothing the provider
    // accepted needs remembering, and a refused request must not ride every later request. Only the first exchange stays.
    expect(after?.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
  });

  it('on cancel after a successful turn: status ended, totals retained, messages untouched', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('hi there')]));
    persister.start();
    built.session.start();
    persister.beginUserTurn('hello');
    await built.session.sendMessage('hello');
    const before = store.loadFull('sess-1');
    built.session.cancel();
    const after = store.loadFull('sess-1');

    expect(after?.session.status).toBe('ended');
    // The ended-flush carries the accumulated totals forward (live reads, not a start-time snapshot of 0).
    expect(after?.session.totalInputTokens).toBe(before?.session.totalInputTokens);
    expect(after?.session.totalCostMicrocents).toBe(before?.session.totalCostMicrocents);
    expect(after?.messages).toHaveLength(2); // cancel does not touch the transcript
  });

  it('on /compact: writes a role-filtered boundary marker + resume honors it (ADR-0062)', async () => {
    // 2 turns → durable rows seq 0..3 (u0,a1,u2,a3). A compact keeping the last exchange (kept=2) must map to
    // droppedThroughSequence=1 (drop seq 0,1; keep 2,3) — the ROLE-FILTERED mapping, not raw arithmetic.
    const { built, persister } = await setup(
      scriptedResolver([textTurn('a1'), textTurn('a2'), textTurn('the summary text')]),
    );
    persister.start();
    built.session.start();
    persister.beginUserTurn('q1');
    await built.session.sendMessage('q1');
    persister.beginUserTurn('q2');
    await built.session.sendMessage('q2');

    const result = await built.session.compact('manual');
    expect(result.kind).toBe('compacted');

    const messages = store.loadMessages('sess-1');
    const marker = messages.find((m) => m.role === 'system');
    expect(marker?.compaction).toEqual({ droppedThroughSequence: 1 });
    expect(marker?.content).toEqual([{ type: 'text', text: 'the summary text' }]);
    // The full transcript is preserved (append-only — nothing deleted): 4 real rows + 1 marker.
    expect(messages).toHaveLength(5);

    // Resume honors the marker: only the kept exchange survives, and the summary comes back RE-MARKED
    // untrusted (ADR-0081 §2) — persistence stores a raw string, and a value does not become trustworthy by
    // having been stored, so the reconstruction boundary is where the brand is reapplied.
    const full = store.loadFull('sess-1');
    const state = reconstructSessionState(full!.session, full!.messages);
    expect(state.compactionSummary).toBeDefined();
    expect(state.compactionSummary && unwrapUntrusted(state.compactionSummary)).toBe(
      'the summary text',
    );
    expect(state.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'q2' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'a2' }] },
    ]);
  });

  it('resume→/compact maps the boundary over the ENGINE projection, not the raw rows (ADR-0062 step-3 fix)', async () => {
    // A prior process left a durable transcript ENDING on a dangling `user` (an empty-text turn): u0,a1,u2,a3,u4.
    const agent = buildDefaultChatAgent('claude-sonnet-4-6');
    const iso = '2026-06-25T00:00:00.000Z';
    const rec: AgentSessionRecord = {
      id: 'sess-r',
      agentSlug: agent.id,
      agentSnapshot: agent,
      context: { workingDir: '/workspace', fsScopeTier: 'sandboxed' },
      status: 'ended',
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCostMicrocents: 0,
      totalConservativeMicrocents: 0,
      createdAt: iso,
      updatedAt: iso,
    };
    const row = (seq: number, role: 'user' | 'assistant', text: string): SessionMessage => ({
      id: `m${seq}`,
      sessionId: 'sess-r',
      sequenceNumber: seq,
      role,
      content: [{ type: 'text', text }],
      timestamp: iso,
    });
    const messages = [
      row(0, 'user', 'q0'),
      row(1, 'assistant', 'a1'),
      row(2, 'user', 'q2'),
      row(3, 'assistant', 'a3'),
      row(4, 'user', 'unanswered'), // a dangling user (empty-text turn) the engine rolls back on resume
    ];
    store.createSession(rec);
    for (const m of messages) store.appendMessage(m);

    // Resume: the engine's #messages = [u0,a1,u2,a3] (u4 rolled back). A second persister adopts + seeds its
    // boundary-mapping from the SAME projection (excluding u4).
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: rec,
      messages,
      now: () => Date.parse(iso),
      providers: scriptedResolver([textTurn('the summary')]),
    });
    let mid = 100;
    const persister = createSessionPersister({
      usageStore: createSessionUsageStore(client.db),
      mode: 'adopt',
      attachUsageWriter: built.attachUsageWriter,
      governor: undefined,
      store,
      handle: built.handle,
      attachEffectTurnAllocator: built.attachEffectTurnAllocator,
      attachDurabilityProbe: built.attachDurabilityProbe,
      sessionId: built.sessionId,
      agent: built.agent,
      context: built.context,
      now: () => Date.parse(iso),
      uuid: () => `mk-${mid++}`,
      initialSequenceNumber: built.nextSequenceNumber,
    });
    persister.start();

    const result = await built.session.compact('manual'); // keeps the last exchange [u2,a3]
    expect(result.kind).toBe('compacted');
    const marker = store.loadMessages('sess-r').find((m) => m.role === 'system');
    // Boundary = the last DROPPED real row = seq 1 (drop u0,a1; keep u2,a3). A bare ROLE-filter seed would count
    // the rolled-back u4 and produce seq 2 — silently dropping u2, the exact data-loss the step-3 fix prevents.
    expect(marker?.compaction).toEqual({ droppedThroughSequence: 1 });
  });

  it('on /trim: writes a summary-less boundary marker (no cost, ADR-0062)', async () => {
    const { built, persister } = await setup(scriptedResolver([textTurn('a1'), textTurn('a2')]));
    persister.start();
    built.session.start();
    persister.beginUserTurn('q1');
    await built.session.sendMessage('q1');
    persister.beginUserTurn('q2');
    await built.session.sendMessage('q2');

    const result = built.session.trimHistory(2); // keep the last exchange
    expect(result.kind).toBe('trimmed');
    const marker = store.loadMessages('sess-1').find((m) => m.role === 'system');
    expect(marker?.compaction).toEqual({ droppedThroughSequence: 1 });
    expect(marker?.content).toEqual([]); // a trim marker carries NO summary
  });

  /**
   * THE PERSISTER'S HALF OF ADR-0070 — the durable per-model money attribution.
   *
   * `recordSessionCost` runs on the `cost:updated` EVENT, deliberately not inside the completed-turn gate. That gate
   * wraps the message and token writes, but the session COST is real even for a failed or aborted turn (the engine
   * never decrements it), so a cost write behind it would silently break the invariant on every errored turn.
   */
  describe('session_costs — the persister writes the durable per-model attribution (ADR-0070)', () => {
    it('a completed turn writes a per-model row that RECONCILES with the session total', async () => {
      const { built, persister, store } = await setup(scriptedResolver([textTurn('hi')]));
      persister.start();
      built.session.start();
      persister.beginUserTurn('first');
      await built.session.sendMessage('first');
      persister.close();

      const rows = store.loadSessionCosts(built.sessionId);
      expect(rows.length).toBeGreaterThan(0);
      const summed = rows.reduce((n, r) => n + r.costMicrocents, 0);
      const total = store.loadSession(built.sessionId)?.totalCostMicrocents ?? -1;
      expect(summed).toBe(total); // THE INVARIANT
      expect(total).toBeGreaterThan(0); // …and it is real money, not a reconciled pair of zeroes
      expect(rows[0]?.callCount).toBeGreaterThan(0);
    });

    it('an ERRORED turn does not ROLL BACK the earlier spend, and the breakdown still reconciles', async () => {
      // Turn 1 succeeds and bills; turn 2 is unscripted, so the provider throws and the turn settles as an error.
      //
      // Precisely what this proves (and what it does NOT): a FAILED ATTEMPT bills nothing — the chain folds cost only
      // on success, so no `cost:updated` fires and there is nothing to record (ADR-0070 §3, exception 2). So this is
      // not a test that an errored turn ADDS money. It is a test that an errored turn does not TAKE money away: the
      // engine never decrements the cost, a resumed budget governor must still see turn 1's true spend (ADR-0028),
      // and the per-model rows must still sum to the total the user is shown. The case where an errored turn really
      // does bill — a tool loop whose first iteration succeeded — is why `recordSessionCost` sits on the EVENT rather
      // than inside the completed-turn gate; the sibling `flushes the running cost on a failed turn` test guards that
      // placement, and moving the call into the gate turns this file red.
      const { built, persister, store } = await setup(scriptedResolver([textTurn('hi')]));
      persister.start();
      built.session.start();
      persister.beginUserTurn('first');
      await built.session.sendMessage('first');
      const afterFirst = store.loadSession(built.sessionId)?.totalCostMicrocents ?? 0;

      persister.beginUserTurn('second');
      await built.session.sendMessage('second').catch(() => undefined); // errors: nothing scripted
      persister.close();

      const rows = store.loadSessionCosts(built.sessionId);
      const summed = rows.reduce((n, r) => n + r.costMicrocents, 0);
      const total = store.loadSession(built.sessionId)?.totalCostMicrocents ?? -1;
      expect(summed).toBe(total); // THE INVARIANT survives an errored turn
      expect(total).toBe(afterFirst); // the earlier spend is intact — neither rolled back nor double-counted
      expect(total).toBeGreaterThan(0); // …and it is real money
      expect(rows.every((r) => r.callCount > 0)).toBe(true);
    });
  });
});

/** These ledger fixtures deliberately isolate output reservations from prompt input. */
function requestInfo(input: { model: string; maxTokens: number }): PreEgressInfo {
  const identity = {
    ...input,
    provider: 'anthropic' as const,
    endpoint: 'official' as const,
    providerOptions: undefined,
  };
  return {
    ...identity,
    route: 'text',
    inputTokensEstimate: 0,
    maxTokensEstimate: undefined,
    outputCapPlan: prepareOutputCapPlan(identity),
  };
}
