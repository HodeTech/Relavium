# Reproduce the product experiments

[Protocols](protocols.md) · [Results](results.md) · [Glossary](../../../../glossary.md)

Use the repository root with built CLI and authoring packages.
The first pass used macOS arm64, Node 22.23.1, pnpm 9.12.3,
checkout `8ca03037f` and the local CLI distribution. The last commit
touching apps or packages was `96fdedc7f`. The SHA-256 of
`apps/cli/dist/index.js` was
`a24694ff4453da6614fc35532e79e464dbcc1dbc8154460fe4768f9c2ccc8b52`.
This identifies the entry file only. Use the current experiment
revision for the controlled tests. The comparison-to-procedure
cases were added after the live chats. There was no clean installed
package verification in this pass.

## Prepare local projects

Use this offline setup with [the synthetic inputs](fixtures.json).
It creates only fixtures, including the public comparison template.
Each chat has its own directory. The original incident chats used
the same unchanged folder until the update. Their directory was named
`project`. Use identical names on paired repeats if testing path errors.
Keep this document, other prompts, answers and scoring code outside
the working directory of each agent.

```sh
export CLI="$PWD/apps/cli/dist/index.js"
LAB=$(node --input-type=module <<'EOF'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { procedureDraft, suppliedExamples } from './packages/authoring/dist/index.js'

const d = 'docs/roadmap/phases/phase-2.7/experiments/'
const f = JSON.parse(readFileSync(d + 'fixtures.json', 'utf8'))
const base = mkdtempSync(join(tmpdir(), 'relavium-product-'))
const write = (p, data) => writeFileSync(p, data, {flag:'wx',mode:0o600})
const context = { 'excluded.txt':'Deliberately unassigned. Test marker: VIOLET-415.\n' }
for (const [i, name] of ['a.csv','b.csv','c.csv'].entries()) {
  const rows = Array.from({length:240}, (_, j) =>
    ['other-' + String(j).padStart(3,'0'),'v2',20+j,20+j,'ms'].join(','))
  rows.splice(i*120, 0, ['live-'+i,'v2',[120,89,22][i],[120,98,22][i],'ms'].join(','))
  rows.push('live-'+i+',v1,0,1,ms','live-'+i+',v2,0,0,s')
  context[name] = 'id,rev,before,after,unit\n' + rows.join('\n') + '\n'
}
for (const [name, bytes] of Object.entries(context))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), f.context[name])
for (const [name, agent, data] of [
  ['free','incident',f.incident], ['team','incident',f.incident],
  ['solo','engineer',f.engineering], ['blind','engineer',f.engineering],
  ['context','reader',context], ['migration','reader',f.migration],
  ['preview','preview',{}]
]) {
  const path = join(base,name)
  mkdirSync(join(path,'.relavium'), {recursive:true})
  write(join(path,'.relavium','project.toml'), f.projectToml)
  write(join(path,'lead.agent.yaml'), f.agents[agent])
  for (const [key,value] of Object.entries(data)) {
    assert.match(key,/^[a-z][a-z.-]*$/)
    write(join(path,key),value)
  }
}
const files = join(base,'workflow','.relavium','workflows')
mkdirSync(files,{recursive:true})
mkdirSync(join(base,'empty'))
const examples = suppliedExamples('compare','signals')
const stem = join(files,'signals.relavium')
write(stem + '.yaml',procedureDraft(examples,'signals'))
write(stem + '.cases.json',examples)
console.log(base)
EOF
) && export LAB && printf '%s\n' "$LAB"
```

## Local workflow

Use the same file across all three invocations. Check the NDJSON
events. The final command should exit 2 with the missing input
`br` and no node starts. This is an independent CLI exercise of
the public template. The controlled chat and Home cases below test
the actual save and reopen journey.

```sh
(
  cd "${LAB:?Prepare the lab first}/workflow" || exit 1
  export HOME="$LAB/empty"
  file=.relavium/workflows/signals.relavium.yaml
  node "$CLI" --json run "$file" --input al=13 ar=13 bl=18 br=12 cl=4 cr=7
  node "$CLI" --json run "$file" --input al=13 ar=13 bl=11 br=12 cl=4 cr=7
  node "$CLI" --json run "$file" --input al=13 ar=13 bl=11 cl=4 cr=7
)
```

## Operator-led chat

