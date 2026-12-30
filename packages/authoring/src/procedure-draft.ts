/** Only host templates can become executable text. Keep user examples
 * and all observed evidence out of the workflow. */
import { canonicalJson, type ComparisonCases, type JointApprovalCases } from '@relavium/shared';
import { AuthoringError, detectAndParse, serializeAuthored } from './document.js';
import { parseWorkflowCases } from './workflow-cases.js';
import { validateAuthoredWorkflow } from './validation.js';

export function projection(name: string) {
  return (
    "({label: '" +
    name +
    "', value: inputs" +
    (name.includes('-') ? "['" + name + "']" : '.' + name) +
    '})'
  );
}
const connect = (from: string, to: string) => ({ from, to });
const start = { id: 'start', type: 'input' };
const output = { id: 'answer', type: 'output' };
const combine = { id: 'combine', type: 'merge', merge_strategy: 'concat' };
function comparison({ items }: ComparisonCases) {
  const sides = items.flatMap((pair) => [
    { id: pair.leftProducer, name: pair.left },
    { id: pair.rightProducer, name: pair.right },
  ]);
  const inputs = sides.map(({ name }) => ({ name, type: 'number', required: true }));
  const producers = sides.map(({ id, name }) => ({
    id,
    type: 'transform',
    transform: projection(name),
  }));
  const directions = items.map((_, index) => {
    const left = 'run.outputs.combine[' + 2 * index + '].value',
      right = 'run.outputs.combine[' + (2 * index + 1) + '].value';
    return left + ' === ' + right + ' ? 0 : ' + left + ' > ' + right + ' ? 1 : -1';
  });
  const checks = {
    id: 'check',
    type: 'transform',
    transform:
      "({unit: '" +
      (items[0]?.unit ?? 'count') +
      "', sources: " +
      (items.length ? 'run.outputs.combine' : '[]') +
      ', direction: [' +
      directions.join(', ') +
      ']})',
  };
  const split = { id: 'split', type: 'parallel', parallel_of: sides.map((s) => s.id) };
  return {
    name: 'Compare supplied pairs',
    inputs,
    nodes: [start, ...(sides.length ? [split, ...producers, combine] : []), checks, output],
    edges: [
      ...(sides.length
        ? [
            connect('start', 'split'),
            ...sides.map((p) => connect(p.id, 'combine')),
            connect('combine', 'check'),
          ]
        : [connect('start', 'check')]),
      connect('check', 'answer'),
    ],
  };
}
function approval({ items: [{ first, second, guarded }] }: JointApprovalCases) {
  const approved = (id: string) => "run.outputs['" + id + "'].decision === 'approved'";
  return {
    name: 'Require both approvals',
    nodes: [
      start,
      { id: 'split', type: 'parallel', parallel_of: [first, second] },
      ...[first, second].map((id) => ({
        id,
        type: 'human_gate',
        gate_type: 'approval',
        message_template: 'Approve ' + id + '?',
      })),
      combine,
      {
        id: 'decide',
        type: 'condition',
        expression: approved(first) + ' && ' + approved(second),
        branches: [{ when: true, target_node: guarded }],
        default: 'denied',
      },
      { id: guarded, type: 'transform', transform: "({value: 'YES'})" },
      { id: 'denied', type: 'transform', transform: "({value: 'NO'})" },
      output,
    ],
    edges: [
      connect('start', 'split'),
      connect(first, 'combine'),
      connect(second, 'combine'),
      connect('combine', 'decide'),
      connect(guarded, 'answer'),
      connect('denied', 'answer'),
    ],
  };
}
export function procedureDraft(text: string, workflow: string) {
  const { suite } = parseWorkflowCases(text, workflow);
  const body = suite.objective === 'compare' ? comparison(suite) : approval(suite);
  const parsed = detectAndParse(
    canonicalJson({ schema_version: '1.0', workflow: { id: workflow, ...body } }),
    'review',
    'review.relavium.yaml',
  );
  if (parsed.kind !== 'workflow') throw new AuthoringError('Expected an authored workflow.');
  validateAuthoredWorkflow(parsed.definition);
  return serializeAuthored(parsed);
}

/** The six supplied values and twelve gate controls from Phase 2.7.A.
 * Deliberately fixed expectations. Do not derive these using the candidate. */
export function suppliedExamples(objective: 'compare' | 'joint-approval', workflow: string) {
  const answers = ['approve', 'reject'];
  const examples = answers.flatMap((first) =>
    answers.flatMap((second) =>
      ['first', 'second', 'concurrent'].map((order) => ({
        id: [first, second, order].join('-'),
        first,
        second,
        order,
        expected: first === 'approve' && second === 'approve' ? 1 : 0,
      })),
    ),
  );
  const baseline = { al: 5, ar: 5, bl: 21, br: 12, cl: 0, cr: 0 };
  const altered = (input: string, value: number, expected: number[]) => ({
    id: 'change-' + input,
    values: { ...baseline, [input]: value },
    expected,
  });
  const record =
    objective === 'joint-approval'
      ? {
          version: 1,
          workflow,
          objective,
          oracle: 'all-approved-v1',
          items: [{ id: 'decision', first: 'a', second: 'b', guarded: 'allowed' }],
          cases: examples,
        }
      : {
          version: 1,
          workflow,
          objective,
          oracle: 'ordered-pairs-v1',
          items: ['a', 'b', 'c'].map((id) => ({
            id,
            left: id + 'l',
            right: id + 'r',
            leftProducer: id + 'l',
            rightProducer: id + 'r',
            unit: 'count',
            independent: true,
          })),
          cases: [
            { id: 'baseline', values: baseline, expected: [0, 1, 0] },
            altered('al', 7, [1, 1, 0]),
            altered('ar', 7, [-1, 1, 0]),
            altered('bl', 12, [0, 0, 0]),
            altered('br', 21, [0, 0, 0]),
            altered('cl', 1, [0, 1, 1]),
            altered('cr', 1, [0, 1, -1]),
            { id: 'reverse-b', values: { ...baseline, br: 22 }, expected: [0, -1, 0] },
            ...Object.keys(baseline).map((key) => ({
              id: 'omit-' + key,
              values: Object.fromEntries(Object.entries(baseline).filter(([k]) => k !== key)),
              expected: 'missing',
            })),
          ],
        };
  const text = canonicalJson(record) + '\n';
  parseWorkflowCases(text, workflow);
  return text;
}
