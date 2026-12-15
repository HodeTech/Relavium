import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { openReadOnlyClient } from '@relavium/db';
import {
  CustomProviderIdentitySchema,
  parseQualifiedModelReference,
  ProviderRouteIdSchema,
} from '@relavium/shared/provider-definition';

import { resolveHomeDir } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { readInstalledModelRoster } from '../engine/published-model-roster.js';
import { catalogChannelProfile } from '../engine/signed-catalog/catalog-profile.js';
import { readCatalogConnectionOffers } from '../engine/signed-catalog/connection-offers.js';
import { bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import { withCommandLifetime } from '../process/command-lifetime.js';
import { modelCommandResult, ModelPreferenceRefusal } from './model-command-result.js';
import { CliError } from '../process/cli-error.js';
import { EXIT_CODES, type ExitCode } from '../process/exit-codes.js';
import { validateProviderDefinition } from '../providers/definition-file.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { inspectProviderDraft } from '../providers/draft-registry.js';
import {
  appendManualChatModel,
  manualProviderDefinition,
  readManualLimit,
} from '../providers/manual-provider-definition.js';
import type { CommandInput, DispatchContext } from './input.js';
import { saveProviderProposal } from './provider-definition.js';

export function addCustomProviderCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  return modelCommandResult(ctx, 'provider add', () => addCustomProvider(input, ctx));
}
function addCustomProvider(input: CommandInput, ctx: DispatchContext): Promise<ExitCode> {
  const provider = CustomProviderIdentitySchema.safeParse(input.positionals[0]);
  const base = input.options['baseUrl'];
  const protocol = input.options['protocol'];
  const auth = input.options['authMode'];
  const pricing = input.options['pricingUrl'];
  if (
    provider.success &&
    base === undefined &&
    protocol === undefined &&
    auth === undefined &&
    pricing === undefined
  )
    return withCommandLifetime(ctx, async (owned) => {
      const directory = globalConfigDir(resolveHomeDir({}));
      const path = join(directory, 'history.db');
      const profile = catalogChannelProfile('stable');
      if (profile === undefined || (profile.setupOnly && !existsSync(path))) {
        const definition = bundledProviderSetup(provider.data);
        if (definition !== undefined && (definition.models?.length ?? 0) > 0)
          return saveProviderProposal(
            owned,
            'provider add',
            validateProviderDefinition(definition),
            {
              catalogManaged: true,
            },
          );
      }
      if (!existsSync(path))
        throw new CliError(
          'invalid_invocation',
          'Install a signed catalog or supply a custom API base and protocol.',
        );
      const reader = openReadOnlyClient(path);
      let selected;
      try {
        const signal = owned.commandLifetime?.work.signal ?? new AbortController().signal;
        const offers = await readCatalogConnectionOffers(reader.db, directory, signal);
        selected =
          offers.state === 'unconfigured'
            ? bundledProviderSetup(provider.data)
            : offers.definitions.find(({ id }) => id === provider.data);
      } finally {
        reader.sqlite.close();
      }
      if (selected === undefined)
        throw new CliError(
          'invalid_invocation',
          'This provider has no current signed offer. Supply a custom API base and protocol or import a definition.',
        );
      return saveProviderProposal(owned, 'provider add', validateProviderDefinition(selected), {
        catalogManaged: true,
      });
    });
  if (
    !provider.success ||
    typeof base !== 'string' ||
    typeof protocol !== 'string' ||
    (auth !== undefined && typeof auth !== 'string') ||
    (pricing !== undefined && typeof pricing !== 'string')
  )
    throw new CliError(
      'invalid_invocation',
      'Choose a custom provider ID, --base-url and --protocol.',
    );
  return saveProviderProposal(
    ctx,
    'provider add',
    manualProviderDefinition({
      provider: provider.data,
      base,
      protocol,
      ...(auth === undefined ? {} : { auth }),
      ...(pricing === undefined ? {} : { pricing }),
    }),
  );
}

export function addManualModelCommand(
  input: CommandInput,
  ctx: DispatchContext,
): Promise<ExitCode> {
  return modelCommandResult(ctx, 'models add', () => addManualModel(input, ctx));
}
async function addManualModel(input: CommandInput, ctx: DispatchContext): Promise<ExitCode> {
  const qualified = input.positionals[0];
  const model = qualified === undefined ? undefined : parseQualifiedModelReference(qualified);
  const route = ProviderRouteIdSchema.safeParse(input.options['route'] ?? 'default');
  const context = readManualLimit(input.options['contextTokens']);
  const output = readManualLimit(input.options['maxOutputTokens']);
  if (
    model === undefined ||
    !CustomProviderIdentitySchema.safeParse(model.provider).success ||
    containsCredentialText(model) ||
    !route.success ||
    context === undefined ||
    output === undefined ||
    output > context
  )
    throw new CliError(
      'invalid_invocation',
      'Use the exact provider/model ID and positive context and output limits.',
    );
  const directory = globalConfigDir(resolveHomeDir({}));
  const found = await inspectProviderDraft(
    directory,
    model.provider,
    route.data,
    () => ctx.invocation?.registry.termination !== undefined,
  );
  if (found.kind === 'stopped') return EXIT_CODES.success;
  if (found.kind === 'registry_unavailable' || found.kind === 'invalid_saved_draft')
    throw new CliError(
      'storage_unavailable',
      'Check the local provider registry before adding a model.',
    );
  const independent =
    found.kind === 'found' && found.draft.origin === 'operator' && found.catalogBlock === undefined;
  if (
    !independent &&
    readInstalledModelRoster(directory, Date.now()).catalogProviderIds.has(model.provider)
  )
    throw new CliError(
      'invalid_invocation',
      'This provider uses the published model roster. Set up a separate custom provider to add a local model.',
    );
  if (found.kind !== 'found')
    throw new ModelPreferenceRefusal(
      'provider_not_found',
      'Import this provider before adding a model.',
    );
  const definition = appendManualChatModel(found.draft.definition, {
    route: route.data,
    model: model.model,
    context,
    output,
    ...(input.options['streaming'] === true ? { streaming: true } : {}),
    ...(input.options['localExecution'] === true ? { localExecution: true } : {}),
  });
  if (definition === undefined)
    throw new CliError('invalid_invocation', 'Choose an existing route and a new model ID for it.');
  return saveProviderProposal(ctx, 'models add', definition, { expected: found.draft });
}
