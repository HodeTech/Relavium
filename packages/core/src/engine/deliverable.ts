/** ADR-0241. Only jobs with an explicit contract use this assessment.
 * Static workflow completion and the retained node output remain unchanged. */
import { WorkflowAttemptEvidenceSchema, type WorkflowAttemptEvidence } from '@relavium/shared';
import { z } from 'zod';

import { ADMISSION_CEILINGS } from '../limits.js';
import { outputSchemaMiss } from '../output-schema.js';
import { measureNodeOutput } from './size-bounds.js';

// Opaque host references, never paths. Reject oversized lists before Zod
// walks their elements. Use the existing per-plan node ceiling as a backstop.
const id = z
  .string()
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/u);
const bounded = z.custom<unknown[]>(
  (value) => Array.isArray(value) && value.length <= ADMISSION_CEILINGS.nodes,
);
const refs = bounded.pipe(z.array(id)).refine((items) => new Set(items).size === items.length);
const required = refs.refine((items) => items.length > 0);
const definition = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('review'), operationId: id, scope: id, required }).strict(),
  z.object({ kind: z.literal('text'), operationId: id }).strict(),
  z.object({ kind: z.literal('collection'), operationId: id, allowEmpty: z.boolean() }).strict(),
  z.object({ kind: z.literal('no-output'), operationId: id }).strict(),
]);

type Definition = z.infer<typeof definition>;
type Review = Extract<Definition, { kind: 'review' }>;
export type ExpectedWorkflowDeliverable =
  | (Readonly<Omit<Review, 'required'>> & { readonly required: readonly string[] })
  | Readonly<Exclude<Definition, Review>>;

const prose = z.string().trim().min(1);
const finding = z.object({ evidenceId: id, detail: prose }).strict();
const reviewReport = z
  .object({
    scope: id,
    examined: required,
    conclusion: z.discriminatedUnion('kind', [
      z
        .object({ kind: z.literal('findings'), items: bounded.pipe(z.array(finding).min(1)) })
        .strict(),
      z.object({ kind: z.literal('no-findings'), basis: prose }).strict(),
    ]),
    uncertainty: bounded.pipe(z.array(prose)),
    omissions: refs,
  })
  .strict();
export type WorkflowReviewReport = z.infer<typeof reviewReport>;

/** Host-only. Bind a fresh operation ID to exactly one run, revision, job
 * and attempt. Supply the settled node's inert, bounded output and evidence. */
export interface WorkflowDelivery {
  readonly operationId: string;
  readonly status: 'completed' | 'failed';
  readonly evidence: WorkflowAttemptEvidence;
  readonly output: unknown;
}

/** Supplied separately by the trusted host for successful inspections.
 * Recheck freshness before each use. Tool counts cannot supply these IDs. */
export interface WorkflowInspection {
  readonly operationId: string;
  readonly evidenceId: string;
  readonly current: boolean;
}

type Delivery = NonNullable<WorkflowAttemptEvidence['delivery']>;
export type WorkflowAssessment =
  | {
      readonly usable: true;
      readonly outcome:
        | 'visible'
        | 'structured'
        | 'empty-collection'
        | 'no-output'
        | 'findings'
        | 'no-findings';
    }
  | {
      readonly usable: false;
      readonly outcome: Exclude<Delivery, 'visible' | 'structured'> | 'unconfirmed' | 'unsupported';
    };

export interface WorkflowDeliverable {
  assess(
    delivery: WorkflowDelivery,
    inspections?: readonly WorkflowInspection[],
  ): WorkflowAssessment;
}

const malformed = Object.freeze({ usable: false, outcome: 'malformed' });
const unsupported = Object.freeze({ usable: false, outcome: 'unsupported' });

function assessReview(
  expected: Review,
  output: unknown,
  inspections: readonly WorkflowInspection[],
): WorkflowAssessment {
  const parsed = reviewReport.safeParse(output);
  if (!parsed.success) return malformed;
  const { scope, examined, omissions, conclusion } = parsed.data;
  if (scope !== expected.scope || omissions.length || examined.length !== expected.required.length)
    return unsupported;
  // The host supplies one current receipt per required reference, never
  // the raw tool trace. Contradictory duplicates cannot restore freshness.
  if (inspections.length !== expected.required.length) return unsupported;
  const confirmed = new Set(
    inspections
      .filter((item) => item.operationId === expected.operationId && item.current === true)
      .map((item) => item.evidenceId),
  );
  const claimed = new Set(examined);
  if (expected.required.some((ref) => !claimed.has(ref) || !confirmed.has(ref))) return unsupported;
  if (
    conclusion.kind === 'findings' &&
    conclusion.items.some((item) => !claimed.has(item.evidenceId))
  )
    return unsupported;
  return { usable: true, outcome: conclusion.kind };
}

const unconfirmed = { usable: false, outcome: 'unconfirmed' } as const;

