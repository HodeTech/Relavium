import { incident } from '../diagnostics/source.js';
import {
  UpstreamModelIdSchema,
  type ProviderDefinitionV1,
  type ProviderModelObservation,
} from '@relavium/shared/provider-definition';
import { SafeEgressError, type EgressDeps } from '@relavium/db';
import { containsResolvedCredential } from '@relavium/llm/scrub-secrets';

import { containsCredentialText } from './definition-text-safety.js';
import { ProviderRouteAdmissionError, type AdmittedProviderRoute } from './approved-route.js';
import {
  createProviderRouteTransport,
  ProviderRouteCapacityError,
  ProviderRouteDiagnosticsError,
} from './route-transport.js';
import type { FetchWorkOptions } from '../engine/validated-fetch.js';

export const MAX_CONCURRENT_ACCOUNT_CHECKS = 3;

const MAX_PAGES = 10;
const MAX_MODELS = 5_000;
const MAX_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_CURSOR_LENGTH = 768;
const MAX_DISCOVERY_MS = 10_000;
const DEFAULT_SHAPE = {
  'openai-chat': 'openai-data',
  'openai-responses': 'openai-data',
  'anthropic-messages': 'anthropic-data',
  gemini: 'gemini-models',
} as const;

const CAPABILITY_KEYS = [
  'streaming',
  'tools',
  'parallel_tools',
  'vision',
  'audio_input',
  'structured_output',
  'reasoning',
  'prompt_cache',
] as const;
type Capability = (typeof CAPABILITY_KEYS)[number];
type Transport = Parameters<typeof createProviderRouteTransport>[0];

type FailureReason =
  | 'cancelled'
  | 'deadline'
  | 'credential_refused'
  | 'credential_missing'
  | 'keychain_unavailable'
  | 'permission_denied'
  | 'quota_exhausted'
  | 'rate_limited'
  | 'route_busy'
  | 'unsafe_native_diagnostics'
  | 'unavailable'
  | 'operation_refused'
  | 'invalid_response'
  | 'limit_reached'
  | 'route_withdrawn'
  | 'route_changed';

export type RouteDiscovery =
  | { readonly kind: 'complete'; readonly models: readonly ProviderModelObservation[] }
  | {
      readonly kind: 'partial' | 'failed';
      readonly reason: FailureReason;
      readonly models: readonly ProviderModelObservation[];
    }
  | { readonly kind: 'unsupported' };

interface DiscoveryInput {
  readonly operation: 'discover' | 'generate' | 'probe';
  readonly route: Transport['route'];
  readonly discovery?: ProviderDefinitionV1['discovery'];
  readonly assertCurrent: Transport['assertCurrent'];
  readonly startConnection?: Exclude<Transport['startConnection'], undefined>;
  readonly readCredential?: Exclude<Transport['readCredential'], undefined>;
  readonly intranetAddresses?: Exclude<Transport['intranetAddresses'], undefined>;
  readonly limits?: Exclude<Transport['limits'], undefined>;
  readonly signal?: AbortSignal;
  readonly work?: FetchWorkOptions;
}

/** Capture the complete account evidence before any declaration or publication filter. */
export async function discoverApprovedProviderModels(
  connection: AdmittedProviderRoute,
  signal: AbortSignal,
  work?: FetchWorkOptions,
  beforeListing?: () => void,
) {
  if (
    !signal.aborted &&
    connection.operation === 'discover' &&
    connection.discovery !== undefined &&
    connection.discovery.enabled !== false
  )
    beforeListing?.();
  const limits = connection.limits;
  return discoverRouteModels({
    ...connection,
    limits: {
      ...(limits?.max_concurrency === undefined ? {} : { maxConcurrency: limits.max_concurrency }),
      ...(limits?.request_timeout_ms === undefined
        ? {}
        : { deadlineMs: limits.request_timeout_ms }),
      ...(limits?.stream_idle_ms === undefined ? {} : { idleMs: limits.stream_idle_ms }),
      ...(limits?.max_response_bytes === undefined ? {} : { maxBytes: limits.max_response_bytes }),
    },
    signal,
    ...(work === undefined ? {} : { work }),
  });
}

