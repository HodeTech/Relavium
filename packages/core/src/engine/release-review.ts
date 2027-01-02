import { ReviewAdmissionError } from './review-error.js';
import {
  REVIEW_LIMITS,
  ReleaseReviewSchema,
  releaseTests,
  ReleaseReturnSchema,
  type ReleaseObservation,
  type ReleaseRow,
} from '@relavium/shared';
import { z } from 'zod';
import { ReleaseAssignments } from './release-assignments.js';
import { compareObservations, readingSchema } from './review-coverage.js';
import { serialisedByteLength } from './size-bounds.js';

type Role = 'source' | 'comparison' | 'recheck' | 'test' | 'blind';
type Disposition = 'equal' | 'different' | 'missing' | 'disputed' | 'uncertain' | 'stopped';
type Allocation = ReturnType<ReleaseAssignments['inspect']>['targets'][number];
interface Work {
  readonly section: string;
  readonly row: ReleaseRow;
  readonly role: Role;
  readonly after?: string;
  readonly target?: Allocation;
}
export interface ReleaseLease {
  readonly assignment: number;
  readonly operation: string;
  readonly generation: number;
  readonly role: Role;
  readonly section: string;
  readonly subject: string;
  readonly occurrence: 1 | 2;
  readonly originals: readonly Readonly<ReleaseObservation>[];
  readonly expires: number;
}
type Dispute = 'reads' | 'report' | 'observations' | 'coverage' | 'verdict';
interface Entry {
  readonly work: Work;
  readonly lease: ReleaseLease;
  readonly activation: ReturnType<ReleaseAssignments['claim']>;
  state: Disposition | 'running';
  settlement?: {
    readonly dispute?: Dispute;
    readonly missing: readonly string[];
    readonly requests: number | undefined;
    readonly microcents: number | undefined;
  };
  revision: number;
}
export interface ReleaseReceipt {
  /** Verified by the host on this session and assignment before settlement. */
  readonly reads: readonly Readonly<ReleaseObservation>[];
  readonly answer: unknown;
  readonly uncertain: boolean;
  readonly requests: number;
  readonly microcents: number;
}
export interface ReleasePartial {
  readonly operation: string;
  readonly revision: number;
  readonly inventory: string;
  readonly recipient: string;
  readonly generation: number;
  readonly missing: readonly string[];
  readonly unchecked: readonly string[];
  readonly undecided: readonly string[];
}
interface Replacement {
  readonly failed: number;
  readonly subject: string;
  readonly occurrence: 1 | 2;
}
export interface ReleaseRepair {
  readonly replacements: readonly Replacement[];
  readonly operation: string;
  readonly revision: number;
  readonly failed: number;
  readonly required: number;
  readonly pending: number;
  readonly subject: string;
  readonly occurrence: 1 | 2;
  readonly expires: number;
}
export interface ReleaseLimit {
  readonly now: number;
  readonly expires: number;
  readonly residents: number;
  readonly tests?: readonly ReleaseObservation[];
  readonly attempts: number;
}
const supported = (state: Entry['state'] | undefined) => state === 'equal' || state === 'different';
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const measure = (actual: unknown, limit: number) =>
  (serialisedByteLength(actual) ?? Infinity) <= limit;
const readings = z.array(readingSchema).max(5);
function key(work: Work) {
  return work.role === 'recheck' ? 'check/' + work.row.id : work.row.id;
}
function verify(row: ReleaseRow, receipt: ReleaseReceipt) {
  const { originals } = row;
  const baseline = originals[0]?.value;
  if (baseline === undefined)
    throw new ReviewAdmissionError('invalid_review', 'Missing comparison baseline');
  const expected = originals.map((item, i) => ({
    ...item,
    baseline: i === 1 ? baseline : item.value,
  }));
  const observed = readings.safeParse(receipt.reads);
  const seen = compareObservations(expected, observed.success ? observed.data : []);
  const reads = seen.verified.size;
  const report = ReleaseReturnSchema.safeParse(receipt.answer);
  let dispute: Dispute | undefined;
  const reject = (reason: Dispute): Disposition => {
    dispute = reason;
    return 'disputed';
  };
  const decide = (): Disposition => {
    if (receipt.uncertain) return 'uncertain';
    if (!observed.success || seen.repeated || seen.foreign.length || seen.conflicts.length)
      return reject('reads');
    // A known local refusal before any send can only be retried through
    // a fresh operator decision. Never infer an omission from bad model text.
    if (!receipt.requests && !receipt.microcents && !reads && receipt.answer === undefined)
      return 'missing';
    if (!report.success || receipt.requests < 2) return reject('report');
    const claim = compareObservations(expected, report.data.observations);
    if (claim.conflicts.length || claim.foreign.length || claim.repeated)
      return reject('observations');
    if (reads === 4 && claim.missing.length === 1 && claim.missing[0] === seen.missing[0])
      return report.data.verdict === 'incomplete' ? 'missing' : reject('verdict');
    if (reads !== 5 || claim.missing.length) return reject('coverage');
    const verdict = claim.differences.length ? 'different' : 'equal';
    return verdict === report.data.verdict ? verdict : reject('verdict');
  };
  return { reads, result: decide(), missing: seen.missing, dispute };
}

