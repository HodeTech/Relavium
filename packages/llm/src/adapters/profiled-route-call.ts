import {
  RESPONSE_PROTOCOL_NOTICES,
  providerRequestNotice,
  responseProtocolNotice,
  type ReasoningEffort,
} from '@relavium/shared';
import type { EffectiveProviderProfile } from '@relavium/shared/provider-definition';
import { stripTerminalControls } from '@relavium/shared/terminal-safe';

import { kindFromHttpStatus, LlmProviderError, makeLlmError } from '../llm-error.js';
import type {
  CapabilityFlags,
  LlmErrorKind,
  LlmInvocationOptions,
  ProviderId,
  UsageEvidence,
} from '../types.js';
import type { ProviderFetch, ProviderInvocationWork } from './invocation-work.js';
import { interruptedUsage, reportedOpenAiTokenBounds } from './native-usage.js';
import { cancellableReader } from './provider-event-stream.js';
import { containsResolvedCredential } from '../scrub-secrets.js';
import { readRetryAfter } from './shared.js';

export interface ProfiledRouteBinding {
  readonly singleToolCallOnly?: true;
  /** Only for exact deployments that document reasoning.effort on Chat Completions. */
  readonly nestedReasoningEffort?: true;
  readonly defaultChatOutput?: number;
  readonly id: ProviderId;
  readonly model: string;
  readonly baseUrl: string;
  readonly profile: EffectiveProviderProfile;
  readonly support: CapabilityFlags;
  readonly fetch: ProviderFetch;
  /** The reviewed transport asserts and acknowledges actual native starts inside its own fence. */
  readonly fetchChecksBeforeDispatch?: true;
  /** Only explicitly keyless transports may deliver a response without binding a credential. */
  readonly credentialMode?: 'none';
  readonly contextLimit?: number;
  readonly outputLimit?: number;
  readonly accountOutputLimit?: number;
  readonly reportedInputLimit?: number;
  /** Only for deployments whose reviewed context includes both prompt and completion. */
  readonly sharedContextLimit?: number;
  readonly structuredOutput?: boolean;
  /** Finite wire values qualified for this exact model by the host. */
  readonly effortValues?: Readonly<Partial<Record<ReasoningEffort, string>>>;
}

export interface ReportedUsageBounds {
  input: number;
  output: number;
  cacheHit?: number;
  cacheMiss?: number;
}

export function assertReportedUsageLimits(
  binding: ProfiledRouteBinding,
  raw: unknown,
  protocol: 'chat' | 'responses',
  outputLimit: number,
  cumulative?: ReportedUsageBounds,
): void {
  const shared = binding.sharedContextLimit;
  const inputLimit = binding.reportedInputLimit ?? shared;
  if (inputLimit === undefined) return;
  const reported = reportedOpenAiTokenBounds(raw, protocol);
  // Gross counters already include cache and reasoning. Their subsets still
  // establish lower bounds when the provider omits a gross counter or total.
  const input = Math.max(reported.input ?? cumulative?.input ?? 0, reported.inputMinimum);
  const output = Math.max(reported.output ?? cumulative?.output ?? 0, reported.outputMinimum);
  const totalLimit = (reported.input ?? inputLimit) + (reported.output ?? outputLimit);
  if (
    input <= inputLimit &&
    output <= outputLimit &&
    (reported.total ?? 0) <= totalLimit &&
    (shared === undefined || Math.max(reported.total ?? 0, input + output) <= shared)
  ) {
    // A split reconstructed from hit and miss counters is revisable one
    // field at a time. Keep the actual gross counter separate. Profiles
    // can report cache aliases that do not qualify as billing evidence.
    if (cumulative) {
      cumulative.input = reported.grossInput ?? cumulative.input;
      cumulative.output = reported.output ?? cumulative.output;
      const { grossInput, cacheHit, cacheMiss } = reported;
      if (cacheHit !== undefined) cumulative.cacheHit = cacheHit;
      else if (grossInput !== undefined && cacheMiss !== undefined && grossInput >= cacheMiss)
        cumulative.cacheHit = grossInput - cacheMiss;
      if (cacheMiss !== undefined) cumulative.cacheMiss = cacheMiss;
      else if (grossInput !== undefined && cacheHit !== undefined && grossInput >= cacheHit)
        cumulative.cacheMiss = grossInput - cacheHit;
    }
    return;
  }
  throw usageLimitError(binding);
}

