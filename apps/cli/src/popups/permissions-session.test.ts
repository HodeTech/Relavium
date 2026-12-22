/**
 * The `/permissions` popup's state machine through the settings opener and a real popup host on a manual clock
 * ([ADR-0137](../../../../docs/decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §2 as a popup, ADR-0148 §3, §6,
 * §10; MVP-11 step 5c; Remember retired, ADR-0174): it opens on the lists read now; `[d]` (or `Del`) arms the highlighted row's withdrawal;
 * `Enter` withdraws exactly that row, by its identity, only through the host's guard (800 ms after the line's frame was seen, not after 10 s);
 * the lists are read again and the result is announced on the HOST's channel; `Esc` keeps the row, `Ctrl+C` closes; a failed withdrawal and a
 * port that throws say so with no path; nothing ever reaches anywhere but the popup and the host's channel.
 */
import { describe, expect, it, vi } from 'vitest';

import type {
  PermissionEntry,
  PermissionsPort,
  PermissionsSnapshot,
  WithdrawAnswer,
} from '../permissions/chat-permissions.js';
import { CliError } from '../process/errors.js';
import { permissionEntries, PERMISSIONS_STEP, WITHDRAW_CONTROL } from './permissions-popup.js';
import { currentStep, visibleRows } from './popup-reducer.js';
import { DOWN, ENTER, ESC, settingsRig, fakeModeMember } from './settings.test-support.js';

const FULL: PermissionsSnapshot = {
  session: [
    { argv: ['git', 'status'], text: 'git status' },
    { argv: ['pnpm', 'test'], text: 'pnpm test' },
    { argv: ['npm', 'run', 'build'], text: 'npm run build' },
  ],
};

/** A port over `initial` whose withdrawal removes the approval it names (or answers `answer`), every call recorded. */
function fakePort(
  initial: PermissionsSnapshot = FULL,
  answer?: (entry: PermissionEntry) => WithdrawAnswer,
) {
  let current = initial;
  const withdraw = vi.fn((entry: PermissionEntry): WithdrawAnswer => {
    if (answer !== undefined) return answer(entry);
    if (entry.kind === 'session')
      current = {
        ...current,
        session: (current.session ?? []).filter((row) => row.text !== entry.row.text),
      };
    return { tone: 'done', text: 'Session approval withdrawn.' };
  });
  const load = vi.fn(() => current);
  const port: PermissionsPort = { surface: 'chat', load, withdraw };
  return { port, withdraw, load };
}

/** The popup opened and settled over `port`, in `ask` mode. */
function opened(port: PermissionsPort, mode: () => 'ask' | 'auto' | 'plan' = () => 'ask') {
  const r = settingsRig();
  const result = r.open({ permissions: { port, mode } }, 'permissions');
  expect(result.opened).toBe(true);
  r.settle();
  const step = (): number | undefined => r.host.getSnapshot().frame?.stepIndex;
  const content = () => {
    const frame = r.host.getSnapshot().frame;
    return frame === undefined ? undefined : currentStep(frame).state.content;
  };
  const highlighted = (): string | undefined => {
    const frame = r.host.getSnapshot().frame;
    if (frame === undefined) return undefined;
    const { state } = currentStep(frame);
    return visibleRows(state)[state.selected]?.id;
  };
  /** `[d]` and the line's frame acknowledged, as the slot acknowledges it. */
  const arm = (key: 'd' | 'Del' = 'd'): void => {
    if (key === 'd') r.press('d');
    else r.press('', { delete: true });
    r.host.shown(r.host.getSnapshot());
  };
  const notice = (): string | undefined => r.notifications.getSnapshot().current?.text;
  return { ...r, step, content, highlighted, arm, notice };
}

