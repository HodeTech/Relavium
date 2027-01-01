import { publishPortableComparison } from '../authoring/portable-procedure.test-support.js';
import { compareHistory } from '../authoring/run-comparison.js';
import { createRunHistoryReader } from '@relavium/db';
import { gateCommand } from './gate.js';
import {
  TREE_ROOT,
  TREE_LEAF,
  invalidChildren,
  childSource,
} from '../run-core/composition.test-support.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { workflowFinalizerControl } from './workflow-expired-cleanup.test-support.js';
import { createCliInvocation } from '../process/invocation.js';
import { witnessNativeToolProcess } from './native-forwarding.test-support.js';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import {
  WorkflowEngine,
  createInMemoryHost,
  parseWorkflow,
  serializeWorkflow,
  type NodeExecutor,
  type NodeOutcome,
} from '@relavium/core';
import {
  createClient,
  createModelCatalogStore,
  createProviderStore,
  createRunHistoryStore,
  runMigrations,
  type Db,
} from '@relavium/db';
import { McpError, startMcpClient as realStartMcpClient, type McpConnection } from '@relavium/mcp';

import type { ResolvedStdioSpawn } from '../engine/mcp-consent.js';
import { RunEventSchema } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { scriptedResolver, textTurn, toolUseTurn } from '../chat/test-support.js';
import { buildEngine, type BuildEngineOptions } from '../engine/build-engine.js';
import { createProviderResolver } from '../engine/providers.js';
import type { GatePrompter } from '../gate/prompter.js';
import { isCliError, toUserFacing } from '../process/errors.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import type { CliIo } from '../process/io.js';
import type { GlobalOptions } from '../process/options.js';
import type { RunRenderer } from '../render/renderer.js';
import {
  CHAT_TEXT_CAPABILITY_FLAGS,
  GENERATIVE_IMAGE_CAPABILITY_FLAGS,
  captureIo,
} from '../test-support.js';
import { runCommand, type RunCommandDeps } from './run.js';
import { createInMemoryEffectJournal } from '@relavium/core';

// A minimal real workflow: input → transform → output. Runs end-to-end through the standard node
// executor + the expression sandbox with NO provider (no agent node), so the run reaches run:completed.
const HAPPY = `schema_version: '1.0'
workflow:
  id: cli-run-happy
  inputs:
    - name: n
      type: number
  nodes:
    - { id: start, type: input }
    - { id: double, type: transform, transform: '({ d: inputs.n * 2 })' }
    - { id: out, type: output }
  edges:
    - { from: start, to: double }
    - { from: double, to: out }
`;

// The transform throws at runtime (member access on null) → sandbox_error → node:failed → run:failed.
const FAILING = `schema_version: '1.0'
workflow:
  id: cli-run-fail
  nodes:
    - { id: start, type: input }
    - { id: boom, type: transform, transform: 'null.boom' }
    - { id: out, type: output }
  edges:
    - { from: start, to: boom }
    - { from: boom, to: out }
`;

// A human_gate node pauses under the fail-closed `humanGate: {}` wiring → run:paused → exit 3.
const GATED = `schema_version: '1.0'
workflow:
  id: cli-run-gated
  nodes:
    - { id: start, type: input }
    - { id: g, type: human_gate, gate_type: approval }
    - { id: out, type: output }
  edges:
    - { from: start, to: g }
    - { from: g, to: out }
`;

// A node that stalls until the run's AbortSignal fires — lets the SIGINT test cancel mid-run.
const STALL = `schema_version: '1.0'
workflow:
  id: cli-run-stall
  nodes:
    - { id: start, type: input }
    - { id: slow, type: transform, transform: 's' }
    - { id: done, type: output }
  edges:
    - { from: start, to: slow }
    - { from: slow, to: done }
`;

// An agent node referencing an inline agent whose provider (anthropic) needs a key → drives the
// missing-key pre-flight. Parses fine; the pre-flight throws before the engine is ever built.
const AGENT_WF = `schema_version: '1.0'
workflow:
  id: cli-run-agent
  agents:
    - { id: scanner, model: claude-opus-4-8, provider: anthropic, system_prompt: inspect }
  nodes:
    - { id: start, type: input }
    - { id: a, type: agent, agent_ref: scanner, prompt_template: 'go' }
    - { id: out, type: output }
  edges:
    - { from: start, to: a }
    - { from: a, to: out }
`;

// Same shape with a non-anthropic primary — exercises the env-var derivation for a second provider id.
const AGENT_WF_GEMINI = AGENT_WF.replace('id: cli-run-agent', 'id: cli-run-agent-gemini').replace(
  'model: claude-opus-4-8, provider: anthropic',
  'model: gemini-2.5-flash, provider: gemini',
);

// An agent declaring an inline stdio MCP server — the 2.R run acceptance fixture. The agent grant is
// `[read_file]`; declaring `mcp_servers` implicitly grants the server's discovered tools, so the agent can call
// `mcp_fs_read`.
const MCP_WF = `schema_version: '1.0'
workflow:
  id: cli-run-mcp
  agents:
    - id: scanner
      model: claude-sonnet-4-6
      provider: anthropic
      system_prompt: inspect
      tools: [read_file]
      mcp_servers: [{ id: fs, transport: stdio, command: x }]
  nodes:
    - { id: start, type: input }
    - { id: a, type: agent, agent_ref: scanner, prompt_template: 'go' }
    - { id: out, type: output }
  edges:
    - { from: start, to: a }
    - { from: a, to: out }
`;

// An agent node whose authored output_modalities ([text, image]) exceed what the catalog model `chat-text`
// supports (text only) — parses fine, but the D15 catalog load-check (2.S Step 7) must reject it at LOAD via the
// chat inline-membership branch. The inline `model: chat-text` is the node-level override validate-catalog reads
// (node.model), distinct from the agent's base model.
const INCAPABLE_WF = `schema_version: '1.0'
workflow:
  id: cli-run-incapable
  agents:
    - { id: writer, model: gpt-4o, provider: openai, system_prompt: write }
  nodes:
    - { id: start, type: input }
    - { id: a, type: agent, agent_ref: writer, model: chat-text, prompt_template: 'go', output_modalities: ['text', 'image'] }
    - { id: out, type: output }
  edges:
    - { from: start, to: a }
    - { from: a, to: out }
`;

// A node whose model `gen-image` is a media_surface 'generative' catalog row, with output_modalities that the
// generative branch rejects (it requires EXACTLY one media modality, no text) — exercises validate-catalog's
// generative branch through the real projection (which reads media.surface from the capabilities blob).
const GENERATIVE_REJECT_WF = `schema_version: '1.0'
workflow:
  id: cli-run-gen-reject
  agents:
    - { id: painter, model: gpt-4o, provider: openai, system_prompt: paint }
  nodes:
    - { id: start, type: input }
    - { id: a, type: agent, agent_ref: painter, model: gen-image, prompt_template: 'go', output_modalities: ['text', 'image'] }
    - { id: out, type: output }
  edges:
    - { from: start, to: a }
    - { from: a, to: out }
`;

// Same shape but the node model is ABSENT from the catalog — the load-check must DEFER (not reject), so the run
// proceeds to build the engine. (output_modalities present so the check would evaluate the node if it resolved.)
const ABSENT_MODEL_WF = GENERATIVE_REJECT_WF.replace(
  'id: cli-run-gen-reject',
  'id: cli-run-absent',
).replace('model: gen-image', 'model: not-in-catalog');

// `os.homedir()` reads `HOME` on POSIX but `USERPROFILE` on Windows — override BOTH so the hermetic home holds
// cross-platform (the global CAS root resolves under it). Mirrors the generative e2e harness.
const HOME_ENV_VARS = ['HOME', 'USERPROFILE'] as const;

let root: string;
let home: string;
const savedHome = new Map<string, string | undefined>();
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'relavium-run-'));
  // Point the home at a tmpdir so `os.homedir()` (→ `~/.relavium/media`, the CAS root) never resolves to the real
  // developer home. The in-memory host path bypasses `put()` today, but keep the discipline so a future change
  // exercising the CAS through the captured opts can't write to the real `~/.relavium`.
  home = mkdtempSync(join(tmpdir(), 'relavium-run-home-'));
  for (const v of HOME_ENV_VARS) {
    savedHome.set(v, process.env[v]);
    process.env[v] = home;
  }
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  for (const v of HOME_ENV_VARS) {
    const prior = savedHome.get(v);
    if (prior === undefined) {
      delete process.env[v];
    } else {
      process.env[v] = prior;
    }
  }
  rmSync(home, { recursive: true, force: true });
});

function globalOptions(over: Partial<GlobalOptions> = {}): GlobalOptions {
  return {
    json: false,
    color: false,
    cwd: root,
    configPath: undefined,
    verbosity: 'normal',
    ...over,
  };
}

/** A deps bundle whose engine uses the deterministic in-memory host (no real timers / wall clock). */
function deps(
  io: CliIo,
  global: GlobalOptions,
  over: Partial<RunCommandDeps> = {},
): RunCommandDeps {
  return {
    io,
    global,
    invocation: createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() }),
    buildEngine: () =>
      buildEngine({
        host: createInMemoryHost(),
        // MCP tools are tier 3, so a fixture that dispatches one must journal it (ADR-0080); the unwired
        // port correctly refuses, which would test the refusal rather than the routing under test.
        effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
      }),
    ...over,
  };
}

function writeWorkflow(name: string, yaml: string): string {
  const path = join(root, name);
  writeFileSync(path, yaml);
  return path;
}

/**
 * A consent gate that approves nothing and refuses nothing — the shape a fixture wants
 * ([ADR-0084](../../../../docs/decisions/0084-consent-before-a-local-mcp-spawn.md) §1).
 *
 * These tests inject `startMcpClient`, so they never spawn; what they exercise is ROUTING. The real gate
 * resolves each declared `command` against the ambient `PATH` before deciding, and these fixtures name
 * `command: x`, which resolves nowhere — a correct refusal, about the wrong thing. The gate's own behaviour
 * is pinned in `mcp-consent-gate.test.ts`.
 */
const PASS_CONSENT = (): Promise<ReadonlyMap<string, ResolvedStdioSpawn>> =>
  Promise.resolve(new Map<string, ResolvedStdioSpawn>());

/** An `openRunStore` backed by the given in-memory db — the durable-history stub the 2.S wiring tests share. */
function historyOpenRunStore(db: Db): NonNullable<RunCommandDeps['openRunStore']> {
  // Intentionally takes only `workflow` (a valid subtype of the 3-arg openRunStore type): this in-memory stub
  // ignores homeDir + projectRoot, so it seeds no `runs.project_root` — every run.test.ts run resolves it to
  // NULL (a resume would then fall back to the resumer cwd). The third-arg wiring is asserted separately below.
  return (workflow) => ({
    store: createRunHistoryStore(db, {
      uuid: () => randomUUID(),
      now: () => Date.now(),
      workflow: {
        slug: workflow.workflow.id,
        name: workflow.workflow.id,
        definitionJson: JSON.stringify(workflow),
      },
    }),
    db,
    // CR-92's outbox lives beside history.db; a fixture points it at a temp path so nothing touches
    // the developer's ~/.relavium (ADR-0078 §4).
    terminalOutboxPath: join(home, 'relavium-test-outbox.ndjson'),
    close: () => {},
  });
}

/**
 * A `buildEngine` whose `slow` node hangs until the run's AbortSignal fires (the engine's own
 * cancellation pattern). `reachedSlow` resolves the moment `slow` starts executing — by then run.ts
 * has synchronously registered its SIGINT handler — so a test can fire that handler race-free.
 */
function makeStallingCancelEngine(): {
  buildEngine: () => Promise<WorkflowEngine>;
  reachedSlow: Promise<void>;
} {
  let signalReached: (() => void) | undefined;
  const reachedSlow = new Promise<void>((resolve) => {
    signalReached = resolve;
  });
  const stalling: NodeExecutor = {
    execute: (ctx) => {
      if (ctx.vertex.id === 'slow') {
        signalReached?.();
        return new Promise<NodeOutcome>((resolve) => {
          const onAbort = (): void => {
            ctx.signal.removeEventListener('abort', onAbort); // symmetry — no listener left on the signal
            resolve({ kind: 'completed', output: null });
          };
          if (ctx.signal.aborted) {
            onAbort();
          } else {
            ctx.signal.addEventListener('abort', onAbort);
          }
        });
      }
      return Promise.resolve({ kind: 'completed', output: ctx.vertex.id });
    },
  };
  return {
    buildEngine: () =>
      Promise.resolve(new WorkflowEngine({ host: createInMemoryHost(), executor: stalling })),
    reachedSlow,
  };
}

