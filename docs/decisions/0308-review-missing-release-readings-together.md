# ADR-0308: Review missing release readings together

- **Status**: Accepted
- **Date**: 2027-01-01
- **Related**: [ADR-0288](0288-allocate-independent-rechecks-across-a-pinned-release.md), [ADR-0305](0305-read-a-pinned-set-through-one-local-view.md), [ADR-0307](0307-budget-extra-reader-time-at-claim.md)

## Context

The foreground release could propose a single fresh assignment.
Two independently missing readings prevented either from being
reviewed. A [disputed verdict alongside an omission](../roadmap/phases/phase-2.7/uat-2/reader-time-and-triage.md#interrupted-and-missing-reads-at-200)
is a separate case. A failed verification is not evidence of a
missing input. The operator needs to see the distinction.

## Decision

Allow one explicit root decision on a bounded set of known missing
occurrences in the [release profile](../reference/contracts/delegation-io.md#release-selection).
Review the complete list together. Preserve the initial ceiling,
active grants, cost and every earlier attempt. The same atomic
admission must cover all replacements, blocked dependants, rechecks
and close within the existing hard limits.

The decision expires on a change to the reviewed terms. Each new
attempt has its own lease. A stopped section cannot transfer an
entitlement. Refuse another round, uncertain charges, invalid returns
and any disputed member. Keep the six-position contingency separate.

Approving gaps one by one could spend a partial budget before finding
that a later obligation cannot fit. Reusing a model's unverified verdict
would defeat independent review. Raising the persistent attempt limit
would change the storage contract and earlier admission guarantees.

## Consequences

### Positive

The operator can see the full price of recovering multiple omissions
before releasing any work. Independent rechecks remain visible.

### Negative

A full inventory may have insufficient headroom. A dispute can also
prevent repair. Explain the specific reason and retain inspection
and eligible partial results without purchasing another call.
