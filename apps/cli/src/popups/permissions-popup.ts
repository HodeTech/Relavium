import { optionalIsolation, isolationSummary } from '../engine/tool-host/confinement/isolation.js';
import { scrubbedCommandDisplay } from '@relavium/core';
/**
 * The `/permissions` popup in a chat ([ADR-0137](../../../../docs/decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md)
 * §2, [ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §3, §10; MVP-11 step 5c,
 * `popup-permissions-chat-80x24.png`): the commands approved for this session, the verify kind and the tools approved, and taking one back.
 * Nothing is remembered across sessions any more (Remember retired, [ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)).
 * It replaces the chat's docked sheet, with the sheet's content and keys: `↑/↓` select, `[d]` (or `Del`) arms the withdrawal of the highlighted
 * row, and the withdrawal is a line answered by `Enter` through the popup host's guard (`chord.key: 'enter'`: not before 800 ms after its frame
 * was seen, not after 10 s, nothing typed before `[d]` or since), whose `Esc` keeps the row. The bare Home's `/permissions` is this popup's Home variant
 * (`homePermissionsContent`: the repository's allowlist, read-only, nothing to withdraw, no session), over the same pure model.
 *
 * **A `[d]` in the popup's first half second says nothing** (the sheet said "Wait a moment"). The popup host's opening guard drops it, as it
 * drops every answer that comes too soon (`Enter` on a list, a form's `Enter`, `/cost`'s `[r]`, the doctor's `[d]`), and none of those says a
 * word: a sentence for this one key would be a second rule. It would also say the wrong thing: the guard's wait is 500 ms from the frame, but
 * a notification stays for `NOTIFICATION_MS` (3 s) and is drawn in the legend row in place of its keys, so "Wait a moment" would hide
 * `[d] / Del withdraw` and tell the person to wait for 2.5 s after the key already works again. The next `[d]` arms
 * (`permissions-session.test.ts` pins both).
 *
 * Pure builders: the rows, the line, the spec and the words. The opener that answers the keys is `permissions-session.ts`; neither is loaded
 * until the person first opens a setting (`settings-port.ts`).
 *
 * **Every command string is untrusted** (a session approval is the argv a model asked to run; an allowlist entry was written by the
 * repository): each is escaped as the approval card shows it (`<U+202E>`, `<TAB>`: an invisible character is made visible, not
 * removed) and then passed through the popups' one scrub (`scrubPopupText`: secrets masked, host glyphs blanked, answer chords and key tokens
 * made inert), wherever it is drawn: a row, an allowlist entry, the line that names what is withdrawn, the announcement.
 */

import { MODE_EFFECT } from '../chat/mode-effects.js';
import {
  reviewerPermissionsBody,
  reviewerPermissionsHeading,
  type ReviewerFacts,
} from '../chat/reviewer-surfaces.js';
import {
  HOME_ACCESS_WITHDRAWN,
  qualifiedNodeTestCommand,
  unavailableDetail,
  type ConfinementState,
} from '../engine/tool-host/confinement/state.js';
import { AUTO_RISKS_VERSION, type ChatMode } from '@relavium/shared';

import type {
  PermissionEntry,
  PermissionsSnapshot,
  RepoAllowlist,
  WithdrawAnswer,
} from '../permissions/chat-permissions.js';
import { keyToken } from '../render/tui/legend.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { escapeReviewText } from '../render/tui/tool-review-projection.js';
import { displayWidth } from '../render/tui/viewport.js';
import { CHORD_REFUSAL_PHRASE } from './chord-refusal.js';
import {
  HOME_EXIT_VERB,
  type PopupContent,
  type PopupListRow,
  type PopupOrigin,
} from './frame-model.js';
import { POPUP_NOTICE_MAX_COLUMNS } from './geometry.js';
import type { ChordRefusal } from './popup-host.js';
import { POPUP_KEYS, type PopupControl, type PopupSpec } from './popup-reducer.js';
import { storedLine } from './home-text.js';
import { POPUP_TEXT_COLUMNS, scrubPopupText, wrapPopupText } from './popup-text.js';

/** The popup's steps: the lists (its first), and the withdrawal's line, reached from the lists by `[d]`. */
export const PERMISSIONS_STEP = { list: 0, withdraw: 1, decisions: 2 } as const;

