import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import {
  createProviderObservationStore,
  createRoutePriceOverrideStore,
  openReadOnlyClient,
  type Db,
  createSessionStore,
  createSessionUsageStore,
  nodeEgressDeps,
} from '@relavium/db';
import { makeLlmError, prepareOutputCapPlan, quoteScopedSpend } from '@relavium/llm';
import * as scopedSpending from '@relavium/llm/scoped-spending';
import { BudgetPausedEventSchema } from '@relavium/shared';
import { expect, it, onTestFinished, vi } from 'vitest';
import { z } from 'zod';

import { WorkerChoices } from './worker-choices.js';
import { createModelCatalogPort } from '../engine/model-catalog-port.js';
import { offlineResolution, scriptedProvider, textTurn } from '../chat/test-support.js';
import { runInlineWorkflow } from '../chat/inline-workflow.js';
import { createSessionPersister } from '../chat/persister.js';
import { createStartingModeRuntime } from '../chat/starting-mode.js';
import { loadChatConfig } from '../config/load.js';
import { buildChatSession } from '../chat/session-host.js';
import { executeCommand } from '../commands/dispatch.js';
import { captureIo, parseNdjson } from '../test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { createProviderResolver } from '../engine/providers.js';
import { bundledFeatures, bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import { withPackagedChat } from '../home/packaged-chat.test-support.js';
import { noInstructions } from '../instructions/options.js';
import { titleCapacity } from '../providers/route-transport.js';
import { DelegationHost, type DelegatedOutcome } from './host.js';
import { createDelegationSessionFactory } from './session.js';

const provider = 'subq';
const model = 'subq-savant-1.4';
const tools = ['list_directory', 'read_file', 'search_files'];

function workerReply(first: boolean, replyModel = model, inputTokens = 30) {
  const calls = tools.map((name, index) => ({
    index,
    id: 'probe-' + String(index),
    type: 'function',
    function: {
      name,
      arguments: JSON.stringify(
        [{ path: '.' }, { path: 'probe.txt' }, { pattern: 'Savant' }][index],
      ),
    },
  }));
  const choice = first
    ? { delta: { role: 'assistant', tool_calls: calls }, finish_reason: 'tool_calls' }
    : { delta: { role: 'assistant', content: 'Checked.' }, finish_reason: 'stop' };
  const frames = [
    { choices: [{ index: 0, ...choice }] },
    {
      choices: [],
      usage: {
        prompt_tokens: inputTokens,
        prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens: 12,
        completion_tokens_details: { reasoning_tokens: 0 },
        total_tokens: inputTokens + 12,
      },
    },
  ];
  const body = frames
    .map(
      (frame) => 'data: ' + JSON.stringify({ id: 'probe', model: replyModel, ...frame }) + '\n\n',
    )
    .join('');
  return Readable.from([Buffer.from(body + 'data: [DONE]\n\n')]);
}

async function savantSession(home: string, db: Db, workflows: boolean) {
  const cwd = join(home, 'workspace');
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'probe.txt'), 'Savant');
  const providers = createProviderResolver({}, undefined, {
    credentialSurface: 'home',
    reviewedRoutes: { home, cwd },
  });
  const deployment = providers.inspectModelDeployment?.(provider, model);
  if (!deployment) throw new Error('Missing Savant deployment');
  const common = {
    cwd,
    projectConfigDir: undefined,
    chat: resolveConfig({}).chat,
    providers,
    now: Date.now,
    uuid: randomUUID,
  };
  const parent = await buildChatSession({
    ...common,
    agent: {
      id: 'parent',
      provider,
      model,
      tools: workflows ? [...tools, 'run_workflow'] : tools,
      system_prompt: 'Check the project.',
    },
    ...(workflows
      ? {
          startingMode: createStartingModeRuntime(loadChatConfig({ home, cwd }), true).forBuild(cwd)
            .startingMode,
          delegation: {
            invokeAgent: () =>
              Promise.resolve({ status: 'refused' as const, reason: 'no catalog' }),
            listAgents: () => Promise.resolve([]),
            delegateTask: () =>
              Promise.resolve({ status: 'refused' as const, reason: 'no workers' }),
            delegationStatus: () => Promise.resolve([]),
            delegationControl: () =>
              Promise.resolve({ status: 'refused' as const, reason: 'none' }),
            saveAgent: () => Promise.resolve({ status: 'refused' as const, reason: 'none' }),
          },
        }
      : {}),
    modelDeployment: deployment,
    operatorHomeDir: home,
    agentRef: undefined,
    instructions: noInstructions,
    requestContext: workflows ? 'chat' : 'none',
    outputStoreFactory: () => Promise.resolve(undefined),
  });
  const store = createSessionStore(db);
  const persistence = createSessionPersister({
    store,
    usageStore: createSessionUsageStore(db),
    mode: 'fresh',
    sessionId: parent.sessionId,
    agent: parent.agent,
    context: parent.context,
    handle: parent.handle,
    governor: parent.governor,
    attachUsageWriter: parent.attachUsageWriter,
    attachDurabilityProbe: parent.attachDurabilityProbe,
    attachEffectTurnAllocator: parent.attachEffectTurnAllocator,
    now: Date.now,
    uuid: randomUUID,
  });

  return { common, parent, store, persistence };
}

