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

import { requiresVerifiedChatPricing } from '../config/resolve.js';
import { loadResolvedConfig } from '../config/load.js';
import { projectModelKey } from '../config/project-model-default.js';
import { prepareGlobalPreferences } from '../config/write.js';
import { openLocalDb } from '../db/open.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { nativeToolRestriction, MODEL_WITHOUT_TOOLS } from '../engine/native-tool-availability.js';
import { createProviderResolver, reviewedModelSatisfiesChatCap } from '../engine/providers.js';
import { CliError } from '../process/errors.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { acquireCommandResource, withCommandLifetime } from '../process/command-lifetime.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { reviewedRouteOptions } from '../providers/reviewed-model-resolver.js';
import { modelCommandResult, ModelPreferenceRefusal } from './model-command-result.js';
import { writeRecordLines } from '../render/records.js';
import { createOsKeychainStore } from '../secrets/os-keychain.js';
import { entryModelCandidates, resolveEntryModel } from './chat-entry-model.js';
import type { CommandInput, DispatchContext } from './input.js';

type ModelPreferenceAction = 'alias' | 'favorite' | 'hide' | 'show' | 'default';

function savePreference(
  preferences: ReturnType<typeof createModelPickerPreferenceStore>,
  target: Parameters<typeof preferences.change>[0],
  state: ModelPickerPreferencePatch,
): void {
  const result = preferences.change(target, state);
  if (result === 'saved') return;
  if (result === 'alias_in_use')
    throw new ModelPreferenceRefusal('alias_in_use', 'This provider already uses that alias.');
  throw new ModelPreferenceRefusal('invalid_preference', 'Choose a valid model preference.');
}

function preferenceMessage(
  action: ModelPreferenceAction,
  scope: string,
  state: ModelPickerPreferencePatch,
): string {
  if (action === 'default') return `Saved the ${scope} model default.\n`;
  if (state.favorite !== undefined)
    return state.favorite ? 'Added to Favorites.\n' : 'Removed from Favorites.\n';
  if (state.hidden !== undefined) return state.hidden ? 'Model hidden.\n' : 'Model shown.\n';
  return state.alias === null ? 'Model alias removed.\n' : 'Model alias saved.\n';
}

function validateChatTools(
  choice: NonNullable<ReturnType<typeof resolveEntryModel>>,
  providers: ReturnType<typeof createProviderResolver>,
) {
  if (isBuiltInLlmProviderId(choice.provider)) {
    const adapter = providers.resolveProvider(choice.provider, choice.modelId);
    if (adapter === undefined)
      throw new ModelPreferenceRefusal(
        'provider_not_found',
        'Reconnect the provider before choosing this default.',
      );
    const restriction = adapter.supports.tools
      ? nativeToolRestriction(
          choice.provider,
          choice.modelId,
          adapter.officialProtocol,
          !adapter.customEndpoint,
        )
      : MODEL_WITHOUT_TOOLS;
    if (restriction !== undefined)
      throw new ModelPreferenceRefusal(
        'tools_unsupported',
        restriction + ' Choose a model compatible with chat tools.',
      );
  }
}

function preferencePatch(
  action: ModelPreferenceAction,
  alias: string | undefined,
  remove: boolean,
): ModelPickerPreferencePatch {
  if (action === 'alias') return { alias: alias?.trim().normalize('NFC') || null };
  if (action === 'favorite') return { favorite: !remove };
  return { hidden: action === 'hide' };
}
export function modelPreferenceCommand(
  action: ModelPreferenceAction,
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  return modelCommandResult(ctx, `models ${action}`, () => changePreference(action, input, ctx));
}

