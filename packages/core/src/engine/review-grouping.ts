/** ADR-0288. A grouping changes who collects pending evidence. It
 * cannot edit the obligations or create capabilities. This control
 * owns the assignments of an isolated, divisible review only. */
import { ReviewAdmissionError } from './review-error.js';
import { REVIEW_LIMITS as limits, type ReviewPosition } from '@relavium/shared';
import type { assessReview } from './review-admission.js';

type Accepted = Extract<ReturnType<typeof assessReview>, { state: 'eligible' }>;
type Batch = readonly string[];
interface Assignment {
  readonly attempt: number;
  readonly generation: number;
  readonly batch: Batch;
}
interface Measurement {
  readonly durationMs: number;
  readonly sharedInputs: number;
  readonly toolRounds: number;
  readonly peakBytes: number;
  readonly communicationMicrocents: number;
  readonly verificationMicrocents: number;
  readonly microcents: number;
}
/** A host issues a new stamp on a grant, answer, hold, scope, spend,
 * forecast or delivery change. Remaining capacity excludes occupied
 * slots and the mandatory final verification and close. */
interface Window {
  readonly stamp: object;
  readonly now: number;
  readonly authorized: boolean;
  readonly pendingMicrocents: number;
  readonly closeMs: number;
}
interface Estimate {
  readonly microcents: number;
  readonly durationMs: number;
}
interface Proposal {
  readonly estimates: readonly Estimate[];
  readonly revision: number;
  readonly generation: number;
  readonly before: readonly Batch[];
  readonly after: readonly Batch[];
  readonly sample: Readonly<Measurement> & { readonly errors: number; readonly items: number };
  readonly revisionMicrocents: number;
  readonly savingMicrocents: number;
  readonly pendingMicrocents: number;
  readonly closeBy: number;
}