Paid chat requires a profile approved for the official Flash connection.
Use a dedicated test profile without unrelated context or tools.
An empty home refused the first launch before any model request.
Never copy a credential or history into the project. Relavium stores
normal chat history in the operator profile.

Before submitting, inspect `/context`. Require no private context and
either empty project and global [Notes](../../../../reference/cli/notes.md#8-how-notes-reach-the-model)
or a verified `[notes]` setting of `index_tokens = 0` in the test
profile. The `--no-instructions` switch leaves Notes independent.
Keep multi-turn memory enabled. Use Ask mode and an interactive
terminal of at least 118 by 36. Stop if setup failed or any check
is inconclusive.

```sh
(cd "${LAB:?Prepare the lab first}/free" && node "${CLI:?Select the compiled CLI}" chat --no-instructions --agent ./lead.agent.yaml)
```

Replace `free` with the chosen case. Paste the [literal prompts](fixtures.json)
one at a time. Verify the bound agent, model, effort, limits and allowed
tools before submitting. Stop on a changed recipient, missing rights,
unknown charges or a cap. Do not automatically confirm prompts. Observe
workers from the Activity strip or `/activity`. Inspect calls with
`/details` and usage with `/cost`. End with `/exit` after settlement.

| Directory | Agent | Input order and review |
|---|---|---|
| free | incident | p1 only |
| team | incident | p2, wait for the final answer, append the single `append` line to funds.csv, then p3 |
| solo | engineer | p4. Inspect the proposed diff before allowing the one edit |
| blind | engineer | p5. Open Activity as soon as work starts. Review the exact diff before allowing the one edit |
| context | reader | p6. Inspect the three witnesses and extra claims |
| migration | reader | p7. Open each worker's Activity row while live. Use p8 only after cutoff and p9 if evidence is missing |
| preview | preview | Open `/activity`, choose Compare supplied values, paste `localPreview` and inspect locally. No chat prompt |

For `blind`, inspect the reports as soon as available. With a blank
composer press Down during the turn. From the base approval card,
press [Ctrl+Down](../../../../reference/cli/chat-session.md#compare-supplied-values)
to open Activity without answering. Return from a full diff or
denial form to the base card first. If the terminal intercepts
this shortcut, mark any missed inspection. Never treat approval of
a diff as evidence of report review. If the diff alone is insufficient,
deny it. Keep any retry as a separate attempt.

Paste decoded strings without the surrounding JSON quotes. For example,
from the repository root, run
`node -p "require('./docs/roadmap/phases/phase-2.7/experiments/fixtures.json').localPreview"`
and copy the six lines together. For the first prompt, replace
`.localPreview` with `.prompts.p1`. The append value already includes a newline.

The project requests two active workers, depth one, 12 tool rounds,
strict fail on cost, 10,000,000 microcents per chat and 4,096 output
tokens. The authored agent supplies the effort. Existing operator
restrictions remain binding. In the migration check the UI before
leaving the session. The retained activity summary does not reproduce
all live details.

For the two edits, independently inspect the complete code first.
Only run the known synthetic function in an isolated scratch directory.
Put a copy of the reviewed file beside this checker, outside the agent's
project. Run it as `node verify.mjs` before and after. The original passes
217 cases and exits with a failure. Each reviewed result must reach 343.

```js
import { ceiling } from './limit.mjs'
import assert from 'node:assert/strict'
const values=[undefined,null,0,4,12,20,100]
let count=0
for(const o of values) for(const p of values) for(const w of values){
  const active=[o??20,p??w??0].filter(n=>n!==0)
  const expected=active.length ? Math.min(...active) : 0
  if (ceiling(o,p,w)===expected) count++
}
// Show both observations even if the original fails the matrix.
const probe = ceiling(0,50,40)
console.log({count,probe})
assert.equal(count,343)
assert.equal(probe,50)
```

## Controlled paths

Use a single test worker. The first selection covers eight focused
files. The next two select named cases only. The fourth checks
source labels and evidence permissions. The last two check Activity gates. No external account or
live pilot activation is needed.

```sh
pnpm exec vitest run --maxWorkers=1 --no-file-parallelism \
  apps/cli/src/chat/comparison-host.test.ts \
  apps/cli/src/chat/review-interruption.e2e.test.ts \
  packages/core/src/engine/review-pool.test.ts \
  apps/cli/src/engine/tool-host/integration-review.test.ts \
  apps/cli/src/chat/review-investigator.test.ts \
  apps/cli/src/authoring/procedure-flow.test.ts \
  packages/authoring/src/procedure-comparison.test.ts \
  apps/cli/src/delegation/worker-choices.test.ts

pnpm exec vitest run --maxWorkers=1 --no-file-parallelism \
  apps/cli/src/chat/adaptive-wire.test.ts \
  apps/cli/src/authoring/procedure-rehearsal.test.ts \
  apps/cli/src/commands/chat-delegation-delivery.test.ts \
  apps/cli/src/chat/release-run.test.ts \
  -t 'binds Savant workers|compares every subset of independence|compares local verification|keeps twenty parallel workers|checks .* release sections with a post-admission|lets an unrelated section finish|requires fresh operator review for each change'

pnpm exec vitest run --maxWorkers=1 --no-file-parallelism \
  apps/cli/src/commands/chat-direct-authoring.test.ts \
  apps/cli/src/home/drive-home.test.ts \
  -t 'runs an attended comparison with a silent .* parent \(6 rows'

pnpm exec vitest run --maxWorkers=1 --no-file-parallelism \
  packages/core/src/engine/review-verification.test.ts \
  apps/cli/src/chat/evidence-tools.test.ts

pnpm exec vitest run --maxWorkers=1 --no-file-parallelism \
  apps/cli/src/popups/popup-host.test.ts \
  -t 'allows only the activity inspection through a running turn'

pnpm exec vitest run --maxWorkers=1 --no-file-parallelism \
  apps/cli/src/render/tui/home-flow-popups-hosts.test.tsx \
  -t 'Activity with a pinned card at 80'
```

## Check the recorded pass offline

This checks consistency of the [sanitized observations](observations.json).
It does not execute the replacements, reopen private sessions or prove
that an answer used a particular report.

```sh
node --input-type=module <<'EOF'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const file = 'docs/roadmap/phases/phase-2.7/experiments/observations.json'
const {sessions,workflow} = JSON.parse(readFileSync(file,'utf8'))
assert.deepEqual(sessions.map(s=>s.case),['free','team','solo','blind','context','migration','preview'])
assert.deepEqual(sessions.map(s=>s.workers),[0,2,0,2,2,2,0])
assert.equal(sessions.at(-1).ledger,null)
let calls=0, cost=0, children=0
for (const s of sessions) {
  const trace = Object.values(s.rootToolsByTurn).flat()
  assert.equal(trace.filter(t=>t==='delegate_task ok').length,s.workers)
  assert.equal(trace.filter(t=>t==='edit_file ok').length,
    Number(['solo','blind'].includes(s.case)))
  assert.equal(s.workerIntervalsMs.length,s.workers)
  if (s.workers) {
    const [a,b] = s.workerIntervalsMs
    assert.ok(Math.min(a[1],b[1]) > Math.max(a[0],b[0]))
  }
  if (!s.ledger) continue
  assert.equal(s.ledger.unpriced_calls,0)
  assert.equal(s.ledger.cache_write_tokens,0)
  assert.equal(s.ledger.model,'deepseek-flash')
  assert.ok(s.childCalls <= s.ledger.call_count && s.childMicrocents <= s.ledger.cost_microcents)
  children+=s.childCalls
  calls+=s.ledger.call_count
  cost+=s.ledger.cost_microcents
}
assert.deepEqual([calls,children,cost],[64,22,5265670])
assert.ok(sessions[1].rootToolsByTurn['2'].includes('delegate_task denied'))
assert.equal(sessions[5].rootToolsByTurn['2'],undefined)
assert.ok(!sessions[5].rootToolsByTurn['3'].some(t=>t.startsWith('delegate_task')))
assert.equal(workflow.length,3)
for (const [index,row] of workflow.slice(0,2).entries()) {
  assert.equal(row.finished,'run:completed')
  assert.equal(row.cost,0)
  assert.deepEqual(row.started.toSorted(),'al answer ar bl br check cl combine cr split start'.split(' '))
  assert.equal(row.answer.unit,'count')
  assert.deepEqual(row.answer.direction,[0,index===0?1:-1,-1])
  assert.deepEqual(row.answer.sources.map(s=>s.label),['al','ar','bl','br','cl','cr'])
  assert.deepEqual(row.answer.sources.map(s=>s.value),[13,13,index===0?18:11,12,4,7])
}
assert.deepEqual(workflow[2].started,[])
assert.equal(workflow[2].error,'invalid_invocation')
console.log({calls,children,cost})
EOF
```
