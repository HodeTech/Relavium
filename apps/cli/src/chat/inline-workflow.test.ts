import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { LlmProvider, StreamChunk } from '@relavium/llm';
import { afterEach, describe, expect, it } from 'vitest';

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
    const { cwd, home } = root();
    let calls = 0;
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
          await new Promise((resolve) => setTimeout(resolve, 500));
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
    const result = await runInlineWorkflow({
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
    expect(result.status).toBe('failed');
    if (result.status !== 'failed') return;
    expect(result.reason).toContain('time limit');
    expect(result.costMicrocents).toBeGreaterThan(0);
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
