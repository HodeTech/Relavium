/** ADR-0278. The host owns these transient values. No new model call,
 * workflow field or authority is implied by a syntactically valid plan. */
import { z } from 'zod';
import { WorkerChoiceSchema } from './delegation.js';

export const REVIEW_LIMITS = Object.freeze({
  positions: 200,
  observations: 1_000,
  membersPerPosition: 32,
  members: 1_000,
  edges: 2_000,
  predecessors: 32,
  depth: 32,
  generations: 32,
  questions: 200,
  sourceBytes: 8 * 1024 * 1024,
  evidenceBytes: 8 * 1024 * 1024,
  proposalBytes: 512 * 1024,
  attempts: 201,
  releaseReplacements: 4,
  physicalRequests: 4_096,
});

const id = z
  .string()
  .max(96)
  .regex(/^[a-z0-9][a-z0-9_-]*$/u);
const count = (max: number) => z.number().int().positive().max(max);
const memberList = z.array(id).min(1).max(REVIEW_LIMITS.membersPerPosition);
const position = z
  .object({
    id,
    subject: id,
    predicate: id,
    occurrence: count(REVIEW_LIMITS.positions),
    members: memberList,
    role: id,
    choice: WorkerChoiceSchema,
    method: z.enum(['supplied', 'inspect', 'independent']),
    after: z.array(id).max(REVIEW_LIMITS.predecessors),
    // A positive check on a named predecessor can activate the reviewed
    // branch. A missing or disputed result cannot establish a negative.
    when: z
      .object({ position: id, outcome: z.enum(['equal', 'different']) })
      .strict()
      .optional(),
  })
  .strict();

export const ReviewPlanSchema = z
  .object({
    operation: id,
    generation: count(REVIEW_LIMITS.generations),
    source: id,
    objective: id,
    recipient: id,
    purpose: z.enum(['inspect', 'synthesize']),
    positions: z.array(position).max(REVIEW_LIMITS.positions),
    replacement: id.optional(),
  })
  .strict();

export type ReviewPlan = z.infer<typeof ReviewPlanSchema>;
export type ReviewPosition = ReviewPlan['positions'][number];
