import { noteGovernedTitleRoute, validTitleWire } from './title-route.js';
export { supportsChatTitle, chatTitleOutputLimit } from './title-route.js';
import {
  NO_CHARGE_UNCONFIRMED,
  type ChatTitlePurpose,
  type SCOPED_REFUSAL_NOTICE,
  type UsageInvocation,
} from '@relavium/shared';
import type {
  ProviderCreditCap,
  ReviewedModelDeployment,
} from '@relavium/shared/provider-definition';

import {
  chatDispatchObserver,
  chatReceiptObserver,
  trackNativeInvocation,
  withChatDispatchObserver,
} from './adapters/invocation-work.js';
import { LlmProviderError, makeLlmError } from './llm-error.js';
import type { PreparedOutputCapPlan } from './output-cap.js';
import { ownRequestEvidenceFields } from './request-evidence.js';
import { transferReviewedEfforts } from './reasoning-wire.js';
import type {
  LlmError,
  LlmInvocationOptions,
  LlmProvider,
  LlmRequest,
  LlmResult,
  StreamChunk,
  ProviderId,
  UsageEvidence,
} from './types.js';

export interface ScopedSpendEstimate {
  readonly unit: string;
  /** The provider governs the account while the engine records usage evidence. */
  readonly providerManaged?: true;
  readonly scale: number;
  /** Display only. Set by the host for a reviewed non-metered USD route. */
  readonly noCharge?: true;
  readonly reserved: number;
  readonly routeKey: string;
  readonly priceSha256: string;
  readonly inputLimit: number;
  readonly outputLimit: number;
}

export interface ScopedSpendReceipt {
  readonly kind: 'unsent' | 'uncertain' | 'settled' | 'unpriced';
  readonly amount?: number;
}

export interface ScopedSpendOwner {
  readonly kind: 'run' | 'session';
  readonly id: string;
  readonly runNodeId?: string;
  readonly inlineSessionId?: string;
  readonly runStartedAt?: number;
  readonly sessionTurn?: number;
  /** An agent session turn and its tool continuations. Absent on auxiliary producers. */
  readonly chatTurn?: true;
  /** One isolated, tool-free reviewer request on the root chat deployment (ADR-0230). */
  readonly reviewer?: true;
  /** Process-local one-use identity, also bound to the durable invocation. */
  readonly chatTitle?: { readonly attemptId: string; readonly purpose: ChatTitlePurpose };
  /** Root selection and process-local connection identity for a delegated turn or review. */
  readonly rootChatDeployment?: Readonly<ReviewedModelDeployment & { connectionId: string }>;
  readonly sessionUsdMaximum?: number;
  readonly requiresVerifiedPricing?: true;
  readonly creditCaps?: readonly ProviderCreditCap[];
}

interface ScopedSpendContext {
  readonly owner?: ScopedSpendOwner;
  readonly invocation?: UsageInvocation;
}

export interface ScopedSpendQuote {
  /** A metered Chat profile without stream usage needs one non-streaming response. */
  readonly requireUsageResponse?: true;
  readonly estimate: ScopedSpendEstimate;
  readonly open: (context: ScopedSpendContext) => {
    readonly beforeDispatch: () => void;
    readonly finish: (
      outcome:
        | { readonly kind: 'unsent' | 'uncertain' }
        | { readonly kind: 'measured'; readonly usage: UsageEvidence },
    ) => ScopedSpendReceipt;
  };
}

export interface ScopedAttempt {
  readonly provider: LlmProvider;
  readonly quote: ScopedSpendQuote;
  consumed: boolean;
  receipt?: ScopedSpendReceipt;
  finishDelivered?: (override?: UsageEvidence) => void;
  refusalStatus?: ScopedRefusalStatus;
}

type ScopedRefusalStatus = keyof typeof SCOPED_REFUSAL_NOTICE;

type Preparation = (
  request: LlmRequest,
  plan: PreparedOutputCapPlan,
  owner?: ScopedSpendOwner,
) => ScopedSpendQuote;
const scopedProviders = new WeakMap<LlmProvider, Preparation>();
const scopedCalls = new WeakMap<
  LlmInvocationOptions,
  { readonly attempt: ScopedAttempt; readonly context: ScopedSpendContext }
>();
const unconfirmedCharges = new WeakMap<
  LlmError,
  { readonly refusalStatus?: ScopedRefusalStatus; readonly noCharge?: true }
>();

