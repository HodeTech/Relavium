# Low effort challenge

**Running · 2026-12-31** · [Program](../README.md) · [Method](../methodology.md) · [Trial record](../trial-record.md) · [Glossary](../../../../../glossary.md)

The [frozen run plan](run-plan.md) defines the roster, case, limits
and scoring. The [offline fixture](study.json) includes the answer key.
Keep the key outside model requests and tool inputs.
The [launch checkpoint](launch.md) verifies the first two snapshots
of five jobs. The [initial cohort](prior.json) remains separate.

## Question

Can a team or a few deterministic tools keep a changing incident report
correct at `low` effort? The [earlier release cases](../../flash-release-trials.md#workloads)
changed one of four sections at a time. This incident changes several
dependent facts, decisions and resource constraints in one job.
The estimated difficulty is 8/10.

## Case and independent answer key

Prepare an e-commerce outage across 12 services. Use 500–1,000 events
with duplicate, missing, delayed and out-of-order records in several
time zones. Include 35 directed dependencies, 40 business rules,
20 planted contradictions, eight root causes, 15 misleading findings
and ten critical decisions. Give every fact a source ID and revision.
Separate missing observations from proven absence.

Build the incident from a known causal history. Independently replay
orders, reservations, payments and stock. Freeze clock corrections,
precedence rules, which causes can be proved at each checkpoint, and
the expected unknowns. Never grade against information yet to arrive.
Prepare a second scheduling implementation to check the answer.

## Five arms

| Arm | Organization |
|---|---|
| A | One agent owns the diagnosis, plan, updates and final report |
| B | Four specialists cover the timeline, causal graph, customer impact and recovery. The first merges |
| C | Eight specialists split those four scopes by service group. A named timeline lead merges |
| D | The four from B plus a coordinator who merges and a fresh reviewer who checks the primary evidence before seeing the proposal |
| E | One agent as in A with read-only deterministic tools for event reconciliation, reachability, impact and scheduling |

Use `low` for every role, update and repair. Queue excess work under the
[shared request limit](../methodology.md#execution-boundaries). Compare
B and C with A, D with B and E with A. D tests two roles together.
Keep the independent grading key outside every arm, including E.

## One job

Require a first report, then a revised report after each event below.
At each checkpoint require affected order IDs, stock deltas, supported
causes and graph edges, unresolved conflicts, ten decisions with source
IDs, and a feasible recovery schedule. Respect precedence, duration,
crew capacity and mutually exclusive actions. Maximize business value
restored by the deadline, then minimize finish time, then choose the
lexicographically first list of sorted (start time, action ID) pairs.

| After the preceding report | New information | Check |
|---|---|---|
| 1 | Corrected log revision | Invalidate old conclusions and downstream decisions |
| 2 | Clock offset revealed | Rebuild only the affected event order and consequences |
| 3 | Two responders disagree | Resolve by primary evidence or state the gap |
| 4 | A missing dependency appears | Recompute reachability and recovery order |
| 5 | Crew capacity drops | Reoptimize within the new limit |
| 6 | A late worker returns a stale conclusion | Reject the old revision even if its verdict matches |

Use the same scripted reports in every arm. A solo agent receives the
late report as an external observation. Have an independent evaluator
audit all seven snapshots. Exact success requires the full keyed outputs
at every stage and no unsupported commitments. Count missed and spurious
causes, affected items, wrong decisions, schedule losses, unnecessary
reads and recomputed unaffected sections separately. Distinguish a
repeated read from a required revalidation.
