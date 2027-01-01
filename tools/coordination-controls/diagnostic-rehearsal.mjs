// A local UAT fixture. The supplied records are fictional. A complete
// match means delivery to a diagnostic view, never permission to act.
import { isDeepStrictEqual } from 'node:util';
const ids = ['captions', 'importer', 'migration', 'builds'];
const input = (id) => '{{inputs.' + id + '}}';
const render = (id) => '{{run.outputs["' + id + '"] | json}}';
const integer = { type: 'integer' };
const keys = ['revision', 'left', 'right'];
const schema = {
  type: 'object',
  required: keys,
  additionalProperties: false,
  properties: { revision: integer, left: integer, right: integer },
};
const purpose = [
  'gap in ms, duration in ms',
  'assigned rows, scanned rows',
  'committed end, acknowledged end',
  'initial code, repeat code (0 pass, 1 timeout, 2 missing, 3 unknown)',
];

// The workflow computes only mechanical obligations. Reconciliation
// against an independent source snapshot remains a separate decision.
const summary = `(()=>{
 const [c,p,m,b]=run.outputs.join;
 return {captions:c.left>=80&&c.right>=600,
 missing:p.left-p.right, durable:m.left, inspect:m.left!==m.right,
 intermittent:(b.left===0&&b.right===1)||(b.left===1&&b.right===0)};
})()`;

const heading = 'Accept only for local diagnosis? No other action.';
export function reviewMessage(outputs) {
  return [
    heading,
    ...[...ids, 'summary'].map((id) => id + ' ' + JSON.stringify(outputs[id], null, 2)),
  ].join('\n');
}
export function rehearsal(seed, model, edition = 'original') {
  if (
    !['original', 'bound'].includes(edition) ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed >= 5 ||
    !['deepseek-flash', 'claude-haiku-4-5'].includes(model)
  )
    throw RangeError('Unknown route or fixture');
  const flash = model === 'deepseek-flash';
  const bound = edition === 'bound';
  const revision = (bound ? 927 : 731) + seed;
  const rows = [
    [
      [80, 600],
      [79, 600],
      [81, 599],
      [81, 601],
      [80, 599],
    ],
    [
      [1000, 999],
      [50000, 45000],
      [10000, 10000],
      [25000, 24998],
      [7000, 6980],
    ],
    [
      [100, 100],
      [200, 100],
      [200, 200],
      [300, 200],
      [300, 300],
    ],
    [
      [0, 1],
      [2, 2],
      [1, 0],
      [3, 1],
      [0, 0],
    ],
  ];
  const inputs = {},
    expected = {};
  const agents = [],
    nodes = [
      { id: 'start', type: 'input' },
      { id: 'fork', type: 'parallel', parallel_of: ids },
    ];
  const edges = [{ from: 'start', to: 'fork' }];
  for (const [i, id] of ids.entries()) {
    const index = bound ? (seed + i + 1) % 5 : seed;
    const [left, right] = rows[i][index];
    const [a, b] = rows[i][(index + (bound ? 3 : 1)) % 5];
    expected[id] = { revision, left, right };
    const choices = [expected[id], { revision: revision - 1, left: a, right: b }];
    if ((seed + i) % 2 === 0) choices.reverse();
    inputs[id] =
      'Current revision ' +
      revision +
      '. ' +
      id +
      ' records (' +
      purpose[i] +
      '). ' +
      JSON.stringify(choices);
    agents.push({
      id,
      provider: flash ? 'deepseek' : 'anthropic',
      model,
      ...(flash ? { reasoning_effort: 'low' } : {}),
      tools: [],
      memory: { type: 'none' },
      retry: { max: 1, backoff: 'linear' },
      max_tokens: 2048,
      system_prompt:
        'Read the supplied fictional records only. No tools or decisions. Return one JSON object only.',
    });
    nodes.push({
      id,
      type: 'agent',
      agent_ref: id,
      require_answer: true,
      output_schema: schema,
      prompt_template:
        'Copy only the entire current row, exactly three integers keyed revision, left, right. Do not compute a verdict. ' +
        input(id),
    });
    edges.push({ from: 'fork', to: id }, { from: id, to: 'join' });
  }
  nodes.push(
    { id: 'join', type: 'merge', merge_strategy: 'concat' },
    { id: 'summary', type: 'transform', transform: summary },
    {
      id: 'review',
      type: 'human_gate',
      gate_type: 'approval',
      message_template:
        heading + '\n' + [...ids, 'summary'].map((id) => id + ' ' + render(id)).join('\n'),
    },
    {
      id: 'deliver',
      type: 'transform',
      transform:
        "({decision:run.outputs.review.decision,report:run.outputs.review.decision==='approved'?run.outputs.summary:null})",
    },
    { id: 'answer', type: 'output' },
  );
  for (const [from, to] of [
    ['join', 'summary'],
    ['summary', 'review'],
    ['review', 'deliver'],
    ['deliver', 'answer'],
  ])
    edges.push({ from, to });
  const workflow = globalThis.structuredClone({
    schema_version: '1.0',
    workflow: {
      id: 'operations',
      agents,
      inputs: ids.map((name) => ({ name, type: 'string', required: true })),
      max_parallel: 2,
      nodes,
      edges,
      budget: {
        max_cost_microcents: flash ? 9200000 : 56000000,
        on_exceed: 'fail',
        strict_cost_cap: true,
      },
    },
  });
  // Values independently enumerated, never inserted into prompts.
  const [captions, missing, durable, inspect, intermittent] = bound
    ? [
        [false, 0, 300, true, false],
        [false, 2, 300, false, true],
        [true, 20, 100, false, false],
        [false, 1, 200, true, true],
        [true, 5000, 200, false, false],
      ][seed]
    : [
        [true, 1, 100, false, true],
        [false, 5000, 200, true, false],
        [false, 0, 200, false, true],
        [true, 2, 300, true, false],
        [false, 20, 300, false, false],
      ][seed];
  const report = Object.freeze({ captions, missing, durable, inspect, intermittent });
  const authorized = seed !== 3;
  function assess(outputs, message) {
    const exact =
      ids.every((id) => isDeepStrictEqual(outputs[id], expected[id])) &&
      isDeepStrictEqual(outputs.join, Object.values(expected)) &&
      isDeepStrictEqual(outputs.summary, report);
    const preview = typeof message === 'string' && message === reviewMessage(outputs);
    return { exact, preview, decision: exact && preview && authorized ? 'approved' : 'rejected' };
  }
  return { workflow, inputs, assess, report, authorized };
}