/** Only the current public roster or reviewed local declarations enter the existing UI. */
export function matchPublishedDiscovery<T extends RouteDiscovery>(
  result: T,
  connection: AdmittedProviderRoute,
  publishedIds?: ReadonlySet<string>,
): T {
  if (result.kind === 'unsupported') return result;
  const eligible =
    publishedIds ?? declaredRouteModelIds(connection.definition, connection.route.route);
  const matched = result.models.filter(({ id }) => eligible.has(id));
  return {
    ...result,
    models:
      publishedIds === undefined ? matched : matched.map(({ id }) => ({ id, capabilities: {} })),
  };
}

function declaredRouteModelIds(definition: ProviderDefinitionV1, route: string) {
  return new Set(
    (definition.models ?? [])
      .filter((model) => (model.route ?? 'default') === route)
      .map(({ id }) => id),
  );
}

class DiscoveryFailure extends Error {
  readonly reason: FailureReason;

  constructor(reason: FailureReason) {
    super('The model list could not be verified.');
    this.reason = reason;
  }
}

function own(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field !== undefined && 'value' in field ? field.value : undefined;
}

function pointer(value: unknown, path: string | undefined): unknown {
  if (path === undefined) return undefined;
  for (const key of path.slice(1).split('/'))
    value = own(value, key.replaceAll('~1', '/').replaceAll('~0', '~'));
  return value;
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function publicLabel(value: unknown, maxBytes: number): string | undefined {
  return typeof value === 'string' &&
    value.trim() !== '' &&
    !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value) &&
    Buffer.byteLength(value) <= maxBytes &&
    !containsCredentialText(value)
    ? value
    : undefined;
}

function modelFromWire(
  value: unknown,
  shape: NonNullable<ProviderDefinitionV1['discovery']>['shape'],
  fields: NonNullable<ProviderDefinitionV1['discovery']>['field_map'],
): ProviderModelObservation | undefined {
  const isGemini = shape === 'gemini-models';
  const rawId = pointer(value, fields?.id ?? (isGemini ? '/name' : '/id'));
  const id =
    isGemini && fields?.id === undefined && typeof rawId === 'string'
      ? rawId.replace(/^models\//u, '')
      : rawId;
  const parsed = UpstreamModelIdSchema.safeParse(id);
  if (!parsed.success || containsCredentialText(parsed.data)) return undefined;
  const name = publicLabel(
    pointer(value, fields?.name ?? (isGemini ? '/displayName' : '/display_name')),
    128,
  );
  const kind = publicLabel(pointer(value, fields?.kind), 64);
  const contextTokens = positiveInteger(pointer(value, fields?.context_tokens));
  // An input-only limit does not establish the whole context window.
  const reportedOutput = positiveInteger(
    pointer(value, fields?.max_output_tokens ?? (isGemini ? '/outputTokenLimit' : undefined)),
  );
  const maxOutputTokens =
    contextTokens !== undefined && reportedOutput !== undefined && reportedOutput > contextTokens
      ? undefined
      : reportedOutput;
  const capabilities: Partial<Record<Capability, boolean>> = {};
  for (const capability of CAPABILITY_KEYS) {
    const reported = pointer(value, fields?.[capability]);
    if (typeof reported === 'boolean') capabilities[capability] = reported;
  }
  return Object.freeze({
    id: parsed.data,
    ...(name === undefined ? {} : { name }),
    ...(kind === undefined ? {} : { kind }),
    ...(contextTokens === undefined ? {} : { contextTokens }),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    capabilities: Object.freeze(capabilities),
  });
}

// A reviewed field map describes model rows only. An unrecognized envelope
// may carry a continuation, partial result or error in a provider-specific field.
const ENVELOPE_FIELDS = {
  'openai-data': new Set(['object', 'data', 'has_more']),
  'anthropic-data': new Set(['data', 'has_more', 'first_id', 'last_id']),
  'gemini-models': new Set(['models', 'nextPageToken']),
};

function nextCursor(
  value: unknown,
  shape: NonNullable<NonNullable<ProviderDefinitionV1['discovery']>['shape']>,
  items: readonly unknown[],
): string | undefined {
  if (shape === 'bare-array') return undefined;
  if (
    typeof value !== 'object' ||
    value === null ||
    Object.keys(value).some((key) => !ENVELOPE_FIELDS[shape].has(key))
  )
    throw new DiscoveryFailure('invalid_response');
  const hasMore = own(value, 'has_more');
  if (shape === 'openai-data') {
    const object = own(value, 'object');
    if ((object !== undefined && object !== 'list') || (hasMore !== undefined && hasMore !== false))
      throw new DiscoveryFailure('invalid_response');
    return undefined;
  }
  if (shape === 'anthropic-data') {
    for (const [field, item] of [
      ['first_id', items.at(0)],
      ['last_id', items.at(-1)],
    ] as const) {
      const id = own(value, field);
      if (
        id !== undefined &&
        !(id === null && items.length === 0) &&
        (publicLabel(id, MAX_CURSOR_LENGTH) === undefined || id !== own(item, 'id'))
      )
        throw new DiscoveryFailure('invalid_response');
    }
    if (hasMore === false) return undefined;
    if (hasMore !== true || items.length === 0) throw new DiscoveryFailure('invalid_response');
  }
  const token = own(value, shape === 'gemini-models' ? 'nextPageToken' : 'last_id');
  if (shape === 'gemini-models' && token === undefined) return undefined;
  const cursor = publicLabel(token, MAX_CURSOR_LENGTH);
  if (cursor === undefined) throw new DiscoveryFailure('invalid_response');
  return cursor;
}

async function readInventoryJson(response: Response): Promise<unknown> {
  const bytes = await response.arrayBuffer();
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new DiscoveryFailure('invalid_response');
  }
}

