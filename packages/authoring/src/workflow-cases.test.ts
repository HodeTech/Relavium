import { canonicalJson, type ComparisonCases } from '@relavium/shared';
import { expect, it } from 'vitest';
import {
  AuthoringError,
  parseWorkflowCases,
  procedureDraft,
  reviewProcedure,
  suppliedExamples,
} from './index.js';

const emit = (record: unknown) => canonicalJson(record) + '\n';
const parse = (text: string) => parseWorkflowCases(text, 'trial');
const text = suppliedExamples('compare', 'trial');
const workflow = procedureDraft(text, 'trial');
function comparison(): ComparisonCases {
  const { suite } = parse(text);
  if (suite.objective !== 'compare') throw Error('Expected pairs');
  return suite;
}
it.each(['compare', 'joint-approval'] as const)(
  'round-trips the reviewed %s objective and all reserved outcomes',
  (objective) => {
    const examples = suppliedExamples(objective, 'trial');
    const result = reviewProcedure(procedureDraft(examples, 'trial'), examples);
    expect(result.missing).toEqual([]);
    expect(result.suite.cases).toHaveLength(objective === 'compare' ? 14 : 12);
    for (const sample of result.suite.cases) expect(workflow).not.toContain(sample.id);
  },
);
it.each([
  'extra',
  'oversize',
  'key',
  'newlines',
  'order',
  'precision',
  'prototype',
  'duplicate',
  'workflow',
  'unit',
  'oracle',
  'secret',
  'omission',
  'false expected',
  'missing change',
  'same producer',
  'unknown input',
  'no baseline',
])('rejects %s', (kind) => {
  const sample = comparison();
  const first = sample.cases[0],
    pair = sample.items[0];
  if (!first || !pair) throw Error();
  let source: string | undefined;
  switch (kind) {
    case 'extra':
      source = emit({ ...sample, tool: 'read_file' });
      break;
    case 'oversize':
      source = ' '.repeat(65536) + text;
      break;
    case 'key':
      source = text.replace('{"cases":', '{"cases":[],"cases":');
      break;
    case 'newlines':
      source = text.trim();
      break;
    case 'order':
      source = ' ' + text;
      break;
    case 'precision':
      source = text.replace('"al":5', '"al":5.0000000000000001');
      break;
    case 'prototype':
      source = text.replace('"al":5', '"__proto__":{},"al":5');
      break;
    case 'duplicate':
      sample.cases.push(first);
      break;
    case 'workflow':
      sample.workflow = 'stranger';
      break;
    case 'unit':
      pair.unit = 'seconds';
      break;
    case 'oracle':
      source = emit({ ...sample, oracle: 'all-approved-v1' });
      break;
    case 'secret':
      pair.left = 'a/b';
      break;
    case 'omission':
      sample.cases.push({ id: 'two', values: {}, expected: 'missing' });
      break;
    case 'false expected':
      first.expected = [1, 1, 0];
      break;
    case 'missing change':
      sample.cases.push({
        id: 'edited',
        values: { ar: 9, bl: 21, br: 12, cl: 0, cr: 0 },
        expected: 'missing',
      });
      break;
    case 'same producer':
      pair.rightProducer = pair.leftProducer;
      break;
    case 'unknown input':
      first.values['unknown'] = 1;
      break;
    case 'no baseline':
      sample.cases.shift();
      break;
  }
  expect(() => parse(source ?? emit(sample))).toThrow(AuthoringError);
});
it('refuses partial coverage as proof even when every direction appeared', () => {
  const suite = comparison();
  suite.cases = suite.cases.filter((c) => !['omit-cr', 'change-bl'].includes(c.id));
  expect(parse(emit(suite)).missing).toEqual([
    'Change only bl to reverse or change equality',
    'Omit cr',
  ]);
  const approval = parse(suppliedExamples('joint-approval', 'trial')).suite;
  if (approval.objective !== 'joint-approval') throw Error();
  const record = approval.cases.pop();
  expect(parse(emit(approval)).missing).toHaveLength(1);
  expect(() => parse(emit({ ...approval, cases: [{ ...record, expected: 1 }] }))).toThrow(
    /two approvals/u,
  );
});
it('accepts reordered declarations but preserves the join positions', () => {
  const { definition } = reviewProcedure(workflow, text);
  const body = definition.workflow;
  const reordered = {
    ...body,
    inputs: [...(body.inputs ?? [])].reverse(),
    edges: [...body.edges].reverse(),
    nodes: [...body.nodes].reverse(),
  };
  const source = emit({ ...definition, workflow: reordered });
  const join = reviewProcedure(source, text).plan.vertices.get('combine');
  // Dependencies follow authored node order. Join positions follow parallel_of.
  expect(join?.dependencies).toEqual(['cr', 'cl', 'br', 'bl', 'ar', 'al']);
  expect(join?.config).toMatchObject({
    kind: 'fan_in',
    branchNodeIds: ['al', 'ar', 'bl', 'br', 'cl', 'cr'],
  });
  const nodes = reordered.nodes.map((node) =>
    node.type === 'parallel' ? { ...node, parallel_of: [...node.parallel_of].reverse() } : node,
  );
  expect(
    refusal(() =>
      reviewProcedure(emit({ ...definition, workflow: { ...reordered, nodes } }), text),
    ),
  ).toBe('join');
});

function refusal(check: () => unknown) {
  try {
    check();
  } catch (error) {
    if (error instanceof AuthoringError) return error.procedureIssue;
    throw error;
  }
  throw Error('Expected a refusal');
}

it('distinguishes unsupported merge options from an incorrect join', () => {
  const { definition } = reviewProcedure(workflow, text);
  const graph = definition.workflow;
  expect(
    refusal(() =>
      reviewProcedure(emit({ ...definition, workflow: { ...graph, metadata: {} } }), text),
    ),
  ).toBe('options');
  const nodes = graph.nodes.map((node) =>
    node.type === 'merge' ? { ...node, retry: { max: 2, backoff: 'linear' } } : node,
  );
  expect(
    refusal(() => reviewProcedure(emit({ ...definition, workflow: { ...graph, nodes } }), text)),
  ).toBe('options');
});

it('distinguishes invalid example bytes from incorrect expected outcomes', () => {
  expect(refusal(() => parse(text.trimEnd()))).toBe('examples');
  const changed = text.replace('"expected":[0,1,0]', '"expected":[0,0,0]');
  expect(refusal(() => reviewProcedure(workflow, changed))).toBe('expectation');
});

it('requires an explicit empty obligation and a full report', () => {
  const suite = comparison();
  const examples = emit({
    ...suite,
    items: [],
    cases: [{ id: 'baseline', values: {}, expected: [] }],
  });
  const empty = procedureDraft(examples, 'trial');
  expect(reviewProcedure(empty, examples).plan.order).toEqual(['start', 'check', 'answer']);
  expect(() => reviewProcedure(empty, text)).toThrow();
  expect(() => reviewProcedure(workflow, examples)).toThrow();
});
it.each([
  ['inputs.bl', 'inputs.br'],
  ['inputs.al', 'inputs.ar'],
  ['inputs.cl', '0'],
  ['merge_strategy: concat', 'merge_strategy: first'],
  ['merge_strategy: concat', 'merge_strategy: object_merge'],
  ['required: true', 'required: false'],
  ['type: output', 'type: output\n      save_to: result'],
])('checks the planned claim after editing %s to %s', (field, change) => {
  const changed = workflow.replace(field, change);
  expect(changed).not.toBe(workflow);
  expect(() => reviewProcedure(changed, text)).toThrow();
});
