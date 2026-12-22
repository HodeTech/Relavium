import { historyFailure, historyRefreshed } from './history-observer.js';
import {
  CHAT_HISTORY_SELECTION_LIMIT,
  HistoryArchiveError,
  SessionNameSearchLimitError,
  type ChatHistoryAction,
  type ChatHistoryCursor,
  type ChatHistoryPage,
  type ChatHistoryReview,
  type ChatHistoryRow,
} from '@relavium/db';
import { chatNameQuery } from '@relavium/shared';

import { tryCall } from '../process/attempt.js';
import { flowLine } from '../render/tui/flow-text.js';
import {
  chatReceipt,
  confirmChats,
  historyList,
  exactIdentity,
  unsettledSelection,
  HISTORY,
  type HistoryKind,
  PAGE_SIZE,
  reviewChats,
  selectionActions,
} from './chat-history-view.js';
import type { PopupContent, PopupListRow } from './frame-model.js';
import type { HistoryMaintenancePort } from './operator-settings-port.js';
import type { PopupContext } from './popup-host.js';
import type { PopupControl, PopupStep } from './popup-reducer.js';
import { macrotask, startPopupWork, type PopupWorkOwner } from './popup-work.js';

const LIST = 0;
const ACTIONS = 1;
const FILTER = 2;
const CHANGE = 3;
const MOVE = 4;
const RESTORE = 5;
const reading: PopupContent = { kind: 'loading', what: 'Reading history' };
const reread: PopupControl = { key: 'r', verb: 'Reread history', firstPressOnly: true };
const startOver: PopupControl = { key: 'r', verb: 'Start over', firstPressOnly: true };
const reviewAgain: PopupControl = { key: 'v', verb: 'Review again', firstPressOnly: true };
const search: PopupControl = { key: '/', verb: 'search', firstPressOnly: true };
const actions: PopupControl = { key: 'a', verb: 'actions', firstPressOnly: true };
const reviewStep = (verb: string): PopupStep => ({
  name: 'Review',
  content: reading,
  back: LIST,
  holds: 'chord',
  chordOnDemand: true,
  chord: { verb, deny: 'Keep', disarmOnResize: true },
  closeGivesWay: true,
});

function problem(cause: unknown, count = 0): PopupContent {
  const code = cause instanceof HistoryArchiveError ? cause.code : 'storage';
  if (code === 'release_unverified')
    return {
      kind: 'error',
      what: 'History unchanged. A history lock may still be held.',
      next: 'Close and restart Relavium before changing history.',
    };
  if (code === 'busy')
    return {
      kind: 'error',
      what: 'History is busy. Nothing changed.',
      next: count
        ? String(count) + ' selected. Wait a moment, then review again.'
        : 'Wait a moment, then reread history.',
    };
  if (code === 'unsettled')
    return {
      kind: 'error',
      what: 'History kept. Completion or costs could not be verified.',
      next: 'Check pending work and costs. Reread or select other items.',
    };
  if (code === 'limit')
    return {
      kind: 'error',
      what: 'Too many items for a complete review.',
      next: 'Reread history and choose a smaller group.',
    };
  if (code === 'changed')
    return {
      kind: 'error',
      what: count
        ? 'History changed. Nothing applied.'
        : 'History changed or no eligible items remain.',
      next: count
        ? String(count) + ' selected. Review again or start over.'
        : 'Reread history and review a new selection.',
    };
  return {
    kind: 'error',
    what: 'Local history could not be verified.',
    next:
      count > 1
        ? 'Check storage or try a smaller group.'
        : 'Check local storage and reread history before making changes.',
  };
}

// A display reference never decides ownership. Refuse an ambiguous page or
// review even when the underlying identifiers are different.
function requireDistinct(rows: readonly ChatHistoryRow[]): void {
  const refs = new Map<string, string>();
  for (const row of rows) {
    const ref = JSON.stringify([row.parentId, exactIdentity(row)]);
    const seen = refs.get(ref);
    if (seen !== undefined && seen !== row.id) throw new HistoryArchiveError('changed');
    refs.set(ref, row.id);
  }
}

interface Scope {
  readonly action: ChatHistoryAction;
  readonly query: string;
}

/** Only the guarded line holds a publishable operation. The list holds metadata,
 * never a stale capability to move or recover an earlier removal. */
