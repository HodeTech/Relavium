import { createHash } from 'node:crypto';
import type { RunPrivateAuthorityBinding } from '@relavium/db';
import { CATALOG_SNAPSHOT, catalogModel, type ProviderId } from '@relavium/llm';
import { isBuiltInLlmProviderId } from '@relavium/shared';
import { KNOWN_PROVIDERS, providerEndpointOrigin, type ProviderResolver } from './providers.js';

type VerifiedRoute = RunPrivateAuthorityBinding['routes'][number];

/**
 * Positive local metadata and actual keyless adapter facts. Generic capability
 * defaults and labels alone do not prove a text route. The first profile is
 * limited to shipped official metadata, not mutable custom-provider rows.
 */
export function verifiedOfficialTextRoute(
  providers: ProviderResolver,
  provider: ProviderId,
  model: string,
): VerifiedRoute | undefined {
  if (!isBuiltInLlmProviderId(provider) || !Object.hasOwn(CATALOG_SNAPSHOT, model))
    return undefined;
  const shipped = CATALOG_SNAPSHOT[model];
  const current = catalogModel(model, provider);
  if (
    shipped?.provider !== provider ||
    current === undefined ||
    !shipped.inputModalities?.includes('text') ||
    !shipped.outputModalities?.includes('text') ||
    !current.inputModalities?.includes('text') ||
    !current.outputModalities?.includes('text') ||
    providers.endpointKind?.(provider) !== 'official' ||
    providers.endpointContext === undefined
  )
    return undefined;
  const endpoint = providers.endpointBaseIdentity?.(provider);
  if (endpoint !== KNOWN_PROVIDERS[provider].baseUrl) return undefined;
  if (providerEndpointOrigin(providers, provider) !== new URL(endpoint).origin) return undefined;
  return {
    provider,
    model,
    endpointKind: 'official',
    endpointIdentity: createHash('sha256')
      .update(JSON.stringify(['official', provider, endpoint]))
      .digest('hex'),
  };
}