/** A revised gross prompt without a cache split cannot replace the net
 * and cached amounts already retained from earlier frames. */
export function assertRetainedUsageLimits(
  binding: ProfiledRouteBinding,
  cumulative: ReportedUsageBounds,
  evidence: UsageEvidence,
): void {
  if (binding.sharedContextLimit === undefined || evidence.kind === 'complete') return;
  const known = evidence.kind === 'partial' ? evidence.known : {};
  // Audio tokens can also be cached or part of a reported gross count.
  // Only cache hits and misses are disjoint. Never add an overlapping subset.
  const split = (cumulative.cacheHit ?? 0) + (cumulative.cacheMiss ?? 0);
  const retained = (known.inputTokens ?? 0) + (known.cacheReadTokens ?? 0);
  let input = Math.max(cumulative.input, split, retained);
  let output = Math.max(cumulative.output, known.outputTokens ?? 0, known.reasoningTokens ?? 0);
  for (const meter of known.mediaUnits ?? []) {
    if (meter.modality !== 'audio') continue;
    if (meter.direction === 'input') input = Math.max(input, meter.units);
    if (meter.direction === 'output') output = Math.max(output, meter.units);
  }
  if (
    input > (binding.reportedInputLimit ?? binding.sharedContextLimit) ||
    input + output > binding.sharedContextLimit
  )
    throw usageLimitError(binding);
}

