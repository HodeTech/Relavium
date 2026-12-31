# ADR-0298: Stop chat spending on unknown usage

- **Status**: Accepted
- **Date**: 2026-12-31
- **Related**: [Durable uncertainty](0104-unknown-provider-usage-is-durable-cost-uncertainty.md), [child attribution](0280-correlate-delegated-costs-and-nested-workflow-runs.md), [child results](0282-review-child-work-and-retain-eligible-results.md), [local operation](../standards/architectural-principles.md#3-local-first-by-default)

## Context

In [the first UAT campaign](../roadmap/phases/phase-2.7/uat/results-2026-12-31.md)
a worker lost usage confirmation. A sibling delivered later and
another turn spent money. A total cap can still admit work while
prior billing remains uncertain. Empty and truncated answers can
also leave the operator unsure whether to continue.

## Decision

Offer an operator-only [chat preference](../reference/contracts/config-spec.md)
to stop further model starts on unknown usage. The active root
owns the stop across its workers and inline requests. Check before
admission and again at model dispatch. A pending concurrent request
alone does not signal loss. A prior unsettled record on reopen
requires caution. Latch uncertainty for the current owner, let
already dispatched work settle and keep inspection available. Never
clear a reservation by switching modes, inferring zero or resending.
A new owner reads the durable state under the operator's policy.
The option is off by default to preserve existing admission.

Keep the provider finish reason as bounded assistant metadata.
Show empty replies separately from tool outcomes and label a length
stop even with partial text. End automatic worker follow-up on an
incomplete answer. Let the operator inspect effects and costs and
choose a fresh, shorter request. Preserve interruption semantics.
No synthetic assistant text or inferred task success enters history.

We considered serializing all work, which would also block ordinary
overlap. Relying on the final turn event alone misses later tool
rounds and sibling dispatches. Retrying an empty answer can repeat
effects and incur charges without an operator decision.

## Consequences

### Positive

The operator can bound new exposure after an unresolved call and
review the outcome without a further provider request.

### Negative

A late settlement may require reopening before work resumes. The
conservative stop applies only to the affected owner. It cannot
recall work already dispatched or confirm a provider invoice.
