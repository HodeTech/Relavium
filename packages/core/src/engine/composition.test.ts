import { RunSuspensionReducer, type RunEvent } from '@relavium/shared';
import { createStandardNodeExecutor } from './node-handlers/dispatcher.js';
import { CompositionLane } from './composition-lane.js';
import { BudgetGovernor } from './budget-governor.js';
import { WorkflowEngine } from './engine.js';
import { createInMemoryHost, InMemoryRunStore } from './execution-host.js';
import { reconstructCheckpointState } from './checkpoint.js';
import { createExpressionSandbox } from '../expression/sandbox.js';
import { describe, expect, it, vi } from 'vitest';
import { parseWorkflow } from '../parser.js';
import { buildRunPlan } from '../dag.js';
import { createWorkflowContextProjection } from '../interpolation/provenance.js';
import {
  admitComposition,
  freshCompositionIssue,
  COMPOSITION_LIMITS,
  type CompositionReader,
  type CompositionSource,
  type CompositionPlan,
} from './composition.js';
import {
  createSubworkflowExecutor,
  type ChildInvocation,
  type ChildOutcome,
} from './node-handlers/subworkflow.js';
import type { NodeExecContext } from './node-executor.js';

const call = {
  id: 'summarize',
  type: 'subworkflow',
  workflow_id: { catalog: 'leaf' },
  input_mapping: [
    { input: 'count', from: { node: 'amount' } },
    { input: 'flag', from: { input: 'approved' } },
  ],
  output_mapping: [{ output: 'report', as: 'summary' }],
};
const amount = { id: 'amount', type: 'transform', transform: '2' };
const rootBody = {
  id: 'main',
  inputs: [{ name: 'approved', type: 'boolean' }],
  nodes: [amount, call],
  edges: [{ from: 'amount', to: 'summarize' }],
};
const leafBody = {
  id: 'leaf',
  inputs: [
    { name: 'count', type: 'number', required: true, validation: { min: 1 } },
    { name: 'flag', type: 'boolean' },
    { name: 'label', type: 'string', default: 'ok' },
  ],
  nodes: [
    { id: 'start', type: 'input' },
    { id: 'report', type: 'output' },
  ],
  edges: [{ from: 'start', to: 'report' }],
};
function source(id: string, workflow: unknown, version = '1.1'): CompositionSource {
  return {
    identity: id,
    location: id + '.relavium.yaml',
    origin: 'operator-project',
    text: JSON.stringify({ schema_version: version, workflow }),
  };
}
const root = source('main', rootBody);
const leaf = source('leaf', leafBody, '1.0');
function reader(file = leaf): CompositionReader {
  return {
    producer: 'home',
    interactive: true,
    read: () => Promise.resolve(file),
    route: () => 'approved',
  };
}

it('checks known producer types for a child without losing the identity of a retained tree', async () => {
  const invalid = source('main', {
    ...rootBody,
    nodes: [{ ...amount, transform: '"text"', output_schema: { type: 'string' } }, call],
  });
  await expect(admitComposition(invalid, reader())).rejects.toThrow('matching declared types');
  const retained = await admitComposition(invalid, reader(), 'identify');
  expect(freshCompositionIssue(retained)?.reason).toBe('producer');
  await expect(
    admitComposition(
      source('main', {
        ...rootBody,
        nodes: [{ ...amount, output_schema: { type: 'integer' } }, call],
      }),
      reader(),
    ),
  ).resolves.toBeDefined();
});
it.each(['', '[0]', '.typo', '.summary', ' | json'])(
  'checks the projected child key before a parent reads it (%s)',
  async (path) => {
    const main = source('main', {
      ...rootBody,
      nodes: [
        ...rootBody.nodes,
        {
          id: 'ask',
          type: 'human_gate',
          gate_type: 'approval',
          message_template: 'Review {{run.outputs["summarize"]' + path + '}}?',
        },
      ],
      edges: [...rootBody.edges, { from: 'summarize', to: 'ask' }],
    });
    const tree = admitComposition(main, reader());
    if (path === '.summary' || path === ' | json') await expect(tree).resolves.toBeDefined();
    else await expect(tree).rejects.toThrow('workflow templates');
  },
);

