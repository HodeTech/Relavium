import { routeInputLimit } from '@relavium/llm/scoped-spending';
import { incident } from '../diagnostics/source.js';
import {
  DEFAULT_OUTPUT_TOKENS_ESTIMATE,
  acceptedTiers,
  restrictModelByAccount,
  LlmProviderError,
  makeLlmError,
  createProfiledProvider,
  openAiWireValue,
  wireValueFor,
  type CapabilityFlags,
  type LlmProvider,
  type LlmInvocationOptions,
  type LlmRequest,
  type UsageEvidence,
  type ReasoningControls,
} from '@relavium/llm';
import { openDeadline, REASONING_EFFORTS, type ReasoningEffort } from '@relavium/shared';
import {
  resolveProviderProfile,
  type EffectiveProviderProfile,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import type { EgressDeps } from '@relavium/db';

import { ProviderRequestLimitError } from '../engine/validated-fetch.js';
import { ProviderRouteAdmissionError, type AdmittedProviderRoute } from './approved-route.js';
import { isProviderModelRetired } from './model-lifecycle.js';
import {
  createProviderRouteTransport,
  MAX_ROUTE_REQUEST_BYTES,
  ProviderRouteCapacityError,
} from './route-transport.js';
import { prepareProviderRouteReview } from './route-preview.js';

import type { CatalogFeatures } from '../engine/signed-catalog/setup-proposals.js';
import { fitsSharedWindow, type SharedOutputWindow } from './shared-output-window.js';
import { chatControls } from './catalog-chat-controls.js';

type DeclaredModel = NonNullable<ProviderDefinitionV1['models']>[number];

function qualifiedEfforts(
  model: DeclaredModel,
  settings: EffectiveProviderProfile['compat'],
  facts?: CatalogFeatures,
): Readonly<Partial<Record<ReasoningEffort, string>>> {
  if (
    settings.reasoning_control === 'evren-thinking' &&
    facts?.provider === 'evren' &&
    facts.id === model.id &&
    facts.route === (model.route ?? 'default') &&
    facts.toggle &&
    model.capabilities?.reasoning === true
  ) {
    // The gateway forwards these requests, mapping aliases itself. It publishes no closed list.
    return facts.effortForwarded
      ? { off: 'disabled', low: 'low', medium: 'medium', high: 'high', max: 'max' }
      : { off: 'disabled', medium: 'enabled' };
  }
  const reasoning = model.reasoning;
  if (reasoning === undefined || model.capabilities?.reasoning !== true) return {};
  const controls: ReasoningControls = {
    ...(reasoning.effortValues === undefined ? {} : { effortValues: reasoning.effortValues }),
    ...(reasoning.toggle === undefined ? {} : { toggle: reasoning.toggle }),
  };
  const result: Partial<Record<ReasoningEffort, string>> = {};
  if (
    settings.reasoning_control === 'openai-effort' ||
    settings.reasoning_control === 'evren-thinking'
  ) {
    if (facts?.provider === 'tencent-tokenhub' && controls.effortValues?.includes('no_think'))
      result.off = 'no_think';
    for (const tier of acceptedTiers('openai', controls))
      result[tier] = openAiWireValue(tier, controls);
  }
  if (settings.reasoning_control === 'deepseek-thinking') {
    for (const tier of acceptedTiers('deepseek', controls)) {
      const wire =
        tier === 'off'
          ? controls.toggle === true
            ? 'disabled'
            : 'none'
          : wireValueFor('deepseek', tier, controls);
      if (wire !== undefined) result[tier] = wire;
    }
  }
  return Object.freeze(result);
}

export function reviewedModelEffortTiers(
  model: DeclaredModel,
  profile: EffectiveProviderProfile,
  facts?: CatalogFeatures,
): readonly ReasoningEffort[] {
  const effective = chatControls(model, profile, facts);
  const options = qualifiedEfforts(effective.model, effective.profile.compat, facts);
  return REASONING_EFFORTS.filter(
    (tier) => options[tier] !== undefined && (tier !== 'medium' || options.medium !== options.high),
  );
}

function qualifiedCapabilities(
  model: DeclaredModel,
  profile: EffectiveProviderProfile,
  textOnly: boolean,
  facts?: CatalogFeatures,
): CapabilityFlags {
  const declared = model.capabilities;
  const chat = !textOnly && profile.protocol === 'openai-chat';
  const vision = chat && declared?.vision === true;
  const tools = declared?.tools === true;
  return {
    tools,
    streaming: declared?.streaming === true,
    parallelToolCalls:
      tools && declared?.parallel_tools === true && profile.compat.parallel_tools === 'boolean',
    vision,
    promptCache: declared?.prompt_cache === true && profile.compat.prompt_cache !== 'omit',
    reasoning: declared?.reasoning === true,
    media: {
      input: {
        image: vision,
        audio: chat && declared?.audio_input === true,
        video: vision && facts?.provider === 'evren' && facts.videoInput === true,
        document: false,
      },
      outputCombinations: [],
    },
  };
}

/** Bind the exact declared model to its host-owned protocol and fixed operation. */
export function buildProviderRouteAdapter(
  connection: AdmittedProviderRoute,
  model: string,
  deps?: EgressDeps,
  maxInputTokens?: number,
  accountOutputLimit?: number,
  accountContextLimit?: number,
  accountCapabilities?: DeclaredModel['capabilities'],
  facts?: CatalogFeatures,
  sharedWindow?: SharedOutputWindow,
  localText?: { readonly defaultOutput: number | undefined },
): LlmProvider | undefined {
  if (connection.operation !== 'generate') return undefined;
  if (maxInputTokens === undefined) return buildRouteAdapter(connection, model, deps, {});
  return buildRouteAdapter(connection, model, deps, {
    maxRequestBytes:
      localText !== undefined
        ? Math.min(MAX_ROUTE_REQUEST_BYTES, maxInputTokens * 4)
        : maxInputTokens,
    ...(sharedWindow === undefined ? {} : { sharedWindow }),
    ...(facts === undefined ? {} : { facts }),
    ...(localText === undefined ? {} : { localText }),
    reportedInputLimit: maxInputTokens,
    ...(accountOutputLimit === undefined ? {} : { accountOutputLimit }),
    ...(accountContextLimit === undefined ? {} : { accountContextLimit }),
    ...(accountCapabilities === undefined ? {} : { accountCapabilities }),
  });
}

function buildRouteAdapter(
  connection: AdmittedProviderRoute,
  model: string,
  deps?: EgressDeps,
  {
    maxRequestBytes,
    reportedInputLimit,
    localText,
    accountOutputLimit,
    accountContextLimit,
    accountCapabilities,
    facts,
    sharedWindow,
  }: {
    readonly sharedWindow?: SharedOutputWindow;
    readonly facts?: CatalogFeatures;
    readonly maxRequestBytes?: number;
    readonly reportedInputLimit?: number;
    readonly localText?: { readonly defaultOutput: number | undefined };
    readonly accountOutputLimit?: number;
    readonly accountContextLimit?: number;
    readonly accountCapabilities?: DeclaredModel['capabilities'];
  } = {},
): LlmProvider | undefined {
  const { route, definition, limits } = connection;
  const original = resolveProviderProfile(definition, route.route, model);
  const declared = definition.models?.find(
    (item) => item.id === model && (item.route ?? 'default') === route.route,
  );
  if (!declared || !original || (facts && facts.provider !== route.provider)) return undefined;
  const { model: adjusted, profile } = chatControls(declared, original, facts);
  const entry = restrictModelByAccount(adjusted, accountCapabilities);
  const review = prepareProviderRouteReview(definition, route.route);
  if (
    entry.kind !== 'chat' ||
    isProviderModelRetired(entry, Date.now()) ||
    review?.routeKey !== connection.routeKey
  )
    return undefined;
  const path =
    profile.protocol === 'openai-responses'
      ? '/responses'
      : profile.protocol === 'openai-chat'
        ? '/chat/completions'
        : undefined;
  if (path === undefined) return undefined;
  const assertEligible = () => {
    if (isProviderModelRetired(entry, Date.now()))
      throw new ProviderRouteAdmissionError('model_retired');
  };
  const transport = createProviderRouteTransport(
    {
      route,
      operations: [{ method: 'POST', path }],
      waitForCapacity: maxRequestBytes !== undefined,
      assertCurrent: (signal) => {
        assertEligible();
        connection.assertCurrent(signal);
      },
      startConnection: (signal, start) =>
        connection.startConnection(signal, () => {
          assertEligible();
          return start();
        }),
      ...(connection.intranetAddresses === undefined
        ? {}
        : { intranetAddresses: connection.intranetAddresses }),
      ...(connection.readCredential === undefined
        ? {}
        : { readCredential: connection.readCredential }),
      limits: {
        ...(maxRequestBytes === undefined ? {} : { maxRequestBytes }),
        ...(limits?.max_concurrency === undefined
          ? {}
          : { maxConcurrency: limits.max_concurrency }),
        ...(limits?.request_timeout_ms === undefined
          ? {}
          : { deadlineMs: limits.request_timeout_ms }),
        ...(limits?.stream_idle_ms === undefined ? {} : { idleMs: limits.stream_idle_ms }),
        ...(limits?.max_response_bytes === undefined
          ? {}
          : { maxBytes: limits.max_response_bytes }),
      },
    },
    deps,
  );
  // Both routes share a token window. Only the catalog deployment uses
  // the tighter serialized-body rule in fitsSharedWindow below.
  const sharedContextLimit = sharedWindow?.context ?? (localText ? reportedInputLimit : undefined);
  const defaultOutput = localText?.defaultOutput ?? sharedWindow?.preferred;
  return createProfiledProvider({
    id: route.provider,
    model,
    baseUrl: review.target,
    profile,
    fetchChecksBeforeDispatch: true,
    ...(route.authMode === 'none' ? { credentialMode: 'none' as const } : {}),
    support: qualifiedCapabilities(entry, profile, maxRequestBytes !== undefined && !facts, facts),
    ...(entry.capabilities?.parallel_tools === false ? { singleToolCallOnly: true as const } : {}),
    structuredOutput: entry.capabilities?.structured_output === true,
    ...(facts?.provider === 'openrouter' && facts.id === model && facts.route === route.route
      ? { nestedReasoningEffort: true as const }
      : {}),
    effortValues: qualifiedEfforts(entry, profile.compat, facts),
    ...(entry.limits?.context_tokens === undefined
      ? {}
      : {
          contextLimit: Math.min(
            entry.limits.context_tokens,
            accountContextLimit ?? entry.limits.context_tokens,
          ),
        }),
    ...(entry.limits?.max_output_tokens === undefined
      ? facts && reportedInputLimit !== undefined
        ? { defaultChatOutput: Math.min(DEFAULT_OUTPUT_TOKENS_ESTIMATE, reportedInputLimit) }
        : {}
      : { outputLimit: entry.limits.max_output_tokens }),
    ...(sharedContextLimit === undefined ? {} : { sharedContextLimit }),
    ...(defaultOutput === undefined ? {} : { defaultChatOutput: defaultOutput }),
    ...(reportedInputLimit === undefined ? {} : { reportedInputLimit }),
    ...(accountOutputLimit === undefined ? {} : { accountOutputLimit }),
    async fetch(...args) {
      const limit = (message: string) => routeInputLimit(route.provider, message);
      if (sharedWindow && !fitsSharedWindow(sharedWindow, args[1]?.body))
        throw limit(
          'The prompt and output allowance share one context window. Shorten the prompt or lower max_tokens.',
        );
      try {
        return await transport(...args);
      } catch (error) {
        if (error instanceof ProviderRequestLimitError)
          throw limit(
            'This request exceeds the approved route input limit. Shorten the prompt or choose a model with a larger reviewed limit.',
          );
        const admissionMessage = (
          failure: ProviderRouteCapacityError | ProviderRouteAdmissionError,
        ) => {
          if (failure instanceof ProviderRouteCapacityError)
            return 'The route is busy. Wait for capacity before trying again.';
          if (failure.reason === 'model_retired')
            return 'Choose another model. This model has retired on the approved route.';
          return 'Review the current provider route, credential and policy before retrying.';
        };
        if (
          error instanceof ProviderRouteAdmissionError ||
          error instanceof ProviderRouteCapacityError
        )
          throw new LlmProviderError(
            makeLlmError({
              provider: route.provider,
              kind: 'bad_request',
              code: error instanceof ProviderRouteAdmissionError ? error.reason : 'route_busy',
              message: admissionMessage(error),
            }),
          );
        throw error;
      }
    },
  });
}

const PROBE_DEADLINE_MS = 30_000;
const PROBE_PROMPT = 'Reply with the word ready.';
const PROBE_MAX_OUTPUT_TOKENS = 128;
const PROBE_MAX_INPUT_TOKENS = 256;

export type ProviderTextProbe =
  | { readonly status: 'unsupported' | 'skipped_budget' | 'fail'; readonly reason: string }
  | { readonly status: 'pass'; readonly elapsedMs: number; readonly usage: UsageEvidence };

export interface ProbeSpend {
  readonly providerUuid: string;
  readonly routeKey: string;
  readonly approvalRevision: number;
  readonly model: string;
  readonly maxRequests: 1;
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
  readonly signal: AbortSignal;
}

export interface ProbeSpendLease {
  readonly markDispatch: () => void;
  readonly assertCurrent: () => void;
  readonly finish: (
    outcome:
      | { readonly kind: 'unsent'; readonly usage?: never }
      | { readonly kind: 'uncertain'; readonly usage?: UsageEvidence }
      | { readonly kind: 'measured'; readonly usage: UsageEvidence },
  ) => 'settled' | 'uncertain' | 'unsent';
}

export interface ProbeSpendRefusal {
  readonly reason:
    | 'price_admission_unavailable'
    | 'price_admission_refused'
    | 'diagnostic_cap_unavailable';
}

interface ProbeOptions {
  readonly signal?: AbortSignal;
  readonly work?: LlmInvocationOptions;
  /** Trusted local spending admission, with the current route, quantity caps and deadline. */
  readonly authorize?: (
    attempt: ProbeSpend,
  ) => Promise<false | ProbeSpendLease | ProbeSpendRefusal>;
  readonly transport?: EgressDeps;
}

/** A regular probe can issue one fixed synthetic request, only after independent spending admission. */
export async function runProviderTextProbe(
  connection: AdmittedProviderRoute,
  model: string,
  options: ProbeOptions = {},
): Promise<ProviderTextProbe> {
  const result = await runProbe(connection, model, options);
  if (result.status === 'fail' && result.reason !== 'cancelled') {
    const resolveSite = () => {
      if (result.reason === 'accounting_unconfirmed') return 'usage_unknown';
      if (result.reason === 'unexpected_response') return 'provider_protocol';
      if (result.reason === 'outcome_unknown') return 'delivery_unknown';
      if (result.reason === 'deadline') return 'provider_timeout';
      if (result.reason === 'spend_admission_failed') return 'provider_preparation';
      return 'provider_failed';
    };
    const site = resolveSite();
    incident(site, { delivery: site === 'provider_protocol' ? 'received' : 'unknown' });
  }
  return result;
}
async function runProbe(
  connection: AdmittedProviderRoute,
  model: string,
  options: ProbeOptions,
): Promise<ProviderTextProbe> {
  if (connection.operation !== 'probe')
    return { status: 'unsupported', reason: 'operation_refused' };
  let dispatched = false;
  let lease: ProbeSpendLease | undefined;
  let retained = false;
  let completed = false;
  const adapter = buildRouteAdapter(
    {
      ...connection,
      startConnection: (signal, start) => {
        signal.throwIfAborted();
        const grant = lease;
        if (grant === undefined || dispatched)
          throw new ProviderRouteAdmissionError('operation_refused');
        grant.markDispatch();
        return connection.startConnection(signal, () => {
          signal.throwIfAborted();
          grant.assertCurrent();
          dispatched = true;
          return start();
        });
      },
    },
    model,
    options.transport,
    { reportedInputLimit: PROBE_MAX_INPUT_TOKENS },
  );
  const declared = connection.definition.models?.find(
    (item) => item.id === model && (item.route ?? 'default') === connection.route.route,
  );
  if (adapter === undefined || declared === undefined)
    return { status: 'unsupported', reason: 'model_or_protocol_unqualified' };
  const limit = declared.limits?.max_output_tokens;
  const context = declared.limits?.context_tokens;
  if (
    limit === undefined ||
    context === undefined ||
    context < PROBE_MAX_INPUT_TOKENS + 16 ||
    limit < (connection.route.protocol === 'openai-responses' ? 16 : 1)
  )
    return { status: 'skipped_budget', reason: 'token_bounds_unavailable' };
  const maxOutputTokens = Math.min(
    limit,
    PROBE_MAX_OUTPUT_TOKENS,
    context - PROBE_MAX_INPUT_TOKENS,
  );
  if (options.authorize === undefined)
    return { status: 'skipped_budget', reason: 'price_admission_unavailable' };
  const controller = new AbortController();
  const signal = controller.signal;
  const deadline = openDeadline(
    PROBE_DEADLINE_MS,
    () => controller,
    (ms, fire) => {
      const clock = setTimeout(fire, ms);
      clock.unref();
      return () => clearTimeout(clock);
    },
    options.signal,
  );
  const retain = <T>(operation: () => Promise<T>): Promise<T> =>
    options.work === undefined ? operation() : options.work.retainWork(operation);
  const authorize = options.authorize;
  const stop = (): ProviderTextProbe => ({
    status: 'fail',
    reason: dispatched
      ? 'outcome_unknown'
      : deadline.classify() === 'caller'
        ? 'cancelled'
        : 'deadline',
  });
  try {
    if (signal.aborted) return stop();
    connection.assertCurrent(signal);
    const grant = await deadline.race(
      retain(async () => {
        const admitted = await authorize({
          providerUuid: connection.providerUuid,
          routeKey: connection.routeKey,
          approvalRevision: connection.approvalRevision,
          model,
          maxRequests: 1,
          maxInputTokens: PROBE_MAX_INPUT_TOKENS,
          maxOutputTokens,
          signal,
        });
        if (typeof admitted === 'boolean' || 'reason' in admitted) return admitted;
        if (signal.aborted) {
          admitted.finish({ kind: 'unsent' });
          return false;
        }
        lease = admitted;
        return admitted;
      }),
    );
    if (grant.outcome === 'deadline') return stop();
    connection.assertCurrent(signal);
    if (!grant.value) return { status: 'skipped_budget', reason: 'price_admission_refused' };
    if ('reason' in grant.value) return { status: 'skipped_budget', reason: grant.value.reason };
    const owner = grant.value;
    const request: LlmRequest = {
      model,
      messages: [{ role: 'user', content: [{ type: 'text', text: PROBE_PROMPT }] }],
      maxTokens: maxOutputTokens,
      exactOneShot: true,
      signal,
    };
    const started = performance.now();
    // The actual producer owns settlement even when the UI's deadline wins.
    // Until it settles, the committed intent remains visible as possible dispatch.
    const call = await deadline.race(
      retain(async () => {
        retained = true;
        let result;
        try {
          signal.throwIfAborted();
          result = await adapter.generate(request, '', options.work);
        } catch (cause) {
          const usage = cause instanceof LlmProviderError ? cause.llmError.usage : undefined;
          owner.finish(
            dispatched
              ? { kind: 'uncertain', ...(usage === undefined ? {} : { usage }) }
              : { kind: 'unsent' },
          );
          throw cause;
        }
        completed = true;
        const accounting = owner.finish(
          dispatched ? { kind: 'measured', usage: result.usage } : { kind: 'unsent' },
        );
        return { result, accounting };
      }),
    );
    if (call.outcome === 'deadline') return stop();
    const probeResponse = (): ProviderTextProbe => {
      const { result, accounting } = call.value;
      if (accounting !== 'settled') return { status: 'fail', reason: 'accounting_unconfirmed' };
      const answer = result.content
        .filter((part) => part.type === 'text')
        .map(({ text }) => text)
        .join('');
      if (result.stopReason !== 'stop' || answer.trim().toLowerCase() !== 'ready')
        return { status: 'fail', reason: 'unexpected_response' };
      return {
        status: 'pass',
        elapsedMs: Math.round(performance.now() - started),
        usage: result.usage,
      };
    };
    return probeResponse();
  } catch (error) {
    const probeFailure = (): ProviderTextProbe => {
      if (completed) return { status: 'fail', reason: 'accounting_unconfirmed' };
      if (signal.aborted) return stop();
      if (error instanceof ProviderRouteAdmissionError) throw error;
      if (error instanceof LlmProviderError) {
        return {
          status: 'fail',
          reason:
            !dispatched || [401, 402, 403, 404].includes(error.llmError.status ?? 0)
              ? (error.llmError.code ?? 'provider_refused')
              : 'outcome_unknown',
        };
      }
      return { status: 'fail', reason: dispatched ? 'outcome_unknown' : 'spend_admission_failed' };
    };
    return probeFailure();
  } finally {
    deadline.dispose();
    if (!retained) lease?.finish({ kind: 'unsent' });
  }
}
