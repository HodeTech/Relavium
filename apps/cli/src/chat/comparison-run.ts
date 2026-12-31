import {
  assessReview,
  ReviewDelivery,
  ReviewPool,
  ReviewWindow,
  type BudgetGovernor,
  type PreEgressHook,
  type ReviewLease,
  type ReviewQuote,
} from '@relavium/core';
import { ComparisonCheck, type RootCheckPort, type Selection } from './comparison-check.js';
import { captureComparison, readComparison, type ComparisonRow } from './comparison.js';
import { FRAME_MS } from '../render/tui/tui-constants.js';
import type { DelegationTree } from '../delegation/host.js';

type Funds = NonNullable<ReturnType<BudgetGovernor['reserveReview']>>;
type Inventory = NonNullable<ReturnType<typeof captureComparison>>;
type Reading = {
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly notSent: boolean;
  readonly usageComplete: boolean;
  readonly costMicrocents: number;
  readonly text: string;
  readonly clipped: boolean;
};
export interface ComparisonCall {
  readonly row: ComparisonRow;
  readonly lease: ReviewLease;
  readonly operation: string;
  readonly current: () => boolean;
  /** The same reserved attempt must wait at every physical send boundary. */
  readonly dispatchHold: () => Promise<void> | undefined;
  readonly pressure: () => void;
  readonly uncertain: () => void;
  readonly preEgress: PreEgressHook;
  readonly signal: AbortSignal;
}
export interface ComparisonPort {
  readonly usageStopped?: () => boolean;
  readonly check?: RootCheckPort;
  readonly quote: ReviewQuote;
  readonly tree: Pick<DelegationTree, 'admit' | 'release'>;
  readonly window: ReviewWindow;
  readonly reserve: BudgetGovernor['reserveReview'];
  readonly residents: number;
  readonly deadline: number;
  readonly attemptMs: number;
  readonly now: () => number;
  /** Verify the original root, member grant, effort, connection and source. */
  readonly current: () => boolean;
  /** Resolve only after acknowledgement of actual child teardown. */
  readonly dispatch: (call: ComparisonCall) => Promise<Reading>;
}
type Waiting =
  | 'time remaining'
  | 'agent limit'
  | 'request limit'
  | 'spending paused'
  | 'new agents paused'
  | 'provider cooldown'
  | 'provider review'
  | 'budget'
  | 'interrupted'
  | 'usage unknown'
  | 'expired'
  | 'withdrawn';

export class ComparisonRun {
  readonly check: ComparisonCheck | undefined;
  readonly #host: ComparisonPort;
  readonly #reader: object;
  readonly #source: Inventory;
  readonly #pool: ReviewPool;
  readonly #delivery: ReviewDelivery;
  readonly #funds: Funds;
  readonly #resumeSpend = new Set<() => void>();
  readonly #listeners = new Set<() => void>();
  readonly #views = new Set<() => void>();
  readonly #outcomes = new Set<string>();
  #refresh: ReturnType<typeof setTimeout> | undefined;
  readonly #running = new Map<ReviewLease, { control: AbortController; expires: number }>();
  readonly #history: { lease: ReviewLease; state: string; cost: number; known: boolean }[] = [];
  #last: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #expiry: ReturnType<typeof setTimeout>;
  #advance: ReturnType<typeof setTimeout> | undefined;
  #closed = false;
  #stopped = false;
  #finished = false;
  #held = false;
  #paused = false;
  #cursor = 0;
  #spent = 0;
  #uncertain = false;
  #reason: Waiting | undefined;
  #resolve = () => {};
  readonly done = new Promise<void>((resolve) => {
    this.#resolve = resolve;
  });

