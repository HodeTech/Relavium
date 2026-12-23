import {
  nodeEgressDeps,
  SafeEgressError,
  type EgressDeps,
  type EgressMethod,
  type HopRequest,
} from '@relavium/db';
import {
  normalizeProviderIntranetAddress,
  type ProviderRouteCoordinates,
} from '@relavium/shared/provider-definition';

import { nativeHttpDiagnosticsEnabled } from '../engine/native-http-diagnostics.js';
import { createValidatedFetch, type FetchLike } from '../engine/validated-fetch.js';
import { isRouteCredential } from './route-credential.js';

interface RouteOperation {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly queryKeys?: readonly string[];
}

interface RouteTransportLimits {
  readonly maxConcurrency?: number;
  readonly deadlineMs?: number;
  readonly maxRequestBytes?: number;
  readonly idleMs?: number;
  readonly maxBytes?: number;
}

interface ProviderRouteTransport {
  readonly route: ProviderRouteCoordinates;
  readonly operations: readonly RouteOperation[];
  readonly waitForCapacity?: boolean;
  /** An independently reviewed exact address set for an HTTPS intranet route. */
  readonly intranetAddresses?: readonly string[];
  readonly limits?: RouteTransportLimits;
  readonly assertCurrent: (signal: AbortSignal) => void | Promise<void>;
  readonly startConnection?: <T>(signal: AbortSignal, start: () => Promise<T>) => Promise<T>;
  readonly readCredential?: (signal: AbortSignal) => Promise<string | undefined>;
}

export const PROVIDER_ROUTE_DEADLINE_MS = 120_000;
const IDLE_MS = 15_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
// Only the Responses SSE profile repeats generated text in terminal events. Its event
// envelopes count against the streamed byte limit too, even when deltas are very short.
const MAX_RESPONSES_STREAM_BYTES = 64 * 1024 * 1024;
export const MAX_ROUTE_REQUEST_BYTES = 8 * 1024 * 1024;
const MAX_ROUTE_CONCURRENCY = 8;
const activeRoutes = new Map<string, number>();
const MAX_REQUEST_URL = 4_096;
const LOOPBACK = /^(?:127\.0\.0\.1|::1)$/u;
const AUTH_HEADER = {
  bearer: 'authorization',
  'x-api-key': 'x-api-key',
  'api-key': 'api-key',
  'x-goog-api-key': 'x-goog-api-key',
} as const satisfies Readonly<
  Record<Exclude<ProviderRouteCoordinates['authMode'], 'none'>, string>
>;

function withinLimit(maximum: number, input: number | undefined): number {
  if (input === undefined) return maximum;
  if (!Number.isSafeInteger(input) || input <= 0)
    throw new SafeEgressError('insecure_url', 'the provider route limits are invalid');
  return Math.min(input, maximum);
}

function rejectTarget(): never {
  throw new SafeEgressError(
    'insecure_url',
    'the request does not match the approved provider route',
  );
}

export class ProviderRouteCapacityError extends SafeEgressError {
  constructor() {
    super('network', 'The provider route is busy.');
  }
}

export class ProviderRouteDiagnosticsError extends SafeEgressError {
  constructor() {
    super('insecure_url', 'Disable HTTP and stream diagnostics before connecting this account.');
  }
}

// Advisory only. The transport acquires a permit again at each physical request.
export function hasRouteCapacity(
  provider: string,
  route: string,
  maximum: number | undefined,
): boolean {
  return (
    (activeRoutes.get(JSON.stringify([provider, route])) ?? 0) <
    withinLimit(MAX_ROUTE_CONCURRENCY, maximum)
  );
}

// Optional naming must leave room for a foreground review or turn.
// The final check runs after this attempt has acquired its own slot.
export function titleCapacity(
  provider: string,
  route: string,
  maximum: number | undefined,
  acquired = false,
) {
  const active = activeRoutes.get(JSON.stringify([provider, route])) ?? 0;
  return active + (acquired ? 0 : 1) < withinLimit(MAX_ROUTE_CONCURRENCY, maximum);
}

