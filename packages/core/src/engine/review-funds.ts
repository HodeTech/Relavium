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

function amount(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}

/** One immutable price ceiling per fresh reader on the same inherited
 * route. No charge or second balance. The governor supplies all spend
 * including admitted calls and conservative commitments. */
export class ReviewFunds {
  readonly #quote: ReviewQuote;
  readonly #starts = new Set<object>();
  #close: object | undefined;
  #held = false;
  constructor(quote: ReviewQuote) {
    this.#quote = Object.freeze({ ...quote });
  }
  open(cap: number, exposure: number) {
    const { provider, model, attempts, perAttempt, close } = this.#quote;
    if (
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
    if (!this.fits(cap, exposure)) return;
    return { starts: [...this.#starts], close: this.#close };
  }
  hold(held: boolean) {
    this.#held = held;
  }
  get remaining() {
    return this.#starts.size * this.#quote.perAttempt + (this.#close ? this.#quote.close : 0);
  }
  retire(key: object) {
    if (key === this.#close) this.#close = undefined;
    else this.#starts.delete(key);
  }
  bound(key: object) {
    return key === this.#close ? this.#quote.close : this.#quote.perAttempt;
  }
  accepts(key: object, info: PreEgressInfo, estimate: number) {
    return (
      !this.#held &&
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
    // Exclude the last launch's own reservation and the later close.
    // Equality at the direct-launch threshold already blocks that start.
    return (
      !this.#starts.size ||
      exposure + (this.#starts.size - 1) * this.#quote.perAttempt < cap - Math.floor(cap / 10)
    );
  }
}
