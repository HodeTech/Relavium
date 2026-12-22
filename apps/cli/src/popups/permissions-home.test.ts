/**
 * The bare Home's `/permissions` popup ([MVP-11 unit 8](../../../../docs/roadmap/phases/mvp-11/unit-8-plan.md) §4, OD-24 D1; [ADR-0137](../../../../docs/decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md)
 * §3 as a popup; Remember retired, ADR-0174): the chat popup's Home variant over the PROJECT's port. Nothing is remembered and nothing is approved
 * outside a chat, so it is a read-only report: one note that commands are approved in a chat, and the repository's allowlist. It has no row, no
 * `[d]` and no withdrawal, however its port answers.
 */
import { describe, expect, it, vi } from 'vitest';

import type {
  PermissionEntry,
  PermissionsPort,
  PermissionsSnapshot,
  WithdrawAnswer,
} from '../permissions/chat-permissions.js';
import type { RepoAllowlist } from '../permissions/chat-permissions.js';
import { displayWidth } from '../render/tui/viewport.js';
import { popupBoxOf } from '../render/tui/surface-matrix/popup-fixture.js';
import type { PopupContent } from './frame-model.js';
import { legend } from '../render/tui/legend.js';
import { PERMISSIONS_STEP, homePermissionsContent } from './permissions-popup.js';
import { currentStep, popupLegend } from './popup-reducer.js';
import { openSettingsPopup } from './settings-session.js';
import { DOWN, ENTER, ESC, fakeModeMember, settingsRig } from './settings.test-support.js';

const NOTE = 'Nothing is approved here. Commands are approved in a chat.';

const ROWS: PermissionsSnapshot = {
  session: undefined,
  allowlist: { ok: true, commands: ['git status', 'pnpm test'], globs: ['pnpm run *'], omitted: 0 },
};

/** A project port over `initial`, every withdrawal recorded (the Home has nothing to withdraw: none must ever be asked for). */
function fakeProjectPort(initial: PermissionsSnapshot = ROWS) {
  const withdraw = vi.fn<(entry: PermissionEntry) => WithdrawAnswer>(() => ({
    tone: 'done',
    text: 'Withdrawn.',
  }));
  const load = vi.fn(() => initial);
  const port: PermissionsPort = { surface: 'project', load, withdraw };
  return { port, withdraw, load };
}

/** The Home's popup opened and settled over `port`; `closed` is what a bare `relavium permissions` hangs its exit on. */
function opened(port: PermissionsPort, closed?: () => void) {
  const r = settingsRig();
  const announced: string[] = [];
  const result = openSettingsPopup({
    host: r.host,
    port: {
      surface: 'home',
      announce: (text) => {
        announced.push(text);
        r.notifications.notify(text);
      },
      permissions: { port },
    },
    command: 'permissions',
    origin: 'home',
    ...(closed === undefined ? {} : { closed }),
  });
  expect(result.opened).toBe(true);
  r.settle();
  const step = (): number | undefined => r.host.getSnapshot().frame?.stepIndex;
  const content = () => {
    const frame = r.host.getSnapshot().frame;
    return frame === undefined ? undefined : currentStep(frame).state.content;
  };
  const words = (): string => JSON.stringify(content());
  const controls = () => {
    const frame = r.host.getSnapshot().frame;
    if (frame === undefined) throw new Error('open');
    return currentStep(frame).spec.controls;
  };
  const legendNow = (): string => {
    const frame = r.host.getSnapshot().frame;
    if (frame === undefined) throw new Error('open');
    const { items, exit } = popupLegend(frame, 17, 66);
    return legend(items, exit);
  };
  return { ...r, announced, step, content, words, controls, legendNow };
}

