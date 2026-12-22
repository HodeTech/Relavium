import { deliveryWord } from '../diagnostics/report.js';
import { join, isAbsolute, resolve } from 'node:path';
import { DIAGNOSTIC_SITES, readDiagnosticLine, type DiagnosticRecord } from '@relavium/shared';
import type { Health } from '../diagnostics/controller.js';
import { DiagnosticIssue, type Issue, type Options } from '../diagnostics/schema.js';
import type { Reply, Snapshot } from '../diagnostics/protocol.js';
import { popupText, wrapRows, type PopupContent, type PopupListRow } from './frame-model.js';
import { exactReviewPath, concisePath, SETTINGS_REPORT_WIDTH } from './settings-path.js';

export const warning =
  'Before sharing logs with technical support, check them for personal information and secrets.';
export const waiting: PopupContent = {
  kind: 'loading',
  what: 'Checking local storage',
  safetyNotice: warning,
};
const issues = {
  busy: 'Another command is using the folder. Try again.',
  unsupported: 'Private storage is unavailable on this platform.',
  unavailable: 'Private storage could not be opened. Check access.',
  unsafe: 'Choose a private local folder without links.',
  expired: 'The recording window ended.',
  withdrawn: 'Recording stopped or changed in another command.',
  changed: 'The selection changed. Refresh and review again.',
  quota: 'Storage limit reached. Review old logs or reports.',
  authority: 'Recording consent could not be verified. This CLI stopped recording.',
  corrupt: 'Local evidence could not be verified.',
  uncertain: 'Save unconfirmed. Check saved files before retrying.',
  timeout: 'No acknowledgement. Check the saved files.',
  disabled: 'Recording is off.',
  incomplete: 'Pending records could not be saved.',
  closed: 'The recording is in use or has already closed.',
  invalid: 'Choose a valid setting and review again.',
} satisfies Record<Issue, string>;
export function message(reason: Issue) {
  return issues[reason];
}
export function page(lines: readonly string[]): PopupContent {
  return {
    kind: 'report',
    page: true,
    safetyNotice: warning,
    lines: lines.flatMap((line) => wrapRows(line, SETTINGS_REPORT_WIDTH)),
  };
}
export function menu(
  rows: readonly PopupListRow[],
  lead?: string,
  initialRow?: string,
  focusRow?: string,
): PopupContent {
  return { kind: 'list', safetyNotice: warning, lead, rows, initialRow, focusRow };
}
export function destination(path: string) {
  const full = exactReviewPath(path);
  if (!full || popupText(full) !== full) throw new DiagnosticIssue('unsafe');
  return full;
}
export function folder(home: string, value: string) {
  const expandHome = () => {
    if (value === '~') return home;
    if (value.startsWith('~/')) return home + value.slice(1);
    return value;
  };
  const expanded = expandHome();
  if (
    !isAbsolute(expanded) ||
    expanded !== expanded.trim() ||
    /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(expanded)
  )
    return;
  const parent = expanded === '/' ? expanded : expanded.replace(/\/$/u, '');
  if (resolve(parent) !== parent) return;
  const target = join(parent, '.relavium-diagnostics');
  if (Buffer.byteLength(target) > 2048 || !exactReviewPath(target)) return;
  return target;
}
export function defaultOptions(home: string): Options {
  return { folder: join(home, '.relavium', 'diagnostics'), interval: 10, minutes: 30, days: 7 };
}
export function when(time: number) {
  return new Date(time).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}
