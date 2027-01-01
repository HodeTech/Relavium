# ADR-0304: Separate completed direct reads from new assignments

- **Status**: Accepted
- **Date**: 2027-01-01
- **Related**: [ADR-0203](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [ADR-0245](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md), [ADR-0300](0300-bound-a-direct-reader-and-explain-a-rejected-reply.md), [ADR-0303](0303-finish-direct-launches-before-automatic-delivery.md), [Engine first](../standards/architectural-principles.md#1-engine-first)

## Context

A user following twenty direct reads with a new task received ten
transfer refusals. No approval was pending. Earlier worker data in
the parent request could influence each outgoing brief. In another
chat, ten leads started twenty readers without any reading tools.
A lead can only pass on tools it can use.

## Decision

Separate historical single-read data at projection time. For a new
ordinary human turn in the live root chat with launch and status
access, use a content-free marker for a whole historical item whose
nonempty restrictions come solely from settled direct single-read
assignments at the original revision. Apply this to
automatic reports, status-derived answers and previously saved
summaries when projecting history for a turn. Keep summary creation
unchanged. Exclude targeted, text-only, adaptive and chat-only paths.
Distinguish this marker from an expired connection notice. Leave the
originals in history. Keep the admission checks for unavailable data,
the memory window and compaction boundaries. Never reclassify current
input or clear an active restriction. Preserve ordinary processing of
attachments, automatic returns, child turns and mixed scopes.

Explain how to inspect earlier results on demand. Reading a report
again immediately restricts onward use. A refusal creates no pending
approval. Distinguish local inspection, an eligible selected handoff
and independent work in a new chat in the [contract](../reference/contracts/delegation-io.md).
Never infer permission from the prompt, an identical model or a mode
change. Replaying refused calls would reuse potentially derived briefs.

For nested temporary assignments, explain the intersection before
planning. Reject an explicit request for reads if no requested read
survives admission. Fail before inference if the final wiring loses
them all. Keep intentional text-only requests and partial grants.
Automatically lending the root's tools would defeat the lead's ceiling.

## Consequences

### Positive

Independent work after a direct batch can start in the same chat.
A reader with no requested reading capability cannot spend a model
request claiming completion. Neither change expands a grant.

### Negative

An inseparable answer or summary may omit other topics along with
a report. A follow-up can require a status lookup. Make
the omission explicit and keep Activity available for local inspection.
More complex histories can still constrain a new assignment. A lead
permitted to delegate a read can itself perform it. Request that it
only coordinate and verify the actual calls separately.
