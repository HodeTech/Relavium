# ADR-0255: Keep compact chat views separate from execution

- **Status**: Accepted
- **Date**: 2026-12-19
- **Related**: [Local-first design](../standards/architectural-principles.md#3-local-first-by-default), [Catalog authority](0187-model-catalog-is-independently-published-and-verified.md), [setup](0229-publish-signed-setup-metadata-on-request.md), [delegation](0222-inspect-delegated-work-and-recover-without-replay.md), [local names](0243-keep-chat-names-separate-from-workflow-identity.md), [generated names](0244-generate-chat-titles-on-the-selected-connection.md), [transcript](../roadmap/phases/mvp-12/transcript.md)

## Context

During MVP-12 review, repeated tariff warnings displaced provider names,
long notes displaced the conversation and individual workflow dispatches
occupied most of a resumed chat. A clipped opening instruction could
identify neither the task nor the project. Compact labels can misrepresent
an available capacity, a completed effect or the recipient of a request.

## Decision

Keep the existing execution facts. Use three display projections.

1. In Models, lead with model, provider and context. Keep connections
   distinguishable. Show price status on selection and the price basis
   in review. Use the effective limit when known. For a missing value,
   allow an explicitly labelled catalog reference only for the exact
   reviewed provider, route and model in a client release. Require a
   pinned publisher revision and attributed numeric evidence. Keep this
   value out of runtime metadata, model admission, estimation, routing,
   prices and signed setup. A shorthand, unmatched connection or absent
   reference supplies no numeric value. A later effective limit wins.
2. A host may summarize its own informational notices and consecutive
   workflow calls in the same turn. The exception to successful-only
   grouping applies only to contiguous typed `run_workflow` receipts.
   Show each outcome and count, including accepted requests, completion,
   refusals, denials, failures and uncertainty. Leave pending decisions,
   omissions, ordinary tool failures, uncovered writes, reviewer decisions
   and warnings visible separately. Keep actionable interruption guidance.
   Never infer an outcome from prose. Expand only the owning turn's safe
   retained rows by click and keyboard. Keep inline output readable
   without mouse support.
   A fold changes no acknowledgement, approval, retained evidence or
   model context.
3. Form the local display name from a compact subject in the first
   eligible authored task. Preserve the independently validated export
   seed, existing chats and the priority of manual and generated names.
   Avoid a clipped word when practical. Do not publish a rejected input
   through a transformed label. No inference request or automatic
   permission change follows from a local name.

Reusing a draft limit as a budget would change context handling.
Folding every note would hide requests for action. Calling a model by
default would create a new disclosure and possible charge.

## Consequences

### Positive

Readers can compare model choices and revisit the original activity
without replaying a request. Local naming works without a provider.

### Negative

A reference can differ from the selected account. Readers must be able
to tell the two apart. A local heading has less context than a generated
title. Static terminal output cannot replace earlier rows.

### Rollback

Withdraw a reference, expand the affected rows or resume the earlier
label rule for future chats. Preserve stored names, stable identifiers,
consent, charges and execution evidence.