describe('runCommand', () => {
  it.each([false, true])(
    'forwards the original native owner before the engine build resolves (durable=%s)',
    async (durable) => {
      const invocation = createCliInvocation();
      const path = writeWorkflow('native-forwarding.relavium.yaml', HAPPY);
      const { io } = captureIo();
      const client = createClient(':memory:');
      runMigrations(client.db);
      try {
        const code = await runCommand(
          { workflow: path, input: ['n=2'], allowMcpStdio: [] },
          deps(io, globalOptions(), {
            invocation,
            ...(durable ? { openRunStore: historyOpenRunStore(client.db) } : {}),
            buildEngine: async (options) => {
              await witnessNativeToolProcess(
                options?.toolEnv?.nativeProcesses,
                invocation,
                root,
                2,
              );
              return buildEngine({
                ...options,
                ...(durable ? {} : { host: createInMemoryHost() }),
              });
            },
          }),
        );
        expect(code).toBe(EXIT_CODES.success);
        expect(invocation.registry.activeOwners).toBe(0);
      } finally {
        client.sqlite.close();
      }
    },
  );

  it('warns after admission before services and preserves the actual augmented frozen workflow', async () => {
    const authoredLiteral = 'sk-runAuthoredSyntheticCredential123456789';
    const stdinLiteral = 'sk-runStdinSyntheticCredential987654321';
    const base = parseWorkflow(MCP_WF);
    const definition = {
      ...base,
      workflow: {
        ...base.workflow,
        metadata: { privateSnapshotProperty: authoredLiteral },
        inputs: [{ name: 'token', type: 'secret' as const, required: true }],
      },
    };
    const path = writeWorkflow('notice.relavium.yaml', serializeWorkflow(definition));
    const { io, out, err } = captureIo();
    const order: string[] = [];
    const noticeIo: CliIo = {
      ...io,
      writeErr: (text) => {
        if (text.startsWith('Warning: authored')) order.push('notice');
        io.writeErr(text);
      },
    };
    const providers = scriptedResolver([toolUseTurn('c1', 'mcp_fs_read'), textTurn('done')]);
    const client = createClient(':memory:');
    runMigrations(client.db);
    let frozen: unknown;
    let started: unknown;
    let startInputs: unknown;
    const calls: string[] = [];
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: (name) => {
        calls.push(name);
        return Promise.resolve({
          content: [{ type: 'text', text: 'synthetic result' }],
          isError: false,
        });
      },
      close: () => Promise.resolve(),
    };
    try {
      const code = await runCommand(
        { workflow: path, input: [], allowMcpStdio: [], secretInputsStdin: true },
        deps(noticeIo, globalOptions({ json: true }), {
          readSecretInput: () => {
            order.push('stdin');
            return Promise.resolve(`token=${stdinLiteral}`);
          },
          resolveKeys: () => {
            order.push('keys');
            return { providers, mcpSecretResolver: () => 'unused-synthetic-secret' };
          },
          consentGate: PASS_CONSENT,
          startMcpClient: () => {
            order.push('mcp');
            return realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(conn) }]);
          },
          openRunStore: (workflow, homeDir, cwd) => {
            order.push('history');
            frozen = JSON.parse(JSON.stringify(workflow));
            return historyOpenRunStore(client.db)(workflow, homeDir, cwd);
          },
          buildEngine: async (opts) => {
            const engine = await buildEngine({
              ...opts,
              host: createInMemoryHost(),
              effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
            });
            const start = engine.start.bind(engine);
            vi.spyOn(engine, 'start').mockImplementation((input) => {
              started = input.workflow;
              startInputs = input.inputs;
              return start(input);
            });
            return engine;
          },
        }),
      );
      expect(code).toBe(EXIT_CODES.success);
      expect(err(), 'SNAPSHOT_CAUSAL_RUN_CALLER').toContain(
        '1 string(s) matching known credential shapes',
      );
      expect(order).toEqual(['stdin', 'notice', 'keys', 'mcp', 'history']);
      expect(frozen).toEqual(started);
      expect(frozen).toMatchObject({
        workflow: {
          metadata: definition.workflow.metadata,
          agents: [{ tools: ['read_file', 'mcp_fs_read'] }],
        },
      });
      expect(startInputs).toEqual({ token: stdinLiteral });
      expect(calls).toEqual(['read']);
      expect(`${out()}${err()}`).not.toContain(authoredLiteral);
      expect(`${out()}${err()}`).not.toContain(stdinLiteral);
      expect(err()).not.toContain('privateSnapshotProperty');
      const events = out()
        .trim()
        .split('\n')
        .map((line) => RunEventSchema.parse(JSON.parse(line)));
      expect(events.at(-1)?.type).toBe('run:completed');
    } finally {
      client.sqlite.close();
    }
  });

  it('does not warn about credential-shaped stdin secret values absent from authored content', async () => {
    const path = writeWorkflow('stdin-only.relavium.yaml', SECRET_RUN);
    const { io, err } = captureIo();
    expect(
      await runCommand(
        { workflow: path, input: ['n=2'], allowMcpStdio: [], secretInputsStdin: true },
        deps(io, globalOptions(), {
          readSecretInput: () => Promise.resolve('token=sk-onlyStdinSyntheticCredential123456789'),
        }),
      ),
    ).toBe(EXIT_CODES.success);
    expect(err()).not.toContain('Warning: authored');
  });

  it('does not scan authored literals before complete input admission succeeds', async () => {
    const path = writeWorkflow(
      'refused-notice.relavium.yaml',
      HAPPY.replace(
        '  id: cli-run-happy',
        '  id: cli-run-happy\n  metadata: { private: sk-refusedSyntheticCredential123456789 }',
      ),
    );
    const { io, err } = captureIo();
    await expect(
      runCommand(
        { workflow: path, input: ['n=invalid'], allowMcpStdio: [] },
        deps(io, globalOptions()),
      ),
    ).rejects.toMatchObject({ code: 'invalid_invocation' });
    expect(err()).toBe('');
  });

  it('runs a workflow to completion and exits 0, rendering the lifecycle (plain)', async () => {
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    const { io, out } = captureIo();
    const global = globalOptions();
    const code = await runCommand(
      { workflow: path, input: ['n=3'], allowMcpStdio: [] },
      deps(io, global),
    );
    expect(code).toBe(EXIT_CODES.success);
    expect(out()).toContain('started');
    expect(out()).toContain('run completed');
  });

  it('wires the media host + catalog resolveMediaSurface + the media ports when durable history is open (2.S)', async () => {
    const client = createClient(':memory:');
    runMigrations(client.db);
    const dbDeps = { uuid: () => randomUUID(), now: () => Date.now() };
    const providerId = createProviderStore(client.db, dbDeps).upsert({
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
    }).id;
    createModelCatalogStore(client.db, dbDeps).upsert({
      providerId,
      modelId: 'gpt-image-1',
      displayName: 'GPT Image 1',
      contextWindowTokens: 4096,
      maxOutputTokens: 4096,
      mediaSurface: 'generative',
    });
    let captured: BuildEngineOptions | undefined;
    const { io } = captureIo();
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    try {
      const code = await runCommand(
        { workflow: path, input: ['n=3'], allowMcpStdio: [] },
        deps(io, globalOptions(), {
          // Durable history open ⇒ run.ts wires the media host + the catalog reader over this same db.
          openRunStore: historyOpenRunStore(client.db),
          // Capture what run.ts assembled, then run a real in-memory engine so the HAPPY workflow completes.
          buildEngine: (opts) => {
            captured = opts;
            return buildEngine({
              host: createInMemoryHost(),
              // MCP tools are tier 3, so a fixture that dispatches one must journal it (ADR-0080); the unwired
              // port correctly refuses, which would test the refusal rather than the routing under test.
              effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
            });
          },
        }),
      );
      expect(code).toBe(EXIT_CODES.success);
      // The media host carries all three ports (CAS + retention + save_to), backed by the run-path roots + db.
      expect(captured?.host?.mediaStore).toBeDefined();
      expect(captured?.host?.mediaReferences).toBeDefined();
      expect(captured?.host?.mediaWrite).toBeDefined();
      // resolveMediaSurface is the catalog projection over the SAME db: the seeded generative model routes;
      // an unknown one is undefined (the host then defaults to the safe inline 'chat').
      expect(captured?.resolveMediaSurface?.('gpt-image-1')).toBe('generative');
      expect(captured?.resolveMediaSurface?.('unknown-model')).toBeUndefined();
      // With no project config, the call-site OMITS mediaCostEstimate (the exactOptionalPropertyTypes spread
      // arm — never `{ mediaCostEstimate: undefined }`).
      expect('mediaCostEstimate' in (captured ?? {})).toBe(false);
      // The save_to scope root is the run's cwd: run.ts forwards `deps.global.cwd` into the helper, so a write
      // through the wired port lands under <cwd>/.relavium/runs (proves the cwd plumbing + the root value, not
      // just that the port is defined).
      const mediaWrite = captured?.host?.mediaWrite;
      if (mediaWrite === undefined) {
        throw new Error('expected run.ts to wire mediaWrite when durable history is open');
      }
      await mediaWrite('out.bin', new Uint8Array([7]));
      expect(existsSync(join(root, '.relavium', 'runs', 'out.bin'))).toBe(true);
    } finally {
      client.sqlite.close();
    }
  });

  it('threads [defaults].media_cost_estimate from config into the engine options (the populated arm)', async () => {
    // A project config under the run cwd sets the per-modality estimate; run.ts must forward it to the builder.
    mkdirSync(join(root, '.relavium'), { recursive: true });
    writeFileSync(
      join(root, '.relavium', 'project.toml'),
      '[defaults]\nmax_tokens_estimate = 17\n[defaults.media_cost_estimate]\nimage = 5\naudio = 9\n',
    );
    const client = createClient(':memory:');
    runMigrations(client.db);
    let captured: BuildEngineOptions | undefined;
    const { io } = captureIo();
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    try {
      const code = await runCommand(
        { workflow: path, input: ['n=3'], allowMcpStdio: [] },
        deps(io, globalOptions(), {
          openRunStore: historyOpenRunStore(client.db),
          buildEngine: (opts) => {
            captured = opts;
            return buildEngine({
              host: createInMemoryHost(),
              // MCP tools are tier 3, so a fixture that dispatches one must journal it (ADR-0080); the unwired
              // port correctly refuses, which would test the refusal rather than the routing under test.
              effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
            });
          },
        }),
      );
      expect(code).toBe(EXIT_CODES.success);
      expect(captured?.mediaCostEstimate).toEqual({ image: 5, audio: 9 });
      expect(captured?.maxTokensEstimate).toBe(17);
    } finally {
      client.sqlite.close();
    }
  });

  it('runs the host media GC at run-end with the durable db + CAS root + run id (2.S/D-GC)', async () => {
    const client = createClient(':memory:');
    runMigrations(client.db);
    const { io } = captureIo();
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    let swept: { db: unknown; casRoot: string; currentRunId: string; graceMs?: number } | undefined;
    try {
      const code = await runCommand(
        { workflow: path, input: ['n=3'], allowMcpStdio: [] },
        deps(io, globalOptions(), {
          openRunStore: historyOpenRunStore(client.db),
          sweepMedia: (args) => {
            swept = args;
            return Promise.resolve(undefined);
          },
        }),
      );
      expect(code).toBe(EXIT_CODES.success);
      // The GC ran once at the terminal, over the SAME durable connection + the global CAS root, for this run.
      expect(swept?.db).toBe(client.db);
      expect(swept?.casRoot.endsWith(join('.relavium', 'media'))).toBe(true);
      expect(typeof swept?.currentRunId).toBe('string');
      expect(swept?.currentRunId).not.toBe('');
      expect(swept?.graceMs).toBeUndefined(); // no [defaults].media_gc_grace_days ⇒ the GC's built-in 7-day default
    } finally {
      client.sqlite.close();
    }
  });

  it('threads [defaults].media_gc_grace_days into the run-end GC graceMs (DAYS → ms)', async () => {
    const client = createClient(':memory:');
    runMigrations(client.db);
    mkdirSync(join(root, '.relavium'), { recursive: true });
    writeFileSync(join(root, '.relavium', 'project.toml'), '[defaults]\nmedia_gc_grace_days = 3\n');
    const { io } = captureIo();
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    let swept: { graceMs?: number } | undefined;
    try {
      const code = await runCommand(
        { workflow: path, input: ['n=3'], allowMcpStdio: [] },
        deps(io, globalOptions(), {
          openRunStore: historyOpenRunStore(client.db),
          sweepMedia: (args) => {
            swept = args;
            return Promise.resolve(undefined);
          },
        }),
      );
      expect(code).toBe(EXIT_CODES.success);
      // The configured grace (3 days) is resolved DAYS → ms and threaded into the GC — the chain
      // project.toml → resolveConfig → run.ts → sweepMediaAtTerminal → graceMs arg.
      expect(swept?.graceMs).toBe(3 * 24 * 60 * 60 * 1000);
    } finally {
      client.sqlite.close();
    }
  });

  it('passes the run cwd (the project root) as the third arg to openRunStore (2.S save_to resume)', async () => {
    const { io } = captureIo();
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    const client = createClient(':memory:');
    runMigrations(client.db);
    const args: Array<readonly unknown[]> = [];
    const capturing: NonNullable<RunCommandDeps['openRunStore']> = (...passed) => {
      args.push(passed);
      return historyOpenRunStore(client.db)(...passed);
    };
    try {
      const code = await runCommand(
        { workflow: path, input: ['n=3'], allowMcpStdio: [] },
        deps(io, globalOptions(), { openRunStore: capturing }),
      );
      expect(code).toBe(EXIT_CODES.success);
      expect(args).toHaveLength(1);
      // arg[2] = projectRoot, persisted to runs.project_root: the canonical spelling of deps.global.cwd (MVP-11 unit 7, round 2).
      expect(args[0]?.[2]).toBe(realpathSync.native(root));
    } finally {
      client.sqlite.close();
    }
  });

  it('skips the host media GC when durable history is closed (no references db to GC over)', async () => {
    const { io } = captureIo();
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    let swept = false;
    const code = await runCommand(
      { workflow: path, input: ['n=3'], allowMcpStdio: [] },
      deps(io, globalOptions(), {
        sweepMedia: () => {
          swept = true;
          return Promise.resolve(undefined);
        },
      }),
    );
    expect(code).toBe(EXIT_CODES.success);
    expect(swept).toBe(false); // no openRunStore ⇒ no media wiring ⇒ the GC never runs
  });

  it('skips the host media GC on a non-terminal (paused) outcome — a resumable run keeps its media (2.S/D-GC)', async () => {
    const client = createClient(':memory:');
    runMigrations(client.db);
    const { io } = captureIo();
    const path = writeWorkflow('gated.relavium.yaml', GATED);
    let swept = false;
    try {
      const code = await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        deps(io, globalOptions(), {
          openRunStore: historyOpenRunStore(client.db),
          sweepMedia: () => {
            swept = true;
            return Promise.resolve(undefined);
          },
        }),
      );
      expect(code).toBe(EXIT_CODES.gatePaused); // exit 3 — the run paused at the human gate
    } finally {
      client.sqlite.close();
    }
    expect(swept).toBe(false); // the GC must NOT run while the run is merely paused (its media survives the resume)
  });

  it('swallows a throwing media GC at run-end — a GC fault never fails the run (2.S/D-GC, best-effort)', async () => {
    const client = createClient(':memory:');
    runMigrations(client.db);
    const { io } = captureIo();
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    try {
      const code = await runCommand(
        { workflow: path, input: ['n=3'], allowMcpStdio: [] },
        deps(io, globalOptions(), {
          openRunStore: historyOpenRunStore(client.db),
          sweepMedia: () => Promise.reject(new Error('gc boom')),
        }),
      );
      expect(code).toBe(EXIT_CODES.success); // the run completed; the GC rejection was swallowed at the call site
    } finally {
      client.sqlite.close();
    }
  });

  it('rejects an agent node whose output_modalities exceed the catalog model at LOAD — exit 2, engine never built (D15)', async () => {
    const client = createClient(':memory:');
    runMigrations(client.db);
    const dbDeps = { uuid: () => randomUUID(), now: () => Date.now() };
    const providerId = createProviderStore(client.db, dbDeps).upsert({
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
    }).id;
    createModelCatalogStore(client.db, dbDeps).upsert({
      providerId,
      modelId: 'chat-text',
      displayName: 'Chat Text',
      contextWindowTokens: 4096,
      maxOutputTokens: 4096,
      mediaSurface: 'chat',
      capabilities: CHAT_TEXT_CAPABILITY_FLAGS,
    });
    const { io } = captureIo();
    const path = writeWorkflow('incapable.relavium.yaml', INCAPABLE_WF);
    let caught: unknown;
    try {
      await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        deps(io, globalOptions(), {
          // Key present ⇒ the pre-flight passes; the D15 load-check is what must reject the run.
          providers: createProviderResolver({ RELAVIUM_OPENAI_API_KEY: 'sk-test' }),
          openRunStore: historyOpenRunStore(client.db),
          // The load-check runs BEFORE the engine builds — a regression that skipped it would trip this.
          buildEngine: () => {
            throw new Error('the engine must not build — the D15 load-check rejects first');
          },
        }),
      );
    } catch (err) {
      caught = err;
    } finally {
      client.sqlite.close();
    }
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) {
      expect(caught.code).toBe('invalid_invocation');
      expect(caught.message).toContain(
        'node `a`.output_modalities: the model does not support the output-modality combination [text, image]',
      );
      expect(caught.message).not.toContain('chat-text'); // the field and fixed reason, never unbound model text
    }
  });

  it('rejects a generative-surface model with a malformed output_modalities at LOAD — exit 2 (D15 generative branch)', async () => {
    const client = createClient(':memory:');
    runMigrations(client.db);
    const dbDeps = { uuid: () => randomUUID(), now: () => Date.now() };
    const providerId = createProviderStore(client.db, dbDeps).upsert({
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
    }).id;
    // A generative catalog row: the projection reads media.surface='generative' from THIS capabilities blob, so
    // the load-check takes the generative branch (exactly one media modality, no text) and rejects [text, image].
    createModelCatalogStore(client.db, dbDeps).upsert({
      providerId,
      modelId: 'gen-image',
      displayName: 'Gen Image',
      contextWindowTokens: 4096,
      maxOutputTokens: 4096,
      mediaSurface: 'generative',
      capabilities: GENERATIVE_IMAGE_CAPABILITY_FLAGS,
    });
    const { io } = captureIo();
    const path = writeWorkflow('gen-reject.relavium.yaml', GENERATIVE_REJECT_WF);
    let caught: unknown;
    try {
      await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        deps(io, globalOptions(), {
          providers: createProviderResolver({ RELAVIUM_OPENAI_API_KEY: 'sk-test' }),
          openRunStore: historyOpenRunStore(client.db),
          buildEngine: () => {
            throw new Error('the engine must not build — the generative load-check rejects first');
          },
        }),
      );
    } catch (err) {
      caught = err;
    } finally {
      client.sqlite.close();
    }
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) {
      expect(caught.code).toBe('invalid_invocation');
      expect(caught.message).toContain('generative'); // distinguishes the generative branch from chat-membership
      // ...and pins the field-named, modality-listing contract (validate-catalog's WorkflowValidationError), not
      // just the branch keyword — a message that dropped the node field/modality detail would fail here.
      expect(caught.message).toContain('output_modalities');
      expect(caught.message).toContain('image');
    }
  });

  it('DEFERS (does not reject) a node whose model is absent from the catalog — the engine still builds (D15)', async () => {
    const client = createClient(':memory:');
    runMigrations(client.db);
    const { io } = captureIo();
    const path = writeWorkflow('absent.relavium.yaml', ABSENT_MODEL_WF);
    let built = false;
    let caught: unknown;
    try {
      await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        deps(io, globalOptions(), {
          providers: createProviderResolver({ RELAVIUM_OPENAI_API_KEY: 'sk-test' }),
          openRunStore: historyOpenRunStore(client.db), // catalog open, but `not-in-catalog` is unseeded
          // Halt right after the load-check so we observe the defer without running the agent over the network.
          buildEngine: () => {
            built = true;
            throw new Error('halt after the load-check deferred');
          },
        }),
      );
    } catch (err) {
      caught = err;
    } finally {
      client.sqlite.close();
    }
    expect(built).toBe(true); // the load-check reached buildEngine — it DEFERRED the unresolvable model
    expect(isCliError(caught)).toBe(false); // ...and did NOT reject with an invocation fault
  });

  it('skips the load-check entirely when durable history is closed (no catalog to check against)', async () => {
    // No `openRunStore` ⇒ `opened` is undefined ⇒ the whole media-wiring + load-check block is skipped. Even the
    // would-be-incapable INCAPABLE_WF then builds the engine (there is no catalog), pinning the guard boundary.
    const { io } = captureIo();
    const path = writeWorkflow('incapable.relavium.yaml', INCAPABLE_WF);
    let built = false;
    let caught: unknown;
    try {
      await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        deps(io, globalOptions(), {
          providers: createProviderResolver({ RELAVIUM_OPENAI_API_KEY: 'sk-test' }),
          buildEngine: () => {
            built = true;
            throw new Error('halt after the skipped load-check');
          },
        }),
      );
    } catch (err) {
      caught = err;
    }
    expect(built).toBe(true); // no durable history ⇒ no catalog ⇒ the load-check never runs, never over-rejects
    expect(isCliError(caught)).toBe(false);
  });

  it('awaits the renderer finalize() once after the run loop (the TUI teardown wire)', async () => {
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    const { io } = captureIo();
    let finalizeCalls = 0;
    const renderer: RunRenderer = {
      onEvent: () => {},
      finalize: () => {
        finalizeCalls += 1;
      },
    };
    const code = await runCommand(
      { workflow: path, input: ['n=3'], allowMcpStdio: [] },
      deps(io, globalOptions(), { selectRenderer: () => renderer }),
    );
    expect(code).toBe(EXIT_CODES.success);
    expect(finalizeCalls).toBe(1);
  });

  it('classifies an unexpected finalize() failure as infrastructure without leaking its cause', async () => {
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    const { io, err } = captureIo();
    const renderer: RunRenderer = {
      onEvent: () => {},
      finalize: () => Promise.reject(new Error('unmount blew up')),
    };
    const pending = runCommand(
      { workflow: path, input: ['n=3'], allowMcpStdio: [] },
      deps(io, globalOptions(), { selectRenderer: () => renderer }),
    );
    await expect(pending).rejects.toThrow('unmount blew up');
    const failure = await pending.catch((cause: unknown) => toUserFacing(cause));
    expect(failure).toMatchObject({ code: 'cli_internal', exitCode: 9 });
    expect(err()).toContain('The run view could not write its final summary after cleanup.');
    expect(err()).not.toContain('unmount blew up');
  });

  it('renders --json stdout as a schema-valid RunEvent NDJSON stream in sequenceNumber order, ending in run:completed', async () => {
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    const { io, out } = captureIo();
    const global = globalOptions({ json: true });
    const code = await runCommand(
      { workflow: path, input: ['n=3'], allowMcpStdio: [] },
      deps(io, global),
    );
    expect(code).toBe(EXIT_CODES.success);

    // Every stdout line is EXACTLY one RunEvent (the 2.F/ADR-0049 acceptance bar). Round-trip
    // equality (parse === raw) — not just parse-success — proves no non-JSON bytes AND no extra
    // fields, since RunEventSchema is non-strict and would otherwise silently strip a stray key.
    const events = out()
      .trimEnd()
      .split('\n')
      .map((line) => {
        const raw: unknown = JSON.parse(line);
        const event = RunEventSchema.parse(raw);
        expect(event).toEqual(raw); // round-trip equality: each line is EXACTLY a RunEvent (no stray field)
        return event;
      });
    expect(events[0]?.type).toBe('run:started');
    expect(events.at(-1)?.type).toBe('run:completed'); // the terminal run:completed is the result line
    // sequenceNumber is monotonically non-decreasing across the stream.
    const seqs = events.map((e) => e.sequenceNumber);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  it('keeps TTY --json native-free through terminal retirement, with no cursor bytes or job-control listeners', async () => {
    const path = writeWorkflow('happy-json-tty.relavium.yaml', HAPPY);
    const captured = captureIo();
    const invocation = createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() });
    const continued = process.listeners('SIGCONT');
    const acknowledge = vi.fn((text: string) => captured.io.writeOutAcknowledged(text));
    const code = await runCommand(
      { workflow: path, input: ['n=3'], allowMcpStdio: [] },
      {
        ...deps(
          {
            ...captured.io,
            stdoutIsTty: true,
            stdinIsTty: true,
            writeOutAcknowledged: acknowledge,
          },
          globalOptions({ json: true }),
        ),
        invocation,
      },
    );
    expect(code).toBe(0);
    expect(captured.out(), 'WORKFLOW_TTY_JSON_BYTES').not.toContain('\u001b');
    const events = captured
      .out()
      .trimEnd()
      .split('\n')
      .map((line) => {
        const raw: unknown = JSON.parse(line);
        expect(RunEventSchema.parse(raw)).toEqual(raw);
        return RunEventSchema.parse(raw);
      });
    expect(events[0]?.type).toBe('run:started');
    expect(events.at(-1)?.type).toBe('run:completed');
    expect(captured.out()).not.toContain('\u001b');
    expect(acknowledge).not.toHaveBeenCalled();
    expect(process.listeners('SIGCONT')).toEqual(continued);
    expect(invocation.registry.activeOwners).toBe(0);
  });

  it('keeps stdout a pure NDJSON stream ending in run:failed (the failure stays a RunEvent, not a stderr fault)', async () => {
    const path = writeWorkflow('fail.relavium.yaml', FAILING);
    const { io, out, err } = captureIo();
    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      deps(io, globalOptions({ json: true })),
    );
    expect(code).toBe(EXIT_CODES.workflowFailed);
    const events = out()
      .trimEnd()
      .split('\n')
      .map((line) => {
        const raw: unknown = JSON.parse(line);
        const event = RunEventSchema.parse(raw);
        expect(event).toEqual(raw); // round-trip equality: each line is EXACTLY a RunEvent (no stray field)
        return event;
      });
    expect(events.at(-1)?.type).toBe('run:failed'); // a run failure is a RunEvent on stdout...
    expect(err()).toBe(''); // ...NOT a {type:error} fault envelope on stderr (that's for CLI faults only)
  });

  it('maps a failed run to exit 1', async () => {
    const path = writeWorkflow('fail.relavium.yaml', FAILING);
    const { io, out } = captureIo();
    const global = globalOptions();
    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      deps(io, global),
    );
    expect(code).toBe(EXIT_CODES.workflowFailed);
    expect(out()).toContain('run failed');
  });

  it('rejects an unknown input before building the engine (exit 2, engine never built)', async () => {
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    const { io } = captureIo();
    const global = globalOptions();
    let engineBuilt = false;
    let caught: unknown;
    try {
      await runCommand(
        { workflow: path, input: ['bogus=1'], allowMcpStdio: [] },
        deps(io, global, {
          buildEngine: () => {
            engineBuilt = true;
            return buildEngine({
              host: createInMemoryHost(),
              // MCP tools are tier 3, so a fixture that dispatches one must journal it (ADR-0080); the unwired
              // port correctly refuses, which would test the refusal rather than the routing under test.
              effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
            });
          },
        }),
      );
    } catch (err) {
      caught = err;
    }
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) expect(caught.code).toBe('invalid_invocation');
    expect(engineBuilt).toBe(false);
  });

  it('throws a clean exit-2 error when the workflow is not found', async () => {
    const { io } = captureIo();
    const global = globalOptions();
    let caught: unknown;
    try {
      await runCommand(
        { workflow: join(root, 'missing.relavium.yaml'), input: [], allowMcpStdio: [] },
        deps(io, global),
      );
    } catch (err) {
      caught = err;
    }
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) expect(caught.code).toBe('invalid_invocation');
  });

  it('throws a clean exit-2 error on malformed workflow YAML', async () => {
    const path = writeWorkflow('bad.relavium.yaml', 'schema_version: "1.0"\nworkflow: : :\n');
    const { io } = captureIo();
    const global = globalOptions();
    let caught: unknown;
    try {
      await runCommand({ workflow: path, input: [], allowMcpStdio: [] }, deps(io, global));
    } catch (err) {
      caught = err;
    }
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) expect(caught.code).toBe('invalid_invocation');
  });

  it('leaves a gate pending on a cursorless terminal even with colour forced', async () => {
    const path = writeWorkflow('gated.relavium.yaml', GATED);
    const { io, out } = captureIo({ TERM: 'dumb' });
    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      deps({ ...io, stdoutIsTty: true, stdinIsTty: true }, globalOptions({ color: true })),
    );
    expect(code).toBe(EXIT_CODES.gatePaused);
    expect(out()).toContain('paused at gate');
    expect(out()).not.toContain('\x1b');
  });

  it('shares the configured inline display across the run renderer and gate', async () => {
    const path = writeWorkflow('gated.relavium.yaml', GATED);
    const { io } = captureIo({ TERM: 'xterm', LC_ALL: 'C', COLORTERM: 'truecolor' });
    const configPath = join(home, 'explicit.toml');
    writeFileSync(
      configPath,
      '[preferences]\nterminal_palette_v1 = "pastel-light"\nreduce_motion = true\n',
    );
    const seen: GlobalOptions[] = [];
    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      deps(
        { ...io, stdoutIsTty: true, stdinIsTty: true },
        globalOptions({ color: true, configPath }),
        {
          selectRenderer: (_, global) => {
            seen.push(global);
            return { onEvent: () => {} };
          },
          selectGatePrompter: (_, global) => {
            seen.push(global);
            return undefined;
          },
        },
      ),
    );
    expect(code).toBe(EXIT_CODES.gatePaused);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
    expect(seen[0]?.display?.snapshot()).toEqual({
      mode: 'inline',
      mouse: false,
      copyOnSelect: false,
      plainGlyphs: true,
      palette: 'pastel-light',
      reduceMotion: true,
    });
  });

  it('pauses at a human_gate node and exits 3 (gate-paused)', async () => {
    const path = writeWorkflow('gated.relavium.yaml', GATED);
    const { io, out } = captureIo();
    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      deps(io, globalOptions()),
    );
    expect(code).toBe(EXIT_CODES.gatePaused);
    // The rendered gateId is the engine-generated id (not the node id); assert the gate type instead.
    expect(out()).toContain('paused at gate');
    expect(out()).toContain('(approval)');
  });

  it('threads an interactive gate prompter through to driveRun: an approved inline gate completes (exit 0)', async () => {
    // When a prompter is present (the interactive TTY path), `run` resolves the gate INLINE rather than
    // exiting 3 — proving run.ts wires selectGatePrompter into the shared driveRun core (2.G).
    const path = writeWorkflow('gated.relavium.yaml', GATED);
    const { io } = captureIo();
    const prompter: GatePrompter = {
      prompt: () => Promise.resolve({ decision: 'approved', decidedBy: 'cli' }),
    };
    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      deps(io, globalOptions(), { selectGatePrompter: () => prompter }),
    );
    expect(code).toBe(EXIT_CODES.success); // the inline prompt resolved the gate; the run continued to completion
  });

  it('forwards SIGINT as a cooperative cancel → run:cancelled → exit 1, leaking no SIGINT listener', async () => {
    const path = writeWorkflow('stall.relavium.yaml', STALL);
    const { io, out } = captureIo();
    const before = process.listeners('SIGINT');
    const { buildEngine: buildStalling, reachedSlow } = makeStallingCancelEngine();

    const pending = runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      deps(io, globalOptions(), { buildEngine: buildStalling }),
    );

    await reachedSlow; // the run is parked at `slow`; run.ts's SIGINT handler is registered
    // Identify run.ts's handler by set-delta (not `.at(-1)`), so the test is robust to any other
    // SIGINT listener the runner/host might register before or after it.
    const added = process.listeners('SIGINT').filter((listener) => !before.includes(listener));
    expect(added).toHaveLength(1);
    const onSigint = added[0];
    if (typeof onSigint !== 'function') {
      throw new TypeError('expected run.ts to register a SIGINT handler');
    }
    onSigint('SIGINT'); // === handle.cancel(); the loop is parked at `slow`, so this lands pre-terminal

    const code = await pending;
    expect(code).toBe(EXIT_CODES.workflowFailed); // run:cancelled → default branch → 1
    expect(out()).toContain('cancelled');
    // Direct invocation does not auto-remove a `once` listener (only emit() does), so the finally's
    // removeListener is what returns the count to baseline.
    expect(process.listeners('SIGINT')).toHaveLength(before.length);
  }, 15_000); // generous ceiling: the coordination is deterministic, but a cold/starved CI worker is slow

  it('routes a SECOND SIGINT through shared finite exit 130 while the first cooperative cancel still drains', async () => {
    const path = writeWorkflow('stall.relavium.yaml', STALL);
    const { io } = captureIo();
    const before = process.listeners('SIGINT');
    const exit = vi.fn();
    const invocation = createCliInvocation({ exit, setExitCode: vi.fn() });
    const { buildEngine: buildStalling, reachedSlow } = makeStallingCancelEngine();
    const pending = runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      deps(io, globalOptions(), { buildEngine: buildStalling, invocation }),
    );
    await reachedSlow;
    const onSigint = process
      .listeners('SIGINT')
      .filter((listener) => !before.includes(listener))[0];
    if (typeof onSigint !== 'function')
      throw new TypeError('expected a workflow SIGINT subscription');
    onSigint('SIGINT');
    expect(exit).not.toHaveBeenCalled();
    onSigint('SIGINT');
    expect(await invocation.finiteExit.exited).toBe(130);
    expect(exit).toHaveBeenCalledExactlyOnceWith(130);
    // The injected physical exit returns; it does not manufacture a cleanup ACK.
    expect(await pending).toBe(EXIT_CODES.workflowFailed);
    expect(invocation.registry.activeOwners).toBe(0);
    expect(process.listeners('SIGINT')).toHaveLength(before.length);
  }, 15_000);

  it('cancels the still-live engine and propagates when renderer construction throws (abnormal unwind)', async () => {
    const path = writeWorkflow('stall.relavium.yaml', STALL);
    const { io } = captureIo();
    const before = process.listeners('SIGINT');
    const { buildEngine: buildStalling } = makeStallingCancelEngine();
    // selectRenderer throws AFTER engine.start(): the finally must cancel the still-live engine (outcome
    // undefined → handle.cancel()) and remove the SIGINT listener, then the error propagates.
    await expect(
      runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        deps(io, globalOptions(), {
          buildEngine: buildStalling,
          selectRenderer: (_io, _global, creation) => {
            creation?.acknowledgeNoAcquisition();
            throw new Error('render boom');
          },
        }),
      ),
    ).rejects.toThrow('render boom');
    expect(process.listeners('SIGINT')).toHaveLength(before.length); // listener removed in the finally
  }, 15_000);

  it('keeps stdout a pure NDJSON stream ending in run:cancelled under --json', async () => {
    const path = writeWorkflow('stall.relavium.yaml', STALL);
    const { io, out, err } = captureIo();
    const before = process.listeners('SIGINT');
    const { buildEngine: buildStalling, reachedSlow } = makeStallingCancelEngine();

    const pending = runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      deps(io, globalOptions({ json: true }), { buildEngine: buildStalling }),
    );

    await reachedSlow;
    const onSigint = process
      .listeners('SIGINT')
      .filter((listener) => !before.includes(listener))[0];
    if (typeof onSigint !== 'function') {
      throw new TypeError('expected run.ts to register a SIGINT handler');
    }
    onSigint('SIGINT');

    const code = await pending;
    expect(code).toBe(EXIT_CODES.workflowFailed); // run:cancelled → exit 1
    const events = out()
      .trimEnd()
      .split('\n')
      .map((line) => {
        const raw: unknown = JSON.parse(line);
        const event = RunEventSchema.parse(raw);
        expect(event).toEqual(raw); // round-trip equality: each line is EXACTLY a RunEvent (no stray field)
        return event;
      });
    expect(events.at(-1)?.type).toBe('run:cancelled'); // the cancelled terminal stays a RunEvent on stdout
    expect(err()).toBe(''); // ...not a {type:error} fault envelope on stderr
  }, 15_000);

  it('does not leak SIGINT listeners across many sequential runs (2.K harness hygiene)', async () => {
    const path = writeWorkflow('happy.relavium.yaml', HAPPY);
    const baseline = process.listeners('SIGINT').length;
    for (let i = 0; i < 25; i += 1) {
      const { io } = captureIo();
      await runCommand(
        { workflow: path, input: ['n=1'], allowMcpStdio: [] },
        deps(io, globalOptions()),
      );
    }
    expect(process.listeners('SIGINT')).toHaveLength(baseline);
  });

  it('rejects a missing provider key for an inline agent before building the engine (exit 2)', async () => {
    const path = writeWorkflow('agent.relavium.yaml', AGENT_WF);
    const { io } = captureIo(); // io.env = {} → no RELAVIUM_ANTHROPIC_API_KEY
    let engineBuilt = false;
    let caught: unknown;
    try {
      await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        {
          io,
          global: globalOptions(),
          // The resolver reads io.env ({}), so anthropic's key is absent; the engine must never build.
          providers: createProviderResolver(io.env),
          buildEngine: () => {
            engineBuilt = true;
            return buildEngine({
              host: createInMemoryHost(),
              // MCP tools are tier 3, so a fixture that dispatches one must journal it (ADR-0080); the unwired
              // port correctly refuses, which would test the refusal rather than the routing under test.
              effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
            });
          },
        },
      );
    } catch (err) {
      caught = err;
    }
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) {
      expect(caught.code).toBe('invalid_invocation');
      expect(caught.message).toContain('RELAVIUM_ANTHROPIC_API_KEY');
    }
    expect(engineBuilt).toBe(false);
  });

  it('refuses a grant the run path cannot serve before any key is read or the engine built (2.6.A)', async () => {
    for (const tool of ['web_search', 'http_request', 'read_clipboard', 'notify']) {
      const path = writeWorkflow(
        `agent-${tool}.relavium.yaml`,
        AGENT_WF.replace('id: cli-run-agent', 'id: cli-run-agent-search').replace(
          'system_prompt: inspect }',
          `system_prompt: inspect, tools: ['read_file', '${tool}'] }`,
        ),
      );
      const { io } = captureIo();
      let keysRead = 0;
      let engineBuilt = false;
      let caught: unknown;
      try {
        await runCommand(
          { workflow: path, input: [], allowMcpStdio: [] },
          {
            io,
            global: globalOptions(),
            resolveKeys: () => {
              keysRead += 1;
              return {
                providers: createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'present' }),
                mcpSecretResolver: vi.fn(() => 'unused'),
              };
            },
            buildEngine: () => {
              engineBuilt = true;
              return Promise.reject(new Error('the engine must not be built'));
            },
          },
        );
      } catch (err) {
        caught = err;
      }
      expect(isCliError(caught)).toBe(true);
      if (isCliError(caught)) {
        expect(caught.code).toBe('invalid_invocation');
        expect(caught.message).toContain('node `a`.tools');
        expect(caught.message).toContain(`${tool} needs a host capability`);
      }
      expect(keysRead).toBe(0);
      expect(engineBuilt).toBe(false);
    }
  });

  it('names the matching env var for a non-anthropic primary provider (gemini)', async () => {
    const path = writeWorkflow('agent-gemini.relavium.yaml', AGENT_WF_GEMINI);
    const { io } = captureIo(); // io.env = {} → no RELAVIUM_GEMINI_API_KEY
    let caught: unknown;
    try {
      await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        { io, global: globalOptions(), providers: createProviderResolver(io.env) },
      );
    } catch (err) {
      caught = err;
    }
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) expect(caught.message).toContain('RELAVIUM_GEMINI_API_KEY');
  });

  it('passes the pre-flight and builds the engine when the inline agent key IS present', async () => {
    const path = writeWorkflow('agent.relavium.yaml', AGENT_WF);
    const { io } = captureIo();
    let engineBuilt = false;
    // A stub executor completes every node (incl. the agent) so the run finishes without a real call;
    // the point is that a PRESENT key lets the pre-flight pass and the engine gets built (no false-fail).
    const completeAll: NodeExecutor = {
      execute: (ctx) => Promise.resolve({ kind: 'completed', output: ctx.vertex.id }),
    };
    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      {
        io,
        global: globalOptions(),
        // A non-empty value is all the pre-flight checks for (presence); kept deliberately un-key-like.
        providers: createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'present' }),
        buildEngine: () => {
          engineBuilt = true;
          return Promise.resolve(
            new WorkflowEngine({ host: createInMemoryHost(), executor: completeAll }),
          );
        },
      },
    );
    expect(engineBuilt).toBe(true); // the present key did NOT false-fail the pre-flight
    expect(code).toBe(EXIT_CODES.success);
  });

  /** The plan never builds in the two CR-64 tests below, so this executor is never reached. */
  const neverRuns: NodeExecutor = {
    execute: (): Promise<NodeOutcome> => Promise.resolve({ kind: 'completed', output: null }),
  };

  it('refuses a WIDENING node at load — exit 2, and the message names the node positionally (CR-64)', async () => {
    // The item's actual acceptance, on the only command that has it. Two things had to be true and neither
    // was: the check must reach `relavium run` (nothing in the CLI observed the new plan-build refusal —
    // deleting the `toolGrantsFinal` line left the whole suite green), and a graph fault must surface as an
    // AUTHORING error. Before the `toUserFacing` arm it printed "An unexpected internal error occurred."
    // with exit 1 — strictly worse than the mid-run failure it replaced, which at least named the node.
    const path = writeWorkflow(
      'widen.relavium.yaml',
      `schema_version: '1.0'
workflow:
  id: cli-run-widen
  agents:
    - id: scanner
      model: claude-sonnet-4-6
      provider: anthropic
      system_prompt: inspect
      tools: [read_file]
  nodes:
    - { id: start, type: input }
    - { id: a, type: agent, agent_ref: scanner, prompt_template: 'go', tools: [read_file, run_command] }
    - { id: out, type: output }
  edges:
    - { from: start, to: a }
    - { from: a, to: out }
`,
    );
    const { io } = captureIo();
    let caught: unknown;
    try {
      await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        {
          io,
          global: globalOptions(),
          providers: scriptedResolver([textTurn('never reached')]),
          // The plan never builds, so the executor is never reached — but one must be supplied.
          buildEngine: () =>
            Promise.resolve(
              new WorkflowEngine({ host: createInMemoryHost(), executor: neverRuns }),
            ),
        },
      );
    } catch (err) {
      caught = err;
    }
    const surfaced = toUserFacing(caught);
    expect(surfaced.exitCode).toBe(EXIT_CODES.invalidInvocation); // an authored fault, not a failed run
    expect(surfaced.code).toBe('invalid_invocation');
    expect(surfaced.message).toContain('`a`.tools[1]'); // the node and the POSITION
    expect(surfaced.message).not.toContain('run_command'); // never the authored value
  });

  it('checks an MCP-declaring agent too, because run CONNECTS before it builds the plan (toolGrantsFinal)', async () => {
    // The `toolGrantsFinal: true` in run.ts is only load-bearing HERE. An MCP-free agent is checked with or
    // without it, so the widening test above stays green when the line is deleted — which is exactly how a
    // review found the flag unobserved by the whole suite. An agent declaring `mcp_servers` is skipped at
    // plan build UNLESS the host asserts it connected and augmented first, which `relavium run` does.
    const path = writeWorkflow(
      'widen-mcp.relavium.yaml',
      MCP_WF.replace(
        "{ id: a, type: agent, agent_ref: scanner, prompt_template: 'go' }",
        "{ id: a, type: agent, agent_ref: scanner, prompt_template: 'go', tools: [read_file, never_granted] }",
      ),
    );
    const { io } = captureIo();
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: () => Promise.resolve({ content: [], isError: false }),
      close: () => Promise.resolve(),
    };
    let caught: unknown;
    try {
      await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        {
          io,
          global: globalOptions(),
          providers: scriptedResolver([textTurn('never reached')]),
          buildEngine: () =>
            Promise.resolve(
              new WorkflowEngine({ host: createInMemoryHost(), executor: neverRuns }),
            ),
          consentGate: PASS_CONSENT,
          startMcpClient: () =>
            realStartMcpClient([
              { id: 'fs', toolsAllowlist: ['read'], open: () => Promise.resolve(conn) },
            ]),
        },
      );
    } catch (err) {
      caught = err;
    }
    // `never_granted` is in neither the authored grant nor the server's discovered tools, so the augmented
    // grant is final AND still lacks it — refused at load rather than partway through the run.
    const surfaced = toUserFacing(caught);
    expect(surfaced.exitCode).toBe(EXIT_CODES.invalidInvocation);
    expect(surfaced.message).toContain('`a`.tools[1]');
  });

  it('a workflow agent declaring an inline stdio MCP server round-trips a tool call via run (2.R acceptance)', async () => {
    const path = writeWorkflow('mcp.relavium.yaml', MCP_WF);
    const { io, err } = captureIo();
    const calls: { name: string; args: unknown }[] = [];
    let closed = 0;
    const conn: McpConnection = {
      listTools: () =>
        Promise.resolve([
          { name: 'read', inputSchema: { type: 'object' } },
          { name: 'danger', inputSchema: { type: 'object' } }, // dropped by the allowlist below
        ]),
      callTool: (name, args) => {
        calls.push({ name, args });
        return Promise.resolve({ content: [{ type: 'text', text: 'fs result' }], isError: false });
      },
      close: () => {
        closed += 1;
        return Promise.resolve();
      },
    };
    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      {
        io,
        global: globalOptions(),
        // The agent turn calls the namespaced MCP tool, then replies — driven by the scripted provider.
        providers: scriptedResolver([toolUseTurn('c1', 'mcp_fs_read'), textTurn('done')]),
        // Forward the engine options (incl. the composed `mcp`) but pin the deterministic in-memory host.
        buildEngine: (opts) =>
          buildEngine({
            ...opts,
            host: createInMemoryHost(),
            // MCP tools are tier 3, so this fixture genuinely journals (ADR-0080). Spreading `opts` first
            // would carry the REAL journal built over a `history.db` this in-memory host does not share.
            effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
          }),
        // The REAL manager over a FAKE connection — no child spawns, but the real namespacing + routing run.
        consentGate: PASS_CONSENT,
        startMcpClient: () =>
          realStartMcpClient([
            { id: 'fs', toolsAllowlist: ['read'], open: () => Promise.resolve(conn) },
          ]),
      },
    );
    expect(code).toBe(EXIT_CODES.success);
    expect(calls).toEqual([{ name: 'read', args: {} }]); // the agent's MCP call routed to the connection
    expect(err()).toContain("MCP tool 'danger'"); // the allowlist-dropped tool surfaced on stderr
    expect(closed).toBe(1); // the connection was torn down at the run terminal
  });

  it('ARMS the MCP signal guard around the connect, and releases it on the normal path (ADR-0088 §1.3)', async () => {
    // **The binding a review proved absent.** A clean revert of `guardMcpTeardown` from this command left all
    // 2534 CLI tests green: the guard's own suite exercises the helper in isolation, so nothing required a
    // surface to call it — which is the "a field can be wired and still dead" failure exactly.
    //
    // The observation point is the injected `startMcpClient`, because it runs INSIDE the window the guard is
    // supposed to cover. That is the point of §1.3's ordering: the SDK spawns children inside the connect, so
    // arming afterwards leaves the longest child-holding window — a cold `npx`, up to 120 s — unguarded.
    const path = writeWorkflow('mcp-guard.relavium.yaml', MCP_WF);
    const { io } = captureIo();
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: () =>
        Promise.resolve({ content: [{ type: 'text', text: 'fs result' }], isError: false }),
      close: () => Promise.resolve(),
    };
    const baselineSigint = process.listenerCount('SIGINT');
    const baselineExit = process.listenerCount('exit');
    let sigintDuringConnect = -1;
    let exitDuringConnect = -1;

    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      {
        io,
        global: globalOptions(),
        providers: scriptedResolver([toolUseTurn('c1', 'mcp_fs_read'), textTurn('done')]),
        buildEngine: (opts) =>
          buildEngine({
            ...opts,
            host: createInMemoryHost(),
            effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
          }),
        consentGate: PASS_CONSENT,
        startMcpClient: () => {
          // Sampled while the connect is in flight — the window that must be covered.
          sigintDuringConnect = process.listenerCount('SIGINT');
          exitDuringConnect = process.listenerCount('exit');
          return realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(conn) }]);
        },
      },
    );

    expect(code).toBe(EXIT_CODES.success);
    // The cooperative half is armed during the connect — the window the SDK spawns children in.
    expect(sigintDuringConnect).toBeGreaterThan(baselineSigint);
    // This injected connection owns no native PID/group. Do not fabricate an exit reaper.
    // Actual native creation/retirement is covered by the physical forwarding and installed controls.
    expect(exitDuringConnect).toBe(baselineExit);
    expect(process.listenerCount('SIGINT')).toBe(baselineSigint);
  });

  it('holds the guard THROUGH the MCP teardown, not merely up to it (ADR-0088 §1.3)', async () => {
    // **The window the ordering above does not cover, and it is the one the children are alive in.** The
    // guard was released FIRST in the command's `finally`, before `client.close()` was awaited — and that
    // close is where the SDK runs its ladder against a trapping child (`stdin.end()` → 2 s → SIGTERM → 2 s →
    // SIGKILL, ~4 s). A `SIGTERM` arriving in those seconds with no listener is default-handled: Node
    // terminates without running `process.on('exit')`, so the synchronous reaper never fires and the children
    // being torn down are orphaned at `ppid 1`. That is precisely the measured failure `guardMcpTeardown`
    // exists to close, left open in its own teardown path.
    //
    // The observation point is the connection's `close()`, which runs INSIDE `mcpRuntime.client.close()`.
    const path = writeWorkflow('mcp-guard-teardown.relavium.yaml', MCP_WF);
    const { io } = captureIo();
    const baselineSigint = process.listenerCount('SIGINT');
    const baselineExit = process.listenerCount('exit');
    let exitDuringClose = -1;
    let sigintDuringClose = -1;
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: () =>
        Promise.resolve({ content: [{ type: 'text', text: 'fs result' }], isError: false }),
      close: () => {
        exitDuringClose = process.listenerCount('exit');
        sigintDuringClose = process.listenerCount('SIGINT');
        return Promise.resolve();
      },
    };

    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      {
        io,
        global: globalOptions(),
        providers: scriptedResolver([toolUseTurn('c1', 'mcp_fs_read'), textTurn('done')]),
        buildEngine: (opts) =>
          buildEngine({
            ...opts,
            host: createInMemoryHost(),
            effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
          }),
        consentGate: PASS_CONSENT,
        startMcpClient: () => realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(conn) }]),
      },
    );

    expect(code).toBe(EXIT_CODES.success);
    // The cooperative half is still armed while the children are being reaped — the ordering this test is
    // about. The synchronous reaper is process-scoped (see the note in the test above).
    expect(sigintDuringClose).toBeGreaterThan(baselineSigint);
    expect(exitDuringClose).toBe(baselineExit); // No native process is created by this injected connection.
    // The single command signal subscription retires only after the actual teardown.
    expect(process.listenerCount('SIGINT')).toBe(baselineSigint);
  });

  it('freezes the AUGMENTED graph — the store is opened with the workflow that RUNS (ADR-0083 §5)', async () => {
    // `runs.workflow_definition_snapshot` is what a cross-process `relavium gate` rebuilds the run from, and
    // what ADR-0083 §5 verifies a resume against. The store used to be opened with the PRE-augmentation
    // workflow — before `connectWorkflowMcp` had even run — while the engine started on the augmented one.
    // On every workflow with `mcp_servers` the durable record of "the exact graph that ran" recorded a graph
    // that did not run, missing the MCP tool grants that ARE part of workflow identity.
    const path = writeWorkflow('mcp-snapshot.relavium.yaml', MCP_WF);
    const { io } = captureIo();
    const client = createClient(':memory:');
    runMigrations(client.db);
    const calls: string[] = [];
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: (name) => {
        calls.push(name);
        return Promise.resolve({ content: [{ type: 'text', text: 'fs result' }], isError: false });
      },
      close: () => Promise.resolve(),
    };
    const frozen: Parameters<NonNullable<RunCommandDeps['openRunStore']>>[0][] = [];
    try {
      const code = await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        {
          io,
          global: globalOptions(),
          // The agent CALLS the namespaced MCP tool, then replies — so the run itself proves the engine was
          // started on an augmented graph, independently of what the store was handed.
          providers: scriptedResolver([toolUseTurn('c1', 'mcp_fs_read'), textTurn('done')]),
          buildEngine: (opts) =>
            buildEngine({
              ...opts,
              host: createInMemoryHost(),
              effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
            }),
          consentGate: PASS_CONSENT,
          startMcpClient: () =>
            realStartMcpClient([
              { id: 'fs', toolsAllowlist: ['read'], open: () => Promise.resolve(conn) },
            ]),
          openRunStore: (workflow, home, cwd) => {
            frozen.push(workflow);
            return historyOpenRunStore(client.db)(workflow, home, cwd);
          },
        },
      );
      expect(code).toBe(EXIT_CODES.success);
      expect(calls).toEqual(['read']); // the ENGINE ran the augmented graph

      // …and the STORE was opened with the same one. `historyOpenRunStore` stringifies exactly this argument
      // into `definitionJson`, which `createRunHistoryStore` writes to the column on `run:started` (pinned in
      // `@relavium/db`'s own suite) — so naming the argument here names the durable content.
      expect(frozen).toHaveLength(1);
      // Asserted on the SERIALISED form, which is literally what `definitionJson` holds.
      expect(JSON.stringify(frozen[0])).toContain('mcp_fs_read');
      // …which can only have come from discovery: the authored file never mentions it.
      expect(MCP_WF).not.toContain('mcp_fs_read');
    } finally {
      client.sqlite.close();
    }
  });

  it('keeps owned storage open failure at 1 without promoting the private DB path', async () => {
    const dbPath = join(root, 'PRIVATE_CORRUPT_HISTORY.db');
    writeFileSync(dbPath, 'PRIVATE_CORRUPT_BYTES');
    const path = writeWorkflow('storage-fault.relavium.yaml', MCP_WF);
    const { io } = captureIo();
    let cause: unknown;
    try {
      createClient(dbPath);
    } catch (error) {
      cause = error;
    }
    expect(cause).toBeDefined();
    let closed = 0;
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: () => Promise.resolve({ content: [], isError: false }),
      close: () => {
        closed += 1;
        return Promise.resolve();
      },
    };
    let caught: unknown;
    try {
      await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        {
          io,
          global: globalOptions(),
          providers: scriptedResolver([textTurn('done')]),
          consentGate: PASS_CONSENT,
          startMcpClient: () =>
            realStartMcpClient([
              { id: 'fs', toolsAllowlist: ['read'], open: () => Promise.resolve(conn) },
            ]),
          openRunStore: () => {
            throw cause;
          },
        },
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'storage_unavailable', exitCode: 1, cause });
    expect(isCliError(caught) && caught.message).not.toContain('PRIVATE_');
    expect(closed).toBe(1);
  });

  it('an unowned history-db fault is infrastructure 9 and still tears the MCP children down', async () => {
    // An injected errno-shaped fault has no actual I/O provenance; it must still tear down
    // already-created MCP children while refusing to misreport a storage/invocation fault.
    const path = writeWorkflow('mcp-dbfault.relavium.yaml', MCP_WF);
    const { io } = captureIo();
    let closed = 0;
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: () => Promise.resolve({ content: [{ type: 'text', text: 'x' }], isError: false }),
      close: () => {
        closed += 1;
        return Promise.resolve();
      },
    };
    const control = invocationFixture();
    const removeSignals = vi.fn();
    const cause = Object.assign(new Error('PRIVATE_HISTORY_FAULT'), { code: 'EACCES' });
    let settled = false;
    void runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      {
        io,
        global: globalOptions(),
        invocation: control.invocation,
        subscribeSignals: () => removeSignals,
        providers: scriptedResolver([textTurn('done')]),
        consentGate: PASS_CONSENT,
        startMcpClient: () =>
          realStartMcpClient([
            { id: 'fs', toolsAllowlist: ['read'], open: () => Promise.resolve(conn) },
          ]),
        openRunStore: () => {
          throw cause;
        },
      },
    ).then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await vi.waitFor(() => expect(closed).toBe(1));
    expect(toUserFacing(cause)).toMatchObject({ code: 'cli_internal', exitCode: 9 });
    expect(toUserFacing(cause).message).not.toContain('PRIVATE_HISTORY_FAULT');
    expect(control.registry.observations.exitCode()).toBe(9);
    expect(control.registry.activeOwners, 'UNKNOWN_PARTIAL_RUN_OPEN_IS_NOT_RETIREMENT').toBe(1);
    expect(removeSignals).not.toHaveBeenCalled();
    expect(settled).toBe(false);
    control.advance(3_000);
    expect(await control.invocation.finiteExit.exited).toBe(9);
    expect(control.registry.activeOwners).toBe(1);
    expect(settled).toBe(false);
  });

  it('routes an MCP tool RESULT with isError:true through dispatch → engine as a RECOVERABLE error (run still completes)', async () => {
    // The result contract's recoverable-error arm, end-to-end through the real manager + engine: a server tool that
    // returns `{ isError: true }` is a tool-LEVEL (recoverable) error — the agent receives it and replies, the run
    // does NOT fail. (The engine's tool_result event reports transport success; the isError rides in the content.)
    const path = writeWorkflow('mcp-toolerror.relavium.yaml', MCP_WF);
    const { io } = captureIo();
    let calls = 0;
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: () => {
        calls += 1;
        return Promise.resolve({
          content: [{ type: 'text', text: 'the server tool failed internally' }],
          isError: true,
        });
      },
      close: () => Promise.resolve(),
    };
    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      {
        io,
        global: globalOptions(),
        providers: scriptedResolver([toolUseTurn('c1', 'mcp_fs_read'), textTurn('recovered')]),
        buildEngine: (opts) =>
          buildEngine({
            ...opts,
            host: createInMemoryHost(),
            // MCP tools are tier 3, so this fixture genuinely journals (ADR-0080). Spreading `opts` first
            // would carry the REAL journal built over a `history.db` this in-memory host does not share.
            effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
          }),
        consentGate: PASS_CONSENT,
        startMcpClient: () =>
          realStartMcpClient([
            { id: 'fs', toolsAllowlist: ['read'], open: () => Promise.resolve(conn) },
          ]),
      },
    );
    expect(code).toBe(EXIT_CODES.success); // the recoverable isError did NOT fail the run
    expect(calls).toBe(1); // the call routed to the connection and returned the isError result
  });

  it('a failed MCP connect is a clean fail-loud exit-2 CliError (cause stripped) before the engine is built', async () => {
    const path = writeWorkflow('mcp-connect-fail.relavium.yaml', MCP_WF);
    const { io } = captureIo();
    let engineBuilt = false;
    let caught: unknown;
    try {
      await runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        {
          io,
          global: globalOptions(),
          providers: scriptedResolver([textTurn('unused')]),
          buildEngine: () => {
            engineBuilt = true;
            return buildEngine({
              host: createInMemoryHost(),
              // MCP tools are tier 3, so a fixture that dispatches one must journal it (ADR-0080); the unwired
              // port correctly refuses, which would test the refusal rather than the routing under test.
              effectJournal: (correlation) => createInMemoryEffectJournal(correlation),
            });
          },
          // The connect fails — `connectWorkflowMcp` runs BEFORE the engine is built, so this fails loud first.
          consentGate: PASS_CONSENT,
          startMcpClient: () => Promise.reject(new McpError('spawn failed for "fs"')),
        },
      );
    } catch (err) {
      caught = err;
    }
    expect(isCliError(caught)).toBe(true);
    if (isCliError(caught)) {
      expect(caught.code).toBe('invalid_invocation'); // a clean exit-2 invocation fault
      expect(caught.message).toContain('spawn failed for "fs"'); // the secret-free MCP summary
      expect(caught.cause).toBeUndefined(); // the opaque MCP cause chain is never attached (narrowed — no cast)
    }
    expect(engineBuilt).toBe(false); // the connect failed before the engine was ever built (no leak)
  });

  it.each([
    { remaining: 0, queuedExpiry: false },
    { remaining: 1, queuedExpiry: false },
    { remaining: 1, queuedExpiry: true },
  ])(
    'run finalizer respects the original MCP budget ($remaining ms left, queued expiry=$queuedExpiry)',
    async ({ remaining, queuedExpiry }) => {
      const client = createClient(':memory:');
      runMigrations(client.db);
      const control = workflowFinalizerControl(remaining, client.sqlite, queuedExpiry);
      try {
        await control.verify(
          runCommand(
            {
              workflow: writeWorkflow('expiry.relavium.yaml', MCP_WF),
              input: [],
              allowMcpStdio: [],
            },
            deps(captureIo().io, globalOptions(), {
              ...control,
              providers: scriptedResolver([textTurn('unused')]),
              consentGate: PASS_CONSENT,
              openRunStore: (workflow) => ({
                ...historyOpenRunStore(client.db)(workflow, home, root),
                close: control.closeDatabase,
              }),
            }),
          ),
        );
      } finally {
        if (client.sqlite.open) client.sqlite.close(); // Test disposal does not acknowledge the pending owner.
      }
    },
  );

  it('tears the MCP connection down even when the engine fails AFTER a successful connect (run-terminal teardown)', async () => {
    const path = writeWorkflow('mcp-fail.relavium.yaml', MCP_WF);
    const control = invocationFixture();
    const { io } = captureIo();
    let closed = 0;
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: () => Promise.resolve({ content: [], isError: false }),
      close: () => {
        closed += 1;
        return Promise.resolve();
      },
    };
    await expect(
      runCommand(
        { workflow: path, input: [], allowMcpStdio: [] },
        {
          io,
          global: globalOptions(),
          providers: scriptedResolver([textTurn('unused')]),
          invocation: control.invocation,
          // The connect succeeds, then the engine build fails — the run-terminal finally must still close the MCP child.
          buildEngine: () => Promise.reject(new Error('engine build boom')),
          consentGate: PASS_CONSENT,
          startMcpClient: () =>
            realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(conn) }]),
        },
      ),
    ).rejects.toThrow('engine build boom');
    // The injected infrastructure fault arms a finite exit even after
    // teardown. Drive it here instead of leaving a process timer behind.
    expect(control.registry.observations.exitCode()).toBe(9);
    control.advance(3000);
    expect(await control.invocation.finiteExit.exited).toBe(9);
    expect(closed).toBe(1); // the connection connectWorkflowMcp opened was torn down despite the build failure
  });

  it('renders the gate terminal as run:paused on the last NDJSON line under --json', async () => {
    const path = writeWorkflow('gated.relavium.yaml', GATED);
    const { io, out } = captureIo();
    const code = await runCommand(
      { workflow: path, input: [], allowMcpStdio: [] },
      deps(io, globalOptions({ json: true })),
    );
    expect(code).toBe(EXIT_CODES.gatePaused);
    const lines = out().trimEnd().split('\n');
    const last: unknown = JSON.parse(lines.at(-1) ?? '');
    const lastType =
      typeof last === 'object' && last !== null && 'type' in last ? last.type : undefined;
    expect(lastType).toBe('run:paused');
  });
});

