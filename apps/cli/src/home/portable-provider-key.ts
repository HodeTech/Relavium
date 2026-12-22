import { incident } from '../diagnostics/source.js';
import { join } from 'node:path';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { openExistingRegistryWriter, type Db, type TxDb } from '@relavium/db';
import type { ProviderRouteApproval } from '@relavium/db/provider-drafts';
import {
  createProviderKeyStore,
  ProviderKeyStorageUpgradeRequired,
} from '@relavium/db/provider-keys';

import {
  catalogChannelProfile,
  type CatalogChannelProfile,
} from '../engine/signed-catalog/catalog-profile.js';
import {
  assertProviderRouteCatalogTrust,
  ProviderRouteAdmissionError,
} from '../providers/approved-route.js';
import { approvalRegistryState } from '../providers/approval-registry.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import {
  hasSupportedKeyStorage,
  providerKeyRegistryScope,
  sameRegistry,
  type DraftRegistryState,
} from '../providers/draft-registry.js';
import { claimProviderKeys } from '../providers/provider-key-claim.js';
import { cleanKeys, persistKey, validKey } from '../providers/provider-key-operations.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { NATIVE_PROMPT_BACK } from '../render/tui/native-prompt-channel.js';
import type { PortableProviderPrompt } from './portable-provider-setup.js';

export interface ReviewedSetupRoute {
  readonly registry: Extract<DraftRegistryState, { kind: 'regular' }>;
  readonly approval: ProviderRouteApproval;
  readonly catalogProfile?: CatalogChannelProfile;
}

type PortableKeyChange =
  | { readonly kind: 'saved'; readonly revision: number }
  | { readonly kind: 'removed'; readonly message: string; readonly cleanupPending: boolean }
  | { readonly kind: 'back' }
  | { readonly kind: 'reopen'; readonly message: string };

