import { parseWorkflow, type WorkflowDefinition } from '@relavium/core';
import type { ProviderRecord } from '@relavium/db';
import { InvalidBaseUrlError, LlmProviderError, type LlmProvider } from '@relavium/llm';
import { LLM_PROVIDERS } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import {
  releaseCoversTurnProbe,
  turnCredentialProbe,
  createProviderResolver,
  assertRequiredProviderConnections,
  KNOWN_PROVIDER_IDS,
  KNOWN_PROVIDERS,
  neededProviderIds,
  unavailableWorkflowProviderConnections,
  retainUnavailableProviders,
  providerDisplayName,
  providerHasKey,
  providerKeyEnvVar,
  providerKeyAvailabilityMessage,
  providerEndpointOrigin,
  providerRowHint,
  retainConnection,
  validateProviderKey,
  type ProviderKeyAvailability,
} from './providers.js';
import type { FetchLike } from './validated-fetch.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { SessionWorkOwner } from '../chat/session-work-owner.js';

// A test key assembled at runtime (no contiguous secret literal — leakwatch).
const TEST_KEY = ['sk', 'prov', '90ABCDEF'].join('-');
// A REAL LlmProvider fixture (no double cast) — only `generate` is exercised; `stream` is a fail-loud stub.
const fakeProvider = (generate: LlmProvider['generate']): LlmProvider => ({
  id: 'anthropic',
  generate,
  stream: () => {
    throw new Error('stream is not exercised by validateProviderKey');
  },
  supports: CHAT_TEXT_CAPABILITY_FLAGS,
});

/** Assemble a parsed workflow from an `agents:` block and the `nodes:` that reference them. */
function parse(agentsYaml: string, nodesYaml: string, edgesYaml: string): WorkflowDefinition {
  return parseWorkflow(
    `schema_version: '1.0'
workflow:
  id: provider-fixture
${agentsYaml}
  nodes:
${nodesYaml}
  edges:
${edgesYaml}`,
  );
}

const INPUT = '    - { id: start, type: input }';
const OUTPUT = '    - { id: out, type: output }';

