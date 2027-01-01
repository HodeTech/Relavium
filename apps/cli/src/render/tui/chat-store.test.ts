import type { SessionStreamHandleEvent } from '@relavium/core';
import { describe, expect, it } from 'vitest';

import { createChatStore } from './chat-store.js';
import { formatToolCall } from './chat-projection.js';
import { launchText } from './launch-summary.js';
import { detailRows } from './tool-fold.js';
import { FULLSCREEN_TRANSCRIPT_BOUND, INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

const started: SessionStreamHandleEvent = {
  type: 'session:started',
  sessionId: 'sess-1',
  sequenceNumber: 0,
  timestamp: '2026-06-25T00:00:00.000Z',
  agentRef: 'relavium-chat',
  model: 'claude-sonnet-4-6',
  context: { workingDir: '/w', fsScopeTier: 'sandboxed' },
};
const turnStarted: SessionStreamHandleEvent = {
  type: 'session:turn_started',
  sessionId: 'sess-1',
  sequenceNumber: 1,
  timestamp: '2026-06-25T00:00:01.000Z',
};
const token = (seq: number, text: string): SessionStreamHandleEvent => ({
  type: 'agent:token',
  sessionId: 'sess-1',
  sequenceNumber: seq,
  timestamp: '2026-06-25T00:00:02.000Z',
  nodeId: 'relavium-chat',
  token: text,
  model: 'claude-sonnet-4-6',
});
const toolCall = (seq: number, toolId: string): SessionStreamHandleEvent => ({
  type: 'agent:tool_call',
  sessionId: 'sess-1',
  sequenceNumber: seq,
  timestamp: '2026-06-25T00:00:02.000Z',
  nodeId: 'relavium-chat',
  model: 'claude-sonnet-4-6',
  toolId,
  toolInput: { path: 'x' },
});
const toolResult = (seq: number, toolId: string): SessionStreamHandleEvent => ({
  type: 'agent:tool_result',
  sessionId: 'sess-1',
  sequenceNumber: seq,
  timestamp: '2026-06-25T00:00:02.500Z',
  nodeId: 'relavium-chat',
  toolId,
  success: true,
  outputSummary: 'ok',
});

describe('createChatStore', () => {
  it('keeps the last resolved chat cap across start, without repainting on identical policy reads', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.setChatTokenCap?.(20000);
    store.apply(started);
    expect(store.getSnapshot().state.chatTokenCap).toBe(20000);
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.setChatTokenCap?.(20000);
    expect(notified).toBe(0);
    store.setChatTokenCap?.('unverified');
    expect(store.getSnapshot().state.chatTokenCap).toBe('unverified');
    store.setChatTokenCap?.(0);
    expect(store.getSnapshot().state.chatTokenCap).toBeUndefined();
    expect(notified).toBe(2);
  });

  it('clamps the agents dock selection to the live list and closes an empty dock', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.setAgentsPanel(true, 9, 3);
    expect(store.getSnapshot().agentsPanel).toEqual({ open: true, selected: 2 });
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.setAgentsPanel(true, 0, 3);
    expect(notified).toBe(1);
    store.setAgentsPanel(true, 0, 0);
    expect(store.getSnapshot().agentsPanel).toEqual({ open: false, selected: 0 });
  });

  it('flushes a lifecycle event immediately (notifies subscribers, updates the snapshot)', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.apply(started);
    expect(notified).toBe(1);
    expect(store.getSnapshot().state.model).toBe('claude-sonnet-4-6');
  });

  it('coalesces a high-frequency token event — dirty until the next tick, then repaints', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started); // running flag not yet set
    store.apply(turnStarted);
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.apply(token(2, 'hi')); // high-frequency ⇒ coalesced, no immediate flush
    expect(notified).toBe(0);
    expect(store.getSnapshot().state.liveTokens).toBe(''); // snapshot not yet refreshed
    store.tick();
    expect(notified).toBe(1); // the frame flush
    expect(store.getSnapshot().state.liveTokens).toBe('hi');
  });

  it('a tick with no pending state and an idle session does not repaint', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started); // idle, not running
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.tick();
    expect(notified).toBe(0); // nothing dirty, not running ⇒ no wasted repaint
  });

  it('quiet frames still deliver the last token without a ten second animation loop', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    let notified = 0;
    store.subscribe(() => {
      notified += 1;
    });
    for (let frame = 0; frame < 125; frame++) store.tick(false);
    expect(notified).toBe(0);
    store.apply(token(2, 'last'));
    store.tick(false);
    expect(store.getSnapshot().state.liveTokens).toBe('last');
    expect(store.getSnapshot().tick).toBe(0);
    store.tick(false);
    expect(notified).toBe(1);
  });

  it('repaints on tick while a turn is in flight (the live spinner animates)', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted); // status running
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.tick();
    expect(notified).toBe(1);
    expect(store.getSnapshot().tick).toBe(1);
  });

  it('appendUser adds a user transcript entry and flushes', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.appendUser('hello');
    expect(notified).toBe(1);
    expect(store.getSnapshot().state.transcript).toEqual([{ role: 'user', text: 'hello' }]);
  });

  it('unsubscribe stops further notifications', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    let notified = 0;
    const off = store.subscribe(() => (notified += 1));
    store.apply(started);
    off();
    store.appendUser('x');
    expect(notified).toBe(1); // only the pre-unsubscribe flush
  });

  it('returns a stable snapshot reference between flushes (useSyncExternalStore contract)', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    const snap = store.getSnapshot();
    expect(store.getSnapshot()).toBe(snap); // identical reference until the next flush
    store.appendUser('x'); // a flush
    expect(store.getSnapshot()).not.toBe(snap); // a fresh snapshot reference
  });

  it('does not repaint on tick once the session has ended', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply({
      type: 'session:cancelled',
      sessionId: 'sess-1',
      sequenceNumber: 1,
      timestamp: '2026-06-25T00:00:03.000Z',
    });
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.tick();
    expect(notified).toBe(0); // ended ⇒ not running, nothing dirty ⇒ no wasted repaint
  });

  it('threads the color flag into the snapshot', () => {
    expect(createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND).getSnapshot().color).toBe(
      false,
    );
    expect(createChatStore(true, undefined, INLINE_TRANSCRIPT_BOUND).getSnapshot().color).toBe(
      true,
    );
  });

  it('flushes a session:turn_completed lifecycle event immediately', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted); // running
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.apply({
      type: 'session:turn_completed',
      sessionId: 'sess-1',
      sequenceNumber: 3,
      timestamp: '2026-06-25T00:00:03.000Z',
      stopReason: 'stop',
      tokensUsed: { input: 1, output: 1 },
    });
    expect(notified).toBe(1); // a lifecycle transition repaints immediately
    expect(store.getSnapshot().state.turnCount).toBe(1);
  });

  it('keeps delivery uncertainty alongside the pause when another message is queued', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    store.updateQueue((queue) => ({
      ...queue,
      items: [{ text: 'next', attachments: [], noteEligible: true, bytes: 4 }],
    }));
    store.apply({
      type: 'session:turn_completed',
      sessionId: 'sess-1',
      sequenceNumber: 3,
      timestamp: '2026-06-25T00:00:03.000Z',
      stopReason: 'error',
      tokensUsed: { input: 0, output: 0 },
      deliveryUncertain: true,
      error: { code: 'provider_unavailable', message: 'unknown', retryable: false },
    });
    expect(JSON.stringify(store.getSnapshot().state.transcript)).toContain(
      'The request may have run. Waiting messages are paused.',
    );
  });

  it('leaves uncertain provider recovery to the visible turn summary', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    store.apply({
      type: 'session:turn_completed',
      sessionId: 'sess-1',
      sequenceNumber: 3,
      timestamp: '2026-06-25T00:00:03.000Z',
      stopReason: 'error',
      tokensUsed: { input: 0, output: 0 },
      deliveryUncertain: true,
      error: {
        code: 'provider_unavailable',
        message: 'The provider returned an invalid response.',
        retryable: false,
      },
    });
    const transcript = store.getSnapshot().state.transcript;
    expect(transcript.at(-1)).toMatchObject({
      role: 'assistant',
      summary: { errorCode: 'provider_unavailable' },
    });
    expect(JSON.stringify(transcript)).not.toContain('The request may have run.');
  });

  it('coalesces a cost:updated event like a token (dirty until tick)', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.apply({
      type: 'cost:updated',
      sessionId: 'sess-1',
      sequenceNumber: 3,
      timestamp: '2026-06-25T00:00:03.000Z',
      nodeId: 'relavium-chat',
      model: 'claude-sonnet-4-6',
      inputTokens: 10,
      outputTokens: 5,
      costMicrocents: 42,
      cumulativeCostMicrocents: 42,
    });
    expect(notified).toBe(0); // coalesced
    store.tick();
    expect(notified).toBe(1);
    expect(store.getSnapshot().state.cumulativeCostMicrocents).toBe(42);
    expect(store.getSnapshot().state.meter).toEqual({ calls: 1, tokens: 15, incomplete: false });
  });

  it('publishes one durable meter for delegated, inline and direct calls', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    store.stageUsage({
      rows: [
        {
          inputTokens: 100,
          outputTokens: 40,
          cacheReadTokens: 20,
          cacheWriteTokens: 5,
          callCount: 3,
          costMicrocents: 42,
          conservativeMicrocents: 0,
          unpricedCalls: 1,
          isLegacy: false,
        },
      ],
    });
    const event = {
      type: 'cost:updated' as const,
      sessionId: 'sess-1',
      sequenceNumber: 3,
      timestamp: '2026-06-25T00:00:03.000Z',
      nodeId: 'worker',
      model: 'worker-model',
      inputTokens: 10,
      outputTokens: 5,
      delegated: true as const,
      costMicrocents: 5,
      cumulativeCostMicrocents: 42,
    };
    store.apply(event);
    store.apply(event);
    store.tick();
    const state = store.getSnapshot().state;
    expect(state.meter).toEqual({ tokens: 165, calls: 3, incomplete: false });
    expect(state.activeTurnModel).toBeUndefined();
    expect(state.turnCacheUsage.input).toBe(0);
  });

  it('coalesces an agent:reasoning event like a token (dirty until tick) — EA6', () => {
    // A reasoning-heavy model emits many thinking deltas; each must coalesce to the next frame, not flush a
    // repaint per delta. Pins agent:reasoning's membership in HIGH_FREQUENCY_EVENTS (a drop reintroduces the
    // per-delta thrash) — independent of whether the view yet RENDERS reasoning (Step 2).
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.apply({
      type: 'agent:reasoning',
      sessionId: 'sess-1',
      sequenceNumber: 3,
      timestamp: '2026-06-25T00:00:03.000Z',
      nodeId: 'relavium-chat',
      text: 'let me think',
      model: 'claude-sonnet-4-6',
    });
    expect(notified).toBe(0); // high-frequency ⇒ coalesced, no immediate flush
    store.tick();
    expect(notified).toBe(1); // the single frame flush
  });

  it('coalesces an agent:tool_call like a token (dirty until tick), then shows the annotation', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.apply(toolCall(2, 'read_file')); // high-frequency ⇒ coalesced, no immediate flush
    expect(notified).toBe(0);
    expect(store.getSnapshot().state.liveToolCalls).toHaveLength(0); // snapshot not yet refreshed
    store.tick();
    expect(notified).toBe(1); // the frame flush
    expect(store.getSnapshot().state.liveToolCalls[0]?.toolId).toBe('read_file');
  });

  it('coalesces an agent:tool_result like a token (dirty until tick), then marks the call resolved', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    store.apply(toolCall(2, 'read_file'));
    store.tick(); // flush the unresolved call into the snapshot
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.apply(toolResult(3, 'read_file')); // coalesced
    expect(notified).toBe(0);
    expect(store.getSnapshot().state.liveToolCalls[0]?.resolved).toBe(false); // snapshot not yet refreshed
    store.tick();
    expect(notified).toBe(1);
    expect(store.getSnapshot().state.liveToolCalls[0]?.resolved).toBe(true);
  });

  it('clears the dirty flag when a lifecycle event flushes mid-stream, so a later tick does not repaint', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    store.apply(token(2, 'hi')); // dirty = true
    store.apply({
      type: 'session:cancelled',
      sessionId: 'sess-1',
      sequenceNumber: 3,
      timestamp: '2026-06-25T00:00:03.000Z',
    }); // lifecycle flush clears dirty + ends the session
    let notified = 0;
    store.subscribe(() => (notified += 1));
    store.tick();
    expect(notified).toBe(0); // not dirty + ended ⇒ no wasted repaint
  });

  it('summaryText renders the session footer (model · cost · turns)', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.apply(started);
    expect(store.summaryText()).toContain('claude-sonnet-4-6');
    expect(store.summaryText()).toContain('0 turns');
  });

  it('note() surfaces a SANITIZED one-line warning (the MCP-skipped channel) and flushes immediately', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    let repaints = 0;
    store.subscribe(() => (repaints += 1));
    store.note("MCP tool 'x' skipped\nFAKE" + String.fromCharCode(27) + '[31m'); // a newline + a control seq must not forge a row / inject ANSI
    expect(repaints).toBe(1); // a note repaints immediately
    expect(store.getSnapshot().state.warnings).toEqual(["MCP tool 'x' skipped FAKE"]); // newline collapsed, ESC stripped
  });

  it('notice() appends a command-output transcript entry (control seqs stripped, newlines KEPT for multi-line)', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    let repaints = 0;
    store.subscribe(() => (repaints += 1));
    store.notice('Workflows (1):\n  deploy' + String.fromCharCode(27) + '[31m'); // the ESC[31m must be stripped, the \n kept
    expect(repaints).toBe(1); // a notice repaints immediately
    expect(store.getSnapshot().state.transcript).toEqual([
      { role: 'notice', text: 'Workflows (1):\n  deploy' }, // multi-line preserved, ANSI stripped
    ]);
  });
});

