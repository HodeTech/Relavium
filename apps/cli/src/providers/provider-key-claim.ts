import { closeSync, constants, lstatSync, openSync } from 'node:fs';
import { join } from 'node:path';

import { acquireProviderKeyClaim } from '@relavium/db';

import { acquireCommandResource, type CommandLifetime } from '../process/command-lifetime.js';
import { FILE_MODE } from '../permissions/file-state.js';
import { isRegistryFile, sameFileIdentity } from './draft-registry.js';

/** A separate SQLite file keeps the exclusive claim outside history DB writes. */
export function claimProviderKeys(
  directory: string,
  lifetime: CommandLifetime | undefined,
  verifyRegistry: () => boolean,
  nativeAccount?: 'openai' | 'anthropic' | 'gemini' | 'deepseek',
) {
  const path = join(
    directory,
    nativeAccount === undefined
      ? 'provider-key-custody.lock'
      : `native-${nativeAccount}-custody.lock`,
  );
  const uid = process.geteuid?.();
  // The native claim uses the OS account's validated profile directory on Windows.
  const windowsProfile = nativeAccount !== undefined && process.platform === 'win32';
  const privateFile = () => {
    const checked = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    return checked !== undefined &&
      isRegistryFile(checked) &&
      (windowsProfile ||
        (uid !== undefined &&
          checked.uid === BigInt(uid) &&
          (checked.mode & 0o7777n) === BigInt(FILE_MODE))) &&
      checked.size === 0n
      ? checked
      : undefined;
  };
  const unavailable = { kind: 'unavailable' } as const;
  if (!verifyRegistry() || (uid === undefined && !windowsProfile)) return unavailable;
  let identity = privateFile();
  if (identity === undefined) {
    try {
      // Exclusive creation is the only filesystem descriptor we open for
      // this path. Closing a second descriptor could release SQLite locks.
      closeSync(
        openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, FILE_MODE),
      );
    } catch (cause) {
      if (
        typeof cause !== 'object' ||
        cause === null ||
        !('code' in cause) ||
        cause.code !== 'EEXIST'
      )
        return unavailable;
    }
    identity = privateFile();
  }
  if (identity === undefined || !verifyRegistry()) return unavailable;
  const expected = identity;
  const claim = acquireCommandResource(lifetime, (capture) =>
    acquireProviderKeyClaim(path, capture),
  );
  if (claim.kind !== 'held') return { kind: 'busy' as const };
  const verify = (): boolean => {
    const current = privateFile();
    return claim.held() && current !== undefined && sameFileIdentity(expected, current);
  };
  if (!verify()) {
    claim.close();
    return unavailable;
  }
  return { kind: 'held' as const, verify, close: claim.close };
}
