import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
/**
 * The `/cost` popup's state machine on a manual clock ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §3, §6; MVP-11 step 4b): the spend read in the popup's own work, `[r]` offered only when something is held, the release a confirmed step that
 * only `Ctrl+Y` answers through the host's chord guard, the in-flight re-check at the answer, the result, and nothing written anywhere but the popup.
 * The host's own guard layers are pinned by `doctor-session.test.ts` and `popup-chord-step.test.ts`; what is pinned here is that THIS popup's
 * step is one, that nothing but the chord reaches the release, and what the answer does.
 */
import { describe, expect, it, vi } from 'vitest';

import { CliError } from '../process/errors.js';
import { pauseForBudget } from './budget-pause.js';
import { COST_STEP } from './cost-popup.js';
import { CTRL, ENTER, ESC } from './doctor.test-support.js';
import { fittedLegendItems } from './frame-model.js';
import { popupLegend } from './popup-reducer.js';
import { CHORD_STEP_WINDOW_MS } from './popup-host.js';
import type { CostPort, CostReading, CostRelease } from './report-port.js';
import {
  costReading,
  costRow,
  fakeCost,
  reportRig,
  settleWork,
  type ReportRig,
} from './report.test-support.js';

// Built at runtime (no contiguous secret literal: leakwatch).
const SECRET = ['sk', 'ant', 'cost', 'ABCDEF1234567890XYZ'].join('-');

const ctrlY = (r: ReportRig): boolean => r.press('y', CTRL);

/** A cost port whose held amount a test moves between the reads (what a turn that finishes does), every call recorded in order. */
function movingCost(initial: number) {
  let held = initial;
  const calls: string[] = [];
  const read = vi.fn((): CostReading => {
    calls.push('read');
    return costReading(held);
  });
  const release = vi.fn((): CostRelease => {
    calls.push('release');
    const outcome = { durable: held, live: held };
    held = 0;
    return outcome;
  });
  const port: CostPort = { read, release };
  return { port, read, release, calls, hold: (to: number) => (held = to), heldNow: () => held };
}

/** `/cost` over a moving port: the first reading landed and the opening guard's settle time passed. */
async function openedMoving(initial: number, owner?: { failure: (cause: unknown) => void }) {
  const r = reportRig();
  const m = movingCost(initial);
  r.open(
    {
      cost: m.port,
      ...(owner === undefined ? {} : { workOwner: { ...owner, enter: (op) => op() } }),
    },
    { kind: 'cost', release: false },
  );
  r.show();
  await settleWork();
  r.clock.advance(600);
  return { r, m };
}

/** Open `/cost`, show its frame and let the read land; the opening guard's settle time passes. */
async function opened(held = 450, options: { durabilityBroken?: boolean } = {}) {
  const r = reportRig();
  const fake = fakeCost({ held, ...options });
  r.open({ cost: fake.port }, { kind: 'cost', release: false });
  r.show();
  await settleWork();
  r.clock.advance(600);
  return { r, fake };
}

/**
 * Press `[r]`, let the reading it takes land, let the line's frame be acknowledged and wait out `after` ms: the dwell of the line. Returns the
 * time of the acknowledgement.
 */
async function arm(r: ReportRig, after = 0): Promise<number> {
  r.press('r');
  await settleWork();
  r.show();
  const at = r.clock.now();
  r.clock.advance(after);
  return at;
}

describe('the unsent turn budget report', () => {
  it('is a check without a turn or a release, with a route back to settings', () => {
    const r = reportRig();
    const fake = fakeCost({ held: 450 });
    const checkBudget = vi
      .fn<NonNullable<CostPort['checkBudget']>>()
      .mockReturnValueOnce({
        kind: 'reached',
        used: 10240,
        cap: 10000,
        message: '10,240 of 10,000 tokens used · Next message paused',
      })
      .mockImplementationOnce(() => {
        throw new Error(SECRET);
      })
      .mockReturnValue({ kind: 'available', used: 10240, cap: 11000 });
    const cost = { ...fake.port, checkBudget };
    const review = vi.fn();
    const restore = vi.fn();
    expect(pauseForBudget(cost, (line) => r.open({ cost }, line), review, restore)).toBe(true);
    expect(restore).toHaveBeenCalledOnce();
    r.show();
    r.clock.advance(600);
    expect(r.words()).toContain('10,240 of 10,000');
    r.press('c');
    expect(r.words()).toContain('Cannot verify');
    expect(r.words()).not.toContain(SECRET);
    r.show();
    r.clock.advance(600);
    r.press('c');
    expect(r.words()).toContain('10,240 of 11,000');
    expect(r.words()).toContain('not been sent');
    r.show();
    r.clock.advance(600);
    r.press('b');
    expect(review).toHaveBeenCalledOnce();
    expect(r.host.getSnapshot().open).toBe(false);
    expect(fake.release).not.toHaveBeenCalled();
    expect(checkBudget).toHaveBeenCalledTimes(3);
  });
});

