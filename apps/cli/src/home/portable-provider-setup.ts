import { join } from 'node:path';
import { setImmediate, setTimeout } from 'node:timers/promises';
import {
  createProviderObservationStore,
  isOwnedStorageFailure,
  openExistingRegistryWriter,
  type Db,
} from '@relavium/db';
import { createProviderDraftStore, ProviderDraftStorageError } from '@relavium/db/provider-drafts';
import {
  CustomProviderIdentitySchema,
  ProviderDefinitionV1Schema,
  UpstreamModelIdSchema,
  type ReviewedModelDeployment,
} from '@relavium/shared/provider-definition';

import { globalConfigDir } from '../config/paths.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  bindSessionModelDeployment,
  providerModelAvailable,
  type ProviderResolver,
} from '../engine/providers.js';
import type { OnboardingDefaultResult } from '../onboarding/wizard.js';
import { approvalRegistryState } from '../providers/approval-registry.js';
import { admitProviderRoute, ProviderRouteAdmissionError } from '../providers/approved-route.js';
import {
  connectionRouteLabel,
  readConnectionInventory,
} from '../providers/connection-inventory.js';
import { readProviderDefinition } from '../providers/definition-file.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import { sameRegistry } from '../providers/draft-registry.js';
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

  const addLocal = async (ui: PortableProviderPrompt): Promise<string | undefined> => {
    const provider = await ui.prompt.text({
      message: 'Provider ID',
      validate: (value) =>
        CustomProviderIdentitySchema.safeParse(value).success && !containsCredentialText(value)
          ? undefined
          : 'Use 2–32 lowercase letters, digits or hyphens and choose your own ID.',
      escape: 'back',
    });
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
    const model = await ui.prompt.text({
      message: 'Exact chat model ID',
      validate: (value) =>
        UpstreamModelIdSchema.safeParse(value).success && !containsCredentialText(value)
          ? undefined
          : 'Enter the exact model ID reported by the local server.',
      escape: 'back',
    });
    if (typeof model !== 'string') return undefined;
    const tokenLimit = (value: string, max: number): number | undefined => {
      if (!/^[1-9][0-9]*$/u.test(value)) return undefined;
      const parsed = Number(value);
      return Number.isSafeInteger(parsed) && parsed <= max ? parsed : undefined;
    };
    const contextValue = await ui.prompt.text({
      message: 'Context window in tokens (from the local model settings)',
      validate: (value) =>
        tokenLimit(value, Number.MAX_SAFE_INTEGER) === undefined
          ? 'Enter the model’s positive context window in tokens.'
          : undefined,
      escape: 'back',
    });
    const context =
      typeof contextValue === 'string'
        ? tokenLimit(contextValue, Number.MAX_SAFE_INTEGER)
        : undefined;
    if (context === undefined) return undefined;
    const outputValue = await ui.prompt.text({
      message: 'Maximum output tokens',
      validate: (value) =>
        tokenLimit(value, context) === undefined
          ? 'Enter a positive output limit that fits the context window.'
          : undefined,
      escape: 'back',
    });
    const output = typeof outputValue === 'string' ? tokenLimit(outputValue, context) : undefined;
    if (output === undefined) return undefined;
    return stage(
      {
        ...shape(address),
        models: [
          {
            id: model,
            kind: 'chat',
            limits: { context_tokens: context, max_output_tokens: output },
          },
        ],
      },
      ui,
    );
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
      const result = await discoverApprovedProviderModels(connection, ui.signal);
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
          model.status !== 'retired',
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
          ...(connection.state === 'removed'
            ? []
            : [
                connection.state === 'disabled'
                  ? { value: '\u0000enable', label: 'Enable provider' }
                  : { value: '\u0000disable', label: 'Disable provider' },
                { value: '\u0000remove', label: 'Remove provider' },
              ]),
        ],
        escape: 'back',
      });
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
