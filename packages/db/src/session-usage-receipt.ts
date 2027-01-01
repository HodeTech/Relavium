import {
  canonicalJson,
  UsageDispositionSchema,
  UsageInvocationSchema,
  UsageModelSchema,
  type UsageDisposition,
  type UsageInvocation,
} from '@relavium/shared';
import { and, eq, sql } from 'drizzle-orm';

import { claimTitle, settleTitle, type TitleClaim } from './chat-title-accounting.js';
import type { Db, TxDb } from './client.js';
import { captureSessionAttempt, settleSelectedAttempt } from './model-selection-store.js';
import {
  agentSessions,
  sessionModelAttempts,
  sessionUsageCoverage,
  sessionUsageInvocations,
} from './schema.js';
import {
  bindChildInvocation,
  settleChildInvocation,
  type ChildAssignment,
} from './session-child-usage.js';
import { reserveOneShotSessionEffectTurnKey } from './session-effect-turns.js';
import { SessionUsageError, withSessionUsageWrite } from './session-usage-write.js';

/** An in-process authority. Copying/serializing these public fields does not copy that authority. */
export interface SessionUsageReceipt {
  readonly sessionId: string;
  readonly model: string;
  readonly invocation: UsageInvocation;
}
export interface SessionUsageInvocationInput {
  readonly child?: ChildAssignment;
  readonly chatTitle?: TitleClaim;
  /** Present only for a producer admitted against a versioned session selection. */
  readonly selection?: { readonly revision: number; readonly slot: number };
  readonly sessionId: string;
  readonly model: string;
  readonly producerId: string;
  readonly dispatchId: string;
  readonly round: number;
  readonly chainAttempt: number;
}
/** Only the exact returned object can admit work against its freshly inserted hidden owner. */
export interface SessionUsageOwner {
  readonly sessionId: string;
  readonly effectTurnKey: number;
}
const oneShotOwners = new WeakMap<SessionUsageOwner, Db>();
export function createFreshOneShotUsageOwner(
  db: Db,
  input: { readonly sessionId: string; readonly now: number },
): SessionUsageOwner {
  const effectTurnKey = reserveOneShotSessionEffectTurnKey(db, input.sessionId, input.now, true);
  const owner = Object.freeze({ sessionId: input.sessionId, effectTurnKey });
  oneShotOwners.set(owner, db);
  return owner;
}

interface ReceiptAuthority {
  readonly child?: ChildAssignment;
  readonly title?: TitleClaim;
  readonly db: Db;
  readonly selected: boolean;
  disposition?: string;
  completed?: string;
  retired: boolean;
}
// Weak keys, never a completed-invocation registry. Only a still-held live receipt retains its entry.
const authorities = new WeakMap<SessionUsageReceipt, ReceiptAuthority>();

function authority(db: Db, receipt: SessionUsageReceipt): ReceiptAuthority {
  const held = authorities.get(receipt);
  if (held === undefined || held.db !== db) throw new SessionUsageError('receipt_invalid');
  return held;
}
export function hasTitleReceipt(db: Db, receipt: SessionUsageReceipt | undefined) {
  return receipt !== undefined && authority(db, receipt).title !== undefined;
}
export function settlementGuard(db: Db, receipt: SessionUsageReceipt | undefined) {
  return receipt !== undefined && authority(db, receipt).selected
    ? settleSelectedAttempt
    : undefined;
}

function setDisposition(
  tx: TxDb,
  receipt: SessionUsageReceipt,
  state: UsageDisposition['kind'] | 'complete',
  totals?: { inputTokens: number; outputTokens: number; costMicrocents: number; priced: boolean },
) {
  const changed = tx
    .update(sessionModelAttempts)
    .set({ state, ...totals })
    .where(
      and(
        eq(sessionModelAttempts.sessionId, receipt.sessionId),
        eq(sessionModelAttempts.ordinal, receipt.invocation.ordinal),
        eq(sessionModelAttempts.producerId, receipt.invocation.producerId),
        eq(sessionModelAttempts.model, receipt.model),
        sql`${sessionModelAttempts.state} in ('pending','incomplete')`,
      ),
    )
    .run();
  if (changed.changes !== 1) throw new SessionUsageError('receipt_invalid');
}

