import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import {
  createModelPickerPreferenceStore,
  isOwnedStorageFailure,
  openReadOnlyClient,
  type Db,
} from '@relavium/db';

import type { LoadedConfig } from './load.js';
import {
  canonicalProjectPath,
  findProjectConfigDir,
  globalConfigDir,
  projectStateRoot,
} from './paths.js';

export function projectModelKey(cwd: string, home: string): string | undefined {
  try {
    const location = canonicalProjectPath(projectStateRoot(cwd, findProjectConfigDir(cwd, home)));
    if (location === undefined) return undefined;
    const stat = lstatSync(location, { bigint: true });
    if (!stat.isDirectory()) return undefined;
    return createHash('sha256')
      .update(
        JSON.stringify(['project-model-v1', location, stat.dev.toString(), stat.ino.toString()]),
      )
      .digest('hex');
  } catch (error) {
    if (error instanceof Error && 'code' in error) return undefined;
    throw error;
  }
}

export function applyProjectModelDefault(loaded: LoadedConfig, db: Db): LoadedConfig {
  if (loaded.cwd === undefined) return loaded;
  const key = projectModelKey(loaded.cwd, loaded.homeDir);
  if (key === undefined) return loaded;
  const choice = createModelPickerPreferenceStore(db).readProject(key);
  if (choice === undefined) return loaded;
  return {
    ...loaded,
    config: {
      ...loaded.config,
      chat: {
        ...loaded.config.chat,
        defaultModel: choice.model,
        defaultProvider: choice.provider,
        defaultDeployment: choice.deployment,
        defaultModelSource: 'project',
      },
    },
  };
}

/** Shell entry can honor a saved setting without creating a database at startup. */
export function readProjectModelDefault(loaded: LoadedConfig): LoadedConfig {
  const path = join(globalConfigDir(loaded.homeDir), 'history.db');
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry?.isFile() !== true) return loaded;
  try {
    const client = openReadOnlyClient(path);
    try {
      return applyProjectModelDefault(loaded, client.db);
    } finally {
      client.sqlite.close();
    }
  } catch (error) {
    if (isOwnedStorageFailure(error)) return loaded;
    throw error;
  }
}