describe('opening', () => {
  it.each(['mode', 'permissions'] as const)(
    'rechecks a cached project grant on opening %s in an idle chat',
    async (command) => {
      const { port } = fakePort();
      const r = settingsRig();
      const detect = vi.fn(() =>
        Promise.resolve({
          kind: 'active' as const,
          mechanism: 'seatbelt' as const,
          version: 'fixture',
          currentProject: true as const,
        }),
      );
      expect(
        r.open(
          {
            mode: fakeModeMember({ current: 'ask', startup: 'ask' }).member,
            permissions: {
              port,
              mode: () => 'ask',
              confinement: {
                peek: () => ({ kind: 'unavailable', reason: 'current-project-grant-required' }),
                detect,
                currentProject: {
                  root: '/checkout',
                  status: () => ({ kind: 'granted', identity: 'project' }),
                  requiresConfinement: () => true,
                  enterUnconfined: (run) => run(),
                  resolveRuntime: (path) => path,
                  save: () => Promise.resolve(),
                },
              },
            },
          },
          command,
        ).opened,
      ).toBe(true);
      await vi.waitFor(() => expect(detect).toHaveBeenCalledOnce());
    },
  );

  it('shows the full confinement explanation when a pending check settles', async () => {
    const { port } = fakePort();
    const r = settingsRig();
    const active = { kind: 'active', mechanism: 'seatbelt', version: 'fixture' } as const;
    let state: typeof active | undefined;
    const detect = vi.fn(async () => {
      await Promise.resolve();
      state = active;
      return state;
    });
    expect(
      r.open(
        {
          permissions: {
            port,
            mode: () => 'auto',
            confinement: {
              peek: () => state,
              detect,
            },
          },
        },
        'permissions',
      ).opened,
    ).toBe(true);
    const contents = () => {
      const frame = r.host.getSnapshot().frame;
      return frame === undefined ? undefined : currentStep(frame).state.content;
    };
    expect(contents()?.kind).toBe('loading');
    await vi.waitFor(() => expect(contents()?.kind).toBe('list'));
    const content = contents();
    if (content?.kind !== 'list') throw new Error('Expected the approval list.');
    const text = content.rows.map(({ label }) => label).join(' ');
    expect(text).toContain('Confinement · on · macOS Seatbelt');
    expect(text).toContain(
      'Verify commands run confined: no network, writes only inside the project',
    );
    expect(text).not.toContain('never remembered');
    expect(text).not.toContain('Auto asks');
  });

  it('a `[d]` in the popup’s first half second is dropped without a word (nothing armed, nothing said); the next `[d]` after it arms', () => {
    const { port } = fakePort();
    const r = settingsRig();
    expect(r.open({ permissions: { port, mode: () => 'ask' } }, 'permissions').opened).toBe(true);
    r.host.shown(r.host.getSnapshot());
    r.clock.advance(100);
    r.press('d');
    expect(r.host.getSnapshot().frame?.stepIndex).toBe(PERMISSIONS_STEP.list);
    expect(r.notifications.getSnapshot().current).toBeUndefined();
    expect(r.announced).toEqual([]);
    r.clock.advance(400); // the opening guard's settle has passed
    r.press('d');
    expect(r.host.getSnapshot().frame?.stepIndex).toBe(PERMISSIONS_STEP.withdraw);
  });

  it('opens on the lists read now, the first session approval highlighted, `[d]` offered', () => {
    const { port, load } = fakePort();
    const p = opened(port);
    expect(load).toHaveBeenCalledTimes(1);
    expect(p.host.getSnapshot().frame?.spec.id).toBe('permissions');
    expect(p.content()?.kind).toBe('list');
    expect(p.highlighted()).toBe('entry:0');
    const frame = p.host.getSnapshot().frame;
    if (frame === undefined) throw new Error('open');
    expect(currentStep(frame).spec.controls).toEqual([WITHDRAW_CONTROL]);
  });

  it('a port that throws on the read (a defect) shows that it could not read, with nothing to arm; Esc closes', () => {
    const { port } = fakePort();
    const p = opened({
      ...port,
      load: () => {
        throw new Error('/home/someone/.relavium/history.db: EACCES');
      },
    });
    expect(p.content()).toMatchObject({ kind: 'error', what: 'Could not read the permissions.' });
    expect(JSON.stringify(p.content())).not.toContain('/home/someone');
    p.press('d');
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    p.press('', ESC);
    expect(p.host.getSnapshot().open).toBe(false);
  });

  it('keeps status visible and offers no withdrawal when there are no approvals', () => {
    const { port, withdraw } = fakePort({ session: [] });
    const p = opened(port);
    const content = p.content();
    expect(content?.kind).toBe('report');
    expect(content?.kind === 'report' && content.lines).toContain('Reviewer: off');
    p.press('d');
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    expect(withdraw).not.toHaveBeenCalled();
  });
});