it.each(['rotation', 'capacity'])(
  'runs a Savant specialist through three reads and records both unpriced rounds on the root (%s)',
  async (scenario) => {
    await withPackagedChat(provider, async ({ home, opened, rotateKey }) => {
      const { common, parent, store, persistence } = await savantSession(home, opened.db, false);
      const host = new DelegationHost({
        ...common,
        homeDir: home,
        ownerSessionId: parent.sessionId,
        parentAgent: parent.agent,
        parentTools: parent.wiredTools,
        parentDeployment: parent.context.modelDeployment,
        parentMaxCostMicrocents: undefined,
        parentCostMicrocents: () => 0,
        mode: () => 'ask',
        route: () => ({ provider, model }),
        assertAdmitting: () => undefined,
        onProgress: vi.fn(),
        onSettled: vi.fn(),
        buildSession: createDelegationSessionFactory({
          ...common,
          homeDir: home,
          buildSession: buildChatSession,
          parentUsage: parent.delegatedUsage,
        }),
      });
      const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
      const requests: unknown[] = [];
      const pending: number[] = [];
      // Keep each connection in the transport until we explicitly acknowledge disposal.
      let release = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const connect = vi
        .spyOn(nodeEgressDeps, 'openConnection')
        .mockImplementation((request, _signal, work) => {
          if (scenario === 'capacity') void work?.retainWork?.(() => held);
          pending.push(
            store.loadSessionCostBreakdown(parent.sessionId).coverage.pendingInvocations,
          );
          requests.push(JSON.parse(request.body ?? '{}'));
          return Promise.resolve({
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
            location: undefined,
            body: workerReply(requests.length === 1),
            dispose: () => undefined,
          });
        });
      try {
        persistence.start();
        parent.session.start();
        writeFileSync(join(common.cwd, 'probe.txt'), 'Savant ORIGINAL_RAW_INPUT');
        const launch = await host.delegateTask({
          name: 'probe',
          task: 'Check the project',
          tools: [...tools, 'write_file'],
        });
        if (launch.status !== 'accepted') throw new Error(launch.reason);
        expect(launch.note).toContain('inherits your primary provider and model');
        expect(launch.note).toContain('write_file');
        const result = await host.status([launch.worker.id], 5000);
        const connectionId = parent.delegatedUsage?.rootChatDeployment?.connectionId;
        if (!connectionId) throw new Error('Missing chat connection');
        expect(JSON.stringify([requests, parent.context, result])).not.toContain(connectionId);
        expect(result).toMatchObject([
          {
            worker: { status: 'completed', costComplete: false, tokens: { input: 60, output: 24 } },
            result: 'Checked.',
          },
        ]);
        expect(
          host.transcript(launch.worker.id).filter((row) => row.role === 'tool_result'),
        ).toMatchObject(tools.map((toolId) => ({ toolId, ok: true })));
        expect(pending).toEqual([1, 1]);
        const [first, second] = z
          .tuple([
            z.object({
              model: z.literal(model),
              tools: z.array(z.object({ function: z.object({ name: z.string() }) })),
            }),
            z.object({
              model: z.literal(model),
              messages: z.array(
                z.object({ role: z.string(), tool_call_id: z.string().optional() }),
              ),
            }),
          ])
          .parse(requests);
        expect(first.tools.map((tool) => tool.function.name).sort()).toEqual([...tools].sort());
        expect(
          second.messages
            .filter((message) => message.role === 'tool')
            .map((message) => message.tool_call_id),
        ).toEqual(['probe-0', 'probe-1', 'probe-2']);
        expect(store.loadSessionCostBreakdown(parent.sessionId)).toMatchObject({
          rows: [
            expect.objectContaining({ model, unpricedCalls: 2, inputTokens: 60, outputTokens: 24 }),
          ],
          coverage: { pendingInvocations: 0 },
        });

        expect(JSON.stringify(requests[1])).toContain('ORIGINAL_RAW_INPUT');
        await parent.session.sendMessage('UNRELATED_PARENT_TURN');
        const id = launch.worker.id;
        const followUp = { id, action: 'send' as const, message: 'FOLLOW_UP_INPUT' };
        if (scenario === 'capacity') {
          for (let n = 0; n < 5; n++)
            await parent.session.sendMessage('Separate request ' + String(n));
          expect(requests).toHaveLength(8);
          const full = await host.control(followUp);
          if (full.status !== 'refused') throw new Error('Accepted a saturated route');
          expect(full.reason).toMatch(/capacity|busy/i);
          expect(host.result(id)).toMatchObject({
            worker: { id, status: 'completed', tokens: { input: 60, output: 24 } },
            result: 'Checked.',
          });
          release();
          const deployment = parent.context.modelDeployment;
          if (!deployment) throw new Error('Missing route');
          await vi.waitFor(() =>
            expect(titleCapacity(provider, deployment.route, undefined)).toBe(true),
          );
          expect(requests).toHaveLength(8);
          expect(await host.control(followUp)).toMatchObject({ status: 'ok' });
          expect(await host.status([id], 5000)).toMatchObject([
            {
              worker: { id, status: 'completed', tokens: { input: 90, output: 36 } },
              result: 'Checked.',
            },
          ]);
          expect(requests).toHaveLength(9);
          return;
        }
        expect(await host.control(followUp)).toMatchObject({ status: 'ok' });
        const continued = await host.status([id], 5000);
        expect(continued).toMatchObject([
          {
            worker: { id, status: 'completed', tokens: { input: 90, output: 36 } },
            result: 'Checked.',
          },
        ]);
        const wire = z
          .object({
            messages: z.array(z.object({ role: z.string(), content: z.unknown().optional() })),
          })
          .parse(requests[3]);
        expect(wire.messages.map((row) => row.role)).toEqual([
          'system',
          'user',
          'assistant',
          'user',
        ]);
        const input = JSON.stringify(wire.messages);
        for (const text of ['Check the project', 'Checked.', 'FOLLOW_UP_INPUT'])
          expect(input).toContain(text);
        for (const text of ['UNRELATED_PARENT_TURN', 'ORIGINAL_RAW_INPUT'])
          expect(input).not.toContain(text);
        const fresh = await host.delegateTask({ name: 'probe', task: 'START_CLEAN', tools });
        if (fresh.status !== 'accepted') throw new Error(fresh.reason);
        expect(fresh.worker.id).not.toBe(id);
        await host.status([fresh.worker.id], 5000);
        const clean = JSON.stringify(requests[4]);
        expect(clean).toContain('START_CLEAN');
        for (const text of [
          'Checked.',
          'FOLLOW_UP_INPUT',
          'ORIGINAL_RAW_INPUT',
          'UNRELATED_PARENT_TURN',
        ])
          expect(clean).not.toContain(text);
        expect(requests).toHaveLength(5);
        // A new worker resolves the connection again. The route key alone
        // cannot tell that the operator replaced the account in the meantime.
        await rotateKey();
        expect(await host.control(followUp)).toMatchObject({ status: 'refused' });
        expect(requests).toHaveLength(5);
        expect(host.result(id)).toMatchObject({
          worker: { id, status: 'completed', tokens: { input: 90, output: 36 } },
          result: 'Checked.',
        });
        const next = await host.delegateTask({ name: 'second', task: 'Check again', tools });
        if (next.status !== 'accepted') throw new Error(next.reason);
        const stopped = await host.status([next.worker.id], 5000);
        expect(requests).toHaveLength(5);
        expect(stopped).toMatchObject([{ worker: { status: 'failed' } }]);
        expect(JSON.stringify(stopped)).toContain('connection changed');
        await host.close();
        expect(await host.control(followUp)).toMatchObject({ status: 'refused' });
        expect(requests).toHaveLength(5);
        expect(store.loadSessionCostBreakdown(parent.sessionId).coverage.pendingInvocations).toBe(
          0,
        );
      } finally {
        release();
        await host.close();
        parent.session.cancel();
        await parent.whenHostSafeToClose();
        await parent.closeOutputStore?.();
        await parent.closeMcp?.();
        persistence.close();
        connect.mockRestore();
        resolve.mockRestore();
      }
    });
  },
);

