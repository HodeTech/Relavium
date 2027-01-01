import { triage, assessment } from './engineering-triage.mjs';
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

const panels = ['intake', 'quality', 'continuity', 'policy'];
function verifyRequest(request, provider, member, team, effort, inputs, replies) {
  const senior = panels.includes(member) || member === 'owner';
  const haiku = team === 'mixed' && senior;
  equal(provider, haiku ? 'anthropic' : 'deepseek');
  equal(request.model, haiku ? 'claude-haiku-4-5' : 'deepseek-flash');
  equal(request.reasoningEffort, haiku ? undefined : (effort ?? 'off'));
  equal(request.maxTokens, 8192);
  deepStrictEqual(request.tools ?? [], []);
  equal(request.messages.length, 1);
  const text = request.messages[0].content[0].text;
  if (team === 'four') {
    const offset = panels.indexOf(member) * 3;
    for (const [i, [key, input]] of Object.entries(inputs).entries()) {
      const assigned = i >= offset && i < offset + 3;
      equal(text.includes(input), assigned);
      if (assigned) ok(text.includes(key + ' ' + input));
    }
    return;
  }
  for (const [id, input] of Object.entries(inputs))
    equal(text.includes(input), member === id || member === 'solo');
  if (member === 'owner')
    ok(text.endsWith(panels.map((id) => JSON.stringify(replies[id], null, 2)).join(' ')));
  else if (senior) {
    const offset = panels.indexOf(member) * 3;
    const reports = Object.keys(inputs)
      .slice(offset, offset + 3)
      .map((id) => replies[id]);
    ok(text.endsWith(JSON.stringify(reports, null, 2)));
  }
}

async function simulate(stage, team, decision, fault, effort) {
  const { gold, workflow, inputs } = triage(stage, team, effort);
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
            const member = /You are ([a-z0-9]+) in/u.exec(request.system)?.[1];
            ok(Object.hasOwn(replies, member));
            verifyRequest(request, id, member, team, effort, inputs, replies);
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
  const results = {};
  const merges = {};
  let summary;
  const gates = [];
  for await (const event of h.events) {
    end = event;
    if (event.type === 'node:completed') {
      if (Object.hasOwn(gold, event.nodeId)) results[event.nodeId] = event.output;
      if (event.nodeId === 'summary') summary = event.output;
      if (event.nodeId.endsWith('join')) merges[event.nodeId] = event.output;
    }
    if (event.type === 'human_gate:paused') {
      if (team === 'four') {
        const report = Object.assign({}, ...panels.map((k) => replies[k]));
        const rows = Object.values(report);
        deepStrictEqual(summary, {
          report,
          gaps: rows.filter((r) => r.action === 'gap').length,
          blockers: rows.filter((r) => !['clear', 'single', 'resume', 'gap'].includes(r.action))
            .length,
        });
        ok(event.message.includes('summary ' + JSON.stringify(summary, null, 2)));
      } else
        for (const [id, row] of Object.entries(results)) {
          ok(event.message.includes(id + ' ' + JSON.stringify(row, null, 2)));
        }
      const verdict = assessment(gold, results).exact ? decision : 'rejected';
      gates.push(verdict);
      await engine.resume(h.runId, event.gateId, { decision: verdict, decidedBy: 'fixture-owner' });
    }
  }
  equal((await h.depart()).kind, 'closed');
  equal(end.type, 'run:completed', JSON.stringify(end.error));
  deepStrictEqual(gates, [fault ? 'rejected' : decision]);
  deepStrictEqual(handed.sort(), Object.keys(gold).sort());
  if (team === 'four')
    deepStrictEqual(
      merges.join,
      panels.map((k) => replies[k]),
    );
  else if (team !== 'solo') {
    for (const [i, name] of ['intake', 'quality', 'continuity', 'policy'].entries()) {
      const ids = Object.keys(gold)
        .filter((id) => /^n[0-9]/u.test(id))
        .slice(i * 3, i * 3 + 3);
      deepStrictEqual(
        merges[name + 'join'],
        ids.map((id) => replies[id]),
      );
    }
  }
  equal(end.outputs.answer.decision, gates[0]);
  const report =
    team === 'four'
      ? summary.report
      : team === 'solo'
        ? results.solo
        : Object.fromEntries(Object.keys(inputs).map((id) => [id, results[id]]));
  deepStrictEqual(end.outputs.answer.report, gates[0] === 'approved' ? report : null);
}
for (const effort of ['low', 'medium', 'high', 'max']) {
  test('Flash effort ' + effort + ' keeps the same task and tool scope', () =>
    simulate('original', 'panel', 'approved', undefined, effort),
  );
}
for (const stage of ['original', 'redacted', 'corrected']) {
  for (const team of ['solo', 'panel', 'mixed', 'four']) {
    test(team + ' triage ' + stage, () => simulate(stage, team, 'approved'));
  }
}
test('mutating one experiment cannot change the next group', () => {
  const { workflow } = triage('original', 'four');
  const fork = workflow.workflow.nodes.find((n) => n.id === 'fork');
  fork.parallel_of.pop();
  const fresh = triage('original', 'four');
  deepStrictEqual(fresh.workflow.workflow.nodes.find((n) => n.id === 'fork').parallel_of, panels);
});
test('a wrong reader blocks acceptance even if both summaries match', () =>
  simulate('original', 'mixed', 'approved', { n08: { action: 'resume', count: 100 } }));
test('the summary follows the actual wrong assignment and the report stays withheld', () => {
  const { gold } = triage('redacted', 'four');
  return simulate('redacted', 'four', 'approved', {
    intake: { ...gold.intake, n02: { action: 'both', count: 2 } },
  });
});
test('the owner can decline an accurate report', () => simulate('corrected', 'panel', 'rejected'));
test('compare identical records and account for changed or missing proof', () => {
  for (const [stage, blockers, gaps] of [
    ['original', 9, 1],
    ['redacted', 8, 2],
    ['corrected', 8, 1],
  ]) {
    const { inputs, gold } = triage(stage, 'mixed');
    const one = triage(stage, 'solo');
    const four = triage(stage, 'four');
    deepStrictEqual(four.inputs, inputs);
    deepStrictEqual(Object.assign({}, ...Object.values(four.gold)), one.gold.solo);
    deepStrictEqual(one.inputs, inputs);
    for (const [id, row] of Object.entries(one.gold.solo)) deepStrictEqual(row, gold[id]);
    deepStrictEqual(gold.owner, { blockers, gaps });
    equal(assessment(gold, {}).exact, false);
    equal(assessment(gold, { ...gold, extra: true }).exact, false);
  }
});
