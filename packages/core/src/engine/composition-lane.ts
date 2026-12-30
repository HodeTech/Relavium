import type { AbortSignalLike, AllowanceQuote } from '@relavium/shared';
import type { PreEgressInfo } from './agent-turn.js';
import {
  BudgetExceededError,
  BudgetPauseError,
  type BudgetAdmission,
  type BudgetGovernor,
} from './budget-governor.js';
import type { DispatchAllowanceToken } from './dispatch-allowance.js';

interface Owner {
  readonly runId: string;
  readonly governor: BudgetGovernor;
  readonly limit: number;
  readonly current: () => boolean;
  readonly pause: boolean;
  readonly authority?: () => boolean;
}
export interface TreeAllowance {
  readonly tokens: ReadonlyMap<BudgetGovernor, DispatchAllowanceToken>;
  readonly close: () => void;
}
interface Attempt {
  readonly current: () => boolean;
  readonly signal: AbortSignalLike;
  readonly checkedAuthority?: () => boolean;
  readonly allowance?: TreeAllowance;
}
const unavailable = () =>
  new BudgetExceededError(
    0,
    0,
    undefined,
    'This workflow request is no longer eligible.',
    'allowance_owner_invalid',
  );

class SharedAdmissions {
  readonly waiters = new Set<() => void>();
  /** Serialize quote, debit and insertion. Release before any physical call or user decision. */
  tail = Promise.resolve();
  failed = false;
  async serial<T>(action: () => Promise<T>): Promise<T> {
    const prior = this.tail;
    let done = () => {};
    this.tail = new Promise<void>((resolve) => {
      done = resolve;
    });
    await prior;
    try {
      return await action();
    } finally {
      done();
    }
  }
  track(governor: BudgetGovernor) {
    void this.serial(async () => {
      try {
        await governor.flushCommitments();
      } catch {
        this.failed = true;
      }
    });
  }
}

/** An invocation owns a local ceiling and borrows the live ancestor ceilings.
 * Waiting for a child never acquires a request permit. */
export class CompositionLane {
  readonly #root: SharedAdmissions;
  readonly #chain: readonly CompositionLane[];
  readonly #owner: Owner;
  #active = 0;
  constructor(owner: Owner, parent?: CompositionLane) {
    if (!Number.isSafeInteger(owner.limit) || owner.limit <= 0) throw unavailable();
    this.#owner = owner;
    this.#root = parent ? parent.#root : new SharedAdmissions();
    this.#chain = parent ? [...parent.#chain, this] : [this];
  }
  get runId() {
    return this.#owner.runId;
  }
  activate(
    nodeId: string,
    dispatchId: number,
    amountMicrocents: number,
    quote: AllowanceQuote | undefined,
    isLive: () => boolean,
  ): TreeAllowance {
    const tokens = new Map<BudgetGovernor, DispatchAllowanceToken>();
    const close = () => {
      for (const [governor, token] of tokens) governor.closeDispatchAllowance(token);
    };
    const owners = quote?.limitingRunIds;
    if (
      !owners?.length ||
      !quote ||
      quote.amount.kind !== 'representable' ||
      quote.amount.microcents !== amountMicrocents
    )
      throw unavailable();
    try {
      for (const leg of this.#chain) {
        const { runId, governor, pause } = leg.#owner;
        if (!owners.includes(runId)) continue;
        if (!pause) throw unavailable();
        tokens.set(
          governor,
          governor.activateDispatchAllowance({
            nodeId: this.runId + '/' + nodeId,
            dispatchId,
            amountMicrocents,
            quote,
            isLive,
          }),
        );
      }
      if (tokens.size !== owners.length) throw unavailable();
      return { tokens, close };
    } catch (error) {
      close();
      throw error;
    }
  }
  /** Also checked after asynchronous provider preparation and before a gate commits. */
  current(checked?: () => boolean): boolean {
    const seen = new Set([checked]);
    for (const leg of this.#chain) {
      const { authority } = leg.#owner;
      if (!authority || seen.has(authority)) continue;
      seen.add(authority);
      if (!authority()) return false;
    }
    return !this.#root.failed && this.#chain.every((leg) => leg.#owner.current());
  }