/** The control that arms the withdrawal of the highlighted row: `[d]`, or the Delete key (`[d] / Del withdraw (then Enter)`). */
export const WITHDRAW_CONTROL: PopupControl = {
  key: 'd',
  verb: `withdraw (then ${POPUP_KEYS.enter})`,
  deleteKey: true,
};
export const DECISIONS_CONTROL: PopupControl = { key: 'r', verb: 'recent decisions' };

/** What the lists say when they cannot be read at all (the port promises not to throw: this is a defect's state, never a stale list). */
export const PERMISSIONS_UNREADABLE_CONTENT: PopupContent = {
  kind: 'error',
  what: 'Could not read the permissions.',
  next: 'Close this and try again.',
};

/** What the lists say when they cannot be read again after a withdrawal: never the list as it was, which would still show the row. */
export const PERMISSIONS_UNREADABLE_AGAIN_CONTENT: PopupContent = {
  kind: 'error',
  what: 'Could not read the permissions again.',
  next: 'Close this and open /permissions again.',
};

/** The columns a section row's text has: a section row is drawn two columns in (`frame-model.ts`). */
const SECTION_COLUMNS = POPUP_TEXT_COLUMNS - 2;
/** The indent of the command a line names, under its question. */
const INDENT = '  ';
/** The most rows the command a line names may take: the line (its question, the command, its effect and the narrowing) fits ten rows whole. */
const MAX_COMMAND_LINES = 6;

/**
 * The text of a command, with every control, invisible and `<` character shown as the approval card shows it (`<U+202E>`, `<TAB>`): an invisible
 * character is made visible, not removed. Every sink of the popup draws a stored word through it, before its own scrub.
 */
export function escaped(text: string): string {
  return escapeReviewText(text).join('');
}

/** A command string as the popup draws it: escaped as the card shows it, then the popups' one scrub. */
export function permissionText(text: string): string {
  return scrubPopupText(escaped(text));
}

/** The selectable rows, in the order the lists draw them: the session's approvals, the verify kind, then the tools. */
export function permissionEntries(snapshot: PermissionsSnapshot): readonly PermissionEntry[] {
  const entries: PermissionEntry[] = [];
  for (const row of snapshot.session ?? []) entries.push({ kind: 'session', row });
  if (snapshot.kindGrant !== undefined)
    entries.push({ kind: 'kind-grant', row: snapshot.kindGrant });
  for (const row of snapshot.toolGrants ?? []) entries.push({ kind: 'tool', row });
  return entries;
}

/**
 * The one-row note on what an approval is worth ([ADR-0118](../../../../docs/decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1),
 * by the chat's mode; the bare Home has no chat (`mode` is `undefined`) and says where an approval is given.
 */
export function grantNote(mode: ChatMode | undefined): string {
  switch (mode) {
    case undefined:
      return 'Nothing is approved here. Commands are approved in a chat.';
    case 'auto':
      // `auto` consults no approval: what it does is its one effect sentence, the same words as `/mode`'s (ADR-0174 §1).
      return `Auto ${MODE_EFFECT.auto.short}.`;
    case 'plan':
      return 'Plan mode refuses every command; nothing here runs.';
    case 'ask':
    case 'accept-edits':
      return 'Session-approved commands run unasked here.';
  }
}

/** What a chat's list says when nothing is approved for the session. */
export const EMPTY_SESSION_TEXT = 'Nothing is approved for this session.';
/** The same fact inside a list that also holds a kind or a tool row, where "nothing is approved" would be false. */
const NO_EXACT_COMMAND_TEXT = 'No exact command is approved for this session.';

/** What to do about an empty list, by the chat's mode (`plan` has no cards, so it has nothing to point at). */
export function emptyNextText(mode: ChatMode): string {
  if (mode === 'plan') return 'Plan mode has no command cards, so none can be approved.';
  if (mode === 'auto') return 'Nothing is listed in auto: a hard stop allows once only.';
  return 'Approve a command from its card to list it here.';
}

/** The lead of the sentence under a highlighted row, and the key it names. */
const HINT_LEAD = 'Press ';
const HINT_KEY = keyToken('d');

/** What withdrawing the entry would mean, in one sentence: the highlighted row's effect. */
export function withdrawHint(entry: PermissionEntry): string {
  if (entry.kind === 'kind-grant')
    return `${HINT_LEAD}${HINT_KEY} to withdraw the verify grant. Future calls use any exact approval.`;
  if (entry.kind === 'tool') return `${HINT_LEAD}${HINT_KEY} to withdraw this tool approval.`;
  return `${HINT_LEAD}${HINT_KEY} to withdraw this session approval.`;
}

