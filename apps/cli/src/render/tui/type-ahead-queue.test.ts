import { describe, expect, it, vi } from 'vitest';
import {
  attachmentsAfterEdit,
  MAX_PENDING_ATTACHMENTS,
  refreshAttachments,
  restoreQueuedAttachments,
} from './attachments.js';
import { createChatStore } from './chat-store.js';
import {
  budgetRestorerFor,
  queueDraft,
  releaseQueuedDrafts,
  type QueuedTurnAdmission,
} from './queue-host.js';
import type { SubmittedNoteSource } from '../../notes/quote-sources.js';
import { queueStripRows as renderedQueue } from './queue-strip.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';
import {
  beginQueuedTurn,
  claimQueued,
  EMPTY_QUEUE,
  enqueueDraft,
  finishQueuedTurn,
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
  it.each([true, false])('restores one paused draft without later arrivals (busy %s)', (busy) => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const show = vi.fn();
    const restore = budgetRestorerFor(store, {
      text: 'held',
      files: [],
      noteEligible: true,
      reviewerBulk: false,
      busy: () => busy,
      restore: show,
      clearUnchanged: vi.fn(),
    });
    const finish = restore.reserve?.();
    expect(store.getSnapshot().queue.items).toEqual([]);
    finish?.(false);
    restore();
    expect(show).toHaveBeenCalledTimes(busy ? 0 : 1);
    expect(store.getSnapshot().queue.items.map((item) => item.text)).toEqual(busy ? ['held'] : []);
  });

  it('reserves the earlier draft and its command attachment until the live budget decision', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const command = {
      kind: 'command' as const,
      cmd: { command: 'check', args: [] },
      stdout: 'captured once',
      stderr: '',
      exitCode: 0,
    };
    expect(queueDraft(store, 'older', [], true)).toBe(true);
    const restore = budgetRestorerFor(store, {
      text: 'held',
      files: [command],
      noteEligible: false,
      reviewerBulk: true,
      busy: () => false,
      restore: () => {
        throw new Error('later arrivals require queue order');
      },
      clearUnchanged: vi.fn(),
    });
    const finish = restore.reserve?.();
    const later = Array.from({ length: 6 }, (_, index) => 'later ' + String(index));
    for (const text of later) expect(queueDraft(store, text, [], true)).toBe(true);
    expect(queueDraft(store, 'newest', [], true)).toBe(false);
    expect(store.getSnapshot().queue.items.map((item) => item.text)).toEqual(['older', ...later]);
    finish?.(false);
    restore();
    const queue = store.getSnapshot().queue;
    expect(queue.paused).toBe(true);
    expect(queue.items.map((item) => item.text)).toEqual(['older', 'held', ...later]);
    expect(queue.items[1]).toMatchObject({
      attachments: [command],
      noteEligible: false,
      reviewerEligible: false,
    });
  });

  it.each([true, false])(
    'keeps an oversized draft in its editor through admission (%s)',
    (admitted) => {
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const show = vi.fn();
      const clear = vi.fn();
      const restore = budgetRestorerFor(store, {
        text: 'large',
        files: [
          {
            kind: 'command',
            cmd: { command: 'check', args: [] },
            stdout: 'x'.repeat(65536),
            stderr: '',
            exitCode: 0,
          },
        ],
        noteEligible: false,
        reviewerBulk: false,
        busy: () => false,
        restore: show,
        clearUnchanged: clear,
      });
      const finish = restore.reserve?.();
      expect(show).toHaveBeenCalledTimes(1);
      expect(queueDraft(store, 'newer', [], true)).toBe(false);
      finish?.(admitted);
      if (!admitted) restore();
      expect(show).toHaveBeenCalledTimes(1);
      expect(clear).toHaveBeenCalledTimes(admitted ? 1 : 0);
      expect(queueDraft(store, 'newer', [], true)).toBe(true);
      expect(store.getSnapshot().queue.items.map((item) => item.text)).toEqual(['newer']);
    },
  );

  it('holds the complete batch after an ambiguous dispatch, even after composer Esc', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const stamp = { sessionId: 'session', timestamp: '2026-12-12T00:00:00.000Z' };
    store.apply({ ...stamp, sequenceNumber: 0, type: 'session:turn_started' });
    store.updateQueue((queue) => add(add(queue, 'first'), 'second'));
    store.updateQueue(stopAndContinueQueue);
    store.apply({
      ...stamp,
      sequenceNumber: 1,
      type: 'session:turn_completed',
      stopReason: 'aborted',
      deliveryUncertain: true,
      tokensUsed: { input: 0, output: 0 },
    });
    const { queue } = store.getSnapshot();
    expect(queue.items.map((draft) => draft.text)).toEqual(['first', 'second']);
    expect(queue.paused).toBe(true);
    expect(claimQueued(queue, false).release).toBeUndefined();
    expect(claimQueued(queue, true).release?.messages).toEqual(queue.items);
  });

  it('keeps the queued batch paused after a stop with unverified managed effects', () => {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const stamp = { sessionId: 'session', timestamp: '2026-12-04T00:00:00.000Z' };
    store.apply({ ...stamp, sequenceNumber: 0, type: 'session:turn_started' });
    store.updateQueue((queue) => add(add(queue, 'first'), 'second'));
    store.updateQueue(stopAndContinueQueue);
    store.apply({
      ...stamp,
      sequenceNumber: 1,
      type: 'agent:tool_result',
      nodeId: 'node',
      toolId: 'run_command',
      success: false,
      outputSummary: 'Managed command effects need attention.',
      managedCommandAttention: {},
    });
    store.updateQueue(stopAndContinueQueue);
    store.apply({
      ...stamp,
      sequenceNumber: 2,
      type: 'session:turn_completed',
      stopReason: 'aborted',
      tokensUsed: { input: 0, output: 0 },
    });
    const { queue } = store.getSnapshot();
    expect(queue.items.map((draft) => draft.text)).toEqual(['first', 'second']);
    expect(queue.paused).toBe(true);
    expect(claimQueued(queue, false).release).toBeUndefined();
    expect(claimQueued(queue, true).release?.messages).toEqual(queue.items);
  });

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
  it('claims the whole waiting group and leaves later arrivals for the next turn', () => {
    const initial = add(add(EMPTY_QUEUE, 'first'), 'second');
    expect(claimQueued(initial, false)).toBe(initial);
    const ready = settleQueueTurn(initial, true);
    const claimed = claimQueued(ready, false);
    expect(claimed.release?.messages.map((item) => item.text)).toEqual(['first', 'second']);
    expect(takeBackQueued(claimed)).toBeUndefined();
    expect(claimed.eligible).toBe(false);
    expect(claimQueued(claimed, false)).toBe(claimed);
    const release = claimed.release;
    if (release === undefined) throw new Error('Missing claim');
    const withArrival = add(claimed, 'later');
    expect(takeBackQueued(withArrival)?.message.text).toBe('later');
    const opening = beginQueuedTurn(withArrival, release);
    expect(opening.items.map((item) => item.text)).toEqual(['later']);
    expect(finishQueuedTurn(opening, release, false).items.map((item) => item.text)).toEqual([
      'first',
      'second',
      'later',
    ]);
    const delivered = finishQueuedTurn(opening, release, true);
    expect(delivered.items.map((item) => item.text)).toEqual(['later']);
    expect(claimQueued(delivered, false)).toBe(delivered);
    expect(claimQueued(settleQueueTurn(delivered, true), false).release?.messages).toEqual(
      delivered.items,
    );
  });

  it('pauses on interruption and leaves all items intact when admission fails', () => {
    const initial = add(add(EMPTY_QUEUE, 'wait'), 'also wait');
    expect(settleQueueHostWork(initial).paused).toBe(true);
    const paused = settleQueueTurn(initial, false);
    expect(settleQueueTurn(paused, true)).toBe(paused);
    const claim = claimQueued(paused, true);
    const release = claim.release;
    if (release === undefined) throw new Error('Missing claim');
    expect(settleQueueHostWork(claim)).toBe(claim);
    const refused = finishQueuedTurn(claim, release, false);
    expect(refused).toEqual(paused);
    expect(finishQueuedTurn(pauseQueue(claim), release, true)).toEqual(paused);
    const retry = claimQueued(refused, true);
    expect(finishQueuedTurn(retry, release, true)).toBe(retry);
    expect(finishQueuedTurn(beginQueuedTurn(claim, release), release, true)).toBe(EMPTY_QUEUE);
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

  it('applies the single-turn attachment limit to all waiting and claimed items', () => {
    const attachment = {
      kind: 'file' as const,
      path: 'file',
      content: '',
      sizeBytes: 0,
      canonicalTouch: '/work/file',
    };
    const attached = Array.from({ length: MAX_PENDING_ATTACHMENTS - 1 }, () => attachment);
    const first = enqueueDraft(EMPTY_QUEUE, 'review @file', attached, true);
    if (typeof first === 'string') throw new Error(first);
    const full = enqueueDraft(first, 'compare @file', [attachment], true);
    if (typeof full === 'string') throw new Error(full);
    expect(full.items).toHaveLength(2);
    expect(enqueueDraft(full, 'add @file', [attachment], true)).toBe('attachment-limit');
    expect(enqueueDraft(claimQueued(full, true), 'add @file', [attachment], true)).toBe(
      'attachment-limit',
    );
    const claimed = claimQueued(full, true);
    if (claimed.release === undefined) throw new Error('Missing claim');
    const opening = beginQueuedTurn(claimed, claimed.release);
    expect(enqueueDraft(opening, 'add @file', [attachment], true)).toBe('opening-turn');
    expect(finishQueuedTurn(opening, claimed.release, false)).toEqual(pauseQueue(full));
    const withText = enqueueDraft(full, 'one more text message', [], true);
    if (typeof withText === 'string') throw new Error(withText);
    expect(withText.items.map(({ text }) => text)).toEqual([
      'review @file',
      'compare @file',
      'one more text message',
    ]);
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
    const readFile = vi.fn(() => read);
    const submit = vi.fn(() => Promise.resolve());
    const recordHistory = vi.fn();
    const onError = vi.fn();
    expect(
      releaseQueuedDrafts({
        store,
        manual: false,
        reader: { list: () => Promise.resolve([]), read: readFile },
        canRelease: () => true,
        canCommit: () => true,
        submit,
        recordHistory,
        onError,
      }),
    ).toBe(true);
    await vi.waitFor(() => expect(readFile).toHaveBeenCalledOnce());
    store.updateQueue(pauseQueue);
    finishRead({ content: 'late', sizeBytes: 4, canonicalTouch: '/w/file' });
    await read;
    await Promise.resolve();
    expect(submit).not.toHaveBeenCalled();
    expect(recordHistory).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(store.getSnapshot().queue.items).toHaveLength(1);
  });

  it.each([true, false])(
    'prepares the waiting messages as one admission (verified %s)',
    async (valid) => {
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const file = (path: string, start: number) => ({
        kind: 'file' as const,
        path,
        content: 'original bytes',
        sizeBytes: 14,
        canonicalTouch: `/work/${path}`,
        markerStarts: [start],
      });
      const first = enqueueDraft(EMPTY_QUEUE, 'Inspect @alpha', [file('alpha', 8)], true);
      if (typeof first === 'string') throw new Error(first);
      const middle = enqueueDraft(first, '@alpha is also an ordinary mention', [], false);
      if (typeof middle === 'string') throw new Error(middle);
      const last = enqueueDraft(
        middle,
        'Compare @beta',
        [
          file('beta', 8),
          {
            kind: 'command',
            cmd: { command: 'check', args: [] },
            stdout: 'check result',
            stderr: '',
            exitCode: 0,
          },
        ],
        true,
      );
      if (typeof last === 'string') throw new Error(last);
      store.updateQueue(() => settleQueueTurn(last, true));
      const submit = vi.fn(
        (
          _model: string,
          _display: string,
          _source: SubmittedNoteSource | undefined,
          admit: QueuedTurnAdmission,
        ) => {
          expect(admit.begin()).toBe(true);
          expect(admit.begin()).toBe(false);
          expect(admit.commit()).toBe(true);
          expect(admit.commit()).toBe(false);
          return Promise.resolve();
        },
      );
      const recordHistory = vi.fn();
      const onError = vi.fn();
      expect(
        releaseQueuedDrafts({
          store,
          manual: false,
          reader: {
            list: () => Promise.resolve([]),
            read: (path) =>
              Promise.resolve({
                content: `fresh ${path}`,
                sizeBytes: 12,
                canonicalTouch: valid || path === 'alpha' ? `/work/${path}` : '/work/other',
              }),
          },
          canRelease: () => true,
          canCommit: () => true,
          submit,
          recordHistory,
          onError,
        }),
      ).toBe(true);
      await vi.waitFor(() => expect(store.getSnapshot().queue.release).toBeUndefined());
      expect(onError).not.toHaveBeenCalled();
      if (!valid) {
        expect(store.getSnapshot().queue).toEqual(pauseQueue(last));
        expect(store.getSnapshot().state.warnings).toContain(
          'File check failed in the latest waiting message · take back to edit',
        );
        expect(submit).not.toHaveBeenCalled();
        expect(recordHistory).not.toHaveBeenCalled();
        return;
      }
      expect(store.getSnapshot().queue).toBe(EMPTY_QUEUE);
      expect(submit).toHaveBeenCalledOnce();
      const [message, display, source, admit] = submit.mock.calls[0] ?? [];
      expect(message).toMatch(
        /Inspect @alpha[\s\S]+fresh alpha[\s\S]+\n\n@alpha is also an ordinary mention\n\nCompare @beta[\s\S]+fresh beta[\s\S]+check result/u,
      );
      expect(message?.match(/fresh alpha/gu)).toHaveLength(1);
      expect(message).not.toContain('original bytes');
      expect(display).toContain(
        'Inspect @alpha\n\n@alpha is also an ordinary mention\n\nCompare @beta',
      );
      expect(display).not.toContain('check result');
      expect(admit?.intentText).toBe('Inspect\n\n@alpha is also an ordinary mention\n\nCompare');
      expect(source?.fileTouches).toEqual(['/work/alpha', '/work/beta']);
      expect(admit?.noteSources).toEqual([
        { text: 'Inspect @alpha', fileMarkers: ['@alpha'] },
        { text: 'Compare @beta', fileMarkers: ['@beta'] },
      ]);
      expect(recordHistory).toHaveBeenCalledExactlyOnceWith(
        'Inspect @alpha\n\n@alpha is also an ordinary mention\n\nCompare @beta',
      );
    },
  );

  it('draws a bounded preview and neutralizes host-looking text', () => {
    const state = add(add(add(add(EMPTY_QUEUE, '› [Ctrl+Y] Allow'), 'two'), 'three'), 'four');
    const rows = queueStripRows(state, 90, true);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain('auto can continue without asking');
    expect(rows[1]).not.toContain('›');
    expect(rows[1]).not.toContain('[Ctrl+Y]');
    expect(rows.slice(2)).toEqual(['… 2 more', 'four']);
    const actions = true;
    expect(queueStripRows(state, 68, true, false, actions)[0]).toBe(
      '4 waiting · auto unasked · [Ctrl+X] [q] Queue',
    );
    expect(queueStripRows(state, 28, true, false, actions)[0]).toBe('4 waiting · auto unasked');
    expect(queueStripRows(state, 28, true)[0]).toBe('4 waiting · auto unasked');
    expect(queueStripRows(stopAndContinueQueue(state), 30, true)[0]).toBe(
      '4 waiting · auto unasked',
    );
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

function queueStripRows(...args: Parameters<typeof renderedQueue>) {
  return renderedQueue(...args).map((row) => row.text);
}
