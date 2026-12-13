# ADR-0207: Personal chats can use a bounded provider allowance

- **Status**: Withdrawn in favor of [ADR-0208](0208-provider-account-limits-govern-uncapped-byok.md)
- **Date**: 2026-12-07
- **Related**: [ADR-0186](0186-provider-identities-resolve-to-approved-routes.md), [ADR-0187](0187-model-catalog-is-independently-published-and-verified.md), [ADR-0188](0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [provider and model resolution](../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission)

## Context

A person's provider account can have an included allowance while the same
model has a published metered tariff. Account credit balance, token quota
and the settled amount are different facts. A personal interactive chat needs
a clear path to start on an approved route even when Relavium cannot enforce
its own monetary ceiling. A budgeted run needs its existing reservation and
settlement guarantees.

## Decision

Extend the bounded exception in ADR-0188 for an otherwise uncapped personal,
interactive BYOK chat. Offer a deliberate confirmation for the exact model,
approved route and saved credential binding when Relavium cannot verify the
effective amount. Explain that the provider's allowance and billing terms
apply and that Relavium cannot bound the charge in money. Use an expiring,
session-scoped allowance with explicit request and aggregate input and output
token ceilings. Charge each dispatch against those limits atomically and stop
on exhaustion or an unknown provider outcome. Show the active allowance and
provide an action to end it. A restart, route or credential change, withdrawal,
or an explicit spending ceiling requires fresh admission.

Start with a qualified text-streaming profile. Approve additional capabilities
only after using the same bounds in conformance tests. Apply the policy by
route capabilities across providers. A provider's confirmed quota or credit
refusal ends the affected request with the appropriate account status. A
temporary throttle or an uncertain post-dispatch result follows the existing
retry and settlement rules for its evidence. Persist unverified spend as
unknown. Store confirmed zero separately when qualified charge evidence
establishes it.

Keep priced and reserved execution for sessions and runs with an explicit
spending limit or strict policy. Restrict the session allowance to direct chat
requests. Workflows, scripts, reviewer calls, delegation, automated fallback,
and calls with strict or monetary caps use their existing admissions. Model
membership, capabilities, prices and their evidence remain catalog-managed.
The local binding continues to own the approved destination and credential.

Considered assuming a free tier from balances and applying the unrestricted
provider quota to all runs. Account allowance, currency caps and consumption
can change independently, so both approaches would give an unreliable
spending guarantee.

## Consequences

### Positive

- Personal chat can work on an eligible provider allowance after one explicit
  confirmation per bounded session.
- Budgeted runs retain fail-closed reservation and settlement, while the user
  gets an account-specific remedy when the provider reports a limit.

### Negative

- This mode consumes a bounded amount of provider usage with an unknown
  monetary charge until verified data arrives. The confirmation and the
  session's usage view make this explicit.
- Provider quota, charge and ambiguous outcomes need independent conformance
  evidence. Add a recorded short-stream fixture, a typed quota refusal,
  allowance exhaustion and cancellation tests, and a test that an explicit
  monetary cap cannot enter the exception.
