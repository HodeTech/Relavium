/** ADR-0290. Reader 2. The live writer is deliberately not reconstructible.
 * Keep the requirement, committed evidence and staged identity separate.
 * All content is private. Digests detect storage damage, not permission. */
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { REVIEW_LIMITS as cap } from '@relavium/shared';
import type { Db, TxDb } from './client.js';
import { databaseRevision } from './history-archive-store.js';
import { withBusyRetry } from './retry.js';
import { confirmSessionChild, type SessionChildOwner } from './session-child-usage.js';
import { SessionArtifactError, noteSessionArtifactExpiry } from './session-artifacts.js';
import { requireVisibleSession } from './session-visibility.js';
import {
  sessionArtifactSets as sets,
  sessionArtifacts as slots,
  sessionReviewOwners as owners,
  sessionReviewPositions as positions,
  sessionReviewLinks as links,
  sessionChildUsage as usage,
} from './schema.js';

export interface ReviewAudience {
  readonly sessionId: string;
  readonly project: string;
  readonly recipient: string;
}
export interface ReviewKey extends ReviewAudience {
  readonly operation: string;
  readonly scope: string;
}
interface Requirement {
  readonly requirement: string;
  readonly allowance: number;
}
type Slot = typeof slots.$inferSelect;
type Position = typeof positions.$inferSelect;
type Header = typeof sets.$inferSelect;
type Link = typeof links.$inferSelect;
const hash = (...fields: readonly unknown[]) =>
  createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const hex = (v: string) => /^[a-f0-9]{64}$/u.test(v);
