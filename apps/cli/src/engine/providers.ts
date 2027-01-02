import { displayPresence } from '../secrets/display-presence.js';
import { incident } from '../diagnostics/source.js';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Db } from '@relavium/db';
import { qualifiesForUsdChatCap, type ReviewedModelPrice } from '../providers/route-spending.js';
import {
  buildRunPlan,
  type RunPlan,
  type ModelPlanResolver,
  type WorkflowDefinition,
  type WorkflowIssue,
} from '@relavium/core';
import type { EgressWorkOptions, ProviderStore } from '@relavium/db';
import {
  createCustomOpenAiProvider,
  defaultProviders,
  InvalidBaseUrlError,
  isRetryable,
  type EndpointKind,
  LlmProviderError,
  type LlmProvider,
  type LlmRequest,
  type BuiltInProviderId,
  type ProviderId,
} from '@relavium/llm';
import {
  isBuiltInLlmProviderId,
  modelPlanEntries,
  workflowPrimaryAttempts,
  type Agent,
} from '@relavium/shared';
import type { ReviewedModelDeployment } from '@relavium/shared/provider-definition';

import { nativeToolRestriction } from './native-tool-availability.js';
import { KNOWN_PROVIDERS, KNOWN_PROVIDER_IDS } from './native-provider-metadata.js';
import { nativeCatalogProvider } from './native-catalog.js';
import { isModelOccurrence } from './model-plan.js';
import { CliError } from '../process/errors.js';
import type { Surface } from '../render/surface.js';
import { keyLabel, keyToken, LEGEND_SEPARATOR } from '../render/tui/legend.js';
import {
  KeychainUnavailableError,
  keychainAccount,
  type KeychainStore,
} from '../secrets/keychain.js';
import {
  STANDARD_PROVIDER_KEY_ENV_VARS,
  type StandardEnvKeyName,
  type StandardEnvKeyPolicy,
} from './standard-env-policy.js';
import { createValidatedFetch, isValidatedFetch, type FetchLike } from './validated-fetch.js';
import {
  createReviewedModelResolver,
  type ReviewedModelResolverOptions,
  type ReviewedRouteInspection,
} from '../providers/reviewed-model-resolver.js';

/**
 * The CLI's provider seam (ADR-0038 host-injected resolution). `resolveProvider` returns the keyless
 * `@relavium/llm` adapter for an authored provider id; `keyFor` resolves that provider's API key through the
 * documented chain: **OS keychain → `RELAVIUM_<PROVIDER>_API_KEY` → eligible standard env → error** (the `secrets.enc`
 * encrypted-file fallback is deferred past v1.0 per keychain-and-secrets.md). Credentials are read afresh
 * per lookup; only `keyFor` returns a value, never an observation or renderer-facing state.
 *
 * Injectable so a test (and the 2.K regression harness) drives a stub provider + dummy key; the keychain is
 * an **optional** source so tests / the harness stay keychain-free (env-only) while production injects the
 * real `@napi-rs/keyring` store.
 */
export function reviewedModelSatisfiesChatCap(
  providers: ProviderResolver,
  deployment: ReviewedModelDeployment | undefined,
): boolean {
  return (
    deployment === undefined || qualifiesForUsdChatCap(providers.inspectModelPrice?.(deployment))
  );
}

export interface ProviderResolver {
  /** Only an owner with immutable submission and account evidence may supply this. */
  readonly bindMediaJobStatus?: NonNullable<
    import('@relavium/core').AgentRunnerDeps['bindMediaJobStatus']
  >;
  /** A reviewed selection is supplied only by the local host for this occurrence. */
  readonly resolveModelEntry?: (
    request: Parameters<ModelPlanResolver>[0] & { readonly selected?: ReviewedModelDeployment },
  ) => LlmProvider | undefined;
  readonly resolveProvider: (
    id: ProviderId,
    model?: string,
    selected?: ReviewedModelDeployment,
  ) => LlmProvider | undefined;
  /** Local route and binding evidence only. The model browser never reads the credential. */
  readonly inspectReviewedInventory?: ReturnType<
    typeof createReviewedModelResolver
  >['inspectInventory'];
  readonly inspectReviewedRoute?: (
    id: ProviderId,
    route: string,
  ) =>
    | (ReviewedRouteInspection & {
        readonly catalogToolQualification?: boolean;
        readonly modelPrices?: (db: Db, now: number) => (model: string) => ReviewedModelPrice;
      })
    | undefined;
  readonly refreshReviewedModels?: ReturnType<
    typeof createReviewedModelResolver
  >['refreshReviewedModels'];
  readonly inspectReviewedDiscoveryRoute?: (
    id: ProviderId,
    route: string,
  ) => ReviewedRouteInspection | undefined;
  readonly inspectModelEffort?: (
    selected: ReviewedModelDeployment,
  ) => readonly import('@relavium/shared').ReasoningEffort[];
  readonly inspectModelTools?: (selected: ReviewedModelDeployment) => boolean | undefined;
  readonly inspectModelPrice?: (
    selected: ReviewedModelDeployment,
  ) => ReviewedModelPrice | undefined;
  readonly inspectModelDeployment?: (
    id: ProviderId,
    model: string,
  ) => ReviewedModelDeployment | undefined;
  readonly endpointCurrent?: (id: BuiltInProviderId) => boolean;
  readonly endpointSha256?: (id: BuiltInProviderId) => string | undefined;
  /** Bind a confirmed choice across asynchronous host teardown and replacement. */
  readonly captureWorkerAccount?: ReturnType<
    typeof createReviewedModelResolver
  >['captureWorkerAccount'];
  readonly captureConnection?: (
    id: ProviderId,
    deployment?: ReviewedModelDeployment,
  ) => (() => boolean) | undefined;
  /** Process-local witness. The value, key and digest stay inside the resolver. */
  readonly captureCredential?: (
    id: BuiltInProviderId,
    source: ProviderKeySource['kind'],
  ) => ((key: string) => boolean) | undefined;
  /** Discovery may sample the selected source in the very same lookup as the credential. */
  readonly keyFor: (
    id: ProviderId,
    observeSource?: (source: ProviderKeySource['kind']) => void,
  ) => string;
  /** Boolean-only per-lookup resolution; unexpected native faults propagate. */
  readonly hasKey?: (id: ProviderId) => boolean;
  /** Value-free observation. Sample on opening/key changes, never during rendering. */
  readonly availability?: (id: ProviderId) => ProviderKeyAvailability;
  /** Quick Doctor only. Read the single-use sample at publication to reject stale bindings. */
  readonly sampleForDisplay?: (
    id: BuiltInProviderId,
    signal: AbortSignal,
  ) => Promise<() => ProviderKeyAvailability | undefined>;
  /**
   * Is this provider talking to its OWN API, or to a custom `base_url`
   * ([ADR-0071](../../../../docs/decisions/0071-models-dev-as-the-model-metadata-source.md) §7)?
   *
   * The adapter clamps an authored `max_tokens` to the model's published ceiling on an official endpoint and
   * deliberately does NOT on a custom one — a gateway may serve anything under a familiar model id. The pre-egress
   * ESTIMATE has to make the same call, or it stops describing the request that is about to be sent: treat a
   * gateway as official and the estimate lands below what the wire can spend, so the budget governor
   * under-authorizes and waves through a call it should have stopped.
   *
   * Decided by HOST, not by "is there a stored row": a user who registers OpenAI with its own endpoint spelled out
   * is still on the official API, however they spell it. OPTIONAL so a test stub can omit it; absent ⇒ official.
   */
  readonly endpointKind?: (id: ProviderId) => EndpointKind;
  /** Safe destination captured with the actual adapter; absent only on injected resolver stubs. */
  readonly endpointContext?: (id: ProviderId) => string;
  /** Normalized exact official API base captured with the adapter; no custom or credential data. */
  readonly endpointBaseIdentity?: (id: ProviderId) => string | undefined;
  /** Exact configured API base captured with the current adapter, for private discovery checks. */
  readonly discoveryBaseUrl?: (id: BuiltInProviderId) => string;
  /**
   * The surface this resolver's diagnostics are written for, so a message built OUTSIDE the resolver (the session pre-flight) names the
   * same remedy `keyFor` does. Absent on a scripting path and on an injected stub, where the shell wording is the right one.
   */
  readonly credentialSurface?: Surface;
}

/** Both native setup hosts disclose the resolver's pinned recipient, never a fresh registry read. */
export function providerEndpointContext(resolver: ProviderResolver, id: ProviderId): string {
  if (resolver.endpointContext !== undefined) return resolver.endpointContext(id);
  if (!isBuiltInLlmProviderId(id)) return 'Endpoint unavailable.';
  // Injected test/embedding resolvers may omit destination metadata. Production always supplies it.
  return resolver.endpointKind?.(id) === 'custom'
    ? 'Configured custom endpoint (origin unavailable).'
    : `Official endpoint: ${new URL(KNOWN_PROVIDERS[id].baseUrl).origin}`;
}

