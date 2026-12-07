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
  options?: LlmInvocationOptions,
): Promise<Response> {
  const endpoint = binding.baseUrl.replace(/\/$/u, '') + path;
  const serialized = JSON.stringify(body);
  work.assertActive();
  options?.nativeInvocationStarted?.();
  const response = await work.bindFetch(binding.fetch, true)(endpoint, {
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
    throw new LlmProviderError(
      makeLlmError({
        provider: binding.id,
        kind: status === 408 || status >= 500 ? 'unknown' : kindFromHttpStatus(status),
        message: 'The approved provider declined the request.',
        status,
      }),
    );
  }
  return response;
}
