import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type {
  AgentDefinition,
  AskUserRequest,
  SessionStreamHandleEvent,
  SessionTurnPolicy,
} from '@relavium/core';
import { DELEGATION_RESULT_MAX_CHARS, DelegationLaunchSchema } from '@relavium/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DelegationHost,
  type DelegatedChildSession,
  type DelegatedOutcome,
  type DelegationSessionFactory,
} from './host.js';

const PARENT: AgentDefinition = {
  id: 'relavium-chat',
  model: 'claude-test',
  provider: 'anthropic',
  system_prompt: 'parent',
};

let sequence = 0;
function base<T extends string>(
  type: T,
  sessionId: string,
): {
  readonly type: T;
  readonly sessionId: string;
  readonly timestamp: string;
  readonly sequenceNumber: number;
} {
  sequence += 1;
  return {
    type,
    sessionId,
    timestamp: new Date(sequence).toISOString(),
    sequenceNumber: sequence,
  };
}

class FakeChild implements DelegatedChildSession {
  context?: NonNullable<DelegatedChildSession['context']>;
  readonly sent: string[] = [];
  readonly wiredTools = [
    'read_file',
    'list_directory',
    'git_status',
    'delegate_task',
    'list_agents',
    'delegation_status',
    'delegation_control',
    'ask_user',
  ];
  policy: SessionTurnPolicy | undefined;
  cancelled = false;
  #listener: ((event: SessionStreamHandleEvent) => void) | undefined;
  #release: ((error?: string) => void) | undefined;

  #sends = 0;

  constructor(
    readonly reply: string,
    private readonly sessionId: string,
    private readonly hang: boolean,
    private readonly hangOnSend?: number,
  ) {}

  readonly session = {
    start: (): void => undefined,
    sendMessage: (text: string): Promise<void> => {
      this.sent.push(text);
      this.#sends += 1;
      const complete = (): void => {
        this.emit({
          ...base('agent:token', this.sessionId),
          nodeId: 'worker',
          token: this.reply,
          model: 'claude-test',
        });
        this.emit({
          ...base('cost:updated', this.sessionId),
          nodeId: 'worker',
          model: 'claude-test',
          inputTokens: 12,
          outputTokens: 5,
          costMicrocents: 34,
          cumulativeCostMicrocents: 34,
          usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
        });
        this.emit({
          ...base('session:turn_completed', this.sessionId),
          stopReason: 'stop',
          tokensUsed: { input: 12, output: 5 },
        });
      };
      if (this.hang || this.#sends === this.hangOnSend) {
        return new Promise<void>((resolve) => {
          this.#release = (error) => {
            if (error === undefined) complete();
            else
              this.emit({
                ...base('session:turn_completed', this.sessionId),
                stopReason: 'error',
                error: { code: 'provider_unavailable', message: error, retryable: false },
                tokensUsed: { input: 12, output: 0 },
              });
            resolve();
          };
        });
      }
      complete();
      return Promise.resolve();
    },
    setTurnPolicy: (policy: SessionTurnPolicy): void => {
      this.policy = policy;
    },
    cancel: (): void => {
      this.cancelled = true;
      this.emit({
        ...base('session:cancelled', this.sessionId),
      });
      this.#release?.();
    },
  };

  readonly handle = {
    subscribe: (listener: (event: SessionStreamHandleEvent) => void): (() => void) => {
      this.#listener = listener;
      return () => {
        this.#listener = undefined;
      };
    },
  };

  emit(event: SessionStreamHandleEvent): void {
    this.#listener?.(event);
  }

  release(error?: string): void {
    this.#release?.(error);
  }
}

function rig(options?: {
  readonly parentDeployment?: import('@relavium/shared/provider-definition').ReviewedModelDeployment;
  readonly parentReasoningEffort?: () => import('@relavium/shared').ReasoningEffort | undefined;
  readonly hang?: boolean;
  readonly projectConfigDir?: string;
  readonly cwd?: string;
  readonly maxCostMicrocents?: number;
  readonly parentCost?: number;
  readonly childMaxTotalTokens?: number;
  readonly maxActive?: number;
  readonly maxDepth?: number;
  readonly onQuestion?: (question: import('./host.js').DelegatedQuestion) => void;
  readonly questionTimeoutMs?: number;
  readonly hangFirstOnly?: boolean;
  readonly hangNestedOnly?: boolean;
  readonly hangSecondTurnOnly?: boolean;
  readonly workerTimeoutMs?: number;
}) {
  const children: FakeChild[] = [];
  const built: { agent: AgentDefinition; options: Parameters<DelegationSessionFactory>[1] }[] = [];
  const outcomes: DelegatedOutcome[] = [];
  const journal: DelegatedOutcome[] = [];
  const notices: string[] = [];
  let clock = 1_000;
  let id = 0;
  const host = new DelegationHost({
    ownerSessionId: 'owner-session',
    cwd: options?.cwd ?? '/work',
    projectConfigDir: options?.projectConfigDir,
    homeDir: '/home',
    parentAgent: PARENT,
    ...(options?.parentReasoningEffort === undefined
      ? {}
      : { parentReasoningEffort: options.parentReasoningEffort }),
    parentDeployment: options?.parentDeployment,
    parentTools: ['read_file', 'list_directory', 'git_inspect', 'write_file'],
    parentMaxCostMicrocents: options?.maxCostMicrocents,
    ...(options?.childMaxTotalTokens === undefined
      ? {}
      : { childMaxTotalTokens: options.childMaxTotalTokens }),
    ...(options?.maxActive === undefined ? {} : { maxActive: options.maxActive }),
    ...(options?.maxDepth === undefined ? {} : { maxDepth: options.maxDepth }),
    ...(options?.onQuestion === undefined ? {} : { onQuestion: options.onQuestion }),
    ...(options?.questionTimeoutMs === undefined
      ? {}
      : { questionTimeoutMs: options.questionTimeoutMs }),
    ...(options?.workerTimeoutMs === undefined ? {} : { workerTimeoutMs: options.workerTimeoutMs }),
    parentCostMicrocents: () => options?.parentCost ?? 0,
    mode: () => 'ask',
    route: () => ({ provider: 'anthropic', model: 'claude-test' }),
    now: () => {
      clock += 10;
      return clock;
    },
    uuid: () => {
      id += 1;
      return `id-${String(id)}`;
    },
    assertAdmitting: () => undefined,
    buildSession: (agent, childOptions) => {
      built.push({ agent, options: childOptions });
      const hangs =
        (options?.hangFirstOnly === true && built.length === 1) ||
        (options?.hangNestedOnly === true && built.length > 1) ||
        (options?.hangFirstOnly !== true &&
          options?.hangNestedOnly !== true &&
          options?.hang === true);
      const child = new FakeChild(
        'found 3 issues',
        `child-${String(built.length)}`,
        hangs,
        options?.hangSecondTurnOnly === true ? 2 : undefined,
      );
      if (childOptions.modelDeployment)
        child.context = { modelDeployment: childOptions.modelDeployment };
      children.push(child);
      return Promise.resolve(child);
    },
    onSettledActivity: (outcome) => journal.push(outcome),
    onSettled: (outcome) => outcomes.push(outcome),
    onProgress: (notice) => notices.push(notice),
  });
  return { host, children, built, outcomes, notices, journal };
}

