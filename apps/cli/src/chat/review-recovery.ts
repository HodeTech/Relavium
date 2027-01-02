/** ADR-0290. Inspection is a local projection with no launch, control
 * or grant API. Reopen the private store for every disclosure. */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import {
  ReviewRequirementSchema,
  ReviewCaptureSchema,
  verifyManifest,
  recoverReview,
  type ReviewRequirement,
  type ReviewCapture,
  type RecoveryItem,
} from '@relavium/core';
import {
  createSessionReviewStore,
  reviewRetentionBytes,
  SessionArtifactError,
  type Db,
  type ReviewAudience,
  type ReviewKey,
  type SessionChildOwner,
} from '@relavium/db';
import { REVIEW_LIMITS } from '@relavium/shared';
import { z } from 'zod';
import { untrustedSecretMaskRanges } from '../render/sanitize.js';

export interface RecoveryAccess extends ReviewAudience {
  readonly now: () => number;
  readonly current: () => boolean;
  /** A synchronous, read-only counter. Advance before every change of
   * local authority, including withdrawal followed by reinstatement. */
  readonly policyRevision: () => number;
  readonly permits: (requirement: ReviewRequirement, childRunId?: string) => boolean;
}
function denied(): never {
  throw new SessionArtifactError();
}
const envelope = z
  .object({ procedure: z.enum(['release-v1', 'exact']), row: ReviewRequirementSchema })
  .strict();
function parse<T>(raw: string, schema: z.ZodType<T>) {
  try {
    const value = schema.parse(JSON.parse(raw));
    if (JSON.stringify(value) === raw) return value;
  } catch {
    /* A damaged slot is not evidence. */
  }
  return undefined;
}
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
function audience(access: RecoveryAccess) {
  const { sessionId, project, recipient } = access;
  return Object.freeze({ sessionId, project, recipient });
}
function policyRevision(access: RecoveryAccess) {
  const revision = access.policyRevision();
  if (!Number.isSafeInteger(revision) || revision < 0) denied();
  return revision;
}
function assertVisible(a: ReviewAudience, access: RecoveryAccess) {
  if (
    !access.current() ||
    a.sessionId !== access.sessionId ||
    a.project !== access.project ||
    a.recipient !== access.recipient
  )
    denied();
}
export function quoteRecovery(plan: unknown) {
  const rows = verifyManifest(plan);
  if (!rows) return;
  const procedure = rows[0]?.role === 'fixed' ? ('exact' as const) : ('release-v1' as const);
  const specs = rows.map((row) => ({
    requirement: JSON.stringify({ procedure, row }),
    allowance: 4096 + 512 * (row.role === 'recheck' ? 5 : row.originals.length),
  }));
  if (specs.some((s) => untrustedSecretMaskRanges(s.requirement).length)) return;
  const bytes = reviewRetentionBytes(specs);
  if (!bytes || bytes > REVIEW_LIMITS.evidenceBytes) return;
  return { specs, bytes, procedure, rows, scope: digest(specs.map((s) => s.requirement)) };
}

