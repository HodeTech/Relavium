import { deploymentIndex } from '../engine/deployment-index.js';
import {
  createProviderDraftStore,
  ProviderDraftStorageError,
  type ProviderDraft,
  type ProviderRouteApproval,
} from '@relavium/db/provider-drafts';
import { isOwnedStorageFailure, type Db, type ProviderObservationKey } from '@relavium/db';
import { createProviderKeyStore } from '@relavium/db/provider-keys';
import { providerRouteCoordinates } from '@relavium/shared/provider-definition';

import { registrationScope } from '@relavium/llm';
import { bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import { containsCredentialText } from './definition-text-safety.js';
import { draftRegistryState, providerKeyRegistryScope } from './draft-registry.js';

type RouteState =
  | 'origin_conflict'
  | 'review_origin'
  | 'draft'
  | 'review_required'
  | 'reviewed'
  | 'approval_expired'
  | 'disabled'
  | 'withdrawn'
  | 'removed';

function routeState(
  draft: ProviderDraft,
  approval: ProviderRouteApproval | undefined,
  now: number,
): RouteState {
  if (approval === undefined) return 'draft';
  if (approval.draftRevision !== draft.revision) return 'review_required';
  if (approval.authority.kind === 'policy' && approval.authority.expiresAt <= now)
    return 'approval_expired';
  return 'reviewed';
}

/** View the local registry without resolving any credential. */
export function readConnectionInventory(
  db: Db,
  now: number,
  registryScope?: string,
  forRefresh?: (provider: string, route: string, key: ProviderObservationKey | undefined) => void,
) {
  const keys =
    registryScope === undefined ? undefined : createProviderKeyStore(db, registryScope).inventory();
  type Binding = { approvalRevision: number; revision: number };
  const saved = new Map<string, Map<string, Binding>>();
  const retained = new Map<string, Set<string>>();
  for (const { provider, route, approvalRevision, revision, retiredAt } of keys?.bindings ?? []) {
    const retainedRoutes = retained.get(provider) ?? new Set<string>();
    retainedRoutes.add(route);
    retained.set(provider, retainedRoutes);
    if (retiredAt !== null) continue;
    const routes = saved.get(provider) ?? new Map<string, Binding>();
    routes.set(route, { approvalRevision, revision });
    saved.set(provider, routes);
  }
  for (const { provider, route } of keys?.pendingRoutes ?? []) {
    const routes = retained.get(provider) ?? new Set<string>();
    routes.add(route);
    retained.set(provider, routes);
  }
  const cleanup = new Set([
    ...(keys?.pendingRoutes.map(({ provider }) => provider) ?? []),
    ...(keys?.bindings
      .filter(({ retiredAt }) => retiredAt !== null)
      .map(({ provider }) => provider) ?? []),
  ]);
  const drafts = createProviderDraftStore(db);
  const known = new Set(drafts.catalogManagedIds());
  return drafts
    .list(forRefresh === undefined ? 'all' : 'approved')
    .flatMap(({ draft, approvals, lifecycle, providerUuid }) => {
      const { definition } = draft;
      if (containsCredentialText(definition.id)) return [];
      const scope = registrationScope(
        draft.origin ?? 'legacy',
        draft.catalogManaged || known.has(definition.id),
        bundledProviderSetup(definition.id) !== undefined,
      );
      const conflict =
        scope === 'private-conflict'
          ? 'origin_conflict'
          : scope === 'review-origin'
            ? 'review_origin'
            : undefined;
      const { byRoute } = deploymentIndex(definition);
      const routes = [
        { id: 'default', protocol: definition.protocol },
        ...(definition.routes ?? []),
      ]
        .filter(({ id }) => !containsCredentialText(id))
        .map(({ id, protocol }) => {
          const approval = approvals.get(id);
          const state: RouteState =
            lifecycle.state === 'enabled'
              ? (conflict ?? routeState(draft, approval, now))
              : lifecycle.state;
          const coordinates = providerRouteCoordinates(definition, id);
          const requiresKey = coordinates !== undefined && coordinates.authMode !== 'none';
          const binding = saved.get(definition.id)?.get(id);
          const access =
            state !== 'reviewed' || approval === undefined
              ? undefined
              : approval.authority.kind === 'interactive' &&
                  approval.authority.credentialSource === 'none' &&
                  coordinates?.loopback === true &&
                  !requiresKey
                ? ('keyless' as const)
                : binding?.approvalRevision === approval.revision
                  ? ('saved-key' as const)
                  : undefined;
          const canDiscoverWithPolicy =
            state === 'reviewed' &&
            approval?.authority.kind === 'policy' &&
            approval.authority.operations.includes('discover');
          if (
            forRefresh !== undefined &&
            approval !== undefined &&
            (access !== undefined || (!requiresKey && canDiscoverWithPolicy))
          ) {
            forRefresh(
              definition.id,
              id,
              providerUuid === undefined
                ? undefined
                : {
                    providerUuid,
                    routeId: id,
                    approvalRevision: approval.revision,
                    bindingRevision: access === 'saved-key' ? (binding?.revision ?? 0) : 0,
                  },
            );
          }
          return {
            id,
            protocol,
            state,
            requiresKey,
            canSaveKey:
              requiresKey &&
              state === 'reviewed' &&
              approval?.authority.kind === 'interactive' &&
              approval.authority.credentialSource === 'keychain',
            canDiscoverWithPolicy,
            hasRetainedKey: retained.get(definition.id)?.has(id) === true,
            modelCount: byRoute.get(id)?.size ?? 0,
            access,
          };
        });
      const currentRoutes = new Set(routes.map(({ id }) => id));
      const formerRoutes = [
        ...new Set([...approvals.keys(), ...(retained.get(definition.id) ?? [])]),
      ]
        .filter((id) => !currentRoutes.has(id) && !containsCredentialText(id))
        .sort();
      return [
        {
          name: definition.id,
          displayName: sanitizeUntrustedInline(definition.name),
          revision: draft.revision,
          state: lifecycle.state,
          custodyChecked: keys !== undefined,
          hasKey: saved.has(definition.id),
          hasCurrentKey: routes.some(({ access }) => access === 'saved-key'),
          cleanupPending: cleanup.has(definition.id),
          routes,
          formerRoutes,
        },
      ];
    });
}

/** Prepare host-side route inspection when the operator has registered portable providers. */
export function prepareReviewedProviderRegistry(db: Db): Promise<void> | undefined {
  if (process.platform !== 'darwin') return undefined;
  try {
    if (createProviderDraftStore(db).hasReviewedProviders()) return preparePermissionState();
  } catch (cause) {
    if (!(cause instanceof ProviderDraftStorageError) && !isOwnedStorageFailure(cause)) throw cause;
  }
  return undefined;
}

function localRegistryScope(directory: string): string | undefined {
  const registry = draftRegistryState(directory);
  return registry.kind === 'regular' ? providerKeyRegistryScope(registry) : undefined;
}

/** Scope custody metadata to the operator's current physical registry. */
export function readLocalConnectionInventory(db: Db, now: number, directory: string) {
  return readConnectionInventory(db, now, localRegistryScope(directory));
}

// Keep registry identifiers out of the visible connection inventory.
export function reviewedAccountTargets(db: Db, now: number, directory: string) {
  const targets: { provider: string; route: string; key: ProviderObservationKey | undefined }[] =
    [];
  readConnectionInventory(db, now, localRegistryScope(directory), (provider, route, key) => {
    targets.push({ provider, route, key });
  });
  return targets;
}

/** Check only stored bindings and their current routes. Home need not read unrelated drafts. */
export function hasLocalReviewedProviderKey(db: Db, now: number, directory: string): boolean {
  const scope = localRegistryScope(directory);
  if (scope === undefined) return false;
  try {
    const bindings = createProviderKeyStore(db, scope).inventory()?.bindings;
    if (bindings === undefined || bindings.length === 0) return false;
    const drafts = createProviderDraftStore(db);
    return bindings.some(({ provider, route, approvalRevision, retiredAt }) => {
      if (retiredAt !== null) return false;
      try {
        const snapshot = drafts.inspect(provider, route, scope);
        return (
          snapshot?.lifecycle.state === 'enabled' &&
          snapshot.catalogConflict !== true &&
          (snapshot.draft.origin === 'catalog' || bundledProviderSetup(provider) === undefined) &&
          snapshot.approval?.revision === approvalRevision &&
          routeState(snapshot.draft, snapshot.approval, now) === 'reviewed'
        );
      } catch (cause) {
        if (cause instanceof ProviderDraftStorageError) return false;
        throw cause;
      }
    });
  } catch (cause) {
    if (isOwnedStorageFailure(cause)) return false;
    throw cause;
  }
}

export type ProviderConnectionInventory = ReturnType<typeof readConnectionInventory>[number];

export function hasConnectedRoute(connection: ProviderConnectionInventory): boolean {
  return connection.routes.some(({ access }) => access !== undefined);
}

export function isSavedConnection(connection: ProviderConnectionInventory): boolean {
  return connection.state === 'removed'
    ? connection.hasKey || connection.cleanupPending
    : !hasConnectedRoute(connection);
}

export function connectionRouteLabel(state: RouteState): string {
  switch (state) {
    case 'origin_conflict':
      return 'Local and catalog IDs conflict';
    case 'review_origin':
      return 'Review provider origin';
    case 'disabled':
      return 'Disabled';
    case 'withdrawn':
      return 'Withdrawn by catalog';
    case 'removed':
      return 'Removed';
    case 'draft':
      return 'Needs review';
    case 'review_required':
      return 'Review changes';
    case 'approval_expired':
      return 'Approval expired';
    case 'reviewed':
      return 'Route reviewed';
  }
}
