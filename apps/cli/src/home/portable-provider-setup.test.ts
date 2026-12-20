import { hasLocalReviewedConnection } from '../providers/connection-inventory.js';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { createProviderKeyStore } from '@relavium/db/provider-keys';
import {
  CostTracker,
  FallbackChain,
  prepareOutputCapPlan,
  quoteScopedSpend,
  scopedChargeUncertainty,
} from '@relavium/llm';
import { prepareScopedSpend, type ScopedSpendOwner } from '@relavium/llm/scoped-spending';
import { createRoutePriceOverrideStore } from '@relavium/db';
import { expect, it, vi } from 'vitest';

import { loadResolvedConfig } from '../config/load.js';
import { globalConfigDir } from '../config/paths.js';
import { prepareGlobalPreferences } from '../config/write.js';
import { createProviderResolver } from '../engine/providers.js';
import { readPublishedModelRoster } from '../engine/published-model-roster.js';
import { readReviewedModelChoices } from '../engine/reviewed-model-catalog-view.js';
import { localCatalogDirectory } from '../engine/signed-catalog/public-directory.js';
import * as proposals from '../engine/signed-catalog/setup-proposals.js';
import { bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { openSessionStore } from '../history/session-open.js';
import { admitProviderRoute } from '../providers/approved-route.js';
import { approvalRegistryState } from '../providers/approval-registry.js';
import * as registrySupport from '../providers/draft-registry.js';
import { providerKeyRegistryScope } from '../providers/draft-registry.js';
import * as routeDiscovery from '../providers/route-discovery.js';
import { prepareProviderRouteReview } from '../providers/route-preview.js';
import { chatConnectionId, reviewedModelRateReader } from '../providers/route-spending.js';
import type { NativePromptFlow } from '../render/tui/native-prompt-channel.js';
import { NATIVE_PROMPT_BACK } from '../render/tui/native-prompt-channel.js';
import { KeychainUnavailableError } from '../secrets/keychain.js';
import * as osKeychain from '../secrets/os-keychain.js';
import { withPackagedChat } from './packaged-chat.test-support.js';
import { changePortableProviderKey } from './portable-provider-key.js';
import {
  ADD_LOCAL_PROVIDER,
  BROWSE_CATALOG_PROVIDERS,
  createPortableProviderSetup,
} from './portable-provider-setup.js';

it.skipIf(process.platform === 'win32').each([
  ['', 'http://127.0.0.1:11434/v1'],
  ['http://127.0.0.1:18181/v1', 'http://127.0.0.1:18181/v1'],
])(
  'uses the expected Ollama address when the address field receives %s',
  async (entered, expected) => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-local-default-'));
    const opened = openSessionStore(home);
    const signal = new AbortController().signal;
    try {
      const review = vi.fn();
      const flow: NativePromptFlow = {
        begin: () => signal,
        end: () => Promise.resolve(),
        cancel: () => undefined,
        note: () => undefined,
        busy: () => undefined,
        confirm: () => Promise.reject(new Error('Unexpected confirmation')),
        password: () => Promise.reject(new Error('Unexpected key')),
        pick: () => Promise.reject(new Error('Unexpected model picker')),
        text: ({ message, validate }) => {
          expect(message).toBe('Local API address');
          expect(validate?.(entered)).toBeUndefined();
          return Promise.resolve(entered);
        },
        select: ({ message, details }) => {
          if (message === 'Connect a local server') return Promise.resolve('ollama');
          expect(message).toBe('Read models from this local server?');
          expect(details?.join(' ')).toContain(expected);
          review();
          return Promise.resolve(NATIVE_PROMPT_BACK);
        },
      };
      const setup = createPortableProviderSetup({
        db: opened.db,
        home,
        cwd: home,
        now: Date.now,
        env: {},
        providers: createProviderResolver({}),
        localPresence: () => Promise.resolve([]),
        size: () => ({ cols: 80, rows: 24 }),
        writeDefault: () => Promise.reject(new Error('Unexpected default write')),
      });
      await setup.open(ADD_LOCAL_PROVIDER, {
        flow,
        prompt: flow,
        signal,
        assertAdmitting: () => signal.throwIfAborted(),
      });
      expect(review).toHaveBeenCalledOnce();
      expect(setup.list()).toEqual([]);
    } finally {
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it
  .skipIf(process.platform === 'win32')
  .each([
    'manual',
    'discovered',
    'hosted',
    'large-input',
    'large-total-only',
    'combined-overflow',
    'invalid-usage',
    'large-reasoning',
    'contradictory',
  ] as const)('handles a %s model through the real local connection path', async (source) => {
  const requests: string[] = [];
  const outputCaps: unknown[] = [];
  const model = 'Local/Model';
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          data: [
            { id: 'Local/Embedding', kind: 'embedding' },
            {
              id: model,
              kind: 'chat',
              context_length: 32768,
              max_output_tokens: 2048,
              capabilities: { streaming: true },
            },
          ],
        }),
      );

      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      if (source === 'manual') {
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (part: string) => {
          body += part;
        });
        req.on('end', () => {
          const payload: unknown = JSON.parse(body);
          if (payload && typeof payload === 'object' && 'max_tokens' in payload)
            outputCaps.push(payload.max_tokens);
        });
      } else req.resume();
      res.setHeader('Content-Type', 'text/event-stream');
      const promptTokens =
        source === 'large-input' ? 32769 : source === 'combined-overflow' ? 32767 : 4;
      const message = {
        id: 'reply',
        model,
        choices: [{ index: 0, delta: { content: 'Local reply' }, finish_reason: 'stop' }],
        usage:
          source === 'invalid-usage'
            ? ['malformed fixture']
            : source === 'large-total-only'
              ? { total_tokens: 40_000 }
              : {
                  prompt_tokens: promptTokens,
                  completion_tokens: 2,
                  total_tokens: promptTokens + 2,
                  ...(source === 'large-reasoning' || source === 'contradictory'
                    ? {
                        completion_tokens_details: {
                          reasoning_tokens: source === 'large-reasoning' ? 33 : 3,
                        },
                      }
                    : {}),
                },
      };
      res.end(`data: ${JSON.stringify(message)}\n\ndata: [DONE]\n\n`);
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;
  const bound = server.address();
  if (bound === null || typeof bound === 'string')
    throw new Error('Fixture server has no TCP address');
  const base = `http://127.0.0.1:${bound.port}/v1`;
  const home = mkdtempSync(join(tmpdir(), 'relavium-portable-setup-'));
  const opened = openSessionStore(home);
  try {
    const providers = createProviderResolver({}, undefined, {
      reviewedRoutes: { home, cwd: home },
    });
    const fixtureChoices = [
      'manual',
      source === 'manual' ? 'manual' : 'read',
      ...(source === 'hosted' ? ['back'] : ['approve', 'continue', model, 'use']),
    ];
    const fixtureAnswers = [
      'local-lab',
      base,
      ...(source === 'manual' ? [model, '32768', '32768'] : []),
    ];
    const notes: string[] = [];
    const choices = [...fixtureChoices];
    const answers = [...fixtureAnswers];
    const signal = new AbortController().signal;
    const flow: NativePromptFlow = {
      begin: () => signal,
      end: () => Promise.resolve(),
      cancel: () => undefined,
      note: (message) => {
        notes.push(message);
      },
      busy: () => undefined,
      pick: async ({ load }) => {
        if (source === 'manual') throw new Error('Unexpected picker');
        const page = await load('', false, signal);
        if (!('options' in page)) throw new Error('Local model list was unavailable.');
        expect(page.options.map(({ value }) => value)).toEqual([model, '\u0000manual-model']);
        return model;
      },
      confirm: () => Promise.reject(new Error('Unexpected confirmation')),
      password: () => Promise.reject(new Error('A local route needs no key')),
      text: ({ validate }) => {
        const text = answers.shift();
        if (text === undefined) throw new Error('Missing fixture answer');
        expect(validate?.(text)).toBeUndefined();
        return Promise.resolve(text);
      },
      select: ({ message, options, details }) => {
        if (message === 'Review the destination' && choices[0] === 'continue') {
          expect(options[0]?.label).toBe('Next page');
          return Promise.resolve('continue');
        }
        const selected = choices.shift();
        if (selected === undefined) throw new Error('Missing fixture choice');
        expect(
          options.some(({ value }) => value === selected),
          `${message} / ${selected} / ${notes.join(' · ')}`,
        ).toBe(true);
        if (message === 'Read models from this local server?' && source !== 'manual') {
          expect(options.find(({ value }) => value === selected)?.guarded).toBe(true);
          expect(requests).toEqual([]);
        }
        if (message === 'Review local chat model') {
          expect(details?.join(' ')).toContain('incurs no upstream charges');
          expect(options.find(({ value }) => value === 'approve')?.guarded).toBe(true);
        }
        if (message === 'Approve this destination?') {
          expect(options.find(({ value }) => value === 'continue')?.guarded).toBe(true);
          expect(details?.join(' ')).toContain('Billing class local');
          expect(details?.join(' ')).toContain('Terms unavailable');
          expect(
            createProviderDraftStore(opened.db).inspect('local-lab', 'default')?.approval,
          ).toBeUndefined();
        }
        return Promise.resolve(selected);
      },
    };
    const setup = createPortableProviderSetup({
      db: opened.db,
      home,
      cwd: home,
      now: Date.now,
      localPresence: () => Promise.resolve([]),
      env: {},
      providers,
      size: () => ({ cols: 100, rows: 40 }),
      writeDefault: (model, provider, admit, deployment) => {
        const saved = prepareGlobalPreferences(
          {
            defaultModel: model,
            defaultProvider: provider,
            defaultDeployment: deployment,
          },
          home,
        ).publish(admit);
        return Promise.resolve({ kind: 'saved', durability: saved.durability });
      },
    });
    const open = () =>
      setup.open(ADD_LOCAL_PROVIDER, {
        flow,
        prompt: flow,
        signal,
        assertAdmitting: () => signal.throwIfAborted(),
      });
    if (source === 'manual') {
      choices.splice(3, choices.length, 'back');
      expect(await open()).toBeUndefined();
      expect(notes.at(-1)).toContain('Needs attention');
      expect(hasLocalReviewedConnection(opened.db, Date.now(), globalConfigDir(home), {})).toBe(
        false,
      );
      expect(answers).toEqual([]);
      expect(choices).toEqual([]);
      choices.push(...fixtureChoices);
      answers.push(...fixtureAnswers);
    }
    const openedProvider = await open();
    if (source === 'hosted') {
      expect(openedProvider).toBeUndefined();
      expect(createProviderDraftStore(opened.db).get('local-lab')).toBeUndefined();
      expect(requests).toEqual(['GET /v1/models']);
      expect(choices).toEqual([]);
      return;
    }
    expect(openedProvider).toMatchObject({ kind: 'saved' });
    expect(hasLocalReviewedConnection(opened.db, Date.now(), globalConfigDir(home), {})).toBe(true);
    expect(setup.list()).toMatchObject([
      { name: 'local-lab', hasCurrentKey: false, routes: [{ id: 'default', access: 'keyless' }] },
    ]);
    const drafts = createProviderDraftStore(opened.db);
    expect(drafts.list().map(({ draft }) => draft.definition.id)).toEqual(['local-lab']);
    expect(drafts.get('local-lab')?.definition.models).toMatchObject([
      { id: model, local_execution: true },
    ]);
    expect(choices).toEqual([]);
    const config = loadResolvedConfig({ cwd: home, home }).config.chat;
    expect(config.defaultDeployment).toMatchObject({
      provider: 'local-lab',
      model: 'Local/Model',
      route: 'default',
      routeKey: createProviderDraftStore(opened.db).inspect('local-lab', 'default')?.approval
        ?.routeKey,
    });
    expect(answers).toEqual([]);
    const directory = globalConfigDir(home);
    const connection = admitProviderRoute({
      provider: 'local-lab',
      route: 'default',
      directory,
      home,
      cwd: home,
      env: {},
      operation: 'generate',
    });
    const modelRate = reviewedModelRateReader(connection, opened.db, directory, Date.now());
    expect(modelRate(model)).toMatchObject({ kind: 'no-charge', selectable: true });
    expect(modelRate('Local/Other')).toMatchObject({ kind: 'unpriced', selectable: false });
    const deployment = config.defaultDeployment;
    const resolved = providers.resolveProvider('local-lab', model, deployment);
    if (resolved === undefined) throw new Error('No reviewed runtime adapter');
    expect(resolved.supports.streaming).toBe(true);
    const chain = new FallbackChain([{ provider: resolved, model, maxAttempts: 1 }], {
      keyFor: () => '',
      costTracker: new CostTracker(),
      sleep: () => Promise.resolve(),
    });
    const stream = async (text = 'ping', maxTokens: number | null = 32) => {
      const chunks = [];
      for await (const chunk of chain.stream({
        model,
        messages: [{ role: 'user', content: [{ type: 'text', text }] }],
        ...(maxTokens === null ? {} : { maxTokens }),
      }))
        chunks.push(chunk);
      return chunks;
    };
    if (
      source === 'large-input' ||
      source === 'large-total-only' ||
      source === 'combined-overflow' ||
      source === 'invalid-usage' ||
      source === 'large-reasoning' ||
      source === 'contradictory'
    ) {
      const chunks = await stream();
      expect(chunks.some((chunk) => chunk.type === 'stop')).toBe(false);
      const terminal = chunks.at(-1);
      if (terminal?.type !== 'error') throw new Error('Missing route error');
      expect(scopedChargeUncertainty(terminal.error)).toEqual({ noCharge: true });
      expect(terminal.error.message).toContain('No amount reserved');
      expect(terminal).toMatchObject({
        type: 'error',
        error: { code: 'route_spend_uncertain', retryable: false },
      });
      expect(requests).toEqual(['GET /v1/models', 'POST /v1/chat/completions']);
      return;
    }
    if (source === 'manual') {
      // The same prompt fits with 32 output tokens but exceeds the window with 2048.
      // Separately, multibyte input can exceed the final body limit.
      const long = 'x'.repeat(127000);
      for (const [text, allowance] of [
        [long, 2048],
        ['字'.repeat(45000), 32],
      ] as const) {
        expect((await stream(text, allowance)).at(-1)).toMatchObject({
          type: 'error',
          error: { code: 'route_request_limit' },
        });
      }
      expect((await stream('ping', 32768)).at(-1)).toMatchObject({
        type: 'error',
        error: { code: 'route_request_limit' },
      });
      expect(requests).toEqual([]);
      expect((await stream(long, 32)).at(-1)).toMatchObject({ type: 'stop' });
    }
    // Ordinary serialized history and tools can occupy more bytes than tokens.
    expect(await (source === 'manual' ? stream('x'.repeat(33000), null) : stream())).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'text_delta', text: 'Local reply' }),
        expect.objectContaining({ type: 'stop' }),
      ]),
    );
    if (source === 'manual') expect(outputCaps).toEqual([32, 4096]);
    expect(requests).toEqual([
      ...(source === 'discovered' ? ['GET /v1/models'] : ['POST /v1/chat/completions']),
      'POST /v1/chat/completions',
    ]);
  } finally {
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
    opened.close();
    rmSync(home, { recursive: true, force: true });
  }
});

