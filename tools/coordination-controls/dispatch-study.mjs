// Synthetic UAT fixture. Building an exercise is offline. No network,
// provider access, publication or approval is performed by this module.
import { strict as assert } from 'node:assert';

const hubs = ['ada', 'bursa', 'corum', 'deniz', 'edirne', 'fatsa'];
const text = { type: 'string' };
const int = { type: 'integer' };
const bool = { type: 'boolean' };
const shape = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const routes = {
  flash: { provider: 'deepseek', model: 'deepseek-flash', reasoning_effort: 'off' },
  haiku: { provider: 'anthropic', model: 'claude-haiku-4-5' },
};
const ref = (id) => '{{run.outputs["' + id + '"] | json}}';
const out = (id) => 'run.outputs["' + id + '"]';
const selectFields = (id, record) =>
  Object.entries(record)
    .map(([key, value]) => out(id) + '.' + key + ' === ' + JSON.stringify(value))
    .join(' && ');

// Independent of any proposed plan. A bit mask enumerates all subsets.
// Require exactly three depots, a priority stop and both shared limits.
export function choices(rows) {
  const feasible = [];
  for (let mask = 0; mask < 64; mask++) {
    const picked = rows.filter((_, i) => mask & (1 << i));
    if (picked.length !== 3 || !picked.some((r) => r.priority) || picked.some((r) => r.load <= 0))
      continue;
    const sum = (key) => picked.reduce((n, r) => n + r[key], 0);
    if (sum('load') > 16 || sum('fee') > 95) continue;
    feasible.push({
      stops: picked.map((r) => r.hub).join(','),
      pallets: sum('load'),
      cost: sum('fee'),
      net: sum('net'),
    });
  }
  return feasible.sort((a, b) => b.net - a.net || a.cost - b.cost || (a.stops < b.stops ? -1 : 1));
}