const count = (n: number, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(n) && n > 0 && n <= max;
const size = (v: string) => Buffer.byteLength(v);
const day = 86400000;
function denied(): never {
  throw new SessionArtifactError();
}
function headerDigest(h: Omit<Header, 'digest'>) {
  return hash(h.reader, h.operation, h.sessionId, h.scope, h.positions, h.admittedAt, h.expiresAt);
}
function positionDigest(h: Header, p: Omit<Position, 'digest'>) {
  return hash(
    h.digest,
    p.sessionId,
    p.operation,
    p.position,
    p.requirement,
    p.allowance,
    p.pending,
  );
}
function slotDigest(h: Header, s: Omit<Slot, 'digest'>) {
  return hash(
    h.digest,
    s.sessionId,
    s.operation,
    s.position,
    s.revision,
    s.state,
    s.childRunId,
    s.payload,
  );
}
function matches(h: Header, s: Slot | undefined, p: Position | undefined) {
  return (
    s &&
    p &&
    s.sessionId === h.sessionId &&
    p.sessionId === h.sessionId &&
    s.operation === h.operation &&
    p.operation === h.operation &&
    p.position === s.position &&
    slotDigest(h, s) === s.digest &&
    positionDigest(h, p) === p.digest &&
    (s.state === 'withdrawn') === (p.requirement === null)
  );
}
function alive(h: Header, now: number) {
  if (!Number.isSafeInteger(now) || now < h.admittedAt || now >= h.expiresAt) denied();
}
/** Include two payload envelopes per position plus the private index,
 * owner, identifiers and all 201 attribution rows in the logical limit. */
export function reviewRetentionBytes(plan: readonly Requirement[]) {
  if (!plan.length || plan.length > cap.positions) return;
  let bytes = 4096 + cap.attempts * 1024;
  for (const item of plan) {
    if (!count(item.allowance, 262144) || !count(size(item.requirement), 262144)) return;
    bytes += 4096 + size(item.requirement) + 2 * item.allowance;
  }
  return bytes;
}
export function createSessionReviewStore(db: Db, now: () => number) {
  function write<T>(fn: (tx: TxDb) => T) {
    return withBusyRetry(() => db.transaction(fn, { behavior: 'immediate' }));
  }
  function header(tx: TxDb, key: ReviewKey) {
    requireVisibleSession(tx, key.sessionId);
    const h = tx.select().from(sets).where(eq(sets.operation, key.operation)).get();
    if (
      !h ||
      h.reader !== 2 ||
      h.sessionId !== key.sessionId ||
      h.scope !== key.scope ||
      h.digest !== headerDigest(h)
    )
      denied();
    const o = tx.select().from(owners).where(eq(owners.operation, key.operation)).get();
    if (
      !o ||
      o.sessionId !== key.sessionId ||
      o.project !== key.project ||
      o.recipient !== key.recipient ||
      o.digest !== hash(h.digest, o.project, o.recipient)
    )
      denied();
    alive(h, now());
    return h;
  }
  function item(tx: TxDb, h: Header, position: number) {
    const s = tx
      .select()
      .from(slots)
      .where(and(eq(slots.operation, h.operation), eq(slots.position, position)))
      .get();
    const p = tx
      .select()
      .from(positions)
      .where(and(eq(positions.operation, h.operation), eq(positions.position, position)))
      .get();
    if (!p || !s || !matches(h, s, p) || s.state === 'withdrawn') denied();
    return { p, s };
  }
  function setPosition(tx: TxDb, h: Header, p: Position) {
    const change = { ...p, digest: positionDigest(h, p) };
    if (
      tx
        .update(positions)
        .set(change)
        .where(and(eq(positions.operation, h.operation), eq(positions.position, p.position)))
        .run().changes !== 1
    )
      denied();
  }
  function setSlot(tx: TxDb, h: Header, s: Slot) {
    const change = { ...s, digest: slotDigest(h, s) };
    if (
      tx
        .update(slots)
        .set(change)
        .where(and(eq(slots.operation, h.operation), eq(slots.position, s.position)))
        .run().changes !== 1
    )
      denied();
  }
  function create(
    audience: ReviewAudience,
    scope: string,
    plan: readonly Requirement[],
    deadline: number,
  ) {
    const bytes = reviewRetentionBytes(plan);
    const { project, sessionId, recipient } = audience;
    const admittedAt = now();
    if (
      !bytes ||
      bytes > cap.evidenceBytes ||
      !hex(project) ||
      !hex(recipient) ||
      !hex(scope) ||
      !Number.isSafeInteger(admittedAt) ||
      admittedAt < 0 ||
      !count(deadline) ||
      deadline <= admittedAt
    )
      denied();
    const key = Object.freeze({ sessionId, operation: randomUUID(), project, recipient, scope });
    const expiresAt = Math.min(deadline, admittedAt + day);
    const initial = {
      sessionId,
      operation: key.operation,
      scope,
      reader: 2,
      positions: plan.length,
      admittedAt,
      expiresAt,
    };
    const h = { ...initial, digest: headerDigest(initial) };
    write((tx) => {
      requireVisibleSession(tx, sessionId);
      tx.insert(sets).values(h).run();
      tx.insert(owners)
        .values({
          sessionId,
          operation: key.operation,
          project,
          recipient,
          digest: hash(h.digest, project, recipient),
        })
        .run();
      for (const [i, { requirement, allowance }] of plan.entries()) {
        const address = { sessionId, operation: key.operation, position: i + 1 };
        const p = { ...address, requirement, allowance, pending: null };
        const s = {
          ...address,
          revision: 0,
          state: 'unstarted' as const,
          childRunId: null,
          payload: null,
        };
        tx.insert(positions)
          .values({ ...p, digest: positionDigest(h, p) })
          .run();
        tx.insert(slots)
          .values({ ...s, digest: slotDigest(h, s) })
          .run();
      }
      alive(h, now());
    });
    noteSessionArtifactExpiry(db, expiresAt);
    let closed = false;
    function guard<T>(fn: (tx: TxDb) => T, readOnly = false) {
      if (closed) denied();
      try {
        const transact = readOnly ? (work: (tx: TxDb) => T) => db.transaction(work) : write<T>;
        return transact((tx) => {
          if (
            header(tx, key).digest !== h.digest ||
            tx
              .select({ n: positions.position })
              .from(positions)
              .where(and(eq(positions.operation, key.operation), isNull(positions.requirement)))
              .get()
          )
            denied();
          const result = fn(tx);
          alive(h, now());
          return result;
        });
      } catch {
        closed = true;
        return denied();
      }
    }
    let attempted = 0;
    return Object.freeze({
      key,
      bytes,
      expiresAt,
      close: () => {
        closed = true;
      },
      check: () => guard(() => true, true),
      begin(
        position: number,
        previous: number,
        assignment: number,
        child: SessionChildOwner,
        attempt = attempted + 1,
      ) {
        const revision = guard((tx) => {
          if (
            !count(assignment, cap.generations) ||
            attempted >= cap.attempts ||
            !count(attempt, cap.attempts)
          )
            denied();
          confirmSessionChild(db, tx, sessionId, child);
          const { s, p } = item(tx, h, position);
          if (p.pending || s.revision !== previous) denied();
          const revision = previous + 1;
          tx.insert(links)
            .values({
              sessionId,
              operation: key.operation,
              position,
              revision,
              attempt,
              assignment,
              childRunId: child.childRunId,
            })
            .run();
          setPosition(tx, h, { ...p, pending: child.childRunId });
          return revision;
        });
        attempted++;
        return revision;
      },
      capture(position: number, revision: number, child: SessionChildOwner, payload: string) {
        return guard((tx) => {
          confirmSessionChild(db, tx, sessionId, child);
          const { s, p } = item(tx, h, position);
          const link = tx.select().from(links).where(eq(links.childRunId, child.childRunId)).get();
          if (
            s.revision + 1 !== revision ||
            p.pending !== child.childRunId ||
            !count(size(payload), p.allowance) ||
            !link ||
            link.operation !== h.operation ||
            link.sessionId !== sessionId ||
            link.position !== position ||
            link.revision !== revision
          )
            denied();
          setSlot(tx, h, {
            ...s,
            revision,
            childRunId: child.childRunId,
            state: 'captured',
            payload,
          });
          setPosition(tx, h, { ...p, pending: null });
          return revision;
        });
      },
    });
  }

  function attribution(tx: TxDb, sessionId: string, operation: string) {
    return tx
      .select({ binding: links, usage })
      .from(links)
      .leftJoin(
        usage,
        and(eq(links.childRunId, usage.childRunId), eq(links.assignment, usage.assignment)),
      )
      .where(and(eq(links.sessionId, sessionId), eq(links.operation, operation)))
      .orderBy(links.attempt)
      .limit(cap.attempts)
      .all()
      .map(({ binding, usage }) => ({ ...binding, usage }));
  }
  function snapshot(tx: TxDb, key: ReviewKey) {
    const h = header(tx, key);
    const rows = new Map(
      tx
        .select()
        .from(slots)
        .where(eq(slots.operation, h.operation))
        .all()
        .map((s) => [s.position, s]),
    );
    const requirements = new Map(
      tx
        .select()
        .from(positions)
        .where(eq(positions.operation, h.operation))
        .all()
        .map((p) => [p.position, p]),
    );
    const charges = attribution(tx, h.sessionId, h.operation);
    const children = new Map(charges.map((row) => [row.childRunId, row]));
    const items = Array.from({ length: h.positions }, (_, i) => {
      const position = i + 1,
        s = rows.get(position),
        p = requirements.get(position);
      const lost = { position, state: 'lost' } as const;
      if (!s || !p || !matches(h, s, p)) return lost;
      const at = (l: Link | undefined, r: number) => l?.position === position && l.revision === r;
      if (s.state === 'withdrawn') return { position, state: 'withdrawn' } as const;
      if (!p.requirement || s.state === 'pending') return lost;
      const committed = s.childRunId ? children.get(s.childRunId) : undefined;
      const staged = p.pending ? children.get(p.pending) : undefined;
      if (
        (s.childRunId && !at(committed, s.revision)) ||
        (p.pending && !at(staged, s.revision + 1))
      )
        return lost;
      return {
        position,
        state: p.pending ? ('pending' as const) : s.state,
        requirement: p.requirement,
        revision: s.revision,
        payload: s.payload,
        committed,
        staged,
      };
    });
    alive(h, now());
    return { expiresAt: h.expiresAt, revision: hash(h.digest, items, charges), items, charges };
  }
  return Object.freeze({
    create,
    /** The lifetime of one verified, connection-local display projection.
     * Any write, including usage updates on another handle, requires a
     * fresh read. Never rely on a transaction's pinned snapshot. */
    watch() {
      if (db.$client.inTransaction) denied();
      const stamp = databaseRevision(db);
      return () =>
        !db.$client.inTransaction && databaseRevision(db).every((n, i) => n === stamp[i]);
    },
    inspect: (key: ReviewKey) => db.transaction((tx) => snapshot(tx, key)),
    usage: (sessionId: string, operation: string) =>
      db.transaction((tx) => {
        requireVisibleSession(tx, sessionId);
        return attribution(tx, sessionId, operation);
      }),
    list(audience: ReviewAudience, after = '') {
      return this.page(audience, after).entries;
    },
    page(audience: ReviewAudience, after = '') {
      const { sessionId, project, recipient } = audience;
      return db.transaction((tx) => {
        requireVisibleSession(tx, sessionId);
        const candidates = tx
          .select({ operation: owners.operation, scope: sets.scope })
          .from(owners)
          .innerJoin(sets, eq(owners.operation, sets.operation))
          .where(
            and(
              eq(owners.sessionId, sessionId),
              eq(owners.project, project),
              eq(owners.recipient, recipient),
              gt(owners.operation, after),
              gt(sets.expiresAt, now()),
              eq(sets.reader, 2),
            ),
          )
          .orderBy(owners.operation)
          .limit(21)
          .all();
        const entries = candidates.slice(0, 20).flatMap(({ operation, scope }) => {
          const key = Object.freeze({ sessionId, project, recipient, operation, scope });
          try {
            const h = header(tx, key);
            return [
              { key, positions: h.positions, admittedAt: h.admittedAt, expiresAt: h.expiresAt },
            ];
          } catch (error) {
            if (!(error instanceof SessionArtifactError)) throw error;
            return [];
          }
        });
        requireVisibleSession(tx, sessionId);
        return { entries, next: candidates.length > 20 ? candidates[19]?.operation : undefined };
      });
    },
    // The host supplies a synchronous read-only guard. Recheck it under
    // the write lock on every retry and roll back if authority changed.
    remove(
      key: ReviewKey,
      revision: string,
      withdraw?: readonly number[],
      current?: () => boolean,
    ) {
      return write((tx) => {
        requireVisibleSession(tx, key.sessionId);
        if (
          !tx
            .select({ id: sets.operation })
            .from(sets)
            .where(eq(sets.operation, key.operation))
            .get()
        )
          return false;
        const h = header(tx, key);
        const view = snapshot(tx, key);
        const check = () => {
          if (current && !current()) denied();
        };
        if (view.revision !== revision) denied();
        check();
        if (!withdraw) {
          const removed =
            tx
              .delete(sets)
              .where(and(eq(sets.operation, h.operation), eq(sets.reader, 2)))
              .run().changes === 1;
          check();
          return removed;
        }
        if (
          !withdraw.length ||
          withdraw.length > h.positions ||
          new Set(withdraw).size !== withdraw.length
        )
          denied();
        let removed = false;
        for (const position of withdraw) {
          if (!count(position, h.positions)) denied();
          if (view.items[position - 1]?.state === 'withdrawn') continue;
          removed = true;
          const { p, s } = item(tx, h, position);
          setSlot(tx, h, { ...s, childRunId: null, payload: null, state: 'withdrawn' });
          setPosition(tx, h, { ...p, requirement: null, pending: null });
        }
        check();
        return removed;
      });
    },
  });
}
