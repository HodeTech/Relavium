import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { createClient, createProviderStore, createSessionStore, runMigrations } from '@relavium/db';
import { expect, it, vi } from 'vitest';
import { SessionChatLifetime } from '../chat/session-chat-lifetime.js';
import { loadResolvedConfig } from '../config/load.js';
import { runStandaloneProviderSetup } from '../commands/standalone-provider-setup.js';
import { createProviderResolver, validateProviderKey } from '../engine/providers.js';
import { createStandardEnvKeyPolicy } from '../engine/standard-env-policy.js';
import type { FetchLike } from '../engine/validated-fetch.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { acknowledgeWrite, type CliIo } from '../process/io.js';
import type { RootAppProps } from '../render/tui/home-app.js';
import { captureIo, OwnedTtyInput, OwnedTtyOutput } from '../test-support.js';
import { driveHome } from './drive-home.js';
import { acknowledgePopupFrames, choose, pasteKey } from './provider-popup.test-support.js';

const oldUrl = 'https://old.example:8443/private-path?secret-query=hidden';
const newUrl = 'https://new.example:9443/other-path?secret-query=hidden';
const secret = 'synthetic-key-no-display';
const key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
};
const job = {
  supported: false,
  onSuspend: () => () => {},
  onContinue: () => () => {},
  suspendSelf: () => {},
};
const signals = { onInterrupt: () => () => {}, onTerminationSignal: () => () => {} };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'relavium-endpoint-native-'));
  const dbPath = join(root, 'history.db');
  const client = createClient(dbPath);
  runMigrations(client.db);
  const store = createProviderStore(client.db, { uuid: () => 'provider', now: () => 1 });
  store.upsert({
    name: 'openai',
    displayName: 'OpenAI',
    baseUrl: oldUrl,
    kind: 'openai-compatible',
  });
  const urls: string[] = [];
  const fetch: FetchLike = (input) => {
    urls.push(String(input instanceof Request ? input.url : input));
    return Promise.resolve(
      new Response(
        JSON.stringify({
          id: 'response',
          object: 'chat.completion',
          created: 1,
          model: 'fixture',
          choices: [
            { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
  };
  const env = { OPENAI_API_KEY: secret };
  const keychain = {
    claimBuiltIn: () => Promise.resolve({ verify: () => true, close: () => {} }),
    get: () => null,
    set: vi.fn(),
    delete: () => false,
  };
  const resolver = createProviderResolver(env, keychain, {
    providerStore: store,
    validatedFetch: fetch,
  });
  const update = () => {
    const require = createRequire(import.meta.url);
    const moduleUrl = pathToFileURL(require.resolve('@relavium/db')).href;
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { createClient, createProviderStore } from ${JSON.stringify(moduleUrl)};
       const db = createClient(process.argv[1]);
       createProviderStore(db.db, { uuid: () => 'child', now: () => 2 }).upsert({name:'openai',displayName:'OpenAI',baseUrl:process.argv[2],kind:'openai-compatible'});
       db.sqlite.close();`,
        dbPath,
        newUrl,
      ],
      { timeout: 30_000 },
    );
  };
  const fresh = () =>
    createProviderResolver(env, keychain, { providerStore: store, validatedFetch: fetch });
  const close = () => {
    client.sqlite.close();
    rmSync(root, { recursive: true, force: true });
  };
  return { root, client, store, urls, env, keychain, resolver, update, fresh, close };
}

it.each(['custom-to-official', 'official-to-custom'] as const)(
  'does not read a replacement key after a registration changes identity (%s)',
  (direction) => {
    const f = fixture();
    try {
      let sequence = 0;
      const store = createProviderStore(f.client.db, {
        uuid: () => `replacement-${++sequence}`,
        now: () => 2,
      });
      const official = 'https://api.openai.com/v1';
      const custom = 'https://reviewed.example.test/v1';
      const register = (baseUrl: string) =>
        store.upsert({
          name: 'openai',
          displayName: 'OpenAI',
          baseUrl,
          kind: 'openai-compatible',
        });
      register(direction === 'custom-to-official' ? custom : official);
      const resolver = createProviderResolver(
        {},
        { ...f.keychain, get: () => 'fixture-key' },
        { providerStore: store },
      );
      expect(resolver.hasKey?.('openai')).toBe(true);
      store.archive('openai');
      register(direction === 'custom-to-official' ? official : custom);
      expect(resolver.hasKey?.('openai')).toBe(false);
      expect(() => resolver.keyFor('openai')).toThrow('This provider address changed.');
    } finally {
      f.close();
    }
  },
);

it('Home checks the disclosed recipient again before validating entered credentials', async () => {
  const f = fixture();
  const invocation = invocationFixture();
  const input = new OwnedTtyInput(),
    output = new OwnedTtyOutput(),
    stderr = new OwnedTtyOutput();
  const io: CliIo = {
    nativeStdin: input,
    nativeStdout: output,
    nativeStderr: stderr,
    stdin: Readable.from([]),
    stdinIsTty: true,
    stdoutIsTty: true,
    env: f.env,
    writeOut: () => {},
    writeErr: () => {},
    writeOutAcknowledged: async () => {},
    writeErrAcknowledged: async () => {},
  };
  let props: RootAppProps | undefined;
  let exitRenderer = () => {};
  const exited = new Promise<void>((resolve) => {
    exitRenderer = resolve;
  });
  const running = driveHome({
    invocation: invocation.invocation,
    io,
    providers: f.resolver,
    buildSession: () => Promise.reject(new Error('unexpected session')),
    global: {
      cwd: f.root,
      configPath: join(f.root, 'config.toml'),
      json: false,
      color: false,
      verbosity: 'normal',
    },
    keychain: f.keychain,
    openSessionStore: (_home, captureClose) => {
      const close = () => {};
      captureClose?.(close);
      return { store: createSessionStore(f.client.db), db: f.client.db, close };
    },
    render: (p) => {
      props = p;
      const ui = p.nativePrompt;
      ui?.bindVisibility((expected) => ui.getSnapshot() === expected);
      // The Home's setup is a popup (MVP-11 unit 6): the renderer acknowledges its frames, which its opening guard waits for.
      if (ui !== undefined) acknowledgePopupFrames(ui);
      return {
        unmount: () => {
          ui?.bindVisibility(undefined);
          exitRenderer();
        },
        waitUntilExit: () => exited,
        waitUntilRenderFlush: async () => {},
      };
    },
    getSize: () => ({ cols: 80, rows: 24 }),
    subscribeResize: () => () => {},
    subscribeSignals: () => () => {},
    subscribeProcessExit: () => () => {},
    jobControlLifecycle: job,
    writeControl: () => {},
    exit: () => {},
  });
  try {
    await vi.waitFor(() => expect(props).toBeDefined());
    const p = props;
    if (p === undefined || p.nativePrompt === undefined) throw new Error('missing Home prompt');
    p.onRendererReady?.(async (publish) => {
      await publish?.();
    });
    await choose(p.nativePrompt, 'openai');
    await vi.waitFor(() => expect(p.nativePrompt?.getSnapshot().kind).toBe('password'));
    const card = JSON.stringify(p.nativePrompt.getSnapshot());
    expect(card).toContain('https://old.example:8443');
    expect(card).not.toContain('new.example');
    expect(card).not.toContain('private-path');
    expect(card).not.toContain('secret-query');
    expect(card).not.toContain(secret);
    f.update();
    await pasteKey(p.nativePrompt, secret);
    await vi.waitFor(() => expect(p.nativePrompt?.getSnapshot().kind).not.toBe('password'));
    expect(f.urls).toEqual([]);
    expect(f.keychain.set).not.toHaveBeenCalled();
    const freshProvider = f.fresh().resolveProvider('openai');
    if (freshProvider === undefined) throw new Error('missing fresh provider');
    expect((await validateProviderKey(freshProvider, secret, 'gpt-4o-mini')).ok).toBe(true);
    expect(new URL(f.urls.at(-1) ?? '').origin).toBe('https://new.example:9443');
  } finally {
    props?.nativePrompt?.input('', { ...key, escape: true });
    props?.controller.handleKey('c', { ctrl: true });
    props?.controller.handleKey('c', { ctrl: true }); // two presses leave: the first arms (ADR-0115 §1)
    await running;
    f.close();
  }
}, 60_000);

it('reopening standalone setup discloses the current recipient before saving without a paid request', async () => {
  const f = fixture();
  const global = {
    cwd: f.root,
    configPath: join(f.root, 'config.toml'),
    json: false,
    color: false,
    noAltScreen: true,
    verbosity: 'normal' as const,
  };
  const loaded = loadResolvedConfig({ cwd: f.root, configPath: global.configPath, home: f.root });
  const policy = createStandardEnvKeyPolicy(loaded.globalConfig?.preferences);
  const invocation = invocationFixture();
  const lifetime = new SessionChatLifetime(invocation.invocation, signals);
  const stdin = new OwnedTtyInput(),
    stdout = new OwnedTtyOutput(),
    stderr = new OwnedTtyOutput();
  const captured = captureIo();
  const io = {
    ...captured.io,
    env: f.env,
    stdin,
    stdoutIsTty: true,
    stdinIsTty: true,
    nativeStdin: stdin,
    nativeStdout: stdout,
    nativeStderr: stderr,
    writeOutAcknowledged: (text: string) => acknowledgeWrite(stdout, text),
  };
  f.update();
  const active = f.fresh();
  const running = lifetime.execute(async () => {
    await runStandaloneProviderSetup({
      lifetime,
      loaded,
      global,
      io,
      resolver: active,
      policy,
      store: f.store,
      keychain: f.keychain,
      jobControlLifecycle: job,
    });
    return 0;
  });
  try {
    await vi.waitFor(() => expect(stdout.frames.join('')).toContain('API key'));
    const card = stdout.frames.join('');
    expect(card).toContain('https://new.example:9443');
    expect(card).not.toContain('old.example');
    expect(card).not.toContain('other-path');
    expect(card).not.toContain('secret-query');
    expect(card).not.toContain(secret);
    stdin.push(secret);
    await vi.waitFor(() => expect(stdout.frames.join('')).toContain('•••'));
    stdin.push('\r');
    await vi.waitFor(() => expect(f.keychain.set).toHaveBeenCalledOnce());
    expect(f.urls).toEqual([]);
  } finally {
    stdin.push('\x1b');
    await running;
    f.close();
  }
}, 60_000);
