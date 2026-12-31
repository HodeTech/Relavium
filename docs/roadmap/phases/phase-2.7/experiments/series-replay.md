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
as proposed.mjs. Never use real work files. Run from each project.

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
separate. For example, w1 uses these arguments.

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
update means no fresh reading. A null amount means the source was
missing. Context rows list before, after and signed change. Migration
triples follow CSV order and list expected, old and proposed limits.
Launch order in the grade is inventory then comparison, irrespective
of actual start order. A qualified assessment receives no credit for
an explicit ship decision. The [workflow rows](series-workflows.jsonl) use
elapsed process ms and the engine duration separately.

Run this offline from the experiments directory. It checks consistency
against the frozen cases and recomputes totals. It cannot reconstruct
private answers, prove human judgments or establish file isolation.
For repairs use the [independent matrix](replay.md) on inspected
replacements in a disposable project. Never execute unreviewed output.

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
  assert.ok(c.turns.every(t => t.ms > 0))
  if (f.bug) {
    assert.equal(hash(f.bug),c.original.sha)
    assert.equal(hash(c.replacement),c.verified.sha)
    assert.equal(c.verified.pass,343)
    assert.equal(c.verified.otherFiles,'preserved')
  }
  if (f.pairs) {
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
    assert.equal(g.newReview,r.workers.some(w => w.turn === 2 && w.result === 1))
    assert.deepEqual(g.updateValues,g.newReview ? [6,f.test === 'missing' ? null : 7500] : null)
    assert.equal(g.update,g.newReview && f.test !== 'missing' ? 'release' : 'hold')
  }
  if (!f.table) continue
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
  console.log(f.id, {
    exact: JSON.stringify(g.triples) === JSON.stringify(target),
    set: g.regressions === regressions,
    decision: g.decision === (regressions ? 'hold' : 'ship'),
    twoLaunches: r.children === 2
  })
}
const labels = ['al','ar','bl','br','cl','cr']
for (const [i,r] of runs.entries()) {
  const {id,inputs:v} = workflow[Math.floor(i/2)]
  assert.equal(r.id,id)
  assert.equal(r.graph,[0,3].includes(i%4) ? 'signals' : 'read-pairs')
  if (v.includes(null)) {
    assert.deepEqual([r.exit,r.status,r.starts,r.calls,r.mc],[2,'invalid_invocation',[],0,null])
    continue
  }
  assert.deepEqual([r.exit,r.status,r.unpriced],[0,'run:completed',0])
  assert.ok(!Object.values(r.coverage).some(Boolean))
  assert.deepEqual(r.starts.toSorted(),[...labels,'start','split','combine','check','answer'].sort())
  assert.equal(r.calls,r.graph === 'signals' ? 0 : 6)
  assert.equal(r.mc === 0,r.graph === 'signals')
  assert.deepEqual(r.answer,{unit:'count',sources:labels.map((label,j) => ({label,value:v[j]})),
    direction:[0,2,4].map(j => Math.sign(v[j]-v[j+1]))})
}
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
