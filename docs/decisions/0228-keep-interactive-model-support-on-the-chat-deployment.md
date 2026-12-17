# ADR-0228: Keep interactive model support on the chat deployment

- **Status**: Accepted
- **Date**: 2026-12-15
- **Related**: [Specialists](0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md), [account limits](0208-provider-account-limits-govern-uncapped-byok.md), [deployment identity](0210-bind-each-plan-entry-to-its-selected-deployment.md), [worker receipts](0214-delegated-attempts-use-the-root-chat-ledger.md), [interactive catalog models](0227-use-provider-evidence-for-interactive-catalog-models.md), [product constraints](../product-constraints.md)

> Amended 2026-12-16. [ADR-0230](0230-bind-the-reviewer-to-the-selected-chat-connection.md) extends session-model review to the selected chat connection and isolates typed intent across switches.

> Amended 2026-12-16. [ADR-0239](0239-allow-bounded-catalog-attempts-in-workflows.md) allows workflow agent nodes to use independently approved catalog connections.

## Context

An interactive chat can use a reviewed model before a paid tool test or
publication of a numeric output limit. A specialist launched through a
chat tool could inherit that same model and fail before its first request.
The check treated the parent receipt owner as a reason to deny the call.
The error then directed the user to review prices and token limits.

## Decision

Include [delegated chat turns](../reference/contracts/delegation-io.md)
and their tool continuations on the root chat's exact reviewed deployment
in the interactive scope of ADR-0227. Carry the root selection through
nested delegation. Compare the actual provider, model, route and route
key on every attempt, including fallbacks. A different deployment still
needs its own independent qualification. On the selected deployment,
also require the original live connection binding. Replacing a key can
change the account without changing the route. Ask the user to reconnect
in that case. Report a scope refusal separately from a spending refusal.

Keep the [billing rules](../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission),
root usage ledger, worker limits, live connection checks and read-only
tool grants. Workflows, auxiliary requests, drafts and unattended callers
retain their existing rules. The selection supplies identity only.

Allowing every request charged to the chat would also cover inline
workflows and unrelated recipients. Requiring a price override for a
specialist would leave tool qualification unresolved and could encourage
an inaccurate rate.

## Consequences

### Positive

- A worker can use the same interactive capabilities without a second
  setup or a provider-specific exception.

### Negative

- A worker can incur additional charges even when the price is unknown.
  Keep unverified charges visible and enforce explicit spending policies
  before dispatch.