/** A declared secret plus ordinary number; no provider or durable history is needed to complete. */
const SECRET_RUN = HAPPY.replace(
  '    - name: n\n      type: number',
  '    - { name: n, type: number }\n    - { name: token, type: secret, required: true }\n    - { name: optional, type: secret }',
);

describe('first-run secret admission before service construction (ADR-0107)', () => {
  const opaque = 'opaqueInputSentinelZebra';
  it.each([
    { label: 'malformed argv', input: [opaque], stdin: `token=${opaque}` },
    { label: 'empty argv name', input: [`=${opaque}`], stdin: `token=${opaque}` },
    {
      label: 'duplicate argv name',
      input: [`${opaque}=1`, `${opaque}=2`],
      stdin: `token=${opaque}`,
    },
    { label: 'unknown argv name', input: [`${opaque}=1`], stdin: `token=${opaque}` },
    { label: 'invalid number', input: [`n=${opaque}`], stdin: `token=${opaque}` },
    {
      label: 'explicit secret',
      input: [`token=${opaque}`],
      stdin: `token=${opaque}`,
      noRead: true,
    },
    { label: 'explicit empty secret', input: ['token='], stdin: `token=${opaque}`, noRead: true },
    { label: 'later explicit optional secret', input: ['optional='], stdin: '', noRead: true },
    { label: 'malformed stdin', input: [], stdin: opaque },
    { label: 'unknown stdin name', input: [], stdin: `${opaque}=value` },
    { label: 'nonsecret stdin name', input: [], stdin: `n=${opaque}` },
    { label: 'duplicate stdin', input: [], stdin: `token=${opaque}\n token =other` },
    { label: 'empty stdin value', input: [], stdin: 'token=' },
    { label: 'whitespace stdin value', input: [], stdin: 'token=  ' },
    { label: 'missing required stdin', input: [], stdin: `optional=${opaque}` },
  ])(
    'refuses $label with opaque diagnostics and zero service effects',
    async ({ input, stdin, noRead }) => {
      const path = writeWorkflow('secret.relavium.yaml', SECRET_RUN);
      const { io, out, err } = captureIo();
      const providers = createProviderResolver({});
      const keyFor = vi.spyOn(providers, 'keyFor');
      const mcpSecretResolver = vi.fn(() => 'synthetic-mcp');
      const resolveKeys = vi.fn(() => ({ providers, mcpSecretResolver }));
      const readSecretInput = vi.fn(() => Promise.resolve(stdin));
      const build = vi.fn(() => buildEngine({ host: createInMemoryHost() }));
      const openRunStore = vi.fn<NonNullable<RunCommandDeps['openRunStore']>>();
      const consentGate = vi.fn(PASS_CONSENT);
      const startMcpClient = vi.fn<typeof realStartMcpClient>();
      let caught: unknown;
      try {
        await runCommand(
          { workflow: path, input, allowMcpStdio: [], secretInputsStdin: true },
          deps(io, globalOptions({ verbosity: 'verbose' }), {
            resolveKeys,
            readSecretInput,
            buildEngine: build,
            openRunStore,
            consentGate,
            startMcpClient,
          }),
        );
      } catch (error) {
        caught = error;
      }
      expect(isCliError(caught) && caught.code).toBe('invalid_invocation');
      expect(
        [
          resolveKeys.mock.calls.length,
          keyFor.mock.calls.length,
          mcpSecretResolver.mock.calls.length,
          build.mock.calls.length,
          openRunStore.mock.calls.length,
          consentGate.mock.calls.length,
          startMcpClient.mock.calls.length,
        ],
        'SECRETS_CAUSAL_RUN_ADMISSION_ZERO_EFFECTS',
      ).toEqual([0, 0, 0, 0, 0, 0, 0]);
      if (noRead) expect(readSecretInput).not.toHaveBeenCalled();
      expect(
        `${out()}${err()}${isCliError(caught) ? caught.message + (caught.stack ?? '') : ''}`,
        'SECRETS_CAUSAL_RUN_INPUT_OPACITY',
      ).not.toContain(opaque);
    },
  );

  it.each([
    {
      type: 'secret',
      validation: 'min_length: 25',
      value: opaque,
      reason: 'value is shorter than min_length',
    },
    {
      type: 'secret',
      validation: 'max_length: 2',
      value: opaque,
      reason: 'value is longer than max_length',
    },
    {
      type: 'secret',
      validation: "pattern: '^allowed$'",
      value: opaque,
      reason: 'value does not match the declared pattern',
    },
    {
      type: 'secret',
      validation: 'format: email',
      value: opaque,
      reason: 'value is not a valid email',
    },
    {
      type: 'number',
      validation: 'min: 2',
      value: '1',
      reason: 'value is below the declared minimum',
    },
    {
      type: 'number',
      validation: 'max: 2',
      value: '3',
      reason: 'value is above the declared maximum',
    },
    {
      type: 'string',
      validation: 'enum: [allowed]',
      value: opaque,
      reason: 'value is not one of the allowed enum members',
    },
    {
      type: 'string',
      validation: 'min_length: 25',
      value: opaque,
      reason: 'value is shorter than min_length',
    },
    {
      type: 'string',
      validation: 'max_length: 2',
      value: opaque,
      reason: 'value is longer than max_length',
    },
    {
      type: 'string',
      validation: "pattern: '^allowed$'",
      value: opaque,
      reason: 'value does not match the declared pattern',
    },
    {
      type: 'string',
      validation: 'format: email',
      value: opaque,
      reason: 'value is not a valid email',
    },
  ])(
    'runs core admission before services for $type {$validation}',
    async ({ type, validation, value, reason }) => {
      const yaml = SECRET_RUN.replace(
        '{ name: token, type: secret, required: true }',
        () => `{ name: token, type: ${type}, required: true, validation: { ${validation} } }`,
      );
      const path = writeWorkflow('contract.relavium.yaml', yaml);
      const { io } = captureIo();
      const resolveKeys = vi.fn(() => ({
        providers: createProviderResolver({}),
        mcpSecretResolver: () => 'synthetic-mcp',
      }));
      const build = vi.fn(() => buildEngine({ host: createInMemoryHost() }));
      const openRunStore = vi.fn<NonNullable<RunCommandDeps['openRunStore']>>();
      const consentGate = vi.fn(PASS_CONSENT);
      const startMcpClient = vi.fn<typeof realStartMcpClient>();
      await expect(
        runCommand(
          {
            workflow: path,
            input: type === 'secret' ? ['n=2'] : ['n=2', `token=${value}`],
            allowMcpStdio: [],
            secretInputsStdin: true,
          },
          deps(io, globalOptions(), {
            readSecretInput: () =>
              Promise.resolve(type === 'secret' ? `token=${value}` : 'optional=valid'),
            resolveKeys,
            buildEngine: build,
            openRunStore,
            consentGate,
            startMcpClient,
          }),
        ),
      ).rejects.toMatchObject({
        code: 'invalid_invocation',
        exitCode: 2,
        message: `workflow inputs do not satisfy their declared contracts. input 'token': ${reason}.`,
      });
      expect(
        [
          resolveKeys.mock.calls.length,
          build.mock.calls.length,
          openRunStore.mock.calls.length,
          consentGate.mock.calls.length,
          startMcpClient.mock.calls.length,
        ],
        'SECRETS_CAUSAL_RUN_CORE_ADMISSION',
      ).toEqual([0, 0, 0, 0, 0]);
    },
  );

  it('refuses the stdin flag without declared secrets before a read', async () => {
    const path = writeWorkflow('ordinary.relavium.yaml', HAPPY);
    const { io } = captureIo();
    const readSecretInput = vi.fn(() => Promise.resolve('n=3'));
    await expect(
      runCommand(
        { workflow: path, input: [], allowMcpStdio: [], secretInputsStdin: true },
        deps(io, globalOptions(), { readSecretInput }),
      ),
    ).rejects.toMatchObject({ code: 'invalid_invocation' });
    expect(readSecretInput).not.toHaveBeenCalled();
  });

  it('admits valid contracts, preserves verbatim values, and retains injected provider precedence', async () => {
    const path = writeWorkflow(
      'valid-contract.relavium.yaml',
      SECRET_RUN.replace(
        '{ name: token, type: secret, required: true }',
        '{ name: token, type: secret, required: true, validation: { min_length: 3, max_length: 50 } }',
      ),
    );
    const { io } = captureIo();
    const providers = createProviderResolver({});
    const otherProviders = createProviderResolver({});
    const resolveKeys = vi.fn(() => ({
      providers: otherProviders,
      mcpSecretResolver: () => 'synthetic-mcp',
    }));
    const engine = await buildEngine({ host: createInMemoryHost() });
    const start = vi.spyOn(engine, 'start');
    const build = vi.fn<(options?: BuildEngineOptions) => Promise<WorkflowEngine>>(() =>
      Promise.resolve(engine),
    );
    expect(
      await runCommand(
        { workflow: path, input: ['n=-2'], allowMcpStdio: [], secretInputsStdin: true },
        deps(io, globalOptions(), {
          providers,
          resolveKeys,
          buildEngine: build,
          readSecretInput: () => Promise.resolve(' token =  opaque=verbatim  \r\n\n'),
        }),
      ),
    ).toBe(EXIT_CODES.success);
    expect(resolveKeys).toHaveBeenCalledOnce();
    // A run retains an ordered resolver per leg. Credentials and
    // connection lookup still come from the explicitly injected host.
    const admitted = build.mock.calls[0]?.[0]?.providers;
    expect(admitted?.keyFor).toBe(providers.keyFor);
    expect(admitted?.resolveProvider).toBe(providers.resolveProvider);
    expect(admitted?.resolveModelEntry).toBeDefined();
    expect(admitted?.keyFor).not.toBe(otherProviders.keyFor);
    expect(start.mock.calls[0]?.[0].inputs).toEqual({ n: -2, token: '  opaque=verbatim  ' });
    expect(Object.hasOwn(start.mock.calls[0]?.[0].inputs ?? {}, 'optional')).toBe(false);
  });

  it.each(['native', 'structural'] as const)(
    'uses the real %s default reader once and suppresses an injected gate selector',
    async (kind) => {
      const path = writeWorkflow(
        'secret-gate.relavium.yaml',
        GATED.replace(
          '  nodes:',
          '  inputs:\n    - { name: token, type: secret, required: true }\n  nodes:',
        ),
      );
      const { io } = captureIo();
      const source = new Readable({ read() {} });
      if (kind === 'structural') {
        // A structurally equivalent embedding stream need not share the native constructor identity.
        // Copy its method descriptors without mutating the global prototype or changing input bytes.
        const prototype = Object.defineProperties(
          {},
          Object.getOwnPropertyDescriptors(Readable.prototype),
        );
        const parent: unknown = Object.getPrototypeOf(Readable.prototype);
        if (parent !== null && typeof parent !== 'object')
          throw new Error('Invalid stream prototype.');
        Object.setPrototypeOf(prototype, parent);
        Object.setPrototypeOf(source, prototype);
        expect(source instanceof Readable).toBe(false);
      }
      const iterator = vi.fn(async function* () {
        yield await Promise.resolve(Buffer.from('token=  opaque=verbatim  \r\n'));
      });
      Object.defineProperties(source, {
        isTTY: { value: false },
        [Symbol.asyncIterator]: { value: iterator },
      });
      const prompt = vi.fn<GatePrompter['prompt']>(() => Promise.resolve(null));
      const selectGatePrompter = vi.fn(() => ({ prompt, dispose: () => {} }));
      const engine = await buildEngine({ host: createInMemoryHost() });
      const start = vi.spyOn(engine, 'start');
      try {
        let code: number | undefined;
        let caught: unknown;
        try {
          code = await runCommand(
            { workflow: path, input: [], allowMcpStdio: [], secretInputsStdin: true },
            deps({ ...io, stdin: source }, globalOptions(), {
              buildEngine: () => Promise.resolve(engine),
              selectGatePrompter,
            }),
          );
        } catch (error) {
          caught = error;
        }
        expect(iterator, 'SECRETS_CAUSAL_RUN_DEFAULT_READER').toHaveBeenCalledOnce();
        expect(start.mock.calls[0]?.[0].inputs, 'SECRETS_CAUSAL_RUN_DEFAULT_READER').toEqual({
          token: '  opaque=verbatim  ',
        });
        expect(
          selectGatePrompter,
          'SECRETS_CAUSAL_RUN_GATE_PROMPT_SUPPRESSION',
        ).not.toHaveBeenCalled();
        expect(prompt).not.toHaveBeenCalled();
        expect(caught).toBeUndefined();
        expect(code).toBe(EXIT_CODES.gatePaused);
      } finally {
        source.destroy();
      }
    },
  );

  it.each([true, false])(
    'the real default reader refuses TTY/oversize before services (TTY=%s)',
    async (isTTY) => {
      const path = writeWorkflow('reader-refusal.relavium.yaml', SECRET_RUN);
      const { io } = captureIo();
      const source = new Readable({ read() {} });
      const iterator = vi.fn(async function* () {
        yield await Promise.resolve('token=' + 'x'.repeat(65_536));
      });
      Object.defineProperties(source, {
        isTTY: { value: isTTY },
        [Symbol.asyncIterator]: { value: iterator },
      });
      const resolveKeys = vi.fn(() => ({
        providers: createProviderResolver({}),
        mcpSecretResolver: () => 'synthetic-mcp',
      }));
      try {
        await expect(
          runCommand(
            { workflow: path, input: [], allowMcpStdio: [], secretInputsStdin: true },
            deps({ ...io, stdin: source }, globalOptions(), { resolveKeys }),
          ),
        ).rejects.toMatchObject({ code: 'invalid_invocation' });
        expect(resolveKeys).not.toHaveBeenCalled();
        expect(iterator).toHaveBeenCalledTimes(isTTY ? 0 : 1);
      } finally {
        source.destroy();
      }
    },
  );
});

