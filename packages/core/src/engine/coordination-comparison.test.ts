import { assessReview } from './review-admission.js';
import { ReviewGrouping } from './review-grouping.js';
import { effortTiersFor, type LlmProvider, type LlmRequest } from '@relavium/llm';
import { AgentSchema, canonicalJson, SessionContextSchema, type RunEvent } from '@relavium/shared';
import { beforeAll, expect, it } from 'vitest';
import { z } from 'zod';

import { scriptProvider } from '../../test-support/scripted-comparison.js';
import { checkedLimits, workedLimitPair } from '../../test-support/checked-limits.js';
import { group } from '../../test-support/review-group.js';
import type { ReviewLease } from './review-pool.js';
import { buildRunPlan } from '../dag.js';
import { createExpressionSandbox, type ExpressionSandbox } from '../expression/sandbox.js';
import { parseWorkflow } from '../parser.js';
import { AgentSession, type SessionStreamEvent } from './agent-session.js';
import { WorkflowEngine } from './engine.js';
import { createAbortController, createInMemoryHost } from './execution-host.js';
import { resolveAndValidateWorkflowInputs } from './input-admission.js';
import { createStandardNodeExecutor } from './node-handlers/dispatcher.js';
import { noRequestContext } from './request-context.js';

// Phase 2.7.A. A fixed, authored 1.0 graph and an independently scripted
// response. Freeze the actual six-value permutations outside either path.
const labels = ['al', 'ar', 'bl', 'br', 'cl', 'cr'] as const;
type Label = (typeof labels)[number];
type Inputs = Record<Label, number>;
const original = { al: 5, ar: 5, bl: 21, br: 12, cl: 0, cr: 0 };
const cases = [
  { change: 'original', inputs: original, direction: [0, 1, 0] },
  { change: 'al', inputs: { ...original, al: 7 }, direction: [1, 1, 0] },
  { change: 'ar', inputs: { ...original, ar: 7 }, direction: [-1, 1, 0] },
  { change: 'bl', inputs: { ...original, bl: 12 }, direction: [0, 0, 0] },
  { change: 'br', inputs: { ...original, br: 21 }, direction: [0, 0, 0] },
  { change: 'cl', inputs: { ...original, cl: 1 }, direction: [0, 1, 1] },
  { change: 'cr', inputs: { ...original, cr: 1 }, direction: [0, 1, -1] },
];

const yaml = `schema_version: '1.0'
workflow:
  id: six-values
  name: Six inputs
  inputs:
    - {name: al, type: number, required: true}
    - {name: ar, type: number, required: true}
    - {name: bl, type: number, required: true}
    - {name: br, type: number, required: true}
    - {name: cl, type: number, required: true}
    - {name: cr, type: number, required: true}
  nodes:
    - {id: start, type: input}
    - {id: split, type: parallel, parallel_of: [al, ar, bl, br, cl, cr]}
    - {id: al, type: transform, transform: "({label: 'al', value: inputs.al})"}
    - {id: ar, type: transform, transform: "({label: 'ar', value: inputs.ar})"}
    - {id: bl, type: transform, transform: "({label: 'bl', value: inputs.bl})"}
    - {id: br, type: transform, transform: "({label: 'br', value: inputs.br})"}
    - {id: cl, type: transform, transform: "({label: 'cl', value: inputs.cl})"}
    - {id: cr, type: transform, transform: "({label: 'cr', value: inputs.cr})"}
    - {id: combine, type: merge, merge_strategy: concat}
    - id: check
      type: transform
      transform: >-
        ({unit: 'seconds', direction: [
          run.outputs.combine[0].value === run.outputs.combine[1].value ? 0 :
            run.outputs.combine[0].value > run.outputs.combine[1].value ? 1 : -1,
          run.outputs.combine[2].value === run.outputs.combine[3].value ? 0 :
            run.outputs.combine[2].value > run.outputs.combine[3].value ? 1 : -1,
          run.outputs.combine[4].value === run.outputs.combine[5].value ? 0 :
            run.outputs.combine[4].value > run.outputs.combine[5].value ? 1 : -1
        ], sources: run.outputs.combine})
    - {id: answer, type: output}
  edges:
    - {from: start, to: split}
    - {from: al, to: combine}
    - {from: ar, to: combine}
    - {from: bl, to: combine}
    - {from: br, to: combine}
    - {from: cl, to: combine}
    - {from: cr, to: combine}
    - {from: combine, to: check}
    - {from: check, to: answer}
`;

const report = z
  .object({
    unit: z.literal('seconds'),
    sources: z
      .array(z.object({ label: z.enum(labels), value: z.number().finite() }).strict())
      .length(6),
    direction: z.array(z.number().int().min(-1).max(1)).length(3),
  })
  .strict();

function verify(inputs: Partial<Inputs>, direction: number[], output: unknown) {
  for (const label of labels) if (inputs[label] === undefined) return { missing: label };
  const parsed = report.safeParse(output);
  if (!parsed.success) return { invalid: true };
  if (parsed.data.sources.some((source, i) => source.label !== labels[i]))
    return { invalidLabels: true };
  for (const [i, label] of labels.entries()) {
    const item = parsed.data.sources[i];
    if (item?.label !== label || item.value !== inputs[label]) {
      return { producer: label, expected: inputs[label], observed: item?.value };
    }
  }
  if (parsed.data.direction.some((d, i) => direction[i] !== d)) return { wrongDirection: true };
  return { supported: true };
}