/** ADR-0288. Synchronous transitions. The foreground host owns the
 * reviewed terms, read authority, ledger and transport. This book
 * cannot launch work, confer a grant or refund a physical attempt. */
export class ReleaseBook {
  readonly #base = new Map<string, Work>();
  readonly #current = new Map<string, Entry>();
  readonly #history: Entry[] = [];
  readonly #withdrawn = new Set<ReleaseLease>();
  readonly #allocations: ReleaseAssignments;
  readonly #residents: number;
  readonly #expires: number;
  readonly #operation: string;
  readonly #started: number;
  #now: number;
  #ceiling: number;
  #generation = 1;
  #repairCount = 0;
  #offered: ReturnType<typeof releaseTests>;
  #added = false;
  readonly #conditional: number;
  #revision = 1;
  readonly #inventory: string;
  readonly #recipient: string;
  #partial: ReleasePartial | undefined;
  #accepted = false;
  #repair: ReleaseRepair | undefined;
  readonly #replacements = new Set<Work>();
  readonly #sections = new Map<string, 'active' | 'paused' | 'stopped'>();
  readonly #order: string[] = [];
  readonly #queue = new Map<string, Work[]>();
  #cursor = 0;
  #moved = false;
  #running = 0;
  #requests = 0;
  #unknownExposure = false;
  #microcents = 0;
  #reads = 0;
  #hold = false;
  #stop: 'uncertain' | 'expired' | 'stopped' | 'withdrawn' | undefined;
  constructor(input: unknown, limit: ReleaseLimit) {
    if (
      !measure(
        limit.tests === undefined ? input : { input, tests: limit.tests },
        REVIEW_LIMITS.proposalBytes,
      )
    )
      throw new ReviewAdmissionError('review_capacity', 'Release inventory is too large.');
    const parsed = ReleaseReviewSchema.safeParse(input);
    if (!parsed.success)
      throw new ReviewAdmissionError('invalid_review', 'Invalid release inventory.');
    const plan = parsed.data;
    const { now, expires, attempts, residents, tests } = limit;
    this.#conditional = plan.sections.length;
    this.#offered = tests === undefined ? undefined : releaseTests(plan, tests);
    const reserved = this.#offered ? 2 : 0;
    if (
      !count(now) ||
      !count(expires) ||
      expires <= now ||
      !count(residents) ||
      residents < 1 ||
      residents > 4 ||
      (tests !== undefined && !this.#offered) ||
      attempts !== plan.sections.length * 10 + reserved
    )
      throw new ReviewAdmissionError(
        'review_capacity',
        'The release cannot fit the initial allowance.',
      );
    this.#started = now;
    this.#operation = plan.operation;
    this.#inventory = plan.inventory;
    this.#recipient = plan.recipient;
    this.#now = now;
    this.#expires = expires;
    this.#ceiling = attempts - reserved;
    this.#residents = residents;
    const sections = plan.sections.map(({ id, source, comparisons }) => {
      this.#sections.set(id, 'active');
      this.#base.set(source.id, { section: id, row: source, role: 'source' });
      for (const row of comparisons)
        this.#base.set(row.id, { section: id, row, role: 'comparison', after: source.id });
      return { section: id, members: comparisons.map((row) => row.id) };
    });
    this.#allocations = new ReleaseAssignments(sections);
    for (const { section } of sections) {
      this.#order.push(section);
      this.#queue.set(section, []);
    }
    for (const work of this.#base.values()) this.#queue.get(work.section)?.push(work);
  }
  #change() {
    this.#revision++;
    this.#repair = undefined;
    this.#partial = undefined;
  }
  #advance(now: number) {
    if (!count(now) || now < this.#now || now >= this.#expires) {
      if (count(now) && now >= this.#expires) this.#now = this.#expires;
      this.stop('expired');
      return false;
    }
    this.#now = now;
    return !this.#stop && !this.#accepted;
  }
  stop(reason: 'uncertain' | 'expired' | 'stopped' | 'withdrawn' = 'stopped') {
    if (reason === 'uncertain' && !this.#unknownExposure) {
      this.#unknownExposure = true;
      if (this.#stop) this.#change();
    }
    if (
      this.#stop === 'withdrawn' ||
      this.#stop === 'expired' ||
      (this.#stop && reason !== 'expired' && reason !== 'withdrawn')
    )
      return;
    this.#stop = reason;
    this.#change();
  }
  hold(state: boolean) {
    if (this.#stop || this.#accepted || state === this.#hold) return false;
    this.#hold = state;
    this.#change();
    return true;
  }
  branch(section: string, state: 'active' | 'paused' | 'stopped', now: number) {
    const previous = this.#sections.get(section);
    if (!this.#advance(now) || !previous || previous === 'stopped' || previous === state)
      return false;
    if (state !== 'active' && !this.#pending(this.#allocations.inspect()).has(section))
      return false;
    this.#sections.set(section, state);
    if (state === 'stopped') this.#endOfferIfIdle();
    if (state === 'stopped') {
      for (const work of this.#replacements)
        if (work.section === section) this.#replacements.delete(work);
    }
    this.#change();
    return true;
  }
  // A conditional check can still move to a section after its first
  // difference has been checked. A new repair needs its own approval.
  #pending(selection: ReturnType<ReleaseAssignments['inspect']>) {
    const pending = new Set<string>();
    // A recheck or an independent test can finish without advancing
    // selection. Neither should reopen controls on a completed section.
    let selecting = false;
    const include = (work: Work) => {
      pending.add(work.section);
      if (
        (work.role === 'source' || work.role === 'comparison') &&
        this.#sections.get(work.section) !== 'stopped'
      )
        selecting = true;
    };
    for (const work of this.#replacements) include(work);
    for (const { work, state } of this.#current.values()) if (state === 'running') include(work);
    for (const work of this.#base.values()) if (this.#eligible(work)) include(work);
    for (const target of selection.due) pending.add(target.section);
    if (!selection.settled && selection.unassigned && selecting) {
      // Treat all unknown comparisons as equal to get the most spare
      // checks any other section could receive. This grants no target.
      const first = new Set<string>();
      const extra: string[] = [];
      for (const id of selection.differences) {
        const work = this.#base.get(id);
        if (!work) continue;
        if (first.has(work.section)) extra.push(work.section);
        else first.add(work.section);
      }
      for (const section of extra.slice(0, this.#conditional - first.size)) pending.add(section);
    }
    return pending;
  }
  #eligible(work: Work) {
    return (
      this.#sections.get(work.section) !== 'stopped' &&
      !this.#current.has(work.row.id) &&
      (!work.after || supported(this.#current.get(work.after)?.state))
    );
  }
  #next(section: string, due: readonly Allocation[]): Work | undefined {
    if (this.#sections.get(section) !== 'active') return;
    for (const work of this.#queue.get(section) ?? []) if (this.#eligible(work)) return work;
    const target = due.find((t) => t.section === section);
    const base = target && this.#base.get(target.member);
    if (base && target) return { row: base.row, section, role: 'recheck', target };
    return undefined;
  }
  #ready(due = this.#allocations.inspect().due): Work | undefined {
    for (const work of this.#replacements)
      if (this.#sections.get(work.section) === 'active') return work;
    for (let i = 0; i < this.#order.length; i++) {
      const section = this.#order[(this.#cursor + i) % this.#order.length];
      const next = section && this.#next(section, due);
      if (next) return next;
    }
    return undefined;
  }
  // Only the unserved suffix can move. Never sort the selector's
  // inventory, change a running lease, or give a section a second turn.
  #remaining(due: readonly Allocation[]) {
    if (
      this.#stop ||
      this.#accepted ||
      !this.#hold ||
      this.#running ||
      this.#replacements.size ||
      this.#history.length >= this.#ceiling
    )
      return [];
    return this.#order.slice(this.#cursor).flatMap((section) => {
      const next = this.#next(section, due);
      return next ? [{ section, subject: next.row.id, role: next.role }] : [];
    });
  }
  prioritize(section: string, revision: number, now: number) {
    if (!this.#advance(now) || this.#revision !== revision || this.#moved) return false;
    const ready = this.#remaining(this.#allocations.inspect().due);
    if (!ready.slice(1).some((row) => row.section === section)) return false;
    const index = this.#order.indexOf(section, this.#cursor);
    this.#order.splice(index, 1);
    this.#order.splice(this.#cursor, 0, section);
    this.#moved = true;
    this.#change();
    return true;
  }
  // A global hold suppresses ready(), even after every remaining
  // original is blocked. Section pauses can still be lifted.
  #endOfferIfIdle() {
    if (!this.#offered || this.#running) return;
    for (const work of this.#base.values()) if (this.#eligible(work)) return;
    if (
      this.#allocations
        .inspect()
        .due.some((target) => this.#sections.get(target.section) !== 'stopped')
    )
      return;
    this.#offered = undefined;
  }
  /** Release the unaccepted supplement without changing the old inventory. */
  retireTests() {
    if (!this.#offered) return false;
    this.#offered = undefined;
    this.#change();
    return true;
  }
  /** ADR-0297. Append a fixed pair to fair service, never to selection.
   * Both independent answers must match the same deterministic originals. */
  addTests(revision: number, now: number) {
    if (
      !this.#advance(now) ||
      !this.#hold ||
      this.#running ||
      !this.#offered ||
      this.#revision !== revision ||
      this.#repairCount > 0
    )
      return false;
    const originals = [...this.#offered];
    const pair: Work[] = [
      { section: 'tests', role: 'test', row: { id: 'tests', originals } },
      { section: 'tests', role: 'blind', row: { id: 'blind-tests', originals } },
    ];
    for (const work of pair) this.#base.set(work.row.id, work);
    this.#sections.set('tests', 'active');
    this.#queue.set('tests', pair);
    this.#order.push('tests');
    this.#offered = undefined;
    this.#added = true;
    this.#ceiling += 2;
    this.#generation++;
    this.#change();
    return true;
  }
  claim(now: number) {
    if (
      !this.#advance(now) ||
      this.#hold ||
      this.#running >= this.#residents ||
      this.#history.length >= this.#ceiling
    )
      return;
    const work = this.#ready();
    if (!work) return;
    const replacement = this.#replacements.has(work);
    const activation = work.target
      ? this.#allocations.claim(work.target, this.#ceiling - this.#base.size, replacement)
      : undefined;
    if (work.target && !activation) return;
    const lease: ReleaseLease = Object.freeze({
      operation: this.#operation,
      assignment: this.#history.length + 1,
      generation: this.#generation,
      subject: work.row.id,
      role: work.role,
      section: work.section,
      occurrence: work.role === 'recheck' ? 2 : 1,
      originals: Object.freeze(work.row.originals.map((item) => Object.freeze({ ...item }))),
      expires: this.#expires,
    });
    const entry: Entry = {
      work,
      lease,
      activation,
      state: 'running',
      revision: (this.#current.get(key(work))?.revision ?? 0) + 1,
    };
    // A full batch consumes no extra service credit.
    const served = this.#order.indexOf(work.section);
    const next = (served + 1) % this.#order.length;
    if (served < this.#cursor || next === 0) this.#moved = false;
    this.#cursor = next;
    this.#running++;
    this.#replacements.delete(work);
    this.#current.set(key(work), entry);
    this.#history.push(entry);
    this.#change();
    return lease;
  }
  #retireReader(row: Entry) {
    if (this.#withdrawn.has(row.lease)) return;
    this.#withdrawn.add(row.lease);
    if (this.#current.get(key(row.work)) !== row) return;
    if (row.activation) this.#allocations.withdraw(row.activation);
    if (row.state !== 'running') {
      if (row.work.role === 'comparison')
        this.#allocations.record(row.work.row.id, row.revision + 1, 'missing');
      row.state = 'stopped';
    }
    this.#replacements.delete(row.work);
  }
  // Withdrawal can displace the first choice in a section or a spare
  // in another section. Keep dispatched evidence and its original cost.
  // A failed attempt must never give a new reader a stale selection.
  #displaced(row: Entry) {
    return (
      row.state === 'missing' && !!row.work.target && !this.#allocations.current(row.work.target)
    );
  }
  #retireDisplaced() {
    for (const work of this.#replacements)
      if (work.target && !this.#allocations.current(work.target)) this.#replacements.delete(work);
  }
  #retireDependents(lease: ReleaseLease) {
    if (lease.role === 'source') {
      this.#sections.set(lease.section, 'stopped');
      for (const child of this.#current.values())
        if (child.work.after === lease.subject) this.#retireReader(child);
    }
    if (lease.role !== 'source' && lease.role !== 'comparison') return;
    // A slot can be displaced without losing its original premise.
    // Only a check that used the denied comparison loses authority.
    for (const row of this.#current.values()) {
      const target = row.work.target;
      if (!target || this.#current.get(target.member)?.state !== 'stopped') continue;
      const affected =
        lease.role === 'source'
          ? row.lease.section === lease.section
          : target.member === lease.subject;
      if (affected) this.#retireReader(row);
    }
  }
  /** A producing reader lost permission. Invalidate only its conclusion
   * and premises derived from it. Preserve physical work until settlement. */
  withdraw(lease: ReleaseLease) {
    const entry = this.#history[lease.assignment - 1];
    if (entry?.lease !== lease || this.#withdrawn.has(lease)) return;
    this.#retireReader(entry);
    if (this.#current.get(key(entry.work)) === entry) {
      this.#retireDependents(lease);
      this.#retireDisplaced();
      if (this.#accepted) {
        this.#accepted = false;
        this.stop('stopped');
      }
      this.#endOfferIfIdle();
    }
    this.#change();
  }
  withdrawn(lease: ReleaseLease) {
    return this.#withdrawn.has(lease);
  }
  current(lease: ReleaseLease, now: number, settling = false) {
    const entry = this.#history[lease.assignment - 1];
    return (
      (this.#advance(now) || (settling && this.#stop === 'uncertain')) &&
      !this.#withdrawn.has(lease) &&
      entry?.lease === lease &&
      entry.state === 'running' &&
      this.#sections.get(lease.section) !== 'stopped'
    );
  }
  /** Called once after joining the physical requests and the reader's teardown.
   * A late settlement contributes usage but can never support a withdrawn answer. */
  settle(lease: ReleaseLease, receipt: ReleaseReceipt, now: number) {
    const entry = this.#history[lease.assignment - 1];
    if (entry?.lease !== lease || entry.state !== 'running') return false;
    const { work, activation } = entry;
    const live = this.current(lease, now, true);
    this.#running--;
    this.#change();
    const { requests, microcents } = receipt;
    const reliable =
      typeof receipt.uncertain === 'boolean' &&
      count(requests) &&
      requests <= 3 &&
      count(microcents) &&
      count(this.#microcents + microcents) &&
      this.#requests + requests <= REVIEW_LIMITS.physicalRequests;
    if (reliable) {
      this.#requests += requests;
      this.#microcents += microcents;
    }
    const { reads, result, missing, dispute } = measure(receipt.reads, 16384)
      ? verify(
          work.row,
          measure(receipt.answer, 32768) ? receipt : { ...receipt, answer: undefined },
        )
      : {
          reads: 0,
          result: 'disputed' as const,
          dispute: 'reads' as const,
          missing: work.row.originals.map((o) => o.member),
        };
    this.#reads += reads;
    const status =
      !reliable || receipt.uncertain || result === 'uncertain'
        ? 'uncertain'
        : !live
          ? 'stopped'
          : supported(result) && requests < 2
            ? 'disputed'
            : result;
    entry.state = status;
    entry.settlement = Object.freeze({
      ...(status === 'disputed' && dispute ? { dispute } : {}),
      missing: Object.freeze(missing),
      requests: reliable ? requests : undefined,
      microcents: reliable ? microcents : undefined,
    });
    if (status === 'uncertain') this.stop('uncertain');
    if (activation) this.#allocations.settle(activation, supported(status));
    if (work.role === 'comparison') {
      const observation = status === 'uncertain' || status === 'stopped' ? 'missing' : status;
      if (!this.#allocations.record(work.row.id, entry.revision, observation))
        throw new ReviewAdmissionError('invalid_review', 'Invalid comparison revision.');
      // Only a missing occurrence may be replaced. Once all primary
      // decisions settle the target set is final, even if a recheck
      // itself fails. A replacement already started remains charged.
      const selection = this.#allocations.inspect();
      if (selection.settled) {
        this.#offered = undefined;
        this.#ceiling = this.#base.size + selection.targets.length + this.#repairCount;
      }
    }
    this.#endOfferIfIdle();
    return true;
  }
  // ADR-0308. Price the whole recovery before granting a single new lease.
  #repairTerms():
    | 'used'
    | 'disputed'
    | 'capacity'
    | 'limit'
    | { gaps: Entry[]; required: number }
    | undefined {
    if (
      this.#stop ||
      this.#accepted ||
      this.#hold ||
      this.#running ||
      [...this.#sections.values()].some((s) => s !== 'active') ||
      this.#ready()
    )
      return;
    const current = [...this.#current.values()];
    if (current.some((e) => e.state === 'disputed')) return 'disputed';
    const gaps = current.filter((e) => e.state === 'missing' && !this.#displaced(e));
    if (!gaps.length) return;
    if (this.#repairCount) return 'used';
    if (gaps.length > REVIEW_LIMITS.releaseReplacements) return 'limit';
    const required = this.#ceiling + gaps.length;
    if (required > REVIEW_LIMITS.attempts) return 'capacity';
    return { gaps, required };
  }
  /** The host must display the entire change and reserve the remaining
   * assignment costs before committing this exact view. */
  repair(now: number) {
    if (!this.#advance(now)) return;
    const terms = this.#repairTerms();
    if (!terms || typeof terms === 'string') return;
    const { gaps, required } = terms;
    const replacements = Object.freeze(
      gaps.map(({ lease: { assignment, subject, occurrence } }) =>
        Object.freeze({ failed: assignment, subject, occurrence }),
      ),
    );
    const first = replacements[0];
    if (!first) return;
    this.#partial = undefined;
    this.#repair = Object.freeze({
      operation: this.#operation,
      revision: this.#revision,
      ...first,
      replacements,
      required,
      pending: required - this.#history.length,
      expires: this.#expires,
    });
    return this.#repair;
  }
  approve(view: ReleaseRepair, attempts: number, now: number) {
    if (
      !this.#advance(now) ||
      view !== this.#repair ||
      view.revision !== this.#revision ||
      attempts !== view.required
    )
      return false;
    const terms = this.#repairTerms();
    if (
      !terms ||
      typeof terms === 'string' ||
      terms.required !== attempts ||
      terms.gaps.some((gap, i) => gap.lease.assignment !== view.replacements[i]?.failed)
    )
      return false;
    for (const gap of terms.gaps) this.#replacements.add(gap.work);
    this.#repairCount = terms.gaps.length;
    this.#offered = undefined;
    this.#generation++;
    this.#ceiling = attempts;
    this.#change();
    return true;
  }
  disposition(lease: ReleaseLease) {
    const entry = this.#history[lease.assignment - 1];
    return entry?.lease === lease && entry.state !== 'running' ? entry.state : undefined;
  }
  evidence(assignment: number, now: number) {
    this.#advance(now);
    if (this.#stop === 'withdrawn' || this.#stop === 'expired' || !count(assignment)) return;
    const entry = this.#history[assignment - 1];
    if (!entry || !supported(entry.state) || this.#current.get(key(entry.work)) !== entry) return;
    return Object.freeze({ lease: entry.lease, verdict: entry.state });
  }
  partial(now: number) {
    if (
      !this.#advance(now) ||
      this.#running ||
      this.#hold ||
      [...this.#sections.values()].includes('paused') ||
      this.#ready()
    )
      return;
    const status = this.inspect(now);
    if (status.complete || !status.verified) return;
    const missing = [...this.#base.keys()].filter((id) => !supported(this.#current.get(id)?.state));
    this.#repair = undefined;
    this.#partial = Object.freeze({
      operation: this.#operation,
      inventory: this.#inventory,
      recipient: this.#recipient,
      generation: this.#generation,
      revision: this.#revision,
      missing: Object.freeze(missing),
      unchecked: Object.freeze(status.uncovered),
      undecided: Object.freeze(status.waiting),
    });
    return this.#partial;
  }
  acceptPartial(view: ReleasePartial, now: number) {
    if (!this.#advance(now) || !view || view !== this.#partial || view.revision !== this.#revision)
      return false;
    this.#change();
    this.#accepted = true;
    return true;
  }
  /** Detailed rows are for a local inspection frame. Keep the scheduler's
   * inner loop on the bounded summary. */
  progress(now: number) {
    const status = this.inspect(now);
    const visible = status.reason !== 'withdrawn' && status.reason !== 'expired';
    const history = visible
      ? this.#history
          .filter((entry) => !this.#withdrawn.has(entry.lease))
          .map((entry) => {
            const { lease, state, settlement, work } = entry;
            const displaced = this.#displaced(entry);
            return {
              attempt: lease.assignment,
              generation: lease.generation,
              section: lease.section,
              role: lease.role,
              subject: lease.subject,
              firstMissingRead: settlement?.missing.length
                ? 1 + lease.originals.findIndex((item) => item.member === settlement.missing[0])
                : undefined,
              occurrence: lease.occurrence,
              state,
              settlement,
              current: !displaced && this.#current.get(key(work)) === entry,
              ...(displaced ? { displaced: true } : {}),
              affected: work.role === 'source' ? 9 : 1,
            };
          })
      : [];
    const terms = this.#repairTerms();
    return {
      ...status,
      history,
      elapsedMs: this.#now - this.#started,
      primary: this.#base.size,
      conditional: this.#conditional,
      canRepair: typeof terms === 'object',
      repairBlock: typeof terms === 'string' ? terms : undefined,
    };
  }
  inspect(now: number) {
    this.#advance(now);
    const visible = this.#stop !== 'expired' && this.#stop !== 'withdrawn';
    const entries = [...this.#current.values()];
    const selection = this.#allocations.inspect();
    const pending = this.#pending(selection);
    const verified = visible ? entries.filter((e) => supported(e.state)).length : 0;
    const missing = entries
      .filter((e) => (e.state === 'missing' && !this.#displaced(e)) || e.state === 'disputed')
      .map((e) => e.lease.assignment);
    const required = this.#base.size + selection.differences.length;
    return {
      operation: this.#operation,
      revision: this.#revision,
      generation: this.#generation,
      attempts: this.#history.length,
      ceiling: this.#ceiling,
      testOffer: this.#stop || this.#accepted ? undefined : this.#offered,
      testsAdded: visible && this.#added,
      testDifference:
        visible &&
        this.#added &&
        this.#current.get('tests')?.state === 'different' &&
        this.#current.get('blind-tests')?.state === 'different',
      requests: this.#requests,
      unknownExposure: this.#unknownExposure,
      running: this.#running,
      service: this.#remaining(selection.due),
      moved: visible && this.#moved,
      sections: visible
        ? [...this.#sections].map(([section, state]) => ({
            section,
            state,
            pending: pending.has(section),
          }))
        : [],
      blocked: visible
        ? [...this.#base.values()]
            .filter(
              (work) =>
                !this.#current.has(work.row.id) &&
                (this.#sections.get(work.section) === 'stopped' ||
                  (work.after && !supported(this.#current.get(work.after)?.state))),
            )
            .map((work) => work.row.id)
        : [],
      held: this.#hold,
      reason: this.#stop,
      expiredSummary:
        this.#stop === 'expired'
          ? {
              unresolvedSections:
                selection.waiting.length +
                Number(
                  this.#added &&
                    (!supported(this.#current.get('tests')?.state) ||
                      !supported(this.#current.get('blind-tests')?.state)),
                ),
              undecided: selection.settled ? 0 : selection.unassigned,
              missing: missing.length,
              unchecked: selection.uncovered.length,
            }
          : undefined,
      remainingMs: visible ? this.#expires - this.#now : 0,
      microcents: this.#microcents,
      reads: this.#reads,
      verified,
      observations: verified * 5,
      partialAccepted: visible && this.#accepted,
      required: visible ? required : 0,
      missing: visible ? missing : [],
      waiting: visible ? selection.waiting : [],
      differences: visible ? selection.differences : [],
      selected: visible ? selection.targets.map((item) => item.member) : [],
      checked: visible ? selection.checked : [],
      uncovered: visible ? selection.uncovered : [],
      unassigned: visible && !selection.settled ? selection.unassigned : 0,
      ready: !this.#stop && !this.#accepted && !this.#hold && !!this.#ready(selection.due),
      complete:
        !this.#stop &&
        !this.#running &&
        selection.settled &&
        !selection.uncovered.length &&
        verified === required,
    };
  }
}