/**
 * The ORIGIN a provider's key would be sent to, read from the resolver's pinned destination ({@link providerEndpointContext}: the one string
 * the resolver captures beside the adapter it built, `Official endpoint: <origin>` or `Custom endpoint: <origin>`), or `undefined` when it
 * cannot be known: a custom endpoint that was refused or whose origin the resolver does not carry, or anything that is not an `https:` origin
 * exactly. Never the provider's name or its known base URL alone: a stored custom endpoint changes where the key goes, and only the resolver
 * knows which one its adapter was built for (the doctor's deep-tier consent names this, ADR-0148 §8).
 */
export function providerEndpointOrigin(
  resolver: ProviderResolver,
  id: ProviderId,
): string | undefined {
  const pinned = /^(?:Official|Custom) endpoint: (\S+)$/u.exec(
    providerEndpointContext(resolver, id),
  );
  const written = pinned?.[1];
  if (written === undefined) return undefined;
  try {
    const url = new URL(written);
    return url.protocol === 'https:' && url.origin === written ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether `resolver` can resolve a key for `id` — a boolean, never the key. Prefers the resolver's own
 * {@link ProviderResolver.hasKey} (the fault-preserving path production always provides); falls back to a
 * `keyFor` try/probe only when a (test) stub omits it. Centralizes the "does this provider have a key" question
 * so the model catalogue's key-gate, the key sample of a provider's availability and the chat hosts' missing-key notices share one source
 * (2.5.G key-awareness).
 */
export function providerHasKey(
  resolver: Pick<ProviderResolver, 'keyFor' | 'hasKey'>,
  id: ProviderId,
): boolean {
  if (resolver.hasKey !== undefined) return resolver.hasKey(id);
  try {
    resolver.keyFor(id);
    return true;
  } catch {
    return false; // a stub with no key source for this provider
  }
}

// Only a resolver constructed here can attest that checking the current
// account also checks the same availability predicate. No results or
// credentials are cached. A decorated or replaced method loses the proof.
type Availability = NonNullable<ProviderResolver['hasKey']>;
const nativePairs = new WeakMap<Availability, NonNullable<ProviderResolver['captureConnection']>>();
const turnProbes = new WeakMap<
  () => boolean,
  { resolver: ProviderResolver; target: { readonly provider: ProviderId; readonly model: string } }
>();

export function turnCredentialProbe(
  resolver: ProviderResolver,
  target: { readonly provider: ProviderId; readonly model: string } | undefined,
) {
  const probe = () =>
    target === undefined || providerModelAvailable(resolver, target.provider, target.model);
  if (target) turnProbes.set(probe, { resolver, target });
  return probe;
}

/** Only for a release that requires a fresh captured account check
 * in the same synchronous admission. This is not authorization. */
export function releaseCoversTurnProbe(
  resolver: ProviderResolver,
  probe: () => boolean,
  provider: string,
  model: string,
) {
  const origin = turnProbes.get(probe);
  const { hasKey, captureConnection } = resolver;
  return (
    !!origin &&
    origin.target.provider === provider &&
    origin.target.model === model &&
    isBuiltInLlmProviderId(provider) &&
    !!hasKey &&
    !!captureConnection &&
    hasKey === origin.resolver.hasKey &&
    captureConnection === origin.resolver.captureConnection &&
    nativePairs.get(hasKey) === captureConnection
  );
}

/** A reviewed deployment owns its own credential check, including qualified no-key routes. */
export function providerModelAvailable(
  resolver: ProviderResolver,
  provider: ProviderId,
  model: string,
): boolean {
  if (isBuiltInLlmProviderId(provider)) return providerHasKey(resolver, provider);
  const route = resolver.resolveProvider(provider, model);
  return route?.id === provider && route.supports.streaming;
}

/** Bind one exact deployment for the session. Other model references retain their own resolution. */
export function bindSessionModelDeployment(
  resolver: ProviderResolver,
  deployment: ReviewedModelDeployment | undefined,
): ProviderResolver {
  if (deployment === undefined) return resolver;
  return {
    ...resolver,
    ...(resolver.resolveModelEntry === undefined
      ? {}
      : {
          resolveModelEntry: (request: Parameters<ModelPlanResolver>[0]) =>
            resolver.resolveModelEntry?.(
              request.operation !== 'job-status' &&
                request.entry.index === 0 &&
                request.entry.provider === deployment.provider &&
                request.entry.model === deployment.model
                ? { ...request, selected: deployment }
                : request,
            ),
        }),
    resolveProvider: (provider, model, selected) =>
      provider === deployment.provider && model === deployment.model
        ? resolver.resolveProvider(provider, model, deployment)
        : resolver.resolveProvider(provider, model, selected),
  };
}

const RELAVIUM_PROVIDER_KEY_ENV_VARS = {
  anthropic: 'RELAVIUM_ANTHROPIC_API_KEY',
  openai: 'RELAVIUM_OPENAI_API_KEY',
  gemini: 'RELAVIUM_GEMINI_API_KEY',
  deepseek: 'RELAVIUM_DEEPSEEK_API_KEY',
} as const satisfies Readonly<Record<BuiltInProviderId, string>>;

type RelaviumKeyEnvName = (typeof RELAVIUM_PROVIDER_KEY_ENV_VARS)[BuiltInProviderId];
export type ProviderKeySource =
  | { readonly kind: 'keychain'; readonly label: 'OS keychain' }
  | { readonly kind: 'relavium-env'; readonly name: RelaviumKeyEnvName }
  | { readonly kind: 'standard-env'; readonly name: StandardEnvKeyName }
  | { readonly kind: 'injected'; readonly label: 'Injected resolver' };

/** Backend status is independent of usable env credentials. `unknown` is only for legacy injected stubs. */
export type KeychainHealth = 'available' | 'unavailable' | 'not-configured' | 'unknown';
type StandardEnvKeySource = Extract<ProviderKeySource, { readonly kind: 'standard-env' }>;
export type ProviderKeyAvailability = { readonly keychainHealth: KeychainHealth } & (
  | { readonly status: 'usable'; readonly source: ProviderKeySource }
  | { readonly status: 'missing' | 'unavailable' | 'repair-required' }
  | {
      readonly status: 'present-standard-not-allowed' | 'ineligible-custom-endpoint';
      readonly source: StandardEnvKeySource;
    }
);

/** Safe compatibility for existing injected resolver stubs whose source/backend are unknowable. */
export function providerKeyAvailability(
  resolver: Pick<ProviderResolver, 'keyFor' | 'hasKey' | 'availability'>,
  id: ProviderId,
): ProviderKeyAvailability {
  if (resolver.availability !== undefined) return resolver.availability(id);
  return providerHasKey(resolver, id)
    ? {
        status: 'usable',
        source: { kind: 'injected', label: 'Injected resolver' },
        keychainHealth: 'unknown',
      }
    : { status: 'missing', keychainHealth: 'unknown' };
}

/** The fixed Relavium variable, permitted directly on every endpoint. */
export function providerKeyEnvVar(id: BuiltInProviderId): RelaviumKeyEnvName {
  return RELAVIUM_PROVIDER_KEY_ENV_VARS[id];
}

function unavailableProviderRepair(surface: Surface, provider = '<id>'): string {
  switch (surface) {
    case 'shell':
      return `Inspect it with \`relavium provider explain ${provider}\` or choose an available provider.`;
    case 'home':
      return 'Choose an available model in /models.';
    case 'home-chat':
      return `Return to the Home (${keyToken('Ctrl+C')} twice) and choose an available model in /models.`;
    case 'standalone-chat':
      return 'Start Relavium without arguments and choose an available model in /models from the Home.';
  }
}

/** Fixed, value-free diagnostics with a remedy reachable in the actual host. */
export function providerKeyAvailabilityMessage(
  id: ProviderId,
  availability: ProviderKeyAvailability,
  surface: Surface = 'shell',
): string {
  if (!isBuiltInLlmProviderId(id)) {
    const state = surface === 'shell' ? 'no active runtime connection' : 'no active connection';
    return `This provider has ${state}. ${unavailableProviderRepair(surface)}`;
  }
  // Where a credential message is read decides its remedy: `home` is the bare Home (`/providers` opens setup); `home-chat` is a chat the Home
  // hosts, which answers `/providers` with a pointer only, so its remedy names the way back; `standalone-chat` is `relavium chat`, which cannot
  // open setup itself (it opens it once, at its start, and only when no provider is usable); `shell` is a script or a plain command.
  // The `home`, `home-chat` and `standalone-chat` remedies name no shell command (ADR-0146 §6, MVP-11): the Home has `/providers`; the chat
  // it hosts is left with Ctrl+C twice; a stand-alone chat has no setup of its own to open (starting it again opens one only when NO provider
  // is usable, which is not this case when another one works), so it names the Home, which `relavium` alone starts (ADR-0145 §7.4).
  const remedy =
    surface === 'home'
      ? 'open `/providers` to connect a key or review its source.'
      : surface === 'home-chat'
        ? `go back to the Home (${keyToken('Ctrl+C')} twice) and use \`/providers\` to connect a key or review its source.`
        : surface === 'standalone-chat'
          ? 'connect a key or review its source from the Home (start Relavium without arguments).'
          : `store one with \`relavium provider set-key ${id}\` or set ${providerKeyEnvVar(id)}.`;
  switch (availability.status) {
    case 'present-standard-not-allowed':
      return `${availability.source.name} is present but has not been allowed for this interactive invocation — ${remedy}`;
    case 'ineligible-custom-endpoint':
      return `${availability.source.name} cannot be used with this provider's custom endpoint — ${remedy}`;
    case 'unavailable':
      return `the OS keychain is unavailable and no usable API key exists for provider '${id}' — ${remedy}`;
    case 'repair-required':
      return surface === 'shell'
        ? `The key change for '${id}' is incomplete. Run \`relavium provider set-key ${id}\` to reconnect.`
        : `The key change for '${id}' is incomplete. Reconnect from /providers on the Home.`;
    case 'missing':
      return `no API key for provider '${id}' — ${remedy}`;
    case 'usable':
      return `An API key is available from ${'name' in availability.source ? availability.source.name : availability.source.label}.`;
  }
}

/**
 * The hint beside a provider's row in the explicit `Providers` list (MVP-11, ADR-0146 §6): what its key is, and what `Enter` does on the row.
 * It is a hint inside the very list that connects a provider, so it never says to open it (the old hint did: ``open `/providers` to connect
 * a key``, inside `/providers`), and it names no provider id: the row's own label is the display name. Short enough to stay on one row at 80
 * columns, which also leaves no wrapped row to start with a stray space.
 */
export function providerRowHint(availability: ProviderKeyAvailability): string {
  // What `Enter` does is a key and its verb after the state, the shape of a legend item; a row's hint names no key that leaves (the list's own
  // legend does), which `legend()` requires, so the key and the separator are written by the builder's own rules instead.
  const enter = (state: string, verb: string): string =>
    `${state}${LEGEND_SEPARATOR}${keyLabel('Enter')} ${verb}`;
  switch (availability.status) {
    case 'present-standard-not-allowed':
      return enter(`${availability.source.name} is set`, 'review it');
    case 'ineligible-custom-endpoint':
      // Short on purpose: choosing the row says why in a note of its own (`${name} cannot be used with the configured custom endpoint`).
      return enter('custom endpoint', 'add a key');
    case 'unavailable':
      return enter('the OS keychain is unavailable', 'show options');
    case 'repair-required':
      return enter('unfinished key change', 'reconnect');
    case 'missing':
      return enter('no key yet', 'add one');
    case 'usable':
      return `An API key is available from ${'name' in availability.source ? availability.source.name : availability.source.label}.`;
  }
}

/**
 * The actionable "no key" message: names both ways to provide one, never a key. One source for
 * {@link createProviderResolver}'s `keyFor` and the session pre-flight (MVP-A4), so the user reads the same
 * remedy whichever caught it first.
 */
export function missingKeyMessage(id: ProviderId, surface?: Surface): string {
  return providerKeyAvailabilityMessage(
    id,
    { status: 'missing', keychainHealth: 'unknown' },
    surface,
  );
}

/**
 * What a person reads for a provider: its display name (`Anthropic`, `Google Gemini`), or the id itself for a provider this build has
 * no metadata for (a registered custom one). A message names a provider this way wherever a person reads it; the id stays the key a
 * command, a config file and a log use (MVP-11, ADR-0145).
 */
export function providerDisplayName(id: string): string {
  const known = KNOWN_PROVIDER_IDS.find((candidate) => candidate === id);
  return known === undefined ? id : KNOWN_PROVIDERS[known].displayName;
}

/** A non-secret display hint for a key — masked, with the last 4 chars (or fully masked when too short). NEVER the full key. */
export function keyHint(key: string): string {
  return key.length <= 4 ? '••••' : `••••${key.slice(-4)}`;
}

export {
  KNOWN_PROVIDERS,
  KNOWN_PROVIDER_IDS,
  type ProviderMeta,
} from './native-provider-metadata.js';

/** The default per-request bound for a live key validation — long enough for a cold provider handshake, short
 *  enough that a stalled provider can never hang `provider test` or `/doctor --deep`. */
export const VALIDATE_KEY_TIMEOUT_MS = 10_000;

/** Some OpenAI deployments reject a `max_completion_tokens` below this value. */
const OPENAI_KEY_CHECK_MAX_TOKENS = 16;

/**
 * Safe reason for setup. The reason carries no provider text. A generation
 * probe can fail because of its model, endpoint, or account even with a valid key.
 */
export type ValidationReason =
  | 'ok'
  | 'auth'
  | 'permission'
  | 'account_limit'
  | 'test_target'
  | 'request_rejected'
  | 'rate_limit'
  | 'network'
  | 'other';

/**
 * The outcome of a {@link validateProviderKey} probe — a DISCRIMINATED union so `reason` is pinned to `ok` at the
 * type level (the "typed, discriminated" standard): success is always `reason: 'ok'`; a failure is never `'ok'`.
 * `detail` is secret-free (`key works (<model>)` on success, `key test failed — <redacted>` on failure).
 */
export type ProviderKeyValidation =
  | { readonly ok: true; readonly detail: string; readonly reason: 'ok' }
  | {
      readonly ok: false;
      readonly detail: string;
      readonly reason: Exclude<ValidationReason, 'ok'>;
    };

/**
 * Validate a provider key with a bounded live 'ping'. Returns a RESULT so the caller
 * decides whether to throw (`provider test`) or collect it (the `/doctor --deep` probe) — the redaction lives
 * here, in one tested place.
 *
 * SECURITY — the key is in scope here: `@relavium/llm` already scrubs secrets from its error messages, but we
 * defensively redact any occurrence (`raw.split(key).join(keyHint(key))`) before surfacing AND never attach
 * `err` as a cause (it could carry the key in a nested field a `--verbose` render might expose).
 *
 * Abort and the timeout bound the caller's probe observation. With a lifecycle owner, entered producer
 * work remains retained until its actual settlement; a UX timeout never acknowledges cleanup.
 * Ownership/admission refusals can reject instead of producing a validation result.
 */
export async function validateProviderKey(
  provider: LlmProvider,
  key: string,
  model: string,
  timeoutMs: number = VALIDATE_KEY_TIMEOUT_MS,
  lifecycle?: {
    readonly signal: AbortSignal;
    readonly work: Required<Pick<EgressWorkOptions, 'retainWork'>>;
    readonly assertAdmitting: () => void;
  },
): Promise<ProviderKeyValidation> {
  lifecycle?.assertAdmitting();
  // Defensive: an empty key would make the redaction `raw.split('').join(keyHint(''))` split on every character
  // and garble the message (no secret leaks — the key is empty — but the detail becomes nonsense). All current
  // callers resolve a non-empty key (createProviderResolver rejects `''`); this closes the footgun at the seam.
  if (key.length === 0) {
    return { ok: false, detail: 'key test failed — (no key)', reason: 'other' };
  }
  const controller = new AbortController();
  let parentStopped: () => void = () => undefined;
  const cancelled: ProviderKeyValidation = {
    ok: false,
    detail: 'key test stopped',
    reason: 'network',
  };
  const stopped = new Promise<ProviderKeyValidation>((resolve) => {
    parentStopped = () => {
      controller.abort();
      resolve(cancelled);
    };
  });
  lifecycle?.signal.addEventListener('abort', parentStopped, { once: true });
  if (lifecycle?.signal.aborted === true) parentStopped();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ProviderKeyValidation>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({
        ok: false,
        detail: `key test failed — timeout (${timeoutMs}ms)`,
        reason: 'network',
      });
    }, timeoutMs);
  });
  const probeFactory = async (): Promise<ProviderKeyValidation> => {
    lifecycle?.assertAdmitting();
    try {
      const request: LlmRequest = {
        model,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }],
        maxTokens:
          provider.id === 'openai' && provider.customEndpoint === false
            ? OPENAI_KEY_CHECK_MAX_TOKENS
            : 1,
        signal: controller.signal,
      };
      await (lifecycle === undefined
        ? provider.generate(request, key)
        : provider.generate(request, key, lifecycle.work));
      return { ok: true, detail: `key works (${model})`, reason: 'ok' };
    } catch (err) {
      return {
        ok: false,
        detail: `key test failed — ${failureWords(err, key)}`,
        reason: classifyValidationFailure(err),
      };
    }
  };
  try {
    // Register the real producer before entry. The UX timeout/abort result never retires it.
    const probe = lifecycle?.work.retainWork(probeFactory) ?? probeFactory();
    const verdict = await Promise.race([probe, timeout, stopped]);
    if (verdict !== cancelled && !verdict.ok) {
      const providerFailure = () => {
        if (verdict.reason === 'auth' || verdict.reason === 'permission') return 'provider_refused';
        if (verdict.reason === 'rate_limit') return 'provider_limited';
        if (verdict.reason === 'network') return 'provider_transport';
        return 'provider_failed';
      };
      incident(providerFailure(), { delivery: 'unknown' });
    }
    return verdict;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    lifecycle?.signal.removeEventListener('abort', parentStopped);
  }
}

