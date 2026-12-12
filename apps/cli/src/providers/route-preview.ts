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

/** Route review values are normalized ASCII, so each character occupies one terminal cell. */
function wrapReviewLine(text: string, width: number): string[] {
  const rows: string[] = [];
  for (let cursor = 0; cursor < text.length; cursor += width)
    rows.push(text.slice(cursor, cursor + width));
  return rows;
}

export function routeReviewPages(
  provider: string,
  review: ProviderRouteReview,
  columns: number,
  rows: number,
  mode: 'technical' | 'guided' = 'technical',
): readonly string[] | undefined {
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 40 || rows < 14)
    return undefined;
  const width = columns - 1;
  // Reserve room for the bordered selector, its options and navigation hint.
  const available = rows - 9;
  const guided = mode === 'guided';
  const header = guided
    ? []
    : wrapReviewLine(`Route review for ${provider} / ${review.route}`, width);
  const protocol = guided
    ? []
    : wrapReviewLine(`Protocol ${review.protocol} · Authentication ${review.authMode}`, width);
  const target = guided
    ? ['API address', ...wrapReviewLine(review.target, width)]
    : wrapReviewLine(`Target ${review.target}`, width);
  const notice = guided
    ? []
    : wrapReviewLine('Approval records your choice. Connection activation is pending.', width);
  const discovery =
    review.discoveryPath === undefined
      ? []
      : wrapReviewLine(
          guided
            ? `Account models are checked at ${review.discoveryPath} under this API.`
            : `Account discovery GET ${review.discoveryPath} under the API base`,
          width,
        );
  const local = (review.localExecutionModels ?? []).flatMap((id) => {
    const exact = JSON.stringify(id).replace(/[^\x20-\x7e]/gu, (character) =>
      character
        .split('')
        .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
        .join(''),
    );
    return wrapReviewLine(`On-device model without upstream charges ${exact}`, width);
  });
  const facts = (review.metadata ?? []).flatMap((line) => wrapReviewLine(line, width));
  const single = [...header, ...target, ...protocol, ...discovery, ...local, ...facts, ...notice];
  if (single.length <= available) return [single.join('\n') + '\n'];

  const origin = wrapReviewLine(`Origin ${review.origin}`, width);
  const path = [
    ...wrapReviewLine(`API path ${review.apiPath || '/'}`, width),
    ...discovery,
    ...local,
    ...facts,
  ];
  const perPage = available - header.length - origin.length - protocol.length - 1;
  if (perPage < 1) return undefined;
  const pageCount = Math.ceil(path.length / perPage);
  return Array.from(
    { length: pageCount },
    (_, index) =>
      [
        ...header,
        ...origin,
        ...protocol,
        `API path review · page ${index + 1} of ${pageCount}`,
        ...path.slice(index * perPage, (index + 1) * perPage),
      ].join('\n') + '\n',
  );
}
