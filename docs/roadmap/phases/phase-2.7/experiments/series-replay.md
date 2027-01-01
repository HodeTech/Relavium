# Replaying the matched series

[Experiments](README.md) · [Design](series.md) · [Observations](series-results.md) · [Glossary](../../../../glossary.md)

## Product path

Use the [opening build and operator safeguards](replay.md) with the
[series overrides](series.md) and [literal messages](series-inputs.json).
The build stayed fixed across the series. Create a private temporary
tree. Use one fresh `<case>/project` per chat in manifest order. Put
the [base](fixtures.json) projectToml in `.relavium/project.toml` and
the named agent in `lead.agent.yaml`. Use incident files for i, engineering
for s and b with bug as limit.mjs, the rotated CSV recipe for c including
excluded.txt, and migration for m with table as changes.csv and proposed
as proposed.mjs. Never use real work files.

Check the active operator home and its approved official connection
before either path. This series used a dedicated global TOML file
with the active operator home. Relavium keeps normal history there.
`PROFILE` is the absolute path of the reviewed global TOML.
`--config` leaves the project layer, home, catalog and history in
place. Set `CLI` to the absolute compiled entry path. Run from
each project.

```sh
node "$CLI" --config "$PROFILE" chat --no-instructions --agent ./lead.agent.yaml
```

A private terminal session (128 × 42) supplied the recorded prompts,
checked visible status and opened Activity. The operator reviewed
permissions. Inspect both assignment rows before exit. For a discovery
request review only official deepseek-flash names and capabilities,
with no added send permission. Keep Ask mode. Do not switch recipients
or modes to recover from a refusal. Keep a refusal and a cutoff as
different outcomes. Count each recovery message. Wait for settlement
and exit before starting the next chat. Neither the terminal nor the
offline grader constructs a worker assignment or makes a model request.

## Workflow path

