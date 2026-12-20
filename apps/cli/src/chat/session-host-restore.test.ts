import { randomUUID } from 'node:crypto';
import { noInstructions } from '../instructions/options.js';
import { createCliInvocation } from '../process/invocation.js';
import { nativeProcessesForInvocation } from '../process/native-process-owner.js';
import type { PreEgressInfo } from '@relavium/core';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RunLoopInvariantError } from '@relavium/core';
import {
  buildServerToolDefs,
  startMcpClient as realStartMcpClient,
  type McpClient,
  type McpConnection,
} from '@relavium/mcp';
import type { Agent, AgentSessionRecord, SessionMessage } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';
import { SessionOutputStoreError } from '../engine/tool-host/session-output-store.js';
import type { LlmProvider, LlmRequest, StreamChunk } from '@relavium/llm';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { createChatModeControl } from '../commands/chat.js';
import { type ProviderResolver } from '../engine/providers.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { buildDefaultChatAgent, RECOGNISED_BUILT_IN_DEFINITIONS } from './default-agent.js';
import {
  buildChatSession as buildFreshSession,
  buildResumedChatSession as buildRestoredSession,
  swapAgentModel,
} from './session-host.js';
import { scriptedProvider, scriptedResolver, stop, textTurn, toolUseTurn } from './test-support.js';
import { createInMemoryEffectJournal } from '@relavium/core';
import { createDelegationPort } from '../delegation/port.js';
import { acceptanceStub } from './auto-acceptance.test-support.js';
import {
  buildResumedChatSession,
  callWithArgs,
  capturingResolver,
  EMPTY_CHAT,
  build,
  workflowRoot,
} from './session-host.test-support.js';

