import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { forecastReviewCost } from './review-cost.js';
import { createAskUserPort } from '../chat/ask-user-port.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { EvidenceTools } from '../chat/evidence-tools.js';
import { workerBatch, workerData, WorkerInbox } from './delivery-batch.js';
import { LiveEvidence } from '../chat/live-evidence.js';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createToolRegistry,
  BUILTIN_TOOLS,
  unwiredEffectJournal,
  unwrapUntrusted,
  type ToolDispatchContext,
  type AgentDefinition,
  type AskUserRequest,
  type AskUserDelegate,
  ToolCancelledError,
  ToolDeniedByUserError,
  type SessionStreamHandleEvent,
  type SessionTurnPolicy,
} from '@relavium/core';
import {
  DELEGATION_RESULT_MAX_CHARS,
  DelegationLaunchSchema,
  DelegationSnapshotSchema,
} from '@relavium/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { activityWithHistory } from '../home/activity-history.js';
import { ACTIVITY_PAGE_SIZE } from './worker-activity.js';
import { createDelegationPort, delegationDispatch, type DelegationDelegates } from './port.js';
import {
  DelegationHost,
  DelegationTree,
  type DelegationHostOptions,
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
  readonly liveEvidence = new LiveEvidence(
    { model: 'claude-test', provider: 'anthropic' },
    () => !this.cancelled,
    () => undefined,
  );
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
  readonly closeOutputStore = vi.fn(() => Promise.resolve());
  readonly closeMcp = vi.fn(() => Promise.resolve());
  cancelled = false;
  #listener: ((event: SessionStreamHandleEvent) => void) | undefined;
  #release: ((error?: string) => void) | undefined;

  #sends = 0;

  constructor(
    public reply: string,
    readonly sessionId: string,
    private readonly hang: boolean,
    private readonly hangOnSend?: number,
    private readonly price = 34,
  ) {}

  readonly session = {
    start: (): void => undefined,
    lastRequestComposition: () => this.#sends,
    canContinueRecipient: () => !this.cancelled,
    captureRecipientCheck: (): (() => boolean) => this.session.canContinueRecipient,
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
          costMicrocents: this.price,
          cumulativeCostMicrocents: this.price,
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
  readonly progress?: (notice: string) => void;
  readonly usageStopped?: () => boolean;
  readonly tree?: DelegationTree;
  readonly operator?: () => boolean;
  readonly workerDeployment?: import('@relavium/shared/provider-definition').ReviewedModelDeployment;
  readonly parentModel?: string;
  readonly uuid?: () => string;
  readonly failStart?: boolean;
  readonly onBuild?: () => void;
  readonly parentDeployment?: import('@relavium/shared/provider-definition').ReviewedModelDeployment;
  readonly parentReasoningEffort?: () => import('@relavium/shared').ReasoningEffort | undefined;
  readonly hang?: boolean;
  readonly projectConfigDir?: string;
  readonly cwd?: string;
  readonly maxCostMicrocents?: number;
  readonly parentCost?: number;
  readonly childPrice?: number;
  readonly warn?: boolean;
  readonly childMaxTotalTokens?: number;
  readonly choices?: import('./worker-choices.js').WorkerChoices;
  readonly childCostLimit?: number;
  readonly maxActive?: number;
  readonly onNested?: DelegationHostOptions['onNested'];
  readonly maxDepth?: number;
  readonly endpoint?: 'official' | 'custom';
  readonly onQuestion?: (question: import('./host.js').DelegatedQuestion) => void;
  readonly onSettled?: DelegationHostOptions['onSettled'];
  readonly questionTimeoutMs?: number;
  readonly hangFirstOnly?: boolean;
  readonly hangNestedOnly?: boolean;
  readonly dropNestedTools?: boolean;
  readonly hangSecondTurnOnly?: boolean;
  readonly parentCurrent?: () => boolean;
  readonly workerTimeoutMs?: number;
  readonly now?: () => number;
}) {
  const children: FakeChild[] = [];
  const built: { agent: AgentDefinition; options: Parameters<DelegationSessionFactory>[1] }[] = [];
  const reads = vi.fn<NonNullable<DelegationHostOptions['onToolRead']>>();
  const deliveries = vi.fn<NonNullable<DelegationHostOptions['onDelivery']>>();
  const outcomes: DelegatedOutcome[] = [];
  const journal: DelegatedOutcome[] = [];
  const notices: string[] = [];
  let clock = 1_000;
  let id = 0;
  const host = new DelegationHost({
    ...(options?.tree ? { tree: options.tree } : {}),
    ownerSessionId: 'owner-session',
    choices: options?.choices,
    onToolRead: reads,
    onDelivery: deliveries,
    cwd: options?.cwd ?? '/work',
    projectConfigDir: options?.projectConfigDir,
    homeDir: '/home',
    parentAgent: options?.endpoint ? { ...PARENT, provider: 'openai', model: 'o3' } : PARENT,
    ...(options?.endpoint
      ? {
          providers: {
            resolveProvider: () => undefined,
            keyFor: () => {
              throw new Error('No transport');
            },
            ...(options.operator ? { captureConnection: () => options.operator } : {}),
            ...(options.workerDeployment
              ? { inspectModelDeployment: () => options.workerDeployment }
              : {}),
            endpointKind: () => options.endpoint ?? 'official',
          },
        }
      : {}),
    ...(options?.parentReasoningEffort === undefined
      ? {}
      : { parentReasoningEffort: options.parentReasoningEffort }),
    parentDeployment: options?.parentDeployment,
    ...(options?.parentCurrent ? { parentCurrent: options.parentCurrent } : {}),
    parentTools: [
      ...(options?.operator ? ['invoke_agent', 'delegation_control'] : []),
      'read_file',
      'list_directory',
      'git_inspect',
      'write_file',
      ...(options?.onQuestion ? ['ask_user', 'delegate_task', 'delegation_control'] : []),
    ],
    parentMaxCostMicrocents: options?.maxCostMicrocents,
    parentCostWarn: options?.warn === true,
    ...(options?.childCostLimit === undefined
      ? {}
      : { childMaxCostMicrocents: options.childCostLimit }),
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
    ...(options?.usageStopped ? { usageStopped: options.usageStopped } : {}),
    parentCostMicrocents: () => options?.parentCost ?? 0,
    mode: () => 'ask',
    route: () => ({ provider: 'anthropic', model: options?.parentModel ?? 'claude-test' }),
    now:
      options?.now ??
      (() => {
        clock += 10;
        return clock;
      }),
    uuid:
      options?.uuid ??
      (() => {
        id += 1;
        return `id-${String(id)}`;
      }),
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
        options?.childPrice,
      );
      if (options?.dropNestedTools && built.length > 1) child.wiredTools.length = 0;
      if (childOptions.singleRead)
        child.wiredTools.splice(0, child.wiredTools.length, childOptions.singleRead.tool);
      if (childOptions.modelDeployment)
        child.context = { modelDeployment: childOptions.modelDeployment };
      if (options?.failStart)
        vi.spyOn(child.session, 'start').mockImplementation(() => {
          throw new Error('Build fault');
        });
      children.push(child);
      options?.onBuild?.();
      return Promise.resolve(child);
    },
    onSettledActivity: (outcome) => journal.push(outcome),
    onSettled: options?.onSettled ?? ((outcome) => outcomes.push(outcome)),
    ...(options?.onNested ? { onNested: options.onNested } : {}),
    onProgress: options?.progress ?? ((notice) => notices.push(notice)),
  });
  const port = createDelegationPort();
  port.bind(host);
  return { host, children, built, outcomes, notices, journal, port, reads, deliveries };
}

