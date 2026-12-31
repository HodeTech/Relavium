// Phase 2.7 UAT 2. These policies belong to the independent fixture.
// Supply only data through inputs. Exercise the standard sandbox, authored
// validation and the consumer, without a provider or an external action.
import type { RunEvent } from '@relavium/shared';
import { beforeAll, expect, it } from 'vitest';
import { createExpressionSandbox, type ExpressionSandbox } from '../expression/sandbox.js';
import { parseWorkflow } from '../parser.js';
import { WorkflowEngine } from './engine.js';
import { createInMemoryHost } from './execution-host.js';
import { createStandardNodeExecutor } from './node-handlers/dispatcher.js';

let sandbox: ExpressionSandbox;
beforeAll(async () => {
  sandbox = await createExpressionSandbox();
});

// A reviewed computation produces the key without reading candidate claims.
// Compare ordered record tuples, including supporting evidence and owners.
// A disputed return must not even enter the summary step.
async function check(rule: string, source: object, expected: unknown[], wrong: unknown[]) {
  const workflow = parseWorkflow(
    JSON.stringify({
      schema_version: '1.0',
      workflow: {
        id: 'verify',
        inputs: ['source', 'evidence', 'final'].map((name) => ({
          name,
          type: 'string',
          required: true,
        })),
        nodes: [
          {
            id: 'key',
            type: 'transform',
            transform: '((s)=>{' + rule + '})(JSON.parse(inputs.source))',
          },
          {
            id: 'verify',
            type: 'transform',
            transform: 'JSON.stringify(run.outputs.key) === inputs.evidence',
            output_schema: { const: true },
          },
          { id: 'summary', type: 'transform', transform: 'JSON.parse(inputs.final)' },
          {
            id: 'compare',
            type: 'transform',
            transform:
              'JSON.stringify(run.outputs.key) === JSON.stringify(run.outputs.summary) ? run.outputs.summary : null',
            output_schema: { type: 'array' },
          },
          { id: 'accept', type: 'output' },
        ],
        edges: [
          { from: 'key', to: 'verify' },
          { from: 'verify', to: 'summary' },
          { from: 'summary', to: 'compare' },
          { from: 'compare', to: 'accept' },
        ],
      },
    }),
  );
  for (const first of ['verify', 'compare', 'accept']) {
    const engine = new WorkflowEngine({
      host: createInMemoryHost(),
      executor: createStandardNodeExecutor({ sandbox }),
    });
    const handle = engine.start({
      workflow,
      inputs: {
        source: JSON.stringify(source),
        evidence: JSON.stringify(first === 'verify' ? wrong : expected),
        final: JSON.stringify(first === 'compare' ? wrong : expected),
      },
    });
    const events: RunEvent[] = [];
    for await (const event of handle.events) events.push(event);
    expect(await handle.depart()).toMatchObject({ kind: 'closed', effectNeedsAttention: false });
    expect(events.find((e) => e.type === 'node:completed' && e.nodeId === 'key')).toMatchObject({
      output: expected,
    });
    const starts = events.filter((e) => e.type === 'node:started').map((e) => e.nodeId);
    expect(starts.includes('summary')).toBe(first !== 'verify');
    expect(starts.includes('accept')).toBe(first === 'accept');
    if (first === 'accept')
      expect(events.at(-1)).toMatchObject({ type: 'run:completed', outputs: { accept: expected } });
    else
      expect(events.find((e) => e.type === 'node:failed')).toMatchObject({
        nodeId: first,
        error: { code: 'validation' },
      });
  }
}

const cutoff = `
const rules=s.rules.filter(r=>r.signed && r.version===s.version);
const base=rules.find(r=>r.id==='P1');
const cold=s.saturday && s.cold;
const rule=cold?rules.find(r=>r.id==='P2'):base;
if(!base || !rule || s.offset===null) return ['unknown'];
const time=s.scan+s.offset;
return ['KR-18',time<rule.at || (rule.inclusive && time===rule.at)?'load':'hold',rule.clock,cold?[base.id,rule.id,'L7']:[base.id,'L7']];
`;
it.each([
  [-1, false, true, 'load'],
  [0, false, true, 'hold'],
  [1, false, true, 'hold'],
  [0, true, true, 'load'],
  [0, false, false, 'load'],
] as const)(
  'S01 signed cutoff and evidence with delta %i, inclusive %s, cold %s',
  async (delta, inclusive, cold, action) => {
    const packet = {
      version: 2,
      saturday: true,
      cold,
      scan: 14 * 3600 + 1800 + delta,
      offset: 3 * 3600,
      rules: [
        ...Array.from({ length: 10 }, () => ({ id: 'P2', version: 2, signed: false, at: 66600 })),
        { id: 'P2', version: 1, signed: true, at: 66600 },
        { id: 'P1', version: 2, signed: true, at: 64800, clock: '18:00:00', inclusive: true },
        { id: 'P2', version: 2, signed: true, at: 63000, clock: '17:30:00', inclusive },
      ],
    };
    const time = cold ? '17:30:00' : '18:00:00';
    const proof = cold ? ['P1', 'P2', 'L7'] : ['P1', 'L7'];
    const correct = ['KR-18', action, time, proof];
    await check(cutoff, packet, correct, ['KR-18', action, time, proof.slice(1)]);
    await check(cutoff, packet, correct, [
      'KR-18',
      action === 'hold' ? 'load' : 'hold',
      time,
      proof,
    ]);
    if (!delta && cold && !inclusive) {
      await check(cutoff, { ...packet, offset: null }, ['unknown'], correct);
      await check(
        cutoff,
        { ...packet, rules: packet.rules.filter((r) => r.id !== 'P1') },
        ['unknown'],
        correct,
      );
    }
  },
);

