import { createHash } from 'node:crypto';
import { assertMarkedTextProfile, detectAndParse, type ParsedAuthored } from '@relavium/authoring';
import type { RunPrivateAuthorityBinding } from '@relavium/db';
import { CATALOG_SNAPSHOT, catalogModel, type ProviderId } from '@relavium/llm';

import { withAuthoringFacts } from '../authoring/preflight.js';
import {
  KNOWN_PROVIDERS,
  providerEndpointOrigin,
  type ProviderResolver,
} from '../engine/providers.js';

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
  const shipped = CATALOG_SNAPSHOT[model];
  const current = catalogModel(model);
  if (
    shipped?.provider !== provider ||
    current?.provider !== provider ||
    !shipped.inputModalities?.includes('text') ||
    !shipped.outputModalities?.includes('text') ||
    !current.inputModalities?.includes('text') ||
    !current.outputModalities?.includes('text') ||
    providers.endpointKind?.(provider) !== 'official' ||
    providers.endpointContext === undefined
  )
    return undefined;
  const endpoint = KNOWN_PROVIDERS[provider].baseUrl;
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

/** Pure qualification of reviewed text; no key lookup, source write or launch. */
export function inspectMarkedTextProfile(
  content: string,
  homeDir: string,
  providers: ProviderResolver,
): { readonly parsed: ParsedAuthored; readonly routes: readonly VerifiedRoute[] } {
  const parsed = detectAndParse(content, 'reviewed workflow', '.relavium.yaml');
  const routes = new Map<string, VerifiedRoute>();
  withAuthoringFacts(homeDir, (facts) => {
    assertMarkedTextProfile(parsed, {
      ...facts,
      customEndpoint: (provider) => providers.endpointKind?.(provider) !== 'official',
      verifiedTextChatRoute: (provider, model) => {
        const route = verifiedOfficialTextRoute(providers, provider, model);
        if (route === undefined) return false;
        routes.set(JSON.stringify([provider, model]), route);
        return true;
      },
    });
  });
  return { parsed, routes: [...routes.values()] };
}
