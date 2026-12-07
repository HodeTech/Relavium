import { join, resolve } from 'node:path';
import { setImmediate, setTimeout } from 'node:timers/promises';
import {
  createProviderObservationStore,
  isOwnedStorageFailure,
  openExistingRegistryWriter,
  type Db,
  type EgressWorkOptions,
  type TxDb,
} from '@relavium/db';
import {
  createProviderDraftStore,
  ProviderDraftStorageError,
  type ProviderDraft,
} from '@relavium/db/provider-drafts';
import { canonicalJson } from '@relavium/shared';
import {
  CustomProviderIdentitySchema,
  ProviderDefinitionV1Schema,
  providerRouteCoordinates,
  UpstreamModelIdSchema,
  type ProviderDefinitionV1,
  type ProviderModelObservation,
  type ReviewedModelDeployment,
} from '@relavium/shared/provider-definition';

import { globalConfigDir } from '../config/paths.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  bindSessionModelDeployment,
  providerModelAvailable,
  type ProviderResolver,
} from '../engine/providers.js';
import { catalogChannelProfile } from '../engine/signed-catalog/catalog-profile.js';
import {
  localCatalogDirectory,
  projectCatalogDirectory,
  refreshCatalogDirectory,
  type CatalogDirectoryEntry,
} from '../engine/signed-catalog/public-directory.js';
import { readCatalogConnectionOffers } from '../engine/signed-catalog/connection-offers.js';
import { bundledProviderSetup } from '../engine/signed-catalog/setup-template.js';
import type { OnboardingDefaultResult } from '../onboarding/wizard.js';
import { approvalRegistryState } from '../providers/approval-registry.js';
import {
  admitProviderRoute,
  assertProviderRouteCatalogTrust,
  ProviderRouteAdmissionError,
} from '../providers/approved-route.js';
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
import {
  findLocalProviderHints,
  LOCAL_PROVIDER_DEFAULTS,
  loopbackProviderBase,
  type LocalProviderHint,
} from '../providers/local-provider-presence.js';
import { isProviderModelRetired } from '../providers/model-lifecycle.js';
import { sameRegistry } from '../providers/draft-registry.js';
import {
  appendManualChatModel,
  manualProviderDefinition,
  readManualLimit,
} from '../providers/manual-provider-definition.js';
import {
  discoverApprovedProviderModels,
  discoverRouteModels,
  recordReviewedProviderModels,
  type RouteDiscovery,
} from '../providers/route-discovery.js';
import {
  changeProviderLifecycle,
  lifecycleEffect,
  lifecycleRepair,
} from '../providers/provider-lifecycle.js';
import { prepareProviderRouteReview, routeReviewPages } from '../providers/route-preview.js';
import { NATIVE_PROMPT_BACK, type NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { NATIVE_PICKER_PAGE_SIZE } from '../render/tui/native-picker.js';
import { changePortableProviderKey, type ReviewedSetupRoute } from './portable-provider-key.js';

type SetupConnection = ReviewedSetupRoute & { readonly keyBindingRevision: number | undefined };
type HostedSetupResult = {
  readonly kind: 'account-setup';
  readonly status: 'ready' | 'incomplete';
  readonly defaultChoice?: OnboardingDefaultResult;
};
type PortableSetupResult = OnboardingDefaultResult | HostedSetupResult;
type AccountRecovery =
  | { readonly kind: 'retry'; readonly message: string; readonly replaceKey?: true }
  | { readonly kind: 'reopen'; readonly message: string };
type AccountCheck =
  | { readonly kind: 'complete'; readonly count: number }
  | { readonly kind: 'unsupported' }
  | AccountRecovery;
type AccountFailure =
  | Extract<RouteDiscovery, { kind: 'failed' | 'partial' }>['reason']
  | ProviderRouteAdmissionError['reason'];

const CONNECTION_CHANGED = 'The connection changed. Reopen it to review the destination and key.';
const REOPEN_CONNECTION: AccountRecovery = { kind: 'reopen', message: CONNECTION_CHANGED };
const ACCOUNT_RECOVERY: Readonly<Partial<Record<AccountFailure, AccountRecovery>>> = {
  credential_refused: {
    kind: 'retry',
    replaceKey: true,
    message: 'The provider rejected this API key. Replace it to check again.',
  },
  credential_missing: {
    kind: 'retry',
    replaceKey: true,
    message: 'The saved API key could not be found. Add a key to check again.',
  },
  keychain_unavailable: {
    kind: 'retry',
    message: 'Unlock the OS keychain, then check the account again.',
  },
  permission_denied: {
    kind: 'retry',
    message: 'Check model access and any required terms in the provider account.',
  },
  rate_limited: {
    kind: 'retry',
    message: 'The provider is limiting checks. Wait a moment and try again.',
  },
  route_withdrawn: {
    kind: 'reopen',
    message: 'The signed catalog withdrew this route. Choose another connection.',
  },
  route_changed: REOPEN_CONNECTION,
  route_not_approved: REOPEN_CONNECTION,
  provider_inactive: REOPEN_CONNECTION,
  registry_unavailable: {
    kind: 'reopen',
    message: 'The local registry could not be checked. Reopen this connection.',
  },
};

interface ProviderSetupPorts {
  readonly db: Db;
  readonly home: string;
  readonly cwd: string;
  readonly now: () => number;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly providers: ProviderResolver;
  readonly egressWork?: EgressWorkOptions;
  readonly localPresence?: typeof findLocalProviderHints;
  readonly catalogMirror?: () => string | undefined;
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
  readonly atStep?: (step: 1 | 2) => PortableProviderPrompt['prompt'];
  readonly signal: AbortSignal;
  readonly assertAdmitting: () => void;
}

export const IMPORT_PROVIDER = '\u0000import-provider';
export const ADD_LOCAL_PROVIDER = '\u0000add-local-provider';
export const ADD_CUSTOM_PROVIDER = '\u0000add-custom-provider';
export const BROWSE_CATALOG_PROVIDERS = '\u0000browse-catalog-providers';
export const REFRESH_CATALOG_DIRECTORY = '\u0000refresh-catalog-directory';
export const PROVIDER_CONNECTION_OPTIONS = '\u0000provider-connection-options';
export const MANAGE_PROVIDER_CONNECTIONS = '\u0000manage-provider-connections';
export function createPortableProviderSetup(ports: ProviderSetupPorts) {
  const directory = globalConfigDir(ports.home);
  const catalogProfile = () => catalogChannelProfile('stable', ports.catalogMirror?.());
  const list = () => readConnectionInventory(ports.db, ports.now());
  let refreshedDirectory:
    | {
        readonly mirror: string | undefined;
        readonly rows: readonly CatalogDirectoryEntry[];
      }
    | undefined;
  const editorialDirectory = () => {
    const mirror = ports.catalogMirror?.();
    return refreshedDirectory !== undefined && refreshedDirectory.mirror === mirror
      ? refreshedDirectory.rows
      : localCatalogDirectory();
  };
  const readOffers = (signal: AbortSignal) =>
    readCatalogConnectionOffers(ports.db, directory, signal, catalogProfile());
  const catalogRows = async (signal: AbortSignal) => {
    const offers = await readOffers(signal);
    const ready = new Set(offers.definitions.map(({ id }) => id));
    const editorial = new Map(editorialDirectory().map((row) => [row.id, row]));
    if (offers.state === 'unconfigured') {
      // The pinned template remains discoverable when a mirror omits or renames its row.
      for (const row of localCatalogDirectory()) {
        if (bundledProviderSetup(row.id) !== undefined) editorial.set(row.id, row);
      }
    }
    return projectCatalogDirectory(offers, [...editorial.values()]).map((row) => ({
      ...row,
      ready:
        ready.has(row.id) ||
        (offers.state === 'unconfigured' && bundledProviderSetup(row.id) !== undefined),
    }));
  };

  const safe = async (
    work: () => Promise<PortableSetupResult | undefined>,
    flow: NativePromptFlow,
  ): Promise<PortableSetupResult | undefined> => {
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

  const askModel = async (ui: PortableProviderPrompt, observed?: ProviderModelObservation) => {
    const model =
      observed?.id ??
      (await ui.prompt.text({
        message: 'Exact chat model ID',
        validate: (value) =>
          UpstreamModelIdSchema.safeParse(value).success && !containsCredentialText(value)
            ? undefined
            : 'Use the model identifier listed by this provider.',
        escape: 'back',
      }));
    if (typeof model !== 'string') return undefined;
    for (;;) {
      const contextValue =
        observed?.contextTokens ??
        (await ui.prompt.text({
          message: 'Context window in tokens (from the model settings)',
          validate: (value) =>
            readManualLimit(value) === undefined
              ? 'Enter the model’s positive context window in tokens.'
              : undefined,
          escape: 'back',
        }));
      const context =
        typeof contextValue === 'number'
          ? contextValue
          : typeof contextValue === 'string'
            ? readManualLimit(contextValue)
            : undefined;
      if (context === undefined) return undefined;
      const observedOutput = observed?.maxOutputTokens;
      if (observedOutput !== undefined && observedOutput <= context)
        return { model, context, output: observedOutput };
      const outputValue = await ui.prompt.text({
        message: 'Maximum output tokens',
        validate: (value) =>
          (readManualLimit(value) ?? Infinity) > context
            ? 'Enter a positive output limit that fits the context window.'
            : undefined,
        escape: 'back',
      });
      if (outputValue === NATIVE_PROMPT_BACK && observed?.contextTokens === undefined) continue;
      const output = typeof outputValue === 'string' ? readManualLimit(outputValue) : undefined;
      return output === undefined || output > context ? undefined : { model, context, output };
    }
  };

  const reviewChatModel = async (
    model: NonNullable<Awaited<ReturnType<typeof askModel>>>,
    ui: PortableProviderPrompt,
    facts: { readonly streaming?: boolean; readonly localDestination?: string } = {},
  ): Promise<boolean> => {
    const local = facts.localDestination !== undefined;
    const selected = await ui.prompt.select({
      message: local ? 'Review local chat model' : 'Review chat model',
      details: [
        model.model,
        `Context ${model.context} tokens · Output ${model.output} tokens`,
        ...(facts.localDestination === undefined
          ? []
          : [
              facts.localDestination,
              'Confirm inference runs on this device and the model incurs no upstream charges.',
              'Some local servers also offer cloud-backed models.',
            ]),
        ...(facts.streaming === true
          ? []
          : ['Confirm that this model supports streamed chat completion responses.']),
      ],
      options: [
        { value: 'back', label: 'Back to providers' },
        {
          value: 'approve',
          label: local ? 'Use this on-device model' : 'Model supports streaming chat',
          ...(local ? { guarded: true as const } : {}),
        },
      ],
      escape: 'back',
    });
    return selected === 'approve';
  };

  const suggestedProviderId = (label: string, fallback: string): string => {
    const slug = label
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 24)
      .replace(/-+$/u, '');
    const base = CustomProviderIdentitySchema.safeParse(slug).success ? slug : fallback;
    const taken = new Set(list().map(({ name }) => name));
    if (!taken.has(base)) return base;
    for (let index = 2; index <= taken.size + 2; index += 1) {
      const id = base + '-' + index;
      if (!taken.has(id)) return id;
    }
    return base;
  };

  const localAddress = (provider: string, label: string, address: string) =>
    ProviderDefinitionV1Schema.safeParse({
      schema_version: 1,
      id: provider,
      name: label.trim(),
      protocol: 'openai-chat',
      base_url: address,
      auth: { mode: 'none' },
      billing: { class: 'local' },
      discovery: {
        enabled: true,
        field_map: {
          kind: '/kind',
          context_tokens: '/context_length',
          max_output_tokens: '/max_output_tokens',
          streaming: '/capabilities/streaming',
        },
      },
    });

  const discoverLocalModel = async (
    definition: ProviderDefinitionV1,
    ui: PortableProviderPrompt,
  ) => {
    const route = providerRouteCoordinates(definition, 'default');
    const discovery = definition.discovery;
    if (route?.loopback !== true || discovery === undefined) return undefined;
    const review = await ui.prompt.select({
      message: 'Read models from this local server?',
      details: [
        definition.base_url,
        'Relavium reads model identifiers without a key or a chat request.',
      ],
      initialValue: 'manual',
      options: [
        { value: 'read', label: 'List installed models', guarded: true },
        { value: 'manual', label: 'Enter a model manually' },
      ],
      escape: 'back',
    });
    if (review !== 'read') return review === 'manual' ? null : undefined;
    ui.assertAdmitting();
    ui.flow.busy('Reading installed models');
    const result = await discoverRouteModels({
      operation: 'discover',
      route,
      discovery,
      assertCurrent: () => ui.assertAdmitting(),
      signal: ui.signal,
      limits: { deadlineMs: 2_000, idleMs: 2_000, maxBytes: 512 * 1024 },
      ...(ports.egressWork === undefined ? {} : { work: ports.egressWork }),
    });
    ui.assertAdmitting();
    const models =
      result.kind === 'complete'
        ? result.models.filter(
            ({ kind, capabilities }) =>
              (kind === undefined || kind === 'chat') && capabilities?.streaming !== false,
          )
        : [];
    if (result.kind === 'failed' && result.reason === 'credential_refused') {
      ui.flow.note('This server requires a key. The local wizard uses a keyless API on loopback.');
      return undefined;
    }
    if (models.length === 0) {
      ui.flow.note(
        'No chat models were listed. Load a model in the local runtime or enter its exact ID.',
      );
      return null;
    }
    const selected = await ui.flow.pick({
      message: 'Choose a model compatible with chat',
      purpose: 'choose',
      escape: 'back',
      load: (query, _scope, signal) => {
        signal.throwIfAborted();
        const filter = query.trim().toLowerCase();
        const filtered = models.filter(
          ({ id, name }) =>
            id.toLowerCase().includes(filter) || name?.toLowerCase().includes(filter) === true,
        );
        const pageSize = NATIVE_PICKER_PAGE_SIZE - 1;
        const page = (offset: number) =>
          Promise.resolve({
            options: [
              ...filtered.slice(offset, offset + pageSize).map(({ id, name }) => ({
                value: id,
                label: name ?? id,
                ...(name === undefined || name === id ? {} : { hint: id }),
              })),
              { value: '\u0000manual-model', label: 'Enter a different model ID' },
            ],
            ...(offset === 0 ? {} : { previous: () => page(Math.max(0, offset - pageSize)) }),
            ...(filtered.length <= offset + pageSize
              ? {}
              : { next: () => page(offset + pageSize) }),
          });
        return page(0);
      },
    });
    if (selected === '\u0000manual-model') return null;
    return models.find(({ id }) => id === selected);
  };

  const addLocal = async (ui: PortableProviderPrompt): Promise<string | undefined> => {
    ui.flow.busy('Checking local runtime defaults');
    const active = await (ports.localPresence ?? findLocalProviderHints)(
      ui.signal,
      ports.egressWork,
    );
    ui.assertAdmitting();
    const presets = LOCAL_PROVIDER_DEFAULTS.filter(({ id }) => id !== 'llama-cpp-legacy');
    const choices: ReadonlyArray<LocalProviderHint & { readonly responding: boolean }> = [
      ...active.map((item) => ({ ...item, responding: true })),
      ...presets
        .filter(
          ({ id }) =>
            !active.some(
              (item) => item.id === id || (id === 'llama-cpp' && item.id === 'llama-cpp-legacy'),
            ),
        )
        .map((item) => ({ ...item, base: loopbackProviderBase(item.port), responding: false })),
    ];
    const choice = await ui.prompt.select({
      message: 'Connect a local server',
      details:
        active.length > 0
          ? [
              'A responding default port is a shortcut. Relavium verifies its model API after selection.',
            ]
          : [
              'No default port responded. Start the local runtime and enable its compatible API, or enter its actual address.',
            ],
      options: [
        ...choices.map(({ id, name, base, responding }) => ({
          value: id,
          label: name,
          hint: (responding ? 'Responding · ' : 'Default · ') + base,
        })),
        { value: 'manual', label: 'Enter a different local API address' },
      ],
      escape: 'back',
    });
    if (typeof choice !== 'string') return undefined;
    const preset = choices.find(({ id }) => id === choice);
    if (preset === undefined && choice !== 'manual') return undefined;
    const name =
      preset?.name ??
      (await ui.prompt.text({
        message: 'Connection name',
        validate: (value) =>
          value.trim().length > 0 &&
          Buffer.byteLength(value.trim()) <= 128 &&
          !/[\p{Cc}\p{Cf}]/u.test(value) &&
          !containsCredentialText(value)
            ? undefined
            : 'Enter a short display name for this local server.',
        escape: 'back',
      }));
    if (typeof name !== 'string') return undefined;
    const provider = suggestedProviderId(preset?.id ?? name, 'local-server');
    if (preset?.responding !== true)
      ui.flow.note(
        'Find the port in your runtime’s server settings. Include /v1 for a compatible API.',
      );
    const address =
      preset?.responding === true
        ? preset.base
        : await ui.prompt.text({
            message:
              'Exact local API base (e.g. ' + (preset?.base ?? 'http://127.0.0.1:11434/v1') + ')',
            validate: (value) =>
              localAddress(provider, name, value).success && !containsCredentialText(value)
                ? undefined
                : 'Use a loopback URL with its exact API path and port.',
            escape: 'back',
          });
    if (typeof address !== 'string') return undefined;
    const definition = localAddress(provider, name, address);
    if (!definition.success || containsCredentialText(address)) return undefined;
    const observed = await discoverLocalModel(definition.data, ui);
    if (observed === undefined) return undefined;
    const model = await askModel(ui, observed ?? undefined);
    if (model === undefined) return undefined;
    // Some loopback runtimes proxy hosted models. The exact selected model
    // needs its own local-processing and no-charge confirmation.
    if (
      !(await reviewChatModel(model, ui, {
        streaming: observed?.capabilities?.streaming === true,
        localDestination: definition.data.base_url,
      }))
    )
      return undefined;
    const proposal = {
      ...definition.data,
      models: [
        {
          id: model.model,
          ...(observed?.name === undefined ? {} : { name: observed.name }),
          kind: 'chat',
          local_execution: true,
          capabilities: { streaming: true },
          limits: { context_tokens: model.context, max_output_tokens: model.output },
        },
      ],
    };
    const drafts = createProviderDraftStore(ports.db, ports.now);
    const existing = drafts
      .list()
      .find(
        ({ draft, lifecycle }) =>
          lifecycle.state === 'enabled' &&
          draft.definition.name === proposal.name &&
          canonicalJson(draft.definition) ===
            canonicalJson({ ...proposal, id: draft.definition.id }),
      );
    const saved = existing?.draft.definition.id ?? stage(proposal, ui);
    if (saved !== undefined)
      ui.flow.note('Local model saved. Review the destination before using it in a chat.');
    return saved;
  };

  const addCustom = async (ui: PortableProviderPrompt): Promise<string | undefined> => {
    const name = await ui.prompt.text({
      message: 'Connection name',
      validate: (value) =>
        value.trim().length > 0 &&
        Buffer.byteLength(value.trim()) <= 128 &&
        !/[\p{Cc}\p{Cf}]/u.test(value) &&
        !containsCredentialText(value)
          ? undefined
          : 'Enter a short display name for this API.',
      escape: 'back',
    });
    if (typeof name !== 'string') return undefined;
    const provider = suggestedProviderId(name, 'custom-api');
    const protocol = await ui.prompt.select({
      message: 'What type of API does this server provide?',
      details: ['Choose the endpoint shown in the server’s setup guide.'],
      options: [
        {
          value: 'openai-chat',
          label: 'OpenAI-compatible chat',
          hint: 'Uses the chat/completions endpoint',
        },
        {
          value: 'openai-responses',
          label: 'OpenAI Responses API',
          hint: 'Uses the responses endpoint',
        },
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
    return stage({ ...parsed.definition, name: name.trim() }, ui);
  };

  const connectFromCatalog = async (
    id: string,
    ui: PortableProviderPrompt,
  ): Promise<string | undefined> => {
    const offers = await readOffers(ui.signal);
    ui.assertAdmitting();
    const definition =
      offers.definitions.find((candidate) => candidate.id === id) ??
      (offers.state === 'unconfigured' ? bundledProviderSetup(id) : undefined);
    if (definition !== undefined) return stage(definition, ui);
    if (
      offers.blockEditorial ||
      offers.blockedProviderIds.includes(id) ||
      offers.directory.some((row) => row.id === id)
    ) {
      ui.flow.note(
        'This catalog entry has no available connection offer. Review catalog status for details.',
      );
      return undefined;
    }
    const row = editorialDirectory().find((candidate) => candidate.id === id);
    if (row === undefined) return undefined;
    await ui.prompt.select({
      message: row.name,
      details: [
        row.publishedModels === 0
          ? row.modelCount + ' records awaiting public review.'
          : row.publishedModels + ' models in the public directory.',
        'Setup details are awaiting an approved catalog release.',
        'If you have a reviewed definition, import it from Other connection options.',
      ],
      options: [{ value: 'back', label: 'Back to providers' }],
      initialValue: 'back',
      escape: 'back',
    });
    return undefined;
  };

  const browseCatalog = async (ui: PortableProviderPrompt): Promise<string | undefined> => {
    ui.flow.busy('Reading the provider directory');
    const registered = new Set(list().map(({ name }) => name));
    const entries = (await catalogRows(ui.signal))
      .filter(({ id }) => CustomProviderIdentitySchema.safeParse(id).success && !registered.has(id))
      .sort((first, second) => Number(second.ready) - Number(first.ready));
    ui.assertAdmitting();
    if (entries.length === 0) {
      ui.flow.note('All eligible catalog providers are already listed.');
      return undefined;
    }
    const choice = await ui.flow.pick({
      message: 'Find a catalog provider',
      purpose: 'choose',
      escape: 'back',
      load: (query, _scope, signal) => {
        signal.throwIfAborted();
        const text = query.trim().toLowerCase();
        const options = entries
          .filter(({ id, name }) => `${id} ${name}`.toLowerCase().includes(text))
          .map(({ id, name, ready }) => ({
            value: id,
            label: name,
            hint: ready ? 'Ready to connect' : 'Setup pending',
          }));
        const page = (offset: number) =>
          Promise.resolve({
            options: options.slice(offset, offset + NATIVE_PICKER_PAGE_SIZE),
            ...(offset > 0 ? { previous: () => page(offset - NATIVE_PICKER_PAGE_SIZE) } : {}),
            ...(offset + NATIVE_PICKER_PAGE_SIZE < options.length
              ? { next: () => page(offset + NATIVE_PICKER_PAGE_SIZE) }
              : {}),
          });
        return page(0);
      },
    });
    return typeof choice === 'string' ? choice : undefined;
  };
  const reviewRoute = async (
    provider: string,
    route: string,
    ui: PortableProviderPrompt,
    setup = false,
  ): Promise<ReviewedSetupRoute | undefined> => {
    await preparePermissionState();
    ui.assertAdmitting();
    const registry = approvalRegistryState(directory);
    if (registry.kind !== 'regular') throw new ProviderDraftStorageError();
    const profile = catalogProfile();
    const assertCatalogTrust = (db: Db | TxDb): void =>
      assertProviderRouteCatalogTrust(
        db,
        { directory, provider, route },
        profile,
        ports.now,
        ui.signal,
      );
    const snapshot = createProviderDraftStore(ports.db, ports.now).inspect(provider, route);
    if (snapshot === undefined || containsCredentialText(snapshot.draft.definition)) {
      ui.flow.note('The saved definition could not be reviewed.');
      return undefined;
    }
    const { draft, approval } = snapshot;
    const review = prepareProviderRouteReview(draft.definition, route, true);
    if (review === undefined || review.destination === 'private') {
      ui.flow.note(
        'Choose a public HTTPS or loopback route. Private routes require an operator policy.',
      );
      return undefined;
    }
    const source = review.authMode === 'none' ? 'none' : 'keychain';
    const { cols, rows } = ports.size();
    const pages = routeReviewPages(provider, review, Math.min(cols - 8, 76), rows - 3);
    if (pages === undefined) {
      ui.flow.note('Make the terminal larger to review the complete destination.');
      return undefined;
    }
    for (const [index, page] of pages.entries()) {
      const final = index === pages.length - 1;
      const choice = await ui.prompt.select({
        message: final
          ? setup
            ? `Connect to ${draft.definition.name}?`
            : 'Approve this destination?'
          : 'Review the destination',
        details: [
          ...page.trimEnd().split('\n'),
          ...(final
            ? [source === 'none' ? 'Credential source: none' : 'Credential source: OS keychain']
            : []),
        ],
        ...(setup ? {} : { initialValue: 'back' }),
        options: [
          final
            ? {
                value: 'continue',
                label:
                  setup && source === 'keychain' ? 'Continue to API key' : 'Approve connection',
                guarded: true,
              }
            : { value: 'continue', label: 'Next page' },
          ...(setup ? [] : [{ value: 'back', label: 'Back' }]),
        ],
        escape: 'back',
      });
      if (choice !== 'continue') {
        if (setup && !ui.signal.aborted)
          ui.flow.note('Setup paused. Resume it from Manage saved connections.');
        return undefined;
      }
    }
    await setImmediate();
    ui.assertAdmitting();
    const verifyRegistry = () => sameRegistry(registry, approvalRegistryState(directory));
    if (!verifyRegistry()) {
      ui.flow.note('The provider registry changed. Reopen this connection to review it.');
      return undefined;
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
          ...(profile === undefined ? {} : { assertRouteCurrent: assertCatalogTrust }),
          assertAdmitting: ui.assertAdmitting,
          sleep: (ms) => setTimeout(ms, undefined, { signal: ui.signal }),
        },
      );
      const approved = decided.kind === 'approved' || decided.kind === 'unchanged';
      ui.flow.note(
        approved
          ? source === 'none'
            ? 'Route approved.'
            : 'Route approved. Add its key to connect.'
          : 'The route could not be approved. Review the current definition and try again.',
      );
      return approved
        ? {
            registry,
            approval: decided.approval,
            ...(profile === undefined ? {} : { catalogProfile: profile }),
          }
        : undefined;
    } catch (error) {
      if (!(error instanceof ProviderRouteAdmissionError)) throw error;
      ui.flow.note(
        error.reason === 'route_withdrawn'
          ? 'The signed catalog withdrew this route. Choose another connection.'
          : 'The catalog trust state could not be checked. Reopen this connection.',
      );
      return undefined;
    } finally {
      opened.sqlite.close();
    }
  };

  const refreshRoute = async (
    provider: string,
    route: string,
    ui: PortableProviderPrompt,
    expected?: SetupConnection,
  ): Promise<AccountCheck> => {
    await preparePermissionState();
    ui.assertAdmitting();
    const recovery = (reason: AccountFailure): AccountRecovery => {
      const next = ACCOUNT_RECOVERY[reason] ?? {
        kind: 'retry',
        message: 'The provider could not list account models. You can try again.',
      };
      if (expected === undefined) ui.flow.note(next.message);
      return next;
    };
    const policyFile = ports.env['RELAVIUM_PROVIDER_BINDING_POLICY'];
    const profile = expected?.catalogProfile ?? catalogProfile();
    try {
      const connection = admitProviderRoute(
        {
          provider,
          route,
          directory,
          home: ports.home,
          cwd: ports.cwd,
          env: ports.env,
          operation: 'discover',
          ...(policyFile === undefined || policyFile === '' ? {} : { policyFile }),
        },
        { ...(profile === undefined ? {} : { catalogProfile: profile }), now: ports.now },
      );
      if (
        expected !== undefined &&
        (!sameRegistry(expected.registry, approvalRegistryState(directory)) ||
          connection.routeKey !== expected.approval.routeKey ||
          connection.approvalRevision !== expected.approval.revision ||
          connection.draftRevision !== expected.approval.draftRevision ||
          connection.definitionSha256 !== expected.approval.definitionSha256 ||
          connection.keyBindingRevision !== expected.keyBindingRevision)
      )
        throw new ProviderRouteAdmissionError('route_changed');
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
        return { kind: 'complete', count: result.models.length };
      } else if (result.kind === 'unsupported') {
        ui.flow.note('This route has no supported list endpoint. Use the exact model ID.');
        return { kind: 'unsupported' };
      }
      return recovery(result.reason);
    } catch (error) {
      if (!(error instanceof ProviderRouteAdmissionError)) throw error;
      return recovery(error.reason);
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
      options: choices.map((model) => ({
        value: model.id,
        label: model.name ?? model.id,
        ...(model.capabilities?.streaming === true ? {} : { hint: 'Streaming support needed' }),
      })),
      escape: 'back',
    });
    const selected = choices.find(({ id }) => id === choice);
    if (selected === undefined || ui.signal.aborted) return undefined;
    if (selected.capabilities?.streaming !== true) {
      ui.flow.note(
        'Confirm streaming support in an updated definition before selecting this chat model.',
      );
      return undefined;
    }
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
    const review = prepareProviderRouteReview(draft.definition, route);
    if (review === undefined) return;
    const billing =
      review.destination === 'loopback' && review.authMode === 'none'
        ? await ui.prompt.select({
            message: 'Where does this model run?',
            options: [
              { value: 'unknown', label: 'Keep billing unverified' },
              { value: 'local', label: 'On this device without upstream charges' },
            ],
            escape: 'back',
          })
        : 'unknown';
    if (billing !== 'local' && billing !== 'unknown') return;
    const destination = billing === 'local' ? review.target : undefined;
    if (
      !(await reviewChatModel(model, ui, {
        ...(destination === undefined ? {} : { localDestination: destination }),
      }))
    )
      return;
    const candidate = appendManualChatModel(draft.definition, {
      ...model,
      route,
      streaming: true,
      ...(billing === 'local' ? { localExecution: true } : {}),
    });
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

  const connectReviewedAccount = async (
    provider: string,
    ui: PortableProviderPrompt,
  ): Promise<HostedSetupResult | undefined> => {
    const route = 'default';
    const draft = createProviderDraftStore(ports.db, ports.now).get(provider);
    if (draft === undefined) return undefined;
    const keyUi = { ...ui, prompt: ui.atStep?.(1) ?? ui.prompt };
    const needsKey = draft.definition.auth.mode !== 'none';
    let reviewed: ReviewedSetupRoute;
    let keyRevision: number | undefined;
    for (;;) {
      const response = await reviewRoute(provider, route, ui, true);
      if (response === undefined) return undefined;
      if (response.approval.definitionSha256 !== draft.definitionSha256) {
        ui.flow.note(CONNECTION_CHANGED);
        return undefined;
      }
      reviewed = response;
      if (!needsKey) break;
      const saved = await changePortableProviderKey(directory, provider, route, 'key', keyUi, {
        ...reviewed,
        keyBindingRevision: null,
      });
      if (saved?.kind === 'back') continue;
      if (saved?.kind !== 'saved') return undefined;
      keyRevision = saved.revision;
      break;
    }
    const finishPrompt = ui.atStep?.(2) ?? ui.prompt;
    let checked: AccountCheck;
    for (;;) {
      ui.flow.busy('Checking account models');
      checked = await refreshRoute(provider, route, ui, {
        ...reviewed,
        keyBindingRevision: keyRevision,
      });
      if (checked.kind === 'complete' || checked.kind === 'unsupported') break;
      for (;;) {
        const action = await finishPrompt.select({
          message: `${draft.definition.name} setup needs attention`,
          details: [checked.message],
          ...(checked.kind === 'retry' && checked.replaceKey === true && needsKey
            ? { initialValue: 'key' }
            : {}),
          options:
            checked.kind === 'reopen'
              ? [{ value: 'later', label: 'Done' }]
              : [
                  ...(checked.replaceKey === true && needsKey
                    ? []
                    : [{ value: 'retry', label: 'Check account again', guarded: true as const }]),
                  ...(needsKey ? [{ value: 'key', label: 'Replace API key' }] : []),
                  { value: 'later', label: 'Finish later' },
                ],
          escape: 'back',
        });
        if (action === 'retry') break;
        if (action !== 'key') return { kind: 'account-setup', status: 'incomplete' };
        const saved = await changePortableProviderKey(directory, provider, route, 'key', keyUi, {
          ...reviewed,
          ...(keyRevision === undefined ? {} : { keyBindingRevision: keyRevision }),
        });
        if (saved?.kind === 'reopen') {
          checked = { kind: 'reopen', message: saved.message };
          continue;
        }
        if (saved?.kind === 'back') continue;
        if (saved?.kind !== 'saved') return { kind: 'account-setup', status: 'incomplete' };
        keyRevision = saved.revision;
        break;
      }
    }
    const canChoose =
      draft.definition.models?.some(
        (model) =>
          (model.route ?? 'default') === route &&
          model.kind === 'chat' &&
          model.capabilities?.streaming === true &&
          !isProviderModelRetired(model, ports.now()),
      ) === true;
    const next = await finishPrompt.select({
      message:
        checked.kind === 'unsupported'
          ? `${draft.definition.name} settings saved`
          : `${draft.definition.name} account connected`,
      details: [
        checked.kind === 'unsupported'
          ? 'This connection has no model listing. You can use a reviewed model from its definition.'
          : `The provider listed ${checked.count} ${checked.count === 1 ? 'model' : 'models'} for this ${needsKey ? 'key' : 'connection'}.`,
        ...(draft.definition.billing?.class === 'credits' && !canChoose
          ? ['Chat setup requires approved credit pricing for this connection.']
          : []),
      ],
      options: [
        { value: 'done', label: 'Done' },
        ...(canChoose ? [{ value: 'model', label: 'Choose a model for new chats' }] : []),
      ],
      escape: 'back',
    });
    const defaultChoice =
      next === 'model'
        ? await chooseDefault(provider, route, { ...ui, prompt: finishPrompt })
        : undefined;
    return {
      kind: 'account-setup',
      status: checked.kind === 'unsupported' ? 'incomplete' : 'ready',
      ...(defaultChoice === undefined ? {} : { defaultChoice }),
    };
  };

  const open = (initialChoice: string, ui: PortableProviderPrompt) =>
    safe(async () => {
      let choice = initialChoice;
      if (choice === PROVIDER_CONNECTION_OPTIONS) {
        const selected = await ui.prompt.select({
          message: 'Other connection options',
          options: [
            { value: ADD_CUSTOM_PROVIDER, label: 'Use a custom HTTPS address' },
            { value: IMPORT_PROVIDER, label: 'Import a provider definition', hint: 'TOML or YAML' },
            { value: REFRESH_CATALOG_DIRECTORY, label: 'Refresh the public catalog' },
          ],
          escape: 'back',
        });
        if (typeof selected !== 'string') return undefined;
        choice = selected;
      }
      if (choice === BROWSE_CATALOG_PROVIDERS) {
        const id = await browseCatalog(ui);
        if (id === undefined) return undefined;
        const provider = await connectFromCatalog(id, ui);
        return provider === undefined ? undefined : connectReviewedAccount(provider, ui);
      }
      if (choice === MANAGE_PROVIDER_CONNECTIONS) {
        const selected = await ui.prompt.select({
          message: 'Saved connections',
          options: list().map(({ name, displayName, routes, state }) => ({
            value: name,
            label: displayName,
            hint:
              state === 'enabled'
                ? `${routes.length} ${routes.length === 1 ? 'route' : 'routes'}`
                : state === 'disabled'
                  ? 'Disabled'
                  : 'Removed',
          })),
          escape: 'back',
        });
        if (typeof selected !== 'string') return undefined;
        choice = selected;
      }
      if (choice === ADD_LOCAL_PROVIDER) {
        const provider = await addLocal(ui);
        if (provider === undefined) return undefined;
        if ((await reviewRoute(provider, 'default', ui)) === undefined) {
          if (!ui.signal.aborted)
            ui.flow.note('Local setup saved as a draft. Continue from Manage saved connections.');
          return undefined;
        }
        return chooseDefault(provider, 'default', ui);
      }
      if (choice === REFRESH_CATALOG_DIRECTORY) {
        ui.flow.busy('Checking the public catalog directory');
        const mirror = ports.catalogMirror?.();
        const fresh = await refreshCatalogDirectory(mirror, ui.signal, ports.egressWork);
        ui.assertAdmitting();
        if (fresh === undefined)
          ui.flow.note(
            'The public directory could not be refreshed. The local list is still available.',
          );
        else {
          const published = new Set(fresh.map(({ id }) => id));
          refreshedDirectory = {
            mirror,
            rows: [
              ...fresh,
              ...localCatalogDirectory().filter(
                ({ id, publishedModels }) => publishedModels === 0 && !published.has(id),
              ),
            ],
          };
          ui.flow.note('Public provider directory refreshed.');
        }
        return undefined;
      }
      const provider =
        choice === IMPORT_PROVIDER
          ? await importDefinition(ui)
          : choice === ADD_CUSTOM_PROVIDER
            ? await addCustom(ui)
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
            label: entry.id === 'default' ? 'Manage connection' : entry.id,
            hint: connectionRouteLabel(entry.state),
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