describe('the delegation host (2.6.N)', () => {
  afterEach(() => {
    sequence = 0;
  });

  it('distinguishes a refused child from a start at the live ceiling without changing its receipt', async () => {
    const observe = vi.fn<NonNullable<DelegationHostOptions['onNested']>>(() => true);
    const { host, built, children } = rig({ hang: true, maxActive: 1, onNested: observe });
    try {
      await host.delegateTask({ name: 'Lead', task: 'Read the release notes' });
      const nested = built[0]?.options.delegation;
      if (!nested) throw new Error('Missing delegation');
      expect(await nested.delegateTask({ name: 'Child', task: 'Verify changes' })).toEqual({
        status: 'refused',
        reason: 'This chat already has 1 live worker. This request did not start.',
      });
      expect(observe).toHaveBeenCalledExactlyOnceWith({
        parent: 'Lead',
        status: 'refused',
        atCapacity: true,
      });
    } finally {
      children[0]?.release();
      await host.close();
    }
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
      if (launch.status !== 'accepted') throw new Error('missing worker');
      expect(await host.status([launch.worker.id], 0)).toMatchObject([
        { worker: { hostLaunchEffort: 'off', status: 'running', resultAvailable: false } },
      ]);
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
      const id = launch.worker.id;
      const read = { recipientSessionId: 'owner-session', maxLines: 100, stage: () => {} };
      expect(await host.status([id], 0, read)).toMatchObject([
        { worker: { hostLaunchEffort: 'off' } },
      ]);
      await host.control({ id, action: 'stop' });
      const [stopped] = await host.status([id], 0);
      expect(stopped).toMatchObject({ worker: { status: 'stopped' } });
      expect(stopped).not.toHaveProperty('worker.hostLaunchEffort');
    } finally {
      children[0]?.release();
      await host.close();
    }
  });

  it('compares the inherited, explicitly empty and narrowed grants with actual wiring', async () => {
    const { host, children } = rig({ maxDepth: 1 });
    const spec = { name: 'Reader', task: 'Review' };
    try {
      const inherited = DelegationLaunchSchema.parse(await host.delegateTask(spec));
      if (inherited.status !== 'accepted') throw new Error(inherited.reason);
      expect(inherited.worker.grant).toMatchObject({
        selection: 'inherited',
        depth: 1,
        remainingDepth: 0,
        relay: false,
        granted: ['git_inspect', 'list_directory', 'read_file'],
      });
      expect(inherited.worker.grant?.omitted).toEqual(
        expect.arrayContaining([
          { tool: 'delegate_task', reason: 'depth' },
          { tool: 'ask_user', reason: 'no_relay' },
          { tool: 'git_status', reason: 'not_granted' },
        ]),
      );
      expect(host.list()[0]?.wiredTools).toEqual(['list_directory', 'read_file']);
      expect(children[0]?.sent[0]).toContain('You cannot delegate further at level 1 of 1.');
      expect(children[0]?.sent[0]).not.toContain('git_inspect');
      const empty = await host.delegateTask({ ...spec, tools: [] });
      expect(empty).toMatchObject({ worker: { grant: { selection: 'requested', granted: [] } } });
      expect(children[1]?.sent[0]).toContain('An explicit selection narrows this assignment.');
      const limited = DelegationLaunchSchema.parse(
        await host.delegateTask({ ...spec, tools: ['read_file', 'run_command', 'not_a_tool'] }),
      );
      if (limited.status !== 'accepted') throw new Error(limited.reason);
      expect(limited.worker.grant?.omitted).toEqual(
        expect.arrayContaining([
          { tool: 'run_command', reason: 'excluded' },
          { tool: 'list_directory', reason: 'not_requested' },
        ]),
      );
      expect(limited.worker.grant?.granted).toEqual(['read_file']);
      expect(limited.worker.grant?.unknown).toBe(1);
      expect(JSON.stringify(limited)).not.toContain('not_a_tool');
      expect(children[2]?.sent[0]).not.toContain('not_a_tool');
    } finally {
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
      expect(launch.worker.grant?.unknown).toBe(32);
      expect(JSON.stringify(launch)).not.toContain('x'.repeat(62));
      expect(launch.note).toContain('Omitted 32 tools.');
      expect(launch.note).toContain('Results arrive automatically');
      expect(launch.note).not.toContain('delegation_status');
    } finally {
      await host.close();
    }
  });

  it.each([0, 12])(
    'reports the current live slots without reserving them · cap %i',
    async (maxActive) => {
      const tree = new DelegationTree(maxActive);
      expect(tree.admit()).toBe(true);
      const { host } = rig({ hang: true, tree, maxActive });
      try {
        for (let index = 0; index < 11; index++) {
          const launch = DelegationLaunchSchema.parse(
            await host.delegateTask({ name: 'Reader', task: 'Review' }),
          );
          if (launch.status !== 'accepted') throw new Error(launch.reason);
          expect(launch.note).toContain(
            maxActive === 0
              ? 'No live worker cap.'
              : 'Free live slots now ' + String(maxActive - index - 2) + ' (not reserved).',
          );
        }
        const next = await host.delegateTask({ name: 'New', task: 'Review' });
        expect(next.status).toBe(maxActive === 0 ? 'accepted' : 'refused');
      } finally {
        tree.release();
        await host.close();
      }
    },
  );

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
    // A delegate result has yet to pass the registry's model-facing bound.
    expect(host.resultWasRead(launch.worker.id)).toBe(false);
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
      reason: 'This chat already has 5 live workers. This request did not start.',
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

  it.each([
    { cap: 1_000_000_000, spent: 899_999_999, expected: 'accepted' },
    { cap: 1_000_000_000, spent: 900_000_000, expected: 'refused' },
    { cap: 1_000_000_000, spent: 902_500_000, expected: 'refused' },
    { cap: 1_050_000_000, spent: 945_250_000, expected: 'refused' },
    { cap: 1_051_000_000, spent: 945_250_000, expected: 'accepted' },
  ])('2.7.A root launch with $spent spent of $cap', async ({ cap, spent, expected }) => {
    const { host, built } = rig({ maxCostMicrocents: cap, parentCost: spent });
    try {
      const launch = await host.delegateTask({ name: 'required', task: 'review' });
      expect(launch.status).toBe(expected);
      expect(built).toHaveLength(expected === 'accepted' ? 1 : 0);
    } finally {
      await host.close();
    }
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

  it.each([
    { cap: 1_000_000_000, accepted: 190, spent: 902_500_000 },
    { cap: 1_051_000_000, accepted: 200, spent: 950_000_000 },
  ])(
    'matches the serial direct launch forecast under a separate cap of $cap',
    async ({ cap, accepted, spent }) => {
      const price = 4_750_000;
      const forecast = forecastReviewCost({
        cap,
        spent: 0,
        outstanding: 0,
        close: 0,
        starts: Array.from({ length: 200 }, () => ({ direct: true, microcents: price })),
      });
      expect(forecast).toEqual(
        accepted === 200
          ? { state: 'fits', includingClose: spent }
          : { state: 'launch', start: 191, committed: spent },
      );
      const { host, built, outcomes } = rig({
        maxCostMicrocents: cap,
        childPrice: price,
        maxActive: 1,
      });
      let total = 0;
      try {
        for (let index = 0; index < 200; index++) {
          const launch = await host.delegateTask({ name: 'reader ' + index, task: 'inspect' });
          if (index === accepted) {
            expect(launch).toMatchObject({
              status: 'refused',
              reason: 'The chat budget is nearly spent; delegated work cannot start now.',
            });
            break;
          }
          if (launch.status !== 'accepted')
            throw Error('Unexpected refusal at ' + (index + 1) + ': ' + launch.reason);
          const [result] = await host.status([launch.worker.id], 1000);
          if (result?.status !== 'ok' || result.worker.status !== 'completed')
            throw Error('Missing completed worker');
          expect(result.worker.costMicrocents).toBe(price);
          total += result.worker.costMicrocents;
          const outcome = outcomes[index];
          if (outcome?.worker.id !== launch.worker.id) throw Error('Missing return');
          host.recordDelivery(outcome, { state: 'sent' });
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
        expect(built).toHaveLength(accepted);
        expect(total).toBe(spent);
      } finally {
        await host.close();
      }
    },
  );

  it('counts both concurrent settlements at the next direct launch', async () => {
    const { host, built, children } = rig({
      maxCostMicrocents: 1_000_000_000,
      childPrice: 450_000_000,
      hang: true,
    });
    try {
      const launches = await Promise.all(
        ['first', 'second'].map((name) => host.delegateTask({ name, task: 'inspect' })),
      );
      const ids = launches.map((launch) => {
        if (launch.status !== 'accepted') throw Error('Missing parallel worker');
        return launch.worker.id;
      });
      await vi.waitFor(() => expect(children.map((child) => child.sent.length)).toEqual([1, 1]));
      for (const child of children) child.release();
      const results = await host.status(ids, 1000);
      expect(
        results.map((result) => result.status === 'ok' && result.worker.costMicrocents),
      ).toEqual([450_000_000, 450_000_000]);
      expect(await host.delegateTask({ name: 'third', task: 'inspect' })).toMatchObject({
        status: 'refused',
        reason: 'The chat budget is nearly spent; delegated work cannot start now.',
      });
      expect(built).toHaveLength(2);
    } finally {
      await host.close();
    }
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

  it('releases worker capacity even when its progress observer throws', async () => {
    const { host } = rig({
      maxActive: 1,
      progress: () => {
        throw Error('notification failure');
      },
    });
    try {
      for (const name of ['first', 'next']) {
        const worker = await host.delegateTask({ name, task: 'Inspect' });
        if (worker.status !== 'accepted') throw Error(worker.reason);
        await host.status([worker.worker.id], 1000);
        expect(host.result(worker.worker.id)).toMatchObject({ result: 'found 3 issues' });
      }
    } finally {
      await host.close();
    }
  });

  it('keeps an answer already informed by a status read when a sibling triggers a hold', async () => {
    let held = false;
    const { host, built, children } = rig({
      hangFirstOnly: true,
      maxDepth: 2,
      usageStopped: () => held,
    });
    try {
      const lead = await host.delegateTask({ name: 'Lead', task: 'Wait' });
      const nested = built[0]?.options.delegation;
      if (lead.status !== 'accepted' || !nested) throw Error('Missing lead');
      const child = await nested.delegateTask({ name: 'Child', task: 'Read' });
      if (child.status !== 'accepted') throw Error('Missing leaf');
      const id = child.worker.id;
      await nested.delegationStatus([id], 1000);
      await toolRead(nested, 'delegation_status', { ids: [id] }, 'child-1');
      held = true;
      children[0]?.release();
      await host.status([lead.worker.id], 1000);
      expect(host.result(lead.worker.id)).toMatchObject({ result: 'found 3 issues' });
      expect(children[0]?.sent).toHaveLength(1);
    } finally {
      await host.close();
    }
  });

  it('joins paid siblings but never publishes the provisional lead when delivery is held', async () => {
    let held = false;
    const { host, children, built } = rig({ hang: true, maxDepth: 2, usageStopped: () => held });
    try {
      const lead = await host.delegateTask({ name: 'Lead', task: 'Wait' });
      const nested = built[0]?.options.delegation;
      if (lead.status !== 'accepted' || !nested) throw Error('Missing lead');
      const first = await nested.delegateTask({ name: 'First', task: 'Check A' });
      const second = await nested.delegateTask({ name: 'Second', task: 'Check B' });
      if (first.status !== 'accepted' || second.status !== 'accepted')
        throw Error('Missing leaves');
      children[0]?.release();
      held = true;
      children[1]?.release();
      await vi.waitFor(() =>
        expect(host.operator.result(first.worker.id)).toMatchObject({ result: 'found 3 issues' }),
      );
      expect(host.list()[0]?.status).toBe('running');
      expect(children[2]?.cancelled).toBe(false);
      children[2]?.release();
      await vi.waitFor(() => expect(host.list()[0]?.status).toBe('failed'));
      expect(host.result(lead.worker.id)).not.toHaveProperty('result', 'found 3 issues');
      expect(children[0]?.sent).toHaveLength(1);
      for (const id of [first.worker.id, second.worker.id]) {
        expect(host.operator.history?.(id)).toMatchObject([
          { result: 'found 3 issues', delivery: 'Delivery dropped' },
        ]);
      }
    } finally {
      await host.close();
    }
  });
  it('retains settled work and declines both new and queued work after a sibling hold', async () => {
    let held = false;
    const { host, children } = rig({ hang: true, usageStopped: () => held });
    try {
      const launched = await host.delegateTask({ name: 'reader', task: 'check' });
      if (launched.status !== 'accepted') throw new Error('no worker');
      const id = launched.worker.id;
      const follow = { id, action: 'send' as const, message: 'another' };
      expect((await host.control(follow)).status).toBe('ok');
      held = true;
      children[0]?.release();
      await vi.waitFor(() => expect(host.list()[0]?.status).toBe('completed'));
      expect((await host.control(follow)).status).not.toBe('ok');
      expect((await host.delegateTask({ name: 'new', task: 'inspect' })).status).not.toBe(
        'accepted',
      );
      expect(children).toHaveLength(1);
      expect(children[0]?.sent).toHaveLength(1);
      expect(host.result(id)).toMatchObject({ result: 'found 3 issues' });
    } finally {
      await host.close();
    }
  });

  it('preserves returned evidence without buying another lead turn after a blank reply', async () => {
    const { host, built, children, outcomes } = rig({ hangFirstOnly: true, maxDepth: 2 });
    try {
      const launch = await host.delegateTask({ name: 'lead', task: 'coordinate' });
      const nested = built[0]?.options.delegation;
      const lead = children[0];
      if (launch.status !== 'accepted' || !nested || !lead) throw new Error('missing lead');
      const child = await nested.delegateTask({ name: 'child', task: 'inspect' });
      if (child.status !== 'accepted') throw new Error(child.reason);
      await vi.waitFor(() => expect(children[1]?.sent).toHaveLength(1));
      lead.reply = '   ';
      lead.release();
      await vi.waitFor(() => expect(outcomes).toHaveLength(1));
      expect(lead.sent).toHaveLength(1);
      expect(outcomes[0]?.worker).toMatchObject({ status: 'failed', resultAvailable: false });
      expect(await nested.delegationStatus([child.worker.id], 0)).toMatchObject([
        { worker: { status: 'completed' }, result: 'found 3 issues' },
      ]);
    } finally {
      await host.close();
    }
  });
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
          const stopped = await host.control({ action: 'stop', id });
          expect(stopped).not.toHaveProperty('result');
          expect(stopped).toMatchObject({
            worker: { task: 'second', status: 'stopped', resultAvailable: false },
          });
          const [status] = await host.status([id], 0);
          expect(status).not.toHaveProperty('result');
          expect(await host.control({ action: 'report', id, reportRevision: 1 })).toMatchObject({
            worker: { task: 'first' },
            result: 'found 3 issues',
          });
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
      await toolRead(host.delegates, 'delegation_status', { ids: [id] });
      expect(host.isDeliveryPending(outcome)).toBe(false);
    } finally {
      await host.close();
    }
  });

  it.each(['parent', 'child'])(
    'preserves an unread report at the exact %s spending limit',
    async (scope) => {
      const { host, children, outcomes } = rig(
        scope === 'parent' ? { maxCostMicrocents: 34 } : { childCostLimit: 34 },
      );
      try {
        const first = await host.delegateTask({ name: 'reader', task: 'first assignment' });
        if (first.status !== 'accepted') throw new Error('launch refused');
        const id = first.worker.id;
        const [report] = await host.status([id], 1000);
        const pending = outcomes[0];
        if (!pending) throw new Error('Missing first result');
        expect(host.isDeliveryPending(pending)).toBe(true);
        const hold = await host.control({ action: 'send', id, message: 'check changes' });
        if (hold.status !== 'refused') throw new Error('Unexpected follow-up');
        expect(hold.reason).toContain('budget');
        expect(host.isDeliveryPending(pending)).toBe(true);
        expect(host.resultWasRead(id)).toBe(false);
        expect((await host.status([id], 0))[0]).toEqual(report);
        expect(children[0]?.sent).toHaveLength(1);
        expect(outcomes).toHaveLength(1);
      } finally {
        await host.close();
      }
    },
  );

  it('keeps a warning separate from hard continuation limits without weakening the launch threshold', async () => {
    const { host, children } = rig({ maxCostMicrocents: 34, warn: true });
    try {
      const first = await host.delegateTask({ name: 'reader', task: 'review' });
      if (first.status !== 'accepted') throw new Error('Missing initial task');
      const id = first.worker.id;
      await host.status([id], 1000);
      expect((await host.delegateTask({ name: 'reviewer', task: 'new' })).status).toBe('refused');
      expect((await host.control({ action: 'send', id, message: 'one more' })).status).toBe('ok');
      await host.status([id], 1000);
      expect(children[0]?.sent).toHaveLength(2);
    } finally {
      await host.close();
    }
  });

  it('retires idle conversations without losing their reports or a pinned delivery', async () => {
    const { host, children, outcomes } = rig();
    const ids: string[] = [];
    try {
      for (let n = 0; n < 18; n++) {
        const first = await host.delegateTask({ name: 'reader', task: 'Review ' + String(n) });
        if (first.status !== 'accepted') throw new Error('Missing initial task');
        const id = first.worker.id;
        ids.push(id);
        await host.status([id], 1000);
        const source = outcomes[n];
        if (!source) throw new Error('Missing result');
        if (n !== 0) host.recordDelivery(source, { state: 'dropped' });
      }
      const [pending, old, recent] = ids;
      const first = outcomes[0];
      if (!pending || !old || !recent || !first) throw new Error('Missing history');
      expect(host.isDeliveryPending(first)).toBe(true);
      expect(host.operator.contextStatus?.(pending)).toBe('pending');
      expect(host.operator.contextStatus?.(old)).toBe('released');
      expect(children[1]?.cancelled).toBe(true);
      expect(children[0]?.cancelled).toBe(false);
      expect(host.result(old)).toMatchObject({
        worker: { status: 'completed', resultAvailable: true },
        result: children[1]?.reply,
      });
      expect((await host.control({ action: 'send', id: old, message: 'again' })).status).toBe(
        'refused',
      );
      expect(host.operator.contextStatus?.(recent)).toBe('idle');
      host.recordDelivery(first, { state: 'dropped' });
      expect(host.operator.contextStatus?.(recent)).toBe('released');
      expect(host.operator.contextStatus?.(pending)).toBe('idle');
      expect((await host.control({ action: 'send', id: pending, message: 'again' })).status).toBe(
        'ok',
      );
      await host.status([pending], 1000);
      expect(children[0]?.sent).toHaveLength(2);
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
    expect(children[0]?.sent[1]).toContain('[Follow-up from the parent agent');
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

  recordingCase('counts a failed worker once across repeated parent status reads', async () => {
    await verifyRecording(['worker_failed', 'child_report_failed'], async () => {
      const timed = rig({ hang: true, workerTimeoutMs: 5 });
      try {
        const slow = await timed.host.delegateTask({ name: 'slow', task: 'PRIVATE_TASK' });
        if (slow.status !== 'accepted') throw new Error('launch refused');
        await vi.waitFor(async () => {
          const [read] = await timed.host.status([slow.worker.id], 0);
          expect(read?.status === 'ok' ? read.worker.status : undefined).toBe('failed');
        });
        await timed.host.status([slow.worker.id], 0);
        const report = timed.outcomes[0];
        if (!report) throw new Error('failed task had no report');
        timed.host.recordDelivery(report, { state: 'dropped' });
        timed.host.recordDelivery(report, { state: 'dropped' });
      } finally {
        await timed.host.close();
      }
    });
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

  it('bounds the model-facing error without splitting a surrogate pair', async () => {
    const { host, children, outcomes } = rig({ hang: true });
    try {
      const launch = await host.delegateTask({ name: 'failure', task: 'first' });
      if (launch.status !== 'accepted') throw new Error('launch refused');
      children[0]?.release('failure '.repeat(124) + 'short 😀' + ' details'.repeat(500));
      await vi.waitFor(() => expect(outcomes).toHaveLength(1));
      const worker = DelegationSnapshotSchema.parse(outcomes[0]?.worker);
      expect(worker.error).toHaveLength(999);
      expect(worker.error).toMatch(/short …$/u);
    } finally {
      await host.close();
    }
  });

  it.each(['queue', 'async queue', 'join'])(
    'settles a follow-up despite a %s failure',
    async (failure) => {
      const onSettled = vi.fn<(outcome: DelegatedOutcome) => unknown>();
      const { host, notices } = rig({ onSettled, maxActive: 1 });
      try {
        const launch = await host.delegateTask({ name: 'again', task: 'first' });
        if (launch.status !== 'accepted') throw new Error('launch refused');
        const id = launch.worker.id;
        await vi.waitFor(() => expect(onSettled).toHaveBeenCalledOnce());
        if (failure === 'join')
          vi.spyOn(host.workflowSlots.reports, 'replacement').mockImplementationOnce(() => {
            throw new Error('local');
          });
        else if (failure === 'async queue')
          onSettled.mockImplementationOnce(() => Promise.reject(new Error('delivery')));
        else
          onSettled.mockImplementationOnce(() => {
            throw new Error('delivery');
          });
        await host.control({ action: 'send', id, message: 'second turn' });
        await vi.waitFor(() =>
          expect(host.operator.worker(id)?.status).toBe(
            failure === 'join' ? 'failed' : 'completed',
          ),
        );
        if (failure !== 'join') {
          expect(host.operator.delivery?.(id, 2)).toBe('Delivery dropped');
          expect(notices.join(' ')).toContain('could not be queued');
        }
        expect((await host.delegateTask({ name: 'next', task: 'third' })).status).toBe('accepted');
      } finally {
        await host.close();
      }
    },
  );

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

  it('reserves bounded return capacity for questions and failures before promising delivery', async () => {
    const questions: import('./host.js').DelegatedQuestion[] = [];
    const { host, built, children, outcomes } = rig({
      hang: true,
      onQuestion: (q) => questions.push(q),
    });
    try {
      for (let i = 0; i < 33; i++) {
        const launch = await host.delegateTask({ name: 'worker', task: 'check' });
        if (launch.status !== 'accepted') throw new Error('missing child');
        // Cleanup shares the pin allowance. The last failure must not
        // evict a promised response. Fill its returned slot after cleanup.
        children[i]?.release(i === 32 ? undefined : 'failed');
        await host.status([launch.worker.id], 1000);
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (i === 31) expect(outcomes).toHaveLength(31);
      }
      expect(outcomes).toHaveLength(32);
      const first = outcomes[0];
      if (!first) throw new Error('Missing outcome');
      expect(host.isDeliveryPending(first)).toBe(true);
      const launch = await host.delegateTask({ name: 'expert', task: 'choose' });
      const ask = built[33]?.options.askUser;
      if (!ask || launch.status !== 'accepted') throw new Error('Missing control');
      const request: AskUserRequest = {
        questions: [
          {
            header: 'Path',
            question: 'Which way?',
            multiSelect: false,
            options: [
              { label: 'Left', description: 'Try left.' },
              { label: 'Right', description: 'Try right.' },
            ],
          },
        ],
      };
      const refused = ask(request);
      expect(questions).toHaveLength(0);
      await expect(refused).resolves.toMatchObject({ kind: 'skipped' });
      host.recordDelivery(first, { state: 'dropped' });
      const admitted = ask(request);
      expect(questions).toHaveLength(1);
      const admittedTurn = host.trackDeliveries([...questions]);
      expect(admittedTurn.current()).toBe(true);
      await host.control({
        action: 'answer',
        id: launch.worker.id,
        questionRevision: questions[0]?.worker.questionRevision,
        message: 'Left',
      });
      await expect(admitted).resolves.toMatchObject({ kind: 'answered' });
      expect(admittedTurn.current()).toBe(true);
      admittedTurn.end();
      expect(admittedTurn.current()).toBe(false);
      children[33]?.release();
      await host.status([launch.worker.id], 1000);
      expect(outcomes).toHaveLength(33);
    } finally {
      await host.close();
    }
  });

  it('accepts only a valid answer to the exact pending worker question', async () => {
    const { host, built } = rig({ hang: true, onQuestion: () => undefined });
    try {
      const launch = await host.delegateTask({ name: 'asker', task: 'decide' });
      if (launch.status !== 'accepted') throw new Error('missing child');
      const ask = built[0]?.options.askUser;
      if (!ask) throw new Error('missing delegate');
      const request: AskUserRequest = {
        questions: [
          {
            header: 'Path',
            question: 'Which way?',
            multiSelect: false,
            options: [
              { label: 'Left', description: 'Try left.' },
              { label: 'Right', description: 'Try right.' },
            ],
          },
        ],
      };
      const id = launch.worker.id;
      const answer = (message: string, questionRevision = 1) =>
        host.control({ action: 'answer', id, questionRevision, message });
      const first = ask(request);
      for (const text of ['🟢'.repeat(501), 'one\ntwo', '\u001b', '   ']) {
        expect((await answer(text)).status).toBe('refused');
        expect(host.operator.worker(id)?.question).toContain('Which way?');
      }
      const accepted = '🟢'.repeat(500);
      expect((await answer(accepted)).status).toBe('ok');
      await expect(first).resolves.toMatchObject({
        kind: 'answered',
        answers: [{ other: accepted }],
      });
      const replacement = ask(request);
      expect((await answer('stale')).status).toBe('refused');
      expect(host.operator.worker(id)?.question).toContain('Which way?');
      expect((await answer('fresh', 2)).status).toBe('ok');
      await expect(replacement).resolves.toMatchObject({
        kind: 'answered',
        answers: [{ other: 'fresh' }],
      });
      expect((await host.control({ id, action: 'send', message: 'a'.repeat(700) })).status).toBe(
        'ok',
      );
    } finally {
      await host.close();
    }
  });

  it('retires only the timed-out question, then refuses a delayed answer to it', async () => {
    const { host, built } = rig({ hang: true, onQuestion: () => undefined, questionTimeoutMs: 5 });
    try {
      const launch = await host.delegateTask({ name: 'asker', task: 'decide' });
      if (launch.status !== 'accepted') throw new Error('missing child');
      const ask = built[0]?.options.askUser;
      if (!ask) throw new Error('missing delegate');
      const request: AskUserRequest = {
        questions: [
          {
            header: 'Path',
            question: 'Which way?',
            multiSelect: false,
            options: [
              { label: 'Left', description: 'Try left.' },
              { label: 'Right', description: 'Try right.' },
            ],
          },
        ],
      };
      const id = launch.worker.id;
      await expect(ask(request)).resolves.toEqual({ kind: 'skipped' });
      const notices = () =>
        host.operator
          .transcript(id)
          ?.filter((entry) => entry.role === 'notice')
          .map((entry) => entry.text);
      expect(notices()).toContain('The question timed out.');
      const current = ask(request);
      const stale = await host.control({
        action: 'answer',
        id,
        questionRevision: 1,
        message: 'old',
      });
      expect(stale.status).toBe('refused');
      await host.control({ action: 'stop', id });
      await expect(current).resolves.toEqual({ kind: 'skipped' });
      expect(notices()).toContain('The question was stopped.');
      expect(notices()).not.toContain('The question was skipped.');
    } finally {
      await host.close();
    }
  });

  it('settles only the same live question on a private skip', async () => {
    const relays: import('./host.js').DelegatedQuestion[] = [];
    const { host, built, port } = rig({ hang: true, onQuestion: (q) => relays.push(q) });
    try {
      const launch = await host.delegateTask({ name: 'asker', task: 'decide' });
      const ask = built[0]?.options.askUser;
      if (launch.status !== 'accepted' || !ask) throw new Error('missing child');
      const request: AskUserRequest = {
        questions: [
          {
            header: 'Path',
            question: 'Where?',
            multiSelect: false,
            options: [
              { label: 'Left', description: 'Try left.' },
              { label: 'Right', description: 'Try right.' },
            ],
          },
        ],
      };
      const current = ask(request);
      const owner = port.delegates.questionOwner?.(request, 'owner-session');
      if (!owner?.skip) throw new Error('missing owner');
      const admitted = host.trackDeliveries([...relays]);
      owner.skip();
      expect(admitted.current()).toBe(true);
      admitted.end();
      expect(admitted.current()).toBe(false);
      await expect(current).resolves.toEqual({ kind: 'skipped' });
      expect(host.operator.transcript(launch.worker.id)?.at(-1)?.text).toBe(
        'The question was skipped.',
      );
      const next = ask(request);
      owner.skip();
      expect(host.operator.worker(launch.worker.id)?.question).toBeDefined();
      host.stop(launch.worker.id);
      await expect(next).resolves.toEqual({ kind: 'skipped' });
    } finally {
      await host.close();
    }
  });

  it('drops only the exact overflowing question and resumes its worker immediately', async () => {
    const questions: import('./host.js').DelegatedQuestion[] = [];
    const { host, built } = rig({ hang: true, onQuestion: (item) => questions.push(item) });
    try {
      const launch = await host.delegateTask({ name: 'asker', task: 'decide' });
      const ask = built[0]?.options.askUser;
      if (launch.status !== 'accepted' || !ask) throw new Error('missing child');
      const request = {
        questions: [
          {
            header: 'Path',
            question: 'Where?',
            multiSelect: false,
            options: [
              { label: 'Left', description: 'Try left.' },
              { label: 'Right', description: 'Try right.' },
            ],
          },
        ],
      };
      const first = ask(request);
      const item = questions[0];
      if (!item) throw new Error('missing question');
      host.recordDelivery(item, { state: 'dropped' });
      await expect(first).resolves.toEqual({ kind: 'skipped' });
      expect(host.operator.transcript(launch.worker.id)?.at(-1)?.text).toContain(
        'could not be relayed',
      );
      const second = ask(request);
      host.recordDelivery(item, { state: 'dropped' });
      expect(host.operator.worker(launch.worker.id)?.questionRevision).toBe(2);
      const newer = questions[1];
      if (!newer) throw new Error('missing second question');
      host.recordDelivery(newer, { state: 'dropped' });
      await expect(second).resolves.toEqual({ kind: 'skipped' });
    } finally {
      await host.close();
    }
  });

  it('distinguishes an unavailable question relay from a skip in Activity', async () => {
    const { host, built } = rig({
      hang: true,
      onQuestion: () => {
        throw new Error('relay fault');
      },
    });
    try {
      const launch = await host.delegateTask({ name: 'asker', task: 'decide' });
      const ask = built[0]?.options.askUser;
      if (launch.status !== 'accepted' || !ask) throw new Error('missing child');
      const result = await ask({
        questions: [
          {
            header: 'Path',
            question: 'Where?',
            multiSelect: false,
            options: [
              { label: 'Left', description: 'Try left.' },
              { label: 'Right', description: 'Try right.' },
            ],
          },
        ],
      });
      expect(result.kind).toBe('skipped');
      expect(host.operator.transcript(launch.worker.id)?.at(-1)?.text).toBe(
        'The question could not be relayed.',
      );
    } finally {
      await host.close();
    }
  });

  it('relays a worker question to the parent and resolves it with the person’s answer', async () => {
    const questions: import('./host.js').DelegatedQuestion[] = [];
    const { host, built, port } = rig({
      hang: true,
      onQuestion: (question) => questions.push(question),
    });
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
    const referenced = {
      questions: request.questions.map((question) => ({
        ...question,
        options: question.options.map((option) => ({
          ...option,
          description: 'A quoted work-11111111-1111-1111-1111-111111111111.',
        })),
      })),
    };
    await expect(built[0]?.options.askUser?.(referenced)).resolves.toMatchObject({
      kind: 'skipped',
    });
    expect(questions).toHaveLength(0);
    const asked = built[0]?.options.askUser?.(request);
    const match = () => port.delegates.questionOwner?.(request, 'owner-session');
    expect(port.delegates.questionOwner?.(request, 'wrong-session')).toBeUndefined();
    const before = match();
    expect(before?.current()).toBe(true);
    port.bind(undefined);
    port.bind(host);
    expect(before?.current()).toBe(false);
    const owner = match();
    expect(owner).toMatchObject({ id: launch.worker.id, revision: 1 });
    expect(questions).toHaveLength(1);
    expect(questions[0]?.worker.name).toBe('asker');
    const waiting = await host.status([launch.worker.id], 10);
    expect(waiting[0]?.status === 'ok' ? waiting[0].worker.question : undefined).toContain(
      'Which environment',
    );
    const answered = await host.control({
      action: 'answer',
      questionRevision: 1,
      id: launch.worker.id,
      message: 'Staging, please.',
    });
    expect(answered.status).toBe('ok');
    expect(owner?.current()).toBe(false);
    await expect(asked).resolves.toEqual({
      kind: 'answered',
      noteEvidenceIneligible: true,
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
    await host.control({
      action: 'answer',
      questionRevision: 1,
      id: launch.worker.id,
      message: 'Staging, diff only.',
    });
    await expect(asked).resolves.toEqual({
      kind: 'answered',
      noteEvidenceIneligible: true,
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
        now: Date.now,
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

  it.each(['timeout', 'stop'])(
    'retains an incomplete listing across %s while awaiting a reply',
    async (ending) => {
      vi.useFakeTimers();
      const { host, built, outcomes, journal } = rig({ hang: true, workerTimeoutMs: 100 });
      try {
        const launch = await host.delegateTask({
          name: 'Reader',
          task: 'List the directory',
          single_read: true,
          tools: ['list_directory'],
        });
        if (launch.status !== 'accepted') throw Error(launch.reason);
        const read = built[0]?.options.singleRead;
        if (!read) throw Error('Missing single-read assignment');
        expect(read.check([{ name: 'list_directory' }])).toBeUndefined();
        read.dispatch('list_directory');
        read.result(true, false, { entries: [], truncated: true, incomplete: true });
        const timeout = ending === 'timeout';
        if (timeout) await vi.advanceTimersByTimeAsync(100);
        else expect(host.stop(launch.worker.id)).toBe(true);
        await vi.advanceTimersByTimeAsync(0);
        const [snapshot] = host.list();
        expect(snapshot?.status).toBe(timeout ? 'failed' : 'stopped');
        expect(snapshot?.error?.match(/Directory listing cut short/gu)).toHaveLength(1);
        expect(snapshot?.error?.includes('time limit')).toBe(timeout);
        expect(snapshot?.resultAvailable).toBe(false);
        expect(outcomes).toHaveLength(timeout ? 1 : 0);
        expect(journal.at(-1)?.worker.error).toBe(snapshot?.error);
      } finally {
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

  it.each(['probe', 'no probe', 'throw without probe', 'interrupted without probe'])(
    'records delivery of a descendant result to its owner (%s)',
    async (mode) => {
      const { host, children, built, outcomes, deliveries } = rig({
        hangFirstOnly: true,
        maxDepth: 2,
      });
      try {
        const launch = await host.delegateTask({ name: 'lead', task: 'coordinate' });
        if (launch.status !== 'accepted') throw new Error('launch refused');
        await vi.waitFor(() => expect(built[0]?.options.delegation).toBeDefined());
        const nested = built[0]?.options.delegation;
        if (nested === undefined) throw new Error('child has no delegation');
        const grandchild = await nested.delegateTask({ name: 'child', task: 'inspect' });
        if (grandchild.status !== 'accepted') throw new Error('child refused');
        await vi.waitFor(() => expect(children[1]?.sent).toHaveLength(1));
        // The grandchild is at the configured floor: it may not delegate again.
        expect(built[1]?.options.delegation).toBeUndefined();
        // The lead's first turn finishes; the drain then hands it the descendant result as its own turn.
        const lead = children[0];
        if (!lead) throw new Error('missing lead');
        if (mode !== 'probe') Reflect.deleteProperty(lead.session, 'lastRequestComposition');
        if (mode === 'throw without probe')
          vi.spyOn(lead.session, 'sendMessage').mockRejectedValueOnce(
            new Error('transport failed'),
          );
        lead.release();
        if (mode !== 'throw without probe') {
          await vi.waitFor(() => expect(lead.sent).toHaveLength(2));
          expect(lead.sent[1]).toContain('Result from a worker you started');
          lead.release(mode === 'interrupted without probe' ? 'interrupted' : undefined);
        }
        await host.status([launch.worker.id], 1_000);
        expect(outcomes).toHaveLength(1);
        const completed = mode === 'probe' || mode === 'no probe';
        expect(outcomes[0]?.worker.status).toBe(completed ? 'completed' : 'failed');
        expect(deliveries).toHaveBeenCalledWith(
          expect.objectContaining({
            id: grandchild.worker.id,
            parentId: launch.worker.id,
            state: completed ? 'sent' : 'unknown',
            frame: 'missing',
          }),
        );
      } finally {
        await host.close();
      }
    },
  );

  it.each(['stop', 'fail'])('retires queued results on nested parent %s', async (end) => {
    const { host, children, built, deliveries } = rig({ hangFirstOnly: true, maxDepth: 2 });
    try {
      const lead = await host.delegateTask({ name: 'lead', task: 'coordinate' });
      const nested = built[0]?.options.delegation;
      if (lead.status !== 'accepted' || !nested) throw new Error('lead refused');
      const child = await nested.delegateTask({ name: 'child', task: 'inspect' });
      if (child.status !== 'accepted') throw new Error('child refused');
      const id = child.worker.id;
      const read = () => host.operator.delivery?.(id, 1);
      await vi.waitFor(() => expect(read()).toBe('Ready for immediate parent'));
      if (end === 'stop') host.stop(lead.worker.id);
      else children[0]?.release('could not finish');
      await host.status([lead.worker.id], 1_000);
      expect(read()).toBe('Delivery dropped');
      expect(deliveries).toHaveBeenCalledWith(
        expect.objectContaining({
          id,
          parentId: lead.worker.id,
          revision: 1,
          state: 'dropped',
        }),
      );
    } finally {
      await host.close();
    }
  });

  it('stops only one blocked lead at the shared return limit and reuses its pins', async () => {
    const tree = new DelegationTree(4);
    const { host, built, outcomes, deliveries, children } = rig({
      tree,
      maxDepth: 2,
      hangFirstOnly: true,
    });
    let resumeClose!: () => void;
    const blocked = new Promise<void>((resolve) => {
      resumeClose = resolve;
    });
    try {
      const lead = await host.delegateTask({ name: 'Lead', task: 'Coordinate' });
      const nested = built[0]?.options.delegation;
      if (lead.status !== 'accepted' || !nested) throw Error('Missing lead');
      const leaves = [];
      for (let n = 0; n < 8; n++) {
        const child = await nested.delegateTask({ name: 'Leaf', task: 'Inspect' });
        if (child.status !== 'accepted') throw Error('Missing leaf');
        const id = child.worker.id;
        leaves.push(id);
        await vi.waitFor(
          () => expect(host.operator.delivery?.(id, 1)).toBe('Ready for immediate parent'),
          { interval: 1 },
        );
      }
      const direct = async () => {
        const worker = await host.delegateTask({ name: 'Sibling', task: 'Inspect' });
        if (worker.status !== 'accepted') throw Error('Missing sibling');
        await host.status([worker.worker.id], 1000);
        const frame = outcomes.at(-1);
        if (frame?.worker.id !== worker.worker.id) throw Error('Missing receipt');
        expect(host.isDeliveryPending(frame)).toBe(true);
        return frame;
      };
      const live = [];
      for (let i = 0; i < 24; i++) live.push(await direct());
      expect(tree.retention.usage.held).toBe(32);
      expect(tree.retention.hold({}, 1, () => {})).toBe(false);
      expect(host.stop(lead.worker.id)).toBe(true);
      await vi.waitFor(() => expect(tree.retention.usage.held).toBe(24));
      for (const id of leaves) {
        expect(host.operator.delivery?.(id, 1)).toBe('Delivery dropped');
        expect(
          deliveries.mock.calls.flatMap(([entry]) =>
            entry.id === id && entry.state !== 'ready' ? [entry.state] : [],
          ),
        ).toEqual(['dropped']);
      }
      for (let i = 0; i < 8; i++) live.push(await direct());
      expect(tree.retention.usage.held).toBe(32);
      for (const item of live) {
        expect(host.isDeliveryPending(item)).toBe(true);
        host.beginDelivery(item);
        host.recordDelivery(item, { state: 'sent' });
        expect(host.delivery(item.worker.id, 1)?.state).toBe('sent');
      }
      await vi.waitFor(() => expect(tree.retention.usage.heldBytes).toBe(0));
      const last = children.at(-1);
      if (!last) throw Error('No child for cleanup');
      last.closeOutputStore.mockReturnValueOnce(blocked);
      void host.close();
      await vi.waitFor(() => {
        expect(last.closeOutputStore).toHaveBeenCalledOnce();
        expect(tree.retention.usage.held).toBe(1);
      });
      expect(tree.retention.usage.heldBytes).toBeGreaterThan(0);
    } finally {
      resumeClose();
      await host.close();
    }
    expect(tree.active).toBe(0);
    // Disposal stays charged until the detached child-resource joins settle.
    await vi.waitFor(() =>
      expect(tree.retention.usage).toEqual({ idle: 0, held: 0, idleBytes: 0, heldBytes: 0 }),
    );
    expect(tree.cleanupFull).toBe(false);
    for (const child of children) {
      expect(child.closeOutputStore).toHaveBeenCalledOnce();
      expect(child.closeMcp).toHaveBeenCalledOnce();
    }
  });

  it('keeps in-flight delivery uncertain when the recipient closes before acknowledgement', async () => {
    const { host, outcomes, deliveries } = rig();
    const launch = await host.delegateTask({ name: 'reader', task: 'inspect' });
    if (launch.status !== 'accepted') throw new Error('launch refused');
    await host.status([launch.worker.id], 1_000);
    const source = outcomes[0];
    if (!source) throw new Error('missing settlement');
    host.beginDelivery(source);
    await host.close();
    host.recordDelivery(source, { state: 'ready' });
    expect(deliveries).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: launch.worker.id,
        revision: 1,
        state: 'unknown',
      }),
    );
  });

  it.each(['stop', 'error', 'timeout'] as const)(
    'releases terminal child resources once after %s',
    async (end) => {
      vi.useFakeTimers();
      const { host, children } = rig({ hang: true, now: Date.now, workerTimeoutMs: 1000 });
      try {
        const launch = await host.delegateTask({ name: 'audit', task: 'check' });
        if (launch.status !== 'accepted') throw new Error('launch failed');
        await vi.advanceTimersByTimeAsync(0);
        const child = children[0];
        if (!child) throw new Error('Missing child');
        const { id } = launch.worker;
        if (end === 'stop') host.stop(id);
        if (end === 'error') child.release('failed');
        await vi.advanceTimersByTimeAsync(1000);
        expect(host.operator.contextStatus?.(id)).toBe('released');
        expect(host.result(id)).toMatchObject({
          status: 'ok',
          worker: { status: end === 'stop' ? 'stopped' : 'failed' },
        });
        expect(child.closeOutputStore).toHaveBeenCalledOnce();
        expect(child.closeMcp).toHaveBeenCalledOnce();
        await host.close();
        await vi.advanceTimersByTimeAsync(0);
        expect(child.closeOutputStore).toHaveBeenCalledOnce();
        expect(child.closeMcp).toHaveBeenCalledOnce();
      } finally {
        await host.close();
        vi.useRealTimers();
      }
    },
  );

  it('honours the earlier assignment limit even before the event loop drains', async () => {
    vi.useFakeTimers();
    const { host, outcomes } = rig({ now: Date.now, workerTimeoutMs: 3500 });
    try {
      const launch = await host.delegateTask({ name: 'deadline', task: 'inspect' });
      if (launch.status !== 'accepted') throw new Error('launch failed');
      await vi.advanceTimersByTimeAsync(0);
      const item = outcomes[0];
      if (!item) throw new Error('Missing report');
      vi.setSystemTime(Date.now() + 3499);
      expect(host.isDeliveryPending(item)).toBe(true);
      vi.setSystemTime(Date.now() + 1);
      expect(host.isDeliveryPending(item)).toBe(false);
      expect(host.delivery(item.worker.id, 1)?.state).toBe('dropped');
      expect(host.result(item.worker.id)).toMatchObject({ result: item.result });
    } finally {
      await host.close();
      vi.useRealTimers();
    }
  });

  it.each([false, true])(
    'retires delayed delivery at five minutes, preserving inspection (started %s)',
    async (started) => {
      vi.useFakeTimers();
      const { host, outcomes } = rig({ now: Date.now });
      try {
        const launch = await host.delegateTask({ name: 'probe', task: 'inspect' });
        if (launch.status !== 'accepted') throw new Error('launch failed');
        await vi.advanceTimersByTimeAsync(0);
        const item = outcomes[0];
        if (!item) throw new Error('Missing report');
        if (started) host.beginDelivery(item);
        await vi.advanceTimersByTimeAsync(299999);
        expect(host.isDeliveryPending(item)).toBe(true);
        await vi.advanceTimersByTimeAsync(1);
        expect(host.isDeliveryPending(item)).toBe(false);
        host.recordDelivery(item, { state: 'ready' });
        expect(host.delivery(item.worker.id, 1)?.state).toBe(started ? 'unknown' : 'dropped');
        expect(host.result(item.worker.id)).toMatchObject({ result: item.result });
        expect(host.resultWasRead(item.worker.id)).toBe(false);
        expect(outcomes).toHaveLength(1);
      } finally {
        await host.close();
        vi.useRealTimers();
      }
    },
  );
  it('keeps a complete tool read after losing queued delivery', async () => {
    const { host, outcomes, deliveries } = rig();
    try {
      const launch = await host.delegateTask({ name: 'reader', task: 'inspect' });
      if (launch.status !== 'accepted') throw new Error('launch refused');
      const id = launch.worker.id;
      await host.status([id], 1_000);
      const sent = outcomes[0];
      if (!sent) throw new Error('missing settlement');
      host.recordDelivery(sent, { state: 'dropped' });
      await toolRead(host.delegates, 'delegation_status', { ids: [id] });
      expect(host.delivery(id, 1)).toMatchObject({
        label: 'Delivery dropped · result read by parent tool',
        toolRead: true,
      });
      expect(deliveries).toHaveBeenLastCalledWith(
        expect.objectContaining({
          id,
          revision: 1,
          state: 'dropped',
          toolRead: true,
        }),
      );
    } finally {
      await host.close();
    }
  });

  it.each([true, false])(
    'only grants a child relay with a complete upstream route (control %s)',
    async (control) => {
      const { host, built } = rig({ hang: true, maxDepth: 2, onQuestion: () => undefined });
      try {
        const lead = await host.delegateTask({
          name: 'lead',
          task: 'coordinate',
          tools: ['delegate_task', 'ask_user', ...(control ? ['delegation_control'] : [])],
        });
        const nested = built[0]?.options.delegation;
        if (lead.status !== 'accepted' || !nested) throw new Error('lead refused');
        const child = await nested.delegateTask({
          name: 'child',
          task: 'inspect',
          tools: ['ask_user'],
        });
        if (child.status !== 'accepted') throw new Error('child refused');
        expect(child.worker.grant?.relay).toBe(control);
        expect(!!built[1]?.options.askUser).toBe(control);
        if (!control)
          expect(child.worker.grant?.omitted).toContainEqual({
            tool: 'ask_user',
            reason: 'no_relay',
          });
      } finally {
        await host.close();
      }
    },
  );

  it.each([false, true])(
    'skips a nested result returned by delegation_status (delayed=%s)',
    async (delayed) => {
      const { host, children, built, reads } = rig({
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
        const waiting = toolRead(
          nested,
          'delegation_status',
          { ids: [child.worker.id], wait_ms: 1_000 },
          'child-1',
        );
        if (delayed) {
          await vi.waitFor(() => expect(children[1]?.sent).toHaveLength(1));
          children[1]?.release();
        }
        expect((await waiting).part.result).toMatchObject([
          { status: 'ok', result: 'found 3 issues' },
        ]);
        expect(reads.mock.calls).toEqual([
          [
            {
              workerId: child.worker.id,
              revision: 1,
              parentId: lead.worker.id,
              recipientSessionId: 'child-1',
            },
          ],
        ]);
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
    const events: string[] = [];
    const { host, children, built } = rig({
      hangFirstOnly: true,
      maxDepth: 2,
      onNested: (event) => {
        events.push(event.status);
        return true;
      },
    });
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
      expect(events).toEqual(['started', 'completed', 'followUp']);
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

  it('requires the private answer on a model read even for a single choice', async () => {
    const { host, built, port } = rig({ hang: true, onQuestion: () => undefined });
    try {
      const launch = await host.delegateTask({ name: 'asker', task: 'decide' });
      if (launch.status !== 'accepted') throw new Error('missing worker');
      await vi.waitFor(() => expect(built[0]?.options.askUser).toBeDefined());
      const id = launch.worker.id;
      const question = built[0]?.options.askUser?.({
        questions: [
          {
            header: 'Direction',
            question: 'Which way?',
            multiSelect: false,
            options: [
              { label: 'Left', description: 'Try left.' },
              { label: 'Right', description: 'Try right.' },
            ],
          },
        ],
      });
      const control = { action: 'answer', id, questionRevision: 1, message: 'Left' } as const;
      expect(
        await port.delegates.delegationControl(control, {
          recipientSessionId: 'owner-session',
          maxLines: 100,
          stage: () => undefined,
        }),
      ).toMatchObject({ status: 'refused' });
      expect(host.operator.worker(id)?.question).toContain('Which way?');
      host.stop(id);
      await expect(question).resolves.toMatchObject({ kind: 'skipped' });
    } finally {
      await host.close();
    }
  });

  const verifyRelay = async (shape: 'multiple' | 'selected' | 'typed') => {
    const questions: import('./host.js').DelegatedQuestion[] = [];
    const { host, built, port } = rig({
      hang: true,
      maxDepth: 2,
      onQuestion: (q) => questions.push(q),
    });
    try {
      const lead = await host.delegateTask({ name: 'lead', task: 'coordinate' });
      if (lead.status !== 'accepted') throw new Error('lead refused');
      await vi.waitFor(() => expect(built[0]?.options.delegation).toBeDefined());
      const nested = built[0]?.options.delegation;
      const relay = built[0]?.options.askUser;
      if (!nested || !relay) throw new Error('missing relay');
      const leaf = await nested.delegateTask({ name: 'leaf', task: 'decide' });
      if (leaf.status !== 'accepted') throw new Error('leaf refused');
      await vi.waitFor(() => expect(built[1]?.options.askUser).toBeDefined());
      const options = [
        { label: 'A, B', description: 'Group: one' },
        { label: 'C', description: 'Group: two' },
      ];
      const multiple = shape === 'multiple';
      const message = multiple ? 'Return all recorded answers' : 'A, B';
      const request: AskUserRequest = {
        questions: multiple
          ? [
              { header: 'Groups', question: 'Which?', multiSelect: true, options },
              { header: 'First', question: 'What next?', multiSelect: false, options },
              { header: 'Last', question: 'Where?', multiSelect: false, options },
            ]
          : [{ header: 'Group', question: 'Which?', multiSelect: false, options }],
      };
      const answers = multiple
        ? [
            { selected: ['A, B', 'C'] },
            { selected: [], other: 'x'.repeat(450) },
            { selected: [], other: 'y'.repeat(450) },
          ]
        : [shape === 'selected' ? { selected: [message] } : { selected: [], other: message }];
      const asked = built[1]?.options.askUser?.(request);
      const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host: {} });
      function parent(
        delegates: DelegationDelegates,
        sessionId: string,
        askUser: AskUserDelegate,
        id: string,
      ) {
        const evidence = new LiveEvidence(
          PARENT,
          () => true,
          () => undefined,
        );
        evidence.protect();
        const guard = new EvidenceTools(new Set(), delegates, sessionId);
        const ctx: ToolDispatchContext = {
          ...delegates,
          askUser,
          askUserTurn: { skipped: false },
          nodeId: 'parent',
          grantedToolIds: new Set(['ask_user', 'delegation_control']),
          config: {},
          toolPolicy: {},
          fsScope: 'sandboxed',
          gateApproved: false,
          effects: unwiredEffectJournal(),
          effectSlot: 0,
        };
        const ask = { type: 'tool_call', name: 'ask_user', id: 'ask', args: request } as const;
        const control = {
          type: 'tool_call',
          name: 'delegation_control',
          id: 'relay',
          args: {
            action: 'answer',
            id,
            questionRevision: 1,
            message,
          },
        } as const;
        return {
          ask: () => registry.dispatch(ask, guard.context(ask, ctx, evidence)),
          answer: async (expectRefusal = false) => {
            for (const mutation of [{ id: 'other' }, { message: 'C' }, { questionRevision: 2 }]) {
              expect(() =>
                guard.context(
                  { ...control, args: { ...control.args, ...mutation } },
                  ctx,
                  evidence,
                ),
              ).toThrow(ToolDeniedByUserError);
            }
            expect(() =>
              guard.context(control, { ...ctx, askUserTurn: { skipped: false } }, evidence),
            ).toThrow(ToolDeniedByUserError);
            // Neither a model-supplied phrase nor an expired handoff can resolve the question.
            if (multiple)
              expect(await delegates.delegationControl(control.args)).toMatchObject({
                status: 'refused',
              });
            const abort = new AbortController();
            const stopped = guard.context(control, { ...ctx, signal: abort.signal }, evidence);
            const abandoned = delegationDispatch(control, stopped, delegates, sessionId);
            abort.abort();
            expect(await abandoned?.context.delegationControl?.(control.args)).toMatchObject({
              status: 'refused',
            });
            const current = guard.context(control, ctx, evidence);
            const dispatch = delegationDispatch(control, current, delegates, sessionId);
            const result = await registry.dispatch(control, { ...current, ...dispatch?.context });
            const value = unwrapUntrusted(result.toolResult).result;
            if (expectRefusal) {
              expect(value).toMatchObject({ status: 'refused' });
              return;
            }
            expect(value).toMatchObject({ status: 'ok' });
            expect(() => guard.context(control, ctx, evidence)).toThrow(ToolDeniedByUserError);
          },
        };
      }
      const second = parent(nested, 'child-1', relay, leaf.worker.id);
      const forwarded = second.ask();
      await vi.waitFor(() => expect(questions).toHaveLength(1));
      const delivery = workerBatch(questions, (q) => workerData(q));
      expect(delivery.text).toContain(
        multiple ? 'Return all recorded answers' : 'Use the exact answer',
      );
      expect(delivery.frames[0]?.data).toContain(JSON.stringify(request));
      if (multiple) {
        const masked = parent(
          port.delegates,
          'owner-session',
          () =>
            Promise.resolve({
              kind: 'answered',
              answers: [
                ...answers.slice(0, 2),
                { selected: [], other: 'password=synthetic-example' },
              ],
            }),
          lead.worker.id,
        );
        await masked.ask();
        await masked.answer(true);
        expect(JSON.stringify(host.transcript(lead.worker.id))).not.toContain('synthetic-example');
      }
      const first = parent(
        port.delegates,
        'owner-session',
        () => Promise.resolve({ kind: 'answered', answers }),
        lead.worker.id,
      );
      await first.ask();
      await first.answer();
      expect(unwrapUntrusted((await forwarded).toolResult).result).toMatchObject({
        status: 'answered',
        answers,
      });
      await second.answer();
      await expect(asked).resolves.toEqual({
        kind: 'answered',
        answers,
        noteEvidenceIneligible: true,
      });
    } finally {
      await host.close();
    }
  };

  it('preserves an exact multi-select and separate long answers through two guarded relays', () =>
    verifyRelay('multiple'));
  it.each(['selected', 'typed'] as const)(
    'preserves a single %s answer through both guarded relays',
    verifyRelay,
  );

  it('relays every current question from a nested worker and skips an answered copy', async () => {
    const { host, children, built } = rig({
      hangFirstOnly: true,
      hangNestedOnly: true,
      onQuestion: () => undefined,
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
      questionRevision: 1,
      id: grandchild.worker.id,
      message: 'Staging, diff only.',
    });
    await expect(first).resolves.toMatchObject({ kind: 'answered' });
    const asked = built[1]?.options.askUser?.(request);
    children[0]?.release();
    await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(2));
    const frame = children[0]?.sent[1] ?? '';
    expect(frame.match(/Which environment\?/gu)).toHaveLength(1);
    expect(frame).toContain(JSON.stringify(request));
    await host.control({ action: 'stop', id: lead.worker.id });
    await expect(asked).resolves.toEqual({ kind: 'skipped' });
    await host.close();
  });

  it('bounds a worker’s descendant frame queue and holds back overflow without displacing promised results', async () => {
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
    // every posted frame even when the delivery queue declines a new one.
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
    expect(delivered).toEqual(['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7']);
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

describe('operator Activity tree (ADR-0222)', () => {
  it('stops a nested reader before inference when wiring drops its remaining read', async () => {
    const { host, built, children } = rig({
      hang: true,
      dropNestedTools: true,
      onQuestion: () => {},
    });
    try {
      await host.delegateTask({
        name: 'Lead',
        task: 'Coordinate',
        tools: ['delegate_task', 'read_file'],
      });
      const port = built[0]?.options.delegation;
      if (!port) throw new Error('Missing lead');
      const launch = await port.delegateTask({
        name: 'Reader',
        task: 'Check',
        tools: ['read_file', 'list_directory'],
      });
      expect(launch.status).toBe('accepted');
      await vi.waitFor(() => expect(host.operator.snapshot().workers[1]?.status).toBe('failed'));
      expect(children[1]?.sent).toEqual([]);
    } finally {
      await host.close();
    }
  });

  it('refuses nested reads lost at admission without billing a text-only reader', async () => {
    const { host, children, built } = rig({ hang: true, onQuestion: () => {} });
    try {
      const launch = await host.delegateTask({
        name: 'Lead',
        task: 'Coordinate',
        tools: ['delegate_task', 'delegation_status', 'git_inspect'],
      });
      const port = built[0]?.options.delegation;
      if (!port || launch.status !== 'accepted') throw new Error('Missing lead');
      const blocked = await port.delegateTask({
        name: 'Reader',
        task: 'Read twice',
        tools: ['read_file', 'list_directory'],
      });
      if (blocked.status !== 'refused') throw new Error('Expected a refused read');
      expect(blocked.reason).toContain('lead');
      expect(built).toHaveLength(1);
      expect(
        await port.delegateTask({ name: 'Text', task: 'Summarize this.', tools: [] }),
      ).toMatchObject({ status: 'accepted' });
      expect(children[1]?.sent).toHaveLength(1);
    } finally {
      await host.close();
    }
  });

  it('routes a grandchild through Activity without consuming or granting its result to the root', async () => {
    const { host, children, built, journal } = rig({
      hang: true,
      parentReasoningEffort: () => 'off',
    });
    try {
      const lead = await host.delegateTask({ name: 'same', task: 'parent' });
      const parent = built[0]?.options.delegation;
      if (!parent || lead.status !== 'accepted') throw new Error('missing parent');
      const child = await parent.delegateTask({ name: 'same', task: 'child' });
      const nested = built[1]?.options.delegation;
      if (!nested || child.status !== 'accepted') throw new Error('missing child');
      const leaf = await nested.delegateTask({
        name: 'same',
        task: '  check\nthis ',
        role: 'one',
        context: 'two',
        files: ['a.ts'],
      });
      if (leaf.status !== 'accepted') throw new Error('missing leaf');
      const id = leaf.worker.id;
      const view = activityWithHistory(host, undefined, {
        workers: [],
        workerResults: new Map(),
        inline: [],
        workerIds: new Set(),
        inlineIds: new Set(),
        damaged: 0,
      })?.delegations;
      expect(view?.list().length).toBe(3);
      const operators = view?.operator;
      if (!operators) throw new Error('missing Activity');
      const first = operators.snapshot();
      expect(operators.snapshot()).toBe(first);
      expect(Object.isFrozen(first.workers[0]?.grant?.granted)).toBe(true);
      expect(first).toMatchObject({
        counts: { current: 3, running: 3 },
        workers: [
          { id: lead.worker.id, descendants: { current: 2 } },
          { id: child.worker.id, parentId: lead.worker.id, descendants: { current: 1 } },
          {
            id,
            rootId: lead.worker.id,
            parentId: child.worker.id,
            depth: 3,
            revision: 1,
            model: 'claude-test',
            effort: 'off',
          },
        ],
      });
      expect(operators.inspect(id)).toMatchObject({
        task: 'check\nthis',
        role: 'one',
        context: 'two',
        files: ['a.ts'],
        sent: true,
      });
      expect(host.list()).toHaveLength(1);
      expect(await host.delegates.delegationStatus([id], 0)).toMatchObject([{ status: 'refused' }]);
      expect(await host.delegates.delegationControl({ action: 'stop', id })).toMatchObject({
        status: 'refused',
      });
      expect('operator' in nested).toBe(false);
      children[2]?.release();
      await vi.waitFor(() =>
        expect(view?.result(id)).toMatchObject({ status: 'ok', result: 'found 3 issues' }),
      );
      expect(view?.transcript?.(id)).toMatchObject([{ role: 'assistant', text: 'found 3 issues' }]);
      expect(operators.snapshot().counts).toMatchObject({ running: 2, finished: 1 });
      expect(first.counts.running).toBe(3);
      expect(journal).toMatchObject([
        { activity: { depth: 3, parentId: child.worker.id }, worker: { id } },
      ]);
      expect(JSON.stringify(journal)).not.toContain('a.ts');
      expect(children.map((c) => c.sent.length)).toEqual([1, 1, 1]);
      children[1]?.release();
      await vi.waitFor(() => expect(children[1]?.sent[1]).toContain('found 3 issues'));
      expect(children[0]?.sent).toHaveLength(1);
    } finally {
      await host.close();
    }
  });

  it('rechecks a stop against the original subtree and owner, including a changing waiting leaf', async () => {
    const { host, built, children } = rig({ hang: true, onQuestion: () => undefined });
    const foreign = rig({ hang: true });
    try {
      const lead = await host.delegateTask({ name: 'lead', task: 'one' });
      const parent = built[0]?.options.delegation;
      if (!parent || lead.status !== 'accepted') throw new Error('missing parent');
      const child = await parent.delegateTask({ name: 'owner', task: 'two' });
      const nested = built[1]?.options.delegation;
      if (!nested || child.status !== 'accepted') throw new Error('missing owner');
      const tree = host.operator;
      const before = tree.previewStop(child.worker.id);
      if (!before) throw new Error('no preview');
      const leaf = await nested.delegateTask({ name: 'leaf', task: 'three' });
      if (leaf.status !== 'accepted') throw new Error('missing leaf');
      const asked = built[2]?.options.askUser?.({
        questions: [
          {
            header: 'Test',
            question: 'Proceed?',
            multiSelect: false,
            options: [{ label: 'A', description: 'A' }],
          },
        ],
      });
      expect(tree.snapshot().counts).toMatchObject({ waiting: 1, running: 2 });
      expect(tree.confirmStop(before)).toBe('changed');
      const after = tree.previewStop(child.worker.id);
      if (!after) throw new Error('no preview');
      expect(after.activeDescendants).toBe(1);
      await foreign.host.delegateTask({ name: 'same', task: 'one' });
      await foreign.host.delegateTask({ name: 'same', task: 'two' });
      expect(foreign.host.operator.confirmStop(after)).toBe('changed');
      await parent.delegateTask({ name: 'sibling', task: 'four' });
      expect(tree.confirmStop(after)).toBe('requested');
      await expect(asked).resolves.toMatchObject({ kind: 'skipped' });
      expect(tree.confirmStop(after)).toBe('finished');
      expect(children.map((c) => c.cancelled)).toEqual([false, true, true, false]);
      expect(tree.snapshot().counts).toMatchObject({ running: 2, waiting: 0, finished: 2 });
      expect(tree.result(leaf.worker.id)).toMatchObject({ worker: { status: 'stopped' } });
      expect(tree.inspect(leaf.worker.id)).toBeUndefined();
    } finally {
      await host.close();
      await foreign.host.close();
    }
  });

  it('reopens once, keeps the display bounded, and retires a stale preview', async () => {
    const { host, children } = rig({ hang: true });
    try {
      const launch = await host.delegateTask({
        name: 'one',
        task: 'check',
        files: Array.from({ length: 32 }, () => '文'.repeat(4000)),
      });
      if (launch.status !== 'accepted') throw new Error('missing worker');
      const id = launch.worker.id;
      const tree = host.operator;
      const stop = tree.previewStop(id);
      if (!stop) throw new Error('missing preview');
      expect(tree.inspect(id)).toMatchObject({ task: 'check', truncated: true });
      expect(Buffer.byteLength(JSON.stringify(tree.inspect(id)))).toBeLessThanOrEqual(65536);
      expect(children[0]?.sent[0]?.length).toBeGreaterThan(100000);
      children[0]?.release();
      await vi.waitFor(() => expect(tree.snapshot().counts.finished).toBe(1));
      await host.control({ action: 'send', id, message: 'continue' });
      await host.control({ action: 'send', id, message: 'again' });
      expect(tree.snapshot()).toMatchObject({
        workers: [{ revision: 2, pendingMessages: 1 }],
        counts: { current: 1, running: 1, finished: 0 },
      });
      expect(tree.confirmStop(stop)).toBe('changed');
      expect(tree.inspect(id)?.followUps).toMatchObject([
        { text: 'continue', status: 'sent' },
        { text: 'again', status: 'queued' },
      ]);
      host.stop(id);
      expect(tree.inspect(id)?.followUps.at(-1)?.status).toBe('discarded');
      await host.close();
      expect(tree.inspect(id)).toBeUndefined();
      expect(tree.snapshot().workers).toHaveLength(0);
    } finally {
      await host.close();
    }
  });
});

it('retains the failure if a lead stops while its failing child joins a stubborn leaf', async () => {
  const { host, built, children, journal } = rig({ hang: true });
  try {
    const lead = await host.delegateTask({ name: 'lead', task: 'one' });
    const child = await built[0]?.options.delegation?.delegateTask({ name: 'owner', task: 'two' });
    const leaf = await built[1]?.options.delegation?.delegateTask({ name: 'leaf', task: 'three' });
    if (
      lead.status !== 'accepted' ||
      child?.status !== 'accepted' ||
      leaf?.status !== 'accepted' ||
      !children[2]
    )
      throw new Error('missing worker');
    const cancel = vi.spyOn(children[2].session, 'cancel').mockImplementation(() => undefined);
    children[1]?.release('failed first');
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    const preview = host.operator.previewStop(lead.worker.id);
    if (!preview) throw new Error('lead unavailable');
    expect(host.operator.confirmStop(preview)).toBe('requested');
    children[2].release();
    await vi.waitFor(() =>
      expect(host.operator.snapshot().counts).toMatchObject({ running: 0, finished: 3, failed: 1 }),
    );
    expect(host.operator.worker(child.worker.id)).toMatchObject({ status: 'failed' });
    expect(journal.filter((entry) => entry.worker.id === child.worker.id)).toHaveLength(1);
  } finally {
    children[2]?.release();
    await host.close();
  }
});

it('keeps exact aggregate counts and model membership across Activity pages without token refreshes', async () => {
  const { host, children, built } = rig({ maxActive: 0, hang: true });
  const tree = host.operator;
  const changed = vi.fn();
  const unsubscribe = tree.subscribe(changed);
  try {
    for (let index = 0; index <= ACTIVITY_PAGE_SIZE; index++)
      await host.delegateTask({ name: 'Same', task: 'Read' });
    const parent = built[0]?.options.delegation;
    if (!parent) throw new Error('missing lead');
    const first = tree.snapshot();
    expect(first.workers).toHaveLength(ACTIVITY_PAGE_SIZE);
    expect(first.counts.current).toBe(ACTIVITY_PAGE_SIZE + 1);
    expect(first.omitted).toBe(1);
    const second = tree.snapshot(ACTIVITY_PAGE_SIZE);
    expect(second.workers).toHaveLength(1);
    expect(second.revision).toBe(first.revision);
    const worker = second.workers[0];
    if (!worker) throw new Error('missing worker');
    expect(tree.worker(worker.id)).toBe(worker);
    const child = children.at(-1);
    changed.mockClear();
    for (let index = 0; index < 200; index++) {
      child?.emit({
        ...base('agent:token', 'child'),
        nodeId: 'worker',
        model: 'claude-test',
        token: 'x',
      });
    }
    await Promise.resolve();
    expect(changed).not.toHaveBeenCalled();
    expect(tree.snapshot(ACTIVITY_PAGE_SIZE)).toBe(second);
    const open = tree.openRoots?.();
    child?.release('failed');
    await vi.waitFor(() => expect(tree.snapshot().counts.failed).toBe(1));
    expect(open?.(0).workers.some(({ id }) => id === worker.id)).toBe(false);
    const reopened = tree.openRoots?.();
    expect(reopened?.(0).workers[0]?.id).toBe(worker.id);
    const unique = new Set(
      [...(reopened?.(0).workers ?? []), ...(reopened?.(ACTIVITY_PAGE_SIZE).workers ?? [])].map(
        ({ id }) => id,
      ),
    );
    expect(unique.size).toBe(ACTIVITY_PAGE_SIZE + 1);
    expect(tree.snapshot().unresolved).toBe(1);
    const alert = tree.alert?.(worker.id);
    if (!alert) throw new Error('missing failure alert');
    expect(tree.acknowledge?.({ ...alert })).toBe(false);
    expect(tree.acknowledge?.(alert)).toBe(true);
    expect(tree.snapshot().unresolved).toBe(0);
    expect(tree.acknowledge?.(alert)).toBe(false);
    expect(tree.snapshot().counts.failed).toBe(1);
    expect(changed).toHaveBeenCalled();
    expect(tree.snapshot().latestEndedAt).toBeDefined();
    expect(tree.snapshot().workers[0]).toBe(first.workers[0]);
    expect(host.list()).toHaveLength(ACTIVITY_PAGE_SIZE + 1);
    const root = first.workers[0];
    if (!root) throw new Error('missing lead');
    const nested = await parent.delegateTask({ name: 'Nested', task: 'Read' });
    if (nested.status !== 'accepted') throw new Error('missing child');
    expect(tree.branch?.(undefined, ACTIVITY_PAGE_SIZE)).toMatchObject({
      counts: { current: ACTIVITY_PAGE_SIZE + 2 },
      workers: [{ id: worker.id }],
      omitted: ACTIVITY_PAGE_SIZE,
    });
    expect(tree.branch?.(root.id)).toMatchObject({
      counts: { current: ACTIVITY_PAGE_SIZE + 2 },
      workers: [{ id: nested.worker.id }],
      omitted: 0,
    });
    expect(tree.branch?.('unknown')?.workers).toEqual([]);
    expect(tree.branch?.(nested.worker.id)?.workers).toEqual([]);
    expect(tree.previewStop(worker.id)).toBeUndefined();
  } finally {
    unsubscribe();
    await host.close();
  }
});

it('refuses a duplicate id without losing the first worker or leaking an admission slot', async () => {
  let counter = 0;
  const { host, children } = rig({
    hang: true,
    maxActive: 2,
    uuid: () => (++counter <= 4 ? 'duplicate' : String(counter)),
  });
  try {
    await host.delegateTask({ name: 'first', task: 'original' });
    expect(await host.delegateTask({ name: 'second', task: 'overwrite' })).toMatchObject({
      status: 'refused',
    });
    expect(await host.delegateTask({ name: 'third', task: 'new' })).toMatchObject({
      status: 'accepted',
    });
    expect(host.operator.snapshot().workers.map((row) => row.name)).toEqual(['first', 'third']);
    expect(children).toHaveLength(2);
  } finally {
    await host.close();
  }
});

it('separates submitted from sent assignments and never invents a producing model', async () => {
  const { host, children } = rig({ failStart: true });
  try {
    const launch = await host.delegateTask({ name: 'one', task: 'submission' });
    if (launch.status !== 'accepted') throw new Error('missing worker');
    await vi.waitFor(() => expect(host.operator.worker(launch.worker.id)?.status).toBe('failed'));
    expect(host.operator.inspect(launch.worker.id)).toMatchObject({
      task: 'submission',
      sent: false,
    });
    expect(host.operator.worker(launch.worker.id)?.turnModels).toEqual([]);
    expect(children[0]?.sent).toEqual([]);
  } finally {
    await host.close();
  }
});

it.each([4000, DELEGATION_RESULT_MAX_CHARS])(
  'guards an operator excerpt before the %d character cut',
  async (limit) => {
    const { host, children, journal } = rig({ hang: true });
    try {
      const launch = await host.delegateTask({ name: 'one', task: 'submission' });
      if (launch.status !== 'accepted') throw new Error('missing worker');
      const leading = 'sk-ant-unique';
      const first = 'x'.repeat(limit - leading.length - 2) + ' ' + leading;
      for (const token of [first, '0'.repeat(40)])
        children[0]?.emit({
          ...base('agent:token', 'child'),
          nodeId: 'worker',
          model: 'claude-test',
          token,
        });
      children[0]?.release();
      await vi.waitFor(() => expect(host.operator.snapshot().counts.finished).toBe(1));
      const direct = host.result(launch.worker.id);
      expect(direct.status === 'ok' ? direct.result : undefined).toContain(leading);
      const report = JSON.stringify([
        host.operator.result(launch.worker.id),
        host.operator.transcript(launch.worker.id),
        journal,
      ]);
      expect(report.includes(leading)).toBe(false);
      expect(report).toContain('REDACTED');
      expect(host.resultWasRead(launch.worker.id)).toBe(false);
    } finally {
      await host.close();
    }
  },
);

it('keeps a settled summary when a late cancellation and a later usage receipt both arrive', async () => {
  const { host, children, journal } = rig();
  try {
    const launch = await host.delegateTask({ name: 'one', task: 'read' });
    if (launch.status !== 'accepted') throw new Error('missing worker');
    const id = launch.worker.id;
    await vi.waitFor(() => expect(host.operator.worker(id)?.status).toBe('completed'));
    children[0]?.emit({ ...base('session:cancelled', 'child') });
    children[0]?.emit({
      ...base('cost:updated', 'child'),
      nodeId: 'worker',
      model: 'claude-test',
      inputTokens: 4,
      outputTokens: 1,
      costMicrocents: 2,
      cumulativeCostMicrocents: 36,
      usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
    });
    expect(host.operator.worker(id)).toMatchObject({
      status: 'completed',
      revision: 1,
      tokens: { input: 16, output: 6 },
    });
    expect(host.operator.snapshot().counts).toMatchObject({ running: 0, finished: 1 });
    expect(journal).toHaveLength(1);
  } finally {
    await host.close();
  }
});

it.each([
  ['rise', 'Q17,P2,4,3100,SETTLED', 'P2r4'],
  ['stable', '', 'P2r4'],
  ['stale', 'Q17,P2,2,3100,VOID', 'P2r4'],
  ['missing', null, 'Payment missing. Hold.'],
] as const)(
  'checks payment refresh against protected and clean parent context (%s)',
  async (_label, change, report) => {
    for (const protectedStock of [true, false]) {
      const { host, children } = rig({ hang: true });
      const live = new LiveEvidence(
        PARENT,
        () => true,
        () => {},
      );
      host.bindEvidence(live);
      const end = live.work.begin('user');
      try {
        const stock = await host.delegateTask({ name: 'Stock', task: 'Count on hand' });
        const reader = children[0];
        if (stock.status !== 'accepted' || !reader) throw new Error('Missing stock worker');
        reader.reply = 'S1r1 S2r3 6';
        reader.release();
        await host.status([stock.worker.id], 1000);
        if (protectedStock)
          live.protect([{ id: stock.worker.id, revision: 1, source: 'worker-result' }]);
        const guard = new EvidenceTools(new Set(), host.delegates, 'owner-session');
        const call = {
          type: 'tool_call',
          id: 'payment',
          name: 'delegate_task',
          args: {
            name: 'Payment',
            task: 'Check current records with update ' + JSON.stringify(change),
            tools: [],
          },
        } as const;
        const ctx: ToolDispatchContext = {
          ...host.delegates,
          nodeId: 'parent',
          grantedToolIds: new Set([call.name]),
          config: {},
          toolPolicy: {},
          fsScope: 'sandboxed',
          gateApproved: false,
          effects: unwiredEffectJournal(),
          effectSlot: 0,
        };
        const send = () =>
          createToolRegistry({ tools: BUILTIN_TOOLS, host: {} }).dispatch(
            call,
            guard.context(call, ctx, live),
          );
        if (protectedStock) {
          expect(send).toThrow('Worker evidence cannot be shared');
          expect(children).toHaveLength(1);
        } else {
          await send();
          const payment = children[1];
          if (!payment) throw new Error('Missing payment worker');
          expect(payment.sent).toHaveLength(1);
          expect(payment.sent[0]).not.toContain('S1r1');
          payment.reply = report;
          payment.release();
          await host.status(undefined, 1000);
          expect(children).toHaveLength(2);
          const paid = host.list().find((row) => row.name === 'Payment');
          if (!paid) throw new Error('missing launch');
          expect(host.result(paid.id)).toMatchObject({ result: report });
          expect(host.list().some((row) => row.name === 'Payment' && row.resultAvailable)).toBe(
            true,
          );
        }
        expect(host.result(stock.worker.id)).toMatchObject({ result: 'S1r1 S2r3 6' });
        expect(host.list().reduce((sum, row) => sum + row.costMicrocents, 0)).toBe(
          protectedStock ? 34 : 68,
        );
      } finally {
        end();
        await host.close();
      }
    }
  },
);

async function toolRead(
  delegates: DelegationDelegates,
  name: string,
  args: unknown,
  sessionId = 'owner-session',
  limits?: ToolDispatchContext['limits'],
  beforeReturn?: () => Promise<void>,
) {
  const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host: {} });
  const context: ToolDispatchContext = {
    ...delegates,
    nodeId: 'parent',
    grantedToolIds: new Set([name]),
    config: {},
    toolPolicy: {},
    fsScope: 'sandboxed',
    gateApproved: false,
    effects: unwiredEffectJournal(),
    effectSlot: 0,
    ...(limits ? { limits } : {}),
  };
  const call = { type: 'tool_call', id: 'provider-id', name, args } as const;
  const mediation = delegationDispatch(call, context, delegates, sessionId);
  if (!mediation) throw new Error('missing delegation');
  const outcome = await registry.dispatch(call, { ...context, ...mediation.context });
  await beforeReturn?.();
  const protect = vi.fn();
  mediation.returned(outcome, protect);
  expect(protect).toHaveBeenCalledOnce();
  return {
    part: unwrapUntrusted(outcome.toolResult),
    truncated: outcome.truncated,
    contributions: mediation.contributions,
  };
}

describe('bounded delegation tool reads', () => {
  it('forgets one idle conversation only after the exact preview without losing reports or charges', async () => {
    const { host, port, children } = rig();
    try {
      const launch = await host.delegateTask({ name: 'Reader', task: 'Check queue' });
      if (launch.status !== 'accepted') throw new Error('missing worker');
      const id = launch.worker.id;
      await host.status([id], 1000);
      expect(host.operator.previewForget?.(id)).toBeUndefined();
      await toolRead(port.delegates, 'delegation_status', { ids: [id] });
      const first = host.operator.previewForget?.(id);
      if (!first) throw new Error('No forget action');
      expect(host.operator.confirmForget?.({ ...first })).toBe(false);
      await host.control({ action: 'send', id, message: 'Compare changes' });
      await host.status([id], 1000);
      await toolRead(port.delegates, 'delegation_status', { ids: [id] });
      expect(host.operator.confirmForget?.(first)).toBe(false);
      const next = host.operator.previewForget?.(id);
      if (!next) throw new Error('No new forget action');
      const result = host.result(id);
      expect(next.scope).toEqual([{ id, revision: 2 }]);
      expect(host.operator.confirmForget?.(next)).toBe(true);
      expect(host.operator.confirmForget?.(next)).toBe(false);
      expect(host.operator.contextStatus?.(id)).toBe('released');
      expect(host.operator.history?.(id)).toMatchObject([
        { revision: 1, result: 'found 3 issues' },
      ]);
      expect(await host.control({ action: 'send', id, message: 'Again' })).toMatchObject({
        status: 'refused',
      });
      expect(children[0]?.sent).toHaveLength(2);
      expect(host.result(id)).toEqual(result);
    } finally {
      await host.close();
    }
  });

  it('retains idle nested reports separately when forgetting the lead and its child', async () => {
    const { host, built, children, port } = rig({ hangFirstOnly: true, maxDepth: 2 });
    try {
      const lead = await host.delegateTask({ name: 'lead', task: 'coordinate' });
      const nested = built[0]?.options.delegation;
      if (lead.status !== 'accepted' || !nested) throw new Error('missing lead');
      const child = await nested.delegateTask({ name: 'child', task: 'inspect' });
      if (child.status !== 'accepted') throw new Error('missing child');
      const id = lead.worker.id;
      const childId = child.worker.id;
      await nested.delegationStatus([childId], 1000);
      children[0]?.release();
      await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(2));
      children[0]?.release();
      await host.status([id], 1000);
      await toolRead(port.delegates, 'delegation_status', { ids: [id] });
      const scope = host.operator.previewForget?.(id);
      if (!scope) throw new Error('No idle lead');
      expect(scope.scope).toMatchObject([{ id }, { id: childId }]);
      expect(host.operator.confirmForget?.(scope)).toBe(true);
      expect(host.operator.contextStatus?.(childId)).toBe('released');
      expect(host.operator.history?.(childId)).toMatchObject([
        { revision: 1, result: 'found 3 issues' },
      ]);
      expect(
        await host.control({ action: 'report', id: childId, reportRevision: 1 }),
      ).toMatchObject({ status: 'refused' });
    } finally {
      await host.close();
    }
  });

  it('keeps private labels, instructions and paths out of model context discovery', async () => {
    const { host, port } = rig();
    try {
      const launch = await host.delegateTask({
        name: 'Database reviewer PRIVATE_NAME',
        role: 'Review storage for PRIVATE_ROLE',
        task: 'Inspect database /Users/alice/PRIVATE_TASK',
      });
      if (launch.status !== 'accepted') throw Error(launch.reason);
      const id = launch.worker.id;
      await host.status([id], 1000);
      const message = 'Verify tests for /home/alice/PRIVATE_FILE';
      expect((await host.control({ action: 'send', id, message })).status).toBe('ok');
      await host.status([id], 1000);
      const listing = await toolRead(port.delegates, 'delegation_status', { view: 'contexts' });
      expect(JSON.stringify(listing.part.result)).not.toMatch(
        /PRIVATE|alice|Users|home|Verify tests|Inspect database/u,
      );
      expect(listing.part.result).toMatchObject({
        contexts: [
          { id, role: 'Storage', task: 'Storage', lastJob: 'Tests', assignmentRevision: 2 },
        ],
      });
      expect(host.operator.worker(id)?.task).toContain('PRIVATE_FILE');
    } finally {
      await host.close();
    }
  });

  recordingCase('counts an expired repost before dispatch exactly once', async () => {
    const events = await verifyRecording(['child_report_failed'], async () => {
      let now = 1000;
      const { host, port, outcomes } = rig({ now: () => now });
      try {
        const launch = await host.delegateTask({ name: 'Reader', task: 'Check queue' });
        if (launch.status !== 'accepted') throw Error('Launch failed');
        const id = launch.worker.id;
        await host.status([id], 1000);
        const sent = await toolRead(port.delegates, 'delegation_control', {
          id,
          action: 'send',
          assignmentRevision: 1,
          message: 'Verify patch',
          deliverable: 'additional',
        });
        expect(sent.part.result).toMatchObject({ status: 'ok' });
        await host.status([id], 1000);
        const prior = outcomes[1],
          latest = outcomes[2];
        if (!prior || !latest) throw Error('Missing reports');
        host.recordDelivery(latest, { state: 'sent' });
        expect(host.isDeliveryPending(prior)).toBe(true);
        now += 86_400_000;
        expect(host.isDeliveryPending(prior)).toBe(false);
        expect(host.isDeliveryPending(prior)).toBe(false);
      } finally {
        await host.close();
      }
    });
    expect(events[0]?.delivery).toBe('not_sent');
  });
  recordingCase(
    'preserves confirmed delivery and records a reposted unknown revision once',
    async () => {
      const events = await verifyRecording(
        ['child_report_unknown', 'child_report_clipped'],
        async () => {
          const { host, port, outcomes } = rig();
          try {
            const launch = await host.delegateTask({ name: 'Reader', task: 'Check queue' });
            if (launch.status !== 'accepted') throw Error('Launch failed');
            const id = launch.worker.id;
            await host.status([id], 1000);
            const sent = await toolRead(port.delegates, 'delegation_control', {
              id,
              action: 'send',
              assignmentRevision: 1,
              message: 'Verify patch',
              deliverable: 'additional',
            });
            expect(sent.part.result).toMatchObject({ status: 'ok' });
            await host.status([id], 1000);
            const prior = outcomes[1],
              latest = outcomes[2];
            if (!prior || !latest) throw Error('Missing reports');
            host.beginDelivery(prior);
            host.recordDelivery(prior, { state: 'unknown' });
            host.recordDelivery(prior, { state: 'unknown' });
            host.beginDelivery(latest);
            host.recordDelivery(latest, {
              state: 'sent',
              clipped: true,
              response: 'finished',
              frame: 'saved',
            });
            host.recordDelivery(latest, { state: 'dropped' });
          } finally {
            await host.close();
          }
        },
      );
      expect(events.map((r) => r.delivery)).toEqual(['unknown', 'sent']);
    },
  );
  recordingCase(
    'separates a parent interruption and lost frame from a delivery failure',
    async () => {
      const events = await verifyRecording(
        ['child_response_interrupted', 'child_frame_missing'],
        async () => {
          const { host, outcomes } = rig();
          try {
            const launch = await host.delegateTask({ name: 'Reader', task: 'Check queue' });
            if (launch.status !== 'accepted') throw Error('Launch failed');
            await host.status([launch.worker.id], 1000);
            const frame = outcomes[0];
            if (!frame) throw Error('Missing report');
            host.recordDelivery(frame, {
              state: 'sent',
              response: 'interrupted',
              frame: 'missing',
            });
          } finally {
            await host.close();
          }
        },
      );
      expect(events.every((r) => r.delivery === 'sent')).toBe(true);
    },
  );
  it.each(['additional', 'replacement'] as const)(
    'discovers without consumption and keeps each %s report attached to its assignment',
    async (deliverable) => {
      const { host, port, reads, outcomes } = rig();
      try {
        const launch = await host.delegateTask({ name: 'Reader', task: 'Check queue' });
        if (launch.status !== 'accepted') throw new Error('Launch failed');
        const id = launch.worker.id;
        await host.status([id], 1000);
        const first = outcomes[0];
        if (!first) throw new Error('No result');
        const tool = (name: string, args: unknown) => toolRead(port.delegates, name, args);
        const listing = await tool('delegation_status', { view: 'contexts' });
        expect(listing.part.result).toMatchObject({
          page: 1,
          contexts: [{ id, assignmentRevision: 1, eligible: true, reports: [{ revision: 1 }] }],
        });
        expect(JSON.stringify(listing.part.result)).not.toContain('found 3 issues');
        expect(host.isDeliveryPending(first)).toBe(true);
        const observed = host.delegates.observe?.();
        const control = {
          id,
          action: 'send',
          assignmentRevision: 1,
          message: 'Verify patch',
          deliverable,
        };
        expect((await tool('delegation_control', control)).part.result).toMatchObject({
          status: 'ok',
        });
        await host.status([id], 1000);
        expect((await tool('delegation_control', control)).part.result).toMatchObject({
          status: 'refused',
        });
        expect(host.isDeliveryPending(first)).toBe(false);
        host.recordDelivery(first, { state: 'sent' });
        expect(host.operator.history?.(id)).toMatchObject([
          {
            revision: 1,
            delivery: deliverable === 'additional' ? 'Ready for parent' : 'Superseded',
          },
        ]);
        expect(outcomes).toHaveLength(deliverable === 'additional' ? 3 : 2);
        const current = outcomes.at(-1);
        if (!current) throw new Error('Missing settlement');
        const prior = outcomes[1];
        if (!prior) throw new Error('Missing frame');
        expect(current.worker.task).toBe('Verify patch');
        if (!observed) throw new Error('No observed offer');
        const stale = {
          recipientSessionId: 'owner-session',
          observed,
          maxLines: 100,
          stage: vi.fn(),
        };
        expect(await host.status([id], 0, stale)).toMatchObject([{ status: 'refused' }]);
        expect(await host.status(undefined, 0, stale)).toMatchObject([{ status: 'refused' }]);
        expect(stale.stage).not.toHaveBeenCalled();
        if (deliverable === 'additional') {
          expect(host.deliveryRevision(prior)).toBe(1);
          expect(prior.worker.task).toBe('Check queue');
        }
        const report = { action: 'report', id, reportRevision: 1, assignmentRevision: 2 };
        const preview = await toolRead(
          port.delegates,
          'delegation_control',
          report,
          'owner-session',
          { maxBytes: 110, maxLines: 10 },
        );
        expect(preview.truncated).toBe(true);
        expect(reads).not.toHaveBeenCalled();
        expect(host.isDeliveryPending(prior)).toBe(true);
        expect((await tool('delegation_control', report)).part.result).toMatchObject({
          status: 'ok',
          result: 'found 3 issues',
        });
        await tool('delegation_control', report);
        expect(reads.mock.calls).toEqual([
          [{ recipientSessionId: 'owner-session', workerId: id, revision: 1 }],
        ]);
        if (deliverable === 'additional') expect(host.isDeliveryPending(prior)).toBe(false);
        expect(host.deliveryRevision(current)).toBe(2);
        expect(host.isDeliveryPending(current)).toBe(true);
        expect(host.resultWasRead(id)).toBe(false);
      } finally {
        await host.close();
      }
    },
  );

  it('preserves the prior report for explicit collection when the next task fails', async () => {
    const { host, port, outcomes, children } = rig({ hangSecondTurnOnly: true });
    try {
      const launch = await host.delegateTask({ name: 'Reader', task: 'Check queue' });
      if (launch.status !== 'accepted') throw new Error('Launch failed');
      const id = launch.worker.id;
      await host.status([id], 1000);
      await host.control({ action: 'send', message: 'Check patch', id, assignmentRevision: 1 });
      expect(host.operator.history?.(id)).toMatchObject([
        { revision: 1, delivery: 'Paused during follow-up' },
      ]);
      children[0]?.release('second turn failed');
      const [failed] = await host.status([id], 1000);
      expect(failed).toMatchObject({
        status: 'ok',
        worker: { status: 'failed', resultAvailable: false },
      });
      expect(failed).not.toHaveProperty('result');
      expect(host.operator.history?.(id)).toMatchObject([
        { revision: 1, delivery: 'Earlier report · Read explicitly' },
      ]);
      expect(outcomes).toHaveLength(2);
      const { part } = await toolRead(port.delegates, 'delegation_control', {
        id,
        action: 'report',
        reportRevision: 1,
      });
      expect(part.result).toMatchObject({
        result: 'found 3 issues',
        worker: { status: 'completed' },
      });
    } finally {
      await host.close();
    }
  });

  it.each(['delegation_status', 'delegation_control'])(
    'acknowledges only the complete, current %s response',
    async (name) => {
      const { host, port, reads, outcomes } = rig();
      try {
        const launch = await host.delegateTask({ name: 'first', task: 'review' });
        if (launch.status !== 'accepted') throw new Error('launch failed');
        const id = launch.worker.id;
        const args = name === 'delegation_status' ? { ids: [id, id] } : { action: 'stop', id };
        await port.delegates.delegationStatus([id], 1000);
        const first = outcomes[0];
        if (!first) throw new Error('missing settlement');
        expect(host.operator.result(id)).toMatchObject({ result: 'found 3 issues' });
        expect(host.isDeliveryPending(first)).toBe(true);
        const preview = await toolRead(port.delegates, name, args, 'owner-session', {
          maxBytes: 100,
          maxLines: 100,
        });
        expect(preview.truncated).toBe(true);
        expect(host.isDeliveryPending(first)).toBe(true);
        const wrongParent = await toolRead(port.delegates, name, args, 'different-session');
        expect(wrongParent.part.result).toMatchObject(
          name === 'delegation_status' ? [{ status: 'refused' }] : { status: 'refused' },
        );
        await toolRead(port.delegates, name, args, 'owner-session', undefined, () => {
          port.bind(undefined);
          port.bind(host);
          return Promise.resolve();
        });
        expect(host.isDeliveryPending(first)).toBe(true);
        await toolRead(port.delegates, name, args, 'owner-session', undefined, async () => {
          await port.delegates.delegationControl({ action: 'send', id, message: 'again' });
          await port.delegates.delegationStatus([id], 1000);
        });
        expect(reads).not.toHaveBeenCalled();
        const second = outcomes[1];
        if (!second) throw new Error('missing follow-up settlement');
        expect(host.isDeliveryPending(second)).toBe(true);
        expect(host.operator.worker(id)?.toolRead).toBeUndefined();
        await toolRead(port.delegates, name, args);
        await toolRead(port.delegates, name, args);
        expect(reads.mock.calls).toEqual([
          [{ recipientSessionId: 'owner-session', workerId: id, revision: 2 }],
        ]);
        expect(host.operator.worker(id)?.toolRead).toBe(true);
        expect(host.isDeliveryPending(second)).toBe(false);
        await port.delegates.delegationControl({ action: 'send', id, message: 'third' });
        expect(host.operator.worker(id)?.toolRead).toBeUndefined();
      } finally {
        await host.close();
      }
    },
  );

  it('leaves every report pending when a large batch loses its middle row', async () => {
    const { host, port, reads, children, outcomes } = rig({ hang: true });
    try {
      for (const token of ['π'.repeat(20_000), 'middle observation', 'b'.repeat(20_000)]) {
        const launch = await host.delegateTask({ name: 'same', task: 'review' });
        if (launch.status !== 'accepted') throw new Error('launch refused');
        const child = children.at(-1);
        if (!child) throw new Error('missing child');
        child.emit({
          ...base('agent:token', child.sessionId),
          nodeId: 'worker',
          model: 'claude-test',
          token,
        });
        child.release();
      }
      const batch = await toolRead(port.delegates, 'delegation_status', { wait_ms: 1000 });
      expect(batch.truncated).toBe(true);
      expect(batch.part.result).not.toContain('middle observation');
      expect(outcomes).toHaveLength(3);
      expect(outcomes.every((item) => host.isDeliveryPending(item))).toBe(true);
      expect(reads).not.toHaveBeenCalled();
    } finally {
      await host.close();
    }
  });

  it.each([true, false])(
    'yields the same observation to both question relays (already pending %s)',
    async (preexisting) => {
      let now = 1000;
      const { host, built, children, reads } = rig({
        hang: true,
        onQuestion: () => {},
        now: () => now,
        maxActive: 3,
      });
      try {
        const targets = [];
        for (const name of ['first', 'second', 'third']) {
          const launch = await host.delegateTask({ name, task: 'review' });
          if (launch.status !== 'accepted') throw new Error('no launch');
          targets.push({ id: launch.worker.id });
        }
        const [first, second, third] = targets;
        const ask1 = built[0]?.options.askUser;
        const ask2 = built[1]?.options.askUser;
        if (!ask1 || !ask2 || !first || !second || !third)
          throw new Error('missing question relay');
        const request: AskUserRequest = {
          questions: [
            {
              header: 'Path',
              question: 'Which way?',
              multiSelect: false,
              options: [
                { label: 'Left', description: 'Try left.' },
                { label: 'Right', description: 'Try right.' },
              ],
            },
          ],
        };

        const ask = () => [ask1(request), ask2(request)];
        const pending = preexisting ? ask() : undefined;
        const wait = host.waitFor(targets, 10000);
        if (!wait) throw new Error('no wait');
        const part = wait.untilYield();
        const answers = pending ?? ask();
        expect(await part).toBe('question');
        expect(wait.read().members.map((m) => m.state)).toEqual([
          'question',
          'question',
          'running',
        ]);
        expect(host.operator.wait?.current()).toMatchObject({ questions: 2, deadline: 11000 });
        children[2]?.release();
        await host.status([third.id], 500);
        now = 9000;
        const answer = (id: string, questionRevision: number) =>
          host.control({ action: 'answer', id, questionRevision, message: 'left' });
        expect((await answer(second.id, 2)).status).toBe('refused');
        expect((await answer(first.id, 1)).status).toBe('ok');
        expect(await wait.untilYield()).toBe('question');
        expect((await answer(second.id, 1)).status).toBe('ok');
        await Promise.all(answers);
        expect(host.operator.wait?.current()?.deadline).toBe(11000);
        children[0]?.release();
        await host.status([first.id], 500);
        now = 11001;
        expect(await wait.untilYield()).toBe('timeout');
        expect(wait.read().members.map((m) => m.state)).toEqual(['ready', 'timeout', 'ready']);
        expect(wait.read().complete).toBe(false);
        expect(host.result(second.id)).toMatchObject({ worker: { status: 'running' } });
        children[1]?.release();
        await host.status([second.id], 500);
        expect(wait.read().members[1]?.state).toBe('timeout');
        expect(reads).not.toHaveBeenCalled();
      } finally {
        await host.close();
      }
    },
  );
  it('leaves a dependency observation without consuming, retrying or stopping its workers', async () => {
    let now = 100;
    const { host, reads, children, outcomes } = rig({ hang: true, maxActive: 4, now: () => now });
    try {
      const targets = [];
      for (const name of ['first', 'second', 'third', 'fourth']) {
        const launch = await host.delegateTask({ name, task: 'review' });
        if (launch.status !== 'accepted') throw new Error('no launch');
        targets.push({ id: launch.worker.id });
      }
      const [first, second, third, fourth] = targets;
      if (!first || !second || !third || !fourth) throw new Error('missing workers');
      expect(
        host.waitFor(
          Array.from({ length: 257 }, () => first),
          100,
        ),
      ).toBeUndefined();
      expect(host.waitFor([first], 30001)).toBeUndefined();
      const abort = new AbortController();
      const left = host.waitFor(targets, 2500, abort.signal);
      const ending = left?.untilYield();
      abort.abort();
      expect(await ending).toBe('left');
      expect(left?.read()).toEqual({ members: [], complete: false });
      const watch = host.waitFor([third, { id: 'gone' }, first, second, third, fourth], 3000);
      if (!watch || !left) throw new Error('unavailable');
      expect(host.operator.wait?.leave(left.token)).toBe(false);
      expect(host.waitFor(targets, 50)).toBeUndefined();
      const joined = watch.untilYield();
      children[0]?.release();
      children[1]?.release('failed');
      host.stop(fourth.id);
      await host.status([first.id, second.id], 500);
      expect(host.operator.wait?.current()?.pending).toBe(1);
      children[2]?.release();
      expect(await joined).toBe('settled');
      expect(watch.read().members.map((m) => m.state)).toEqual([
        'ready',
        'missing',
        'ready',
        'failed',
        'stopped',
      ]);
      expect(watch.read().complete).toBe(false);
      const valid = host.waitFor([third, first], 3000);
      expect(valid?.read().complete).toBe(true);
      expect(reads).not.toHaveBeenCalled();
      const delivered = outcomes.find((row) => row.worker.id === first.id);
      if (!delivered) throw new Error('missing outcome');
      host.recordDelivery(delivered, { state: 'sent', frame: 'saved', response: 'finished' });
      expect(valid?.read().members[1]).toMatchObject({ state: 'ready', result: 'found 3 issues' });
      now += 300001;
      expect(valid?.read().members[1]?.state).toBe('expired');
      expect(valid?.read().complete).toBe(false);
      expect(host.resultWasRead(first.id)).toBe(false);
    } finally {
      await host.close();
    }
  });
  it('rejects changed assignments during a wait and observes closure without touching a result', async () => {
    const { host, children } = rig({ hang: true });
    try {
      const a = await host.delegateTask({ name: 'one', task: 'review' });
      const b = await host.delegateTask({ name: 'two', task: 'review' });
      if (a.status !== 'accepted' || b.status !== 'accepted') throw new Error('no launch');
      const id = a.worker.id;
      const wait = host.waitFor([{ id }, { id: b.worker.id }], 5000);
      children[0]?.release();
      await host.status([id], 500);
      await host.control({ action: 'send', id, message: 'another' });
      expect(wait?.read().members[0]?.state).toBe('changed');
      const end = wait?.untilYield();
      await host.close();
      expect(await end).toBe('left');
      expect(wait?.read().members).toEqual([]);
    } finally {
      await host.close();
    }
  });
  it('joins distinct selected assignments in request order and consumes only complete replies', async () => {
    const { host, port, reads, children } = rig({ hang: true, maxActive: 6 });
    try {
      const start = async (name: string) => {
        const launch = await host.delegateTask({ name, task: 'check queue' });
        if (launch.status !== 'accepted') throw new Error('launch failed');
        return launch.worker.id;
      };
      const fast = await start('fast');
      const failed = await start('partial');
      const stopped = await start('stopped');
      const slow = await start('slow');
      const unrelated = await start('separate');
      const selected = vi.spyOn(port.delegates, 'delegationStatus');
      const settled = vi.fn();
      const waiting = toolRead(port.delegates, 'delegation_status', {
        ids: [slow, 'missing', failed, stopped, fast, slow, 'missing'],
        wait_ms: 3000,
      }).then((response) => {
        settled();
        return response;
      });
      await vi.waitFor(() => expect(selected).toHaveBeenCalledOnce());
      children[0]?.release();
      children[1]?.emit({
        ...base('agent:token', 'child-2'),
        nodeId: 'worker',
        model: 'claude-test',
        token: 'partial observation',
      });
      children[1]?.release('failed');
      await host.control({ action: 'stop', id: stopped });
      await host.status([fast, failed, stopped], 1000);
      expect(settled).not.toHaveBeenCalled();
      expect(reads).not.toHaveBeenCalled();
      children[3]?.release();
      expect((await waiting).part.result).toMatchObject([
        { worker: { id: slow, status: 'completed' }, result: 'found 3 issues' },
        { status: 'refused' },
        { worker: { id: failed, status: 'failed' }, result: 'partial observation' },
        { worker: { id: stopped, status: 'stopped', resultAvailable: false } },
        { worker: { id: fast, status: 'completed' }, result: 'found 3 issues' },
      ]);
      expect(reads.mock.calls.map(([item]) => item.workerId)).toEqual([slow, fast]);
      expect(host.result(unrelated)).toMatchObject({ worker: { status: 'running' } });
    } finally {
      await host.close();
    }
  });

  it('does not retarget a waiting batch when an earlier assignment changes', async () => {
    const { host, port, children, reads } = rig({ hang: true });
    try {
      const launch = await host.delegateTask({ name: 'first', task: 'review' });
      const other = await host.delegateTask({ name: 'second', task: 'hold' });
      if (launch.status !== 'accepted' || other.status !== 'accepted')
        throw new Error('launch failed');
      const id = launch.worker.id;
      children[0]?.release();
      await host.status([id], 1000);
      const selected = vi.spyOn(port.delegates, 'delegationStatus');
      const waiting = toolRead(port.delegates, 'delegation_status', { wait_ms: 3000 });
      await vi.waitFor(() => expect(selected).toHaveBeenCalledOnce());
      await host.control({ action: 'send', id, message: 'another' });
      children[0]?.release();
      children[1]?.release();
      expect((await waiting).part.result).toMatchObject([{ status: 'refused' }, { status: 'ok' }]);
      expect(reads.mock.calls).toEqual([
        [{ recipientSessionId: 'owner-session', workerId: other.worker.id, revision: 1 }],
      ]);
      expect(host.resultWasRead(id)).toBe(false);
    } finally {
      await host.close();
    }
  });

  it.each(['partial', 'capture', 'lines', 'redacted'])(
    'keeps a %s report unconsumed',
    async (kind) => {
      const { host, port, children, reads, outcomes } = rig({ hang: true });
      try {
        const launch = await host.delegateTask({ name: 'first', task: 'review' });
        if (launch.status !== 'accepted') throw new Error('launch failed');
        const token =
          kind === 'capture'
            ? 'x'.repeat(DELEGATION_RESULT_MAX_CHARS + 1)
            : kind === 'lines'
              ? 'first\nsecond\nthird\n'
              : kind === 'redacted'
                ? 'sk-ant-unique' + '0'.repeat(40) + ' '
                : 'partial answer';
        children[0]?.emit({
          ...base('agent:token', 'child-1'),
          nodeId: 'worker',
          model: 'claude-test',
          token,
        });
        children[0]?.release(kind === 'partial' ? 'failed' : undefined);
        const response = await toolRead(
          port.delegates,
          'delegation_status',
          { wait_ms: 1000 },
          'owner-session',
          { maxBytes: 50000, maxLines: 2 },
        );
        expect(response.truncated).toBe(false);
        if (kind !== 'partial') expect(response.part.result).toMatchObject([{ truncated: true }]);
        if (kind === 'lines')
          expect(response.part.result).toMatchObject([{ result: 'first\nsecond' }]);
        if (kind === 'redacted')
          expect(JSON.stringify(response.part.result)).not.toContain('sk-ant-unique');
        expect(reads).not.toHaveBeenCalled();
        const outcome = outcomes[0];
        if (!outcome) throw new Error('missing settlement');
        expect(host.isDeliveryPending(outcome)).toBe(true);
      } finally {
        await host.close();
      }
    },
  );
});

it('preserves the leaf report when forgetting every level of an idle tree', async () => {
  const observe = vi.fn<NonNullable<DelegationHostOptions['onNested']>>(() => true);
  const { host, built, children, port } = rig({ hang: true, maxDepth: 3, onNested: observe });
  try {
    const lead = await host.delegateTask({ name: 'Lead', task: 'Lead task' });
    const nested = built[0]?.options.delegation;
    if (lead.status !== 'accepted' || !nested) throw new Error('no lead');
    const child = await nested.delegateTask({ name: 'Middle', task: 'Middle task' });
    const deeper = built[1]?.options.delegation;
    if (child.status !== 'accepted' || !deeper) throw new Error('no child');
    const leaf = await deeper.delegateTask({ name: 'Leaf', task: 'Leaf task' });
    if (leaf.status !== 'accepted') throw new Error('no leaf');
    children[2]?.release();
    expect(observe).toHaveBeenCalledWith({
      status: 'started',
      parent: 'Lead / Middle',
      name: 'Leaf',
    });
    await deeper.delegationStatus([leaf.worker.id], 1000);
    for (const index of [1, 0]) {
      children[index]?.release();
      await vi.waitFor(() => expect(children[index]?.sent).toHaveLength(2));
      children[index]?.release();
    }
    await host.status([lead.worker.id], 1000);
    await toolRead(port.delegates, 'delegation_status', { ids: [lead.worker.id] });
    const scope = host.operator.previewForget?.(lead.worker.id);
    if (!scope) throw new Error('no scope');
    expect(scope.scope).toHaveLength(3);
    expect(host.operator.confirmForget?.(scope)).toBe(true);
    expect(host.operator.history?.(leaf.worker.id)).toMatchObject([
      { revision: 1, result: 'found 3 issues' },
    ]);
  } finally {
    await host.close();
  }
});
it('ends a paused return at explicit stop without waiting for expiry', async () => {
  const { host, children } = rig({ hang: true });
  try {
    const launch = await host.delegateTask({ name: 'Read', task: 'first' });
    if (launch.status !== 'accepted') throw new Error('no launch');
    const { id } = launch.worker;
    children[0]?.release();
    await host.status([id], 1000);
    await host.control({ action: 'send', id, message: 'second' });
    expect(host.stop(id)).toBe(true);
    expect(host.operator.history?.(id)).toMatchObject([
      { revision: 1, delivery: 'Earlier report · Read explicitly' },
    ]);
  } finally {
    await host.close();
  }
});

it('pins a review across idle eviction and releases it exactly once', async () => {
  const { host, outcomes } = rig();
  let release: (() => void) | undefined;
  try {
    for (let n = 0; n < 18; n++) {
      const launch = await host.delegateTask({ name: 'Reviewer', task: 'Review ' + String(n) });
      if (launch.status !== 'accepted') throw new Error(launch.reason);
      const id = launch.worker.id;
      await host.status([id], 1000);
      const outcome = outcomes[n];
      if (!outcome) throw new Error('Missing delivery');
      host.recordDelivery(outcome, { state: 'dropped' });
      if (n === 0) release = host.operator.holdReview?.(id, 1);
    }
    const id = outcomes[0]?.worker.id;
    const old = outcomes[1]?.worker.id;
    if (!id || !old || !release) throw new Error('Review unavailable');
    expect(host.operator.contextStatus?.(id)).toBe('idle');
    expect(host.operator.contextStatus?.(old)).toBe('released');
    expect(host.operator.previewForget?.(id)).toBeUndefined();
    release();
    release();
    expect(host.operator.previewForget?.(id)).toMatchObject({ id });
  } finally {
    await host.close();
  }
});

it('retains a completed child report when its lead stops', async () => {
  const { host, built } = rig({ hangFirstOnly: true, maxDepth: 2 });
  try {
    const lead = await host.delegateTask({ name: 'Lead', task: 'Coordinate' });
    const nested = built[0]?.options.delegation;
    if (lead.status !== 'accepted' || !nested) throw new Error('No lead');
    const child = await nested.delegateTask({ name: 'Reviewer', task: 'Review' });
    if (child.status !== 'accepted') throw new Error('No child');
    await nested.delegationStatus([child.worker.id], 1000);
    expect(host.stop(lead.worker.id)).toBe(true);
    await vi.waitFor(() =>
      expect(host.operator.history?.(child.worker.id)).toMatchObject([
        { revision: 1, result: 'found 3 issues' },
      ]),
    );
  } finally {
    await host.close();
  }
});

it('rechecks all model facts behind a brief at the worker request and result boundaries', async () => {
  const { WorkerChoices } = await import('./worker-choices.js');
  const choices = new WorkerChoices({
    catalog: {
      load: () => ({
        refreshedAt: undefined,
        entries: ['first', 'second'].map((modelId) => ({
          modelId,
          provider: 'anthropic',
          displayName: modelId,
          available: true,
          priceKnown: false,
          pricingSource: 'none' as const,
          deprecated: false,
        })),
      }),
      captureConnection: () => () => true,
    },
    parent: { provider: 'anthropic', model: 'claude-test' },
    review: (review) => {
      review.decision([0, 1], 'chat');
      return Promise.resolve(true);
    },
    capped: () => false,
    mode: () => 'ask',
    current: () => true,
    parentCurrent: () => true,
  });
  const { host, children, outcomes } = rig({ choices });
  try {
    const evidence = new LiveEvidence(
      { model: 'claude-test', provider: 'anthropic' },
      () => true,
      () => {},
    );
    host.bindEvidence(evidence);
    const reply = await choices.browse({ purpose: 'worker', tools: false, review: true }, 1, {});
    if (!('models' in reply) || !reply.models[1]) throw new Error('No choice');
    evidence.protect(
      reply.models.map((model) => ({
        source: 'model-discovery' as const,
        id: model.choice,
        revision: 1,
      })),
    );
    const launch = await host.delegateTask({
      name: 'Reviewer',
      task: 'Compare',
      choice: { key: reply.models[1].choice },
    });
    if (launch.status !== 'accepted') throw new Error(launch.reason);
    await host.status([launch.worker.id], 1000);
    const outcome = outcomes[0];
    if (!outcome) throw new Error('No outcome');
    const current = () => children[0]?.liveEvidence.boundRequest('turn', 'second', 'anthropic');
    expect(current()).toBe(true);
    expect(host.isDeliveryPending(outcome)).toBe(true);
    choices.actions.inspect()[0]?.withdraw();
    expect(current()).toBe(false);
    expect(host.isDeliveryPending(outcome)).toBe(false);
    expect(host.operator.shareRefusal?.(launch.worker.id)).toBeDefined();
  } finally {
    await host.close();
    choices.close();
  }
});
it('excludes nested launch and relay on a catalog lead with multiple routes', async () => {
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
        'tools: [read_file, delegate_task, ask_user, delegation_status]',
        'fallback_chain: [{provider: openai, model: gpt-5.4, max_attempts: 1}]',
        '',
      ].join('\n'),
    );
    const { host, built } = rig({ projectConfigDir, cwd: root, maxDepth: 2, onQuestion: () => {} });
    const launch = await host.invokeCatalog('reviewer', { task: 'Review the diff' });
    expect(launch.status).toBe('accepted');
    expect(built[0]?.agent.tools).toEqual(['read_file']);
    expect(built[0]?.options.delegation).toBeUndefined();
    expect(built[0]?.options.askUser).toBeUndefined();
    expect(built[0]?.agent.model).toBe('claude-test');
    await host.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.each([false, true])(
  'resolves a queued replacement before an additional deliverable (usable %s)',
  async (usable) => {
    const { host, children } = rig({ hang: true });
    try {
      const launch = await host.delegateTask({ name: 'Reviewer', task: 'First' });
      if (launch.status !== 'accepted') throw new Error(launch.reason);
      const id = launch.worker.id;
      const child = children[0];
      if (!child) throw new Error('No child');
      expect((await host.control({ id, action: 'send', message: 'Replace' })).status).toBe('ok');
      expect(
        (
          await host.control({
            id,
            action: 'send',
            message: 'Additional',
            deliverable: 'additional',
          })
        ).status,
      ).toBe('ok');
      child.release();
      await vi.waitFor(() => expect(child.sent).toHaveLength(2));
      child.reply = usable ? 'Second report' : '';
      child.release();
      if (usable) {
        await vi.waitFor(() => expect(child.sent).toHaveLength(3));
        child.reply = 'Third report';
        child.release('failed');
      } else {
        await vi.waitFor(() => expect(host.list()[0]?.status).toBe('failed'));
        expect(child.sent).toHaveLength(2);
      }
      await host.status([id], 1000);
      expect(host.operator.history?.(id)[0]?.delivery).toBe(
        usable ? 'Superseded' : 'Earlier report · Read explicitly',
      );
    } finally {
      await host.close();
    }
  },
);

it('bounds released inspection details in a single chat without evicting a reviewed report', async () => {
  const { host, outcomes } = rig();
  let release: (() => void) | undefined;
  try {
    for (let n = 0; n < 66; n++) {
      const start = await host.delegateTask({ name: 'Reader', task: 'Check ' + String(n) });
      if (start.status !== 'accepted') throw new Error(start.reason);
      const id = start.worker.id;
      await host.status([id], 1000);
      const outcome = outcomes[n];
      if (!outcome) throw new Error('Missing report');
      host.recordDelivery(outcome, { state: 'dropped' });
      const preview = host.operator.previewForget?.(id);
      if (!preview) throw new Error('Expected a disposable conversation');
      expect(host.operator.confirmForget?.(preview)).toBe(true);
      if (n === 0) release = host.operator.holdReview?.(id, 1);
    }
    const first = outcomes[0]?.worker.id;
    const old = outcomes[1]?.worker.id;
    if (!first || !old || !release) throw new Error('Missing history');
    expect(host.list()).toHaveLength(64);
    expect(host.result(first)).toMatchObject({ result: 'found 3 issues' });
    expect(host.operator.worker(old)?.resultAvailable).toBe(false);
    expect(host.transcript(old)).toEqual([]);
    expect(host.operator.inspect(old)).toBeUndefined();
    release();
  } finally {
    await host.close();
  }
});

it('withholds a handoff derivative on source withdrawal, including a later request', async () => {
  const { WorkerChoices } = await import('./worker-choices.js');
  const choices = new WorkerChoices({
    catalog: {
      load: () => ({
        entries: [
          {
            provider: 'anthropic',
            modelId: 'other',
            displayName: 'Other',
            available: true,
            priceKnown: false,
            pricingSource: 'none',
            deprecated: false,
          },
        ],
        refreshedAt: undefined,
      }),
      captureConnection: () => () => true,
    },
    parent: { provider: 'anthropic', model: 'claude-test' },
    review: (r) => {
      r.decision([0], 'chat');
      return Promise.resolve(true);
    },
    capped: () => false,
    mode: () => 'ask',
    current: () => true,
    parentCurrent: () => true,
  });
  const { host, children, outcomes } = rig({ choices });
  try {
    const reply = await choices.browse({ purpose: 'worker', tools: false, review: true }, 1, {});
    if (!('models' in reply) || !reply.models[0]) throw new Error('Missing permission');
    const first = await host.delegateTask({
      name: 'Source',
      task: 'Inspect',
      choice: { key: reply.models[0].choice },
    });
    if (first.status !== 'accepted') throw new Error(first.reason);
    const id = first.worker.id;
    await host.status([id], 1000);
    const next = await host.delegates.freshTask?.({
      intent: 'handoff',
      id,
      revision: 1,
      instruction: 'Check findings',
      handoff: 'found 3 issues',
      current: () => true,
    });
    if (next?.status !== 'accepted') throw new Error('Expected a handoff');
    await host.status([next.worker.id], 1000);
    const report = outcomes[1];
    if (!report) throw new Error('No return');
    expect(host.isDeliveryPending(report)).toBe(true);
    choices.actions.inspect()[0]?.withdraw();
    expect(children[1]?.liveEvidence.boundRequest('turn', 'claude-test', 'anthropic')).toBe(false);
    expect(host.isDeliveryPending(report)).toBe(false);
    expect(
      (await host.control({ id: next.worker.id, action: 'send', message: 'Again' })).status,
    ).toBe('refused');
  } finally {
    await host.close();
    choices.close();
  }
});

async function taskChoices(
  modelId = 'other',
  pinned?: 'low' | 'off',
  scope: 'task' | 'chat' = 'task',
  current = () => true,
) {
  const { WorkerChoices } = await import('./worker-choices.js');
  const choices = new WorkerChoices({
    catalog: {
      load: () => ({
        entries: [
          {
            provider: 'anthropic',
            modelId,
            effortTiers: ['off', 'low', 'high'],
            displayName: 'Other',
            available: true,
            priceKnown: false,
            pricingSource: 'none',
            deprecated: false,
          },
        ],
        refreshedAt: undefined,
      }),
      captureConnection: () => current,
    },
    parent: { provider: 'anthropic', model: 'claude-test' },
    review: (r) => {
      r.decision([0], scope, pinned);
      return Promise.resolve(true);
    },
    capped: () => false,
    mode: () => 'ask',
    current: () => true,
    parentCurrent: () => true,
  });

  return choices;
}
it('withholds an expired task child from the still-running lead on every read path', async () => {
  let now = 1000;
  const choices = await taskChoices();
  const { host, built, children } = rig({
    choices,
    hangFirstOnly: true,
    maxDepth: 2,
    onQuestion: () => {},
    now: () => now,
  });
  try {
    const turn = {};
    const end = choices.beginTurn(turn);
    const reply = await choices.browse({ purpose: 'worker', tools: true, review: true }, 1, turn);
    if (!('models' in reply) || !reply.models[0]) throw new Error('Missing selection');
    const lead = await host.delegateTask({
      name: 'Lead',
      task: 'Inspect',
      choice: { key: reply.models[0].choice },
    });
    const nested = built[0]?.options.delegation;
    if (lead.status !== 'accepted' || !nested) throw new Error('Missing lead');
    end();
    const child = await nested.delegateTask({ name: 'Child', task: 'Read' });
    if (child.status !== 'accepted') throw new Error(child.reason);
    const id = child.worker.id;
    await nested.delegationStatus([id], 1000);
    now += 310000;
    const requests = [
      await toolRead(nested, 'delegation_status', { ids: [id] }, 'child-1'),
      await toolRead(
        nested,
        'delegation_control',
        { action: 'report', id, reportRevision: 1 },
        'child-1',
      ),
    ];
    expect(JSON.stringify(requests.map((result) => result.part))).not.toContain('found 3 issues');
    const owner = children[0]?.liveEvidence;
    if (!owner) throw new Error('Missing owner');
    expect(
      owner.grants.allows(owner.grants.issue([{ source: 'worker-tool', revision: 1, id }]), 'turn'),
    ).toBe(false);
  } finally {
    await host.close();
    choices.close();
  }
});

it.each(['skip', 'answer', 'timeout'])(
  'ends task question access on %s while the original worker remains active',
  async (disposition) => {
    const choices = await taskChoices();
    const relays: import('./host.js').DelegatedQuestion[] = [];
    const { host, built } = rig({
      choices,
      hang: true,
      onQuestion: (q) => relays.push(q),
      questionTimeoutMs: disposition === 'timeout' ? 20 : 10000,
    });
    try {
      const evidence = new LiveEvidence(
        { model: 'claude-test', provider: 'anthropic' },
        () => true,
        () => {},
      );
      host.bindEvidence(evidence);
      const turn = {};
      const end = choices.beginTurn(turn);
      const offer = await choices.browse({ purpose: 'worker', tools: true, review: true }, 1, turn);
      if (!('models' in offer) || !offer.models[0]) throw new Error('Expected choice');
      const worker = await host.delegateTask({
        name: 'Asker',
        task: 'Ask',
        choice: { key: offer.models[0].choice },
        tools: ['ask_user'],
      });
      const ask = built[0]?.options.askUser;
      if (worker.status !== 'accepted' || !ask) throw new Error('Expected worker');
      end();
      const request: AskUserRequest = {
        questions: [
          {
            header: 'Path',
            question: 'Where?',
            multiSelect: false,
            options: [
              { label: 'Left', description: 'Try left.' },
              { label: 'Right', description: 'Try right.' },
            ],
          },
        ],
      };

      const question = ask(request);
      const id = worker.worker.id;
      const permission = evidence.grants.issue([{ id, revision: 1, source: 'worker-question' }]);
      const delivery = host.trackDeliveries([...relays]);
      const read = await toolRead(host.delegates, 'delegation_status', { ids: [id] });
      const status = evidence.grants.issue(read.contributions);
      expect(evidence.grants.allows(status, 'turn')).toBe(true);
      expect(evidence.grants.allows(permission, 'turn')).toBe(true);
      if (disposition === 'skip')
        host.delegates.questionOwner?.(request, 'owner-session')?.skip?.();
      if (disposition === 'answer')
        await host.control({ action: 'answer', id, questionRevision: 1, message: 'Left' });
      await question;
      expect(evidence.grants.allows(permission, 'turn')).toBe(disposition !== 'timeout');
      delivery.end();
      expect(evidence.grants.allows(status, 'turn')).toBe(false);
      expect(host.operator.worker(id)?.status).toBe('running');
      expect(evidence.grants.allows(permission, 'turn')).toBe(false);
    } finally {
      await host.close();
      choices.close();
    }
  },
);

async function largeChoices(onLoad: () => void) {
  const { WorkerChoices } = await import('./worker-choices.js');

  const choices = new WorkerChoices({
    catalog: {
      load: () => {
        onLoad();
        return {
          refreshedAt: undefined,
          entries: [
            'first',
            'second',
            ...Array.from({ length: 798 }, (_, i) => 'unused' + String(i)),
          ].map((modelId) => ({
            modelId,
            provider: 'anthropic',
            displayName: modelId,
            available: true,
            priceKnown: false,
            pricingSource: 'none' as const,
            deprecated: false,
          })),
        };
      },
      captureConnection: () => () => true,
    },
    parent: { provider: 'anthropic', model: 'claude-test' },
    review: (review) => {
      review.decision([0, 1], 'chat');
      return Promise.resolve(true);
    },
    capped: () => false,
    mode: () => 'ask',
    current: () => true,
    parentCurrent: () => true,
  });
  return choices;
}
it('validates eight automatic results in one synchronous catalog snapshot per use', async () => {
  let loads = 0;
  const choices = await largeChoices(() => {
    loads++;
  });

  const { host, outcomes } = rig({ choices });
  try {
    const evidence = new LiveEvidence(
      { model: 'claude-test', provider: 'anthropic' },
      () => true,
      () => {},
    );
    host.bindEvidence(evidence);
    const reply = await choices.browse({ purpose: 'worker', tools: false, review: true }, 1, {});
    if (!('models' in reply) || !reply.models[1]) throw new Error('No choice');
    evidence.protect(
      reply.models.map((m) => ({ id: m.choice, source: 'model-discovery' as const, revision: 1 })),
    );
    for (let i = 0; i < 8; i++) {
      const launch = await host.delegateTask({
        name: 'Reviewer',
        task: 'Review',
        tools: [],
        choice: { key: reply.models[1].choice },
      });
      expect(launch.status).toBe('accepted');
    }
    await host.status(undefined, 1000);
    const inbox = new WorkerInbox(
      (item, check) => host.isDeliveryPending(item, check),
      () => {
        throw new Error('No drop expected');
      },
    );
    for (const item of outcomes) inbox.enqueue(item);
    loads = 0;
    const batch = inbox.take();
    expect(batch.frames).toHaveLength(8);
    expect(loads).toBe(1);
    const delivery = host.trackDeliveries(outcomes);
    evidence.bindRevision(delivery.current);
    loads = 0;
    const staged = evidence.automatic(batch.frames, (source, check) =>
      host.deliveryRevision(source, check),
    );
    expect(loads).toBe(1);
    const scope = staged.frames[0]?.scope;
    if (!scope) throw new Error('No scope');
    const allows = () => evidence.allows(scope, 'turn', 'claude-test', 'anthropic');
    loads = 0;
    expect(allows()).toBe(true);
    expect(loads).toBe(1);
    delivery.end();
    evidence.bindRevision(undefined);
    loads = 0;
    expect(allows()).toBe(true);
    expect(loads).toBe(1);
    choices.actions.inspect()[0]?.withdraw();
    expect(allows()).toBe(false);
  } finally {
    await host.close();
    choices.close();
  }
});
it('shares one catalog read across 16 active workers and stops dependent work and questions on withdrawal', async () => {
  let loads = 0;
  const choices = await largeChoices(() => {
    loads++;
  });

  const { host, children, built } = rig({
    choices,
    parentReasoningEffort: () => 'off',
    hang: true,
    maxActive: 16,
    onQuestion: () => {},
  });
  try {
    const evidence = new LiveEvidence(
      { model: 'claude-test', provider: 'anthropic' },
      () => true,
      () => {},
    );
    host.bindEvidence(evidence);
    const reply = await choices.browse({ purpose: 'worker', tools: false, review: true }, 1, {});
    if (!('models' in reply) || !reply.models[1]) throw new Error('No choice');
    evidence.protect(
      reply.models.map((model) => ({
        source: 'model-discovery' as const,
        id: model.choice,
        revision: 1,
      })),
    );

    const key = reply.models[1].choice;
    for (let i = 0; i < 16; i++) {
      const result = await host.delegateTask({
        name: 'Active',
        task: 'Review',
        tools: ['ask_user'],
        ...(i % 2 ? {} : { choice: { key } }),
      });
      expect(result.status).toBe('accepted');
    }
    const read = { recipientSessionId: 'owner-session', maxLines: 100, stage: () => {} };
    loads = 0;
    await host.lookup('contexts', 1, read);
    expect(loads).toBe(1);
    loads = 0;
    expect(await host.status(undefined, 0, read)).toHaveLength(16);
    expect(loads).toBe(1);
    const ask = built[0]?.options.askUser;
    if (!ask) throw new Error('Missing question path');
    const request: AskUserRequest = {
      questions: [
        {
          header: 'Path',
          question: 'Where?',
          multiSelect: false,
          options: [
            { label: 'Left', description: 'Try left.' },
            { label: 'Right', description: 'Try right.' },
          ],
        },
      ],
    };

    const question = ask(request);
    expect(host.list().some((worker) => worker.question)).toBe(true);
    choices.actions.inspect()[0]?.withdraw();
    await question;
    expect(host.list().filter((row) => row.status === 'stopped')).toHaveLength(16);
    expect(children).toHaveLength(16);
  } finally {
    await host.close();
    choices.close();
  }
});

it.each(['failed', 'stopped'])('gives a terminal continuation reason once %s', async (status) => {
  const { host, children } = rig({ hang: true });
  try {
    const started = await host.delegateTask({ name: 'Example', task: 'Check' });
    if (started.status !== 'accepted') throw Error('No live worker');
    const id = started.worker.id;
    expect(host.operator.continuationRefusal?.(id)).toMatch(/wait/i);
    if (status === 'failed') children[0]?.release('Unable to continue');
    else expect(host.stop(id)).toBe(true);
    await host.status([id], 1000);
    await vi.waitFor(() => expect(host.operator.contextStatus?.(id)).toBe('released'));
    expect(host.operator.continuationRefusal?.(id)).toContain(status);
  } finally {
    await host.close();
  }
});

it.each([false, true].flatMap((withdraw) => [false, true].map((fails) => ({ withdraw, fails }))))(
  'retains a renewed assignment through return (failure $fails, withdrawal $withdraw)',
  async ({ withdraw, fails }) => {
    const choices = await taskChoices();
    const { host, children, outcomes } = rig({ choices, hangSecondTurnOnly: true });
    try {
      const turn = {};
      const end = choices.beginTurn(turn);
      const offer = await choices.browse(
        { purpose: 'worker', tools: false, review: true },
        1,
        turn,
      );
      if (!('models' in offer) || !offer.models[0]) throw new Error('Expected choice');
      const worker = await host.delegateTask({
        name: 'Worker',
        task: 'First',
        choice: { key: offer.models[0].choice },
      });
      if (worker.status !== 'accepted') throw new Error(worker.reason);
      const id = worker.worker.id;
      end();
      await host.status([id], 1000);
      const first = outcomes[0];
      if (!first) throw new Error('No answer');
      host.recordDelivery(first, { state: 'sent' });
      const reviewed = {
        intent: 'continue' as const,
        id,
        revision: 1,
        instruction: 'Second',
        current: () => true,
      };
      const retry = await host.control(
        { id, action: 'send', message: 'Second', assignmentRevision: 1 },
        { reviewed, recipientSessionId: 'owner-session', maxLines: 100, stage: () => {} },
      );
      expect(retry.status).toBe('ok');
      const permission = choices.actions.inspect()[0];
      expect(permission?.title).toContain('Assignment 2');
      expect(choices.active).toBe(true);
      children[0]?.release(fails ? 'second turn failed' : undefined);
      await host.status([id], 1000);
      const returned = outcomes[1];
      if (!returned) throw new Error('Expected second outcome');
      expect(returned.worker.status).toBe(fails ? 'failed' : 'completed');
      expect(host.isDeliveryPending(returned)).toBe(true);
      expect(choices.actions.inspect()).toHaveLength(1);
      if (withdraw) expect(permission?.withdraw()).toBe(true);
      else host.recordDelivery(returned, { state: 'sent' });
      expect(host.isDeliveryPending(returned)).toBe(false);
      expect(choices.actions.inspect()).toHaveLength(0);
      expect(permission?.withdraw()).toBe(false);
    } finally {
      await host.close();
      choices.close();
    }
  },
);

it.each([true, false])(
  'respects new chat effort limits on an inherited worker (implicit %s)',
  async (implicit) => {
    const choices = await taskChoices('claude-test', 'low', 'chat');
    const { host, children } = rig({ choices, parentReasoningEffort: () => 'high', hang: true });
    try {
      const result = await host.delegateTask({
        name: 'A',
        task: 'First',
        ...(implicit ? {} : { choice: { key: 'inherit' } }),
      });
      if (result.status !== 'accepted') throw new Error(result.reason);
      const id = result.worker.id;
      expect((await host.control({ action: 'send', id, message: 'Queue' })).status).toBe('ok');
      await choices.browse({ purpose: 'worker', tools: false, review: true }, 1, {});
      children[0]?.release();
      await host.status([id], 1000);
      expect(children[0]?.sent).toHaveLength(1);
      expect(host.operator.continuationRefusal?.(id)).toMatch(/effort/i);
      expect((await host.control({ action: 'send', id, message: 'Second' })).status).toBe(
        'refused',
      );
      expect(host.result(id)).toMatchObject({ result: 'found 3 issues' });
    } finally {
      await host.close();
      choices.close();
    }
  },
);

it.each(['off', 'high', 'pinned'] as const)(
  'keeps the immediate catalog parent effort on a reviewed route (%s)',
  async (tier) => {
    const choices = await taskChoices('claude-test', tier === 'pinned' ? 'low' : undefined, 'chat');
    const root = mkdtempSync(join(tmpdir(), 'relavium-nested-effort-'));
    const projectConfigDir = join(root, '.relavium');
    const { host, built } = rig({
      choices,
      cwd: root,
      projectConfigDir,
      maxDepth: 3,
      hang: true,
      onQuestion: () => {},
    });
    try {
      mkdirSync(join(projectConfigDir, 'agents'), { recursive: true });
      writeFileSync(
        join(projectConfigDir, 'agents', 'reviewer.agent.yaml'),
        [
          'id: reviewer',
          'name: Reviewer',
          'provider: anthropic',
          'model: claude-test',
          'system_prompt: Review the change.',
          'tools: [delegate_task]',
          'reasoning_effort: ' + JSON.stringify(tier === 'pinned' ? 'high' : tier),
          '',
        ].join('\n'),
      );
      const reply = await choices.browse({ purpose: 'worker', tools: true, review: true }, 1, {});
      if (!('models' in reply) || !reply.models[1]) throw new Error('No selection');
      const lead = await host.delegateTask({
        name: 'Lead',
        task: 'First',
        choice: { key: reply.models[1].choice },
      });
      if (lead.status !== 'accepted') throw new Error(lead.reason);
      const mid = await built[0]?.options.delegation?.invokeAgent('reviewer', { task: 'Middle' });
      if (tier === 'pinned') {
        expect(mid).toMatchObject({ status: 'refused' });
        expect(built).toHaveLength(1);
        return;
      }
      expect(mid?.status).toBe('accepted');
      const leaf = await built[1]?.options.delegation?.delegateTask({
        name: 'Leaf',
        task: 'Third',
      });
      expect(leaf?.status).toBe('accepted');
      expect(built[2]?.agent.reasoning_effort).toBe(tier);
    } finally {
      await host.close();
      choices.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

it.each([true, false])(
  'applies a later root limit to nested inherited work without exposing discovery (implicit %s)',
  async (implicit) => {
    const choices = await taskChoices('claude-test', 'low', 'chat');
    const { host, children, built } = rig({
      choices,
      parentReasoningEffort: () => 'high',
      maxDepth: 3,
      hang: true,
      onQuestion: () => {},
    });
    try {
      const lead = await host.delegateTask({
        name: 'Lead',
        task: 'First',
        ...(implicit ? {} : { choice: { key: 'inherit' } }),
      });
      if (lead.status !== 'accepted') throw new Error(lead.reason);
      const nested = built[0]?.options.delegation;
      if (!nested) throw new Error('No nested delegation');
      const leaf = await nested.delegateTask({ name: 'Leaf', task: 'Review' });
      if (leaf.status !== 'accepted') throw new Error(leaf.reason);
      const id = leaf.worker.id;
      expect(
        (await nested.delegationControl({ action: 'send', id, message: 'Queue' })).status,
      ).toBe('ok');
      await choices.browse({ purpose: 'worker', tools: false, review: true }, 1, {});
      for (const child of children) {
        for (const purpose of ['turn', 'summary'] as const) {
          expect(
            child.liveEvidence.boundRequest(purpose, 'claude-test', 'anthropic', {
              model: 'claude-test',
              reasoningEffort: 'high',
            }),
          ).toBe(false);
        }
      }
      children[1]?.release();
      await nested.delegationStatus([id], 1000);
      expect(children[1]?.sent).toHaveLength(1);
      expect(
        (await nested.delegationControl({ action: 'send', id, message: 'Second' })).status,
      ).toBe('refused');
      expect((await nested.delegateTask({ name: 'Another', task: 'More' })).status).toBe('refused');
      expect(built).toHaveLength(2);
    } finally {
      await host.close();
      choices.close();
    }
  },
);

it.each(
  ['claude-test', 'other'].flatMap((modelId) =>
    ['claude-test', 'other'].flatMap((pin) =>
      [true, false].map((renew) => ({ modelId, renew, pin })),
    ),
  ),
)(
  'checks a new chat effort limit on $pin for a task-scoped lead on $modelId (renew $renew)',
  async ({ modelId, renew, pin }) => {
    const { WorkerChoices } = await import('./worker-choices.js');
    let narrow = false;
    const choices = new WorkerChoices({
      catalog: {
        load: () => ({
          entries: ['claude-test', 'other'].map((modelId) => ({
            provider: 'anthropic',
            modelId,
            effortTiers: ['low', 'high'],
            displayName: 'Model',
            available: true,
            priceKnown: false,
            pricingSource: 'none',
            deprecated: false,
          })),
          refreshedAt: undefined,
        }),
        captureConnection: () => () => true,
      },
      parent: { provider: 'anthropic', model: 'claude-test' },
      review: (review) => {
        if (narrow) review.decision([pin === 'other' ? 1 : 0], 'chat', 'low');
        else review.decision([modelId === 'other' ? 1 : 0], 'task', 'high');
        return Promise.resolve(true);
      },
      capped: () => false,
      mode: () => 'ask',
      current: () => true,
      parentCurrent: () => true,
    });
    const { host, built, outcomes, children } = rig({
      choices,
      hang: !renew,
      maxDepth: 3,
      onQuestion: () => {},
    });
    const turn = {};
    const end = choices.beginTurn(turn);
    try {
      const inquiry = { purpose: 'worker', tools: false, review: true } as const;
      const reply = await choices.browse(inquiry, 1, turn);
      const option =
        'models' in reply ? reply.models.find((row) => row.choice !== 'inherit') : undefined;
      if (!option) throw Error('Missing approved choice');
      const lead = await host.delegateTask({
        name: 'Lead',
        task: 'First',
        choice: { key: option.choice, effort: 'high' },
      });
      const nested = built[0]?.options.delegation;
      if (lead.status !== 'accepted' || !nested) throw Error('Missing lead');
      expect(built[0]?.agent.reasoning_effort).toBe('high');
      const id = lead.worker.id;
      if (renew) {
        await host.status([id], 1000);
        const first = outcomes[0];
        if (!first) throw Error('Missing initial return');
        host.recordDelivery(first, { state: 'sent' });
        expect(host.operator.continuationRefusal?.(id)).toBeUndefined();
      }
      narrow = true;
      await choices.browse(inquiry, 1, turn);
      if (pin === 'claude-test')
        expect(choices.inheritedEffort('high')?.reason).toContain('limited to low');
      if (renew) {
        const preview = host.operator.continuationRefusal?.(id);
        const approved = await host.control(
          { id, action: 'send', message: 'Another task', assignmentRevision: 1 },
          {
            reviewed: {
              intent: 'continue',
              id,
              revision: 1,
              instruction: 'Another task',
              current: () => true,
            },
            recipientSessionId: 'owner-session',
            maxLines: 100,
            stage: () => {},
          },
        );
        if (modelId !== pin) {
          expect(preview).toBeUndefined();
          expect(approved.status).toBe('ok');
          expect(children[0]?.sent).toHaveLength(2);
        } else {
          expect(preview).toContain('limited to low');
          expect(approved.status).toBe('refused');
          expect(children[0]?.sent).toHaveLength(1);
        }
        return;
      }
      const child = await nested.delegateTask({ name: 'Review', task: 'Check' });
      if (modelId !== pin) {
        expect(child.status).toBe('accepted');
        expect(built[1]?.agent.reasoning_effort).toBe('high');
      } else {
        expect(child.status).toBe('refused');
        if (child.status === 'refused') expect(child.reason).toContain('limited to low');
        expect(built).toHaveLength(1);
      }
    } finally {
      end();
      await host.close();
      choices.close();
    }
  },
);

it.each([true, false])(
  'cancels status waits at the dispatch boundary without consuming a report (nested %s)',
  async (nested) => {
    const { host, port, built } = rig({ hang: true, maxDepth: 2, onQuestion: () => {} });
    try {
      const lead = await host.delegateTask({ name: 'Lead', task: 'Review' });
      if (lead.status !== 'accepted') throw new Error(lead.reason);
      const delegates = nested ? built[0]?.options.delegation : port.delegates;
      if (!delegates) throw new Error('Missing delegates');
      const target = nested
        ? await delegates.delegateTask({ name: 'Child', task: 'Inspect' })
        : lead;
      if (target.status !== 'accepted') throw new Error(target.reason);
      const abort = new AbortController();
      const ctx: ToolDispatchContext = {
        ...delegates,
        signal: abort.signal,
        nodeId: 'parent',
        grantedToolIds: new Set(['delegation_status']),
        config: {},
        toolPolicy: {},
        fsScope: 'sandboxed',
        gateApproved: false,
        effects: unwiredEffectJournal(),
        effectSlot: 0,
      };
      const call = {
        type: 'tool_call' as const,
        id: 'wait',
        name: 'delegation_status',
        args: { ids: [target.worker.id], wait_ms: 30000 },
      };
      const mediation = delegationDispatch(
        call,
        ctx,
        delegates,
        nested ? 'child-1' : 'owner-session',
      );
      if (!mediation?.context.delegationStatus) throw new Error('Missing status');
      const added = vi.spyOn(abort.signal, 'addEventListener'),
        removed = vi.spyOn(abort.signal, 'removeEventListener');
      const status = mediation.context.delegationStatus(call.args.ids, 30000);
      await Promise.resolve();
      abort.abort();
      expect(await status).toEqual([{ status: 'refused', reason: 'Worker session unavailable.' }]);
      expect(added).toHaveBeenCalledOnce();
      expect(removed).toHaveBeenCalledOnce();
      expect(mediation.contributions).toEqual([]);
      expect(host.operator.worker(target.worker.id)?.status).toBe('running');
    } finally {
      await host.close();
    }
  },
);
it('shows an actionable connection change after asynchronous worker construction', async () => {
  let connected = true;
  const choices = await taskChoices('other', undefined, 'task', () => connected);
  const { host, children } = rig({
    choices,
    onBuild: () => {
      connected = false;
    },
  });
  try {
    const turn = {};
    choices.beginTurn(turn);
    const offer = await choices.browse({ purpose: 'worker', tools: false, review: true }, 1, turn);
    if (!('models' in offer) || !offer.models[0]) throw new Error('No choice');
    const launch = await host.delegateTask({
      name: 'Reviewer',
      task: 'Review',
      tools: [],
      choice: { key: offer.models[0].choice },
    });
    if (launch.status !== 'accepted') throw new Error(launch.reason);
    await host.status([launch.worker.id], 1000);
    expect(children[0]?.sent).toHaveLength(0);
    expect(host.operator.worker(launch.worker.id)?.error).toMatch(/Models|Activity/);
  } finally {
    await host.close();
    choices.close();
  }
});

it.each(
  [true, false].flatMap((implicit) =>
    (['off', 'low'] as const).map((tier) => ({ implicit, tier })),
  ),
)(
  'honours a later matching $tier limit on every inherited summary (implicit $implicit)',
  async ({ tier, implicit }) => {
    const choices = await taskChoices('claude-test', tier, 'chat');
    const { host, children, built } = rig({
      choices,
      parentReasoningEffort: () => tier,
      maxDepth: 3,
      hang: true,
      onQuestion: () => {},
    });
    try {
      const lead = await host.delegateTask({
        name: 'Lead',
        task: 'First',
        ...(implicit ? {} : { choice: { key: 'inherit' } }),
      });
      if (lead.status !== 'accepted') throw new Error(lead.reason);
      const nested = built[0]?.options.delegation;
      if (!nested) throw new Error('Missing nested delegation');
      const leaf = await nested.delegateTask({ name: 'Leaf', task: 'Verify' });
      if (leaf.status !== 'accepted') throw new Error(leaf.reason);
      expect(children).toHaveLength(2);
      for (const child of children) expect(child.liveEvidence.summaryEffort()).toBeUndefined();
      await choices.browse({ purpose: 'worker', tools: false, review: true }, 1, {});
      for (const child of children) {
        const binding = child.liveEvidence;
        expect(binding.summaryEffort()).toBe(tier);
        for (const purpose of ['turn', 'summary'] as const) {
          const accepts = (reasoningEffort?: string) =>
            binding.boundRequest(purpose, 'claude-test', 'anthropic', {
              model: 'claude-test',
              reasoningEffort,
            });
          expect(accepts()).toBe(false);
          expect(accepts('high')).toBe(false);
          expect(accepts(tier)).toBe(true);
        }
      }
    } finally {
      await host.close();
      choices.close();
    }
  },
);

it('names the workers of concurrent one-task grants on one model before withdrawal', async () => {
  const choices = await taskChoices();
  const { host, children } = rig({ choices, hang: true });
  try {
    async function launch() {
      const turn = {};
      const end = choices.beginTurn(turn);
      try {
        const offer = await choices.browse(
          { purpose: 'worker', tools: false, review: true },
          1,
          turn,
        );
        if (!('models' in offer) || !offer.models[0]) throw new Error('Missing offer');
        const launch = await host.delegateTask({
          name: 'Same',
          task: 'Check',
          choice: { key: offer.models[0].choice },
        });
        if (launch.status !== 'accepted') throw new Error(launch.reason);
        return launch.worker.id;
      } finally {
        end();
      }
    }
    const a = await launch();
    const b = await launch();
    const list = choices.actions.inspect();
    expect(list).toHaveLength(2);
    expect(list[0]?.details).toContain(a + ' · revision 1');
    expect(list[1]?.details).toContain(b + ' · revision 1');
    expect(list[1]?.withdraw()).toBe(true);
    await vi.waitFor(() => expect(children[1]?.cancelled).toBe(true));
    expect(children[0]?.cancelled).toBe(false);
    expect(choices.actions.inspect()[0]?.details).toContain(a);
  } finally {
    await host.close();
    choices.close();
  }
});

it.each(['stopped', 'failed', 'in flight'] as const)(
  'retains each pending nested report when its busy lead is %s',
  async (state) => {
    const { host, children, built } = rig({
      hangFirstOnly: true,
      maxDepth: 2,
      onQuestion: () => {},
    });
    try {
      const lead = await host.delegateTask({ name: 'Lead', task: 'Wait' });
      const nested = built[0]?.options.delegation;
      if (lead.status !== 'accepted' || !nested) throw new Error('Missing lead');
      const leaf = await nested.delegateTask({ name: 'Leaf', task: 'First' });
      if (leaf.status !== 'accepted' || !children[1]) throw new Error('Missing leaf');
      const { id } = leaf.worker;
      await nested.delegationStatus([id], 1000);
      children[1].reply = 'Second report';
      expect(
        (
          await nested.delegationControl({
            action: 'send',
            id,
            message: 'Second',
            deliverable: 'additional',
          })
        ).status,
      ).toBe('ok');
      await nested.delegationStatus([id], 1000);
      expect(host.operator.history?.(id)).toMatchObject([
        { revision: 1, delivery: 'Ready for parent' },
      ]);
      expect(host.operator.result(id)).toMatchObject({ result: 'Second report' });
      if (state === 'in flight') {
        children[0]?.release();
        await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(2));
      }
      if (state !== 'failed') expect(host.stop(lead.worker.id)).toBe(true);
      else children[0]?.release('Unavailable');
      await host.status([lead.worker.id], 1000);
      const delivery = state === 'in flight' ? 'Delivery unknown' : 'Delivery dropped';
      expect(host.operator.history?.(id)).toMatchObject([
        { revision: 1, delivery, result: 'found 3 issues' },
        { revision: 2, delivery, result: 'Second report' },
      ]);
      expect(children[0]?.sent).toHaveLength(state === 'in flight' ? 2 : 1);
      expect(host.operator.contextStatus?.(id)).toBe('released');
    } finally {
      await host.close();
    }
  },
);

it('uses one catalog projection for nested reads and starts fresh after a status wait', async () => {
  let loads = 0;
  const choices = await largeChoices(() => loads++);
  const { host, built } = rig({
    choices,
    hang: true,
    maxDepth: 3,
    maxActive: 18,
    onQuestion: () => {},
  });
  try {
    const reply = await choices.browse({ purpose: 'worker', tools: false, review: true }, 1, {});
    if (!('models' in reply) || !reply.models[1]) throw new Error('No choice');
    const lead = await host.delegateTask({
      name: 'Lead',
      task: 'Wait',
      choice: { key: reply.models[1].choice },
    });
    const nested = built[0]?.options.delegation;
    if (lead.status !== 'accepted' || !nested?.delegationLookup) throw new Error('Missing lead');
    for (let i = 0; i < 16; i++) {
      const result = await nested.delegateTask({ name: 'Child', task: 'Check' });
      expect(result.status).toBe('accepted');
    }
    const read = { recipientSessionId: 'child-1', maxLines: 100, stage: () => {} };
    loads = 0;
    const contexts = await nested.delegationLookup('contexts', 1, undefined, read);
    const listing = loads;
    loads = 0;
    const rows = await nested.delegationStatus(undefined, 0, read);
    const status = loads;
    loads = 0;
    const later = await nested.delegationStatus(undefined, 1, read);
    expect(contexts).toHaveProperty('contexts');
    expect(rows).toHaveLength(16);
    expect(later).toHaveLength(16);
    expect({ listing, status, wait: loads }).toEqual({ listing: 1, status: 1, wait: 2 });
  } finally {
    await host.close();
    choices.close();
  }
});

it.each(['official', 'custom'] as const)(
  'records %s reasoning evidence for implicit and catalog workers at launch',
  async (endpoint) => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-reasoning-'));
    const projectConfigDir = join(root, '.relavium');
    const { host } = rig({ endpoint, projectConfigDir, cwd: root });
    try {
      mkdirSync(join(projectConfigDir, 'agents'), { recursive: true });
      writeFileSync(
        join(projectConfigDir, 'agents', 'reader.agent.yaml'),
        ['id: reader', 'model: o3', 'provider: openai', 'system_prompt: Review the notes.'].join(
          '\n',
        ),
      );
      const fresh = await host.delegateTask({ name: 'Check', task: 'Read' });
      const catalog = await host.invokeCatalog('reader', { task: 'Read' });
      for (const launch of [fresh, catalog]) {
        if (launch.status !== 'accepted') throw new Error(launch.reason);
        expect(host.operator.launchEffort?.(launch.worker.id)?.reasoningFacts).toEqual({
          reasoning: endpoint === 'custom' ? 'unknown' : 'required',
        });
      }
    } finally {
      await host.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

it.each(['pending', 'released'] as const)(
  'withholds a %s catalog report after only the source account changes',
  async (stage) => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-catalog-return-'));
    const projectConfigDir = join(root, '.relavium');
    const { host, children, outcomes } = rig({ projectConfigDir, cwd: root });
    try {
      mkdirSync(join(projectConfigDir, 'agents'), { recursive: true });
      writeFileSync(
        join(projectConfigDir, 'agents', 'reader.agent.yaml'),
        [
          'id: reader',
          'model: gpt-5.4',
          'provider: openai',
          'system_prompt: Review the notes.',
        ].join('\n'),
      );
      const launch = await host.invokeCatalog('reader', { task: 'Read' });
      if (launch.status !== 'accepted') throw new Error(launch.reason);
      const { id } = launch.worker;
      await host.status([id], 1000);
      const source = outcomes[0];
      if (!source || !children[0]) throw new Error('Missing report');
      let current = true;
      vi.spyOn(children[0].session, 'canContinueRecipient').mockImplementation(() => current);
      expect(host.isDeliveryPending(source)).toBe(true);
      if (stage === 'released') {
        host.recordDelivery(source, { state: 'sent' });
        const review = host.operator.previewForget?.(id);
        if (!review || !host.operator.confirmForget?.(review)) throw new Error('Missing context');
        expect(host.operator.contextStatus?.(id)).toBe('released');
      }
      expect(host.operator.shareRefusal?.(id)).toBeUndefined();
      current = false;
      if (stage === 'pending') expect(host.isDeliveryPending(source)).toBe(false);
      expect(host.operator.shareRefusal?.(id)).toContain('permission ended');
      const read = { recipientSessionId: 'owner-session', maxLines: 100, stage: () => {} };
      expect((await host.status([id], 0, read))[0]?.status).toBe('refused');
      expect(
        await host.control({ action: 'report', id, assignmentRevision: 1 }, read),
      ).toHaveProperty('status', 'refused');
      expect(host.operator.result(id)).toMatchObject({ result: 'found 3 issues' });
      expect(children[0].sent).toHaveLength(1);
    } finally {
      await host.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

describe('operator worker reviews', () => {
  it('binds an exact catalog entry, requires a live route and accepts a review at most once', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'relavium-worker-review-'));
    const projectConfigDir = join(cwd, '.relavium');
    const dir = join(projectConfigDir, 'agents');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'reader.agent.yaml');
    const catalog = (task: string) =>
      writeFileSync(
        file,
        [
          'id: reader',
          'provider: openai',
          'model: o3',
          'system_prompt: ' + task,
          'max_tokens: 2048',
          'limits: { max_turns: 6, max_tool_turns: 4 }',
          'tools: [read_file, write_file]',
        ].join('\n'),
      );
    let ready = true;
    const { host, children, built } = rig({
      cwd,
      projectConfigDir,
      endpoint: 'official',
      operator: () => ready,
      parentDeployment: {
        provider: 'anthropic',
        model: 'claude-test',
        route: 'original-route',
        routeKey: 'a'.repeat(64),
      },
      workerDeployment: {
        provider: 'openai',
        model: 'o3',
        route: 'worker-route',
        routeKey: 'b'.repeat(64),
      },
    });
    const review = () => {
      const value = host.reviewOperator(
        { kind: 'spawn', target: 'reader', text: 'Compare the results' },
        () => true,
      );
      if (typeof value === 'string') throw new Error(value);
      return value;
    };
    try {
      catalog('Check the results.');
      const ambiguous = rig({
        cwd,
        projectConfigDir,
        endpoint: 'official',
        parentModel: 'model\u2028next',
        operator: () => true,
      });
      try {
        expect(
          ambiguous.host.reviewOperator(
            { kind: 'spawn', target: 'reader', text: 'Check' },
            () => true,
          ),
        ).toContain('unavailable');
        expect(ambiguous.children).toHaveLength(0);
      } finally {
        await ambiguous.host.close();
      }
      const previous = review();
      catalog('A changed definition.');
      expect(await previous.confirm()).toContain('changed');
      const lost = review();
      ready = false;
      expect(await lost.confirm()).toContain('changed');
      ready = true;
      expect(children).toHaveLength(0);
      const current = review();
      expect(current.details.join(' ')).toContain('read_file');
      expect(current.details.join(' ')).toContain('connection original-route');
      expect(current.details.join(' ')).toContain('connection worker-route');
      expect(current.details.join(' ')).not.toContain('a'.repeat(64));
      expect(current.details.join(' ')).toContain('Turns 6 · Tool rounds per turn 4');
      expect(current.details.join(' ')).toContain('Output tokens per request · 2048');
      expect(current.details.join(' ')).not.toContain('write_file');
      const reply = await current.confirm();
      expect(reply).toContain('Starting work-');
      const id = reply.split(' ')[1] ?? '';
      await host.status([id], 1000);
      const tell = host.reviewOperator({ kind: 'tell', target: id, text: 'Continue' }, () => true);
      if (typeof tell === 'string') throw Error(tell);
      expect(tell.details.join(' ')).toContain('Catalog agent · reader');
      expect(tell.details.join(' ')).toContain('Turns 6 · Tool rounds per turn 4');
      expect(await current.confirm()).toContain('changed');
      expect(built).toHaveLength(1);
      expect(built[0]?.agent.tools).toEqual(['read_file']);
      expect(children[0]?.sent[0]).toContain('Compare the results');
    } finally {
      await host.close();
      rmSync(cwd, { recursive: true, force: true });
    }
  });
  it('expires only the queued operator message and wakes the prior revision before a replacement settles', async () => {
    vi.useFakeTimers();
    const { host, children } = rig({
      endpoint: 'official',
      operator: () => true,
      hang: true,
      now: Date.now,
      workerTimeoutMs: 600000,
    });
    try {
      const launch = await host.delegateTask({ name: 'reader', task: 'Compare' });
      if (launch.status !== 'accepted') throw Error(launch.reason);
      const id = launch.worker.id;
      await vi.advanceTimersByTimeAsync(1);
      const tell = async (text: string) => {
        const review = host.reviewOperator({ kind: 'tell', target: id, text }, () => true);
        if (typeof review === 'string') throw Error(review);
        expect(await review.confirm()).toContain('Queued');
      };
      await tell('Original');
      await vi.advanceTimersByTimeAsync(299999);
      expect(host.operator.inspect(id)?.followUps[0]?.status).toBe('queued');
      await vi.advanceTimersByTimeAsync(1);
      expect(host.operator.inspect(id)?.followUps[0]).toMatchObject({
        sender: 'operator',
        status: 'expired',
      });
      await tell('Replacement');
      const status = vi.fn();
      void host.status([id], 10000).then(status);
      children[0]?.release();
      await vi.advanceTimersByTimeAsync(1);
      expect(children[0]?.sent[1]).toContain('[Follow-up from the operator');
      expect(children[0]?.sent[1]).toContain('Replacement');
      expect(status).toHaveBeenCalledWith([
        expect.objectContaining({
          status: 'refused',
          reason: 'The assignment changed. Check the current worker status.',
        }),
      ]);
      await host.control({ id, action: 'send', message: 'Agent follow-up' });
      children[0]?.release();
      await vi.advanceTimersByTimeAsync(1);
      expect(children[0]?.sent[2]).toContain('[Follow-up from the parent agent');
      expect(
        host.operator.inspect(id)?.followUps.map((item) => [item.sender, item.status]),
      ).toEqual([
        ['operator', 'expired'],
        ['operator', 'sent'],
        ['agent', 'sent'],
      ]);
      children[0]?.release();
      await vi.advanceTimersByTimeAsync(1);
    } finally {
      vi.useRealTimers();
      await host.close();
    }
  });
  it.each(['send', 'expire', 'stop', 'withdraw', 'changed', 'budget', 'unavailable'] as const)(
    'keeps queued steering on the reviewed assignment (%s)',
    async (action) => {
      let now = 1000;
      let current = true;
      const { host, children, notices } = rig({
        endpoint: 'official',
        operator: () => current,
        hang: true,
        now: () => now,
        workerTimeoutMs: 600_000,
      });
      try {
        const launch = await host.delegateTask({ name: 'reader', task: 'Read the results' });
        if (launch.status !== 'accepted') throw new Error(launch.reason);
        const id = launch.worker.id;
        await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(1));
        const message = { kind: 'tell', target: id, text: 'Check one more line' } as const;
        expect(typeof host.reviewOperator({ ...message, target: 'reader' }, () => true)).toBe(
          'string',
        );
        let allowed = true;
        const review = host.reviewOperator(message, () => {
          if (!allowed && action === 'unavailable') throw new Error('closed');
          return allowed;
        });
        if (typeof review === 'string') throw new Error(review);
        if (action === 'changed') {
          children[0]?.release();
          await host.status([id], 1000);
          expect(await review.confirm()).toContain('changed');
          expect(children[0]?.sent).toHaveLength(1);
          return;
        }
        expect(await review.confirm()).toContain('Queued');
        expect(await review.confirm()).toContain('changed');
        expect(children[0]?.sent).toHaveLength(1);
        if (action === 'expire') now += 300_000;
        if (action === 'withdraw') current = false;
        if (action === 'budget' || action === 'unavailable') allowed = false;
        if (action === 'stop') await host.control({ id, action: 'stop' });
        children[0]?.release();
        if (action === 'send') {
          await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(2));
          expect(children[0]?.sent[1]).toContain('Check one more line');
          children[0]?.release();
        }
        await host.status([id], 1000);
        if (action !== 'send') expect(children[0]?.sent).toHaveLength(1);
        if (action === 'expire') expect(notices.join(' ')).toContain('expired');
        if (action === 'withdraw' || !allowed) expect(notices.join(' ')).toContain('cancelled');
      } finally {
        await host.close();
      }
    },
  );
});

it.each([
  'paused',
  'unknown',
  'dropped',
  'withdrawn',
  'error',
  'no frame',
  'no response',
  'no receipt',
  'missing',
] as const)('rechecks a %s delivery before a dependent read', async (state) => {
  const { host, outcomes, children, reads } = rig({ hang: true });
  try {
    const worker = await host.delegateTask({ name: 'Checker', task: 'Inspect' });
    if (worker.status !== 'accepted') throw new Error('missing worker');
    const id = worker.worker.id;
    const observer = host.waitFor([{ id }], 1000);
    if (!observer) throw new Error('no observation');
    children[0]?.release();
    expect(await observer.untilYield()).toBe('settled');
    const outcome = outcomes[0];
    if (!outcome) throw new Error('missing report');
    expect(observer.read().complete).toBe(true);
    if (state === 'withdrawn') await host.close();
    else if (state === 'error')
      host.recordDelivery(outcome, { state: 'sent', frame: 'saved', response: 'unknown' });
    else if (state === 'no receipt') host.recordDelivery(outcome, { state: 'sent' });
    else if (state === 'no response')
      host.recordDelivery(outcome, { state: 'sent', frame: 'saved' });
    else if (state === 'no frame')
      host.recordDelivery(outcome, { state: 'sent', response: 'finished' });
    else if (state === 'missing')
      host.recordDelivery(outcome, { state: 'sent', response: 'finished', frame: 'missing' });
    else host.recordDelivery(outcome, { state });
    expect(observer.read().complete).toBe(state === 'paused');
    if (state !== 'paused') expect(JSON.stringify(observer.read())).not.toContain('found 3 issues');
    expect(reads).not.toHaveBeenCalled();
  } finally {
    await host.close();
  }
});

it.each(['sent', 'unknown', 'late'] as const)(
  'retains siblings through a pending parent send (%s)',
  async (receipt) => {
    const { host, children, outcomes } = rig({ hang: true });
    try {
      const ids = [];
      for (const name of ['A', 'B']) {
        const run = await host.delegateTask({ name, task: 'Check the figures' });
        if (run.status !== 'accepted') throw new Error(run.reason);
        ids.push({ id: run.worker.id });
      }
      const watch = host.waitFor(ids, 5000);
      if (!watch) throw new Error('missing observation');
      children[0]?.release();
      await vi.waitFor(() => expect(outcomes).toHaveLength(1));
      const first = outcomes[0];
      if (!first) throw new Error('missing report');
      if (receipt === 'late') {
        children[1]?.release();
        expect(await watch.untilYield()).toBe('settled');
        expect(watch.read().complete).toBe(true);
      }
      host.beginDelivery(first);
      if (receipt !== 'late') {
        children[1]?.release();
        await vi.waitFor(() => expect(outcomes).toHaveLength(2));
        expect(host.operator.wait?.current()?.pending).toBe(1);
      }
      expect(watch.read().members.map((row) => row.state)).toEqual(['delivering', 'ready']);
      expect(watch.read().complete).toBe(false);
      host.recordDelivery(
        first,
        receipt === 'unknown'
          ? { state: 'unknown' }
          : { state: 'sent', frame: 'saved', response: 'finished' },
      );
      expect(await watch.untilYield()).toBe('settled');
      expect(watch.read().complete).toBe(receipt !== 'unknown');
      expect(watch.read().members[0]?.state).toBe(receipt === 'unknown' ? 'uncertain' : 'ready');
    } finally {
      await host.close();
    }
  },
);

it('uses the same root capacity and grant for attended readings and regular workers', async () => {
  const denied = rig();
  const { host, children } = rig({
    onQuestion: () => {},
    hang: true,
    maxActive: 1,
    maxCostMicrocents: 5000,
    childCostLimit: 500,
  });
  try {
    expect(denied.host.comparisonPolicy()).toBeUndefined();
    const policy = host.comparisonPolicy();
    if (!policy) throw new Error('no comparison policy');
    expect(policy).toMatchObject({
      sessionId: 'owner-session',
      workers: 1,
      rootCap: 5000,
      workerCost: 500,
    });
    expect(policy.tree.admit()).toBe(true);
    expect((await host.delegateTask({ name: 'reader', task: 'Check' })).status).toBe('refused');
    expect(children).toHaveLength(0);
    policy.tree.release();
    expect((await host.delegateTask({ name: 'reader', task: 'Check' })).status).toBe('accepted');
    expect(policy.tree.admit()).toBe(false);
  } finally {
    await host.close();
    await denied.host.close();
  }
  expect(host.comparisonPolicy()).toBeUndefined();
});

it.each([true, false])(
  'checks release tool availability (%s) separately from comparison and retains the original grant',
  async (toolsQualified) => {
    const { WorkerChoices } = await import('./worker-choices.js');
    let mode: 'ask' | 'plan' = 'ask';
    const choices = new WorkerChoices({
      catalog: {
        load: () => ({
          refreshedAt: undefined,
          entries: [
            {
              toolsQualified,
              modelId: 'claude-test',
              provider: 'anthropic',
              displayName: 'Claude',
              available: true,
              priceKnown: false,
              pricingSource: 'none',
              deprecated: false,
            },
          ],
        }),
        captureConnection: () => () => true,
      },
      parent: { provider: 'anthropic', model: 'claude-test' },
      review: () => Promise.resolve(false),
      capped: () => false,
      mode: () => mode,
      current: () => true,
      parentCurrent: () => true,
    });
    const { host } = rig({ choices, onQuestion: () => {} });
    try {
      const grant = host.releasePolicy()?.capture();
      expect(!!grant?.()).toBe(toolsQualified);
      const original = host.comparisonPolicy()?.capture();
      expect(original?.()).toBe(true);
      mode = 'plan';
      choices.observeMode();
      mode = 'ask';
      expect(original?.()).toBe(false);
      expect(host.comparisonPolicy()?.capture()?.()).toBe(true);
    } finally {
      await host.close();
    }
  },
);

it.each(['source', 'checked', 'pending'] as const)(
  'retires the earlier automatic result on clock rollback at %s',
  async (stage) => {
    let now = 100000;
    const { host, outcomes } = rig({ now: () => now, workerTimeoutMs: 600000 });
    try {
      const launch = await host.delegateTask({ name: 'Reader', task: 'Check queue' });
      if (launch.status !== 'accepted') throw Error('Missing first launch');
      const id = launch.worker.id;
      await host.status([id], 1000);
      const first = outcomes[0];
      if (!first) throw Error('Missing result');
      if (stage !== 'source') {
        now = 150000;
        expect(host.isDeliveryPending(first)).toBe(true);
      }
      now -= 10000;
      if (stage === 'pending') {
        expect(host.isDeliveryPending(first)).toBe(false);
        now += 10000;
        expect(host.isDeliveryPending(first)).toBe(false);
        return;
      }
      expect(
        (
          await host.control({
            id,
            action: 'send',
            message: 'Review again',
            assignmentRevision: 1,
            deliverable: 'additional',
          })
        ).status,
      ).toBe('ok');
      await host.status([id], 1000);
      expect(host.operator.history?.(id)).toMatchObject([
        { revision: 1, delivery: 'Return expired · Read explicitly' },
      ]);
      expect(outcomes).toHaveLength(2);
      expect(outcomes.at(-1)?.worker.task).toBe('Review again');
    } finally {
      await host.close();
    }
  },
);

it.each(['withdraw', 'elapsed'] as const)(
  'preserves original return limits in a transferred in-flight frame · %s',
  async (stage) => {
    let allowed = true;
    let wall = 100000;
    const monotonic = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { host, outcomes } = rig({
      now: () => wall,
      parentCurrent: () => allowed,
      workerTimeoutMs: 600000,
    });
    try {
      const launch = await host.delegateTask({ name: 'Reader', task: 'First' });
      if (launch.status !== 'accepted') throw Error('Missing launch');
      const id = launch.worker.id;
      await host.status([id], 1000);
      wall += 1000;
      monotonic.mockReturnValue(101000);
      expect(
        (
          await host.control({
            id,
            action: 'send',
            message: 'Other',
            assignmentRevision: 1,
            deliverable: 'additional',
          })
        ).status,
      ).toBe('ok');
      await host.status([id], 1000);
      const prior = outcomes[1],
        current = outcomes[2];
      if (!prior || !current || prior.revision !== 1) throw Error('Missing earlier report');
      expect(host.isDeliveryPending(prior)).toBe(true);
      host.beginDelivery(prior);
      if (stage === 'withdraw') allowed = false;
      else monotonic.mockReturnValue(301000);
      expect(host.isDeliveryPending(prior)).toBe(false);
      allowed = true;
      host.recordDelivery(prior, { state: 'sent' });
      expect(host.operator.history?.(id)).toMatchObject([
        { revision: 1, delivery: 'Delivery unknown' },
      ]);
      expect(host.isDeliveryPending(current)).toBe(true);
    } finally {
      monotonic.mockRestore();
      await host.close();
    }
  },
);

it.each(['current', 'archived'] as const)(
  'keeps a late acknowledgement unknown without a second pending check · %s',
  async (kind) => {
    let wall = 100000;
    const monotonic = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { host, outcomes } = rig({ now: () => wall, workerTimeoutMs: 600000 });
    try {
      const launch = await host.delegateTask({ name: 'Reader', task: 'First' });
      if (launch.status !== 'accepted') throw Error('Missing launch');
      const id = launch.worker.id;
      await host.status([id], 1000);
      if (kind === 'archived') {
        expect(
          (
            await host.control({
              id,
              action: 'send',
              message: 'Other',
              assignmentRevision: 1,
              deliverable: 'additional',
            })
          ).status,
        ).toBe('ok');
        await host.status([id], 1000);
      }
      const frame = outcomes[kind === 'archived' ? 1 : 0];
      if (!frame) throw Error('Missing frame');
      wall += 299999;
      monotonic.mockReturnValue(2000);
      expect(host.isDeliveryPending(frame)).toBe(true);
      host.beginDelivery(frame);
      monotonic.mockReturnValue(2002);
      host.recordDelivery(frame, { state: 'sent' });
      if (kind === 'archived')
        expect(host.operator.history?.(id)).toMatchObject([
          { revision: 1, delivery: 'Delivery unknown' },
        ]);
      else expect(host.delivery(id, 1)?.state).toBe('unknown');
    } finally {
      monotonic.mockRestore();
      await host.close();
    }
  },
);

it.each(['active', 'queued', 'pause', 'rollback'] as const)(
  'preserves the earlier assignment limit at return · %s',
  async (stage) => {
    let wall = 100000;
    const monotonic = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { host, outcomes, built, children } = rig({
      now: () => wall,
      workerTimeoutMs: 10000,
      hangFirstOnly: true,
      onQuestion: () => {},
    });
    try {
      const launch = await host.delegateTask({ name: 'Reader', task: 'First' });
      if (launch.status !== 'accepted') throw Error('Missing launch');
      const id = launch.worker.id;
      if (stage === 'queued')
        expect(
          (
            await host.control({
              id,
              action: 'send',
              message: 'Other',
              assignmentRevision: 1,
              deliverable: 'additional',
            })
          ).status,
        ).toBe('ok');
      wall += stage === 'rollback' ? -1 : 1000;
      monotonic.mockReturnValue(10000);
      let expiry = 11000;
      if (stage === 'pause') {
        const ask = built[0]?.options.askUser;
        if (!ask) throw Error('Missing relay');
        const question = ask({
          questions: [
            {
              header: 'Path',
              question: 'Which way?',
              multiSelect: false,
              options: [
                { label: 'Left', description: 'A' },
                { label: 'Right', description: 'B' },
              ],
            },
          ],
        });
        wall += 500;
        monotonic.mockReturnValue(10500);
        expect(
          (await host.control({ id, action: 'answer', questionRevision: 1, message: 'Left' }))
            .status,
        ).toBe('ok');
        await question;
        expiry += 500;
      }
      children[0]?.release();
      if (stage === 'queued') {
        await vi.waitFor(() => expect(children[0]?.sent).toHaveLength(2));
        children[0]?.release();
      }
      await host.status([id], 1000);
      if (stage === 'rollback') {
        expect(outcomes).toHaveLength(0);
        return;
      }
      const first = outcomes[0];
      if (!first) throw Error('Missing result');
      if (stage === 'queued') expect(first.revision).toBe(1);
      monotonic.mockReturnValue(expiry - 1);
      expect(host.isDeliveryPending(first)).toBe(true);
      monotonic.mockReturnValue(expiry);
      expect(host.isDeliveryPending(first)).toBe(false);
    } finally {
      children[0]?.release();
      monotonic.mockRestore();
      await host.close();
    }
  },
);

const repeatedQuestion: AskUserRequest = {
  questions: [
    {
      header: 'Path',
      question: 'Which way?',
      multiSelect: false,
      options: [
        { label: 'Left', description: 'Try left.' },
        { label: 'Right', description: 'Try right.' },
      ],
    },
  ],
};

it.each(['first', 'second', 'after-match'] as const)(
  'requires a new parent card after an identical worker question disappears · %s',
  async (order) => {
    const { host, port, built, children } = rig({ hang: true, maxActive: 3, onQuestion: () => {} });
    const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host: {} });
    const delegates = port.delegates;
    const sessionId = 'owner-session';
    const guard = new EvidenceTools(new Set(), delegates, sessionId);
    const evidence = new LiveEvidence(
      PARENT,
      () => true,
      () => {},
    );
    evidence.protect();
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let cards = 0;
    const ctx: ToolDispatchContext = {
      ...delegates,
      askUser: async () => {
        cards++;
        await pending;
        return { kind: 'answered', answers: [{ selected: ['Left'] }] };
      },
      askUserTurn: { skipped: false },
      nodeId: 'parent',
      grantedToolIds: new Set(['ask_user', 'delegation_control']),
      config: {},
      toolPolicy: {},
      fsScope: 'sandboxed',
      gateApproved: false,
      effects: unwiredEffectJournal(),
      effectSlot: 0,
    };
    const ask = { type: 'tool_call', name: 'ask_user', id: 'ask', args: repeatedQuestion } as const;
    const show = (context: ToolDispatchContext) =>
      registry.dispatch(ask, guard.context(ask, context, evidence));
    try {
      const ids: string[] = [];
      for (const name of ['first', 'second', 'independent']) {
        const launch = await host.delegateTask({ name, task: 'review' });
        if (launch.status !== 'accepted') throw Error('Missing launch');
        ids.push(launch.worker.id);
      }
      const [first, second, third] = ids;
      const one = built[0]?.options.askUser,
        two = built[1]?.options.askUser;
      if (!one || !two || !first || !second || !third) throw Error('Missing relay');
      const a = one(repeatedQuestion);
      const early = order === 'after-match' ? show(ctx) : undefined;
      if (early) await vi.waitFor(() => expect(cards).toBe(1));
      const b = two(structuredClone(repeatedQuestion));
      expect(delegates.questionOwner?.(repeatedQuestion, sessionId)).toBeUndefined();
      const showing = early ?? show(ctx);
      await vi.waitFor(() => expect(cards).toBe(1));
      const stopped = order === 'first' ? first : second;
      const survivor = order === 'first' ? second : first;
      expect(host.stop(stopped)).toBe(true);
      await expect(order === 'first' ? a : b).resolves.toEqual({ kind: 'skipped' });
      expect(delegates.questionOwner?.(repeatedQuestion, sessionId)?.id).toBe(survivor);
      children[2]?.release();
      await host.status([third], 1000);
      expect(host.operator.worker(third)?.status).toBe('completed');
      release();
      await expect(showing).rejects.toBeInstanceOf(ToolCancelledError);
      const control = {
        type: 'tool_call',
        name: 'delegation_control',
        id: 'reply',
        args: { id: survivor, action: 'answer', questionRevision: 1, message: 'Left' },
      } as const;
      expect(() => guard.context(control, ctx, evidence)).toThrow(ToolDeniedByUserError);
      expect(host.operator.worker(survivor)?.question).toContain('Which way?');
      const fresh = { ...ctx, askUserTurn: { skipped: false } };
      expect((await show(fresh)).events.result.success).toBe(true);
      expect(cards).toBe(2);
      const reviewed = guard.context(control, fresh, evidence);
      const dispatch = delegationDispatch(control, reviewed, delegates, sessionId);
      const result = await registry.dispatch(control, { ...reviewed, ...dispatch?.context });
      expect(unwrapUntrusted(result.toolResult).result).toMatchObject({ status: 'ok' });
      await expect(order === 'first' ? b : a).resolves.toMatchObject({
        kind: 'answered',
        answers: [{ selected: ['Left'] }],
      });
      expect(() => guard.context(control, fresh, evidence)).toThrow(ToolDeniedByUserError);
      expect(host.transcript(stopped).filter((row) => row.role === 'answer')).toEqual([]);
      expect(host.transcript(survivor).filter((row) => row.role === 'answer')).toHaveLength(1);
    } finally {
      release();
      await host.close();
    }
  },
);

it.each([
  'answer',
  'skip',
  'delivery',
  'match',
  'before',
  'status',
  'contexts',
  'wait',
  'follow-up',
] as const)(
  'observes question expiry while the parent is busy before the timer callback · %s',
  async (action) => {
    const relays: import('./host.js').DelegatedQuestion[] = [];
    const monotonic = vi.spyOn(performance, 'now').mockReturnValue(10);
    const { host, built, port, children } = rig({
      hang: true,
      onQuestion: (q) => relays.push(q),
      questionTimeoutMs: 10000,
      maxActive: 2,
    });
    try {
      const launch = await host.delegateTask({ name: 'asker', task: 'review' });
      const sibling = await host.delegateTask({ name: 'reader', task: 'inspect' });
      const ask = built[0]?.options.askUser;
      if (launch.status !== 'accepted' || sibling.status !== 'accepted' || !ask)
        throw Error('Missing workers');
      const id = launch.worker.id;
      const first = ask(repeatedQuestion);
      const frame = relays[0];
      const match = () => port.delegates.questionOwner?.(repeatedQuestion, 'owner-session');
      const card = match();
      if (!card || !frame) throw Error('Missing relay');
      children[1]?.release();
      await host.status([sibling.worker.id], 1000);
      expect(host.operator.worker(sibling.worker.id)?.status).toBe('completed');
      monotonic.mockReturnValue(10009);
      expect(card.current()).toBe(true);
      expect(host.isDeliveryPending(frame)).toBe(true);
      const answer = () =>
        host.control({ id, action: 'answer', questionRevision: 1, message: 'Left' });
      if (action === 'before') {
        expect((await answer()).status).toBe('ok');
        await expect(first).resolves.toMatchObject({ kind: 'answered' });
        return;
      }
      const wait =
        action === 'wait' ? host.waitFor([{ id }, { id: sibling.worker.id }], 1000) : undefined;
      monotonic.mockReturnValue(10010);
      if (action === 'status') {
        const [row] = await host.status([id], undefined);
        expect(row).toMatchObject({ status: 'ok', worker: { id } });
        expect(row).not.toHaveProperty('worker.question');
        expect(row).not.toHaveProperty('worker.questionRevision');
      }
      if (action === 'contexts') {
        const result = await host.lookup('contexts', 1);
        expect(result).toHaveProperty('contexts.0.id', id);
        expect(result).not.toHaveProperty('contexts.0.questionRevision');
      }
      if (action === 'wait') expect(wait?.read().members[0]?.state).toBe('running');
      if (action === 'follow-up')
        expect((await host.control({ action: 'send', id, message: 'next' })).status).toBe('ok');
      if (action === 'answer') expect((await answer()).status).toBe('refused');
      if (action === 'delivery') expect(host.isDeliveryPending(frame)).toBe(false);
      if (action === 'match') expect(match()).toBeUndefined();
      if (action === 'skip') card.skip?.();
      expect(card.current()).toBe(false);
      expect(host.transcript(id).at(-1)?.text).toBe('The question timed out.');
      await expect(first).resolves.toEqual({ kind: 'skipped' });
      const next = ask(repeatedQuestion);
      card.skip?.();
      expect((await answer()).status).toBe('refused');
      expect(match()?.revision).toBe(2);
      host.stop(id);
      await expect(next).resolves.toEqual({ kind: 'skipped' });
    } finally {
      monotonic.mockRestore();
      await host.close();
    }
  },
);

it.each(['aborted', 'capacity', 'overflow', 'throw', 'withdrawn'] as const)(
  'keeps a live match after a rejected duplicate · %s',
  async (reason) => {
    const tree = new DelegationTree(2);
    const relay = vi.fn();
    const { host, built, port, notices } = rig({
      hang: true,
      onQuestion: (question) => {
        relay(question);
        if (relay.mock.calls.length === 1) return;
        if (reason === 'overflow') host.recordDelivery(question, { state: 'dropped' });
        if (reason === 'throw') throw Error('Child queue full');
        if (reason === 'withdrawn') host.stop(question.worker.id);
      },
      maxActive: 2,
      tree,
    });
    try {
      for (const name of ['first', 'second'])
        expect((await host.delegateTask({ name, task: 'review' })).status).toBe('accepted');
      const first = built[0]?.options.askUser,
        second = built[1]?.options.askUser;
      if (!first || !second) throw Error('Missing worker');
      const a = first(repeatedQuestion);
      const match = port.delegates.questionOwner?.(repeatedQuestion, 'owner-session');
      expect(match?.current()).toBe(true);
      const signal = new AbortController();
      if (reason === 'aborted') signal.abort();
      else if (reason === 'capacity')
        while (tree.retention.hold({}, 0, () => {})) {
          /* Fill the bounded frame ledger. */
        }
      const rejected = second(structuredClone(repeatedQuestion), signal.signal);
      if (reason === 'aborted')
        await expect(rejected).rejects.toMatchObject({ name: 'AbortError' });
      else await expect(rejected).resolves.toEqual({ kind: 'skipped' });
      expect(relay).toHaveBeenCalledTimes(reason === 'capacity' || reason === 'aborted' ? 1 : 2);
      expect(match?.current()).toBe(reason !== 'withdrawn');
      if (reason !== 'withdrawn') expect(notices.join(' ')).not.toContain('fresh card');
      port.delegates.questionOwner?.(repeatedQuestion, 'owner-session')?.skip?.();
      await expect(a).resolves.toEqual({ kind: 'skipped' });
    } finally {
      await host.close();
    }
  },
);

it.each([
  'withdrawal',
  'new duplicate',
  'expiry',
  'parent stop',
  'expiry answer',
  'expiry skip',
  'ambiguous answer',
  'ambiguous skip',
  'late dispatch',
] as const)('retires the actual worker question card with its delivery · %s', async (reason) => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  const ask = createAskUserPort();
  ask.bind(store);
  const { host, built, port, notices } = rig({
    hang: true,
    maxActive: 2,
    onQuestion: (q) => inbox.enqueue(q),
    questionTimeoutMs: 10000,
  });
  const inbox: WorkerInbox = new WorkerInbox(
    (source, check) => host.isDeliveryPending(source, check),
    () => {
      throw Error('Unexpected drop');
    },
  );
  const evidence = new LiveEvidence(
    PARENT,
    () => true,
    () => {},
  );
  evidence.protect();
  host.bindEvidence(evidence);
  const session = 'owner-session';
  const guard = new EvidenceTools(new Set(), port.delegates, session);
  const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host: {} });
  const parent = new AbortController();
  const turn = { skipped: false };
  const ctx: ToolDispatchContext = {
    ...port.delegates,
    askUser: ask.delegate,
    askUserTurn: turn,
    signal: parent.signal,
    nodeId: 'parent',
    grantedToolIds: new Set(['ask_user', 'delegation_control']),
    config: {},
    toolPolicy: {},
    fsScope: 'sandboxed',
    gateApproved: false,
    effects: unwiredEffectJournal(),
    effectSlot: 0,
  };
  const call = {
    type: 'tool_call',
    name: 'ask_user',
    id: 'ask',
    args: repeatedQuestion,
  } as const;
  const show = (context: ToolDispatchContext) =>
    registry.dispatch(call, guard.context(call, context, evidence));
  try {
    const a = await host.delegateTask({ name: 'first', task: 'review' });
    const b = await host.delegateTask({ name: 'second', task: 'review' });
    const first = built[0]?.options.askUser,
      second = built[1]?.options.askUser;
    if (!first || !second || a.status !== 'accepted' || b.status !== 'accepted')
      throw Error('Missing worker');
    const one = first(repeatedQuestion);
    const two =
      reason === 'withdrawal' || reason.startsWith('ambiguous')
        ? second(structuredClone(repeatedQuestion))
        : undefined;
    const { frames } = inbox.take();
    expect(frames).toHaveLength(two ? 2 : 1);
    const delivery = host.trackDeliveries(frames.map((f) => f.source));
    evidence.bindRevision(delivery.current);
    const input = evidence.automatic(frames, (source, check) =>
      host.deliveryRevision(source, check),
    );
    const scope = input.frames[0]?.scope;
    if (!scope) throw Error('Missing scope');
    const allowed = () => evidence.allows(scope, 'turn', PARENT.model, PARENT.provider);
    expect(allowed()).toBe(true);
    if (reason === 'late dispatch') {
      vi.advanceTimersByTime(10000);
      const shown = vi.spyOn(store, 'requestQuestion');
      const dispatch = show(ctx).catch((error: unknown) => error);
      await new Promise((resolve) => setImmediate(resolve));
      expect(shown).not.toHaveBeenCalled();
      expect(await dispatch).toBeInstanceOf(ToolCancelledError);
      await expect(one).resolves.toEqual({ kind: 'skipped' });
      delivery.end();
      return;
    }
    const outcome = expect(show(ctx)).rejects.toBeInstanceOf(ToolCancelledError);
    await vi.waitFor(() => expect(store.getSnapshot().questionFrame).toBeDefined());
    const frame = store.getSnapshot().questionFrame;
    let visible = frame;
    store.bindQuestionVisibility(() => store.getSnapshot().questionFrame === visible);
    vi.advanceTimersByTime(2000);
    if (reason.endsWith('answer') || reason.endsWith('skip')) {
      if (reason.startsWith('expiry')) vi.advanceTimersByTime(8000);
      if (reason.endsWith('answer')) store.handleReviewInput('1', {});
      else store.handleReviewInput('s', { ctrl: true });
      await outcome;
      expect(store.getSnapshot().state.transcript).toHaveLength(0);
      expect(store.getSnapshot().question).toBeUndefined();
      expect(turn.skipped).toBe(false);
      delivery.end();
      if (two) {
        expect(host.stop(b.worker.id)).toBe(true);
        expect(host.stop(a.worker.id)).toBe(true);
        await expect(two).resolves.toEqual({ kind: 'skipped' });
      }
      await expect(one).resolves.toEqual({ kind: 'skipped' });
      return;
    }
    if (reason === 'parent stop') parent.abort();
    else if (reason === 'expiry') {
      vi.advanceTimersByTime(8000);
      expect(delivery.current()).toBe(false);
    } else {
      const duplicate = two ?? second(structuredClone(repeatedQuestion));
      if (two) expect(store.getSnapshot().questionFrame).toBe(frame);
      expect(host.stop(b.worker.id)).toBe(true);
      await expect(duplicate).resolves.toEqual({ kind: 'skipped' });
      expect(notices.join(' ')).toContain('fresh card');
      if (two) expect(allowed()).toBe(false);
    }
    await outcome;
    expect(store.getSnapshot().question).toBeUndefined();
    expect(turn.skipped).toBe(false);
    expect(host.transcript(a.worker.id).some((row) => row.role === 'answer')).toBe(false);
    expect(inbox.take().frames).toHaveLength(0);
    delivery.end();
    evidence.bindRevision(undefined);
    if (reason === 'expiry') {
      await expect(one).resolves.toEqual({ kind: 'skipped' });
      return;
    }
    if (reason === 'parent stop') {
      expect(host.stop(a.worker.id)).toBe(true);
      await expect(one).resolves.toEqual({ kind: 'skipped' });
      return;
    }
    const fresh = { ...ctx, askUserTurn: { skipped: false } };
    const reopened = show(fresh);
    await vi.waitFor(() => expect(store.getSnapshot().questionFrame).toBeDefined());
    vi.advanceTimersByTime(2000);
    store.handleReviewInput('1', {});
    expect(store.getSnapshot().questionFrame).toBeDefined();
    visible = store.getSnapshot().questionFrame;
    expect(visible).not.toBe(frame);
    vi.advanceTimersByTime(2000);
    store.handleReviewInput('2', {});
    expect((await reopened).events.result.success).toBe(true);
    const control = {
      type: 'tool_call',
      name: 'delegation_control',
      id: 'reply',
      args: { id: a.worker.id, action: 'answer', questionRevision: 1, message: 'Right' },
    } as const;
    const reviewed = guard.context(control, fresh, evidence);
    const dispatch = delegationDispatch(control, reviewed, port.delegates, session);
    await registry.dispatch(control, { ...reviewed, ...dispatch?.context });
    await expect(one).resolves.toMatchObject({
      kind: 'answered',
      answers: [{ selected: ['Right'] }],
    });
  } finally {
    parent.abort();
    vi.useRealTimers();
    await host.close();
  }
});

it('uses the earliest worker question deadline through a later lead card', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1);
  const { host, built, port } = rig({
    hang: true,
    maxDepth: 2,
    onQuestion: () => {},
    questionTimeoutMs: 10000,
  });
  try {
    const lead = await host.delegateTask({ name: 'Lead', task: 'Review' });
    const delegates = built[0]?.options.delegation;
    const relay = built[0]?.options.askUser;
    if (lead.status !== 'accepted' || !delegates || !relay) throw Error('Missing lead');
    const leaf = await delegates.delegateTask({ name: 'Leaf', task: 'Inspect' });
    const ask = built[1]?.options.askUser;
    if (leaf.status !== 'accepted' || !ask) throw Error('Missing leaf');
    const lower = ask(repeatedQuestion);
    clock.mockReturnValue(501);
    const evidence = new LiveEvidence(
      PARENT,
      () => true,
      () => {},
    );
    evidence.protect();
    const guard = new EvidenceTools(new Set(), delegates, 'child-1');
    const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host: {} });
    const call = {
      type: 'tool_call',
      name: 'ask_user',
      id: 'ask',
      args: repeatedQuestion,
    } as const;
    const upper = registry.dispatch(
      call,
      guard.context(
        call,
        {
          ...delegates,
          askUser: relay,
          askUserTurn: { skipped: false },
          nodeId: 'lead',
          grantedToolIds: new Set(['ask_user']),
          config: {},
          toolPolicy: {},
          fsScope: 'sandboxed',
          gateApproved: false,
          effects: unwiredEffectJournal(),
          effectSlot: 0,
        },
        evidence,
      ),
    );
    const match = () => port.delegates.questionOwner?.(repeatedQuestion, 'owner-session');
    await vi.waitFor(() => expect(match()?.current()).toBe(true));
    clock.mockReturnValue(10000);
    expect(match()?.current()).toBe(true);
    clock.mockReturnValue(10001);
    const stopped = expect(upper).rejects.toBeInstanceOf(ToolCancelledError);
    expect(
      (
        await host.control({
          id: lead.worker.id,
          action: 'answer',
          questionRevision: 1,
          message: 'Left',
        })
      ).status,
    ).toBe('refused');
    await stopped;
    await expect(lower).resolves.toEqual({ kind: 'skipped' });
    expect(host.transcript(lead.worker.id).some((r) => r.role === 'answer')).toBe(false);
    expect(host.transcript(leaf.worker.id).some((r) => r.role === 'answer')).toBe(false);
  } finally {
    clock.mockRestore();
    await host.close();
  }
});

it('keeps an overflow notice local when a retired relay has no remaining frames', async () => {
  const { host, children, built } = rig({
    hang: true,
    maxDepth: 2,
    maxActive: 12,
    onQuestion: () => {},
  });
  try {
    const launch = await host.delegateTask({ name: 'Lead', task: 'Review' });
    const nested = built[0]?.options.delegation;
    const lead = children[0];
    if (launch.status !== 'accepted' || !nested || !lead) throw Error('Missing lead');
    const start = async (index: number) => {
      const worker = await nested.delegateTask({
        name: 'Reader ' + String(index),
        task: 'Inspect',
      });
      if (worker.status !== 'accepted') throw Error(worker.reason);
      return worker.worker.id;
    };
    const first = await start(1);
    const ask = (index: number) => {
      const delegate = built[index]?.options.askUser;
      if (!delegate) throw Error('Missing question relay');
      return delegate;
    };
    const questions = [ask(1)(repeatedQuestion)];
    const delivery = vi.spyOn(lead.session, 'sendMessage');
    let interrupt = () => {};
    delivery.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          interrupt = () => {
            lead.liveEvidence.questionInterrupted();
            lead.emit({
              ...base('session:turn_completed', lead.sessionId),
              stopReason: 'error',
              error: { code: 'cancelled', message: 'Card retired', retryable: false },
              tokensUsed: { input: 12, output: 3 },
            });
            resolve();
          };
        }),
    );
    lead.release();
    await vi.waitFor(() => expect(delivery).toHaveBeenCalledOnce());
    const queued: string[] = [];
    for (let i = 2; i <= 9; i++) {
      queued.push(await start(i));
      questions.push(
        ask(i)({
          questions: repeatedQuestion.questions.map((q) => ({ ...q, header: 'Path ' + String(i) })),
        }),
      );
    }
    const last = await start(10);
    children[10]?.release();
    await vi.waitFor(() => expect(host.operator.worker(last)?.status).toBe('completed'));
    for (const id of [...queued, first]) await nested.delegationControl({ id, action: 'stop' });
    expect(await Promise.all(questions)).toEqual(
      Array.from({ length: 9 }, () => ({ kind: 'skipped' })),
    );
    interrupt();
    await host.status([launch.worker.id], 500);
    expect(delivery).toHaveBeenCalledOnce();
    expect(host.operator.worker(launch.worker.id)?.status).toBe('failed');
    expect(host.transcript(launch.worker.id).at(-1)?.text).toContain('could not be delivered');
  } finally {
    await host.close();
  }
});

it('does not retire a worker question for an unavailable catalog duplicate', async () => {
  const root = mkdtempSync(join(tmpdir(), 'relavium-catalog-question-'));
  const projectConfigDir = join(root, '.relavium');
  const { host, port, built, children } = rig({
    projectConfigDir,
    cwd: root,
    hang: true,
    maxActive: 2,
    onQuestion: (frame) => inbox.enqueue(frame),
  });
  const inbox: WorkerInbox = new WorkerInbox(
    (frame, check) => host.isDeliveryPending(frame, check),
    (frame) => host.recordDelivery(frame, { state: 'dropped' }),
  );
  try {
    mkdirSync(join(projectConfigDir, 'agents'), { recursive: true });
    writeFileSync(
      join(projectConfigDir, 'agents', 'reader.agent.yaml'),
      [
        'id: reader',
        'model: gpt-5.4',
        'provider: openai',
        'system_prompt: Review the notes.',
        'tools: [ask_user]',
      ].join('\n'),
    );
    const a = await host.delegateTask({ name: 'First', task: 'Inspect' });
    const b = await host.invokeCatalog('reader', { task: 'Read' });
    if (a.status !== 'accepted' || b.status !== 'accepted') throw Error('Expected workers');
    await vi.waitFor(() => expect(built[1]?.options.askUser).toBeDefined());
    const child = children[1];
    if (!child) throw Error('Missing worker');
    const first = built[0]?.options.askUser?.(repeatedQuestion);
    const match = port.delegates.questionOwner?.(repeatedQuestion, 'owner-session');
    expect(match?.current()).toBe(true);
    vi.spyOn(child.session, 'canContinueRecipient').mockReturnValue(false);
    const duplicate = built[1]?.options.askUser?.(structuredClone(repeatedQuestion));
    expect(inbox.size).toBe(1);
    expect(match?.current()).toBe(true);
    await expect(duplicate).resolves.toEqual({ kind: 'skipped' });
    match?.skip?.();
    await expect(first).resolves.toEqual({ kind: 'skipped' });
  } finally {
    await host.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it.each(
  (['home-chat', 'standalone-chat'] as const).flatMap((surface) =>
    (['alt', 'inline'] as const).map((renderer) => ({ surface, renderer })),
  ),
)(
  'keeps an edited draft across competing worker cards · $surface $renderer',
  async ({ surface, renderer }) => {
    const { mountHostedChat, mountStandaloneChat } =
      await import('../render/tui/surface-matrix/chat-host.js');
    const { KEYS } = await import('../render/tui/surface-matrix/home-host.js');
    const { createDelegationsActivityPort } = await import('../home/hosted-activity.js');
    const { host, port, built, children } = rig({ hang: true, maxActive: 3, onQuestion: () => {} });
    const activity = createDelegationsActivityPort({
      operator: host.operator,
      list: () => host.list(),
      result: (id) => host.result(id),
      stop: (id) => host.stop(id),
    });
    const variant = { renderer, color: false, size: { cols: 80, rows: 24 } };
    const options = { reports: { surface, activity } };
    const m =
      surface === 'home-chat'
        ? await mountHostedChat(variant, options)
        : mountStandaloneChat(variant, options);
    const approve = new AbortController();
    const ask = createAskUserPort();
    ask.bind(m.store);
    const press = async (bytes: string) => {
      m.skip(2100);
      m.key(bytes);
      await m.settle();
    };
    const visible = (text: string) =>
      vi.waitFor(() => expect(m.text()).toContain(text), { timeout: 3000 });
    const reports = await import('../popups/report-port.js');
    const open = reports.openReport;
    let finishLoading = () => {};
    const loading = new Promise<void>((resolve) => {
      finishLoading = resolve;
    });
    const opening = vi.spyOn(reports, 'openReport').mockImplementationOnce(async (request) => {
      await loading;
      await open(request);
    });
    const shown = vi.spyOn(m.store, 'acknowledgeQuestionFrame');
    const draft = 'Yarım kalan taslak';
    const request: AskUserRequest = {
      questions: repeatedQuestion.questions.map((q) => ({ ...q, question: 'Retiring choice?' })),
    };
    const approval = () =>
      m.store.requestApproval(
        { toolId: 'write_file', action: 'fs_write', preview: { path: 'pending.md' } },
        false,
        approve.signal,
      );
    try {
      await m.settle();
      m.store.apply({
        ...base('session:turn_started', 'matrix-session'),
        timestamp: new Date().toISOString(),
      });
      await press(draft);
      await visible(draft);
      const first = await host.delegateTask({ name: 'first', task: 'inspect' });
      const second = await host.delegateTask({ name: 'second', task: 'inspect' });
      const peer = await host.delegateTask({ name: 'peer', task: 'inspect' });
      const left = built[0]?.options.askUser;
      const right = built[1]?.options.askUser;
      if (
        !left ||
        !right ||
        first.status !== 'accepted' ||
        second.status !== 'accepted' ||
        peer.status !== 'accepted'
      )
        throw Error('Missing worker');
      const one = left(request);
      const two = right(repeatedQuestion);
      const guard = new EvidenceTools(new Set(), port.delegates, 'owner-session');
      const evidence = new LiveEvidence(
        PARENT,
        () => true,
        () => {},
      );
      evidence.protect();
      const call = { type: 'tool_call', name: 'ask_user', id: 'ask', args: request } as const;
      const context: ToolDispatchContext = {
        ...port.delegates,
        askUser: ask.delegate,
        askUserTurn: { skipped: false },
        nodeId: 'parent',
        grantedToolIds: new Set(['ask_user', 'delegation_control']),
        config: {},
        toolPolicy: {},
        fsScope: 'sandboxed',
        gateApproved: false,
        effects: unwiredEffectJournal(),
        effectSlot: 0,
      };
      const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host: {} });
      const retired = expect(
        registry.dispatch(call, guard.context(call, context, evidence)),
      ).rejects.toBeInstanceOf(ToolCancelledError);
      await visible('Retiring choice?');
      // A rendered string does not establish that the current card owns input.
      await vi.waitFor(() => {
        const frame = m.store.getSnapshot().questionFrame;
        expect(frame).toBeDefined();
        expect(shown.mock.calls.some(([seen]) => seen === frame)).toBe(true);
      });
      await expect(approval()).rejects.toMatchObject({ name: 'AbortError' });
      await press('\u001b[1;5B');
      const started = opening.mock.results[0];
      if (started?.type !== 'return') throw Error('Expected an Activity open request');
      const input = vi.spyOn(m.store, 'handleReviewInput');
      await press('1');
      expect(m.store.getSnapshot().question).toBeDefined();
      expect(input).not.toHaveBeenCalled();
      input.mockRestore();
      finishLoading();
      await started.value;
      expect(m.popupFrame()?.spec.id).toBe('activity');
      await visible('L1 first');
      const { highlightedRow } = await import('../popups/popup-reducer.js');
      const selected = m.popupFrame();
      expect(selected && highlightedRow(selected)?.id).toBe('delegate:' + first.worker.id);
      const sends = children.map((c) => c.sent.length);
      expect(sends).toEqual([1, 1, 1]);
      children[2]?.release();
      expect(host.stop(first.worker.id)).toBe(true);
      await retired;
      await expect(one).resolves.toEqual({ kind: 'skipped' });
      await host.status([peer.worker.id], 1000);
      expect(host.operator.worker(peer.worker.id)?.status).toBe('completed');
      expect(m.store.getSnapshot().question).toBeUndefined();
      await m.settle();
      await vi.waitFor(() => {
        expect(m.popupFrame()?.spec.id).toBe('activity');
        expect(m.text()).toContain('L1 second');
        expect(m.text()).toContain('1 waiting');
        expect(m.text()).not.toContain('Reti');
      });
      expect(host.operator.worker(first.worker.id)?.question).toBeUndefined();
      const pending = expect(approval()).rejects.toMatchObject({ name: 'AbortError' });
      const active = m.store.getSnapshot().approval;
      expect(active).toBeDefined();
      // A new approval takes priority. Reopen Activity deliberately.
      await vi.waitFor(() => expect(m.popupFrame()).toBeUndefined());
      await visible('Ctrl+Y');
      await press('\u001b[1;5B');
      await vi.waitFor(() => expect(m.popupFrame()?.spec.id).toBe('activity'));
      const routed = vi.spyOn(m.store, 'handleReviewInput');
      await press('1');
      await press(KEYS.ctrlY);
      await press(KEYS.ctrlN);
      expect(routed).not.toHaveBeenCalled();
      expect(m.store.getSnapshot().approval).toBe(active);
      expect(host.operator.worker(second.worker.id)?.question).toContain('Which way?');
      expect(host.transcript(second.worker.id).some((row) => row.role === 'answer')).toBe(false);
      approve.abort();
      await pending;
      await m.settle();
      if (m.popupFrame()) await press(KEYS.escape);
      await vi.waitFor(() => expect(m.popups.getSnapshot().open).toBe(false));
      await visible(draft);
      await press(' ');
      await press('devam');
      await press(KEYS.enter);
      expect(m.store.getSnapshot().queue.items.map((x) => x.text)).toEqual([draft + ' devam']);
      expect(m.text()).not.toContain('Retiring choice?');
      expect(m.text()).not.toContain('pending.md');
      expect(m.submitted).toEqual([]);
      expect(children.map((c) => c.sent.length)).toEqual(sends);
      expect(host.stop(second.worker.id)).toBe(true);
      await expect(two).resolves.toEqual({ kind: 'skipped' });
    } finally {
      finishLoading();
      opening.mockRestore();
      shown.mockRestore();
      approve.abort();
      m.store.sealToolPreviews();
      m.unmount();
      await host.close();
    }
  },
  15000,
);