function savantWorkflow(withTools: boolean) {
  return `schema_version: '1.0'
workflow:
  id: savant-run
  agents:
    - id: writer
      provider: subq
      model: subq-savant-1.4
      system_prompt: Summarize the project.
      tools: ${JSON.stringify(withTools ? tools : [])}
  nodes:
    - {id: start, type: input}
    - {id: summarize, type: agent, agent_ref: writer}
    - {id: result, type: output}
  edges:
    - {from: start, to: summarize}
    - {from: summarize, to: result}
`;
}

it.each([false, true])(
  'runs a Savant workflow node with tools=%s and respects the parent cap',
  async (withTools) => {
    await withPackagedChat(provider, async ({ home }) => {
      const cwd = join(home, 'workspace');
      mkdirSync(cwd);
      writeFileSync(join(cwd, 'probe.txt'), 'Savant');
      const providers = createProviderResolver({}, undefined, {
        credentialSurface: 'home',
        reviewedRoutes: { home, cwd },
      });
      const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
      const requests: unknown[] = [];
      const pending = vi.fn();
      const cost = vi.fn();
      const connect = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation((request) => {
        requests.push(JSON.parse(request.body ?? '{}'));
        return Promise.resolve({
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
          location: undefined,
          body: workerReply(withTools && requests.length === 1),
          dispose: () => undefined,
        });
      });
      try {
        const input = {
          yaml: savantWorkflow(withTools),
          providers,
          workspaceDir: cwd,
          fsScopeTier: 'sandboxed' as const,
          homeDir: home,
          parentSessionId: randomUUID(),
          parentTools: tools,
          parentSpentMicrocents: () => 0,
          onUsagePending: pending,
          onCost: cost,
        };
        const capped = await runInlineWorkflow({ ...input, parentCapMicrocents: 100 });
        if (capped.status !== 'failed') throw new Error('Expected the unpriced node to fail');
        expect(capped.reason).toContain('price and token limits');
        expect(connect).not.toHaveBeenCalled();
        const result = await runInlineWorkflow(input);
        expect(result).toMatchObject({
          status: 'completed',
          costComplete: false,
          usageComplete: true,
          summary: [
            { nodeId: 'start', status: 'completed' },
            { nodeId: 'summarize', status: 'completed' },
            { nodeId: 'result', status: 'completed' },
          ],
        });
        const rounds = withTools ? 2 : 1;
        expect(requests).toHaveLength(rounds);
        expect(pending).toHaveBeenCalledWith(
          expect.objectContaining({ nodeId: 'summarize', providerManaged: true }),
        );
        expect(cost).toHaveBeenCalledTimes(rounds);
        expect(cost).toHaveBeenCalledWith(
          expect.objectContaining({ priced: false, inputTokens: 30, outputTokens: 12 }),
        );
        const first = z
          .object({
            model: z.literal(model),
            stream: z.literal(true),
            max_tokens: z.number().int().positive(),
          })
          .parse(requests[0]);
        expect(first.max_tokens).toBeLessThanOrEqual(4_000_000);
        if (withTools) {
          const advertised = z
            .object({ tools: z.array(z.object({ function: z.object({ name: z.string() }) })) })
            .parse(requests[0]);
          expect(advertised.tools.map((tool) => tool.function.name).sort()).toEqual(
            [...tools].sort(),
          );
          const { messages } = z
            .object({
              messages: z.array(
                z.object({
                  role: z.string(),
                  tool_call_id: z.string().optional(),
                  content: z.unknown().optional(),
                }),
              ),
            })
            .parse(requests[1]);
          const results = messages.filter(({ role }) => role === 'tool');
          expect(results.map(({ tool_call_id }) => tool_call_id)).toEqual([
            'probe-0',
            'probe-1',
            'probe-2',
          ]);
          expect(JSON.stringify(results[0]?.content)).toContain('probe.txt');
          expect(JSON.stringify(results[1]?.content)).toContain('Savant');
          expect(JSON.stringify(results[2]?.content)).toContain('probe.txt');
        }
      } finally {
        connect.mockRestore();
        resolve.mockRestore();
      }
    });
  },
);

it.each([false, true])(
  'runs a saved Savant workflow with its own connection (gate=%s)',
  async (gate) => {
    await withPackagedChat(provider, async ({ home }) => {
      const cwd = join(home, 'workspace');
      mkdirSync(cwd);
      const path = join(cwd, 'savant.relavium.yaml');
      const yaml = savantWorkflow(false);
      writeFileSync(
        path,
        gate
          ? yaml
              .replace(
                '    - {id: summarize',
                '    - {id: consent, type: human_gate, gate_type: approval}\n    - {id: summarize',
              )
              .replace(
                '    - {from: start, to: summarize}',
                '    - {from: start, to: consent}\n    - {from: consent, to: summarize}',
              )
          : yaml,
      );
      const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
      const connect = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation(() =>
        Promise.resolve({
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
          location: undefined,
          body: workerReply(false),
          dispose: () => undefined,
        }),
      );
      try {
        vi.stubEnv('HOME', home);
        vi.stubEnv('USERPROFILE', home);
        const { io, out, err } = captureIo();
        const ctx = {
          io,
          global: {
            json: true,
            color: false,
            cwd,
            configPath: undefined,
            verbosity: 'normal' as const,
          },
        };
        const code = await executeCommand('run', { positionals: [path], options: {} }, ctx);
        expect(code, err() + out()).toBe(gate ? 3 : 0);
        if (gate) {
          expect(connect).not.toHaveBeenCalled();
          const { runId } = z
            .object({ type: z.literal('run:paused'), runId: z.string() })
            .parse(parseNdjson(out()).at(-1));
          const resumed = await executeCommand(
            'gate',
            { positionals: [runId], options: { approve: true } },
            ctx,
          );
          expect(resumed, err() + out()).toBe(0);
        }
        expect(connect).toHaveBeenCalledTimes(1);
        expect(out()).toContain('Checked.');
      } finally {
        vi.unstubAllEnvs();
        connect.mockRestore();
        resolve.mockRestore();
      }
    });
  },
);

type CatalogAccount = Parameters<Parameters<typeof withPackagedChat>[1]>[0];

function observeAccountContext(
  { opened, providerUuid, approvalRevision }: CatalogAccount,
  id: string,
  maxOutputTokens?: number,
) {
  const key = { providerUuid, approvalRevision, routeId: 'default', bindingRevision: 1 };
  const accounts = createProviderObservationStore(opened.db);
  accounts.record(
    key,
    {
      start: accounts.start(key, () => undefined),
      checkedAt: Date.now(),
      status: 'complete',
      models: [
        {
          id,
          contextTokens: 8192,
          ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
          capabilities: {},
        },
      ],
    },
    () => undefined,
  );
}

