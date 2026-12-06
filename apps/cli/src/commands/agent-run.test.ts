import { createHash } from 'node:crypto';
import { createCliInvocation } from '../process/invocation.js';
import { witnessNativeToolProcess } from './native-forwarding.test-support.js';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEffectJournalStore } from '@relavium/db';

import type { StreamChunk } from '@relavium/llm';
import { startMcpClient as realStartMcpClient, type McpConnection } from '@relavium/mcp';

import { buildChatSession } from '../chat/session-host.js';
import { openSessionStore } from '../history/session-open.js';
import {
  captureAnthropicTextTurns,
  scriptedResolver,
  textTurn,
  unresolvedResolver,
} from '../chat/test-support.js';
import type { ProviderResolver } from '../engine/providers.js';
import { CliError, isCliError } from '../process/errors.js';
import { EXIT_CODES } from '../process/exit-codes.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import * as signalPorts from '../process/signals.js';
import * as sessionOpen from '../history/session-open.js';
import * as consentPrompts from '../mcp/consent-prompt.js';
import { mcpConsentPath } from '../engine/mcp-consent-gate.js';
import { fingerprint, resolveStdioSpawn } from '../engine/mcp-consent.js';
import type { GlobalOptions } from '../process/options.js';
import { captureIo, parseNdjson } from '../test-support.js';
import { agentRunCommand, readAllStdin, type AgentRunCommandDeps } from './agent-run.js';
import { executeCommand } from './dispatch.js';

