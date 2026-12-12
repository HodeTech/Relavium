import { join } from 'node:path';
import {
  isOwnedStorageFailure,
  SignedCatalogStateError,
  createSignedCatalogTrustReader,
  type Db,
  type TxDb,
} from '@relavium/db';
import { hasCatalogProviderScope, type ProviderDraft } from '@relavium/db/provider-drafts';
import {
  providerRouteCoordinates,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import {
  catalogUptimeMs,
  readCatalogExecutionAuthority,
} from '../engine/signed-catalog/catalog-install.js';
import { CatalogWireError } from '../engine/signed-catalog/wire-json.js';
import {
  catalogChannelProfile,
  type CatalogChannelProfile,
} from '../engine/signed-catalog/catalog-profile.js';
import { bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import { CLI_VERSION } from '../version.js';

/** A publisher cannot declare loopback. Otherwise every known recipient for this
 * name must have a distinct host. A new path or auth mode alone proves nothing. */
export function independentRecipient(
  definition: ProviderDefinitionV1,
  route: string,
  recipients: readonly ProviderDefinitionV1[],
): boolean {
  const local = providerRouteCoordinates(definition, route);
  if (local === undefined) return false;
  if (local.loopback) return true;
  const publicDefinitions = recipients.filter(({ id }) => id === definition.id);
  return (
    publicDefinitions.length > 0 &&
    publicDefinitions.every((published) =>
      ['default', ...(published.routes ?? []).map(({ id }) => id)].every((id) => {
        const candidate = providerRouteCoordinates(published, id);
        return candidate !== undefined && local.host !== candidate.host;
      }),
    )
  );
}

export function installedCatalogAuthority(
  db: Db | TxDb,
  directory: string,
  now: number,
  signal: AbortSignal,
  preparedOnly: boolean,
  profile: CatalogChannelProfile | undefined,
  uptimeMs: (() => number) | null = catalogUptimeMs,
) {
  return profile === undefined
    ? undefined
    : readCatalogExecutionAuthority(
        {
          store: createSignedCatalogTrustReader(db),
          directory: join(directory, 'catalog-objects'),
          policy: { ...profile, clientVersion: profile.clientVersion ?? CLI_VERSION },
          now: () => now,
          ...(uptimeMs === null ? {} : { uptimeMs }),
          signal,
        },
        preparedOnly,
      );
}

type Authority = ReturnType<typeof installedCatalogAuthority>;

export function isWithdrawn(
  authority: Authority,
  provider: string,
  route: string,
  model?: string,
): boolean {
  return (
    authority?.revocations.some(({ kind, id }) =>
      kind === 'provider'
        ? id === provider
        : kind === 'route'
          ? id === provider + '/' + route
          : model !== undefined && id === provider + '/' + route + '/' + model,
    ) === true
  );
}

/** Resolve ownership before applying any withdrawals, prices or qualifications. */
export function catalogRouteScope(
  db: Db | TxDb,
  provider: string,
  route: string,
  draft: Pick<ProviderDraft, 'origin' | 'definition'> | undefined,
  read: () => Authority,
) {
  const bundled = bundledProviderSetup(provider);
  const reserved = hasCatalogProviderScope(db, provider);
  const operator = draft?.origin === 'operator';
  if (
    operator &&
    ((!reserved && bundled === undefined) || independentRecipient(draft.definition, route, []))
  )
    return { kind: 'private', authority: undefined } as const;
  const authority = read();
  const recipients = [
    ...(bundled === undefined ? [] : [bundled]),
    ...(authority?.active?.providerDefinitions ?? []),
    ...(authority?.selected?.providerDefinitions ?? []),
  ];
  if (
    draft !== undefined &&
    draft.origin !== 'catalog' &&
    (reserved || recipients.some(({ id }) => id === provider))
  ) {
    if (
      operator &&
      (!reserved || authority?.selected !== undefined) &&
      independentRecipient(draft.definition, route, recipients)
    )
      return { kind: 'private', authority: undefined } as const;
    return { kind: 'conflict', authority } as const;
  }
  if (
    authority?.executionBlocked === true &&
    (authority.unknownProviderScope ||
      reserved ||
      bundled !== undefined ||
      draft?.origin === 'catalog')
  )
    return { kind: 'blocked', authority } as const;
  return { kind: 'current', authority } as const;
}

export function inspectRouteCatalog(
  db: Db | TxDb,
  draft: ProviderDraft,
  route: string,
  directory: string,
  now: number,
  profile = catalogChannelProfile('stable'),
) {
  if (draft.origin !== 'catalog' && draft.catalogManaged) return 'review_origin';
  const provider = draft.definition.id;
  try {
    const scope = catalogRouteScope(db, provider, route, draft, () =>
      installedCatalogAuthority(db, directory, now, new AbortController().signal, false, profile),
    );
    if (scope.kind === 'conflict')
      return draft.origin === 'operator' ? 'origin_conflict' : 'review_origin';
    if (scope.kind === 'blocked' || isWithdrawn(scope.authority, provider, route))
      return 'withdrawn';
    return undefined;
  } catch (error) {
    if (
      error instanceof CatalogWireError ||
      error instanceof SignedCatalogStateError ||
      isOwnedStorageFailure(error)
    )
      return 'review_required';
    throw error;
  }
}
