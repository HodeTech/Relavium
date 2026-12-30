import { createHash, randomUUID } from 'node:crypto';
import { REVIEW_LIMITS, RelaviumError } from '@relavium/shared';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import type { Db, TxDb } from './client.js';
import { childBoundary } from './child-continuation.js';
import { sessionChildContinuations, sessionChildUsage } from './schema.js';
import { withoutBusyWait } from './connection-settings.js';
import { withBusyRetry } from './retry.js';
import { sessionArtifacts as rows, sessionArtifactSets as sets } from './schema.js';
import { confirmSessionChild, type SessionChildOwner } from './session-child-usage.js';
import { requireVisibleSession } from './session-visibility.js';

export class SessionArtifactError extends RelaviumError {
  constructor() {
    super('Private review unavailable. Check retention and session access.');
    this.name = 'SessionArtifactError';
  }
}

type Header = typeof sets.$inferSelect;
type Slot = typeof rows.$inferSelect;
export type SessionArtifactKey = Pick<Header, 'sessionId' | 'operation' | 'scope'>;
export type SessionArtifactSlot = Omit<Slot, 'sessionId' | 'operation' | 'digest'>;

const day = 86_400_000;
const digest = (...parts: readonly unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex');
function headerDigest(h: Omit<Header, 'digest'>) {
  return digest(
    h.sessionId,
    h.operation,
    h.reader,
    h.scope,
    h.positions,
    h.admittedAt,
    h.expiresAt,
  );
}
function seal(header: Header, slot: SessionArtifactSlot) {
  return digest(
    header.digest,
    slot.position,
    slot.revision,
    slot.childRunId,
    slot.state,
    slot.payload,
  );
}
function keyOf(h: SessionArtifactKey) {
  return and(
    eq(sets.operation, h.operation),
    eq(sets.sessionId, h.sessionId),
    eq(sets.scope, h.scope),
  );
}
function members(h: SessionArtifactKey) {
  return and(eq(rows.operation, h.operation), eq(rows.sessionId, h.sessionId));
}
function alive(h: Header, time: number) {
  if (!Number.isSafeInteger(time) || time < h.admittedAt || time >= h.expiresAt)
    throw new SessionArtifactError();
}

/** The DB binds opaque payloads to their owner and exact attempt. A digest detects
 * accidental storage damage. The CLI still validates the content and the audience.
 * Only the writer returned by create can advance positions. Reads mint no writer. */
export function createSessionArtifactStore(db: Db, now: () => number) {
  function write<T>(fn: (tx: TxDb) => T) {
    return withBusyRetry(() => db.transaction(fn, { behavior: 'immediate' }));
  }
  function header(tx: TxDb, key: SessionArtifactKey) {
    requireVisibleSession(tx, key.sessionId);
    const h = tx.select().from(sets).where(keyOf(key)).get();
    if (!h || h.reader !== 1 || h.digest !== headerDigest(h)) throw new SessionArtifactError();
    alive(h, now());
    return h;
  }
  function replace(tx: TxDb, h: Header, slot: SessionArtifactSlot) {
    const updated = tx
      .update(rows)
      .set({ ...slot, digest: seal(h, slot) })
      .where(and(members(h), eq(rows.position, slot.position)))
      .run();
    if (updated.changes !== 1) throw new SessionArtifactError();
    alive(h, now());
  }
  function get(tx: TxDb, h: Header, position: number) {
    const entry = tx
      .select()
      .from(rows)
      .where(and(members(h), eq(rows.position, position)))
      .get();
    if (!entry || position < 1 || position > h.positions || seal(h, entry) !== entry.digest)
      throw new SessionArtifactError();
    return entry;
  }

  function create(sessionId: string, scope: string, positions: number, deadline: number) {
    const admittedAt = now();
    if (
      !/^[a-f0-9]{64}$/u.test(scope) ||
      !/^[a-zA-Z0-9_-]{1,256}$/u.test(sessionId) ||
      !Number.isInteger(positions) ||
      positions < 1 ||
      positions > REVIEW_LIMITS.positions ||
      !Number.isSafeInteger(deadline) ||
      !Number.isSafeInteger(admittedAt) ||
      admittedAt < 0 ||
      deadline <= admittedAt
    )
      throw new SessionArtifactError();
    const expiresAt = Math.min(deadline, admittedAt + day);
    const key = Object.freeze({ sessionId, scope, operation: randomUUID() });
    const initial = { ...key, reader: 1, positions, admittedAt, expiresAt };
    const h = { ...initial, digest: headerDigest(initial) };
    write((tx) => {
      requireVisibleSession(tx, sessionId);
      tx.insert(sets).values(h).run();
      // Stay below the historical SQLite variable limit on every platform.
      for (let offset = 0; offset < positions; offset += 100) {
        const batch = Array.from({ length: Math.min(100, positions - offset) }, (_, i) => {
          const slot: SessionArtifactSlot = {
            position: offset + i + 1,
            revision: 0,
            childRunId: null,
            state: 'unstarted',
            payload: null,
          };
          return { sessionId, operation: key.operation, ...slot, digest: seal(h, slot) };
        });
        tx.insert(rows).values(batch).run();
      }
      alive(h, now());
    });
    expiryOwners.get(db)?.(expiresAt);
    const advance = <T>(action: (tx: TxDb) => T) =>
      write((tx) => {
        if (header(tx, key).digest !== h.digest) throw new SessionArtifactError();
        return action(tx);
      });
    return Object.freeze({
      key,
      expiresAt,
      check() {
        db.transaction((tx) => {
          if (header(tx, key).digest !== h.digest) throw new SessionArtifactError();
        });
      },
      begin(position: number, expectedRevision: number, owner: SessionChildOwner) {
        return advance((tx) => {
          confirmSessionChild(db, tx, sessionId, owner);
          const old = get(tx, h, position);
          if (
            old.revision !== expectedRevision ||
            old.state === 'pending' ||
            old.state === 'withdrawn' ||
            old.revision >= REVIEW_LIMITS.attempts
          )
            throw new SessionArtifactError();
          const revision = old.revision + 1;
          replace(tx, h, {
            position,
            revision,
            state: 'pending',
            childRunId: owner.childRunId,
            payload: null,
          });
          return revision;
        });
      },
      capture(position: number, revision: number, owner: SessionChildOwner, payload: string) {
        const bytes = Buffer.byteLength(payload);
        if (!bytes || bytes > 262144 || payload.includes('\0')) throw new SessionArtifactError();
        return advance((tx) => {
          confirmSessionChild(db, tx, sessionId, owner);
          const old = get(tx, h, position);
          if (old.revision !== revision || old.childRunId !== owner.childRunId)
            throw new SessionArtifactError();
          if (old.state === 'captured' && old.payload === payload) return 'duplicate';
          if (old.state !== 'pending') throw new SessionArtifactError();
          const budget = tx
            .select({
              bytes: sql<number>`coalesce(sum(length(cast(${rows.payload} as blob))),0)`,
              count: sql<number>`count(*)`,
            })
            .from(rows)
            .where(members(h))
            .get();
          // Reserve 2 KiB for each serialized index entry and the header. Even maximum
          // length ASCII identifiers, all field names and the digest fit that envelope.
          if (
            !budget ||
            budget.count !== positions ||
            budget.bytes + bytes + 2048 * (positions + 1) > REVIEW_LIMITS.evidenceBytes
          )
            throw new SessionArtifactError();
          replace(tx, h, {
            position,
            revision,
            state: 'captured',
            childRunId: owner.childRunId,
            payload,
          });
          return 'captured';
        });
      },
    });
  }
  return {
    create,
    /** A new reviewed assignment may link to a single known partial report.
     * Minting this offer sends nothing and reserves no spend. The unique link
     * outlives the evidence and is consumed before the new provider request. */
    continuation(key: SessionArtifactKey, childRunId: string, record: string) {
      const target = Object.freeze({ ...key });
      const { sessionId } = target;
      const inspect = (tx: TxDb) => {
        const h = header(tx, target);
        if (h.positions !== 1) throw new SessionArtifactError();
        const row = get(tx, h, 1);
        if (
          row.revision !== 1 ||
          row.state !== 'captured' ||
          row.childRunId !== childRunId ||
          row.payload !== record
        )
          throw new SessionArtifactError();
        const charge = childBoundary(tx, sessionId, childRunId);
        if (!charge) throw new SessionArtifactError();
        return { h, charge };
      };
      const original = db.transaction(inspect);
      const matches = (tx: TxDb) => {
        const { h, charge } = inspect(tx);
        if (original.h.digest !== h.digest || digest(charge) !== digest(original.charge))
          throw new SessionArtifactError();
        alive(h, now());
      };
      return Object.freeze({
        charge: original.charge,
        check: () => db.transaction(matches),
        link: (owner: SessionChildOwner) =>
          write((tx) => {
            matches(tx);
            confirmSessionChild(db, tx, sessionId, owner);
            if (
              owner.depth !== 1 ||
              owner.childRunId === childRunId ||
              tx
                .select({ id: sessionChildUsage.childRunId })
                .from(sessionChildUsage)
                .where(eq(sessionChildUsage.childRunId, owner.childRunId))
                .get()
            )
              throw new SessionArtifactError();
            if (
              tx
                .insert(sessionChildContinuations)
                .values({
                  sessionId,
                  previousChildRunId: childRunId,
                  nextChildRunId: owner.childRunId,
                })
                .onConflictDoNothing()
                .run().changes !== 1
            )
              throw new SessionArtifactError();
            alive(original.h, now());
          }),
      });
    },
    inspect(key: SessionArtifactKey) {
      return db.transaction((tx) => {
        const h = header(tx, key);
        const records = tx
          .select()
          .from(rows)
          .where(members(h))
          .orderBy(rows.position)
          .limit(h.positions + 1)
          .all();
        const slots = new Map(records.map((entry) => [entry.position, entry]));
        const items = Array.from({ length: h.positions }, (_, index) => {
          const position = index + 1;
          const entry = slots.get(position);
          if (!entry || entry.digest !== seal(h, entry))
            return { position, state: 'lost' } as const;
          const { revision, childRunId, state, payload } = entry;
          return { position, revision, childRunId, state, payload };
        });
        alive(h, now());
        return { expiresAt: h.expiresAt, items };
      });
    },
    withdraw(key: SessionArtifactKey, position: number, revision: number) {
      write((tx) => {
        const h = header(tx, key);
        const old = get(tx, h, position);
        if (old.revision !== revision) throw new SessionArtifactError();
        replace(tx, h, { position, revision, state: 'withdrawn', childRunId: null, payload: null });
      });
    },
    remove(key: SessionArtifactKey) {
      return write(
        (tx) =>
          tx
            .delete(sets)
            .where(and(keyOf(key), eq(sets.reader, 1)))
            .run().changes,
      );
    },
    collect() {
      const time = now();
      if (!Number.isSafeInteger(time)) throw new SessionArtifactError();
      return withBusyRetry(() => deleteExpired(db, time));
    },
  };
}
function deleteExpired(db: Db, time: number) {
  return db.transaction(
    (tx) =>
      tx
        .delete(sets)
        .where(
          inArray(
            sets.operation,
            tx
              .select({ operation: sets.operation })
              .from(sets)
              .where(and(lte(sets.expiresAt, time), inArray(sets.reader, [1, 2])))
              .orderBy(sets.expiresAt, sets.operation)
              .limit(4),
          ),
        )
        .run().changes,
    { behavior: 'immediate' },
  );
}

const expiryOwners = new WeakMap<Db, (deadline: number) => void>();
export function noteSessionArtifactExpiry(db: Db, deadline: number) {
  expiryOwners.get(db)?.(deadline);
}

/** One owner per writable CLI connection. An index seek avoids acquiring
 * the writer lock on ordinary opens. Clean four sets per transaction,
 * yielding between batches. An expired record is already ineligible at
 * read time even when another reader delays physical reclamation. */
export function maintainSessionArtifacts(db: Db, now: () => number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let next = Infinity;
  function schedule(deadline: number) {
    if (next <= deadline) return;
    clearTimeout(timer);
    next = deadline;
    timer = setTimeout(sweep, Math.max(1, Math.min(60000, deadline - now())));
    timer.unref();
  }
  function sweep() {
    next = Infinity;
    const earliest = () =>
      db
        .select({ time: sets.expiresAt })
        .from(sets)
        .where(inArray(sets.reader, [1, 2]))
        .orderBy(sets.expiresAt, sets.operation)
        .limit(1)
        .get()?.time;
    try {
      const start = now();
      if (!Number.isSafeInteger(start)) throw new SessionArtifactError();
      // No timeout or backoff in the foreground event loop. Restore
      // the caller's connection settings before consulting its clock.
      const nextExpiry = withoutBusyWait(
        db,
        () => {
          throw new SessionArtifactError();
        },
        () => {
          const time = earliest();
          if (time === undefined || time > start) return time;
          deleteExpired(db, start);
          return earliest();
        },
      );
      schedule(Math.min(nextExpiry ?? Infinity, start + 60000));
    } catch {
      // A busy or interrupted open can retry while this connection lives.
      schedule(now() + 1000);
    }
  }
  expiryOwners.set(db, schedule);
  sweep();
  return () => {
    expiryOwners.delete(db);
    clearTimeout(timer);
  };
}