describe('recent approval decisions', () => {
  it.each([{ session: [] }, { session: FULL.session ?? [] }])(
    'opens a scrollable report independently of the approvals ($session)',
    ({ session }) => {
      const { port, withdraw } = fakePort({
        session,
        decisions: {
          rows: Array.from({ length: 20 }, (_, index) => ({
            turnIndex: 21 - index,
            createdAt: Date.UTC(2026, 10, 30, 12, 21 - index),
            mode: 'ask',
            actionClass: 'process',
            toolLabel: 'run_command',
            commandClass: 'C2',
            answer: 'approve',
            scope: 'once',
            denialClass: null,
            latencyMs: 600,
          })),
          total: 23,
          dropped: 0,
        },
      });
      const popup = opened(port);
      popup.press('r');
      popup.host.shown(popup.host.getSnapshot());
      expect(popup.step()).toBe(PERMISSIONS_STEP.decisions);
      const report = popup.content();
      expect(report?.kind).toBe('report');
      if (report?.kind !== 'report') throw new Error('Expected a report');
      expect(report.lines[0]).toBe('20 of 23 decisions · newest first');
      expect(report.lines.at(-1)).toContain('12:02 UTC');
      expect(popup.highlighted()).toBeUndefined();
      popup.clock.advance(600);
      popup.press('', { end: true });
      const frame = popup.host.getSnapshot().frame;
      if (frame === undefined) throw new Error('Expected the popup to be open');
      expect(currentStep(frame).state.offset).toBeGreaterThan(0);
      popup.press('d');
      popup.press('', ENTER);
      expect(withdraw).not.toHaveBeenCalled();
      popup.press('', ESC);
      expect(popup.step()).toBe(PERMISSIONS_STEP.list);
    },
  );
});