/** What a key test says of a transport failure that carries no status and no code: the same sentence for every provider. */
export const CONNECTION_FAILED_WORDS = 'could not reach the provider';

/**
 * What a failed key test says: a transport failure the provider gave no status or code for is ONE sentence, because each SDK words the same
 * cause its own way (`Connection error.`, `fetch failed`) and the person reading the rows cannot tell whether they are the same problem. Any
 * other failure keeps the provider's own words, the key redacted, so a status or a code is never hidden behind the sentence.
 */
function failureWords(err: unknown, key: string): string {
  if (
    err instanceof LlmProviderError &&
    err.llmError.kind === 'transport' &&
    err.llmError.status === undefined &&
    err.llmError.code === undefined
  )
    return CONNECTION_FAILED_WORDS;
  const raw = err instanceof Error ? err.message : String(err);
  return raw.split(key).join(keyHint(key));
}

const OPENAI_ACCOUNT_LIMIT_CODES: ReadonlySet<string> = new Set([
  'insufficient_quota',
  'credit_balance_exhausted',
  'organization_usage_limit_exceeded',
  'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded',
  'api_key_spend_limit_exceeded',
]);

/** Use only normalized status and exact codes. The setup never renders remote error text. */
function classifyValidationFailure(err: unknown): Exclude<ValidationReason, 'ok'> {
  if (!(err instanceof LlmProviderError)) return 'other';
  const { code, kind, provider, status } = err.llmError;
  if (
    status === 402 ||
    (status === 429 &&
      provider === 'openai' &&
      code !== undefined &&
      OPENAI_ACCOUNT_LIMIT_CODES.has(code))
  ) {
    return 'account_limit';
  }
  if (status === 403) return 'permission';
  if (status === 404 || (status === 400 && code === 'model_not_found')) return 'test_target';
  if (status === 400) return 'request_rejected';
  if (kind === 'auth') return 'auth';
  if (kind === 'rate_limit') return 'rate_limit';
  return isRetryable(kind) ? 'network' : 'other';
}

