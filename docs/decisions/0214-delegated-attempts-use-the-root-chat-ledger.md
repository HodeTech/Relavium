# ADR-0214: Delegated attempts use the root chat ledger

- **Status**: Accepted
- **Date**: 2026-12-12
- **Related**: [ADR-0200](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md) and [ADR-0202](0202-delegation-limits-and-budgets-are-operator-controls.md) (amends worker cost attribution and admission only), [ADR-0211](0211-send-once-and-recover-by-operation-outcome.md)

## Context

An independent worker has no durable session row. Using its transient identity to reserve
a priced request can therefore fail before dispatch. A synthetic receipt lets the request
run but leaves a charge outside the parent's saved total. Concurrent workers can also
pass a launch check before any of them reports its first charge.

## Decision

Each delegated attempt obtains its durable usage receipt from the root chat before
dispatch. The worker retains its own model, turn, cancellation and price review.
The root owns the USD reservation and the matching charge. Pre-egress admission
applies the chat's policy and the optional worker cap, including on retries and nested
work. A worker cannot increase its own limit by drawing on a larger parent budget.
The [delegation contract](../reference/contracts/delegation-io.md) defines the limits.

We considered creating a durable session per worker. That would change history and
recovery semantics for transient workers. Relying on a worker's local governor alone
would leave the root unable to account for simultaneous calls or recover outstanding
charges after a restart. A single durable owner keeps those checks on the existing
session and route ledgers.

## Consequences

### Positive

- The cost breakdown, live session and resumed chat share the same paid attempts.
- An uncertain route receipt continues to reserve its amount until reconciliation.

### Negative

- Workers depend on the root writer's availability. A missing or failed writer stops
  new paid work and keeps the saved conversation available for inspection.
- Per-worker totals are also visible in activity. They explain parts of the chat
  total, so readers must avoid adding them to that total again.
