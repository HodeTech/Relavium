import { z } from 'zod';
import { DELEGATION_DELIVERY_MAX_CHARS } from './delegation.js';

// ADR-0245. These are historical labels, never lookup keys for live controls.
// An audience names one live parent binding, including its connection.
// Only its current host can attest to it. Nothing here can restore permission.
const identity = z.string().regex(/^[0-9a-f]{32}$/u);
const ScopeSchema = z
  .object({
    audience: identity,
    reuse: z.literal('live-parent'),
    retention: z.literal('local'),
    export: z.enum(['omit', 'refuse']),
  })
  .strict();
export type SessionEvidenceScope = z.infer<typeof ScopeSchema>;

export const SessionEvidenceFrameSchema = z
  .object({
    source: z.enum(['worker-result', 'worker-question', 'workflow-report']),
    assignment: identity,
    revision: z.number().int().positive().safe(),
    scope: ScopeSchema,
    excerpt: z.string().min(1).max(DELEGATION_DELIVERY_MAX_CHARS),
    clipped: z.boolean(),
  })
  .strict();
export type SessionEvidenceFrame = z.infer<typeof SessionEvidenceFrameSchema>;

// Automatic delivery preserves up to eight individually bounded excerpts.
// The assembled request still passes normal context and spend admission.
// An explicit attachment shares one delivery allowance across all selections.
const Frames = z.array(SessionEvidenceFrameSchema).min(1).max(8);
export const SessionEvidenceInputSchema = z
  .discriminatedUnion('purpose', [
    z
      .object({
        type: z.literal('session_evidence'),
        version: z.literal(1),
        purpose: z.literal('automatic'),
        frames: Frames,
      })
      .strict(),
    z
      .object({
        type: z.literal('session_evidence'),
        version: z.literal(1),
        purpose: z.literal('attachment'),
        instruction: z.string().refine((text) => text.trim().length > 0),
        frames: Frames,
      })
      .strict(),
  ])
  .superRefine((item, ctx) => {
    const seen = new Set<string>();
    let size = 0;
    for (const frame of item.frames) {
      if (
        seen.has(frame.assignment) ||
        frame.scope.audience !== item.frames[0]?.scope.audience ||
        (item.purpose === 'attachment' && frame.source === 'worker-question')
      ) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'inconsistent session evidence' });
        return;
      }
      seen.add(frame.assignment);
      size += frame.excerpt.length;
    }
    if (item.purpose === 'attachment' && size > DELEGATION_DELIVERY_MAX_CHARS)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'session attachments exceed the excerpt limit',
      });
  });
export type SessionEvidenceInput = z.infer<typeof SessionEvidenceInputSchema>;

// Never store a protected body as an ordinary text part accompanied by
// optional metadata. A damaged tag must not leave a usable text fallback.
export const SessionDerivativeSchema = z
  .object({
    type: z.literal('session_derivative'),
    version: z.literal(1),
    purpose: z.enum(['answer', 'summary']),
    scope: ScopeSchema,
    body: z.string(),
  })
  .strict();
export type SessionDerivative = z.infer<typeof SessionDerivativeSchema>;

// A person can legitimately type the exact text of an old delivery. Only
// the submitting host can make this positive distinction for new turns.
export const SessionInstructionSchema = z
  .object({
    type: z.literal('session_instruction'),
    version: z.literal(1),
    instruction: z.string().min(1),
  })
  .strict();

export function resemblesLegacyDelivery(text: string): boolean {
  return /^\[Delegated worker (?:result|question)\b/u.test(text);
}
