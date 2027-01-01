# ADR-0290: Reopen a local review without resuming work

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [ADR-0050](0050-cli-history-db-at-rest-posture.md), [ADR-0211](0211-send-once-and-recover-by-operation-outcome.md), [ADR-0232](0232-delete-selected-chats-with-a-recoverable-record.md), [ADR-0256](0256-recover-individual-workflow-and-agent-history-items.md), [ADR-0258](0258-allow-readers-during-selective-history-changes.md), [ADR-0282](0282-review-child-work-and-retain-eligible-results.md), [Local operation](../product-constraints.md#local-first-in-phase-1)

## Context

A local operator may lose a foreground review after most of its workers
have finished. A cost record can establish that a call was paid. It cannot
reproduce an observation, identify whether the result is still eligible or
establish a fresh permission. The [recovery
levels](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#recovery-levels)
require a clear promise before any start.

## Decision

Offer a separately available level 2 inspection profile for a bounded
review. Preserve the live-only default. Use the existing private [child
artifacts](0282-review-child-work-and-retain-eligible-results.md) and the
originating chat's local history, retention and accounting owners. Require
a separate positive storage decision before allocating. Disclose the
unencrypted location, permitted data, reader, deadline, retention ceiling,
offline operations, crash boundary and removal path. Refuse the promise if
the whole reviewed set cannot fit or storage cannot be established. A
failure mid-run fences dependent starts and leaves a visible gap.

Only the local operator with current access to the original chat and
project may inspect the bounded historical result. Verify the exact
operation, scope, recipient, supported record, evidence, dependencies,
retention and local permission at every read. Bind the operation inventory
to the reviewed procedure. Require a new versioned manifest in the
existing store. Include the minimum reviewed membership, observation
requirements, expected versions, decision basis and ownership needed to
recompute the result. Charge that index to the full retention ceiling
before admission. Keep existing artifact readers and the two-read
continuation separate. Use a host-owned index to locate candidates. A
label or supplied identifier cannot prove ownership. Keep missing,
unavailable, withdrawn, pending, unstarted and disputed positions
distinguishable. Rebuild coverage from eligible evidence, with version and
source attribution. Historical coverage alone conveys no current source
guarantee. Reconcile paid and uncertain usage separately. Do not infer a
group from activity or admit a send, effect, attachment or continuation on
reopen. A fresh assignment goes through fresh admission.

Honor the [review
lifecycle](../reference/contracts/delegation-io.md#recoverable-review).
Commit the disposition and evidence before acknowledging durable capture.
Stage a replacement separately from an earlier verified result. Promote
only an eligible complete transaction. Keep historical results eligible
for inspection under their original terms. Bind each attempt to its
originating child in the root accounting store before dispatch. Preserve
those opaque associations after evidence removal under the existing usage
lifetime. Close the live writer on failure or host exit. A later reader
can inspect or remove eligible material. It cannot resume a queue. Recheck
visibility before exposing a selected item and discard obsolete cached
views. Keep deletion idempotent. A late callback may settle usage only.
Preserve existing history visibility, permanent removal and expiry
decisions. Retain no grant or private scratch material. Existing workflow
checkpoint recovery is separate.

We considered reconstructing a job from activity and storing a complete
session snapshot. Activity is bounded and can omit earlier positions. A
full snapshot would retain unrelated private material and require a new
ownership and checkpoint protocol. Neither is needed for local inspection.

## Consequences

### Positive

A restart can preserve supported work and display exactly which claims
still lack evidence. Repeated inspection has no execution effect. Costs
remain attributable after removal.

### Negative

Unacknowledged captures can be lost. Current access can withhold a whole
review or individual records. Report those limits locally, preserve
independent receipts where eligible and require a new decision for any
additional work.
