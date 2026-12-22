/**
 * The gate and budget cards of the Home, from the Attention rows and from the run view
 * ([ADR-0139](../../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §3, §4), through a mounted `RootApp` and real
 * stdin bytes: a paused run of this project is a row of the landing, `↓` and `Enter` open its card, `Ctrl+Y` answers the gate once and only
 * when the card has been painted, and `Esc` and `Ctrl+C` close the card and decide nothing.
 *
 * `run-card-keys.test.ts` owns the card's guard, `home-budget-card.test.ts` the budget card's words and `home-attention.test.ts` the rows'
 * read; this file owns the wiring above them. The run host and the reads are scripted: no engine is built and no operator home is read.
 */
import { createNativePromptChannel } from './native-prompt-channel.js';
import { cleanup, render } from 'ink-testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HomeSnapshot } from '../../home/home-store.js';
import type { RunGates } from '../../home/run-gates.js';
import type { HostedLaunch, HostedLegEnd, RunHostSnapshot } from '../../home/run-host.js';
import { bracketed, flush, settleFrames, withoutStyles } from './harness-util.js';
import { RootApp } from './home-app.js';
import type { ParkedRunRow } from './home-attention.js';
import {
  createHomeController,
  type HomeController,
  type HomeControllerState,
  type HomeGateCardsPort,
} from './home-controller.js';
import type { RunCard, RunCardDeps } from './run-card-model.js';
import {
  APPROVAL_LOCKOUT_MS,
  APPROVAL_TYPEAHEAD_MS,
  type ApprovalGuard,
} from './tool-review-model.js';

afterEach(cleanup);

const RUN = 'run-0001';
const CTRL_C = '\x03';
const CTRL_Y = '\x19';
const DOWN = '\x1b[B';
const UP = '\x1b[A';
const ENTER = '\r';
const ESC = '\x1b';
/** Every guard layer off: the tests of the guard are `run-card-keys.test.ts`'s, and what is left here is the painted frame. */
const OFF: ApprovalGuard = { settleMs: 0, quietMs: 0, typeaheadMs: 0, lockoutMs: 0 };

/** The one named bound of every wait in this file: a wait that needs it is a defect, not a slow machine. */
const WAIT_MS = 30_000;

/**
 * Wait until `predicate` holds, and FAIL, naming it, when it does not within {@link WAIT_MS}: a lone `Esc` byte is held back by ink for
 * its escape-sequence window, so a bounded count of macrotask yields is not enough for it, and a wait that gave up quietly would let a
 * stale frame be asserted.
 */
async function eventually(predicate: () => boolean, what = 'the condition'): Promise<void> {
  await vi.waitFor(
    () => {
      if (!predicate()) throw new Error(`${what} was not reached within ${String(WAIT_MS)} ms`);
    },
    { timeout: WAIT_MS, interval: 5 },
  );
}

const EMPTY: HomeSnapshot = {
  failedRuns: [],
  recentSessions: [],
  recentRuns: [],
  recentAgents: [],
  unreadableRuns: [],
  totals: { attention: 0, sessions: 0, runs: 0 },
  isEmpty: true,
};
const IDLE: RunHostSnapshot = { launching: false, active: undefined, last: undefined };
const PAUSED_END: HostedLegEnd = {
  leg: 'start',
  runId: RUN,
  terminal: {
    disposition: 'paused',
    safety: undefined,
    headline: `Run ${RUN} is paused at a gate.`,
    remedy: undefined,
  },
  handedOff: true,
  retirement: 'retired',
  fault: undefined,
};
const PARKED_HOST: RunHostSnapshot = { launching: false, active: undefined, last: PAUSED_END };

const ROW: ParkedRunRow = { runId: RUN, kind: 'approval', gates: 1 };
const APPROVAL_RUN: RunGates = {
  runId: RUN,
  workflowId: 'wf',
  gates: [
    {
      runId: RUN,
      gateId: 'g1',
      nodeId: 'review-step',
      gateType: 'approval',
      message: 'Ship the release?',
      accepts: ['approved', 'rejected'],
    },
  ],
  budgetGates: [],
  degraded: false,
};
const BUDGET_RUN: RunGates = {
  runId: RUN,
  workflowId: 'wf',
  gates: [],
  budgetGates: [
    { gateId: 'b1', nodeId: 'writer', allowance: { kind: 'amount', microcents: 4_200_000 } },
  ],
  degraded: false,
};

const STARTED: HostedLaunch = {
  kind: 'started',
  leg: 'resume',
  runId: RUN,
  ended: new Promise(() => undefined),
};

interface Options {
  readonly native?: ReturnType<typeof createNativePromptChannel>;
  readonly alternateScreen?: boolean;
  readonly rows?: readonly ParkedRunRow[];
  /** What the log says when the card opens: `undefined` is a run that is not parked here. */
  readonly run?: RunGates | undefined;
  readonly guard?: ApprovalGuard;
  /** The controller's monotonic clock, which the card's guard runs on (default the real one): a test of a dwell moves it by hand. */
  readonly now?: () => number;
  readonly wallClock?: () => number;
  readonly read?: HomeGateCardsPort['read'];
  readonly host?: RunHostSnapshot;
  readonly size?: { cols: number; rows: number };
  readonly snapshot?: HomeSnapshot;
  readonly reply?: HostedLaunch;
}

function mount(options: Options = {}) {
  const resume = vi.fn<RunCardDeps['resume']>(() => Promise.resolve(options.reply ?? STARTED));
  const rows = options.rows ?? [ROW];
  const run = 'run' in options ? options.run : APPROVAL_RUN;
  const list = vi.fn((): readonly ParkedRunRow[] => rows);
  const gateCards: HomeGateCardsPort = {
    list,
    read: options.read ?? ((runId) => (runId === RUN ? run : undefined)),
    resume,
    guard: options.guard ?? OFF,
  };
  // The store counts the parked runs it lists (its totals, MVP-11 unit 7), as a real store over the same log would.
  const counted: HomeSnapshot = { ...EMPTY, totals: { ...EMPTY.totals, attention: rows.length } };
  const real = createHomeController({
    startChat: () => new Promise(() => {}),
    homeStore: { read: () => options.snapshot ?? counted },
    hostedRuns: {
      snapshot: () => options.host ?? IDLE,
      cancel: () => false,
      close: () => Promise.resolve(),
    },
    gateCards,
    ...(options.wallClock ? { epochNow: options.wallClock } : {}),
    ...(options.now === undefined ? {} : { now: options.now }),
    schedule: () => () => {},
    onExit: vi.fn(),
    onError: vi.fn(),
  });
  // The host's own evidence that a frame is on screen, as `RootApp` binds it: kept here so a test waits on THAT, not on a count of yields.
  let homeVisible: ((state: HomeControllerState) => boolean) | undefined;
  let cardVisible: RunCardDeps['painted'];
  const controller: HomeController = {
    ...real,
    bindHomeFrame: (visible) => {
      homeVisible = visible;
      real.bindHomeFrame(visible);
    },
    bindGateCardFrame: (visible) => {
      cardVisible = visible;
      real.bindGateCardFrame(visible);
    },
  };
  let size = options.size ?? { cols: 100, rows: 30 };
  const resizeListeners = new Set<() => void>();
  const resize = (cols: number, rows: number) => {
    size = { cols, rows };
    for (const notify of resizeListeners) notify();
  };
  const harness = render(
    <RootApp
      controller={controller}
      {...(options.native ? { nativePrompt: options.native.ui } : {})}
      alternateScreen={options.alternateScreen ?? false}
      nowMs={options.wallClock ?? (() => 0)}
      color={false}
      getSize={() => size}
      subscribeResize={(notify) => {
        resizeListeners.add(notify);
        return () => {
          resizeListeners.delete(notify);
        };
      }}
    />,
  );
  const frame = (): string => withoutStyles(harness.lastFrame() ?? '');
  /** The landing's exact current state has been measured and flushed. */
  const homePainted = (): boolean => homeVisible?.(controller.getSnapshot()) === true;
  /** The open card's exact current snapshot has been measured and flushed. */
  const cardPainted = (requireUnlocked = false): boolean => {
    const screen = controller.getSnapshot().screen;
    return (
      screen?.kind === 'gate-card' &&
      cardVisible?.(screen.card.getSnapshot(), requireUnlocked) === true
    );
  };
  return { controller, harness, resume, list, frame, homePainted, cardPainted, resize };
}

