import { expect, it } from 'vitest';

import { buildRunPlan } from './dag.js';
import { SIZE_BOUNDS } from './engine/size-bounds.js';
import { WorkflowGraphError } from './errors.js';
import { inspectRunPlan, reviewConcatSize } from './inspect-plan.js';
import { parseWorkflow } from './parser.js';

const plan = (workflow: object) =>
  buildRunPlan(parseWorkflow(JSON.stringify({ schema_version: '1.0', workflow })));

it.each(['concat', 'first', 'object_merge'])(
  'retains producer identity and declaration order under %s',
  (strategy) => {
    const graph = inspectRunPlan(
      plan({
        id: 'depot',
        max_parallel: 1,
        nodes: [
          { id: 'start', type: 'input' },
          { id: 'split', type: 'parallel', parallel_of: ['west', 'east'] },
          { id: 'east', type: 'transform', transform: '({count:21})' },
          { id: 'west', type: 'transform', transform: '({count:12})' },
          { id: 'both', type: 'merge', merge_strategy: strategy },
          { id: 'answer', type: 'output' },
        ],
        edges: [
          { from: 'start', to: 'split' },
          { from: 'east', to: 'both' },
          { from: 'west', to: 'both' },
          { from: 'both', to: 'answer' },
        ],
      }),
    );
    expect(graph).toMatchObject({
      stages: 5,
      widestStage: 2,
      concurrency: 1,
      edges: 6,
      attempts: 6,
    });
    const join = graph.steps.find((step) => step.id === 'both');
    expect(join).toMatchObject({
      stage: 4,
      flow: { kind: 'fan_in', strategy, order: ['west', 'east'] },
    });
    expect(join?.issues).toEqual(
      strategy === 'concat'
        ? []
        : [expect.stringContaining(strategy === 'first' ? 'first surviving' : 'overwrite')],
    );
    expect(graph.attention?.outputs).toEqual(['answer']);
    expect(graph.steps.at(-1)?.flow).toEqual({
      kind: 'output',
      contributors: ['both'],
      writes: false,
    });
  },
);

it('separates a decision from a guard and shows each effective reader contract', () => {
  const graph = inspectRunPlan(
    plan({
      id: 'policy',
      inputs: [{ name: 'version', type: 'string', required: true }],
      agents: [
        {
          id: 'policy-reader',
          model: 'base',
          provider: 'openai',
          system_prompt: 'private instructions',
          max_tokens: 300,
          retry: { max: 2, backoff: 'linear' },
          fallback_chain: [{ provider: 'openai', model: 'reserve', max_attempts: 1 }],
        },
      ],
      nodes: [
        {
          id: 'consent',
          type: 'human_gate',
          gate_type: 'approval',
          message_template: 'Review here',
        },
        {
          id: 'choose',
          type: 'condition',
          expression: "run.outputs.consent.decision === 'approved'",
          branches: [{ when: true, target_node: 'fresh' }],
          default: 'prior',
        },
        {
          id: 'fresh',
          type: 'agent',
          agent_ref: 'policy-reader',
          model: 'selected',
          tools: [],
          max_tokens: 200,
          require_answer: true,
          prompt_template: 'private {{inputs.version}}',
        },
        { id: 'prior', type: 'agent', agent_ref: 'policy-reader', prompt_template: 'private note' },
        { id: 'answer', type: 'output' },
      ],
      edges: [
        { from: 'consent', to: 'choose' },
        { from: 'prior', to: 'answer' },
        { from: 'fresh', to: 'answer' },
      ],
    }),
  );
  const at = (id: string) => graph.steps.find((step) => step.id === id);
  expect(at('consent')?.flow).toMatchObject({ kind: 'human_in_the_loop', gate: 'approval' });
  expect(at('choose')).toMatchObject({
    read: { producers: ['consent'] },
    flow: { branches: ['fresh'], otherwise: 'prior' },
  });
  expect(at('fresh')).toMatchObject({
    gateAncestors: ['consent'],
    conditional: true,
    requiredAnswer: true,
    attempts: 2,
    read: { inputs: ['version'] },
    route: {
      model: 'selected',
      maxTokens: 200,
      maxTokensSource: 'node',
      narrowed: true,
      inherited: false,
      fallback: [{ model: 'reserve', attempts: 1 }],
    },
  });
  expect(at('prior')?.route).toMatchObject({
    model: 'base',
    inherited: true,
    maxTokens: 300,
    maxTokensSource: 'agent',
    narrowed: false,
  });
  for (const id of ['fresh', 'prior'])
    expect(at(id)?.issues).toContain(
      'A rejection can continue the run. Check the guard before this effect',
    );
  expect(at('answer')?.issues).toContain('Check skipped producers and positions on each path');
  expect(JSON.stringify(graph)).not.toContain('private');
});

it('refuses an incomplete executable order before showing a plan', () => {
  const original = plan({
    id: 'small',
    nodes: [
      { id: 'start', type: 'input' },
      { id: 'answer', type: 'output' },
    ],
    edges: [{ from: 'start', to: 'answer' }],
  });
  expect(inspectRunPlan(original).attention).toBeUndefined();
  expect(() => inspectRunPlan({ ...original, order: [...original.order, 'missing'] })).toThrow(
    WorkflowGraphError,
  );
});

it('charges both serialized copies, the array and every separator at the size limits', () => {
  const { nodeOutputBytes: node, workflowStateBytes: state } = SIZE_BOUNDS;
  expect(reviewConcatSize([], state - 2)).toMatchObject({ after: state, fitsJoin: true });
  expect(reviewConcatSize([node - 4, 1])).toMatchObject({
    joined: node,
    fitsInputs: true,
    fitsJoin: true,
  });
  expect(reviewConcatSize([node - 3, 1])).toMatchObject({
    joined: node + 1,
    fitsInputs: true,
    fitsJoin: false,
  });
  expect(reviewConcatSize([node + 1])).toMatchObject({ fitsInputs: false, fitsJoin: false });
  expect(reviewConcatSize([1], state - 1)).toMatchObject({
    before: state,
    fitsInputs: true,
    fitsJoin: false,
  });
  expect(reviewConcatSize([1], state)).toMatchObject({ fitsInputs: false });
  for (const bad of [-1, 0.25, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    expect(() => reviewConcatSize([bad])).toThrow(RangeError);
    expect(() => reviewConcatSize([1], bad)).toThrow(RangeError);
  }
});

it('separates the local read check from model-facing prompt inputs', () => {
  const graph = inspectRunPlan(
    plan({
      id: 'review',
      inputs: ['goal', 'expected'].map((name) => ({ name, type: 'string', required: true })),
      agents: [
        {
          id: 'reader',
          provider: 'anthropic',
          model: 'claude-opus-4-8',
          system_prompt: 'Inspect.',
          tools: ['list_directory'],
        },
      ],
      nodes: [
        {
          id: 'read',
          type: 'agent',
          agent_ref: 'reader',
          require_answer: true,
          require_read: { tool: 'list_directory', path: '.', snapshot_input: 'expected' },
          prompt_template: '{{inputs.goal}}',
        },
        { id: 'end', type: 'output' },
      ],
      edges: [{ from: 'read', to: 'end' }],
    }),
  );
  expect(graph.steps[0]).toMatchObject({
    read: { inputs: ['goal'] },
    snapshotInput: 'expected',
    requiredRead: 'list_directory',
  });
});
