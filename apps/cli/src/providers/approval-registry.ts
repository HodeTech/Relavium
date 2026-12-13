import { lstatSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { checkedPermissionStateSync } from '../engine/tool-host/fs-native-metadata.js';
import { assertStateDirectory, syncStateDirectory } from '../instructions/owned-state.js';
import { FILE_MODE } from '../permissions/file-state.js';
import {
  draftRegistryState,
  HISTORY_SIDECARS,
  isRegistryFile,
  sameFileIdentity,
  sameRegistry,
  type DraftRegistryState,
} from './draft-registry.js';

/** Authority writes need the ADR-0050 modes in addition to the registry identity. */
export function approvalRegistryState(directory: string): DraftRegistryState {
  const state = draftRegistryState(directory);
  const uid = process.geteuid?.();
  // Windows uses the local operator profile ACL, as the other history writes do.
  if (state.kind !== 'regular' || uid === undefined) return state;
  try {
    const path = realpathSync.native(directory);
    const home = dirname(path);
    const homeState = {
      path: home,
      stat: lstatSync(home, { bigint: true }),
      allowReadable: true,
    } as const;
    const folder = { path, stat: state.parent };
    const metadata = checkedPermissionStateSync();
    for (const parent of [homeState, folder]) {
      if (metadata === undefined) assertStateDirectory(parent);
      else syncStateDirectory(parent, (fd, named) => metadata(fd, named, false));
    }

    const db = join(directory, 'history.db');
    // Opening and closing a separate descriptor for the DB or SHM can drop
    // SQLite's process-scoped locks. The verified private directory protects entry access.
    for (const suffix of ['', ...HISTORY_SIDECARS]) {
      const file = lstatSync(db + suffix, { bigint: true, throwIfNoEntry: false });
      if (suffix !== '' && file === undefined) continue;
      if (
        file === undefined ||
        !isRegistryFile(file) ||
        file.uid !== BigInt(uid) ||
        (file.mode & 0o7777n) !== BigInt(FILE_MODE) ||
        (suffix === '' && !sameFileIdentity(state.file, file))
      )
        return { kind: 'unavailable' };
    }
    return sameRegistry(state, draftRegistryState(directory)) ? state : { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}