it.each(['approved', 'missing', 'cancelled', 'unlisted'] as const)(
  'reviews only a generated environment source without portable keychain support (%s)',
  async (outcome) => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-env-setup-'));
    const opened = openSessionStore(home);
    const signal = new AbortController().signal;
    const storage = vi.spyOn(registrySupport, 'hasSupportedKeyStorage').mockReturnValue(false);
    const check = vi
      .spyOn(routeDiscovery, 'discoverApprovedProviderModels')
      .mockImplementation(async (connection, current) => {
        await connection.readCredential?.(current);
        return {
          kind: 'complete',
          models: [{ id: 'deepseek-v4.1-flash', capabilities: {} }],
        };
      });
    const name = 'RELAVIUM_PROVIDER_EVREN_API_KEY';
    const env: Record<string, string | undefined> = {
      [name]: outcome === 'missing' ? undefined : 'fixture-transient-key',
    };
    const providers = createProviderResolver(env, undefined, {
      reviewedRoutes: { home, cwd: home },
    });
    const saved: string[] = [];
    const setup = createPortableProviderSetup({
      db: opened.db,
      home,
      cwd: home,
      now: Date.now,
      env,
      providers,
      size: () => ({ cols: 80, rows: 24 }),
      writeDefault: (model, provider, admit, deployment) => {
        const result = prepareGlobalPreferences(
          { defaultModel: model, defaultProvider: provider, defaultDeployment: deployment },
          home,
        ).publish(admit);
        saved.push(model);
        return Promise.resolve({ kind: 'saved', durability: result.durability });
      },
    });
    const prompts: string[] = [];
    const flow: NativePromptFlow = {
      begin: () => signal,
      end: () => Promise.resolve(),
      cancel: () => undefined,
      note: (message) => expect(message).not.toContain('fixture-transient-key'),
      busy: () => undefined,
      confirm: () => Promise.reject(new Error('Unexpected confirmation')),
      password: () => Promise.reject(new Error('Unexpected key prompt')),
      text: () => Promise.reject(new Error('Unexpected text')),
      pick: () => Promise.resolve(prompts.length === 0 ? 'evren' : NATIVE_PROMPT_BACK),
      select: ({ message, options, details, initialValue }) => {
        prompts.push(message);
        expect(details?.join(' ') ?? '').not.toContain('fixture-transient-key');
        if (message === 'Connect to EVREN?') {
          expect(options[0]?.label).toBe('Review source');
          return Promise.resolve('continue');
        }
        if (message === 'EVREN account checked') return Promise.resolve('model');
        if (message === 'Choose the default for new chats') {
          expect(options.map(({ value }) => value)).toEqual(['deepseek-v4.1-flash']);
          return Promise.resolve(outcome === 'unlisted' ? 'glm-5.3' : 'deepseek-v4.1-flash');
        }
        if (message === 'Use evren / deepseek-v4.1-flash for new chats?')
          return Promise.resolve('use');
        expect(details).toContain(name);
        expect(initialValue).toBe('back');
        expect(options[0]?.label).toBe(outcome === 'missing' ? 'Back' : 'Not now');
        expect(options.some(({ value }) => value === 'approve')).toBe(outcome !== 'missing');
        return Promise.resolve(
          outcome === 'approved' || outcome === 'unlisted' ? 'approve' : 'back',
        );
      },
    };
    try {
      await setup.open(BROWSE_CATALOG_PROVIDERS, {
        flow,
        prompt: flow,
        signal,
        assertAdmitting: () => signal.throwIfAborted(),
      });
      const approval = createProviderDraftStore(opened.db).inspect('evren', 'default')?.approval;
      expect(saved).toEqual(outcome === 'approved' ? ['deepseek-v4.1-flash'] : []);
      if (outcome !== 'approved' && outcome !== 'unlisted') {
        expect(approval).toBeUndefined();
        expect(check).not.toHaveBeenCalled();
        return;
      }
      expect(approval?.authority).toEqual({ kind: 'interactive', credentialSource: 'environment' });
      expect(check).toHaveBeenCalledOnce();
      const directory = globalConfigDir(home);
      const choices = () =>
        readReviewedModelChoices(
          opened.db,
          providers,
          Date.now(),
          true,
          readPublishedModelRoster(opened.db, directory, Date.now()),
        );
      expect(setup.list()[0]?.routes[0]?.access).toBe('environment');
      expect(hasLocalReviewedConnection(opened.db, Date.now(), directory, env)).toBe(true);
      expect(providers.inspectReviewedRoute?.('evren', 'default')).toBeDefined();
      expect(
        choices().some(
          (row) => row.provider === 'evren' && row.available && row.deployment !== undefined,
        ),
      ).toBe(true);
      expect(JSON.stringify(choices())).not.toContain('fixture-transient-key');
      if (outcome === 'unlisted') {
        const notes: string[] = [];
        const actions = [
          'default',
          'refresh',
          'default',
          'glm-5.3',
          'default',
          'deepseek-v4.1-flash',
          'use',
        ];
        let picks = 0;
        const management: NativePromptFlow = {
          ...flow,
          note: (text) => notes.push(text),
          select: ({ message, options }) => {
            const action = actions.shift();
            if (action === undefined) throw new Error('Unexpected management prompt');
            if (message === 'Choose the default for new chats') {
              expect(options.map(({ value }) => value)).toEqual(['deepseek-v4.1-flash']);
              picks++;
            }
            if (action === 'use') env[name] = 'fixture-replaced-key';
            return Promise.resolve(action);
          },
        };
        await setup.open('evren', {
          flow: management,
          prompt: management,
          signal,
          assertAdmitting: () => signal.throwIfAborted(),
        });
        expect(actions).toEqual([]);
        expect(picks).toBe(2);
        expect(notes).toContain('Checked 1 declared model. The saved listing is unchanged.');
        expect(notes.join(' ')).not.toContain('fixture-replaced-key');
        expect(saved).toEqual([]);
      }
      delete env[name];
      expect(setup.list()[0]?.routes[0]?.access).toBeUndefined();
      expect(hasLocalReviewedConnection(opened.db, Date.now(), directory, env)).toBe(false);
      expect(providers.inspectReviewedRoute?.('evren', 'default')).toBeUndefined();
      expect(choices().some((row) => row.provider === 'evren')).toBe(false);
    } finally {
      check.mockRestore();
      storage.mockRestore();
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform === 'win32').each(['escape', 'keys-saved-elsewhere'] as const)(
  'opens the masked EVREN key field directly after review, then handles %s',
  async (exit) => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-catalog-connection-'));
    const opened = openSessionStore(home);
    const signal = new AbortController().signal;
    const prompts: string[] = [];
    const setKey = vi.fn();
    const keychain = vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
      get: () => 'fixture-key-saved-elsewhere',
      set: setKey,
      delete: () => false,
    });
    try {
      const flow: NativePromptFlow = {
        begin: () => signal,
        end: () => Promise.resolve(),
        cancel: () => undefined,
        note: () => undefined,
        busy: () => undefined,
        confirm: () => Promise.reject(new Error('Unexpected confirmation')),
        text: () =>
          Promise.reject(new Error('The catalog connection must supply the API settings')),
        pick: async ({ load, initialQuery }) => {
          if (prompts.length > 0) {
            expect(initialQuery).toBe('evren');
            expect(await load('evren', false, signal)).toMatchObject({
              position: { page: 1, value: 'evren' },
            });
            prompts.push('restored');
            return NATIVE_PROMPT_BACK;
          }
          const result = await load('evren', false, signal);
          expect(result).toEqual({
            options: [{ value: 'evren', label: 'EVREN', hint: 'Ready to connect' }],
          });
          return 'evren';
        },
        select: async ({ message, details, options }) => {
          prompts.push(message);
          expect(details?.join('\n')).toContain('https://evren-llmapi.ssyz.org.tr:443/v1');
          expect(details?.join('\n')).toContain('Billing class credits');
          expect(details?.join('\n')).toContain('Definition source Published catalog');
          expect(options).toEqual([
            { value: 'continue', label: 'Continue to API key', guarded: true },
          ]);
          if (prompts.length === 1) return 'continue';
          if (exit === 'escape') return NATIVE_PROMPT_BACK;
          expect(
            await changePortableProviderKey(globalConfigDir(home), 'evren', 'default', 'key', {
              flow,
              prompt: { ...flow, password: () => Promise.resolve('fixture-key-saved-elsewhere') },
              signal,
              assertAdmitting: () => signal.throwIfAborted(),
            }),
          ).toEqual({ kind: 'saved', revision: 1 });
          return 'continue';
        },
        password: ({ message }) => {
          prompts.push(message);
          const inspected = createProviderDraftStore(opened.db).inspect('evren', 'default');
          expect(inspected?.draft.definition).toMatchObject({
            protocol: 'openai-chat',
            base_url: 'https://evren-llmapi.ssyz.org.tr/v1',
            billing: { class: 'credits' },
          });
          expect(inspected?.approval?.authority.credentialSource).toBe('keychain');
          return Promise.resolve(NATIVE_PROMPT_BACK);
        },
      };
      const setup = createPortableProviderSetup({
        db: opened.db,
        home,
        cwd: home,
        now: Date.now,
        env: {},
        providers: createProviderResolver({}, undefined, {
          reviewedRoutes: { home, cwd: home },
        }),
        size: () => ({ cols: 80, rows: 24 }),
        writeDefault: () =>
          Promise.reject(new Error('An account connection cannot change the chat default')),
      });
      await setup.open(BROWSE_CATALOG_PROVIDERS, {
        flow,
        prompt: flow,
        signal,
        assertAdmitting: () => signal.throwIfAborted(),
      });
      expect(prompts).toEqual([
        'Connect to EVREN?',
        'EVREN API key',
        'Connect to EVREN?',
        ...(exit === 'escape' ? ['restored'] : []),
      ]);
      expect(setKey).toHaveBeenCalledTimes(exit === 'escape' ? 0 : 1);

      const drafts = createProviderDraftStore(opened.db);
      const previous = drafts.inspect('evren', 'default');
      const registry = approvalRegistryState(globalConfigDir(home));
      if (previous?.approval === undefined || registry.kind !== 'regular')
        throw new Error('Expected the reviewed fixture connection');
      const changed = await drafts.replace(
        { ...previous.draft.definition, base_url: 'https://evren-llmapi.ssyz.org.tr/other' },
        previous.draft,
        { verifyRegistry: () => true, catalogManaged: true },
      );
      if (changed.kind !== 'updated') throw new Error('Expected the independent draft revision');
      const route = prepareProviderRouteReview(changed.draft.definition, 'default');
      if (route === undefined) throw new Error('Expected a reviewed replacement route');
      expect(
        await drafts.approveRoute({
          provider: 'evren',
          route: 'default',
          routeKey: route.routeKey,
          draftRevision: changed.draft.revision,
          definitionSha256: changed.draft.definitionSha256,
          expectedApprovalRevision: previous.approval.revision,
          authority: { kind: 'interactive', credentialSource: 'keychain' },
        }),
      ).toMatchObject({ kind: 'approved' });
      const stale = await changePortableProviderKey(
        globalConfigDir(home),
        'evren',
        'default',
        'key',
        {
          flow,
          prompt: {
            ...flow,
            password: () =>
              Promise.reject(new Error('A changed destination cannot prompt for a key')),
          },
          signal,
          assertAdmitting: () => signal.throwIfAborted(),
        },
        { registry, approval: previous.approval },
      );
      expect(stale).toMatchObject({ kind: 'reopen' });
    } finally {
      keychain.mockRestore();
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform === 'win32')(
  'does not ask for a new approval when catalog display names change',
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-catalog-relabel-'));
    const opened = openSessionStore(home);
    try {
      const offer = bundledProviderSetup('evren');
      if (offer === undefined) throw new Error('Missing EVREN catalog definition');
      const old = {
        ...offer,
        name: 'Old EVREN display label',
        models: (offer.models ?? []).map((model) => ({ ...model, name: 'Original display label' })),
      };
      const drafts = createProviderDraftStore(opened.db);
      expect(drafts.stage(old, { catalogManaged: true }).kind).toBe('created');
      const setup = createPortableProviderSetup({
        db: opened.db,
        home,
        cwd: home,
        now: Date.now,
        env: {},
        providers: createProviderResolver({}),
        size: () => ({ cols: 80, rows: 24 }),
        writeDefault: () => Promise.reject(new Error('A display change cannot save a default')),
      });
      const signal = new AbortController().signal;
      const unexpected = () => Promise.reject(new Error('A display change needs no setup prompt'));
      const flow: NativePromptFlow = {
        begin: () => signal,
        end: () => Promise.resolve(),
        cancel: () => undefined,
        note: () => undefined,
        busy: () => undefined,
        confirm: unexpected,
        text: unexpected,
        password: unexpected,
        pick: unexpected,
        select: unexpected,
      };
      expect(
        await setup.openCatalogUpdate('evren', 'default', {
          flow,
          prompt: flow,
          signal,
          assertAdmitting: () => signal.throwIfAborted(),
        }),
      ).toBeUndefined();
      expect(drafts.get('evren')).toMatchObject({ revision: 1, definition: old });
    } finally {
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it.each([
  ['evren', 'glm-5.3', ['off', 'low', 'medium', 'high', 'max']],
  ['subq', 'subq-savant-1.4', ['low', 'high', 'max']],
  ['meta', 'muse-spark-1.3', ['low', 'medium', 'high', 'max']],
  ['xai', 'grok-4.7', ['low', 'medium', 'high', 'max']],
  ['openrouter', 'qwen/qwen4-35b-a3b', ['off', 'low', 'high', 'max']],
  ['zai', 'glm-5.4', ['low', 'high', 'max']],
  ['tencent-tokenhub', 'hy4', ['off', 'high']],
  ['nvidia', 'nvidia/nemotron-3-ultra-550b-a55b', ['off', 'medium', 'high']],
  ['alibaba', 'qwen4-max', ['off', 'low', 'high', 'max']],
] as const)(
  'keeps %s selectable for personal chat and checks explicit budgets',
  async (provider, model, tiers) => {
    await withPackagedChat(provider, (fixture) => {
      const { home, directory, opened, providerUuid, routeKey, approvalRevision } = fixture;
      if (provider === 'zai') {
        createRoutePriceOverrideStore(opened.db).replace(
          {
            providerUuid,
            provider,
            route: 'default',
            model,
            routeKey,
            approvalRevision,
            bindingRevision: 1,
          },
          {
            provider,
            route: 'default',
            model,
            unit: 'USD',
            scale: 8,
            effectiveFrom: '2026-01-01T00:00:00Z',
            evidenceRef: 'fixture',
            contextTiers: [],
            rates: [
              { meter: 'input_tokens', quantityUnit: 'tokens', amount: '1', per: 1000000 },
              { meter: 'output_tokens', quantityUnit: 'tokens', amount: '2', per: 1000000 },
            ],
          },
          undefined,
          Date.now(),
          () => undefined,
        );
      }
      const providers = createProviderResolver({}, undefined, {
        credentialSurface: 'home',
        reviewedRoutes: { home, cwd: home },
      });
      const now = Date.now();
      const roster = readPublishedModelRoster(opened.db, directory, now);
      const row = readReviewedModelChoices(opened.db, providers, now, true, roster).find(
        (entry) => entry.modelId === model,
      );
      if (!row?.deployment)
        throw new Error('Missing selection for ' + provider + ' ' + row?.connectionStatus);
      const selected = row.deployment;
      expect(row.effortTiers).toEqual(tiers);
      expect(providers.inspectModelEffort?.(selected)).toEqual(tiers);
      const price = providers.inspectModelPrice?.(selected);
      expect(price).toMatchObject({ kind: 'unpriced', selectable: true });
      if (provider === 'zai') expect(price?.label).toContain('Context size unverified');
      const adapter = providers.resolveProvider(provider, model, selected);
      if (!adapter) throw new Error('Missing provider adapter');
      expect(adapter.supports.tools).toBe(true);
      const plan = prepareOutputCapPlan({
        model,
        provider,
        endpoint: 'custom',
        maxTokens: undefined,
        providerOptions: undefined,
      });
      const owner = { kind: 'session' as const, id: 'fixture', chatTurn: true as const };
      const quote = (budget?: number) =>
        quoteScopedSpend(adapter, { model, messages: [] }, plan, {
          ...owner,
          ...(budget === undefined ? {} : { sessionUsdMaximum: budget }),
        });
      expect(quote()).toMatchObject({ unit: 'UNPRICED', providerManaged: true });
      expect(() => quote(1)).toThrow('Review the price and token limits');
      // A quote alone never exercises the final admission of a worker attempt.
      const connectionId = chatConnectionId(adapter);
      if (!connectionId) throw new Error('Missing retained chat connection');
      const reviewer = {
        kind: 'session' as const,
        id: owner.id,
        reviewer: true as const,
        rootChatDeployment: { ...selected, connectionId },
      };
      const reviewQuote = (scope: ScopedSpendOwner) =>
        quoteScopedSpend(adapter, { model, messages: [], exactOneShot: true }, plan, scope);
      expect(reviewQuote(reviewer)).toMatchObject({ unit: 'UNPRICED', providerManaged: true });
      for (const scope of [
        { ...reviewer, sessionUsdMaximum: 1 },
        { ...reviewer, requiresVerifiedPricing: true as const },
        { ...reviewer, inlineSessionId: 'worker' },
        { ...reviewer, rootChatDeployment: { ...selected, connectionId: 'wrong-account' } },
        { ...reviewer, rootChatDeployment: { ...selected, connectionId, model: 'other-model' } },
      ])
        expect(() => reviewQuote(scope)).toThrow();
      const delegated = {
        ...owner,
        id: 'worker',
        inlineSessionId: owner.id,
        rootChatDeployment: { ...selected, connectionId },
      };
      const open = (scope: ScopedSpendOwner, tools = true) => {
        const attempt = prepareScopedSpend(
          adapter,
          {
            model,
            messages: [],
            ...(tools
              ? { tools: [{ name: 'read_file', parameters: { type: 'object' as const } }] }
              : {}),
          },
          plan,
          scope,
        );
        if (!attempt) throw new Error('Missing governed worker attempt');
        return attempt.quote.open({ owner: scope });
      };
      const run = {
        kind: 'run' as const,
        id: 'fixture-run',
        runNodeId: 'summarize',
        runStartedAt: Date.now(),
      };
      const inline = { ...run, inlineSessionId: owner.id };
      for (const scope of [owner, delegated, run, inline]) {
        for (const tools of [false, true]) {
          expect(open(scope, tools).finish({ kind: 'unsent' })).toEqual({ kind: 'unsent' });
        }
      }
      for (const restriction of [
        { sessionUsdMaximum: 1 },
        { requiresVerifiedPricing: true as const },
        { creditCaps: [] },
      ])
        expect(() => open({ ...inline, ...restriction })).toThrow(
          'Review the price and token limits',
        );
      expect(() => open({ ...delegated, sessionUsdMaximum: 1 })).toThrow(
        'Review the price and token limits',
      );
      expect(() => open({ ...delegated, requiresVerifiedPricing: true })).toThrow(
        'Review the price and token limits',
      );
      expect(() => open({ ...delegated, creditCaps: [] })).toThrow(
        'Review the price and token limits',
      );
      if (provider === 'evren') {
        // GLM has complete token bounds. Only its tools rely on interactive evidence.
        const other = {
          ...delegated,
          rootChatDeployment: { ...delegated.rootChatDeployment, model: 'other' },
        };
        expect(open(other, false).finish({ kind: 'unsent' })).toEqual({ kind: 'unsent' });
        expect(() => open(other)).toThrow('selected model and connection');
        const fallback = { ...owner, rootChatDeployment: other.rootChatDeployment };
        expect(() => open(fallback)).toThrow('selected model and connection');
        expect(open(fallback, false).finish({ kind: 'unsent' })).toEqual({ kind: 'unsent' });
      }
      if (provider === 'subq') {
        // Equivalent selections can come from saved JSON in another key order.
        expect(
          providers.resolveProvider(provider, model, {
            routeKey: selected.routeKey,
            route: selected.route,
            model,
            provider,
          }),
        ).toBe(adapter);
        const replacement = createProviderResolver({}, undefined, {
          credentialSurface: 'home',
          reviewedRoutes: { home, cwd: home },
        }).resolveProvider(provider, model, selected);
        if (!replacement) throw new Error('Missing replacement connection');
        // Equal registry revisions cannot attest the new adapter's unsampled account.
        expect(replacement.attemptBinding).not.toBe(adapter.attemptBinding);
        const replacementId = chatConnectionId(replacement);
        if (!replacementId) throw new Error('Missing replacement ID');
        expect(() =>
          open({
            ...delegated,
            rootChatDeployment: { ...selected, connectionId: replacementId },
          }),
        ).toThrow('connection changed');
        const { rootChatDeployment, ...noSelection } = delegated;
        expect(() => open(noSelection)).toThrow('selected model and connection');
        for (const change of [
          { provider: 'other' },
          { model: 'other' },
          { route: 'other' },
          { routeKey: 'a'.repeat(64) },
        ]) {
          expect(() =>
            open({ ...delegated, rootChatDeployment: { ...rootChatDeployment, ...change } }),
          ).toThrow('selected model and connection');
        }
        expect(() => open({ ...delegated, kind: 'run' })).toThrow('interactive chat');
        expect(() => open({ ...run, runNodeId: '' })).toThrow('interactive chat');
        expect(() => open({ ...run, rootChatDeployment })).toThrow('interactive chat');
        expect(() => open({ ...inline, chatTurn: true })).toThrow('interactive chat');
        const shell = createProviderResolver({}, undefined, {
          reviewedRoutes: { home, cwd: home, workflow: true },
        }).resolveProvider(provider, model);
        if (!shell) throw new Error('Missing workflow connection');
        const shellQuote = prepareScopedSpend(shell, { model, messages: [] }, plan, run)?.quote;
        if (!shellQuote) throw new Error('Missing workflow attempt');
        expect(shellQuote.open({ owner: run }).finish({ kind: 'unsent' })).toEqual({
          kind: 'unsent',
        });
        expect(() => shellQuote.open({ owner })).toThrow('workflow agent node');
        expect(
          createProviderResolver({}, undefined, {
            reviewedRoutes: { home, cwd: home },
          }).resolveProvider(provider, model),
        ).toBeUndefined();
        expect(() =>
          open({ kind: 'session', id: 'worker', inlineSessionId: owner.id, rootChatDeployment }),
        ).toThrow('interactive chat');
      }
    });
  },
);

it.skipIf(process.platform === 'win32')(
  'admits the newly qualified EVREN models after reviewing an existing catalog connection',
  async () => {
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-evren-catalog-update-'));
    const directory = globalConfigDir(home);
    const opened = openSessionStore(home);
    const signal = new AbortController().signal;
    const keys = new Map<string, string>();
    const keychain = vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
      get: (account) => keys.get(account) ?? null,
      set: (account, value) => void keys.set(account, value),
      delete: (account) => keys.delete(account),
    });
    const published = bundledProviderSetup('evren');
    const models = published?.models ?? [];
    const accountModelIds = [
      'deepseek-v4.1-flash',
      'gemma-4-31b',
      'glm-5.3',
      'qwen3-vl-30b',
      'qwen3.8-flash-next',
    ];
    const revisions: (number | undefined)[] = [];
    const check = vi
      .spyOn(routeDiscovery, 'discoverApprovedProviderModels')
      .mockImplementation(async (connection, signal) => {
        connection.assertCurrent(signal);
        expect(connection.route).toMatchObject({
          host: 'evren-llmapi.ssyz.org.tr',
          basePath: '/v1',
        });
        revisions.push(connection.keyBindingRevision);
        expect(await connection.readCredential?.(signal)).toBe('fixture-evren-key');
        return {
          kind: 'complete',
          models: [...accountModelIds, 'outside-catalog'].map((id) => ({
            id,
            capabilities: {},
          })),
        };
      });
    try {
      if (published === undefined) throw new Error('Missing EVREN catalog definition');
      const drafts = createProviderDraftStore(opened.db);
      const previous = drafts.stage(
        {
          ...published,
          models: models.map((model) =>
            model.id === 'deepseek-v4.1-flash'
              ? model
              : { id: model.id, kind: model.kind, limits: model.limits, name: model.name },
          ),
          model_overrides: published.model_overrides?.filter(
            ({ model }) => model === 'deepseek-v4.1-flash' || model === 'gemma-4-31b',
          ),
        },
        { catalogManaged: true },
      );
      if (previous.kind !== 'created') throw new Error('Missing previous EVREN definition');
      const route = prepareProviderRouteReview(previous.draft.definition, 'default');
      if (route === undefined) throw new Error('Missing previous EVREN route');
      expect(
        await drafts.approveRoute({
          provider: 'evren',
          route: 'default',
          routeKey: route.routeKey,
          definitionSha256: previous.draft.definitionSha256,
          draftRevision: previous.draft.revision,
          expectedApprovalRevision: null,
          authority: { kind: 'interactive', credentialSource: 'keychain' },
        }),
      ).toMatchObject({ kind: 'approved' });
      const prompts: string[] = [];
      const password = vi.fn(() => Promise.resolve('fixture-evren-key'));
      const flow: NativePromptFlow = {
        begin: () => signal,
        end: () => Promise.resolve(),
        cancel: () => undefined,
        note: (message) => expect(message).not.toContain('fixture-evren-key'),
        busy: () => undefined,
        confirm: () => Promise.reject(new Error('Unexpected confirmation')),
        text: () => Promise.reject(new Error('The catalog supplies all API settings')),
        pick: () => Promise.reject(new Error('The update should target the current connection')),
        password,
        select: ({ message, details, options }) => {
          prompts.push(message);
          if (message === 'Update from catalog?') return Promise.resolve('save');
          if (message === 'Connect to EVREN?') {
            expect(details?.join(' ')).toContain('https://evren-llmapi.ssyz.org.tr:443/v1');
            return Promise.resolve('continue');
          }
          expect(message).toBe('EVREN API key');
          expect(options.some(({ value }) => value === 'check')).toBe(false);
          return Promise.resolve('replace');
        },
      };
      const ui = { flow, prompt: flow, signal, assertAdmitting: () => signal.throwIfAborted() };
      expect(await changePortableProviderKey(directory, 'evren', 'default', 'key', ui)).toEqual({
        kind: 'saved',
        revision: 1,
      });
      const providers = createProviderResolver({}, undefined, {
        credentialSurface: 'home',
        reviewedRoutes: { home, cwd: home },
      });
      expect(await providers.refreshReviewedModels?.(opened.db, Date.now, signal)).toEqual([
        { provider: 'evren', route: 'default', status: 'refreshed' },
      ]);
      expect(
        await providers.refreshReviewedModels?.(opened.db, Date.now, signal, undefined, true),
      ).toEqual([]);
      const choices = () => {
        const now = Date.now();
        const roster = readPublishedModelRoster(opened.db, directory, now);
        return readReviewedModelChoices(opened.db, providers, now, true, roster);
      };
      expect(
        choices()
          .filter(({ deployment }) => deployment)
          .map(({ modelId }) => modelId),
      ).toEqual(['deepseek-v4.1-flash']);
      expect(
        choices().filter(
          ({ connectionStatus, accountListing }) =>
            connectionStatus === 'catalog_update' && accountListing === 'listed',
        ),
      ).toHaveLength(4);
      const setup = createPortableProviderSetup({
        db: opened.db,
        home,
        cwd: home,
        now: Date.now,
        env: {},
        providers,
        size: () => ({ cols: 80, rows: 24 }),
        writeDefault: () => Promise.reject(new Error('Review does not change the default model')),
      });
      expect(await setup.openCatalogUpdate('evren', 'default', ui)).toEqual({
        kind: 'account-setup',
        status: 'ready',
      });
      expect(revisions).toEqual([1, 2]);
      expect(prompts).toEqual(['Update from catalog?', 'Connect to EVREN?', 'EVREN API key']);
      expect(password).toHaveBeenCalledTimes(2);
      expect(choices().map(({ deployment }) => deployment?.model)).toEqual(accountModelIds);
      for (const { deployment } of choices()) {
        if (deployment === undefined) throw new Error('Expected a selectable deployment.');
        expect(providers.inspectModelTools?.(deployment)).toBe(true);
        const entry = choices().find((candidate) => candidate.modelId === deployment.model);
        expect(entry?.toolsQualified === true).toBe(deployment.model !== 'glm-5.3');
        const tiers =
          deployment.model === 'qwen3-vl-30b'
            ? []
            : deployment.model === 'gemma-4-31b'
              ? ['off', 'medium']
              : ['off', 'low', 'medium', 'high', 'max'];
        expect(entry?.effortTiers).toEqual(tiers);
        expect(providers.inspectModelEffort?.(deployment)).toEqual(tiers);
        expect(entry?.promptCacheSupported).toBe(true);
        expect(
          providers.resolveProvider('evren', deployment.model, deployment)?.supports,
        ).toMatchObject({
          promptCache: true,
          reasoning: tiers.length > 0,
          vision: deployment.model !== 'glm-5.3',
        });
        if (deployment.model === 'glm-5.3') {
          const background = createProviderResolver({}, undefined, {
            reviewedRoutes: { home, cwd: home },
          });
          expect(
            background.resolveProvider('evren', deployment.model, deployment)?.supports.tools,
          ).toBe(false);
        }
        expect(
          providers.resolveProvider('evren', deployment.model, deployment)?.supports.tools,
        ).toBe(true);
      }
    } finally {
      keychain.mockRestore();
      check.mockRestore();
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it
  .skipIf(process.platform === 'win32')
  .each([
    'replace',
    'finish-later',
    'binding-changed',
    'retry',
    'empty-list',
    'requires-verified-pricing',
    'remove',
    'keep-key',
  ] as const)('handles a hosted account check when the operator chooses %s', async (recovery) => {
  const home = mkdtempSync(join(tmpdir(), 'relavium-catalog-account-check-'));
  const opened = openSessionStore(home);
  const signal = new AbortController().signal;
  const retry =
    recovery === 'retry' || recovery === 'empty-list' || recovery === 'requires-verified-pricing';
  const canChooseOnSuccess = recovery !== 'empty-list' && recovery !== 'requires-verified-pricing';
  const keys = new Map<string, string>();
  const keychain = vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
    get: (account) => keys.get(account) ?? null,
    set: (account, key) => {
      keys.set(account, key);
    },
    delete: (account) => keys.delete(account),
  });
  const bindingRevisions: number[] = [];
  const check = vi
    .spyOn(routeDiscovery, 'discoverApprovedProviderModels')
    .mockImplementation(async (connection, signal) => {
      connection.assertCurrent(signal);
      expect(connection.route).toMatchObject({
        host: 'evren-llmapi.ssyz.org.tr',
        basePath: '/v1',
      });
      const revision = connection.keyBindingRevision;
      if (revision === undefined) throw new Error('Expected a published key binding');
      bindingRevisions.push(revision);
      const key = await connection.readCredential?.(signal);
      if (key === 'fixture-key-rejected') {
        if (!retry) return { kind: 'failed', reason: 'credential_refused', models: [] };
        if (bindingRevisions.length === 1)
          return { kind: 'failed', reason: 'rate_limited', models: [] };
      } else expect(key).toBe('fixture-key-accepted');
      return {
        kind: 'complete',
        models: recovery === 'empty-list' ? [] : [{ id: 'deepseek-v4.1-flash', capabilities: {} }],
      };
    });
  try {
    const answers = ['fixture-key-rejected', NATIVE_PROMPT_BACK, 'fixture-key-accepted'];
    const seen: string[] = [];
    let repairVisits = 0;
    const flow: NativePromptFlow = {
      begin: () => signal,
      end: () => Promise.resolve(),
      cancel: () => undefined,
      note: (message) => {
        expect(message).not.toMatch(/fixture-key-/u);
      },
      busy: () => undefined,
      confirm: () => Promise.reject(new Error('Unexpected confirmation')),
      text: () => Promise.reject(new Error('Unexpected manual entry')),
      pick: () => Promise.resolve('evren'),
      password: () => {
        const answer = answers.shift();
        if (answer === undefined) throw new Error('Unexpected API key prompt');
        return Promise.resolve(answer);
      },
      select: async ({ message, details, options, initialValue }) => {
        seen.push(message);
        if (message === 'Connect to EVREN?') return 'continue';
        if (message === 'Remove the saved key for evren / default?')
          return recovery === 'keep-key' ? 'cancel' : 'remove';
        if (message === 'API key removal') {
          expect(details).toContain('API key binding removed.');
          return 'done';
        }
        if (message === 'EVREN setup needs attention') {
          if (retry) {
            expect(details).toEqual([
              'The provider is limiting checks. Wait a moment and try again.',
            ]);
            expect(options[0]).toMatchObject({ value: 'retry', guarded: true });
            return 'retry';
          }
          if (recovery === 'binding-changed' && repairVisits === 1) {
            expect(details).toEqual([
              'The connection changed. Reopen it to review the destination and key.',
            ]);
            expect(options).toEqual([{ value: 'later', label: 'Done' }]);
            expect(answers).toHaveLength(2);
            expect([...keys.values()]).toEqual(['fixture-key-newer']);
            return 'later';
          }
          expect(details).toEqual([
            'The provider rejected this API key. Replace it to check again.',
          ]);
          expect(options.map(({ value }) => value)).toEqual(['key', 'remove', 'later']);
          expect(initialValue).toBe('key');
          expect(check).toHaveBeenCalledTimes(1);
          repairVisits++;
          if (recovery === 'keep-key') return repairVisits === 1 ? 'remove' : 'later';
          if (recovery === 'binding-changed') {
            expect(
              await changePortableProviderKey(globalConfigDir(home), 'evren', 'default', 'key', {
                flow,
                prompt: { ...flow, password: () => Promise.resolve('fixture-key-newer') },
                signal,
                assertAdmitting: () => signal.throwIfAborted(),
              }),
            ).toEqual({ kind: 'saved', revision: 2 });
          }
          if (recovery === 'remove') {
            const registry = approvalRegistryState(globalConfigDir(home));
            const scope =
              registry.kind === 'regular' ? providerKeyRegistryScope(registry) : undefined;
            const approval = createProviderDraftStore(opened.db).inspect(
              'evren',
              'default',
            )?.approval;
            if (scope === undefined || approval === undefined)
              throw new Error('Missing approved key fixture');
            const abandoned = await createProviderKeyStore(opened.db, scope).reserve(
              {
                provider: 'evren',
                route: 'default',
                expectedBindingRevision: 1,
                expectedLatestRevision: 1,
                routeKey: approval.routeKey,
                definitionSha256: approval.definitionSha256,
                draftRevision: approval.draftRevision,
                approvalRevision: approval.revision,
                authority: approval.authority,
              },
              { verifyRegistry: () => true, verifyClaim: () => true },
            );
            expect(abandoned.kind).toBe('reserved');
            return 'remove';
          }
          return recovery === 'finish-later' ? 'later' : 'key';
        }
        expect(message).toBe('EVREN account checked');
        expect(details).toContain(
          recovery === 'empty-list'
            ? 'The provider listed 0 declared models for this key.'
            : 'The provider listed 1 declared model for this key.',
        );
        expect(details?.some((line) => line.includes('ready for chat'))).toBe(true);
        expect(options.map(({ value }) => value)).toEqual(
          canChooseOnSuccess ? ['done', 'model'] : ['done'],
        );
        return 'done';
      },
    };
    const setup = createPortableProviderSetup({
      db: opened.db,
      home,
      cwd: home,
      now: Date.now,
      env: {},
      providers: createProviderResolver({}, undefined, { reviewedRoutes: { home, cwd: home } }),
      requiresVerifiedPricing: () => recovery === 'requires-verified-pricing',
      size: () => ({ cols: 80, rows: 24 }),
      writeDefault: () =>
        Promise.reject(new Error('Checking an account cannot change the default')),
    });
    expect(
      await setup.open(BROWSE_CATALOG_PROVIDERS, {
        flow,
        prompt: flow,
        signal,
        assertAdmitting: () => signal.throwIfAborted(),
      }),
    ).toEqual({
      kind: 'account-setup',
      status: recovery === 'replace' || recovery === 'retry' ? 'ready' : 'incomplete',
    });
    expect(seen[0]).toBe('Connect to EVREN?');
    if (recovery === 'replace') {
      expect(seen.at(-1)).toBe('EVREN account checked');
      expect(repairVisits).toBe(2);
      expect(bindingRevisions).toEqual([1, 2]);
    } else if (retry) {
      expect(seen.at(-1)).toBe('EVREN account checked');
      expect(bindingRevisions).toEqual([1, 1]);
    } else if (recovery === 'remove') {
      expect(seen.at(-1)).toBe('API key removal');
      expect(keys.size).toBe(0);
      expect(bindingRevisions).toEqual([1]);
    } else {
      expect(seen.at(-1)).toBe('EVREN setup needs attention');
      if (recovery === 'keep-key') {
        expect(repairVisits).toBe(2);
        expect(keys.size).toBe(1);
      }
      expect(bindingRevisions).toEqual([1]);
    }
  } finally {
    keychain.mockRestore();
    check.mockRestore();
    opened.close();
    rmSync(home, { recursive: true, force: true });
  }
});

it.skipIf(process.platform === 'win32').each(['back', NATIVE_PROMPT_BACK] as const)(
  'restores the directory after %s from a pending offer and opens native setup',
  async (back) => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-catalog-all-providers-'));
    const loadDefinition = proposals.bundledProviderSetup;
    const missing = vi
      .spyOn(proposals, 'bundledProviderSetup')
      .mockImplementation((id) => (id === 'openrouter' ? undefined : loadDefinition(id)));
    const opened = openSessionStore(home);
    const signal = new AbortController().signal;
    try {
      const entries = localCatalogDirectory().filter(({ publishedModels }) => publishedModels > 0);
      let reviewed = false;
      const flow: NativePromptFlow = {
        begin: () => signal,
        end: () => Promise.resolve(),
        cancel: () => undefined,
        note: () => undefined,
        busy: () => undefined,
        confirm: () => Promise.reject(new Error('Unexpected confirmation')),
        text: () => Promise.reject(new Error('Unexpected manual entry')),
        password: () => Promise.reject(new Error('Native setup owns its key field')),
        select: ({ details, options }) => {
          expect(reviewed).toBe(false);
          expect(details?.join(' ')).toContain('awaiting an approved catalog release');
          expect(options).toEqual([{ value: 'back', label: 'Back to providers' }]);
          reviewed = true;
          return Promise.resolve(back);
        },
        pick: async ({ load, initialQuery }) => {
          if (reviewed) {
            expect(initialQuery).toBe('openr');
            expect(await load('openr', false, signal)).toMatchObject({
              position: { page: 1, value: 'openrouter' },
            });
            await load('openai', false, signal);
            return 'openai';
          }
          const listed = [];
          let page = await load('', false, signal);
          while ('options' in page) {
            listed.push(...page.options);
            if (page.next === undefined) break;
            page = await page.next();
          }
          expect(listed.map(({ value }) => value).sort()).toEqual(
            entries.map(({ id }) => id).sort(),
          );
          const ready = listed.filter(({ hint }) => hint === 'Ready to connect');
          expect(ready.map(({ value }) => value).sort()).toEqual([
            'anthropic',
            'deepseek',
            'evren',
            'gemini',
            'openai',
          ]);
          expect(listed.slice(0, ready.length)).toEqual(ready);
          const attempts = listed.filter((row) => row.hint === 'Try chat · unconfirmed');
          expect(attempts.map((row) => row.value).sort()).toEqual([
            'alibaba',
            'amazon-bedrock',
            'deepinfra',
            'fireworks-ai',
            'meta',
            'moonshotai',
            'nvidia',
            'subq',
            'tencent-tokenhub',
            'togetherai',
            'xai',
            'xiaomi',
            'zai',
          ]);
          expect(
            listed
              .slice(ready.length + attempts.length)
              .every(
                ({ hint, value }) =>
                  hint ===
                  (value === 'openrouter'
                    ? 'Setup pending'
                    : 'Account setup · chat verification pending'),
              ),
          ).toBe(true);
          for (const { id, name } of entries) {
            const definition = bundledProviderSetup(id);
            if (id === 'openrouter') {
              expect(definition).toBeUndefined();
              continue;
            }
            expect(definition?.name).toBe(name);
            expect(definition?.models?.length).toBe(
              entries.find((row) => row.id === id)?.publishedModels,
            );
            expect(definition?.base_url).toMatch(/^https:\/\//u);
          }
          await load('openr', false, signal);
          return 'openrouter';
        },
      };
      const setup = createPortableProviderSetup({
        db: opened.db,
        home,
        cwd: home,
        now: Date.now,
        env: {},
        providers: createProviderResolver({}),
        size: () => ({ cols: 80, rows: 24 }),
        writeDefault: () => Promise.reject(new Error('Unexpected default write')),
      });
      expect(
        await setup.open(BROWSE_CATALOG_PROVIDERS, {
          flow,
          prompt: flow,
          signal,
          assertAdmitting: () => signal.throwIfAborted(),
        }),
      ).toMatchObject({ kind: 'built-in', provider: 'openai' });
    } finally {
      missing.mockRestore();
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform === 'win32')(
  'removes a retained API key after a local route becomes keyless',
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-keyless-route-custody-'));
    const directory = globalConfigDir(home);
    const opened = openSessionStore(home);
    const signal = new AbortController().signal;
    const keys = new Map<string, string>();
    const keychain = vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
      get: (account) => keys.get(account) ?? null,
      set: (account, value) => void keys.set(account, value),
      delete: (account) => keys.delete(account),
    });
    try {
      const provider = 'local-retained-key';
      const definition = {
        schema_version: 1,
        id: provider,
        name: 'Local retained key',
        base_url: 'https://127.0.0.1:9999/v1',
        protocol: 'openai-chat',
        auth: { mode: 'bearer' },
      };
      const drafts = createProviderDraftStore(opened.db);
      const original = drafts.stage(definition);
      if (original.kind !== 'created') throw new Error('Expected route draft');
      async function approve(source: 'keychain' | 'none') {
        const snapshot = drafts.inspect(provider, 'default');
        if (snapshot === undefined) throw new Error('Expected route snapshot');
        const route = prepareProviderRouteReview(snapshot.draft.definition, 'default');
        if (route === undefined) throw new Error('Expected route preview');
        expect(
          await drafts.approveRoute({
            provider,
            route: route.route,
            routeKey: route.routeKey,
            draftRevision: snapshot.draft.revision,
            definitionSha256: snapshot.draft.definitionSha256,
            expectedApprovalRevision: snapshot.approval?.revision ?? null,
            authority: { kind: 'interactive', credentialSource: source },
          }),
        ).toMatchObject({ kind: 'approved' });
      }
      const flow: NativePromptFlow = {
        begin: () => signal,
        end: () => Promise.resolve(),
        cancel: () => undefined,
        note: () => undefined,
        busy: () => undefined,
        confirm: () => Promise.reject(new Error('Unexpected confirmation')),
        text: () => Promise.reject(new Error('Unexpected entry')),
        pick: () => Promise.reject(new Error('Unexpected picker')),
        password: () => Promise.resolve('fixture-retained-api-key'),
        select: ({ message, options }) => {
          if (message.startsWith('Remove the saved key')) return Promise.resolve('remove');
          if (message === 'API key removal') return Promise.resolve('done');
          expect(options.some(({ value }) => value === '\u0000remove-key')).toBe(true);
          return Promise.resolve('\u0000remove-key');
        },
      };
      const ui = { flow, prompt: flow, signal, assertAdmitting: () => signal.throwIfAborted() };
      await approve('keychain');
      expect(
        await changePortableProviderKey(directory, provider, 'default', 'key', ui),
      ).toMatchObject({ kind: 'saved' });
      expect(
        await drafts.replace({ ...definition, auth: { mode: 'none' } }, original.draft, {
          verifyRegistry: () => true,
        }),
      ).toMatchObject({ kind: 'updated' });
      await approve('none');
      const setup = createPortableProviderSetup({
        db: opened.db,
        home,
        cwd: home,
        now: Date.now,
        env: {},
        providers: createProviderResolver({}),
        size: () => ({ cols: 80, rows: 24 }),
        writeDefault: () => Promise.reject(new Error('Unexpected default write')),
      });
      expect(setup.list()[0]?.routes[0]).toMatchObject({
        access: 'keyless',
        requiresKey: false,
        hasRetainedKey: true,
      });
      await setup.open(provider, ui);
      expect(keys.size).toBe(0);
      expect(setup.list()[0]).toMatchObject({
        state: 'enabled',
        routes: [{ access: 'keyless', hasRetainedKey: false }],
      });
    } finally {
      keychain.mockRestore();
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform === 'win32').each([false, true])(
  'reconnects an archived catalog provider through a fresh named-route approval (retained key: %s)',
  async (legacy) => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-catalog-reconnect-'));
    const opened = openSessionStore(home);
    const signal = new AbortController().signal;
    const keys = new Map<string, string>();
    const writeKey = vi.fn((account: string, value: string) => void keys.set(account, value));
    const deleteKey = vi.fn((account: string) => keys.delete(account));
    const keychain = vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
      get: (account) => keys.get(account) ?? null,
      set: writeKey,
      delete: deleteKey,
    });
    try {
      const definition = bundledProviderSetup('amazon-bedrock');
      if (definition === undefined) throw new Error('Missing alternate route fixture');
      const drafts = createProviderDraftStore(opened.db);
      const staged = drafts.stage(definition, { catalogManaged: true });
      if (staged.kind !== 'created') throw new Error('Missing catalog fixture draft');
      const before = drafts.inspect('amazon-bedrock');
      if (before === undefined) throw new Error('Missing catalog fixture state');
      const alternate = prepareProviderRouteReview(definition, 'messages');
      if (alternate === undefined) throw new Error('Missing named route');
      expect(
        await drafts.approveRoute({
          provider: definition.id,
          route: alternate.route,
          routeKey: alternate.routeKey,
          draftRevision: before.draft.revision,
          definitionSha256: before.draft.definitionSha256,
          expectedApprovalRevision: null,
          authority: { kind: 'interactive', credentialSource: 'keychain' },
        }),
      ).toMatchObject({ kind: 'approved' });
      if (legacy) {
        const flow: NativePromptFlow = {
          begin: () => signal,
          end: () => Promise.resolve(),
          cancel: () => undefined,
          note: () => undefined,
          busy: () => undefined,
          select: () => Promise.reject(new Error('Unexpected choice when saving the fixture')),
          confirm: () => Promise.reject(new Error('Unexpected confirmation')),
          text: () => Promise.reject(new Error('Unexpected entry')),
          pick: () => Promise.reject(new Error('Unexpected picker')),
          password: () => Promise.resolve('fixture-retained-key'),
        };
        expect(
          await changePortableProviderKey(
            globalConfigDir(home),
            definition.id,
            alternate.route,
            'key',
            {
              flow,
              prompt: flow,
              signal,
              assertAdmitting: () => signal.throwIfAborted(),
            },
          ),
        ).toMatchObject({ kind: 'saved' });
      }
      expect(
        drafts.changeLifecycle(
          {
            provider: definition.id,
            expectedVersion: before.draft,
            expectedLifecycle: before.lifecycle,
            state: 'removed',
          },
          () => true,
        ),
      ).toMatchObject({ kind: 'saved' });
      const flow: NativePromptFlow = {
        begin: () => signal,
        end: () => Promise.resolve(),
        cancel: () => undefined,
        note: () => undefined,
        busy: () => undefined,
        confirm: () => Promise.reject(new Error('Unexpected confirmation')),
        text: () => Promise.reject(new Error('Unexpected manual entry')),
        pick: async ({ load }) => {
          expect(await load('amazon-bedrock', false, signal)).toMatchObject({
            options: [
              {
                value: 'amazon-bedrock',
                hint: legacy ? 'Finish removing saved keys' : 'Try chat · unconfirmed',
              },
            ],
          });
          return 'amazon-bedrock';
        },
        password: () => Promise.resolve('fixture-route-key'),
        select: ({ message, details, options }) => {
          if (message.startsWith('Remove Amazon Bedrock')) return Promise.resolve('remove');
          if (message.endsWith(' removed')) {
            expect(keys.size).toBe(0);
            return Promise.resolve('done');
          }
          if (message === 'Reconnect using the catalog?') return Promise.resolve('save');
          if (message.startsWith('Connection for Amazon Bedrock'))
            return Promise.resolve('messages');
          if (message.startsWith('Connect to Amazon Bedrock')) {
            expect(details?.join(' ')).toContain(
              'bedrock-runtime.us-west-2.amazonaws.com:443/anthropic/v1',
            );
            expect(drafts.inspect(definition.id, alternate.route)?.approval?.draftRevision).toBe(1);
            return Promise.resolve('continue');
          }
          expect(message).toContain('API key saved');
          expect(details?.join(' ')).toContain('has not been checked');
          expect(options.map(({ value }) => value)).toEqual(['done']);
          return Promise.resolve('done');
        },
      };
      const setup = createPortableProviderSetup({
        db: opened.db,
        home,
        cwd: home,
        now: Date.now,
        env: {},
        providers: createProviderResolver({}, undefined, { reviewedRoutes: { home, cwd: home } }),
        size: () => ({ cols: 120, rows: 30 }),
        writeDefault: () => Promise.reject(new Error('Unexpected default write')),
      });
      expect(
        await setup.open(BROWSE_CATALOG_PROVIDERS, {
          flow,
          prompt: flow,
          signal,
          assertAdmitting: () => signal.throwIfAborted(),
        }),
      ).toEqual({ kind: 'account-setup', status: 'incomplete' });
      expect(writeKey).toHaveBeenCalledTimes(legacy ? 2 : 1);
      expect(deleteKey).toHaveBeenCalledTimes(legacy ? 1 : 0);
      expect([...keys.values()]).toEqual(['fixture-route-key']);
      expect(drafts.inspect(definition.id, alternate.route)).toMatchObject({
        draft: { revision: 2 },
        lifecycle: { state: 'enabled', revision: 2 },
        approval: { revision: 2, draftRevision: 2, routeKey: alternate.routeKey },
      });
      expect(drafts.inspect(definition.id, 'default')?.approval).toBeUndefined();
    } finally {
      keychain.mockRestore();
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform === 'win32').each(['keep', 'new-key', 'retry'] as const)(
  'removes the whole catalog connection with current and former route keys (%s)',
  async (scenario) => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-remove-connection-'));
    const opened = openSessionStore(home);
    const signal = new AbortController().signal;
    const keys = new Map<string, string>();
    let locked = scenario === 'retry';
    const mock = vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
      get: (account) => keys.get(account) ?? null,
      set: (account, value) => void keys.set(account, value),
      delete: (account) => {
        if (locked) throw new KeychainUnavailableError('Fixture keychain locked.');
        return keys.delete(account);
      },
    });
    try {
      const source = bundledProviderSetup('amazon-bedrock');
      if (source === undefined) throw new Error('Expected a catalog provider with named routes');
      const drafts = createProviderDraftStore(opened.db);
      const staged = drafts.stage(source, { catalogManaged: true });
      if (staged.kind !== 'created') throw new Error('Expected a fresh provider revision');
      const actions = ['\u0000remove', scenario === 'keep' ? 'cancel' : 'remove', 'done'];
      const flow: NativePromptFlow = {
        begin: () => signal,
        end: () => Promise.resolve(),
        cancel: () => undefined,
        note: () => undefined,
        busy: () => undefined,
        confirm: () => Promise.reject(new Error('Unexpected confirmation')),
        text: () => Promise.reject(new Error('Unexpected manual entry')),
        pick: () => Promise.reject(new Error('Unexpected picker')),
        password: () => Promise.resolve('fixture-bedrock-key'),
        select: async ({ message, options }) => {
          const action = actions.shift();
          expect(
            options.map(({ value }) => value),
            message,
          ).toContain(action);
          if (message.startsWith('Remove Amazon Bedrock') && scenario === 'new-key')
            await saveKey('default');
          return action ?? NATIVE_PROMPT_BACK;
        },
      };
      const ui = { flow, prompt: flow, signal, assertAdmitting: () => signal.throwIfAborted() };
      async function saveKey(route: string) {
        expect(
          await changePortableProviderKey(
            globalConfigDir(home),
            'amazon-bedrock',
            route,
            'key',
            ui,
          ),
        ).toMatchObject({
          kind: 'saved',
        });
      }
      for (const route of ['default', 'messages']) {
        const review = prepareProviderRouteReview(source, route);
        if (review === undefined) throw new Error('Expected a valid route');
        expect(
          await drafts.approveRoute({
            provider: source.id,
            route,
            routeKey: review.routeKey,
            draftRevision: staged.draft.revision,
            definitionSha256: staged.draft.definitionSha256,
            expectedApprovalRevision: null,
            authority: { kind: 'interactive', credentialSource: 'keychain' },
          }),
        ).toMatchObject({ kind: 'approved' });
        await saveKey(route);
      }
      if (scenario !== 'new-key') {
        const revised = {
          ...source,
          routes: source.routes?.filter(({ id }) => id !== 'messages') ?? [],
          models: source.models?.filter(({ route }) => route !== 'messages') ?? [],
        };
        expect(
          await drafts.replace(revised, staged.draft, {
            catalogManaged: true,
            verifyRegistry: () => true,
          }),
        ).toMatchObject({ kind: 'updated' });
      }
      const setup = createPortableProviderSetup({
        db: opened.db,
        home,
        cwd: home,
        now: Date.now,
        env: {},
        providers: createProviderResolver({}),
        size: () => ({ cols: 80, rows: 24 }),
        writeDefault: () => Promise.reject(new Error('Unexpected default')),
      });
      expect(setup.list()[0]?.hasKey).toBe(true);
      await setup.open('amazon-bedrock', ui);
      if (scenario !== 'retry') {
        expect(drafts.inspect(source.id)?.lifecycle.state).toBe('enabled');
        expect(keys.size).toBe(2);
        return;
      }
      expect(drafts.inspect(source.id)?.lifecycle.state).toBe('removed');
      expect(setup.list()[0]).toMatchObject({ hasKey: false, cleanupPending: true });
      expect(keys.size).toBe(2);
      locked = false;
      actions.push('\u0000remove', 'remove', 'done');
      await setup.open('amazon-bedrock', ui);
      expect(keys.size).toBe(0);
      expect(setup.list()[0]).toMatchObject({ hasKey: false, cleanupPending: false });
      expect(drafts.inspect(source.id)?.lifecycle.state).toBe('removed');
    } finally {
      mock.mockRestore();
      opened.close();
      rmSync(home, { recursive: true, force: true });
    }
  },
);
