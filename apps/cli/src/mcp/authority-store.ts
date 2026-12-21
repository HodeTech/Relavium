import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { globalConfigDir } from '../config/paths.js';

import {
  McpAuthorityDatabaseError,
  withMcpAuthorityDatabase,
  type McpAuthorityDatabase,
} from '@relavium/db';

import { checkedPermissionStateSync } from '../engine/tool-host/fs-native-metadata.js';
import {
  assertStateFilePath,
  instructionStateDirectory,
  withStateFile,
} from '../instructions/owned-state.js';
import { hasSupportedKeyStorage } from '../providers/draft-registry.js';

const FILE = 'mcp-authority.db';

/** For non-granting operations. A missing journal has no approvals to
 * retire. Any existing object must still go through verified storage. */
export function mcpAuthorityExists(home: string): boolean {
  return lstatSync(join(globalConfigDir(home), FILE), { throwIfNoEntry: false }) !== undefined;
}

export function mcpDigest(values: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

/** The public config and cache are outside the authority DB's physical ownership. */
export function withLocalMcpAuthority<T>(
  home: string,
  write: boolean,
  operation: (store: McpAuthorityDatabase, identity: string) => T,
  existingOnly = false,
  searchReviewScope?: string,
): T | undefined {
  if (searchReviewScope !== undefined && !/^[0-9a-f]{64}$/u.test(searchReviewScope))
    throw new McpAuthorityDatabaseError('unavailable');
  const filename = searchReviewScope ? 'mcp-search-' + searchReviewScope + '.db' : FILE;
  const uid = process.geteuid?.();
  if (uid === undefined) throw new McpAuthorityDatabaseError('unavailable');
  const nativeCheck = checkedPermissionStateSync();
  const checkPermissions = (fd: number, path: string) => nativeCheck?.(fd, path, false);
  const folder = instructionStateDirectory(
    home,
    write && !existingOnly,
    undefined,
    undefined,
    checkPermissions,
  );
  if (folder === undefined) return undefined;
  if (!hasSupportedKeyStorage(folder.path)) throw new McpAuthorityDatabaseError('unavailable');
  const file = withStateFile(
    folder,
    filename,
    write && !existingOnly ? 'append' : 'read',
    ({ fd, path, stat }) => {
      checkPermissions(fd, path);
      return { path, stat };
    },
  );
  if (file === undefined) return undefined;
  const verify = () => {
    assertStateFilePath(folder, file.path, file.stat);
    for (const suffix of ['-journal', '-wal', '-shm']) {
      const sidecar = lstatSync(file.path + suffix, { bigint: true, throwIfNoEntry: false });
      if (sidecar === undefined) continue;
      if (
        !sidecar.isFile() ||
        sidecar.nlink !== 1n ||
        sidecar.uid !== BigInt(uid) ||
        (sidecar.mode & 0o7777n) !== 0o600n
      )
        throw new McpAuthorityDatabaseError('unavailable');
    }
  };
  const identity = mcpDigest([
    'mcp-authority-v1',
    ...(searchReviewScope ? [filename] : []),
    folder.path,
    String(folder.stat.dev),
    String(folder.stat.ino),
    String(file.stat.dev),
    String(file.stat.ino),
    String(uid),
  ]);
  return withMcpAuthorityDatabase(
    {
      path: file.path,
      identity,
      readonly: !write,
      initialize: write && !existingOnly && file.stat.size === 0n,
      verify,
    },
    (store) => operation(store, identity),
  );
}
