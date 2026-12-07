import { join } from 'node:path';
import {
  createSignedCatalogStore,
  isOwnedStorageFailure,
  SignedCatalogStateError,
  type Db,
} from '@relavium/db';
import {
  CustomProviderIdentitySchema,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';

import { containsProviderCredentialText } from '../../providers/definition-text-safety.js';
import { CLI_VERSION } from '../../version.js';
import { catalogUptimeMs, readInstalledCatalog } from './catalog-install.js';
import { catalogChannelProfile, type CatalogChannelProfile } from './catalog-profile.js';
import { CatalogWireError } from './wire-json.js';

export interface CatalogConnectionOffers {
  readonly state: 'available' | 'unconfigured' | 'missing' | 'unavailable';
  readonly definitions: readonly ProviderDefinitionV1[];
}

/** Read the verified local signed generation. Offers are proposals and grant no dispatch authority. */
export async function readCatalogConnectionOffers(
  db: Db,
  directory: string,
  signal: AbortSignal,
  profile: CatalogChannelProfile | undefined = catalogChannelProfile('stable'),
): Promise<CatalogConnectionOffers> {
  if (profile === undefined) return { state: 'unconfigured', definitions: [] };
  try {
    const view = await readInstalledCatalog({
      directory: join(directory, 'catalog-objects'),
      store: createSignedCatalogStore(db),
      policy: { ...profile, clientVersion: profile.clientVersion ?? CLI_VERSION },
      now: Date.now,
      uptimeMs: catalogUptimeMs,
      signal,
    });
    signal.throwIfAborted();
    if (view === undefined) return { state: 'missing', definitions: [] };
    if (!view.canExecute || view.clockRewound) return { state: 'unavailable', definitions: [] };
    const blocked = new Set(
      view.revocations.map(({ kind, id }) => `${kind}:${id.split('/')[0] ?? ''}`),
    );
    const definitions = view.bundle.providers.filter(
      (provider) =>
        CustomProviderIdentitySchema.safeParse(provider.id).success &&
        !blocked.has(`provider:${provider.id}`) &&
        !blocked.has(`route:${provider.id}`) &&
        !blocked.has(`model:${provider.id}`) &&
        !containsProviderCredentialText(provider),
    );
    return { state: 'available', definitions };
  } catch (error) {
    signal.throwIfAborted();
    if (
      error instanceof CatalogWireError ||
      error instanceof SignedCatalogStateError ||
      isOwnedStorageFailure(error) ||
      (error instanceof Error && 'code' in error && error.code === 'ENOENT')
    )
      return { state: 'unavailable', definitions: [] };
    throw error;
  }
}
