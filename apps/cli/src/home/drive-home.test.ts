import {
  comparisonConfig,
  exerciseComparison,
  scriptedReadings,
} from '../chat/comparison.test-support.js';
import {
  prDelivery,
  prRequest,
  confirmAndReadPr,
  parallelReview,
} from '../authoring/private-pr.test-support.js';
import { approvalDecision } from '../gate/decision.js';
import { confirmClear } from '../render/tui/confirm-clear.test-support.js';
import * as operatorSettings from '../popups/operator-settings-port.js';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { createCliInvocation } from '../process/invocation.js';
import { randomUUID } from 'node:crypto';
import { invocationFixture } from '../process/invocation.test-support.js';
import {
  holdNativeToolProcess,
  witnessNativeToolProcess,
} from '../commands/native-forwarding.test-support.js';
import {
  existsSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import {
  createClient,
  createEffectJournalStore,
  createModelCatalogStore,
  createRunHistoryStore,
  createProviderStore,
  createRunPinStore,
  createSessionStore,
  runMigrations,
  type DbClient,
} from '@relavium/db';
import {
  AUTO_RISKS_VERSION,
  NOTE_DEFAULTS,
  RunEventSchema,
  type ReasoningEffort,
  type RunEvent,
} from '@relavium/shared';
import {
  AUTHORING_EXAMPLE,
  type AskUserDelegate,
  type AskUserRequest,
  type ToolRoundLimitHook,
} from '@relavium/core';
import type { LlmProvider, LlmRequest, StreamChunk } from '@relavium/llm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { render as renderInk, type Instance, type Key } from 'ink';
import { createElement, isValidElement } from 'react';

import {
  ABORTED_EFFECT_ATTENTION_NOTICE,
  buildChatSession,
  buildResumedChatSession,
  type BuildChatSessionOptions,
} from '../chat/session-host.js';
import { applyChatMode, makeChatModeEnv } from '../chat/chat-mode-host.js';
import {
  captureAnthropicTextTurns,
  offlineResolution,
  scriptedProvider,
  scriptedResolver,
  stop,
  textTurn,
} from '../chat/test-support.js';
import { createConsentGate, type ConsentSubject } from '../engine/mcp-consent-gate.js';
import {
  createProviderResolver,
  KNOWN_PROVIDERS,
  type ProviderResolver,
} from '../engine/providers.js';
import { findProjectConfigDir, globalConfigDir, projectStateRoot } from '../config/paths.js';
import type { ChatStoreController } from '../render/tui/chat-store.js';
import { APPROVAL_LOCKOUT_MS } from '../render/tui/tool-review-model.js';
import { reconcileInterruptedRuns } from '../history/reconcile.js';
import { terminalOutboxPath } from '../history/open.js';
import { createFileTerminalOutbox } from '../engine/terminal-outbox.js';
import { openSessionStore, type OpenedSessionStore } from '../history/session-open.js';
import { claimSessionWriter } from '../history/session-writer.js';
import { DEFAULT_CHAT_MODEL } from '../chat/default-agent.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import { RootApp, type RootAppProps } from '../render/tui/home-app.js';
import {
  CHAT_TEXT_CAPABILITY_FLAGS,
  OwnedTtyInput,
  OwnedTtyOutput,
  seedRun,
} from '../test-support.js';
import { DISABLE_MOUSE, ENABLE_MOUSE, SHOW_CURSOR } from '../render/alt-screen.js';
import type { JobControlLifecycle, SuspendPort } from '../render/suspend.js';
import { DISABLE_BRACKETED_PASTE } from '../render/tui/home-input.js';
import { IMPORT_PATH_MESSAGE } from '../render/tui/import-card.js';
import { POPUP_SELECT_SETTLE_MS } from '../popups/opening-guard.js';
import { NOTES_EXPORT_ATTENTION } from '../notes/notices.js';
import { ChatNotes } from '../notes/port.js';
import * as notesPort from '../popups/notes-port.js';
import type { PopupHost } from '../popups/popup-host.js';
import { currentStep, visibleRows } from '../popups/popup-reducer.js';
import type { KeychainStore } from '../secrets/keychain.js';
import { PRICING_ACTION_SET, PRICING_NOT_RECORDED } from '../render/tui/pricing-card.js';
import {
  defaultSubscribeProcessExit,
  defaultSubscribeSignals,
  driveHome,
  type HomeDeps,
} from './drive-home.js';
import {
  answerModelsPopup,
  openModelsPopup,
  settleModelsForm,
} from './models-popup.test-support.js';
import { shouldOpenHome } from './should-open-home.js';
import { RunHost, type RunHostSnapshot } from './run-host.js';

// A `/models` answer waits out the form's lockout (`models-popup.test-support.ts`: a held key's first repeat never applies a form), which is
// real time here: the tests that answer one need more than the default five seconds.
vi.setConfig({ testTimeout: 30_000 });

/** The one named bound of every `vi.waitFor` in this file: a wait that needs it is a defect, not a slow machine. */
const WAIT_MS = 30_000;

/**
 * The lines of the report popup the Home has open once it has opened (`/agent`, `/cost`, `/workflows`, `/help`; ADR-0148 §10): the popup is
 * opened by the controller's routing through `openReport` and its code is loaded on first use, so it appears a moment after the line is typed.
 */
async function openedReport(props: RootAppProps, id: string): Promise<string> {
  const popups = props.popups;
  if (popups === undefined) throw new Error('the Home was rendered without a popup host');
  await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe(id), {
    timeout: WAIT_MS,
  });
  const content = popups.getSnapshot().frame?.steps[0]?.content;
  return content?.kind === 'report' ? content.lines.join('\n') : '';
}

// These injected renders do not mount the popup slot. Acknowledge the
// actual frame, then navigate the same visible rows as the host.
async function permissionReport(props: RootAppProps, category: 'commands' | 'repository') {
  const host = props.popups;
  if (!host) throw new Error('Missing popup host');
  host.bindVisibility(() => true);
  host.bindPageRows(() => 14);
  host.bindInnerWidth(() => 66);
  const step = () => {
    const frame = host.getSnapshot().frame;
    if (!frame) throw new Error('Missing Permissions');
    return currentStep(frame);
  };
  const selected = () => {
    const { state } = step();
    return visibleRows(state)[state.selected]?.id;
  };
  const show = () => host.shown(host.getSnapshot());
  show();
  await new Promise<void>((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 100));
  const rows = visibleRows(step().state);
  expect(rows.some((row) => row.id === 'commands')).toBe(category === 'commands');
  expect(rows.some((row) => row.id === category)).toBe(true);
  for (let left = rows.length; left > 0 && selected() !== category; left--) {
    host.input('', { downArrow: true });
    show();
  }
  expect(selected()).toBe(category);
  host.input('', { return: true });
  await vi.waitFor(() => expect(step().state.content.kind).toBe('report'));
  show();
  const content = step().state.content;
  if (content.kind !== 'report') throw new Error('Expected the permissions report.');
  const back = async () => {
    host.input('', { escape: true });
    await vi.waitFor(() => {
      expect(step().state.content.kind).toBe('list');
      expect(selected()).toBe(category);
    });
    show();
  };
  return { content, back };
}

/** `Esc` on the open popup: the render is injected in these tests, so nothing routes a key to the popup host but the test. */
function closeReport(props: RootAppProps): void {
  props.popups?.input('', { escape: true });
  expect(props.popups?.getSnapshot().open, 'the popup closed').toBe(false);
}

// Default production mounts are intercepted only to supply owned, handle-free TTY streams.
// Preserve every production render option and observe real Ink writes before the journal sweep.
const inkRenderer = vi.hoisted(() => ({ render: vi.fn<(typeof import('ink'))['render']>() }));
vi.mock('ink', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ink')>()),
  render: inkRenderer.render,
}));
vi.mock('node:crypto', { spy: true });

// Regression for the `provider_auth` bug: the Home built an ENV-ONLY key resolver, so a key stored in the OS
// keychain (the normal `relavium provider add` path) was invisible while `relavium chat` (keychain-wired) worked.
// Mock the keychain accessor (the test env never touches the real store) + spy the resolver's keychain arg. Both
// mocks delegate to real behavior, so the other tests (which inject `providers`) are unaffected — the default
// resolver path (and thus these spies) only runs when `providers` is NOT injected.
const { keychainSentinel, resolverKeychainArg } = vi.hoisted(() => {
  const resolverKeychainArg: { value: unknown } = { value: 'unset' };
  return {
    keychainSentinel: { get: () => null, set: () => undefined, delete: () => false },
    resolverKeychainArg,
  };
});
vi.mock('../secrets/os-keychain.js', () => ({ createOsKeychainStore: () => keychainSentinel }));
vi.mock('../engine/providers.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../engine/providers.js')>();
  type Params = Parameters<typeof actual.createProviderResolver>;
  return {
    ...actual,
    createProviderResolver: (env: Params[0], keychain?: Params[1]) => {
      resolverKeychainArg.value = keychain;
      return actual.createProviderResolver(env, keychain); // type-safe forward (no cast)
    },
  };
});

/**
 * `driveHome` owns the PROCESS lifetime: it opens the durable db once, wires the controller + the single-ink
 * mount, the SIGINT/SIGTERM lifecycle, and the bracketed-paste DECSET toggles. These drive it through an injected
 * ink mount (no real TTY) and assert the contract directly: a clean Home exit resolves 0 and closes the shared db
 * once with paste-mode restored; an external signal tears the live chat down and exits `128+signo`; `startChat`
 * builds a real default-agent session. The session state machine itself is unit-tested in home-controller.test.ts.
 */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
/** A resolver whose provider records each request it is sent, so a test sees the tools the model was offered. */
function capturingResolver(scripts: StreamChunk[][]): {
  readonly providers: ProviderResolver;
  readonly requests: LlmRequest[];
} {
  const requests: LlmRequest[] = [];
  const inner = scriptedProvider(scripts);
  const provider: LlmProvider = {
    ...inner,
    stream: (request, key, options) => {
      requests.push(request);
      return inner.stream(request, key, options);
    },
  };
  return {
    providers: {
      resolveProvider: (id) => (id === 'anthropic' ? provider : undefined),
      keyFor: () => 'test-key',
    },
    requests,
  };
}
const type = (props: RootAppProps, text: string): void => {
  for (const ch of text) props.controller.handleKey(ch, {});
};