export function admitRecovery(
  db: Db,
  access: RecoveryAccess,
  plan: unknown,
  deadline: number,
  consent: (scope: string, bytes: number) => boolean,
) {
  const policy = policyRevision(access);
  const who = audience(access);
  const quote = quoteRecovery(plan);
  if (!quote) denied();
  const { rows, specs, scope, bytes, procedure } = quote;
  const available = () => {
    assertVisible(who, access);
    const now = access.now();
    if (
      !Number.isSafeInteger(now) ||
      now >= deadline ||
      !consent(scope, bytes) ||
      policyRevision(access) !== policy
    )
      denied();
  };
  available();
  if (!rows.every((r) => access.permits(structuredClone(r)))) denied();
  available();
  // The store samples this clock inside each write transaction, including
  // just before commit. A grant changed by a synchronous permission check
  // must roll back the write, even if the callback again returns true.
  const store = createSessionReviewStore(db, () => {
    const time = access.now();
    if (policyRevision(access) !== policy) denied();
    return time;
  });
  const writer = store.create(who, scope, specs, deadline);
  let closed = false;
  function guard<T>(fn: () => T) {
    if (closed) denied();
    try {
      available();
      const result = fn();
      available();
      return result;
    } catch {
      closed = true;
      writer.close();
      return denied();
    }
  }
  const attempts = new Map<
    SessionChildOwner,
    { position: number; revision: number; assignment: number; attempt: number }
  >();
  return Object.freeze({
    key: writer.key,
    bytes,
    expiresAt: writer.expiresAt,
    begin: (
      position: number,
      previous: number,
      assignment: number,
      child: SessionChildOwner,
      attempt = attempts.size + 1,
    ) =>
      guard(() => {
        const r = rows[position - 1];
        if (!r || !access.permits(structuredClone(r), child.childRunId)) denied();
        const revision = writer.begin(position, previous, assignment, child, attempt);
        const identity = Object.freeze({
          position,
          revision,
          assignment,
          attempt,
        });
        attempts.set(child, identity);
        return identity;
      }),
    capture: (child: SessionChildOwner, input: unknown) =>
      guard(() => {
        const identity = attempts.get(child);
        const c = ReviewCaptureSchema.parse(input);
        const r = rows[c.position - 1],
          target = rows[c.target - 1];
        if (
          !identity ||
          !r ||
          !target ||
          identity.position !== c.position ||
          identity.revision !== c.revision ||
          identity.attempt !== c.attempt ||
          identity.assignment !== c.assignment ||
          c.procedure !== procedure ||
          !access.permits(structuredClone(r), child.childRunId) ||
          !access.permits(structuredClone(target), child.childRunId)
        )
          denied();
        if (r.role === 'recheck' ? target.role !== 'comparison' : c.target !== c.position) denied();
        const allowed = new Map(target.originals.map((o) => [o.member, o]));
        if (c.observations.some((o) => !isDeepStrictEqual(o, allowed.get(o.member)))) denied();
        return writer.capture(c.position, c.revision, child, JSON.stringify(c));
      }),
    ready: () => guard(() => writer.check()),
    close: () => {
      closed = true;
      attempts.clear();
      writer.close();
    },
  });
}

