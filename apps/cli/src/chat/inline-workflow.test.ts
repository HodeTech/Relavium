import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { WorkflowEngine } from '@relavium/core';
import { ownUsageEvidence, type LlmProvider, type StreamChunk } from '@relavium/llm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { scriptedResolver, stop, textTurn } from './test-support.js';
import { runInlineWorkflow } from './inline-workflow.js';
import type { InlineWorkflowDefinition } from './inline-activity.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function root(): { readonly cwd: string; readonly home: string } {
  const base = mkdtempSync(join(tmpdir(), 'relavium-inline-workflow-'));
  roots.push(base);
  return { cwd: join(base, 'project'), home: join(base, 'operator') };
}

const WORKFLOW = `schema_version: '1.0'
workflow:
  id: inline-review
  agents:
    - id: reviewer
      provider: anthropic
      model: claude-sonnet-4-6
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

describe('an inline generated workflow', () => {
  it('runs inside the turn and returns its output and node summary', async () => {
    const { cwd, home } = root();
    const nodes: string[] = [];
    const started: string[] = [];
    let definition: InlineWorkflowDefinition | undefined;
    const result = await runInlineWorkflow({
      yaml: WORKFLOW,
      providers: scriptedResolver([textTurn('the inline answer')]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      onStart: (workflowId, value) => {
        started.push(workflowId);
        definition = value;
      },
      onNode: (nodeId) => nodes.push(nodeId),
    });
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') return;
    expect(result.costComplete).toBe(true);
    expect(result.note).not.toContain('unverified');
    expect(started).toEqual(['inline-review']);
    expect(nodes).toEqual(expect.arrayContaining(['start', 'review', 'result']));
    expect(result.workflowId).toBe('inline-review');
    expect(definition?.agents).toEqual([
      {
        id: 'reviewer',
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        tools: [],
      },
    ]);
    expect(definition?.nodes.map((node) => node.id)).toEqual(['start', 'review', 'result']);
    expect(definition?.edgeCount).toBe(2);
    expect(result.summary).toEqual(
      expect.arrayContaining([
        { nodeId: 'start', status: 'completed' },
        { nodeId: 'review', status: 'completed' },
        { nodeId: 'result', status: 'completed' },
      ]),
    );
    expect(JSON.stringify(result.outputs)).toContain('the inline answer');
  });

  it('waits for the parent usage acknowledgement before invoking a provider', async () => {
    const { cwd, home } = root();
    const providerCalled = vi.fn();
    let notifyPending = () => {};
    let acknowledge = () => {};
    const pending = new Promise<void>((resolve) => {
      notifyPending = resolve;
    });
    const acknowledged = new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    const run = runInlineWorkflow({
      yaml: WORKFLOW,
      providers: scriptedResolver([textTurn('inline answer')], 'anthropic', providerCalled),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      onUsagePending: () => {
        notifyPending();
        return acknowledged;
      },
    });
    await pending;
    try {
      expect(providerCalled).not.toHaveBeenCalled();
    } finally {
      acknowledge();
    }
    await expect(run).resolves.toMatchObject({ status: 'completed' });
    expect(providerCalled).toHaveBeenCalledOnce();
  });

  it('refuses a tool this chat does not offer, and runs when it does', async () => {
    const { cwd, home } = root();
    const yaml = WORKFLOW.replace('tools: []', 'tools: [read_file]');
    const refused = await runInlineWorkflow({
      yaml,
      providers: scriptedResolver([]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      parentTools: ['git_status'],
    });
    expect(refused.status).toBe('refused');
    if (refused.status !== 'refused') return;
    expect(refused.reason).toContain('read_file');

    const allowed = await runInlineWorkflow({
      yaml,
      providers: scriptedResolver([textTurn('read the file')]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      parentTools: ['read_file'],
    });
    expect(allowed.status).toBe('completed');
  });

  it('marks a pre-start abort as cancelled rather than as an execution failure', async () => {
    const { cwd, home } = root();
    const controller = new AbortController();
    controller.abort();
    const result = await runInlineWorkflow({
      yaml: WORKFLOW,
      providers: scriptedResolver([]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      signal: controller.signal,
    });
    expect(result).toMatchObject({ status: 'failed', cancelled: true });
  });

  it('returns the cost already paid before a timeout, not zero', async () => {
    vi.useFakeTimers();
    try {
      const { cwd, home } = root();
      let calls = 0;
      let secondStarted: () => void = () => undefined;
      const started = new Promise<void>((resolve) => {
        secondStarted = resolve;
      });
      let releaseSecond: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        releaseSecond = resolve;
      });
      const provider: LlmProvider = {
        id: 'anthropic',
        supports: CHAT_TEXT_CAPABILITY_FLAGS,
        generate: () => {
          throw new Error('the inline path streams');
        },
        stream: () => {
          calls += 1;
          return (async function* (): AsyncGenerator<StreamChunk> {
            if (calls === 1) {
              for (const chunk of textTurn('paid work')) yield chunk;
              return;
            }
            yield { type: 'text_delta', text: 'still working' };
            secondStarted();
            await gate;
            yield stop('stop');
          })();
        },
      };
      const workflow = `schema_version: '1.0'
