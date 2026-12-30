/** ADR-0281. One process-local instance per host-verified quota owner.
 * The pool owns waiting descriptors. No retry, allocation of connections
 * or alternate provider choice occurs here. Each permit covers one
 * physical attempt through acknowledgement of transport teardown. */
export interface ReviewSend {
  readonly now: number;
  readonly deadline: number;
  readonly current: boolean;
  readonly held: boolean;
  readonly priced: boolean;
}

type Pressure =
  | { readonly kind: 'clear' }
  | { readonly kind: 'hold' }
  | { readonly kind: 'reset'; readonly at: number; probe?: object };

export class ReviewWindow {
  readonly #active = new Map<object, Pressure>();
  #pressure: Pressure = { kind: 'clear' };
  #clock = 0;
  constructor(readonly limit: 1 | 2 | 4) {
    if (![1, 2, 4].includes(limit)) throw new Error('Invalid review window.');
  }

  get active() {
    return this.#active.size;
  }

  #advance(now: number) {
    if (!Number.isSafeInteger(now) || now < this.#clock) return false;
    this.#clock = now;
    return true;
  }

  /** A capped retry hint is never a verified release time. A later
   * throttle cannot shorten an existing cooldown. Unknown pressure
   * requires a new host decision. */
  throttle(now: number, verifiedReset?: number) {
    if (
      !this.#advance(now) ||
      verifiedReset === undefined ||
      !Number.isSafeInteger(verifiedReset) ||
      verifiedReset <= now
    ) {
      this.#pressure = { kind: 'hold' };
      return;
    }
    const prior = this.#pressure;
    if (prior.kind === 'hold') return;
    this.#pressure = {
      kind: 'reset',
      at: prior.kind === 'reset' ? Math.max(prior.at, verifiedReset) : verifiedReset,
    };
  }

  inspect(send: ReviewSend) {
    if (
      !this.#advance(send.now) ||
      !Number.isSafeInteger(send.deadline) ||
      send.now >= send.deadline
    )
      return { state: 'expired' } as const;
    if (!send.current || send.held || !send.priced) return { state: 'held' } as const;
    const pressure = this.#pressure;
    if (pressure.kind === 'hold') return { state: 'review' } as const;
    if (pressure.kind === 'reset' && pressure.at > send.now)
      return { state: 'cooldown', at: pressure.at } as const;
    if (this.#active.size >= this.limit || (pressure.kind === 'reset' && pressure.probe))
      return { state: 'busy' } as const;
    return { state: 'ready' } as const;
  }

  acquire(send: ReviewSend) {
    const state = this.inspect(send);
    if (state.state !== 'ready') return state;
    const pressure = this.#pressure;
    const permit = Object.freeze({});
    this.#active.set(permit, pressure);
    const probe = pressure.kind === 'reset';
    if (probe) pressure.probe = permit;
    return { state: 'ready', permit, probe } as const;
  }

  /** A permit can wait for its session to open. A new throttle invalidates
   * that unsent request even after another reader finishes a probe. */
  current(permit: object) {
    return this.#active.get(permit) === this.#pressure;
  }

  /** An older completion, even a success, cannot clear newer pressure. */
  release(permit: object, outcome: 'success' | 'uncertain' | 'cancelled') {
    if (!this.#active.delete(permit)) return false;
    if (this.#pressure.kind === 'reset' && this.#pressure.probe === permit)
      this.#pressure = outcome === 'success' ? { kind: 'clear' } : { kind: 'hold' };
    return true;
  }
}