describe('what the Home’s popup lists', () => {
  it.each(['permissions', 'mode'] as const)(
    'rechecks the next chat’s confinement preference before showing /%s status',
    async (command) => {
      const { port } = fakeProjectPort();
      const r = settingsRig();
      const mode = fakeModeMember({ scope: 'home', startup: 'ask' });
      const active = {
        kind: 'active',
        currentProject: true,
        mechanism: 'seatbelt',
        version: 'fixture',
      } as const;
      const off = { kind: 'off' } as const;
      let state: typeof active | typeof off = active;
      const detect = vi.fn(async () => {
        await Promise.resolve();
        state = off;
        return state;
      });
      const result = r.open(
        {
          mode: mode.member,
          permissions: { port, confinement: { peek: () => state, detect } },
        },
        command,
        'home',
      );
      expect(result.opened).toBe(true);
      const content = () => JSON.stringify(r.host.getSnapshot().frame?.steps[0]?.content);
      expect(content()).not.toContain('ready');
      await vi.waitFor(() =>
        expect(content()).toContain(
          command === 'permissions' ? 'Confinement · off' : 'Confinement is off',
        ),
      );
      expect(detect).toHaveBeenCalledOnce();
      expect(mode.saved).toEqual([]);
    },
  );

  it('the note that commands are approved in a chat, then the repository’s allowlist, read-only: no session section, no mode, nothing remembered', () => {
    const { port } = fakeProjectPort();
    const p = opened(port);
    const words = p.words();
    expect(p.content()?.kind, 'a report: there is no row to select').toBe('report');
    expect(words).toContain(NOTE);
    expect(words).toContain('This repository · allowlist, read-only (2 commands, 1 pattern)');
    expect(words).toContain('git status');
    expect(words).toContain('pnpm run *');
    expect(words).not.toContain('This session');
    expect(words).not.toMatch(/This project|remember/iu);
  });

  it('is said to be from the Home, and its way back says where it goes', () => {
    const { port } = fakeProjectPort();
    const p = opened(port);
    const frame = p.host.getSnapshot().frame;
    if (frame === undefined) throw new Error('open');
    expect(frame.spec.origin).toBe('home');
    expect(popupLegend(frame).exit).toMatchObject({ verb: 'back to Home' });
  });

  it('a repository whose allowlist cannot be read says so in a fixed sentence, under the same note', () => {
    const { port } = fakeProjectPort({
      session: undefined,
      allowlist: { ok: false, text: 'The repository’s allowlist could not be read.' },
    });
    const p = opened(port);
    expect(p.words()).toContain('The repository’s allowlist could not be read.');
    expect(p.words()).toContain(NOTE);
  });

  it('a Home that lists no allowlist at all is the note alone: a plain empty state that says the truth', () => {
    const { port } = fakeProjectPort({ session: undefined });
    const p = opened(port);
    expect(p.content()).toEqual({ kind: 'report', lines: [NOTE] });
  });

  it('an allowlist with nothing in it says nothing is listed, under the note', () => {
    const { port } = fakeProjectPort({
      session: undefined,
      allowlist: { ok: true, commands: [], globs: [], omitted: 0 },
    });
    const p = opened(port);
    expect(p.words()).toContain(NOTE);
    expect(p.words()).toContain('Nothing is listed in the repository’s [chat] config.');
  });

  it('offers no `[d]` and no withdrawal: nothing to arm, `Esc` is the only key, and a `d` or an Enter withdraws nothing', () => {
    const { port, withdraw } = fakeProjectPort();
    const p = opened(port);
    expect(p.controls()).toEqual([]);
    expect(p.legendNow()).toBe('Esc back to Home');
    p.press('d');
    p.clock.advance(900);
    p.press('', ENTER);
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    expect(withdraw).not.toHaveBeenCalled();
    expect(p.announced).toEqual([]);
  });

  it('a project port that lists approvals anyway still offers no key and draws none of them: the Home’s popup is read-only by construction', () => {
    const { port, withdraw } = fakeProjectPort({
      session: [{ argv: ['git', 'push'], text: 'git push' }],
      kindGrant: { kind: 'verify', state: 'live', pausedAt: undefined, text: 'verify' },
      toolGrants: [{ toolId: 'edit_file', text: 'edit_file' }],
    });
    const p = opened(port);
    expect(p.controls()).toEqual([]);
    expect(p.words()).not.toContain('git push');
    p.press('d');
    expect(p.step()).toBe(PERMISSIONS_STEP.list);
    expect(withdraw).not.toHaveBeenCalled();
  });
});

