import {
  SessionEvidenceInputSchema,
  resemblesLegacyDelivery,
  type SessionEvidenceInput,
  type SessionDerivative,
  type SessionEvidenceScope,
  type SessionContentPart,
  type SessionToolResultPart,
} from '@relavium/shared';

/** One private binding for this live host. A tool may add a restriction
 * after the person's message was staged, before the terminal event. */
export interface SessionOriginBinding {
  current(): SessionEvidenceScope | undefined;
  retainedSummary?(): SessionDerivative | undefined;
  covers?: (scope: SessionEvidenceScope, part: SessionEvidenceScope) => boolean;
  inert(text: string): string;
}

export function stageInstruction(
  text: string,
  binding: SessionOriginBinding | undefined,
  source: SessionEvidenceInput | undefined,
) {
  if (source === undefined)
    return resemblesLegacyDelivery(text)
      ? { type: 'session_instruction' as const, version: 1 as const, instruction: text }
      : { type: 'text' as const, text };
  // Copy before yielding. The submission string can contain transient routing
  // data and is never a fallback when an origin is missing or damaged.
  const input = SessionEvidenceInputSchema.safeParse(source);
  if (!input.success || !binding) throw new Error('Cannot retain this evidence.');
  protection(binding, input.data);
  return input.data;
}

export function protection(
  binding: SessionOriginBinding | undefined,
  source?: SessionEvidenceInput,
): SessionEvidenceScope | undefined {
  const scope = binding?.current();
  if (!source) return scope;
  if (
    !scope ||
    source.frames.some(
      (frame) =>
        frame.scope.audience !== scope.audience && binding?.covers?.(scope, frame.scope) !== true,
    )
  )
    throw new Error('The recipient of this evidence changed.');
  return source.frames.some((frame) => frame.scope.export === 'refuse')
    ? { ...scope, export: 'refuse' }
    : scope;
}

export function durableReply(
  body: string,
  purpose: 'answer' | 'summary',
  binding: SessionOriginBinding | undefined,
  scope: SessionEvidenceScope | undefined,
): SessionContentPart {
  const summary = purpose === 'summary' ? binding?.retainedSummary?.() : undefined;
  if (summary) {
    if (summary.purpose !== 'summary' || summary.scope !== scope)
      throw new Error('Cannot retain this summary.');
    return summary;
  }
  if (!scope) return { type: 'text', text: body };
  if (!binding) throw new Error('Cannot retain this reply.');
  return { type: 'session_derivative', version: 1, scope, purpose, body: binding.inert(body) };
}

/** Recorded questions can quote protected material. Keep only the structural
 * receipt in that case, including when the turn ends with an interruption. */
export function durableToolResult(
  result: SessionToolResultPart,
  scope: SessionEvidenceScope | undefined,
) {
  if (!scope || !result.ask) return result;
  const safe = { ...result };
  delete safe.ask;
  return safe;
}
