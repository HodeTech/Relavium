import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createSessionUsageStore } from '@relavium/db';
import { WorkflowEngine, createInMemoryEffectJournal } from '@relavium/core';
import type { LlmProvider } from '@relavium/llm';
import { describe, expect, it, vi } from 'vitest';

import { loadChatConfig } from '../config/load.js';
import { resolveConfig } from '../config/resolve.js';
import { createDelegationPort } from '../delegation/port.js';
import { createDelegationSessionFactory } from '../delegation/session.js';
import { openSessionStore } from '../history/session-open.js';
import { createSessionPersister } from './persister.js';
import { noInstructions } from '../instructions/options.js';
import {
  buildChatSession,
  type BuiltChatSession,
  type SessionUsageWriter,
} from './session-host.js';
import { createStartingModeRuntime } from './starting-mode.js';
import { scriptedProvider, stop, textTurn } from './test-support.js';

const workflow = `schema_version: '1.0'
workflow:
  id: inline-accounting
  agents:
    - id: reviewer
      provider: anthropic
      model: claude-sonnet-4-6
      max_tokens: 4096
      system_prompt: Review the supplied description.
      tools: []
  nodes:
    - { id: start, type: input }
    - { id: review, type: agent, agent_ref: reviewer }
    - { id: result, type: output }
  edges:
    - { from: start, to: review }
    - { from: review, to: result }
`;

function interactiveRoot(cwd: string) {
  const { startingMode } = createStartingModeRuntime(
    loadChatConfig({ cwd, home: cwd }),
    true,
  ).forBuild(cwd);
  return { requestContext: 'chat' as const, startingMode };
}

function gate() {
  let release = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

// Hold the first nested provider call open until the other session finishes its turn. Both
// requests fit separately, each could spend over 5.8M microcents before a receipt is available.
async function overlap(
  first: 'inline' | 'worker',
  capacity: number,
  onExceed: 'fail' | 'pause_for_approval' = 'fail',
) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-inline-worker-budget-')));
  const started = gate();
  const finish = gate();
  const calls: string[] = [];
  const charged: string[] = [];
  const workerResults: string[] = [];
  const inlineResults: string[] = [];
  const sessions: BuiltChatSession[] = [];
  let sentWorkflow = false;
  const provider: LlmProvider = {
    ...scriptedProvider([]),
    async *stream(request) {
      if (request.maxTokens === 256) {
        if (sentWorkflow) {
          yield* textTurn('Summary.');
          return;
        }
        sentWorkflow = true;
        const id = 'call-inline';
        yield { type: 'tool_call_start', id, name: 'run_workflow' };
        yield { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify({ yaml: workflow }) };
        yield { type: 'tool_call_end', id };
        yield stop('tool_use');
        return;
      }
      const caller = request.maxTokens === 4096 ? 'inline' : 'worker';
      calls.push(caller);
      if (caller === first) {
        started.release();
        await finish.promise;
      }
      yield { type: 'text_delta', text: 'Review.' };
      yield {
        type: 'stop',
        stopReason: 'stop',
        usage: { kind: 'complete', usage: { inputTokens: 5, outputTokens: 3900 } },
      };
    },
  };
  const common = {
    cwd,
    projectConfigDir: undefined,
    providers: { resolveProvider: () => provider, keyFor: () => 'test-key' },
    now: Date.now,
    uuid: randomUUID,
    chat: {
      ...resolveConfig({}).chat,
      defaultProvider: 'anthropic',
      defaultModel: 'claude-sonnet-4-6',
      maxCostMicrocents: capacity,
      onExceed,
      maxTokens: 256,
    },
  };
  try {
    const root = await buildChatSession({
      ...common,
      ...interactiveRoot(cwd),
      instructions: noInstructions,
      agentRef: undefined,
      outputStoreFactory: () => Promise.resolve(undefined),
      operatorHomeDir: cwd,
      delegation: createDelegationPort().delegates,
    });
    sessions.push(root);
    let turn = 0;
    let ordinal = 0;
    let total = 0;
    root.attachEffectJournal((correlation) => createInMemoryEffectJournal(correlation));
    root.attachEffectTurnAllocator(() => ++turn);
    root.attachUsageWriter({
      initialCoverage: () => undefined,
      readSnapshot: () => ({
        cumulativeCostMicrocents: total,
        cumulativeUnpricedCalls: 0,
        usageCoverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
      }),
      begin: (draft) =>
        Promise.resolve({
          producerId: 'test',
          ordinal: ++ordinal,
          dispatchId: draft.nodeId,
          round: draft.round,
          chainAttempt: draft.chainAttempt,
        }),
      disposition: () => undefined,
      record: (draft) => {
        total += draft.costMicrocents;
        charged.push(draft.nodeId);
      },
    });
    root.handle.subscribe((event) => {
      if (event.type === 'agent:tool_result') inlineResults.push(event.outputSummary ?? '');
    });
    const buildWorker = createDelegationSessionFactory({
      ...common,
      buildSession: buildChatSession,
      parentUsage: root.delegatedUsage,
      homeDir: cwd,
    });
    const worker = await buildWorker(
      {
        id: 'worker',
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        max_tokens: 4000,
        system_prompt: 'Read.',
      },
      { maxCostMicrocents: undefined, onListenerError: vi.fn() },
    );
    sessions.push(worker);
    worker.handle.subscribe((event) => {
      if (event.type === 'session:turn_completed')
        workerResults.push(event.error?.code ?? event.stopReason);
    });
    root.session.start();
    worker.session.start();
    const inlineCall = () => root.session.sendMessage('Run the workflow.');
    const workerCall = () => worker.session.sendMessage('Review.');
    const firstTurn = first === 'inline' ? inlineCall() : workerCall();
    await Promise.race([started.promise, firstTurn]);
    await (first === 'inline' ? workerCall() : inlineCall());
    finish.release();
    await firstTurn;
    expect(root.governor?.realizedCostMicrocents).toBe(total);
    expect(total).toBeLessThanOrEqual(capacity);
    return {
      calls,
      charged,
      workerResults,
      inlineResults,
      inlineRun: root.inlineWorkflows?.list()[0],
    };
  } finally {
    finish.release();
    for (const built of sessions.reverse()) {
      built.session.cancel();
      await built.whenHostSafeToClose();
      await built.closeMcp?.();
      await built.closeOutputStore?.();
    }
    rmSync(cwd, { recursive: true, force: true });
  }
}