describe('neededProviderIds', () => {
  it('checks an ordered override and its repeated fallback before any primary credential probe', () => {
    const def = parse(
      `  agents:
    - id: scanner
      model: original
      provider: anthropic
      system_prompt: inspect
      fallback_chain: [{provider: anthropic, model: repeated, max_attempts: 3}]`,
      `${INPUT}
    - { id: a, type: agent, agent_ref: scanner, model: repeated, prompt_template: 'go' }
${OUTPUT}`,
      `    - { from: start, to: a }
    - { from: a, to: out }`,
    );
    const legacy = vi.fn(() => undefined);
    const keyFor = vi.fn(() => 'stub');
    const adapter = fakeProvider(() => {
      throw new Error('unexpected send');
    });
    const seen: number[] = [];
    const resolver: import('./providers.js').ProviderResolver = {
      resolveProvider: legacy,
      keyFor,
      resolveModelEntry: ({ entry, owner }) => {
        expect(entry.model).toBe('repeated');
        seen.push(entry.maxAttempts);
        return owner === 'a' && entry.index === 1 ? undefined : adapter;
      },
    };
    const unavailable = unavailableWorkflowProviderConnections(def, resolver);
    expect(unavailable.get('a')).toMatchObject({ owner: 'a', fallbackIndex: 0, model: 'repeated' });
    expect(seen).toEqual([2, 3]);
    expect(neededProviderIds(def, def, resolver)).toEqual([]);
    const retained = retainUnavailableProviders(
      { ...resolver, resolveModelEntry: () => adapter },
      unavailable.values(),
    );
    expect(neededProviderIds(def, def, retained)).toEqual([]);
    const entry = { provider: 'anthropic', model: 'repeated', maxAttempts: 3, index: 1 } as const;
    expect(retained.resolveModelEntry?.({ entry, owner: 'b', entries: [entry] })).toBe(adapter);
    expect(
      retained.resolveModelEntry?.({
        entry,
        owner: 'a',
        operation: 'job-status',
        entries: [entry],
      }),
    ).toBe(adapter);
    expect(legacy).not.toHaveBeenCalled();
    expect(keyFor).not.toHaveBeenCalled();
  });
  it('returns the provider of an inline agent referenced by an agent node', () => {
    const def = parse(
      `  agents:
    - { id: scanner, model: claude-sonnet-4-6, provider: anthropic, system_prompt: inspect }`,
      `${INPUT}
    - { id: a, type: agent, agent_ref: scanner, prompt_template: 'go' }
${OUTPUT}`,
      `    - { from: start, to: a }
    - { from: a, to: out }`,
    );
    expect(neededProviderIds(def)).toEqual(['anthropic']);
  });

  it.each(['official', 'custom'] as const)(
    'preflights a dispatchable unknown text model on %s routes',
    (endpoint) => {
      const def = parse(
        `  agents:
    - { id: summary, model: unlisted-text-model, provider: anthropic, system_prompt: summarize }`,
        `${INPUT}
    - { id: a, type: agent, agent_ref: summary }
${OUTPUT}`,
        `    - { from: start, to: a }
    - { from: a, to: out }`,
      );
      const resolver = {
        keyFor: vi.fn(),
        endpointKind: () => endpoint,
        resolveProvider: () => fakeProvider(vi.fn()),
      };
      expect(neededProviderIds(def, def, resolver)).toEqual(['anthropic']);
      expect(
        neededProviderIds(def, def, { ...resolver, resolveProvider: () => undefined }),
      ).toEqual([]);
    },
  );

  it('excludes a fallback_chain provider (its key is conditional — surfaces at runtime)', () => {
    // `auth` is not retryable, so a missing PRIMARY key is fatal at attempt 1 and the chain never
    // fails over; a fallback key is only needed if the chain reaches it. Pre-flighting it would
    // false-fail a run whose primary succeeds, so only the primary provider is demanded.
    const def = parse(
      `  agents:
    - id: scanner
      model: claude-sonnet-4-6
      provider: anthropic
      system_prompt: inspect
      fallback_chain:
        - { model: gpt-5.5, provider: openai, max_attempts: 2 }`,
      `${INPUT}
    - { id: a, type: agent, agent_ref: scanner, prompt_template: 'go' }
${OUTPUT}`,
      `    - { from: start, to: a }
    - { from: a, to: out }`,
    );
    expect(neededProviderIds(def)).toEqual(['anthropic']); // 'openai' (fallback) is NOT demanded
  });

  it('dedupes the primary provider across two agents that share it', () => {
    const def = parse(
      `  agents:
    - { id: a1, model: claude-opus-4-8, provider: anthropic, system_prompt: one }
    - { id: a2, model: claude-sonnet-4-6, provider: anthropic, system_prompt: two }`,
      `${INPUT}
    - { id: n1, type: agent, agent_ref: a1, prompt_template: 'go' }
    - { id: n2, type: agent, agent_ref: a2, prompt_template: 'go' }
${OUTPUT}`,
      `    - { from: start, to: n1 }
    - { from: n1, to: n2 }
    - { from: n2, to: out }`,
    );
    expect(neededProviderIds(def)).toEqual(['anthropic']);
  });

  it('counts only agents actually referenced by an agent node', () => {
    const def = parse(
      `  agents:
    - { id: used, model: claude-sonnet-4-6, provider: anthropic, system_prompt: inspect }
    - { id: unused, model: gemini-2.5-flash, provider: gemini, system_prompt: idle }`,
      `${INPUT}
    - { id: a, type: agent, agent_ref: used, prompt_template: 'go' }
${OUTPUT}`,
      `    - { from: start, to: a }
    - { from: a, to: out }`,
    );
    expect(neededProviderIds(def)).toEqual(['anthropic']); // 'gemini' (unused) is not demanded
  });

  it('skips an unresolved ($ref / registry) agent rather than false-failing', () => {
    // The node references an agent that is NOT an inline definition — the CLI cannot resolve external
    // .agent.yaml agents yet (2.M–2.Q), and parseWorkflow does not validate agent_ref resolution.
    const def = parse(
      `  agents:
    - { $ref: ./reviewers/external.agent.yaml }`,
      `${INPUT}
    - { id: a, type: agent, agent_ref: external, prompt_template: 'go' }
${OUTPUT}`,
      `    - { from: start, to: a }
    - { from: a, to: out }`,
    );
    expect(neededProviderIds(def)).toEqual([]); // skipped — its key surfaces at runtime, not pre-flight
  });

  it('preflights unconditional agents and defers only condition-dependent branches', () => {
    const def = parse(
      `  agents:
    - { id: required, model: claude-sonnet-4-6, provider: anthropic, system_prompt: go }
    - { id: optional, model: gpt-5.4, provider: openai, system_prompt: go }
    - { id: after, model: gemini-2.5-flash, provider: gemini, system_prompt: go }`,
      `${INPUT}
    - { id: always, type: agent, agent_ref: required }
    - { id: choose, type: condition, expression: 'true', branches: [{ when: true, target_node: maybe }, { when: false, target_node: out }] }
    - { id: maybe, type: agent, agent_ref: optional }
    - { id: joined, type: agent, agent_ref: after }
${OUTPUT}`,
      `    - { from: start, to: always }
    - { from: always, to: choose }
    - { from: always, to: joined }
    - { from: maybe, to: joined }
    - { from: joined, to: out }`,
    );
    expect(neededProviderIds(def)).toEqual(['anthropic', 'gemini']);
  });

  it.each([false, true])(
    'only preflights a branch with a real alternate route (explicit %s)',
    (extra) => {
      const def = parse(
        `  agents:
    - { id: reader, model: claude-haiku-4-5, provider: anthropic, system_prompt: Report }`,
        `${INPUT}
    - { id: choose, type: condition, expression: 'false', branches: [{ when: true, target_node: maybe }], default: out }
    - { id: maybe, type: agent, agent_ref: reader, prompt_template: '{{run.outputs["start"] | json}}' }
${OUTPUT}`,
        `    - { from: start, to: choose }
    - { from: maybe, to: out }
${extra ? '    - { from: start, to: maybe }' : ''}`,
      );
      expect(neededProviderIds(def)).toEqual(extra ? ['anthropic'] : []);
      const check = () =>
        assertRequiredProviderConnections(
          def,
          new Map([
            [
              'maybe',
              {
                provider: 'anthropic',
                model: 'claude-haiku-4-5',
              },
            ],
          ]),
          [],
          'shell',
        );
      if (extra) expect(check).toThrow("Node 'maybe' cannot run.");
      else expect(check).not.toThrow();
    },
  );

  it('preflights the target selected by every condition branch and its explicit default', () => {
    const def = parse(
      `  agents:
    - { id: summary, model: claude-sonnet-4-6, provider: anthropic, system_prompt: Summarize }`,
      `${INPUT}
    - { id: choose, type: condition, expression: 'true', branches: [{ when: true, target_node: a }, { when: false, target_node: a }], default: a }
    - { id: a, type: agent, agent_ref: summary }
${OUTPUT}`,
      `    - { from: start, to: choose }
    - { from: a, to: out }`,
    );
    expect(neededProviderIds(def)).toEqual(['anthropic']);
  });

  it('returns no providers for a workflow with no agent nodes', () => {
    const def = parse(
      '',
      `${INPUT}
    - { id: t, type: transform, transform: '({ x: 1 })' }
${OUTPUT}`,
      `    - { from: start, to: t }
    - { from: t, to: out }`,
    );
    expect(neededProviderIds(def)).toEqual([]);
  });
});