/**
 * The provider ids whose key is **guaranteed** needed by a parsed workflow — the **primary**
 * `provider` (the authored `agent.provider`, never derived from the model) of every inline agent
 * referenced by an `agent` node. Powers the `relavium run` key pre-flight so a missing key is a clean
 * exit-2 invocation error rather than a mid-run failure, and is deliberately a **strict subset** of
 * the keys a run might touch so it can never false-fail a valid run:
 *
 * - A missing **primary** key is fatal at the first attempt — `auth` is not in `RETRYABLE_KINDS`
 *   (@relavium/llm), so the FallbackChain never fails over from it; the node fails regardless of any
 *   fallback. The primary key is therefore always required, so demanding it up-front is always correct.
 * - A **`fallback_chain`** provider's key is read lazily, only if the chain actually fails over to it
 *   (a retryable primary failure). A run whose primary succeeds never needs it — so it is **excluded**
 *   here (demanding it would false-fail that run); a genuinely-missing fallback key surfaces at runtime.
 * - A **`$ref`** / registry agent is **skipped**: the CLI cannot resolve external `.agent.yaml` agents
 *   from the authored graph at this boundary; the resolved agent key surfaces at runtime instead.
 * - A condition may bypass some nodes; only independently reachable nodes are checked before launch.
 */
export function neededProviderIds(
  def: WorkflowDefinition,
  effective: WorkflowDefinition = def,
  resolver?: ProviderResolver,
): ProviderId[] {
  // The caller's resolved definition supplies implicit dependency edges, but
  // only authored inline agent bindings participate in credential preflight.
  const guaranteed = def.workflow.nodes.some((node) => node.type === 'condition')
    ? unconditionallyReachableNodes(effective)
    : undefined;
  const inlineAgents = (def.workflow.agents ?? []).filter((agent): agent is Agent => 'id' in agent);
  const needed = new Set<ProviderId>();
  for (const node of def.workflow.nodes) {
    if (node.type !== 'agent' || (guaranteed !== undefined && !guaranteed.has(node.id))) continue;
    const agent = inlineAgents.find((candidate) => candidate.id === node.agent_ref);
    if (agent === undefined) continue;
    // An incompatible primary may be skipped before credentials at runtime.
    if (resolver !== undefined && !eligiblePrimaryForKeyProbe(agent, node, resolver)) continue;
    needed.add(agent.provider);
  }
  return [...needed];
}

interface UnavailableProviderConnection {
  readonly owner?: string;
  readonly provider: ProviderId;
  readonly model: string;
  readonly fallbackIndex?: number;
}

/** Check keyless adapter identity without resolving any credential. */
export function unavailableProviderConnection(
  agent: Pick<Agent, 'provider' | 'model' | 'fallback_chain'>,
  resolver: ProviderResolver,
): UnavailableProviderConnection | undefined {
  const unavailable = (provider: ProviderId, model: string): boolean =>
    !isBuiltInLlmProviderId(provider) && resolver.resolveProvider(provider, model)?.id !== provider;
  if (unavailable(agent.provider, agent.model))
    return { provider: agent.provider, model: agent.model };
  for (const [fallbackIndex, fallback] of (agent.fallback_chain ?? []).entries()) {
    if (unavailable(fallback.provider, fallback.model))
      return { provider: fallback.provider, model: fallback.model, fallbackIndex };
  }
  return undefined;
}

export function unavailableProviderMessage(
  connection: UnavailableProviderConnection,
  surface: Surface | 'resumed-chat',
  advisory?: string,
): string {
  const role = connection.fallbackIndex === undefined ? 'Provider' : 'Fallback provider';
  const state = `${role} '${connection.provider}' has no active connection.`;
  const repair =
    surface === 'resumed-chat'
      ? 'Open /models, select an available model and choose This chat.'
      : unavailableProviderRepair(surface, connection.provider);
  return advisory === undefined ? `${state} ${repair}` : `${state} ${advisory} ${repair}`;
}

function inspectWorkflowPlan(
  agent: Agent,
  node: Extract<WorkflowDefinition['workflow']['nodes'][number], { type: 'agent' }>,
  resolve: ModelPlanResolver,
) {
  const entries = modelPlanEntries(
    agent,
    workflowPrimaryAttempts(agent, node),
    node.model ?? agent.model,
  );
  let primary: LlmProvider | undefined;
  for (const entry of entries) {
    const adapter = resolve(Object.freeze({ owner: node.id, entries, entry }));
    if (adapter?.id !== entry.provider)
      return {
        unavailable: {
          owner: node.id,
          provider: entry.provider,
          model: entry.model,
          ...(entry.index === 0 ? {} : { fallbackIndex: entry.index - 1 }),
        },
        primary: undefined,
      };
    if (entry.index === 0) primary = adapter;
  }
  return { unavailable: undefined, primary };
}

/** Keep one keyless eligibility view for startup and for selective MCP acquisition. */
export function unavailableWorkflowProviderConnections(
  definition: WorkflowDefinition,
  resolver: ProviderResolver,
): ReadonlyMap<string, UnavailableProviderConnection> {
  const unavailable = new Map<string, UnavailableProviderConnection>();
  const bound = new Map<string, Agent>();
  for (const agent of definition.workflow.agents ?? []) {
    if ('$ref' in agent) continue;
    bound.set(agent.id, agent);
  }
  for (const node of definition.workflow.nodes) {
    if (node.type !== 'agent') continue;
    const agent = bound.get(node.agent_ref);
    if (agent === undefined) continue;
    const connection =
      resolver.resolveModelEntry === undefined
        ? unavailableProviderConnection({ ...agent, model: node.model ?? agent.model }, resolver)
        : inspectWorkflowPlan(agent, node, resolver.resolveModelEntry).unavailable;
    if (connection !== undefined) unavailable.set(node.id, connection);
  }
  return unavailable;
}