/** Display-only evidence from a governed request whose charge remains uncertain. */
export function scopedChargeUncertainty(
  error: LlmError,
): { readonly refusalStatus?: ScopedRefusalStatus; readonly noCharge?: true } | undefined {
  return unconfirmedCharges.get(error);
}

export function copyScopedChargeUncertainty(source: LlmError, target: LlmError): void {
  const uncertainty = unconfirmedCharges.get(source);
  if (uncertainty !== undefined) unconfirmedCharges.set(target, uncertainty);
}

function providerRefusalStatus(error: LlmError | undefined): ScopedRefusalStatus | undefined {
  if (error === undefined) return undefined;
  try {
    const status: unknown = Object.getOwnPropertyDescriptor(error, 'status')?.value;
    if (status === 400 && Object.getOwnPropertyDescriptor(error, 'code')?.value === 'invalid_key')
      return 'invalid_key';
    if (
      status === 400 ||
      status === 401 ||
      status === 402 ||
      status === 403 ||
      status === 404 ||
      status === 409 ||
      status === 413 ||
      status === 422
    )
      return status;
  } catch {
    // The diagnostic is ancillary. A hostile status descriptor has no effect on settlement.
  }
  return undefined;
}

export function hasScopedSpending(provider: LlmProvider): boolean {
  return scopedProviders.has(provider);
}

export function prepareScopedSpend(
  provider: LlmProvider,
  request: LlmRequest,
  plan: PreparedOutputCapPlan,
  owner?: ScopedSpendOwner,
): ScopedAttempt | undefined {
  const quote = scopedQuote(provider, request, plan, owner);
  return quote === undefined ? undefined : { provider, quote, consumed: false };
}

function scopedQuote(
  provider: LlmProvider,
  request: LlmRequest,
  plan: PreparedOutputCapPlan,
  owner?: ScopedSpendOwner,
) {
  if (
    owner?.chatTitle &&
    (!validTitleWire(provider, request) ||
      plan.mappedValue !== request.maxTokens ||
      plan.effectiveCap !== request.maxTokens)
  )
    throw scopeRefused(provider);
  const quote = scopedProviders.get(provider)?.(request, plan, owner);
  if (quote === undefined) return undefined;
  const { unit, reserved, scale } = quote.estimate;
  if (
    (owner?.chatTitle !== undefined &&
      (unit !== 'USD' ||
        reserved !== 0 ||
        !Number.isSafeInteger(quote.estimate.outputLimit) ||
        (request.maxTokens ?? Infinity) > quote.estimate.outputLimit)) ||
    !Number.isSafeInteger(reserved) ||
    reserved < 0 ||
    !Number.isSafeInteger(scale) ||
    scale < 0 ||
    scale > 8 ||
    (quote.estimate.providerManaged === true && (unit !== 'UNPRICED' || reserved !== 0)) ||
    (unit === 'USD' && scale !== 8)
  )
    throw scopeRefused(provider);
  return {
    estimate: Object.freeze({ ...quote.estimate }),
    open: quote.open,
    ...(quote.requireUsageResponse === true ? { requireUsageResponse: true as const } : {}),
  };
}

export function quoteScopedSpend(
  provider: LlmProvider,
  request: LlmRequest,
  plan: PreparedOutputCapPlan,
  owner?: ScopedSpendOwner,
): ScopedSpendEstimate | undefined {
  return scopedQuote(provider, request, plan, owner)?.estimate;
}

export function bindScopedSpend(
  options: LlmInvocationOptions,
  attempt: ScopedAttempt | undefined,
  context: ScopedSpendContext,
): LlmInvocationOptions {
  if (attempt !== undefined) scopedCalls.set(options, { attempt, context });
  return options;
}

function scopeRefused(provider: LlmProvider) {
  return new LlmProviderError(
    makeLlmError({
      provider: provider.id,
      kind: 'bad_request',
      message: 'The approved route needs a current spending reservation before dispatch.',
    }),
  );
}