/**
 * A stored word as the Home's `/permissions` popup draws it: escaped as the card shows it (a control or an override character is a visible token),
 * then the Home's row scrub that every Home popup uses (`home-text.ts`): a `▲ N more` or `▼ N more` is made plain, a `[Enter]` becomes `(Enter)`, so
 * an allowlist entry a repository wrote cannot forge a marker or a key hint in the list (review round 1, P-5/X-3).
 */
const homePermissionText = (text: string): string => storedLine(escaped(text));

/** The row's words: a session approval's command, the verify kind's or a tool's sentence. */
function entryText(entry: PermissionEntry): string {
  return permissionText(entry.row.text);
}

/** The id of the row of the entry at `index` of `permissionEntries`. */
const rowId = (index: number): string => `entry:${String(index)}`;

/** The entry a row stands for in `snapshot` (the snapshot the rows were built from), or `undefined` for a heading or an unknown row. */
export function entryOfRow(
  snapshot: PermissionsSnapshot,
  row: PopupListRow | undefined,
): PermissionEntry | undefined {
  if (row === undefined || row.section === true) return undefined;
  const match = /^entry:(\d+)$/u.exec(row.id);
  return match === null ? undefined : permissionEntries(snapshot)[Number(match[1])];
}

/** A row that is not one: a heading, a sentence, a blank, never selected. */
function section(id: string, label: string): PopupListRow {
  return { id, label, section: true, enabled: false };
}

/** `text` as section rows, each with its own id. */
function sentence(prefix: string, text: string): PopupListRow[] {
  return wrapPopupText(text, SECTION_COLUMNS).map((line, at) =>
    section(`${prefix}:${String(at)}`, line),
  );
}

function confinementRows(state: ConfinementState | undefined): PopupListRow[] {
  const rows = state && optionalIsolation(state) ? [] : profileRows(state);
  return state?.commandIsolation
    ? [
        section('command-isolation', 'Command isolation'),
        ...sentence('isolation-summary', isolationSummary(state)),
        ...rows,
      ]
    : rows;
}
function profileRows(state: ConfinementState | undefined): PopupListRow[] {
  if (state === undefined) return [];
  switch (state.kind) {
    case 'active': {
      const mechanism = state.mechanism === 'seatbelt' ? 'macOS Seatbelt' : 'bubblewrap';
      const nodeCommand = qualifiedNodeTestCommand(state);
      return [
        section(
          'confinement',
          `Confinement · ${state.currentProject === true ? 'ready' : 'on'} · ${mechanism}`,
        ),
        ...sentence(
          'confinement-body',
          state.currentProject === true
            ? `Auto can run ${nodeCommand ?? 'explicit in-process Node tests'} on a private snapshot after your project grant. If confinement cannot start, the call stops. Manage the grant in /settings.`
            : state.nodeTestsOnly === true
              ? `In Auto, ${nodeCommand ?? 'explicit in-process Node tests'} can run confined. Tests share one process. The OS blocks subprocesses and network access.`
              : "Verify commands run confined: no network, writes only inside the project and the session's scratch folder.",
        ),
        ...(state.nodeTestsOnly !== true &&
        state.nodeTestExecution !== undefined &&
        nodeCommand !== undefined
          ? sentence(
              'confinement-node-tests',
              `In Auto, ${nodeCommand} can run confined. Tests share one process.`,
            )
          : []),
      ];
    }
    case 'unavailable': {
      const requiredEffect = () => {
        if (state.homeAccessWithdrawn) return HOME_ACCESS_WITHDRAWN + ' ';
        if (state.currentProjectRequired === true) return 'Eligible Auto commands stop. ';
        return '';
      };
      return [
        section('confinement', 'Confinement · unavailable'),
        ...sentence(
          'confinement-body',
          `Not confined: ${unavailableDetail(state)}. ${requiredEffect()}/doctor has the details.`,
        ),
      ];
    }

    case 'off': {
      const disabledEffect = () => {
        if (state.homeAccessWithdrawn) return HOME_ACCESS_WITHDRAWN;
        if (state.currentProjectRequired === true)
          return 'Turned off in your settings. Eligible Auto commands stop under the project grant.';
        if (state.commandIsolation && state.commandIsolation !== 'standard')
          return 'Node isolation is off. Required tests stop.';
        return 'Turned off in your settings. Commands run unconfined.';
      };
      return [
        section('confinement', 'Confinement · off'),
        ...sentence('confinement-body', disabledEffect()),
      ];
    }
  }
}

