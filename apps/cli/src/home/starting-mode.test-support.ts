import { offlineWebEgress } from '../web/offline-egress.test-support.js';
import { composeNetworkProfiles } from '../web/installed-profiles.js';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentDefinition, SessionTurnPolicy } from '@relavium/core';
import { createClient, createSessionStore, runMigrations } from '@relavium/db';
import type { ChatMode } from '@relavium/shared';
import { render, type Instance } from 'ink';
import { createElement } from 'react';
import { expect, vi } from 'vitest';
import {
  buildChatSession,
  buildResumedChatSession,
  type BuiltChatSession,
} from '../chat/session-host.js';
import { scriptedResolver, stop, textTurn } from '../chat/test-support.js';
import { CliError } from '../process/errors.js';
import { claimSessionWriter } from '../history/session-writer.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { NOTIFICATION_MS } from '../popups/notifications.js';
import { acknowledgeWrite } from '../process/io.js';
import { stripTerminalControls } from '../render/sanitize.js';
import { RootApp, type RootAppProps } from '../render/tui/home-app.js';
import type { HomeChatSession } from '../render/tui/home-controller.js';
import { OwnedTtyInput, OwnedTtyOutput } from '../test-support.js';
import { driveHome, type HomeDeps } from './drive-home.js';

export const ENTER = { return: true } as const;
export const plain = (frame: string) => stripTerminalControls(frame).replace(/\s+/g, ' ');
export const fullHint = (frame: string) =>
  /You started in ask mode\..*Shift\+Tab.*\/mode.*configure the startup default\./.test(
    plain(frame),
  );
export function deferred() {
  let release = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release: () => release() };
}

export async function expectRestartFrame({
  stdout,
  input,
  props,
}: {
  stdout: OwnedTtyOutput;
  input: OwnedTtyInput;
  props: RootAppProps;
}): Promise<void> {
  // Inline notices wait for input. Drive Ink, since directly calling the
  // controller would skip the acknowledgement of the displayed frame.
  const shown = props.notifications?.getSnapshot().current;
  if (!props.alternateScreen && shown && !shown.text.includes('Added HTTP domains')) {
    await vi.waitFor(() =>
      expect(stdout.frames.some((frame) => plain(frame).includes(shown.text))).toBe(true),
    );
    input.push('\x1b[D');
  }
  await vi.waitFor(
    () =>
      expect(stdout.frames.some((line) => plain(line).includes('Added HTTP domains'))).toBe(true),
    { timeout: NOTIFICATION_MS + 2000 },
  );
}

export function trackRestarts(props: RootAppProps) {
  if (!props.notifications) throw new Error('Missing Home notifications');
  const notify = vi.spyOn(props.notifications, 'notify');
  return () => notify.mock.calls.filter(([text]) => text.startsWith('Added HTTP domains')).length;
}

interface BuildRecord {
  readonly built: BuiltChatSession;
  readonly policy: () => SessionTurnPolicy | undefined;
}

