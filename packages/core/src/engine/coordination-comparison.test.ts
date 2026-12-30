import type { LlmProvider, LlmRequest } from '@relavium/llm';
import { AgentSchema, SessionContextSchema, type RunEvent } from '@relavium/shared';
import { beforeAll, expect, it } from 'vitest';
import { z } from 'zod';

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

function scriptProvider(
  requests: LlmRequest[],
  answer: (request: LlmRequest) => unknown,
): LlmProvider {
  return {
    id: 'anthropic',
    supports: {
      tools: false,
      streaming: true,
      parallelToolCalls: false,
      vision: false,
      promptCache: false,
      reasoning: false,
      media: {
        input: { image: false, audio: false, video: false, document: false },
        outputCombinations: [],
      },
    },
    generate: () => {
      throw new Error('Unexpected non-streaming request');
    },
    async *stream(request) {
      await Promise.resolve();
      requests.push(request);
      yield { type: 'text_delta', text: JSON.stringify(answer(request)) };
      yield {
        type: 'stop',
        stopReason: 'stop',
        usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
      };
    },
  };
}

async function investigate(
  inputs: Partial<Inputs> | readonly unknown[],
  response: unknown,
  sessionId = 'review',
  model = 'claude-opus-4-8',
) {
  const requests: LlmRequest[] = [];
  const events: SessionStreamEvent[] = [];
  const provider = scriptProvider(requests, () => response);
  const agent = AgentSchema.parse({
    id: 'review',
    provider: provider.id,
    model,
    system_prompt: Array.isArray(inputs)
      ? 'Compare each supplied reading to its baseline in milliseconds.'
      : 'Compare supplied values in seconds from left to right.',
  });
  const session = new AgentSession({
    sessionId,
    agentRef: agent.id,
    agent,
    context: SessionContextSchema.parse({ workingDir: '/fixture', fsScopeTier: 'sandboxed' }),
    deps: {
      resolveProvider: () => provider,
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
      emit: (event) => events.push(event),
    },
  });
  const question = JSON.stringify({ unit: Array.isArray(inputs) ? 'ms' : 'seconds', inputs });
  try {
    session.start();
    await session.sendMessage(question);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.model).toBe(model);
    expect(requests[0]?.messages.at(-1)?.content).toContainEqual(
      expect.objectContaining({ type: 'text', text: question }),
    );
    expect(events.at(-1)).toMatchObject({ type: 'session:turn_completed', stopReason: 'stop' });
    const text = events
      .filter((e) => e.type === 'agent:token')
      .map((e) => e.token)
      .join('');
    const answer: unknown = JSON.parse(text);
    return answer;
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
