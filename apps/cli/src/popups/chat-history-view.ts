import type {
  ChatHistoryAction,
  ChatHistoryPage,
  ChatHistoryReview,
  ChatHistoryRow,
} from '@relavium/db';

import { keyToken } from '../render/tui/legend.js';
import { shortId, formatDateTime } from '../render/notation.js';
import { activityReference, chatReference, safeChatTitle } from '../chat/session-title.js';
import { flowLine } from '../render/tui/flow-text.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { wrapRows, type PopupContent, type PopupListRow } from './frame-model.js';
import { concisePath, pathLines } from './settings-path.js';

export type HistoryKind = 'chats' | 'workflows' | 'activity';
export const PAGE_SIZE = 6;
export const HISTORY = {
  chats: {
    title: 'Chat history',
    item: 'chat',
    plural: 'chats',
    saved: 'Saved chats',
    deleted: 'Deleted chats',
    impact: '0 runs affected',
    retained: 'Chats stay on this device. No disk space is freed.',
    move: 'Hidden from Resume.',
    restore: 'Return to Resume without opening a chat.',
  },
  workflows: {
    title: 'Workflow runs',
    item: 'workflow run',
    plural: 'workflow runs',
    saved: 'Workflow runs',
    deleted: 'Deleted workflow runs',
    impact: 'Chats and agent activity stay unchanged.',
    retained: 'Runs and pins stay on disk. No disk space is freed.',
    move: 'Hidden from History, run details and pins.',
    restore: 'Return to History. No workflow restarts.',
  },
  activity: {
    title: 'Agent & inline runs',
    item: 'summary',
    plural: 'summaries',
    saved: 'Agent & inline runs',
    deleted: 'Deleted summaries',
    impact: 'Only Activity changes. Chats and run records stay.',
    retained: 'Keep 32 summaries per chat, including deleted ones.',
    move: 'Hidden from Activity. Older summaries can expire.',
    restore: 'Return to Activity. No work restarts.',
  },
} as const;

export interface HistoryList {
  readonly kind: HistoryKind;
  readonly action: ChatHistoryAction;
  readonly query: string;
  readonly page: number;
  readonly data: ChatHistoryPage;
  readonly selected: ReadonlyMap<string, ChatHistoryRow>;
}

function countOf(kind: HistoryKind, count: number): string {
  const copy = HISTORY[kind];
  return String(count) + ' ' + (count === 1 ? copy.item : copy.plural);
}

function name(row: ChatHistoryRow): string {
  const title = safeChatTitle(row.title);
  if (title) return title + (row.clipped ? '…' : '');
  return 'Untitled';
}

function agent(row: ChatHistoryRow): string {
  const who = clipLine(flowLine(row.agentSlug), 23) || 'Unknown agent';
  return [
    who,
    ...(row.status ? [clipLine(flowLine(row.status), 18)] : []),
    ...(row.parentId ? ['Chat #' + chatReference(row.parentId)] : []),
  ].join(' · ');
}

function date(row: ChatHistoryRow): string {
  const stamp = new Date(row.startedAt ?? row.updatedAt);
  if (!Number.isFinite(stamp.getTime())) return 'Date unknown';
  return row.startedAt === undefined
    ? stamp.toISOString().slice(0, 10)
    : formatDateTime(stamp.toISOString());
}

function runIdentity(row: ChatHistoryRow): string | undefined {
  if (row.kind !== 'workflow') return;
  // Normal run IDs match the History tab. Keep the reference fallback
  // for private or arbitrary legacy values instead of showing a prefix.
  if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.id)) return row.id;
  if (/^[a-zA-Z0-9_-]{1,8}$/.test(row.id)) return safeChatTitle(row.id);
  return undefined;
}

export function exactIdentity(row: ChatHistoryRow): string {
  const run = runIdentity(row);
  return run ? '#' + run : identity(row);
}

function identity(row: ChatHistoryRow): string {
  const run = runIdentity(row);
  if (run) return '#' + shortId(run) + (run.length > 8 ? '…' + run.slice(-6) : '');
  if ((row.kind === 'worker' || row.kind === 'inline_workflow') && row.activityId)
    return '#' + activityReference(row.kind, row.activityId);
  return '#' + chatReference(row.id);
}

function receiptIdentity(row: ChatHistoryRow) {
  const parent = row.parentId ? ' · Chat #' + chatReference(row.parentId) : '';
  const ref = exactIdentity(row) + parent;
  return ref + '  ' + clipLine(name(row), 60 - ref.length);
}

