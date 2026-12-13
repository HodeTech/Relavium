# ADR-0188: Model spend uses the approved route and records its basis

- **Status**: Accepted
- **Date**: 2026-12-04
- **Related**: [ADR-0028](0028-workflow-resource-governance.md), [ADR-0070](0070-durable-per-model-session-cost-attribution.md), [ADR-0071](README.md#adr-0071), [ADR-0097](0097-a-budget-approval-is-an-allowance-not-an-exemption.md), [ADR-0104](0104-unknown-provider-usage-is-durable-cost-uncertainty.md), [ADR-0186](0186-provider-identities-resolve-to-approved-routes.md), [ADR-0187](0187-model-catalog-is-independently-published-and-verified.md), [MVP-9](../roadmap/phases/mvp-9.md).

> **Accepted 2026-12-06.** Adopt the route-scoped spending and provenance policy below.
> Runtime enablement follows the staged qualification in the MVP-9 plan.

> **Amended 2026-12-07.** [ADR-0208](0208-provider-account-limits-govern-uncapped-byok.md)
> amends the uncapped admission rule below. The reservation, settlement, basis,
> strict-cap and credit rules stand. The historical body is preserved.

## Context

Model-only prices can associate an estimate with the wrong deployment. Discovery
does not establish the full bill. A signed catalog may legitimately change a
price, and catalog identity alone cannot reconstruct local overrides, delayed
reductions or the specific route used. A user seeking the first response must
see whether the selected route can run under the configured budget.

## Decision

Carry the approved deployment through estimation, allowance, reservation,
settlement and history. Compare effective dated rates over the supported meters
when installing catalog pricing. Apply conservative increases at their effective
time and review delayed declines. Preserve user-specified price intent subject
to the operator's constraints. A provider's own discovery payload can supply
evidence for review. It conveys no price authority on its own.

Billed quantities have explicit units. Support provider-scoped credit admission
with an enforceable cap and retained uncertainty. Refuse metered work with
unknown required pricing when a compatible cap is in effect. For an otherwise
uncapped non-strict run, admit only a separately authorized, bounded exception
under the same runtime paths. Approval never substitutes for a strict price
requirement. Persist effective basis and catalog lineage, keep accounting
unchanged for historical attempts, and re-evaluate future work at safe,
auditable boundaries. A known revocation can invalidate an old view for new
execution.

On acceptance this changes ADR-0071's unknown-price policy for newly admitted
routes and supplies new generation provenance under ADR-0070 and ADR-0097.
The [resolution reference](../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission)
owns runtime admission. The [catalog reference](../reference/shared-core/signed-model-catalog.md#effective-price-admission)
owns rate change policy.

Considered passing missing prices through based on selection, taking the largest
price across every source, and admitting a source-specific auditable price at
egress. The selection-only approach misses direct execution and fallback. A
global maximum can associate the wrong deployment and makes earned/user prices
ineffective. The route-qualified basis can be verified and settled consistently.

## Consequences

### Positive

- Users can distinguish an available model from one eligible for their configured budget.
- The run keeps the evidence needed to explain how its cost was calculated after catalog updates.

### Negative

- A legitimate decrease may appear pending and a missing rate may require user action. Show the reason beside the model.
- Price and usage migrations require independent fixtures for every execution path, including resume and media settlement.
