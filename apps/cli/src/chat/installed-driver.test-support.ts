/** Opt-in offline qualification. Use only the inventory-checked candidate
 * from the local consumer. No CLI flag, project option or shipping module
 * creates this capability. */
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isMainThread } from 'node:worker_threads';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, vi } from 'vitest';
import { z } from 'zod';
import {
  createClient,
  runMigrations,
  createProviderStore,
  createModelCatalogStore,
} from '@relavium/db';
import type { ChatDriveContext, chatCommand } from '../commands/chat.js';
import type { driveHome } from '../home/drive-home.js';
import type { HomeController } from '../render/tui/home-controller.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { inertTerminal } from '../commands/chat-terminal.test-support.js';
import { captureIo, CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { KNOWN_PROVIDERS, type ProviderResolver } from '../engine/providers.js';
import type { ReleasePilot } from './release-host.js';
import { cleanups } from './release-run.test-support.js';

export const installed = process.env['RELAVIUM_RELEASE_INSTALLED'];

// Resolve the same two compiled owners the installed package calls. Dispatch
// privately imports chatCommand under an esbuild alias. Refuse ambiguity or
// changed bundling instead of falling back to workspace implementations.
function bundle(directory: string) {
  if (!isAbsolute(directory)) throw new Error('Use an absolute path to the checked dist directory');
  const root = realpathSync(directory);
  const names = readdirSync(root);
  const file = (prefix: string) => {
    const matches = names.filter((n) => n.startsWith(prefix) && n.endsWith('.js'));
    if (matches.length !== 1 || !matches[0])
      throw new Error('Expected a unique compiled entry point');
    return join(root, matches[0]);
  };
  const load = async (path: string, key: string) => {
    if (!names.includes(path.slice(root.length + 1)) || realpathSync(path) !== path)
      throw new Error('Expected an ordinary installed chunk');
    // eslint-disable-next-line no-restricted-syntax -- the checked CLI bundle names its own local entry points by content hash
    const module: unknown = await import(/* @vite-ignore */ pathToFileURL(path).href);
    if (!module || typeof module !== 'object' || !Object.hasOwn(module, key))
      throw new Error('Missing compiled export');
    const value: unknown = Reflect.get(module, key);
    return z.custom<(...args: unknown[]) => unknown>((v) => typeof v === 'function').parse(value);
  };
  const imported = async (source: string, local: string) => {
    const links = [...source.matchAll(/import\{([^}]+)\}from"\.\/(chunk-[\w-]+\.js)"/g)].flatMap(
      ([, members, chunk]) =>
        members?.split(',').flatMap((name) => {
          const [symbol] = name.split(' as ');
          return symbol && name.split(' as ').at(-1) === local && chunk ? [{ symbol, chunk }] : [];
        }) ?? [],
    );
    const link = links[0];
    if (links.length !== 1 || !link) throw new Error('Ambiguous installed entry');
    return load(join(root, link.chunk), link.symbol);
  };
  return { file, load, imported };
}

export async function installedAuthoring(directory: string) {
  const { file, imported } = bundle(directory);
  const source = readFileSync(file('drive-home-'), 'utf8');
  const matches = [
    ...source.matchAll(/createArtifact:([\w$]+)=>([\w$]+)\([\w$]+,"home",!1,\1\)/gu),
  ];
  const local = matches[0]?.[2];
  if (matches.length !== 1 || !local) throw new Error('Authoring entry unavailable');
  const invoke = await imported(source, local);
  return async (...args: Parameters<typeof import('../authoring/flow.js').runAuthoringFlow>) => {
    const result: unknown = await invoke(...args);
    return z.object({ kind: z.literal('closed') }).parse(result);
  };
}

async function runtime(directory: string) {
  const { file, load, imported } = bundle(directory);
  const dispatch = readFileSync(file('dispatch-'), 'utf8');
  const calls = [...dispatch.matchAll(/continueLatest:!0.{0,80}?\):([\w$]+)\([\w$]+,[\w$]+\)/g)];
  const local = calls[0]?.[1];
  if (calls.length !== 1 || !local) throw new Error('Standalone entry unavailable');
  const home = await load(file('drive-home-'), 'driveHome');
  const chat = await imported(dispatch, local);
  // Check both results at the package boundary. No private class identity
  // crosses between the installed driver and the local observer.
  const driveHomeOwner = async (...args: Parameters<typeof driveHome>) => {
    const code: unknown = await home(...args);
    return z.number().int().parse(code);
  };
  const chatOwner = async (...args: Parameters<typeof chatCommand>) => {
    const code: unknown = await chat(...args);
    return z.number().int().parse(code);
  };
  return { driveHome: driveHomeOwner, chatCommand: chatOwner };
}

