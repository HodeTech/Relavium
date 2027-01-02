import { REVIEW_LIMITS } from '@relavium/shared';
import { ReviewSelection } from './review-selection.js';

type Target = ReturnType<ReviewSelection['inspect']>['targets'][number];

export interface Activation {
  readonly target: Target;
}

/** ADR-0288. An allocation can move without moving a physical attempt.
 * The owner authenticates corrections against the same pinned originals
 * before advancing a position. Only a new release can change originals. */
export class ReleaseAssignments {
  readonly #selection: ReviewSelection;
  readonly #members = new Map<
    string,
    { revision: number; result: 'equal' | 'different' | 'missing' | 'disputed' }
  >();
  readonly #history = new Map<Activation, 'running' | 'checked' | 'failed'>();
  readonly #capacity: number;
  constructor(sections: ConstructorParameters<typeof ReviewSelection>[0]) {
    this.#selection = new ReviewSelection(sections);
    this.#capacity = sections.length;
    for (const { members } of sections)
      for (const member of members) this.#members.set(member, { revision: 0, result: 'missing' });
  }
  record(...args: Parameters<ReviewSelection['record']>) {
    const [member, revision, result] = args;
    if (!this.#selection.record(...args)) return false;
    this.#members.set(member, { revision, result });
    return true;
  }
  #prior(target: Target) {
    let previous;
    for (const [{ target: key }, result] of this.#history)
      if (key.member === target.member && key.revision === target.revision) previous = result;
    return previous;
  }
  current(target: Target) {
    return this.#selection.current(target);
  }
  claim(target: Target, authorizedLimit = this.#capacity, replacement = false) {
    if (
      !Number.isSafeInteger(authorizedLimit) ||
      authorizedLimit > REVIEW_LIMITS.attempts ||
      this.#history.size >= authorizedLimit ||
      !this.#selection.current(target) ||
      this.#prior(target) !== (replacement ? 'failed' : undefined)
    )
      return;
    const activation = Object.freeze({ target });
    this.#history.set(activation, 'running');
    return activation;
  }
  settle(activation: Activation, checked: boolean) {
    if (this.#history.get(activation) !== 'running') return false;
    this.#history.set(activation, checked ? 'checked' : 'failed');
    return true;
  }
  withdraw(activation: Activation) {
    // Remain in history so another claim cannot inherit the old grant.
    if (this.#history.has(activation)) this.#history.set(activation, 'failed');
  }
  inspect() {
    const selection = this.#selection.inspect();
    const displaced: Target[] = [],
      checked = new Set<string>(),
      running: string[] = [];
    for (const [{ target: key }, result] of this.#history) {
      const member = this.#members.get(key.member);
      if (!this.#selection.current(key)) displaced.push(key);
      if (member?.revision !== key.revision || member.result !== 'different') continue;
      if (result === 'checked') checked.add(key.member);
      if (result === 'running') running.push(key.member);
    }
    const differences = [...this.#members]
      .filter(([, row]) => row.result === 'different')
      .map(([member]) => member);
    const due = selection.targets.filter((target) => !this.#prior(target));
    return {
      ...selection,
      displaced,
      checked: differences.filter((member) => checked.has(member)),
      running,
      differences,
      due,
      uncovered: differences.filter((member) => !checked.has(member)),
      remaining: Math.max(0, this.#capacity - this.#history.size),
    };
  }
}
