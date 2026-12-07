# ADR-0208: Provider account limits govern uncapped BYOK

- **Status**: Proposed
- **Date**: 2026-12-07
- **Related**: [ADR-0104](0104-unknown-provider-usage-is-durable-cost-uncertainty.md), [ADR-0186](0186-provider-identities-resolve-to-approved-routes.md), [ADR-0187](0187-model-catalog-is-independently-published-and-verified.md), [ADR-0188](0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [ADR-0207](0207-personal-chats-can-use-a-bounded-provider-allowance.md)

## Context

A BYOK account can have a token allowance, a prepaid balance, an invoice, or a
combination of these. A usable account can lack a readable balance or settled
charge API. The provider can still enforce its product plan and accept or
decline the request. Using financial observability as a condition for ordinary
chat prevents functioning connections from serving the user.

A spending cap that the operator deliberately configures is a different
contract. Relavium owns the promise to enforce that cap before a request leaves.
The [billing admission reference](../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission)
owns the exact enforcements.

## Decision

For an otherwise authorized, non-strict BYOK operation with no configured
financial cap, an approved and supported route may send the request with the
normal credential, model, transport and egress checks. Use this rule for any
caller that already has authority for the selected deployment. Missing prices,
unavailable account telemetry, unknown settlement, and a reported account
balance of zero do not create a new pre-dispatch spending condition. The
provider handles the account allowance. Relavium adds no spending confirmation,
request allowance, aggregate token quota, or session expiry for this purpose.

Keep existing model context and output limits, cancellation, timeouts,
approval fences, withdrawals and the rules for fallback after an unknown
outcome. A new route, a saved credential, and the authority of an automation
caller still follow their existing approval paths. A known quota or credit
refusal is actionable account status. For an ambiguous response, preserve the
request's uncertain outcome and existing replay rules.

Keep existing strict-pricing and reservation rules for explicit monetary or
credit budgets and for policies that require qualified spending evidence.
Resolve these conditions for the actual invocation before choosing admission.
A balance, an estimate or a previous successful request cannot satisfy a
strict cap. Successful BYOK execution with unknown accounting retains
unknown or partial evidence. Confirmed usage, catalog-derived estimates and
provider-reported charges are separate facts. A confirmed zero appears as
zero. Missing evidence appears as unavailable or unverified as appropriate.

Show supported account facts in the provider's own unit, with their scope and
observation time. Report reset times only when the provider supplies them.
Keep balances and quota out of the model catalog. The catalog remains the
source for model identity, declared features and tariff references. Qualify
each documented account endpoint and response before exposing its values
through a reviewed credential binding. Reuse cached observations during
navigation. An unavailable account endpoint has a clear empty state, and
account reads never hold up ordinary chat.

This partially supersedes the uncapped admission rule in ADR-0188 on
acceptance. ADR-0207's additional session allowance would duplicate policy
already applied by the provider and add friction without establishing exact
spend. Treating a missing rate or balance as free would mislead the user and
invalidate strict caps.

## Consequences

### Positive

- A functioning connection can answer an ordinary request even when its account
  or cost data is incomplete.
- Users can inspect available quota, usage and cost evidence in the correct
  unit and see when the provider has not supplied it.
- Explicit spending limits continue to enforce the budget the operator chose.

### Negative

- Without an explicit budget, provider billing terms determine the charge. The
  usage view identifies estimated or unverified costs and exposes known quota
  refusals without inventing a balance.
- Account API and usage coverage varies by route. Exercise each qualified
  response shape with fixtures for available values, missing values, confirmed
  zero, quota refusal and ambiguous responses. Independently verify identical
  calls under an explicit cap still require an enforceable price before egress.
