import { REVIEW_LIMITS } from '@relavium/shared';
import type { PreEgressInfo } from './agent-turn.js';

export interface ReviewQuote {
  readonly provider: string;
  readonly model: string;
  readonly attempts: number;
  readonly perAttempt: number;
  /** Zero for an entirely local close. */
  readonly close: number;
}

/** A release always reserves a read and an answer per assignment.
 * Only a pre-reviewed, known-safe retry can use the separate extra call. */
export interface ReleaseQuote {
  readonly provider: string;
  readonly model: string;
  readonly assignments: number;
  readonly perRequest: number;
  readonly retry: boolean;
  /** ADR-0308. Only a renewal may add these reviewed assignments. */
  readonly replacements?: number;
}

function amount(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}

/** One immutable price ceiling per fresh reader on the same inherited
 * route. No charge or second balance. The governor supplies all spend
 * including admitted calls and conservative commitments. */
export class ReviewFunds {
  readonly #quote: ReviewQuote;
  readonly #starts = new Set<object>();
  readonly #answers = new Map<object, object>();
  readonly #waiting = new Map<object, object>();
  readonly #renewal = Object.freeze({});
  get renewal() {
    return this.#renewal;
  }
  replaces(key: object, quote: ReleaseQuote) {
    const extra = quote.replacements === undefined ? 1 : quote.replacements;
    return (
      this.#renewable &&
      key === this.#renewal &&
      this.#paired &&
      !this.#held &&
      !quote.retry &&
      quote.perRequest === this.#quote.perAttempt &&
      quote.provider === this.#quote.provider &&
      quote.model === this.#quote.model &&
      amount(extra) &&
      extra > 0 &&
      extra <= REVIEW_LIMITS.releaseReplacements &&
      quote.assignments === this.#answers.size + extra &&
      this.#startedPairs + quote.assignments <= REVIEW_LIMITS.attempts &&
      this.#starts.size === this.#answers.size * 2
    );
  }
  // Conditional pairs can be retired without starting. Count only
  // admitted reads against the physical ceiling at renewal.
  #startedPairs = 0;
  #opened = false;
  #paired = false;
  #close: object | undefined;
  #held = false;
  readonly #renewable: boolean;
  constructor(quote: ReviewQuote, renewable = true) {
    this.#renewable = renewable;
    this.#quote = Object.freeze({ ...quote });
  }
  open(cap: number, exposure: number) {
    const { provider, model, attempts, perAttempt, close } = this.#quote;
    if (
      this.#opened ||
      !model ||
      !provider ||
      !amount(attempts) ||
      (!attempts && !close) ||
      attempts > REVIEW_LIMITS.attempts ||
      !amount(perAttempt) ||
      !perAttempt ||
      !amount(close)
    )
      return;
    for (let i = 0; i < attempts; i++) this.#starts.add(Object.freeze({}));
    if (close) this.#close = Object.freeze({});
    if (!this.fits(cap, exposure)) {
      this.#starts.clear();
      this.#close = undefined;
      return;
    }
    this.#opened = true;
    return { starts: [...this.#starts], close: this.#close };
  }
  pair(cap: number, exposure: number, retry: boolean) {
    if (this.#quote.close || typeof retry !== 'boolean') return;
    const allocation = this.open(cap, exposure);
    if (!allocation?.starts.length) return;
    this.#paired = true;
    const pairs = allocation.starts.map((read) => {
      const answer = Object.freeze({});
      this.#starts.add(answer);
      this.#answers.set(read, answer);
      this.#waiting.set(answer, read);
      return { read, answer };
    });
    const extra = retry ? Object.freeze({}) : undefined;
    if (extra) this.#starts.add(extra);
    if (!this.fits(cap, exposure)) {
      this.#starts.clear();
      this.#answers.clear();
      this.#waiting.clear();
      this.#opened = this.#paired = false;
      return;
    }
    return { pairs, extra };
  }
  hold(held: boolean) {
    this.#held = held;
  }
  get remaining() {
    return this.#starts.size * this.#quote.perAttempt + (this.#close ? this.#quote.close : 0);
  }
  admitted(key: object) {
    const next = this.#answers.get(key);
    if (next) {
      this.#startedPairs++;
      this.#waiting.delete(next);
    }
    this.retire(key);
  }
  retire(key: object) {
    // A released or refused answer cannot leave a spendable first half.
    const read = this.#waiting.get(key);
    if (read) {
      this.#waiting.delete(key);
      this.#answers.delete(read);
      this.#starts.delete(read);
    }
    const next = this.#answers.get(key);
    this.#answers.delete(key);
    if (next && this.#waiting.delete(next)) this.#starts.delete(next);
    if (key === this.#close) this.#close = undefined;
    else this.#starts.delete(key);
  }
  bound(key: object) {
    return key === this.#close ? this.#quote.close : this.#quote.perAttempt;
  }
  accepts(key: object, info: PreEgressInfo, estimate: number) {
    return (
      !this.#held &&
      !this.#waiting.has(key) &&
      info.route === 'text' &&
      info.endpoint === 'official' &&
      info.provider === this.#quote.provider &&
      info.model === this.#quote.model &&
      !info.scopedSpend &&
      !info.mediaUnitsEstimate?.length &&
      !info.outputModalities?.some((modality) => modality !== 'text') &&
      amount(estimate) &&
      estimate > 0 &&
      (this.#starts.has(key)
        ? estimate <= this.#quote.perAttempt
        : key === this.#close && !this.#starts.size && estimate <= this.#quote.close)
    );
  }
  fits(cap: number, exposure: number) {
    if (
      !amount(exposure) ||
      !amount(cap) ||
      !cap ||
      !amount(this.remaining) ||
      exposure > cap - this.remaining
    )
      return false;
    if (this.#paired) {
      // Only a new assignment consumes a launch. Preserve every other
      // physical hold including outstanding answers and a possible retry.
      return (
        !this.#answers.size ||
        exposure + this.remaining - 2 * this.#quote.perAttempt < cap - Math.floor(cap / 10)
      );
    }
    // Exclude the last launch's own reservation and the later close.
    // Equality at the direct-launch threshold already blocks that start.
    return (
      !this.#starts.size ||
      exposure + (this.#starts.size - 1) * this.#quote.perAttempt < cap - Math.floor(cap / 10)
    );
  }
}