const ENTER = { return: true } as const;
const CTRL_C = { ctrl: true } as const;
const INERT_JOB_CONTROL: JobControlLifecycle = {
  supported: false,
  onSuspend: () => () => undefined,
  onContinue: () => () => undefined,
  suspendSelf: () => undefined,
};
const NATIVE_RETURN = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: true,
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
describe('driveHome (2.5.B / ADR-0054)', () => {
  let client: DbClient;
  let closeSpy: ReturnType<typeof vi.fn<() => void>>;
  let cwd: string;
  let testHomeDir: string;

  const io: CliIo = {
    writeOut: () => undefined,
    writeErr: () => undefined,
    writeOutAcknowledged: () => Promise.resolve(),
    writeErrAcknowledged: () => Promise.resolve(),
    env: { TERM: 'xterm-256color' },
    stdoutIsTty: true,
    stdinIsTty: true,
    stdin: Readable.from([]), // a real, already-ended stream (driveHome never reads it)
  };

  beforeEach(() => {
    inkRenderer.render.mockReset();
    client = createClient(':memory:');
    runMigrations(client.db);
    closeSpy = vi.fn();
    cwd = mkdtempSync(join(tmpdir(), 'relavium-home-'));
    testHomeDir = mkdtempSync(join(tmpdir(), 'relavium-operator-home-'));
  });
  afterEach(() => {
    if (client.sqlite.open) client.sqlite.close();
    rmSync(testHomeDir, { recursive: true, force: true });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const global: GlobalOptions = {
    json: false,
    color: false,
    get cwd() {
      return cwd;
    },
    // Starting chat can persist the mode hint. Each test must start with its own absent config.
    get configPath() {
      return join(testHomeDir, 'config.toml');
    },
    verbosity: 'normal',
  };

  function makeDeps(
    capture: (props: RootAppProps) => void,
    overrides: Partial<HomeDeps> = {},
  ): {
    deps: HomeDeps;
    unmount: ReturnType<typeof vi.fn<() => void>>;
    writeControl: ReturnType<typeof vi.fn>;
    signalHandlers: ((signo: number) => void)[];
    exitHandlers: (() => void)[];
  } {
    const signalHandlers: ((signo: number) => void)[] = [];
    const exitHandlers: (() => void)[] = [];
    const opened: OpenedSessionStore = {
      store: createSessionStore(client.db),
      db: client.db,
      close: closeSpy,
    };
    let acknowledgeExit: () => void = () => undefined;
    const exited = new Promise<void>((resolve) => {
      acknowledgeExit = resolve;
    });
    const unmount = vi.fn(() => acknowledgeExit());
    const writeControl = vi.fn();
    let uuidN = 0;
    const deps: HomeDeps = {
      homeDir: testHomeDir,
      outputStoreFactory: () => Promise.resolve(undefined),
      io,
      global,
      providers: scriptedResolver([textTurn('hello from the agent')]),
      openSessionStore: () => opened,
      now: () => 1_750_000_000_000,
      uuid: () => `id-${uuidN++}`, // unique per call (mirrors production randomUUID): the session id + message ids never collide
      render: (props) => {
        capture(props);
        const native = props.nativePrompt;
        native?.bindVisibility((expected) => native.getSnapshot() === expected);
        // No Home root is mounted here, so nothing binds the popup host's gate as RootApp does, and a host with none opens nothing: open.
        props.popups?.bindOpenGate(() => undefined);
        props.onRendererReady?.(async (publish) => {
          await publish?.();
        });
        return {
          unmount,
          waitUntilRenderFlush: () => Promise.resolve(),
          waitUntilExit: () => exited,
        };
      },
      getSize: () => ({ cols: 120, rows: 40 }),
      subscribeResize: () => () => undefined,
      subscribeSignals: (onSignal) => {
        signalHandlers.push(onSignal);
        return () => undefined;
      }, // no real process listeners in the default tests
      subscribeProcessExit: (onExit) => {
        exitHandlers.push(onExit);
        return () => undefined;
      },
      // Signal-oriented tests intentionally leave some drives pending after a simulated process exit. Keep their
      // default hermetic: dedicated G0 tests inject a recording POSIX lifecycle instead of leaking real listeners.
      jobControlLifecycle: INERT_JOB_CONTROL,
      writeControl,
      exit: () => undefined,
      // The automatic first-run setup is OFF by default, so a key-less resolver (e.g. the real keychain-backed resolver over the mocked
      // empty keychain) does not open the setup popup over what a test drives; a first-run test takes this out (production's default).
      firstRunSetup: 'off',
      ...overrides,
    };
    return { deps, unmount, writeControl, signalHandlers, exitHandlers };
  }

  it.each(['fresh', 'clear'] as const)(
    'joins and closes an unowned %s build when the pre-wiring key check throws',
    async (cut) => {
      let props: RootAppProps | undefined;
      let builds = 0,
        refuseKey = false;
      let releaseJoin = () => {};
      const joined = new Promise<void>((resolve) => {
        releaseJoin = resolve;
      });
      const closeMcp = vi.fn(async () => {}),
        closeOutputStore = vi.fn(async () => {});
      const resolver = scriptedResolver([textTurn('first answer')]);
      const { deps } = makeDeps(
        (value) => {
          props = value;
        },
        {
          providers: {
            ...resolver,
            hasKey: () => {
              if (refuseKey) {
                refuseKey = false;
                throw new Error('PRIVATE_PRE_WIRING_KEY_FAULT');
              }
              return true;
            },
          },
          buildSession: async (options) => {
            const built = await buildChatSession(options);
            builds++;
            if (builds !== (cut === 'fresh' ? 1 : 2)) return built;
            refuseKey = true;
            return { ...built, whenHostSafeToClose: () => joined, closeMcp, closeOutputStore };
          },
        },
      );
      const running = driveHome(deps);
      const ui = props;
      if (ui === undefined) throw new Error('Home not mounted');
      try {
        type(ui, 'first');
        ui.controller.handleKey('', ENTER);
        let previous = ui.controller.getSnapshot().session;
        if (cut === 'clear') {
          await vi.waitFor(() => expect(ui.controller.getSnapshot().mode).toBe('chat'), {
            timeout: WAIT_MS,
          });
          await vi.waitFor(() => expect(ui.controller.getSnapshot().submitBusy).toBe(false), {
            timeout: WAIT_MS,
          });
          previous = ui.controller.getSnapshot().session;
          ui.controller.handlePaste('/clear');
          ui.controller.handleKey('', ENTER);
          confirmClear(ui.controller);
        }
        await vi.waitFor(() => expect(builds).toBe(cut === 'fresh' ? 1 : 2), { timeout: WAIT_MS });
        await flush();
        expect(closeMcp).not.toHaveBeenCalled();
        expect(closeOutputStore).not.toHaveBeenCalled();
        releaseJoin();
        await vi.waitFor(() => expect(closeMcp).toHaveBeenCalledOnce(), { timeout: WAIT_MS });
        expect(closeOutputStore).toHaveBeenCalledOnce();
        await vi.waitFor(() => expect(ui.controller.getSnapshot().submitBusy).toBe(false), {
          timeout: WAIT_MS,
        });
        expect(ui.controller.getSnapshot().session).toBe(previous);
      } finally {
        releaseJoin();
        if (ui.controller.getSnapshot().mode === 'chat') {
          ui.controller.handleKey('c', CTRL_C);
          ui.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
          await vi.waitFor(() => expect(ui.controller.getSnapshot().mode).toBe('home'), {
            timeout: WAIT_MS,
          });
        }
        // A failed first build restores the draft. Retire it before exercising empty Home exit.
        if (cut === 'fresh') {
          expect(ui.controller.getSnapshot().input.text).toBe('first');
          for (let remaining = 'first'.length; remaining > 0; remaining--)
            ui.controller.handleKey('', { backspace: true });
        }
        ui.controller.handleKey('c', CTRL_C);
        ui.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
        await running;
      }
      expect(closeMcp).toHaveBeenCalledOnce();
    },
  );

  it('closes an unowned reseat build when reading its cost seed fails before wiring', async () => {
    let props: RootAppProps | undefined;
    const sessionStore = createSessionStore(client.db);
    const readCosts = sessionStore.loadSessionCostBreakdown.bind(sessionStore);
    let failCosts = false;
    vi.spyOn(sessionStore, 'loadSessionCostBreakdown').mockImplementation((id) => {
      if (failCosts) {
        failCosts = false;
        throw new Error('PRIVATE_RESEAT_COST_FAULT');
      }
      return readCosts(id);
    });
    const closeMcp = vi.fn(async () => {}),
      closeOutputStore = vi.fn(async () => {});
    const { deps } = makeDeps(
      (value) => {
        props = value;
      },
      {
        openSessionStore: () => ({ store: sessionStore, db: client.db, close: closeSpy }),
        buildResumedSession: async (options) => {
          const built = await buildResumedChatSession(options);
          failCosts = true;
          return { ...built, closeMcp, closeOutputStore };
        },
      },
    );
    const running = driveHome(deps);
    const ui = props;
    if (ui === undefined) throw new Error('Home not mounted');
    try {
      type(ui, 'first');
      ui.controller.handleKey('', ENTER);
      await vi.waitFor(() => expect(ui.controller.getSnapshot().mode).toBe('chat'), {
        timeout: WAIT_MS,
      });
      await vi.waitFor(() => expect(ui.controller.getSnapshot().submitBusy).toBe(false), {
        timeout: WAIT_MS,
      });
      const original = ui.controller.getSnapshot().session;
      // The `/models` popup's `This chat` on opus: the Home's reseat.
      await answerModelsPopup(ui, 'claude-opus-5-5', { waitMs: WAIT_MS });
      await vi.waitFor(() => expect(closeMcp).toHaveBeenCalledOnce(), { timeout: WAIT_MS });
      expect(closeOutputStore).toHaveBeenCalledOnce();
      expect(ui.controller.getSnapshot().session).toBe(original);
    } finally {
      if (ui.controller.getSnapshot().mode === 'chat') {
        ui.controller.handleKey('c', CTRL_C);
        ui.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
        await vi.waitFor(() => expect(ui.controller.getSnapshot().mode).toBe('home'), {
          timeout: WAIT_MS,
        });
      }
      ui.controller.handleKey('c', CTRL_C);
      ui.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      await running;
    }
  });

  it.each([true, false])(
    'resumes safe display through Continue without changing Home workspace (inline=%s)',
    async (inline) => {
      let props: RootAppProps | undefined;
      const store = createSessionStore(client.db);
      const build = vi.fn(buildResumedChatSession);
      const wire = captureAnthropicTextTurns(['first answer', 'safe answer', 'restored answer']);
      vi.stubGlobal('fetch', wire.fetch);
      const { requests, bodies } = wire;
      let available = true;
      const configPath = join(testHomeDir, 'config.toml');
      const setCacheMode = (mode: 'auto' | 'off') =>
        writeFileSync(
          configPath,
          `[preferences]\nprompt_cache = "${mode}"\nnode_test_confinement = ${String(mode === 'auto')}\n`,
          { mode: 0o600 },
        );
      setCacheMode(inline ? 'auto' : 'off');
      const { deps } = makeDeps(
        (value) => {
          props = value;
        },
        {
          global: { ...global, configPath, noAltScreen: inline },
          openSessionStore: () => ({ store, db: client.db, close: closeSpy }),
          buildResumedSession: build,
          providers: {
            ...wire.resolver(),
            hasKey: () => available,
          },
        },
      );
      const running = driveHome(deps);
      await vi.waitFor(() => expect(props).toBeDefined(), { timeout: WAIT_MS });
      if (props === undefined) throw new Error('Home did not mount');
      const home = props;
      // The live host's acknowledgement: every frame of the channel is measured and flushed at once (the `/resume` popup's opening guard
      // starts at its first such frame).
      const native = home.nativePrompt;
      native?.subscribe(() => native.shown(native.getSnapshot()));
      type(home, 'hello');
      home.controller.handleKey('', { return: true });
      await vi.waitFor(
        () => {
          expect(home.controller.getSnapshot().mode).toBe('chat');
          expect(home.controller.getSnapshot().submitBusy).toBe(false);
        },
        { timeout: WAIT_MS },
      );
      const first = home.controller.getSnapshot().session;
      if (first === undefined) throw new Error('missing first chat');
      await first.processLine('PRIVATE_CANONICAL', '@visible-safe');
      await first.processLine('/cancel');
      // The controller consumes the stop on its own next slash submission.
      type(home, '/cancel');
      home.controller.handleKey('', { return: true });
      await vi.waitFor(() => expect(home.controller.getSnapshot().mode).toBe('home'), {
        timeout: WAIT_MS,
      });
      available = false;
      setCacheMode(inline ? 'off' : 'auto');
      home.controller.handleKey('', { downArrow: true });
      expect(home.controller.getSnapshot().stripFocus).toMatchObject({
        kind: 'session',
        id: first.sessionId,
      });
      // The slide to the work page arrives before `Enter`: one pressed while it slides opens nothing (MVP-11 unit 7, round 1: SE71).
      await vi.waitFor(() => expect(home.controller.getSnapshot().slide).toBeUndefined());
      const display = vi.spyOn(store, 'loadUserDisplayTexts');
      display.mockImplementationOnce(() => {
        throw new Error('PRIVATE_DISPLAY_FAILURE');
      });
      home.controller.handleKey('', { return: true });
      await vi.waitFor(() => expect(home.nativePrompt?.getSnapshot().kind).toBe('select'), {
        timeout: WAIT_MS,
      });
      expect(build).not.toHaveBeenCalled();
      expect(home.nativePrompt?.getSnapshot().selected).toBe(1); // Return is the safe default.
      // The retry question is the `/resume` popup's Restore step; an `Enter` counts once the popup's opening settle has passed on screen.
      expect(home.nativePrompt?.getSnapshot().popup).toMatchObject({
        title: '/resume',
        stepNames: ['Session', 'Restore'],
        stepIndex: 1,
      });
      await new Promise((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 50));
      home.nativePrompt?.input('', NATIVE_RETURN);
      await vi.waitFor(() => expect(home.controller.getSnapshot().nativeActionBusy).toBe(false), {
        timeout: WAIT_MS,
      });
      expect(home.controller.getSnapshot().mode).toBe('home');
      home.controller.handleKey('', { return: true });
      await vi.waitFor(() => expect(build).toHaveBeenCalledTimes(1), { timeout: WAIT_MS });
      await vi.waitFor(() => expect(home.controller.getSnapshot().nativeActionBusy).toBe(false), {
        timeout: WAIT_MS,
      });
      const resumed = home.controller.getSnapshot().session;
      expect(resumed?.sessionId).toBe(first.sessionId);
      expect(
        resumed?.store
          .getSnapshot()
          .state.transcript.filter((row) => row.role === 'user')
          .map((row) => row.text),
      ).toEqual(['hello', '@visible-safe']);
      expect(JSON.stringify(resumed?.store.getSnapshot().state.transcript)).not.toContain(
        'PRIVATE_CANONICAL',
      );
      expect(build.mock.calls[0]?.[0].record.context.workingDir).toBe(realpathSync.native(cwd));
      expect(build.mock.calls[0]?.[0].chat.nodeTestConfinement).toBe(!inline);
      expect(build.mock.calls[0]?.[0].requestContext).toBe('chat');
      expect(requests).toHaveLength(2);
      expect(requests[0]?.cache).toEqual(inline ? { enabled: true } : undefined);
      expect(bodies[0]?.includes('cache_control')).toBe(inline);
      expect(JSON.stringify(requests[0]?.messages)).toContain('origin=\\"host environment\\"');
      expect(JSON.stringify(requests[0]?.messages)).toContain('Mode: ask.');
      expect(build.mock.calls[0]?.[0].deferMissingKey).toBe(true);
      expect(
        resumed?.store.getSnapshot().state.transcript.some(
          (row) =>
            row.role === 'notice' &&
            row.text.includes('no usable key') &&
            // The chat the Home hosts answers `/providers` with a pointer only: the remedy is the way back.
            row.text.includes('Go back to the Home ([Ctrl+C] twice) and use /providers') &&
            row.text.includes('/models'),
        ),
      ).toBe(true);
      await resumed?.processLine('must not reach the provider');
      expect(requests).toHaveLength(2);
      available = true;
      await resumed?.processLine('continue with the restored context '.repeat(500));
      expect(requests).toHaveLength(3);
      expect(requests[2]?.cache).toEqual(inline ? undefined : { enabled: true });
      expect(bodies[2]?.includes('cache_control')).toBe(!inline);
      expect(JSON.stringify(requests[2]?.messages)).toContain('origin=\\"host environment\\"');
      expect(JSON.stringify(requests[2]?.messages)).toContain('Mode: ask.');
      expect(requests[2]?.messages[0]).not.toEqual(requests[0]?.messages[0]);
      expect(
        store
          .loadFull(first.sessionId)
          ?.messages.some((message) =>
            JSON.stringify(message.content).includes('PRIVATE_CANONICAL'),
          ),
      ).toBe(true);
      // Independent Continue owns a fresh pin for the saved workspace.
      // An empty directory at the same path must not be read as no cap.
      const moved = join(testHomeDir, 'original-workspace');
      renameSync(cwd, moved);
      try {
        mkdirSync(cwd);
        await resumed?.processLine('do not deliver after replacing the workspace');
        expect(requests).toHaveLength(3);
        expect(
          resumed?.store
            .getSnapshot()
            .state.transcript.some(
              (entry) =>
                entry.role === 'notice' && entry.text.includes('Cannot verify the token budget'),
            ),
        ).toBe(true);
      } finally {
        rmdirSync(cwd);
        renameSync(moved, cwd);
      }
      // Return to Home and select a foreign context whose discovery column falsely claims the current cwd.
      type(home, '/cancel');
      home.controller.handleKey('', { return: true });
      await vi.waitFor(() => expect(home.controller.getSnapshot().mode).toBe('home'), {
        timeout: WAIT_MS,
      });
      const record = store.loadFull(first.sessionId)?.session;
      if (record === undefined) throw new Error('missing durable record');
      store.createSession({
        ...record,
        id: 'foreign-session',
        context: { ...record.context, workingDir: '/elsewhere' },
        updatedAt: '2099-01-01T00:00:00.000Z',
      });
      client.sqlite
        .prepare('UPDATE agent_sessions SET working_dir = ? WHERE id = ?')
        .run(realpathSync.native(cwd), 'foreign-session');
      type(home, '/resume');
      home.controller.handleKey('', { return: true });
      await vi.waitFor(() => expect(home.nativePrompt?.getSnapshot().kind).toBe('picker'), {
        timeout: WAIT_MS,
      });
      await vi.waitFor(
        () => expect(home.nativePrompt?.getSnapshot().options[0]?.value).toBe('foreign-session'),
        { timeout: WAIT_MS },
      );
      // What the Home says on its one notification channel from here (ADR-0148 §6), shown or queued.
      const channel = home.notifications;
      if (channel === undefined) throw new Error('the Home has no notification channel');
      const notify = vi.spyOn(channel, 'notify');
      const notified = (): string[] => notify.mock.calls.map((call) => call[0]);
      await new Promise((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 50));
      home.nativePrompt?.input('', { ...NATIVE_RETURN, eventType: 'press' });
      await vi.waitFor(() => expect(home.controller.getSnapshot().nativeActionBusy).toBe(false), {
        timeout: WAIT_MS,
      });
      // A session of another directory is refused in one notification, never in the Home's notice or the chat.
      expect(notified().join('\n')).toContain('another directory');
      expect(home.controller.getSnapshot().notice ?? '').not.toContain('another directory');
      expect(build).toHaveBeenCalledTimes(1);
      home.controller.handleKey('c', { ctrl: true });
      home.controller.handleKey('c', { ctrl: true }); // two presses leave: the first arms (ADR-0115 §1)
      expect(await running).toBe(0);
    },
  );

  it('wires the /agents strip to the Home’s own project and the /resume picker’s own list: the same working directory, the same conversations', async () => {
    // An agent file in the project the Home is in, before the Home opens.
    mkdirSync(join(cwd, '.relavium', 'agents'), { recursive: true });
    writeFileSync(
      join(cwd, '.relavium', 'agents', 'reviewer.agent.yaml'),
      'id: reviewer\nname: Code Reviewer\nmodel: claude-sonnet-4-6\nprovider: anthropic\nsystem_prompt: You review code.\n',
    );
    let props: RootAppProps | undefined;
    const store = createSessionStore(client.db);
    const { deps } = makeDeps(
      (value) => {
        props = value;
      },
      { openSessionStore: () => ({ store, db: client.db, close: closeSpy }) },
    );
    const running = driveHome(deps);
    await vi.waitFor(() => expect(props).toBeDefined(), { timeout: WAIT_MS });
    if (props === undefined) throw new Error('Home did not mount');
    const home = props;
    // A real conversation of this directory, then one of another directory that is the newest of all.
    type(home, 'hello');
    home.controller.handleKey('', ENTER);
    await vi.waitFor(
      () => {
        expect(home.controller.getSnapshot().mode).toBe('chat');
        expect(home.controller.getSnapshot().submitBusy).toBe(false);
      },
      { timeout: WAIT_MS },
    );
    const first = home.controller.getSnapshot().session;
    if (first === undefined) throw new Error('missing first chat');
    await first.processLine('/cancel');
    type(home, '/cancel');
    home.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(home.controller.getSnapshot().mode).toBe('home'), {
      timeout: WAIT_MS,
    });
    const record = store.loadFull(first.sessionId)?.session;
    if (record === undefined) throw new Error('missing durable record');
    store.createSession({
      ...record,
      id: 'elsewhere-session',
      context: { ...record.context, workingDir: '/elsewhere' },
      updatedAt: '2099-01-01T00:00:00.000Z',
    });

    // What the /resume picker offers first.
    type(home, '/resume');
    home.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(home.nativePrompt?.getSnapshot().kind).toBe('picker'), {
      timeout: WAIT_MS,
    });
    await vi.waitFor(
      () => expect(home.nativePrompt?.getSnapshot().options.length).toBeGreaterThan(0),
      {
        timeout: WAIT_MS,
      },
    );
    const offered = (home.nativePrompt?.getSnapshot().options ?? []).map((option) => option.value);
    home.nativePrompt?.input('', { ...NATIVE_RETURN, return: false, escape: true });
    await vi.waitFor(() => expect(home.controller.getSnapshot().nativeActionBusy).toBe(false), {
      timeout: WAIT_MS,
    });
    expect(
      offered,
      'the picker offers this directory’s conversation and not the other one',
    ).toEqual([first.sessionId]);

    // What the /agents popup lists: the agents of the project, read through the Home's own port. The strip's Sessions tab went with it: a saved
    // conversation is `/resume`'s, and the popup's detail points there.
    type(home, '/agents');
    home.controller.handleKey('', ENTER);
    const popups = home.popups;
    if (popups === undefined) throw new Error('the Home was rendered without a popup host');
    await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('agents'), {
      timeout: WAIT_MS,
    });
    await vi.waitFor(
      () => expect(popups.getSnapshot().frame?.steps[0]?.content.kind).toBe('list'),
      { timeout: WAIT_MS },
    );
    const listed = popups.getSnapshot().frame?.steps[0]?.content;
    expect(
      listed?.kind === 'list'
        ? listed.rows
            .filter((row) => row.section !== true)
            .map((row) => [row.label.trim(), row.tail?.words])
        : [],
    ).toEqual([['reviewer', 'ready']]);
    popups.input('', { escape: true });
    expect(popups.getSnapshot().open, 'Esc closes the popup to the Home').toBe(false);
    expect(home.controller.getSnapshot().mode).toBe('home');
    home.controller.handleKey('c', { ctrl: true });
    home.controller.handleKey('c', { ctrl: true }); // two presses leave: the first arms (ADR-0115 §1)
    expect(await running).toBe(0);
  });

  it.each([false, true])(
    'observes actual passive Home view faults before bus recovery (fault=%s)',
    async (faulted) => {
      const f = invocationFixture();
      let captured: RootAppProps | undefined;
      let repliesAtClose = 0;
      let observedSessionId: string | undefined;
      const sessions = createSessionStore(client.db);
      closeSpy.mockImplementation(() => {
        const sessionId = observedSessionId;
        if (sessionId !== undefined)
          repliesAtClose =
            sessions.loadFull(sessionId)?.messages.filter((message) => message.role === 'assistant')
              .length ?? 0;
        client.sqlite.close();
      });
      const { deps, unmount } = makeDeps(
        (props) => {
          captured = props;
        },
        {
          invocation: f.invocation,
          providers: scriptedResolver([textTurn('first'), textTurn('second')]),
        },
      );
      const running = driveHome(deps);
      const completion = running.then(
        (value) => ({ value }),
        (cause: unknown) => ({ cause }),
      );
      let hits = 0;
      try {
        await vi.waitFor(() => expect(captured).toBeDefined(), { timeout: WAIT_MS });
        if (captured === undefined) throw new Error('Home did not mount');
        const props = captured;
        for (const character of 'hello') props.controller.handleKey(character, {});
        props.controller.handleKey('', ENTER);
        await vi.waitFor(
          () => {
            const id = props.controller.getSnapshot().session?.sessionId;
            expect(
              id === undefined
                ? []
                : sessions.loadFull(id)?.messages.filter((message) => message.role === 'assistant'),
            ).toHaveLength(1);
          },
          { timeout: WAIT_MS },
        );
        const session = props.controller.getSnapshot().session;
        if (session === undefined) throw new Error('Home did not create a session');
        observedSessionId = session.sessionId;
        const apply = session.store.apply.bind(session.store);
        vi.spyOn(session.store, 'apply').mockImplementation((event) => {
          if (faulted && event.type === 'session:turn_started') {
            hits++;
            throw new TypeError('PRIVATE_PASSIVE_HOME_FAULT');
          }
          apply(event);
        });
        await session.processLine('second input');
        expect(f.registry.termination !== undefined).toBe(faulted);
        if (!faulted) {
          props.controller.handleKey('c', CTRL_C);
          props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
          await flush();
          props.controller.handleKey('c', CTRL_C);
          props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
        }
        expect(await running).toBe(faulted ? 9 : 0);
        expect(hits).toBe(faulted ? 1 : 0);
        expect(repliesAtClose).toBe(faulted ? 1 : 2);
        expect(closeSpy).toHaveBeenCalledOnce();
        expect(client.sqlite.open).toBe(false);
        expect(f.registry.activeOwners).toBe(0);
      } finally {
        unmount();
        await completion;
        vi.restoreAllMocks();
        if (client.sqlite.open) client.sqlite.close();
        rmSync(testHomeDir, { recursive: true, force: true });
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  it('an init fault after the db is open (a throwing render/mount) still closes the db once', async () => {
    // The cleanup scope opens right after `opened`, and the inner finally guarantees the close even though the
    // ink mount throws — so a faulty render can never leak the db handle. (Bracketed-paste enable is ink 7's
    // usePaste now, not a mount-time writeControl, so the init fault is exercised via the mount itself.)
    const { deps } = makeDeps(() => undefined, {
      render: () => {
        throw new Error('ink mount failed');
      },
    });
    await expect(driveHome(deps)).rejects.toThrow('ink mount failed');
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it.each([
    { path: 'owned (the product boundary)', owned: true },
    { path: 'unowned (an embedding)', owned: false },
  ])(
    'closes the hosted-run host and waits for it BEFORE the shared database closes — $path',
    async ({ owned }) => {
      const f = invocationFixture();
      const order: string[] = [];
      let releaseRun: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        releaseRun = resolve;
      });
      const run = new RunHost({
        invocation: f.invocation,
        io,
        global,
        db: client.db,
        // A temporary operator home, as every other Home in this file is given: this host starts no leg, but it
        // must never be able to reach the real one.
        homeDir: testHomeDir,
      });
      const closeRun = vi.spyOn(run, 'close').mockImplementation(async () => {
        order.push('run:close:start');
        await held;
        order.push('run:close:end');
      });
      closeSpy.mockImplementation(() => {
        order.push('db:close');
      });
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps(
        (props) => {
          captured = props;
        },
        { run, ...(owned ? { invocation: f.invocation } : {}) },
      );
      const running = driveHome(deps);
      await vi.waitFor(() => expect(captured).toBeDefined(), { timeout: WAIT_MS });
      const props = captured;
      if (props === undefined) throw new Error('Home not mounted');
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      await vi.waitFor(() => expect(order).toContain('run:close:start'), { timeout: WAIT_MS });
      await flush();
      await flush();
      expect(order, 'HOME_RUN_HOST_JOIN_BEFORE_SHARED_DATABASE').toEqual(['run:close:start']);
      releaseRun();
      expect(await running).toBe(0);
      expect(order).toEqual(['run:close:start', 'run:close:end', 'db:close']);
      expect(closeRun).toHaveBeenCalledOnce();
    },
  );

  it('hands its run host to the exit guard: with a leg executing, two Ctrl+C ask instead of leaving, and Ctrl+Y cancels the leg and leaves', async () => {
    const f = invocationFixture();
    const run = new RunHost({
      invocation: f.invocation,
      io,
      global,
      db: client.db,
      // A temporary operator home, as every other Home in this file is given: this host starts no leg, but it must never be able to
      // reach the real one.
      homeDir: testHomeDir,
    });
    const idle: RunHostSnapshot = { launching: false, active: undefined, last: undefined };
    const executing: RunHostSnapshot = {
      launching: false,
      active: { leg: 'start', runId: 'run-exit-guard', cancelling: false },
      last: undefined,
    };
    let live = true;
    vi.spyOn(run, 'snapshot').mockImplementation(() => (live ? executing : idle));
    const cancel = vi.spyOn(run, 'cancel').mockImplementation(() => {
      live = false; // the leg settles as soon as it is told to stop
      return true;
    });
    vi.spyOn(run, 'close').mockResolvedValue(undefined);
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps(
      (props) => {
        captured = props;
      },
      { run },
    );
    const running = driveHome(deps);
    await vi.waitFor(() => expect(captured).toBeDefined(), { timeout: WAIT_MS });
    const props = captured;
    if (props === undefined) throw new Error('Home not mounted');
    let settled = false;
    void running.then(() => {
      settled = true;
    });
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // a leg is executing: the second press asks
    await flush();
    expect(props.controller.getSnapshot().exitGuard).toBe('confirm');
    expect(settled, 'the Home is still there').toBe(false);
    expect(cancel).not.toHaveBeenCalled();
    props.controller.bindHomeFrame(() => true); // the host measured the card on screen (this mount paints nothing)
    // The person reads the card for its lockout, which runs from its appearance since MVP-11 unit 8: the guards' monotonic clock steps
    // forward by it (restored after the test).
    const real = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => real() + APPROVAL_LOCKOUT_MS);
    props.controller.handleKey('y', { ctrl: true }); // Ctrl+Y
    expect(cancel).toHaveBeenCalledOnce();
    expect(await running).toBe(0);
  });

  it('builds its own run host when none is injected, and a Home that never runs a workflow registers no workflow owner', async () => {
    const f = invocationFixture();
    const kinds: string[] = [];
    const register = f.registry.register.bind(f.registry);
    vi.spyOn(f.registry, 'register').mockImplementation((owner) => {
      kinds.push(owner.kind);
      return register(owner);
    });
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps(
      (props) => {
        captured = props;
      },
      { invocation: f.invocation },
    );
    expect(deps.run, 'the default is built by the Home, not injected').toBeUndefined();
    const running = driveHome(deps);
    await vi.waitFor(() => expect(captured).toBeDefined(), { timeout: WAIT_MS });
    const props = captured;
    if (props === undefined) throw new Error('Home not mounted');
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    expect(await running).toBe(0);
    expect(kinds, 'the Home registered owners, and none of them is a hosted leg').not.toContain(
      'workflow',
    );
    expect(kinds.length).toBeGreaterThan(0);
    expect(f.registry.activeOwners).toBe(0);
    expect(closeSpy).toHaveBeenCalledOnce();
  });

  it('observes an owned renderer failure before held host cleanup and closes the shared DB only after actual join', async () => {
    const f = invocationFixture();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let captured: RootAppProps | undefined;
    let builtCount = 0;
    const { deps, unmount } = makeDeps(
      (props) => {
        captured = props;
      },
      {
        invocation: f.invocation,
        buildSession: async (options) => {
          builtCount++;
          return { ...(await buildChatSession(options)), whenHostSafeToClose: () => held };
        },
      },
    );
    const drive = driveHome(deps).catch((cause: unknown) => cause);
    const props = captured;
    if (props === undefined) throw new Error('Home not mounted');
    type(props, 'synthetic first turn');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
      timeout: WAIT_MS,
    });
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('chat'), {
      timeout: WAIT_MS,
    });
    const primary = new Error('PRIVATE_HOME_RENDERER_FAILURE');
    props.onRendererError?.(primary);
    await vi.waitFor(() => expect(unmount).toHaveBeenCalledOnce(), { timeout: WAIT_MS });
    expect(f.registry.observations.exitCode()).toBe(9);
    expect(f.registry.budget.deadline()).toBe(3000);
    expect(closeSpy, 'HOME_ACTUAL_HOST_JOIN_BEFORE_SHARED_DATABASE').not.toHaveBeenCalled();
    props.controller.handlePaste('/clear');
    props.controller.handleKey('', ENTER);
    await flush();
    expect(builtCount).toBe(1);
    release();
    expect(await drive).toBe(EXIT_CODES.infrastructureFailed);
    expect(closeSpy).toHaveBeenCalledOnce();
    expect(f.registry.activeOwners).toBe(0);
  });

  it('a throwing unmount on a clean exit stays best-effort — still resolves 0 and closes the db once', async () => {
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps(() => undefined, {
      render: (props) => {
        captured = props;
        return {
          unmount: () => {
            throw new Error('ink unmount failed');
          },
          waitUntilRenderFlush: () => Promise.resolve(),
          waitUntilExit: () => new Promise(() => {}),
        };
      },
    });
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success); // the throwing unmount did not corrupt the clean exit
    expect(closeSpy).toHaveBeenCalledTimes(1); // …and the db was still closed
  });

  it('a clean Home exit (Ctrl-C) resolves 0, closes the db once, and restores paste mode', async () => {
    let captured: RootAppProps | undefined;
    const { deps, unmount, writeControl } = makeDeps((p) => (captured = p));
    const drivePromise = driveHome(deps);

    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');
    props.controller.handleKey('c', CTRL_C); // Ctrl-C on the Home ⇒ clean exit
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)

    expect(await drivePromise).toBe(EXIT_CODES.success);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(unmount).toHaveBeenCalledTimes(1);
    // DECSET 2004 (bracketed paste) + mouse reporting are disabled on exit as belt-and-suspenders (guarding a signal
    // that skips ink's own unmount cleanup) — so a clean exit restores both native paste + mouse text-selection.
    const controls = writeControl.mock.calls.map((c) => c[0] as string);
    expect(controls).toContain(DISABLE_BRACKETED_PASTE);
    expect(controls).toContain(DISABLE_MOUSE);
  });

  it('a native database close failure preserves a clean Home exit and restored terminal controls (#22)', async () => {
    closeSpy.mockImplementation(() => {
      client.sqlite.close();
      throw new Error('SQLITE_IOERR_CLOSE /private/operator/history.db secret-token\x1b[2J');
    });
    let captured: RootAppProps | undefined;
    const writeErr = vi.fn();
    const { deps, unmount, writeControl, exitHandlers } = makeDeps((props) => (captured = props), {
      io: { ...io, writeErr },
    });
    const drivePromise = driveHome(deps);
    if (captured === undefined) throw new Error('the injected render was never invoked');
    captured.controller.handleKey('c', CTRL_C);
    captured.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)

    expect(await drivePromise).toBe(EXIT_CODES.success);
    expect(client.sqlite.open).toBe(false);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(writeControl).toHaveBeenCalledWith(DISABLE_BRACKETED_PASTE);
    expect(writeControl).toHaveBeenCalledWith(DISABLE_MOUSE);
    expect(writeErr).toHaveBeenCalledExactlyOnceWith('warning: session store teardown failed\n');
    // The process-exit fallback shares the same close owner; a late callback must not repeat close or warning.
    for (const exit of exitHandlers) exit();
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(writeErr).toHaveBeenCalledTimes(1);
  });

  it('a native database close failure preserves the original mount error and restored controls (#22)', async () => {
    const primary = new Error('ink mount primary failure');
    closeSpy.mockImplementation(() => {
      client.sqlite.close();
      throw new Error('SQLITE_IOERR_CLOSE /private/operator/history.db secret-token\x1b[2J');
    });
    const writeErr = vi.fn();
    const { deps, writeControl } = makeDeps(() => undefined, {
      io: { ...io, writeErr },
      render: () => {
        throw primary;
      },
    });

    await expect(driveHome(deps)).rejects.toBe(primary);
    expect(client.sqlite.open).toBe(false);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(writeControl).toHaveBeenCalledWith(DISABLE_BRACKETED_PASTE);
    expect(writeControl).toHaveBeenCalledWith(DISABLE_MOUSE);
    expect(writeErr).toHaveBeenCalledExactlyOnceWith('warning: session store teardown failed\n');
  });

  it('MOUSE: the capture PORT exists by default, and `--no-mouse` withholds it (Step 5e/6g, ADR-0068 §e)', async () => {
    // The opt-out IS the safety mechanism this feature exists for. The unit tests pin `resolveMouseMode` in isolation;
    // this pins the ASSEMBLY — `deps.global.noMouse` → `resolveMouseMode` → whether `RootApp` gets a capture port at
    // all. A mis-threaded field would still be `boolean | undefined`, compile, and leave every test green
    // (Step-5e Opus review).
    //
    // Since Step 6g the port is what arms the mouse, not a mount-time write: capture belongs to the in-Home CHAT, and
    // the Home landing keeps the emulator's own click-drag selection.
    const exitCleanly = async (
      captured: () => RootAppProps | undefined,
      drivePromise: Promise<number>,
    ): Promise<void> => {
      const props = captured();
      if (props === undefined) throw new Error('the injected render was never invoked');
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      await drivePromise;
    };

    // (a) the phase default hands `RootApp` a port, and NOTHING is captured until it is called.
    let onProps: RootAppProps | undefined;
    const on = makeDeps((p) => (onProps = p));
    const onDrive = driveHome(on.deps);
    expect(onProps?.setMouseCapture).toBeTypeOf('function');
    expect(on.writeControl.mock.calls.map((c) => c[0] as string)).not.toContain(ENABLE_MOUSE);

    onProps?.setMouseCapture?.(true); // the chat takes the screen
    expect(on.writeControl.mock.calls.map((c) => c[0] as string)).toContain(ENABLE_MOUSE);
    onProps?.setMouseCapture?.(false); // …and gives it back
    expect(on.writeControl.mock.calls.map((c) => c[0] as string)).toContain(DISABLE_MOUSE);
    await exitCleanly(() => onProps, onDrive);

    // (b) `--no-mouse` withholds the port entirely — there is nothing to arm, however the Home is driven.
    let offProps: RootAppProps | undefined;
    const off = makeDeps((p) => (offProps = p), { global: { ...global, noMouse: true } });
    const offDrive = driveHome(off.deps);
    expect(offProps?.setMouseCapture).toBeUndefined();
    await exitCleanly(() => offProps, offDrive);
    const controls = off.writeControl.mock.calls.map((c) => c[0] as string);
    expect(controls).not.toContain(ENABLE_MOUSE);
    expect(controls).toContain(DISABLE_MOUSE); // …and the teardown still disables, unconditionally
  });

  it('resolves the render mode into ink’s alternateScreen: default ON (4b-3), config opts out, --no-alt-screen wins (ADR-0068 §e)', async () => {
    // Capture the alt-screen decision driveHome passes to the (injected) render, driving a clean Ctrl-C exit so the
    // driveHome promise settles between cases. Exercises the resolver → render wiring end-to-end (flag + config).
    const resolveAlt = async (over: Partial<HomeDeps>): Promise<boolean> => {
      let alt = false;
      let props: RootAppProps | undefined;
      const { deps } = makeDeps(() => undefined, {
        render: (p, opts) => {
          props = p;
          alt = opts.alternateScreen;
          return {
            unmount: vi.fn(),
            waitUntilRenderFlush: () => Promise.resolve(),
            waitUntilExit: () => new Promise(() => {}),
          };
        },
        ...over,
      });
      const done = driveHome(deps);
      if (props === undefined) throw new Error('the injected render was never invoked');
      props.controller.handleKey('c', CTRL_C); // clean Home exit ⇒ driveHome resolves
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      await done;
      return alt;
    };

    // 4b-3 phase default is alt-ON, so an absent config + no flag ⇒ full-screen (alternateScreen true).
    expect(await resolveAlt({})).toBe(true);

    // `[preferences].alt_screen = false` opts OUT ⇒ inline (alternateScreen false).
    const cfgOff = join(cwd, 'alt-screen-off.toml');
    writeFileSync(cfgOff, '[preferences]\nalt_screen = false\n');
    expect(await resolveAlt({ global: { ...global, configPath: cfgOff } })).toBe(false);

    // `--no-alt-screen` overrides even the default ⇒ inline (the per-invocation opt-out).
    expect(await resolveAlt({ global: { ...global, noAltScreen: true } })).toBe(false);
  });

  it('hands the controller a homeStore that reads the live (empty) strip snapshot', async () => {
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p));
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    const snap = props.controller.getSnapshot().snapshot;
    expect(snap.isEmpty).toBe(true);
    expect(snap.failedRuns).toEqual([]);
    expect(snap.totals).toEqual({ attention: 0, sessions: 0, runs: 0 });

    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('reconciles a crashed run BEFORE the first strip read (2.6.G liveness, #229)', async () => {
    // A run whose process died: `run:started` is durable, there is no terminal and no lease. It was started in this Home's directory
    // (the Home lists this directory's runs only, MVP-11 unit 7), recorded as a run records it: canonical (round 2).
    const runs = createRunHistoryStore(client.db, {
      uuid: () => randomUUID(),
      now: () => Date.now(),
      workflow: { slug: 'crashed', name: 'crashed', definitionJson: '{}' },
      projectRoot: realpathSync.native(cwd),
    });
    const runId = randomUUID();
    await runs.persistEvent(
      RunEventSchema.parse({
        type: 'run:started',
        runId,
        timestamp: '2026-11-05T10:00:00.000Z',
        sequenceNumber: 1,
        workflowId: await runs.resolveWorkflowId('crashed'),
        inputs: {},
        executionMode: 'local',
      }),
    );
    const order: string[] = [];
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps(
      (p) => {
        order.push('mount');
        captured = p;
      },
      {
        openSessionStore: () => ({
          store: createSessionStore(client.db),
          db: client.db,
          close: closeSpy,
          reconcileInterruptedRuns: async () => {
            order.push('reconcile');
            await reconcileInterruptedRuns(client.db, join(cwd, 'terminal-outbox.ndjson'));
          },
        }),
        // The #50 rule for an await before mount: the signal and exit nets are already registered.
        subscribeSignals: () => {
          order.push('signals');
          return () => undefined;
        },
        subscribeProcessExit: () => {
          order.push('exit-net');
          return () => undefined;
        },
      },
    );
    const drivePromise = driveHome(deps);
    await flush();
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    expect(order).toEqual(['signals', 'exit-net', 'reconcile', 'mount']);
    // The first snapshot already shows the run as failed, in "attention" — never as a `running` row.
    const snap = props.controller.getSnapshot().snapshot;
    expect(snap.failedRuns.map((run) => run.runId)).toEqual([runId]);

    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('startChat builds the default-agent session and persists its row; a clean return ends it', async () => {
    const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    writeFileSync(join(cwd, '.relavium', 'project.toml'), '[defaults]\nmax_tokens_estimate = 17\n');
    const estimates: (number | undefined)[] = [];
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p), {
      invocation,
      buildSession: async (options) => {
        await witnessNativeToolProcess(
          options.nativeProcesses,
          invocation,
          options.cwd,
          estimates.length === 0 ? 4 : 5,
        );
        estimates.push(options.maxTokensEstimate);
        return buildChatSession(options);
      },
    });
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    type(props, 'hello');
    props.controller.handleKey('', ENTER); // submit ⇒ build + first turn
    await vi.waitFor(
      () => expect(invocation.registry.activeOwners, 'NATIVE_HOME_FRESH_FORWARDING').toBe(5),
      { timeout: WAIT_MS },
    );
    expect(props.controller.getSnapshot().mode).toBe('loading');
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('chat'), {
      timeout: WAIT_MS,
    });

    const sessions = createSessionStore(client.db);
    expect(sessions.listSessions({ limit: 10 })).toHaveLength(1); // the chat persisted its row
    await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
      timeout: WAIT_MS,
    });

    props.controller.handleKey('/', {});
    type(props, 'clear');
    // The exact name leads. Enter opens the departure review.
    props.controller.handleKey('', ENTER);
    confirmClear(props.controller);
    await vi.waitFor(
      () => expect(invocation.registry.activeOwners, 'NATIVE_HOME_FRESH_FORWARDING').toBe(6),
      { timeout: WAIT_MS },
    );
    await vi.waitFor(() => expect(estimates).toEqual([17, 17]), { timeout: WAIT_MS });
    expect(props.controller.getSnapshot().mode).toBe('chat');
    expect(estimates).toEqual([17, 17]);
    expect(sessions.listSessions({ limit: 10 })).toHaveLength(2);

    props.controller.handleKey('c', CTRL_C); // chat Ctrl-C ⇒ /cancel ⇒ back to Home
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await flush();
    props.controller.handleKey('c', CTRL_C); // Home Ctrl-C ⇒ exit
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
    expect(sessions.listSessions({ limit: 10 })[0]?.status).toBe('ended');
  });

  it('restores the Home draft when the token limit falls after the editor check', async () => {
    const configPath = join(testHomeDir, 'config.toml');
    const { providers, requests } = capturingResolver([
      textTurn('first answer'),
      textTurn('second answer'),
    ]);
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((props) => (captured = props), {
      providers,
      global: { ...global, configPath },
    });
    const running = driveHome(deps);
    const props = captured;
    if (!props) throw Error('Home did not mount.');
    const snapshot = () => props.controller.getSnapshot();
    type(props, 'first');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(
      () => expect(snapshot().session?.store.getSnapshot().state.turnCount).toBe(1),
      { timeout: WAIT_MS },
    );
    await vi.waitFor(() => expect(snapshot().submitBusy).toBe(false), { timeout: WAIT_MS });
    type(props, 'second draft');
    const before = snapshot().input;
    props.controller.handleKey('', ENTER);
    // The controller already checked and handed off the draft. The serialized
    // turn yields before its authoritative read, even when it is first in line.
    expect(snapshot().input.text).toBe('');
    writeFileSync(configPath, '[preferences]\nchat_max_total_tokens = 15\n');
    await vi.waitFor(() => expect(snapshot().submitBusy).toBe(false), { timeout: WAIT_MS });
    expect(requests).toHaveLength(1);
    expect(snapshot().input).toEqual(before);
    expect(await openedReport(props, 'cost')).toContain('15 of 15');
    writeFileSync(configPath, '[preferences]\nchat_max_total_tokens = 30\n');
    const popups = props.popups;
    if (!popups) throw Error('Missing popup host');
    popups.bindVisibility(() => true);
    popups.shown(popups.getSnapshot());
    await new Promise<void>((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 100));
    popups.input('c', {});
    expect(await openedReport(props, 'cost')).toContain('Go back to your draft');
    closeReport(props);
    expect(snapshot().input).toEqual(before);
    expect(requests).toHaveLength(1);
    // The closing key cannot submit the draft. Only a fresh Enter may do that.
    props.controller.handleKey('', { ...ENTER, eventType: 'press' });
    await vi.waitFor(
      () => expect(snapshot().session?.store.getSnapshot().state.turnCount).toBe(2),
      { timeout: WAIT_MS },
    );
    expect(requests).toHaveLength(2);
    await vi.waitFor(() => expect(snapshot().submitBusy).toBe(false), { timeout: WAIT_MS });
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    await vi.waitFor(() => expect(snapshot().mode).toBe('home'), { timeout: WAIT_MS });
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    expect(await running).toBe(EXIT_CODES.success);
  });

  it('counts an inline model request in the live Home meter and after reseating', async () => {
    const yaml = JSON.stringify({
      schema_version: '1.0',
      workflow: {
        id: 'review',
        agents: [
          {
            id: 'reader',
            provider: 'anthropic',
            model: DEFAULT_CHAT_MODEL,
            system_prompt: 'Summarize the input.',
            tools: [],
          },
        ],
        nodes: [
          { id: 'start', type: 'input' },
          { id: 'summary', type: 'agent', agent_ref: 'reader' },
          { id: 'result', type: 'output' },
        ],
        edges: [
          { from: 'start', to: 'summary' },
          { from: 'summary', to: 'result' },
        ],
      },
    });
    const call = [
      { type: 'tool_call_start', id: 'home-inline', name: 'run_workflow' },
      { type: 'tool_call_delta', id: 'home-inline', argsJsonDelta: JSON.stringify({ yaml }) },
      { type: 'tool_call_end', id: 'home-inline' },
      stop('tool_use'),
    ] satisfies StreamChunk[];
    const { providers, requests } = capturingResolver([
      call,
      textTurn('inner reply'),
      textTurn('combined response'),
    ]);
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((props) => (captured = props), { providers });
    const running = driveHome(deps);
    const props = captured;
    if (!props) throw Error('Home did not mount.');
    type(props, 'Summarize these facts.');
    props.controller.handleKey('', ENTER);
    const snapshot = () => props.controller.getSnapshot();
    await vi.waitFor(
      () => expect(snapshot().session?.store.getSnapshot().state.turnCount).toBe(1),
      { timeout: WAIT_MS },
    );
    await vi.waitFor(() => expect(snapshot().submitBusy).toBe(false), { timeout: WAIT_MS });
    const first = snapshot().session;
    if (!first) throw Error('Missing chat.');
    expect(first.reports?.activity?.delegations?.operator?.choices?.inspect()).toEqual([]);
    const result = [...first.store.getSnapshot().toolDisplays.values()];
    expect(requests, result.map((d) => d.outcome).join(',')).toHaveLength(3);
    expect(result[0]?.outcome).toBe('success');
    const saved = createSessionStore(client.db).loadSessionCostBreakdown(first.sessionId);
    expect(saved.rows.reduce((n, row) => n + row.callCount, 0)).toBe(3);
    const meter = { tokens: 45, calls: 3, incomplete: false };
    expect(first.store.getSnapshot().state.meter).toEqual(meter);
    await answerModelsPopup(props, 'claude-opus-5-5', { waitMs: WAIT_MS });
    await vi.waitFor(
      () => expect(snapshot().session?.store.getSnapshot().state.model).toBe('claude-opus-5-5'),
      { timeout: WAIT_MS },
    );
    expect(snapshot().session?.store.getSnapshot().state.meter).toEqual(meter);
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    await vi.waitFor(() => expect(snapshot().mode).toBe('home'), { timeout: WAIT_MS });
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    expect(await running).toBe(EXIT_CODES.success);
  });
  it('keeps live tool details in the Home instance and clears them when returning Home', async () => {
    writeFileSync(join(cwd, 'notes.txt'), 'HOME_TOOL_DETAILS_READ_RESULT');
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((props) => (captured = props), {
      providers: scriptedResolver([
        [
          { type: 'text_delta', text: 'Before the read.' },
          { type: 'tool_call_start', id: 'home-provider-call', name: 'read_file' },
          {
            type: 'tool_call_delta',
            id: 'home-provider-call',
            argsJsonDelta: '{"path":"notes.txt"}',
          },
          { type: 'tool_call_end', id: 'home-provider-call' },
          stop('tool_use'),
        ],
        textTurn('After the read.'),
      ]),
    });
    const running = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('Home did not mount.');
    type(props, 'Read notes.txt');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('chat'), {
      timeout: WAIT_MS,
    });
    await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
      timeout: WAIT_MS,
    });
    const session = props.controller.getSnapshot().session;
    if (session === undefined) throw new Error('Home did not publish the session.');
    const details = [...session.store.getSnapshot().toolDisplays.values()];
    expect(details).toHaveLength(1);
    expect(details[0]).toMatchObject({
      toolId: 'read_file',
      target: 'notes.txt',
      outcome: 'success',
    });
    expect(details[0]?.callId).not.toBe('home-provider-call');
    await session.processLine('/details');
    expect(session.store.getSnapshot().review?.kind).toBe('details');
    session.store.closeDetails();
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('home'), {
      timeout: WAIT_MS,
    });
    expect(session.store.getSnapshot().toolDisplays.size).toBe(0);
    expect(session.store.getSnapshot().review).toBeUndefined();
    session.store.applyToolLiveEvent({
      phase: 'preview',
      callId: 'late-home-call',
      toolId: 'read_file',
      preview: { kind: 'operation', target: 'late-home-target', fields: [] },
    });
    expect(session.store.getSnapshot().toolDisplays.size).toBe(0);
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await running).toBe(EXIT_CODES.success);
  });

  it('retains both original native reservations when a pending clear build is superseded', async () => {
    const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
    let captured: RootAppProps | undefined;
    const permits: (() => void)[] = [];
    const children: { close: () => Promise<void> }[] = [];
    let builds = 0;
    const { deps } = makeDeps((props) => (captured = props), {
      invocation,
      buildSession: async (options) => {
        if (builds++ === 0) return buildChatSession(options);
        const child = await holdNativeToolProcess(options.nativeProcesses, invocation, options.cwd);
        children.push(child);
        await new Promise<void>((resolve) => permits.push(resolve));
        const built = await buildChatSession(options);
        return {
          ...built,
          closeMcp: async () => {
            await child.close();
            await built.closeMcp?.();
          },
        };
      },
    });
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('Home was not mounted');
    try {
      type(props, 'hello');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('chat'), {
        timeout: WAIT_MS,
      });
      await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
        timeout: WAIT_MS,
      });
      const original = props.controller.getSnapshot().session;
      expect(original).toBeDefined();
      props.controller.handlePaste('/clear');
      props.controller.handleKey('', ENTER);
      confirmClear(props.controller);
      await vi.waitFor(() => expect(permits, 'NATIVE_HOME_PENDING_FORWARDING').toHaveLength(1), {
        timeout: WAIT_MS,
      });
      expect(invocation.registry.activeOwners).toBe(6);
      expect(props.controller.getSnapshot().session).toBe(original); // first replacement still initializes
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C); // ADR-0115 §1 returns to Home even while /clear is waiting.
      await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('home'), {
        timeout: WAIT_MS,
      });
      expect(permits).toHaveLength(1);
      expect(invocation.registry.activeOwners).toBe(5); // Home plus the held build and its process.
      type(props, 'another chat');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(() => expect(permits).toHaveLength(2), { timeout: WAIT_MS });
      expect(invocation.registry.activeOwners).toBe(7);
      permits[1]?.(); // a deliberate fresh chat wins while both native creations remain live
      await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('chat'), {
        timeout: WAIT_MS,
      });
      const winner = props.controller.getSnapshot().session;
      expect(winner).toBeDefined();
      expect(winner).not.toBe(original);
      expect(invocation.registry.activeOwners).toBe(7);
      permits[0]?.(); // stale completion may close only its own native creation
      await vi.waitFor(() => expect(invocation.registry.activeOwners).toBe(5), {
        timeout: WAIT_MS,
      });
      expect(props.controller.getSnapshot().session).toBe(winner);
      await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
        timeout: WAIT_MS,
      });
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('home'), {
        timeout: WAIT_MS,
      });
      await vi.waitFor(() => expect(invocation.registry.activeOwners).toBe(3), {
        timeout: WAIT_MS,
      });
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      expect(await drivePromise).toBe(EXIT_CODES.success);
    } finally {
      for (const permit of permits) permit();
      await Promise.all(children.map((child) => child.close()));
      await props.controller.teardownActive();
    }
  });

  it('binds the default Home editor to the original native registry', async () => {
    const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
    const marker = join(cwd, 'home-editor-started');
    const release = join(cwd, 'home-editor-release');
    const script = fileURLToPath(new URL('../render/fixtures/native-editor.mjs', import.meta.url));
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((props) => (captured = props), {
      invocation,
      io: { ...io, env: { EDITOR: `"${process.execPath}" "${script}" "${marker}" "${release}"` } },
    });
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props?.suspendPort === undefined)
      throw new Error('default Home editor suspend port is missing');
    props.suspendPort.attach((body) => body());
    try {
      type(props, 'hello');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(() => expect(props.controller.getSnapshot().session).toBeDefined(), {
        timeout: WAIT_MS,
      });
      await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
        timeout: WAIT_MS,
      });
      props.controller.handlePaste('/edit');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(
        () => {
          expect(invocation.registry.activeOwners, 'NATIVE_HOME_EDITOR_FORWARDING').toBe(5);
          expect(readFileSync(marker, 'utf8')).toBe('ready\n');
        },
        { interval: 5, timeout: 30_000 },
      );
    } finally {
      writeFileSync(release, 'release');
      await vi.waitFor(() => expect(invocation.registry.activeOwners).toBe(4), { timeout: 30_000 });
      await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
        timeout: WAIT_MS,
      });
      props.suspendPort.attach(undefined);
    }
    expect(readFileSync(marker, 'utf8')).toBe('ready\nreleased\n');
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('home'), {
      timeout: WAIT_MS,
    });
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
  }, 60_000);

  it.each(['unexpected', 'known-config-refusal'] as const)(
    'observes an owned /models default-write %s, and says a known refusal on the Home’s channel',
    async (mode) => {
      const f = invocationFixture();
      const configFile = join(cwd, 'owned-picker-config.toml');
      let captured: RootAppProps | undefined;
      const close = vi.fn(() => client.sqlite.close());
      const { deps } = makeDeps(
        (props) => {
          captured = props;
        },
        {
          invocation: f.invocation,
          global: { ...global, configPath: configFile },
          openSessionStore: () => ({ store: createSessionStore(client.db), db: client.db, close }),
        },
      );
      const drive = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('Home did not mount');
      try {
        const popups = await openModelsPopup(props, { waitMs: WAIT_MS });
        // The bare Home's own popup: said to be from the Home, over the Home's own port.
        expect(popups.getSnapshot().frame?.spec.origin).toBe('home');
        // Nothing is said on the Home's channel, nor drawn as its notice, once its input has sealed.
        const postSealNotices: Array<string | undefined> = [];
        const unsubscribe = props.controller.subscribe(() => {
          if (props.inputEnabled?.() === false)
            postSealNotices.push(props.controller.getSnapshot().notice);
        });
        if (mode === 'unexpected') {
          // This native entry is before the real writer's filesystem catch; no errno or arbitrary
          // error message is granted configuration-refusal provenance.
          vi.mocked(randomUUID)
            .mockClear()
            .mockImplementationOnce(() => {
              throw new Error('PRIVATE_HOME_CONFIG_INVARIANT');
            });
        }
        // `Enter` on opus, `Enter` on its form: the popup closes and hands the default to the Home's writer.
        for (const ch of 'claude-opus-5-5') popups.input(ch, {});
        popups.input('', { return: true });
        await settleModelsForm(popups); // the form is a frame of its own, with its own settle
        popups.input('', { return: true });
        expect(popups.getSnapshot().open).toBe(false);
        // Inject after confirmation, before the deferred publication.
        if (mode === 'known-config-refusal') writeFileSync(configFile, '[preferences\n');
        // Native preference publication now awaits visible rewrite acknowledgement.
        // Observe the settled write before checking owner disposition and the word on the Home's channel.
        await flush();
        await flush();
        if (mode === 'unexpected') {
          expect(randomUUID).toHaveBeenCalledOnce();
          expect(
            f.registry.observations.exitCode(),
            'HOME_DEFAULT_WRITE_FAULT_REACHES_ORIGINAL_OWNER',
          ).toBe(9);
          expect(f.registry.budget.deadline()).toBe(3000);
          expect(await drive).toBe(9);
          unsubscribe();
          expect(
            postSealNotices.filter((notice) => notice !== undefined),
            'HOME_DEFAULT_WRITE_NO_POSTSEAL_PUBLICATION',
          ).toEqual([]);
        } else {
          unsubscribe();
          expect(postSealNotices.filter((notice) => notice !== undefined)).toEqual([]);
          await vi.waitFor(
            () =>
              expect(props.notifications?.getSnapshot().current?.text).toBe(
                'Model or settings changed. Review /models again.',
              ),
            { timeout: WAIT_MS },
          );
          // Said on the Home's channel, never as its notice; the Home takes input again.
          expect(props.controller.getSnapshot().notice).toBeUndefined();
          expect(props.controller.getSnapshot().submitBusy).toBe(false);
          expect(f.registry.termination).toBeUndefined();
          props.controller.handleKey('c', CTRL_C);
          props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
          expect(await drive).toBe(0);
        }
      } finally {
        // Failed semantic assertions still close the actual drive before the fixture closes SQLite.
        props.controller.handleKey('', { escape: true });
        props.controller.handleKey('', { escape: true });
        props.controller.handleKey('c', CTRL_C);
        props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
        await drive;
      }
      expect(close).toHaveBeenCalledOnce();
      expect(client.sqlite.open).toBe(false);
      expect(f.registry.activeOwners).toBe(0);
    },
  );

  it('a /models write is picked up by the NEXT chat started in the SAME Home process (2.5.G S7 regression)', async () => {
    // The blocker Sonnet review caught: `startChat` closed over the load-once `config` snapshot, so a `/models`
    // write never reached a same-process chat even though the notice claimed "applies to your next chat session".
    // Drive the REAL port (real config write + real re-read) end-to-end and assert the next session binds the pick.
    const configFile = join(cwd, 'home-config.toml'); // a real, writable global config (the write + re-read target)
    let captured: RootAppProps | undefined;
    const builtDefaults: Array<string | undefined> = [];
    const builtEfforts: Array<ReasoningEffort | undefined> = [];
    const { deps } = makeDeps((p) => (captured = p), {
      global: { ...global, configPath: configFile },
      // Record the model + effort the session is built with, then delegate to the real builder (so the chat works).
      buildSession: (args) => {
        builtDefaults.push(args.chat.defaultModel);
        builtEfforts.push(args.chat.reasoningEffort);
        return buildChatSession(args);
      },
    });
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    // `/models` on the bare Home: opus (a model other than the default the popup opens on, so the write is not the no-op of a bare
    // `Enter` chain), its form's tier as it opens (ADR-0066 §6: the default model and its effort in one write).
    const chosen = 'claude-opus-5-5';
    const popups = await answerModelsPopup(props, chosen, { waitMs: WAIT_MS });
    const writtenEffort: ReasoningEffort | undefined = 'medium';
    // The actual preference port acknowledges its visible notice before publication; what it came to is said on the Home's channel.
    await vi.waitFor(
      () =>
        expect(props.notifications?.getSnapshot().current?.text).toBe(
          'Default model: claude-opus-5-5 · applies to new chats',
        ),
      { timeout: WAIT_MS },
    );
    expect(popups.getSnapshot().open).toBe(false);
    expect(props.controller.getSnapshot().notice).toBeUndefined();

    // Start a chat — the NEXT session MUST bind the just-chosen model (the fresh re-read), not a stale startup default.
    type(props, 'hello');
    props.controller.handleKey('', ENTER);
    await flush();
    expect(props.controller.getSnapshot().mode).toBe('chat');
    expect(builtDefaults.at(-1)).toBe(chosen); // the regression assertion — a stale snapshot would NOT equal `chosen`
    // ADR-0066 §6 regression: the effort write (not only the model) must ALSO flow to the next chat in the SAME Home
    // process — a stale `config.chat.reasoningEffort` snapshot would silently drop the just-written effort default.
    if (writtenEffort !== undefined) {
      expect(builtEfforts.at(-1)).toBe(writtenEffort);
    }

    props.controller.handleKey('c', CTRL_C); // chat Ctrl-C ⇒ /cancel ⇒ back to Home
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await flush();
    props.controller.handleKey('c', CTRL_C); // Home Ctrl-C ⇒ clean exit
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('startChat couples the fresh default_model to the provider read WITH it — never a stale startup provider (review M5)', async () => {
    // The 404 trap: startup config binds default_model=gpt-4o + default_provider=openai. Mid-session the user
    // hand-edits the config to a DIFFERENT-family model (claude-sonnet-4-6) and does NOT add a provider line. The
    // next chat must NOT pair the fresh Claude model with the stale `openai` startup provider (which would dial the
    // OpenAI adapter with a Claude id → 404). With no provider on the fresh read, it is left undefined ⇒ inferred.
    const configFile = join(cwd, 'coupling-config.toml');
    writeFileSync(
      configFile,
      '[preferences]\ndefault_model = "gpt-4o"\ndefault_provider = "openai"\nconfinement = "off"\nnode_test_confinement = false\n',
    );
    let captured: RootAppProps | undefined;
    const builtModels: Array<string | undefined> = [];
    const builtProviders: Array<string | undefined> = [];
    const builtConfinement: Array<boolean | undefined> = [];
    const builtIsolation: Array<string | undefined> = [];
    const { deps } = makeDeps((p) => (captured = p), {
      global: { ...global, configPath: configFile },
      buildSession: (args) => {
        builtModels.push(args.chat.defaultModel);
        builtProviders.push(args.chat.defaultProvider);
        builtConfinement.push(args.chat.nodeTestConfinement);
        builtIsolation.push(args.chat.confinement);
        return buildChatSession(args);
      },
    });
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    // The user edits the global config mid-session: a new model of another family, no provider line.
    writeFileSync(
      configFile,
      '[preferences]\ndefault_model = "claude-sonnet-4-6"\nnode_test_confinement = true\n',
    );

    type(props, 'hello');
    props.controller.handleKey('', ENTER); // submit ⇒ startChat ⇒ buildSession
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('chat'), {
      timeout: WAIT_MS,
    });

    expect(builtModels.at(-1)).toBe('claude-sonnet-4-6'); // the fresh model took effect
    // THE FIX: the provider is NOT the stale startup 'openai' — it is undefined (⇒ inferred to anthropic), coupled
    // to the same read that supplied the model. Before M5 this was 'openai' and the turn 404'd.
    expect(builtProviders.at(-1)).toBeUndefined();
    expect(builtConfinement.at(-1)).toBe(true);
    expect(builtIsolation).toEqual([undefined]);

    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await flush();
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('a chat that cannot start because the config broke mid-session says which file, from `~`, and not where it lives (RUNCORE-3)', async () => {
    const configFile = join(testHomeDir, '.relavium', 'config.toml');
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p), {
      global: { ...global, configPath: configFile },
    });
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    // The operator breaks the global config while the Home is open; the next chat cannot read it.
    mkdirSync(join(testHomeDir, '.relavium'), { recursive: true });
    writeFileSync(configFile, 'not = [valid');
    type(props, 'hello');
    props.controller.handleKey('', ENTER); // submit => startChat => the config read throws a ConfigError
    await flush();

    // The failure is the Home's notice now (it wraps and pages: the one-row line it was cut the remedy off), after one fixed lead-in.
    const banner = props.controller.getSnapshot().notice ?? '';
    expect(banner.startsWith('Couldn’t start the chat: ')).toBe(true);
    expect(banner).toContain(`~${sep}.relavium${sep}config.toml: is not valid TOML`);
    expect(banner, 'the operator home is not in the banner').not.toContain(testHomeDir);
    expect(props.controller.getSnapshot().input.text, 'the message comes back to the prompt').toBe(
      'hello',
    );

    for (let remaining = 'hello'.length; remaining > 0; remaining--)
      props.controller.handleKey('', { backspace: true });
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('ADR-0137 §2 as a popup (MVP-11 step 5c): the in-Home chat is wired to the /permissions popup through its own line handler, and a typed /permissions opens it', async () => {
    // The wired-but-dead field: a Home session built without `settings.permissions` would still pass every controller test that hands the
    // controller a fake session, and `/permissions` would quietly answer "not available". This drives the REAL `startChat` and reads what it built.
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p));
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    type(props, 'hello');
    props.controller.handleKey('', ENTER); // submit ⇒ startChat ⇒ the real createChatLineHandler
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('chat'), {
      timeout: WAIT_MS,
    });
    await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
      timeout: WAIT_MS,
    });
    const permissions = props.controller.getSnapshot().session?.settings?.permissions?.port;
    expect(permissions?.surface, 'the session carries the port').toBe('chat');
    expect(permissions?.load().session).toEqual([]);

    type(props, '/permissions');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(props.popups?.getSnapshot().frame?.spec.id).toBe('permissions'), {
      timeout: WAIT_MS,
    });
    // Nothing remembered and nothing approved: the popup says so, and writes nothing into the Home's notice or the transcript.
    const { content: permissionContent, back } = await permissionReport(props, 'commands');
    // ADR-0266: a fresh session uses Standard. Whether a profile needs a warning depends on the host.
    expect(permissionContent.lines).toContain('Command isolation');
    const report = permissionContent.lines.join(' ');
    expect(report).toContain('Standard ·');
    expect(report).toContain('Local commands follow normal permissions.');
    expect(permissionContent.lines).toContain('Nothing is approved for this session.');
    await back();
    expect(props.controller.getSnapshot().notice).toBeUndefined();
    closeReport(props);

    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await flush();
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('ADR-0148 §10: the in-Home chat is wired to the /agent popup through its own line handler, and a typed /agent opens the built-in agent’s fields', async () => {
    // The wired-but-dead field again: a Home session built without `reports` would still pass every controller test that hands the
    // controller a fake session, and `/agent` would be dispatched to a chat that prints a notice behind the popup's back. This drives the
    // REAL `startChat` and reads what it built.
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p));
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    type(props, 'hello');
    props.controller.handleKey('', ENTER); // submit ⇒ startChat ⇒ the real createChatLineHandler
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('chat'), {
      timeout: WAIT_MS,
    });
    await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
      timeout: WAIT_MS,
    });
    const reports = props.controller.getSnapshot().session?.reports;
    expect(reports?.surface, 'the session carries the port of the Home’s chat').toBe('home-chat');
    // `[c] copy` rides the Home's one clipboard closure, as `/copy` and the doctor's `[c]` do.
    expect(typeof reports?.clipboard).toBe('function');
    const view = reports?.agent?.();
    expect(view?.id, 'the session carries the view of its own agent').toBe('relavium-chat');
    expect(view?.builtIn).toBe(true);

    props.controller.handlePaste('/agent');
    props.controller.handleKey('', ENTER);
    const shown = await openedReport(props, 'agent');
    expect(shown).toContain(view?.detail.model ?? 'no model');
    expect(shown).toMatch(/Reasoning effort\s+not set/u);
    // Nothing reaches the Home's notice or the transcript (ADR-0148 §6).
    expect(props.controller.getSnapshot().notice).toBeUndefined();
    closeReport(props);

    // The reasoning effort the row shows is the SESSION's, the footer's: `/effort` changes the session and never the definition, so a view
    // made before it (or kept past it) would still say `not set`.
    props.controller.handlePaste('/effort high');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(
      () =>
        expect(props.controller.getSnapshot().session?.store.getSnapshot().reasoningEffort).toBe(
          'high',
        ),
      { timeout: WAIT_MS },
    );
    await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
      timeout: WAIT_MS,
    });
    props.controller.handlePaste('/agent');
    props.controller.handleKey('', ENTER);
    expect(await openedReport(props, 'agent')).toMatch(
      /Reasoning effort\s+high \(declared: not set\)/u,
    );
    closeReport(props);

    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await flush();
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('ADR-0148 §3, §6: the in-Home chat is wired to the /effort popup through its own line handler, and its announcements reach the Home’s channel, never the transcript', async () => {
    // The wired-but-dead field: a Home session built without `settings`, or a handler whose announcer the Home never bound, passes every
    // controller test that hands it a fake session. This drives the REAL `startChat` and reads what it built.
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p));
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');
    const popups = props.popups;
    const notifications = props.notifications;
    if (popups === undefined || notifications === undefined)
      throw new Error('the Home was rendered without its popup host and channel');

    type(props, 'hello');
    props.controller.handleKey('', ENTER); // submit ⇒ startChat ⇒ the real createChatLineHandler
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('chat'), {
      timeout: WAIT_MS,
    });
    await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
      timeout: WAIT_MS,
    });
    const session = props.controller.getSnapshot().session;
    expect(session?.settings?.surface, 'the session carries the port of the Home’s chat').toBe(
      'home-chat',
    );
    const store = session?.store;
    if (store === undefined) throw new Error('no chat store');
    const transcript = (): number => store.getSnapshot().state.transcript.length;
    const before = transcript();

    // A typed value applies through the dispatch and announces on the Home's channel; the transcript is untouched.
    props.controller.handlePaste('/effort high');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(store.getSnapshot().reasoningEffort).toBe('high'), {
      timeout: WAIT_MS,
    });
    await vi.waitFor(
      () =>
        expect(notifications.getSnapshot().current?.text).toBe(
          'Reasoning effort: high · applies to the next message',
        ),
      { timeout: WAIT_MS },
    );
    expect(transcript()).toBe(before);
    expect(props.controller.getSnapshot().notice).toBeUndefined();

    // The bare command opens the popup on the Home's host (the code is loaded on first use).
    await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
      timeout: WAIT_MS,
    });
    props.controller.handlePaste('/effort');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('effort'), {
      timeout: WAIT_MS,
    });
    popups.input('', { escape: true });
    expect(popups.getSnapshot().open).toBe(false);
    expect(transcript()).toBe(before);

    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await flush();
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('prepares an explicit private draft in Home chat using an official sparse catalog route', async () => {
    // The preflight reads the operator's history.db independently of the live DB handle.
    client.sqlite.close();
    client = createClient(join(testHomeDir, '.relavium', 'history.db'));
    runMigrations(client.db);
    const model = 'claude-haiku-5-5';
    const storeDeps = { uuid: randomUUID, now: Date.now };
    const providerId = createProviderStore(client.db, storeDeps).upsert({
      name: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: KNOWN_PROVIDERS.anthropic.baseUrl,
    }).id;
    createModelCatalogStore(client.db, storeDeps).upsert({
      providerId,
      modelId: model,
      displayName: 'Claude Haiku 5.5',
      capabilities: {},
      mediaSurface: 'chat',
    });
    const configPath = join(testHomeDir, 'config.toml');
    writeFileSync(
      configPath,
      `[preferences]\ndefault_model = "${model}"\ndefault_provider = "anthropic"\n`,
      { mode: 0o600 },
    );
    const requests: LlmRequest[] = [];
    const script = scriptedProvider([textTurn('Hello.')], 'anthropic', (request) => {
      requests.push(request);
    });
    const provider: LlmProvider = {
      ...script,
      generate: (request) => {
        requests.push(request);
        return Promise.resolve({
          content: [
            {
              type: 'text',
              text:
                requests.length === 2
                  ? AUTHORING_EXAMPLE.replaceAll('claude-sonnet-4-6', model)
                  : JSON.stringify({
                      id: 'summary-agent',
                      provider: 'anthropic',
                      model,
                      system_prompt: 'Summarize the supplied text.',
                      tools: [],
                    }),
            },
          ],
          stopReason: 'stop',
          usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
        });
      },
    };
    // Real pinned endpoint observations, but the model call is completely scripted.
    const pinned = createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'test-key' });
    const providers: ProviderResolver = {
      ...pinned,
      ...offlineResolution((id) => (id === 'anthropic' ? provider : undefined)),
    };
    let captured: RootAppProps | undefined;
    const { deps, signalHandlers } = makeDeps((props) => (captured = props), {
      global: { ...global, configPath },
      providers,
    });
    const running = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');
    try {
      const homeNative = props.nativePrompt;
      if (homeNative === undefined) throw new Error('missing native Home prompt');
      type(props, '/library');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(
        () => expect(homeNative.getSnapshot().message).toContain('Choose a library source'),
        {
          timeout: WAIT_MS,
        },
      );
      expect(homeNative.getSnapshot().options.map((option) => option.label)).toEqual([
        'Bundled',
        'Personal',
        'Project',
      ]);
      expect(requests).toHaveLength(0);
      const clock = vi.spyOn(performance, 'now');
      const enterHomeLibrary = () => {
        homeNative.shown(homeNative.getSnapshot());
        clock.mockReturnValue(performance.now() + 800);
        homeNative.input('', NATIVE_RETURN);
      };
      enterHomeLibrary();
      await vi.waitFor(
        () => expect(homeNative.getSnapshot().message).toContain('Bundled library'),
        { timeout: WAIT_MS },
      );
      enterHomeLibrary();
      await vi.waitFor(
        () => expect(homeNative.getSnapshot().message).toContain('PR description reviewer'),
        { timeout: WAIT_MS },
      );
      enterHomeLibrary();
      await vi.waitFor(() => expect(homeNative.getSnapshot().message).toContain('validated YAML'), {
        timeout: WAIT_MS,
      });
      const homeReview = homeNative.getSnapshot();
      expect(homeReview.details.join(' ')).toContain('reselect in chat');
      expect(homeReview.options.map((option) => option.value)).not.toContain('keep-library');
      expect(homeReview.options.map((option) => option.value)).not.toContain('test-sample');
      expect(requests).toHaveLength(0);
      homeNative.shown(homeReview);
      homeNative.input('', { ...NATIVE_RETURN, return: false, escape: true });
      await vi.waitFor(() => expect(props.controller.getSnapshot().nativeActionBusy).toBe(false), {
        timeout: WAIT_MS,
      });
      expect(props.controller.getSnapshot().mode).toBe('home');
      type(props, 'hello');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(
        () => {
          expect(props.controller.getSnapshot().mode).toBe('chat');
          expect(props.controller.getSnapshot().submitBusy).toBe(false);
        },
        { timeout: WAIT_MS },
      );
      const chat = props.controller.getSnapshot().session;
      if (chat === undefined) throw new Error('missing chat');
      const request = 'Create a workflow that summarizes supplied text.';
      const chooserFrames: string[] = [];
      const native = props.nativePrompt;
      if (native === undefined) throw new Error('missing native prompt host');
      const unsubscribe = native.subscribe(() => {
        const frame = native.getSnapshot();
        if (frame.kind === 'select') chooserFrames.push(frame.kind);
      });
      try {
        type(props, request);
        props.controller.handleKey('', ENTER);
        await vi.waitFor(
          () => {
            expect(props.controller.getSnapshot().submitBusy).toBe(false);
          },
          { timeout: WAIT_MS },
        );
        const notices = chat.store
          .getSnapshot()
          .state.transcript.flatMap((entry) => (entry.role === 'notice' ? [entry.text] : []));
        expect(notices.join('\n')).toContain('Workflow draft ready · short-summary');
        expect(chat.store.getSnapshot().state.transcript).toContainEqual({
          role: 'user',
          text: request,
        });
        expect(chooserFrames).toEqual([]);
        expect(requests).toHaveLength(2);
        expect(requests[1]?.model).toBe(model);
        expect(requests[1]?.tools ?? []).toEqual([]);
        expect(JSON.stringify(requests[1]?.messages)).toContain(request);
        expect(JSON.stringify(requests[1]?.messages)).not.toContain('Hello.');
        expect(client.sqlite.prepare('SELECT COUNT(*) AS count FROM runs').get()).toEqual({
          count: 0,
        });
        expect(findProjectConfigDir(cwd, testHomeDir)).toBeUndefined();
        expect(
          client.sqlite
            .prepare('SELECT capabilities FROM model_catalog WHERE model_id = ?')
            .get(model),
        ).toEqual({ capabilities: '{}' });

        const agentRequest = 'Replace draft: Create an agent that summarizes supplied text.';
        type(props, agentRequest);
        props.controller.handleKey('', ENTER);
        await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
          timeout: WAIT_MS,
        });
        const transcript = chat.store.getSnapshot().state.transcript;
        expect(JSON.stringify(transcript)).toContain('Agent draft ready · summary-agent');
        expect(JSON.stringify(transcript)).toContain('Test on text');
        expect(requests).toHaveLength(3);
        expect(requests[2]?.model).toBe(model);
        expect(requests[2]?.tools ?? []).toEqual([]);
        expect(chooserFrames).toEqual([]);
        expect(findProjectConfigDir(cwd, testHomeDir)).toBeUndefined();

        type(props, '/library');
        props.controller.handleKey('', ENTER);
        await openedReport(props, 'library');
        const content = props.popups?.getSnapshot().frame?.steps[0]?.content;
        expect(content?.kind).toBe('list');
        if (content?.kind !== 'list') throw new Error('missing library sources');
        expect(content.rows.map((row) => row.label)).toEqual([
          'Bundled',
          'Personal',
          'Project',
          'Temporary',
        ]);
        expect(requests).toHaveLength(3);
        expect(findProjectConfigDir(cwd, testHomeDir)).toBeUndefined();
        expect(existsSync(join(testHomeDir, '.relavium', 'library-v1'))).toBe(false);
        closeReport(props);
      } finally {
        unsubscribe();
      }
    } finally {
      // A simulated termination avoids leaking a real Home drive if any assertion fails.
      signalHandlers[0]?.(15);
      await running;
    }
  });

  it.each([false, true])(
    'runs the Turkish PR review through Home (project %s)',
    async (project) => {
      cwd = realpathSync.native(cwd);
      testHomeDir = realpathSync.native(testHomeDir);
      client.sqlite.close();
      mkdirSync(join(testHomeDir, '.relavium'), { mode: 0o700, recursive: true });
      const path = join(testHomeDir, '.relavium', 'history.db');
      client = createClient(path);
      runMigrations(client.db);
      const model = DEFAULT_CHAT_MODEL;
      const storeDeps = { uuid: randomUUID, now: Date.now };
      const providerId = createProviderStore(client.db, storeDeps).upsert({
        name: 'anthropic',
        displayName: 'Anthropic',
        baseUrl: KNOWN_PROVIDERS.anthropic.baseUrl,
      }).id;
      createModelCatalogStore(client.db, storeDeps).upsert({
        providerId,
        modelId: model,
        displayName: 'Official text',
        capabilities: CHAT_TEXT_CAPABILITY_FLAGS,
        mediaSurface: 'chat',
      });
      const configPath = join(testHomeDir, 'config.toml');
      writeFileSync(
        configPath,
        '[preferences]\ndefault_provider = "anthropic"\ndefault_model = "' + model + '"\n',
        { mode: 0o600 },
      );

      if (project) mkdirSync(join(cwd, '.relavium'), { mode: 0o700 });
      const delivery = prDelivery();
      const provider: LlmProvider = {
        ...scriptedProvider([], 'anthropic'),
        stream: delivery.stream,
        generate: () =>
          Promise.resolve({
            content: [{ type: 'text', text: parallelReview }],
            stopReason: 'stop',
            usage: { kind: 'complete', usage: { inputTokens: 5, outputTokens: 10 } },
          }),
      };
      const providers: ProviderResolver = {
        ...createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'test-key' }),
        ...offlineResolution((id) => (id === 'anthropic' ? provider : undefined)),
        keyFor: () => 'test-key',
      };
      let home: RootAppProps | undefined;
      const { deps, signalHandlers } = makeDeps(
        (props) => {
          home = props;
        },
        {
          invocation: invocationFixture().invocation,
          providers,
          global: { ...global, configPath },
          now: Date.now,
          uuid: randomUUID,
        },
      );
      const running = driveHome(deps);
      try {
        await vi.waitFor(() => expect(home).toBeDefined(), { timeout: WAIT_MS });
        const p = home;
        if (!p) throw new Error('missing Home');

        type(p, prRequest);
        p.controller.handleKey('', ENTER);
        await vi.waitFor(
          () => {
            expect(p.controller.getSnapshot().session?.reports?.author?.current()?.kind).toBe(
              'workflow',
            );
            expect(p.controller.getSnapshot().submitBusy).toBe(false);
          },
          { timeout: 5000 },
        );
        const port = p.controller.getSnapshot().session?.reports?.author;
        if (!p.nativePrompt || !port) throw new Error('missing channel');
        const tick = vi.spyOn(performance, 'now');
        try {
          await confirmAndReadPr(
            port,
            p.nativePrompt,
            'home',
            NATIVE_RETURN,
            () => {
              tick.mockReturnValue(performance.now() + 6000);
            },
            delivery,
          );
        } finally {
          tick.mockRestore();
        }
        expect(existsSync(join(cwd, '.relavium'))).toBe(project);
      } finally {
        signalHandlers[0]?.(15);
        await running;
      }
    },
  );

  it('keeps the Home composer and running worker when leaving a dependency wait', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((release) => {
      resolve = release;
    });
    let calls = 0;
    const provider: LlmProvider = {
      ...scriptedProvider([]),
      stream: async function* () {
        if (++calls === 2) await pending;
        yield* textTurn('Reply ' + String(calls));
      },
    };
    const providers: ProviderResolver = {
      ...offlineResolution((id) => (id === 'anthropic' ? provider : undefined)),
      keyFor: () => 'test-key',
    };
    let home: RootAppProps | undefined;
    const { deps, signalHandlers } = makeDeps(
      (p) => {
        home = p;
      },
      { providers },
    );
    const running = driveHome(deps);
    try {
      await vi.waitFor(() => expect(home).toBeDefined(), { timeout: WAIT_MS });
      const p = home;
      if (!p) throw new Error('missing Home');
      type(p, 'Hello');
      p.controller.handleKey('', ENTER);
      const snapshot = () => p.controller.getSnapshot();
      await vi.waitFor(
        () => expect(snapshot().session?.store.getSnapshot().state.turnCount).toBe(1),
        { timeout: WAIT_MS },
      );
      await vi.waitFor(() => expect(snapshot().submitBusy).toBe(false));
      const chat = snapshot().session;
      const wait = chat?.reports?.activity?.delegations?.operator?.wait;
      const host = chat?.delegationHost;
      if (!host || !wait) throw new Error('No worker wait owner');
      const child = await host.delegates.delegateTask({
        name: 'Reviewer',
        task: 'Check the supplied claim',
        tools: [],
      });
      if (child.status !== 'accepted') throw new Error(child.reason);
      await vi.waitFor(() => expect(calls).toBe(2));
      type(p, 'Unsubmitted draft');
      const typed = snapshot().input;
      const id = child.worker.id;
      expect(wait.start([{ id, revision: 1 }])).toBe(true);
      const current = wait.current();
      if (!current) throw new Error('Missing current wait');
      expect(wait.leave(current.token)).toBe(true);
      expect(snapshot().input).toEqual(typed);
      expect(host.result(id)).toMatchObject({ worker: { status: 'running' } });
      resolve();
      await vi.waitFor(
        () => expect(host.result(id)).toMatchObject({ worker: { status: 'completed' } }),
        { timeout: WAIT_MS },
      );
      expect(host.resultWasRead(id)).toBe(false);
      expect(snapshot().input).toEqual(typed);
    } finally {
      resolve();
      signalHandlers[0]?.(15);
      await running;
    }
  });
  it.each([
    [6, false],
    [6, true],
    [20, false],
    [20, true],
  ] as const)(
    'runs an attended comparison with a silent Home parent (%i rows, repair %s)',
    async (rows, repair) => {
      cwd = realpathSync.native(cwd);
      testHomeDir = realpathSync.native(testHomeDir);
      const model = DEFAULT_CHAT_MODEL;
      const storeDeps = { uuid: randomUUID, now: Date.now };
      const providerId = createProviderStore(client.db, storeDeps).upsert({
        name: 'anthropic',
        displayName: 'Anthropic',
        baseUrl: KNOWN_PROVIDERS.anthropic.baseUrl,
      }).id;
      createModelCatalogStore(client.db, storeDeps).upsert({
        providerId,
        modelId: model,
        displayName: 'Claude',
        capabilities: CHAT_TEXT_CAPABILITY_FLAGS,
        mediaSurface: 'chat',
      });
      const configPath = join(testHomeDir, 'config.toml');
      writeFileSync(
        configPath,
        '[preferences]\ndefault_provider = "anthropic"\ndefault_model = "' +
          model +
          '"\n' +
          comparisonConfig,
        { mode: 0o600 },
      );
      const readings = scriptedReadings();
      const { stream, generate } = readings;
      const provider: LlmProvider = { ...scriptedProvider([]), stream, generate };
      const providers: ProviderResolver = {
        ...createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'test-key' }),
        ...offlineResolution((id) => (id === 'anthropic' ? provider : undefined)),
        keyFor: () => 'test-key',
      };
      let home: RootAppProps | undefined;
      const { deps, signalHandlers } = makeDeps(
        (p) => {
          home = p;
        },
        {
          providers,
          global: { ...global, configPath },
          invocation: invocationFixture().invocation,
          comparisonPilot: rows,
          ...(rows === 6 ? { comparisonRootCheck: true } : {}),
          now: Date.now,
          uuid: randomUUID,
        },
      );
      const running = driveHome(deps);
      try {
        await vi.waitFor(() => expect(home).toBeDefined(), { timeout: WAIT_MS });
        const p = home;
        if (!p) throw new Error('missing Home');
        type(p, 'Hello');
        p.controller.handleKey('', ENTER);
        await vi.waitFor(
          () => {
            expect(p.controller.getSnapshot().session?.store.getSnapshot().state.turnCount).toBe(1);
            expect(p.controller.getSnapshot().submitBusy).toBe(false);
          },
          { timeout: WAIT_MS },
        );
        const session = p.controller.getSnapshot().session;
        if (!session) throw new Error('No root');
        await exerciseComparison(
          'home-chat',
          session.reports?.activity,
          readings,
          rows,
          repair,
          rows === 6
            ? {
                line: (line) => session.processLine(line),
                cost: () =>
                  createSessionStore(client.db).loadSessionCostBreakdown(session.sessionId)
                    .totalCostMicrocents,
              }
            : undefined,
        );
        expect(JSON.stringify(session?.store.getSnapshot().state.transcript)).not.toContain(
          'member3',
        );
      } finally {
        signalHandlers[0]?.(15);
        await running;
      }
    },
    30000,
  );

  it('restores a kept private answer and a parked workflow in the real Home chat', async () => {
    cwd = realpathSync.native(cwd);
    testHomeDir = realpathSync.native(testHomeDir);
    client.sqlite.close();
    mkdirSync(join(testHomeDir, '.relavium'), { mode: 0o700, recursive: true });
    const path = join(testHomeDir, '.relavium', 'history.db');
    client = createClient(path);
    runMigrations(client.db);
    const model = 'claude-haiku-5-5';
    const storeDeps = { uuid: randomUUID, now: Date.now };
    const providerId = createProviderStore(client.db, storeDeps).upsert({
      name: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: KNOWN_PROVIDERS.anthropic.baseUrl,
    }).id;
    createModelCatalogStore(client.db, storeDeps).upsert({
      providerId,
      modelId: model,
      displayName: 'Claude Haiku 5.5',
      capabilities: CHAT_TEXT_CAPABILITY_FLAGS,
      mediaSurface: 'chat',
    });
    const configPath = join(testHomeDir, 'config.toml');
    writeFileSync(
      configPath,
      '[preferences]\ndefault_provider = "anthropic"\ndefault_model = "' + model + '"\n',
      { mode: 0o600 },
    );
    const privateGated = AUTHORING_EXAMPLE.replace(
      '    - { id: summarize,',
      '    - { id: review, type: human_gate, gate_type: approval }\n    - { id: summarize,',
    ).replace(
      'from: start, to: summarize',
      'from: start, to: review }\n    - { from: review, to: summarize',
    );
    const candidates = [
      JSON.stringify({
        id: 'brief',
        model,
        provider: 'anthropic',
        system_prompt: 'Summarize the provided text.',
        tools: [],
      }),
      privateGated.replaceAll('claude-sonnet-4-6', model),
    ];
    const calls: LlmRequest[] = [];
    const provider: LlmProvider = {
      ...scriptedProvider(
        [
          textTurn('Hello'),
          textTurn('Private Home answer'),
          textTurn('Private Home report'),
          textTurn('Ordinary reply'),
        ],
        'anthropic',
        (req) => calls.push(req),
      ),
      generate: () =>
        Promise.resolve({
          content: [{ type: 'text', text: candidates.shift() ?? '' }],
          stopReason: 'stop',
          usage: { kind: 'complete', usage: { inputTokens: 5, outputTokens: 10 } },
        }),
    };
    const providers: ProviderResolver = {
      ...createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'test-key' }),
      ...offlineResolution((id) => (id === 'anthropic' ? provider : undefined)),
      keyFor: () => 'test-key',
    };
    let owner: string | undefined;
    let id: string | undefined;
    for (const restored of [false, true]) {
      let home: RootAppProps | undefined;
      const { deps, signalHandlers } = makeDeps(
        (props) => {
          home = props;
        },
        {
          invocation: invocationFixture().invocation,
          providers,
          global: { ...global, configPath },
          now: Date.now,
          uuid: randomUUID,
        },
      );
      const running = driveHome(deps);
      try {
        await vi.waitFor(() => expect(home).toBeDefined(), { timeout: WAIT_MS });
        const p = home;
        if (!p) throw new Error('missing Home');
        if (restored) {
          p.controller.handleKey('', { downArrow: true });
          await vi.waitFor(() => expect(p.controller.getSnapshot().slide).toBeUndefined());
          if (p.controller.getSnapshot().stripFocus?.kind === 'run')
            p.controller.handleKey('', { downArrow: true });
          expect(p.controller.getSnapshot().stripFocus).toMatchObject({
            kind: 'session',
            id: owner,
          });
          await vi.waitFor(() => expect(p.controller.getSnapshot().slide).toBeUndefined());
        } else type(p, 'hello');
        p.controller.handleKey('', ENTER);
        await vi.waitFor(
          () => {
            expect(p.controller.getSnapshot().mode).toBe('chat');
            expect(p.controller.getSnapshot().submitBusy).toBe(false);
          },
          { timeout: 5000 },
        );
        const chat = p.controller.getSnapshot().session;
        const work = chat?.reports?.author?.work;
        if (!chat || !work) throw new Error('missing Home private owner');
        if (!restored) {
          owner = chat.sessionId;
          await chat.processLine('Create an agent to summarize a document.');
          expect(chat.reports?.author?.current()?.kind).toBe('agent');
          work.launch(work.reviewAgent('Private Home instruction', [], 100000000));
          await vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 4000 });
          const answer = work.result;
          if (!answer) throw new Error('missing Home answer');
          expect(answer.display.text).toBe('Private Home answer');
          work.releaseAgent(answer, true);
          await chat.processLine(
            'Replace draft: Create a workflow that asks for approval before summarizing the supplied text.',
          );
          expect(chat.reports?.author?.current()?.kind).toBe('workflow');
          work.launch(work.reviewWorkflow([['text', 'Private Home input']], 100000000));
          await vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 4000 });
          const row = work.pending()[0];
          if (!row) throw new Error('missing parked run');
          expect(work.inspect(row).detail?.status).toBe('paused');
          expect(row.ownerSessionId).toBe(owner);
          id = row.runId;
          expect(calls).toHaveLength(2);
        } else {
          expect(chat.sessionId).toBe(owner);
          expect(work.kept.results().map((r) => r.display.text)).toEqual(['Private Home answer']);
          const [row] = work.pending();
          if (!row) throw new Error('missing restored run');
          expect(row.runId).toBe(id);
          const { parked, lastSequenceNumber } = work.inspect(row);
          const gate = parked?.gates[0];
          if (!gate || !lastSequenceNumber) throw new Error('missing gate');
          expect(calls).toHaveLength(2);
          work.resume(row, lastSequenceNumber, {
            kind: 'human',
            gate: gate.gateId,
            reviewedGate: gate,
            decision: approvalDecision(),
          });
          await vi.waitFor(() => expect(work.active).toBeUndefined(), { timeout: 4000 });
          expect(work.inspect(row).detail?.outputJson).toContain('Private Home report');
          expect(calls).toHaveLength(3);
          expect(JSON.stringify(calls[2]?.messages)).not.toContain('Private Home answer');
          await work.finish(row, 'delivered');
          expect(work.pending()).toHaveLength(0);
          await chat.processLine('How are you?');
          expect(calls).toHaveLength(4);
          expect(JSON.stringify(calls[3]?.messages)).not.toContain('Private Home');
          expect(JSON.stringify(chat.store.getSnapshot().state.transcript)).not.toContain(
            'Private Home',
          );
        }
        expect(existsSync(join(cwd, '.relavium'))).toBe(false);
      } finally {
        signalHandlers[0]?.(15);
        await running;
      }
      if (!restored) {
        client.sqlite.close();
        client = createClient(path);
        runMigrations(client.db);
      }
    }
  }, 30000);

  it('returns real independent text perspectives from an Auto Home chat to the parent report', async () => {
    const configPath = join(testHomeDir, 'config.toml');
    writeFileSync(
      configPath,
      `[preferences]\ndefault_model = "claude-haiku-5-5"\ndefault_provider = "anthropic"\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "auto"\n`,
      { mode: 0o600 },
    );
    const requests: LlmRequest[] = [];
    const chunks: StreamChunk[] = [
      { type: 'tool_call_start', id: 'p', name: 'text_perspectives' },
      {
        type: 'tool_call_delta',
        id: 'p',
        argsJsonDelta: JSON.stringify({ perspectives: ['summary', 'requirements'] }),
      },
      { type: 'tool_call_end', id: 'p' },
      stop('tool_use'),
    ];
    const provider: LlmProvider = {
      ...scriptedProvider(
        [textTurn('Hello.'), chunks, textTurn('Combined assessment.')],
        'anthropic',
        (request) => requests.push(request),
      ),
      generate: (request) => {
        requests.push(request);
        return Promise.resolve({
          content: [{ type: 'text', text: `Independent assessment ${requests.length}` }],
          stopReason: 'stop',
          usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
        });
      },
    };
    const pinned = createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'test-key' });
    const providers: ProviderResolver = {
      ...pinned,
      ...offlineResolution((id) => (id === 'anthropic' ? provider : undefined)),
    };
    let captured: RootAppProps | undefined;
    const { deps, signalHandlers } = makeDeps((props) => (captured = props), {
      global: { ...global, configPath },
      providers,
    });
    const running = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('missing Home');
    try {
      type(props, 'hello');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(
        () => {
          expect(props.controller.getSnapshot().mode).toBe('chat');
          expect(props.controller.getSnapshot().submitBusy).toBe(false);
        },
        { timeout: WAIT_MS },
      );
      const chat = props.controller.getSnapshot().session;
      if (chat === undefined) throw new Error('missing Home chat');
      expect(chat.store.getSnapshot().mode).toBe('auto');
      const input = 'Review this community garden plan: volunteers will water plants on weekends.';
      type(props, input);
      props.controller.handleKey('', ENTER);
      await vi.waitFor(
        () => {
          expect(props.controller.getSnapshot().submitBusy).toBe(false);
          expect(JSON.stringify(chat.store.getSnapshot().state.transcript)).toContain(
            'Combined assessment.',
          );
        },
        { timeout: WAIT_MS },
      );
      expect(requests).toHaveLength(5);
      expect(requests[1]?.tools?.map(({ name }) => name)).toContain('text_perspectives');
      expect(requests[2]?.messages).toEqual([
        {
          role: 'user',
          content: [
            { type: 'text', text: JSON.stringify({ perspective: 'summary', text: input }) },
          ],
        },
      ]);
      expect(requests[3]?.messages).toEqual([
        {
          role: 'user',
          content: [
            { type: 'text', text: JSON.stringify({ perspective: 'requirements', text: input }) },
          ],
        },
      ]);
      expect(requests[2]?.tools ?? []).toEqual([]);
      expect(JSON.stringify(requests[4]?.messages)).toContain('Independent assessment 3');
      const transcript = JSON.stringify(chat.store.getSnapshot().state.transcript);
      expect(transcript).toContain('Perspective 2/2');
      expect(transcript).toContain('current text only');
      expect(findProjectConfigDir(cwd, testHomeDir)).toBeUndefined();
    } finally {
      signalHandlers[0]?.(15);
      await running;
    }
  });

  it('ADR-0145 §7: the chat the Home hosts prints its own commands in /help and in the unknown-slash hint, the rows its palette shows', async () => {
    // Wired through the REAL `startChat`: the line handler is built with the `home-chat` surface only where the Home's chat is built, and a
    // handler built with the default would print a stand-alone chat's list (`/exit` reading "End this chat and return to the shell.", no `/resume`).
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p));
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    type(props, 'hello');
    props.controller.handleKey('', ENTER); // submit ⇒ startChat ⇒ the real createChatLineHandler
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('chat'), {
      timeout: WAIT_MS,
    });
    await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
      timeout: WAIT_MS,
    });
    const notices = (): string[] =>
      (props.controller.getSnapshot().session?.store.getSnapshot().state.transcript ?? []).flatMap(
        (entry) => (entry.role === 'notice' ? [entry.text] : []),
      );

    props.controller.handleKey('/', {}); // the chat's palette opens: its rows are what `/help` must list
    const palette = props.controller.getSnapshot().palette;
    const rows = (palette?.list.rows ?? []).map(
      (row) => `  /${row.command.name}  ${row.description}`,
    );
    expect(rows.length, 'the palette lists the chat’s commands').toBeGreaterThan(10);
    props.controller.handleKey('', { escape: true });

    // ADR-0148 §10: `/help` in a chat is a popup (the plain chat prints the text, `chat.test.ts`), and it lists the rows of the chat's own
    // palette, in its order and in the words of this surface.
    props.controller.handlePaste('/help');
    props.controller.handleKey('', ENTER);
    const help = await openedReport(props, 'help');
    const commandLines = help
      .split('\n')
      .slice(help.split('\n').indexOf('Commands') + 1, help.split('\n').indexOf('Elsewhere'))
      .filter((line) => line.startsWith('  /'));
    expect(
      commandLines.map((line) => line.trim().split(/\s+/u)[0]),
      'the rows of /help are the rows of the palette, in its order',
    ).toEqual((palette?.list.rows ?? []).map((row) => `/${row.command.name}`));
    expect(help).toMatch(/\/exit\s+Leave this chat and go back to the Home\./u);
    expect(help).toMatch(/\/resume\s/u);
    expect(help).not.toContain('End this chat and return to the shell.');
    expect(rows.length).toBe(commandLines.length);
    expect(notices().some((text) => text.startsWith('Commands:'))).toBe(false); // nothing in the transcript
    closeReport(props);
    await flush(); // the line is done: the next one is read only when the chat is idle again

    props.controller.handlePaste('/nosuchword');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(
      () => expect(notices().includes('Unknown command. Type / for commands.')).toBe(true),
      {
        timeout: WAIT_MS,
      },
    );
    expect(notices().join(' ')).not.toContain('/nosuchword');

    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await flush();
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('ADR-0137 §3 as a popup (MVP-11 unit 8): a bare `relavium permissions` opens the overview and read-only repository report with no chat behind it, and ends the run when it is closed', async () => {
    // The wired-but-dead field again: a Home built without the port would answer "not available" and every controller test would
    // still pass. This drives the REAL `driveHome` with `openPermissions` and reads what it built.
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p));
    const drivePromise = driveHome({ ...deps, openPermissions: true });
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');
    const popups = props.popups;
    if (popups === undefined) throw new Error('the Home was rendered without a popup host');
    await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('permissions'), {
      timeout: WAIT_MS,
    });
    // The popup is the Home's own (from the Home, no session behind it): a read-only report that reads no store, with no "This session"
    // section (there is no session) and the note that nothing is approved outside a chat.
    expect(props.controller.getSnapshot().mode).toBe('home');
    expect(props.controller.getSnapshot().session, 'no chat behind it').toBeUndefined();
    expect(popups.getSnapshot().frame?.spec.origin).toBe('home');
    const { content, back } = await permissionReport(props, 'repository');
    const text = content.lines.join('\n');
    expect(text).toContain('Nothing is approved here. Commands are approved in a chat.');
    expect(text).not.toContain('This session');
    await back();
    // Closing the overview ends this invocation.
    popups.input('', { escape: true });
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('ADR-0137 §3 as a popup: an ordinary Home opens no popup of its own, and the typed command opens the project list without ending the Home', async () => {
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p));
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');
    const popups = props.popups;
    if (popups === undefined) throw new Error('the Home was rendered without a popup host');
    expect(popups.getSnapshot().open).toBe(false);
    props.controller.handleKey('/', {});
    for (const ch of 'permissions') props.controller.handleKey(ch, {});
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('permissions'), {
      timeout: WAIT_MS,
    });
    expect(popups.getSnapshot().frame?.spec.origin).toBe('home');
    popups.input('', { escape: true });
    expect(popups.getSnapshot().open).toBe(false);
    expect(props.controller.getSnapshot().mode).toBe('home');
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('ADR-0148 §10 as amended (MVP-11 unit 8): `/help` on the bare Home is a popup of the Home’s keys and commands, and its `[c] copy` rides the Home’s one clipboard', async () => {
    // The wired-but-dead field once more: a Home that handed the popup no clipboard would still open and draw it, and `[c]` would write nowhere.
    let captured: RootAppProps | undefined;
    const { deps, writeControl } = makeDeps((p) => (captured = p));
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');
    const popups = props.popups;
    if (popups === undefined) throw new Error('the Home was rendered without a popup host');
    props.controller.handlePaste('/help');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('help'), {
      timeout: WAIT_MS,
    });
    expect(popups.getSnapshot().frame?.spec.origin).toBe('home');
    popups.bindVisibility(() => true);
    popups.bindPageRows(() => 17);
    popups.bindInnerWidth(() => 66);
    popups.shown(popups.getSnapshot());
    await new Promise<void>((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 100));
    popups.input('c', {});
    await vi.waitFor(() => expect(writeControl).toHaveBeenCalled(), { timeout: WAIT_MS });
    const written = String(writeControl.mock.calls.at(-1)?.[0]);
    const decoded = Buffer.from(
      written.replace(/^.*52;c;/su, '').replace(/[^A-Za-z0-9+/=].*$/su, ''),
      'base64',
    ).toString('utf8');
    expect(decoded, 'what was copied is the popup’s own text').toContain('Commands');
    expect(popups.getSnapshot().open, 'copying leaves the popup open').toBe(true);
    popups.input('', { escape: true });
    expect(popups.getSnapshot().open).toBe(false);
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  describe('ADR-0148 §10 as amended (MVP-11 unit 8): the bare Home’s `/workflows` is a popup over the project’s own catalog and pins', () => {
    const WORKFLOW = (id: string): string => `schema_version: '1.0'
workflow:
  id: ${id}
  nodes:
    - { id: start, type: input }
    - { id: out, type: output }
  edges:
    - { from: start, to: out }
`;
    /** A project with two workflows, `beta` pinned in the Home's own `history.db`. */
    function project(): void {
      mkdirSync(join(cwd, '.relavium', 'workflows'), { recursive: true });
      writeFileSync(join(cwd, '.relavium', 'workflows', 'alpha.relavium.yaml'), WORKFLOW('alpha'));
      writeFileSync(join(cwd, '.relavium', 'workflows', 'beta.relavium.yaml'), WORKFLOW('beta'));
      createRunPinStore(client.db).pinItem({
        kind: 'workflow',
        projectRoot: projectStateRoot(cwd, findProjectConfigDir(cwd, testHomeDir)),
        ref: 'beta',
        at: 1,
      });
    }
    /** A whole key as the host's `useInput` hands it to the prompt channel. */
    const channelKey = (over: Partial<Key>): Key => ({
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
      ...over,
    });
    const typeLine = (props: RootAppProps, line: string): void => {
      props.controller.handlePaste(line);
      props.controller.handleKey('', ENTER);
    };
    /** The popup host of a Home that was rendered with one. */
    const hostOf = (props: RootAppProps): PopupHost => {
      if (props.popups === undefined) throw new Error('the Home was rendered without a popup host');
      return props.popups;
    };
    /** What the popup shows on the step it is on. */
    const contentOf = (popups: PopupHost) => {
      const frame = popups.getSnapshot().frame;
      return frame?.steps[frame.stepIndex]?.content;
    };
    /** The catalogue's own rows (not its heading), as the popup lists them. */
    const catalogueRows = (popups: PopupHost) => {
      const content = contentOf(popups);
      return content?.kind === 'list'
        ? content.rows.filter((row) => row.id.startsWith('wf:') || row.id.startsWith('pin:'))
        : [];
    };
    /**
     * The popup is open on the Home's host and its rows are on it. No Home root is mounted, so nothing measures the frame as the popup slot does:
     * the test is the slot and says the frame is on screen, then waits out the opening guard's settle (real time), as `/models` does.
     */
    async function openCatalogue(props: RootAppProps): Promise<PopupHost> {
      const popups = hostOf(props);
      typeLine(props, '/workflows');
      await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('workflows'), {
        timeout: WAIT_MS,
      });
      popups.bindVisibility(() => true);
      popups.bindPageRows(() => 17);
      popups.bindInnerWidth(() => 66);
      popups.shown(popups.getSnapshot());
      await vi.waitFor(() => expect(catalogueRows(popups).length).toBeGreaterThan(0), {
        timeout: WAIT_MS,
      });
      await new Promise<void>((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 100));
      return popups;
    }
    /** `Enter` on the highlighted row, then the detail's read has landed and the step's own quiet time has passed. */
    async function intoDetail(popups: PopupHost): Promise<void> {
      popups.input('', { return: true });
      await vi.waitFor(() => expect(popups.getSnapshot().frame?.stepIndex).toBe(1), {
        timeout: WAIT_MS,
      });
      await vi.waitFor(
        () => {
          const content = contentOf(popups);
          expect(
            content?.kind === 'list' && content.rows.some((row) => row.label.startsWith('File')),
          ).toBe(true);
        },
        { timeout: WAIT_MS },
      );
      await new Promise<void>((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 100));
    }
    const leaveHome = async (props: RootAppProps, drivePromise: Promise<unknown>) => {
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C);
      expect(await drivePromise).toBe(EXIT_CODES.success);
    };

    it('lists the catalog the Home’s `/run` offers with the pins the Home’s database holds, pinned first, and starts no chat', async () => {
      project();
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const popups = await openCatalogue(props);
      expect(popups.getSnapshot().frame?.spec.origin).toBe('home');
      expect(catalogueRows(popups).map((row) => [row.label.trim(), row.tail?.after])).toEqual([
        ['beta', 'pinned'],
        ['alpha', undefined],
      ]);
      expect(props.controller.getSnapshot().session, 'no chat began').toBeUndefined();
      popups.input('', { escape: true });
      expect(popups.getSnapshot().open, 'Esc closes the popup to the Home').toBe(false);
      expect(props.controller.getSnapshot().mode).toBe('home');
      await leaveHome(props, drivePromise);
    });

    it('lists a workflow pinned under ANOTHER project as an `other project` row, and no run pin: the Home hands the popup every workflow pin, not only this project’s', async () => {
      // The wired-but-dead field once more: a Home built without the all-pins read would list this project's pins alone, and every popup test
      // (which scripts the read) would still pass.
      project();
      const otherRoot = mkdtempSync(join(tmpdir(), 'relavium-other-project-'));
      try {
        createRunPinStore(client.db).pinItem({
          kind: 'workflow',
          projectRoot: otherRoot,
          ref: 'elsewhere',
          at: 2,
        });
        // A run pin holds a slot of the store's cap too, and the popup lists none of it: a read that fed it every pin unfiltered would list it.
        createRunPinStore(client.db).pinItem({
          kind: 'run',
          projectRoot: '',
          ref: 'a1b2c3d4-0000-4000-8000-000000000001',
          at: 3,
        });
        let captured: RootAppProps | undefined;
        const { deps } = makeDeps((p) => (captured = p));
        const drivePromise = driveHome(deps);
        const props = captured;
        if (props === undefined) throw new Error('the injected render was never invoked');
        const popups = await openCatalogue(props);
        expect(
          catalogueRows(popups).map((row) => [row.label.trim(), row.tail?.words.trim()]),
        ).toEqual([
          ['beta', 'no run yet'],
          ['elsewhere', 'other project'],
          ['alpha', undefined],
        ]);
        popups.input('', { escape: true });
        await leaveHome(props, drivePromise);
      } finally {
        rmSync(otherRoot, { recursive: true, force: true });
      }
    });

    it('names the root of a pin of another project from ~ when it lies under the operator’s home: the Home gives the popup its directory and its home (ADR-0145 §8)', async () => {
      // The wired-but-dead field again: the model shortens only when it is handed the roots, so a Home that forgot to hand them would
      // list the absolute path and every model test would still pass.
      project();
      const otherRoot = join(testHomeDir, 'elsewhere-project');
      createRunPinStore(client.db).pinItem({
        kind: 'workflow',
        projectRoot: otherRoot,
        ref: 'elsewhere',
        at: 2,
      });
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const popups = await openCatalogue(props);
      const row = catalogueRows(popups).find((candidate) => candidate.label.trim() === 'elsewhere');
      expect(row?.effect).toContain(`~${sep}elsewhere-project`);
      expect(row?.effect).not.toContain(testHomeDir);
      popups.input('', { escape: true });
      await leaveHome(props, drivePromise);
    });

    it('a detail lists the last runs of THIS directory for that workflow, newest first, and none of another project’s: the Home reads them through its own database and root', async () => {
      // The wired-but-dead field once more: the popup's `lastRuns` is a closure of `driveHome`, and a Home that read every project's runs (or
      // none) would pass every popup test, which scripts the read.
      project();
      const mine = await seedRun(client.db, {
        slug: 'alpha',
        runId: '0a1b2c3d-0000-4000-8000-0000000000a1',
        state: 'completed',
        atMs: 1_750_000_000_000 - 120_000,
      });
      const foreign = await seedRun(client.db, {
        slug: 'alpha',
        runId: '0a1b2c3d-0000-4000-8000-0000000000a2',
        state: 'failed',
        atMs: 1_750_000_000_000 - 60_000,
      });
      const set = client.sqlite.prepare('UPDATE runs SET project_root = ? WHERE id = ?');
      set.run(realpathSync.native(cwd), mine);
      set.run(join(testHomeDir, 'other-app'), foreign);
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const popups = await openCatalogue(props);
      popups.input('', { downArrow: true }); // `alpha`, after the pinned `beta`
      await intoDetail(popups);
      const content = contentOf(popups);
      const runs =
        content?.kind === 'list' ? content.rows.filter((row) => row.id.startsWith('run:')) : [];
      expect(runs.map((row) => row.detail)).toEqual([mine.slice(0, 8)]);
      expect(runs.map((row) => row.statusWord)).toEqual(['done']);
      popups.input('', { escape: true });
      popups.input('', { escape: true });
      await leaveHome(props, drivePromise);
    });

    it('a detail lists only the runs of THAT workflow, the newest three, though the directory holds other workflows’ runs and older ones', async () => {
      project();
      const root = realpathSync.native(cwd);
      const set = client.sqlite.prepare('UPDATE runs SET project_root = ? WHERE id = ?');
      const alpha: string[] = [];
      for (let n = 1; n <= 4; n += 1) {
        const id = `0a1b2c3d-0000-4000-8000-0000000000b${String(n)}`;
        alpha.push(
          await seedRun(client.db, {
            slug: 'alpha',
            runId: id,
            state: 'completed',
            atMs: 1_750_000_000_000 - (10 - n) * 60_000,
          }),
        );
      }
      const beta = await seedRun(client.db, {
        slug: 'beta',
        runId: '0a1b2c3d-0000-4000-8000-0000000000c1',
        state: 'failed',
        atMs: 1_750_000_000_000 - 1_000,
      });
      for (const id of [...alpha, beta]) set.run(root, id);
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const popups = await openCatalogue(props);
      popups.input('', { downArrow: true }); // `alpha`, after the pinned `beta`
      await intoDetail(popups);
      const content = contentOf(popups);
      const runs =
        content?.kind === 'list' ? content.rows.filter((row) => row.id.startsWith('run:')) : [];
      expect(
        runs.map((row) => row.detail),
        'only alpha’s, newest first, three of the four',
      ).toEqual(
        alpha
          .slice(1)
          .reverse()
          .map((id) => id.slice(0, 8)),
      );
      expect(runs.map((row) => row.statusWord)).toEqual(['done', 'done', 'done']);
      popups.input('', { escape: true });
      popups.input('', { escape: true });
      await leaveHome(props, drivePromise);
    });

    it('a workflow whose last runs are older than the 200 newest runs of the project still lists them: the detail resolves the workflow itself, not a page of everyone’s runs (review round 1, P-1)', async () => {
      // The probe of the review: ONE `alpha` run and 205 newer runs of another workflow. A read that scans the project's newest page for the slug
      // finds none, and the detail says "No run of this workflow" under a catalogue row that says `✓ done`.
      project();
      const root = realpathSync.native(cwd);
      const old = await seedRun(client.db, {
        slug: 'alpha',
        runId: '0a1b2c3d-0000-4000-8000-0000000000d0',
        state: 'completed',
        atMs: 1_750_000_000_000 - 500_000_000,
      });
      for (let n = 0; n < 205; n += 1) {
        await seedRun(client.db, {
          slug: 'beta',
          runId: `0a1b2c3d-0000-4000-8000-${String(1000 + n).padStart(12, '0')}`,
          state: 'completed',
          atMs: 1_750_000_000_000 - 100_000_000 + n * 1_000,
        });
      }
      client.sqlite.prepare('UPDATE runs SET project_root = ?').run(root);
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const popups = await openCatalogue(props);
      const row = catalogueRows(popups).find((candidate) => candidate.label.trim() === 'alpha');
      expect(row?.tail?.words, 'the catalogue row has a last run').toContain('done');
      popups.input('', { downArrow: true }); // `alpha`, after the pinned `beta`
      await intoDetail(popups);
      const content = contentOf(popups);
      const runs =
        content?.kind === 'list' ? content.rows.filter((entry) => entry.id.startsWith('run:')) : [];
      expect(runs.map((entry) => entry.detail)).toEqual([old.slice(0, 8)]);
      popups.input('', { escape: true });
      popups.input('', { escape: true });
      await leaveHome(props, drivePromise);
    }, 60_000);

    it('[x] on a detail opens the export confirmation over the real prepare, naming the destination in this directory; a No writes nothing and the popup comes back on the workflow', async () => {
      project();
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const prompt = props.nativePrompt;
      if (prompt === undefined) throw new Error('the Home has no native prompt channel');
      const popups = await openCatalogue(props);
      await intoDetail(popups); // the highlight starts on `beta`, the pinned row
      popups.input('x', {});
      await vi.waitFor(() => expect(prompt.getSnapshot().kind).toBe('chord'), { timeout: WAIT_MS });
      const card = prompt.getSnapshot();
      expect(card.message).toBe("Write workflow 'beta' to a file in this directory?");
      expect(card.details[0]).toBe('destination beta.relavium.yaml');
      // a popup stacked on the catalogue: `Export`, its Review step; a No is one notification on the Home's channel
      expect(card.popup?.title).toBe('Export');
      prompt.input('n', channelKey({ ctrl: true }));
      await vi.waitFor(
        () => expect(props.notifications?.getSnapshot().current?.text).toBe('Nothing was written.'),
        { timeout: WAIT_MS },
      );
      // the catalogue comes back on the workflow the export was asked from
      await vi.waitFor(
        () => {
          expect(popups.getSnapshot().frame?.spec.id).toBe('workflows');
          expect(popups.getSnapshot().frame?.stepIndex).toBe(1);
        },
        { timeout: WAIT_MS },
      );
      expect(() => readFileSync(join(cwd, 'beta.relavium.yaml'), 'utf8')).toThrow();
      expect(props.controller.getSnapshot().notice).toBeUndefined();
      popups.input('', { escape: true });
      popups.input('', { escape: true });
      expect(popups.getSnapshot().open, 'Esc, Esc closes to the Home').toBe(false);
      await leaveHome(props, drivePromise);
    });

    it.each(['Esc', 'Ctrl+N', 'Ctrl+C'])(
      '[s] from /workflows with invalid files follows the sample return contract for %s',
      async (key) => {
        const directory = join(cwd, '.relavium', 'workflows');
        mkdirSync(directory, { recursive: true });
        const invalid = (slug: string) =>
          writeFileSync(join(directory, slug + '.relavium.yaml'), 'workflow: [');
        invalid('alpha');
        invalid('beta');
        let captured: RootAppProps | undefined;
        const { deps } = makeDeps((p) => (captured = p));
        const drivePromise = driveHome(deps);
        const props = captured;
        if (!props?.nativePrompt) throw new Error('the Home has no native prompt channel');
        const prompt = props.nativePrompt;
        const popups = await openCatalogue(props);
        const highlighted = () => {
          const frame = popups.getSnapshot().frame;
          if (!frame) return;
          const { state } = currentStep(frame);
          return visibleRows(state)[state.selected]?.label.trim();
        };
        popups.input('', { downArrow: true });
        expect(highlighted()).toBe('beta');
        popups.input('s', {});
        await vi.waitFor(() => expect(prompt.getSnapshot().kind).toBe('chord'), {
          timeout: WAIT_MS,
        });
        const card = prompt.getSnapshot();
        prompt.shown(card);
        // A fresh read must follow beta even if its catalogue index has changed.
        invalid('aardvark');
        await new Promise<void>((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 100));
        if (key === 'Esc') prompt.input('', channelKey({ escape: true }));
        else prompt.input(key === 'Ctrl+C' ? 'c' : 'n', channelKey({ ctrl: true }));
        await vi.waitFor(
          () => expect(props.controller.getSnapshot().nativeActionBusy).toBe(false),
          { timeout: WAIT_MS },
        );
        if (key === 'Ctrl+C') expect(popups.getSnapshot().open).toBe(false);
        else {
          await vi.waitFor(() => expect(catalogueRows(popups)).toHaveLength(3), {
            timeout: WAIT_MS,
          });
          expect(highlighted()).toBe('beta');
          popups.input('', { escape: true });
        }
        expect(card.popup?.origin).toBe('workflows');
        await leaveHome(props, drivePromise);
      },
    );

    it('[r] on the catalogue opens the `/run` popup at that workflow, skipping the picker: its first card is the confirmation, and Ctrl+C leaves the whole stack with nothing started', async () => {
      project();
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const prompt = props.nativePrompt;
      if (prompt === undefined) throw new Error('the Home has no native prompt channel');
      const popups = await openCatalogue(props);
      popups.input('', { downArrow: true }); // `alpha`
      popups.input('r', {});
      await vi.waitFor(() => expect(prompt.getSnapshot().message).toContain('Run alpha'), {
        timeout: WAIT_MS,
      });
      // The confirmation is the `/run` popup's chord step (ADR-0148 §3): `Ctrl+Y` starts, `Ctrl+N` cancels.
      expect(prompt.getSnapshot().kind).toBe('chord');
      expect(prompt.getSnapshot().options.map((option) => option.label)).toEqual([
        'Start it',
        'Cancel',
      ]);
      expect(prompt.getSnapshot().popup).toMatchObject({ title: '/run', origin: 'workflows' });
      prompt.input('c', channelKey({ ctrl: true }));
      await vi.waitFor(
        () => expect(props.notifications?.getSnapshot().current?.text).toBe('Run cancelled.'),
        { timeout: WAIT_MS },
      );
      expect(popups.getSnapshot().open, 'Ctrl+C closes the whole stack').toBe(false);
      expect(props.controller.getSnapshot().mode).toBe('home');
      expect(props.controller.getSnapshot().session, 'nothing was started').toBeUndefined();
      await leaveHome(props, drivePromise);
    });

    it('[r] refuses a workflow whose file moved since the popup was read, through the Home’s own wiring: the row’s catalog path reaches the launch, and no prompt opens', async () => {
      // The wired-but-dead field once more: a Home that passed the slug alone (`launchRun: (slug) => runLaunch.open(slug)`) would find the
      // slug in its new file and open the form for it, and every controller test (which scripts the launch) would still pass.
      project();
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const prompt = props.nativePrompt;
      if (prompt === undefined) throw new Error('the Home has no native prompt channel');
      const popups = await openCatalogue(props);
      // The popup has read `alpha` from `alpha.relavium.yaml`; the same workflow id is now declared by a file of another name.
      const workflows = join(cwd, '.relavium', 'workflows');
      renameSync(
        join(workflows, 'alpha.relavium.yaml'),
        join(workflows, 'alpha-moved.relavium.yaml'),
      );
      popups.input('', { downArrow: true }); // `alpha`
      popups.input('r', {});
      await vi.waitFor(
        () =>
          expect(props.notifications?.getSnapshot().current?.text).toBe(
            // The popup comes back for it, so the notification is read beside its way back (54 columns): the short words (the whole sentence names
            // the file it is in now, `launchMoved`).
            'Not started: alpha moved. Open the list again.',
          ),
        { timeout: WAIT_MS },
      );
      expect(prompt.getSnapshot().active, 'no prompt was opened for the moved file').toBe(false);
      expect(props.controller.getSnapshot().session, 'nothing was started').toBeUndefined();
      // The popup comes back on the workflow `r` was asked for (its detail), and `Esc` steps back out of it, to the Home.
      await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('workflows'), {
        timeout: WAIT_MS,
      });
      for (let presses = 0; presses < 3 && popups.getSnapshot().open; presses += 1)
        popups.input('', { escape: true });
      expect(popups.getSnapshot().open, 'Esc leaves to the Home').toBe(false);
      await leaveHome(props, drivePromise);
    });
  });

  describe('ADR-0140 §9: the bare Home’s `/import` and `/pricing` are wired to the Home’s own project, database and catalog', () => {
    const WORKFLOW = `schema_version: '1.0'
workflow:
  id: shared
  nodes:
    - { id: start, type: input }
    - { id: out, type: output }
  edges:
    - { from: start, to: out }
`;
    /** A whole key as the host's `useInput` hands it to the prompt channel. */
    const nativeKey = (over: Partial<typeof NATIVE_RETURN>): typeof NATIVE_RETURN => ({
      ...NATIVE_RETURN,
      return: false,
      ...over,
    });
    const typeLine = (props: RootAppProps, line: string): void => {
      props.controller.handlePaste(line);
      props.controller.handleKey('', ENTER);
    };
    /** The Home, mounted, with its native prompt channel. */
    function openHome() {
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const prompt = props.nativePrompt;
      if (prompt === undefined) throw new Error('the Home has no native prompt channel');
      return { props, prompt, drivePromise };
    }
    const leave = async (props: RootAppProps, drivePromise: Promise<unknown>): Promise<void> => {
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      expect(await drivePromise).toBe(EXIT_CODES.success);
    };
    /**
     * The popup's first frame played as measured and flushed (no renderer is mounted here), and its opening settle waited out for real: a key
     * that answers counts only on a frame that was shown, half a second after it was (ADR-0148 §3, MVP-11 unit 6).
     */
    const shownAndSettled = async (prompt: NonNullable<RootAppProps['nativePrompt']>) => {
      prompt.shown(prompt.getSnapshot());
      await new Promise((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 50));
    };
    /** The one notification the Home's channel shows now. */
    const notified = (props: RootAppProps): string | undefined =>
      props.notifications?.getSnapshot().current?.text;

    it('/import asks for a path, shows the import over the Home’s own project directory, and a No writes nothing', async () => {
      mkdirSync(join(cwd, '.relavium', 'workflows'), { recursive: true });
      mkdirSync(join(cwd, 'incoming'));
      writeFileSync(join(cwd, 'incoming', 'shared.relavium.yaml'), WORKFLOW);
      const { props, prompt, drivePromise } = openHome();
      typeLine(props, '/import');
      await vi.waitFor(() => expect(prompt.getSnapshot().kind).toBe('text'), { timeout: WAIT_MS });
      expect(prompt.getSnapshot().message).toBe(IMPORT_PATH_MESSAGE);
      expect(props.controller.getSnapshot().nativeActionBusy, 'the keyboard is the card’s').toBe(
        true,
      );
      expect(prompt.getSnapshot().popup?.title).toBe('/import');
      await shownAndSettled(prompt);
      prompt.paste('incoming/shared.relavium.yaml');
      prompt.input('', nativeKey({ return: true }));
      await vi.waitFor(() => expect(prompt.getSnapshot().kind).toBe('chord'), { timeout: WAIT_MS });
      const card = prompt.getSnapshot();
      expect(card.message).toBe("Import workflow 'shared' into this project?");
      expect(card.details[0]).toMatch(/^from\s+incoming\/shared\.relavium\.yaml$/u);
      expect(card.details[1]).toMatch(/^to\s+\.relavium\/workflows\/shared\.relavium\.yaml$/u);
      prompt.input('n', nativeKey({ ctrl: true }));
      // one notification on the Home's channel, never the Home's notice (ADR-0148 §6)
      await vi.waitFor(() => expect(notified(props)).toBe('Nothing was written.'), {
        timeout: WAIT_MS,
      });
      expect(props.controller.getSnapshot().notice).toBeUndefined();
      expect(props.controller.getSnapshot().nativeActionBusy).toBe(false);
      expect(() =>
        readFileSync(join(cwd, '.relavium', 'workflows', 'shared.relavium.yaml'), 'utf8'),
      ).toThrow();
      await leave(props, drivePromise);
    });

    it('/pricing lists the catalog the Home’s `/models` lists and the providers its own database holds, and leaving it records nothing', async () => {
      // A provider registered in the very database the Home opened: the form's provider step lists it, so the port reads that handle.
      createProviderStore(client.db, { uuid: () => randomUUID(), now: () => 1 }).upsert({
        name: 'openai',
        displayName: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
      });
      const { props, prompt, drivePromise } = openHome();
      typeLine(props, '/pricing');
      await vi.waitFor(
        () => expect(prompt.getSnapshot().message).toBe('Model pricing: what do you want to do?'),
        { timeout: WAIT_MS },
      );
      expect(props.controller.getSnapshot().nativeActionBusy, 'the keyboard is the form’s').toBe(
        true,
      );
      expect(prompt.getSnapshot().options[0]?.label, 'the first option is the one chosen').toBe(
        PRICING_ACTION_SET,
      );
      expect(prompt.getSnapshot().popup?.title).toBe('/pricing');
      await shownAndSettled(prompt);
      prompt.input('', nativeKey({ return: true })); // the first option: Set a price
      await vi.waitFor(() => expect(prompt.getSnapshot().message).toBe('Which model?'), {
        timeout: WAIT_MS,
      });
      const options = prompt.getSnapshot().options.map((option) => option.label);
      expect(options.at(-1)).toBe('Another model…');
      expect(
        options.length,
        'the merged catalog the /models picker lists is behind the list: more than the one row for a model it does not show',
      ).toBeGreaterThan(1);
      // In a popup the arrows stop at the ends (ADR-0148 §3): down to the last option, Another model…
      for (let at = 1; at < options.length; at += 1)
        prompt.input('', nativeKey({ downArrow: true }));
      expect(prompt.getSnapshot().selected).toBe(options.length - 1);
      prompt.input('', nativeKey({ return: true }));
      await vi.waitFor(() => expect(prompt.getSnapshot().message).toBe('Model id'), {
        timeout: WAIT_MS,
      });
      prompt.paste('my-own-model');
      prompt.input('', nativeKey({ return: true }));
      await vi.waitFor(
        () => expect(prompt.getSnapshot().message).toBe("Which provider serves 'my-own-model'?"),
        { timeout: WAIT_MS },
      );
      expect(prompt.getSnapshot().options.map((option) => option.label)).toEqual(['OpenAI']); // the display name, not the id
      prompt.input('c', nativeKey({ ctrl: true })); // leaves the form: nothing was recorded
      await vi.waitFor(() => expect(notified(props)).toBe(PRICING_NOT_RECORDED), {
        timeout: WAIT_MS,
      });
      expect(props.controller.getSnapshot().notice).toBeUndefined();
      expect(props.controller.getSnapshot().nativeActionBusy).toBe(false);
      await leave(props, drivePromise);
    });
  });

  describe('ADR-0140 §3: `c` on an agent’s detail starts a chat bound to that agent, through the path `chat --agent` uses', () => {
    /** The agent of the project the detail names; its grant is the file's own. */
    const writeProjectAgent = (extra: readonly string[] = []): string => {
      mkdirSync(join(cwd, '.relavium', 'agents'), { recursive: true });
      const file = join(cwd, '.relavium', 'agents', 'reviewer.agent.yaml');
      writeFileSync(
        file,
        [
          'id: reviewer',
          'name: Code Reviewer',
          'model: claude-sonnet-4-6',
          'provider: anthropic',
          'system_prompt: You review code.',
          'tools:',
          '  - read_file',
          '  - search_files',
          ...extra,
          '',
        ].join('\n'),
      );
      return file;
    };
    const nameOf = (request: LlmRequest | undefined): string[] =>
      (request?.tools ?? []).map((tool) => tool.name).sort();
    const settledChat = async (props: RootAppProps): Promise<void> => {
      await vi.waitFor(
        () => {
          expect(props.controller.getSnapshot().mode).toBe('chat');
          expect(props.controller.getSnapshot().submitBusy).toBe(false);
        },
        { timeout: WAIT_MS },
      );
    };
    /** The Home on the detail of `reviewer`, the build recorded (and, with `wrap`, rewritten) by the test. */
    async function onDetail(
      overrides: Partial<HomeDeps> = {},
      wrap: (options: BuildChatSessionOptions) => BuildChatSessionOptions = (options) => options,
    ) {
      const builds: BuildChatSessionOptions[] = [];
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p), {
        buildSession: async (options) => {
          builds.push(options);
          return buildChatSession(wrap(options));
        },
        ...overrides,
      });
      const running = driveHome(deps);
      await vi.waitFor(() => expect(captured).toBeDefined(), { timeout: WAIT_MS });
      if (captured === undefined) throw new Error('the Home did not mount');
      const props = captured;
      type(props, '/agents');
      props.controller.handleKey('', ENTER);
      const popups = props.popups;
      if (popups === undefined) throw new Error('the Home was rendered without a popup host');
      await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('agents'), {
        timeout: WAIT_MS,
      });
      // No Home root is mounted, so the test is the popup slot: the frame is measured and flushed, and the opening settle is waited out.
      popups.bindVisibility(() => true);
      popups.bindPageRows(() => 17);
      popups.bindInnerWidth(() => 66);
      popups.shown(popups.getSnapshot());
      await vi.waitFor(
        () => expect(popups.getSnapshot().frame?.steps[0]?.content.kind).toBe('list'),
        { timeout: WAIT_MS },
      );
      await new Promise<void>((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 100));
      popups.input('', { return: true }); // the detail of `reviewer`
      await vi.waitFor(() => expect(popups.getSnapshot().frame?.stepIndex).toBe(1), {
        timeout: WAIT_MS,
      });
      await new Promise<void>((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 100));
      const frame = popups.getSnapshot().frame;
      const detail = frame?.steps[1]?.content;
      expect(
        detail?.kind === 'report' ? detail.lines.join('\n') : '',
        'the detail is the one of the agent the list held',
      ).toContain('reviewer');
      return { props, running, builds, popups };
    }
    const leaveHome = async (props: RootAppProps, running: Promise<number>): Promise<void> => {
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      expect(await running).toBe(EXIT_CODES.success);
    };

    it('loads pending Notes when opening an idle chat with instruction files disabled', async () => {
      writeProjectAgent();
      const configPath = join(testHomeDir, 'operator.toml');
      writeFileSync(configPath, '[instructions]\nenabled = false\n');
      const notes = new ChatNotes(testHomeDir, cwd, NOTE_DEFAULTS, false, false);
      notes.ready();
      notes.recordSubmitted({ text: 'Use short decisions in this project.' });
      const proposal = notes.beginTurn().noteProposal;
      expect(proposal?.admit()).toBe(true);
      expect(
        proposal?.propose({
          scope: 'project',
          summary: 'The user prefers short decisions.',
          quote: 'Use short decisions in this project.',
        }),
      ).toBe('inbox');
      const { providers, requests } = capturingResolver([]);
      const { props, running, popups } = await onDetail({
        global: { ...global, configPath },
        providers,
      });
      try {
        popups.input('c', {});
        await settledChat(props);
        await vi.waitFor(() =>
          expect(props.controller.getSnapshot().session?.store.getSnapshot().state.notesInbox).toBe(
            1,
          ),
        );
        expect(requests).toEqual([]);
      } finally {
        props.controller.handlePaste('/exit');
        props.controller.handleKey('', ENTER);
        await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('home'));
        await leaveHome(props, running);
      }
    });

    it('binds that agent and no other: the tools the model is offered are the definition’s own, the file is the one the detail showed, and a `/clear` keeps the agent', async () => {
      const file = writeProjectAgent();
      // The agents list and the build share the Home's working directory (`deps.global.cwd`), which is not the process's: the list's
      // cwd-relative path finds the file only because the build resolves it against the same one.
      expect(process.cwd()).not.toBe(cwd);
      const { providers, requests } = capturingResolver([textTurn('first'), textTurn('second')]);
      const { props, running, builds, popups } = await onDetail({ providers });
      popups.input('c', {});
      await settledChat(props);

      // The build is the ordinary one with the agent the file declares: no reference to re-resolve, and the file named for the consent prompt.
      expect(builds).toHaveLength(1);
      expect(builds[0]?.agent?.id).toBe('reviewer');
      expect(builds[0]?.agentRef, 'nothing re-reads the file by a reference').toBeUndefined();
      expect(builds[0]?.mcpArtifact).toBe(file);
      expect(builds[0]?.consentGate, 'the Home’s consent gate is wired for it').toBeDefined();

      // The grant, observed where it matters: what the model is offered is exactly what the definition declares.
      const first = props.controller.getSnapshot().session;
      if (first === undefined) throw new Error('no chat opened');
      await first.processLine('hello', 'hello');
      expect(nameOf(requests[0])).toEqual(['read_file', 'search_files']);

      // `/clear` carries the agent the session holds: the same grant, no reading of a file again.
      props.controller.handlePaste('/clear');
      props.controller.handleKey('', ENTER);
      confirmClear(props.controller);
      await vi.waitFor(
        () => expect(props.controller.getSnapshot().session?.sessionId).not.toBe(first.sessionId),
        { timeout: WAIT_MS },
      );
      await settledChat(props);
      expect(builds).toHaveLength(2);
      expect(builds[1]?.agent?.id).toBe('reviewer');
      expect(builds[1]?.agentRef).toBeUndefined();
      const second = props.controller.getSnapshot().session;
      if (second === undefined) throw new Error('no chat after /clear');
      await second.processLine('again', 'again');
      expect(nameOf(requests[1])).toEqual(['read_file', 'search_files']);

      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C);
      await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('home'), {
        timeout: WAIT_MS,
      });
      await leaveHome(props, running);
    });

    it('the `/agent` popup of a chat started by `c` names the file the detail showed and marks the tool the Home’s chat does not wire; a `/clear` holds the definition and names no file', async () => {
      writeProjectAgent(['  - read_media']);
      const { providers } = capturingResolver([textTurn('first')]);
      const { props, running, popups } = await onDetail({ providers });
      popups.input('c', {});
      await settledChat(props);

      // The label is the catalog's own, relative to the Home's working directory: never the absolute path the consent prompt names.
      const label = join('.relavium', 'agents', 'reviewer.agent.yaml');
      const view = props.controller.getSnapshot().session?.reports?.agent?.();
      expect(view?.sourceLabel).toBe(label);
      expect(view?.sourceLabel).not.toContain(cwd);
      // The Home's chat can ask, so only the tool wired nowhere is marked.
      expect(view?.toolOffer).toEqual({ unwired: [false, false, true], declared: 3, offered: 2 });
      props.controller.handlePaste('/agent');
      props.controller.handleKey('', ENTER);
      const drawn = await openedReport(props, 'agent');
      expect(drawn).toMatch(/File\s+\.relavium[\\/]agents[\\/]reviewer\.agent\.yaml/u);
      expect(drawn).toMatch(/Tools\s+2 of 3 offered: read_file, search_files,/u);
      expect(drawn).toContain('read_media (not available in this chat)');
      closeReport(props);

      // A `/clear` rebinds the definition the session holds, with no file behind it: the view names none, and still marks the same tool.
      const first = props.controller.getSnapshot().session;
      props.controller.handlePaste('/clear');
      props.controller.handleKey('', ENTER);
      confirmClear(props.controller);
      await vi.waitFor(
        () => expect(props.controller.getSnapshot().session?.sessionId).not.toBe(first?.sessionId),
        { timeout: WAIT_MS },
      );
      await settledChat(props);
      const cleared = props.controller.getSnapshot().session?.reports?.agent?.();
      expect(cleared?.id).toBe('reviewer');
      expect(cleared?.sourceLabel).toBeUndefined();
      expect(cleared?.toolOffer?.unwired).toEqual([false, false, true]);

      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C);
      await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('home'), {
        timeout: WAIT_MS,
      });
      await leaveHome(props, running);
    });

    it('a Home that starts no agent still binds the built-in one: the same call with no reference', async () => {
      writeProjectAgent();
      const { providers, requests } = capturingResolver([textTurn('first')]);
      let captured: RootAppProps | undefined;
      const builds: BuildChatSessionOptions[] = [];
      const { deps } = makeDeps((p) => (captured = p), {
        providers,
        buildSession: (options) => {
          builds.push(options);
          return buildChatSession(options);
        },
      });
      const running = driveHome(deps);
      await vi.waitFor(() => expect(captured).toBeDefined(), { timeout: WAIT_MS });
      if (captured === undefined) throw new Error('the Home did not mount');
      type(captured, 'hello');
      captured.controller.handleKey('', ENTER);
      await settledChat(captured);
      expect(builds[0]?.agent).toBeUndefined();
      expect(builds[0]?.mcpArtifact).toBeUndefined();
      expect(nameOf(requests[0]).length, 'the built-in agent’s own, larger grant').toBeGreaterThan(
        2,
      );
      captured.controller.handleKey('c', CTRL_C);
      captured.controller.handleKey('c', CTRL_C);
      await vi.waitFor(() => expect(captured?.controller.getSnapshot().mode).toBe('home'), {
        timeout: WAIT_MS,
      });
      await leaveHome(captured, running);
    });

    it.each([
      [
        'vanished',
        (file: string) => rmSync(file),
        'The agent could not be started: its file is missing or cannot be read.',
      ],
      [
        'changed so that it no longer parses',
        (file: string) => writeFileSync(file, 'id: [unclosed\n'),
        'The agent could not be started: its definition is not valid.',
      ],
    ])(
      'an agent that %s between the list and `c` starts nothing: the landing says why, and nothing is half-open',
      async (_name, change, sentence) => {
        const file = writeProjectAgent();
        const { props, running, builds, popups } = await onDetail();
        change(file);
        popups.input('c', {});
        await vi.waitFor(() => expect(props.controller.getSnapshot().notice).toBe(sentence), {
          timeout: WAIT_MS,
        });
        const after = props.controller.getSnapshot();
        expect(after.mode).toBe('home');
        expect(after.nativeActionBusy).toBe(false);
        expect(after.session).toBeUndefined();
        expect(after.screen).toBeUndefined();
        expect(builds, 'no session was built').toHaveLength(0);
        expect(createSessionStore(client.db).listSessions({ limit: 10 })).toHaveLength(0);
        await leaveHome(props, running);
      },
    );

    it('a refusal through an OWNED Home is a refusal and not an infrastructure failure: the Home goes on, and leaves cleanly', async () => {
      const f = invocationFixture();
      const file = writeProjectAgent();
      const { props, running, builds, popups } = await onDetail({ invocation: f.invocation });
      rmSync(file);
      popups.input('c', {});
      await vi.waitFor(
        () =>
          expect(props.controller.getSnapshot().notice).toBe(
            'The agent could not be started: its file is missing or cannot be read.',
          ),
        { timeout: WAIT_MS },
      );
      expect(builds).toHaveLength(0);
      expect(f.registry.termination, 'a fixed refusal ends nothing').toBeUndefined();
      expect(props.controller.getSnapshot().mode).toBe('home');
      await leaveHome(props, running);
      expect(f.registry.activeOwners).toBe(0);
    });

    it('an agent edited between the list and `c` to a DIFFERENT, still valid definition starts nothing: the page the person read is no longer the file', async () => {
      const file = writeProjectAgent();
      const { props, running, builds, popups } = await onDetail();
      // The same id and the same file, parsing as an agent: only the tool grant is wider than the page showed.
      writeProjectAgent(['  - write_file', '  - run_command']);
      expect(readFileSync(file, 'utf8')).toContain('run_command');
      popups.input('c', {});
      await vi.waitFor(
        () =>
          expect(props.controller.getSnapshot().notice).toBe(
            'The agent changed since it was listed. Open the list again.',
          ),
        { timeout: WAIT_MS },
      );
      const after = props.controller.getSnapshot();
      expect(after.mode).toBe('home');
      expect(after.nativeActionBusy).toBe(false);
      expect(after.session).toBeUndefined();
      expect(after.screen).toBeUndefined();
      expect(builds, 'nothing was built, so nothing was bound').toHaveLength(0);
      expect(createSessionStore(client.db).listSessions({ limit: 10 })).toHaveLength(0);
      await leaveHome(props, running);
    });

    it('a symlink swapped in for the agent file, to a perfectly good agent outside the project, is refused and nothing is bound', async () => {
      const file = writeProjectAgent();
      const outside = mkdtempSync(join(tmpdir(), 'relavium-agent-outside-'));
      try {
        const target = join(outside, 'reviewer.agent.yaml');
        copyFileSync(file, target); // byte for byte the definition the page showed: only where it lives is wrong
        const { props, running, builds, popups } = await onDetail();
        rmSync(file);
        symlinkSync(target, file);
        popups.input('c', {});
        await vi.waitFor(
          () =>
            expect(props.controller.getSnapshot().notice).toBe(
              'The agent could not be started: its file is missing or cannot be read.',
            ),
          { timeout: WAIT_MS },
        );
        expect(props.controller.getSnapshot().mode).toBe('home');
        expect(props.controller.getSnapshot().session).toBeUndefined();
        expect(builds).toHaveLength(0);
        await leaveHome(props, running);
      } finally {
        rmSync(outside, { recursive: true, force: true });
      }
    });

    it('an agent whose provider has no key starts nothing and says so, before anything is built', async () => {
      writeProjectAgent();
      let keyed = true;
      const resolver = scriptedResolver([textTurn('never')]);
      const { props, running, builds, popups } = await onDetail({
        providers: { ...resolver, hasKey: () => keyed },
      });
      keyed = false;
      popups.input('c', {});
      await vi.waitFor(
        () =>
          expect(props.controller.getSnapshot().notice).toBe(
            'The agent could not be started: its provider has no usable key (see /providers).',
          ),
        { timeout: WAIT_MS },
      );
      expect(props.controller.getSnapshot().mode).toBe('home');
      expect(builds).toHaveLength(0);
      await leaveHome(props, running);
    });

    it('an agent that declares a stdio MCP server goes through the consent every path uses, naming the file, and nothing spawns without it', async () => {
      const file = writeProjectAgent([
        'mcp_servers:',
        '  - id: fs',
        '    transport: stdio',
        `    command: ${JSON.stringify(process.execPath)}`,
      ]);
      // The REAL gate, with a prompt that declines: the card's subject is what the person would have been shown.
      const subjects: ConsentSubject[] = [];
      const gate = createConsentGate({
        io,
        global,
        homeDir: testHomeDir,
        nativeCard: true,
        prompt: (subject) => {
          subjects.push(subject);
          return Promise.resolve(false);
        },
      });
      const startMcpClient = vi.fn(() =>
        Promise.reject(new Error('a declined server must not start')),
      );
      const { props, running, builds, popups } = await onDetail({}, (options) => ({
        ...options,
        consentGate: gate,
        startMcpClient,
      }));
      popups.input('c', {});
      await vi.waitFor(
        () =>
          expect(props.controller.getSnapshot().notice).toBe(
            'The agent could not be started: its session could not be built.',
          ),
        { timeout: WAIT_MS },
      );
      expect(
        builds[0]?.consentGate,
        'the Home wired a gate of its own for the build',
      ).toBeDefined();
      expect(subjects, 'one decision for the one server').toHaveLength(1);
      expect(subjects[0]?.serverId).toBe('fs');
      expect(subjects[0]?.artifact, 'the card names the file the agent was read from').toBe(file);
      expect(startMcpClient, 'a declined server never spawns').not.toHaveBeenCalled();
      expect(props.controller.getSnapshot().mode).toBe('home');
      expect(props.controller.getSnapshot().session).toBeUndefined();
      await leaveHome(props, running);
    });
  });

  describe('ADR-0140 §2, §5: the bare Home’s History tab is the Home’s own database, pins and outbox', () => {
    const historyOf = (props: RootAppProps) => {
      const screen = props.controller.getSnapshot().screen;
      return screen?.kind === 'tab-host' ? screen.host.history : undefined;
    };

    it('lists this project’s finished runs, pins one under its full id into the Home’s database, and opens its detail through the real loader', async () => {
      // The wired-but-dead field once more: a Home built without the History port would say the history cannot be read, and every
      // controller test would still pass. This drives the REAL `driveHome` over a run seeded into the database it was handed.
      const runId = await seedRun(client.db, {
        slug: 'wf',
        runId: '0a1b2c3d-0000-4000-8000-0000000000aa',
        state: 'completed',
        atMs: 1_750_000_000_000 - 60_000,
      });
      // Recorded as a run records its directory: canonical (MVP-11 unit 7, round 2).
      client.sqlite
        .prepare('UPDATE runs SET project_root = ? WHERE id = ?')
        .run(realpathSync.native(cwd), runId);
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      expect(props.controller.openScreen('tab-host', { tab: 'history' })).toBe(true);
      const tab = historyOf(props);
      expect(tab?.phase).toBe('ready');
      expect(tab?.read?.rows.map((entry) => entry.kind === 'run' && entry.row.id)).toEqual([runId]);

      props.controller.handleKey('p', {});
      expect(createRunPinStore(client.db).listPins({ kind: 'run' })).toMatchObject([
        { kind: 'run', projectRoot: '', ref: runId },
      ]);
      expect(historyOf(props)?.read?.pinned).toHaveLength(1);

      props.controller.handleKey('', ENTER);
      await vi.waitFor(() => expect(historyOf(props)?.detail?.phase).toBe('ready'), {
        timeout: WAIT_MS,
      });
      expect(historyOf(props)?.detail?.read?.model.header.runId).toBe(runId);
      expect(historyOf(props)?.detail?.read?.terminalHeld, 'the outbox is empty').toBe(false);
      // The wired-but-dead fields of the detail's `r`: the loader is told the Home's directory (the run was recorded under it, so it reads
      // `here`), and the detail carries the slug the run was recorded under, the key `r` finds its workflow by. Without the directory the
      // detail says nothing of where the run was started and `r` refuses every run; each read of one in isolation would still pass.
      expect(
        historyOf(props)?.detail?.read?.directory,
        'the Home told the loader its directory',
      ).toBe('here');
      expect(historyOf(props)?.detail?.read?.workflowSlug).toBe('wf');

      props.controller.handleKey('', { escape: true }); // back to the list
      props.controller.handleKey('', { escape: true }); // the screen closes
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C);
      expect(await drivePromise).toBe(EXIT_CODES.success);
    });

    it('names the project of a run of another directory from ~ when it lies under the operator’s home: the Home gives the History tab its directory and its home (ADR-0145 §8)', async () => {
      // The wired-but-dead field once more: the rows shorten a root only when they are handed the roots, so a Home that forgot to hand them
      // would draw the absolute path and every row-model test would still pass.
      const runId = await seedRun(client.db, {
        slug: 'wf',
        runId: '0a1b2c3d-0000-4000-8000-0000000000bb',
        state: 'completed',
        atMs: 1_750_000_000_000 - 60_000,
      });
      client.sqlite
        .prepare('UPDATE runs SET project_root = ? WHERE id = ?')
        .run(join(testHomeDir, 'other-app'), runId);
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      expect(props.controller.openScreen('tab-host', { tab: 'history' })).toBe(true);
      props.controller.handleKey('a', {}); // widen the scope to every project
      const row = historyOf(props)?.read?.rows.find(
        (entry) => entry.kind === 'run' && entry.row.id === runId,
      );
      expect(row?.kind === 'run' ? row.row.projectRoot : undefined).toBe(`~${sep}other-app`);

      props.controller.handleKey('', { escape: true });
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C);
      expect(await drivePromise).toBe(EXIT_CODES.success);
    });
  });

  describe('ADR-0140 §2: the bare Home’s Active tab is the Home’s own database, outbox and hosted leg', () => {
    const activeOf = (props: RootAppProps) => {
      const screen = props.controller.getSnapshot().screen;
      return screen?.kind === 'tab-host' ? screen.host.active : undefined;
    };
    const classOf = (props: RootAppProps, runId: string): string | undefined =>
      activeOf(props)?.rows.find((row) => row.runId === runId)?.class;
    /** A terminal event as the outbox holds it: the run is over, and the log has no end for it. */
    const terminalOf = (runId: string): RunEvent => ({
      type: 'run:completed',
      runId,
      sequenceNumber: 9,
      timestamp: '2026-11-23T10:00:00.000Z',
      outputs: {},
      totalTokensUsed: { input: 1, output: 1 },
      totalCostMicrocents: 5,
      durationMs: 10,
    });

    it('lists the hosted leg and a run whose end is held, from the Home’s own outbox, and re-reads when the leg ends: the change token carries the hosted run', async () => {
      // The wired-but-dead fields once more: the reader's `hostedRunId` and `listHeld`, and the token's `hostedRunId`. Each is a closure in
      // `driveHome`, and a Home built without any of them would still pass every controller test, which scripts them.
      const hosted = await seedRun(client.db, {
        slug: 'wf',
        runId: 'hosted-run',
        state: 'running',
        atMs: 1_750_000_000_000 - 5_000,
      });
      const held = await seedRun(client.db, {
        slug: 'wf',
        runId: 'held-run',
        state: 'running',
        atMs: 1_750_000_000_000 - 4_000,
      });
      // Both ends are in the outbox, as a leg that was cut off at its end leaves them; the hosted leg is still `hosted` (precedence).
      mkdirSync(join(testHomeDir, '.relavium'), { recursive: true });
      const outbox = createFileTerminalOutbox(terminalOutboxPath(testHomeDir));
      await outbox.put(terminalOf(hosted));
      await outbox.put(terminalOf(held));

      const f = invocationFixture();
      const run = new RunHost({
        invocation: f.invocation,
        io,
        global,
        db: client.db,
        homeDir: testHomeDir,
      });
      const idle: RunHostSnapshot = { launching: false, active: undefined, last: undefined };
      const executing: RunHostSnapshot = {
        launching: false,
        active: { leg: 'start', runId: hosted, cancelling: false },
        last: undefined,
      };
      let live = true;
      vi.spyOn(run, 'snapshot').mockImplementation(() => (live ? executing : idle));
      vi.spyOn(run, 'cancel').mockImplementation(() => {
        live = false;
        return true;
      });
      vi.spyOn(run, 'close').mockResolvedValue(undefined);
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p), { run });
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      expect(props.controller.openScreen('tab-host', { tab: 'active' })).toBe(true);
      await vi.waitFor(() => expect(activeOf(props)?.phase).toBe('ready'), { timeout: WAIT_MS });
      expect(classOf(props, hosted), 'the leg this Home executes').toBe('hosted');
      // The seeded run records no directory, so it is not this directory's and the tab lists it only under `[a] all` (OD-24 D4).
      expect(classOf(props, held), 'this directory’s runs only, by default').toBeUndefined();
      props.controller.handleKey('a', {});
      expect(classOf(props, held), 'a run whose terminal sits in the Home’s own outbox').toBe(
        'held',
      );

      // The leg ends. Nothing is written to the database, so only the token's hosted run tells the poll that what the tab labels moved: the
      // next tick (the poll's own, on the real clock) reads again, and the run is no longer the leg this Home executes.
      live = false;
      await vi.waitFor(() => expect(classOf(props, hosted)).toBe('held'), { timeout: WAIT_MS });
      expect(classOf(props, held)).toBe('held');

      props.controller.handleKey('', { escape: true });
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C);
      expect(await drivePromise).toBe(EXIT_CODES.success);
    });

    it('names the root of a paused run of another project from ~ when it lies under the operator’s home: the Home gives the Active tab its directory and its home (ADR-0145 §8)', async () => {
      const runId = await seedRun(client.db, {
        slug: 'wf',
        runId: 'else-paused',
        state: 'paused',
        atMs: 1_750_000_000_000 - 5_000,
        gate: { gateId: 'g1', gateType: 'approval' },
      });
      client.sqlite
        .prepare('UPDATE runs SET project_root = ? WHERE id = ?')
        .run(join(testHomeDir, 'other-app'), runId);
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      expect(props.controller.openScreen('tab-host', { tab: 'active' })).toBe(true);
      await vi.waitFor(() => expect(activeOf(props)?.phase).toBe('ready'), { timeout: WAIT_MS });
      // Another project's run is not listed by default (OD-24 D4): `[a] all` lists it, read-only, with its root shortened from ~.
      expect(activeOf(props)?.rows.find((row) => row.runId === runId)).toBeUndefined();
      props.controller.handleKey('a', {});
      expect(activeOf(props)?.rows.find((row) => row.runId === runId)?.projectRoot).toBe(
        `~${sep}other-app`,
      );

      props.controller.handleKey('', { escape: true });
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C);
      expect(await drivePromise).toBe(EXIT_CODES.success);
    });
  });

  describe('ADR-0137 §3 as a popup (MVP-11 unit 8): the bare Home’s `/permissions` includes a read-only repository report', () => {
    const hostOf = (props: RootAppProps): PopupHost => {
      if (props.popups === undefined) throw new Error('the Home was rendered without a popup host');
      return props.popups;
    };

    it('keeps repository entries read-only outside a chat', async () => {
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome({ ...deps, openPermissions: true });
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const popups = hostOf(props);
      await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('permissions'), {
        timeout: WAIT_MS,
      });
      const { content, back } = await permissionReport(props, 'repository');
      const reportIndex = popups.getSnapshot().frame?.stepIndex;
      expect(content.lines.join('\n'), 'the note says where approvals live').toContain(
        'Nothing is approved here. Commands are approved in a chat.',
      );
      popups.input('d', {});
      expect(popups.getSnapshot().frame?.stepIndex, 'a read-only report arms no withdrawal').toBe(
        reportIndex,
      );
      await back();
      popups.input('', { escape: true });
      expect(await drivePromise).toBe(EXIT_CODES.success);
    });

    it('lists the project’s own allowlist, read again from disk every time the popup opens', async () => {
      // The wired-but-dead field once more: a port that listed nothing (or the list it read at startup) would still pass every
      // test that only reads the fixed sentence. The project's `[chat]` allowlist is the one thing this popup exists to show.
      const configFile = join(cwd, '.relavium', 'project.toml');
      mkdirSync(dirname(configFile), { recursive: true });
      writeFileSync(
        configFile,
        '[chat]\nallowed_commands = ["npm test", "npm run lint", "node --version"]\nallowed_command_globs = ["git log *", "make *"]\n',
      );
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p));
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const popups = hostOf(props);
      const shown = (): string => {
        const frame = popups.getSnapshot().frame;
        const content = frame?.steps[frame.stepIndex]?.content;
        return content?.kind === 'report' ? content.lines.join('\n') : '';
      };
      type(props, '/permissions');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('permissions'), {
        timeout: WAIT_MS,
      });
      const first = await permissionReport(props, 'repository');
      expect(shown()).toContain('npm test');
      // The two lists are told apart by their counts (3 and 2 here, so a swap shows); the rows show the commands first.
      expect(shown()).toContain('(3 commands, 2 patterns)');
      await first.back();
      popups.input('', { escape: true });
      expect(popups.getSnapshot().open).toBe(false);

      // Another terminal edits the repository's config while this Home stays open: the next open lists the new entries, not the old.
      writeFileSync(
        configFile,
        '[chat]\nallowed_commands = ["cargo test", "cargo build"]\nallowed_command_globs = ["ls *", "cat *", "pwd *"]\n',
      );
      type(props, '/permissions');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('permissions'), {
        timeout: WAIT_MS,
      });
      const second = await permissionReport(props, 'repository');
      expect(shown()).toContain('cargo test');
      expect(shown()).toContain('(2 commands, 3 patterns)');
      expect(shown()).not.toContain('npm test');
      await second.back();
      popups.input('', { escape: true });
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C);
      expect(await drivePromise).toBe(EXIT_CODES.success);
    });

    it('is not a first run: a bare `relavium permissions` on a Home with no provider key opens no setup over the popup', async () => {
      const keylessResolver: ProviderResolver = {
        resolveProvider: () => undefined,
        keyFor: () => {
          throw new Error('no key');
        },
      };
      const entries = new Map<string, string>();
      const keychain: KeychainStore = {
        get: (account) => entries.get(account) ?? null,
        set: (account, secret) => void entries.set(account, secret),
        delete: (account) => entries.delete(account),
      };
      const capture: { props?: RootAppProps } = {};
      const { deps } = makeDeps(
        (p) => {
          capture.props = p;
        },
        { providers: keylessResolver, keychain },
      );
      // The production setup is the in-Home popup, started when the renderer is ready, unless the embedding turns it off: take that out,
      // so the only thing that can keep it from opening is the Home's own rule that a bare `relavium permissions` is not a first run.
      const { firstRunSetup, ...production } = deps;
      expect(firstRunSetup, 'the harness turns the first run off by default').toBe('off');
      const drivePromise = driveHome({ ...production, openPermissions: true });
      const props = capture.props;
      if (props === undefined) throw new Error('the injected render was never invoked');
      const popups = hostOf(props);
      await vi.waitFor(() => expect(popups.getSnapshot().frame?.spec.id).toBe('permissions'), {
        timeout: WAIT_MS,
      });
      // The opening guard's settle (real time) is waited out, as the other popups of this file do: a setup that was going to open over
      // the popup has had its time to.
      await new Promise<void>((resolve) => setTimeout(resolve, POPUP_SELECT_SETTLE_MS + 100));
      expect(props.nativePrompt?.getSnapshot().active, 'no setup card over the popup').toBe(false);
      expect(popups.getSnapshot().frame?.spec.id, 'the popup is what is shown').toBe('permissions');
      expect(entries.size, 'nothing was stored').toBe(0);
      popups.input('', { escape: true });
      expect(await drivePromise).toBe(EXIT_CODES.success);
    });
  });

  it('ADR-0132: the Home gives a fresh chat AND a /models-reseated chat the question delegate, each bound to its own store', async () => {
    // The Home is always a terminal with a person at it, and its fresh and reseat builders are separate call sites: a missing
    // option or a missing `bind` on either leaves that session unable to ask. Asking through the delegate the session was
    // built with must draw a card on the store the Home put on screen.
    const askRequest: AskUserRequest = {
      questions: [
        {
          header: 'Pick',
          question: 'Which file?',
          multiSelect: false,
          options: [
            { label: 'alpha.ts', description: 'The first file' },
            { label: 'beta.ts', description: 'The second file' },
          ],
        },
      ],
    };
    // The question delegate AND the continue-checkpoint hook come from one option (ADR-0136 §2): both must draw their card on the
    // store the Home put on screen, on the fresh build and on the reseat.
    const drawsACard = async (
      store: ChatStoreController | undefined,
      wired:
        | { askUser?: AskUserDelegate | undefined; checkpoint?: ToolRoundLimitHook | undefined }
        | undefined,
    ): Promise<boolean> => {
      if (store === undefined || wired?.askUser === undefined || wired.checkpoint === undefined)
        return false;
      const questionAbort = new AbortController();
      const asked = wired.askUser(askRequest, questionAbort.signal).catch(() => undefined);
      const questionDrawn = store.getSnapshot().question?.request === askRequest;
      questionAbort.abort();
      await asked;
      const checkpointAbort = new AbortController();
      const held = wired
        .checkpoint({ rounds: 1, interval: 1 }, checkpointAbort.signal)
        .catch(() => undefined);
      const checkpointDrawn = store.getSnapshot().checkpoint?.rounds === 1;
      checkpointAbort.abort();
      await held;
      return questionDrawn && checkpointDrawn;
    };
    let freshAsk:
      | { askUser?: AskUserDelegate | undefined; checkpoint?: ToolRoundLimitHook | undefined }
      | undefined;
    let reseatAsk:
      | { askUser?: AskUserDelegate | undefined; checkpoint?: ToolRoundLimitHook | undefined }
      | undefined;
    // The Home's chats say their notices in the TUI's words (`/models`, `/pricing`), on the fresh build and on the reseat's alike.
    let freshSurface: string | undefined;
    let reseatSurface: string | undefined;
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p), {
      providers: scriptedResolver([textTurn('sonnet reply'), textTurn('opus reply')]),
      buildSession: (options) => {
        freshAsk = { askUser: options.askUser, checkpoint: options.checkpoint };
        freshSurface = options.noticeSurface;
        return buildChatSession(options);
      },
      buildResumedSession: (options) => {
        reseatAsk = { askUser: options.askUser, checkpoint: options.checkpoint };
        reseatSurface = options.noticeSurface;
        return buildResumedChatSession(options);
      },
    });
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');
    type(props, 'first');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(props.controller.getSnapshot().session).toBeDefined(), {
      timeout: WAIT_MS,
    });
    const first = props.controller.getSnapshot().session;
    expect(freshAsk).toBeDefined();
    expect(await drawsACard(first?.store, freshAsk)).toBe(true);

    // The `/models` popup's `This chat` on opus: the Home's reseat.
    await answerModelsPopup(props, 'claude-opus-5-5', { waitMs: WAIT_MS });
    await vi.waitFor(() => expect(props.controller.getSnapshot().session).not.toBe(first), {
      timeout: WAIT_MS,
    });
    expect(reseatAsk).toBeDefined();
    expect(await drawsACard(props.controller.getSnapshot().session?.store, reseatAsk)).toBe(true);
    expect(freshSurface, 'the fresh build of a Home chat').toBe('tui');
    expect(reseatSurface, 'the reseat build of a Home chat').toBe('tui');

    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await flush();
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it.each(['edit', 'restore'] as const)(
    'rejects a pending Home budget %s when the workspace is replaced',
    async (action) => {
      const workspace = join(cwd, 'workspace');
      mkdirSync(workspace);
      mkdirSync(join(cwd, '.relavium'));
      writeFileSync(join(cwd, '.relavium', 'project.toml'), '[chat]\nmax_total_tokens = 15\n');
      const configPath = join(testHomeDir, 'config.toml');
      const original = '[preferences]\nchat_max_total_tokens = 15\n';
      writeFileSync(configPath, original, { mode: 0o600 });
      const factory = vi.spyOn(operatorSettings, 'createOperatorSettingsPort');
      let props: RootAppProps | undefined;
      const { deps } = makeDeps(
        (p) => {
          props = p;
        },
        { global: { ...global, configPath, cwd: workspace } },
      );
      const done = driveHome(deps);
      try {
        await vi.waitFor(() => expect(props).toBeDefined(), { timeout: WAIT_MS });
        expect(props?.controller.getSnapshot().mode).toBe('home');
        const result = factory.mock.results[0];
        if (result?.type !== 'return') throw new Error('Missing Home settings.');
        const operator = result.value;
        expect(operator.load().config.chat.maxTotalTokens).toBe(15);
        if (action === 'restore') await preparePermissionState();
        const pending =
          action === 'edit'
            ? operator.prepare('preferences.chat_max_total_tokens', 30)
            : operator.prepareRestore();
        renameSync(workspace, join(cwd, 'previous'));
        mkdirSync(workspace);
        expect(() => pending.publish()).toThrow();
        expect(readFileSync(configPath, 'utf8')).toBe(original);
        expect(() => operator.load()).toThrow();
      } finally {
        props?.controller.handleKey('c', CTRL_C);
        props?.controller.handleKey('c', CTRL_C);
        if (props) expect(await done).toBe(EXIT_CODES.success);
      }
    },
  );

  it('keeps project limits through a Home model change and clear when the workspace is an alias', async () => {
    const parent = join(cwd, 'policy');
    const alias = join(parent, 'workspace');
    mkdirSync(join(parent, '.relavium'), { recursive: true });
    mkdirSync(join(cwd, 'real'));
    symlinkSync(join(cwd, 'real'), alias, 'junction');
    writeFileSync(
      join(parent, '.relavium', 'project.toml'),
      '[chat]\nmax_total_tokens = 15\ndelegation_child_max_total_tokens = 7\n',
    );
    let captured: RootAppProps | undefined;
    const limits: (number | undefined)[] = [];
    const { deps } = makeDeps(
      (p) => {
        captured = p;
      },
      {
        global: { ...global, cwd: alias },
        providers: scriptedResolver([textTurn('first reply')]),
        buildSession: (opts) => {
          limits.push(opts.chat.delegationChildMaxTotalTokens);
          return buildChatSession(opts);
        },
        buildResumedSession: (opts) => {
          limits.push(opts.chat.delegationChildMaxTotalTokens);
          return buildResumedChatSession(opts);
        },
      },
    );
    const done = driveHome(deps);
    await vi.waitFor(() => expect(captured).toBeDefined(), { timeout: WAIT_MS });
    const props = captured;
    if (!props) throw new Error('Home failed to render');
    const session = () => props.controller.getSnapshot().session;
    type(props, 'first');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(session()?.store.getSnapshot().state.turnCount).toBe(1), {
      timeout: WAIT_MS,
    });
    await answerModelsPopup(props, 'claude-opus-5-5', { waitMs: WAIT_MS });
    await vi.waitFor(
      () => expect(session()?.store.getSnapshot().state.model).toBe('claude-opus-5-5'),
      { timeout: WAIT_MS },
    );
    const budget = session()?.reports?.cost?.checkBudget?.();
    const old = session()?.sessionId;
    props.controller.handlePaste('/clear');
    props.controller.handleKey('', ENTER);
    confirmClear(props.controller);
    await vi.waitFor(() => expect(limits).toHaveLength(3), { timeout: WAIT_MS });
    await vi.waitFor(() => expect(session()?.sessionId).toBeTruthy(), { timeout: WAIT_MS });
    await vi.waitFor(() => expect(session()?.sessionId).not.toBe(old), { timeout: WAIT_MS });
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('home'), {
      timeout: WAIT_MS,
    });
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C);
    expect(await done).toBe(EXIT_CODES.success);
    expect(limits).toEqual([7, 7, 7]);
    expect(budget).toMatchObject({ kind: 'reached', cap: 15 });
  });

  it('in-Home /models reseat: the REAL reseatChat resumes the session under the switched model, carrying the transcript (ADR-0059)', async () => {
    const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
    // The transcript below belongs to a returning user. Do not rely on another chat consuming the first-run hints.
    const configPath = join(testHomeDir, 'config.toml');
    writeFileSync(configPath, '[preferences]\ndefault_mode_hint_shown = true\n');
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    writeFileSync(join(cwd, '.relavium', 'project.toml'), '[defaults]\nmax_tokens_estimate = 17\n');
    const freshEstimates: (number | undefined)[] = [];
    const resumedEstimates: (number | undefined)[] = [];
    // The previous persister writes its terminal row after the model
    // choice. A frozen clock would hide the change to updatedAt.
    let at = 1_750_000_000_000;
    // Exercises the REAL drive-home reseatChat builder (loadFull → swapAgentModel → buildResumedChatSession → seeded
    // store) end-to-end — not the mocked controller-level test — pinning the build-first swap over the same sessionId.
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p), {
      invocation,
      global: { ...global, configPath },
      now: () => ++at,
      openSessionStore,
      providers: scriptedResolver([textTurn('sonnet reply'), textTurn('opus reply')]),
      buildSession: async (options) => {
        await witnessNativeToolProcess(options.nativeProcesses, invocation, options.cwd, 4);
        freshEstimates.push(options.maxTokensEstimate);
        return buildChatSession(options);
      },
      buildResumedSession: async (options) => {
        await witnessNativeToolProcess(
          options.nativeProcesses,
          invocation,
          options.record.context.workingDir,
          5,
        );
        resumedEstimates.push(options.maxTokensEstimate);
        return buildResumedChatSession(options);
      },
    });
    const drivePromise = driveHome(deps);
    await vi.waitFor(() => expect(captured).toBeDefined(), { timeout: WAIT_MS });
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    // Start a chat (bound to the zero-config default, the starter table's Anthropic model since MVP-11 unit 6) + run one turn so the
    // transcript persists.
    type(props, 'first');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(props.controller.getSnapshot().session).toBeDefined(), {
      timeout: WAIT_MS,
    });
    expect(props.controller.getSnapshot().mode).toBe('chat');
    const oldSession = props.controller.getSnapshot().session;
    const sessionId = oldSession?.sessionId ?? '';
    expect(sessionId).not.toBe('');
    const tryWriter = () => claimSessionWriter(globalConfigDir(testHomeDir), sessionId);
    expect(tryWriter).toThrow('open in another Relavium host');
    await vi.waitFor(() => expect(oldSession?.store.getSnapshot().state.turnCount).toBe(1), {
      timeout: WAIT_MS,
    });

    // ADR-0148 §10: `/agent` on the session as it starts shows the sonnet pair (no effort tier). Opened BEFORE the reseat on purpose: a view
    // kept past the swap would be read here first, and the reseated chat would then show this one.
    props.controller.handlePaste('/agent');
    props.controller.handleKey('', ENTER);
    const before = await openedReport(props, 'agent');
    expect(before).toContain(DEFAULT_CHAT_MODEL);
    expect(before).toMatch(/Reasoning effort\s+not set/u);
    closeReport(props);

    // The `/models` popup from the chat palette, filtered to a DIFFERENT available model (opus): its form (opus is reasoning-capable: the
    // ADR-0066 tier, opened on `medium`, and `This chat`), then `Enter` ⇒ the REAL reseatChat.
    // Filter to EXACTLY one model. `'opus'` matched a single row while the shipped table had twelve; the generated
    // catalog carries eighty, and several are Opus — so a substring filter now selects whichever sorts first, and
    // the test would silently be asserting about a different model than it names (ADR-0071 §1).
    const popups = await answerModelsPopup(props, 'claude-opus-5-5', { waitMs: WAIT_MS });
    await vi.waitFor(() => expect(resumedEstimates).toEqual([17]), { timeout: WAIT_MS });
    await vi.waitFor(
      () => {
        expect(props.controller.getSnapshot().session?.store.getSnapshot().state.model).toBe(
          'claude-opus-5-5',
        );
        expect(props.controller.getSnapshot().submitBusy).toBe(false);
      },
      { timeout: WAIT_MS },
    );

    // The session was reseated: a NEW session object, the SAME sessionId, bound to opus, carrying the prior turn.
    const reseated = props.controller.getSnapshot().session;
    expect(reseated).not.toBe(oldSession); // swapped in a new instance
    expect(reseated?.sessionId).toBe(sessionId); // a reseat CONTINUES the same session (unlike /clear's new id)
    expect(reseated?.store.getSnapshot().state.model).toBe('claude-opus-5-5'); // rebound to the picked model
    expect(reseated?.store.getSnapshot().state.turnCount).toBe(1); // the prior turn carried
    expect(tryWriter).toThrow('open in another Relavium host');
    expect(freshEstimates).toEqual([17]);
    expect(resumedEstimates).toEqual([17]);

    // F1 (2.6.C) — the RENDERED conversation carries too, which is what this test's name always claimed and never
    // checked. Before the fix the reseat seeded `transcript: []`, so on the full-screen renderer (whose viewport
    // windows the store's in-memory transcript, with no native scrollback behind it) the whole conversation vanished
    // from the screen. The durable row was always intact; this asserts the VIEW. The switch notice lands LAST, so the
    // user reads the prior conversation with an inline "model changed" marker beneath it.
    const carried = reseated?.store.getSnapshot().state.transcript ?? [];
    const contextNotice = 'Workspace context sent · /cost';
    expect(carried.filter((entry) => entry.text === contextNotice)).toMatchObject([
      { disclosure: { summary: 'Workspace context sent' } },
    ]);
    expect(
      carried.filter((entry) => entry.text !== contextNotice).map((entry) => entry.role),
    ).toEqual(['user', 'assistant', 'notice']);
    expect(carried.some((e) => e.text.includes('sonnet reply'))).toBe(true); // the OLD model's answer survived

    // The MARKER, through the real Home builder — the only place the Home's argument order is pinned. `toContain` on
    // the new model alone would pass a REVERSED marker just as happily.
    const marker = carried.at(-1)?.text ?? '';
    expect(marker).toContain(`${DEFAULT_CHAT_MODEL} -> claude-opus-5-5`);
    expect(marker).toContain('@-attached file contents included'); // ADR-0059's bound disclosure clause
    // The effort sub-step's tier bound onto the reseated agent (ADR-0066) — surfaced in the footer via the store.
    expect(reseated?.store.getSnapshot().reasoningEffort).toBe('medium');
    expect(popups.getSnapshot().open).toBe(false); // the popup closed
    expect(props.controller.getSnapshot().mode).toBe('chat'); // stayed in chat

    // ADR-0148 §10: `/agent` on the RESEATED session shows the pair it runs on now. The real reseat built a new session over the swapped
    // definition, and the popup reads THAT one, not the definition the chat started on (sonnet, no effort tier).
    props.controller.handlePaste('/agent');
    props.controller.handleKey('', ENTER);
    const shown = await openedReport(props, 'agent');
    expect(shown).toContain('claude-opus-5-5');
    expect(shown).toContain('anthropic');
    expect(shown).toMatch(/Reasoning effort\s+medium/u);
    expect(shown).toContain('the built-in chat agent'); // the reseat kept the built-in agent, and the popup knows it
    closeReport(props);

    type(props, 'second');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(reseated?.store.getSnapshot().state.turnCount).toBe(2), {
      timeout: WAIT_MS,
    });

    // The durable row's agent snapshot updates to the switched model after the reseated session ends.
    props.controller.handleKey('c', CTRL_C); // /cancel ⇒ back to Home (the reseated session's terminal writes 'ended')
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('home'), {
      timeout: WAIT_MS,
    });
    tryWriter()();
    const reader = openSessionStore(testHomeDir);
    try {
      const full = reader.store.loadFull(sessionId);
      expect(full?.session.agentSnapshot?.model).toBe('claude-opus-5-5');
      expect(full?.session.agentSnapshot?.reasoning_effort).toBe('medium');
      expect(full?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    } finally {
      reader.close();
    }

    props.controller.handleKey('c', CTRL_C); // Home Ctrl-C ⇒ clean exit
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it.each([
    [false, {}, false, false],
    [true, {}, false, false],
    ['closed-before', {}, false, false],
    ['closed-during', {}, false, false],
    ['error-during', {}, false, false],
    [true, { CI: '' }, true, false],
    [true, { CI: '' }, true, true],
    ['closed-before', { CI: '' }, true, false],
    ['closed-during', { CI: '' }, true, false],
    ['error-during', { CI: '' }, true, false],
    [true, { CONTINUOUS_INTEGRATION: 'true' }, true, false],
    [true, { CONTINUOUS_INTEGRATION: 'true' }, true, true],
    [true, { CI: '' }, true, false, 1],
    [true, { CI: '' }, true, false, 24],
  ] as const)(
    'the REAL Home reseat displays disclosure before sweeping (actual Ink: %s, env=%j, default mount=%s, no-alt=%s, resizeRows=%s)',
    async (mode, env, defaultMount, noAltScreen, resizeRows?: number) => {
      const actualInk = mode !== false;
      let captured: RootAppProps | undefined;
      let buildChecks = 0;
      let size = { cols: 100, rows: 30 };
      let fireResize: (() => void) | undefined;
      const input = new OwnedTtyInput();
      const stdout = new OwnedTtyOutput();
      const stderr = new OwnedTtyOutput();
      let instance: Instance | undefined;
      let finishRenderer: () => void = () => undefined;
      const syntheticExit = new Promise<void>((resolve) => {
        finishRenderer = resolve;
      });
      let firstNoticeRows: number | undefined;
      stdout.onFrame = (frame) => {
        if (frame.includes('external effect') && firstNoticeRows === undefined) {
          firstNoticeRows = client.sqlite.prepare('SELECT * FROM run_effects').all().length;
          if (mode === 'closed-during') stdout.destroy();
          if (mode === 'error-during') stdout.destroy(new Error('SECRET_OUTPUT_FAILURE'));
        }
      };
      const realInk = await vi.importActual<typeof import('ink')>('ink');
      inkRenderer.render.mockImplementation((node, options) => {
        // Only the production mount wraps RootApp in the display provider.
        const root =
          defaultMount && isValidElement<{ children: unknown }>(node) ? node.props.children : node;
        if (!isValidElement<RootAppProps>(root) || root.type !== RootApp)
          throw new Error('expected RootApp');
        captured = root.props;
        instance = realInk.render(node, { ...options, stdin: input, stdout, stderr, debug: false });
        return instance;
      });
      const { deps } = makeDeps(
        (props) => {
          captured = props;
        },
        {
          io: { ...io, env: { ...io.env, ...env } },
          getSize: () => size,
          subscribeResize: (callback) => {
            fireResize = callback;
            return () => {
              fireResize = undefined;
            };
          },
          global: { ...global, noAltScreen },
          render: (props, options) => {
            captured = props;
            if (!actualInk) {
              // No Home root is mounted here, so nothing binds the popup host's gate as RootApp does (the `/models` popup opens on it).
              props.popups?.bindOpenGate(() => undefined);
              props.onRendererReady?.(async (publish) => {
                await publish?.();
              });
              return {
                unmount: finishRenderer,
                waitUntilRenderFlush: () => Promise.resolve(),
                waitUntilExit: () => syntheticExit,
              };
            }
            instance = renderInk(createElement(RootApp, props), {
              ...options,
              stdin: input,
              stdout,
              stderr,
              debug: false,
              exitOnCtrlC: false,
              patchConsole: false,
              alternateScreen: false,
            });
            return instance;
          },
          providers: scriptedResolver([textTurn('first reply')]),
          buildResumedSession: async (options) => {
            const built = await buildResumedChatSession(options);
            if (resizeRows !== undefined && buildChecks === 0) {
              size = { cols: 100, rows: resizeRows };
              stdout.rows = resizeRows;
              fireResize?.();
            }
            if (mode === 'closed-before' && buildChecks === 0) stdout.destroy();
            expect(client.sqlite.prepare('SELECT * FROM run_effects').all()).toHaveLength(
              buildChecks === 0 || resizeRows === 1 ? 2 : 1,
            );
            buildChecks++;
            return built;
          },
        },
      );
      let rendererError: unknown;
      const { render: injectedMount, ...productionDeps } = deps;
      expect(injectedMount).toBeDefined();
      expect(
        shouldOpenHome({
          stdoutIsTty: deps.io.stdoutIsTty,
          stdinIsTty: deps.io.stdinIsTty,
          json: deps.global.json,
          env: deps.io.env,
        }),
      ).toBe(true);
      const running = driveHome(defaultMount ? productionDeps : deps);
      const settled = running.catch((error: unknown) => {
        rendererError = error;
      });
      try {
        await instance?.waitUntilRenderFlush();
        const props = captured;
        if (props === undefined) throw new Error('render was not invoked');
        type(props, 'first');
        props.controller.handleKey('', ENTER);
        // The first provider call waits for the instruction snapshot. Seed the effect journal
        // only after the first turn completes, including when the host has no real renderer.
        await vi.waitFor(
          () => {
            const chat = props.controller.getSnapshot();
            expect(chat.session?.store.getSnapshot().state.turnCount).toBe(1);
            expect(chat.submitBusy).toBe(false);
          },
          { timeout: WAIT_MS },
        );
        if (actualInk)
          await vi.waitFor(
            () => expect(stdout.frames.some((frame) => frame.includes('first reply'))).toBe(true),
            { timeout: WAIT_MS },
          );
        const sessionId = props.controller.getSnapshot().session?.sessionId;
        if (sessionId === undefined) throw new Error('missing active session');
        const turn = createSessionStore(client.db).reserveEffectTurnKey(sessionId);
        let next = 0;
        const journal = createEffectJournalStore(client.db, {
          uuid: () => `home-effect-${String(++next)}`,
          now: () => 0,
        });
        for (const [slot, state] of [
          [0, 'committed'],
          [1, 'ambiguous'],
        ] as const) {
          const identity = {
            scope: `session:${encodeURIComponent(sessionId)}:${String(turn)}`,
            slot,
            toolId: 'run_command',
          };
          journal.prepare(
            identity,
            { kind: 'session', sessionId, turn },
            { providerAttempt: 1, toolCallId: `session-tool:${String(turn)}:${String(slot)}` },
            3,
            'digest',
          );
          journal.settle(identity, state, 'synthetic private result');
        }
        const pick = async (model: string) => {
          await answerModelsPopup(props, model, { waitMs: WAIT_MS });
          if (typeof mode === 'string')
            await vi.waitFor(() => expect(rendererError).toBeInstanceOf(Error), {
              timeout: WAIT_MS,
            });
          else
            await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
              timeout: WAIT_MS,
            });
          await instance?.waitUntilRenderFlush();
        };
        await pick('claude-opus-5-5');
        if (typeof mode === 'string') {
          await settled;
          expect(client.sqlite.prepare('SELECT * FROM run_effects').all()).toHaveLength(2);
          expect(firstNoticeRows).toBe(mode === 'closed-before' ? undefined : 2);
          expect(String(rendererError)).toContain('terminal output closed');
          expect(String(rendererError)).not.toContain('SECRET_OUTPUT_FAILURE');
          expect(closeSpy).toHaveBeenCalledTimes(1);
          return;
        }
        if (resizeRows === 1) {
          // A flushed footer is not a displayed disclosure. Retain the committed evidence and keep exit usable.
          expect(firstNoticeRows).toBeUndefined();
          expect(client.sqlite.prepare('SELECT state FROM run_effects').all()).toEqual([
            { state: 'committed' },
            { state: 'ambiguous' },
          ]);
          expect(
            props.controller
              .getSnapshot()
              .session?.store.getSnapshot()
              .state.transcript.some(
                (entry) =>
                  entry.role === 'notice' && entry.text.includes('audit evidence was retained'),
              ),
          ).toBe(true);
          size = { cols: 100, rows: 30 };
          stdout.rows = 30;
          fireResize?.();
          await instance?.waitUntilRenderFlush();
          expect(client.sqlite.prepare('SELECT * FROM run_effects').all()).toHaveLength(2);
        } else
          expect(client.sqlite.prepare('SELECT state FROM run_effects').all()).toEqual([
            { state: 'ambiguous' },
          ]);
        const notices = () =>
          props.controller
            .getSnapshot()
            .session?.store.getSnapshot()
            .state.transcript.filter(
              (entry) => entry.role === 'notice' && entry.text.includes('external effect'),
            ) ?? [];
        if (actualInk) {
          if (resizeRows !== 1) expect(firstNoticeRows).toBe(2);
          expect(inkRenderer.render.mock.calls[0]?.[1]).toMatchObject({
            interactive: true,
            ...(defaultMount ? { alternateScreen: !noAltScreen } : {}),
          });
        }
        expect(notices()).toHaveLength(1);
        expect(notices()[0]?.text).toContain('landed in a turn that did not complete');
        const displayedNotices = () =>
          stdout.frames.filter((frame) => frame.includes('external effect')).length;
        const displayedReplies = () =>
          stdout.frames.filter((frame) => frame.includes('first reply')).length;
        if (actualInk && noAltScreen) {
          expect(displayedNotices()).toBe(1);
          expect(displayedReplies()).toBe(1);
        }
        await pick('claude-sonnet-5-5');
        expect(client.sqlite.prepare('SELECT state FROM run_effects').all()).toEqual([
          { state: 'ambiguous' },
        ]);
        expect(buildChecks).toBe(2);
        // Inline scrollback already owns the previous notice; only the new store's notice is retained.
        expect(notices()).toHaveLength(noAltScreen ? 1 : 2);
        expect(notices().at(-1)?.text).toContain('ambiguous');
        if (resizeRows === 1)
          expect(notices().at(-1)?.text).toContain('landed in a turn that did not complete');
        else expect(notices().at(-1)?.text).not.toContain('landed in a turn that did not complete');
        if (actualInk && noAltScreen) {
          expect(displayedNotices()).toBe(2);
          expect(displayedReplies()).toBe(1); // reseat never reprints the earlier exchange
        }
        props.controller.handleKey('c', CTRL_C);
        props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
        await flush();
        props.controller.handleKey('c', CTRL_C);
        props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
        expect(await running).toBe(0);
      } finally {
        instance?.unmount();
        finishRenderer();
        if (captured !== undefined) await captured.controller.teardownActive();
        await settled;
        instance?.cleanup();
        await vi.waitFor(
          () => {
            expect(stdout.listenerCount('close')).toBe(0);
            expect(stdout.listenerCount('error')).toBe(0);
          },
          { timeout: WAIT_MS },
        );
        input.destroy();
        stdout.destroy();
        stderr.destroy();
      }
    },
  );

  it('a reseat notice fired DURING the build is buffered and flushed into the transcript, not lost to stderr (review M5/bot)', async () => {
    // The store is seeded from the build (it needs `built.resumeState`), so it cannot exist yet when a governor/
    // effort callback fires mid-build. The old sink wrote such a notice to stderr, which the alt-screen renderer's
    // next frame erases — and `onceEffortNotice` had already marked it delivered, so it never repeated: silently
    // lost. Buffer + flush is the fix. Drive the REAL reseatChat, firing an `onUnpriced` note DURING the build.
    const errs: string[] = [];
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((p) => (captured = p), {
      io: { ...io, writeErr: (t: string) => errs.push(t) },
      providers: scriptedResolver([textTurn('sonnet reply'), textTurn('opus reply')]),
      // Fire a notice WHILE the resumed session builds (before the store exists), then delegate to the real builder.
      buildResumedSession: (args) => {
        args.onUnpriced?.('UNPRICED-MID-BUILD');
        return buildResumedChatSession(args);
      },
    });
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the injected render was never invoked');

    type(props, 'first');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('chat'), {
      timeout: WAIT_MS,
    });
    await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
      timeout: WAIT_MS,
    });
    const sessionId = props.controller.getSnapshot().session?.sessionId ?? '';
    expect(sessionId).not.toBe('');

    // The `/models` popup on opus (reasoning-capable: its form opens on the default tier), `This chat` ⇒ the REAL reseatChat (fires the
    // mid-build note).
    await answerModelsPopup(props, 'claude-opus-5-5', { waitMs: WAIT_MS });
    await flush();

    const transcript =
      props.controller.getSnapshot().session?.store.getSnapshot().state.transcript ?? [];
    // THE FIX: the mid-build note reached the TRANSCRIPT (a `notice` entry), not erased stderr.
    expect(
      transcript.some((e) => e.role === 'notice' && e.text.includes('UNPRICED-MID-BUILD')),
    ).toBe(true);
    expect(errs.join('')).not.toContain('UNPRICED-MID-BUILD'); // …and it was NOT written to stderr

    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('home'), {
      timeout: WAIT_MS,
    });
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('registers every exit-safety net BEFORE the pre-mount await, and a stop there with no Ink tree touches no terminal state (G0, #50)', async () => {
    // Ported from the deleted Clack onboarding tests (MVP-11 unit 6): the pre-mount wizard is gone, and the await left before the mount is
    // the run reconciliation. Hold it open: the signal, exit and job-control nets must already be live, and a stop that lands there (there is
    // no Ink tree and no prompt that owns the terminal) is forwarded as it is, with no raw-mode or cursor write of the Home's.
    const order: string[] = [];
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const terminalEvents: string[] = [];
    let suspend: (() => void) | undefined;
    let captured: RootAppProps | undefined;
    const { deps } = makeDeps((props) => (captured = props), {
      openSessionStore: () => ({
        store: createSessionStore(client.db),
        db: client.db,
        close: closeSpy,
        reconcileInterruptedRuns: async (warn) => {
          order.push('reconcile');
          await held;
          warn?.('Run recovery needs attention.');
        },
      }),
      subscribeSignals: () => {
        order.push('signals');
        return () => undefined;
      },
      subscribeProcessExit: () => {
        order.push('exit-net');
        return () => undefined;
      },
      writeControl: (sequence) => terminalEvents.push(`control:${sequence}`),
      jobControlLifecycle: {
        supported: true,
        onSuspend: (listener) => {
          order.push('job-suspend');
          suspend = listener;
          return () => undefined;
        },
        onContinue: () => {
          order.push('job-continue');
          return () => undefined;
        },
        suspendSelf: () => terminalEvents.push('self-stop'),
      },
    });

    const drivePromise = driveHome(deps);
    await flush();
    expect(order).toEqual(['signals', 'exit-net', 'job-continue', 'job-suspend', 'reconcile']);
    expect(captured, 'the Home is not mounted while the await holds').toBeUndefined();
    if (suspend === undefined) throw new Error('the job-control listener was not installed');
    suspend();
    expect(terminalEvents, 'only the stop itself: no raw-mode or cursor write').toEqual([
      'self-stop',
    ]);

    release();
    await flush();
    const props = captured;
    if (props === undefined) throw new Error('the Home did not mount after the await');
    expect(props.notifications?.getSnapshot().current?.text).toBe('Run recovery needs attention.');
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('SIGTSTP/SIGCONT never take the Home termination path (G0)', async () => {
    let onSuspend: () => void = () => undefined;
    let onContinue: () => void = () => undefined;
    const suspendSelf = vi.fn();
    const exit = vi.fn();
    let captured: RootAppProps | undefined;
    const { deps, unmount, writeControl } = makeDeps((props) => (captured = props), {
      exit: exit as (code: number) => void,
      jobControlLifecycle: {
        supported: true,
        onSuspend: (listener) => {
          onSuspend = listener;
          return () => undefined;
        },
        onContinue: (listener) => {
          onContinue = listener;
          return () => undefined;
        },
        suspendSelf,
      },
    });
    const drivePromise = driveHome(deps);
    const props = captured;
    if (props === undefined) throw new Error('the Home did not mount');

    onContinue(); // unexpected continuation: a no-op, not a teardown
    onSuspend();
    expect(suspendSelf).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();
    expect(unmount).not.toHaveBeenCalled();
    expect(writeControl).not.toHaveBeenCalled();
    expect(closeSpy).not.toHaveBeenCalled();

    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    expect(await drivePromise).toBe(EXIT_CODES.success);
  });

  it('disarms a pending job-control continuation BEFORE TERM restores the Home terminal (G0)', async () => {
    // Regression for the adversarial order TERM/HUP/QUIT → SIGCONT: permanent teardown owns the final terminal
    // state, so an old reversible waiter must never subsequently emit ENABLE_MOUSE behind its one-shot restore latch.
    let onSuspend: (() => void) | undefined;
    let onContinue: (() => void) | undefined;
    let captured: RootAppProps | undefined;
    const exit = vi.fn();
    const { deps, signalHandlers, writeControl } = makeDeps((props) => (captured = props), {
      exit: exit as (code: number) => void,
      jobControlLifecycle: {
        supported: true,
        onSuspend: (listener) => {
          onSuspend = listener;
          return () => {
            if (onSuspend === listener) onSuspend = undefined;
          };
        },
        onContinue: (listener) => {
          onContinue = listener;
          return () => {
            if (onContinue === listener) onContinue = undefined;
          };
        },
        suspendSelf: () => undefined,
      },
    });
    void driveHome(deps); // a real TERM calls process.exit; the injected exit intentionally keeps this harness alive
    const props = captured;
    if (props?.suspendPort === undefined)
      throw new Error('the Home did not expose its suspend port');
    props.setMouseCapture?.(true);
    props.suspendPort.attach(async (callback) => callback());

    onSuspend?.();
    await flush();
    expect(writeControl).toHaveBeenCalledWith(DISABLE_MOUSE); // mounted Ink suspension released our live mouse mode
    const writesBeforeTerminalTeardown = writeControl.mock.calls.length;

    signalHandlers[0]?.(15); // permanent teardown first disposes the reversible continuation listener
    onContinue?.(); // removed listener: cannot trigger `suspendFullScreen`'s ENABLE_MOUSE reclaim
    await flush();

    const controlsAfterTerminalTeardown = writeControl.mock.calls
      .slice(writesBeforeTerminalTeardown)
      .map((call) => String(call[0]));
    expect(controlsAfterTerminalTeardown).not.toContain(ENABLE_MOUSE);
    expect(exit).toHaveBeenCalledWith(143);
  });

  it('an external SIGINT tears the live chat down and exits 130 (128+SIGINT)', async () => {
    let captured: RootAppProps | undefined;
    let signal: ((signo: number) => void) | undefined;
    const exitSpy = vi.fn();
    const { deps, unmount, writeControl } = makeDeps((p) => (captured = p), {
      subscribeSignals: (onSignal) => {
        signal = onSignal;
        return () => undefined;
      },
      exit: exitSpy,
    });
    void driveHome(deps); // never resolves on the signal path — hold it, assert the side effects
    const props = captured;
    if (props === undefined || signal === undefined) throw new Error('render/signal not wired');

    type(props, 'hi');
    props.controller.handleKey('', ENTER);
    await flush();
    expect(props.controller.getSnapshot().mode).toBe('chat');

    signal(2); // an external SIGINT
    await flush();

    expect(unmount).toHaveBeenCalledTimes(1); // terminal restored first
    const controls = writeControl.mock.calls.map((c) => c[0] as string);
    expect(controls).toContain(DISABLE_BRACKETED_PASTE); // paste + mouse restored on the signal teardown
    expect(controls).toContain(DISABLE_MOUSE);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(130);
    expect(createSessionStore(client.db).listSessions({ limit: 10 })[0]?.status).toBe('ended');
  });

  it('an external SIGTERM exits 143 (128+SIGTERM)', async () => {
    let signal: ((signo: number) => void) | undefined;
    const exitSpy = vi.fn();
    const { deps } = makeDeps(() => undefined, {
      subscribeSignals: (onSignal) => {
        signal = onSignal;
        return () => undefined;
      },
      exit: exitSpy,
    });
    void driveHome(deps);
    if (signal === undefined) throw new Error('signal not wired');

    signal(15); // SIGTERM with no live chat
    await flush();
    expect(exitSpy).toHaveBeenCalledWith(143);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('a second signal force-exits immediately; the db is still closed only once', async () => {
    let signal: ((signo: number) => void) | undefined;
    const exitSpy = vi.fn();
    const { deps } = makeDeps(() => undefined, {
      subscribeSignals: (onSignal) => {
        signal = onSignal;
        return () => undefined;
      },
      exit: exitSpy,
    });
    void driveHome(deps);
    if (signal === undefined) throw new Error('signal not wired');

    signal(2); // first: starts the bounded teardown race
    signal(2); // second while the race is still pending: the `signaled` latch force-exits immediately
    await flush();
    expect(exitSpy).toHaveBeenCalledWith(130);
    expect(exitSpy.mock.calls.length).toBeGreaterThanOrEqual(2); // the force-exit + the race-settled exit
    expect(closeSpy).toHaveBeenCalledTimes(1); // closeDb is idempotent across both signals
  });

  it('builds a KEYCHAIN-backed key resolver when `providers` is not injected (regression: provider_auth)', async () => {
    resolverKeychainArg.value = 'unset';
    // OMIT the injected `providers` (rest-destructure) → the composition-root default path runs, which MUST pass the
    // OS keychain to the resolver (else a keychain-stored key is invisible and the first Home-chat turn fails
    // `provider_auth`).
    const { deps: injected, unmount } = makeDeps(() => undefined, {
      subscribeSignals: () => () => undefined,
      exit: () => undefined,
    });
    const deps: HomeDeps = { ...injected };
    delete (deps as { providers?: unknown }).providers; // exercise the default (keychain) resolver path
    const driving = driveHome(deps);
    try {
      await flush();
      expect(resolverKeychainArg.value).toBe(keychainSentinel);
    } finally {
      // The simulated renderer stays mounted until explicitly released.
      // Stop its history poll before afterEach closes the shared connection.
      unmount();
      await driving;
    }
    expect(closeSpy).toHaveBeenCalledOnce();
  });

  /**
   * The terminal-restore NETS (2.6.F Step 6f, Opus review). Mouse reporting is a mode we set on the USER'S terminal,
   * and every path out of the process must clear it — otherwise the shell they return to echoes an SGR report on every
   * click and drag. `relavium chat` has covered SIGTERM/SIGHUP/SIGQUIT plus a `process.on('exit')` net since Step
   * 4b-3; the bare Home listened only for SIGINT and SIGTERM, so closing the terminal window (SIGHUP) stranded
   * DECSET 1002+1006.
   *
   * These tests never await `driveHome`: on a signal it hands off to `process.exit`, which the injected `exit` mock
   * does not perform, so the drive promise stays pending by design. The restore is SYNCHRONOUS — that is the point —
   * so every assertion below reads `writeControl` the moment the handler returns.
   */
  /**
   * `[preferences].copy_on_select` (2.6.F Step 6e). The switch reaches the ink tree as the PRESENCE of the `clipboard`
   * prop: absent ⇒ a released drag still highlights and never touches the system clipboard. `/copy` binds its own
   * clipboard through the hatch ports, so it keeps working either way.
   */
  /**
   * THE CAPS-LIFT, END TO END (2.6.F Step 6g). `session-view-model.test.ts` pins the reducer; a break that makes
   * `transcriptBoundFor` always return the inline bound stays GREEN there, because the unit tests inject the bound
   * themselves. This drives the REAL `startChat` and asserts what the user's viewport would actually hold.
   */
  describe('a long assistant answer survives into the full-screen transcript', () => {
    const LONG = 'X'.repeat(10_000);

    const assistantText = async (over: Partial<HomeDeps>): Promise<string> => {
      let captured: RootAppProps | undefined;
      const { deps } = makeDeps((p) => (captured = p), {
        providers: scriptedResolver([textTurn(LONG)]),
        ...over,
      });
      const drivePromise = driveHome(deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');

      type(props, 'hello');
      props.controller.handleKey('', ENTER); // submit ⇒ build + first turn
      await flush();
      await flush();
      const transcript =
        props.controller.getSnapshot().session?.store.getSnapshot().state.transcript ?? [];
      const assistant = transcript.find((e) => e.role === 'assistant');

      props.controller.handleKey('c', CTRL_C); // chat Ctrl-C ⇒ /cancel ⇒ back to Home
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      await flush();
      props.controller.handleKey('c', CTRL_C); // Home Ctrl-C ⇒ clean exit
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      await drivePromise;
      return assistant?.text ?? '';
    };

    it('the alt-screen Home keeps all 10 000 characters', async () => {
      expect(await assistantText({})).toHaveLength(10_000);
    });

    it('`--no-alt-screen` keeps the historical trailing tail — the inline renderer has no viewport', async () => {
      const text = await assistantText({ global: { ...global, noAltScreen: true } });
      expect(text).toHaveLength(4001);
      expect(text.startsWith('…')).toBe(true);
    });
  });

  /**
   * BUDGET WARNINGS GO INTO THE TRANSCRIPT, NEVER RAW STDERR (2.6.F Step 6g, whole-phase Opus review).
   * `relavium chat` learned this in the Step-4b-3 Sonnet fold: on the alt screen a raw `writeErr` is painted over by
   * ink's next frame, so the user is told they are near their spending cap on a line that lives for one frame.
   * `driveHome` was still writing raw.
   */
  it('wires interrupted-effect disclosure to the production Home transcript', async () => {
    let captured: RootAppProps | undefined;
    let built: Awaited<ReturnType<typeof buildChatSession>> | undefined;
    let executions = 0;
    const errs: string[] = [];
    const made = makeDeps(
      (props) => {
        captured = props;
      },
      {
        io: { ...io, writeErr: (text) => errs.push(text) },
        providers: scriptedResolver([
          textTurn('ready'),
          [
            { type: 'tool_call_start', id: 'write', name: 'write_file' },
            {
              type: 'tool_call_delta',
              id: 'write',
              argsJsonDelta: JSON.stringify({ path: 'private-target', content: 'new' }),
            },
            { type: 'tool_call_end', id: 'write' },
            stop('tool_use'),
          ],
        ]),
        buildSession: async (options) => {
          expect(options.onEffectAttention).toBeTypeOf('function');
          built = await buildChatSession({
            ...options,
            toolHost: {
              fs: {
                readFile: () =>
                  Promise.resolve({
                    content: '',
                    mimeType: 'text/plain',
                    sizeBytes: 0,
                    lastModified: '',
                  }),
                listDirectory: () => Promise.resolve({ entries: [] }),
                writeFile: () => Promise.reject(new Error('blind write forbidden')),
                prepareWrite: () =>
                  Promise.resolve({
                    path: 'private-target',
                    before: 'old',
                    after: 'new',
                    release: () => {},
                    execute: () => {
                      executions++;
                      built?.session.abort();
                      return Promise.resolve({ path: 'private-target', bytesWritten: 3 });
                    },
                  }),
              },
            },
          });
          return built;
        },
      },
    );
    const driving = driveHome(made.deps);
    const props = captured;
    if (props === undefined) throw new Error('Home render was not invoked');
    type(props, 'hello');
    props.controller.handleKey('', ENTER);
    await flush();
    await flush();
    if (built === undefined || built.startingMode === undefined)
      throw new Error('missing Home host');
    applyChatMode(
      makeChatModeEnv({
        commandPaths: undefined,
        reviewer: undefined,
        instructionFloor: undefined,
        session: built.session,
        tools: built.tools,
        workspaceDir: built.context.workingDir,
        startingModeAuthority: built.startingMode.authority,
        prompt: () => Promise.resolve({ outcome: 'approve', scope: 'once' }),
      }),
      'accept-edits',
    );
    type(props, 'write');
    props.controller.handleKey('', ENTER);
    await vi.waitFor(() => expect(executions).toBe(1), { timeout: WAIT_MS });
    await built?.whenHostSafeToClose();
    const transcript =
      props.controller.getSnapshot().session?.store.getSnapshot().state.transcript ?? [];
    expect(
      transcript.some(
        (entry) => entry.role === 'notice' && entry.text === ABORTED_EFFECT_ATTENTION_NOTICE,
      ),
    ).toBe(true);
    expect(errs.join('')).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
    expect(client.sqlite.prepare('SELECT state FROM run_effects').all()).toEqual([
      expect.objectContaining({ state: 'prepared' }),
    ]);
    expect(
      JSON.stringify(client.sqlite.prepare('SELECT content FROM session_messages').all()),
    ).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await flush();
    props.controller.handleKey('c', CTRL_C);
    props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
    await driving;
  });

  it('keeps Home open when live Notes settings fail and uses the corrected settings on retry', async () => {
    let captured: RootAppProps | undefined;
    const configPath = join(testHomeDir, 'operator.toml');
    writeFileSync(configPath, '[notes]\nindex_tokens = 2000\n');
    const made = makeDeps(
      (props) => {
        captured = props;
      },
      {
        global: { ...global, configPath },
      },
    );
    const completion = driveHome(made.deps);
    try {
      const props = captured;
      if (props === undefined) throw new Error('Expected Home render.');
      type(props, '/notes');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(() =>
        expect(props.popups?.getSnapshot().frame?.steps[0]?.content.kind).toBe('list'),
      );
      props.popups?.input('', { escape: true });
      expect(props.popups?.getSnapshot().open).toBe(false);
      writeFileSync(configPath, '[notes\n');
      type(props, '/notes');
      props.controller.handleKey('', ENTER);
      expect(props.notifications?.getSnapshot().current?.text).toBe(
        'Notes could not open. Check the CLI configuration.',
      );
      expect(props.popups?.getSnapshot().open).toBe(false);
      expect(props.controller.getSnapshot().mode).toBe('home');
      expect(made.unmount).not.toHaveBeenCalled();

      writeFileSync(configPath, '[notes]\nindex_tokens = 0\n');
      type(props, '/notes');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(() => {
        const first = props.popups?.getSnapshot().frame?.steps[0]?.content;
        expect(first).toMatchObject({
          kind: 'list',
          lead: 'Notes are kept on this computer in ~/.relavium/notes-v1. They are not sent to the model and not part of session exports.',
        });
      });
    } finally {
      made.unmount();
      await completion;
    }
  });

  it('joins the landing Notes handoff before acknowledging its interrupted export on exit', async () => {
    const f = invocationFixture();
    let captured: RootAppProps | undefined;
    let release = () => {};
    const settlement = new Promise<void>((resolve) => {
      release = resolve;
    });
    const open = vi.spyOn(notesPort, 'openNotes').mockImplementationOnce(async (request) => {
      if (request.workOwner === undefined) throw new Error('The Notes handoff has no owner.');
      await request.workOwner.enter(async () => {
        await settlement;
        request.notes.onInterruptedExport?.(NOTES_EXPORT_ATTENTION.uncertain);
      });
    });
    const output: string[] = [];
    const order: string[] = [];
    const made = makeDeps(
      (props) => {
        captured = props;
      },
      {
        invocation: f.invocation,
        io: {
          ...io,
          writeOutAcknowledged: (text) => {
            if (text === DISABLE_BRACKETED_PASTE + DISABLE_MOUSE + SHOW_CURSOR)
              order.push('restored');
            return Promise.resolve();
          },
          writeErrAcknowledged: (text) => {
            output.push(text);
            order.push('stderr-ack');
            return Promise.resolve();
          },
        },
      },
    );
    const completion = driveHome(made.deps);
    try {
      const props = captured;
      if (props === undefined) throw new Error('Expected Home render.');
      type(props, '/notes');
      props.controller.handleKey('', ENTER);
      await vi.waitFor(() => expect(open).toHaveBeenCalledOnce(), { timeout: WAIT_MS });
      made.signalHandlers[0]?.(15);
      await vi.waitFor(() => expect(made.unmount).toHaveBeenCalledOnce(), { timeout: WAIT_MS });
      expect(output).toEqual([]);
      expect(closeSpy).not.toHaveBeenCalled();
      release();
      await completion;
      expect(output).toEqual([NOTES_EXPORT_ATTENTION.uncertain + '\n']);
      expect(order).toEqual(['restored', 'stderr-ack']);
    } finally {
      release();
      made.signalHandlers[0]?.(15);
      await completion;
      await f.registry.terminate({ kind: 'normal' });
    }
  });

  it.each([
    { surface: 'fresh', delivery: 'immediate', liveAbort: false },
    { surface: 'resumed', delivery: 'immediate', liveAbort: false },
    { surface: 'cleared', delivery: 'immediate', liveAbort: false },
    { surface: 'reseated', delivery: 'immediate', liveAbort: false },
    { surface: 'fresh', delivery: 'held', liveAbort: false },
    { surface: 'fresh', delivery: 'failed', liveAbort: false },
    { surface: 'fresh', delivery: 'immediate', liveAbort: true },
  ] as const)(
    'delivers joined uncertainty after owned $surface Home unmount (delivery=$delivery; liveAbort=$liveAbort)',
    async ({ surface, delivery, liveAbort }) => {
      const f = invocationFixture();
      let captured: RootAppProps | undefined;
      let built: Awaited<ReturnType<typeof buildChatSession>> | undefined;
      let executions = 0;
      let released = false;
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = () => {
          released = true;
          resolve();
        };
      });
      const errs: string[] = [],
        order: string[] = [];
      let acknowledge = () => {};
      let deliveryEntered = false;
      const deliveryAck =
        delivery === 'held'
          ? new Promise<void>((resolve) => {
              acknowledge = resolve;
            })
          : Promise.resolve();
      const toolHost: NonNullable<Parameters<typeof buildChatSession>[0]['toolHost']> = {
        fs: {
          readFile: () =>
            Promise.resolve({
              content: '',
              mimeType: 'text/plain',
              sizeBytes: 0,
              lastModified: '',
            }),
          listDirectory: () => Promise.resolve({ entries: [] }),
          writeFile: () => Promise.reject(new Error('blind write forbidden')),
          prepareWrite: () =>
            Promise.resolve({
              path: 'private-target',
              before: 'old',
              after: 'new',
              release: () => {},
              execute: async () => {
                executions++;
                await held;
                return { path: 'private-target', bytesWritten: 3 };
              },
            }),
        },
      };
      const made = makeDeps(
        (props) => {
          captured = props;
        },
        {
          invocation: f.invocation,
          io: {
            ...io,
            writeErr: (text) => {
              errs.push(text);
              order.push('stderr-sync');
            },
            writeErrAcknowledged: async (text) => {
              expect(order).toContain('restored');
              deliveryEntered = true;
              await deliveryAck;
              if (delivery === 'failed') throw new Error('private-attention-output-failure');
              errs.push(text);
              order.push('stderr-ack');
            },
            writeOutAcknowledged: (text) => {
              if (text === DISABLE_BRACKETED_PASTE + DISABLE_MOUSE + SHOW_CURSOR)
                order.push('restored');
              return Promise.resolve();
            },
          },
          providers: scriptedResolver([
            textTurn('ready'),
            [
              { type: 'tool_call_start', id: 'write', name: 'write_file' },
              {
                type: 'tool_call_delta',
                id: 'write',
                argsJsonDelta: JSON.stringify({ path: 'private-target', content: 'new' }),
              },
              { type: 'tool_call_end', id: 'write' },
              stop('tool_use'),
            ],
          ]),
          buildSession: async (options) => {
            built = await buildChatSession({ ...options, toolHost });
            return built;
          },
          buildResumedSession: async (options) => {
            const resumed = await buildResumedChatSession({ ...options, toolHost });
            built = resumed;
            return resumed;
          },
        },
      );
      const driving = driveHome(made.deps);
      const completion = driving.then(
        (value) => ({ value }),
        (cause: unknown) => ({ cause }),
      );
      try {
        const props = captured;
        if (props === undefined) throw new Error('Home render missing');
        type(props, 'hello');
        props.controller.handleKey('', ENTER);
        await vi.waitFor(
          () => {
            expect(props.controller.getSnapshot().mode).toBe('chat');
            expect(props.controller.getSnapshot().submitBusy).toBe(false);
          },
          { timeout: WAIT_MS },
        );
        const first = props.controller.getSnapshot().session;
        if (surface === 'resumed') {
          type(props, '/cancel');
          props.controller.handleKey('', ENTER);
          await vi.waitFor(() => expect(props.controller.getSnapshot().mode).toBe('home'), {
            timeout: WAIT_MS,
          });
          props.controller.handleKey('', { downArrow: true });
          // The slide to the work page arrives before `Enter`: one pressed while it slides opens nothing (MVP-11 unit 7, round 1: SE71).
          await vi.waitFor(() => expect(props.controller.getSnapshot().slide).toBeUndefined());
          props.controller.handleKey('', ENTER);
          await vi.waitFor(
            () => {
              expect(props.controller.getSnapshot().mode).toBe('chat');
              expect(props.controller.getSnapshot().session).not.toBe(first);
            },
            { timeout: WAIT_MS },
          );
        } else if (surface === 'cleared') {
          type(props, '/clear');
          props.controller.handleKey('', ENTER);
          confirmClear(props.controller);
          await vi.waitFor(
            () => {
              expect(props.controller.getSnapshot().session).not.toBe(first);
              expect(props.controller.getSnapshot().mode).toBe('chat');
            },
            { timeout: WAIT_MS },
          );
        } else if (surface === 'reseated') {
          await answerModelsPopup(props, 'claude-opus-5-5', { waitMs: WAIT_MS });
          await vi.waitFor(() => expect(props.controller.getSnapshot().session).not.toBe(first), {
            timeout: WAIT_MS,
          });
        }
        if (built === undefined || built.startingMode === undefined)
          throw new Error('Home host missing');
        await vi.waitFor(() => expect(props.controller.getSnapshot().submitBusy).toBe(false), {
          timeout: WAIT_MS,
        });
        applyChatMode(
          makeChatModeEnv({
            commandPaths: undefined,
            reviewer: undefined,
            instructionFloor: undefined,
            session: built.session,
            tools: built.tools,
            workspaceDir: built.context.workingDir,
            startingModeAuthority: built.startingMode.authority,
            prompt: () => Promise.resolve({ outcome: 'approve', scope: 'once' }),
          }),
          'accept-edits',
        );
        type(props, 'write');
        props.controller.handleKey('', ENTER);
        await vi.waitFor(() => expect(executions).toBe(1), { timeout: WAIT_MS });
        const originatingStore = props.controller.getSnapshot().session?.store;
        if (liveAbort) {
          built.session.abort();
          release();
          await built.whenHostSafeToClose();
          await vi.waitFor(
            () =>
              expect(
                originatingStore
                  ?.getSnapshot()
                  .state.transcript.some((entry) => entry.text === ABORTED_EFFECT_ATTENTION_NOTICE),
              ).toBe(true),
            { timeout: WAIT_MS },
          );
        }
        made.signalHandlers[0]?.(15);
        await vi.waitFor(() => expect(made.unmount).toHaveBeenCalledOnce(), { timeout: WAIT_MS });
        expect(released).toBe(liveAbort);
        if (!liveAbort) {
          expect(errs.join('')).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
          expect(f.exit).not.toHaveBeenCalled();
        }
        release();
        await built.whenHostSafeToClose();
        if (delivery === 'held') {
          await vi.waitFor(() => expect(deliveryEntered).toBe(true), { timeout: WAIT_MS });
          expect(order).toContain('restored');
          expect(f.exit).not.toHaveBeenCalled();
          expect(closeSpy).not.toHaveBeenCalled();
          acknowledge();
        }
        const outcome = await completion;
        if (delivery === 'failed') {
          expect('cause' in outcome).toBe(true);
          expect(f.registry.observations.infrastructureCode()).toBe('output_unavailable');
        } else {
          expect('value' in outcome).toBe(true);
          expect(errs).toContain(ABORTED_EFFECT_ATTENTION_NOTICE + '\n');
          expect(order.indexOf('stderr-ack')).toBeGreaterThan(order.indexOf('restored'));
        }
        expect(order).not.toContain('stderr-sync');
        expect(
          originatingStore
            ?.getSnapshot()
            .state.transcript.some((entry) => entry.text === ABORTED_EFFECT_ATTENTION_NOTICE),
        ).toBe(liveAbort);
        expect(client.sqlite.prepare('SELECT state FROM run_effects').all()).toEqual([
          expect.objectContaining({ state: 'prepared' }),
        ]);
        expect(
          JSON.stringify(client.sqlite.prepare('SELECT content FROM session_messages').all()),
        ).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
        expect(errs.join('')).not.toContain('private-target');
        expect(errs.join('')).not.toContain('private-attention-output-failure');
        if (delivery === 'failed') {
          expect(f.registry.activeOwners).toBe(0);
          expect(f.exit).not.toHaveBeenCalled();
          // Infrastructure failure reserves the existing diagnostic interval before its finite backstop.
          f.advance(3_000);
        }
        await vi.waitFor(
          () => expect(f.exit).toHaveBeenCalledWith(delivery === 'failed' ? 9 : 143),
          { timeout: WAIT_MS },
        );
      } finally {
        release();
        acknowledge();
        made.signalHandlers[0]?.(15);
        await completion;
        await f.registry.terminate({ kind: 'normal' });
      }
    },
  );

  describe('a budget warning reaches the in-Home chat’s transcript', () => {
    it('routes through the view store, and never to stderr', async () => {
      let captured: RootAppProps | undefined;
      let warn: ((w: { thresholdPct: number; limitMicrocents: number }) => void) | undefined;
      const errs: string[] = [];
      const made = makeDeps((p) => (captured = p), {
        io: { ...io, writeErr: (t: string) => errs.push(t) },
        buildSession: (async (opts: { onBudgetWarning?: typeof warn }) => {
          warn = opts.onBudgetWarning;
          return (await buildChatSession(opts as never)) as never;
        }) as never,
      });
      const drivePromise = driveHome(made.deps);
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');

      type(props, 'hello');
      props.controller.handleKey('', ENTER);
      await flush();
      await flush();
      expect(warn).toBeTypeOf('function'); // driveHome really passed one

      warn?.({ thresholdPct: 90, limitMicrocents: 1000 });
      const transcript =
        props.controller.getSnapshot().session?.store.getSnapshot().state.transcript ?? [];
      expect(transcript.some((e) => (e.text ?? '').includes('budget warning'))).toBe(true);
      expect(errs.join('')).not.toContain('budget warning');

      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      await flush();
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      await drivePromise;
    });
  });

  describe('copy-on-select', () => {
    const captureProps = async (over: Partial<HomeDeps>): Promise<RootAppProps> => {
      let captured: RootAppProps | undefined;
      const made = makeDeps((p) => (captured = p), over);
      const drivePromise = driveHome({ ...made.deps, ...over });
      const props = captured;
      if (props === undefined) throw new Error('the injected render was never invoked');
      props.controller.handleKey('c', CTRL_C);
      props.controller.handleKey('c', CTRL_C); // two presses leave: the first arms (ADR-0115 §1)
      await drivePromise;
      return props;
    };

    it('is ON by default: the ink tree gets a clipboard', async () => {
      const props = await captureProps({});
      expect(props.clipboard).toBeTypeOf('function');
    });

    it('`copy_on_select = false` withholds the clipboard from the ink tree', async () => {
      const cfg = join(cwd, 'copy-off.toml');
      writeFileSync(cfg, '[preferences]\ncopy_on_select = false\n');
      const props = await captureProps({ global: { ...global, configPath: cfg } });
      expect(props.clipboard).toBeUndefined();
      expect(props.reviewClipboard).toBeTypeOf('function');
    });

    it('`--no-mouse` withholds it too — there is no selection to copy', async () => {
      // Structural, not a second check: `resolveCopyOnSelect` takes the ALREADY-RESOLVED mouse decision.
      const props = await captureProps({ global: { ...global, noMouse: true } });
      expect(props.clipboard).toBeUndefined();
      expect(props.reviewClipboard).toBeTypeOf('function');
    });

    it('keeps explicit review copy available in inline mode', async () => {
      const props = await captureProps({ global: { ...global, noAltScreen: true } });
      expect(props.clipboard).toBeUndefined();
      expect(props.reviewClipboard).toBeTypeOf('function');
    });

    it('`copy_on_select = true` with `--no-mouse` STILL withholds it', async () => {
      const cfg = join(cwd, 'copy-on-nomouse.toml');
      writeFileSync(cfg, '[preferences]\ncopy_on_select = true\n');
      const props = await captureProps({ global: { ...global, configPath: cfg, noMouse: true } });
      expect(props.clipboard).toBeUndefined();
      expect(props.reviewClipboard).toBeTypeOf('function');
    });
  });

  /**
   * A KEYBOARD Ctrl-C DURING A HATCH (2.6.F Step 6g, whole-phase Opus review — rated critical by three lenses).
   *
   * A `/scrollback` or `/edit` suspension turns raw mode OFF, so the kernel resumes translating Ctrl-C into a real
   * SIGINT. On `relavium chat` that signal is DROPPED (`onSigintGated`, since Step 5d) and the hatch's own listener
   * resumes the renderer. The Home never had that gate: the signal tore the whole session down behind the
   * suspension's back, whose `reclaim` then re-emitted ENABLE_MOUSE on the way out — leaving DECSET 1002+1006 live
   * on the user's shell, where every subsequent click types escape bytes.
   */
  describe('a keyboard Ctrl-C during a hatch does not tear the Home down', () => {
    const drive = (): ReturnType<typeof makeDeps> & {
      exitProcess: ReturnType<typeof vi.fn>;
      port: SuspendPort;
    } => {
      const exitProcess = vi.fn();
      let captured: RootAppProps | undefined;
      const made = makeDeps((p) => (captured = p));
      void driveHome({ ...made.deps, exit: exitProcess as (code: number) => void }).catch(
        () => undefined,
      );
      const props = captured;
      if (props?.suspendPort === undefined) throw new Error('driveHome passed no suspend port');
      // `RootApp` attaches ink's `suspendTerminal` on mount; the INJECTED render does not, so stand in for it.
      props.suspendPort.attach((callback) => callback());
      return { ...made, exitProcess, port: props.suspendPort };
    };

    it('SIGINT while SUSPENDED is dropped — no exit, no terminal restore behind the hatch’s back', async () => {
      const d = drive();
      let sawSuspended = false;
      await d.port.current()?.(() => {
        sawSuspended = d.port.isSuspended();
        d.signalHandlers[0]?.(2); // the keyboard Ctrl-C
        return Promise.resolve();
      });
      expect(sawSuspended).toBe(true); // the port really was suspended when the signal arrived
      expect(d.exitProcess).not.toHaveBeenCalled();
      expect(d.writeControl.mock.calls.map((c) => c[0] as string)).not.toContain(DISABLE_MOUSE);
    });

    it('SIGINT when NOT suspended still exits 130 — the cooperative teardown is unchanged', () => {
      const d = drive();
      d.signalHandlers[0]?.(2);
      expect(d.writeControl.mock.calls.map((c) => c[0] as string)).toContain(DISABLE_MOUSE);
    });

    it.each([
      ['SIGTERM', 15],
      ['SIGHUP', 1],
      ['SIGQUIT', 3],
    ])(
      'an EXTERNAL %s tears down even while suspended — only SIGINT is the hatch’s',
      async (_n, signo) => {
        const d = drive();
        await d.port.current()?.(() => {
          d.signalHandlers[0]?.(signo);
          return Promise.resolve();
        });
        expect(d.writeControl.mock.calls.map((c) => c[0] as string)).toContain(DISABLE_MOUSE);
      },
    );
  });

  describe('the terminal is restored on EVERY termination path', () => {
    const drive = (): ReturnType<typeof makeDeps> & { exitProcess: ReturnType<typeof vi.fn> } => {
      const exitProcess = vi.fn();
      let captured: RootAppProps | undefined;
      const made = makeDeps((p) => (captured = p));
      const deps: HomeDeps = { ...made.deps, exit: exitProcess as (code: number) => void };
      void driveHome(deps).catch(() => undefined); // never resolves once a signal fires — see the docstring
      if (captured === undefined) throw new Error('the injected render was never invoked');
      return { ...made, exitProcess };
    };

    const controlsOf = (d: { writeControl: ReturnType<typeof vi.fn> }): string[] =>
      d.writeControl.mock.calls.map((c) => c[0] as string);

    it.each([
      ['SIGINT', 2],
      ['SIGTERM', 15],
      ['SIGHUP', 1],
      ['SIGQUIT', 3],
    ])('%s disables mouse reporting before anything else can run', (_name, signo) => {
      const d = drive();
      expect(d.signalHandlers).toHaveLength(1);
      d.signalHandlers[0]?.(signo);
      expect(controlsOf(d)).toContain(DISABLE_MOUSE);
      expect(controlsOf(d)).toContain(DISABLE_BRACKETED_PASTE);
    });

    it('the PRODUCTION subscriber registers all four signals, and unsubscribing removes them', () => {
      // The `it.each` above drives an INJECTED subscriber, so it would stay green if `defaultSubscribeSignals` forgot
      // SIGHUP — which is exactly the bug this step fixes. Pin the real thing against `process` itself.
      const before = (['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const).map((s_) =>
        process.listenerCount(s_),
      );
      const seen: number[] = [];
      const off = defaultSubscribeSignals((signo) => seen.push(signo));
      try {
        const after = (['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const).map((s_) =>
          process.listenerCount(s_),
        );
        expect(after).toEqual(before.map((n) => n + 1));
        process.emit('SIGHUP');
        process.emit('SIGQUIT');
        expect(seen).toEqual([1, 3]); // the conventional signo, so the exit code is 128+signo
      } finally {
        off();
      }
      const restored = (['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const).map((s_) =>
        process.listenerCount(s_),
      );
      expect(restored).toEqual(before); // no listener outlives the drive
    });

    it('the PRODUCTION exit net registers on `process` and is removable', () => {
      const before = process.listenerCount('exit');
      let fired = 0;
      const off = defaultSubscribeProcessExit(() => (fired += 1));
      try {
        expect(process.listenerCount('exit')).toBe(before + 1);
        process.emit('exit', 0);
        expect(fired).toBe(1);
      } finally {
        off();
      }
      expect(process.listenerCount('exit')).toBe(before);
    });

    it('a `process.exit()` that never unwinds the finally is still caught by the exit net', () => {
      const d = drive();
      expect(d.exitHandlers).toHaveLength(1);
      d.exitHandlers[0]?.(); // Node's synchronous 'exit' event
      expect(controlsOf(d)).toContain(DISABLE_MOUSE);
    });

    it('the restore is IDEMPOTENT — overlapping nets must not write DISABLE_MOUSE twice', () => {
      const d = drive();
      d.exitHandlers[0]?.();
      d.exitHandlers[0]?.();
      d.signalHandlers[0]?.(1);
      expect(controlsOf(d).filter((c) => c === DISABLE_MOUSE)).toHaveLength(1);
      expect(d.unmount).toHaveBeenCalledTimes(1);
    });

    it('a step that THROWS on one net is RETRIED by the next — the latch is per-op, set only on success', () => {
      // A transient EIO on a `writeControl` used to trip a single latch and make every later net decline to retry,
      // stranding mouse reporting on the shell (Step-6h review). `DISABLE_MOUSE` fails on the first exit-net call and
      // succeeds on the second (the signal handler).
      const writes: string[] = [];
      let failMouseOnce = true;
      let captured: RootAppProps | undefined;
      const exitHandlers: (() => void)[] = [];
      const signalHandlers: ((signo: number) => void)[] = [];
      const made = makeDeps((p) => (captured = p), {
        writeControl: (seq: string) => {
          if (seq === DISABLE_MOUSE && failMouseOnce) {
            failMouseOnce = false;
            throw new Error('EIO');
          }
          writes.push(seq);
        },
        subscribeProcessExit: (onExit) => {
          exitHandlers.push(onExit);
          return () => undefined;
        },
        subscribeSignals: (onSignal) => {
          signalHandlers.push(onSignal);
          return () => undefined;
        },
        exit: vi.fn() as unknown as (code: number) => void,
      });
      void driveHome(made.deps).catch(() => undefined);
      if (captured === undefined) throw new Error('the injected render was never invoked');

      exitHandlers[0]?.(); // DISABLE_MOUSE throws here — the latch must stay down
      expect(writes).not.toContain(DISABLE_MOUSE);
      signalHandlers[0]?.(1); // the retry succeeds
      expect(writes).toContain(DISABLE_MOUSE);
    });
  });
});
