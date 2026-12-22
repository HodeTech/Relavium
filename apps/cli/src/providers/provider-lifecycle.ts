import { incident } from '../diagnostics/source.js';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import {
  isOwnedStorageFailure,
  openExistingRegistryWriter,
  openReadOnlyClient,
} from '@relavium/db';
import {
  createProviderDraftStore,
  ProviderDraftStorageError,
  type ProviderLifecycleState,
} from '@relavium/db/provider-drafts';

import {
  createProviderKeyStore,
  ProviderKeyStorageUpgradeRequired,
} from '@relavium/db/provider-keys';

import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { approvalRegistryState } from './approval-registry.js';
import {
  hasSupportedKeyStorage,
  providerKeyRegistryScope,
  sameRegistry,
} from './draft-registry.js';
import { claimProviderKeys } from './provider-key-claim.js';
import { cleanKeys } from './provider-key-operations.js';

export const lifecycleEffect: Readonly<Record<ProviderLifecycleState, string>> = {
  enabled: 'Enable reviewed routes. Each call checks current approval and credentials.',
  disabled: 'Stop new requests on every route. Credentials and past runs stay available.',
  removed: 'Remove this connection and its saved API keys from this device. Past runs are kept.',
};

export const lifecycleRepair = {
  cancelled: 'Provider change cancelled.',
  unavailable: 'Check the local provider registry and try again.',
  missing: 'Import a definition for this provider first.',
  changed: 'The provider changed during review. Refresh and try again.',
  removed:
    'Reconnect catalog providers through catalog setup. For an imported definition, get the version from provider explain, run provider import <file> --replace <revision:sha256>, then review the route again.',
  needs_review: 'Review at least one current route before enabling the provider.',
  upgrade_required: 'Re-import the provider definition to initialize the registry, then retry.',
} as const;

function unavailable() {
  incident('storage_failed');
  return { kind: 'unavailable' } as const;
}

export async function changeProviderLifecycle(
  directory: string,
  provider: string,
  state: ProviderLifecycleState,
  confirm: () => Promise<boolean>,
  assertAdmitting: () => void,
  onArchived?: () => void,
) {
  await preparePermissionState();
  assertAdmitting();
  const registry = approvalRegistryState(directory);
  if (registry.kind !== 'regular') return unavailable();
  const verifyRegistry = () => sameRegistry(registry, approvalRegistryState(directory));
  const path = join(directory, 'history.db');
  try {
    if (state === 'removed') {
      const scope = providerKeyRegistryScope(registry);
      if (scope === undefined) return unavailable();
      const verifyScope = () => {
        const current = approvalRegistryState(directory);
        return (
          current.kind === 'regular' &&
          sameRegistry(registry, current) &&
          providerKeyRegistryScope(current) === scope
        );
      };
      const reader = openReadOnlyClient(path);
      let removal: ReturnType<ReturnType<typeof createProviderKeyStore>['prepareRemoval']>;
      try {
        if (!verifyScope()) return { kind: 'changed' } as const;
        removal = createProviderKeyStore(reader.db, scope).prepareRemoval(provider);
      } finally {
        reader.sqlite.close();
      }
      if (removal === undefined) return { kind: 'missing' } as const;
      if (!(await confirm())) return { kind: 'cancelled' } as const;
      await setImmediate();
      assertAdmitting();
      if (!verifyScope()) return { kind: 'changed' } as const;
      const supported = hasSupportedKeyStorage(directory);
      const claim = supported ? claimProviderKeys(directory, undefined, verifyScope) : undefined;
      if (
        (claim !== undefined && claim.kind !== 'held') ||
        (!supported && removal.routes.length > 0)
      )
        return unavailable();
      try {
        const writer = openExistingRegistryWriter(path);
        try {
          const { snapshot, stageRetirement, routes } = removal;
          const verify = () => verifyScope() && (claim?.verify() ?? true);
          const result = createProviderDraftStore(writer.db).changeLifecycle(
            {
              provider,
              expectedVersion: snapshot.draft,
              expectedLifecycle: snapshot.lifecycle,
              state,
            },
            verify,
            stageRetirement,
          );
          if (result.kind !== 'saved') return result;
          onArchived?.();
          if (routes.length === 0) return result;
          const { createOsKeychainStore } = await import('../secrets/os-keychain.js');
          const keychain = createOsKeychainStore(`relavium-provider-${scope}`);
          const keyStore = createProviderKeyStore(writer.db, scope);
          const guards = { verifyRegistry: verifyScope, verifyClaim: verify, assertAdmitting };
          let cleanupPending = false;
          try {
            for (const route of routes) {
              const removed = await cleanKeys(
                keyStore,
                { provider, route },
                keychain,
                guards,
                true,
              );
              cleanupPending ||= !removed;
            }
          } catch (error) {
            if (
              !(error instanceof ProviderKeyStorageUpgradeRequired) &&
              !(error instanceof ProviderDraftStorageError) &&
              !isOwnedStorageFailure(error)
            )
              throw error;
            cleanupPending = true;
          }
          if (cleanupPending) incident('cleanup_pending');
          return { ...result, cleanupPending } as const;
        } finally {
          writer.sqlite.close();
        }
      } finally {
        claim?.close();
      }
    }
    const reader = openReadOnlyClient(path);
    let before: ReturnType<ReturnType<typeof createProviderDraftStore>['inspect']>;
    try {
      if (!verifyRegistry()) return { kind: 'changed' } as const;
      before = createProviderDraftStore(reader.db).inspect(provider);
    } finally {
      reader.sqlite.close();
    }
    if (before === undefined) return { kind: 'missing' } as const;
    if (before.lifecycle.state === 'removed') return { kind: 'removed' } as const;
    if (!(await confirm())) return { kind: 'cancelled' } as const;
    await setImmediate();
    assertAdmitting();
    if (!verifyRegistry()) return { kind: 'changed' } as const;
    const writer = openExistingRegistryWriter(path);
    try {
      return createProviderDraftStore(writer.db).changeLifecycle(
        {
          provider,
          expectedVersion: before.draft,
          expectedLifecycle: before.lifecycle,
          state,
        },
        verifyRegistry,
      );
    } finally {
      writer.sqlite.close();
    }
  } catch (error) {
    if (error instanceof ProviderKeyStorageUpgradeRequired)
      return { kind: 'upgrade_required' } as const;
    if (error instanceof ProviderDraftStorageError || isOwnedStorageFailure(error))
      return unavailable();
    throw error;
  }
}