export function openChatHistory(
  parent: PopupContext,
  port: HistoryMaintenancePort,
  admit: () => void,
  owner?: PopupWorkOwner,
  kind: HistoryKind = 'chats',
): void {
  const store = port[kind];
  if (!store || (kind === 'chats' && !port.chatsChanged)) return;
  const chats = store;
  const copy = HISTORY[kind];
  let actionTarget: ChatHistoryRow | undefined;
  let scope: Scope = { action: 'move', query: '' };
  let pendingScope: Scope | undefined;
  let data: ChatHistoryPage = { rows: [] };
  let cursors: readonly ChatHistoryCursor[] = [];
  const selected = new Map<string, ChatHistoryRow>();
  let reviewing: AbortController | undefined;
  let prepared: ChatHistoryReview | undefined;
  let retryAvailable = false;
  const view = () => ({ kind, ...scope, page: cursors.length + 1, data, selected });

  function resetSelection(): void {
    selected.clear();
    retryAvailable = false;
    actionTarget = undefined;
    pendingScope = undefined;
    cursors = [];
    data = { rows: [] };
    prepared = undefined;
  }

  function select(ctx: PopupContext, rows: readonly ChatHistoryRow[]): boolean {
    const added = rows.filter((row) => !row.blocked && !selected.has(row.id));
    if (selected.size + added.length > CHAT_HISTORY_SELECTION_LIMIT) {
      ctx.notify('Selection unchanged. Review a smaller group.');
      return false;
    }
    for (const row of added) selected.set(row.id, row);
    return true;
  }

  function showList(ctx: PopupContext): void {
    const controls: PopupControl[] = [
      ...(data.rows.some((row) => !row.blocked)
        ? [{ key: ' ', verb: 'select', firstPressOnly: true } as const]
        : []),
      actions,
      ...(kind === 'chats' ? [search] : []),
      reread,
    ];
    if (data.next) controls.push({ key: 'n', verb: 'older', firstPressOnly: true });
    if (cursors.length) controls.push({ key: 'b', verb: 'newer', firstPressOnly: true });
    ctx.setContent(LIST, historyList(view()), controls, selected.size ? 'review selected' : false);
  }

  function fail(ctx: PopupContext, cause: unknown, count = 0): void {
    resetSelection();
    if (cause instanceof SessionNameSearchLimitError) {
      ctx.setContent(
        LIST,
        {
          kind: 'error',
          what: 'Too many matching chat names.',
          next: 'Press / to refine or clear the search.',
        },
        [search],
        false,
      );
      ctx.goToStep(LIST);
      return;
    }
    if (!ctx.signal.aborted) historyFailure(cause);
    const restart = cause instanceof HistoryArchiveError && cause.code === 'release_unverified';
    ctx.setContent(LIST, problem(cause, count), restart ? [] : [reread], false);
    ctx.goToStep(LIST);
  }

  function readPage(ctx: PopupContext, pages: readonly ChatHistoryCursor[], retry = false): void {
    ctx.setContent(LIST, reading, [], false);
    ctx.goToStep(LIST);
    startPopupWork(
      owner,
      async () => {
        await macrotask();
        if (ctx.signal.aborted) return;
        try {
          admit();
          port.refreshFromPeer?.();
          const cursor = pages.at(-1);
          const result = chats.list(scope.action, {
            limit: PAGE_SIZE,
            query: scope.query,
            ...(cursor ? { cursor } : {}),
          });
          if (retry && cursor && !result.rows.length) {
            readPage(ctx, [], true);
            return;
          }
          if (
            (cursor && !result.rows.length) ||
            result.rows.some((row) => {
              const saved = selected.get(row.id);
              return saved && (row.blocked || row.revision !== saved.revision);
            })
          )
            throw new HistoryArchiveError('changed');
          requireDistinct([...selected.values(), ...result.rows]);
          data = result;
          cursors = pages;
          showList(ctx);
          if (retry) review(ctx, [...selected.values()]);
        } catch (cause) {
          fail(ctx, cause);
        }
      },
      (cause) => fail(ctx, cause),
    );
  }

  function changeScope(ctx: PopupContext, next: Scope): void {
    if (next.action === scope.action && next.query === scope.query) {
      ctx.goToStep(LIST);
      return;
    }
    if (selected.size) {
      pendingScope = next;
      ctx.setContent(
        CHANGE,
        {
          kind: 'list',
          lead: 'Changing the view clears ' + String(selected.size) + ' selected. Continue?',
          focusRow: 'keep',
          rows: [
            { id: 'keep', label: 'Keep selection and current view' },
            { id: 'clear', label: 'Clear selection and change view' },
          ],
        },
        [],
        'choose',
      );
      ctx.goToStep(CHANGE);
      return;
    }
    scope = next;
    readPage(ctx, []);
  }

  function filter(ctx: PopupContext): void {
    ctx.setContent(
      FILTER,
      { kind: 'report', lines: ['Search titles in this folder. Leave blank to show all.'] },
      [],
      'search',
      { value: scope.query },
    );
    ctx.goToStep(FILTER);
  }

  function review(ctx: PopupContext, selection: 'all' | readonly ChatHistoryRow[]): void {
    const step = scope.action === 'move' ? MOVE : RESTORE;
    reviewing = new AbortController();
    const signal = AbortSignal.any([ctx.signal, reviewing.signal]);
    ctx.setContent(step, { kind: 'loading', what: 'Checking eligible ' + copy.plural }, [], false);
    ctx.goToStep(step);
    const preparationFailed = (cause: unknown) => {
      if (signal.aborted) return;
      if (
        selection !== 'all' &&
        cause instanceof HistoryArchiveError &&
        cause.code === 'unsettled' &&
        cause.unsettledPositions.length
      ) {
        const kept = cause.unsettledPositions.flatMap((index) => selection[index] ?? []);
        if (kept.length) {
          for (const row of kept) selected.delete(row.id);
          ctx.goToStep(LIST);
          ctx.setContent(LIST, unsettledSelection(kept, selected.size), [reread], false);
          return;
        }
      }
      fail(ctx, cause);
    };
    startPopupWork(
      owner,
      async () => {
        await macrotask();
        if (signal.aborted) return;
        try {
          admit();
          const result = await chats.prepare(scope.action, selection, signal);
          if (signal.aborted || ctx.stepIndex() !== step) return;
          admit();
          requireDistinct(result.rows);
          if (selection === 'all') {
            selected.clear();
            for (const row of result.rows) selected.set(row.id, row);
            showList(ctx);
          }
          prepared = result;
          ctx.setContent(
            step,
            reviewChats(
              scope.action,
              result,
              port.projectRoot,
              port.database,
              selection === 'all',
              kind,
            ),
            [],
            scope.action === 'move' ? 'confirm move' : 'confirm restore',
          );
        } catch (cause) {
          preparationFailed(cause);
        }
      },
      (cause) => {
        if (!signal.aborted) fail(ctx, cause);
      },
    );
  }

  function publish(ctx: PopupContext): void {
    const review = prepared;
    const { action } = scope;
    if (!review || ctx.stepIndex() !== (action === 'move' ? MOVE : RESTORE)) return;
    prepared = undefined;
    ctx.setContent(
      LIST,
      { kind: 'loading', what: (action === 'move' ? 'Moving ' : 'Restoring ') + copy.plural },
      [],
      false,
    );
    ctx.goToStep(LIST);
    ctx.setContent(action === 'move' ? MOVE : RESTORE, reading, [], false);
    startPopupWork(
      owner,
      async () => {
        await macrotask();
        if (ctx.signal.aborted) return;
        const committed = tryCall(() => {
          admit();
          return review.publish();
        });
        if (!committed.ok) {
          const { cause } = committed;
          if (
            cause instanceof HistoryArchiveError &&
            (cause.code === 'busy' || cause.code === 'changed')
          ) {
            if (!ctx.signal.aborted) historyFailure(cause);
            // Keep inert identities only. Even "all" becomes the exact reviewed
            // rows, with fresh eligibility checks and a new confirmation.
            selected.clear();
            for (const row of review.rows) selected.set(row.id, row);
            retryAvailable = true;
            ctx.setContent(LIST, problem(cause, selected.size), [reviewAgain, startOver], false);
          } else fail(ctx, cause, review.rows.length);
          return;
        }
        resetSelection();
        // A refresh failure cannot turn a committed operation into an invitation to retry.
        const { count, connectionVerified } = committed.value;
        // A verified lock release permits navigation. Reread returns to saved chats
        // even after a restore. The Deleted view is always explicit.
        scope = { action: 'move', query: '' };
        const invalidated = tryCall(() => {
          const ids = review.rows.map((row) => row.id);
          if (kind === 'chats') port.chatsChanged?.(action, ids);
          if (kind === 'workflows') port.workflowsChanged?.(action, ids);
        });
        const refreshed = tryCall(() => port.changed());
        ctx.setContent(
          LIST,
          chatReceipt(
            action,
            review,
            count,
            port.projectRoot,
            historyRefreshed(connectionVerified && invalidated.ok && refreshed.ok),
            kind,
            committed.value.claimReleaseUnverified,
          ),
          committed.value.claimReleaseUnverified
            ? []
            : [{ key: 'd', verb: 'Open ' + copy.deleted, firstPressOnly: true }, reread],
          false,
        );
      },
      (cause) => fail(ctx, cause),
    );
  }

  function choose(ctx: PopupContext, id?: string): void {
    switch (id) {
      case 'review':
        if (selected.size) review(ctx, [...selected.values()]);
        else if (actionTarget && !actionTarget.blocked) review(ctx, [actionTarget]);
        return;
      case 'refresh':
        readPage(ctx, cursors);
        return;
      case 'all':
        if (!scope.query) review(ctx, 'all');
        return;
      case 'page':
        if (!select(ctx, data.rows)) return;
        showList(ctx);
        ctx.goToStep(LIST);
        return;
      case 'clear':
        selected.clear();
        showList(ctx);
        ctx.goToStep(LIST);
        return;
      case 'switch':
        changeScope(ctx, { action: scope.action === 'move' ? 'restore' : 'move', query: '' });
        return;
      case 'search':
        filter(ctx);
        return;
      case 'reset':
        changeScope(ctx, { ...scope, query: '' });
    }
  }

  const focused = (row?: PopupListRow) =>
    data.rows.find((_item, index) => String(index) === row?.id);
  function toggleSelected(ctx: PopupContext, row?: PopupListRow) {
    const target = focused(row);
    if (!target) return;
    if (target.blocked) {
      ctx.notify('Only settled ' + copy.plural + ' can be selected.');
      return;
    }
    if (!selected.delete(target.id) && !select(ctx, [target])) return;
    showList(ctx);
  }
  function reviewSelected(ctx: PopupContext, row?: PopupListRow) {
    if (retryAvailable) return;
    const target = focused(row);
    if (selected.size) review(ctx, [...selected.values()]);
    else if (target && !target.blocked) review(ctx, [target]);
  }
  function acceptSelection(ctx: PopupContext, step: number, review: ChatHistoryReview) {
    if (!ctx.reportRead()) {
      ctx.notify('Read every page before confirming.');
      return;
    }
    ctx.discardNotices();
    ctx.setContent(step, confirmChats(scope.action, review, port.projectRoot, kind), [], false);
    ctx.armReviewedChord();
  }
  const opened = parent.openChild(
    {
      id: kind === 'chats' ? 'chat-history' : kind + '-history',
      title: copy.title,
      origin: 'home',
      rail: 'path',
      steps: [
        {
          name: kind === 'chats' ? 'Chats' : 'Runs',
          content: reading,
          legendKeep: ['Enter', 'Space', 'a', 'd', 'v', 'r'],
        },
        { name: 'Actions', content: reading, back: LIST },
        {
          name: 'Search',
          content: reading,
          filter: true,
          textEntry: true,
          entryLabel: 'Title',
          entryDisplay: flowLine,
          back: LIST,
        },
        { name: 'Change view', content: reading, back: LIST },
        reviewStep('Move'),
        reviewStep('Restore'),
      ],
    },
    {
      control(ctx, key, row) {
        if (ctx.stepIndex() !== LIST) return;
        if (retryAvailable) {
          if (key === 'v') {
            retryAvailable = false;
            // Refresh the page behind the review too. Esc must not reveal
            // stale, unselected items moved by another terminal.
            readPage(ctx, cursors, true);
          } else if (key === 'r') {
            resetSelection();
            readPage(ctx, []);
          }
          return;
        }
        if (key === ' ') {
          toggleSelected(ctx, row);
        } else if (key === 'a') {
          actionTarget = focused(row);
          ctx.setContent(ACTIONS, selectionActions(view(), actionTarget), [], 'choose');
          ctx.goToStep(ACTIONS);
        } else if (key === '/') filter(ctx);
        else if (key === 'n' && data.next) readPage(ctx, [...cursors, data.next]);
        else if (key === 'b' && cursors.length) readPage(ctx, cursors.slice(0, -1));
        else if (key === 'r') readPage(ctx, cursors);
        else if (key === 'd') changeScope(ctx, { action: 'restore', query: '' });
      },
      enter(ctx, row, entry) {
        const step = ctx.stepIndex();
        if (step === LIST) {
          reviewSelected(ctx, row);
        } else if (step === ACTIONS) choose(ctx, row?.id);
        else if (step === FILTER && entry !== undefined) {
          if (chatNameQuery(entry) === undefined) {
            ctx.notify('Use a shorter, single-line search.');
            return;
          }
          changeScope(ctx, { ...scope, query: entry });
        } else if (step === CHANGE) {
          const next = pendingScope;
          pendingScope = undefined;
          if (row?.id === 'clear' && next) {
            selected.clear();
            changeScope(ctx, next);
          } else ctx.goToStep(LIST);
        } else if ((step === MOVE || step === RESTORE) && prepared) {
          acceptSelection(ctx, step, prepared);
        }
      },
      stepChanged(ctx, from) {
        if (from === MOVE || from === RESTORE) {
          reviewing?.abort();
          prepared = undefined;
          ctx.setContent(from, reading, [], false);
        }
        if (from === CHANGE) pendingScope = undefined;
      },
      chord: publish,
      chordRefused: (ctx) =>
        ctx.notify(
          kind === 'chats'
            ? 'Chats unchanged. Review again to confirm.'
            : 'History unchanged. Review again to confirm.',
        ),
      chordDenied: (ctx) =>
        ctx.notify(kind === 'chats' ? 'Chats unchanged.' : 'History unchanged.'),
    },
  );
  if (opened.opened) readPage(opened.context, []);
}
