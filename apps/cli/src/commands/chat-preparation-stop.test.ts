import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { preparePermissionState } from '../engine/tool-host/fs-native-metadata.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  type DbClient,
  type SessionStore,
} from '@relavium/db';
import type { LlmRequest } from '@relavium/llm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createFsPathPolicy } from '../engine/tool-host/fs-policy.js';
import { noInstructions } from '../instructions/options.js';
import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession, buildResumedChatSession } from '../chat/session-host.js';
import { scriptedResolver, textTurn, toolUseTurn } from '../chat/test-support.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadChatConfig } from '../config/load.js';
import { resolveConfig } from '../config/resolve.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { captureIo } from '../test-support.js';
import { createChatLineHandler, chatCommand, chatResumeCommand, type ChatDriver } from './chat.js';

let cwd: string;
let home: string;
let client: DbClient;
let store: SessionStore;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-boundary-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-boundary-home-')));
  for (const key of ['HOME', 'USERPROFILE']) {
    saved.set(key, process.env[key]);
    process.env[key] = home;
  }
  client = createClient(join(home, '.relavium', 'history.db'));
  runMigrations(client.db);
  store = createSessionStore(client.db);
});

afterEach(() => {
  client.sqlite.close();
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

function latch() {
  let resolve = (): void => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

it.each([
  'standalone-chat',
  'home-chat',
  'immediate',
  'journal',
  'serialized',
  'missing session',
  'pending',
  'policy read',
  'different launch directory',
  'aliased workspace',
  'aliased edit',
  'aliased restore',
  'global link',
  'project link',
  ...(process.platform === 'win32' ? [] : ['file link']),
  'known',
  'unpriced',
])('user turn admission and explicit retry (%s)', async (phase) => {
  const alias = phase.startsWith('aliased ');
  const projectRoot = alias ? join(cwd, 'project') : cwd;
  const workspace = alias ? join(projectRoot, 'workspace') : cwd;
  if (alias) {
    mkdirSync(projectRoot);
    mkdirSync(join(cwd, 'real'));
    symlinkSync(join(cwd, 'real'), workspace, 'junction');
    mkdirSync(join(projectRoot, '.relavium'));
    writeFileSync(
      join(projectRoot, '.relavium', 'project.toml'),
      '[chat]\nmax_total_tokens = 17\n',
    );
  }
  const linked = phase.endsWith(' link');
  const project = phase === 'project link';
  const target = join(home, 'budget-source');
  const offline = join(home, 'temporarily-unavailable');
  const file = project ? 'project.toml' : 'config.toml';
  const selected = project ? join(cwd, '.relavium') : join(home, 'selection');
  const configPath = linked && !project ? join(selected, file) : undefined;
  const writeBudget = (cap: number) =>
    writeFileSync(
      join(target, file),
      (project ? '[chat]\nmax_total_tokens' : '[preferences]\nchat_max_total_tokens') +
        ' = ' +
        String(cap) +
        '\n',
    );
  if (linked) {
    mkdirSync(target);
    writeBudget(15);
    if (phase === 'file link') {
      mkdirSync(selected);
      symlinkSync(join(target, file), join(selected, file));
    } else symlinkSync(target, selected, 'junction');
  }
  const requests: LlmRequest[] = [];
  const providers = scriptedResolver(
    phase === 'home-chat' || phase === 'standalone-chat'
      ? [
          textTurn('earlier'),
          toolUseTurn('read', 'read_file'),
          [
            {
              type: 'error',
              error: { kind: 'auth', retryable: false, provider: 'openai', message: 'refused' },
            },
          ],
        ]
      : [textTurn('deliberate only'), textTurn('after checking')],
    'openai',
    (req) => requests.push(req),
  );
  const built = await buildChatSession({
    operatorHomeDir: home,
    undoConfig: resolveConfig({}).undo,
    requestContext: 'none',
    instructions: noInstructions,
    chat: {
      ...resolveConfig({}).chat,
      defaultProvider: 'openai',
      defaultModel: 'gpt-6.1-terra',
      reasoningEffort: 'max',
    },
    outputStoreFactory: () => Promise.resolve(undefined),
    agentRef: undefined,
    cwd: workspace,
    ...(alias ? { fsPolicy: createFsPathPolicy({ workspaceDir: workspace }) } : {}),
    projectConfigDir: alias ? join(projectRoot, '.relavium') : undefined,
    providers,
    now: Date.now,
    uuid: () => 'sess-dispatch',
  });
  const chat = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  let row = 0;
  const persister = createSessionPersister({
    usageStore: createSessionUsageStore(client.db),
    mode: 'fresh',
    attachUsageWriter: built.attachUsageWriter,
    governor: built.governor,
    attachDurabilityProbe: built.attachDurabilityProbe,
    attachEffectTurnAllocator: built.attachEffectTurnAllocator,
    store,
    handle: built.handle,
    sessionId: built.sessionId,
    agent: built.agent,
    context: built.context,
    now: Date.now,
    uuid: () => `row-dispatch-${String((row += 1))}`,
  });
  const { io } = captureIo();
  const handler = createChatLineHandler(
    {
      built,
      ...(linked || alias
        ? {
            startingModes: createStartingModeRuntime(
              loadChatConfig({ cwd: workspace, home, configPath }),
              true,
            ),
          }
        : {}),
      opened: { store, db: client.db, close: () => undefined },
      store: chat,
      persister,
      doctorProbes: { keychain: () => undefined, config: () => undefined, toolHost: {} },
    },
    {
      io: { ...io, stdoutIsTty: true, stdinIsTty: true },
      global: {
        cwd: phase === 'different launch directory' ? home : workspace,
        json: false,
        color: false,
        configPath,
        verbosity: 'normal',
      },
      surface: phase === 'standalone-chat' ? phase : 'home-chat',
    },
  );
  // The Home registers its view first. Standalone starts persistence first.
  if (phase === 'standalone-chat') persister.start();
  const unsubscribe = built.handle.subscribe((event) => chat.apply(event));
  try {
    persister.start();
    built.session.start();

    if (phase === 'home-chat' || phase === 'standalone-chat') {
      await handler.processLine('first');
      await handler.processLine('read it');
      expect(store.loadMessages(built.sessionId).at(-1)?.interruption?.reason).toBe('failed');
      chat.bindReviewVisibility(() => true);
      await handler.processLine('/details');
      chat.handleReviewInput('', { return: true });
      const fields = chat
        .getSnapshot()
        .review?.document?.preview.fields.map((field) => field.value);
      expect(fields).toContain('Earlier exchanges saved.');
      expect(fields).toContain('Saved through the stop.');
      expect(fields).toContain('Recorded calls  read_file x1');
      expect(requests).toHaveLength(3);
      return;
    }
    if (phase === 'immediate' || phase === 'journal' || phase === 'serialized') {
      const waiting = latch(),
        release = latch();
      if (built.undo === undefined) throw new Error('expected journal');
      if (phase !== 'immediate')
        vi.spyOn(built.undo.journal, 'openExisting').mockImplementationOnce(() => {
          waiting.resolve();
          return release.promise;
        });
      const first = handler.processLine('original');
      if (phase !== 'immediate') await waiting.promise;
      // A message waiting for the same turn slot cannot restart a stopped preparation.
      const second = phase === 'serialized' ? handler.processLine('waiting for slot') : undefined;
      handler.onAbort();
      release.resolve();
      await first;
      await second;
      expect(requests).toHaveLength(0);
      expect(store.loadFull(built.sessionId)?.messages).toHaveLength(0);
      await handler.processLine('deliberate');
      expect(requests).toHaveLength(1);

      return;
    }
    const notices = vi.spyOn(chat, 'notice');
    if (linked) {
      await handler.processLine('first');
      expect(requests).toHaveLength(1);
      await handler.processLine('/cost');
      expect(notices.mock.calls.at(-1)?.[0]).toContain('Next message paused');
      renameSync(target, offline);
      const paused = vi.fn();
      await handler.processLine('keep this draft', undefined, undefined, undefined, paused);
      expect(paused).toHaveBeenCalledWith(expect.objectContaining({ kind: 'hold' }));
      expect(requests).toHaveLength(1);
      await handler.processLine('/cost');
      expect(notices.mock.calls.at(-1)?.[0]).toContain('Cannot verify the token budget');
      renameSync(offline, target);
      writeBudget(30);
      await handler.processLine('/cost');
      expect(notices.mock.calls.at(-1)?.[0]).toContain('15 of 30 tokens used');
      expect(requests).toHaveLength(1);
      await handler.processLine('keep this draft');
      expect(requests).toHaveLength(2);
      return;
    }
    const dir = join(projectRoot, '.relavium');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'project.toml');
    const write = (limit: number) =>
      writeFileSync(path, '[chat]\nmax_total_tokens = ' + String(limit) + '\n');
    write(17);
    if (phase === 'policy read') writeFileSync(path, '[chat]\nmax_total_tokens = -5\n');
    const read = store.loadSessionCostBreakdown.bind(store);
    if (phase === 'missing session' || phase === 'pending') {
      vi.spyOn(store, 'loadSessionCostBreakdown').mockImplementationOnce((id, opts) => {
        const snapshot = read(id, opts);
        if (phase === 'missing session') {
          const { saved, ...noOwner } = snapshot;
          expect(saved).toBeDefined();
          return noOwner;
        }
        return { ...snapshot, coverage: { ...snapshot.coverage, pendingInvocations: 1 } };
      });
    }
    if (
      alias ||
      phase === 'known' ||
      phase === 'unpriced' ||
      phase === 'different launch directory'
    ) {
      if (alias) {
        expect(built.context.workingDir).toBe(join(cwd, 'real'));
        expect(loadChatConfig({ cwd: workspace, home }).config.chat.maxTotalTokens).toBe(17);
      }
      await handler.processLine('first');
      expect(requests).toHaveLength(1);
      const snapshot = read(built.sessionId, { includeSaved: true });
      expect(snapshot.saved).toEqual({ input: 10, output: 5 });
      write(15);
      if (phase === 'unpriced')
        vi.spyOn(store, 'loadSessionCostBreakdown').mockReturnValueOnce({
          ...snapshot,
          rows: snapshot.rows.map((row) => ({
            ...row,
            unpricedCalls: row.callCount,
            costMicrocents: 0,
          })),
        });
      const paused = vi.fn();
      await handler.processLine('held at dispatch', undefined, undefined, undefined, paused);
      expect(paused).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'reached', used: 15, cap: 15 }),
      );
      expect(requests).toHaveLength(1);
      await handler.processLine('at limit');
      expect(notices.mock.calls.at(-1)?.[0]).toContain('15 of 15 tokens used');
      await handler.processLine('/cost');
      expect(notices.mock.calls.at(-1)?.[0]).toContain('Next message paused');
      expect(requests).toHaveLength(1);
      if (alias) {
        const operator = handler.settings?.operator;
        if (!operator) throw new Error('Expected the live operator settings.');
        expect(operator.load().config.chat.maxTotalTokens).toBe(15);
        // Keep the same policy, lexical parent and configuration revision.
        // Only the identity of the live session's workspace changes.
        const original = '[preferences]\nchat_max_total_tokens = 15\n';
        const stage = () => {
          if (phase === 'aliased workspace') return;
          writeFileSync(operator.target, original, { mode: 0o600 });
          return phase === 'aliased edit'
            ? operator.prepare('preferences.chat_max_total_tokens', 30)
            : operator.prepareRestore();
        };
        if (phase === 'aliased restore') await preparePermissionState();
        const pending = stage();
        renameSync(workspace, join(projectRoot, 'original'));
        mkdirSync(workspace);
        if (pending) {
          expect(() => pending.publish()).toThrow();
          expect(readFileSync(operator.target, 'utf8')).toBe(original);
        }
        await handler.processLine('the launch directory changed');
        expect(notices.mock.calls.at(-1)?.[0]).toContain('Cannot verify the token budget');
        expect(requests).toHaveLength(1);
      }
      return;
    }
    await handler.processLine('blocked');
    expect(notices.mock.calls.at(-1)?.[0]).toContain('Cannot verify the token budget');
    expect(requests).toHaveLength(0);
    expect(store.loadFull(built.sessionId)?.messages).toHaveLength(0);
    write(17);
    await handler.processLine('/cost');
    expect(notices.mock.calls.at(-1)?.[0]).toContain('0 of 17 tokens used');
    expect(requests).toHaveLength(0);
    await handler.processLine('deliberate');
    expect(requests).toHaveLength(1);
  } finally {
    unsubscribe();
    await handler.closeDelegations();
    persister.close();
    built.session.cancel();
    await built.whenHostSafeToClose();
    await built.closeOutputStore?.();
    await built.closeMcp?.();
  }
});

