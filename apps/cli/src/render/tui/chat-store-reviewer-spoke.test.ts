/**
 * An `ask_user` question the person answers or skips is their last word on what came before it
 * ([ADR-0158](../../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 3): the answer is
 * not in the window the reviewer reads (section 4 keeps it out), and it may have withdrawn the request, so the words typed before it are spent. A
 * question that is stopped (a cancel) is not an answer and spends nothing.
 */
import type { AskUserRequest } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createChatStore, type ChatStoreController } from './chat-store.js';
import { QUESTION_SETTLE_MS } from './question-card-model.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

const REQUEST: AskUserRequest = {
  questions: [
    {
      header: 'Push',
      question: 'Delete origin/old-x?',
      multiSelect: false,
      options: [
        { label: 'Yes', description: 'Delete it' },
        { label: 'No', description: 'Keep it' },
      ],
    },
  ],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] });
});
afterEach(() => {
  vi.useRealTimers();
});

const store = (): ChatStoreController => createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);

describe('a question the person answers', () => {
  it('spends the words typed before it, and leaves the turn open to the reviewer', async () => {
    const s = store();
    s.reviewerState.beginTurn(['clean up the old remote branches']);
    expect(s.reviewerState.window()).toEqual(['clean up the old remote branches']);
    const pending = s.requestQuestion(REQUEST);
    vi.advanceTimersByTime(QUESTION_SETTLE_MS);
    s.bindQuestionVisibility(() => true);
    s.handleReviewInput('s', { ctrl: true });
    expect(await pending).toEqual({ kind: 'skipped' });
    expect(s.reviewerState.window()).toEqual([]);
    expect(s.reviewerState.turnRejected, 'an answer is not a refusal').toBe(false);
  });

  it('a stop is not an answer: the words stay', async () => {
    const s = store();
    s.reviewerState.beginTurn(['clean up the old remote branches']);
    const controller = new AbortController();
    const pending = s.requestQuestion(REQUEST, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(s.reviewerState.window()).toEqual(['clean up the old remote branches']);
  });
});