describe('providerDisplayName (ADR-0145: a person reads a provider by its name, not its id)', () => {
  it('is the display name of every known provider, and the id itself for one this build has no metadata for', () => {
    expect(providerDisplayName('anthropic')).toBe('Anthropic');
    expect(providerDisplayName('openai')).toBe('OpenAI');
    expect(providerDisplayName('gemini')).toBe('Google Gemini');
    expect(providerDisplayName('deepseek')).toBe('DeepSeek');
    expect(providerDisplayName('my-gateway')).toBe('my-gateway'); // a registered custom provider
    expect(providerDisplayName('toString')).toBe('toString'); // not a lookup into Object.prototype
  });

  it('covers every known provider id, so a new one cannot read as its id by omission', () => {
    for (const id of KNOWN_PROVIDER_IDS) expect(providerDisplayName(id)).not.toBe(id);
  });
});

describe('providerRowHint (MVP-11 Step 2.4: the hint inside the list that connects a provider)', () => {
  const health = { keychainHealth: 'available' } as const;
  const standard = (name: 'OPENAI_API_KEY' | 'ANTHROPIC_API_KEY'): ProviderKeyAvailability => ({
    ...health,
    status: 'present-standard-not-allowed',
    source: { kind: 'standard-env', name },
  });

  it('says what Enter does on a row with no key, an environment key that is not allowed yet, a locked keychain and a custom endpoint', () => {
    expect(providerRowHint({ ...health, status: 'missing' })).toBe('no key yet · Enter add one');
    expect(providerRowHint(standard('ANTHROPIC_API_KEY'))).toBe(
      'ANTHROPIC_API_KEY is set · Enter review it',
    );
    expect(providerRowHint({ ...health, status: 'unavailable' })).toBe(
      'the OS keychain is unavailable · Enter show options',
    );
    expect(
      providerRowHint({
        ...health,
        status: 'ineligible-custom-endpoint',
        source: { kind: 'standard-env', name: 'OPENAI_API_KEY' },
      }),
    ).toBe('custom endpoint · Enter add a key');
  });

  it('names the source of a key that works, in the words the selected card repeats', () => {
    expect(
      providerRowHint({
        ...health,
        status: 'usable',
        source: { kind: 'keychain', label: 'OS keychain' },
      }),
    ).toBe('An API key is available from OS keychain.');
  });

  it('never points at the screen it is shown on, and never names a provider by its id', () => {
    const all: ProviderKeyAvailability[] = [
      { ...health, status: 'missing' },
      standard('OPENAI_API_KEY'),
      { ...health, status: 'unavailable' },
    ];
    for (const availability of all) {
      const hint = providerRowHint(availability);
      expect(hint).not.toContain('/providers');
      expect(hint).not.toContain('open `');
      for (const id of KNOWN_PROVIDER_IDS) expect(hint.toLowerCase()).not.toContain(`'${id}'`);
    }
  });

  it('keeps every row of the list on one row at 80 columns, so a wrapped row never starts with a stray space', () => {
    const all: ProviderKeyAvailability[] = [
      { ...health, status: 'missing' },
      standard('ANTHROPIC_API_KEY'),
      { ...health, status: 'unavailable' },
      {
        ...health,
        status: 'ineligible-custom-endpoint',
        source: { kind: 'standard-env', name: 'OPENAI_API_KEY' },
      },
    ];
    for (const id of KNOWN_PROVIDER_IDS)
      for (const availability of all) {
        // The card draws `❯ <label> — <hint>`.
        const row = `❯ ${KNOWN_PROVIDERS[id].displayName} — ${providerRowHint(availability)}`;
        expect(row.length, row).toBeLessThanOrEqual(80);
      }
  });
});

describe('providerKeyEnvVar', () => {
  it('maps a lowercase provider id to its uppercase env var', () => {
    expect(providerKeyEnvVar('anthropic')).toBe('RELAVIUM_ANTHROPIC_API_KEY');
    expect(providerKeyEnvVar('deepseek')).toBe('RELAVIUM_DEEPSEEK_API_KEY');
  });
});