function terminal(
  evidence: WorkflowAttemptEvidence | undefined,
  completed: boolean,
):
  | Extract<WorkflowAssessment, { usable: false }>
  | { usable: true; delivery: 'visible' | 'structured' | 'empty-collection' | 'missing' } {
  const parsed = WorkflowAttemptEvidenceSchema.safeParse(evidence);
  if (!parsed.success) return unconfirmed;
  const { send, stopReason, delivery, stage, cause } = parsed.data;
  if (send !== 'received') return unconfirmed;
  if (stopReason === 'content_filter') return { usable: false, outcome: 'refused' };
  if (stopReason === 'length')
    return { usable: false, outcome: delivery === 'reasoning-only' ? delivery : 'truncated' };
  if (stopReason !== 'stop' || !delivery) return unconfirmed;
  if (
    delivery !== 'visible' &&
    delivery !== 'structured' &&
    delivery !== 'empty-collection' &&
    delivery !== 'missing'
  )
    return { usable: false, outcome: delivery };
  if (!completed || cause !== undefined || stage !== 'generation') return unconfirmed;
  return { usable: true, delivery };
}

/** ADR-0301. The engine has already measured the value. Check both the
 * receipt and the result, including outcomes supplied by custom executors. */
export function answerFailure(
  evidence: WorkflowAttemptEvidence | undefined,
  output: unknown,
  schema: object | undefined,
  read?: WorkflowAttemptEvidence['verifiedRead'],
): string | undefined {
  const check = terminal(evidence, true);
  if (!check.usable) {
    switch (check.outcome) {
      case 'truncated':
        return 'Required answer stopped at the output limit.';
      case 'refused':
        return 'Required answer was refused or filtered.';
      case 'whitespace':
      case 'reasoning-only':
        return 'Required answer has no visible text.';
      default:
        return 'Required answer could not be confirmed.';
    }
  }
  if (
    check.delivery === 'missing' ||
    output == null ||
    (typeof output === 'string' && !output.trim())
  )
    return 'Required answer is empty.';
  if (read && (evidence?.verifiedRead !== read || evidence.readGap))
    return 'The required inspection could not be verified.';
  if (!schema)
    return check.delivery === 'visible' && typeof output === 'string'
      ? undefined
      : 'Required answer must be text.';
  const empty = typeof output === 'object' && Object.keys(output).length === 0;
  if (
    check.delivery !== (empty ? 'empty-collection' : 'structured') ||
    outputSchemaMiss(schema, output)
  )
    return 'Required answer does not match the declared schema.';
  return undefined;
}

function assess(
  expected: Definition,
  result: WorkflowDelivery,
  inspections: readonly WorkflowInspection[],
): WorkflowAssessment {
  if (result.operationId !== expected.operationId) return unconfirmed;
  const check = terminal(result.evidence, result.status === 'completed');
  if (!check.usable) return check;
  const { delivery } = check;
  const { output } = result;
  if (delivery === 'missing') {
    return expected.kind === 'no-output' && output === ''
      ? { usable: true, outcome: 'no-output' }
      : { usable: false, outcome: delivery };
  }
  if (measureNodeOutput(expected.operationId, output).breach) return malformed;
  return assessOutput(expected, output, delivery, inspections);
}

function assessOutput(
  expected: Definition,
  output: unknown,
  delivery: 'structured' | 'empty-collection' | 'visible',
  inspections: readonly WorkflowInspection[],
): WorkflowAssessment {
  if (
    expected.kind === 'collection' &&
    (delivery === 'structured' || delivery === 'empty-collection')
  ) {
    if (typeof output !== 'object' || output === null) return malformed;
    const empty = Object.keys(output).length === 0;
    if (empty !== (delivery === 'empty-collection')) return malformed;
    if (empty && !expected.allowEmpty) return { usable: false, outcome: 'empty-collection' };
    return { usable: true, outcome: delivery };
  }
  if (delivery === 'empty-collection') return { usable: false, outcome: delivery };
  if (expected.kind === 'review' && delivery === 'structured')
    return assessReview(expected, output, inspections);
  if (
    expected.kind === 'text' &&
    delivery === 'visible' &&
    typeof output === 'string' &&
    output.trim()
  )
    return { usable: true, outcome: delivery };
  return malformed;
}

/** Snapshot before dispatch. Invalid definitions refuse admission. An
 * assessment checks coverage, never truth, authority, pricing or replay. */
export function defineWorkflowDeliverable(
  expected: ExpectedWorkflowDeliverable,
): WorkflowDeliverable | undefined {
  const checked = definition.safeParse(expected);
  if (!checked.success) return undefined;
  return Object.freeze({
    assess: (result: WorkflowDelivery, inspections: readonly WorkflowInspection[] = []) =>
      assess(checked.data, result, inspections),
  });
}