describe('the report (ADR-0148 §10)', () => {
  it.each(['key', 'command', 'release'])(
    'opens a read-only review of the original route and receipt (%s)',
    async (entry) => {
      const r = reportRig();
      const release = vi.fn();
      const read = () => ({
        ...costReading(),
        presentation: {
          receipts: [
            {
              localId: 'local-123',
              provider: 'fixture-ai',
              route: 'default',
              model: 'Lab/Model',
              amount: 345,
              at: 123000,
              status: 'uncertain' as const,
            },
          ],
        },
      });
      r.open(
        { cost: { read, release } },
        entry === 'command'
          ? { kind: 'cost', receipts: true }
          : { kind: 'cost', release: entry === 'release' },
      );
      r.show();
      await settleWork();
      r.clock.advance(600);
      if (entry === 'release') {
        expect(r.words()).toContain('cannot be released');
      } else {
        if (entry === 'key') {
          expect(r.controls()).toEqual(['v', 'c']);
          r.press('v');
          await settleWork();
        }
        expect(r.words()).toContain('Lab/Model');
        expect(r.words()).toContain('local-123');
        expect(r.words()).toContain('Outcome unknown');
      }
      ctrlY(r);
      expect(release).not.toHaveBeenCalled();
    },
  );
  it('keeps both receipt review and release discoverable on a long report', async () => {
    const r = reportRig();
    const read = () => ({
      ...costReading(450),
      presentation: {
        receipts: [
          {
            localId: 'receipt-1',
            provider: 'fixture',
            route: 'default',
            model: 'Lab/Model',
            amount: 345,
            at: 123000,
            status: 'uncertain' as const,
          },
        ],
      },
    });
    r.open({ cost: { read, release: vi.fn() } }, { kind: 'cost' });
    r.show();
    await settleWork();
    const frame = r.host.getSnapshot().frame;
    if (!frame) throw new Error('Missing cost frame');
    const keys = fittedLegendItems(popupLegend(frame, 5, 66), 66).map((item) =>
      'keys' in item ? item.keys : undefined,
    );
    expect(keys).toEqual(expect.arrayContaining(['v', 'r', 'c']));
  });
  it('reads in the work the popup starts: nothing is read while it opens or is drawn, and the step says loading until the reading lands', async () => {
    const r = reportRig();
    const fake = fakeCost({ held: 450 });
    r.open({ cost: fake.port }, { kind: 'cost', release: false });
    expect(fake.read).not.toHaveBeenCalled();
    expect(r.content().kind).toBe('loading');
    r.show();
    r.host.getSnapshot();
    expect(fake.read).not.toHaveBeenCalled();
    await settleWork();
    expect(fake.read).toHaveBeenCalledTimes(1);
    expect(r.content().kind).toBe('report');
    // Moving through it, drawing it again and a resize read nothing more.
    r.clock.advance(600);
    r.press('', { downArrow: true });
    r.show();
    r.host.resized(80, 24);
    expect(fake.read).toHaveBeenCalledTimes(1);
  });

  it('shows the total, the held estimate and the model, in the words of the notice', async () => {
    const { r } = await opened(450);
    const words = r.words();
    expect(words).toContain('Est. $0.0001');
    expect(words).toContain('claude-opus-4-8');
    expect(words).toContain('~$0.0000045 estimated, possibly billed');
  });

  it('offers [r] release held estimates only when something is held', async () => {
    const held = await opened(450);
    expect(held.r.controls()).toEqual(['r', 'c']);
    const frame = held.r.host.getSnapshot().frame;
    expect(frame && popupLegend(frame).items).toContainEqual({
      keys: 'r',
      verb: 'release held estimates',
    });

    const none = await opened(0);
    // Nothing held: the copy is the report's only control, and the release is not listed.
    expect(none.r.controls()).toEqual(['c']);
    const bare = none.r.host.getSnapshot().frame;
    expect(bare && JSON.stringify(popupLegend(bare).items)).not.toContain('release');
    expect(none.r.words()).not.toContain('release');
    // The key does nothing at all there: no step, no release, no notification.
    none.r.press('r');
    expect(none.r.step()).toBe(COST_STEP.cost);
    expect(none.fake.calls).toEqual(['read']);
    expect(none.r.notifications.getSnapshot().current).toBeUndefined();
  });

  it('offers no [r] for a record known not to be durable when nothing is held: the warning stays in the report, and the key does nothing', async () => {
    const { r, fake } = await opened(0, { durabilityBroken: true });
    expect(r.controls()).toEqual(['c']);
    expect(r.words()).toContain('could not be written durably');
    const frame = r.host.getSnapshot().frame;
    expect(frame && JSON.stringify(popupLegend(frame).items)).not.toContain('release');
    r.press('r');
    expect(r.step()).toBe(COST_STEP.cost);
    expect(fake.calls).toEqual(['read']);
    expect(r.notifications.getSnapshot().current).toBeUndefined();
  });

  it('a typed /cost --release with a broken record and nothing held still opens the (empty) release step, with the warning in the report behind it', async () => {
    const r = reportRig();
    const fake = fakeCost({ held: 0, durabilityBroken: true });
    r.open({ cost: fake.port }, { kind: 'cost', release: true });
    r.show();
    await settleWork();
    expect(r.step()).toBe(COST_STEP.release);
    expect(r.content().kind).toBe('empty');
    expect(r.words()).toContain(
      'Nothing is held against this session’s cap, so there is nothing to release.',
    );
    expect(r.content(COST_STEP.cost).kind).toBe('report');
    expect(r.words()).not.toContain('could not be written durably');
    r.clock.advance(600);
    r.press('', ESC);
    expect(r.step()).toBe(COST_STEP.cost);
    expect(r.words()).toContain('could not be written durably');
    expect(fake.release).not.toHaveBeenCalled();
  });

  it('offers [r] for what the live governor holds when the record could not be written, even where the rows hold nothing', async () => {
    const r = reportRig();
    const fake = fakeCost({ held: 700, durabilityBroken: true });
    // The rows of this reading hold nothing; the governor alone does.
    fake.read.mockImplementation(() =>
      costReading(0, { microcents: 700, durabilityBroken: true }, []),
    );
    r.open({ cost: fake.port }, { kind: 'cost', release: false });
    r.show();
    await settleWork();
    expect(r.controls()).toEqual(['r', 'c']);
    expect(r.words()).toContain('could not be written durably');
  });

  it('says a failed read by its CODE only, never its message, and tells the work owner', async () => {
    const r = reportRig();
    const failure = vi.fn();
    const read = vi.fn(() => {
      throw new CliError('invalid_invocation', `PRIVATE /tmp/session-db ${SECRET}`);
    });
    r.open(
      { cost: { read, release: vi.fn() }, workOwner: { failure, enter: (op) => op() } },
      { kind: 'cost', release: false },
    );
    r.show();
    await settleWork();
    expect(r.content().kind).toBe('error');
    expect(r.words()).toContain('Could not read the session cost: invalid_invocation');
    expect(r.words()).not.toContain('PRIVATE');
    expect(r.words()).not.toContain('/tmp');
    expect(r.words()).not.toContain(SECRET);
    expect(failure).toHaveBeenCalledOnce();
    expect(r.controls()).toEqual([]);
  });

  it('says a fault that is not ours as `unexpected error`', async () => {
    const r = reportRig();
    r.open(
      {
        cost: {
          read: () => {
            throw new TypeError('database is locked at /private/path');
          },
          release: vi.fn(),
        },
      },
      { kind: 'cost', release: false },
    );
    await settleWork();
    expect(r.words()).toContain('unexpected error');
    expect(r.words()).not.toContain('/private/path');
  });

  it('a typed /cost --release whose read fails says so on the release step, not "Reading the session cost" for ever', async () => {
    const r = reportRig();
    const failure = vi.fn();
    const read = vi.fn(() => {
      throw new CliError('invalid_invocation', `PRIVATE /tmp/session-db ${SECRET}`);
    });
    r.open(
      { cost: { read, release: vi.fn() }, workOwner: { failure, enter: (op) => op() } },
      { kind: 'cost', release: true },
    );
    r.show();
    // While it reads, the step on screen is the release step, loading.
    expect(r.step()).toBe(COST_STEP.release);
    expect(r.content().kind).toBe('loading');
    await settleWork();
    expect(r.step()).toBe(COST_STEP.release);
    expect(r.content(COST_STEP.release)).toEqual({
      kind: 'error',
      what: 'Could not read the session cost: invalid_invocation',
      next: 'Close this and try again.',
    });
    expect(r.words()).not.toContain('Reading the session cost');
    expect(r.words()).not.toContain('PRIVATE');
    expect(r.words()).not.toContain(SECRET);
    // The report behind it says the same and offers nothing, and nothing can be answered on the step that failed.
    expect(r.content(COST_STEP.cost).kind).toBe('error');
    expect(r.controls()).toEqual([]);
    r.clock.advance(2000);
    ctrlY(r);
    expect(failure).toHaveBeenCalledOnce();
  });

  it('lands nothing in a popup that has closed or been replaced (a stale run)', async () => {
    const r = reportRig();
    let release: (reading: ReturnType<typeof costReading>) => void = () => undefined;
    const slow = {
      read: () =>
        new Promise<ReturnType<typeof costReading>>((resolve) => {
          release = resolve;
        }),
      release: vi.fn(),
    };
    const first = r.open({ cost: slow }, { kind: 'cost', release: false });
    r.show();
    await settleWork();
    r.press('', ESC); // `Esc` on the first step closes it
    expect(r.host.getSnapshot().open).toBe(false);
    // A second popup opens on the same host, with a reading of its own.
    const second = fakeCost({ held: 0 });
    r.open({ cost: second.port }, { kind: 'cost', release: false });
    r.show();
    await settleWork();
    const before = r.words();
    expect(first.opened && second.read.mock.calls.length).toBe(1);
    // The first popup's read lands late, with a held estimate: it lands nowhere.
    release(costReading(9_999));
    await settleWork();
    expect(r.words()).toBe(before);
    expect(r.controls()).toEqual(['c']);
  });

  it('writes nothing into a notification: open, use and close leave the hint row empty', async () => {
    const { r } = await opened(450);
    r.press('', { downArrow: true });
    r.press('', ESC);
    expect(r.host.getSnapshot().open).toBe(false);
    expect(r.notifications.getSnapshot().current).toBeUndefined();
  });
});