let sandbox: ExpressionSandbox;
beforeAll(async () => {
  sandbox = await createExpressionSandbox();
});

async function execute(source: string, inputs: Inputs) {
  const engine = new WorkflowEngine({
    host: createInMemoryHost(),
    executor: createStandardNodeExecutor({ sandbox }),
  });
  const handle = engine.start({ workflow: parseWorkflow(source), inputs });
  const events: RunEvent[] = [];
  for await (const event of handle.events) events.push(event);
  expect(await handle.depart()).toMatchObject({ kind: 'closed', effectNeedsAttention: false });
  expect(events.map((e) => e.sequenceNumber)).toEqual(events.map((_, i) => i));
  expect(events.filter((e) => e.type.startsWith('agent:'))).toHaveLength(0);
  const end = events.at(-1);
  if (end?.type !== 'run:completed') throw new Error('Graph did not complete');
  const output = report.parse(end.outputs['answer']);
  const products = new Map(
    events.filter((e) => e.type === 'node:completed').map((e) => [e.nodeId, e.output]),
  );
  expect(products.get('combine')).toEqual(labels.map((label) => products.get(label)));
  expect(output.sources).toEqual(products.get('combine'));
  expect(output).toEqual(products.get('check'));
  return output;
}

async function investigate(
  inputs: Partial<Inputs> | readonly unknown[],
  response: unknown,
  sessionId = 'review',
  model = 'claude-opus-4-8',
  charges?: number[],
) {
  const agent = AgentSchema.parse({
    id: 'review',
    provider: 'anthropic',
    model,
    system_prompt: Array.isArray(inputs)
      ? 'Compare each supplied reading to its baseline in milliseconds.'
      : 'Compare supplied values in seconds from left to right.',
  });
  const question = JSON.stringify({ unit: Array.isArray(inputs) ? 'ms' : 'seconds', inputs });
  return (await readOnce(agent, sessionId, question, response, charges)).answer;
}

async function readOnce(
  agent: ReturnType<typeof AgentSchema.parse>,
  sessionId: string,
  question: string,
  response: unknown,
  charges?: number[],
) {
  const requests: LlmRequest[] = [];
  const events: SessionStreamEvent[] = [];
  const provider = { ...scriptProvider(requests, () => response), id: agent.provider };
  const session = new AgentSession({
    sessionId,
    agentRef: agent.id,
    agent,
    context: SessionContextSchema.parse({ workingDir: '/fixture', fsScopeTier: 'sandboxed' }),
    deps: {
      resolveProvider: () => provider,
      resolveEffortTiers: effortTiersFor,
      registry: {
        has: () => false,
        list: () => [],
        dispatch: () => Promise.reject(new Error('Unexpected tool')),
      },
      tools: [],
      requestContext: noRequestContext,
      reserveEffectTurnKey: () => 1,
      keyFor: () => 'fixture',
      sleep: () => Promise.resolve(),
      newAbortController: createAbortController,
      emit: (event) => {
        events.push(event);
        if (event.type === 'cost:updated') charges?.push(event.costMicrocents);
      },
    },
  });
  try {
    session.start();
    await session.sendMessage(question);
    expect(requests).toHaveLength(1);
    const [request] = requests;
    if (!request) throw Error('Missing one-shot request');
    expect(request.model).toBe(agent.model);
    expect(request.messages.at(-1)?.content).toContainEqual(
      expect.objectContaining({ type: 'text', text: question }),
    );
    expect(events.at(-1)).toMatchObject({ type: 'session:turn_completed', stopReason: 'stop' });
    const text = events
      .filter((e) => e.type === 'agent:token')
      .map((e) => e.token)
      .join('');
    const answer: unknown = JSON.parse(text);
    return { answer, request };
  } finally {
    session.cancel();
  }
}

// Script uses the reported operands, even when a producer lied. It never
// reads the expected directions or uses the graph's output as an answer.
function script(data: Inputs) {
  return {
    unit: 'seconds',
    sources: labels.map((label) => ({ label, value: data[label] })),
    direction: [data.al - data.ar, data.bl - data.br, data.cl - data.cr].map(Math.sign),
  };
}

it('previews producers, join and consumer from the parsed definition without execution', () => {
  const workflow = parseWorkflow(yaml);
  const plan = buildRunPlan(workflow);
  expect(workflow.workflow.inputs?.map((input) => input.name)).toEqual(labels);
  for (const label of labels) {
    const vertex = plan.vertices.get(label);
    expect(vertex?.dependents).toEqual(['combine']);
    expect(vertex?.config.kind === 'transform' && vertex.config.node.transform).toBe(
      "({label: '" + label + "', value: inputs." + label + '})',
    );
  }
  expect(plan.vertices.get('combine')).toMatchObject({
    config: { branchNodeIds: labels },
    dependents: ['check'],
  });
  expect(plan.vertices.get('check')?.dependents).toEqual(['answer']);
});

it.each(cases)('checks the two independent answers for $change', async ({ inputs, direction }) => {
  const actual = await execute(yaml, inputs);
  const proposed = await investigate(inputs, script(inputs));
  expect(verify(inputs, direction, actual)).toEqual({ supported: true });
  expect(verify(inputs, direction, proposed)).toEqual({ supported: true });
  expect(proposed).toEqual(actual);
});

