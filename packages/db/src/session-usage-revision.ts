import { RelaviumError } from '@relavium/shared';
import { eq } from 'drizzle-orm';
import type { TxDb } from './client.js';
import { agentSessions } from './schema.js';

/** Fixed, content-free failures of the session coverage foundation (ADR-0104). */
export class SessionUsageError extends RelaviumError {
  readonly code:
    | 'transaction_active'
    | 'history_invalid'
    | 'revision_exhausted'
    | 'not_fresh'
    | 'title_limit'
    | 'receipt_invalid';

  constructor(code: SessionUsageError['code'], options?: ErrorOptions) {
    super('session usage coverage operation refused', options);
    this.name = 'SessionUsageError';
    this.code = code;
  }
}

export function validateUsageRevision(revision: number, acknowledged: number): void {
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Number.isSafeInteger(acknowledged) ||
    acknowledged < 0 ||
    acknowledged > revision
  )
    throw new SessionUsageError('history_invalid');
}

/** Read ENTRY state before any business write; acknowledging never clears inherited uncertainty. */
export function latchEntryTaint(tx: TxDb, sessionId: string): void {
  const entry = tx
    .select({
      revision: agentSessions.usageMutationRevision,
      acknowledged: agentSessions.usageAckRevision,
    })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .get();
  if (entry === undefined) return; // generic/fresh INSERT is inside the same outer transaction
  validateUsageRevision(entry.revision, entry.acknowledged);
  if (entry.revision !== entry.acknowledged) {
    const latched = tx
      .update(agentSessions)
      .set({ usageUnverified: true })
      .where(eq(agentSessions.id, sessionId))
      .run();
    if (latched.changes !== 1) throw new SessionUsageError('history_invalid');
  }
}

export function acknowledgeFinalRevision(tx: TxDb, sessionId: string): void {
  const entry = tx
    .select({
      revision: agentSessions.usageMutationRevision,
      acknowledged: agentSessions.usageAckRevision,
    })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .get();
  if (entry === undefined) return; // an explicit parent deletion has no surviving coverage owner
  validateUsageRevision(entry.revision, entry.acknowledged);
  const acknowledged = tx
    .update(agentSessions)
    .set({ usageAckRevision: entry.revision })
    .where(eq(agentSessions.id, sessionId))
    .run();
  if (acknowledged.changes !== 1) throw new SessionUsageError('history_invalid');
}
