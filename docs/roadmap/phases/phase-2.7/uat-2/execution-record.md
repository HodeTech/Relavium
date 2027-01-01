# UAT 2 · Execution and coverage record

> Development calibration on 2026-12-31 · [Results](results-2026-12-31.md) · [Controlled observations](controlled-results.md) · [Protocol](README.md)

## Candidate and isolation

- Checkout `development` at `bb520508aff7c48ce080d1c0d50493e25ea547ac`.
  No application differences from the design base. Fresh local build of
  seven packages with `pnpm --filter 'relavium...' run build`. macOS
  27.0.1 (26A434), arm64, Node 22.23.1, pnpm 9.12.3. English terminal,
  UTF-8, Europe/Istanbul. Interactive tests used an isolated tmux server
  and 120 × 36 pseudo-terminals. The driver entered keys and read terminal
  text. No independent human participant or screen reader was simulated.
- The release packing command reported `INCOMPLETE`. Available native
  assets were the current Darwin arm64 development set. No release
  safeguard was disabled. Used `pnpm --filter relavium deploy --prod --offline`
  to a disposable host directory. Deployment warned about optional
  tooling bins and ignored dependency build scripts. The digest of the
  sorted SHA-256 listing of files below `dist` and `drizzle` there was
  `c36459c56c3b3a92d8decf9147b7ff8786cc638ad32166f457d25ad60b7159e0`.
  This identifies the CLI and migration files only. Component controls
  imported the local built packages or the named CLI entry.
- Fresh projects and histories were outside the checkout. Rehearsal and
  multiple confirmations intentionally shared a profile where described.
  A fully replaced HOME did not expose the OS keychain. For live trials
  a temporary Node preload pointed `node:os.homedir()` to the trial
  profile while retaining the native home for OS credential resolution.
  The CLI and provider code were unchanged. This is an **instrumented
  development host**. Recheck packaging, storage and keychain behavior on
  clean release installations before qualification. No key was extracted.
- Local Ask, sandboxed project files, no continuing grant, no external
  actions requested, auto-compaction and background title work off.
  Four active chat workers at most, depth one. Root chat token check
  200,000, explicit output bound 8,192 on chat root and declared workflow
  agents. Live graph width four, one agent attempt per node, no fallback.
  Chat stop on unknown usage enabled. Each chat or live graph had a
  strict 25,000,000 micro-cent stop, USD 0.25. These per-job controls were
  chosen for development. No total study budget ceiling was imposed.

## Live ledger

The native route was `deepseek/deepseek-flash`. The CLI catalog reported
1,048,576 context and 393,216 output for the model. The interactive
picker offered off, low, high and max. Typed medium was refused before
a request. The root snapshot was checked against the request for 82
chat submissions, with no explicit override on default. Role-specific
provider behavior, immutable server model revision, physical network
concurrency and child effort were unavailable. The model seen in every
priced receipt group was `deepseek-flash`.

| Path | Jobs | Metered calls | Chat children | Workflow readers | Local micro-cents |
|---|---:|---:|---:|---:|---:|
| Home chat | 11 | 24 | 6 | — | 2,724,066 |
| Standalone interactive chat | 42 | 181 | 55 | — | 35,395,375 |
| One-shot JSON chat | 29 | 46 | 0 | — | 8,614,201 |
| Ordinary workflow JSON | 8 | 18 | — | 11 | 2,464,049 |
| **Total** | **90** | **269** | **61** | **11** | **49,197,691** |

Across requested settings there were 14 default, one off, 50 low, 23
high and two max submissions. The changed jobs, workers and tools make
an aggregate ranking by effort misleading.

The isolated picker initially lacked a usable price. The native CLI
provider registration and pricing commands populated only the test
profile. Used the conservative peak rates from the product's model
explanation, evidence `deepseek-pricing-api-docs-deepseek-com-280758cc57-2026-12-06`.
Rates per million were USD 0.30 for uncached input, 1.20 for output
and 0.006 for cache reads. Counts were 264,214, 337,346 and 1,316,224
respectively. The aggregate multiplication differs from the sum of
integer receipts by 16.6 micro-cents, consistent with per-call rounding.
One USD equals 100,000,000 micro-cents. **USD 0.49197691 is a local
estimate.** Neither a provider invoice nor remaining balances were
verified. Peak rates may overstate an off-peak bill. The initial funding
statements were planning inputs. No second provider was used.

