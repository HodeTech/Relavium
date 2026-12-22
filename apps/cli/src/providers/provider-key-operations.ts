import { incident } from '../diagnostics/source.js';
import { setImmediate } from 'node:timers/promises';
import type {
  createProviderKeyStore,
  ProviderKeyRoute,
  ProviderKeyTarget,
} from '@relavium/db/provider-keys';

import {
  keychainAccount,
  KeychainUnavailableError,
  type KeychainStore,
} from '../secrets/keychain.js';
import { isRouteCredential } from './route-credential.js';

type KeyStore = ReturnType<typeof createProviderKeyStore>;
type KeyGuards = Parameters<KeyStore['reserve']>[1];

export function validKey(raw: string): boolean {
  return isRouteCredential(raw.trim());
}

export async function cleanKeys(
  store: KeyStore,
  route: ProviderKeyRoute,
  keychain: KeychainStore,
  guards: KeyGuards,
  drain = false,
): Promise<boolean> {
  for (;;) {
    const ready = await store.collectCleanup(route, guards);
    if (ready.kind !== 'collected') return false;
    let completed = true;
    for (const item of ready.items) {
      await setImmediate();
      guards.assertAdmitting?.();
      if (!guards.verifyRegistry() || !guards.verifyClaim()) return false;
      try {
        keychain.delete(keychainAccount(route.provider, item.keyId));
        const result = await store.acknowledgeCleanup(item, guards);
        completed &&= result.kind === 'done';
      } catch (cause) {
        if (!(cause instanceof KeychainUnavailableError)) throw cause;
        return false;
      }
    }
    if (!completed || !ready.remaining || !drain) return completed && !ready.remaining;
  }
}

export async function persistKey(
  store: KeyStore,
  target: ProviderKeyTarget,
  raw: string,
  keychain: KeychainStore,
  guards: KeyGuards & { readonly assertKeyWrite?: () => void },
) {
  guards.assertAdmitting?.();
  if (!isRouteCredential(raw)) return { kind: 'credential_unavailable' as const };
  await cleanKeys(store, target, keychain, guards);
  const reserved = await store.reserve(target, guards);
  if (reserved.kind !== 'reserved') return reserved;
  const { write } = reserved;
  let published = false;
  try {
    guards.assertAdmitting?.();
    if (!guards.verifyRegistry() || !guards.verifyClaim()) return { kind: 'conflict' as const };
    guards.assertKeyWrite?.();
    const ref = keychainAccount(target.provider, write.keyId);
    keychain.set(ref, raw);
    if (keychain.get(ref) !== raw) {
      incident('credential_failed');
      return { kind: 'credential_unavailable' as const };
    }
    // Deliver queued stop signals before a native keychain call can lead to a commit.
    await setImmediate();
    const result = await store.publish(write, guards);
    published = result.kind === 'published';
    return result;
  } catch (cause) {
    if (!(cause instanceof KeychainUnavailableError)) throw cause;
    return { kind: 'credential_unavailable' as const };
  } finally {
    // A missing intent may mean commit succeeded. Only the surviving, owned
    // intent can enter cleanup. A stop keeps it for process-death recovery.
    if (!published) await store.abandon(write, guards);
  }
}