describe('what is stored cannot forge the page', () => {
  const ESCAPE = String.fromCharCode(27);
  const BIDI = String.fromCharCode(0x202e);

  it('a repository allowlist entry carrying an escape, a bidi override, a fake marker or a fake key is drawn as text', () => {
    const hostile: PermissionsSnapshot = {
      session: undefined,
      allowlist: {
        ok: true,
        commands: [`${ESCAPE}[31mgit ${BIDI}status ▼ 9 more [Enter]`],
        globs: [`a${BIDI}b${ESCAPE}]0;title`],
        omitted: 0,
      },
    };
    const p = opened(fakeProjectPort(hostile).port);
    const text = rawText(p.content());
    expect(text).toContain('This repository · allowlist, read-only');
    expect(text.includes(ESCAPE), 'no escape character reaches the terminal').toBe(false);
    expect(text.includes(BIDI), 'no bidi override').toBe(false);
  });
});

describe('the repository’s allowlist is bounded', () => {
  it('draws at most four entry rows, the last of them the count of the rest, and counts what the snapshot left out too', () => {
    const many: PermissionsSnapshot = {
      ...ROWS,
      allowlist: {
        ok: true,
        commands: ['c1', 'c2', 'c3', 'c4', 'c5'],
        globs: ['g1', 'g2'],
        omitted: 3,
      },
    };
    const p = opened(fakeProjectPort(many).port);
    const lines = rawText(p.content()).split('\n');
    expect(lines.filter((line) => /^(command|pattern) /u.test(line))).toHaveLength(3);
    expect(lines).toContain('… 7 more in the config');
  });
});

