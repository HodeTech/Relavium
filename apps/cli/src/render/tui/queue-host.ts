import type { ReportsPort } from '../../popups/report-port.js';
import { skillInvocationFromLine } from '../../popups/skills-port.js';
import { isSlashCommandLine } from '../../commands/slash-line.js';
import type { SubmittedNoteSource } from '../../notes/quote-sources.js';
import {
  buildOutbound,
  instructionText,
  mentionMarker,
  refreshAttachments,
  restoreQueuedAttachments,
  withSubmittedFileTouches,
  type Outbound,
  type PendingAttachment,
} from './attachments.js';
import type { ChatStoreController } from './chat-store.js';
import type { MentionReader } from './mention.js';
import {
  beginQueuedTurn,
  claimQueued,
  EMPTY_QUEUE,
  enqueueDraft,
  finishQueuedTurn,
  pauseQueue,
  QUEUE_NOTICE,
  takeBackQueued,
  type QueuedMessage,
} from './type-ahead-queue.js';

export const QUEUE_FILE_REFUSED =
  'Could not recheck a queued file · take the message back to edit it';
const QUEUE_SEND_PAUSED = 'Send unconfirmed · review waiting messages';

export interface QueuedTurnAdmission {
  readonly manualInstruction?: boolean;
  readonly intentText?: string;
  readonly signal: AbortSignal;
  readonly noteSources: readonly SubmittedNoteSource[];
  /**
   * One entry per queued message released with the turn, in order: the message's source, or `undefined` for one that was not eligible typed
   * evidence. The reviewer reads this, not {@link noteSources}, because a message it must not be shown still ends the words before it.
   */
  readonly typedSources: readonly (SubmittedNoteSource | undefined)[];
  readonly begin: () => boolean;
  readonly commit: () => boolean;
  readonly refuse: (notice: string) => void;
}

/**
 * The host can be waiting for the turn slot after preflight (ADR-0233). A
 * later Enter must leave space for the earlier unsent draft. This is a
 * capacity reservation only. It is never visible to release or recall.
 */
const reservations = new WeakMap<ChatStoreController, QueuedMessage | 'editor'>();

export type BudgetRestorer = (() => void) & {
  readonly reserve?: (holdCommand?: boolean) => (admitted: boolean) => void;
};

// A late budget check can put an earlier draft behind a paused queue.
// Its only recall entry then belongs to the eventual confirmed release.
// Keep ordinary local commands on their synchronous history path.
export function recallAfterAdmission(
  restore: BudgetRestorer,
  reports: ReportsPort | undefined,
  line: string,
  remember: () => void,
): BudgetRestorer {
  const command = isSlashCommandLine(line.trim());
  if (
    !reports?.cost?.checkBudget ||
    (command && skillInvocationFromLine(line, reports.skills?.peek?.()) === undefined)
  ) {
    remember();
    return restore;
  }
  return Object.assign(() => restore(), {
    reserve: () => {
      const release = restore.reserve?.(command);
      let settled = false;
      return (admitted: boolean) => {
        if (settled) return;
        settled = true;
        release?.(admitted);
        if (admitted) remember();
      };
    },
  });
}

export function budgetRestorerFor(
  store: ChatStoreController,
  draft: {
    readonly text: string;
    readonly files: readonly PendingAttachment[];
    readonly noteEligible: boolean;
    readonly reviewerBulk: boolean;
    readonly busy: () => boolean;
    readonly restore: () => void;
    readonly clearUnchanged: () => void;
  },
): BudgetRestorer {
  const earlier = new Set(store.getSnapshot().queue.items);
  let reserved: QueuedMessage | 'editor' | undefined;
  const reserve = (holdCommand = false) => {
    const before = store.getSnapshot().queue;
    const accepted = enqueueDraft(
      before,
      draft.text,
      draft.files,
      draft.noteEligible,
      draft.reviewerBulk ? false : undefined,
    );
    if (typeof accepted !== 'string' && accepted !== before) reserved = accepted.items.at(-1);
    // Skill arguments cannot enter a plain-text queue. Keep those and
    // oversized drafts in the editor until admission.
    if (!reserved && (holdCommand || !isSlashCommandLine(draft.text.trim())) && !draft.busy()) {
      reserved = 'editor';
      draft.restore();
    }
    if (reserved) reservations.set(store, reserved);
    return (admitted: boolean) => {
      if (!reserved || reservations.get(store) !== reserved) return;
      reservations.delete(store);
      if (reserved === 'editor' && admitted) draft.clearUnchanged();
    };
  };
  const restore = () => {
    if (reserved === 'editor') return;
    const { items } = store.getSnapshot().queue;
    if (!draft.busy() && !items.some((item) => !earlier.has(item))) {
      draft.restore();
      return;
    }
    if (!reserved) {
      store.note('Message paused. Recall your earlier command with Up.');
      return;
    }
    const held = reserved;
    store.updateQueue((state) => {
      const next = state.items.slice();
      const firstNew = next.findIndex((item) => !earlier.has(item));
      next.splice(firstNew < 0 ? next.length : firstNew, 0, held);
      return pauseQueue({ ...state, items: next });
    });
    store.note('Message paused. Take it back from the queue to edit.');
  };
  return Object.assign(restore, { reserve });
}