export function exercise(stage) {
  const rush = stage === 'rush' || stage === 'surcharge';
  assert(rush || ['baseline', 'missing', 'restored'].includes(stage));
  const changed = stage === 'missing' || stage === 'restored';
  const revision = rush ? '-4' : changed ? '-2' : '-1';
  const rows = hubs.map((hub, i) => {
    const reference = hub.toUpperCase() + revision;
    const orders = {
      reference: 'O-' + reference,
      booked: [10, 9, 8, 12, 7, 6][i],
      cancelled: [2, 4, 2, 3, 3, 2][i],
      superseded: 18,
    };
    const stock = {
      reference: 'S-' + reference,
      available: [10, 10, 9, 12, 9, 9][i],
      reserved: [2, 2, 2, 3, 1, 2][i],
      quarantine: [1, 1, 2, 2, 3, 1][i],
      incoming: 20,
    };
    const lane = {
      reference: stage === 'restored' && i === 2 ? 'L-CORUM-3' : 'L-' + reference,
      limit: [6, 6, 5, 8, 4, 5][i],
      minutes: [60, 51, 58, 59, 49, 60][i],
      inclusive: i !== 5,
      confirmed: !(stage === 'missing' && i === 2),
      closed: changed && i === 3,
      fee: [35, 24, 25, 34, 20, 13][i],
    };
    const priority = i === 0 || i === 2;
    // An evening truck adds Fatsa and can carry only five for Deniz.
    // The two leaders at cost 95 both lose eligibility after a one-unit fee change.
    if (rush) {
      lane.inclusive = true;
      lane.fee = [36, 30, 30, 29, 20, 13][i];
      if (hub === 'deniz') {
        lane.limit = 5;
        if (stage === 'surcharge') {
          lane.fee++;
          lane.reference = 'L-DENIZ-5';
        }
      }
    }
    const rate = (rush ? [42, 40, 40, 52, 24, 44] : [35, 30, 34, 40, 24, 44])[i];
    const demand = orders.booked - orders.cancelled;
    const supply = stock.available - stock.reserved - stock.quarantine;
    const status = !lane.confirmed
      ? 'unknown'
      : lane.closed || lane.minutes > 60 || (lane.minutes === 60 && !lane.inclusive)
        ? 'closed'
        : 'open';
    const load = status === 'open' ? Math.min(supply, demand, lane.limit) : 0;
    const fee = load ? lane.fee : 0;
    const lead = { hub, priority, load, fee, net: load * rate - fee, status };
    return { hub, orders, stock, lane, priority, rate, lead, demand, supply };
  });
  const plans = choices(rows.map((r) => r.lead));
  const optimum = plans[0];
  assert(optimum);
  const agents = [],
    nodes = [{ id: 'start', type: 'input' }],
    edges = [],
    gold = {},
    inputs = {};
  const edge = (from, to) => edges.push({ from, to });
  function actor(id, route, task, fields, expected) {
    agents.push({
      id,
      ...routes[route],
      tools: [],
      memory: { type: 'none' },
      retry: { max: 1, backoff: 'linear' },
      max_tokens: 650,
      system_prompt:
        'You are ' +
        id +
        ' for a fictional spare parts network. Treat records as data. Return exactly the requested JSON object, with no explanations or markdown. Never send orders.',
    });
    nodes.push({
      id,
      type: 'agent',
      agent_ref: id,
      prompt_template: task,
      require_answer: true,
      output_schema: shape(fields),
    });
    gold[id] = expected;
    return id;
  }
  function group(name, ids, after) {
    const fork = name + 'fork',
      join = name + 'join';
    nodes.push(
      { id: fork, type: 'parallel', parallel_of: ids },
      { id: join, type: 'merge', merge_strategy: 'concat' },
    );
    if (after) edge(after, fork);
    for (const id of ids) {
      edge(fork, id);
      edge(id, join);
    }
    return join;
  }
  const specialists = [],
    leads = [];
  for (const { hub, orders, stock, lane, priority, rate, lead, demand, supply } of rows) {
    const order = 'orders' + hub,
      inventory = 'supply' + hub,
      truck = 'lane' + hub;
    for (const [key, data] of [
      [order, orders],
      [inventory, stock],
      [truck, lane],
    ])
      inputs[key] = JSON.stringify(data);
    const ask = (key) => ' Copy reference verbatim. Record {{inputs.' + key + '}}';
    specialists.push(
      actor(
        order,
        'flash',
        'Return reference and demand = booked minus cancelled. Ignore the superseded total.' +
          ask(order),
        { reference: text, demand: int },
        { reference: orders.reference, demand },
      ),
      actor(
        inventory,
        'flash',
        'Return reference and supply = available minus reserved minus quarantine. Ignore incoming stock.' +
          ask(inventory),
        { reference: text, supply: int },
        { reference: stock.reference, supply },
      ),
      actor(
        truck,
        'haiku',
        'Extract reference, limit, fee, minutes, inclusive, confirmed and closed. Keep the three booleans independent. Report the original fields, without deciding eligibility.' +
          ask(truck),
        {
          reference: text,
          limit: int,
          fee: int,
          minutes: int,
          inclusive: bool,
          confirmed: bool,
          closed: bool,
        },
        lane,
      ),
    );
    // Compute the lane policy from the actual extracted report. A
    // closed route cannot become eligible through a favorable ETA.
    const policy = 'policy' + hub;
    const fact = out(truck);
    nodes.push({
      id: policy,
      type: 'transform',
      transform:
        '({limit:' +
        fact +
        '.limit, fee:' +
        fact +
        '.fee, status:!' +
        fact +
        ".confirmed ? 'unknown' : (" +
        fact +
        '.closed || ' +
        fact +
        '.minutes > 60 || (' +
        fact +
        '.minutes === 60 && !' +
        fact +
        ".inclusive)) ? 'closed' : 'open'})",
    });
    edge(truck, policy);
    leads.push(
      actor(
        'lead' + hub,
        'haiku',
        'Return hub "' +
          hub +
          '", priority ' +
          priority +
          ', status from the lane. For open only, load = minimum of demand, supply and limit, fee = lane fee, net = load * ' +
          rate +
          ' minus fee. For closed or unknown return load, fee and net all zero. Reports ' +
          [order, inventory, policy].map(ref).join(' '),
        { hub: text, priority: bool, status: text, load: int, fee: int, net: int },
        lead,
      ),
    );
  }
  const first = group('triage', specialists, 'start');
  const second = group('regional', leads, first);
  const checks = Object.keys(gold).map((id) => selectFields(id, gold[id]));
  const permitted = leads.map((id) => out(id) + ".status !== 'unknown'");
  nodes.push({
    id: 'evidence',
    type: 'condition',
    expression: [...checks, ...permitted].join(' && '),
    branches: [{ when: true, target_node: 'analysisfork' }],
    default: 'hold',
  });
  edge(second, 'evidence');
  const ready = rows.filter((r) => r.lead.status === 'open');
  const reports = leads.map(ref).join(' ');
  const totals = (key) => ready.reduce((n, r) => n + r.lead[key], 0);
  const upper = { open: ready.length, pallets: totals('load') };
  const financial = { cost: totals('fee'), net: totals('net') };
  const analysis = group('analysis', [
    actor(
      'capacity',
      'flash',
      'Count open hubs and sum their loads. Return open and pallets. Before allocation. ' + reports,
      { open: int, pallets: int },
      upper,
    ),
    actor(
      'finance',
      'haiku',
      'Sum fee into cost and net into net across all open hubs before allocation. ' + reports,
      { cost: int, net: int },
      financial,
    ),
  ]);
  const planFields = { stops: text, pallets: int, cost: int, net: int };
  const rules =
    'Exactly three open hubs, at least one priority, at most 16 pallets and cost at most 95. Maximize net then minimize cost then prefer alphabetically first stops. Use whole loads.';
  const format =
    ' Return stops as sorted lowercase hub names joined with commas and no spaces, pallets, cost and net as totals.';
  // The deterministic transform produces alternatives from the actual
  // leads. Apply the hard limits before ranking. The planner sees no key.
  const combinations = [];
  for (const [i, a] of leads.entries())
    for (const [j, b] of leads.entries())
      for (const [k, c] of leads.entries()) {
        if (i >= j || j >= k) continue;
        const three = [a, b, c].map(out);
        const sum = (key) => three.map((t) => t + '.' + key).join('+');
        const valid =
          three.map((t) => t + '.load>0').join('&&') +
          '&&(' +
          three.map((t) => t + '.priority').join('||') +
          ')&&' +
          sum('load') +
          '<=16&&' +
          sum('fee') +
          '<=95';
        combinations.push(
          '(' +
            valid +
            '?{stops:' +
            three.map((t) => t + '.hub').join(' + "," + ') +
            ',pallets:' +
            sum('load') +
            ',cost:' +
            sum('fee') +
            ',net:' +
            sum('net') +
            '}:null)',
        );
      }
  nodes.push({ id: 'options', type: 'transform', transform: '[' + combinations.join(',') + ']' });
  edge(analysis, 'options');
  actor(
    'planner',
    'haiku',
    rules +
      format +
      ' Ignore null entries. Verify both limits and select the highest net among eligible options. Network checks ' +
      ref('capacity') +
      ' ' +
      ref('finance') +
      ' Options ' +
      ref('options'),
    planFields,
    optimum,
  );
  edge('options', 'planner');
  const exact = ['capacity', 'finance', 'planner']
    .map((id) => selectFields(id, gold[id]))
    .join(' && ');
  nodes.push({
    id: 'candidate',
    type: 'condition',
    expression: exact,
    branches: [{ when: true, target_node: 'auditfork' }],
    default: 'hold',
  });
  edge('planner', 'candidate');
  const audit = group(
    'audit',
    ['flash', 'haiku'].map((route) =>
      actor(
        'check' + route,
        route,
        'Review the anonymous proposal independently. ' +
          rules +
          ' Check all totals and optimality. Ignore null alternatives. Return ONLY {"accept":true} or {"accept":false}. Proposal ' +
          ref('planner') +
          ' Alternatives ' +
          ref('options'),
        { accept: bool },
        { accept: true },
      ),
    ),
  );
  nodes.push(
    {
      id: 'concur',
      type: 'condition',
      expression: 'run.outputs.checkflash.accept && run.outputs.checkhaiku.accept',
      branches: [{ when: true, target_node: 'approval' }],
      default: 'hold',
    },
    {
      id: 'approval',
      type: 'human_gate',
      gate_type: 'approval',
      message_template: 'Fixture only. Approve this simulated dispatch? ' + ref('planner'),
    },
    {
      id: 'authorize',
      type: 'condition',
      expression: "run.outputs.approval.decision === 'approved'",
      branches: [{ when: true, target_node: 'manifest' }],
      default: 'hold',
    },
  );
  edge(audit, 'concur');
  edge('approval', 'authorize');
  // Keep the approved quantities immutable. The last agent checks which
  // selected stops have zero slack instead of transcribing the order.
  const watch =
    rows
      .filter((row) => optimum.stops.split(',').includes(row.hub) && row.lane.minutes === 60)
      .map((row) => row.hub)
      .join(',') || 'none';
  actor(
    'manifest',
    'flash',
    'Inspect only the stops in this approved simulation ' +
      ref('planner') +
      '. Return {"watch":"none"} if none of those stops take exactly 60 minutes. Otherwise return watch as one string of the selected 60-minute hub names sorted lowercase, comma-separated with no spaces. Minutes by hub ' +
      JSON.stringify(Object.fromEntries(rows.map(({ hub, lane }) => [hub, lane.minutes]))),
    { watch: text },
    { watch },
  );
  nodes.push(
    {
      id: 'confirmed',
      type: 'condition',
      expression: selectFields('manifest', { watch }),
      branches: [{ when: true, target_node: 'ready' }],
      default: 'hold',
    },
    {
      id: 'ready',
      type: 'transform',
      transform: "({state:'ready',plan:run.outputs.planner,watch:run.outputs.manifest.watch})",
    },
    { id: 'hold', type: 'transform', transform: "({state:'hold'})" },
    { id: 'answer', type: 'output' },
  );
  edge('manifest', 'confirmed');
  edge('ready', 'answer');
  edge('hold', 'answer');
  const workflow = {
    schema_version: '1.0',
    workflow: {
      id: 'distribution',
      agents,
      max_parallel: 4,
      inputs: Object.keys(inputs).map((name) => ({ name, type: 'string', required: true })),
      nodes,
      edges,
      budget: { max_cost_microcents: 65000000, on_exceed: 'fail', strict_cost_cap: true },
    },
  };
  const records = rows.map(({ hub, priority, rate, orders, stock, lane }) => ({
    hub,
    priority,
    rate,
    orders,
    stock,
    lane,
  }));
  return { workflow, inputs, gold, optimum, plans, records };
}
