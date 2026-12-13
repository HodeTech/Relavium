# ADR-0186: Provider identities resolve to approved routes

- **Status**: Accepted
- **Date**: 2026-12-04
- **Related**: [ADR-0011](0011-internal-llm-abstraction.md), [ADR-0064](0064-live-model-catalog.md), [ADR-0065](0065-provider-economics-and-extensibility.md), [ADR-0108](0108-provider-headers-stay-gated-until-keychain-custody.md), [ADR-0187](0187-model-catalog-is-independently-published-and-verified.md), [ADR-0188](0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [MVP-9](../roadmap/phases/mvp-9.md), [product constraints](../product-constraints.md).

> **Accepted 2026-12-06.** Adopt the provider identity and route custody policy below.
> Runtime enablement follows the staged qualification in the MVP-9 plan.

## Context

The closed provider set makes a custom endpoint reuse an existing provider id.
Provider registration, model admission and credentials inherit the official
identity. Different deployments can offer the same model id at different prices.
A declaration can affect what leaves the machine and how a run is priced.
[ADR-0011](0011-internal-llm-abstraction.md) identifies this registry change
as follow-up work. Its owned provider seam and local-first architecture remain
the basis of the product.

## Decision

Open provider identity with a validated slug and runtime registration. Model
identity is qualified by provider. The endpoint and credential stay bound to a
reviewed route. Keep fixed built-in routing guardrails and allow additional
routes through a typed, data-only definition in TOML or restricted YAML. Share
the same admission logic across the wizard, catalog, local files and scripting.
Project proposals need operator adoption. Execute provider egress through the
existing host validation path and OS keychain.

Qualify the existing protocol families and a separate OpenAI Responses adapter.
Use reviewed, named API-key auth modes subject to the custody and migration
conditions in ADR-0108. Admit explicit external, loopback and organization
intranet routes under independently bounded policies. This includes local
providers through their HTTP APIs within the MVP. The product constraint will
be updated when this decision is accepted. Going from the restricted YAML parser
already in the repository to the CLI host adds a dependency edge and must retain
its parsing bounds. This decision proposes no new parser package.

On acceptance this changes the closed identity clauses of ADR-0011, ADR-0064
and ADR-0065. Existing keychain and outbound safeguards still govern execution.
The [resolution reference](../reference/shared-core/provider-and-model-resolution.md)
owns exact behavior and migration requirements.

Considered a closed set plus a single escape identity, a runtime plugin
registry and a typed data registry. The escape identity prevents coexistence
and adds one-off persistence rules. Runtime plugins expand the code trust
boundary. The data registry supports independently managed provider definitions
using tested protocol code.

## Consequences

### Positive

- An official provider, gateway and local instance can coexist with explicit recipient and pricing identities.
- CLI operations, diagnostics and offline configuration share the same data validation.

### Negative

- Migration touches durable contracts and budget paths. Ship compatible readers first and retain attributable history.
- Route approval, keychain updates and parser boundaries require an independent security sitting and exercised recovery.