describe('the root session owns concurrent inline and delegated admissions (ADR-0214)', () => {
  it.each(['fail', 'pause_for_approval'] as const)(
    'refuses an inline request while the worker holds the remaining capacity (%s)',
    async (policy) => {
      const result = await overlap('worker', 9_000_000, policy);
      expect(result.calls).toEqual(['worker']);
      expect(result.workerResults).toEqual(['stop']);
      expect(result.inlineResults[0]).toBe('Workflow failed');
      expect(result.inlineRun?.status).toBe('failed');
      expect(result.inlineRun?.reason).toMatch(/budget/i);
      expect(result.charged).not.toContain('inline:review');
    },
  );

  it('refuses a worker while the inline request holds the remaining capacity', async () => {
    const result = await overlap('inline', 9_000_000);
    expect(result.calls).toEqual(['inline']);
    expect(result.workerResults).toEqual(['budget_exceeded']);
    expect(result.charged).not.toContain('worker');
    expect(result.charged).toContain('inline:review');
  });

  it('admits and charges both requests once when both fit', async () => {
    const result = await overlap('worker', 18_000_000);
    expect(result.calls).toEqual(['worker', 'inline']);
    expect(result.charged.filter((node) => node === 'inline:review' || node === 'worker')).toEqual([
      'inline:review',
      'worker',
    ]);
  });
});

