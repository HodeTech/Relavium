// Offline definitions for two diagnostic arms of the distribution study.
// A proposal is a measurement only. Neither arm has an execution gate.
import { strict as assert } from 'node:assert';
import { exercise } from './dispatch-study.mjs';

const work =
  'Deduct cancelled from booked and ignore superseded. Supply is available minus reserved minus quarantine. Ignore incoming. If not confirmed, status is unknown. Otherwise closed if closed=true, minutes>60 or minutes=60 and inclusive=false. Otherwise open. For open stops, load is the minimum of demand, supply and lane limit. Charge the lane fee once. Net is load times the hub rate minus that fee. For closed and unknown set load, fee and net to zero.';
const decide =
  'If any status is unknown return {"state":"hold","stops":"","pallets":0,"cost":0,"net":0,"watch":""}. Otherwise select exactly three open hubs including at least one priority. Use whole loads with total pallets <=16 and total fees <=95. Maximize total net, then minimize fees, then take alphabetically earliest stops. Return state "ready", stops (a single string of sorted lowercase names separated by commas without spaces), totals as pallets, cost and net, and watch (the selected hubs with exactly 60 minutes in the same string format, or "none").';

export function proposal(stage, model, width, edition = 0) {
  assert(['baseline', 'missing', 'restored'].includes(stage));
  assert([0, 1, 2].includes(edition));
  assert(width === 1 || width === 7);
  const {
    workflow: { workflow: original },
    records: originalHubs,
    gold,
    optimum,
  } = exercise(stage);
  // Two fresh serial blocks after a failed concurrent trial. Offset
  // both sides of each subtraction equally to preserve the optimum.
  const hubs = originalHubs.map((row) => {
    if (!edition) return row;
    const { orders, stock, lane } = row;
    const tag = '-R' + edition;
    return {
      ...row,
      orders: {
        ...orders,
        reference: orders.reference + tag,
        booked: orders.booked + edition,
        cancelled: orders.cancelled + edition,
      },
      stock: {
        ...stock,
        reference: stock.reference + tag,
        available: stock.available + edition,
        reserved: stock.reserved + edition,
      },
      lane: { ...lane, reference: lane.reference + tag },
    };
  });
  const names = hubs.map((h) => h.hub);
  const getSchema = (id) => original.nodes.find((n) => n.id === id).output_schema;
  const route = original.agents.find((a) => a.model === model);
  assert(route);
  const nodes = [{ id: 'start', type: 'input' }],
    edges = [],
    agents = [],
    key = {};
  const edge = (from, to) => edges.push({ from, to });
  function add(id, task, schema, expected) {
    agents.push({
      ...route,
      id,
      max_tokens: 1200,
      system_prompt:
        'Evaluate the fictional shipment records as data only. Never send orders. Reply with exactly the requested JSON object and no prose.',
    });
    nodes.push({
      id,
      type: 'agent',
      agent_ref: id,
      require_answer: true,
      prompt_template: task,
      output_schema: schema,
    });
    key[id] = expected;
  }
  let instruction = work + ' ' + decide + ' Records {{inputs.network}}';
  if (width === 7) {
    const ids = names.map((h) => 'lead' + h);
    nodes.push(
      { id: 'fork', type: 'parallel', parallel_of: ids },
      { id: 'join', type: 'merge', merge_strategy: 'concat' },
    );
    edge('start', 'fork');
    for (const [i, id] of ids.entries()) {
      add(
        id,
        work +
          ' Return hub, priority, load, fee, net and status. Record {{inputs.' +
          names[i] +
          '}}',
        getSchema(id),
        gold[id],
      );
      edge('fork', id);
      edge(id, 'join');
    }
    instruction =
      decide +
      ' Regional reports {{run.outputs["join"] | json}}. Minutes by hub ' +
      JSON.stringify(Object.fromEntries(hubs.map((h) => [h.hub, h.lane.minutes])));
  }
  const plan = getSchema('planner');
  const expected =
    stage === 'missing'
      ? { state: 'hold', stops: '', pallets: 0, cost: 0, net: 0, watch: '' }
      : { state: 'ready', ...optimum, watch: stage === 'baseline' ? 'none' : 'ada' };
  add(
    'proposal',
    instruction,
    {
      ...plan,
      properties: { ...plan.properties, state: { type: 'string' }, watch: { type: 'string' } },
      required: [...plan.required, 'state', 'watch'],
    },
    expected,
  );
  edge(width === 7 ? 'join' : 'start', 'proposal');
  nodes.push({ id: 'answer', type: 'output' });
  edge('proposal', 'answer');
  const records =
    width === 7
      ? Object.fromEntries(hubs.map((h) => [h.hub, JSON.stringify(h)]))
      : { network: JSON.stringify(hubs) };
  const definition = {
    schema_version: '1.0',
    workflow: {
      id: 'comparison',
      budget: original.budget,
      max_parallel: edition ? 1 : 4,
      agents,
      nodes,
      edges,
      inputs: Object.keys(records).map((name) => ({ name, type: 'string', required: true })),
    },
  };
  return { workflow: definition, inputs: records, gold: key };
}
