/**
 * The reviewer reads the person's words from the queue ([ADR-0158](../../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 4): a released group carries one entry per message, in order, and a message that is not eligible typed evidence is an `undefined` entry
 * (it still ends the words before it), where the Notes' own list leaves it out.
 */
import { describe, expect, it, vi } from 'vitest';

import type { SubmittedNoteSource } from '../../notes/quote-sources.js';
import { createChatStore } from './chat-store.js';
import { releaseQueuedDrafts, type QueuedTurnAdmission } from './queue-host.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';
import { enqueueDraft, EMPTY_QUEUE, settleQueueTurn, type QueueState } from './type-ahead-queue.js';

function add(state: QueueState, text: string, noteEligible: boolean): QueueState {
  const result = enqueueDraft(state, text, [], noteEligible);
  if (typeof result === 'string') throw new Error(result);
  return result;
}

describe('a released queue group tells the reviewer which messages were typed', () => {
  it.each([true, false])(
    'separates deliberate release (%s) from Notes and reviewer eligibility',
    async (manual) => {
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const queued = add(add(add(EMPTY_QUEUE, 'first', true), 'pasted text', false), 'third', true);
      store.updateQueue(() => settleQueueTurn(queued, true));
      const submit = vi.fn(
        (
          _message: string,
          _display: string,
          _source: SubmittedNoteSource | undefined,
          admit: QueuedTurnAdmission,
        ) => {
          expect(admit.begin()).toBe(true);
          expect(admit.commit()).toBe(true);
          return Promise.resolve();
        },
      );
      expect(
        releaseQueuedDrafts({
          store,
          manual,
          reader: undefined,
          canRelease: () => true,
          canCommit: () => true,
          submit,
          recordHistory: vi.fn(),
          onError: vi.fn(),
        }),
      ).toBe(true);
      await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce());
      const admit = submit.mock.calls[0]?.[3];
      expect(admit?.manualInstruction).toBe(manual);
      expect(admit?.typedSources).toEqual([
        { text: 'first', fileMarkers: [] },
        undefined,
        { text: 'third', fileMarkers: [] },
      ]);
      expect(admit?.noteSources, 'the Notes list leaves the ineligible message out').toEqual([
        { text: 'first', fileMarkers: [] },
        { text: 'third', fileMarkers: [] },
      ]);
    },
  );
});