/**
 * The reviewer's heading and its dim body while it is `shadow` or `on` (ADR-0158 section 12).
 */
function reviewerRows(reviewer: ReviewerFacts | undefined): PopupListRow[] {
  if (reviewer === undefined) return [section('reviewer', 'Reviewer: off')];
  return [
    section('reviewer', reviewerPermissionsHeading(reviewer, permissionText(reviewer.modelLabel))),
    ...reviewerPermissionsBody(reviewer).flatMap((line, at) =>
      sentence(`reviewer-body:${String(at)}`, line),
    ),
  ];
}

/** What a withdrawal said that the list alone does not show (a note, a failure), above the lists; nothing for one that was done. */
function resultRows(result: WithdrawAnswer | undefined): PopupListRow[] {
  if (result === undefined || result.tone === 'done') return [];
  return sentence('result', `${result.tone === 'note' ? 'Note' : 'Not withdrawn'}: ${result.text}`);
}

/** This session's approvals: the heading, then the rows or the empty sentence. */
function sessionRows(
  snapshot: PermissionsSnapshot,
  entries: readonly PermissionEntry[],
): PopupListRow[] {
  const session = snapshot.session ?? [];
  const rows: PopupListRow[] = [
    section('session', `This session · approved (${String(session.length)})`),
  ];
  if (session.length === 0) rows.push(section('session-text', NO_EXACT_COMMAND_TEXT));
  session.forEach((row, at) => {
    const entry = entries[at];
    rows.push({
      id: rowId(at),
      label: permissionText(row.text),
      ...(entry === undefined ? {} : { effect: withdrawHint(entry) }),
    });
  });
  return rows;
}

function utcMinute(epoch: number | undefined): string {
  if (epoch === undefined) return '';
  const date = new Date(epoch);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(11, 16) + ' UTC' : '';
}

function sessionGrantRows(entries: readonly PermissionEntry[]): PopupListRow[] {
  const rows: PopupListRow[] = [];
  for (const [index, entry] of entries.entries()) {
    if (entry.kind === 'kind-grant') {
      rows.push(section('kind-grants', 'This session · kinds allowed (1)'), {
        id: rowId(index),
        label: entryText(entry),
        detail:
          entry.row.state === 'live'
            ? 'live'
            : ('paused by an edit ' + utcMinute(entry.row.pausedAt)).trimEnd(),
        effect: withdrawHint(entry),
      });
    }
    if (entry.kind === 'tool') {
      if (!rows.some((row) => row.id === 'tool-grants'))
        rows.push(section('tool-grants', 'This session · tools allowed'));
      rows.push({ id: rowId(index), label: entryText(entry), effect: withdrawHint(entry) });
    }
  }
  return rows;
}

const DECISION_SCOPE_WORD = {
  once: 'once',
  session: 'session',
  kind: 'kind',
  remember: 'remembered',
  tool_always: 'tool',
  auto_pass: 'mode rule',
  reviewer_pass: 'reviewer',
} as const;

const DECISION_REFUSAL_WORD = {
  user: 'denied · by you',
  mode: 'refused · by the mode',
  unavailable: 'refused · unavailable',
} as const;

const REVIEWER_DECISION_WORD = {
  approve: '',
  abstain: ' · reviewer abstained',
  timeout: ' · reviewer timed out',
  error: ' · reviewer unavailable',
  shadow_approve: ' · shadow would approve',
  shadow_abstain: ' · shadow abstained',
} as const;

export function recentDecisionsContent(
  decisions: NonNullable<PermissionsSnapshot['decisions']>,
): PopupContent {
  const lines = [
    `${decisions.rows.length} of ${decisions.total} decisions · newest first`,
    'Command text is never stored here.',
    ...(decisions.dropped ? ['Some approval decisions could not be recorded.'] : []),
  ];
  for (const record of decisions.rows) {
    const label =
      record.commandClass === null ? record.toolLabel : record.commandClass + ' process';
    const answer =
      record.answer === 'approve'
        ? 'approved · ' + DECISION_SCOPE_WORD[record.scope]
        : DECISION_REFUSAL_WORD[record.denialClass ?? 'user'];
    const latency =
      record.latencyMs === null
        ? ''
        : ' · ' +
          (record.latencyMs < 1000
            ? String(record.latencyMs) + ' ms'
            : String(Math.round(record.latencyMs / 1000)) + ' s');
    const reviewer =
      record.reviewer === undefined || record.reviewer === null
        ? ''
        : REVIEWER_DECISION_WORD[record.reviewer];
    lines.push(
      `${utcMinute(record.createdAt)}  ${record.mode}  ${label} · ${answer}${reviewer}${latency}`,
    );
  }
  return { kind: 'report', lines };
}

