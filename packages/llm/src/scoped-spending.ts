import {
  chatDispatchObserver,
  trackNativeInvocation,
  withChatDispatchObserver,
} from './adapters/invocation-work.js';
import { LlmProviderError, makeLlmError } from './llm-error.js';
import type { PreparedOutputCapPlan } from './output-cap.js';
import type { LlmInvocationOptions, LlmProvider, LlmRequest, UsageEvidence } from './types.js';

export interface ScopedSpendEstimate {
  readonly unit: string;
  readonly scale: number;
  readonly reserved: number;
  readonly routeKey: string;
}

export interface ScopedSpendReceipt {
  readonly kind: 'unsent' | 'uncertain' | 'settled';
  readonly amount?: number;
}

export interface ScopedSpendQuote {
  readonly estimate: ScopedSpendEstimate;
  readonly open: () => {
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
}

type Preparation = (request: LlmRequest, plan: PreparedOutputCapPlan) => Promise<ScopedSpendQuote>;
const scopedProviders = new WeakMap<LlmProvider, Preparation>();
const scopedCalls = new WeakMap<LlmInvocationOptions, ScopedAttempt>();

export function hasScopedSpending(provider: LlmProvider): boolean {
  return scopedProviders.has(provider);
}

export async function prepareScopedSpend(
  provider: LlmProvider,
  request: LlmRequest,
  plan: PreparedOutputCapPlan,
): Promise<ScopedAttempt | undefined> {
  const prepare = scopedProviders.get(provider);
  if (prepare === undefined) return undefined;
  const quote = await prepare(request, plan);
  const { unit, reserved, scale } = quote.estimate;
  if (
    !Number.isSafeInteger(reserved) ||
    reserved < 0 ||
    !Number.isSafeInteger(scale) ||
    scale < 0 ||
    scale > 8 ||
    (unit === 'USD' && scale !== 8)
  )
    throw scopeRefused(provider);
  return {
    provider,
    quote: { estimate: Object.freeze({ ...quote.estimate }), open: quote.open },
    consumed: false,
  };
}

export function bindScopedSpend(
  options: LlmInvocationOptions,
  attempt: ScopedAttempt | undefined,
): LlmInvocationOptions {
  if (attempt !== undefined) scopedCalls.set(options, attempt);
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

/** A governed route accepts only the locally admitted single-use call from the chain. */
export function protectScopedProvider(provider: LlmProvider, prepare: Preparation): LlmProvider {
  function begin(options: LlmInvocationOptions | undefined) {
    const attempt = options === undefined ? undefined : scopedCalls.get(options);
    if (options === undefined || attempt?.provider !== adapter || attempt.consumed)
      throw scopeRefused(provider);
    attempt.consumed = true;
    const lease = attempt.quote.open();
    const upstream = chatDispatchObserver(options);
    let dispatched = false;
    let finished = false;
    return {
      options: withChatDispatchObserver(options, () => {
        dispatched = true;
        upstream?.();
      }),
      finish: (usage?: UsageEvidence) => {
        if (finished) return;
        finished = true;
        attempt.receipt = lease.finish(
          !dispatched
            ? { kind: 'unsent' }
            : usage === undefined
              ? { kind: 'uncertain' }
              : { kind: 'measured', usage },
        );
      },
    };
  }
  const adapter = trackNativeInvocation(
    {
      ...provider,
      async generate(request, key, options) {
        const scoped = begin(options);
        let usage: UsageEvidence | undefined;
        try {
          const result = await provider.generate(request, key, scoped.options);
          usage = result.usage;
          return result;
        } catch (error) {
          if (error instanceof LlmProviderError) usage = error.llmError.usage;
          throw error;
        } finally {
          scoped.finish(usage);
        }
      },
      async *stream(request, key, options) {
        const scoped = begin(options);
        try {
          for await (const chunk of provider.stream(request, key, scoped.options)) {
            if (chunk.type === 'stop') scoped.finish(chunk.usage);
            if (chunk.type === 'error') scoped.finish(chunk.error.usage);
            yield chunk;
          }
        } finally {
          scoped.finish();
        }
      },
    },
    true,
  );
  scopedProviders.set(adapter, prepare);
  return adapter;
}
