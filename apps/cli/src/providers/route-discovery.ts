import {
  UpstreamModelIdSchema,
  type ProviderDefinitionV1,
  type ProviderModelObservation,
} from '@relavium/shared/provider-definition';
import {
  createProviderObservationStore,
  SafeEgressError,
  type Db,
  type EgressDeps,
} from '@relavium/db';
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

/** A checked account can confirm published or explicitly reviewed model IDs for this route. */
export async function discoverApprovedProviderModels(
  connection: AdmittedProviderRoute,
  signal: AbortSignal,
  work?: FetchWorkOptions,
  publishedIds?: ReadonlySet<string>,
) {
  const limits = connection.limits;
  const result = await discoverRouteModels({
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
  if (result.kind === 'unsupported') return result;
  const declared = declaredRouteModelIds(connection.definition, connection.route.route);
  // Keep evidence for locally reviewed IDs across publication changes. The public
  // result is intersected with the current catalog after the request.
  return {
    ...result,
    models: result.models.filter(({ id }) => declared.has(id) || publishedIds?.has(id) === true),
  };
}

export function matchPublishedDiscovery<T extends RouteDiscovery>(
  result: T,
  publishedIds?: ReadonlySet<string>,
): T {
  if (result.kind === 'unsupported' || publishedIds === undefined) return result;
  return {
    ...result,
    models: result.models
      .filter(({ id }) => publishedIds.has(id))
      .map(({ id }) => ({ id, capabilities: {} })),
  };
}

function declaredRouteModelIds(definition: ProviderDefinitionV1, route: string) {
  return new Set(
    (definition.models ?? [])
      .filter((model) => (model.route ?? 'default') === route)
      .map(({ id }) => id),
  );
}

export function recordReviewedProviderModels(
  db: Db,
  connection: AdmittedProviderRoute,
  result: RouteDiscovery,
  checkedAt: number,
  signal: AbortSignal,
  finishedAt = checkedAt,
): boolean {
  return (
    createProviderObservationStore(db).record(
      {
        providerUuid: connection.providerUuid,
        routeId: connection.route.route,
        approvalRevision: connection.approvalRevision,
        bindingRevision: connection.keyBindingRevision ?? 0,
      },
      {
        checkedAt,
        finishedAt,
        status: result.kind,
        ...('reason' in result ? { reason: result.reason } : {}),
        models: result.kind === 'unsupported' ? [] : result.models,
      },
      (tx) => connection.assertSnapshot(tx, signal),
    ) === 'stored'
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

function isTerminalCursor(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function nextCursor(
  value: unknown,
  shape: NonNullable<ProviderDefinitionV1['discovery']>['shape'],
): string | undefined {
  const hasMore = own(value, 'has_more');
  const token = own(value, 'nextPageToken');
  if (
    !isTerminalCursor(own(value, 'next_cursor')) ||
    (shape !== 'gemini-models' && !isTerminalCursor(token))
  )
    throw new DiscoveryFailure('invalid_response');
  if (shape === 'anthropic-data') {
    if (hasMore === false) return undefined;
    if (hasMore !== true) throw new DiscoveryFailure('invalid_response');
    const cursor = publicLabel(own(value, 'last_id'), MAX_CURSOR_LENGTH);
    if (cursor === undefined) throw new DiscoveryFailure('invalid_response');
    return cursor;
  }
  if (hasMore !== undefined && hasMore !== false) throw new DiscoveryFailure('invalid_response');
  if (shape !== 'gemini-models') return undefined;
  if (isTerminalCursor(token)) return undefined;
  const cursor = publicLabel(token, MAX_CURSOR_LENGTH);
  if (cursor === undefined) throw new DiscoveryFailure('invalid_response');
  return cursor;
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
      if (type !== 'application/json') {
        await response.body?.cancel();
        await input.assertCurrent(signal);
        throw new DiscoveryFailure('invalid_response');
      }
      const value: unknown = await response.json();
      await input.assertCurrent(signal);
      signal.throwIfAborted();
      const items =
        shape === 'bare-array' ? value : own(value, shape === 'gemini-models' ? 'models' : 'data');
      if (!Array.isArray(items)) throw new DiscoveryFailure('invalid_response');
      for (const item of items) {
        if (++totalModels > MAX_MODELS) throw new DiscoveryFailure('limit_reached');
        const model = modelFromWire(item, shape, config?.field_map);
        const leaksCredential =
          credential !== undefined && containsResolvedCredential(model, credential);
        if (model === undefined || leaksCredential || models.has(model.id)) incomplete = true;
        else models.set(model.id, model);
      }
      cursor = nextCursor(value, shape);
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
    const rows = Object.freeze([...models.values()]);
    return { kind: rows.length === 0 ? 'failed' : 'partial', reason, models: rows };
  }
}
