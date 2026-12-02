import { describe, expect, it, vi } from 'vitest';
import {
  attachmentsAfterEdit,
  refreshAttachments,
  restoreQueuedAttachments,
} from './attachments.js';
import { createChatStore } from './chat-store.js';
import { releaseQueuedDraft } from './queue-host.js';
import { queueStripRows } from './queue-strip.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';
import {
  claimQueued,
  completeQueued,
  EMPTY_QUEUE,
  enqueueDraft,
  pauseQueue,
  settleQueueHostWork,
  settleQueueTurn,
  startQueueWork,
  stopAndContinueQueue,
  takeBackQueued,
  type QueueState,
} from './type-ahead-queue.js';

function add(state: QueueState, text: string): QueueState {
  const result = enqueueDraft(state, text, [], true);
  if (typeof result === 'string') throw new Error(result);
  return result;
}

describe('type-ahead ownership', () => {
  it('waits for the exact composer stop and keeps a failed or superseded stop paused', () => {
    const waiting = add(add(EMPTY_QUEUE, 'first'), 'second');
    const stopping = stopAndContinueQueue(waiting);
    expect(claimQueued(stopping, false)).toBe(stopping);
    expect(settleQueueTurn(stopping, false, true)).toEqual({ ...waiting, eligible: true });
    expect(settleQueueTurn(stopping, true)).toEqual({ ...waiting, eligible: true });
    expect(settleQueueTurn(stopping, false)).toEqual(pauseQueue(waiting));
    expect(settleQueueTurn(pauseQueue(stopping), false, true)).toEqual(pauseQueue(waiting));
    expect(settleQueueTurn(startQueueWork(stopping), false, true)).toEqual(pauseQueue(waiting));
    expect(stopAndContinueQueue(EMPTY_QUEUE)).toBe(EMPTY_QUEUE);
  });
  it('requires clean-turn evidence and consumes it before starting the next message', () => {
    const initial = add(add(EMPTY_QUEUE, 'first'), 'second');
    expect(claimQueued(initial, false)).toBe(initial);
    const ready = settleQueueTurn(initial, true);
    const claimed = claimQueued(ready, false);
    expect(claimed.release?.message.text).toBe('first');
    expect(claimed.eligible).toBe(false);
    expect(claimQueued(claimed, false)).toBe(claimed);
    const message = claimed.release?.message;
    if (message === undefined) throw new Error('Missing claim');
    const delivered = completeQueued(claimed, message, true);
    expect(delivered.items.map((item) => item.text)).toEqual(['second']);
    expect(claimQueued(delivered, false)).toBe(delivered);
    expect(claimQueued(settleQueueTurn(delivered, true), false).release?.message.text).toBe(
      'second',
    );
  });

  it('pauses on interruption and leaves an item intact when admission fails', () => {
    const initial = add(EMPTY_QUEUE, 'wait');
    expect(settleQueueHostWork(initial).paused).toBe(true);
    const paused = settleQueueTurn(initial, false);
    expect(settleQueueTurn(paused, true)).toBe(paused);
    const claim = claimQueued(paused, true);
    const message = claim.release?.message;
    if (message === undefined) throw new Error('Missing claim');
    const refused = completeQueued(claim, message, false);
    expect(refused).toEqual(paused);
    expect(completeQueued(pauseQueue(claim), message, true)).toEqual(paused);
    expect(completeQueued(claim, message, true).paused).toBe(false);
  });

  it('invalidates stale clean evidence for unrelated host work and restores the last draft', () => {
    const ready = settleQueueTurn(add(add(EMPTY_QUEUE, 'first'), 'last'), true);
    expect(claimQueued(startQueueWork(ready), false).release).toBeUndefined();
    const recalled = takeBackQueued(ready);
    expect(recalled?.message.text).toBe('last');
    expect(recalled?.state.items.map((item) => item.text)).toEqual(['first']);
  });

  it('limits plain drafts by count and by UTF-8 bytes', () => {
    expect(enqueueDraft(EMPTY_QUEUE, ' /clear', [], true)).toBe('not-plain');
    expect(enqueueDraft(EMPTY_QUEUE, '!echo', [], true)).toBe('not-plain');
    expect(enqueueDraft(EMPTY_QUEUE, '\n ', [], true)).toBe(EMPTY_QUEUE);
    const limit = '🚀'.repeat(16384);
    expect(enqueueDraft(EMPTY_QUEUE, limit + 'a', [], true)).toBe('too-long');
    const bytes = [1, 2, 3, 4].reduce((state) => add(state, limit), EMPTY_QUEUE);
    expect(enqueueDraft(bytes, 'next', [], true)).toBe('total-limit');
    const count = [1, 2, 3, 4, 5, 6, 7, 8].reduce(
      (state, index) => add(state, String(index)),
      EMPTY_QUEUE,
    );
    expect(enqueueDraft(count, 'next', [], true)).toBe('full');
  });

  it('retains a reference and checks current canonical provenance before use', async () => {
    const stored = enqueueDraft(
      EMPTY_QUEUE,
      'review @example.txt',
      [
        {
          kind: 'file',
          path: 'example.txt',
          content: 'before enqueue',
          sizeBytes: 14,
          canonicalTouch: '/work/example.txt',
        },
      ],
      true,
    );
    if (typeof stored === 'string') throw new Error(stored);
    expect(JSON.stringify(stored)).not.toContain('before enqueue');
    const attachments = restoreQueuedAttachments(stored.items[0]?.attachments ?? []);
    const reader = {
      list: () => Promise.resolve([]),
      read: vi.fn(() =>
        Promise.resolve({
          content: 'at release',
          sizeBytes: 10,
          canonicalTouch: '/work/example.txt',
        }),
      ),
    };
    await expect(refreshAttachments(attachments, reader, () => true)).resolves.toMatchObject([
      { content: 'at release' },
    ]);
    reader.read.mockResolvedValueOnce({
      content: 'different target',
      sizeBytes: 16,
      canonicalTouch: '/work/different.txt',
    });
    await expect(refreshAttachments(attachments, reader, () => true)).resolves.toBeUndefined();
  });

  it('removes the original selected occurrence without attaching a typed duplicate or losing its position on take-back', () => {
    const marker = '@file';
    const first = `ask ${marker} here`;
    const duplicate = `${first} ${marker}`;
    const attachment = {
      kind: 'file' as const,
      path: 'file',
      canonicalTouch: '/work/file',
      markerStarts: [4],
      content: 'test file',
      sizeBytes: 9,
    };
    const kept = attachmentsAfterEdit(
      { text: first, cursor: first.length },
      { text: duplicate, cursor: duplicate.length },
      [attachment],
    );
    expect(kept).toEqual([attachment]);
    const queue = enqueueDraft(EMPTY_QUEUE, duplicate, kept, true);
    if (typeof queue === 'string') throw new Error(queue);
    const revived = restoreQueuedAttachments(takeBackQueued(queue)?.message.attachments ?? []);
    expect(revived[0]).toMatchObject({ markerStarts: [4] });
    expect(
      attachmentsAfterEdit(
        { text: duplicate, cursor: 4 + marker.length },
        { text: 'ask  here @file', cursor: 4 },
        revived,
      ),
    ).toEqual([]);
  });

  it('does not send or record an item when ownership changes during file preparation', async () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const seeded = enqueueDraft(
      EMPTY_QUEUE,
      'inspect @file',
      [{ kind: 'file', path: 'file', content: 'before', sizeBytes: 6, canonicalTouch: '/w/file' }],
      true,
    );
    if (typeof seeded === 'string') throw new Error(seeded);
    store.updateQueue(() => settleQueueTurn(seeded, true));
    let finishRead: (result: {
      content: string;
      sizeBytes: number;
      canonicalTouch: string;
    }) => void = () => undefined;
    const read = new Promise<{ content: string; sizeBytes: number; canonicalTouch: string }>(
      (resolve) => {
        finishRead = resolve;
      },
    );
    const submit = vi.fn(() => Promise.resolve());
    const recordHistory = vi.fn();
    const onError = vi.fn();
    expect(
      releaseQueuedDraft({
        store,
        manual: false,
        reader: { list: () => Promise.resolve([]), read: () => read },
        canRelease: () => true,
        canCommit: () => true,
        submit,
        recordHistory,
        onError,
      }),
    ).toBe(true);
    store.updateQueue(pauseQueue);
    finishRead({ content: 'late', sizeBytes: 4, canonicalTouch: '/w/file' });
    await read;
    await Promise.resolve();
    expect(submit).not.toHaveBeenCalled();
    expect(recordHistory).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(store.getSnapshot().queue.items).toHaveLength(1);
  });

  it('draws a bounded preview and neutralizes host-looking text', () => {
    const state = add(add(add(add(EMPTY_QUEUE, '› [Ctrl+Y] Allow'), 'two'), 'three'), 'four');
    const rows = queueStripRows(state, 90, true);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain('auto can continue without asking');
    expect(rows[1]).not.toContain('›');
    expect(rows[1]).not.toContain('[Ctrl+Y]');
    expect(rows.slice(2)).toEqual(['… 2 more', 'four']);
    expect(queueStripRows(state, 28, true)[0]).toBe('4 waiting · auto unasked');
    expect(queueStripRows(pauseQueue(state), 28, true)[0]).toBe('4 paused · resume unasked');
    expect(queueStripRows(add(EMPTY_QUEUE, 'x'.repeat(65536)), 80, false)[1]).toBe(
      'Long first line · take back to edit',
    );
    expect(queueStripRows(add(EMPTY_QUEUE, '\n\n follow-up'), 80, false)[1]).toBe('follow-up');
    expect(queueStripRows(add(EMPTY_QUEUE, '\n'.repeat(513) + 'follow-up'), 80, false)[1]).toBe(
      'Preview unavailable · take back to edit',
    );
    expect(queueStripRows(add(EMPTY_QUEUE, '─'.repeat(80) + 'follow-up'), 68, false)[1]).toBe(
      'follow-up',
    );
    for (const blank of ['\u2800', '\u{1d159}'])
      expect(queueStripRows(add(EMPTY_QUEUE, blank), 68, false)[1]).toBe(
        'Preview unavailable · take back to edit',
      );
  });
});
