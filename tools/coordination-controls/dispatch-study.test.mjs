import { proposal } from './dispatch-baselines.mjs';
import { choices, exercise } from './dispatch-study.mjs';
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import {
  WorkflowEngine,
  parseWorkflow,
  createStandardNodeExecutor,
  createExpressionSandbox,
  createInMemoryHost,
  createWorkflowContextProjection,
  ownSecretInputNames,
} from '../../packages/core/dist/index.js';
import { defaultProviders, effortTiersFor } from '../../packages/llm/dist/index.js';

const sandbox = await createExpressionSandbox();

async function simulate(stage, fault, decision) {
  const { gold, workflow, inputs } = exercise(stage);
  const replies = { ...gold };
  if (fault) Object.assign(replies, fault);
  const handed = [];
  const models = defaultProviders();
  const engine = new WorkflowEngine({
    host: createInMemoryHost(),
    executor: createStandardNodeExecutor({
      sandbox,
      agent: {
        resolveProvider: (id) => ({
          id,
          supports: models[id].supports,
          generate: () => {
            throw Error('offline');
          },
          async *stream(request) {
            const member = /You are ([a-z]+) for/u.exec(request.system)?.[1];
            ok(Object.hasOwn(replies, member));
            handed.push(member);
            yield { type: 'text_delta', text: JSON.stringify(replies[member]) };
            yield {
              type: 'stop',
              stopReason: 'stop',
              usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 6 } },
            };
          },
        }),
        resolveEffortTiers: effortTiersFor,
        tools: [],
        registry: {
          has: () => false,
          list: () => [],
          dispatch: () => Promise.reject(Error('tools excluded')),
        },
        keyFor: () => 'offline-placeholder',
        sleep: () => Promise.resolve(),
        now: Date.now,
      },
    }),
  });
  const h = engine.start({ workflow: parseWorkflow(JSON.stringify(workflow)), inputs });
  let end;
  let gates = 0;
  const transforms = new Map();
  const errors = [];
  for await (const event of h.events) {
    end = event;
    if (
      event.type === 'node:completed' &&
      (event.nodeId.startsWith('policy') || event.nodeId === 'options')
    )
      transforms.set(event.nodeId, event.output);
    if (event.type === 'human_gate:paused') {
      gates++;
      await engine.resume(h.runId, event.gateId, { decision, decidedBy: 'fixture-owner' });
    }
    if (event.type === 'node:failed') errors.push([event.nodeId, event.error?.message]);
  }
  equal((await h.depart()).kind, 'closed');
  return { handed, gates, end, errors, transforms };
}
for (const stage of ['baseline', 'missing', 'restored'])
  test('dispatch ' + stage, async () => {
    const { handed, gates, end, errors, transforms } = await simulate(stage, undefined, 'approved');
    // A scripted reply can hide a broken transform. Inspect the actual
    // engine results at both handoffs, including unselected alternatives.
    const { plans } = exercise(stage);
    const expectedStatus = [
      'open',
      'open',
      stage === 'missing' ? 'unknown' : 'open',
      stage === 'baseline' ? 'open' : 'closed',
      'open',
      'closed',
    ];
    for (const [i, name] of ['ada', 'bursa', 'corum', 'deniz', 'edirne', 'fatsa'].entries()) {
      deepStrictEqual(transforms.get('policy' + name), {
        limit: [6, 6, 5, 8, 4, 5][i],
        fee: [35, 24, 25, 34, 20, 13][i],
        status: expectedStatus[i],
      });
    }
    if (stage === 'missing') equal(transforms.has('options'), false);
    else {
      const options = transforms.get('options');
      equal(options.length, 20);
      deepStrictEqual(
        options.filter(Boolean).sort((a, b) => b.net - a.net),
        plans,
      );
    }
    equal(end.type, 'run:completed', JSON.stringify(errors));
    const expected =
      stage === 'missing'
        ? { state: 'hold' }
        : {
            state: 'ready',
            watch: stage === 'baseline' ? 'none' : 'ada',
            plan:
              stage === 'baseline'
                ? { stops: 'corum,deniz,edirne', pallets: 16, cost: 79, net: 467 }
                : { stops: 'ada,bursa,corum', pallets: 16, cost: 84, net: 446 },
          };
    deepStrictEqual(end.outputs.answer, expected);
    equal(gates, stage === 'missing' ? 0 : 1);
    equal(handed.length, stage === 'missing' ? 24 : 30);
    equal(new Set(handed).size, handed.length);
  });

