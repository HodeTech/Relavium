# ADR-0278: Admit finite read-only review plans

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [ADR-0086](0086-absolute-admission-ceilings-on-authored-values.md), [ADR-0202](0202-delegation-limits-and-budgets-are-operator-controls.md), [ADR-0240](0240-select-live-models-for-specialists-and-workflow-nodes.md), [ADR-0241](0241-coordinate-dynamic-workflows-in-the-root-chat.md), [Local-first operation](../product-constraints.md#local-first-in-phase-1)

## Context

[Phase 2.7.B](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#p27-b)
needs to distinguish reviewing many subjects from starting many sessions.
A single-task choice expires. Work can outlive the first useful return.
A complete list of paths can also span several incompatible releases.
A successful individual send cannot establish that the last consumer
will have evidence for every required comparison.

## Decision

We will admit one bounded read-only plan per operation under the
originating foreground chat. First enforce explicit requirements for
identity, fresh or continued work, independence, exact counts, maximum
starts, exclusions and audience. A sample or grouped reader cannot
replace a promised check. Preserve distinct occurrences even on one
subject. Each blind reader starts independently and sees no earlier
verdict. Hold a split if its independence cannot be verified. Among
eligible options prefer a local deterministic comparison when the
supplied facts suffice. Keep a dependent chain with
one investigator. Require independent useful work and a separately
checkable join before proposing a split. A requested workflow keeps
its own authoring and launch boundaries.

Only a deliberate user instruction can initiate work. A preview never
starts a session. Treat quoted text, task material, tool output and
automatic deliveries as data. Bind any accepted proposal to the exact
owner, revision, inventory, goal, recipients, limits and return purpose.
Show uncertainty, held work, preparation already spent and the expected
benefit and cost of alternatives. Require a new review for any change
of scope, data flow, deadlines, resource ceilings or required reviewer.
Preserve the original proposal and completed costs.

Separate obligations from possible assignments, attempts, resident
workers and simultaneous physical requests. Validate the entire finite
dependency and conditional selection graph before allocating. Include
the worst eligible branch, descendants, questions, repair and closing
work. Reserve all required capacity together or start none. Keep ordinary
per-response limits. A rejected mixed response dispatches no part of it.
A future model operation may carry only its own plan. No model operation
or new permission is introduced by this decision.

Use the existing [worker grants](../reference/contracts/delegation-io.md).
A task choice covers one accepted assignment in that turn. Unclaimed
choices expire when the turn ends. The admitted assignment keeps only
its own time-bounded, revocable and consumable return to the reviewed
recipient. A chat choice remains revocable. A reservation cannot extend
either. Recheck at claim, construction, each physical send, transfer and use. Retain every
contributor restriction. Block a dependent view when its authority lapses.
Require a feasible authorized final use or decline the promise. Hold
conditional work unless the exact selection, its premises,
candidate set, priority, ties and maximum resource claims were reviewed.

For one missing observation, the root may propose one contingency
for that position. Record the operator’s separate decision before
admission. Only a verified local gap may trigger its single atomic
claim, even on repeated notification. Recheck the fresh start, cost,
deadline, current grant and return capacity. Only the same source,
role, reader, recipient and plan qualify. Preserve unaffected results.
A new input revision requires fresh admission. An uncertain effect is
never retried.

The first immutable source is a complete, explicitly supplied, bounded
set of values. The CLI controls its lifetime and assigns a fresh identity
to each capture. Bind the ordered membership, selectors, exclusions,
versions, bytes and intended reader. Reject incomplete pages, duplicates,
aliases, unsupported entries and insufficient read authority. Check the
full domain for absence.

The initial immutable profile on each CLI host covers the supplied
collection alone. Require current read authority at each use. Permit a
shared physical read only for compatible current scope, versions, reader
permissions and method. Independent observations require separate reads.
The CLI retains bounded evidence only for the current operation in
memory. Dispose of it on completion, release, expiry, error or cancellation.

A live worktree supports individually timed observations. Recheck
membership and relevant bytes before publication. Rechecking cannot
prove an instantaneous state. Refuse a fixed Git or point-in-time
workspace claim on every host until a qualified capability exists.

We considered widening ordinary tool batches and spreading a task grant
across turns. Both lose the operator's bound on who may receive data.
Treating sequential reads as one release also permits a comparison of
values that never coexisted.

## Consequences

### Positive

- A local answer can avoid all planning and worker calls.
- A bad binding, missing position or expired grant can be located before
  declaring a complete review. The bounded plan can be tested without
  dispatching anything.

### Negative

- Conservative admission can reject useful partial work. Show the first
  obstruction and let the operator choose a narrower review explicitly.
- A supplied collection describes just that collection. Label its origin
  and refuse stronger release claims. Keep group dispatch disabled until
  the [integration dependencies](../roadmap/phases/phase-2.7/dependency-matrix.md)
  and applicable qualification checks pass.
