import { isOwnedStorageFailure } from '@relavium/db';
import type { BuiltInProviderId } from '@relavium/llm';

import { keychainAccount, type KeychainStore } from '../secrets/keychain.js';

/** No credential value is captured. The confirmed account stays under the same claim through deletion. */
export async function removeNativeProviderKey(
  keychain: KeychainStore,
  provider: BuiltInProviderId,
  confirm: () => Promise<boolean>,
  assertAdmitting: () => void,
  forget: () => void,
  begin: () => void,
) {
  const claim = await keychain.claimBuiltIn?.(provider);
  if (claim === undefined) return 'busy' as const;
  try {
    assertAdmitting();
    if (!(await confirm())) return 'cancelled' as const;
    assertAdmitting();
    if (!claim.verify()) return 'busy' as const;
    begin();
    assertAdmitting();
    if (!claim.verify()) return 'busy' as const;
    const removed = keychain.delete(keychainAccount(provider));
    if (!claim.verify()) return 'archive_pending' as const;
    try {
      forget();
    } catch (error) {
      if (isOwnedStorageFailure(error)) return 'archive_pending' as const;
      throw error;
    }
    return removed ? ('removed' as const) : ('absent' as const);
  } finally {
    claim.close();
  }
}
