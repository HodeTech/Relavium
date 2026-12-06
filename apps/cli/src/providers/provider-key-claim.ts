import { closeSync, constants, lstatSync, openSync, statfsSync } from 'node:fs';
import { join } from 'node:path';

import { acquireProviderKeyClaim } from '@relavium/db';

import { acquireCommandResource, type CommandLifetime } from '../process/command-lifetime.js';
import { FILE_MODE } from '../permissions/file-state.js';
import { isRegistryFile, sameFileIdentity } from './draft-registry.js';

export function hasSupportedKeyStorage(directory: string): boolean {
  if (process.platform === 'darwin') return true; // The registry ACL guard requires local APFS.
  if (process.platform !== 'linux') return false;
  try {
    const { type } = statfsSync(directory, { bigint: true });
    // Local Linux profiles also qualified by the native write adapter.
    return type === 0xef53n || type === 0x58465342n || type === 0x794c7630n;
  } catch {
    return false;
  }
}

/** A separate SQLite file keeps the exclusive claim outside history DB writes. */
export function claimProviderKeys(
  directory: string,
  lifetime: CommandLifetime | undefined,
  verifyRegistry: () => boolean,
) {
  const path = join(directory, 'provider-key-custody.lock');
  const uid = process.geteuid?.();
  const privateFile = () => {
    const checked = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    return uid !== undefined &&
      checked !== undefined &&
      isRegistryFile(checked) &&
      checked.uid === BigInt(uid) &&
      (checked.mode & 0o7777n) === BigInt(FILE_MODE) &&
      checked.size === 0n
      ? checked
      : undefined;
  };
  const unavailable = { kind: 'unavailable' } as const;
  if (!verifyRegistry() || uid === undefined) return unavailable;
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