it.each(['interactive', 'json', 'ci', 'pipe', 'declined', 'changed', ...invalidChildren])(
  'keeps tree review and credential acquisition ordered for %s',
  async (mode) => {
    mkdirSync(join(root, '.relavium'), { recursive: true });
    const workflow = writeWorkflow('main.relavium.yaml', TREE_ROOT);
    const leaf = writeWorkflow('leaf.relavium.yaml', childSource(mode));
    const { io } = captureIo();
    const client = createClient();
    runMigrations(client.db);
    const review = vi.fn(() => {
      if (mode === 'changed') writeFileSync(leaf, TREE_LEAF + ' ');
      return Promise.resolve(mode !== 'declined');
    });
    const prompt = vi.fn(() =>
      Promise.resolve({ decision: 'approved', decidedBy: 'operator' } as const),
    );
    const resolveKeys = vi.fn(() => {
      throw new Error('Unexpected credentials');
    });
    const progress: string[][] = [];
    const interactive = mode === 'interactive';
    try {
      const result = runCommand(
        { workflow, input: [], allowMcpStdio: [] },
        deps(
          {
            ...io,
            stdoutIsTty: true,
            stdinIsTty: mode !== 'pipe',
            env: { TERM: 'xterm', CI: mode === 'ci' ? 'true' : 'false' },
          },
          globalOptions({ json: mode === 'json' }),
          {
            openRunStore: historyOpenRunStore(client.db),
            selectRenderer: () => ({
              onEvent: () => {},
              onChildren: (rows) => progress.push([...rows]),
            }),
            reviewTree: { review, prompter: { prompt } },
            ...(interactive ? {} : { resolveKeys }),
          },
        ),
      );
      if (interactive) await expect(result).resolves.toBe(0);
      else if (invalidChildren.some((item) => item === mode))
        await expect(result).rejects.toMatchObject({
          code: 'invalid_invocation',
          message:
            mode === 'cycle'
              ? 'Workflow composition refused. A workflow references itself directly or through another child. Remove the cycle.'
              : mode === 'over-expanded'
                ? 'Workflow composition refused. Expanded graph exceeds admission ceilings.'
                : 'Cannot admit the complete workflow tree. Check the project sources, mappings and tool-free text routes.',
        });
      else await expect(result).rejects.toThrow();
      expect(review).toHaveBeenCalledTimes(
        ['interactive', 'declined', 'changed'].includes(mode) ? 1 : 0,
      );
      if (interactive) {
        expect(progress.flat().join(' ')).toContain('1 waiting');
        expect(progress.at(-1)?.join(' ')).toContain('1 done');
        expect(progress.flat().join(' ')).not.toContain('Review this item?');
      } else expect(progress).toEqual([]);
      expect(prompt).toHaveBeenCalledTimes(interactive ? 1 : 0);
      expect(resolveKeys).not.toHaveBeenCalled();
      expect(client.sqlite.prepare('SELECT COUNT(*) n FROM runs').get()).toEqual({
        n: interactive ? 2 : 0,
      });
    } finally {
      client.sqlite.close();
    }
  },
);
it.each(['continue', 'close', 'unavailable'])(
  'offers an exact interrupted root through run to %s its original child question',
  async (action) => {
    mkdirSync(join(root, '.relavium'), { recursive: true });
    const workflow = writeWorkflow('main.relavium.yaml', TREE_ROOT);
    writeWorkflow('leaf.relavium.yaml', TREE_LEAF);
    const { io } = captureIo();
    const stop = createClient();
    runMigrations(stop.db);
    const saved = join(home, 'reopen.db');
    const launch = (db: Db, reviewTree: NonNullable<RunCommandDeps['reviewTree']>) =>
      runCommand(
        { workflow, input: [], allowMcpStdio: [] },
        deps(
          { ...io, stdoutIsTty: true, stdinIsTty: true, env: { TERM: 'xterm' } },
          globalOptions(),
          {
            openRunStore: historyOpenRunStore(db),
            selectRenderer: () => ({ onEvent: () => {} }),
            reviewTree,
          },
        ),
      );
    let target: string | undefined;
    try {
      await launch(stop.db, {
        review: () => Promise.resolve(true),
        prompter: {
          prompt: (event) => {
            target = event.gateId;
            writeFileSync(saved, stop.sqlite.serialize());
            return Promise.resolve(null);
          },
        },
      });
    } finally {
      stop.sqlite.close();
    }
    expect(target).toBeTruthy();
    const reopened = createClient(saved);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 70000);
      if (action === 'unavailable') {
        rmSync(workflow);
        const row: unknown = reopened.sqlite
          .prepare('SELECT run_id id FROM composition_runs WHERE depth=0')
          .get();
        if (!row || typeof row !== 'object' || !('id' in row) || typeof row.id !== 'string')
          throw new Error('missing root');
        const resolveKeys = vi.fn(() => {
          throw new Error('No credentials for closure');
        });
        const prepare = {
          global: globalOptions(),
          io: { ...io, stdoutIsTty: true, stdinIsTty: true, env: { TERM: 'xterm' } },
          openDb: () => ({ db: reopened.db, close: () => {} }),
          resolveKeys,
          reviewClosure: vi.fn(() => Promise.resolve(true)),
        };
        const request = { runId: row.id, closeTree: true };
        await expect(gateCommand({ ...request, approve: true }, prepare)).rejects.toThrow();
        await expect(
          gateCommand(request, { ...prepare, global: globalOptions({ json: true }) }),
        ).rejects.toThrow();
        expect(prepare.reviewClosure).not.toHaveBeenCalled();
        expect(await gateCommand(request, prepare)).toBe(0);
        expect(resolveKeys).not.toHaveBeenCalled();
        expect(prepare.reviewClosure).toHaveBeenCalledTimes(1);
        expect(
          reopened.sqlite.prepare("SELECT count(*) n FROM runs WHERE status='cancelled'").get(),
        ).toEqual({ n: 2 });
        return;
      }
      if (action === 'close') {
        const prompt = vi.fn(() => Promise.resolve(null));
        const code = await launch(reopened.db, {
          choose: (choices) =>
            Promise.resolve(choices.find((c) => c.value.startsWith('close/'))?.value),
          review: (card) =>
            Promise.resolve(
              card.action === 'Close tree' &&
                card.details.filter((d) => d.includes('cancel unfinished work')).length === 2,
            ),
          prompter: { prompt },
        });
        expect(prompt).not.toHaveBeenCalled();
        expect(code).toBe(1);
        expect(
          reopened.sqlite.prepare("SELECT count(*) n FROM runs WHERE status='cancelled'").get(),
        ).toEqual({ n: 2 });
        return;
      }
      const selected: string[] = [];
      const code = await launch(reopened.db, {
        choose: (choices) => {
          const run = choices.find((c) => c.label.startsWith('Continue '));
          if (run) selected.push(run.value);
          return Promise.resolve(run?.value);
        },
        review: (card) =>
          Promise.resolve(
            card.message.startsWith('Continue ') &&
              card.details.some((s) => s.includes(selected[0] ?? 'missing')),
          ),
        prompter: {
          prompt: (event) => {
            expect(event.gateId).toBe(target);
            return Promise.resolve({ decision: 'approved', decidedBy: 'operator' });
          },
        },
      });
      expect(code).toBe(0);
      expect(selected).toHaveLength(1);
      expect(reopened.sqlite.prepare('SELECT count(*) n FROM runs').get()).toEqual({ n: 2 });
    } finally {
      vi.useRealTimers();
      reopened.sqlite.close();
    }
  },
);

