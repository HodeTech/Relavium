import { ReviewAdmissionError } from './review-error.js';
import { REVIEW_LIMITS } from '@relavium/shared';

type Observation = 'equal' | 'different' | 'missing' | 'disputed';
export interface Entry {
  readonly member: string;
  readonly section: string;
  revision: number;
  status: Observation;
}
interface Section {
  readonly members: Entry[];
  differences: Entry[];
  unresolved: Entry[];
}
export interface Target {
  readonly member: string;
  readonly revision: number;
  readonly section: string;
}

/** A selection records a dependency on a complete section and potentially
 * every other section's first allocation. It carries no authority to send.
 * A repeated label cannot revive a displaced selection. */
export class ReviewSelection {
  readonly #entries = new Map<string, Entry>();
  readonly #sections = new Map<string, Section>();
  readonly #targets = new Map<string, Target>();
  readonly #basis = new WeakMap<Target, number>();
  #settled = false;
  #epoch = 0;
  constructor(
    sections: readonly { readonly section: string; readonly members: readonly string[] }[],
  ) {
    if (!sections.length || sections.length > REVIEW_LIMITS.positions)
      throw new ReviewAdmissionError('invalid_review', 'Invalid section count.');
    const name = /^[a-z0-9][a-z0-9_-]{0,95}$/u;
    for (const { section, members } of sections) {
      if (
        !name.test(section) ||
        this.#sections.has(section) ||
        !members.length ||
        members.length + this.#entries.size > REVIEW_LIMITS.positions
      )
        throw new ReviewAdmissionError('invalid_review', 'Invalid review section.');
      const entries: Entry[] = [];
      for (const member of members) {
        if (!name.test(member) || this.#entries.has(member))
          throw new ReviewAdmissionError('invalid_review', 'Invalid comparison identity.');
        const entry: Entry = { member, section, status: 'missing', revision: 0 };
        this.#entries.set(member, entry);
        entries.push(entry);
      }
      this.#sections.set(section, { members: entries, differences: [], unresolved: entries });
    }
  }
  /** The host advances a member on replacement, withdrawal or a new
   * decision. Ignore earlier deliveries, including a replay after closure. */
  record(member: string, revision: number, status: Observation) {
    const entry = this.#entries.get(member);
    if (
      !entry ||
      !Number.isSafeInteger(revision) ||
      revision !== entry.revision + 1 ||
      !['equal', 'different', 'missing', 'disputed'].includes(status)
    )
      return false;
    const section = this.#sections.get(entry.section);
    if (!section) return false;
    entry.revision = revision;
    entry.status = status;
    section.unresolved = section.members.filter(
      (item) => item.status === 'missing' || item.status === 'disputed',
    );
    section.differences = section.members.filter((item) => item.status === 'different');
    this.#epoch++;
    this.#allocate();
    return true;
  }
  #allocate() {
    const next: Entry[] = [];
    const spare: Entry[] = [];
    this.#settled = true;
    for (const section of this.#sections.values()) {
      if (section.unresolved.length) {
        this.#settled = false;
        continue;
      }
      const [first, ...others] = section.differences;
      if (first) next.push(first);
      spare.push(...others);
    }
    if (this.#settled) next.push(...spare.slice(0, this.#sections.size - next.length));
    const primary = new Set(
      next.filter((e) => this.#sections.get(e.section)?.differences[0] === e),
    );
    const previous = new Map(this.#targets);
    this.#targets.clear();
    for (const { member, section, revision } of next) {
      const prior = previous.get(member);
      const entry = this.#entries.get(member);
      const local = entry && primary.has(entry);
      // Section first choices depend only on that section. Every spare
      // depends on the settled global allocation, even at the same index.
      const basis = local
        ? (this.#sections.get(section)?.members.reduce((n, m) => n + m.revision, 0) ?? 0)
        : -this.#epoch;
      const target =
        prior?.revision === revision && this.#basis.get(prior) === basis
          ? prior
          : Object.freeze({ member, section, revision });
      this.#basis.set(target, basis);
      this.#targets.set(member, target);
    }
  }
  inspect() {
    const waiting: string[] = [];
    const unresolved: Readonly<Entry>[] = [];
    const uncovered: string[] = [];
    for (const [name, section] of this.#sections) {
      if (section.unresolved.length) waiting.push(name);
      for (const item of section.unresolved) unresolved.push(Object.freeze({ ...item }));
      for (const item of section.differences)
        if (!this.#targets.has(item.member)) uncovered.push(item.member);
    }
    return {
      revision: this.#epoch,
      settled: this.#settled,
      waiting,
      unresolved,
      targets: [...this.#targets.values()],
      uncovered,
      unassigned: this.#sections.size - this.#targets.size,
    };
  }
  current(target: Target) {
    return this.#targets.get(target.member) === target;
  }
}
