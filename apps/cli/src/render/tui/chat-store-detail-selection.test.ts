import { describe, expect, it } from 'vitest';
import { createChatStore, type ChatStoreController } from './chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';
import { detailRows, NO_EXPANDED_GROUPS } from './tool-fold.js';

const pending = 'session-tool:2:1';

function start(store: ChatStoreController, callId: string): void {
  store.applyToolLiveEvent({ phase: 'started', callId, toolId: 'read_file' });
}

function complete(store: ChatStoreController, callId: string): void {
  store.applyToolLiveEvent({
    phase: 'completed',
    callId,
    toolId: 'read_file',
    outcome: 'success',
    summary: 'Read ' + callId,
  });
}

function liveList(): ChatStoreController {
  const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  store.bindReviewVisibility(() => true);
  const older = 'session-tool:1:0';
  for (const id of [older, 'session-tool:1:1', 'session-tool:2:0']) {
    start(store, id);
    complete(store, id);
  }
  start(store, pending);
  // A click on a prior expanded member during a turn opens read-only details.
  store.openDetails();
  store.handleReviewInput('', { home: true });
  store.handleReviewInput('t', {});
  store.handleReviewInput('', { escape: true });
  store.openDetails(older);
  store.handleReviewInput('b', {});
  store.handleReviewInput('', { end: true });
  expect(store.getSnapshot().review).toMatchObject({ screen: 'list', callId: pending });
  return store;
}

function expectSelected(store: ChatStoreController, callId: string): void {
  const { state, expandedGroups, toolDisplays, review } = store.getSnapshot();
  const rows = detailRows(state.transcript, expandedGroups ?? NO_EXPANDED_GROUPS, toolDisplays);
  expect(review?.screen).toBe('list');
  expect(rows[review?.selected ?? -1]?.callId).toBe(callId);
  expect(review?.callId).toBe(callId);
  store.handleReviewInput('', { return: true });
  expect(store.getSnapshot().review).toMatchObject({ screen: 'full', callId });
  expect(store.getSnapshot().review?.document?.preview.fields).toContainEqual({
    name: 'Result summary',
    value: 'Read ' + callId,
  });
}

describe('live tool groups keep the selected preview and row together', () => {
  it.each(['b', 'Esc'])('returns with %s after the running call joins a group', (back) => {
    const store = liveList();
    store.handleReviewInput('', { return: true });
    expect(store.getSnapshot().review?.screen).toBe('full');
    complete(store, pending);
    if (back === 'b') store.handleReviewInput('b', {});
    else store.handleReviewInput('', { escape: true });
    expectSelected(store, pending);
    expect(store.getSnapshot().expandedGroups?.size).toBe(2);
  });

  it('keeps the highlighted call when it completes on the list', () => {
    const store = liveList();
    complete(store, pending);
    expectSelected(store, pending);
  });

  it('never redirects Enter to another member after the group preview expires', () => {
    const store = liveList();
    store.closeDetails();
    complete(store, pending);
    store.openDetails();
    const first = 'session-tool:2:0';
    expect(store.getSnapshot().review?.callId).toBe(first);
    for (let i = 0; i < 63; i++) start(store, 'session-tool:3:' + i);
    expect(store.getSnapshot().toolDisplays.has(first)).toBe(false);
    expect(store.getSnapshot().toolDisplays.has(pending)).toBe(true);
    expect(store.getSnapshot().review).toBeUndefined();
  });

  it('keeps the open preview pinned but closes the list upon actual eviction', () => {
    const store = liveList();
    store.handleReviewInput('', { return: true });
    complete(store, pending);
    for (let i = 0; i < 64; i++) start(store, 'session-tool:3:' + i);
    expect(store.getSnapshot().toolDisplays.has(pending)).toBe(true);
    store.handleReviewInput('b', {});
    expectSelected(store, pending);
    store.handleReviewInput('', { escape: true });
    start(store, 'session-tool:3:64');
    expect(store.getSnapshot().toolDisplays.has(pending)).toBe(false);
    expect(store.getSnapshot().review).toBeUndefined();
  });
});

