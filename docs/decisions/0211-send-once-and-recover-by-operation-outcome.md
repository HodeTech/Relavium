# ADR-0211: Send once and recover by operation outcome

- **Status**: Accepted
- **Date**: 2026-12-12
- **Related**: [ADR-0039](0039-same-provider-reasoning-replay.md), [ADR-0040](0040-node-retry-budget-above-the-chain.md), [ADR-0043](0043-media-egress-failover-rematerialization-ssrf.md), [ADR-0045](0045-async-media-job-loop-poll-checkpoint-resume-cancel.md), [ADR-0082](0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md), [ADR-0090](0090-a-continuation-token-rides-the-part-it-belongs-to.md), [ADR-0098](0098-a-session-effect-row-holds-no-result-and-never-replays.md), [ADR-0119](0119-an-interrupted-turn-stays-as-a-content-free-marker.md), [ADR-0188](0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [ADR-0196](0196-qualify-marked-workflow-admission-by-run-profile.md), [ADR-0208](0208-provider-account-limits-govern-uncapped-byok.md), [ADR-0210](0210-bind-each-plan-entry-to-its-selected-deployment.md), [ADR-0212](0212-preserve-operator-intent-across-provider-refreshes.md), [architectural principles](../standards/architectural-principles.md)

## Context

A server may have processed a request before a stream violates the
protocol. An empty display leaves the actual outcome unresolved.
A diagnostic generation can also incur a charge before
a chat exists. A new authorization on the next tool round can either
lose a required continuation or erroneously reuse another route's data.

## Decision

**Decide whether another call is permissible from the original outcome
before applying retry policy.** Use the [existing spending rules](../reference/shared-core/provider-and-model-resolution.md#spending-state)
for each physical send. A host admits a single start with one owner.
Record pending work before I/O and settle idempotently through the same
owner. When execution is uncertain, stop every automatic repeat, including
a fallback, an enclosing node retry and restart. A status read has separate
authority. Completion with unknown cost on eligible uncapped work remains
a success with incomplete accounting.

Each paid connection check uses a dedicated diagnostic operation in the
existing accounting path. A caller cannot hide a generation inside an
inventory or quota read. Keep the selected deployment and disclosure through
the [connection journey](../roadmap/phases/mvp-9/provider-model-journeys.md#connection-checks-and-billing).
A diagnostic does not establish readiness outside its tested combination.

Keep issuer-owned, in-memory continuation for one compatible interaction,
separate from per-send approval. Apply existing provider and model
restrictions first, then require compatibility with the actual recipient,
binding, protocol and implementation for the new routed path. Apply the
same audience check to materialized input references. Resume durable
accepted jobs independently of authority to start new work.

This decision refines how ADR-0082's advancement rule is reached on the
routed path and narrows replay eligibility under ADR-0039, ADR-0043 and
ADR-0090 for that path. It also qualifies ADR-0170 queue release after uncertain delivery or recipient change.
An authenticated refusal may take one approved refresh under the established
policy. It never permits a blind retry.
The [execution design](../roadmap/phases/mvp-9/provider-model-execution.md#one-disposition-per-send)
defines the transition and counterexamples.

We considered using only the adapter's error kind. It cannot establish
the provider's outcome. Retrying every empty stream risks another bill.
Disabling all failover would also drop a known safe alternative. Recreating
every continuation store per attempt loses valid tool loops. Keeping an
unbounded provider cache shares state between unrelated interactions.

## Consequences

### Positive

- One accountable path covers an ordinary request, a paid test and a failure.
- Compatible tool rounds can continue while new attempts recheck live facts.

### Negative

- Ambiguous delivery can interrupt useful work. Preserve the original
  evidence and expose a qualified status action or an explicit new request.
- Auxiliary operations need durable ownership and independent replay tests.
  Keep unsupported operations unavailable until the owner can recover them.
