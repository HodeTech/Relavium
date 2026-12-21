import { cleanup, render } from 'ink-testing-library';
import { afterEach, expect, it, vi } from 'vitest';
import { createChatStore } from './chat-store.js';
import { decisionReadingKey, useDecisionScroll } from './decision-scroll.js';
import { groupToolCalls, noteMode } from './tool-groups.js';
import { transcriptRows } from './chat-projection.js';
import { chatGrid } from './chat-grid.js';
import { NO_OVERLAYS } from './overlay-flags.js';
import { INITIAL_SCROLL, type ScrollState } from './scroll.js';
import { FULLSCREEN_TRANSCRIPT_BOUND } from './session-view-model.js';
import { instructionRequest } from './surface-matrix/instruction-fixture.js';

afterEach(cleanup);
const makeStore = () => createChatStore(false, undefined, FULLSCREEN_TRANSCRIPT_BOUND);

it('leaves End to editors and inspection screens, and all navigation to instruction consent', async () => {
  const store = makeStore();
  const key = () => decisionReadingKey(store.getSnapshot());
  expect(key()).toBeUndefined();
  store.bindReviewVisibility(() => true);
  const approval = store.requestApproval(
    {
      toolId: 'write_file',
      action: 'fs_write',
      preview: { path: 'notes.md' },
      unredactedPreview: { path: 'notes.md' },
    },
    false,
  );
  expect(key()).toBe('End');
  store.handleReviewInput('v', {});
  expect(key()).toBeUndefined();
  store.handleReviewInput('b', {});
  expect(key()).toBe('End');
  store.handleReviewInput('r', { ctrl: true });
  expect(key()).toBe('PgDn');
  store.sealToolPreviews();
  await expect(approval).rejects.toMatchObject({ name: 'AbortError' });

  const request = makeStore();
  const controller = new AbortController();
  const pending = request.requestInstructionConsent(instructionRequest(), controller.signal);
  expect(request.getSnapshot().instructionConsent).toBeDefined();
  expect(decisionReadingKey(request.getSnapshot())).toBeUndefined();
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
});

it.each([true, false])(
  'routes keys and in-bounds wheel motion only for a visible decision (following=%s)',
  async (following) => {
    const store = makeStore();
    const controller = new AbortController();
    const answer = store.requestCheckpoint({ rounds: 32, interval: 32 }, controller.signal);
    const measured = {
      current: { height: 10, width: 70, totalLines: 100, top: 3, left: 8, boxLeft: 0 },
    };
    const scroll: { current: ScrollState } = {
      current: following ? INITIAL_SCROLL : { following: false, offset: 45 },
    };
    const foreign = vi.spyOn(store, 'noteForeignInput');
    let popup = false;
    let reader: ReturnType<typeof useDecisionScroll> | undefined;
    const apply = (state: ScrollState) => {
      scroll.current = state;
    };
    function Probe() {
      reader = useDecisionScroll({
        store,
        columns: 80,
        notes: 'keyboard',
        plain: true,
        expanded: () => new Set(),
        measured,
        overlays: () => ({ ...NO_OVERLAYS, popup }),
        geometry: () => measured.current,
        scroll,
        apply,
      });
      return null;
    }
    const tree = render(<Probe />);
    try {
      await vi.waitFor(() => expect(reader).toBeDefined());
      if (!reader) throw new Error('Missing reader');
      expect(decisionReadingKey(store.getSnapshot())).toBe('End');
      popup = true;
      expect(reader.key({ pageUp: true })).toBe(false);
      popup = false;
      expect(reader.wheel({ row: 3, column: 2, direction: 'up' })).toBe(false);
      expect(foreign).not.toHaveBeenCalled();
      expect(reader.key({ pageUp: true })).toBe(true);
      expect(scroll.current).toEqual({ following: false, offset: following ? 81 : 36 });
      expect(reader.wheel({ row: 4, column: 2, direction: 'up' })).toBe(true);
      expect(foreign).toHaveBeenCalledTimes(2);
      const before = scroll.current;
      controller.abort();
      await expect(answer).rejects.toMatchObject({ name: 'AbortError' });
      expect(scroll.current).toEqual(following ? INITIAL_SCROLL : before);
      expect(reader.key({ pageDown: true })).toBe(false);
    } finally {
      controller.abort();
      tree.unmount();
    }
  },
);

it('keeps a decision reader on the same message when a resize disables keyboard details', async () => {
  const store = makeStore();
  store.notice('Detailed receipt. '.repeat(14), undefined, 'Receipt');
  for (let i = 0; i < 24; i++) store.notice('Separate row ' + i);
  const scroll: { current: ScrollState } = { current: { following: false, offset: 10 } };
  const abort = new AbortController();
  const decision = store.requestCheckpoint({ rounds: 32, interval: 32 }, abort.signal);
  const measured = {
    current: { height: 10, width: 80, totalLines: 25, top: 3, left: 8, boxLeft: 0 },
  };
  const expanded = new Set<string>();
  function Probe({ columns, rows }: { columns: number; rows: number }) {
    useDecisionScroll({
      store,
      columns,
      notes: noteMode(false, columns, rows),
      plain: true,
      expanded: () => expanded,
      measured,
      overlays: () => NO_OVERLAYS,
      geometry: () => measured.current,
      scroll,
      apply: (s) => {
        scroll.current = s;
      },
    });
    return null;
  }
  const tree = render(<Probe columns={80} rows={24} />);
  try {
    for (const [cols, rows] of [
      [80, 20],
      [54, 24],
      [80, 24],
    ] as const) {
      tree.rerender(<Probe columns={cols} rows={rows} />);
      const view = groupToolCalls(
        store.getSnapshot().state.transcript,
        expanded,
        undefined,
        noteMode(false, cols, rows),
      );
      const lines = transcriptRows(view, chatGrid(cols));
      await vi.waitFor(() => expect(lines[scroll.current.offset]?.text).toBe('Separate row 9'));
    }
    expect(store.getSnapshot().checkpoint).toBeDefined();
  } finally {
    abort.abort();
    await expect(decision).rejects.toMatchObject({ name: 'AbortError' });
    tree.unmount();
  }
});
