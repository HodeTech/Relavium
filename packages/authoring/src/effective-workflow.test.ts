import { parseWorkflow, reviewConcatSize } from '@relavium/core';
import { expect, it } from 'vitest';
import { previewWorkflow } from './effective-workflow.js';
import { procedureDraft, suppliedExamples } from './procedure-draft.js';

const example = (objective: 'compare' | 'joint-approval') =>
  procedureDraft(suppliedExamples(objective, 'checks'), 'checks');

it('identifies implicit fan-out edges, order, joins and the reachable answer', () => {
  const result = previewWorkflow(parseWorkflow(example('compare')), new Set(['al', 'extra']));
  expect(result.extra).toBe(1);
  expect(result.inputs.filter((i) => i.source === 'missing')).toHaveLength(5);
  expect(result.implicit).toContainEqual({ from: 'split', to: 'ar' });
  expect(result.graph).toMatchObject({ widestStage: 6, stages: 6, edges: 15 });
  expect(result.graph.steps.find((s) => s.id === 'combine')?.flow).toMatchObject({
    order: ['al', 'ar', 'bl', 'br', 'cl', 'cr'],
    strategy: 'concat',
  });
  expect(result.graph.steps.find((s) => s.id === 'check')?.read).toMatchObject({
    producers: ['combine'],
    expression: true,
  });
  expect(result.graph.attention?.outputs).toEqual(['answer']);
});
it.each(['first', 'object_merge'])(
  'keeps intentional %s executable but explains loss',
  (strategy) => {
    const plan = previewWorkflow(
      parseWorkflow(
        example('compare').replace('merge_strategy: concat', 'merge_strategy: ' + strategy),
      ),
    );
    expect(plan.graph.steps.find((s) => s.id === 'combine')?.issues[0]).toMatch(/first|overwrite/);
  },
);
it('distinguishes a rejected approval from skipping a branch', () => {
  const plan = previewWorkflow(parseWorkflow(example('joint-approval')));
  expect(plan.waits).toHaveLength(2);
  const select = plan.graph.steps.find((s) => s.id === 'decide');
  expect(select?.flow).toMatchObject({ kind: 'condition' });
  expect(select?.gateAncestors).toHaveLength(2);
  expect(plan.graph.steps.find((s) => s.id === 'answer')?.issues).toContain(
    'Check skipped producers and positions on each path',
  );
});
it('does not expose prompts, input values, keys or instructions in a route summary', () => {
  const definition = parseWorkflow(
    JSON.stringify({
      schema_version: '1.0',
      workflow: {
        id: 'review',
        inputs: [
          { name: 'x', type: 'string', default: 'PRIVATE default' },
          { name: 'literal', type: 'string' },
          { name: 'pass', type: 'secret', required: true },
        ],
        agents: [
          {
            id: 'worker',
            model: 'base',
            provider: 'openai',
            system_prompt: 'PRIVATE system {{inputs.literal}}',
            retry: { max: 3, backoff: 'linear' },
            fallback_chain: [{ provider: 'openai', model: 'reserve', max_attempts: 2 }],
          },
        ],
        nodes: [
          {
            id: 'read',
            type: 'agent',
            agent_ref: 'worker',
            system_prompt_append: 'literal {{inputs.literal}}',
            prompt_template: 'PRIVATE prompt {{inputs.x}}',
            model: 'selected',
            tools: [],
          },
          { id: 'end', type: 'output' },
        ],
        edges: [{ from: 'read', to: 'end' }],
      },
    }),
  );
  const review = previewWorkflow(definition);
  expect(review.inputs.map((s) => s.source)).toEqual(['default', 'optional', 'missing']);
  expect(review.graph.steps[0]).toMatchObject({
    read: { inputs: ['x'] },
    route: {
      model: 'selected',
      inherited: false,
      narrowed: true,
      fallback: [{ model: 'reserve', attempts: 2 }],
    },
    attempts: 3,
  });
  expect(JSON.stringify(review)).not.toContain('PRIVATE');
});
it('rejects an unapproved reference independently of graph shape', () => {
  const file = parseWorkflow(example('compare'));
  expect(() =>
    previewWorkflow({
      ...file,
      workflow: { ...file.workflow, agents: [{ $ref: 'worker.agent.yaml' }] },
    }),
  ).toThrow(/resolve external/);
});
it('checks prior state and the next join independently', () => {
  const batch = (n: number) => reviewConcatSize(Array.from({ length: 200 }, () => n * 1024));
  expect(batch(24)).toMatchObject({ fitsInputs: false, fitsJoin: false });
  expect(batch(2)).toMatchObject({ fitsInputs: true, fitsJoin: false });
  expect(batch(1)).toMatchObject({ fitsInputs: true, fitsJoin: true });
  expect(reviewConcatSize([1], 4194303)).toMatchObject({ fitsInputs: true, fitsJoin: false });
  expect(reviewConcatSize([262142])).toMatchObject({ fitsJoin: true });
  expect(reviewConcatSize([262143])).toMatchObject({ fitsJoin: false });
  expect(() => reviewConcatSize([-1])).toThrow();
});
