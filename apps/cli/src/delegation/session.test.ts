import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentDefinition } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildChatSession, type DelegatedUsageWriter } from '../chat/session-host.js';
import { scriptedProvider, scriptedResolver, textTurn } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { noInstructions } from '../instructions/options.js';
import { ownSessionSubscriber } from '../chat/session-presentation.js';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { DelegationHost } from './host.js';
import { createDelegationSessionFactory } from './session.js';

let cwd: string;
let home: string;

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-child-session-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-child-session-home-')));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

function testLedger(): DelegatedUsageWriter {
  let ordinal = 0;
  return {
    sessionId: 'root',
    begin: (draft) =>
      Promise.resolve({
        producerId: 'root',
        dispatchId: 'test',
        ordinal: ++ordinal,
        round: draft.round,
        chainAttempt: draft.chainAttempt,
      }),
    disposition: () => undefined,
    persistCommitment: () => Promise.resolve(),
    record: () => undefined,
  };
}

const CHILD: AgentDefinition = {
  id: 'pr-reviewer',
  provider: 'anthropic',
  model: 'claude-haiku-4-5',
  system_prompt: 'Review the supplied change and return evidence.',
  tools: ['read_file'],
};

recordingCase('records each forwarded incomplete receipt only on the root session', async () => {
  const events = await verifyRecording(['usage_unknown', 'usage_unknown'], async () => {
    let counter = 0;
    const common = {
      cwd,
      homeDir: home,
      projectConfigDir: undefined,
      now: Date.now,
      uuid: () => 'child-unknown-' + String(++counter),
    };
    const root = await buildChatSession({
      ...common,
      uuid: () => 'root',
      requestContext: 'none',
      instructions: noInstructions,
      agentRef: undefined,
      agent: CHILD,
      providers: scriptedResolver([]),
      chat: resolveConfig({}).chat,
    });
    if (!root.delegatedUsage) throw new Error('parent usage unavailable');
    const disposition = vi.fn();
    root.attachUsageWriter({
      ...testLedger(),
      readSnapshot: () => ({
        cumulativeCostMicrocents: 0,
        cumulativeUnpricedCalls: 0,
        usageCoverage: {
          unverified: false,
          pendingInvocations: 0,
          unknownCalls: disposition.mock.calls.length,
        },
      }),
      begin: (draft) =>
        Promise.resolve({
          producerId: 'root',
          dispatchId: draft.nodeId,
          ordinal: ++counter,
          round: draft.round,
          chainAttempt: draft.chainAttempt,
        }),
      disposition,
      initialCoverage: () => ({
        coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
        models: [],
        started: true,
        highWater: 0,
      }),
    });
    const unsubscribe = root.handle.subscribe(ownSessionSubscriber(undefined, () => {}));
    root.session.start();
    const host = new DelegationHost({
      ...common,
      ownerSessionId: 'root',
      parentAgent: CHILD,
      parentTools: [],
      parentMaxCostMicrocents: undefined,
      parentCostMicrocents: () => 0,
      mode: () => 'ask',
      route: () => ({ provider: CHILD.provider, model: CHILD.model }),
      assertAdmitting: () => undefined,
      onProgress: vi.fn(),
      onSettled: (result) => host.recordDelivery(result, { state: 'sent' }),
      buildSession: createDelegationSessionFactory({
        ...common,
        parentUsage: root.delegatedUsage,
        buildSession: buildChatSession,
        chat: resolveConfig({}).chat,
        providers: scriptedResolver(
          Array.from({ length: 2 }, () => [
            { type: 'text_delta', text: 'reply' },
            {
              type: 'stop',
              stopReason: 'stop',
              usage: { kind: 'missing', reason: 'not_reported' },
            },
          ]),
        ),
      }),
    });
    try {
      for (const name of ['alpha', 'beta']) {
        const launch = await host.delegateTask({ name, task: 'synthetic check' });
        if (launch.status !== 'accepted') throw new Error(launch.reason);
        await host.status([launch.worker.id], 3000);
        expect(host.result(launch.worker.id)).toMatchObject({ result: 'reply' });
      }
      expect(disposition).toHaveBeenCalledTimes(2);
    } finally {
      await host.close();
      unsubscribe();
      root.session.cancel();
      await root.whenHostSafeToClose();
      await root.closeOutputStore?.();
      await root.closeMcp?.();
    }
  });
  expect(events[0]?.stream).toBe(events[1]?.stream);
  expect(events[0]?.sequence).not.toBe(events[1]?.sequence);
});

