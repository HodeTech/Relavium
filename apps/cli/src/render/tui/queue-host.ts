import type { SubmittedNoteSource } from '../../notes/quote-sources.js';
import {
  buildOutbound,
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

export function queueDraft(
  store: ChatStoreController,
  text: string,
  attachments: readonly PendingAttachment[],
  noteEligible: boolean,
  reviewerEligible?: false,
): boolean {
  store.noteClaimedEnter();
  const before = store.getSnapshot().queue;
  const next = enqueueDraft(before, text, attachments, noteEligible, reviewerEligible);
  if (typeof next === 'string') {
    store.note(QUEUE_NOTICE[next]);
    return false;
  }
  if (next === before) return false;
  store.updateQueue(() => next);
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