const natural = (n: number) => Number.isSafeInteger(n) && n >= 0;
function valid(m: Measurement) {
  return (
    [
      m.durationMs,
      m.sharedInputs,
      m.toolRounds,
      m.peakBytes,
      m.communicationMicrocents,
      m.verificationMicrocents,
      m.microcents,
    ].every(natural) && m.communicationMicrocents + m.verificationMicrocents <= m.microcents
  );
}
function compatible(a: ReviewPosition, b: ReviewPosition) {
  return (
    a.role === b.role &&
    a.predicate === b.predicate &&
    a.method === b.method &&
    a.method !== 'independent' &&
    JSON.stringify(a.choice) === JSON.stringify(b.choice)
  );
}
export class ReviewGrouping {
  readonly #positions = new Map<string, ReviewPosition>();
  readonly #live = new Set<Assignment>();
  readonly #settled = new Map<
    string,
    { readonly assignment: Assignment; readonly verified: boolean }
  >();
  readonly #admitted: Accepted;
  readonly #root: object;
  readonly #bound: number;
  readonly #audience = new Map<string, object>();
  #sample = {
    durationMs: 0,
    sharedInputs: 0,
    toolRounds: 0,
    peakBytes: 0,
    communicationMicrocents: 0,
    verificationMicrocents: 0,
    microcents: 0,
    items: 0,
    errors: 0,
  };
  #pending: readonly Batch[];
  #estimates: readonly Estimate[];
  #generation: number;
  #revision = 0;
  #attempts = 0;
  #proposals = 0;
  #lastSample = 0;
  #revisionCost = 0;
  #clock: number;
  #closed = false;
  #offer: { readonly view: Proposal; readonly stamp: object; readonly closeMs: number } | undefined;
  constructor(
    admitted: Accepted,
    root: object,
    bound: number,
    audiences: ReadonlyMap<string, object>,
    initial: readonly Batch[] = admitted.plan.positions.map((p) => [p.id]),
  ) {
    if (admitted.residency)
      throw new ReviewAdmissionError('review_capacity', 'Resident leads cannot be regrouped.');
    if (
      !natural(bound) ||
      bound > limits.generations - admitted.plan.generation ||
      admitted.plan.replacement
    )
      throw new ReviewAdmissionError('review_capacity', 'Invalid discovery bound or contingency.');
    this.#root = root;
    this.#bound = bound;
    this.#admitted = admitted;
    this.#generation = admitted.plan.generation;
    this.#clock = admitted.start;
    for (const p of admitted.plan.positions) {
      const authority = audiences.get(p.id);
      if (!authority || p.when)
        throw new ReviewAdmissionError(
          'review_authority',
          'Expected unconditional work with named readers.',
        );
      this.#positions.set(p.id, p);
      this.#audience.set(p.id, authority);
    }
    const batches = this.#partition(initial);
    if (!batches)
      throw new ReviewAdmissionError('invalid_review', 'Incompatible initial assignments.');
    this.#pending = batches;
    // Before a measured revision, preserve the independent reservation
    // for each member, including when several are collected together.
    const quotes = new Map(admitted.plan.positions.map((p, i) => [p.id, admitted.reservations[i]]));
    this.#estimates = batches.map((batch) => {
      let microcents = 0,
        durationMs = 0;
      for (const id of batch) {
        const quote = quotes.get(id);
        if (!quote) throw new ReviewAdmissionError('review_capacity', 'Missing forecast.');
        microcents += quote.microcents;
        durationMs += quote.durationMs;
      }
      return { microcents, durationMs };
    });
  }

  #partition(next: readonly Batch[]) {
    if (!next.length || next.length > this.#positions.size) return;
    const remaining = new Set(this.#positions.keys());
    for (const id of this.#settled.keys()) remaining.delete(id);
    for (const lease of this.#live) for (const id of lease.batch) remaining.delete(id);
    const partition: Batch[] = [];
    for (const group of next) {
      if (!group.length || group.length > remaining.size) return;
      const first = group[0];
      const base = first && this.#positions.get(first);
      if (!base) return;
      // Check edges against the whole unassigned suffix, including
      // this batch. Contracting a DAG can introduce a cycle.
      for (const id of group) {
        const p = this.#positions.get(id);
        if (
          !p ||
          p.after.some((k) => remaining.has(k)) ||
          this.#audience.get(id) !== this.#audience.get(base.id) ||
          (id !== base.id && !compatible(p, base))
        )
          return;
      }
      for (const id of group) if (!remaining.delete(id)) return;
      partition.push(Object.freeze([...group]));
    }
    if (!remaining.size) return Object.freeze(partition);
    return undefined;
  }

  #available(window: Window) {
    if (
      !natural(window.now) ||
      window.now < this.#clock ||
      window.now >= this.#admitted.expires ||
      !window.authorized
    )
      this.stop();
    if (this.#closed) return false;
    this.#clock = window.now;
    return (
      natural(window.pendingMicrocents) &&
      natural(window.closeMs) &&
      window.now + window.closeMs < this.#admitted.expires
    );
  }
  #touch() {
    this.#revision++;
    this.#offer = undefined;
  }
  stop() {
    if (!this.#closed) this.#touch();
    this.#closed = true;
  }
  claim(window: Window) {
    if (!this.#available(window) || this.#live.size >= this.#admitted.summary.residents) return;
    const batch = this.#pending.find((group) =>
      group.every((id) =>
        this.#positions.get(id)?.after.every((k) => this.#settled.get(k)?.verified),
      ),
    );
    if (!batch) return;
    let remaining = 0,
      duration = 0;
    for (const estimate of this.#estimates) {
      remaining += estimate.microcents;
      duration += estimate.durationMs;
    }
    if (
      remaining > window.pendingMicrocents ||
      window.now + duration + window.closeMs >= this.#admitted.expires
    )
      return;
    const ticket = Object.freeze({
      attempt: ++this.#attempts,
      generation: this.#generation,
      batch,
    });
    this.#estimates = this.#estimates.filter((_, i) => this.#pending[i] !== batch);
    this.#pending = Object.freeze(this.#pending.filter((g) => g !== batch));
    this.#live.add(ticket);
    this.#touch();
    return ticket;
  }

  settle(lease: Assignment, verified: ReadonlySet<string>, usage: Measurement, window: Window) {
    if (!this.#live.has(lease) || !valid(usage)) return false;
    const m = this.#sample;
    const usable =
      this.#available(window) &&
      verified.size <= lease.batch.length &&
      [...verified].every((id) => lease.batch.includes(id));
    const sample = {
      durationMs: m.durationMs + usage.durationMs,
      sharedInputs: m.sharedInputs + usage.sharedInputs,
      toolRounds: m.toolRounds + usage.toolRounds,
      peakBytes: Math.max(m.peakBytes, usage.peakBytes),
      communicationMicrocents: m.communicationMicrocents + usage.communicationMicrocents,
      verificationMicrocents: m.verificationMicrocents + usage.verificationMicrocents,
      microcents: m.microcents + usage.microcents,
      items: m.items + lease.batch.length,
      errors: m.errors + lease.batch.length - (usable ? verified.size : 0),
    };
    if (!valid(sample)) return false;
    this.#sample = sample;
    for (const id of lease.batch)
      this.#settled.set(id, { assignment: lease, verified: usable && verified.has(id) });
    this.#live.delete(lease);
    this.#touch();
    return true;
  }

  propose(
    root: object,
    revision: number,
    next: readonly Batch[],
    window: Window,
    forecast: {
      readonly revisionMicrocents: number;
      readonly beforeMicrocents: number;
      readonly estimates: readonly Estimate[];
      readonly afterMicrocents: number;
      readonly durationMs: number;
    },
  ) {
    if (
      root !== this.#root ||
      revision !== this.#revision ||
      !this.#available(window) ||
      this.#proposals >= this.#bound ||
      !this.#pending.length ||
      this.#sample.items <= this.#lastSample ||
      this.#sample.errors === this.#sample.items
    )
      return;
    this.#proposals++;
    this.#touch();
    const after = this.#partition(next);
    const { revisionMicrocents, beforeMicrocents, afterMicrocents, durationMs } = forecast;
    if (
      !after ||
      forecast.estimates.length !== after.length ||
      JSON.stringify(after) === JSON.stringify(this.#pending) ||
      ![revisionMicrocents, beforeMicrocents, afterMicrocents, durationMs].every(natural) ||
      !durationMs ||
      beforeMicrocents <= afterMicrocents + revisionMicrocents ||
      afterMicrocents + revisionMicrocents > window.pendingMicrocents ||
      !natural(this.#revisionCost + revisionMicrocents) ||
      window.now + durationMs + window.closeMs >= this.#admitted.expires
    )
      return;
    const estimates: Estimate[] = [];
    let cost = 0,
      duration = 0;
    for (const estimate of forecast.estimates) {
      if (!estimate) return;
      const { microcents, durationMs: time } = estimate;
      if (!natural(microcents) || !natural(time) || !time) return;
      cost += microcents;
      duration += time;
      estimates.push(Object.freeze({ microcents, durationMs: time }));
    }
    if (cost !== afterMicrocents || duration !== durationMs) return;
    const view = Object.freeze({
      estimates: Object.freeze(estimates),
      revision: this.#revision,
      generation: this.#generation + 1,
      before: this.#pending,
      after,
      sample: Object.freeze({ ...this.#sample }),
      revisionMicrocents,
      savingMicrocents: beforeMicrocents - afterMicrocents - revisionMicrocents,
      pendingMicrocents: window.pendingMicrocents,
      closeBy: this.#admitted.expires - window.closeMs - durationMs,
    });
    this.#offer = { view, stamp: window.stamp, closeMs: window.closeMs };
    return view;
  }

  decide(view: Proposal, approved: boolean, window: Window) {
    const offer = this.#offer;
    if (!offer || offer.view !== view) return 'stale';
    this.#touch();
    if (
      !this.#available(window) ||
      window.stamp !== offer.stamp ||
      window.closeMs !== offer.closeMs ||
      window.pendingMicrocents !== view.pendingMicrocents ||
      window.now >= view.closeBy
    )
      return 'stale';
    if (!approved) return 'declined';
    this.#lastSample = view.sample.items;
    this.#generation = view.generation;
    this.#pending = view.after;
    this.#estimates = view.estimates;
    this.#revisionCost += view.revisionMicrocents;
    return 'accepted';
  }

  inspect() {
    const discovery = this.#closed
      ? 'closed'
      : !this.#pending.length
        ? 'allocated'
        : this.#proposals >= this.#bound
          ? 'bound'
          : this.#sample.items <= this.#lastSample || this.#sample.errors === this.#sample.items
            ? 'needs-evidence'
            : 'open';
    return {
      revision: this.#revision,
      generation: this.#generation,
      attempts: this.#attempts,
      discovery,
      revisionMicrocents: this.#revisionCost,
      pending: this.#pending,
      live: [...this.#live],
      sample: { ...this.#sample },
      settled: [...this.#settled].map(([id, entry]) => ({ id, ...entry })),
    };
  }
}
