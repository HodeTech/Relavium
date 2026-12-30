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
  return;
}
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
function audience(access: RecoveryAccess) {
  const { sessionId, project, recipient } = access;
  return Object.freeze({ sessionId, project, recipient });
}
function assertVisible(a: ReviewAudience, access: RecoveryAccess) {
  if (
    a.sessionId !== access.sessionId ||
    a.project !== access.project ||
    a.recipient !== access.recipient ||
    !access.current()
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
  const who = audience(access);
  const quote = quoteRecovery(plan);
  if (!quote) denied();
  const { rows, specs, scope, bytes, procedure } = quote;
  const available = () => {
    assertVisible(who, access);
    if (!consent(scope, bytes) || access.now() >= deadline) denied();
  };
  available();
  if (!rows.every((r) => access.permits(structuredClone(r)))) denied();
  available();
  const store = createSessionReviewStore(db, access.now);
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
    visible();
    assertVisible(key, access);
    const snapshot = store.inspect(key);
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
      if (!access.permits(structuredClone(requirement), committed?.childRunId))
        return { position, state: 'withheld' };
      if (state !== 'captured') return { position, requirement, state };
      const capture = entry.payload && parse<ReviewCapture>(entry.payload, ReviewCaptureSchema);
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
        !access.permits(
          structuredClone(target),
          original && 'committed' in original ? original.committed?.childRunId : undefined,
        )
      )
        items[item.position - 1] = { position: item.position, state: 'withheld' };
    }
    const report = recoverReview(items, !!release);
    visible();
    if (!isDeepStrictEqual(snapshot, store.inspect(key))) denied();
    visible();
    const { expiresAt, revision } = snapshot;
    const cost = snapshot.charges.reduce(
      (sum, entry) => sum + (entry.usage?.costMicrocents ?? 0),
      0,
    );
    if (!Number.isSafeInteger(cost)) denied();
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
      expiresAt,
      revision,
      affected: (position: number) => {
        if (!Number.isInteger(position) || position < 1 || position > items.length) denied();
        const affected = new Set([position]);
        for (const item of items) {
          if (item.state === 'withdrawn') continue;
          if (item.state === 'withheld' || (release && item.state === 'lost')) denied();
          if (
            item.requirement?.after.some((p) => affected.has(p)) ||
            (item.state === 'captured' && affected.has(item.capture.target))
          )
            affected.add(item.position);
          if (item.requirement?.role === 'recheck' && item.state === 'pending') denied();
        }
        return Object.freeze([...affected]);
      },
      evidence: (position: number) => {
        const fresh = inspect(key);
        if (
          fresh.revision !== revision ||
          fresh.report.results[position - 1]?.state !== 'supported'
        )
          return;
        const item = items[position - 1];
        return item?.state === 'captured' ? structuredClone(item.capture) : undefined;
      },
    };
  }
  return Object.freeze({
    page: (after?: string) => {
      visible();
      const page = store.page(who, after);
      visible();
      return page;
    },
    list: (after?: string) => {
      visible();
      const list = store.list(who, after);
      visible();
      return list;
    },
    inspect,
    remove: (
      key: ReviewKey,
      revision: string,
      selected: readonly number[] | undefined,
      confirm: () => boolean,
    ) => {
      visible();
      assertVisible(key, access);
      const targets = selected && Object.freeze([...selected]);
      if (targets) {
        const view = inspect(key);
        const exact = new Set(targets);
        if (
          view.revision !== revision ||
          targets.some((p) => view.affected(p).some((id) => !exact.has(id)))
        )
          denied();
      }
      if (!confirm()) return false;
      visible();
      return store.remove(key, revision, targets);
    },
  });
}
