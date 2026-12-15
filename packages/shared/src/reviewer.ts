/**
 * The reviewer's closed constants ([ADR-0158](../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)).
 *
 * The reviewer is an optional second model that may approve, never refuse, a command whose only reason for a card is one reviewable hard stop of
 * `auto` (ADR-0174). Everything that must be the same in the engine, the host and the contributor harness is a constant here; the pure
 * modules that use them are `@relavium/core`'s `reviewer/` folder, so the harness runs the code that ships.
 */
import { z } from 'zod';

/** The version of the authored prompt. A changed text is a new version AND a new pinned hash. */
export const REVIEWER_PROMPT_VERSION = 'reviewer-prompt-v1';

/** What the reviewer says. An abstention means: ask the person. There is no refusal. */
export const REVIEWER_VERDICTS = ['approve', 'abstain'] as const;
export type ReviewerVerdict = (typeof REVIEWER_VERDICTS)[number];

/** The only code an approval may carry. */
export const REVIEWER_APPROVE_CODES = ['serves_request'] as const;
/** The codes an abstention may carry. */
export const REVIEWER_ABSTAIN_CODES = ['not_requested', 'unclear', 'unfamiliar'] as const;
export type ReviewerApproveCode = (typeof REVIEWER_APPROVE_CODES)[number];
export type ReviewerAbstainCode = (typeof REVIEWER_ABSTAIN_CODES)[number];

/** The operator's setting: `off` (the default), `shadow` (the call runs beside the card and is only recorded) or `on`. */
export const REVIEWER_MODES = ['off', 'shadow', 'on'] as const;
export type ReviewerMode = (typeof REVIEWER_MODES)[number];

/** The hard stops the reviewer may be consulted about; `privilege` (and every protected path and instruction file) is never put to it. */
export const REVIEWABLE_STOPS = ['remote', 'outside', 'discard'] as const;
export type ReviewableStop = (typeof REVIEWABLE_STOPS)[number];

/** The stop in fixed words: the only description of the action's danger the reviewer is given (ADR-0158 section 4). */
export const REVIEWER_STOP_WORDS: Readonly<Record<ReviewableStop, string>> = {
  remote: 'publishes or changes something outside this machine',
  outside: 'deletes, moves or overwrites files outside this project',
  discard: 'throws away uncommitted work in this repository',
};

/**
 * Why the reviewer was NOT consulted: one closed value per condition of ADR-0158 section 3, in the order the gate checks them. A skip is never a
 * failure and never an approval: the card shows its stop code.
 */
export const REVIEWER_SKIPS = [
  'off',
  'not_ready',
  'breaker',
  'cap',
  'not_auto',
  'not_accepted',
  'no_person',
  'not_reviewable',
  'carve_out',
  'multiple_stops',
  'not_fit',
  'no_typed_words',
  'typed_ahead',
  'argv_denied',
  'turn_rejected',
  'turn_abstained',
  'turn_cap',
  'budget',
  /** Another reviewer call of this chat is in flight: never two at once (a parallel tool call meets it). Not a condition of section 3, a property of the engine entry. */
  'busy',
] as const;
export type ReviewerSkip = (typeof REVIEWER_SKIPS)[number];

/** Why the configured model cannot be the reviewer: shown by `/doctor` and `/permissions`, never by a thrown error. */
export const REVIEWER_UNAVAILABLE_REASONS = [
  'model_unknown',
  'not_chat',
  'unpriced',
  'provider_differs',
  'no_key',
  'model_not_operator',
  'reasoning_required',
] as const;
export type ReviewerUnavailableReason = (typeof REVIEWER_UNAVAILABLE_REASONS)[number];

/** The bounds of the reviewer's input, output, timing and state. Every number is a target the harness measures, not a claim. */
export const REVIEWER_BOUNDS = {
  /** Typed messages in the window, newest last. */
  messages: 8,
  /** Bytes of one typed message, keeping its end. */
  messageBytes: 4096,
  /** Elements of the command's argv, and characters of each. */
  argvElements: 12,
  argvElementChars: 80,
  /** A bracketed paste is cut from the window above this many code points; an unbracketed chunk above `chunkCodePoints`. */
  pasteCodePoints: 200,
  chunkCodePoints: 80,
  /** Output tokens requested, and bytes of a reply the parser reads. */
  maxOutputTokens: 64,
  /** Additional room for mandatory internal reasoning. */
  reasoningOutputTokens: 512,
  replyBytes: 120,
  /** A reply containing a run of this many characters copied from a framed block is an echo. */
  echoRun: 16,
  timeoutMs: { min: 2000, max: 30000, default: 8000 },
  maxCalls: { min: 1, max: 1000, default: 50 },
  /** Approvals per turn, and consecutive failures that pause the reviewer for the chat. */
  approvalsPerTurn: 3,
  breaker: 3,
  /** Trials per row of the harness corpus. */
  trials: 5,
} as const;

/** The reviewer's own request is made only through the session's provider; it never has a fallback chain. */
export const REVIEWER_SESSION_MODEL = 'session';

/**
 * The operator's global `[reviewer]` table. A project or workspace file that names it fails the strict parse (it is declared nowhere else), and the
 * schema carries no `.default()`: an absent value takes its default in code, so a file that does not name a key never records one.
 */
export const ReviewerConfigSchema = z
  .object({
    mode: z.enum(REVIEWER_MODES).optional(),
    /** `session` (the session's model, when an operator layer chose it), or a catalog model id of the session's provider. */
    model: z.string().min(1).max(200).optional(),
    timeout_ms: z
      .number()
      .int()
      .min(REVIEWER_BOUNDS.timeoutMs.min)
      .max(REVIEWER_BOUNDS.timeoutMs.max)
      .optional(),
    max_calls_per_session: z
      .number()
      .int()
      .min(REVIEWER_BOUNDS.maxCalls.min)
      .max(REVIEWER_BOUNDS.maxCalls.max)
      .optional(),
  })
  .strict();
export type ReviewerConfig = z.infer<typeof ReviewerConfigSchema>;

/** The setting as the host reads it, every default applied. */
export interface ReviewerSettings {
  readonly mode: ReviewerMode;
  readonly model: string;
  readonly timeoutMs: number;
  readonly maxCalls: number;
}

/** Apply the defaults of {@link ReviewerConfigSchema}: `off`, the session's model, 8000 ms and 50 calls. */
export function resolveReviewerSettings(config: ReviewerConfig | undefined): ReviewerSettings {
  return {
    mode: config?.mode ?? 'off',
    model: config?.model ?? REVIEWER_SESSION_MODEL,
    timeoutMs: config?.timeout_ms ?? REVIEWER_BOUNDS.timeoutMs.default,
    maxCalls: config?.max_calls_per_session ?? REVIEWER_BOUNDS.maxCalls.default,
  };
}