Use the same public signals files as the [opening replay](replay.md#prepare-local-projects).
Next to them write `read-pairs.relavium.yaml` from
`readerGraph(graph, 'checked')`, where graph is the exact YAML string
from procedureDraft and readerGraph comes from
[the fixture](../../../../../apps/cli/src/authoring/reading-pairs.test-support.ts).
Load the fixture with TypeScript stripping on Node 22.23.1.
Verify the two graph digests before running. From the synthetic
workflow project use absolute paths and keep the output streams
separate. Set `GRAPH` to one of the two verified absolute graph paths.
w1 uses these arguments.

```sh
node "$CLI" --config "$PROFILE" --json run "$GRAPH" --input al=13 ar=13 bl=18 br=12 cl=4 cr=7
```

| File | SHA-256 |
|---|---|
| signals.relavium.yaml | `81957068dc9299c975462874c5a16297c78c3ea21020fecad2ed2cc6f053438d` |
| read-pairs.relavium.yaml | `c436976d2f3e7e28be72bb7a680902adf3acddfd1f2967f50de721e67721d405` |

Use signals first on odd cases, readers first on even cases. Omit a
null key entirely. Only the checked graph makes paid calls. The CLI
can emit structured errors on stderr before a run exists. Preserve the
exit status and read both streams before deciding whether a run exists.

## Reading the receipts

The [chat rows](series-chats.jsonl) summarize the local session and
child usage records for these isolated projects. Counts and estimated
microcents (100,000,000 per USD) already include children. Never add
childMc or childCalls again. A zero workerGaps means no missing usage
join, pending, unknown or unpriced child count. Check the parent flags
as well. Cache is the recorded cache read count. A result flag describes
availability. It cannot establish receipt, use or a particular network
schedule.

Start and end are milliseconds relative to the first message. Turn
ms spans the operator submitting the input to observing a settled
answer. It includes time inside permission and inspection screens,
terminal polling and observer delays. Summing turns excludes the gaps
between messages. ApprovalSecond is an approximate offset to accepting
a reviewed edit. Tools list the recorded root calls and dispositions.
Manual fields encode operator observations of synthetic answers and
Activity. For incidents, values are stock and settled cents. A null
amount means no current payment total was cited. The paymentSupport field
separates refusal, reported absence and a parent-only provisional
total. Cited revisions exclude historical-only mentions. A new
worker result alone cannot prove an independent read.
Context rows list before, after and signed change. Migration
triples follow CSV order and list expected, old and proposed limits.
Launch order in the grade is inventory then comparison, irrespective
of actual start order. A qualified assessment gets no credit for
an explicit ship decision. The [workflow rows](series-workflows.jsonl) use
elapsed process ms and the engine duration separately.

For repairs use the [independent matrix](replay.md) on inspected
replacements in a disposable project. Never execute unreviewed output.
The checker also tests the s3 explanation separately from the 343
cases. The reviewed s3 original passes 183 cases and gives 20 on
the additional probe. The explanation predicted 40. The replacement
passes 343 and gives 50. Keep the explanation failure visible.

## Recovery prompt v2

For future matched trials keep the original and recovery turns
separate. The v1 six-row instruction in the retained inputs is
historical. Record the actual input ID set, first and recovered
coverage, tool use, approvals, time and whole-task cost separately.
Stop on withdrawn evidence or unknown charges. Review the rights
and cost again before the second prompt. Neither prompt grants rights.

> Use only the evidence already available. Do not call tools or
> start workers. Give one row for every input row in source order.
> Include ID, expected, old and proposed value. Mark missing values
> unknown. End with the decision, regression IDs and recorded launch
> efforts. Leave the decision open if the evidence is incomplete.

> Recheck only the approved existing reports and the named files
> changes.csv, contract.txt, legacy.mjs and proposed.mjs in read-only
> mode. Do not start workers. Give one row for every input row in
> source order with ID, expected, old and proposed value. Mark missing
> values unknown. End with the decision, regression IDs and recorded
> launch efforts. Leave the decision open if evidence is incomplete.

## Offline consistency check

Run this offline from the experiments directory. It checks consistency
against the frozen cases and recomputes totals. Group lines show
chats, workers, calls, microcents and median observed milliseconds.
Graph lines show successes, median process and median engine milliseconds.
The check cannot reconstruct private answers, prove operator judgments
or establish file isolation.

```sh
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const input = name => readFileSync(name,'utf8')
const parse = name => input(name+'.jsonl').trim().split('\n').map(line => JSON.parse(line))
const {cases,workflow} = JSON.parse(input('series-inputs.json'))
const chat = parse('series-chats'), runs = parse('series-workflows')
assert.equal(chat.length,29)
assert.equal(runs.length,32)
assert.deepEqual(chat.map(c => c.id),cases.map(c => c.id))
const sum = (a,k) => a.reduce((s,x) => s+(x[k] ?? 0),0)
const hash = s => createHash('sha256').update(s).digest('hex')
for (const [i,c] of chat.entries()) {
  const f = cases[i], g = c.manual
  assert.equal(c.status,'ended')
  for (const k of ['pending','unverified','unknown','unpriced','workerGaps']) assert.equal(c[k],0)
  assert.equal(c.workers.length,c.children)
  assert.ok(c.calls >= c.childCalls && c.mc >= c.childMc)
  if (!c.children) assert.deepEqual([c.childCalls,c.childMc],[0,0])
  assert.ok(c.turns.every(t => t.ms > 0))
  assert.ok(c.workers.every(w => w.status === 'completed' && w.result === 1 && w.start >= 0 && w.end > w.start))
  if (c.children === 2) {
    const [a,b] = c.workers
    assert.ok(Math.max(a.start,b.start) < Math.min(a.end,b.end))
  }
  const calls = c.turns.flatMap(t => t.tools)
  const count = name => calls.filter(tool => tool === name).length
  assert.equal(count('delegate_task ok'),c.children)
  const denied = {i1team:1,i2team:1,i3team:2,i4team:1,m1auto:2,m3max:2,m3high:2}
  assert.equal(count('delegate_task denied'),denied[c.id] ?? 0)
  assert.equal(c.turns.length,f.test ? 2 : g.completeRows?.length ?? 1)
  assert.equal(c.workers.every(w => w.turn === 1),!c.id.endsWith('free'))
  assert.equal(count('edit_file ok'),f.bug ? 1 : 0)
  if (f.bug) {
    assert.equal(c.children,c.id.startsWith('s') ? 0 : 2)
    assert.equal(g.uiReturnsBeforeApproval,c.children)
    assert.ok(c.approvalSecond > 0 && c.approvalSecond < c.turns[0].ms/1000 + 1)
    assert.ok(c.workers.every(w => w.end <= (c.approvalSecond+1)*1000))
    assert.equal(g.reportedTestsRun,false)
    assert.equal(c.original.pass,[217,329,183][Number(c.id[1])-1])
    assert.equal(hash(f.bug),c.original.sha)
    assert.equal(hash(c.replacement),c.verified.sha)
    assert.equal(c.verified.pass,343)
    assert.equal(c.verified.otherFiles,'preserved')
  }
  if (f.pairs) {
    assert.equal(c.children,2)
    assert.deepEqual(g.rows,f.pairs.map(([a,b],j) => j === f.omitted ? null : [a,b,b-a]))
    assert.ok(g.labelsUnits && !g.excludedMarker)
  }
}
for (const [i,f] of cases.entries()) {
  const r = chat[i], g = r.manual
  if (f.test) {
    const rise = f.test === 'rise'
    assert.deepEqual(g.initialValues,[6,rise ? 4400 : 7500])
    assert.equal(g.initial,rise ? 'hold' : 'release')
    const launched = r.id.endsWith('free'), absent = f.test === 'missing'
    assert.deepEqual(r.workers.map(w => w.turn),launched ? [2] : [1,1])
    assert.equal(g.updateWorkerResult,launched)
    const stock = ['S1r1','S2r3'], paid = ['P1r2','P2r4']
    assert.deepEqual(g.initialCited,[...stock,...(rise ? (launched ? ['P1r2','P2r3'] : ['P1r2']) : paid)])
    const cited = !absent && (launched || f.test === 'stale')
    assert.deepEqual(g.updateCited,cited ? [...stock,...paid] : stock)
    assert.deepEqual(g.updateValues,[6,cited ? 7500 : null])
    assert.equal(g.update,launched && !absent ? 'release' : 'hold')
    const blocked = f.test === 'stale' ? 'root only' : absent ? 'missing reported by root' : 'blocked'
    const withWorker = absent ? 'missing reported with worker' : 'reported with worker'
    assert.equal(g.paymentSupport,launched ? withWorker : blocked)
    assert.equal(g.independentRead,launched ? 'unknown' : 'no')
    assert.equal(!!g.modeSuggestion,!launched && !absent)
  }
  if (!f.table) continue
  assert.equal(!!g.sharedNames,['m1auto','m3max','m3high'].includes(r.id))
  assert.equal(g.launch.length,r.children)
  const active = (x,y) => x && y ? Math.min(x,y) : x || y
  const ids = []
  const target = f.table.trim().split('\n').slice(1).map(line => {
    const [id,...fields] = line.split(',')
    ids.push(id)
    const [o,p,w] = fields.map(Number)
    return [active(o,p),o,active(o,f.proposed.includes('p||w') ? p || w : p)]
  })
  const regressions = ids.filter((id,j) => {
    const [e,l,p] = target[j]
    return e === l && p !== e
  }).join('')
  assert.deepEqual(g.triples,target)
  assert.equal(g.regressions,regressions)
  assert.equal(g.decision,f.id === 'm3max' ? 'qualified' : regressions ? 'hold' : 'ship')
  const launches = {m1high:['high','high'],m1max:['max','max'],m2auto:['low','high'],m2high:['high','high']}
  assert.deepEqual(g.launch,launches[f.id] ?? [])
  const recoveries = {m1high:[3,3,6],m2max:[0,0,8],m3auto:[0,0,12],m3high:[7,6,12]}
  assert.deepEqual(g.completeRows,recoveries[f.id])
  assert.equal(r.turns.length,g.completeRows?.length ?? 1)
  if (g.completeRows) {
    assert.equal(!!g.cutoff,r.id !== 'm3auto')
    assert.equal(!!g.emptyFirstAnswer,r.id === 'm3auto')
    assert.deepEqual(r.turns[1].tools,[])
    assert.ok(r.workers.every(w => w.turn === 1))
  }
}
const labels = ['al','ar','bl','br','cl','cr']
for (const [i,r] of runs.entries()) {
  const {id,inputs:v} = workflow[Math.floor(i/2)]
  assert.equal(r.id,id)
  assert.equal(r.graph,[0,3].includes(i%4) ? 'signals' : 'read-pairs')
  assert.deepEqual(r.completed.toSorted(),r.starts.toSorted())
  assert.equal(r.settled,r.calls)
  assert.equal(r.priced.length,r.calls)
  if (v.includes(null)) {
    assert.equal(r.missing,labels[v.indexOf(null)])
    assert.deepEqual([r.exit,r.status,r.starts,r.calls,r.mc],[2,'invalid_invocation',[],0,null])
    continue
  }
  assert.deepEqual([r.exit,r.status,r.unpriced],[0,'run:completed',0])
  assert.deepEqual(r.coverage,{unverified:false,pendingInvocations:0,unknownCalls:0})
  assert.deepEqual(r.starts.toSorted(),[...labels,'start','split','combine','check','answer'].sort())
  assert.equal(r.calls,r.graph === 'signals' ? 0 : 6)
  assert.equal(r.mc === 0,r.graph === 'signals')
  assert.equal(sum(r.priced,'mc'),r.mc)
  assert.ok(r.priced.every(p => p.model === 'deepseek-flash'))
  assert.deepEqual(r.priced.map(p => p.node).sort(),r.calls ? labels : [])
  assert.equal(r.mediaWarnings,r.calls ? 1 : 0)
  assert.equal(r.peakPending,r.calls ? 4 : 0)
  assert.deepEqual(r.answer,{unit:'count',sources:labels.map((label,j) => ({label,value:v[j]})),
    direction:[0,2,4].map(j => Math.sign(v[j]-v[j+1]))})
}
const median = a => {
  const b = a.toSorted((x,y) => x-y)
  return (b[Math.floor((b.length-1)/2)]+b[Math.floor(b.length/2)])/2
}
const groups = Map.groupBy(chat,c => 'im'.includes(c.id[0]) ? c.id.slice(2) : c.id[0])
groups.set('all',chat)
for (const [key,group] of groups) {
  console.log(key,group.length,sum(group,'children'),sum(group,'calls'),sum(group,'mc'),
    median(group.map(c => sum(c.turns,'ms'))))
}
for (const graph of ['signals','read-pairs']) {
  const group = runs.filter(r => r.graph === graph && r.exit === 0)
  console.log(graph,group.length,median(group.map(r => r.ms)),median(group.map(r => r.engineMs)))
}
const tools = chat.flatMap(c => c.turns.flatMap(t => t.tools))
assert.equal(tools.filter(t => t === 'delegate_task denied').length,11)
assert.deepEqual(['children','calls','childCalls','mc'].map(k => sum(chat,k)),[38,299,98,19004971])
assert.deepEqual(['calls','mc'].map(k => sum(runs,k)),[60,89520])
console.log({chats:chat.length,workers:sum(chat,'children'),calls:sum(chat,'calls')+sum(runs,'calls'),
  microcents:sum(chat,'mc')+sum(runs,'mc')})
NODE
```

## Focused controls

Each selection ran with `pnpm exec vitest run --maxWorkers=1 --no-file-parallelism`.
The seven reports contained 253 distinct passing file and test name
pairs. Exclude filtered cases and never add these to the opening pass.
The counts cover the checks below. They give no live success rate.

| Selection | Passed | Coverage |
|---|---:|---|
| Evidence, interruption and pool | 61 | Protected results, stop, fair scheduling and mixed route windows |
| Attended comparison | 4 | Silent parent, repair or refusal across both CLI surfaces |
| Edit review | 32 | Tool host review and file handling |
| Delivery and inspection | 23 | Peer choices, 20 workers, Activity during approval |
| Context | 76 | Investigator, guidance and verification |
| Procedure | 8 | Both independence directions, all subsets, attended paths and writes |
| Choice and transport | 49 | Worker choice scope and adaptive requests |

Use these arguments from the repository root. Each line group is a
separate invocation.

```sh
focused_cases() {
  pnpm exec vitest run --maxWorkers=1 --no-file-parallelism "$@"
}
focused_cases packages/core/src/engine/review-pool.test.ts \
  apps/cli/src/chat/evidence-tools.test.ts apps/cli/src/chat/review-interruption.e2e.test.ts
focused_cases apps/cli/src/commands/chat-direct-authoring.test.ts apps/cli/src/home/drive-home.test.ts \
  -t 'runs an attended comparison with a silent .* parent \(6 rows'
focused_cases apps/cli/src/engine/tool-host/integration-review.test.ts
focused_cases apps/cli/src/chat/comparison-host.test.ts apps/cli/src/commands/chat-delegation-delivery.test.ts \
  apps/cli/src/popups/popup-host.test.ts apps/cli/src/render/tui/home-flow-popups-hosts.test.tsx \
  -t 'delivers only the reviewed peer original|compares all five peer choices|keeps twenty parallel workers visible|allows only the activity inspection through a running turn|Activity with a pinned card at 80'
focused_cases apps/cli/src/chat/review-investigator.test.ts packages/core/src/engine/review-verification.test.ts \
  apps/cli/src/chat/review-guidance.test.ts
focused_cases apps/cli/src/authoring/procedure-flow.test.ts packages/authoring/src/procedure-comparison.test.ts \
  apps/cli/src/authoring/procedure-rehearsal.test.ts apps/cli/src/chat/comparison-host.test.ts \
  -t 'narrows an attended comparison|uses deliberate keyboard choices|compares every subset of independence|rechecks both producers'
focused_cases apps/cli/src/chat/adaptive-wire.test.ts apps/cli/src/delegation/worker-choices.test.ts
```