export function scopeUncertain(
  provider: ProviderId,
  refusalStatus?: ScopedRefusalStatus,
  evidence?: UsageEvidence,
  estimate?: ScopedSpendEstimate,
) {
  const noCharge =
    estimate?.noCharge === true &&
    estimate.reserved === 0 &&
    estimate.unit === 'USD' &&
    !estimate.providerManaged;
  let usage: UsageEvidence = evidence ?? { kind: 'missing', reason: 'not_reported' };
  if (evidence?.kind === 'complete') {
    const known = { ...evidence.usage };
    delete known.costMicrocents;
    usage = { kind: 'partial', known, reason: 'missing_fields' };
  }
  const chargeMessage = () => {
    if (noCharge) return NO_CHARGE_UNCONFIRMED;
    if (estimate !== undefined && estimate.reserved > 0)
      return 'The provider charge could not be confirmed. The reservation remains held.';
    return 'The provider charge could not be confirmed.';
  };
  const error: LlmError = {
    ...makeLlmError({
      provider,
      kind: 'bad_request',
      code: 'route_spend_uncertain',
      message: chargeMessage(),
    }),
    usage,
  };
  unconfirmedCharges.set(
    error,
    Object.freeze({
      ...(refusalStatus === undefined ? {} : { refusalStatus }),
      ...(noCharge ? { noCharge: true as const } : {}),
    }),
  );
  return new LlmProviderError(error);
}

function* chatResponseChunks(result: LlmResult): Iterable<StreamChunk> {
  for (const part of result.content) {
    if (part.type === 'reasoning') {
      const id = 'reasoning';
      yield { type: 'reasoning_start', id };
      yield { type: 'reasoning_delta', id, text: part.text };
      yield { type: 'reasoning_end', id };
    } else if (part.type === 'text') yield { type: 'text_delta', text: part.text };
    else if (part.type === 'tool_call') {
      yield { type: 'tool_call_start', id: part.id, name: part.name };
      yield { type: 'tool_call_delta', id: part.id, argsJsonDelta: JSON.stringify(part.args) };
      yield { type: 'tool_call_end', id: part.id };
    }
  }
  yield {
    type: 'stop',
    stopReason: result.stopReason,
    ...ownRequestEvidenceFields(result),
    usage: result.usage,
  };
}

// Only the host's final serialized-body check can mint this diagnostic.
// A provider code or message alone is never sufficient.
const localInputLimits = new WeakSet<LlmError>();
export function routeInputLimit(provider: LlmError['provider'], message: string) {
  const error = makeLlmError({
    provider,
    kind: 'bad_request',
    code: 'route_request_limit',
    message,
  });
  localInputLimits.add(error);
  return new LlmProviderError(error);
}

