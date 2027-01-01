import type { EgressDeps, EgressWorkOptions } from '@relavium/db';
import { z } from 'zod/v4';
import { containsResolvedCredential } from '@relavium/llm/scrub-secrets';

import type { AdmittedProviderRoute } from './approved-route.js';
import { createProviderRouteTransport } from './route-transport.js';

const EVREN_HOST = 'evren-llmapi.ssyz.org.tr';
const EVREN_QUOTA_URL = `https://${EVREN_HOST}/v1/quota`;
const ACCOUNT_REQUEST_LIMIT_MS = 4000;
const MAX_OBSERVATIONS = 32;
export const ACCOUNT_OBSERVATION_TTL_MS = 60_000;

const credit = z
  .string()
  .max(32)
  .regex(/^\d+(?:\.\d+)?$/u);
const tokens = z.int().nonnegative();
const timestamp = z.union([
  z.iso.datetime({ offset: true }),
  z.iso.datetime({ offset: true, precision: -1 }),
]);

const payload = z.object({
  remaining_cr: z.unknown().optional(),
  daily_remaining_tokens: z.unknown().optional(),
  daily_reset_at: z.unknown().optional(),
});

export interface ProviderAccountObservation {
  readonly observedAt: number;
  readonly remainingCredits?: string;
  readonly dailyRemainingTokens?: number;
  readonly dailyResetAt?: string;
}

/** EVREN's credit wallet and UTC daily token allowance are separately reported account facts. */
export function evrenAccountObservation(
  raw: unknown,
  observedAt: number,
): ProviderAccountObservation | undefined {
  const parsed = payload.safeParse(raw);
  if (!parsed.success) return undefined;
  const remaining = credit.safeParse(parsed.data.remaining_cr);
  const dailyRemaining = tokens.safeParse(parsed.data.daily_remaining_tokens);
  const reset = timestamp.safeParse(parsed.data.daily_reset_at);
  const resetMs = reset.success ? Date.parse(reset.data) : Number.NaN;
  if (!remaining.success && !dailyRemaining.success && !Number.isFinite(resetMs)) return undefined;
  return {
    observedAt,
    ...(remaining.success ? { remainingCredits: remaining.data } : {}),
    ...(dailyRemaining.success ? { dailyRemainingTokens: dailyRemaining.data } : {}),
    ...(Number.isFinite(resetMs) ? { dailyResetAt: new Date(resetMs).toISOString() } : {}),
  };
}

export function supportsProviderAccountObservation(connection: AdmittedProviderRoute): boolean {
  const { route } = connection;
  return (
    connection.operation === 'discover' &&
    route.provider === 'evren' &&
    route.scheme === 'https' &&
    route.host === EVREN_HOST &&
    route.port === 443 &&
    route.basePath === '/v1' &&
    route.authMode === 'bearer' &&
    connection.intranetAddresses === undefined &&
    connection.credentialSource === 'keychain' &&
    connection.keyBindingRevision !== undefined
  );
}

/** UI-owned, bounded cache. A differently approved destination or rotated key invalidates its slot. */
export function createProviderAccountObservations(now: () => number, deps?: EgressDeps) {
  const observations = new Map<
    string,
    { readonly binding: string; readonly value: ProviderAccountObservation }
  >();
  const slot = (connection: AdmittedProviderRoute) =>
    JSON.stringify([connection.providerUuid, connection.route.route]);
  const binding = (connection: AdmittedProviderRoute) =>
    JSON.stringify([
      connection.routeKey,
      connection.approvalRevision,
      connection.keyBindingRevision,
    ]);
  return {
    peek(connection: AdmittedProviderRoute): ProviderAccountObservation | undefined {
      if (!supportsProviderAccountObservation(connection)) return undefined;
      const key = slot(connection);
      const entry = observations.get(key);
      if (entry === undefined) return undefined;
      if (entry.binding === binding(connection)) return entry.value;
      observations.delete(key);
      return undefined;
    },
    async refresh(
      connection: AdmittedProviderRoute,
      signal: AbortSignal,
      work?: EgressWorkOptions,
    ): Promise<ProviderAccountObservation | undefined> {
      if (!supportsProviderAccountObservation(connection)) return undefined;
      const fetch = createProviderRouteTransport(
        {
          route: connection.route,
          operations: [{ method: 'GET', path: '/quota' }],
          assertCurrent: connection.assertCurrent,
          startConnection: connection.startConnection,
          ...(connection.readCredential === undefined
            ? {}
            : { readCredential: connection.readCredential }),
          limits: {
            deadlineMs: Math.min(
              connection.limits?.request_timeout_ms ?? ACCOUNT_REQUEST_LIMIT_MS,
              ACCOUNT_REQUEST_LIMIT_MS,
            ),
            idleMs: Math.min(
              connection.limits?.stream_idle_ms ?? ACCOUNT_REQUEST_LIMIT_MS,
              ACCOUNT_REQUEST_LIMIT_MS,
            ),
            maxBytes: Math.min(connection.limits?.max_response_bytes ?? 32_768, 32_768),
            ...(connection.limits?.max_concurrency === undefined
              ? {}
              : { maxConcurrency: connection.limits.max_concurrency }),
          },
        },
        deps,
      );
      let credential: string | undefined;
      const response = await fetch(
        EVREN_QUOTA_URL,
        { signal, headers: { accept: 'application/json' } },
        {
          ...work,
          protectResponseCredential: (value) => {
            credential = value;
          },
        },
      );
      const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (!response.ok || type !== 'application/json') {
        await response.body?.cancel();
        return undefined;
      }
      let data: unknown;
      try {
        data = await response.json();
      } catch (error) {
        if (error instanceof SyntaxError) return undefined;
        throw error;
      }
      signal.throwIfAborted();
      connection.assertCurrent(signal);
      const value = evrenAccountObservation(data, now());
      if (
        value === undefined ||
        credential === undefined ||
        containsResolvedCredential(value, credential)
      )
        return undefined;
      const key = slot(connection);
      observations.delete(key);
      observations.set(key, { binding: binding(connection), value });
      if (observations.size > MAX_OBSERVATIONS) {
        const oldest = observations.keys().next().value;
        if (oldest !== undefined) observations.delete(oldest);
      }
      return value;
    },
  };
}
