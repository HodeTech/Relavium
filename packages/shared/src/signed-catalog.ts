import { z } from 'zod/v4';

import { extractEgressAuthority, isPrivateOrLocalHost } from './content.js';
import {
  ProviderDefinitionV1Schema,
  ProviderDigestSchema,
  ProviderIdentitySchema,
  ProviderRouteIdSchema,
  UpstreamModelIdSchema,
  providerRouteCoordinates,
} from './provider-definition.js';
import {
  CatalogEvidenceIdSchema,
  CatalogUtcTimeSchema,
  RoutePriceRecordSchema,
  type RoutePriceRecord,
} from './route-price.js';

export const SignedCatalogChannelSchema = z.enum(['stable', 'staging']);
export type SignedCatalogChannel = z.infer<typeof SignedCatalogChannelSchema>;

export const CatalogGenerationIdentitySchema = z.strictObject({
  channel: SignedCatalogChannelSchema,
  epoch: z.int().positive(),
  sequence: z.int().positive(),
});
export type CatalogGenerationIdentity = z.infer<typeof CatalogGenerationIdentitySchema>;

function visibleText(maximum: number) {
  return z
    .string()
    .min(1)
    .max(maximum)
    .refine((text) => text.trim() !== '' && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(text));
}

const parsedUrl = z.url({ normalize: true });
const publicEvidenceUrl = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) => {
    if (/[\p{Cc}\p{Cf}\s\\?]/u.test(value)) return false;
    const normalized = parsedUrl.safeParse(value);
    if (!normalized.success) return false;
    const authority = extractEgressAuthority(normalized.data);
    return (
      authority?.scheme === 'https' &&
      !authority.hasCredentials &&
      !isPrivateOrLocalHost(authority.host)
    );
  })
  .meta({ format: 'uri' });

const evidence = z.strictObject({
  id: CatalogEvidenceIdSchema,
  provider: ProviderIdentitySchema,
  appliesTo: visibleText(1024),
  sourceUrl: publicEvidenceUrl,
  retrievedAt: CatalogUtcTimeSchema,
  effectiveFrom: CatalogUtcTimeSchema,
  method: z.enum(['provider_api', 'published_documentation', 'contract', 'approved_manual']),
  sourceSha256: ProviderDigestSchema.optional(),
});

const change = z.strictObject({
  kind: z.enum(['provider', 'route', 'model', 'price']),
  action: z.enum(['added', 'updated', 'deprecated', 'retired', 'suspended']),
  provider: ProviderIdentitySchema,
  route: ProviderRouteIdSchema.optional(),
  model: UpstreamModelIdSchema.optional(),
  summary: visibleText(256),
  evidenceRef: CatalogEvidenceIdSchema.optional(),
});

export function catalogDeploymentId(provider: string, route: string, model: string): string {
  return provider + '/' + route + '/' + model;
}

export const CatalogRevocationSchema = z
  .strictObject({
    kind: z.enum(['provider', 'route', 'model']),
    id: visibleText(1024),
    reason: z.enum(['security', 'integrity', 'safety']),
  })
  .refine(({ kind, id }) => {
    if (kind === 'provider') return ProviderIdentitySchema.safeParse(id).success;
    const providerEnd = id.indexOf('/');
    if (!ProviderIdentitySchema.safeParse(id.slice(0, providerEnd)).success || providerEnd < 1)
      return false;
    if (kind === 'route') return ProviderRouteIdSchema.safeParse(id.slice(providerEnd + 1)).success;
    const routeEnd = id.indexOf('/', providerEnd + 1);
    return (
      routeEnd > providerEnd + 1 &&
      ProviderRouteIdSchema.safeParse(id.slice(providerEnd + 1, routeEnd)).success &&
      UpstreamModelIdSchema.safeParse(id.slice(routeEnd + 1)).success
    );
  });
export type CatalogRevocation = z.infer<typeof CatalogRevocationSchema>;
export const CatalogRevocationsSchema = z
  .array(CatalogRevocationSchema)
  .max(25_000)
  .refine(
    (rows) => new Set(rows.map(({ kind, id }) => kind + ':' + id)).size === rows.length,
    'Use a unique exact scope for each catalog withdrawal.',
  );