describe('the release is a confirmed step (ADR-0148 §3, §6)', () => {
  it('[r] goes to a line that says what changes: the amount, that later turns can spend more, and that it cannot be undone', async () => {
    const { r, fake } = await opened(450);
    await arm(r);
    expect(r.step()).toBe(COST_STEP.release);
    const line = r.words().replaceAll(/\s+/gu, ' ');
    expect(line).toContain('lifts about $0.0000045');
    expect(line).toContain('estimated-but-unconfirmed spend from this session’s cap');
    expect(line).toContain('later turns can spend that much more');
    expect(line).toContain('It cannot be undone.');
    expect(fake.release).not.toHaveBeenCalled();
    // The line names only its own answer and the way back.
    const frame = r.host.getSnapshot().frame;
    const legend = frame && popupLegend(frame);
    expect(legend?.items).toEqual([{ keys: 'Ctrl+Y', verb: 'release' }]);
  });

  it.each([
    ['Enter', '', ENTER],
    ['y', 'y', {}],
    ['a plain letter', 'r', {}],
    ['Ctrl+N', 'n', CTRL],
    ['Ctrl+G', 'g', CTRL],
    ['Ctrl+R', 'r', CTRL],
    ['Ctrl+C', 'c', CTRL],
  ])('%s releases nothing: only Ctrl+Y answers the line', (_name, input, key) => {
    return (async () => {
      const { r, fake } = await opened(450);
      await arm(r, 900);
      r.press(input, key);
      expect(fake.release).not.toHaveBeenCalled();
      expect(fake.heldNow()).toBe(450);
      // Whatever it did to the popup, it did not carry the release out.
      expect(r.step()).not.toBe(COST_STEP.done);
    })();
  });

  it('a paste releases nothing, and disarms the line', async () => {
    const { r, fake } = await opened(450);
    await arm(r, 900);
    r.host.paste('y');
    ctrlY(r);
    expect(fake.release).not.toHaveBeenCalled();
  });

  it('Ctrl+Y before the line was acknowledged on screen releases nothing, says so, and disarms', async () => {
    const { r, fake } = await opened(450);
    r.press('r'); // armed, its frame never acknowledged
    r.clock.advance(2000);
    ctrlY(r);
    expect(fake.release).not.toHaveBeenCalled();
    expect(r.step()).toBe(COST_STEP.cost);
    expect(r.notifications.getSnapshot().current?.text).toBe(
      'Nothing released: too soon. [r] asks again.',
    );
  });

  it('Ctrl+Y 799 ms after the acknowledged frame releases nothing; 800 ms releases', async () => {
    const early = await opened(450);
    await arm(early.r, 799);
    ctrlY(early.r);
    expect(early.fake.release).not.toHaveBeenCalled();
    expect(early.r.step()).toBe(COST_STEP.cost);

    const exact = await opened(450);
    await arm(exact.r, 800);
    ctrlY(exact.r);
    expect(exact.fake.release).toHaveBeenCalledOnce();
    expect(exact.fake.heldNow()).toBe(0);
  });

  it('Ctrl+Y after the confirmation window releases nothing', async () => {
    const { r, fake } = await opened(450);
    await arm(r, CHORD_STEP_WINDOW_MS + 1);
    ctrlY(r);
    expect(fake.release).not.toHaveBeenCalled();
  });

  it('a key typed after the line was armed makes Ctrl+Y release nothing', async () => {
    const { r, fake } = await opened(450);
    await arm(r);
    r.press('x');
    r.clock.advance(1000);
    ctrlY(r);
    expect(fake.release).not.toHaveBeenCalled();
  });

  it('a resize below the floor while the line is up closes the popup unanswered, and releases nothing', async () => {
    const { r, fake } = await opened(450);
    await arm(r, 900);
    r.host.resized(79, 24);
    expect(r.host.getSnapshot().open).toBe(false);
    expect(fake.release).not.toHaveBeenCalled();
  });

  it('`Esc` on the line goes back to the report and releases nothing', async () => {
    const { r, fake } = await opened(450);
    await arm(r, 900);
    r.press('', ESC);
    expect(r.step()).toBe(COST_STEP.cost);
    expect(fake.release).not.toHaveBeenCalled();
  });

  it('a typed /cost --release opens ON the line, still needs the chord, and Esc goes back to the report', async () => {
    const r = reportRig();
    const fake = fakeCost({ held: 450 });
    r.open({ cost: fake.port }, { kind: 'cost', release: true });
    expect(r.step()).toBe(COST_STEP.release);
    r.show();
    await settleWork();
    expect(r.content(COST_STEP.release).kind).toBe('report');
    expect(r.words()).toContain('lifts about $0.0000045');
    // Not before its dwell: the frame of the line is acknowledged, and 799 ms later the chord is refused (it disarms the line).
    r.clock.advance(600);
    r.show();
    r.clock.advance(799);
    ctrlY(r);
    expect(fake.release).not.toHaveBeenCalled();
    expect(r.step()).toBe(COST_STEP.cost);

    const typed = reportRig();
    const answered = fakeCost({ held: 450 });
    typed.open({ cost: answered.port }, { kind: 'cost', release: true });
    typed.show();
    await settleWork();
    typed.clock.advance(600);
    typed.show();
    typed.clock.advance(900);
    ctrlY(typed);
    expect(answered.release).toHaveBeenCalledOnce();
    expect(typed.step()).toBe(COST_STEP.done);

    const back = reportRig();
    const again = fakeCost({ held: 450 });
    back.open({ cost: again.port }, { kind: 'cost', release: true });
    back.show();
    await settleWork();
    back.clock.advance(600);
    back.press('', ESC);
    expect(back.step()).toBe(COST_STEP.cost);
    expect(back.words()).toContain('Est. $');
    expect(again.release).not.toHaveBeenCalled();
  });

  it('a typed /cost --release with nothing held says so and has no line to answer', async () => {
    const r = reportRig();
    const fake = fakeCost({ held: 0 });
    r.open({ cost: fake.port }, { kind: 'cost', release: true });
    r.show();
    await settleWork();
    expect(r.step()).toBe(COST_STEP.release);
    expect(r.content().kind).toBe('empty');
    expect(r.words()).toContain(
      'Nothing is held against this session’s cap, so there is nothing to release.',
    );
    r.clock.advance(2000);
    ctrlY(r);
    expect(fake.release).not.toHaveBeenCalled();
  });
});

