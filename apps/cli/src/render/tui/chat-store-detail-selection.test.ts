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
