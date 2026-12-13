import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ProviderStore } from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfigError } from '../config/errors.js';
import { globalConfigPath, prepareGlobalPreferences } from '../config/write.js';
import { loadConfigFile } from '../config/load.js';
import { GlobalConfigSchema } from '@relavium/shared';
import { createProviderResolver } from '../engine/providers.js';
import { createStandardEnvKeyPolicy } from '../engine/standard-env-policy.js';
import {
  NATIVE_PROMPT_CANCEL,
  type NativePromptFlow,
} from '../render/tui/native-prompt-channel.js';
import { KeychainUnavailableError, type KeychainStore } from '../secrets/keychain.js';
import { captureIo } from '../test-support.js';
import { createProviderSetupCoordinator, type ProviderSetupDeps } from './provider-setup.js';
import type { NativeOnboarding } from '../onboarding/wizard.js';

// The coordinator runs the native setup (`runNativeSetup`); the mock hands every call to one spy, `nativeSetup`, with the setup's deps and its
// `native` together, and reports a setup that ended with nothing stored.
const spies = vi.hoisted(() => ({
  nativeSetup: vi.fn<(deps: { readonly native?: NativeOnboarding }) => Promise<void>>(() =>
    Promise.resolve(),
  ),
}));
vi.mock('../onboarding/wizard.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../onboarding/wizard.js')>();
  return {
    ...actual,
    runNativeSetup: vi.fn(async (deps: object, native: NativeOnboarding) => {
      await spies.nativeSetup({ ...deps, native });
      return { kind: 'finished', stored: false };
    }),
  };
});
const nativeSetup = spies.nativeSetup;

const store: ProviderStore = {
  list: () => [],
  get: () => undefined,
  upsert: () => {
    throw new Error('unexpected');
  },
  beginNativeKeyChange: () => {},
  setKeychainRef: () => {},
  clearKeychainRef: () => {},
};
const keychain: KeychainStore = { get: () => null, set: () => {}, delete: () => false };
const unavailable: KeychainStore = {
  ...keychain,
  get: () => {
    throw new KeychainUnavailableError('private detail');
  },
};

function scriptedFlow(answers: (string | symbol)[]) {
  let controller = new AbortController();
  const messages: string[] = [];
  const flow: NativePromptFlow = {
    pick: () => Promise.reject(new Error('Unexpected session picker in credential fixture.')),
    begin: () => {
      controller = new AbortController();
      return controller.signal;
    },
    end: () => Promise.resolve(),
    cancel: () => controller.abort(),
    note: (m) => {
      messages.push(m);
    },
    busy: () => {},
    select: ({ message, options }) => {
      messages.push(message, ...options.map((o) => `${o.label} ${o.hint ?? ''}`));
      return Promise.resolve(answers.shift() ?? NATIVE_PROMPT_CANCEL);
    },
    confirm: () => Promise.resolve(false),
    text: () => Promise.resolve(NATIVE_PROMPT_CANCEL),
    password: () => Promise.resolve(NATIVE_PROMPT_CANCEL),
  };
  return { flow, messages };
}