export function unavailableWorkflowAgents(
  definition: WorkflowDefinition,
  unavailable: ReadonlyMap<string, UnavailableProviderConnection>,
): ReadonlySet<string> {
  const blocked = new Set<string>();
  const usable = new Set<string>();
  for (const node of definition.workflow.nodes) {
    if (node.type !== 'agent') continue;
    (unavailable.has(node.id) ? blocked : usable).add(node.agent_ref);
  }
  for (const agent of usable) blocked.delete(agent);
  return blocked;
}

interface RequiredConnection {
  readonly nodeId: string;
  readonly connection: UnavailableProviderConnection;
  readonly divergentBranches?: true;
}

/** Check required portable bindings before credential probes or tool connections. */
export function assertRequiredProviderConnections(
  definition: WorkflowDefinition,
  unavailable: ReadonlyMap<string, UnavailableProviderConnection>,
  advisories: readonly WorkflowIssue[],
  surface: Surface,
): void {
  if (unavailable.size === 0) return;
  const blocked = new Map<string, RequiredConnection>();
  for (const node of definition.workflow.nodes) {
    if (node.type !== 'agent') continue;
    const connection = unavailable.get(node.id);
    if (connection !== undefined) blocked.set(node.id, { nodeId: node.id, connection });
  }
  if (blocked.size === 0) return;
  const required = definition.workflow.nodes.some((node) => node.type === 'condition')
    ? requiredAcrossBranches(buildRunPlan(definition), blocked)
    : blocked.values().next().value;
  if (required === undefined) return;

  const { connection, nodeId } = required;
  const slot =
    connection.fallbackIndex === undefined
      ? 'model'
      : `fallback_chain[${connection.fallbackIndex}].model`;
  const field = `node \`${nodeId}\`.${slot}`;
  const advisory = advisories.find((issue) => issue.field === field)?.message;
  const explanation =
    required.divergentBranches === true
      ? `Every possible branch requires an unavailable provider. One affected node is '${nodeId}'.`
      : `Node '${nodeId}' cannot run.`;
  throw new CliError(
    'invalid_invocation',
    `${explanation} ${unavailableProviderMessage(connection, surface, advisory)}`,
  );
}

/** Carry a proof back through the graph once. All alternatives of a condition
 * must encounter a disconnected node before the condition becomes blocked. */
function requiredAcrossBranches(
  plan: RunPlan,
  blocked: Map<string, RequiredConnection>,
): RequiredConnection | undefined {
  // Index only mixed vertices. Follow each eligible edge at most once
  // while preserving the authored order of blocked dependents.
  const routes = new Map<string, ReadonlySet<string>>();
  for (const vertex of plan.vertices.values()) {
    if (vertex.routingDependencies) routes.set(vertex.id, new Set(vertex.routingDependencies));
  }
  for (const id of plan.order.toReversed()) {
    const vertex = plan.vertices.get(id);
    if (vertex === undefined) continue;
    const config = vertex.config;
    let required = blocked.get(id);
    if (config.kind === 'condition') {
      // An unmatched condition without a default fails; it has no alternate outgoing path.
      const firstTarget = config.node.default ?? config.node.branches[0]?.target_node;
      const firstProof = firstTarget === undefined ? undefined : blocked.get(firstTarget);
      if (firstProof !== undefined) {
        required = firstProof;
        for (const branch of config.node.branches) {
          const proof = blocked.get(branch.target_node);
          if (proof === undefined) {
            required = undefined;
            break;
          }
          if (proof.nodeId !== firstProof.nodeId || proof.divergentBranches === true)
            required = { ...firstProof, divergentBranches: true };
        }
      }
    } else if (required === undefined) {
      const dependent = vertex.dependents.find(
        (candidate) => blocked.has(candidate) && (routes.get(candidate)?.has(id) ?? true),
      );
      if (dependent !== undefined) required = blocked.get(dependent);
    }
    if (required === undefined) continue;
    if (
      vertex.dependencies.length === 0 &&
      !(config.kind === 'agent' && config.resolvedAgent === undefined)
    )
      return required;
    blocked.set(id, required);
  }
  return undefined;
}

/** Keep an unavailable connection fenced until a new host can acquire its complete tool grant. */
export function retainUnavailableProviders(
  resolver: ProviderResolver,
  connections: Iterable<UnavailableProviderConnection>,
): ProviderResolver {
  const unavailable = new Set<string>();
  const ordered = new Set<string>();
  for (const { owner, provider, model, fallbackIndex } of connections) {
    if (owner === undefined) unavailable.add(JSON.stringify([provider, model]));
    else
      ordered.add(
        JSON.stringify([
          owner,
          fallbackIndex === undefined ? 0 : fallbackIndex + 1,
          provider,
          model,
        ]),
      );
  }
  if (unavailable.size === 0 && ordered.size === 0) return resolver;
  return {
    ...resolver,
    ...(resolver.resolveModelEntry === undefined
      ? {}
      : {
          resolveModelEntry: (request: Parameters<ModelPlanResolver>[0]) =>
            unavailable.has(JSON.stringify([request.entry.provider, request.entry.model])) ||
            (request.operation === undefined &&
              ordered.has(
                JSON.stringify([
                  request.owner,
                  request.entry.index,
                  request.entry.provider,
                  request.entry.model,
                ]),
              ))
              ? undefined
              : resolver.resolveModelEntry?.(request),
        }),
    resolveProvider: (provider, model, selected) =>
      unavailable.has(JSON.stringify([provider, model]))
        ? undefined
        : resolver.resolveProvider(provider, model, selected),
  };
}

function eligiblePrimaryForKeyProbe(
  agent: Agent,
  node: Extract<WorkflowDefinition['workflow']['nodes'][number], { type: 'agent' }>,
  resolver: ProviderResolver,
): boolean {
  const provider =
    resolver.resolveModelEntry === undefined
      ? resolver.resolveProvider(agent.provider, node.model ?? agent.model)
      : inspectWorkflowPlan(agent, node, resolver.resolveModelEntry).primary;
  if (provider === undefined) return false;
  // The shared capability gate always admits text-only output. An unknown model
  // or custom endpoint can still dispatch it and needs its primary credential.
  const tools = node.tools ?? agent.tools ?? [];
  if (
    tools.length > 0 &&
    (!provider.supports.tools ||
      nativeToolRestriction(
        agent.provider,
        node.model ?? agent.model,
        provider.officialProtocol,
        resolver.endpointKind?.(agent.provider) !== 'custom',
      ) !== undefined)
  )
    return false;
  // Output media capability is also evaluated by the runtime adapter and catalog.
  // Defer a non-text request here rather than demanding the key for a skipped candidate.
  if (node.output_modalities?.some((modality) => modality !== 'text') === true) return false;
  return true;
}

/**
 * A node is reachable independent of branch selection when it is a source or
 * has a live incoming path independent of conditions. Use the compiled graph
 * (including implicit parallel and data edges), not just authored edges.
 */
function unconditionallyReachableNodes(def: WorkflowDefinition): ReadonlySet<string> {
  const plan = buildRunPlan(def);
  const reachable = new Set<string>();
  for (const id of plan.order) {
    const vertex = plan.vertices.get(id);
    if (vertex === undefined) continue;
    if (
      (vertex.dependencies.length === 0 &&
        !(vertex.config.kind === 'agent' && vertex.config.resolvedAgent === undefined)) ||
      (vertex.routingDependencies ?? vertex.dependencies).some(
        (dependency) => reachable.has(dependency) && conditionAlwaysSelects(plan, dependency, id),
      )
    )
      reachable.add(id);
  }
  return reachable;
}

function conditionAlwaysSelects(plan: RunPlan, dependency: string, target: string): boolean {
  const node = plan.vertices.get(dependency)?.config.node;
  return (
    node?.type !== 'condition' ||
    (node.default === target && node.branches.every((branch) => branch.target_node === target))
  );
}

/** Options threading the provider registry (for custom endpoints) into the resolver — all optional so the pre-S9
 *  callers (and tests) that pass none keep the static default-endpoint behavior. */