Cross-checked 341 disposable history databases, including controls.
Every positive run or session total in those histories mapped to exactly
one registered live job. Chat costs use `agent_sessions` and
`session_costs`. The rows in `session_child_usage` are already attributed
to their owning chat. All 61 distinct children were at depth one, with
completed activity and priced usage. Workflow totals match the sum of
settled attempt events. All 90 roots had priced settlement, zero pending
and unknown counts and no unverified flag at inspection. This is a check
of Relavium's recorded usage. It cannot reconcile an earlier campaign's
uncertain charge or prove exact provider billing.

## How to read the evidence

- [Registration](evidence/registration.jsonl) consolidates frozen
  development batches, including [the breadth list](evidence/breadth-plan.jsonl).
  IDs are local labels. `sha` identifies the initial request or serialized
  authored graph. `inventory` identifies a file set. A separate identity
  was assigned to a changed prompt, fixture or method. Repeated requests
  may intentionally share a digest. No raw provider payload, credentials,
  hidden reasoning or personal data are part of this record.
- [Live results](evidence/live.jsonl) contain observations for the 90
  submitted IDs. `precheck` is the first mechanical check, `observed`
  incorporates the distinctions in the [result tables](results-2026-12-31.md).
  `review` and `first-review` require further assessment. A match on
  stated fields is narrower than a whole-job pass. A zero exit, a
  completed worker or a settled call does not imply successful delivery.
- `readers` counts actual children or reader nodes, excluding the owner.
  `receipts` contains chat totals per model or workflow attempts. `i`,
  `o`, `cache` and `micro` denote uncached input, output, cached input
  and local micro-cents. Never add `children` to those totals. `usage`
  covers the owning job. `peakPending` counts outstanding recorded
  attempts. `same` compares the final node, output and run value, which
  can all be empty. `tools` lists recorded root tool names only.
- The first chat message hash matched on all 82 submissions. The six
  two-turn follow-ups also matched. The driver used final typed history
  where available. Delegated history can hold a derivative marker. For
  those answers the driver rejoined visible wrapped JSON lines. Inspected
  fields and lists are usable. Exact original whitespace, unshown text,
  every worker brief and which evidence determined a decision cannot be
  certified this way. `visible` is a text match heuristic. Markdown
  formatting caused all six S06 follow-up comparisons to miss on screen.
  Those grades use the two retained final texts, without a UI fidelity claim.
- `ms` is monotonic elapsed time where available. One-shot includes
  process start. Interactive timing begins at submission after preparation
  and includes polling about every 330 ms and a 350 ms settling check.
  S06 also includes waiting, pasting and the second turn. `reportedSeconds`
  is the terminal's turn display. UTC timestamps are for correlation.
  Warm upstream cache, different order, background controlled checks and
  small samples preclude causal or tail-latency estimates.
- `trya` and `tryb` used an invalid cross-process duration calculation,
  removed in favor of displayed time. The first `tryb` extraction missed
  delegated text and was corrected from the same screen. `tryb` and
  `size2` returned to Home at the first exit observation. An additional
  explicit exit closed them. `small1` needed a read of the closed
  database after its journal disappeared. Its time and process code
  remain unknown. None was sent again to repair instrumentation.

### Registration exceptions

| Development IDs | Disposition |
|---|---|
| small3, small4–6 | First template failed after a reader. Remaining three held. Corrected definitions are join1–4 |
| basex011, basex012 | First citation rule ambiguous. Paired workflow held. New text and separate file variants kept distinct |
| basex022 | Empty-success witness. Further paid ordinary workflows stopped. The later local tests used no live provider |
| effort2 | Off arm held after wrong shipment action |
| repeat16, repeat19 | Neutral arm held after void selection |
| fieldm02high, fieldm04high, fieldx07high | Held following unsupported promise, invalid import and wrong owner respectively |
| X08ahigh, X08bhigh | Superseded before launch. An annex still said the newly supplied notice had not arrived. Fresh revision IDs updated that premise |

Total registration is 102, consisting of 90 submitted, ten held, two
superseded and zero missing records. The S02 repeat block used seed
271231 and rotated the four methods. The other development batches
were gated progressively. They did not use a fully balanced design.
The first manual cases and some fixtures served to debug instrumentation.
Workflow faults, the invalid clock and other harness issues retain their
own observations in [controlled results](controlled-results.md).

## Open population and decisions

