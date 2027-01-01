# Incident experiment · Launch checkpoint

**Retired · 2026-12-31** · [Protocol](README.md) · [Run plan](run-plan.md) · [Glossary](../../../../../glossary.md)

The operator stopped dispatch at 14:19:20 UTC. The final local
tally for cohort two was 131 settled requests, zero unresolved,
39 of 175 checkpoints and five of 25 whole jobs completed. No
whole job met the exact rubric. Estimated spend including the
17 earlier requests and two calibration calls was USD 0.47558299.
The file below is the opening slice only. Do not resume this study.
See the [replacement](../../experiments/README.md).

Cohort two started at 14:07:49 UTC using the plan at `29665e0a3`.
The [opening record](opening.json) contains only S0 and S1 of the
first repetition for each arm. This is a matched slice of ten reports
from five unfinished jobs. The jobs share four request permits.
No whole-job grade or comparison of performance follows from this slice.

The owner in E delivered all eleven arrays correctly twice, including
20 decisions and their source codes. At S0 it selected all four tools.
At S1 the selector reached its 1,024-token cap without a usable choice.
No tools ran. The owner still had the source packet. The otherwise
correct report failed the predeclared selection requirement.

| Arm | Priced calls | Non-normal stops at cap | Usable owner reports / 2 | Exact stages / 2 | Microcents |
|---|---:|---:|---:|---:|---:|
| A | 2 | 2 | 0 | 0 | 2,412,475 |
| B | 9 | 6 | 0 | 0 | 2,823,013 |
| C | 14 | 9 | 0 | 0 | 3,704,510 |
| D | 11 | 8 | 0 | 0 | 2,845,075 |
| E | 4 | 1 | 2 | 1 | 549,068 |

The eight A–D owner calls all used their full output allowances without
a normal stop. This includes both 20,000-token solo attempts. Their
missing decisions earn no credit. They do not establish which decisions
the model would have made. The recorded effort is the adapter's outbound
setting. The provider's internal computation is unobserved.

The 40 receipts account for 12,334,141 microcents in this slice.
Keep [earlier charges](prior.json) separate. The slice overlaps the
running ledger. Never add it to full-cohort totals. Preserve unresolved
sends at their reserved amounts if interrupted.

## Verify the opening slice offline

Run from this folder with Node 22. The check reads only local files.
It compares all owner fields and actual tool visits with the
[frozen expectations](study.json) and independently recalculates cost.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { isDeepStrictEqual as same } from 'node:util'
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const { key, assignments, texts, roster } = read('study.json')
const { rows } = read('opening.json')
assert.equal(rows.length, 10)
let count = 0, cost = 0, clipped = 0, exact = 0
for (const id of roster.slice(0, 5)) {
  let amount = 0
  for (const t of [0, 1]) {
    const { calls, end } = rows.find(row => row.id === id && row.t === t)
    const expected = assignments[t][id[0]]
    assert.deepEqual(calls.map(c => [c.send.name, c.send.cap]), expected)
    for (const { send, receipt: r } of calls) {
      assert(send.id === id && send.t === t && send.active <= 4)
      assert(r.id === id && r.t === t && r.name === send.name)
      assert(r.paid && r.effort === 'low' && r.cap === send.cap)
      const [input, cached, output] = r.tokens
      assert.equal(r.cost, 15 * input + Math.round(0.3 * cached) + 60 * output)
      if (r.stop !== 'stop' && output === r.cap) clipped++
      cost += r.cost
      amount += r.cost
      count++
    }
    assert.equal(amount, end.amount)
    const owner = calls.find(c => c.send.name === 'owner').receipt
    if (id[0] === 'E') {
      assert(owner.usable && same(owner.value, key[t]))
      const selector = calls.find(c => c.send.name === 'select').receipt
      assert.deepEqual(selector.value?.tools ?? null, end.requested)
      assert.deepEqual(end.visits, t === 0 ? texts.changes[0] : [])
      if (same(end.visits, texts.changes[t])) exact++
    } else {
      assert(!owner.usable && owner.stop !== 'stop' && owner.tokens[2] === owner.cap)
    }
  }
}
assert.deepEqual([count, cost, clipped, exact], [40, 12334141, 26, 1])
console.log({ count, cost, clipped, exact })
JS
```