export interface ProviderResolverOptions {
  /** The provider registry — a row carrying a CUSTOM `base_url` (≠ the known default) rebinds its provider's
   *  adapter to a validated per-provider endpoint (2.5.G S9, ADR-0065 §3–4). Absent ⇒ default endpoints only. */
  readonly providerStore?: Pick<ProviderStore, 'list'> & Partial<Pick<ProviderStore, 'get'>>;
  /** The SSRF-validated `fetch` custom endpoints egress through — injectable so a test drives a fake `EgressDeps`.
   *  Default: {@link createValidatedFetch} over Node's real DNS + pinned-HTTPS connect. */
  readonly validatedFetch?: FetchLike;
  /** Absent on scripting paths: eligible standard variables are used directly. Interactive hosts share one policy. */
  readonly standardEnvPolicy?: Pick<StandardEnvKeyPolicy, 'allows'>;
  readonly credentialSurface?: Surface;
  readonly reviewedRoutes?: Omit<ReviewedModelResolverOptions, 'env'>;
}

export function createProviderResolver(
  env: Readonly<Record<string, string | undefined>> = process.env,
  keychain?: KeychainStore,
  options: ProviderResolverOptions = {},
): ProviderResolver {
  const reviewed =
    options.reviewedRoutes === undefined
      ? undefined
      : createReviewedModelResolver({
          ...options.reviewedRoutes,
          env,
          interactiveChat:
            options.credentialSurface === 'home' || options.credentialSurface === 'standalone-chat',
        });
  // Keyless adapters built once and reused; the key is injected per call via `keyFor`. The default provider→adapter
  // mapping lives in the seam package (`@relavium/llm`); a stored CUSTOM `base_url` (ADR-0065 §3) rebinds its
  // provider's adapter to a validated per-provider endpoint here.
  const adapters: Record<BuiltInProviderId, LlmProvider> = { ...defaultProviders() };
  const officialContext = (id: BuiltInProviderId): string =>
    `Official endpoint: ${new URL(KNOWN_PROVIDERS[id].baseUrl).origin}`;
  const endpointContexts: Record<BuiltInProviderId, string> = {
    anthropic: officialContext('anthropic'),
    openai: officialContext('openai'),
    gemini: officialContext('gemini'),
    deepseek: officialContext('deepseek'),
  };
  // Endpoint identity comes from the same adapter factory that lowers the wire cap (ADR-0101).
  const endpointBases: Record<BuiltInProviderId, string | undefined> = {
    anthropic: KNOWN_PROVIDERS.anthropic.baseUrl,
    openai: KNOWN_PROVIDERS.openai.baseUrl,
    gemini: KNOWN_PROVIDERS.gemini.baseUrl,
    deepseek: KNOWN_PROVIDERS.deepseek.baseUrl,
  };
  const discoveryBases: Partial<Record<BuiltInProviderId, string>> = {};
  const storedProviders = options.providerStore?.list() ?? [];
  const configuredRows = new Map(storedProviders.map((row) => [row.name, row]));
  // Hosts can return the same mutable record from list() and get().
  // Keep the destination bound to the adapter's construction-time values.
  const configuredEndpoints = new Map(
    storedProviders.map(({ name, id, baseUrl }) => [name, { id, baseUrl }]),
  );
  applyCustomEndpoints(
    adapters,
    options,
    storedProviders,
    endpointContexts,
    endpointBases,
    discoveryBases,
  );
  const matchesEndpoint = (
    id: BuiltInProviderId,
    current: StoredProviderRow | undefined,
  ): boolean => {
    // A registration can be edited in place. Bind custody to the destination
    // captured at adapter construction, including its API path.
    const original = configuredEndpoints.get(id);
    const official = KNOWN_PROVIDERS[id].baseUrl;
    const originalBase = original?.baseUrl ?? official;
    const currentBase = current?.baseUrl ?? official;
    return (
      originalBase === currentBase && (original?.id === current?.id || originalBase === official)
    );
  };
  const registration = (id: BuiltInProviderId) =>
    options.providerStore?.get === undefined
      ? configuredRows.get(id)
      : options.providerStore.get(id);
  const endpointCurrent = (id: BuiltInProviderId) => matchesEndpoint(id, registration(id));
  const interruptedRow = (id: BuiltInProviderId, row: StoredProviderRow | undefined) => {
    return (
      row?.nativeBindingPending === true ||
      (row?.apiKeyKeychainRef === id + ':default' && row.nativeBindingRevision === 0)
    );
  };
  // One coherent row per side of the native call. Copy scalars before
  // crossing the host boundary, even if a host mutates its row in place.
  const credentialState = (id: BuiltInProviderId) => {
    const row = registration(id);
    return {
      current: matchesEndpoint(id, row),
      interrupted: interruptedRow(id, row),
      owner: row?.id,
      reference: row?.apiKeyKeychainRef,
      revision: row?.nativeBindingRevision,
      active: row?.isActive,
    };
  };
  // A private key-bearing result never crosses the observation boundary. Every entry point uses the
  // same current-value resolution so consent cannot be bypassed by keyFor/hasKey or a replacement host.
  const resolveKey = (
    id: ProviderId,
  ): {
    readonly key?: string;
    readonly changed?: 'address' | 'account';
    readonly observation: ProviderKeyAvailability;
  } => {
    if (!isBuiltInLlmProviderId(id))
      return { observation: { status: 'missing', keychainHealth: 'unknown' } };
    const before = credentialState(id);
    if (!before.current)
      return { changed: 'address', observation: { status: 'missing', keychainHealth: 'unknown' } };
    // No environment fallback may disguise a pending OS key replacement.
    if (before.interrupted)
      return { observation: { status: 'repair-required', keychainHealth: 'unknown' } };
    let keychainHealth: KeychainHealth = keychain === undefined ? 'not-configured' : 'available';
    if (keychain !== undefined) {
      let fromKeychain: string | null = null;
      try {
        fromKeychain = keychain.get(keychainAccount(id));
      } catch (err) {
        // Genuine backend unavailability permits env fallback. Unexpected native faults stay faults.
        if (!(err instanceof KeychainUnavailableError)) throw err;
        keychainHealth = 'unavailable';
      }
      const after = credentialState(id);
      if (!after.current)
        return { changed: 'address', observation: { status: 'missing', keychainHealth } };
      if (after.interrupted) return { observation: { status: 'repair-required', keychainHealth } };
      if (
        before.owner !== after.owner ||
        before.reference !== after.reference ||
        before.revision !== after.revision ||
        before.active !== after.active
      )
        return { changed: 'account', observation: { status: 'missing', keychainHealth } };
      if (fromKeychain !== null && fromKeychain !== '') {
        return {
          key: fromKeychain,
          observation: {
            status: 'usable',
            source: { kind: 'keychain', label: 'OS keychain' },
            keychainHealth,
          },
        };
      }
    }
    return resolveEnvironment(id, keychainHealth);
  };
  const resolveEnvironment = (
    id: BuiltInProviderId,
    keychainHealth: KeychainHealth,
  ): { readonly key?: string; readonly observation: ProviderKeyAvailability } => {
    const relaviumName = providerKeyEnvVar(id);
    const fromEnv = env[relaviumName];
    if (fromEnv !== undefined && fromEnv !== '') {
      return {
        key: fromEnv,
        observation: {
          status: 'usable',
          source: { kind: 'relavium-env', name: relaviumName },
          keychainHealth,
        },
      };
    }
    const standardName = STANDARD_PROVIDER_KEY_ENV_VARS[id];
    const fromStandard = env[standardName];
    if (fromStandard !== undefined && fromStandard !== '') {
      const source: StandardEnvKeySource = { kind: 'standard-env', name: standardName };
      if (adapters[id].customEndpoint === true) {
        return { observation: { status: 'ineligible-custom-endpoint', source, keychainHealth } };
      }
      if (
        options.standardEnvPolicy !== undefined &&
        !options.standardEnvPolicy.allows(id, standardName)
      ) {
        return { observation: { status: 'present-standard-not-allowed', source, keychainHealth } };
      }
      return { key: fromStandard, observation: { status: 'usable', source, keychainHealth } };
    }
    return {
      observation: {
        status: keychainHealth === 'unavailable' ? 'unavailable' : 'missing',
        keychainHealth,
      },
    };
  };
  // Capture one binding per resolved plan. A reseat can acquire a fresh revision, while
  // an existing tool interaction must never silently acquire the replacement account.
  const bound = new Map<BuiltInProviderId, LlmProvider>();
  const salt = randomBytes(32);
  const fingerprint = (source: ProviderKeySource['kind'], key: string) =>
    createHmac('sha256', salt).update(source).update('\0').update(key).digest('hex');
  const matches = (source: ProviderKeySource['kind'], proof: string) => (key: string) =>
    fingerprint(source, key) === proof;
  const binding = (id: BuiltInProviderId) => {
    const row = registration(id);
    return {
      reference: row?.apiKeyKeychainRef,
      identity: JSON.stringify([
        id,
        row?.id,
        row?.nativeBindingRevision,
        row?.nativeBindingPending,
        row?.isActive,
      ]),
      active:
        row?.isActive !== false &&
        row?.nativeBindingPending !== true &&
        (row?.apiKeyKeychainRef === undefined ||
          (row.apiKeyKeychainRef === id + ':default' && row.nativeBindingRevision !== 0)),
    };
  };
  // This metadata path is disjoint from every synchronous permission,
  // credential and recipient check. A local change token cannot observe
  // an external OS edit, so even a current sample is advisory only.
  const display = keychain?.display;
  let presence: ReturnType<typeof displayPresence> | undefined;
  const sampleForDisplay: NonNullable<ProviderResolver['sampleForDisplay']> = async (
    id,
    signal,
  ) => {
    if (!display || signal.aborted || !isBuiltInLlmProviderId(id) || !endpointCurrent(id))
      return () => undefined;
    const generation = display.generation();
    const snapshot = binding(id);
    const valid = () => {
      if (signal.aborted || generation !== display.generation() || !endpointCurrent(id))
        return false;
      const current = binding(id);
      return snapshot.identity === current.identity && snapshot.reference === current.reference;
    };
    if (!snapshot.active) {
      let consumed = false;
      return () => {
        if (consumed) return;
        consumed = true;
        return valid() && interruptedRow(id, registration(id))
          ? { status: 'repair-required', keychainHealth: 'unknown' }
          : undefined;
      };
    }
    const revision = JSON.stringify([snapshot.identity, snapshot.reference]);
    presence ??= displayPresence(display);
    let sample = await presence(keychainAccount(id), revision, signal, valid);
    return () => {
      const status = sample;
      sample = undefined;
      if (status === undefined || !valid()) return;
      if (status === 'present')
        return {
          status: 'usable',
          source: { kind: 'keychain', label: 'OS keychain' },
          keychainHealth: 'available',
        };
      return resolveEnvironment(id, status === 'absent' ? 'available' : 'unavailable').observation;
    };
  };
  // A fresh adapter (for example an auxiliary call after reconfiguration)
  // still belongs to the original session and cannot establish a new account.
  const sessions = new Map<BuiltInProviderId, WeakMap<object, string>>();
  const resolveNative = (id: BuiltInProviderId): LlmProvider => {
    const { identity: attemptBinding, active } = binding(id);
    const previous = bound.get(id);
    if (previous?.attemptBinding === attemptBinding) return previous;
    const observed = sessions.get(id) ?? new WeakMap<object, string>();
    sessions.set(id, observed);
    const recipient = (source: ProviderKeySource['kind'], key: string) =>
      JSON.stringify([attemptBinding, fingerprint(source, key)]);
    const adapter: LlmProvider = {
      ...adapters[id],
      attemptBinding,
      recipientCurrent: (lifetime) => {
        const before = observed.get(lifetime);
        if (before === undefined) return true;
        const current = binding(id);
        if (!current.active || current.identity !== attemptBinding) return false;
        const live = resolveKey(id);
        return (
          live.observation.status === 'usable' &&
          live.key !== undefined &&
          recipient(live.observation.source.kind, live.key) === before
        );
      },
      credentialCurrent: (key, lifetime) => {
        const live = resolveKey(id);
        if (!active || live.key !== key || live.observation.status !== 'usable') return false;
        const current = binding(id);
        if (!current.active || current.identity !== attemptBinding) return false;
        if (lifetime !== undefined) {
          // Unpublished environment changes and external OS edits do not advance the DB revision.
          // A weak, process-private comparison never enters adapter metadata or diagnostics.
          const identity = recipient(live.observation.source.kind, key);
          const before = observed.get(lifetime);
          if (before !== undefined && before !== identity) return false;
          observed.set(lifetime, identity);
        }
        return true;
      },
    };
    bound.set(id, adapter);
    return adapter;
  };
  const guardedNative: NonNullable<Parameters<typeof nativeCatalogProvider>[4]> = new Map();
  const resolveProvider: ProviderResolver['resolveProvider'] = (id, model, selected) => {
    if (!isBuiltInLlmProviderId(id)) return reviewed?.(id, model, selected);
    // A named route is never an instruction to use the built-in default.
    return selected === undefined
      ? nativeCatalogProvider(
          options.reviewedRoutes?.home,
          id,
          model,
          () => resolveNative(id),
          guardedNative,
        )
      : undefined;
  };
  const resolver: ProviderResolver = {
    endpointCurrent,
    endpointSha256: (id) => {
      if (!endpointCurrent(id)) return undefined;
      const base = discoveryBases[id] ?? endpointBases[id];
      return base === undefined
        ? undefined
        : createHash('sha256').update(new URL(base).href).digest('hex');
    },
    resolveProvider,
    resolveModelEntry: (request) => {
      if (!isModelOccurrence(request)) return undefined;
      const { provider, model } = request.entry;
      if (isBuiltInLlmProviderId(provider) && !endpointCurrent(provider)) return undefined;
      return resolveProvider(provider, model, request.selected);
    },
    ...(reviewed === undefined
      ? {}
      : {
          inspectReviewedRoute: reviewed.inspectRoute,
          captureWorkerAccount: reviewed.captureWorkerAccount,
          inspectReviewedInventory: reviewed.inspectInventory,
          inspectReviewedDiscoveryRoute: reviewed.inspectDiscovery,
          refreshReviewedModels: reviewed.refreshReviewedModels,
          inspectModelPrice: reviewed.inspectPrice,
          inspectModelEffort: reviewed.inspectEffort,
          inspectModelTools: reviewed.inspectTools,
          inspectModelDeployment: reviewed.inspectModel,
        }),
    endpointKind: (id) =>
      !isBuiltInLlmProviderId(id) || adapters[id].customEndpoint === true ? 'custom' : 'official',
    endpointContext: (id) =>
      isBuiltInLlmProviderId(id) ? endpointContexts[id] : 'Endpoint unavailable.',
    endpointBaseIdentity: (id) => (isBuiltInLlmProviderId(id) ? endpointBases[id] : undefined),
    discoveryBaseUrl: (id) => discoveryBases[id] ?? KNOWN_PROVIDERS[id].baseUrl,
    captureConnection: (id, deployment) => {
      const read = () => {
        if (isBuiltInLlmProviderId(id)) {
          if (deployment !== undefined) return undefined;
          const live = resolveKey(id);
          const current = binding(id);
          if (!current.active || live.key === undefined || live.observation.status !== 'usable')
            return undefined;
          return JSON.stringify([
            current.identity,
            fingerprint(live.observation.source.kind, live.key),
          ]);
        }
        if (deployment === undefined || deployment.provider !== id) return undefined;
        const current = reviewed?.inspectRoute(id, deployment.route);
        if (current?.routeKey !== deployment.routeKey) return undefined;
        return JSON.stringify([
          current.providerUuid,
          current.routeId,
          current.routeKey,
          current.definitionSha256,
          current.draftRevision,
          current.approvalRevision,
          current.bindingRevision,
        ]);
      };
      const expected = read();
      if (expected === undefined) return undefined;
      return () => {
        try {
          return read() === expected;
        } catch {
          return false;
        }
      };
    },
    captureCredential: (id, source) => {
      const live = resolveKey(id);
      if (
        live.observation.status !== 'usable' ||
        live.observation.source.kind !== source ||
        live.key === undefined
      )
        return undefined;
      return matches(source, fingerprint(source, live.key));
    },
    keyFor: (id, observeSource) => {
      if (reviewed !== undefined && !isBuiltInLlmProviderId(id)) return '';
      const result = resolveKey(id);
      if (result.changed)
        throw new CliError(
          'invalid_invocation',
          'This provider ' + result.changed + ' changed. Reopen Relavium before using it.',
        );
      if (result.key === undefined) {
        throw new CliError(
          'invalid_invocation',
          providerKeyAvailabilityMessage(id, result.observation, options.credentialSurface),
        );
      }
      if (result.observation.status === 'usable') observeSource?.(result.observation.source.kind);
      return result.key;
    },
    hasKey: (id) => resolveKey(id).key !== undefined,
    availability: (id) => resolveKey(id).observation,
    ...(display ? { sampleForDisplay } : {}),
    ...(options.credentialSurface === undefined
      ? {}
      : { credentialSurface: options.credentialSurface }),
  };
  if (resolver.hasKey && resolver.captureConnection)
    nativePairs.set(resolver.hasKey, resolver.captureConnection);
  return resolver;
}

