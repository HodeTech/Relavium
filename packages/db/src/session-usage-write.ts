import type { Db, TxDb } from './client.js';
import { withBusyRetry } from './retry.js';
import {
  maintainSession,
  protectSelectionWrite,
  type settleSelectedAttempt,
} from './model-selection-store.js';
import {
  SessionUsageError,
  latchEntryTaint,
  acknowledgeFinalRevision,
} from './session-usage-revision.js';
export { SessionUsageError, validateUsageRevision } from './session-usage-revision.js';

/** Convert only our migration-owned fixed overflow marker, retaining the native cause. */
function isRevisionExhaustion(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    if (current.message === 'session_usage_revision_exhausted') return true;
    current = current.cause;
  }
  return false;
}

/**
 * The single OUTER transaction for session business writes. Private to this package: callers name
 * every old/new owner before writing, then use only `tx`. Busy retry repeats the entire rolled-back
 * operation. A nested savepoint cannot make a pending marker durable before the method returns.
 */
export function withSessionUsageWrite<T>(
  db: Db,
  sessionIds: readonly string[],
  body: (tx: TxDb) => T,
  selection?: number | typeof settleSelectedAttempt | typeof maintainSession,
  publishFresh?: (tx: TxDb) => void,
  admission: 'ordinary' | 'optional' | { beforeMaintenance(): void } = 'ordinary',
): T {
  if (db.$client.inTransaction) throw new SessionUsageError('transaction_active');
  const owners = [...new Set(sessionIds)];
  try {
    const attempt = () =>
      db.transaction(
        (tx) => {
          if (selection !== undefined && selection !== maintainSession && owners.length !== 1)
            throw new SessionUsageError('receipt_invalid');
          // Compare the reviewed revision after BEGIN IMMEDIATE, before even
          // the model guards or taint latch can increment total_changes().
          if (typeof admission === 'object') {
            if (selection !== maintainSession) throw new SessionUsageError('receipt_invalid');
            admission.beforeMaintenance();
          }
          const result = guardOwners(tx, owners, body, selection);
          publishFresh?.(tx);
          return result;
        },
        { behavior: 'immediate' },
      );
    if (admission !== 'ordinary') {
      // Neither title generation nor a one-shot history review may wait or retry.
      if (db.$client.pragma('busy_timeout', { simple: true }) !== 0)
        throw new SessionUsageError('receipt_invalid');
      return attempt();
    }
    return withBusyRetry(attempt);
  } catch (error) {
    if (isRevisionExhaustion(error))
      throw new SessionUsageError('revision_exhausted', { cause: error });
    throw error;
  }
}

/** Never use for transcript, dispatch or model writes. */
export function withSessionMaintenance<T>(
  db: Db,
  sessionIds: readonly string[],
  body: (tx: TxDb) => T,
  beforeMaintenance?: () => void,
): T {
  return withSessionUsageWrite(
    db,
    sessionIds,
    body,
    maintainSession,
    undefined,
    beforeMaintenance ? { beforeMaintenance } : 'ordinary',
  );
}

function guardOwners<T>(
  tx: TxDb,
  owners: readonly string[],
  body: (tx: TxDb) => T,
  selection?: number | typeof settleSelectedAttempt | typeof maintainSession,
): T {
  // Resolve every protected owner in this transaction. Only archive and
  // accounting writers may operate without a caller's model revision.
  const guards =
    selection === undefined ? [] : owners.map((id) => protectSelectionWrite(tx, id, selection));
  for (const owner of owners) latchEntryTaint(tx, owner);
  const result = body(tx);
  for (const owner of owners) acknowledgeFinalRevision(tx, owner);
  for (const close of guards) close?.();
  return result;
}

/** For one group inside the outer archive transaction. Each owner occurs exactly once. */
export function maintainArchiveBatch<T>(tx: TxDb, owners: readonly string[], body: () => T): T {
  return guardOwners(tx, owners, body, maintainSession);
}
