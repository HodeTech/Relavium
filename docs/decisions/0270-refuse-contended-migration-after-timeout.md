# ADR-0270: Refuse a contended migration after the lock timeout

- **Status**: Accepted
- **Date**: 2026-12-23
- **Amends**: [ADR-0073](0073-history-db-migration-lock.md) (lock acquisition timeout)
- **Related**: [database concurrency](../reference/shared-core/database-schema.md#concurrency--transaction-behavior), [architectural principles](../standards/architectural-principles.md)

## Context

The Node host serializes history upgrades using a separate SQLite connection.
The wait can expire while another process still owns that lock. The original
fallback then lets the waiter run the same migration concurrently. Retrying
a failed migration once cannot guarantee that the holder has finished.

## Decision

If SQLite reports contention while opening the auxiliary database, stop.
If lock acquisition is still busy after the existing bounded wait, stop. Never invoke its migration callback while the
lock is busy. Keep native cleanup and preserve the original failure.
The operator can retry after the active migration finishes.

Waiting without a deadline could leave startup hanging. Extending the
timeout would only shift the race. Removing the independent fallback for
a filesystem that cannot create the auxiliary database would change
availability on a different failure path. That fallback and the in-memory
path retain their existing behavior.

## Consequences

### Positive

- A slow upgrade keeps exclusive migration authority across the wait limit.
- A second process can open normally once the holder releases the lock.

### Negative

- A slow upgrade can now require a retry. Keep contention distinguishable
  from corruption so callers can explain how to recover.
- The separate filesystem fallback still relies on reconciliation. Exercise
  it independently of contention in the migration tests.
