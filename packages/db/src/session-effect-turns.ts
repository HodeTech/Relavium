/** ADR-0098: durable session effect identity, separate from the reconstructed max_turns counter. */
import { RelaviumError, SessionDerivativeSchema } from '@relavium/shared';

import { and, asc, eq, gt, gte, lt, sql } from 'drizzle-orm';

import type { Db } from './client.js';
import { withBusyRetry } from './retry.js';
import { protectSelectionWrite } from './model-selection-store.js';
import { withSessionUsageWrite } from './session-usage-write.js';
import { agentSessions, runEffects, sessionMessages } from './schema.js';

type Executor = Db | Parameters<Parameters<Db['transaction']>[0]>[0];

export class SessionEffectTurnError extends RelaviumError {
  readonly code: 'session_missing' | 'history_invalid' | 'key_exhausted' | 'transaction_active';
  constructor(code: SessionEffectTurnError['code']) {
    super('session effect-turn key could not be allocated');
    this.name = 'SessionEffectTurnError';
    this.code = code;
  }
}

function safeKey(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new SessionEffectTurnError('history_invalid');
  return value;
}

function completedAssistant(contentParts: string | null, hasContent: boolean): boolean {
  if (contentParts === null) return hasContent;
  let parts: unknown;
  try {
    parts = JSON.parse(contentParts) as unknown;
  } catch {
    throw new SessionEffectTurnError('history_invalid');
  }
  if (!Array.isArray(parts)) throw new SessionEffectTurnError('history_invalid');
  let text = false;
  const values: readonly unknown[] = parts;
  for (const part of values) {
    if (typeof part !== 'object' || part === null || !('type' in part)) {
      throw new SessionEffectTurnError('history_invalid');
    }
    if (part.type === 'tool_call') return false;
    if (part.type === 'text') text = true;
    if (part.type === 'session_derivative') {
      const parsed = SessionDerivativeSchema.safeParse(part);
      if (!parsed.success || parsed.data.purpose !== 'answer' || values.length !== 1)
        throw new SessionEffectTurnError('history_invalid');
      text = true;
    }
  }
  return text;
}

// Use keysets on the transcript and scope indexes. An aggregate over assistant roles
// alone would count tool preambles and bypass validation of derivative answers.
function legacyTerminalCount(on: Executor, sessionId: string): number {
  const batch = 32;
  let count = 0;
  let after: number | undefined;
  for (;;) {
    const messages = on
      .select({
        sequence: sessionMessages.sequenceNumber,
        parts: sessionMessages.contentParts,
        present: sql<number>`${sessionMessages.content} IS NOT NULL`,
      })
      .from(sessionMessages)
      .where(
        and(
          eq(sessionMessages.sessionId, sessionId),
          eq(sessionMessages.role, 'assistant'),
          after === undefined ? undefined : gt(sessionMessages.sequenceNumber, after),
        ),
      )
      .orderBy(asc(sessionMessages.sequenceNumber))
      .limit(batch)
      .all();
    for (const row of messages) {
      after = safeKey(row.sequence);
      if (completedAssistant(row.parts, row.present === 1)) count++;
    }
    if (messages.length < batch) return count;
  }
}

function legacyEffectFloor(on: Executor, sessionId: string): number {
  const prefix = `session:${encodeURIComponent(sessionId)}:`;
  let floor = 0;
  let after: string | undefined;
  const batch = 128;
  for (;;) {
    const effects = on
      .selectDistinct({ scope: runEffects.scope })
      .from(runEffects)
      .where(
        and(
          after === undefined ? gte(runEffects.scope, prefix) : gt(runEffects.scope, after),
          lt(runEffects.scope, `${prefix.slice(0, -1)};`),
        ),
      )
      .orderBy(asc(runEffects.scope))
      .limit(batch)
      .all();
    for (const effect of effects) {
      const suffix = effect.scope.slice(prefix.length);
      if (!/^(0|[1-9]\d*)$/.test(suffix)) throw new SessionEffectTurnError('history_invalid');
      floor = Math.max(floor, safeKey(Number(suffix)));
      after = effect.scope;
    }
    if (effects.length < batch) return floor;
  }
}

/** Called under a write transaction, before any legacy session effect can be swept. */
function seedLegacyKey(on: Executor, sessionId: string): number {
  const session = on
    .select({ key: agentSessions.effectTurnHighWater })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .get();
  if (session === undefined) throw new SessionEffectTurnError('session_missing');
  const current = safeKey(session.key);
  if (current > 0) return current;

  const floor = safeKey(
    Math.max(legacyTerminalCount(on, sessionId), legacyEffectFloor(on, sessionId)),
  );
  if (floor === 0) return floor;
  on.update(agentSessions)
    .set({ effectTurnHighWater: floor })
    .where(eq(agentSessions.id, sessionId))
    .run();
  return floor;
}

/**
 * Preserve a resumable session's legacy identity evidence in the SAME transaction as its sweep.
 * Opening may isolate invalid history, so cleanup cannot rely on open-time seeding alone.
 * Row-less scopes cannot be resumed/allocated; their privacy erasure remains independent.
 */
export function preserveSessionEffectTurnKeyBeforeSweep(on: Executor, sessionId: string): void {
  const session = on
    .select({ id: agentSessions.id })
    .from(agentSessions)
    .where(eq(agentSessions.id, sessionId))
    .get();
  if (session !== undefined) seedLegacyKey(on, sessionId);
}

