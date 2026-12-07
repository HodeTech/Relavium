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

import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { approvalRegistryState } from './approval-registry.js';
import { sameRegistry } from './draft-registry.js';

export const lifecycleEffect: Readonly<Record<ProviderLifecycleState, string>> = {
  enabled: 'Enable reviewed routes. Each call checks current approval and credentials.',
  disabled: 'Stop new requests on every route. Credentials and past runs stay available.',
  removed:
    'Remove this connection from model selection. Past runs and saved keys are retained. Catalog reconnection requires a new review and key entry.',
};

export const lifecycleRepair = {
  cancelled: 'Provider change cancelled.',
  unavailable: 'Check the local provider registry and try again.',
  missing: 'Import a definition for this provider first.',
  changed: 'The provider changed during review. Refresh and try again.',
  removed: 'This connection was removed. Use catalog setup to reconnect a catalog provider.',
  needs_review: 'Review at least one current route before enabling the provider.',
  upgrade_required: 'Re-import the provider definition to initialize the registry, then retry.',
} as const;

export async function changeProviderLifecycle(
  directory: string,
  provider: string,
  state: ProviderLifecycleState,
  confirm: () => Promise<boolean>,
  assertAdmitting: () => void,
) {
  await preparePermissionState();
  assertAdmitting();
  const registry = approvalRegistryState(directory);
  if (registry.kind !== 'regular') return { kind: 'unavailable' } as const;
  const verifyRegistry = () => sameRegistry(registry, approvalRegistryState(directory));
  const path = join(directory, 'history.db');
  try {
    const reader = openReadOnlyClient(path);
    let before: ReturnType<ReturnType<typeof createProviderDraftStore>['inspect']>;
    try {
      if (!verifyRegistry()) return { kind: 'changed' } as const;
      before = createProviderDraftStore(reader.db).inspect(provider);
    } finally {
      reader.sqlite.close();
    }
    if (before === undefined) return { kind: 'missing' } as const;
    if (before.lifecycle.state === 'removed' && state !== 'removed')
      return { kind: 'removed' } as const;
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
    if (error instanceof ProviderDraftStorageError || isOwnedStorageFailure(error))
      return { kind: 'unavailable' } as const;
    throw error;
  }
}