// Only governed generation may wait. No DNS, credentials or dispatch while
// queued. The same request deadline and admission checks still apply on wake.
interface WaitingRequest {
  readonly maximum: number;
  readonly admit: (release: () => void) => void;
}
const waitingRoutes = new Map<string, WaitingRequest[]>();
const MAX_WAITING = 16;

function permit(key: string): () => void {
  activeRoutes.set(key, (activeRoutes.get(key) ?? 0) + 1);
  return () => {
    const remaining = (activeRoutes.get(key) ?? 1) - 1;
    if (remaining === 0) activeRoutes.delete(key);
    else activeRoutes.set(key, remaining);
    drainRoute(key);
  };
}

function drainRoute(key: string) {
  const queue = waitingRoutes.get(key);
  if (!queue) return;
  while (queue[0] && (activeRoutes.get(key) ?? 0) < queue[0].maximum) {
    queue.shift()?.admit(permit(key));
  }
  if (!queue.length) waitingRoutes.delete(key);
}

function routeCapacity(key: string, maximum: number, wait = false) {
  return (signal: AbortSignal) => {
    const queue = waitingRoutes.get(key) ?? [];
    if (!queue.length && (activeRoutes.get(key) ?? 0) < maximum) return permit(key);
    if (!wait || queue.length >= MAX_WAITING) throw new ProviderRouteCapacityError();
    return new Promise<() => void>((resolve, reject) => {
      const cancel = () => {
        const index = queue.indexOf(entry);
        if (index < 0) return;
        queue.splice(index, 1);
        reject(new SafeEgressError('network', 'egress request cancelled'));
        drainRoute(key);
      };
      const entry: WaitingRequest = {
        maximum,
        admit(release) {
          signal.removeEventListener('abort', cancel);
          resolve(release);
        },
      };
      queue.push(entry);
      waitingRoutes.set(key, queue);
      if (signal.aborted) cancel();
      else signal.addEventListener('abort', cancel, { once: true });
    });
  };
}