  #ready(attempt: Attempt) {
    if (
      attempt.signal.aborted ||
      !attempt.current() ||
      !this.current(attempt.checkedAuthority) ||
      attempt.signal.aborted
    )
      throw unavailable();
  }
  #slot(signal: AbortSignalLike): Promise<() => void> {
    const { waiters } = this.#root;
    return new Promise((resolve, reject) => {
      const retire = () => {
        waiters.delete(wake);
        signal.removeEventListener('abort', wake);
      };
      const wake = () => {
        if (signal.aborted) {
          retire();
          reject(unavailable());
          return;
        }
        if (this.#chain.some((leg) => leg.#active >= leg.#owner.limit)) return;
        retire();
        for (const leg of this.#chain) leg.#active++;
        resolve(() => {
          for (const leg of this.#chain) leg.#active--;
          for (const next of waiters) next();
        });
      };
      waiters.add(wake);
      signal.addEventListener('abort', wake);
      wake();
    });
  }
  async admit(info: PreEgressInfo, attempt: Attempt): Promise<BudgetAdmission> {
    if (info.route !== 'text' || info.endpoint !== 'official') throw unavailable();
    this.#ready(attempt);
    const release = await this.#slot(attempt.signal);
    const reserved: BudgetAdmission[] = [];
    try {
      await this.#root.serial(async () => {
        this.#ready(attempt);
        const paused: Owner[] = [];
        for (const leg of this.#chain) {
          const { governor } = leg.#owner;
          const verdict = governor.evaluatePreEgress(info);
          if (verdict.kind === 'fail') throw verdict.error;
          if (verdict.kind === 'pause' && !attempt.allowance?.tokens.has(governor))
            paused.push(leg.#owner);
        }
        const first = paused[0];
        if (first) {
          // A new overage during a previously approved dispatch cannot
          // renew its original allowance by parking and starting over.
          if (attempt.allowance) throw unavailable();
          try {
            const admission = await first.governor.checkPreEgress(info);
            admission?.release();
            throw unavailable();
          } catch (error) {
            if (!(error instanceof BudgetPauseError) || error.allowanceQuote?.kind !== 'quoted')
              throw error;
            throw new BudgetPauseError(
              error.spentMicrocents,
              error.limitMicrocents,
              error.thresholdPct,
              {
                kind: 'quoted',
                quote: {
                  ...error.allowanceQuote.quote,
                  limitingRunIds: paused.map((o) => o.runId),
                },
              },
            );
          }
        }
        for (const leg of this.#chain) {
          const { governor } = leg.#owner;
          const admission = await governor.checkPreEgress(
            info,
            attempt.allowance?.tokens.get(governor),
            leg !== this,
          );
          if (admission) reserved.push(admission);
          else if (leg === this) {
            const amount = reserved.at(-1)?.reservedMicrocents;
            if (amount !== undefined) {
              const origin = governor.retainTreeEstimate(info.model, amount);
              if (origin) reserved.push(origin);
            }
          }
          this.#ready(attempt);
        }
      });
      this.#ready(attempt);
      let done = false;
      const end = (apply: (admission: BudgetAdmission) => void) => {
        if (done) return;
        for (const item of reserved) apply(item);
        done = true;
        release();
      };
      const amount = reserved.at(-1)?.reservedMicrocents;
      return {
        ...(amount === undefined ? {} : { reservedMicrocents: amount }),
        settle: (value) => end((item) => item.settle(value)),
        settleAtReservedEstimate: (origin) => {
          if (done) return;
          this.#root.track(this.#owner.governor);
          end((item) => item.settleAtReservedEstimate(origin));
        },
        release: () => end((item) => item.release()),
      };
    } catch (error) {
      for (const item of reserved) item.release();
      release();
      throw error;
    }
  }
}