describe('stopped turns in /details', () => {
  it.each([
    [{ saved: true, earlier: true, sessionId: 'other', sequenceNumber: 2 }, 'Save unconfirmed.'],
    [{ saved: true, earlier: true, sessionId: 's', sequenceNumber: 1 }, 'Save unconfirmed.'],
    [{ saved: false, earlier: false }, 'Save unconfirmed.'],
    [{ saved: false }, 'History unavailable.'],
    [{ saved: false, earlier: true, sessionId: 's', sequenceNumber: 2 }, 'Save unconfirmed.'],
  ] as const)('requires a writer stamp matching the exact marker (%j)', (receipt, expected) => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.bindReviewVisibility(() => true);
    store.setMemoryPolicy({ type: 'none' });
    store.stageTurnDetails(receipt, 'plan');
    const stamp = { sessionId: 's', timestamp: '2026-12-18T00:00:00.000Z' };
    store.apply({ ...stamp, type: 'session:turn_started', sequenceNumber: 1 });
    store.apply({
      ...stamp,
      type: 'session:turn_completed',
      sequenceNumber: 2,
      error: { code: 'tool_failed', message: 'PRIVATE RAW FAILURE', retryable: false },
      interruption: { reason: 'failed', code: 'tool_failed' },
      toolStop: { refusal: 'mode' },
      stopReason: 'error',
      tokensUsed: { input: 13, output: 2 },
      toolHistory: Array.from({ length: 20 }, (_, slot) => ({
        call: { type: 'tool_call', id: 'session-tool:1:' + slot, name: 'read_file', argsBytes: 6 },
        result: {
          type: 'tool_result',
          toolCallId: 'session-tool:1:' + slot,
          resultBytes: 3,
          outcome: 'error',
        },
      })),
    });
    store.setMode('ask');
    store.openDetails();
    store.handleReviewInput('', { return: true });
    const fields = store
      .getSnapshot()
      .review?.document?.preview.fields.map((field) => field.value)
      .join(' ');
    expect(fields).toContain(expected);
    expect(fields).toContain('Mode at start · plan');
    expect(fields).toContain('Recorded calls  read_file x20');
    expect(fields).toContain('Memory was off.');
    expect(fields).not.toContain('/activity');
    expect(fields).not.toMatch(/Saved through the stop|PRIVATE RAW FAILURE|session-tool:/u);
  });

  it('distinguishes rollback and keeps stops separate when a later stop arrives', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    store.bindReviewVisibility(() => true);
    const stamp = { sessionId: 's', timestamp: '2026-12-18T00:00:00.000Z' };
    store.stageTurnDetails(
      { saved: false, earlier: true, sessionId: 's', sequenceNumber: 2 },
      'ask',
    );
    store.apply({ ...stamp, type: 'session:turn_started', sequenceNumber: 1 });
    store.apply({
      ...stamp,
      type: 'session:turn_completed',
      sequenceNumber: 2,
      stopReason: 'aborted',
      tokensUsed: { input: 0, output: 0 },
    });
    store.openDetails();
    store.handleReviewInput('', { return: true });
    const first = store.getSnapshot().review;
    expect(JSON.stringify(first?.document?.preview)).toContain(
      'Earlier chat saved. This turn was not kept',
    );
    store.stageTurnDetails(
      { saved: true, earlier: true, sessionId: 's', sequenceNumber: 4 },
      'auto',
    );
    store.apply({ ...stamp, type: 'session:turn_started', sequenceNumber: 3 });
    store.apply({
      ...stamp,
      type: 'session:turn_completed',
      sequenceNumber: 4,
      stopReason: 'aborted',
      interruption: { reason: 'aborted' },
      tokensUsed: { input: 8, output: 0 },
    });
    store.handleReviewInput('', { escape: true });
    expect(store.getSnapshot().review?.stop).toBe(first?.stop);
    store.handleReviewInput('', { downArrow: true });
    store.handleReviewInput('', { return: true });
    const second = store.getSnapshot().review;
    expect(second?.stop).not.toBe(first?.stop);
    expect(JSON.stringify(second?.document?.preview)).toContain('Saved through the stop');
  });
});
