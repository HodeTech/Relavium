# ADR-0233: Check token budgets against recorded usage

- **Status**: Accepted
- **Date**: 2026-12-16
- **Related**: [ADR-0104](0104-unknown-provider-usage-is-durable-cost-uncertainty.md), [ADR-0188](0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [ADR-0202](0202-delegation-limits-and-budgets-are-operator-controls.md), [ADR-0208](0208-provider-account-limits-govern-uncapped-byok.md), [ADR-0214](0214-delegated-attempts-use-the-root-chat-ledger.md), [ADR-0229](0229-publish-signed-setup-metadata-on-request.md)

## Context

A provider may report tokens without a usable tariff. A different attempt
may have an applicable rate but no confirmed usage. Treating both alike can
hide real consumption or make a working account unusable. A token check
also needs a reliable counter after a restart or an interrupted attempt.

## Decision

Make recorded tokens the primary measure for unpriced model work. Offer
the existing optional chat and worker token limits first. Keep displayed
rate-based amounts approximate. Explain that the provider can apply other
rates and owns the account balance. Preserve the
[billing admission rules](../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission)
and [turn boundaries](../reference/contracts/delegation-io.md#limits).

For an explicit token limit, require a trustworthy total for its scope at
the next applicable check. Keep the request unsent if the counter is
missing, pending, inconsistent or unreadable and cannot be reconciled.
Explain the hold and allow a fresh check. A missing *price* alone never
causes that hold. Failure to read applicable policy cannot switch a cap
off. Keep uncapped operation available when policy permits it. Preserve
delivery of existing work under its own gates.

Converting currency to tokens at a guessed rate weakens a financial limit.
Estimating missing usage from visible text misses hidden or cached work.
A new per-request token reservation would change the promised boundary.
Use the existing scope and recorded units and expose what is unknown.

## Consequences

### Positive

- A user can follow consumption and set a meaningful local limit without
  providing an invented price or allowing an unbounded financial request.

### Negative

- A turn can overshoot. Say when the next check occurs. An unresolved
  attempt may keep a capped conversation read-only for new user turns.
  [Unit 10.4](../roadmap/phases/mvp-12/usage-and-budgets.md) requires an
  explanation, inspection and recovery without resending.

> Accepted 2026-12-17 under delegated authority for MVP-12.
> The [implementation review](../roadmap/phases/mvp-12/findings.md#implementation-decisions--2026-12-17)
> records the owner and outstanding verification.
