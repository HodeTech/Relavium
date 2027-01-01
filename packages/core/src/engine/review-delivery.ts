import { ReviewAdmissionError } from './review-error.js';
/** ADR-0281. A bounded, live-only comparison of integer observations.
 * The host authenticates the lease, revision, audience and original
 * observations. A reporter supplies only its own claims. */
import { REVIEW_LIMITS, type ReviewPlan, type ReviewPosition } from '@relavium/shared';
import { z } from 'zod';
import { compareObservations, readingSchema as reading } from './review-coverage.js';

import { serialisedByteLength } from './size-bounds.js';
import type { ReviewLease, ReviewPool } from './review-pool.js';

const id = z
  .string()
  .max(96)
  .regex(/^[a-z0-9][a-z0-9_-]*$/u);
const result = z
  .object({
    observations: z.array(reading).max(REVIEW_LIMITS.membersPerPosition),
    verdict: z.enum(['equal', 'different', 'incomplete']),
  })
  .strict();
export interface ReviewReference extends z.infer<typeof reading> {
  readonly baseline: number;
}
type Report = z.infer<typeof result>;
const revision = z.number().int().positive().safe();
const packet = result.extend({
  operation: id,
  generation: revision,
  source: id,
  position: id,
  occurrence: revision,
  attempt: revision,
  assignment: revision,
  revision,
  contentVersion: id,
  recipient: id,
  purpose: z.enum(['inspect', 'synthesize']),
});
function projection(plan: ReviewPlan, entry: Receipt) {
  return Object.freeze({
    ...entry.data,
    operation: plan.operation,
    generation: plan.generation,
    source: plan.source,
    position: entry.job.id,
    occurrence: entry.job.occurrence,
    attempt: entry.lease.attempt,
    assignment: entry.origin.assignment,
    revision: entry.origin.revision,
    contentVersion: entry.origin.contentVersion,
    recipient: plan.recipient,
    purpose: plan.purpose,
  });
}
type Disposition = 'equal' | 'different' | 'missing' | 'disputed';
type Boundary = 'inspect' | 'verify' | 'project' | 'use';
export interface ReviewOrigin {
  readonly owner: object;
  readonly reader: object;
  readonly assignment: number;
  readonly revision: number;
  readonly contentVersion: string;
  readonly expires: number;
  readonly current: (boundary: Boundary) => boolean;
}
interface CheckTime {
  readonly now: number;
  readonly order: number;
}
interface Receipt {
  readonly lease: ReviewLease;
  readonly job: ReviewPosition;
  readonly origin: ReviewOrigin;
  readonly references: readonly ReviewReference[];
  readonly data: Report | undefined;
  readonly disposition: Disposition;
  readonly handle: object;
  checkedThrough: CheckTime;
  withdrawn: boolean;
  used: boolean;
}
function check(
  job: ReviewPosition,
  references: readonly ReviewReference[],
  data: Report | undefined,
): { disposition: Disposition; observations: number } {
  if (!data) return { disposition: 'disputed', observations: 0 };
  const { verified, repeated, foreign, conflicts, missing, differences } = compareObservations(
    references,
    data.observations,
  );
  let disposition: Disposition = 'disputed';
  if (
    references.length === job.members.length &&
    !repeated &&
    !foreign.length &&
    !conflicts.length
  ) {
    if (missing.length === 1 && data.verdict === 'incomplete') disposition = 'missing';
    if (!missing.length && data.verdict === (differences.length ? 'different' : 'equal'))
      disposition = data.verdict;
  }
  return { disposition, observations: verified.size };
}
function pin(origin: ReviewOrigin, deadline: number): ReviewOrigin {
  const { owner, reader, assignment, revision, contentVersion, expires } = origin;
  return Object.freeze({
    owner,
    reader,
    assignment,
    revision,
    contentVersion,
    expires: Math.min(expires, deadline),
    current: (boundary: Boundary) =>
      origin.current(boundary) &&
      owner === origin.owner &&
      reader === origin.reader &&
      assignment === origin.assignment &&
      revision === origin.revision &&
      contentVersion === origin.contentVersion &&
      expires === origin.expires,
  });
}
// Recheck the time after the last owner callback as well. A nested
// inspection may have advanced this receipt while we were waiting.
function timely(entry: Receipt, now: number) {
  return !entry.withdrawn && entry.checkedThrough.now === now;
}
function available(entry: Receipt, check: CheckTime, boundary: Boundary) {
  const { now } = check;
  // An owner may check the whole group again while an outer pass is
  // still running. A superseded pass cannot retire the later receipts.
  if (entry.checkedThrough.order > check.order && entry.checkedThrough.now > now) return false;
  if (entry.withdrawn) return false;
  if (!Number.isSafeInteger(now) || now < entry.checkedThrough.now || now >= entry.origin.expires) {
    entry.withdrawn = true;
    return false;
  }
  if (check.order > entry.checkedThrough.order) entry.checkedThrough = check;
  try {
    if (!entry.origin.current(boundary)) entry.withdrawn = true;
  } catch {
    entry.withdrawn = true;
  }
  return timely(entry, now);
}

