/**
 * The acceptance of `auto`'s risks through the REAL Home ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): the bare Home whose saved startup default is `auto` while the acceptance is missing offers the text on `Enter`, and what the person reads
 * and confirms there reaches the config writer as ONE publication of both keys (the Home's save forwards the acceptance to the writer's flow); and a
 * typed `/mode auto` in the chat the Home hosts opens the text first (the Home's routing and its opener forward the request). Real Home, controller,
 * builders, config writer and Ink, on owned handle-free streams.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient, createSessionStore, runMigrations } from '@relavium/db';
import { AUTO_RISKS_VERSION, type ChatMode } from '@relavium/shared';
import { render, type Instance, type Key } from 'ink';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { acceptAndSaveStartupQuestion } from '../chat/auto-risks-text.js';
import { buildChatSession } from '../chat/session-host.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { currentStep, type PopupKey } from '../popups/popup-reducer.js';
import { acknowledgeWrite } from '../process/io.js';
import { RootApp, type RootAppProps } from '../render/tui/home-app.js';
import { APPROVAL_CONFIRM_MIN_MS } from '../render/tui/tool-review-model.js';
import { OwnedTtyInput, OwnedTtyOutput } from '../test-support.js';
import { driveHome, type HomeDeps } from './drive-home.js';

const ENTER = { return: true } as const;
const WAIT = { timeout: 10_000, interval: 50 } as const;
vi.setConfig({ testTimeout: 60_000 });

/** No key flag set: what the native card is handed with the one that is. */
const NONE: Key = {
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

/** The saved startup default is `auto`, and the acceptance was never given. */
const AUTO_NOT_ACCEPTED =
  '[preferences]\ndefault_mode="auto"\ndefault_mode_hint_shown=true\ntheme="kept"\n';
/** The saved startup default is `auto` and the acceptance stands. */
const AUTO_ACCEPTED = `[preferences]\ndefault_mode="auto"\ndefault_mode_hint_shown=true\ntheme="kept"\nauto_risks_accepted=${String(AUTO_RISKS_VERSION)}\n`;
/** A saved default of `ask`, no acceptance: a chat starts in `ask`, and typing `/mode auto` is what asks for the text. */
const ASK_NOT_ACCEPTED = '[preferences]\ndefault_mode="ask"\ndefault_mode_hint_shown=true\n';

async function fixture(config: string) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-home-auto-accept-')));
  const home = join(root, 'operator');
  const cwd = join(root, 'workspace');
  const configPath = join(home, '.relavium', 'config.toml');
  mkdirSync(join(home, '.relavium'), { recursive: true });
  mkdirSync(cwd);
  writeFileSync(configPath, config);
  const client = createClient(':memory:');
  runMigrations(client.db);
  const store = createSessionStore(client.db);
  const input = new OwnedTtyInput();
  const stdout = new OwnedTtyOutput();
  const stderr = new OwnedTtyOutput();
  stdout.columns = 110;
  stdout.rows = 30;
  let props: RootAppProps | undefined;
  let instance: Instance | undefined;
  let id = 0;
  let tick = 0;
  const deps: HomeDeps = {
    homeDir: home,
    outputStoreFactory: () => Promise.resolve(undefined),
    io: {
      nativeStdin: input,
      nativeStdout: stdout,
      nativeStderr: stderr,
      stdin: input,
      env: {},
      stdoutIsTty: true,
      stdinIsTty: true,
      writeOut: (text) => {
        stdout.write(text);
      },
      writeErr: (text) => {
        stderr.write(text);
      },
      writeOutAcknowledged: (text) => acknowledgeWrite(stdout, text),
      writeErrAcknowledged: (text) => acknowledgeWrite(stderr, text),
    },
    global: {
      cwd,
      configPath,
      json: false,
      color: false,
      verbosity: 'normal',
      noAltScreen: false,
    },
    keychain: { get: () => null, set: () => undefined, delete: () => false },
    providers: scriptedResolver([textTurn('offline reply')]),
    openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
    now: () => 1_750_000_000_000 + tick++,
    uuid: () => `home-auto-accept-${id++}`,
    buildSession: (buildOptions) => buildChatSession(buildOptions),
    render: (value, renderOptions) => {
      props = value;
      instance = render(createElement(RootApp, value), {
        ...renderOptions,
        stdin: input,
        stdout,
        stderr,
        exitOnCtrlC: false,
        patchConsole: false,
        debug: false,
      });
      return instance;
    },
    getSize: () => ({ cols: stdout.columns, rows: stdout.rows }),
    subscribeResize: () => () => undefined,
    subscribeSignals: () => () => undefined,
    subscribeProcessExit: () => () => undefined,
    jobControlLifecycle: {
      supported: false,
      onSuspend: () => () => undefined,
      onContinue: () => () => undefined,
      suspendSelf: () => undefined,
    },
    firstRunSetup: 'off',
    writeControl: () => undefined,
    exit: () => undefined,
  };
  let error: unknown;
  const outcome = driveHome(deps).catch((cause: unknown) => {
    error = cause;
  });
  await vi.waitFor(() => {
    if (error instanceof Error) throw error;
    expect(props).toBeDefined();
  }, WAIT);
  if (props === undefined) throw new Error('Home did not mount');
  const mounted = props;
  await instance?.waitUntilRenderFlush();
  const command = (text: string): void => {
    mounted.controller.handlePaste(text);
    mounted.controller.handleKey('', ENTER);
  };
  const ready = async (): Promise<void> => {
    await vi.waitFor(() => {
      const current = mounted.controller.getSnapshot();
      expect(current.mode).toBe('chat');
      expect(current.session).toBeDefined();
      expect(current.submitBusy).toBe(false);
      expect(current.session?.store.getSnapshot().state.status).toBe('idle');
    }, WAIT);
    await instance?.waitUntilRenderFlush();
  };
  const mode = (): ChatMode | undefined =>
    mounted.controller.getSnapshot().session?.store.getSnapshot().mode;
  /** What `Enter` says on the highlighted row of the popup now (the legend's verb). */
  const enterVerb = (): string | undefined => {
    const frame = mounted.popups?.getSnapshot().frame;
    return frame === undefined ? undefined : currentStep(frame).spec.enter;
  };
  const popupStep = (): string | undefined => {
    const frame = mounted.popups?.getSnapshot().frame;
    return frame === undefined ? undefined : `${frame.spec.id}:${String(frame.stepIndex)}`;
  };
  /**
   * Press `key` (or type the letter) on the popup until it leaves `from` (a key on a frame not yet acknowledged, or inside the settle, is dropped by design). The
   * presses are a quiet gap apart (350 ms): the clock is real time here.
   */
  const pressFrom = async (from: string, key: PopupKey | string): Promise<void> => {
    await vi.waitFor(
      () => {
        if (popupStep() === from) {
          if (typeof key === 'string') mounted.popups?.input(key, {});
          else mounted.popups?.input('', key);
        }
        expect(popupStep()).not.toBe(from);
      },
      { ...WAIT, interval: 350 },
    );
    await instance?.waitUntilRenderFlush();
  };
  const press = (key: PopupKey): void => {
    mounted.popups?.input('', key);
  };
  /** Read the text on `from` to its last line (a page, then `Enter`, until the step moves on: an `Enter` before the end only says to read it all). */
  const readThrough = async (from: string): Promise<void> => {
    await vi.waitFor(
      () => {
        if (popupStep() === from) {
          mounted.popups?.input('', { pageDown: true });
          mounted.popups?.input('', ENTER);
        }
        expect(popupStep()).not.toBe(from);
      },
      { ...WAIT, interval: 350 },
    );
    await instance?.waitUntilRenderFlush();
  };
  const close = async (): Promise<void> => {
    try {
      if (error === undefined) {
        // Closing the card precedes release of the writer and the input gates.
        await vi.waitFor(() => {
          const current = mounted.controller.getSnapshot();
          expect(current.submitBusy).toBe(false);
          expect(current.nativeActionBusy).toBe(false);
          expect(popupStep()).toBeUndefined();
          expect(mounted.nativePrompt?.getSnapshot().active).toBe(false);
        }, WAIT);
        if (mounted.controller.getSnapshot().session !== undefined) {
          command('/exit');
          await vi.waitFor(() => expect(mounted.controller.getSnapshot().mode).toBe('home'), WAIT);
        }
        if (error === undefined) mounted.controller.handleKey('c', { ctrl: true });
        if (error === undefined) mounted.controller.handleKey('c', { ctrl: true }); // two presses leave: the first arms (ADR-0115 §1)
      }
      await outcome;
    } finally {
      instance?.cleanup();
      input.destroy();
      stdout.destroy();
      stderr.destroy();
      if (client.sqlite.open) client.sqlite.close();
      rmSync(root, { recursive: true, force: true });
    }
  };
  return {
    mounted,
    configPath,
    command,
    ready,
    mode,
    popupStep,
    enterVerb,
    pressFrom,
    press,
    readThrough,
    close,
    error: () => error,
  };
}

