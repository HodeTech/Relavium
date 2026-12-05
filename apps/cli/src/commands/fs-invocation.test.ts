import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, createSessionStore } from '@relavium/db';
import { createCliInvocation, type CliInvocation } from '../process/invocation.js';

import {
  buildChatSession,
  buildResumedChatSession,
  type BuildChatSessionOptions,
  type BuildResumedChatSessionOptions,
} from '../chat/session-host.js';
import { scriptedResolver } from '../chat/test-support.js';
import { openSessionStore } from '../history/session-open.js';
import type { GlobalOptions } from '../process/options.js';
import { run } from '../run.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { captureIo } from '../test-support.js';
import { chatCommand, chatResumeCommand, type ChatDriver } from './chat.js';
import { runCommand } from './run.js';
import { fsPolicyWorkspace } from '../engine/tool-host/fs-policy.js';
import { createNodeFsCapability } from '../engine/tool-host/fs.js';

const effects = vi.hoisted(() => ({ history: 0, keys: 0, builders: 0 }));
type ClearPhase =
  | 'command-enter'
  | 'command-settled'
  | 'native-open-enter'
  | 'native-open-return'
  | 'fresh-build-enter'
  | 'fresh-build-return'
  | 'resumed-build-enter'
  | 'resumed-build-return'
  | 'clear-enter'
  | 'clear-return'
  | 'reseat-enter'
  | 'reseat-return'
  | 'exit-enter'
  | 'exit-return'
  | 'observer-enter'
  | 'observer-closed'
  | 'runner-abort';
interface ClearPhaseEntry {
  readonly phase: ClearPhase;
  readonly elapsedMs: number;
}
const clearTrace = vi.hoisted((): { active: ((phase: ClearPhase) => void) | undefined } => ({
  active: undefined,
}));
let clearOperation:
  | {
      readonly raw: Promise<unknown>;
      readonly rawSettled: () => boolean;
      readonly invocation: CliInvocation;
      readonly removeAbort: () => void;
      readonly abortSnapshot: () => readonly ClearPhaseEntry[] | undefined;
    }
  | undefined;
vi.mock('../db/open.js', async (original) => {
  const native = await original<typeof import('../db/open.js')>();
  return {
    ...native,
    openLocalDb: (...args: Parameters<typeof native.openLocalDb>) => {
      effects.history += 1;
      const trace = clearTrace.active;
      trace?.('native-open-enter');
      try {
        return native.openLocalDb(...args);
      } finally {
        trace?.('native-open-return');
      }
    },
  };
});
vi.mock('../secrets/os-keychain.js', async (original) => {
  const native = await original<typeof import('../secrets/os-keychain.js')>();
  return {
    ...native,
    createOsKeychainStore: () => {
      effects.keys += 1;
      throw new Error('synthetic composition boundary reached');
    },
  };
});
vi.mock('../chat/session-host.js', async (original) => {
  const native = await original<typeof import('../chat/session-host.js')>();
  return {
    ...native,
    buildChatSession: (...args: Parameters<typeof native.buildChatSession>) => {
      effects.builders += 1;
      return native.buildChatSession(...args);
    },
    buildResumedChatSession: (...args: Parameters<typeof native.buildResumedChatSession>) => {
      effects.builders += 1;
      return native.buildResumedChatSession(...args);
    },
  };
});