/** The line under the mode note: whether `auto`'s risks are accepted (ADR-0174 §3), and where to change it. */
export function autoRisksLine(accepted: boolean): string {
  return accepted
    ? `auto: risks accepted (version ${AUTO_RISKS_VERSION})`
    : 'auto: risks not accepted · /mode';
}

/**
 * The lists, read now, in the chat's mode: what an approval is worth in it ({@link grantNote}), what the last withdrawal said when the list alone
 * does not show it, then this session's approvals, the verify kind and the tools, each row's effect the sentence that says what withdrawing it
 * does. With nothing to withdraw at all it is the empty state (what is empty, and how a command is approved).
 */
export function permissionsContent(
  snapshot: PermissionsSnapshot,
  mode: ChatMode,
  result?: WithdrawAnswer,
  confinement?: ConfinementState,
  autoAccepted?: boolean,
): PopupContent {
  const entries = permissionEntries(snapshot);
  const protection = [...confinementRows(confinement), ...reviewerRows(snapshot.reviewer)];
  if (
    entries.length === 0 &&
    !snapshot.decisions?.unavailable &&
    (snapshot.decisions?.rows.length ?? 0) === 0 &&
    (snapshot.decisions?.dropped ?? 0) === 0
  ) {
    const next =
      mode === 'auto' && confinement?.commandIsolation === 'protected'
        ? 'Review local commands on their cards. Eligible exact approvals can last this chat.'
        : emptyNextText(mode);
    if (protection.length === 0) return { kind: 'empty', what: EMPTY_SESSION_TEXT, next };
    return {
      kind: 'report',
      lines: [...protection.map((row) => row.label), '', EMPTY_SESSION_TEXT, next],
    };
  }
  const rows = [
    ...sentence(
      'note',
      `${mode} mode · ${mode === 'auto' && confinement?.commandIsolation === 'protected' ? 'Local commands require explicit approval.' : grantNote(mode)}`,
    ),
    ...(autoAccepted === undefined ? [] : sentence('auto-risks', autoRisksLine(autoAccepted))),
    ...sentence('lifetime', 'Session approvals end on /clear, a model change or resume.'),
    ...protection,
    ...resultRows(result),
    section('blank-session', ''),
    ...sessionRows(snapshot, entries),
    ...sessionGrantRows(entries),
    ...(snapshot.decisions?.unavailable
      ? sentence('decision-unavailable', 'Approval history could not be read.')
      : []),
    ...(snapshot.decisions?.dropped
      ? sentence('decision-failure', 'Some approval decisions could not be recorded.')
      : []),
  ];
  if (entries.length === 0) return { kind: 'report', lines: rows.map((row) => row.label) };
  return { kind: 'list', rows };
}

/** The most entries of the repository's allowlist the Home's popup draws: its heading, its note and these (the last a count when there are more). */
const ALLOWLIST_ENTRY_ROWS = 4;

/** `count` and its noun: `1 command`, `2 commands`. */
const plural = (count: number, noun: string): string =>
  `${String(count)} ${noun}${count === 1 ? '' : 's'}`;

/**
 * The repository's `[chat]` allowlist, read-only (the Home's variant): a heading with the counts, the one note that a listed command still asks
 * in a chat, and at most {@link ALLOWLIST_ENTRY_ROWS} entries (the last a count of the rest). The entries are the repository's words (the
 * snapshot masked and bounded them), so each is escaped as a command is and passes the Home's row scrub as a row does.
 */