describe('buildResumedChatSession (2.N)', () => {
  it('takes private operator home from current host options rather than retained context', async () => {
    const operatorHomeDir = '/private-restored-home-canary';
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record(),
      messages: [],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('continued')]),
      operatorHomeDir,
      toolHost: {},
    });
    expect(built.operatorHomeDir).toBe(operatorHomeDir);
    expect(built.context).not.toHaveProperty('operatorHomeDir');
    await built.session.sendMessage('continue');
    built.session.cancel();
    expect(JSON.stringify(await built.recordedEvents)).not.toContain(operatorHomeDir);
  });

  const RESUME_AGENT = buildDefaultChatAgent('claude-sonnet-4-6');
  const ISO = '2026-06-25T00:00:00.000Z';

  const message = (seq: number, role: 'user' | 'assistant', text: string): SessionMessage => ({
    id: `m${seq}`,
    sessionId: 'sess-r',
    sequenceNumber: seq,
    role,
    content: [{ type: 'text', text }],
    timestamp: ISO,
  });

  const record = (overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord => ({
    id: 'sess-r',
    agentSlug: RESUME_AGENT.id,
    agentSnapshot: RESUME_AGENT,
    context: { workingDir: '/workspace', fsScopeTier: 'project' },
    status: 'ended',
    totalInputTokens: 10,
    totalOutputTokens: 5,
    totalCostMicrocents: 1234,
    totalConservativeMicrocents: 0,
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  });

  it('requires the saved native fallback destination when resuming a conversation', async () => {
    const savedDigest = 'a'.repeat(64);
    let currentDigest = savedDigest;
    const primary = scriptedProvider([textTurn('ready')], 'anthropic');
    const fallback = scriptedProvider([textTurn('fallback')], 'openai');
    const providers = {
      resolveProvider: (provider: string) =>
        provider === 'anthropic' ? primary : provider === 'openai' ? fallback : undefined,
      keyFor: () => 'test-key',
      endpointSha256: (provider: string) => (provider === 'openai' ? currentDigest : undefined),
    };
    const agent: Agent = {
      ...RESUME_AGENT,
      fallback_chain: [{ provider: 'openai', model: 'gpt-4o', max_attempts: 1 }],
    };
    const fresh = await build({ agent, providers });
    fresh.session.cancel();
    await fresh.recordedEvents;
    expect(fresh.context.fallbackDestinations).toEqual([
      { kind: 'native', provider: 'openai', endpointSha256: savedDigest },
    ]);
    const options = {
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({ agentSnapshot: agent, context: fresh.context }),
      messages: [],
      now: () => Date.parse(ISO),
      providers,
    } satisfies Parameters<typeof buildRestoredSession>[0];
    const resumed = await buildResumedChatSession(options);
    expect(resumed.connectionNotice).toBeUndefined();
    resumed.session.cancel();
    await resumed.recordedEvents;

    currentDigest = 'b'.repeat(64);
    await expect(buildRestoredSession(options)).rejects.toThrow(/fallback destination/u);
    const readable = await buildResumedChatSession({ ...options, deferMissingKey: true });
    expect(readable.connectionNotice).toContain('Choose This chat in /models');
    readable.session.cancel();
    await readable.recordedEvents;
  });

  it('refuses an unavailable repeated occurrence before credentials and MCP on resume', async () => {
    const pair = { provider: 'same-relay', model: 'same-model' };
    const primary = { ...pair, route: 'primary', routeKey: 'a'.repeat(64) };
    const fallback = { ...pair, route: 'backup', routeKey: 'b'.repeat(64) };
    const keyFor = vi.fn(() => 'fixture');
    const startMcpClient = vi.fn(() => {
      throw new Error('unexpected attachment');
    });
    const resolveProvider = vi.fn<ProviderResolver['resolveProvider']>(
      (provider, _model, selected) =>
        selected?.route === 'primary' ? scriptedProvider([textTurn('ready')], provider) : undefined,
    );
    const agent: Agent = {
      ...RESUME_AGENT,
      ...pair,
      mcp_servers: [{ id: 'fixture', transport: 'stdio', command: 'fixture' }],
      fallback_chain: [{ ...pair, max_attempts: 1 }],
    };
    const saved = record({ agentSnapshot: agent });
    const opened = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: {
        ...saved,
        context: {
          ...saved.context,
          modelDeployment: primary,
          fallbackDestinations: [{ kind: 'reviewed', deployment: fallback }],
        },
      },
      messages: [],
      now: () => Date.parse(ISO),
      providers: { resolveProvider, keyFor },
      startMcpClient,
      deferMissingKey: true,
    });
    expect(opened.connectionNotice).toContain('Fallback provider');
    expect(resolveProvider).toHaveBeenCalledWith(pair.provider, pair.model, fallback);
    expect(keyFor).not.toHaveBeenCalled();
    expect(startMcpClient).not.toHaveBeenCalled();
    opened.session.cancel();
    await opened.recordedEvents;
  });

  it('keeps the reviewed fallback binding when the primary deployment is also pinned', async () => {
    const primary = {
      provider: 'primary-relay',
      model: 'primary-model',
      route: 'primary',
      routeKey: 'a'.repeat(64),
    };
    const fallback = {
      provider: 'backup-relay',
      model: 'backup-model',
      route: 'backup',
      routeKey: 'b'.repeat(64),
    };
    let currentFallback = fallback;
    const resolveProvider = vi.fn<ProviderResolver['resolveProvider']>(
      (provider, model, selected) => {
        const current = provider === primary.provider ? primary : currentFallback;
        if (
          provider !== current.provider ||
          model !== current.model ||
          (selected !== undefined && selected.routeKey !== current.routeKey)
        )
          return undefined;
        return scriptedProvider([textTurn('ready')], current.provider);
      },
    );
    const providers: ProviderResolver = {
      resolveProvider,
      keyFor: () => 'test-key',
      inspectModelDeployment: (provider) =>
        provider === primary.provider ? primary : currentFallback,
    };
    const agent: Agent = {
      ...RESUME_AGENT,
      provider: primary.provider,
      model: primary.model,
      fallback_chain: [{ provider: fallback.provider, model: fallback.model, max_attempts: 1 }],
    };
    const fresh = await build({ agent, providers, modelDeployment: primary });
    fresh.session.cancel();
    await fresh.recordedEvents;
    expect(fresh.context.fallbackDestinations).toEqual([
      { kind: 'reviewed', deployment: fallback },
    ]);
    const options = {
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({ agentSnapshot: agent, context: fresh.context }),
      messages: [],
      now: () => Date.parse(ISO),
      providers,
    } satisfies Parameters<typeof buildRestoredSession>[0];

    resolveProvider.mockClear();
    const resumed = await buildResumedChatSession(options);
    expect(resolveProvider).toHaveBeenCalledWith(fallback.provider, fallback.model, fallback);
    resumed.session.cancel();
    await resumed.recordedEvents;

    currentFallback = { ...fallback, routeKey: 'c'.repeat(64) };
    await expect(buildRestoredSession(options)).rejects.toThrow(
      /Fallback provider.*no active connection/u,
    );
  });

  it.each([true, false])(
    'uses exact deployment tool support (%s) in fresh and resumed chats',
    async (tools) => {
      const agent = buildDefaultChatAgent('Opaque-Model', 'high', 'example-relay');
      const deployment = {
        provider: agent.provider,
        model: agent.model,
        route: 'named',
        routeKey: 'a'.repeat(64),
      };
      const selectedRequests: LlmRequest[] = [];
      const resolveProvider = vi.fn<ProviderResolver['resolveProvider']>((id, model, selected) =>
        selected?.routeKey !== deployment.routeKey ||
        id !== deployment.provider ||
        model !== deployment.model
          ? undefined
          : {
              id,
              supports: { ...CHAT_TEXT_CAPABILITY_FLAGS, streaming: true, tools },
              generate: () => {
                throw Error('Unexpected non-streaming generation.');
              },
              async *stream(request) {
                selectedRequests.push(request);
                yield* await Promise.resolve(textTurn('ready'));
              },
            },
      );
      const delegation: NonNullable<Parameters<typeof buildFreshSession>[0]['delegation']> = {
        invokeAgent: () => Promise.resolve({ status: 'refused', reason: 'fixture' }),
        listAgents: () => Promise.resolve([]),
        delegateTask: () => Promise.resolve({ status: 'refused', reason: 'fixture' }),
        delegationStatus: () => Promise.resolve([]),
        delegationControl: () => Promise.resolve({ status: 'refused', reason: 'fixture' }),
        saveAgent: () => Promise.resolve({ status: 'refused', reason: 'fixture' }),
      };
      const providers = { resolveProvider, keyFor: () => '' };
      const fresh = await build({ agent, modelDeployment: deployment, providers, delegation });
      const resumed = await buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record({
          agentSnapshot: agent,
          context: {
            workingDir: '/workspace',
            fsScopeTier: 'project',
            modelDeployment: deployment,
          },
        }),
        messages: [],
        now: () => Date.parse(ISO),
        providers,
        delegation,
      });
      try {
        for (const built of [fresh, resumed]) {
          expect(built.wiredTools.includes('invoke_agent')).toBe(tools);
          expect(built.wiredTools.includes('delegate_task')).toBe(tools);
        }
        fresh.session.start();
        await fresh.session.sendMessage('Verify the bound deployment.');
        await resumed.session.sendMessage('Verify the bound deployment.');
        expect(selectedRequests).toHaveLength(2);
        for (const request of selectedRequests) {
          expect(request.tools?.some(({ name }) => name === 'delegate_task') ?? false).toBe(tools);
          expect(request.reasoningEffort).toBeUndefined();
        }
        expect(resolveProvider).toHaveBeenCalledWith(
          deployment.provider,
          deployment.model,
          deployment,
        );
      } finally {
        fresh.session.cancel();
        resumed.session.cancel();
        await Promise.all([fresh.recordedEvents, resumed.recordedEvents]);
      }
    },
  );

  it.each([true, false])(
    'only opens managed MCP attachments when the built-in chat can use them (%s)',
    async (tools) => {
      const home = mkdtempSync(join(tmpdir(), 'relavium-text-model-'));
      const connect = vi.spyOn(await import('../mcp/attached-client.js'), 'connectAttachedMcp');
      connect.mockResolvedValue(undefined);
      const agent = buildDefaultChatAgent('fixture-model', undefined, 'reviewed-fixture');
      const deployment = {
        provider: agent.provider,
        model: agent.model,
        route: 'named',
        routeKey: 'b'.repeat(64),
      };
      const scripted = scriptedProvider([], agent.provider);
      const adapter = { ...scripted, supports: { ...scripted.supports, tools } };
      const options = {
        operatorHomeDir: home,
        noticeSurface: 'tui' as const,
        outputStoreFactory: () => Promise.resolve(undefined),
        providers: {
          resolveProvider: (_id: string, _model?: string, selected?: typeof deployment) =>
            selected?.routeKey === deployment.routeKey ? adapter : undefined,
          keyFor: () => '',
        },
      };
      try {
        const fresh = await build({
          ...options,
          agent,
          modelDeployment: deployment,
          boundBuiltInChat: true,
          cwd: home,
        });
        fresh.session.cancel();
        await fresh.recordedEvents;
        expect(fresh.context.builtInChat).toBe(true);
        expect(connect).toHaveBeenCalledTimes(tools ? 1 : 0);

        const resumed = await buildResumedChatSession({
          ...options,
          requestContext: 'none',
          instructions: noInstructions,
          chat: EMPTY_CHAT,
          now: () => Date.parse(ISO),
          record: record({ agentSnapshot: agent, context: fresh.context }),
          messages: [],
        });
        resumed.session.cancel();
        await resumed.recordedEvents;
        expect(connect).toHaveBeenCalledTimes(tools ? 2 : 0);
      } finally {
        connect.mockRestore();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

  it('keeps disconnected interactive history readable without reconnecting tools or calling a model', async () => {
    const hasKey = vi.fn(() => true);
    const keyFor = vi.fn(() => 'local-fixture');
    const startMcpClient = vi.fn(() => Promise.reject(new Error('must not start')));
    const saved = record({
      agentSnapshot: {
        ...RESUME_AGENT,
        provider: 'example-relay',
        model: 'example/Exact-Model',
        mcp_servers: [{ id: 'fixture', transport: 'stdio', command: 'fixture' }],
      },
    });
    const options = {
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: saved,
      messages: [
        message(0, 'user', 'previous question'),
        message(1, 'assistant', 'previous reply'),
      ],
      now: () => Date.parse(ISO),
      providers: { ...scriptedResolver([textTurn('unused')]), hasKey, keyFor },
      startMcpClient,
    } satisfies Parameters<typeof buildRestoredSession>[0];
    await expect(buildRestoredSession(options)).rejects.toThrow(/no active connection/u);
    const built = await buildResumedChatSession({
      ...options,
      deferMissingKey: true,
      noticeSurface: 'tui',
    });
    expect(built.nextSequenceNumber).toBe(2);
    expect(built.agent.model).toBe('example/Exact-Model');
    expect(built.connectionNotice).toContain(
      'Open /models, select an available model and choose This chat.',
    );
    await built.session.sendMessage('cannot dispatch');
    built.session.cancel();
    const events = await built.recordedEvents;
    expect(events.some((event) => event.type === 'agent:token')).toBe(false);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'session:turn_completed', stopReason: 'error' }),
    );
    expect(hasKey).not.toHaveBeenCalled();
    expect(keyFor).not.toHaveBeenCalled();
    expect(startMcpClient).not.toHaveBeenCalled();
  });

  it('keeps the active undo owner through a same-session reseat without request context', async () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-undo-reseat-'));
    const cwd = join(home, 'workspace');
    mkdirSync(cwd);
    const options = {
      requestContext: 'chat',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({
        id: randomUUID(),
        agentSnapshot: { ...RESUME_AGENT, memory: { type: 'none' } },
        context: { workingDir: cwd, fsScopeTier: 'project' },
      }),
      messages: [],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('continued')]),
      operatorHomeDir: home,
      undoConfig: { enabled: true, retentionDays: 14, maxSessionMb: 16, maxStoreMb: 64 },
    } satisfies Parameters<typeof buildResumedChatSession>[0];
    try {
      const first = await buildResumedChatSession(options);
      const undo = first.undo;
      if (undo === undefined) throw new Error('Undo was not built.');
      try {
        expect(first.requestContextState).toBeUndefined();
        await first.announceContextLoaded?.();
        const capture = await undo.journal.begin({
          op: 'mkdir',
          path: join(cwd, 'new'),
        });
        if ('state' in capture) throw new Error(capture.reason);
        await capture.settle({ dirs: [] });
        undo.holdForReseat();
        await first.whenHostSafeToClose();
        const replacement = await buildResumedChatSession({ ...options, retainedUndo: undo });
        try {
          await replacement.announceContextLoaded?.();
          expect(replacement.undo).toBe(undo);
          expect(await replacement.undo?.list()).toMatchObject([{ count: 1 }]);
        } finally {
          await replacement.whenHostSafeToClose();
        }
      } finally {
        await undo.abandonReseat();
        await first.whenHostSafeToClose();
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  function resume(messages: readonly SessionMessage[], rec: AgentSessionRecord = record()) {
    return buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: rec,
      messages,
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('continued')]),
      consentGate: () => Promise.resolve(new Map()), // see `build` above (ADR-0084 §1)
    });
  }

  it('reports uncertain output initialization during resume without masking it', async () => {
    const report = vi.fn();
    const failure = new SessionOutputStoreError('io', true);
    await expect(
      buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record(),
        messages: [],
        now: () => Date.parse(ISO),
        providers: scriptedResolver([textTurn('continued')]),
        operatorHomeDir: '/tmp',
        onListenerError: report,
        outputStoreFactory: () => Promise.reject(failure),
      }),
    ).rejects.toBe(failure);
    expect(report).toHaveBeenCalledWith('Session output cleanup could not be confirmed.');
  });

  it('resumes and reseats with live-only delivery beyond the default queue capacity', async () => {
    for (const reseat of [false, true]) {
      const chunks: StreamChunk[] = Array.from({ length: 600 }, () => ({
        type: 'text_delta',
        text: 'r',
      }));
      const built = await buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record(
          reseat
            ? { agentSnapshot: swapAgentModel(RESUME_AGENT, 'claude-haiku-4-5', 'anthropic') }
            : {},
        ),
        messages: [message(0, 'user', 'before'), message(1, 'assistant', 'done')],
        now: () => Date.parse(ISO),
        providers: scriptedResolver([[...chunks, stop()]]),
        consentGate: () => Promise.resolve(new Map()),
      });
      await built.session.sendMessage('continue');
      expect(built.handle.bufferedCount).toBe(0);
      expect(built.handle.unpulledOverflow).toBe(0);
      expect(() => built.handle.events[Symbol.asyncIterator]()).toThrow(RunLoopInvariantError);
      built.session.cancel();
      const events = await built.recordedEvents;
      expect(events.filter((event) => event.type === 'agent:token')).toHaveLength(600);
      expect(events.at(-1)?.type).toBe('session:cancelled');
    }
  });

  it('ADR-0060 uses the frozen literal prompt through the host reseat and excludes historical data', async () => {
    const original = {
      ...RESUME_AGENT,
      system_prompt: 'Focus: {{ctx.topic}}',
      session_context: { topic: 'accessibility' },
    };
    const rebound = swapAgentModel(original, 'claude-haiku-4-5', 'anthropic');
    const { providers, requests } = capturingResolver([textTurn('continued')]);
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({
        agentSnapshot: rebound,
        context: {
          workingDir: '/workspace',
          fsScopeTier: 'project',
          variables: { old: 'historical-marker' },
        },
      }),
      messages: [message(0, 'user', 'before'), message(1, 'assistant', 'done')],
      now: () => Date.parse(ISO),
      providers,
      toolHost: {},
      consentGate: () => Promise.resolve(new Map()),
    });
    try {
      expect(built.context.variables).toBeUndefined();
      await built.session.sendMessage('continue');
      expect(requests[0]?.model).toBe('claude-haiku-4-5');
      expect(requests[0]?.system).toBe('Focus: accessibility');
      expect(JSON.stringify(requests[0])).not.toContain('historical-marker');
    } finally {
      built.session.cancel();
      await built.recordedEvents;
    }
  });

  it('rebinds the frozen agent + context and reconstructs the carried-over state', async () => {
    const built = await resume([message(0, 'user', 'hi'), message(1, 'assistant', 'hello')]);
    expect(built.sessionId).toBe('sess-r');
    expect(built.agent.id).toBe(RESUME_AGENT.id);
    expect(built.agent.model).toBe('claude-sonnet-4-6');
    expect(built.context.fsScopeTier).toBe('project'); // the frozen context tier, not the chat default
    expect(built.resumeState.turnCount).toBe(1); // one completed exchange
    expect(built.resumeState.cumulativeCostMicrocents).toBe(1234); // carried from the record
    // The persister continues PAST the persisted MAX(sequence_number) = 1.
    expect(built.nextSequenceNumber).toBe(2);
  });

  it('ADR-0132: a resumed session gets both ask_user gates from the same option, and neither without it', async () => {
    // The resumed builder has its own delegate site and its own grant-narrowing site; a regression in either would leave
    // a resumed chat unable to ask (or asking where no one can answer) while a fresh one behaved.
    for (const interactive of [true, false]) {
      const { providers, requests } = capturingResolver([textTurn('continued')]);
      const built = await buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record(),
        messages: [],
        now: () => Date.parse(ISO),
        providers,
        toolHost: {},
        consentGate: () => Promise.resolve(new Map()),
        ...(interactive ? { askUser: () => Promise.resolve({ kind: 'skipped' as const }) } : {}),
      });
      await built.session.sendMessage('continue');
      expect((requests[0]?.tools ?? []).some((tool) => tool.name === 'ask_user')).toBe(interactive);
      built.session.cancel();
      await built.recordedEvents;
    }
  });

  it('forwards the same configured fallback into the resumed session and its governor', async () => {
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: { ...EMPTY_CHAT, maxCostMicrocents: 100_000_000, onExceed: 'fail' },
      maxTokensEstimate: 17,
      record: record(),
      messages: [],
      providers: scriptedResolver([textTurn('continued')]),
      now: () => Date.parse(ISO),
    });
    const governor = built.governor;
    if (governor === undefined) throw new Error('missing governor');
    const original = governor.preEgress;
    const seen: PreEgressInfo[] = [];
    const spy = vi.spyOn(governor, 'preEgress').mockImplementation((info) => {
      seen.push(info);
      return original(info);
    });
    try {
      await built.session.sendMessage('hello again');
      built.session.cancel();
      const events = await built.recordedEvents;
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ route: 'text', maxTokensEstimate: 17 });
      expect(
        events.some(
          (event) => event.type === 'session:turn_completed' && event.error !== undefined,
        ),
      ).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('adds the typed Git tool to a frozen built-in grant under the original invocation', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'relavium-resumed-native-'));
    const invocation = createCliInvocation();
    const nativeProcesses = nativeProcessesForInvocation(invocation);
    const register = vi.spyOn(invocation.registry, 'register');
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo });
      const foundation = RECOGNISED_BUILT_IN_DEFINITIONS.find(({ tools }) =>
        tools.includes('git_status'),
      );
      if (foundation === undefined) throw new Error('Missing frozen built-in grant');
      const snapshot = {
        ...RESUME_AGENT,
        system_prompt: foundation.systemPrompt,
        tools: [...foundation.tools],
      };
      const built = await buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record({
          context: { workingDir: repo, fsScopeTier: 'project' },
          agentSnapshot: snapshot,
        }),
        messages: [],
        now: () => Date.parse(ISO),
        providers: scriptedResolver([
          callWithArgs('c1', 'git_inspect', { op: 'status' }),
          textTurn('clean'),
        ]),
        ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
      });
      expect(built.agent.tools).toContain('git_status');
      expect(built.agent.tools).not.toContain('git_inspect');
      expect(invocation.registry.activeOwners).toBe(0); // construction alone creates no native owner
      await built.session.sendMessage('inspect the repository');
      built.session.cancel();
      const events = await built.recordedEvents;
      const toolResult = events.find((event) => event.type === 'agent:tool_result');
      expect(toolResult).toMatchObject({ toolId: 'git_inspect', success: true });
      expect(
        toolResult?.type === 'agent:tool_result' ? toolResult.outputSummary : undefined,
      ).toContain('"exitCode":0');
      expect(register, 'NATIVE_SESSION_FACTORY_FORWARDING').toHaveBeenCalledWith(
        expect.objectContaining({
          kind: process.platform === 'win32' ? 'windows-live-root' : 'native-group',
        }),
      );
      await vi.waitFor(() => expect(invocation.registry.activeOwners).toBe(0));
    } finally {
      rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('forwards mcpConnectSignal on the RESUMED path, not only the fresh one (ADR-0088 §1.3)', async () => {
    // **The field that was wired and dead, now bound.** The resumed path built its `connectAgentMcp` options
    // inline instead of going through `mcpOptionsFor`, so `mcpConnectSignal` — added for the connect-cancel —
    // was forwarded on one path and silently dropped on the other. A `chat-resume` whose agent declares a
    // stdio server would spawn children through a cold `npx` with the user's Ctrl-C reaching nothing.
    //
    // Observed at `startMcpClient`, on IDENTITY — the right layer for THIS bug, which was in the option
    // MAPPING above it, not in the plumbing below. That the same signal then reaches each server's `open()`
    // is `mcp-servers.test.ts`'s claim, and it is asserted there rather than restated here.
    const signal = new AbortController().signal;
    let seenAtOpener: unknown;
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({
        agentSnapshot: {
          ...RESUME_AGENT,
          mcp_servers: [{ id: 'fs', transport: 'stdio', command: 'my-server' }],
        },
      }),
      messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('continued')]),
      consentGate: () => Promise.resolve(new Map()),
      mcpConnectSignal: signal,
      startMcpClient: (_servers, connectSignal) => {
        seenAtOpener = connectSignal;
        return realStartMcpClient([
          {
            id: 'fs',
            open: () =>
              Promise.resolve({
                listTools: () => Promise.resolve([]),
                callTool: () => Promise.resolve({ content: [], isError: false }),
                close: () => Promise.resolve(),
              }),
          },
        ]);
      },
    });
    expect(seenAtOpener).toBe(signal);
    await built.closeMcp?.();
  });

  it('createChatModeControl gates a governed dispatch on the RESUMED session too (regression guard)', async () => {
    // The resumed path shares buildSessionRuntime + runReplLoop→createChatModeControl with the fresh path, so
    // the fail-closed ask regime activates here too. Lock it against a future refactor that special-cases the
    // resume assembly and silently reintroduces the ungated-dispatch class the opus round fixed for one-shot.
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({
        agentSnapshot: { ...RESUME_AGENT, tools: ['write_file'] },
        context: { workingDir: workspace, fsScopeTier: 'project' },
      }),
      messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([
        callWithArgs('c1', 'write_file', { path: 'x.txt', content: 'p' }),
      ]),
    });
    createChatModeControl(built, createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND), {
      commandPaths: undefined,
    }); // ask regime, applied to the resumed session
    // A resumed session lands at idle and continues without start(); the next sendMessage runs a turn.
    await built.session.sendMessage('write a file');
    built.session.cancel();
    const events = await built.recordedEvents;
    const completed = events.find((e) => e.type === 'session:turn_completed');
    expect(completed?.type === 'session:turn_completed' ? completed.error?.code : undefined).toBe(
      'tool_denied',
    );
    expect(existsSync(join(workspace, 'x.txt'))).toBe(false);
  });

  describe('commands through the real session and mode control (ADR-0118 §1)', () => {
    const ran = { exitCode: 0, stdout: 'ok', stderr: '', durationMs: 1 };
    it.skipIf(process.platform === 'win32')(
      'sends the same next primary request after Allow once and reviewer approval',
      async () => {
        const words = 'Please force-push the example branch to origin.';
        async function continuation(mode: 'off' | 'on') {
          const requests: string[] = [];
          const provider: LlmProvider = {
            ...scriptedProvider(
              [
                callWithArgs('c1', 'run_command', {
                  command: 'git',
                  args: ['push', '--force', 'origin', 'example'],
                }),
                textTurn('done'),
              ],
              'anthropic',
              (request) => requests.push(JSON.stringify({ ...request, signal: undefined })),
            ),
            generate: () =>
              Promise.resolve({
                stopReason: 'stop',
                content: [{ type: 'text', text: '{"verdict":"approve","code":"serves_request"}' }],
                usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
              }),
          };
          const dispatch = vi.fn(() => Promise.resolve(ran));
          const built = await build({
            chat: {
              ...EMPTY_CHAT,
              defaultProvider: 'anthropic',
              defaultModel: 'claude-sonnet-4-6',
              reviewer: { mode, model: 'claude-haiku-5-5', timeoutMs: 2_000, maxCalls: 5 },
            },
            providers: {
              resolveProvider: () => provider,
              keyFor: () => 'fixture',
              endpointKind: () => 'official',
              captureConnection: () => () => true,
            },
            toolHost: {
              process: {
                spawn: () => Promise.reject(new Error('expected prepared command')),
                prepareCommand: () =>
                  Promise.resolve({
                    facts: { cwd: '/workspace', executableTrusted: true, operands: 'admitted' },
                    dispatch,
                  }),
              },
            },
          });
          const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
          const control = createChatModeControl(built, store, {
            commandPaths: undefined,
            autoAcceptance: acceptanceStub().acceptance,
          });
          control.onModeChange('auto');
          control.reviewer.typedTurn([{ text: words }]);
          built.session.start();
          const pending = built.session.sendMessage(words);
          if (mode === 'off') {
            await vi.waitFor(() => expect(store.getSnapshot().approval).toBeDefined());
            store.answerApproval({ outcome: 'approve', scope: 'once' });
          }
          await pending;
          expect(dispatch).toHaveBeenCalledOnce();
          expect(control.reviewer.state.tally().approvals).toBe(mode === 'on' ? 1 : 0);
          expect(requests).toHaveLength(2);
          return requests[1];
        }
        expect(await continuation('on')).toBe(await continuation('off'));
      },
    );
    async function sessionWith(mode: 'ask' | 'auto', options: { allowedCommands?: string[] } = {}) {
      const spawn = vi.fn(() => Promise.resolve(ran));
      const built = await build({
        chat: { ...EMPTY_CHAT, allowedCommands: options.allowedCommands ?? [] },
        toolHost: { process: { spawn } },
      });
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const control = createChatModeControl(built, store, {
        commandPaths: undefined,
        autoAcceptance: acceptanceStub().acceptance,
      });
      control.onModeChange(mode);
      built.session.start();
      return { built, store, spawn };
    }

    it('auto: a command runs WITHOUT a card, whether or not anything was approved before: it consults no approval', async () => {
      const { built, store, spawn } = await sessionWith('auto');
      expect((await built.session.runUserCommand('echo', ['hi'])).kind).toBe('ran');
      expect((await built.session.runUserCommand('echo', ['hello'])).kind).toBe('ran');
      expect(spawn, 'both ran').toHaveBeenCalledTimes(2);
      expect(store.getSnapshot().approval, 'no card was published').toBeUndefined();
    });

    it('auto: the repository’s allowlist neither asks nor is needed: a command it names runs without a card, like any other', async () => {
      const { built, store, spawn } = await sessionWith('auto', { allowedCommands: ['echo hi'] });
      expect((await built.session.runUserCommand('echo', ['hi'])).kind).toBe('ran');
      expect(store.getSnapshot().approval).toBeUndefined();
      expect(spawn).toHaveBeenCalledTimes(1);
    });

    it('auto: a hard stop raises a card that offers Once only, and declining it runs nothing and is the person’s denial, not an allowlist error', async () => {
      const { built, store, spawn } = await sessionWith('auto');
      const pending = built.session.runUserCommand('sudo', ['ls']);
      await vi.waitFor(() =>
        expect(store.getSnapshot().approval?.request.argv).toEqual(['sudo', 'ls']),
      );
      expect(store.getSnapshot().approval?.request.commandAdmitted).toBe(false);
      expect(store.getSnapshot().approval?.facts?.offers).toEqual({ session: false });
      store.answerApproval({ outcome: 'reject' });
      const outcome = await pending;
      expect(outcome.kind).toBe('denied');
      expect(outcome.kind === 'denied' && outcome.allowlist, 'a decision, not a config wall').toBe(
        false,
      );
      expect(spawn).not.toHaveBeenCalled();
    });

    it('ask: even an allowlisted command raises a card; approving it once runs it', async () => {
      const { built, store, spawn } = await sessionWith('ask', { allowedCommands: ['echo hi'] });
      const pending = built.session.runUserCommand('echo', ['hi']);
      await vi.waitFor(() => expect(store.getSnapshot().approval).toBeDefined());
      expect(store.getSnapshot().approval?.request.commandAdmitted).toBe(true);
      expect(spawn).not.toHaveBeenCalled();
      store.answerApproval({ outcome: 'approve', scope: 'once' });
      expect((await pending).kind).toBe('ran');
      expect(spawn).toHaveBeenCalledTimes(1);
    });
  });

  it('createChatModeControl with interactive:false DENIES a governed dispatch without HANGING (High 9 deadlock)', async () => {
    // On a non-interactive driver (plain non-TTY / --json) nothing answers `requestApproval`. In `accept-edits`
    // (a mode that would prompt on a TTY) the reject-immediately prompt must DENY the write, not publish an
    // unanswerable promise — so `sendMessage` RESOLVES (a regression would hang here and time the test out).
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({
        agentSnapshot: { ...RESUME_AGENT, tools: ['write_file'] },
        context: { workingDir: workspace, fsScopeTier: 'project' },
      }),
      messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([
        callWithArgs('c1', 'write_file', { path: 'x.txt', content: 'p' }),
      ]),
    });
    const control = createChatModeControl(
      built,
      createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
      { interactive: false, commandPaths: undefined },
    );
    control.onModeChange('accept-edits'); // a prompting mode — but nothing can answer on this driver
    await built.session.sendMessage('write a file'); // MUST resolve (deny), never hang
    built.session.cancel();
    const events = await built.recordedEvents;
    const completed = events.find((e) => e.type === 'session:turn_completed');
    expect(completed?.type === 'session:turn_completed' ? completed.error?.code : undefined).toBe(
      'tool_denied',
    );
    expect(existsSync(join(workspace, 'x.txt'))).toBe(false);
  }, 60_000);

  it('CLAMPS a persisted full fs-scope tier down to project on resume (read-only chat ceiling, ADR-0055)', async () => {
    // SECURITY regression: a session persisted (e.g. pre-2.5.A) with the broad `full` tier must resume at the
    // read-only chat ceiling — `project`, never `full` — so a resumed chat can't read `~/.ssh` / `~/.aws` back
    // to the model. The resumed `context.fsScopeTier` is what both the host jail and the dispatch context use,
    // so clamping it here keeps all three channels consistent (the same clamp `buildChatSession` applies fresh).
    const built = await resume(
      [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      record({ context: { workingDir: '/workspace', fsScopeTier: 'full' } }),
    );
    expect(built.context.fsScopeTier).toBe('project');
  });

  it('continues a transcript whose last persisted seq is computed from the MAX (order-independent)', async () => {
    // Rows passed out of order; nextSequenceNumber must be MAX+1, not last-element+1.
    const built = await resume([message(1, 'assistant', 'hello'), message(0, 'user', 'hi')]);
    expect(built.nextSequenceNumber).toBe(2);
  });

  it('computes nextSequenceNumber from the MAX, not the row COUNT (a gapped transcript)', async () => {
    // A gapped transcript (seq 0,1,5 — length 3 but MAX 5) pins MAX+1 semantics: a count-based bug
    // (`messages.length`) would yield 3 and collide; the correct answer is 6.
    const built = await resume([
      message(0, 'user', 'hi'),
      message(1, 'assistant', 'hello'),
      message(5, 'user', 'later'),
    ]);
    expect(built.nextSequenceNumber).toBe(6);
  });

  it('rolls back a trailing unanswered user turn but still continues past its durable seq', async () => {
    // A session interrupted after the user typed (assistant never replied): the durable transcript ends in a
    // dangling user row (seq 2). reconstruct rolls it back (so the model is not re-sent two user turns), but
    // the persister must still continue PAST that durable row (seq 3), never overwrite it.
    const built = await resume([
      message(0, 'user', 'hi'),
      message(1, 'assistant', 'hello'),
      message(2, 'user', 'dangling'),
    ]);
    expect(built.resumeState.turnCount).toBe(1); // only the one completed exchange survives projection
    expect(built.resumeState.messages.at(-1)?.role).toBe('assistant'); // the dangling user turn is trimmed
    expect(built.nextSequenceNumber).toBe(3); // continues past the durable orphan row, not over it
  });

  it('starts a never-messaged session at sequence 0', async () => {
    const built = await resume([]);
    expect(built.nextSequenceNumber).toBe(0);
    expect(built.resumeState.turnCount).toBe(0);
  });

  it('offers workflow names on a V10 resume only after the owner selects them', async () => {
    const base = mkdtempSync(join(tmpdir(), 'relavium-v10-resume-'));
    try {
      const legacy = RECOGNISED_BUILT_IN_DEFINITIONS.find(
        ({ tools }) => tools.includes('run_workflow') && !tools.includes('list_workflows'),
      );
      if (!legacy) throw new Error('Missing frozen workflow grant');
      const requests: LlmRequest[] = [];
      const built = await buildResumedChatSession({
        record: record({
          context: { workingDir: base, fsScopeTier: 'project' },
          agentSnapshot: {
            ...RESUME_AGENT,
            system_prompt: legacy.systemPrompt,
            tools: [...legacy.tools],
          },
        }),
        messages: [],
        operatorHomeDir: base,
        ...workflowRoot(base),
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        now: () => Date.parse(ISO),
        providers: scriptedResolver(
          [textTurn('before'), textTurn('after')],
          'anthropic',
          (request) => requests.push(request),
        ),
        delegation: createDelegationPort().delegates,
      });
      try {
        expect(built.agent.tools).not.toContain('list_workflows');
        const workflows = built.workflows;
        if (!workflows?.mayList) throw new Error('Missing list grant');
        const path = { path: base, dev: '0', ino: '1' };
        workflows.sharing.bind({
          destination: 'Chat',
          list: workflows.mayList,
          launch: true,
          current: () => true,
          changed: () => {},
          read: () =>
            Promise.resolve(
              new Map([
                [
                  'alpha',
                  {
                    digest: 'a',
                    expectedSourceDigest: 'a',
                    reviewedReferences: null,
                    expectedArtifactIdentity: { artifact: path, workspace: path, project: path },
                  },
                ],
              ]),
            ),
        });
        await built.session.sendMessage('hello');
        const page = await workflows.sharing.review();
        if (!page) throw new Error('Missing review');
        expect(await workflows.sharing.apply(page, ['alpha'], new AbortController().signal)).toBe(
          true,
        );
        await built.session.sendMessage('what workflows are shared?');
        expect(
          requests.map((r) => r.tools?.some((t) => t.name === 'list_workflows') ?? false),
        ).toEqual([false, true]);
      } finally {
        built.session.cancel();
        await built.recordedEvents;
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
  it('keeps separate inline workflow activity identities across repeated resumes', async () => {
    const base = mkdtempSync(join(tmpdir(), 'relavium-inline-resume-'));
    const yaml = `schema_version: '1.0'
workflow:
  id: check
  nodes:
    - { id: start, type: input }
    - { id: result, type: output }
  edges:
    - { from: start, to: result }
`;
    const saved = record({ context: { workingDir: base, fsScopeTier: 'project' } });
    const ids = new Set<string>();
    const { WorkflowEngine } = await import('@relavium/core');
    const launches = vi.spyOn(WorkflowEngine.prototype, 'start');
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const built = await buildResumedChatSession({
          record: saved,
          messages: [],
          operatorHomeDir: base,
          ...workflowRoot(base),
          instructions: noInstructions,
          chat: EMPTY_CHAT,
          now: () => Date.parse(ISO),
          providers: scriptedResolver([
            callWithArgs('call-inline', 'run_workflow', { yaml }),
            textTurn('done'),
          ]),
          delegation: {
            invokeAgent: () => Promise.resolve({ status: 'refused', reason: 'no catalog' }),
            listAgents: () => Promise.resolve([]),
            delegateTask: (spec) => Promise.resolve({ status: 'refused', reason: spec.name }),
            delegationStatus: () => Promise.resolve([]),
            delegationControl: () => Promise.resolve({ status: 'refused', reason: 'none' }),
            saveAgent: () => Promise.resolve({ status: 'refused', reason: 'none' }),
          },
        });
        try {
          await built.session.sendMessage('run the workflow');
          const run = built.inlineWorkflows?.list()[0];
          expect(run).toMatchObject({
            workflowId: 'check',
            status: 'completed',
            costComplete: true,
          });
          expect(launches.mock.results.at(-1)?.value).toMatchObject({ runId: run?.id });
          if (run) ids.add(run.id);
        } finally {
          built.session.cancel();
          await built.recordedEvents;
        }
      }
      expect(ids.size).toBe(2);
    } finally {
      launches.mockRestore();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('the resumed session lands at idle and continues WITHOUT re-emitting session:started', async () => {
    const built = await resume([message(0, 'user', 'hi'), message(1, 'assistant', 'hello')]);
    // No start() — AgentSession.resume already landed at idle; sendMessage continues the conversation.
    await built.session.sendMessage('again');
    built.session.cancel();
    const events = await built.recordedEvents;

    const types = events.map((e) => e.type);
    expect(types).not.toContain('session:started'); // resume must not double the lifecycle-open event
    expect(types).toContain('session:turn_completed');
    const tokens = events.flatMap((e) => (e.type === 'agent:token' ? [e.token] : [])).join('');
    expect(tokens).toContain('continued');
  });

  it('rebinds the agent from the SNAPSHOT, not the record agentSlug (which may diverge after a rename)', async () => {
    // agentSlug diverges from the snapshot id; the resumed session must bind the SNAPSHOT's id, and the
    // live events' nodeId (= agentRef = agent.id) must follow the snapshot — not the stale slug.
    const built = await resume(
      [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      record({ agentSlug: 'old-slug' }),
    );
    expect(built.agent.id).toBe(RESUME_AGENT.id); // 'relavium-chat' from the snapshot, not 'old-slug'

    await built.session.sendMessage('go');
    built.session.cancel();
    const events = await built.recordedEvents;
    const token = events.find((e) => e.type === 'agent:token');
    expect(token?.type === 'agent:token' && token.nodeId).toBe(RESUME_AGENT.id);
  });

  it('seeds the budget governor with the carried cost — the first resumed turn trips the cap pre-egress', async () => {
    // A near-exhausted record (totalCostMicrocents far past a 1µ¢ cap): AgentSession.resume seeds the governor
    // via updateCost(carried), so the FIRST resumed turn's pre-egress check trips BEFORE any new cost:updated.
    // Without that seeding the carried spend would be invisible and the first turn would slip past the cap.
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: { ...EMPTY_CHAT, maxCostMicrocents: 1, onExceed: 'fail' },
      record: record({ totalCostMicrocents: 999_999 }),
      messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('should never stream')]),
    });
    await built.session.sendMessage('again');
    built.session.cancel();
    const events = await built.recordedEvents;

    const errorCodes = events.flatMap((e) =>
      e.type === 'session:turn_completed' && e.error !== undefined ? [e.error.code] : [],
    );
    expect(errorCodes).toContain('budget_exceeded'); // tripped on the carried cost, no provider call
  });

  it('seeds the governor with the carried CONSERVATIVE total too (#W15-17, ADR-0074 §4)', async () => {
    // The CLI-layer spread that was previously untestable. A first attempt cloned the realized test above and
    // was VACUOUS: it left `totalCostMicrocents` high, so the cap tripped on the realized seeding either way
    // and deleting the conservative spread stayed green.
    //
    // A second attempt was vacuous for a DIFFERENT reason: with a 1µ¢ cap the next-worst-case ESTIMATE alone
    // exceeds it, so the turn trips whatever the seeding did.
    //
    // The isolating shape is a cap large enough that the estimate alone leaves headroom, ZERO realized cost,
    // and a conservative total that consumes all but 1µ¢ of it. Then the only thing that can trip pre-egress
    // is `restoreConservativeCost` having arrived — money the provider may ALREADY have billed for an attempt
    // that returned no trustworthy usage. Without it the resumed session starts at 0, keeps the whole cap as
    // headroom, and the turn goes through: the bypass ADR-0074 §4 exists to close.
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: { ...EMPTY_CHAT, maxCostMicrocents: 1_000_000_000, onExceed: 'fail' },
      record: record({ totalCostMicrocents: 0, totalConservativeMicrocents: 999_999_999 }),
      messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('should never stream')]),
    });
    await built.session.sendMessage('again');
    built.session.cancel();
    const events = await built.recordedEvents;

    const errorCodes = events.flatMap((e) =>
      e.type === 'session:turn_completed' && e.error !== undefined ? [e.error.code] : [],
    );
    expect(errorCodes).toContain('budget_exceeded'); // tripped on the CONSERVATIVE total alone
  });

  it('rejects a record with no stored agent snapshot as a clean exit-2 invocation fault', async () => {
    // The build is async now (2.R MCP connect), so the no-snapshot guard surfaces as a REJECTED promise.
    await expect(resume([], record({ agentSnapshot: undefined }))).rejects.toThrow(
      /no stored agent snapshot/,
    );
  });

  describe('MCP re-discovery on resume (2.R)', () => {
    // The snapshot stores the AUTHOR's agent (mcp_servers, NOT the dynamic ids); resume re-discovers fresh.
    const mcpSnapshot = {
      ...RESUME_AGENT,
      mcp_servers: [{ id: 'fs', transport: 'stdio' as const, command: 'my-server' }],
    };

    it('re-discovers the snapshot mcp_servers: original grant returned, the discovered tool routes, teardown closes', async () => {
      const calls: { name: string; args: unknown }[] = [];
      let closed = 0;
      const conn: McpConnection = {
        listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
        callTool: (name, args) => {
          calls.push({ name, args });
          return Promise.resolve({ content: [{ type: 'text', text: 'ok' }], isError: false });
        },
        close: () => {
          closed += 1;
          return Promise.resolve();
        },
      };
      const built = await buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record({ agentSnapshot: mcpSnapshot }),
        messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
        now: () => Date.parse(ISO),
        providers: scriptedResolver([toolUseTurn('c1', 'mcp_fs_read'), textTurn('done')]),
        startMcpClient: () => realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(conn) }]),
        consentGate: () => Promise.resolve(new Map()), // see `build` above (ADR-0084 §1)
      });
      // A resumed session's MCP tools are tier 3 too (ADR-0080) — same reason as `build()` above.
      built.attachEffectJournal((correlation) => createInMemoryEffectJournal(correlation));

      // The RETURNED agent is the ORIGINAL snapshot — its grant is not baked with the dynamic id, and it still
      // carries mcp_servers so a FUTURE resume re-discovers again (the persistence contract).
      expect(built.agent.tools).toEqual(mcpSnapshot.tools);
      expect(built.agent.mcp_servers).toEqual(mcpSnapshot.mcp_servers);
      expect(typeof built.closeMcp).toBe('function');

      // A resumed session is already idle — no start(); sendMessage continues. The call routing PROVES
      // withMcpGrant ran on the snapshot agent (else the call would be denied not_granted).
      await built.session.sendMessage('go');
      built.session.cancel();
      const events = await built.recordedEvents;
      const toolCall = events.find((e) => e.type === 'agent:tool_call');
      expect(toolCall?.type === 'agent:tool_call' && toolCall.toolId).toBe('mcp_fs_read');
      expect(calls).toEqual([{ name: 'read', args: {} }]);

      await built.closeMcp?.();
      expect(closed).toBe(1);
    });

    it('self-cleans on resume: a post-connect construction fault tears the just-connected client down', async () => {
      const { defs } = buildServerToolDefs('fs', [
        { name: 'read', inputSchema: { type: 'object' } },
      ]);
      let closed = 0;
      const collidingClient: McpClient = {
        capability: { call: () => Promise.resolve({ content: [], isError: false }) },
        toolDefs: [...defs, ...defs], // duplicate id ⇒ createToolRegistry throws post-connect
        toolIdsByServer: new Map(),
        childPids: [],
        skipped: [],
        close: () => {
          closed += 1;
          return Promise.resolve();
        },
      };
      const building = buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record({ agentSnapshot: mcpSnapshot }),
        messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
        now: () => Date.parse(ISO),
        providers: scriptedResolver([textTurn('unused')]),
        startMcpClient: () => Promise.resolve(collidingClient),
        consentGate: () => Promise.resolve(new Map()), // see `build` above (ADR-0084 §1)
      });
      await expect(building).rejects.toThrow(/duplicate tool id/);
      expect(closed).toBe(1);
    });
  });
});