let base: string;
let home: string;
let workspace: string;
let outside: string;
const argv = (...tokens: string[]) => ['node', 'relavium', ...tokens];
async function closeFixture(f: ReturnType<typeof invocationFixture>): Promise<void> {
  const closing = f.registry.terminate({ kind: 'normal' });
  f.advance(3000);
  await closing;
  expect(f.registry.activeOwners).toBe(0);
}
beforeEach(() => {
  if (
    clearOperation !== undefined &&
    (!clearOperation.rawSettled() || clearOperation.invocation.registry.activeOwners !== 0)
  )
    throw new Error('Previous native filesystem fixture is not retired.');
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'relavium-fs-invocation-')));
  home = join(base, 'home');
  workspace = join(base, 'workspace');
  outside = join(base, 'outside');
  for (const path of [home, workspace, outside]) mkdirSync(path);
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  Object.assign(effects, { history: 0, keys: 0, builders: 0 });
  clearOperation = undefined;
});
afterEach(async () => {
  const root = base;
  const operation = clearOperation;
  if (operation !== undefined) {
    const phases = operation.abortSnapshot();
    if (phases !== undefined)
      console.error(JSON.stringify({ kind: 'clear-reseat-case-abort-phases', phases }));
    // Runner cancellation is not settlement. Keep this root/HOME until the original operation and owners join.
    await Promise.allSettled([operation.raw]);
    if (operation.invocation.registry.termination !== undefined)
      await operation.invocation.registry.termination;
    expect(operation.invocation.registry.activeOwners).toBe(0);
    operation.removeAbort();
  }
  // A timed-out hook may resume after the runner attempted another case. Never restore that case's environment.
  if (operation !== undefined && clearOperation !== operation) {
    rmSync(root, { recursive: true, force: true });
    return;
  }
  clearTrace.active = undefined;
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});
function global(cwd = workspace): GlobalOptions {
  return { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' };
}
function config(cwd: string, body: string) {
  mkdirSync(join(cwd, '.relavium'), { recursive: true });
  writeFileSync(join(cwd, '.relavium', 'project.toml'), body);
}
const exitDriver: ChatDriver = async (ctx) => {
  ctx.startSession();
  await ctx.processLine('/exit');
  return { kind: ctx.stopReason() };
};
async function seed(cwd = workspace): Promise<string> {
  let id = 0;
  await chatCommand(
    { agent: undefined },
    {
      io: captureIo().io,
      global: global(cwd),
      providers: scriptedResolver([]),
      drive: exitDriver,
      uuid: () => `seed-${++id}`,
    },
  );
  Object.assign(effects, { history: 0, keys: 0, builders: 0 });
  return 'seed-1';
}

describe('real argv → Commander → dispatcher admission (synthetic key boundary)', () => {
  it.each(
    [[], ['chat'], ['chat-resume', 'session'], ['agent', 'run', 'agent.yaml']].map((surface) => ({
      surface,
    })),
  )('invalid grants refuse %j before history/keys/provider/MCP builders', async ({ surface }) => {
    const captured = captureIo();
    const io = { ...captured.io, stdinIsTty: true, stdoutIsTty: true };
    const invocation = createCliInvocation({ setExitCode: () => {}, exit: () => {} });
    try {
      expect(
        await run(
          argv(
            '--cwd',
            workspace,
            ...surface,
            '--allow-fs-root',
            join(base, 'missing-private-root'),
          ),
          io,
          undefined,
          invocation,
        ),
        'FS_CAUSAL_INVOCATION_ADMISSION',
      ).toBe(2);
      expect(effects, 'FS_CAUSAL_INVOCATION_ADMISSION').toEqual({
        history: 0,
        keys: 0,
        builders: 0,
      });
      expect(captured.err()).not.toContain('missing-private-root');
      expect(existsSync(join(home, '.relavium', 'history.db'))).toBe(false);
    } finally {
      await invocation.registry.terminate({ kind: 'normal' });
      invocation.finiteExit.exitNow();
      expect(invocation.registry.activeOwners).toBe(0);
    }
  });

  it.each([[], ['chat'], ['agent', 'run', 'agent.yaml']].map((surface) => ({ surface })))(
    'unmatched selectors refuse %j even under sandboxed, before composition',
    async ({ surface }) => {
      config(
        workspace,
        `[chat]\nfs_scope = "sandboxed"\nextra_roots = [${JSON.stringify(outside)}]\n`,
      );
      const captured = captureIo();
      expect(
        await run(argv('--cwd', workspace, ...surface), {
          ...captured.io,
          stdinIsTty: true,
          stdoutIsTty: true,
        }),
      ).toBe(2);
      expect(effects).toEqual({ history: 0, keys: 0, builders: 0 });
      expect(captured.err()).toContain('--allow-fs-root');
    },
  );

  it.each([[], ['chat'], ['agent', 'run', 'agent.yaml']].map((surface) => ({ surface })))(
    'bounded repeated grants with no config reach the authorised %j composition boundary',
    async ({ surface }) => {
      const captured = captureIo();
      const f = invocationFixture();
      try {
        const code = await run(
          argv(
            '--allow-fs-root',
            outside,
            '--cwd',
            workspace,
            ...surface,
            `--allow-fs-root=${workspace}`,
          ),
          {
            ...captured.io,
            stdin: Readable.from(['synthetic prompt']),
            stdinIsTty: surface[0] !== 'agent',
            stdoutIsTty: surface[0] !== 'agent',
          },
          undefined,
          f.invocation,
        );
        // The injected key boundary deliberately throws: this certifies routing/admission, not a live provider turn.
        expect(code).toBe(9);
        expect(captured.err()).toContain('unexpected CLI failure');
        expect(captured.err()).not.toContain('synthetic composition boundary reached');
        expect(effects.keys, 'FS_CAUSAL_INVOCATION_FORWARD').toBe(1);
        expect(effects.history).toBe(0);
        expect(f.exit).not.toHaveBeenCalled();
        f.advance(3000);
        expect(await f.invocation.finiteExit.exited).toBe(9);
        expect(f.exit).toHaveBeenCalledExactlyOnceWith(9);
      } finally {
        await closeFixture(f);
      }
    },
  );

  it('rejects the chat-only flag on workflow run before its eager composition root', async () => {
    expect(
      await run(
        argv('run', 'workflow.yaml', '--cwd', workspace, '--allow-fs-root', outside),
        captureIo().io,
      ),
    ).toBe(2);
    expect(effects).toEqual({ history: 0, keys: 0, builders: 0 });
  });
});

it('resumed unmatched selectors allow only existing-history recovery and ignore launch config', async () => {
  const sessionId = await seed();
  config(workspace, `[chat]\nextra_roots = [${JSON.stringify(outside)}]\n`);
  const launch = join(base, 'launch');
  mkdirSync(launch);
  config(launch, '[malformed');
  const before = openSessionStore(home);
  const original = before.store.loadFull(sessionId);
  before.close();
  Object.assign(effects, { history: 0, keys: 0, builders: 0 });
  const captured = captureIo();
  expect(
    await run(argv('chat-resume', sessionId, '--cwd', launch), captured.io),
    'FS_CAUSAL_RESUME_GRANTS',
  ).toBe(2);
  expect(effects).toEqual({ history: 1, keys: 0, builders: 0 });
  expect(captured.err()).toContain('--allow-fs-root');
  const after = openSessionStore(home);
  try {
    expect(after.store.loadFull(sessionId)).toEqual(original);
  } finally {
    after.close();
  }
});

it('resumes current config at the canonical original workspace with fresh grants and a global preference override', async () => {
  const alias = join(base, 'alias');
  symlinkSync(workspace, alias, 'junction');
  const sessionId = await seed(alias);
  const launch = join(base, 'launch');
  mkdirSync(launch);
  config(launch, '[malformed');
  rmSync(alias);
  symlinkSync(launch, alias, 'junction');
  config(workspace, '[chat]\nfs_scope="project"\nextra_roots=["../outside"]\nmax_turns=31\n');
  const override = join(base, 'global.toml');
  writeFileSync(override, '[preferences]\nreasoning_effort="low"\n');
  writeFileSync(join(outside, 'allowed.txt'), 'allowed');
  let captured: BuildResumedChatSessionOptions | undefined;
  const code = await chatResumeCommand(
    { sessionId },
    {
      io: captureIo().io,
      global: { ...global(launch), configPath: override, allowFsRoots: [outside] },
      providers: scriptedResolver([]),
      drive: exitDriver,
      buildResumedSession: async (options) => {
        captured = options;
        return buildResumedChatSession(options);
      },
    },
  );
  expect(code).toBe(4);
  expect(captured?.chat.maxTurns).toBe(31);
  expect(captured?.chat.reasoningEffort).toBe('low');
  expect(captured?.record.context.workingDir).toBe(workspace);
  const policy = captured?.fsPolicy;
  expect(policy).toBeDefined();
  const fs = createNodeFsCapability({
    tier: 'project',
    workspaceDir: workspace,
    operatorHomeDir: home,
    readOnly: true,
    ...(policy === undefined ? {} : { pathPolicy: policy }),
  });
  expect((await fs.readFile('../outside/allowed.txt', {})).content).toBe('allowed');
});

it('keeps one owned policy through clear and model reseating without persisting the grants', async (context) => {
  config(workspace, '[chat]\nfs_scope="project"\n');
  const f = invocationFixture();
  const started = performance.now();
  const phases: ClearPhaseEntry[] = [];
  let aborted: readonly ClearPhaseEntry[] | undefined;
  const trace = (phase: ClearPhase): void => {
    if (phases.length < 32) phases.push({ phase, elapsedMs: performance.now() - started });
  };
  clearTrace.active = trace;
  const onAbort = (): void => {
    trace('runner-abort');
    aborted ??= phases.map((entry) => ({ ...entry }));
    f.invocation.finiteExit.signal(15);
  };
  context.signal.addEventListener('abort', onAbort, { once: true });
  const policies: BuildChatSessionOptions['fsPolicy'][] = [];
  let round = 0;
  const drive: ChatDriver = async (ctx) => {
    ctx.startSession();
    round += 1;
    if (round === 1) {
      trace('clear-enter');
      await ctx.processLine('/clear');
      trace('clear-return');
      return { kind: ctx.stopReason() };
    }
    if (round === 2) {
      trace('reseat-enter');
      ctx.onReseat?.({ modelId: 'gpt-4o-mini', provider: 'openai' });
      trace('reseat-return');
      return { kind: ctx.stopReason() };
    }
    trace('exit-enter');
    await ctx.processLine('/exit');
    trace('exit-return');
    return { kind: 'exit' };
  };
  trace('command-enter');
  const raw = Promise.resolve().then(() => {
    context.signal.throwIfAborted();
    return chatCommand(
      { agent: undefined },
      {
        invocation: f.invocation,
        lifecycle: {
          onProcessExit: () => () => {},
          onInterrupt: () => () => {},
          onTerminationSignal: () => () => {},
          setRawMode: () => {},
          exit: () => {},
        },
        io: { ...captureIo().io, stdoutIsTty: true, stdinIsTty: true },
        writeControl: () => undefined,
        global: { ...global(), noAltScreen: true, allowFsRoots: [outside] },
        providers: scriptedResolver([]),
        drive,
        buildSession: async (options) => {
          policies.push(options.fsPolicy);
          trace('fresh-build-enter');
          try {
            return await buildChatSession(options);
          } finally {
            trace('fresh-build-return');
          }
        },
        buildResumedSession: async (options) => {
          policies.push(options.fsPolicy);
          trace('resumed-build-enter');
          try {
            return await buildResumedChatSession(options);
          } finally {
            trace('resumed-build-return');
          }
        },
      },
    );
  });
  let rawSettled = false;
  void raw.then(
    () => {
      rawSettled = true;
    },
    () => {
      rawSettled = true;
    },
  );
  clearOperation = {
    raw,
    rawSettled: () => rawSettled,
    invocation: f.invocation,
    removeAbort: () => context.signal.removeEventListener('abort', onAbort),
    abortSnapshot: () => aborted,
  };
  await raw;
  trace('command-settled');
  context.signal.throwIfAborted();
  expect(policies).toHaveLength(3);
  expect(policies[0]).toBeDefined();
  expect(policies.every((policy) => policy === policies[0])).toBe(true);
  trace('observer-enter');
  // Inspect the existing real DB without repeating writable migrations and privacy maintenance.
  const client = createClient(join(home, '.relavium', 'history.db'));
  try {
    const store = createSessionStore(client.db);
    for (const row of store.listSessions()) {
      const loaded = store.loadFull(row.id);
      expect(loaded?.session.context).not.toHaveProperty('fsPolicy');
      expect(loaded?.session.context).not.toHaveProperty('allowFsRoots');
    }
  } finally {
    client.sqlite.close();
    trace('observer-closed');
  }
  if (policies[0] !== undefined) expect(fsPolicyWorkspace(policies[0])).toBe(workspace);
});

it('workflow config remains isolated from chat selectors when no chat-only flag is supplied', async () => {
  config(workspace, `[chat]\nextra_roots=[${JSON.stringify(outside)}]\n`);
  const source = join(workspace, 'workflow.yaml');
  writeFileSync(
    source,
    "schema_version: '1.0'\nworkflow:\n  id: isolated\n  nodes:\n    - { id: result, type: output }\n  edges: []\n",
  );
  expect(
    await runCommand(
      { workflow: source, input: [], allowMcpStdio: [] },
      { io: captureIo().io, global: global(), providers: scriptedResolver([]) },
    ),
  ).toBe(0);
});

it.each(['relative', 'absolute-alias'] as const)(
  'refuses an ambiguous legacy %s workspace before current config or key/provider/MCP composition',
  async (kind) => {
    const sessionId = await seed();
    const alias = join(base, 'legacy-alias');
    symlinkSync(workspace, alias, 'junction');
    const opened = openSessionStore(home);
    const original = opened.store.loadFull(sessionId);
    opened.close();
    expect(original).toBeDefined();
    if (original === undefined) throw new Error('seed record missing');
    const legacy = kind === 'relative' ? 'private-legacy-workspace-sentinel' : alias;
    const db = createClient(join(home, '.relavium', 'history.db'));
    try {
      db.sqlite
        .prepare('UPDATE agent_sessions SET context_json = ?, working_dir = ? WHERE id = ?')
        .run(
          JSON.stringify({ ...original.session.context, workingDir: legacy }),
          legacy,
          sessionId,
        );
    } finally {
      db.sqlite.close();
    }
    config(workspace, '[malformed');
    Object.assign(effects, { history: 0, keys: 0, builders: 0 });
    const captured = captureIo();
    expect(await run(argv('chat-resume', sessionId, '--cwd', workspace), captured.io)).toBe(2);
    expect(effects).toEqual({ history: 1, keys: 0, builders: 0 });
    expect(captured.err()).toMatch(/original|canonical|workspace/);
    expect(captured.err()).not.toContain(legacy);
  },
);

it('revalidates a revoked policy before binding an agent or connecting MCP during a direct rebuild', async () => {
  let options: BuildChatSessionOptions | undefined;
  await chatCommand(
    { agent: undefined },
    {
      io: captureIo().io,
      global: { ...global(), allowFsRoots: [outside] },
      providers: scriptedResolver([]),
      drive: exitDriver,
      buildSession: (current) => {
        options = current;
        return buildChatSession(current);
      },
    },
  );
  if (options === undefined) throw new Error('seed builder was not reached');
  // Keep the admitted directory alive so Linux cannot recycle its inode for the replacement.
  const original = statSync(outside, { bigint: true });
  renameSync(outside, `${outside}-old`);
  mkdirSync(outside);
  const replacement = statSync(outside, { bigint: true });
  expect([replacement.dev, replacement.ino]).not.toEqual([original.dev, original.ino]);
  const startMcpClient = vi
    .fn<NonNullable<BuildChatSessionOptions['startMcpClient']>>()
    .mockRejectedValue(new Error('unexpected MCP connect'));
  const uuid = vi.fn(() => 'unexpected-mint');
  await expect(
    buildChatSession({ ...options, agentRef: 'missing-agent.yaml', uuid, startMcpClient }),
  ).rejects.toThrow(/identities changed/);
  expect(uuid).not.toHaveBeenCalled();
  expect(startMcpClient).not.toHaveBeenCalled();
});

it('forwards real argv grants into a project selector before composition', async () => {
  config(workspace, `[chat]\nfs_scope="project"\nextra_roots=[${JSON.stringify(outside)}]\n`);
  const captured = captureIo();
  const f = invocationFixture();
  try {
    const code = await run(
      argv('chat', '--cwd', workspace, '--allow-fs-root', outside),
      captured.io,
      undefined,
      f.invocation,
    );
    expect(code, 'FS_CAUSAL_INVOCATION_FORWARD').toBe(9);
    expect(captured.err()).not.toContain('synthetic composition boundary reached');
    expect(effects.keys, 'FS_CAUSAL_INVOCATION_FORWARD').toBe(1);
    expect(effects.history).toBe(0);
    expect(f.exit).not.toHaveBeenCalled();
    f.advance(3000);
    expect(await f.invocation.finiteExit.exited).toBe(9);
    expect(f.exit).toHaveBeenCalledExactlyOnceWith(9);
  } finally {
    await closeFixture(f);
  }
});
