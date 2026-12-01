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
    tail.mode !== undefined && MODES.includes(tail.mode) ? ' Mode: ' + tail.mode + '.' : '';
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
    ']'
  );
}

export function renderHostNotice(notice: HostNotice): string | undefined {
  if (notice.kind === 'context-ready') return '\n\n[Relavium recorded a context observation.]';
  if (notice.kind === 'undo') {
    if (
      ![notice.turns, notice.changed, notice.kept, notice.withheld].every(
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
      `The user reverted the file changes your file tools made in the latest ${notice.turns} ${notice.turns === 1 ? 'turn' : 'turns'} that changed files: ${notice.changed} ${notice.changed === 1 ? 'file' : 'files'} restored or deleted${kept}.`,
      'Files on disk may differ from what you last read or wrote; read a file again before editing it.',
      ...(paths.length === 0 ? [] : [`Paths: ${paths.join(', ')}.`]),
      ...(keptPaths.length === 0 ? [] : [`Kept: ${keptPaths.join(', ')}.`]),
      ...(withheld === 0 ? [] : [`${withheld} path(s) withheld.`]),
    ].join(' ');
    return '\n\n[Host notice · undo. ' + message + ']';
  }
  return undefined;
}
