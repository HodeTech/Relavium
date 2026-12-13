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
import { startMcpClient } from '@relavium/mcp';
import { AgentSchema, type ChatMode } from '@relavium/shared';
import { render, type Instance } from 'ink';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  buildChatSession,
  buildResumedChatSession,
  type BuiltChatSession,
} from '../chat/session-host.js';
import { assertStartingModeDispatch } from '../chat/starting-mode.js';
import * as osKeychain from '../secrets/os-keychain.js';
import { scriptedResolver, stop, textTurn } from '../chat/test-support.js';
import { CliError } from '../process/errors.js';
import { claimSessionWriter } from '../history/session-writer.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { NOTIFICATION_MS } from '../popups/notifications.js';
import { acknowledgeWrite } from '../process/io.js';
import { stripTerminalControls } from '../render/sanitize.js';
import { RootApp, type RootAppProps } from '../render/tui/home-app.js';
import { queueDraft } from '../render/tui/queue-host.js';
import type { HomeChatSession } from '../render/tui/home-controller.js';
import { OwnedTtyInput, OwnedTtyOutput } from '../test-support.js';
import { driveHome, type HomeDeps } from './drive-home.js';
import { answerModelsPopup, openModelsPopup } from './models-popup.test-support.js';

const ENTER = { return: true } as const;
const plain = (frame: string) => stripTerminalControls(frame).replace(/\s+/g, ' ');
const fullHint = (frame: string) =>
  /You started in ask mode\..*Shift\+Tab.*\/mode.*configure the startup default\./.test(
    plain(frame),
  );
function deferred() {
  let release = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release: () => release() };
}

async function expectRestartFrame(stdout: OwnedTtyOutput): Promise<void> {
  // A fresh chat can still have its initial context announcement ahead of this one.
  await vi.waitFor(
    () =>
      expect(stdout.frames.some((line) => plain(line).includes('Added HTTP domains'))).toBe(true),
    { timeout: NOTIFICATION_MS + 2000 },
  );
}

function trackRestarts(props: RootAppProps) {
  if (!props.notifications) throw new Error('Missing Home notifications');
  const notify = vi.spyOn(props.notifications, 'notify');
  return () => notify.mock.calls.filter(([text]) => text.startsWith('Added HTTP domains')).length;
}

interface BuildRecord {
  readonly built: BuiltChatSession;
  readonly policy: () => SessionTurnPolicy | undefined;
}

