import { ProviderIdentitySchema } from '@relavium/shared/provider-definition';
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import {
  createModelPickerPreferenceStore,
  createModelSelectionStore,
  ModelSelectionError,
  isOwnedStorageFailure,
  openReadOnlyClient,
  type Db,
} from '@relavium/db';

import { CliError } from '../process/errors.js';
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
  try {
    if (createModelSelectionStore(db).read({ scope: 'project', ownerId: key }).selection !== null)
      throw new CliError(
        'invalid_invocation',
        'This project uses a protected model selection. Use a compatible version to review its default before starting a chat.',
      );
  } catch (error) {
    if (error instanceof ModelSelectionError)
      throw new CliError(
        'invalid_invocation',
        'The saved project model cannot be read. Check the client version before starting a chat.',
      );
    throw error;
  }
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
        reasoningEffort: choice.reasoningEffort ?? loaded.config.chat.reasoningEffort,
        defaultModelSource: 'operator-project',
      },
    },
  };
}

/** Shell entry can honor a saved setting without creating a database at startup. */
export function readProjectModelDefault(loaded: LoadedConfig): LoadedConfig {
  const path = join(globalConfigDir(loaded.homeDir), 'history.db');
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry === undefined) return loaded;
  if (!entry.isFile())
    throw new CliError(
      'invalid_invocation',
      'Cannot verify this project’s saved model. Check the local history database path before starting a chat.',
    );
  try {
    const client = openReadOnlyClient(path);
    try {
      return applyProjectModelDefault(loaded, client.db);
    } finally {
      client.sqlite.close();
    }
  } catch (error) {
    if (isOwnedStorageFailure(error))
      throw new CliError(
        'invalid_invocation',
        'Cannot verify this project’s saved model. Check access to the local history database before starting a chat.',
      );
    throw error;
  }
}

/** Compare the New chats action with its own operator config, independent of applied project scope. */
export function operatorModelDefault(loaded: LoadedConfig) {
  const preferences = loaded.globalConfig?.preferences;
  const modelId = preferences?.default_model;
  const provider = ProviderIdentitySchema.safeParse(preferences?.default_provider);
  if (modelId === undefined || !provider.success) return undefined;
  return {
    modelId,
    provider: provider.data,
    ...(preferences?.reasoning_effort === undefined
      ? {}
      : { reasoningEffort: preferences.reasoning_effort }),
    ...(preferences?.default_model_deployment === undefined
      ? {}
      : { deployment: preferences.default_model_deployment }),
  };
}
