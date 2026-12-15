import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { createSessionStore, createSessionUsageStore, nodeEgressDeps } from '@relavium/db';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession } from '../chat/session-host.js';
import { resolveConfig } from '../config/resolve.js';
import { createProviderResolver } from '../engine/providers.js';
import { withPackagedChat } from '../home/packaged-chat.test-support.js';
import { noInstructions } from '../instructions/options.js';
import { DelegationHost } from './host.js';
import { createDelegationSessionFactory } from './session.js';

const provider = 'subq';
const model = 'subq-savant-1.4';
const tools = ['list_directory', 'read_file', 'search_files'];

function workerReply(first: boolean) {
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
        prompt_tokens: 30,
        prompt_tokens_details: { cached_tokens: 0 },
        completion_tokens: 12,
        completion_tokens_details: { reasoning_tokens: 0 },
        total_tokens: 42,
      },
    },
  ];
  const body = frames
    .map((frame) => 'data: ' + JSON.stringify({ id: 'probe', model, ...frame }) + '\n\n')
    .join('');
  return Readable.from([Buffer.from(body + 'data: [DONE]\n\n')]);
}

it.skipIf(process.platform === 'win32')(
  'runs a Savant specialist through three reads and records both unpriced rounds on the root',
  async () => {
    await withPackagedChat(provider, async ({ home, opened, rotateKey }) => {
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
        agent: { id: 'parent', provider, model, tools, system_prompt: 'Check the project.' },
        modelDeployment: deployment,
        operatorHomeDir: home,
        agentRef: undefined,
        instructions: noInstructions,
        requestContext: 'none',
        outputStoreFactory: () => Promise.resolve(undefined),
      });
      const store = createSessionStore(opened.db);
      const persistence = createSessionPersister({
        store,
        usageStore: createSessionUsageStore(opened.db),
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
      const connect = vi.spyOn(nodeEgressDeps, 'openConnection').mockImplementation((request) => {
        pending.push(store.loadSessionCostBreakdown(parent.sessionId).coverage.pendingInvocations);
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

        // A new worker resolves the connection again. The route key alone
        // cannot tell that the operator replaced the account in the meantime.
        await rotateKey();
        const next = await host.delegateTask({ name: 'second', task: 'Check again', tools });
        if (next.status !== 'accepted') throw new Error(next.reason);
        const stopped = await host.status([next.worker.id], 5000);
        expect(requests).toHaveLength(2);
        expect(stopped).toMatchObject([{ worker: { status: 'failed' } }]);
        expect(JSON.stringify(stopped)).toContain('connection changed');
        expect(store.loadSessionCostBreakdown(parent.sessionId).coverage.pendingInvocations).toBe(
          0,
        );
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
);