/** The native prompt the Home draws the startup-default confirmation on. */
function nativeOf(f: Awaited<ReturnType<typeof fixture>>) {
  const prompt = f.mounted.nativePrompt;
  if (prompt === undefined) throw new Error('the Home has no native prompt');
  return prompt;
}

/** Wait out a prompt's guards (the opening settle, a chord card's lockout) with no key pressed, then press `key` once. */
async function patientPress(prompt: ReturnType<typeof nativeOf>, input: string, key: Key) {
  const frame = prompt.getSnapshot();
  await vi.waitFor(() => prompt.assertVisible(frame), WAIT);
  const shown = performance.now();
  await vi.waitFor(() => {
    prompt.assertVisible(frame);
    expect(prompt.lock.read()).toBe(false);
    expect(performance.now() - shown).toBeGreaterThanOrEqual(APPROVAL_CONFIRM_MIN_MS);
  }, WAIT);
  prompt.input(input, key);
}

describe('the bare Home with a startup default of auto and no acceptance', () => {
  it('`Enter` on auto opens the text; read through, the one card names both keys, and `Ctrl+Y` writes them together (the default that was already there is kept)', async () => {
    const f = await fixture(AUTO_NOT_ACCEPTED);
    try {
      await vi.waitFor(() => expect(f.mounted.controller.getSnapshot().mode).toBe('home'), WAIT);
      f.command('/mode');
      await vi.waitFor(() => expect(f.popupStep()).toBe('mode:0'), WAIT);
      // The list opens on the saved default (`auto`); the arrows and `Enter` of a frame nobody has seen are dropped, so the first press is patient.
      await f.pressFrom('mode:0', ENTER);
      expect(f.popupStep()).toBe('risks:0'); // the text, not "Startup default is already auto"
      await f.readThrough('risks:0');
      const prompt = nativeOf(f);
      await vi.waitFor(() => {
        const snapshot = prompt.getSnapshot();
        expect(snapshot.kind).toBe('chord');
        expect(snapshot.message).toBe(acceptAndSaveStartupQuestion());
        expect(snapshot.details[0]).toBe(
          `Writes auto_risks_accepted = ${String(AUTO_RISKS_VERSION)} and default_mode = auto.`,
        );
      }, WAIT);
      expect(readFileSync(f.configPath, 'utf8'), 'nothing is written before the chord').toBe(
        AUTO_NOT_ACCEPTED,
      );
      await patientPress(prompt, 'y', { ...NONE, ctrl: true });
      await vi.waitFor(() => expect(prompt.getSnapshot().final).toBe('ok'), WAIT);
      const written = readFileSync(f.configPath, 'utf8');
      expect(written).toContain(`auto_risks_accepted = ${String(AUTO_RISKS_VERSION)}`);
      expect(written).toContain('default_mode = "auto"');
      expect(written).toContain('theme = "kept"');
      await patientPress(prompt, '', { ...NONE, escape: true });
      await vi.waitFor(() => expect(prompt.getSnapshot().active).toBe(false), WAIT);
    } finally {
      await f.close();
    }
    expect(f.error()).toBeUndefined();
  });
});