it.each(labels)('withholds agreement when %s is absent', async (label) => {
  const inputs: Partial<Inputs> = { ...original };
  delete inputs[label];
  const admission = resolveAndValidateWorkflowInputs(parseWorkflow(yaml), inputs);
  expect(admission).toMatchObject({ ok: false, issues: [{ name: label }] });
  expect(verify(inputs, [0, 1, 0], await investigate(inputs, script(original)))).toEqual({
    missing: label,
  });
});

it.each([
  { producer: 'bl', read: 'inputs.br', observed: 12, inputs: original, direction: [0, 1, 0] },
  {
    producer: 'al',
    read: 'inputs.ar',
    observed: 5,
    inputs: { ...original, al: 7 },
    direction: [1, 1, 0],
  },
  { producer: 'cl', read: '0', observed: 0, inputs: { ...original, cl: 1 }, direction: [0, 1, 1] },
] as const)(
  'locates $producer even when six labels and both verdicts agree',
  async ({ producer, read, observed, inputs, direction }) => {
    const faulty = yaml.replace('inputs.' + producer, read);
    if (producer !== 'bl')
      expect(await execute(faulty, original)).toEqual(await execute(yaml, original));
    const wrong = await execute(faulty, inputs);
    const claim = await investigate(inputs, script({ ...inputs, [producer]: observed }));
    const failure = { producer, expected: inputs[producer], observed };
    const faultyValues = producer === 'bl' ? [5, 5, 12, 12, 0, 0] : [5, 5, 21, 12, 0, 0];
    for (const output of [wrong, claim]) {
      expect(output).toEqual({
        unit: 'seconds',
        sources: labels.map((label, i) => ({ label, value: faultyValues[i] })),
        direction: producer === 'bl' ? [0, 0, 0] : [0, 1, 0],
      });
      expect(verify(inputs, [...direction], output)).toEqual(failure);
    }
    for (const output of [await execute(yaml, inputs), await investigate(inputs, script(inputs))])
      expect(verify(inputs, [...direction], output)).toEqual({ supported: true });
  },
);

it('checks every label before diagnosing a value mismatch', () => {
  const data = script(original);
  data.sources[2] = { label: 'br', value: 21 };
  expect(verify(original, [0, 1, 0], data)).toEqual({ invalidLabels: true });
  data.sources[0] = { label: 'al', value: 12 };
  expect(verify(original, [0, 1, 0], data)).toEqual({ invalidLabels: true });
});

it('rejects an incorrect unit even when every number matches', async () => {
  const answer = await investigate(original, { ...script(original), unit: 'ms' });
  expect(verify(original, [0, 1, 0], answer)).toEqual({ invalid: true });
});

it('rejects a reversed verdict with every original value and citation', async () => {
  const answer = await investigate(original, { ...script(original), direction: [0, -1, 0] });
  expect(verify(original, [0, 1, 0], answer)).toEqual({ wrongDirection: true });
});

// Ordinary authored profile. The scripts are deterministic and no provider
// sees the other branch's source. This does not qualify a real model.
const readers = parseWorkflow(`schema_version: '1.0'
workflow:
  id: review-rules
  inputs:
    - {name: guide, type: string, required: true}
    - {name: observed, type: string, required: true}
  agents:
    - id: reader
      model: claude-opus-4-8
      provider: anthropic
      system_prompt: Extract a scoped limit in seconds and cite the complete clause.
  nodes:
    - {id: start, type: input}
    - {id: both, type: parallel, parallel_of: [documented, actual]}
    - {id: documented, type: agent, agent_ref: reader, prompt_template: 'Guide {{inputs.guide}}'}
    - {id: actual, type: agent, agent_ref: reader, prompt_template: 'Runtime {{inputs.observed}}'}
    - {id: rules, type: merge, merge_strategy: concat}
    - {id: result, type: output}
  edges:
    - {from: start, to: both}
    - {from: documented, to: rules}
    - {from: actual, to: rules}
    - {from: rules, to: result}
`);

const rule = z
  .object({
    profile: z.literal('local'),
    subject: z.literal('duration'),
    comparison: z.enum(['<', '<=']),
    value: z.literal(10),
    unit: z.literal('s'),
    span: z.string(),
  })
  .strict();
type Rule = z.infer<typeof rule>;

function probes(source: string, claim: Rule) {
  if (claim.span !== source || !/ <=? /u.test(source)) return 'gap';
  if (
    source !== [claim.profile, claim.subject, claim.comparison, claim.value, claim.unit].join(' ')
  )
    return 'contradiction';
  return [9, 10, 11].map((value) =>
    claim.comparison === '<' ? value < claim.value : value <= claim.value,
  );
}

