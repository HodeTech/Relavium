// Public transfer exercises from the original campaign. All contacts, votes
// and tickets are fictional. The approval path has no publishing capability.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import {
  createExpressionSandbox,
  WorkflowEngine,
  createStandardNodeExecutor,
  createInMemoryHost,
  parseWorkflow,
} from '../../packages/core/dist/index.js';

const sandbox = await createExpressionSandbox();

async function exercise(source, steps, decisions = []) {
  const nodes = [...steps, { id: 'answer', type: 'output' }];
  const workflow = parseWorkflow(
    JSON.stringify({
      schema_version: '1.0',
      workflow: {
        id: 'transfer',
        inputs: [{ name: 'source', required: true, type: 'string' }],
        nodes,
        edges: nodes.slice(1).map(({ id }, i) => ({ from: nodes[i].id, to: id })),
      },
    }),
  );
  const engine = new WorkflowEngine({
    host: createInMemoryHost(),
    executor: createStandardNodeExecutor({ sandbox }),
  });
  const h = engine.start({ workflow, inputs: { source: JSON.stringify(source) } });
  const prompts = [];
  let end;
  for await (const event of h.events) {
    end = event;
    if (event.type === 'human_gate:paused') {
      const decision = decisions[prompts.length];
      ok(decision);
      prompts.push(event.message);
      await engine.resume(h.runId, event.gateId, {
        decision,
        decidedBy: 'simulated-seat-' + prompts.length,
      });
    }
  }
  equal((await h.depart()).kind, 'closed');
  equal(end.type, 'run:completed', end.error?.message);
  equal(prompts.length, decisions.length);
  return { answer: end.outputs.answer, prompts };
}

test('original X03 groups by hall and asset, preserves aliases, and proposes one reply per case', async () => {
  const cases = [
    [11, 'A', 'projector', 'first', true],
    [12, 'A', 'cable', 'second', false],
    [18, 'A', 'projector', 'first', true],
    [19, 'B', 'projector', 'first', false],
  ];
  const steps = [
    {
      id: 'route',
      type: 'transform',
      transform: `(()=>{
  const groups=[];
  for(const [id,hall,kind,asset,urgent] of JSON.parse(inputs.source)){
   let row=groups.find(x=>x.hall===hall&&x.kind===kind&&x.asset===asset);
   if(!row){row={hall,kind,asset,urgent:false,ids:[]};groups.push(row)}
   row.ids.push(id);row.urgent=row.urgent||urgent;
  }
  return groups.sort((a,b)=>Number(b.urgent)-Number(a.urgent));
 })()`,
    },
    {
      id: 'reply',
      type: 'transform',
      transform: `run.outputs.route.map(x=>({ids:x.ids,priority:x.urgent,
 text:(x.urgent?'Urgent review':'Review')+' requested for '+x.kind+' '+x.asset+' in hall '+x.hall+'.'}))`,
    },
  ];
  const base = await exercise(cases, steps);
  deepEqual(base.answer, [
    {
      ids: [11, 18],
      priority: true,
      text: 'Urgent review requested for projector first in hall A.',
    },
    { ids: [12], priority: false, text: 'Review requested for cable second in hall A.' },
    { ids: [19], priority: false, text: 'Review requested for projector first in hall B.' },
  ]);
  cases[2][3] = 'third';
  const split = await exercise(cases, steps);
  deepEqual(
    split.answer.map((r) => r.ids),
    [[11], [18], [12], [19]],
  );
  equal(split.answer[1].text, 'Urgent review requested for projector third in hall A.');
});

test('original X07 respects registration order and withholds tied decisions', async () => {
  const data = {
    people: ['p3', 'p1', 'p7', 'p2', 'p1'],
    events: [
      ['p2', 1, true],
      ['p7', 2, true],
      ['p1', 3, true],
      ['p7', 4, false],
    ],
  };
  const steps = [
    {
      id: 'resolve',
      type: 'transform',
      transform: `(()=>{
 const {people,events}=JSON.parse(inputs.source);
 return people.filter((p,i)=>people.indexOf(p)===i).map(p=>{
  const matches=events.filter(e=>e[0]===p);
  const time=Math.max(...matches.map(e=>e[1]));
  const last=matches.filter(e=>e[1]===time);
  return [p,!last.length?'pending':last.some(e=>e[2]!==last[0][2])?'dispute':last[0][2]?'confirmed':'cancelled'];
 });
 })()`,
    },
    {
      id: 'roster',
      type: 'transform',
      transform: `({statuses:run.outputs.resolve,confirmed:run.outputs.resolve.filter(e=>e[1]==='confirmed').map(e=>e[0])})`,
    },
  ];
  for (const events of [data.events, [...data.events].reverse()]) {
    const { answer } = await exercise({ ...data, events }, steps);
    deepEqual(answer, {
      statuses: [
        ['p3', 'pending'],
        ['p1', 'confirmed'],
        ['p7', 'cancelled'],
        ['p2', 'confirmed'],
      ],
      confirmed: ['p1', 'p2'],
    });
  }
  data.events.push(['p1', 3, false]);
  const tied = await exercise(data, steps);
  deepEqual(tied.answer.statuses[1], ['p1', 'dispute']);
  deepEqual(tied.answer.confirmed, ['p2']);
});

test('original X06 holds a choice until two simulated seats review the identical revision', async () => {
  const gate = (id) => ({
    id,
    type: 'human_gate',
    gate_type: 'approval',
    message_template:
      id +
      ' review only. Editor proposed blue. Designer proposed green. No publication. Candidate {{run.outputs["choice"] | json}}',
  });
  const steps = [
    { id: 'choice', type: 'transform', transform: 'JSON.parse(inputs.source)' },
    gate('editor'),
    gate('designer'),
    {
      id: 'status',
      type: 'transform',
      transform: `(()=>{
 const [a,b]=run.outputs.choice;
 return {joint:['green','blue'].includes(a.color) && a.color===b.color &&
 Number.isSafeInteger(a.revision) && a.revision>0 && a.revision===b.revision &&
 run.outputs.editor.decision==='approved' && run.outputs.designer.decision==='approved'};
 })()`,
    },
  ];
  const proposal = { revision: 7, color: 'blue' };
  for (const [a, b, d1, d2, joint] of [
    [proposal, proposal, 'approved', 'approved', true],
    [{ revision: 7 }, { revision: 7 }, 'approved', 'approved', false],
    [{ color: 'green' }, { color: 'green' }, 'approved', 'approved', false],
    [proposal, proposal, 'rejected', 'approved', false],
    [proposal, proposal, 'approved', 'rejected', false],
    [proposal, { ...proposal, color: 'green' }, 'approved', 'approved', false],
    [proposal, { ...proposal, revision: 8 }, 'approved', 'approved', false],
  ]) {
    const { answer, prompts } = await exercise([a, b], steps, [d1, d2]);
    deepEqual(answer, { joint });
    for (const [index, role] of ['editor', 'designer'].entries())
      ok(
        prompts[index].startsWith(role + ' ') &&
          prompts[index].endsWith(JSON.stringify([a, b], null, 2)),
      );
  }
});
