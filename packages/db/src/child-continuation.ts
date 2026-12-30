import { and, eq, or } from 'drizzle-orm';
import type { TxDb } from './client.js';
import {
  agentSessions as roots,
  sessionChildContinuations as links,
  sessionChildren as children,
  sessionChildUsage as usage,
} from './schema.js';

/** First recovery profile. One known, directly owned producer with no
 * effects, no nested work, one paid assignment and no outstanding receipts.
 * A child already participating in a continuation cannot start another. */
export function childBoundary(tx: TxDb, sessionId: string, childRunId: string) {
  const consumed = tx
    .select({ id: links.nextChildRunId })
    .from(links)
    .where(or(eq(links.previousChildRunId, childRunId), eq(links.nextChildRunId, childRunId)))
    .get();
  if (consumed) return;
  const branch = tx
    .select({ id: children.childRunId })
    .from(children)
    .where(and(eq(children.sessionId, sessionId), eq(children.parentChildRunId, childRunId)))
    .get();
  if (branch) return;
  const root = tx
    .select({
      revision: roots.usageMutationRevision,
      acknowledged: roots.usageAckRevision,
      unverified: roots.usageUnverified,
      pending: roots.usagePendingInvocations,
      unknown: roots.usageUnknownCalls,
      commitment: roots.totalConservativeMicrocents,
      costMicrocents: roots.totalCostMicrocents,
    })
    .from(roots)
    .where(and(eq(roots.id, sessionId), eq(roots.status, 'active')))
    .get();
  if (
    !root ||
    root.revision !== root.acknowledged ||
    root.unverified ||
    root.pending ||
    root.unknown ||
    root.commitment
  )
    return;
  const rows = tx
    .select({
      cost: usage.costMicrocents,
      assignment: usage.assignment,
      pending: usage.pendingInvocations,
      unknown: usage.unknownCalls,
      input: usage.inputTokens,
      output: usage.outputTokens,
      cacheRead: usage.cacheReadTokens,
      cacheWrite: usage.cacheWriteTokens,
      unpriced: usage.unpricedCalls,
      calls: usage.calls,
    })
    .from(usage)
    .innerJoin(children, eq(children.childRunId, usage.childRunId))
    .where(
      and(
        eq(children.sessionId, sessionId),
        eq(children.depth, 1),
        eq(usage.childRunId, childRunId),
      ),
    )
    .limit(2)
    .all();
  const row = rows[0];
  if (
    rows.length !== 1 ||
    !row ||
    row.assignment !== 1 ||
    row.calls !== 1 ||
    row.pending ||
    row.unpriced ||
    row.unknown ||
    row.cost > root.costMicrocents
  )
    return;
  const tokens = row.input + row.output + row.cacheRead + row.cacheWrite;
  if (
    ![root.revision, root.costMicrocents, tokens, row.cost].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    )
  )
    return;
  return Object.freeze({
    priorCostMicrocents: row.cost,
    priorTokens: tokens,
    rootCostMicrocents: root.costMicrocents,
    usageRevision: root.revision,
  });
}