function allowlistRows(list: RepoAllowlist): PopupListRow[] {
  if (!list.ok)
    return [
      section('allowlist', 'This repository · allowlist, read-only'),
      ...sentence('allowlist-text', list.text),
    ];
  const entries = [
    ...list.commands.map((text) => ({ label: 'command', text })),
    ...list.globs.map((text) => ({ label: 'pattern', text })),
  ];
  const counts = `${plural(list.commands.length, 'command')}, ${plural(list.globs.length, 'pattern')}`;
  const heading = section('allowlist', `This repository · allowlist, read-only (${counts})`);
  if (entries.length === 0)
    return [
      heading,
      ...sentence('allowlist-text', 'Nothing is listed in the repository’s [chat] config.'),
    ];
  const total = entries.length + list.omitted;
  const shown =
    total <= ALLOWLIST_ENTRY_ROWS ? entries : entries.slice(0, ALLOWLIST_ENTRY_ROWS - 1);
  return [
    heading,
    ...sentence(
      'allowlist-note',
      'Outside auto, a listed command asks in a chat; its card says so.',
    ),
    ...shown.map((entry, at) =>
      section(
        `allowlist-entry:${String(at)}`,
        `${entry.label.padEnd(8)}${homePermissionText(entry.text)}`,
      ),
    ),
    ...(total > shown.length
      ? [section('allowlist-more', `… ${String(total - shown.length)} more in the config`)]
      : []),
  ];
}

/**
 * The lists of the bare Home's `/permissions` popup (MVP-11 unit 8, OD-24 D1): the one note that commands are approved in a chat and nothing is
 * approved here, then the repository's allowlist, read-only. There is no session on the Home, so no *This session* section, no mode and no row
 * to select: it is a report, with no `[d]`.
 */
export function homePermissionsContent(
  snapshot: PermissionsSnapshot,
  confinement?: ConfinementState,
): PopupContent {
  const rows: PopupListRow[] = [
    ...sentence('note', grantNote(undefined)),
    ...confinementRows(confinement),
    ...(snapshot.allowlist === undefined
      ? []
      : [section('blank-allowlist', ''), ...allowlistRows(snapshot.allowlist)]),
  ];
  return { kind: 'report', lines: rows.map((row) => row.label) };
}

/** The letters the lists answer to: `[d]` only while there is a row to withdraw. */
export function permissionsControls(snapshot: PermissionsSnapshot): readonly PopupControl[] {
  return [
    ...(permissionEntries(snapshot).length > 0 ? [WITHDRAW_CONTROL] : []),
    ...(snapshot.decisions !== undefined && snapshot.decisions.rows.length > 0
      ? [DECISIONS_CONTROL]
      : []),
  ];
}

/** `text` wrapped under the question, at most {@link MAX_COMMAND_LINES} rows, the last one ending in `…` when the command is longer. */
function commandLines(text: string): string[] {
  const width = POPUP_TEXT_COLUMNS - INDENT.length;
  const lines = wrapPopupText(text, width);
  if (lines.length > MAX_COMMAND_LINES) {
    lines.length = MAX_COMMAND_LINES;
    lines[MAX_COMMAND_LINES - 1] = clipLine(`${lines[MAX_COMMAND_LINES - 1] ?? ''}…`, width);
  }
  return lines.map((line) => `${INDENT}${line}`);
}

/** What every withdrawal line ends with: the direction of the change. */
export const WITHDRAW_NARROWS = 'Withdrawing only narrows what runs without asking.';

/** What each kind of row asks on the withdrawal's line, and what the answer changes. */
const WITHDRAW_QUESTION: Readonly<Record<PermissionEntry['kind'], string>> = {
  session: 'Withdraw this session approval?',
  'kind-grant': 'Withdraw this kind?',
  tool: 'Withdraw this tool approval?',
};
const WITHDRAW_EFFECT: Readonly<Record<PermissionEntry['kind'], string>> = {
  session: 'Future calls use any other applicable approvals.',
  'kind-grant': 'Future verify commands use any exact approval first.',
  tool: 'This chat’s mode decides the next call.',
};

/**
 * The withdrawal's line: what is withdrawn (the command, escaped and scrubbed, wrapped and never wider than the popup), what that changes, and
 * that it only narrows. It is at most ten rows of the popup's text width, so it is whole on the page of every placement and is always offered.
 */
export function withdrawLineContent(entry: PermissionEntry): PopupContent {
  return {
    kind: 'report',
    lines: [
      WITHDRAW_QUESTION[entry.kind],
      ...commandLines(entryText(entry)),
      WITHDRAW_EFFECT[entry.kind],
      WITHDRAW_NARROWS,
    ],
  };
}