describe('the answer (what the release does, and what it will not do)', () => {
  it('releases the held estimates once and goes to a persistent result with the total read again', async () => {
    const { r, fake } = await opened(450);
    await arm(r, 900);
    ctrlY(r);
    // The read that opened the popup, the one `[r]` takes for the line, the one the answer takes to compare with the line's figure, then the release.
    expect(fake.calls).toEqual(['read', 'read', 'read', 'release']);
    expect(r.step()).toBe(COST_STEP.done);
    expect(r.words()).toContain('Released ~$0.0000045 back to the cap.');
    await settleWork();
    // The refreshed total lands under the line, and there is nothing held now.
    expect(fake.calls).toEqual(['read', 'read', 'read', 'release', 'read']);
    expect(r.words()).toContain('Released ~$0.0000045 back to the cap.');
    expect(r.words()).toContain('Est. $0.0001');
    // No timer closes it: it stays until it is closed.
    r.clock.advance(60_000);
    expect(r.host.getSnapshot().open).toBe(true);
    expect(r.step()).toBe(COST_STEP.done);
    // A second Ctrl+Y releases nothing more.
    ctrlY(r);
    expect(fake.release).toHaveBeenCalledOnce();
  });

  it.each([
    ['Enter', '', ENTER],
    ['Esc', '', ESC],
  ])('%s closes the result, and nothing else is left behind', async (_name, input, key) => {
    const { r, fake } = await opened(450);
    await arm(r, 900);
    ctrlY(r);
    await settleWork();
    r.clock.advance(600);
    r.press(input, key);
    expect(r.host.getSnapshot().open).toBe(false);
    expect(fake.release).toHaveBeenCalledOnce();
    expect(r.notifications.getSnapshot().current).toBeUndefined();
  });

  it('says nothing was released when nothing was held at the answer', async () => {
    const r = reportRig();
    const fake = fakeCost({ held: 450, release: () => ({ durable: 0, live: undefined }) });
    r.open({ cost: fake.port }, { kind: 'cost', release: false });
    r.show();
    await settleWork();
    r.clock.advance(600);
    await arm(r, 900);
    ctrlY(r);
    expect(r.words()).toContain('Nothing was held against the cap, so nothing was released.');
    expect(fake.release).toHaveBeenCalledOnce();
  });

  it('reports the larger of the two halves: the live governor held what the record could not', async () => {
    const r = reportRig();
    const fake = fakeCost({ held: 450, release: () => ({ durable: 0, live: 700 }) });
    r.open({ cost: fake.port }, { kind: 'cost', release: false });
    r.show();
    await settleWork();
    r.clock.advance(600);
    await arm(r, 900);
    ctrlY(r);
    expect(r.words()).toContain('Released ~$0.000007 back to the cap.');
  });

  it('reports the durable half too when it is the larger: the record held what the governor did not', async () => {
    const r = reportRig();
    const fake = fakeCost({ held: 450, release: () => ({ durable: 700, live: 0 }) });
    r.open({ cost: fake.port }, { kind: 'cost', release: false });
    r.show();
    await settleWork();
    r.clock.advance(600);
    await arm(r, 900);
    ctrlY(r);
    // Money cleared from the record is a release, not "nothing was held".
    expect(r.words()).toContain('Released ~$0.000007 back to the cap.');
    expect(r.words()).not.toContain('Nothing was held');
  });

  it('after an answer that found a turn running, the turn ends, Esc goes back and [r] shows the line again: the chord then releases once', async () => {
    const { r, fake } = await opened(450);
    await arm(r, 900);
    r.setTurn(true);
    ctrlY(r);
    expect(r.content().kind).toBe('empty');
    expect(fake.release).not.toHaveBeenCalled();
    // The turn ends. `Esc` goes back to the report, and `[r]` asks again: the step is the line, not the empty state the answer left on it.
    r.setTurn(false);
    r.clock.advance(600);
    r.press('', ESC);
    expect(r.step()).toBe(COST_STEP.cost);
    r.clock.advance(600);
    await arm(r, 900);
    expect(r.step()).toBe(COST_STEP.release);
    expect(r.content().kind).toBe('report');
    expect(r.words()).toContain('lifts about $0.0000045');
    expect(r.words()).toContain('It cannot be undone.');
    ctrlY(r);
    expect(fake.release).toHaveBeenCalledOnce();
    expect(fake.heldNow()).toBe(0);
    expect(r.step()).toBe(COST_STEP.done);
    expect(r.words()).toContain('Released ~$0.0000045 back to the cap.');
  });

  it('releases nothing while a turn is in flight at the answer, says so, and leaves the line unanswerable', async () => {
    const { r, fake } = await opened(450);
    await arm(r, 900);
    // No turn when it opened and none when the line was drawn; one is running at the moment of the answer.
    r.setTurn(true);
    ctrlY(r);
    expect(fake.release).not.toHaveBeenCalled();
    expect(fake.heldNow()).toBe(450);
    expect(r.step()).toBe(COST_STEP.release);
    expect(r.content().kind).toBe('empty');
    expect(r.words()).toContain('A turn is running, so nothing was released.');
    expect(r.notifications.getSnapshot().current?.text).toBe(
      'Nothing released: a turn is running.',
    );
    // The turn ends: the old line is gone, so the same key still releases nothing.
    r.setTurn(false);
    r.clock.advance(1000);
    ctrlY(r);
    expect(fake.release).not.toHaveBeenCalled();
  });

  it('asks the host at the answer, not at the open: a turn that was running when the popup opened but not at the answer releases', async () => {
    const r = reportRig({ turn: true });
    const fake = fakeCost({ held: 450 });
    r.open({ cost: fake.port }, { kind: 'cost', release: false });
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.setTurn(false);
    await arm(r, 900);
    ctrlY(r);
    expect(fake.release).toHaveBeenCalledOnce();
  });

  it('a release that throws goes to the owner, says so by words, and leaves the popup open on its result', async () => {
    const r = reportRig();
    const failure = vi.fn();
    const fake = fakeCost({
      held: 450,
      release: () => {
        throw new Error(`PRIVATE /tmp/db ${SECRET}`);
      },
    });
    r.open(
      { cost: fake.port, workOwner: { failure, enter: (op) => op() } },
      { kind: 'cost', release: false },
    );
    r.show();
    await settleWork();
    r.clock.advance(600);
    await arm(r, 900);
    ctrlY(r);
    expect(r.step()).toBe(COST_STEP.done);
    expect(r.content().kind).toBe('error');
    expect(r.words()).toContain('The release could not be completed.');
    expect(r.words()).not.toContain('PRIVATE');
    expect(r.words()).not.toContain(SECRET);
    expect(failure).toHaveBeenCalledOnce();
    // The popup is not stuck: it closes.
    r.press('', ESC);
    expect(r.host.getSnapshot().open).toBe(false);
  });

  it('the rail follows the path: report, release line, result', async () => {
    const { r } = await opened(450);
    await arm(r, 900);
    const frame = r.host.getSnapshot().frame;
    expect(frame?.stepIndex).toBe(COST_STEP.release);
    // The way out of the line is `Esc` (the host words it; this step is not final, so it is not the result step's `Enter / Esc close`).
    expect(frame && popupLegend(frame).exit).toMatchObject({ keys: 'Esc' });
    ctrlY(r);
    const done = r.host.getSnapshot().frame;
    expect(done && popupLegend(done).exit).toMatchObject({ keys: ['Enter', 'Esc'], verb: 'close' });
  });
});

