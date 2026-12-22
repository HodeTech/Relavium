import { createHash } from 'node:crypto';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import { isPrivateOrLocalHost } from '@relavium/shared';
import {
  providerRouteCoordinates,
  providerRouteDiscovery,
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
  readonly origin: string;
  readonly apiPath: string;
  readonly discoveryPath?: string;
  readonly authMode: ProviderRouteCoordinates['authMode'];
  readonly destination: 'public' | 'loopback' | 'private';
  readonly localExecutionModels?: readonly string[];
  readonly metadata?: readonly string[];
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
  includeModelFacts = false,
  provenance = 'Operator definition',
): ProviderRouteReview | undefined {
  const coordinates = providerRouteCoordinates(definition, route);
  if (coordinates === undefined) return undefined;
  const { scheme, host, port, basePath, protocol, authMode, loopback } = coordinates;
  const authority = host.includes(':') ? `[${host}]` : host;
  const origin = `${scheme}://${authority}:${port}`;
  const discoveryPath = providerRouteDiscovery(definition, route)?.path;
  const localExecutionModels = includeModelFacts
    ? definition.models?.flatMap((model) =>
        model.local_execution === true && (model.route ?? 'default') === route ? [model.id] : [],
      )
    : undefined;
  const metadata = includeModelFacts
    ? [
        `Definition source ${provenance}`,
        `Billing class ${definition.billing?.class ?? 'unknown'}`,
        ...(definition.operator?.name === undefined
          ? []
          : [`Operator ${sanitizeUntrustedInline(definition.operator.name)}`]),
        `Terms ${definition.links?.terms === undefined ? 'unavailable' : sanitizeUntrustedInline(definition.links.terms)}`,
        ...(definition.links?.pricing === undefined
          ? []
          : [`Pricing ${sanitizeUntrustedInline(definition.links.pricing)}`]),
      ]
    : undefined;
  return {
    route,
    ...(metadata === undefined ? {} : { metadata }),
    routeKey: createHash('sha256')
      .update(JSON.stringify(providerRouteIdentity(coordinates)), 'utf8')
      .digest('hex'),
    protocol,
    origin,
    target: origin + basePath,
    apiPath: basePath,
    ...(discoveryPath === undefined ? {} : { discoveryPath }),
    authMode,
    destination: loopback ? 'loopback' : isPrivateOrLocalHost(host) ? 'private' : 'public',
    ...(localExecutionModels?.length ? { localExecutionModels } : {}),
  };
}