function identityWhere(receipt: SessionUsageReceipt) {
  return and(
    eq(sessionUsageInvocations.sessionId, receipt.sessionId),
    eq(sessionUsageInvocations.producerId, receipt.invocation.producerId),
    eq(sessionUsageInvocations.ordinal, receipt.invocation.ordinal),
  );
}
function removeInvocation(tx: TxDb, receipt: SessionUsageReceipt) {
  if (tx.delete(sessionUsageInvocations).where(identityWhere(receipt)).run().changes !== 1)
    throw new SessionUsageError('history_invalid');
}
function state(tx: TxDb, receipt: SessionUsageReceipt): 'pending' | 'incomplete' {
  const row = tx.select().from(sessionUsageInvocations).where(identityWhere(receipt)).get();
  if (
    row === undefined ||
    row.model !== receipt.model ||
    row.dispatchId !== receipt.invocation.dispatchId ||
    row.round !== receipt.invocation.round ||
    row.chainAttempt !== receipt.invocation.chainAttempt ||
    (row.coverageState !== 'pending' && row.coverageState !== 'incomplete')
  )
    throw new SessionUsageError('history_invalid');
  return row.coverageState;
}
function changeCoverage(
  tx: TxDb,
  receipt: SessionUsageReceipt,
  pending: number,
  unknown: number,
): void {
  const changed = tx
    .update(sessionUsageCoverage)
    .set({
      pendingInvocations: sql`${sessionUsageCoverage.pendingInvocations} + ${pending}`,
      unknownCalls: sql`${sessionUsageCoverage.unknownCalls} + ${unknown}`,
    })
    .where(
      and(
        eq(sessionUsageCoverage.sessionId, receipt.sessionId),
        eq(sessionUsageCoverage.model, receipt.model),
      ),
    )
    .run();
  if (changed.changes !== 1) throw new SessionUsageError('history_invalid');
  const owner = tx
    .update(agentSessions)
    .set({
      usagePendingInvocations: sql`${agentSessions.usagePendingInvocations} + ${pending}`,
      usageUnknownCalls: sql`${agentSessions.usageUnknownCalls} + ${unknown}`,
    })
    .where(eq(agentSessions.id, receipt.sessionId))
    .run();
  if (owner.changes !== 1) throw new SessionUsageError('history_invalid');
}

