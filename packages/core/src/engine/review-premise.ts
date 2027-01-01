/** ADR-0289. Independent origins are supplied by the host's inventory
 * verifier. Re-reading a copy, including under a different assignment,
 * never creates a second origin. */
import { compareCodeUnits, REVIEW_LIMITS, type ReviewPublication } from '@relavium/shared';
import { z } from 'zod';
import { readingSchema } from './review-coverage.js';

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,95}$/u);
const original = readingSchema.extend({ origin: id, conclusive: z.boolean() });
export type PremiseReading = z.infer<typeof original>;

export function checkReviewPremise(claim: ReviewPublication, originals: readonly PremiseReading[]) {
  const support = new Set<string>();
  const dissent = new Set<string>();
  let primary = false,
    independent = false;
  let gap = !originals.length || originals.length > REVIEW_LIMITS.positions;
  let source: string | undefined;
  if (!gap)
    for (const raw of originals) {
      const parsed = original.safeParse(raw);
      if (!parsed.success) {
        gap = true;
        continue;
      }
      const r = parsed.data;
      if (!r.conclusive) {
        gap = true;
        continue;
      }
      if (r.member === claim.member) {
        if (r.version !== claim.version || (source && source !== r.origin)) gap = true;
        source = r.origin;
        primary = true;
      }
      if (r.value !== claim.value || r.unit !== claim.unit) dissent.add(r.origin);
      else support.add(r.origin);
    }
  independent = primary && support.size > 1;
  return {
    state: dissent.size ? 'disputed' : gap || !independent ? 'inconclusive' : 'verified',
    support: [...support].sort(compareCodeUnits),
    dissent: [...dissent].sort(compareCodeUnits),
  } as const;
}

/** Acceptance, acknowledgement, application and a passing integrated
 * output are separate host actions, each tied to the same live rule. */
const scenario = z
  .object({ name: id, expected: z.number().int().safe(), counterexample: z.boolean() })
  .strict();
const rule = z
  .object({
    owner: id,
    scope: id,
    exception: id,
    revision: z.number().positive().int().safe(),
    sources: z.array(id).min(2).max(32),
    tests: z.array(scenario).min(2).max(32),
    consumers: z.array(id).min(1).max(REVIEW_LIMITS.positions),
  })
  .strict();
type Rule = z.infer<typeof rule>;
export class ReviewRule {
  readonly #owner: object;
  readonly #supported: (rule: Rule) => boolean;
  readonly #consumers: Map<string, object>;
  #accepted: Rule | undefined;
  #last = 0;
  readonly #status = new Map<string, 'acknowledged' | 'applied' | 'failed' | 'checked'>();
  constructor(
    owner: object,
    consumers: ReadonlyMap<string, object>,
    supported: (rule: Rule) => boolean,
  ) {
    this.#owner = owner;
    this.#consumers = new Map(consumers);
    this.#supported = supported;
  }
  #verified(candidate: Rule) {
    try {
      return this.#supported(candidate);
    } catch {
      return false;
    }
  }
  accept(owner: object, input: unknown) {
    if (owner !== this.#owner) return false;
    const parsed = rule.safeParse(input);
    if (!parsed.success) return false;
    const r = parsed.data;
    if (
      r.revision !== this.#last + 1 ||
      r.consumers.some((id) => !this.#consumers.has(id)) ||
      new Set(r.consumers).size !== r.consumers.length ||
      new Set(r.sources).size !== r.sources.length ||
      new Set(r.tests.map((t) => t.name)).size !== r.tests.length ||
      !r.tests.some((t) => t.counterexample) ||
      !r.tests.some((t) => !t.counterexample)
    )
      return false;
    r.tests.forEach((t) => Object.freeze(t));
    Object.freeze(r.tests);
    Object.freeze(r.sources);
    Object.freeze(r.consumers);
    Object.freeze(r);
    if (!this.#verified(r) || r.revision !== this.#last + 1) return false;
    this.#accepted = r;
    this.#last = r.revision;
    this.#status.clear();
    return true;
  }
  #current() {
    const r = this.#accepted;
    if (!r) return;
    if (this.#verified(r) && r === this.#accepted) return r;
    if (this.#accepted === r) {
      this.#accepted = undefined;
      this.#status.clear();
    }
    return undefined;
  }
  record(actor: object, id: string, revision: number, action: 'acknowledged' | 'applied') {
    const r = this.#current();
    if (
      !r ||
      r.revision !== revision ||
      !r.consumers.includes(id) ||
      this.#consumers.get(id) !== actor
    )
      return false;
    if (action === 'applied' ? this.#status.get(id) !== 'acknowledged' : this.#status.has(id))
      return false;
    this.#status.set(id, action);
    return true;
  }
  verify(owner: object, id: string, revision: number, actual: ReadonlyMap<string, number>) {
    const r = this.#current();
    if (
      !r ||
      owner !== this.#owner ||
      revision !== r.revision ||
      this.#status.get(id) !== 'applied'
    )
      return false;
    const pass = r.tests.every((t) => actual.get(t.name) === t.expected);
    this.#status.set(id, pass ? 'checked' : 'failed');
    return pass;
  }
  inspect(owner: object) {
    const r = this.#current();
    if (owner !== this.#owner || !r) return;
    return {
      rule: r,
      results: new Map(this.#status),
      complete: r.consumers.every((id) => this.#status.get(id) === 'checked'),
    };
  }
}

/** A controlled comparison consumes sealed first opinions in position
 * order. Keep each workload and each alternative separate. */
export function scoreReviewRevision(initial: readonly boolean[], expected: readonly boolean[]) {
  if (
    !initial.length ||
    initial.length !== expected.length ||
    initial.length > REVIEW_LIMITS.positions
  )
    return;
  const first = [...initial],
    oracle = [...expected];
  return (
    revision: readonly boolean[],
    independent: ReadonlySet<number>,
    tokens: number,
    elapsedMs: number,
  ) => {
    if (
      revision.length !== first.length ||
      !Number.isSafeInteger(tokens) ||
      tokens <= 0 ||
      !Number.isSafeInteger(elapsedMs) ||
      elapsedMs < 0
    )
      return;
    let corrected = 0,
      introduced = 0,
      unsupportedAgreement = 0,
      remaining = 0;
    for (const [i, value] of revision.entries()) {
      const correct = value === oracle[i],
        changed = first[i] !== value;
      if (correct && changed) corrected++;
      if (!correct && changed) introduced++;
      if (!changed && !independent.has(i)) unsupportedAgreement++;
      if (!correct) remaining++;
    }
    return {
      corrected,
      introduced,
      remaining,
      unsupportedAgreement,
      tokens,
      elapsedMs,
      correctionsPerThousandTokens: (corrected * 1000) / tokens,
    };
  };
}