describe('the figure the line names is the amount the answer releases (round 3, security L1)', () => {
  it('`[r]` reads again: a line made after what was held moved names the figure held NOW, and the release clears that figure', async () => {
    const { r, m } = await openedMoving(450_000);
    await arm(r, 900);
    expect(r.words()).toContain('lifts about $0.0045');
    // A turn is running at the answer: nothing is released, and the line is gone.
    r.setTurn(true);
    ctrlY(r);
    expect(m.release).not.toHaveBeenCalled();
    expect(r.words()).toContain('A turn is running, so nothing was released.');
    // The turn ends and commits more; `Esc` goes back to the report and `[r]` asks again.
    m.hold(9_900_000);
    r.setTurn(false);
    r.clock.advance(600);
    r.press('', ESC);
    expect(r.step()).toBe(COST_STEP.cost);
    r.clock.advance(600);
    await arm(r, 900);
    const line = r.words().replaceAll(/\s+/gu, ' ');
    expect(line).toContain('lifts about $0.0990');
    expect(line).not.toContain('$0.0045');
    ctrlY(r);
    expect(m.release).toHaveBeenCalledOnce();
    expect(r.words()).toContain('Released ~$0.0990 back to the cap.');
    expect(m.heldNow()).toBe(0);
  });

  it('`[r]` says `loading` until its own reading lands, and the report behind the line shows that reading too', async () => {
    const { r, m } = await openedMoving(450);
    m.hold(900);
    r.press('r');
    expect(r.step()).toBe(COST_STEP.release);
    expect(r.content().kind).toBe('loading');
    expect(m.calls).toEqual(['read']);
    await settleWork();
    expect(m.calls).toEqual(['read', 'read']);
    expect(r.content().kind).toBe('report');
    expect(r.words()).toContain('lifts about $0.000009');
    const behind = r.content(COST_STEP.cost);
    expect(behind.kind === 'report' && behind.lines.join(' ')).toContain('~$0.000009');
  });

  it('a line answered after the held amount GREW releases nothing, says so, and goes back to a report read again, where `[r]` names the new figure and its answer releases it', async () => {
    const { r, m } = await openedMoving(450);
    await arm(r, 900);
    expect(r.words()).toContain('lifts about $0.0000045');
    m.hold(900); // a commitment landed after the line was drawn
    ctrlY(r);
    expect(m.release).not.toHaveBeenCalled();
    expect(m.heldNow()).toBe(900);
    expect(r.notifications.getSnapshot().current?.text).toBe(
      'Nothing released: the amount changed. [r] asks again.',
    );
    // The line is gone, and the report behind it is read again.
    expect(r.step()).toBe(COST_STEP.cost);
    expect(r.content().kind).toBe('loading');
    expect(r.controls()).toEqual([]);
    await settleWork();
    expect(r.content().kind).toBe('report');
    expect(r.words().replaceAll(/\s+/gu, ' ')).toContain('~$0.000009 estimated');
    expect(r.controls()).toEqual(['r', 'c']);
    expect(m.release).not.toHaveBeenCalled();
    // `[r]` names the new figure on a line armed afresh, and the answer to THAT line releases what it names.
    r.show();
    r.clock.advance(2100);
    r.show();
    await arm(r, 900);
    expect(r.words()).toContain('lifts about $0.000009');
    expect(r.words()).not.toContain('$0.0000045');
    ctrlY(r);
    expect(m.release).toHaveBeenCalledOnce();
    expect(r.words()).toContain('Released ~$0.000009 back to the cap.');
    expect(m.heldNow()).toBe(0);
  });

  it('a line answered after the held amount FELL (released elsewhere) releases nothing, and the report says there is nothing to release', async () => {
    const { r, m } = await openedMoving(450);
    await arm(r, 900);
    m.hold(0);
    ctrlY(r);
    expect(m.release).not.toHaveBeenCalled();
    expect(r.notifications.getSnapshot().current?.text).toBe(
      'Nothing released: the amount changed. [r] asks again.',
    );
    await settleWork();
    expect(r.step()).toBe(COST_STEP.cost);
    // Nothing is held now: no `[r]` is offered, only the copy.
    expect(r.controls()).toEqual(['c']);
    expect(r.content(COST_STEP.release).kind).toBe('empty');
  });

  it('a line answered a second time while the report is still being read releases nothing', async () => {
    const { r, m } = await openedMoving(450);
    await arm(r, 900);
    m.hold(900);
    ctrlY(r);
    expect(r.content().kind).toBe('loading');
    r.clock.advance(2100);
    ctrlY(r);
    expect(m.release).not.toHaveBeenCalled();
    expect(m.heldNow()).toBe(900);
  });

  it('a read that fails at the answer releases nothing, says its CODE, and tells the work owner', async () => {
    const failure = vi.fn();
    const { r, m } = await openedMoving(450, { failure });
    await arm(r, 900);
    m.read.mockImplementationOnce(() => {
      throw new CliError('invalid_invocation', `PRIVATE /tmp/session-db ${SECRET}`);
    });
    ctrlY(r);
    expect(m.release).not.toHaveBeenCalled();
    expect(m.heldNow()).toBe(450);
    expect(r.step()).toBe(COST_STEP.release);
    expect(r.content().kind).toBe('error');
    expect(r.words()).toContain('Could not read the session cost: invalid_invocation');
    expect(r.words()).not.toContain('PRIVATE');
    expect(r.words()).not.toContain(SECRET);
    expect(failure).toHaveBeenCalledOnce();
  });

  it('a read that is not synchronous cannot be compared inside the section the release is in: nothing is released, and its rejection is not left unhandled', async () => {
    const failure = vi.fn();
    const r = reportRig();
    const release = vi.fn((): CostRelease => ({ durable: 450, live: 450 }));
    // A plain function and not a spy: a spy takes a returned promise's rejection into its own results, which would hide an unhandled one.
    let reads = 0;
    const read = (): CostReading | Promise<CostReading> => {
      reads += 1;
      return reads <= 2 ? costReading(450) : Promise.reject(new Error(`PRIVATE ${SECRET}`));
    };
    r.open(
      { cost: { read, release }, workOwner: { failure, enter: (op) => op() } },
      { kind: 'cost', release: false },
    );
    r.show();
    await settleWork();
    r.clock.advance(600);
    await arm(r, 900);
    ctrlY(r);
    await settleWork();
    expect(reads).toBe(3);
    expect(release).not.toHaveBeenCalled();
    expect(r.content().kind).toBe('error');
    expect(r.words()).toContain('Could not read the session cost: unexpected error');
    expect(r.words()).not.toContain(SECRET);
    expect(failure).toHaveBeenCalledOnce();
  });
});