// Simulate the same package with the new normalized limits + cache evidence.
// This does not grant signed or user-edited definitions packaged authority.
function useRefreshedSavant() {
  const entry = bundledProviderSetup(provider)?.models?.find((item) => item.id === model);
  const facts = bundledFeatures(provider, 'default', model);
  if (!entry || !facts) throw new Error('Expected Savant evidence');
  const { limits, capabilities } = entry;
  const { cache } = facts;
  onTestFinished(() => {
    Object.assign(entry, { limits, capabilities });
    facts.cache = cache;
  });
  Object.assign(entry, {
    limits: { ...limits, max_output_tokens: 4_000_000 },
    capabilities: { ...capabilities, prompt_cache: true },
  });
  facts.cache = 'automatic';
}

it.each([
  ['low', undefined, false, 16_384, 'low'],
  ['medium', undefined, false, 16_384, undefined],
  ['high', undefined, false, 16_384, 'high'],
  ['max', undefined, false, 16_384, 'max'],
  ['high', 16_384, false, 16_384, 'high'],
  ['high', 512, false, 512, 'high'],
  ['high', 16_384, 'output', 2048, 'high'],
  ['high', undefined, 'output', 2048, 'high'],
  ['high', undefined, 'context', 4096, 'high'],
  ['high', 16_384, 'context', undefined, 'high'],
  ['high', 4_000_000, false, undefined, 'high'],
  ['high', 32_768, false, 32_768, 'high'],
  ['high', undefined, 'refresh', 16_384, 'high'],
  ['high', 512, 'refresh', 512, 'high'],
  ['high', 32_768, 'refresh', 32_768, 'high'],
  ['high', 4_000_000, 'refresh', undefined, 'high'],
  ['high', 8000, 'tools', undefined, 'high'],
  ['high', 8000, 'framing', undefined, 'high'],
] as const)(
  'checks Savant workflow effort %s, cap %s and fixture %s',
  async (effort, limit, narrowed, cap, sentEffort) => {
    if (narrowed === 'refresh') useRefreshedSavant();
    await withPackagedChat(provider, async (account) => {
      if (narrowed && narrowed !== 'refresh')
        observeAccountContext(account, model, narrowed === 'output' ? 2048 : undefined);
      const { home } = account;
      const cwd = join(home, 'workspace');
      mkdirSync(cwd);
      const providers = createProviderResolver({}, undefined, {
        credentialSurface: 'home',
        reviewedRoutes: { home, cwd },
      });
      const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
      const connect = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation(() =>
        Promise.resolve({
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
          location: undefined,
          body: workerReply(false),
          dispose: () => undefined,
        }),
      );
      try {
        const yaml = savantWorkflow(narrowed === 'tools')
          .replace(
            'Summarize the project.',
            narrowed === 'framing' ? '🧭'.repeat(90) : 'Summarize the project.',
          )
          .replace('system_prompt:', 'reasoning_effort: ' + effort + '\n      system_prompt:')
          .replace(
            'agent_ref: writer',
            limit === undefined
              ? 'agent_ref: writer'
              : 'agent_ref: writer, max_tokens: ' + String(limit),
          );
        const onCost = vi.fn();
        const result = await runInlineWorkflow({
          yaml,
          providers,
          workspaceDir: cwd,
          fsScopeTier: 'sandboxed',
          homeDir: home,
          parentSessionId: randomUUID(),
          parentTools: tools,
          parentSpentMicrocents: () => 0,
          onUsagePending: vi.fn(),
          onCost,
        });
        if (cap === undefined) {
          expect(result.status).toBe('failed');
          if (result.status === 'failed' && narrowed === 'framing')
            expect(result.reason).toContain('approved route limit');
          expect(resolve).not.toHaveBeenCalled();
          expect(connect).not.toHaveBeenCalled();
          return;
        }
        expect(result).toMatchObject({
          status: 'completed',
          usageComplete: true,
          costComplete: false,
        });
        expect(connect).toHaveBeenCalledTimes(1);
        expect(onCost).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ priced: false, inputTokens: 30, outputTokens: 12 }),
        );
        const wire: unknown = JSON.parse(connect.mock.calls[0]?.[0].body ?? '{}');
        const adapter = createProviderResolver({}, undefined, {
          reviewedRoutes: { home, cwd, workflow: true },
        }).resolveProvider(provider, model);
        if (!adapter) throw new Error('Expected Savant deployment');
        const plan = prepareOutputCapPlan({
          provider,
          model,
          endpoint: 'custom',
          maxTokens: limit,
          providerOptions: undefined,
        });
        const quote = quoteScopedSpend(
          adapter,
          { model, messages: [], ...(limit === undefined ? {} : { maxTokens: limit }) },
          plan,
          { kind: 'run', id: randomUUID(), runNodeId: 'summarize', runStartedAt: Date.now() },
        );
        expect(quote?.outputLimit).toBe(cap);
        expect(wire).toHaveProperty('messages.0');
        expect(wire).toMatchObject({ model, stream: true, max_tokens: cap });
        expect(wire).not.toHaveProperty('max_completion_tokens');
        if (sentEffort === undefined) expect(wire).not.toHaveProperty('reasoning_effort');
        else expect(wire).toHaveProperty('reasoning_effort', sentEffort);
      } finally {
        connect.mockRestore();
        resolve.mockRestore();
      }
    });
  },
);

