import { createClient, runMigrations } from '@relavium/db';
import type { BuiltInProviderId, LlmProvider, ProviderId } from '@relavium/llm';
import type { ManagerSkippedTool } from '@relavium/mcp';
import type { McpServerRef } from '@relavium/shared';
import { onTestFinished, describe, expect, it, vi } from 'vitest';

import { KNOWN_PROVIDER_IDS, KNOWN_PROVIDERS, type ProviderResolver } from '../engine/providers.js';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { SessionWorkOwner } from './session-work-owner.js';
import { formatDoctorReport } from './doctor.js';
import { nativeCheckTarget } from '../providers/model-diagnostic.js';
import {
  buildProviderProbe,
  mcpSessionChecks,
  runConsentedProviderChecks,
  type ProviderProbeDeps,
} from './doctor-deep.js';

// A test key assembled at runtime (no contiguous secret literal — leakwatch).
const TEST_KEY = ['sk', 'doctor', '90ABCDEF'].join('-');

// A REAL LlmProvider fixture (no double cast) — only `generate` is exercised; `stream` is a fail-loud stub.
const fakeProvider = (generate: LlmProvider['generate']): LlmProvider => ({
  id: 'anthropic',
  generate,
  stream: () => {
    throw new Error('stream is not exercised by the doctor probe');
  },
  supports: CHAT_TEXT_CAPABILITY_FLAGS,
});

const resolverWith = (
  providers: Partial<Record<ProviderId, LlmProvider | undefined>>,
  keys: Partial<Record<ProviderId, string>> = {},
): ProviderResolver => ({
  resolveProvider: (id) => providers[id],
  keyFor: (id) => {
    const key = keys[id];
    if (key === undefined) throw new Error(`no key for ${id}`);
    return key;
  },
});

const ref = (id: string): McpServerRef => ({ id });
const skip = (server: string, name: string, reason: string): ManagerSkippedTool => ({
  server,
  name,
  reason,
});

const pong: Awaited<ReturnType<LlmProvider['generate']>> = {
  content: [{ type: 'text', text: 'pong' }],
  stopReason: 'stop',
  usage: { kind: 'complete', usage: { inputTokens: 2, outputTokens: 1 } },
  raw: undefined,
};

function consentedProbe(
  deps: ProviderProbeDeps & { candidateIds: readonly BuiltInProviderId[]; timeoutMs?: number },
) {
  const client = createClient(':memory:');
  runMigrations(client.db);
  onTestFinished(() => {
    client.sqlite.close();
  });
  const diagnostics = { db: client.db, requiresVerifiedPrice: () => false };
  const targets = deps.candidateIds.map((id) => {
    const check = nativeCheckTarget(diagnostics, deps.resolver, id);
    if (check === undefined) throw new Error('Expected a testable model.');
    return { providerId: id, origin: check.origin, check };
  });
  return () =>
    runConsentedProviderChecks(targets, {
      ...deps,
      diagnostics,
      lifecycle: deps.workOwner ?? {
        signal: new AbortController().signal,
        work: { retainWork: (factory) => factory() },
        assertAdmitting: () => undefined,
      },
    });
}