workflow:
  id: inline-timeout
  timeout_ms: 100
  agents:
    - id: reviewer
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Review the supplied description.
      tools: []
  nodes:
    - { id: start, type: input }
    - { id: first, type: agent, agent_ref: reviewer }
    - { id: second, type: agent, agent_ref: reviewer }
    - { id: result, type: output }
  edges:
    - { from: start, to: first }
    - { from: first, to: second }
    - { from: second, to: result }
`;
      const pending = runInlineWorkflow({
        yaml: workflow,
        providers: {
          resolveProvider: (requested) => (requested === 'anthropic' ? provider : undefined),
          keyFor: () => 'test-key',
        },
        workspaceDir: cwd,
        fsScopeTier: 'sandboxed',
        homeDir: home,
        parentSpentMicrocents: () => 0,
      });
      await started;
      await vi.advanceTimersByTimeAsync(100);
      releaseSecond();
      const result = await pending;
      expect(result.status).toBe('failed');
      if (result.status !== 'failed') return;
      expect(result.reason).toContain('time limit');
      expect(result.costMicrocents).toBeGreaterThan(0);
      expect(result.tokens?.input).toBeGreaterThan(0);
      expect(result.tokens?.output).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves a partial receipt without claiming a known total', async () => {
    const { cwd, home } = root();
    const usage = ownUsageEvidence({
      kind: 'partial',
      reason: 'missing_fields',
      known: { inputTokens: 37 },
    });
    const result = await runInlineWorkflow({
      yaml: WORKFLOW,
      providers: scriptedResolver([
        [
          { type: 'text_delta', text: 'partial' },
          { type: 'stop', stopReason: 'stop', usage },
        ],
      ]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
    });
    expect(result).toMatchObject({
      costComplete: false,
      usageComplete: false,
      tokens: { input: 37, output: 0 },
    });
  });

  it('keeps outputs but reports uncertain money durability at host departure', async () => {
    const { cwd, home } = root();
    const spy = vi.spyOn(WorkflowEngine.prototype, 'start');
    spy.mockImplementationOnce(function (this: WorkflowEngine, input) {
      spy.mockRestore();
      const handle = this.start(input);
      return {
        ...handle,
        depart: async () => {
          await handle.depart();
          return { kind: 'closed', moneyDurability: 'uncertain', effectNeedsAttention: false };
        },
      };
    });
    try {
      const result = await runInlineWorkflow({
        yaml: WORKFLOW,
        providers: scriptedResolver([textTurn('answer')]),
        workspaceDir: cwd,
        fsScopeTier: 'sandboxed',
        homeDir: home,
        parentSpentMicrocents: () => 0,
      });
      expect(result).toMatchObject({ status: 'failed', costComplete: false });
      if (result.status !== 'failed') throw new Error('Missing cost error');
      expect(result.reason).toContain('could not verify the final cost record');
      expect(result.partialOutputs).toBeDefined();
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps completed outputs but marks both totals unverified when departure fails', async () => {
    const { cwd, home } = root();
    const onListenerError = vi.fn();
    const spy = vi.spyOn(WorkflowEngine.prototype, 'start');
    spy.mockImplementationOnce(function (this: WorkflowEngine, input) {
      spy.mockRestore();
      const handle = this.start(input);
      return {
        ...handle,
        depart: async () => {
          await handle.depart();
          throw new Error('private /path/to/history.db');
        },
      };
    });
    try {
      const result = await runInlineWorkflow({
        yaml: WORKFLOW,
        providers: scriptedResolver([textTurn('answer')]),
        workspaceDir: cwd,
        fsScopeTier: 'sandboxed',
        homeDir: home,
        parentSpentMicrocents: () => 0,
        onListenerError,
      });
      if (result.status !== 'completed') throw new Error('Expected a completed workflow');
      expect(result.costComplete).toBe(false);
      expect(result.usageComplete).toBe(false);
      expect(JSON.stringify(result.outputs)).toContain('answer');
      expect(result.note).toContain('Cleanup could not be confirmed');
      expect(onListenerError).toHaveBeenCalledOnce();
      expect(JSON.stringify([result, onListenerError.mock.calls])).not.toContain('private /path');
    } finally {
      spy.mockRestore();
    }
  });

  it('does not report a clean completion when the parent cost write rejects', async () => {
    const { cwd, home } = root();
    const result = await runInlineWorkflow({
      yaml: WORKFLOW,
      providers: scriptedResolver([textTurn('the inline answer')]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      onCost: () => Promise.reject(new Error('private /path/to/history.db')),
    });
    expect(result.status).toBe('failed');
    if (result.status !== 'failed') return;
    expect(result.cancelled).toBeUndefined();
    expect(result.reason).toContain('cost could not be recorded');
    expect(JSON.stringify(result)).not.toContain('private /path');
  });

  it('does not report a clean completion when a parent commitment write rejects', async () => {
    const { cwd, home } = root();
    const withBudget = WORKFLOW.replace(
      '  agents:',
      '  budget: { max_cost_microcents: 100000000, on_exceed: fail }\n  agents:',
    );
    const missingUsage: StreamChunk[] = [
      { type: 'text_delta', text: 'no usage' },
      {
        type: 'stop',
        stopReason: 'stop',
        usage: ownUsageEvidence({ kind: 'missing', reason: 'not_reported' }),
      },
    ];
    const result = await runInlineWorkflow({
      yaml: withBudget,
      providers: scriptedResolver([missingUsage]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      onCommitment: () => Promise.reject(new Error('private /path/to/history.db')),
    });
    expect(result.status, result.status === 'refused' ? result.reason : '').toBe('failed');
    if (result.status !== 'failed') return;
    expect(result.cancelled).toBeUndefined();
    expect(result.reason).toContain('cost could not be recorded');
    expect(JSON.stringify(result)).not.toContain('private /path');
  });

  it('refuses an effectful grant and a human gate before building an engine', async () => {
    const { cwd, home } = root();
    const gated = WORKFLOW.replace(
      '    - { id: result, type: output }',
      '    - { id: gate, type: human_gate, gate_type: review }\n    - { id: result, type: output }',
    ).replace(
      '    - { from: review, to: result }',
      '    - { from: review, to: gate }\n    - { from: gate, to: result }',
    );
    for (const yaml of [WORKFLOW.replace('tools: []', 'tools: [write_file]'), gated]) {
      const result = await runInlineWorkflow({
        yaml,
        providers: scriptedResolver([]),
        workspaceDir: cwd,
        fsScopeTier: 'sandboxed',
        homeDir: home,
        parentSpentMicrocents: () => 0,
      });
      expect(result.status).toBe('refused');
    }
  });
});