/** Receipt handles remain internal. Observing a page or inspecting the
 * current local status never marks a report used by the final consumer. */
export class ReviewDelivery {
  readonly #plan: ReviewPlan;
  readonly #jobs = new Map<string, ReviewPosition>();
  readonly #current = new Map<string, Receipt>();
  readonly #attempts = new Set<number>();
  readonly #revoked = new WeakSet<ReviewLease>();
  readonly #journal: Receipt[] = [];
  readonly #selected = new Map<object, Receipt>();
  #closed = false;
  #order = 0;

  constructor(private readonly pool: ReviewPool) {
    const plan = pool.plan;
    if (pool.nested)
      throw new ReviewAdmissionError(
        'invalid_review',
        'Resident leads require immediate-parent delivery.',
      );
    if (plan.positions.some((job) => job.when))
      throw new ReviewAdmissionError(
        'invalid_review',
        'This comparison requires an unconditional inventory.',
      );
    this.#plan = plan;
    for (const job of plan.positions) this.#jobs.set(job.id, job);
  }

  // Admission guarantees a finite, topologically ordered graph. A ready
  // lease only proves that its prerequisites once settled. Authenticate
  // them again for this reader and boundary. Share the traversal within
  // one synchronous read only, including diamonds and cross-page edges.
  #dependencies(
    reader: object,
    tick: CheckTime,
    boundary: Boundary,
    jobs: readonly ReviewPosition[],
  ) {
    const { now } = tick;
    const parents = new Map<string, Receipt>();
    const visit = (job: ReviewPosition) => {
      for (const id of job.after) {
        const prior = this.#current.get(id);
        if (
          !prior ||
          parents.has(id) ||
          prior.origin.reader !== reader ||
          (prior.disposition !== 'equal' && prior.disposition !== 'different')
        )
          continue;
        available(prior, tick, boundary);
        visit(prior.job);
        parents.set(id, prior);
      }
    };
    for (const job of jobs) visit(job);
    // A later callback may have synchronously retired an earlier premise.
    // Recompute in postorder without consulting any more external code.
    const valid = new Set<string>();
    const supported = (job: ReviewPosition) => job.after.every((id) => valid.has(id));
    for (const [id, prior] of parents)
      if (timely(prior, now) && this.#current.get(id) === prior && supported(prior.job))
        valid.add(id);
    return supported;
  }

  /** An owner changing a grant during another synchronous lookup must
   * publish the loss before returning. A late notification for the
   * original attempt can never revoke a separately admitted replacement. */
  withdraw(lease: ReviewLease) {
    const entry = this.#current.get(lease.position);
    if (!entry || entry.lease !== lease) {
      // The grant can end while a prerequisite is being checked,
      // before the first receipt or its replacement is published.
      if (this.#closed || this.#revoked.has(lease) || !this.pool.reservation(lease)) return false;
      this.#revoked.add(lease);
      return true;
    }
    if (entry.withdrawn) return false;
    entry.withdrawn = true;
    this.#selected.delete(entry.handle);
    return true;
  }

  /** Called by the physical owner once with its own live attempt. */
  capture(
    lease: ReviewLease,
    owner: ReviewOrigin,
    expected: readonly ReviewReference[],
    raw: unknown,
    now: number,
  ) {
    const tick = { now, order: ++this.#order };
    const reservation = this.pool.reservation(lease, now);
    if (!reservation || this.#revoked.has(lease)) return;
    const cap = reservation.evidenceBytes;
    const plan = this.#plan;
    const job = this.#jobs.get(lease.position);
    const prior = this.#current.get(lease.position);
    if (
      !job ||
      owner.owner !== lease ||
      lease.repair !== !!prior ||
      this.#closed ||
      lease.generation !== plan.generation ||
      this.#attempts.has(lease.attempt) ||
      !Number.isSafeInteger(lease.attempt) ||
      lease.attempt < 1 ||
      lease.attempt > plan.positions.length + Number(!!plan.replacement) ||
      (prior &&
        (job.id !== plan.replacement ||
          prior.disposition !== 'missing' ||
          prior.lease.attempt >= lease.attempt)) ||
      !Number.isSafeInteger(cap) ||
      cap < 1 ||
      cap > REVIEW_LIMITS.evidenceBytes ||
      !Number.isSafeInteger(owner.expires) ||
      !Number.isSafeInteger(owner.assignment) ||
      owner.assignment < 1 ||
      !Number.isSafeInteger(owner.revision) ||
      owner.revision < 1 ||
      !id.safeParse(owner.contentVersion).success ||
      expected.length !== job.members.length
    )
      return;
    const origin = pin(owner, this.pool.expires);
    const references = expected.map((ref) => Object.freeze({ ...ref }));
    if (
      !references.every(
        ({ baseline, ...ref }, i) =>
          ref.member === job.members[i] &&
          Number.isSafeInteger(baseline) &&
          reading.safeParse(ref).success,
      )
    )
      return;
    if (
      prior &&
      (origin.reader !== prior.origin.reader ||
        origin.contentVersion !== prior.origin.contentVersion ||
        JSON.stringify(references) !== JSON.stringify(prior.references) ||
        !available(prior, tick, 'verify'))
    )
      return;
    const size = serialisedByteLength(raw);
    const parsed = size !== undefined && size <= cap ? result.safeParse(raw) : undefined;
    const data = parsed?.success ? parsed.data : undefined;
    const { disposition } = check(job, references, data);
    if (data) {
      for (const fact of data.observations) Object.freeze(fact);
      Object.freeze(data.observations);
      Object.freeze(data);
    }
    const entry: Receipt = {
      job,
      lease,
      origin,
      references,
      data,
      disposition,
      handle: Object.freeze({}),
      checkedThrough: tick,
      withdrawn: false,
      used: false,
    };
    if (
      (data && (serialisedByteLength(projection(plan, entry)) ?? Infinity) > cap) ||
      !available(entry, tick, 'verify') ||
      !this.#dependencies(origin.reader, tick, 'verify', [job])(job) ||
      !timely(entry, now) ||
      (prior && !timely(prior, now)) ||
      this.#closed ||
      this.#attempts.has(lease.attempt) ||
      this.#revoked.has(lease) ||
      this.#current.get(job.id) !== prior
    )
      return;
    // No await or external callback between settlement and indexing.
    if (!this.pool.settle(lease, disposition, now)) return;
    this.#attempts.add(lease.attempt);
    if (prior) this.#selected.delete(prior.handle);
    this.#journal.push(entry);
    this.#current.set(job.id, entry);
    return disposition;
  }

  page(cursor: number, limit: number) {
    if (
      this.#closed ||
      !Number.isSafeInteger(cursor) ||
      cursor < 0 ||
      cursor > this.#journal.length ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 32
    )
      return;
    const items = this.#journal
      .slice(cursor, cursor + limit)
      .map(({ job, lease }) => ({ position: job.id, attempt: lease.attempt }));
    return {
      items,
      next: cursor + items.length,
      more: cursor + items.length < this.#journal.length,
    };
  }

  /** Read one bounded page without consuming any model-use right. The
   * foreground owner keeps its own cursor. A page needs no notification. */
  reconcile(cursor: number, reader: object, now: number) {
    const tick = { now, order: ++this.#order };
    const page = this.page(cursor, 32);
    if (!page || !Number.isSafeInteger(now) || now < 0) return;
    const items = [];
    const jobs = [];
    for (const entry of this.#journal.slice(cursor, page.next)) {
      if (
        entry.origin.reader === reader &&
        this.#current.get(entry.job.id) === entry &&
        available(entry, tick, 'verify')
      )
        jobs.push(entry.job);
    }
    const supported = this.#dependencies(reader, tick, 'verify', jobs);
    for (const [offset, { position, attempt }] of page.items.entries()) {
      const entry = this.#journal[cursor + offset];
      if (!entry || this.#closed) return;
      const state =
        entry.origin.reader !== reader
          ? 'blocked'
          : this.#current.get(position) !== entry
            ? 'superseded'
            : entry.withdrawn
              ? now >= entry.origin.expires
                ? 'expired'
                : 'withdrawn'
              : timely(entry, now) && supported(entry.job)
                ? entry.disposition
                : 'blocked';
      if (this.#closed) return;
      items.push({ position, attempt, state });
    }
    return { items, next: page.next, more: page.next < this.#journal.length };
  }

  select(position: string, reader: object, now: number) {
    const tick = { now, order: ++this.#order };
    const entry = this.#current.get(position);
    const boundary = this.#plan.purpose === 'inspect' ? 'inspect' : 'project';
    if (
      !entry ||
      entry.origin.reader !== reader ||
      !entry.data ||
      entry.used ||
      (entry.disposition !== 'equal' && entry.disposition !== 'different') ||
      !available(entry, tick, boundary) ||
      !this.#dependencies(reader, tick, boundary, [entry.job])(entry.job) ||
      !timely(entry, now) ||
      entry.used ||
      this.#current.get(position) !== entry
    )
      return;
    if (this.#plan.purpose === 'synthesize') this.#selected.set(entry.handle, entry);
    return { handle: entry.handle, report: projection(this.#plan, entry) };
  }

  /** The host supplies the part from the actual outgoing request. */
  consumed(handle: object, reader: object, actual: unknown, now: number) {
    const tick = { now, order: ++this.#order };
    const entry = this.#selected.get(handle);
    if (!entry || entry.origin.reader !== reader || !entry.data || entry.used) return false;
    const bytes = serialisedByteLength(actual);
    if (bytes === undefined || bytes > REVIEW_LIMITS.evidenceBytes) return false;
    const parsed = packet.safeParse(actual);
    if (
      !parsed.success ||
      JSON.stringify(parsed.data) !== JSON.stringify(projection(this.#plan, entry)) ||
      !available(entry, tick, 'use') ||
      !this.#dependencies(reader, tick, 'use', [entry.job])(entry.job) ||
      !timely(entry, now) ||
      !this.#selected.delete(handle)
    )
      return false;
    entry.used = true;
    return true;
  }

  verify(reader: object, now: number) {
    const tick = { now, order: ++this.#order };
    const checkpoint = this.#journal.length;
    const contributors = new Set<object>();
    let verified = 0,
      required = 0;
    const supported: string[] = [],
      differences: string[] = [],
      gaps: string[] = [],
      disputes: string[] = [],
      unused: string[] = [];
    for (const entry of this.#current.values()) {
      if (entry.origin.reader !== reader || !available(entry, tick, 'verify')) continue;
      if (this.#plan.purpose === 'inspect') available(entry, tick, 'inspect');
    }
    const valid = new Set<string>();
    for (const job of this.#plan.positions) {
      required += job.members.length;
      const entry = this.#current.get(job.id);
      if (
        !entry ||
        entry.origin.reader !== reader ||
        !timely(entry, now) ||
        !job.after.every((id) => valid.has(id))
      ) {
        gaps.push(job.id);
        continue;
      }
      const { disposition: decision, observations } = check(job, entry.references, entry.data);
      verified += observations;
      if (observations) contributors.add(entry.origin.owner);
      if (decision === 'missing') gaps.push(job.id);
      else if (decision === 'disputed') disputes.push(job.id);
      else {
        supported.push(job.id);
        valid.add(job.id);
        if (decision === 'different') differences.push(job.id);
        if (this.#plan.purpose === 'synthesize' && !entry.used) unused.push(job.id);
      }
    }
    if (this.#closed || checkpoint !== this.#journal.length)
      return {
        supported: [],
        differences: [],
        gaps: this.#plan.positions.map((position) => position.id),
        disputes: [],
        unused: [],
        complete: false,
        observations: { verified: 0, required, contributors: 0 },
      };
    return {
      observations: { verified, required, contributors: contributors.size },
      supported,
      differences,
      gaps,
      disputes,
      unused,
      complete: !this.#closed && !gaps.length && !disputes.length && !unused.length,
    };
  }
  close() {
    this.#closed = true;
    this.#current.clear();
    this.#selected.clear();
    this.#attempts.clear();
    this.#journal.length = 0;
  }
}