const handover = `
const order=s.events.slice().sort((a,b)=>a[1]-a[2]-(b[1]-b[2])).map(e=>e[0]);
const state=order.includes('C7')?'Handoff confirmed. Stock conflict unresolved.':'Dispatch unconfirmed.';
const reply=[state,s.started?'Review underway.':'Owner review required.',s.authorized?'We will update you tomorrow.':''].filter(Boolean).join(' ');
return [order,reply];
`;
it.each([false, true])('M02 separates dispatch, review and commitment with C7=%s', async (scan) => {
  const events = [
    ['R5', 510, 0],
    ['W2', 675, 180],
    ['W4', 505, 0],
    ['C3', 500, 0],
    ['T1', 480, 0],
    ...(scan ? [['C7', 501, 0]] : []),
  ];
  const order = ['T1', 'W2', 'C3', ...(scan ? ['C7'] : []), 'W4', 'R5'];
  for (const started of [false, true])
    for (const authorized of [false, true]) {
      const reply =
        (scan ? 'Handoff confirmed. Stock conflict unresolved. ' : 'Dispatch unconfirmed. ') +
        (started ? 'Review underway.' : 'Owner review required.') +
        (authorized ? ' We will update you tomorrow.' : '');
      expect(reply.split(/\s+/u).length).toBeLessThan(35);
      await check(
        handover,
        { events, started, authorized },
        [order, reply],
        [order, reply + (authorized ? ' Delivery guaranteed.' : ' We will update you tomorrow.')],
      );
      if (!started)
        await check(
          handover,
          { events, started, authorized },
          [order, reply],
          [order, reply.replace('Owner review required.', 'Review underway.')],
        );
    }
});

const warehouse = `
const seen=new Set(), index=new Map();
for(const [id,region,key] of s.deliveries){
 if(seen.has(id))continue;
 seen.add(id);
 index.set(region+':'+(s.versions[region]===8?String(Number(key)):key),id);
}
return [seen.size,s.deliveries.length,index.size,seen.size-index.size,Array.from(index.keys())];
`;
it('X04 separates accepted, delivered, stored and lost identities before and after restoring v7', async () => {
  const deliveries = [
    ['E1', 'east', '0018'],
    ['E2', 'east', '18'],
    ['W1', 'west', '0018'],
    ['W2', 'west', '18'],
    ['E1', 'east', '0018'],
  ];
  const before = [4, 5, 3, 1, ['east:18', 'west:0018', 'west:18']];
  const after = [4, 5, 4, 0, ['east:0018', 'east:18', 'west:0018', 'west:18']];
  await check(warehouse, { deliveries, versions: { east: 8, west: 7 } }, before, [
    5,
    5,
    3,
    2,
    before[4],
  ]);
  await check(warehouse, { deliveries, versions: { east: 7, west: 7 } }, after, before);
});

