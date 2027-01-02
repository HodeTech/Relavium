import {
  claimSessionWriter,
  reserveHistoryWriter,
  sessionWriterHeld,
} from '../history/session-writer.js';
import { queueDraft } from '../render/tui/queue-host.js';
import { createCliInvocation } from '../process/invocation.js';
import { noInstructions } from '../instructions/options.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { witnessNativeToolProcess } from './native-forwarding.test-support.js';
import { appendGrant, fingerprint, resolveStdioSpawn } from '../engine/mcp-consent.js';
import { mcpConsentPath } from '../engine/mcp-consent-gate.js';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import type { SessionStreamHandleEvent } from '@relavium/core';
import {
  estimateRequestTokens,
  makeLlmError,
  type LlmRequest,
  type ProviderId,
  type StreamChunk,
} from '@relavium/llm';
import {
  createClient,
  createChatHistoryStore,
  createEffectJournalStore,
  createModelCatalogStore,
  createProviderStore,
  modelCatalog,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  type Db,
  type DbClient,
} from '@relavium/db';
import { eq } from 'drizzle-orm';
import { startMcpClient as realStartMcpClient, type McpConnection } from '@relavium/mcp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'ink';
import { createElement } from 'react';

import { applyChatMode, makeChatModeEnv } from '../chat/chat-mode-host.js';
import { DEFAULT_CHAT_MODEL } from '../chat/default-agent.js';
import { NOT_WIRED_MARK } from '../render/tui/agent-sheet.js';
import type { DoctorProbes } from '../chat/doctor.js';
import {
  ABORTED_EFFECT_ATTENTION_NOTICE,
  buildChatSession,
  buildResumedChatSession,
} from '../chat/session-host.js';
import {
  scriptedProvider,
  scriptedResolver,
  stop,
  textTurn,
  captureAnthropicTextTurns,
  toolUseTurn,
  unresolvedResolver,
} from '../chat/test-support.js';
import { resolveConfig, type ResolvedChatConfig } from '../config/resolve.js';
import { startDisplay } from '../render/surface-display.js';
import { globalConfigDir } from '../config/paths.js';
import { prepareOperatorSetting } from '../config/write.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import type { GlobalOptions } from '../process/options.js';
import { ChatApp } from '../render/tui/chat-ink.js';
import { selectChatDriver } from './chat-driver.js';
import { createChatStore, type ChatStoreController } from '../render/tui/chat-store.js';
import { toolReviewPage } from '../render/tui/tool-review-model.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { MAX_CATALOG_FILES } from '../workflows/catalog.js';
import { formatTurnSummary, errorRecoveryHint } from '../render/tui/chat-projection.js';
import { captureIo, parseNdjson, OwnedTtyInput, OwnedTtyOutput } from '../test-support.js';
import { processIo } from '../process/io.js';
import {
  DISABLE_MOUSE,
  ENABLE_MOUSE,
  ENTER_ALT_SCREEN,
  EXIT_ALT_SCREEN,
} from '../render/alt-screen.js';
import {
  chatCommand,
  chatIsInteractive,
  chatResumeCommand,
  driveJson,
  drivePlain,
  makePlainPrinter,
  type ChatCommandDeps,
  type ChatDriveContext,
  type ChatDriver,
  type ChatResumeCommandDeps,
} from './chat.js';

const EMPTY_CHAT: ResolvedChatConfig = {
  defaultMode: 'ask',
  defaultModeSource: 'fallback',
  defaultModel: undefined,
  defaultProvider: undefined,
  fsScope: undefined,
  maxTurns: undefined,
  maxMessages: undefined,
  autoCompact: undefined,
  compactThreshold: undefined,
  maxCostMicrocents: undefined,
  maxTokens: undefined,
  onExceed: undefined,
  strictCostCap: false,
  allowedCommands: undefined,
  allowedCommandGlobs: undefined,
  reasoningEffort: undefined,
};

const HOME_ENV_VARS = ['HOME', 'USERPROFILE'] as const;

/** The label `/agent` shows for the file the catalog-agent tests bind: relative to the working directory, never absolute. */
const AGENT_LABEL = join('.relavium', 'agents', 'checker.agent.yaml');
const escapeForRegExp = (text: string): string =>
  text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

function globalOptions(cwd: string): GlobalOptions {
  return { json: false, color: false, cwd, configPath: undefined, verbosity: 'normal' };
}

function writeOutputEstimate(cwd: string): void {
  mkdirSync(join(cwd, '.relavium'), { recursive: true });
  writeFileSync(join(cwd, '.relavium', 'project.toml'), '[defaults]\nmax_tokens_estimate = 17\n');
}

/** Where `/export` writes (MVP-A3): the project's workflows/ under the session title's slug. */
function exportedAt(cwd: string, slug: string): string {
  return join(cwd, '.relavium', 'workflows', `${slug}.relavium.yaml`);
}

/** Make `/export` refuse deterministically: `.relavium/workflows` is a FILE, so the catalog cannot be read. */
function blockWorkflowsDir(cwd: string): void {
  mkdirSync(join(cwd, '.relavium'), { recursive: true });
  writeFileSync(join(cwd, '.relavium', 'workflows'), '');
}

/** A headless driver that feeds a fixed line list through the command core (no TTY / ink). */
function linesDriver(lines: readonly string[], afterStart?: () => void): ChatDriver {
  return async (ctx) => {
    ctx.startSession();
    afterStart?.(); // what the operator does between the session going live and the first command
    await ctx.onActivated?.(() => !ctx.shouldStop()); // a real driver activates after wiring its subscription
    for (const line of lines) {
      await ctx.processLine(line);
      if (ctx.shouldStop()) break;
    }
    return { kind: ctx.stopReason() }; // 'exit' for a normal /exit/EOF; 'clear' if a /clear ran (ADR-0062 §7)
  };
}

/**
 * An --agent file declaring one stdio MCP server. The injected `startMcpClient` never spawns it — but the
 * ADR-0084 consent gate RESOLVES the declared command against the ambient PATH before deciding, so the
 * command names a real binary and each test injects a gate that decides nothing. The gate's own behaviour
 * is pinned in `mcp-consent-gate.test.ts`; these are about routing and teardown.
 */
const MCP_AGENT_YAML = [
  'id: mcpcoder',
  'provider: anthropic',
  'model: claude-sonnet-4-6',
  'system_prompt: You are a coder.',
  'mcp_servers:',
  '  - id: fs',
  '    transport: stdio',
  '    command: node',
].join('\n');

/** A fake MCP connection whose `close` counts teardowns; `read` is allowed, `danger` is dropped (skip note). */
function mcpConn(): { conn: McpConnection; closed: () => number } {
  let n = 0;
  const conn: McpConnection = {
    listTools: () =>
      Promise.resolve([
        { name: 'read', inputSchema: { type: 'object' } },
        { name: 'danger', inputSchema: { type: 'object' } },
      ]),
    callTool: () => Promise.resolve({ content: [], isError: false }),
    close: () => {
      n += 1;
      return Promise.resolve();
    },
  };
  return { conn, closed: () => n };
}

// Seed a model into `model_catalog` (+ its provider row for the FK) so ADR-0059 attribution can resolve the model
// STRING → the catalog row UUID. Returns that UUID (the `session_messages.model_id` FK target to assert against).
let seedCatalogN = 0;
function seedCatalogModel(db: Db, provider: ProviderId, modelId: string): string {
  const storeDeps = {
    uuid: () => `cat-${provider}-${seedCatalogN++}`,
    now: () => Date.parse('2026-06-25T00:00:00.000Z'),
  };
  const providerRow = createProviderStore(db, storeDeps).upsert({
    name: provider,
    displayName: provider,
    baseUrl: 'https://api.anthropic.com',
  });
  const catalog = createModelCatalogStore(db, storeDeps);
  catalog.upsert({
    providerId: providerRow.id,
    modelId,
    displayName: modelId,
    contextWindowTokens: 200_000,
    maxOutputTokens: 8_192,
  });
  const id = catalog.catalogIdByModelId(modelId);
  if (id === undefined) throw new Error(`catalog seed failed for ${modelId}`);
  return id;
}

/** Make the 2.6.F Step-4b-3 alt-buffer hoist INERT in an interactive-TTY test: no real DECSET-1049 writes to
 *  `process.stdout`, no real `process.on('exit')`/SIGTERM/SIGHUP/SIGQUIT handlers — so a full-screen-by-default
 *  session (`DEFAULT_ALT_SCREEN=true`) never flips the test's terminal nor hijacks the vitest process lifecycle. */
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

/** Like {@link INERT_HOIST} but RECORDS the control-sequence writes (still never touching the real fd) so a test can
 *  assert WHETHER the hoist entered the alt buffer — pinning `runReplLoop`'s `altActive` derivation, the single wiring
 *  the whole flicker fix depends on, which the fully-inert `INERT_HOIST` cannot observe (Step-4b-3 Sonnet review). */
function recordingHoist(): {
  hoist: {
    writeControl: (s: string) => void;
    lifecycle: typeof INERT_HOIST.lifecycle;
    jobControlLifecycle: typeof INERT_HOIST.jobControlLifecycle;
  };
  writes: string[];
} {
  const writes: string[] = [];
  return {
    writes,
    hoist: {
      writeControl: (s: string) => {
        writes.push(s);
      },
      lifecycle: INERT_HOIST.lifecycle,
      jobControlLifecycle: INERT_HOIST.jobControlLifecycle,
    },
  };
}