export function beginSessionUsageInvocation(
  db: Db,
  input: SessionUsageInvocationInput,
  ownerAuthority?: SessionUsageOwner,
): SessionUsageReceipt {
  if (
    ownerAuthority !== undefined &&
    (oneShotOwners.get(ownerAuthority) !== db || ownerAuthority.sessionId !== input.sessionId)
  )
    throw new SessionUsageError('receipt_invalid');
  const child =
    input.child === undefined
      ? undefined
      : Object.freeze({ owner: input.child.owner, assignment: input.child.assignment });
  if (child && (input.chatTitle || input.selection || ownerAuthority))
    throw new SessionUsageError('receipt_invalid');
  const title = input.chatTitle
    ? Object.freeze({ ...input.chatTitle, limits: Object.freeze({ ...input.chatTitle.limits }) })
    : undefined;
  if (title && (ownerAuthority || input.selection)) throw new SessionUsageError('receipt_invalid');
  const selection = input.selection;
  const revision = selection?.revision;
  const slot = selection?.slot;
  if (
    selection !== undefined &&
    (ownerAuthority !== undefined || typeof revision !== 'number' || typeof slot !== 'number')
  )
    throw new SessionUsageError('receipt_invalid');
  const parsedModel = UsageModelSchema.safeParse(input.model);
  const parsedContext = UsageInvocationSchema.safeParse({
    producerId: input.producerId,
    ordinal: 1,
    dispatchId: input.dispatchId,
    round: input.round,
    chainAttempt: input.chainAttempt,
  });
  if (!parsedModel.success || !parsedContext.success)
    throw new SessionUsageError('receipt_invalid');
  const model = parsedModel.data;
  const context = parsedContext.data;
  const receipt = withSessionUsageWrite(
    db,
    [input.sessionId],
    (tx) => {
      const owner = tx
        .select({
          highWater: agentSessions.usageInvocationHighWater,
          deletedAt: agentSessions.deletedAt,
        })
        .from(agentSessions)
        .where(eq(agentSessions.id, input.sessionId))
        .get();
      if (
        owner === undefined ||
        (owner.deletedAt !== null && ownerAuthority === undefined) ||
        !Number.isSafeInteger(owner.highWater) ||
        owner.highWater < 0
      )
        throw new SessionUsageError('history_invalid');
      if (owner.highWater === Number.MAX_SAFE_INTEGER)
        throw new SessionUsageError('revision_exhausted');
      const invocation = Object.freeze({ ...context, ordinal: owner.highWater + 1 });
      const result = Object.freeze({ sessionId: input.sessionId, model, invocation });
      if (title) claimTitle(tx, result, title);
      const advanced = tx
        .update(agentSessions)
        .set({ usageInvocationHighWater: invocation.ordinal })
        .where(eq(agentSessions.id, input.sessionId))
        .run();
      if (advanced.changes !== 1) throw new SessionUsageError('history_invalid');
      const created = tx
        .insert(sessionUsageInvocations)
        .values({ sessionId: input.sessionId, model, ...invocation })
        .run();
      if (created.changes !== 1) throw new SessionUsageError('history_invalid');
      tx.insert(sessionUsageCoverage)
        .values({ sessionId: input.sessionId, model })
        .onConflictDoNothing()
        .run();
      if (revision !== undefined && slot !== undefined)
        captureSessionAttempt(
          tx,
          input.sessionId,
          model,
          invocation.producerId,
          invocation.ordinal,
          revision,
          slot,
        );
      if (child) bindChildInvocation(db, tx, result, child);
      changeCoverage(tx, result, 1, 0);
      return result;
    },
    revision,
    undefined,
    title ? 'optional' : 'ordinary',
  );
  authorities.set(receipt, {
    db,
    ...(child ? { child } : {}),
    ...(title ? { title } : {}),
    retired: false,
    selected: revision !== undefined,
  });
  return receipt;
}

export function disposeSessionUsageInvocation(
  db: Db,
  receipt: SessionUsageReceipt,
  value: UsageDisposition,
): boolean {
  const parsed = UsageDispositionSchema.safeParse(value);
  if (!parsed.success) throw new SessionUsageError('receipt_invalid');
  const disposition = parsed.data;
  const held = authority(db, receipt);
  const summary =
    held.selected || held.title || held.child ? canonicalJson(disposition) : undefined;
  if (
    (held.selected || held.title || held.child) &&
    (held.retired || held.disposition !== undefined)
  ) {
    // A timeout/cancellation may publish a provisional missing receipt and
    // later report different incomplete evidence. Coverage stays unknown
    // once. Only the still-live owner can refine it before final retirement.
    if (!held.retired && disposition.kind === 'incomplete') {
      if (summary !== undefined) held.disposition = summary;
      return false;
    }
    if (held.disposition !== summary || held.completed !== undefined)
      throw new SessionUsageError('receipt_invalid');
    return false;
  }
  if (held.retired) return false;
  const accepted = withSessionUsageWrite(
    db,
    [receipt.sessionId],
    (tx) => {
      const current = state(tx, receipt);
      if (current === 'incomplete') return false;
      if (held.title)
        settleTitle(
          tx,
          receipt,
          held.title,
          disposition.kind === 'incomplete' ? 'incomplete' : 'closed',
        );
      if (held.selected) setDisposition(tx, receipt, disposition.kind);
      if (held.child)
        settleChildInvocation(
          db,
          tx,
          receipt,
          held.child,
          -1,
          disposition.kind === 'incomplete' ? 1 : 0,
        );
      changeCoverage(tx, receipt, -1, disposition.kind === 'incomplete' ? 1 : 0);
      if (disposition.kind === 'incomplete') {
        const changed = tx
          .update(sessionUsageInvocations)
          .set({ coverageState: 'incomplete' })
          .where(identityWhere(receipt))
          .run();
        if (changed.changes !== 1) throw new SessionUsageError('history_invalid');
      } else removeInvocation(tx, receipt);
      return true;
    },
    settlementGuard(db, receipt),
  );
  if (accepted && summary !== undefined) held.disposition = summary;
  if (accepted && disposition.kind !== 'incomplete') held.retired = true;
  return accepted;
}

