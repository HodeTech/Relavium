/**
 * The `/permissions` popup's words and shapes ([ADR-0137](../../../../docs/decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md)
 * §2 as a popup, ADR-0148 §3, §10; MVP-11 step 5c; Remember retired, ADR-0174): the lists the sheet showed (the note on what an approval is worth
 * in the mode, this session's approvals, the verify kind and the tools, each row's effect), the empty state, the withdrawal's line (what is
 * withdrawn, what that changes, that it only narrows: always whole on a ten-row page), the legend of each step, and every sentence the popup says
 * in at most 54 columns. Every command string a model wrote goes through the escape and the popups' one scrub, in each sink: a hostile corpus
 * does not reach the frame. Nothing here names a remembered command: there is none.
 */
import { describe, expect, it } from 'vitest';

import type {
  PermissionEntry,
  PermissionsSnapshot,
  WithdrawAnswer,
} from '../permissions/chat-permissions.js';
import type { ConfinementState } from '../engine/tool-host/confinement/state.js';
import { legend } from '../render/tui/legend.js';
import { displayWidth } from '../render/tui/viewport.js';
import { popupFrameLines, popupBody, popupText } from './frame-model.js';
import { POPUP_NOTICE_MAX_COLUMNS, popupGeometry } from './geometry.js';
import type { ChordRefusal } from './popup-host.js';
import {
  EMPTY_SESSION_TEXT,
  emptyNextText,
  entryOfRow,
  escaped,
  grantNote,
  permissionEntries,
  permissionsContent,
  permissionsControls,
  permissionsSpec,
  permissionText,
  PERMISSIONS_STEP,
  WITHDRAW_CONTROL,
  WITHDRAW_NARROWS,
  withdrawHint,
  withdrawLineContent,
  withdrawnAnnouncement,
  withdrawRefusedText,
} from './permissions-popup.js';
import {
  lineFitsPage,
  openFrame,
  popupLegend,
  withContent,
  type PopupFrame,
} from './popup-reducer.js';

const FULL: PermissionsSnapshot = {
  session: [
    {
      argv: ['pnpm', 'test', '--filter', '@acme/billing'],
      text: 'pnpm test --filter @acme/billing',
    },
    { argv: ['git', 'status'], text: 'git status' },
  ],
};

/** A session approval, the verify kind (paused) and a tool: every kind of row the popup selects. */
const WITH_GRANTS: PermissionsSnapshot = {
  session: [{ argv: ['git', 'status'], text: 'git status' }],
  kindGrant: {
    kind: 'verify',
    state: 'paused',
    pausedAt: Date.UTC(2026, 11, 3, 9, 30),
    text: 'verify · tests, lint, type checks, builds',
  },
  toolGrants: [{ toolId: 'edit_file', text: 'edit_file · file edits' }],
};

const EMPTY: PermissionsSnapshot = { session: [] };

// Built at runtime (no contiguous secret literal: leakwatch).
const SECRET = ['sk', 'ant', 'api03', 'ABCDEFGHIJKLMNOPQRSTUVWX0123456789'].join('-');

/** What a model or a project could put in a command string: a bidi override, an escape sequence, a forged key token and a chord, a legend separator, a host glyph, a line break, a secret. */
const HOSTILE = `curl \u202Eevil\u202C \u001b[31mred\u001b[0m [Ctrl+Y] allow · Ctrl+Y ✓ ok\nnext ${SECRET}`;

/** Every rule a scrubbed and escaped command keeps, as drawn. */
function expectInert(text: string): void {
  expect(text).not.toContain('\u202E');
  expect(text).not.toContain('\u001b');
  expect(text).not.toContain('\n');
  expect(text).not.toContain('[Ctrl+Y]');
  expect(text).not.toMatch(/Ctrl\+Y/u);
  expect(text).not.toContain(' · ');
  expect(text).not.toContain('✓');
  expect(text).not.toContain(SECRET);
}

const rowsOf = (content: ReturnType<typeof permissionsContent>) => {
  if (content.kind !== 'list') throw new Error(`a list, not ${content.kind}`);
  return content.rows;
};