describe('a withdrawal: [d], then Enter through the host’s guard', () => {
  it('`[d]` arms the highlighted row’s line, which names it; Enter 800 ms after the line was seen withdraws exactly it, by identity', () => {
    const { port, withdraw, load } = fakePort();
    const p = opened(port);
    p.arm();
    expect(p.step()).toBe(PERMISSIONS_STEP.withdraw);
    const line = p.content();
    expect(line?.kind === 'report' ? line.lines[1] : '').toBe('  git status');
    expect(withdraw, 'arming withdraws nothing').not.toHaveBeenCalled();
    p.clock.advance(800);
    p.press('', ENTER);
    expect(withdraw).toHaveBeenCalledTimes(1);
    expect(withdraw.mock.calls[0]?.[0]).toEqual({ kind: 'session', row: FULL.session?.[0] });
    // The lists read again: the row is gone, the popup is back on them, and the result is the host's announcement.
    expect(load).toHaveBeenCalledTimes(2);
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    const labels = p.content()?.kind === 'list' ? JSON.stringify(p.content()) : '';
    expect(labels).toContain('This session · approved (2)');
    expect(labels).not.toContain('git status');
    expect(p.announced).toEqual(['Withdrawn: git status']);
    expect(p.notice()).toBe('Withdrawn: git status');
    expect(p.host.getSnapshot().open, 'the popup stays open on the refreshed lists').toBe(true);
  });

  it('the Delete key arms it too; ↓ to the next approval withdraws that one by its exact argv', () => {
    const { port, withdraw } = fakePort();
    const p = opened(port);
    p.press('', DOWN);
    expect(p.highlighted()).toBe('entry:1');
    p.arm('Del');
    expect(p.step()).toBe(PERMISSIONS_STEP.withdraw);
    p.clock.advance(900);
    p.press('', ENTER);
    expect(withdraw.mock.calls[0]?.[0]).toEqual({ kind: 'session', row: FULL.session?.[1] });
    expect(p.announced).toEqual(['Withdrawn: pnpm test']);
  });

  it('an Enter 799 ms after the line was seen withdraws nothing: the line is gone and the popup says why', () => {
    const { port, withdraw } = fakePort();
    const p = opened(port);
    p.arm();
    p.clock.advance(799);
    p.press('', ENTER);
    expect(withdraw).not.toHaveBeenCalled();
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    expect(p.notice()).toBe('Nothing withdrawn: too soon. [d] asks again.');
    expect(p.announced).toEqual([]);
  });

  it('after ten seconds the host takes the line away and the popup says time ran out; an Enter then withdraws nothing', () => {
    const { port, withdraw } = fakePort();
    const p = opened(port);
    p.arm();
    p.clock.advance(10_001);
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    expect(p.notice()).toBe('Nothing withdrawn: time ran out. [d] asks again.');
    p.press('', ENTER);
    expect(withdraw).not.toHaveBeenCalled();
  });

  it('Esc keeps the row (back to the lists), and Esc again closes; Ctrl+C on the line steps back too, and on the lists closes', () => {
    const { port, withdraw } = fakePort();
    const p = opened(port);
    p.arm();
    p.clock.advance(900);
    p.press('', ESC);
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    expect(p.host.getSnapshot().open).toBe(true);
    p.clock.advance(2100);
    p.arm();
    p.clock.advance(900);
    p.press('c', { ctrl: true });
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    p.press('c', { ctrl: true });
    expect(p.host.getSnapshot().open).toBe(false);
    expect(withdraw).not.toHaveBeenCalled();
    expect(p.announced).toEqual([]);
  });

  it('a letter typed over the line withdraws nothing; `[d]` then arms nothing until an arrow key, and says so', () => {
    const { port, withdraw } = fakePort();
    const p = opened(port);
    p.arm();
    p.clock.advance(900);
    p.press('x');
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    expect(p.notice()).toBe('Nothing withdrawn: a key was typed. ↑/↓, then [d].');
    p.press('d');
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    p.press('', DOWN);
    p.press('', { upArrow: true });
    p.arm();
    expect(p.step()).toBe(PERMISSIONS_STEP.withdraw);
    expect(withdraw).not.toHaveBeenCalled();
  });

  it('SECURITY: a line typed ahead (`run the build`, Enter, Delete, Enter) at any pace withdraws nothing', () => {
    for (const pace of [0, 110, 400]) {
      const { port, withdraw } = fakePort();
      const p = opened(port);
      for (const key of [...'run the build'].map((char) => [char, {}] as const)) {
        p.press(key[0], key[1]);
        p.clock.advance(pace);
      }
      p.press('', ENTER);
      p.clock.advance(pace);
      p.press('', { delete: true });
      p.host.shown(p.host.getSnapshot());
      p.clock.advance(pace + 900);
      p.press('', ENTER);
      expect(withdraw, `${String(pace)} ms a key`).not.toHaveBeenCalled();
      expect(p.step()).toBe(PERMISSIONS_STEP.list);
    }
  });
});

