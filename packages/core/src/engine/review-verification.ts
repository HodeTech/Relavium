/** Deterministic checks for the first read-only review profile. A model
 * can propose observations, never their expected values or a verdict. */
import { z } from 'zod';

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,95}$/u);
const value = z.number().int().safe();
const unit = z.string().regex(/^[a-z]{1,16}$/u);
const side = z.enum(['left', 'right']);
const operand = z.object({ producer: id, member: id, version: id, value, unit }).strict();
const comparison = z
  .object({
    pair: id,
    left: operand,
    right: operand,
    direction: z.enum(['less', 'equal', 'greater']),
  })
  .strict();
type Operand = z.infer<typeof operand>;
export interface ExpectedPair {
  readonly pair: string;
  readonly unit: string;
  readonly normalization?: 'seconds-to-milliseconds';
  readonly left: Operand | undefined;
  readonly right: Operand | undefined;
}

// Preserve reported units when matching source evidence. Only use a
// host-declared exact conversion at the point of comparison.
function comparable(pair: ExpectedPair, observation: Operand) {
  if (observation.unit === pair.unit) return observation.value;
  if (
    pair.normalization === 'seconds-to-milliseconds' &&
    pair.unit === 'ms' &&
    observation.unit === 's'
  ) {
    const converted = observation.value * 1000;
    if (Number.isSafeInteger(converted)) return converted;
  }
  return undefined;
}
export function checkReviewPairs(expected: readonly ExpectedPair[], answer: unknown) {
  if (
    !expected.length ||
    expected.length > 500 ||
    new Set(expected.map((pair) => pair.pair)).size !== expected.length
  )
    return { state: 'invalid' } as const;
  for (const pair of expected) {
    for (const key of side.options) {
      const observation = pair[key];
      if (!observation) return { state: 'missing', pair: pair.pair, side: key } as const;
      if (!operand.safeParse(observation).success || comparable(pair, observation) === undefined)
        return { state: 'invalid' } as const;
    }
  }
  if (!Array.isArray(answer) || answer.length !== expected.length)
    return { state: 'invalid' } as const;
  const parsed = z.array(comparison).max(500).safeParse(answer);
  if (!parsed.success) return { state: 'invalid' } as const;
  const claimed = new Map(parsed.data.map((pair) => [pair.pair, pair]));
  if (claimed.size !== parsed.data.length || claimed.size !== expected.length)
    return { state: 'invalid' } as const;
  const differences: string[] = [];
  for (const pair of expected) {
    const report = claimed.get(pair.pair);
    if (!report) return { state: 'invalid' } as const;
    for (const key of side.options) {
      const observation = pair[key];
      if (!observation) return { state: 'invalid' } as const;
      const claim = report[key];
      if (
        claim.member !== observation.member ||
        claim.version !== observation.version ||
        claim.producer !== observation.producer ||
        claim.value !== observation.value ||
        claim.unit !== observation.unit
      )
        return {
          state: 'contradicted',
          pair: pair.pair,
          side: key,
          expected: observation,
          observed: claim,
        } as const;
    }
    const { left, right } = report;
    const a = comparable(pair, left),
      b = comparable(pair, right);
    if (a === undefined || b === undefined) return { state: 'invalid' } as const;
    const comparisonDirection = () => {
      if (a < b) return 'less';
      if (a > b) return 'greater';
      return 'equal';
    };
    const direction = comparisonDirection();
    if (direction !== report.direction) return { state: 'reversed', pair: pair.pair } as const;
    if (direction !== 'equal') differences.push(pair.pair);
  }
  return { state: 'verified', differences } as const;
}

const limit = z
  .object({
    member: id,
    version: id,
    profile: id,
    subject: id,
    unit,
    threshold: value,
    operator: z.enum(['<', '<=']),
    span: z.string().min(1).max(512),
    passes: z.boolean(),
  })
  .strict();
export interface LimitPremise {
  readonly member: string;
  readonly version: string;
  readonly profile: string;
  readonly subject: string;
  readonly unit: string;
  /** Complete bounded clause at the effective source, selected by the
   * host after resolving overrides for this profile. */
  readonly clause: string;
}

function evaluateLimit(premise: LimitPremise, probe: number) {
  if (!value.safeParse(probe).success || premise.clause.length > 512) return;
  // Only the literal controlled clause grammar qualifies. No inference
  // from a number in prose or another profile.
  const match = /^([a-z][a-z0-9_-]*) ([a-z][a-z0-9_-]*) (<=?) (-?(?:0|[1-9]\d*)) ([a-z]+)$/u.exec(
    premise.clause,
  );
  if (
    !match ||
    match[1] !== premise.profile ||
    match[2] !== premise.subject ||
    match[5] !== premise.unit
  )
    return;
  const { clause: span, member, version, profile, subject, unit } = premise;
  const operator = match[3];
  const threshold = Number(match[4]);
  const evaluated = limit.safeParse({
    member,
    version,
    profile,
    subject,
    unit,
    span,
    operator,
    threshold,
    passes: operator === '<' ? probe < threshold : probe <= threshold,
  });
  return evaluated.success ? evaluated.data : undefined;
}

/** Only a complete reviewed set can prove that an override is absent.
 * The base applies to the active profile when no override exists. */
export function compareReviewLimits(
  sources: {
    readonly base: LimitPremise;
    readonly overrides: readonly LimitPremise[];
    readonly documentation: LimitPremise;
    readonly complete: boolean;
  },
  probe: number,
) {
  const { base, overrides, documentation } = sources;
  if (
    !sources.complete ||
    overrides.length > 32 ||
    new Set(overrides.map((entry) => entry.profile)).size !== overrides.length ||
    new Set([base, documentation, ...overrides].map((entry) => entry.member)).size !==
      overrides.length + 2 ||
    documentation.profile !== base.profile ||
    !evaluateLimit(base, probe) ||
    overrides.some((entry) => !evaluateLimit(entry, probe)) ||
    [documentation, ...overrides].some(
      (entry) => entry.subject !== base.subject || entry.unit !== base.unit,
    )
  )
    return { state: 'gap' } as const;
  const selected = overrides.find((entry) => entry.profile === base.profile) ?? base;
  const effective = evaluateLimit(selected, probe);
  const documented = evaluateLimit(documentation, probe);
  if (!effective || !documented) return { state: 'gap' } as const;
  return {
    state:
      effective.operator === documented.operator && effective.threshold === documented.threshold
        ? 'agree'
        : 'discrepancy',
    effective,
    documented,
    verdictsDiffer: effective.passes !== documented.passes,
  } as const;
}

export function checkReviewLimit(premise: LimitPremise, probe: number, answer: unknown) {
  const parsed = limit.safeParse(answer);
  if (!parsed.success) return { state: 'invalid' } as const;
  const claim = parsed.data;
  const expected = evaluateLimit(premise, probe);
  if (!expected) return { state: 'gap' } as const;
  if (
    claim.member !== expected.member ||
    claim.version !== expected.version ||
    claim.profile !== expected.profile ||
    claim.subject !== expected.subject ||
    claim.unit !== expected.unit ||
    claim.operator !== expected.operator ||
    claim.threshold !== expected.threshold
  )
    return { state: 'contradicted' } as const;
  if (claim.span !== expected.span) return { state: 'gap' } as const;
  if (claim.passes !== expected.passes) return { state: 'reversed' } as const;
  return {
    state: 'verified',
    operator: expected.operator,
    threshold: expected.threshold,
    passes: expected.passes,
  } as const;
}
