# ADR-0281: Reserve read-only work through verification

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [ADR-0278](0278-admit-finite-read-only-review-plans.md), [ADR-0203](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [ADR-0214](0214-delegated-attempts-use-the-root-chat-ledger.md), [ADR-0222](0222-inspect-delegated-work-and-recover-without-replay.md), [ADR-0245](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md)

## Context

A worker can finish while its parent is busy. A free model connection does
not imply room for another resident, authority to use the answer or enough
money to finish. A queue ordered by arrival alone lets a single section
delay unrelated work. A missing observation can be mistaken for a negative
result.

## Decision

Use one finite pool per admitted operation under the root tree. Reserve
every mandatory launch, allowed repair, question, return, independent check
and close together. Include unrelated root commitments. Reserve finite
totals at admission and occupied stages at claim. Recheck root spend on
every direct child launch from the root. Decline at or above 90% of an
active monetary ceiling. Keep token limits on the existing user turn and
worker follow-up boundaries. Recheck the full price before each physical
send. A spending hold blocks new paid or unpriced starts under its owner,
including retries, fallback, compaction and closing. It permits local
inspection, capture and settlement of prior work. Resume only after
rechecking the entire envelope and its deadlines. Fail admission when the
remaining authority cannot cover the last use. Apply existing live limits
and direct-launch headroom in addition to the actual egress cost checks. A
reservation grants no permission and creates no usage. Keep the shared
ledger as the sole money owner. A physical retry has its own receipt and
consumes another request. Never retry an unknown effect.

A descriptor occupies no session or route. Claim one ready position at a
time under the current revision. Record ownership before calling the host.
Rotate eligible sections with equal weight. Keep the cursor, service credit
and oldest ready time across bounded drains. Within one rotation, serve each
continuously eligible equal-cost branch once before repeating. Keep
admission order at equal priority within a branch. Maintain remaining
dependencies, reverse edges and ready age. Skip a blocked route without
changing its destination. Keep fixed concurrency until a measured
alternative improves completion without harming fairness. A verified shared
provider pool in one process shares a request window and cooldown. Treat an
unverified pool separately. For ambiguous pressure on a known pool, hold
through review or expiry. A shorter hint cannot release a verified cooldown.
At the verified reset allow one probe across all chats sharing that pool. No
cross-process rate or fairness guarantee is made.

Count stopped and waiting residents through acknowledged release. A question
retains its resident and capture, releases request capacity after teardown
and follows the existing parent relay. Do not suspend the child or create a
direct answer path. While independent work is available, reserve a feasible
resident, capture and route for an assignment that cannot ask or delegate.
Expose a wait with its cause and expiry where progress cannot be promised.
Require both live depth and a return through every ancestor before admitting
a resident lead.

Keep delivery separate from settlement. A host receipt names the operation,
generation, position, occurrence, assignment revision, attempt, source and
content versions, report revision, contributor, required consumer, allowed
use and expiry. Commit capture, index and handoff once before releasing
capacity. Reconcile pending receipts with a monotonic cursor even without
notifications. In the isolated profile give the host one second between
reconciliation attempts, cover all pages within the declared window and
report missed deadlines. Bind each acknowledgement to the exact current use.
A local inspection can meet an explicit local-only promise. It cannot count
as model use. Require fresh eligibility after compaction. Bind partial
acceptance to the exact visible omissions, audience and revision. A whole
assignment requires a single attempt unless the operator reviewed
incremental reuse of matching observations. Retain bounded observations
under their original reader. Use the existing origin restrictions on every
read, transfer, reduction and final projection. No transport acknowledgement
proves use. A promised model read requires the complete authorized input in
its actual request. A receipt for a skipped, stale, incomplete or
contradictory claim cannot prove success. Recompute the required set
independently at close. Commit once against the current revision after
verifying the frozen versions. Record gaps and disputes separately. With an
ineligible synthesis, present only the authorized local result.

Only the unchanged, separately approved contingency in ADR-0278 can replace
one missing observation in the named replacement position. Require a
separate start and valid grant. Activate it once after unrelated initial
work settles. Exclude positions blocked solely by the missing observation
from that barrier. Recheck blocked dependants after repair. Keep the gap and
dependency visible if permission is absent or expires. Require current
start, read, delivery and close reservations. Late callbacks may settle
prior usage only. Stop and withdrawal take priority over all pending work.
Reopening and inspection never dispatch.

Apply this contract first to isolated fixtures. Keep production group
activation gated by the [predecessor
sequence](../roadmap/phases/phase-2.7/dependency-matrix.md). No new tool,
persistent grant, peer transfer or workflow action follows from this
decision.

## Consequences

### Positive

An unavailable root need not block eligible local checks. Related work
shares a bound and one accounting history. Repeated notifications cannot
multiply launches or coverage.

### Negative

Conservative reservations can decline work that might have fit. A waiting
question still consumes capacity. Independent reads and the closing scan
cost more than accepting reported totals.