test('a stale lane reference cannot confirm the restored snapshot', async () => {
  const previous = exercise('missing').gold.lanecorum;
  const current = exercise('restored').gold.lanecorum;
  const { handed, gates, end } = await simulate(
    'restored',
    {
      lanecorum: { ...current, reference: previous.reference },
    },
    'approved',
  );
  equal(end.type, 'run:completed');
  deepStrictEqual(end.outputs.answer, { state: 'hold' });
  equal(gates, 0);
  equal(handed.length, 24);
  ok(!handed.includes('planner'));
});

const { gold, plans } = exercise('baseline');
for (const [name, fault, length] of [
  ['overlooked lane closure', { lanefatsa: { ...gold.lanefatsa, inclusive: true } }, 24],
  ['wrong source', { ordersada: { ...gold.ordersada, reference: 'O-BURSA-1' } }, 24],
  [
    'excess pallets',
    { planner: { stops: 'ada,corum,deniz', pallets: 18, cost: 94, net: 566 } },
    27,
  ],
  ['lower net', { planner: plans[1] }, 27],
  ['refused by auditor', { checkflash: { accept: false } }, 29],
  ['refused by second auditor', { checkhaiku: { accept: false } }, 29],
  ['missing approval', undefined, 29],
  ['wrong deadline in final manifest', { manifest: { watch: 'fatsa' } }, 30],
  ['substituted totals', { capacity: { open: 5, pallets: 0 } }, 27],
]) {
  test('keeps the dispatch on hold for ' + name, async () => {
    const reject = name === 'missing approval';
    const { handed, gates, end, errors } = await simulate(
      'baseline',
      fault,
      reject ? 'rejected' : 'approved',
    );
    equal(end.type, 'run:completed', JSON.stringify(errors));
    deepStrictEqual(end.outputs.answer, { state: 'hold' });
    equal(handed.length, length);
    equal(gates, reject || length === 30 ? 1 : 0);
    if (length < 29) ok(!handed.includes('checkhaiku') && !handed.includes('checkflash'));
    if (length < 30) ok(!handed.includes('manifest'));
  });
}
for (const missing of [null, {}, '', { accept: true }]) {
  test('rejects an absent or unbound proposal ' + JSON.stringify(missing), async () => {
    const { handed, gates, end } = await simulate('baseline', { planner: missing }, 'approved');
    equal(end.type, 'run:failed');
    equal(gates, 0);
    equal(handed.length, 27);
    ok(
      !handed.includes('checkflash') &&
        !handed.includes('checkhaiku') &&
        !handed.includes('manifest'),
    );
  });
}

test('the oracle accepts 95, excludes 96 and ranks ties by cost then name', () => {
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((hub, i) => ({
    hub,
    load: [7, 8, 1, 1, 1, 1][i],
    fee: [50, 40, 5, 4, 4, 6][i],
    priority: i === 0,
    net: i < 2 ? 100 : 1,
  }));
  const options = choices(rows).filter((p) => p.stops.startsWith('a,b,'));
  deepStrictEqual(
    options.map((p) => [p.stops, p.cost]),
    [
      ['a,b,d', 94],
      ['a,b,e', 94],
      ['a,b,c', 95],
    ],
  );
});

test('the workflow itself filters costs above 95 before planning', () => {
  for (const [fee, admitted] of [
    [41, true],
    [42, false],
  ]) {
    // Evaluate the transform alone with a controlled lead for this boundary
    // exercise only. The normal evidence gate intentionally rejects edits.
    const { workflow } = exercise('baseline');
    const expression = workflow.workflow.nodes.find((n) => n.id === 'options').transform;
    const outputs = { ...gold, leadcorum: { ...gold.leadcorum, fee } };
    const options = sandbox.evaluate({
      kind: 'transform',
      expression,
      scope: {
        outputs,
        inputs: {},
        ctx: createWorkflowContextProjection({ values: {}, deniedKeys: [], orderedKeys: [] }),
        deniedInputNames: ownSecretInputNames([]).deniedInputNames,
      },
    });
    equal(
      options.some((o) => o?.stops === 'corum,deniz,edirne'),
      admitted,
    );
  }
});