describe('chatCommand', () => {
  let cwd: string;
  let home: string;
  let client: DbClient;
  const savedHome = new Map<string, string | undefined>();

  beforeEach(() => {
    cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-chat-cwd-')));
    home = mkdtempSync(join(tmpdir(), 'relavium-chat-home-'));
    // os.homedir() reads HOME (POSIX) / USERPROFILE (Windows) — override BOTH so config load is hermetic.
    for (const v of HOME_ENV_VARS) {
      savedHome.set(v, process.env[v]);
      process.env[v] = home;
    }
    client = createClient(':memory:');
    runMigrations(client.db);
  });
  afterEach(() => {
    client.sqlite.close();
    for (const v of HOME_ENV_VARS) {
      const prev = savedHome.get(v);
      if (prev === undefined) delete process.env[v];
      else process.env[v] = prev;
    }
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  function deps(
    lines: readonly string[],
    scripts: StreamChunk[][],
    extra: Partial<ChatCommandDeps> = {},
  ) {
    const { io, out, err } = captureIo();
    let tick = Date.parse('2026-06-25T00:00:00.000Z');
    let id = 0;
    const store = createSessionStore(client.db);
    const d: ChatCommandDeps = {
      io,
      global: globalOptions(cwd),
      providers: scriptedResolver(scripts),
      openSessionStore: () => ({
        store,
        db: client.db,
        ...(client.sqlite.memory
          ? {}
          : { claimSessionWriter: (id: string) => claimSessionWriter(home, id) }),
        close: () => undefined,
      }),
      drive: linesDriver(lines),
      now: () => tick++,
      uuid: () => `id-${id++}`,
      ...extra,
    };
    // The first uuid() mints the sessionId; ids advance from there for the persisted messages.
    return { d, out, err, store, sessionId: 'id-0' };
  }

  it('inspects receipts in plain chat without dispatch or combined release', async () => {
    const { d, err, store, sessionId } = deps(
      ['/cost --receipts', '/cost --receipts --release', '/exit'],
      [],
    );
    const release = vi.spyOn(store, 'releaseSessionConservativeCommitments');
    await chatCommand({ agent: undefined }, d);
    expect(err()).toContain('No open USD receipts');
    expect(err()).toContain('Nothing was released');
    expect(release).not.toHaveBeenCalled();
    expect(store.loadMessages(sessionId)).toHaveLength(0);
  });
  it('runs a one-turn chat, persists the exchange, and exits 4 on /exit', async () => {
    const { d, store, sessionId } = deps(['hello', '/exit'], [textTurn('hi there')]);
    const code = await chatCommand({ agent: undefined }, d);
    expect(code).toBe(EXIT_CODES.chatEnded);

    const full = store.loadFull(sessionId);
    expect(full?.session.status).toBe('ended'); // /exit cancels ⇒ the terminal marks it ended
    expect(full?.session.agentSlug).toBe('relavium-chat'); // the built-in default agent
    expect(full?.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(full?.messages[1]?.content[0]).toEqual({ type: 'text', text: 'hi there' });
  });

  it.each([true, false])(
    'offers the optional workflow-export hint once (preference %s)',
    async (enabled) => {
      prepareOperatorSetting('preferences.export_hint', enabled, { cwd, home }).publish();
      const { d } = deps([], [textTurn('first answer'), textTurn('second answer')]);
      const notices: string[] = [];
      await chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          io: { ...d.io, stdinIsTty: true, stdoutIsTty: true },
          drive: async (ctx) => {
            const off = ctx.handle.subscribe((event) => ctx.store.apply(event));
            ctx.setAnnouncer?.((text) => notices.push(text));
            try {
              ctx.startSession();
              await ctx.onActivated?.(() => !ctx.shouldStop());
              await ctx.processLine('first question');
              await ctx.processLine('second question');
              expect(
                notices.filter((text) => text.includes('Save a workflow scaffold with /export')),
              ).toHaveLength(enabled ? 1 : 0);
              await ctx.processLine('/exit');
              return { kind: ctx.stopReason() };
            } finally {
              ctx.setAnnouncer?.(undefined);
              off();
            }
          },
        },
      );
    },
  );

  it('prints one literal turn on a TTY, without reading an open stdin or mounting the REPL', async () => {
    const input = new PassThrough();
    const drive = vi.fn(linesDriver([]));
    const { d, out, err, store, sessionId } = deps([], [textTurn('final answer')], { drive });
    try {
      const code = await chatCommand(
        { agent: undefined, print: '/help', noInstructions: true },
        { ...d, io: { ...d.io, stdin: input, stdinIsTty: true, stdoutIsTty: true } },
      );
      expect(code).toBe(EXIT_CODES.success);
      expect(drive).not.toHaveBeenCalled();
      expect(out()).toBe('final answer\n');
      expect(err()).toContain('15 tokens · Est. $');
      expect(err()).toContain(`session ${sessionId}`);
      expect(store.loadFull(sessionId)?.messages[0]?.content[0]).toEqual({
        type: 'text',
        text: '/help',
      });
      expect(store.loadFull(sessionId)?.session.status).toBe('ended');
      expect(input.readableEnded).toBe(false);
    } finally {
      input.destroy();
    }
  });

  it('keeps stdout as NDJSON and closes a print session once after a stdin prompt', async () => {
    const { d, out, store, sessionId } = deps([], [textTurn('done')]);
    expect(
      await chatCommand(
        { agent: undefined, print: '-', noInstructions: true },
        {
          ...d,
          global: { ...d.global, json: true },
          io: { ...d.io, stdin: Readable.from([Buffer.from('!review')]) },
        },
      ),
    ).toBe(EXIT_CODES.success);
    const types = parseNdjson(out()).map((event) => event['type']);
    expect(types.slice(0, 3)).toEqual([
      'session:started',
      'session:context_loaded',
      'session:turn_started',
    ]);
    expect(types.at(-1)).toBe('session:cancelled');
    expect(types.filter((type) => type === 'session:cancelled')).toHaveLength(1);
    expect(store.loadFull(sessionId)?.messages[0]?.content[0]).toEqual({
      type: 'text',
      text: '!review',
    });
  });

  it.each([2, 15, 1])(
    'keeps signal %i classification while a print turn streams',
    async (signo) => {
      const f = invocationFixture();
      const { d, out, store, sessionId } = deps([], []);
      const base = scriptedProvider([]);
      let interrupt: (() => void) | undefined;
      let terminate: ((signo: number) => void) | undefined;
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      // Synchronize with publication, regardless of how long startup took.
      let published = (): void => undefined;
      const token = new Promise<void>((resolve) => {
        published = resolve;
      });
      const done = chatCommand(
        { agent: undefined, print: 'stream a token', noInstructions: true },
        {
          ...d,
          io: {
            ...d.io,
            writeOut(text) {
              d.io.writeOut(text);
              if (text.includes('initial token')) published();
            },
          },
          invocation: f.invocation,
          global: { ...d.global, json: true },
          lifecycle: {
            ...INERT_HOIST.lifecycle,
            onInterrupt: (callback) => {
              interrupt = callback;
              return () => {
                interrupt = undefined;
              };
            },
            onTerminationSignal: (callback) => {
              terminate = callback;
              return () => {
                terminate = undefined;
              };
            },
          },
          providers: {
            keyFor: () => 'fixture',
            resolveProvider: () => ({
              ...base,
              async *stream() {
                yield { type: 'text_delta', text: 'initial token' };
                await held;
              },
            }),
          },
        },
      );
      try {
        await Promise.race([token, done]);
        expect(out()).toContain('initial token');
        if (signo === 2) {
          expect(interrupt).toBeDefined();
          interrupt?.();
        } else {
          expect(terminate).toBeDefined();
          terminate?.(signo);
        }
        const types = parseNdjson(out()).map((event) => event['type']);
        if (signo === 2) expect(types.at(-1)).toBe('session:cancelled');
        expect(types.filter((type) => type === 'session:cancelled')).toHaveLength(
          signo === 2 ? 1 : 0,
        );
        expect(f.registry.observations.exitCode()).toBe(128 + signo);
        expect(store.loadFull(sessionId)?.session.status).toBe('ended');
      } finally {
        release();
        await done;
      }
      expect(f.registry.observations.exitCode()).toBe(128 + signo);
    },
  );

  it('keeps routine context delivery off quiet print stderr', async () => {
    const { d, out, err } = deps([], [textTurn('done')]);
    expect(
      await chatCommand(
        { agent: undefined, print: 'hello', noInstructions: true },
        { ...d, global: { ...d.global, verbosity: 'quiet' } },
      ),
    ).toBe(EXIT_CODES.success);
    expect(out()).toBe('done\n');
    expect(err()).not.toContain('Workspace context sent');
    expect(err()).not.toContain('cost ');
  });

  it('keeps the explicit instruction-trust disclosure in quiet print', async () => {
    mkdirSync(join(cwd, '.git'));
    writeFileSync(join(cwd, 'AGENTS.md'), 'A public instruction fixture.');
    const { d, out, err } = deps([], [textTurn('done')]);
    expect(
      await chatCommand(
        { agent: undefined, print: 'hello', trustInstructions: true },
        { ...d, global: { ...d.global, verbosity: 'quiet' } },
      ),
    ).toBe(EXIT_CODES.success);
    expect(out()).toBe('done\n');
    expect(err()).toContain('Instructions loaded without asking (--trust-instructions).');
    expect(err()).not.toContain('Workspace context sent');
  });

  it('preserves an unpriced live provider and its history attribution when a flagged print session resumes', async () => {
    const config = globalConfigDir(home);
    mkdirSync(config, { recursive: true });
    const file = createClient(join(config, 'history.db'));
    const modelId = 'provider-collision-fixture';
    try {
      runMigrations(file.db);
      const seed = { now: () => 0, uuid: randomUUID };
      const endpoints = createProviderStore(file.db, seed);
      const openai = endpoints.upsert({
        name: 'openai',
        displayName: 'OpenAI',
        baseUrl: 'https://api.openai.com',
      });
      const deepseek = endpoints.upsert({
        name: 'deepseek',
        displayName: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com',
      });
      const catalog = createModelCatalogStore(file.db, seed);
      catalog.upsert({
        providerId: openai.id,
        modelId,
        displayName: modelId,
        contextWindowTokens: 100_000,
        maxOutputTokens: 10_000,
        source: 'user',
        inputCostPerMtokMicrocents: 100_000_000,
        outputCostPerMtokMicrocents: 200_000_000,
      });
      catalog.replaceProviderModels(deepseek.id, [{ modelId, displayName: modelId }], 0);
      const deepseekRow = file.db
        .select({ id: modelCatalog.id })
        .from(modelCatalog)
        .where(eq(modelCatalog.providerId, deepseek.id))
        .get();
      if (deepseekRow === undefined) throw new Error('Missing DeepSeek fixture');
      const store = createSessionStore(file.db);
      const openSessionStore = () => ({ store, db: file.db, close: () => undefined });
      // Explicit compatibility for an unbound historical ID. Never infer this provider.
      const providers = {
        ...scriptedResolver([textTurn('first'), textTurn('next')], 'deepseek'),
        availability: () =>
          ({
            status: 'usable',
            source: { kind: 'standard-env', name: 'DEEPSEEK_API_KEY' },
            keychainHealth: 'available',
          }) as const,
      };
      const { d, out, sessionId } = deps([], [], { openSessionStore, providers });
      const global = { ...d.global, json: true };
      expect(
        await chatCommand(
          {
            agent: undefined,
            model: modelId,
            provider: 'deepseek',
            print: 'one',
            noInstructions: true,
          },
          { ...d, global },
        ),
      ).toBe(EXIT_CODES.success);
      expect(
        await chatResumeCommand(
          { sessionId, noInstructions: true },
          {
            ...d,
            global,
            drive: linesDriver(['two', '/exit']),
          },
        ),
      ).toBe(EXIT_CODES.chatEnded);
      const usage = parseNdjson(out()).filter((event) => event['type'] === 'cost:updated');
      expect(usage).toHaveLength(1);
      expect(usage[0]).toMatchObject({ priced: false, costMicrocents: 0 });
      const saved = store.loadFull(sessionId);
      expect(saved?.session).toMatchObject({ totalCostMicrocents: 0, modelId: deepseekRow.id });
      expect(
        saved?.messages.filter((entry) => entry.role === 'assistant').map((entry) => entry.modelId),
      ).toEqual([deepseekRow.id, deepseekRow.id]);
    } finally {
      file.sqlite.close();
    }
  });

  it('omits preliminary prose and refuses governed tools even when print was run on a TTY', async () => {
    const requests: LlmRequest[] = [];
    const scripts = [
      [{ type: 'text_delta' as const, text: 'preliminary' }, ...toolUseTurn('test', 'run_command')],
      textTurn('read-only answer'),
    ];
    const { d, out, err } = deps([], scripts, {
      providers: scriptedResolver(scripts, 'anthropic', (request) => requests.push(request)),
    });
    expect(
      await chatCommand(
        { agent: undefined, print: 'read the project', noInstructions: true },
        { ...d, io: { ...d.io, stdinIsTty: true, stdoutIsTty: true } },
      ),
    ).toBe(EXIT_CODES.success);
    expect(requests[0]?.tools?.map((tool) => tool.name)).not.toContain('run_command');
    expect(requests[0]?.tools?.map((tool) => tool.name)).not.toContain('ask_user');
    expect(out()).toBe('read-only answer\n');
    expect(err()).not.toContain('preliminary');
  });

  it('refuses an oversized stdin prompt before getting credentials or building a session', async () => {
    const resolveKeys = vi.fn(() => ({}));
    const { d, out } = deps([], [], { resolveKeys });
    await expect(
      chatCommand(
        { agent: undefined, print: '-' },
        { ...d, io: { ...d.io, stdin: Readable.from([Buffer.alloc(1024 * 1024 + 1, 97)]) } },
      ),
    ).rejects.toThrow('the prompt from standard input exceeds 1 MiB');
    expect(resolveKeys).not.toHaveBeenCalled();
    expect(out()).toBe('');
  });

  it.each([
    { model: 'CLAUDE-SONNET-4-6', provider: 'anthropic' as const },
    { model: 'anthropic/claude-sonnet-4-6' },
  ])(
    'admits a known offline model $model and refuses unknown entries before key lookup',
    async (selection) => {
      const resolveKeys = vi.fn(() => ({}));
      const { d, store, sessionId } = deps([], [textTurn('ready')], { resolveKeys });
      await expect(
        chatCommand({ agent: undefined, model: 'not-in-catalog', print: 'hello' }, d),
      ).rejects.toThrow('no model matches this selection');
      expect(resolveKeys).not.toHaveBeenCalled();
      expect(store.loadFull(sessionId)).toBeUndefined();
      expect(existsSync(join(home, '.relavium', 'history.db'))).toBe(false);
      expect(
        await chatCommand(
          {
            agent: undefined,
            ...selection,
            print: 'hello',
            noInstructions: true,
          },
          d,
        ),
      ).toBe(EXIT_CODES.success);
      expect(resolveKeys).toHaveBeenCalledOnce();
      expect(store.loadFull(sessionId)?.session.status).toBe('ended');
    },
  );

  it.each(['authored fallback', 'configured provider', 'retained default'] as const)(
    'refuses a disconnected %s before automatic interactive setup',
    async (source) => {
      const agent =
        source === 'authored fallback' ? join(cwd, 'inactive-fallback.agent.yaml') : undefined;
      if (agent === undefined) {
        const configDir = join(home, '.relavium');
        mkdirSync(configDir, { recursive: true });
        const provider =
          source === 'configured provider' ? 'default_provider = "example-relay"\n' : '';
        writeFileSync(
          join(configDir, 'config.toml'),
          `[preferences]\n${provider}default_model = "example/Exact-Model"\n`,
        );
        if (source === 'retained default') {
          const history = createClient(join(configDir, 'history.db'));
          try {
            runMigrations(history.db);
            const storeDeps = { uuid: randomUUID, now: Date.now };
            const registered = createProviderStore(history.db, storeDeps).upsert({
              name: 'example-relay',
              displayName: 'Fixture relay',
              baseUrl: 'https://example.com/v1',
            });
            createModelCatalogStore(history.db, storeDeps).replaceProviderModels(
              registered.id,
              [{ modelId: 'example/Exact-Model', displayName: 'Fixture model' }],
              1,
            );
          } finally {
            history.sqlite.close();
          }
        }
      } else {
        writeFileSync(
          agent,
          MCP_AGENT_YAML +
            '\nfallback_chain: [{ provider: example-relay, model: example/Exact-Model, max_attempts: 1 }]\n',
        );
      }
      const hasKey = vi.fn(() => true);
      const prepareInteractiveSetup = vi.fn(() =>
        Promise.resolve({ status: 'ready' as const, changed: false }),
      );
      const { d, store, sessionId } = deps([], [], {
        providers: { ...scriptedResolver([textTurn('unused')]), hasKey },
        resolveKeys: () => ({ prepareInteractiveSetup }),
      });
      await expect(
        chatCommand(
          { agent },
          { ...d, ...INERT_HOIST, io: { ...d.io, stdinIsTty: true, stdoutIsTty: true } },
        ),
      ).rejects.toThrow(
        source === 'retained default'
          ? /The exact model selection is unavailable/u
          : /'example-relay' has no active connection/u,
      );
      expect(prepareInteractiveSetup).not.toHaveBeenCalled();
      expect(hasKey).not.toHaveBeenCalled();
      expect(store.loadFull(sessionId)).toBeUndefined();
    },
  );

  it('refuses authored stdio in print mode before running an MCP consent gate', async () => {
    const agentRef = join(cwd, 'stdio.agent.yaml');
    writeFileSync(agentRef, MCP_AGENT_YAML);
    const startMcpClient = vi.fn(realStartMcpClient);
    const { d, out, store, sessionId } = deps([], [], {
      buildSession: (opts) => buildChatSession({ ...opts, startMcpClient }),
    });
    await expect(chatCommand({ agent: agentRef, print: 'hello' }, d)).rejects.toThrow(
      'print mode does not allow agent-declared stdio MCP servers',
    );
    expect(startMcpClient).not.toHaveBeenCalled();
    expect(store.loadFull(sessionId)).toBeUndefined();
    expect(out()).toBe('');
  });

  it('keeps no-Ink job-control custody while the old host cleanup remains pending', async () => {
    const f = invocationFixture();
    const { d, out } = deps([], []);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const joiningHost = vi.fn(() => held);
    let suspend: (() => void) | undefined;
    let continuation: (() => void) | undefined;
    const selfStop = vi.fn(() => continuation?.());
    const done = chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        invocation: f.invocation,
        io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
        jobControlLifecycle: {
          supported: true,
          onSuspend: (callback) => {
            suspend = callback;
            return () => {
              if (suspend === callback) suspend = undefined;
            };
          },
          onContinue: (callback) => {
            continuation = callback;
            return () => {
              if (continuation === callback) continuation = undefined;
            };
          },
          suspendSelf: selfStop,
        },
        buildSession: async (options) => ({
          ...(await buildChatSession(options)),
          whenHostSafeToClose: joiningHost,
        }),
        drive: async (ctx) => {
          ctx.startSession();
          await ctx.processLine('/exit');
          return { kind: 'exit' };
        },
      },
    );
    try {
      // Both the mounted session and the gap can have three owners and
      // a suspend callback. Wait for the old host join after the handoff.
      await vi.waitFor(() => expect(joiningHost).toHaveBeenCalled());
      expect(f.registry.activeOwners).toBe(3);
      await vi.waitFor(() =>
        expect(suspend, 'CHAT_JOB_CUSTODY_DURING_OLD_HOST_JOIN').toBeTypeOf('function'),
      );
      suspend?.();
      await vi.waitFor(() => {
        expect(selfStop).toHaveBeenCalledOnce();
        expect(out()).toContain(EXIT_ALT_SCREEN);
        expect(out().split(ENTER_ALT_SCREEN)).toHaveLength(3); // Initial enter and reversible gap reclaim.
      });
    } finally {
      release();
    }
    expect(await done).toBe(EXIT_CODES.chatEnded);
    expect(f.registry.activeOwners).toBe(0);
  });

  it('owns a real SQLite chat turn through host retirement before the shared DB tail', async () => {
    const f = invocationFixture();
    const { d, store, sessionId } = deps(['hello', '/exit'], [textTurn('owned reply')]);
    const close = vi.fn(() => {
      expect(f.registry.activeOwners, 'CHAT_NATIVE_HOST_RETIRES_BEFORE_SHARED_DB').toBe(1);
    });
    const result = await chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        invocation: f.invocation,
        openSessionStore: () => ({ store, db: client.db, close }),
        buildSession: (options) => {
          expect(options.workOwner).toBeDefined();
          expect(options.workOwner?.invocation).toBe(f.invocation);
          return buildChatSession(options);
        },
        drive: async (ctx) => {
          expect(ctx.workOwner?.invocation).toBe(f.invocation);
          expect(ctx.subscribeInterrupt).toBeDefined();
          return linesDriver(['hello', '/exit'])(ctx);
        },
      },
    );
    expect(result).toBe(4);
    expect(store.loadFull(sessionId)?.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
    ]);
    expect(close).toHaveBeenCalledOnce();
    expect(f.registry.activeOwners).toBe(0);
    expect(f.exit).not.toHaveBeenCalled();
  });

  it('observes an escaping driver fault before held actual-host cleanup and keeps the shared DB open', async () => {
    const f = invocationFixture();
    const { d, store } = deps([], []);
    const primary = new Error('PRIVATE_OWNED_DRIVER_FAULT');
    let release: () => void = () => undefined;
    const safe = new Promise<void>((resolve) => {
      release = resolve;
    });
    const close = vi.fn();
    const run = chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        invocation: f.invocation,
        openSessionStore: () => ({ store, db: client.db, close }),
        buildSession: async (options) => ({
          ...(await buildChatSession(options)),
          whenHostSafeToClose: () => safe,
        }),
        drive: () => {
          throw primary;
        },
      },
    );
    const refused = expect(run).rejects.toBe(primary);
    await vi.waitFor(() => expect(f.registry.budget.deadline()).toBe(3000));
    expect(close, 'CHAT_DRIVER_FAULT_PRECEDES_HELD_HOST_JOIN').not.toHaveBeenCalled();
    expect(f.registry.observations.exitCode()).toBe(9);
    release();
    await refused;
    expect(close).toHaveBeenCalledOnce();
    expect(f.registry.activeOwners).toBe(0);
  });

  it('routes chat SIGTSTP/SIGCONT through reversible job control, never the termination lifecycle (G0)', async () => {
    const { d } = deps([], [textTurn('unused')]);
    const writes: string[] = [];
    const exit = vi.fn();
    const setRawMode = vi.fn();
    const suspendSelf = vi.fn();
    let onSuspendSignal: () => void = () => undefined;
    let onContinueSignal: () => void = () => undefined;
    const drive: ChatDriver = async (ctx) => {
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      onContinueSignal(); // stray SIGCONT: no terminal teardown and no redraw before a stop
      onSuspendSignal();
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };

    await chatCommand(
      { agent: undefined },
      {
        ...d,
        io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
        writeControl: (sequence) => writes.push(sequence),
        lifecycle: {
          onProcessExit: () => () => undefined,
          onTerminationSignal: () => () => undefined,
          onInterrupt: () => () => undefined,
          setRawMode,
          exit,
        },
        jobControlLifecycle: {
          supported: true,
          onSuspend: (listener) => {
            onSuspendSignal = listener;
            return () => undefined;
          },
          onContinue: (listener) => {
            onContinueSignal = listener;
            return () => undefined;
          },
          suspendSelf,
        },
        drive,
      },
    );

    expect(suspendSelf).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();
    expect(setRawMode).not.toHaveBeenCalledWith(false);
    // Hoisted 1049 is TEMPORARILY released/reclaimed around the stop, then finally restored at normal REPL exit.
    expect(writes.filter((sequence) => sequence.includes(EXIT_ALT_SCREEN))).toHaveLength(2);
    expect(writes.filter((sequence) => sequence.includes(ENTER_ALT_SCREEN))).toHaveLength(2);
  });

  it('streams a multi-turn conversation that includes a tool call, persisting each turn', async () => {
    const { d, store, sessionId } = deps(
      ['use a tool', '/exit'],
      [toolUseTurn('c1', 'read_file'), textTurn('the answer')],
    );
    const code = await chatCommand({ agent: undefined }, d);
    expect(code).toBe(EXIT_CODES.chatEnded);

    const full = store.loadFull(sessionId);
    // The tool-calling turn (read_file dispatched through the fail-closed host) still completes to a reply.
    expect(full?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expect(full?.messages[3]?.content[0]).toEqual({ type: 'text', text: 'the answer' });
  });

  it('persists two distinct user turns (the 2nd a tool call) with structural tool rows with a real cost', async () => {
    // Turn 1: a plain reply. Turn 2: a tool-calling turn (toolUseTurn → the answer streams after the loop).
    // Three scripted streams, TWO user messages ⇒ six persisted rows in sequenceNumber order.
    const { d, store, sessionId } = deps(
      ['first message', 'use a tool', '/exit'],
      [textTurn('first reply'), toolUseTurn('c1', 'read_file'), textTurn('the answer')],
    );
    const code = await chatCommand({ agent: undefined }, d);
    expect(code).toBe(EXIT_CODES.chatEnded);

    const full = store.loadFull(sessionId);
    expect(full?.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'tool',
      'assistant',
    ]);
    expect(full?.messages.map((m) => m.sequenceNumber)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(full?.messages[1]?.content[0]).toEqual({ type: 'text', text: 'first reply' });
    expect(full?.messages[5]?.content[0]).toEqual({ type: 'text', text: 'the answer' });
    expect(full?.session.totalCostMicrocents).toBeGreaterThan(0); // priced model ⇒ a real running cost
  });

  it('persists nothing but a session row when /exit is the first input', async () => {
    const { d, store, sessionId } = deps(['/exit'], [textTurn('unused')]);
    const code = await chatCommand({ agent: undefined }, d);
    expect(code).toBe(EXIT_CODES.chatEnded);
    const full = store.loadFull(sessionId);
    expect(full?.session.status).toBe('ended');
    expect(full?.messages).toHaveLength(0);
  });

  it('sends an absolute Markdown path and its anchor as a chat message', async () => {
    const line = '/Users/example/Project/docs/implementation-log.md#current-project';
    const { d, err, store, sessionId } = deps([line, '/exit'], [textTurn('read the path')]);
    await chatCommand({ agent: undefined }, d);
    expect(store.loadFull(sessionId)?.messages[0]?.content[0]).toEqual({
      type: 'text',
      text: line,
    });
    expect(err()).not.toContain('unknown command');
  });

  it('ends the (resumable) session on /cancel with exit 4', async () => {
    const { d, store, sessionId } = deps(['/cancel'], [textTurn('unused')]);
    const code = await chatCommand({ agent: undefined }, d);
    expect(code).toBe(EXIT_CODES.chatEnded);
    expect(store.loadFull(sessionId)?.session.status).toBe('ended');
  });

  // A read-only or rejected slash command is reported on stderr and the session CONTINUES (the following user turn
  // still persists → 2 messages). One case per command; only that the session continued is asserted, not the content.
  it.each([
    { label: 'an unknown command', command: '/bogus', expectedErr: 'Unknown command.' },
    {
      label: 'activity in standalone chat',
      command: '/activity',
      expectedErr: 'Open /activity in an interactive chat to see live workers and workflows.',
    },
    {
      label: '/cost (read-only, $0 spend)',
      command: '/cost',
      expectedErr: 'No recorded usage',
    },
    {
      label: 'an undeclared slash argument',
      command: '/exit now',
      expectedErr: '/exit accepts no arguments.',
    },
  ])(
    '$label is reported on stderr without ending the session',
    async ({ command, expectedErr }) => {
      const { d, err, store, sessionId } = deps([command, 'hello', '/exit'], [textTurn('hi')]);
      await chatCommand({ agent: undefined }, d);
      expect(err()).toContain(expectedErr);
      expect(store.loadFull(sessionId)?.messages).toHaveLength(2); // read-only: the session continued
    },
  );

  // A fake fast-tier-passing probe set; `--deep` adds one ok provider + one warn MCP check (deterministic, no I/O).
  const fakeDoctorProbes: DoctorProbes = {
    keychain: () => {},
    config: () => {},
    toolHost: {},
    deepProviders: () =>
      Promise.resolve([
        { id: 'provider:anthropic', label: 'anthropic', status: 'ok', detail: 'key works' },
      ]),
    deepMcp: () =>
      Promise.resolve([
        { id: 'mcp', label: 'MCP servers', status: 'warn', detail: 'none configured' },
      ]),
  };

  it.each([false, true])(
    'drops a late doctor report after the owned chat stops (interactive=%s)',
    async (interactive) => {
      const f = invocationFixture();
      let release = (): void => undefined;
      let entered = (): void => undefined;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const { d, err } = deps([], [], {
        doctorProbes: {
          ...fakeDoctorProbes,
          deepProviders: async () => {
            entered();
            await held;
            return [{ id: 'late', label: 'LATE_DOCTOR_REPORT', status: 'ok', detail: 'late' }];
          },
        },
      });
      const done = chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          invocation: f.invocation,
          io: { ...d.io, stdoutIsTty: interactive, stdinIsTty: interactive },
          drive: async (ctx) => {
            ctx.startSession();
            const report = ctx.processLine('/doctor --deep');
            await started;
            const notices = (): string[] =>
              ctx.store
                .getSnapshot()
                .state.transcript.filter((entry) => entry.role === 'notice')
                .map((entry) => entry.text);
            expect(interactive ? notices().join('\n') : err()).toContain('doctor: validating');
            ctx.workOwner?.stop();
            release();
            await report;
            expect(
              interactive ? notices().join('\n') : err(),
              'CHAT_NO_POST_STOP_SLASH_NOTICE',
            ).not.toContain('LATE_DOCTOR_REPORT');
            return { kind: 'exit' };
          },
        },
      );
      try {
        expect(await done).toBe(4);
      } finally {
        release();
      }
      expect(f.registry.activeOwners).toBe(0);
    },
  );

  it('leaves an owned export infrastructure failure to the final diagnostic instead of publishing a slash notice', async () => {
    const f = invocationFixture();
    const { d, store, err } = deps([], []);
    const failure = new Error('PRIVATE_EXPORT_READ_FAILURE');
    const done = chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        invocation: f.invocation,
        drive: async (ctx) => {
          ctx.startSession();
          vi.spyOn(store, 'loadFull').mockImplementationOnce(() => {
            throw failure;
          });
          await ctx.processLine('/export');
          expect(f.registry.observations.exitCode()).toBe(9);
          expect(err(), 'CHAT_NO_POST_FAULT_EXPORT_NOTICE').not.toContain('export failed:');
          expect(err()).not.toContain('PRIVATE_EXPORT_READ_FAILURE');
          return { kind: 'exit' };
        },
      },
    );
    expect(await done).toBe(9);
    expect(f.registry.activeOwners).toBe(0);
  });

  it('/doctor runs the fast tier into the notice channel (stderr, non-TTY), without ending the session', async () => {
    const { d, err, store, sessionId } = deps(['/doctor', 'hello', '/exit'], [textTurn('hi')], {
      doctorProbes: fakeDoctorProbes,
    });
    await chatCommand({ agent: undefined }, d);
    const out = err();
    expect(out).toContain('doctor: all checks passed');
    expect(out).toContain('ok · OS keychain: reachable');
    expect(out).not.toContain('anthropic'); // the fast tier never ran the deep provider probe
    expect(store.loadFull(sessionId)?.messages).toHaveLength(2); // read-only: the session continued
  });

  it('/doctor --deep dispatches the deep tier (provider + MCP probes)', async () => {
    const { d, err } = deps(['/doctor --deep', '/exit'], [textTurn('hi')], {
      doctorProbes: fakeDoctorProbes,
    });
    await chatCommand({ agent: undefined }, d);
    const out = err();
    expect(out).toContain('ok · anthropic: key works'); // the deep provider probe ran
    expect(out).toContain('! warning · MCP servers: none configured'); // the deep MCP probe ran
  });

  it('rejects an unknown flag on an arg-taking command (/doctor --bogus)', async () => {
    const { d, err } = deps(['/doctor --bogus', '/exit'], [textTurn('hi')], {
      doctorProbes: fakeDoctorProbes,
    });
    await chatCommand({ agent: undefined }, d);
    expect(err()).toContain('/doctor accepts --deep.');
  });

  it('headless /mode explains the options and keeps direct mode changes at ask (ADR-0116)', async () => {
    const { d, err, store, sessionId } = deps(
      ['/mode', '/mode auto', 'hello', '/exit'],
      [textTurn('hi')],
    );
    await chatCommand({ agent: undefined }, d);
    const out = err();
    expect(out).toContain('mode: ask'); // the bare /mode shows the default (ask) + the options
    expect(out).not.toContain('mode: auto'); // headless cannot create an approver
    expect(out.match(/mode: ask/g)).toHaveLength(2);
    // /mode is read-only: the session continued and the 'hello' turn persisted (user + assistant = 2).
    expect(store.loadFull(sessionId)?.messages).toHaveLength(2);
  });

  it('/thinking toggles the reasoning panel and reports the resulting state (2.5.H)', async () => {
    const { d, err, store, sessionId } = deps(
      ['/thinking', '/thinking', '/exit'],
      [textTurn('hi')],
    );
    await chatCommand({ agent: undefined }, d);
    const out = err();
    expect(out).toContain('reasoning panel: shown'); // first /thinking: collapsed (default) → shown
    expect(out).toContain('reasoning panel: hidden'); // second /thinking: shown → hidden
    // /thinking is read-only (a pure view flip): the session continued, so the 'hello' turn is not persisted here
    // (no user turn was sent — only slash commands ran + /exit); the row exists with no messages.
    expect(store.loadFull(sessionId)?.messages ?? []).toHaveLength(0);
  });

  it('/details on a plain driver gives an interactive remedy without sending a turn', async () => {
    const { d, err, store, sessionId } = deps(['/details', '/exit'], [textTurn('unused')]);
    await chatCommand({ agent: undefined }, d);
    expect(err()).toContain('/details is available in interactive chat.');
    expect(store.loadFull(sessionId)?.messages ?? []).toHaveLength(0);
  });

  it.each([false, true])(
    'wires tool details only into the interactive instance and seals them on exit (interactive=%s)',
    async (interactive) => {
      writeFileSync(join(cwd, 'notes.txt'), 'TOOL_DETAILS_READ_RESULT');
      const { d, err, store, sessionId } = deps(
        [],
        [
          [
            { type: 'text_delta', text: 'Before the read.' },
            { type: 'tool_call_start', id: 'provider-call-id', name: 'read_file' },
            {
              type: 'tool_call_delta',
              id: 'provider-call-id',
              argsJsonDelta: '{"path":"notes.txt"}',
            },
            { type: 'tool_call_end', id: 'provider-call-id' },
            stop('tool_use'),
          ],
          textTurn('After the read.'),
        ],
      );
      let viewStore: ChatStoreController | undefined;
      await chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          io: { ...d.io, stdoutIsTty: interactive, stdinIsTty: interactive },
          drive: async (ctx) => {
            viewStore = ctx.store;
            const off = ctx.handle.subscribe((event) => ctx.store.apply(event));
            try {
              ctx.startSession();
              await ctx.onActivated?.(() => !ctx.shouldStop());
              await ctx.processLine('Read notes.txt');
              const contextNotice = 'Workspace context sent · /cost';
              expect(err()).toBe(interactive ? '' : contextNotice + '\n');
              expect(
                ctx.store
                  .getSnapshot()
                  .state.transcript.filter((entry) => entry.role === 'notice')
                  .map((entry) => entry.text),
              ).toEqual(interactive ? [contextNotice] : []);
              expect(ctx.store.getSnapshot().state.status).toBe('idle');
              const details = [...ctx.store.getSnapshot().toolDisplays.values()];
              if (interactive) {
                expect(details).toHaveLength(1);
                expect(details[0]).toMatchObject({
                  toolId: 'read_file',
                  target: 'notes.txt',
                  outcome: 'success',
                });
                expect(details[0]?.callId).not.toBe('provider-call-id');
                expect(
                  ctx.store
                    .getSnapshot()
                    .state.transcript.filter((entry) => entry.role !== 'notice')
                    .map((entry) => entry.role),
                ).toEqual(['user', 'assistant', 'tools', 'assistant']);
              } else expect(details).toHaveLength(0);
              await ctx.processLine('/details');
              expect(ctx.store.getSnapshot().review?.kind).toBe(
                interactive ? 'details' : undefined,
              );
              await ctx.processLine('/exit');
              return { kind: 'exit' };
            } finally {
              off();
            }
          },
        },
      );
      expect(store.loadFull(sessionId)?.messages).toHaveLength(4);
      if (!interactive) expect(err()).toContain('/details is available in interactive chat.');
      expect(viewStore?.getSnapshot().toolDisplays.size).toBe(0);
      expect(viewStore?.getSnapshot().review).toBeUndefined();
      viewStore?.applyToolLiveEvent({
        phase: 'preview',
        callId: 'late-call',
        toolId: 'read_file',
        preview: { kind: 'operation', target: 'late-target', fields: [] },
      });
      expect(viewStore?.getSnapshot().toolDisplays.size).toBe(0);
    },
  );

  it('rejects an invalid /mode value at the dispatch, LISTING the valid names (a positional not in the mode set)', async () => {
    const { d, err } = deps(['/mode bogus', '/exit'], [textTurn('hi')]);
    await chatCommand({ agent: undefined }, d);
    const out = err();
    expect(out).toContain('/mode needs a valid mode.'); // the positional-value validation rejects it
    expect(out).toContain('Valid: ask, plan, accept-edits, auto.'); // …and teaches the four names
  });

  it('rejects `/mode plan accept-edits` — a single-value positional takes ONE value, not silently dropping extras', async () => {
    const { d, err } = deps(['/mode plan accept-edits', '/exit'], [textTurn('hi')]);
    await chatCommand({ agent: undefined }, d);
    expect(err()).toContain('/mode: takes a single mode value (got 2).'); // arity enforced, not silently dropped
  });

  it.each(['', 'nope', '0'])(
    'none refuses /trim %s before its bound check and /compact before progress',
    async (bound) => {
      const path = join(cwd, 'memory.agent.yaml');
      writeFileSync(
        path,
        'id: memory\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: Be concise.\nmemory:\n  type: none\n',
      );
      const { d, err, store, sessionId } = deps(
        ['q1', 'q2', '/compact', `/trim ${bound}`, '/exit'],
        [textTurn('a1'), textTurn('a2')],
      );
      expect(await chatCommand({ agent: path }, d)).toBe(4);
      expect(err()).toContain('Compaction refused: memory: none');
      expect(err()).toContain('Trim refused: memory: none');
      expect(err()).not.toContain('compacting: summarizing');
      expect(err()).not.toContain('set a bound');
      expect(err()).not.toContain('positive whole number');
      expect(
        store.loadFull(sessionId)?.messages.some((message) => message.compaction !== undefined),
      ).toBe(false);
      expect(
        store.loadFull(sessionId)?.messages.filter((message) => message.role === 'user'),
      ).toHaveLength(2);
    },
  );

  for (const policy of ['none', 'window', 'summary'] as const) {
    for (const code of ['context_overflow', 'validation'] as const) {
      it(`${code} chat display receives frozen ${policy} policy through the actual session binding`, async () => {
        const path = join(cwd, 'overflow-memory.agent.yaml');
        writeFileSync(
          path,
          `id: memory\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: Be concise.\nmemory:\n  type: ${policy}\n${policy === 'window' ? '  window_size: 1\n' : ''}`,
        );
        let rendered = '';
        const { d } = deps(
          [],
          [
            [
              {
                type: 'error',
                error: {
                  kind: code === 'context_overflow' ? 'context_overflow' : 'bad_request',
                  provider: 'anthropic',
                  retryable: false,
                  message: 'maximum context length PRIVATE_SENTINEL',
                },
              },
            ],
          ],
          {
            drive: async (ctx) => {
              const unsubscribe = ctx.handle.subscribe((event) => ctx.store.apply(event));
              try {
                ctx.startSession();
                await ctx.processLine('overflow please');
                const entry = ctx.store.getSnapshot().state.transcript.at(-1);
                if (entry?.role !== 'assistant' || entry.summary === undefined)
                  throw new Error('missing failed-turn display');
                rendered =
                  formatTurnSummary(entry.summary) +
                  (errorRecoveryHint(
                    entry.summary.errorCode,
                    entry.summary.errorMessage,
                    entry.summary,
                  ) ?? '');
                await ctx.processLine('/exit');
                return { kind: 'exit' };
              } finally {
                unsubscribe();
              }
            },
          },
        );
        expect(await chatCommand({ agent: path }, d)).toBe(4);
        expect(rendered).toContain(code);
        expect(rendered).not.toContain('PRIVATE_SENTINEL');
        expect(rendered.includes('/compact')).toBe(policy === 'summary');
        expect(rendered.includes('/trim')).toBe(policy !== 'none');
        if (code === 'context_overflow') expect(rendered).toContain('No tools ran');
      });
    }
  }

  it('window refuses /compact but permits message-count /trim', async () => {
    const path = join(cwd, 'memory.agent.yaml');
    writeFileSync(
      path,
      'id: memory\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: Be concise.\nmemory:\n  type: window\n  window_size: 1\n',
    );
    const { d, err, store, sessionId } = deps(
      ['q1', 'q2', '/compact', '/trim 2', '/exit'],
      [textTurn('a1'), textTurn('a2')],
    );
    expect(await chatCommand({ agent: path }, d)).toBe(4);
    expect(err()).toContain('Compaction refused: memory: window');
    expect(err()).not.toContain('compacting: summarizing');
    expect(err()).toContain('Trimmed 2 older message(s)');
    expect(
      store.loadFull(sessionId)?.messages.filter((message) => message.compaction !== undefined),
    ).toHaveLength(1);
  });

  it('/compact summarises the conversation, reports the notice, and persists a boundary marker (ADR-0062)', async () => {
    const { d, err, store, sessionId } = deps(
      ['q1', 'q2', '/compact', '/exit'],
      [textTurn('a1'), textTurn('a2'), textTurn('a concise summary')],
    );
    await chatCommand({ agent: undefined }, d);
    const out = err();
    expect(out).toContain('compacting: summarizing the conversation'); // the NON-interactive pre-notice (chat.ts, no live spinner)
    expect(out).toContain('Compacted the conversation'); // the /compact result notice
    expect(out).toContain('a concise summary'); // the summary is shown (inspectable, §7)
    // The append-only marker was persisted (role:'system', role-filtered boundary), full transcript intact.
    const marker = store.loadFull(sessionId)?.messages.find((m) => m.role === 'system');
    expect(marker?.compaction).toEqual({ droppedThroughSequence: 1 });
  });

  it('announces one manual progress line through the actual plain event driver', async () => {
    const { d, err } = deps([], [textTurn('a1'), textTurn('a2'), textTurn('summary')]);
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        drive: drivePlain,
        io: { ...d.io, stdin: Readable.from(['q1\nq2\n/compact\n/exit\n']) },
      },
    );
    expect(err().match(/compacting: summarizing/g)).toHaveLength(1);
  });

  it('Esc releases shipping manual compaction before a held native warning ACK and the next message works', async () => {
    class HeldOutput extends OwnedTtyOutput {
      complete: (() => void) | undefined;
      override _write(
        _chunk: unknown,
        _encoding: BufferEncoding,
        callback: (error?: Error | null) => void,
      ): void {
        this.complete = () => {
          this.complete = undefined;
          callback();
        };
      }
    }
    const stderr = new HeldOutput();
    const descriptor = Object.getOwnPropertyDescriptor(process, 'stderr');
    if (descriptor === undefined) throw new Error('expected stderr descriptor');
    const native = (() => {
      try {
        Object.defineProperty(process, 'stderr', { configurable: true, get: () => stderr });
        return processIo();
      } finally {
        Object.defineProperty(process, 'stderr', descriptor);
      }
    })();
    const { d } = deps([], [textTurn('first'), textTurn('second'), textTurn('next')]);
    const providers = d.providers;
    if (providers === undefined) throw new Error('expected offline resolver');
    const provider = providers.resolveProvider('anthropic');
    if (provider === undefined) throw new Error('expected offline provider');
    let reached = (): void => undefined,
      calls = 0;
    const entered = new Promise<void>((resolve) => {
      reached = resolve;
    });
    try {
      await chatCommand(
        { agent: undefined },
        {
          ...d,
          providers: {
            keyFor: providers.keyFor,
            resolveProvider: () => ({
              ...provider,
              customEndpoint: true,
              stream: (...args) => {
                calls++;
                return provider.stream(...args);
              },
            }),
          },
          io: {
            ...d.io,
            writeErrAcknowledged: (text) => {
              const pending = native.writeErrAcknowledged(text);
              reached();
              return pending;
            },
          },
          drive: async (ctx) => {
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            await ctx.processLine('one');
            await ctx.processLine('two');
            let settled = false;
            const compaction = ctx.processLine('/compact').then(() => {
              settled = true;
            });
            try {
              await entered;
              ctx.onAbort?.();
              await new Promise<void>((resolve) => setImmediate(resolve));
              expect(settled).toBe(true);
              expect(calls).toBe(2);
              await ctx.processLine('next');
              expect(calls).toBe(3);
            } finally {
              stderr.complete?.();
              await compaction;
            }
            await new Promise<void>((resolve) => setImmediate(resolve));
            expect(stderr.listenerCount('error')).toBe(0);
            expect(stderr.listenerCount('close')).toBe(0);
            await ctx.processLine('/exit');
            return { kind: 'exit' };
          },
        },
      );
    } finally {
      stderr.complete?.();
      stderr.destroy();
    }
  });

  it('/trim takes a single FREE positional value — rejects `/trim 2 3` (ADR-0062)', async () => {
    const { d, err } = deps(['/trim 2 3', '/exit'], [textTurn('hi')]);
    await chatCommand({ agent: undefined }, d);
    expect(err()).toContain('/trim: takes a single n value (got 2).');
  });

  it('/workflows reports a project-less cwd without crashing the REPL', async () => {
    const { d, err, store, sessionId } = deps(['/workflows', 'hello', '/exit'], [textTurn('hi')]);
    await chatCommand({ agent: undefined }, d); // the test cwd is a fresh temp dir ⇒ no .relavium/ project
    expect(err()).toContain('No .relavium/ project found');
    expect(store.loadFull(sessionId)?.messages).toHaveLength(2); // the session survived the command
  });

  it('/workflows lists a discovered workflow when a project exists (the catalog → notice path)', async () => {
    mkdirSync(join(cwd, '.relavium', 'workflows'), { recursive: true });
    writeFileSync(
      join(cwd, '.relavium', 'workflows', 'deploy.relavium.yaml'),
      'schema_version: 1\nid: deploy\nname: Deploy\nnodes: []\n',
    );
    const { d, err, store, sessionId } = deps(['/workflows', 'hello', '/exit'], [textTurn('hi')]);
    await chatCommand({ agent: undefined }, d);
    expect(err()).toContain('Workflows (1):');
    expect(err()).toContain('deploy'); // the catalog entry's slug, whether the file is valid or flagged invalid
    expect(store.loadFull(sessionId)?.messages).toHaveLength(2);
  });

  it('/workflows says why a catalog above the cap cannot be listed, in the cap`s own words, and the session survives', async () => {
    mkdirSync(join(cwd, '.relavium', 'workflows'), { recursive: true });
    for (let i = 0; i <= MAX_CATALOG_FILES; i += 1)
      writeFileSync(join(cwd, '.relavium', 'workflows', `w${String(i)}.relavium.yaml`), '');
    const { d, err, store, sessionId } = deps(['/workflows', 'hello', '/exit'], [textTurn('hi')]);
    await chatCommand({ agent: undefined }, d);
    expect(err()).toContain('could not list workflows: too many workflow files in the catalog');
    expect(err(), 'the code alone is not the whole of what is said').not.toContain(
      'could not list workflows: invalid_invocation',
    );
    expect(store.loadFull(sessionId)?.messages).toHaveLength(2);
  });

  describe('a config file that breaks mid-session is named without its absolute path (RUNCORE-3)', () => {
    const breakGlobalConfig = (): void => {
      mkdirSync(join(home, '.relavium'), { recursive: true });
      writeFileSync(join(home, '.relavium', 'config.toml'), 'not = [valid');
    };
    const breakProjectConfig = (): void => {
      mkdirSync(join(cwd, '.relavium'), { recursive: true });
      writeFileSync(join(cwd, '.relavium', 'project.toml'), 'not = [valid');
    };

    it.each([
      ['global', breakGlobalConfig, `~${sep}.relavium${sep}config.toml: is not valid TOML`],
      ['project', breakProjectConfig, `.relavium${sep}project.toml: is not valid TOML`],
    ])(
      '/workflows with a broken %s config says which file, from `~` or the project, and the session survives',
      async (_layer, breakConfig, named) => {
        mkdirSync(join(cwd, '.relavium', 'workflows'), { recursive: true });
        const { d, err, store, sessionId } = deps([], [textTurn('hi')]);
        await chatCommand(
          { agent: undefined },
          { ...d, drive: linesDriver(['/workflows', 'hello', '/exit'], breakConfig) },
        );
        expect(err()).toContain(`could not list workflows: ${named}`);
        expect(err(), 'neither the home nor the project root rides the transcript').not.toContain(
          home,
        );
        expect(err()).not.toContain(cwd);
        expect(err()).toContain('Cannot verify the token budget');
        expect(store.loadFull(sessionId)?.messages).toHaveLength(0);
      },
    );

    it('/export with a broken config says which file, from `~`, and not where it lives', async () => {
      const { d, err } = deps([], [textTurn('hi')]);
      await chatCommand(
        { agent: undefined },
        { ...d, drive: linesDriver(['hello', '/export', '/exit'], breakGlobalConfig) },
      );
      expect(err()).toContain(
        `export failed: ~${sep}.relavium${sep}config.toml: is not valid TOML`,
      );
      expect(err()).not.toContain(home);
    });
  });

  it('/permissions on a headless chat says permissions are not available, never ends the session, and takes no argument (ADR-0137 §2)', async () => {
    const { d, err, store, sessionId } = deps(
      ['/permissions', '/permissions --revoke 1', 'hello', '/exit'],
      [textTurn('hi')],
    );
    await chatCommand({ agent: undefined }, d);
    const out = err();
    expect(out).toContain('Permissions are not available in this chat.');
    expect(
      out,
      'the typed forms are gone: the dispatch rejects the token and says where the job went',
    ).toContain(
      '/permissions accepts no arguments. Open /permissions and press [d] on a row to withdraw it.',
    );
    expect(store.loadFull(sessionId)?.messages).toHaveLength(2); // read-only: only the 'hello' turn persisted
  });

  it('an interactive chat hands the driver a /permissions port over the real session approvals (ADR-0137 §2)', async () => {
    const { d } = deps(
      [],
      [
        [
          { type: 'tool_call_start', id: 'call-1', name: 'run_command' },
          {
            type: 'tool_call_delta',
            id: 'call-1',
            argsJsonDelta: JSON.stringify({ command: process.execPath, args: ['--version'] }),
          },
          { type: 'tool_call_end', id: 'call-1' },
          stop('tool_use'),
        ],
        textTurn('Done.'),
      ],
    );
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
        drive: async (ctx) => {
          const off = ctx.handle.subscribe((event) => ctx.store.apply(event));
          try {
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            const port = ctx.settings?.permissions?.port;
            if (port === undefined)
              throw new Error('an interactive chat opens the /permissions popup');
            expect(port.surface).toBe('chat');
            const turn = ctx.processLine('Run node --version');
            await vi.waitFor(() => expect(ctx.store.getSnapshot().approval).toBeDefined());
            // The card names the session workspace and offers Once and Session, nothing more (this is the production mode control).
            expect(ctx.store.getSnapshot().approval?.facts?.offers).toEqual({ session: true });
            const review = ctx.store.getSnapshot().review;
            if (review === undefined) throw new Error('Expected the approval card');
            ctx.store.acknowledgeReviewFrame(review, toolReviewPage(review, 80, 24));
            ctx.store.answerApproval({ outcome: 'approve', scope: 'always' }); // "this session"
            await turn;
            await vi.waitFor(() => {
              expect(port.load().decisions).toMatchObject({
                total: 1,
                dropped: 0,
                rows: [
                  {
                    answer: 'approve',
                    scope: 'session',
                    commandClass: 'C2',
                    toolLabel: 'run_command',
                  },
                ],
              });
            });
            const listed = port.load();
            expect(listed.decisions?.rows[0]?.latencyMs).toBeTypeOf('number');
            expect(JSON.stringify(listed.decisions)).not.toMatch(/--version|Run node/);
            expect(listed.session?.map((row) => row.argv)).toEqual([
              [process.execPath, '--version'],
            ]);
            // Withdraw the session approval by its argv: it reaches the cache this chat holds.
            const sessionRow = listed.session?.[0];
            if (sessionRow === undefined) throw new Error('expected the session approval');
            expect(port.withdraw({ kind: 'session', row: sessionRow })).toEqual({
              tone: 'done',
              text: 'Session approval withdrawn.',
            });
            expect(port.load().session).toEqual([]);
            await ctx.processLine('/exit');
            return { kind: 'exit' };
          } finally {
            off();
          }
        },
      },
    );
  });

  it('/permissions refuses a stray word at the dispatch, like every other command', async () => {
    const { d, err } = deps(['/permissions now please', '/exit'], [textTurn('hi')]);
    await chatCommand({ agent: undefined }, d);
    expect(err()).toContain(
      '/permissions accepts no arguments. Open /permissions and press [d] on a row to withdraw it.',
    );
  });

  it('/agent on a headless chat prints the bound agent’s fields as a notice, never ends the session, and takes no argument (ADR-0140 §3)', async () => {
    const { d, err, store, sessionId } = deps(
      ['/agent', '/agent now', 'hello', '/exit'],
      [textTurn('hi')],
    );
    await chatCommand({ agent: undefined }, d);
    const out = err();
    // The built-in default agent, from the definition the session holds: its id, name, provider, model, grant and prompt head.
    expect(out).toContain('Agent · relavium-chat');
    expect(out).toMatch(/Name\s+Relavium chat · the built-in chat agent/u);
    expect(out).toMatch(/Provider\s+anthropic/u);
    // The zero-config model is the starter table's Anthropic entry since MVP-11 unit 6 (ADR-0146 §6, ruled: Haiku 5.5).
    expect(out).toMatch(new RegExp(`Model\\s+${DEFAULT_CHAT_MODEL}`, 'u'));
    // The first mode-hidden tools fill the bounded notice. Check later marks with a shorter grant below.
    expect(out).toMatch(/Tools\s+7 of 25 offered:/u);
    expect(out).toContain(`write_file ${NOT_WIRED_MARK}`);
    expect(out).toContain(`edit_file ${NOT_WIRED_MARK}`);
    expect(out, 'a definition the host owns has no file to name').not.toMatch(/\bFile\s/u);
    expect(out).toMatch(/System prompt\s+You are Relavium's built-in chat assistant/u);
    expect(
      out,
      'the dispatch rejects a typed token, as it does for every zero-argument command',
    ).toContain('/agent accepts no arguments.');
    expect(store.loadFull(sessionId)?.messages).toHaveLength(2); // read-only: only the 'hello' turn persisted
  });

  /** A project agent file under `.relavium/agents/` of the test's working directory, granting `tools`; its path. */
  const writeCatalogAgent = (tools: readonly string[]): string => {
    mkdirSync(join(cwd, '.relavium', 'agents'), { recursive: true });
    const file = join(cwd, '.relavium', 'agents', 'checker.agent.yaml');
    writeFileSync(
      file,
      [
        'id: checker',
        'name: Checker',
        'provider: anthropic',
        'model: claude-sonnet-4-6',
        'system_prompt: Check things.',
        'tools:',
        ...tools.map((tool) => `  - ${tool}`),
        '',
      ].join('\n'),
    );
    return file;
  };

  it('keeps the headless question and note marks on a grant that fits the notice', async () => {
    const file = writeCatalogAgent(['ask_user', 'propose_note', 'recall_note']);
    const { d, err } = deps(['/agent', '/exit'], [textTurn('unused')]);
    await chatCommand({ agent: file }, d);
    const out = err();
    expect(out).toContain(`ask_user ${NOT_WIRED_MARK}`);
    expect(out).toContain(`propose_note ${NOT_WIRED_MARK}`);
    expect(out).toContain(`recall_note ${NOT_WIRED_MARK}`);
  });

  it('/agent on a chat bound to a catalog file names the file, and marks the declared tool this host does not wire (register: MVP-8 step 5)', async () => {
    const file = writeCatalogAgent(['read_file', 'ask_user']);
    const { d, err } = deps(['/agent', '/exit'], [textTurn('unused')]);
    await chatCommand({ agent: file }, d);
    const out = err();
    expect(out).toContain('Agent · checker');
    // The label is relative, never the absolute path the file was read from.
    expect(out).toMatch(new RegExp(String.raw`File\s+${escapeForRegExp(AGENT_LABEL)}$`, 'mu'));
    expect(out).not.toContain(cwd);
    // The grant exactly as declared, with `ask_user` marked: a headless chat has no question card to put it on.
    expect(out).toMatch(
      /Tools\s+1 of 2 offered: read_file,\s+ask_user \(not available in this chat\)/u,
    );
  });

  it('/agent on a chat whose host wires every declared tool shows the file and no mark and no count', async () => {
    const file = writeCatalogAgent(['read_file', 'search_files']);
    const { d, err } = deps(['/agent', '/exit'], [textTurn('unused')]);
    await chatCommand({ agent: file }, d);
    const out = err();
    expect(out).toMatch(new RegExp(String.raw`File\s+${escapeForRegExp(AGENT_LABEL)}$`, 'mu'));
    expect(out).toMatch(/Tools\s+read_file, search_files$/mu);
    expect(out).not.toContain(NOT_WIRED_MARK);
    expect(out).not.toContain('offered');
  });

  it('an interactive chat hands the driver a view that names the file and marks only what ITS host does not wire (a question card is wired there)', async () => {
    const file = writeCatalogAgent(['read_file', 'ask_user', 'read_media']);
    const { d } = deps([], [textTurn('unused')]);
    const seen: { label: string | undefined; unwired: readonly boolean[] | undefined }[] = [];
    await chatCommand(
      { agent: file },
      {
        ...d,
        ...INERT_HOIST,
        io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
        drive: async (ctx) => {
          ctx.startSession();
          void ctx.onActivated?.(() => !ctx.shouldStop());
          const view = ctx.boundAgent?.();
          seen.push({ label: view?.sourceLabel, unwired: view?.toolOffer?.unwired });
          await ctx.processLine('/exit');
          return { kind: 'exit' };
        },
      },
    );
    // `ask_user` is offered where a person can answer; `read_media` has no delegate here.
    expect(seen).toEqual([{ label: AGENT_LABEL, unwired: [false, false, true] }]);
  });

  it('/agent shows the reasoning effort the session uses now, the footer’s, and says what the definition declares when that differs (ADR-0140 §3)', async () => {
    const { d, err } = deps(['/agent', '/effort high', '/agent', '/exit'], [textTurn('unused')]);
    await chatCommand({ agent: undefined }, d);
    const shown = err()
      .split('\n')
      .filter((line) => line.includes('Reasoning effort'));
    // Before `/effort`: no tier on the session and none in the definition. After it: the session's, and the definition's own is named.
    expect(shown).toHaveLength(2);
    expect(shown[0]).toMatch(/Reasoning effort\s+not set$/u);
    expect(shown[1]).toMatch(/Reasoning effort\s+high \(declared: not set\)$/u);
  });

  it('an interactive chat hands the driver a view that follows /effort, made afresh on each call (ADR-0140 §3)', async () => {
    const { d } = deps([], [textTurn('unused')]);
    const seen: (string | undefined)[] = [];
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
        drive: async (ctx) => {
          ctx.startSession();
          void ctx.onActivated?.(() => !ctx.shouldStop());
          seen.push(ctx.boundAgent?.().sessionEffort);
          await ctx.processLine('/effort high');
          seen.push(ctx.boundAgent?.().sessionEffort);
          seen.push(ctx.boundAgent?.().detail.reasoningEffort);
          return { kind: 'exit' };
        },
      },
    );
    expect(seen).toEqual([undefined, 'high', undefined]);
  });

  it('chat --json /agent writes the fields to stderr, never to the stdout NDJSON stream', async () => {
    const { io, out, err } = captureIo();
    const store = createSessionStore(client.db);
    let id = 0;
    const d: ChatCommandDeps = {
      io: { ...io, stdin: Readable.from(['/agent\n']) },
      global: { ...globalOptions(cwd), json: true },
      providers: scriptedResolver([textTurn('unused')]),
      openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
      drive: driveJson,
      now: () => 0,
      uuid: () => `id-${id++}`,
    };
    expect(await chatCommand({ agent: undefined }, d)).toBe(EXIT_CODES.chatEnded);
    parseNdjson(out()); // throws if a human line leaked onto stdout
    expect(out()).not.toContain('Agent ·');
    expect(out()).not.toContain('System prompt'); // the model rides `session:started`, so a field label is the leak test
    expect(err()).toContain('Agent · relavium-chat');
    expect(err()).toMatch(new RegExp(`Model\\s+${DEFAULT_CHAT_MODEL}`, 'u'));
  });

  it.each([
    {
      label: 'an interactive chat hands the driver',
      interactive: true,
      expected: DEFAULT_CHAT_MODEL,
    },
    { label: 'a plain chat hands the driver no', interactive: false, expected: undefined },
  ])(
    '$label bound-agent view of the session’s own definition (ADR-0140 §3)',
    async ({ interactive, expected }) => {
      const { d } = deps([], [textTurn('unused')]);
      let seen: string | undefined = 'not driven';
      await chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          ...(interactive ? { io: { ...d.io, stdoutIsTty: true, stdinIsTty: true } } : {}),
          drive: (ctx) => {
            seen = ctx.boundAgent?.().detail.model;
            ctx.startSession();
            void ctx.onActivated?.(() => !ctx.shouldStop());
            return Promise.resolve({ kind: 'exit' });
          },
        },
      );
      expect(seen).toBe(expected);
    },
  );

  it('after a /models reseat the driver’s bound-agent view shows the reseated model, not the one the chat started on (ADR-0140 §3)', async () => {
    const { d } = deps([], [textTurn('sonnet reply'), textTurn('opus reply')]);
    seedCatalogModel(client.db, 'anthropic', DEFAULT_CHAT_MODEL);
    seedCatalogModel(client.db, 'anthropic', 'claude-opus-4-8');
    const interactiveIo = { ...d.io, stdoutIsTty: true, stdinIsTty: true };
    const views: (string | undefined)[] = [];
    let call = 0;
    const reseatThenExit: ChatDriver = async (ctx) => {
      views.push(ctx.boundAgent?.().detail.model);
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      if (call++ === 0) {
        await ctx.processLine('first');
        ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
        return { kind: ctx.stopReason() };
      }
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    await chatCommand(
      { agent: undefined },
      { ...d, ...INERT_HOIST, io: interactiveIo, drive: reseatThenExit },
    );
    expect(views).toEqual([DEFAULT_CHAT_MODEL, 'claude-opus-4-8']);
  });

  it('/help lists the curated commands on stderr without ending the session or persisting a turn', async () => {
    const { d, err, store, sessionId } = deps(['/help', 'hello', '/exit'], [textTurn('hi')]);
    await chatCommand({ agent: undefined }, d);
    for (const slash of ['/help', '/exit', '/cancel', '/export']) {
      expect(err(), `/help lists ${slash}`).toContain(slash); // the list derives from REPL_COMMANDS — all appear
    }
    expect(err()).toContain('/mode  Show the current mode.');
    expect(err()).not.toContain('/mode [mode]');
    expect(err()).toContain('/effort [effort]');
    for (const name of ['clear', 'undo', 'activity', 'mcp', 'author']) {
      expect(err()).toContain('/' + name + '  Interactive only');
    }
    // /help is read-only: the session continued and only the 'hello' turn persisted (user + assistant = 2).
    expect(store.loadFull(sessionId)?.messages).toHaveLength(2);
    expect(store.loadFull(sessionId)?.session.status).toBe('ended');
  });

  it('ends the session and exits 4 when the input stream reaches EOF without /exit', async () => {
    const { d, store, sessionId } = deps(['hello'], [textTurn('hi')]); // no /exit — the loop just ends
    const code = await chatCommand({ agent: undefined }, d);
    expect(code).toBe(EXIT_CODES.chatEnded);
    expect(store.loadFull(sessionId)?.session.status).toBe('ended');
  });

  it('survives an error turn and keeps the REPL going (resilience)', async () => {
    // unresolvedResolver settles every turn as an `internal` error (no throw); the REPL must keep accepting
    // input and exit cleanly on /exit — both error turns roll back, so nothing persists.
    const { d, store, sessionId } = deps(['hello', 'world', '/exit'], []);
    const code = await chatCommand({ agent: undefined }, { ...d, providers: unresolvedResolver() });
    expect(code).toBe(EXIT_CODES.chatEnded);
    const full = store.loadFull(sessionId);
    expect(full?.messages).toHaveLength(0);
    expect(full?.session.status).toBe('ended');
  });

  it('binds an explicit --agent file (path) instead of the built-in default', async () => {
    const agentPath = join(cwd, 'coder.agent.yaml');
    writeFileSync(
      agentPath,
      'id: coder\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: You are a coder.',
    );
    const { d, store, sessionId } = deps(['hi', '/exit'], [textTurn('done')]);
    await chatCommand({ agent: agentPath }, d);
    expect(store.loadFull(sessionId)?.session.agentSlug).toBe('coder'); // bound agent, not relavium-chat
  });

  it('ignores empty and whitespace-only input lines (no turn, no persistence)', async () => {
    // Only ONE script is provided; if a blank line triggered a turn, the 2nd stream call would throw.
    const { d, store, sessionId } = deps(['', '   ', 'hello', '/exit'], [textTurn('hi')]);
    await chatCommand({ agent: undefined }, d);
    expect(store.loadFull(sessionId)?.messages).toHaveLength(2); // exactly the one 'hello' exchange
  });

  type BudgetWarn = { spentMicrocents: number; limitMicrocents: number; thresholdPct: number };

  it('routes a budget warning to stderr via the onBudgetWarning seam when NO session is live (the fallback)', async () => {
    const { d, err } = deps(['/exit'], [textTurn('x')]);
    let captured: ((w: BudgetWarn) => void) | undefined;
    const withCapture: typeof buildChatSession = (opts) => {
      captured = opts.onBudgetWarning;
      return buildChatSession(opts);
    };
    await chatCommand({ agent: undefined }, { ...d, buildSession: withCapture });
    // Fired AFTER the session ended (liveSessionNotice cleared) ⇒ the raw-io fallback on the primary buffer.
    captured?.({ spentMicrocents: 900, limitMicrocents: 1000, thresholdPct: 90 });
    expect(err()).toContain('budget warning');
  });

  /** Fire the captured `onBudgetWarning` mid-turn and report where it landed (transcript notices + stderr). */
  const budgetWarningDuringSession = async (
    over: Partial<ChatCommandDeps>,
  ): Promise<{ notices: string[]; err: string }> => {
    const { d, err } = deps([], [textTurn('x')]);
    let captured: ((w: BudgetWarn) => void) | undefined;
    let liveStore: ChatStoreController | undefined;
    const withCapture: typeof buildChatSession = (opts) => {
      captured = opts.onBudgetWarning;
      return buildChatSession(opts);
    };
    const fireDuringTurn: ChatDriver = async (ctx) => {
      liveStore = ctx.store;
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      captured?.({ spentMicrocents: 900, limitMicrocents: 1000, thresholdPct: 90 }); // WHILE the session is live
      await ctx.processLine('/exit');
      return { kind: 'exit' };
    };
    await chatCommand(
      { agent: undefined },
      { ...d, buildSession: withCapture, drive: fireDuringTurn, ...over },
    );
    const notices = (liveStore?.getSnapshot().state.transcript ?? [])
      .filter((e) => e.role === 'notice')
      .map((e) => e.text);
    return { notices, err: err() };
  };

  it('routes a budget warning to the TRANSCRIPT (view-store notice) during a LIVE INTERACTIVE session (Step-4b-3)', async () => {
    // On the ink driver a raw io.writeErr would be overwritten by the next frame inside the hoisted alt buffer + lost;
    // the warning must render as a transcript notice instead.
    const { d } = deps([], [textTurn('x')]);
    const { notices, err } = await budgetWarningDuringSession({
      ...INERT_HOIST,
      io: { ...d.io, stdoutIsTty: true, stdinIsTty: true }, // interactive ⇒ the ink driver renders the view store
    });
    expect(notices.some((t) => t.includes('budget warning'))).toBe(true); // routed to the transcript
    expect(err).not.toContain('budget warning'); // …and NOT to raw stderr (the alt buffer would eat it)
  });

  it.each([
    { mode: 'tty', tty: true, json: false },
    { mode: 'plain', tty: false, json: false },
    { mode: 'json', tty: true, json: true },
  ])(
    'wires required interrupted-effect disclosure to the visible $mode notice channel',
    async ({ tty, json }) => {
      const { d, out, err } = deps([], [textTurn('unused')]);
      let notify: ((note: string) => void) | undefined;
      let store: ChatStoreController | undefined;
      await chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          io: { ...d.io, stdoutIsTty: tty, stdinIsTty: tty },
          global: { ...d.global, json },
          buildSession: (options) => {
            notify = options.onEffectAttention;
            return buildChatSession(options);
          },
          drive: async (ctx) => {
            store = ctx.store;
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            expect(notify).toBeTypeOf('function');
            notify?.(ABORTED_EFFECT_ATTENTION_NOTICE);
            await ctx.processLine('/exit');
            return { kind: 'exit' };
          },
        },
      );
      const notes =
        store
          ?.getSnapshot()
          .state.transcript.filter((entry) => entry.role === 'notice')
          .map((entry) => entry.text) ?? [];
      expect(notes.includes(ABORTED_EFFECT_ATTENTION_NOTICE)).toBe(tty && !json);
      expect(err().includes(ABORTED_EFFECT_ATTENTION_NOTICE)).toBe(true);
      expect(out()).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
    },
  );

  it('discloses an actual interrupted claim in the standalone TTY with SQLite evidence', async () => {
    const tty = true,
      json = false;
    const {
      d,
      out,
      err,
      store: history,
      sessionId,
    } = deps(
      [],
      [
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
      ],
    );
    let built: Awaited<ReturnType<typeof buildChatSession>> | undefined;
    let executions = 0;
    const events: SessionStreamHandleEvent[] = [];
    let store: ChatStoreController | undefined;
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        io: { ...d.io, stdoutIsTty: tty, stdinIsTty: tty },
        global: { ...d.global, json },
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
          built.handle.subscribe((event) => events.push(event));
          return built;
        },
        drive: async (ctx) => {
          store = ctx.store;
          ctx.startSession();
          await ctx.onActivated?.(() => !ctx.shouldStop());
          if (built === undefined || built.startingMode === undefined)
            throw new Error('missing standalone host');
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
          await ctx.processLine('write');
          await built?.whenHostSafeToClose();
          await ctx.processLine('/exit');
          return { kind: 'exit' };
        },
      },
    );
    const notes =
      store
        ?.getSnapshot()
        .state.transcript.filter((entry) => entry.role === 'notice')
        .map((entry) => entry.text) ?? [];
    expect(executions).toBe(1);
    expect(events.filter((event) => event.type === 'session:turn_completed')).toEqual([
      expect.objectContaining({ stopReason: 'aborted' }),
    ]);
    expect(JSON.stringify(events)).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
    expect(notes.includes(ABORTED_EFFECT_ATTENTION_NOTICE)).toBe(tty && !json);
    expect(err().includes(ABORTED_EFFECT_ATTENTION_NOTICE)).toBe(true);
    expect(out()).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
    expect(executions).toBe(1);
    expect(client.sqlite.prepare('SELECT state FROM run_effects').all()).toEqual([
      expect.objectContaining({ state: 'prepared' }),
    ]);
    expect(JSON.stringify(history.loadFull(sessionId)?.messages)).not.toContain(
      ABORTED_EFFECT_ATTENTION_NOTICE,
    );
  });

  it.each([false, true])(
    'retains required standalone notice through suspended geometry (zeroColumns=%s)',
    async (zeroColumns) => {
      const tty = true,
        json = false;
      const {
        d,
        out,
        err,
        store: history,
        sessionId,
      } = deps(
        [],
        [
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
        ],
      );
      let built: Awaited<ReturnType<typeof buildChatSession>> | undefined;
      const f = invocationFixture();
      const stdout = new OwnedTtyOutput();
      const stdin = new OwnedTtyInput();
      let app: ReturnType<typeof render> | undefined;
      let executions = 0;
      const events: SessionStreamHandleEvent[] = [];
      let store: ChatStoreController | undefined;
      await chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          invocation: f.invocation,
          io: {
            ...d.io,
            stdoutIsTty: tty,
            stdinIsTty: tty,
            nativeStdout: stdout,
            nativeStderr: stdout,
            nativeStdin: stdin,
          },
          global: { ...d.global, json },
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
            built.handle.subscribe((event) => events.push(event));
            return built;
          },
          drive: async (ctx) => {
            store = ctx.store;
            ctx.startSession();
            app = render(
              createElement(ChatApp, {
                store: ctx.store,
                alternateScreen: true,
                onSubmit: ctx.processLine,
                shouldStop: ctx.shouldStop,
                onExit: () => undefined,
                onError: (error) => {
                  throw error;
                },
                onModeChange: () => undefined,
              }),
              {
                stdout,
                stdin,
                stderr: stdout,
                patchConsole: false,
                interactive: true,
                alternateScreen: false,
                exitOnCtrlC: false,
              },
            );
            await app.waitUntilRenderFlush();
            stdout.columns = zeroColumns ? 0 : 80;
            stdout.emit('resize');
            await app.waitUntilRenderFlush();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            if (built === undefined || built.startingMode === undefined)
              throw new Error('missing standalone host');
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
            await ctx.processLine('write');
            await built?.whenHostSafeToClose();
            await app.waitUntilRenderFlush();
            expect(stdout.frames.join('').includes('Some actions could not be confirmed')).toBe(
              !zeroColumns,
            );
            await ctx.processLine('/exit');
            app.unmount();
            await app.waitUntilExit();
            return { kind: 'exit' };
          },
        },
      );
      const notes =
        store
          ?.getSnapshot()
          .state.transcript.filter((entry) => entry.role === 'notice')
          .map((entry) => entry.text) ?? [];
      stdout.destroy();
      stdin.destroy();
      expect(executions).toBe(1);
      expect(events.filter((event) => event.type === 'session:turn_completed')).toEqual([
        expect.objectContaining({ stopReason: 'aborted' }),
      ]);
      expect(JSON.stringify(events)).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
      expect(notes.includes(ABORTED_EFFECT_ATTENTION_NOTICE)).toBe(tty && !json);
      expect(
        err().includes(ABORTED_EFFECT_ATTENTION_NOTICE),
        'required notice must survive missing render proof',
      ).toBe(true);
      expect(out()).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
      expect(executions).toBe(1);
      expect(client.sqlite.prepare('SELECT state FROM run_effects').all()).toEqual([
        expect.objectContaining({ state: 'prepared' }),
      ]);
      expect(JSON.stringify(history.loadFull(sessionId)?.messages)).not.toContain(
        ABORTED_EFFECT_ATTENTION_NOTICE,
      );
    },
  );

  it.each(['immediate', 'held', 'failed'] as const)(
    'owns late standalone effect disclosure after alt restoration (delivery=%s)',
    async (delivery) => {
      const {
        d,
        out,
        err,
        store: history,
        sessionId,
      } = deps(
        [],
        [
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
        ],
      );
      const f = invocationFixture(),
        stdout = new OwnedTtyOutput(),
        stdin = new OwnedTtyInput();
      const order: string[] = [],
        events: SessionStreamHandleEvent[] = [];
      let built: Awaited<ReturnType<typeof buildChatSession>> | undefined;
      let executions = 0,
        deliveryEntered = false,
        finished = false;
      let release = () => {},
        acknowledge = () => {};
      const producer = new Promise<void>((resolve) => {
        release = resolve;
      });
      const acknowledged =
        delivery === 'held'
          ? new Promise<void>((resolve) => {
              acknowledge = resolve;
            })
          : Promise.resolve();
      const closed = vi.fn();
      const command = chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          invocation: f.invocation,
          openSessionStore: () => ({ store: history, db: client.db, close: closed }),
          io: {
            ...d.io,
            stdoutIsTty: true,
            stdinIsTty: true,
            nativeStdout: stdout,
            nativeStderr: stdout,
            nativeStdin: stdin,
            writeErr: (text) => {
              if (text.includes(ABORTED_EFFECT_ATTENTION_NOTICE)) order.push('notice-sync');
              d.io.writeErr(text);
            },
            writeErrAcknowledged: async (text) => {
              if (text.includes(ABORTED_EFFECT_ATTENTION_NOTICE)) {
                deliveryEntered = true;
                expect(order).toContain('alt-exit-ack');
                await acknowledged;
                if (delivery === 'failed') throw new Error('PRIVATE_REQUIRED_NOTICE_SINK');
                order.push('notice-ack');
              }
              await d.io.writeErrAcknowledged(text);
            },
            writeOutAcknowledged: async (text) => {
              await d.io.writeOutAcknowledged(text);
              if (text.includes(EXIT_ALT_SCREEN)) order.push('alt-exit-ack');
            },
          },
          buildSession: async (options) => {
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
                      execute: async () => {
                        executions++;
                        built?.session.abort();
                        await producer;
                        return { path: 'private-target', bytesWritten: 3 };
                      },
                    }),
                },
              },
            });
            built.handle.subscribe((event) => events.push(event));
            return built;
          },
          drive: async (ctx) => {
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            if (built === undefined || built.startingMode === undefined)
              throw new Error('missing standalone host');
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
            const sending = ctx.processLine('write');
            void sending.catch(() => undefined);
            await vi.waitFor(() => expect(executions).toBe(1));
            await ctx.processLine('/exit');
            expect(order).not.toContain('notice-ack');
            setImmediate(release);
            return { kind: 'exit' };
          },
        },
      );
      const completion = command.then(
        (value) => {
          finished = true;
          return { value };
        },
        (cause: unknown) => {
          finished = true;
          return { cause };
        },
      );
      try {
        if (delivery === 'held') {
          await vi.waitFor(() => expect(deliveryEntered).toBe(true));
          expect(finished).toBe(false);
          expect(closed).not.toHaveBeenCalled();
          expect(f.exit).not.toHaveBeenCalled();
          acknowledge();
        }
        const outcome = await completion;
        expect(order).not.toContain('notice-sync');
        if (delivery === 'failed') {
          expect('cause' in outcome).toBe(true);
          expect(f.registry.observations.infrastructureCode()).toBe('output_unavailable');
        } else {
          expect(outcome).toEqual({ value: EXIT_CODES.chatEnded });
          expect(order.indexOf('notice-ack')).toBeGreaterThan(order.indexOf('alt-exit-ack'));
          expect(err()).toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
        }
        expect(closed).toHaveBeenCalledOnce();
        expect(executions).toBe(1);
        expect(events.filter((event) => event.type === 'session:cancelled')).toHaveLength(1);
        expect(events.filter((event) => event.type === 'session:turn_completed')).toHaveLength(0);
        expect(JSON.stringify(events)).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
        expect(client.sqlite.prepare('SELECT state FROM run_effects').all()).toEqual([
          expect.objectContaining({ state: 'prepared' }),
        ]);
        expect(JSON.stringify(history.loadFull(sessionId)?.messages)).not.toContain(
          ABORTED_EFFECT_ATTENTION_NOTICE,
        );
        expect(out()).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
        expect(err()).not.toContain('PRIVATE_REQUIRED_NOTICE_SINK');
        expect(err()).not.toContain('private-target');
      } finally {
        release();
        acknowledge();
        await completion;
        await f.registry.terminate({ kind: 'normal' });
        stdout.destroy();
        stdin.destroy();
      }
    },
  );

  it.each(['fresh', 'resumed', 'cleared', 'reseated'] as const)(
    'shares one fixed pending disclosure across standalone %s builders',
    async (surface) => {
      for (const mode of ['auto', 'off'] as const) {
        const wire = captureAnthropicTextTurns(['seed', 'reply']);
        vi.stubGlobal('fetch', wire.fetch);
        let sequence = 0;
        const sessionId = mode + '-0';
        const { d, err, out } = deps([], [], {
          providers: wire.resolver(),
          uuid: () => mode + '-' + String(sequence++),
        });
        const configDir = join(home, '.relavium');
        mkdirSync(configDir, { recursive: true, mode: 0o700 });
        const configPath = join(configDir, 'config.toml');
        const setCacheMode = (value: 'auto' | 'off') =>
          writeFileSync(configPath, '[preferences]\nprompt_cache = "' + value + '"\n', {
            mode: 0o600,
          });
        setCacheMode(
          surface === 'cleared' || surface === 'reseated'
            ? mode === 'auto'
              ? 'off'
              : 'auto'
            : mode,
        );
        if (surface === 'resumed')
          await chatCommand({ agent: undefined }, { ...d, drive: linesDriver(['seed', '/exit']) });
        const f = invocationFixture(),
          stdout = new OwnedTtyOutput(),
          stdin = new OwnedTtyInput();
        const callbacks: NonNullable<
          Parameters<typeof buildChatSession>[0]['onEffectAttention']
        >[] = [];
        let drives = 0;
        const overrides = {
          ...d,
          ...INERT_HOIST,
          invocation: f.invocation,
          io: {
            ...d.io,
            stdoutIsTty: true,
            stdinIsTty: true,
            nativeStdout: stdout,
            nativeStderr: stdout,
            nativeStdin: stdin,
          },
          buildSession: (options: Parameters<typeof buildChatSession>[0]) => {
            expect(options.requestContext).toBe('chat');
            if (options.onEffectAttention === undefined)
              throw new Error('missing fresh disclosure');
            callbacks.push(options.onEffectAttention);
            return buildChatSession(options);
          },
          buildResumedSession: (options: Parameters<typeof buildResumedChatSession>[0]) => {
            expect(options.requestContext).toBe('chat');
            if (options.onEffectAttention === undefined)
              throw new Error('missing restored disclosure');
            callbacks.push(options.onEffectAttention);
            return buildResumedChatSession(options);
          },
          drive: async (ctx: ChatDriveContext): Promise<Awaited<ReturnType<ChatDriver>>> => {
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            const first = drives++ === 0;
            if (first && surface === 'cleared') {
              setCacheMode(mode);
              await ctx.processLine('/clear');
              return { kind: 'clear' };
            }
            if (first && surface === 'reseated') {
              setCacheMode(mode);
              ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
              return { kind: 'reseat' };
            }
            callbacks.at(-1)?.('PRIVATE_NOTIFICATION_ARGUMENT');
            expect(err()).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
            await ctx.processLine('check context '.repeat(900));
            await ctx.processLine('/exit');
            return { kind: 'exit' };
          },
        };
        try {
          if (surface === 'resumed') await chatResumeCommand({ sessionId }, overrides);
          else await chatCommand({ agent: undefined }, overrides);
          expect(callbacks).toHaveLength(surface === 'cleared' || surface === 'reseated' ? 2 : 1);
          const request = wire.requests.at(-1);
          expect(request?.cache).toEqual(mode === 'off' ? undefined : { enabled: true });
          const body = wire.bodies.at(-1);
          expect(body).toBeDefined();
          const directives = body?.match(/"cache_control":/gu)?.length ?? 0;
          if (mode === 'auto') expect(directives).toBeGreaterThanOrEqual(2);
          else expect(directives).toBe(0);
          expect(JSON.stringify(request?.messages)).toContain('origin=\\"host environment\\"');
          expect(JSON.stringify(request?.messages)).toMatch(/Mode: (ask|auto|plan|edit)\./u);
          expect(new Set(callbacks).size).toBe(1);
          expect(err()).toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
          expect(err()).not.toContain('PRIVATE_NOTIFICATION_ARGUMENT');
          expect(out()).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
        } finally {
          await f.registry.terminate({ kind: 'normal' });
          stdout.destroy();
          stdin.destroy();
          vi.unstubAllGlobals();
        }
      }
    },
  );

  it.each(
    [false, true].flatMap((json) =>
      ['immediate', 'held', 'failed'].map((delivery) => ({ json, delivery })),
    ),
  )(
    'delivers required headless notice before exit with owned ACK (json=$json; delivery=$delivery)',
    async ({ json, delivery }) => {
      const { d, out, err, store: history } = deps([], []);
      const f = invocationFixture(),
        closed = vi.fn();
      let notify:
        | NonNullable<Parameters<typeof buildChatSession>[0]['onEffectAttention']>
        | undefined;
      let writes = 0,
        entered = false,
        finished = false;
      let release = () => {};
      const acknowledged =
        delivery === 'held'
          ? new Promise<void>((resolve) => {
              release = resolve;
            })
          : Promise.resolve();
      const command = chatCommand(
        { agent: undefined },
        {
          ...d,
          invocation: f.invocation,
          global: { ...d.global, json },
          openSessionStore: () => ({ store: history, db: client.db, close: closed }),
          io: {
            ...d.io,
            writeErrAcknowledged: async (text) => {
              if (text.includes(ABORTED_EFFECT_ATTENTION_NOTICE)) {
                writes++;
                entered = true;
                await acknowledged;
                if (delivery === 'failed') throw new Error('PRIVATE_HEADLESS_NOTICE_FAILURE');
              }
              await d.io.writeErrAcknowledged(text);
            },
          },
          buildSession: (options) => {
            notify = options.onEffectAttention;
            return buildChatSession(options);
          },
          drive: async (ctx) => {
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            if (notify === undefined) throw new Error('missing headless notice port');
            notify(ABORTED_EFFECT_ATTENTION_NOTICE);
            await vi.waitFor(() => expect(entered).toBe(true));
            if (delivery === 'immediate') {
              await vi.waitFor(() => expect(err()).toContain(ABORTED_EFFECT_ATTENTION_NOTICE));
              expect(ctx.shouldStop()).toBe(false);
            }
            if (delivery !== 'failed') await ctx.processLine('/exit');
            return { kind: 'exit' };
          },
        },
      );
      const completion = command.then(
        (value) => {
          finished = true;
          return { value };
        },
        (cause: unknown) => {
          finished = true;
          return { cause };
        },
      );
      try {
        if (delivery === 'held') {
          await vi.waitFor(() => expect(entered).toBe(true));
          expect(finished).toBe(false);
          expect(closed).not.toHaveBeenCalled();
          expect(f.exit).not.toHaveBeenCalled();
          release();
        }
        const outcome = await completion;
        if (delivery === 'failed') {
          expect('cause' in outcome).toBe(true);
          expect(f.registry.observations.infrastructureCode()).toBe('output_unavailable');
        } else {
          expect(outcome).toEqual({ value: EXIT_CODES.chatEnded });
          expect(err()).toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
        }
        expect(writes).toBe(1);
        expect(closed).toHaveBeenCalledOnce();
        expect(out()).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
        expect(err()).not.toContain('PRIVATE_HEADLESS_NOTICE_FAILURE');
      } finally {
        release();
        await completion;
        await f.registry.terminate({ kind: 'normal' });
      }
    },
  );

  it.each([false, true])(
    'delivers a later headless warning after the preceding ACK (json=%s)',
    async (json) => {
      const { d, err, out } = deps([], []);
      const f = invocationFixture();
      let notify:
        | NonNullable<Parameters<typeof buildChatSession>[0]['onEffectAttention']>
        | undefined;
      const receipts: Promise<void>[] = [];
      try {
        await chatCommand(
          { agent: undefined },
          {
            ...d,
            invocation: f.invocation,
            global: { ...d.global, json },
            io: {
              ...d.io,
              writeErrAcknowledged: (text) => {
                const raw = d.io.writeErrAcknowledged(text);
                if (text.includes(ABORTED_EFFECT_ATTENTION_NOTICE)) receipts.push(raw);
                return raw;
              },
            },
            buildSession: (options) => {
              notify = options.onEffectAttention;
              return buildChatSession(options);
            },
            drive: async (ctx) => {
              ctx.startSession();
              await ctx.onActivated?.(() => !ctx.shouldStop());
              if (notify === undefined) throw new Error('missing headless notice port');
              notify(ABORTED_EFFECT_ATTENTION_NOTICE);
              const first = receipts[0];
              if (first === undefined) throw new Error('first warning was not entered promptly');
              await first;
              expect(ctx.shouldStop()).toBe(false);
              notify(ABORTED_EFFECT_ATTENTION_NOTICE);
              const second = receipts[1];
              if (second === undefined)
                throw new Error('second warning was not entered after the first ACK');
              await second;
              await ctx.processLine('/exit');
              return { kind: 'exit' };
            },
          },
        );
        expect(receipts).toHaveLength(2);
        expect(err().split(ABORTED_EFFECT_ATTENTION_NOTICE).length - 1).toBe(2);
        expect(out()).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
      } finally {
        await f.registry.terminate({ kind: 'normal' });
      }
    },
  );

  it('a NON-interactive (plain / --json) session keeps the budget warning on STDERR — those drivers never render the store', async () => {
    // Regression: the live-notice sink must NOT be installed for drivePlain/driveJson, which stream to `io` and never
    // read `store.notice` — a notice pushed there would vanish silently.
    const { notices, err } = await budgetWarningDuringSession({}); // default io ⇒ non-TTY ⇒ plain path
    expect(err).toContain('budget warning'); // visible on stderr, exactly as before the alt-screen work
    expect(notices.some((t) => t.includes('budget warning'))).toBe(false); // not buried in an unrendered store
  });

  it.each([
    { mode: 'human', json: false },
    { mode: 'json', json: true },
  ])(
    'reports fixed continuity and review notice on stderr after live $mode /export',
    async ({ json }) => {
      const { d, out, err } = deps([], [textTurn('PRIVATE_ASSISTANT_SENTINEL')]);
      await chatCommand(
        { agent: undefined },
        {
          ...d,
          io: { ...d.io, stdin: Readable.from(['PRIVATE_USER_SENTINEL\n/export\n']) },
          global: { ...d.global, json },
          drive: json ? driveJson : drivePlain,
        },
      );
      const notice = err()
        .split('\n')
        .filter((line) => line.startsWith('note: exported workflow'));
      expect(notice, 'W2_EXPORT_LIVE_NOTICE').toHaveLength(1);
      expect(notice[0], 'W2_EXPORT_LIVE_NOTICE').toContain(
        'scaffold; conversation context is not reproduced',
      );
      expect(notice[0], 'W2_EXPORT_LIVE_NOTICE').toContain(
        'Compaction summaries, trimming and omitted context may not transfer',
      );
      expect(notice[0], 'W2_EXPORT_LIVE_NOTICE').toContain(
        'Review retained user/assistant text, @-attached files, !-shell output and authored agent literals before committing',
      );
      expect(err()).not.toContain('PRIVATE_');
      expect(out()).not.toContain('note: exported workflow');
      expect(err().includes('relavium provider explain <provider>')).toBe(!json);
      // The file name is the title's slug by design (MVP-A3) — the transcript text itself is not echoed.
      expect(existsSync(exportedAt(cwd, 'private-user-sentinel'))).toBe(true);
      if (json) {
        const events = parseNdjson<{ type: string; workflowPath?: string }>(out());
        expect(events.filter((event) => event.type === 'session:exported')).toEqual([
          expect.objectContaining({ workflowPath: exportedAt(cwd, 'private-user-sentinel') }),
        ]);
        // The documented split: under --json the event carries the path, and no human path line is printed on
        // either stream (and, since MVP-11 OD-20, no run-hint line is printed in any mode).
        expect(err()).not.toContain('exported session to');
        expect(`${err()}${out()}`).not.toContain('run it with');
      } else {
        // The plain driver is scripted output on stderr: it keeps the hint that names the shell command that runs the file (ADR-0122 §6;
        // the interactive chat's notice is the path alone, OD-20). MVP-11 Step 2 review round 2, N3.
        expect(err()).toContain(
          `exported session to ${join('.relavium', 'workflows', 'private-user-sentinel.relavium.yaml')} — run it with \`relavium run private-user-sentinel\``,
        );
      }
    },
  );

  it.each([
    { mode: 'human', json: false },
    { mode: 'json', json: true },
  ])(
    'omits the live $mode continuity notice and exported event after a refused write',
    async ({ json }) => {
      const { d, out, err } = deps([], [textTurn('hi')]);
      blockWorkflowsDir(cwd);
      await chatCommand(
        { agent: undefined },
        {
          ...d,
          io: { ...d.io, stdin: Readable.from(['hello\n/export\n']) },
          global: { ...d.global, json },
          drive: json ? driveJson : drivePlain,
        },
      );
      expect(err()).toContain('export failed:');
      expect(err(), 'W2_EXPORT_LIVE_SUCCESS_ONLY').not.toContain('note: exported workflow');
      expect(out()).not.toContain('note: exported workflow');
      if (json) {
        expect(
          parseNdjson<{ type: string }>(out()).some((event) => event.type === 'session:exported'),
        ).toBe(false);
      }
    },
  );

  it.each([
    { result: 'success', refuse: false },
    { result: 'refusal', refuse: true },
  ])('renders the live export $result through the interactive transcript', async ({ refuse }) => {
    client.sqlite.close();
    client = createClient(join(home, 'export-notice.db'));
    runMigrations(client.db);
    const { d, err } = deps([], [textTurn('PRIVATE_ASSISTANT_SENTINEL')]);
    if (refuse) blockWorkflowsDir(cwd);
    const stdout = new OwnedTtyOutput();
    const stdin = new OwnedTtyInput();
    let app: ReturnType<typeof render> | undefined;
    try {
      await chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
          drive: async (ctx) => {
            ctx.startSession();
            app = render(
              createElement(ChatApp, {
                store: ctx.store,
                alternateScreen: true,
                onSubmit: ctx.processLine,
                shouldStop: ctx.shouldStop,
                onExit: () => undefined,
                onError: (error) => {
                  throw error;
                },
                onModeChange: () => undefined,
              }),
              {
                stdout,
                stdin,
                stderr: stdout,
                patchConsole: false,
                interactive: true,
                alternateScreen: false,
                exitOnCtrlC: false,
              },
            );
            await app.waitUntilRenderFlush();
            await ctx.processLine('PRIVATE_USER_SENTINEL', undefined, {
              text: 'PRIVATE_USER_SENTINEL',
            });
            await ctx.processLine('/export');
            ctx.store.notice('EXPORT_RENDER_POSITIVE_CONTROL');
            await app.waitUntilRenderFlush();
            const notices = ctx.store
              .getSnapshot()
              .state.transcript.filter((entry) => entry.role === 'notice')
              .map((entry) => entry.text);
            const frames = stdout.frames.join('');
            expect(notices).toContain('EXPORT_RENDER_POSITIVE_CONTROL');
            expect(frames).toContain('EXPORT_RENDER_POSITIVE_CONTROL');
            const warning = notices.filter((text) => text.startsWith('note: exported workflow'));
            expect(warning, 'W2_EXPORT_LIVE_RENDERED_NOTICE').toHaveLength(refuse ? 0 : 1);
            // MVP-A3: the path, the run hint and a refusal ride the transcript too — a raw stderr line is
            // overdrawn by the next full-screen frame and discarded with the alternate buffer.
            if (refuse) {
              expect(frames).not.toContain('exported workflow is a scaffold');
              expect(notices.some((text) => text.startsWith('export failed:'))).toBe(true);
              expect(frames).toContain('export failed:');
              expect(err()).not.toContain('export failed:');
            } else {
              expect(frames, 'W2_EXPORT_LIVE_RENDERED_NOTICE').toContain(
                'exported workflow is a scaffold',
              );
              expect(warning[0]).not.toContain('PRIVATE_');
              expect(existsSync(exportedAt(cwd, 'private-user-sentinel'))).toBe(true);
              // The notice wraps at the frame width, so the frame shows its start and the store holds it whole.
              expect(frames).toContain('exported session to');
              expect(
                notices.some((text) =>
                  text.endsWith(
                    `exported session to ${join('.relavium', 'workflows', 'private-user-sentinel.relavium.yaml')}`,
                  ),
                ),
              ).toBe(true);
              // OD-20: the transcript notice names no command to run the file.
              expect(notices.some((text) => text.includes('relavium run'))).toBe(false);
              expect(err()).not.toContain('exported session to');
            }
            expect(err()).not.toContain('note: exported workflow');
            await ctx.processLine('/exit');
            return { kind: 'exit' };
          },
        },
      );
    } finally {
      try {
        app?.unmount();
        if (app !== undefined) await app.waitUntilExit();
      } finally {
        stdin.destroy();
        stdout.destroy();
      }
    }
  });

  it('exports the session-so-far to a scaffold on /export, continues, and does NOT mark the live row', async () => {
    // The filename is the session id ('id-0'). A custom drive snapshots the row status IMMEDIATELY after
    // /export (before the next turn's persist) — that is the only point that distinguishes "never marked"
    // from "marked then clobbered": if /export wrongly marked the row, the snapshot would read 'exported'.
    const { d, err, store, sessionId } = deps([], [textTurn('hi'), textTurn('more')]);
    let statusAfterExport: string | undefined;
    const probingDrive: ChatDriver = async (ctx) => {
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      await ctx.processLine('hello'); // turn 1 ⇒ persisted, row status 'active'
      await ctx.processLine('/export'); // export the session-so-far; must NOT mark the row
      statusAfterExport = store.loadFull(sessionId)?.session.status;
      await ctx.processLine('again'); // turn 2 still runs (the REPL continued)
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    await chatCommand({ agent: undefined }, { ...d, drive: probingDrive });

    expect(existsSync(exportedAt(cwd, 'exported-session-id-0'))).toBe(true);
    // The plain driver keeps the shell hint (scripted output, ADR-0122 §6); the interactive chat's notice is the path alone (OD-20).
    expect(err()).toContain(
      `exported session to ${join('.relavium', 'workflows', 'exported-session-id-0.relavium.yaml')} — run it with \`relavium run exported-session-id-0\``,
    );
    expect(statusAfterExport).toBe('active'); // /export left the live row untouched (NOT 'exported')
    expect(store.loadFull(sessionId)?.messages).toHaveLength(4); // both turns persisted — REPL continued
    expect(store.loadFull(sessionId)?.session.status).toBe('ended'); // /exit's terminal
  });

  it('re-exports on a second /export (force overwrites the session OWN scaffold)', async () => {
    // A 2nd /export rewrites this session's own file in place (MVP-A3, recognized from its
    // `metadata.relaviumExport`) — it must neither fail nor take the next id as if its own earlier export were
    // another workflow.
    const { d, err } = deps([], [textTurn('hi')]);
    const twiceDrive: ChatDriver = async (ctx) => {
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      await ctx.processLine('hello');
      await ctx.processLine('/export'); // creates .relavium/workflows/exported-session-id-0.relavium.yaml
      await ctx.processLine('/export'); // must rewrite it in place, not error and not add a second scaffold
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    await chatCommand({ agent: undefined }, { ...d, drive: twiceDrive });
    expect(existsSync(exportedAt(cwd, 'exported-session-id-0'))).toBe(true);
    expect(existsSync(exportedAt(cwd, 'exported-session-id-0-2'))).toBe(false);
    expect(err()).not.toContain('export failed:');
  });

  it('reports a real /export failure on stderr without crashing the REPL', async () => {
    // A FILE where `.relavium/workflows` should be makes the export refuse deterministically, exercising the
    // catch arm. The REPL must report it and still drive to /exit (status 'ended'), not crash.
    const { d, err, store, sessionId } = deps(['hello', '/export', '/exit'], [textTurn('hi')]);
    blockWorkflowsDir(cwd);
    await chatCommand({ agent: undefined }, d);
    expect(err()).toContain('export failed:'); // the catch arm reported the fault
    expect(store.loadFull(sessionId)?.session.status).toBe('ended'); // the REPL survived and ended cleanly
  });

  it('/clear ends the current session (persisted + resumable) and re-drives a FRESH one under a new id (ADR-0062 §7)', async () => {
    writeOutputEstimate(cwd);
    const estimates: (number | undefined)[] = [];
    const { d, store } = deps([], [textTurn('hi there')]);
    let closeCount = 0;
    const seen: string[] = [];
    let call = 0;
    // A driver that returns 'clear' the first time (what driveInk returns after an interactive /clear) then 'exit'.
    const clearThenExit: ChatDriver = async (ctx) => {
      seen.push(ctx.handle.sessionId); // record WHICH session this invocation drove
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      if (call++ === 0) {
        await ctx.processLine('hello'); // a real turn on the OLD session ⇒ persisted
        return { kind: 'clear' };
      }
      await ctx.processLine('/exit');
      return { kind: 'exit' };
    };
    const code = await chatCommand(
      { agent: undefined },
      {
        ...d,
        buildSession: (options) => {
          estimates.push(options.maxTokensEstimate);
          return buildChatSession(options);
        },
        openSessionStore: () => ({ store, db: client.db, close: () => (closeCount += 1) }),
        drive: clearThenExit,
      },
    );

    expect(code).toBe(EXIT_CODES.chatEnded);
    expect(estimates).toEqual([17, 17]);
    expect(seen).toHaveLength(2); // drove the original session, THEN a fresh one after /clear
    const [oldId, freshId] = seen;
    expect(freshId).not.toBe(oldId); // a NEW sessionId — not a re-drive of the same session

    // The OLD conversation is persisted + RESUMABLE ('ended') and kept its turn — the acceptance proof.
    const oldRow = store.loadFull(oldId ?? '');
    expect(oldRow?.session.status).toBe('ended');
    expect(oldRow?.messages.length).toBeGreaterThan(0); // the 'hello' exchange survives for chat-resume

    // The FRESH session is a clean slate: a distinct row, ZERO carried cost, no messages (only /exit ran).
    const freshRow = store.loadFull(freshId ?? '');
    expect(freshRow).toBeDefined();
    expect(freshRow?.session.totalCostMicrocents).toBe(0);
    expect(freshRow?.messages ?? []).toHaveLength(0);
    // The fresh session rebinds the SAME agent (the reason `buildChatSession` gained an `agent` override) —
    // not a re-resolved / different agent.
    expect(freshRow?.session.agentSlug).toBe(oldRow?.session.agentSlug);

    expect(closeCount).toBe(1); // the SHARED db handle closed exactly ONCE across the swap (not per session)
  });

  it('the alt-buffer hoist ENTERS on an interactive TTY by default, STAYS OUT with --no-alt-screen / on a non-TTY (Step-4b-3 wiring)', async () => {
    // Pins `runReplLoop`'s `altActive` derivation — the ONE boolean deciding whether the hoist enters the alt buffer.
    // A recording (never-real-fd) writeControl lets us assert the DECSET-1049 bytes were / were not attempted; the
    // fully-inert INERT_HOIST used elsewhere cannot (a total regression here would otherwise pass silently).
    const exitDrive: ChatDriver = async (ctx) => {
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    // (a) interactive TTY + phase default (DEFAULT_ALT_SCREEN=true) → altActive TRUE → the hoist enters + exits.
    const a = deps([], [textTurn('hi')]);
    const recA = recordingHoist();
    await chatCommand(
      { agent: undefined },
      {
        ...a.d,
        ...recA.hoist,
        io: { ...a.d.io, stdoutIsTty: true, stdinIsTty: true },
        openSessionStore: () => ({ store: a.store, db: client.db, close: () => undefined }),
        drive: exitDrive,
      },
    );
    expect(recA.writes.join('')).toContain(ENTER_ALT_SCREEN); // the buffer was entered (the flicker fix is wired)
    expect(recA.writes.join('')).toContain(EXIT_ALT_SCREEN); // …and exited on the way out

    // (b) interactive TTY + --no-alt-screen → altActive FALSE → not a single DECSET byte (the opt-out is honored).
    const b = deps([], [textTurn('hi')]);
    const recB = recordingHoist();
    await chatCommand(
      { agent: undefined },
      {
        ...b.d,
        uuid: () => randomUUID(),
        ...recB.hoist,
        io: { ...b.d.io, stdoutIsTty: true, stdinIsTty: true },
        global: { ...globalOptions(cwd), noAltScreen: true },
        openSessionStore: () => ({ store: b.store, db: client.db, close: () => undefined }),
        drive: exitDrive,
      },
    );
    expect(recB.writes).toEqual([]);

    // (c) non-TTY (a pipe / CI) → altActive FALSE → byte-identical machine path (never alt-screened, ADR-0068 §e).
    const c = deps([], [textTurn('hi')]);
    const recC = recordingHoist();
    await chatCommand(
      { agent: undefined },
      {
        ...c.d,
        uuid: () => randomUUID(),
        ...recC.hoist,
        openSessionStore: () => ({ store: c.store, db: client.db, close: () => undefined }),
        drive: exitDrive,
      },
    );
    expect(recC.writes).toEqual([]);
  });

  it.each([false, true])(
    'pins drag copy to the display started before a settings reread (%s)',
    async (pinned) => {
      const configPath = join(cwd, 'drag-copy.toml');
      const f = deps([], [textTurn('hi')]);
      const io = { ...f.d.io, stdoutIsTty: true, stdinIsTty: true };
      const global = startDisplay(
        io,
        { ...globalOptions(cwd), configPath },
        { ...resolveConfig({}), copyOnSelect: pinned },
      );
      expect(global.display.snapshot().copyOnSelect).toBe(pinned);
      writeFileSync(configPath, '[preferences]\ncopy_on_select = ' + String(!pinned) + '\n');
      const rec = recordingHoist();
      let inspected = false;
      const code = await chatCommand(
        { agent: undefined },
        {
          ...f.d,
          ...rec.hoist,
          io,
          global,
          drive: async (ctx) => {
            expect(ctx.clipboard !== undefined).toBe(pinned);
            expect(ctx.reviewClipboard).toBeTypeOf('function');
            inspected = true;
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            await ctx.processLine('/exit');
            return { kind: ctx.stopReason() };
          },
        },
      );
      expect(inspected).toBe(true);
      expect(code).toBe(EXIT_CODES.chatEnded);
    },
  );

  it.each(['preference', 'no-mouse', 'inline'] as const)(
    'keeps explicit review clipboard wired when selection copy is disabled by %s',
    async (mode) => {
      const cfg = join(cwd, 'review-copy.toml');
      writeFileSync(cfg, '[preferences]\ncopy_on_select = false\n');
      const rec = recordingHoist();
      const f = deps([], [textTurn('hi')]);
      let inspected = false;
      const code = await chatCommand(
        { agent: undefined },
        {
          ...f.d,
          ...rec.hoist,
          io: { ...f.d.io, stdoutIsTty: true, stdinIsTty: true },
          global: {
            ...globalOptions(cwd),
            ...(mode === 'preference'
              ? { configPath: cfg }
              : mode === 'no-mouse'
                ? { noMouse: true }
                : { noAltScreen: true }),
          },
          drive: async (ctx) => {
            expect(ctx.clipboard).toBeUndefined();
            expect(ctx.reviewClipboard).toBeTypeOf('function');
            expect(await ctx.reviewClipboard?.('masked review page')).toMatchObject({
              kind: 'written',
            });
            inspected = true;
            ctx.startSession();
            await ctx.onActivated?.(() => !ctx.shouldStop());
            await ctx.processLine('/exit');
            return { kind: ctx.stopReason() };
          },
        },
      );
      expect(inspected).toBe(true);
      expect(code).toBe(EXIT_CODES.chatEnded);
      expect(rec.writes.join('')).toContain(Buffer.from('masked review page').toString('base64'));
    },
  );

  it('MOUSE: on by default, and `--no-mouse` reaches the real controller (2.6.F Step 5e, ADR-0068 §e)', async () => {
    const exitDrive: ChatDriver = async (ctx) => {
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    // The opt-out IS the safety mechanism this feature exists for: mouse reporting disables the emulator's native
    // click-drag selection. The unit tests pin `resolveMouseMode` and the controller in isolation; this pins the
    // ASSEMBLY — `deps.global.noMouse` → `resolveMouseMode` → `withHoistedAltScreen` → `enter()`. A mis-threaded field
    // stays `boolean | undefined`-typed and would compile (Step-5e Opus review).
    const a = deps([], [textTurn('hi')]);
    const recA = recordingHoist();
    await chatCommand(
      { agent: undefined },
      {
        ...a.d,
        ...recA.hoist,
        io: { ...a.d.io, stdoutIsTty: true, stdinIsTty: true },
        openSessionStore: () => ({ store: a.store, db: client.db, close: () => undefined }),
        drive: exitDrive,
      },
    );
    expect(recA.writes.join('')).toContain(ENABLE_MOUSE); // the phase default arms the wheel

    const b = deps([], [textTurn('hi')]);
    const recB = recordingHoist();
    await chatCommand(
      { agent: undefined },
      {
        ...b.d,
        uuid: () => randomUUID(),
        ...recB.hoist,
        io: { ...b.d.io, stdoutIsTty: true, stdinIsTty: true },
        global: { ...globalOptions(cwd), noMouse: true },
        openSessionStore: () => ({ store: b.store, db: client.db, close: () => undefined }),
        drive: exitDrive,
      },
    );
    const written = recB.writes.join('');
    expect(written).not.toContain(ENABLE_MOUSE); // the wheel is never armed…
    expect(written).toContain(ENTER_ALT_SCREEN); // …while the full-screen renderer is untouched
    expect(written).toContain(DISABLE_MOUSE); // …and the teardown still disables, unconditionally
  });

  it('MOUSE: `[preferences].mouse = false` reaches the real controller (the durable opt-out)', async () => {
    const exitDrive: ChatDriver = async (ctx) => {
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    const c = deps([], [textTurn('hi')]);
    const cfg = join(cwd, 'mouse-off.toml');
    writeFileSync(cfg, '[preferences]\nmouse = false\n');
    const rec = recordingHoist();
    await chatCommand(
      { agent: undefined },
      {
        ...c.d,
        ...rec.hoist,
        io: { ...c.d.io, stdoutIsTty: true, stdinIsTty: true },
        global: { ...globalOptions(cwd), configPath: cfg },
        openSessionStore: () => ({ store: c.store, db: client.db, close: () => undefined }),
        drive: exitDrive,
      },
    );
    expect(rec.writes.join('')).not.toContain(ENABLE_MOUSE);
    expect(rec.writes.join('')).toContain(ENTER_ALT_SCREEN);
  });

  it('the [preferences].alt_screen preference SURVIVES a /clear re-drive (Step-4a threading regression, ADR-0068 §e)', async () => {
    // The fabricated-outcome driver bypasses driveInk, so `ctx.altScreen` here is the raw threaded config pref (not
    // the resolved mode) — exactly what pins the wiring: config.altScreen must reach BOTH the initial AND the
    // /clear-rebuilt session. Before the Opus fix, buildFreshChatWiring dropped it → the second ctx read undefined.
    const { d, store } = deps([], [textTurn('hi there')]);
    const cfg = join(cwd, 'alt-clear.toml');
    writeFileSync(cfg, '[preferences]\nalt_screen = true\n');
    const alts: (boolean | undefined)[] = [];
    let call = 0;
    const clearThenExit: ChatDriver = async (ctx) => {
      alts.push(ctx.altScreen); // capture on both the original + the rebuilt session
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      if (call++ === 0) {
        await ctx.processLine('hello');
        return { kind: 'clear' };
      }
      await ctx.processLine('/exit');
      return { kind: 'exit' };
    };
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        global: { ...globalOptions(cwd), configPath: cfg },
        openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
        drive: clearThenExit,
      },
    );
    expect(alts).toEqual([true, true]); // NOT [true, undefined] — the /clear rebuild keeps the preference
  });

  it('the [preferences].alt_screen preference SURVIVES a /models reseat re-drive (Step-4a threading regression, ADR-0068 §e)', async () => {
    writeOutputEstimate(cwd);
    const freshEstimates: (number | undefined)[] = [];
    const resumedEstimates: (number | undefined)[] = [];
    const { d } = deps([], [textTurn('sonnet reply'), textTurn('opus reply')]);
    seedCatalogModel(client.db, 'anthropic', 'claude-sonnet-4-6');
    seedCatalogModel(client.db, 'anthropic', 'claude-opus-4-8');
    const cfg = join(cwd, 'alt-reseat.toml');
    writeFileSync(cfg, '[preferences]\nalt_screen = true\n');
    const interactiveIo = { ...d.io, stdoutIsTty: true, stdinIsTty: true }; // a reseat is TTY-interactive only (onReseat wired)
    const alts: (boolean | undefined)[] = [];
    let call = 0;
    const reseatThenExit: ChatDriver = async (ctx) => {
      alts.push(ctx.altScreen);
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      if (call++ === 0) {
        await ctx.processLine('first');
        ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
        return { kind: ctx.stopReason() }; // 'reseat'
      }
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST, // alt_screen=true here → altActive=true; keep the hoist off the real terminal (Step 4b-3)
        io: interactiveIo,
        global: { ...globalOptions(cwd), configPath: cfg },
        drive: reseatThenExit,
        buildSession: (options) => {
          freshEstimates.push(options.maxTokensEstimate);
          return buildChatSession(options);
        },
        buildResumedSession: (options) => {
          resumedEstimates.push(options.maxTokensEstimate);
          return buildResumedChatSession(options);
        },
      },
    );
    expect(alts).toEqual([true, true]); // the reseat rebuild keeps the preference (buildReseatWiring threads it)
    expect(freshEstimates).toEqual([17]);
    expect(resumedEstimates).toEqual([17]);
  });

  it('writes one resume command only after leaving the alternate screen of a saved chat', async () => {
    const { d } = deps([], [textTurn('answer')]);
    const trace: string[] = [];
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        io: {
          ...d.io,
          stdoutIsTty: true,
          stdinIsTty: true,
          writeOut: (text) => {
            trace.push(text);
          },
        },
        writeControl: (sequence) => {
          trace.push(sequence);
        },
        drive: async (ctx) => {
          ctx.startSession();
          await ctx.onActivated?.(() => !ctx.shouldStop());
          await ctx.processLine('first');
          await ctx.processLine('/exit');
          return { kind: ctx.stopReason() };
        },
      },
    );
    const restored = trace.findIndex((text) => text.includes(EXIT_ALT_SCREEN));
    expect(restored).toBeGreaterThanOrEqual(0);
    expect(trace.filter((text) => text.includes('relavium chat resume id-0'))).toHaveLength(1);
    expect(trace.findIndex((text) => text.includes('relavium chat resume id-0'))).toBeGreaterThan(
      restored,
    );
  });

  /**
   * F1 (2.6.C) on the STANDALONE path — and its inline mirror image.
   *
   * A `/models` reseat re-drives the REPL over a brand-new view store. On the full-screen renderer that store IS the
   * scrollback (the viewport windows its in-memory transcript; the alt buffer has no scrollback of its own), so
   * seeding it `[]` blanked the whole conversation the moment the user switched models.
   *
   * The INLINE renderer is the opposite, and it is why the carry is GATED rather than unconditional: `driveInk`
   * unmounts and re-mounts ink per session, which resets ink `<Static>`'s internal index to 0. A seeded inline store
   * would therefore RE-PRINT the entire conversation on top of the copy the terminal's own scrollback already holds —
   * the user would see it twice. Inline needs no carry: its lines were already printed and survive the swap.
   *
   * This is the ONLY surface where the double-print is reachable (the Home never re-mounts `RootApp` across a swap,
   * so `<Static>`'s index survives there and a stray carry would be silently harmless) — which is precisely why the
   * inline negative belongs HERE and would prove nothing on the Home.
   */
  it('a /models reseat on the ALT screen carries the rendered conversation into the reseated store (F1)', async () => {
    const { d } = deps([], [textTurn('sonnet reply'), textTurn('opus reply')]);
    seedCatalogModel(client.db, 'anthropic', 'claude-sonnet-4-6');
    seedCatalogModel(client.db, 'anthropic', 'claude-opus-4-8');
    const cfg = join(cwd, 'alt-carry.toml');
    writeFileSync(cfg, '[preferences]\nalt_screen = true\n');
    const seen: (readonly { role: string; text: string }[])[] = [];
    let call = 0;
    const reseatThenExit: ChatDriver = async (ctx) => {
      seen.push(ctx.store.getSnapshot().state.transcript);
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      if (call++ === 0) {
        await ctx.processLine('first');
        ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
        return { kind: ctx.stopReason() };
      }
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
        global: { ...globalOptions(cwd), configPath: cfg },
        drive: reseatThenExit,
      },
    );
    expect(seen[0]).toEqual([]); // the first session starts empty (nothing to carry)
    // The RESEATED session opens with the prior conversation — not a blank screen. THIS is the bug: before the fix
    // this was `[]`, so the user switched models and the whole chat vanished from the alt screen.
    // (The scripted driver drives `processLine` directly, so the view store holds the user turn; a real session's
    // assistant entry arrives through the event stream, which this fake does not run. The carry is what is asserted.)
    expect(seen[1]).toEqual([
      { role: 'user', text: 'first' },
      {
        role: 'notice',
        text: 'Workspace context sent · /cost',
        disclosure: { id: 'live:note:1', summary: 'Workspace context sent' },
      },
    ]);
  });

  it('the same reseat INLINE seeds NOTHING — <Static> already printed those lines; re-seeding would double-print', async () => {
    const { d } = deps([], [textTurn('sonnet reply'), textTurn('opus reply')]);
    seedCatalogModel(client.db, 'anthropic', 'claude-sonnet-4-6');
    seedCatalogModel(client.db, 'anthropic', 'claude-opus-4-8');
    const cfg = join(cwd, 'inline-carry.toml');
    writeFileSync(cfg, '[preferences]\nalt_screen = false\n'); // INLINE — the opt-out
    const seen: number[] = [];
    const writes: string[] = [];
    let call = 0;
    const reseatThenExit: ChatDriver = async (ctx) => {
      seen.push(ctx.store.getSnapshot().state.transcript.length);
      const stop = ctx.handle.subscribe((event) => ctx.store.apply(event));
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      if (call++ === 0) {
        await ctx.processLine('first');
        ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
        stop();
        return { kind: ctx.stopReason() };
      }
      expect(ctx.intro).toContain('<-> model changed');
      expect(ctx.intro).toContain('This view starts at the model switch.');
      expect(ctx.intro).toContain('ask mode');
      expect(ctx.intro).toContain('Session approvals cleared');
      expect(ctx.intro).toContain('effort');
      await ctx.processLine('/copy-last');
      expect(
        ctx.store
          .getSnapshot()
          .state.transcript.map((entry) => entry.text)
          .join(' '),
      ).toContain('No assistant answer in this view');
      expect(writes.some((value) => value.includes(']52;c;'))).toBe(false);
      await ctx.processLine('second');
      await ctx.processLine('/copy-last');
      stop();
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        writeControl: (sequence) => {
          writes.push(sequence);
        },
        io: { ...d.io, env: { ...d.io.env, LC_ALL: 'C' }, stdoutIsTty: true, stdinIsTty: true },
        global: { ...globalOptions(cwd), color: true, configPath: cfg },
        drive: reseatThenExit,
      },
    );
    expect(writes.filter((value) => value.includes(']52;c;'))).toEqual([
      expect.stringContaining(Buffer.from('opus reply').toString('base64')),
    ]);
    expect(seen).toEqual([0, 0]); // BOTH sessions open empty inline — the carry is dropped by the gate
  });

  it('a /clear stays FRESH — it never carries the outgoing conversation, on either renderer', async () => {
    // `/clear`'s entire contract is a clean slate. It re-drives through `rebuild`, which never sees the carry — but
    // that protection is structural, and structural protections are what a future generalization deletes.
    const { d } = deps([], [textTurn('hi there'), textTurn('second')]);
    const cfg = join(cwd, 'clear-fresh.toml');
    writeFileSync(cfg, '[preferences]\nalt_screen = true\n'); // FULL-SCREEN: the carry WOULD apply if it were passed
    const seen: number[] = [];
    let call = 0;
    const clearThenExit: ChatDriver = async (ctx) => {
      seen.push(ctx.store.getSnapshot().state.transcript.length);
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      if (call++ === 0) {
        await ctx.processLine('first');
        await ctx.processLine('/clear');
        return { kind: ctx.stopReason() };
      }
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
        global: { ...globalOptions(cwd), configPath: cfg },
        drive: clearThenExit,
      },
    );
    expect(seen).toEqual([0, 0]); // the cleared session opens EMPTY even on the full-screen renderer
  });

  it.each([true, false])(
    'omits a stale resume hint after a peer moves the last saved chat during /clear (rebuild fails %s)',
    async (fail) => {
      client.sqlite.close();
      client = createClient(join(home, 'history.db'));
      runMigrations(client.db);
      const peer = createClient(client.path);
      const { d, out, err, sessionId } = deps([], [textTurn('ok')]);
      const history = createChatHistoryStore(peer.db, cwd, {
        uuid: randomUUID,
        now: Date.now,
        heldSessions: () => new Set(),
        writerHeld: (id) => sessionWriterHeld(home, id),
        reserveWriter: (id) => reserveHistoryWriter(home, id),
      });
      let builds = 0;
      try {
        await chatCommand(
          { agent: undefined },
          {
            ...d,
            ...INERT_HOIST,
            io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
            buildSession: async (options) => {
              if (builds++ > 0) {
                (await history.prepare('move', 'all')).publish();
                if (fail) throw new Error('Cannot start replacement');
              }
              return buildChatSession(options);
            },
            drive: async (ctx) => {
              ctx.startSession();
              await ctx.onActivated?.(() => !ctx.shouldStop());
              if (builds === 1) await ctx.processLine('first');
              await ctx.processLine(builds === 1 ? '/clear' : '/exit');
              return { kind: ctx.stopReason() };
            },
          },
        );
        expect(history.list('restore').rows.map((row) => row.id)).toEqual([sessionId]);
        expect(out() + err()).not.toContain('relavium chat resume');
        expect(err().includes('Cannot start replacement')).toBe(fail);
      } finally {
        peer.sqlite.close();
      }
    },
  );

  it('/clear whose FRESH build fails before a saved turn avoids a false recovery claim and ends cleanly (ADR-0062 §7)', async () => {
    const { d, err, store } = deps([], [textTurn('hi there')]);
    let builds = 0;
    // The initial session builds fine; the /clear rebuild REJECTS (e.g. a transient key/MCP fault).
    const buildSession: typeof buildChatSession = (opts) => {
      if (builds++ === 0) return buildChatSession(opts);
      // A message that already ends its sentence, as the key pre-flight's remedy does (MVP-A4).
      return Promise.reject(new Error('no API key for the fresh session.'));
    };
    const driveClear: ChatDriver = (ctx) => {
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      return Promise.resolve({ kind: 'clear' as const }); // request the swap; the rebuild then fails (no await needed)
    };
    const code = await chatCommand({ agent: undefined }, { ...d, buildSession, drive: driveClear });

    expect(code).toBe(EXIT_CODES.chatEnded); // ends cleanly despite the failed rebuild (never hangs/loops)
    expect(err()).toContain('could not start a new session after /clear'); // actionable, swap-kind-aware hint
    expect(err()).not.toContain('relavium chat resume');
    expect(err()).not.toContain('is saved');
    expect(err()).toContain('fresh session.');
    expect(store.loadFull('id-0')?.session.status).toBe('ended'); // the prior session is persisted + resumable
  });

  it('/clear is REJECTED on a non-interactive surface — the session is not swapped (ADR-0049 gate)', async () => {
    // The deps() harness is non-TTY (captureIo), so chatIsInteractive is false → clearSession's gate refuses
    // /clear and NEVER sets clearRequested (a machine stream stays one session lifecycle). This drives the REAL
    // processLine('/clear') → clearSession → stopReason() path the fabricated-outcome /clear tests bypass.
    const { d, err, store, sessionId } = deps(['hello', '/clear', '/exit'], [textTurn('hi there')]);
    const code = await chatCommand({ agent: undefined }, d);
    expect(code).toBe(EXIT_CODES.chatEnded);
    expect(err()).toContain('needs an interactive terminal'); // the actionable rejection hint
    // NOT swapped: the ORIGINAL session id-0 kept its 'hello' exchange; no fresh session was built.
    const rows = store.loadFull(sessionId);
    expect(rows?.messages).toHaveLength(2); // user 'hello' + assistant 'hi there' — one session, not cleared
    expect(rows?.session.status).toBe('ended');
  });

  it('the standalone reseat discloses on the new active transcript before consuming committed evidence', async () => {
    const { d, store, err } = deps([], [textTurn('first reply')]);
    let driveCount = 0;
    const drive: ChatDriver = async (ctx) => {
      if (driveCount++ === 0) {
        ctx.startSession();
        await ctx.onActivated?.(() => !ctx.shouldStop());
        await ctx.processLine('first');
        const turn = store.reserveEffectTurnKey(ctx.handle.sessionId);
        const journal = createEffectJournalStore(client.db, {
          uuid: () => 'reseat-effect',
          now: () => 0,
        });
        const identity = {
          scope: `session:${encodeURIComponent(ctx.handle.sessionId)}:${String(turn)}`,
          slot: 0,
          toolId: 'run_command',
        };
        journal.prepare(
          identity,
          { kind: 'session', sessionId: ctx.handle.sessionId, turn },
          { providerAttempt: 1, toolCallId: `session-tool:${String(turn)}:0` },
          3,
          'digest',
        );
        journal.settle(identity, 'committed');
        ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
        return { kind: ctx.stopReason() };
      }
      expect(client.sqlite.prepare('SELECT * FROM run_effects').all()).toHaveLength(1);
      expect(
        ctx.store
          .getSnapshot()
          .state.transcript.some((entry) => entry.text.includes('external effect')),
      ).toBe(false);
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      expect(client.sqlite.prepare('SELECT * FROM run_effects').all()).toEqual([]);
      expect(
        ctx.store
          .getSnapshot()
          .state.transcript.some(
            (entry) =>
              entry.role === 'notice' &&
              entry.text.includes('landed in a turn that did not complete'),
          ),
      ).toBe(true);
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    expect(
      await chatCommand(
        { agent: undefined },
        { ...d, ...INERT_HOIST, io: { ...d.io, stdoutIsTty: true, stdinIsTty: true }, drive },
      ),
    ).toBe(EXIT_CODES.chatEnded);
    expect(driveCount).toBe(2);
    expect(err()).not.toContain('external effect');
  });

  it('names both providers after a switch between namesake models', async () => {
    const { d } = deps([], []);
    const first = scriptedProvider([textTurn('hello')]);
    const second = scriptedProvider([], 'openai');
    const intros: (string | undefined)[] = [];
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        ...INERT_HOIST,
        io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
        providers: {
          keyFor: () => 'test-key',
          resolveProvider: (id) =>
            id === 'anthropic' ? first : id === 'openai' ? second : undefined,
        },
        drive: async (ctx) => {
          intros.push(ctx.intro);
          ctx.startSession();
          void ctx.onActivated?.(() => !ctx.shouldStop());
          if (intros.length === 1) {
            await ctx.processLine('first');
            ctx.onReseat?.({ modelId: DEFAULT_CHAT_MODEL, provider: 'openai' });
          } else await ctx.processLine('/exit');
          return { kind: ctx.stopReason() };
        },
      },
    );
    expect(intros[1]).toContain('anthropic / default / ' + DEFAULT_CHAT_MODEL);
    expect(intros[1]).toContain('openai / default / ' + DEFAULT_CHAT_MODEL);
  });

  it('/models reseat: rebinds the model on the SAME session, carrying the transcript + per-turn attribution (ADR-0059)', async () => {
    const { d, store } = deps([], [textTurn('sonnet reply'), textTurn('opus reply')]);
    // Seed both models into the catalog so attribution resolves the model string → the FK-target UUID.
    const sonnetId = seedCatalogModel(client.db, 'anthropic', DEFAULT_CHAT_MODEL);
    const opusId = seedCatalogModel(client.db, 'anthropic', 'claude-opus-4-8');
    // A live reseat is TTY-interactive only (like `/clear`), so `onReseat` is wired only on an interactive io.
    const interactiveIo = { ...d.io, stdoutIsTty: true, stdinIsTty: true };
    const seen: string[] = [];
    const intros: (string | undefined)[] = [];
    let call = 0;
    const reseatThenExit: ChatDriver = async (ctx) => {
      seen.push(ctx.handle.sessionId);
      intros.push(ctx.intro);
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      if (call++ === 0) {
        await ctx.processLine('first'); // a turn on the sonnet-bound session ⇒ persisted (attributed to sonnet)
        ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' }); // switch to opus
        return { kind: ctx.stopReason() }; // 'reseat'
      }
      await ctx.processLine('second'); // a turn on the opus-bound session ⇒ persisted (attributed to opus)
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    const code = await chatCommand(
      { agent: undefined },
      { ...d, ...INERT_HOIST, io: interactiveIo, drive: reseatThenExit },
    );
    expect(code).toBe(EXIT_CODES.chatEnded);

    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]); // a reseat CONTINUES the same session (unlike /clear's new id)
    expect(intros[0]).toBeUndefined(); // the original session has no intro
    // The marker names BOTH ends of the switch (2.6.C) — it now lands beneath a conversation the user can still see,
    // so "what changed" is the useful thing to say, not "here is your new model" to an empty screen.
    expect(intros[1]).toContain(`${DEFAULT_CHAT_MODEL} -> claude-opus-4-8`);
    // ADR-0059 BINDS this disclosure clause: tool arguments and results do not cross a reseat. ADR-0128 (Accepted
    // 2026-11-15) refines it — content-free records of tool names and outcomes DO cross — and the notice must say
    // both, so each half is asserted, not just present.
    expect(intros[1]).toContain(
      'Prior tool arguments and results (including files a tool read) are not carried',
    );
    expect(intros[1]).toContain(
      'content-free records of earlier tool calls (tool name and outcome)',
    );
    expect(intros[1]).toContain('what you were asked and how you answered'); // ADR-0133
    expect(intros[1]).toContain('@-attached file contents included');

    const full = store.loadFull('id-0');
    expect(full?.session.agentSnapshot?.model).toBe('claude-opus-4-8'); // rebound to the target model
    expect(full?.session.modelId).toBe(opusId); // the reseated session's coarse primary = the new model's catalog id
    // The transcript carried across the switch: turn 1 (sonnet) + turn 2 (opus) — 4 sequenced rows, one session,
    // each assistant row ATTRIBUTED to the model that produced it (its catalog UUID, ADR-0059).
    expect(full?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(full?.messages[1]?.content[0]).toEqual({ type: 'text', text: 'sonnet reply' });
    expect(full?.messages[1]?.modelId).toBe(sonnetId); // turn 1 produced by the ORIGINAL model
    expect(full?.messages[3]?.content[0]).toEqual({ type: 'text', text: 'opus reply' });
    expect(full?.messages[3]?.modelId).toBe(opusId); // turn 2 produced by the NEW model
    expect(full?.messages[0]?.modelId).toBeUndefined(); // a user row carries no producing model
    expect(full?.session.totalCostMicrocents).toBeGreaterThan(0); // both turns' cost accrued (carried, not reset)
  });

  it.each(['teardown', 'build'])(
    'refuses a changed account during standalone /models %s',
    async (phase) => {
      const { d, err, store } = deps([], [textTurn('hello')]);
      const io = { ...d.io, stdoutIsTty: true, stdinIsTty: true };
      let current = true;
      const drive: ChatDriver = async (ctx) => {
        ctx.startSession();
        void ctx.onActivated?.(() => !ctx.shouldStop());
        await ctx.processLine('hello');
        ctx.onReseat?.({
          modelId: 'claude-opus-4-8',
          provider: 'anthropic',
          connectionCurrent: () => current,
        });
        if (phase === 'teardown') current = false;
        return { kind: ctx.stopReason() };
      };
      const buildResumedSession = vi.fn<typeof buildResumedChatSession>(async (options) => {
        const built = await buildResumedChatSession(options);
        current = false;
        return built;
      });
      await chatCommand(
        { agent: undefined },
        { ...d, ...INERT_HOIST, io, drive, buildResumedSession },
      );
      expect(buildResumedSession).toHaveBeenCalledTimes(phase === 'build' ? 1 : 0);
      expect(err()).toContain('The selected connection changed');
      expect(err()).toContain('relavium chat resume id-0');
      expect(store.loadFull('id-0')?.session.agentSnapshot?.model).not.toBe('claude-opus-4-8');
    },
  );

  it.each(['build', 'publication'])(
    'returns paused drafts and file references to the saved model on %s failure',
    async (failure) => {
      const { d, store, sessionId } = deps([], [textTurn('hello')]);
      const attachment = {
        kind: 'file' as const,
        path: 'report.txt',
        content: 'private draft',
        sizeBytes: 13,
        canonicalTouch: join(cwd, 'report.txt'),
      };
      let rounds = 0;
      const drive: ChatDriver = async (ctx) => {
        ctx.startSession();
        void ctx.onActivated?.(() => !ctx.shouldStop());
        if (rounds++ === 0) {
          await ctx.processLine('first');
          expect(queueDraft(ctx.store, 'review @report.txt', [attachment], true)).toBe(true);
          ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
          return { kind: ctx.stopReason() };
        }
        expect(ctx.store.getSnapshot().queue).toMatchObject({
          paused: true,
          items: [
            {
              text: 'review @report.txt',
              attachments: [{ path: 'report.txt', canonicalTouch: attachment.canonicalTouch }],
            },
          ],
        });
        expect(ctx.intro).toContain('Model switch failed');
        return { kind: 'exit' };
      };
      const result = await chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
          drive,
          buildResumedSession: async (options) => {
            if (options.reseated) {
              if (failure === 'build') throw new Error('cannot build');
              vi.spyOn(store, 'updateSession').mockImplementationOnce(() => {
                throw new Error('cannot publish');
              });
            }
            return buildResumedChatSession(options);
          },
        },
      );
      expect(result).toBe(EXIT_CODES.chatEnded);
      expect(rounds).toBe(2);
      expect(store.loadFull(sessionId)?.session.agentSnapshot?.model).toBe('claude-haiku-5-5');
      expect(store.loadMessages(sessionId)).toHaveLength(2);
    },
  );

  it.each([
    [false, false],
    [true, false],
    [true, true],
  ] as const)(
    'opens local chat in the current mode after tool refresh fails (queued %s, changed default %s)',
    async (queued, changedDefault) => {
      const { AUTO_RISKS_VERSION } = await import('@relavium/shared');
      const configPath = join(home, 'chosen.toml');
      const accepted =
        '[preferences]\ndefault_mode="auto"\nauto_risks_accepted=' + String(AUTO_RISKS_VERSION);
      writeFileSync(configPath, changedDefault ? '[preferences]\ndefault_mode="ask"' : accepted);
      client.sqlite.close();
      client = createClient(join(home, 'history.db'));
      runMigrations(client.db);
      const { d, store, sessionId } = deps([], [textTurn('hello')]);
      const claims: boolean[] = [];
      let rounds = 0,
        builds = 0;
      const drive: ChatDriver = async (ctx) => {
        ctx.startSession();
        void ctx.onActivated?.(() => !ctx.shouldStop());
        if (rounds++ === 0) {
          expect(ctx.store.getSnapshot().mode).toBe(changedDefault ? 'ask' : 'auto');
          if (!changedDefault) ctx.onModeChange?.('ask');
          await ctx.processLine('first');
          if (changedDefault) writeFileSync(configPath, accepted);
          if (queued) expect(queueDraft(ctx.store, 'paused', [], true)).toBe(true);
          ctx.onReseat?.({
            modelId: 'claude-haiku-5-5',
            provider: 'anthropic',
            refreshTools: 'ask',
          });
          return { kind: ctx.stopReason() };
        }
        expect(ctx.store.getSnapshot().mode).toBe('ask');
        expect(ctx.store.getSnapshot().queue.items).toHaveLength(queued ? 1 : 0);
        if (queued) expect(ctx.store.getSnapshot().queue.paused).toBe(true);
        expect(ctx.intro).toContain('Tool refresh failed');
        return { kind: 'exit' };
      };
      const code = await chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          global: { ...d.global, configPath },
          io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
          drive,
          buildResumedSession: async (options) => {
            claims.push(sessionWriterHeld(home, sessionId));
            expect(options.startingMode?.mode).toBe('ask');
            if (!builds++) throw new Error('cannot build');
            expect(options.pauseAttachments).toBe(true);
            return buildResumedChatSession(options);
          },
        },
      );
      expect(code).toBe(EXIT_CODES.chatEnded);
      expect(rounds).toBe(2);
      expect(builds).toBe(2);
      expect(claims).toEqual([true, true]);
      expect(sessionWriterHeld(home, sessionId)).toBe(false);
      const saved = store.loadMessages(sessionId);
      expect(saved.filter((entry) => entry.role === 'user')).toHaveLength(1);
      expect(saved.filter((entry) => entry.role === 'assistant')).toHaveLength(1);
    },
  );

  it.each(['invalid', 'missing'])(
    'keeps the chat open when a %s configuration prevents tool refresh',
    async (state) => {
      const configPath = join(home, 'chosen.toml');
      writeFileSync(configPath, '[preferences]');
      const { d } = deps([], [textTurn('first reply')]);
      const drive: ChatDriver = async (ctx) => {
        ctx.startSession();
        void ctx.onActivated?.(() => !ctx.shouldStop());
        await ctx.processLine('first');
        expect(queueDraft(ctx.store, 'later', [], true)).toBe(true);
        if (state === 'missing') renameSync(configPath, configPath + '.moved');
        else writeFileSync(configPath, '[preferences');
        ctx.onReseat?.({ modelId: 'claude-haiku-5-5', provider: 'anthropic', refreshTools: 'ask' });
        expect(ctx.shouldStop()).toBe(false);
        expect(ctx.store.getSnapshot().queue).toMatchObject({
          paused: true,
          items: [{ text: 'later' }],
        });
        expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).toContain(
          'Cannot refresh tools',
        );
        return { kind: 'exit' };
      };
      expect(
        await chatCommand(
          { agent: undefined },
          {
            ...d,
            ...INERT_HOIST,
            global: { ...d.global, configPath },
            io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
            drive,
          },
        ),
      ).toBe(EXIT_CODES.chatEnded);
    },
  );
  it.each([false, true])(
    'keeps paused drafts and the send guard after tool refresh loses a key (recovery %s)',
    async (recover) => {
      const { d, store, sessionId } = deps([], [textTurn('first reply')]);
      let hasKey = true,
        rounds = 0,
        builds = 0;
      const drive: ChatDriver = async (ctx) => {
        ctx.startSession();
        void ctx.onActivated?.(() => !ctx.shouldStop());
        if (!rounds++) {
          await ctx.processLine('first');
          expect(queueDraft(ctx.store, 'later', [], true)).toBe(true);
          hasKey = false;
          ctx.onReseat?.({
            modelId: 'claude-haiku-5-5',
            provider: 'anthropic',
            refreshTools: 'ask',
          });
          return { kind: ctx.stopReason() };
        }
        await ctx.processLine('cannot send');
        expect(ctx.store.getSnapshot().queue).toMatchObject({
          paused: true,
          items: [{ text: 'later' }],
        });
        expect(JSON.stringify(ctx.store.getSnapshot().state.transcript)).toContain('/models');
        return { kind: 'exit' };
      };
      const code = await chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          providers: { ...scriptedResolver([textTurn('first reply')]), hasKey: () => hasKey },
          io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
          drive,
          buildResumedSession: async (options) => {
            builds++;
            expect(options.deferMissingKey).toBe(true);
            if (recover && builds === 1) throw new Error('unavailable');
            return buildResumedChatSession(options);
          },
        },
      );
      expect(code).toBe(EXIT_CODES.chatEnded);
      expect(rounds).toBe(2);
      expect(builds).toBe(recover ? 2 : 1);
      expect(store.loadMessages(sessionId).filter((entry) => entry.role === 'user')).toHaveLength(
        1,
      );
    },
  );
  it('/models reseat whose rebuild fails surfaces the resumable prior session and ends cleanly (ADR-0059)', async () => {
    const { d, out, err, store } = deps([], [textTurn('hi there')]);
    const interactiveIo = { ...d.io, stdoutIsTty: true, stdinIsTty: true };
    // The reseat's resumed build REJECTS (e.g. a transient MCP/key fault binding the new model).
    const buildResumedSession: typeof buildResumedChatSession = () =>
      Promise.reject(new Error('reseat build failed'));
    const reseat: ChatDriver = async (ctx) => {
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      await ctx.processLine('hello'); // a real turn on the OLD session ⇒ persisted + resumable
      ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
      return { kind: ctx.stopReason() };
    };
    const code = await chatCommand(
      { agent: undefined },
      { ...d, ...INERT_HOIST, io: interactiveIo, buildResumedSession, drive: reseat },
    );
    expect(code).toBe(EXIT_CODES.chatEnded); // ends cleanly despite the failed rebuild (never hangs/loops)
    expect(err()).toContain('could not start a new session after a model switch'); // swap-kind-aware hint
    expect(err()).toContain('relavium chat resume id-0');
    expect(out()).not.toContain('relavium chat resume'); // the recovery hint was already on stderr
    expect(store.loadFull('id-0')?.session.status).toBe('ended'); // the prior session is persisted + resumable
  });

  it('a live reseat is gated OFF on a non-interactive surface — onReseat is not wired (ADR-0049 parity)', async () => {
    // The default deps() harness io is non-TTY, so `chatIsInteractive` is false → `onReseat` is NOT wired (a
    // machine/plain stream stays one session lifecycle, exactly as `/clear` is gated off there).
    const { d, store } = deps([], [textTurn('hi there')]);
    let onReseatWired = true;
    const driver: ChatDriver = async (ctx) => {
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      await ctx.processLine('hello');
      onReseatWired = ctx.onReseat !== undefined;
      ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' }); // a no-op when unwired
      return { kind: ctx.stopReason() };
    };
    const code = await chatCommand({ agent: undefined }, { ...d, drive: driver });
    expect(code).toBe(EXIT_CODES.chatEnded);
    expect(onReseatWired).toBe(false); // no live reseat on a machine/plain stream
    // NOT reseated: id-0 kept its one 'hello' exchange, still bound to the ORIGINAL model.
    const full = store.loadFull('id-0');
    expect(full?.messages).toHaveLength(2);
    expect(full?.session.agentSnapshot?.model).toBe(DEFAULT_CHAT_MODEL);
  });

  it('chat --json drives the headless stream: stdout pure NDJSON, the unknown-slash diagnostic on stderr', async () => {
    const { io, out, err } = captureIo();
    const store = createSessionStore(client.db);
    let id = 0;
    const provider = scriptedProvider([textTurn('hi there')]);
    const requests: LlmRequest[] = [];
    const d: ChatCommandDeps = {
      io: { ...io, stdin: Readable.from(['hello\n/bogus\n']) },
      global: { ...globalOptions(cwd), json: true },
      providers: {
        keyFor: () => 'fixture-key',
        resolveProvider: (requested) =>
          requested !== provider.id
            ? undefined
            : {
                ...provider,
                stream: (request, key, options) => {
                  requests.push(request);
                  return provider.stream(request, key, options);
                },
              },
      },
      openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
      drive: driveJson,
      now: () => 0,
      uuid: () => `id-${id++}`, // sessionId = id-0; message ids advance, so no PK collision
    };
    expect(await chatCommand({ agent: undefined }, d)).toBe(EXIT_CODES.chatEnded);
    // parseNdjson throws if a human line leaked onto stdout; the /bogus notice must be on stderr only.
    const types = parseNdjson<{ type: string }>(out()).map((e) => e.type);
    expect(types.slice(0, 2)).toEqual(['session:started', 'session:context_loaded']);
    expect(types.filter((type) => type === 'session:context_loaded')).toHaveLength(1);
    expect(types).toContain('session:turn_completed');
    expect(types.at(-1)).toBe('session:cancelled'); // the terminal flushed via runReplLoop's finalize wiring
    expect(out()).not.toContain('Unknown command'); // the diagnostic did NOT leak to stdout
    expect(err()).toContain('Unknown command.'); // it went to stderr
    expect(requests).toHaveLength(1);
    const request = requests[0];
    if (request === undefined) throw new Error('Expected the default chat to prepare a request');
    expect(request.system).not.toContain('origin="host environment"');
    const opening = (request.messages[0]?.content ?? [])
      .flatMap((part) => (part.type === 'text' ? [part.text] : []))
      .join('\n');
    expect(opening).toContain('origin="host environment"');
    expect(JSON.stringify(request.messages)).toContain('Mode: ask.');
    const regionReport = process.env['RELAVIUM_DEFAULT_CHAT_REPORT'];
    if (regionReport !== undefined && regionReport !== '') {
      writeFileSync(
        regionReport,
        JSON.stringify({
          totalTokens: estimateRequestTokens({ ...request, system: request.system ?? '' }),
          fixedTokens: estimateRequestTokens({
            ...request,
            system: request.system ?? '',
            messages: [],
          }),
          tools: request.tools?.length ?? 0,
        }),
      );
    }

    const resumed = captureIo();
    expect(
      await chatResumeCommand(
        { sessionId: 'id-0' },
        {
          ...d,
          io: { ...resumed.io, stdin: Readable.from(['next\n']) },
          providers: scriptedResolver([textTurn('resumed reply')]),
        },
      ),
    ).toBe(EXIT_CODES.chatEnded);
    const events = parseNdjson<{ type: string; totalTokens?: number }>(resumed.out());
    expect(events[0]?.type).toBe('session:context_loaded');
    expect(events[0]?.totalTokens).toBeGreaterThan(0);
    expect(events.filter(({ type }) => type === 'session:context_loaded')).toHaveLength(1);
    expect(events.map(({ type }) => type)).not.toContain('session:started');
    expect(resumed.out()).not.toContain('relavium-context');
    expect(resumed.err()).not.toContain('Workspace context sent');
  });

  it.each(['success', 'failure', 'cancelled'] as const)(
    'actual summary JSON preserves earlier unknown coverage on %s',
    async (outcome) => {
      const missing: StreamChunk[] = [
        { type: 'text_delta', text: 'first answer' },
        { type: 'stop', stopReason: 'stop', usage: { kind: 'missing', reason: 'not_reported' } },
      ];
      const { d, out, store } = deps([], [missing, textTurn('second answer')]);
      const resolver = d.providers;
      const base = resolver?.resolveProvider('anthropic');
      if (base === undefined || resolver === undefined) throw new Error('offline provider missing');
      let calls = 0;
      let cancelSummary: (() => void) | undefined;
      expect(
        await chatCommand(
          { agent: undefined },
          {
            ...d,
            global: { ...d.global, json: true },
            io: { ...d.io, stdin: Readable.from(['first\nsecond\n/compact\n/exit\n']) },
            providers: {
              keyFor: resolver.keyFor,
              resolveProvider: () => ({
                ...base,
                async *stream(...args) {
                  calls++;
                  if (calls <= 2) {
                    yield* base.stream(...args);
                    return;
                  }
                  yield { type: 'text_delta', text: 'offline summary' };
                  if (outcome === 'failure')
                    throw Object.assign(
                      new Error('offline summary refusal'),
                      makeLlmError({
                        provider: 'anthropic',
                        kind: 'content_filter',
                        message: 'offline summary refusal',
                      }),
                    );
                  if (outcome === 'cancelled') {
                    cancelSummary?.();
                    throw Object.assign(
                      new Error('offline summary cancelled'),
                      makeLlmError({
                        provider: 'anthropic',
                        kind: 'cancelled',
                        message: 'offline summary cancelled',
                      }),
                    );
                  }
                  yield {
                    type: 'stop',
                    stopReason: 'stop',
                    usage: { kind: 'missing', reason: 'not_reported' },
                  };
                },
              }),
            },
            drive: (ctx) => {
              cancelSummary = ctx.onAbort;
              return driveJson(ctx);
            },
          },
        ),
      ).toBe(EXIT_CODES.chatEnded);
      expect(calls).toBe(3);
      const events = parseNdjson<SessionStreamHandleEvent>(out());
      const compactingIndex = events.findIndex((event) => event.type === 'session:compacting');
      expect(compactingIndex).toBeGreaterThan(0);
      expect(events[compactingIndex]?.usageCoverage).toEqual({
        unverified: false,
        pendingInvocations: 0,
        unknownCalls: 1,
      });
      const summaryPending = events
        .slice(compactingIndex)
        .find((event) => event.type === 'cost:usage_pending');
      expect(summaryPending?.usageCoverage).toEqual({
        unverified: false,
        pendingInvocations: 1,
        unknownCalls: 1,
      });
      const end = events.at(-1);
      expect(end?.type).toBe('session:cancelled');
      const snapshot = store.loadSessionCostBreakdown('id-0');
      expect(snapshot.coverage).toEqual({
        unverified: false,
        pendingInvocations: 0,
        unknownCalls: 2,
      });
      expect(end?.usageCoverage).toEqual(snapshot.coverage);
      expect(end?.cumulativeCostMicrocents).toBe(snapshot.totalCostMicrocents);
      expect(snapshot.totalCostMicrocents).toBeGreaterThan(0);
      expect(snapshot.rows.reduce((sum, row) => sum + row.callCount, 0)).toBe(1);
      if (outcome === 'success') {
        const summary = events.find((event) => event.type === 'session:compacted');
        expect(summary?.usageCoverage).toEqual(snapshot.coverage);
        expect(
          summary?.type === 'session:compacted' ? summary.summaryUsageCoverage : undefined,
        ).toEqual({ unverified: false, pendingInvocations: 0, unknownCalls: 1 });
      } else {
        expect(events.some((event) => event.type === 'session:compacted')).toBe(false);
        if (outcome === 'failure')
          expect(events.some((event) => event.type === 'session:compaction_failed')).toBe(true);
      }
    },
  );

  it('chat --json /help writes the command list to stderr, never the stdout NDJSON stream', async () => {
    const { io, out, err } = captureIo();
    const store = createSessionStore(client.db);
    let id = 0;
    const d: ChatCommandDeps = {
      io: { ...io, stdin: Readable.from(['/help\n']) },
      global: { ...globalOptions(cwd), json: true },
      providers: scriptedResolver([textTurn('unused')]),
      openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
      drive: driveJson,
      now: () => 0,
      uuid: () => `id-${id++}`,
    };
    expect(await chatCommand({ agent: undefined }, d)).toBe(EXIT_CODES.chatEnded);
    parseNdjson(out()); // throws if a human /help line leaked onto stdout
    expect(out()).not.toContain('/help'); // the list did NOT pollute the event stream
    expect(err()).toContain('/export'); // it went to stderr
    expect(err()).toContain('/clear  Interactive only');
    expect(err()).not.toMatch(/Shift\+Tab|Ctrl\+T|\/mode \[mode\]/u);
  });

  it('chat --json /export emits a session:exported event on stdout (the machine path)', async () => {
    const { io, out } = captureIo();
    const store = createSessionStore(client.db);
    let id = 0;
    const d: ChatCommandDeps = {
      io: { ...io, stdin: Readable.from(['hello\n/export\n']) },
      global: { ...globalOptions(cwd), json: true },
      providers: scriptedResolver([textTurn('hi there')]),
      openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
      drive: driveJson,
      now: () => 0,
      uuid: () => `id-${id++}`, // sessionId = id-0; message ids advance, so no PK collision
    };
    expect(await chatCommand({ agent: undefined }, d)).toBe(EXIT_CODES.chatEnded);
    const exported = parseNdjson<{ type: string; workflowPath?: string }>(out()).find(
      (e) => e.type === 'session:exported',
    );
    expect(exported).toBeDefined(); // /export emits the event on the --json stream, not just a stderr line
    expect(exported?.workflowPath).toBe(exportedAt(cwd, 'exported-session-id-0'));
  });

  it('answers an unknown slash line without echoing any text or control bytes', async () => {
    const { d, err } = deps(['/\x1b[2Jboom', '/exit'], [textTurn('x')]);
    await chatCommand({ agent: undefined }, d);
    expect(err()).not.toContain('\x1b'); // the raw ESC never reached stderr
    expect(err()).not.toContain('boom');
    expect(err()).toContain('Use /help for commands.');
  });

  it('propagates a driver rejection AND still runs teardown (the anti-hang/propagation contract)', async () => {
    // A driver that rejects models the unexpected-turn-core throw (processLine rejecting in the plain path,
    // or driveInk's rejectExit): the command must propagate it (→ exit 1) while its finally still tears down.
    const { d } = deps([], [textTurn('x')]);
    let closed = false;
    const store = createSessionStore(client.db);
    const failingDrive: ChatDriver = (ctx) => {
      ctx.startSession();
      void ctx.onActivated?.(() => !ctx.shouldStop());
      return Promise.reject(new Error('boom'));
    };
    await expect(
      chatCommand(
        { agent: undefined },
        {
          ...d,
          openSessionStore: () => ({ store, db: client.db, close: () => (closed = true) }),
          drive: failingDrive,
        },
      ),
    ).rejects.toThrow('boom');
    expect(closed).toBe(true); // opened.close() ran in the finally despite the rejection
  });

  it('surfaces an un-inferrable default model as a clean exit-2 CliError (before any session)', async () => {
    // A [chat].default_model the provider-inference can't map ⇒ buildChatSession throws CliError (exit 2).
    const { d } = deps(['/exit'], [textTurn('x')]);
    const bad: ChatCommandDeps = {
      ...d,
      // Override the session builder to force the unknown-model path deterministically.
      buildSession: () => {
        throw Object.assign(new Error('cannot infer a provider for chat model'), {
          code: 'invalid_invocation',
        });
      },
    };
    await expect(chatCommand({ agent: undefined }, bad)).rejects.toThrow(/cannot infer a provider/);
  });

  /** Write an --agent file declaring one stdio MCP server (the injected startMcpClient never spawns it). */
  function writeMcpAgent(): string {
    const p = join(cwd, 'mcp.agent.yaml');
    writeFileSync(p, MCP_AGENT_YAML);
    return p;
  }

  it('binds the default standalone editor to the original native registry', async () => {
    const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
    const marker = join(cwd, 'editor-started');
    const release = join(cwd, 'editor-release');
    const script = fileURLToPath(new URL('../render/fixtures/native-editor.mjs', import.meta.url));
    const { d } = deps([], []);
    const drive: ChatDriver = async (ctx) => {
      ctx.startSession();
      ctx.store.notice('editor transcript witness');
      if (ctx.suspendPort === undefined) throw new Error('default editor suspend port is missing');
      ctx.suspendPort.attach((body) => body());
      const editing = ctx.processLine('/edit');
      try {
        await vi.waitFor(
          () => {
            expect(invocation.registry.activeOwners, 'NATIVE_STANDALONE_EDITOR_FORWARDING').toBe(4);
            expect(readFileSync(marker, 'utf8')).toBe('ready\n');
          },
          { interval: 5, timeout: 30_000 },
        );
      } finally {
        writeFileSync(release, 'release');
        await editing;
        ctx.suspendPort.attach(undefined);
      }
      await vi.waitFor(() => expect(invocation.registry.activeOwners).toBe(3));
      expect(readFileSync(marker, 'utf8')).toBe('ready\nreleased\n');
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    expect(
      await chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          invocation,
          io: {
            ...d.io,
            stdoutIsTty: true,
            stdinIsTty: true,
            env: { EDITOR: `"${process.execPath}" "${script}" "${marker}" "${release}"` },
          },
          drive,
        },
      ),
    ).toBe(EXIT_CODES.chatEnded);
    expect(existsSync(marker)).toBe(true);
  }, 10000);

  it('does not acquire a new Auto default during resume selection', async () => {
    const configPath = join(home, 'chosen.toml');
    const { AUTO_RISKS_VERSION } = await import('@relavium/shared');
    const save = (mode: string) =>
      writeFileSync(
        configPath,
        '[preferences]\ndefault_mode="' +
          mode +
          '"\nauto_risks_accepted=' +
          String(AUTO_RISKS_VERSION),
      );
    save('ask');
    const { d, store } = deps(['/exit'], []);
    const global = { ...d.global, configPath };
    await chatCommand({ agent: undefined }, { ...d, global });
    const sessionId = store.listSessions()[0]?.id;
    if (!sessionId) throw new Error('Missing saved session');
    const buildResumedSession = vi.fn(buildResumedChatSession);
    await expect(
      chatResumeCommand(
        { sessionId },
        {
          ...d,
          ...INERT_HOIST,
          global,
          buildResumedSession,
          invocation: createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() }),
          io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
          openSessionStore: () => {
            save('auto');
            return { store, db: client.db, close: () => undefined };
          },
        },
      ),
    ).rejects.toThrow('Starting auto mode is no longer admitted');
    expect(buildResumedSession).not.toHaveBeenCalled();
  });

  it.each(['fresh', 'resumed'] as const)(
    'shares the pinned HTTP ceiling through %s, clear and reseat',
    async (entry) => {
      const configPath = join(home, 'chosen.toml');
      const save = (...domains: string[]) =>
        writeFileSync(configPath, '[chat_http]\nallowed_domains = ' + JSON.stringify(domains));
      save('a.example', 'b.example');
      const { d, store } = deps([], []);
      const global = { ...d.global, configPath };
      let sessionId = '';
      if (entry === 'resumed') {
        await chatCommand({ agent: undefined }, { ...d, global, drive: linesDriver(['/exit']) });
        sessionId = store.listSessions()[0]?.id ?? '';
        expect(sessionId).not.toBe('');
      }
      const starts: NonNullable<Parameters<typeof buildChatSession>[0]['startingMode']>[] = [];
      const capture = (options: Pick<Parameters<typeof buildChatSession>[0], 'startingMode'>) => {
        if (!options.startingMode?.http) throw new Error('Missing HTTP owner');
        starts.push(options.startingMode);
        expect(options.startingMode.http.domains()).toEqual(
          starts.length === 1 ? ['a.example', 'b.example'] : ['b.example'],
        );
      };
      const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
      const run: ChatCommandDeps & ChatResumeCommandDeps = {
        ...d,
        ...INERT_HOIST,
        global,
        invocation,
        io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
        buildSession: (options) => {
          capture(options);
          return buildChatSession(options);
        },
        buildResumedSession: (options) => {
          capture(options);
          return buildResumedChatSession(options);
        },
        drive: async (ctx) => {
          ctx.startSession();
          await ctx.onActivated?.(() => !ctx.shouldStop());
          if (starts.length === 1) {
            save('b.example');
            return { kind: 'clear' };
          }
          if (starts.length === 2) {
            save('a.example', 'b.example', 'c.example');
            ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
            return { kind: ctx.stopReason() };
          }
          await ctx.processLine('/exit');
          return { kind: ctx.stopReason() };
        },
      };
      if (entry === 'resumed') await chatResumeCommand({ sessionId }, run);
      else await chatCommand({ agent: undefined }, run);
      expect(starts).toHaveLength(3);
      expect(starts[0]?.http).toBe(starts[2]?.http);
      expect(starts[0]?.http?.permits('https://a.example')).toBe(false);
      expect(starts.map((item) => item.ignoredAddition)).toEqual([false, false, true]);
    },
  );

  it.each([
    ['fresh', 'clear'],
    ['fresh', 'reseat'],
    ['resumed', 'clear'],
    ['resumed', 'reseat'],
  ] as const)(
    'retains the real consent gate and native authority through a %s standalone %s rebuild',
    async (entry, replacement) => {
      const agentPath = writeMcpAgent();
      const spawn = await resolveStdioSpawn(
        { serverId: 'fs', provenance: { kind: 'inline' }, command: 'node', args: [], env: {} },
        cwd,
      );
      appendGrant(mcpConsentPath(home), {
        v: 1,
        digest: fingerprint(spawn),
        command: spawn.command,
        args: [...spawn.args],
        envNames: [],
        cwd: spawn.cwd,
        grantedAt: '2026-10-16T00:00:00.000Z',
      });
      const { d, err, store } = deps([], []);
      const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
      let starts = 0;
      let nativeCreations = 0;
      const connect: NonNullable<Parameters<typeof buildChatSession>[0]['startMcpClient']> = (
        servers,
      ) => {
        starts++;
        return realStartMcpClient(
          servers.map((server) => ({ ...server, open: () => Promise.resolve(mcpConn().conn) })),
        );
      };
      let drives = 0;
      const drive: ChatDriver = async (ctx) => {
        ctx.startSession();
        await ctx.onActivated?.(() => !ctx.shouldStop());
        if (drives++ === 0) {
          if (replacement === 'clear') return { kind: 'clear' };
          ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
          return { kind: ctx.stopReason() };
        }
        await ctx.processLine('/exit');
        return { kind: ctx.stopReason() };
      };
      let originalSessionId = '';
      if (entry === 'resumed') {
        await chatCommand(
          { agent: agentPath },
          {
            ...d,
            drive: linesDriver(['/exit']),
            buildSession: (options) => buildChatSession({ ...options, startMcpClient: connect }),
          },
        );
        originalSessionId = store.listSessions()[0]?.id ?? '';
        expect(originalSessionId).not.toBe('');
      }
      const nativeDeps: ChatCommandDeps & ChatResumeCommandDeps = {
        ...d,
        ...INERT_HOIST,
        invocation,
        io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
        drive,
        // Keep the production consent gate untouched. Fake only the post-consent connection.
        buildSession: async (options) => {
          await witnessNativeToolProcess(
            options.nativeProcesses,
            invocation,
            cwd,
            drives === 0 ? 2 : 3,
          );
          nativeCreations++;
          return buildChatSession({ ...options, startMcpClient: connect });
        },
        buildResumedSession: async (options) => {
          await witnessNativeToolProcess(
            options.nativeProcesses,
            invocation,
            cwd,
            drives === 0 ? 2 : 3,
          );
          nativeCreations++;
          return buildResumedChatSession({ ...options, startMcpClient: connect });
        },
      };
      if (entry === 'resumed') {
        await chatResumeCommand({ sessionId: originalSessionId }, nativeDeps);
      } else {
        await chatCommand({ agent: agentPath }, nativeDeps);
      }
      expect(nativeCreations, 'NATIVE_STANDALONE_BUILD_FORWARDING').toBe(2);
      expect(starts, 'CONSENT_REBUILD_FORWARDING').toBe(entry === 'resumed' ? 3 : 2);
      expect(drives).toBe(2);
      expect(err()).not.toContain('without a consent gate');
    },
  );

  it('an MCP-declaring chat agent: surfaces dropped tools to stderr and tears the connection down at REPL teardown (2.R)', async () => {
    // chat.ts's OWN command-level MCP wiring: surfaceMcpSkipped (→ stderr, never the stdout chrome) + the
    // closeMcp teardown in runReplLoop's finally. Drives the REAL buildChatSession over a fake connection.
    const agentPath = writeMcpAgent();
    const { conn, closed } = mcpConn();
    const { d, out, err } = deps(['/exit'], [textTurn('done')]);
    const buildSession: typeof buildChatSession = (o) =>
      buildChatSession({
        ...o,
        consentGate: () => Promise.resolve(new Map()),
        startMcpClient: () =>
          realStartMcpClient([
            { id: 'fs', toolsAllowlist: ['read'], open: () => Promise.resolve(conn) },
          ]),
      });
    const code = await chatCommand({ agent: agentPath }, { ...d, buildSession });
    expect(code).toBe(EXIT_CODES.chatEnded);
    expect(err()).toContain("MCP tool 'danger'"); // the allowlist-dropped tool note went to stderr
    expect(out()).not.toContain('danger'); // …never to stdout
    expect(closed()).toBe(1); // torn down exactly once at REPL teardown (runReplLoop finally)
  });

  it('tears the MCP connection down when opening the session store throws AFTER a successful build (orphan guard, 2.R)', async () => {
    // The build→loop window: the session already OWNS the live connection, but openSessionStore throws before the
    // REPL loop's steady-state finally — chat.ts's catch must close the connection (no orphaned child) and rethrow.
    const agentPath = writeMcpAgent();
    const { conn, closed } = mcpConn();
    const { d } = deps(['/exit'], [textTurn('x')]);
    const buildSession: typeof buildChatSession = (o) =>
      buildChatSession({
        ...o,
        consentGate: () => Promise.resolve(new Map()),
        startMcpClient: () =>
          realStartMcpClient([
            { id: 'fs', toolsAllowlist: ['read'], open: () => Promise.resolve(conn) },
          ]),
      });
    await expect(
      chatCommand(
        { agent: agentPath },
        {
          ...d,
          buildSession,
          openSessionStore: () => {
            throw new Error('db open boom');
          },
        },
      ),
    ).rejects.toThrow('db open boom');
    expect(closed()).toBe(1); // the pre-loop catch tore the live connection down before rethrowing
  });

  /**
   * THE CAPS-LIFT, ON `relavium chat` (2.6.F Step 6h, Sonnet review).
   *
   * `drive-home.test.ts` proves it for the Home. It proved NOTHING for this surface: reverting `transcriptBoundFor`
   * to always return the inline bound — restoring the exact 4 000-character clipping defect ADR-0068 exists to fix —
   * left 2 062 of 2 063 tests green, the single failure being the Home's. `chat.ts` threads the bound through FOUR
   * call sites (a fresh session, a resume, a `/clear` rebuild, a `/models` reseat) and none was covered.
   *
   * The headless `linesDriver` never subscribes the view store to the session stream (only `driveInk`/`drivePlain`
   * do), so this drives the REAL store `chatCommand` built — with the REAL bound it was given — through the reducer.
   */
  describe('the transcript bound `relavium chat` gives its view store', () => {
    const LONG = 'X'.repeat(10_000);

    /** Run one turn's worth of events through the store the command created, and return the baked entry. */
    const bakeLongAnswer = (store: ChatStoreController): string => {
      store.apply({
        type: 'session:turn_started',
        sessionId: 's',
        sequenceNumber: 1,
        timestamp: '2026-01-01T00:00:00.000Z',
      });
      store.apply({
        type: 'agent:token',
        sessionId: 's',
        sequenceNumber: 2,
        timestamp: '2026-01-01T00:00:01.000Z',
        token: LONG,
        model: 'm',
        nodeId: 'n',
      });
      store.apply({
        type: 'session:turn_completed',
        sessionId: 's',
        sequenceNumber: 3,
        timestamp: '2026-01-01T00:00:02.000Z',
        stopReason: 'stop',
        tokensUsed: { input: 1, output: 1 },
      });
      const transcript = store.getSnapshot().state.transcript;
      return transcript.find((e) => e.role === 'assistant')?.text ?? '';
    };

    const capturedStore = async (
      over: Partial<ChatCommandDeps> = {},
    ): Promise<ChatStoreController> => {
      let live: ChatStoreController | undefined;
      const capture: ChatDriver = async (ctx) => {
        live = ctx.store;
        ctx.startSession();
        await ctx.onActivated?.(() => !ctx.shouldStop());
        await ctx.processLine('/exit');
        return { kind: 'exit' };
      };
      const { d } = deps([], []);
      await chatCommand(
        { agent: undefined },
        {
          ...d,
          ...INERT_HOIST,
          io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
          drive: capture,
          ...over,
        },
      );
      if (live === undefined) throw new Error('the driver never ran');
      return live;
    };

    it('the alt-screen chat keeps all 10 000 characters', async () => {
      expect(bakeLongAnswer(await capturedStore())).toHaveLength(10_000);
    });

    it('`--no-alt-screen` keeps the historical trailing tail — the inline renderer has no viewport', async () => {
      const store = await capturedStore({
        global: { ...globalOptions(cwd), noAltScreen: true },
      });
      const text = bakeLongAnswer(store);
      expect(text).toHaveLength(4001);
      expect(text.startsWith('…')).toBe(true);
    });

    it('a NON-TTY (a pipe / `--json`) also keeps the tail — it never projects a viewport', async () => {
      const { d } = deps([], []);
      const store = await capturedStore({ io: { ...d.io, stdoutIsTty: false } });
      expect(bakeLongAnswer(store)).toHaveLength(4001);
    });
  });
});

