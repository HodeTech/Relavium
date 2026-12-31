import { expect, it, beforeAll } from 'vitest';
import type { LlmProvider, LlmRequest } from '@relavium/llm';
import { UsageCoverageFold, type RunEvent } from '@relavium/shared';
import { checkedLimits } from '../../test-support/checked-limits.js';
import { scriptProvider } from '../../test-support/scripted-comparison.js';
import { buildRunPlan } from '../dag.js';
import { createExpressionSandbox, type ExpressionSandbox } from '../expression/sandbox.js';
import { parseWorkflow } from '../parser.js';
import { BUILTIN_TOOLS } from '../tools/builtins.js';
import { ToolPolicyError } from '../tools/errors.js';
import { WorkflowEngine } from './engine.js';
import { createInMemoryHost, InMemoryRunStore } from './execution-host.js';
import { createStandardNodeExecutor } from './node-handlers/dispatcher.js';

let sandbox: ExpressionSandbox;
beforeAll(async () => {
  sandbox = await createExpressionSandbox();
});
const inputs = {
  guide: 'guide local duration < 10 s',
  observed: 'observed local duration <= 10 s',
};
const good = {
  documented: {
    subject: 'duration',
    profile: 'local',
    comparison: '<',
    value: 10,
    unit: 's',
    span: inputs.guide,
  },
  actual: {
    subject: 'duration',
    profile: 'local',
    comparison: '<=',
    value: 10,
    unit: 's',
    span: inputs.observed,
  },
};
const model = 'claude-opus-4-8';
const usage = { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } } as const;
function readerOf(request: LlmRequest) {
  const guide = JSON.stringify(request).includes(inputs.guide);
  const observed = JSON.stringify(request).includes(inputs.observed);
  if (guide === observed) throw Error('Expected a single clause');
  return guide ? 'documented' : 'actual';
}

function instrument(provider: LlmProvider) {
  const store = new InMemoryRunStore();
  const denied: string[] = [];
  const engine = new WorkflowEngine({
    host: createInMemoryHost({ store }),
    executor: createStandardNodeExecutor({
      sandbox,
      agent: {
        resolveProvider: () => provider,
        tools: BUILTIN_TOOLS,
        registry: {
          has: () => true,
          list: () => [],
          dispatch: (call) => {
            denied.push(call.name);
            return Promise.reject(new ToolPolicyError(call.name, 'not_granted', 'Read refused'));
          },
        },
        keyFor: () => 'fixture',
        sleep: () => Promise.resolve(),
        now: () => 1,
      },
    }),
  });
  return { store, engine, denied };
}
function ledger(events: readonly RunEvent[], count: number, priced: boolean, retry = false) {
  const fold = new UsageCoverageFold();
  for (const [i, e] of events.entries()) {
    expect(e.sequenceNumber).toBeGreaterThan(events[i - 1]?.sequenceNumber ?? -1);
    fold.apply(e);
  }
  const pending = events.filter((e) => e.type === 'cost:usage_pending');
  const charges = events.filter((e) => e.type === 'cost:attempt_settled');
  expect(fold.snapshot()).toMatchObject({
    started: true,
    coverage: { pendingInvocations: 0, unknownCalls: 0, unverified: false },
  });
  expect(pending).toHaveLength(count);
  expect(charges).toHaveLength(count);
  const identities = (rows: typeof pending | typeof charges) =>
    rows.map((e) => JSON.stringify(e.invocation)).toSorted();
  expect(identities(charges)).toEqual(identities(pending));
  expect(new Set(identities(pending)).size).toBe(count);
  let total = 0;
  for (const row of charges) {
    const prior = pending.filter(
      (e) =>
        e.invocation.ordinal === row.invocation?.ordinal &&
        e.invocation.producerId === row.invocation.producerId,
    );
    expect(prior).toHaveLength(1);
    expect(prior[0]).toMatchObject({
      nodeId: row.nodeId,
      invocation: row.invocation,
      model: row.model,
    });
    expect(prior[0]?.sequenceNumber).toBeLessThan(row.sequenceNumber);
    const refused = retry && row.nodeId === 'actual' && row.attemptNumber === 1;
    expect(row).toMatchObject({
      priced,
      inputTokens: refused ? 2 : 10,
      outputTokens: refused ? 1 : 5,
    });
    if (priced) expect(row.costMicrocents).toBe(refused ? 3500 : 17500);
    else expect(row.costMicrocents).toBe(0);
    total += row.costMicrocents;
    expect(row.cumulativeCostMicrocents).toBe(total);
  }
  const end = events.at(-1);
  expect(end).toMatchObject({
    cumulativeUnpricedCalls: priced ? 0 : count,
    usageCoverage: fold.snapshot().coverage,
    ...(end?.type === 'run:failed'
      ? { cumulativeCostMicrocents: total }
      : {
          totalCostMicrocents: total,
          totalTokensUsed: {
            input: count * 10 - (retry ? 8 : 0),
            output: count * 5 - (retry ? 4 : 0),
          },
        }),
  });
  return charges;
}