/** Real Home, controller, builders, SQLite, notice store and Ink on owned handle-free streams. */
async function fixture(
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
      `[preferences]\nauto_risks_accepted=2\ndefault_mode="${mode}"\n${hintShown ? 'default_mode_hint_shown=true\n' : ''}`,
    );
  writeMode(options.mode ?? 'ask', options.hintShown ?? true);
  const writeDomains = (...domains: string[]) => {
    writeMode('ask');
    appendFileSync(configPath, '\n[chat_http]\nallowed_domains=' + JSON.stringify(domains));
  };
  if (options.domains !== undefined) writeDomains(...options.domains);
  const hintRecorded = () =>
    /default_mode_hint_shown\s*=\s*true/.test(readFileSync(configPath, 'utf8'));
  const client = createClient(':memory:');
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
  const deps: HomeDeps = {
    ...(ownership === undefined ? {} : { invocation: ownership.invocation }),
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
            claimSessionWriter: (sessionId: string) =>
              claimSessionWriter(join(home, '.relavium'), sessionId),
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
      const built = await (options.buildResumed ?? buildResumedChatSession)(
        web === undefined
          ? buildOptions
          : {
              ...buildOptions,
              toolHost: {
                egress: {
                  fetch(request) {
                    web.sends.push(request);
                    return Promise.resolve({ status: 200, headers: {}, body: 'result-body' });
                  },
                },
              },
            },
      );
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
  const ready = async (prior?: HomeChatSession) => {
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
  const resume = async () => {
    mounted.controller.handleKey('', { downArrow: true });
    expect(mounted.controller.getSnapshot().stripFocus).toBeDefined();
    // The slide to the work page arrives before `Enter`: one pressed while it slides opens nothing (MVP-11 unit 7, round 1: SE71).
    await vi.waitFor(() => expect(mounted.controller.getSnapshot().slide).toBeUndefined());
    mounted.controller.handleKey('', ENTER);
    return ready();
  };
  const close = async () => {
    try {
      if (error === undefined) {
        mounted.controller.handleKey('', { escape: true }); // release an open picker before normal exit
        if (mounted.controller.getSnapshot().session !== undefined) {
          command('/exit');
          await vi.waitFor(() => expect(mounted.controller.getSnapshot().mode).toBe('home'));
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
    ready,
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

describe('Home configured starting modes and frozen clear binding', () => {
  it.each(['plan', 'invalid'])(
    'live doctor observes %s through the original owned authority',
    async (observed) => {
      const keychain = vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
        get: () => null,
        set: () => undefined,
        delete: () => false,
      });
      const f = await fixture({ mode: 'auto', owned: true });
      try {
        f.command('first');
        const prior = await f.ready();
        const selection = f.fresh[0]?.built.startingMode;
        const confirm = f.fresh[0]?.policy()?.confirm;
        if (selection === undefined || confirm === undefined)
          throw new Error('Missing original auto policy');
        const guard = () =>
          assertStartingModeDispatch(
            selection.authority,
            confirm,
            'write_file',
            new Set(['write_file']),
          );
        expect(guard).not.toThrow();
        if (observed === 'plan') f.writeMode('plan');
        else writeFileSync(f.configPath, '[preferences]\ndefault_mode="PRIVATE_INVALID_MODE"\n');
        f.command('/doctor');
        // `/doctor` is a popup over the chat now (ADR-0148 §8): its quick tier reads the configuration through the session's probes in the
        // work it starts. Once its checks have landed it is closed, as a person closes it, and the chat is in front again.
        const popups = f.props.popups;
        if (popups === undefined) throw new Error('the Home has a popup host');
        await vi.waitFor(() =>
          expect(popups.getSnapshot().frame?.steps[0]?.content.kind).toBe('list'),
        );
        popups.closeAll('escape');
        await f.ready();
        expect(guard, 'W2_STARTUP_HOME_DOCTOR_OBSERVATION').toThrow('revoked');
        expect(f.props.controller.getSnapshot().session).toBe(prior);
        expect(f.stdout.frames.join(' ')).not.toContain('PRIVATE_INVALID_MODE');
      } finally {
        await f.close();
        keychain.mockRestore();
      }
    },
  );
  it('reads MCP registrations added or disabled after Home opened on start and resume', async () => {
    const f = await fixture({ mode: 'ask' });
    try {
      appendFileSync(
        f.configPath,
        '\n[[mcp_servers]]\nname="fixture"\ntransport="stdio"\ncommand="fixture"\n',
      );
      f.command('first');
      await f.ready();
      expect(f.freshOptions[0]?.mcpRegistrations).toMatchObject([{ name: 'fixture' }]);
      f.command('/exit');
      await vi.waitFor(() => expect(f.props.controller.getSnapshot().mode).toBe('home'));
      appendFileSync(f.configPath, 'disabled=true\n');
      await f.resume();
      expect(f.resumedOptions[0]?.mcpRegistrations).toMatchObject([
        { name: 'fixture', disabled: true },
      ]);
    } finally {
      await f.close();
    }
  });

  it.each(['approved', 'withdrawn', 'suspended'] as const)(
    'reviews a resumed authored POST on the mounted Home (%s)',
    async (action) => {
      const web = {
        url: 'https://docs.example:9443/lookup?marker=private',
        sends: [],
        offered: [],
      };
      const f = await fixture({
        web,
        domains: ['docs.example'],
        refuseFreshAttempt: 1,
        seedAgent: AgentSchema.parse({
          id: 'authored-http',
          model: 'claude-sonnet-4-6',
          provider: 'anthropic',
          system_prompt: 'Look up documentation.',
          tools: ['http_request'],
        }),
      });
      try {
        const active = await f.resume();
        f.command('check the guide');
        await vi.waitFor(
          () => expect(active.store.getSnapshot().approval?.request.toolId).toBe('http_request'),
          { timeout: 3000 },
        );
        expect(web.offered).toEqual([true]);
        expect(web.sends).toEqual([]);
        expect(active.store.getSnapshot().approval?.cacheable).toBe(false);
        expect(JSON.stringify(active.store.getSnapshot().review?.document)).toContain(web.url);
        if (action !== 'approved') {
          if (action === 'withdrawn') f.writeDomains();
          else writeFileSync(f.configPath, 'broken [');
          await expect(active.clear?.()).rejects.toThrow();
          expect(active.store.getSnapshot().approval).toBeUndefined();
          expect(active.store.getSnapshot().review).toBeUndefined();
          f.writeDomains('docs.example');
        }
        active.store.answerApproval({ outcome: 'approve', scope: 'once' });
        await f.ready();
        expect(web.sends).toHaveLength(action === 'approved' ? 1 : 0);
        expect(JSON.stringify(active.store.getSnapshot().state.transcript)).not.toMatch(
          /test-body|result-body|marker=private/,
        );
      } finally {
        await f.close();
      }
    },
  );

  it('narrows one launch ceiling across Home chat, clear, resume and a real Models reseat', async () => {
    const f = await fixture({ domains: ['a.example', 'b.example', 'c.example'] });
    try {
      f.writeDomains('a.example', 'b.example', 'c.example', 'new.example');
      f.command('first');
      const first = await f.ready();
      const access = f.freshOptions[0]?.startingMode?.http;
      expect(access?.domains()).toEqual(['a.example', 'b.example', 'c.example']);
      expect(f.freshOptions[0]?.startingMode?.ignoredAddition).toBe(true);
      expect(
        first.store
          .getSnapshot()
          .state.transcript.filter(
            (entry) => entry.role === 'notice' && entry.text.startsWith('Added HTTP domains'),
          ),
      ).toHaveLength(1);
      expect(f.fresh[0]?.built.agent.tools ?? []).not.toContain('http_request');
      f.writeDomains('a.example', 'b.example');
      f.command('/clear');
      await f.ready(first);
      expect(f.freshOptions[1]?.startingMode?.http).toBe(access);
      expect(access?.domains()).toEqual(['a.example', 'b.example']);
      f.command('keep this chat');
      await f.ready();
      f.command('/exit');
      await vi.waitFor(() => expect(f.props.controller.getSnapshot().mode).toBe('home'));
      f.writeDomains('a.example', 'c.example');
      const resumed = await f.resume();
      expect(f.resumedOptions[0]?.startingMode?.http).toBe(access);
      expect(access?.domains()).toEqual(['a.example']);
      f.writeDomains('b.example');
      await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
      await f.ready(resumed);
      expect(f.resumedOptions[1]?.startingMode?.http).toBe(access);
      expect(access?.domains()).toEqual([]);
      expect(f.resumedOptions[1]?.startingMode?.ignoredAddition).toBe(true);
    } finally {
      await f.close();
    }
  });

  it.each([false, true])(
    'cancels a held clear from the keyboard without retrying or starting a cancelled chat, owned=%s',
    async (owned) => {
      const pending = deferred();
      const f = await fixture({
        owned,
        domains: ['a.example'],
        beforeFreshReturn: async (_built, n) => {
          if (n === 2) await pending.promise;
        },
      });
      try {
        f.command('first');
        await f.ready();
        const restarts = trackRestarts(f.props);
        f.writeDomains('new.example');
        f.command('/clear');
        await vi.waitFor(() => expect(f.fresh).toHaveLength(2));
        const late = f.fresh[1]?.built;
        if (!late) throw new Error('missing held replacement');
        const start = vi.spyOn(late.session, 'start');
        const cancel = vi.spyOn(late.session, 'cancel');
        if (owned) writeFileSync(f.configPath, 'broken [');
        const controller = f.props.controller;
        controller.handleKey('c', { ctrl: true });
        controller.handleKey('c', { ctrl: true });
        await vi.waitFor(() => expect(controller.getSnapshot().mode).toBe('home'));
        expect(f.freshOptions).toHaveLength(2);
        pending.release();
        await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
        await expectRestartFrame(f.stdout);
        expect(restarts()).toBe(1);
        expect(start).not.toHaveBeenCalled();
        expect(f.publications).toHaveLength(1);
        f.writeDomains('a.example');
        f.command('new chat');
        await f.ready();
        expect(f.freshOptions).toHaveLength(3);
        expect(f.publications).toHaveLength(2);
      } finally {
        pending.release();
        f.writeDomains('a.example');
        await f.close();
      }
    },
  );

  it.each([false, true])(
    'permits a mode change in a resumed chat while the cancelled clear still drains, owned=%s',
    async (owned) => {
      const pending = deferred();
      const f = await fixture({
        owned,
        mode: 'ask',
        beforeFreshReturn: async (_built, n) => {
          if (n === 2) await pending.promise;
        },
      });
      try {
        f.command('first');
        await f.ready();
        f.command('/clear');
        await vi.waitFor(() => expect(f.fresh).toHaveLength(2));
        const controller = f.props.controller;
        controller.handleKey('c', { ctrl: true });
        controller.handleKey('c', { ctrl: true });
        await vi.waitFor(() => expect(controller.getSnapshot().mode).toBe('home'));
        const resumed = await f.resume();
        expect(resumed.store.getSnapshot().mode).toBe('ask');
        controller.handleKey('', { tab: true, shift: true });
        expect(resumed.store.getSnapshot().mode).toBe('plan');
        expect(f.freshOptions[1]?.mcpConnectSignal?.aborted).toBe(true);
        pending.release();
        f.command('continue');
        expect(await f.ready()).toBe(resumed);
        expect(resumed.store.getSnapshot().mode).toBe('plan');
      } finally {
        pending.release();
        await f.close();
      }
    },
  );

  it.each([
    { kind: 'clear', inline: true, queued: true },
    { kind: 'clear', inline: false, queued: false },
    { kind: 'switch', inline: false, queued: true },
    { kind: 'switch', inline: true, queued: false },
  ])(
    'keeps the prior chat usable after one interrupt during a $kind (inline $inline)',
    async ({ kind, inline, queued }) => {
      const waiting = deferred();
      const pending = deferred();
      const pause = () => {
        waiting.release();
        return pending.promise;
      };
      const f = await fixture({
        owned: true,
        claimWriter: true,
        mode: 'ask',
        inline,
        domains: ['first.example'],
        beforeFreshReturn: (_built, n) => (n === 2 ? pause() : undefined),
        buildResumed: async (options) => {
          const built = await buildResumedChatSession(options);
          if (options.reseated) await pause();
          return built;
        },
      });
      try {
        f.command('first');
        const original = await f.ready();
        const restarts = trackRestarts(f.props);
        f.writeDomains('new.example');
        if (queued) {
          expect(queueDraft(original.store, 'Save this', [], true)).toBe(true);
          original.store.pauseQueueForStop();
        }
        if (kind === 'clear') f.command('/clear');
        else await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
        await waiting.promise;
        const controller = f.props.controller;
        await vi.waitFor(() => expect(controller.getSnapshot().nativeActionBusy).toBe(false));
        controller.handleKey('c', { ctrl: true });
        const options = kind === 'clear' ? f.freshOptions[1] : f.resumedOptions[0];
        expect(options?.mcpConnectSignal?.aborted).toBe(true);
        expect(options?.startingMode?.ignoredAddition).toBe(true);
        expect(controller.getSnapshot().interruptArmed).toBe(true);
        await vi.waitFor(() => {
          const frame = plain(
            f.stdout.frames.findLast((line) => plain(line).trim().length > 0) ?? '',
          );
          expect(frame).toContain('[Ctrl+C] back to Home (again)');
          if (queued) expect(frame).toContain('1 queued message will be discarded');
        });
        pending.release();
        expect(await f.ready()).toBe(original);
        expect(original.store.getSnapshot().queue.items).toHaveLength(queued ? 1 : 0);
        expect(restarts()).toBe(1);
        controller.handleKey('z', {});
        controller.handleKey('', { backspace: true });
        await expectRestartFrame(f.stdout);
        if (queued) return;
        f.command('next');
        expect(await f.ready()).toBe(original);
        expect(f.publications).toHaveLength(1);
        expect(f.store.loadSession(original.sessionId)?.agentSnapshot?.model).toBe(
          f.fresh[0]?.built.agent.model,
        );
      } finally {
        pending.release();
        await f.ready();
        await f.close();
      }
    },
  );

  const switchAgent = AgentSchema.parse({
    id: 'agent-home',
    model: 'claude-haiku-5-5',
    provider: 'anthropic',
    system_prompt: 'Test.',
    tools: [],
    mcp_servers: [{ id: 'fixture', transport: 'stdio', command: 'fixture' }],
  });

  it.each([
    { owned: false, claimWriter: false },
    { owned: true, claimWriter: false },
    { owned: false, claimWriter: true },
    { owned: true, claimWriter: true },
  ])(
    'ends a pending model switch without reopening MCP or changing history ($owned, $claimWriter)',
    async ({ owned, claimWriter }) => {
      const pending = deferred();
      const waiting = deferred();
      const settled = deferred();
      const open = vi.fn(() =>
        Promise.resolve({
          listTools: () => Promise.resolve([]),
          callTool: () => Promise.resolve({ content: [], isError: false }),
          close: () => Promise.resolve(),
        }),
      );
      const f = await fixture({
        owned,
        inline: owned,
        domains: ['a.example'],
        claimWriter,
        seedAgent: switchAgent,
        buildResumed: async (options) => {
          const switchModel = options.reseated;
          const build = async () =>
            buildResumedChatSession({
              ...options,
              consentGate: async () => {
                if (switchModel && claimWriter) {
                  waiting.release();
                  await pending.promise;
                }
                return new Map();
              },
              startMcpClient: () => startMcpClient([{ id: 'fixture', open }]),
            });
          try {
            const built = await build();
            if (switchModel && !claimWriter) {
              waiting.release();
              await pending.promise;
            }
            return built;
          } finally {
            if (switchModel) settled.release();
          }
        },
      });
      try {
        const first = await f.resume();
        expect(open).toHaveBeenCalledOnce();
        const restarts = trackRestarts(f.props);
        f.writeDomains('new.example');
        await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
        await waiting.promise;
        const controller = f.props.controller;
        await vi.waitFor(() => expect(controller.getSnapshot().nativeActionBusy).toBe(false));
        const opened = open.mock.calls.length;
        controller.handleKey('c', { ctrl: true });
        controller.handleKey('c', { ctrl: true });
        await vi.waitFor(() => expect(controller.getSnapshot().mode).toBe('home'));
        pending.release();
        await settled.promise;
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(open).toHaveBeenCalledTimes(opened);
        await expectRestartFrame(f.stdout);
        expect(restarts()).toBe(1);
        expect(f.store.loadSession(first.sessionId)).toMatchObject({
          status: 'ended',
          agentSnapshot: { model: 'claude-haiku-5-5' },
        });
        expect(f.publications).toHaveLength(1);
        expect(f.resumedOptions[1]?.mcpConnectSignal?.aborted).toBe(true);
      } finally {
        pending.release();
        await f.close();
      }
    },
  );

  it.each([
    { owned: true, inline: false, queued: false, escape: false },
    { owned: false, inline: true, queued: true, escape: true },
    { owned: true, inline: true, queued: false, escape: true },
    { owned: false, inline: false, queued: true, escape: false },
  ])(
    'cancels a model switch during the writer drain (inline $inline, queued $queued)',
    async ({ owned, inline, queued, escape }) => {
      const draining = deferred();
      const finish = deferred();
      const closed = vi.fn();
      const f = await fixture({
        owned,
        inline,
        domains: ['first.example'],
        claimWriter: true,
        seedAgent: switchAgent,
        buildResumed: (options) =>
          buildResumedChatSession({
            ...options,
            consentGate: () => Promise.resolve(new Map()),
            startMcpClient: () =>
              startMcpClient([
                {
                  id: 'fixture',
                  open: () =>
                    Promise.resolve({
                      listTools: () => Promise.resolve([]),
                      callTool: () => Promise.resolve({ content: [], isError: false }),
                      close: async () => {
                        if (options.reseated) closed();
                        else {
                          draining.release();
                          await finish.promise;
                        }
                      },
                    }),
                },
              ]),
          }),
      });
      try {
        const first = await f.resume();
        f.writeDomains('new.example');
        const restarts = trackRestarts(f.props);
        if (queued) expect(queueDraft(first.store, 'Keep this', [], true)).toBe(true);
        await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
        await draining.promise;
        const controller = f.props.controller;
        await vi.waitFor(() => expect(controller.getSnapshot().nativeActionBusy).toBe(false));
        const signal = f.resumedOptions[1]?.mcpConnectSignal;
        const expectHint = async (text: string) => {
          await vi.waitFor(() => {
            const frame = plain(
              f.stdout.frames.findLast((line) => plain(line).trim().length > 0) ?? '',
            );
            expect(frame).toContain(text);
            expect(frame).not.toMatch(/Enter queue|take back|stops the turn|queues the draft/iu);
          });
        };
        await expectHint('Input paused');
        expect(signal?.aborted).toBe(false);
        controller.handleKey('', ENTER);
        expect(signal?.aborted).toBe(false);
        if (escape) controller.handleKey('', { escape: true });
        else {
          controller.handleKey('c', { ctrl: true });
          controller.handleKey('c', { ctrl: true });
        }
        controller.handlePaste('no late edit');
        await expectHint('Cancelling');
        expect(controller.getSnapshot().input.text).toBe('');
        finish.release();
        await vi.waitFor(() => expect(controller.getSnapshot().submitBusy).toBe(false));
        expect(signal?.aborted).toBe(true);
        expect(controller.getSnapshot()).toMatchObject({ mode: 'home', interruptArmed: false });
        expect(f.publications).toHaveLength(1);
        expect(f.store.loadSession(first.sessionId)?.agentSnapshot?.model).toBe('claude-haiku-5-5');
        await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
        expect(restarts()).toBe(1);
        const restored = await f.resume();
        expect(restored.sessionId).toBe(first.sessionId);
        expect(restored.store.getSnapshot().state.model).toBe('claude-haiku-5-5');
      } finally {
        finish.release();
        await f.close();
      }
    },
  );

  it.each([false, true])(
    'discards an older clear after a newer build fails, owned=%s',
    async (owned) => {
      const pending = deferred();
      const f = await fixture({
        owned,
        domains: ['a.example', 'b.example'],
        refuseFreshAttempt: 3,
        beforeFreshReturn: async (_built, n) => {
          if (n === 2) await pending.promise;
        },
      });
      try {
        f.command('first');
        const prior = await f.ready();
        const http = f.freshOptions[0]?.startingMode?.http;
        f.command('/clear');
        await vi.waitFor(() => expect(f.fresh).toHaveLength(2));
        const late = f.fresh[1]?.built;
        if (!late || !prior.clear) throw new Error('missing held replacement');
        const start = vi.spyOn(late.session, 'start');
        const cancel = vi.spyOn(late.session, 'cancel');
        f.writeDomains('b.example');
        await expect(prior.clear()).rejects.toThrow('could not be constructed');
        expect(http?.domains()).toEqual(['b.example']);
        expect(late.startingMode?.http?.permits('https://a.example')).toBe(false);
        pending.release();
        expect(await f.ready()).toBe(prior);
        expect(start).not.toHaveBeenCalled();
        expect(cancel).toHaveBeenCalled();
        expect(f.publications).toHaveLength(1);
        writeFileSync(f.configPath, 'bad private [');
        f.command('/clear');
        expect(await f.ready()).toBe(prior);
        expect(http?.suspended()).toBe(true);
        f.writeDomains('a.example', 'b.example');
        f.command('/clear');
        await f.ready(prior);
        expect(http?.suspended()).toBe(false);
        expect(http?.domains()).toEqual(['b.example']);
      } finally {
        pending.release();
        await f.close();
      }
    },
  );

  it('binds first publication/frame and policy together for fresh, clear, resume and reseat', async () => {
    const f = await fixture({ mode: 'auto' });
    try {
      f.command('first');
      const first = await f.ready();
      expect(f.publications[0]?.mode).toBe('auto');
      expect(f.firstFrames.get(first)).toContain('auto mode');
      expect(f.publications[0]?.policy?.advertise?.('write_file')).toBe(true);
      expect(f.publications[0]?.policy?.advertise?.('http_request')).toBe(false);
      await expect(
        f.publications[0]?.policy?.confirm?.({
          toolId: 'write_file',
          action: 'fs_write',
          preview: { path: 'notes.md' },
        }),
      ).resolves.toMatchObject({ outcome: 'approve' });

      f.writeMode('plan');
      f.command('/clear');
      const cleared = await f.ready(first);
      expect(cleared.sessionId).not.toBe(first.sessionId);
      expect(f.publications[1]?.mode).toBe('plan');
      expect(f.firstFrames.get(cleared)).toContain('plan mode');
      expect(f.publications[1]?.policy?.advertise?.('write_file')).toBe(false);
      expect(f.freshOptions[1]?.agent).toBe(f.fresh[0]?.built.agent);
      f.command('save the fresh conversation');
      await f.ready();
      f.command('/exit');
      await vi.waitFor(() => expect(f.props.controller.getSnapshot().mode).toBe('home'));

      f.writeMode('accept-edits');
      const resumed = await f.resume();
      expect(resumed.sessionId).toBe(cleared.sessionId);
      expect(f.publications[2]?.mode).toBe('accept-edits');
      expect(f.firstFrames.get(resumed)).toContain('accept-edits mode');
      const decision = f.publications[2]?.policy?.confirm?.({
        toolId: 'write_file',
        action: 'fs_write',
        preview: { path: 'notes.md' },
      });
      // accept-edits applies a file edit without a card (ADR-0130): the decision is immediate, nothing is asked.
      await expect(decision).resolves.toMatchObject({ outcome: 'approve' });
      expect(resumed.store.getSnapshot().approval).toBeUndefined();

      f.writeMode('ask');
      // The `/models` popup's `This chat` on opus (a real Home root is mounted: its slot acknowledges the popup's frames).
      await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
      const reseated = await f.ready(resumed);
      expect(reseated.sessionId).toBe(resumed.sessionId);
      expect(f.publications[3]?.mode).toBe('ask');
      expect(f.firstFrames.get(reseated)).toContain('ask mode');
      // ask offers every granted tool and asks for each governed action (ADR-0130).
      expect(f.publications[3]?.policy?.advertise).toBeUndefined();
      const asked = f.publications[3]?.policy?.confirm?.({
        toolId: 'write_file',
        action: 'fs_write',
        preview: { path: 'notes.md' },
      });
      expect(reseated.store.getSnapshot().approval).toBeDefined();
      reseated.store.answerApproval({ outcome: 'reject' });
      await expect(asked).resolves.toMatchObject({ outcome: 'reject' });
    } finally {
      await f.close();
    }
  });

  it.each(['older-built-in', 'authored-same-id'] as const)(
    'clear preserves a frozen %s snapshot without upgrading its grant',
    async (kind) => {
      const agent: AgentDefinition = AgentSchema.parse({
        id: 'relavium-chat',
        model: 'claude-sonnet-4-6',
        provider: 'anthropic',
        system_prompt:
          kind === 'older-built-in'
            ? 'Older built-in read-only snapshot.'
            : 'Authored agent with the same id.',
        tools:
          kind === 'older-built-in' ? ['read_file', 'list_directory', 'git_status'] : ['read_file'],
      });
      const f = await fixture({ mode: 'plan', seedAgent: agent });
      try {
        const resumed = await f.resume();
        expect(f.restored[0]?.built.agent).toEqual(agent);
        f.writeMode('accept-edits');
        f.command('/clear');
        const cleared = await f.ready(resumed);
        expect(cleared.sessionId).not.toBe('saved-frozen');
        expect(f.freshOptions[0]?.agent).toBe(f.restored[0]?.built.agent);
        expect(f.fresh[0]?.built.agent).toEqual(agent);
        expect(f.fresh[0]?.built.agent.tools).not.toContain('write_file');
        expect(f.fresh[0]?.built.agent.tools).not.toContain('edit_file');
        expect(f.freshOptions[0]?.cwd).toBe(f.cwd);
        expect(f.restored[0]?.built.fsPolicy).toBeDefined();
        expect(f.freshOptions[0]?.fsPolicy).toBe(f.restored[0]?.built.fsPolicy);
        expect(cleared.store.getSnapshot().mode).toBe('accept-edits');
      } finally {
        await f.close();
      }
    },
  );

  it.each([true, false])(
    'retires queued or visible restart guidance on a new refresh (inline %s)',
    async (inline) => {
      const f = await fixture({ inline, domains: ['first.example'], refuseFreshAttempt: 2 });
      try {
        f.command('first');
        const first = await f.ready();
        const notices = f.props.notifications;
        if (!notices) throw new Error('Missing notifications');
        const restarts = trackRestarts(f.props);
        if (!inline) notices.notify('Unrelated notice.');
        f.writeDomains('new.example');
        f.command('/clear');
        expect(await f.ready()).toBe(first);
        expect(restarts()).toBe(1);
        if (inline) await expectRestartFrame(f.stdout);
        else expect(notices.getSnapshot().queued).toBeGreaterThan(0);
        const boundary = f.stdout.frames.length;
        f.writeDomains();
        f.command('/clear');
        await f.ready(first);
        expect(f.freshOptions.at(-1)?.startingMode?.ignoredAddition).toBe(false);
        expect(restarts()).toBe(1);
        expect(notices.getSnapshot().current?.text).not.toBe(
          'Added HTTP domains need a restart to take effect.',
        );
        if (!inline) {
          await vi.waitFor(
            () => expect(notices.getSnapshot().current?.text).toBe('Unrelated notice.'),
            { timeout: NOTIFICATION_MS + 2000 },
          );
          expect(notices.getSnapshot().queued).toBe(0);
        }
        expect(
          f.stdout.frames
            .slice(boundary)
            .some((line) => plain(line).includes('Added HTTP domains')),
        ).toBe(false);
      } finally {
        await f.close();
      }
    },
  );

  it.each(['clear', 'switch', 'project refresh'])(
    'shows one pending-domain notice after a failed %s',
    async (action) => {
      const f = await fixture({
        domains: ['first.example'],
        refuseFreshAttempt: 2,
        buildResumed: () => Promise.reject(new Error('fixture refusal')),
      });
      try {
        f.command('first');
        const prior = await f.ready();
        const restarts = trackRestarts(f.props);
        f.writeDomains('new.example');
        if (action === 'project refresh') {
          mkdirSync(join(f.cwd, '.relavium'), { recursive: true });
          writeFileSync(join(f.cwd, '.relavium', 'project.toml'), 'bad [');
        }
        if (action === 'switch')
          await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
        else f.command('/clear');
        expect(await f.ready()).toBe(prior);
        expect(f.freshOptions[0]?.startingMode?.http?.domains()).toEqual([]);
        expect(restarts()).toBe(1);
        await expectRestartFrame(f.stdout);
      } finally {
        await f.close();
      }
    },
  );

  it('a failed narrower clear build revokes the retained auto host before publication', async () => {
    const f = await fixture({
      mode: 'auto',
      refuseFreshAttempt: 2,
    });
    try {
      f.command('first');
      const prior = await f.ready();
      const selection = f.fresh[0]?.built.startingMode;
      const hook = f.fresh[0]?.policy()?.confirm;
      if (selection === undefined || hook === undefined)
        throw new Error('Missing actual auto host policy');
      expect(() =>
        assertStartingModeDispatch(
          selection.authority,
          hook,
          'write_file',
          new Set(['write_file']),
        ),
      ).not.toThrow();
      f.writeMode('plan');
      f.command('/clear');
      await vi.waitFor(() => expect(f.props.controller.getSnapshot().submitBusy).toBe(false));
      expect(f.props.controller.getSnapshot().session).toBe(prior);
      expect(f.freshOptions[1]?.startingMode?.mode).toBe('plan');
      expect(f.publications).toHaveLength(1);
      expect(() =>
        assertStartingModeDispatch(
          selection.authority,
          hook,
          'write_file',
          new Set(['write_file']),
        ),
      ).toThrow('revoked');
      f.command('/mode plan');
      expect(prior.store.getSnapshot().mode).toBe('plan');
      await f.ready();
      expect(f.fresh[0]?.policy()?.advertise?.('write_file')).toBe(false);
      f.command('continue after the refused replacement');
      await vi.waitFor(() => expect(prior.store.getSnapshot().state.turnCount).toBe(2));
      await f.ready();
      expect(f.props.controller.getSnapshot().session).toBe(prior);
      expect(prior.store.getSnapshot().state.turnCount).toBe(2);
      f.command('/exit');
      await vi.waitFor(() => expect(f.props.controller.getSnapshot().mode).toBe('home'));
    } finally {
      await f.close();
    }
  });

  it.each([false, true])(
    'malformed config refuses /models visibly without widening a retained host (chat=%s)',
    async (retained) => {
      const f = await fixture({ mode: 'auto', owned: retained });
      try {
        let prior: HomeChatSession | undefined;
        if (retained) {
          f.command('first');
          prior = await f.ready();
        }
        const selection = f.fresh[0]?.built.startingMode;
        const hook = f.fresh[0]?.policy()?.confirm;
        writeFileSync(f.configPath, '[preferences]\ndefault_mode="PRIVATE_INVALID_MODE"\n');
        // Both scopes now read all defaults on open. A failed read stops
        // selection before the form, including in a retained live chat.
        const popups = await openModelsPopup(f.props, { live: true });
        expect(popups.getSnapshot().frame?.steps[0]?.content).toMatchObject({
          kind: 'error',
          what: 'Could not read the chat settings.',
        });
        await vi.waitFor(() =>
          expect(
            f.stdout.frames.some((frame) =>
              plain(frame).includes('Could not read the chat settings.'),
            ),
          ).toBe(true),
        );
        expect(f.props.controller.getSnapshot().notice).toBeUndefined();
        popups.input('', { escape: true });
        expect(f.props.popups?.getSnapshot().open).toBe(false);
        expect(f.props.controller.getSnapshot().session).toBe(prior);
        expect(f.error()).toBeUndefined();
        expect(f.ownership?.registry.termination).toBeUndefined();
        expect(f.stdout.frames.map(plain).join(' ')).not.toContain('PRIVATE_INVALID_MODE');
        if (retained) {
          if (selection === undefined || hook === undefined)
            throw new Error('Missing retained auto policy');
          expect(() =>
            assertStartingModeDispatch(
              selection.authority,
              hook,
              'write_file',
              new Set(['write_file']),
            ),
          ).toThrow('revoked');
        }
      } finally {
        await f.close();
        if (f.ownership !== undefined) expect(f.ownership.registry.activeOwners).toBe(0);
      }
    },
  );
});

describe('Home hint acknowledgement through actual measured Ink output', () => {
  it.each([false, true])(
    'records only after complete displayed hint and rewrite disclosure (inline=%s)',
    async (inline) => {
      const f = await fixture({ hintShown: false, inline });
      try {
        f.command('first');
        const first = await f.ready();
        expect(f.hintFrames[0]).toBe(false);
        expect(f.rewriteFrames[0]).toBe(false);
        expect(f.hintRecorded()).toBe(true);
        expect(f.firstFrames.get(first)).toContain('ask mode');
        f.command('/clear');
        const fresh = await f.ready(first);
        expect(
          fresh.store
            .getSnapshot()
            .state.transcript.some((entry) => entry.text.startsWith('You started in ask mode.')),
        ).toBe(false);
      } finally {
        await f.close();
      }
    },
  );

  it('does not record a clipped one-row hint and retries only on a new visible activation', async () => {
    const f = await fixture({
      hintShown: false,
      beforeFreshReturn: (_built, attempt, resize) => {
        if (attempt === 1) resize(1);
      },
    });
    try {
      f.command('first');
      const first = await f.ready();
      expect(f.hintFrames).toEqual([]);
      expect(f.hintRecorded()).toBe(false);
      f.resize(30);
      await vi.waitFor(() => expect(f.stdout.frames.some(fullHint)).toBe(true));
      expect(f.hintRecorded()).toBe(false);
      f.command('/clear');
      await f.ready(first);
      expect(f.hintRecorded()).toBe(true);
    } finally {
      await f.close();
    }
  });

  it('does not record when the output closes during the actual hint paint', async () => {
    const f = await fixture({ hintShown: false });
    try {
      f.closeHintOutput();
      f.command('first');
      await f.outcome;
      expect(f.hintFrames[0]).toBe(false);
      expect(f.hintRecorded()).toBe(false);
      expect(String(f.error())).toContain('terminal output closed');
    } finally {
      await f.close();
    }
  });

  it('does not consume the hint in a background build discarded before active publication', async () => {
    const gate = deferred();
    const building = deferred();
    const f = await fixture({
      hintShown: false,
      beforeFreshReturn: async () => {
        building.release();
        await gate.promise;
      },
    });
    try {
      f.command('discard this build');
      await building.promise;
      expect(f.hintRecorded()).toBe(false);
      f.props.controller.handleKey('c', { ctrl: true });
      gate.release();
      await f.outcome;
      expect(f.publications).toEqual([]);
      expect(f.hintFrames).toEqual([]);
      expect(f.hintRecorded()).toBe(false);
    } finally {
      gate.release();
      await f.close();
    }
  });
});