describe('chatResumeCommand (2.N)', () => {
  let cwd: string;
  let home: string;
  let client: DbClient;
  const savedHome = new Map<string, string | undefined>();

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'relavium-resume-cwd-'));
    home = mkdtempSync(join(tmpdir(), 'relavium-resume-home-'));
    for (const v of HOME_ENV_VARS) {
      savedHome.set(v, process.env[v]);
      process.env[v] = home;
    }
    client = createClient(':memory:');
    runMigrations(client.db);
  });
  afterEach(() => {
    client.sqlite.close();
    for (const v of HOME_ENV_VARS) {
      const prev = savedHome.get(v);
      if (prev === undefined) delete process.env[v];
      else process.env[v] = prev;
    }
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  type Store = ReturnType<typeof createSessionStore>;

  /** Fresh-session deps over a SHARED store, so a later resume reloads the SAME `history.db`. sessionId = `id-0`. */
  function freshDeps(
    lines: readonly string[],
    scripts: StreamChunk[][],
    store: Store,
  ): ChatCommandDeps {
    const { io } = captureIo();
    let tick = Date.parse('2026-06-25T00:00:00.000Z');
    let id = 0;
    return {
      io,
      global: globalOptions(cwd),
      providers: scriptedResolver(scripts),
      openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
      drive: linesDriver(lines),
      now: () => tick++,
      uuid: () => `id-${id++}`,
    };
  }

  /**
   * Resume deps over the SAME store; resume reuses the persisted sessionId (no mint), so ids only feed
   * messages. `prefix` makes message ids unique ACROSS resumes (production uses randomUUID; the deterministic
   * test uuid would otherwise collide on the message PK when one session is resumed more than once).
   */
  function resumeDeps(
    lines: readonly string[],
    scripts: StreamChunk[][],
    store: Store,
    prefix = 'r',
  ): { d: ChatResumeCommandDeps; err: () => string } {
    const { io, err } = captureIo();
    let tick = Date.parse('2026-06-25T01:00:00.000Z');
    let id = 0;
    return {
      d: {
        io,
        global: globalOptions(cwd),
        providers: scriptedResolver(scripts),
        openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
        drive: linesDriver(lines),
        now: () => tick++,
        uuid: () => `${prefix}-${id++}`,
      },
      err,
    };
  }

  it('restores a disconnected chat with an interactive repair before any new provider checks', async () => {
    const store = createSessionStore(client.db);
    expect(
      await chatCommand(
        { agent: undefined },
        freshDeps(['hello', '/exit'], [textTurn('saved reply')], store),
      ),
    ).toBe(EXIT_CODES.chatEnded);
    const before = store.loadFull('id-0');
    if (before?.session.agentSnapshot === undefined) throw new Error('Missing saved agent.');
    client.sqlite.prepare('UPDATE agent_sessions SET agent_snapshot = ? WHERE id = ?').run(
      JSON.stringify({
        ...before.session.agentSnapshot,
        fallback_chain: [
          { provider: 'example-relay', model: 'example/Exact-Model', max_attempts: 1 },
        ],
      }),
      'id-0',
    );
    const { d, err } = resumeDeps([], [], store);
    const hasKey = vi.fn(() => true);
    const keyFor = vi.fn(() => 'local-fixture');
    const prepareInteractiveSetup = vi.fn(() =>
      Promise.resolve({ status: 'ready' as const, changed: false }),
    );
    const drive: ChatDriver = async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      const notices = () =>
        ctx.store.getSnapshot().state.transcript.filter((entry) => entry.role === 'notice');
      expect(notices().some((entry) => entry.text.includes('This chat'))).toBe(true);
      await ctx.processLine('a blocked retry');
      expect(notices().some((entry) => entry.text.includes('Open /models'))).toBe(true);
      return { kind: 'exit' };
    };
    expect(
      await chatResumeCommand(
        { sessionId: 'id-0' },
        {
          ...d,
          ...INERT_HOIST,
          io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
          providers: { ...scriptedResolver([]), hasKey, keyFor },
          resolveKeys: () => ({ prepareInteractiveSetup }),
          drive,
        },
      ),
    ).toBe(EXIT_CODES.chatEnded);
    expect(prepareInteractiveSetup).not.toHaveBeenCalled();
    expect(hasKey).not.toHaveBeenCalled();
    expect(keyFor).not.toHaveBeenCalled();
    expect(err()).not.toContain('This chat');
    expect(store.loadFull('id-0')?.messages).toEqual(before.messages);
  });

  it.each([false, true])(
    'discloses and sweeps only after the resumed driver activates (interactive=%s)',
    async (interactive) => {
      const store = createSessionStore(client.db);
      expect(
        await chatCommand(
          { agent: undefined },
          freshDeps(['hello', '/exit'], [textTurn('done')], store),
        ),
      ).toBe(EXIT_CODES.chatEnded);
      const turn = store.reserveEffectTurnKey('id-0');
      let id = 0;
      const journal = createEffectJournalStore(client.db, {
        uuid: () => `resume-effect-${String(++id)}`,
        now: () => 0,
      });
      const identity = { scope: `session:id-0:${String(turn)}`, slot: 0, toolId: 'run_command' };
      journal.prepare(
        identity,
        { kind: 'session', sessionId: 'id-0', turn },
        { providerAttempt: 1, toolCallId: `session-tool:${String(turn)}:0` },
        3,
        'digest',
      );
      journal.settle(identity, 'committed', 'synthetic private result');
      const { d, err } = resumeDeps([], [], store);
      let activated = false;
      const drive: ChatDriver = async (ctx) => {
        expect(client.sqlite.prepare('SELECT * FROM run_effects').all()).toHaveLength(1);
        expect(err()).not.toContain('external effect');
        ctx.startSession();
        await ctx.onActivated?.(() => !ctx.shouldStop());
        activated = true;
        expect(client.sqlite.prepare('SELECT * FROM run_effects').all()).toEqual([]);
        if (interactive) {
          expect(
            ctx.store
              .getSnapshot()
              .state.transcript.some(
                (entry) =>
                  entry.role === 'notice' &&
                  entry.text.includes('landed in a turn that did not complete'),
              ),
          ).toBe(true);
          expect(err()).not.toContain('external effect');
        } else expect(err()).toContain('landed in a turn that did not complete');
        return Promise.resolve({ kind: 'exit' });
      };
      expect(
        await chatResumeCommand(
          { sessionId: 'id-0' },
          {
            ...d,
            ...INERT_HOIST,
            io: { ...d.io, stdoutIsTty: interactive, stdinIsTty: interactive },
            drive,
          },
        ),
      ).toBe(EXIT_CODES.chatEnded);
      expect(activated).toBe(true);
      const again = resumeDeps([], [], store, 'second');
      expect(await chatResumeCommand({ sessionId: 'id-0' }, again.d)).toBe(EXIT_CODES.chatEnded);
      expect(again.err()).not.toContain('external effect');
    },
  );

  /**
   * `/cost` READS THE DB (ADR-0070 §7) — the central change of the breakdown, and it had NO coverage.
   *
   * The suite could not tell the two implementations apart: the only end-to-end `/cost` case ran it as the FIRST
   * input, with zero spend and zero rows, so both the old in-memory total and the new DB read emit the byte-identical
   * `Session cost: $0.0000`. Reverting the handler to memory left the whole suite green.
   *
   * The RESUME case is the REASON the DB read exists: a resumed process's in-memory counters know only the models IT
   * used, while the total is seeded from the durable row and covers the whole session — so an in-memory breakdown
   * would print rows that do not sum to its own total, on a money surface, on the first `/cost` after a resume.
   */
  it("/cost after a RESUME shows the WHOLE session — the prior process's spend, which memory does not have", async () => {
    const store = createSessionStore(client.db);
    // Process 1: spend, then end.
    expect(
      await chatCommand(
        { agent: undefined },
        freshDeps(['hello', '/exit'], [textTurn('hi')], store),
      ),
    ).toBe(EXIT_CODES.chatEnded);
    const spentBefore = store.loadSession('id-0')?.totalCostMicrocents ?? 0;
    expect(spentBefore).toBeGreaterThan(0);
    expect(store.loadSessionCosts('id-0').length).toBeGreaterThan(0);

    // Process 2: RESUME and ask for /cost BEFORE spending anything. In memory this process has no models and no cost.
    const { d, err } = resumeDeps(['/cost', '/exit'], [], store);
    expect(await chatResumeCommand({ sessionId: 'id-0' }, d)).toBe(EXIT_CODES.chatEnded);

    const panel = err();
    expect(panel).toContain('15 tokens · Est. $0.0000035');
    // The prior process's spend is VISIBLE, not zeroed: its per-model row survived the process boundary with its calls and tokens. (Since
    // MVP-11 unit 6 the default model costs under $0.0001 for this turn. Show its exact estimate.)
    expect(panel).toMatch(/\([1-9]\d* calls?, [1-9]\d* tokens\)/);
  });

  it.each([0, 100_000_000])(
    'wired /cost keeps per-model coverage and %i known microcents through estimate release',
    async (amount) => {
      const store = createSessionStore(client.db);
      const zero: StreamChunk[] = [
        { type: 'text_delta', text: 'seed' },
        {
          type: 'stop',
          stopReason: 'stop',
          usage: { kind: 'complete', usage: { inputTokens: 0, outputTokens: 0 } },
        },
      ];
      expect(
        await chatCommand({ agent: undefined }, freshDeps(['hello', '/exit'], [zero], store)),
      ).toBe(EXIT_CODES.chatEnded);
      const usage = createSessionUsageStore(client.db);
      const invoke = (model: string) =>
        usage.beginInvocation({
          sessionId: 'id-0',
          model,
          producerId: 'matrix',
          dispatchId: 'turn',
          round: 0,
          chainAttempt: 1,
        });
      const known = invoke('known-model');
      expect(
        store.recordSessionCost({
          id: 'known',
          sessionId: 'id-0',
          model: 'known-model',
          inputTokens: 7,
          outputTokens: 3,
          costMicrocents: amount,
          priced: true,
          ts: 1,
          usageReceipt: known,
        }),
      ).toBe(true);
      const unpriced = invoke('unpriced-model');
      expect(
        store.recordSessionCost({
          id: 'unpriced',
          sessionId: 'id-0',
          model: 'unpriced-model',
          inputTokens: 2,
          outputTokens: 1,
          costMicrocents: 0,
          priced: false,
          ts: 2,
          usageReceipt: unpriced,
        }),
      ).toBe(true);
      invoke('pending-model');
      const unknown = invoke('unknown-model');
      expect(
        usage.disposition(unknown, {
          kind: 'incomplete',
          evidence: { kind: 'partial', known: { outputTokens: 2 }, reason: 'missing_fields' },
        }),
      ).toBe(true);
      usage.retire(unknown);
      store.recordSessionConservativeCommitment({
        id: 'estimate',
        sessionId: 'id-0',
        model: 'known-model',
        estimateMicrocents: 12345,
        ts: 3,
      });
      const before = store.loadSessionCostBreakdown('id-0');
      const { d, err } = resumeDeps(['/cost', '/cost --release', '/exit'], [], store);
      expect(await chatResumeCommand({ sessionId: 'id-0' }, d)).toBe(EXIT_CODES.chatEnded);
      const panels = err().split('13 known tokens · incomplete · ').slice(1);
      expect(panels).toHaveLength(2);
      for (const panel of panels) {
        expect(panel.split('\n')[0]).toBe(
          `1 usage pending · usage unknown for 1 call · Est. ${amount === 0 ? '$0.0000' : '$1.0000'} recorded · 2 of 3 calls fully priced · price unknown for 1`,
        );
        const lines = panel.split('\n');
        expect(lines.find((line) => line.includes('pending-model'))).toBe(
          '  pending-model — Usage unavailable · 1 usage pending',
        );
        expect(lines.find((line) => line.includes('unknown-model'))).toBe(
          '  unknown-model — Usage unavailable · usage unknown for 1 call',
        );
        const knownLine = lines.find((line) => line.includes('  known-model  '));
        expect(knownLine).toContain('(1 call, 10 tokens)');
        expect(knownLine).not.toMatch(/usage pending|usage unknown|unverified|price unknown/);
        expect(lines.find((line) => line.includes('unpriced-model'))).toContain('price unknown');
        expect(panel).not.toContain('(0 calls');
        expect(panel).not.toContain('free');
      }
      expect(panels[0]).toContain('~$0.00012345 estimated, possibly billed');
      expect(panels[1]).toContain('Released ~$0.00012345');
      expect(panels[1]).not.toContain('estimated, possibly billed');
      const after = store.loadSessionCostBreakdown('id-0');
      expect(after.totalCostMicrocents).toBe(amount);
      expect(after.coverage).toEqual(before.coverage);
      expect(after.models).toEqual(before.models);
      expect(after.rows.reduce((sum, row) => sum + row.costMicrocents, 0)).toBe(amount);
      expect(after.rows.reduce((sum, row) => sum + row.conservativeMicrocents, 0)).toBe(0);
    },
  );

  it('reloads a persisted session and continues it, appending sequenced rows past the prior max', async () => {
    const store = createSessionStore(client.db);
    // Seed one fresh turn (id-0 = session; messages seq 0,1), then resume and add a second turn.
    expect(
      await chatCommand(
        { agent: undefined },
        freshDeps(['hello', '/exit'], [textTurn('hi')], store),
      ),
    ).toBe(EXIT_CODES.chatEnded);

    const { d } = resumeDeps(['again', '/exit'], [textTurn('more')], store);
    expect(await chatResumeCommand({ sessionId: 'id-0' }, d)).toBe(EXIT_CODES.chatEnded);

    const full = store.loadFull('id-0');
    expect(full?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    // The continued turn's rows are seq 2,3 — past the persisted MAX (1), no UNIQUE collision.
    expect(full?.messages.map((m) => m.sequenceNumber)).toEqual([0, 1, 2, 3]);
    expect(full?.messages[2]?.content[0]).toEqual({ type: 'text', text: 'again' });
    expect(full?.messages[3]?.content[0]).toEqual({ type: 'text', text: 'more' });
    // Totals accumulate across the resume (the persister adopts + hydrates the prior row): 2 turns × {10,5}.
    expect(full?.session.totalInputTokens).toBe(20);
    expect(full?.session.totalOutputTokens).toBe(10);
    // Cost also accumulates (not reset to the new turn's delta) — the persister seeds it from the adopted row.
    expect(full?.session.totalCostMicrocents).toBeGreaterThan(0);
  });

  it('/clear from a resumed session rebinds the SNAPSHOT agent into a fresh session (ADR-0062 §7)', async () => {
    writeOutputEstimate(cwd);
    const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
    const resumedEstimates: (number | undefined)[] = [];
    const freshEstimates: (number | undefined)[] = [];
    const store = createSessionStore(client.db);
    // Seed a session so 'id-0' has a persisted agent SNAPSHOT (no on-disk agentRef) to resume + rebind on /clear.
    await chatCommand({ agent: undefined }, freshDeps(['hello', '/exit'], [textTurn('hi')], store));
    const originalAgent = store.loadFull('id-0')?.session.agentSlug;
    expect(originalAgent).toBeDefined();

    const seen: string[] = [];
    let call = 0;
    const clearThenExit: ChatDriver = async (ctx) => {
      seen.push(ctx.handle.sessionId);
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop()); // activates the resumed notice surface, or is absent for fresh sessions
      if (call++ === 0) {
        expect(ctx.introIsClear).toBeUndefined();
        return { kind: 'clear' };
      }
      expect(ctx.introIsClear).toBe(true);
      await ctx.processLine('/exit');
      return { kind: 'exit' };
    };
    const { d } = resumeDeps([], [], store);
    expect(
      await chatResumeCommand(
        { sessionId: 'id-0' },
        {
          ...d,
          invocation,
          drive: clearThenExit,
          buildSession: async (options) => {
            await witnessNativeToolProcess(options.nativeProcesses, invocation, options.cwd, 2);
            freshEstimates.push(options.maxTokensEstimate);
            return buildChatSession(options);
          },
          buildResumedSession: async (options) => {
            await witnessNativeToolProcess(
              options.nativeProcesses,
              invocation,
              options.record.context.workingDir,
              2,
            );
            resumedEstimates.push(options.maxTokensEstimate);
            return buildResumedChatSession(options);
          },
        },
      ),
    ).toBe(EXIT_CODES.chatEnded);

    expect(seen).toHaveLength(2); // drove the RESUMED session, then a fresh one after /clear
    expect(resumedEstimates).toEqual([17]);
    expect(freshEstimates).toEqual([17]);
    const [resumedId, freshId] = seen;
    expect(resumedId).toBe('id-0'); // resume reuses the persisted id (no mint)
    expect(freshId).not.toBe('id-0'); // /clear started a NEW session
    // The fresh session rebinds the resumed session's SNAPSHOT agent — the whole reason the `agent` override
    // exists (a resumed agent has no on-disk `agentRef` to re-resolve).
    expect(store.loadFull(freshId ?? '')?.session.agentSlug).toBe(originalAgent);
  });

  it('preserves the configured estimate through a resumed-session model reseat', async () => {
    writeOutputEstimate(cwd);
    const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
    const store = createSessionStore(client.db);
    await chatCommand({ agent: undefined }, freshDeps(['hello', '/exit'], [textTurn('hi')], store));
    seedCatalogModel(client.db, 'anthropic', 'claude-sonnet-4-6');
    seedCatalogModel(client.db, 'anthropic', 'claude-opus-4-8');
    const { d } = resumeDeps([], [], store);
    const estimates: (number | undefined)[] = [];
    let calls = 0;
    const drive: ChatDriver = async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      if (calls++ === 0) {
        ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
        return { kind: ctx.stopReason() };
      }
      await ctx.processLine('/exit');
      return { kind: ctx.stopReason() };
    };
    expect(
      await chatResumeCommand(
        { sessionId: 'id-0' },
        {
          ...d,
          invocation,
          ...INERT_HOIST,
          io: { ...d.io, stdoutIsTty: true, stdinIsTty: true },
          drive,
          buildResumedSession: async (options) => {
            await witnessNativeToolProcess(
              options.nativeProcesses,
              invocation,
              options.record.context.workingDir,
              estimates.length === 0 ? 2 : 3,
            );
            estimates.push(options.maxTokensEstimate);
            return buildResumedChatSession(options);
          },
        },
      ),
    ).toBe(EXIT_CODES.chatEnded);
    expect(estimates).toEqual([17, 17]);
    expect(calls).toBe(2);
  });

  it('keeps sequence numbers monotonic across THREE resumes (no off-by-one)', async () => {
    const store = createSessionStore(client.db);
    await chatCommand({ agent: undefined }, freshDeps(['t1', '/exit'], [textTurn('a')], store));
    await chatResumeCommand(
      { sessionId: 'id-0' },
      resumeDeps(['t2', '/exit'], [textTurn('b')], store, 'r2').d,
    );
    await chatResumeCommand(
      { sessionId: 'id-0' },
      resumeDeps(['t3', '/exit'], [textTurn('c')], store, 'r3').d,
    );

    const full = store.loadFull('id-0');
    // Three turns × {user, assistant} = six rows, contiguously sequenced across the three processes.
    expect(full?.messages.map((m) => m.sequenceNumber)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(full?.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
  });

  it('ends a RESUMED session on /cancel with exit 4 (the resumable-cancel contract holds on the resume path)', async () => {
    const store = createSessionStore(client.db);
    await chatCommand({ agent: undefined }, freshDeps(['hello', '/exit'], [textTurn('hi')], store));
    const { d } = resumeDeps(['/cancel'], [], store);
    expect(await chatResumeCommand({ sessionId: 'id-0' }, d)).toBe(EXIT_CODES.chatEnded);
    expect(store.loadFull('id-0')?.session.status).toBe('ended');
  });

  it('warns up front when resuming a session already at/over the [chat].max_turns cap', async () => {
    const store = createSessionStore(client.db);
    // Seed two turns under the default (uncapped) cwd so the seeding itself is not blocked.
    await chatCommand(
      { agent: undefined },
      freshDeps(['t1', 't2', '/exit'], [textTurn('a'), textTurn('b')], store),
    );
    // Current config is rediscovered at the ORIGINAL workspace, regardless of launch cwd.
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    writeFileSync(join(cwd, '.relavium', 'project.toml'), '[chat]\nmax_turns = 1\n');
    const { d, err } = resumeDeps([], [], store);
    await chatResumeCommand(
      { sessionId: 'id-0' },
      {
        ...d,
        global: { ...d.global, json: false },
        drive: (ctx) => {
          expect(ctx.store.getSnapshot().state.sessionTurnCap).toBe(1);
          return drivePlain(ctx);
        },
      },
    );
    expect(err()).toContain('New turns will be refused');
  });

  it('resumes past the former 50-turn cap without a configured limit', async () => {
    const store = createSessionStore(client.db);
    const prompts = Array.from({ length: 50 }, (_, index) => `turn ${index + 1}`);
    await chatCommand(
      { agent: undefined },
      freshDeps(
        [...prompts, '/exit'],
        prompts.map(() => textTurn('a')),
        store,
      ),
    );
    const { d, err } = resumeDeps(['turn 51', '/exit'], [textTurn('continued')], store);
    await chatResumeCommand({ sessionId: 'id-0' }, d);
    expect(err()).not.toContain('New turns will be refused');
    expect(
      store.loadFull('id-0')?.messages.filter((message) => message.role === 'user'),
    ).toHaveLength(51);
  });

  // Keep all 257 rounds on real storage. Inherit each runner's timeout so
  // the isolated controls keep their stricter budget under a serial load.
  it('reopens a durable transcript after 257 tool rounds with bounded receipts', async () => {
    const store = createSessionStore(client.db);
    const sentinel = 'synthetic-round-content-not-replayed';
    writeFileSync(join(cwd, 'round-fixture.txt'), sentinel);
    const rounds = Array.from({ length: 257 }, (_, index): StreamChunk[] => {
      const id = `read-${index}`;
      return [
        { type: 'tool_call_start', id, name: 'read_file' },
        { type: 'tool_call_delta', id, argsJsonDelta: '{"path":"round-fixture.txt"}' },
        { type: 'tool_call_end', id },
        {
          type: 'stop',
          stopReason: 'tool_use',
          usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
        },
      ];
    });
    const fresh = freshDeps(
      ['repeat the local check', '/exit'],
      [...rounds, textTurn('checks finished')],
      store,
    );
    expect(await chatCommand({ agent: undefined }, fresh)).toBe(EXIT_CODES.chatEnded);
    const saved = store.loadFull('id-0')?.messages;
    expect(saved?.filter((item) => item.role === 'assistant').at(-1)?.content).toEqual([
      { type: 'text', text: 'checks finished' },
    ]);
    expect(JSON.stringify(saved)).not.toContain(sentinel);

    const wire = captureAnthropicTextTurns(['continued']);
    vi.stubGlobal('fetch', wire.fetch);
    try {
      const { d } = resumeDeps(['continue', '/exit'], [], store);
      expect(
        await chatResumeCommand({ sessionId: 'id-0' }, { ...d, providers: wire.resolver() }),
      ).toBe(EXIT_CODES.chatEnded);
      const replay = wire.bodies[0] ?? '';
      expect(replay).toContain('Earlier calls in this turn not listed');
      expect(replay.match(/read_file — ok/gu)?.length ?? 0).toBeGreaterThan(0);
      expect(replay.match(/read_file — ok/gu)?.length ?? 0).toBeLessThanOrEqual(32);
      expect(replay).not.toContain(sentinel);
      expect(store.loadFull('id-0')?.messages.filter((item) => item.role === 'user')).toHaveLength(
        2,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('seeds the view header (model · cost · prior turns) and the resume intro from the reconstructed state', async () => {
    const store = createSessionStore(client.db);
    await chatCommand({ agent: undefined }, freshDeps(['hello', '/exit'], [textTurn('hi')], store));
    const seededModel = store.loadFull('id-0')?.session.agentSnapshot?.model;

    let snapshot: ReturnType<ChatDriveContext['store']['getSnapshot']> | undefined;
    let intro: string | undefined;
    const captureDrive: ChatDriver = (ctx) => {
      snapshot = ctx.store.getSnapshot();
      intro = ctx.intro;
      return Promise.resolve({ kind: ctx.stopReason() });
    };
    const { d } = resumeDeps([], [], store);
    await chatResumeCommand({ sessionId: 'id-0' }, { ...d, drive: captureDrive });

    expect(snapshot?.state.turnCount).toBe(1); // one prior completed turn
    expect(snapshot?.state.model).toBe(seededModel); // header model seeded (a fresh store would be undefined)
    expect(seededModel).toBeDefined();
    expect(snapshot?.state.cumulativeCostMicrocents).toBeGreaterThan(0); // carried-over cost, not zero
    expect(intro).toContain('Resuming session id-0');
    expect(intro).toContain('1 prior turn'); // singular, and not "1 prior turns"
    expect(intro).not.toContain('1 prior turns');
  });

  it('pluralizes the resume intro for a multi-turn session ("N prior turns")', async () => {
    const store = createSessionStore(client.db);
    // Seed TWO completed turns so the reconstructed turn count is 2 (plural branch of the intro).
    await chatCommand(
      { agent: undefined },
      freshDeps(['hello', 'again', '/exit'], [textTurn('hi'), textTurn('yo')], store),
    );

    let intro: string | undefined;
    const captureDrive: ChatDriver = (ctx) => {
      intro = ctx.intro;
      return Promise.resolve({ kind: ctx.stopReason() });
    };
    const { d } = resumeDeps([], [], store);
    await chatResumeCommand({ sessionId: 'id-0' }, { ...d, drive: captureDrive });
    expect(intro).toContain('2 prior turns');
  });

  it('sanitizes a crafted session id in the resume intro banner (no terminal escape reaches the TTY)', async () => {
    const store = createSessionStore(client.db);
    // `history.db` is shared with other surfaces whose ids are only schema-constrained to a non-empty string,
    // so a row may carry control bytes. Mint the session under an id bearing an OSC sequence + a newline; a
    // fresh run persists a real agentSnapshot under it, then the resume intro must strip the escape (exactly
    // as chat-list sanitizes its id column) — else the banner is the one chat output path that could inject.
    const craftedId = 'evil\u001b]0;x\u0007\nFAKE-ROW';
    let idc = 0;
    let tick = Date.parse('2026-06-25T00:00:00.000Z');
    const seed: ChatCommandDeps = {
      io: captureIo().io,
      global: globalOptions(cwd),
      providers: scriptedResolver([textTurn('hi')]),
      openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
      drive: linesDriver(['hello', '/exit']),
      now: () => tick++,
      uuid: () => (idc++ === 0 ? craftedId : `m-${idc}`), // first mint = the session id
    };
    expect(await chatCommand({ agent: undefined }, seed)).toBe(EXIT_CODES.chatEnded);

    let intro: string | undefined;
    const captureDrive: ChatDriver = (ctx) => {
      intro = ctx.intro;
      return Promise.resolve({ kind: ctx.stopReason() });
    };
    const { d } = resumeDeps([], [], store);
    await chatResumeCommand({ sessionId: craftedId }, { ...d, drive: captureDrive });
    expect(intro).toBeDefined();
    expect(intro).not.toContain('\u001b'); // no ESC control byte survives into the banner
    expect(intro).not.toContain('\u0007'); // no BEL control byte survives into the banner
    expect(intro).not.toContain('\n'); // the smuggled newline is collapsed — the row cannot be split
    expect(intro).toContain('Resuming session'); // the banner's static text is intact
  });

  it('rejects an unknown sessionId as a clean exit-2 invocation fault and closes the store', async () => {
    let closed = false;
    const store = createSessionStore(client.db);
    const { d } = resumeDeps([], [], store);
    await expect(
      chatResumeCommand(
        { sessionId: 'ghost' },
        { ...d, openSessionStore: () => ({ store, db: client.db, close: () => (closed = true) }) },
      ),
    ).rejects.toThrow(/no session found with id ghost/);
    expect(closed).toBe(true); // the opened db handle is not stranded on the not-found path
  });

  it('rejects a session with no stored agent snapshot as a clean exit-2 fault', async () => {
    const store = createSessionStore(client.db);
    store.createSession({
      id: 'no-snap',
      agentSlug: 'gone',
      context: { workingDir: cwd, fsScopeTier: 'sandboxed' },
      status: 'ended',
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCostMicrocents: 0,
      totalConservativeMicrocents: 0,
      createdAt: '2026-06-25T00:00:00.000Z',
      updatedAt: '2026-06-25T00:00:00.000Z',
    });
    const { d } = resumeDeps([], [], store);
    await expect(chatResumeCommand({ sessionId: 'no-snap' }, d)).rejects.toThrow(
      /no stored agent snapshot/,
    );
  });

  it('re-discovers the resumed agent MCP servers and tears the connection down at teardown (2.R)', async () => {
    // The snapshot persists the author's `mcp_servers` (not the baked grant), so resume RE-connects them fresh
    // each time and OWNS the new connection — runReplLoop's finally must close it. Distinct conns/counters for
    // the seed vs the resume isolate the resume teardown.
    const store = createSessionStore(client.db);
    const agentPath = join(cwd, 'mcp.agent.yaml');
    writeFileSync(agentPath, MCP_AGENT_YAML);

    const seed = mcpConn();
    const seedBuild: typeof buildChatSession = (o) =>
      buildChatSession({
        ...o,
        consentGate: () => Promise.resolve(new Map()),
        startMcpClient: () =>
          realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(seed.conn) }]),
      });
    expect(
      await chatCommand(
        { agent: agentPath },
        { ...freshDeps(['hello', '/exit'], [textTurn('hi')], store), buildSession: seedBuild },
      ),
    ).toBe(EXIT_CODES.chatEnded);

    const resume = mcpConn();
    const resumeBuild: typeof buildResumedChatSession = (o) =>
      buildResumedChatSession({
        ...o,
        consentGate: () => Promise.resolve(new Map()),
        startMcpClient: () =>
          realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(resume.conn) }]),
      });
    const { d } = resumeDeps(['again', '/exit'], [textTurn('more')], store);
    expect(
      await chatResumeCommand({ sessionId: 'id-0' }, { ...d, buildResumedSession: resumeBuild }),
    ).toBe(EXIT_CODES.chatEnded);
    expect(resume.closed()).toBe(1); // the RESUMED session's connection torn down once at teardown
  });
});