it.each(['valid', 'wrong operator', 'bare number', 'absent operator'])(
  'checks the supporting span on both model-backed branches (%s)',
  async (fault) => {
    const guide = fault === 'absent operator' ? 'local duration 10 s' : 'local duration <= 10 s';
    const observed = 'local duration < 10 s';
    const requests: LlmRequest[] = [];
    const provider = scriptProvider(requests, (request) => {
      const fromGuide = JSON.stringify(request.messages).includes(guide);
      const comparison = fromGuide || fault === 'wrong operator' ? '<=' : '<';
      return {
        profile: 'local',
        subject: 'duration',
        comparison,
        value: 10,
        unit: 's',
        span: fromGuide ? guide : fault === 'bare number' ? '10' : observed,
      };
    });
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: createStandardNodeExecutor({
        sandbox,
        agent: {
          resolveProvider: () => provider,
          tools: [],
          registry: {
            has: () => false,
            list: () => [],
            dispatch: () => Promise.reject(new Error('Unexpected tool')),
          },
          keyFor: () => 'fixture',
          sleep: () => Promise.resolve(),
          now: () => 1,
        },
      }),
    });
    const handle = engine.start({ workflow: readers, inputs: { guide, observed } });
    const events: RunEvent[] = [];
    for await (const event of handle.events) events.push(event);
    expect(await handle.depart()).toMatchObject({ kind: 'closed' });
    expect(requests).toHaveLength(2);
    const exposures = requests.map((q) => {
      const visible = (request: unknown) =>
        [guide, observed].filter((source) => JSON.stringify(request).includes(source));
      const own = visible(q.messages);
      expect(visible(q)).toEqual(own);
      const other = own.includes(guide) ? observed : guide;
      expect(visible({ ...q, system: other })).toHaveLength(2);
      return own;
    });
    expect(exposures).toContainEqual([guide]);
    expect(exposures).toContainEqual([observed]);
    const node = (id: string) => {
      const item = events.find((e) => e.type === 'node:completed' && e.nodeId === id);
      if (item?.type !== 'node:completed' || typeof item.output !== 'string')
        throw new Error('Missing rule');
      return item.output;
    };
    const outputs = [node('documented'), node('actual')];
    expect(events.at(-1)).toMatchObject({ type: 'run:completed', outputs: { result: outputs } });
    const [a, b] = outputs.map((body) => rule.parse(JSON.parse(body)));
    if (!a || !b) throw new Error('Missing comparison');
    expect(probes(guide, a)).toEqual(fault === 'absent operator' ? 'gap' : [true, true, false]);
    expect(probes(observed, b)).toEqual(
      fault === 'bare number'
        ? 'gap'
        : fault === 'wrong operator'
          ? 'contradiction'
          : [true, false, false],
    );
  },
);

it('runs 200 separate sessions on four seats through a route outage and a slow collector', async () => {
  const a = 'claude-opus-4-8',
    b = 'claude-haiku-4-5';
  const route = (i: number) => (i % 2 ? b : a);
  const { pool, delivery, owner, evidence, reader } = group(200, 5, 5000, { seats: 4, route });
  const sessions = new Set<string>();
  const waiting: ReviewLease[] = [];
  let now = 0,
    peak = 0,
    oldest = 0,
    first: number | undefined;
  for (let wave = 0; wave < 50; wave++) {
    const active = wave < 25 ? b : a;
    const window = { now, routes: new Set(wave < 25 ? [b] : [a, b]), authorized: true };
    oldest = Math.max(oldest, pool.inspect(now).oldestReadyMs);
    const tasks = Array.from({ length: 4 }, () => {
      const lease = pool.claim(window);
      if (!lease) throw Error('No eligible assignment');
      expect(lease.route).toBe(active);
      expect(lease.route).toBe(route(Number(lease.position.slice(1))));
      expect(sessions.has(lease.position)).toBe(false);
      sessions.add(lease.position);
      const { expected, report } = evidence(lease);
      return {
        lease,
        expected,
        result: investigate(expected, report, lease.position, lease.route),
      };
    });
    expect(pool.claim(window)).toBeUndefined();
    peak = Math.max(peak, pool.inspect(now).residents);
    const completed = await Promise.all(tasks.map((task) => task.result));
    now += 2;
    for (const [i, { lease, expected }] of tasks.entries()) {
      expect(delivery.capture(lease, owner(lease), expected, completed[i], now)).toBe(
        lease.position === 'p1' ? 'different' : 'equal',
      );
      first ??= now;
      waiting.push(lease);
    }
    if (wave === 24) expect(sessions.size).toBe(100);
    // Eight accepted returns fill the consumer window. Do not construct the
    // next reader until collection releases the space for its whole report.
    if (waiting.length === 8) {
      pool.hold(true);
      expect(pool.claim({ ...window, now })).toBeUndefined();
      now += 3;
      for (const lease of waiting.splice(0)) {
        const selected = delivery.select(lease.position, reader, now);
        if (!selected) throw Error('No delivery');
        expect(delivery.consumed(selected.handle, reader, selected.report, now)).toBe(true);
      }
      pool.hold(false);
    }
  }
  expect({ peak, oldest, first, now, count: sessions.size }).toEqual({
    peak: 4,
    oldest: 170,
    first: 2,
    now: 175,
    count: 200,
  });
  expect(pool.inspect(now)).toMatchObject({ residents: 0, attempts: 200, supported: 200 });
  expect(delivery.verify(reader, now)).toMatchObject({
    complete: true,
    differences: ['p1'],
    observations: { verified: 1000 },
  });
  delivery.close();
}, 15000);

// Phase 2.7.M. These reader fixtures use the ordinary authored profile.
// Each leg must pass the engine's structural check before its own independent
// transform verifies the original clause. A human choice stays separate.
const limitGraph = parseWorkflow(JSON.stringify(checkedLimits()));

const pairedCases = [
  ['equal', '<=', '<=', 'same'],
  ['equal strict', '<', '<', 'same'],
  ['converted', '<', '<', 'same'],
  ['strict first', '<', '<=', 'review'],
  ['strict second', '<=', '<', 'review'],
  ['threshold', '<=', '<=', 'review'],
  ['override', '<=', '<=', 'gap'],
  ['missing guide', 'missing', '<', 'gap'],
] as const;

