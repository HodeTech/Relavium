import type { EgressDeps } from '@relavium/db';
import {
  ProviderDefinitionV1Schema,
  providerRouteCoordinates,
} from '@relavium/shared/provider-definition';
import { describe, expect, it, vi } from 'vitest';

import type { AdmittedProviderRoute } from './approved-route.js';
import {
  ACCOUNT_OBSERVATION_TTL_MS,
  createProviderAccountObservations,
  evrenAccountObservation,
} from './provider-account-observations.js';

const reportedQuota = {
  remaining_cr: '0.0000',
  daily_remaining_tokens: 24_999_995,
  daily_reset_at: '2026-12-08T00:00:00Z',
  held_cr: '0.0001',
};
const observedAt = Date.parse('2026-12-07T12:00:00Z');

function evrenRoute() {
  const definition = ProviderDefinitionV1Schema.parse({
    schema_version: 1,
    id: 'evren',
    name: 'EVREN',
    protocol: 'openai-chat',
    base_url: 'https://evren-llmapi.ssyz.org.tr/v1',
    auth: { mode: 'bearer' },
  });
  const route = providerRouteCoordinates(definition, 'default');
  if (route === undefined) throw new Error('Missing quota fixture route.');
  return {
    operation: 'discover',
    definition,
    route,
    discovery: undefined,
    limits: undefined,
    providerUuid: 'fixture-owner',
    draftRevision: 1,
    definitionSha256: 'a'.repeat(64),
    routeKey: 'b'.repeat(64),
    approvalRevision: 1,
    keyBindingRevision: 1,
    credentialSource: 'keychain',
    assertCurrent: vi.fn<(signal: AbortSignal) => void>(),
    assertSnapshot: vi.fn(),
    startConnection: (_signal, start) => start(),
    readCredential: vi.fn(() => Promise.resolve('synthetic-account-key')),
  } satisfies AdmittedProviderRoute;
}

function quotaTransport() {
  return {
    resolveHost: vi.fn<EgressDeps['resolveHost']>(() => Promise.resolve(['93.184.216.34'])),
    openConnection: vi.fn<EgressDeps['openConnection']>(() =>
      Promise.resolve({
        status: 200,
        location: undefined,
        headers: { 'content-type': 'application/json' },
        body: {
          async *[Symbol.asyncIterator]() {
            yield await Promise.resolve(new TextEncoder().encode(JSON.stringify(reportedQuota)));
          },
        },
        dispose: vi.fn(),
      }),
    ),
  };
}

describe('provider-owned account observations', () => {
  it('preserves native units, separates a confirmed zero from missing evidence and ignores unrelated fields', () => {
    expect(evrenAccountObservation(reportedQuota, observedAt)).toEqual({
      observedAt,
      remainingCredits: '0.0000',
      dailyRemainingTokens: 24_999_995,
      dailyResetAt: '2026-12-08T00:00:00.000Z',
    });
    expect(
      evrenAccountObservation(
        {
          remaining_cr: 'unavailable',
          daily_remaining_tokens: 0,
          daily_reset_at: null,
        },
        observedAt,
      ),
    ).toEqual({ observedAt, dailyRemainingTokens: 0 });
    expect(
      evrenAccountObservation(
        {
          remaining_cr: '2.5',
          daily_reset_at: '2026-12-08T00:00:00+24:00',
        },
        observedAt,
      ),
    ).toEqual({ observedAt, remainingCredits: '2.5' });
    expect(evrenAccountObservation({ daily_remaining_tokens: null }, observedAt)).toBeUndefined();
  });

  it('loads on explicit refresh and isolates cached observations by current approval, key revision and owner', async () => {
    let now = observedAt;
    const current = evrenRoute();
    const deps = quotaTransport();
    const reader = createProviderAccountObservations(() => now, deps);
    const { signal } = new AbortController();
    expect(reader.peek(current)).toBeUndefined();
    expect(deps.resolveHost).not.toHaveBeenCalled();
    const recorded = await reader.refresh(current, signal);
    expect(recorded?.remainingCredits).toBe('0.0000');
    expect(deps.openConnection).toHaveBeenCalledOnce();
    expect(deps.openConnection.mock.calls[0]?.[0]).toMatchObject({
      method: 'GET',
      url: 'https://evren-llmapi.ssyz.org.tr/v1/quota',
      headers: { authorization: 'Bearer synthetic-account-key' },
    });
    now += ACCOUNT_OBSERVATION_TTL_MS;
    expect(reader.peek(current)).toEqual(recorded);
    expect(reader.peek({ ...current, providerUuid: 'other-owner' })).toBeUndefined();
    expect(reader.peek({ ...current, keyBindingRevision: 2 })).toBeUndefined();
    expect(reader.peek(current)).toBeUndefined();
    await reader.refresh(current, signal);
    expect(reader.peek({ ...current, approvalRevision: 2 })).toBeUndefined();
    expect(reader.peek(current)).toBeUndefined();
  });

  it('uses the reviewed destination only, validates addresses before reading the key, and handles cancellation', async () => {
    const current = evrenRoute();
    const deps = quotaTransport();
    const reader = createProviderAccountObservations(() => observedAt, deps);
    const { signal } = new AbortController();
    await expect(
      reader.refresh({ ...current, route: { ...current.route, basePath: '/other' } }, signal),
    ).resolves.toBeUndefined();
    expect(deps.resolveHost).not.toHaveBeenCalled();
    deps.resolveHost.mockResolvedValueOnce(['127.0.0.1']);
    await expect(reader.refresh(current, signal)).rejects.toThrow();
    expect(current.readCredential).not.toHaveBeenCalled();
    expect(deps.openConnection).not.toHaveBeenCalled();
    const abort = new AbortController();
    abort.abort();
    await expect(reader.refresh(current, abort.signal)).rejects.toThrow();
    expect(deps.resolveHost).toHaveBeenCalledOnce();
  });
});
