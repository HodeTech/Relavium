import type {
  ChatHistoryAction,
  ChatHistoryPage,
  ChatHistoryReview,
  ChatHistoryRow,
} from '@relavium/db';

import { keyToken } from '../render/tui/legend.js';
import { chatReference, safeChatTitle } from '../chat/session-title.js';
import { flowLine } from '../render/tui/flow-text.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { wrapRows, type PopupContent, type PopupListRow } from './frame-model.js';
import { concisePath, pathLines } from './settings-path.js';

export const OPEN_DELETED = 'Open Deleted chats';
export const SELECT_ALL = 'Select all eligible chats in this folder';
export const PAGE_SIZE = 6;
const RETAINED = 'Chats stay on this device. No disk space is freed.';
const RECOVERY = 'Restore them from Deleted chats.';
const ACTIONS = { move: 'Move to Deleted chats', restore: 'Restore chats' };

export interface HistoryList {
  readonly action: ChatHistoryAction;
  readonly query: string;
  readonly page: number;
  readonly data: ChatHistoryPage;
  readonly selected: ReadonlyMap<string, ChatHistoryRow>;
}

function chats(count: number): string {
  return String(count) + (count === 1 ? ' chat' : ' chats');
}

function name(row: ChatHistoryRow): string {
  const title = safeChatTitle(row.title);
  return title ? title + (row.clipped ? '…' : '') : 'Untitled';
}

function agent(row: ChatHistoryRow): string {
  return clipLine(flowLine(row.agentSlug), 23) || 'Unknown agent';
}

function date(row: ChatHistoryRow): string {
  const stamp = new Date(row.updatedAt);
  return Number.isFinite(stamp.getTime()) ? stamp.toISOString().slice(0, 10) : 'Date unknown';
}

function identity(row: ChatHistoryRow): string {
  return '#' + chatReference(row.id);
}

export function historyList({ action, query, page, data, selected }: HistoryList): PopupContent {
  const label = action === 'move' ? 'Saved chats' : 'Deleted chats';
  const scope = label + ' · This folder · ' + String(selected.size) + ' selected';
  const navigation = [
    'Page ' + String(page),
    ...(page > 1 ? ['b newer'] : []),
    ...(data.next ? ['n older'] : []),
    '/ search',
    'a actions',
    ...(query ? ['Filter “' + clipLine(flowLine(query), 32) + '”'] : []),
  ].join(' · ');
  if (!data.rows.length) {
    return {
      kind: 'report',
      lines: [
        scope,
        ...(query
          ? ['No matching titles. Use / to change the filter.']
          : [action === 'move' ? 'No saved chats here.' : 'No deleted chats here.']),
        'Press ' +
          keyToken('a') +
          ' for actions, including ' +
          (action === 'move' ? OPEN_DELETED : 'Open saved chats') +
          '.',
      ],
    };
  }
  return {
    kind: 'list',
    lead: scope + ' · ' + navigation,
    rows: data.rows.map((row, index): PopupListRow => {
      const blocked =
        row.blocked === 'inUse'
          ? 'In use · kept'
          : row.blocked === 'unsettled'
            ? 'Unsettled · kept'
            : undefined;
      return {
        id: String(index),
        label:
          (blocked ? '    ' : selected.has(row.id) ? '[x] ' : '[ ] ') +
          identity(row) +
          '  ' +
          name(row),
        tag: blocked ?? date(row),
        effect: agent(row) + ' · ' + date(row) + (blocked ? ' · ' + blocked : ''),
        enterVerb: selected.size ? 'review selected' : blocked ? false : 'review this chat',
      };
    }),
  };
}

export function selectionActions({ action, data, selected, query }: HistoryList): PopupContent {
  return {
    kind: 'list',
    lead: String(selected.size) + ' selected · This folder',
    focusRow: 'switch',
    rows: [
      { id: 'switch', label: action === 'move' ? OPEN_DELETED : 'Open saved chats' },
      { id: 'search', label: 'Search titles' },
      ...(query ? [{ id: 'reset', label: 'Clear filter' }] : []),
      ...(data.rows.some((row) => !row.blocked)
        ? [{ id: 'page', label: 'Select this page', detail: 'Eligible chats only' }]
        : []),
      ...(!query && data.rows.length
        ? [
            {
              id: 'all',
              label: SELECT_ALL,
              effect: 'Review every eligible chat across all pages before confirming.',
            },
          ]
        : []),
      ...(selected.size ? [{ id: 'clear', label: 'Clear selection' }] : []),
    ],
  };
}

function excluded(review: ChatHistoryReview): string {
  if (review.selectedOnly) return 'Only the selected chats change. Other chats stay as they are.';
  return (
    'Kept · ' +
    String(review.excluded.inUse) +
    ' in use · ' +
    String(review.excluded.unsettled) +
    ' unsettled'
  );
}

export function reviewChats(
  action: ChatHistoryAction,
  review: ChatHistoryReview,
  project: string,
  database: string,
  all: boolean,
): PopupContent {
  return {
    kind: 'report',
    page: true,
    lines: [
      ACTIONS[action],
      (all ? 'All eligible · ' : 'Selected · ') + chats(review.rows.length) + ' · 0 runs affected',
      excluded(review),
      RETAINED,
      action === 'move'
        ? 'Hidden from Resume. ' + RECOVERY
        : 'Return to Resume without opening a chat.',
      'Project',
      ...pathLines(project),
      ...review.rows.flatMap((row) => [
        identity(row) + '  ' + agent(row) + ' · ' + date(row),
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
): PopupContent {
  const [first, second] = review.rows;
  return {
    kind: 'report',
    lines: [
      action === 'move'
        ? 'Move ' + chats(review.rows.length) + ' to Deleted chats?'
        : 'Restore ' + chats(review.rows.length) + '?',
      'This folder · ' + concisePath(project, 48),
      ...(first ? [identity(first) + '  ' + clipLine(name(first), 45)] : []),
      ...(second ? [identity(second) + '  ' + clipLine(name(second), 45)] : []),
      ...(review.rows.length > 2
        ? ['Plus ' + chats(review.rows.length - 2) + ' from the reviewed list.']
        : []),
      '0 runs affected',
      excluded(review),
      RETAINED,
      action === 'move' ? RECOVERY : 'No chat opens automatically.',
    ],
  };
}

export function chatReceipt(
  action: ChatHistoryAction,
  review: ChatHistoryReview,
  count: number,
  project: string,
  refreshed: boolean,
): PopupContent {
  return {
    kind: 'report',
    page: true,
    lines: [
      action === 'move'
        ? 'Moved ' + chats(count) + ' to Deleted chats.'
        : 'Restored ' + chats(count) + '.',
      ...(!refreshed
        ? [
            'Saved, but local history could not be rechecked.',
            'Reread history or reopen Relavium. Do not repeat the change.',
          ]
        : []),
      '0 runs affected',
      excluded(review),
      RETAINED,
      action === 'move' ? RECOVERY : 'No chat was opened.',
      'Project',
      ...pathLines(project),
    ],
  };
}