const originalCases = [
  ...pairedCases,
  ['bare', '<=', '<', 'gap'],
  ['unsupported', '<=', '<', 'gap'],
  ['wrong source', '<=', '<', 'gap'],
  ['forged', '<=', '<', 'gap'],
  ['invalid', '<=', '<', 'failed'],
  ['missing', '<=', 'missing', 'gap'],
  ['en', '<', '<=', 'review'],
  ['tr', '<=', 'missing', 'gap'],
  ['tr', 'missing', '<', 'gap'],
  ['en', 'missing', '<', 'gap'],
] as const;

// Frozen from the synthetic launch inputs, before any schema defaults.
async function fingerprint(definition: unknown) {
  const bytes = new TextEncoder().encode(canonicalJson(definition));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

it.each([
  [
    'en',
    '4ba536c67558aa5045e7431705657a503c68e1b6a2ee8cb35c53f938b768a0c9',
    'f40463238be8559022df6d15b49eb5ff0b6f5305ecd5c3d97f82a8dec9e07986',
  ],
  [
    'tr',
    'bac5581125db140031e8787d22f8bcd26d8651cf32fb91c9409807a11b748919',
    'e674db122b3a96c3adf17516744668b2d63944a8a30a71247572ceb0abe7ab82',
  ],
] as const)(
  'keeps both worked readers on the measured %s profile',
  async (locale, sessionHash, graphHash) => {
    const { session, graph } = workedLimitPair(locale);
    expect(await fingerprint(session)).toBe(sessionHash);
    expect(await fingerprint(graph)).toBe(graphHash);
    expect(AgentSchema.parse(session)).toMatchObject({
      provider: 'deepseek',
      model: 'deepseek-flash',
      temperature: 0,
      max_tokens: 256,
      reasoning_effort: 'off',
      tools: [],
      memory: { type: 'none' },
    });
    expect(session.system_prompt).toContain('guide override duration <= 27 ms');
    expect(graph.workflow.agents).toEqual([session]);
    expect(graph.workflow.nodes.filter((n) => n.type === 'agent')).toMatchObject([
      { id: 'documented', retry: { max: 1 } },
      { id: 'actual', retry: { max: 1 } },
    ]);
  },
);

it.each([
  ...originalCases.map(([fault, left, right, expected]) => ({
    fault,
    left,
    right,
    expected,
    worked: undefined,
  })),
  ...(['en', 'tr'] as const).flatMap((worked) =>
    pairedCases.map(([fault, left, right, expected]) => ({ fault, left, right, expected, worked })),
  ),
])(
  'verifies the effective authored limit and actual gate for $fault ($worked)',
  async ({ fault, left, right, expected, worked }) => {
    const guide =
      left === 'missing' ? 'guide local duration 10 s' : 'guide local duration ' + left + ' 10 s';
    const profile = fault === 'override' ? 'override' : 'local';
    const value = fault === 'converted' ? 10000 : fault === 'threshold' ? 11 : 10;
    const unit = fault === 'converted' ? 'ms' : 's';
    const observed = [
      'observed',
      profile,
      'duration',
      ...(fault === 'unsupported' || right === 'missing' ? [] : [right]),
      value,
      unit,
    ].join(' ');
    const requests: LlmRequest[] = [];
    const locale = worked ?? (fault === 'en' || fault === 'tr' ? fault : undefined);
    const reading = (text: string) => {
      if (text.includes(guide))
        return {
          subject: 'duration',
          profile: 'local',
          value: 10,
          unit: 's',
          comparison: left,
          span: guide,
        };
      return {
        subject: 'duration',
        profile,
        value,
        unit,
        ...(fault === 'invalid' ? {} : { comparison: fault === 'forged' ? left : right }),
        span: fault === 'bare' ? '10' : fault === 'wrong source' ? guide : observed,
      };
    };
    const provider: LlmProvider = {
      ...scriptProvider(requests, (request) => reading(JSON.stringify(request.messages))),
      id: locale ? 'deepseek' : 'anthropic',
    };
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: createStandardNodeExecutor({
        sandbox,
        agent: {
          resolveProvider: () => provider,
          resolveEffortTiers: effortTiersFor,
          tools: [],
          registry: {
            has: () => false,
            list: () => [],
            dispatch: () => Promise.reject(new Error('Unexpected tool')),
          },
          keyFor: () => 'fixture',
          sleep: () => Promise.resolve(),
          now: () => 1,
        },
      }),
    });
    const workflow = locale
      ? parseWorkflow(
          JSON.stringify(worked ? workedLimitPair(worked).graph : checkedLimits(locale)),
        )
      : limitGraph;
    const handle = engine.start({ workflow, inputs: { guide, observed } });
    const trace: RunEvent[] = [];
    for await (const event of handle.events) {
      trace.push(event);
      if (event.type === 'human_gate:paused') {
        expect(event.nodeId).toBe('exception');
        await engine.resume(handle.runId, event.gateId, {
          decision: 'approved',
          decidedBy: 'fixture',
        });
      }
    }
    expect(await handle.depart()).toMatchObject({ kind: 'closed' });
    expect(
      requests.map((r) => [guide, observed].filter((s) => JSON.stringify(r).includes(s))).sort(),
    ).toEqual([[guide], [observed]]);
    const gates = trace.filter((e) => e.type === 'human_gate:resumed');
    expect(gates).toHaveLength(expected === 'review' && !locale ? 1 : 0);
    if (expected === 'failed') {
      const error = { code: 'validation', retryable: false };
      expect(trace.at(-1)).toMatchObject({
        type: 'run:failed',
        error: { ...error, nodeId: 'actual' },
      });
      expect(trace.filter((e) => e.type === 'node:failed')).toMatchObject([
        { nodeId: 'actual', error },
      ]);
      return;
    }
    const terminal = trace.at(-1);
    const verified = left === 'missing' || expected !== 'gap' || fault === 'override';
    if (locale)
      for (const request of requests) {
        expect(request.system).toContain(
          locale === 'tr' ? 'Yalnızca bu ifadeyi oku' : 'Read only this clause',
        );
        expect(request.tools?.length ?? 0).toBe(0);
        expect(request.model).toBe('deepseek-flash');
        if (worked) {
          const { session } = workedLimitPair(worked);
          const clause = JSON.stringify(request.messages).includes(guide) ? guide : observed;
          const source = clause === guide ? 'documented' : 'actual';
          const output = trace.find(
            (event) => event.type === 'node:completed' && event.nodeId === source,
          );
          if (output?.type !== 'node:completed') throw Error('Missing reader result');
          const single = await readOnce(
            AgentSchema.parse(session),
            source,
            clause,
            reading(clause),
          );
          expect(single.answer).toEqual(output.output);
          for (const actual of [request, single.request]) {
            expect(actual.system).toBe(session.system_prompt);
            expect(actual.maxTokens).toBe(256);
            expect(actual.temperature).toBe(0);
            expect(actual.reasoningEffort).toBe('off');
            expect(actual.tools ?? []).toEqual([]);
            expect(actual.messages).toEqual([
              { role: 'user', content: [{ type: 'text', text: clause }] },
            ]);
          }
          expect(single.request.responseFormat).toBeUndefined();
          expect(request.responseFormat?.type).toBe('json');
        }
      }
    if (locale && terminal?.type === 'run:completed')
      expect(terminal.outputs['answer']).not.toHaveProperty('decision');
    expect(terminal).toMatchObject({
      type: 'run:completed',
      outputs: {
        answer: {
          outcome: expected,
          sources: [
            {
              reader: 'documented',
              valid: left !== 'missing',
              ms: left === 'missing' ? null : 10000,
              probes:
                left === 'missing'
                  ? ['unknown', 'unknown', 'unknown']
                  : ['pass', left === '<' ? 'fail' : 'pass', 'fail'],
              rule: {
                comparison: left,
                span: guide,
                profile: 'local',
                unit: 's',
                value: 10,
                subject: 'duration',
              },
            },
            {
              reader: 'actual',
              valid: verified,
              probes: verified
                ? ['pass', right === '<' ? 'fail' : 'pass', fault === 'threshold' ? 'pass' : 'fail']
                : ['unknown', 'unknown', 'unknown'],
              ms: verified ? (unit === 's' ? 1000 * value : value) : null,
              rule: {
                profile,
                comparison: fault === 'forged' ? left : right,
                value,
                unit,
                subject: 'duration',
                span: fault === 'bare' ? '10' : fault === 'wrong source' ? guide : observed,
              },
            },
          ],
          ...(expected === 'review' && !locale ? { decision: 'approved' } : {}),
        },
      },
    });
  },
);

