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
  claimQueued,
  completeQueued,
  EMPTY_QUEUE,
  enqueueDraft,
  pauseQueue,
  QUEUE_NOTICE,
  takeBackQueued,
  type QueuedMessage,
} from './type-ahead-queue.js';

export const QUEUE_FILE_REFUSED =
  'Could not recheck a queued file · take the message back to edit it';
const QUEUE_BATCH_FILE_REFUSED = 'Could not recheck a waiting file · take a message back to edit';
const QUEUE_SEND_PAUSED = 'Waiting messages paused · use Enter from an empty draft';

export interface QueuedTurnAdmission {
  readonly signal: AbortSignal;
  readonly noteSources: readonly SubmittedNoteSource[];
  readonly commit: () => boolean;
}

export function queueDraft(
  store: ChatStoreController,
  text: string,
  attachments: readonly PendingAttachment[],
  noteEligible: boolean,
): boolean {
  store.noteClaimedEnter();
  const before = store.getSnapshot().queue;
  const next = enqueueDraft(before, text, attachments, noteEligible);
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
  const before = store.getSnapshot().queue;
  const claimed = claimQueued(before, args.manual);
  const release = claimed.release;
  if (claimed === before || release === undefined) return false;
  if (args.manual) store.noteClaimedEnter();
  store.updateQueue(() => claimed);
  const claimedByCaller = (): boolean => store.getSnapshot().queue.release === release;
  const current = (): boolean => claimedByCaller() && args.canRelease();
  const scope = new AbortController();
  const stopWatching = store.subscribe(() => {
    if (!claimedByCaller()) scope.abort();
  });

  const deliver = async (): Promise<void> => {
    const prepared: Outbound[] = [];
    const noteSources: SubmittedNoteSource[] = [];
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
        store.updateQueue((queue) => completeQueued(queue, release, false));
        store.note(QUEUE_BATCH_FILE_REFUSED);
        return;
      }
      const outbound = buildOutbound(item.text, attachments);
      prepared.push(outbound);
      if (item.noteEligible) {
        noteSources.push({
          text: item.text,
          fileMarkers: outbound.consumed.flatMap((attachment) =>
            attachment.kind === 'file' ? [mentionMarker(attachment.path)] : [],
          ),
        });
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
        commit: () => {
          if (!claimedByCaller() || !args.canCommit()) return false;
          stopWatching();
          store.updateQueue((queue) => completeQueued(queue, release, true));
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
      if (claimedByCaller()) {
        store.updateQueue((queue) => completeQueued(queue, release, false));
        store.note(QUEUE_SEND_PAUSED);
      }
    })
    .catch(args.onError);
  return true;
}
