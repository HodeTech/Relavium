# Phase 2.7 dependency matrix

> Review checkpoint · 2026-12-30 · [Workspace](README.md) · [Phase dependencies](../phase-2.7-agent-workflow-coordination.md#dependencies-and-phase-ownership) · [Delivery order](../phase-2.7-agent-workflow-coordination.md#delivery-order)

Add one row per dependency discovered by the implementing agent. Name
the consumer and the exact operation affected. Distinguish a prerequisite
for integration or rollout from a constraint on isolated work.

## Dependency template

| Dependent work | Prerequisite and owner | Required before | Evidence and status | Work still possible |
|---|---|---|---|---|
| [Package link] | [Capability, decision or prior work link] | [Specific operation and reason] | [Proof needed, inspected revision and current finding] | [Independent scope and limits] |

## Coordination template

### [Work that shares a dependency or file]

- **Participants** — [Package links and owners]
- **Shared surface** — [Contract, data, files or resources that could conflict]
- **Parallel work** — [What is independent and how conflicting edits are avoided]
- **Integration** — [Who combines the changes, required order and joint regression check]
- **Unresolved dependency** — [Blocker or cycle, resolution owner and evidence that clears it]
- **Last checked** — [Date, revision and link to updated assessment]

## Integration order · 2026-12-30

[Readiness](implementation-readiness.md) applies to all rows. Codex owns
integration on the same branch. Multiple reviewers inspect fixed revisions.
Changes to a shared owner land in dependency order.

| Consumer | Required evidence before the operation | Independent work while open |
|---|---|---|
| [A](../phase-2.7-agent-workflow-coordination.md#p27-a) | Existing isolated CLI and core test infrastructure. Available at `b58297aca` | No permission or production change |
| B–D | A controls, [delegation](../../../reference/contracts/delegation-io.md), approved source and guidance decisions before exposing new data | Test proposal, limits, projections and local comparison without group dispatch |
| E–H | [Wave 6](../../current.md#wave-6--hands-voice-and-lineage) child ownership and [Wave 7](../../current.md#wave-7--orchestration-and-the-gate) joint D52 identity, N remainder, row 14 → P → row 13 with generation review → O sibling outcomes before integrating even catalog groups | Pure state transitions, capacity forecasts, loss and selection controls. No second scheduler for ordinary workflows |
| I–K | Both six-position repair outcomes, qualified 20, current authorized delivery, shared ledger and reviewed storage before recovery | Simulate late results, selection drift and withdrawal. No reuse of an expired permission |
| L–N | Both hosts, lifecycle and partial results, [producer admission](../mvp-6/authoring-from-chat-follow-up.md), P before nested graphs and [isolation](../command-isolation.md) before a command | Rehearse existing fixed graphs and synthetic coding cases. D57 still excludes dynamic invocation |
| O | Reviewed integrated candidate, clean and upgraded package, matched model profiles and user study before promotion | Report each available cell. Keep D106, Windows and release decisions separate |

The CLI owns consent, storage adapters and display. Core owns pure checks.
Run the same accepted and refused cases across both when these meet.
Revisit this matrix on every change to the [predecessors](../phase-2.7-agent-workflow-coordination.md#dependencies-and-phase-ownership).

### E–H · Prerequisite reconciliation

The [child work record](implementation-log.md#2026-12-30--eh--operator-control-and-retained-observations)
and [authored calls](implementation-log.md#eh--authored-workflow-calls)
cover direct ownership, retained results, the D52 decision and P.
The [attended text pilot](qualification-results.md#eh--attended-text-pilot)
covers the dedicated generation sitting and its tested profile.
The [sibling contract](../../../decisions/0284-review-generated-work-and-join-independent-children.md#waiting-for-siblings)
keeps the immediate parent and model consumption rules. Use those
owners in the comparison pilot. No new peer grant, model tool or
dynamic workflow invocation follows from these prerequisites.

### I–K · Existing generation and concurrency controls

The prerequisite review on 2026-12-30 traced
[2.6.O](../phase-2.6-conversational-authoring.md#26o--on-the-fly-generation--parallel-orchestration-highest-risk)
to the [MVP-12 record](../mvp-12/implementation-log.md)
for `a6a79a5dc..8345eaaaa`, through `e512a0c81` and
`e512a0c81..62a559e14`. The [Q20–29 trials](../mvp-12/results.md)
cover adaptive ownership and recipient controls.
Preserve that profile's 16 tasks, four concurrent jobs and
128 requests. Keep broader generated execution and inline YAML
outside its clearance. The [attended comparison trials](qualification-results.md#eh--attended-group-and-one-root-use)
establish both six-row outcomes and controlled twenty-row trials.
The [local 100-position repair](qualification-results.md#h--selective-repair-and-review-quality)
does not qualify an operator pilot. Require the reviewed selective
repair at 100 before widening that pilot. A controlled release
needs a fixed host-defined procedure, the actual five-member tool
grant, independent receipts, a shared physical window and two
separately priced requests per assignment. Keep the prior one-call
ticket, empty tool grant and limits intact.
