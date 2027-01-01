import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { diagnosisExample, makeDiagnosisDraft } from './ci-diagnosis.js';
import { it, expect } from 'vitest';
import {
  parseWorkflow,
  WorkflowEngine,
  createInMemoryHost,
  createExpressionSandbox,
  createStandardNodeExecutor,
  resolveAndValidateWorkflowInputs,
} from '@relavium/core';
import { previewWorkflow } from '@relavium/authoring';
import type { RunEvent } from '@relavium/shared';

const workflow = parseWorkflow(diagnosisExample);
it('offers exactly the tested portable graph through normal draft review', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'ci-example-'));
  try {
    expect(() => makeDiagnosisDraft({ home: cwd, cwd })).toThrow();
    const project = join(cwd, 'project');
    mkdirSync(project);
    const draft = makeDiagnosisDraft({ home: cwd, cwd: project });
    expect(draft.generated).toBe(false);
    expect(parseWorkflow(draft.content)).toEqual(workflow);
    expect(draft.tools).toEqual([]);
    expect(draft.routes).toEqual([]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
it.each([
  ['linux', 'timeout', 'passed', 'intermittent timeout'],
  ['linux', 'passed', 'timeout', 'intermittent timeout'],
  ['macos', 'missing-macos', 'missing-macos', 'repeated missing artifact, cause unconfirmed'],
  ['windows', 'missing-macos', 'missing-macos', 'insufficient evidence'],
  ['windows', 'missing-windows', 'missing-windows', 'repeated missing artifact, cause unconfirmed'],
  ['linux', 'missing-linux', 'timeout', 'insufficient evidence'],
  ['macos', 'passed', 'passed', 'no failure observed'],
  ['macos', 'timeout', 'timeout', 'insufficient evidence'],
  ['windows', 'unknown', 'unknown', 'insufficient evidence'],
] as const)(
  'diagnoses only the reviewed public log codes for %s %s %s',
  async (platform, first, repeat, finding) => {
    const inputs = { platform, first, repeat };
    const view = previewWorkflow(workflow, new Set(Object.keys(inputs)));
    expect(view.graph.steps.map((s) => s.kind)).toEqual(['input', 'transform', 'output']);
    const host = createInMemoryHost();
    const sandbox = await createExpressionSandbox();
    const engine = new WorkflowEngine({ host, executor: createStandardNodeExecutor({ sandbox }) });
    const handle = engine.start({ workflow, inputs });
    const events: RunEvent[] = [];
    for await (const event of handle.events) events.push(event);
    expect((await handle.depart()).kind).toBe('closed');
    expect(events.at(-1)).toMatchObject({
      type: 'run:completed',
      totalCostMicrocents: 0,
      outputs: { summary: { platform, attempts: [first, repeat], finding } },
    });
  },
);
it('declines raw logs and a missing second observation before execution', () => {
  for (const input of [
    { platform: 'linux', first: 'unexpected text', repeat: 'passed' },
    { platform: 'linux', first: 'passed' },
  ])
    expect(resolveAndValidateWorkflowInputs(workflow, input).ok).toBe(false);
});
