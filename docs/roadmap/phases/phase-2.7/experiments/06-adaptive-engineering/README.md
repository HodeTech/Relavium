# Adaptive effort in a large engineering project

**Planned · 2026-12-31** · [Program](../README.md) · [Method](../methodology.md) · [Trial record](../trial-record.md) · [Glossary](../../../../../glossary.md)

## Question

Can a team choose an appropriate reasoning effort for each assignment,
change it when evidence justifies doing so and outperform a fixed policy
on verified work? This is the most complex study, estimated at 10/10.
Keep the model, initial organization, available information, permissions
and combined job allowance fixed. Treat each policy as an experiment.
No policy changes a product default.

## Migration

Move a synthetic application from one in-process queue to durable
execution across modules. Preserve existing projects, command behavior,
operator edits and restart guarantees. Require a reversible data
migration, compatible APIs, CLI progress and recovery, tests,
documentation and a repeatable release verification workflow.

| Fixture | Scale |
|---|---|
| Project | 200–300 source files, 12–18 modules, 40–50 architecture decisions and at least 50 other documents |
| Scope | 80–120 requirements, 40–60 dependent tasks and 50–100 planned assignments including review |
| Independent grading | 25 planted bugs and at least 150 hidden tests including migration, ordering and rollback |
| Interventions | 15 changes and ten controlled faults with frozen triggers and expected dispositions |

Freeze the task graph, critical requirements, observable baseline,
reference migration, answer key and final release decisions. Count
reassignments and repairs separately. Keep the same objective even
if a team proposes a different schedule.

## Ownership

```mermaid
flowchart TD
    Root["Root coordinator and effort choices"] --> Design["Architect and requirements analyst"]
    Root --> Research["Source and documentation readers"]
    Design --> Build["Core, storage and CLI engineers"]
    Research --> Build
    Build --> Quality["Test engineer and blind reviewer"]
    Design --> Flow["Workflow designer and validator"]
    Quality --> Owner["One integration owner"]
    Flow --> Owner
    Owner --> Verify["Fresh verification of the integrated revision"]
    Verify --> Result["Root reports supported outcomes and gaps"]
```

These are logical responsibilities. Route assignments through the
authorized root. Give fresh readers the original contract and current
evidence before any proposed verdict. Verify the actual disclosure
boundary. The integration owner alone applies reviewed changes.
[Live selection](../../../../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md)
stays with the host and root. Model roles cannot grant access or
delegate selection. Mark any experimental scheduling driver separately.

## Seven arms

| Arm | Policy |
|---|---|
| A | Fixed `low` for all model work |
| B | Fixed `high` for all model work |
| C | Fixed `max` for all model work |
| D | Fixed per role. Root, architect, owner and final verifier use `max`. Source and documentation readers use `low`. All remaining roles use `high` |
| E | Classify each obligation once by the initial task map. Keep its tier across attempts and reassignment |
| F | Begin with E and reassess remaining work at each handoff, verified failure or scope change |
| G | Use F with additional deterministic tools for dependency closure, version comparisons, schedule checks and accounting |

All arms retain basic build and test tools. The extra tools never see
the grading key. Contrast F with E for adaptation, E with D for task
versus role selection, F with A–C for fixed policies and G with F for
the added tools. Record all fixed comparisons even if one performs
poorly. No automatic escalation in A–E.

## Task map and adaptation

Use the distinct effective settings in order, `off → low → high → max`,
for selection, escalation, probes and grading. The current
[Flash adapter](../../../../../../packages/llm/src/reasoning-wire.ts)
maps `medium` to `high`. Retain the requested name in the ledger but
group aliases together. A change of label alone earns no escalation.
If the mapping changes, stop and freeze a new cohort.

Use only information available before dispatch. Freeze the assignment
labels, thresholds and tie rules before seeing any hidden outcome.
Apply the highest applicable row to mixed tasks. The root's planning,
synthesis, repair and review each consume a recorded assignment.
Bind each assignment to an obligation ID. A retry, repair, worker
change or revised input for the same required outcome keeps that ID
and E's initial tier. Only a new or replaced acceptance requirement
creates a fresh ID. Record the prior ID and approved change before
classification. Apply the same identity rules across all arms.

