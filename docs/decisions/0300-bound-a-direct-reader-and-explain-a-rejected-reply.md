# ADR-0300: Bound a direct reader and explain a rejected reply

- **Status**: Accepted
- **Date**: 2027-01-01
- **Amends**: [ADR-0119](0119-an-interrupted-turn-stays-as-a-content-free-marker.md), [ADR-0201](0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md)
- **Related**: [ADR-0086](0086-absolute-admission-ceilings-on-authored-values.md), [ADR-0200](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md), [ADR-0202](0202-delegation-limits-and-budgets-are-operator-controls.md), [ADR-0203](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [ADR-0278](0278-admit-finite-read-only-review-plans.md), [ADR-0298](0298-stop-chat-spending-on-unknown-usage.md), [Engine first](../standards/architectural-principles.md#1-engine-first)

## Context

A [direct request for twenty workers](../roadmap/phases/phase-2.7/delegation-turn-limit.md)
ended after discovery. One model reply can exceed the response ceiling
even when the tree has room for the workers. A grant for one tool name
also allows repeated uses of that tool.

## Decision

Keep the whole-response refusal before dispatch. Tell the model the
current width when offering delegation and require separate replies for
larger groups. Never infer launches from streamed prose. Carry only the
requested count and the effective ceiling from a verified width refusal
on the [retained interruption](../reference/contracts/agent-session-spec.md#interrupted-turns--adr-0119).
Leave older markers generic. Preserve prior effects, receipts and the
ordinary stop reason. No privileged text is derived from the exception.

Add an optional restriction to one [direct specialist](../reference/contracts/delegation-io.md).
Require one explicitly named, granted and wired read tool. The live host
owns an allowance for this assignment. Reject multiple calls before
dispatch and spend it once immediately before an authorized dispatch.
A missing, denied, failed, extra, truncated or uncertain read fails the
assignment even if the model later claims success. Keep receipts and
costs and withhold an unusable answer. Disable relay, descendants and
follow-ups for this assignment. The allowance cannot be restored or
saved in a reusable definition.

A larger global ceiling would preserve the same failure at a different
size. Automatically splitting a rejected response could execute effects
the user believes never started. A new group tool would require another
admission surface. Keep the existing direct launches and per-child checks.

## Consequences

### Positive

A person can distinguish a rejected reply from an earlier completed call.
The worker limit is enforceable independently of provider cooperation.

### Negative

The planner may still fail to request the right workers. Count actual
launches and outcomes separately. A rejected second read leaves the
job incomplete. Keep the first receipt and never retry by implication.
Existing databases need an additive migration for the optional counts.

> Amended 2027-01-01: [ADR-0303](0303-finish-direct-launches-before-automatic-delivery.md)
> clarifies the difference between successive tool rounds in one user
> turn and a subsequent automatic return. It narrows the automatic
> tool offer and dispatch on single-read results.