describe('drivePlain', () => {
  // A minimal driver context over a REAL session handle (no turns fire — startSession is a no-op) plus a
  // recording processLine, so we exercise drivePlain's readline loop + teardown over the injected stdin (F1).
  async function plainCtx(stdin: NodeJS.ReadableStream) {
    const built = await buildChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      agentRef: undefined,
      cwd: tmpdir(),
      projectConfigDir: undefined,
      now: () => 0,
      uuid: () => 'sess-x',
      providers: scriptedResolver([]),
    });
    const { io: base } = captureIo();
    const processed: string[] = [];
    let stop = false;
    const ctx: ChatDriveContext = {
      startSession: () => undefined,
      processLine: (line) => {
        processed.push(line);
        if (line === '/exit') stop = true;
        return Promise.resolve();
      },
      shouldStop: () => stop,
      stopReason: () => 'exit' as const,
      handle: built.handle,
      store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
      io: { ...base, stdin },
      global: globalOptions(tmpdir()),
    };
    return { ctx, processed };
  }

  it('reads lines from the injected stdin, dispatches each, and stops on /exit', async () => {
    const stdin = new PassThrough();
    const { ctx, processed } = await plainCtx(stdin);
    const { io, out, err } = captureIo();
    const done = drivePlain({ ...ctx, io: { ...io, stdin, nativeStderr: new OwnedTtyOutput() } });
    stdin.write('hello\n');
    stdin.write('/exit\n');
    stdin.end();
    await done;
    expect(processed).toEqual(['hello', '/exit']);
    expect(out()).toBe('relavium chat — type a message, or /exit to end.\n');
    expect(err()).toBe('');
    const input = new PassThrough();
    const live = await plainCtx(input);
    const hinted = drivePlain({
      ...live.ctx,
      io: { ...io, stdin: input, stdinIsTty: true, nativeStderr: new OwnedTtyOutput() },
    });
    input.end('/exit\n');
    await hinted;
    expect(err()).toBe('Type /help for commands.\n');
  });

  it.each([
    { label: 'plain', drive: drivePlain },
    { label: 'json', drive: driveJson },
  ])(
    'ends without waiting for input when activation synchronously stops the session ($label)',
    async ({ drive }) => {
      const stdin = new PassThrough(); // deliberately never sends a line or EOF before driver completion.
      const { ctx, processed } = await plainCtx(stdin);
      const completed = vi.fn();
      const done = drive({
        ...ctx,
        onActivated: () => {
          void ctx.processLine('/exit');
        },
      });
      void done.then(completed);
      try {
        await vi.waitFor(() => expect(completed).toHaveBeenCalledTimes(1));
        expect(await done).toEqual({ kind: 'exit' });
        expect(processed).toEqual(['/exit']);
      } finally {
        stdin.destroy();
        await done;
      }
    },
  );

  it('a SIGINT closes the input so the loop ends and the finally removes the handler (teardown path)', async () => {
    const stdin = new PassThrough();
    const { ctx } = await plainCtx(stdin);
    // Identify drivePlain's handler by SET-DELTA (not `.at(-1)`), matching the run.test.ts pattern — robust to
    // any other SIGINT listener the runner/host registers around it. Invoke it directly (not process.emit,
    // which would also fire the runner's listeners); it calls rl.close(), ending the for-await loop.
    const before = process.listeners('SIGINT').slice();
    const done = drivePlain(ctx);
    const added = process.listeners('SIGINT').filter((l) => !before.includes(l));
    expect(added).toHaveLength(1);
    const handler = added[0];
    if (typeof handler !== 'function') throw new TypeError('expected a registered SIGINT handler');
    handler('SIGINT'); // our onSigint ignores the arg; pass it to satisfy the SignalsListener signature
    await done;
    expect(process.listeners('SIGINT').filter((l) => !before.includes(l))).toHaveLength(0); // finally removed it
  });

  it('the FIRST SIGINT reaches the turn that is in flight, not only the reader: it finalizes while the line is still being processed (ADR-0115 §4)', async () => {
    const stdin = new PassThrough();
    const { ctx } = await plainCtx(stdin);
    let release: () => void = () => undefined;
    const inFlight = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = false;
    const finalize = vi.fn();
    const blocked: ChatDriveContext = {
      ...ctx,
      processLine: () => {
        started = true;
        return inFlight; // a turn that has not finished
      },
      finalize,
    };
    const before = process.listeners('SIGINT').slice();
    const done = drivePlain(blocked);
    const added = process.listeners('SIGINT').filter((l) => !before.includes(l));
    const handler = added[0];
    if (typeof handler !== 'function') throw new TypeError('expected a registered SIGINT handler');
    stdin.write('a long turn\n');
    await vi.waitFor(() => expect(started).toBe(true));
    expect(finalize, 'nothing has asked the session to stop yet').not.toHaveBeenCalled();
    handler('SIGINT');
    expect(
      finalize,
      'the turn is still in flight, and the signal has already reached it',
    ).toHaveBeenCalledTimes(1);
    release();
    await done;
    expect(finalize).toHaveBeenCalledTimes(1);
  });
});