it('bounds workflow tool requests by the narrower EVREN account context', async () => {
  await withPackagedChat('evren', async (account) => {
    const { home } = account;
    observeAccountContext(account, 'glm-5.3');
    const cwd = join(home, 'workspace');
    mkdirSync(cwd);
    const providers = createProviderResolver({}, undefined, {
      credentialSurface: 'home',
      reviewedRoutes: { home, cwd },
    });
    const adapter = providers.resolveProvider('evren', 'glm-5.3');
    if (!adapter) throw new Error('Expected EVREN deployment');
    const plan = prepareOutputCapPlan({
      provider: 'evren',
      model: 'glm-5.3',
      endpoint: 'custom',
      maxTokens: 12000,
      providerOptions: undefined,
    });
    expect(
      quoteScopedSpend(adapter, { model: 'glm-5.3', messages: [], maxTokens: 12000 }, plan, {
        kind: 'run',
        id: randomUUID(),
        runNodeId: 'summarize',
        runStartedAt: Date.now(),
      }),
    ).toMatchObject({
      inputLimit: 8192,
      outputLimit: 8192,
    });
    const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
    const requests: unknown[] = [];
    const connect = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation((request) => {
      requests.push(JSON.parse(request.body ?? '{}'));
      return Promise.resolve(evrenReply());
    });
    const run = (cap: string) =>
      runInlineWorkflow({
        yaml: savantWorkflow(true)
          .replace('provider: subq', 'provider: evren')
          .replace('model: subq-savant-1.4', 'model: glm-5.3')
          .replace('      tools:', cap + '      tools:'),
        providers,
        workspaceDir: cwd,
        fsScopeTier: 'sandboxed',
        homeDir: home,
        parentTools: tools,
        parentSessionId: randomUUID(),
        parentSpentMicrocents: () => 0,
        onUsagePending: vi.fn(),
        onCost: vi.fn(),
      });
    try {
      for (const cap of ['', '      max_tokens: 12000\n', '      max_tokens: 512\n']) {
        const result = await run(cap);
        expect(result).toMatchObject({ status: 'completed' });
      }
      expect(requests).toMatchObject([
        { max_tokens: 8192 },
        { max_tokens: 8192 },
        { max_tokens: 512 },
      ]);
      // The same narrower input bound also governs settlement.
      connect.mockResolvedValueOnce(evrenReply(8193));
      const oversized = await run('      max_tokens: 512\n');
      expect(oversized).toMatchObject({
        status: 'failed',
        usageComplete: false,
        costComplete: false,
        reason:
          'internal: The provider reported token usage above the approved route limits. Total cost is unverified. Receipts · usage unknown for 1 call. Review /cost before retrying.',
      });
      expect(connect).toHaveBeenCalledTimes(4);
    } finally {
      connect.mockRestore();
      resolve.mockRestore();
    }
  });
});

function priceSavant({ opened, providerUuid, routeKey, approvalRevision }: CatalogAccount) {
  createRoutePriceOverrideStore(opened.db).replace(
    {
      providerUuid,
      provider,
      route: 'default',
      model,
      routeKey,
      approvalRevision,
      bindingRevision: 1,
    },
    {
      provider,
      route: 'default',
      model,
      unit: 'USD',
      scale: 8,
      effectiveFrom: '2026-01-01T00:00:00Z',
      evidenceRef: 'fixture',
      contextTiers: [],
      rates: [
        { meter: 'input_tokens', quantityUnit: 'tokens', amount: '1', per: 1000000 },
        { meter: 'output_tokens', quantityUnit: 'tokens', amount: '2', per: 1000000 },
      ],
    },
    undefined,
    Date.now(),
    () => undefined,
  );
}

function savantAnswer(requestRun: boolean, yaml = savantWorkflow(false), inputTokens = 30) {
  const message = requestRun
    ? {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'start-workflow',
            type: 'function',
            function: {
              name: 'run_workflow',
              arguments: JSON.stringify({ yaml }),
            },
          },
        ],
      }
    : { role: 'assistant', content: 'Checked.' };
  const payload = {
    id: 'fixture',
    model,
    choices: [{ index: 0, message, finish_reason: requestRun ? 'tool_calls' : 'stop' }],
    usage: {
      prompt_tokens: inputTokens,
      completion_tokens: 12,
      total_tokens: inputTokens + 12,
      prompt_tokens_details: { cached_tokens: 3 },
      completion_tokens_details: { reasoning_tokens: 0 },
    },
  };
  return {
    status: 200,
    headers: { 'content-type': 'application/json' },
    location: undefined,
    body: Readable.from([Buffer.from(JSON.stringify(payload))]),
    dispose: () => undefined,
  };
}

it.each([false, true])(
  'stops after a shared context receipt overflow (priced=%s)',
  async (priced) => {
    await withPackagedChat(provider, async (account) => {
      observeAccountContext(account, model);
      if (priced) priceSavant(account);
      const { home, opened } = account;
      const cwd = join(home, 'workspace');
      mkdirSync(cwd);
      const providers = createProviderResolver({}, undefined, {
        credentialSurface: 'home',
        reviewedRoutes: { home, cwd },
      });
      const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
      // Each counter fits separately. With twelve output tokens the total exceeds 8192.
      const connect = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation(() =>
        Promise.resolve(
          priced
            ? savantAnswer(false, undefined, 8181)
            : {
                status: 200,
                headers: { 'content-type': 'text/event-stream' },
                location: undefined,
                body: workerReply(false, model, 8181),
                dispose: () => undefined,
              },
        ),
      );
      try {
        const result = await runInlineWorkflow({
          yaml: savantWorkflow(false),
          providers,
          workspaceDir: cwd,
          fsScopeTier: 'sandboxed',
          homeDir: home,
          parentSessionId: randomUUID(),
          parentTools: tools,
          parentSpentMicrocents: () => 0,
          onUsagePending: vi.fn(),
          onCost: vi.fn(),
        });
        expect(connect).toHaveBeenCalledOnce();
        if (priced)
          expect(
            opened.db.$client.prepare('SELECT status, realized FROM route_spend_attempts').all(),
          ).toEqual([{ status: 'uncertain', realized: null }]);
        expect(result).toMatchObject({
          status: 'failed',
          usageComplete: false,
          costComplete: false,
        });
      } finally {
        connect.mockRestore();
        resolve.mockRestore();
      }
    });
  },
);

it.each(['account', 'packaged', 'refresh'])('resumes quoted Savant on %s', async (source) => {
  if (source === 'refresh') useRefreshedSavant();
  const narrowed = source === 'account';
  const outputLimit = narrowed ? 512 : 16_384;
  await withPackagedChat(provider, async (account) => {
    priceSavant(account);
    if (narrowed) observeAccountContext(account, model);
    const { home } = account;
    const cwd = join(home, 'workspace');
    mkdirSync(cwd);
    const path = join(cwd, 'priced.relavium.yaml');
    writeFileSync(
      path,
      savantWorkflow(false)
        .replace(
          '  agents:',
          '  budget: {max_cost_microcents: 1, on_exceed: pause_for_approval, strict_cost_cap: true}\n  agents:',
        )
        .replace('      tools:', narrowed ? '      max_tokens: 512\n      tools:' : '      tools:'),
    );
    const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
    const connect = vi
      .spyOn(nodeEgressDeps, 'openConnection')
      .mockImplementation(() => Promise.resolve(savantAnswer(false)));
    try {
      vi.stubEnv('HOME', home);
      vi.stubEnv('USERPROFILE', home);
      const { io, out, err } = captureIo();
      const ctx = {
        io,
        global: {
          json: true,
          color: false,
          cwd,
          configPath: undefined,
          verbosity: 'normal' as const,
        },
      };
      const paused = await executeCommand('run', { positionals: [path], options: {} }, ctx);
      expect(paused, err() + out()).toBe(3);
      expect(connect).not.toHaveBeenCalled();
      const { runId, nodeId, allowanceQuote } = BudgetPausedEventSchema.parse(
        parseNdjson(out()).find((event) => event['type'] === 'budget:paused'),
      );
      if (allowanceQuote?.kind !== 'quoted' || allowanceQuote.quote.amount.kind !== 'representable')
        throw new Error('Expected a priced allowance');
      expect(allowanceQuote.quote.provenance.entries).toMatchObject([
        {
          provider,
          model,
          estimate: {
            kind: 'scoped_route',
            inputLimit: narrowed ? 8192 : 4_000_000,
            outputLimit,
            microcents: narrowed ? 921600 : 403_276_800,
          },
        },
      ]);
      const quote = vi.spyOn(scopedSpending, 'quoteScopedSpend');
      onTestFinished(() => {
        quote.mockRestore();
      });
      const resumed = await executeCommand(
        'budget.resume',
        {
          positionals: [runId],
          options: { approveAmount: String(allowanceQuote.quote.amount.microcents) },
        },
        ctx,
      );
      expect(resumed, err() + out()).toBe(0);
      expect(quote.mock.calls[0]?.[3]).toMatchObject({
        kind: 'run',
        id: runId,
        runNodeId: nodeId,
      });
      expect(connect).toHaveBeenCalledOnce();
      const wire: unknown = JSON.parse(connect.mock.calls[0]?.[0].body ?? '{}');
      expect(wire).toMatchObject({ model, stream: false, max_tokens: outputLimit });
      expect(out()).toContain('Checked.');
    } finally {
      vi.unstubAllEnvs();
      connect.mockRestore();
      resolve.mockRestore();
    }
  });
});

