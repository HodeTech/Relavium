/** ADR-0281. A bounded, live-only comparison of integer observations.
 * The host authenticates the lease, revision, audience and original
 * observations. A reporter supplies only its own claims. */
import { REVIEW_LIMITS, type ReviewPlan, type ReviewPosition } from '@relavium/shared';
import { z } from 'zod';

import { serialisedByteLength } from './size-bounds.js';
import type { ReviewLease, ReviewPool } from './review-pool.js';

const id = z
  .string()
  .max(96)
  .regex(/^[a-z0-9][a-z0-9_-]*$/u);
const reading = z
  .object({
    member: id,
    version: id,
    unit: id,
    value: z.number().int().safe(),
  })
  .strict();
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
interface Receipt {
  readonly lease: ReviewLease;
  readonly job: ReviewPosition;
  readonly origin: ReviewOrigin;
  readonly references: readonly ReviewReference[];
  readonly data: Report | undefined;
  readonly disposition: Disposition;
  readonly handle: object;
  withdrawn: boolean;
  used: boolean;
}
function check(
  job: ReviewPosition,
  references: readonly ReviewReference[],
  data: Report | undefined,
): Disposition {
  if (!data) return 'disputed';
  const byId = new Map(data.observations.map((item) => [item.member, item]));
  if (byId.size !== data.observations.length) return 'disputed';
  let missing = 0;
  let different = false;
  for (const reference of references) {
    const item = byId.get(reference.member);
    if (!item) {
      missing++;
      continue;
    }
    if (
      item.version !== reference.version ||
      item.value !== reference.value ||
      item.unit !== reference.unit
    )
      return 'disputed';
    different ||= item.value !== reference.baseline;
  }
  if (byId.size + missing !== job.members.length) return 'disputed';
  if (missing) return missing === 1 && data.verdict === 'incomplete' ? 'missing' : 'disputed';
  return data.verdict === (different ? 'different' : 'equal') ? data.verdict : 'disputed';
}
function pin(origin: ReviewOrigin): ReviewOrigin {
  const { owner, reader, assignment, revision, contentVersion, expires } = origin;
  return Object.freeze({
    owner,
    reader,
    assignment,
    revision,
    contentVersion,
    expires,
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
function available(entry: Receipt, now: number, boundary: Boundary) {
  if (entry.withdrawn) return false;
  if (!Number.isSafeInteger(now) || now < 0 || now >= entry.origin.expires) {
    entry.withdrawn = true;
    return false;
  }
  try {
    if (!entry.origin.current(boundary)) entry.withdrawn = true;
  } catch {
    entry.withdrawn = true;
  }
  return !entry.withdrawn;
}

/** Receipt handles remain internal. Observing a page or inspecting the
 * current local status never marks a report used by the final consumer. */
export class ReviewDelivery {
  readonly #plan: ReviewPlan;
  readonly #jobs = new Map<string, ReviewPosition>();
  readonly #current = new Map<string, Receipt>();
  readonly #attempts = new Set<number>();
  readonly #journal: Receipt[] = [];
  readonly #selected = new Map<object, Receipt>();
  #closed = false;

  constructor(private readonly pool: ReviewPool) {
    const plan = pool.plan;
    if (plan.positions.some((job) => job.when))
      throw new Error('This comparison requires an unconditional inventory.');
    this.#plan = plan;
    for (const job of plan.positions) this.#jobs.set(job.id, job);
  }

  /** Called by the physical owner once with its own live attempt. */
  capture(
    lease: ReviewLease,
    owner: ReviewOrigin,
    expected: readonly ReviewReference[],
    raw: unknown,
    now: number,
  ) {
    const reservation = this.pool.reservation(lease);
    if (!reservation) return;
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
    const origin = pin(owner);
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
      (!available(prior, now, 'verify') ||
        origin.reader !== prior.origin.reader ||
        JSON.stringify(references) !== JSON.stringify(prior.references))
    )
      return;
    const size = serialisedByteLength(raw);
    const parsed = size !== undefined && size <= cap ? result.safeParse(raw) : undefined;
    const data = parsed?.success ? parsed.data : undefined;
    const disposition = check(job, references, data);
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
      withdrawn: false,
      used: false,
    };
    if (
      (data && (serialisedByteLength(projection(plan, entry)) ?? Infinity) > cap) ||
      !available(entry, now, 'verify') ||
      this.#closed ||
      this.#attempts.has(lease.attempt) ||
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

  select(position: string, reader: object, now: number) {
    const entry = this.#current.get(position);
    if (
      !entry ||
      entry.origin.reader !== reader ||
      !entry.data ||
      entry.used ||
      (entry.disposition !== 'equal' && entry.disposition !== 'different') ||
      !available(entry, now, 'project') ||
      this.#current.get(position) !== entry
    )
      return;
    this.#selected.set(entry.handle, entry);
    return { handle: entry.handle, report: projection(this.#plan, entry) };
  }

  /** The host supplies the part from the actual outgoing request. */
  consumed(handle: object, reader: object, actual: unknown, now: number) {
    const entry = this.#selected.get(handle);
    if (!entry || entry.origin.reader !== reader || !entry.data || entry.used) return false;
    const bytes = serialisedByteLength(actual);
    if (bytes === undefined || bytes > REVIEW_LIMITS.evidenceBytes) return false;
    const parsed = packet.safeParse(actual);
    if (
      !parsed.success ||
      JSON.stringify(parsed.data) !== JSON.stringify(projection(this.#plan, entry)) ||
      !available(entry, now, 'use') ||
      !this.#selected.delete(handle)
    )
      return false;
    entry.used = true;
    return true;
  }

  verify(reader: object, now: number) {
    const supported: string[] = [],
      differences: string[] = [],
      gaps: string[] = [],
      disputes: string[] = [],
      unused: string[] = [];
    for (const job of this.#plan.positions) {
      const entry = this.#current.get(job.id);
      if (!entry || entry.origin.reader !== reader || !available(entry, now, 'verify')) {
        gaps.push(job.id);
        continue;
      }
      const decision = check(job, entry.references, entry.data);
      if (decision === 'missing') gaps.push(job.id);
      else if (decision === 'disputed') disputes.push(job.id);
      else {
        supported.push(job.id);
        if (decision === 'different') differences.push(job.id);
        if (this.#plan.purpose === 'synthesize' && !entry.used) unused.push(job.id);
      }
    }
    return {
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