export function queueDraft(
  store: ChatStoreController,
  text: string,
  attachments: readonly PendingAttachment[],
  noteEligible: boolean,
  reviewerEligible?: false,
): boolean {
  store.noteClaimedEnter();
  const before = store.getSnapshot().queue;
  const pending = reservations.get(store);
  if (pending === 'editor') {
    store.note(QUEUE_NOTICE['opening-turn']);
    return false;
  }
  const capacity = pending ? { ...before, items: [...before.items, pending] } : before;
  const next = enqueueDraft(capacity, text, attachments, noteEligible, reviewerEligible);
  if (typeof next === 'string') {
    store.note(QUEUE_NOTICE[next]);
    return false;
  }
  if (next === capacity) return false;
  store.updateQueue(() =>
    pending ? { ...next, items: next.items.filter((item) => item !== pending) } : next,
  );
  return true;
}

export function restoreQueuedDraft(store: ChatStoreController): QueuedMessage | undefined {
  const next = takeBackQueued(store.getSnapshot().queue);
  if (next === undefined) return undefined;
  store.updateQueue(() => next.state);
  return next.message;
}

export function discardQueuedDrafts(store: ChatStoreController): number {
  const count = store.getSnapshot().queue.items.length;
  store.updateQueue(() => EMPTY_QUEUE);
  return count;
}

export function discardedQueueNotice(count: number): string {
  return `${count} queued message${count === 1 ? '' : 's'} discarded`;
}

export function carryPausedQueue(from: ChatStoreController, to: ChatStoreController): number {
  const pending = from.getSnapshot().queue;
  if (pending.items.length === 0) return 0;
  to.updateQueue(() => pauseQueue(pending));
  return pending.items.length;
}

export function releaseQueuedDrafts(args: {
  readonly store: ChatStoreController;
  readonly reader: MentionReader | undefined;
  readonly manual: boolean;
  readonly canRelease: () => boolean;
  readonly canCommit: () => boolean;
  readonly recordHistory: (text: string) => void;
  readonly submit: (
    message: string,
    display: string,
    source: SubmittedNoteSource | undefined,
    admit: QueuedTurnAdmission,
  ) => Promise<void> | undefined;
  readonly onError: (cause: unknown) => void;
}): boolean {
  const { store } = args;
  if (!args.canRelease()) return false;
  const { state, queue: before } = store.getSnapshot();
  if (state.sessionTurnCap !== undefined) return false;
  const claimed = claimQueued(before, args.manual);
  const release = claimed.release;
  if (claimed === before || release === undefined) return false;
  if (args.manual) store.noteClaimedEnter();
  store.updateQueue(() => claimed);
  const claimedByCaller = (): boolean => store.getSnapshot().queue.release === release;
  const current = (): boolean => claimedByCaller() && args.canRelease();
  const opening = (): boolean => store.getSnapshot().queue.opening === release;
  const scope = new AbortController();
  const stopWatching = store.subscribe(() => {
    if (!claimedByCaller() && !opening()) scope.abort();
  });
  const refuse = (notice: string): void => {
    if (!claimedByCaller() && !opening()) return;
    store.updateQueue((queue) => finishQueuedTurn(queue, release, false));
    if (store.getSnapshot().state.sessionTurnCap === undefined) store.note(notice);
  };

  const deliver = async (): Promise<void> => {
    const prepared: Outbound[] = [];
    const noteSources: SubmittedNoteSource[] = [];
    const typedSources: (SubmittedNoteSource | undefined)[] = [];
    for (const item of release.messages) {
      if (!current()) return;
      const attachments =
        item.attachments.length === 0
          ? []
          : await refreshAttachments(
              restoreQueuedAttachments(item.attachments),
              args.reader,
              current,
            );
      if (!current()) return;
      if (attachments === undefined) {
        const waiting = store.getSnapshot().queue.items;
        const position =
          waiting.at(-1) === item ? 'the latest' : waiting[0] === item ? 'the first' : 'an earlier';
        refuse(`File check failed in ${position} waiting message · take back to edit`);
        return;
      }
      const outbound = buildOutbound(item.text, attachments);
      prepared.push(outbound);
      if (item.noteEligible) {
        const source: SubmittedNoteSource = {
          text: item.text,
          ...(item.reviewerEligible === false ? { reviewerEligible: item.reviewerEligible } : {}),
          fileMarkers: outbound.consumed.flatMap((attachment) =>
            attachment.kind === 'file' ? [mentionMarker(attachment.path)] : [],
          ),
        };
        noteSources.push(source);
        typedSources.push(source);
      } else {
        typedSources.push(undefined);
      }
    }
    const intentText = release.messages
      .map((item, index) => instructionText(item.text, prepared[index]?.consumed ?? []))
      .join('\n\n')
      .trim();
    await args.submit(
      prepared.map(({ message }) => message).join('\n\n'),
      prepared.map(({ display }) => display).join('\n\n'),
      withSubmittedFileTouches(
        undefined,
        prepared.flatMap(({ consumed }) => consumed),
      ),
      {
        signal: scope.signal,
        noteSources,
        typedSources,
        intentText,
        manualInstruction: args.manual && intentText.length > 0,
        refuse,
        begin: () => {
          if (!claimedByCaller() || !args.canCommit()) return false;
          store.updateQueue((queue) => beginQueuedTurn(queue, release));
          return opening();
        },
        commit: () => {
          if (!opening()) return false;
          stopWatching();
          store.updateQueue((queue) => finishQueuedTurn(queue, release, true));
          args.recordHistory(release.messages.map(({ text }) => text).join('\n\n'));
          return true;
        },
      },
    );
  };
  void Promise.resolve()
    .then(deliver)
    .finally(() => {
      stopWatching();
      scope.abort();
      refuse(QUEUE_SEND_PAUSED);
    })
    .catch(args.onError);
  return true;
}