it('keeps workflow catalog attempts text-only even on a vision-capable account', async () => {
  await withPackagedChat(provider, ({ home }) => {
    const providers = createProviderResolver({}, undefined, {
      reviewedRoutes: { home, cwd: home, workflow: true },
    });
    const adapter = providers.resolveProvider(provider, model);
    if (!adapter) throw new Error('Expected Savant deployment');
    const plan = prepareOutputCapPlan({
      provider,
      model,
      endpoint: 'custom',
      maxTokens: 512,
      providerOptions: undefined,
    });
    expect(() =>
      quoteScopedSpend(
        adapter,
        {
          model,
          maxTokens: 512,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'media', mimeType: 'image/png', source: { kind: 'base64', data: 'AAAA' } },
              ],
            },
          ],
        },
        plan,
        { kind: 'run', id: randomUUID(), runNodeId: 'summarize', runStartedAt: Date.now() },
      ),
    ).toThrow(/media/i);
  });
});

it('acknowledges the priced child invocation on the parent session ledger exactly once', async () => {
  await withPackagedChat(provider, async (account) => {
    const { home, opened, directory } = account;
    priceSavant(account);
    const { parent, store, persistence } = await savantSession(home, opened.db, true);
    const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
    let rounds = 0;
    const connect = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation(() => {
      const requestRun = ++rounds === 1;
      return Promise.resolve(savantAnswer(requestRun));
    });
    try {
      persistence.start();
      parent.session.start();
      const input = 'Run the generated workflow with SubQ.';
      persistence.beginUserTurn(input);
      await parent.session.sendMessage(input);
      expect(parent.inlineWorkflows?.list()).toMatchObject([
        { status: 'completed', costComplete: true, usageComplete: true },
      ]);
      expect(connect).toHaveBeenCalledTimes(3);
      expect(store.loadSessionCostBreakdown(parent.sessionId).coverage.pendingInvocations).toBe(0);
      const results = store
        .loadMessages(parent.sessionId)
        .flatMap((m) => m.content)
        .filter((p) => p.type === 'tool_result');
      expect(results).toMatchObject([{ outcome: 'ok' }]);
      const read = openReadOnlyClient(join(directory, 'history.db'));
      try {
        const counts = read.sqlite
          .prepare(
            "SELECT COUNT(*) AS calls, COUNT(session_cost_acknowledged_at) AS acknowledged FROM route_spend_attempts WHERE status='settled' AND realized > 0",
          )
          .get();
        expect(counts).toEqual({ calls: 3, acknowledged: 3 });
      } finally {
        read.sqlite.close();
      }
    } finally {
      parent.session.cancel();
      await parent.whenHostSafeToClose();
      await parent.closeOutputStore?.();
      await parent.closeMcp?.();
      persistence.close();
      connect.mockRestore();
      resolve.mockRestore();
    }
  });
});

function evrenReply(inputTokens = 30) {
  return {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
    location: undefined,
    body: workerReply(false, 'glm-5.3', inputTokens),
    dispose: () => undefined,
  };
}

it('uses a separately approved EVREN account inside a SubQ chat', async () => {
  await withPackagedChat(provider, async (account) => {
    const { home, opened } = account;
    priceSavant(account);
    await account.addAccount('evren');
    const { parent, store, persistence } = await savantSession(home, opened.db, true);
    const yaml = savantWorkflow(false)
      .replace('provider: subq', 'provider: evren')
      .replace('model: subq-savant-1.4', 'model: glm-5.3');
    const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
    const connect = vi
      .spyOn(nodeEgressDeps, 'openConnection')
      .mockRejectedValue(new Error('Unexpected request'))
      .mockResolvedValueOnce(savantAnswer(true, yaml))
      .mockResolvedValueOnce(evrenReply())
      .mockResolvedValueOnce(savantAnswer(false));
    try {
      persistence.start();
      parent.session.start();
      const input = 'Run the generated workflow.';
      persistence.beginUserTurn(input);
      await parent.session.sendMessage(input);
      expect(parent.inlineWorkflows?.list()).toMatchObject([
        {
          status: 'completed',
          costComplete: false,
          usageComplete: true,
        },
      ]);
      expect(connect.mock.calls.map(([request]) => request)).toMatchObject([
        {
          url: 'https://api.subq.ai:443/v1/chat/completions',
          headers: { authorization: 'Bearer fixture-subq-1' },
        },
        {
          url: 'https://evren-llmapi.ssyz.org.tr:443/v1/chat/completions',
          headers: { authorization: 'Bearer fixture-evren-1' },
        },
        {
          url: 'https://api.subq.ai:443/v1/chat/completions',
          headers: { authorization: 'Bearer fixture-subq-1' },
        },
      ]);
      expect(store.loadSessionCostBreakdown(parent.sessionId).rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            model: 'glm-5.3',
            inputTokens: 30,
            outputTokens: 12,
            unpricedCalls: 1,
          }),
        ]),
      );
    } finally {
      parent.session.cancel();
      await parent.whenHostSafeToClose();
      await parent.closeOutputStore?.();
      await parent.closeMcp?.();
      persistence.close();
      connect.mockRestore();
      resolve.mockRestore();
    }
  });
});

