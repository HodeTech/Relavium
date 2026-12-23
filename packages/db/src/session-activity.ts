import { randomUUID } from 'node:crypto';

import { RelaviumError } from '@relavium/shared';
import { and, isNull, desc, eq, notInArray, sql } from 'drizzle-orm';

import { withBusyRetry } from './retry.js';
import { requireVisibleSession } from './session-visibility.js';
import type { Db } from './client.js';
import { agentSessions, sessionActivity } from './schema.js';

class ActivityWriteError extends RelaviumError {
  readonly code = 'activity_write_failed';
  constructor() {
    super('Activity summary was not saved.');
    this.name = 'ActivityWriteError';
  }
}

/** The bounded operator-facing summary of one settled worker or inline run. */
export interface SessionActivityRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly kind: 'worker' | 'inline_workflow';
  readonly refId: string;
  readonly status: string;
  /** Opaque to the DB layer; the CLI validates it against the snapshot schema it wrote. */
  readonly payloadJson: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** How many activity rows one session retains. Older settled rows are pruned after each write. */
export const SESSION_ACTIVITY_LIMIT = 32;
export const MAX_ACTIVITY_BYTES = 256 * 1024;

/** Retry the complete synchronous journal operation, including the
 * ownership comparison. Never replay part of an enclosing transaction. */
export function withActivityWrite<T>(db: Db, update: () => T): T {
  if (db.$client.inTransaction) return update();
  return withBusyRetry(() => db.transaction(() => update(), { behavior: 'immediate' }));
}

/**
 * Upsert one activity summary and keep the session's journal bounded. `createdAt` is preserved across an
 * update; `updatedAt` is the write time the caller supplies. A damaged payload never reaches this layer.
 */
export function recordSessionActivity(
  db: Db,
  record: Omit<SessionActivityRecord, 'id'>,
  limit = SESSION_ACTIVITY_LIMIT,
): void {
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new RangeError('Activity retention must be a positive integer.');
  if (Buffer.byteLength(record.payloadJson) > MAX_ACTIVITY_BYTES)
    throw new RangeError('Activity summary exceeds its storage limit.');
  const write = () =>
    db.transaction(
      (tx) => {
        requireVisibleSession(tx, record.sessionId);
        const written = tx
          .insert(sessionActivity)
          .values({
            id: randomUUID(),
            sessionId: record.sessionId,
            kind: record.kind,
            refId: record.refId,
            status: record.status,
            payloadJson: record.payloadJson,
            createdAt: record.createdAt,
            updatedAt: record.updatedAt,
          })
          .onConflictDoUpdate({
            target: [sessionActivity.sessionId, sessionActivity.kind, sessionActivity.refId],
            set: {
              status: record.status,
              payloadJson: record.payloadJson,
              updatedAt: record.updatedAt,
            },
          })
          .run();
        if (written.changes !== 1) throw new ActivityWriteError();
        const keep = tx
          .select({ id: sessionActivity.id })
          .from(sessionActivity)
          .where(eq(sessionActivity.sessionId, record.sessionId))
          .orderBy(desc(sessionActivity.createdAt), desc(sessionActivity.id))
          .limit(Math.min(SESSION_ACTIVITY_LIMIT, limit));
        tx.delete(sessionActivity)
          .where(
            and(
              eq(sessionActivity.sessionId, record.sessionId),
              notInArray(sessionActivity.id, keep),
            ),
          )
          .run();
      },
      { behavior: 'immediate' },
    );
  if (db.$client.inTransaction) write();
  else withBusyRetry(write);
}

/** Newest-first activity summaries for one session. */
export function listSessionActivity(db: Db, sessionId: string): readonly SessionActivityRecord[] {
  return db
    .select({
      id: sessionActivity.id,
      sessionId: sessionActivity.sessionId,
      kind: sessionActivity.kind,
      refId: sessionActivity.refId,
      status: sessionActivity.status,
      createdAt: sessionActivity.createdAt,
      updatedAt: sessionActivity.updatedAt,
      // Bound materialization before JSON parsing, including old or damaged stores.
      // A supported worker can include 32,000 heavily escaped UTF-16 units.
      payloadJson: sql<string>`CASE WHEN length(cast(${sessionActivity.payloadJson} as blob)) <= ${MAX_ACTIVITY_BYTES} THEN ${sessionActivity.payloadJson} ELSE '' END`,
    })
    .from(sessionActivity)
    .innerJoin(agentSessions, eq(agentSessions.id, sessionActivity.sessionId))
    .where(and(eq(sessionActivity.sessionId, sessionId), isNull(agentSessions.deletedAt)))
    .orderBy(desc(sessionActivity.createdAt), desc(sessionActivity.id))
    .limit(SESSION_ACTIVITY_LIMIT)
    .all();
}
