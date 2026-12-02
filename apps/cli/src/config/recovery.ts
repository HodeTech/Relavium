import { randomUUID } from 'node:crypto';
import { linkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import {
  appendStateFile,
  assertStateDirectory,
  assertStateFilePath,
  instructionStateChild,
  instructionStateDirectory,
  sameStateFileSnapshot,
  syncStateDirectory,
  withStateFile,
} from '../instructions/owned-state.js';

export class ConfigRecoveryError extends Error {
  constructor(cause?: unknown) {
    super('Could not verify a private recovery copy. No preferences were reset.', { cause });
    this.name = 'ConfigRecoveryError';
  }
}

export interface ConfigRecovery {
  readonly path: string;
  verify(): void;
}

/** The default target already exists. Check its parent before the writer stages beside it. */
export function assertDefaultRecoveryTarget(home: string): void {
  try {
    if (instructionStateDirectory(home, false, undefined, true) === undefined)
      throw new ConfigRecoveryError();
  } catch (cause) {
    if (cause instanceof ConfigRecoveryError) throw cause;
    throw new ConfigRecoveryError(cause);
  }
}

/** Use the operator state directory even when the selected config lives elsewhere. */
export function saveConfigRecovery(home: string, bytes: Uint8Array): ConfigRecovery {
  try {
    const state = instructionStateDirectory(home, true, undefined, true);
    if (state === undefined) throw new ConfigRecoveryError();
    const folder = instructionStateChild(state, 'settings-recovery', true);
    if (folder === undefined) throw new ConfigRecoveryError();
    const name = `config-${randomUUID()}.toml`;
    const path = join(folder.path, name);
    const snapshot = withStateFile(folder, `${name}.pending`, 'new', (file) => {
      const written = appendStateFile(file, file.stat, [bytes]);
      assertStateDirectory(state);
      // Publish a named copy only after the file is synced, without replacing any entry.
      linkSync(file.path, path);
      unlinkSync(file.path);
      const published = assertStateFilePath(folder, path, written);
      if (published.size !== written.size || published.mtimeNs !== written.mtimeNs)
        throw new ConfigRecoveryError();
      return published;
    });
    if (snapshot === undefined) throw new ConfigRecoveryError();
    syncStateDirectory(folder);
    syncStateDirectory(state);
    return {
      path,
      verify() {
        try {
          assertStateDirectory(state);
          if (!sameStateFileSnapshot(snapshot, assertStateFilePath(folder, path, snapshot)))
            throw new ConfigRecoveryError();
        } catch (cause) {
          if (cause instanceof ConfigRecoveryError) throw cause;
          throw new ConfigRecoveryError(cause);
        }
      },
    };
  } catch (cause) {
    if (cause instanceof ConfigRecoveryError) throw cause;
    throw new ConfigRecoveryError(cause);
  }
}
