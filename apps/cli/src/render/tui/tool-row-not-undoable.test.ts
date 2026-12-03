/**
 * In `auto` a file operation undo does not cover runs without a card (ADR-0174 §1, plan 2.2), so the transcript row is where the person learns it:
 * a call whose undo coverage is `uncovered` says `not undoable` and why, and a covered one says nothing of undo.
 */
import { describe, expect, it } from 'vitest';

import { createChatStore } from './chat-store.js';
import { toolCallText } from './chat-projection.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

function rowAfter(undoUncovered?: 'undo_off' | 'file_over_8_mib' | 'store_full'): string {
  const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  store.applyToolLiveEvent({ phase: 'started', callId: 'c1', toolId: 'move_file' });
  store.applyToolLiveEvent({
    phase: 'preview',
    callId: 'c1',
    toolId: 'move_file',
    preview: { kind: 'operation', target: 'src/a.ts', fields: [] },
  });
  store.applyToolLiveEvent({
    phase: 'completed',
    callId: 'c1',
    toolId: 'move_file',
    outcome: 'success',
    ...(undoUncovered === undefined ? {} : { undoUncovered }),
  });
  const display = store.getSnapshot().toolDisplays.get('c1');
  return toolCallText({ id: 'c1', toolId: 'move_file', resolved: true, success: true }, display);
}

describe('a call undo does not cover says so on its row', () => {
  it.each([
    ['undo_off', 'undo is off'],
    ['file_over_8_mib', 'file over 8 MiB'],
    ['store_full', 'undo store full'],
  ] as const)('%s: `not undoable · %s`', (reason, words) => {
    expect(rowAfter(reason)).toContain(`not undoable · ${words}`);
  });

  it('a covered call says nothing of undo', () => {
    expect(rowAfter()).not.toContain('undoable');
  });
});