describe('provider setup coordinator', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-setup-'));
    vi.clearAllMocks();
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  function fixture(
    answers: (string | symbol)[],
    options: {
      env?: Record<string, string>;
      keychain?: KeychainStore;
      acknowledged?: boolean;
    } = {},
  ) {
    const policy = createStandardEnvKeyPolicy();
    const resolver = createProviderResolver(options.env ?? {}, options.keychain ?? keychain, {
      standardEnvPolicy: policy,
    });
    const scripted = scriptedFlow(answers);
    const deps: ProviderSetupDeps = {
      flow: scripted.flow,
      resolver,
      policy,
      globalConfig: options.acknowledged
        ? { preferences: { keychain_unavailable_acknowledged: true } }
        : undefined,
      home,
      globalConfigPath: globalConfigPath(home),
      assertAdmitting: () => {},
      endpointContext: () => 'Official endpoint',
      publishPreference: (prepared, assertAdmitting) =>
        Promise.resolve(prepared.publish(assertAdmitting)),
      wizard: { store, keychain, io: captureIo().io, writeDefaultModel: () => {} },
    };
    return { deps, policy, resolver, ...scripted };
  }

  it('includes and focuses the missing native provider requested by model repair', async () => {
    const f = fixture([NATIVE_PROMPT_CANCEL]);
    const select = vi.fn(f.deps.flow.select);
    await createProviderSetupCoordinator({
      ...f.deps,
      flow: { ...f.deps.flow, select },
      portable: {
        list: () => [],
        open: () => Promise.resolve(undefined),
        openCatalogUpdate: () => Promise.resolve(undefined),
      },
    }).run('explicit', undefined, 'gemini');
    expect(select.mock.calls[0]?.[0].initialValue).toBe('gemini');
    expect(select.mock.calls[0]?.[0].options.map(({ value }) => value)).toContain('gemini');
  });

  it('suppresses setup when any env key works even if the keychain is unavailable', async () => {
    const f = fixture([], {
      env: { RELAVIUM_OPENAI_API_KEY: 'never-display-this' },
      keychain: unavailable,
    });
    expect(await createProviderSetupCoordinator(f.deps).run('automatic')).toEqual({
      status: 'ready',
      changed: false,
    });
    expect(f.messages).toEqual([]);
  });

  it('publishes explicit source consent and a fresh policy can read it after restart', async () => {
    const f = fixture(['use'], { env: { OPENAI_API_KEY: 'never-display-this' } });
    expect(await createProviderSetupCoordinator(f.deps).run('automatic')).toMatchObject({
      status: 'ready',
      changed: true,
    });
    expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(true);
    const text = readFileSync(globalConfigPath(home), 'utf8');
    expect(text).toContain('OPENAI_API_KEY');
    expect(text).not.toContain('never-display-this');
    const restarted = createStandardEnvKeyPolicy(
      loadConfigFile(globalConfigPath(home), GlobalConfigSchema)?.preferences,
    );
    expect(restarted.allows('openai', 'OPENAI_API_KEY')).toBe(true);
    expect(f.messages.join(' ')).not.toContain('never-display-this');
  });

  it('checks only the selected native account and offers its current models', async () => {
    const f = fixture(['openai', 'refresh_models', 'choose_model', 'gpt-5'], {
      env: { RELAVIUM_OPENAI_API_KEY: 'fixture-key' },
    });
    const refreshNative = vi.fn(() =>
      Promise.resolve({ providers: [{ provider: 'openai', status: 'refreshed' as const }] }),
    );
    const saveDefault = vi.fn(() => Promise.resolve({ kind: 'ephemeral' as const }));
    const coordinator = createProviderSetupCoordinator({
      ...f.deps,
      nativeModels: {
        refreshNative,
        saveDefault,
        load: () => ({
          refreshedAt: undefined,
          entries: [
            {
              provider: 'openai',
              modelId: 'gpt-6.1-terra',
              displayName: 'Terra fixture',
              available: true,
              priceKnown: false,
              pricingSource: 'none',
              deprecated: false,
              toolRestriction: 'Tools need Responses',
            },
            {
              provider: 'openai',
              modelId: 'gpt-5',
              displayName: 'GPT-5',
              available: true,
              priceKnown: true,
              pricingSource: 'catalog',
              deprecated: false,
            },
          ],
        }),
      },
    });
    expect(await coordinator.run('explicit')).toEqual({ status: 'ready', changed: true });
    expect(refreshNative).toHaveBeenCalledOnce();
    expect(refreshNative).toHaveBeenCalledWith('openai', expect.any(AbortSignal));
    expect(saveDefault).toHaveBeenCalledWith('gpt-5', 'openai', expect.any(Function));
    expect(f.messages).toContain('Account model check completed.');
    expect(f.messages.join(' ')).not.toContain('Terra fixture');
    expect(f.messages.join('\n')).not.toContain('fixture-key');
  });

  it.each(['binding', 'limits', 'default', 'late binding', 'late default'])(
    'refuses a changed native choice through publication (%s)',
    async (race) => {
      const f = fixture(['openai', 'choose_model', 'gpt-5', 'cancel'], {
        env: { RELAVIUM_OPENAI_API_KEY: 'fixture-key' },
      });
      const original = '[preferences]\ndefault_model = "earlier"\n';
      const other = '[preferences]\ndefault_model = "concurrent"\n';
      mkdirSync(join(home, '.relavium'));
      const path = globalConfigPath(home);
      writeFileSync(path, original);
      let generation = 1;
      let output = 512;
      const select = f.flow.select;
      const saveDefault = vi.fn(async (model: string, provider: string, admit: () => void) => {
        const prepared = prepareGlobalPreferences(
          { defaultModel: model, defaultProvider: provider },
          home,
        );
        if (race === 'late binding') generation++;
        if (race === 'late default') writeFileSync(path, other);
        await Promise.resolve();
        return { kind: 'saved' as const, ...prepared.publish(admit) };
      });
      const coordinator = createProviderSetupCoordinator({
        ...f.deps,
        flow: {
          ...f.flow,
          select: async (request) => {
            const answer = await select(request);
            if (answer === 'gpt-5') {
              if (race === 'binding') generation++;
              if (race === 'limits') output++;
              if (race === 'default') writeFileSync(path, other);
            }
            return answer;
          },
        },
        nativeModels: {
          load: () => ({
            refreshedAt: undefined,
            entries: [
              {
                modelId: 'gpt-5',
                provider: 'openai',
                displayName: 'GPT-5',
                available: true,
                deprecated: false,
                priceKnown: true,
                pricingSource: 'catalog',
                connectionRevision: String(generation),
                maxOutputTokens: output,
              },
            ],
          }),
          refreshNative: () => Promise.resolve({ providers: [] }),
          saveDefault,
        },
      });
      await coordinator.run('explicit');
      expect(saveDefault).toHaveBeenCalledTimes(race.startsWith('late') ? 1 : 0);
      expect(f.messages).toContain(
        'The connection, model or default changed. Choose a current model.',
      );
      expect(readFileSync(path, 'utf8')).toBe(race.endsWith('default') ? other : original);
    },
  );

  it('defers cancellation and allows explicit provider selection to reoffer consent', async () => {
    const f = fixture([NATIVE_PROMPT_CANCEL, 'openai', 'use'], {
      env: { OPENAI_API_KEY: 'never-display-this' },
    });
    const coordinator = createProviderSetupCoordinator(f.deps);
    expect((await coordinator.run('automatic')).status).toBe('cancelled');
    expect((await coordinator.run('automatic')).status).toBe('deferred');
    expect((await coordinator.run('explicit')).status).toBe('ready');
    expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(true);
  });

  it('routes different key to selected provider without consent', async () => {
    const f = fixture(['manual'], { env: { OPENAI_API_KEY: 'secret' } });
    await createProviderSetupCoordinator(f.deps).run('automatic');
    expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(false);
    expect(nativeSetup).toHaveBeenCalledWith(
      expect.objectContaining({ initialProvider: 'openai' }),
    );
  });

  it('requires separate invocation-only confirmation after prepublication failure', async () => {
    const f = fixture(['use', 'once'], { env: { OPENAI_API_KEY: 'secret' } });
    const deps = {
      ...f.deps,
      publishPreference: () => Promise.reject(new ConfigError('x', 'fail')),
    };
    const outcome = await createProviderSetupCoordinator(deps).run('automatic');
    expect(outcome.notice).toContain('invocation only');
    expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(true);
    expect(f.messages.join(' ')).not.toContain('secret');
    // The recovery card says what it uses (round 2, B6): the variable of the source, never a bare 'Use for this invocation only'.
    expect(f.messages.join('\n')).toContain('Use OPENAI_API_KEY for this invocation only');
    expect(f.messages.join('\n')).not.toContain('Use for this invocation only');
  });

  it('does not grant after a failed write followed by cancel', async () => {
    const f = fixture(['use', 'cancel'], { env: { OPENAI_API_KEY: 'secret' } });
    const deps = {
      ...f.deps,
      publishPreference: () => Promise.reject(new ConfigError('x', 'fail')),
    };
    expect((await createProviderSetupCoordinator(deps).run('automatic')).status).toBe('cancelled');
    expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(false);
  });

  it('retains the published grant when cancellation arrives after rename', async () => {
    const f = fixture(['use'], { env: { OPENAI_API_KEY: 'secret' } });
    const deps: ProviderSetupDeps = {
      ...f.deps,
      publishPreference: (prepared, assertAdmitting) => {
        prepared.publish(assertAdmitting);
        f.flow.cancel();
        return Promise.resolve({ durability: 'unconfirmed' });
      },
    };
    const outcome = await createProviderSetupCoordinator(deps).run('automatic');
    expect(outcome.status).toBe('ready');
    expect(outcome.notice).toContain('unconfirmed');
    expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(true);
  });

  it('remembers only explicit acknowledgement of genuine keychain failure', async () => {
    const f = fixture(['ack'], { keychain: unavailable });
    const coordinator = createProviderSetupCoordinator(f.deps);
    expect((await coordinator.run('automatic')).status).toBe('deferred');
    expect(readFileSync(globalConfigPath(home), 'utf8')).toContain(
      'keychain_unavailable_acknowledged = true',
    );
    expect((await coordinator.run('automatic')).notice).toContain('retry');
    expect(f.policy.allows('anthropic', 'ANTHROPIC_API_KEY')).toBe(false);
  });

  it('refuses a linked target without retry and still requires an explicit invocation choice', async () => {
    const f = fixture(['use', 'cancel'], { env: { OPENAI_API_KEY: 'secret' } });
    mkdirSync(join(home, '.relavium'));
    symlinkSync(join(home, 'absent'), globalConfigPath(home));
    await createProviderSetupCoordinator(f.deps).run('automatic');
    expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(false);
    expect(f.messages.join(' ')).not.toContain('Retry saving');
    expect(f.messages.join(' ')).toContain('symbolic link');
  });

  it('explains custom endpoint ineligibility before opening the chosen manual flow', async () => {
    const f = fixture(['openai']);
    const resolver = {
      ...f.resolver,
      availability: (id: string) =>
        id === 'openai'
          ? {
              status: 'ineligible-custom-endpoint' as const,
              keychainHealth: 'available' as const,
              source: { kind: 'standard-env' as const, name: 'OPENAI_API_KEY' as const },
            }
          : { status: 'missing' as const, keychainHealth: 'available' as const },
    };
    const deps = { ...f.deps, resolver, endpointContext: () => 'Configured custom endpoint' };
    await createProviderSetupCoordinator(deps).run('explicit');
    expect(f.messages.join(' ')).toContain('Configured custom endpoint');
    expect(nativeSetup).toHaveBeenCalledWith(
      expect.objectContaining({ initialProvider: 'openai' }),
    );
    expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(false);
  });

  it('sets a starter default after the first consent and keeps grant when default is cancelled', async () => {
    const f = fixture(['use'], { env: { OPENAI_API_KEY: 'secret' } });
    const writeDefaultModel = vi.fn((model: string, provider: string) => {
      if (!model || !provider) throw new Error('missing model');
      return { kind: 'cancelled' };
    });
    const coordinator = createProviderSetupCoordinator({
      ...f.deps,
      wizard: { ...f.deps.wizard, writeDefaultModel },
    });
    const result = await coordinator.run('automatic');
    expect(writeDefaultModel).toHaveBeenCalledOnce();
    expect(writeDefaultModel.mock.calls[0]?.slice(0, 2)).toEqual(['gpt-5.4-mini', 'openai']);
    expect(result.notice).toContain('Starter default was not saved');
    expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(true);
  });

  it('does not switch starter default when another provider already works', async () => {
    const f = fixture(['openai', 'use'], {
      env: { OPENAI_API_KEY: 'secret', RELAVIUM_ANTHROPIC_API_KEY: 'other-secret' },
    });
    const writeDefaultModel = vi.fn();
    const coordinator = createProviderSetupCoordinator({
      ...f.deps,
      wizard: { ...f.deps.wizard, writeDefaultModel },
    });
    expect((await coordinator.run('explicit')).status).toBe('ready');
    expect(writeDefaultModel).not.toHaveBeenCalled();
    expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(true);
  });

  it('preserves the wizard’s committed key note after a late cancellation', async () => {
    const f = fixture([]);
    vi.mocked(nativeSetup).mockImplementationOnce((deps) => {
      deps.native?.flow.cancel();
      deps.native?.flow.committedNote?.(
        'The provider key was stored; the default was not saved.',
        'Connected',
      );
      return Promise.resolve();
    });
    const result = await createProviderSetupCoordinator(f.deps).run('automatic');
    expect(result).toEqual({
      status: 'ready',
      changed: true,
      notice: 'Connected: The provider key was stored; the default was not saved.',
    });
  });

  it('does not swallow an unrelated failure merely because cancellation also happened', async () => {
    const f = fixture(['use'], { env: { OPENAI_API_KEY: 'secret' } });
    const failure = new Error('unexpected failure');
    const deps = {
      ...f.deps,
      publishPreference: () => {
        f.flow.cancel();
        return Promise.reject(failure);
      },
    };
    await expect(createProviderSetupCoordinator(deps).run('automatic')).rejects.toBe(failure);
    expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(false);
  });

  it('does not invent a keychain failure for a missing key', async () => {
    const f = fixture([]);
    await createProviderSetupCoordinator(f.deps).run('automatic');
    expect(nativeSetup).toHaveBeenCalled();
    expect(f.messages.join(' ')).not.toContain('unavailable');
  });

  // ── MVP-11 Step 2.4 (ADR-0146 §6): one first screen, no dead end ───────────────────────────────────────────────────────────

  describe('the explicit Providers list', () => {
    it('says what each row is and what Enter does, by display name, and never points at the screen it is on', async () => {
      const f = fixture([NATIVE_PROMPT_CANCEL]);
      await createProviderSetupCoordinator(f.deps).run('explicit');
      const list = f.messages.filter((message) => message.includes('no key yet'));
      expect(list).toEqual([
        'Anthropic no key yet · Enter add one',
        'OpenAI no key yet · Enter add one',
        'Google Gemini no key yet · Enter add one',
        'DeepSeek no key yet · Enter add one',
      ]);
      const text = f.messages.join('\n');
      expect(text).not.toContain('open `/providers`');
      expect(text).not.toContain("provider 'anthropic'");
    });

    it.each(['keep', 'remove'] as const)(
      'honors %s for a saved built-in key under its custody claim',
      async (answer) => {
        let held = false;
        const archive = vi.fn(() => expect(held).toBe(true));
        const localKeychain = {
          ...keychain,
          get: () => 'fixture-native-key',
          delete: vi.fn(() => {
            expect(held).toBe(true);
            return true;
          }),
          claimBuiltIn: () => {
            held = true;
            return Promise.resolve({
              verify: () => held,
              close: () => {
                held = false;
              },
            });
          },
        };
        const f = fixture(['openai', 'remove_key', answer, 'done'], { keychain: localKeychain });
        const select = f.flow.select;
        const outcome = await createProviderSetupCoordinator({
          ...f.deps,
          popup: true,
          archiveNativeConnection: archive,
          wizard: { ...f.deps.wizard, keychain: localKeychain },
          flow: {
            ...f.flow,
            select: (request) => {
              if (request.message === 'Remove OpenAI and its saved key?') expect(held).toBe(true);
              return select(request);
            },
          },
        }).run('explicit');
        expect(archive).toHaveBeenCalledTimes(answer === 'remove' ? 1 : 0);
        expect(localKeychain.delete).toHaveBeenCalledTimes(answer === 'remove' ? 1 : 0);
        expect(outcome.changed).toBe(answer === 'remove');
        expect(held).toBe(false);
      },
    );

    it('offers an environment key that was declined with Not now again, and Enter on its row asks for the consent again', async () => {
      const f = fixture(['defer', 'openai', 'use'], {
        env: { OPENAI_API_KEY: 'never-display-this' },
      });
      const coordinator = createProviderSetupCoordinator(f.deps);
      expect((await coordinator.run('automatic')).status).toBe('deferred');
      expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(false);
      const before = f.messages.length;
      const explicit = await coordinator.run('explicit');
      expect(f.messages.slice(before)).toContain('OpenAI OPENAI_API_KEY is set · Enter review it');
      expect(
        f.messages.filter((message) => message.includes('Allow this source?')),
        'the consent card was asked a second time, from the list',
      ).toHaveLength(2);
      expect(explicit.status).toBe('ready');
      expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(true);
      expect(f.messages.join(' ')).not.toContain('never-display-this');
    });
  });

  describe('only the automatic first run says how it ended, and only what is true (MVP-11 unit 6: C-F5, O13)', () => {
    it.each([
      // A card remembers nothing, so on the Home's surface the line says the setup opens again; a stand-alone chat's says how to reopen it.
      ['home' as const, 'Setup closed · it opens again next launch'],
      [
        'standalone-chat' as const,
        'Setup skipped · restart this chat to open provider setup any time',
      ],
    ])(
      'leaving the first card of a keyless first run, on %s, leaves the line of a run that was left',
      async (surface, line) => {
        const f = fixture([NATIVE_PROMPT_CANCEL], { env: { OPENAI_API_KEY: 'x-secret' } });
        const result = await createProviderSetupCoordinator({
          ...f.deps,
          credentialSurface: surface,
        }).run('automatic');
        expect(result).toEqual({ status: 'cancelled', changed: false, notice: line });
      },
    );

    it('Not now on the environment key of the first run is remembered for the process only: the line says it opens again next launch', async () => {
      const f = fixture(['defer'], { env: { OPENAI_API_KEY: 'x-secret' } });
      const result = await createProviderSetupCoordinator(f.deps).run('automatic');
      expect(result).toEqual({
        status: 'deferred',
        changed: false,
        notice: 'Setup closed · it opens again next launch',
      });
    });

    it('closing a Providers list the person opened says nothing, keyless or not (the residue rule, O13)', async () => {
      const f = fixture([NATIVE_PROMPT_CANCEL]);
      expect(await createProviderSetupCoordinator(f.deps).run('explicit')).toEqual({
        status: 'cancelled',
        changed: false,
      });
    });

    it('Not now on an environment key reached from a Providers list the person opened says nothing either', async () => {
      const f = fixture(['openai', 'defer'], { env: { OPENAI_API_KEY: 'x-secret' } });
      expect(await createProviderSetupCoordinator(f.deps).run('explicit')).toEqual({
        status: 'deferred',
        changed: false,
      });
    });

    it('closing the Providers list of a Home that already has a key skips nothing, and says nothing', async () => {
      const f = fixture([NATIVE_PROMPT_CANCEL], { env: { RELAVIUM_OPENAI_API_KEY: 'a-key' } });
      expect(await createProviderSetupCoordinator(f.deps).run('explicit')).toEqual({
        status: 'cancelled',
        changed: false,
      });
    });
  });

  describe('a locked keychain is said first', () => {
    it('offers Retry keychain, the remembered reminder and Not now; no Enter a key (it would be checked and then lost)', async () => {
      const f = fixture(['cancel'], { keychain: unavailable });
      await createProviderSetupCoordinator(f.deps).run('automatic');
      const text = f.messages.join('\n');
      expect(text).toContain('Retry keychain');
      expect(text).toContain('Remember this and continue without a key');
      expect(text).toContain('Not now');
      expect(text).not.toContain('Enter a key');
      expect(text).not.toContain('Enter a different key');
      expect(nativeSetup, 'no key prompt was opened').not.toHaveBeenCalled();
    });

    it('names the environment variable once, as a variable name, and no shell command; says what Remember saves', async () => {
      const f = fixture(['cancel'], { keychain: unavailable });
      await createProviderSetupCoordinator(f.deps).run('automatic');
      const text = f.messages.join('\n');
      expect(text.split('RELAVIUM_ANTHROPIC_API_KEY')).toHaveLength(2);
      expect(text).not.toContain('export');
      expect(text).not.toContain('relavium provider');
      expect(text).toContain('remembers in your global config that the OS keychain is unavailable');
      // What is persisted is only that flag; the automatic setup still opens for an environment variable or a custom endpoint.
      expect(text).not.toContain('stops opening itself');
    });

    it('leaves out the reminder once it is remembered, and still offers no key entry', async () => {
      // The list opens first (explicit); picking a provider reaches the keychain step.
      const f = fixture(['anthropic', 'cancel'], { keychain: unavailable, acknowledged: true });
      await createProviderSetupCoordinator(f.deps).run('explicit');
      const text = f.messages.join('\n');
      expect(text, 'the keychain step was reached').toContain('Retry keychain');
      expect(text).not.toContain('Remember this');
      expect(text).not.toContain('Enter a key');
    });
  });

  it('an answer the keychain step did not offer (`ack` once the reminder is remembered) writes nothing', async () => {
    const f = fixture(['anthropic', 'ack'], { keychain: unavailable, acknowledged: true });
    const result = await createProviderSetupCoordinator(f.deps).run('explicit');
    expect(result).toEqual({ status: 'cancelled', changed: false });
    expect(existsSync(globalConfigPath(home)), 'no second reminder was written').toBe(false);
  });

  describe('a key is never checked and then lost: every road to the key prompt stops at the keychain card when the keychain is down (G19)', () => {
    const KEYCHAIN_CARD = 'The OS keychain is unavailable, so a key cannot be stored.';
    const customEndpointResolver = (f: ReturnType<typeof fixture>) => ({
      ...f.resolver,
      availability: (id: string) =>
        id === 'anthropic'
          ? {
              status: 'ineligible-custom-endpoint' as const,
              keychainHealth: 'unavailable' as const,
              source: { kind: 'standard-env' as const, name: 'ANTHROPIC_API_KEY' as const },
            }
          : { status: 'unavailable' as const, keychainHealth: 'unavailable' as const },
    });

    it('A: the environment-key consent card does not offer Enter a different key, and an answer of manual still ends at the keychain card', async () => {
      // The script answers `manual` anyway: the guard is in the route, not only in the options.
      const f = fixture(['anthropic', 'manual', 'cancel'], {
        env: { ANTHROPIC_API_KEY: 'never-display-this' },
        keychain: unavailable,
      });
      await createProviderSetupCoordinator(f.deps).run('explicit');
      const text = f.messages.join('\n');
      const consentAt = text.indexOf('Allow this source?');
      expect(consentAt, 'the consent card was shown').toBeGreaterThan(-1);
      expect(text.slice(consentAt, text.indexOf(KEYCHAIN_CARD))).not.toContain(
        'Enter a different key',
      );
      expect(text, 'the keychain card was shown').toContain(KEYCHAIN_CARD);
      expect(nativeSetup, 'no key prompt was opened').not.toHaveBeenCalled();
      expect(text).not.toContain('never-display-this');
    });

    it('B: a usable RELAVIUM_ variable does not offer Enter a different key either, and an answer of manual still ends at the keychain card', async () => {
      const f = fixture(['anthropic', 'manual', 'cancel'], {
        env: { RELAVIUM_ANTHROPIC_API_KEY: 'never-display-this' },
        keychain: unavailable,
      });
      await createProviderSetupCoordinator(f.deps).run('explicit');
      const text = f.messages.join('\n');
      const cardAt = text.indexOf('Done');
      expect(cardAt, 'the Provider action card was shown').toBeGreaterThan(-1);
      expect(text.slice(0, text.indexOf(KEYCHAIN_CARD))).not.toContain('Enter a different key');
      expect(text, 'the keychain card was shown').toContain(KEYCHAIN_CARD);
      expect(nativeSetup, 'no key prompt was opened').not.toHaveBeenCalled();
    });

    it.each(['explicit', 'automatic'] as const)(
      'C: a custom endpoint with a standard variable, in %s mode, goes to the keychain card and not to the key prompt',
      async (mode) => {
        const f = fixture(mode === 'explicit' ? ['anthropic', 'cancel'] : ['cancel'], {
          env: { ANTHROPIC_API_KEY: 'never-display-this' },
          keychain: unavailable,
        });
        const deps = {
          ...f.deps,
          resolver: customEndpointResolver(f),
          endpointContext: () => 'Configured custom endpoint',
        };
        await createProviderSetupCoordinator(deps).run(mode);
        const text = f.messages.join('\n');
        expect(text).toContain('cannot be used with the configured custom endpoint');
        expect(text, 'the keychain card was shown').toContain(KEYCHAIN_CARD);
        expect(nativeSetup, 'no key prompt was opened').not.toHaveBeenCalled();
      },
    );

    it('with the keychain healthy the same three roads still reach the key prompt (the gate is the keychain, not the card)', async () => {
      const consent = fixture(['anthropic', 'manual'], { env: { ANTHROPIC_API_KEY: 'x-secret' } });
      await createProviderSetupCoordinator(consent.deps).run('explicit');
      expect(consent.messages.join('\n')).toContain('Enter a different key');
      expect(nativeSetup).toHaveBeenCalledTimes(1);
      vi.clearAllMocks();
      const usable = fixture(['anthropic', 'manual'], {
        env: { RELAVIUM_ANTHROPIC_API_KEY: 'x-secret' },
      });
      await createProviderSetupCoordinator(usable.deps).run('explicit');
      expect(nativeSetup).toHaveBeenCalledTimes(1);
    });
  });

  describe('the environment-key consent starts on Not now (Step 2 interim; the input guards are Step 6)', () => {
    it('asks for the answer with Not now first, so an Enter that was already on its way grants nothing', async () => {
      const seen: (string | undefined)[] = [];
      const f = fixture(['defer'], { env: { OPENAI_API_KEY: 'x-secret' } });
      const flow: NativePromptFlow = {
        ...f.deps.flow,
        select: (options) => {
          seen.push(options.initialValue);
          return f.deps.flow.select(options);
        },
      };
      await createProviderSetupCoordinator({ ...f.deps, flow }).run('automatic');
      expect(seen).toEqual(['defer']);
      expect(f.policy.allows('openai', 'OPENAI_API_KEY')).toBe(false);
    });
  });

  it('shows the intro note on the card from its first row', async () => {
    const f = fixture([NATIVE_PROMPT_CANCEL]);
    const notes: string[] = [];
    const flow = { ...f.deps.flow, note: (message: string) => notes.push(message) };
    await createProviderSetupCoordinator({ ...f.deps, flow }).run('explicit', 'Why this opened.');
    expect(notes[0]).toBe('Why this opened.');
  });
});