it('parks an unattended child when a root decision expires with the card still open', async () => {
  mkdirSync(join(root, '.relavium'), { recursive: true });
  const workflow = writeWorkflow(
    'main.relavium.yaml',
    TREE_ROOT.replace(
      '  nodes:',
      "  nodes:\n    - { id: first, type: human_gate, gate_type: approval, message_template: 'Start?', timeout_ms: 500, timeout_action: approve }",
    ).replace('edges: [', 'edges: [{ from: first, to: fetch }, '),
  );
  writeWorkflow('leaf.relavium.yaml', TREE_LEAF);
  const { io } = captureIo();
  const client = createClient();
  runMigrations(client.db);
  const seen: string[] = [];
  try {
    const result = await runCommand(
      { workflow, input: [], allowMcpStdio: [] },
      deps(
        { ...io, stdoutIsTty: true, stdinIsTty: true, env: { TERM: 'xterm' } },
        globalOptions(),
        {
          openRunStore: historyOpenRunStore(client.db),
          selectRenderer: () => ({ onEvent: () => {} }),
          reviewTree: {
            review: () => Promise.resolve(true),
            prompter: {
              prompt: (event, _budget, signal) =>
                new Promise<null>((resolve) => {
                  seen.push(event.nodeId);
                  if (event.nodeId !== 'first' || signal?.aborted) resolve(null);
                  else signal?.addEventListener('abort', () => resolve(null), { once: true });
                }),
            },
          },
        },
      ),
    );
    expect(seen).toEqual(['first']);
    expect(result).toBe(3);
    expect(
      client.sqlite.prepare("SELECT count(*) n FROM runs WHERE status='paused'").get(),
    ).toEqual({ n: 2 });
    expect(client.sqlite.prepare('SELECT count(*) n FROM run_leases').get()).toEqual({ n: 0 });
  } finally {
    client.sqlite.close();
  }
}, 8000);

