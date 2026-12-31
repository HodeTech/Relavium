/** ADR-0279. Live facts for one reader. A reference is only a local
 * identifier. The host authenticates its current content and scope. */
import { z } from 'zod';
import { serialisedByteLength } from './size-bounds.js';

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,95}$/u);
const text = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) => value.trim().length > 0 && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value));
const premise = z.object({ member: id, version: id }).strict();
const fact = z
  .object({
    id,
    kind: z.enum([
      'observation',
      'blocker',
      'question',
      'decision',
      'refuted',
      'disputed',
      'outstanding',
    ]),
    text,
    sources: z.array(premise).min(1).max(32),
  })
  .strict();
export type ReviewFact = z.infer<typeof fact>;
const update = z
  .object({
    base: z.number().int().nonnegative().safe(),
    put: z.array(fact).max(32),
    resolved: z.array(id).max(32),
    next: text,
  })
  .strict();
export interface ReviewRecordOwner {
  readonly reader: object;
  readonly objective: string;
  readonly current: () => boolean;
  readonly supported: (fact: ReviewFact) => boolean;
  readonly resolve: (prior: ReviewFact, next: ReviewFact | undefined) => boolean;
  /** Renew a check only against the same subjects and an approved new finding. */
  readonly rechecked?: (
    previous: Pick<ReviewFact, 'id' | 'kind' | 'sources'>,
    replacement: ReviewFact,
  ) => boolean;
  readonly remaining: () => number;
}

function lock(entry: ReviewFact) {
  for (const source of entry.sources) Object.freeze(source);
  Object.freeze(entry.sources);
  return Object.freeze(entry);
}

const limit = 64 * 1024;
export class ReviewRecord {
  readonly #owner: ReviewRecordOwner;
  readonly #reader: object;
  readonly #objective: string;
  #facts = new Map<string, ReviewFact>();
  #outstanding = new Map<string, Pick<ReviewFact, 'id' | 'kind' | 'sources'>>();
  #revision = 0;
  // A source may retire during proposal validation, before any committed
  // fact refers to it. Fence that write without disturbing other readers.
  #sourceEpoch = 0;
  #next: string | undefined;
  #closed = false;

  constructor(owner: ReviewRecordOwner) {
    this.#owner = owner;
    this.#reader = owner.reader;
    this.#objective = owner.objective;
  }
  #active(reader: object) {
    if (this.#closed || reader !== this.#reader) return false;
    if (
      !this.#owner.current() ||
      this.#owner.reader !== this.#reader ||
      this.#owner.objective !== this.#objective
    )
      return false;
    return !this.#closed;
  }

  /** Dependency invalidation is separate from admission. A slot becoming
   * available cannot invalidate an observation. */
  changed(member: string, version: string | undefined) {
    if (this.#closed) return;
    this.#sourceEpoch++;
    let changed = false;
    for (const [key, entry] of this.#facts) {
      if (!entry.sources.some((item) => item.member === member && item.version !== version))
        continue;
      this.#facts.delete(key);
      this.#outstanding.set(
        key,
        Object.freeze({ id: entry.id, kind: entry.kind, sources: entry.sources }),
      );
      changed = true;
    }
    if (changed) {
      this.#next = undefined;
      this.#revision++;
    }
  }

  apply(reader: object, proposal: unknown) {
    if (!this.#active(reader)) return 'unavailable';
    const sourceEpoch = this.#sourceEpoch;
    const parsed = update.safeParse(proposal);
    if (!parsed.success) return 'invalid';
    const { put, resolved, base, next } = parsed.data;
    if (base !== this.#revision) return 'stale';
    const keys = new Set(put.map((item) => item.id));
    const removals = new Set(resolved);
    if (keys.size !== put.length || removals.size !== resolved.length) return 'invalid';
    const facts = new Map(this.#facts);
    const pending = new Map(this.#outstanding);
    for (const entry of put) {
      lock(entry);
      if (
        new Set(entry.sources.map((ref) => ref.member)).size !== entry.sources.length ||
        !this.#owner.supported(entry)
      )
        return 'unsupported';
      if (facts.has(entry.id) && !removals.has(entry.id)) return 'unresolved';
      const prior = pending.get(entry.id);
      if (prior) {
        const subjects = new Set(entry.sources.map((ref) => ref.member));
        if (
          !prior.sources.every((ref) => subjects.has(ref.member)) ||
          !this.#owner.rechecked?.(prior, entry)
        )
          return 'unresolved';
        pending.delete(entry.id);
      }
    }
    for (const key of removals) {
      const prior = facts.get(key);
      if (
        !prior ||
        !this.#owner.resolve(
          prior,
          put.find((entry) => entry.id === key),
        )
      )
        return 'unresolved';
      facts.delete(key);
    }
    for (const entry of put) facts.set(entry.id, entry);
    if (
      facts.size + pending.size > 128 ||
      (serialisedByteLength([
        this.#owner.objective,
        [...facts.values()],
        [...pending.values()],
        next,
      ]) ?? Infinity) > limit
    )
      return 'full';
    if (!this.#active(reader) || this.#revision !== base || sourceEpoch !== this.#sourceEpoch)
      return 'stale';
    this.#facts = facts;
    this.#outstanding = pending;
    this.#next = next;
    this.#revision++;
    return 'applied';
  }

  view(reader: object) {
    if (!this.#active(reader) || !text.safeParse(this.#owner.objective).success) return;
    const revision = this.#revision;
    const facts = [...this.#facts.values()];
    const remaining = this.#owner.remaining();
    if (
      !Number.isSafeInteger(remaining) ||
      remaining < 0 ||
      !facts.every((entry) => this.#owner.supported(entry)) ||
      !this.#active(reader) ||
      revision !== this.#revision
    )
      return;
    return {
      objective: this.#objective,
      revision,
      facts,
      outstanding: [...this.#outstanding.keys()],
      remaining,
      next: this.#next,
    };
  }
  close() {
    this.#closed = true;
    this.#facts.clear();
    this.#outstanding.clear();
    this.#next = undefined;
  }
}