describe('createChatStore — chat mode + per-tool approval coordination (ADR-0057)', () => {
  const approvalRequest = {
    toolId: 'write_file',
    action: 'fs_write',
    preview: { path: 'notes.md' },
  } as const;

  it('defaults to ask mode; setMode updates the snapshot mode and flushes immediately', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    expect(store.getSnapshot().mode).toBe('ask');
    let repaints = 0;
    store.subscribe(() => (repaints += 1));
    store.setMode('accept-edits');
    expect(repaints).toBe(1);
    expect(store.getSnapshot().mode).toBe('accept-edits');
  });

  it('the reasoning panel defaults to collapsed; toggleReasoning flips it and flushes (2.5.H)', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    expect(store.getSnapshot().reasoningVisible).toBe(false); // collapsed by default
    let repaints = 0;
    store.subscribe(() => (repaints += 1));
    store.toggleReasoning();
    expect(repaints).toBe(1); // flushes immediately (a toggle feels instant)
    expect(store.getSnapshot().reasoningVisible).toBe(true);
    store.toggleReasoning();
    expect(store.getSnapshot().reasoningVisible).toBe(false); // flips back
  });

  it('requestApproval publishes a pending approval, then resolves when answerApproval is called', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    expect(store.getSnapshot().approval).toBeUndefined();
    const pending = store.requestApproval(approvalRequest, true);
    // The prompt is now published for the REPL to render (with its cacheable hint).
    expect(store.getSnapshot().approval).toEqual({ request: approvalRequest, cacheable: true });
    store.answerApproval({ outcome: 'approve', scope: 'always' });
    expect(await pending).toEqual({ outcome: 'approve', scope: 'always' });
    expect(store.getSnapshot().approval).toBeUndefined(); // cleared on settle
  });

  it('answerApproval with nothing pending is a no-op (a stray keypress)', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    expect(() => store.answerApproval({ outcome: 'approve', scope: 'once' })).not.toThrow();
    expect(store.getSnapshot().approval).toBeUndefined();
  });

  it('an abort while an approval is pending REJECTS with an AbortError and clears the prompt (cancel, not deny)', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const ac = new AbortController();
    const pending = store.requestApproval(approvalRequest, false, ac.signal);
    expect(store.getSnapshot().approval).toEqual({ request: approvalRequest, cacheable: false });
    ac.abort();
    const err = await pending.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    // Narrow via instanceof (no `as Error`) before reading `.name` — classified as a CANCEL by isAbort.
    if (err instanceof Error) expect(err.name).toBe('AbortError');
    expect(store.getSnapshot().approval).toBeUndefined();
  });

  it('an ALREADY-aborted signal rejects immediately and never publishes a prompt', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const ac = new AbortController();
    ac.abort();
    const err = await store
      .requestApproval(approvalRequest, true, ac.signal)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    if (err instanceof Error) expect(err.name).toBe('AbortError');
    expect(store.getSnapshot().approval).toBeUndefined(); // no prompt was ever shown
  });
});

