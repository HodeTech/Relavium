# ADR-0305: Read a pinned set through one local view

- **Status**: Accepted
- **Date**: 2027-01-01
- **Related**: [ADR-0288](0288-allocate-independent-rechecks-across-a-pinned-release.md), [ADR-0297](0297-review-additional-tests-with-a-blind-reader.md), [ADR-0298](0298-stop-chat-spending-on-unknown-usage.md)

## Context

Each release reader has one fixed set of originals. Generating separate
tool arguments for every name consumes time within the reviewed allowance
and gives the model five chances to skip or repeat an address. A model
may also mistake a failed read for an ordinary comparison of the first
pair. The [measured failures](../roadmap/phases/phase-2.7/uat-2/after-merge.md#hundred-position-missing-read)
do not identify a unique cause.

## Decision

In the foreground [release profile](../reference/contracts/delegation-io.md#release-selection),
let the reader request one virtual file backed only by its own pinned
set. Keep an ordered slot for every original. Each slot needs its own
physical read under the producing lease and its own receipt. Do not
reuse a peer's result or resolve a name against the workspace. Recheck
authority between reads and before returning the set. Withdraw the
entire view on loss of authority. Represent a genuinely unavailable
original explicitly. Require the reader to report the exact gap and
an incomplete verdict before considering a separately approved repair.

Use the same method for both hosts and for independent rechecks.
Retain the two reviewed model requests, grant, original deadline,
usage checks and independent verifier. Preserve ordinary file tools,
direct workers and previously committed results. Keep this profile
opt-in and qualify each new archive separately.

Extending timeouts would reduce the set of feasible jobs under the
existing deadline. Sending the inventory directly from the plan would
skip the required reads. Filling a missing value or choosing the answer
on behalf of a reader would conceal a failed independent check.

## Consequences

### Positive

The reader can request its entire authorized set with a short argument.
The host can identify the exact position of an unavailable read without
recording a provider reply.

### Negative

A failed tool invocation can affect the entire set. Keep successful
receipts and charges even when the view cannot be delivered. Reject
additional requests, invalid scopes and disputed answers. Measure
end-to-end behavior with real providers before changing availability.
