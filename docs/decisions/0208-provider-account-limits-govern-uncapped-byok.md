# ADR-0208: Provider account limits govern uncapped BYOK

- **Status**: Accepted
- **Date**: 2026-12-07
- **Related**: [ADR-0104](0104-unknown-provider-usage-is-durable-cost-uncertainty.md), [ADR-0186](0186-provider-identities-resolve-to-approved-routes.md), [ADR-0187](0187-model-catalog-is-independently-published-and-verified.md), [ADR-0188](0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [ADR-0207](0207-personal-chats-can-use-a-bounded-provider-allowance.md)

## Context

A BYOK account can have a token allowance, a prepaid balance, an invoice, or a
combination of these. A usable account can lack a readable balance or settled
charge API. The provider can still enforce its product plan and accept or
decline the request. Conditioning an otherwise authorized request on
financial observability prevents functioning connections from serving the user.

A spending cap that the operator deliberately configures is a different
contract. Relavium owns the promise to enforce that cap before a request leaves.
The [billing admission reference](../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission)
owns the exact enforcements.

## Decision

For an authorized, non-strict BYOK operation with no configured financial cap,
an approved route with a protocol profile qualified for the operation may send
the request through the normal credential, model, transport, request-bound and
egress checks. Authority requires an approved provider/model deployment, an
active reviewed credential binding, and a person or automation caller with
existing authority for that deployment. Workflows, delegation, fallback and
chat modes use their existing deployment approval paths.

The provider's plan, allowance and billing terms govern whether the request is
accepted. Missing prices, unavailable account telemetry, unknown settlement
and a reported balance of zero remain observations or warnings. The uncapped
case adds no spending confirmation, request allowance, aggregate token quota
or session expiry. A configured financial cap or strict policy still refuses
unbounded spending before egress.

Keep existing model context and output limits, cancellation, timeouts,
approval fences, withdrawals and the rules for fallback after an unknown
outcome. A new route, a newly saved or rotated credential, and the authority of
an automation caller still follow their existing approval paths. A confirmed
provider quota or credit refusal gives an applicable account remedy, such as
adding credit, waiting for a reported reset or choosing another route. A
cached observation provides a warning. An ambiguous response retains its
uncertain outcome and follows existing replay rules.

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
account reads stay off the request path. On first use of a new approved route
or credential, surface unverified billing in the connection or usage view
without requiring the user to dismiss a warning.

This ADR amends the uncapped admission rule in ADR-0188. The reservation,
settlement, basis, strict-cap and credit rules stand. ADR-0207 is withdrawn.
Its additional session allowance would duplicate policy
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