async function changePreference(
  action: ModelPreferenceAction,
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  const id = input.positionals[0];
  if (
    action === 'default' &&
    id === 'inherit' &&
    input.options['scope'] === 'project' &&
    input.options['route'] === undefined
  ) {
    return withCommandLifetime(ctx, (owned) => {
      const config = loadResolvedConfig({
        cwd: owned.global.cwd,
        configPath: owned.global.configPath,
      });
      const key = projectModelKey(owned.global.cwd, config.homeDir);
      if (key === undefined)
        throw new CliError('invalid_invocation', 'Could not confirm this project identity.');
      const { db, close } = acquireCommandResource(owned.commandLifetime, (capture) =>
        openLocalDb(config.homeDir, undefined, capture, {
          io: owned.io,
          invocation: owned.invocation,
        }),
      );
      try {
        owned.commandLifetime?.work.assertAdmitting();
        if (!createModelPickerPreferenceStore(db).clearProject(key))
          throw new ModelPreferenceRefusal(
            'invalid_preference',
            'Use a compatible version to review the protected project selection before clearing this default.',
          );
        if (owned.global.json)
          writeRecordLines(owned.io, [
            {
              schemaVersion: 1,
              action: 'models default',
              status: 'ok',
              scope: 'project',
              inherited: true,
            },
          ]);
        else
          owned.io.writeOut(
            'Removed the project model override. New chats inherit the configured default.\n',
          );
        return Promise.resolve(EXIT_CODES.success);
      } finally {
        if (!owned.commandLifetime) close();
      }
    });
  }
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
  return withCommandLifetime(ctx, async (owned) => {
    // Reviewed route resolution synchronously checks the operator approval registry.
    // On macOS the native metadata reader must be ready even on a cold command.
    if (action === 'default' && !isBuiltInLlmProviderId(pair.provider)) {
      await preparePermissionState();
      owned.commandLifetime?.work.assertAdmitting();
    }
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
      const resolveTarget = () => {
        const declared = createProviderDraftStore(db).get(pair.provider)?.definition.models ?? [];
        const clearing =
          (action === 'alias' && alias?.trim() === '') ||
          (action === 'favorite' && input.options['remove'] === true) ||
          action === 'show';
        const installed = declared
          .filter(({ id }) => id === pair.model)
          .map(({ route }) => route ?? 'default');
        // Permit clearing an exact historical preference after its deployment disappeared.
        const possible = clearing
          ? [
              ...new Set([
                ...installed,
                ...preferences
                  .list()
                  .filter((row) => row.provider === pair.provider && row.model === pair.model)
                  .map((row) => row.route),
              ]),
            ]
          : installed;
        const route = routeInput.success ? routeInput.data : undefined;
        const builtIn = isBuiltInLlmProviderId(pair.provider);
        if (
          (builtIn && route !== undefined) ||
          (!builtIn && (route === undefined ? possible.length !== 1 : !possible.includes(route)))
        )
          throw new ModelPreferenceRefusal(
            'route_not_declared',
            'Choose a declared route with --route for this model.',
          );
        return { builtIn, model: { ...pair, route: route ?? possible[0] ?? 'default' } };
      };
      const { builtIn, model } = resolveTarget();
      let target = model;
      let state: ModelPickerPreferencePatch = {};
      if (action === 'default') {
        const resolveDefault = () => {
          const providers = createProviderResolver(owned.io.env, createOsKeychainStore(), {
            providerStore: createProviderStore(db, { now: Date.now, uuid: randomUUID }),
            reviewedRoutes: reviewedRouteOptions(config.homeDir, owned.global.cwd, owned.io.env),
          });
          const candidates = entryModelCandidates(
            { provider: pair.provider, model: pair.model },
            config.homeDir,
            owned.invocation,
          );
          const choice = resolveEntryModel(
            candidates,
            providers,
            builtIn ? undefined : target.route,
          );
          if (choice === undefined)
            throw new CliError(
              'invalid_invocation',
              'Connect the model before setting it as the default.',
            );
          if (
            requiresVerifiedChatPricing(config.config.chat) &&
            !reviewedModelSatisfiesChatCap(providers, choice.deployment)
          )
            throw new ModelPreferenceRefusal(
              'verified_price_required',
              'The chat budget requires verified USD pricing. Review this route price or choose another model.',
            );
          validateChatTools(choice, providers);
          return choice;
        };
        const choice = resolveDefault();
        target = { ...target, provider: choice.provider, model: choice.modelId };
        const persistDefault = () => {
          const selection = {
            provider: choice.provider,
            model: choice.modelId,
            ...(choice.deployment === undefined ? {} : { deployment: choice.deployment }),
          };
          if (scope === 'project') {
            const key = projectModelKey(owned.global.cwd, config.homeDir);
            if (key === undefined)
              throw new CliError('invalid_invocation', 'Could not confirm this project identity.');
            if (!preferences.setProject(key, selection))
              throw new ModelPreferenceRefusal(
                'invalid_preference',
                'Could not save this project default. Use a compatible version to review the protected project selection.',
              );
          } else {
            prepareGlobalPreferences(
              {
                defaultModel: choice.modelId,
                defaultProvider: choice.provider,
                ...(choice.deployment === undefined
                  ? {}
                  : { defaultDeployment: choice.deployment }),
              },
              config.homeDir,
              owned.global.configPath === undefined ? undefined : config.globalConfigPath,
              undefined,
              owned.global.cwd,
            ).publish(work?.assertAdmitting);
          }
        };
        persistDefault();
      } else {
        state = preferencePatch(action, alias, input.options['remove'] === true);
        savePreference(preferences, target, state);
      }
      if (owned.global.json) {
        writeRecordLines(owned.io, [
          {
            schemaVersion: 1,
            action: `models ${action}`,
            status: 'ok',
            ...target,
            ...state,
            ...(action === 'default' ? { scope } : {}),
          },
        ]);
      } else {
        owned.io.writeOut(preferenceMessage(action, scope, state));
      }
      return EXIT_CODES.success;
    } finally {
      if (owned.commandLifetime === undefined) close();
    }
  });
}