export function unsettledSelection(
  rows: readonly ChatHistoryRow[],
  remaining: number,
): PopupContent {
  return {
    kind: 'report',
    page: true,
    lines: [
      'No changes. Completion or costs could not be verified.',
      'Kept ' + String(rows.length) + ' · ' + String(remaining) + ' still selected.',
      'Reread history and review the remaining selection.',
      ...rows.flatMap((row) => [
        identity(row) + '  ' + clipLine(name(row), 42),
        ...(runIdentity(row) && row.id.length > 8 ? [row.id] : []),
      ]),
    ],
  };
}

function holdReason(row: ChatHistoryRow, kind: HistoryKind) {
  if (row.blocked === 'inUse')
    return kind === 'workflows'
      ? 'Finish or release the run.'
      : 'Close the chat or finish its draft.';
  if (row.blocked !== 'unsettled') return;
  switch (row.unverified) {
    case 'summary':
      return 'Saved summary could not be verified.';
    case 'lineage':
      return 'Worker history has conflicting links.';
    case 'terminal':
      return 'Run completion could not be verified.';
    default:
      return 'Check pending costs or effects.';
  }
}

export function historyList({
  kind,
  action,
  query,
  page,
  data,
  selected,
}: HistoryList): PopupContent {
  const copy = HISTORY[kind];
  const label = action === 'move' ? copy.saved : copy.deleted;
  const scope =
    (label === copy.title ? 'This folder' : label) + ' · ' + String(selected.size) + ' selected';
  const navigation = [
    'Page ' + String(page),
    ...(page > 1 ? ['b newer'] : []),
    ...(data.next ? ['n older'] : []),
    ...(kind === 'chats' ? ['/ search'] : []),
    ...(query ? ['Filter “' + clipLine(flowLine(query), 32) + '”'] : []),
  ].join(' · ');
  if (!data.rows.length) {
    return {
      kind: 'report',
      lines: [
        scope,
        ...(query
          ? ['No matching titles. Use / to change the filter.']
          : ['No ' + label.toLowerCase() + ' here.']),
        'Press ' +
          keyToken('a') +
          ' for actions, including Open ' +
          (action === 'move' ? copy.deleted : copy.saved.toLowerCase()) +
          '.',
        ...(kind === 'activity'
          ? ['Restore a deleted or archived parent chat first.', copy.retained]
          : []),
      ],
    };
  }
  const refresh = ' Press ' + keyToken('r') + ' to refresh.';
  return {
    kind: 'list',
    lead: scope + ' · ' + navigation,
    rows: data.rows.map((row, index): PopupListRow => {
      const holdLabel = () => {
        if (row.blocked === 'inUse') return 'In use · kept';
        if (row.blocked === 'unsettled') {
          if (row.unverified) return 'Unverified · kept';
          return 'Unsettled · kept';
        }
        return undefined;
      };
      const blocked = holdLabel();
      const verb = action === 'move' ? 'move' : 'restore';
      const reason = holdReason(row, kind);
      const help = reason ? reason + refresh : undefined;
      const effectDetails: string[] = [];
      const run = runIdentity(row);
      if (run && run.length > 8) effectDetails.push('Run ' + run);
      if (blocked && row.startedAt !== undefined) {
        const parent = row.parentId ? 'Chat #' + chatReference(row.parentId) + ' · ' : '';
        effectDetails.push(parent + date(row));
      }
      const reviewVerb = (): string | false => {
        if (selected.size) return 'review ' + verb + ' (' + selected.size + ')';
        if (blocked) return false;
        return 'review ' + verb;
      };
      const selectionMark = () => {
        if (blocked) return '    ';
        if (selected.has(row.id)) return '[x] ';
        return '[ ] ';
      };
      return {
        id: String(index),
        label: selectionMark() + identity(row) + '  ' + name(row),
        tag: blocked ?? date(row),
        effectDetails,
        effect:
          help ??
          agent(row) +
            ' · ' +
            (action === 'move' ? 'Move to ' + copy.deleted : 'Restore from ' + copy.deleted),
        enterVerb: reviewVerb(),
      };
    }),
  };
}

export function selectionActions(
  { kind, action, data, selected, query }: HistoryList,
  target?: ChatHistoryRow,
): PopupContent {
  const copy = HISTORY[kind];
  const eligible = selected.size > 0 || (target !== undefined && !target.blocked);
  return {
    kind: 'list',
    lead: String(selected.size) + ' selected · This folder',
    focusRow: eligible ? 'review' : 'switch',
    rows: [
      ...(eligible
        ? [
            {
              id: 'review',
              label:
                (action === 'move' ? 'Review move to ' + copy.deleted : 'Review restore') +
                ' · ' +
                countOf(kind, selected.size || 1),
              detail: !selected.size && target ? identity(target) : '',
            },
          ]
        : []),
      {
        id: 'switch',
        label: action === 'move' ? 'Open ' + copy.deleted : 'Open ' + copy.saved.toLowerCase(),
      },
      ...(kind === 'chats' ? [{ id: 'search', label: 'Search titles' }] : []),
      ...(query ? [{ id: 'reset', label: 'Clear filter' }] : []),
      ...(data.rows.some((row) => !row.blocked)
        ? [{ id: 'page', label: 'Select this page', detail: 'Eligible ' + copy.plural + ' only' }]
        : []),
      ...(!query && data.rows.length
        ? [
            {
              id: 'all',
              label: 'Select all eligible ' + copy.plural + ' in this folder',
              effect: 'Review every eligible ' + copy.item + ' across all pages before confirming.',
            },
          ]
        : []),
      ...(selected.size ? [{ id: 'clear', label: 'Clear selection' }] : []),
      { id: 'refresh', label: 'Refresh history', detail: 'Check availability again' },
    ],
  };
}