it('settles a cancelled inline call during departure against its original parent receipt', async () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-inline-late-')));
  const opened = openSessionStore(cwd);
  const started = gate();
  const finish = gate();
  let requested = false;
  const provider: LlmProvider = {
    ...scriptedProvider([]),
    async *stream(request) {
      if (request.maxTokens === 4096) {
        started.release();
        await finish.promise;
        yield stop();
      } else if (!requested) {
        requested = true;
        const id = 'call-inline';
        yield { type: 'tool_call_start', id, name: 'run_workflow' };
        yield { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify({ yaml: workflow }) };
        yield { type: 'tool_call_end', id };
        yield stop('tool_use');
      } else yield* textTurn('Summary.');
    },
  };
  const parent = await buildChatSession({
    cwd,
    projectConfigDir: undefined,
    providers: { resolveProvider: () => provider, keyFor: () => 'test-key' },
    now: Date.now,
    uuid: randomUUID,
    chat: {
      ...resolveConfig({}).chat,
      defaultProvider: 'anthropic',
      defaultModel: 'claude-sonnet-4-6',
      maxTokens: 256,
      maxCostMicrocents: 20_000_000,
      onExceed: 'fail',
    },
    ...interactiveRoot(cwd),
    instructions: noInstructions,
    agentRef: undefined,
    outputStoreFactory: () => Promise.resolve(undefined),
    operatorHomeDir: cwd,
    delegation: createDelegationPort().delegates,
  });
  const dispositions: Parameters<SessionUsageWriter['disposition']>[0][] = [];
  const charges: Parameters<SessionUsageWriter['record']>[0][] = [];
  const persistence = createSessionPersister({
    store: opened.store,
    usageStore: createSessionUsageStore(opened.db),
    mode: 'fresh',
    sessionId: parent.sessionId,
    agent: parent.agent,
    context: parent.context,
    handle: parent.handle,
    governor: parent.governor,
    attachUsageWriter: (writer) =>
      parent.attachUsageWriter({
        ...writer,
        disposition: (draft) => {
          dispositions.push(draft);
          return writer.disposition(draft);
        },
        record: (draft, cumulative) => {
          if (draft.nodeId === 'inline:review') charges.push(draft);
          return writer.record(draft, cumulative);
        },
      }),
    attachDurabilityProbe: parent.attachDurabilityProbe,
    attachEffectTurnAllocator: parent.attachEffectTurnAllocator,
    now: Date.now,
    uuid: randomUUID,
  });
  const read = () => opened.store.loadSessionCostBreakdown(parent.sessionId);
  let atDeparture: ReturnType<typeof read> | undefined;
  const spy = vi.spyOn(WorkflowEngine.prototype, 'start');
  spy.mockImplementationOnce(function (this: WorkflowEngine, input) {
    spy.mockRestore();
    const handle = this.start(input);
    return {
      ...handle,
      depart: async () => {
        const closing = handle.depart();
        atDeparture = read();
        finish.release();
        return closing;
      },
    };
  });
  try {
    persistence.start();
    parent.session.start();
    const input = 'Run a workflow.';
    persistence.beginUserTurn(input);
    const turn = parent.session.sendMessage(input);
    await Promise.race([turn, started.promise]);
    const run = parent.inlineWorkflows?.list()[0];
    if (!run || run.status !== 'running') throw new Error('Expected a running inline workflow');
    expect(parent.inlineWorkflows?.stop(run.id)).toBe(true);
    await turn;
    expect(dispositions).toMatchObject([
      {
        nodeId: 'inline:review',
        receiptPending: true,
        disposition: { kind: 'incomplete' },
      },
    ]);
    expect(atDeparture?.coverage).toMatchObject({ unknownCalls: 1, pendingInvocations: 0 });
    expect(charges).toHaveLength(1);
    expect(charges[0]?.invocation).toBe(dispositions[0]?.invocation);
    expect(parent.inlineWorkflows?.list()).toMatchObject([
      {
        status: 'cancelled',
        costComplete: true,
        usageComplete: true,
        tokens: { input: 10, output: 5 },
      },
    ]);
    const after = read();
    expect(after.coverage).toEqual({ unverified: false, unknownCalls: 0, pendingInvocations: 0 });
    expect(after.rows).toMatchObject([{ inputTokens: 30, outputTokens: 15 }]);
    expect(after.totalCostMicrocents).toBe(parent.governor?.realizedCostMicrocents);
  } finally {
    finish.release();
    spy.mockRestore();
    parent.session.cancel();
    await parent.whenHostSafeToClose();
    await parent.closeMcp?.();
    await parent.closeOutputStore?.();
    persistence.close();
    opened.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
