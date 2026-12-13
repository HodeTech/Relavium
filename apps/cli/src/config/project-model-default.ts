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
  type ProjectChatModelDefault,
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
  return verifiedProjectScope(cwd, home)?.key;
}

/** Derive the displayed scope and the persisted identity from the same observation. */
export function verifiedProjectScope(cwd: string, home: string) {
  try {
    const location = canonicalProjectPath(projectStateRoot(cwd, findProjectConfigDir(cwd, home)));
    if (location === undefined) return undefined;
    const stat = lstatSync(location, { bigint: true });
    if (!stat.isDirectory()) return undefined;
    const key = createHash('sha256')
      .update(
        JSON.stringify(['project-model-v1', location, stat.dev.toString(), stat.ino.toString()]),
      )
      .digest('hex');
    return { key, location };
  } catch (error) {
    if (error instanceof Error && 'code' in error) return undefined;
    throw error;
  }
}

function projectSelection(loaded: LoadedConfig, db: Db) {
  if (loaded.cwd === undefined) return undefined;
  const key = projectModelKey(loaded.cwd, loaded.homeDir);
  if (key === undefined) return undefined;
  try {
    // Read the protected revision and the legacy value in one SQLite snapshot.
    return db.transaction(() => {
      const { revision, selection } = createModelSelectionStore(db).read({
        scope: 'project',
        ownerId: key,
      });
      if (selection !== null)
        throw new CliError(
          'invalid_invocation',
          'This project uses a protected model selection. Use a compatible version to review its default before starting a chat.',
        );
      if (revision !== 0) return undefined;
      return { key, revision, choice: createModelPickerPreferenceStore(db).readProject(key) };
    });
  } catch (error) {
    if (error instanceof ModelSelectionError)
      throw new CliError(
        'invalid_invocation',
        'The saved project model cannot be read. Check the client version before starting a chat.',
      );
    throw error;
  }
}

export function applyProjectModelDefault(loaded: LoadedConfig, db: Db): LoadedConfig {
  return withProjectSelection(loaded, projectSelection(loaded, db)?.choice);
}

function withProjectSelection(
  loaded: LoadedConfig,
  choice: ProjectChatModelDefault | undefined,
): LoadedConfig {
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

/** Read all writable choices even when a one-shot or project choice masks another default. */
export function modelScopeDefaults(
  loaded: LoadedConfig,
  db: Db,
  once?: LoadedConfig['config']['chat'],
) {
  const project = projectSelection(loaded, db);
  const effective = once ?? withProjectSelection(loaded, project?.choice).config.chat;
  const preferences = loaded.globalConfig?.preferences;
  return {
    effective: {
      current: effective.defaultModel,
      provider: effective.defaultProvider,
      deployment: effective.defaultDeployment,
      effort: effective.reasoningEffort,
    },
    // Keep legacy model-only preferences in the comparison too.
    operator: {
      modelId: preferences?.default_model,
      provider: preferences?.default_provider,
      reasoningEffort: preferences?.reasoning_effort,
      deployment: preferences?.default_model_deployment,
    },
    project,
    notesForNewChats: loaded.config.notes.indexTokens > 0,
  };
}

export type ModelScopeDefaults = ReturnType<typeof modelScopeDefaults>;

export function saveProjectModelDefault(
  db: Db,
  cwd: string,
  home: string,
  choice: Omit<ProjectChatModelDefault, 'model'> & { readonly modelId: string },
  expected: ModelScopeDefaults['project'],
): boolean {
  if (expected === undefined || projectModelKey(cwd, home) !== expected.key) return false;
  return createModelPickerPreferenceStore(db).setProject(
    expected.key,
    {
      provider: choice.provider,
      model: choice.modelId,
      ...(choice.reasoningEffort === undefined ? {} : { reasoningEffort: choice.reasoningEffort }),
      ...(choice.deployment === undefined ? {} : { deployment: choice.deployment }),
    },
    expected,
  );
}