describe('the delegation host (2.6.N)', () => {
  afterEach(() => {
    sequence = 0;
  });

  it('hands the reviewed deployment to a specialist and its nested worker', async () => {
    const parentDeployment = {
      provider: PARENT.provider,
      model: PARENT.model,
      route: 'approved',
      routeKey: 'a'.repeat(64),
    };
    const { host, built, children } = rig({ parentDeployment, hangFirstOnly: true });
    try {
      const launch = await host.delegateTask({ name: 'Specialist', task: 'Summarize the diff' });
      expect(launch.status).toBe('accepted');
      expect(built[0]?.options.modelDeployment).toEqual(parentDeployment);
      const nested = built[0]?.options.delegation;
      if (!nested) throw new Error('Missing nested delegation');
      expect(await nested.delegateTask({ name: 'Nested', task: 'Verify the diff' })).toMatchObject({
        status: 'accepted',
      });
      expect(built[1]?.options.modelDeployment).toEqual(parentDeployment);
    } finally {
      children[0]?.release();
      await host.close();
    }
  });

  it('passes the current reasoning effort to a specialist and keeps its descendants on that effort', async () => {
    let effort: import('@relavium/shared').ReasoningEffort = 'off';
    const { host, built, children } = rig({
      parentReasoningEffort: () => effort,
      hangFirstOnly: true,
    });
    try {
      const launch = await host.delegateTask({ name: 'Specialist', task: 'Inspect the workspace' });
      expect(launch.status).toBe('accepted');
      expect(built[0]?.agent.reasoning_effort).toBe('off');
      effort = 'high';
      const nested = built[0]?.options.delegation;
      if (nested === undefined)
        throw new Error('Expected the specialist to have a delegation port');
      expect(
        await nested.delegateTask({ name: 'Nested', task: 'Inspect the workspace' }),
      ).toMatchObject({
        status: 'accepted',
      });
      expect(built[1]?.agent.reasoning_effort).toBe('off');
      await host.delegateTask({ name: 'Next specialist', task: 'Inspect the workspace' });
      expect(built[2]?.agent.reasoning_effort).toBe('high');
    } finally {
      children[0]?.release();
      await host.close();
    }
  });

  it('keeps the receipt valid even when many long tool names are omitted', async () => {
    const { host } = rig();
    try {
      const tools = Array.from(
        { length: 32 },
        (_, i) => 'x'.repeat(62) + String(i).padStart(2, '0'),
      );
      const launch = DelegationLaunchSchema.parse(
        await host.delegateTask({
          name: 'Reviewer',
          task: 'Review the diff',
          tools,
        }),
      );
      if (launch.status !== 'accepted') throw new Error(launch.reason);
      expect(launch.note).toContain('Omitted 32 tools.');
      expect(launch.note).toContain('Results arrive automatically');
      expect(launch.note).not.toContain('delegation_status');
    } finally {
      await host.close();
    }
  });

  it('preserves an incomplete worker total when a later call has a price', async () => {
    const { host, children } = rig({ hang: true });
    try {
      const launch = await host.delegateTask({ name: 'Reviewer', task: 'Review the diff' });
      if (launch.status !== 'accepted') throw new Error(launch.reason);
      await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(1));
      children[0]?.emit({
        ...base('cost:updated', 'child-1'),
        nodeId: 'worker',
        model: PARENT.model,
        inputTokens: 1,
        outputTokens: 1,
        costMicrocents: 0,
        cumulativeCostMicrocents: 0,
        priced: false,
        usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
      });
      children[0]?.release();
      await vi.waitFor(() => expect(host.list()[0]?.status).toBe('completed'));
      expect(host.list()[0]).toMatchObject({ usageComplete: true, costComplete: false });
      expect(host.result(launch.worker.id)).toMatchObject({
        worker: { usageComplete: true, costComplete: false },
      });
      expect(await host.status([launch.worker.id], 1000)).toMatchObject([
        { worker: { costComplete: false, costMicrocents: 34 } },
      ]);
    } finally {
      await host.close();
    }
  });

  it('launches a clamped read-only specialist, records its result and reports it once', async () => {
    const { host, children, built, outcomes } = rig();
    const launch = await host.delegateTask({
      name: 'PR reviewer',
      role: 'Focus on data-loss risks',
      task: 'Review the diff',
      tools: ['read_file', 'write_file'],
    });
    expect(launch.status).toBe('accepted');
    if (launch.status !== 'accepted') return;
    expect(launch.worker.status).toBe('starting');
    expect(children[0]?.policy).toEqual({ hostLabel: 'delegated', canAnswer: false });
    expect(built[0]?.agent.tools).toEqual(['read_file']);
    expect(built[0]?.agent.system_prompt).not.toContain('Focus on data-loss risks');
    expect(children[0]?.sent[0]).toContain('[Delegated task]');
    expect(children[0]?.sent[0]).toContain('Focus on data-loss risks');
    expect(children[0]?.sent[0]).toContain('Review the diff');

    const [read] = await host.status([launch.worker.id], 1_000);
    expect(read?.status).toBe('ok');
    if (read?.status !== 'ok') return;
    expect(read.worker.status).toBe('completed');
    expect(read.result).toBe('found 3 issues');
    expect(read.worker.costMicrocents).toBe(34);
    expect(read.worker.costComplete).toBe(true);
    expect(launch.note).toContain('write_file');
    expect(read.worker.tokens).toEqual({ input: 12, output: 5 });
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.worker.id).toBe(launch.worker.id);
    expect(outcomes[0]?.result).toBe('found 3 issues');
    expect(host.resultWasRead(launch.worker.id)).toBe(true);
    expect(
      host
        .transcript(launch.worker.id)
        .some((entry) => entry.role === 'assistant' && entry.text.includes('found 3 issues')),
    ).toBe(true);
    await host.close();
  });

  it('refuses a sixth live worker at a lowered ceiling and a secret-shaped task', async () => {
    const { host } = rig({ hang: true, maxActive: 5 });
    const launches = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        host.delegateTask({ name: `worker ${String(index)}`, task: 'hold' }),
      ),
    );
    expect(launches.every((launch) => launch.status === 'accepted')).toBe(true);
    const sixth = await host.delegateTask({ name: 'sixth', task: 'hold' });
    expect(sixth).toEqual({
      status: 'refused',
      reason: 'This chat already has 5 live workers. Wait for one to finish or stop one.',
    });
    const secret = await host.delegateTask({
      name: 'leak',
      task: 'use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEF',
    });
    expect(secret).toEqual({
      status: 'refused',
      reason:
        'The worker description contains recognized credential-shaped text. Remove it and retry.',
    });
    await host.close();
  });

  it('treats a configured zero cap as unbounded, like the chat governor', async () => {
    const { host, built } = rig({ maxCostMicrocents: 0 });
    const launch = await host.delegateTask({ name: 'unbounded', task: 'work' });
    expect(launch.status).toBe('accepted');
    expect(built[0]?.options.maxCostMicrocents).toBeUndefined();
    if (launch.status === 'accepted') await host.status([launch.worker.id], 1_000);
    await host.close();
  });

  it('refuses a launch near the parent budget', async () => {
    const { host } = rig({ maxCostMicrocents: 1_000, parentCost: 950 });
    const launch = await host.delegateTask({ name: 'late', task: 'work' });
    expect(launch).toEqual({
      status: 'refused',
      reason: 'The chat budget is nearly spent; delegated work cannot start now.',
    });
    await host.close();
  });

  it('applies the 90% launch threshold only to the root chat', async () => {
    const { host, children, built } = rig({
      maxCostMicrocents: 1_000,
      maxDepth: 2,
      hangFirstOnly: true,
    });
    try {
      const lead = await host.delegateTask({ name: 'lead', task: 'coordinate' });
      expect(lead.status).toBe('accepted');
      await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(1));
      children[0]?.emit({
        ...base('cost:updated', 'child-1'),
        nodeId: 'worker',
        model: PARENT.model,
        inputTokens: 12,
        outputTokens: 5,
        costMicrocents: 900,
        cumulativeCostMicrocents: 900,
      });
      expect(await host.delegateTask({ name: 'new root worker', task: 'inspect' })).toMatchObject({
        status: 'refused',
      });
      const nested = built[0]?.options.delegation;
      if (nested === undefined) throw new Error('Child cannot delegate.');
      expect(await nested.delegateTask({ name: 'descendant', task: 'inspect' })).toMatchObject({
        status: 'accepted',
      });
    } finally {
      await host.close();
    }
  });

  it.each(['at limit', 'pending', 'settled at limit', 'settled below limit'])(
    'keeps the completed worker and its delivery when a new message is refused (%s)',
    async (reason) => {
      const { host, children, outcomes } = rig({
        childMaxTotalTokens:
          reason === 'at limit' ? 17 : reason === 'settled below limit' ? 19 : 18,
      });
      try {
        const launch = await host.delegateTask({ name: 'reader', task: 'first' });
        if (launch.status !== 'accepted') throw new Error('missing worker');
        await vi.waitFor(() => expect(outcomes).toHaveLength(1));
        const child = children[0];
        const prior = outcomes[0];
        if (!child || !prior) throw new Error('missing result');
        if (reason !== 'at limit')
          child.emit({
            ...base('cost:updated', 'child-1'),
            nodeId: 'worker',
            model: PARENT.model,
            inputTokens: 0,
            outputTokens: 0,
            costMicrocents: 0,
            cumulativeCostMicrocents: 34,
            priced: false,
            usageCoverage: { unverified: false, pendingInvocations: 1, unknownCalls: 0 },
          });
        const follow = () =>
          host.control({ action: 'send', id: launch.worker.id, message: 'second' });
        expect(await follow()).toMatchObject({ status: 'refused' });
        expect(host.list()[0]).toMatchObject({ status: 'completed', resultAvailable: true });
        expect(host.isDeliveryPending(prior)).toBe(true);
        expect(child.sent).toHaveLength(1);
        if (reason !== 'at limit') {
          const extra = reason === 'pending' ? 0 : 1;
          child.emit({
            ...base('cost:updated', 'child-1'),
            nodeId: 'worker',
            model: PARENT.model,
            inputTokens: extra,
            outputTokens: 0,
            costMicrocents: 0,
            cumulativeCostMicrocents: 34,
            priced: false,
            usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
          });
          expect(child.sent).toHaveLength(1);
          expect(host.list()[0]).toMatchObject({
            tokens: { input: 12 + extra, output: 5 },
            usageComplete: true,
            costComplete: false,
          });
          const retry = await follow();
          if (reason === 'settled at limit') {
            if (retry.status !== 'refused') throw new Error('admitted past the cap');
            expect(retry.reason).toContain('18 of 18');
            expect(host.isDeliveryPending(prior)).toBe(true);
            expect(child.sent).toHaveLength(1);
          } else {
            expect(retry.status).toBe('ok');
            await vi.waitFor(() => expect(child.sent).toHaveLength(2));
          }
        }
      } finally {
        await host.close();
      }
    },
  );

  it.each(['pending', 'unavailable', 'unpriced'] as const)(
    'checks worker usage before queued delivery (%s)',
    async (condition) => {
      const { host, children, outcomes, notices } = rig({ childMaxTotalTokens: 50, hang: true });
      try {
        const launch = await host.delegateTask({ name: 'reviewer', task: 'first' });
        if (launch.status !== 'accepted') throw new Error('launch refused');
        await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(1));
        const child = children[0];
        if (!child) throw new Error('worker missing');
        expect(
          await host.control({ action: 'send', id: launch.worker.id, message: 'next' }),
        ).toMatchObject({ status: 'ok' });
        child.release();
        child.emit({
          ...base('cost:updated', 'child-1'),
          nodeId: 'worker',
          model: PARENT.model,
          inputTokens: 0,
          outputTokens: 0,
          costMicrocents: 0,
          cumulativeCostMicrocents: 34,
          priced: false,
          ...(condition === 'unavailable'
            ? {}
            : {
                usageCoverage: {
                  unverified: false,
                  pendingInvocations: condition === 'pending' ? 1 : 0,
                  unknownCalls: 0,
                },
              }),
        });
        if (condition === 'unpriced') {
          await vi.waitFor(() => expect(child.sent).toHaveLength(2));
          child.release();
        }
        await vi.waitFor(() => expect(outcomes).toHaveLength(1));
        expect(child.sent).toHaveLength(condition === 'unpriced' ? 2 : 1);
        if (condition !== 'unpriced') {
          const first = outcomes[0];
          if (!first) throw new Error('missing first answer');
          expect(first).toMatchObject({
            worker: { status: 'completed', pendingMessages: 0 },
            result: 'found 3 issues',
          });
          expect(host.isDeliveryPending(first)).toBe(true);
          expect(notices.join(' ')).toContain('Queued follow-ups not sent');
          const retry = () =>
            host.control({ action: 'send', id: launch.worker.id, message: 'explicit retry' });
          expect(await retry()).toMatchObject({ status: 'refused' });
          child.emit({
            ...base('cost:updated', 'child-1'),
            nodeId: 'worker',
            model: PARENT.model,
            inputTokens: 0,
            outputTokens: 0,
            costMicrocents: 0,
            cumulativeCostMicrocents: 34,
            usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
          });
          expect(child.sent).toHaveLength(1);
          expect(host.isDeliveryPending(first)).toBe(true);
          expect(await retry()).toMatchObject({ status: 'ok' });
          expect(child.sent[1]).toContain('explicit retry');
          child.release();
        }
      } finally {
        await host.close();
      }
    },
  );

  it.each([50, 217, 218])(
    'keeps the answer when a summary holds queued follow-ups at a cap of %i',
    async (childMaxTotalTokens) => {
      // Even below the limit, the turn counters alone cannot verify a missing receipt.
      const recorded = childMaxTotalTokens !== 218;
      const { host, children, outcomes, journal, notices } = rig({
        childMaxTotalTokens,
        hang: true,
      });
      try {
        const launch = await host.delegateTask({ name: 'reviewer', task: 'first' });
        if (launch.status !== 'accepted') throw new Error(launch.reason);
        await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(1));
        const child = children[0];
        if (!child) throw new Error('missing worker');
        const id = launch.worker.id;
        if (recorded)
          child.emit({
            ...base('cost:updated', 'child-1'),
            nodeId: 'worker',
            model: PARENT.model,
            inputTokens: 100,
            outputTokens: 100,
            costMicrocents: 0,
            cumulativeCostMicrocents: 0,
            usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
          });
        child.emit({
          ...base('session:compacted', 'child-1'),
          reason: 'pre-send',
          tokensUsed: { input: 100, output: 100 },
          tokensBefore: 500,
          tokensAfter: 100,
          keptMessageCount: 1,
          summary: 'summary',
        });
        for (const message of ['next', 'later'])
          expect(await host.control({ action: 'send', id, message })).toMatchObject({
            status: 'ok',
          });
        child.release();
        await vi.waitFor(() => expect(outcomes).toHaveLength(1));
        expect(child.sent).toHaveLength(1);
        const answer = {
          worker: {
            status: 'completed',
            resultAvailable: true,
            pendingMessages: 0,
            tokens: { input: 112, output: 105 },
          },
          result: 'found 3 issues',
        };
        expect(journal).toMatchObject([answer]);
        expect(outcomes).toMatchObject([answer]);
        expect(host.list()[0]).toMatchObject({ usageComplete: recorded });
        const prior = outcomes[0];
        if (!prior) throw new Error('missing delivery');
        expect(host.isDeliveryPending(prior)).toBe(true);
        const reason = recorded ? `217 of ${childMaxTotalTokens}` : 'Cannot verify';
        expect(notices.join(' ')).toContain(reason);
        const retry = await host.control({ action: 'send', id, message: 'retry' });
        if (retry.status !== 'refused') throw new Error('unexpected retry');
        expect(retry.reason).toContain(reason);
        expect(host.isDeliveryPending(prior)).toBe(true);
        expect(child.sent).toHaveLength(1);
      } finally {
        await host.close();
      }
    },
  );

  it('checks the lead’s own receipts before consuming a descendant result', async () => {
    const { host, built, children, outcomes } = rig({
      hangFirstOnly: true,
      maxDepth: 2,
      childMaxTotalTokens: 18,
    });
    try {
      const launch = await host.delegateTask({ name: 'lead', task: 'coordinate' });
      const nested = built[0]?.options.delegation;
      const lead = children[0];
      if (launch.status !== 'accepted' || !nested || !lead) throw new Error('missing lead');
      const child = await nested.delegateTask({ name: 'child', task: 'inspect' });
      if (child.status !== 'accepted') throw new Error(child.reason);
      await vi.waitFor(() => expect(children[1]?.sent).toHaveLength(1));
      lead.emit({
        ...base('cost:updated', 'child-1'),
        nodeId: 'worker',
        model: PARENT.model,
        inputTokens: 1,
        outputTokens: 0,
        costMicrocents: 0,
        cumulativeCostMicrocents: 0,
        usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
      });
      lead.release();
      await vi.waitFor(() => expect(outcomes).toHaveLength(1));
      expect(lead.sent).toHaveLength(1);
      expect(outcomes[0]?.worker).toMatchObject({
        status: 'failed',
        resultAvailable: false,
      });
      expect(outcomes[0]?.worker.error).toContain('18 of 18');
      expect(await nested.delegationStatus([child.worker.id], 0)).toMatchObject([
        { worker: { status: 'completed' }, result: 'found 3 issues' },
      ]);
    } finally {
      await host.close();
    }
  });

  it.each(['error', 'partial', 'stop'] as const)(
    'reports only the queued turn on failure and preserves the last result on explicit stop (%s)',
    async (end) => {
      const { host, children, outcomes } = rig({ hang: true });
      try {
        const launch = await host.delegateTask({ name: 'reviewer', task: 'first' });
        if (launch.status !== 'accepted') throw new Error('launch refused');
        const id = launch.worker.id;
        const child = children[0];
        if (child === undefined) throw new Error('missing worker');
        await host.control({ action: 'send', id, message: 'second' });
        child.release();
        await vi.waitFor(() => expect(child.sent).toHaveLength(2));
        if (end === 'stop') {
          expect(host.stop(id)).toBe(true);
          expect(host.result(id)).toMatchObject({
            worker: { status: 'stopped' },
            result: 'found 3 issues',
          });
          expect(outcomes).toHaveLength(0);
          return;
        }
        if (end === 'partial')
          child.emit({
            ...base('agent:token', 'child-1'),
            nodeId: 'worker',
            model: 'claude-test',
            token: 'new text',
          });
        child.release('second turn failed');
        await host.status([id], 1_000);
        const result = end === 'partial' ? 'new text' : undefined;
        expect(outcomes).toMatchObject([
          {
            worker: {
              status: 'failed',
              error: 'second turn failed',
              resultAvailable: result !== undefined,
            },
            result,
            truncated: false,
          },
        ]);
        if (result === undefined) expect(host.result(id)).not.toHaveProperty('result');
      } finally {
        await host.close();
      }
    },
  );

  it('does not consume the next result while a queued follow-up is running', async () => {
    const { host, children, outcomes } = rig({ hang: true });
    try {
      const launch = await host.delegateTask({ name: 'reviewer', task: 'first' });
      if (launch.status !== 'accepted') throw new Error('launch refused');
      const id = launch.worker.id;
      await host.control({ action: 'send', id, message: 'second' });
      children[0]?.emit({
        ...base('agent:token', 'child-1'),
        nodeId: 'worker',
        model: 'claude-test',
        token: 'x'.repeat(DELEGATION_RESULT_MAX_CHARS + 1),
      });
      children[0]?.release();
      await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(2));
      const [during] = await host.status([id], 0);
      expect(during).toMatchObject({ worker: { status: 'running', resultAvailable: false } });
      expect(during).not.toHaveProperty('result');
      children[0]?.release();
      await vi.waitFor(() => expect(outcomes).toHaveLength(1));
      const [outcome] = outcomes;
      if (outcome === undefined) throw new Error('worker did not settle');
      expect(host.result(id)).toMatchObject({ result: 'found 3 issues' });
      expect(outcome.truncated).toBe(false);
      expect(host.isDeliveryPending(outcome)).toBe(true);
      await host.status([id], 0);
      expect(host.isDeliveryPending(outcome)).toBe(false);
    } finally {
      await host.close();
    }
  });

  it('queues a follow-up on a completed worker and settles the second turn', async () => {
    const { host, children, outcomes } = rig();
    const launch = await host.delegateTask({ name: 'reviewer', task: 'first' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    await host.status([launch.worker.id], 1_000);
    const sent = await host.control({
      action: 'send',
      id: launch.worker.id,
      message: 'also check the tests',
    });
    expect(sent.status).toBe('ok');
    if (sent.status !== 'ok') return;
    expect(sent.worker.status).toBe('running');
    await host.status([launch.worker.id], 1_000);
    expect(children[0]?.sent).toHaveLength(2);
    expect(children[0]?.sent[1]).toContain('[Follow-up from the main chat agent or operator');
    expect(outcomes).toHaveLength(2);
    await host.close();
  });

  it('starts a new assistant transcript entry for each turn instead of extending the prior one', async () => {
    const { host } = rig();
    const launch = await host.delegateTask({ name: 'turns', task: 'first' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    await host.status([launch.worker.id], 1_000);
    await host.control({ action: 'send', id: launch.worker.id, message: 'second turn' });
    await host.status([launch.worker.id], 1_000);
    const assistant = host
      .transcript(launch.worker.id)
      .filter((entry) => entry.role === 'assistant');
    expect(assistant.map((entry) => entry.text)).toEqual(['found 3 issues', 'found 3 issues']);
    await host.close();
  });

  it('keeps paid tool rounds on Stop even without a turn completion', async () => {
    const { host, children, journal } = rig({ hangSecondTurnOnly: true });
    try {
      const launch = await host.delegateTask({ name: 'reviewer', task: 'first' });
      if (launch.status !== 'accepted') throw new Error(launch.reason);
      const id = launch.worker.id;
      await vi.waitFor(() => expect(host.list()[0]?.status).toBe('completed'));
      const child = children[0];
      if (!child) throw new Error('missing worker');
      await host.control({ action: 'send', id, message: 'next' });
      await vi.waitFor(() => expect(child.sent).toHaveLength(2));
      // AgentSession.cancel ends the session without emitting turn_completed.
      vi.spyOn(child.session, 'cancel').mockImplementation(() => {
        child.emit(base('session:cancelled', 'child-1'));
      });
      child.emit({
        ...base('cost:updated', 'child-1'),
        nodeId: 'worker',
        model: PARENT.model,
        inputTokens: 10,
        outputTokens: 5,
        costMicrocents: 20,
        cumulativeCostMicrocents: 54,
        usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
      });
      expect(host.stop(id)).toBe(true);
      const expected = { status: 'stopped', tokens: { input: 22, output: 10 }, costMicrocents: 54 };
      expect(host.list()[0]).toMatchObject({ ...expected, usageComplete: true });
      expect(host.result(id)).toMatchObject({ worker: expected });
      expect(journal.at(-1)?.worker).toMatchObject(expected);
    } finally {
      children[0]?.release();
      await host.close();
    }
  });

  it('stops a live worker and retains its recorded result', async () => {
    const { host, children, outcomes } = rig({ hang: true });
    const launch = await host.delegateTask({ name: 'stopper', task: 'hold' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    await Promise.resolve();
    const stopped = await host.control({ action: 'stop', id: launch.worker.id });
    expect(stopped.status).toBe('ok');
    if (stopped.status !== 'ok') return;
    expect(stopped.worker.status).toBe('stopped');
    expect(children[0]?.cancelled).toBe(true);
    // A stop does not spend a parent turn: the recorded disposition is in /activity and delegation_status.
    expect(outcomes).toHaveLength(0);
    await host.close();
  });

  it('does not relabel a completed worker as stopped and does not deliver its result twice', async () => {
    const { host, outcomes } = rig();
    const launch = await host.delegateTask({ name: 'done', task: 'work' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    await host.status([launch.worker.id], 1_000);
    expect(host.stop(launch.worker.id)).toBe(false);
    const read = await host.status([launch.worker.id], 0);
    expect(read[0]?.status === 'ok' ? read[0].worker.status : undefined).toBe('completed');
    expect(outcomes).toHaveLength(1);
    await host.close();
  });

  it('bounds the queued follow-ups and fails a worker that outlives its wall clock', async () => {
    const capped = rig({ hang: true });
    const launch = await capped.host.delegateTask({ name: 'busy', task: 'hold' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    await vi.waitFor(async () => {
      const [read] = await capped.host.status([launch.worker.id], 0);
      expect(read?.status === 'ok' ? read.worker.status : undefined).toBe('running');
    });
    for (let index = 0; index < 8; index += 1) {
      const queued = await capped.host.control({
        action: 'send',
        id: launch.worker.id,
        message: `follow-up ${String(index)}`,
      });
      expect(queued.status).toBe('ok');
    }
    const overflow = await capped.host.control({
      action: 'send',
      id: launch.worker.id,
      message: 'one too many',
    });
    expect(overflow.status).toBe('refused');
    await capped.host.close();

    const timed = rig({ hang: true, workerTimeoutMs: 5 });
    const slow = await timed.host.delegateTask({ name: 'slow', task: 'hold' });
    if (slow.status !== 'accepted') throw new Error('launch refused');
    await vi.waitFor(async () => {
      const [read] = await timed.host.status([slow.worker.id], 0);
      expect(read?.status === 'ok' ? read.worker.status : undefined).toBe('failed');
    });
    const [failed] = await timed.host.status([slow.worker.id], 0);
    expect(failed?.status === 'ok' ? failed.worker.error : undefined).toContain('time limit');
    await timed.host.close();
  });

  it('does not run a queued follow-up after the worker timed out', async () => {
    const { host, children } = rig({ hang: true, workerTimeoutMs: 5 });
    const launch = await host.delegateTask({ name: 'slow', task: 'hold' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    await vi.waitFor(async () => {
      const [read] = await host.status([launch.worker.id], 0);
      expect(read?.status === 'ok' ? read.worker.status : undefined).toBe('running');
    });
    const queued = await host.control({
      action: 'send',
      id: launch.worker.id,
      message: 'after the timeout',
    });
    expect(queued.status).toBe('ok');
    await vi.waitFor(async () => {
      const [read] = await host.status([launch.worker.id], 0);
      expect(read?.status === 'ok' ? read.worker.status : undefined).toBe('failed');
    });
    // The queued follow-up was never sent: a failed worker is not resurrected by a pending turn.
    expect(children[0]?.sent).toHaveLength(1);
    const refused = await host.control({ action: 'send', id: launch.worker.id, message: 'again' });
    expect(refused.status).toBe('refused');
    await host.close();
  });

  it('re-admits a completed worker for a follow-up and gives the new turn its own timeout', async () => {
    const { host, children } = rig({
      hangSecondTurnOnly: true,
      maxActive: 1,
      workerTimeoutMs: 20,
    });
    const launch = await host.delegateTask({ name: 'again', task: 'first' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    const [first] = await host.status([launch.worker.id], 1_000);
    expect(first?.status === 'ok' ? first.worker.status : undefined).toBe('completed');
    // maxActive is 1: the reopen only succeeds because the completed worker released its tree slot.
    const sent = await host.control({
      action: 'send',
      id: launch.worker.id,
      message: 'second turn',
    });
    expect(sent.status).toBe('ok');
    await vi.waitFor(async () => {
      const [read] = await host.status([launch.worker.id], 0);
      expect(read?.status === 'ok' ? read.worker.status : undefined).toBe('failed');
    });
    const [failed] = await host.status([launch.worker.id], 0);
    expect(failed?.status === 'ok' ? failed.worker.error : undefined).toContain('time limit');
    expect(children[0]?.sent).toHaveLength(2);
    await host.close();
  });

  it('relays a worker question to the parent and resolves it with the person’s answer', async () => {
    const questions: import('./host.js').DelegatedQuestion[] = [];
    const { host, built } = rig({ hang: true, onQuestion: (question) => questions.push(question) });
    const launch = await host.delegateTask({ name: 'asker', task: 'decide' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    await vi.waitFor(() => expect(built[0]?.options.askUser).toBeDefined());
    const request: AskUserRequest = {
      questions: [
        {
          header: 'Target',
          question: 'Which environment should I inspect?',
          multiSelect: false,
          options: [
            { label: 'Staging', description: 'The staging checkout.' },
            { label: 'Production', description: 'The production checkout.' },
          ],
        },
      ],
    };
    const asked = built[0]?.options.askUser?.(request);
    expect(questions).toHaveLength(1);
    expect(questions[0]?.worker.name).toBe('asker');
    const waiting = await host.status([launch.worker.id], 10);
    expect(waiting[0]?.status === 'ok' ? waiting[0].worker.question : undefined).toContain(
      'Which environment',
    );
    const answered = await host.control({
      action: 'answer',
      id: launch.worker.id,
      message: 'Staging, please.',
    });
    expect(answered.status).toBe('ok');
    await expect(asked).resolves.toEqual({
      kind: 'answered',
      answers: [{ selected: [], other: 'Staging, please.' }],
    });
    const transcript = host.transcript(launch.worker.id);
    expect(
      transcript.some(
        (entry) => entry.role === 'question' && entry.text.includes('Which environment'),
      ),
    ).toBe(true);
    expect(
      transcript.some((entry) => entry.role === 'answer' && entry.text === 'Staging, please.'),
    ).toBe(true);
    await host.close();
  });

  it('relays every question in a multi-question call and answers each one', async () => {
    const questions: import('./host.js').DelegatedQuestion[] = [];
    const { host, built } = rig({ hang: true, onQuestion: (question) => questions.push(question) });
    const launch = await host.delegateTask({ name: 'multi', task: 'decide' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    await vi.waitFor(() => expect(built[0]?.options.askUser).toBeDefined());
    const request: AskUserRequest = {
      questions: [
        {
          header: 'Environment',
          question: 'Which environment?',
          multiSelect: false,
          options: [
            { label: 'Staging', description: 'Staging.' },
            { label: 'Production', description: 'Production.' },
          ],
        },
        {
          header: 'Scope',
          question: 'Which scope?',
          multiSelect: false,
          options: [
            { label: 'Diff', description: 'Only the diff.' },
            { label: 'Project', description: 'The project.' },
          ],
        },
      ],
    };
    const asked = built[0]?.options.askUser?.(request);
    expect(questions).toHaveLength(1);
    expect(questions[0]?.worker.question).toContain('Which scope');
    await host.control({ action: 'answer', id: launch.worker.id, message: 'Staging, diff only.' });
    await expect(asked).resolves.toEqual({
      kind: 'answered',
      answers: [
        { selected: [], other: 'Staging, diff only.' },
        { selected: [], other: 'Staging, diff only.' },
      ],
    });
    await host.close();
  });

  it('refuses an absolute or traversing file reference on delegate_task too', async () => {
    const { host } = rig();
    for (const files of [['/etc/passwd'], ['../outside.txt'], ['~/.ssh/id_rsa']]) {
      const launch = await host.delegateTask({ name: 'files', task: 'read', files });
      expect(launch.status).toBe('refused');
    }
    await host.close();
  });

  it.each(['lead error', 'delivery throw', 'token limit', 'drain timeout'] as const)(
    'closes the whole subtree before publishing a failed lead (%s)',
    async (end) => {
      vi.useFakeTimers();
      const { host, built, children, outcomes } = rig({
        hang: true,
        maxDepth: 3,
        workerTimeoutMs: 100,
        childMaxTotalTokens: end === 'token limit' ? 17 : 0,
      });
      try {
        const lead = await host.delegateTask({ name: 'lead', task: 'coordinate' });
        const nested = built[0]?.options.delegation;
        const owner = children[0];
        if (lead.status !== 'accepted' || nested === undefined || owner === undefined)
          throw new Error('lead refused');
        await vi.advanceTimersByTimeAsync(10);
        const child = await nested.delegateTask({ name: 'child', task: 'investigate' });
        const deeper = built[1]?.options.delegation;
        if (child.status !== 'accepted' || deeper === undefined) throw new Error('child refused');
        const leaf = await deeper.delegateTask({ name: 'leaf', task: 'inspect' });
        const pending = children[2];
        if (leaf.status !== 'accepted' || pending === undefined) throw new Error('leaf refused');
        // Keep the leaf's send promise pending after cancellation.
        const cancel = vi.spyOn(pending.session, 'cancel').mockImplementation(() => undefined);
        if (end === 'delivery throw' || end === 'token limit') {
          await nested.delegateTask({ name: 'sibling', task: 'reply first' });
          children[3]?.release();
          if (end === 'delivery throw')
            vi.spyOn(owner.session, 'sendMessage').mockRejectedValueOnce(new Error('failed'));
        }
        owner.release(end === 'lead error' ? 'lead failed' : undefined);
        await vi.advanceTimersByTimeAsync(end === 'drain timeout' ? 90 : 0);
        expect(children[1]?.cancelled).toBe(true);
        expect(cancel).toHaveBeenCalledOnce();
        expect(outcomes).toHaveLength(0);
        expect(host.result(lead.worker.id)).toMatchObject({ worker: { status: 'running' } });
        expect(await deeper.delegateTask({ name: 'late', task: 'inspect' })).toMatchObject({
          status: 'refused',
        });
        if (end === 'lead error') {
          // An uncooperative provider cannot block the parent beyond the close grace period.
          await vi.advanceTimersByTimeAsync(2_999);
          expect(outcomes).toHaveLength(0);
          await vi.advanceTimersByTimeAsync(1);
          expect(outcomes).toHaveLength(1);
        }
        pending.release();
        await vi.advanceTimersByTimeAsync(0);
        expect(outcomes).toMatchObject([
          { worker: { status: 'failed', resultAvailable: false }, result: undefined },
        ]);
        expect(await nested.delegationStatus([child.worker.id], 0)).toMatchObject([
          { worker: { status: 'stopped' } },
        ]);
        if (end === 'drain timeout') expect(outcomes[0]?.worker.error).toContain('time limit');
        expect(host.stop(lead.worker.id)).toBe(false);
      } finally {
        children[2]?.release();
        await host.close();
        vi.useRealTimers();
      }
    },
  );

  it('holds the tree slot until a timed out provider returns and ignores its late success', async () => {
    vi.useFakeTimers();
    const { host, children, outcomes } = rig({ hang: true, maxActive: 1, workerTimeoutMs: 100 });
    try {
      const launch = await host.delegateTask({ name: 'slow', task: 'read' });
      const slow = children[0];
      if (launch.status !== 'accepted' || slow === undefined) throw new Error('launch refused');
      vi.spyOn(slow.session, 'cancel').mockImplementation(() => undefined);
      // The completion event won the race but the send promise is still outstanding.
      slow.emit({
        ...base('session:turn_completed', 'child-1'),
        stopReason: 'stop',
        tokensUsed: { input: 12, output: 5 },
      });
      await vi.advanceTimersByTimeAsync(100);
      expect(outcomes).toHaveLength(1);
      expect(await host.delegateTask({ name: 'early', task: 'read' })).toMatchObject({
        status: 'refused',
      });
      slow.release();
      await vi.advanceTimersByTimeAsync(0);
      expect(outcomes).toHaveLength(1);
      expect(host.result(launch.worker.id)).toMatchObject({
        worker: { status: 'failed', resultAvailable: false },
      });
      expect(host.list()[0]?.error).toContain('time limit');
      expect(await host.delegateTask({ name: 'next', task: 'read' })).toMatchObject({
        status: 'accepted',
      });
    } finally {
      children[0]?.release();
      await host.close();
      vi.useRealTimers();
    }
  });

  it('delivers a descendant result to the worker that owns it before the root settles', async () => {
    const { host, children, built, outcomes } = rig({
      hangFirstOnly: true,
      maxDepth: 2,
    });
    const launch = await host.delegateTask({ name: 'lead', task: 'coordinate' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    await vi.waitFor(() => expect(built[0]?.options.delegation).toBeDefined());
    const nested = built[0]?.options.delegation;
    if (nested === undefined) throw new Error('child has no delegation');
    const grandchild = await nested.delegateTask({ name: 'child', task: 'inspect' });
    expect(grandchild.status).toBe('accepted');
    await vi.waitFor(() => expect(children[1]?.sent).toHaveLength(1));
    // The grandchild is at the configured floor: it may not delegate again.
    expect(built[1]?.options.delegation).toBeUndefined();
    // The lead's first turn finishes; the drain then hands it the descendant result as its own turn.
    children[0]?.release();
    await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(2));
    expect(children[0]?.sent[1]).toContain('Result from a worker you started');
    children[0]?.release();
    await host.status([launch.worker.id], 1_000);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.worker.status).toBe('completed');
    await host.close();
  });

  it.each([false, true])(
    'skips a nested result returned by delegation_status (delayed=%s)',
    async (delayed) => {
      const { host, children, built } = rig({
        hangFirstOnly: true,
        hangNestedOnly: delayed,
        maxDepth: 2,
      });
      try {
        const lead = await host.delegateTask({ name: 'lead', task: 'coordinate' });
        const nested = built[0]?.options.delegation;
        if (lead.status !== 'accepted' || nested === undefined) throw new Error('lead refused');
        const child = await nested.delegateTask({ name: 'child', task: 'inspect' });
        if (child.status !== 'accepted') throw new Error('child refused');
        const waiting = nested.delegationStatus([child.worker.id], 1_000);
        if (delayed) {
          await vi.waitFor(() => expect(children[1]?.sent).toHaveLength(1));
          children[1]?.release();
        }
        expect((await waiting)[0]).toMatchObject({ status: 'ok', result: 'found 3 issues' });
        children[0]?.release();
        const [settled] = await host.status([lead.worker.id], 1_000);
        expect(children[0]?.sent).toHaveLength(1);
        expect(settled).toMatchObject({ worker: { status: 'completed' } });
      } finally {
        await host.close();
      }
    },
  );

  it('delivers only the current result when the same child reopens before delivery', async () => {
    const { host, children, built } = rig({ hangFirstOnly: true, maxDepth: 2 });
    try {
      const lead = await host.delegateTask({ name: 'lead', task: 'coordinate' });
      const nested = built[0]?.options.delegation;
      if (lead.status !== 'accepted' || nested === undefined) throw new Error('lead refused');
      const child = await nested.delegateTask({ name: 'child', task: 'inspect' });
      if (child.status !== 'accepted') throw new Error('child refused');
      const posted = () =>
        host
          .transcript(lead.worker.id)
          .filter((entry) => entry.text.includes('Result from a worker'));
      await vi.waitFor(() => expect(posted()).toHaveLength(1));
      await nested.delegationStatus([child.worker.id], 0);
      await nested.delegationControl({ action: 'send', id: child.worker.id, message: 'again' });
      await vi.waitFor(() => expect(posted()).toHaveLength(2));
      children[0]?.release();
      await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(2));
      expect(children[0]?.sent[1]?.match(/Result from a worker/gu)).toHaveLength(1);
      children[0]?.release();
      await host.status([lead.worker.id], 1_000);
    } finally {
      await host.close();
    }
  });

  it('wakes a parent drain when a nested worker is stopped, so the lead can settle', async () => {
    const { host, children, built } = rig({ hang: true, maxDepth: 2 });
    const lead = await host.delegateTask({ name: 'lead', task: 'coordinate' });
    if (lead.status !== 'accepted') throw new Error('launch refused');
    await vi.waitFor(() => expect(built[0]?.options.delegation).toBeDefined());
    const nested = built[0]?.options.delegation;
    if (nested === undefined) throw new Error('child has no delegation');
    const grandchild = await nested.delegateTask({ name: 'stuck', task: 'inspect' });
    if (grandchild.status !== 'accepted') throw new Error('grandchild refused');
    await vi.waitFor(() => expect(children[1]?.sent).toHaveLength(1));
    // The lead's first turn ends; the drain waits on the still-live grandchild without a result to deliver.
    children[0]?.release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The lead is not a public terminal while its subtree drains: it reports running and takes no follow-up.
    const [during] = await host.status([lead.worker.id], 0);
    expect(during?.status === 'ok' ? during.worker.status : undefined).toBe('running');
    expect(during?.status === 'ok' ? during.worker.resultAvailable : undefined).toBe(false);
    const followUp = await host.control({
      action: 'send',
      id: lead.worker.id,
      message: 'next',
    });
    expect(followUp.status).toBe('refused');
    const stopped = await nested.delegationControl({
      action: 'stop',
      id: grandchild.worker.id,
    });
    expect(stopped.status === 'ok' ? stopped.worker.status : undefined).toBe('stopped');
    const [read] = await host.status([lead.worker.id], 1_000);
    expect(read?.status === 'ok' ? read.worker.status : undefined).toBe('completed');
    await host.close();
  });

  it('relays every current question from a nested worker and skips an answered copy', async () => {
    const { host, children, built } = rig({
      hangFirstOnly: true,
      hangNestedOnly: true,
      maxDepth: 2,
    });
    const lead = await host.delegateTask({ name: 'lead', task: 'coordinate' });
    if (lead.status !== 'accepted') throw new Error('launch refused');
    await vi.waitFor(() => expect(built[0]?.options.delegation).toBeDefined());
    const nested = built[0]?.options.delegation;
    if (nested === undefined) throw new Error('child has no delegation');
    const grandchild = await nested.delegateTask({ name: 'asker', task: 'decide' });
    if (grandchild.status !== 'accepted') throw new Error('grandchild refused');
    await vi.waitFor(() => expect(built[1]?.options.askUser).toBeDefined());
    const request: AskUserRequest = {
      questions: [
        {
          header: 'Environment',
          question: 'Which environment?',
          multiSelect: false,
          options: [{ label: 'Staging', description: 'Staging.' }],
        },
        {
          header: 'Scope',
          question: 'Which scope?',
          multiSelect: false,
          options: [{ label: 'Diff', description: 'The diff.' }],
        },
      ],
    };
    const first = built[1]?.options.askUser?.(request);
    await nested.delegationControl({
      action: 'answer',
      id: grandchild.worker.id,
      message: 'Staging, diff only.',
    });
    await expect(first).resolves.toMatchObject({ kind: 'answered' });
    const asked = built[1]?.options.askUser?.(request);
    children[0]?.release();
    await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(2));
    const frame = children[0]?.sent[1] ?? '';
    expect(frame.match(/1\. Environment: Which environment\?/gu)).toHaveLength(1);
    expect(frame).toContain('2. Scope: Which scope?');
    await host.control({ action: 'stop', id: lead.worker.id });
    await expect(asked).resolves.toEqual({ kind: 'skipped' });
    await host.close();
  });

  it('bounds a worker’s descendant frame queue and drops the oldest result', async () => {
    const { host, children, built } = rig({ hangFirstOnly: true, maxDepth: 2 });
    const lead = await host.delegateTask({ name: 'lead', task: 'coordinate' });
    if (lead.status !== 'accepted') throw new Error('launch refused');
    await vi.waitFor(() => expect(built[0]?.options.delegation).toBeDefined());
    const nested = built[0]?.options.delegation;
    if (nested === undefined) throw new Error('child has no delegation');
    for (let index = 0; index < 9; index += 1) {
      const launch = await nested.delegateTask({ name: `g${String(index)}`, task: 'inspect' });
      expect(launch.status).toBe('accepted');
    }
    // Do NOT read them through delegation_status: a model read suppresses the automatic frame, so the
    // bounded queue must be filled by the nine settled results themselves. The lead's transcript receives
    // every posted frame even when the delivery queue evicts one.
    await vi.waitFor(() =>
      expect(
        host
          .transcript(lead.worker.id)
          .filter((entry) => entry.text.includes('Result from a worker you started')),
      ).toHaveLength(9),
    );
    children[0]?.release();
    await host.status([lead.worker.id], 1_000);
    const frames = (children[0]?.sent ?? []).slice(1).join('\n\n');
    expect(frames).toContain(
      '1 earlier descendant result or question frame could not be delivered',
    );
    expect(frames.match(/Result from a worker you started/gu)).toHaveLength(8);
    const delivered = [...frames.matchAll(/Worker: (g\d) \(/gu)].map((match) => match[1]);
    expect(delivered).toHaveLength(8);
    expect(delivered.every((name) => name !== undefined)).toBe(true);
    await host.close();
  });

  it('launches a catalog agent through the model-facing invoke_agent path with the same clamp', async () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-delegation-catalog-'));
    try {
      const projectConfigDir = join(root, '.relavium');
      mkdirSync(join(projectConfigDir, 'agents'), { recursive: true });
      writeFileSync(
        join(projectConfigDir, 'agents', 'reviewer.agent.yaml'),
        [
          'id: reviewer',
          'name: Reviewer',
          'provider: anthropic',
          'model: claude-test',
          'system_prompt: Review the change.',
          'tools: [read_file, write_file]',
          '',
        ].join('\n'),
      );
      const { host, built } = rig({ projectConfigDir, cwd: root });
      const launch = await host.invokeCatalog('reviewer', { task: 'Review the diff' });
      expect(launch.status).toBe('accepted');
      expect(built[0]?.agent.tools).toEqual(['read_file']);
      expect(built[0]?.agent.model).toBe('claude-test');
      await host.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('saves a completed ephemeral specialist to the project catalog', async () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-delegation-'));
    try {
      const projectConfigDir = join(root, '.relavium');
      mkdirSync(join(projectConfigDir, 'agents'), { recursive: true });
      const { host } = rig({ projectConfigDir, cwd: root });
      const launch = await host.delegateTask({ name: 'PR reviewer', task: 'review' });
      if (launch.status !== 'accepted') throw new Error('launch refused');
      await host.status([launch.worker.id], 1_000);
      const saved = await host.save(launch.worker.id, 'project');
      expect(saved.status).toBe('saved');
      if (saved.status !== 'saved') return;
      expect(saved.path).toBe('.relavium/agents/pr-reviewer.agent.yaml');
      const file = join(root, '.relavium', 'agents', 'pr-reviewer.agent.yaml');
      expect(existsSync(file)).toBe(true);
      expect(readFileSync(file, 'utf8')).toContain('system_prompt');
      await host.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('answers a repeated save with its own destination and refuses a different one', async () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-delegation-save-'));
    try {
      const projectConfigDir = join(root, '.relavium');
      mkdirSync(join(projectConfigDir, 'agents'), { recursive: true });
      const { host } = rig({ projectConfigDir, cwd: root });
      const launch = await host.delegateTask({ name: 'No tools', task: 'review', tools: [] });
      if (launch.status !== 'accepted') throw new Error('launch refused');
      await host.status([launch.worker.id], 1_000);
      const first = await host.save(launch.worker.id, 'project');
      expect(first).toMatchObject({ status: 'saved', destination: 'project' });
      const again = await host.save(launch.worker.id, 'project');
      expect(again).toEqual(first);
      const other = await host.save(launch.worker.id, 'library');
      expect(other.status).toBe('refused');
      if (other.status === 'refused') expect(other.reason).toContain('already saved');
      await host.close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses to save a catalog agent and a specialist that has not completed', async () => {
    const { host } = rig({ hang: true });
    const launch = await host.delegateTask({ name: 'pending', task: 'hold' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    const saved = await host.save(launch.worker.id, 'project');
    expect(saved).toEqual({
      status: 'refused',
      reason: 'Save a specialist after it has completed at least one turn.',
    });
    await host.close();
  });
});
