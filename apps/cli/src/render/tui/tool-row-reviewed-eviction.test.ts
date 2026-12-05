/**
 * A command the reviewer let run has no card, so its row is the only place the person sees that a second model answered
 * ([ADR-0158](../../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 10): the mark
 * outlives the window of 64 tool displays a chat keeps, as a summary, and is itself bounded.
 */
import { REVIEWER_BOUNDS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { toolCallText } from './chat-projection.js';
import { createChatStore } from './chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

const store = () => createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
const run = (chat: ReturnType<typeof store>, id: string): void => {
  chat.applyToolLiveEvent({ phase: 'started', callId: id, toolId: 'run_command' });
  chat.applyToolLiveEvent({
    phase: 'completed',
    callId: id,
    toolId: 'run_command',
    outcome: 'success',
  });
};

describe('the mark of a reviewed call after 64 more tool calls', () => {
  it('is still on its row, while an unmarked call of the same age is gone', () => {
    const chat = store();
    run(chat, 'plain');
    run(chat, 'reviewed');
    chat.markReviewed('reviewed');
    for (let index = 0; index < 70; index += 1) run(chat, `later-${String(index)}`);
    const displays = chat.getSnapshot().toolDisplays;
    expect(displays.has('plain'), 'an ordinary display is evicted as before').toBe(false);
    expect(displays.get('reviewed')?.reviewed).toBe(true);
    expect(
      toolCallText(
        { id: 'reviewed', toolId: 'run_command', resolved: true, success: true },
        displays.get('reviewed'),
      ),
    ).toMatch(/ · reviewed$/u);
    // The window of ordinary displays is unchanged: the newest 64, and the marked one outside it.
    expect(displays.size).toBe(65);
  });

  it('drops the document it no longer needs, and keeps what the row shows', () => {
    const chat = store();
    chat.applyToolLiveEvent({ phase: 'started', callId: 'reviewed', toolId: 'run_command' });
    chat.applyToolLiveEvent({
      phase: 'preview',
      callId: 'reviewed',
      toolId: 'run_command',
      preview: { kind: 'operation', target: 'git push --force origin main', fields: [] },
    });
    chat.markReviewed('reviewed');
    for (let index = 0; index < 70; index += 1) run(chat, `later-${String(index)}`);
    const kept = chat.getSnapshot().toolDisplays.get('reviewed');
    expect(kept?.document).toBeUndefined();
    expect(kept?.target).toBe('git push --force origin main');
  });

  it('is bounded by the most calls a chat’s reviewer may make', () => {
    const chat = store();
    const most = REVIEWER_BOUNDS.maxCalls.max;
    for (let index = 0; index < most + 5; index += 1) {
      const id = `reviewed-${String(index)}`;
      chat.markReviewed(id);
      run(chat, id);
    }
    const reviewed = [...chat.getSnapshot().toolDisplays.values()].filter(
      (display) => display.reviewed === true,
    );
    expect(reviewed).toHaveLength(most);
    expect(chat.getSnapshot().toolDisplays.has('reviewed-0'), 'the oldest goes first').toBe(false);
    expect(chat.getSnapshot().toolDisplays.has(`reviewed-${String(most + 4)}`)).toBe(true);
  });
});