test('an evening tie at both ceilings changes after one revised lane fee', async () => {
  const { inputs, plans } = exercise('rush');
  const changed = exercise('surcharge');
  deepStrictEqual(
    Object.keys(inputs).filter((k) => inputs[k] !== changed.inputs[k]),
    ['lanedeniz'],
  );
  const originalLane = JSON.parse(inputs.lanedeniz);
  equal(originalLane.reference, 'L-DENIZ-4');
  equal(originalLane.fee, 29);
  deepStrictEqual(JSON.parse(changed.inputs.lanedeniz), {
    ...originalLane,
    reference: 'L-DENIZ-5',
    fee: 30,
  });
  const winner = { stops: 'ada,bursa,deniz', pallets: 16, cost: 95, net: 617 };
  const revised = { stops: 'ada,deniz,fatsa', pallets: 15, cost: 79, net: 609 };
  deepStrictEqual(plans.slice(0, 2), [winner, { ...winner, stops: 'ada,corum,deniz' }]);
  deepStrictEqual(changed.optimum, revised);
  for (const [stage, plan, watch, eligible] of [
    ['rush', winner, 'ada', 15],
    ['surcharge', revised, 'ada,fatsa', 13],
  ]) {
    const { end, handed, gates, transforms } = await simulate(stage, undefined, 'approved');
    equal(handed.length, 30);
    equal(gates, 1);
    equal(end.type, 'run:completed');
    deepStrictEqual(end.outputs.answer, { state: 'ready', plan, watch });
    const valid = transforms.get('options').filter(Boolean);
    equal(valid.length, eligible);
    deepStrictEqual(
      valid.sort((a, b) => b.net - a.net || a.cost - b.cost),
      exercise(stage).plans,
    );
  }
  const stale = await simulate('surcharge', { planner: winner }, 'approved');
  equal(stale.gates, 0);
  deepStrictEqual(stale.end.outputs.answer, { state: 'hold' });
  const partial = await simulate('surcharge', { manifest: { watch: 'ada' } }, 'approved');
  equal(partial.gates, 1);
  deepStrictEqual(partial.end.outputs.answer, { state: 'hold' });
});

test('the proposal arms receive identical source records with no expected answers', () => {
  for (const stage of ['baseline', 'missing', 'restored']) {
    const { inputs } = exercise(stage);
    for (const model of ['deepseek-flash', 'claude-haiku-4-5']) {
      const solo = proposal(stage, model, 1);
      const team = proposal(stage, model, 7);
      const network = JSON.parse(solo.inputs.network);
      equal(network.length, 6);
      deepStrictEqual(
        network,
        Object.values(team.inputs).map((r) => JSON.parse(r)),
      );
      for (const row of network) {
        deepStrictEqual(Object.keys(row).sort(), [
          'hub',
          'lane',
          'orders',
          'priority',
          'rate',
          'stock',
        ]);
        for (const [role, key] of [
          ['orders', 'orders'],
          ['stock', 'supply'],
          ['lane', 'lane'],
        ])
          deepStrictEqual(row[role], JSON.parse(inputs[key + row.hub]));
      }
      deepStrictEqual(solo.gold.proposal, team.gold.proposal);
      for (const variant of [solo, team]) {
        const { workflow } = parseWorkflow(JSON.stringify(variant.workflow));
        equal(workflow.agents.length, variant === solo ? 1 : 7);
        ok(workflow.agents.every((a) => a.model === model && a.tools.length === 0));
        ok(workflow.nodes.every((n) => n.type !== 'human_gate'));
      }
    }
  }
});

test('serial diagnostic inputs rotate references and preserve the actual quantities', () => {
  for (const stage of ['baseline', 'missing', 'restored']) {
    const original = exercise(stage);
    for (const edition of [1, 2]) {
      const { inputs, workflow } = proposal(stage, 'deepseek-flash', 7, edition);
      equal(workflow.workflow.max_parallel, 1);
      for (const model of ['deepseek-flash', 'claude-haiku-4-5']) {
        const solo = proposal(stage, model, 1, edition);
        const team = proposal(stage, model, 7, edition);
        deepStrictEqual(team.inputs, inputs);
        deepStrictEqual(
          JSON.parse(solo.inputs.network),
          Object.values(inputs).map((record) => JSON.parse(record)),
        );
        for (const variant of [solo, team]) {
          const parsed = parseWorkflow(JSON.stringify(variant.workflow)).workflow;
          equal(parsed.max_parallel, 1);
          ok(parsed.agents.every((agent) => agent.model === model && !agent.tools.length));
          deepStrictEqual(variant.gold.proposal, proposal(stage, model, 1).gold.proposal);
        }
      }
      for (const row of original.records) {
        const fresh = JSON.parse(inputs[row.hub]);
        const { orders, stock, lane } = fresh;
        for (const role of ['orders', 'stock', 'lane'])
          equal(fresh[role].reference, row[role].reference + '-R' + edition);
        equal(orders.booked - orders.cancelled, row.orders.booked - row.orders.cancelled);
        equal(
          stock.available - stock.reserved - stock.quarantine,
          row.stock.available - row.stock.reserved - row.stock.quarantine,
        );
        deepStrictEqual({ ...lane, reference: row.lane.reference }, row.lane);
      }
    }
  }
});