const INERT_HOIST = {
  writeControl: (): void => undefined,
  lifecycle: {
    onProcessExit: (): (() => void) => () => undefined,
    onTerminationSignal: (): (() => void) => () => undefined,
    onInterrupt: (): (() => void) => () => undefined,
    setRawMode: (): void => undefined,
    exit: (): void => undefined,
  },
  jobControlLifecycle: {
    supported: false,
    onSuspend: (): (() => void) => () => undefined,
    onContinue: (): (() => void) => () => undefined,
    suspendSelf: (): void => undefined,
  },
} as const;

it.each(['switch', 'refresh', 'recovery', 'clear'] as const)(
  'keeps the launch policy on a live %s through a workspace alias',
  async (action) => {
    const root = join(cwd, 'policy');
    const alias = join(root, 'workspace');
    mkdirSync(join(root, '.relavium'), { recursive: true });
    mkdirSync(join(cwd, 'real'));
    symlinkSync(join(cwd, 'real'), alias, 'junction');
    writeFileSync(
      join(root, '.relavium', 'project.toml'),
      '[chat]\nmax_total_tokens = 15\ndelegation_child_max_total_tokens = 7\n',
    );
    let calls = 0,
      drives = 0,
      builds = 0,
      id = 0;
    const { io } = captureIo();
    const drive: ChatDriver = async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      if (drives++ === 0) {
        await ctx.processLine('first');
        expect(calls).toBe(1);
        if (action === 'clear') await ctx.processLine('/clear');
        else
          ctx.onReseat?.({
            modelId: 'claude-haiku-5-5',
            provider: 'anthropic',
            ...(action === 'refresh' || action === 'recovery'
              ? { refreshTools: 'ask' as const }
              : {}),
          });
        return { kind: ctx.stopReason() };
      }
      if (action === 'clear') await ctx.processLine('first after clearing');
      await ctx.processLine('over the ceiling');
      expect(calls).toBe(action === 'clear' ? 2 : 1);
      expect(ctx.settings?.operator?.load().config.chat.maxTotalTokens).toBe(15);
      return { kind: 'exit' };
    };
    const limits: (number | undefined)[] = [];
    await chatCommand(
      { agent: undefined },
      {
        io: { ...io, stdoutIsTty: true, stdinIsTty: true },
        global: {
          json: false,
          color: false,
          cwd: alias,
          configPath: undefined,
          verbosity: 'normal',
        },
        providers: scriptedResolver(
          [textTurn('one'), textTurn('two'), textTurn('three')],
          'anthropic',
          () => {
            calls++;
          },
        ),
        openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
        drive,
        ...INERT_HOIST,
        uuid: () => 'alias-' + String(id++),
        buildSession: (opts) => {
          limits.push(opts.chat.delegationChildMaxTotalTokens);
          return buildChatSession(opts);
        },
        buildResumedSession: async (opts) => {
          limits.push(opts.chat.delegationChildMaxTotalTokens);
          if (++builds === 1 && action === 'recovery') throw new Error('replacement unavailable');
          return buildResumedChatSession(opts);
        },
      },
    );
    expect(drives).toBe(2);
    expect(limits).toEqual(action === 'recovery' ? [7, 7, 7] : [7, 7]);
  },
);