// One indexed existence check per owner. A session can have arbitrarily many distinct
// effect scopes. Avoid materializing those scopes just to decide whether to seed the key.
function legacyOwners(on: Executor, rows: readonly { id: string }[]) {
  const ranges = rows.map(({ id }) => {
    const key = `session:${encodeURIComponent(id)}`;
    return sql`(${id}, ${key + ':'}, ${key + ';'})`;
  });
  return on.all<{ id: string }>(sql`
    WITH candidates(id, lo, hi) AS (VALUES ${sql.join(ranges, sql`,`)})
    SELECT id FROM candidates AS c
    WHERE EXISTS (SELECT 1 FROM ${sessionMessages}
      WHERE ${sessionMessages.sessionId} = c.id AND ${sessionMessages.role} = 'assistant')
    OR EXISTS (SELECT 1 FROM ${runEffects}
      WHERE ${runEffects.scope} >= c.lo AND ${runEffects.scope} < c.hi)
  `);
}

function seedLegacyOwners(tx: Executor, rows: readonly { id: string }[]): void {
  for (const { id } of legacyOwners(tx, rows)) {
    try {
      seedLegacyKey(tx, id);
    } catch (error) {
      if (!(error instanceof SessionEffectTurnError) || error.code !== 'history_invalid')
        throw error;
      // Keep corrupt evidence intact. Allocation and sweep still refuse that session.
    }
  }
}

/** Open-time backfill precedes journal cleanup; a later sweep cannot lower the issued high-water mark. */
export function initializeSessionEffectTurnKeys(db: Db): void {
  withBusyRetry(() =>
    db.transaction(
      (tx) => {
        // Empty idle sessions keep zero until their first reservation. Identify legacy evidence in
        // bounded batches, avoiding a separate history read/write for every unused session on open.
        const batch = 128; // 384 candidate parameters stay below SQLite's portable variable limit.
        let after: string | undefined;
        for (;;) {
          const rows = tx
            .select({ id: agentSessions.id })
            .from(agentSessions)
            .where(
              and(
                eq(agentSessions.effectTurnHighWater, 0),
                after === undefined ? undefined : gt(agentSessions.id, after),
              ),
            )
            .orderBy(asc(agentSessions.id))
            .limit(batch)
            .all();
          const last = rows.at(-1);
          if (!last) return;
          if (typeof last.id !== 'string' || after === last.id)
            throw new SessionEffectTurnError('history_invalid');
          after = last.id;
          seedLegacyOwners(tx, rows);
          if (rows.length < batch) return;
        }
      },
      { behavior: 'immediate' },
    ),
  );
}

/** Allocate before dispatch. Gaps are intentional: a failed, aborted or crashed turn never returns its key. */
export function reserveSessionEffectTurnKey(
  db: Db,
  sessionId: string,
  selectionRevision?: number,
): number {
  // A nested better-sqlite3 transaction is only a SAVEPOINT. Returning from it would issue a key
  // that an outer rollback could erase and then reissue. Even an outer BEGIN IMMEDIATE cannot
  // make that key durable before this method returns, so reservation must own the outer commit.
  if (db.$client.inTransaction) throw new SessionEffectTurnError('transaction_active');
  return withBusyRetry(() =>
    db.transaction(
      (tx) => {
        const row = tx
          .select({ deletedAt: agentSessions.deletedAt })
          .from(agentSessions)
          .where(eq(agentSessions.id, sessionId))
          .get();
        if (row === undefined || row.deletedAt !== null)
          throw new SessionEffectTurnError('session_missing');
        const close =
          selectionRevision === undefined
            ? undefined
            : protectSelectionWrite(tx, sessionId, selectionRevision);
        const current = seedLegacyKey(tx, sessionId);
        if (current === Number.MAX_SAFE_INTEGER) throw new SessionEffectTurnError('key_exhausted');
        const key = current + 1;
        tx.update(agentSessions)
          .set({ effectTurnHighWater: key })
          .where(eq(agentSessions.id, sessionId))
          .run();
        close?.();
        return key;
      },
      { behavior: 'immediate' },
    ),
  );
}

/**
 * A one-shot is never resumable. Its fresh identity and tombstone commit together,
 * without a snapshot, context, prompt or transcript. Retain the mark after teardown.
 */
export function reserveOneShotSessionEffectTurnKey(
  db: Db,
  sessionId: string,
  now: number,
  completeUsageCoverage = false,
): number {
  if (db.$client.inTransaction) throw new SessionEffectTurnError('transaction_active');
  if (sessionId.length === 0 || !Number.isSafeInteger(now) || now < 0)
    throw new SessionEffectTurnError('history_invalid');
  return withSessionUsageWrite(db, [sessionId], (tx) => {
    const prefix = `session:${encodeURIComponent(sessionId)}:`;
    if (
      tx
        .select({ id: agentSessions.id })
        .from(agentSessions)
        .where(eq(agentSessions.id, sessionId))
        .get() !== undefined ||
      tx
        .select({ scope: runEffects.scope })
        .from(runEffects)
        .where(and(gte(runEffects.scope, prefix), lt(runEffects.scope, `${prefix.slice(0, -1)};`)))
        .get() !== undefined
    )
      throw new SessionEffectTurnError('history_invalid');
    tx.insert(agentSessions)
      .values({
        id: sessionId,
        agentSlug: 'one-shot',
        usageUnverified: !completeUsageCoverage,
        status: 'ended',
        effectTurnHighWater: 1,
        deletedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    return 1;
  });
}
