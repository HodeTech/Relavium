import { join, resolve } from 'node:path';
import { setImmediate, setTimeout } from 'node:timers/promises';
import {
  createProviderObservationStore,
  isOwnedStorageFailure,
  openExistingRegistryWriter,
  openReadOnlyClient,
  type Db,
  type EgressWorkOptions,
  type TxDb,
} from '@relavium/db';
import {
  createProviderDraftStore,
  ProviderDraftStorageError,
  type ProviderDraft,
  type ProviderLifecycle,
} from '@relavium/db/provider-drafts';
import { createProviderKeyStore } from '@relavium/db/provider-keys';
import { canonicalJson } from '@relavium/shared';
import { catalogDeploymentId } from '@relavium/shared/signed-catalog';
import {
  CustomProviderIdentitySchema,
  ProviderDefinitionV1Schema,
  providerRouteCoordinates,
  providerRouteDiscovery,
  UpstreamModelIdSchema,
  resolveProviderProfile,
  type ProviderDefinitionV1,
  type ProviderModelObservation,
  type ReviewedModelDeployment,
} from '@relavium/shared/provider-definition';

import { globalConfigDir } from '../config/paths.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import {
  bindSessionModelDeployment,
  KNOWN_PROVIDER_IDS,
  KNOWN_PROVIDERS,
  providerHasKey,
  providerModelAvailable,
  type ProviderResolver,
} from '../engine/providers.js';
import { catalogChannelProfile } from '../engine/signed-catalog/catalog-profile.js';
import { CATALOG_DIRECTORY_SEED } from '../engine/signed-catalog/directory-seed.js';
import {
  localCatalogDirectory,
  projectCatalogDirectory,
  refreshCatalogDirectory,
  type CatalogDirectoryEntry,
} from '../engine/signed-catalog/public-directory.js';
import { readCatalogConnectionOffers } from '../engine/signed-catalog/connection-offers.js';
import {
  permitsPublishedRouteModel,
  publishedRouteModelIds,
  readPublishedModelRoster,
} from '../engine/published-model-roster.js';
import { bundledProviderSetup, isBundledSetup } from '../engine/signed-catalog/setup-proposals.js';
import type { OnboardingDefaultResult } from '../onboarding/wizard.js';
import { approvalRegistryState } from '../providers/approval-registry.js';
import {
  admitProviderRoute,
  assertProviderRouteCatalogTrust,
  ProviderRouteAdmissionError,
  type AdmittedProviderRoute,
} from '../providers/approved-route.js';
import {
  connectionRouteLabel,
  hasConnectedRoute,
  isSavedConnection,
  readLocalConnectionInventory,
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
import {
  hasSupportedKeyStorage,
  providerKeyRegistryScope,
  sameRegistry,
  type DraftRegistryState,
} from '../providers/draft-registry.js';
import {
  appendManualChatModel,
  manualProviderDefinition,
  readManualLimit,
} from '../providers/manual-provider-definition.js';
import { refreshReviewedProviderModels } from '../providers/reviewed-model-refresh.js';
import {
  matchPublishedDiscovery,
  discoverRouteModels,
  type RouteDiscovery,
} from '../providers/route-discovery.js';
import {
  changeProviderLifecycle,
  lifecycleEffect,
  lifecycleRepair,
} from '../providers/provider-lifecycle.js';
import {
  ACCOUNT_OBSERVATION_TTL_MS,
  createProviderAccountObservations,
  supportsProviderAccountObservation,
} from '../providers/provider-account-observations.js';
import { qualifiesForUsdChatCap } from '../providers/route-spending.js';
import {
  hasRouteEnvironmentCredential,
  routeEnvironmentName,
} from '../providers/route-credential.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { routeReviewPages } from '../providers/route-review-pages.js';
import {
  NATIVE_PROMPT_BACK,
  promptSection,
  type NativePromptFlow,
} from '../render/tui/native-prompt-channel.js';
import { NATIVE_PICKER_PAGE_SIZE } from '../render/tui/native-picker.js';
import { changePortableProviderKey, type ReviewedSetupRoute } from './portable-provider-key.js';

type SetupConnection = ReviewedSetupRoute & { readonly keyBindingRevision: number | undefined };
type HostedSetupResult = {
  readonly kind: 'account-setup';
  readonly status: 'ready' | 'incomplete';
  readonly defaultChoice?: OnboardingDefaultResult;
};
type CatalogBuiltInSetup = {
  readonly kind: 'built-in';
  readonly provider: (typeof KNOWN_PROVIDER_IDS)[number];
  readonly assertCurrent: () => void;
};
type PortableSetupResult = OnboardingDefaultResult | HostedSetupResult | CatalogBuiltInSetup;
type AccountRecovery =
  | { readonly kind: 'retry'; readonly message: string; readonly replaceKey?: true }
  | { readonly kind: 'reopen'; readonly message: string };
type CompleteAccountCheck = {
  readonly kind: 'complete';
  readonly modelIds: ReadonlySet<string>;
  readonly assertCurrent: (signal: AbortSignal) => void;
  readonly transient: boolean;
};
type AccountCheck = CompleteAccountCheck | { readonly kind: 'unsupported' } | AccountRecovery;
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
  quota_exhausted: {
    kind: 'retry',
    message:
      'The provider reported an exhausted quota or credit balance. Check your account before retrying.',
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
  readonly requiresVerifiedPricing?: () => boolean;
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
  readonly references?: (provider: string) => string;
  readonly flow: NativePromptFlow;
  readonly prompt: Pick<NativePromptFlow, 'select' | 'text' | 'password'>;
  readonly atStep?: (step: 1 | 2) => PortableProviderPrompt['prompt'];
  readonly connectedNative?: readonly string[];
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

type CatalogSetupState = 'attempt' | 'chat' | 'account' | 'pending';
type ProviderModel = NonNullable<ProviderDefinitionV1['models']>[number];

function hasPortableChatProfile(
  definition: ProviderDefinitionV1,
  model: ProviderModel,
  now: number,
  interactive = false,
): boolean {
  if (
    model.kind !== 'chat' ||
    (model.capabilities?.streaming !== true &&
      (!interactive || model.capabilities?.streaming === false)) ||
    (!interactive &&
      (model.limits?.context_tokens === undefined ||
        model.limits.max_output_tokens === undefined)) ||
    isProviderModelRetired(model, now)
  )
    return false;
  const profile = resolveProviderProfile(definition, model.route ?? 'default', model.id);
  return profile?.protocol === 'openai-chat' || profile?.protocol === 'openai-responses';
}

/** Presentation labels come from the catalog view and leave reviewed routes and keys usable. */
function sameCatalogSetup(saved: ProviderDefinitionV1, offered: ProviderDefinitionV1): boolean {
  const setup = ({ models, ...definition }: ProviderDefinitionV1) => ({
    ...definition,
    name: '',
    ...(models === undefined ? {} : { models: models.map((model) => ({ ...model, name: '' })) }),
  });
  return canonicalJson(setup(saved)) === canonicalJson(setup(offered));
}

export function createPortableProviderSetup(ports: ProviderSetupPorts) {
  const directory = globalConfigDir(ports.home);
  const accountObservations = createProviderAccountObservations(ports.now);
  const catalogProfile = () => catalogChannelProfile('stable', ports.catalogMirror?.());
  const list = () =>
    readLocalConnectionInventory(ports.db, ports.now(), directory, catalogProfile(), ports.env);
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
  // Browser-only additions cannot grant setup, including a previously unlisted provider.
  const publishedSetupIds = new Set<string>(
    CATALOG_DIRECTORY_SEED.filter(({ publishedModels }) => publishedModels > 0).map(({ id }) => id),
  );
  const bundledOffer = (id: string) =>
    publishedSetupIds.has(id) ? bundledProviderSetup(id) : undefined;
  const catalogDefinition = (offers: Awaited<ReturnType<typeof readOffers>>, id: string) =>
    offers.definitions.find((candidate) => candidate.id === id) ??
    (offers.state === 'unconfigured' ? bundledOffer(id) : undefined);
  const catalogRows = async (signal: AbortSignal) => {
    const offers = await readOffers(signal);
    const now = ports.now();
    const setup = new Map<string, CatalogSetupState>();
    const projectDefinition = (definition: ProviderDefinitionV1) => {
      const chat = definition.models?.some((model) =>
        hasPortableChatProfile(definition, model, now),
      );
      const attempt =
        !chat &&
        publishedSetupIds.has(definition.id) &&
        isBundledSetup(definition) &&
        definition.models?.some((model) => hasPortableChatProfile(definition, model, now, true));
      setup.set(definition.id, chat ? 'chat' : attempt ? 'attempt' : 'account');
    };
    for (const definition of offers.definitions) projectDefinition(definition);
    // The fixed native connections use their existing approval path. Signed withdrawals always win.
    for (const { id } of offers.directory)
      if (
        KNOWN_PROVIDER_IDS.some((provider) => provider === id) &&
        !offers.blockedProviderIds.includes(id)
      )
        setup.set(id, 'chat');
    const editorial = new Map(
      editorialDirectory()
        .filter(({ publishedModels }) => publishedModels > 0)
        .map((row) => [row.id, row]),
    );
    if (offers.state === 'unconfigured') {
      // An unsigned mirror can add directory rows, but cannot rename or erase packaged offers.
      for (const row of localCatalogDirectory()) {
        const definition = bundledOffer(row.id);
        if (definition === undefined) continue;
        editorial.set(row.id, row);
        if (KNOWN_PROVIDER_IDS.some((native) => native === row.id)) setup.set(row.id, 'chat');
        else projectDefinition(definition);
      }
    }
    return projectCatalogDirectory(offers, [...editorial.values()]).map((row) => ({
      ...row,
      setup: setup.get(row.id) ?? ('pending' as const),
    }));
  };

  const readReviewedRegistry = <T>(registry: DraftRegistryState, read: (db: Db) => T): T => {
    const isCurrent = () => sameRegistry(registry, approvalRegistryState(directory));
    if (!isCurrent()) throw new ProviderRouteAdmissionError('route_changed');
    const opened = openReadOnlyClient(join(directory, 'history.db'));
    try {
      if (!isCurrent()) throw new ProviderRouteAdmissionError('route_changed');
      const result = read(opened.db);
      if (!isCurrent()) throw new ProviderRouteAdmissionError('route_changed');
      return result;
    } finally {
      opened.sqlite.close();
    }
  };

  const safe = async (
    work: () => Promise<PortableSetupResult | undefined>,
    flow: NativePromptFlow,
  ): Promise<PortableSetupResult | undefined> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ProviderRouteAdmissionError) {
        flow.note(ACCOUNT_RECOVERY[error.reason]?.message ?? CONNECTION_CHANGED);
        return undefined;
      }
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
    if (
      readPublishedModelRoster(ports.db, directory, ports.now()).catalogProviderIds.has(
        result.definition.id,
      )
    ) {
      ui.flow.note('This provider is catalog-managed. Use Add from catalog to connect it.');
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
    const taken = new Set([
      ...list().map(({ name }) => name),
      ...readPublishedModelRoster(ports.db, directory, ports.now()).catalogProviderIds,
    ]);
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
    connection?: AdmittedProviderRoute,
  ) => {
    const route = connection?.route ?? providerRouteCoordinates(definition, 'default');
    if (route?.loopback !== true) return undefined;
    const target = prepareProviderRouteReview(connection?.definition ?? definition, route.route);
    const discovery =
      connection === undefined
        ? providerRouteDiscovery(definition, route.route)
        : connection.discovery;
    if (target === undefined || discovery === undefined || discovery.enabled === false)
      return undefined;
    const review = await ui.prompt.select({
      message: 'Read models from this local server?',
      details: [
        target.target + (target.discoveryPath ?? '/models'),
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
      assertCurrent: (signal) => {
        ui.assertAdmitting();
        connection?.assertCurrent(signal);
      },
      ...(connection === undefined ? {} : { startConnection: connection.startConnection }),
      signal: ui.signal,
      limits: {
        deadlineMs: Math.min(connection?.limits?.request_timeout_ms ?? 2_000, 2_000),
        idleMs: Math.min(connection?.limits?.stream_idle_ms ?? 2_000, 2_000),
        maxBytes: Math.min(connection?.limits?.max_response_bytes ?? 512 * 1024, 512 * 1024),
        ...(connection?.limits?.max_concurrency === undefined
          ? {}
          : { maxConcurrency: connection.limits.max_concurrency }),
      },
      ...(ports.egressWork === undefined ? {} : { work: ports.egressWork }),
    });
    ui.assertAdmitting();
    const declared = new Set(
      definition.models
        ?.filter((model) => (model.route ?? 'default') === route.route)
        .map(({ id }) => id),
    );
    const models =
      result.kind === 'complete'
        ? result.models.filter(
            ({ id, kind, capabilities }) =>
              !declared.has(id) &&
              (kind === undefined || kind === 'chat') &&
              capabilities?.streaming !== false,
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
    ui.flow.note(
      preset === undefined
        ? 'Find the port in your runtime’s server settings. Include /v1 for a compatible API.'
        : `Default address ${preset.base}. Leave the field empty to use it.`,
    );
    const addressFor = (value: string) => value.trim() || preset?.base || '';
    const writtenAddress = await ui.prompt.text({
      message: 'Local API address',
      validate: (value) =>
        localAddress(provider, name, addressFor(value)).success &&
        !containsCredentialText(addressFor(value))
          ? undefined
          : 'Use a loopback URL with its exact API path and port.',
      escape: 'back',
    });
    if (typeof writtenAddress !== 'string') return undefined;
    const address = addressFor(writtenAddress);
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
    updateRoute?: string,
  ): Promise<
    ProviderDefinitionV1 | CatalogBuiltInSetup | typeof NATIVE_PROMPT_BACK | undefined
  > => {
    const offers = await readOffers(ui.signal);
    ui.assertAdmitting();
    const definition = catalogDefinition(offers, id);
    if (updateRoute !== undefined && definition === undefined) return undefined;
    const native = KNOWN_PROVIDER_IDS.find((provider) => provider === id);
    if (
      native !== undefined &&
      !offers.blockedProviderIds.includes(id) &&
      (definition !== undefined || offers.directory.some((row) => row.id === id))
    ) {
      const profile = catalogProfile();
      const model = KNOWN_PROVIDERS[native].starterModel;
      const modelRoutes = new Set(['default']);
      for (const entry of bundledProviderSetup(native)?.models ?? [])
        if (entry.id === model) modelRoutes.add(entry.route ?? 'default');
      if (profile !== undefined) await preparePermissionState();
      ui.assertAdmitting();
      const registry = approvalRegistryState(directory);
      return {
        kind: 'built-in',
        provider: native,
        assertCurrent: () => {
          if (profile === undefined) return;
          readReviewedRegistry(registry, (db) => {
            for (const route of modelRoutes)
              assertProviderRouteCatalogTrust(
                db,
                { directory, provider: native, route, model },
                profile,
                ports.now,
                ui.signal,
              );
          });
        },
      };
    }
    if (definition !== undefined) {
      const drafts = createProviderDraftStore(ports.db, ports.now);
      const saved = drafts.inspect(id);
      if (
        updateRoute !== undefined &&
        (saved?.lifecycle.state !== 'enabled' ||
          providerRouteCoordinates(definition, updateRoute) === undefined ||
          sameCatalogSetup(saved.draft.definition, definition))
      )
        return undefined;
      if (saved === undefined) {
        ui.assertAdmitting();
        const staged = drafts.stage(definition, { catalogManaged: true });
        if (staged.kind === 'created' || staged.kind === 'unchanged') return definition;
        ui.flow.note('The catalog connection could not be saved. Reopen it and try again.');
        return undefined;
      }
      if (saved.draft.origin === 'operator' || !saved.draft.catalogManaged) {
        ui.flow.note(
          'A local provider already uses this name. Keep its connection separate and review the provider ID before adding the catalog entry.',
        );
        return undefined;
      }
      const { state, revision } = saved.lifecycle;
      if (state === 'removed') {
        const archived = list().find(({ name }) => name === id);
        if (
          (archived?.hasKey === true || archived?.cleanupPending === true) &&
          (await removeConnection(id, definition.name, ui)) !== true
        )
          return undefined;
      }
      if (state === 'removed' || state === 'disabled')
        return (await replaceDefinition(
          saved.draft,
          definition,
          ui,
          'Reconnect using the catalog?',
          { state, revision },
          true,
        ))
          ? definition
          : undefined;
      if (!sameCatalogSetup(saved.draft.definition, definition)) {
        if (
          !(await replaceDefinition(
            saved.draft,
            definition,
            ui,
            'Update from catalog?',
            undefined,
            true,
            updateRoute === undefined ? undefined : revision,
          ))
        )
          return undefined;
        return definition;
      }
      if (saved.draft.origin !== 'catalog')
        return (await replaceDefinition(
          saved.draft,
          definition,
          ui,
          'Review the origin and adopt this catalog connection?',
          undefined,
          true,
          revision,
        ))
          ? definition
          : undefined;
      return saved.draft.definition;
    }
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
    if (row === undefined) {
      ui.flow.note('This provider has no connection offer in the current catalog.');
      return undefined;
    }
    const choice = await ui.prompt.select({
      message: row.name,
      details: [
        row.publishedModels === 0
          ? row.modelCount + ' records awaiting public review.'
          : row.publishedModels +
            (row.publishedModels === 1 ? ' model' : ' models') +
            ' in the public directory.',
        'Setup details are awaiting an approved catalog release.',
        'If you have a reviewed definition, import it from Other connection options.',
      ],
      options: [{ value: 'back', label: 'Back to providers' }],
      initialValue: 'back',
      escape: 'back',
    });
    return !ui.signal.aborted && (choice === NATIVE_PROMPT_BACK || choice === 'back')
      ? NATIVE_PROMPT_BACK
      : undefined;
  };

  const browseCatalog = async (
    ui: PortableProviderPrompt,
    previous?: { query: string; id: string },
  ) => {
    ui.flow.busy('Reading the provider directory');
    const savedConnections = new Map(list().map((connection) => [connection.name, connection]));
    const connected = new Set<string>([
      ...(ui.connectedNative ??
        KNOWN_PROVIDER_IDS.filter((id) => providerHasKey(ports.providers, id))),
      ...[...savedConnections.values()].filter(hasConnectedRoute).map(({ name }) => name),
    ]);
    const available = await catalogRows(ui.signal);
    const rank: Readonly<Record<CatalogSetupState, number>> = {
      chat: 0,
      attempt: 1,
      account: 2,
      pending: 3,
    };
    const entries = available
      .filter(({ id }) => !connected.has(id))
      .sort((first, second) => rank[first.setup] - rank[second.setup]);
    ui.assertAdmitting();
    if (entries.length === 0) {
      ui.flow.note(
        available.length > 0
          ? 'All listed catalog providers are connected. Manage them from Connected.'
          : 'The provider catalog is unavailable. Try again from Other connection options.',
      );
      return undefined;
    }
    let filter = '';
    let restore = previous;
    const choice = await ui.flow.pick({
      message: 'Find a catalog provider',
      ...(previous === undefined ? {} : { initialQuery: previous.query }),
      purpose: 'choose',
      escape: 'back',
      load: (query, _scope, signal) => {
        signal.throwIfAborted();
        filter = query;
        const text = query.trim().toLowerCase();
        const options = entries
          .filter(({ id, name }) => `${id} ${name}`.toLowerCase().includes(text))
          .map(({ id, name, setup }) => {
            const saved = savedConnections.get(id);
            const cleanup = saved?.state === 'removed' && (saved.hasKey || saved.cleanupPending);
            return {
              value: id,
              label: name,
              hint:
                setup === 'pending'
                  ? 'Setup pending'
                  : cleanup
                    ? 'Finish removing saved keys'
                    : saved?.state === 'disabled'
                      ? 'Reconnect'
                      : setup === 'attempt'
                        ? saved?.state === 'enabled'
                          ? 'Saved · chat unconfirmed'
                          : 'Try chat · unconfirmed'
                        : setup === 'account'
                          ? saved?.state === 'enabled'
                            ? 'Saved · chat verification pending'
                            : 'Account setup · chat verification pending'
                          : saved?.state === 'enabled'
                            ? 'Saved connection'
                            : 'Ready to connect',
            };
          });
        const page = (offset: number, selection?: string) =>
          Promise.resolve({
            ...(selection === undefined
              ? {}
              : { position: { page: 1 + offset / NATIVE_PICKER_PAGE_SIZE, value: selection } }),
            options: options.slice(offset, offset + NATIVE_PICKER_PAGE_SIZE),
            ...(offset > 0 ? { previous: () => page(offset - NATIVE_PICKER_PAGE_SIZE) } : {}),
            ...(offset + NATIVE_PICKER_PAGE_SIZE < options.length
              ? { next: () => page(offset + NATIVE_PICKER_PAGE_SIZE) }
              : {}),
          });
        const prior = restore;
        restore = undefined;
        if (prior !== undefined && query === prior.query) {
          const index = options.findIndex(({ value }) => value === prior.id);
          if (index >= 0) return page(index - (index % NATIVE_PICKER_PAGE_SIZE), prior.id);
        }
        return page(0);
      },
    });
    return typeof choice === 'string' ? { id: choice, query: filter } : undefined;
  };
  const reviewRoute = async (
    provider: string,
    route: string,
    ui: PortableProviderPrompt,
    setup = false,
    hasSavedKey = false,
    onBack?: () => void,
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
    const review = prepareProviderRouteReview(
      draft.definition,
      route,
      true,
      draft.origin === 'catalog'
        ? 'Published catalog'
        : draft.origin === 'operator'
          ? 'Operator definition'
          : 'Earlier registration · review origin',
    );
    if (review === undefined || review.destination === 'private') {
      ui.flow.note(
        'Choose a public HTTPS or loopback route. Private routes require an operator policy.',
      );
      return undefined;
    }
    if (review.authMode !== 'none' && !review.target.startsWith('https://')) {
      ui.flow.note('Use HTTPS for connections that send an API key.');
      return undefined;
    }
    const source =
      review.authMode === 'none'
        ? 'none'
        : !hasSupportedKeyStorage(directory) ||
            approval?.authority.credentialSource === 'environment'
          ? 'environment'
          : 'keychain';
    const { cols, rows } = ports.size();
    // Fit the shared 80 × 24 popup even when a larger terminal shrinks during review.
    const pages = routeReviewPages(
      provider,
      review,
      Math.min(cols - 14, 66),
      Math.min(rows - 7, 17),
      setup ? 'guided' : 'technical',
    );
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
            ? [
                source === 'environment'
                  ? 'This connection uses an environment API key.'
                  : setup
                    ? source === 'none'
                      ? 'This connection does not require an API key.'
                      : 'Your API key is stored in the OS keychain.'
                    : source === 'none'
                      ? 'Credential source: none'
                      : 'Credential source: OS keychain',
              ]
            : []),
        ],
        ...(setup ? {} : { initialValue: 'back' }),
        options: [
          final
            ? {
                value: 'continue',
                label:
                  source === 'environment'
                    ? 'Review source'
                    : setup && source === 'keychain'
                      ? hasSavedKey
                        ? 'Continue to key options'
                        : 'Continue to API key'
                      : 'Approve connection',
                guarded: true,
              }
            : { value: 'continue', label: 'Next page' },
          ...(setup ? [] : [{ value: 'back', label: 'Back' }]),
        ],
        escape: 'back',
      });
      if (choice !== 'continue') {
        if (choice === NATIVE_PROMPT_BACK) onBack?.();
        if (setup && !ui.signal.aborted)
          ui.flow.note('Setup paused. Select the draft under Needs attention to resume.');
        return undefined;
      }
    }
    if (source === 'environment') {
      const name = routeEnvironmentName(provider, route, review.routeKey);
      const present = hasRouteEnvironmentCredential(ports.env, provider, route, review.routeKey);
      const choice = await ui.prompt.select({
        message: present ? 'Use the environment API key?' : 'Environment API key required',
        details: [
          ...(!hasSupportedKeyStorage(directory)
            ? ['OS keychain storage is unavailable for this route.']
            : []),
          ...(name.match(/.{1,56}/gu) ?? []),
          present
            ? 'Approve this key source for the reviewed destination.'
            : 'Set this variable before reopening the connection.',
          'The key value will not be stored by Relavium.',
        ],
        options: [
          { value: 'back', label: present ? 'Not now' : 'Back' },
          ...(present
            ? [{ value: 'approve', label: 'Approve environment key', guarded: true as const }]
            : []),
        ],
        initialValue: 'back',
        escape: 'back',
      });
      if (!present || choice !== 'approve') {
        if (present && choice === 'back') ui.flow.note('Key not enabled · review in /providers');
        if (choice === NATIVE_PROMPT_BACK || choice === 'back') onBack?.();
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
          ? source !== 'keychain'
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

  const admitAccountRoute = (provider: string, route: string, profile = catalogProfile()) => {
    const policyFile = ports.env['RELAVIUM_PROVIDER_BINDING_POLICY'];
    return admitProviderRoute(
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
  };

  const viewAccountUsage = async (
    provider: string,
    route: string,
    displayName: string,
    ui: PortableProviderPrompt,
  ) => {
    let refreshFailed = false;
    for (;;) {
      ui.assertAdmitting();
      let connection;
      try {
        connection = admitAccountRoute(provider, route);
      } catch (error) {
        if (!(error instanceof ProviderRouteAdmissionError)) throw error;
        ui.flow.note('Account usage is unavailable. Reopen the connection to check its access.');
        return;
      }
      const supported = supportsProviderAccountObservation(connection);
      const observation = supported ? accountObservations.peek(connection) : undefined;
      const details =
        observation === undefined
          ? [
              supported
                ? 'Refresh to check the balance and limits reported by this provider.'
                : 'Account balance and quota are unavailable for this connection.',
            ]
          : [
              `Credit balance · ${observation.remainingCredits === undefined ? 'Unavailable' : observation.remainingCredits + ' CR'}`,
              `Daily tokens remaining (account) · ${observation.dailyRemainingTokens?.toLocaleString() ?? 'Unavailable'}`,
              `Daily reset · ${observation.dailyResetAt === undefined ? 'Unavailable' : observation.dailyResetAt}`,
              `Checked ${new Date(observation.observedAt).toISOString()}${
                ports.now() - observation.observedAt >= ACCOUNT_OBSERVATION_TTL_MS
                  ? ' · Stale'
                  : ` · Expires ${new Date(observation.observedAt + ACCOUNT_OBSERVATION_TTL_MS).toISOString().slice(11, 19)} UTC`
              }`,
              'Your provider enforces account limits when you send a request.',
            ];
      const choice = await ui.prompt.select({
        message: `${displayName} · Account usage`,
        details: refreshFailed ? ['Could not refresh account usage.', ...details] : details,
        options: [
          ...(supported ? [{ value: 'refresh', label: 'Refresh account usage' }] : []),
          { value: 'back', label: 'Back to connection' },
        ],
        escape: 'back',
      });
      if (choice !== 'refresh') return;
      ui.assertAdmitting();
      ui.flow.busy('Checking account usage');
      try {
        refreshFailed =
          (await accountObservations.refresh(connection, ui.signal, ports.egressWork)) ===
          undefined;
      } catch {
        if (ui.signal.aborted) return;
        refreshFailed = true;
      }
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
    try {
      const connection = admitAccountRoute(
        provider,
        route,
        expected?.catalogProfile ?? catalogProfile(),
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
      const { result, saved, superseded } = await refreshReviewedProviderModels(
        ports.db,
        connection,
        ports.now,
        ui.signal,
        { work: ports.egressWork, assertAdmitting: ui.assertAdmitting },
      );
      if (superseded) {
        const message = 'A newer account check finished. Reopen the connection to see its models.';
        if (expected === undefined) ui.flow.note(message);
        return { kind: 'reopen', message };
      }
      const rosterIds =
        connection.origin === 'operator'
          ? undefined
          : publishedRouteModelIds(
              readPublishedModelRoster(ports.db, directory, ports.now()),
              provider,
              route,
              connection.routeKey,
            );
      const matched = matchPublishedDiscovery(result, connection, rosterIds);
      if (matched.kind === 'complete') {
        const count = matched.models.length;
        const summary = `${count} declared ${count === 1 ? 'model' : 'models'}`;
        ui.flow.note(
          saved
            ? `Confirmed ${summary} on this account.`
            : `Checked ${summary}. The saved listing is unchanged.`,
        );
        return {
          kind: 'complete',
          modelIds: new Set(matched.models.map(({ id }) => id)),
          assertCurrent: connection.assertCurrent,
          transient: connection.credentialSource === 'environment',
        };
      } else if (matched.kind === 'unsupported') {
        ui.flow.note('This route has no supported list endpoint. Use the exact model ID.');
        return { kind: 'unsupported' };
      }
      return recovery(matched.reason);
    } catch (error) {
      if (!(error instanceof ProviderRouteAdmissionError)) throw error;
      return recovery(error.reason);
    }
  };

  const runnableChatModels = (
    draft: ProviderDraft,
    route: string,
    db: Db = ports.db,
    confirmedIds?: ReadonlySet<string>,
  ) => {
    const now = ports.now();
    const requiresVerifiedPricing = ports.requiresVerifiedPricing?.() === true;
    const inspection = ports.providers.inspectReviewedRoute?.(draft.definition.id, route);
    const prices = inspection?.modelPrices?.(db, now);
    if (inspection === undefined || prices === undefined) return [];
    const roster = readPublishedModelRoster(db, directory, now);
    const publishedIds =
      draft.origin === 'operator'
        ? undefined
        : publishedRouteModelIds(roster, draft.definition.id, route, inspection.routeKey);
    const observation = createProviderObservationStore(db).load(inspection);
    const accountModels =
      publishedIds === undefined || observation?.refresh.lastCompleteAt == null
        ? undefined
        : new Set(observation.models.map(({ id }) => id));
    return (
      draft.definition.models?.filter((model) => {
        if (
          (model.route ?? 'default') !== route ||
          confirmedIds?.has(model.id) === false ||
          publishedIds?.has(model.id) === false ||
          (accountModels !== undefined && !accountModels.has(model.id)) ||
          !hasPortableChatProfile(
            draft.definition,
            model,
            now,
            inspection.catalogToolQualification,
          ) ||
          !permitsPublishedRouteModel(
            roster,
            draft.definition,
            route,
            model.id,
            now,
            inspection.catalogToolQualification,
          )
        )
          return false;
        const price = prices(model.id);
        return price.selectable && (!requiresVerifiedPricing || qualifiesForUsdChatCap(price));
      }) ?? []
    );
  };

  const unverifiedBillingNote = (draft: ProviderDraft, route: string) => {
    const prices = ports.providers
      .inspectReviewedRoute?.(draft.definition.id, route)
      ?.modelPrices?.(ports.db, ports.now());
    if (prices === undefined) return [];
    return runnableChatModels(draft, route).some(({ id }) => prices(id).kind === 'unpriced')
      ? ['Some charges cannot be verified by Relavium. Your provider’s billing terms apply.']
      : [];
  };

  const chooseDefault = async (
    provider: string,
    route: string,
    ui: PortableProviderPrompt,
    account?: CompleteAccountCheck,
    expected?: SetupConnection,
  ): Promise<OnboardingDefaultResult | undefined> => {
    const draft = createProviderDraftStore(ports.db, ports.now).get(provider);
    if (draft === undefined || containsCredentialText(draft.definition)) return undefined;
    await preparePermissionState();
    ui.assertAdmitting();
    const registry = approvalRegistryState(directory);
    const inspection = ports.providers.inspectReviewedRoute?.(provider, route);
    if (
      registry.kind !== 'regular' ||
      inspection === undefined ||
      inspection.definitionSha256 !== draft.definitionSha256 ||
      (expected !== undefined &&
        (!sameRegistry(expected.registry, registry) ||
          inspection.routeKey !== expected.approval.routeKey ||
          inspection.approvalRevision !== expected.approval.revision ||
          inspection.draftRevision !== expected.approval.draftRevision ||
          inspection.bindingRevision !== (expected.keyBindingRevision ?? 0)))
    ) {
      ui.flow.note(CONNECTION_CHANGED);
      return undefined;
    }
    // A complete environment account listing lives only in this setup flow.
    // Keep it as an upper bound through the final write, even after a DB refresh.
    account?.assertCurrent(ui.signal);
    const choices = runnableChatModels(draft, route, ports.db, account?.modelIds);
    if (choices.length === 0) {
      ui.flow.note(
        'No model is ready for chat on this route. Open /models to see the missing requirements.',
      );
      return undefined;
    }
    const choice = await ui.prompt.select({
      message: 'Choose the default for new chats',
      options: choices.map((model) => ({
        value: model.id,
        label: model.name ?? model.id,
      })),
      escape: 'back',
    });
    const selected = choices.find(({ id }) => id === choice);
    if (selected === undefined || ui.signal.aborted) return undefined;
    const deployment = { provider, model: selected.id, route, routeKey: inspection.routeKey };
    const available = () =>
      readReviewedRegistry(registry, (db) => {
        account?.assertCurrent(ui.signal);
        const current = ports.providers.inspectReviewedRoute?.(provider, route);
        return (
          current?.routeKey === inspection.routeKey &&
          current.approvalRevision === inspection.approvalRevision &&
          current.draftRevision === inspection.draftRevision &&
          current.definitionSha256 === inspection.definitionSha256 &&
          current.bindingRevision === inspection.bindingRevision &&
          runnableChatModels(draft, route, db, account?.modelIds).some(
            ({ id }) => id === selected.id,
          ) &&
          providerModelAvailable(
            bindSessionModelDeployment(ports.providers, deployment),
            provider,
            selected.id,
          )
        );
      });
    if (!available()) {
      ui.flow.note('Review the model’s price and token limits before selecting it.');
      return undefined;
    }
    const details = [`Their messages can be sent to ${provider} / ${route}.`];
    if (inspection.catalogToolQualification) {
      const roster = readPublishedModelRoster(ports.db, directory, ports.now());
      const proof = roster.hasToolQualification?.(
        catalogDeploymentId(provider, route, selected.id),
      );
      if (selected.capabilities?.streaming === undefined) details.push('Streaming unconfirmed');
      const tools = ports.providers.inspectModelTools?.(deployment);
      if (tools === false) details.push('No tool calls');
      else if (!proof) details.push('Tools unconfirmed');
      const price = ports.providers.inspectModelPrice?.(deployment);
      if (price?.kind === 'unpriced') details.push(price.label);
    }
    const approved = await ui.prompt.select({
      message: `Use ${provider} / ${selected.id} for new chats?`,
      details,
      initialValue: 'back',
      options: [
        { value: 'back', label: 'Back' },
        { value: 'use', label: 'Use for new chats', guarded: true },
      ],
      escape: 'back',
    });
    if (approved !== 'use') return undefined;
    ui.assertAdmitting();
    if (!available()) {
      ui.flow.note('The connection changed. Review the new destination before choosing it.');
      return undefined;
    }
    return ports.writeDefault(
      selected.id,
      provider,
      () => {
        ui.assertAdmitting();
        if (!available()) throw new ProviderRouteAdmissionError('route_changed');
      },
      deployment,
    );
  };

  const replaceDefinition = async (
    draft: ProviderDraft,
    definition: ProviderDefinitionV1,
    ui: PortableProviderPrompt,
    title = 'Save a new provider revision?',
    reconnect?: ProviderLifecycle & { readonly state: 'removed' | 'disabled' },
    catalogManaged?: true,
    expectedEnabledRevision?: number,
  ): Promise<boolean> => {
    await preparePermissionState();
    ui.assertAdmitting();
    const registry = approvalRegistryState(directory);
    if (registry.kind !== 'regular') throw new ProviderDraftStorageError();
    const prompt = await ui.prompt.select({
      message: title,
      details: [
        'Current calls and history are retained. New requests require fresh route approval.',
        'Review the destination again after saving this revision.',
      ],
      options: [
        { value: 'cancel', label: 'Cancel' },
        { value: 'save', label: 'Save revision', guarded: true },
      ],
      initialValue: 'cancel',
      escape: 'back',
    });
    if (prompt !== 'save') return false;
    await setImmediate();
    ui.assertAdmitting();
    const verifyRegistry = (): boolean => {
      if (!sameRegistry(registry, approvalRegistryState(directory))) return false;
      if (expectedEnabledRevision === undefined) return true;
      const lifecycle = createProviderDraftStore(ports.db, ports.now).inspect(
        draft.definition.id,
      )?.lifecycle;
      return lifecycle?.state === 'enabled' && lifecycle.revision === expectedEnabledRevision;
    };
    if (!verifyRegistry()) {
      ui.flow.note('The provider registry changed. Reopen this connection and try again.');
      return false;
    }
    const opened = openExistingRegistryWriter(join(directory, 'history.db'));
    try {
      const result = await createProviderDraftStore(opened.db, ports.now).replace(
        definition,
        draft,
        {
          verifyRegistry,
          ...(reconnect === undefined ? {} : { reconnect }),
          ...(catalogManaged === undefined ? {} : { catalogManaged }),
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
      return result.kind === 'updated' || result.kind === 'unchanged';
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
    const review = prepareProviderRouteReview(draft.definition, route);
    if (review === undefined) return;
    let observation: ProviderModelObservation | null | undefined = null;
    if (review.destination === 'loopback' && review.authMode === 'none') {
      let connection: AdmittedProviderRoute | undefined;
      try {
        connection = admitAccountRoute(provider, route);
      } catch (error) {
        if (!(error instanceof ProviderRouteAdmissionError)) throw error;
      }
      if (connection?.credentialSource === 'none' && connection.discovery?.enabled === true) {
        if (
          connection.draftRevision !== draft.revision ||
          connection.definitionSha256 !== draft.definitionSha256 ||
          connection.routeKey !== review.routeKey
        ) {
          ui.flow.note('The connection changed. Reopen it before listing models.');
          return;
        }
        observation = await discoverLocalModel(connection.definition, ui, connection);
        if (observation === undefined) return;
      }
    }
    const model = await askModel(ui, observation ?? undefined);
    if (model === undefined) return;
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

  const importRevision = async (
    provider: string,
    ui: PortableProviderPrompt,
  ): Promise<typeof NATIVE_PROMPT_BACK | void> => {
    const draft = createProviderDraftStore(ports.db, ports.now).get(provider);
    if (draft === undefined) return;
    const file = await ui.prompt.text({
      message: 'Updated provider definition file',
      escape: 'back',
    });
    if (typeof file !== 'string')
      return file === NATIVE_PROMPT_BACK ? NATIVE_PROMPT_BACK : undefined;
    const candidate = readProviderDefinition(file, ports.cwd);
    if (!candidate.valid || candidate.definition.id !== provider) {
      ui.flow.note('Choose a valid definition with the existing provider ID.');
      return;
    }
    if (!(await replaceDefinition(draft, candidate.definition, ui))) return NATIVE_PROMPT_BACK;
  };

  const exportDefinition = async (
    provider: string,
    ui: PortableProviderPrompt,
  ): Promise<typeof NATIVE_PROMPT_BACK | void> => {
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
    if (typeof file !== 'string')
      return file === NATIVE_PROMPT_BACK ? NATIVE_PROMPT_BACK : undefined;
    if (containsCredentialText(file)) return;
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

  const removeKey = async (
    provider: string,
    route: string,
    ui: PortableProviderPrompt,
    reviewed?: ReviewedSetupRoute & { readonly keyBindingRevision: number },
  ) => {
    const result = await changePortableProviderKey(
      directory,
      provider,
      route,
      'remove_key',
      ui,
      reviewed,
    );
    if (result?.kind !== 'back' && !ui.signal.aborted) {
      const details =
        result?.kind === 'removed'
          ? [
              result.message,
              ...(result.cleanupPending
                ? ['Keychain cleanup is pending. Unlock the OS keychain and retry removal.']
                : ['To use a new key, select the provider again and enter it.']),
            ]
          : [
              result?.kind === 'reopen'
                ? result.message
                : 'Check local keychain and registry access, then try again.',
            ];
      await ui.prompt.select({
        message: result?.kind === 'removed' ? 'API key removal' : 'API key removal needs attention',
        details,
        options: [{ value: 'done', label: 'Done' }],
        escape: 'back',
      });
    }
    return result;
  };

  const removeConnection = async (provider: string, name: string, ui: PortableProviderPrompt) => {
    let back = false;
    const result = await changeProviderLifecycle(
      directory,
      provider,
      'removed',
      async () => {
        const answer = await ui.prompt.select({
          message: `Remove ${name} and its saved keys?`,
          details: [
            `Connection · ${provider} · all routes`,
            lifecycleEffect.removed,
            'Environment keys and settings stay. Models may stop working.',
            ...(ui.references ? [ui.references(provider)] : []),
            'Connecting again requires new setup.',
          ],
          options: [
            { value: 'cancel', label: 'Keep connection' },
            { value: 'remove', label: 'Remove connection and keys', guarded: true },
          ],
          initialValue: 'cancel',
          escape: 'back',
        });
        back = answer === NATIVE_PROMPT_BACK;
        return answer === 'remove';
      },
      ui.assertAdmitting,
      () => ui.flow.committedNote?.('Connection removed. Checking saved key cleanup.'),
    );
    if (result.kind === 'cancelled' || ui.signal.aborted)
      return back && !ui.signal.aborted ? NATIVE_PROMPT_BACK : false;
    const saved = result.kind === 'saved';
    const pending = saved && 'cleanupPending' in result && result.cleanupPending;
    await ui.prompt.select({
      message: saved
        ? pending
          ? `${name} removal needs attention`
          : `${name} removed`
        : 'Connection removal needs attention',
      details: saved
        ? pending
          ? [
              'The connection is inactive. Unlock the OS keychain and retry removal to clear the remaining keys.',
            ]
          : ['Saved keys cleared. Environment variables stay. Reconnect through a new setup.']
        : [lifecycleRepair[result.kind]],
      options: [{ value: 'done', label: 'Done' }],
      escape: 'back',
    });
    return saved && !pending;
  };

  const manageRoute = async (
    provider: string,
    route: string,
    displayName: string,
    ui: PortableProviderPrompt,
    managedByCatalog: boolean,
    listings: Map<string, CompleteAccountCheck>,
  ): Promise<OnboardingDefaultResult | typeof NATIVE_PROMPT_BACK | undefined> => {
    let previous: string | undefined;
    for (;;) {
      if (ui.signal.aborted) return;
      const entry = list()
        .find(({ name }) => name === provider)
        ?.routes.find(({ id }) => id === route);
      if (entry === undefined) return;
      const review = { value: 'review', label: 'Review destination' };
      const key = {
        value: 'key',
        label: entry.access === 'saved-key' ? 'Replace API key' : 'Save API key',
      };
      const refresh = {
        value: 'refresh',
        label: 'Refresh account models',
        hint: 'List models · no model test',
      };
      const use = [
        refresh,
        { value: 'account_usage', label: 'Account usage' },
        { value: 'default', label: 'Choose a default model' },
        ...(managedByCatalog
          ? []
          : [
              {
                value: 'add_model',
                label: 'Add a model',
                hint:
                  entry.access === 'keyless'
                    ? 'Choose an installed model or enter its ID'
                    : 'Enter a model ID',
              },
            ]),
      ];
      const credentials = entry.canSaveKey && hasSupportedKeyStorage(directory) ? [key] : [];
      const setup =
        entry.state === 'removed' || entry.state === 'withdrawn'
          ? []
          : entry.state !== 'reviewed'
            ? [review]
            : entry.requiresKey && entry.access === undefined
              ? entry.canDiscoverWithPolicy && ports.env['RELAVIUM_PROVIDER_BINDING_POLICY']
                ? [refresh, review]
                : [...credentials, review]
              : [...use, ...credentials, review];
      const options = [
        ...setup,
        ...(entry.hasRetainedKey ? [{ value: 'remove_key', label: 'Remove API key' }] : []),
      ];
      if (options.length === 0) return NATIVE_PROMPT_BACK;
      const draft = createProviderDraftStore(ports.db, ports.now).get(provider);
      const billingNote =
        entry.state === 'reviewed' && draft !== undefined
          ? unverifiedBillingNote(draft, route)
          : [];
      const choice = await ui.prompt.select({
        message: `${displayName} · ${route === 'default' ? 'Account and models' : route}`,
        details: billingNote,
        options,
        ...(previous === undefined ? {} : { initialValue: previous }),
        escape: 'back',
      });
      if (choice === NATIVE_PROMPT_BACK) return NATIVE_PROMPT_BACK;
      previous = typeof choice === 'string' ? choice : undefined;
      if (choice === 'review') await reviewRoute(provider, route, ui);
      else if (choice === 'key')
        await changePortableProviderKey(directory, provider, route, choice, ui);
      else if (choice === 'remove_key') await removeKey(provider, route, ui);
      else if (choice === 'refresh') {
        const stop = new AbortController();
        const signal = AbortSignal.any([stop.signal, ui.signal]);
        ui.flow.busy('Checking account models', { onBack: () => stop.abort() });
        try {
          const refreshed = await refreshRoute(provider, route, {
            ...ui,
            signal,
            assertAdmitting() {
              ui.assertAdmitting();
              signal.throwIfAborted();
            },
          });
          if (refreshed.kind === 'complete') {
            if (refreshed.transient) listings.set(route, refreshed);
            else listings.delete(route);
          }
        } catch (cause) {
          if (!stop.signal.aborted || cause !== signal.reason) throw cause;
        }
      } else if (choice === 'account_usage')
        await viewAccountUsage(provider, route, displayName, ui);
      else if (choice === 'add_model') await addModel(provider, route, ui);
      else if (choice === 'default') {
        const result = await chooseDefault(provider, route, ui, listings.get(route));
        if (result !== undefined && result.kind !== 'cancelled') return result;
      } else return;
    }
  };

  const connectReviewedAccount = async (
    offered: ProviderDefinitionV1,
    ui: PortableProviderPrompt,
    updateRoute?: string,
    onBack?: () => void,
  ): Promise<HostedSetupResult | undefined> => {
    const provider = offered.id;
    const draft = createProviderDraftStore(ports.db, ports.now).get(provider);
    if (draft === undefined || canonicalJson(draft.definition) !== canonicalJson(offered)) {
      ui.flow.note(CONNECTION_CHANGED);
      return undefined;
    }
    const { definition } = draft;
    const alternatives = definition.routes ?? [];
    const route =
      updateRoute ??
      (alternatives.length === 0
        ? 'default'
        : await ui.prompt.select({
            message: `Connection for ${definition.name}`,
            details: ['Choose the model group available to your account.'],
            options: [
              {
                value: 'default',
                label: 'Standard connection',
                hint: new URL(definition.base_url).host,
              },
              ...alternatives.map(({ id, base_url }) => {
                const models = definition.models?.filter(({ route }) => route === id) ?? [];
                return {
                  value: id,
                  label:
                    models
                      .slice(0, 2)
                      .map(({ name, id }) => name ?? id)
                      .join(', ') || id,
                  hint:
                    models.length > 2 ? `${models.length} models · ${id}` : new URL(base_url).host,
                };
              }),
            ],
            escape: 'back',
          }));
    if (route === NATIVE_PROMPT_BACK) onBack?.();
    if (typeof route !== 'string') return undefined;
    const coordinates = providerRouteCoordinates(definition, route);
    if (coordinates === undefined) return undefined;
    const keyUi = { ...ui, prompt: ui.atStep?.(1) ?? ui.prompt };
    const needsKey = coordinates.authMode !== 'none';
    await preparePermissionState();
    ui.assertAdmitting();
    const registry = approvalRegistryState(directory);
    const scope = registry.kind === 'regular' ? providerKeyRegistryScope(registry) : undefined;
    const { existingKey, scopedKeyRevision } = readReviewedRegistry(registry, (db) => {
      const snapshot = createProviderDraftStore(db, ports.now).inspect(provider, route, scope);
      if (
        snapshot?.draft.definitionSha256 !== draft.definitionSha256 ||
        snapshot.lifecycle.state !== 'enabled'
      )
        throw new ProviderRouteAdmissionError('route_changed');
      const existingKey =
        needsKey && scope !== undefined
          ? createProviderKeyStore(db, scope).inspect({ provider, route }).binding
          : undefined;
      return { existingKey, scopedKeyRevision: snapshot.keyBindingRevision };
    });
    let reviewed: ReviewedSetupRoute;
    let keyRevision: number | undefined;
    reviewApproval: for (;;) {
      const response = await reviewRoute(
        provider,
        route,
        ui,
        true,
        existingKey !== undefined,
        onBack,
      );
      if (response === undefined) return undefined;
      if (
        !sameRegistry(registry, response.registry) ||
        response.approval.definitionSha256 !== draft.definitionSha256
      ) {
        ui.flow.note(CONNECTION_CHANGED);
        return undefined;
      }
      reviewed = response;
      if (reviewed.approval.authority.credentialSource !== 'keychain') break;
      if (existingKey !== undefined) {
        const usable =
          existingKey.source === 'keychain' &&
          existingKey.revision === scopedKeyRevision &&
          existingKey.approvalRevision === reviewed.approval.revision;
        for (;;) {
          const next = await keyUi.prompt.select({
            message: `${definition.name} API key`,
            details: usable
              ? ['A key is already saved for this connection.']
              : ['This connection changed. Enter a key for the current destination.'],
            options: [
              ...(usable ? [{ value: 'check', label: 'Check saved key' }] : []),
              { value: 'replace', label: 'Replace API key' },
              { value: 'remove', label: 'Remove API key' },
            ],
            escape: 'back',
          });
          if (next === NATIVE_PROMPT_BACK) continue reviewApproval;
          if (next === 'check') {
            keyRevision = existingKey.revision;
            break reviewApproval;
          }
          if (next === 'remove') {
            const result = await removeKey(provider, route, keyUi, {
              ...reviewed,
              keyBindingRevision: existingKey.revision,
            });
            if (result?.kind === 'back' || result === undefined) continue;
            return undefined;
          }
          if (next !== 'replace') return undefined;
          break;
        }
      }
      const saved = await changePortableProviderKey(directory, provider, route, 'key', keyUi, {
        ...reviewed,
        keyBindingRevision: existingKey?.revision ?? null,
      });
      if (saved?.kind === 'back') continue;
      if (saved?.kind !== 'saved') return undefined;
      keyRevision = saved.revision;
      break;
    }
    const storedKey = reviewed.approval.authority.credentialSource === 'keychain';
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
          details: [
            reviewed.approval.authority.credentialSource === 'environment' &&
            checked.kind === 'retry' &&
            checked.replaceKey === true
              ? 'Check the environment key and reopen this connection.'
              : checked.message,
          ],
          ...(checked.kind === 'retry' && checked.replaceKey === true && storedKey
            ? { initialValue: 'key' }
            : {}),
          options:
            checked.kind === 'reopen'
              ? [{ value: 'later', label: 'Done' }]
              : [
                  ...(checked.replaceKey === true && storedKey
                    ? []
                    : [{ value: 'retry', label: 'Check account again', guarded: true as const }]),
                  ...(storedKey
                    ? [
                        { value: 'key', label: 'Replace API key' },
                        { value: 'remove', label: 'Remove API key' },
                      ]
                    : []),
                  { value: 'later', label: 'Finish later' },
                ],
          escape: 'back',
        });
        if (action === 'retry') break;
        if (action === 'remove' && keyRevision !== undefined) {
          const result = await removeKey(provider, route, keyUi, {
            ...reviewed,
            keyBindingRevision: keyRevision,
          });
          if (result?.kind === 'removed' || result?.kind === 'reopen')
            return { kind: 'account-setup', status: 'incomplete' };
          continue;
        }
        if (!storedKey || action !== 'key') return { kind: 'account-setup', status: 'incomplete' };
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
    if (updateRoute !== undefined) return { kind: 'account-setup', status: 'ready' };
    const confirmedIds = checked.kind === 'complete' ? checked.modelIds : undefined;
    const runnable =
      confirmedIds === undefined ? [] : runnableChatModels(draft, route, ports.db, confirmedIds);
    const canChoose = runnable.length > 0;
    const next = await finishPrompt.select({
      message:
        checked.kind === 'complete'
          ? `${definition.name} account checked`
          : `${definition.name} ${storedKey ? 'API key' : 'connection'} saved`,
      details: [
        checked.kind === 'unsupported'
          ? storedKey
            ? 'This endpoint has no configured account listing. The saved key has not been checked.'
            : 'Account model listing is unavailable for this endpoint.'
          : `The provider listed ${checked.modelIds.size} ${checked.modelIds.size === 1 ? 'declared model' : 'declared models'} for this ${storedKey ? 'key' : 'connection'}.`,
        ...(checked.kind === 'complete'
          ? [
              canChoose
                ? `${runnable.length} ${runnable.length === 1 ? 'model is' : 'models are'} ready for chat.`
                : 'No models are ready for chat. Open /models to see availability and how to proceed.',
            ]
          : []),
        ...unverifiedBillingNote(draft, route),
      ],
      options: [
        { value: 'done', label: 'Done' },
        ...(checked.kind === 'complete' && canChoose
          ? [{ value: 'model', label: 'Choose a model for new chats' }]
          : []),
      ],
      escape: 'back',
    });
    const defaultChoice =
      next === 'model' && checked.kind === 'complete'
        ? await chooseDefault(provider, route, { ...ui, prompt: finishPrompt }, checked, {
            ...reviewed,
            keyBindingRevision: keyRevision,
          })
        : undefined;
    return {
      kind: 'account-setup',
      status: checked.kind === 'complete' && canChoose ? 'ready' : 'incomplete',
      ...(defaultChoice === undefined ? {} : { defaultChoice }),
    };
  };

  const manageConnection = async (
    provider: string,
    ui: PortableProviderPrompt,
  ): Promise<PortableSetupResult | typeof NATIVE_PROMPT_BACK | undefined> => {
    const listings = new Map<string, CompleteAccountCheck>();
    let previous: string | undefined;
    for (;;) {
      if (ui.signal.aborted) return;
      const connection = list().find(({ name }) => name === provider);
      if (connection === undefined) {
        ui.flow.note('That provider is no longer in the registry.');
        return;
      }
      const publishedRoster = readPublishedModelRoster(ports.db, directory, ports.now());
      const currentDraft = createProviderDraftStore(ports.db, ports.now).get(provider);
      const managedByCatalog =
        currentDraft?.origin !== 'operator' && publishedRoster.catalogProviderIds.has(provider);
      const published = publishedRoster.definitions.find(({ id }) => id === provider);
      const privateConflict = connection.routes.some((entry) => entry.state === 'origin_conflict');
      const reviewOrigin = connection.routes.some((entry) => entry.state === 'review_origin');
      const catalogUpdate =
        managedByCatalog &&
        !privateConflict &&
        currentDraft !== undefined &&
        published !== undefined &&
        !sameCatalogSetup(currentDraft.definition, published);
      const route = await ui.prompt.select({
        message: connection.displayName,
        ...(privateConflict
          ? {
              details: [
                'This local provider shares a catalog ID. Export its definition and import it with a new ID. Review the new route before use.',
              ],
            }
          : reviewOrigin
            ? {
                details: [
                  'The original registration predates ownership tracking. Review catalog setup before reconnecting.',
                ],
              }
            : {}),
        options: [
          ...promptSection(
            'Account and models',
            connection.routes
              .filter(({ hasRetainedKey }) => connection.state !== 'removed' || hasRetainedKey)
              .map((entry) => ({
                value: entry.id,
                label: entry.id === 'default' ? 'Default connection' : entry.id,
                hint:
                  entry.access === 'environment'
                    ? 'Environment API key'
                    : entry.access === 'saved-key'
                      ? 'Saved API key'
                      : entry.access === 'keyless'
                        ? 'Local · No API key'
                        : connectionRouteLabel(entry.state),
              })),
          ),
          ...promptSection('Settings', [
            ...(managedByCatalog && !privateConflict
              ? [
                  {
                    value: '\u0000reconnect',
                    label:
                      connection.state !== 'enabled'
                        ? 'Find catalog setup'
                        : catalogUpdate
                          ? 'Review catalog update'
                          : 'Review catalog setup',
                    ...(catalogUpdate ? { hint: 'New model or connection details' } : {}),
                  },
                ]
              : []),
            ...(connection.routes.length === 1 && connection.routes[0]?.hasRetainedKey === true
              ? [
                  {
                    value: '\u0000remove-key',
                    label: 'Remove API key',
                    hint: 'Removes the key saved on this device',
                  },
                ]
              : []),
            ...connection.formerRoutes.map((id) => ({
              value: '\u0000former-key:' + id,
              label: `Remove API key for ${id}`,
              hint: 'Former route',
            })),
            { value: '\u0000export', label: 'Export definition' },
            ...(connection.state === 'removed'
              ? connection.hasKey || connection.cleanupPending
                ? [{ value: '\u0000remove', label: 'Finish removing saved keys' }]
                : []
              : [
                  connection.state === 'disabled'
                    ? { value: '\u0000enable', label: 'Enable provider' }
                    : { value: '\u0000disable', label: 'Disable provider' },
                  ...(managedByCatalog
                    ? []
                    : [{ value: '\u0000replace', label: 'Import local definition changes' }]),
                  {
                    value: '\u0000remove',
                    label: 'Remove connection and keys',
                    hint: 'Keeps past runs',
                  },
                ]),
          ]),
        ],
        initialValue:
          previous ??
          (connection.state === 'disabled'
            ? '\u0000enable'
            : connection.state === 'removed'
              ? '\u0000remove'
              : privateConflict
                ? '\u0000export'
                : catalogUpdate || reviewOrigin
                  ? '\u0000reconnect'
                  : (connection.routes[0]?.id ?? '')),
        escape: 'back',
      });
      if (typeof route !== 'string' || ui.signal.aborted) return NATIVE_PROMPT_BACK;
      previous = route;
      const removalRoute =
        route === '\u0000remove-key'
          ? connection.routes[0]?.id
          : connection.formerRoutes.find((id) => route === '\u0000former-key:' + id);
      if (removalRoute !== undefined) {
        const result = await removeKey(provider, removalRoute, ui);
        if (result?.kind === 'back' && !ui.signal.aborted) continue;
        return undefined;
      }
      if (
        (privateConflict || reviewOrigin) &&
        connection.routes.some((entry) => entry.id === route)
      ) {
        ui.flow.note(
          privateConflict
            ? 'Use Export definition and import it with a new provider ID.'
            : 'Open Review catalog setup to confirm the origin before use.',
        );
        continue;
      }
      if (route === '\u0000reconnect') {
        const selected = await connectFromCatalog(provider, ui);
        if (selected === undefined || selected === NATIVE_PROMPT_BACK) continue;
        if ('kind' in selected) return selected;
        const result = await connectReviewedAccount(selected, ui);
        if (result !== undefined) return result;
        continue;
      }
      if (route === '\u0000export') {
        if ((await exportDefinition(provider, ui)) === NATIVE_PROMPT_BACK) continue;
        return undefined;
      }
      if (route === '\u0000replace') {
        if ((await importRevision(provider, ui)) === NATIVE_PROMPT_BACK) continue;
        return undefined;
      }
      if (route === '\u0000remove') {
        if ((await removeConnection(provider, connection.displayName, ui)) === NATIVE_PROMPT_BACK)
          continue;
        return undefined;
      }
      const target =
        route === '\u0000enable' ? 'enabled' : route === '\u0000disable' ? 'disabled' : undefined;
      if (target !== undefined) {
        let back = false;
        const result = await changeProviderLifecycle(
          directory,
          provider,
          target,
          async () => {
            const confirmation = await ui.prompt.select({
              message: connection.displayName,
              details: [
                `Connection · ${provider} · all routes`,
                lifecycleEffect[target],
                ...(ui.references ? [ui.references(provider)] : []),
                ...(target === 'disabled'
                  ? ['Defaults stay. Re-enable to use this connection again.']
                  : []),
              ],
              options: [
                { value: 'cancel', label: 'Cancel' },
                { value: 'confirm', label: 'Confirm change', guarded: true },
              ],
              initialValue: 'cancel',
              escape: 'back',
            });
            back = confirmation === NATIVE_PROMPT_BACK;
            return confirmation === 'confirm';
          },
          ui.assertAdmitting,
        );
        if (result.kind === 'cancelled' && back && !ui.signal.aborted) continue;
        if (result.kind !== 'cancelled')
          ui.flow.note(
            result.kind === 'saved'
              ? `Provider ${result.lifecycle.state}.`
              : lifecycleRepair[result.kind],
          );
        return undefined;
      }
      const result = await manageRoute(
        provider,
        route,
        connection.displayName,
        ui,
        managedByCatalog,
        listings,
      );
      if (result !== NATIVE_PROMPT_BACK) return result;
    }
  };

  const openChoice = async (choice: string, ui: PortableProviderPrompt) => {
    if (choice === BROWSE_CATALOG_PROVIDERS) {
      let previous: { query: string; id: string } | undefined;
      for (;;) {
        previous = await browseCatalog(ui, previous);
        if (previous === undefined) return undefined;
        const provider = await connectFromCatalog(previous.id, ui);
        if (provider === NATIVE_PROMPT_BACK) continue;
        if (provider === undefined || 'kind' in provider) return provider;
        let back = false;
        const result = await connectReviewedAccount(provider, ui, undefined, () => {
          back = true;
        });
        if (!back || ui.signal.aborted) return result;
      }
    }
    if (choice === MANAGE_PROVIDER_CONNECTIONS) {
      let previous: string | undefined;
      for (;;) {
        const selected = await ui.prompt.select({
          message: 'Saved connections',
          options: list()
            .filter(isSavedConnection)
            .map(({ name, displayName, routes, state }) => ({
              value: name,
              label: displayName,
              hint:
                state === 'enabled'
                  ? `${routes.length} ${routes.length === 1 ? 'route' : 'routes'}`
                  : state === 'disabled'
                    ? 'Disabled'
                    : 'Removed',
            })),
          ...(previous === undefined ? {} : { initialValue: previous }),
          escape: 'back',
        });
        if (typeof selected !== 'string' || ui.signal.aborted) return undefined;
        previous = selected;
        const result = await manageConnection(selected, ui);
        if (result !== NATIVE_PROMPT_BACK) return result;
      }
    }
    if (choice === ADD_LOCAL_PROVIDER) {
      const provider = await addLocal(ui);
      if (provider === undefined) return undefined;
      if ((await reviewRoute(provider, 'default', ui)) === undefined) {
        if (!ui.signal.aborted)
          ui.flow.note(
            'Local setup saved as a draft. Select it under Needs attention to continue.',
          );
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
    const result = await manageConnection(provider, ui);
    return result === NATIVE_PROMPT_BACK ? undefined : result;
  };

  const open = (choice: string, ui: PortableProviderPrompt) =>
    safe(async () => {
      if (choice !== PROVIDER_CONNECTION_OPTIONS) return openChoice(choice, ui);
      let previous: string | undefined;
      while (!ui.signal.aborted) {
        const selected = await ui.prompt.select({
          message: 'Other connection options',
          details: [
            'Signed catalog · /settings catalog · Check for updates',
            'Manual setup updates keep local prices. Verify, import or pin there.',
          ],
          options: [
            { value: ADD_CUSTOM_PROVIDER, label: 'Use a custom HTTPS address' },
            { value: IMPORT_PROVIDER, label: 'Import a provider definition', hint: 'TOML or YAML' },
            {
              value: REFRESH_CATALOG_DIRECTORY,
              label: 'Refresh the public catalog',
              hint: 'Directory only',
            },
          ],
          ...(previous === undefined ? {} : { initialValue: previous }),
          escape: 'back',
        });
        if (typeof selected !== 'string') return undefined;
        previous = selected;
        const result = await openChoice(selected, ui);
        if (result !== undefined) return result;
      }
      return undefined;
    }, ui.flow);

  const openCatalogUpdate = (provider: string, route: string, ui: PortableProviderPrompt) =>
    safe(async () => {
      const offered = await connectFromCatalog(provider, ui, route);
      if (offered === undefined || offered === NATIVE_PROMPT_BACK || 'kind' in offered)
        return undefined;
      // The revision is already committed, even when the subsequent review is interrupted.
      try {
        const result = await connectReviewedAccount(offered, ui, route);
        if (result !== undefined) return result;
      } catch (cause) {
        if (!ui.signal.aborted || cause !== ui.signal.reason) throw cause;
      }
      return { kind: 'account-setup', status: 'incomplete' };
    }, ui.flow);

  return { list, open, openCatalogUpdate };
}