export const provider = 'anthropic';
export const model = 'claude-haiku-5-5';
interface Trial {
  readonly providers: ProviderResolver;
  readonly pilot:
    | { readonly releasePilot: ReleasePilot }
    | { readonly comparisonPilot: 6; readonly comparisonRootCheck: true };
  readonly check: (
    context: Pick<ChatDriveContext, 'reports' | 'processLine' | 'store' | 'onAbort'>,
  ) => Promise<void>;
}
export async function installedDriver(
  home: boolean,
  prepare: (cwd: string, dbpath: string) => Trial,
) {
  if (!installed) throw new Error('Expected installed distribution');
  // A worker thread's environment may differ from the native home
  // resolver used by the compiled chat command. Refuse before import.
  if (!isMainThread) throw new Error('Installed drivers require --pool=forks');
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-opack-dir-')));
  cleanups.push(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });
  vi.stubEnv('HOME', dir);
  vi.stubEnv('USERPROFILE', dir);
  if (realpathSync(homedir()) !== dir) throw new Error('Cannot isolate the installed driver home');
  const cwd = join(dir, 'project');
  mkdirSync(join(cwd, '.relavium'), { recursive: true, mode: 0o700 });
  mkdirSync(join(dir, '.relavium'), { mode: 0o700 });
  const { driveHome, chatCommand } = await runtime(installed);
  const dbpath = join(dir, '.relavium/history.db');
  const client = createClient(dbpath);
  cleanups.push(() => {
    if (client.sqlite.open) client.sqlite.close();
  });
  runMigrations(client.db);
  const deps = { uuid: randomUUID, now: Date.now };
  const { id } = createProviderStore(client.db, deps).upsert({
    name: provider,
    displayName: 'Anthropic',
    baseUrl: KNOWN_PROVIDERS.anthropic.baseUrl,
  });
  createModelCatalogStore(client.db, deps).upsert({
    providerId: id,
    modelId: model,
    displayName: 'CLI synthetic',
    capabilities: CHAT_TEXT_CAPABILITY_FLAGS,
    mediaSurface: 'chat',
  });
  const { pilot, providers, check } = prepare(cwd, dbpath);
  const configPath = join(dir, 'config.toml');
  writeFileSync(
    configPath,
    '[preferences]\ndefault_provider = "anthropic"\ndefault_model = "' +
      model +
      '"\nchat_max_cost_microcents = 5000000000\ndelegation_max_active = ' +
      ('releasePilot' in pilot ? '4' : '2') +
      '\n',
    { mode: 0o600 },
  );

  client.sqlite.close();
  const io = { ...captureIo({ TERM: 'xterm-256color' }).io, stdoutIsTty: true, stdinIsTty: true };
  const common = {
    ...inertTerminal,
    ...deps,
    io,
    global: { cwd, configPath, json: false, color: false, verbosity: 'normal' as const },

    invocation: invocationFixture().invocation,
    providers,
    ...pilot,
  };
  let visited = false;
  if (home) {
    let controller: HomeController | undefined;
    let stopDrive: ((s: number) => void) | undefined;
    let finish = () => {};
    const exit = new Promise<void>((resolve) => (finish = resolve));
    const pending = driveHome({
      ...common,
      homeDir: dir,
      outputStoreFactory: () => Promise.resolve(undefined),
      firstRunSetup: 'off',
      render: (props) => {
        controller = props.controller;
        const native = props.nativePrompt;
        native?.bindVisibility((expected) => native.getSnapshot() === expected);
        props.popups?.bindOpenGate(() => undefined);
        props.onRendererReady?.(async (publish) => {
          await publish?.();
        });
        return {
          unmount: () => finish(),
          waitUntilRenderFlush: async () => {},
          waitUntilExit: () => exit,
        };
      },
      getSize: () => ({ cols: 80, rows: 24 }),
      subscribeResize: () => () => {},
      subscribeSignals: (s) => {
        stopDrive = s;
        return () => {};
      },
      subscribeProcessExit: () => () => {},
      exit: () => {},
    });
    try {
      await vi.waitFor(() => expect(controller).toBeDefined(), { timeout: 6000 });
      const current = controller;
      if (!current) throw new Error('Missing Home controller');
      for (const ch of 'Hello') current.handleKey(ch, {});
      current.handleKey('', { return: true });
      await vi.waitFor(
        () => expect(current.getSnapshot().session?.store.getSnapshot().state.turnCount).toBe(1),
        { timeout: 6000 },
      );
      await vi.waitFor(() => expect(current.getSnapshot().submitBusy).toBe(false), {
        timeout: 6000,
      });
      const session = current.getSnapshot().session;
      if (!session) throw new Error('Missing root');
      await check(session);
      visited = true;
    } finally {
      stopDrive?.(15);
      const code = await pending;
      assert.equal(code, 0);
    }
  } else {
    const code = await chatCommand(
      { agent: undefined },
      {
        ...common,
        drive: async (ctx) => {
          ctx.startSession();
          await ctx.onActivated?.(
            () => !ctx.shouldStop(),
            async (publish) => {
              await publish?.();
            },
          );
          await check(ctx);
          visited = true;
          return { kind: 'exit' };
        },
      },
    );
    assert.equal(code, 4);
  }
  expect(visited).toBe(true);
  return dbpath;
}