describe('`[s]` on auto in the chat the Home hosts, without the acceptance', () => {
  it('opens the text alone; read through, the one card names both keys, `Ctrl+Y` writes them together, and this chat stays in ask', async () => {
    const f = await fixture(ASK_NOT_ACCEPTED);
    try {
      f.command('first message');
      await f.ready();
      f.command('/mode');
      await vi.waitFor(() => expect(f.popupStep()).toBe('mode:0'), WAIT);
      // End can be dropped before Ink acknowledges the list. Never send s on the old row.
      await vi.waitFor(() => {
        if (f.enterVerb() !== 'review risks') f.press({ end: true });
        expect(f.enterVerb()).toBe('review risks');
      }, WAIT);
      await f.pressFrom('mode:0', 's');
      expect(f.popupStep()).toBe('risks:0');
      await f.readThrough('risks:0');
      const prompt = nativeOf(f);
      await vi.waitFor(() => {
        const snapshot = prompt.getSnapshot();
        expect(snapshot.kind).toBe('chord');
        expect(snapshot.message).toBe(acceptAndSaveStartupQuestion());
        expect(snapshot.details[0]).toBe(
          `Writes auto_risks_accepted = ${String(AUTO_RISKS_VERSION)} and default_mode = auto.`,
        );
      }, WAIT);
      expect(readFileSync(f.configPath, 'utf8'), 'nothing is written before the chord').toBe(
        ASK_NOT_ACCEPTED,
      );
      await patientPress(prompt, 'y', { ...NONE, ctrl: true });
      await vi.waitFor(() => expect(prompt.getSnapshot().final).toBe('ok'), WAIT);
      const written = readFileSync(f.configPath, 'utf8');
      expect(written).toContain(`auto_risks_accepted = ${String(AUTO_RISKS_VERSION)}`);
      expect(written).toContain('default_mode = "auto"');
      expect(f.mode()).toBe('ask'); // the startup default is for new chats; this one is not moved
      await patientPress(prompt, '', { ...NONE, escape: true });
      await vi.waitFor(() => expect(prompt.getSnapshot().active).toBe(false), WAIT);
    } finally {
      await f.close();
    }
    expect(f.error()).toBeUndefined();
  });
});

