import {
  connectValidated,
  nodeEgressDeps,
  readBounded,
  withEgressTimeout,
  type EgressDeps,
  type EgressWorkOptions,
} from '@relavium/db';
import { z } from 'zod/v4';

import { ProviderIdentitySchema } from '@relavium/shared/provider-definition';
import { containsCredentialText } from '../../providers/definition-text-safety.js';
import type { CatalogConnectionOffers } from './connection-offers.js';
import { CATALOG_DIRECTORY_SEED } from './directory-seed.js';
import { catalogPublicBase } from './catalog-profile.js';

const DIR_LIMIT = 32 * 1024;
const DEADLINE_MS = 1_500;
const entry = z
  .strictObject({
    id: ProviderIdentitySchema,
    name: z
      .string()
      .min(1)
      .max(128)
      .refine(
        (value) =>
          value.trim() === value &&
          Buffer.byteLength(value) <= 128 &&
          !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value) &&
          !containsCredentialText(value),
      ),
    modelCount: z.number().int().min(0).max(100_000),
    publishedModels: z.number().int().min(0).max(100_000),
  })
  .refine((value) => value.publishedModels <= value.modelCount);
const directory = z
  .strictObject({
    schemaVersion: z.literal(1),
    providers: z.array(entry).min(1).max(256),
  })
  .refine((value) => new Set(value.providers.map(({ id }) => id)).size === value.providers.length);
export type CatalogDirectoryEntry = z.infer<typeof entry>;

export function localCatalogDirectory(): readonly CatalogDirectoryEntry[] {
  return CATALOG_DIRECTORY_SEED;
}

export interface CatalogProviderRow extends CatalogDirectoryEntry {
  readonly verified: boolean;
}

export function projectCatalogDirectory(
  offers: Pick<CatalogConnectionOffers, 'directory' | 'blockedProviderIds' | 'blockEditorial'>,
  published: readonly CatalogDirectoryEntry[],
): readonly CatalogProviderRow[] {
  const signed = offers.directory.map((row) => ({
    ...row,
    publishedModels: row.modelCount,
    verified: true,
  }));
  if (offers.blockEditorial) return signed;
  const reservedIds = new Set([...offers.blockedProviderIds, ...signed.map(({ id }) => id)]);
  return [
    ...signed,
    ...published
      .filter(({ id }) => !reservedIds.has(id))
      .map((row) => ({ ...row, verified: false })),
  ];
}

/** Explicit read of display-only source data. The signed install and route registry do not consume this payload. */
export async function refreshCatalogDirectory(
  mirror: string | undefined,
  signal: AbortSignal,
  work?: EgressWorkOptions,
  deps: EgressDeps = nodeEgressDeps,
): Promise<readonly CatalogDirectoryEntry[] | undefined> {
  const url = catalogPublicBase(mirror) + '/catalog/providers.json';
  try {
    return await withEgressTimeout(
      signal,
      DEADLINE_MS,
      async (deadline, retained) => {
        const response = await connectValidated(
          url,
          {
            method: 'GET',
            headers: { accept: 'application/json', 'accept-encoding': 'identity' },
          },
          deps,
          deadline,
          retained,
        );
        if (response.status !== 200) {
          response.dispose();
          return undefined;
        }
        const bytes = await readBounded(response.body, DIR_LIMIT, response.dispose);
        deadline.throwIfAborted();
        const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        const result = directory.safeParse(parsed);
        return result.success ? result.data.providers : undefined;
      },
      work,
    );
  } catch {
    signal.throwIfAborted();
    return undefined;
  }
}
