/**
 * A call the reviewer approved in place of a card says so on its row, with one fixed word ([ADR-0158](../../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 10); the store keeps one reviewer state, and a sealed store keeps nothing.
 */
import { describe, expect, it } from 'vitest';

import { ReviewerState } from '../../chat/reviewer-state.js';
import { toolCallText } from './chat-projection.js';
import { createChatStore } from './chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

const call = { id: 'c1', toolId: 'run_command', resolved: true, success: true } as const;

function store() {
  return createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
}

describe('the row of a call the reviewer approved', () => {
  it('says `reviewed` after the call is marked, and not before', () => {
    const chat = store();
    chat.applyToolLiveEvent({ phase: 'started', callId: 'c1', toolId: 'run_command' });
    expect(toolCallText(call, chat.getSnapshot().toolDisplays.get('c1'))).not.toContain('reviewed');
    chat.markReviewed('c1');
    expect(toolCallText(call, chat.getSnapshot().toolDisplays.get('c1'))).toMatch(/ · reviewed$/u);
  });

  it('survives the events that follow: the completion keeps the mark', () => {
    const chat = store();
    chat.applyToolLiveEvent({ phase: 'started', callId: 'c1', toolId: 'run_command' });
    chat.markReviewed('c1');
    chat.applyToolLiveEvent({
      phase: 'completed',
      callId: 'c1',
      toolId: 'run_command',
      outcome: 'success',
    });
    expect(chat.getSnapshot().toolDisplays.get('c1')?.reviewed).toBe(true);
  });

  it('keeps what the row already shows: the mark adds a word and takes nothing away', () => {
    const chat = store();
    chat.applyToolLiveEvent({ phase: 'started', callId: 'c1', toolId: 'run_command' });
    chat.applyToolLiveEvent({
      phase: 'preview',
      callId: 'c1',
      toolId: 'run_command',
      preview: { kind: 'operation', target: 'git push --force origin main', fields: [] },
    });
    const before = chat.getSnapshot().toolDisplays.get('c1');
    expect(before?.target).toBe('git push --force origin main');
    chat.markReviewed('c1');
    expect(chat.getSnapshot().toolDisplays.get('c1')).toEqual({ ...before, reviewed: true });
  });

  it('can be marked before the call’s first event (the hook decides before the row exists)', () => {
    const chat = store();
    chat.markReviewed('early');
    expect(chat.getSnapshot().toolDisplays.get('early')).toMatchObject({
      callId: 'early',
      reviewed: true,
    });
  });

  it('marks only the call it was given', () => {
    const chat = store();
    chat.applyToolLiveEvent({ phase: 'started', callId: 'c1', toolId: 'run_command' });
    chat.applyToolLiveEvent({ phase: 'started', callId: 'c2', toolId: 'run_command' });
    chat.markReviewed('c2');
    expect(chat.getSnapshot().toolDisplays.get('c1')?.reviewed).toBeUndefined();
    expect(chat.getSnapshot().toolDisplays.get('c2')?.reviewed).toBe(true);
  });

  it('keeps nothing once the store is sealed', () => {
    const chat = store();
    chat.sealToolPreviews();
    chat.markReviewed('late');
    expect(chat.getSnapshot().toolDisplays.size).toBe(0);
  });
});

describe('the reviewer state of a chat store', () => {
  it('is one per store, and a new store starts fresh', () => {
    const one = store();
    const two = store();
    expect(one.reviewerState).toBeInstanceOf(ReviewerState);
    expect(one.reviewerState).not.toBe(two.reviewerState);
    one.reviewerState.beginTurn(['push my branch']);
    expect(one.reviewerState.window()).toEqual(['push my branch']);
    expect(two.reviewerState.window()).toEqual([]);
  });
});
