# ADR-0251: Align Managed clients and account ownership

- **Status**: Proposed
- **Scope**: Product Phase 2 · Build Phase 5
- **Date**: 2026-12-19
- **Related**: [ADR-0012](0012-managed-inference-dual-mode.md), [ADR-0013](0013-managed-key-vault-and-pools.md), [ADR-0014](0014-managed-metering-quota-and-billing.md), [ADR-0015](0015-managed-mode-data-handling-and-compliance.md), [ADR-0150](0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md), [ADR-0188](0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [Public review summary](../roadmap/phases/phase-5-managed-inference.md#review-evidence)

> Amended 2026-12-20: the [R5-00 review](../roadmap/phases/phase-5-managed-inference.md#r5-00-reconcile-product-decisions)
> retains the commercial questions and ownership proposal. Private Portal
> sources and plan details remain in `relavium-portal`. Status is unchanged.

## Context

The former plan describes default routing, a single markup and quota ladder. The proposal covers selected offers, multiple sources of funding and different organization terms. Client choice, local budgets and billing evidence have to stay consistent. The Phase 6 plan also needs a decision on which services Portal would own.

## Decision

Proposed for review under R5-00. Amend the conflicting commercial and routing clauses on acceptance. Preserve the local engine, provider seam, R1, vault, privacy and reconciliation obligations. No change to prior ADR status is implied by this proposal.

| Existing provision | Proposed integration |
| --- | --- |
| 0012 and 0014 commercial examples | Retire the approximate 1.30× assumption. Review dated customer terms, available balances and explicit credit authority with the product owner at R5-00. |
| 0012 default routing and 0013 cross-provider resilience | Sign-in never authorizes inference. Require explicit model selection. Preserve compatible fallback only within approved policy, origin, data class and spend authority. An unresolved dispatch cannot move to another provider. |
| 0014 quota ladder | Distinguish usage notices, authorized continuation, technical queueing and the independent per-account daily safety control. Do not add an undisclosed daily product quota. Settle the anomaly response and review policy at R5-00. |
| 0012 caching | Use the measured policy in ADR-0150. Honor explicit off, compatible rates, approved retention, and consent. Account separately for reads and writes. |
| Product and cloud surfaces | Portal would own accounts, organizations, billing, entitlements, gateway and administration. Catalog would own the official technical definitions. Relavium would own selection and local execution. A later cloud execution surface would consume the same account and billing contracts. |

Keeping the old defaults would break explicit selection and misstate spend. Copying Portal prices into clients creates another authority. A versioned server decision and independently enforced local constraints allow updates without a client price fork.

## Consequences

### Positive

One customer account and one economic history survive client and offer updates. The host can refuse an unknown cost under a strict cap without learning private procurement rates.

### Negative

Publication and client admission must agree on eligible routes and the unit used for spending. Require compatible examples, stale-client refusal and a withdrawal drill. Keep the previous safe configuration for unaffected work.

## Acceptance boundary

[R5-00](../roadmap/phases/phase-5-managed-inference.md#r5-00-reconcile-product-decisions) must record the review, precise amended clauses, daily protection policy, route restrictions and live references. Until accepted or replaced, this proposal grants no exception to an Accepted ADR and authorizes no implementation.
