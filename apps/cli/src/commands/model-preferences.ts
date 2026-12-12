import { randomUUID } from 'node:crypto';
import {
  createModelPickerPreferenceStore,
  createProviderStore,
  type ModelPickerPreferencePatch,
} from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { isBuiltInLlmProviderId } from '@relavium/shared';
import {
  parseQualifiedModelReference,
  ProviderRouteIdSchema,
} from '@relavium/shared/provider-definition';

import { loadResolvedConfig } from '../config/load.js';
import { projectModelKey } from '../config/project-model-default.js';
import { prepareGlobalPreferences } from '../config/write.js';
import { openLocalDb } from '../db/open.js';
import { createProviderResolver } from '../engine/providers.js';
import { CliError } from '../process/errors.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { acquireCommandResource, withCommandLifetime } from '../process/command-lifetime.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { reviewedRouteOptions } from '../providers/reviewed-model-resolver.js';
import { writeRecordLines } from '../render/records.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import { entryModelCandidates, resolveEntryModel } from './chat-entry-model.js';
import type { CommandInput, DispatchContext } from './input.js';

type ModelPreferenceAction = 'alias' | 'favorite' | 'hide' | 'show' | 'default';

export async function modelPreferenceCommand(
  action: ModelPreferenceAction,
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const id = input.positionals[0];
  const pair = id === undefined ? undefined : parseQualifiedModelReference(id);
  const routeOption = input.options['route'];
  const routeInput = ProviderRouteIdSchema.safeParse(routeOption);
  if (
    pair === undefined ||
    containsCredentialText(pair) ||
    (routeOption !== undefined && !routeInput.success)
  )
    throw new CliError(
      'invalid_invocation',
      'Use the exact provider/model reference and an optional route ID.',
    );
  const alias = input.positionals[1];
  if (action === 'alias' && (alias === undefined || containsCredentialText(alias)))
    throw new CliError(
      'invalid_invocation',
      'Supply a local model label, or an empty label to clear it.',
    );
  const requestedScope = input.options['scope'];
  if (requestedScope !== undefined && requestedScope !== 'user' && requestedScope !== 'project')
    throw new CliError('invalid_invocation', 'Use --scope user or --scope project.');
  const scope = requestedScope ?? 'user';
  return withCommandLifetime(ctx, (owned) => {
    const config = loadResolvedConfig({
      cwd: owned.global.cwd,
      configPath: owned.global.configPath,
    });
    const { db, close } = acquireCommandResource(owned.commandLifetime, (capture) =>
      openLocalDb(config.homeDir, undefined, capture, {
        io: owned.io,
        invocation: owned.invocation,
      }),
    );
    const work = owned.commandLifetime?.work;
    try {
      work?.assertAdmitting();
      const preferences = createModelPickerPreferenceStore(db);
      const declared = createProviderDraftStore(db).get(pair.provider)?.definition.models ?? [];
      const possible = declared
        .filter(({ id }) => id === pair.model)
        .map(({ route }) => route ?? 'default');
      const route = routeInput.success ? routeInput.data : undefined;
      const builtIn = isBuiltInLlmProviderId(pair.provider);
      if (
        (builtIn && route !== undefined) ||
        (!builtIn && (route === undefined ? possible.length !== 1 : !possible.includes(route)))
      )
        throw new CliError(
          'invalid_invocation',
          'Choose a declared route with --route for this model.',
        );
      let target = { ...pair, route: route ?? possible[0] ?? 'default' };
      if (action === 'default') {
        const providers = createProviderResolver(owned.io.env, createOsKeychainStore(), {
          providerStore: createProviderStore(db, { now: Date.now, uuid: randomUUID }),
          reviewedRoutes: reviewedRouteOptions(config.homeDir, owned.global.cwd, owned.io.env),
        });
        const candidates = entryModelCandidates(
          { provider: pair.provider, model: pair.model },
          config.homeDir,
          owned.invocation,
        );
        const choice = resolveEntryModel(candidates, providers, builtIn ? undefined : target.route);
        if (choice === undefined)
          throw new CliError(
            'invalid_invocation',
            'Connect the model before setting it as the default.',
          );
        target = { ...target, provider: choice.provider, model: choice.modelId };
        const selection = {
          provider: choice.provider,
          model: choice.modelId,
          ...(choice.deployment === undefined ? {} : { deployment: choice.deployment }),
        };
        if (scope === 'project') {
          const key = projectModelKey(owned.global.cwd, config.homeDir);
          if (key === undefined || !preferences.setProject(key, selection))
            throw new CliError('invalid_invocation', 'Could not confirm this project identity.');
        } else {
          prepareGlobalPreferences(
            {
              defaultModel: choice.modelId,
              defaultProvider: choice.provider,
              ...(choice.deployment === undefined ? {} : { defaultDeployment: choice.deployment }),
            },
            config.homeDir,
            owned.global.configPath === undefined ? undefined : config.globalConfigPath,
            undefined,
            owned.global.cwd,
          ).publish(work?.assertAdmitting);
        }
      } else {
        const patch: ModelPickerPreferencePatch =
          action === 'alias'
            ? { alias: alias?.trim() || null }
            : action === 'favorite'
              ? { favorite: input.options['remove'] !== true }
              : { hidden: action === 'hide' };
        const result = preferences.change(target, patch);
        if (result !== 'saved')
          throw new CliError(
            'invalid_invocation',
            result === 'alias_in_use'
              ? 'This provider already uses that alias.'
              : 'Choose a valid model preference.',
          );
      }
      if (owned.global.json) {
        writeRecordLines(owned.io, [
          {
            schemaVersion: 1,
            action: `models ${action}`,
            status: 'ok',
            ...target,
            ...(action === 'default' ? { scope } : {}),
          },
        ]);
      } else {
        owned.io.writeOut(
          action === 'default'
            ? `Saved the ${scope} model default.\n`
            : 'Model preference saved.\n',
        );
      }
      return Promise.resolve(EXIT_CODES.success);
    } finally {
      if (owned.commandLifetime === undefined) close();
    }
  });
}