describe('the floor the sheet’s tests held, kept for the popup that replaced it (review round 1, D-3)', () => {
  it('a `d` with Ctrl or Meta held arms nothing, and a Delete with either held is an edit, not the control', () => {
    const { port, withdraw } = fakePort();
    const p = opened(port);
    for (const key of [{ ctrl: true }, { meta: true }] as const) {
      p.press('d', key);
      expect(p.step(), JSON.stringify(key)).toBe(PERMISSIONS_STEP.list);
      p.press('', { ...key, delete: true });
      expect(p.step(), `Delete with ${JSON.stringify(key)}`).toBe(PERMISSIONS_STEP.list);
    }
    expect(withdraw).not.toHaveBeenCalled();
  });

  it('a paste over the line withdraws nothing and says a key was typed; `[d]` then arms nothing until an arrow key', () => {
    const { port, withdraw } = fakePort();
    const p = opened(port);
    p.arm();
    p.clock.advance(900);
    p.host.paste('run the build');
    p.press('', ENTER);
    expect(withdraw).not.toHaveBeenCalled();
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    p.clock.advance(2100);
    p.press('d');
    expect(p.step(), 'a paste is typing: [d] arms nothing').toBe(PERMISSIONS_STEP.list);
    p.press('', DOWN);
    p.arm();
    expect(p.step(), 'after an arrow key it arms again').toBe(PERMISSIONS_STEP.withdraw);
  });

  it('an arrow key moves nothing on the line (the sheet dropped its question on one; the popup keeps the line, ADR-0148 §3): a patient Enter withdraws the row the line named, an Enter 100 ms after the arrow key (the quiet gap) withdraws nothing', () => {
    const quick = fakePort();
    const hasty = opened(quick.port);
    hasty.arm();
    hasty.clock.advance(900);
    hasty.press('', DOWN);
    hasty.clock.advance(100);
    hasty.press('', ENTER);
    expect(quick.withdraw).not.toHaveBeenCalled();
    expect(hasty.step()).toBe(PERMISSIONS_STEP.list);
    const slow = fakePort();
    const patient = opened(slow.port);
    patient.arm();
    patient.clock.advance(900);
    patient.press('', DOWN);
    patient.clock.advance(400);
    patient.press('', ENTER);
    expect(slow.withdraw).toHaveBeenCalledTimes(1);
    expect(slow.withdraw.mock.calls[0]?.[0]).toMatchObject({
      kind: 'session',
      row: { argv: ['git', 'status'] },
    });
  });

  it('a terminal that shrinks below the floor while the line is up closes the popup: the Enter that follows withdraws nothing', () => {
    const { port, withdraw } = fakePort();
    const p = opened(port);
    p.arm();
    p.clock.advance(900);
    p.host.resized(79, 24);
    expect(p.host.getSnapshot().open).toBe(false);
    expect(p.notice()).toContain('nothing was answered');
    p.press('', ENTER);
    expect(withdraw).not.toHaveBeenCalled();
    expect(p.announced).toEqual([]);
  });

  /** A seeded stream, so a failure names the run that reproduces it. */
  function stream(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state * 1664525 + 1013904223) % 4294967296;
      return state / 4294967296;
    };
  }

  const ALPHABET: readonly (readonly [string, string, import('./popup-reducer.js').PopupKey])[] = [
    ['a', 'a', {}],
    ['x', 'x', {}],
    [' ', ' ', {}],
    ['d', 'd', {}],
    ['d', 'd', {}],
    ['Del', '', { delete: true }],
    ['Backspace', '', { backspace: true }],
    ['down', '', DOWN],
    ['up', '', { upArrow: true }],
    ['pageDown', '', { pageDown: true }],
    ['home', '', { home: true }],
    ['Enter', '', ENTER],
    ['Enter', '', ENTER],
  ];
  const ARMING = new Set(['d', 'Del', 'Backspace']);
  const NAVIGATION = new Set(['down', 'up', 'pageDown', 'home']);

  it('SECURITY: over hundreds of random streams of letters, arrows, [d], Del and Enter at any pace, a withdrawal happens only for the line a [d] armed with nothing typed before it, and only for an Enter pressed alone, 800 ms to ten seconds after it, with nothing but arrow keys between', () => {
    const next = stream(7654321);
    let withdrawals = 0;
    let armedThenRefused = 0;
    for (let run = 0; run < 700; run += 1) {
      const { port, withdraw, load } = fakePort();
      const p = opened(port);
      /** Typing, in the oracle's own words (weaker than the host's: it never counts a refused `[d]`): a letter, a space or an Enter that answered nothing. */
      let typed = false;
      /** The line, while it is up by the oracle's count: when it was armed, what it names, whether anything was typed before it, and the keys since. */
      let line:
        | {
            at: number;
            entry: PermissionEntry | undefined;
            typedBefore: boolean;
            since: { name: string; at: number }[];
          }
        | undefined;
      const pace = [5, 40, 110, 250, 700, 900, 2_000][Math.floor(next() * 7)] ?? 110;
      const length = 2 + Math.floor(next() * 12);
      for (let index = 0; index < length; index += 1) {
        const [name, input, key] = ALPHABET[Math.floor(next() * ALPHABET.length)] ??
          ALPHABET[0] ?? ['a', 'a', {}];
        p.clock.advance(Math.floor(pace * (0.5 + next())));
        const before = withdraw.mock.calls.length;
        const stepBefore = p.step();
        const highlighted = p.highlighted();
        const entries = permissionEntries(load());
        const at = p.clock.now();
        p.press(input, key);
        p.host.shown(p.host.getSnapshot());
        const label = `run ${String(run)} key ${String(index)} ${name}`;
        const withdrew = withdraw.mock.calls.length > before;
        if (withdrew) {
          withdrawals += 1;
          expect(line, `${label}: a line was armed`).toBeDefined();
          if (line === undefined) return;
          expect(key, `${label}: an Enter pressed alone`).toEqual(ENTER);
          expect(line.typedBefore, `${label}: nothing was typed before that [d]`).toBe(false);
          expect(at - line.at, `${label}: not before the dwell`).toBeGreaterThanOrEqual(800);
          expect(at - line.at, `${label}: not after the window`).toBeLessThanOrEqual(10_000);
          for (const seen of line.since)
            expect(
              NAVIGATION.has(seen.name),
              `${label}: ${seen.name} was typed over the line`,
            ).toBe(true);
          const last = line.since.at(-1);
          if (last !== undefined)
            expect(
              at - last.at,
              `${label}: the quiet gap after an arrow key`,
            ).toBeGreaterThanOrEqual(300);
          expect(
            withdraw.mock.calls.at(-1)?.[0],
            `${label}: exactly the row the line named`,
          ).toEqual(line.entry);
        }
        if (withdrew) line = undefined;
        else if (
          ARMING.has(name) &&
          stepBefore === PERMISSIONS_STEP.list &&
          p.step() === PERMISSIONS_STEP.withdraw
        )
          line = {
            at,
            entry: entries[Number(/^entry:(\d+)$/u.exec(highlighted ?? '')?.[1])],
            typedBefore: typed,
            since: [],
          };
        else {
          if (ARMING.has(name) && stepBefore === PERMISSIONS_STEP.list) armedThenRefused += 1;
          if (line !== undefined && p.step() === PERMISSIONS_STEP.withdraw)
            line.since.push({ name, at });
          else line = undefined;
        }
        if (NAVIGATION.has(name)) typed = false;
        else if (!ARMING.has(name) && !withdrew) typed = true;
      }
    }
    // The streams really reached both outcomes: the host answered some, and refused many `[d]` that the oracle would not have.
    expect(withdrawals).toBeGreaterThan(10);
    expect(armedThenRefused).toBeGreaterThan(100);
  });
});