export function recoveryHistory(db: Db, access: RecoveryAccess) {
  const who = audience(access);
  const store = createSessionReviewStore(db, access.now);
  const visible = () => assertVisible(who, access);
  function inspect(key: ReviewKey) {
    const policy = policyRevision(access);
    visible();
    assertVisible(key, access);
    let watched = store.watch();
    const since = access.now();
    const snapshot = store.inspect(key);
    const permissions: (() => boolean)[] = [];
    function permits(row: ReviewRequirement, child?: string) {
      const copy = structuredClone(row);
      for (const item of copy.originals) Object.freeze(item);
      Object.freeze(copy.originals);
      Object.freeze(copy.after);
      Object.freeze(copy);
      const read = () => access.permits(copy, child);
      const expected = read();
      permissions.push(() => read() === expected);
      return expected;
    }
    // A pending first capture has only a usage link. During a pending
    // replacement the previous committed payload still needs removal
    // with its target, even though neither can count toward support.
    const dependencies = new Map<number, readonly number[]>();
    const unknownTargets = new Set<number>();
    const raw: string[] = [];
    let release: boolean | undefined;
    const items: RecoveryItem[] = snapshot.items.map((entry): RecoveryItem => {
      const { position, state } = entry;
      const lost = { position, state: 'lost' } as const;
      if (state === 'lost' || state === 'withdrawn') return { position, state };
      const parsed = parse(entry.requirement, envelope);
      if (!parsed || parsed.row.position !== position) return lost;
      raw.push(entry.requirement);
      const { row: requirement, procedure } = parsed;
      const isRelease = procedure === 'release-v1';
      if (release !== undefined && isRelease !== release) denied();
      release = isRelease;
      const committed = entry.committed;
      const capture = entry.payload && parse<ReviewCapture>(entry.payload, ReviewCaptureSchema);
      if (requirement.role === 'recheck' && committed && !capture) unknownTargets.add(position);
      dependencies.set(
        position,
        capture ? [...requirement.after, capture.target] : requirement.after,
      );
      if (!permits(requirement, committed?.childRunId)) return { position, state: 'withheld' };
      if (state !== 'captured') return { position, requirement, state };
      if (
        !capture ||
        !committed ||
        capture.position !== position ||
        capture.revision !== entry.revision ||
        capture.attempt !== committed.attempt ||
        capture.assignment !== committed.assignment ||
        capture.procedure !== procedure
      )
        return lost;
      return { position, state, requirement, capture };
    });
    if (raw.length === items.length && digest(raw) !== key.scope) denied();
    for (const item of items) {
      if (item.state !== 'captured') continue;
      const target = items[item.capture.target - 1]?.requirement;
      const original = snapshot.items[item.position - 1];
      if (
        !target ||
        !permits(
          target,
          original && 'committed' in original ? original.committed?.childRunId : undefined,
        )
      )
        items[item.position - 1] = { position: item.position, state: 'withheld' };
    }
    const report = recoverReview(items, !!release);
    const { expiresAt, revision } = snapshot;
    // Recheck earlier rows after resolving later rows and their sources.
    // The SQLite revision alone cannot detect a change of local authority.
    const eligible = () => {
      const time = access.now();
      return Number.isSafeInteger(time) && time >= since && time < expiresAt;
    };
    const unchanged = (refresh: boolean) => {
      visible();
      if (!eligible() || !permissions.every((check) => check())) return false;
      visible();
      if (!eligible() || policyRevision(access) !== policy) return false;
      if (!watched()) {
        if (!refresh) return false;
        // The stamp includes unrelated chats. Refresh once, without
        // silently changing this selection or its source policy.
        const fresh = store.watch();
        if (!isDeepStrictEqual(snapshot, store.inspect(key))) return false;
        visible();
        watched = fresh;
      }
      return eligible() && watched() && policyRevision(access) === policy;
    };
    if (!unchanged(true)) denied();
    const cost = snapshot.charges.reduce(
      (sum, entry) => sum + (entry.usage?.costMicrocents ?? 0),
      0,
    );
    if (!Number.isSafeInteger(cost)) denied();
    const exposure = { unlinked: 0, pending: 0, unknown: 0, unpriced: 0 };
    for (const { usage } of snapshot.charges) {
      if (!usage) {
        exposure.unlinked++;
        continue;
      }
      exposure.pending += usage.pendingInvocations;
      exposure.unknown += usage.unknownCalls;
      exposure.unpriced += usage.unpricedCalls;
    }
    if (!Object.values(exposure).every((n) => Number.isSafeInteger(n) && n >= 0)) denied();
    const uncertain = snapshot.charges.filter(
      (entry) =>
        !entry.usage ||
        entry.usage.pendingInvocations ||
        entry.usage.unknownCalls ||
        entry.usage.unpricedCalls,
    ).length;
    return {
      report,
      cost,
      uncertain,
      attempts: snapshot.charges.length,
      exposure,
      policy,
      expiresAt,
      revision,
      unchanged: () => unchanged(false),
      affected: (position: number) => {
        if (!Number.isInteger(position) || position < 1 || position > items.length) denied();
        const affected = new Set([position]);
        for (const item of items) {
          if (item.state === 'withdrawn') continue;
          const unavailable = item.state === 'withheld' || item.state === 'lost';
          if (affected.has(item.position) && unavailable) denied();
          if (dependencies.get(item.position)?.some((p) => affected.has(p))) {
            if (unavailable) denied();
            affected.add(item.position);
          }
          if (!release) continue;
          // The manifest fixes each nine-position source group. A
          // damaged comparison in a different group is independent.
          const primary = (items.length * 9) / 10;
          if (
            item.state === 'lost' &&
            item.position <= primary &&
            affected.has(item.position - ((item.position - 1) % 9))
          )
            denied();
          // A damaged recheck can retain material from a difference.
          // Never leave a possible copy behind on selective removal.
          if (
            item.position > primary &&
            (item.state === 'lost' || unknownTargets.has(item.position)) &&
            [...affected].some((n) => {
              const row = items[n - 1]?.requirement;
              return (
                row?.role === 'comparison' && row.originals[0]?.value !== row.originals[1]?.value
              );
            })
          )
            denied();
        }
        return Object.freeze([...affected]);
      },
      evidence: (position: number) => {
        const fresh = inspect(key);
        if (
          fresh.policy !== policy ||
          fresh.revision !== revision ||
          fresh.report.results[position - 1]?.state !== 'supported'
        )
          return;
        const item = items[position - 1];
        if (item?.state !== 'captured') return;
        // Support was checked by member. A provider may have called
        // tools out of order. Present the original pair first, also
        // for a recheck whose own position contains no originals.
        const target = items[item.capture.target - 1]?.requirement;
        if (!target) return;
        const evidence = structuredClone(item.capture);
        const order = target.originals.map((row) => row.member);
        evidence.observations.sort((a, b) => order.indexOf(a.member) - order.indexOf(b.member));
        return evidence;
      },
    };
  }
  // Keep a private copy of one cursor only. Any local or external write,
  // changed policy, clock rollback or expiry forces a new transaction.
  let cached:
    | {
        after: string | undefined;
        policy: number;
        since: number;
        watched: () => boolean;
        result: ReturnType<typeof store.page>;
      }
    | undefined;
  function page(after?: string) {
    const policy = policyRevision(access);
    visible();
    const prior = cached;
    if (prior && prior.after === after && prior.policy === policy && prior.watched()) {
      visible();
      const time = access.now();
      if (
        Number.isSafeInteger(time) &&
        time >= prior.since &&
        prior.result.entries.every((e) => time < e.expiresAt) &&
        policyRevision(access) === policy &&
        prior.watched()
      )
        return structuredClone(prior.result);
    }
    cached = undefined;
    let watched = store.watch();
    const result = store.page(who, after);
    visible();
    if (!watched()) {
      watched = store.watch();
      if (!isDeepStrictEqual(result, store.page(who, after))) denied();
      visible();
    }
    const time = access.now();
    if (
      !Number.isSafeInteger(time) ||
      result.entries.some((e) => time < e.admittedAt || time >= e.expiresAt) ||
      !watched() ||
      policyRevision(access) !== policy
    )
      denied();
    cached = { after, policy, since: time, watched, result: structuredClone(result) };
    return result;
  }
  return Object.freeze({
    page,
    list: (after?: string) => page(after).entries,
    inspect,
    remove: (
      key: ReviewKey,
      revision: string,
      selected: readonly number[] | undefined,
      confirm: () => boolean,
    ) => {
      visible();
      assertVisible(key, access);
      const policy = policyRevision(access);
      const targets = selected && Object.freeze([...selected]);
      const view = targets && inspect(key);
      if (targets && view) {
        const exact = new Set(targets);
        if (
          view.revision !== revision ||
          targets.some((p) => view.affected(p).some((id) => !exact.has(id)))
        )
          denied();
      }
      if (!confirm()) return false;
      visible();
      if ((view && !view.unchanged()) || policyRevision(access) !== policy) denied();
      return store.remove(key, revision, targets, () => {
        visible();
        return policyRevision(access) === policy && (!view || view.policy === policy);
      });
    },
  });
}
