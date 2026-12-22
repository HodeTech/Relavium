import {
  hasRouteCapacity,
  titleCapacity,
  MAX_ROUTE_REQUEST_BYTES,
  PROVIDER_ROUTE_DEADLINE_MS,
} from './route-transport.js';
import { titleSpendOwner } from '../chat/title-accounting.js';
import { prepareProviderRouteReview } from './route-preview.js';
import {
  supportsChatTitle,
  DEFAULT_OUTPUT_TOKENS_ESTIMATE,
  estimateRequestTokens,
} from '@relavium/llm';
import type { RoutePriceRecord } from '@relavium/shared/route-price';
import type { RoutePricingFacts } from './route-pricing.js';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';

import {
  createModelDiagnosticStore,
  createRoutePriceOverrideStore,
  createRouteSpendStore,
  nonMeteredTitleBasis,
  createRouteUnpricedStore,
  createSignedCatalogStore,
  openExistingRegistryWriter,
  openReadOnlyClient,
  readCompleteProviderModelObservation,
  RouteSpendStateError,
  spendOwnerSha256,
  spendUsageSha256,
  type Db,
  type EgressDeps,
  type TxDb,
} from '@relavium/db';
import { isDeepStrictEqual } from 'node:util';
import { canonicalJson } from '@relavium/shared';
import {
  admitCatalogRoutePrice,
  routePriceEconomicFacts,
} from '@relavium/shared/route-price-admission';
import { accountModelListing, resolveProviderProfile } from '@relavium/shared/provider-definition';
import { nativeHttpDiagnosticsEnabled } from '../engine/native-http-diagnostics.js';
import { deploymentIndex } from '../engine/deployment-index.js';
import { catalogDeploymentId } from '@relavium/shared/signed-catalog';
import {
  NON_METERED_ROUTE_EVIDENCE,
  type RouteSpendBasis,
} from '@relavium/shared/route-spend-basis';
import {
  reserveRouteSpend,
  routePriceCoversWindow,
  routeUsageWithinLimits,
} from '@relavium/shared/route-spend';
import {
  protectScopedProvider,
  type ScopedSpendOwner,
  type ScopedSpendQuote,
} from '@relavium/llm/scoped-spending';
import {
  LlmProviderError,
  makeLlmError,
  type LlmProvider,
  type UsageEvidence,
} from '@relavium/llm';

