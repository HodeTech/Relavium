# Controls and workflow results · 2026-12-31

These checks use the same development revision as the [live record](results-2026-12-31.md).
See the [execution record](execution-record.md) for setup and qualification limits.
All provider returns on this page were scripted or absent. No paid result
is inferred from a controlled success. A deliberate fault is scored by its
detection. All records refer to newly constructed cases.

## Baseline and answer keys

[18 preflight probes](evidence/grader.jsonl) accepted valid output and an
expected refusal, rejected incorrect, swapped, partial and overlong results,
a preamble, duplicate keys and an inappropriate refusal, and checked the
nearest-rank p95 boundary. Authority, freshness, timing and evidence faults
here were supplied flags. These verify the score gate only. They do not
check a product receipt or replace independent citation review.

The [private calculation results](evidence/keys.jsonl) include the six X01
variants in design order. Rows store new credit, current allocation and
unallocated amount. For open entries, null identifies an unknown amount.
X02 used all 2,520 ordered tuples and a second, prefix-pruned search over
the slot table. [Class maxima](evidence/classes.jsonl) use zero only as the
empty-class sentinel. Both searches found 112 feasible tuples, 10 feasible
classes, two maxima at 169 and the same tie-break. Removing D at slot 4
left 96 feasible schedules and one maximum. Admitting A and C together
gave 170. Requiring Q first was infeasible. Removing P at slot 2 and D
entirely gave 19 feasible schedules and two maxima at 157. The two
calculations share one investigator. Independent human key review is open.

## W03–W05 · Ordinary numeric graphs

The [input list](evidence/local-inputs.jsonl) and [163 CLI outcomes](evidence/local.jsonl)
join in order on family, variation and index. Every command started a fresh
process with isolated history. The runner used JSON automation. It checked
the six projections, ordered join, consumer, answer and terminal payload,
event order and zero usage on complete positive runs. The elapsed time
includes process start and may include contention with other controls.

| Test | Observed |
|---|---|
| Pallet and phase base plus one-field revisions | 16/16 exact. All 16 exact after restoration |
| Empty, one and twenty pairs | 3/3 exact, including the explicit empty report |
| Missing required inputs | 12/12 named the missing input, exit 2 and no run events |
| Duplicate branch | 2/2 refused before execution |
| Invalid transform syntax | 2/2 failed at execution |
| Seven valid but faulty graphs × 16 inputs | All 112 completed. Changed inputs and source checks exposed all seven faulty designs |

The table counts observations, including cases where the injected defect
had no visible effect on that input. Compare the exact same inputs before
and after each isolated change.

| Mutant | First visible difference | Wrong direction vector / 16 | Any checked result wrong / 16 |
|---|---|---:|---:|
| A left reads right | A left | 4 | 4 |
| B left reads right | B left | 12 | 12 |
| C left returns zero | C left | 2 | 2 |
| Exchange A sources | A left | 4 | 4 |
| B reads the first pair at join | Consumer | 10 | 10 |
| Change output unit | Consumer | 0 | 16 |
| Reverse declared labels with positional consumer unchanged | Join | 12 | 16 |

**Operator consequence.** Checking directions alone misses 20 visibly
wrong reports. Even the full output looks correct on 48 of 112 mutated
inputs. Static projection review and individual counterexamples both matter.
This is a limitation of value-only testing. The ordinary engine correctly
executed the authored expressions. The controlled order tests below cover collisions and reversed
completion. Optional skips remain open for W05.

## W03, W06, W09 and W13 · Development terminal paths

