import { AUTO_RISKS_VERSION } from '@relavium/shared';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient, createSessionStore, runMigrations, type DbClient } from '@relavium/db';
import type { SessionTurnPolicy } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatHttpInvocation } from '../chat/chat-http.js';
import { buildChatSession, buildResumedChatSession } from '../chat/session-host.js';
import { assertStartingModeDispatch, type ChatModeSelection } from '../chat/starting-mode.js';
import * as osKeychain from '../secrets/os-keychain.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { scriptedResolver, textTurn } from '../chat/test-support.js';
import { captureIo } from '../test-support.js';
import { chatCommand, chatResumeCommand, type ChatCommandDeps, type ChatDriver } from './chat.js';

const inertTerminal = {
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

describe('standalone starting mode construction', () => {
  let cwd: string;
  let home: string;
  let client: DbClient;
  const saved = new Map<string, string | undefined>();
  beforeEach(() => {
    cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-start-mode-work-')));
    home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-start-mode-home-')));
    for (const key of ['HOME', 'USERPROFILE']) {
      saved.set(key, process.env[key]);
      process.env[key] = home;
    }
    client = createClient(':memory:');
    runMigrations(client.db);
  });
  afterEach(() => {
    client.sqlite.close();
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function writeGlobal(mode: string): void {
    mkdirSync(join(home, '.relavium'), { recursive: true });
    writeFileSync(
      join(home, '.relavium', 'config.toml'),
      // The operator has accepted `auto`'s risks (ADR-0174 §3), so a configured `auto` is one the tests below can observe; the acceptance itself is
      // covered by starting-mode-acceptance.test.ts.
      `[preferences]\nauto_risks_accepted = ${String(AUTO_RISKS_VERSION)}\ndefault_mode = "${mode}"\n`,
    );
  }
  function writeProject(mode: string): void {
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    writeFileSync(join(cwd, '.relavium', 'project.toml'), `[chat]\ndefault_mode = "${mode}"\n`);
  }
  function dependencies(drive: ChatDriver, interactive = true) {
    const { io, err } = captureIo();
    let id = 0;
    const store = createSessionStore(client.db);
    const freshModes: string[] = [];
    const registrations: Parameters<typeof buildChatSession>[0]['mcpRegistrations'][] = [];
    const resumedModes: string[] = [];
    const selections: ChatModeSelection[] = [];
    const agentGrants: string[][] = [];
    const modelOrigins: (string | undefined)[] = [];
    const policies: (() => SessionTurnPolicy | undefined)[] = [];
    const d: ChatCommandDeps = {
      ...inertTerminal,
      io: { ...io, stdoutIsTty: interactive, stdinIsTty: interactive },
      global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
      providers: scriptedResolver([]),
      openSessionStore: () => ({ store, db: client.db, close: () => undefined }),
      uuid: () => `starting-mode-${id++}`,
      drive,
      buildSession: async (options) => {
        freshModes.push(options.startingMode?.mode ?? 'missing');
        registrations.push(options.mcpRegistrations);
        if (options.startingMode !== undefined) selections.push(options.startingMode);
        const built = await buildChatSession(options);
        agentGrants.push([...(built.agent.tools ?? [])]);
        modelOrigins.push(built.modelOrigin);
        const observer = vi.spyOn(built.session, 'setTurnPolicy');
        policies.push(() => observer.mock.calls.at(-1)?.[0]);
        return built;
      },
      buildResumedSession: async (options) => {
        resumedModes.push(options.startingMode?.mode ?? 'missing');
        registrations.push(options.mcpRegistrations);
        if (options.startingMode !== undefined) selections.push(options.startingMode);
        const built = await buildResumedChatSession(options);
        agentGrants.push([...(built.agent.tools ?? [])]);
        modelOrigins.push(built.modelOrigin);
        const observer = vi.spyOn(built.session, 'setTurnPolicy');
        policies.push(() => observer.mock.calls.at(-1)?.[0]);
        return built;
      },
    };
    return {
      d,
      err,
      freshModes,
      resumedModes,
      policies,
      selections,
      agentGrants,
      modelOrigins,
      registrations,
    };
  }

  it.each([false, true])(
    'settles superseded construction without waiting on its own owner (owned=%s)',
    async (owned) => {
      writeGlobal('ask');
      const begin = vi.spyOn(ChatHttpInvocation.prototype, 'begin');
      const drive = vi.fn<ChatDriver>();
      const close = vi.fn(() => Promise.resolve());
      const f = dependencies(drive);
      const lifetime = invocationFixture();
      await expect(
        chatCommand(
          { agent: undefined },
          {
            ...f.d,
            ...(owned ? { invocation: lifetime.invocation } : {}),
            buildSession: async (options) => {
              const built = await buildChatSession(options);
              const current: unknown = begin.mock.contexts.at(-1);
              if (!(current instanceof ChatHttpInvocation)) throw new Error('No active invocation');
              current.begin(cwd);
              return { ...built, closeMcp: close };
            },
          },
        ),
      ).rejects.toThrow('superseded');
      expect(close).toHaveBeenCalledOnce();
      expect(drive).not.toHaveBeenCalled();
      expect(lifetime.registry.activeOwners).toBe(0);
    },
  );

  it.each(
    ['/export', '/workflows', '/doctor'].flatMap((command) =>
      ['plan', 'invalid', 'auto'].map((observed) => ({ command, observed })),
    ),
  )(
    'revokes configured auto after $command observes $observed, preserving explicit current choice',
    async ({ command, observed }) => {
      vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
        get: () => null,
        set: () => undefined,
        delete: () => false,
      });
      writeGlobal('auto');
      let retainedFailure: Error | undefined;
      let explicitFailure: Error | undefined;
      let stoppedAfterObservation = true;
      const refusal = (guard: () => void): Error | undefined => {
        try {
          guard();
          return undefined;
        } catch (cause) {
          if (cause instanceof Error) return cause;
          throw new Error('Unexpected non-Error dispatch refusal');
        }
      };
      const f = dependencies(async (ctx) => {
        ctx.startSession();
        const selection = f.selections[0];
        const originalConfirm = f.policies[0]?.()?.confirm;
        if (selection === undefined || originalConfirm === undefined)
          throw new Error('Missing actual retained auto policy');
        const guarded = new Set(['write_file']);
        const assertOriginal = () =>
          assertStartingModeDispatch(selection.authority, originalConfirm, 'write_file', guarded);
        expect(assertOriginal).not.toThrow();
        writeGlobal(observed);
        await ctx.processLine(command);
        stoppedAfterObservation = ctx.shouldStop();
        retainedFailure = refusal(assertOriginal);
        ctx.onModeChange?.('auto');
        const explicitConfirm = f.policies[0]?.()?.confirm;
        if (explicitConfirm === undefined) throw new Error('Missing explicit current-mode policy');
        explicitFailure = refusal(() =>
          assertStartingModeDispatch(selection.authority, explicitConfirm, 'write_file', guarded),
        );
        return { kind: 'exit' };
      });
      expect(
        await chatCommand(
          { agent: undefined },
          { ...f.d, invocation: invocationFixture().invocation },
        ),
      ).toBe(4);
      // Assert the exact in-host observation after owned teardown; assertion failures are not host faults.
      expect(stoppedAfterObservation).toBe(false);
      if (observed === 'auto') expect(retainedFailure).toBeUndefined();
      else
        expect(() => {
          if (retainedFailure !== undefined) throw retainedFailure;
        }, 'W2_STARTUP_LIVE_CONFIG_OBSERVATION').toThrow('revoked');
      // An explicit `auto` is the person's own choice and survives a later file change, but it needs the operator's acceptance, which is read again
      // when it is asked for (ADR-0174 §3): a file that can no longer be read proves none, so that request is refused and the revoked policy stays.
      if (observed === 'invalid')
        expect(() => {
          if (explicitFailure !== undefined) throw explicitFailure;
        }).toThrow('revoked');
      else expect(explicitFailure).toBeUndefined();
    },
  );

  it('applies the configured mode to the first interactive footer and session policy', async () => {
    writeGlobal('auto');
    const footer: string[] = [];
    const drive: ChatDriver = async (ctx) => {
      footer.push(ctx.store.getSnapshot().mode);
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      return { kind: 'exit' };
    };
    const { d, freshModes, policies } = dependencies(drive);
    await chatCommand({ agent: undefined }, d);
    expect(freshModes).toEqual(['auto']);
    expect(footer).toEqual(['auto']);
    const policy = policies[0]?.();
    expect(policy?.advertise?.('write_file')).toBe(true);
    expect(policy?.advertise?.('http_request')).toBe(false);
    expect(policy?.confirm).toBeTypeOf('function');
    await expect(
      policy?.confirm?.({
        toolId: 'write_file',
        action: 'fs_write',
        preview: { path: 'notes.md' },
        unredactedPreview: { path: 'notes.md' },
      }),
    ).resolves.toEqual({ outcome: 'approve' });
  });

  it('re-reads the workspace at construction after the initial config snapshot', async () => {
    writeGlobal('ask');
    const footer: string[] = [];
    const { d, freshModes, policies } = dependencies(async (ctx) => {
      footer.push(ctx.store.getSnapshot().mode);
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      return { kind: 'exit' };
    });
    await chatCommand(
      { agent: undefined },
      {
        ...d,
        resolveKeys: () => {
          writeProject('plan');
          return {};
        },
      },
    );
    expect(freshModes).toEqual(['plan']);
    expect(footer).toEqual(['plan']);
    expect(policies[0]?.()?.advertise?.('write_file')).toBe(false);
  });

  it('rejects a shadowed invalid repository auto before constructing a session', async () => {
    writeGlobal('ask');
    writeProject('plan');
    writeFileSync(join(cwd, '.relavium', 'workspace.toml'), '[chat]\ndefault_mode = "auto"\n');
    const { d, freshModes } = dependencies(() => Promise.resolve({ kind: 'exit' }));
    await expect(chatCommand({ agent: undefined }, d)).rejects.toThrow();
    expect(freshModes).toEqual([]);
  });

  it.each(['plain', 'json'] as const)(
    'forces %s startup to ask even when the global default is auto',
    async (surface) => {
      writeGlobal('auto');
      const footer: string[] = [];
      const observed: (SessionTurnPolicy | undefined)[] = [];
      let readPolicy: () => SessionTurnPolicy | undefined = () => undefined;
      const drive: ChatDriver = async (ctx) => {
        footer.push(ctx.store.getSnapshot().mode);
        observed.push(readPolicy());
        ctx.startSession();
        await ctx.onActivated?.(() => !ctx.shouldStop());
        ctx.onModeChange?.('auto');
        footer.push(ctx.store.getSnapshot().mode);
        observed.push(readPolicy());
        await ctx.processLine('/mode auto');
        footer.push(ctx.store.getSnapshot().mode);
        observed.push(readPolicy());
        await ctx.processLine('/mode accept-edits');
        footer.push(ctx.store.getSnapshot().mode);
        observed.push(readPolicy());
        ctx.onModeChange?.('plan'); // the next-mode/cycle callback uses the same live control
        footer.push(ctx.store.getSnapshot().mode);
        observed.push(readPolicy());
        return { kind: 'exit' };
      };
      const { d, err, freshModes, policies } = dependencies(drive, surface === 'json');
      readPolicy = () => policies[0]?.();
      await chatCommand(
        { agent: undefined },
        { ...d, global: { ...d.global, json: surface === 'json' } },
      );
      expect(freshModes).toEqual(['ask']);
      expect(footer).toEqual(['ask', 'ask', 'ask', 'ask', 'ask']);
      expect(observed).toHaveLength(5);
      for (const policy of observed) {
        expect(policy?.advertise?.('write_file')).toBe(false);
        await expect(
          policy?.confirm?.({
            toolId: 'write_file',
            action: 'fs_write',
            preview: { path: 'notes.md' },
            unredactedPreview: { path: 'notes.md' },
          }),
        ).resolves.toMatchObject({ outcome: 'reject' });
      }
      expect(err().match(/mode: ask/g)).toHaveLength(2);
      expect(err()).not.toContain('mode: auto');
      expect(err()).not.toContain('mode: accept edits');
    },
  );

  it.each(['auto', 'invalid-mode'])(
    'strictly rejects unsupported repository mode %s',
    async (mode) => {
      writeGlobal('ask');
      writeProject(mode);
      const { d, freshModes } = dependencies(() => Promise.resolve({ kind: 'exit' }));
      await expect(chatCommand({ agent: undefined }, d)).rejects.toThrow();
      expect(freshModes).toEqual([]);
    },
  );

  it.each(['fresh', 'resume'])(
    'captures the latest financial and worker limits after %s preflight without replacing the selected model',
    async (operation) => {
      const path = join(home, '.relavium', 'config.toml');
      writeGlobal('ask');
      appendFileSync(path, 'default_model="claude-opus-4-8"\n');
      if (operation === 'resume') {
        const seed = dependencies(async (ctx) => {
          ctx.startSession();
          await ctx.onActivated?.(() => !ctx.shouldStop());
          return { kind: 'exit' };
        });
        await chatCommand({ agent: undefined }, seed.d);
      }
      const expected = {
        chat_max_cost_microcents: 900_000_000,
        delegation_child_max_cost_microcents: 100_000_000,
        delegation_child_max_total_tokens: 15,
      };
      const run = dependencies(async (ctx) => {
        ctx.startSession();
        await ctx.onActivated?.(() => !ctx.shouldStop());
        expect(ctx.settings?.effort?.model()).toBe('claude-opus-4-8');
        // Remove the saved controls before starting a worker. The active driver keeps them.
        writeGlobal('ask');
        expect(ctx.settings?.operator?.activeBudgets).toEqual(expected);
        const delegates = ctx.delegationHost?.delegates;
        const launched = await delegates?.delegateTask({
          name: 'Reader',
          task: 'Summarize the folder',
          tools: ['list_directory'],
        });
        expect(launched?.status).toBe('accepted');
        if (launched?.status !== 'accepted') throw new Error('Worker launch failed');
        const id = launched.worker.id;
        expect(await delegates?.delegationStatus([id], 5000)).toMatchObject([
          { worker: { status: 'completed', tokens: { input: 10, output: 5 } } },
        ]);
        const followUp = await delegates?.delegationControl({
          action: 'send',
          id,
          message: 'again',
        });
        expect(followUp?.status === 'refused' && followUp.reason).toContain('15 of 15 tokens');
        return { kind: 'exit' };
      });
      const buildSession = vi.fn(buildChatSession);
      const buildResumedSession = vi.fn(buildResumedChatSession);
      const options = {
        ...run.d,
        providers: scriptedResolver([textTurn('worker'), textTurn('synthesis')]),
        buildSession,
        buildResumedSession,
        resolveKeys: () => {
          writeGlobal('ask');
          appendFileSync(
            path,
            'default_model="claude-opus-5-5"\n' +
              Object.entries(expected)
                .map(([key, value]) => `${key}=${value}\n`)
                .join(''),
          );
          return {};
        },
      };
      if (operation === 'fresh') await chatCommand({ agent: undefined }, options);
      else await chatResumeCommand({ sessionId: 'starting-mode-0' }, options);
      const root = operation === 'fresh' ? buildSession : buildResumedSession;
      expect(root.mock.calls[0]?.[0].chat.maxCostMicrocents).toBe(
        expected.chat_max_cost_microcents,
      );
      expect(buildSession.mock.calls.at(-1)?.[0].chat).toMatchObject({
        maxCostMicrocents: expected.delegation_child_max_cost_microcents,
        strictCostCap: true,
        onExceed: 'fail',
        delegationChildMaxTotalTokens: 15,
      });
    },
  );

  it('refreshes budgets on clear and model switch, including removing a prior limit', async () => {
    const path = join(home, '.relavium', 'config.toml');
    writeGlobal('ask');
    appendFileSync(path, 'default_model="claude-opus-4-8"\ndelegation_child_max_total_tokens=15\n');
    let mount = 0;
    const { d } = dependencies(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      const active = ctx.settings?.operator?.activeBudgets;
      expect(active).toBeDefined();
      if (++mount === 1) {
        expect(active?.delegation_child_max_total_tokens).toBe(15);
        writeGlobal('ask');
        appendFileSync(
          path,
          'default_model="claude-opus-5-5"\ndelegation_child_max_total_tokens=30\n',
        );
        return { kind: 'clear' };
      }
      if (mount === 2) {
        expect(ctx.settings?.effort?.model()).toBe('claude-opus-4-8');
        expect(active?.delegation_child_max_total_tokens).toBe(30);
        writeGlobal('ask');
        ctx.onReseat?.({ modelId: 'claude-opus-5-5', provider: 'anthropic' });
        return { kind: ctx.stopReason() };
      }
      expect(ctx.settings?.effort?.model()).toBe('claude-opus-5-5');
      expect(active?.delegation_child_max_total_tokens).toBeUndefined();
      return { kind: 'exit' };
    });
    await chatCommand({ agent: undefined }, d);
    expect(mount).toBe(3);
  });

  it.each(['clear', 'reseat'])('uses current registrations on %s', async (operation) => {
    writeGlobal('ask');
    let turn = 0;
    const { d, registrations } = dependencies(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      if (++turn > 1) return { kind: 'exit' };
      appendFileSync(
        join(home, '.relavium', 'config.toml'),
        '\n[[mcp_servers]]\nname="fixture"\ntransport="stdio"\ncommand="fixture"\ndisabled=true\n',
      );
      if (operation === 'clear') return { kind: 'clear' };
      ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
      return { kind: ctx.stopReason() };
    });
    await chatCommand({ agent: undefined }, d);
    expect(registrations[1]).toMatchObject([{ name: 'fixture', disabled: true }]);
  });

  it('re-reads a narrower mode on clear and refuses a later file-only auto re-admission', async () => {
    writeGlobal('auto');
    const footer: string[] = [];
    const drive: ChatDriver = async (ctx) => {
      footer.push(ctx.store.getSnapshot().mode);
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      if (footer.length === 1) writeGlobal('plan');
      else writeGlobal('auto');
      return { kind: 'clear' };
    };
    const { d, err, freshModes, policies, selections } = dependencies(drive);
    await chatCommand({ agent: undefined }, d);
    expect(freshModes).toEqual(['auto', 'plan']);
    expect(footer).toEqual(['auto', 'plan']);
    expect(policies[1]?.()?.advertise?.('write_file')).toBe(false);
    expect(err()).toContain('could not start a new session after /clear');
    const initial = selections[0];
    expect(initial).toBeDefined();
    if (initial === undefined) throw new Error('missing initial selection');
    expect(() => initial.authority.assertDispatch(initial, 'write_file')).toThrow(/revoked/);
  });

  it('re-reads the workspace mode for a same-terminal model reseat', async () => {
    writeGlobal('ask');
    const footer: string[] = [];
    const drive: ChatDriver = async (ctx) => {
      footer.push(ctx.store.getSnapshot().mode);
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      if (footer.length === 1) {
        writeProject('plan');
        ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
      }
      return { kind: ctx.stopReason() };
    };
    const { d, freshModes, resumedModes, policies } = dependencies(drive);
    await chatCommand({ agent: undefined }, d);
    expect(freshModes).toEqual(['ask']);
    expect(resumedModes).toEqual(['plan']);
    expect(footer).toEqual(['ask', 'plan']);
    expect(policies[1]?.()?.advertise?.('write_file')).toBe(false);
  });

  it('keeps an explicit current auto choice distinct from a later file change', async () => {
    writeGlobal('plan');
    const footer: string[] = [];
    const drive: ChatDriver = async (ctx) => {
      ctx.startSession();
      footer.push(ctx.store.getSnapshot().mode);
      ctx.onModeChange?.('auto');
      writeGlobal('auto');
      footer.push(ctx.store.getSnapshot().mode);
      await ctx.onActivated?.(() => !ctx.shouldStop());
      return { kind: 'exit' };
    };
    const { d, policies, selections } = dependencies(drive);
    await chatCommand({ agent: undefined }, d);
    expect(footer).toEqual(['plan', 'auto']);
    const selected = selections[0];
    expect(selected?.origin).toBe('configured');
    await expect(
      policies[0]?.()?.confirm?.({
        toolId: 'write_file',
        action: 'fs_write',
        preview: { path: 'notes.md' },
        unredactedPreview: { path: 'notes.md' },
      }),
    ).resolves.toEqual({ outcome: 'approve' });
  });

  it('keeps an authored relavium-chat agent grant unchanged across fresh, clear and reseat', async () => {
    writeGlobal('plan');
    const agentPath = join(cwd, 'authored.agent.yaml');
    writeFileSync(
      agentPath,
      [
        'id: relavium-chat',
        'provider: anthropic',
        'model: claude-sonnet-4-6',
        'system_prompt: Authored agent.',
        'tools:',
        '  - read_file',
        '',
      ].join('\n'),
    );
    let calls = 0;
    const drive: ChatDriver = async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      calls += 1;
      if (calls === 1) return { kind: 'clear' };
      if (calls === 2) ctx.onReseat?.({ modelId: 'claude-opus-4-8', provider: 'anthropic' });
      return { kind: ctx.stopReason() };
    };
    const { d, freshModes, resumedModes, agentGrants, modelOrigins } = dependencies(drive);
    await chatCommand({ agent: agentPath }, d);
    expect(calls).toBe(3);
    expect(freshModes).toEqual(['plan', 'plan']);
    expect(resumedModes).toEqual(['plan']);
    expect(agentGrants).toEqual([['read_file'], ['read_file'], ['read_file']]);
    expect(modelOrigins).toEqual(['repository', 'repository', 'repository']);
  });

  it('applies a fresh workspace mode when resuming an existing session', async () => {
    writeGlobal('ask');
    const first = dependencies(async (ctx) => {
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      return { kind: 'exit' };
    });
    await chatCommand({ agent: undefined }, first.d);
    writeProject('plan');
    const footer: string[] = [];
    const resumed = dependencies(async (ctx) => {
      footer.push(ctx.store.getSnapshot().mode);
      ctx.startSession();
      await ctx.onActivated?.(() => !ctx.shouldStop());
      return { kind: 'exit' };
    });
    const elsewhere = join(home, 'elsewhere');
    mkdirSync(elsewhere);
    await chatResumeCommand(
      { sessionId: 'starting-mode-0' },
      { ...resumed.d, global: { ...resumed.d.global, cwd: elsewhere } },
    );
    expect(resumed.resumedModes).toEqual(['plan']);
    expect(footer).toEqual(['plan']);
    expect(resumed.policies[0]?.()?.advertise?.('write_file')).toBe(false);
  });
});
