/**
 * The `/undo` popup's confirmed revert tells its host that the project changed, through the port's `markMutation`, which the chat wires to
 * the mode control (`chat-undo-pauses-verify.test.ts` pins that end: a live verify kind asks again). Here the popup is driven on a manual
 * clock to its confirmation line and answered with `Ctrl+Y`; the undo session is the real class with its reads and its revert faked, so the
 * test sees what the popup HANDS the session, and nothing reaches a disk.
 */
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { UndoApplyRefusal } from '../undo/plan.js';
import { describe, expect, it, vi } from 'vitest';

import type { UndoPlan } from '../undo/plan.js';
import type { UndoResult } from '../undo/revert.js';
import { ChatUndo } from '../undo/session.js';
import { CTRL, ENTER } from './doctor.test-support.js';
import { reportRig, settleWork } from './report.test-support.js';

/** Past the opening guard's settle and the line's dwell, well inside its window. */
const PAST_THE_DWELL_MS = 900;
/** Past the lockout (2 s) the key that armed the line starts. */
const PAST_THE_LOCKOUT_MS = 2100;

/** One checked change the undo would keep: enough of a plan for the popup to offer the revert (a plan with no rows offers nothing). */
const PLAN: UndoPlan = {
  from: 1,
  rows: [
    {
      entry: { v: 1, n: 1, t: 'entry', u: 1, at: 0, op: 'write', path: '/work/a.txt' },
      main: 'kept',
      directories: [],
      why: 'unreadable now',
    },
  ],
};
const RESULT: UndoResult = {
  id: 1,
  turn: 1,
  rows: [],
  files: 1,
  restored: 1,
  deleted: 0,
  skipped: 0,
  needsInspection: false,
};

/** The undo popup open on a chat whose session lists one turn, with the port's three callbacks recorded. */
function undoRig() {
  const session = new ChatUndo({
    home: '',
    workspace: '',
    sessionId: 'fixture',
    config: { enabled: true, retentionDays: 14, maxSessionMb: 256, maxStoreMb: 1024 },
  });
  const list = vi
    .spyOn(session, 'list')
    .mockResolvedValue([
      { turn: 1, at: 0, count: 1, released: false, operations: new Map([['write', 1]]) },
    ]);
  const preview = vi.spyOn(session, 'preview').mockResolvedValue(PLAN);
  // The revert reports its first change to the project the way the real one does: through the callback it is handed.
  const revert = vi.spyOn(session, 'revert').mockImplementation((_plan, onMutation) => {
    onMutation?.();
    return Promise.resolve(RESULT);
  });
  const markMutation = vi.fn<() => void>();
  const r = reportRig();
  const opened = r.open(
    { undo: { session, markMutation, applied: vi.fn(), needsInspection: vi.fn() } },
    { kind: 'undo' },
  );
  expect(opened.opened).toBe(true);
  return { r, revert, markMutation, list, preview };
}

describe('the undo popup’s confirmed revert', () => {
  it('hands the session the port’s markMutation, so the host hears of the change', async () => {
    const { r, revert, markMutation } = undoRig();
    r.show();
    await settleWork();
    r.show();
    r.clock.advance(PAST_THE_DWELL_MS);
    expect(r.content().kind, 'the turns are listed').toBe('list');

    // Choose the turn, let its plan be checked and read, and confirm: the line only Ctrl+Y answers.
    r.press('', ENTER);
    await settleWork();
    r.show();
    r.press('', ENTER);
    r.show();
    r.clock.advance(PAST_THE_LOCKOUT_MS);
    expect(markMutation, 'nothing changed before the answer').not.toHaveBeenCalled();
    r.press('y', CTRL);
    await settleWork();

    expect(revert).toHaveBeenCalledOnce();
    expect(revert.mock.calls[0]?.[0], 'the plan that was shown').toBe(PLAN);
    expect(revert.mock.calls[0]?.[1], 'the callback it was handed is the port’s').toBe(
      markMutation,
    );
    expect(markMutation, 'the host was told once').toHaveBeenCalledOnce();
    expect(r.words(), 'the result is on screen').toContain('1 restored');
  });
});

recordingCase(
  'records failed journal and inspection operations without logging a stale turn',
  async () => {
    await verifyRecording(
      ['storage_failed', 'access_failed', 'persistence_failed', 'persistence_failed'],
      async () => {
        for (const mode of ['list', 'preview', 'reserve', 'commit', 'gone'] as const) {
          const { r, list, preview, revert } = undoRig();
          if (mode === 'list') list.mockRejectedValueOnce(new Error('PRIVATE_LIST'));
          if (mode === 'preview') preview.mockRejectedValueOnce(new Error('PRIVATE_PREVIEW'));
          revert.mockRejectedValueOnce(
            mode === 'gone'
              ? new UndoApplyRefusal('gone now')
              : mode === 'reserve'
                ? new UndoApplyRefusal('needs inspection')
                : new Error('PRIVATE_WRITE'),
          );
          r.show();
          await settleWork();
          r.show();
          r.clock.advance(PAST_THE_DWELL_MS);
          if (mode !== 'list') {
            r.press('', ENTER);
            await settleWork();
            r.show();
            if (mode !== 'preview') {
              r.press('', ENTER);
              r.show();
              r.clock.advance(PAST_THE_LOCKOUT_MS);
              r.press('y', CTRL);
              await settleWork();
              expect(revert).toHaveBeenCalledOnce();
            }
          }
          expect(r.content().kind).toBe('error');
        }
      },
    );
  },
);
