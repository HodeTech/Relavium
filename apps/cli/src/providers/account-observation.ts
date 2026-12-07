import { join } from 'node:path';
import {
  createProviderObservationStore,
  isOwnedStorageFailure,
  openReadOnlyClient,
  readProviderModelObservation,
} from '@relavium/db';
import {
  inspectProviderConnectionSnapshot,
  ProviderDraftStorageError,
  type ProviderDraft,
} from '@relavium/db/provider-drafts';

import { draftRegistryState, providerKeyRegistryScope, sameRegistry } from './draft-registry.js';
import { prepareProviderRouteReview } from './route-preview.js';

/** Read recorded observations from the current review without opening credentials or networking. */
export function findAccountModelObservations(
  directory: string,
  draft: ProviderDraft,
  modelId: string,
) {
  const unavailable = { kind: 'unavailable' } as const;
  const registry = draftRegistryState(directory);
  if (registry.kind !== 'regular') return unavailable;
  const registryScope = providerKeyRegistryScope(registry);
  if (registryScope === undefined) return unavailable;
  const routes = ['default', ...(draft.definition.routes?.map(({ id }) => id) ?? [])];
  try {
    const opened = openReadOnlyClient(join(directory, 'history.db'));
    try {
      const store = createProviderObservationStore(opened.db);
      store.assertAvailable();
      const entries = store.readSnapshot((tx) =>
        routes.flatMap((route) => {
          const snapshot = inspectProviderConnectionSnapshot(
            tx,
            draft.definition.id,
            route,
            registryScope,
          );
          const approval = snapshot?.approval;
          const review = prepareProviderRouteReview(draft.definition, route);
          if (
            snapshot?.providerUuid === undefined ||
            approval === undefined ||
            review === undefined ||
            snapshot.draft.revision !== draft.revision ||
            snapshot.draft.definitionSha256 !== draft.definitionSha256 ||
            approval.draftRevision !== draft.revision ||
            approval.definitionSha256 !== draft.definitionSha256 ||
            approval.routeKey !== review.routeKey
          )
            return [];
          const source = approval.authority.credentialSource;
          const bindingRevision =
            source === 'none' && review.destination === 'loopback'
              ? 0
              : source === 'keychain'
                ? snapshot.keyBinding?.revision
                : undefined;
          if (bindingRevision === undefined) return [];
          const record = readProviderModelObservation(
            tx,
            {
              providerUuid: snapshot.providerUuid,
              routeId: route,
              approvalRevision: approval.revision,
              bindingRevision,
            },
            modelId,
          );
          if (record === undefined || record.refresh.lastCompleteAt === null) return [];
          const now = Date.now();
          const grant = approval.authority;
          const approvalState =
            grant.kind === 'interactive'
              ? 'reviewed'
              : grant.expiresAt <= now
                ? 'policy_expired'
                : 'policy_unchecked';
          return [
            {
              route,
              model: record.model,
              observedAt: record.refresh.lastCompleteAt,
              latestRefresh: record.refresh.status,
              stale:
                record.refresh.status !== 'complete' ||
                now - record.refresh.lastCompleteAt > 86_400_000,
              approvalState,
            } as const,
          ];
        }),
      );
      return sameRegistry(registry, draftRegistryState(directory))
        ? { kind: 'ok' as const, entries }
        : unavailable;
    } finally {
      opened.sqlite.close();
    }
  } catch (cause) {
    if (cause instanceof ProviderDraftStorageError || isOwnedStorageFailure(cause))
      return unavailable;
    throw cause;
  }
}