describe('the delegated child-session factory', () => {
  it('builds a one-shot child with the host’s capabilities and no delegation of its own', async () => {
    const build = createDelegationSessionFactory({
      parentUsage: testLedger(),
      buildSession: (options) => {
        expect(options.afterTurnCompaction).toBe(false);
        return buildChatSession(options);
      },
      cwd,
      projectConfigDir: undefined,
      homeDir: home,
      providers: scriptedResolver([textTurn('the child answer')]),
      chat: resolveConfig({}).chat,
      now: Date.now,
      uuid: () => 'child-session',
    });
    const built = await build(CHILD, {
      maxCostMicrocents: 10_000_000,
      onListenerError: (note) => {
        throw new Error(note);
      },
    });
    const events: string[] = [];
    const unsubscribe = built.handle.subscribe((event) => {
      if (event.type === 'session:turn_completed')
        events.push(event.error?.message ?? event.stopReason);
    });
    try {
      built.session.start();
      await built.session.sendMessage('[Delegated task]\nReview the diff');
      expect(events).toEqual(['stop']);
      expect(built.wiredTools).toContain('read_file');
      for (const forbidden of [
        'delegate_task',
        'invoke_agent',
        'list_agents',
        'delegation_status',
        'delegation_control',
        'save_agent',
        'ask_user',
      ])
        expect(built.wiredTools).not.toContain(forbidden);
    } finally {
      unsubscribe();
      built.session.cancel();
      await built.whenHostSafeToClose();
      await built.closeOutputStore?.();
      await built.closeMcp?.();
    }
  });

  it('reuses the selected route for an ephemeral child and cannot fall back to another route', async () => {
    const agent = { ...CHILD, provider: 'example-relay', model: 'Exact-Model' };
    const deployment = {
      provider: agent.provider,
      model: agent.model,
      route: 'reviewed',
      routeKey: 'b'.repeat(64),
    };
    const other = { ...deployment, route: 'other', routeKey: 'a'.repeat(64) };
    const provider = { ...scriptedProvider([textTurn('result')]), id: agent.provider };
    let selectedEnabled = true;
    const resolveProvider = vi.fn((_id: string, _model?: string, selected?: typeof deployment) =>
      selected?.routeKey === deployment.routeKey
        ? selectedEnabled
          ? provider
          : undefined
        : provider,
    );
    const build = createDelegationSessionFactory({
      parentUsage: testLedger(),
      buildSession: buildChatSession,
      cwd,
      homeDir: home,
      projectConfigDir: undefined,
      providers: { resolveProvider, inspectModelDeployment: () => other, keyFor: () => '' },
      chat: resolveConfig({}).chat,
      now: Date.now,
      uuid: () => 'selected-child',
    });
    const options = {
      maxCostMicrocents: undefined,
      modelDeployment: deployment,
      onListenerError: vi.fn(),
    };
    const child = await build(agent, options);
    expect(child.context.modelDeployment).toEqual(deployment);
    await child.whenHostSafeToClose();
    selectedEnabled = false;
    resolveProvider.mockClear();
    await expect(build(agent, options)).rejects.toThrow(/no active connection/i);
    expect(resolveProvider).toHaveBeenCalledWith(agent.provider, agent.model, deployment);
    expect(resolveProvider).not.toHaveBeenCalledWith(agent.provider, agent.model, other);
  });

  it.each([undefined, 1])(
    'enforces only the configured worker cost cap (%s)',
    async (maxCostMicrocents) => {
      const agent = { ...CHILD, model: 'claude-haiku-4-5', max_tokens: 128 };
      const requests = vi.fn();
      const build = createDelegationSessionFactory({
        parentUsage: testLedger(),
        buildSession: buildChatSession,
        cwd,
        projectConfigDir: undefined,
        homeDir: home,
        providers: scriptedResolver([textTurn('worker reply')], 'anthropic', requests),
        chat: { ...resolveConfig({}).chat, maxCostMicrocents: 1, onExceed: 'fail' },
        now: Date.now,
        uuid: () => 'worker-budget',
      });
      const child = await build(agent, { maxCostMicrocents, onListenerError: vi.fn() });
      const terminals: string[] = [];
      const unsubscribe = child.handle.subscribe((event) => {
        if (event.type === 'session:turn_completed')
          terminals.push(event.error?.code ?? event.stopReason);
      });
      try {
        child.session.start();
        await child.session.sendMessage('Inspect the supplied text.');
        const capped = maxCostMicrocents !== undefined;
        expect(requests).toHaveBeenCalledTimes(capped ? 0 : 1);
        expect(terminals).toEqual([capped ? 'budget_exceeded' : 'stop']);
      } finally {
        unsubscribe();
        child.session.cancel();
        await child.whenHostSafeToClose();
        await child.closeOutputStore?.();
      }
    },
  );

  it('refuses a child whose provider has no usable key', async () => {
    const build = createDelegationSessionFactory({
      parentUsage: testLedger(),
      buildSession: buildChatSession,
      cwd,
      projectConfigDir: undefined,
      homeDir: home,
      providers: {
        resolveProvider: () => undefined,
        keyFor: () => {
          throw new Error('no key');
        },
        hasKey: () => false,
      },
      chat: resolveConfig({}).chat,
      now: Date.now,
      uuid: () => 'child-session',
    });
    await expect(
      build(CHILD, { maxCostMicrocents: undefined, onListenerError: vi.fn() }),
    ).rejects.toThrow(/key/i);
  });
});