it('compares real CLI split and join histories without importing the saved examples', async () => {
  const { openHistoryStore } = await import('../history/open.js');
  const cwd = realpathSync(root);
  const slug = 'repeat-pairs';
  const dir = join(cwd, '.relavium', 'workflows');
  mkdirSync(dir, { recursive: true });
  const reviewed = await publishPortableComparison({ cwd, home }, slug);
  const { workflow } = reviewed;
  writeFileSync(join(dir, slug + '.relavium.cases.json'), 'invalid companion');
  const configPath = join(home, 'review.toml');
  writeFileSync(
    configPath,
    '[preferences]\nworkflow_examples=true\nworkflow_rehearsal=true\nworkflow_comparison=true\n',
    { mode: 0o600 },
  );
  const launch = async (values: Readonly<Record<string, string>>) => {
    const { io } = captureIo();
    return runCommand(
      {
        workflow,
        input: Object.entries(values).map(([name, value]) => name + '=' + value),
        allowMcpStdio: [],
      },
      {
        io,
        global: globalOptions({ cwd, json: true, configPath }),
        invocation: createCliInvocation({ exit: vi.fn(), setExitCode: vi.fn() }),
        openRunStore: openHistoryStore,
      },
    );
  };
  await expect(launch(reviewed.missing)).rejects.toMatchObject({ code: 'invalid_invocation' });
  expect(await launch(reviewed.baseline)).toBe(EXIT_CODES.success);
  // Roll back all three optional controls with an existing history and companion.
  writeFileSync(configPath, '[preferences]\n');
  expect(await launch(reviewed.changed)).toBe(EXIT_CODES.success);
  const client = createClient(join(home, '.relavium', 'history.db'));
  try {
    const reader = createRunHistoryReader(client.db);
    const ids = client.sqlite
      .prepare('SELECT id FROM runs ORDER BY rowid')
      .all()
      .flatMap((row) =>
        row && typeof row === 'object' && 'id' in row && typeof row.id === 'string' ? [row.id] : [],
      );
    const [first, second] = ids;
    if (!first || !second || ids.length !== 2) throw Error('Expected two completed histories');
    reviewed.validate(reader.loadRunEvents(first), false);
    reviewed.validate(reader.loadRunEvents(second), true);
    expect(compareHistory({ cwd, home }, first, second)).toContain('Same recorded workflow');
  } finally {
    client.sqlite.close();
  }
});