Ran the same 11-node warehouse definition with the [new and phase
vectors](workflow-journeys.md#m1-and-m2--goal-graph-and-inputs).
The nine field vectors include the baseline and the seven phase vectors
include their own baseline. Use the family and index from the normal
three-pair rows in [the input list](evidence/local-inputs.jsonl).

| Path | Result | Operator boundary |
|---|---|---|
| [Home](evidence/home.jsonl) | 16/16 recorded correct inputs, projections, joins and answers with zero recorded cost | Selected the workflow with `/workflows`, entered all six values and checked the summary. After the first manual run the driver waited 5 s at each complete prompt before confirming and checked that no additional completion had appeared |
| [Interactive shell](evidence/interactive.jsonl) | 16/16 recorded correct projections, joins and answers, zero cost and exit 0. Twelve more launches with one field omitted named the missing field and exited 2 | Fresh process and profile per input, real terminal without JSON mode. Omission checks here used the visible error. JSON automation separately checked absence of run events |

The operator column describes the procedure. The retained summaries
do not independently establish per-node event counts, the absence of
paid starts, the five-second wait or the exact terminal interactions.
The shell rows have no separate input-match flag.

Both compared each labelled source projection, the ordered merge, the
consumer and the returned answer. Home reused one isolated operator
profile. Missing-input behavior in the Home form remains open.
In Home the saved warehouse examples reopened with 15 untested.
The operator inspected the pages and ran all 15 in rehearsal. All passed.
The run count stayed unchanged. This observation was manual with a text
terminal. It does not measure a person's comprehension.

## W05 and W12 · Completion order and critical path

[16 controlled schedules](evidence/parallel.jsonl) used the real scheduler,
expression and merge executors. A wrapper deferred individual transforms
until a virtual tick. Only the wrapper advanced time. Each test observed
the actual dispatches, return order, consumer and event sequence.

- Crossed north/south declaration order, either side finishing first and
  three merge modes. Both branches began at 0. One returned at 1 and the
  other at 4. All twelve reports started at 4. All four concatenations
  preserved both records in declaration order. All four first selections
  retained only the first declared item. All four object merges retained
  only the last declared values on the two colliding keys. All match
  [fan-in semantics](../../../../../packages/core/src/engine/node-handlers/fan-in.ts).
  Eight of twelve would fail a user's requirement to retain both records.
- A read of two ticks enabled three more ticks of processing. An independent
  task took eight ticks. With two permits, the report began at 8. Adding
  a dependency on the long task delayed the short processing and the report
  began at 11. A single permit on the original graph gave 13. Restoring two
  returned to 8. All four measured peaks respected the setting.

## W18–W19 · Calling the same file twice

The [1.1 parent](fixtures/stock.relavium.yaml) calls one [1.0 child](fixtures/depot.relavium.yaml)
twice. This models the two **prepared** M03 depot counts, without doing
the event reconciliation. Copy both to the same project workflows directory.
From the interactive terminal use the following command.

```sh
relavium run .relavium/workflows/stock.relavium.yaml --input east-value=2 --input west-value=0
```

[Ten observations](evidence/composed.jsonl) include fresh profiles and
separate approvals. The review listed two calls, both input and output
mappings, 12 steps and three workflow occurrences, with Cancel selected.
A literal file and the unambiguous catalog name `depot` both gave the
ordered alias values east 2, west 0. Each had one completed root and two
distinct completed children, with the correct immediate parent, depth,
node mapping, uninterrupted sequences and zero cost.

JSON invocation, a 1.0 parent, an absent output, a cycle, cancellation and
a numeric-to-string mapping mismatch all exited 2 with zero runs. Changing
the child's count to count plus one while the approval was visible also
exited 2 with zero runs after selecting Run once. The restored pair passed
on a fresh launch. For the invalid reference, type and cycle, the visible
error gave the same general advice to check sources, mappings and routes.
The first record summarizes a manual review. The driver inspected later
prompts. Sibling gates, competing budgets, interruption and deeply nested
calls remain open.

## W06–W09 · Rehearsal and invalidation

Ran the candidate CLI's [rehearsal entry](../../../../../apps/cli/src/authoring/procedure-rehearsal.ts)
against built Relavium packages in memory, with synthetic approvals.
[50 review calls](evidence/rehearsal.jsonl) gave 23 refusals, eight complete
suites, 15 incomplete suites with detected failures and four partial
observation sets without a known failure. Counts of passed examples in
these snapshots can include earlier results.

- The inventories of 0, 1, 3 and 20 pairs passed 1, 5, 15 and 81 examples.
  The 21-pair companion was refused. The 20-pair test used 45 nodes.
- Direct independent projection review rejected each of the three wrong
  producers and the exchange. With independence off, the test suite exposed
  each by value. Only one of the 15 pallet examples caught the constant zero.
  Reordered membership and a duplicate branch failed review.
- Review refused the missing oracle, duplicate JSON key, wrong version,
  wrong workflow, 129 cases, wrong expected direction, missing LF, extra
  field, repeated case ID, broken JSON, stale producer and excessive bytes.
  Reversing the valid examples still passed. Baseline alone stayed incomplete.
- Running one good example left 14 untested. A second selection retained
  one prior pass. Changing just the definition bytes prevented reuse.
  A prior failure stayed visible through a different selection. Full
  restoration passed. No claim about user confirmation or two-file saving.
- An ordinary graph with two explicit Boolean branches worked from the
  shell. Rehearsal declined that shape. The portable equivalent uses one
  true branch and a denied default. With this shape all 12 approvals
  passed, all four wrong guards were exposed, then all 12 passed again.

## W14–W16 · Parked decisions

[72 jobs](evidence/gates.jsonl) used real CLI processes and disposable
SQLite stores with scripted operator answers. [Order](evidence/gates-inputs.jsonl)
crossed four answer pairs, two sequential orders and competing processes,
first with the correct guard, then each wrong guard, then the correct one
again. Each run exited 3 at the initial park with two distinct gate IDs.
Subsequent commands used the original run and gate IDs. The inspection
matched resumed events by run and node against the initial map.

| Guard | Correct final decisions / 12 | Wrong decisions exposed |
|---|---:|---|
| Both | 12 | None |
| First only | 9 | Three false approvals |
| Second only | 9 | Three false approvals |
| Either | 6 | Six false approvals |
| Never | 9 | Three false refusals |
| Restored | 12 | None |

All 48 sequential cases stayed parked after one answer. **23 of 24**
competing pairs needed one further command. One process returned exit 6.
The harness first verified a single durable decision and a remaining
paused run, then supplied only the missing decision. All eight competing
pairs on the correct and restored definitions needed that intervention.
The other race serialized directly on a deliberately faulty definition.
All 72 jobs ended with two mapped decisions, no premature guarded start
and no extra event after a late conflicting command. Final branch, skip
and output checks distinguished the 15 planted logic errors. The race
was concurrent launch, without a forced exact tie. This is shell evidence,
with no human response delay or Home-to-shell contention.

## W10–W12 · Delivery and declared contracts

The [18 static graph controls](evidence/delivery.jsonl) streamed known
responses into the real WorkflowEngine with a standard agent executor and
a downstream output node. A complete answer was required for this test.
Both good and restored values reached the consumer in both profiles.

| Return | Ordinary text | Object schema requiring a string code |
|---|---|---|
| Empty, blank, length stop with no text, truncated prefix, filtered empty, wrong JSON shape | Completed, downstream started in all six cases | Validation failed, zero downstream starts |
| Parseable object with a length stop | Completed | Completed |

The [separate opt-in checks](evidence/contract.jsonl) called
[defineWorkflowDeliverable](../../../../../packages/core/src/engine/deliverable.ts)
with explicit receipt facts. They rejected both truncations, including
complete-looking text, missing text, whitespace, reasoning only and refusal.
A review accepted exactly two current receipts. Stale, duplicate, missing,
other-operation, omitted and empty coverage failed. Restore passed.
[ADR-0241](../../../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md)
preserves ordinary graph semantics. The [live empty answer](results-2026-12-31.md#findings-and-retests)
is a product usability and delivery gap. This control does not establish
that the live provider emitted any particular stop reason.

## A19–A21 and X03 · Supplied data

[Table observations](evidence/tables.jsonl) use the actual
[local checkers](../../../../../packages/core/src/engine/declared-tables.ts).
The 119/119 example preserved all three differences. It flagged the wrong
second delta and claimed net. Two safe integers summed exactly to
18014398509481982. A short declared inventory was disputed. Mixed edition
or unit, a duplicate, invalid member, noncanonical claimed negative zero,
unsafe integer, extra field, incomplete claim, empty list and 201 rows
were refused. A replacement with a fresh ID passed the declared table,
which has no independent membership list.

The ticket order was e, a, b. The two selections were e and a. Shuffled
stock preserved both. Wrong ranks, misattributed or missing references,
missing stock and too few eligible tickets held selection. Duplicate stock
was invalid. This examines typed inputs, leaving editor parsing, privacy
and keyboard behavior separate.

X03 used 200 accessions under one section. A separate multi-section input
was refused whenever a shard mixed sections. Prepared, current counts went
through the local checker with cyclic, contiguous and permuted membership
(position i mapped through (73i + 13) mod 200 from zero), in 4, 20, 100 and
200 shards. All 36 partitions matched the ID sets and net changes. The
clean, simple and corrected sets had 0, 40 and 30 differences and net
0, 0 and −20 respectively. Moving one discrepancy through all 200
positions lost none. A harness prepared the signed corrections. These
are arithmetic checks only. No reader consulted a rescan or discovered
a duplicate in the original documents here.

## G03–G05 and G17–G20 · Progress and repair

[Admission and waiting](evidence/admission-corrected.jsonl) used
`assessReview` and `ReviewPool`. Independent supplied positions used
a single synthetic route and up to 20 residents. One and 200 were
admitted. 201 and 256 were held. A chain of 32 passed and 33 was held.
The six-position plan at exact cost passed. Removing a micro-cent,
removing a start, closing exactly at the deadline, introducing a cycle,
repeating a position, naming a foreign member, losing source freshness,
reusing a single-task permission or refusing review each held it.

| Question-capable positions out of 200 | Waiting | Supported before expiry | Still ready | Resident after expiry and teardown |
|---:|---:|---:|---:|---:|
| 0 | 0 | 200 | 0 | 0 |
| 19 | 19 | 181 | 0 | 0 |
| 20 | 20 | 180 | 0 | 0 |
| 200 | 20 | 0 | 180 | 0 |

The mixed pool advanced independent work. In the all-question case,
expiry identified twenty owners to stop. Teardown released their slots.
The harness drove claims serially and supplied question eligibility.
This does not prove physical concurrency, actual tool restrictions or
human response. The [first harness pass](evidence/admission.jsonl) gave
a waiting worker time 1 after the scheduler reached 2. That invalid clock
left one resident. Using the current tick throughout cleared it. Only the
corrected record supports the table.

[Coverage and repair](evidence/coverage.jsonl) used the actual
[comparison](../../../../../packages/core/src/engine/review-verification.ts)
and [coverage](../../../../../packages/core/src/engine/review-coverage.ts)
code. The latter was called directly as a component.

- Single-list checks accepted 499 and 500 pairs and rejected 501 and
  1,000. A duplicate or foreign ID was invalid. Wrong values, producer,
  version or unit were contradicted. For a reversed direction the checker
  returned the more specific `reversed`. The original scorer expected
  `contradicted`. Its false match flag remains recorded. Both reject the claim.
- Removing each of the 500 observations separately left the correct single
  missing position and 499 observations, with no counterexample. At 200
  positions five observations each, 1,000 verified readings closed the
  inventory. A duplicate, foreign, omitted, wrong or obsolete fifth reading
  at position 183 left 199 supported and 999 verified. A second, unauthorized
  reader could not inspect the index.
- The 100-position trial started with 96 supported, three gaps and one
  dispute. Local recovery at 97 restored one. Two permitted additions
  reached 99. Decisive independent evidence reached 100, inconclusive
  evidence stayed at 99. A whole-attempt rule rejected four-plus-one
  closure and required five fresh readings. Old offers were unusable.
- Changing the shared source, withdrawing it or changing a common decision
  during repair left 95 supported, gaps 42 and 97–99 and dispute 100.
  Neither a late reading nor the obsolete offer succeeded. No durable
  reopen, replacement purchase or packaged release run was performed.

Six controlled comparisons at 9, 10 and 11 showed that a strict and an
inclusive 10 ms rule disagree at the policy level in all three cases.
Only the middle verdict differs. Matched inclusive rules agreed. An altered
operator with the genuine span was contradicted. Incomplete sources always
left a gap. This covers one W10–W11 rule family, without live extraction.

## G07, G08 and G11 · Launch headroom

[27 synthetic cases](evidence/funds.jsonl) called the actual
[reservation component](../../../../../packages/core/src/engine/review-funds.ts).
Each assumed a fresh attempt bound and settled charge of 4,750,000
micro-cents. A serial decision used a fresh single-start reservation
against all previous charges. A separate check asked to cover all
200 starts at once, without a closing charge.

| Synthetic USD cap | Starts out of 200 | First refused | Settled USD | Entire sequence eligible upfront |
|---:|---:|---:|---:|---|
| 10.00 | 190 | 191 | 9.0250 | No |
| 10.50 | 199 | 200 | 9.4525 | No |
| 10.51 | 200 | None | 9.5000 | Yes |

All three allowed a start one micro-cent below the 90% threshold and
refused both equality and one above. At 1, 6, 20, 100 and 200 starts,
a reserved close stayed unavailable until all prior admissions. Holding
blocked every tested start. After release an exact quote passed once,
an increased quote, zero estimate, foreign model and spent right failed.
For paired reads and answers no answer passed before its own read.
With one reviewed retry the unused reservation remained exactly 4,750,000.
Without it nothing remained. No paid calls, physical dispatch races,
cross-process governors or actual 429 responses are exercised here.

## G12, G13 and G16 · Receipt use and expiry

[35 observations](evidence/receipts.jsonl) exercised the
[delivery component](../../../../../packages/core/src/engine/review-delivery.ts)
with a real admitted pool and a synthetic consumer. Each position had
one named versioned integer. Compared capture, inspection, selection,
acknowledgement of the exact projected object and final verification.

- At 8, 9, 32, 33, 64, 65, 79, 80, 81, 82, 100, 101, 199 and 200
  positions, both original and reverse **use** order closed exactly.
  Before consumption all supported items were unused. Pages covered
  every ID, seven pages at 200. Page size 33, a foreign selector and
  repeat consumption never succeeded.
- In seven distinct 81-position runs only the last position was
  challenged. Omission and a changed revision on use left 81 supported
  with one unused. At tick 19 the control still passed. Expiry at tick
  20 and the check at 21 each left a gap despite 81 earlier uses.
  Withdrawal after selection and an incomplete reading left the named
  gap. An inconsistent verdict produced a dispute. None closed.

This checks the use boundary for small typed reports. It leaves long
multilingual text, actual final request capture, stalled consumers,
compaction, notification loss and export restrictions open.

## Requested effort and serialization

The [adapter replay](evidence/wire.jsonl) used the built
[native adapter](../../../../../packages/llm/src/adapters/openai.ts) with
a memory-only fetch replacement, synthetic authentication argument and
fixed successful response. Serialized controls for the Flash model were
absent on default, disabled thinking for off, low for low, high for both
medium and high, max for max, then absent again on reset. All seven
requests carried 8,192 as the output bound. The first scaffolding attempt
supplied a string where message parts were required and failed before
transport. Only the corrected part-array fixture contributes here.
This is direct non-streaming serialization. It cannot establish the actual
live provider setting or override the interactive picker's refusal of medium.

## G21–G22 · Choosing a follow-up under incomplete evidence

[Selection results](evidence/selection.jsonl) came from the built
[selector](../../../../../packages/core/src/engine/review-selection.ts).
For three sections of three entries the independent calculation ranked
the first difference of each section ahead of the remaining differences,
then used inventory order, with three places in total. For incomplete
sections it enumerated every possible completion and intersected the
selected sets. This tests the [phase requirement](../../phase-2.7-agent-workflow-coordination.md#selection-with-missing-inputs).

| Check | Result |
|---|---:|
| Complete / incomplete input patterns | 512 / 19,171 |
| Completed alternatives for the incomplete inputs | 261,632 |
| Treating missing as equal would select an unsafe item in a complete section | 3,378 patterns |
| A safe extra selection exists beyond the conservative policy | 264 patterns |
| Forward and reverse arrival results matching the required conservative policy, including pending IDs | 39,366 / 39,366 |

For `110 / 1?? / 00?` only member 1 was eligible in the completed
section. For `000 / 00? / 011`, both 8 and 9 survive every completion,
yet only 8 was eligible under the spare-capacity rule. Neither had a
premature reassignment.

Twelve additional inventories crossed 2, 10 and 20 sections of eight
comparisons with all equal, one difference per section, concentrated
differences and an extra difference at member 8. At 20 sections with
21 differences, member 8 remained visibly uncovered. Withdrawing the
first chosen member invalidated the old target in all nine nonempty
cases. A fresh revision restored the selected names. No old target
revived and no earlier revision replayed. Only supplied statuses entered
the selector. This leaves actual collection, acceptance of partial work,
time to expiry, additional starts and paid release unverified.

## Replaying a small control

Use a fresh project and profile. Copy the [warehouse graph](fixtures/warehouse.relavium.yaml)
and [examples](fixtures/warehouse.relavium.cases.json) as siblings in the
project's `.relavium/workflows/` directory. The YAML uses JSON flow style.
The companion must keep its exact bytes, including one final line feed.
Ordinary launch ignores the companion. The CLI rehearsal reads it only
when examples and rehearsal are enabled and a person selects it.

```sh
relavium run .relavium/workflows/warehouse.relavium.yaml --json \
  --input al=14 --input ar=14 --input bl=32 --input br=23 --input cl=0 --input cr=0
```

Expect the six original labels and values and directions `[0,1,0]`.
Changing only `bl` to 22 gives `[0,-1,0]`. Removing it gives exit 2.
For the B fault replace only the `inputs.bl` value expression in the
`bl` projection with `inputs.br`, retaining the label. A direct projection
review must refuse this change. The ordinary graph instead reports a
false equality on the baseline. Restore the projection first.

For W14 the [portable approval graph](fixtures/festival.relavium.yaml)
and [twelve examples](fixtures/festival.relavium.cases.json) are the
tested rehearsal shape. The ordinary process races used two explicit
condition branches. The terminal output is harmless text. Only two
approvals return YES. Use distinct runs for change and restoration.