it.each(['', 'summary'])(
  'charges a worker summary once, even if it fails before the successful foreground request (%j)',
  async (summary) => {
    const requests = vi.fn();
    const provider = {
      ...scriptedProvider(
        [textTurn('word '.repeat(3500)), textTurn('second'), textTurn(summary), textTurn('third')],
        CHILD.provider,
        requests,
      ),
      contextLimit: () => 32768,
    };
    const common = {
      cwd,
      homeDir: home,
      projectConfigDir: undefined,
      now: Date.now,
      uuid: () => 'child-budget',
    };
    const record = vi.fn<DelegatedUsageWriter['record']>();
    const events: string[] = [];
    let unsubscribe: (() => void) | undefined;
    const host = new DelegationHost({
      ...common,
      ownerSessionId: 'root',
      parentAgent: CHILD,
      parentTools: [],
      childMaxTotalTokens: 60,
      parentMaxCostMicrocents: undefined,
      parentCostMicrocents: () => 0,
      mode: () => 'ask',
      route: () => ({ provider: CHILD.provider, model: CHILD.model }),
      assertAdmitting: () => undefined,
      onProgress: vi.fn(),
      onSettled: vi.fn(),
      buildSession: createDelegationSessionFactory({
        ...common,
        parentUsage: { ...testLedger(), record },
        buildSession: async (options) => {
          const built = await buildChatSession(options);
          unsubscribe = built.handle.subscribe((event) => events.push(event.type));
          return built;
        },
        providers: { resolveProvider: () => provider, keyFor: () => 'offline' },
        chat: { ...resolveConfig({}).chat, autoCompact: true, compactThreshold: 0.1 },
      }),
    });
    try {
      const launch = await host.delegateTask({ name: 'reader', task: 'first' });
      if (launch.status !== 'accepted') throw new Error(launch.reason);
      const id = launch.worker.id;
      const send = (message: string) => host.control({ action: 'send', id, message });
      for (const text of ['second', 'third']) {
        await host.status([id], 1000);
        expect(await send(text)).toMatchObject({ status: 'ok' });
      }
      await host.status([id], 1000);
      expect(events).toContain(summary ? 'session:compacted' : 'session:compaction_failed');
      // The root ledger receives the same four disjoint attempts in both cases.
      expect(record.mock.calls.map(([draft]) => [draft.inputTokens, draft.outputTokens])).toEqual([
        [10, 5],
        [10, 5],
        [10, 5],
        [10, 5],
      ]);
      const retry = await send('fourth');
      if (retry.status !== 'refused') throw new Error('admitted past the cap');
      expect(retry.reason).toContain('60 of 60');
      expect(host.list()[0]).toMatchObject({
        status: 'completed',
        tokens: { input: 40, output: 20 },
        usageComplete: true,
      });
      expect(host.result(id)).toMatchObject({ result: 'third' });
      expect(requests).toHaveBeenCalledTimes(4);
    } finally {
      unsubscribe?.();
      await host.close();
    }
  },
);
