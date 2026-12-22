# ADR-0252: Allow isolated Managed development during Product Phase 1

- **Status**: Accepted
- **Date**: 2026-12-19
- **Decision owner**: Relavium product owner
- **Related**: [ADR-0008](0008-local-first-phase-1-cloud-phase-2.md), [ADR-0012](0012-managed-inference-dual-mode.md), [ADR-0015](0015-managed-mode-data-handling-and-compliance.md), [Phase 5 review summary](../roadmap/phases/phase-5-managed-inference.md#review-evidence) (Portal evidence is private to `relavium-portal`)

> Amended 2026-12-20: the links for Option A and the private Portal
> records now point to the [decision below](#decision) and the
> [Phase 5 evidence summary](../roadmap/phases/phase-5-managed-inference.md#review-evidence).
> The decision, owner and entry conditions are unchanged.

> Amended 2026-12-20: this clarification names Option A in the decision
> and points to separate public summaries for each entry condition.
> It removes a private citation without changing either condition.

## Context

The order in ADR-0008 and the “not built” provisions of ADR-0012 and ADR-0015 prevent even disconnected work on the individual pilot. The owner is pursuing seller, payment and provider agreements in parallel. We can verify client compatibility, user journeys and accounting examples without operating a service.

## Decision

**Option A — isolated development during Product Phase 1.** Amend only the start condition for isolated build phase 5 work. Allow Portal foundations, private client and Catalog fixtures and simulations under [P00-08](../roadmap/phases/phase-5-managed-inference.md#p00-08-isolated-development). Use synthetic identities, data and balances, test credentials with no external authority, local services and controlled CI. Keep real integrations absent or unreachable. Never publish this path in a client or official feed. Preserve local BYOK, the provider seam, the current CLI priority and the existing ADR process.

The original gates apply **before building or connecting a real Managed integration**, including provider or merchant test accounts and staging. Require reviewed evidence of Product Phase 1 shipping and field use, R1 for the intended routes, merchant and processing controls, reconciliation of shared decisions and explicit owner authority at [P00-07](../roadmap/phases/phase-5-managed-inference.md#p00-07-real-integration). No customer data, provider keys, external dispatch, real balances, purchases or public distribution follow from Option A. Live payment and pilot opening retain separate decisions. Phase 6 sequencing is unchanged.

Waiting for every agreement before starting would defer compatibility feedback. Enabling a real route behind a flag would expose data and spend before review. Disconnected tests provide earlier feedback with a bounded cost and no dependence on a vendor account.

## Consequences

### Positive

- The three repositories can test compatible examples independently. The product stays usable offline and the CLI release schedule is unchanged.

### Negative

- A simulator can diverge from the agreed service. Keep scope and revision on each result and repeat affected checks against approved integrations before relying on them. [ADR-0251](0251-align-managed-clients-and-account-ownership.md) remains proposed.
- If isolation breaks or the decision is withdrawn, stop affected work, disable the path, invalidate dependent results and return to the previous local baseline. Reassess scope before resuming.

> Amended 2026-12-22: The three repositories in Consequences are Relavium, relavium-portal and relavium-catalog. This clarification does not settle the [proposed ownership split](0251-align-managed-clients-and-account-ownership.md).
