# First campaign evidence · 2026-12-31

> [Decision](../results-2026-12-31.md) · [Controls](../controls-2026-12-31.md) · [Method](../methods-2026-12-31.md)

Use these extracts to check counts, denominators and money. The records
contain synthetic labels and measured facts. They exclude raw answers,
terminal recordings, provider credentials, personal paths, private
history identifiers and internal model reasoning. The first review
is fallible. These files do not allow an independent regrade of all
prose or a provider-side billing reconciliation.

| File | Unit | Meaning |
|---|---|---|
| [inventory.csv](inventory.csv) | 12 contiguous slot ranges | All 1,968 planned keys. Each inclusive range shares one disposition. Only the first 29 were submitted |
| [b0.jsonl](b0.jsonl) | 29 operator jobs | Key suffix F and window 4 identify the intended profile. All observed rows are instrumented. Time UTC to seconds, duration in ms where timed, last visible answer length in characters, tools on the root and inclusive model ledger |
| [workers.jsonl](workers.jsonl) | 26 worker records | Join by slot. Position is start order within the job. Assignment is the worker's own assignment number. A returned summary is distinct from consumption by a model. All charges are included in B0 |
| [controls.jsonl](controls.jsonl) | 46 observations | 10 arithmetic smoke checks for SC01–10, eight paste variants, eight turn boundaries, 12 local wire captures, seven approval suites and one exhaustive selection control |
| [workflows.jsonl](workflows.jsonl) | 84 observations | Eight option combinations, 27 pair invocations, 15 rule invocations, 12 joint runs with nested recovery, 15 fixed graphs, two Home launches, one history comparison and four revision observations |
| [partitions.jsonl](partitions.jsonl) | 24 jobs | One root host per size and packet. Flat means F200, join means K200, missing means K200 with g03-t12 stock absent. X excludes, Y admits to ranking and ? leaves unresolved |
| [release.jsonl](release.jsonl) | 60 mounted trials | Times in ms. Answered is visible verified completion. Recovered includes two history reads. Scripted microcents are synthetic and excluded from live costs |
| [regression.csv](regression.csv) | 56 existing test files | Relative source and successful test count on the pinned candidate. Separate from new controls |

`screen` is a preliminary objective review. `match` survived the stated
checks, `contradiction` includes a conflict with supplied data or the
answer itself, `bad-reference` identifies a decision with erroneous
support, `partial` ends before the required work, `empty` has no final
visible answer, and `interrupted` identifies the stopped job. Unknown
timing is null. `workerOverlapMs` measures the intersection of the two
worker lifetimes. For slot 29, `chars` refers to the first retained
answer before the interrupted continuation.

`input_tokens` is net input in the per-model ledger. `call_count` counts
priced calls here. `highWater` includes unresolved calls. Zero pending
does not imply every call is priced. Divide microcents by 100,000,000
to obtain USD. `rootOutcomes` counts tool receipts, independently of
the model ledger. The CLI's finished histories did not expose a complete
request-by-request ledger. No invented attempt IDs or applied weights
were added. The separate worker rows preserve the available attribution.

For `workflows.jsonl`, `series=gates` records the first decision round
before recovery. `exits` follows invocation order, `resolved` follows
commit order. The nested recovery supplies the final outcome where
`result` is null. `lateNoOps` records the two subsequent zero-event
decisions with unchanged logs. The `ms` field includes process waits
and scripted delays. For `series=pairs`, one event on refusal denotes
one machine diagnostic and zero workflow events. In `series=limits`
the last L2 is the restored run. For `series=revision`, two observations
belong to the same pair of runs per order.

## Check the totals offline

Run in this directory with Node 22. This reads the tracked evidence
only. The plan describes [the block products](../comparisons.md#submission-inventory).
Here the compact slot ranges stand for all consecutive keys in each
block. After B0, use repeat, task, arm, effort, host, window, language,
then evidence mark as the nested iteration order. Use plan order for
each list, standalone then Home, D then F for B3. B2 FIX retains the
paired host with effort `local` and mark D. B6 GRAPH maps standalone
to shell. Only B0 has a frozen submission order.

~~~sh
node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const rows = file => readFileSync(file, 'utf8').trim().split('\n')
const data = name => rows(name + '.jsonl').map(line => JSON.parse(line))
const sum = (items, key) => items.reduce((n, row) => n + row[key], 0)
const live = data('b0'), workers = data('workers')
let next = 1
for (const row of rows('inventory.csv').slice(1)) {
  const [first, last, block, planned, status, start, end] = row.split(',')
  assert.equal(Number(first), next)
  assert.equal(Number(last) - next + 1, Number(planned))
  if (next <= live.length) {
    assert.equal(live[next - 1].key, start)
    assert.equal(live[Number(last) - 1].key, end)
  }
  next = Number(last) + 1
}
assert.equal(next, 1969)
assert.equal(new Set(live.map(r => r.key)).size, 29)
assert.equal(live.length, 29)
for (const [i, row] of live.entries()) {
  assert.equal(row.slot, i + 1)
  const children = workers.filter(w => w.slot === row.slot)
  assert.equal(children.length, row.children)
  assert.equal(row.highWater, row.call_count + row.unknownCalls)
  assert.equal(row.pending + row.unpriced_calls, 0)
  assert.ok(sum(children, 'cost_microcents') <= row.cost_microcents)
  const rate = 15*row.input_tokens + 0.3*row.cache_read_tokens + 60*row.output_tokens
  assert.ok(Math.abs(rate - row.cost_microcents) <= row.call_count + 1)
}
assert.deepEqual(['call_count','unknownCalls','cost_microcents','conservative_microcents']
  .map(k => sum(live,k)), [193,2,10010896,688230])
assert.equal(workers.length, 26)
assert.equal(sum(workers,'cost_microcents'), 3669157)
assert.equal(live.filter(r => r.screen === 'match').length, 16)
assert.equal(data('controls').length, 46)
assert.equal(data('workflows').length, 84)
const partitions = data('partitions'), release = data('release')
assert.equal(partitions.length, 24)
assert.equal(sum(partitions, 'closed'), 1131)
assert.equal(release.length, 60)
assert.deepEqual(['size','attempts','reads'].map(k => sum(release,k)), [6400,6430,32120])
assert.equal(rows('regression.csv').slice(1)
  .reduce((n, line) => n + Number(line.split(',')[1]), 0), 2013)
console.log('Campaign totals agree.')
NODE
~~~
