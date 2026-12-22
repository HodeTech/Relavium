import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { LlmProviderError, makeLlmError } from '@relavium/llm';
import {
  createModelDiagnosticStore,
  createClient,
  createProviderStore,
  runMigrations,
  type DbClient,
} from '@relavium/db';
import type { LlmProvider } from '@relavium/llm';
import { createOpenAiAdapter } from '@relavium/llm/adapters';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createProviderResolver,
  KNOWN_PROVIDER_IDS,
  KNOWN_PROVIDERS,
  keyHint,
  providerKeyEnvVar,
  type ProviderResolver,
} from '../engine/providers.js';
import { CliError } from '../process/errors.js';
import { KeychainUnavailableError, type KeychainStore } from '../secrets/keychain.js';
import { Readable } from 'node:stream';

import { readSecretFromStdin } from '../secrets/read-secret.js';
import { CHAT_TEXT_CAPABILITY_FLAGS, captureIo, parseNdjson } from '../test-support.js';
import { runProviderCommand, type ProviderCommandDeps } from './provider.js';

const TS_MS = new Date('2026-06-23T12:00:00.000Z').getTime();
// A fake key built from fragments so no contiguous secret literal exists (Leakwatch convention).
const RAW_KEY = ['sk', 'ant', 'FAKEKEY', '9999'].join('-');

/** A mutable in-memory keychain — the production `@napi-rs/keyring` accessor is never loaded by these tests. */
function memKeychain(
  seed: Record<string, string> = {},
): KeychainStore & { map: Map<string, string> } {
  const map = new Map(Object.entries(seed));
  return {
    map,
    claimBuiltIn: () => Promise.resolve({ verify: () => true, close: () => {} }),
    get: (account) => map.get(account) ?? null,
    set: (account, secret) => {
      map.set(account, secret);
    },
    delete: (account) => map.delete(account),
  };
}

/** A stub resolver for `provider test` — `generate` resolves or rejects; `keyFor` returns a fixed key. */
function stubResolver(generate: LlmProvider['generate']): ProviderResolver {
  const provider: LlmProvider = {
    id: 'anthropic',
    generate,
    stream: () => {
      throw new Error('stream not used in provider test');
    },
    supports: CHAT_TEXT_CAPABILITY_FLAGS,
  };
  return { resolveProvider: (id) => ({ ...provider, id }), keyFor: () => RAW_KEY };
}

function publishedStub(generate: LlmProvider['generate']): ProviderResolver {
  return {
    ...stubResolver(generate),
    availability: () => ({
      status: 'usable',
      source: { kind: 'keychain', label: 'OS keychain' },
      keychainHealth: 'available',
    }),
    keyFor: (_id, observe) => {
      observe?.('keychain');
      return RAW_KEY;
    },
  };
}

const pong: Awaited<ReturnType<LlmProvider['generate']>> = {
  content: [{ type: 'text', text: 'pong' }],
  stopReason: 'stop',
  usage: { kind: 'complete', usage: { inputTokens: 2, outputTokens: 1 } },
  raw: undefined,
};

async function previewBatch(deps: ProviderCommandDeps) {
  const preview = captureIo();
  await runProviderCommand({ action: 'list', verify: true }, { ...deps, io: preview.io });
  const scope = /--authorize-checks (v2-[a-f0-9]+)/u.exec(preview.err())?.[1];
  return {
    action: 'list' as const,
    verify: true,
    ...(scope === undefined ? {} : { authorizeChecks: scope }),
  };
}

async function authorizedBatch(deps: ProviderCommandDeps) {
  return runProviderCommand(await previewBatch(deps), deps);
}

