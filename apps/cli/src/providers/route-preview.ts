import { createHash } from 'node:crypto';
import { extractEgressAuthority } from '@relavium/shared';
import type { ProviderDefinitionV1 } from '@relavium/shared/provider-definition';

export interface ProviderRoutePreview {
  readonly route: string;
  readonly routeKey: string;
  readonly protocol: ProviderDefinitionV1['protocol'];
}

/** A portable proposal has no account scope or approved connection. */
export function previewProviderRoute(
  definition: ProviderDefinitionV1,
  route = 'default',
): ProviderRoutePreview | undefined {
  const selected =
    route === 'default' ? definition : definition.routes?.find(({ id }) => id === route);
  if (selected === undefined) return undefined;
  // The decoder checked the authored spelling. Fingerprint the effective
  // deployment coordinates for comparisons at review time.
  const url = new URL(selected.base_url);
  const authority = extractEgressAuthority(url.origin);
  if (authority === null) return undefined;
  const identity = [
    'route-v1',
    definition.id,
    route,
    authority.scheme,
    authority.host,
    authority.port,
    url.pathname.replace(/\/$/u, ''),
    selected.protocol,
    selected.auth.mode,
    null,
  ];
  return {
    route,
    routeKey: createHash('sha256').update(JSON.stringify(identity), 'utf8').digest('hex'),
    protocol: selected.protocol,
  };
}
