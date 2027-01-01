/** ADR-0290. Private operator inspection only. A restarted process
 * cannot recreate a live release from this table. */
import type {
  ReleaseLease,
  ReleaseReceipt,
  ReviewRequirement,
  ReviewCapture,
} from '@relavium/core';
import type { Db, SessionChildOwner } from '@relavium/db';
import type { ReleaseReview } from '@relavium/shared';
import { admitRecovery, quoteRecovery, type RecoveryAccess } from './review-recovery.js';

export interface ReleaseStorage {
  readonly db: Db;
  readonly access: RecoveryAccess;
}

function fixedPositions(plan: ReleaseReview) {
  const fixed: ReviewRequirement[] = [];
  const index = new Map<string, number>();
  for (const section of plan.sections) {
    const source = fixed.length + 1;
    for (const row of [section.source, ...section.comparisons]) {
      const position = fixed.length + 1;
      fixed.push({
        position,
        section: section.id,
        role: position === source ? 'source' : 'comparison',
        subject: row.id,
        originals: row.originals,
        after: position === source ? [] : [source],
      });
      index.set(row.id, position);
    }
  }
  return { fixed, index };
}

export function prepareReleaseStorage(
  profile: ReleaseStorage,
  plan: ReleaseReview,
  sessionId: string,
) {
  const { db, access } = profile;
  const policy = access.policyRevision();
  if (!Number.isSafeInteger(policy) || policy < 0) return;
  const { fixed, index } = fixedPositions(plan);
  // Retained keys follow the reviewed inventory, independent of which
  // reader runs first. A section without a difference lends its slot in
  // inventory order. Only the book can actually authorize these targets.
  const targets = new Map<string, number>();
  const spare: number[] = [];
  const extra: string[] = [];
  const requirements = fixed.slice();
  for (const section of plan.sections) {
    const slot = requirements.length + 1;
    const [primary, ...others] = section.comparisons.filter(
      (row) => row.originals[0]?.value !== row.originals[1]?.value,
    );
    if (primary) targets.set(primary.id, slot);
    else spare.push(slot);
    for (const other of others) extra.push(other.id);
    let subject = 'independent-' + requirements.length;
    while (index.has(subject)) subject += 'x';
    requirements.push({
      position: requirements.length + 1,
      section: section.id,
      role: 'recheck',
      subject,
      originals: [],
      after: [],
    });
  }
  spare.forEach((position, i) => {
    const subject = extra[i];
    if (subject !== undefined) targets.set(subject, position);
  });
  const quote = quoteRecovery(requirements);
  if (!quote || access.sessionId !== sessionId || !access.current()) return;
  const terms = Object.freeze({
    scope: quote.scope,
    bytes: quote.bytes,
    recipient: access.recipient,
    project: access.project,
    sessionId,
    retentionMs: 86400000,
  });
  const current = () =>
    profile.db === db &&
    profile.access === access &&
    terms.project === access.project &&
    terms.sessionId === access.sessionId &&
    terms.recipient === access.recipient &&
    access.current() &&
    access.policyRevision() === policy;
  return {
    terms,
    current,
    activate(approved: typeof terms) {
      if (!current() || approved !== terms) throw new Error('Review storage changed.');
      const writer = admitRecovery(
        db,
        access,
        requirements,
        access.now() + terms.retentionMs,
        (scope, bytes) => current() && scope === terms.scope && bytes === terms.bytes,
      );
      const versions = new Map<number, number>();
      const live = new Map<
        ReleaseLease,
        { child: SessionChildOwner; header: Omit<ReviewCapture, 'observations' | 'verdict'> }
      >();
      let committed = 0;
      const grants = new Map<ReleaseLease, () => boolean>();
      return {
        key: writer.key,
        ready(lease?: ReleaseLease) {
          writer.ready();
          const permit = lease && grants.get(lease);
          if (permit ? !permit() : [...grants.values()].some((check) => !check()))
            throw new Error('Inspection withdrawn.');
        },
        count: () => committed,
        begin(lease: ReleaseLease, child: SessionChildOwner) {
          const target = index.get(lease.subject);
          if (!target) throw new Error('Missing original position.');
          const position = lease.role === 'recheck' ? targets.get(lease.subject) : target;
          const r = position && requirements[position - 1];
          if (!position || !r || r.role !== lease.role)
            throw new Error('Missing retained requirement.');
          const depends = (lease.role === 'recheck' ? [target] : r.after).map((position) => ({
            position,
            revision: versions.get(position) ?? 0,
          }));
          if (depends.some((d) => !d.revision))
            throw new Error('Required original is not durable.');
          const original = requirements[target - 1];
          if (!original) throw new Error('Missing original.');
          const permits = () =>
            access.permits(structuredClone(r), child.childRunId) &&
            (original === r || access.permits(structuredClone(original), child.childRunId));
          if (!permits()) throw new Error('Unavailable reader.');
          grants.set(lease, permits);
          const identity = writer.begin(
            position,
            versions.get(position) ?? 0,
            lease.generation,
            child,
            lease.assignment,
          );
          live.set(lease, {
            child,
            header: { reader: 2, procedure: 'release-v1', ...identity, target, depends },
          });
        },
        settle(lease: ReleaseLease, receipt: ReleaseReceipt, verdict: ReviewCapture['verdict']) {
          const entry = live.get(lease);
          if (!entry) throw new Error('Missing durable attempt.');
          const { child, header } = entry;
          const revision = writer.capture(child, {
            ...header,
            verdict,
            observations: receipt.reads,
          });
          live.delete(lease);
          versions.set(header.position, revision);
          committed++;
        },
        close() {
          grants.clear();
          live.clear();
          writer.close();
        },
      };
    },
  };
}
export type ActiveReleaseStorage = ReturnType<
  NonNullable<ReturnType<typeof prepareReleaseStorage>>['activate']
>;