describe('scripted doctor and consented diagnostics', () => {
  it('inventory without an interactive confirmation skips generation', async () => {
    const generate = vi.fn();
    const checks = await buildProviderProbe({
      resolver: resolverWith({ anthropic: fakeProvider(generate) }, { anthropic: TEST_KEY }),
    })();
    expect(checks[0]?.detail).toContain('Generation skipped');
    expect(generate).not.toHaveBeenCalled();
  });
  it.each(['timeout', 'stop'] as const)(
    'retains the actual deep-doctor producer after its %s report',
    async (end) => {
      const f = invocationFixture();
      const cleanup = vi.fn(() => Promise.resolve());
      const workOwner = new SessionWorkOwner(f.invocation, 'chat', {
        cancel: () => undefined,
        cleanup,
      });
      let settle: () => void = () => undefined;
      const raw = new Promise<never>((_resolve, reject) => {
        settle = () => reject(new Error('synthetic provider settled'));
      });
      const generate = vi.fn(() => raw);
      const probe = consentedProbe({
        resolver: resolverWith({ anthropic: fakeProvider(generate) }, { anthropic: TEST_KEY }),
        candidateIds: ['anthropic'],
        timeoutMs: end === 'timeout' ? 5 : 100,
        ...{ workOwner },
      })();
      await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce(), { interval: 1 });
      if (end === 'stop') workOwner.stop();
      try {
        const checks = await probe;
        expect(checks).toHaveLength(1);
        expect(checks[0]?.status).toBe('fail');
        expect(checks[0]?.detail).toContain(end === 'timeout' ? 'timeout' : 'stopped');
        void workOwner.close();
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(cleanup, 'DEEP_DOCTOR_REPORT_IS_NOT_PRODUCER_SETTLEMENT').not.toHaveBeenCalled();
        expect(f.registry.activeOwners).toBe(1);
      } finally {
        settle();
        await workOwner.close();
      }
      expect(cleanup).toHaveBeenCalledOnce();
      expect(f.registry.activeOwners).toBe(0);
      expect(f.exit).not.toHaveBeenCalled();
    },
  );
  it('warns when no candidate has a resolvable key', async () => {
    const probe = buildProviderProbe({ resolver: resolverWith({}), candidateIds: [] });
    const checks = await probe();
    expect(checks).toEqual([
      { id: 'provider', label: 'providers', status: 'warn', detail: 'no keys configured' },
    ]);
  });

  it('reports ok when the live ping succeeds', async () => {
    const generate = vi.fn().mockResolvedValue(pong);
    const probe = consentedProbe({
      resolver: resolverWith({ anthropic: fakeProvider(generate) }, { anthropic: TEST_KEY }),
      candidateIds: ['anthropic'],
    });
    const [check] = await probe();
    // The id stays the machine key; the label is the provider as a person reads it (ADR-0145 §8).
    expect(check).toMatchObject({ id: 'provider:anthropic', label: 'Anthropic', status: 'ok' });
    expect(check?.detail).toContain('key works');
    // The key reached generate but never the detail.
    expect(generate).toHaveBeenCalledWith(expect.anything(), TEST_KEY, expect.anything());
  });

  it.each(['outer', 'nested'])(
    'preserves a refusal at %s registration before dispatch',
    async (level) => {
      const refused = new Error('owner closed');
      let registering = false;
      const generate = vi.fn().mockResolvedValue(pong);
      const probe = consentedProbe({
        resolver: resolverWith({ anthropic: fakeProvider(generate) }, { anthropic: TEST_KEY }),
        candidateIds: ['anthropic'],
        workOwner: {
          signal: new AbortController().signal,
          assertAdmitting: () => undefined,
          work: {
            retainWork: (factory) => {
              if (level === 'outer' || registering) throw refused;
              registering = true;
              try {
                return factory();
              } finally {
                registering = false;
              }
            },
          },
        },
      });
      await expect(probe()).rejects.toBe(refused);
      expect(generate).not.toHaveBeenCalled();
    },
  );

  it.each(['throw', 'reject'])('keeps a provider %s in the redacted diagnostic', async (mode) => {
    const fault = new Error(`401 unauthorized for ${TEST_KEY}`);
    const generate = vi.fn(() => {
      if (mode === 'throw') throw fault;
      return Promise.reject(fault);
    });
    const probe = consentedProbe({
      resolver: resolverWith({ anthropic: fakeProvider(generate) }, { anthropic: TEST_KEY }),
      candidateIds: ['anthropic'],
    });
    const [check] = await probe();
    expect(generate).toHaveBeenCalledOnce();
    expect(check?.status).toBe('fail');
    expect(check?.detail).not.toContain(TEST_KEY);
    expect(check?.detail).toContain('may have run');
  });

  it('reports "no adapter" when the provider does not resolve', async () => {
    const probe = consentedProbe({
      resolver: resolverWith({ anthropic: undefined }, { anthropic: TEST_KEY }),
      candidateIds: ['anthropic'],
    });
    const [check] = await probe();
    expect(check).toMatchObject({
      id: 'provider:anthropic',
      status: 'fail',
      detail: 'No adapter for this provider.',
    });
  });

  it('skips a candidate whose key does not resolve (never pings it)', async () => {
    const generate = vi.fn();
    const probe = buildProviderProbe({
      resolver: resolverWith({ anthropic: fakeProvider(generate) }, {}), // no key configured
      candidateIds: ['anthropic'],
    });
    const [check] = await probe();
    expect(check).toMatchObject({ id: 'provider', status: 'warn', detail: 'no keys configured' });
    expect(generate).not.toHaveBeenCalled();
  });

  it('hard-bounds a hanging ping at the timeout (secret-free even if the abort error carries the key)', async () => {
    // The fake honors abort by rejecting with the KEY embedded — so if the hard race were broken and the abort
    // detail surfaced, the `not.toContain(TEST_KEY)` assertion would catch a leak. The hard outer race bounds the
    // probe regardless of whether the adapter honors the signal, so the detail is the timeout message.
    const generate: LlmProvider['generate'] = (req) =>
      new Promise((_resolve, reject) => {
        req.signal?.addEventListener('abort', () => reject(new Error(`aborted: ${TEST_KEY}`)));
      });
    const probe = consentedProbe({
      resolver: resolverWith({ anthropic: fakeProvider(generate) }, { anthropic: TEST_KEY }),
      candidateIds: ['anthropic'],
      timeoutMs: 5,
    });
    const [check] = await probe();
    expect(check?.status).toBe('fail');
    expect(check?.detail).toContain('timeout');
    expect(check?.detail).not.toContain(TEST_KEY);
  });

  it('hard-bounds a provider whose adapter IGNORES the abort signal (never hangs)', async () => {
    // A misbehaving adapter that never resolves and ignores the signal — the hard race still settles the probe.
    const generate: LlmProvider['generate'] = () => new Promise(() => {});
    const probe = consentedProbe({
      resolver: resolverWith({ anthropic: fakeProvider(generate) }, { anthropic: TEST_KEY }),
      candidateIds: ['anthropic'],
      timeoutMs: 5,
    });
    const [check] = await probe();
    expect(check).toMatchObject({ status: 'fail' });
    expect(check?.detail).toContain('timeout');
  });
});

