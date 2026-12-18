import type { LlmRequest } from '../types.js';
import { LlmRequestEvidenceSchema, type RequestEvidenceFields } from '../request-evidence.js';

/** Snapshot once per lowered attempt, before handing a mutable body to an SDK. */
export function requestEvidenceFields(
  req: LlmRequest,
  outputTokens: unknown,
  appliedEffort = true,
): RequestEvidenceFields {
  // A native override can set a budget or toggle with no equivalent normalized tier.
  // Keep that distinction from both a mapped control and a known omission.
  const native = req.providerOptions;
  if (
    native !== undefined &&
    ['thinking', 'thinkingConfig', 'reasoning', 'reasoning_effort', 'output_config'].some((key) =>
      Object.hasOwn(native, key),
    )
  )
    return {};
  if (outputTokens !== undefined && typeof outputTokens !== 'number') return {};
  const parsed = LlmRequestEvidenceSchema.safeParse({
    effort: appliedEffort ? (req.reasoningEffort ?? 'omitted') : 'omitted',
    outputTokens: outputTokens === undefined ? 'omitted' : outputTokens,
  });
  return parsed.success ? { requestEvidence: parsed.data } : {};
}
