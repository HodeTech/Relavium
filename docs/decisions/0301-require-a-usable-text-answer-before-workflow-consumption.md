# ADR-0301: Require a usable text answer before workflow consumption

- **Status**: Accepted
- **Date**: 2027-01-01
- **Related**: [ADR-0023](0023-strict-authored-yaml-validation.md), [ADR-0086](0086-absolute-admission-ceilings-on-authored-values.md), [ADR-0092](0092-output-schema-is-validated-by-the-compiler-we-already-own.md), [ADR-0241](0241-coordinate-dynamic-workflows-in-the-root-chat.md), [ADR-0298](0298-stop-chat-spending-on-unknown-usage.md), [ADR-0299](0299-verify-declared-tables-before-relying-on-a-summary.md), [Engine first](../standards/architectural-principles.md#1-engine-first)

## Context

In [UAT 2](../roadmap/phases/phase-2.7/uat-2/results-2026-12-31.md#findings-and-retests)
an ordinary workflow completed with an empty required answer. Even
parseable output can be incomplete. Ordinary graphs also include jobs
whose authors deliberately consume an empty reply.

## Decision

Let an author explicitly require a usable text answer at an
[agent node](../reference/contracts/workflow-yaml-spec.md). Require a
confirmed normal stop and nonblank text or schema-validated data before
committing the node or satisfying its descendants. A null or blank value
fails. Zero and false are data. The effective schema, including an
inherited one, governs collection size. Missing
evidence fails the requirement, as does incompatible media. Keep
validation failures non-retryable. Preserve actual usage and explain
the refusal with a closed reason. Keep ordinary output and historical
machine projections compatible. Keep the [JSON evidence projection](../reference/contracts/sse-event-schema.md#workflow-attempt-evidence)
unchanged and report the bounded failure on the existing error path. Reopening cannot relax a requirement.

Check statically knowable template mistakes in interpolated node fields
and resolved prompt templates before a fresh execution.
Do not evaluate expressions, open files or guess dynamic values in this
pass. Preserve intentional missing-value defaults and legacy checkpoint
interpretation. Keep source coverage and business decisions independently
verifiable through declared schemas, local checks and portable cases.

A global nonempty rule breaks intentional empty jobs. Increasing token
budgets cannot prove that generation finished. Schema validation alone
misses a length stop after a valid prefix.

## Consequences

### Positive

A downstream consumer can depend on an explicit delivery check. Invalid
bindings can be corrected before a reader incurs a charge.

### Negative

An older strict reader refuses the new declaration. Review compatibility
before saving or launching. Require a reader supporting this declaration.
Preserve the original file without stripping the requirement on downgrade. The guarantee does not prove the facts in a
reply. Check identities, ownership, constraints and provenance separately.

### Clarification · 2027-01-01 · Review of terminal and restart evidence

A canonical stop can be a compatibility fallback for an unknown native
reason. Preserve that neutral result for older consumers. Mark an
unconfirmed stop explicitly inside the provider seam and withhold
positive terminal evidence. Do not store raw provider reasons. A custom
adapter reporting a normal stop remains responsible for that assertion.

A budget hold can redispatch the node. A human answer cannot replace a
required agent answer. Refuse such a pause and incompatible retained
waits. For ordinary graphs, put the agent supplying a required inherited
schema in the definition or declare the schema on the node. An external
registry alone cannot preserve it under the
[existing resume identity check](0083-input-admission-and-a-resume-that-verifies-its-own-identity.md).
A reviewed tree already binds its files. Keep exact retained tree
identification independent of fresh template checks. Apply the latter
before a new tree starts, even when an older run could be reopened.

### Clarification · 2027-01-01 · Evidence across a JSON pause

An independent restart check found that suppressing diagnostics in
both storage and display prevented a valid new required answer from
surviving an approval pause. Preserve the ordinary projection. For a
completed required node, retain its bounded evidence before projecting
the live event. A replay of durable events includes the receipt under
the [event contract](../reference/contracts/sse-event-schema.md#workflow-attempt-evidence).
A missing receipt cannot be recreated from a value or an operator's
approval.
