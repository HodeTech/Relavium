# ADR-0307: Budget extra reader time at claim

- **Status**: Accepted
- **Date**: 2027-01-01
- **Related**: [ADR-0288](0288-allocate-independent-rechecks-across-a-pinned-release.md), [ADR-0305](0305-read-a-pinned-set-through-one-local-view.md), [Local execution](../product-constraints.md#local-first-in-phase-1)

## Context

[Both live trials at 200](../roadmap/phases/phase-2.7/uat-2/recovery-and-dispatch.md#decision-on-large-groups)
reached an individual reader limit with over four minutes left on
the group clock. Assigning a long fixed timeout to every future
wave would reject the entire plan at admission. Cancelling an
in-flight response can leave an unresolved charge.

## Decision

Allow the qualifying host to offer a base time and a higher ceiling
in its [foreground review](../reference/contracts/delegation-io.md#release-selection).
Show both before approval. Pin both throughout the operation. Existing
fixed offers stay fixed. Never grant additional time after a claim.

Before a claim reserve the full base schedule for every obligation,
including occupied positions, the serial dependencies and close.
Allow a reader a bounded part of the spare time only. Preserve all
outstanding time commitments on every subsequent admission and resume.
An operator hold can suspend a waiting reader. The group deadline
always advances. Keep the existing per-reader hard upper bound.

Extending the group deadline would alter the user's wait. Retrying
a stalled request could duplicate cost. Reducing independent reads
would change the required evidence. None of those changes is needed
to allocate time already available to the operation.

## Consequences

### Positive

A slow response can finish when the reviewed group has enough time.
The same plan, request count, spending limits, independent checks
and stop rules apply.

### Negative

Readers can receive different limits. Show the range and the allocation
rule at review. Keep fixed offers available. Qualify each new host,
size and route independently. A response can still overrun its assigned
time. Keep the original failure and any uncertainty visible.
