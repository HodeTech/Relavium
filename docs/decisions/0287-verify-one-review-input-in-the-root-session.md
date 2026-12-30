# ADR-0287: Verify one review input in the root session

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [Work reservation](0281-reserve-read-only-work-through-verification.md), [Attended comparison](0286-review-supplied-comparisons-in-the-foreground-chat.md), [Local operation](../product-constraints.md#local-first-in-phase-1)

## Context

The operator can already check a finite table locally. When independent
readings disagree or omit an item, the operator may also want the chat
model to review the combined result. A reader was allowed to see only
one row. A local verification, a delivery notification and a conversation
summary convey no right to share those rows. Compaction can change the
history between review and dispatch. A final request can lose part of
a report even when all the workers finished.

## Decision

Offer a separate, optional check by the idle root session on the same
verified account, model and effort. Apply the
[attended comparison contract](../reference/contracts/delegation-io.md#root-review-of-a-comparison).
Require explicit approval of the exact combined input including all
omissions, disagreements and the additional cost. This new root
grant leaves the local inspection grant intact. Claim the entire
selection atomically on approval, before any asynchronous work.
A fresh approval covers a single use of that version. Keep the local result available
under its original terms when approval, capacity or delivery fails.
Make this capability separately controllable and keep it off until
qualified.

Use a named, tool-free auxiliary call through the original session's
accounted path. Construct a fresh user message from the reviewed data.
Keep the history, summary, instructions from the workspace, tools and
worker prose out of that message. The fixed engine instruction requests
a partition of the required members. Check the complete outgoing
message, role, route, limits and actual handoff. Count an invocation
once against the reviewed use even if delivery or the reply is uncertain.
Require positive evidence of a local refusal before offering a
fresh approval. An unconfirmed handoff cannot establish successful use. No automatic
retry, fallback, provider repair, second turn or future reuse follows
from approval.

Apply the original deadline, owner and withdrawal checks throughout.
Use the originating budget governor and durable receipts. Require
headroom for the entire additional call, retain the provider permit
until teardown and observe pressure on the same pool. Reserve only
this operation's raw work for its drain. Abort on interruption,
dismissal, expiry and session closure. Keep late charges attached
to the originating owner. A timeout can end the visible wait while
the original work remains retained. Compaction
remains a separate, accounted session operation under its ordinary
rules. It grants no data access and extends no deadlines. Build and
check the model input independently of what remains in the transcript.

Verify every returned group against the current authoritative table and
the eligible independent observations. Require an exact partition. Keep
the operator's original coverage visible even on success. A checked
partial response still leaves its gaps. Suppress stale, unverified and
free-form answers. Discard the additional result when the comparison
expires or is withdrawn. Keep only ordinary accounting after closure.

We considered a chat attachment. That path permits a new instruction,
context and potentially multiple requests. A separate child would use
another consumer and would leave the actual root delivery untested.
The auxiliary path gives the operator a single bounded check with no
new transcript entry or worker slot.

## Consequences

### Positive

The operator can see which observations reached a confirmed adapter
handoff and whether the returned classification agrees. A missing or changed input
cannot disappear behind an apparently complete summary.

### Negative

A structured answer gives less explanation than open-ended synthesis.
Show the supporting rows locally and identify disagreement without
displaying unverified prose. A busy session, short remaining lifetime
or large result can prevent the check. Show the limiting condition and
preserve the independently authorized local view. A failed model
check may still incur a charge. Show the accounting disposition
separately from the result.