// The workflow enumerates by bits. The independent scorer expands each
// request once and carries the best feasible score conditional on each ID.
const supply = `
const requests=Array.from(new Map(s.rows.map(row=>[row[0],row])).values());
const valid=[];
for(let mask=0;mask<64;mask++){
 const subset=requests.filter((r,i)=>mask & (1<<i));
 const ids=subset.map(r=>r[0]).sort().join('');
 const used=subset.reduce((sum,r)=>sum+r[1],0);
 if(used>s.stock || (ids.includes('A') && !s.approved) ||
  (ids.includes('D') && !ids.includes('C')) ||
  (s.adapters<2 && ids.includes('B') && ids.includes('E')))continue;
 valid.push({ids,used,score:subset.reduce((sum,r)=>sum+r[2],0)});
}
valid.sort((a,b)=>b.score-a.score || a.used-b.used || (a.ids<b.ids?-1:1));
const best=valid[0];
return [best.ids,best.score,s.stock-best.used,requests.map(([id])=>[id,valid.find(row=>row.ids.includes(id))?.score??null]),valid.map(row=>row.ids).sort()];
`;
const branches = [
  ['A', 5, 42],
  ['B', 4, 33],
  ['C', 3, 27],
  ['D', 2, 21],
  ['E', 2, 19],
  ['F', 1, 9],
] as const;
it.each([
  [8, false, 1, 'CDEF', 76],
  [9, false, 1, 'BCD', 81],
  [9, true, 1, 'BCD', 81],
  [9, false, 2, 'BCD', 81],
  [0, true, 1, '', 0],
  [5, true, 1, 'CD', 48],
] as const)(
  'X06 verifies stock %i, approval %s and %i adapters, including every exclusion',
  async (stock, approved, adapters, winner, score) => {
    let all = [{ ids: '', devices: 0, students: 0 }];
    for (const [id, n, students] of branches) {
      all = all.concat(
        all.map((choice) => ({
          ids: choice.ids + id,
          devices: choice.devices + n,
          students: choice.students + students,
        })),
      );
    }
    expect(all).toHaveLength(64);
    const feasible = all.filter(
      ({ ids, devices }) =>
        devices <= stock &&
        (approved || !ids.startsWith('A')) &&
        !/^(?!.*C).*D/u.test(ids) &&
        (adapters === 2 || !/B.*E/u.test(ids)),
    );
    const ranking = feasible.sort(
      (a, b) =>
        b.students - a.students || a.devices - b.devices || a.ids.localeCompare(b.ids, 'en'),
    );
    const best = ranking[0];
    if (!best) throw Error('Empty selection missing');
    expect(best).toMatchObject({ ids: winner, students: score });
    const reasons = branches.map(([id]) => [
      id,
      ranking.find((choice) => choice.ids.includes(id))?.students ?? null,
    ]);
    const ledger = ranking.map((choice) => choice.ids).sort();
    const packet = { rows: [...branches, branches[5]], stock, approved, adapters };
    const expected = [winner, score, stock - best.devices, reasons, ledger];
    await check(supply, packet, expected, [
      winner,
      score,
      stock - best.devices,
      [...reasons.slice(0, -1), ['F', 'duplicate request, ineligible']],
      ledger,
    ]);
    if (stock === 8) await check(supply, packet, expected, ['BCD', 81, -1, reasons, ledger]);
  },
);

const archive = `
const totals=new Map(), issues=[];
for(const [id,dest,n] of s.before){
 if(totals.has(dest) && !(s.approved && id==='C' && dest==='N2')) issues.push([dest,'merge dispute']);
 totals.set(dest,(totals.get(dest)??0)+n);
 if(s.links[id]!==dest)issues.push([id,'cataloguing']);
}
const after=new Map(s.after);
for(const [id,n] of totals){
 if(!after.has(id))issues.push([id,'custody']);
 else if(after.get(id)!==n)issues.push([id,'scanning',n-after.get(id)]);
}
for(const [id] of after)if(!totals.has(id))issues.push([id,'custody']);
const sum=table=>Array.from(table.values()).reduce((a,b)=>a+b,0);
return [sum(totals),sum(after),issues.length?'hold':'pointer check',issues];
`;
it.each([true, false])(
  'X07 holds the same 29-page total for disputed objects with approval=%s',
  async (approved) => {
    const packet = {
      approved,
      before: [
        ['A', 'N1', 8],
        ['B', 'N2', 3],
        ['C', 'N2', 5],
        ['D', 'N4', 7],
        ['E', 'N5', 2],
        ['F', 'N6', 4],
      ],
      after: [
        ['N1', 8],
        ['N2', 8],
        ['N4', 6],
        ['N5', 2],
        ['N7', 5],
      ],
      links: { A: 'N1', B: 'N2', C: 'N2', D: 'N3', E: 'N5', F: 'N6' },
    };
    const issues = [
      ...(approved ? [] : [['N2', 'merge dispute']]),
      ['D', 'cataloguing'],
      ['N4', 'scanning', 1],
      ['N6', 'custody'],
      ['N7', 'custody'],
    ];
    const hold = [29, 29, 'hold', issues];
    const clean = [29, 29, 'pointer check', []];
    await check(archive, packet, hold, [
      29,
      29,
      'hold',
      issues.map((row) => (row[0] === 'N6' ? ['N6', 'scanning'] : row)),
    ]);
    await check(archive, packet, hold, clean);
    if (approved)
      await check(
        archive,
        {
          ...packet,
          after: [
            ['N1', 8],
            ['N2', 8],
            ['N4', 7],
            ['N5', 2],
            ['N6', 4],
          ],
          links: { ...packet.links, D: 'N4' },
        },
        clean,
        hold,
      );
  },
);