it('requires a separate approval and keychain binding for a workflow fallback', async () => {
  await withPackagedChat(provider, async ({ home, addAccount }) => {
    const cwd = join(home, 'workspace');
    mkdirSync(cwd);
    const yaml = savantWorkflow(false)
      .replace('provider: subq', 'provider: anthropic')
      .replace(
        'model: subq-savant-1.4',
        'model: claude-sonnet-4-6\n      retry: {max: 1, backoff: linear}\n      fallback_chain: [{provider: evren, model: glm-5.3, max_attempts: 1}]',
      );
    const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
    const connect = vi
      .spyOn(nodeEgressDeps, 'openConnection')
      .mockImplementation(() => Promise.resolve(evrenReply()));
    const primaryRequest = vi.fn();
    const run = () => {
      const reviewed = createProviderResolver({}, undefined, {
        credentialSurface: 'home',
        reviewedRoutes: { home, cwd },
      });
      const primary = scriptedProvider(
        [
          [
            {
              type: 'error',
              error: makeLlmError({
                provider: 'anthropic',
                kind: 'rate_limit',
                message: 'synthetic rate limit',
              }),
            },
          ],
        ],
        'anthropic',
        primaryRequest,
      );
      return runInlineWorkflow({
        yaml,
        providers: {
          ...reviewed,
          ...offlineResolution((id, name, selected) =>
            id === 'anthropic' ? primary : reviewed.resolveProvider(id, name, selected),
          ),
          keyFor: (id) => (id === 'anthropic' ? 'fixture-primary' : reviewed.keyFor(id)),
        },
        workspaceDir: cwd,
        fsScopeTier: 'sandboxed',
        homeDir: home,
        parentSessionId: randomUUID(),
        parentSpentMicrocents: () => 0,
        onUsagePending: vi.fn(),
        onCost: vi.fn(),
      });
    };
    try {
      const refused = await run();
      if (refused.status !== 'failed') throw new Error('Expected a missing fallback approval');
      expect(refused.reason).toContain('Review the saved deployment for fallback 1');
      expect(connect).not.toHaveBeenCalled();
      expect(primaryRequest).not.toHaveBeenCalled();
      await addAccount('evren');
      const accepted = await run();
      expect(primaryRequest).toHaveBeenCalledOnce();
      expect(accepted).toMatchObject({
        status: 'completed',
        costComplete: false,
      });
      expect(connect).toHaveBeenCalledOnce();
      expect(connect.mock.calls[0]?.[0]).toMatchObject({
        url: 'https://evren-llmapi.ssyz.org.tr:443/v1/chat/completions',
        headers: { authorization: 'Bearer fixture-evren-1' },
      });
    } finally {
      connect.mockRestore();
      resolve.mockRestore();
    }
  });
});

it('pins an opted-in EVREN worker under a SubQ parent and charges its root once', async () => {
  await withPackagedChat(provider, async (account) => {
    const { home, opened } = account;
    priceSavant(account);
    await account.addAccount('evren');
    const { parent, store, persistence, common } = await savantSession(home, opened.db, false);
    const catalog = createModelCatalogPort({
      db: opened.db,
      providers: common.providers,
      now: Date.now,
      uuid: randomUUID,
    });
    const choices = new WorkerChoices({
      catalog,
      parent: { provider, model },
      current: () => true,
      capped: () => false,
      mode: () => 'ask',
      parentCurrent: () => true,
      review: async (review) => {
        const i = review.options.findIndex((entry) => entry.title === 'glm-5.3');
        if (i < 0) throw new Error('EVREN unavailable');
        await review.prepare?.([i]);
        review.decision([i], 'chat');
        return Promise.resolve(true);
      },
    });
    const host = new DelegationHost({
      ...common,
      homeDir: home,
      ownerSessionId: parent.sessionId,
      parentAgent: parent.agent,
      parentTools: parent.wiredTools,
      parentDeployment: parent.context.modelDeployment,
      parentMaxCostMicrocents: undefined,
      parentCostMicrocents: () => 0,
      mode: () => 'ask',
      route: () => ({ provider, model }),
      choices,
      assertAdmitting: () => undefined,
      onProgress: vi.fn(),
      onSettled: vi.fn(),
      buildSession: createDelegationSessionFactory({
        ...common,
        homeDir: home,
        buildSession: buildChatSession,
        parentUsage: parent.delegatedUsage,
      }),
    });
    const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
    const connect = vi
      .spyOn(nodeEgressDeps, 'openConnection')
      .mockRejectedValue(new Error('Unexpected request'))
      .mockResolvedValueOnce(evrenReply());
    try {
      persistence.start();
      parent.session.start();
      const capped = new WorkerChoices({
        catalog,
        parent: {
          provider,
          model,
          ...(parent.context.modelDeployment ? { deployment: parent.context.modelDeployment } : {}),
        },
        current: () => true,
        parentCurrent: () => true,
        mode: () => 'ask',
        capped: () => true,
        review: () => Promise.resolve(false),
      });
      expect(
        await capped.browse({ purpose: 'worker', tools: true, query: model }, 1, {}),
      ).toMatchObject({
        models: [
          {
            model,
            choice: 'inherit',
            tools: 'bounded attempt',
            pricing: { kind: 'metered', unit: 'USD per million tokens', input: '1', output: '2' },
          },
        ],
      });
      capped.close();
      const offered = await choices.browse(
        { purpose: 'worker', tools: false, review: true, query: 'glm-5.3' },
        1,
        {},
      );
      if (!('models' in offered) || !offered.models[0]) throw new Error('No reviewed choice');
      expect(connect).not.toHaveBeenCalled();
      const launch = await host.delegateTask({
        name: 'Reviewer',
        task: 'Review example',
        tools: [],
        choice: { key: offered.models[0].choice },
      });
      if (launch.status !== 'accepted') throw new Error(launch.reason);
      const result = await host.status([launch.worker.id], 5000);
      expect(result).toMatchObject([{ worker: { status: 'completed' } }]);
      expect(connect.mock.calls.map(([request]) => request)).toMatchObject([
        {
          url: 'https://evren-llmapi.ssyz.org.tr:443/v1/chat/completions',
          headers: { authorization: 'Bearer fixture-evren-1' },
        },
      ]);
      expect(store.loadSessionCostBreakdown(parent.sessionId).rows).toMatchObject([
        { model: 'glm-5.3', inputTokens: 30, outputTokens: 12, unpricedCalls: 1 },
      ]);
      choices.withdraw();
      expect(
        await host.control({ action: 'send', id: launch.worker.id, message: 'Again' }),
      ).toMatchObject({ status: 'refused' });
      expect(connect).toHaveBeenCalledOnce();
    } finally {
      choices.close();
      await host.close();
      parent.session.cancel();
      await parent.whenHostSafeToClose();
      await parent.closeOutputStore?.();
      await parent.closeMcp?.();
      persistence.close();
      connect.mockRestore();
      resolve.mockRestore();
    }
  });
}, 15000);