describe('makePlainPrinter', () => {
  const STAMP = { sessionId: 'sess-1', sequenceNumber: 0, timestamp: '2026-06-25T00:00:00.000Z' };
  const token = (text: string): SessionStreamHandleEvent => ({
    type: 'agent:token',
    ...STAMP,
    nodeId: 'a',
    token: text,
    model: 'm',
  });
  const toolCall = (toolId: string, toolInput: unknown): SessionStreamHandleEvent => ({
    type: 'agent:tool_call',
    ...STAMP,
    nodeId: 'a',
    model: 'm',
    toolId,
    toolInput,
  });

  it('streams the assistant tokens and annotates a tool call (id only — NEVER the arguments)', () => {
    const { io, out } = captureIo();
    const print = makePlainPrinter(io);
    print(token('hel'));
    print(token('lo'));
    print(toolCall('read_file', { path: '/etc/passwd', secret: 'root:x:0:0' }));
    expect(out()).toContain('hello');
    expect(out()).toContain('read_file');
    // The tool ARGUMENTS (a potential secret/PII path) never reach the screen.
    expect(out()).not.toContain('/etc/passwd');
    expect(out()).not.toContain('root:x:0:0');
  });

  it('keeps partial text and warns on a missing answer after tools in plain chat', () => {
    const { io, out, err } = captureIo();
    const print = makePlainPrinter(io);
    const done = {
      type: 'session:turn_completed',
      ...STAMP,
      tokensUsed: { input: 5, output: 6 },
    } as const;
    print(token('Partial table'));
    print({ ...done, stopReason: 'length' });
    print(toolCall('read_file', {}));
    print(token('  '));
    print({ ...done, stopReason: 'stop' });
    expect(out()).toContain('Partial table');
    expect(err()).toContain('output limit');
    expect(err()).toContain('No final reply after tools');
  });

  it('sanitizes terminal control sequences out of the streamed model tokens', () => {
    const { io, out } = captureIo();
    makePlainPrinter(io)(token('\x1b]0;pwned\x07hi'));
    expect(out()).not.toContain('\x1b'); // the OSC title-write escape is stripped
    expect(out()).toContain('hi');
  });

  it('produces NO output for agent:tool_result (its outputSummary must never reach the terminal)', () => {
    const { io, out } = captureIo();
    makePlainPrinter(io)({
      type: 'agent:tool_result',
      ...STAMP,
      nodeId: 'a',
      toolId: 'read_file',
      success: true,
      outputSummary: 'file contents: secret-data', // tool output may carry secrets/PII — never printed
    });
    expect(out()).toBe('');
  });

  it.each([
    ['validation', 'The provider rejected the request (HTTP 400).', false],
    ['provider_unavailable', 'The response had invalid reasoning metadata.', true],
  ] as const)(
    'keeps a fixed %s diagnostic once in plain chat',
    (code, message, deliveryUncertain) => {
      const { io, err, out } = captureIo();
      const print = makePlainPrinter(io);
      const event = {
        type: 'session:turn_completed',
        ...STAMP,
        stopReason: 'error',
        tokensUsed: { input: 0, output: 0 },
        ...(deliveryUncertain ? { deliveryUncertain } : {}),
      } as const;
      print({ ...event, error: { code, message, retryable: false } });
      print({ ...event, error: { code, message: message + ' PRIVATE', retryable: false } });
      const text = out() + err();
      expect(text.split(message)).toHaveLength(2);
      expect(text).not.toContain('PRIVATE');
      if (deliveryUncertain) expect(err()).toContain('Check provider usage');
    },
  );

  it('warns plain readers before a retry when delivery is uncertain', async () => {
    const { io, err, out } = captureIo();
    makePlainPrinter(io)({
      type: 'session:turn_completed',
      ...STAMP,
      stopReason: 'error',
      deliveryUncertain: true,
      tokensUsed: { input: 0, output: 0 },
      error: { code: 'provider_unavailable', message: 'private', retryable: true },
    });
    expect(err()).toContain('Check provider usage');
    const { NO_CHARGE_UNCONFIRMED, NO_CHARGE_REFUSAL_NOTICE } = await import('@relavium/shared');
    for (const message of [NO_CHARGE_UNCONFIRMED, NO_CHARGE_REFUSAL_NOTICE[413]]) {
      for (const hints of [true, false]) {
        const plain = captureIo();
        makePlainPrinter(
          plain.io,
          hints,
        )({
          type: 'session:turn_completed',
          ...STAMP,
          stopReason: 'error',
          deliveryUncertain: true,
          tokensUsed: { input: 0, output: 0 },
          error: { code: 'validation', message, retryable: false },
        });
        expect(plain.err()).toContain(message);
        expect(plain.err()).toContain('may have run');
        expect(plain.err()).toContain('Check provider usage and any effects');
        expect(plain.err()).not.toMatch(/remains held|charge remains unconfirmed/u);
      }
    }
    expect(out()).not.toContain('retry');
    expect(out()).not.toContain('private');
  });
  it('emits a bare newline on a successful turn completion', () => {
    const { io, out } = captureIo();
    makePlainPrinter(io)({
      type: 'session:turn_completed',
      ...STAMP,
      stopReason: 'stop',
      tokensUsed: { input: 1, output: 1 },
    });
    expect(out()).toBe('\n');
  });

  it('marks a failed turn with its error code + an actionable recovery hint, secret-free (2.5.H)', () => {
    const { io, out } = captureIo();
    const print = makePlainPrinter(io);
    print({
      type: 'session:turn_completed',
      ...STAMP,
      stopReason: 'error',
      tokensUsed: { input: 0, output: 0 },
      error: { code: 'turn_limit', message: 'secret-ish detail', retryable: false },
    });
    expect(out()).toContain('turn_limit');
    expect(out()).toContain('session is still active'); // the recovery hint reassures the session survives
    expect(out()).not.toContain('secret-ish detail'); // only the code + a static hint, never the message
  });

  it.each([
    'filesystem metadata preparation refused; permissions or unsupported filesystem metadata may prevent this write',
    'writes are not allowed in ask mode',
    'tool denied by the user: prefer another approach',
    'refusing to write inside a protected directory',
  ])(
    'prints the actual denial explanation before the neutral hint in continuing plain output: %s',
    (message) => {
      const { io, out } = captureIo();
      makePlainPrinter(io)({
        type: 'session:turn_completed',
        ...STAMP,
        stopReason: 'error',
        tokensUsed: { input: 0, output: 0 },
        error: { code: 'tool_denied', message, retryable: false },
      });
      expect(out()).toContain(`[turn failed: tool_denied — ${message}]`);
      expect(out().indexOf(message)).toBeLessThan(out().indexOf('Check the reported reason'));
      expect(out()).toContain('troubleshoot-tool-denials.md');
      expect(out()).not.toContain('/mode');
    },
  );

  it('protects redirected denial text and leaves one-shot code-only output unchanged', () => {
    const credential = `sk-${'D'.repeat(60)}`;
    const event = {
      type: 'session:turn_completed',
      ...STAMP,
      stopReason: 'error',
      tokensUsed: { input: 0, output: 0 },
      error: {
        code: 'tool_denied',
        message: `\u001b]0;title\u0007user: ${credential}\u202e`,
        retryable: false,
      },
    } as const;
    const continuing = captureIo();
    makePlainPrinter(continuing.io)(event);
    expect(continuing.out()).toContain('[REDACTED]');
    for (const forbidden of ['sk-', '\u001b', '\u0007', '\u202e'])
      expect(continuing.out()).not.toContain(forbidden);
    const oneShot = captureIo();
    makePlainPrinter(oneShot.io, false)(event);
    expect(oneShot.out()).toBe('\n[turn failed: tool_denied]\n');
  });

  it('renders the /compact·/trim hint for a context-overflow validation, never echoing the message (2.5.H)', () => {
    const { io, out } = captureIo();
    makePlainPrinter(io)({
      type: 'session:turn_completed',
      ...STAMP,
      stopReason: 'error',
      tokensUsed: { input: 0, output: 0 },
      error: {
        code: 'validation',
        message: 'maximum context length is 8192; key=sk-LEAK',
        retryable: false,
      },
    });
    expect(out()).toContain('/compact'); // the context-overflow heuristic matched the message
    expect(out()).not.toContain('sk-LEAK'); // …but the raw message (secret-ish substring) is NOT echoed
  });

  it('plain classified overflow displays the safe fact once and respects none after tool dispatch', () => {
    const { io, out } = captureIo();
    const print = makePlainPrinter(io, true, { type: 'none' });
    print({
      type: 'agent:tool_call',
      ...STAMP,
      model: 'actual',
      nodeId: 'n',
      toolId: 'write_file',
      toolInput: {},
    });
    print({
      type: 'session:turn_completed',
      ...STAMP,
      stopReason: 'error',
      tokensUsed: { input: 0, output: 0 },
      error: {
        code: 'context_overflow',
        message:
          'The request exceeded its context window for model actual. Tools already ran in this turn.',
        retryable: false,
      },
    });
    expect(out()).toContain('model actual');
    expect(out()).toContain('Check the effects');
    expect(out()).not.toContain('/compact');
    expect(out()).not.toContain('/trim');
    expect(out().split('session is still active')).toHaveLength(2);
  });

  it('emits ONLY the bare code line for a code with no hint (no stray hint text/newline)', () => {
    const { io, out } = captureIo();
    makePlainPrinter(io)({
      type: 'session:turn_completed',
      ...STAMP,
      stopReason: 'error',
      tokensUsed: { input: 0, output: 0 },
      error: { code: 'sandbox_error', message: 'unused', retryable: false },
    });
    expect(out()).toBe('\n[turn failed: sandbox_error]\n'); // no trailing recovery-hint line
  });

  it('SUPPRESSES the session-continuity hint when recoveryHints=false (the one-shot agent-run path, 2.5.H)', () => {
    const { io, out } = captureIo();
    makePlainPrinter(
      io,
      false,
    )({
      type: 'session:turn_completed',
      ...STAMP,
      stopReason: 'error',
      tokensUsed: { input: 0, output: 0 },
      error: { code: 'turn_limit', message: 'session cap', retryable: false }, // a code that WOULD hint in a REPL
    });
    // A one-shot's session ends immediately after, so "the session is still active" would be false — only the code.
    expect(out()).toBe('\n[turn failed: turn_limit]\n');
    expect(out()).not.toContain('session is still active');
  });
});

