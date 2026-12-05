/**
 * Common native Error ancestry for owned production error families.
 *
 * This base adds no message, name, discriminant, context, cause or serialization policy.
 * Native constructor forwarding preserves each existing family's contract. Membership alone
 * is neither a safe public diagnostic nor an authority/foreign-bundle classification guard;
 * consumers retain their existing typed or structural boundary checks.
 */
export abstract class RelaviumError extends Error {}

/** Best-effort display hint for a validation error. It conveys no evidence for automatic recovery. */
export function looksLikeContextOverflow(message: string | undefined): boolean {
  if (message === undefined || message.length === 0) return false;
  const lower = message.toLowerCase();
  return [
    'context window',
    'context length',
    'context limit',
    'maximum context',
    'prompt is too long',
    'too many tokens',
    'input token count',
  ].some((marker) => lower.includes(marker));
}
