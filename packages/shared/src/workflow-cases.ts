/** ADR-0292. Portable synthetic inputs and oracle results, without
 * executable fields. Semantic admission lives in @relavium/authoring. */
import { z } from 'zod';

export const WORKFLOW_CASE_BYTES = 64 * 1024;
const name = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,47}$/u)
  .refine(
    (value) =>
      !['constructor', 'prototype'].includes(value) && !Object.hasOwn(Object.prototype, value),
  );
const common = { version: z.literal(1), workflow: name };
const side = z
  .object({
    id: name,
    left: name,
    right: name,
    unit: z.enum(['count', 'milliseconds', 'seconds']),
    leftProducer: name,
    rightProducer: name,
    independent: z.boolean(),
  })
  .strict();
const answer = z.enum(['approve', 'reject']);
const comparison = z
  .object({
    id: name,
    values: z.record(name, z.number().int().safe()),
    expected: z.union([
      z.literal('missing'),
      z.array(z.union([z.literal(-1), z.literal(0), z.literal(1)])).max(20),
    ]),
  })
  .strict();
const decision = z
  .object({
    id: name,
    first: answer,
    second: answer,
    order: z.enum(['first', 'second', 'concurrent']),
    expected: z.union([z.literal(0), z.literal(1)]),
  })
  .strict();
export const WorkflowCasesSchema = z.discriminatedUnion('objective', [
  z
    .object({
      ...common,
      objective: z.literal('compare'),
      oracle: z.literal('ordered-pairs-v1'),
      items: z.array(side).max(20),
      cases: z.array(comparison).min(1).max(128),
    })
    .strict(),
  z
    .object({
      ...common,
      objective: z.literal('joint-approval'),
      oracle: z.literal('all-approved-v1'),
      items: z.tuple([z.object({ id: name, first: name, second: name, guarded: name }).strict()]),
      cases: z.array(decision).min(1).max(128),
    })
    .strict(),
]);
export type WorkflowCases = z.infer<typeof WorkflowCasesSchema>;
export type ComparisonCases = Extract<WorkflowCases, { objective: 'compare' }>;
export type JointApprovalCases = Extract<WorkflowCases, { objective: 'joint-approval' }>;