describe('relavium provider commands (2.C)', () => {
  let client: DbClient;
  let deps: (over: Partial<ProviderCommandDeps>) => ProviderCommandDeps;
  let io: ReturnType<typeof captureIo>;

  // The `--json` global options every `provider list --json` test reuses (a stateless constant).
  const jsonGlobal = {
    json: true,
    color: false,
    cwd: process.cwd(),
    configPath: undefined,
    verbosity: 'normal' as const,
  };

  beforeEach(() => {
    client = createClient(':memory:');
    runMigrations(client.db);
    io = captureIo();
    let next = 0;
    const store = createProviderStore(client.db, {
      uuid: () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`,
      now: () => TS_MS,
    });
    deps = (over) => ({
      io: io.io,
      diagnostics: { db: client.db, requiresVerifiedPrice: () => false },
      store,
      keychain: memKeychain(),
      resolver: stubResolver(() => Promise.resolve(pong)),
      readSecret: () => Promise.resolve(RAW_KEY),
      global: {
        json: false,
        color: false,
        cwd: process.cwd(),
        configPath: undefined,
        verbosity: 'normal',
      },
      ...over,
    });
  });

  afterEach(() => {
    client.sqlite.close();
  });

  it('set-key stores the key in the keychain + only a ref in the db — never the key value', async () => {
    const keychain = memKeychain();
    const d = deps({ keychain });
    const code = await runProviderCommand({ action: 'set-key', name: 'anthropic' }, d);
    expect(code).toBe(0);
    expect(keychain.get('anthropic:default')).toBe(RAW_KEY); // raw key in the keychain only
    const rec = d.store.get('anthropic');
    expect(rec?.apiKeyKeychainRef).toBe('anthropic:default'); // db row holds the ref
    expect(JSON.stringify(rec)).not.toContain(RAW_KEY); // ...never the key
    expect(io.out()).toContain('••••9999'); // a hint, never the full key
    expect(io.out()).not.toContain(RAW_KEY);
  });

  it('rechecks invocation admission after secret read before any credential or database mutation', async () => {
    const keychain = memKeychain();
    let stopped = false;
    const d = deps({
      keychain,
      readSecret: () => {
        stopped = true;
        return Promise.resolve(RAW_KEY);
      },
      assertAdmitting: () => {
        if (stopped) throw new CliError('cli_internal', '');
      },
    });
    await expect(
      runProviderCommand({ action: 'set-key', name: 'anthropic' }, d),
    ).rejects.toMatchObject({ code: 'cli_internal' });
    expect(keychain.map.size, 'ONBOARDING_POST_SECRET_READ_ADMISSION').toBe(0);
    expect(d.store.get('anthropic')).toBeUndefined();
    expect(io.out()).toBe('');
  });

  it('list shows registered providers and whether a key is set (no key echoed)', async () => {
    const keychain = memKeychain();
    const d = deps({ keychain });
    await runProviderCommand({ action: 'set-key', name: 'anthropic' }, d);
    await runProviderCommand({ action: 'add', name: 'openai' }, d);
    io.out(); // (accumulates; assert on the final list call)
    await runProviderCommand({ action: 'list' }, d);
    const text = io.out();
    expect(text).toContain('anthropic');
    expect(text).toContain('[key set]');
    expect(text).toContain('openai');
    expect(text).toContain('[no key]');
    expect(text).not.toContain(RAW_KEY);
  });

  it('keeps availability local on wide and narrow list terminals', async () => {
    const d = deps({ keychain: memKeychain() });
    await runProviderCommand({ action: 'set-key', name: 'anthropic' }, d);
    await runProviderCommand({ action: 'add', name: 'openai' }, d);
    for (const width of [80, 100]) {
      const screen = captureIo({ TERM: 'xterm', NO_COLOR: '1', COLUMNS: String(width) });
      await runProviderCommand(
        { action: 'list' },
        { ...d, io: { ...screen.io, stdinIsTty: true, stdoutIsTty: true } },
      );
      expect(screen.err()).toBe('');
      expect(screen.out()).toContain('Provider');
      expect(screen.out()).toContain('anthropic');
      expect(screen.out()).toContain('openai');
      expect(screen.out()).toMatch(/key set/iu);
      expect(screen.out()).toMatch(/no key/iu);
      expect(screen.out()).not.toContain(RAW_KEY);
    }
  });

  it('withholds cross-process batches for an environment-only account', async () => {
    const generate = vi.fn(() => Promise.resolve(pong));
    const make = (value: string) =>
      deps({
        resolver: {
          ...createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: value }),
          resolveProvider: stubResolver(generate).resolveProvider,
        },
      });
    const a = make('test-first');
    await runProviderCommand({ action: 'add', name: 'anthropic' }, a);
    const preview = await previewBatch(a);
    expect(preview.authorizeChecks).toBeUndefined();
    await expect(
      runProviderCommand(
        { ...preview, authorizeChecks: 'v2-' + 'e'.repeat(64) },
        make('test-second'),
      ),
    ).rejects.toThrow('scope changed');
    expect(generate).not.toHaveBeenCalled();
  });

  it('stops an explicitly confirmed check if the key changes while displaying its target', async () => {
    const generate = vi.fn(() => Promise.resolve(pong));
    const env = { RELAVIUM_ANTHROPIC_API_KEY: 'test-first' };
    const d = deps({
      resolver: {
        ...createProviderResolver(env),
        resolveProvider: stubResolver(generate).resolveProvider,
      },
      io: {
        ...io.io,
        writeErrAcknowledged: () => {
          env.RELAVIUM_ANTHROPIC_API_KEY = 'test-second';
          return Promise.resolve();
        },
      },
    });
    await expect(runProviderCommand({ action: 'test', name: 'anthropic' }, d)).rejects.toThrow();
    expect(generate).not.toHaveBeenCalled();
  });

  it('expires a preview after a key change and consumes the authorized scope before sending', async () => {
    const generate = vi.fn(() => Promise.resolve(pong));
    const d = deps({ resolver: publishedStub(generate) });
    const save = { action: 'set-key', name: 'anthropic' } as const;
    await runProviderCommand(save, d);
    const stale = await previewBatch(d);
    await runProviderCommand(save, d);
    await expect(runProviderCommand(stale, d)).rejects.toThrow('scope changed');
    const selection = await previewBatch(d);
    expect(generate).not.toHaveBeenCalled();
    expect(selection.authorizeChecks).toMatch(/^v2-[a-f0-9]{64}$/u);
    await Promise.all([runProviderCommand(selection, d), runProviderCommand(selection, d)]);
    expect(generate).toHaveBeenCalledOnce();
    await expect(runProviderCommand(selection, d)).rejects.toThrow('scope changed');
    await runProviderCommand({ action: 'remove-key', name: 'anthropic', force: true }, d);
    const history = createModelDiagnosticStore(client.db).recent();
    expect(history).toMatchObject([
      { operation: 'verify', status: 'complete', bindingRevision: 2, usage: pong.usage },
    ]);
    expect(JSON.stringify(history)).not.toContain(RAW_KEY);
  });

  it('leaves an uncertain receipt after a lost acknowledgement and never resends that batch', async () => {
    const generate = vi.fn(() => Promise.resolve(pong));
    const d = deps({ resolver: publishedStub(generate) });
    await runProviderCommand({ action: 'set-key', name: 'anthropic' }, d);
    const selection = await previewBatch(d);
    client.sqlite.exec(`CREATE TRIGGER lose_receipt BEFORE UPDATE ON model_diagnostics
      BEGIN SELECT RAISE(ABORT,'receipt failed'); END`);
    await runProviderCommand(selection, d);
    expect(io.out()).toContain('may have run');
    expect(createModelDiagnosticStore(client.db).recent()).toMatchObject([
      { operation: 'verify', status: 'pending' },
    ]);
    await expect(runProviderCommand(selection, d)).rejects.toThrow('scope changed');
    expect(generate).toHaveBeenCalledOnce();
  });

  it('refuses to start if the price cap changes while the scope is being displayed', async () => {
    const generate = vi.fn(() => Promise.resolve(pong));
    let cap = false;
    const d = deps({
      resolver: stubResolver(generate),
      io: {
        ...io.io,
        writeErrAcknowledged: () => {
          cap = true;
          return Promise.resolve();
        },
      },
      diagnostics: { db: client.db, requiresVerifiedPrice: () => cap },
    });
    await expect(runProviderCommand({ action: 'test', name: 'anthropic' }, d)).rejects.toThrow(
      'spending cap',
    );
    expect(generate).not.toHaveBeenCalled();
    expect(createModelDiagnosticStore(client.db).recent()).toEqual([]);
  });

  it('keeps the concurrent owner when another writer wins during replacement input', async () => {
    const d = deps({});
    const save = { action: 'set-key', name: 'anthropic' } as const;
    await runProviderCommand(save, d);
    await expect(
      runProviderCommand(save, {
        ...d,
        readSecret: async () => {
          await runProviderCommand(save, { ...d, readSecret: () => Promise.resolve('concurrent') });
          return 'stale';
        },
      }),
    ).rejects.toThrow('provider changed');
    expect(d.keychain.get('anthropic:default')).toBe('concurrent');
    expect(createModelDiagnosticStore(client.db).recent()).toEqual([]);
  });

  it('list --verify reports "verified" when a provider live probe succeeds (2.5.G S11)', async () => {
    const d = deps({ resolver: publishedStub(() => Promise.resolve(pong)) }); // the default stub resolver resolves generate ⇒ probe ok
    await runProviderCommand({ action: 'set-key', name: 'openai' }, d);
    io.out();
    await authorizedBatch(d);
    expect(io.out()).toContain('[verified · key works');
  });

  it('list --verify reports "failed — <redacted>" on a probe failure, NEVER echoing the key', async () => {
    const d = deps({ resolver: publishedStub(() => Promise.reject(new Error(`boom ${RAW_KEY}`))) });
    await runProviderCommand({ action: 'set-key', name: 'openai' }, d);
    io.out();
    await authorizedBatch(d);
    const text = io.out();
    expect(text).toContain('failed');
    expect(text).not.toContain(RAW_KEY); // validateProviderKey redacts the key in the detail
  });

  it('list --verify reports "no key" for a provider with no resolvable key — and never probes it (no hang)', async () => {
    const stub = stubResolver(() => Promise.resolve(pong));
    const noKeyResolver: ProviderResolver = {
      resolveProvider: stub.resolveProvider,
      keyFor: () => {
        throw new CliError('invalid_invocation', 'no API key'); // matches real keyFor's absence throw
      },
    };
    const d = deps({ resolver: noKeyResolver });
    await runProviderCommand({ action: 'add', name: 'openai' }, d);
    io.out();
    await authorizedBatch(d);
    expect(io.out()).toContain('[no key]'); // reported without a probe (keyFor threw before generate)
  });

  it('list --json emits one key-free NDJSON record per provider with the verify state (2.5.G S11)', async () => {
    // Register two providers WITH keys via a non-json setup (their confirmations don't pollute the json capture).
    const setup = deps({});
    await runProviderCommand({ action: 'set-key', name: 'anthropic' }, setup);
    await runProviderCommand({ action: 'set-key', name: 'openai' }, setup);
    const listIo = captureIo();
    await authorizedBatch(
      deps({
        io: listIo.io,
        global: jsonGlobal,
        resolver: publishedStub(() => Promise.resolve(pong)),
      }),
    );
    const records = parseNdjson(listIo.out());
    expect(records).toHaveLength(2);
    const anthropic = records.find((r) => r['name'] === 'anthropic');
    expect(anthropic).toMatchObject({
      keySet: true,
      verified: true,
    });
    expect(anthropic?.['verifyDetail']).toContain('2 in · 1 out');
    expect(listIo.out()).not.toContain(RAW_KEY); // no key ever in the machine output
  });

  it('list --json without --verify leaves verified/verifyDetail null (no probe)', async () => {
    await runProviderCommand({ action: 'add', name: 'openai' }, deps({}));
    const listIo = captureIo();
    await runProviderCommand({ action: 'list' }, deps({ io: listIo.io, global: jsonGlobal }));
    const [rec] = parseNdjson(listIo.out());
    expect(rec).toMatchObject({
      name: 'openai',
      keySet: false,
      verified: null,
      verifyDetail: null,
    });
  });

  it('list --json --verify records a probe FAILURE as { verified: false, verifyDetail: <redacted> } (no key)', async () => {
    await runProviderCommand({ action: 'set-key', name: 'openai' }, deps({}));
    const listIo = captureIo();
    await authorizedBatch(
      deps({
        io: listIo.io,
        global: jsonGlobal,
        resolver: publishedStub(() => Promise.reject(new Error(`boom ${RAW_KEY}`))),
      }),
    );
    const [rec] = parseNdjson(listIo.out());
    expect(rec).toMatchObject({ name: 'openai', verified: false });
    expect(typeof rec?.['verifyDetail']).toBe('string'); // a redacted reason is present
    expect(listIo.out()).not.toContain(RAW_KEY);
  });

  it('list --json --verify distinguishes keyless (verified:null, verifyDetail:"no key") from not-probed', async () => {
    const stub = stubResolver(() => Promise.resolve(pong));
    const noKeyResolver: ProviderResolver = {
      resolveProvider: stub.resolveProvider,
      keyFor: () => {
        throw new CliError('invalid_invocation', 'no API key');
      },
    };
    await runProviderCommand({ action: 'add', name: 'openai' }, deps({}));
    const listIo = captureIo();
    await authorizedBatch(deps({ io: listIo.io, global: jsonGlobal, resolver: noKeyResolver }));
    const [rec] = parseNdjson(listIo.out());
    // Distinct from the no-`--verify` record (which is verified:null, verifyDetail:null).
    expect(rec).toMatchObject({ verified: null, verifyDetail: 'no key' });
  });

  it('list --verify strips terminal-control bytes from a crafted provider error on the human line', async () => {
    const d = deps({
      // A rogue provider error carrying an ANSI screen-clear (ESC) + a bare CR line-overwrite.
      resolver: publishedStub(() => Promise.reject(new Error('bad \x1b[2J\r end'))),
    });
    await runProviderCommand({ action: 'set-key', name: 'openai' }, d);
    io.out();
    await authorizedBatch(d);
    const text = io.out();
    expect(text).not.toContain('\x1b'); // the ESC byte is stripped
    expect(text).not.toContain('\r'); // the CR is collapsed (one row stays one line)
    expect(text).toContain('failed'); // the row still renders the failure state
  });

  it('list --verify PROPAGATES an unexpected keyFor fault (not "no key") — a locked/faulted keychain is loud', async () => {
    // A non-`invalid_invocation` error (e.g. a native keychain-binding fault) must NOT be mislabeled "no key" for
    // every provider; it propagates as the command's fault. verifyProvider re-throws it → Promise.all rejects.
    const stub = stubResolver(() => Promise.resolve(pong));
    const faulted: ProviderResolver = {
      resolveProvider: stub.resolveProvider,
      keyFor: () => {
        throw new Error('native keychain binding crashed');
      },
    };
    const d = deps({ resolver: faulted });
    await runProviderCommand({ action: 'add', name: 'openai' }, d);
    await expect(authorizedBatch(d)).rejects.toThrow('native keychain binding crashed');
  });

  it('list --verify probes providers CONCURRENTLY, not serially (a barrier deadlocks a sequential loop)', async () => {
    // Two providers; each probe blocks until BOTH have started. A concurrent Promise.all releases the barrier; a
    // sequential `await` loop would block forever on the first (the 2nd never starts) — so this test only passes
    // when the probes run concurrently. A generous timeout keeps a genuine deadlock from hanging CI.
    let started = 0;
    let releaseBarrier: () => void = () => undefined;
    const barrier = new Promise<void>((res) => {
      releaseBarrier = res;
    });
    const concurrentGen: LlmProvider['generate'] = async () => {
      started += 1;
      if (started === 2) releaseBarrier();
      await barrier;
      return pong;
    };
    const d = deps({ resolver: publishedStub(concurrentGen) });
    await runProviderCommand({ action: 'set-key', name: 'anthropic' }, d);
    await runProviderCommand({ action: 'set-key', name: 'openai' }, d);
    io.out();
    await authorizedBatch(d);
    const rows = createModelDiagnosticStore(client.db).recent();
    expect(rows.map((row) => row.operation)).toEqual(['verify', 'verify']);
    expect(new Set(rows.map((row) => row.id)).size).toBe(2);
    expect(started).toBe(2); // both probes ran (the barrier could only release if they overlapped)
    expect(io.out()).toContain('[verified · key works');
  }, 60_000);

  it('add --base-url REJECTS a control/bidi-bearing URL at the door (never stored or echoed)', async () => {
    for (const evil of [
      'https://x.example.com/\x1b[2Jpath', // ANSI screen-clear in the path
      'https://x.example.com/\u202eevil', // a bidi RIGHT-TO-LEFT OVERRIDE (U+202E)
      'https://x.example.com/a\r b', // a bare CR
    ]) {
      await expect(
        runProviderCommand({ action: 'add', name: 'openai', baseUrl: evil }, deps({})),
      ).rejects.toMatchObject({ code: 'invalid_invocation' });
    }
    // Nothing was stored for openai (every attempt was rejected before the upsert).
    expect(deps({}).store.get('openai')).toBeUndefined();
  });

  it.each(['anthropic', 'gemini'] as const)(
    're-adding %s restores its supported default and announces the repair',
    async (name) => {
      const d = deps({});
      const baseUrl = 'https://legacy.invalid/unsupported';
      d.store.upsert({
        name,
        displayName: name,
        baseUrl,
        pricingReferenceUrl: 'https://pricing.invalid/',
      });
      await expect(runProviderCommand({ action: 'add', name, baseUrl }, d)).rejects.toThrow(
        'OpenAI-compatible',
      );
      expect(d.store.get(name)?.baseUrl).toBe(baseUrl);
      await runProviderCommand({ action: 'add', name }, d);
      expect(d.store.get(name)).toMatchObject({
        baseUrl: KNOWN_PROVIDERS[name].baseUrl,
        pricingReferenceUrl: 'https://pricing.invalid/',
      });
      expect(io.out()).toContain('Restored the official');
      expect(io.out()).not.toContain(baseUrl);
    },
  );

  it.each(['stdin', 'stdout', 'json', 'ci', 'missing prompt'])(
    'refuses unconfirmed key removal (%s) before claiming an account',
    async (mode) => {
      const keychain = memKeychain();
      const claim = vi.spyOn(keychain, 'claimBuiltIn');
      const confirmKeyRemoval = vi.fn(() => Promise.resolve('confirmed' as const));
      const d = deps({
        keychain,
        io: {
          ...io.io,
          stdinIsTty: mode !== 'stdin',
          stdoutIsTty: mode !== 'stdout',
          env: mode === 'ci' ? { CI: '1' } : {},
        },
        global: { ...jsonGlobal, json: mode === 'json' },
        ...(mode === 'missing prompt' ? {} : { confirmKeyRemoval }),
      });
      await expect(
        runProviderCommand({ action: 'remove-key', name: 'anthropic' }, d),
      ).rejects.toThrow('--force');
      expect(claim).not.toHaveBeenCalled();
      expect(confirmKeyRemoval).not.toHaveBeenCalled();
    },
  );

  it.each(['cancelled', 'confirmed', 'aborted'] as const)(
    'asks under the account claim and rechecks admission after a %s answer',
    async (outcome) => {
      const keychain = memKeychain({ 'anthropic:default': RAW_KEY });
      const close = vi.fn();
      keychain.claimBuiltIn = () => Promise.resolve({ verify: () => true, close });
      const remove = vi.spyOn(keychain, 'delete');
      const get = vi.spyOn(keychain, 'get');
      let aborted = false;
      const confirmKeyRemoval = vi.fn(() => {
        expect(close).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
        aborted = outcome === 'aborted';
        return Promise.resolve(
          outcome === 'cancelled' ? ('cancelled' as const) : ('confirmed' as const),
        );
      });
      const d = deps({
        keychain,
        io: { ...io.io, stdinIsTty: true, stdoutIsTty: true, env: {} },
        confirmKeyRemoval,
        assertAdmitting: () => {
          if (aborted) throw new Error('closed');
        },
      });
      const result = runProviderCommand({ action: 'remove-key', name: 'anthropic' }, d);
      if (outcome === 'aborted') await expect(result).rejects.toThrow('closed');
      else await expect(result).resolves.toBe(0);
      expect(confirmKeyRemoval).toHaveBeenCalledWith('anthropic');
      expect(remove).toHaveBeenCalledTimes(outcome === 'confirmed' ? 1 : 0);
      expect(close).toHaveBeenCalledOnce();
      expect(get).not.toHaveBeenCalled();
      if (outcome === 'cancelled') expect(io.out()).toContain('cancelled');
    },
  );

  it('remove-key deletes the keychain entry and clears the db ref', async () => {
    const keychain = memKeychain();
    const d = deps({ keychain });
    await runProviderCommand({ action: 'set-key', name: 'anthropic' }, d);
    const code = await runProviderCommand(
      { action: 'remove-key', name: 'anthropic', force: true },
      d,
    );
    expect(code).toBe(0);
    expect(keychain.get('anthropic:default')).toBeNull();
    expect(d.store.get('anthropic')?.apiKeyKeychainRef).toBeUndefined();
  });

  it.each([true, false])(
    'retains uncertainty for an unverified 429 (custom=%s)',
    async (custom) => {
      const fetch = vi.fn(() =>
        Promise.resolve(Response.json({ error: { message: RAW_KEY } }, { status: 429 })),
      );
      const baseURL = custom ? 'https://gateway.example/v1' : 'https://api.openai.com/v1';
      const provider = createOpenAiAdapter({ fetch, baseURL });
      const resolver: ProviderResolver = {
        resolveProvider: () => provider,
        keyFor: () => RAW_KEY,
        endpointKind: () => (custom ? 'custom' : 'official'),
        endpointContext: () =>
          (custom ? 'Custom' : 'Official') + ' endpoint: ' + new URL(baseURL).origin,
      };
      const result = runProviderCommand({ action: 'test', name: 'openai' }, deps({ resolver }));
      await expect(result).rejects.toThrow(custom ? 'may have run' : 'request limits');
      expect(fetch).toHaveBeenCalledTimes(1);
      const rows = createModelDiagnosticStore(client.db).recent();
      expect(rows.map((row) => row.status)).toEqual([custom ? 'unknown' : 'refused']);
      expect(JSON.stringify(rows) + io.out() + io.err()).not.toContain(RAW_KEY);
      const next = captureIo();
      await expect(
        runProviderCommand({ action: 'test', name: 'openai' }, deps({ resolver, io: next.io })),
      ).rejects.toThrow();
      expect(next.err().includes('previous check may have run')).toBe(custom);
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  recordingCase(
    'classifies a refused check, filter and error stops and missing usage with one attempt each',
    async () => {
      const events = await verifyRecording(
        ['provider_limited', 'provider_filter', 'usage_unknown', 'provider_failed'],
        async () => {
          let calls = 0;
          const d = deps({
            resolver: stubResolver(async () => {
              await Promise.resolve();
              calls++;
              if (calls === 1)
                throw new LlmProviderError(
                  makeLlmError({
                    provider: 'anthropic',
                    kind: 'rate_limit',
                    status: 429,
                    message: 'PRIVATE_RATE',
                  }),
                );
              if (calls === 2) return { ...pong, stopReason: 'content_filter' };
              if (calls === 3)
                return { ...pong, usage: { kind: 'missing', reason: 'not_reported' } };
              if (calls === 4) return { ...pong, stopReason: 'error' };
              return pong;
            }),
          });
          const check = () => runProviderCommand({ action: 'test', name: 'anthropic' }, d);
          await expect(check()).rejects.toThrow();
          await expect(check()).rejects.toThrow();
          await expect(check()).resolves.toBe(0);
          await expect(check()).resolves.toBe(0);
          await expect(check()).resolves.toBe(0);
          expect(calls).toBe(5);
        },
      );
      expect(events.map((e) => e.delivery)).toEqual(['refused', 'received', undefined, 'received']);
    },
  );
  it('test reports success when the provider generate resolves', async () => {
    const d = deps({
      resolver: stubResolver(() => Promise.resolve(pong)),
    });
    const code = await runProviderCommand({ action: 'test', name: 'anthropic' }, d);
    expect(code).toBe(0);
    expect(io.out()).toContain('key works');
  });

  it.each(KNOWN_PROVIDER_IDS)(
    '`provider test %s` pings the provider with its own starter model, the table entry and no other',
    async (id) => {
      const generate = vi.fn(() => Promise.resolve(pong));
      const d = deps({ resolver: stubResolver(generate) });
      await runProviderCommand({ action: 'test', name: id }, d);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledWith(
        expect.objectContaining({ model: KNOWN_PROVIDERS[id].starterModel }),
        RAW_KEY,
        expect.anything(),
      );
    },
  );

  it.each(['quiet', 'normal'] as const)(
    'keeps the paid check notice ahead of the one %s provider request',
    async (verbosity) => {
      const terminal = captureIo({ TERM: 'xterm' });
      const generate = vi.fn(() => {
        expect(terminal.err()).toContain('potentially paid');
        expect(terminal.err().includes('Checking the selected provider')).toBe(
          verbosity === 'normal',
        );
        return Promise.resolve(pong);
      });
      const base = deps({ resolver: stubResolver(generate) });
      await runProviderCommand(
        { action: 'test', name: 'anthropic' },
        {
          ...base,
          global: { ...base.global, verbosity },
          io: { ...terminal.io, stdinIsTty: true, stdoutIsTty: true },
        },
      );
      expect(generate).toHaveBeenCalledOnce();
      expect(terminal.out()).not.toContain('Checking the selected provider');
    },
  );

  it('`provider test --model` is the person’s own choice and wins over the starter model', async () => {
    const generate = vi.fn(() => Promise.resolve(pong));
    const d = deps({ resolver: stubResolver(generate) });
    await runProviderCommand({ action: 'test', name: 'anthropic', model: 'a-model-of-my-own' }, d);
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'a-model-of-my-own' }),
      RAW_KEY,
      expect.anything(),
    );
  });

  it.each(KNOWN_PROVIDER_IDS)(
    '`provider list --verify` probes %s with its own starter model, the table entry and no other',
    async (id) => {
      const generate = vi.fn(() => Promise.resolve(pong));
      const d = deps({ resolver: publishedStub(generate) });
      await runProviderCommand({ action: 'set-key', name: id }, d);
      await authorizedBatch(d);
      expect(generate).toHaveBeenCalledWith(
        expect.objectContaining({ model: KNOWN_PROVIDERS[id].starterModel }),
        RAW_KEY,
        expect.anything(),
      );
    },
  );

  it('test fails cleanly (exit 2) and redacts the key even if the provider error contains it', async () => {
    // The provider error embeds the raw key — the CLI must redact it (the key is in scope at the catch).
    const d = deps({
      resolver: stubResolver(() =>
        Promise.reject(new Error(`401 unauthorized: ${RAW_KEY} rejected`)),
      ),
    });
    let caught: unknown;
    try {
      await runProviderCommand({ action: 'test', name: 'anthropic' }, d);
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({ exitCode: 2 });
    expect(caught).toBeInstanceOf(Error);
    const message = caught instanceof Error ? caught.message : String(caught);
    expect(message).not.toContain(RAW_KEY); // redacted...
    expect(message).toContain('may have run');
  });

  it('rejects a non-HTTPS or malformed --base-url (exit 2)', async () => {
    // HTTPS-only at store time — a plaintext `http:` endpoint must never be persisted, and a
    // non-`http(s)` scheme is rejected outright (matches the routing-time `assertHttpsBaseUrl` gate).
    for (const baseUrl of ['http://proxy.example/v1', 'file:///etc/passwd', 'not-a-url']) {
      await expect(
        runProviderCommand({ action: 'add', name: 'openai', baseUrl }, deps({})),
      ).rejects.toMatchObject({ exitCode: 2 });
    }
  });

  it('rejects a private/loopback or credential-bearing --base-url (fail-fast SSRF, exit 2) (2.5.G S9)', async () => {
    for (const baseUrl of [
      'https://localhost/v1',
      'https://127.0.0.1/v1',
      'https://192.168.1.10/v1',
      'https://169.254.169.254/latest', // link-local metadata
      'https://user:pass@proxy.example/v1', // embedded credentials
    ]) {
      await expect(
        runProviderCommand({ action: 'add', name: 'openai', baseUrl }, deps({})),
      ).rejects.toMatchObject({ exitCode: 2 });
    }
  });

  it('refuses a custom --base-url on a NON-OpenAI-compatible provider (anthropic/gemini, exit 2) (ADR-0065 §3)', async () => {
    for (const name of ['anthropic', 'gemini']) {
      await expect(
        runProviderCommand({ action: 'add', name, baseUrl: 'https://proxy.example/v1' }, deps({})),
      ).rejects.toMatchObject({ exitCode: 2 });
    }
  });

  it('stores a custom openai-compatible --base-url + the provider kind (ADR-0065 §3/§5)', async () => {
    const d = deps({});
    await runProviderCommand(
      { action: 'add', name: 'deepseek', baseUrl: 'https://my-proxy.example/v1' },
      d,
    );
    const row = d.store.get('deepseek');
    expect(row?.baseUrl).toBe('https://my-proxy.example/v1');
    expect(row?.kind).toBe('openai-compatible'); // the protocol kind is populated (§5)
  });

  it('populates the provider kind on a plain add (no --base-url) too — for uniformity (§5)', async () => {
    const d = deps({});
    await runProviderCommand({ action: 'add', name: 'anthropic' }, d);
    expect(d.store.get('anthropic')?.kind).toBe('anthropic');
  });

  it('a second `add` with NO --base-url preserves a prior custom base_url (never silently resets it) (2.5.G S9)', async () => {
    const d = deps({});
    await runProviderCommand(
      { action: 'add', name: 'openai', baseUrl: 'https://my-proxy.example/v1' },
      d,
    );
    await runProviderCommand({ action: 'add', name: 'openai' }, d); // re-run, no --base-url
    expect(d.store.get('openai')?.baseUrl).toBe('https://my-proxy.example/v1'); // preserved, not reset to the SDK default
  });

  it.each([false, true])(
    'prevents first key use before publication, registered=%s',
    async (registered) => {
      const keychain = memKeychain();
      const d = deps({ keychain });
      if (registered) await runProviderCommand({ action: 'add', name: 'openai' }, d);
      const resolver = createProviderResolver(
        { RELAVIUM_OPENAI_API_KEY: 'synthetic-env' },
        keychain,
        { providerStore: d.store },
      );
      const write = keychain.set;
      keychain.set = (account, value) => {
        write(account, value);
        expect(d.store.get('openai')?.nativeBindingPending).toBe(true);
        expect(resolver.availability?.('openai').status).toBe('repair-required');
        expect(() => resolver.keyFor('openai')).toThrow();
      };
      client.sqlite
        .exec(`CREATE TRIGGER interrupt_first BEFORE UPDATE OF api_key_keychain_ref ON llm_providers
      BEGIN SELECT RAISE(ABORT,'publication interrupted'); END`);
      const args = { action: 'set-key', name: 'openai' } as const;
      await expect(runProviderCommand(args, d)).rejects.toThrow();
      expect(keychain.map.has('openai:default')).toBe(true);
      expect(d.store.get('openai')?.apiKeyKeychainRef).toBeUndefined();
      expect(resolver.availability?.('openai').status).toBe('repair-required');
      client.sqlite.exec('DROP TRIGGER interrupt_first');
      await runProviderCommand(args, d);
      expect(resolver.keyFor('openai')).toBe(RAW_KEY);
      expect(d.store.get('openai')?.nativeBindingPending).toBeUndefined();
    },
  );

  it.each(['set-key', 'remove-key'] as const)(
    'refuses %s without a claim or after losing it during intent',
    async (action) => {
      const keychain = memKeychain();
      const d = deps({ keychain });
      await runProviderCommand({ action: 'add', name: 'openai' }, d);
      const set = vi.spyOn(keychain, 'set');
      const remove = vi.spyOn(keychain, 'delete');
      const close = vi.fn();
      delete keychain.claimBuiltIn;
      const args = { action, name: 'openai', force: action === 'remove-key' };
      await expect(runProviderCommand(args, d)).rejects.toMatchObject({
        code: 'invalid_invocation',
      });
      expect(d.store.get('openai')?.nativeBindingPending).toBeUndefined();
      keychain.claimBuiltIn = () =>
        Promise.resolve({
          verify: () => d.store.get('openai')?.nativeBindingPending !== true,
          close,
        });
      await expect(runProviderCommand(args, d)).rejects.toMatchObject({
        code: 'invalid_invocation',
      });
      expect(d.store.get('openai')?.nativeBindingPending).toBe(true);
      expect(close).toHaveBeenCalledOnce();
      expect(set).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    },
  );

  it('set-key preserves a base URL set by a prior `add` (never clobbers it)', async () => {
    const d = deps({});
    await runProviderCommand(
      { action: 'add', name: 'openai', baseUrl: 'https://proxy.example/v1' },
      d,
    );
    await runProviderCommand({ action: 'set-key', name: 'openai' }, d);
    expect(d.store.get('openai')?.baseUrl).toBe('https://proxy.example/v1'); // not the SDK default
  });

  it('seeds the default pricing_reference_url on a plain add + set-key (2.5.G S10)', async () => {
    const d = deps({});
    await runProviderCommand({ action: 'add', name: 'openai' }, d);
    expect(d.store.get('openai')?.pricingReferenceUrl).toBe(
      'https://platform.openai.com/docs/pricing',
    );
    // set-key alone (no prior add) also seeds it — so a provider registered by set-key carries the pointer.
    await runProviderCommand({ action: 'set-key', name: 'anthropic' }, d);
    expect(d.store.get('anthropic')?.pricingReferenceUrl).toBe(
      'https://platform.claude.com/docs/en/about-claude/pricing',
    );
  });

  it('stores a validated custom --pricing-url (normalized href), overriding the default (S10)', async () => {
    const d = deps({});
    await runProviderCommand(
      { action: 'add', name: 'openai', pricingUrl: 'https://wiki.internal/prices' },
      d,
    );
    // Normalized via `new URL().href` (a trailing slash is added for a bare-host URL) — terminal-safe.
    expect(d.store.get('openai')?.pricingReferenceUrl).toBe('https://wiki.internal/prices');
  });

  it('rejects a non-HTTPS / credential-bearing --pricing-url (exit 2), unlike base_url it allows any host', async () => {
    for (const pricingUrl of ['http://x.example/p', 'https://u:p@x.example/p', 'not-a-url']) {
      await expect(
        runProviderCommand({ action: 'add', name: 'openai', pricingUrl }, deps({})),
      ).rejects.toMatchObject({ code: 'invalid_invocation' });
    }
    // A private/loopback host IS allowed for a pricing pointer (display-only, never fetched → no SSRF concern).
    const d = deps({});
    await runProviderCommand(
      { action: 'add', name: 'openai', pricingUrl: 'https://localhost/prices' },
      d,
    );
    expect(d.store.get('openai')?.pricingReferenceUrl).toBe('https://localhost/prices');
  });

  it('a second `add` with NO --pricing-url preserves a prior custom pricing pointer (never resets it)', async () => {
    const d = deps({});
    await runProviderCommand(
      { action: 'add', name: 'openai', pricingUrl: 'https://wiki.internal/prices' },
      d,
    );
    await runProviderCommand({ action: 'add', name: 'openai' }, d); // re-run, no --pricing-url
    expect(d.store.get('openai')?.pricingReferenceUrl).toBe('https://wiki.internal/prices');
  });

  it('rejects an unknown provider name (exit 2)', async () => {
    await expect(
      runProviderCommand({ action: 'add', name: 'bogus' }, deps({})),
    ).rejects.toMatchObject({ exitCode: 2 });
  });

  it('maps a keychain-unavailable backend to a clean exit-2 message', async () => {
    const keychain: KeychainStore = {
      claimBuiltIn: () => Promise.resolve({ verify: () => true, close: () => {} }),
      get: () => null,
      set: () => {
        throw new KeychainUnavailableError('no Secret Service');
      },
      delete: () => false,
    };
    await expect(
      runProviderCommand({ action: 'set-key', name: 'anthropic' }, deps({ keychain })),
    ).rejects.toMatchObject({ exitCode: 2 });
  });
});

describe('createProviderResolver keyFor — keychain → env var → error (2.C)', () => {
  it('prefers the OS keychain', () => {
    const keychain = memKeychain({ 'anthropic:default': 'from-keychain' });
    const resolver = createProviderResolver(
      { [providerKeyEnvVar('anthropic')]: 'from-env' },
      keychain,
    );
    expect(resolver.keyFor('anthropic')).toBe('from-keychain');
  });

  it('falls back to the env var when the keychain has no entry', () => {
    const resolver = createProviderResolver(
      { [providerKeyEnvVar('openai')]: 'from-env' },
      memKeychain(),
    );
    expect(resolver.keyFor('openai')).toBe('from-env');
  });

  it('falls through to the env var when the keychain backend is unavailable', () => {
    const keychain: KeychainStore = {
      claimBuiltIn: () => Promise.resolve({ verify: () => true, close: () => {} }),
      get: () => {
        throw new KeychainUnavailableError('locked');
      },
      set: () => undefined,
      delete: () => false,
    };
    const resolver = createProviderResolver(
      { [providerKeyEnvVar('gemini')]: 'from-env' },
      keychain,
    );
    expect(resolver.keyFor('gemini')).toBe('from-env');
  });

  it('throws a clean invocation error (exit 2) when no source has a key', () => {
    const resolver = createProviderResolver({}, memKeychain());
    expect(() => resolver.keyFor('deepseek')).toThrowError(/no API key for provider 'deepseek'/);
  });
});

describe('keyHint', () => {
  it('shows only the last 4 chars, never the full key', () => {
    expect(keyHint(RAW_KEY)).toBe('••••9999');
    expect(keyHint(RAW_KEY)).not.toContain('sk-ant');
  });
  it('fully masks a too-short value', () => {
    expect(keyHint('abc')).toBe('••••');
  });
});

describe('readSecretFromStdin', () => {
  it('refuses to read a typed key from an interactive TTY (errors with a pipe hint, exit 2)', async () => {
    // Capture the FULL original descriptor so the restore reinstates it exactly (a value-only restore would
    // leave a synthetic data property where there may have been an accessor / a different configurability).
    const original = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    // A typed secret on an echoing terminal is the failure mode the stdin guard prevents — even if stdout
    // is redirected (the guard keys on stdin, not stdout).
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    try {
      await expect(readSecretFromStdin()).rejects.toMatchObject({ exitCode: 2 });
    } finally {
      if (original === undefined) {
        delete (process.stdin as { isTTY?: boolean }).isTTY;
      } else {
        Object.defineProperty(process.stdin, 'isTTY', original);
      }
    }
  });

  it("returns the piped payload VERBATIM — trailing whitespace is the caller's to decide about", async () => {
    // It used to `.trim()` the whole buffer. Right for `provider set-key`, silently wrong for
    // `gate --secret-stdin`: on the common single-line pipe the trim removed a credential's trailing
    // whitespace BEFORE `parseSecretLines` could preserve it, so the comment in `gate.ts` claiming that bug
    // was fixed described a fix one layer below where the damage happened. The user then gets an opaque
    // provider `401` hours later. `provider set-key` trims at its own call site now.
    const isTty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    const original = Object.getOwnPropertyDescriptor(process, 'stdin');
    try {
      Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
      Object.defineProperty(process, 'stdin', {
        value: Readable.from([Buffer.from('api_key=SECRET  \n', 'utf8')]),
        configurable: true,
      });
      Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
      await expect(readSecretFromStdin()).resolves.toBe('api_key=SECRET  \n');
    } finally {
      if (original !== undefined) Object.defineProperty(process, 'stdin', original);
      if (isTty === undefined) {
        delete (process.stdin as { isTTY?: boolean }).isTTY;
      } else {
        Object.defineProperty(process.stdin, 'isTTY', isTty);
      }
    }
  });

  it('…but an all-whitespace pipe is still empty, so neither caller has to decide that', async () => {
    const original = Object.getOwnPropertyDescriptor(process, 'stdin');
    try {
      Object.defineProperty(process, 'stdin', {
        value: Readable.from([Buffer.from('   \n\n', 'utf8')]),
        configurable: true,
      });
      Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
      await expect(readSecretFromStdin()).rejects.toMatchObject({ exitCode: 2 });
    } finally {
      if (original !== undefined) Object.defineProperty(process, 'stdin', original);
    }
  });
});