function excluded(review: ChatHistoryReview, kind: HistoryKind): string {
  if (review.selectedOnly) return 'Only the selected ' + HISTORY[kind].plural + ' change.';
  return (
    'Kept · ' +
    String(review.excluded.inUse) +
    ' in use · ' +
    String(review.excluded.unsettled) +
    ' unsettled'
  );
}

function recovery(kind: HistoryKind): string {
  return 'Restore from ' + HISTORY[kind].deleted + '.';
}

export function reviewChats(
  action: ChatHistoryAction,
  review: ChatHistoryReview,
  project: string,
  database: string,
  all: boolean,
  kind: HistoryKind,
): PopupContent {
  const copy = HISTORY[kind];
  return {
    kind: 'report',
    page: true,
    lines: [
      action === 'move' ? 'Move to ' + copy.deleted : 'Restore ' + copy.plural,
      (all ? 'All eligible · ' : 'Selected · ') + countOf(kind, review.rows.length),
      copy.impact,
      excluded(review, kind),
      copy.retained,
      ...(action === 'move' ? [copy.move, recovery(kind)] : [copy.restore]),
      ...(kind === 'activity'
        ? ['Restore the parent chat first if it is deleted or archived.']
        : []),
      'Project',
      ...pathLines(project),
      ...review.rows.flatMap((row) => [
        ...wrapRows(identity(row) + '  ' + agent(row) + ' · ' + date(row), 62),
        ...(runIdentity(row) && row.id.length > 8 ? [row.id] : []),
        ...wrapRows(name(row), 60).map((line) => '  ' + line),
      ]),
      'Database',
      ...pathLines(database),
    ],
  };
}

export function confirmChats(
  action: ChatHistoryAction,
  review: ChatHistoryReview,
  project: string,
  kind: HistoryKind,
): PopupContent {
  const copy = HISTORY[kind];
  const [first, second] = review.rows;
  const reviewEffect = () => {
    if (action === 'move') return recovery(kind);
    if (kind === 'chats') return 'No chat opens automatically.';
    return copy.restore;
  };
  return {
    kind: 'report',
    lines: [
      action === 'move'
        ? 'Move ' + countOf(kind, review.rows.length) + ' to ' + copy.deleted + '?'
        : 'Restore ' + countOf(kind, review.rows.length) + '?',
      'This folder · ' + concisePath(project, 48),
      ...(first ? [receiptIdentity(first)] : []),
      ...(second ? [receiptIdentity(second)] : []),
      ...(review.rows.length > 2
        ? ['Plus ' + countOf(kind, review.rows.length - 2) + ' from the reviewed list.']
        : []),
      copy.impact,
      excluded(review, kind),
      copy.retained,
      reviewEffect(),
    ],
  };
}

export function chatReceipt(
  action: ChatHistoryAction,
  review: ChatHistoryReview,
  count: number,
  project: string,
  refreshed: boolean,
  kind: HistoryKind,
  claimReleaseUnverified = false,
): PopupContent {
  const copy = HISTORY[kind];
  const saveNotice = () => {
    if (claimReleaseUnverified)
      return [
        'Saved, but a history lock may still be held.',
        'Reopen Relavium. Do not repeat the change.',
      ];
    if (!refreshed)
      return [
        'Saved, but local history could not be rechecked.',
        'Reread history or reopen Relavium. Do not repeat the change.',
      ];
    return [];
  };
  const restoreEffect = () => {
    if (action === 'move') return recovery(kind);
    if (kind === 'chats') return 'No chat was opened.';
    return copy.restore;
  };
  return {
    kind: 'report',
    page: true,
    lines: [
      action === 'move'
        ? 'Moved ' + countOf(kind, count) + ' to ' + copy.deleted + '.'
        : 'Restored ' + countOf(kind, count) + '.',
      ...saveNotice(),
      copy.impact,
      excluded(review, kind),
      copy.retained,
      restoreEffect(),
      'Project',
      ...pathLines(project),
    ],
  };
}
