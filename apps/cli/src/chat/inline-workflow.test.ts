import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  detectAndParse,
  fixedProjectWorkflow,
  type AdaptiveOccurrence,
  validateGeneratedArtifact,
  GeneratedPolicyError,
} from '@relavium/authoring';
import { WorkflowEngine } from '@relavium/core';
import {
  makeLlmError,
  ownUsageEvidence,
  type LlmProvider,
  type LlmRequest,
  type StreamChunk,
} from '@relavium/llm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as engineBuilder from '../engine/build-engine.js';
import { builtinSkill } from '../skills/builtin.js';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { listingTurn, scriptedResolver, stop, textTurn } from './test-support.js';
import { runInlineWorkflow } from './inline-workflow.js';
import type { InlineWorkflowDefinition } from './inline-activity.js';

const roots: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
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

function answer(
  text: string,
  finish: 'stop' | 'length' | 'content_filter' | 'unconfirmed',
): StreamChunk[] {
  return [
    { type: 'text_delta', text },
    {
      type: 'stop',
      stopReason: finish === 'unconfirmed' ? 'stop' : finish,
      ...(finish === 'unconfirmed' ? { unconfirmedStop: true } : {}),
      usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
    },
  ];
}

describe('an inline generated workflow', () => {
  it.each([
    'stop',
    'length',
    'content_filter',
    'unconfirmed',
    'blank',
    'blank-final',
    'omitted',
    'copied',
  ] as const)(
    'consumes a saved scout report only after a confirmed normal stop (%s)',
    async (finish) => {
      const { cwd, home } = root();
      mkdirSync(cwd);
      mkdirSync(home);
      const occurrence = (role: 'scout' | 'review'): AdaptiveOccurrence => ({
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        assignment: {
          id: role,
          role,
          instruction: 'Inspect the project',
          reason: 'Check coverage',
          tools: ['list_directory'],
          inputs: [{ id: 'root', path: '.', kind: 'directory' }],
          dependsOn: role === 'review' ? ['scout'] : [],
          covers: role === 'review' ? ['quality'] : [],
          optional: false,
          choice: { key: 'inherit' },
        },
      });
      const providerCalled = vi.fn();
      const cost = vi.fn();
      const result = await runInlineWorkflow({
        yaml: fixedProjectWorkflow('example', [occurrence('scout'), occurrence('review')]),
        inputs: { goal: 'Assess quality', assignment_1: 'Discover', assignment_2: 'Review' },
        parentTools: ['list_directory'],
        providers: scriptedResolver(
          [
            ...(finish === 'omitted' ? [] : [listingTurn('scout')]),
            finish === 'blank'
              ? textTurn(JSON.stringify({ report: '  \n  ' }))
              : answer(
                  '{"report":"source"}',
                  finish === 'blank-final' || finish === 'omitted' || finish === 'copied'
                    ? 'stop'
                    : finish,
                ),
            ...(finish === 'copied' ? [] : [listingTurn('review')]),
            textTurn(finish === 'blank-final' ? '{"report":"  "}' : '{"report":"checked"}'),
          ],
          'anthropic',
          providerCalled,
        ),
        workspaceDir: cwd,
        fsScopeTier: 'sandboxed',
        homeDir: home,
        parentSpentMicrocents: () => 0,
        onCost: cost,
      });
      const complete = finish === 'stop';
      expect(result.status).toBe(complete ? 'completed' : 'failed');
      const calls =
        complete || finish === 'blank-final'
          ? 4
          : finish === 'omitted'
            ? 1
            : finish === 'copied'
              ? 3
              : 2;
      expect(providerCalled).toHaveBeenCalledTimes(calls);
      expect(cost).toHaveBeenCalledTimes(calls);
      if (result.status === 'completed')
        expect(result.outputs).toEqual({ result: { report: 'checked' } });
      if (result.status === 'failed') {
        expect(result.summary?.find((row) => row.status === 'failed')).toMatchObject({
          nodeId:
            finish === 'copied'
              ? 'reader-2'
              : finish === 'blank'
                ? 'task-1'
                : finish === 'blank-final'
                  ? 'task-2'
                  : 'reader-1',
          status: 'failed',
          code: finish === 'content_filter' ? 'content_filter' : 'validation',
          retryable: false,
        });
        if (finish === 'copied' || finish === 'omitted')
          expect(result.reason).toContain('Required read missing');
        if (finish !== 'blank-final' && finish !== 'copied')
          expect(result.summary).toContainEqual(
            expect.objectContaining({ nodeId: 'reader-2', status: 'skipped' }),
          );
      }
    },
  );

  it.each([
    ['stop', '   '],
    ['length', 'partial'],
    ['content_filter', 'partial'],
    ['unconfirmed', 'partial'],
  ] as const)(
    'flags uncertain agent output without rewriting legacy YAML (%s)',
    async (finish, text) => {
      const { cwd, home } = root();
      const result = await runInlineWorkflow({
        yaml: WORKFLOW,
        providers: scriptedResolver([answer(text, finish)]),
        workspaceDir: cwd,
        fsScopeTier: 'sandboxed',
        homeDir: home,
        parentSpentMicrocents: () => 0,
      });
      expect(result.status).toBe('completed');
      if (result.status !== 'completed') return;
      expect(result.note).toContain('Check agent responses');
      expect(result.note).not.toContain('partial');
      expect(result.costComplete).toBe(true);
      expect(JSON.stringify(result.outputs)).toContain(text);
    },
  );

  it.each([
    ['0', 'integer', false],
    ['false', 'boolean', false],
    ['[]', 'array', false],
    ['{}', 'object', false],
    ['"  "', 'string', true],
    ['null', '"null"', true],
  ] as const)(
    'checks top-level structured delivery of %s against the receipt',
    async (text, type, warn) => {
      const { cwd, home } = root();
      const result = await runInlineWorkflow({
        yaml: WORKFLOW.replace(
          'agent_ref: reviewer',
          `agent_ref: reviewer, output_schema: { type: ${type} }`,
        ),
        providers: scriptedResolver([textTurn(text)]),
        workspaceDir: cwd,
        fsScopeTier: 'sandboxed',
        homeDir: home,
        parentSpentMicrocents: () => 0,
      });
      expect(result.status).toBe('completed');
      if (result.status !== 'completed') return;
      expect(result.note.includes('Check agent responses')).toBe(warn);
    },
  );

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
    expect(result.note).not.toContain('Check agent responses');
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
    expect(result.summary).toMatchObject([
      { nodeId: 'start', status: 'completed' },
      {
        nodeId: 'review',
        status: 'completed',
        attemptNumber: 1,
        evidence: {
          stage: 'generation',
          send: 'received',
          stopReason: 'stop',
          delivery: 'visible',
        },
      },
      { nodeId: 'result', status: 'completed' },
    ]);
    expect(JSON.stringify(result.outputs)).toContain('the inline answer');
  });

  it('keeps an atomic batch refusal separate from the skip it caused', async () => {
    const { cwd, home } = root();
    const batch: StreamChunk[] = [];
    for (let n = 0; n < 24; n++) {
      const id = 'read-' + String(n);
      batch.push(
        { type: 'tool_call_start', id, name: 'read_file' },
        { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify({ path: 'unchanged' }) },
        { type: 'tool_call_end', id },
      );
    }
    const result = await runInlineWorkflow({
      yaml: WORKFLOW.replace('tools: []', 'tools: [read_file]'),
      parentTools: ['read_file'],
      providers: scriptedResolver([[...batch, stop('tool_use')]]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
    });
    expect(result.status, result.status === 'refused' ? result.reason : '').toBe('failed');
    if (result.status !== 'failed') return;
    expect(result.summary?.[0]).toMatchObject({
      nodeId: 'review',
      status: 'failed',
      attemptNumber: 1,
      failure: 'initiating',
      retryable: false,
      code: 'turn_limit',
      evidence: { send: 'received', cause: 'response_call_limit' },
    });
    expect(result.summary).toContainEqual(
      expect.objectContaining({ nodeId: 'result', status: 'skipped' }),
    );
    expect(result.reason).toContain('review');
    expect(result.reason).toContain('smaller');
    expect(JSON.stringify(result.summary)).not.toContain('unchanged');
  });
  it.each([false, true])(
    'honors the parent stop at inline dispatch with budget %s',
    async (capped) => {
      for (const early of [true, false]) {
        const { cwd, home } = root();
        let held = early;
        const providerCalled = vi.fn();
        const pending = vi.fn();
        const settled = vi.fn();
        const result = await runInlineWorkflow({
          yaml: capped
            ? WORKFLOW.replace(
                '  agents:',
                '  budget: { max_cost_microcents: 100000000, on_exceed: fail }\n  agents:',
              )
            : WORKFLOW,
          providers: {
            ...scriptedResolver([textTurn('never')], 'anthropic', providerCalled),
            keyFor: () => {
              held = true;
              return 'test-key';
            },
          },
          workspaceDir: cwd,
          fsScopeTier: 'sandboxed',
          homeDir: home,
          parentSpentMicrocents: () => 0,
          usageStop: {
            stopped: () => held,
            hold: () => {
              held = true;
            },
          },
          onUsagePending: pending,
          onUsageDisposition: settled,
        });
        expect(providerCalled).not.toHaveBeenCalled();
        expect(result.status).toBe('failed');
        expect(settled).toHaveBeenCalledTimes(pending.mock.calls.length);
      }
    },
  );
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

  it.each([false, true])(
    'attributes a cancelled task to its actual cause (operator %s)',
    async (operator) => {
      const { cwd, home } = root();
      const controller = new AbortController();
      const error = makeLlmError({
        provider: 'anthropic',
        kind: 'cancelled',
        message: 'private failure',
      });
      const result = await runInlineWorkflow({
        yaml: WORKFLOW,
        providers: scriptedResolver([[{ type: 'error', error }]], 'anthropic', () => {
          if (operator) controller.abort();
        }),
        workspaceDir: cwd,
        fsScopeTier: 'sandboxed',
        homeDir: home,
        parentSpentMicrocents: () => 0,
        signal: controller.signal,
      });
      expect(result.status).toBe('failed');
      if (result.status !== 'failed') return;
      expect(result.reason).not.toContain('private failure');
      if (operator) {
        expect(result.cancelled).toBe(true);
        expect(result.summary?.some((row) => row.failure === 'initiating')).toBe(false);
        expect(result.summary?.find((row) => row.nodeId === 'review')).toMatchObject({
          stoppedBy: 'operator',
        });
        return;
      }
      expect(result.summary?.[0]).toMatchObject({
        nodeId: 'review',
        status: 'failed',
        failure: 'initiating',
        attemptNumber: 1,
        code: 'cancelled',
      });
      expect(result.reason).toContain('Task review (attempt 1)');
    },
  );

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
    expect(result).toMatchObject({ status: 'failed', failureClass: 'cancelled', cancelled: true });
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

  it('keeps an unpriced sibling visible when validation stops a parallel review', async () => {
    const { cwd, home } = root();
    const yaml = WORKFLOW.replace(
      '      tools: []',
      '      tools: []\n      output_schema: { type: object, required: [report], properties: { report: { type: string } } }',
    )
      .replace(
        '    - { id: result,',
        '    - { id: parallel, type: agent, agent_ref: reviewer }\n    - { id: result,',
      )
      .replace(
        '    - { from: review, to: result }',
        '    - { from: review, to: result }\n    - { from: start, to: parallel }\n    - { from: parallel, to: result }',
      );
    let secondStarted = () => {};
    const both = new Promise<void>((resolve) => {
      secondStarted = resolve;
    });
    let calls = 0;
    const provider: LlmProvider = {
      id: 'anthropic',
      supports: CHAT_TEXT_CAPABILITY_FLAGS,
      generate: () => {
        throw new Error('Expected streaming');
      },
      async *stream(request): AsyncGenerator<StreamChunk> {
        if (++calls === 1) {
          await both;
          yield* textTurn('{"report":false}');
          return;
        }
        const signal = request.signal;
        if (!signal) throw new Error('Missing sibling cancellation signal');
        const cancelled = new Promise<void>((resolve) => {
          if (signal.aborted) resolve();
          else signal.addEventListener('abort', resolve);
        });
        secondStarted();
        yield { type: 'text_delta', text: 'private fragment' };
        await cancelled;
        yield {
          type: 'error',
          error: makeLlmError({
            provider: 'anthropic',
            kind: 'cancelled',
            message: 'private error',
          }),
        };
      },
    };
    const pending = vi.fn();
    const cost = vi.fn();
    const commitment = vi.fn();
    const result = await runInlineWorkflow({
      yaml,
      providers: { resolveProvider: () => provider, keyFor: () => 'test-key' },
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentCapMicrocents: 100000000,
      parentSpentMicrocents: () => 0,
      onUsagePending: pending,
      onCost: cost,
      onCommitment: commitment,
    });
    expect(result.status).toBe('failed');
    if (result.status !== 'failed') return;
    expect(calls).toBe(2);
    expect(pending).toHaveBeenCalledTimes(2);
    expect(cost).toHaveBeenCalledOnce();
    expect(commitment).toHaveBeenCalledOnce();
    expect(result.costComplete).toBe(false);
    expect(result.usageComplete).toBe(false);
    expect(result.summary?.[0]).toMatchObject({ code: 'validation', failure: 'initiating' });
    expect(result.summary).toContainEqual(expect.objectContaining({ status: 'cancelled' }));
    expect(result.reason).not.toContain('private');
    expect(result.reason).toContain('Review /cost before retrying');
    expect(result.reason).toContain('usage unknown for 1 call');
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
    expect(result.status === 'completed' && result.note).toContain('usage unknown for 1 call');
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
      expect(result).toMatchObject({
        status: 'failed',
        failureClass: 'accounting',
        costComplete: false,
      });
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
    expect(result.failureClass).toBe('accounting');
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
    expect(result.failureClass).toBe('accounting');
    expect(result.reason).toContain('cost could not be recorded');
    expect(JSON.stringify(result)).not.toContain('private /path');
  });

  it.each([
    ['secret input', 'agents:', 'inputs: [{name: data, type: secret}]\n  agents:'],
    ['file input', 'agents:', 'inputs: [{name: data, type: file_path}]\n  agents:'],
    [
      'authored pattern',
      'agents:',
      "inputs: [{name: data, type: string, validation: {pattern: '^abc'}}]\n  agents:",
    ],
    ['output file', 'type: output', 'type: output, save_to: report.txt'],
    ['network', 'tools: []', 'tools: [http_request]'],
    ['write', 'tools: []', 'tools: [write_file]'],
    ['read outside the generated list', 'tools: []', 'tools: [git_status]'],
    ['node tool', 'agent_ref: reviewer', 'agent_ref: reviewer, tools: [write_file]'],
    ['media output', 'agent_ref: reviewer', 'agent_ref: reviewer, output_modalities: [image]'],
    [
      'nested node schema pattern',
      'agent_ref: reviewer',
      'agent_ref: reviewer, output_schema: {properties: {word: {pattern: literal}}}',
    ],
    ['run metadata', 'agent_ref: reviewer', "agent_ref: reviewer, prompt_template: '{{run.id}}'"],
    [
      'context reference',
      'agent_ref: reviewer',
      "agent_ref: reviewer, prompt_template: '{{ctx.notes}}'",
    ],
    ['command', 'tools: []', 'tools: [run_command]'],
    ['MCP', 'tools: []', 'tools: []\n      mcp_servers: [{ref: fixture}]'],
    ['automatic trigger', 'agents:', 'trigger: {type: schedule, schedule: daily}\n  agents:'],
    ['tool policy', 'agents:', 'tools: {allowedDomains: [example.com]}\n  agents:'],
    ['agent reference', '- id: reviewer', '- $ref: external.agent.yaml\n    - id: reviewer'],
    [
      'template filter',
      'agent_ref: reviewer',
      "agent_ref: reviewer, prompt_template: '{{ inputs.text | trim }}'",
    ],
    ['context', 'agents:', 'context: [{key: notes, value: text}]\n  agents:'],
  ])('rejects %s at generated validation and before any inline work', async (_label, from, to) => {
    const { cwd, home } = root();
    const build = vi.spyOn(engineBuilder, 'buildEngine');
    const yaml = WORKFLOW.replace(from, to);
    const parsed = detectAndParse(yaml, 'test', 'example.relavium.yaml');
    expect(() => validateGeneratedArtifact(parsed)).toThrow(GeneratedPolicyError);
    const called = vi.fn();
    const onStart = vi.fn();
    const result = await runInlineWorkflow({
      yaml,
      providers: scriptedResolver([], 'anthropic', called),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      onStart,
    });
    expect(result.status).toBe('refused');
    expect(build).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();
    expect(called).not.toHaveBeenCalled();
  });

  it('permits a saved review gate but refuses it before an inline start', async () => {
    const { cwd, home } = root();
    const build = vi.spyOn(engineBuilder, 'buildEngine');
    const gated = WORKFLOW.replace(
      '    - { id: result, type: output }',
      '    - { id: gate, type: human_gate, gate_type: review }\n    - { id: result, type: output }',
    ).replace(
      '    - { from: review, to: result }',
      '    - { from: review, to: gate }\n    - { from: gate, to: result }',
    );
    expect(validateGeneratedArtifact(detectAndParse(gated, 'gate', 'gate.relavium.yaml'))).toEqual(
      [],
    );
    const onStart = vi.fn();
    const result = await runInlineWorkflow({
      yaml: gated,
      providers: scriptedResolver([]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      onStart,
    });
    expect(result.status).toBe('refused');
    if (result.status === 'refused') expect(result.reason).toContain('human gate');
    expect(build).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();
  });

  it('declines a new run when the parent has no remaining budget', async () => {
    const { cwd, home } = root();
    const build = vi.spyOn(engineBuilder, 'buildEngine');
    const result = await runInlineWorkflow({
      yaml: WORKFLOW,
      providers: scriptedResolver([]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentCapMicrocents: 100,
      parentSpentMicrocents: () => 100,
    });
    expect(result).toMatchObject({ status: 'refused', failureClass: 'budget' });
    if (result.status === 'refused') expect(result.reason).toContain('budget');
    expect(build).not.toHaveBeenCalled();
  });

  it('classifies an admitted workflow stopped by the remaining budget', async () => {
    const { cwd, home } = root();
    const result = await runInlineWorkflow({
      yaml: WORKFLOW,
      providers: scriptedResolver([textTurn('not sent')]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentCapMicrocents: 100,
      parentSpentMicrocents: () => 99,
    });
    expect(result).toMatchObject({ status: 'failed', failureClass: 'budget' });
    if (result.status === 'failed')
      expect(result.summary).toContainEqual(expect.objectContaining({ code: 'budget_exceeded' }));
  });

  it('keeps an unreadable parent ledger private and refuses before building', async () => {
    const { cwd, home } = root();
    const build = vi.spyOn(engineBuilder, 'buildEngine');
    const result = await runInlineWorkflow({
      yaml: WORKFLOW,
      providers: scriptedResolver([]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => {
        throw new Error('private /path/to/history.db');
      },
    });
    expect(result).toMatchObject({ status: 'refused', failureClass: 'accounting' });
    expect(JSON.stringify(result)).not.toContain('private /path');
    expect(build).not.toHaveBeenCalled();
  });

  it('keeps a budget pause distinct from an ordinary workflow pause', async () => {
    const { cwd, home } = root();
    // The inline policy normally forces fail. Exercise a host returning a budget gate.
    const spy = vi.spyOn(WorkflowEngine.prototype, 'start');
    spy.mockImplementationOnce(function (this: WorkflowEngine, input) {
      spy.mockRestore();
      return this.start({
        ...input,
        workflow: {
          ...input.workflow,
          workflow: {
            ...input.workflow.workflow,
            budget: { max_cost_microcents: 1, on_exceed: 'pause_for_approval' },
          },
        },
      });
    });
    const result = await runInlineWorkflow({
      yaml: WORKFLOW,
      providers: scriptedResolver([]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
    });
    expect(result).toMatchObject({ status: 'failed', failureClass: 'budget' });
    if (result.status === 'failed') expect(result.reason).toContain('would exceed');
  });

  it('does not infer a read grant from an absent parent offer', async () => {
    const { cwd, home } = root();
    const onStart = vi.fn();
    const result = await runInlineWorkflow({
      yaml: WORKFLOW.replace('tools: []', 'tools: [read_file]'),
      providers: scriptedResolver([textTurn('unexpected')]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      onStart,
    });
    expect(result.status).toBe('refused');
    if (result.status === 'refused') expect(result.reason).toContain('read_file');
    expect(onStart).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['wrong type', { text: 10 }],
    ['extra', { text: 'example', extra: 'fixture-value' }],
  ] as const)('refuses %s inputs without announcing a run', async (_label, inputs) => {
    const { cwd, home } = root();
    const onStart = vi.fn();
    const called = vi.fn();
    const result = await runInlineWorkflow({
      yaml: WORKFLOW.replace(
        '  agents:',
        '  inputs: [{name: text, type: string, required: true}]\n  agents:',
      ),
      inputs,
      providers: scriptedResolver([], 'anthropic', called),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      onStart,
    });
    expect(result.status).toBe('refused');
    if (result.status === 'refused') expect(result.reason).toContain('input');
    expect(JSON.stringify(result)).not.toContain('fixture-value');
    expect(called).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();
  });
});

function yamlBlocks(markdown: string): string[] {
  return [...markdown.matchAll(/~~~yaml\n([\s\S]*?)~~~/gu)].map((match) => match[1] ?? '');
}

describe('the built-in workflow-authoring skill on the inline host', () => {
  const skill = builtinSkill('workflow-authoring');
  if (!skill) throw new Error('Missing workflow-authoring skill');
  const examples = yamlBlocks(skill.manifest + '\n' + (skill.helpers['examples.md'] ?? ''));

  it('runs every complete example with explicit input and no tool grants', async () => {
    const ids: string[] = [];
    for (const yaml of examples) {
      const { cwd, home } = root();
      const result = await runInlineWorkflow({
        yaml,
        inputs: { text: 'example topic' },
        parentTools: [],
        providers: scriptedResolver([textTurn('answer'), textTurn('answer'), textTurn('answer')]),
        workspaceDir: cwd,
        fsScopeTier: 'sandboxed',
        homeDir: home,
        parentSpentMicrocents: () => 0,
      });
      if (result.status !== 'completed') throw new Error('Expected the example to complete');
      expect(result.note).not.toContain('Check agent responses');
      expect(JSON.stringify(result.outputs)).toContain('answer');
      ids.push(result.workflowId);
    }
    expect(ids).toEqual(['short-summary', 'short-summary', 'two-perspectives', 'triage']);
  });

  it('runs the reference fragments together with a narrowed read grant', async () => {
    const sections = yamlBlocks(skill.helpers['reference.md'] ?? '');
    expect(sections.map((section) => section.split('\n')[0])).toEqual([
      'inputs:',
      'agents:',
      'edges:',
    ]);
    const yaml = [
      "schema_version: '1.0'",
      'workflow:',
      '  id: reference',
      ...sections.flatMap((section) =>
        section
          .trimEnd()
          .split('\n')
          .map((line) => '  ' + line),
      ),
      '  nodes:',
      '    - { id: start, type: input }',
      "    - { id: first, type: agent, agent_ref: researcher, tools: [read_file], prompt_template: '{{inputs.text}}' }",
      '    - { id: result, type: output }',
    ].join('\n');
    expect(validateGeneratedArtifact(detectAndParse(yaml, 'guide', 'guide.relavium.yaml'))).toEqual(
      [],
    );
    const { cwd, home } = root();
    const build = vi.spyOn(engineBuilder, 'buildEngine');
    const offered: string[][] = [];
    const result = await runInlineWorkflow({
      yaml,
      inputs: { text: 'fixture', count: 2, include_details: true, patch: 'example diff' },
      parentTools: ['read_file', 'search_files', 'list_directory', 'write_file'],
      providers: scriptedResolver([textTurn('read')], 'anthropic', (request) => {
        offered.push(request.tools?.map((tool) => tool.name) ?? []);
      }),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
    });
    expect(result.status, JSON.stringify(result)).toBe('completed');
    expect(build.mock.calls[0]?.[0]?.toolProfile).toBe('chat-read-only');
    expect(offered).toEqual([['read_file']]);
  });
});

it.each([
  { reads: false, ref: false },
  { reads: true, ref: false },
  { reads: false, ref: true },
  { reads: true, ref: true },
])('keeps fixed prompts separate $reads $ref', async ({ reads, ref }) => {
  const { cwd: path, home } = root();
  mkdirSync(path);
  mkdirSync(home, { mode: 0o700 });
  const cwd = realpathSync(path);
  for (const i of ['1', '2', '3']) writeFileSync(join(cwd, i + '.md'), 'FIXED_RAW_' + i);
  const round: StreamChunk[] = [];
  for (const id of ['1', '2', '3'])
    round.push(
      { type: 'tool_call_start', id, name: 'read_file' },
      { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify({ path: id + '.md' }) },
      { type: 'tool_call_end', id },
    );
  round.push(stop('tool_use'));
  const yaml = WORKFLOW.replace('tools: []', reads ? 'tools: [read_file]' : 'tools: []')
    .replace(
      'agent_ref: reviewer }',
      'agent_ref: reviewer, tools: ' +
        (reads ? '[read_file]' : '[]') +
        ", prompt_template: 'FIRST_JOB' }\n    - { id: later, type: agent, agent_ref: reviewer, prompt_template: 'SECOND_JOB " +
        (ref ? '{{run.outputs["review"]}}' : '') +
        "' }",
    )
    .replace(
      'from: review, to: result',
      'from: review, to: later }\n    - { from: later, to: result',
    );
  const requests: LlmRequest[] = [];
  const result = await runInlineWorkflow({
    yaml,
    providers: scriptedResolver(
      [...(reads ? [round] : []), textTurn('FIRST_REPORT'), textTurn('Done')],
      'anthropic',
      (r) => {
        requests.push(r);
      },
    ),
    workspaceDir: cwd,
    fsScopeTier: 'sandboxed',
    homeDir: home,
    parentSpentMicrocents: () => 0,
    parentTools: ['read_file'],
  });
  expect(result.status).toBe('completed');
  expect(requests).toHaveLength(reads ? 3 : 2);
  const final = requests.at(-1);
  expect(final?.messages.map((m) => m.role)).toEqual(['user']);
  const wire = JSON.stringify(final?.messages);
  expect(wire).toContain('SECOND_JOB');
  expect(wire.includes('FIRST_REPORT')).toBe(ref);
  expect(wire).not.toContain('FIRST_JOB');
  expect(wire).not.toContain('FIXED_RAW_');
  if (reads) expect(JSON.stringify(requests[1]?.messages)).toContain('FIXED_RAW_3');
});
