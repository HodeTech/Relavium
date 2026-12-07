import { join, resolve } from 'node:path';
import { setImmediate, setTimeout } from 'node:timers/promises';
import {
  createProviderObservationStore,
  isOwnedStorageFailure,
  openExistingRegistryWriter,
  type Db,
  type EgressWorkOptions,
} from '@relavium/db';
import {
  createProviderDraftStore,
  ProviderDraftStorageError,
  type ProviderDraft,
} from '@relavium/db/provider-drafts';
import {
  CustomProviderIdentitySchema,
  ProviderDefinitionV1Schema,
  UpstreamModelIdSchema,
  type ProviderDefinitionV1,
  type ReviewedModelDeployment,
} from '@relavium/shared/provider-definition';

import { globalConfigDir } from '../config/paths.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  bindSessionModelDeployment,
  providerModelAvailable,
  type ProviderResolver,
} from '../engine/providers.js';
import { readCatalogConnectionOffers } from '../engine/signed-catalog/connection-offers.js';
import type { OnboardingDefaultResult } from '../onboarding/wizard.js';
import { approvalRegistryState } from '../providers/approval-registry.js';
import { admitProviderRoute, ProviderRouteAdmissionError } from '../providers/approved-route.js';
import {
  connectionRouteLabel,
  readConnectionInventory,
} from '../providers/connection-inventory.js';
import {
  definitionFormatFromPath,
  publishProviderDefinition,
  renderProviderDefinition,
} from '../providers/definition-output.js';
import { readProviderDefinition } from '../providers/definition-file.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { isProviderModelRetired } from '../providers/model-lifecycle.js';
import { sameRegistry } from '../providers/draft-registry.js';
import {
  appendManualChatModel,
  manualProviderDefinition,
  readManualLimit,
} from '../providers/manual-provider-definition.js';
import {
  discoverApprovedProviderModels,
  recordReviewedProviderModels,
} from '../providers/route-discovery.js';
import {
  changeProviderLifecycle,
  lifecycleEffect,
  lifecycleRepair,
} from '../providers/provider-lifecycle.js';
import { prepareProviderRouteReview, routeReviewPages } from '../providers/route-preview.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { changePortableProviderKey } from './portable-provider-key.js';

interface ProviderSetupPorts {
  readonly db: Db;
  readonly home: string;
  readonly cwd: string;
  readonly now: () => number;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly providers: ProviderResolver;
  readonly egressWork?: EgressWorkOptions;
  readonly writeDefault: (
    model: string,
    provider: string,
    assertAdmitting: () => void,
    deployment: ReviewedModelDeployment,
  ) => Promise<OnboardingDefaultResult>;
  readonly size: () => { readonly cols: number; readonly rows: number };
}

export interface PortableProviderPrompt {
  readonly flow: NativePromptFlow;
  readonly prompt: Pick<NativePromptFlow, 'select' | 'text' | 'password'>;
  readonly signal: AbortSignal;
  readonly assertAdmitting: () => void;
}

export const IMPORT_PROVIDER = '\u0000import-provider';
export const ADD_LOCAL_PROVIDER = '\u0000add-local-provider';
export const ADD_CUSTOM_PROVIDER = '\u0000add-custom-provider';
export const BROWSE_CATALOG_PROVIDERS = '\u0000browse-catalog-providers';

