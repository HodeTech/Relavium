# ADR-0288: Allocate independent rechecks across a pinned release

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [ADR-0241](0241-coordinate-dynamic-workflows-in-the-root-chat.md), [ADR-0278](0278-admit-finite-read-only-review-plans.md), [ADR-0281](0281-reserve-read-only-work-through-verification.md), [ADR-0286](0286-review-supplied-comparisons-in-the-foreground-chat.md), [Local operation](../product-constraints.md#local-first-in-phase-1)

## Context

A [release
review](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#a-release-review-that-must-work-end-to-end)
needs an independent reader for every difference. Its owner knows the
ordered input set and a maximum number of readers before knowing which
rows differ. A late correction can displace work even in another section.
Waiting for a model on every selection would prevent local progress.
Treating an allocation as proof of a completed review would hide work that
still needs a reader.

## Decision

Use a separate foreground release profile under a single originating chat.
Keep the existing adaptive workflow, direct workers and attended
comparison profiles unchanged. Use the existing finite dimensions and the
[delegation
contract](../reference/contracts/delegation-io.md#release-selection). The
root may propose a bounded release and the operator can ask the root host
to construct it deterministically. The host validates the full inventory
and commits the exact displayed terms. Require separate availability,
consent and qualification by size, provider and host. A test host may
substitute a controlled transport. It must preserve the real grant
boundaries and distinguish scripted evidence.

Bind a conditional assignment to its complete candidate set, purpose,
original sources, eligible fresh readers, versions, priority, tie rule,
maximum exposure and expiry before launch. A conditional allowance
reserves capacity. It grants no right to replace an assignment or change
the plan. Only a verified current difference can select a target. Give a
complete section first use of its reservation. Allocate spare capacity
only after every section has settled. Use inventory order throughout.
Require a new independent reading of the original inputs for each selected
difference. Keep the target and basis of a recheck visible to the
operator. Before accepting the group disclose the bounded independent
allowance. When more differences need review, hold a complete close for a
new decision. Require explicit acceptance of the exact omissions, current
revision and audience for a partial close. A recheck selected for a known
difference cannot count as blind.

Recompute the full allocation on a verified correction. Require
independent evidence for a corrected interpretation of the same originals.
A second claim cannot revise the observed integers. Preserve the reviewed
versions. Admit a changed original as a new source before comparison with
the earlier result. Retire obsolete pending claims. Dispatched checks
still consume their starts and budget. An unchanged and still eligible
completed check can support its actual target. Show its identity even
after displacement. Never use it for the incoming priority. A pending
position that now has priority can still need additional approval. Reject
a combined repair before any part starts unless the whole remaining
obligation and close fit. If the additional allowance is denied, preserve
the current gaps and allow inspection and deliberate partial acceptance.
Preserve the narrow preauthorized missing-input rule and all uncertainty
fences in ADR-0278. For this separate release profile permit the root to
propose a fresh assignment for a known terminal gap and its residual
obligations. Require an explicit new operator decision on the total before
either start. Preserve the original occurrence, settled work, cost, clock
and current grants. Only pending work can be rearranged. A revised attempt
limit cannot authorize more simultaneous positions or replace an in-flight
request.

Allow the root alone to propose changing pending assignments. Require a
fresh host decision against the current inventory and revision, with the
change and its consequences displayed before operator approval. Preserve
the original obligations and independence even after a split or merge.
Charge every sample, revision and failed attempt against the same owner.
Existing suitable roles take priority. Reject a new role without an
explicit need and a validated read-only method. Preserve freshness
requirements. Continuation remains a separate operation. An expired,
withdrawn or stopped plan cannot be revised back to life.

We considered an unrestricted pool of interchangeable retries. It would
spend a scarce independent check on the earliest completed section.
Chaining smaller adaptive workflows would lose the single reviewed
envelope. Replacing a running assignment in place would make its eventual
charge and answer ambiguous.

## Consequences

### Positive

The operator can see which mismatch consumed each start, why another one
is waiting and whether a higher allowance would suffice. A silent root
leaves unrelated work and admitted selections free to progress.

### Negative

A slow section can keep spare capacity unused. Show the missing input,
remaining time and affected selections. Under tight limits a corrected
plan may require a new decision even when the selected count is stable.
Preserve a local partial result and never activate a new recipient to
avoid a wait.