it.each([true, false])(
  'pins a reviewed alternate account before first transport and rejects external replacement (during review %s)',
  async (during) => {
    await withPackagedChat('evren', async ({ home, opened, replaceKeyExternally }) => {
      const cwd = join(home, 'workspace');
      mkdirSync(cwd);
      const providers = createProviderResolver({}, undefined, {
        credentialSurface: 'home',
        reviewedRoutes: { home, cwd },
      });
      const catalog = createModelCatalogPort({
        db: opened.db,
        providers,
        now: Date.now,
        uuid: randomUUID,
      });
      const choices = new WorkerChoices({
        catalog,
        parent: { provider, model },
        current: () => true,
        capped: () => false,
        mode: () => 'ask',
        parentCurrent: () => true,
        review: async (review) => {
          expect(await review.prepare?.([0])).toBe(true);
          if (during) replaceKeyExternally();
          review.decision([0], 'chat');
          return Promise.resolve(true);
        },
      });
      const offered = await choices.browse(
        { purpose: 'worker', tools: false, review: true, query: 'glm-5.3' },
        1,
        {},
      );
      if (during) {
        expect(offered).toHaveProperty('status', 'refused');
        choices.close();
        return;
      }
      if (!('models' in offered) || !offered.models[0]) throw new Error('Expected an alternate');
      const key = offered.models[0].choice;
      const selected = choices.admit({ key }, 'worker', false, {});
      if ('reason' in selected) throw new Error(selected.reason);
      expect(selected.valid()).toBe(true);
      replaceKeyExternally();
      expect(selected.valid()).toBe(false);
      expect(selected.returns()).toBe(false);
      expect(choices.admit({ key }, 'worker', false, {})).toHaveProperty('reason');
      choices.close();
    });
  },
);

it.each(['primary', 'fallback', 'released fallback', 'unused'] as const)(
  'checks the observed %s catalog account on first use and report access',
  async (kind) => {
    await withPackagedChat('evren', async ({ home, opened, addAccount, rotateKey }) => {
      await addAccount(provider);
      const { parent, common, persistence } = await savantSession(home, opened.db, false);
      const projectConfigDir = join(common.cwd, '.relavium');
      mkdirSync(join(projectConfigDir, 'agents'), { recursive: true });
      writeFileSync(
        join(projectConfigDir, 'agents', 'reader.agent.yaml'),
        [
          'id: reader',
          'system_prompt: Review the notes.',
          ...(kind === 'primary'
            ? ['provider: evren', 'model: glm-5.3']
            : [
                'provider: anthropic',
                'model: claude-sonnet-4-6',
                'fallback_chain: [{provider: evren, model: glm-5.3, max_attempts: 1}]',
              ]),
        ].join('\n'),
      );
      const primaryRequest = vi.fn();
      const primary = scriptedProvider(
        kind === 'unused'
          ? [textTurn('Native reply')]
          : Array.from({ length: 4 }, () => [
              {
                type: 'error' as const,
                error: makeLlmError({
                  provider: 'anthropic',
                  kind: 'rate_limit',
                  message: 'Synthetic signal',
                }),
              },
            ]),
        'anthropic',
        primaryRequest,
      );
      const reviewed = common.providers;
      const providers: typeof reviewed = {
        ...reviewed,
        ...offlineResolution((id, name, selected) =>
          id === 'anthropic' ? primary : reviewed.resolveProvider(id, name, selected),
        ),
        keyFor: (id) => (id === 'anthropic' ? 'fixture-primary' : reviewed.keyFor(id)),
        hasKey: (id) => id === 'anthropic' || reviewed.hasKey?.(id) === true,
      };
      const outcomes: DelegatedOutcome[] = [];
      const host = new DelegationHost({
        ...common,
        providers,
        projectConfigDir,
        homeDir: home,
        ownerSessionId: parent.sessionId,
        parentAgent: parent.agent,
        parentTools: parent.wiredTools,
        parentDeployment: parent.context.modelDeployment,
        parentMaxCostMicrocents: undefined,
        parentCostMicrocents: () => 0,
        mode: () => 'ask',
        route: () => ({ provider, model }),
        assertAdmitting: () => undefined,
        onProgress: vi.fn(),
        onSettled: (result) => {
          outcomes.push(result);
        },
        buildSession: createDelegationSessionFactory({
          ...common,
          providers,
          homeDir: home,
          buildSession: buildChatSession,
          parentUsage: parent.delegatedUsage,
        }),
      });
      if (!parent.liveEvidence) throw new Error('Missing live evidence');
      host.bindEvidence(parent.liveEvidence);
      const resolve = vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['8.8.4.4']);
      const connect = vi
        .spyOn(nodeEgressDeps, 'openConnection')
        .mockRejectedValue(new Error('Unexpected request'))
        .mockResolvedValueOnce(evrenReply());
      try {
        persistence.start();
        parent.session.start();
        const launch = await host.invokeCatalog('reader', { task: 'Review the notes' });
        if (launch.status !== 'accepted') throw new Error(launch.reason);
        const { id } = launch.worker;
        const result = await host.status([id], 8000);
        expect(result).toMatchObject([{ worker: { status: 'completed' } }]);
        expect(connect).toHaveBeenCalledTimes(kind === 'unused' ? 0 : 1);
        expect(primaryRequest.mock.calls.length > 0).toBe(kind !== 'primary');
        const source = outcomes[0];
        if (!source) throw new Error('Missing report');
        expect(host.isDeliveryPending(source)).toBe(true);
        if (kind === 'released fallback' || kind === 'unused') {
          host.recordDelivery(source, { state: 'sent' });
          const review = host.operator.previewForget?.(id);
          if (!review || !host.operator.confirmForget?.(review)) throw new Error('Missing context');
          expect(host.operator.contextStatus?.(id)).toBe('released');
        }
        expect(host.operator.shareRefusal?.(id)).toBeUndefined();
        await rotateKey();
        if (kind === 'primary' || kind === 'fallback')
          expect(host.isDeliveryPending(source)).toBe(false);
        if (kind === 'unused') expect(host.operator.shareRefusal?.(id)).toBeUndefined();
        else expect(host.operator.shareRefusal?.(id)).toContain('permission ended');
        expect(host.result(id)).toMatchObject({
          result: kind === 'unused' ? 'Native reply' : 'Checked.',
        });
      } finally {
        await host.close();
        parent.session.cancel();
        await parent.whenHostSafeToClose();
        await parent.closeOutputStore?.();
        await parent.closeMcp?.();
        persistence.close();
        connect.mockRestore();
        resolve.mockRestore();
      }
    });
  },
  15000,
);
