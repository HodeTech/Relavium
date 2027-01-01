import { exercise } from './dispatch-study.mjs';
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import {
  WorkflowEngine,
  parseWorkflow,
  createStandardNodeExecutor,
  createExpressionSandbox,
  createInMemoryHost,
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
  const errors = [];
  for await (const event of h.events) {
    end = event;
    if (event.type === 'human_gate:paused') {
      gates++;
      await engine.resume(h.runId, event.gateId, { decision, decidedBy: 'fixture-owner' });
    }
    if (event.type === 'node:failed') errors.push([event.nodeId, event.error?.message]);
  }
  equal((await h.depart()).kind, 'closed');
  return { handed, gates, end, errors };
}
for (const stage of ['baseline', 'missing', 'restored'])
  test('dispatch ' + stage, async () => {
    const { handed, gates, end, errors } = await simulate(stage, undefined, 'approved');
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
  ['wrong tie or lower net', { planner: plans[1] }, 27],
  ['refused by auditor', { checkflash: { accept: false } }, 29],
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