type SelectedTotals = Pick<
  import('./session-store.js').SessionCostEntry,
  | 'ts'
  | 'inputTokens'
  | 'outputTokens'
  | 'costMicrocents'
  | 'priced'
  | 'cacheReadTokens'
  | 'cacheWriteTokens'
>;
function totalsSummary(totals: SelectedTotals) {
  return canonicalJson([
    totals.inputTokens,
    totals.outputTokens,
    totals.costMicrocents,
    totals.priced,
    totals.cacheReadTokens ?? 0,
    totals.cacheWriteTokens ?? 0,
  ]);
}

/** Called ONLY inside recordSessionCost's owning transaction, before either actual-money write. */
export function completeSessionUsageInvocation(
  db: Db,
  tx: TxDb,
  receipt: SessionUsageReceipt,
  sessionId: string,
  model: string,
  totals: SelectedTotals,
): false | (() => void) {
  const held = authority(db, receipt);
  if (receipt.sessionId !== sessionId || receipt.model !== model)
    throw new SessionUsageError('receipt_invalid');
  if (held.retired) {
    if ((held.selected || held.title || held.child) && held.completed !== totalsSummary(totals))
      throw new SessionUsageError('receipt_invalid');
    return false;
  }
  const current = state(tx, receipt);
  if (held.title) settleTitle(tx, receipt, held.title, totals);
  if (held.selected)
    setDisposition(tx, receipt, 'complete', {
      inputTokens: totals.inputTokens,
      outputTokens: totals.outputTokens,
      costMicrocents: totals.costMicrocents,
      priced: totals.priced,
    });
  if (held.child)
    settleChildInvocation(
      db,
      tx,
      receipt,
      held.child,
      current === 'pending' ? -1 : 0,
      current === 'incomplete' ? -1 : 0,
      totals,
    );
  changeCoverage(tx, receipt, current === 'pending' ? -1 : 0, current === 'incomplete' ? -1 : 0);
  removeInvocation(tx, receipt);
  const summary = held.selected || held.title || held.child ? totalsSummary(totals) : undefined;
  // The caller invokes this only after both cost writes have committed.
  return () => {
    held.retired = true;
    if (summary !== undefined) held.completed = summary;
  };
}

export function retireSessionUsageInvocation(db: Db, receipt: SessionUsageReceipt): void {
  const held = authority(db, receipt);
  if (held.retired) return;
  withSessionUsageWrite(
    db,
    [receipt.sessionId],
    (tx) => {
      state(tx, receipt);
      if (held.title) settleTitle(tx, receipt, held.title, 'closed');
      removeInvocation(tx, receipt);
    },
    settlementGuard(db, receipt),
  );
  // Retirement cannot erase pending possibility or an established unknown call. No reload grants authority.
  held.retired = true;
}