it.each([
  'slow documented',
  'slow actual',
  'wrong documented',
  'wrong actual',
  'invalid documented',
  'invalid actual',
  'retry',
  'unpriced',
] as const)(
  'reconciles both scripted limit readers, the ordered decision and every attempt · %s',
  async (fault) => {
    const raw = checkedLimits();
    const selectedModel = fault === 'unpriced' ? 'fixture-unquoted-model' : model;
    const workflow = parseWorkflow(
      JSON.stringify({
        ...raw,
        workflow: {
          ...raw.workflow,
          agents: raw.workflow.agents.map((agent) => ({ ...agent, model: selectedModel })),
        },
      }),
    );
    const plan = buildRunPlan(workflow);
    expect(plan.vertices.get('rules')?.dependencies).toEqual(['check-documented', 'check-actual']);
    // Settle the other branch before returning an invalid record so a
    // sibling cancellation cannot hide a missing paid settlement.
    const slow =
      fault === 'slow documented' || fault === 'invalid documented'
        ? 'documented'
        : fault === 'slow actual' || fault === 'invalid actual'
          ? 'actual'
          : undefined;
    let release = () => {};
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const requests: LlmRequest[] = [];
    const entries: { reader: string; openings: readonly RunEvent[]; closed: number }[] = [];
    const scripted = scriptProvider([], (request) => {
      const key = readerOf(request);
      if (fault === 'invalid ' + key) return { ...good[key], comparison: undefined };
      return { ...good[key], value: fault === 'wrong ' + key ? 11 : 10 };
    });
    const provider: LlmProvider = {
      ...scripted,
      async *stream(request, key, options) {
        requests.push(request);
        const reader = readerOf(request);
        const history = store.eventsFor(handle.runId);
        entries.push({
          reader,
          openings: history.filter((e) => e.type === 'cost:usage_pending' && e.nodeId === reader),
          closed: history.filter((e) => e.type === 'cost:attempt_settled' && e.nodeId === reader)
            .length,
        });
        if (reader === slow) await barrier;
        if (
          fault === 'retry' &&
          reader === 'actual' &&
          requests.filter((r) => readerOf(r) === 'actual').length === 1
        ) {
          yield {
            type: 'error',
            error: {
              kind: 'overloaded',
              retryable: true,
              provider: 'anthropic',
              message: 'Busy before content',
              usage: { kind: 'complete', usage: { inputTokens: 2, outputTokens: 1 } },
            },
          };
          return;
        }
        yield* scripted.stream(request, key, options);
      },
    };
    const { store, engine, denied } = instrument(provider);
    const handle = engine.start({ workflow, inputs });
    const fastCheck = slow === 'actual' ? 'check-documented' : 'check-actual';
    const trace: RunEvent[] = [];
    let entered: string[] = [];
    for await (const e of handle.events) {
      trace.push(e);
      if (e.type === 'node:completed' && e.nodeId === fastCheck) {
        entered = entries.map((row) => row.reader);
        release();
      }
      if (e.type === 'human_gate:paused') {
        expect(e.nodeId).toBe('exception');
        await engine.resume(handle.runId, e.gateId, {
          decision: 'rejected',
          decidedBy: 'operator',
        });
      }
    }
    expect(await handle.depart()).toMatchObject({ kind: 'closed' });
    expect(denied).toEqual([]);
    const events = store.eventsFor(handle.runId);
    const starts = events.filter((e) => e.type === 'node:started').map((e) => e.nodeId);
    expect(starts.filter((n) => n === 'documented' || n === 'actual').toSorted()).toEqual([
      'actual',
      'documented',
    ]);
    expect(events.some((e) => e.type === 'node:retrying')).toBe(false);
    const expected = fault === 'retry' ? 3 : 2;
    expect(requests.map(readerOf).toSorted()).toEqual(
      expected === 3 ? ['actual', 'actual', 'documented'] : ['actual', 'documented'],
    );
    for (const request of requests) {
      expect(request.model).toBe(selectedModel);
      expect(request.tools ?? []).toEqual([]);
      expect(request.messages).toEqual([
        { role: 'user', content: [{ type: 'text', text: good[readerOf(request)].span }] },
      ]);
    }
    if (slow) expect(entered.toSorted()).toEqual(['actual', 'documented']);
    const charges = ledger(events, expected, fault !== 'unpriced', fault === 'retry');
    expect(new Set(charges.map((c) => c.invocation?.dispatchId)).size).toBe(2);
    for (const reader of ['actual', 'documented']) {
      const sent = entries.filter((row) => row.reader === reader);
      const settled = charges.filter((c) => c.nodeId === reader);
      expect(sent).toHaveLength(settled.length);
      for (const [i, entry] of sent.entries()) {
        expect(entry.openings).toHaveLength(i + 1);
        expect(entry.closed).toBe(i);
        expect(entry.openings.at(-1)).toMatchObject({
          model: selectedModel,
          invocation: {
            chainAttempt: i + 1,
            round: 0,
            dispatchId: settled[0]?.invocation?.dispatchId,
          },
        });
        expect(entry.openings.at(-1)).toMatchObject({ invocation: settled[i]?.invocation });
      }
    }
    expect(charges.every((c) => c.model === selectedModel)).toBe(true);
    expect(charges.filter((c) => c.nodeId === 'documented')).toHaveLength(1);
    expect(charges.filter((c) => c.nodeId === 'actual').map((c) => c.attemptNumber)).toEqual(
      expected === 3 ? [1, 2] : [1],
    );
    if (fault.startsWith('invalid')) {
      const error = { code: 'validation', retryable: false };
      expect(events.filter((e) => e.type === 'node:failed')).toMatchObject([
        { nodeId: slow, error },
      ]);
      expect(events.at(-1)).toMatchObject({
        type: 'run:failed',
        error: { ...error, nodeId: slow },
      });
      expect(trace.at(-1)).toEqual(events.at(-1));
      expect(starts).toContain(fastCheck);
      expect(
        starts.filter((n) => !['start', 'both', 'actual', 'documented', fastCheck].includes(n)),
      ).toEqual([]);
      expect(
        events.some((e) => e.type === 'human_gate:paused' || e.type === 'human_gate:resumed'),
      ).toBe(false);
      return;
    }
    expect(starts.filter((n) => n === 'same' || n === 'gap' || n === 'review')).toEqual([
      fault.startsWith('wrong') ? 'gap' : 'review',
    ]);
    const started = (id: string) =>
      events.findIndex((e) => e.type === 'node:started' && e.nodeId === id);
    const completed = (id: string) =>
      events.findIndex((e) => e.type === 'node:completed' && e.nodeId === id);
    for (const reader of ['documented', 'actual']) {
      expect(completed(reader)).toBeGreaterThan(-1);
      expect(started('check-' + reader)).toBeGreaterThan(completed(reader));
      expect(completed('check-' + reader)).toBeGreaterThan(started('check-' + reader));
      expect(started('rules')).toBeGreaterThan(completed('check-' + reader));
      expect(completed('rules')).toBeGreaterThan(completed('check-' + reader));
    }
    if (slow) expect(completed(fastCheck)).toBeLessThan(completed(slow));
    const wrong = fault.startsWith('wrong');
    const decisions = events.filter((e) => e.type === 'human_gate:resumed');
    expect(decisions).toHaveLength(wrong ? 0 : 1);
    if (!wrong) expect(decisions[0]).toMatchObject({ decision: 'rejected', decidedBy: 'operator' });
    expect(trace.at(-1)).toEqual(events.at(-1));
    expect(events.at(-1)).toMatchObject({
      type: 'run:completed',
      outputs: {
        answer: {
          outcome: wrong ? 'gap' : 'review',
          ...(wrong ? {} : { decision: 'rejected' }),
          sources: (['documented', 'actual'] as const).map((reader) => ({
            reader,
            valid: fault !== 'wrong ' + reader,
            rule: { ...good[reader], value: fault === 'wrong ' + reader ? 11 : 10 },
            probes:
              fault === 'wrong ' + reader
                ? ['unknown', 'unknown', 'unknown']
                : ['pass', reader === 'actual' ? 'pass' : 'fail', 'fail'],
          })),
        },
      },
    });
  },
);