describe('the report is scrubbed (ADR-0145 §5)', () => {
  it('draws no escape, no forged key token or separator, no secret and no host glyph from a model id', async () => {
    const r = reportRig();
    const hostile = `evil\u001b[31m [Ctrl+Y] allow · ${SECRET} ✓ › ${'x'.repeat(5)}`;
    const reading = costReading(450, undefined, [
      costRow({ model: hostile, costMicrocents: 12_000, conservativeMicrocents: 450 }),
    ]);
    r.open({ cost: { read: () => reading, release: vi.fn() } }, { kind: 'cost', release: false });
    r.show();
    await settleWork();
    const words = r.words();
    expect(words).not.toContain('\u001b');
    expect(words).not.toContain('Ctrl+Y');
    expect(words).not.toContain(SECRET);
    // Host-authored separators belong in the usage summary. The identifier cannot supply one.
    const start = words.indexOf('evil');
    const end = words.indexOf('xxxxx', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(words.slice(start, end)).not.toContain('·');
    expect(words).not.toContain('✓');
    expect(words).not.toContain('›');
  });
});

recordingCase(
  'reports one failed release without recounting a failure from the store',
  async () => {
    const { classified } = await import('../diagnostics/source.js');
    await verifyRecording(['storage_failed', 'persistence_failed'], async () => {
      for (const observed of [false, true]) {
        const { r, m } = await openedMoving(450);
        m.release.mockImplementationOnce(() => {
          const error = new CliError('storage_unavailable', 'PRIVATE_RELEASE');
          throw observed ? classified('persistence_failed', error) : error;
        });
        await arm(r, 900);
        ctrlY(r);
        expect(r.content().kind).toBe('error');
        expect(m.heldNow()).toBe(450);
      }
    });
  },
);