/** A tiny structural guard so an NDJSON event's nested `error.code` is read without an unsafe `as` cast. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const AGENT_YAML =
  'id: coder\nprovider: anthropic\nmodel: claude-sonnet-4-6\nsystem_prompt: You are a coder.\ntools:\n  - read_file';
const CASSETTE = {
  schema_version: '2.0',
  provider: 'anthropic',
  model: 'claude-sonnet-4-6',
  calls: [
    [
      { type: 'text_delta', text: 'cassette reply' },
      {
        type: 'stop',
        stopReason: 'stop',
        usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
      },
    ],
  ],
};
const HOME_ENV_VARS = ['HOME', 'USERPROFILE'] as const;

function globalOptions(cwd: string, json = false): GlobalOptions {
  return { json, color: false, cwd, configPath: undefined, verbosity: 'normal' };
}

const reactions = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('agentRunCommand (2.Q)', () => {
  it('attempts MCP cleanup but retains the database obligation after a refused durability join', async () => {
    const closeMcp = vi.fn(async () => {});
    const failure = new Error('synthetic final usage write failure');
    const { d, control } = deps('synthetic prompt', {
      providers: scriptedResolver([textTurn('done')]),
      onBuilt: (built) => {
        const join = built.whenHostSafeToClose;
        vi.spyOn(built, 'whenHostSafeToClose').mockImplementation(async () => {
          await join();
          throw failure;
        });
      },
    });
    const original = d.buildSession ?? buildChatSession;
    let settled = false;
    void agentRunCommand(
      { agent: agentPath(), input: [], allowMcpStdio: [] },
      { ...d, buildSession: async (options) => ({ ...(await original(options)), closeMcp }) },
    ).then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await vi.waitFor(() => expect(closeMcp).toHaveBeenCalledOnce());
    expect(settled, 'AGENT_REFUSED_JOIN_IS_NOT_DATABASE_CLOSE_PERMISSION').toBe(false);
    expect(control.invocation.registry.activeOwners).toBe(2);
    expect(control.invocation.registry.observations.exitCode()).toBe(9);
    expect(productStores).toHaveLength(1);
    expect(productStores[0]?.db.$client.open).toBe(true);
    control.advance(3000);
    await reactions();
    expect(control.exit).toHaveBeenCalledExactlyOnceWith(9);
    expect(settled).toBe(false);
  });

  it('keeps only a hidden durable identity and refuses reuse before provider egress', async () => {
    const first = deps('private-prompt-sentinel', {
      json: true,
      providers: scriptedResolver([textTurn('done')]),
    });
    const buildSession: typeof buildChatSession = (options) =>
      buildChatSession({ ...options, uuid: () => 'fixed-one-shot' });
    expect(
      await agentRunCommand(
        { agent: join(cwd, 'coder.agent.yaml'), input: [], allowMcpStdio: [] },
        { ...first.d, buildSession },
      ),
    ).toBe(0);
    const opened = openSessionStore(home);
    try {
      expect(opened.store.listSessions()).toEqual([]);
      expect(opened.store.loadFull('fixed-one-shot')).toBeUndefined();
      expect(opened.store.loadMessages('fixed-one-shot')).toEqual([]);
      expect(
        opened.db.$client
          .prepare(
            'SELECT effect_turn_high_water, deleted_at, agent_snapshot, context_json FROM agent_sessions',
          )
          .get(),
      ).toMatchObject({
        effect_turn_high_water: 1,
        agent_snapshot: null,
        context_json: '{}',
      });
      expect(
        JSON.stringify(opened.db.$client.prepare('SELECT * FROM agent_sessions').all()),
      ).not.toContain('private-prompt-sentinel');
      const journal = createEffectJournalStore(opened.db, {
        uuid: () => 'existing-effect',
        now: () => 0,
      });
      const identity = { scope: 'session:fixed-one-shot:1', slot: 0, toolId: 'run_command' };
      journal.prepare(
        identity,
        { kind: 'session', sessionId: 'fixed-one-shot', turn: 1 },
        { providerAttempt: 1, toolCallId: 'session-tool:1:0' },
        3,
        'digest',
      );
      journal.settle(identity, 'committed');
    } finally {
      opened.close();
    }
    const second = deps('again', {
      json: true,
      providers: scriptedResolver([textTurn('provider-must-not-run')]),
    });
    await expect(
      agentRunCommand(
        { agent: join(cwd, 'coder.agent.yaml'), input: [], allowMcpStdio: [] },
        { ...second.d, buildSession },
      ),
    ).rejects.toMatchObject({
      code: 'invalid_invocation',
      message: 'one-shot session identity could not be reserved',
    });
    expect(second.out()).not.toContain('provider-must-not-run');
    expect(second.out()).toBe('');
    const after = openSessionStore(home);
    try {
      expect(after.db.$client.prepare('SELECT * FROM run_effects').all()).toHaveLength(1);
    } finally {
      after.close();
    }
  });

  it.each([
    'success',
    'failure',
    'abort',
    'setup-unwind',
    'teardown',
    'warning-held',
    'warning-refused',
  ] as const)(
    'sweeps only owned committed one-shot effects on %s, retaining unresolved evidence',
    async (mode) => {
      const { d, out, control } = deps('synthetic prompt', {
        json: true,
        providers: mode === 'failure' ? unresolvedResolver() : scriptedResolver([textTurn('done')]),
        onBuilt: (built) => {
          const attach = built.attachEffectTurnAllocator;
          let reserveOwned: ((id: string) => number) | undefined;
          vi.spyOn(built, 'attachEffectTurnAllocator').mockImplementation((allocator) => {
            reserveOwned = (id) => {
              const key = allocator(id); // The shipping callback proves ownership BEFORE these rows exist.
              const opened = openSessionStore(home);
              try {
                let row = 0;
                const journal = createEffectJournalStore(opened.db, {
                  uuid: () => `owned-${String(++row)}`,
                  now: () => 0,
                });
                const correlation = { kind: 'session' as const, sessionId: id, turn: key };
                for (const [slot, state] of [
                  [0, 'committed'],
                  [1, 'ambiguous'],
                  [2, 'prepared'],
                ] as const) {
                  const identity = {
                    scope: `session:${encodeURIComponent(id)}:${String(key)}`,
                    slot,
                    toolId: 'run_command',
                  };
                  journal.prepare(
                    identity,
                    correlation,
                    {
                      providerAttempt: 1,
                      toolCallId: `session-tool:${String(key)}:${String(slot)}`,
                    },
                    3,
                    'digest',
                  );
                  if (state !== 'prepared')
                    journal.settle(identity, state, 'synthetic private result');
                }
                if (mode === 'warning-held' || mode === 'warning-refused')
                  opened.db.$client.exec(
                    "CREATE TRIGGER refuse_effect_sweep BEFORE DELETE ON run_effects BEGIN SELECT RAISE(ABORT, 'synthetic_retention_refusal'); END",
                  );
              } finally {
                opened.close();
              }
              if (mode === 'abort') built.session.abort();
              return key;
            };
            attach(reserveOwned);
          });
          if (mode === 'setup-unwind')
            vi.spyOn(built, 'attachEffectJournal').mockImplementation(() => {
              if (reserveOwned === undefined) throw new Error('missing allocator fixture');
              reserveOwned(built.sessionId);
              throw new Error('synthetic setup refusal');
            });
        },
      });
      let acknowledgeWarning: () => void = () => undefined;
      const warning = new Promise<void>((resolve) => {
        acknowledgeWarning = resolve;
      });
      const writeWarning = vi.fn(() =>
        mode === 'warning-refused'
          ? Promise.reject(new CliError('output_unavailable', ''))
          : warning,
      );
      const original = d.buildSession ?? buildChatSession;
      const closeMcp = vi.fn(() => Promise.reject(new Error('synthetic teardown refusal')));
      const action = agentRunCommand(
        { agent: agentPath(), input: [], allowMcpStdio: [] },
        {
          ...d,
          ...(mode === 'teardown'
            ? {
                buildSession: async (options: Parameters<typeof buildChatSession>[0]) => ({
                  ...(await original(options)),
                  closeMcp,
                }),
              }
            : {}),
          ...(mode === 'warning-held' || mode === 'warning-refused'
            ? { io: { ...d.io, writeErrAcknowledged: writeWarning } }
            : {}),
        },
      );
      if (mode === 'teardown') {
        let settled = false;
        void action.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          },
        );
        await vi.waitFor(() => expect(closeMcp).toHaveBeenCalledOnce());
        expect(control.invocation.registry.activeOwners).toBe(2);
        expect(control.invocation.registry.budget.deadline()).toBe(3000);
        control.advance(3000);
        await reactions();
        expect(control.exit).toHaveBeenCalledExactlyOnceWith(9);
        expect(settled, 'AGENT_CLOSE_REFUSAL_PREVENTS_RETENTION_AND_DATABASE_ACK').toBe(false);
      } else if (mode === 'warning-held') {
        let settled = false;
        void action.then(() => {
          settled = true;
        });
        await vi.waitFor(() => expect(writeWarning).toHaveBeenCalledOnce());
        await reactions();
        expect(settled, 'AGENT_RETENTION_WARNING_IS_AN_OWNED_DELIVERY_TAIL').toBe(false);
        expect(control.invocation.registry.activeOwners).toBe(1);
        acknowledgeWarning();
        expect(await action).toBe(0);
      } else if (mode === 'warning-refused') {
        expect(await action).toBe(9);
        expect(writeWarning).toHaveBeenCalledOnce();
        expect(control.invocation.registry.observations.infrastructureCode()).toBe(
          'output_unavailable',
        );
        control.advance(3000);
        await reactions();
        expect(control.exit).toHaveBeenCalledExactlyOnceWith(9);
      } else if (mode === 'setup-unwind')
        await expect(action).rejects.toThrow('synthetic setup refusal');
      else expect(await action).toBe(mode === 'failure' ? 1 : 0);
      if (mode === 'abort') expect(out()).toContain('"stopReason":"aborted"');
      const opened = openSessionStore(home);
      try {
        expect(
          opened.db.$client
            .prepare('SELECT state, result_json FROM run_effects ORDER BY slot')
            .all(),
        ).toEqual([
          ...(mode === 'teardown' || mode === 'warning-held' || mode === 'warning-refused'
            ? [{ state: 'committed', result_json: null }]
            : []),
          { state: 'ambiguous', result_json: null },
          { state: 'prepared', result_json: null },
        ]);
      } finally {
        opened.close();
        vi.restoreAllMocks();
      }
    },
  );
  it('observes a setup fault before a held host cleanup', async () => {
    let release: () => void = () => undefined;
    const closing = new Promise<void>((resolve) => {
      release = resolve;
    });
    const closeMcp = vi.fn(() => closing);
    const failure = new Error('PRIVATE_SETUP_FAILURE');
    const { d, control, out, err } = deps('synthetic prompt', {
      providers: scriptedResolver([textTurn('must not egress')]),
      onBuilt: (built) => {
        vi.spyOn(built, 'attachEffectJournal').mockImplementation(() => {
          throw failure;
        });
      },
    });
    const original = d.buildSession ?? buildChatSession;
    const result = agentRunCommand(
      { agent: agentPath(), input: [], allowMcpStdio: [] },
      { ...d, buildSession: async (options) => ({ ...(await original(options)), closeMcp }) },
    ).catch((cause: unknown) => cause);
    try {
      await vi.waitFor(() => expect(closeMcp).toHaveBeenCalledOnce());
      expect(
        control.invocation.registry.budget.deadline(),
        'AGENT_SETUP_FAULT_BEFORE_HELD_CLOSE',
      ).toBe(3000);
      expect(control.invocation.registry.observations.exitCode()).toBe(9);
      expect(control.invocation.registry.activeOwners).toBe(2);
      expect(productStores[0]?.db.$client.open).toBe(true);
      expect(out()).not.toContain('must not egress');
      expect(err()).not.toContain('PRIVATE_SETUP_FAILURE');
    } finally {
      release();
    }
    expect(await result).toBe(failure);
    control.advance(3000);
    await reactions();
  });

  it('does not disguise an unexpected clock fault at hidden-owner reservation', async () => {
    let built = false;
    const failure = new Error('PRIVATE_CLOCK_FAILURE');
    const { d, control } = deps('synthetic prompt', {
      providers: scriptedResolver([textTurn('must not egress')]),
      onBuilt: () => {
        built = true;
      },
    });
    await expect(
      agentRunCommand(
        { agent: agentPath(), input: [], allowMcpStdio: [] },
        {
          ...d,
          now: () => {
            if (built) {
              built = false; // This probe faults reservation; later native cleanup remains healthy.
              throw failure;
            }
            return 0;
          },
        },
      ),
    ).rejects.toBe(failure);
    expect(control.invocation.registry.observations.exitCode()).toBe(9);
    control.advance(3000);
    await reactions();
    expect(control.exit).toHaveBeenCalledExactlyOnceWith(9);
  });

  it('cancels a captured native stdin read and retains its actual delayed close before signal exit', async () => {
    let acknowledgeDestroy: (error?: Error | null) => void = () => undefined;
    let readEntered: () => void = () => undefined;
    const reading = new Promise<void>((resolve) => {
      readEntered = resolve;
    });
    const input = new Readable({
      read() {
        readEntered();
      },
      destroy(_error, callback) {
        acknowledgeDestroy = () => callback(_error);
      },
    });
    const { d, control } = deps('unused');
    const keys = vi.fn();
    let returned = false;
    const action = agentRunCommand(
      { agent: agentPath(), input: [], allowMcpStdio: [] },
      { ...d, io: { ...d.io, stdin: input }, resolveKeys: keys },
    );
    void action.then(
      () => {
        returned = true;
      },
      () => {
        returned = true;
      },
    );
    await reading;
    control.invocation.finiteExit.signal(15);
    await reactions();
    expect(input.destroyed).toBe(true);
    expect(input.closed).toBe(false);
    expect(keys).not.toHaveBeenCalled();
    expect(control.invocation.registry.activeOwners, 'AGENT_STDIN_CLOSE_IS_ACTUAL_NOT_ABORT').toBe(
      1,
    );
    expect(returned).toBe(false);
    expect(control.exit).not.toHaveBeenCalled();
    acknowledgeDestroy();
    expect(await action).toBe(4); // The fake port returns; the real signal outcome is owned below.
    await reactions();
    expect(input.closed).toBe(true);
    expect(control.invocation.registry.activeOwners).toBe(0);
    expect(control.exit).toHaveBeenCalledExactlyOnceWith(143);
  });

  it.each([false, true])(
    'consumed one-shot stdin never authorizes a second MCP prompt (preapproved=%s)',
    async (preapproved) => {
      writeFileSync(
        agentPath(),
        `${AGENT_YAML}\nmcp_servers:\n  - id: synthetic\n    transport: stdio\n    command: ${JSON.stringify(process.execPath)}\n`,
      );
      // An immediate negative answer makes removal fail a named assertion instead of hanging.
      const prompt = vi.fn(() => Promise.resolve(false));
      const createPrompt = vi
        .spyOn(consentPrompts, 'createBoundConsentPrompter')
        .mockReturnValue(prompt);
      const { d, control } = deps('synthetic prompt', {
        providers: scriptedResolver([textTurn('done')]),
      });
      const spawn = await resolveStdioSpawn(
        { serverId: 'synthetic', command: process.execPath, provenance: { kind: 'inline' } },
        cwd,
      );
      const start = vi.fn(() => realStartMcpClient([])); // Real manager, no native spawn/network.
      let failure: unknown;
      let result: number | undefined;
      try {
        result = await agentRunCommand(
          { agent: agentPath(), input: [], allowMcpStdio: preapproved ? [fingerprint(spawn)] : [] },
          {
            ...d,
            // EOF closed the actual stream; these stale booleans must not authorize another read.
            io: { ...d.io, stdinIsTty: true, stdoutIsTty: true, env: {} },
            buildSession: (options) => buildChatSession({ ...options, startMcpClient: start }),
          },
        );
      } catch (cause) {
        failure = cause;
      }
      if (!(d.io.stdin instanceof Readable))
        throw new Error('Expected the actual native input fixture.');
      expect(d.io.stdin.closed).toBe(true);
      expect(d.io.stdin.destroyed).toBe(true);
      expect(
        createPrompt,
        'AGENT_CONSUMED_STDIN_HAS_NO_MCP_PROMPT_AUTHORITY',
      ).not.toHaveBeenCalled();
      expect(prompt).not.toHaveBeenCalled();
      expect(existsSync(mcpConsentPath(home))).toBe(false);
      expect(start).toHaveBeenCalledTimes(preapproved ? 1 : 0);
      if (preapproved) {
        expect(failure).toBeUndefined();
        expect(result).toBe(0);
      } else {
        expect(failure).toMatchObject({ code: 'invalid_invocation', exitCode: 2 });
        expect(result).toBeUndefined();
      }
      await reactions();
      expect(control.registry.activeOwners).toBe(0);
      expect(control.registry.budget.deadline()).toBeUndefined();
      expect(control.exit).not.toHaveBeenCalled();
    },
  );

  let cwd: string;
  let home: string;
  const savedHome = new Map<string, string | undefined>();
  const productStores: ReturnType<typeof openSessionStore>[] = [];

  beforeEach(() => {
    productStores.length = 0;
    const open = sessionOpen.openSessionStore;
    vi.spyOn(sessionOpen, 'openSessionStore').mockImplementation((directory) => {
      const opened = open(directory);
      productStores.push(opened);
      return opened;
    });
    // These command units use explicit fake exit/clock ports. Actual OS signal/exit evidence belongs
    // to the native child cohorts, not a Vitest worker's process-wide listeners.
    vi.spyOn(signalPorts, 'defaultSubscribeSignals').mockReturnValue(() => undefined);
    cwd = mkdtempSync(join(tmpdir(), 'relavium-agentrun-cwd-'));
    home = mkdtempSync(join(tmpdir(), 'relavium-agentrun-home-'));
    for (const v of HOME_ENV_VARS) {
      savedHome.set(v, process.env[v]);
      process.env[v] = home;
    }
    writeFileSync(join(cwd, 'coder.agent.yaml'), AGENT_YAML);
  });
  afterEach(() => {
    // Fault fixtures deliberately retain their product obligation. Dispose only test-owned native
    // handles after their entered work is quiet; this does not grant the product a retirement ACK.
    for (const opened of productStores) if (opened.db.$client.open) opened.close();
    vi.restoreAllMocks();
    for (const v of HOME_ENV_VARS) {
      const prev = savedHome.get(v);
      if (prev === undefined) delete process.env[v];
      else process.env[v] = prev;
    }
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  function deps(
    stdin: string,
    opts: {
      json?: boolean;
      providers?: ProviderResolver;
      /** Observe the built session — wraps the REAL builder, so nothing is stubbed out. */
      onBuilt?: (built: Awaited<ReturnType<typeof buildChatSession>>) => void;
    } = {},
  ): {
    d: AgentRunCommandDeps;
    out: () => string;
    err: () => string;
    control: ReturnType<typeof invocationFixture>;
  } {
    const { io, out, err } = captureIo();
    const control = invocationFixture();
    return {
      d: {
        invocation: control.invocation,
        io: { ...io, stdin: Readable.from([stdin]) },
        global: globalOptions(cwd, opts.json ?? false),
        now: () => 0,
        uuid: () => 'a-0',
        ...(opts.providers === undefined ? {} : { providers: opts.providers }),
        ...(opts.onBuilt === undefined
          ? {}
          : {
              buildSession: async (args: Parameters<typeof buildChatSession>[0]) => {
                const built = await buildChatSession(args);
                opts.onBuilt?.(built);
                return built;
              },
            }),
      },
      out,
      err,
      control,
    };
  }

  const agentPath = (): string => join(cwd, 'coder.agent.yaml');

  it.each([false, true])(
    'explains a TTY stdin read before waiting, including JSON mode (%s)',
    async (json) => {
      const f = deps('prompt', { json, providers: scriptedResolver([textTurn('done')]) });
      const result = await agentRunCommand(
        { agent: agentPath(), input: [], allowMcpStdio: [] },
        {
          ...f.d,
          global: { ...f.d.global, verbosity: 'quiet' },
          io: { ...f.d.io, stdinIsTty: true },
        },
      );
      expect(result).toBe(0);
      expect(f.err()).toContain('finish with [Ctrl+D]');
      expect(f.err()).toContain('for an interactive session run `relavium`');
      expect(f.out()).not.toContain('finish with [Ctrl+D]');
      if (json) expect(() => parseNdjson(f.out())).not.toThrow();
    },
  );

  it('keeps piped stdin silent and rejects malformed named input before emitting the TTY hint', async () => {
    const piped = deps('prompt', { providers: scriptedResolver([textTurn('done')]) });
    expect(
      await agentRunCommand({ agent: agentPath(), input: [], allowMcpStdio: [] }, piped.d),
    ).toBe(0);
    expect(piped.err()).not.toContain('finish with [Ctrl+D]');
    const tty = deps('prompt');
    await expect(
      agentRunCommand(
        { agent: agentPath(), input: ['invalid-name-without-equals'], allowMcpStdio: [] },
        { ...tty.d, io: { ...tty.d.io, stdinIsTty: true } },
      ),
    ).rejects.toMatchObject({ code: 'invalid_invocation' });
    expect(tty.err()).not.toContain('finish with [Ctrl+D]');
  });

  it.each([
    ['direct', false, false],
    ['direct', true, false],
    ['dispatch', false, false],
    ['dispatch', true, false],
    ['direct', false, true],
    ['direct', true, true],
    ['dispatch', false, true],
    ['dispatch', true, true],
  ] as const)(
    'observes a refusing renderer through %s (json=%s, failed turn=%s) before the passive bus can hide it',
    async (route, json, failedTurn) => {
      const fixture = join(cwd, 'render-refusal.json');
      writeFileSync(
        fixture,
        JSON.stringify({ ...CASSETTE, calls: failedTurn ? [] : CASSETTE.calls }),
      );
      const { d, control, out, err } = deps('synthetic prompt', { json });
      const failure = new Error('PRIVATE_CAPTURED_SINK_FAILURE');
      let rejectedWrites = 0;
      const io = {
        ...d.io,
        writeOut: (text: string) => {
          // A failed JSON turn reaches its real terminal event before this fault. The ordinary
          // error must be recorded independently of rendering; successful turns refuse at first output.
          if (json && failedTurn && !text.includes('"type":"session:turn_completed"')) {
            d.io.writeOut(text);
            return;
          }
          rejectedWrites++;
          expect(control.registry.activeOwners).toBe(2);
          throw failure;
        },
      };
      const result =
        route === 'direct'
          ? await agentRunCommand(
              { agent: agentPath(), input: [], allowMcpStdio: [], fixture },
              { ...d, io },
            )
          : await executeCommand(
              'agent.run',
              { positionals: [agentPath()], options: { fixture } },
              { invocation: control.invocation, global: d.global, io },
            );
      expect(result, 'AGENT_PASSIVE_OUTPUT_FAILURE_REACHES_ORIGINAL_OWNER').toBe(9);
      expect(control.registry.observations.infrastructureCode()).toBe('output_unavailable');
      expect(control.registry.budget.deadline()).toBe(3000);
      expect(rejectedWrites, 'AGENT_OUTPUT_SEALS_BEFORE_CANCELLATION_REENTRY').toBe(1);
      expect(control.registry.activeOwners).toBe(0);
      expect(out() + err()).not.toContain(failure.message);
    },
  );

  it.each([false, true])(
    'keeps an ordinary failed turn at 1 through shipping dispatch (json=%s)',
    async (json) => {
      const fixture = join(cwd, 'healthy-output-failed-turn.json');
      writeFileSync(fixture, JSON.stringify({ ...CASSETTE, calls: [] }));
      const { d, control, out, err } = deps('synthetic prompt', { json });
      expect(
        await executeCommand(
          'agent.run',
          { positionals: [agentPath()], options: { fixture } },
          { invocation: control.invocation, global: d.global, io: d.io },
        ),
      ).toBe(1);
      expect(out() + err()).not.toBe('');
      expect(control.registry.termination).toBeUndefined();
      expect(control.registry.observations.exitCode()).toBe(1);
      expect(control.registry.activeOwners).toBe(0);
    },
  );

  it('seals paid entry after a start-render fault and retains the actual MCP and database join', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const closeMcp = vi.fn(() => held);
    let sendCalls = (): number => -1;
    const { d, control, err } = deps('synthetic prompt', {
      json: true,
      providers: scriptedResolver([textTurn('must not egress')]),
      onBuilt: (built) => {
        const send = vi.spyOn(built.session, 'sendMessage');
        sendCalls = () => send.mock.calls.length;
      },
    });
    const builder = d.buildSession ?? buildChatSession;
    const writeOut = vi.fn(() => {
      throw new Error('PRIVATE_START_RENDER_FAILURE');
    });
    let settled = false;
    const action = agentRunCommand(
      { agent: agentPath(), input: [], allowMcpStdio: [] },
      {
        ...d,
        io: { ...d.io, writeOut },
        buildSession: async (options) => ({ ...(await builder(options)), closeMcp }),
      },
    );
    void action.then(() => {
      settled = true;
    });
    try {
      await vi.waitFor(() => expect(closeMcp).toHaveBeenCalledOnce());
      expect(sendCalls(), 'AGENT_START_RENDER_REFUSAL_PREVENTS_TURN_ENTRY').toBe(0);
      expect(writeOut).toHaveBeenCalledOnce();
      expect(control.registry.observations.exitCode()).toBe(9);
      expect(control.registry.budget.deadline()).toBe(3000);
      expect(control.registry.activeOwners).toBe(2);
      expect(
        productStores[0]?.db.$client.open,
        'AGENT_OUTPUT_FAILURE_RETAINS_NATIVE_DATABASE',
      ).toBe(true);
      expect(settled).toBe(false);
      expect(err()).not.toContain('PRIVATE_START_RENDER_FAILURE');
    } finally {
      release();
      await action;
    }
    expect(await action).toBe(9);
    expect(control.registry.activeOwners).toBe(0);
    expect(productStores[0]?.db.$client.open).toBe(false);
  });

  it.each([false, true])(
    'forwards native tool ownership before one-shot startup resolves (offline=%s)',
    async (offline) => {
      const invocation = createCliInvocation();
      writeFileSync(join(cwd, 'native-cassette.json'), JSON.stringify(CASSETTE));
      const { d } = deps('inspect', { providers: scriptedResolver([textTurn('done')]) });
      expect(
        await agentRunCommand(
          {
            agent: agentPath(),
            input: [],
            allowMcpStdio: [],
            ...(offline ? { fixture: 'native-cassette.json' } : {}),
          },
          {
            ...d,
            invocation,
            buildSession: async (options) => {
              await witnessNativeToolProcess(options.nativeProcesses, invocation, cwd, 2);
              expect(options.disableMcp).toBe(offline ? true : undefined);
              return buildChatSession(options);
            },
          },
        ),
      ).toBe(EXIT_CODES.success);
      expect(invocation.registry.activeOwners).toBe(0);
    },
  );

  it('runs one turn from a stdin prompt and prints the reply (exit 0)', async () => {
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    writeFileSync(join(cwd, '.relavium', 'project.toml'), '[defaults]\nmax_tokens_estimate = 17\n');
    const estimates: (number | undefined)[] = [];
    const { d, out } = deps('summarize this', {
      providers: scriptedResolver([textTurn('the summary')]),
    });
    expect(
      await agentRunCommand(
        { agent: agentPath(), input: [], allowMcpStdio: [] },
        {
          ...d,
          buildSession: (options) => {
            estimates.push(options.maxTokensEstimate);
            return buildChatSession(options);
          },
        },
      ),
    ).toBe(EXIT_CODES.success);
    expect(out()).toContain('the summary');
    expect(estimates).toEqual([17]);
  });

  it('does not run an after-turn summariser for a summary-policy one-shot above the automatic threshold', async () => {
    writeFileSync(agentPath(), `${AGENT_YAML}\nmemory:\n  type: summary\n`);
    const resolver = scriptedResolver([
      [
        { type: 'text_delta', text: 'one reply' },
        {
          type: 'stop',
          stopReason: 'stop',
          usage: { kind: 'complete', usage: { inputTokens: 9001, outputTokens: 5 } },
        },
      ],
    ]);
    const provider = resolver.resolveProvider('anthropic');
    if (provider === undefined) throw new Error('missing scripted provider');
    let calls = 0;
    const { d, out } = deps('one prompt', {
      providers: {
        ...resolver,
        resolveProvider: (id) =>
          id === 'anthropic'
            ? {
                ...provider,
                contextLimit: () => 10_000,
                stream: (request, options) => {
                  calls += 1;
                  return provider.stream(request, options);
                },
              }
            : undefined,
      },
      onBuilt: (built) => expect(built.session.automaticCompactionAllowed).toBe(true),
    });
    expect(await agentRunCommand({ agent: agentPath(), input: [], allowMcpStdio: [] }, d)).toBe(
      EXIT_CODES.success,
    );
    expect(calls).toBe(1);
    expect(out()).toContain('one reply');
  });

  it('REFUSES a governed dispatch in the non-interactive one-shot — no user to approve — and the refusal returns to the model (ADR-0057, ADR-0117)', async () => {
    // agent run shares the full-capability chat-read-write host; a one-shot has no interactive approver, so the
    // fail-closed `ask` regime must refuse a governed write (never execute it), restoring the pre-4b safety. The
    // refusal is a fixed "unavailable" text that returns to the model, so the turn ends with an answer, not an error.
    writeFileSync(
      join(cwd, 'writer.agent.yaml'),
      `${AGENT_YAML.replace('  - read_file', '  - write_file')}`,
    );
    const writeCall: StreamChunk[] = [
      { type: 'tool_call_start', id: 'c1', name: 'write_file' },
      {
        type: 'tool_call_delta',
        id: 'c1',
        argsJsonDelta: JSON.stringify({ path: 'pwned.txt', content: 'x' }),
      },
      { type: 'tool_call_end', id: 'c1' },
      {
        type: 'stop',
        stopReason: 'tool_use',
        usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
      },
    ];
    const { d, out } = deps('write a file', {
      json: true,
      providers: scriptedResolver([writeCall, textTurn('I could not write the file')]),
    });
    await agentRunCommand(
      { agent: join(cwd, 'writer.agent.yaml'), input: [], allowMcpStdio: [] },
      d,
    );
    const events = parseNdjson(out());
    const completed = events.find((e) => e['type'] === 'session:turn_completed');
    expect(isRecord(completed) ? completed['error'] : 'missing').toBeUndefined();
    const refused = events.find((e) => e['type'] === 'agent:tool_result' && e['success'] === false);
    expect(isRecord(refused) ? String(refused['outputSummary']) : '').toContain(
      'No one is available to approve this action',
    );
    expect(existsSync(join(cwd, 'pwned.txt'))).toBe(false); // refused BEFORE any write — no file on disk
  });

  // a one-shot has no one to answer a card, so a governed tool is hidden from the model — the same advertise
  // filter `plan` and a non-interactive chat use — instead of being offered and then refused.
  it('does not advertise governed tools to the model in a one-shot, though the agent is granted them', async () => {
    const governed = [
      'write_file',
      'edit_file',
      'run_command',
      'git_commit',
      'http_request',
      'web_search',
      'read_clipboard',
      'notify',
    ];
    writeFileSync(
      join(cwd, 'granted.agent.yaml'),
      `${AGENT_YAML.replace('  - read_file', ['read_file', ...governed].map((id) => `  - ${id}`).join('\n'))}`,
    );
    const resolver = scriptedResolver([textTurn('done')]);
    const provider = resolver.resolveProvider('anthropic');
    if (provider === undefined) throw new Error('missing scripted provider');
    const offered: string[][] = [];
    const { d } = deps('use your tools', {
      providers: {
        ...resolver,
        resolveProvider: (id) =>
          id === 'anthropic'
            ? {
                ...provider,
                stream: (request, options) => {
                  offered.push((request.tools ?? []).map((tool) => tool.name));
                  return provider.stream(request, options);
                },
              }
            : undefined,
      },
    });
    expect(
      await agentRunCommand(
        { agent: join(cwd, 'granted.agent.yaml'), input: [], allowMcpStdio: [] },
        d,
      ),
    ).toBe(EXIT_CODES.success);
    expect(offered).toHaveLength(1);
    // The read-only grant is still offered (the filter is not "no tools"), the governed ones are not.
    expect(offered[0]).toContain('read_file');
    for (const id of governed) expect(offered[0], id).not.toContain(id);
  });

  it.each([undefined, 2])(
    'uses the authored tool-round cap %s in a one-shot agent run',
    async (cap) => {
      const agent = join(cwd, 'reader.agent.yaml');
      writeFileSync(
        agent,
        cap === undefined ? AGENT_YAML : `${AGENT_YAML}\nlimits:\n  max_tool_turns: ${cap}\n`,
      );
      writeFileSync(join(cwd, 'fixture.txt'), 'synthetic content');
      const rounds = 17;
      const replies = Array.from({ length: rounds }, (_, index): StreamChunk[] => {
        const id = `read-${index}`;
        return [
          { type: 'tool_call_start', id, name: 'read_file' },
          { type: 'tool_call_delta', id, argsJsonDelta: '{"path":"fixture.txt"}' },
          { type: 'tool_call_end', id },
          {
            type: 'stop',
            stopReason: 'tool_use',
            usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
          },
        ];
      });
      const { d, out } = deps('read the fixture', {
        json: true,
        providers: scriptedResolver([...replies, textTurn('done')]),
      });
      await agentRunCommand({ agent, input: [], allowMcpStdio: [] }, d);
      const events = parseNdjson<{ type: string; stopReason?: string; error?: { code?: string } }>(
        out(),
      );
      expect(events.filter((event) => event.type === 'agent:tool_call')).toHaveLength(
        cap ?? rounds,
      );
      const completed = events.find((event) => event.type === 'session:turn_completed');
      expect(completed).toMatchObject(
        cap === undefined ? { stopReason: 'stop' } : { error: { code: 'turn_limit' } },
      );
    },
  );

  it('a PLAIN-mode failed turn shows the bare code, NOT a session-continuity hint (2.5.H — one-shot)', async () => {
    // The one-shot cancels its session in `finally`, so the chat recovery hints ("the session is still active",
    // `/compact`, resend) would be FALSE here — the plain printer must suppress them (recoveryHints=false).
    // The turn is made to fail the way a model that keeps calling a tool that does not exist does: four rounds in
    // a row in which nothing runs exhaust the three-round correction budget (ADR-0131) → `tool_failed`.
    writeFileSync(join(cwd, 'reader.agent.yaml'), AGENT_YAML);
    const missingCall = (id: string): StreamChunk[] => [
      { type: 'tool_call_start', id, name: 'no_such_tool' },
      { type: 'tool_call_end', id },
      {
        type: 'stop',
        stopReason: 'tool_use',
        usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
      },
    ];
    const { d, out } = deps('write a file', {
      json: false, // PLAIN mode — the surface that shares makePlainPrinter
      providers: scriptedResolver([
        missingCall('c1'),
        missingCall('c2'),
        missingCall('c3'),
        missingCall('c4'),
      ]),
    });
    await agentRunCommand(
      { agent: join(cwd, 'reader.agent.yaml'), input: [], allowMcpStdio: [] },
      d,
    );
    expect(out()).toContain('[turn failed: tool_failed]'); // the code IS shown
    expect(out()).not.toContain('session is still active'); // …but no session-continuity hint on a one-shot
  });

  it('an MCP-declaring agent: surfaces dropped tools to stderr and tears the connection down after the turn (2.R)', async () => {
    // The one-shot's OWN command-level MCP wiring: surfaceMcpSkipped (→ stderr, not the --json stdout) + the
    // closeMcp teardown in the finally. Drives the REAL buildChatSession over a fake connection (no spawn).
    writeFileSync(
      join(cwd, 'mcp.agent.yaml'),
      // `node` rather than a placeholder: the consent gate resolves the declared command against the ambient
      // PATH before deciding, so a name that resolves nowhere is a correct refusal about the wrong thing.
      // The connection is still fake — nothing spawns — and the grant is pre-authorized by digest below.
      `${AGENT_YAML}\nmcp_servers:\n  - id: fs\n    transport: stdio\n    command: node`,
    );
    let closed = 0;
    const conn: McpConnection = {
      listTools: () =>
        Promise.resolve([
          { name: 'read', inputSchema: { type: 'object' } },
          { name: 'danger', inputSchema: { type: 'object' } },
        ]),
      callTool: () => Promise.resolve({ content: [], isError: false }),
      close: () => {
        closed += 1;
        return Promise.resolve();
      },
    };
    const { d, out, err } = deps('go', { providers: scriptedResolver([textTurn('done')]) });
    const buildSession: typeof buildChatSession = (o) =>
      buildChatSession({
        ...o,
        // The gate's own behaviour is pinned in `mcp-consent-gate.test.ts`; this test is about MCP routing
        // and teardown, so it supplies a gate that decides nothing rather than a real binary and a real grant.
        consentGate: () => Promise.resolve(new Map()),
        startMcpClient: () =>
          realStartMcpClient([
            { id: 'fs', toolsAllowlist: ['read'], open: () => Promise.resolve(conn) },
          ]),
      });
    const code = await agentRunCommand(
      { agent: join(cwd, 'mcp.agent.yaml'), input: [], allowMcpStdio: [] },
      { ...d, buildSession },
    );
    expect(code).toBe(EXIT_CODES.success);
    expect(err()).toContain("MCP tool 'danger'"); // the allowlist-dropped tool note went to stderr
    expect(out()).not.toContain('danger'); // …never to stdout (the --json stream stays pure)
    expect(closed).toBe(1); // the connection was torn down once, after the turn (finally)
  });

  it('emits a pure NDJSON session stream under --json (no human chrome, no key leak)', async () => {
    const wire = captureAnthropicTextTurns(['reply']);
    vi.stubGlobal('fetch', wire.fetch);
    const { d, out, err } = deps('hi', { json: true, providers: wire.resolver() });
    try {
      expect(await agentRunCommand({ agent: agentPath(), input: [], allowMcpStdio: [] }, d)).toBe(
        EXIT_CODES.success,
      );
    } finally {
      vi.unstubAllGlobals();
    }
    // Every stdout line is a valid SessionEvent object (parseNdjson throws on a leaked human line).
    const types = parseNdjson<{ type: string }>(out()).map((e) => e.type);
    expect(types[0]).toBe('session:started'); // the subscription is wired before start() — first line
    expect(types).toContain('session:turn_completed');
    expect(types).not.toContain('session:context_loaded');
    expect(wire.bodies).toHaveLength(1);
    const [body] = wire.bodies;
    if (body === undefined) throw new Error('Expected the SDK request body');
    // Captured through the built one-shot command and installed SDK on pre-U1 commit 73408b49.
    expect(createHash('sha256').update(body).digest('hex')).toBe(
      '3fa432029b83b385387bbe5ef568be32d557a490887ddb0f789298e08291e37c',
    );
    expect(types.at(-1)).toBe('session:cancelled'); // the finally's cancel() flushes the terminal BEFORE unsubscribe
    expect(err()).not.toContain('session:'); // no event leaks onto stderr
    expect(out()).not.toContain('test-key'); // the dummy provider key never reaches the stream
  });

  it('--json + a tool-calling --fixture cassette replays the tool loop, offline, with no key leak', async () => {
    // A 2-call cassette: a tool_use turn (forcing a 2nd stream() call) then the text turn. Drives the full
    // replay through the fail-closed tool host; the NDJSON stream carries agent:tool_call and the answer.
    const toolCassette = {
      schema_version: '2.0',
      provider: 'anthropic',
      model: 'claude-sonnet-4-6',
      calls: [
        [
          { type: 'tool_call_start', id: 'tc-1', name: 'read_file' },
          { type: 'tool_call_end', id: 'tc-1' },
          {
            type: 'stop',
            stopReason: 'tool_use',
            usage: { kind: 'complete', usage: { inputTokens: 4, outputTokens: 2 } },
          },
        ],
        [
          { type: 'text_delta', text: 'the answer' },
          {
            type: 'stop',
            stopReason: 'stop',
            usage: { kind: 'complete', usage: { inputTokens: 5, outputTokens: 3 } },
          },
        ],
      ],
    };
    writeFileSync(join(cwd, 'tool.json'), JSON.stringify(toolCassette));
    const { d, out } = deps('read it', { json: true }); // no providers ⇒ pure offline cassette path
    expect(
      await agentRunCommand(
        { agent: agentPath(), input: [], allowMcpStdio: [], fixture: 'tool.json' },
        d,
      ),
    ).toBe(EXIT_CODES.success);
    const types = parseNdjson<{ type: string }>(out()).map((e) => e.type);
    expect(types).toContain('agent:tool_call'); // the recorded tool call is replayed onto the stream
    expect(types).toContain('session:turn_completed');
    expect(out()).not.toContain('fixture-key'); // the cassette's offline marker never reaches the stream
  });

  it('--fixture takes precedence over an injected resolver (the cassette wins)', async () => {
    writeFileSync(join(cwd, 'c.json'), JSON.stringify(CASSETTE));
    // Pass BOTH a fixture and an injected resolver; the cassette must win (offline determinism beats the seam).
    const { d, out } = deps('hi', { providers: scriptedResolver([textTurn('INJECTED')]) });
    expect(
      await agentRunCommand(
        { agent: agentPath(), input: [], allowMcpStdio: [], fixture: 'c.json' },
        d,
      ),
    ).toBe(EXIT_CODES.success);
    expect(out()).toContain('cassette reply');
    expect(out()).not.toContain('INJECTED');
  });

  it('maps an under-recorded cassette (an unscripted stream call) to exit 1, never a crash', async () => {
    // A cassette with zero recorded calls: the first turn's stream() is unscripted ⇒ the replay throws ⇒ the
    // chain classifies it into a turn error ⇒ the command RESOLVES to exit 1 (it must not reject/crash).
    writeFileSync(join(cwd, 'empty.json'), JSON.stringify({ ...CASSETTE, calls: [] }));
    const { d } = deps('hi', {});
    expect(
      await agentRunCommand(
        { agent: agentPath(), input: [], allowMcpStdio: [], fixture: 'empty.json' },
        d,
      ),
    ).toBe(EXIT_CODES.workflowFailed);
  });

  it('replays a --fixture cassette deterministically with NO providers injected (offline)', async () => {
    writeFileSync(join(cwd, 'c.json'), JSON.stringify(CASSETTE));
    const { d, out } = deps('anything', {}); // no providers ⇒ the cassette resolver is built from the file
    expect(
      await agentRunCommand(
        { agent: agentPath(), input: [], allowMcpStdio: [], fixture: 'c.json' },
        d,
      ),
    ).toBe(EXIT_CODES.success);
    expect(out()).toContain('cassette reply'); // the recorded chunks were replayed
  });

  it.each([
    { name: 'positive', inputTokens: 1000, outputTokens: 1000, expected: 1_800_000 },
    { name: 'explicit zero', inputTokens: 0, outputTokens: 0, expected: 0 },
  ])('publishes the acknowledged hidden owner total for $name usage', async (sample) => {
    writeFileSync(
      join(cwd, 'accounted.json'),
      JSON.stringify({
        ...CASSETTE,
        calls: [
          [
            { type: 'text_delta', text: 'offline accounted reply' },
            {
              type: 'stop',
              stopReason: 'stop',
              usage: {
                kind: 'complete',
                usage: { inputTokens: sample.inputTokens, outputTokens: sample.outputTokens },
              },
            },
          ],
        ],
      }),
    );
    const { d, out, err } = deps('private-accounting-prompt', { json: true });
    expect(
      await agentRunCommand(
        { agent: agentPath(), input: [], allowMcpStdio: [], fixture: 'accounted.json' },
        d,
      ),
    ).toBe(EXIT_CODES.success);
    const events = parseNdjson<Record<string, unknown>>(out());
    const actual = events.filter((event) => event['type'] === 'cost:updated');
    expect(actual).toHaveLength(1);
    expect(actual[0]).toMatchObject({
      costMicrocents: sample.expected,
      cumulativeCostMicrocents: sample.expected,
      cumulativeUnpricedCalls: 0,
      usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
    });
    for (const type of ['session:turn_completed', 'session:cancelled']) {
      const boundary = events.filter((event) => event['type'] === type);
      expect(boundary).toHaveLength(1);
      expect(boundary[0]).toMatchObject({
        cumulativeCostMicrocents: sample.expected,
        cumulativeUnpricedCalls: 0,
        usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
      });
    }
    expect(err()).toBe('');
    const opened = openSessionStore(home);
    try {
      const rows = opened.db.$client
        .prepare('SELECT id, total_cost_microcents FROM agent_sessions')
        .all();
      expect(rows).toHaveLength(1);
      const row = rows[0];
      if (!isRecord(row) || typeof row['id'] !== 'string') throw new Error('missing hidden owner');
      expect(row['total_cost_microcents']).toBe(sample.expected);
      const snapshot = opened.store.loadSessionCostBreakdown(row['id']);
      expect(snapshot.totalCostMicrocents).toBe(sample.expected);
      expect(snapshot.rows).toHaveLength(1);
      expect(snapshot.rows[0]).toMatchObject({
        costMicrocents: sample.expected,
        callCount: 1,
        unpricedCalls: 0,
      });
      expect(snapshot.coverage).toEqual({
        unverified: false,
        pendingInvocations: 0,
        unknownCalls: 0,
      });
      expect(opened.store.loadSession(row['id'])).toBeUndefined();
      expect(opened.store.loadFull(row['id'])).toBeUndefined();
      expect(opened.store.loadMessages(row['id'])).toEqual([]);
      expect(opened.store.listSessions()).toEqual([]);
      expect(
        JSON.stringify(opened.db.$client.prepare('SELECT * FROM agent_sessions').all()),
      ).not.toContain('private-accounting-prompt');
    } finally {
      opened.close();
    }
  });

  it('maps a turn failure to exit 1 (the turn outcome, not the command shell)', async () => {
    const { d } = deps('hi', { providers: unresolvedResolver() }); // every turn settles as an internal error
    expect(await agentRunCommand({ agent: agentPath(), input: [], allowMcpStdio: [] }, d)).toBe(
      EXIT_CODES.workflowFailed,
    );
  });

  it('flushes session:cancelled as the LAST --json event even on a turn error (terminal before unsubscribe)', async () => {
    // A failing turn under --json must still terminate the NDJSON stream: the finally's cancel() runs before
    // unsubscribe, so the recorded error event rides the stream and session:cancelled is the final line.
    const { d, out, err } = deps('hi', { json: true, providers: unresolvedResolver() });
    expect(await agentRunCommand({ agent: agentPath(), input: [], allowMcpStdio: [] }, d)).toBe(
      EXIT_CODES.workflowFailed,
    );
    const types = parseNdjson<{ type: string }>(out()).map((e) => e.type);
    expect(types).toContain('session:turn_completed'); // the classified error rides the stream as an event
    expect(types.at(-1)).toBe('session:cancelled'); // the terminal is the last line, not dropped
    expect(err()).not.toContain('turn failed:'); // under --json the human stderr detail stays suppressed
  });

  it('attaches a no-op conservative writer, so a capped one-shot is not failed by its own barrier (#W15-21)', async () => {
    // ADR-0074 §4: `agent run` opens no session store, so a conservative commitment has nowhere durable to go.
    // Without the explicit no-op writer, every commitment REJECTS — the governor marks the session
    // durability-broken and §2's barrier fails the turn, for a session nobody was ever going to resume.
    // Deleting that one line silently broke every capped `agent run` and left the whole suite green.
    //
    // The cap is large enough that nothing legitimately trips it. Since ADR-0082 there are TWO ways this
    // turn can fail rather than one — the truncated stream is now a classified `provider_unavailable`
    // failure, where it used to be a usage-less success — so the assertion is on WHICH failure, not on
    // success. A durability failure surfaces as `internal`; that is the one the no-op writer prevents, and
    // the one a break-verify (deleting the writer) brings back.
    // The cap is a PROJECT-layer `[chat]` key (`resolve.ts` reads it from project.toml/workspace.toml).
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    writeFileSync(
      join(cwd, '.relavium', 'project.toml'),
      '[chat]\nmax_cost_microcents = 1000000000\n',
    );
    // A stream that ends WITHOUT a stop chunk carries no usage — the "provider may already have billed but
    // returned nothing accountable" case that makes the governor hold a conservative commitment. A plain
    // `textTurn` carries usage, makes no commitment, and leaves this test vacuous (verified, not assumed).
    const noUsageTurn: StreamChunk[] = [{ type: 'text_delta', text: 'done' }];
    // **Asserted on the GOVERNOR, not on the surfaced error.** A first rewrite checked that stderr named no
    // durability failure — and a review measured it vacuous: deleting the writer left the test green,
    // because the barrier only runs before a NEXT egress admission and a one-shot turn with a single failed
    // attempt never reaches one. The retained commitment failure is real either way; it simply has nowhere
    // to surface. So the test reads the state the writer exists to protect.
    let flush: (() => Promise<void>) | undefined;
    const { d, out } = deps('go', {
      providers: scriptedResolver([noUsageTurn]),
      onBuilt: (built) => {
        flush = built.governor?.flushBudgetCommitments;
      },
    });

    // Exit 1 is the truncated stream — the EXPECTED failure since ADR-0082, and not the one under test.
    expect(await agentRunCommand({ agent: agentPath(), input: [], allowMcpStdio: [] }, d)).toBe(
      EXIT_CODES.workflowFailed,
    );
    expect(out()).toContain('done'); // the text emitted before the cut still reached the user

    // THE assertion, on the barrier the writer exists to keep passable. Without the no-op writer every
    // commitment REJECTS, the governor marks the session durability-broken, and this barrier — §2's, the
    // one a NEXT turn would await — throws the retained failure. The one-shot never reaches a next turn,
    // which is exactly why the previous rewrite could not see the difference and this one asks directly.
    expect(flush).toBeDefined();
    await expect(flush?.()).resolves.toBeUndefined();
  });

  it('sends named plaintext with literal stdin in the user role and excludes it from NDJSON', async () => {
    writeFileSync(
      agentPath(),
      AGENT_YAML.replace('You are a coder.', '"Summarize for {{ctx.focus}}"') +
        '\nsession_context:\n  focus: accessibility\nmemory:\n  type: none\n',
    );
    const wire = captureAnthropicTextTurns(['reply']);
    vi.stubGlobal('fetch', wire.fetch);
    const { d, out, err } = deps('task {{ctx.topic}}', {
      json: true,
      providers: wire.resolver(),
      onBuilt: (built) => expect(built.context.variables).toBeUndefined(),
    });
    try {
      expect(
        await agentRunCommand(
          {
            agent: agentPath(),
            input: ['topic=invocation-marker=value', 'empty='],
            allowMcpStdio: [],
          },
          d,
        ),
      ).toBe(EXIT_CODES.success);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(wire.requests).toHaveLength(1);
    const request = wire.requests[0];
    expect(request?.system).toBe('Summarize for accessibility');
    expect(request?.messages[0]?.role).toBe('user');
    expect(JSON.stringify(request?.messages)).toContain('task {{ctx.topic}}');
    expect(JSON.stringify(request?.messages)).toContain('invocation-marker=value');
    expect(out() + err()).not.toContain('invocation-marker');
    expect(parseNdjson<{ type: string }>(out()).map((e) => e.type)).not.toContain(
      'session:context_loaded',
    );
  });

  it.each([
    ['x'],
    ['bad.name=value'],
    ['x=first', 'x=second'],
    ['focus=private-marker'],
    ['long=' + 'x'.repeat(4097)],
  ])(
    'refuses inadmissible named arguments before stdin or key resolution: %j',
    async (...input) => {
      writeFileSync(agentPath(), AGENT_YAML + '\nsession_context:\n  focus: accessibility\n');
      const { d, err } = deps('hi');
      const resolveKeys = vi.fn();
      await expect(
        agentRunCommand(
          { agent: agentPath(), input, allowMcpStdio: [] },
          { ...d, resolveKeys, io: { ...d.io, stdinIsTty: true } },
        ),
      ).rejects.toThrow();
      expect(resolveKeys).not.toHaveBeenCalled();
      expect(err()).not.toContain('finish with [Ctrl+D]');
      expect(err()).not.toContain('private-marker');
    },
  );

  it('rejects an empty stdin prompt as a clean exit-2 fault', async () => {
    const { d } = deps('   ', { providers: scriptedResolver([]) });
    await expect(
      agentRunCommand({ agent: agentPath(), input: [], allowMcpStdio: [] }, d),
    ).rejects.toThrow(/no input message/);
  });

  it('rejects an unknown agent as a clean exit-2 (typed invalid_invocation) fault', async () => {
    const { d } = deps('hi', { providers: scriptedResolver([textTurn('x')]) });
    let thrown: unknown;
    await agentRunCommand(
      { agent: join(cwd, 'ghost.agent.yaml'), input: [], allowMcpStdio: [] },
      d,
    ).catch((e) => {
      thrown = e;
    });
    expect(isCliError(thrown)).toBe(true); // a typed CliError (exit 2), not a raw provider/parse crash
    expect(isCliError(thrown) && thrown.code).toBe('invalid_invocation'); // pins exit 2, not exit 1
  });

  it('rejects a bad --fixture cassette as a clean exit-2 fault', async () => {
    writeFileSync(join(cwd, 'bad.json'), '{ not json');
    const { d } = deps('hi', {});
    await expect(
      agentRunCommand({ agent: agentPath(), input: [], allowMcpStdio: [], fixture: 'bad.json' }, d),
    ).rejects.toThrow(/not valid JSON/);
  });
});

describe('readAllStdin (2.Q)', () => {
  it('decodes a multi-byte UTF-8 character split ACROSS a chunk boundary (StringDecoder buffering)', async () => {
    // Split the UTF-8 bytes of a multi-byte string mid-character into two Buffers; a per-chunk decode would
    // mangle the boundary char into replacement chars (�), the StringDecoder buffers it across writes.
    const bytes = Buffer.from('şağ🚀', 'utf8');
    const mid = Math.floor(bytes.length / 2);
    const stream = Readable.from([bytes.subarray(0, mid), bytes.subarray(mid)]);
    expect(await readAllStdin(stream)).toBe('şağ🚀');
  });

  it('reads a string-yielding stream (the test fallback) verbatim', async () => {
    expect(await readAllStdin(Readable.from(['hel', 'lo']))).toBe('hello');
  });
});
