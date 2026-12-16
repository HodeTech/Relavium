# ADR-0227: Use provider evidence for interactive catalog models

- **Status**: Accepted
- **Date**: 2026-12-15
- **Related**: [Provider identity](0186-provider-identities-resolve-to-approved-routes.md), [signed publication](0187-model-catalog-is-independently-published-and-verified.md), [spend](0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [profile selection](0210-bind-each-plan-entry-to-its-selected-deployment.md), [send once](0211-send-once-and-recover-by-operation-outcome.md), [operator intent](0212-preserve-operator-intent-across-provider-refreshes.md), [product constraints](../product-constraints.md), [architectural principles](../standards/architectural-principles.md), [MVP-9](../roadmap/phases/mvp-9.md)

> **Amended 2026-12-15 by [ADR-0228](0228-keep-interactive-model-support-on-the-chat-deployment.md).**
> Interactive support includes delegated chat turns on the root chat's
> exact reviewed deployment.

> Amended 2026-12-16. [ADR-0239](0239-allow-bounded-catalog-attempts-in-workflows.md) allows workflow agent nodes to use independently approved catalog connections.

## Context

The maintainer chose a zero-spend MVP qualification on 2026-12-15.
Requiring a paid function call and replay for every hosted model leaves
documented features inaccessible. A successful call on another host with
the same model name also cannot establish support. The public directory
and the signed distribution channel have different authority.

## Decision

Use reviewed provider documentation and first-party service observations
for the exact deployment in the packaged catalog. Let the operator use
the installed interactive protocol with those capabilities before a paid
test. Keep recorded round trips distinct from advertised support in the
catalog, CLI and verification reports. A transient service error leaves the
capability open. Missing paid evidence alone never means unsupported.

Apply this option to an operator-selected interactive chat and its tool
rounds. Show unconfirmed support when reviewing the model. An existing
explicit restriction survives refresh. Keep the existing evidence rules
for [drafting](0209-chat-drafting-can-use-a-qualified-catalog-connection.md),
background operations, unattended consumers and [account limits](0208-provider-account-limits-govern-uncapped-byok.md).

For the [supported protocols](../reference/shared-core/provider-protocol-profiles.md),
require an installed adapter for the operation and known request bounds.
Honor the declared wire behavior and explicit negative capabilities. Where
the protocol supports a standard feature and the provider is silent, allow
an attempt on a matching, approved interactive connection and show the lack
of confirmation. Keep optional serialization controls separate from the
ability to receive function calls. Do not invent numeric limits, billing terms, a media
encoder, reasoning controls or server-side tools. Keep stricter requirements
for automated producers and paid diagnostics. Preserve explicit text-only
choices, account exclusions, recipient approval, private registrations,
retirements, tool permissions and user budgets. A provider refusal must
leave the user in control of the next request.

MVP-9 ships the reviewed offline setup data, the public browser and the
existing price floor. Verify the integration with public reads, local
fixtures, terminal exercises and recovery tests. The maintainer will
collect voluntary user feedback after release. Participant counts, paid
probes and an operating trial are outside the milestone's exit criteria.
The [signed update channel](../reference/shared-core/signed-model-catalog.md)
retains ADR-0187's activation conditions. Its root custody, trusted recovery
seed, price parity and operating evidence belong to enabling that channel.
The public directory can never install a destination, grant or tariff.

A mandatory paid test for each deployment would make feature availability
depend on project funding. Treating every catalog listing as operational
would conceal missing transports, provider refusals and account differences.
The evidence and operation checks above keep those distinctions visible.

## Consequences

### Positive

- Users can exercise supported provider features with their own approved
  accounts. A paid confirmation is independent evidence of interoperability.
- Public directory improvements can ship independently of automatic updates.

### Negative

- Documentation can diverge from a real service. Preserve exact failure
  classifications, avoid automatic replay after possible delivery and keep
  a path to update the reviewed evidence.
- Bundled definitions still require a client update. Keep offline behavior
  and the [recovery procedure](../runbooks/operate-the-model-catalog.md)
  until signed distribution is ready.
