import { z } from 'zod/v4';

import {
  ProviderDigestSchema,
  ProviderIdentitySchema,
  ProviderRouteIdSchema,
  UpstreamModelIdSchema,
} from './provider-definition.js';
import { RoutePriceRecordSchema } from './route-price.js';
import { CatalogGenerationIdentitySchema } from './signed-catalog.js';

/** Evidence identifier reserved for the host's reviewed zero-rate classification. */
export const NON_METERED_ROUTE_EVIDENCE = 'operator-non-metered-approval';

const count = z.int().nonnegative();
const mediaMeter = z.enum(['output_images', 'output_audio_seconds', 'output_video_seconds']);
const catalogSource = z.strictObject({
  kind: z.literal('catalog'),
  generation: CatalogGenerationIdentitySchema,
  manifestSha256: ProviderDigestSchema,
});
const localSource = z.strictObject({
  kind: z.enum(['operator', 'organization']),
  revisionSha256: ProviderDigestSchema,
});

/** Minimal content-free accounting facts frozen before a possible provider charge. */
export const RouteSpendBasisSchema = z
  .strictObject({
    version: z.literal(1),
    provider: ProviderIdentitySchema,
    route: ProviderRouteIdSchema,
    model: UpstreamModelIdSchema,
    routeKey: ProviderDigestSchema,
    approvalRevision: z.int().positive(),
    accountScopeSha256: ProviderDigestSchema,
    authority: z.union([catalogSource, localSource]),
    price: RoutePriceRecordSchema,
    metering: z.strictObject({
      cachedInputPossible: z.boolean(),
      useInputPriceForCacheRead: z.boolean(),
      cacheWritePossible: z.boolean(),
      separateReasoningPossible: z.boolean(),
      mediaOutput: z
        .array(mediaMeter)
        .max(3)
        .refine((rows) => new Set(rows).size === rows.length),
    }),
    limits: z.strictObject({
      inputTokens: count,
      outputTokens: count,
      requests: z.literal(1),
      media: z.partialRecord(mediaMeter, count),
    }),
    window: z
      .strictObject({ from: count, to: count })
      .refine(({ from, to }) => to >= from && to - from <= 7 * 86_400_000),
  })
  .refine(
    ({ price, provider, route, model }) =>
      price.provider === provider && price.route === route && price.model === model,
    'The price must cover the exact approved route and model.',
  );

export type RouteSpendBasis = z.infer<typeof RouteSpendBasisSchema>;
