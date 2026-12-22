import type { ChatHistoryReview, ChatHistoryRow } from '@relavium/db';
import { describe, expect, it, vi } from 'vitest';
import {
  chatReceipt,
  confirmChats,
  exactIdentity,
  historyList,
  reviewChats,
  selectionActions,
  unsettledSelection,
  type HistoryList,
} from './chat-history-view.js';
import type { PopupContent } from './frame-model.js';

const row: ChatHistoryRow = {
  id: '12345678-1234-1234-1234-123456789abc',
  agentSlug: 'review',
  title: 'Check labels',
  clipped: false,
  updatedAt: Date.UTC(2026, 11, 3),
  revision: 'one',
};

function report(content: PopupContent) {
  if (content.kind !== 'report') throw new Error('Expected report');
  return content.lines.join('\n');
}

describe('history selections', () => {
  it('explains a held run and keeps the exact identity separate from its display prefix', () => {
    const run: ChatHistoryRow = {
      ...row,
      kind: 'workflow',
      blocked: 'unsettled',
      unverified: 'terminal',
    };
    const list: HistoryList = {
      kind: 'workflows',
      page: 1,
      action: 'move',
      selected: new Map(),
      query: '',
      data: { rows: [run] },
    };
    const content = historyList(list);
    if (content.kind !== 'list') throw new Error('Expected run list');
    expect(content.rows[0]?.enterVerb).toBe(false);
    expect(content.rows[0]?.effect).toContain('Run completion could not be verified.');
    expect(content.rows[0]?.effectDetails).toContain('Run ' + row.id);
    expect(exactIdentity(run)).toBe('#' + run.id);
    expect(exactIdentity({ ...run, id: 'private legacy value' })).not.toContain('private');
    expect(selectionActions(list, run)).toMatchObject({ focusRow: 'switch' });
    const held = report(unsettledSelection([run], 2));
    expect(held).toContain('Kept 1 · 2 still selected.');
    expect(held).toContain(row.id);
  });

  it('does not offer a folder-wide action on filtered chats', () => {
    const list: HistoryList = {
      kind: 'chats',
      page: 1,
      action: 'restore',
      selected: new Map(),
      query: 'labels',
      data: { rows: [row] },
    };
    const actions = selectionActions(list, row);
    if (actions.kind !== 'list') throw new Error('Expected actions');
    expect(actions.focusRow).toBe('review');
    const ids = actions.rows.map((item) => item.id);
    expect(ids).toContain('reset');
    expect(ids).not.toContain('all');
    expect(report(historyList({ ...list, data: { rows: [] } }))).toContain('No matching titles.');
  });

  it('discloses retention through review, confirmation and a receipt even when refresh failed', () => {
    const publish = vi.fn(() => ({ count: 3, connectionVerified: false }));
    const review: ChatHistoryReview = {
      rows: ['one', 'two', 'three'].map((activityId) => ({
        ...row,
        activityId,
        kind: 'worker',
        parentId: 'parent',
        id: activityId,
      })),
      excluded: { inUse: 2, unsettled: 1 },
      publish,
    };
    const before = report(reviewChats('move', review, 'project', 'database', true, 'activity'));
    const confirm = report(confirmChats('move', review, 'project', 'activity'));
    const after = report(chatReceipt('move', review, 3, 'project', false, 'activity'));
    for (const text of [before, confirm, after]) {
      expect(text).toContain('Kept · 2 in use · 1 unsettled');
      expect(text).toContain('Keep 32 summaries per chat');
    }
    expect(before).toContain('Restore the parent chat first');
    expect(confirm).toContain('Plus 1 summary from the reviewed list.');
    expect(after).toContain('Moved 3 summaries to Deleted summaries.');
    expect(after).toContain('Do not repeat the change.');
    const uncertain = report(chatReceipt('move', review, 3, 'project', false, 'activity', true));
    expect(uncertain).toContain('a history lock may still be held');
    expect(uncertain).toContain('Reopen Relavium. Do not repeat the change.');
    expect(publish).not.toHaveBeenCalled();
  });
});
