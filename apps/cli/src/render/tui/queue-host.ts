import type { SubmittedNoteSource } from '../../notes/quote-sources.js';
import {
  buildOutbound,
  mentionMarker,
  refreshAttachments,
  restoreQueuedAttachments,
  withSubmittedFileTouches,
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

export interface QueuedTurnAdmission {
  readonly signal: AbortSignal;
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

export function releaseQueuedDraft(args: {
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
  const item = release.message;
  const claimedByCaller = (): boolean => store.getSnapshot().queue.release === release;
  const scope = new AbortController();
  const stopWatching = store.subscribe(() => {
    if (!claimedByCaller()) scope.abort();
  });

  const deliver = async (): Promise<void> => {
    const attachments =
      item.attachments.length === 0
        ? []
        : await refreshAttachments(
            restoreQueuedAttachments(item.attachments),
            args.reader,
            () => claimedByCaller() && args.canRelease(),
          );
    if (!claimedByCaller()) return;
    if (attachments === undefined || !args.canRelease()) {
      store.updateQueue((queue) => completeQueued(queue, item, false));
      if (attachments === undefined) store.note(QUEUE_FILE_REFUSED);
      return;
    }
    const { message, display, consumed } = buildOutbound(item.text, attachments);
    const source: SubmittedNoteSource | undefined = item.noteEligible
      ? {
          text: item.text,
          fileMarkers: item.attachments.flatMap((attachment) =>
            attachment.kind === 'file' ? [mentionMarker(attachment.path)] : [],
          ),
        }
      : undefined;
    await args.submit(message, display, withSubmittedFileTouches(source, consumed), {
      signal: scope.signal,
      commit: () => {
        if (!claimedByCaller() || !args.canCommit()) return false;
        stopWatching();
        store.updateQueue((queue) => completeQueued(queue, item, true));
        args.recordHistory(item.text);
        return true;
      },
    });
  };
  void deliver()
    .finally(() => {
      stopWatching();
      scope.abort();
      if (claimedByCaller()) {
        store.updateQueue((queue) => completeQueued(queue, item, false));
      }
    })
    .catch(args.onError);
  return true;
}
