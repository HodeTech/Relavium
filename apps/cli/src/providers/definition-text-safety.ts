import { scrubSecrets } from '@relavium/llm/scrub-secrets';
import type { ProviderDefinitionV1 } from '@relavium/shared/provider-definition';

/** Check decoded text without mixing fields or losing separators through escaping. */
export function containsProviderCredentialText(definition: ProviderDefinitionV1): boolean {
  return containsCredentialText(definition);
}

export function containsCredentialText(value: unknown): boolean {
  if (typeof value === 'string') return scrubSecrets(value) !== value;
  return (
    value !== null && typeof value === 'object' && Object.values(value).some(containsCredentialText)
  );
}