/** A confirmed recipient must survive a rebuild and the asynchronous wait
 * for a credential. Reviewed routes enforce their own scoped spend check. */
export function retainConnection(
  resolver: ProviderResolver,
  id: ProviderId,
  current: () => boolean,
): ProviderResolver {
  const guard = (provider: LlmProvider | undefined): LlmProvider | undefined => {
    if (provider?.id !== id) return provider;
    if (!current()) return undefined;
    if (!isBuiltInLlmProviderId(id)) return provider;
    return {
      ...provider,
      credentialCurrent: (key, lifetime) =>
        current() && provider.credentialCurrent?.(key, lifetime) !== false,
      recipientCurrent: (lifetime) => current() && provider.recipientCurrent?.(lifetime) !== false,
    };
  };
  return {
    ...resolver,
    resolveProvider: (provider, model, selected) =>
      guard(resolver.resolveProvider(provider, model, selected)),
    ...(resolver.resolveModelEntry === undefined
      ? {}
      : {
          resolveModelEntry: (intent: Parameters<ModelPlanResolver>[0]) =>
            guard(resolver.resolveModelEntry?.(intent)),
        }),
  };
}

/** One `providerStore.list()` row. Derived so no new import is needed. */
type StoredProviderRow = ReturnType<ProviderStore['list']>[number];