// A virtual provider advances only when the test releases a due call.
// Yield the event loop between ticks so all engine microtasks drain.
it.each(['parallel', 'serial', 'throttled', 'gate', 'slow observer'])(
  'schedules two authored chains without an intervening barrier · %s',
  async (mode) => {
    const link = (from: string, to: string) => ({ from, to });
    const gated = mode === 'gate';
    const definition = parseWorkflow(
      JSON.stringify({
        schema_version: '1.0',
        workflow: {
          id: 'chains',
          max_parallel: mode === 'serial' ? 1 : 2,
          agents: readers.workflow.agents,
          nodes: [
            { id: 'start', type: 'input' },
            { id: 'split', type: 'parallel', parallel_of: ['short', 'long'] },
            ...['short', 'long', 'next'].map((id) => ({
              id,
              type: 'agent',
              agent_ref: 'reader',
              prompt_template: 'stage-' + id,
            })),
            ...(gated
              ? [
                  {
                    id: 'wait',
                    type: 'human_gate',
                    gate_type: 'approval',
                    message_template: 'Continue?',
                  },
                ]
              : []),
            { id: 'collect', type: 'merge', merge_strategy: 'concat' },
            { id: 'out', type: 'output' },
          ],
          edges: [
            link('start', 'split'),
            ...(gated ? [link('short', 'wait'), link('wait', 'next')] : [link('short', 'next')]),
            link('next', 'collect'),
            link('long', 'collect'),
            link('collect', 'out'),
          ],
        },
      }),
    );
    const active = new Map<string, { finish: number; release: () => void }>();
    const admitted = new Map<string, number>();
    const starts = new Map<string, number>();
    const ends = new Map<string, number>();
    let tick = 0;
    const requests: LlmRequest[] = [];
    const script = scriptProvider(requests, (r) =>
      JSON.stringify(r.messages).includes('stage-next') ? 'next' : 'long',
    );
    const provider: LlmProvider = {
      ...script,
      async *stream(request, key, options) {
        const id = ['short', 'long', 'next'].find((k) =>
          JSON.stringify(request.messages).includes('stage-' + k),
        );
        if (!id || starts.has(id)) throw Error('Unexpected request');
        if (mode === 'throttled' && id === 'next')
          await new Promise<void>((release) => active.set('throttle', { finish: 7, release }));
        starts.set(id, tick);
        await new Promise<void>((release) =>
          active.set(id, { finish: tick + (id === 'short' ? 2 : id === 'next' ? 3 : 8), release }),
        );
        ends.set(id, tick);
        yield* script.stream(request, key, options);
      },
    };
    const host = createInMemoryHost();
    const engine = new WorkflowEngine({
      host,
      executor: createStandardNodeExecutor({
        sandbox,
        agent: {
          resolveProvider: () => provider,
          tools: [],
          registry: {
            has: () => false,
            list: () => [],
            dispatch: () => Promise.reject(new Error('Unexpected tool')),
          },
          keyFor: () => 'fixture',
          sleep: () => Promise.resolve(),
          now: () => tick,
        },
      }),
    });
    const handle = engine.start({ workflow: definition, inputs: {} });
    let resume: string | undefined;
    const events: RunEvent[] = [];
    let join: number | undefined;
    const completed = new Map<string, number>();
    handle.subscribe((e) => {
      if (e.type === 'human_gate:paused') resume = e.gateId;
      if (e.type === 'node:completed' || e.type === 'human_gate:resumed')
        completed.set(e.nodeId, tick);
      if (e.type === 'node:started') admitted.set(e.nodeId, tick);
      if (e.type === 'node:started' && e.nodeId === 'collect') join = tick;
    });
    const collect = async () => {
      for await (const event of handle.events) events.push(event);
    };
    const live = mode === 'slow observer' ? undefined : collect();
    for (; tick <= 16; tick++) {
      if (tick === 9 && resume)
        await engine.resume(handle.runId, resume, { decision: 'approved', decidedBy: 'operator' });
      for (const [key, job] of active)
        if (job.finish <= tick) {
          active.delete(key);
          job.release();
        }
      await new Promise<void>((r) => setImmediate(r));
      if (join !== undefined) break;
    }
    if (join === undefined) handle.cancel();
    await (live ?? collect());
    expect(await handle.depart()).toMatchObject({ kind: 'closed' });
    expect(requests).toHaveLength(3);
    expect(join).toBe(mode === 'serial' ? 13 : mode === 'throttled' ? 10 : gated ? 12 : 8);
    // Completion makes the successor eligible. A node slot and the
    // provider permit can each admit it later.
    const plan = buildRunPlan(definition);
    const eligibleAt = (id: string) => {
      const vertex = plan.vertices.get(id);
      if (!vertex?.dependencies.length) throw Error('Expected a predecessor');
      return Math.max(
        ...vertex.dependencies.map((dep) => {
          const at = completed.get(dep);
          if (at === undefined) throw Error('Missing predecessor completion');
          return at;
        }),
      );
    };
    for (const id of ['short', 'next', 'long']) expect(completed.get(id)).toBe(ends.get(id));
    expect(completed.get('short')).toBe(2);
    const eligible = eligibleAt('next');
    expect(eligible).toBe(gated ? 9 : 2);
    const admittedAt = mode === 'serial' ? 10 : eligible;
    expect(admitted.get('next')).toBe(admittedAt);
    expect(starts.get('next')).toBe(mode === 'throttled' ? 7 : admittedAt);
    expect(admitted.get('collect')).toBe(eligibleAt('collect'));
    expect(events.filter((e) => e.type === 'cost:attempt_settled')).toHaveLength(3);
    if (mode !== 'serial') {
      expect(starts.get('short')).toBe(0);
      expect(ends.get('long')).toBe(8);
      expect(ends.get('next')).toBe(join === 8 ? 5 : join);
    }
    expect(events.at(-1)).toMatchObject({
      type: 'run:completed',
      // This join consumes one successor and one original parallel
      // branch. ADR-0091 uses their node declaration order.
      outputs: { out: ['"long"', '"next"'] },
      totalCostMicrocents: 3 * 17500,
      totalTokensUsed: { input: 30, output: 15 },
      cumulativeUnpricedCalls: 0,
    });
  },
);

