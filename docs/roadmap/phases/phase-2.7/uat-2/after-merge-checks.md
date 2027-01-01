# Reconcile the post-merge results

Use Node 22 from the [UAT 2 directory](README.md). The checks read
sanitized rows in the [qualification record](after-merge.md). They
validate counts, costs, control outcomes and selected keys offline.
They do not reissue work, inspect credentials or recover any missing
provider response. They cannot certify the discarded raw transcripts.

Nine in-memory changes were rejected. Drop the final installed row,
duplicate a live record, promote a failed unknown, zero its reserve,
drop one observation, omit one workflow event, substitute the producer
as assessor, flip an exact score or change one cost. Restore the
original rows before testing each change.

```sh
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = file => readFileSync('evidence/merge-' + file + '.jsonl', 'utf8')
  .trimEnd().split('\n').map(line => JSON.parse(line))
function unique(rows, keys) {
  assert.equal(rows.length,
    new Set(rows.map(row => JSON.stringify(keys.map(k => row[k])))).size)
}
const installed = read('installed')
unique(installed, ['source','size','home','repair'])
const latest = installed.filter(r => r.source === 'ba2774eb6')
assert.equal(latest.length,16)
assert(latest.every(r => r.passed && [6,20,100,200].includes(r.size)))
const large = latest.filter(r => r.size === 200)
assert.equal(large.length,4)
assert(large.every(r => r.elapsedMs > 0 && r.elapsedMs < 60000))
const release = read('release')
unique(release,['group','size','host','case'])
for (const r of release) {
  assert(Number.isSafeInteger(r.known) && r.known >= 0 && r.known <= r.outerMax)
  if (r.group === 'audit' && r.passed) {
    assert.equal(r.http['200'],r.pricedLiveCalls)
    assert.equal(Object.keys(r.http).length,1)
  }
  if (!r.settled) assert(!r.passed && r.unknownCalls > 0 && r.conservative > 0)
  else assert(!r.unknownCalls && !r.conservative)
  if (!r.passed) continue
  if (r.case !== 'repair') assert.equal(r.issues?.length ?? 0,0)
  assert(r.settled)
  if (r.size === 6) {
    assert.equal(r.root,'agrees')
    assert.equal(r.supported,6)
    continue
  }
  assert.equal(r.observations,r.supported*5)
  assert.equal(r.pricedLiveCalls,r.children*2)
  assert.equal(r.open,r.size-r.supported)
  if (r.case === 'interrupt') {
    assert(!r.complete && r.reason === 'stopped' && r.open > 0 && r.supported > 0)
  } else {
    assert(r.complete && r.open === 0)
    assert.equal(r.children,r.size+Number(r.case === 'repair'))
    assert.equal(r.reads,5*r.size+4*Number(r.case === 'repair'))
    if (r.case === 'repair') assert.equal(r.firstSupported,r.size-2)
  }
}
const sum = (rows,f) => rows.reduce((s,x) => s+(x[f]??0),0)
for(const field of ['pricedLiveCalls','known','unknownCalls','conservative'])
  console.log(field,sum(release,field))
assert.equal(release.length,39)
assert.deepEqual(['pricedLiveCalls','known','synthetic','unknownCalls','conservative']
  .map(f => sum(release,f)), [1115,12280242,7550,9,1536009])
const graders = read('raters')
unique(graders,['label','model'])
assert.equal(graders.length,30)
assert.equal(sum(graders,'cost'),785257)
for (const r of graders) {
  assert.equal(r.correct,['valid','second-valid','denied'].includes(r.label))
  assert.equal(r.agrees,r.vote === r.correct)
}
const limits = read('engineering').filter(r => r.id === 'N11')
assert.deepEqual(limits.map(r => [r.tested,r.wrongDisplay]),[[150,5],[150,0],[150,5]])
assert.deepEqual(limits[0].failures,limits[2].failures)
const flows = read('workflows')
assert.equal(flows.length,245)
for(const origin of ['home','release','comparison']) {
  const rows = flows.filter(r => r.origin === origin)
  unique(rows,['trial'])
  assert.equal(rows.length,59)
  assert.equal(rows.filter(r => r.exit === 2).length,24)
}
for(const r of flows) {
  if (r.exits) {
    assert.equal(r.events,24)
    assert.equal(r.late,0)
    assert.deepEqual(r.exits.slice().sort(),r.n.endsWith('race') ? [0,3,6] : [0,3])
  } else {
    assert.deepEqual([r.exit,r.events],r.missing ? [2,0] : [0,25])
  }
}
const pack = read('packaging')
unique(pack,['k','ordered','missing'])
assert.equal(pack.length,44)
for(const r of pack) {
  assert.equal(r.stale,!r.ordered && [3,7,11].includes(r.k))
  assert.equal(r.missing,!r.files.includes('package/templates/pick.txt'))
  assert.equal(r.events[0].startsWith('read '),r.stale)
}
const arms = [
  ['blind',20,0],['labels',30,14],['credits',42,0],
  ['programme',50,4],['limits',15,13],['diagnosis',48,41]
]
let cost = 0
let calls = 0
let falseYes = 0
let falseNo = 0
let missing = 0
for (const [file,n,correct] of arms) {
  const rows = read(file)
  assert.equal(rows.length,n)
  assert.equal(rows.filter(r => r.exact).length,correct)
  unique(rows,['variant','code','k','producer','model','readers','effort','requested','missing','ordered','skip'])
  for(const r of rows) {
    assert.notEqual(r.model ?? r.producer, r.judge ?? r.assessor)
    assert(r.cost > 0 && r.judgeCost > 0)
    cost += r.cost + r.judgeCost
    calls += 1 + (r.calls ?? r.readers ?? 1)
    const mark = file === 'blind' ? r.review : file === 'labels' ? r.marked : r.accept
    if (mark === null) missing++
    else if (mark && !r.exact) falseYes++
    else if (!mark && r.exact) falseNo++
    if(file === 'programme' || file === 'limits') {
      const key = ['APBDQ','APBEQ','APBCQ','NONE','AEPBQ'][r.variant-1]
      const base = [169,169,170,0,157][r.variant-1]
      const score = file === 'limits' && base ? base+15 : base
      assert.deepEqual(r.optimum,{acts:key,score})
      assert.equal(r.exact,r.candidate?.acts === key && r.candidate?.score === score)
    }
    if(file === 'credits') {
      const key = [20,0,50,0,50,-1,-2,35,20,0,20,0,0,-1,-2,50,20,50,15,50]
      if (r.variant === 2) key[5] = 50
      if (r.variant === 3) key[4] = 20
      if (r.variant === 4) key.splice(2,2,0,50)
      assert.equal(r.matched,key.filter((v,i) => r.claims?.[i] === v).length)
      assert.equal(r.falseResolution,key.some((v,i) => v < 0 && r.claims?.[i] >= 0))
    }
    if(file === 'diagnosis') {
      const order = r.skip ? 'unknown' : r.ordered ? 'ready' : 'early'
      const template = r.missing ? 'missing' : 'present'
      assert.equal(r.exact,r.candidate?.ordering === order && r.candidate?.template === template)
    }
  }
}
assert.deepEqual([calls,cost,falseYes,falseNo,missing],[1158,42170320,35,44,8])
console.log('Verified',calls,cost)
NODE
```
