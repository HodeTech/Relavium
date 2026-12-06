import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { scriptedResolver, textTurn } from './test-support.js';
import { runInlineWorkflow } from './inline-workflow.js';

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
    const result = await runInlineWorkflow({
      yaml: WORKFLOW,
      providers: scriptedResolver([textTurn('the inline answer')]),
      workspaceDir: cwd,
      fsScopeTier: 'sandboxed',
      homeDir: home,
      parentSpentMicrocents: () => 0,
      onStart: (workflowId) => started.push(workflowId),
      onNode: (nodeId) => nodes.push(nodeId),
    });
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') return;
    expect(started).toEqual(['inline-review']);
    expect(nodes).toEqual(expect.arrayContaining(['start', 'review', 'result']));
    expect(result.workflowId).toBe('inline-review');
    expect(result.summary).toEqual(
      expect.arrayContaining([
        { nodeId: 'start', status: 'completed' },
        { nodeId: 'review', status: 'completed' },
        { nodeId: 'result', status: 'completed' },
      ]),
    );
    expect(JSON.stringify(result.outputs)).toContain('the inline answer');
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
