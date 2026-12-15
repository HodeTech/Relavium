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
import {
  catalogUptimeMs,
  readCatalogWithdrawals,
  readInstalledCatalog,
} from './catalog-install.js';
import { catalogChannelProfile, type CatalogChannelProfile } from './catalog-profile.js';
import { bundledProviderDefinitions, matchBundledSetup } from './setup-proposals.js';
import { CatalogWireError } from './wire-json.js';

export interface CatalogConnectionOffers {
  readonly state: 'available' | 'unconfigured' | 'missing' | 'unavailable';
  readonly directory: readonly {
    readonly id: string;
    readonly name: string;
    readonly modelCount: number;
  }[];
  readonly definitions: readonly ProviderDefinitionV1[];
  readonly blockedProviderIds: readonly string[];
  readonly blockEditorial?: true;
}

/** Read the verified local signed generation. Offers are proposals and grant no dispatch authority. */
export async function readCatalogConnectionOffers(
  db: Db,
  directory: string,
  signal: AbortSignal,
  profile: CatalogChannelProfile | undefined = catalogChannelProfile('stable'),
): Promise<CatalogConnectionOffers> {
  if (profile === undefined)
    return { state: 'unconfigured', directory: [], definitions: [], blockedProviderIds: [] };
  const context = {
    directory: join(directory, 'catalog-objects'),
    store: createSignedCatalogStore(db),
    policy: { ...profile, clientVersion: profile.clientVersion ?? CLI_VERSION },
    now: Date.now,
    uptimeMs: catalogUptimeMs,
    signal,
  };
  const blockedProviderIds = new Set<string>();
  let trustRead = false;
  try {
    const retained = readCatalogWithdrawals(context);
    for (const { kind, id } of retained) {
      if (kind === 'provider') blockedProviderIds.add(id);
      // Editorial setup creates a default route and cannot honor a withdrawal of that route.
      if (kind === 'route' && id.endsWith('/default'))
        blockedProviderIds.add(id.slice(0, -'/default'.length));
    }
    trustRead = true;
    const view = await readInstalledCatalog(context);
    signal.throwIfAborted();
    if (view === undefined) {
      const head = context.store.head(profile.channel);
      const packaged =
        profile.setupOnly && head?.activeSha256 == null && head?.pinnedSha256 == null;
      if (!packaged || retained.length === 0)
        return {
          state: packaged ? 'unconfigured' : 'missing',
          directory: [],
          definitions: [],
          blockedProviderIds: [...blockedProviderIds],
        };
    }
    if (view !== undefined && (!view.canExecute || view.clockRewound))
      return {
        state: 'unavailable',
        directory: [],
        definitions: [],
        blockedProviderIds: [
          ...new Set([...blockedProviderIds, ...view.bundle.providers.map(({ id }) => id)]),
        ],
      };
    const blocked = new Set(
      [...retained, ...(view?.revocations ?? [])].map(({ kind, id }) => `${kind}:${id}`),
    );
    const definitions: ProviderDefinitionV1[] = [];
    const entries: CatalogConnectionOffers['directory'][number][] = [];
    for (const provider of view?.bundle.providers ?? bundledProviderDefinitions()) {
      const { id } = provider;
      if (containsProviderCredentialText(provider)) {
        blockedProviderIds.add(id);
        continue;
      }
      if (blocked.has(`provider:${id}`)) {
        blockedProviderIds.add(id);
        continue;
      }
      const routeAllowed = (route: string) => !blocked.has(`route:${id}/${route}`);
      const models = provider.models?.filter(
        ({ id: model, route = 'default' }) =>
          routeAllowed(route) && !blocked.has(`model:${id}/${route}/${model}`),
      );
      const routes = provider.routes?.filter(({ id: route }) => routeAllowed(route));
      entries.push({ id, name: provider.name, modelCount: models?.length ?? 0 });
      // The implicit default route has a required base. A revoked one may still be described in the
      // directory, but cannot be transformed into an executable local proposal.
      if (!routeAllowed('default')) {
        blockedProviderIds.add(id);
        continue;
      }
      if (!CustomProviderIdentitySchema.safeParse(id).success) continue;
      const proposal = {
        ...provider,
        ...(routes === undefined ? {} : { routes }),
        ...(models === undefined ? {} : { models }),
      };
      definitions.push(profile.setupOnly ? matchBundledSetup(proposal) : proposal);
    }
    return {
      state: 'available',
      directory: entries,
      definitions,
      blockedProviderIds: [...blockedProviderIds],
    };
  } catch (error) {
    signal.throwIfAborted();
    if (
      error instanceof CatalogWireError ||
      error instanceof SignedCatalogStateError ||
      isOwnedStorageFailure(error) ||
      (error instanceof Error && 'code' in error && error.code === 'ENOENT')
    )
      return {
        state: 'unavailable',
        directory: [],
        definitions: [],
        blockedProviderIds: [...blockedProviderIds],
        ...(trustRead ? {} : { blockEditorial: true }),
      };
    throw error;
  }
}
