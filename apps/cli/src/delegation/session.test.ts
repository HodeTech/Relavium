import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentDefinition } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildChatSession, type DelegatedUsageWriter } from '../chat/session-host.js';
import { scriptedProvider, scriptedResolver, textTurn } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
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
