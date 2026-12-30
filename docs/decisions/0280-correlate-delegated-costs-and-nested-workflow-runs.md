# ADR-0280: Correlate delegated costs and nested workflow runs

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [Wave 7](../roadmap/current.md#wave-7--orchestration-and-the-gate), [ADR-0214](0214-delegated-attempts-use-the-root-chat-ledger.md), [event envelope](../reference/contracts/sse-event-schema.md#event-envelope)

## Context

One root chat pays for local children. The receipt identifies a billable
attempt. It does not identify the tree of sessions that produced it. An
authored workflow can also own another run. Giving either a new event
namespace would require every reader to handle a second stream format.
Reusing the same run identifier would mix sequence numbers, checkpoint
ownership and stop decisions.

## Decision

Keep one primary correlation key and one sequence per stream. On a session's
delegated cost event, allow an additive `childRunId` for the producing child
session. Require both `delegated: true` and an invocation. A pending or
incomplete charge joins the same durable association by invocation and needs
no new wire field. Use the host-allocated child session identifier for the
entire child lifetime. A worker activity reference can age out of the
display journal. Store it separately from the child session identity. Bind
the immediate parent at session construction. A forwarded receipt retains
the original producer. Reject cost labels on title, ordinary chat and run
events. An older unlabelled delegated receipt contributes to the root total
without invented ancestry.

On a nested workflow run, carry its immediate `parentRunId` on the child
run's `run:*` lifecycle events. Correlate other events by the existing run
identifier. Preserve strict accounting envelopes. A nested workflow has its
own `runId`, cancellation, attempt ledger and sequence. No session event
carries `parentRunId`. Record the parent node and attempt with the durable
association, so identical node names in two graphs do not collide. Use the
node dispatch attempt, distinct from the provider chain attempt. An exact
repeat of a dispatch association returns the original child without running
it again. Refuse any conflicting association. A run cannot own itself.
Reject cycles, duplicate parentage and links to unrelated roots at
allocation. Do not infer ancestry from untrusted event fields.

The host allocates and stores the immutable relationship before dispatch.
Under the root's usage transaction, link every child invocation to the
original session and assignment before sending. Acknowledge attributed usage
and coverage in the same transaction as the parent mutation. Retain the
breakdown after pending identities are retired. Reassignment starts a new
attribution. Retain the relationship when [hiding a
chat](0232-delete-selected-chats-with-a-recoverable-record.md) or [removing
an item](0256-recover-individual-workflow-and-agent-history-items.md).
Restore visibility through the existing controls. Expiry of private material
under an approved retention policy leaves accounting intact. Keep bounded
private artifacts under their originating owner. No relationship grants a
read, replay, retry or publication. Retain only the admitted definition,
receipts, versioned approved inputs and results required by an enabled
recovery profile. Discard scratch on retirement. If durable admission fails,
the corresponding recoverable operation cannot start.

Preserve the existing accounting keys. Invocation identity correlates
coverage only. Restore each run from its durable absolute high-water
snapshots. Never add attempt deltas during recovery. Aggregate disjoint
owner totals once for display. Keep estimates, unknown and incomplete
charges separate. Nested breakdowns are views of the owning totals. Reopen
may display acknowledged facts without activating the child. Keep ordinary
delegated work under its existing live-only contract. The event extension
alone enables no workflow node or recovery profile.

## Consequences

### Positive

Ordinary root streams remain compatible. Tolerant display readers can
continue to correlate by run or session. An operator can inspect a child
without counting its cost twice.

### Negative

Older receipts cannot reconstruct exact trees. A host must retain the
relationship even if a child has no final answer. Readers need a separate
check for support before promising recoverable work. Require a compatible
reader and a verified matching association before resuming a nested run. An
unknown or missing relationship blocks replay. Older renderers may omit
ancestry.