  static start(port: ComparisonPort, text: string, approvedReplacement?: string) {
    const host = Object.freeze({ ...port, quote: Object.freeze({ ...port.quote }) });
    const now = host.now();
    const reader = Object.freeze({});
    const { quote, residents, attemptMs, deadline } = host;
    if (
      host.usageStopped?.() ||
      !host.current() ||
      !Number.isSafeInteger(deadline) ||
      deadline <= now ||
      deadline - now > 300000 ||
      !Number.isSafeInteger(attemptMs) ||
      attemptMs <= 0 ||
      quote.close !== 0
    )
      return;
    const source = captureComparison(text, reader, host.current, approvedReplacement);
    if (!source) return;
    const { inventory, plan } = source;
    let funds: Funds | undefined;
    let started = false;
    try {
      const attempts = plan.positions.length + Number(!!approvedReplacement);
      if (quote.attempts !== attempts) return;
      const evidenceBytes = 4096;
      const admitted = assessReview(plan, {
        inventory,
        now,
        preparationMicrocents: 0,
        reviewed: (candidate) =>
          candidate.source === inventory.id &&
          candidate.operation === plan.operation &&
          candidate.replacement === approvedReplacement &&
          host.current(),
        allowance: {
          attempts,
          requests: attempts,
          residents,
          deadline,
          questions: 0,
          microcents: quote.perAttempt * attempts,
          evidenceBytes: evidenceBytes * attempts,
        },
        close: { requests: 0, questions: 0, microcents: 0, durationMs: 0, evidenceBytes: 0 },
        quote: () => ({
          permission: reader,
          scope: 'inherited',
          validThrough: deadline,
          estimate: {
            requests: 1,
            questions: 0,
            microcents: quote.perAttempt,
            durationMs: attemptMs,
            evidenceBytes,
          },
        }),
      });
      if (admitted.state !== 'eligible' || !host.current()) return;
      const ordered = source.readAll();
      if (!ordered || ordered.length !== admitted.plan.positions.length) return;
      const lanes = [];
      for (const [index, job] of admitted.plan.positions.entries()) {
        const row = ordered[index];
        if (row?.member !== job.id) return;
        lanes.push({ id: job.id, branch: row.section, route: quote.provider, mayAsk: false });
      }
      const pool = new ReviewPool(admitted, lanes);
      if (host.usageStopped?.()) return;
      funds = host.reserve(quote);
      if (!funds || host.usageStopped?.() || !host.current() || !inventory.current()) return;
      const run = new ComparisonRun(host, reader, source, pool, funds, now);
      started = true;
      run.wake();
      return run;
    } finally {
      if (!started) {
        funds?.release();
        source.release();
      }
    }
  }
  private constructor(
    host: ComparisonPort,
    reader: object,
    source: Inventory,
    pool: ReviewPool,
    funds: Funds,
    now: number,
  ) {
    this.#host = host;
    this.#reader = reader;
    this.#source = source;
    this.#pool = pool;
    this.#delivery = new ReviewDelivery(pool);
    this.#funds = funds;
    this.check = host.check
      ? new ComparisonCheck(
          host,
          Object.freeze({ ...host.check }),
          (id) => this.#select(id),
          () => this.#publish(),
        )
      : undefined;
    this.#last = now;
    this.#expiry = setTimeout(() => this.close('expired'), Math.max(0, host.deadline - host.now()));
    this.#expiry.unref?.();
  }

