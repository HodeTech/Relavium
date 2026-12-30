# Phase 2.7 implementation plan

> In progress · 2026-12-30 · [Workspace](README.md) · [Workstreams](../phase-2.7-agent-workflow-coordination.md#workstreams) · [Milestones](../phase-2.7-agent-workflow-coordination.md#milestones)

The maintainer scheduled the full phase on 2026-12-30. Copy the section below for each package.
Keep observed outcomes in the [implementation log](implementation-log.md).

## Package template

### [Workstream and package title]

- **Prepared by and date** — [Agent, ISO date and checkout revision]
- **Purpose** — [Operator need, current limitation and observable improvement]
- **Scope** — [Included behavior, explicit exclusions and compatibility constraints]
- **Phase coverage** — [Links to the owning workstream, milestone and applicable acceptance checks]
- **Entry conditions** — Link the relevant [readiness assessment](implementation-readiness.md) and [dependency rows](dependency-matrix.md).
- **Sequence** — [Proposed position, rationale, independent work and integration point]
- **Decisions** — Link the applicable [decisions](decision-register.md) and describe any unresolved boundary.

#### Proposed changes

| Package and file | Existing responsibility | Proposed change | Contract or invariant to preserve |
|---|---|---|---|
| [Relative path, mark new files] | [Owner and current behavior] | [Change and rationale] | [Link or constraint] |

#### Verification and review

| Area | What to specify |
|---|---|
| Functional tests | [Test file, fixture, command, expected outcome and a failing control] |
| Integration and regression | [Affected hosts, interactions, failure paths and existing behavior to preserve] |
| Performance | [Baseline, workload, resource limits, metric, threshold and comparison method] |
| Security | [Data, authorization and effect boundaries, required review and refusal cases] |
| Delivery | [Compatibility, activation, rollback and operator documentation] |

#### Completion criteria

- [ ] [Observable outcome and exact evidence that would establish it]
- [ ] [Failure or regression the tests must detect]
- [ ] [Applicable review, performance and quality gates with evidence owner]

Add package-specific criteria. Link to the relevant
[phase exit conditions](../phase-2.7-agent-workflow-coordination.md#exit-gate)
and identify anything that must be verified at a later integration boundary.

## Delivery sequence

Prepared by Codex on 2026-12-30 against `b58297aca`. The
[assessment](implementation-readiness.md), [dependencies](dependency-matrix.md)
and [decisions](decision-register.md) apply to every step. Keep A separate
so the measurements and failure controls precede all runtime changes. Group
the remaining work by [demonstration](../phase-2.7-agent-workflow-coordination.md#milestones).
A step may span commits in several packages. Review their cumulative diff.

| Step | Change and ownership | Evidence required to finish |
|---|---|---|
| 1 · [A](../phase-2.7-agent-workflow-coordination.md#p27-a) · Baseline | Add isolated tests beside core's engine, CLI delegation and chat commands. Keep existing limits in production. | Trace all six supplied inputs through the graph and scripted answer. Detect each bad binding, missing value and reversed rule. Replay both chat hosts and the 100/200 worker trial. Exercise all six critical failures, record ordinary latency, costs and first divergence. |
| 2 · [B](../phase-2.7-agent-workflow-coordination.md#p27-b)–[D](../phase-2.7-agent-workflow-coordination.md#p27-d) · Individual investigator | Bound the proposal in shared and core. Use CLI mandate, configuration, instruction and skill owners. Separate the ADR-0202 compatibility correction from new group behavior. | Test EN/TR prohibitions, scope, absent and explicit limits, read authority, stale sources, actual tools, private facts and compaction. Repeat the six-value and rule checks. No group launches in M2.7-1. |
| 3 · [E](../phase-2.7-agent-workflow-coordination.md#p27-e)–[H](../phase-2.7-agent-workflow-coordination.md#p27-h) · First group | Core queue and verification, CLI host, LLM transport and DB usage owners. Bring prerequisites through their existing owners before wiring production. Include inspection, hold and stop now. | Six on two with a silent root, five supported in six starts or six in seven. Exercise question pressure, expiry, duplicate callbacks, independent selection, launch and close cost. Qualify 20 before widening. |
| 4 · [I](../phase-2.7-agent-workflow-coordination.md#p27-i)–[K](../phase-2.7-agent-workflow-coordination.md#p27-k) · Changes and recovery | Extend core dependency checks, CLI recipient policy and DB recovery. Preserve historical usage and independent review. | Exhaust incomplete selections. Change a premise for two readers, keep a blind reviewer isolated, reopen twice without dispatch, expire and delete. Review 100 before 200. |
| 5 · [L](../phase-2.7-agent-workflow-coordination.md#p27-l)–[N](../phase-2.7-agent-workflow-coordination.md#p27-n) · Finish and repeat | Integrate Home and standalone views, authoring, run comparison and one authorized coding owner. Keep existing launch and write review paths. | Test keyboard and inline controls at 80×24, resize, stale actions, every M1–M6 stage, approvals in both orders and ten coding scenarios. Require an exact candidate after a user edit. |
| 6 · [O](../phase-2.7-agent-workflow-coordination.md#p27-o) · Qualification | Compare clean and upgraded packaged CLI, record limits, update contracts and both manuals. Rehearse disable and rollback. | Reconcile every [matrix](../phase-2.7-agent-workflow-coordination.md#qualification-matrix) cell. Verify 201 attempts, 1,000 current observations, level 2 recovery, real models, human trials, local and required CI separately. |

### Review and verification

- [ ] For each step, run the [standards checks](../../../standards/code-review.md)
  and [tests](../../../standards/testing.md), commit on `development`, then run two
  independent rounds with fresh reviewers in the second. Verify each finding,
  add a regression control and commit corrections before the next round.
- [ ] Apply D64 to sensitive changes. Require a clean cumulative round and
  a separate [security review](../../../standards/security-review.md).
  Record exact revisions and remaining gates in the [log](implementation-log.md).
- [ ] Compare against the [declared protocol](qualification-results.md).
  Revert exposure on failed eligibility, preserve authorized inspection and
  reconcile usage. Check the [exit gate](../phase-2.7-agent-workflow-coordination.md#exit-gate)
  before requesting phase acceptance or opening the integrated PR.
