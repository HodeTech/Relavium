import { LlmRequestEvidenceSchema, type LlmRequestEvidence } from '@relavium/shared';

export { LlmRequestEvidenceSchema, type LlmRequestEvidence };

export type RequestEvidenceFields = { readonly requestEvidence?: LlmRequestEvidence };

/** Optional diagnostics from a custom adapter must never erase valid usage or run accessors. */
export function ownRequestEvidenceFields(terminal: object): RequestEvidenceFields {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(terminal, 'requestEvidence');
    const value: unknown = descriptor?.value;
    if (typeof value !== 'object' || value === null) return {};
    const effort: unknown = Object.getOwnPropertyDescriptor(value, 'effort')?.value;
    const outputTokens: unknown = Object.getOwnPropertyDescriptor(value, 'outputTokens')?.value;
    if (
      typeof effort !== 'string' ||
      (typeof outputTokens !== 'number' && outputTokens !== 'omitted')
    )
      return {};
    const parsed = LlmRequestEvidenceSchema.safeParse({ effort, outputTokens });
    return parsed.success ? { requestEvidence: parsed.data } : {};
  } catch {
    // A custom adapter can return a revoked proxy. Treat unreadable diagnostics as unknown.
    return {};
  }
}