export async function changePortableProviderKey(
  directory: string,
  provider: string,
  route: string,
  action: 'key' | 'remove_key',
  ui: PortableProviderPrompt,
  reviewed?: ReviewedSetupRoute & { readonly keyBindingRevision?: number | null },
): Promise<PortableKeyChange | undefined> {
  ui.assertAdmitting();
  const registry = approvalRegistryState(directory);
  if (registry.kind !== 'regular') {
    ui.flow.note('The provider registry is unavailable.');
    return undefined;
  }
  const scope = providerKeyRegistryScope(registry);
  if (scope === undefined || !hasSupportedKeyStorage(directory)) {
    ui.flow.note('Keychain custody is unavailable for this registry.');
    return undefined;
  }
  const verifyRegistry = () => {
    const current = approvalRegistryState(directory);
    return (
      current.kind === 'regular' &&
      sameRegistry(registry, current) &&
      providerKeyRegistryScope(current) === scope
    );
  };
  const opened = openExistingRegistryWriter(join(directory, 'history.db'));
  const store = createProviderKeyStore(opened.db, scope);
  const subject = { provider, route };
  const profile =
    action === 'key' ? (reviewed?.catalogProfile ?? catalogChannelProfile('stable')) : undefined;
  const assertCatalogTrust = (db: Db | TxDb): void =>
    assertProviderRouteCatalogTrust(db, { ...subject, directory }, profile, Date.now, ui.signal);
  const reopen = (message: string): PortableKeyChange => {
    ui.flow.note(message);
    return { kind: 'reopen', message };
  };
  try {
    if (!verifyRegistry()) return undefined;
    const { snapshot, binding, latestRevision } = store.inspect(subject);
    const { draft, approval } = snapshot ?? {};
    const preview =
      draft === undefined ? undefined : prepareProviderRouteReview(draft.definition, route);
    if (
      draft === undefined ||
      containsCredentialText(draft.definition) ||
      (preview === undefined &&
        (action === 'key' || (approval === undefined && latestRevision === 0)))
    ) {
      ui.flow.note('The saved destination could not be read. Reopen this connection.');
      return undefined;
    }
    if (
      reviewed !== undefined &&
      (!sameRegistry(reviewed.registry, registry) ||
        approval?.revision !== reviewed.approval.revision ||
        approval.draftRevision !== reviewed.approval.draftRevision ||
        approval.definitionSha256 !== reviewed.approval.definitionSha256 ||
        approval.routeKey !== reviewed.approval.routeKey ||
        (reviewed.keyBindingRevision !== undefined &&
          (binding?.revision ?? null) !== reviewed.keyBindingRevision))
    ) {
      return reopen('The connection changed. Reopen it to review the destination and key.');
    }
    if (
      action === 'key' &&
      (preview === undefined ||
        approval?.draftRevision !== draft.revision ||
        approval.routeKey !== preview.routeKey ||
        approval.authority.kind !== 'interactive' ||
        approval.authority.credentialSource !== 'keychain')
    ) {
      ui.flow.note('Approve this route for OS keychain custody before setting its key.');
      return undefined;
    }
    let key: string | undefined;
    if (action === 'key' && preview !== undefined) {
      assertCatalogTrust(opened.db);
      ui.flow.note(
        reviewed !== undefined && preview.discoveryPath !== undefined
          ? 'Relavium stores this key in your OS keychain and uses it to check account models.'
          : `Relavium will store this key for ${preview.origin} in your OS keychain.`,
      );
      const answer = await ui.prompt.password({
        message: `${draft.definition.name} API key`,
        validate: (value) => (validKey(value) ? undefined : 'Enter a valid API key.'),
        escape: 'back',
      });
      if (answer === NATIVE_PROMPT_BACK) return { kind: 'back' };
      if (typeof answer !== 'string' || !validKey(answer)) return undefined;
      key = answer.trim();
    } else {
      const answer = await ui.prompt.select({
        message: `Remove the saved key for ${provider} / ${route}?`,
        details: [
          'Removes this saved key. The connection and past runs stay.',
          'Environment keys and defaults stay. Models may stop working.',
          ...(ui.references ? [ui.references(provider)] : []),
        ],
        initialValue: 'cancel',
        options: [
          { value: 'cancel', label: 'Keep key' },
          { value: 'remove', label: 'Remove key', guarded: true },
        ],
        escape: 'back',
      });
      if (answer !== 'remove') return { kind: 'back' };
    }
    await setImmediate();
    ui.assertAdmitting();
    const claim = claimProviderKeys(directory, undefined, verifyRegistry);
    if (claim.kind !== 'held') {
      ui.flow.note('Could not acquire key custody. Wait for the current change and retry.');
      return undefined;
    }
    try {
      const { createOsKeychainStore } = await import('../secrets/os-keychain.js');
      const keychain = createOsKeychainStore(`relavium-provider-${scope}`);
      const guards = {
        verifyRegistry,
        verifyClaim: claim.verify,
        assertAdmitting: ui.assertAdmitting,
        ...(profile === undefined
          ? {}
          : {
              assertRouteCurrent: assertCatalogTrust,
              assertKeyWrite: () => assertCatalogTrust(opened.db),
            }),
        sleep: (ms: number) => setTimeout(ms, undefined, { signal: ui.signal }),
      };
      const version = {
        ...subject,
        expectedBindingRevision: binding?.revision ?? null,
        expectedLatestRevision: latestRevision,
      };
      const cleanupPending = async () => {
        const pending = !ui.signal.aborted && !(await cleanKeys(store, subject, keychain, guards));
        if (pending) incident('cleanup_pending');
        return pending;
      };
      if (key !== undefined && approval !== undefined && preview !== undefined) {
        const outcome = await persistKey(
          store,
          {
            ...version,
            routeKey: preview.routeKey,
            definitionSha256: draft.definitionSha256,
            draftRevision: draft.revision,
            approvalRevision: approval.revision,
            authority: approval.authority,
          },
          key,
          keychain,
          guards,
        );
        if (outcome.kind !== 'published') {
          if (reviewed !== undefined && outcome.kind === 'conflict')
            return reopen('The connection changed. Reopen it to review the destination and key.');
          ui.flow.note('The key could not be saved. Check the keychain and review the route.');
          return undefined;
        }
        ui.flow.committedNote?.('API key saved in the OS keychain.');
        if (await cleanupPending())
          ui.flow.note('Keychain cleanup is pending. Check keychain access and retry.');
        return { kind: 'saved', revision: outcome.revision };
      }
      // Recover an abandoned writer under the same exclusive custody claim.
      await cleanKeys(store, subject, keychain, guards);
      const outcome = await store.revoke(version, guards, draft);
      if (outcome.kind !== 'revoked' && outcome.kind !== 'unchanged')
        return reopen('The key binding changed. Reopen this connection and try again.');
      const message =
        outcome.kind === 'revoked' ? 'API key binding removed.' : 'No key is bound to this route.';
      ui.flow.committedNote?.(message);
      const pending = await cleanupPending();
      return { kind: 'removed', message, cleanupPending: pending };
    } finally {
      claim.close();
    }
  } catch (error) {
    if (error instanceof ProviderRouteAdmissionError)
      return reopen(
        error.reason === 'route_withdrawn'
          ? 'The signed catalog withdrew this route. Choose another connection.'
          : 'The catalog trust state could not be checked. Reopen this connection.',
      );
    if (!(error instanceof ProviderKeyStorageUpgradeRequired)) throw error;
    ui.flow.note('The registry needs a schema upgrade before it can store a key.');
    return undefined;
  } finally {
    opened.sqlite.close();
  }
}