it('refuses to build a driver with a missing link target instead of dropping the worker budget', () => {
  const target = join(cwd, 'policy');
  const hidden = join(cwd, 'unavailable');
  mkdirSync(target);
  writeFileSync(join(target, 'project.toml'), '[chat]\ndelegation_child_max_total_tokens = 7\n');
  symlinkSync(target, join(cwd, '.relavium'), 'junction');
  const runtime = createStartingModeRuntime(loadChatConfig({ cwd, home }), true);
  expect(runtime.forBuild(cwd).loaded.config.chat.delegationChildMaxTotalTokens).toBe(7);
  renameSync(target, hidden);
  expect(() => runtime.forBuild(cwd)).toThrow();
  renameSync(hidden, target);
  expect(runtime.forBuild(cwd).loaded.config.chat.delegationChildMaxTotalTokens).toBe(7);
});

it.each(['send', 'edit', 'restore'] as const)(
  'pins the saved directory at independent resume before %s',
  async (action) => {
    const workspace = join(cwd, 'saved');
    const project = action === 'send' ? workspace : cwd;
    mkdirSync(workspace);
    mkdirSync(join(project, '.relavium'));
    writeFileSync(join(project, '.relavium', 'project.toml'), '[chat]\nmax_total_tokens = 15\n');
    let calls = 0,
      id = 0;
    const { io } = captureIo();
    const base = {
      io: { ...io, stdoutIsTty: true, stdinIsTty: true },
      global: {
        cwd: workspace,
        json: false,
        color: false,
        configPath: undefined,
        verbosity: 'normal',
      } as const,
      providers: scriptedResolver(
        [textTurn('first'), textTurn('must remain unused')],
        'anthropic',
        () => {
          calls++;
        },
      ),
      openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
      ...INERT_HOIST,
      uuid: () => 'session-' + String(id++),
    };
    await chatCommand(
      { agent: undefined },
      {
        ...base,
        drive: async (ctx) => {
          ctx.startSession();
          await ctx.onActivated?.(() => !ctx.shouldStop());
          await ctx.processLine('first');
          expect(calls).toBe(1);
          return { kind: 'exit' };
        },
      },
    );
    const sessionId = store.listSessions()[0]?.id;
    if (!sessionId) throw new Error('Expected a saved conversation.');
    let resumed = false;
    await chatResumeCommand(
      { sessionId },
      {
        ...base,
        global: { ...base.global, cwd },
        drive: async (ctx) => {
          ctx.startSession();
          await ctx.onActivated?.(() => !ctx.shouldStop());
          const settings = ctx.settings?.operator;
          if (!settings) throw new Error('Expected resumed settings.');
          expect(settings.load().config.chat.maxTotalTokens).toBe(15);
          await ctx.processLine('already at the limit');
          expect(calls).toBe(1);
          const original = '[preferences]\nchat_max_total_tokens = 15\n';
          if (action !== 'send') writeFileSync(settings.target, original, { mode: 0o600 });
          if (action === 'restore') await preparePermissionState();
          const pending =
            action === 'restore'
              ? settings.prepareRestore()
              : action === 'edit'
                ? settings.prepare('preferences.chat_max_total_tokens', 30)
                : undefined;
          renameSync(workspace, join(cwd, 'moved'));
          mkdirSync(workspace);
          if (pending) {
            expect(() => pending.publish()).toThrow();
            expect(readFileSync(settings.target, 'utf8')).toBe(original);
          }
          await ctx.processLine('same spelling, different directory');
          expect(calls).toBe(1);
          expect(() => settings.load()).toThrow();
          resumed = true;
          return { kind: 'exit' };
        },
      },
    );
    expect(resumed).toBe(true);
  },
);