/** Scrub the complete command before cutting. Withdrawal still targets the exact reviewed argv and generation. */
function approvalLines(text: string): string[] {
  const wrap = (part: string) =>
    wrapPopupText(part, POPUP_TEXT_COLUMNS - 2).map((line) => '  ' + line);
  const chars = Array.from(text);
  if (chars.length <= 512) return wrap(text);
  const head = 192;
  const tail = 128;
  return [
    ...wrap(chars.slice(0, head).join('')),
    '  … ' + String(chars.length - head - tail) + ' characters omitted …',
    ...wrap(chars.slice(-tail).join('')),
  ];
}

export function permissionReview(
  entry: PermissionEntry,
  snapshot: PermissionsSnapshot,
): Extract<PopupContent, { kind: 'report' }> {
  const text =
    entry.kind === 'session'
      ? permissionText(scrubbedCommandDisplay(entry.row.argv))
      : entryText(entry);
  const withdrawalImpact = () => {
    if (entry.kind === 'kind-grant') {
      if (entry.row.state === 'paused') return 'This kind is paused. Exact approvals still apply.';
      return 'Other exact approvals still apply.';
    }
    if (entry.kind === 'session' && snapshot.kindGrant) {
      if (snapshot.kindGrant.state === 'paused') return 'The verify kind remains paused.';
      return 'The verify kind can still cover a matching command.';
    }
    return WITHDRAW_EFFECT[entry.kind];
  };
  const impact = withdrawalImpact();
  return {
    kind: 'report',
    page: true,
    lines: [
      WITHDRAW_QUESTION[entry.kind],
      ...approvalLines(text),
      impact,
      'This chat loses this approval.',
      'Other permissions and Auto rules still apply.',
    ],
  };
}

export function permissionsSpec(
  origin: PopupOrigin,
  content: PopupContent,
  controls: readonly PopupControl[],
): PopupSpec {
  return {
    id: 'permissions',
    title: '/permissions',
    origin,
    rail: 'path',
    steps: [
      {
        name: 'Permissions',
        content,
        controls,
        // On the Home the way back names where it goes (OD-24); a chat's popup says `close`, as it did.
        ...(origin === 'home' ? { exitVerb: HOME_EXIT_VERB } : {}),
      },
      {
        name: 'Withdraw',
        content: { kind: 'report', lines: [] },
        back: PERMISSIONS_STEP.list,
        holds: 'chord',
        chord: { verb: 'withdraw', key: 'enter', armedBy: WITHDRAW_CONTROL.key },
        exitVerb: 'keep',
      },
      ...(origin === 'chat'
        ? [
            {
              name: 'Recent decisions',
              content: { kind: 'report' as const, lines: [] },
              back: PERMISSIONS_STEP.list,
            },
          ]
        : []),
    ],
  };
}

/** `lead` and the entry's words as one notification of at most {@link POPUP_NOTICE_MAX_COLUMNS}: the words are cut, never the lead. */
function noticeOf(lead: string, words: string): string {
  return `${lead}${clipLine(words, Math.max(1, POPUP_NOTICE_MAX_COLUMNS - displayWidth(lead)))}`;
}

/**
 * What a withdrawal announces on the host's channel: `Withdrawn: git status`, `Withdrawn, with a note: …` (the note is above the lists),
 * `Not withdrawn: …` (why is above the lists), and for a port that threw, its CODE only (`faultCode`: never its message, which can carry a path).
 * At most 54 columns: it is read whole beside a popup's way back.
 */
export function withdrawnAnnouncement(
  entry: PermissionEntry,
  answer: WithdrawAnswer,
  code?: string,
): string {
  if (code !== undefined) return noticeOf('Not withdrawn: ', code);
  const lead: Readonly<Record<WithdrawAnswer['tone'], string>> = {
    done: 'Withdrawn: ',
    note: 'Withdrawn, with a note: ',
    failed: 'Not withdrawn: ',
  };
  return noticeOf(lead[answer.tone], entryText(entry));
}

/**
 * Why `Enter` withdrew nothing, or why `[d]` armed nothing, in at most 54 columns: the host's reason in the words every line uses
 * (`chord-refusal.ts`), then what asks again. After typing (`typed`) a row has to be chosen first: `[d]` arms nothing until a navigation key.
 */
export function withdrawRefusedText(reason: ChordRefusal): string {
  const again =
    reason === 'typed'
      ? `${POPUP_KEYS.select}, then ${keyToken('d')}.`
      : `${keyToken('d')} asks again.`;
  return `Nothing withdrawn: ${CHORD_REFUSAL_PHRASE[reason]}. ${again}`;
}
