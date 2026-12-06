import { createHash } from 'node:crypto';
import { isPrivateOrLocalHost } from '@relavium/shared';
import {
  providerRouteCoordinates,
  providerRouteIdentity,
  type ProviderDefinitionV1,
  type ProviderRouteCoordinates,
} from '@relavium/shared/provider-definition';

export interface ProviderRoutePreview {
  readonly route: string;
  readonly routeKey: string;
  readonly protocol: ProviderDefinitionV1['protocol'];
}

export interface ProviderRouteReview extends ProviderRoutePreview {
  readonly target: string;
  readonly authMode: ProviderRouteCoordinates['authMode'];
  readonly destination: 'public' | 'loopback' | 'private';
}

/** A portable proposal has no account scope or approved connection. */
export function previewProviderRoute(
  definition: ProviderDefinitionV1,
  route = 'default',
): ProviderRoutePreview | undefined {
  const review = prepareProviderRouteReview(definition, route);
  if (review === undefined) return undefined;
  return { route: review.route, routeKey: review.routeKey, protocol: review.protocol };
}

export function prepareProviderRouteReview(
  definition: ProviderDefinitionV1,
  route: string,
): ProviderRouteReview | undefined {
  const coordinates = providerRouteCoordinates(definition, route);
  if (coordinates === undefined) return undefined;
  const { scheme, host, port, basePath, protocol, authMode, loopback } = coordinates;
  const authority = host.includes(':') ? `[${host}]` : host;
  const target = `${scheme}://${authority}:${port}${basePath}`;
  return {
    route,
    routeKey: createHash('sha256')
      .update(JSON.stringify(providerRouteIdentity(coordinates)), 'utf8')
      .digest('hex'),
    protocol,
    target,
    authMode,
    destination: loopback ? 'loopback' : isPrivateOrLocalHost(host) ? 'private' : 'public',
  };
}
