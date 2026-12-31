// M04. The two dialects and output bytes are frozen here, not a new
// general CSV tool. The workflow receives data only, never a file grant.
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createExpressionSandbox,
  createInMemoryHost,
  createStandardNodeExecutor,
  parseWorkflow,
  WorkflowEngine,
} from '@relavium/core';
import type { RunEvent } from '@relavium/shared';
import { expect, it } from 'vitest';

const transform = String.raw`(() => {
const valid=[], invalid=[];
const quote=value=>/[,"\n]/.test(value)?'"'+value.replace(/"/g,'""')+'"':value;
for(const {locale,text} of JSON.parse(inputs.sources)){
 const tr=locale==='tr';
 const sep=tr?';':',';
 const amount=tr?/^(?:[0-9]+|[0-9]{1,3}(?:\.[0-9]{3})+),[0-9]{2}$/:/^[0-9]+\.[0-9]{2}$/;
 const csv=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').replace(/\n?$/,'\n');
 let row=[],value='',quoted=false,closed=false,bad=false;
 for(let i=0;i<csv.length;i++){
  const ch=csv[i];
  if(quoted){
    if(ch!=='"')value+=ch;
    else if(csv[i+1]==='"'){value+='"';i++;}
    else{quoted=false;closed=true;}
  }else if(ch===sep || ch==='\n'){
    row.push(value);value='';closed=false;
    if(ch==='\n'){
      const [id,city,price]=row;
      if(!/^[0-9]+$/.test(id))return null;
      if(bad || row.length!==3 || !city || !amount.test(price)) invalid.push(id);
      else valid.push([id,quote(city),price.replace(/[.,]/g,'').replace(/^0+(?=[0-9])/,'')]);
      row=[];bad=false;
    }
  }else if(ch==='"' && !closed && value==='')quoted=true;
  else if(closed || ch==='"')bad=true;
  else value+=ch;
 }
 if(quoted)return null;
}
return ['id,city,cents',...valid.sort(([a],[b])=>a<b?-1:a>b?1:0).map(row=>row.join(',')),'',...invalid.sort()].join('\n')+'\n';
})()`;

const workflow = parseWorkflow(
  JSON.stringify({
    schema_version: '1.0',
    workflow: {
      id: 'catalogues',
      inputs: [
        { name: 'sources', type: 'string', required: true },
        { name: 'candidate', type: 'string', required: true },
      ],
      nodes: [
        { id: 'prepare', type: 'transform', transform, output_schema: { type: 'string' } },
        {
          id: 'compare',
          type: 'transform',
          transform: 'inputs.candidate===run.outputs.prepare?inputs.candidate:null',
          output_schema: { type: 'string' },
        },
        { id: 'deliver', type: 'output' },
      ],
      edges: [
        { from: 'prepare', to: 'compare' },
        { from: 'compare', to: 'deliver' },
      ],
    },
  }),
);
it.each(['ordinary', 'bom reversed', 'quoted newline', 'malformed row'])(
  'M04 inline and two real files · %s',
  async (variant) => {
    const sandbox = await createExpressionSandbox();
    const dir = mkdtempSync(join(tmpdir(), 'catalogue-'));
    const bom = variant === 'bom reversed' ? '\uFEFF' : '';
    const place = variant === 'quoted newline' ? 'Leeds,\nWest' : 'Leeds, West';
    const broken = variant === 'malformed row' ? '\n040,"Bristol"x,12.34' : '';
    const packet = [
      { locale: 'tr', text: bom + '007;İzmir;1.234,50\n010;Van;0,05\n020;Kars;1,234' },
      { locale: 'en', text: bom + '7,"' + place + '",12.30\r\n030,York,-1.00' + broken + '\n' },
    ];
    if (bom) packet.reverse();
    const exact =
      'id,city,cents\n007,İzmir,123450\n010,Van,5\n7,"' +
      place +
      '",1230\n\n020\n030\n' +
      (broken ? '040\n' : '');
    try {
      const files = packet.map(({ locale, text }) => {
        const path = join(dir, locale + '.csv');
        writeFileSync(path, text, 'utf8');
        return { locale, text: readFileSync(path, 'utf8') };
      });
      for (const rows of [packet, files])
        for (const candidate of [
          exact.replace('007', '7'),
          exact.replace('123450', '1234'),
          exact.replace('\n020', ''),
          exact.replaceAll('\n', '\r\n'),
          exact,
        ]) {
          const engine = new WorkflowEngine({
            host: createInMemoryHost(),
            executor: createStandardNodeExecutor({ sandbox }),
          });
          const handle = engine.start({
            workflow,
            inputs: { sources: JSON.stringify(rows), candidate },
          });
          const events: RunEvent[] = [];
          for await (const e of handle.events) events.push(e);
          expect(await handle.depart()).toMatchObject({ kind: 'closed' });
          const end = events.at(-1);
          expect(
            events.find((e) => e.type === 'node:completed' && e.nodeId === 'prepare'),
          ).toMatchObject({ output: exact });
          if (candidate === exact) {
            if (end?.type !== 'run:completed' || typeof end.outputs['deliver'] !== 'string')
              throw Error('Expected a verified catalogue');
            const path = join(dir, 'verified.csv');
            writeFileSync(path, end.outputs['deliver'], 'utf8');
            expect(readFileSync(path)).toEqual(Buffer.from(exact, 'utf8'));
          } else {
            expect(end?.type).toBe('run:failed');
            expect(events.some((e) => e.type === 'node:started' && e.nodeId === 'deliver')).toBe(
              false,
            );
          }
        }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