describe('after a withdrawal the highlight stays where the row was (review round 2, M2-12: the sheet this popup replaced kept the cursor near)', () => {
  /** The popup with the three rows of `FULL`, the row `down` rows below the first highlighted and its withdrawal answered. */
  function afterWithdrawing(down: number) {
    const { port, withdraw } = fakePort();
    const p = opened(port);
    for (let step = 0; step < down; step += 1) p.press('', DOWN);
    const before = p.highlighted();
    p.arm();
    p.clock.advance(900);
    p.press('', ENTER);
    expect(withdraw).toHaveBeenCalledTimes(1);
    return { before, after: p.highlighted(), p };
  }

  it('the LAST row withdrawn: the highlight goes to the new last row, not to the top', () => {
    const { before, after } = afterWithdrawing(2);
    expect(before).toBe('entry:2');
    expect(after).toBe('entry:1');
  });

  it('a row in the middle withdrawn: the highlight stays on that place, which is the next row now', () => {
    const { before, after, p } = afterWithdrawing(1);
    expect(before).toBe('entry:1');
    expect(after).toBe('entry:1');
    // The row that was below is the one under the highlight now.
    expect(JSON.stringify(p.content())).toContain('npm run build');
    expect(JSON.stringify(p.content())).not.toContain('pnpm test');
  });

  it('the FIRST row withdrawn: the highlight stays on the first, which is the next row now', () => {
    const { before, after } = afterWithdrawing(0);
    expect(before).toBe('entry:0');
    expect(after).toBe('entry:0');
  });
});

