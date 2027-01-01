/** ADR-0292. Derive the expected result independently of the authored
 * workflow. Never infer coverage from how many examples happened to run. */
import {
  canonicalJson,
  utf8ByteLength,
  WORKFLOW_CASE_BYTES,
  WorkflowCasesSchema,
  type ComparisonCases,
  type JointApprovalCases,
  type WorkflowCases,
} from '@relavium/shared';
import { AuthoringError } from './document.js';

function refuse(reason: string, procedureIssue: 'examples' | 'expectation' = 'examples'): never {
  throw new AuthoringError('Workflow examples · ' + reason, { procedureIssue });
}
function distinct(names: readonly string[]) {
  if (new Set(names).size !== names.length)
    refuse('Use a distinct identifier for each item, input and producer in its collection.');
}

export function pairDirections(
  items: ComparisonCases['items'],
  values: Readonly<Record<string, number>>,
) {
  return items.map((item) => {
    const left = values[item.left],
      right = values[item.right];
    if (left === undefined || right === undefined) return refuse('A comparison needs both values.');
    if (left === right) return 0;
    if (left > right) return 1;
    return -1;
  });
}

function comparisonCoverage({ items, cases: examples }: ComparisonCases) {
  const inputs = items.flatMap((i) => [i.left, i.right]);
  distinct(inputs);
  distinct([
    'start',
    'split',
    'combine',
    'check',
    'answer',
    ...items.flatMap((i) => [i.leftProducer, i.rightProducer]),
  ]);
  if (new Set(items.map((i) => i.unit)).size > 1) refuse('Supply every pair in one reviewed unit.');
  const reference = examples.find((c) => c.id === 'baseline');
  if (!reference || reference.expected === 'missing') return refuse('Supply a complete baseline.');
  const directions = pairDirections(items, reference.values);
  const omissions = new Set<string>(),
    changes = new Set<string>();
  const coverage = items.map(() => new Set<number>());
  for (const sample of examples) {
    const { values, expected } = sample;
    if (Object.keys(values).some((key) => !inputs.includes(key)))
      refuse('An example contains an undeclared input.');
    const absent = inputs.filter((key) => !Object.hasOwn(values, key));
    const delta = inputs.filter(
      (key) => Object.hasOwn(values, key) && values[key] !== reference.values[key],
    );
    if (expected === 'missing') {
      const [key] = absent;
      if (!key || absent.length !== 1 || delta.length)
        return refuse('Omit one baseline input and keep all others unchanged.');
      omissions.add(key);
      continue;
    }
    if (absent.length) refuse('Every normal example needs all the values.');
    const truth = pairDirections(items, values);
    if (truth.length !== expected.length || truth.some((v, i) => v !== expected[i]))
      refuse('The expected directions disagree with the supplied numbers.', 'expectation');
    truth.forEach((v, i) => coverage[i]?.add(v));
    const [key] = delta;
    if (key && delta.length === 1) {
      const index = Math.floor(inputs.indexOf(key) / 2);
      if (truth[index] !== directions[index]) changes.add(key);
    }
  }
  const missing: string[] = [];
  for (const key of inputs) {
    if (!omissions.has(key)) missing.push('Omit ' + key);
    if (!changes.has(key)) missing.push('Change only ' + key + ' to reverse or change equality');
  }
  items.forEach((item, index) => {
    for (const direction of [-1, 0, 1])
      if (!coverage[index]?.has(direction)) missing.push(item.id + ' - direction ' + direction);
  });
  return missing;
}
function decisionCoverage({ items: [decision], cases: examples }: JointApprovalCases) {
  distinct([
    'start',
    'split',
    'combine',
    'decide',
    'denied',
    'answer',
    decision.first,
    decision.second,
    decision.guarded,
  ]);
  const remaining = new Set<string>();
  for (const first of ['approve', 'reject'])
    for (const second of ['approve', 'reject'])
      for (const order of ['first', 'second', 'concurrent'])
        remaining.add([first, second, order].join(' - '));
  for (const { first, second, order, expected } of examples) {
    if (expected !== Number(first === 'approve' && second === 'approve'))
      refuse('Only two approvals permit the guarded action.', 'expectation');
    remaining.delete([first, second, order].join(' - '));
  }
  return [...remaining];
}

export function parseWorkflowCases(text: string, workflow: string) {
  if (text.length > WORKFLOW_CASE_BYTES || utf8ByteLength(text) > WORKFLOW_CASE_BYTES)
    refuse('The file exceeds 64 KiB.');
  let suite: WorkflowCases;
  try {
    const value: unknown = JSON.parse(text);
    suite = WorkflowCasesSchema.parse(value);
    if (canonicalJson(suite) + '\n' !== text)
      return refuse('Use one canonical JSON record followed by one newline.');
  } catch (error) {
    if (error instanceof AuthoringError) throw error;
    return refuse('Use the strict version 1 format.');
  }
  if (suite.workflow !== workflow) refuse('The examples belong to another workflow.');
  distinct(suite.items.map((i) => i.id));
  distinct(suite.cases.map((i) => i.id));
  const missing =
    suite.objective === 'compare' ? comparisonCoverage(suite) : decisionCoverage(suite);
  return { suite, missing };
}
