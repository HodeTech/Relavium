# ADR-0285: Resume a started private attempt before provider entry

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [Local execution](../product-constraints.md#local-first-in-phase-1), [engine ownership](../standards/architectural-principles.md#1-engine-first), [conservative spend](0074-durable-conservative-budget-commitments.md), [fencing](0079-cross-process-run-ownership-lease-and-fencing-token.md), [dispatch counting](0086-absolute-admission-ceilings-on-authored-values.md), [admission and recovery](0196-qualify-marked-workflow-admission-by-run-profile.md#c-durable-block-explicit-recovery-and-downgrade-protection), [attended generation](0284-review-generated-work-and-join-independent-children.md)

## Context

A tool-free local text node can lose its reviewed route after the
engine durably starts an attempt. The provider may still be waiting
for budget, accounting or credentials. The engine must keep that
attempt's clock, charge and dispatch count across a hold. A second
start could invent a retry. A request already sent could cost money
even if the caller never got an answer.

## Decision

For attended private version 2 runs we will distinguish an unstarted
dispatch from an existing, still unsent attempt. Extend the
[event contract](../reference/contracts/sse-event-schema.md) with
an optional original start sequence on a blocked node. Absence keeps
the existing unentered semantics. This is a local recovery rule for
the existing profile. It grants no new source, tool, route or model.

- Check the actual candidate at admission and synchronously after
  the last asynchronous setup, immediately before provider entry.
  Use the original host, current authority and absolute deadlines.
  A timeout takes its ordinary failure path.
- Hold an entered attempt only when its durable start and attempt
  number agree, no later retry or terminal supersedes them and there
  is positive evidence that this attempt never entered a provider.
  Join all receipt writers before publishing. A prepared invocation
  requires its exact final `not_invoked` record. An `official_refusal`
  proves entry even when no money was charged. A paid, invoked or
  unresolved request, including an earlier fallback candidate in the
  same attempt, disallows replay. Retain its usage and surface the
  failure. Never retry to obtain a cleaner result.
- Preserve the existing database guard, owner, strict replay, graph
  and lease checks. An explicit continuation releases the exact hold
  once. Reuse a witnessed start without another start event, dispatch
  count, retry increment or extra time. Verify the original start
  and clock each time. Recheck spending authority at use. A consumed
  grant cannot pay for a new request. An interrupted unused grant
  also expires under [ADR-0100](0100-budget-authorization-is-durable-state-with-a-replay-barrier.md). A sibling decision
  cannot override a rejection. Count only genuine new starts, including
  at the absolute dispatch ceiling.
- A release can itself be the last durable event. Restore its
  outstanding dispatches on an explicit continuation of the exact
  checkpoint or a checked sibling decision, without another release.
  Check for unresolved spend and evidence of entry again. Consuming
  the dispatch, a retry, budget suspension or terminal transition
  must retire the corresponding continuation evidence. A later hold
  must agree with any surviving basis.
- Keep the [existing abandonment path](0196-qualify-marked-workflow-admission-by-run-profile.md#c-durable-block-explicit-recovery-and-downgrade-protection)
  available for a held run when dispatch cannot be restored. After
  release, both chat hosts also offer separately confirmed cancellation
  of the outstanding checkpoint. Pin the original owner, record, sequence
  and lease. Append only cancellation, with no additional release,
  credential, source access or provider request. Preserve paid and
  unresolved work and keep custody through settlement.
- Require a new transaction-local writer witness for every private run
  in custody, including after release. A previous v2 writer can present
  the original admission witness. Test both prior versions on an open
  connection and on reopen, including expiry, startup reconciliation
  and terminal outbox replay. Record the minimum build. Require
  reader, downgrade, interruption and independent review evidence
  before activation. The workflow engine and host retain their
  existing TypeScript boundaries.

We considered failing every late refusal. That would discard safe
remaining work after a temporary loss of access. Inferring a
continuation from an absent receipt would also accept an incomplete
log. The explicit start and joined non-invocation evidence avoid both.

## Consequences

### Positive

Reopening a proven unsent attempt preserves the exact work the user
reviewed, including a completed sibling, without silently repeating a
provider call. Existing unentered holds retain their meaning.

### Negative

A previous strict reader may refuse a hold with the additional field.
Keep the compatibility guard and use the qualified reader or the
separate-home rollback procedure. An ambiguous provider outcome can
still require a fresh reviewed run. Show the retained cost and failure
instead of silently replaying it.