describe('operator launch summary', () => {
  it.each([INLINE_TRANSCRIPT_BOUND, FULLSCREEN_TRANSCRIPT_BOUND] as const)(
    'handles the interrupt and late failure in view %s',
    (bound) => {
      const store = createChatStore(false, undefined, bound);
      store.apply(started);
      store.apply(turnStarted);
      const initial = { workerId: 'one', status: 'accepted' as const, omitted: true };
      expect(store.observeLaunch('session-tool:2:0', initial)).toBe(false);
      for (let index = 0; index < 20; index++) {
        const callId = 'session-tool:2:' + String(index);
        const toolId = index % 2 ? 'delegate_task' : 'invoke_agent';
        store.applyToolLiveEvent({ phase: 'started', callId, toolId });
        const receipt = { ...initial, workerId: 'worker-' + String(index), omitted: index === 0 };
        expect(store.observeLaunch(callId, receipt)).toBe(true);
        expect(store.observeLaunch(callId, receipt)).toBe(false);
        store.applyToolLiveEvent({ phase: 'completed', callId, toolId, outcome: 'success' });
        if (index === 0) store.notice('Keep this notice');
      }
      const before = store.getSnapshot();
      const inline = bound === INLINE_TRANSCRIPT_BOUND;
      expect(before.state.transcript.map((item) => item.text)).toEqual([
        ...(inline ? [] : ['Started 20 workers · 1 with fewer tools · /activity']),
        'Keep this notice',
      ]);
      expect(before.state.inlineLaunches).toEqual(
        inline ? { count: 20, attention: 1, grantsOnly: true } : undefined,
      );
      expect(detailRows(before.state.transcript, new Set(), before.toolDisplays)).toHaveLength(20);
      store.apply({
        type: 'session:turn_completed',
        sessionId: 'sess-1',
        sequenceNumber: 2,
        timestamp: '2026-06-25T00:00:03.000Z',
        stopReason: 'aborted',
        tokensUsed: { input: 0, output: 0 },
      });
      const printed = store.getSnapshot().state;
      expect(printed.inlineLaunches).toBeUndefined();
      store.launchAttention('worker-1');
      store.launchAttention('worker-1');
      store.launchAttention('not-ours');
      const after = store.getSnapshot().state;
      if (inline) expect(after.transcript).toBe(printed.transcript);
      expect(after.transcript.filter((item) => item.role === 'notice' && item.launches)).toEqual([
        expect.objectContaining({
          launches: {
            count: 20,
            attention: inline ? 1 : 2,
            ...(inline ? { grantsOnly: true } : {}),
          },
        }),
      ]);
      expect(launchText({ count: 20, attention: 2 }, 32)).toBe('2 alerts /activity');
    },
  );

  it('upgrades a reduced grant to a failure for the same worker without double counting', () => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    const callId = 'session-tool:2:1';
    store.applyToolLiveEvent({ phase: 'started', callId, toolId: 'delegate_task' });
    expect(
      store.observeLaunch(callId, { status: 'accepted', workerId: 'one', omitted: true }),
    ).toBe(true);
    expect(store.getSnapshot().state.transcript[0]?.text).toContain('1 with fewer tools');
    expect(store.getSnapshot().state.transcript[0]).toMatchObject({ agentActivity: true });
    store.launchAttention('one');
    expect(store.getSnapshot().state.transcript[0]?.text).toContain('1 needs attention');
  });

  it.each([false, true])(
    'keeps Details on the same call when a nested group arrives or grows (open %s)',
    (open) => {
      const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
      store.apply(started);
      store.apply(turnStarted);
      const pair = { parent: 'lead', name: 'child' };
      for (const [index, toolId] of ['delegate_task', 'invoke_agent'].entries()) {
        const callId = 'session-tool:2:' + String(index);
        store.applyToolLiveEvent({ phase: 'started', callId, toolId });
        expect(
          store.observeLaunch(callId, {
            status: 'accepted',
            workerId: String(index),
            omitted: false,
          }),
        ).toBe(true);
        store.applyToolLiveEvent({ phase: 'completed', callId, toolId, outcome: 'success' });
      }
      if (open) {
        store.observeNested({ ...pair, status: 'started' });
        const entry = store.getSnapshot().state.transcript.at(-1);
        if (entry?.role !== 'notice' || !entry.disclosure) throw new Error('Missing group');
        store.toggleToolGroup(entry.disclosure.id);
      }
      store.openDetails();
      const id = 'session-tool:2:1';
      expect(store.getSnapshot().review?.callId).toBe(id);
      store.observeNested({ ...pair, status: open ? 'completed' : 'started' });
      const snap = store.getSnapshot();
      const rows = detailRows(
        snap.state.transcript,
        snap.expandedGroups ?? new Set(),
        snap.toolDisplays,
      );
      expect(snap.review?.callId).toBe(id);
      expect(rows[snap.review?.selected ?? -1]?.callId).toBe(id);
    },
  );

  it('keeps follow-up counts separate from the first settlement in the same group', () => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    for (const status of ['started', 'completed', 'followUp'] as const)
      store.observeNested({ parent: 'lead', name: 'child', status });
    expect(store.getSnapshot().state.transcript).toMatchObject([
      {
        disclosure: { summary: 'Nested agents · 1 started · 1 completed · 1 follow-up' },
        text: 'Started · lead / child\nCompleted · lead / child\nFollow-up completed · lead / child',
      },
    ]);
  });

  it('isolates refusals, untrusted text, turn boundaries and bounded nested bursts', () => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    const start = { parent: 'alpha', name: 'beta', status: 'started' } as const;
    for (let i = 0; i < 65; i++) store.observeNested(start);
    store.observeNested({ parent: 'alpha', status: 'refused', atCapacity: true });
    store.observeNested({ ...start, name: 'forge\nCtrl+Y\u202E\x1b[31m' });
    store.notice('Worker beta started · its result will be delivered to the chat.');
    store.appendUser('Check progress');
    store.observeNested({ ...start, status: 'completed' });
    const entries = store.getSnapshot().state.transcript;
    expect(entries).toHaveLength(7);
    expect(entries[0]?.text.split('\n')).toHaveLength(64);
    expect(entries[1]?.text).toBe('Started · alpha / beta');
    expect(entries[2]?.text).toContain('Child request refused · live worker limit reached · alpha');
    for (const forbidden of ['\n', '\u202E', '\x1b', 'Ctrl+Y'])
      expect(entries[3]?.text).not.toContain(forbidden);
    expect(entries[4]?.text).toContain('its result will be delivered');
    expect(entries[6]?.text).toBe('Completed · alpha / beta');
    const notes = detailRows(entries, new Set(), store.getSnapshot().toolDisplays).filter(
      (row) => row.disclosure?.note,
    );
    expect(new Set(notes.map((row) => row.group?.id)).size).toBe(4);
  });

  it('links distinct tool calls to one worker without double counting its launch', () => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    for (const callId of ['session-tool:2:1', 'session-tool:2:2']) {
      store.applyToolLiveEvent({ phase: 'started', callId, toolId: 'delegate_task' });
      expect(
        store.observeLaunch(callId, { status: 'accepted', workerId: 'worker', omitted: false }),
      ).toBe(true);
    }
    const { state } = store.getSnapshot();
    expect(state.liveToolCalls.map((call) => call.launch)).toEqual(['accepted', 'accepted']);
    expect(state.transcript.map((item) => item.text)).toEqual(['Started 1 worker · /activity']);
  });

  it('distinguishes private install failure from a missing permission', () => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    const id = { callId: 'install', toolId: 'run_command' };
    store.applyToolLiveEvent({ phase: 'started', ...id });
    store.applyToolLiveEvent({
      phase: 'completed',
      ...id,
      outcome: 'failure',
      commandExecution: { route: 'blocked', privateInstallFailed: true },
    });
    expect(store.getSnapshot().toolDisplays.get('install')?.summary).toContain(
      'Private install failed. Command not started.',
    );
  });

  it('keeps a nonzero exit visible in the transcript and details after successful dispatch', () => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    for (const exitCode of [0, 7]) {
      const callId = 'run-' + String(exitCode);
      const toolId = 'run_command';
      store.applyToolLiveEvent({ phase: 'started', callId, toolId });
      store.applyToolLiveEvent({
        phase: 'completed',
        callId,
        toolId,
        outcome: 'success',
        commandExecution: { route: 'local', exitCode },
        summary: 'Error TS12345 in sample.ts',
      });
    }
    const { state, toolDisplays } = store.getSnapshot();
    const calls = state.transcript.flatMap((row) => (row.role === 'tools' ? row.calls : []));
    expect(calls.map((call) => call.outcome)).toEqual(['success', 'failure']);
    expect(calls[1]?.success).toBe(false);
    expect(toolDisplays.get('run-7')?.outcome).toBe('failure');
    expect(toolDisplays.get('run-7')?.summary).toContain('Exit 7');
    expect(toolDisplays.get('run-7')?.summary).toContain('Error TS12345 in sample.ts');
  });

  it('preserves unlinked calls and an error after acceptance, and marks a successful refusal', () => {
    const store = createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);
    store.apply(started);
    store.apply(turnStarted);
    const toolId = 'delegate_task';
    const launch = { status: 'accepted' as const, workerId: 'w1', omitted: false };
    for (const callId of ['model-call', 'session-tool:2:1', 'session-tool:2:2']) {
      store.applyToolLiveEvent({ phase: 'started', callId, toolId });
      const refused = callId.endsWith('2:2');
      expect(
        store.observeLaunch(
          callId,
          refused ? { status: 'refused', reason: 'No such catalog agent.' } : launch,
        ),
      ).toBe(callId !== 'model-call');
      store.applyToolLiveEvent({
        phase: 'completed',
        callId,
        toolId,
        outcome: callId.endsWith('2:1') ? 'failure' : 'success',
      });
    }
    const { state, toolDisplays } = store.getSnapshot();
    const calls = state.transcript.flatMap((row) => (row.role === 'tools' ? row.calls : []));
    expect(calls.map((call) => call.outcome)).toEqual(['success', 'failure', 'success']);
    expect(calls.map((call) => formatToolCall(call)).join(' ')).toContain('launch refused');
    expect(toolDisplays.get('session-tool:2:2')?.summary).toContain('No such catalog agent.');
  });
});