export function duration(minutes: Options['minutes']) {
  return minutes === null ? 'Until stopped' : String(minutes) + ' minutes';
}
export function seconds(n: number) {
  return String(n) + (n === 1 ? ' second' : ' seconds');
}
export function days(n: number) {
  return String(n) + (n === 1 ? ' day' : ' days');
}
const countLost = (h: Health['lost']) => h.warn + h.error + h.fatal + h.rejected;
export const partial = (loss: Health['lost']) => loss.interrupted || countLost(loss) > 0;
export function incomplete(h: Health) {
  return Boolean(h.discarded || h.uncertain || h.endUnconfirmed || partial(h.lost));
}
export function resultSummary(h: Health) {
  const notes = [String(h.saved) + ' saved', String(h.pending) + ' pending'];
  if (h.lastSave) notes.push('Last save ' + when(h.lastSave));
  const lost = countLost(h.lost) + h.discarded;
  if (h.lost.interrupted) notes.push('Recording interrupted');
  if (lost) notes.push(String(lost) + ' lost');
  if (h.uncertain) notes.push(String(h.uncertain) + ' unconfirmed');
  if (h.endUnconfirmed) notes.push('End unconfirmed');
  return notes.join(' · ');
}
function saveRow(h: Health): PopupListRow {
  return {
    id: 'save',
    label: h.paused ? 'Retry write' : 'Save now',
    detail: String(h.pending) + ' pending',
    effect: 'Write pending diagnostics from this CLI only. Never repeat the failed operation.',
    enterVerb: h.paused ? 'retry' : 'save',
    deliberateEnter: true,
  };
}
export function overview(state: Snapshot, h: Health): PopupContent {
  const repairDetail = () => {
    if (state.repair === 'both') return 'Preferences and consent unreadable';
    if (state.repair === 'settings') return 'Preferences unreadable';
    return 'Consent unreadable';
  };
  if (state.repair)
    return {
      kind: 'list',
      lead: 'Recording disabled · Local diagnostic files need attention.',
      safetyNotice: warning,
      rows: [
        {
          id: 'repair',
          label: 'Repair diagnostic settings',
          detail: repairDetail(),
          effect:
            'Review a local reset. Recording stays off. Saved logs and reports stay in place.',
          deliberateEnter: true,
          enterVerb: 'review reset',
        },
      ],
    };
  const { settings, active } = state;
  const recordingStatus = () => {
    if (!active) return 'Off';
    if (!h.active) return 'On for new commands';
    if (h.paused) return 'Paused';
    if (partial(h.lost)) return 'Partial';
    if (h.pending) return 'Pending';
    if (h.saved) return 'Saved';
    return 'Ready';
  };
  const status = recordingStatus();
  const end = active?.until ? 'Until ' + when(active.until) : 'Until stopped';
  const rows: PopupListRow[] = [
    {
      id: 'mode',
      label: active ? 'Stop and save' : 'Diagnose mode',
      detail: status,
      effect: active
        ? 'End recording across projects. Other commands may lose pending events.'
        : 'Record warnings, errors and fatal failures locally. Nothing is sent to support.',
      deliberateEnter: true,
      enterVerb: active ? 'stop and save' : 'review start',
    },
  ];
  if (active && h.active) rows.push(saveRow(h));
  if (!state.degraded)
    rows.push(
      {
        id: 'folder',
        label: 'Log folder',
        detail: concisePath(settings.folder, 37),
        effect: 'Review the full path, choose a local parent or use the default folder.',
      },
      {
        id: 'interval',
        label: 'Write every',
        detail: seconds(settings.interval),
        effect: 'Events enter the queue immediately. Idle intervals create no logs.',
      },
      {
        id: 'minutes',
        label: 'Stop after',
        detail: duration(settings.minutes),
        effect: active ? end : 'Choose a time limit or keep recording until you stop.',
      },
      {
        id: 'days',
        label: 'Keep logs',
        detail: days(settings.days),
        effect:
          'Up to 20 MiB. Cleanup runs while active and on next start. Reports are kept separately.',
      },
      {
        id: 'logs',
        label: 'Review logs',
        detail: state.places.length ? 'Logs and reports' : 'No linked folders',
        effect: 'Inspect an incident, prepare a private support copy or remove a saved file.',
        enterVerb: 'review',
      },
    );
  const previous = active && !h.active && incomplete(h);
  const recordingLead = () => {
    if (state.degraded) return 'Preferences unreadable. You can still stop recording.';
    if (previous) return 'This CLI is not recording. Previous · ' + resultSummary(h);
    if (h.intakeSuspended && active)
      return 'Recording paused until consent is verified. ' + String(h.pending) + ' pending.';
    if (h.paused && active) return message(h.paused) + ' ' + String(h.pending) + ' pending.';
    if (active) {
      if (!h.active) return end + ' · This CLI is not recording.';
      const detail =
        h.saved || h.pending || partial(h.lost)
          ? resultSummary(h)
          : 'Ready · No warnings or errors yet';
      return end + ' · ' + detail;
    }
    if (h.saved || incomplete(h)) return resultSummary(h);
    return 'Local only · Nothing is sent to support.';
  };
  const lead = recordingLead();
  return { kind: 'list', safetyNotice: warning, lead, rows, preserveChoice: true };
}