it.each(['string', 'dynamic', 'integer'])(
  'checks %s node output against a code_diff input',
  async (type) => {
    const node = {
      ...amount,
      transform: type === 'integer' ? '1' : '"++ abc"',
      ...(type === 'dynamic' ? {} : { output_schema: { type } }),
    };
    const patch = source(
      'leaf',
      {
        ...leafBody,
        inputs: [
          { name: 'count', type: 'code_diff', required: true },
          { name: 'flag', type: 'boolean' },
        ],
      },
      '1.0',
    );
    const tree = admitComposition(
      source('main', { ...rootBody, nodes: [node, call] }),
      reader(patch),
    );
    if (type === 'integer') await expect(tree).rejects.toThrow('matching declared types');
    else await expect(tree).resolves.toBeDefined();
  },
);
function context(plan: CompositionPlan): NodeExecContext {
  const vertex = buildRunPlan(plan.definition).vertices.get('summarize');
  if (!vertex) throw new Error('missing vertex');
  return {
    vertex,
    inputs: { approved: false, extra: 'private' },
    runOutputs: new Map([['amount', 2]]),
    signal: new AbortController().signal,
    ctx: createWorkflowContextProjection({ values: {}, deniedKeys: [], orderedKeys: [] }),
    secretInputNames: new Set(),
    toolPolicy: {},
    emit: () => undefined,
    parentLane: new CompositionLane({
      runId: 'parent',
      limit: 1,
      governor: new BudgetGovernor({
        budget: { on_exceed: 'fail', max_cost_microcents: 1000 },
        emit: () => Promise.resolve(),
      }),
      pause: false,
      current: () => true,
    }),
    parentFence: { ownerId: 'owner', generation: 1 },
    attemptNumber: 1,
    scopedSpendOwner: { kind: 'run', id: 'parent', runNodeId: vertex.id, runStartedAt: 1 },
  };
}
describe('operator workflow composition', () => {
  it('requires the version hint through the public parser', () => {
    expect(() => parseWorkflow(source('main', rootBody, '1.0').text)).toThrow(
      /requires schema_version.*1\.1/u,
    );
  });
  it('pins separate occurrences, child versions, mapped values and explicit aliases', async () => {
    const read = vi.fn(reader().read);
    const plan = await admitComposition(
      source('main', {
        ...rootBody,
        nodes: [
          amount,
          call,
          { ...call, id: 'again', workflow_id: { file: 'leaf.relavium.yaml' } },
        ],
        edges: [...rootBody.edges, { from: 'amount', to: 'again' }],
      }),
      { ...reader(), read },
    );
    expect(plan.calls).toHaveLength(2);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1]?.[2]).toBeLessThan(read.mock.calls[0]?.[2] ?? 0);
    expect(Object.isFrozen(plan.calls[0]?.child.definition.workflow.nodes)).toBe(true);
    expect(plan.calls[0]?.child.definition.schema_version).toBe('1.0');
    const join = vi.fn((job: ChildInvocation): Promise<ChildOutcome> => {
      expect(job.inputs).toEqual({ count: 2, flag: false, label: 'ok' });
      expect(job).toMatchObject({ parentRunId: 'parent', nodeId: 'summarize', attempt: 1 });
      return Promise.resolve({
        status: 'completed',
        outputs: new Map<string, unknown>([
          ['report', { present: false, numbers: [1, 2] }],
          ['unmapped', 'private'],
        ]),
      });
    });
    const result = await createSubworkflowExecutor({ plan, join }).execute(context(plan));
    expect(result).toEqual({
      kind: 'completed',
      output: { summary: { present: false, numbers: [1, 2] } },
    });
    expect(join).toHaveBeenCalledTimes(1);
  });
  it.each([0, undefined, '2', null])(
    'does not allocate for an absent or invalid mapped input %s',
    async (value) => {
      const plan = await admitComposition(root, reader());
      const join = vi.fn<(request: ChildInvocation) => Promise<ChildOutcome>>();
      const result = await createSubworkflowExecutor({ plan, join }).execute({
        ...context(plan),
        runOutputs: new Map([['amount', value]]),
      });
      expect(result.kind).toBe('failed');
      expect(join).not.toHaveBeenCalled();
    },
  );
  it.each(['cancelled', 'failed', 'missing', 'large', 'invalid', 'lost'] as const)(
    'does not publish child success on %s',
    async (outcome) => {
      const plan = await admitComposition(root, reader());
      const job = createSubworkflowExecutor({
        plan,
        join: () => {
          if (outcome === 'lost') return Promise.reject(new Error('private'));
          if (outcome === 'failed')
            return Promise.resolve({ status: 'failed', code: 'budget_exceeded' });
          if (outcome === 'cancelled') return Promise.resolve({ status: 'cancelled' });
          const outputs = new Map<string, unknown>();
          if (outcome !== 'missing')
            outputs.set('report', outcome === 'large' ? 'x'.repeat(262145) : NaN);
          return Promise.resolve({ status: 'completed', outputs });
        },
      });
      const result = await job.execute(context(plan));
      expect(result).toMatchObject({ kind: 'failed', error: { retryable: false } });
      expect(JSON.stringify(result)).not.toContain('private');
    },
  );
  it('requires a visible producer and rejects untrusted profiles before reading references', async () => {
    const read = vi.fn(reader().read);
    for (const change of [
      { edges: [] },
      { inputs: [{ name: 'approved', type: 'secret' }] },
      { inputs: [{ name: 'approved', type: 'file_path' }] },
      { nodes: [{ id: 'amount', type: 'output', save_to: 'file.txt' }, call] },
      { nodes: [{ id: 'amount', type: 'agent', agent_ref: 'test', tools: ['read_file'] }, call] },
      { trigger: { type: 'schedule', schedule: '* * * * *' } },
      { agents: [{ $ref: 'https://example.invalid/a.agent.yaml' }] },
      {
        agents: [
          {
            id: 'agent',
            provider: 'openai',
            model: 'fixture',
            system_prompt: '{{inputs.approved | read_file}}',
          },
        ],
      },
    ])
      await expect(
        admitComposition(source('main', { ...rootBody, ...change }), { ...reader(), read }),
      ).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  });
  it('counts repeated calls, changed definitions and aliases to the same source', async () => {
    await expect(admitComposition(root, reader(root))).rejects.toThrow(/references itself/u);
    const expanded = source('leaf', {
      ...leafBody,
      nodes: [
        ...leafBody.nodes,
        ...Array.from({ length: 250 }, (_, n) => ({ id: 'extra-' + String(n), type: 'input' })),
      ],
    });
    const twice = source('main', {
      ...rootBody,
      nodes: [amount, call, { ...call, id: 'again' }],
      edges: [...rootBody.edges, { from: 'amount', to: 'again' }],
    });
    await expect(admitComposition(twice, reader(expanded))).rejects.toThrow(/ceilings/u);
    await expect(
      admitComposition(twice, {
        ...reader(),
        read: vi.fn(reader().read).mockResolvedValueOnce({ ...leaf, text: leaf.text + ' ' }),
      }),
    ).rejects.toThrow(/changed/u);
    await expect(
      admitComposition(root, reader({ ...leaf, text: 'x'.repeat(COMPOSITION_LIMITS.bytes) })),
    ).rejects.toThrow(/8 MiB/u);
  });
  it('limits depth before another child read', async () => {
    let visits = 0;
    const read = vi.fn(() =>
      Promise.resolve(source('child-' + String(++visits), { ...rootBody, id: 'leaf' })),
    );
    await expect(admitComposition(root, { ...reader(), read })).rejects.toThrow(/three nested/u);
    expect(visits).toBe(3);
  });
  it.each([
    { id: 'other' },
    { inputs: [] },
    { inputs: [...leafBody.inputs, { name: 'extra', type: 'string', required: true }] },
    {
      inputs: [
        { name: 'flag', type: 'number' },
        { name: 'count', type: 'number' },
      ],
    },
    { nodes: [{ id: 'report', type: 'input' }], edges: [] },
  ])('refuses incompatible child declarations %#', async (change) => {
    await expect(
      admitComposition(root, reader(source('leaf', { ...leafBody, ...change }))),
    ).rejects.toThrow();
  });
});
it('executes the admitted child with its own ledger and uses only the named return value', async () => {
  const rootId = '11111111-2222-4333-8444-555555555555',
    childId = '11111111-2222-4333-8444-555555555556';
  const plan = await admitComposition(
    source('main', {
      ...rootBody,
      max_parallel: 1,
      nodes: [...rootBody.nodes, { id: 'final', type: 'output' }],
      edges: [...rootBody.edges, { from: 'summarize', to: 'final' }],
    }),
    reader(),
  );
  const store = new InMemoryRunStore();
  const host = createInMemoryHost({ store });
  const sandbox = await createExpressionSandbox();
  const join = async (job: ChildInvocation): Promise<ChildOutcome> => {
    const child = new WorkflowEngine({ host, executor: createStandardNodeExecutor({ sandbox }) });
    const binding = {
      plan: job.plan,
      runId: childId,
      parentLane: job.parentLane,
      parentRunId: job.parentRunId,
      current: () => true,
    };
    const handle = child.start({
      workflow: job.plan.definition,
      inputs: job.inputs,
      admittedRunId: childId,
      catalogAdmissionVersion: 3,
      composition: binding,
    });
    for await (const event of handle.events) {
      if (event.type === 'run:completed')
        return { status: 'completed', outputs: new Map(Object.entries(event.outputs)) };
    }
    return { status: 'failed', code: 'internal' };
  };
  const parent = new WorkflowEngine({
    host,
    executor: createStandardNodeExecutor({ sandbox, composition: { plan, join } }),
  });
  const basic = { workflow: plan.definition, inputs: { approved: false } };
  for (const marker of [undefined, 1, 2, 3] as const) {
    expect(() =>
      parent.start({ ...basic, ...(marker ? { catalogAdmissionVersion: marker } : {}) }),
    ).toThrow(/admission|reviewed/u);
  }
  const binding = { plan, runId: rootId, current: () => true, owns: () => true };
  const launch = {
    ...basic,
    admittedRunId: rootId,
    catalogAdmissionVersion: 3 as const,
    composition: binding,
  };
  expect(() =>
    parent.start({ ...launch, composition: { ...binding, current: () => false } }),
  ).toThrow(/reviewed/u);
  expect(() => parent.start({ ...launch, composition: { ...binding, plan: { ...plan } } })).toThrow(
    /reviewed/u,
  );
  expect(() =>
    parent.start({ ...launch, composition: { ...binding, parentRunId: childId } }),
  ).toThrow(/reviewed/u);
  const handle = parent.start(launch);
  const events: RunEvent[] = [];
  for await (const event of handle.events) events.push(event);
  expect(events.at(-1)).toMatchObject({
    type: 'run:completed',
    outputs: { final: { summary: { count: 2, flag: false, label: 'ok' } } },
  });
  const recorded = store.eventsFor(childId);
  const prefix = new InMemoryRunStore();
  for (const event of recorded.slice(0, 2)) await prefix.persistEvent(event);
  const recoveryHost = createInMemoryHost({ store: prefix });
  const recovery = new WorkflowEngine({
    host: recoveryHost,
    executor: createStandardNodeExecutor({ sandbox }),
  });
  const held = {
    runId: childId,
    parentRunId: rootId,
    type: 'run:cancelled',
    timestamp: new Date(0).toISOString(),
    sequenceNumber: 2,
  } as const;
  expect(await prefix.listInterruptedRuns()).toMatchObject([{ runId: childId, treeOwned: true }]);
  expect(await recovery.reconcile()).toEqual([]);
  await recoveryHost.terminalOutbox.put(held);
  expect(await recovery.reconcile()).toEqual([]);
  expect(await recovery.drainTerminalOutbox()).toEqual([]);
  expect(await recoveryHost.terminalOutbox.list()).toEqual([held]);
  expect(prefix.eventsFor(childId)).toEqual(recorded.slice(0, 2));
  expect(recorded.slice(0, 2)).toMatchObject([
    { type: 'run:started', sequenceNumber: 0, inputs: { count: 2, flag: false, label: 'ok' } },
    { type: 'run:admission_contract', sequenceNumber: 1, version: 3 },
  ]);
  for (const event of recorded) {
    if (event.type.startsWith('run:'))
      expect(event).toMatchObject({ parentRunId: rootId, runId: childId });
    else expect(event).not.toHaveProperty('parentRunId');
  }
  expect(reconstructCheckpointState(recorded)).toMatchObject({
    parentRunId: rootId,
    runStatus: 'completed',
  });
  expect(() =>
    reconstructCheckpointState(
      recorded.map((event) =>
        event.type === 'run:completed' ? { ...event, parentRunId: 'different' } : event,
      ),
    ),
  ).toThrow();
  expect(events.every((event) => !('parentRunId' in event))).toBe(true);
  // Restore exactly the parent prefix before it records the successful join.
  const history = store.eventsFor(rootId);
  const last = history.findIndex((e) => e.type === 'node:started' && e.nodeId === 'summarize');
  expect(last).toBeGreaterThan(0);
  const prior = history.slice(0, last + 1);
  const resumedStore = new InMemoryRunStore(JSON.stringify(plan.definition));
  // Rejoining already started work leaves exactly one last dispatch
  // for the output. Any second debit fails the continuation.
  const restoredPrefix = reconstructCheckpointState(prior);
  if (!restoredPrefix) throw new Error('Missing checkpoint');
  const resumedHost = createInMemoryHost({
    baseEpochMs: Date.parse(host.clock.now()),
    store: resumedStore,
    checkpointer: { load: () => Promise.resolve({ ...restoredPrefix, nodeDispatches: 499 }) },
  });
  for (const event of prior) await resumedStore.persistEvent(event);
  const completed = recorded.find((e) => e.type === 'run:completed');
  if (!completed) throw new Error('Missing terminal');
  const rejoin = vi.fn((job: ChildInvocation): Promise<ChildOutcome> => {
    expect(job.rejoinOnly).toBe(true);
    expect(job.parentRunId).toBe(rootId);
    return Promise.resolve({
      status: 'completed',
      outputs: new Map(Object.entries(completed.outputs)),
    });
  });
  for (const failed of [true, false]) {
    const start = prior.at(-1);
    if (start?.type !== 'node:started') throw Error('Missing child dispatch');
    const next = start.sequenceNumber + 1;
    const prefix: RunEvent[] = [
      ...prior,
      { ...start, sequenceNumber: next, nodeId: 'parallel', nodeType: 'transform' },
    ];
    if (failed)
      prefix.push({
        type: 'node:failed',
        timestamp: start.timestamp,
        runId: rootId,
        sequenceNumber: next + 1,
        nodeId: 'parallel',
        error: { code: 'validation', message: 'Cannot continue', retryable: false },
      });
    const suspended = new RunSuspensionReducer();
    for (const event of prior) suspended.apply(event);
    expect(suspended.isResumable(rootId)).toBe(true);
    const state = reconstructCheckpointState(prefix);
    expect(state?.childWaits?.size).toBe(1);
    expect(state?.unsafeReleasedDispatch).toBe(failed ? undefined : true);
    const held = new InMemoryRunStore(JSON.stringify(plan.definition));
    for (const event of prefix) await held.persistEvent(event);
    const stopped = new WorkflowEngine({
      host: createInMemoryHost({
        store: held,
        checkpointer: { load: () => Promise.resolve(state) },
      }),
      executor: createStandardNodeExecutor({ sandbox, composition: { plan, join: rejoin } }),
    });
    await expect(
      stopped.resumeFromCheckpoint({
        runId: rootId,
        workflow: plan.definition,
        composition: binding,
      }),
    ).rejects.toMatchObject({ code: 'admission_record_unreadable' });
    expect(held.eventsFor(rootId)).toHaveLength(prefix.length);
    expect(rejoin).not.toHaveBeenCalled();
  }
  const restored = new WorkflowEngine({
    host: resumedHost,
    executor: createStandardNodeExecutor({ sandbox, composition: { plan, join: rejoin } }),
  });
  await expect(
    restored.resumeFromCheckpoint({ runId: rootId, workflow: plan.definition }),
  ).rejects.toThrow();
  const resumed = await restored.resumeFromCheckpoint({
    runId: rootId,
    workflow: plan.definition,
    composition: binding,
  });
  const replay: RunEvent[] = [];
  for await (const event of resumed.events) replay.push(event);
  expect(replay.at(-1)).toMatchObject({
    type: 'run:completed',
    outputs: { final: { summary: { count: 2, flag: false, label: 'ok' } } },
  });
  expect(rejoin).toHaveBeenCalledTimes(1);
  expect(
    resumedStore
      .eventsFor(rootId)
      .filter((e) => e.type === 'node:started' && e.nodeId === 'summarize'),
  ).toHaveLength(1);
});
