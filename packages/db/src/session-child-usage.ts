import { DELEGATION_MAX_DEPTH } from '@relavium/shared';
import { and, eq, exists, gt, isNull, sql } from 'drizzle-orm';

import { alias } from 'drizzle-orm/sqlite-core';
import type { Db, TxDb } from './client.js';
import {
  agentSessions,
  sessionActivity as activity,
  sessionChildren as children,
  sessionChildInvocations as links,
  sessionChildUsage as usage,
} from './schema.js';
import type { SessionCostEntry } from './session-store.js';
import type { SessionUsageReceipt } from './session-usage-receipt.js';
import { SessionUsageError, withSessionUsageWrite } from './session-usage-write.js';

export interface SessionChildInput {
  readonly sessionId: string;
  readonly childRunId: string;
  readonly workerId: string;
  readonly parent?: SessionChildOwner;
}

/** Only the object minted before launch can bind a charge or a descendant. */
export interface SessionChildOwner {
  readonly sessionId: string;
  readonly childRunId: string;
  readonly workerId: string;
  readonly depth: number;
  readonly parentChildRunId: string | null;
}

export interface ChildAssignment {
  readonly owner: SessionChildOwner;
  readonly assignment: number;
}

const owners = new WeakMap<SessionChildOwner, Db>();

export function confirmSessionChild(db: Db, tx: TxDb, sessionId: string, owner: SessionChildOwner) {
  if (owners.get(owner) !== db || owner.sessionId !== sessionId)
    throw new SessionUsageError('receipt_invalid');
  const row = tx.select().from(children).where(eq(children.childRunId, owner.childRunId)).get();
  if (
    !row ||
    row.sessionId !== sessionId ||
    row.workerId !== owner.workerId ||
    row.parentChildRunId !== owner.parentChildRunId ||
    row.depth !== owner.depth
  )
    throw new SessionUsageError('history_invalid');
}

const identifier = /^[a-zA-Z0-9_-]{1,256}$/u;
export function registerSessionChild(db: Db, input: SessionChildInput): SessionChildOwner {
  const { sessionId, childRunId, workerId, parent } = input;
  if (
    !identifier.test(childRunId) ||
    !identifier.test(workerId) ||
    childRunId === sessionId ||
    childRunId === workerId ||
    parent?.childRunId === childRunId
  )
    throw new SessionUsageError('receipt_invalid');
  const created = withSessionUsageWrite(db, [sessionId], (tx) => {
    if (parent) confirmSessionChild(db, tx, sessionId, parent);
    const depth = (parent?.depth ?? 0) + 1;
    if (depth > DELEGATION_MAX_DEPTH) throw new SessionUsageError('receipt_invalid');
    const visible = tx
      .select({ id: agentSessions.id })
      .from(agentSessions)
      .where(and(eq(agentSessions.id, sessionId), isNull(agentSessions.deletedAt)))
      .get();
    if (
      !visible ||
      tx
        .select({ id: agentSessions.id })
        .from(agentSessions)
        .where(eq(agentSessions.id, childRunId))
        .get()
    )
      throw new SessionUsageError('history_invalid');
    const entry = Object.freeze({
      sessionId,
      childRunId,
      workerId,
      depth,
      parentChildRunId: parent?.childRunId ?? null,
    });
    if (tx.insert(children).values(entry).onConflictDoNothing().run().changes !== 1)
      throw new SessionUsageError('receipt_invalid');
    return entry;
  });
  owners.set(created, db);
  return created;
}

export function bindChildInvocation(
  db: Db,
  tx: TxDb,
  receipt: SessionUsageReceipt,
  child: ChildAssignment,
) {
  const { owner, assignment } = child;
  if (!Number.isSafeInteger(assignment) || assignment < 1)
    throw new SessionUsageError('receipt_invalid');
  confirmSessionChild(db, tx, receipt.sessionId, owner);
  const key = { childRunId: owner.childRunId, assignment };
  const updated = tx
    .insert(usage)
    .values({ ...key, pendingInvocations: 1 })
    .onConflictDoUpdate({
      target: [usage.childRunId, usage.assignment],
      set: { pendingInvocations: sql`${usage.pendingInvocations} + 1` },
    })
    .run();
  const { producerId, ordinal } = receipt.invocation;
  if (
    updated.changes !== 1 ||
    tx
      .insert(links)
      .values({ ...key, sessionId: receipt.sessionId, producerId, ordinal })
      .run().changes !== 1
  )
    throw new SessionUsageError('history_invalid');
}