export function createPortableProviderSetup(ports: ProviderSetupPorts) {
  const directory = globalConfigDir(ports.home);
  const list = () => readConnectionInventory(ports.db, ports.now());

  const safe = async (
    work: () => Promise<OnboardingDefaultResult | undefined>,
    flow: NativePromptFlow,
  ): Promise<OnboardingDefaultResult | undefined> => {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof ProviderDraftStorageError) && !isOwnedStorageFailure(error))
        throw error;
      flow.note('Could not access the provider registry. Check local storage and try again.');
      return undefined;
    }
  };

  const stage = (definition: unknown, ui: PortableProviderPrompt): string | undefined => {
    ui.assertAdmitting();
    const result = createProviderDraftStore(ports.db, ports.now).stage(definition);
    if (result.kind === 'created' || result.kind === 'unchanged') return result.draft.definition.id;
    ui.flow.note(
      result.kind === 'conflict' ||
        result.kind === 'legacy_provider' ||
        result.kind === 'reserved_id'
        ? 'This provider ID is already in use. Choose a different ID.'
        : 'Could not save this provider definition.',
    );
    return undefined;
  };

  const importDefinition = async (ui: PortableProviderPrompt): Promise<string | undefined> => {
    const path = await ui.prompt.text({
      message: 'Provider definition file (.toml or .yaml)',
      escape: 'back',
    });
    if (typeof path !== 'string') return undefined;
    ui.assertAdmitting();
    const result = readProviderDefinition(path, ports.cwd);
    if (!result.valid) {
      const diagnostic = result.diagnostics[0];
      ui.flow.note(diagnostic?.message ?? 'The provider definition could not be read.');
      return undefined;
    }
    return stage(result.definition, ui);
  };

  const askProviderId = (ui: PortableProviderPrompt) =>
    ui.prompt.text({
      message: 'Provider ID',
      validate: (value) =>
        CustomProviderIdentitySchema.safeParse(value).success && !containsCredentialText(value)
          ? undefined
          : 'Use 2–32 lowercase letters, digits or hyphens and choose your own ID.',
      escape: 'back',
    });

  const askModel = async (ui: PortableProviderPrompt) => {
    const model = await ui.prompt.text({
      message: 'Exact chat model ID',
      validate: (value) =>
        UpstreamModelIdSchema.safeParse(value).success && !containsCredentialText(value)
          ? undefined
          : 'Enter the exact model ID reported by the local server.',
      escape: 'back',
    });
    if (typeof model !== 'string') return undefined;
    const contextValue = await ui.prompt.text({
      message: 'Context window in tokens (from the local model settings)',
      validate: (value) =>
        readManualLimit(value) === undefined
          ? 'Enter the model’s positive context window in tokens.'
          : undefined,
      escape: 'back',
    });
    const context = typeof contextValue === 'string' ? readManualLimit(contextValue) : undefined;
    if (context === undefined) return undefined;
    const outputValue = await ui.prompt.text({
      message: 'Maximum output tokens',
      validate: (value) =>
        (readManualLimit(value) ?? Infinity) > context
          ? 'Enter a positive output limit that fits the context window.'
          : undefined,
      escape: 'back',
    });
    const output = typeof outputValue === 'string' ? readManualLimit(outputValue) : undefined;
    if (output === undefined || output > context) return undefined;
    return { model, context, output };
  };

  const addLocal = async (ui: PortableProviderPrompt): Promise<string | undefined> => {
    const provider = await askProviderId(ui);
    if (typeof provider !== 'string') return undefined;
    const shape = (base: string) => ({
      schema_version: 1,
      id: provider,
      name: provider,
      protocol: 'openai-chat',
      base_url: base,
      auth: { mode: 'none' },
      billing: { class: 'local' },
    });
    const address = await ui.prompt.text({
      message: 'Local API base (for example http://127.0.0.1:11434/v1)',
      validate: (value) => {
        const parsed = ProviderDefinitionV1Schema.safeParse(shape(value));
        return parsed.success &&
          !containsCredentialText(value) &&
          prepareProviderRouteReview(parsed.data, 'default')?.destination === 'loopback'
          ? undefined
          : 'Use an exact loopback API address with no credentials.';
      },
      escape: 'back',
    });
    if (typeof address !== 'string') return undefined;
    const model = await askModel(ui);
    if (model === undefined) return undefined;
    return stage(
      {
        ...shape(address),
        models: [
          {
            id: model.model,
            kind: 'chat',
            limits: { context_tokens: model.context, max_output_tokens: model.output },
          },
        ],
      },
      ui,
    );
  };

  const addCustom = async (ui: PortableProviderPrompt): Promise<string | undefined> => {
    const provider = await askProviderId(ui);
    if (typeof provider !== 'string') return undefined;
    const protocol = await ui.prompt.select({
      message: 'API protocol',
      options: [
        { value: 'openai-chat', label: 'Chat Completions' },
        { value: 'openai-responses', label: 'Responses' },
      ],
      escape: 'back',
    });
    if (typeof protocol !== 'string') return undefined;
    const candidate = (base: string) => manualProviderDefinition({ provider, protocol, base });
    const address = await ui.prompt.text({
      message: 'Public HTTPS API base',
      validate: (base) => {
        const parsed = candidate(base);
        return parsed.valid &&
          prepareProviderRouteReview(parsed.definition, 'default')?.destination === 'public'
          ? undefined
          : 'Use an exact HTTPS API base without credentials for a public service.';
      },
      escape: 'back',
    });
    if (typeof address !== 'string') return undefined;
    const parsed = candidate(address);
    if (
      !parsed.valid ||
      prepareProviderRouteReview(parsed.definition, 'default')?.destination !== 'public'
    )
      return undefined;
    return stage(parsed.definition, ui);
  };

  const browseCatalog = async (ui: PortableProviderPrompt): Promise<string | undefined> => {
    ui.flow.busy('Reading the local signed catalog');
    const offers = await readCatalogConnectionOffers(ports.db, directory, ui.signal);
    ui.assertAdmitting();
    if (offers.state !== 'available') {
      ui.flow.note(
        offers.state === 'unconfigured'
          ? 'This build includes the shipped choices. Signed offers are unavailable.'
          : 'Open Settings → Catalog to install or verify a catalog generation.',
      );
      return undefined;
    }
    const registered = new Set(list().map(({ name }) => name));
    const entries = offers.definitions
      .filter(({ id }) => !registered.has(id))
      .map((definition) => ({
        definition,
        searchable: `${definition.id} ${definition.name}`.toLowerCase(),
      }));
    if (entries.length === 0) {
      ui.flow.note('All eligible providers in this catalog are already listed.');
      return undefined;
    }
    const choice = await ui.flow.pick({
      message: 'Published providers',
      load: (query, _scope, signal) => {
        signal.throwIfAborted();
        const text = query.trim().toLowerCase();
        const options = entries
          .filter(({ searchable }) => searchable.includes(text))
          .map(({ definition }) => ({
            value: definition.id,
            label: definition.name,
            hint: definition.id,
          }));
        const page = (offset: number) =>
          Promise.resolve({
            options: options.slice(offset, offset + 24),
            ...(offset > 0 ? { previous: () => page(offset - 24) } : {}),
            ...(offset + 24 < options.length ? { next: () => page(offset + 24) } : {}),
          });
        return page(0);
      },
    });
    const selected = entries.find(({ definition }) => definition.id === choice)?.definition;
    if (selected === undefined) return undefined;
    return stage(selected, ui);
  };

  const reviewRoute = async (
    provider: string,
    route: string,
    ui: PortableProviderPrompt,
  ): Promise<void> => {
    await preparePermissionState();
    ui.assertAdmitting();
    const registry = approvalRegistryState(directory);
    if (registry.kind !== 'regular') throw new ProviderDraftStorageError();
    const snapshot = createProviderDraftStore(ports.db, ports.now).inspect(provider, route);
    if (snapshot === undefined || containsCredentialText(snapshot.draft.definition)) {
      ui.flow.note('The saved definition could not be reviewed.');
      return;
    }
    const { draft, approval } = snapshot;
    const review = prepareProviderRouteReview(draft.definition, route);
    if (review === undefined || review.destination === 'private') {
      ui.flow.note(
        'Choose a public HTTPS or loopback route. Private routes require an operator policy.',
      );
      return;
    }
    const source = review.authMode === 'none' ? 'none' : 'keychain';
    const { cols, rows } = ports.size();
    const pages = routeReviewPages(provider, review, Math.min(cols - 8, 76), rows - 3);
    if (pages === undefined) {
      ui.flow.note('Make the terminal larger to review the complete destination.');
      return;
    }
    for (const [index, page] of pages.entries()) {
      const final = index === pages.length - 1;
      const choice = await ui.prompt.select({
        message: final ? 'Approve this destination?' : 'Review the destination',
        details: [
          ...page.trimEnd().split('\n'),
          ...(final
            ? [source === 'none' ? 'Credential source: none' : 'Credential source: OS keychain']
            : []),
        ],
        initialValue: 'back',
        options: [
          { value: 'back', label: 'Back' },
          final
            ? { value: 'continue', label: 'Approve route', guarded: true }
            : { value: 'continue', label: 'Next page' },
        ],
        escape: 'back',
      });
      if (choice !== 'continue') return;
    }
    await setImmediate();
    ui.assertAdmitting();
    const verifyRegistry = () => sameRegistry(registry, approvalRegistryState(directory));
    if (!verifyRegistry()) {
      ui.flow.note('The provider registry changed. Reopen this connection to review it.');
      return;
    }
    const opened = openExistingRegistryWriter(join(directory, 'history.db'));
    try {
      const decided = await createProviderDraftStore(opened.db, ports.now).approveRoute(
        {
          provider,
          route,
          routeKey: review.routeKey,
          definitionSha256: draft.definitionSha256,
          draftRevision: draft.revision,
          expectedApprovalRevision: approval?.revision ?? null,
          authority: { kind: 'interactive', credentialSource: source },
        },
        {
          verifyRegistry,
          assertAdmitting: ui.assertAdmitting,
          sleep: (ms) => setTimeout(ms, undefined, { signal: ui.signal }),
        },
      );
      ui.flow.note(
        decided.kind === 'approved' || decided.kind === 'unchanged'
          ? source === 'none'
            ? 'Route approved.'
            : 'Route approved. Add its key to connect.'
          : 'The route could not be approved. Review the current definition and try again.',
      );
    } finally {
      opened.sqlite.close();
    }
  };

  const refreshRoute = async (
    provider: string,
    route: string,
    ui: PortableProviderPrompt,
  ): Promise<void> => {
    await preparePermissionState();
    ui.assertAdmitting();
    const policyFile = ports.env['RELAVIUM_PROVIDER_BINDING_POLICY'];
    try {
      const connection = admitProviderRoute({
        provider,
        route,
        directory,
        home: ports.home,
        cwd: ports.cwd,
        env: ports.env,
        operation: 'discover',
        ...(policyFile === undefined || policyFile === '' ? {} : { policyFile }),
      });
      if (connection.credentialSource !== 'environment')
        createProviderObservationStore(ports.db).assertAvailable();
      const checkedAt = ports.now();
      const result = await discoverApprovedProviderModels(connection, ui.signal, ports.egressWork);
      ui.assertAdmitting();
      connection.assertCurrent(ui.signal);
      const saved =
        connection.credentialSource !== 'environment' &&
        recordReviewedProviderModels(ports.db, connection, result, checkedAt, ui.signal);
      if (result.kind === 'complete') {
        ui.flow.note(
          saved
            ? `Saved ${result.models.length} account models.`
            : `Found ${result.models.length} account models without replacing the saved listing.`,
        );
      } else if (result.kind === 'unsupported') {
        ui.flow.note('This route has no supported list endpoint. Use the exact model ID.');
      } else {
        ui.flow.note(
          'Account discovery could not finish. The last complete list is still available.',
        );
      }
    } catch (error) {
      if (!(error instanceof ProviderRouteAdmissionError)) throw error;
      ui.flow.note(
        error.reason === 'credential_missing'
          ? 'Connect an API key for this route, then try again.'
          : 'The route could not be checked. Review the destination and its permissions.',
      );
    }
  };

  const chooseDefault = async (
    provider: string,
    route: string,
    ui: PortableProviderPrompt,
  ): Promise<OnboardingDefaultResult | undefined> => {
    const draft = createProviderDraftStore(ports.db, ports.now).get(provider);
    if (draft === undefined || containsCredentialText(draft.definition)) return undefined;
    const choices =
      draft.definition.models?.filter(
        (model) =>
          (model.route ?? 'default') === route &&
          model.kind === 'chat' &&
          !isProviderModelRetired(model, ports.now()),
      ) ?? [];
    if (choices.length === 0) {
      ui.flow.note('This connection has no declared chat models.');
      return undefined;
    }
    const choice = await ui.prompt.select({
      message: 'Choose the default for new chats',
      options: choices.map((model) => ({ value: model.id, label: model.name ?? model.id })),
      escape: 'back',
    });
    const selected = choices.find(({ id }) => id === choice);
    if (selected === undefined || ui.signal.aborted) return undefined;
    const inspected = ports.providers.inspectReviewedRoute?.(provider, route);
    if (inspected === undefined) {
      ui.flow.note('Review or connect this route before choosing its model.');
      return undefined;
    }
    const deployment = { provider, model: selected.id, route, routeKey: inspected.routeKey };
    const available = () =>
      ports.providers.inspectReviewedRoute?.(provider, route)?.routeKey === deployment.routeKey &&
      providerModelAvailable(
        bindSessionModelDeployment(ports.providers, deployment),
        provider,
        selected.id,
      );
    if (!available()) {
      ui.flow.note('Review the model’s price and token limits before selecting it.');
      return undefined;
    }
    const approved = await ui.prompt.select({
      message: `Use ${provider} / ${selected.id} for new chats?`,
      details: [`Their messages can be sent to ${provider} / ${route}.`],
      initialValue: 'back',
      options: [
        { value: 'back', label: 'Back' },
        { value: 'use', label: 'Use for new chats', guarded: true },
      ],
      escape: 'back',
    });
    if (approved !== 'use') return undefined;
    ui.assertAdmitting();
    const current = createProviderDraftStore(ports.db, ports.now).get(provider);
    if (current?.definitionSha256 !== draft.definitionSha256 || !available()) {
      ui.flow.note('The connection changed. Review the new destination before choosing it.');
      return undefined;
    }
    return ports.writeDefault(selected.id, provider, ui.assertAdmitting, deployment);
  };

  const replaceDefinition = async (
    draft: ProviderDraft,
    definition: ProviderDefinitionV1,
    ui: PortableProviderPrompt,
  ): Promise<void> => {
    await preparePermissionState();
    ui.assertAdmitting();
    const registry = approvalRegistryState(directory);
    if (registry.kind !== 'regular') throw new ProviderDraftStorageError();
    const prompt = await ui.prompt.select({
      message: 'Save a new provider revision?',
      details: [
        'New calls pause until the routes are reviewed again.',
        'Save a new key for routes that use the OS keychain.',
      ],
      options: [
        { value: 'cancel', label: 'Cancel' },
        { value: 'save', label: 'Save revision', guarded: true },
      ],
      initialValue: 'cancel',
      escape: 'back',
    });
    if (prompt !== 'save') return;
    await setImmediate();
    ui.assertAdmitting();
    const verifyRegistry = () => sameRegistry(registry, approvalRegistryState(directory));
    if (!verifyRegistry()) {
      ui.flow.note('The provider registry changed. Reopen this connection and try again.');
      return;
    }
    const opened = openExistingRegistryWriter(join(directory, 'history.db'));
    try {
      const result = await createProviderDraftStore(opened.db, ports.now).replace(
        definition,
        draft,
        {
          verifyRegistry,
          assertAdmitting: ui.assertAdmitting,
          sleep: (ms) => setTimeout(ms, undefined, { signal: ui.signal }),
        },
      );
      ui.flow.note(
        result.kind === 'updated'
          ? 'Revision saved. Review the destination before use.'
          : result.kind === 'unchanged'
            ? 'The saved definition already matches.'
            : 'The revision changed or could not be saved. Reopen the provider to retry.',
      );
    } finally {
      opened.sqlite.close();
    }
  };

  const addModel = async (
    provider: string,
    route: string,
    ui: PortableProviderPrompt,
  ): Promise<void> => {
    const draft = createProviderDraftStore(ports.db, ports.now).get(provider);
    if (draft === undefined) return;
    const model = await askModel(ui);
    if (model === undefined) return;
    const candidate = appendManualChatModel(draft.definition, { ...model, route });
    if (candidate?.valid !== true) {
      ui.flow.note('Choose a new model ID and supported limits for this route.');
      return;
    }
    await replaceDefinition(draft, candidate.definition, ui);
  };

  const importRevision = async (provider: string, ui: PortableProviderPrompt): Promise<void> => {
    const draft = createProviderDraftStore(ports.db, ports.now).get(provider);
    if (draft === undefined) return;
    const file = await ui.prompt.text({
      message: 'Updated provider definition file',
      escape: 'back',
    });
    if (typeof file !== 'string') return;
    const candidate = readProviderDefinition(file, ports.cwd);
    if (!candidate.valid || candidate.definition.id !== provider) {
      ui.flow.note('Choose a valid definition with the existing provider ID.');
      return;
    }
    await replaceDefinition(draft, candidate.definition, ui);
  };

  const exportDefinition = async (provider: string, ui: PortableProviderPrompt): Promise<void> => {
    const draft = createProviderDraftStore(ports.db, ports.now).get(provider);
    if (draft === undefined || containsCredentialText(draft.definition)) return;
    const file = await ui.prompt.text({
      message: 'New export file (.toml or .yaml)',
      validate: (value) =>
        definitionFormatFromPath(value) === undefined || containsCredentialText(value)
          ? 'Choose a new TOML or YAML file.'
          : undefined,
      escape: 'back',
    });
    if (typeof file !== 'string' || containsCredentialText(file)) return;
    const format = definitionFormatFromPath(file);
    if (format === undefined) return;
    const text = renderProviderDefinition(draft.definition, format);
    if (text === undefined) {
      ui.flow.note('This definition exceeds the size limit for that format.');
      return;
    }
    ui.assertAdmitting();
    const result = publishProviderDefinition(resolve(ports.cwd, file), text);
    ui.flow.note(
      result === 'written'
        ? 'Exported the provider definition.'
        : result === 'conflict'
          ? 'That file exists. Choose a new name.'
          : 'Could not write the export. Check the destination.',
    );
  };

  const manageRoute = async (
    provider: string,
    route: string,
    ui: PortableProviderPrompt,
    removed: boolean,
  ): Promise<OnboardingDefaultResult | undefined> => {
    for (;;) {
      if (ui.signal.aborted) return;
      const choice = await ui.prompt.select({
        message: `${provider} / ${route}`,
        options: [
          ...(removed
            ? []
            : [
                { value: 'review', label: 'Review destination' },
                { value: 'key', label: 'Save or replace API key' },
                { value: 'refresh', label: 'Refresh account models' },
                { value: 'add_model', label: 'Add model by ID' },
                { value: 'default', label: 'Choose a default model' },
              ]),
          { value: 'remove_key', label: 'Remove API key' },
        ],
        escape: 'back',
      });
      if (choice === 'review') await reviewRoute(provider, route, ui);
      else if (choice === 'key' || choice === 'remove_key')
        await changePortableProviderKey(directory, provider, route, choice, ui);
      else if (choice === 'refresh') await refreshRoute(provider, route, ui);
      else if (choice === 'add_model') await addModel(provider, route, ui);
      else if (choice === 'default') {
        const result = await chooseDefault(provider, route, ui);
        if (result !== undefined && result.kind !== 'cancelled') return result;
      } else return;
    }
  };

  const open = (choice: string, ui: PortableProviderPrompt) =>
    safe(async () => {
      const provider =
        choice === IMPORT_PROVIDER
          ? await importDefinition(ui)
          : choice === ADD_LOCAL_PROVIDER
            ? await addLocal(ui)
            : choice === ADD_CUSTOM_PROVIDER
              ? await addCustom(ui)
              : choice === BROWSE_CATALOG_PROVIDERS
                ? await browseCatalog(ui)
                : choice;
      if (provider === undefined || ui.signal.aborted) return;
      const connection = list().find(({ name }) => name === provider);
      if (connection === undefined) {
        ui.flow.note('That provider is no longer in the registry.');
        return;
      }
      const route = await ui.prompt.select({
        message: connection.displayName,
        options: [
          ...connection.routes.map((entry) => ({
            value: entry.id,
            label: entry.id,
            hint: `${connectionRouteLabel(entry.state)} · ${entry.protocol}`,
          })),
          { value: '\u0000export', label: 'Export definition' },
          ...(connection.state === 'removed'
            ? []
            : [
                connection.state === 'disabled'
                  ? { value: '\u0000enable', label: 'Enable provider' }
                  : { value: '\u0000disable', label: 'Disable provider' },
                { value: '\u0000replace', label: 'Import an updated definition' },
                { value: '\u0000remove', label: 'Remove provider' },
              ]),
        ],
        escape: 'back',
      });
      if (route === '\u0000export') {
        await exportDefinition(provider, ui);
        return undefined;
      }
      if (route === '\u0000replace') {
        await importRevision(provider, ui);
        return undefined;
      }
      const target =
        route === '\u0000enable'
          ? 'enabled'
          : route === '\u0000disable'
            ? 'disabled'
            : route === '\u0000remove'
              ? 'removed'
              : undefined;
      if (target !== undefined) {
        const result = await changeProviderLifecycle(
          directory,
          provider,
          target,
          async () => {
            const confirmation = await ui.prompt.select({
              message: connection.displayName,
              details: [lifecycleEffect[target]],
              options: [
                { value: 'cancel', label: 'Cancel' },
                { value: 'confirm', label: 'Confirm change', guarded: true },
              ],
              initialValue: 'cancel',
              escape: 'back',
            });
            return confirmation === 'confirm';
          },
          ui.assertAdmitting,
        );
        if (result.kind !== 'cancelled')
          ui.flow.note(
            result.kind === 'saved'
              ? `Provider ${result.lifecycle.state}.`
              : lifecycleRepair[result.kind],
          );
        return undefined;
      }
      if (typeof route === 'string')
        return manageRoute(provider, route, ui, connection.state === 'removed');
      return undefined;
    }, ui.flow);

  return { list, open };
}