function usageLimitError(binding: ProfiledRouteBinding): LlmProviderError {
  return new LlmProviderError(
    makeLlmError({
      provider: binding.id,
      kind: 'unknown',
      code: 'route_usage_limit',
      message: 'The provider reported token usage above the approved route limits.',
    }),
  );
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

  assertKeyless(): void {
    if (this.#credential !== '') this.#refuse();
  }

  assertProtected(): void {
    if (this.#credential === '') this.#refuse();
  }

  chunk(lane: 'text' | 'reasoning', value: string): string {
    const secret = this.#credential;
    if (secret === '') return value;
    // CR and directional marks are safe to strip before matching. Escape sequences
    // may span chunks, so their introducer cannot pass through a per-chunk sanitizer.
    if (value.includes('\u001b')) this.#refuse();
    value = stripTerminalControls(value);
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
    if (containsResolvedCredential(value, this.#credential)) this.#refuse();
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
    throw routeCallError(provider, 'protocol', RESPONSE_PROTOCOL_NOTICES.malformed);
  }
}

/** A parsed transport or protocol failure after a possible charge cannot advance the chain. */
export function failedRouteCall(
  provider: ProviderId,
  error: unknown,
  work: ProviderInvocationWork | undefined,
  usage?: UsageEvidence,
  authoritative = false,
): LlmProviderError {
  if (error instanceof LlmProviderError && error.llmError.kind !== 'protocol') return error;
  const stopped = work?.signal.aborted === true;
  const dispatched = work?.dispatched === true;
  return new LlmProviderError({
    ...makeLlmError({
      provider,
      kind: stopped && !dispatched ? 'cancelled' : dispatched ? 'unknown' : 'bad_request',
      code:
        error instanceof LlmProviderError
          ? 'protocol_invalid'
          : dispatched
            ? 'outcome_unknown'
            : 'route_preflight_failed',
      message: dispatched
        ? error instanceof LlmProviderError
          ? (responseProtocolNotice(error.llmError.message) ?? RESPONSE_PROTOCOL_NOTICES.protocol)
          : 'The provider response outcome could not be confirmed.'
        : stopped
          ? 'The provider call was stopped before it was sent.'
          : 'The approved route could not start this request.',
    }),
    ...(usage === undefined ? {} : { usage: interruptedUsage(usage, authoritative) }),
  });
}

// xAI uses HTTP 400 for rejected keys as well as malformed requests. Inspect
// only its small JSON envelope. Neither provider text nor a parse error escapes.
async function xaiRejectedKey(response: Response, work: ProviderInvocationWork): Promise<boolean> {
  if (response.body === null) return false;
  // Take cleanup responsibility before requesting work. The caller may have
  // cancelled while the transport was returning its HTTP response.
  const { reader, close } = cancellableReader(response.body, work.signal);
  const bytes = new Uint8Array(4096);
  let length = 0;
  try {
    while (length < bytes.length) {
      const next = await work.retainWork(() => reader.read());
      work.assertActive();
      if (next.done) break;
      const chunk: unknown = next.value;
      if (
        !(chunk instanceof Uint8Array) ||
        !chunk.byteLength ||
        chunk.byteLength > bytes.length - length
      )
        return false;
      bytes.set(chunk, length);
      length += chunk.byteLength;
    }
    // At the ceiling require an already closed body. Another read could
    // consume an unbounded chunk or wait indefinitely for an EOF.
    if (
      length === bytes.length &&
      (await Promise.race([reader.closed, Promise.resolve(false)])) === false
    )
      return false;
    return matchesRejectedKey(bytes.subarray(0, length));
  } finally {
    await close(work.signal.aborted);
  }
}

function matchesRejectedKey(bytes: Uint8Array): boolean {
  try {
    const data: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return (
      typeof data === 'object' &&
      data !== null &&
      'code' in data &&
      data.code === 'invalid-argument' &&
      'error' in data &&
      typeof data.error === 'string' &&
      /^Incorrect API key provided(?:[.: ]|$)/u.test(data.error)
    );
  } catch {
    return false;
  }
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
    binding.fetchChecksBeforeDispatch === true,
    output.protect,
  )(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: serialized,
    signal: work.signal,
    redirect: 'error',
  });
  work.markChatDispatched();
  if (binding.credentialMode === undefined) {
    try {
      output.assertProtected();
    } catch (cause) {
      await response.body?.cancel();
      throw cause;
    }
  }
  if (!response.ok) {
    const { status } = response;
    let rejectedKey = false;
    if (
      status === 400 &&
      binding.id === 'xai' &&
      /^https:\/\/api\.x\.ai(?::443)?\/v1\/?$/u.test(binding.baseUrl)
    )
      rejectedKey = await xaiRejectedKey(response, work);
    else await response.body?.cancel();
    output.assertClean(status);
    const profile = binding.profile.compat.error_profile;
    const retryAfterMs = status === 429 ? readRetryAfter(response.headers) : undefined;
    output.assertClean(retryAfterMs);
    const outcomeUnknown = status === 408 || status === 429 || status >= 500;
    const quotaMessage =
      profile === 'evren'
        ? 'The approved provider reported insufficient credits.'
        : profile === 'deepseek'
          ? 'The approved provider reported an insufficient account balance.'
          : 'The approved provider declined the request because of its account quota.';
    const code =
      status === 401 || rejectedKey
        ? 'invalid_key'
        : status === 402
          ? 'quota_exhausted'
          : status === 403
            ? 'permission_denied'
            : status === 404
              ? 'model_unavailable'
              : outcomeUnknown
                ? 'outcome_unknown'
                : providerRequestNotice(status) !== undefined
                  ? 'route_request_rejected'
                  : undefined;
    throw new LlmProviderError(
      makeLlmError({
        provider: binding.id,
        kind: rejectedKey ? 'auth' : outcomeUnknown ? 'unknown' : kindFromHttpStatus(status),
        ...(code === undefined ? {} : { code }),
        message:
          status === 429
            ? 'The provider reported a request limit. The request outcome could not be confirmed.'
            : outcomeUnknown
              ? 'The provider did not confirm the request outcome.'
              : status === 402
                ? quotaMessage
                : 'The approved provider declined the request.',
        status,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      }),
    );
  }
  return response;
}