/** Real Home, controller, builders, SQLite, notice store and Ink on owned handle-free streams. */
export async function fixture(
  options: {
    readonly web?: { readonly url: string; readonly sends: unknown[]; readonly offered: boolean[] };
    readonly domains?: readonly string[];
    readonly mode?: ChatMode;
    readonly hintShown?: boolean;
    readonly inline?: boolean;
    readonly owned?: boolean;
    readonly seedAgent?: AgentDefinition;
    readonly refuseFreshAttempt?: number;
    readonly claimWriter?: boolean;
    readonly fileHistory?: boolean;
    readonly beforeClaim?: (id: string) => void;
    readonly buildResumed?: typeof buildResumedChatSession;
    readonly beforeFreshReturn?: (
      built: BuiltChatSession,
      attempt: number,
      resize: (rows: number) => void,
    ) => void | Promise<void>;
  } = {},
) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-home-starting-mode-')));
  const home = join(root, 'operator');
  const cwd = join(root, 'workspace');
  const configPath = join(home, '.relavium', 'config.toml');
  mkdirSync(join(home, '.relavium'), { recursive: true });
  mkdirSync(cwd);
  const writeMode = (mode: ChatMode, hintShown = true) =>
    writeFileSync(
      configPath,
      `[preferences]\nauto_risks_accepted=6\ndefault_mode="${mode}"\n${hintShown ? 'default_mode_hint_shown=true\n' : ''}`,
    );
  writeMode(options.mode ?? 'ask', options.hintShown ?? true);
  const writeDomains = (...domains: string[]) => {
    writeMode('ask');
    appendFileSync(configPath, '\n[chat_http]\nallowed_domains=' + JSON.stringify(domains));
  };
  if (options.domains !== undefined) writeDomains(...options.domains);
  const hintRecorded = () =>
    /default_mode_hint_shown\s*=\s*true/.test(readFileSync(configPath, 'utf8'));
  const client = createClient(
    options.fileHistory ? join(home, '.relavium', 'history.db') : ':memory:',
  );
  runMigrations(client.db);
  const store = createSessionStore(client.db);
  if (options.seedAgent !== undefined) {
    const iso = '2026-11-11T00:00:00.000Z';
    const record = {
      id: 'saved-frozen',
      title: 'Frozen saved agent',
      agentSlug: options.seedAgent.id,
      agentSnapshot: options.seedAgent,
      context: { workingDir: cwd, fsScopeTier: 'project' },
      status: 'ended',
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCostMicrocents: 0,
      totalConservativeMicrocents: 0,
      createdAt: iso,
      updatedAt: iso,
    } as const;
    store.createSession(record);
    store.writeTurn({
      session: record,
      messages: [
        {
          message: {
            id: 'saved-user',
            sessionId: record.id,
            sequenceNumber: 0,
            role: 'user',
            content: [{ type: 'text', text: 'saved prompt' }],
            timestamp: iso,
          },
          meta: { userDisplayText: 'saved prompt' },
        },
        {
          message: {
            id: 'saved-assistant',
            sessionId: record.id,
            sequenceNumber: 1,
            role: 'assistant',
            content: [{ type: 'text', text: 'saved answer' }],
            timestamp: iso,
          },
        },
      ],
    });
  }
  const input = new OwnedTtyInput();
  const stdout = new OwnedTtyOutput();
  const stderr = new OwnedTtyOutput();
  const ownership = options.owned === true ? invocationFixture() : undefined;
  stdout.columns = 110;
  stdout.rows = 30;
  let resizeListener: (() => void) | undefined;
  const resize = (rows: number) => {
    stdout.rows = rows;
    resizeListener?.();
  };
  let props: RootAppProps | undefined;
  let instance: Instance | undefined;
  let id = 0;
  let tick = 0;
  const fresh: BuildRecord[] = [];
  const restored: BuildRecord[] = [];
  const resumedOptions: Parameters<typeof buildResumedChatSession>[0][] = [];
  const freshOptions: Parameters<typeof buildChatSession>[0][] = [];
  const publications: {
    session: HomeChatSession;
    mode: ChatMode;
    policy: SessionTurnPolicy | undefined;
  }[] = [];
  const seen = new WeakSet<HomeChatSession>();
  const firstFrames = new WeakMap<HomeChatSession, string>();
  const hintFrames: boolean[] = [];
  const rewriteFrames: boolean[] = [];
  let closeDuringHint = false;
  stdout.onFrame = (frame) => {
    const session = props?.controller.getSnapshot().session;
    if (
      session !== undefined &&
      !firstFrames.has(session) &&
      /(?:ask|plan|accept-edits|auto) mode/.test(frame)
    )
      firstFrames.set(session, plain(frame));
    if (fullHint(frame)) {
      hintFrames.push(hintRecorded());
      if (closeDuringHint) stdout.destroy();
    }
    if (plain(frame).includes('removes its comments and ordering.'))
      rewriteFrames.push(hintRecorded());
  };
  const observe = (built: BuiltChatSession): BuildRecord => {
    const spy = vi.spyOn(built.session, 'setTurnPolicy');
    return { built, policy: () => spy.mock.calls.at(-1)?.[0] };
  };
  const web = options.web;
  const reviewedHttp = () => {
    if (!web) return {};
    const egress = offlineWebEgress();
    egress.resolveHost.mockResolvedValue(['93.184.216.34']);
    egress.openConnection.mockImplementation((hop) => {
      web.sends.push(hop);
      return Promise.resolve({
        status: 200,
        headers: {},
        location: undefined,
        dispose: vi.fn(),
        body: {
          async *[Symbol.asyncIterator]() {
            await Promise.resolve();
            yield Buffer.from('result-body');
          },
        },
      });
    });
    const profiles = composeNetworkProfiles({ authoredHttp: true }, egress, () => true, configPath);
    if (!profiles) throw new Error('Missing HTTP test profile');
    return { networkReview: { profiles, tty: { isTTY: true }, recipients: () => undefined } };
  };
  const deps: HomeDeps = {
    ...reviewedHttp(),
    ...(ownership === undefined ? {} : { invocation: ownership.invocation }),
    homeDir: home,
    outputStoreFactory: () => Promise.resolve(undefined),
    io: {
      nativeStdin: input,
      nativeStdout: stdout,
      nativeStderr: stderr,
      stdin: input,
      env: { TERM: 'xterm' },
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
      noAltScreen: options.inline ?? false,
    },
    keychain: { get: () => null, set: () => undefined, delete: () => false },
    providers:
      web === undefined
        ? scriptedResolver(Array.from({ length: 4 }, (_, n) => textTurn(`offline reply ${n}`)))
        : {
            ...scriptedResolver(
              [
                [
                  { type: 'tool_call_start', name: 'http_request', id: 'lookup' },
                  {
                    type: 'tool_call_delta',
                    id: 'lookup',
                    argsJsonDelta: JSON.stringify({
                      method: 'POST',
                      url: web.url,
                      body: 'test-body',
                    }),
                  },
                  { type: 'tool_call_end', id: 'lookup' },
                  stop('tool_use'),
                ],
                textTurn('done'),
              ],
              'anthropic',
              (request) =>
                web.offered.push(
                  request.tools?.some((tool) => tool.name === 'http_request') === true,
                ),
            ),
            endpointKind: () => 'official',
            endpointBaseIdentity: () => 'https://api.anthropic.com',
            endpointCurrent: () => true,
          },
    openSessionStore: () => ({
      store,
      db: client.db,
      close: () => undefined,
      ...(options.claimWriter
        ? {
            claimSessionWriter: (sessionId: string) => {
              options.beforeClaim?.(sessionId);
              return claimSessionWriter(join(home, '.relavium'), sessionId);
            },
          }
        : {}),
    }),
    now: () => 1_750_000_000_000 + tick++,
    uuid: () => `home-starting-${id++}`,
    buildSession: async (buildOptions) => {
      freshOptions.push(buildOptions);
      if (options.refuseFreshAttempt === freshOptions.length)
        throw new CliError('invalid_invocation', 'The replacement could not be constructed.');
      const built = await buildChatSession(buildOptions);
      fresh.push(observe(built));
      await options.beforeFreshReturn?.(built, fresh.length, resize);
      return built;
    },
    buildResumedSession: async (buildOptions) => {
      resumedOptions.push(buildOptions);
      const built = await (options.buildResumed ?? buildResumedChatSession)(buildOptions);
      restored.push(observe(built));
      return built;
    },
    render: (value, renderOptions) => {
      props = value;
      value.controller.subscribe(() => {
        const session = value.controller.getSnapshot().session;
        if (session !== undefined && !seen.has(session)) {
          seen.add(session);
          const all = [...fresh, ...restored];
          const record = all.findLast(
            (candidate) => candidate.built.sessionId === session.sessionId,
          );
          publications.push({
            session,
            mode: session.store.getSnapshot().mode,
            policy: record?.policy(),
          });
        }
      });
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
    subscribeResize: (listener) => {
      resizeListener = listener;
      return () => {
        resizeListener = undefined;
      };
    },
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
  await vi.waitFor(() => expect(props).toBeDefined());
  if (props === undefined) throw new Error('Home did not mount');
  const mounted = props;
  await instance?.waitUntilRenderFlush();
  const command = (text: string) => {
    mounted.controller.handlePaste(text);
    mounted.controller.handleKey('', ENTER);
  };
  // Wait for the explicit publication. Also bound a lost notification
  // so the listener is always removed before fixture teardown.
  const publication = async (
    source: Pick<RootAppProps['controller'], 'subscribe'>,
    matches: () => boolean,
  ) => {
    const shown = deferred();
    const check = () => {
      if (matches()) shown.release();
    };
    const remove = source.subscribe(check);
    const expiry = setTimeout(shown.release, 5000);
    try {
      check();
      await Promise.race([shown.promise, outcome]);
      expect(matches()).toBe(true);
    } finally {
      clearTimeout(expiry);
      remove();
    }
  };
  const ready = async (prior?: HomeChatSession) => {
    // Wait for initial session publication before polling for quiescence.
    // A retained session can be briefly idle during a clear or a reseat.
    if (prior === undefined && mounted.controller.getSnapshot().session === undefined)
      await publication(
        mounted.controller,
        () => mounted.controller.getSnapshot().session !== undefined,
      );
    await vi.waitFor(() => {
      const current = mounted.controller.getSnapshot();
      expect(current.mode).toBe('chat');
      expect(current.session).toBeDefined();
      if (prior !== undefined) expect(current.session).not.toBe(prior);
      expect(current.submitBusy).toBe(false);
      expect(current.nativeActionBusy).toBe(false);
      expect(current.session?.store.getSnapshot().state.status).toBe('idle');
    });
    await instance?.waitUntilRenderFlush();
    const current = mounted.controller.getSnapshot().session;
    if (current === undefined) throw new Error('No current chat');
    return current;
  };
  const exitToHome = async () => {
    command('/exit');
    await publication(mounted.controller, () => mounted.controller.getSnapshot().mode === 'home');
  };
  const doctorReady = async () => {
    const popup = mounted.popups;
    if (!popup) throw new Error('Missing Home popup host');
    await publication(popup, () => popup.getSnapshot().frame?.steps[0]?.content.kind === 'list');
  };
  const resume = async () => {
    mounted.controller.handleKey('', { downArrow: true });
    expect(mounted.controller.getSnapshot().stripFocus).toBeDefined();
    // The slide to the work page arrives before `Enter`: one pressed while it slides opens nothing (MVP-11 unit 7, round 1: SE71).
    await vi.waitFor(() => expect(mounted.controller.getSnapshot().slide).toBeUndefined());
    mounted.controller.handleKey('', ENTER);
    return ready();
  };
  const confirmDiscard = async () => {
    const review = mounted.controller.discard.getSnapshot();
    if (!review) throw new Error('Expected a discard review');
    await vi.waitFor(
      () => {
        const frame = plain(stdout.frames.findLast((line) => plain(line).trim().length > 0) ?? '');
        expect(frame).toContain(review.question);
        expect(frame).not.toContain('(wait)');
      },
      { timeout: 5000 },
    );
    await instance?.waitUntilRenderFlush();
    mounted.controller.handleKey('y', { ctrl: true });
    expect(mounted.controller.discard.getSnapshot()).toBeUndefined();
  };
  const close = async () => {
    try {
      if (error === undefined) {
        mounted.controller.handleKey('', { escape: true }); // release an open picker before normal exit
        if (mounted.controller.getSnapshot().session !== undefined) {
          command('/exit');
          if (mounted.controller.discard.getSnapshot()) await confirmDiscard();
          await publication(
            mounted.controller,
            () => mounted.controller.getSnapshot().mode === 'home',
          );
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
    root,
    home,
    cwd,
    configPath,
    client,
    store,
    props: mounted,
    input,
    stdout,
    fresh,
    restored,
    freshOptions,
    resumedOptions,
    publications,
    firstFrames,
    hintFrames,
    rewriteFrames,
    writeMode,
    writeDomains,
    hintRecorded,
    command,
    confirmDiscard,
    ready,
    exitToHome,
    doctorReady,
    resume,
    resize,
    outcome,
    close,
    error: () => error,
    ownership,
    closeHintOutput: () => {
      closeDuringHint = true;
    },
  };
}