/**
 * Rebind a provider's adapter to a validated CUSTOM-endpoint adapter when its stored row carries a `base_url` that
 * differs from the known default (2.5.G S9, ADR-0065 §3–4). Only **OpenAI-compatible** (`openai`/`deepseek`) is
 * supported this round; `provider add` refuses a custom `base_url` on `anthropic`/`gemini`, so a stored one on them
 * refuses dispatch and discovery until repaired. The custom endpoint's egress rides the host's **SSRF-validated fetch**
 * (`connectValidated`), and the adapter's construction-time `assertHttpsBaseUrl` (HTTPS + private-range + no-creds)
 * gate re-validates the URL. A `base_url` that fails that gate makes the provider **refuse every call** (`CR-80`)
 * rather than crashing resolver creation for EVERY command — the fail-fast refusal is at `provider add`; this is
 * the defensive net for a pre-S9 / tampered row.
 */
function applyCustomEndpoints(
  adapters: Record<BuiltInProviderId, LlmProvider>,
  options: ProviderResolverOptions,
  storedProviders: readonly StoredProviderRow[],
  endpointContexts: Record<BuiltInProviderId, string>,
  endpointBases: Record<BuiltInProviderId, string | undefined>,
  discoveryBases: Partial<Record<BuiltInProviderId, string>>,
): void {
  // Built lazily, ONCE, and only if a row actually needs it — memoized in this closure so a row-level helper can
  // reuse the same validated fetch without each row rebuilding it.
  let validatedFetch: FetchLike | undefined;
  const getValidatedFetch = (): FetchLike =>
    (validatedFetch ??= options.validatedFetch ?? createValidatedFetch());
  for (const row of storedProviders) {
    applyCustomEndpointForRow(
      row,
      adapters,
      getValidatedFetch,
      endpointContexts,
      endpointBases,
      discoveryBases,
    );
  }
}

/** Rebind ONE stored row to a custom OpenAI-compatible adapter, or leave the default adapter standing. */
function applyCustomEndpointForRow(
  row: StoredProviderRow,
  adapters: Record<BuiltInProviderId, LlmProvider>,
  getValidatedFetch: () => FetchLike,
  endpointContexts: Record<BuiltInProviderId, string>,
  endpointBases: Record<BuiltInProviderId, string | undefined>,
  discoveryBases: Partial<Record<BuiltInProviderId, string>>,
): void {
  const id = KNOWN_PROVIDER_IDS.find((known) => known === row.name);
  if (id === undefined) return; // this lane only owns legacy built-in connections
  const baseURL = row.baseUrl;
  if (baseURL === KNOWN_PROVIDERS[id].baseUrl) return; // the default endpoint — keep the default adapter
  try {
    if (id !== 'openai' && id !== 'deepseek')
      throw new InvalidBaseUrlError('', 'This provider does not support a custom endpoint');
    const fetch = getValidatedFetch();
    adapters[id] = createCustomOpenAiProvider({
      providerId: id,
      baseURL,
      fetch,
      fetchChecksBeforeDispatch: isValidatedFetch(fetch),
    });
    endpointBases[id] = officialBaseIdentity(id, baseURL);
    discoveryBases[id] = baseURL;
    // Use the exact construction input, after the factory's admission/classification. Keeping this
    // private snapshot beside the adapter prevents a concurrent registry edit from changing its card.
    endpointContexts[id] =
      `${adapters[id].customEndpoint === true ? 'Custom' : 'Official'} endpoint: ${new URL(baseURL).origin}`;
  } catch (err) {
    // **A bad stored `base_url` fails CLOSED (`CR-80`).** This used to swallow the error and leave the DEFAULT
    // adapter standing, with a comment calling that "refuse the custom endpoint" — but the default adapter is
    // the OFFICIAL API. A user who pointed Relavium at an internal gateway, and whose stored row later drifted
    // to something non-HTTPS, private or credential-bearing, silently sent their prompts and their API key to
    // `api.openai.com` instead, with nothing on screen to say so. Falling back to the official endpoint is the
    // one outcome a rejected custom endpoint must never produce.
    //
    // Not a throw here: resolver construction runs for EVERY command, so throwing would make `relavium provider
    // list` — the command you would use to FIND the bad row — unusable. The provider becomes one that refuses
    // at the point of use instead, which is the earliest place the failure can be both loud and survivable.
    if (!(err instanceof InvalidBaseUrlError)) throw err;
    adapters[id] = refusingProvider(id, adapters[id], err);
    endpointContexts[id] = 'Custom endpoint configuration is invalid.';
    endpointBases[id] = undefined;
  }
}

/** Only an exact, credential-free official API base is a profile identity. */
function officialBaseIdentity(id: BuiltInProviderId, effectiveBase: string): string | undefined {
  if (/[?#]/u.test(effectiveBase)) return undefined;
  const effective = new URL(effectiveBase);
  if (effective.username || effective.password || effective.search || effective.hash)
    return undefined;
  const normalized = effective.origin + effective.pathname.replace(/\/$/u, '');
  return normalized === KNOWN_PROVIDERS[id].baseUrl ? normalized : undefined;
}

/**
 * A provider that refuses every call, standing in for one whose stored custom `base_url` was rejected (`CR-80`).
 *
 * `supports` is copied from the adapter it replaces rather than blanked: a capability flag is read to decide
 * whether to SEND tools or an image, and a blanked one would make a caller quietly drop the feature and then
 * succeed against a provider that was supposed to be unusable. Every path that matters ends at `generate` /
 * `stream`, and both throw.
 *
 * The message names the URL's SHAPE and never its value — `InvalidBaseUrlError` already summarises to
 * scheme+host, so an embedded `user:pass@` cannot survive into it — and it says which provider is refused and
 * how to fix the row. The optional seam methods are deliberately omitted: `contextLimit?` / `listModels?` /
 * `generateMedia?` are absent-means-unsupported, so a host degrades instead of crashing while enumerating.
 *
 * **Each arm fails the way its own signature promises**, which a first version got wrong by giving both the same
 * `(): never` thrower. `generate` is declared to return a `Promise`, so a caller may legitimately write
 * `.catch()` with no `try`; a synchronous throw escapes that and crashes the process instead of being handled —
 * a refusal that breaks the contract it is enforcing. It rejects instead. `stream` returns an `AsyncIterable`,
 * and a real adapter is an async generator whose failure surfaces at the first pull, so this mirrors that: the
 * call returns, and the error arrives where a `for await` is already positioned to catch it.
 */
function refusingProvider(
  id: ProviderId,
  replaced: LlmProvider,
  cause: InvalidBaseUrlError,
): LlmProvider {
  const override = id === 'openai' || id === 'deepseek' ? ' --base-url <url>' : '';
  const refusal = (): InvalidBaseUrlError =>
    new InvalidBaseUrlError(
      cause.url,
      `${cause.reason}. Refusing provider '${id}'. No request was sent to the official endpoint. Repair the saved address with \`relavium provider add ${id}${override}\``,
    );
  return {
    id,
    customEndpoint: true,
    supports: replaced.supports,
    generate: () => Promise.reject(refusal()),
    // An explicit `AsyncIterable` rather than an `async function*` that only throws: a generator with no
    // `yield` is a lint error, and silencing that would hide the fact that this iterable never yields — which
    // is the whole point of it. `next()` REJECTS, so the failure lands at the first pull, where a real
    // adapter's would, and a `for await` already sitting in a `try` catches it.
    stream: (): AsyncIterable<never> => ({
      [Symbol.asyncIterator]: (): AsyncIterator<never> => ({
        next: (): Promise<IteratorResult<never>> => Promise.reject(refusal()),
      }),
    }),
  };
}