[The population](evidence/population.jsonl) enumerates 40 blocks of
55 slots each using seed 271231. In each block nine primary arms and
two comparators rotate over five submissions. All 1,800 primary slots
(360 groups) and 400 C1 or single-node comparator slots remain **held**.
The 90 visible development submissions contribute **zero** to that
denominator. This is a schedule for the primary comparison and two
comparators only. The separate journeys and interaction extensions in
the [worksheet](campaign-worksheet.md) are additional obligations.

| Family | Evidence obtained here | Next unverified work |
|---|---|---|
| S01–S06, M01–M04, X01–X08 | Live development on every family except X03, which used local checks. Focused changes on X01, X08 and S06 | Unseen twins, full source-file pairs, neutral and C1 controls on all anchors, role and width effects, controlled dissent and late changes |
| A01–A09 | Explicit and neutral choice, real file discovery, read-only diagnosis, terminal warning and one-shot behavior | Exact admission and ceiling matrix, pagination, stale previews, governed effects, cancellation and repeated tool progress |
| A10–A18 | No complete card | Guidance precedence, companions, memory, peer handoffs, blind review and private scope |
| A19–A21 | Typed local tables and selection | Actual editor, parsing and permission paths |
| G01–G06 | Admission, mixed waiting and expiry using a controlled pool | Both six-reader decisions, verified single consumer and physical progress under question pressure |
| G07–G11 | Synthetic bounds, holds, paired reservations and live cost attribution | True last-send races, shared 429 windows, cross-process holds, retries, ancestor budgets and late settlement |
| G12–G20 | Use, expiry, coverage and repair components plus ordinary graph delivery failures | Full text pressure, memory and export, notification loss, final consumer, paid and durable recovery |
| G21–G29 | Exhaustive selector check and withdrawal | Live conditional release, 201st attempt, priority, extra scope, relay, withdrawal propagation and blind independence |
| W01–W09 | Direct example review, ordinary graph, both terminal starts, rehearsal and invalidation | New and converted objectives through two revisions, save interruptions, optional skips and installed compatibility |
| W10–W16 | Rule comparison, model graphs, virtual scheduler, both terminal controls, two real parked gates per CLI job | Full J3 document proof, retries, changed live terms, other gate kinds, mixed-host contention and recovery barriers |
| W17–W24 | Local calls by file and catalog, composition refusals | Private and generated journeys, invocation from chat, deeper trees, nested gates, history comparison and complete change review |
| N01–N12 | N03 read-only diagnosis and separately compiled fault controls | Actual reviewed edits, concurrent user changes, tests by exact candidate, interruption, integration, undo and release |
| O01–O16 | Scripted terminal interaction, no-provider and live paths, O09/O14 subsets | Real people and assistive technology, platform installation, storage, loss, accessibility, sustained load and rollback |
| T01–T12 and second shift | No complete combined case | Run after its individual failure controls pass. No transfer of a component pass to a compound scenario |

