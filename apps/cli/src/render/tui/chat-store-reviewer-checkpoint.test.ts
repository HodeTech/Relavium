/**
 * A stop at the continue checkpoint is the person's last word on what came before it
 * ([ADR-0158](../../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 3): the words they
 * typed earlier are spent, so a message typed after it is not read together with them. `continue` is not a refusal and spends nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createChatStore, type ChatStoreController } from './chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

const START = Date.parse('2026-11-19T10:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.useRealTimers();
});

const WORDS = ['force-push my branch feature/cart'];

function open(): ChatStoreController {
  const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  store.bindCheckpointVisibility(() => true);
  store.reviewerState.beginTurn(WORDS);
  void store.requestCheckpoint({ rounds: 32, interval: 32 });
  const frame = store.getSnapshot().checkpointFrame;
  if (frame !== undefined) store.acknowledgeCheckpointFrame(frame);
  return store;
}

describe('the continue checkpoint', () => {
  it('spends the typed words when the person stops it with Esc, and leaves the turn open to the reviewer', () => {
    const store = open();
    expect(store.reviewerState.window()).toEqual(WORDS);
    store.handleReviewInput('', { escape: true });
    expect(store.reviewerState.window()).toEqual([]);
    expect(store.reviewerState.turnRejected, 'a stop spends the words; it is not a refusal').toBe(
      false,
    );
  });

  it('spends them for Ctrl+N and for Ctrl+C alike', () => {
    for (const [input, key] of [
      ['n', { ctrl: true }],
      ['c', { ctrl: true }],
    ] as const) {
      const store = open();
      store.handleReviewInput(input, key);
      expect(store.reviewerState.window(), `Ctrl+${input}`).toEqual([]);
    }
  });

  it('keeps them when the person continues: it is not their word on the command', () => {
    const store = open();
    vi.advanceTimersByTime(5 * 60_000);
    store.handleReviewInput('y', { ctrl: true });
    expect(store.getSnapshot().checkpoint).toBeUndefined();
    expect(store.reviewerState.window()).toEqual(WORDS);
  });
});