/** Always folded in the root transaction. A retired receipt loses only its transient join. */
export function settleChildInvocation(
  db: Db,
  tx: TxDb,
  receipt: SessionUsageReceipt,
  child: ChildAssignment,
  pending: number,
  unknown: number,
  totals?: Pick<
    SessionCostEntry,
    | 'inputTokens'
    | 'outputTokens'
    | 'cacheReadTokens'
    | 'cacheWriteTokens'
    | 'costMicrocents'
    | 'priced'
  >,
) {
  const { owner, assignment } = child;
  confirmSessionChild(db, tx, receipt.sessionId, owner);
  const { producerId, ordinal } = receipt.invocation;
  const row = tx
    .select()
    .from(links)
    .where(
      and(
        eq(links.sessionId, receipt.sessionId),
        eq(links.producerId, producerId),
        eq(links.ordinal, ordinal),
      ),
    )
    .get();
  if (!row || row.childRunId !== owner.childRunId || row.assignment !== assignment)
    throw new SessionUsageError('history_invalid');
  const result = tx
    .update(usage)
    .set({
      pendingInvocations: sql`${usage.pendingInvocations} + ${pending}`,
      unknownCalls: sql`${usage.unknownCalls} + ${unknown}`,
      ...(totals
        ? {
            inputTokens: sql`${usage.inputTokens} + ${totals.inputTokens}`,
            outputTokens: sql`${usage.outputTokens} + ${totals.outputTokens}`,
            cacheReadTokens: sql`${usage.cacheReadTokens} + ${totals.cacheReadTokens ?? 0}`,
            cacheWriteTokens: sql`${usage.cacheWriteTokens} + ${totals.cacheWriteTokens ?? 0}`,
            costMicrocents: sql`${usage.costMicrocents} + ${totals.costMicrocents}`,
            calls: sql`${usage.calls} + 1`,
            unpricedCalls: sql`${usage.unpricedCalls} + ${totals.priced ? 0 : 1}`,
          }
        : {}),
    })
    .where(and(eq(usage.childRunId, owner.childRunId), eq(usage.assignment, assignment)))
    .run();
  if (result.changes !== 1) throw new SessionUsageError('history_invalid');
}

export interface ChildCostQuery {
  readonly sessionId: string;
  readonly parentChildRunId?: string;
  readonly after?: string;
}

/** A bounded page of direct contributions only. References require a visible Activity row. */
export function readChildCosts(db: Db, query: ChildCostQuery) {
  return db.transaction((tx) => childPage(tx, query));
}
function childPage(tx: TxDb, { sessionId, parentChildRunId, after }: ChildCostQuery) {
  const session = tx
    .select({ id: agentSessions.id })
    .from(agentSessions)
    .where(and(eq(agentSessions.id, sessionId), isNull(agentSessions.deletedAt)))
    .get();
  if (!session) return;
  const visible = eq(children.sessionId, sessionId);
  let ancestor = parentChildRunId;
  let depth = 1;
  while (ancestor !== undefined) {
    if (depth > DELEGATION_MAX_DEPTH) return;
    const parent = tx
      .select()
      .from(children)
      .where(and(visible, eq(children.childRunId, ancestor)))
      .get();
    if (!parent) return;
    ancestor = parent.parentChildRunId ?? undefined;
    depth++;
  }
  const page = tx
    .select()
    .from(children)
    .where(
      and(
        visible,
        parentChildRunId === undefined
          ? isNull(children.parentChildRunId)
          : eq(children.parentChildRunId, parentChildRunId),
        after === undefined ? undefined : gt(children.childRunId, after),
      ),
    )
    .orderBy(children.childRunId)
    .limit(33)
    .as('page');
  const nested = alias(children, 'nested');
  const rows = tx
    .select({
      hasChildren: exists(
        tx
          .select({ id: nested.childRunId })
          .from(nested)
          .where(
            and(eq(nested.sessionId, sessionId), eq(nested.parentChildRunId, page.childRunId)),
          ),
      ).mapWith(Boolean),
      childRunId: page.childRunId,
      // ADR-0256. Removal moves one summary and the tombstone can age out.
      // Never infer visibility from its absence. Accounting remains intact.
      workerId: activity.refId,
      depth: page.depth,
      assignments: sql<number>`count(${usage.assignment})`,
      inputTokens: sql<number>`coalesce(sum(${usage.inputTokens}),0)`,
      outputTokens: sql<number>`coalesce(sum(${usage.outputTokens}),0)`,
      cacheReadTokens: sql<number>`coalesce(sum(${usage.cacheReadTokens}),0)`,
      cacheWriteTokens: sql<number>`coalesce(sum(${usage.cacheWriteTokens}),0)`,
      costMicrocents: sql<number>`coalesce(sum(${usage.costMicrocents}),0)`,
      calls: sql<number>`coalesce(sum(${usage.calls}),0)`,
      unpricedCalls: sql<number>`coalesce(sum(${usage.unpricedCalls}),0)`,
      pendingInvocations: sql<number>`coalesce(sum(${usage.pendingInvocations}),0)`,
      unknownCalls: sql<number>`coalesce(sum(${usage.unknownCalls}),0)`,
    })
    .from(page)
    .leftJoin(
      activity,
      and(
        eq(activity.sessionId, sessionId),
        eq(activity.kind, 'worker'),
        eq(activity.refId, page.workerId),
      ),
    )
    .leftJoin(usage, eq(page.childRunId, usage.childRunId))
    .groupBy(page.childRunId)
    .orderBy(page.childRunId)
    .all();
  return { rows: rows.slice(0, 32), more: rows.length > 32 };
}

type ChildRow = NonNullable<ReturnType<typeof childPage>>['rows'][number];

/** For explicit reports only. Reuse the root read transaction and never
 * enumerate the complete history of a long-lived chat. */
export function workerContributions(tx: TxDb, sessionId: string) {
  const rows: ChildRow[] = [];
  const visit = (parentChildRunId?: string): boolean => {
    let after: string | undefined;
    for (;;) {
      const page = childPage(tx, {
        sessionId,
        ...(parentChildRunId ? { parentChildRunId } : {}),
        ...(after ? { after } : {}),
      });
      if (!page) throw new SessionUsageError('history_invalid');
      for (const row of page.rows) {
        if (rows.length === 200) return true;
        rows.push(row);
        if (row.hasChildren && visit(row.childRunId)) return true;
        after = row.childRunId;
      }
      if (!page.more) return false;
    }
  };
  const more = visit();
  return { rows, more };
}