// A 200-item inventory can be divided only when per-reader independence
// was not requested. Keep one schedule and one price model per arm.
const directions = z.array(z.object({ id: z.string(), different: z.boolean() }).strict());
function suppliedTrial(seed: number) {
  const differences = new Set([0, 1, 97, 155, 199].map((i) => (i + 31 * seed) % 200));
  const items = Array.from({ length: 200 }, (_, i) => ({
    id: 'reading-' + i,
    baseline: 10 + seed + i,
    value: 10 + seed + i + (differences.has(i) ? (i % 2 ? -1 : 1) : 0),
  }));
  return { items, expected: items.map(({ id }, i) => ({ id, different: differences.has(i) })) };
}

async function localReadings(items: ReturnType<typeof suppliedTrial>['items']) {
  const workflow = parseWorkflow(
    JSON.stringify({
      schema_version: '1.0',
      workflow: {
        id: 'review-readings',
        inputs: [{ name: 'readings', type: 'string', required: true }],
        nodes: [
          { id: 'start', type: 'input' },
          {
            id: 'compare',
            type: 'transform',
            transform:
              '({ log: JSON.parse(inputs.readings).map(function (row) { return { id: row.id, different: row.value !== row.baseline }; }) })',
          },
          { id: 'answer', type: 'output' },
        ],
        edges: [
          { from: 'start', to: 'compare' },
          { from: 'compare', to: 'answer' },
        ],
      },
    }),
  );
  const engine = new WorkflowEngine({
    host: createInMemoryHost(),
    executor: createStandardNodeExecutor({ sandbox }),
  });
  const handle = engine.start({ workflow, inputs: { readings: JSON.stringify(items) } });
  const events: RunEvent[] = [];
  for await (const event of handle.events) events.push(event);
  expect(await handle.depart()).toMatchObject({ kind: 'closed' });
  expect(events.some((e) => e.type.startsWith('agent:'))).toBe(false);
  const end = events.at(-1);
  if (end?.type !== 'run:completed') throw Error('Missing comparison output.');
  expect(end.totalCostMicrocents).toBe(0);
  return z.object({ log: directions }).parse(end.outputs['answer']).log;
}

