import type { UsageCoverage } from '@relavium/shared';

/** One monotone latch per active root. An outstanding sibling is not a lost receipt.
 * Only the initial snapshot can contain pending work from a previous owner. */
export class UsageStop {
  #held = false;
  #initialized = false;
  readonly #initial: () => UsageCoverage | undefined;
  constructor(initial: () => UsageCoverage | undefined) {
    this.#initial = initial;
  }
  hold() {
    this.#held = true;
  }
  readonly stopped = (): boolean => {
    if (!this.#held && !this.#initialized) {
      const coverage = this.#initial();
      if (!coverage) return true;
      this.#initialized = true;
      if (coverage.unknownCalls || coverage.pendingInvocations || coverage.unverified) this.hold();
    }
    return this.#held;
  };
}
