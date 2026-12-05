import { isUntrusted, markUntrusted, unwrapUntrusted, type Untrusted } from '../tools/untrusted.js';
import type { SessionTurnPolicy } from './agent-session.js';

const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;
const MODES = ['ask', 'plan', 'accept-edits', 'auto'] as const;
const TIME_ZONE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+){0,2}$/u;

export interface TailObservation {
  readonly date: string;
  readonly weekday: (typeof WEEKDAYS)[number];
  readonly time: string;
  readonly utcOffset: string;
  readonly timeZone: string;
  readonly mode?: (typeof MODES)[number];
  /** `false` when no person can answer an approval or a question in this run (see {@link SessionTurnPolicy.canAnswer}); absent ⇒ one can. */
  readonly canAnswer?: boolean;
  /** The interactive host has an explicit user-opened authoring surface. */
  readonly authoringAvailable?: true;
}

export type HostNotice =
  | { readonly kind: 'context-ready' }
  | {
      readonly kind: 'undo';
      readonly turns: number;
      readonly changed: number;
      readonly kept: number;
      readonly paths: readonly string[];
      readonly keptPaths: readonly string[];
      readonly withheld: number;
      readonly changedSince: boolean;
      readonly uncertain?: number;
    };

export interface RequestContextCapture {
  readonly sections: readonly Untrusted<string>[];
  readonly sectionTokens: readonly number[];
  readonly stableCount: number;
  readonly tokens: number;
  readonly privateContext?: true;
  /** The host verified that the explicitly requested source survived request fitting. */
  readonly requiredContext?: true;
  /** The host's fitted request names at least one admitted skill. */
  readonly skillCatalog?: true;
  readonly tail?: TailObservation;
  readonly notices?: readonly HostNotice[];
}

export interface RequestContextInput {
  readonly operation: 'turn' | 'idle';
  readonly turnPolicy: SessionTurnPolicy | undefined;
  /** Authority available for the first capability-applicable candidate, when preparing a turn. */
  readonly firstAttempt?: { readonly windowTokens: number | undefined };
}

export type RequestContextSource = (input: RequestContextInput) => RequestContextCapture;

export const noRequestContext: RequestContextSource = () => ({
  sections: [],
  sectionTokens: [],
  stableCount: 0,
  tokens: 0,
});

export function snapshotRequestContext(capture: RequestContextCapture): RequestContextCapture {
  const sectionTokens = [...capture.sectionTokens];
  if (
    capture.sections.length !== sectionTokens.length ||
    !Number.isSafeInteger(capture.stableCount) ||
    capture.stableCount < 0 ||
    capture.stableCount > capture.sections.length ||
    !Number.isSafeInteger(capture.tokens) ||
    sectionTokens.some((tokens) => !Number.isSafeInteger(tokens) || tokens < 0) ||
    sectionTokens.reduce((sum, tokens) => sum + tokens, 0) !== capture.tokens
  )
    throw new TypeError('Invalid request context capture');
  const sections = capture.sections.map((section) => {
    if (!isUntrusted(section) || typeof unwrapUntrusted(section) !== 'string') {
      throw new TypeError('Invalid request context section');
    }
    return markUntrusted(unwrapUntrusted(section));
  });
  return {
    sections,
    sectionTokens,
    stableCount: capture.stableCount,
    tokens: capture.tokens,
    ...(capture.privateContext === true ? { privateContext: true } : {}),
    ...(capture.requiredContext === true ? { requiredContext: true } : {}),
    ...(capture.skillCatalog === true ? { skillCatalog: true } : {}),
    ...(capture.tail === undefined ? {} : { tail: { ...capture.tail } }),
    ...(capture.notices === undefined
      ? {}
      : {
          notices: capture.notices.slice(0, 2).map((notice) =>
            notice.kind === 'undo'
              ? {
                  ...notice,
                  paths: notice.paths.slice(0, 8),
                  keptPaths: notice.keptPaths.slice(0, 8),
                }
              : { ...notice },
          ),
        }),
  };
}

/**
 * What the model is told in every `auto` turn, once, in fixed words (no class, code or rule number: those are the host's). The user chose
 * `auto` knowing its risks, so the model works without asking and decides ordinary details itself; the few actions the host still stops at are named
 * so the model does not plan around a prompt that will not come, or around one that cannot be answered.
 */
const AUTO_TURN_PARAGRAPH =
  ' The user chose to let you work without asking. Decide ordinary details yourself and say what you assumed when you finish.';
const AUTO_ASK_USER_SENTENCE =
  ' Use ask_user only when you cannot continue without something only the user knows.';
const AUTO_DIRECT_COMMANDS_SENTENCE = ' Run commands directly, not through a shell.';
const AUTO_STOPS =
  "administrator rights, secret files, the agent's instruction files, publishing or rewriting remote history, changes outside the project and throwing away uncommitted work";
