import { classified, incident } from '../diagnostics/source.js';
import { userInfo } from 'node:os';
import { AsyncEntry, Entry } from '@napi-rs/keyring';

import {
  checkedPermissionStateSync,
  preparePermissionState,
} from '../engine/tool-host/fs-native-metadata.js';
import {
  assertStateDirectory,
  instructionStateDirectory,
  syncStateDirectory,
} from '../instructions/owned-state.js';
import { claimProviderKeys } from '../providers/provider-key-claim.js';
import { KeychainUnavailableError, type KeychainStore } from './keychain.js';

/**
 * The concrete OS-keychain accessor over `@napi-rs/keyring` (a maintained N-API credential lib — **not** the
 * archived `keytar`, [ADR-0019](../../../../docs/decisions/0019-cli-node-keychain-library.md)). This is the
 * **only** module that loads the native binding; the `provider` commands and the key resolver depend on the
 * platform-free {@link KeychainStore} interface (`./keychain.ts`), so they unit-test against an in-memory
 * fake. Production (`commands/specs.ts`) injects this one.
 */

const SERVICE = 'relavium';
// Several hosts can own distinct stores for the same OS account. Invalidate
// pending observations conservatively on every local mutation attempt.
let displayGeneration = {};

const claimBuiltIn: NonNullable<KeychainStore['claimBuiltIn']> = async (provider) => {
  await preparePermissionState();
  try {
    // HOME can change the registry. The OS account still owns the same keychain entry.
    const home = userInfo().homedir;
    const metadata = checkedPermissionStateSync();
    const check =
      metadata === undefined ? undefined : (fd: number, path: string) => metadata(fd, path, false);
    const folder = instructionStateDirectory(home, true, undefined, undefined, check);
    if (folder === undefined) return undefined;
    const verify = () => {
      try {
        if (check === undefined) assertStateDirectory(folder);
        else syncStateDirectory(folder, check);
        return true;
      } catch {
        return false;
      }
    };
    const claim = claimProviderKeys(folder.path, undefined, verify, provider);
    if (claim.kind !== 'held') return undefined;
    return { verify: () => verify() && claim.verify(), close: claim.close };
  } catch {
    return undefined;
  }
};

/** Wire a {@link KeychainStore} over the OS keychain via `@napi-rs/keyring` (service `relavium`). */
export function createOsKeychainStore(service: string = SERVICE): KeychainStore {
  const entry = (account: string): Entry => new Entry(service, account);
  return {
    ...(service === SERVICE ? { claimBuiltIn } : {}),
    display: {
      generation: () => displayGeneration,
      read: async (account, signal) => {
        if (signal.aborted) return;
        const generation = displayGeneration;
        try {
          const value = await new AsyncEntry(service, account).getPassword(signal);
          if (signal.aborted || generation !== displayGeneration) return;
          return value ? 'present' : 'absent';
        } catch {
          if (signal.aborted || generation !== displayGeneration) return;
          incident('credential_failed');
          return 'unavailable';
        }
      },
    },
    get: (account) => {
      try {
        return entry(account).getPassword(); // `null` for an absent entry — not an error in @napi-rs/keyring
      } catch (err) {
        // Native failures can contain credentials or have hostile accessors. Keep them private.
        throw classified(
          'credential_failed',
          new KeychainUnavailableError('OS keychain is unavailable.', {
            cause: err,
          }),
        );
      }
    },
    set: (account, secret) => {
      displayGeneration = {};
      try {
        entry(account).setPassword(secret);
      } catch (err) {
        throw classified(
          'credential_failed',
          new KeychainUnavailableError('could not write to the OS keychain.', {
            cause: err,
          }),
        );
      }
    },
    delete: (account) => {
      displayGeneration = {};
      try {
        return entry(account).deletePassword();
      } catch (err) {
        throw classified(
          'credential_failed',
          new KeychainUnavailableError('could not access the OS keychain.', {
            cause: err,
          }),
        );
      }
    },
  };
}