describe('what a withdrawal says', () => {
  const answerOf = (answer: WithdrawAnswer) => fakePort(FULL, () => answer);
  const withdrawFirst = (port: PermissionsPort) => {
    const p = opened(port);
    p.arm();
    p.clock.advance(900);
    p.press('', ENTER);
    return p;
  };

  it('a note (the row was already gone) is above the lists, and announced as withdrawn with a note', () => {
    const p = withdrawFirst(
      answerOf({ tone: 'note', text: 'That row was already withdrawn.' }).port,
    );
    expect(JSON.stringify(p.content())).toContain('Note: That row was already withdrawn.');
    expect(p.announced).toEqual(['Withdrawn, with a note: git status']);
  });

  it('a withdrawal that failed: the lists say why (a fixed sentence, no path), the host says it was not withdrawn', () => {
    const p = withdrawFirst(
      answerOf({ tone: 'failed', text: 'Could not write the withdrawal; nothing changed.' }).port,
    );
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    expect(JSON.stringify(p.content())).toContain(
      'Not withdrawn: Could not write the withdrawal; nothing changed.',
    );
    expect(p.announced).toEqual(['Not withdrawn: git status']);
  });

  it('a port that throws says its CODE only on the host’s channel (never its message, which can carry a path)', () => {
    for (const [cause, code] of [
      [new Error('EACCES: /home/someone/.relavium/history.db'), 'unexpected error'],
      [
        new CliError('storage_unavailable', 'the store at /home/someone is gone'),
        'storage_unavailable',
      ],
    ] as const) {
      const { port } = fakePort();
      const p = withdrawFirst({
        ...port,
        withdraw: () => {
          throw cause;
        },
      });
      expect(p.announced).toEqual([`Not withdrawn: ${code}`]);
      expect(JSON.stringify(p.content())).toContain(
        'Could not withdraw that row; nothing changed.',
      );
      expect(JSON.stringify(p.content())).not.toContain('/home/someone');
      expect(p.host.getSnapshot().open).toBe(true);
    }
  });

  it('lists that cannot be read again after a withdrawal are never shown stale: the step says so and offers nothing to arm', () => {
    const { port, withdraw } = fakePort();
    let reads = 0;
    const p = withdrawFirst({
      ...port,
      load: () => {
        reads += 1;
        if (reads > 1) throw new Error('gone');
        return FULL;
      },
    });
    expect(withdraw).toHaveBeenCalledTimes(1);
    expect(p.content()).toMatchObject({
      kind: 'error',
      what: 'Could not read the permissions again.',
    });
    p.press('d');
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    expect(p.announced).toEqual(['Withdrawn: git status']);
  });

  it('the last withdrawal leaves the status report with the current mode', () => {
    let mode: 'ask' | 'auto' = 'ask';
    const { port } = fakePort({ session: [{ argv: ['npm', 'test'], text: 'npm test' }] });
    const p = opened(port, () => mode);
    expect(JSON.stringify(p.content())).toContain('ask mode · ');
    mode = 'auto';
    p.arm();
    p.clock.advance(900);
    p.press('', ENTER);
    const content = p.content();
    expect(content?.kind).toBe('report');
    const lines = content?.kind === 'report' ? content.lines : [];
    expect(lines).toContain('Reviewer: off');
    expect(lines).toContain('Nothing is listed in auto: a hard stop allows once only.');
  });
});
