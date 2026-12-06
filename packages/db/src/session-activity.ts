import { randomUUID } from 'node:crypto';

import { and, desc, eq, inArray } from 'drizzle-orm';

import type { Db } from './client.js';
import { sessionActivity } from './schema.js';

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

/**
 * Upsert one activity summary and keep the session's journal bounded. `createdAt` is preserved across an
 * update; `updatedAt` is the write time the caller supplies. A damaged payload never reaches this layer.
 */
export function recordSessionActivity(
  db: Db,
  record: Omit<SessionActivityRecord, 'id'>,
  limit = SESSION_ACTIVITY_LIMIT,
): void {
  db.insert(sessionActivity)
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
  const keep = db
    .select({ id: sessionActivity.id })
    .from(sessionActivity)
    .where(eq(sessionActivity.sessionId, record.sessionId))
    .orderBy(desc(sessionActivity.createdAt), desc(sessionActivity.id))
    .limit(Math.max(1, limit))
    .all();
  const keepIds = new Set(keep.map((row) => row.id));
  const all = db
    .select({ id: sessionActivity.id })
    .from(sessionActivity)
    .where(eq(sessionActivity.sessionId, record.sessionId))
    .all();
  const extra = all.map((row) => row.id).filter((id) => !keepIds.has(id));
  if (extra.length > 0)
    db.delete(sessionActivity)
      .where(
        and(eq(sessionActivity.sessionId, record.sessionId), inArray(sessionActivity.id, extra)),
      )
      .run();
}

/** Newest-first activity summaries for one session. */
export function listSessionActivity(db: Db, sessionId: string): readonly SessionActivityRecord[] {
  return db
    .select()
    .from(sessionActivity)
    .where(eq(sessionActivity.sessionId, sessionId))
    .orderBy(desc(sessionActivity.createdAt), desc(sessionActivity.id))
    .all();
}