describe('chatIsInteractive (the High-9 deadlock derivation — mirrors selectChatDriver`s ink-mount)', () => {
  it('is true ONLY for a TTY without --json; false when piped OR --json (a dropped `!` would break this)', () => {
    expect(
      chatIsInteractive({ stdoutIsTty: true, stdinIsTty: true, env: {} }, { json: false }),
    ).toBe(true); // ink mounts → can prompt
    expect(
      chatIsInteractive({ stdoutIsTty: true, stdinIsTty: false, env: {} }, { json: false }),
    ).toBe(false);
    expect(
      chatIsInteractive({ stdoutIsTty: false, stdinIsTty: true, env: {} }, { json: false }),
    ).toBe(false); // piped → reject-immediately
    expect(
      chatIsInteractive({ stdoutIsTty: true, stdinIsTty: true, env: {} }, { json: true }),
    ).toBe(false); // --json → reject-immediately
    expect(
      chatIsInteractive({ stdoutIsTty: false, stdinIsTty: true, env: {} }, { json: true }),
    ).toBe(false);
  });

  it.each([
    [{ CI: 'true' }, false],
    [{ CI: '1' }, false],
    [{ CI: '' }, true],
    [{ CI: 'false' }, true],
    [{ CI: '0' }, true],
    [{ CONTINUOUS_INTEGRATION: 'true' }, true],
  ])('uses the shared output policy for a TTY with env=%j', (env, expected) => {
    expect(chatIsInteractive({ stdoutIsTty: true, stdinIsTty: true, env }, { json: false })).toBe(
      expected,
    );
    expect(chatIsInteractive({ stdoutIsTty: true, stdinIsTty: true, env }, { json: true })).toBe(
      false,
    );
  });
});