describe('KNOWN_PROVIDER_IDS ↔ LLM_PROVIDERS lock-step (2.5.G Step-A latent coupling)', () => {
  it('registers every seam provider id for CLI onboarding + key-probing (equal sets)', () => {
    // `KNOWN_PROVIDER_IDS satisfies readonly ProviderId[]` already enforces KNOWN_PROVIDER_IDS ⊆ LLM_PROVIDERS at
    // COMPILE time. This pins the UNENFORCED reverse (LLM_PROVIDERS ⊆ KNOWN_PROVIDER_IDS): a provider in the seam's
    // closed enum but MISSING from KNOWN_PROVIDER_IDS is silently mis-dimmed in the Home — the key-probe filters
    // KNOWN_PROVIDER_IDS, so the new provider is never in `keyedProviders`, and `mergeModelCatalog` marks its
    // model_catalog rows `available: false` + `unavailableReason: 'no-key'` even with a stored key. Adding a
    // provider to LLM_PROVIDERS therefore REQUIRES a KNOWN_PROVIDERS entry (incl. a starterModel); this red run is
    // the reminder. `toEqual` compares Set membership structurally (order-independent).
    expect(new Set(KNOWN_PROVIDER_IDS)).toEqual(new Set(LLM_PROVIDERS));
  });

  it('gives every known provider a non-empty starterModel (so its key is live-validatable)', () => {
    // The onboarding wizard + `provider test` + `/doctor --deep` all ping `KNOWN_PROVIDERS[id].starterModel`; an empty
    // string would break the live key-check. The `Record<KNOWN_PROVIDER_IDS[number], ProviderMeta>` type guarantees
    // a row per id, so this asserts the field's VALUE, not its presence (the catalogue rows: `starter-models.test.ts`).
    for (const id of KNOWN_PROVIDER_IDS) {
      expect(KNOWN_PROVIDERS[id].starterModel.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('inactive provider identities', () => {
  it('offers repair actions in the surface showing the refusal', () => {
    const status = { status: 'missing', keychainHealth: 'unknown' } as const;
    expect(providerKeyAvailabilityMessage('example-relay', status)).toContain(
      'relavium provider explain',
    );
    for (const surface of ['home', 'home-chat', 'standalone-chat'] as const) {
      const message = providerKeyAvailabilityMessage('example-relay', status, surface);
      expect(message).toContain('/models');
      expect(message).not.toContain('relavium provider');
    }
    expect(providerKeyAvailabilityMessage('example-relay', status, 'standalone-chat')).toContain(
      'Start Relavium without arguments',
    );
    expect(providerKeyAvailabilityMessage('example-relay', status, 'home-chat')).toContain(
      'Return to the Home',
    );
  });

  it.each(['example-relay', 'constructor'])(
    'keeps %s outside the built-in credential lane',
    (id) => {
      const get = vi.fn(() => TEST_KEY);
      const resolver = createProviderResolver(
        { RELAVIUM_OPENAI_API_KEY: TEST_KEY },
        { get, set: vi.fn(), delete: vi.fn(() => false) },
      );

      expect(resolver.resolveProvider(id)).toBeUndefined();
      expect(resolver.endpointKind?.(id)).toBe('custom');
      expect(resolver.endpointBaseIdentity?.(id)).toBeUndefined();
      expect(providerEndpointOrigin(resolver, id)).toBeUndefined();
      expect(resolver.hasKey?.(id)).toBe(false);
      expect(resolver.availability?.(id)).toEqual({
        status: 'missing',
        keychainHealth: 'unknown',
      });
      expect(() => resolver.keyFor(id)).toThrow(/no active runtime connection/iu);
      expect(get).not.toHaveBeenCalled();
    },
  );
});

describe('resolver.hasKey / providerHasKey (2.5.G key-awareness)', () => {
  it('createProviderResolver.hasKey is true for a provider with an env key, false otherwise (never throws)', () => {
    // Env-only (no keychain) — a key for openai, nothing for the others.
    const resolver = createProviderResolver({ RELAVIUM_OPENAI_API_KEY: TEST_KEY });
    expect(resolver.hasKey?.('openai')).toBe(true);
    expect(resolver.hasKey?.('anthropic')).toBe(false);
    expect(resolver.hasKey?.('gemini')).toBe(false);
    // And keyFor stays consistent: resolves for the keyed provider, throws for a keyless one.
    expect(resolver.keyFor('openai')).toBe(TEST_KEY);
    expect(() => resolver.keyFor('anthropic')).toThrow();
  });

  it('providerHasKey falls back to a keyFor probe when a stub omits hasKey', () => {
    const keyed = { resolveProvider: () => undefined, keyFor: () => TEST_KEY };
    expect(providerHasKey(keyed, 'openai')).toBe(true);
    const keyless = {
      resolveProvider: () => undefined,
      keyFor: () => {
        throw new Error('no key');
      },
    };
    expect(providerHasKey(keyless, 'openai')).toBe(false);
  });

  it('providerHasKey uses hasKey DIRECTLY when present — an unexpected hasKey fault PROPAGATES (not swallowed)', () => {
    // The one asymmetry: branch (1) [hasKey present] does NOT catch, so a native fault surfaces (fail-loud); only
    // branch (2) [keyFor fallback] swallows. Documents the intentional divergence.
    const faulted = {
      resolveProvider: () => undefined,
      keyFor: () => TEST_KEY, // would say "true" if the fallback were (wrongly) used
      hasKey: () => {
        throw new Error('native keychain binding fault');
      },
    };
    expect(() => providerHasKey(faulted, 'openai')).toThrow('native keychain binding fault');
  });
});

// The shared redaction seam (used by `provider test` AND the `/doctor --deep` probe) — its security contract is
// tested DIRECTLY here, not only through its two callers.
describe('validateProviderKey', () => {
  it.each(['timeout', 'stop'] as const)(
    'retains actual provider work after the %s result wins',
    async (end) => {
      const f = invocationFixture();
      const owner = new SessionWorkOwner(f.invocation, 'home', {
        cancel: () => undefined,
        cleanup: () => Promise.resolve(),
      });
      let settle: () => void = () => undefined;
      const raw = new Promise<never>((_resolve, reject) => {
        settle = () => reject(new Error('synthetic probe completed'));
      });
      const generate = vi.fn(() => raw);
      const probe = validateProviderKey(
        fakeProvider(generate),
        TEST_KEY,
        'm-test',
        end === 'timeout' ? 5 : 10000,
        { signal: owner.signal, work: owner.work, assertAdmitting: owner.assertAdmitting },
      );
      expect(generate).toHaveBeenCalledOnce();
      if (end === 'stop') owner.stop();
      expect(await probe).toMatchObject({ ok: false, reason: 'network' });
      let closed = false;
      const closing = owner.close().then(() => {
        closed = true;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(closed, 'ONBOARDING_PROBE_TIMEOUT_IS_NOT_NATIVE_SETTLEMENT').toBe(false);
      expect(f.registry.activeOwners).toBe(1);
      settle();
      await closing;
      expect(f.registry.activeOwners).toBe(0);
      expect(f.exit).not.toHaveBeenCalled();
    },
  );
  it('reports ok with the test model on a successful ping', async () => {
    const generate = vi.fn().mockResolvedValue({});
    const result = await validateProviderKey(fakeProvider(generate), TEST_KEY, 'm-test');
    expect(result).toEqual({ ok: true, detail: 'key works (m-test)', reason: 'ok' });
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ maxTokens: 1 }), TEST_KEY);
  });

  it('sends a single bounded OpenAI probe that satisfies the completion token minimum', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const request = new Request(input, init);
      expect(request.url).toBe('https://api.openai.com/v1/chat/completions');
      expect(request.method).toBe('POST');
      const body: unknown = await request.json();
      expect(body).toMatchObject({ model: KNOWN_PROVIDERS.openai.starterModel, stream: false });
      const cap =
        typeof body === 'object' && body !== null && 'max_completion_tokens' in body
          ? body.max_completion_tokens
          : undefined;
      if (typeof cap !== 'number' || cap < 16) {
        return Response.json(
          {
            error: {
              message: 'Invalid max_completion_tokens. Expected a value >= 16.',
              type: 'invalid_request_error',
              param: 'max_completion_tokens',
              code: 'integer_below_min_value',
            },
          },
          { status: 400 },
        );
      }
      expect(cap).toBe(16);
      return Response.json({
        choices: [
          { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'OK' } },
        ],
      });
    });
    vi.stubGlobal('fetch', fetch);
    try {
      const provider = createProviderResolver({}).resolveProvider('openai');
      if (provider === undefined) throw new Error('Expected the official OpenAI adapter');
      const checked = await validateProviderKey(
        provider,
        TEST_KEY,
        KNOWN_PROVIDERS.openai.starterModel,
      );
      expect(checked).toEqual({
        ok: true,
        reason: 'ok',
        detail: `key works (${KNOWN_PROVIDERS.openai.starterModel})`,
      });
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the custom OpenAI-compatible probe at one token', async () => {
    const generate = vi.fn().mockResolvedValue({});
    const provider: LlmProvider = { ...fakeProvider(generate), id: 'openai', customEndpoint: true };
    await validateProviderKey(provider, TEST_KEY, 'proxy-model');
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ maxTokens: 1 }), TEST_KEY);
  });

  it('classifies the failure CAUSE from the seam error kind — auth vs network vs other (2.5.G S8)', async () => {
    // `retryable` set to match the real `makeLlmError` (timeout IS retryable) so the fixture is a possible value.
    const err = (kind: 'auth' | 'timeout' | 'bad_request'): LlmProviderError =>
      new LlmProviderError({
        kind,
        retryable: kind === 'timeout',
        provider: 'anthropic',
        message: `${kind} boom`,
      });
    const auth = await validateProviderKey(
      fakeProvider(vi.fn().mockRejectedValue(err('auth'))),
      TEST_KEY,
      'm-test',
    );
    expect(auth).toMatchObject({ ok: false, reason: 'auth' }); // a rejected key → auth (retry with a new key)
    const net = await validateProviderKey(
      fakeProvider(vi.fn().mockRejectedValue(err('timeout'))),
      TEST_KEY,
      'm-test',
    );
    expect(net.reason).toBe('network'); // transient/offline → network (continue-anyway is sane)
    const other = await validateProviderKey(
      fakeProvider(vi.fn().mockRejectedValue(err('bad_request'))),
      TEST_KEY,
      'm-test',
    );
    expect(other.reason).toBe('other');
    const plain = await validateProviderKey(
      fakeProvider(vi.fn().mockRejectedValue(new Error('not a seam error'))),
      TEST_KEY,
      'm-test',
    );
    expect(plain.reason).toBe('other'); // a non-LlmProviderError throw → other
  });

  it.each([
    { status: 401, kind: 'auth', code: 'invalid_api_key', reason: 'auth' },
    { status: 403, kind: 'auth', code: 'insufficient_permissions', reason: 'permission' },
    { status: 402, kind: 'auth', code: 'billing', reason: 'account_limit' },
    { status: 429, kind: 'rate_limit', code: 'insufficient_quota', reason: 'account_limit' },
    { status: 429, kind: 'rate_limit', code: 'rate_limit_exceeded', reason: 'rate_limit' },
    { status: 404, kind: 'bad_request', code: 'model_not_found', reason: 'test_target' },
    { status: 400, kind: 'bad_request', code: 'model_not_found', reason: 'test_target' },
    { status: 400, kind: 'bad_request', code: 'unsupported_parameter', reason: 'request_rejected' },
  ] as const)(
    'distinguishes $status $code during OpenAI setup',
    async ({ status, kind, code, reason }) => {
      const failure = new LlmProviderError({
        provider: 'openai',
        status,
        kind,
        code,
        retryable: kind === 'rate_limit',
        message: 'fixture error',
      });
      const result = await validateProviderKey(
        fakeProvider(vi.fn().mockRejectedValue(failure)),
        TEST_KEY,
        KNOWN_PROVIDERS.openai.starterModel,
      );
      expect(result).toMatchObject({ ok: false, reason });
    },
  );

  it('says a transport failure in ONE sentence for every provider, whatever words its SDK used, and keeps the words of a failure that has a status or a code', async () => {
    const transport = (
      provider: 'openai' | 'anthropic' | 'gemini',
      message: string,
      extra: { status?: number; code?: string } = {},
    ): LlmProviderError =>
      new LlmProviderError({
        kind: 'transport',
        retryable: true,
        provider,
        message,
        ...extra,
      });
    const detailOf = async (error: LlmProviderError): Promise<string> =>
      (
        await validateProviderKey(
          fakeProvider(vi.fn().mockRejectedValue(error)),
          TEST_KEY,
          'm-test',
        )
      ).detail;
    const same = 'key test failed — could not reach the provider';
    // two SDKs, two sets of words for the same cause: one sentence
    expect(await detailOf(transport('openai', 'Connection error.'))).toBe(same);
    expect(await detailOf(transport('anthropic', 'fetch failed'))).toBe(same);
    // the cause stays a network one (continue-anyway is offered), and the sentence names no key
    const net = await validateProviderKey(
      fakeProvider(vi.fn().mockRejectedValue(transport('openai', 'Connection error.'))),
      TEST_KEY,
      'm-test',
    );
    expect(net.reason).toBe('network');
    // a failure that carries the provider's status or code is NOT hidden behind it
    expect(await detailOf(transport('openai', '502 bad gateway', { status: 502 }))).toBe(
      'key test failed — 502 bad gateway',
    );
    expect(await detailOf(transport('gemini', 'socket hang up', { code: 'ECONNRESET' }))).toBe(
      'key test failed — socket hang up',
    );
  });

  it('REDACTS the key from a failing-ping message (never the full key, keeps the last-4 hint)', async () => {
    const generate = vi
      .fn()
      .mockRejectedValue(new Error(`401 invalid_api_key: ${TEST_KEY} rejected`));
    const result = await validateProviderKey(fakeProvider(generate), TEST_KEY, 'm-test');
    expect(result.ok).toBe(false);
    expect(result.detail).not.toContain(TEST_KEY);
    expect(result.detail).toContain('90ABCDEF'.slice(-4)); // the keyHint last-4 survives
  });

  it('does not attach the error as a cause (no nested field a --verbose render could leak)', async () => {
    const generate = vi.fn().mockRejectedValue(new Error(`boom ${TEST_KEY}`));
    const result = await validateProviderKey(fakeProvider(generate), TEST_KEY, 'm-test');
    // The result is a plain value — there is no `cause`/`error` field carrying the raw key anywhere on it.
    expect(JSON.stringify(result)).not.toContain(TEST_KEY);
  });

  it('guards an empty key (the split("") footgun) without calling generate', async () => {
    const generate = vi.fn();
    const result = await validateProviderKey(fakeProvider(generate), '', 'm-test');
    expect(result).toEqual({ ok: false, detail: 'key test failed — (no key)', reason: 'other' });
    expect(generate).not.toHaveBeenCalled();
  });

  it('passes an abort signal to the request (the internal bound)', async () => {
    const generate = vi.fn().mockResolvedValue({});
    await validateProviderKey(fakeProvider(generate), TEST_KEY, 'm-test');
    // The request carries the internal AbortController's signal (validateProviderKey always sets it).
    expect(generate.mock.calls[0]?.[0]).toHaveProperty('signal');
  });

  it('bounds a hanging request at the timeout (a stalled provider cannot hang the CLI)', async () => {
    const generate: LlmProvider['generate'] = () => new Promise(() => {}); // never resolves, ignores the signal
    const result = await validateProviderKey(fakeProvider(generate), TEST_KEY, 'm-test', 5);
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('timeout');
    expect(result.reason).toBe('network'); // a timeout classifies as network (continue-anyway in the wizard)
    expect(result.detail).not.toContain(TEST_KEY);
  });
});