const AUTO_STOPS_ASKED = ` The user is still asked before ${AUTO_STOPS}.`;
const AUTO_STOPS_REFUSED = ` In this run ${AUTO_STOPS} are refused, because no one can approve them.`;

/** The `auto` paragraph of the observation: one fixed text when a person can answer, and the variant without a question tool when none can. */
function autoParagraph(canAnswer: boolean): string {
  return (
    AUTO_TURN_PARAGRAPH +
    (canAnswer ? AUTO_ASK_USER_SENTENCE : '') +
    AUTO_DIRECT_COMMANDS_SENTENCE +
    (canAnswer ? AUTO_STOPS_ASKED : AUTO_STOPS_REFUSED)
  );
}

export function renderTail(tail: TailObservation): string | undefined {
  const { date, weekday, time, utcOffset } = tail;
  if (
    typeof date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(date) ||
    !WEEKDAYS.includes(weekday) ||
    typeof time !== 'string' ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(time) ||
    typeof utcOffset !== 'string' ||
    !/^[+-](?:[01]\d|2[0-3]):[0-5]\d$/u.test(utcOffset)
  )
    return undefined;
  const zone =
    typeof tail.timeZone === 'string' && tail.timeZone.length <= 64 && TIME_ZONE.test(tail.timeZone)
      ? tail.timeZone
      : 'unknown';
  const mode =
    tail.mode !== undefined && MODES.includes(tail.mode)
      ? ' Mode: ' +
        tail.mode +
        '.' +
        (tail.mode === 'auto' ? autoParagraph(tail.canAnswer !== false) : '')
      : '';
  return (
    '\n\n[Observation recorded by Relavium when this turn started, not typed by the user: ' +
    date +
    ' ' +
    weekday +
    ' ' +
    time +
    ', UTC' +
    utcOffset +
    ', ' +
    zone +
    '.' +
    mode +
    (tail.authoringAvailable === true && tail.canAnswer !== false
      ? ' Ordinary review and analysis requests are tasks for this conversation; carry them out with the existing admitted capabilities and ask only when an essential detail is missing. For a reusable agent or workflow, the attended host can prepare a reviewed draft from a literal creation request; /author and review draft open its review. No model-facing agent or workflow launcher is available. Do not invent YAML, claim delegation or execution, treat a description as runtime input, or use file or command tools to simulate authoring.'
      : '') +
    ']'
  );
}

export function renderHostNotice(notice: HostNotice): string | undefined {
  if (notice.kind === 'context-ready') return '\n\n[Relavium recorded a context observation.]';
  if (notice.kind === 'undo') {
    const uncertain = notice.uncertain ?? 0;
    if (
      ![notice.turns, notice.changed, notice.kept, notice.withheld, uncertain].every(
        (count) => Number.isSafeInteger(count) && count >= 0,
      )
    )
      return undefined;
    const admittedPath = (path: string) =>
      /^[A-Za-z0-9._/+@~-]{1,80}$/u.test(path) &&
      !path.startsWith('/') &&
      !path.split('/').includes('..');
    const paths = notice.paths.filter(admittedPath).slice(0, 8);
    const keptPaths = notice.keptPaths.filter(admittedPath).slice(0, 8 - paths.length);
    const withheld =
      notice.withheld +
      notice.paths.length +
      notice.keptPaths.length -
      paths.length -
      keptPaths.length;
    const keptReason = notice.changedSince
      ? ` because ${notice.kept === 1 ? 'it' : 'they'} had changed since`
      : '';
    const kept = notice.kept === 0 ? '' : `, ${notice.kept} kept${keptReason}`;
    const message = [
      notice.changed === 0
        ? 'The user tried to undo file changes. No restoration or deletion was confirmed.'
        : `The user reverted the file changes your file tools made in the latest ${notice.turns} ${notice.turns === 1 ? 'turn' : 'turns'} that changed files: ${notice.changed} ${notice.changed === 1 ? 'file' : 'files'} restored or deleted${kept}.`,
      ...(uncertain === 0
        ? []
        : [`${uncertain} undo ${uncertain === 1 ? 'step needs' : 'steps need'} inspection.`]),
      'Files on disk may differ from what you last read or wrote; read a file again before editing it.',
      ...(paths.length === 0 ? [] : [`Paths: ${paths.join(', ')}.`]),
      ...(keptPaths.length === 0
        ? []
        : [`${uncertain === 0 ? 'Kept' : 'Paths to check'}: ${keptPaths.join(', ')}.`]),
      ...(withheld === 0 ? [] : [`${withheld} path(s) withheld.`]),
    ].join(' ');
    return '\n\n[Host notice · undo. ' + message + ']';
  }
  return undefined;
}