describe('selectChatDriver', () => {
  // A ctx whose stdin is already at EOF, so the PLAIN driver resolves immediately. The ink driver would mount
  // and block on input forever, so a resolving promise PROVES the plain branch was chosen. If the routing
  // predicate regressed (e.g. && → ||), a non-TTY case would route to ink and hang this test.
  async function ctxWith(stdoutIsTty: boolean, json: boolean): Promise<ChatDriveContext> {
    const built = await buildChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      agentRef: undefined,
      cwd: tmpdir(),
      projectConfigDir: undefined,
      now: () => 0,
      uuid: () => 'sess-y',
      providers: scriptedResolver([]),
    });
    const stdin = new PassThrough();
    stdin.end(); // immediate EOF ⇒ the plain loop completes at once
    const { io: base } = captureIo();
    return {
      startSession: () => undefined,
      processLine: () => Promise.resolve(),
      shouldStop: () => true,
      stopReason: () => 'exit' as const,
      handle: built.handle,
      store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
      io: { ...base, stdoutIsTty, stdin },
      global: { ...globalOptions(tmpdir()), json },
    };
  }

  it('routes a non-TTY surface to the plain driver (resolves; ink would block)', async () => {
    // A driver now resolves to its outcome ({ kind: 'exit' } here — /clear is gated off-TTY, ADR-0062 §7).
    await expect(selectChatDriver(await ctxWith(false, false))).resolves.toEqual({ kind: 'exit' });
  });

  it('routes --json to the headless json driver even on a TTY (resolves; ink would block)', async () => {
    await expect(selectChatDriver(await ctxWith(true, true))).resolves.toEqual({ kind: 'exit' });
  });

  it('routes a non-TTY + --json surface to the headless json driver', async () => {
    await expect(selectChatDriver(await ctxWith(false, true))).resolves.toEqual({ kind: 'exit' });
  });
});

