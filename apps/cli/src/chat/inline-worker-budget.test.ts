import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createInMemoryEffectJournal } from '@relavium/core';
import type { LlmProvider } from '@relavium/llm';
import { describe, expect, it, vi } from 'vitest';

import { resolveConfig } from '../config/resolve.js';
import { createDelegationPort } from '../delegation/port.js';
import { createDelegationSessionFactory } from '../delegation/session.js';
import { noInstructions } from '../instructions/options.js';
import { buildChatSession, type BuiltChatSession } from './session-host.js';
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
      requestContext: 'none',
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
