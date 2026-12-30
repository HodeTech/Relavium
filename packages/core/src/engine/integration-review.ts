/** ADR-0293. A foreground record for the existing root editor. It never
 * grants a tool, executes a command or substitutes for the effect journal.
 * Names and revisions are host-owned opaque references. */
import { z } from 'zod';
import { ReviewAdmissionError } from './review-error.js';

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u);
const distinct = (names: readonly string[]) => new Set(names).size === names.length;
const tests = z.array(id).min(1).max(256).refine(distinct);
const command = z
  .object({
    executable: id,
    arguments: id,
    environment: id,
    directory: id,
    permission: id,
    isolation: id,
    output: id,
  })
  .strict();
const change = z
  .object({
    file: id,
    before: id,
    after: id,
    expectedCandidate: id,
    metadata: id,
    rule: id,
    consumers: z.array(id).max(64).refine(distinct),
  })
  .strict()
  .refine((row) => row.before !== row.after);
const integration = z
  .object({
    scope: id,
    baseline: id,
    operatorEdits: id,
    failures: z.array(id).max(256).refine(distinct),
    changes: z
      .array(change)
      .min(1)
      .max(32)
      .refine((rows) => distinct(rows.map((r) => r.file))),
    checks: tests,
    heldOut: tests,
    command,
  })
  .strict()
  .refine((p) => distinct([p.baseline, ...p.changes.map((c) => c.expectedCandidate)]))
  .refine((p) => p.heldOut.every((t) => p.checks.includes(t)));
const finding = z
  .object({
    reader: id,
    file: id,
    version: id,
    evidence: id,
    rule: id,
    proposal: id,
    severity: z.enum(['low', 'medium', 'high']),
  })
  .strict();
const observation = z
  .object({
    candidate: id,
    operation: id,
    command,
    exit: z.number().int(),
    observed: z
      .array(z.object({ id, result: z.enum(['passed', 'failed', 'skipped']) }).strict())
      .max(256),
    complete: z.boolean(),
  })
  .strict();
export type IntegrationPlan = z.input<typeof integration>;
export type IntegrationFinding = z.input<typeof finding>;
export type IntegrationObservation = z.input<typeof observation>;
type Effect = 'applied' | 'denied' | 'uncertain' | 'conflict' | 'unsupported' | 'skipped';
type Check =
  | 'pending'
  | 'running'
  | 'failed'
  | 'denied'
  | 'uncertain'
  | 'unsupported'
  | 'unverified'
  | 'stale'
  | 'verified';

function refuse(): never {
  throw new ReviewAdmissionError(
    'invalid_review',
    'Review the complete current candidate with its original editor.',
  );
}
function matches(expected: IntegrationPlan['command'], actual: IntegrationPlan['command']) {
  return (
    expected.arguments === actual.arguments &&
    expected.directory === actual.directory &&
    expected.environment === actual.environment &&
    expected.executable === actual.executable &&
    expected.isolation === actual.isolation &&
    expected.output === actual.output &&
    expected.permission === actual.permission
  );
}

/** Exactly one instance per accepted change. The root provides fresh
 * workspace observations, approvals and trusted effect dispositions.
 * Do not pass this instance to a reader or model. */