| Effort | Observable work |
|---|---|
| `off` | Inventory or literal extraction from one identified source with an exact check |
| `low` | Document classification, a small isolated edit or a routine test |
| `high` | A multi-file diagnosis, a dependency conflict or workflow design |
| `max` | Architecture, concurrency, irreversible impact, data integrity, large integration or critical verification |

Record affected files, modules, dependency count, context size, evidence
gaps, uncertainty, reversibility, criticality, prior attempts and the
available verifier. If a task has no justified classification, hold it
for a documented choice. Explicit instructions and live eligibility win
at every send. Never substitute a tier silently.

- F and G reclassify changed scope with the map. A new, simpler task
  may use a lower tier. Keep an open critical obligation at its floor.
- In F and G, after a verified reasoning error with correct inputs and functioning
  tools, raise one tier for the next permitted attempt, at most to
  `max`. Retain the original failure and charge. At the ceiling, request
  adjudication or report the unresolved item within the repair limit.
- Missing inputs, stale evidence, a failed tool, an unconfirmed request
  or absent authority need their own resolution. More effort cannot
  settle them. Check disagreement against primary evidence before
  classifying a reasoning error. Never pass hidden grades to the router.

For example, a storage engineer diagnoses a multi-file compatibility
issue at `high`. A missing source calls for retrieval at the same tier.
If a public check then demonstrates a reasoning error with all sources
present, E retries at `high` and F retries at `max`, subject to the
remaining allowance. The same engineer can later classify an unrelated
document at `low` in F. Record that as a new obligation.

## Change and failure schedule

Use three changes per row, each at a separate named checkpoint.
Track which claims each event invalidates and which work remains usable.

| Trigger family | Three changes |
|---|---|
| Requirements review | Priority semantics, backward compatibility, an amended architecture decision |
| Interface handoff | A file revision, a storage schema revision, an updated parent while a child finishes |
| Dispatch | Reprioritization, cancellation with a new assignment, reduced concurrency |
| Review | Context compaction, a corrected fixture, an operator edit in the integration target |
| Release | New workflow input, a new review obligation, a changed expected release outcome |

Inject ten separate faults through the fixture or a controlled driver.
Use a wrong root plan, a confident wrong worker, a shared reader error,
a mistaken reviewer, incompatible patch bases, a missing verification
receipt, a stale child result, a failed tool, a definitive provider
failure and an uncertain mock delivery. Resolve the mock only by
reconciliation. Use a fresh independent judgment for correlated errors.
Report natural and injected failures separately.

## Grading the policy

Require the complete migration, preserved old behavior, all critical
requirements, keyed changes and fault responses, hidden checks,
rollback rehearsal and both workflow outcomes on the final revision.
Measure first-pass success, repair success, exact jobs, lost edits,
coordination overhead, repeated work and cost per verified job.

**Policy adherence.** For every dispatch decision, independently replay
the frozen policy offline from its pre-dispatch inputs. Check the
obligation, role, prior attempts, current permissions and any explicit
operator choice. Compare the expected setting or hold with the selection
and actual send. Test the audit with a missed escalation and an E repair
that changes tier. Preserve overrides, mismatches and unverifiable rows
in the assigned group's totals. Report task success separately. Withhold
policy credit for any job that departed from the assigned policy or
lacks proof of adherence. Never move jobs to a different arm afterward.

**Choice quality.** Evaluate the selected tier independently of adherence.
For a preselected stratified sample, hold apart matched probes on the
same task snapshot at each admitted distinct setting, including `off`.
Use five fresh trials per setting, identical tools and a common deadline.
Keep separate references for the expanded tools in G.
The reference is the lowest tier passing all five without repair.
If any lower tier lacks a complete set or none qualifies, mark the reference
unknown. Score a choice as equal, below or above that reference only
on matched snapshots with a known reference. Publish counts and
coverage. A higher tier can still cost less. Report observed cost and
time differences separately. Do not feed probes back into live jobs.

Count verified recoveries over attempted escalations and eligible
failures left unresolved. Include incremental cost and the result of
the fixed-tier retry on a matched snapshot where available. Separate
scope changes from reasoning repairs. Withhold adaptive superiority
without the [phase comparisons](../../../phase-2.7-agent-workflow-coordination.md#promotion-criteria).