/** A governed route accepts only the locally admitted single-use call from the chain. */
export function protectScopedProvider(
  provider: LlmProvider,
  prepare: Preparation,
  assertDispatch: () => void,
  attemptBinding?: string,
  accountCurrent?: () => boolean,
): LlmProvider {
  function begin(options: LlmInvocationOptions | undefined, request?: LlmRequest) {
    const scoped = options === undefined ? undefined : scopedCalls.get(options);
    if (options === undefined || scoped?.attempt.provider !== adapter || scoped.attempt.consumed)
      throw scopeRefused(provider);
    const { attempt, context } = scoped;
    attempt.consumed = true;
    // A title admission cannot be repurposed to stream or send different capabilities.
    if (
      context.owner?.chatTitle &&
      (!request ||
        !validTitleWire(adapter, request) ||
        (request.maxTokens ?? Infinity) > attempt.quote.estimate.outputLimit)
    )
      throw scopeRefused(adapter);
    const lease = attempt.quote.open(context);
    const upstream = chatDispatchObserver(options);
    const receipt = chatReceiptObserver(options);
    let delivered: UsageEvidence | undefined;
    let dispatched = false;
    const scope = {
      bindLimit(error: LlmError) {
        const owner = context.owner;
        if (
          !dispatched &&
          attempt.receipt?.kind === 'unsent' &&
          owner?.kind === 'session' &&
          !owner.reviewer &&
          !owner.chatTitle &&
          owner.inlineSessionId === undefined &&
          localInputLimits.delete(error)
        )
          return { ...error, cause: owner };
        return error;
      },
      requireUsageResponse: attempt.quote.requireUsageResponse,
      providerManaged: attempt.quote.estimate.providerManaged === true,
      uncertain: (usage?: UsageEvidence, error?: LlmError) =>
        scopeUncertain(provider.id, providerRefusalStatus(error), usage, attempt.quote.estimate),
      options: withChatDispatchObserver(
        options,
        () => {
          lease.beforeDispatch();
          assertDispatch();
          upstream?.();
          dispatched = true;
        },
        undefined,
        (usage) => {
          delivered = usage;
          attempt.finishDelivered = (override) => {
            scope.finish(override);
          };
          receipt?.(usage);
        },
      ),
      finish: (usage: UsageEvidence | undefined = delivered, refusal?: LlmError) => {
        delete attempt.finishDelivered;
        if (attempt.receipt !== undefined) return attempt.receipt;
        try {
          attempt.receipt = lease.finish(
            !dispatched
              ? { kind: 'unsent' }
              : usage === undefined
                ? { kind: 'uncertain' }
                : { kind: 'measured', usage },
          );
        } catch {
          attempt.receipt = { kind: 'uncertain' };
        }
        if (dispatched && attempt.receipt.kind === 'uncertain') {
          const status = providerRefusalStatus(refusal);
          if (status !== undefined) attempt.refusalStatus = status;
        }
        return attempt.receipt;
      },
    };
    return scope;
  }
  // Only the chain supplies the opaque lifetime at its final dispatch
  // check. Multiple sessions can share a route. An unused fallback does
  // not establish an account or restrict the other session's report.
  const observed = new WeakSet<object>();
  const compare = provider.recipientCurrent;
  const adapter = trackNativeInvocation(
    {
      ...provider,
      ...(accountCurrent
        ? {
            credentialCurrent: (key: string, lifetime?: object) => {
              if (provider.credentialCurrent?.(key, lifetime) === false) return false;
              if (lifetime) observed.add(lifetime);
              return true;
            },
            recipientCurrent: (lifetime: object) =>
              compare?.(lifetime) !== false && (!observed.has(lifetime) || accountCurrent()),
          }
        : {}),
      ...(attemptBinding === undefined ? {} : { attemptBinding }),
      async generate(request, key, options) {
        const scoped = begin(options, request);
        let result;
        try {
          result = await provider.generate(request, key, scoped.options);
        } catch (error) {
          const refusal = error instanceof LlmProviderError ? error.llmError : undefined;
          if (
            scoped.finish(refusal?.usage, refusal).kind === 'uncertain' &&
            !scoped.providerManaged
          )
            throw scoped.uncertain(refusal?.usage, refusal);
          if (refusal) {
            const bound = scoped.bindLimit(refusal);
            if (bound !== refusal) throw new LlmProviderError(bound);
          }
          throw error;
        }
        const receipt = scoped.finish(result.usage);
        if (receipt.kind !== 'settled' && receipt.kind !== 'unpriced')
          throw scoped.uncertain(result.usage);
        return result;
      },
      async *stream(request, key, options) {
        const scoped = begin(options);
        try {
          // Decide before dispatch. Never send a second request to retrieve a missing receipt.
          if (scoped.requireUsageResponse) {
            const result = await provider.generate(request, key, scoped.options);
            chatReceiptObserver(scoped.options)?.(result.usage);
            const receipt = scoped.finish(result.usage);
            if (receipt.kind !== 'settled' && receipt.kind !== 'unpriced') {
              yield {
                type: 'error',
                error: scoped.uncertain(result.usage).llmError,
              };
              return;
            }
            yield* chatResponseChunks(result);
            return;
          }
          for await (const chunk of provider.stream(request, key, scoped.options)) {
            if (chunk.type === 'stop') {
              const receipt = scoped.finish(chunk.usage);
              if (receipt.kind !== 'settled' && receipt.kind !== 'unpriced') {
                yield {
                  type: 'error',
                  error: scoped.uncertain(chunk.usage).llmError,
                };
                return;
              }
            }
            if (
              chunk.type === 'error' &&
              scoped.finish(chunk.error.usage, chunk.error).kind === 'uncertain' &&
              !scoped.providerManaged
            ) {
              yield {
                type: 'error',
                error: scoped.uncertain(chunk.error.usage, chunk.error).llmError,
              };
              return;
            }
            yield chunk.type === 'error'
              ? { ...chunk, error: scoped.bindLimit(chunk.error) }
              : chunk;
          }
        } catch (error) {
          const refusal = error instanceof LlmProviderError ? error.llmError : undefined;
          if (
            scoped.finish(refusal?.usage, refusal).kind === 'uncertain' &&
            !scoped.providerManaged
          )
            throw scoped.uncertain(refusal?.usage, refusal);
          if (refusal) {
            const bound = scoped.bindLimit(refusal);
            if (bound !== refusal) throw new LlmProviderError(bound);
          }
          throw error;
        } finally {
          scoped.finish();
        }
      },
    },
    true,
  );
  scopedProviders.set(adapter, prepare);
  noteGovernedTitleRoute(provider, adapter);
  transferReviewedEfforts(provider, adapter);
  return adapter;
}