type Mounted = ReturnType<typeof mount>;

/** Open the card of the first parked row with the keys a person presses: `↓` onto the row, then `Enter`. */
async function openCard(m: Mounted): Promise<void> {
  await settleFrames();
  m.harness.stdin.write(DOWN);
  await eventually(
    () => m.controller.getSnapshot().stripFocus?.id !== undefined,
    'the focus on the row',
  );
  // `Enter` on a row counts only once the frame that shows the focus is on screen: wait for that evidence, not for a count of yields.
  await eventually(
    () => m.frame().includes('Enter open') && m.homePainted(),
    'the focused row on screen',
  );
  m.harness.stdin.write(ENTER);
  await eventually(() => m.controller.getSnapshot().screen?.kind === 'gate-card', 'the card');
  await eventually(() => m.frame().includes('Waiting for you'), 'the card`s frame');
}

/**
 * Press `Ctrl+Y` once the card's exact frame has been measured and flushed. A key before that is refused, and the test waits for the
 * host's own evidence (`bindGateCardFrame`) rather than pressing again until something gives.
 */
async function answerOnceThePaintLanded(m: Mounted): Promise<void> {
  await eventually(m.cardPainted, 'the card`s frame being painted');
  m.harness.stdin.write(CTRL_Y);
  await eventually(() => m.resume.mock.calls.length > 0, 'the answer reaching the run host');
}

/**
 * Down to the work page (MVP-11 unit 7), where the Attention rows are, and onto its docked prompt (`↓` past the last row), so no row is focused
 * and every row says how to select it.
 */
async function toWorkPagePrompt(m: Mounted): Promise<void> {
  await settleFrames();
  m.harness.stdin.write(DOWN);
  await eventually(() => m.controller.getSnapshot().homePage === 'work', 'the work page');
  // past the last row: one `↓` per row the focus can stand on
  for (let n = 0; n < 10 && m.controller.getSnapshot().stripFocus !== undefined; n += 1) {
    m.harness.stdin.write(DOWN);
    await settleFrames();
  }
  await eventually(
    () => m.controller.getSnapshot().stripFocus === undefined && m.frame().includes('start page'),
    'the docked prompt',
  );
}

