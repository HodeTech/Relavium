# ADR-0294: Reorder ready sections within a release rotation

- **Status**: Accepted
- **Date**: 2026-12-31
- **Related**: [ADR-0281](0281-reserve-read-only-work-through-verification.md), [ADR-0288](0288-allocate-independent-rechecks-across-a-pinned-release.md), [ADR-0291](0291-bind-job-controls-to-the-displayed-operation.md), [Local operation](../product-constraints.md#local-first-in-phase-1)

## Context

An operator may need the next result from one section first.
[Phase 2.7.L](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#controls-during-work)
requires an explicit choice and continued fair service. In the fixed
release, inventory order also determines which discrepancies get scarce
independent rechecks. A single mutable list would conflate two decisions.

## Decision

We will let the operator reorder pending service in the existing
[foreground release](../reference/contracts/delegation-io.md#release-selection).
Preserve the inventory, allocation rule and current targets on a move.
A later verified correction still requires full selection. Only the
service order in this live operation changes. Keep it in the core book.
A new review starts in its own inventory order. Historical inspection
remains read-only.

Use the existing pause on new starts and let active readers settle.
While that pause holds with zero running readers, offer one committed
move per rotation among ready active sections at or ahead of the cursor.
Require an earlier eligible assignment to overtake. Move the later
section to the cursor. Keep the relative order of the others and carry the resulting
order into subsequent rotations. Each section retains one opportunity
per pass. Reset the move allowance only on a successful claim passing
the end, including a wrap past a blocked tail. A preview or an
unsuccessful scan cannot reset it. A held or blocked
section cannot force a wait. Do not move a replacement.

Bind the preview to the exact job, generation, revision, first affected
assignments, current balance and remaining envelope. Show the change
in order, preserved work, any retirements and the cost and time
differences. Label uncertain timing. Require a fresh confirmation.
Reject stale terms and refresh from current progress. Advance only
the live book revision. Plan generation and root-owned assignments
keep their identities. Applying the change cannot lift any pause,
extend a deadline, spend money, change a recipient, invalidate a finding
or add a start. Recheck again on actual dispatch. Closing the preview
leaves the original order in force.

We considered strict priority on every claim. It lets one busy section
consume the available seats repeatedly. Cancelling work to reorder it
would waste paid attempts and change the repair allowance. An explicit
move between batches avoids both consequences.

## Consequences

### Positive

Both chat hosts can advance an urgent section while preserving the
scope, the remaining exposure and the identity of earlier work.

### Negative

Waiting for active readers takes time. Show the live count and deadline,
and keep stop available. A section already served must wait for the next
rotation. Explain the restriction in Activity and keep the ordinary
resume action independent of the order choice.
