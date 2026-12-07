import type { LlmProvider } from '@relavium/llm';
import { isBuiltInLlmProviderId, type ErrorCode, type LlmProviderId } from '@relavium/shared';

/** Unavailable portable identities need an operator choice. A missing built-in adapter is a host fault. */
export function missingProviderConnection(
  provider: LlmProviderId,
  fallback = false,
): { readonly code: ErrorCode; readonly message: string } {
  if (isBuiltInLlmProviderId(provider)) {
    return {
      code: 'internal',
      message: fallback
        ? `no provider wired for fallback '${provider}'`
        : `no provider wired for '${provider}'`,
    };
  }
  return {
    code: 'validation',
    message: fallback
      ? 'A fallback provider has no active connection. Review the agent fallback and select an available provider and model.'
      : 'The agent provider has no active connection. Review its registration or select an available provider and model.',
  };
}

/** A portable id must bind to the adapter for that exact identity. */
export function resolveProviderConnection(
  dependencies: { readonly resolveProvider: (provider: LlmProviderId) => LlmProvider | undefined },
  provider: LlmProviderId,
): LlmProvider | undefined {
  const adapter = dependencies.resolveProvider(provider);
  return isBuiltInLlmProviderId(provider) || adapter?.id === provider ? adapter : undefined;
}