it('stops a separately tool-enabled reader at policy refusal before feedback or a verdict', async () => {
  const workflow = parseWorkflow(`schema_version: '1.0'
workflow:
  id: read-control
  agents:
    - { id: reader, model: claude-opus-4-8, provider: anthropic, tools: [read_file], system_prompt: Read one approved file }
  nodes:
    - { id: start, type: input }
    - { id: inspect, type: agent, agent_ref: reader, prompt_template: 'Read one.txt' }
    - { id: answer, type: output }
  edges:
    - { from: start, to: inspect }
    - { from: inspect, to: answer }
`);
  const base = scriptProvider([], () => null);
  const requests: LlmRequest[] = [];
  const { engine, store, denied } = instrument({
    ...base,
    supports: { ...base.supports, tools: true },
    async *stream(request) {
      await Promise.resolve();
      requests.push(request);
      yield { type: 'tool_call_start', id: 'call', name: 'read_file' };
      yield { type: 'tool_call_delta', id: 'call', argsJsonDelta: '{"path":"one.txt"}' };
      yield { type: 'tool_call_end', id: 'call' };
      yield { type: 'stop', stopReason: 'tool_use', usage };
    },
  });
  const handle = engine.start({ workflow, inputs: {} });
  const trace: RunEvent[] = [];
  for await (const e of handle.events) trace.push(e);
  expect(await handle.depart()).toMatchObject({ kind: 'closed' });
  expect(requests).toHaveLength(1);
  expect(requests[0]?.tools?.map((t) => t.name)).toEqual(['read_file']);
  expect(denied).toEqual(['read_file']);
  const events = store.eventsFor(handle.runId);
  expect(events.some((e) => e.type === 'node:started' && e.nodeId === 'answer')).toBe(false);
  expect(trace.some((e) => e.type === 'agent:tool_result')).toBe(false);
  expect(events.filter((e) => e.type === 'node:failed')).toMatchObject([
    {
      nodeId: 'inspect',
      error: { code: 'tool_denied', retryable: false },
      toolActivity: [{ toolId: 'read_file', ok: false, resultRecorded: false }],
    },
  ]);
  expect(trace.at(-1)).toMatchObject({
    type: 'run:failed',
    error: { code: 'tool_denied', retryable: false },
  });
  expect(events.at(-1)).toEqual(trace.at(-1));
  ledger(events, 1, true);
});