function operationTargets(
  origin: string,
  basePath: string,
  operations: readonly RouteOperation[],
): (url: string, method: EgressMethod) => void {
  const allowed = new Map<string, ReadonlySet<string>>();
  for (const operation of operations) {
    if (
      !operation.path.startsWith('/') ||
      operation.path.startsWith('//') ||
      /[\\?#]/u.test(operation.path)
    )
      rejectTarget();
    const path = basePath + operation.path;
    if (new URL(origin + path).pathname !== path) rejectTarget();
    allowed.set(`${operation.method} ${path}`, new Set(operation.queryKeys));
  }
  return (target, method) => {
    if (target.length > MAX_REQUEST_URL || /[\\\s\p{Cc}\p{Cf}]/u.test(target)) rejectTarget();
    const url = new URL(target);
    const spelling = /^https?:\/\/([^/?#]+)(\/[^?#]*)?(?:\?[^#]*)?$/u.exec(target);
    if (url.origin !== origin || url.username !== '' || url.password !== '' || url.hash !== '')
      rejectTarget();
    if (
      spelling === null ||
      (spelling[1] !== url.host &&
        spelling[1] !== url.hostname + (url.protocol === 'https:' ? ':443' : ':80')) ||
      (spelling[2] ?? '/') !== url.pathname
    )
      rejectTarget();
    const query = allowed.get(`${method} ${url.pathname}`);
    if (query === undefined) rejectTarget();
    const keys = new Set<string>();
    for (const [key, value] of url.searchParams) {
      if (!query.has(key) || keys.has(key) || value.length > 1_024) rejectTarget();
      keys.add(key);
    }
  };
}

function scopedTransport(
  route: ProviderRouteCoordinates,
  addresses: readonly string[] | undefined,
  deps: EgressDeps,
): EgressDeps {
  if (addresses === undefined && !route.loopback) return deps;
  const approved = new Set(addresses?.map(normalizeProviderIntranetAddress));
  if (!route.loopback && (approved.size === 0 || approved.size > 16 || approved.has(undefined)))
    rejectTarget();
  return {
    resolveHost: async (hostname) => {
      // A literal loopback permission has no name-resolution step.
      if (route.loopback) return [route.host];
      const resolved = await deps.resolveHost(hostname);
      if (resolved.some((ip) => !approved.has(normalizeProviderIntranetAddress(ip))))
        rejectTarget();
      return resolved;
    },
    openConnection: (request, signal, work) => deps.openConnection(request, signal, work),
  };
}

function wireHeaders(request: HopRequest, route: ProviderRouteCoordinates): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of ['accept', 'content-type']) {
    const value = request.headers?.[name];
    if (value !== undefined) headers[name] = value;
  }
  if (route.protocol === 'anthropic-messages') headers['anthropic-version'] = '2023-06-01';
  return headers;
}

/** Use the reviewed destination and attach the bound credential after address validation. */
export function createProviderRouteTransport(
  input: ProviderRouteTransport,
  deps: EgressDeps = nodeEgressDeps,
): FetchLike {
  const route = Object.freeze({ ...input.route });
  if (route.loopback !== LOOPBACK.test(route.host)) rejectTarget();
  if (route.scheme === 'http' && (!route.loopback || route.authMode !== 'none')) rejectTarget();
  if (route.loopback && input.intranetAddresses !== undefined) rejectTarget();
  if (route.authMode === 'none' && !route.loopback) rejectTarget();
  const hostname = route.host.includes(':') ? `[${route.host}]` : route.host;
  const origin = new URL(`${route.scheme}://${hostname}:${route.port}`).origin;
  const admitTarget = operationTargets(origin, route.basePath, input.operations);
  const localEndpoint =
    route.loopback || input.intranetAddresses !== undefined
      ? { host: route.host, port: route.port }
      : undefined;
  const assertCurrent = input.assertCurrent;
  const readCredential = input.readCredential;
  return createValidatedFetch(scopedTransport(route, input.intranetAddresses, deps), {
    admitTarget,
    acquire: routeCapacity(
      JSON.stringify([route.provider, route.route]),
      withinLimit(MAX_ROUTE_CONCURRENCY, input.limits?.maxConcurrency),
      input.waitForCapacity,
    ),
    beforeResolve: (signal) => {
      // Native diagnostics can emit received bytes before the provider output guard runs.
      if (deps === nodeEgressDeps && route.authMode !== 'none' && nativeHttpDiagnosticsEnabled())
        throw new ProviderRouteDiagnosticsError();
      return assertCurrent(signal);
    },
    ...(input.startConnection === undefined ? {} : { startConnection: input.startConnection }),
    ...(localEndpoint === undefined ? {} : { localEndpoint }),
    deadlineMs: withinLimit(PROVIDER_ROUTE_DEADLINE_MS, input.limits?.deadlineMs),
    idleMs: withinLimit(IDLE_MS, input.limits?.idleMs),
    // Explicit max_response_bytes caps both kinds of reply, including at
    // 8 MiB. The 64 MiB allowance is specific to successful Responses SSE
    // (provider-protocol-profiles.md). Never widen an operator's limit.
    maxBytes: withinLimit(MAX_RESPONSE_BYTES, input.limits?.maxBytes),
    ...(input.operations.length === 1 &&
    input.operations[0]?.method === 'POST' &&
    input.operations[0].path === '/responses'
      ? { maxEventStreamBytes: withinLimit(MAX_RESPONSES_STREAM_BYTES, input.limits?.maxBytes) }
      : {}),
    maxRequestBytes: withinLimit(MAX_ROUTE_REQUEST_BYTES, input.limits?.maxRequestBytes),
    headersForConnection: async (request, signal, protectResponseCredential) => {
      await assertCurrent(signal);
      const headers = wireHeaders(request, route);
      if (route.authMode === 'none') return headers;
      if (signal.aborted) throw new SafeEgressError('network', 'egress request cancelled');
      const key = await readCredential?.(signal);
      await assertCurrent(signal);
      if (key === undefined || !isRouteCredential(key))
        throw new SafeEgressError(
          'insecure_url',
          'the approved provider credential is unavailable',
        );
      protectResponseCredential?.(key);
      headers[AUTH_HEADER[route.authMode]] = route.authMode === 'bearer' ? `Bearer ${key}` : key;
      return headers;
    },
  });
}
