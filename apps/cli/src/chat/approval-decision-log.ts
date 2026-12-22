import { classified, incident } from '../diagnostics/source.js';
import { MAX_APPROVAL_DECISION_BATCH, type ApprovalDecisionStore } from '@relavium/db';
import type { ApprovalDecisionRecord } from '@relavium/shared';

import type { ApprovalDecisionLog } from './chat-mode.js';

export interface SessionApprovalDecisions extends ApprovalDecisionLog {
  recent(): ReturnType<ApprovalDecisionStore['recent']> & { readonly unavailable?: true };
  readonly dropped: number;
  close(): void;
}

/** Batches content-free records on the session's existing connection outside the approval path. */
export function batchApprovalDecisions(
  store: ApprovalDecisionStore,
  sessionId: string,
  turnIndex: () => number,
): SessionApprovalDecisions {
  let queue: ApprovalDecisionRecord[] = [];
  let timer: ReturnType<typeof setImmediate> | undefined;
  let dropped = 0;
  let pruneAtStart = true;
  let closed = false;

  const flush = (): void => {
    if (timer !== undefined) clearImmediate(timer);
    timer = undefined;
    const batch = queue;
    queue = [];
    if (pruneAtStart) {
      pruneAtStart = false;
      try {
        store.prune();
      } catch (cause) {
        classified('cleanup_failed', cause);
        // The next appending transaction can prune again.
      }
    }
    if (batch.length === 0) return;
    try {
      store.append(sessionId, batch);
    } catch (cause) {
      classified('persistence_failed', cause);
      dropped += batch.length;
    }
  };
  const schedule = (): void => {
    timer ??= setImmediate(flush).unref();
  };
  schedule();
  return {
    turnIndex,
    enqueue: (record) => {
      if (closed || queue.length >= MAX_APPROVAL_DECISION_BATCH) {
        incident('persistence_failed');
        dropped += 1;
        return;
      }
      queue.push(record);
      schedule();
    },
    recent: () => {
      try {
        return store.recent(sessionId);
      } catch {
        return { rows: [], total: 0, unavailable: true };
      }
    },
    get dropped() {
      return dropped;
    },
    close: () => {
      if (closed) return;
      closed = true;
      flush();
    },
  };
}