describe('mcpSessionChecks (read-only session status — never connects)', () => {
  it('says "none configured" as an ok row when the agent declares no MCP servers: nothing was asked of one, so nothing is wrong', () => {
    expect(mcpSessionChecks([], [])).toEqual([
      { id: 'mcp', label: 'MCP servers', status: 'ok', detail: 'none configured' },
    ]);
  });

  it('a healthy deep run with no MCP server configured is headed "all checks passed", not as a warning', () => {
    const report = formatDoctorReport({
      checks: [
        { id: 'keychain', label: 'OS keychain', status: 'ok', detail: 'reachable' },
        { id: 'provider:anthropic', label: 'Anthropic', status: 'ok', detail: 'key works' },
        ...mcpSessionChecks([], []),
      ],
    });
    expect(report.split('\n')[0]).toContain('doctor: all checks passed');
    expect(report).not.toContain('warning');
    expect(report).toContain('MCP servers: none configured');
  });

  it('a tool the manager skipped is still a warning: the exemption is for "none configured" only', () => {
    const report = formatDoctorReport({
      checks: mcpSessionChecks([ref('fs')], [skip('fs', 'read', 'schema refused')]),
    });
    expect(report.split('\n')[0]).toContain('doctor: 1 warning(s)');
  });

  it('reports each declared server as connected (a live session means the fail-loud connect succeeded)', () => {
    const checks = mcpSessionChecks([ref('fs'), ref('github')], []);
    expect(checks).toEqual([
      { id: 'mcp:fs', label: 'fs', status: 'ok', detail: 'connected' },
      { id: 'mcp:github', label: 'github', status: 'ok', detail: 'connected' },
    ]);
  });

  it('surfaces a manager-skipped tool as a warning explaining the missing capability', () => {
    const checks = mcpSessionChecks([ref('fs')], [skip('fs', 'danger', 'not in allowlist')]);
    expect(checks).toContainEqual({
      id: 'mcp:skip:fs:danger',
      label: 'fs/danger',
      status: 'warn',
      detail: 'tool skipped — not in allowlist',
    });
  });

  it('uses the by-name ref when an entry has no inline id', () => {
    const byName: McpServerRef = { ref: 'shared-fs' };
    expect(mcpSessionChecks([byName], [])[0]).toMatchObject({
      id: 'mcp:shared-fs',
      label: 'shared-fs',
    });
  });
});

describe('the deep probe asks each provider with its own starter model (MVP-11 unit 6, round 1 test gap S09)', () => {
  it.each(KNOWN_PROVIDER_IDS)(
    'the probe of %s sends the table entry of that provider, never another provider’s',
    async (id) => {
      const generate = vi.fn(() => Promise.resolve(pong));
      const probe = consentedProbe({
        resolver: resolverWith({ [id]: { ...fakeProvider(generate), id } }, { [id]: TEST_KEY }),
        candidateIds: [id],
      });
      const checks = await probe();
      expect(checks).toHaveLength(1);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledWith(
        expect.objectContaining({ model: KNOWN_PROVIDERS[id].starterModel }),
        TEST_KEY,
        expect.anything(),
      );
    },
  );
});
