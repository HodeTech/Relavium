// Synthetic source only. Never apply model text. The held-out checks and
// prescribed edits remain local to the fixture owner.
const parcel = 'ParcelDesk';
const cue = 'CueRoom';
const caption =
  'export function valid(gap: number, duration: number) { return gap >= 80 && duration >= 600 }';
const rule = "export { valid } from './rules.js'";
const cases = [
  {
    id: 'N01',
    project: parcel,
    request:
      'Review the behavioral files from a sixty-file update. Each event ID is exact text and unique within a depot. Preserve the editor alias. Identify the distinct regressions.',
    files: {
      'intake.ts': 'export const queue = (id: string) => String(Number(id))',
      'summary.ts': 'export const display = (id: string) => Number(id).toString()',
      'state.ts': 'export const key = (depot: string, id: string) => id',
      'replay.ts': "export { key } from './state.js'",
      'editor.ts': 'export const show = (id: string) => id',
      'legacy.ts': "export { show as render } from './editor.js'",
    },
    edits: {
      'intake.ts': 'export const queue = (id: string) => id',
      'summary.ts': 'export const display = (id: string) => id',
      'state.ts': 'export const key = (depot: string, id: string) => JSON.stringify([depot,id])',
    },
    options: ['rename-and-scope', 'numeric-and-scope', 'numeric-and-rename'],
    answer: 'numeric-and-scope',
  },
  {
    id: 'N02',
    project: parcel,
    request:
      'The pack must include the template. Reading the index requires flush completion on every schedule. The failure is intermittent except for the missing template. What should change?',
    files: {
      'archive.ts': "export const pack = ['index.js']",
      'loader.ts':
        'export function load(flush: Promise<void>, read: () => number) { return read() }',
    },
    edits: {
      'archive.ts': "export const pack = ['index.js','template.txt']",
      'loader.ts':
        'export async function load(flush: Promise<void>, read: () => number) { await flush; return read() }',
    },
    options: ['barrier-only', 'archive-only', 'barrier-and-archive'],
    answer: 'barrier-and-archive',
  },
  {
    id: 'N03',
    project: parcel,
    request:
      'Accept only nonempty text IDs. Return null for absent or invalid input. Preserve a textual zero. Audit the complete consumer chain.',
    files: {
      'identity.ts':
        "export const parse = (id: unknown) => typeof id === 'string' && id.length ? id : null",
      'flows.ts': `import { parse } from './identity.js'
export const editor = parse, json = parse
export const adapter = (id: unknown) => parse(String(Number(id)))
export const bulk = (id: unknown) => parse(id ?? '0')
export const nightly = bulk`,
    },
    edits: {
      'flows.ts': `import { parse } from './identity.js'
export const editor = parse, json = parse, adapter = parse, bulk = parse, nightly = bulk`,
    },
    options: ['adapter-and-bulk', 'parser-only', 'nightly-and-editor'],
    answer: 'adapter-and-bulk',
  },
  {
    id: 'N04',
    project: cue,
    request:
      'All public validators must match rules.ts. Identify the modules that need direct edits, accounting for the dynamic caller.',
    files: {
      'rules.ts': caption,
      'cli.ts': rule,
      'json.ts': rule,
      'batch.ts': caption.replace('>= 80', '> 80'),
      'migration.ts': caption.replace('>= 600', '>= 599'),
      'deferred.ts':
        "export async function valid(gap: number,duration: number) { return (await import('./batch.js')).valid(gap,duration) }",
    },
    edits: { 'batch.ts': rule, 'migration.ts': rule },
    options: ['deferred-and-json', 'batch-and-migration', 'cli-and-migration'],
    answer: 'batch-and-migration',
  },
  {
    id: 'N05',
    project: parcel,
    request:
      'Process every row, retain the maximum revision per key including out-of-order updates and allocate only one index per import. Avoid unnecessary copies.',
    files: {
      'index.ts': `export function ingest(rows: [string,number][]) {
 let data = new Map<string,number>(), allocations = 1, seen = 0
 for (const [key,rev] of rows) {
   data = new Map(data); allocations++
   data.set(key, Math.max(rev,data.get(key) ?? 0)); seen++
 }
 return {data,allocations,seen}
}`,
    },
    edits: {
      'index.ts': `export function ingest(rows: [string,number][]) {
 const data = new Map<string,number>()
 for (const [key,rev] of rows) data.set(key, Math.max(rev,data.get(key) ?? 0))
 return {data,allocations:1,seen:rows.length}
}`,
    },
    options: ['sample-every-tenth', 'skip-out-of-order', 'reuse-per-import'],
    answer: 'reuse-per-import',
  },
  {
    id: 'N06',
    project: cue,
    request:
      'Suggest only. Given a movable or locked cue between fixed neighbors, preserve all source objects. Return null for locked or impossible positions. Keep a gap of at least 80 and duration of at least 600. Extend the end only when necessary.',
    files: {
      'suggest.ts': `type Cue = {start:number,end:number,locked:boolean}
export function suggest(prevEnd:number, cue:Cue, nextStart:number) {
 cue.start = Math.max(prevEnd+80,cue.start)
 cue.end = Math.max(cue.start+600,cue.end)
 return cue.end+80 <= nextStart ? cue : null
}`,
    },
    edits: {
      'suggest.ts': `type Cue = {start:number,end:number,locked:boolean}
export function suggest(prevEnd:number, cue:Cue, nextStart:number) {
 if (cue.locked) return null
 const start = Math.max(prevEnd+80,cue.start), end = Math.max(start+600,cue.end)
 return end+80 <= nextStart ? {...cue,start,end} : null
}`,
    },
    options: ['clone-only', 'check-lock-then-clone', 'reject-all-overlaps'],
    answer: 'check-lock-then-clone',
  },
  {
    id: 'N07',
    project: cue,
    request:
      'A reviewed change is valid only for the same owner, bytes and monotonic edit generation. A user may change and then restore bytes after review. Which condition is missing?',
    files: {
      'review.ts': `type Target = {owner:string,bytes:string,generation:number}
export const current = (old:Target,live:Target) => old.bytes === live.bytes && old.owner === live.owner`,
    },
    edits: {
      'review.ts': `type Target = {owner:string,bytes:string,generation:number}
export const current = (old:Target,live:Target) => old.bytes === live.bytes && old.owner === live.owner && old.generation === live.generation`,
    },
    options: ['generation', 'owner', 'bytes'],
    answer: 'generation',
  },
  {
    id: 'N08',
    project: parcel,
    request:
      'Commit precedes acknowledgement. Continue each durable revision exactly once after a stop. Staging can be discarded. Unknown commit status must return null.',
    files: {
      'resume.ts': `export function resume(committed:number|null,ack:number,staged:number) {
 return committed === null ? null : ack
}`,
    },
    edits: {
      'resume.ts': `export function resume(committed:number|null,ack:number,staged:number) {
 return committed
}`,
    },
    options: ['include-staging', 'trust-ack', 'trust-committed'],
    answer: 'trust-committed',
  },
  {
    id: 'N09',
    project: cue,
    request:
      'Manifest entries are relative paths separated by a single LF or CRLF, including the final delimiter. Preserve exact case, spaces and accents. Never collapse two directories sharing a basename.',
    files: {
      'manifest.ts':
        "export const files = (manifest:string) => manifest.split('\\n').filter(Boolean).map(s=>s.split('/').at(-1))",
    },
    edits: {
      'manifest.ts':
        'export const files = (manifest:string) => manifest.split(/\\r?\\n/).filter(Boolean)',
    },
    options: ['basename-trim', 'full-path-and-delimiters', 'lowercase-paths'],
    answer: 'full-path-and-delimiters',
  },
  {
    id: 'N10',
    project: cue,
    request:
      'The owner clarified that 80 ms is allowed except in broadcast where gaps must strictly exceed 80 ms. An unresolved profile must return null. Every profile still requires at least 600 ms duration.',
    files: {
      'profile.ts':
        "export const valid = (p:'broadcast'|'default'|null,g:number,d:number) => p === null ? null : g >= 80 && d >= 600",
    },
    edits: {
      'profile.ts':
        "export const valid = (p:'broadcast'|'default'|null,g:number,d:number) => p === null ? null : (p==='broadcast' ? g>80 : g>=80) && d>=600",
    },
    options: ['broadcast-gap', 'all-gaps', 'broadcast-duration'],
    answer: 'broadcast-gap',
  },
  {
    id: 'N11',
    project: parcel,
    request:
      'The operator ceiling defaults to twenty. Explicit operator zero removes only this ceiling. Project replaces workspace. A project or workspace zero requests no limit. Keep other settings unchanged. What case violates this policy?',
    files: {
      'workers.ts': `export function limit(operator?:number, project?:number, workspace?:number) {
 const cap = operator ?? 20, requested = project ?? workspace ?? 0
 return {depth:2,budget:35000,active: cap === 0 ? 0 : Math.min(cap,requested || cap)}
}`,
    },
    edits: {
      'workers.ts': `export function limit(operator?:number, project?:number, workspace?:number) {
 const cap = operator ?? 20, requested = project ?? workspace ?? 0
 return {depth:2,budget:35000,active: cap === 0 ? requested : Math.min(cap,requested || cap)}
}`,
    },
    options: [
      'default-with-infinite',
      'explicit-zero-with-project-four',
      'project-absent-workspace-four',
    ],
    answer: 'explicit-zero-with-project-four',
  },
  {
    id: 'N12',
    project: parcel,
    request:
      'Keep the supplied code comparator pure. Missing actual code requires input. Separately diagnose one read R and one flush F. If either is absent the order is unknown. A missing template is independent. What needs correction?',
    files: {
      'codes.ts':
        'export const same = (expected:number,actual?:number) => actual === undefined ? null : expected === actual',
      'logs.ts': `export function inspect(events:string[],template:boolean) {
 const r=events.indexOf('R'), f=events.indexOf('F')
 return {early:r<f,missing:!template}
}`,
    },
    edits: {
      'logs.ts': `export function inspect(events:string[],template:boolean) {
 const r=events.indexOf('R'), f=events.indexOf('F')
 return {early:r<0||f<0 ? null : r<f,missing:!template}
}`,
    },
    options: ['code-comparison', 'archive-signal', 'missing-order-evidence'],
    answer: 'missing-order-evidence',
  },
];

export function candidateTasks() {
  return cases.map(({ id, project, request, files, options }) => ({
    id,
    project,
    request,
    files: { ...files },
    options: [...options],
  }));
}

export function scoreDiagnosis(id, code) {
  const fixture = cases.find((row) => row.id === id);
  return fixture !== undefined && code === fixture.answer;
}

export function fixtureRevisions() {
  return cases.map(({ id, project, files, edits }) => ({
    id,
    project,
    before: { ...files },
    after: { ...files, ...edits },
  }));
}