describe('closing', () => {
  it('tells the Home however the popup closed (a bare `relavium permissions` ends with it), once', () => {
    const { port } = fakeProjectPort();
    const closed = vi.fn();
    const p = opened(port, closed);
    p.press('', DOWN);
    expect(closed).not.toHaveBeenCalled();
    p.press('', ESC);
    expect(p.host.getSnapshot().open).toBe(false);
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

/** Every string a step draws, raw: `JSON.stringify` would show an escape character as the text `\u001b`, which no assertion on the character could see. */
const rawText = (content: PopupContent | undefined): string => {
  if (content === undefined) return '';
  if (content.kind === 'list')
    return content.rows
      .map((row) => `${row.label}\n${row.detail ?? ''}\n${row.effect ?? ''}`)
      .join('\n');
  return content.kind === 'report' ? content.lines.join('\n') : '';
};

describe('what is stored is drawn as the Home draws every stored word (review round 1, P-5/X-3/M-4)', () => {
  it('an allowlist entry that forges a marker or a key hint is plain text', () => {
    const snapshot: PermissionsSnapshot = {
      ...ROWS,
      allowlist: {
        ok: true,
        commands: ['▼ 9 more', '[Enter] details'],
        globs: ['▲ 3 more *'],
        omitted: 0,
      },
    };
    const text = rawText(opened(fakeProjectPort(snapshot).port).content());
    const entries = text.split('\n').filter((line) => /^(command|pattern) /u.test(line));
    expect(entries).toHaveLength(3);
    for (const entry of entries) {
      expect(entry).not.toMatch(/[▲▼]/u);
      expect(entry).not.toContain('[Enter]');
    }
  });
});

describe('the repository’s allowlist, read-only under the note (the tab’s tests, ported)', () => {
  /** The allowlist section as drawn lines: the Home's content of a snapshot with `allowlist`. */
  const sectionOf = (allowlist: RepoAllowlist | undefined): string[] => {
    const snapshot: PermissionsSnapshot = {
      session: undefined,
      ...(allowlist === undefined ? {} : { allowlist }),
    };
    return rawText(homePermissionsContent(snapshot)).split('\n');
  };

  it('is absent where the surface lists none (a snapshot without it draws nothing of it)', () => {
    expect(sectionOf(undefined).join('\n')).not.toContain('allowlist');
  });

  it('lists the entries and the patterns, each under its own word, with the counts, and says what the list is worth', () => {
    const lines = sectionOf({
      ok: true,
      commands: ['git status', 'npm test'],
      globs: ['git *'],
      omitted: 0,
    });
    expect(lines).toContain('This repository · allowlist, read-only (2 commands, 1 pattern)');
    expect(lines).toContain('Outside auto, a listed command asks in a chat; its card says so.');
    expect(lines).toContain('command git status');
    expect(lines).toContain('command npm test');
    expect(lines).toContain('pattern git *');
    expect(lines.some((line) => line.includes('more in the config'))).toBe(false);
  });

  it('masks an entry that is shaped like a key, command and pattern alike: the repository’s file can hold a pasted token', () => {
    const secret = `sk-ant-api03-${'K'.repeat(40)}`;
    const text = sectionOf({
      ok: true,
      commands: [`deploy --token ${secret}`],
      globs: [`curl -H "x-api-key: ${secret}" *`],
      omitted: 0,
    }).join('\n');
    expect(text).not.toContain('sk-ant-api03');
    expect(text).not.toContain('KKKKKKKK');
    expect(text).toContain('command deploy --token ');
    // The Home's row scrub folds a bracketed word to parentheses (a `[Enter]` is no key hint here), and the mask is bracketed too.
    expect(text).toContain('(REDACTED)');
  });

  it('says nothing is listed for an empty allowlist, and says so for one that could not be read', () => {
    const empty = sectionOf({ ok: true, commands: [], globs: [], omitted: 0 });
    expect(empty).toContain('This repository · allowlist, read-only (0 commands, 0 patterns)');
    expect(empty).toContain('Nothing is listed in the repository’s [chat] config.');
    const unreadable = sectionOf({
      ok: false,
      text: 'The repository’s [chat] allowlist could not be read.',
    });
    expect(unreadable).toContain('This repository · allowlist, read-only');
    expect(unreadable).toContain('The repository’s [chat] allowlist could not be read.');
  });

  it('draws at most four entry rows, the last of them the count of the rest, and counts what the snapshot left out too', () => {
    const lines = sectionOf({
      ok: true,
      commands: ['a', 'b', 'c', 'd', 'e'],
      globs: ['g1'],
      omitted: 7,
    });
    expect(lines.filter((line) => /^(command|pattern) /u.test(line))).toEqual([
      'command a',
      'command b',
      'command c',
    ]);
    expect(lines).toContain('… 10 more in the config');
  });

  it('shows a control or an override character as a visible token, never as the character: the entries are the repository’s words', () => {
    const joined = sectionOf({
      ok: true,
      commands: [`git${String.fromCharCode(0x202e)}push`, `rm${String.fromCharCode(9)}x`],
      globs: [],
      omitted: 0,
    }).join('\n');
    expect(joined).not.toContain(String.fromCharCode(0x202e));
    expect(joined).not.toContain(String.fromCharCode(9));
    expect(joined).toContain('<U+202E>');
    expect(joined).toContain('<TAB>');
  });

  it('clips a long entry to the popup’s width instead of wrapping it', () => {
    const snapshot: PermissionsSnapshot = {
      ...ROWS,
      allowlist: { ok: true, commands: ['x'.repeat(500)], globs: [], omitted: 0 },
    };
    const frame = onTheHome(snapshot);
    const drawn = popupBoxOf(frame, {
      renderer: 'alt',
      color: false,
      size: { cols: 80, rows: 24 },
    });
    const entry = drawn.rows.find((row) => row.trim().startsWith('command x'));
    expect(entry).toBeDefined();
    expect(entry?.trim().endsWith('…') || entry?.trim().endsWith('...')).toBe(true);
    for (const row of drawn.rows) expect(displayWidth(row)).toBeLessThanOrEqual(drawn.width);
  });
});

/** The popup frame the Home opens over `snapshot` (its first step landed), for what is drawn rather than what is modelled. */
function onTheHome(snapshot: PermissionsSnapshot) {
  const p = opened(fakeProjectPort(snapshot).port);
  const frame = p.host.getSnapshot().frame;
  if (frame === undefined) throw new Error('the popup is open');
  return frame;
}
