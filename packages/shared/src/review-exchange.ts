/** ADR-0289. Host-local addressing. Only the bounded, fixed observation
 * or request can be projected into a recipient's input. */
import { z } from 'zod';
import { REVIEW_LIMITS } from './review-plan.js';

export const EXCHANGE_LIMITS = Object.freeze({
  readers: 2,
  controlReaders: 8,
  sections: 20,
  entries: 8,
  queueBytes: 16 * 1024,
  bytes: 512 * 1024,
  receipts: 2000,
  questions: 200,
  lifetimeMs: 300000,
});
const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,95}$/u);
const revision = z.number().int().positive().safe();
export const ReviewPeerSchema = z
  .object({
    position: id,
    role: id,
    execution: id,
    destination: id,
    method: z.enum(['inspect', 'independent']),
    occurrence: revision,
    attempt: revision.max(REVIEW_LIMITS.attempts),
    assignment: revision,
    blind: z.boolean(),
    after: z.array(id).max(REVIEW_LIMITS.predecessors),
  })
  .strict();
export const ReviewChannelSchema = z
  .object({
    publisher: id,
    reader: id,
    purpose: id,
    source: id,
    version: id,
    evidence: id,
    fields: z.literal('member-version-unit-value'),
    // These two opposite permissions are independent of permission
    // to make the initial observation available.
    ask: z.boolean(),
    reply: z.boolean(),
    expires: revision,
  })
  .strict();
export const ReviewExchangeSchema = z
  .object({
    operation: id,
    project: id,
    chat: id,
    generation: revision.max(REVIEW_LIMITS.generations),
    expires: revision,
    peers: z.array(ReviewPeerSchema).min(2).max(REVIEW_LIMITS.positions),
    channels: z
      .array(ReviewChannelSchema)
      .min(1)
      .max(EXCHANGE_LIMITS.controlReaders * EXCHANGE_LIMITS.sections),
  })
  .strict();
export type ReviewPeer = z.infer<typeof ReviewPeerSchema>;
export type ReviewChannel = z.infer<typeof ReviewChannelSchema>;
export type ReviewExchangePlan = z.infer<typeof ReviewExchangeSchema>;
export const ReviewChallengeSchema = z
  .object({
    kind: z.enum(['challenge', 'clarify', 'hypothesis']),
    source: id,
    version: id,
    report: revision,
  })
  .strict();
export const ReviewPublicationSchema = z
  .object({
    report: revision,
    content: revision,
    member: id,
    version: id,
    unit: id,
    value: z.number().int().safe(),
  })
  .strict();
export type ReviewPublication = z.infer<typeof ReviewPublicationSchema>;