describe('createProviderResolver custom endpoints (2.5.G S9 / ADR-0065 §3–4)', () => {
  /** A minimal provider registry row (only `name` + `baseUrl` matter to the custom-endpoint rebinding). */
  function row(name: string, baseUrl: string): ProviderRecord {
    return {
      id: `id-${name}`,
      name,
      displayName: name,
      baseUrl,
      defaultHeaders: {},
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
  }

  it('requires the matching native probe and fresh release witness on each Home check', () => {
    const env = { RELAVIUM_OPENAI_API_KEY: 'original' };
    const resolver = createProviderResolver(env);
    const target = { provider: 'openai', model: 'test-model' } as const;
    const probe = turnCredentialProbe(resolver, target);
    const covered = (p = resolver, check = probe) =>
      releaseCoversTurnProbe(p, check, target.provider, target.model);
    const current = resolver.captureConnection?.('openai');
    expect(covered()).toBe(true);
    expect(covered({ ...resolver })).toBe(true);
    expect(covered(resolver, () => false)).toBe(false);
    expect(covered({ ...resolver, hasKey: () => false })).toBe(false);
    expect(covered({ ...resolver, captureConnection: () => () => true })).toBe(false);
    expect(covered(createProviderResolver(env))).toBe(false);
    expect(covered(resolver, turnCredentialProbe(resolver, undefined))).toBe(false);
    expect(releaseCoversTurnProbe(resolver, probe, 'deepseek', target.model)).toBe(false);
    expect(releaseCoversTurnProbe(resolver, probe, 'openai', 'other')).toBe(false);
    expect(probe()).toBe(true);
    expect(current?.()).toBe(true);
    env.RELAVIUM_OPENAI_API_KEY = 'replacement';
    expect(probe()).toBe(true);
    expect(current?.()).toBe(false);
    env.RELAVIUM_OPENAI_API_KEY = '';
    expect(probe()).toBe(false);
    expect(current?.()).toBe(false);
  });

  it('retains the reviewed key during a host replacement and through the first dispatch', () => {
    const env = { RELAVIUM_OPENAI_API_KEY: 'original' };
    const resolver = createProviderResolver(env);
    const current = resolver.captureConnection?.('openai');
    if (!current) throw new Error('No native witness');
    const bound = retainConnection(resolver, 'openai', current);
    const provider = bound.resolveProvider('openai');
    expect(provider?.credentialCurrent?.('original', {})).toBe(true);
    env.RELAVIUM_OPENAI_API_KEY = 'new';
    expect(current()).toBe(false);
    expect(provider?.credentialCurrent?.('new', {})).toBe(false);
    expect(bound.resolveProvider('openai')).toBeUndefined();
    expect(resolver.resolveProvider('openai')?.credentialCurrent?.('new', {})).toBe(true);
  });

  it('rechecks native binding revision and source before every tool round', () => {
    const original = { ...row('openai', 'https://api.openai.com/v1'), nativeBindingRevision: 1 };
    let current = original;
    const env = { RELAVIUM_OPENAI_API_KEY: 'synthetic' };
    const resolver = createProviderResolver(env, undefined, {
      providerStore: { list: () => [original], get: () => current },
    });
    const provider = resolver.resolveProvider('openai', 'primary');
    const loop = {};
    expect(provider?.credentialCurrent?.('synthetic', loop)).toBe(true);
    env.RELAVIUM_OPENAI_API_KEY = 'new';
    expect(provider?.credentialCurrent?.('synthetic', loop)).toBe(false);
    expect(provider?.credentialCurrent?.('new', loop)).toBe(false);
    expect(provider?.credentialCurrent?.('new', {})).toBe(true);
    current = { ...current, nativeBindingRevision: 2 };
    expect(provider?.credentialCurrent?.('new')).toBe(false);
    const replacement = resolver.resolveProvider('openai', 'primary');
    expect(replacement?.attemptBinding).not.toBe(provider?.attemptBinding);
    env.RELAVIUM_OPENAI_API_KEY = 'synthetic';
    expect(replacement?.recipientCurrent?.(loop)).toBe(false);
    expect(replacement?.credentialCurrent?.('synthetic', loop)).toBe(false);
    expect(replacement?.credentialCurrent?.('synthetic', {})).toBe(true);
    env.RELAVIUM_OPENAI_API_KEY = 'new';
    expect(replacement?.credentialCurrent?.('new')).toBe(true);
    current = { ...current, isActive: false };
    expect(replacement?.credentialCurrent?.('new')).toBe(false);
    expect(resolver.resolveProvider('openai')?.credentialCurrent?.('new')).toBe(false);
  });

  it.each(['openai', 'deepseek', 'anthropic', 'gemini'] as const)(
    'fences key reads when the %s API path changes within the same registry row',
    (id) => {
      const original = row(
        id,
        id === 'anthropic' || id === 'gemini'
          ? KNOWN_PROVIDERS[id].baseUrl
          : 'https://mock-gateway.example/first',
      );
      let current = original;
      const get = vi.fn(() => 'synthetic-test-key');
      const resolver = createProviderResolver(
        {},
        { get, set: vi.fn(), delete: vi.fn(() => true) },
        {
          providerStore: { list: () => [original], get: () => current },
        },
      );
      expect(resolver.endpointCurrent?.(id)).toBe(true);
      const endpoint = resolver.endpointSha256?.(id);
      expect(endpoint).toMatch(/^[a-f0-9]{64}$/u);
      current = { ...original, baseUrl: 'https://mock-gateway.example/second' };
      expect(resolver.endpointCurrent?.(id)).toBe(false);
      expect(resolver.endpointSha256?.(id)).toBeUndefined();
      expect(resolver.availability?.(id).status).toBe('missing');
      expect(get).not.toHaveBeenCalled();
    },
  );

  it('captures the exact normalized official API base, not just the host', () => {
    const make = (baseUrl: string) =>
      createProviderResolver({}, undefined, {
        providerStore: { list: () => [row('openai', baseUrl)] },
      });
    expect(make('https://api.openai.com/v1/').endpointBaseIdentity?.('openai')).toBe(
      'https://api.openai.com/v1',
    );
    expect(
      make('https://api.openai.com/another-api').endpointBaseIdentity?.('openai'),
    ).toBeUndefined();
    expect(make('https://example.test/v1').endpointBaseIdentity?.('openai')).toBeUndefined();
    expect(make('https://api.openai.com/v1?').endpointBaseIdentity?.('openai')).toBeUndefined();
    expect(make('https://api.openai.com/v1#').endpointBaseIdentity?.('openai')).toBeUndefined();
  });

  /** A fake validated fetch that records the request URLs + returns a valid OpenAI models-list payload. */
  function recordingFetch(): { fetch: FetchLike; urls: string[] } {
    const urls: string[] = [];
    const fetch: FetchLike = (input) => {
      urls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return Promise.resolve(
        new Response(
          JSON.stringify({ object: 'list', data: [{ id: 'gpt-5.4-mini', object: 'model' }] }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );
    };
    return { fetch, urls };
  }

  it('routes a CUSTOM openai-compatible base_url through the injected validated fetch', async () => {
    const { fetch, urls } = recordingFetch();
    const resolver = createProviderResolver({ RELAVIUM_OPENAI_API_KEY: TEST_KEY }, undefined, {
      providerStore: { list: () => [row('openai', 'https://my-proxy.example/v1')] },
      validatedFetch: fetch,
    });
    const openai = resolver.resolveProvider('openai');
    // `typeof` (not a bare `expect(openai?.listModels)`) keeps the specific assertion without an unbound-method ref.
    expect(typeof openai?.listModels).toBe('function'); // the openai-compatible adapter carries the live-list capability
    // The listModels egress hits the CUSTOM endpoint (the dead-base_url bug is fixed) — via the validated fetch.
    await expect(openai?.listModels?.('obsolete')).rejects.toMatchObject({
      llmError: { kind: 'auth' },
    });
    expect(urls).toHaveLength(0);
    await expect(openai?.listModels?.(resolver.keyFor('openai'))).resolves.toMatchObject([
      { id: 'gpt-5.4-mini' },
    ]);
    expect(urls.some((url) => url.startsWith('https://my-proxy.example/v1'))).toBe(true);
    expect(urls.every((url) => !url.startsWith('https://api.openai.com'))).toBe(true); // NOT the default endpoint
  });

  it('CR-80: a bad (private) custom base_url FAILS CLOSED — the provider refuses instead of using the official API', async () => {
    // **This test replaces one that pinned the opposite behaviour.** It asserted only
    // `expect(resolver.resolveProvider('openai')).toBeDefined()`, with a trailing comment claiming the default
    // adapter stood — an assertion a REFUSING adapter also satisfies, so it could not tell the two apart and
    // never measured the thing it was named for. The old behaviour it pinned was the defect: the rejected
    // custom endpoint fell back to `api.openai.com`, so a drifted config sent prompts and the API key to the
    // official API with no signal. The reasoning it replaces is kept here rather than deleted with it.
    //
    // The default adapter builds its own fetch, so proving "no egress" needs GLOBAL fetch stubbed, not the
    // injected one — with only the injected fetch watched, a fallback to the official endpoint would leave the
    // recorded array empty too, and the test would pass for the wrong reason.
    const calls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
      calls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return Promise.resolve(new Response('{}', { status: 200 }));
    };
    try {
      const { fetch } = recordingFetch();
      const resolver = createProviderResolver({}, undefined, {
        providerStore: { list: () => [row('openai', 'https://127.0.0.1/v1')] }, // fails the HTTPS+private gate
        validatedFetch: fetch,
      });
      const openai = resolver.resolveProvider('openai');
      expect(openai).toBeDefined(); // still resolvable — `relavium provider list` must not crash on a bad row
      // `generate` REJECTS (its signature promises a Promise — a sync throw would escape a bare `.catch()`),
      // and `stream` surfaces at the first pull, exactly where a real adapter's failure would.
      await expect(
        openai?.generate({ model: 'gpt-5.4-mini', messages: [] }, 'sk-test'),
      ).rejects.toThrow(InvalidBaseUrlError);
      const pull = async (): Promise<number> => {
        let chunks = 0;
        for await (const chunk of openai?.stream(
          { model: 'gpt-5.4-mini', messages: [] },
          'sk-test',
        ) ?? []) {
          void chunk;
          chunks += 1;
        }
        return chunks;
      };
      await expect(pull()).rejects.toThrow(InvalidBaseUrlError);
      // The point of the item: NOTHING left the process, and in particular nothing reached the official API.
      expect(calls).toEqual([]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('CR-80: the refusal names the URL SHAPE and the remedy, and never echoes an embedded credential', async () => {
    const resolver = createProviderResolver({}, undefined, {
      // A credential-bearing URL — the exact shape whose secret must not survive into a message or a log.
      providerStore: { list: () => [row('openai', 'https://alice:hunter2@10.0.0.5/v1')] },
    });
    // A bare `.catch()` with no `try` — the shape a synchronous throw would escape.
    const err = await resolver
      .resolveProvider('openai')
      ?.generate({ model: 'gpt-5.4-mini', messages: [] }, 'sk-test')
      .then(() => undefined)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidBaseUrlError);
    const message = err instanceof Error ? err.message : '';
    expect(message).not.toContain('hunter2'); // the password never reaches the message
    expect(message).not.toContain('alice'); // nor the username
    expect(message).toContain('Refusing provider'); // it says it refused...
    expect(message).toContain('No request was sent to the official endpoint'); // ...and what it did NOT do
    expect(message).toContain('relavium provider add openai --base-url'); // and how to fix the row
  });

  it('refuses unsupported stored endpoints on use and keeps them out of discovery', async () => {
    const { fetch } = recordingFetch();
    const resolver = createProviderResolver({}, undefined, {
      providerStore: {
        list: () => [
          row('anthropic', 'https://custom.example'),
          row('gemini', 'https://custom.example'),
        ],
      },
      validatedFetch: fetch,
    });
    for (const id of ['anthropic', 'gemini'] as const) {
      const provider = resolver.resolveProvider(id);
      expect(provider?.customEndpoint).toBe(true);
      expect(provider && 'listModels' in provider).toBe(false);
      expect(resolver.endpointBaseIdentity?.(id)).toBeUndefined();
      await expect(
        provider?.generate({ model: 'fixture', messages: [] }, 'fixture'),
      ).rejects.toThrow(`relavium provider add ${id}`);
      await expect(
        provider
          ?.stream({ model: 'fixture', messages: [] }, 'fixture')
          [Symbol.asyncIterator]()
          .next(),
      ).rejects.toThrow(InvalidBaseUrlError);
    }
  });

  it('leaves a DEFAULT base_url row alone — no custom adapter is built (the resolver builds cleanly)', () => {
    const { fetch } = recordingFetch();
    const resolver = createProviderResolver({}, undefined, {
      // The known default base_url is NOT custom ⇒ applyCustomEndpoints skips it, keeping the default adapter (no
      // injected validated fetch wired — proven by the positive routing test above, without a real network call).
      providerStore: { list: () => [row('openai', KNOWN_PROVIDERS.openai.baseUrl)] },
      validatedFetch: fetch,
    });
    expect(resolver.resolveProvider('openai')).toBeDefined();
  });
});
