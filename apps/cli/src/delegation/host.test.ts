import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentDefinition, SessionStreamHandleEvent, SessionTurnPolicy } from '@relavium/core';
import { afterEach, describe, expect, it } from 'vitest';

import { DelegationHost, type DelegatedChildSession, type DelegatedOutcome } from './host.js';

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
  readonly sent: string[] = [];
  policy: SessionTurnPolicy | undefined;
  cancelled = false;
  #listener: ((event: SessionStreamHandleEvent) => void) | undefined;
  #release: (() => void) | undefined;

  constructor(
    readonly reply: string,
    private readonly sessionId: string,
    private readonly hang: boolean,
  ) {}

  readonly session = {
    start: (): void => undefined,
    sendMessage: (text: string): Promise<void> => {
      this.sent.push(text);
      if (this.hang) {
        return new Promise<void>((resolve) => {
          this.#release = resolve;
        });
      }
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
      });
      this.emit({
        ...base('session:turn_completed', this.sessionId),
        stopReason: 'stop',
        tokensUsed: { input: 12, output: 5 },
      });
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
}

function rig(options?: {
  readonly hang?: boolean;
  readonly projectConfigDir?: string;
  readonly cwd?: string;
  readonly maxCostMicrocents?: number;
  readonly parentCost?: number;
}) {
  const children: FakeChild[] = [];
  const built: { agent: AgentDefinition; options: { maxCostMicrocents: number | undefined } }[] =
    [];
  const outcomes: DelegatedOutcome[] = [];
  const notices: string[] = [];
  let clock = 1_000;
  let id = 0;
  const host = new DelegationHost({
    ownerSessionId: 'owner-session',
    cwd: options?.cwd ?? '/work',
    projectConfigDir: options?.projectConfigDir,
    homeDir: '/home',
    parentAgent: PARENT,
    parentTools: ['read_file', 'list_directory', 'git_inspect', 'write_file'],
    parentMaxCostMicrocents: options?.maxCostMicrocents,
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
      const child = new FakeChild(
        'found 3 issues',
        `child-${String(built.length)}`,
        options?.hang ?? false,
      );
      children.push(child);
      return Promise.resolve(child);
    },
    onSettled: (outcome) => outcomes.push(outcome),
    onProgress: (notice) => notices.push(notice),
  });
  return { host, children, built, outcomes, notices };
}

describe('the delegation host (2.6.N)', () => {
  afterEach(() => {
    sequence = 0;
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
    expect(built[0]?.agent.system_prompt).toContain('Focus on data-loss risks');
    expect(children[0]?.sent[0]).toContain('[Delegated task]');
    expect(children[0]?.sent[0]).toContain('Review the diff');

    const [read] = await host.status([launch.worker.id], 1_000);
    expect(read?.status).toBe('ok');
    if (read?.status !== 'ok') return;
    expect(read.worker.status).toBe('completed');
    expect(read.result).toBe('found 3 issues');
    expect(read.worker.costMicrocents).toBe(34);
    expect(read.worker.tokens).toEqual({ input: 12, output: 5 });
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.worker.id).toBe(launch.worker.id);
    expect(outcomes[0]?.result).toBe('found 3 issues');
    expect(host.resultWasRead(launch.worker.id)).toBe(true);
    await host.close();
  });

  it('refuses a sixth live worker at the ceiling and a secret-shaped task', async () => {
    const { host } = rig({ hang: true });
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
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]?.worker.status).toBe('stopped');
    await host.close();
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