**Next gates.** First resolve the [delivery and action findings](results-2026-12-31.md#findings-and-retests)
with negative and restored controls. Obtain a complete pinned package and
separate curator and graders for unrevealed cases. Run the independent
operator study with at least eight real people including screen-reader
users. Follow the [phase hold](../README.md#what-remains-before-acceptance)
for existing unconfirmed usage and the [order of work](campaign-worksheet.md#order-of-work-once-authorized).
Do not resend uncertain requests. Keep live expansion past four, larger
release and recovery claims on hold until their specific prerequisites
pass. No CI, platform qualification or production approval is inferred.

## Record verification

On 2027-01-01 the expanded inventory comprised 3,534 JSON Lines rows in
33 files under `evidence/`. A fresh parse confirmed these counts.
The following record describes the original verification.

Validated 3,364 rows in 29 JSON Lines files and six JSON-compatible
fixture files, including checks for duplicate object keys. The offline
calculation below reproduced the totals and medians. All seven
repository Markdown checks passed with the inventory extended in memory
to include new files before Git staging. This leaves the required
integrated CI and release-package checks open. Terminal drivers were
closed. Temporary working profiles, histories and harnesses were
discarded after aggregation. The sanitized data supports count and
field audits. Exact replay of transient UI states and full regrading of
past responses are unavailable.

### Installed recheck on 2027-01-01

Read the [local package controls](../qualification-results.md#installed-controls-for-the-second-chat)
and [separate observations](evidence/installed-2027-01-01.jsonl).
These rows describe one clean source, its local archive and scripted
driver controls. Count no new provider charges, live submissions or
independent grades. The original inventory above predates these rows.
A direct check counts workers started in two launch rounds. A reviewed
check counts positions over a pool of at most four live workers.
Keep those measurements separate.

## Recheck the retained counts offline

Run from this directory with Node. The calculation reads only the
sanitized files. It neither starts Relavium nor contacts a provider.
It verifies inventory, receipts and the repeated manifest timings.
Regrading a new answer or qualifying a candidate requires new evidence.

```sh
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = name => readFileSync('evidence/' + name + '.jsonl', 'utf8')
  .trimEnd().split('\n').map(line => JSON.parse(line))
const unique = rows => {
  const byId = new Map(rows.map(row => [row.id, row]))
  assert.equal(byId.size, rows.length)
  return byId
}
const installed = unique(read('installed-2027-01-01'))
assert.equal(installed.size, 26)
assert.equal(installed.get('local-package').files, 425)
for (const home of [false, true]) {
  const direct = installed.get('direct-' + home)
  assert.deepEqual([direct.requested, direct.started, direct.exactResults, direct.reads,
    direct.childRequests, direct.pending, direct.unknown, direct.unpriced], [20, 20, 20, 20, 40, 0, 0, 0])
  for (const repair of [false, true]) {
    const extra = Number(repair)
    assert.equal(installed.get('comparison-' + home + '-' + repair).attempts, 6 + extra)
    for (const size of [20, 100, 200]) {
      const r = installed.get('group-' + size / 10 + '-' + home + '-' + repair)
      if (size === 200 && (home || repair)) {
        assert.equal(r.outcome, home ? 'time-limit' : 'pre-repair-history')
        assert.equal(r.reopen, 'not-checked')
        if (home) assert.ok(r.elapsed > 60000)
        else assert.deepEqual([r.visibleRows, r.expectedRows], [0, 199])
        continue
      }
      assert.equal(r.outcome, 'passed')
      assert.deepEqual([r.home, r.size, r.repair, r.requests, r.reads, r.observations],
        [home, size, repair, 2 * (size + extra), 5 * size + 4 * extra, 5 * size])
      assert.ok(r.elapsed > 0 && r.elapsed <= 60000)
    }
  }
  for (const action of ['disable', 'stop'])
    assert.equal(installed.get('rollback-' + action + '-' + home).passed, true)
}
const late = installed.get('repeat-20-true-false')
assert.ok(late.outcome === 'time-limit' && late.elapsed > 60000)
const retry = installed.get('repeat-20-false-true')
assert.deepEqual([retry.preRepair.attempts, retry.preRepair.verified, retry.preRepair.canRepair],
  [199, 198, true])
assert.deepEqual([retry.outcome, retry.requests, retry.observations, retry.reads],
  ['passed', 402, 1000, 1004])
assert.equal(installed.get('author').passed, true)
const planned = unique(read('population'))
const registered = unique(read('registration'))
const live = unique(read('live'))
assert.deepEqual([planned.size, registered.size, live.size], [2200, 102, 90])
assert.equal([...planned.values()].filter(r => r.cohort === 'primary').length, 1800)
for (const row of planned.values()) assert.equal(row.state, 'held')
for (const [id, row] of registered)
  assert.equal(live.has(id), row.disposition === 'submitted')
let calls = 0, cost = 0, children = 0, readers = 0
for (const [id, row] of live) {
  const plan = registered.get(id)
  for (const field of ['case', 'arm', 'tier', 'host', 'sha'])
    assert.equal(row[field], plan[field])
  assert.deepEqual(row.model, ['deepseek-flash'])
  assert.ok(row.settled)
  assert.deepEqual(row.usage, { unverified: false, unknownCalls: 0, pendingInvocations: 0 })
  assert.equal(row.micro, row.receipts.reduce((sum, r) => sum + r.micro, 0))
  assert.equal(row.calls, row.receipts.reduce((sum, r) => sum + (r.calls ?? 1), 0))
  calls += row.calls
  cost += row.micro
  if (row.host === 'run-json') readers += row.readers
  else children += row.readers
}
assert.deepEqual([calls, cost, children, readers], [269, 49197691, 61, 11])
for (const arm of ['SOLO', 'C2', 'C4', 'NATIVE']) {
  const rows = [...live.values()].filter(r => r.id.startsWith('repeat') && r.arm === arm)
  const ms = rows.map(r => r.ms).sort((a, b) => a - b)
  console.log(arm, rows.filter(r => r.precheck === 'exact').length, rows.length, ms[(ms.length-1)/2])
}
NODE
```