function httpFailure(status: number): FailureReason {
  switch (status) {
    case 401:
      return 'credential_refused';
    case 402:
      return 'quota_exhausted';
    case 403:
      return 'permission_denied';
    case 429:
      return 'rate_limited';
    default:
      return 'unavailable';
  }
}

function failureReason(error: unknown, deadline: AbortSignal, signal?: AbortSignal): FailureReason {
  if (signal?.aborted === true) return 'cancelled';
  if (deadline.aborted) return 'deadline';
  if (error instanceof DiscoveryFailure) return error.reason;
  if (error instanceof ProviderRouteCapacityError) return 'route_busy';
  if (error instanceof ProviderRouteDiagnosticsError) return 'unsafe_native_diagnostics';
  if (error instanceof ProviderRouteAdmissionError) {
    if (
      error.reason === 'route_withdrawn' ||
      error.reason === 'credential_missing' ||
      error.reason === 'keychain_unavailable'
    )
      return error.reason;
    return 'route_changed';
  }
  if (error instanceof SyntaxError) return 'invalid_response';
  if (error instanceof SafeEgressError && error.code === 'too_large') return 'limit_reached';
  return 'unavailable';
}

/** A complete read-only inventory is the only result suitable for replacing an older observation. */
export async function discoverRouteModels(
  input: DiscoveryInput,
  deps?: EgressDeps,
): Promise<RouteDiscovery> {
  if (input.operation !== 'discover')
    return { kind: 'failed', reason: 'operation_refused', models: [] };
  if (input.discovery === undefined || input.discovery.enabled === false)
    return { kind: 'unsupported' };
  const config = input.discovery;
  const { route } = input;
  // Old EVREN approvals predate this field map. Only read restrictions on the exact gateway.
  const fields =
    config.field_map ??
    (route.provider === 'evren' &&
    route.route === 'default' &&
    route.scheme === 'https' &&
    route.host === 'evren-llmapi.ssyz.org.tr' &&
    route.port === 443 &&
    route.basePath === '/v1' &&
    route.protocol === 'openai-chat' &&
    (config.path ?? 'models').replace(/^\//u, '') === 'models'
      ? {
          context_tokens: '/context_length',
          tools: '/capabilities/tools',
          vision: '/capabilities/vision',
          reasoning: '/capabilities/thinking',
          structured_output: '/capabilities/response_format',
        }
      : undefined);
  const shape = config?.shape ?? DEFAULT_SHAPE[input.route.protocol];
  const path = '/' + (config?.path ?? 'models').replace(/^\//u, '');
  const cursorKey =
    shape === 'anthropic-data' ? 'after_id' : shape === 'gemini-models' ? 'pageToken' : undefined;
  const host = input.route.host.includes(':') ? `[${input.route.host}]` : input.route.host;
  const endpoint = `${input.route.scheme}://${host}:${input.route.port}${input.route.basePath}${path}`;
  const deadline = AbortSignal.timeout(MAX_DISCOVERY_MS);
  const signal = input.signal === undefined ? deadline : AbortSignal.any([deadline, input.signal]);
  const models = new Map<string, ProviderModelObservation>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let incomplete = false;
  let totalModels = 0;
  let credential: string | undefined;
  const readCredential = input.readCredential;
  try {
    const transport = createProviderRouteTransport(
      {
        ...input,
        ...(readCredential === undefined
          ? {}
          : {
              readCredential: async (signal: AbortSignal) => {
                const current = await readCredential(signal);
                if (credential !== undefined && current !== credential)
                  throw new ProviderRouteAdmissionError('route_changed');
                credential = current;
                return current;
              },
            }),
        operations: [
          { method: 'GET', path, ...(cursorKey === undefined ? {} : { queryKeys: [cursorKey] }) },
        ],
        limits: {
          ...(input.limits?.maxConcurrency === undefined
            ? {}
            : { maxConcurrency: input.limits.maxConcurrency }),
          deadlineMs: Math.min(input.limits?.deadlineMs ?? 10_000, 10_000),
          idleMs: Math.min(input.limits?.idleMs ?? 10_000, 10_000),
          maxBytes: Math.min(input.limits?.maxBytes ?? MAX_PAGE_BYTES, MAX_PAGE_BYTES),
        },
      },
      deps,
    );
    for (let page = 0; page < MAX_PAGES; page++) {
      signal.throwIfAborted();
      const url = new URL(endpoint);
      if (cursorKey !== undefined && cursor !== undefined) url.searchParams.set(cursorKey, cursor);
      const response = await transport(
        url,
        { signal, headers: { accept: 'application/json' } },
        input.work,
      );
      if (!response.ok) {
        await response.body?.cancel();
        await input.assertCurrent(signal);
        if (page === 0 && (response.status === 404 || response.status === 405))
          return { kind: 'unsupported' };
        throw new DiscoveryFailure(httpFailure(response.status));
      }
      const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (
        type !== 'application/json' ||
        response.status !== 200 ||
        response.headers.has('content-range') ||
        response.headers.has('link') ||
        [...response.headers.keys()].some((name) =>
          /^(?:x-)?(?:next(?:-page)?(?:-token|-cursor)?|has-more|continuation-token)$/iu.test(name),
        )
      ) {
        await response.body?.cancel();
        await input.assertCurrent(signal);
        throw new DiscoveryFailure('invalid_response');
      }
      const value = await readInventoryJson(response);
      await input.assertCurrent(signal);
      signal.throwIfAborted();
      const items =
        shape === 'bare-array' ? value : own(value, shape === 'gemini-models' ? 'models' : 'data');
      if (!Array.isArray(items)) throw new DiscoveryFailure('invalid_response');
      for (const item of items) {
        if (++totalModels > MAX_MODELS) throw new DiscoveryFailure('limit_reached');
        const model = modelFromWire(item, shape, fields);
        const leaksCredential =
          credential !== undefined && containsResolvedCredential(model, credential);
        if (model === undefined || leaksCredential || models.has(model.id)) incomplete = true;
        else models.set(model.id, model);
      }
      cursor = nextCursor(value, shape, items);
      if (cursor === undefined) {
        if (incomplete) throw new DiscoveryFailure('invalid_response');
        return { kind: 'complete', models: Object.freeze([...models.values()]) };
      }
      if (cursors.has(cursor) || (credential !== undefined && cursor.includes(credential)))
        throw new DiscoveryFailure('invalid_response');
      cursors.add(cursor);
    }
    throw new DiscoveryFailure('limit_reached');
  } catch (error) {
    const reason = failureReason(error, deadline, input.signal);
    if (reason === 'route_changed' || reason === 'cancelled')
      return { kind: 'failed', reason, models: [] };
    incident('discovery_failed');
    const rows = Object.freeze([...models.values()]);
    return { kind: rows.length === 0 ? 'failed' : 'partial', reason, models: rows };
  }
}