export class IntegrationReview {
  readonly #owner: object;
  readonly #plan: IntegrationPlan;
  readonly #findings = new Map<string, IntegrationFinding>();
  readonly #effects: Effect[] = [];
  #observation: IntegrationObservation | undefined;
  readonly #seen = new Set<string>();
  #candidate: string;
  #ticket?: Readonly<{ file: string; operation: string }> | undefined;
  #verification?: Readonly<{ candidate: string; operation: string }> | undefined;
  #check: Check = 'pending';
  #stopped = false;
  #sealed = false;
  #stale = false;
  constructor(root: object, plan: IntegrationPlan) {
    const parsed = integration.safeParse(plan);
    if (!parsed.success || !root) refuse();
    this.#owner = root;
    this.#plan = parsed.data;
    this.#candidate = parsed.data.baseline;
  }
  /** Deduplicate repeated observations, not disagreements. */
  observe(input: IntegrationFinding) {
    return this.observeFinding(input) === 'recorded';
  }
  observeFinding(input: IntegrationFinding): 'recorded' | 'invalid' | 'duplicate' {
    if (this.#sealed || this.#stopped || this.#stale) return 'invalid';
    const result = finding.safeParse(input);
    if (!result.success) return 'invalid';
    const row = result.data;
    if (!this.#plan.changes.some((c) => c.file === row.file && c.before === row.version))
      return 'invalid';
    const key = JSON.stringify([row.file, row.version, row.rule, row.proposal, row.evidence]);
    const previous = this.#findings.get(key);
    if (previous) {
      // A repeat cannot multiply support. Raising severity does change
      // the required review, even if the two reports share one source.
      const rank = { low: 0, medium: 1, high: 2 };
      if (rank[row.severity] <= rank[previous.severity]) return 'duplicate';
    } else if (this.#findings.size >= 256) return 'invalid';
    this.#findings.set(key, row);
    return 'recorded';
  }
  /** Bind the decision to this precise set of contradictory observations. */
  preview() {
    const findings = [...this.#findings.values()].map((row) => ({ ...row }));
    return {
      plan: integration.parse(this.#plan),
      findings,
      disagreements: this.#plan.changes.flatMap((row) =>
        findings.some(
          (f) => f.file === row.file && (f.proposal !== row.after || f.rule !== row.rule),
        )
          ? [row.file]
          : [],
      ),
    };
  }
  missingSupport() {
    const evidence = [...this.#findings.values()];
    return this.#plan.changes
      .filter(
        (row) =>
          !evidence.some(
            (f) => f.file === row.file && f.rule === row.rule && f.proposal === row.after,
          ),
      )
      .map((row) => row.file);
  }
  seal(owner: object, reviewed: ReturnType<IntegrationReview['preview']>) {
    if (
      owner !== this.#owner ||
      this.#sealed ||
      this.#stale ||
      this.#stopped ||
      JSON.stringify(this.preview()) !== JSON.stringify(reviewed)
    )
      return false;
    if (this.missingSupport().length) return false;
    this.#sealed = true;
    return true;
  }
  #current(scope: string, candidate: string) {
    // The write owner can publish before it settles its journal receipt.
    // Show that operation as pending without adopting its candidate early.
    const publishing =
      this.#ticket &&
      scope === this.#plan.scope &&
      candidate === this.#plan.changes[this.#effects.length]?.expectedCandidate;
    if (!publishing && (scope !== this.#plan.scope || candidate !== this.#candidate))
      this.#stale = true;
    return !this.#stale;
  }
  begin(
    owner: object,
    scope: string,
    candidate: string,
    operation: string,
    target: Pick<IntegrationPlan['changes'][number], 'file' | 'before' | 'after' | 'metadata'>,
  ) {
    if (
      owner !== this.#owner ||
      !this.#sealed ||
      this.#stopped ||
      this.#ticket ||
      !this.#current(scope, candidate)
    )
      return;
    const row = this.#plan.changes[this.#effects.length];
    if (!row || this.#seen.has(operation) || !id.safeParse(operation).success) return;
    if (
      row.file !== target.file ||
      row.before !== target.before ||
      row.after !== target.after ||
      row.metadata !== target.metadata
    ) {
      this.#stale = true;
      return;
    }
    this.#seen.add(operation);
    this.#ticket = Object.freeze({ file: row.file, operation });
    return this.#ticket;
  }
  /** Preserve late dispositions even after stop. Only an attributable
   * receipt and a fresh observation of the approved change advance. */
  settle(
    owner: object,
    ticket: object,
    effect: Effect,
    current?: { candidate: string; content: string; operatorEdits: string },
  ) {
    if (owner !== this.#owner || !this.#ticket || ticket !== this.#ticket) return false;
    const row = this.#plan.changes[this.#effects.length];
    this.#ticket = undefined;
    if (effect === 'applied') {
      if (
        !current ||
        !row ||
        current.candidate !== row.expectedCandidate ||
        current.content !== row.after ||
        current.operatorEdits !== this.#plan.operatorEdits
      ) {
        this.#stale = true;
      } else {
        this.#candidate = current.candidate;
      }
    } else this.#stopped = true;
    this.#effects.push(effect);
    return true;
  }
  startCheck(
    owner: object,
    scope: string,
    candidate: string,
    operation: string,
    request: IntegrationPlan['command'],
  ) {
    if (
      owner !== this.#owner ||
      !this.#sealed ||
      this.#stopped ||
      !this.#current(scope, candidate) ||
      this.#effects.length !== this.#plan.changes.length ||
      this.#check !== 'pending' ||
      !id.safeParse(operation).success ||
      this.#seen.has(operation) ||
      !command.safeParse(request).success ||
      !matches(this.#plan.command, request)
    )
      return;
    this.#seen.add(operation);
    this.#check = 'running';
    this.#verification = Object.freeze({ candidate, operation });
    return this.#verification;
  }
  finishCheck(
    owner: object,
    ticket: object,
    result: IntegrationObservation | 'denied' | 'uncertain' | 'unsupported',
  ) {
    if (owner !== this.#owner || !this.#verification || this.#verification !== ticket) return false;
    const operation = this.#verification.operation;
    this.#verification = undefined;
    this.#check =
      result === 'denied' || result === 'uncertain' || result === 'unsupported'
        ? result
        : this.#classify(result, operation);
    return true;
  }
  #classify(result: IntegrationObservation, operation: string): Check {
    const receipt = observation.safeParse(result);
    if (!receipt.success) return 'unverified';
    const r = receipt.data;
    if (
      r.operation !== operation ||
      r.candidate !== this.#candidate ||
      !matches(this.#plan.command, r.command)
    )
      return 'stale';
    this.#observation = r;
    if (this.#stopped) return 'unverified';
    if (r.exit !== 0 || r.observed.some((t) => t.result === 'failed')) return 'failed';
    const selected = new Set(r.observed.filter((t) => t.result === 'passed').map((t) => t.id));
    return r.complete &&
      r.observed.length === this.#plan.checks.length &&
      this.#plan.checks.every((t) => selected.has(t))
      ? 'verified'
      : 'unverified';
  }
  /** An intervening edit remains significant even if the bytes were restored. */
  invalidate(owner: object) {
    if (owner === this.#owner) this.#stale = true;
  }
  stop(owner: object) {
    if (owner === this.#owner) this.#stopped = true;
  }
  inspect(scope: string, candidate: string) {
    const current = this.#current(scope, candidate);
    const result = current ? this.#observation : undefined;
    return {
      sealed: this.#sealed,
      evidence: result && {
        operation: result.operation,
        exit: result.exit,
        complete: result.complete,
        observed: result.observed.map((test) => ({ ...test })),
      },
      files: this.#plan.changes.map((row, i) => ({
        file: row.file,
        effect:
          this.#effects[i] ??
          (this.#ticket?.file === row.file
            ? 'pending'
            : this.#stopped || !current
              ? 'skipped'
              : 'proposed'),
      })),
      // Freshness gates claims. The physical outcome still governs
      // reconciliation and cannot be erased by a later edit.
      disposition: this.#check === 'verified' && !current ? 'stale' : this.#check,
      check: !current ? 'stale' : this.#check,
      current,
      stopped: this.#stopped,
    };
  }
}