function allocate(items: ReturnType<typeof suppliedTrial>['items'], workers: number) {
  const members = items.map((row) => row.id);
  const sizes = items.map((row) => JSON.stringify(row).length);
  const estimate = {
    requests: 1,
    questions: 0,
    microcents: 3500,
    evidenceBytes: 256,
    durationMs: 5,
  };
  const accepted = assessReview(
    {
      operation: 'paired',
      generation: 1,
      objective: 'compare',
      recipient: 'operator',
      purpose: 'inspect',
      source: 'supplied',
      positions: members.map((id) => ({
        id,
        subject: id,
        predicate: 'compare',
        occurrence: 1,
        members: [id],
        role: 'reader',
        choice: { key: 'inherit' },
        method: 'supplied',
        after: [],
      })),
    },
    {
      now: 0,
      inventory: {
        id: 'supplied',
        members,
        bytes: sizes.reduce((a, b) => a + b, 0),
        sizes,
        current: () => true,
      },
      reviewed: () => true,
      preparationMicrocents: 0,
      quote: () => ({ estimate, permission: {}, scope: 'task', validThrough: 5000 }),
      close: { ...estimate, requests: 0, microcents: 0 },
      allowance: {
        attempts: 200,
        residents: 4,
        requests: 200,
        questions: 0,
        evidenceBytes: 65536,
        microcents: 700000,
        deadline: 5000,
      },
    },
  );
  if (accepted.state !== 'eligible') throw Error('Admission held for ' + accepted.state);
  const width = 200 / workers;
  const audience = {};
  return new ReviewGrouping(
    accepted,
    {},
    1,
    new Map(members.map((id) => [id, audience])),
    Array.from({ length: workers }, (_, i) => members.slice(i * width, (i + 1) * width)),
  );
}

it.each([0, 1, 2, 3, 4])(
  'compares every balanced team against local execution on inventory %i',
  async (seed) => {
    const { items, expected } = suppliedTrial(seed);
    const membership = new Map(items.map((row) => [row.id, row]));
    expect(await localReadings(items)).toEqual(expected);
    for (const width of [1, 4])
      for (const workers of [1, 4, 20, 100, 200]) {
        const group = allocate(items, workers);
        const window = {
          stamp: {},
          now: 1,
          authorized: true,
          pendingMicrocents: 700000,
          closeMs: 10,
        };
        const reports = new Map<string, boolean>();
        const sessions = new Set<string>();
        let peak = 0;
        for (let batch = 0; batch < workers; batch += width) {
          const jobs = Array.from({ length: Math.min(width, workers - batch) }, () => {
            const lease = group.claim(window);
            if (!lease) throw Error('Missing balanced assignment');
            const input = lease.batch.map((id) => {
              const item = membership.get(id);
              if (!item) throw Error('Outside assignment');
              return item;
            });
            const answer = input.map(({ id, value, baseline }) => ({
              id,
              different: Math.abs(value - baseline) > 0,
            }));
            const charges: number[] = [];
            const sessionId = ['trial', seed, width, workers, lease.attempt].join('-');
            sessions.add(sessionId);
            const result = investigate(input, answer, sessionId, 'claude-haiku-4-5', charges);
            return { lease, result, charges };
          });
          peak = Math.max(peak, jobs.length);
          if (width === 4) expect(group.claim(window)).toBeUndefined();
          if (seed % 2 === 1) jobs.reverse();
          for (const { lease, result, charges } of jobs) {
            const observations = directions.parse(await result);
            expect(observations.map((row) => row.id)).toEqual(lease.batch);
            for (const { id, different } of observations) reports.set(id, different);
            expect(charges).toEqual([3500]);
            const durationMs = 3 + lease.batch.length;
            expect(
              group.settle(
                lease,
                new Set(observations.map((row) => row.id)),
                {
                  microcents: charges.reduce((a, b) => a + b, 0),
                  durationMs,
                  sharedInputs: 0,
                  toolRounds: 0,
                  communicationMicrocents: 0,
                  verificationMicrocents: 0,
                  peakBytes: JSON.stringify(observations).length,
                },
                window,
              ),
            ).toBe(true);
          }
          window.pendingMicrocents -= jobs.length * 3500;
          window.now += 3 + 200 / workers;
        }
        expect(peak).toBe(Math.min(width, workers));
        expect(sessions.size).toBe(workers);
        expect(group.inspect()).toMatchObject({
          attempts: workers,
          sample: { microcents: 3500 * workers, items: 200, errors: 0 },
        });
        expect(reports.size).toBe(200);
        expect(items.map(({ id }) => ({ id, different: reports.get(id) }))).toEqual(expected);
        expect(window.now + window.closeMs).toBeLessThan(5000);
      }
  },
  30000,
);