describe('the Attention rows', () => {
  it('a paused run of this project is one row: its gate kind and its short id, and no key of its own, under the heading', async () => {
    const m = mount();
    await settleFrames();
    // the landing names it (MVP-11 unit 7, `run` and its id when no workflow names it): the rows themselves are the work page's
    expect(m.frame()).toContain('Down run run-0001 needs approval');
    expect(m.frame()).not.toContain('|| approval');
    await toWorkPagePrompt(m);
    const frame = m.frame();
    expect(frame).toContain('Attention required');
    expect(frame).toContain('|| approval | run-0001');
    expect(frame).not.toContain('|| approval | run-0001 |');
    expect(frame.split('\n').filter((line) => line.includes('run-0001'))).toHaveLength(1);
  });

  it('there is no row, no heading and no hint for it when nothing is paused', async () => {
    const m = mount({ rows: [] });
    await settleFrames();
    const frame = m.frame();
    expect(frame).not.toContain('||');
    expect(frame).not.toContain('Attention required');
    expect(frame).not.toContain('need');
    expect(frame).toContain('Chat with an agent'); // the empty Home's landing (ADR-0146 §1)
  });

  it('`Down` at the empty prompt goes down onto the row, which then names Enter, and `Esc` goes back up to the landing', async () => {
    const m = mount();
    await settleFrames();
    m.harness.stdin.write(DOWN);
    await eventually(() => m.frame().includes('> || approval | run-0001'));
    // the row names no key; the hint names the focused row's `Enter` (MVP-11 unit 7)
    expect(m.frame()).toContain('Up/Down select | Enter open | type to chat | Esc start page');
    expect(m.controller.getSnapshot().stripFocus?.id).toBe(RUN);
    m.harness.stdin.write(ESC);
    await eventually(() => m.controller.getSnapshot().stripFocus?.id === undefined);
    await eventually(() => m.frame().includes('Down run run-0001 needs approval'));
    expect(m.frame()).not.toContain('Enter open');
  });

  it('a recent run that is also a parked run is listed once, as the parked row, and the other recent runs still are', async () => {
    const recent = (runId: string, workflowSlug: string) => ({
      runId,
      workflowSlug,
      status: 'paused' as const,
      createdAt: '2026-11-23T00:00:00.000Z',
      startedAt: '2026-11-23T00:00:00.000Z',
      completedAt: undefined,
      totalCostMicrocents: 0,
    });
    const m = mount({
      snapshot: {
        ...EMPTY,
        isEmpty: false,
        recentRuns: [recent(RUN, 'deploy-flow'), recent('run-0002', 'nightly-flow')],
      },
    });
    await toWorkPagePrompt(m);
    await eventually(() => m.frame().includes('Continue'), 'the Continue list');
    const frame = m.frame();
    expect(frame, 'the parked row, once').toContain('|| approval | run-0001');
    expect(frame.split('\n').filter((line) => line.includes('run-0001'))).toHaveLength(1);
    expect(frame, 'its recent-run row is not repeated under Runs').not.toContain('deploy-flow');
    expect(frame, 'a recent run that is not parked still is').toContain('nightly-flow');
  });

  it('the strip`s own gate row of the same run is not repeated beside it', async () => {
    // The store no longer reads gate rows at all (MVP-11 unit 7: every parked run of this directory is the controller's parked row, and
    // the snapshot only counts it); what stays pinned is that the parked run is ONE row, and its gate's message is the card's alone.
    const m = mount({
      snapshot: {
        ...EMPTY,
        isEmpty: false,
        failedRuns: [],
        totals: { attention: 1, sessions: 0, runs: 0 },
      },
    });
    await toWorkPagePrompt(m);
    const lines = m
      .frame()
      .split('\n')
      .filter((line) => /^\s*(?:> )?(?:!|\|\|) /u.test(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('|| approval | run-0001');
    expect(m.frame()).not.toContain('Ship the release?');
  });
});

describe('the Attention rows keep a row on screen at 80×24, whatever else the Home shows', () => {
  const ROWS: readonly ParkedRunRow[] = ['run-0001', 'run-0002', 'run-0003'].map((runId) => ({
    runId,
    kind: 'approval' as const,
    gates: 1,
  }));
  const LONG_NOTICE = Array.from({ length: 16 }, (_, n) => `report line ${String(n + 1)}`).join(
    '\n',
  );

  it('with a 16-line notice, `Down` never focuses a row that is not drawn: every focus is a row the frame shows', async () => {
    const m = mount({ rows: ROWS, size: { cols: 80, rows: 24 } });
    m.controller.setProviderState(false, LONG_NOTICE);
    await settleFrames();
    await eventually(() => m.frame().includes('report line 1'), 'the notice');
    const seen: string[] = [];
    for (const expected of ROWS) {
      m.harness.stdin.write(DOWN);
      await eventually(
        () => m.controller.getSnapshot().stripFocus?.id === expected.runId,
        `focus on ${expected.runId}`,
      );
      await eventually(
        () => m.frame().includes(`> || approval | ${expected.runId}`),
        `the row of ${expected.runId} drawn when it is focused`,
      );
      seen.push(expected.runId);
    }
    expect(seen).toEqual(ROWS.map((row) => row.runId));
    expect(m.frame().split('\n').length, 'the whole Home fits 24 rows').toBeLessThanOrEqual(24);
  });
});

describe('opening the card', () => {
  it('the title names the workflow the row named while the card waits, and the rule says the waiting (the frame sheet-gate-home-80x24; unit 8 fix wave, S-11)', async () => {
    const m = mount({ rows: [{ ...ROW, workflow: 'release-notes' }] });
    await openCard(m);
    const frame = m.frame();
    expect(frame).toContain('|| release-notes  |  run run-0001');
    expect(frame).not.toContain('waiting for you');
    expect(frame).toMatch(/^== Waiting for you =+/mu);
  });

  it.each([
    // The chord is made inert by the row scrub, and its brackets folded as page 1's hint folds them (unit 8 fix wave 3, S3-2).
    ['a key token', '[Ctrl+Y] Approve', '|| ((chord)) Approve  |  run run-0001'],
    ['a list marker', 'release ▼ 9 more', '|| release 9 more  |  run run-0001'],
    [
      'an invisible character',
      `rel${String.fromCharCode(0x200b)}ease`,
      '|| release  |  run run-0001',
    ],
  ])(
    'a stored slug with %s is drawn as the Home’s row draws it, at 80 columns (unit 8 fix wave 2, S2-1)',
    async (_label, slug, title) => {
      const m = mount({ rows: [{ ...ROW, workflow: slug }] });
      await openCard(m);
      const frame = m.frame();
      expect(frame).toContain(title);
      expect(frame).not.toContain('Ctrl+Y] Approve  |');
      expect(frame).not.toMatch(/▼|\u200b/u);
    },
  );

  it.each([
    [80, '[Enter] Allow', '|| (Enter) Allow  |  run run-0001'],
    [100, '[Enter] Allow', '|| (Enter) Allow  |  run run-0001'],
    [80, '[Ctrl+Y]', '|| ((chord))  |  run run-0001'],
    [100, '[Ctrl+Y]', '|| ((chord))  |  run run-0001'],
    [80, '▼ 9 more', '|| 9 more  |  run run-0001'],
    [100, '▼ 9 more', '|| 9 more  |  run run-0001'],
  ] as const)(
    'at %i columns a slug `%s` reads as no key beside the card’s real ones (unit 8 fix wave 3, S3-2: the key lookalikes are folded)',
    async (cols, slug, title) => {
      const m = mount({ rows: [{ ...ROW, workflow: slug }], size: { cols, rows: 24 } });
      await openCard(m);
      const frame = m.frame();
      expect(frame).toContain(title);
      // The only bracketed keys on the card are its own legend's.
      const titleRow = frame.split('\n').find((row) => row.startsWith('|| ')) ?? '';
      expect(titleRow, frame).not.toMatch(/\[|\]|▼/u);
    },
  );

  it('the title names the workflow of the row the card was opened from, not the first row’s', async () => {
    const first: ParkedRunRow = {
      runId: 'run-0000',
      kind: 'approval',
      gates: 1,
      workflow: 'first-flow',
    };
    const m = mount({ rows: [first, { ...ROW, workflow: 'release-notes' }] });
    await settleFrames();
    m.harness.stdin.write(DOWN);
    await eventually(
      () => m.controller.getSnapshot().stripFocus?.id === first.runId,
      'the focus on the first row',
    );
    m.harness.stdin.write(DOWN);
    await eventually(
      () => m.controller.getSnapshot().stripFocus?.id === RUN,
      'the focus on the second row',
    );
    await eventually(() => m.frame().includes('Enter open') && m.homePainted(), 'the row drawn');
    m.harness.stdin.write(ENTER);
    await eventually(() => m.controller.getSnapshot().screen?.kind === 'gate-card', 'the card');
    await eventually(() => m.frame().includes('Waiting for you'), 'the card`s frame');
    expect(m.frame()).toContain('|| release-notes  |  run run-0001');
    expect(m.frame()).not.toContain('first-flow');
  });

  it('`Enter` on the focused row opens the card in front of the landing: the message behind the gutter, the gate and the keys', async () => {
    const m = mount();
    await openCard(m);
    const frame = m.frame();
    // This row names no workflow: the title says the state's word.
    expect(frame).toContain('|| waiting for you  |  run run-0001');
    expect(frame).toContain('│ Ship the release?');
    expect(frame).toContain('node review-step | approval gate');
    expect(frame).toContain('[Ctrl+Y] Approve | [Ctrl+N] Reject | Esc leaves it pending');
    expect(frame).not.toContain('Attention required');
    expect(m.controller.getSnapshot().screen).toMatchObject({ kind: 'gate-card', back: 'landing' });
  });

  it('a `↓` and an `Enter` in ONE chunk open nothing: the row is not on screen yet, so it is not the person`s choice', async () => {
    const m = mount();
    await settleFrames();
    m.harness.stdin.write(`${DOWN}${ENTER}`);
    await eventually(() => m.controller.getSnapshot().stripFocus?.id !== undefined, 'the focus');
    await settleFrames(8);
    expect(
      m.controller.getSnapshot().screen,
      'no card opened behind the unseen row',
    ).toBeUndefined();
    expect(m.resume).not.toHaveBeenCalled();
    // Once the frame that shows the focus is on screen, the same key opens it.
    await eventually(
      () => m.frame().includes('Enter open') && m.homePainted(),
      'the focused row on screen',
    );
    m.harness.stdin.write(ENTER);
    await eventually(() => m.controller.getSnapshot().screen?.kind === 'gate-card', 'the card');
  });

  it('a run that is no longer parked here opens nothing and says so', async () => {
    const m = mount({ run: undefined });
    await settleFrames();
    m.harness.stdin.write(DOWN);
    await eventually(
      () => m.frame().includes('Enter open') && m.homePainted(),
      'the focused row on screen',
    );
    m.harness.stdin.write(ENTER);
    await eventually(() => m.controller.getSnapshot().notice !== undefined);
    expect(m.controller.getSnapshot().screen).toBeUndefined();
    expect(m.controller.getSnapshot().notice).toContain(
      'Not parked in this directory any more: run ',
    );
  });

  it('a parked run with no gate to decide opens no card and points at /workflows, not at a shell command', async () => {
    const m = mount({
      rows: [{ runId: RUN, kind: 'none', gates: 0 }],
      run: { runId: RUN, workflowId: 'wf', gates: [], budgetGates: [], degraded: false },
    });
    await settleFrames();
    m.harness.stdin.write(DOWN);
    await eventually(
      () => m.frame().includes('Enter say why') && m.homePainted(),
      'the focused row on screen',
    );
    m.harness.stdin.write(ENTER);
    await eventually(() => m.controller.getSnapshot().notice !== undefined);
    expect(m.controller.getSnapshot().screen).toBeUndefined();
    expect(m.controller.getSnapshot().notice).toContain('No gate to decide here');
    expect(m.controller.getSnapshot().notice).toContain(
      'see what it waits for in /workflows, then [h]',
    );
    expect(m.controller.getSnapshot().notice).not.toContain('relavium status');
    expect(m.controller.getSnapshot().notice).toContain('(run run-0001)');
  });

  it('a run that ended parked offers its card from the run view: the key line says so, `Enter` opens it, `Esc` returns to the view', async () => {
    const m = mount({ host: PARKED_HOST });
    await settleFrames();
    expect(m.controller.openScreen('run-view', { runId: RUN })).toBe(true);
    await eventually(() => m.frame().includes('Enter open the gate'));
    expect(m.frame()).toContain('Enter open the gate | Esc / [Ctrl+C] close');
    m.harness.stdin.write(ENTER);
    await eventually(() => m.controller.getSnapshot().screen?.kind === 'gate-card');
    await eventually(() => m.frame().includes('Waiting for you'));
    expect(m.controller.getSnapshot().screen).toMatchObject({ back: 'run-view' });
    m.harness.stdin.write(ESC);
    await eventually(() => m.controller.getSnapshot().screen?.kind === 'run-view');
    await eventually(() => m.frame().includes('paused'));
    expect(m.resume).not.toHaveBeenCalled();
  });

  it('`Enter` on a run that ended parked but cannot open says why in the run view itself, and the key line says it will try again', async () => {
    // The run was answered elsewhere meanwhile: the log no longer has it parked here.
    const m = mount({ host: PARKED_HOST, run: undefined });
    await settleFrames();
    expect(m.controller.openScreen('run-view', { runId: RUN })).toBe(true);
    await eventually(() => m.frame().includes('Enter open the gate'), 'the key line');
    m.harness.stdin.write(ENTER);
    await eventually(
      () => m.frame().includes('Not parked in this directory any more: run '),
      'the reason in the run view',
    );
    expect(m.frame()).toContain('note: Not parked in this directory any more: run run-0001.');
    expect(m.frame()).toContain('Enter try the gate again | Esc / [Ctrl+C] close');
    expect(m.controller.getSnapshot().screen, 'the view stays; no card opened').toMatchObject({
      kind: 'run-view',
      runId: RUN,
    });
    // The landing`s notice is not where the person is looking: it is left alone.
    expect(m.controller.getSnapshot().notice).toBeUndefined();
    // It is the view's own note: it goes with the view.
    m.harness.stdin.write(ESC);
    await eventually(() => m.controller.getSnapshot().screen === undefined, 'the landing');
    expect(m.controller.getSnapshot().notice).toBeUndefined();
  });

  it('a run view of a run that did not end parked offers no gate: `Enter` does nothing there', async () => {
    const m = mount({
      host: {
        launching: false,
        active: undefined,
        last: { ...PAUSED_END, terminal: { ...PAUSED_END.terminal, disposition: 'completed' } },
      },
    });
    await settleFrames();
    m.controller.openScreen('run-view', { runId: RUN });
    await eventually(() => m.frame().includes('completed'));
    expect(m.frame()).not.toContain('Enter open the gate');
    m.harness.stdin.write(ENTER);
    await settleFrames();
    expect(m.controller.getSnapshot().screen?.kind).toBe('run-view');
  });
});

describe('Ctrl+Y answers the gate once', () => {
  it('through the run host`s resume, as a human gate answer, and the card then says the run continues; a second key answers nothing', async () => {
    const m = mount();
    await openCard(m);
    await answerOnceThePaintLanded(m);
    expect(m.resume).toHaveBeenCalledOnce();
    expect(m.resume).toHaveBeenCalledWith({
      runId: RUN,
      gate: 'g1',
      kind: 'human',
      decision: { decision: 'approved', decidedBy: 'cli' },
    });
    await eventually(() => m.frame().includes('Answered. The run continues in the background.'));
    for (let press = 0; press < 5; press += 1) {
      m.harness.stdin.write(CTRL_Y);
      await flush();
    }
    expect(
      m.resume,
      'a gate that was answered leaves the card: no key answers it again',
    ).toHaveBeenCalledOnce();
  });

  it('a budget card answers as a budget resume with exactly the frozen allowance', async () => {
    const m = mount({ rows: [{ runId: RUN, kind: 'budget', gates: 1 }], run: BUDGET_RUN });
    await openCard(m);
    expect(m.frame()).toContain('Budget allowance: $0.0420');
    await answerOnceThePaintLanded(m);
    expect(m.resume).toHaveBeenCalledOnce();
    expect(m.resume).toHaveBeenCalledWith({
      runId: RUN,
      gate: 'b1',
      kind: 'budget',
      decision: { decision: 'approved', decidedBy: 'cli', approvedAmountMicrocents: 4_200_000 },
    });
  });

  it('an unpriced budget card offers Abort only: Ctrl+Y answers nothing, however long it is pressed', async () => {
    const m = mount({
      rows: [{ runId: RUN, kind: 'budget', gates: 1 }],
      run: {
        ...BUDGET_RUN,
        budgetGates: [
          {
            gateId: 'b1',
            nodeId: 'writer',
            allowance: { kind: 'reject_only', reason: 'unpriced' },
          },
        ],
      },
    });
    await openCard(m);
    expect(m.frame()).toContain('no priced allowance');
    expect(m.frame()).toContain('[Ctrl+N] Abort | Esc leaves it pending');
    expect(m.frame()).not.toContain('Ctrl+Y');
    for (let press = 0; press < 20; press += 1) {
      m.harness.stdin.write(CTRL_Y);
      await flush();
    }
    expect(m.resume).not.toHaveBeenCalled();
  });
});

describe('a card that has not been painted refuses an answer', () => {
  it('a Ctrl+Y in the same breath as the Enter that opened the card is refused: the frame was not on screen yet', async () => {
    const m = mount();
    await settleFrames();
    m.harness.stdin.write(DOWN);
    await eventually(
      () => m.frame().includes('Enter open') && m.homePainted(),
      'the focused row on screen',
    );
    m.harness.stdin.write(ENTER);
    m.harness.stdin.write(CTRL_Y);
    await eventually(() => m.frame().includes('Waiting for you'));
    expect(m.resume, 'refused: nothing was answered').not.toHaveBeenCalled();
    expect(m.controller.getSnapshot().screen).toMatchObject({ kind: 'gate-card' });
    // The gate is still open and answers once its frame has been painted.
    await answerOnceThePaintLanded(m);
    expect(m.resume).toHaveBeenCalledOnce();
  });

  it('with no frame evidence bound at all, the card never takes an approval (controller only: nothing paints)', async () => {
    const resume = vi.fn(() => Promise.resolve(STARTED));
    const controller = createHomeController({
      startChat: () => new Promise(() => {}),
      homeStore: { read: () => EMPTY },
      gateCards: { list: () => [ROW], read: () => APPROVAL_RUN, resume, guard: OFF },
      onExit: vi.fn(),
      onError: vi.fn(),
    });
    controller.handleKey('', { downArrow: true });
    controller.handleKey('', { return: true });
    expect(controller.getSnapshot().screen?.kind).toBe('gate-card');
    controller.handleKey('y', { ctrl: true });
    await flush();
    expect(resume).not.toHaveBeenCalled();
    // Evidence that the exact frame is on screen is what makes the chord count.
    controller.bindGateCardFrame(() => true);
    const screen = controller.getSnapshot().screen;
    if (screen?.kind === 'gate-card') screen.card.shown(screen.card.getSnapshot());
    controller.handleKey('y', { ctrl: true });
    await flush();
    expect(resume).toHaveBeenCalledOnce();
  });

  it('below 80×24 no chord is delivered to the card, and the card is the enlarge line and the keys', async () => {
    const m = mount({ size: { cols: 60, rows: 20 } });
    await settleFrames();
    // The landing is not drawn below the minimum, so the card is opened through the controller (the keys that reach it are the point).
    m.controller.handleKey('', { downArrow: true });
    m.controller.handleKey('', { return: true });
    await eventually(() => m.controller.getSnapshot().screen?.kind === 'gate-card');
    await eventually(() => m.frame().includes('Enlarge to 80x24'));
    for (let press = 0; press < 10; press += 1) {
      m.harness.stdin.write(CTRL_Y);
      await flush();
    }
    expect(m.resume).not.toHaveBeenCalled();
    expect(m.frame()).not.toContain('Ship the release?');
  });

  describe('below 80×24 a key the Home does not deliver is still typing, as far as the card goes', () => {
    /** A typeahead window longer than the test, every other layer off: what separates the two runs below is the one key typed before the chord. */
    const TYPEAHEAD: ApprovalGuard = { ...OFF, typeaheadMs: 60_000 };
    /** The card opened below the minimum and acknowledged as shown, so that the typeahead is the only thing that can refuse a chord. */
    async function openSmall(): Promise<{
      readonly m: Mounted;
      readonly card: RunCard;
    }> {
      const m = mount({ size: { cols: 60, rows: 20 }, guard: TYPEAHEAD });
      await settleFrames();
      m.controller.handleKey('', { downArrow: true });
      m.controller.handleKey('', { return: true });
      await eventually(() => m.controller.getSnapshot().screen?.kind === 'gate-card');
      const screen = m.controller.getSnapshot().screen;
      if (screen?.kind !== 'gate-card') throw new Error('Expected the gate card.');
      m.controller.bindGateCardFrame(() => true);
      screen.card.shown(screen.card.getSnapshot());
      return { m, card: screen.card };
    }

    it('control: with nothing typed, a chord given to the card answers', async () => {
      const { m, card } = await openSmall();
      expect(card.input('y', { ctrl: true })).toMatchObject({ kind: 'answered' });
      expect(m.resume).toHaveBeenCalledOnce();
    });

    it('a letter typed below the minimum is not delivered and not lost to the guard: the chord right after it is refused', async () => {
      const { m, card } = await openSmall();
      m.harness.stdin.write('x');
      await flush();
      expect(card.input('y', { ctrl: true })).toEqual({ kind: 'refused' });
      expect(m.resume).not.toHaveBeenCalled();
    });
  });
});

describe('Esc and Ctrl+C close the card and decide nothing', () => {
  it('Esc closes the card and the run stays parked: nothing is answered, and its row is back', async () => {
    const m = mount();
    await openCard(m);
    await settleFrames(8);
    m.harness.stdin.write(ESC);
    // Either outcome ends the wait, so a card that ANSWERED on Esc fails the assertions below instead of timing out.
    await eventually(
      () => m.controller.getSnapshot().screen === undefined || m.resume.mock.calls.length > 0,
    );
    expect(m.resume, 'Esc decides nothing').not.toHaveBeenCalled();
    expect(m.controller.getSnapshot().screen).toBeUndefined();
    await eventually(() => m.frame().includes('Attention required'));
    expect(m.frame()).toContain('|| approval | run-0001');
    expect(m.controller.getSnapshot().parkedRuns).toEqual([ROW]);
  });

  it('Ctrl+C on the card closes it too: nothing is answered and the interrupt keymap is not armed', async () => {
    const m = mount();
    await openCard(m);
    await settleFrames(8);
    m.harness.stdin.write(CTRL_C);
    await eventually(() => m.controller.getSnapshot().screen === undefined);
    expect(m.resume).not.toHaveBeenCalled();
    expect(m.controller.getSnapshot().interruptArmed).toBe(false);
    expect(m.frame()).not.toContain('[Ctrl+C] exit (again)');
  });

  it('Ctrl+C on a card opened from the run view closes the card AND the view (ADR-0139 §5), arming nothing; Esc is the one step back', async () => {
    const m = mount({ host: PARKED_HOST });
    await settleFrames();
    expect(m.controller.openScreen('run-view', { runId: RUN })).toBe(true);
    await eventually(() => m.frame().includes('Enter open the gate'), 'the run view');
    m.harness.stdin.write(ENTER);
    await eventually(() => m.controller.getSnapshot().screen?.kind === 'gate-card', 'the card');
    await eventually(() => m.frame().includes('Waiting for you'), 'the card`s frame');
    m.harness.stdin.write(CTRL_C);
    await eventually(() => m.controller.getSnapshot().screen === undefined, 'the landing');
    expect(m.resume, 'a close decides nothing').not.toHaveBeenCalled();
    expect(m.controller.getSnapshot().interruptArmed).toBe(false);
    expect(m.frame()).not.toContain('[Ctrl+C] exit (again)');

    // Esc, by contrast, steps back to the view.
    expect(m.controller.openScreen('run-view', { runId: RUN })).toBe(true);
    await eventually(() => m.frame().includes('Enter open the gate'), 'the run view');
    m.harness.stdin.write(ENTER);
    await eventually(() => m.controller.getSnapshot().screen?.kind === 'gate-card', 'the card');
    await settleFrames(8);
    m.harness.stdin.write(ESC);
    await eventually(() => m.controller.getSnapshot().screen?.kind === 'run-view', 'the run view');
  });

  it('a card closed while an answer is in flight does not take the answer back, and the closed card answers nothing more', async () => {
    const m = mount({ reply: STARTED });
    await openCard(m);
    await answerOnceThePaintLanded(m);
    m.harness.stdin.write(ESC);
    await eventually(() => m.controller.getSnapshot().screen === undefined);
    expect(m.resume).toHaveBeenCalledOnce();
    m.harness.stdin.write(CTRL_Y);
    await flush();
    expect(m.resume).toHaveBeenCalledOnce();
  });

  it('a paste into the card answers nothing, even a pasted letter that is a chord`s', async () => {
    const m = mount();
    await openCard(m);
    await settleFrames(8);
    m.controller.handlePaste('y');
    m.controller.handlePaste('\x19');
    await flush();
    expect(m.resume).not.toHaveBeenCalled();
    expect(m.controller.getSnapshot().screen?.kind).toBe('gate-card');
  });
});

describe('the dwell, with the real stdin path and a dwell that is not zero', () => {
  /** What `run-card-keys.test.ts` pins on the model, here through the mounted app: the card's frame is acknowledged by the host. */
  const DWELL = { settleMs: 400, quietMs: 0, typeaheadMs: 0, lockoutMs: 0 } as const;

  it('a Ctrl+Y inside the dwell of the painted frame answers nothing, and the one after it answers once', async () => {
    let now = 10_000;
    const m = mount({ guard: DWELL, now: () => now });
    await openCard(m);
    await eventually(m.cardPainted, 'the card`s frame being painted');
    // The frame was shown at `now`: 399 ms later is inside the dwell, and the card is still waiting.
    now += 399;
    m.harness.stdin.write(CTRL_Y);
    await settleFrames(8);
    expect(m.resume, 'inside the dwell: nothing was sent').not.toHaveBeenCalled();
    expect(m.controller.getSnapshot().screen).toMatchObject({ kind: 'gate-card' });
    // A refused key restarts nothing here (the lockout is off), and the dwell is over one millisecond later.
    now += 1;
    m.harness.stdin.write(CTRL_Y);
    await eventually(() => m.resume.mock.calls.length > 0, 'the answer reaching the run host');
    expect(m.resume).toHaveBeenCalledOnce();
  });

  it('a different gate under the cursor is a new frame: its dwell starts again', async () => {
    let now = 10_000;
    const second: RunGates = {
      ...APPROVAL_RUN,
      gates: [
        ...APPROVAL_RUN.gates,
        {
          runId: RUN,
          gateId: 'g2',
          nodeId: 'second-step',
          gateType: 'approval',
          message: 'And this one?',
          accepts: ['approved', 'rejected'],
        },
      ],
    };
    const m = mount({ guard: DWELL, now: () => now, run: second });
    await openCard(m);
    await eventually(m.cardPainted, 'the first gate painted');
    now += 1_000;
    m.harness.stdin.write(DOWN);
    await eventually(() => m.frame().includes('gate 2 of 2'), 'the second gate shown');
    // The dwell counts from the frame that SHOWS this gate: a key at once is refused, however old the first frame was.
    m.harness.stdin.write(CTRL_Y);
    await settleFrames(8);
    expect(m.resume).not.toHaveBeenCalled();
    await eventually(m.cardPainted, 'the second gate painted');
    now += 400;
    m.harness.stdin.write(CTRL_Y);
    await eventually(() => m.resume.mock.calls.length > 0, 'the answer reaching the run host');
    expect(m.resume).toHaveBeenCalledWith(expect.objectContaining({ gate: 'g2' }));
  });
});

describe('the message and the input gate, at 80×24 through the mounted app', () => {
  it('a message longer than the card`s room says where to read the rest, and the card is still answerable', async () => {
    const long = Array.from({ length: 30 }, (_, i) => `step ${String(i + 1)}`).join('\n');
    const m = mount({
      size: { cols: 80, rows: 24 },
      run: {
        ...APPROVAL_RUN,
        gates: [{ ...APPROVAL_RUN.gates[0], message: long } as RunGates['gates'][number]],
      },
    });
    await openCard(m);
    const lines = m.frame().split('\n');
    expect(lines.length, 'the whole card fits 24 rows').toBeLessThanOrEqual(23);
    expect(m.frame()).toContain('step 1');
    expect(m.frame(), 'the tail is not on screen').not.toContain('step 30');
    expect(m.frame()).toContain('The message continues. To read all of it, run:');
    expect(m.frame()).toContain('relavium gate list run-0001');
    expect(m.frame()).toContain('[Ctrl+Y] Approve | [Ctrl+N] Reject | Esc leaves it pending');
    await answerOnceThePaintLanded(m);
    expect(m.resume).toHaveBeenCalledOnce();
  });

  it.each([true, false])(
    'keeps Meta separate from coalesced Escape in a gate field, alternate=%s',
    async (alternateScreen) => {
      const m = mount({
        alternateScreen,
        size: { cols: 80, rows: 24 },
        rows: [{ runId: RUN, kind: 'input', gates: 1 }],
        run: {
          ...APPROVAL_RUN,
          gates: [
            {
              runId: RUN,
              gateId: 'region',
              nodeId: 'ask',
              gateType: 'input',
              message: 'Which region?',
              accepts: ['input_provided', 'rejected'],
            },
          ],
        },
      });
      await openCard(m);
      await eventually(m.cardPainted, 'gate prompt');
      m.harness.stdin.write(ENTER);
      await eventually(() => m.frame().includes('Type a value') && m.cardPainted(), 'input field');
      m.harness.stdin.write('\x1bs');
      await settleFrames();
      expect(m.frame()).toContain('Type a value');
      m.harness.stdin.write(bracketed('east'));
      await eventually(() => m.frame().includes('east') && m.cardPainted(), 'ordinary paste');
      m.harness.stdin.write('\x1bsuffix');
      await settleFrames();
      expect(m.controller.getSnapshot().screen).toBeUndefined();
      expect(m.controller.getSnapshot().input.text).toBe('');
      expect(m.resume).not.toHaveBeenCalled();
    },
  );

  it('answers an input gate only through the measured raw-text field at the terminal floor', async () => {
    const m = mount({
      size: { cols: 80, rows: 24 },
      rows: [{ runId: RUN, kind: 'input', gates: 1 }],
      run: {
        ...APPROVAL_RUN,
        gates: [
          {
            runId: RUN,
            gateId: 'destination',
            nodeId: 'ask',
            gateType: 'input',
            message: 'Choose a region',
            accepts: ['input_provided', 'rejected'],
          },
        ],
      },
    });
    await settleFrames();
    m.harness.stdin.write(DOWN);
    await eventually(
      () => m.frame().includes('Enter open input gate') && m.homePainted(),
      'the focused input row, which says what Enter does',
    );
    // the row names its kind; the hint says what `Enter` does on it (MVP-11 unit 7)
    expect(m.frame()).toContain('> || input | run-0001');
    expect(m.frame()).toContain('Enter open input gate');
    m.harness.stdin.write(ENTER);
    await eventually(() => m.controller.getSnapshot().screen?.kind === 'gate-card', 'the card');
    await eventually(() => m.frame().includes('Waiting for you'), 'the card`s frame');
    const frame = m.frame();
    expect(frame).toContain('Text is saved with this run. Do not enter secrets.');
    expect(frame).toContain('Gate destination');
    expect(frame).toContain('Rejecting does not stop the run: the workflow routes on a rejection.');
    expect(frame).toContain('[Ctrl+N] Reject | Esc leave');
    expect(frame).not.toContain('[Ctrl+Y] Approve');
    await settleFrames();
    m.harness.stdin.write(ENTER);
    await eventually(() => m.frame().includes('Type a value'), 'measured field');
    m.controller.handlePaste('0042');
    await eventually(() => m.frame().includes('0042'), 'raw text');
    await settleFrames();
    expect(m.resume).not.toHaveBeenCalled();
    m.harness.stdin.write(ENTER);
    await eventually(() => m.resume.mock.calls.length === 1, 'one answer');
    expect(m.resume.mock.calls[0]?.[0]).toMatchObject({
      gate: 'destination',
      decision: { decision: 'input_provided', payload: '0042' },
    });
    expect(m.controller.getSnapshot().input.text).toBe('');
    expect(m.controller.getSnapshot().historyEntries).toHaveLength(0);
  });
});

describe('what an Attention row says of the run it names', () => {
  const UUID = '0b8f3a52-9d41-4c6e-8a07-5e2d1c9b7f64';

  // MVP-11 unit 7 (the maintainer's simplified rows): `workflow · kind · deadline · short id`, no key on the row (the hint names the focused
  // row's `Enter`), the same words at 80 and 100 columns: the row fits both whole.
  it.each([
    [80, '|| deploy | approval | expires in 5m | 0b8f3a52', '> || deploy | approval | expires in 5m | 0b8f3a52'],
    [100, '|| deploy | approval | expires in 5m | 0b8f3a52', '> || deploy | approval | expires in 5m | 0b8f3a52'],
  ] as const)(
    'at %i columns it keeps the workflow, the kind, the deadline and the short id',
    async (cols, unfocused, focusedRow) => {
      const m = mount({
        size: { cols, rows: 24 },
        // The app's clock reads 0: a deadline five minutes after the epoch is five minutes away.
        rows: [
          {
            runId: UUID,
            kind: 'approval',
            gates: 1,
            workflow: 'deploy',
            expiresAt: '1970-01-01T00:05:00.000Z',
          },
        ],
      });
      await toWorkPagePrompt(m);
      const row = m
        .frame()
        .split('\n')
        .find((line) => line.includes('||'));
      expect(row?.trimStart()).toBe(unfocused);
      m.harness.stdin.write(UP);
      await eventually(
        () => m.frame().includes('Enter open') && m.homePainted(),
        'the focused row on screen',
      );
      const focused = m
        .frame()
        .split('\n')
        .find((line) => line.includes('||'));
      expect(focused?.trimStart()).toBe(focusedRow);
      expect((focused ?? '').length, 'inside the columns').toBeLessThanOrEqual(cols);
    },
  ); // prettier-ignore

  it('an overdue gate says `expired` in the row, with colour off too', async () => {
    const m = mount({
      size: { cols: 80, rows: 24 },
      rows: [
        {
          runId: RUN,
          kind: 'approval',
          gates: 1,
          workflow: 'deploy',
          expiresAt: '1969-12-31T23:00:00.000Z',
        },
      ],
    });
    await toWorkPagePrompt(m);
    expect(m.frame()).toContain('|| deploy | approval | expired | run-0001');
  });
});

describe('reading a fresh input gate frame', () => {
  const run: RunGates = {
    ...APPROVAL_RUN,
    parkedSince: new Date(1).toISOString(),
    gates: [
      {
        gateType: 'input',
        accepts: ['input_provided', 'rejected'],
        gateId: 'destination',
        runId: RUN,
        nodeId: 'choose',
        message: 'Choose a region',
        expiresAt: new Date(1000).toISOString(),
        timeoutAction: 'reject',
      },
    ],
  };
  async function fill(m: Mounted) {
    await openCard(m);
    await eventually(m.cardPainted);
    m.harness.stdin.write(ENTER);
    await eventually(() => m.frame().includes('Type a value') && m.cardPainted());
    m.controller.handlePaste('west');
    await eventually(() => m.frame().includes('west') && m.cardPainted());
  }
  it.each([false, true])(
    'retires expired text and reopens with the expired deadline, alternate=%s',
    async (alternateScreen) => {
      let wall = 100;
      const m = mount({
        alternateScreen,
        run,
        wallClock: () => wall,
        size: { cols: 80, rows: 24 },
      });
      await fill(m);
      wall = 1000;
      m.harness.stdin.write(ENTER);
      await eventually(() => m.frame().includes('Deadline passed') && m.cardPainted());
      expect(m.frame()).not.toContain('west');
      expect(m.frame()).toContain('Deadline expired');
      m.harness.stdin.write(ENTER);
      await eventually(() => m.frame().includes('Type a value'));
      expect(m.frame()).toContain('Deadline expired');
      expect(m.resume).not.toHaveBeenCalled();
    },
  );
  it('does not accept Enter while the unlocked legend has not been painted', async () => {
    let now = 100;
    const m = mount({
      run,
      wallClock: () => 0,
      guard: { ...OFF, typeaheadMs: 1500 },
      now: () => now,
    });
    await fill(m);
    expect(m.frame()).toContain('send value (wait)');
    now += 1501;
    m.harness.stdin.write(ENTER);
    await settleFrames();
    expect(m.resume).not.toHaveBeenCalled();
  });
  it.each([
    ['send', ENTER],
    ['reject', '\x0e'],
  ])('a held %s from below the terminal floor cannot answer on return', async (_, press) => {
    let now = 0;
    const m = mount({
      run,
      wallClock: () => 0,
      now: () => now,
      guard: { ...OFF, lockoutMs: APPROVAL_LOCKOUT_MS, typeaheadMs: APPROVAL_TYPEAHEAD_MS },
    });
    await fill(m);
    const screen = m.controller.getSnapshot().screen;
    if (screen?.kind !== 'gate-card') throw new Error('Expected gate card');
    now = 3000;
    screen.card.lock.sync();
    await eventually(() => m.cardPainted(true));
    m.resize(60, 20);
    await eventually(() => m.frame().includes('Enlarge to 80x24'));
    m.harness.stdin.write(press);
    await settleFrames();
    m.resize(80, 24);
    await eventually(() => m.frame().includes('west') && m.cardPainted());
    now += 1800;
    screen.card.lock.sync();
    await settleFrames();
    m.harness.stdin.write(press);
    await settleFrames();
    expect(m.resume).not.toHaveBeenCalled();
    expect(m.frame()).toContain('(wait)');
    now += APPROVAL_LOCKOUT_MS;
    screen.card.lock.sync();
    await eventually(() => m.cardPainted(true));
    m.harness.stdin.write(press);
    await eventually(() => m.resume.mock.calls.length === 1);
  });
  it.each([
    ['legacy', '\x0e', false],
    ['CSI-u', '\x1b[110;5u', false],
    ['legacy during a busy prompt', '\x0e', true],
    ['CSI-u during a busy prompt', '\x1b[110;5u', true],
  ] as const)(
    'keeps a held %s rejection off the next budget after a long handoff',
    async (_, press, busy) => {
      let now = 0;
      let current = run;
      let handoff: ((end: HostedLegEnd) => void) | undefined;
      const ended = new Promise<HostedLegEnd>((resolve) => {
        handoff = resolve;
      });
      const native = createNativePromptChannel({ now: () => now, guard: OFF });
      const m = mount({
        ...(busy ? { native } : {}),
        read: () => current,
        wallClock: () => 0,
        now: () => now,
        guard: { ...OFF, lockoutMs: APPROVAL_LOCKOUT_MS },
        reply: { kind: 'started', leg: 'resume', runId: RUN, ended },
      });
      await fill(m);
      const screen = m.controller.getSnapshot().screen;
      if (screen?.kind !== 'gate-card') throw new Error('Expected gate card');
      now += APPROVAL_LOCKOUT_MS;
      screen.card.lock.sync();
      await eventually(() => m.cardPainted(true));
      if (busy) {
        let release: (() => void) | undefined;
        const wait = new Promise<void>((resolve) => {
          release = resolve;
        });
        m.resume.mockImplementationOnce(async () => {
          native.flow.begin();
          native.flow.busy('Answering the gate…');
          await wait;
          await native.flow.end();
          return { kind: 'started', leg: 'resume', runId: RUN, ended };
        });
        m.harness.stdin.write(ENTER);
        await eventually(() => m.frame().includes('Answering the gate'));
        m.harness.stdin.write(press);
        await settleFrames();
        release?.();
      } else m.harness.stdin.write(press);
      await eventually(() => m.frame().includes('Response submitted'));
      current = BUDGET_RUN;
      now += 5000;
      handoff?.(PAUSED_END);
      await eventually(() => m.frame().includes('Abort') && m.cardPainted());
      expect(m.resume).toHaveBeenCalledOnce();
      for (const elapsed of [1800, 100, 100, 100]) {
        now += elapsed;
        m.harness.stdin.write(press);
        await settleFrames();
      }
      expect(m.resume).toHaveBeenCalledOnce();
      now += APPROVAL_LOCKOUT_MS;
      m.resume.mockResolvedValueOnce(STARTED);
      m.harness.stdin.write(press);
      await settleFrames();
      expect(m.resume).toHaveBeenCalledTimes(2);
      expect(m.resume.mock.calls[1]?.[0]).toMatchObject({
        gate: 'b1',
        kind: 'budget',
        decision: { decision: 'rejected' },
      });
      native.ui.dispose();
    },
  );
  it.each(['run completed; nothing to resume', 'gate destination already resolved'])(
    'keeps the verified no-op after the park disappears: %s',
    async (message) => {
      let current: RunGates | undefined = run;
      const m = mount({
        read: () => current,
        wallClock: () => 0,
        reply: { kind: 'settled', message },
      });
      await fill(m);
      current = undefined;
      m.harness.stdin.write(ENTER);
      await eventually(() => m.resume.mock.calls.length === 1);
      await settleFrames();
      expect(m.frame()).toContain(message);
      expect(m.frame()).not.toMatch(/send value|Type a value|west/u);
      m.harness.stdin.write(ENTER);
      await settleFrames();
      expect(m.resume).toHaveBeenCalledOnce();
    },
  );
  it('treats a missing park as unverified, without offering the old field', async () => {
    let current: RunGates | undefined = run;
    const m = mount({
      read: () => current,
      wallClock: () => 0,
      reply: { kind: 'started', leg: 'resume', runId: RUN, ended: Promise.resolve(PAUSED_END) },
    });
    await fill(m);
    current = undefined;
    m.harness.stdin.write(ENTER);
    await eventually(() => m.frame().includes('unverified'));
    expect(m.frame()).not.toMatch(/Run paused|already decided|west/u);
    expect(m.frame()).toContain('/workflows');
    expect(m.resume).toHaveBeenCalledOnce();
  });
  it('does not restore a card closed while its next park is being read', async () => {
    let read = (): RunGates => run;
    const m = mount({
      read: () => read(),
      wallClock: () => 0,
      reply: { kind: 'started', leg: 'resume', runId: RUN, ended: Promise.resolve(PAUSED_END) },
    });
    await fill(m);
    read = () => {
      m.controller.handleKey('', { escape: true });
      return { ...APPROVAL_RUN, parkedSince: new Date(2000).toISOString() };
    };
    m.harness.stdin.write(ENTER);
    await eventually(() => m.resume.mock.calls.length > 0);
    await settleFrames();
    expect(m.controller.getSnapshot().screen).toBeUndefined();
    expect(m.resume).toHaveBeenCalledOnce();
  });
  it('uses the new park and question without carrying over the answer', async () => {
    let current = run;
    const m = mount({
      read: () => current,
      wallClock: () => 0,
      reply: { kind: 'started', leg: 'resume', runId: RUN, ended: Promise.resolve(PAUSED_END) },
    });
    await fill(m);
    current = { ...APPROVAL_RUN, parkedSince: new Date(2000).toISOString() };
    m.harness.stdin.write(ENTER);
    await eventually(() => m.frame().includes('Ship the release?'));
    expect(m.frame()).not.toContain('west');
    expect(m.controller.getSnapshot().screen).toMatchObject({
      kind: 'gate-card',
      waitingSinceMs: 2000,
    });
    expect(m.resume).toHaveBeenCalledOnce();
  });
});