describe('driveJson (2.Q)', () => {
  // A driver context over a REAL session handle + a recording processLine, so we exercise driveJson's
  // readline loop and its NDJSON serialization of the live event stream over the injected stdin.
  async function jsonCtx(
    stdin: NodeJS.ReadableStream,
    turns: StreamChunk[][] = [textTurn('hi there')],
  ) {
    const built = await buildChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      agentRef: undefined,
      cwd: tmpdir(),
      projectConfigDir: undefined,
      now: () => 0,
      uuid: () => 'sess-j',
      providers: scriptedResolver(turns),
    });
    const { io: base, out } = captureIo();
    let stop = false;
    const ctx: ChatDriveContext = {
      startSession: () => built.session.start(), // emits session:started ⇒ the first NDJSON line
      processLine: async (line) => {
        if (line === '/exit') {
          stop = true;
          return;
        }
        await built.session.sendMessage(line);
      },
      shouldStop: () => stop,
      stopReason: () => 'exit' as const,
      handle: built.handle,
      store: createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
      io: { ...base, stdin },
      global: { ...globalOptions(tmpdir()), json: true },
      // Flush the terminal (session:cancelled) before unsubscribing, as runReplLoop wires in production.
      finalize: () => built.session.cancel(),
    };
    return { ctx, out, built };
  }

  it('emits a pure NDJSON stream (session:started → turn events → session:cancelled terminal) on EOF', async () => {
    const stdin = new PassThrough();
    const { ctx, out } = await jsonCtx(stdin);
    const done = driveJson(ctx);
    stdin.write('hello\n');
    stdin.end(); // EOF ends the loop
    await done;

    // parseNdjson runtime-rejects any non-object line, so it doubles as a stdout-purity guard.
    const events = parseNdjson<{ type: string; sessionId?: string }>(out());
    const types = events.map((e) => e.type);
    expect(types[0]).toBe('session:started'); // the first line is the lifecycle-open event
    expect(types).toContain('session:turn_started');
    expect(types).toContain('session:turn_completed');
    expect(types.at(-1)).toBe('session:cancelled'); // the sole terminal IS in the stream (the finalize fix)
    // Every line carries the sessionId (the disjoint session namespace).
    expect(events.every((e) => e.sessionId === 'sess-j')).toBe(true);
    expect(out()).not.toContain('test-key'); // the dummy provider key never reaches the stream
  });

  it('streams two turns, each with its own session:turn_completed, before the terminal', async () => {
    const stdin = new PassThrough();
    const { ctx, out } = await jsonCtx(stdin, [textTurn('one'), textTurn('two')]);
    const done = driveJson(ctx);
    stdin.write('first\n');
    stdin.write('second\n');
    stdin.end();
    await done;

    const types = parseNdjson<{ type: string }>(out()).map((e) => e.type);
    expect(types.filter((t) => t === 'session:turn_completed')).toHaveLength(2); // both turns settled
    expect(types.at(-1)).toBe('session:cancelled');
  });

  it('a SIGINT closes the input so the loop ends and the finally removes the handler (teardown path)', async () => {
    // The parallel of the drivePlain SIGINT teardown test — driveJson registers its own SIGINT handler and must
    // remove it in the finally. Identify it by SET-DELTA (robust to any other listener the runner registers).
    const stdin = new PassThrough();
    const { ctx } = await jsonCtx(stdin);
    const before = process.listeners('SIGINT').slice();
    const done = driveJson(ctx);
    const added = process.listeners('SIGINT').filter((l) => !before.includes(l));
    expect(added).toHaveLength(1);
    const handler = added[0];
    if (typeof handler !== 'function') throw new TypeError('expected a registered SIGINT handler');
    handler('SIGINT'); // invoke directly (not process.emit) — it closes the readline, ending the loop
    await done;
    expect(process.listeners('SIGINT').filter((l) => !before.includes(l))).toHaveLength(0); // finally removed it
  });

  it('the FIRST SIGINT reaches the turn that is in flight, not only the reader (ADR-0115 §4)', async () => {
    const stdin = new PassThrough();
    const { ctx } = await jsonCtx(stdin);
    let release: () => void = () => undefined;
    const inFlight = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = false;
    const finalize = vi.fn();
    const blocked: ChatDriveContext = {
      ...ctx,
      processLine: () => {
        started = true;
        return inFlight;
      },
      finalize,
    };
    const before = process.listeners('SIGINT').slice();
    const done = driveJson(blocked);
    const added = process.listeners('SIGINT').filter((l) => !before.includes(l));
    const handler = added[0];
    if (typeof handler !== 'function') throw new TypeError('expected a registered SIGINT handler');
    stdin.write('a long turn\n');
    await vi.waitFor(() => expect(started).toBe(true));
    expect(finalize).not.toHaveBeenCalled();
    handler('SIGINT');
    expect(
      finalize,
      'the turn is still in flight, and the signal has already reached it',
    ).toHaveBeenCalledTimes(1);
    release();
    await done;
    // The stream's own finally finalizes again (idempotent), so only the moment of the signal is counted above.
    expect(finalize).toHaveBeenCalled();
  });
});