export function reviewLines(review: Reply<'review'>, state: Snapshot, previous?: Health) {
  const { settings, change, until } = review;
  const old = state.settings;
  const reviewHeading = () => {
    if (change === 'start') return 'Start Diagnose mode';
    if (change === 'change') return 'Change current recording';
    return 'Save preferences · Recording stays off';
  };
  const reviewDeadline = () => {
    if (change === 'preferences') return 'Next recording · ' + duration(settings.minutes);
    if (until === null) return 'Persistent · Recording continues until you stop it.';
    if (until <= Date.now()) return 'This shorter limit ends recording now.';
    return 'Stop at ' + when(until) + '.';
  };
  return [
    reviewHeading(),
    'Private log folder',
    destination(settings.folder),
    'Write every ' +
      seconds(settings.interval) +
      ' · Keep logs ' +
      days(settings.days) +
      ' or up to 20 MiB.',
    reviewDeadline(),
    ...(change === 'preferences' &&
    review.affected !== undefined &&
    !state.places.includes(settings.folder)
      ? ['Reconnect this folder for Review logs. Saved files stay in place.']
      : []),
    ...(review.affected !== undefined || settings.days < old.days
      ? ['Closed recordings eligible for age cleanup now · ' + String(review.affected ?? 0) + '.']
      : []),
    'Cleanup runs while active and on the next start. Reports stay until removed.',
    ...(change === 'preferences'
      ? []
      : [
          'Includes warnings, errors and fatal failures across projects under this operator home.',
          change === 'start'
            ? 'This CLI and new commands, including scripts, participate. Other running commands stay unchanged.'
            : 'New settings apply to future commands. A new folder or deadline ends the old recording. Other commands can lose unsaved events.',
          'Logs are local plaintext. Choose a folder without sync. Nothing is sent to support.',
        ]),
    ...(settings.folder !== old.folder ? ['Existing logs stay where they are.'] : []),
    ...(previous === undefined
      ? []
      : [
          'Previous recording in this CLI',
          resultSummary(previous),
          previous.pending === 0
            ? 'No pending events. The previous recording could not be marked closed. Its end may remain unconfirmed.'
            : 'The old folder could not be written. Discard ' +
              String(previous.pending) +
              ' pending events there. Some may have reached disk.',
        ]),
  ];
}
export function listing(items: Reply<'incidents'>) {
  const parsed = items.lines.map((text) => readDiagnosticLine(text));
  const records: DiagnosticRecord[] = [];
  for (const r of parsed) {
    if (!r) throw new DiagnosticIssue('corrupt');
    records.push(r);
  }
  const latest = items.latest === null ? undefined : readDiagnosticLine(items.latest);
  return { records, latest };
}
export function incidentRow(r: DiagnosticRecord, id: string, label?: string): PopupListRow {
  const [severity, component, operation, description] = DIAGNOSTIC_SITES[r.site];
  return {
    id,
    label: label ?? '#' + String(r.order) + ' · ' + component + ' · ' + operation,
    detail: severity + ' · ' + r.utc.slice(11, 19) + ' UTC',
    effect: description + ' Delivery ' + deliveryWord(r.delivery) + '.',
    enterVerb: 'inspect',
  };
}