describe('a typed `/mode auto` in the chat the Home hosts, without the acceptance', () => {
  it('opens the text over the list (not the plain list); `Esc` goes back to the list and nothing is written or applied', async () => {
    const f = await fixture(ASK_NOT_ACCEPTED);
    try {
      f.command('first message');
      await f.ready();
      f.command('/mode auto');
      await vi.waitFor(() => expect(f.popupStep()).toBeDefined(), WAIT);
      expect(f.popupStep()).toBe('risks:0');
      await f.pressFrom('risks:0', { escape: true });
      expect(f.popupStep()).toBe('mode:0');
      expect(f.mode()).toBe('ask');
      expect(readFileSync(f.configPath, 'utf8')).toBe(ASK_NOT_ACCEPTED);
      await f.pressFrom('mode:0', { escape: true });
    } finally {
      await f.close();
    }
    expect(f.error()).toBeUndefined();
  });
});

describe('the bare Home whose `/mode` list was drawn while `auto` was accepted', () => {
  it('`Enter` on the startup default after another process withdrew the acceptance opens the text, not "already your startup default"', async () => {
    const f = await fixture(AUTO_ACCEPTED);
    try {
      await vi.waitFor(() => expect(f.mounted.controller.getSnapshot().mode).toBe('home'), WAIT);
      f.command('/mode');
      await vi.waitFor(() => expect(f.popupStep()).toBe('mode:0'), WAIT);
      // The control: the list was drawn from an accepted record, so `Enter` on the startup default says `keep`, and the text was not asked for.
      expect(f.enterVerb()).toBe('keep');
      // Another process withdraws the acceptance (the key is gone, the saved default stays) while this list stays open.
      writeFileSync(f.configPath, AUTO_NOT_ACCEPTED);
      await f.pressFrom('mode:0', ENTER);
      expect(f.popupStep()).toBe('risks:0'); // the record read again, not the list as it was drawn
      await f.pressFrom('risks:0', { escape: true });
      expect(f.popupStep()).toBe('mode:0');
      expect(readFileSync(f.configPath, 'utf8'), 'reading the text writes nothing').toBe(
        AUTO_NOT_ACCEPTED,
      );
      await f.pressFrom('mode:0', { escape: true });
    } finally {
      await f.close();
    }
    expect(f.error()).toBeUndefined();
  });
});