describe('the words the lists are made of (the sheet’s tests, kept: review round 1, D-3)', () => {
  const GIT = { argv: ['git', 'status'], text: 'git status' };

  it('the entries are the session rows, then the verify kind, then the tools: the order they are drawn in', () => {
    expect(
      permissionEntries(WITH_GRANTS).map((entry) => [
        entry.kind,
        entry.kind === 'tool' ? entry.row.toolId : entry.row.text,
      ]),
    ).toEqual([
      ['session', 'git status'],
      ['kind-grant', 'verify · tests, lint, type checks, builds'],
      ['tool', 'edit_file'],
    ]);
    expect(permissionEntries(FULL).map((entry) => entry.kind)).toEqual(['session', 'session']);
    expect(permissionEntries({ session: undefined })).toEqual([]);
  });

  it('says what an approval is worth in each mode, never that plan runs anything, and the Home’s note says where a command is approved', () => {
    expect(grantNote('ask')).toBe('Session-approved commands run unasked here.');
    expect(grantNote('accept-edits')).toBe(grantNote('ask'));
    // `auto` consults no approval: its note is the mode's own effect in a few words (the one source), so it never claims an approval matters there
    expect(grantNote('auto')).toBe('Auto acts on its own; asks only at hard stops.');
    expect(grantNote('plan')).toBe('Plan mode refuses every command; nothing here runs.');
    expect(grantNote(undefined)).toBe('Nothing is approved here. Commands are approved in a chat.');
    for (const mode of ['ask', 'accept-edits', 'auto', 'plan', undefined] as const) {
      expect(displayWidth(grantNote(mode)), String(mode)).toBeLessThanOrEqual(78);
      // Remember is retired: no note promises a command that is remembered, or the key that made one.
      expect(grantNote(mode), String(mode)).not.toMatch(/remember|Ctrl\+O/iu);
    }
  });

  it('says what to do when nothing is approved, by the mode, and promises no key and no remembered command', () => {
    expect(EMPTY_SESSION_TEXT).toBe('Nothing is approved for this session.');
    expect(emptyNextText('ask')).toBe('Approve a command from its card to list it here.');
    expect(emptyNextText('auto')).toBe('Nothing is listed in auto: a hard stop allows once only.');
    // The empty report path cuts a line at 66 columns: the sentence must fit it whole.
    for (const mode of ['ask', 'auto', 'accept-edits', 'plan'] as const)
      expect(emptyNextText(mode).length, mode).toBeLessThanOrEqual(64);
    expect(emptyNextText('accept-edits')).toBe(emptyNextText('ask'));
    // `plan` has no cards, so it has nothing to point at.
    expect(emptyNextText('plan')).toBe('Plan mode has no command cards, so none can be approved.');
    for (const mode of ['ask', 'auto', 'accept-edits', 'plan'] as const)
      expect(emptyNextText(mode), mode).not.toMatch(/remember|Ctrl\+O|\[/iu);
  });

  it('says what withdrawing a row does before it is done, for each kind of row, with the key named', () => {
    expect(withdrawHint({ kind: 'session', row: GIT })).toBe(
      'Press [d] to withdraw this session approval.',
    );
    expect(withdrawHint({ kind: 'kind-grant', row: WITH_GRANTS.kindGrant! })).toBe(
      'Press [d] to withdraw the verify grant. Future calls use any exact approval.',
    );
    expect(withdrawHint({ kind: 'tool', row: WITH_GRANTS.toolGrants![0]! })).toBe(
      'Press [d] to withdraw this tool approval.',
    );
  });

  it('shows a command as the approval card does: a `<`, a bidi override and a tab are visible tokens, never their effect', () => {
    const override = String.fromCharCode(0x202e);
    const shown = escaped(`echo a<b${override}c\td`);
    expect(shown).toContain('<U+003C>');
    expect(shown).toContain('<U+202E>');
    expect(shown).toContain('<TAB>');
    expect(shown).not.toContain(override);
    expect(escaped('npm test')).toBe('npm test');
  });
});

describe('the lists (the sheet’s content, in a popup)', () => {
  it('distinguishes unreadable history from an empty session even alongside live approvals', () => {
    for (const base of [EMPTY, FULL]) {
      const content = permissionsContent(
        {
          ...base,
          decisions: { rows: [], total: 0, dropped: 0, unavailable: true },
        },
        'ask',
      );
      const lines =
        content.kind === 'report'
          ? content.lines
          : content.kind === 'list'
            ? content.rows.map((row) => row.label)
            : [];
      expect(lines).toContain('Approval history could not be read.');
      expect(lines).not.toContain(EMPTY_SESSION_TEXT);
    }
  });
  it('the note on what an approval is worth in the mode, then the session’s rows, as the frame draws them: nothing of a project, nothing remembered', () => {
    const rows = rowsOf(permissionsContent(FULL, 'ask'));
    const note = grantNote('ask');
    expect(
      rows
        .filter((row) => row.id.startsWith('note:'))
        .map((row) => row.label)
        .join(' '),
    ).toBe(`ask mode · ${note}`);
    const drawn = rows.map(
      (row) => `${row.label}${row.detail === undefined ? '' : `  ${row.detail}`}`,
    );
    expect(drawn).toContain('This session · approved (2)');
    expect(drawn).toContain('pnpm test --filter @acme/billing');
    expect(drawn).toContain('git status');
    expect(drawn.join('\n')).not.toMatch(/This project|remembered/iu);
    // Headings, the note, the blanks and the sentences are never selected; the two entries are.
    expect(rows.filter((row) => row.section !== true).map((row) => row.id)).toEqual([
      'entry:0',
      'entry:1',
    ]);
    for (const row of rows.filter((entry) => entry.section === true))
      expect(row.enabled, row.id).toBe(false);
  });

  it('a list that holds only the verify kind or a tool never says "Nothing is approved": the session has no exact command, and it says that', () => {
    const { kindGrant, toolGrants } = WITH_GRANTS;
    if (kindGrant === undefined || toolGrants === undefined)
      throw new Error('the fixture holds both');
    const onlyKind: PermissionsSnapshot = { session: [], kindGrant };
    const onlyTool: PermissionsSnapshot = { session: [], toolGrants };
    for (const snapshot of [onlyKind, onlyTool]) {
      const labels = rowsOf(permissionsContent(snapshot, 'ask')).map((row) => row.label);
      expect(labels).toContain('No exact command is approved for this session.');
      expect(labels).not.toContain(EMPTY_SESSION_TEXT);
    }
  });

  it('the verify kind and a tool approval are rows after the session’s, each under its own heading, with the kind’s pause said', () => {
    const rows = rowsOf(permissionsContent(WITH_GRANTS, 'ask'));
    expect(rows.map((row) => row.id)).toEqual(
      expect.arrayContaining(['kind-grants', 'entry:1', 'tool-grants', 'entry:2']),
    );
    const kind = rows.find((row) => row.id === 'entry:1');
    expect(kind).toMatchObject({
      label: 'verify - tests, lint, type checks, builds',
      detail: 'paused by an edit 09:30 UTC',
    });
    expect(rows.find((row) => row.id === 'entry:2')?.label).toBe('edit_file - file edits');
  });

  it('each entry states what withdrawing it does (the sheet’s sentence), and a row stands for its entry by its id', () => {
    const rows = rowsOf(permissionsContent(WITH_GRANTS, 'ask'));
    for (const row of rows.filter((entry) => entry.section !== true)) {
      const entry = entryOfRow(WITH_GRANTS, row);
      expect(entry, row.id).toBeDefined();
      if (entry !== undefined) expect(row.effect).toBe(withdrawHint(entry));
    }
    expect(entryOfRow(WITH_GRANTS, rows[0])).toBeUndefined();
    expect(entryOfRow(WITH_GRANTS, undefined)).toBeUndefined();
    expect(entryOfRow(WITH_GRANTS, { id: 'entry:9', label: 'x' })).toBeUndefined();
    expect(entryOfRow(WITH_GRANTS, { id: 'entry:0', label: 'x' })?.kind).toBe('session');
    expect(entryOfRow(WITH_GRANTS, { id: 'entry:1', label: 'x' })?.kind).toBe('kind-grant');
    expect(entryOfRow(WITH_GRANTS, { id: 'entry:2', label: 'x' })?.kind).toBe('tool');
  });

  it('the note follows the mode: plan refuses every command, auto says what it runs', () => {
    for (const mode of ['plan', 'auto', 'accept-edits'] as const) {
      const rows = rowsOf(permissionsContent(FULL, mode));
      expect(rows[0]?.label.startsWith(`${mode} mode · `), mode).toBe(true);
    }
  });

  it('with nothing to withdraw it is the empty state, and `[d]` is offered only while there is a row', () => {
    expect(permissionsContent(EMPTY, 'ask')).toEqual({
      kind: 'report',
      lines: [
        'Reviewer: off',
        '',
        'Nothing is approved for this session.',
        'Approve a command from its card to list it here.',
      ],
    });
    expect(permissionsContent(EMPTY, 'plan')).toMatchObject({
      kind: 'report',
      lines: [
        'Reviewer: off',
        '',
        'Nothing is approved for this session.',
        'Plan mode has no command cards, so none can be approved.',
      ],
    });
    expect(permissionsControls(EMPTY)).toEqual([]);
    expect(permissionsControls(FULL)).toEqual([WITHDRAW_CONTROL]);
  });

  // Read across line wraps at the popup's width.
  function wordsOf(state: ConfinementState): string {
    const content = permissionsContent(EMPTY, 'auto', undefined, state);
    if (content.kind !== 'report') throw new Error('Expected the permissions report.');
    return content.lines.join(' ');
  }

  it('keeps an unselected Node profile optional in Standard and reports required or failed protection (ADR-0266)', () => {
    const missing = {
      kind: 'unavailable',
      reason: 'bubblewrap-missing',
      commandIsolation: 'standard',
    } as const;
    const optional = wordsOf(missing);
    expect(optional).toContain('Command isolation Standard · Optional Node tests off.');
    expect(optional).not.toContain('Confinement · unavailable');
    expect(optional).not.toContain('/doctor');

    const required = wordsOf({ ...missing, currentProjectRequired: true });
    expect(required).toContain('Eligible Auto commands stop.');
    for (const warning of [
      required,
      wordsOf({ ...missing, nodeRequested: true }),
      wordsOf({ ...missing, reason: 'workspace-protection' }),
    ]) {
      expect(warning).toContain('Standard · Direct Node tests not ready.');
      expect(warning).toContain('Confinement · unavailable');
      expect(warning).toContain('/doctor has the details.');
    }
  });

  it('says what is true of confinement in each state, and never that auto asks about commands: only verify commands are confined, and nothing is asked about it', () => {
    const active = wordsOf({ kind: 'active', mechanism: 'seatbelt', version: '24H232' });
    expect(active).toContain('Confinement · on · macOS Seatbelt');
    expect(active).toContain(
      'Verify commands run confined: no network, writes only inside the project',
    );
    const limited = wordsOf({
      kind: 'active',
      mechanism: 'seatbelt',
      version: '24H232',
      nodeTestsOnly: true,
      nodeTestMajor: '22',
      nodeTestExecution: '22',
    });
    expect(limited).toContain(
      'In Auto, node --test --experimental-test-isolation=none can run confined.',
    );
    expect(limited).not.toContain('Verify commands run confined');
    const unavailable = wordsOf({ kind: 'unavailable', reason: 'bubblewrap-missing' });
    expect(unavailable).toContain('Confinement · unavailable');
    expect(unavailable).toContain('/doctor has the details.');
    for (const text of [active, unavailable, wordsOf({ kind: 'off' })]) {
      expect(text).not.toMatch(/Auto asks|asks first, once|never remembered|as you approve/u);
    }
  });

  it('an empty list under a confinement note is a report: the note, a blank, what is empty and what to do', () => {
    const report = permissionsContent(EMPTY, 'ask', undefined, { kind: 'off' });
    expect(report).toEqual({
      kind: 'report',
      lines: [
        'Confinement · off',
        'Turned off in your settings. Commands run unconfined.',
        'Reviewer: off',
        '',
        'Nothing is approved for this session.',
        'Approve a command from its card to list it here.',
      ],
    });
  });

  it('what a withdrawal said that the list does not show is above the lists: a note, a failure; one that was done says nothing there', () => {
    const labels = (result: WithdrawAnswer) =>
      rowsOf(permissionsContent(FULL, 'ask', result))
        .filter((row) => row.id.startsWith('result:'))
        .map((row) => row.label)
        .join(' ');
    expect(labels({ tone: 'done', text: 'Withdrawn.' })).toBe('');
    expect(labels({ tone: 'note', text: 'That row was already withdrawn.' })).toBe(
      'Note: That row was already withdrawn.',
    );
    expect(
      labels({ tone: 'failed', text: 'Could not write the withdrawal; nothing changed.' }),
    ).toBe('Not withdrawn: Could not write the withdrawal; nothing changed.');
  });
});

describe('the withdrawal’s line', () => {
  const session = (text = 'pnpm test --filter @acme/billing'): PermissionEntry => ({
    kind: 'session',
    row: { argv: ['pnpm'], text },
  });

  it('names what is withdrawn and what that changes, and says it only narrows', () => {
    expect(withdrawLineContent(session())).toEqual({
      kind: 'report',
      lines: [
        'Withdraw this session approval?',
        '  pnpm test --filter @acme/billing',
        'Future calls use any other applicable approvals.',
        'Withdrawing only narrows what runs without asking.',
      ],
    });
    expect(WITHDRAW_NARROWS).toBe('Withdrawing only narrows what runs without asking.');
  });

  it('asks the question and says the change of the verify kind and of a tool, each in its own words', () => {
    expect(withdrawLineContent({ kind: 'kind-grant', row: WITH_GRANTS.kindGrant! })).toEqual({
      kind: 'report',
      lines: [
        'Withdraw this kind?',
        '  verify - tests, lint, type checks, builds',
        'Future verify commands use any exact approval first.',
        WITHDRAW_NARROWS,
      ],
    });
    expect(withdrawLineContent({ kind: 'tool', row: WITH_GRANTS.toolGrants![0]! })).toEqual({
      kind: 'report',
      lines: [
        'Withdraw this tool approval?',
        '  edit_file - file edits',
        'This chat’s mode decides the next call.',
        WITHDRAW_NARROWS,
      ],
    });
  });

  it('is whole on a ten-row page at 80 columns however long the command (a long one is cut with … after six rows), so it is always offered', () => {
    for (const text of [
      'x',
      'word '.repeat(30),
      'a'.repeat(400),
      `\u202e${'\u0007'.repeat(300)}`,
      HOSTILE.repeat(8),
    ]) {
      const line = withdrawLineContent(session(text));
      expect(lineFitsPage(line, 10, 66), text.slice(0, 20)).toBe(true);
      if (line.kind !== 'report') throw new Error('a report');
      expect(line.lines.length).toBeLessThanOrEqual(9);
      for (const row of line.lines) expect(displayWidth(popupText(row))).toBeLessThanOrEqual(66);
    }
    const long = withdrawLineContent(session('a'.repeat(400)));
    expect(long.kind === 'report' ? long.lines[6] : '').toMatch(/…$/u);
  });
});

describe('a hostile command string through every sink', () => {
  const hostile: PermissionsSnapshot = {
    session: [{ argv: ['curl'], text: HOSTILE }],
  };

  it('a row’s label is escaped and scrubbed (the bidi override visible as a token, the forged key and chord inert, the secret masked)', () => {
    const entries = rowsOf(permissionsContent(hostile, 'ask')).filter(
      (row) => row.section !== true,
    );
    expect(entries).toHaveLength(1);
    for (const row of entries) {
      expectInert(row.label);
      expectInert(row.detail ?? '');
    }
    expect(entries[0]?.label).toContain('<U+202E>');
    expect(permissionText(HOSTILE)).toContain('[chord');
    expect(permissionText(HOSTILE)).toContain('<U+000A>');
  });

  it('the line that names it, and the announcement, the same way', () => {
    const entry: PermissionEntry = { kind: 'session', row: hostile.session![0]! };
    const line = withdrawLineContent(entry);
    if (line.kind !== 'report') throw new Error('a report');
    for (const row of line.lines.slice(1, -2)) expectInert(row);
    for (const tone of ['done', 'note', 'failed'] as const) {
      const said = withdrawnAnnouncement(entry, { tone, text: 'x' });
      expectInert(said.slice(said.indexOf(':') + 1));
    }
  });

  it('drawn in the frame at 80×24, nothing of it escapes its row', () => {
    const frame = openFrame(
      permissionsSpec('chat', permissionsContent(hostile, 'ask'), permissionsControls(hostile)),
      1,
    );
    const geometry = popupGeometry({
      columns: 80,
      rows: 24,
      kind: 'standard',
      placement: 'overlay',
      rail: false,
    });
    if (!geometry.fits) throw new Error('fits');
    const step = frame.steps[0]!;
    const lines = popupFrameLines(
      {
        title: '/permissions',
        origin: 'chat',
        steps: ['Permissions'],
        stepIndex: 0,
        legend: popupLegend(frame, geometry.bodyRows, geometry.innerWidth),
      },
      popupBody(step.content, { ...step, filter: undefined }, geometry),
      geometry,
    );
    for (const line of lines) {
      expect(line.text).not.toContain('\u202e');
      expect(line.text).not.toContain('\u001b');
      expect(line.text).not.toContain('[Ctrl+Y]');
      expect(line.text).not.toContain(SECRET);
      expect(displayWidth(line.text)).toBeLessThanOrEqual(geometry.width);
    }
  });
});

describe('the spec and its legends', () => {
  const spec = permissionsSpec('chat', permissionsContent(FULL, 'ask'), permissionsControls(FULL));
  const legendOf = (frame: PopupFrame): string => {
    const parts = popupLegend(frame, 17, 66);
    return legend(parts.items, parts.exit);
  };

  it('two steps, the second the line answered by Enter (its Esc keeps the row), drawn with no rail on the lists', () => {
    expect(spec.rail).toBe('path');
    expect(spec.steps[PERMISSIONS_STEP.withdraw]).toMatchObject({
      back: PERMISSIONS_STEP.list,
      holds: 'chord',
      chord: { verb: 'withdraw', key: 'enter' },
      exitVerb: 'keep',
    });
    expect(spec.steps[PERMISSIONS_STEP.list]?.enter).toBeUndefined();
  });

  it('the lists: `↑/↓ select · [d] / Del withdraw (then Enter) · Esc close`; the line: `Enter withdraw · Esc keep`; nothing to withdraw: `Esc close`', () => {
    const frame = openFrame(spec, 1);
    expect(legendOf(frame)).toBe('↑/↓ select · [d] / Del withdraw (then Enter) · Esc close');
    const armed = withContent(
      { ...frame, stepIndex: PERMISSIONS_STEP.withdraw },
      PERMISSIONS_STEP.withdraw,
      withdrawLineContent({ kind: 'session', row: FULL.session![0]! }),
    );
    expect(legendOf(armed)).toBe('Enter withdraw · Esc keep');
    expect(
      legendOf(
        openFrame(
          permissionsSpec('chat', permissionsContent(EMPTY, 'ask'), permissionsControls(EMPTY)),
          1,
        ),
      ),
    ).toBe('Esc close');
  });
});

describe('what the popup says fits beside a popup’s way back (54 columns)', () => {
  const entries: PermissionEntry[] = [
    { kind: 'session', row: { argv: ['git', 'status'], text: 'git status' } },
    { kind: 'session', row: { argv: ['x'], text: 'a'.repeat(400) } },
  ];

  it('each announcement, for each tone and a port that threw, is at most 54 columns and leads with what happened', () => {
    for (const entry of entries)
      for (const answer of [
        { tone: 'done', text: 'x' },
        { tone: 'note', text: 'x' },
        { tone: 'failed', text: 'x' },
      ] as const) {
        const said = withdrawnAnnouncement(entry, answer);
        expect(displayWidth(said), said).toBeLessThanOrEqual(POPUP_NOTICE_MAX_COLUMNS);
      }
    expect(withdrawnAnnouncement(entries[0]!, { tone: 'done', text: 'x' })).toBe(
      'Withdrawn: git status',
    );
    expect(withdrawnAnnouncement(entries[0]!, { tone: 'note', text: 'x' })).toBe(
      'Withdrawn, with a note: git status',
    );
    expect(withdrawnAnnouncement(entries[0]!, { tone: 'failed', text: 'x' })).toBe(
      'Not withdrawn: git status',
    );
    expect(
      withdrawnAnnouncement(entries[0]!, { tone: 'failed', text: 'x' }, 'unexpected error'),
    ).toBe('Not withdrawn: unexpected error');
    expect(withdrawnAnnouncement(entries[1]!, { tone: 'done', text: 'x' })).toMatch(
      /^Withdrawn: a+…$/u,
    );
  });

  it.each(['unseen', 'early', 'expired', 'typed', 'cut'] satisfies ChordRefusal[])(
    'a refusal (%s) says nothing was withdrawn, why and what asks again, in at most 54 columns',
    (reason) => {
      const said = withdrawRefusedText(reason);
      expect(displayWidth(said)).toBeLessThanOrEqual(POPUP_NOTICE_MAX_COLUMNS);
      expect(said.startsWith('Nothing withdrawn: ')).toBe(true);
      expect(said.endsWith(reason === 'typed' ? '↑/↓, then [d].' : '[d] asks again.')).toBe(true);
    },
  );
});