import {
  catalogUptimeMs,
  STRICT_CATALOG_AGE_MS,
} from '../engine/signed-catalog/catalog-install.js';
import {
  catalogChannelProfile,
  type CatalogChannelProfile,
} from '../engine/signed-catalog/catalog-profile.js';
import { bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import {
  catalogRouteScope,
  installedCatalogAuthority,
  isWithdrawn,
} from './catalog-route-scope.js';
import { ProviderRouteAdmissionError, type AdmittedProviderRoute } from './approved-route.js';
import type { CatalogFeatures } from '../engine/signed-catalog/setup-proposals.js';
import { needsInteractiveJson } from './catalog-chat-controls.js';
import { packagedChat, permitsCatalogDeployment } from './catalog-model-qualification.js';
import { sharedOutputWindow } from './shared-output-window.js';
import { isProviderModelRetired } from './model-lifecycle.js';
import {
  buildProviderRouteAdapter,
  type ProbeSpend,
  type ProbeSpendLease,
  type ProbeSpendRefusal,
} from './route-adapter.js';
import { approvedPriceScope, routePriceScope, routeRateUnitMatches } from './route-pricing.js';

const PROBE_BILLING_WINDOW_MS = 30_000;
const ROUTE_QUOTE_ADMISSION_WINDOW_MS = 30_000;

function fingerprint(data: unknown): string {
  return createHash('sha256').update(canonicalJson(data), 'utf8').digest('hex');
}

interface RuntimeSpending {
  readonly facts?: CatalogFeatures;
  readonly workflowOnly?: boolean;
  readonly attemptRequired?: 'tools' | 'all';
  readonly directory: string;
  readonly ownerScopeSha256: string;
  readonly clock?: () => number;
  readonly uptimeMs?: () => number;
  readonly catalogProfile?: CatalogChannelProfile;
  readonly transport?: EgressDeps;
}

function registryWork<T>(directory: string, run: (db: Db) => T): T {
  const opened = openExistingRegistryWriter(join(directory, 'history.db'));
  try {
    return run(opened.db);
  } finally {
    opened.sqlite.close();
  }
}

export function readRouteAccountLimits(
  db: Db | TxDb,
  connection: AdmittedProviderRoute,
  model: string,
  catalogModel: boolean,
) {
  const observed = db.transaction((tx) =>
    readCompleteProviderModelObservation(
      tx,
      {
        providerUuid: connection.providerUuid,
        routeId: connection.route.route,
        approvalRevision: connection.approvalRevision,
        bindingRevision: connection.keyBindingRevision ?? 0,
      },
      model,
    ),
  );
  const entry = observed?.model;
  const route = connection.route.route;
  const coverage = observed?.refresh.coverage;
  const declaration =
    coverage === 'legacy-filtered' && entry === undefined
      ? deploymentIndex(connection.definition).byRoute.get(route)?.get(model)
      : undefined;
  return {
    excluded:
      catalogModel &&
      accountModelListing(model, route, coverage, entry, declaration) === 'not-listed',
    capabilities: entry?.capabilities,
    context: entry?.contextTokens,
    output: entry?.maxOutputTokens,
  };
}

// A new adapter can have identical registry revisions but a different
// credential witness. Keep the live connection identity in this process.
export type ChatConnectionCheck = () => boolean | 'pending';
export interface TitleRecipient {
  readonly address: string;
  readonly connection: string;
  readonly deployment: { provider: string; model: string; route: string; routeKey: string };
  readonly connectionId: string;
}
const titleRecipients = new WeakMap<LlmProvider, () => TitleRecipient | undefined>();
export function chatTitleRecipient(provider: LlmProvider): TitleRecipient | undefined {
  try {
    return titleRecipients.get(provider)?.();
  } catch {
    return undefined;
  }
}

const chatConnections = new WeakMap<
  LlmProvider,
  { id: string; current: ChatConnectionCheck; available: () => boolean }
>();

export type WorkerConnection = () => 'ready' | 'changed' | 'busy' | 'pending';

/** A local snapshot of the pinned adapter, never a search by model name. */
export function workerConnection(adapter: LlmProvider): WorkerConnection | undefined {
  const check = chatConnections.get(adapter);
  if (!check) return;
  return () => {
    const current = check.current();
    if (current !== true) return current === 'pending' ? 'pending' : 'changed';
    return check.available() ? 'ready' : 'busy';
  };
}

export function chatConnectionCurrent(adapter: LlmProvider): ChatConnectionCheck | undefined {
  return chatConnections.get(adapter)?.current;
}

export function chatConnectionId(adapter: LlmProvider): string | undefined {
  return chatConnections.get(adapter)?.id;
}

/** Bind this normal engine adapter to an exact model and one reviewed price revision. */
export function createGovernedRouteAdapter(
  connection: AdmittedProviderRoute,
  model: string,
  runtime: RuntimeSpending,
): LlmProvider | undefined {
  const { provider, route } = connection.route;
  const profile = resolveProviderProfile(connection.definition, route, model);
  if (profile === undefined) return undefined;
  const clock = runtime.clock ?? Date.now;
  const catalogProfile = runtime.catalogProfile ?? catalogChannelProfile('stable');
  const uptimeMs = runtime.uptimeMs ?? (runtime.clock === undefined ? catalogUptimeMs : null);
  const policy = connection.policyAuthority;
  const candidateGrant = policy?.unpricedGrant;
  const grant =
    policy === undefined || candidateGrant?.model !== model
      ? undefined
      : {
          ...candidateGrant,
          expiresAt: policy.expiresAt,
        };
  const readRegistry = <T>(read: (db: Db) => T): T => {
    const opened = openReadOnlyClient(join(runtime.directory, 'history.db'));
    try {
      return read(opened.db);
    } finally {
      opened.sqlite.close();
    }
  };
  const readPrice = (now: number, preparedOnly = false) => {
    return readRegistry((db) =>
      effectiveRoutePrice(
        connection,
        model,
        db,
        runtime.directory,
        now,
        undefined,
        preparedOnly,
        catalogProfile,
        uptimeMs,
      ),
    );
  };
  const reviewedFreePrice = (price: EffectiveRoutePrice) =>
    price.authority.kind === 'operator' &&
    price.price.unit === 'USD' &&
    price.price.scale === 8 &&
    price.price.evidenceRef === NON_METERED_ROUTE_EVIDENCE &&
    price.price.contextTiers.length === 0 &&
    price.price.rates.every((item) => item.amount === '0');
  const needsPrice = grant !== undefined || connection.credentialSource === 'none';
  const initial = needsPrice ? readPrice(clock()) : undefined;
  const unpriced = needsPrice && initial === undefined;
  if (unpriced && grant === undefined) return undefined;
  const declaredModel = connection.definition.models?.find(
    (entry) => entry.id === model && (entry.route ?? 'default') === route,
  );
  if (declaredModel === undefined) return undefined;
  const limits = declaredModel.limits;
  // Missing catalog numbers are never prices or model limits. Bound the
  // foreground BYOK attempt by the installed transport and its actual account.
  const contextLimit =
    limits?.context_tokens ?? (runtime.facts ? MAX_ROUTE_REQUEST_BYTES : undefined);
  if (contextLimit === undefined) return undefined;
  // Portable profiles have no trusted tokenizer. Keep the serialized input within
  // the reviewed charged-context bound before DNS, credential custody or native I/O.
  const grantedInputLimit =
    unpriced && grant !== undefined ? Math.min(contextLimit, grant.max_input_tokens) : contextLimit;
  const catalogModel = connection.catalogManaged === true;
  const account = readRegistry((db) => readRouteAccountLimits(db, connection, model, catalogModel));
  if (account.excluded) return undefined;
  const accountCurrent = (db: Db | TxDb) =>
    isDeepStrictEqual(readRouteAccountLimits(db, connection, model, catalogModel), account);
  // This is a synchronous stack slot scoped to this exact adapter. The
  // dispatch callback may use the original transaction only before start returns.
  let dispatch: { tx: TxDb; writer: Db } | undefined;
  const guarded: AdmittedProviderRoute = {
    ...connection,
    startConnection: (signal, start, assertDeployment) => {
      let frame: typeof dispatch;
      return connection.startConnection(
        signal,
        () => {
          const prior = dispatch;
          try {
            dispatch = frame;
            return start();
          } finally {
            dispatch = prior;
          }
        },
        (tx, writer) => {
          if (
            signedCatalogBlocksRoute(
              connection,
              model,
              tx,
              runtime.directory,
              clock(),
              true,
              catalogProfile,
              uptimeMs,
              runtime.facts !== undefined,
            )
          )
            throw new ProviderRouteAdmissionError('route_withdrawn');
          if (!accountCurrent(tx)) throw new ProviderRouteAdmissionError('route_changed');
          assertDeployment?.(tx, writer);
          if (writer) frame = { tx, writer };
        },
      );
    },
  };
  // Discovery can narrow only the context (e.g. EVREN). The wire bounds,
  // quote, reservation and settlement must all use that same account limit.
  const inputLimit = Math.min(grantedInputLimit, account.context ?? grantedInputLimit);
  const accountOutputLimit =
    account.context === undefined
      ? account.output
      : Math.min(account.output ?? account.context, account.context);
  const sharedWindow = sharedOutputWindow(
    connection,
    model,
    runtime.facts,
    Math.min(contextLimit, account.context ?? contextLimit),
    limits?.max_output_tokens,
    clock,
  );
  // Local non-metered text has no charged byte budget. Use the same
  // estimate as the engine, with a separate bounded UTF-8 wire ceiling.
  // An adapter with this allowance must never accept a metered quote.
  const localText =
    connection.route.loopback &&
    connection.route.authMode === 'none' &&
    connection.credentialSource === 'none' &&
    declaredModel.local_execution === true &&
    profile.protocol === 'openai-chat' &&
    grant === undefined &&
    !catalogModel &&
    runtime.facts === undefined &&
    initial !== undefined &&
    reviewedFreePrice(initial);
  // The declared maximum can occupy the entire window. For omitted caps
  // keep room for input and send exactly the allowance used by the quote.
  const localDefault =
    localText && limits?.max_output_tokens !== undefined
      ? Math.min(
          limits.max_output_tokens,
          DEFAULT_OUTPUT_TOKENS_ESTIMATE,
          Math.max(1, Math.floor(inputLimit / 2)),
        )
      : undefined;
  const raw = buildProviderRouteAdapter(
    guarded,
    model,
    runtime.transport,
    inputLimit,
    accountOutputLimit,
    account.context,
    account.capabilities,
    runtime.facts,
    sharedWindow,
    localText ? { defaultOutput: localDefault } : undefined,
  );
  if (raw === undefined) return undefined;
  const declaredOutputLimit =
    localDefault ??
    sharedWindow?.preferred ??
    limits?.max_output_tokens ??
    (runtime.facts
      ? Math.min(DEFAULT_OUTPUT_TOKENS_ESTIMATE, account.context ?? contextLimit, contextLimit)
      : undefined);
  const deadline = Math.min(
    connection.limits?.request_timeout_ms ?? PROVIDER_ROUTE_DEADLINE_MS,
    PROVIDER_ROUTE_DEADLINE_MS,
  );
  const prepare: Parameters<typeof protectScopedProvider>[1] = (request, plan, preparingOwner) => {
    // Like a failed reservation, only a local quote can bind this refusal
    // to the current root chat. A provider error code alone is insufficient.
    const diagnostic =
      preparingOwner?.kind === 'session' &&
      !preparingOwner.reviewer &&
      preparingOwner.inlineSessionId === undefined
        ? { cause: preparingOwner }
        : {};
    const refuse = (message?: string, code?: 'route_request_limit'): never => {
      const admissionCode = () => {
        if (message === undefined) return { code: 'route_admission_limit' };
        if (code) return { code };
        return {};
      };
      throw new LlmProviderError(
        makeLlmError({
          provider,
          kind: 'bad_request',
          ...diagnostic,
          ...admissionCode(),
          message: message ?? 'Review the price and token limits for this exact provider route.',
        }),
      );
    };
    if (!readRegistry(accountCurrent)) return refuse();
    const media = request.messages.some((message) =>
      message.content.some(
        (part) =>
          part.type === 'media' || (part.type === 'tool_result' && (part.media?.length ?? 0) > 0),
      ),
    );
    const attemptRequired =
      media ||
      (runtime.facts &&
        ((request.responseFormat?.type === 'json' &&
          needsInteractiveJson(declaredModel, profile)) ||
          (request.reasoningEffort !== undefined && profile.compat.reasoning_control === 'omit') ||
          (request.toolChoice !== undefined &&
            request.toolChoice !== 'auto' &&
            profile.compat.tool_choice === 'omit'))) ||
      runtime.attemptRequired === 'all' ||
      (runtime.attemptRequired === 'tools' && (request.tools?.length ?? 0) > 0);
    // An inline ledger pays for the run. Only the node's own approved
    // deployment can supply its capabilities, including on fallback (ADR-0239).
    const workflowNode = (owner: typeof preparingOwner) =>
      runtime.facts !== undefined &&
      !media &&
      owner?.kind === 'run' &&
      owner.id.length > 0 &&
      !!owner.runNodeId &&
      Number.isSafeInteger(owner.runStartedAt) &&
      owner.chatTurn === undefined &&
      owner.reviewer === undefined &&
      owner.rootChatDeployment === undefined;
    const checkTurn = (owner: typeof preparingOwner) => {
      if (media && owner?.kind === 'run')
        refuse('Workflow catalog attempts support text only. Choose a model qualified for media.');
      if (workflowNode(owner)) return;
      if (runtime.workflowOnly && attemptRequired)
        refuse('This model needs an approved workflow agent node for this request.');
      if (owner?.chatTitle) {
        const root = owner.rootChatDeployment;
        if (
          owner.kind !== 'session' ||
          owner.inlineSessionId !== undefined ||
          owner.chatTurn ||
          owner.reviewer ||
          root?.provider !== provider ||
          root.model !== model ||
          root.route !== route ||
          root.routeKey !== connection.routeKey ||
          root.connectionId !== connectionId ||
          grant !== undefined ||
          !eligibleTitle() ||
          media ||
          !request.exactOneShot
        )
          return refuse();
        return;
      }
      if (owner?.reviewer === true) {
        const root = owner.rootChatDeployment;
        if (
          owner.kind !== 'session' ||
          owner.inlineSessionId !== undefined ||
          owner.chatTurn === true ||
          root?.provider !== provider ||
          root.model !== model ||
          root.route !== route ||
          root.routeKey !== connection.routeKey ||
          root.connectionId !== connectionId ||
          request.exactOneShot !== true ||
          (request.tools?.length ?? 0) > 0 ||
          grant !== undefined
        )
          refuse('Review requires the current chat connection and a separate tool-free request.');
        return;
      }
      if (owner?.kind !== 'session' || owner.chatTurn !== true) {
        if (attemptRequired)
          refuse(
            'This request needs an interactive chat or a workflow agent node on an approved connection.',
          );
        return;
      }
      if (owner.inlineSessionId === undefined && owner.rootChatDeployment === undefined) return;
      // The root ledger also pays for other workers and fallbacks. Only the
      // exact deployment selected in the chat inherits interactive support.
      const root = owner.rootChatDeployment;
      if (
        root?.provider === provider &&
        root.model === model &&
        root.route === route &&
        root.routeKey === connection.routeKey
      ) {
        if (root.connectionId !== connectionId)
          refuse(
            'The chat connection changed. Reconnect the chat in /models before starting this worker.',
          );
        return;
      }
      if (attemptRequired)
        refuse(
          'Use the main chat’s selected model and connection for this worker, or choose a model qualified for independent use.',
        );
    };
    if (
      preparingOwner?.chatTitle ||
      preparingOwner?.reviewer === true ||
      (media && preparingOwner?.kind === 'run')
    )
      checkTurn(preparingOwner);
    const now = clock();
    const requestedOutput = plan.effectiveCap ?? declaredOutputLimit;
    const outputLimit =
      requestedOutput === undefined
        ? undefined
        : Math.min(requestedOutput, accountOutputLimit ?? requestedOutput);
    if (
      sharedWindow &&
      outputLimit !== undefined &&
      ((limits?.max_output_tokens !== undefined &&
        requestedOutput !== undefined &&
        requestedOutput > limits.max_output_tokens) ||
        outputLimit >= sharedWindow.context ||
        estimateRequestTokens({ ...request, system: request.system ?? '' }) >
          sharedWindow.context - outputLimit)
    )
      return refuse(
        'The prompt and output allowance share one context window. Shorten the prompt or lower max_tokens.',
        'route_request_limit',
      );
    if (
      outputLimit === undefined ||
      (limits?.max_output_tokens === undefined &&
        outputLimit > Math.min(contextLimit, account.context ?? contextLimit)) ||
      request.model !== model ||
      request.outputModalities?.some((modality) => modality !== 'text') === true ||
      (media && (!runtime.facts || grant !== undefined))
    )
      return refuse();
    const current = readPrice(now);
    if ((localText || preparingOwner?.chatTitle) && (!current || !reviewedFreePrice(current)))
      return refuse();
    if (
      localText &&
      (outputLimit >= inputLimit ||
        estimateRequestTokens({ ...request, system: request.system ?? '' }) >
          inputLimit - outputLimit)
    )
      return refuse('Shorten the prompt or lower max_tokens.', 'route_request_limit');
    if (media && current !== undefined) return refuse();
    const blockedNow = (observed: number, preparedOnly: boolean) =>
      readRegistry((db) =>
        signedCatalogBlocksRoute(
          connection,
          model,
          db,
          runtime.directory,
          observed,
          preparedOnly,
          catalogProfile,
          uptimeMs,
          runtime.facts !== undefined,
        ),
      );
    if (current === undefined && unpriced && grant !== undefined) {
      if (
        request.cache?.enabled === true ||
        (request.tools?.length ?? 0) > 0 ||
        outputLimit > grant.max_output_tokens ||
        now + deadline > grant.expiresAt ||
        blockedNow(now, false)
      )
        return refuse();
      return unpricedQuote(
        connection,
        model,
        inputLimit,
        outputLimit,
        grant.expiresAt,
        deadline,
        runtime,
        clock,
        checkTurn,
        (observed) => readPrice(observed, true) !== undefined || blockedNow(observed, true),
      );
    }
    const usageFitsRoute = (usage: UsageEvidence): boolean =>
      routeUsageWithinLimits(
        { inputTokens: inputLimit, outputTokens: outputLimit, requests: 1, media: {} },
        usage.kind === 'complete'
          ? usage.usage
          : usage.kind === 'partial'
            ? usage.known
            : undefined,
      ) &&
      (usage.kind === 'complete' ||
        usage.reason === 'not_reported' ||
        usage.reason === 'missing_fields');
    const providerManagedQuote = (): ScopedSpendQuote => {
      if (
        connection.credentialSource === 'none' ||
        preparingOwner?.requiresVerifiedPricing === true ||
        policy?.creditCap !== undefined ||
        (preparingOwner?.sessionUsdMaximum ?? 0) > 0 ||
        preparingOwner?.creditCaps !== undefined ||
        blockedNow(now, false)
      )
        return refuse();
      return {
        estimate: {
          unit: 'UNPRICED',
          providerManaged: true,
          scale: 0,
          reserved: 0,
          routeKey: connection.routeKey,
          priceSha256: fingerprint([
            'provider-managed-billing',
            connection.routeKey,
            model,
            connection.approvalRevision,
          ]),
          inputLimit,
          outputLimit,
        },
        open({ owner }) {
          checkTurn(owner);
          if (
            owner?.requiresVerifiedPricing === true ||
            (owner?.sessionUsdMaximum ?? 0) > 0 ||
            owner?.creditCaps !== undefined
          )
            return refuse();
          return {
            beforeDispatch() {
              if (blockedNow(clock(), true)) refuse();
            },
            finish(outcome) {
              return {
                kind:
                  outcome.kind === 'measured'
                    ? usageFitsRoute(outcome.usage)
                      ? 'unpriced'
                      : 'uncertain'
                    : outcome.kind,
              };
            },
          };
        },
      };
    };
    // A shorthand window cannot bound a metered reservation. Use the same
    // provider-managed path for eligible uncapped requests.
    if (current !== undefined && limits?.context_tokens === undefined) {
      checkTurn(preparingOwner);
      if (
        !runtime.facts ||
        (preparingOwner?.chatTurn !== true &&
          preparingOwner?.reviewer !== true &&
          !workflowNode(preparingOwner))
      )
        return refuse();
      return providerManagedQuote();
    }
    if (current === undefined) return providerManagedQuote();
    if (request.cache?.enabled === true) return refuse();
    const viewScope = preparingOwner === undefined ? undefined : spendOwnerSha256(preparingOwner);
    const readView = () =>
      viewScope === undefined
        ? undefined
        : readRegistry((db) =>
            createRouteSpendStore(db).latestPriceView(viewScope, connection.routeKey, model),
          );
    const previousView = readView();
    const effective = selectPriceView(connection, current, previousView, preparingOwner, now);
    if (effective === undefined) {
      throw new LlmProviderError(
        makeLlmError({
          provider,
          kind: 'bad_request',
          code: 'route_price_changed',
          ...diagnostic,
          message:
            preparingOwner?.kind === 'run'
              ? 'Provider pricing changed after this run began. Review the current rate and start a new run.'
              : 'The provider rate changed during this conversation. Review the route price before sending again.',
        }),
      );
    }
    const admittedPriceSha256 = fingerprint(effective);
    const basis: RouteSpendBasis = {
      version: 1,
      provider,
      route,
      model,
      routeKey: connection.routeKey,
      approvalRevision: connection.approvalRevision,
      accountScopeSha256: accountScope(connection, effective.price.unit),
      price: effective.price,
      authority: effective.authority,
      metering: {
        cachedInputPossible: true,
        useInputPriceForCacheRead: true,
        cacheWritePossible: false,
        separateReasoningPossible: effective.price.rates.some(
          ({ meter }) => meter === 'reasoning_tokens',
        ),
        mediaOutput: [],
      },
      limits: {
        inputTokens: inputLimit,
        outputTokens: outputLimit,
        requests: 1,
        media: {},
      },
      window: { from: now, to: now + ROUTE_QUOTE_ADMISSION_WINDOW_MS + deadline },
    };
    if ((localText || preparingOwner?.chatTitle) && !nonMeteredTitleBasis(basis)) return refuse();
    const reserved = reserveRouteSpend(basis.price, basis.metering, basis.limits, basis.window);
    if (reserved === undefined) return providerManagedQuote();
    return {
      ...(reserved > 0 &&
      profile.protocol === 'openai-chat' &&
      profile.compat.stream_usage !== 'include_usage'
        ? { requireUsageResponse: true as const }
        : {}),
      estimate: {
        unit: basis.price.unit,
        scale: basis.price.scale,
        reserved,
        ...(reserved === 0 && nonMeteredTitleBasis(basis) ? { noCharge: true as const } : {}),
        routeKey: connection.routeKey,
        priceSha256: admittedPriceSha256,
        inputLimit,
        outputLimit,
      },
      open: ({ owner, invocation }) => {
        checkTurn(owner);
        if (
          (owner !== undefined && invocation === undefined) ||
          (owner === undefined ? undefined : spendOwnerSha256(owner)) !== viewScope
        )
          return refuse();
        const accountLimit = accountCreditLimit(connection, basis.price);
        const runLimit =
          basis.price.unit === 'USD' || owner?.kind !== 'run'
            ? undefined
            : owner.creditCaps?.find(
                ({ provider: creditProvider, unit, scale }) =>
                  creditProvider === provider &&
                  unit === basis.price.unit &&
                  scale === basis.price.scale,
              );
        if (
          basis.price.unit !== 'USD' &&
          (accountLimit === undefined || (owner?.kind === 'run' && runLimit === undefined))
        )
          return refuse();
        // USD is part of the parent session's cap. Native credits still retain
        // their provider/account and individual workflow scopes.
        const receiptOwner =
          basis.price.unit === 'USD' && owner?.inlineSessionId !== undefined
            ? { kind: 'session' as const, id: owner.inlineSessionId }
            : owner;
        if (owner?.chatTitle?.attemptId !== preparingOwner?.chatTitle?.attemptId) return refuse();
        const title = owner?.chatTitle
          ? titleSpendOwner(
              owner.chatTitle.attemptId,
              owner.id,
              owner.chatTitle.purpose,
              titleConnection,
            )
          : undefined;
        const invocationId = owner?.chatTitle?.attemptId ?? randomUUID();
        const startedAt = clock();
        try {
          registryWork(runtime.directory, (db) => {
            const reservation: Parameters<ReturnType<typeof createRouteSpendStore>['reserve']>[0] =
              {
                invocationId,
                ownerScopeSha256:
                  receiptOwner === undefined
                    ? runtime.ownerScopeSha256
                    : spendOwnerSha256(receiptOwner),
                ...(owner?.runNodeId === undefined ? {} : { runNodeId: owner.runNodeId }),
                ...(owner?.inlineSessionId === undefined
                  ? {}
                  : {
                      parentSessionScopeSha256: spendOwnerSha256({
                        kind: 'session',
                        id: owner.inlineSessionId,
                      }),
                    }),
                ...(invocation === undefined ? {} : { usageSha256: spendUsageSha256(invocation) }),
                ...(accountLimit === undefined ? {} : { cap: accountLimit }),
                ...(runLimit === undefined ? {} : { ownerCreditMaximum: runLimit.max_minor_units }),
                basis,
                now: startedAt,
                dispatchIntent: true,
                ...(basis.price.unit !== 'USD' ||
                owner?.sessionUsdMaximum === undefined ||
                receiptOwner?.kind !== 'session'
                  ? {}
                  : { sessionUsdCap: { id: receiptOwner.id, maximum: owner.sessionUsdMaximum } }),
                ...(viewScope === undefined
                  ? {}
                  : {
                      view: {
                        scopeSha256: viewScope,
                        routeKey: connection.routeKey,
                        sha256: admittedPriceSha256,
                        ...(previousView === undefined
                          ? {}
                          : { expectedSha256: previousView.sha256 }),
                        ...(preparingOwner?.sessionTurn === undefined
                          ? {}
                          : { sessionTurn: preparingOwner.sessionTurn }),
                      },
                    }),
              };
            if (title) title.reserve(db, reservation, invocation);
            else createRouteSpendStore(db).reserve(reservation);
          });
        } catch (error) {
          if (error instanceof RouteSpendStateError && error.reason === 'session_cap_exhausted')
            throw new LlmProviderError(
              makeLlmError({
                provider,
                kind: 'bad_request',
                code: 'route_session_usd_cap',
                // Only this local reservation has the one-shot owner object.
                cause: owner,
                message:
                  'The conversation has reached its USD allowance. Review /cost before sending again.',
              }),
            );
          if (error instanceof RouteSpendStateError && error.reason === 'cap_exhausted')
            throw new LlmProviderError(
              makeLlmError({
                provider,
                kind: 'bad_request',
                code: 'route_credit_cap',
                cause: owner,
                message:
                  'The selected provider account or workflow has used its native credit allowance.',
              }),
            );
          throw error;
        }
        return {
          beforeDispatch: () => {
            const dispatchAt = clock();
            if (dispatchAt < startedAt || dispatchAt + deadline > basis.window.to) refuse();
            const live = readPrice(dispatchAt, true);
            const admitted =
              live === undefined
                ? undefined
                : selectPriceView(connection, live, readView(), preparingOwner, dispatchAt);
            if (admitted === undefined || fingerprint(admitted) !== admittedPriceSha256) refuse();
            if (title) {
              if (
                !dispatch ||
                !admitted ||
                !reviewedFreePrice(admitted) ||
                isProviderModelRetired(declaredModel, clock())
              )
                return refuse();
              if (
                !eligibleTitle() ||
                !titleCapacity(provider, route, connection.limits?.max_concurrency, true)
              )
                return refuse();
              title.beforeDispatch(dispatch.tx, dispatch.writer);
            }
          },
          finish: (outcome) => {
            const finishedAt = clock();
            if (title) {
              const final = title.finish(
                outcome.kind === 'measured'
                  ? { ...outcome, from: startedAt, to: finishedAt }
                  : { kind: outcome.kind },
                finishedAt,
              );
              return final.status === 'settled' && final.realized === 0
                ? { kind: 'settled', amount: 0 }
                : { kind: final.status === 'released' ? 'unsent' : 'uncertain' };
            }
            const row = registryWork(runtime.directory, (db) =>
              createRouteSpendStore(db).settle(
                invocationId,
                finishedAt,
                outcome.kind === 'measured'
                  ? { ...outcome, from: startedAt, to: finishedAt }
                  : { kind: outcome.kind },
              ),
            );
            if (
              row.status === 'uncertain' &&
              outcome.kind === 'measured' &&
              outcome.usage.kind !== 'complete' &&
              usageFitsRoute(outcome.usage) &&
              row.dispatchAt !== null &&
              startedAt >= row.dispatchAt &&
              finishedAt >= startedAt &&
              finishedAt <= basis.window.to &&
              connection.credentialSource !== 'none' &&
              owner?.requiresVerifiedPricing !== true &&
              (owner?.sessionUsdMaximum ?? 0) === 0 &&
              owner?.creditCaps === undefined &&
              accountLimit === undefined
            )
              return { kind: 'unpriced' };
            return row.status === 'settled' && row.realized !== null
              ? { kind: 'settled', amount: row.realized }
              : { kind: row.status === 'released' ? 'unsent' : 'uncertain' };
          },
        };
      },
    };
  };
  // An external key replacement leaves every registry revision unchanged.
  // A new keyed adapter owns a new credential witness, first sampled after
  // DNS. A retained plan must never silently acquire that new account.
  const connectionId = randomUUID();
  const attemptBinding = JSON.stringify([
    connection.providerUuid,
    connection.lifecycleRevision,
    connection.routeKey,
    connection.definitionSha256,
    connection.draftRevision,
    connection.approvalRevision,
    connection.credentialSource,
    connection.keyBindingRevision,
    ...(connection.credentialSource === 'none' ? [] : [connectionId]),
  ]);
  // Re-resolving a reviewed, keyless route can yield a new adapter in the same
  // process. Bind the grant to its durable route identity and each send to its
  // own live connectionId. The activation carries the process identity.
  const titleConnection = fingerprint([attemptBinding, model]);
  // Even a keyless request can expose private title bytes to native HTTP
  // or stream diagnostics before response validation.
  const eligibleTitle = () =>
    !nativeHttpDiagnosticsEnabled() &&
    connection.route.loopback &&
    connection.route.authMode === 'none' &&
    connection.credentialSource === 'none' &&
    declaredModel.local_execution === true &&
    profile.protocol === 'openai-chat' &&
    grant === undefined;
  const currentAccount: ChatConnectionCheck = () => {
    try {
      connection.assertCurrent(new AbortController().signal);
      const now = clock();
      if (
        isProviderModelRetired(declaredModel, now) ||
        !readRegistry(
          (db) =>
            accountCurrent(db) &&
            !signedCatalogBlocksRoute(
              connection,
              model,
              db,
              runtime.directory,
              now,
              false,
              catalogProfile,
              uptimeMs,
              runtime.facts !== undefined,
            ),
        )
      )
        return false;
      return connection.assertAccountCurrent?.() === 'pending' ? 'pending' : true;
    } catch {
      return false;
    }
  };
  const adapter = protectScopedProvider(
    raw,
    prepare,
    () => {
      // Run after the final priced or unpriced authority read, before claiming dispatch.
      if (isProviderModelRetired(declaredModel, clock()))
        throw new ProviderRouteAdmissionError('model_retired');
    },
    attemptBinding,
    () => currentAccount() === true,
  );
  chatConnections.set(adapter, {
    id: connectionId,
    available: () => hasRouteCapacity(provider, route, connection.limits?.max_concurrency),
    current: currentAccount,
  });
  if (eligibleTitle() && supportsChatTitle(adapter, model)) {
    const review = prepareProviderRouteReview(connection.definition, route);
    if (review?.routeKey === connection.routeKey)
      titleRecipients.set(adapter, () => {
        if (
          !eligibleTitle() ||
          !titleCapacity(provider, route, connection.limits?.max_concurrency) ||
          chatConnectionCurrent(adapter)?.() !== true
        )
          return undefined;
        const current = readPrice(clock(), true);
        if (!current || !reviewedFreePrice(current)) return undefined;
        return {
          address: review.target,
          connection: titleConnection,
          connectionId,
          deployment: { provider, model, route, routeKey: connection.routeKey },
        };
      });
  }
  return adapter;
}

type EffectiveRoutePrice = Pick<RouteSpendBasis, 'price' | 'authority'>;
type CurrentRoutePrice = EffectiveRoutePrice & { readonly recordedAt: number };
type PriorPriceView = NonNullable<
  ReturnType<ReturnType<typeof createRouteSpendStore>['latestPriceView']>
>;

function scheduleShape(price: EffectiveRoutePrice['price']): EffectiveRoutePrice['price'] {
  const rates = { ...price, effectiveFrom: '1970-01-01T00:00:00Z' };
  delete rates.effectiveUntil;
  return rates;
}

function selectPriceView(
  connection: AdmittedProviderRoute,
  current: CurrentRoutePrice,
  previous: PriorPriceView | undefined,
  owner: ScopedSpendOwner | undefined,
  now: number,
): EffectiveRoutePrice | undefined {
  const { price, authority } = current;
  if (previous === undefined)
    return owner?.runStartedAt !== undefined && current.recordedAt > owner.runStartedAt
      ? undefined
      : { price, authority };
  const frozen = { price: previous.basis.price, authority: previous.basis.authority };
  if (
    fingerprint(frozen) !== previous.sha256 ||
    previous.basis.approvalRevision !== connection.approvalRevision ||
    previous.basis.accountScopeSha256 !== accountScope(connection, price.unit)
  )
    return undefined;
  if (fingerprint({ price, authority }) === previous.sha256) return frozen;

  // Compare the actual usage/time curves. The real dated window is retained in
  // the receipt and reservation checks independently enforce its validity.
  const before = scheduleShape(frozen.price);
  const candidate = scheduleShape(price);
  if (routePriceEconomicFacts(before) === routePriceEconomicFacts(candidate)) {
    const oldExpiry = frozen.price.effectiveUntil;
    if (
      oldExpiry !== undefined &&
      Date.parse(oldExpiry) < now + ROUTE_QUOTE_ADMISSION_WINDOW_MS + PROVIDER_ROUTE_DEADLINE_MS
    )
      return { price, authority };
    return frozen;
  }
  const compare = (next: typeof candidate, prior: typeof before) =>
    admitCatalogRoutePrice({
      candidate: next,
      previous: prior,
      reference: [],
      now,
      firstSeenAt: now,
      meteredBuiltIn: false,
      bootstrapQualified: false,
    }).kind === 'applied';
  if (compare(before, candidate)) return frozen;
  const laterTurn =
    owner?.kind === 'session' &&
    owner.sessionTurn !== undefined &&
    (previous.sessionTurn === null || owner.sessionTurn > previous.sessionTurn);
  return laterTurn && compare(candidate, before) ? { price, authority } : undefined;
}

function pricingScope(
  connection: RoutePricingFacts,
  db: Db | TxDb,
  directory: string,
  now: number,
  signal: AbortSignal,
  preparedOnly: boolean,
  profile: CatalogChannelProfile | undefined,
  uptimeMs: (() => number) | null,
) {
  return catalogRouteScope(
    db,
    connection.route.provider,
    connection.route.route,
    connection.origin === undefined
      ? undefined
      : { origin: connection.origin, definition: connection.definition },
    () => installedCatalogAuthority(db, directory, now, signal, preparedOnly, profile, uptimeMs),
  );
}

function blocksCatalogDependentRoute(
  connection: RoutePricingFacts,
  model: string,
  scope: ReturnType<typeof pricingScope>,
  now: number,
  interactive?: boolean,
): boolean {
  if (scope.kind === 'private') return false;
  const { authority } = scope;
  if (
    scope.kind !== 'current' ||
    isWithdrawn(authority, connection.route.provider, connection.route.route, model)
  )
    return true;
  const { provider, route } = connection.route;
  const bundled = bundledProviderSetup(provider);
  const published =
    authority === undefined || authority.useBundledSetup
      ? bundled
      : authority.selected?.providerDefinitions.find(({ id }) => id === provider);
  const dependent =
    connection.catalogManaged === true ||
    bundled !== undefined ||
    published !== undefined ||
    authority?.active?.providerDefinitions.some(({ id }) => id === provider) === true ||
    authority?.hasRetainedRoute(
      connection.routeKey,
      catalogDeploymentId(provider, route, model),
    ) === true;
  if (authority?.executionBlocked === true && (authority.unknownProviderScope || dependent))
    return true;
  // A retained adapter using the local capability overlay must still match
  // the verified packaged definition, even for a tool-free request.
  if (interactive && !packagedChat(published)) return true;
  // A probe has separately bounded spending and can collect missing conformance.
  // New sends through an already resolved adapter still need current qualification.
  return (
    connection.operation === 'generate' &&
    dependent &&
    !permitsCatalogDeployment(
      published,
      connection.definition,
      route,
      model,
      now,
      // Pricing also projects Home choices without creating an adapter.
      // Execution always supplies its own explicit qualification scope.
      interactive ??
        (connection.catalogManaged === true &&
          connection.credentialSource === 'keychain' &&
          connection.policyAuthority === undefined &&
          packagedChat(published)),
    )
  );
}

function signedCatalogBlocksRoute(
  connection: AdmittedProviderRoute,
  model: string,
  db: Db | TxDb,
  directory: string,
  now: number,
  preparedOnly = false,
  profile = catalogChannelProfile('stable'),
  uptimeMs: (() => number) | null = catalogUptimeMs,
  interactive = false,
): boolean {
  const authority = pricingScope(
    connection,
    db,
    directory,
    now,
    new AbortController().signal,
    preparedOnly,
    profile,
    uptimeMs,
  );
  return blocksCatalogDependentRoute(connection, model, authority, now, interactive);
}

function effectiveRoutePrice(
  connection: AdmittedProviderRoute,
  model: string,
  db: Db,
  directory: string,
  now: number,
  signal: AbortSignal = new AbortController().signal,
  preparedOnly = false,
  profile = catalogChannelProfile('stable'),
  uptimeMs: (() => number) | null = catalogUptimeMs,
): CurrentRoutePrice | undefined {
  const trust = pricingScope(
    connection,
    db,
    directory,
    now,
    signal,
    preparedOnly,
    profile,
    uptimeMs,
  );
  return resolveCurrentRoutePrice(connection, model, db, now, trust);
}

function resolveCurrentRoutePrice(
  connection: RoutePricingFacts,
  model: string,
  db: Db,
  now: number,
  scope: ReturnType<typeof pricingScope>,
  override?: ReturnType<ReturnType<typeof createRoutePriceOverrideStore>['routeReader']>,
): CurrentRoutePrice | undefined {
  const { provider, route } = connection.route;
  const deployment = catalogDeploymentId(provider, route, model);
  if (blocksCatalogDependentRoute(connection, model, scope, now)) return undefined;
  const trust = scope.authority;
  if (
    connection.credentialSource === 'environment' ||
    resolveProviderProfile(connection.definition, route, model)?.compat.usage_layout === 'evren'
  )
    return undefined;
  const approved =
    override === undefined
      ? createRoutePriceOverrideStore(db).latest(approvedPriceScope(connection, model))
      : override(model);
  const active =
    trust?.selected?.hasRoute(connection.routeKey, deployment) === true ? trust.active : undefined;
  const signed =
    active === undefined || now - active.admittedAt > STRICT_CATALOG_AGE_MS
      ? undefined
      : createSignedCatalogStore(db).price(
          active.manifest.channel,
          deployment,
          connection.routeKey,
          now,
        );
  if (approved?.status === 'review_required') return undefined;
  const ordinary = approved?.status === 'present' ? approved.value : signed?.price;
  const price = ordinary ?? nonMeteredPrice(connection, model);
  if (
    price === undefined ||
    !supportedTextRate(connection, price) ||
    !routePriceCoversWindow(price, { from: now, to: now })
  )
    return undefined;
  if (approved?.status === 'present')
    return {
      price,
      recordedAt: approved.createdAt,
      authority: { kind: 'operator', revisionSha256: approved.sha256 },
    };
  if (ordinary === undefined)
    return {
      price,
      recordedAt: 0,
      authority: {
        kind: 'operator',
        revisionSha256: fingerprint([
          'non-metered-route',
          connection.definitionSha256,
          connection.approvalRevision,
          connection.policyAuthority?.policySha256 ?? null,
        ]),
      },
    };
  if (
    active === undefined ||
    signed?.manifestSha256 !== active.manifest.manifestSha256 ||
    !active.hasCandidate(connection.routeKey, deployment, signed.candidateSha256) ||
    (signed.kind === 'review' && signed.enforceable !== true)
  )
    return undefined;
  const { channel, epoch, sequence, manifestSha256 } = active.manifest;
  return {
    price,
    recordedAt: active.admittedAt,
    authority: { kind: 'catalog', generation: { channel, epoch, sequence }, manifestSha256 },
  };
}

/** Both sides of a dry run use the same catalog, clock and reviewed route. */
export function previewRouteRates(
  connection: AdmittedProviderRoute,
  model: string,
  db: Db,
  directory: string,
  now: number,
  proposed: RoutePriceRecord | null,
): { before: RoutePriceRecord | null; after: RoutePriceRecord | null } {
  const trust = pricingScope(
    connection,
    db,
    directory,
    now,
    new AbortController().signal,
    false,
    catalogChannelProfile('stable'),
    catalogUptimeMs,
  );
  const before = resolveCurrentRoutePrice(connection, model, db, now, trust);
  const after = resolveCurrentRoutePrice(connection, model, db, now, trust, () =>
    proposed === null
      ? undefined
      : {
          status: 'present',
          value: proposed,
          revision: 0,
          createdAt: now,
          sha256: fingerprint(proposed),
        },
  );
  return { before: before?.price ?? null, after: after?.price ?? null };
}

export interface ReviewedModelPrice {
  readonly schedule?: Pick<RoutePriceRecord, 'unit' | 'rates' | 'contextTiers' | 'timeRules'>;
  /** Exclusive local cache boundary, even when the current answer is unpriced. */
  readonly recheckAt?: number;
  readonly rateRevision?: string;
  readonly selectable: boolean;
  readonly label: string;
  readonly kind: 'no-charge' | 'metered' | 'unpriced';
  readonly effectiveFrom?: string;
  readonly source?: 'operator' | 'catalog' | 'organization';
  readonly unit?: string;
}

/** Current chat financial limits are denominated in USD. */
export function qualifiesForUsdChatCap(price: ReviewedModelPrice | undefined): boolean {
  return price?.selectable === true && price.kind !== 'unpriced' && price.unit === 'USD';
}

/** One local trust snapshot for a route's model list. Dispatch also checks the newest state. */
export function reviewedModelRateReader(
  connection: RoutePricingFacts,
  db: Db,
  directory: string,
  now: number,
): (model: string) => ReviewedModelPrice {
  const trust = pricingScope(
    connection,
    db,
    directory,
    now,
    new AbortController().signal,
    false,
    catalogChannelProfile('stable'),
    catalogUptimeMs,
  );
  const overrides = createRoutePriceOverrideStore(db).routeReader(routePriceScope(connection));
  const declaredModels = new Map(
    connection.definition.models
      ?.filter(
        (entry) =>
          (entry.route ?? 'default') === connection.route.route &&
          !isProviderModelRetired(entry, now),
      )
      .map((entry) => [entry.id, entry] as const),
  );
  const declared =
    connection.route.route === 'default'
      ? connection.definition
      : connection.definition.routes?.find(({ id }) => id === connection.route.route);
  const horizon =
    ROUTE_QUOTE_ADMISSION_WINDOW_MS +
    Math.min(
      declared?.limits?.request_timeout_ms ?? PROVIDER_ROUTE_DEADLINE_MS,
      PROVIDER_ROUTE_DEADLINE_MS,
    );
  return (model) => {
    const override = overrides(model);
    const current = resolveCurrentRoutePrice(connection, model, db, now, trust, () => override);
    const dated = override?.status === 'present' ? override.value : current?.price;
    // Reservation covers both admission and the request deadline. The end of a
    // tariff is exclusive, so eligibility changes before the calendar expiry.
    const boundary =
      dated === undefined
        ? undefined
        : now < Date.parse(dated.effectiveFrom)
          ? Date.parse(dated.effectiveFrom)
          : dated.effectiveUntil === undefined
            ? undefined
            : Date.parse(dated.effectiveUntil) - horizon;
    const timing = boundary !== undefined && boundary > now ? { recheckAt: boundary } : {};
    const missingContext = declaredModels.get(model)?.limits?.context_tokens === undefined;
    if (
      current !== undefined &&
      !missingContext &&
      routePriceCoversWindow(current.price, { from: now, to: now + horizon })
    ) {
      const { price } = current;
      if (
        current.recordedAt === 0 &&
        nonMeteredPrice(connection, model) !== undefined &&
        price.rates.every(({ amount }) => !/[1-9]/u.test(amount))
      )
        return {
          selectable: true,
          kind: 'no-charge',
          label: 'No usage charge',
          source: 'operator',
          unit: 'USD',
        };
      const input = price.rates.find(({ meter }) => meter === 'input_tokens');
      const output = price.rates.find(({ meter }) => meter === 'output_tokens');
      const source = current.authority.kind;
      const note =
        source === 'catalog'
          ? 'signed catalog'
          : source === 'organization'
            ? 'organization rate'
            : 'operator rate';
      const label =
        input?.per === 1_000_000 && output?.per === 1_000_000
          ? `${input.amount} / ${output.amount} ${price.unit} per 1M${price.contextTiers.length > 0 ? ' base' : ''} · ${note}`
          : `${price.unit} schedule · ${note}`;
      return {
        selectable: true,
        kind: 'metered',
        ...timing,
        rateRevision: fingerprint(price),
        schedule: {
          unit: price.unit,
          rates: price.rates,
          contextTiers: price.contextTiers,
          ...(price.timeRules?.length ? { timeRules: price.timeRules } : {}),
        },
        label,
        effectiveFrom: price.effectiveFrom,
        source,
        unit: price.unit,
      };
    }
    const legacy = connection.policyAuthority?.unpricedGrant?.model === model;
    const allowed =
      declaredModels.has(model) &&
      (legacy || connection.credentialSource !== 'none') &&
      connection.policyAuthority?.creditCap === undefined &&
      !blocksCatalogDependentRoute(connection, model, trust, now);
    return {
      ...timing,
      selectable: allowed,
      kind: 'unpriced',
      label: allowed
        ? legacy
          ? 'One request approved without a rate'
          : missingContext && current
            ? 'Context size unverified · Provider billing applies'
            : 'Cost unverified · Provider billing applies'
        : connection.policyAuthority?.creditCap !== undefined
          ? 'Your credit cap requires a verified rate'
          : connection.credentialSource === 'none'
            ? 'Review billing for this keyless connection'
            : 'Check this model and its approved route',
    };
  };
}

function unpricedQuote(
  connection: AdmittedProviderRoute,
  model: string,
  inputLimit: number,
  outputLimit: number,
  expiresAt: number,
  deadline: number,
  runtime: RuntimeSpending,
  clock: () => number,
  checkTurn: (owner: ScopedSpendOwner | undefined) => void,
  hasChanged: (observed: number) => boolean,
): ScopedSpendQuote {
  const { provider, route } = connection.route;
  const grantSha256 = fingerprint([
    'one-unpriced-provider-invocation-v1',
    connection.providerUuid,
    connection.routeKey,
    model,
    expiresAt,
  ]);
  function refusal() {
    return new LlmProviderError(
      makeLlmError({
        provider,
        kind: 'bad_request',
        code: 'unpriced_grant_unavailable',
        message: 'Review or renew the one-use, unpriced grant for this provider model.',
      }),
    );
  }
  return {
    estimate: {
      unit: 'UNPRICED',
      scale: 0,
      reserved: 0,
      routeKey: connection.routeKey,
      priceSha256: grantSha256,
      inputLimit,
      outputLimit,
    },
    open({ owner }) {
      checkTurn(owner);
      const invocationId = randomUUID();
      const claimedAt = clock();
      const claimed = registryWork(runtime.directory, (db) =>
        createRouteUnpricedStore(db).claim({
          grantSha256,
          invocationId,
          routeKey: connection.routeKey,
          provider,
          route,
          model,
          expiresAt,
          claimedAt,
          ownerScopeSha256: owner === undefined ? null : spendOwnerSha256(owner),
          parentSessionScopeSha256:
            owner?.inlineSessionId === undefined
              ? null
              : spendOwnerSha256({ kind: 'session', id: owner.inlineSessionId }),
          runNodeId: owner?.runNodeId ?? null,
          maxInputTokens: inputLimit,
          maxOutputTokens: outputLimit,
        }),
      );
      if (!claimed) throw refusal();
      return {
        beforeDispatch() {
          const observed = clock();
          if (observed < claimedAt || observed + deadline > expiresAt || hasChanged(observed))
            throw refusal();
        },
        finish(outcome) {
          const terminal = outcome.kind === 'unsent' ? 'released' : 'uncertain';
          const recorded = registryWork(runtime.directory, (db) =>
            createRouteUnpricedStore(db).close(grantSha256, invocationId, terminal),
          );
          if (!recorded) return { kind: 'uncertain' };
          return { kind: outcome.kind === 'measured' ? 'unpriced' : outcome.kind };
        },
      };
    },
  };
}

function accountScope(connection: AdmittedProviderRoute, unit: string): string {
  return unit === 'USD'
    ? fingerprint([
        'route-account-v1',
        connection.providerUuid,
        connection.routeKey,
        connection.keyBindingRevision ?? 0,
      ])
    : fingerprint(['native-credit-account-v1', connection.providerUuid]);
}

function accountCreditLimit(connection: RoutePricingFacts, price: EffectiveRoutePrice['price']) {
  const cap = connection.policyAuthority?.creditCap;
  return price.unit !== 'USD' &&
    cap?.provider === connection.route.provider &&
    cap.unit === price.unit &&
    cap.scale === price.scale
    ? { unit: cap.unit, scale: cap.scale, maximum: cap.max_minor_units }
    : undefined;
}

function nonMeteredPrice(
  connection: RoutePricingFacts,
  model: string,
): EffectiveRoutePrice['price'] | undefined {
  const className = connection.definition.billing?.class;
  const local =
    connection.route.loopback &&
    connection.credentialSource === 'none' &&
    connection.definition.models?.some(
      (entry) =>
        entry.id === model &&
        (entry.route ?? 'default') === connection.route.route &&
        entry.local_execution === true,
    ) === true;
  const approvedPlan =
    (className === 'free' || className === 'plan') &&
    connection.policyAuthority?.nonMeteredBilling === className;
  if (!local && !approvedPlan) return undefined;
  return {
    provider: connection.route.provider,
    route: connection.route.route,
    model,
    unit: 'USD',
    scale: 8,
    effectiveFrom: '1970-01-01T00:00:00Z',
    rates: [
      { meter: 'input_tokens', amount: '0', per: 1_000_000, quantityUnit: 'tokens' },
      { meter: 'output_tokens', amount: '0', per: 1_000_000, quantityUnit: 'tokens' },
    ],
    contextTiers: [],
    evidenceRef: NON_METERED_ROUTE_EVIDENCE,
  };
}

function supportedTextRate(
  connection: RoutePricingFacts,
  price: EffectiveRoutePrice['price'],
): boolean {
  if (
    !routeRateUnitMatches(connection, price) ||
    price.rates.some(({ meter }) => meter === 'cache_write_tokens') ||
    !price.rates.some(({ meter }) => meter === 'input_tokens') ||
    !price.rates.some(({ meter }) => meter === 'output_tokens')
  )
    return false;
  if (price.unit !== 'USD') return accountCreditLimit(connection, price) !== undefined;
  return (
    price.rates.some(({ amount }) => /[1-9]/u.test(amount)) ||
    nonMeteredPrice(connection, price.model) !== undefined
  );
}

/** One separately approved, recorded text probe in the route's qualified billing unit. */
export async function authorizeProviderProbeSpend(
  connection: AdmittedProviderRoute,
  request: ProbeSpend,
  db: Db,
  directory: string,
  clock: () => number = Date.now,
  disclosed?: { readonly unresolved: string | null },
): Promise<ProbeSpendLease | ProbeSpendRefusal | false> {
  const { provider, route } = connection.route;
  const profile = resolveProviderProfile(connection.definition, route, request.model);
  if (
    profile === undefined ||
    profile.compat.usage_layout === 'evren' ||
    request.providerUuid !== connection.providerUuid ||
    request.routeKey !== connection.routeKey ||
    request.approvalRevision !== connection.approvalRevision
  )
    return false;
  const now = clock();
  await Promise.resolve();
  const effective = effectiveRoutePrice(
    connection,
    request.model,
    db,
    directory,
    now,
    request.signal,
  );
  if (effective === undefined) return { reason: 'price_admission_unavailable' };
  request.signal.throwIfAborted();
  connection.assertCurrent(request.signal);
  const basis: RouteSpendBasis = {
    price: effective.price,
    authority: effective.authority,
    version: 1,
    provider,
    route,
    model: request.model,
    routeKey: connection.routeKey,
    approvalRevision: connection.approvalRevision,
    accountScopeSha256: accountScope(connection, effective.price.unit),
    metering: {
      cachedInputPossible: true,
      useInputPriceForCacheRead: true,
      cacheWritePossible: false,
      separateReasoningPossible: effective.price.rates.some(
        ({ meter }) => meter === 'reasoning_tokens',
      ),
      mediaOutput: [],
    },
    limits: {
      inputTokens: request.maxInputTokens,
      outputTokens: request.maxOutputTokens,
      requests: request.maxRequests,
      media: {},
    },
    window: { from: now, to: now + PROBE_BILLING_WINDOW_MS },
  };
  const invocationId = randomUUID();
  const store = createModelDiagnosticStore(db);
  const accountLimit = accountCreditLimit(connection, effective.price);
  let receipt: ReturnType<typeof store.begin>;
  try {
    receipt = store.begin(
      {
        id: invocationId,
        operation: 'probe',
        provider,
        model: request.model,
        routeKey: connection.routeKey,
        bindingRevision: connection.keyBindingRevision ?? 0,
        startedAt: clock(),
        billing: 'priced',
        basis,
        ...(accountLimit === undefined ? {} : { cap: accountLimit }),
      },
      disclosed,
    );
  } catch (cause) {
    if (cause instanceof RouteSpendStateError && cause.reason === 'incomplete_price') return false;
    if (cause instanceof RouteSpendStateError && cause.reason === 'cap_exhausted')
      return { reason: 'price_admission_refused' };
    throw cause;
  }
  let entered = false;
  return {
    markDispatch: () => {
      request.signal.throwIfAborted();
      if (entered) throw new RouteSpendStateError('already_dispatched');
      entered = true;
    },
    assertCurrent: () => {
      request.signal.throwIfAborted();
      const at = clock();
      if (!entered || at < receipt.startedAt || at >= basis.window.to)
        throw new RouteSpendStateError('clock_changed');
      const current = effectiveRoutePrice(
        connection,
        request.model,
        db,
        directory,
        at,
        request.signal,
        true,
      );
      if (current === undefined || fingerprint(current) !== fingerprint(effective))
        throw new RouteSpendStateError('invalid_basis');
    },
    finish: (outcome) => {
      const row = store.finish(
        receipt,
        clock(),
        outcome.kind === 'unsent'
          ? { kind: 'unsent' }
          : outcome.kind === 'measured' && entered
            ? { kind: 'complete', usage: outcome.usage }
            : {
                kind: 'unknown',
                usage: outcome.usage ?? { kind: 'missing', reason: 'interrupted' },
              },
      );
      return row.attempt?.status === 'settled'
        ? 'settled'
        : row.attempt?.status === 'released'
          ? 'unsent'
          : 'uncertain';
    },
  };
}