  get operation() {
    return this.#pool.plan.operation;
  }
  subscribe(listener: () => void) {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
  /** A moving popup can accept a key only on a frame the host has
   * actually displayed. Leave time for that frame and one navigation
   * step between ordinary updates. Never retain a snapshot for replay. */
  subscribeDisplay(listener: () => void) {
    this.#views.add(listener);
    return () => {
      this.#views.delete(listener);
      if (!this.#views.size) this.#cancelRefresh();
    };
  }
  #cancelRefresh() {
    clearTimeout(this.#refresh);
    this.#refresh = undefined;
  }
  #notify(listeners: Set<() => void>) {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        listeners.delete(listener);
      }
    }
  }
  #publish(ordinary = false) {
    this.#notify(this.#listeners);
    if (ordinary && !this.#closed && !this.#finished && !this.#stopped) {
      if (this.#views.size && !this.#refresh) {
        this.#refresh = setTimeout(() => {
          this.#refresh = undefined;
          this.#notify(this.#views);
        }, 3 * FRAME_MS);
        this.#refresh.unref?.();
      }
      return;
    }
    this.#cancelRefresh();
    this.#notify(this.#views);
    if (this.#closed && this.#finished && !this.check?.busy) {
      this.#listeners.clear();
      this.#views.clear();
    }
  }
  #eligible() {
    if (this.#closed) return false;
    const now = this.#host.now();
    if (!Number.isSafeInteger(now) || now < this.#last || now >= this.#host.deadline) {
      this.close('expired');
      return false;
    }
    this.#last = now;
    try {
      if (this.#host.current() && !this.#closed) return true;
    } catch {
      /* unavailable */
    }
    this.close('withdrawn');
    return false;
  }
  /** Recheck a displayed page without rebuilding the delivery report. */
  available(): boolean {
    return this.#eligible();
  }
  #select(id: string): Selection | undefined {
    if (
      !this.#finished ||
      this.#stopped ||
      this.#held ||
      this.#paused ||
      this.#uncertain ||
      !this.#eligible()
    )
      return;
    const now = this.#last;
    const coverage = this.#delivery.verify(this.#reader, now);
    if (!coverage.supported.length) return;
    const { operation, source, generation, positions } = this.#pool.plan;
    const ordered = this.#source.readAll();
    if (!ordered || ordered.length !== positions.length) return;
    const rows = [];
    const answers = [id];
    const exceptions: string[] = [];
    for (const [index, item] of ordered.entries()) {
      const { section, member, version, unit, baseline: expected, value } = item;
      const job = positions[index];
      const lease = this.#history.findLast(({ lease }) => lease.position === member)?.lease;
      if (job?.id !== member || !lease || lease.generation !== generation) return;
      const base = {
        section,
        member,
        version,
        unit,
        expected,
        value,
        occurrence: job.occurrence,
        attempt: lease.attempt,
      };
      let verdict: string;
      if (coverage.supported.includes(member)) {
        const report = this.#delivery.select(member, this.#reader, now)?.report;
        const observation = report?.observations?.[0];
        verdict = value === expected ? 'equal' : 'different';
        if (
          !report ||
          report.position !== member ||
          report.operation !== operation ||
          report.source !== source ||
          report.generation !== generation ||
          report.attempt !== lease.attempt ||
          report.occurrence !== job.occurrence ||
          report.assignment !== 1 ||
          report.revision !== 1 ||
          report.contentVersion !== version ||
          report.recipient !== 'operator' ||
          report.purpose !== 'inspect' ||
          report.verdict !== verdict ||
          report.observations?.length !== 1 ||
          observation?.member !== member ||
          observation.version !== version ||
          observation.unit !== unit ||
          observation.value !== value
        )
          return;
        rows.push({
          ...base,
          observation: observation.value,
          assignment: report.assignment,
          revision: report.revision,
        });
      } else {
        verdict = coverage.disputes.includes(member) ? 'disputed' : 'missing';
        rows.push({ ...base, exception: verdict });
        exceptions.push(member + ' · ' + verdict);
      }
      answers.push(member + ' ' + version + ' ' + verdict);
    }
    if (!this.#eligible()) return;
    return {
      user: JSON.stringify({ id, operation, source, generation, rows }),
      answer: answers.join('\n'),
      exceptions,
      required: rows.length,
      supported: coverage.supported.length,
    };
  }
  inspect() {
    const visible = this.#eligible();
    const progress = this.#pool.inspect(this.#last);
    const coverage = visible ? this.#delivery.verify(this.#reader, this.#last) : undefined;
    return {
      checkUsage: this.check?.usage(),
      check:
        visible &&
        this.#finished &&
        !this.#stopped &&
        !this.#held &&
        !this.#paused &&
        !this.#uncertain &&
        coverage?.supported.length
          ? this.check?.inspect()
          : undefined,
      operation: this.operation,
      deadline: this.#host.deadline,
      finished: this.#finished,
      stopped: this.#stopped,
      paused: this.#paused,
      held: this.#held,
      reason: this.#reason,
      attempts: progress.attempts,
      active: progress.residents,
      required: progress.positions.length,
      reconciled: this.#cursor,
      observations: coverage?.observations,
      supported: coverage?.supported.length ?? 0,
      complete: coverage?.complete === true,
      differences: coverage?.differences ?? [],
      gaps: coverage?.gaps ?? [],
      disputes: coverage?.disputes ?? [],
      positions: visible ? progress.positions : [],
      history: visible ? this.#history.map((row) => ({ ...row })) : [],
      spent: this.#spent,
      remaining: this.#funds.remaining(),
      uncertain: this.#uncertain,
    };
  }
  inspectRow(member: string) {
    if (!this.#eligible()) return;
    const row = this.#source.read(member);
    const report = this.#delivery.select(member, this.#reader, this.#last)?.report;
    return row && { row, report };
  }
  hold(mode: 'starts' | 'spending', value: boolean) {
    if (!this.#eligible() || this.#stopped) return false;
    if (this.#finished) return mode === 'spending' && this.check?.hold(value) === true;
    if (mode === 'starts') this.#paused = value;
    else {
      this.#held = value;
      this.#funds.hold(value);
      if (!value) for (const wake of this.#resumeSpend) wake();
    }
    this.#pool.hold(this.#paused || this.#held);
    this.#reason = this.#held ? 'spending paused' : this.#paused ? 'new agents paused' : undefined;
    this.#publish();
    this.wake();
    return true;
  }
  stop(reason: Waiting = 'interrupted') {
    if (this.#stopped || this.#finished) return false;
    this.#stopped = true;
    this.#reason = reason;
    this.#pool.stop();
    // A missing receipt must not turn the other physical requests into
    // more unknowns. Keep their reservations through the final join.
    if (reason === 'usage unknown') {
      for (const wake of this.#resumeSpend) wake();
    } else {
      this.#funds.release();
      for (const { control } of this.#running.values()) control.abort();
    }
    if (!this.#running.size) this.#finish();
    this.#publish();
    return true;
  }
  close(reason: 'withdrawn' | 'expired' = 'withdrawn') {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#expiry);
    clearTimeout(this.#timer);
    clearTimeout(this.#advance);
    this.check?.close();
    this.#delivery.close();
    this.#source.release();
    this.#reason = reason;
    if (!this.stop(reason)) {
      for (const { control } of this.#running.values()) control.abort();
      this.#publish();
    }
  }
  async #awaitSpending(signal: AbortSignal) {
    while (this.#held && !this.#stopped && !signal.aborted) {
      await new Promise<void>((resolve) => {
        const wake = () => {
          this.#resumeSpend.delete(wake);
          signal.removeEventListener('abort', wake);
          resolve();
        };
        this.#resumeSpend.add(wake);
        signal.addEventListener('abort', wake, { once: true });
      });
    }
  }
  #finish() {
    if (this.#finished) return;
    // Settling the last outstanding call never lifts an operator hold
    // for a new paid check. The original result stays inspectable.
    if (this.#held || this.#paused) this.check?.close();
    this.#finished = true;
    this.#held = false;
    this.#paused = false;
    clearTimeout(this.#timer);
    clearTimeout(this.#advance);
    this.#funds.release();
    this.#resolve();
  }

  wake() {
    if (this.#closed || this.#finished || this.#advance) return;
    this.#advance = setTimeout(() => {
      this.#advance = undefined;
      try {
        this.#drain();
      } catch {
        this.stop();
      }
    }, 0);
    this.#advance.unref?.();
  }
  // Reserve the same serial upper bound as admission. Deduct only
  // time already consumed by an active reader. Waiting never renews it.
  #fits() {
    const { deadline, attemptMs, quote } = this.#host;
    let outstanding = (quote.attempts - this.#history.length - this.#running.size) * attemptMs;
    for (const { expires } of this.#running.values())
      outstanding += Math.max(0, expires - this.#last);
    return this.#last + outstanding < deadline;
  }
  #drain() {
    if (!this.#eligible() || this.#finished || this.#stopped) return;
    const host = this.#host;
    const { deadline, quote } = host;
    clearTimeout(this.#timer);
    const page = this.#delivery.reconcile(this.#cursor, this.#reader, this.#last);
    if (
      !page ||
      page.items.some(
        (item) =>
          item.state === 'blocked' || item.state === 'withdrawn' || item.state === 'expired',
      )
    ) {
      this.close();
      return;
    }
    const prior = this.#cursor;
    this.#cursor = page.next;
    if (page.more) {
      this.wake();
      return;
    }
    const before = this.#reason;
    this.#reason = undefined;
    const active = this.#running.size;
    const routes = new Set([quote.provider]);
    for (let n = 0; n < 4; n++) {
      const status = this.#pool.inspect(this.#last);
      const pending = status.positions.some((job) => job.state === 'ready');
      const repair =
        !pending &&
        !status.residents &&
        status.positions.some(
          (job) =>
            job.state === 'missing' &&
            job.id === this.#pool.plan.replacement &&
            status.attempts < quote.attempts,
        );
      if (!pending && !repair) {
        if (!status.residents) this.#finish();
        break;
      }
      if (host.usageStopped?.()) {
        // Do not abort another request whose receipt can still arrive.
        if (!this.#running.size) {
          this.stop('usage unknown');
          return;
        }
        this.#reason = 'usage unknown';
        break;
      }
      if (this.#held || this.#paused) {
        this.#reason = this.#held ? 'spending paused' : 'new agents paused';
        break;
      }
      if (!this.#fits()) {
        this.stop('time remaining');
        return;
      }
      if (!this.#funds.current()) {
        this.stop('budget');
        return;
      }
      if (status.residents >= host.residents) break;
      const send = {
        comparison: true as const,
        now: this.#last,
        deadline,
        current: true,
        held: false,
        priced: true,
      };
      const limit = host.window.inspect(send);
      if (limit.state !== 'ready') {
        if (limit.state === 'expired') {
          this.close('expired');
          return;
        }
        this.#reason =
          limit.state === 'busy'
            ? 'request limit'
            : limit.state === 'cooldown'
              ? 'provider cooldown'
              : 'provider review';
        break;
      }
      if (!host.tree.admit()) {
        this.#reason = 'agent limit';
        break;
      }
      const claim = { now: this.#last, routes, authorized: true };
      const lease = repair ? this.#pool.repair(claim) : this.#pool.claim(claim);
      if (!lease) {
        host.tree.release();
        this.stop();
        return;
      }
      const permit = host.window.acquire(send);
      if (permit.state !== 'ready') {
        host.tree.release();
        this.#pool.settle(lease, 'cancelled', this.#last);
        this.stop();
        return;
      }
      const control = new AbortController();
      this.#running.set(lease, { control, expires: this.#last + host.attemptMs });
      void this.#read(lease, control, permit.permit);
      if (this.#stopped || this.#closed || this.#held || this.#paused) break;
    }
    if (this.#closed) return;
    const remaining = Math.max(0, deadline - host.now());
    if (!this.#finished) {
      this.#timer = setTimeout(
        () => {
          if (this.#eligible()) this.wake();
        },
        Math.min(remaining, 1000),
      );
      this.#timer.unref?.();
    }
    if (
      this.#finished ||
      active !== this.#running.size ||
      before !== this.#reason ||
      prior !== this.#cursor
    )
      this.#publish(this.#history.length > 0 && before === this.#reason);
  }

  async #read(lease: ReviewLease, control: AbortController, permit: object) {
    const host = this.#host;
    const ticket = this.#funds.starts[lease.attempt - 1];
    const expires = Math.min(this.#last + host.attemptMs, host.deadline);
    const timer = setTimeout(() => control.abort(), Math.max(0, expires - host.now()));
    timer.unref?.();
    let admitted = false;
    let captured = false;
    let known = true;
    let cost = 0;
    let state = 'interrupted';
    let outcome: 'success' | 'cancelled' | 'uncertain' = 'cancelled';
    const current = () =>
      !this.#stopped &&
      !host.usageStopped?.() &&
      !control.signal.aborted &&
      this.#eligible() &&
      this.#last < expires &&
      this.#fits() &&
      host.window.current(permit) &&
      this.#funds.current() &&
      !!this.#pool.reservation(lease);
    try {
      const row = this.#source.read(lease.position);
      if (!ticket || !row || !current()) return;
      const result = await host.dispatch({
        lease,
        row,
        operation: this.operation,
        current,
        dispatchHold: () => (this.#held ? this.#awaitSpending(control.signal) : undefined),
        signal: control.signal,
        pressure: () => host.window.throttle(host.now()),
        uncertain: () => {
          this.#uncertain = true;
          this.stop('usage unknown');
        },
        preEgress: async (info) => {
          if (this.#held) await this.#awaitSpending(control.signal);
          if (this.#held || !current()) throw new Error('This reading cannot start.');
          const admission = await ticket.preEgress(info);
          if (this.#held) await this.#awaitSpending(control.signal);
          if (!admission || this.#held || !current()) {
            admission?.release();
            throw new Error('The reviewed call changed.');
          }
          admitted = true;
          return admission;
        },
      });

      known =
        result.usageComplete &&
        Number.isSafeInteger(result.costMicrocents) &&
        result.costMicrocents >= 0;
      if (Number.isSafeInteger(result.costMicrocents) && result.costMicrocents >= 0) {
        cost = result.costMicrocents;
        this.#spent += cost;
      }
      if (!known) {
        outcome = 'uncertain';
        this.#uncertain = true;
        state = 'usage unknown';
        this.stop('usage unknown');
        return;
      }
      if (cost > host.quote.perAttempt || !Number.isSafeInteger(this.#spent)) {
        this.stop('budget');
        return;
      }
      if (
        !admitted ||
        result.notSent ||
        result.status !== 'completed' ||
        !this.#eligible() ||
        this.#stopped ||
        control.signal.aborted ||
        this.#last >= expires
      )
        return;
      outcome = 'success';
      const disposition = this.#delivery.capture(
        lease,
        {
          owner: lease,
          reader: this.#reader,
          assignment: 1,
          revision: 1,
          contentVersion: row.version,
          expires: host.deadline,
          current: () => !this.#closed,
        },
        [
          {
            member: row.member,
            version: row.version,
            unit: row.unit,
            baseline: row.baseline,
            value: row.value,
          },
        ],
        result.clipped ? undefined : readComparison(row, result.text),
        this.#last,
      );
      if (disposition) {
        captured = true;
        state = disposition;
      }
    } catch {
      if (admitted) {
        outcome = 'uncertain';
        known = false;
        this.#uncertain = true;
        this.stop('usage unknown');
      }
    } finally {
      clearTimeout(timer);
      ticket?.release();
      if (!captured) this.#pool.settle(lease, 'cancelled', this.#last);
      this.#history.push({ lease, state, cost, known });
      this.#running.delete(lease);
      host.window.release(permit, outcome);
      host.tree.release();
      if (this.#stopped && !this.#running.size) this.#finish();
      // The first supported result, difference and gap each need
      // immediate feedback. So does the final straggler. Controls,
      // access changes and terminal settlement always publish directly.
      const repeated = this.#outcomes.has(state);
      this.#outcomes.add(state);
      this.#publish(repeated && this.#history.length + 1 < this.#pool.plan.positions.length);
      this.wake();
    }
  }
}
