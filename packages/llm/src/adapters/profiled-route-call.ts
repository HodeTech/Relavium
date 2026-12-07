import type { ReasoningEffort } from '@relavium/shared';
import type { EffectiveProviderProfile } from '@relavium/shared/provider-definition';

import { kindFromHttpStatus, LlmProviderError, makeLlmError } from '../llm-error.js';
import type {
  CapabilityFlags,
  LlmErrorKind,
  LlmInvocationOptions,
  ProviderId,
  UsageEvidence,
} from '../types.js';
import type { ProviderFetch, ProviderInvocationWork } from './invocation-work.js';
import { interruptedUsage } from './native-usage.js';

export interface ProfiledRouteBinding {
  readonly id: ProviderId;
  readonly model: string;
  readonly baseUrl: string;
  readonly profile: EffectiveProviderProfile;
  readonly support: CapabilityFlags;
  readonly fetch: ProviderFetch;
  readonly contextLimit?: number;
  readonly outputLimit?: number;
  readonly structuredOutput?: boolean;
  /** Finite wire values qualified for this exact model by the host. */
  readonly effortValues?: Readonly<Partial<Record<ReasoningEffort, string>>>;
}

export function routeCallError(
  provider: ProviderId,
  kind: LlmErrorKind,
  message: string,
): LlmProviderError {
  return new LlmProviderError(makeLlmError({ provider, kind, message }));
}

/** One invocation checks decoded provider output against its actual dispatched credential. */
export class ProviderOutputGuard {
  readonly #provider: ProviderId;
  #credential = '';
  #failure: number[] = [];
  readonly #pending = { text: 0, reasoning: 0 };

  constructor(provider: ProviderId) {
    this.#provider = provider;
  }

  readonly protect = (value: string): void => {
    if (value === this.#credential) return;
    if (this.#credential !== '' || value === '' || value.length > 8192) this.#refuse();
    this.#credential = value;
    const failure = new Array<number>(value.length).fill(0);
    for (let i = 1, prefix = 0; i < value.length; i++) {
      while (prefix > 0 && value[i] !== value[prefix]) prefix = failure[prefix - 1] ?? 0;
      if (value[i] === value[prefix]) prefix++;
      failure[i] = prefix;
    }
    this.#failure = failure;
  };

  chunk(lane: 'text' | 'reasoning', value: string): string {
    const secret = this.#credential;
    if (secret === '') return value;
    const previouslyHeld = this.#pending[lane];
    let prefix = previouslyHeld;
    for (let i = 0; i < value.length; i++) {
      while (prefix > 0 && value[i] !== secret[prefix]) prefix = this.#failure[prefix - 1] ?? 0;
      if (value[i] === secret[prefix]) prefix++;
      if (prefix === secret.length) this.#refuse();
    }
    this.#pending[lane] = prefix;
    const combined = secret.slice(0, previouslyHeld) + value;
    return combined.slice(0, combined.length - prefix);
  }

  finish(lane: 'text' | 'reasoning'): string {
    const remaining = this.#credential.slice(0, this.#pending[lane]);
    this.#pending[lane] = 0;
    return remaining;
  }

  assertClean(value: unknown): void {
    if (this.#credential === '') return;
    const pending: unknown[] = [value];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (typeof next === 'string') {
        if (next.includes(this.#credential)) this.#refuse();
      } else if (typeof next === 'object' && next !== null) {
        for (const [key, item] of Object.entries(next)) {
          if (key.includes(this.#credential)) this.#refuse();
          if (item !== undefined) pending.push(item);
        }
      }
    }
  }

  #refuse(): never {
    throw routeCallError(
      this.#provider,
      'protocol',
      'The provider response contained protected data.',
    );
  }
}

export function decodeRouteJson(text: string, provider: ProviderId): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw routeCallError(provider, 'protocol', 'The provider returned malformed response data.');
  }
}

/** A parsed transport or protocol failure after a possible charge cannot advance the chain. */
export function failedRouteCall(
  provider: ProviderId,
  error: unknown,
  signal: AbortSignal | undefined,
  usage?: UsageEvidence,
): LlmProviderError {
  if (error instanceof LlmProviderError && error.llmError.kind !== 'protocol') return error;
  const stopped = signal?.aborted === true;
  return new LlmProviderError({
    ...makeLlmError({
      provider,
      kind: stopped ? 'cancelled' : 'unknown',
      ...(error instanceof LlmProviderError ? { code: 'protocol_invalid' } : {}),
      message: stopped
        ? 'The provider call was stopped.'
        : 'The provider response outcome could not be confirmed.',
    }),
    ...(usage === undefined ? {} : { usage: interruptedUsage(usage, false) }),
  });
}

export async function postProfiledRoute(
  binding: ProfiledRouteBinding,
  path: '/chat/completions' | '/responses',
  body: object,
  work: ProviderInvocationWork,
  output: ProviderOutputGuard,
  options?: LlmInvocationOptions,
): Promise<Response> {
  const endpoint = binding.baseUrl.replace(/\/$/u, '') + path;
  const serialized = JSON.stringify(body);
  work.assertActive();
  options?.nativeInvocationStarted?.();
  const response = await work.bindFetch(
    binding.fetch,
    true,
    output.protect,
  )(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: serialized,
    signal: work.signal,
    redirect: 'error',
  });
  work.markChatDispatched();
  if (!response.ok) {
    await response.body?.cancel();
    const { status } = response;
    const code =
      status === 401
        ? 'invalid_key'
        : status === 402
          ? 'quota_exhausted'
          : status === 403
            ? 'permission_denied'
            : status === 404
              ? 'model_unavailable'
              : status === 408 || status === 429 || status >= 500
                ? 'outcome_unknown'
                : undefined;
    throw new LlmProviderError(
      makeLlmError({
        provider: binding.id,
        kind:
          status === 408 || status === 429 || status >= 500
            ? 'unknown'
            : kindFromHttpStatus(status),
        ...(code === undefined ? {} : { code }),
        message: 'The approved provider declined the request.',
        status,
      }),
    );
  }
  return response;
}