export const CatalogBundleV1Schema = z
  .strictObject({
    schemaVersion: z.literal(1),
    ...CatalogGenerationIdentitySchema.shape,
    providers: z.array(ProviderDefinitionV1Schema).min(1).max(512),
    prices: z.array(RoutePriceRecordSchema).max(100_000),
    evidence: z.array(evidence).max(100_000),
    changes: z.array(change).max(100_000),
  })
  .superRefine((bundle, context) => {
    const fail = (path: (string | number)[], message: string) =>
      context.addIssue({ code: 'custom', path, message });
    const providers = new Set<string>();
    const deployments = new Set<string>();
    let modelCount = 0;
    for (const [index, provider] of bundle.providers.entries()) {
      if (providers.has(provider.id))
        fail(['providers', index], 'Use one definition per provider.');
      providers.add(provider.id);
      for (const route of ['default', ...(provider.routes ?? []).map(({ id }) => id)]) {
        const target = providerRouteCoordinates(provider, route);
        if (target === undefined || target.scheme !== 'https' || isPrivateOrLocalHost(target.host))
          fail(['providers', index], 'Catalog routes use a public HTTPS template.');
      }
      for (const model of provider.models ?? []) {
        modelCount++;
        deployments.add(catalogDeploymentId(provider.id, model.route ?? 'default', model.id));
      }
    }
    if (modelCount > 25_000) fail(['providers'], 'Too many model records.');
    if (bundle.prices.length + bundle.evidence.length > 100_000)
      fail(['prices'], 'Too many rate and evidence records.');
    const records = new Map<string, z.infer<typeof evidence>>();
    for (const [index, row] of bundle.evidence.entries()) {
      if (records.has(row.id) || !providers.has(row.provider))
        fail(['evidence', index], 'Use a unique evidence ID and a declared provider.');
      records.set(row.id, row);
    }
    const schedules = new Map<
      string,
      { readonly entry: RoutePriceRecord; readonly index: number }[]
    >();
    for (const [index, row] of bundle.prices.entries()) {
      const id = catalogDeploymentId(row.provider, row.route, row.model);
      if (!deployments.has(id))
        fail(['prices', index], 'Price references an undeclared deployment.');
      for (const ref of [
        row.evidenceRef,
        ...(row.timeRules ?? []).map(({ evidenceRef }) => evidenceRef),
      ]) {
        const fact = records.get(ref);
        if (fact?.provider !== row.provider || fact.appliesTo !== id)
          fail(['prices', index], 'Price evidence must cover this exact deployment.');
      }
      const schedule = schedules.get(id) ?? [];
      schedule.push({ entry: row, index });
      schedules.set(id, schedule);
    }
    for (const schedule of schedules.values()) {
      schedule.sort(
        (a, b) => Date.parse(a.entry.effectiveFrom) - Date.parse(b.entry.effectiveFrom),
      );
      let end = Number.NEGATIVE_INFINITY;
      for (const { entry, index } of schedule) {
        if (Date.parse(entry.effectiveFrom) < end)
          fail(['prices', index], 'Price intervals for the same deployment overlap.');
        const expires =
          entry.effectiveUntil === undefined
            ? Number.POSITIVE_INFINITY
            : Date.parse(entry.effectiveUntil);
        end = Math.max(end, expires);
      }
    }
    for (const [index, row] of bundle.changes.entries()) {
      if (row.evidenceRef !== undefined && records.get(row.evidenceRef)?.provider !== row.provider)
        fail(['changes', index], 'Change evidence must belong to its declared provider.');
      if (
        (row.kind === 'model' || row.kind === 'price') &&
        (row.route === undefined || row.model === undefined)
      )
        fail(['changes', index], 'Model and price changes require an exact deployment.');
      if (row.kind === 'route' && row.route === undefined)
        fail(['changes', index], 'Route changes require a declared route ID.');
    }
  });

export type CatalogBundleV1 = z.infer<typeof CatalogBundleV1Schema>;

/** Export the structural contract alongside cross-record compatibility fixtures. */
export function exportCatalogBundleV1Schema(): z.core.JSONSchema.BaseSchema {
  return z.toJSONSchema(CatalogBundleV1Schema, { target: 'draft-2020-12' });
}
