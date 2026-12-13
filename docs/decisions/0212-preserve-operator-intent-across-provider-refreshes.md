# ADR-0212: Preserve operator intent across provider refreshes

- **Status**: Accepted
- **Date**: 2026-12-12
- **Related**: [ADR-0064](0064-live-model-catalog.md), [ADR-0146](0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md), [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [ADR-0186](0186-provider-identities-resolve-to-approved-routes.md), [ADR-0187](0187-model-catalog-is-independently-published-and-verified.md), [ADR-0193](0193-mcp-registration-and-default-agent-authority-are-separate.md), [ADR-0208](0208-provider-account-limits-govern-uncapped-byok.md), [ADR-0210](0210-bind-each-plan-entry-to-its-selected-deployment.md), [ADR-0211](0211-send-once-and-recover-by-operation-outcome.md), [architectural principles](../standards/architectural-principles.md)

## Context

A list refresh can move a different destination under Enter. A provider
can gain tool support after someone chose to work without tools. A newly
published name can match a private connection. A complete result filtered
to last week's catalog cannot answer every question about today's account.
All four changes can happen without a new user decision.

## Decision

**Allow refresh to update facts. Only an operator action can select a
different recipient, expand an explicit restriction or adopt a catalog
connection.** Bind confirmation to the rendered choice and its material
facts. Preserve focus through harmless reorder. A disappearing choice
leaves a non-actionable explanation. Text-only use is an explicit
restriction for the current conversation and its continuations. It grants
nothing when removed.

Retain the origin of each connection and the evidence domain of each
account observation. Allocate refresh order durably per binding. A complete
response can exclude an ID only within proven coverage. Retain the narrow
Anthropic presentation and availability rule in ADR-0064. Independent
private and managed names follow the [catalog ownership policy](../roadmap/phases/mvp-9/catalog-delivery.md#ownership-and-effective-changes).

For the redesigned first run, replace only the automatic native starter
generation in section 6 of ADR-0146 with a disclosed save, optional approved
discovery and a separate deliberate generation on an active committed
binding. A pending replacement cannot be tested before its swap. Retain its protected
input, timing, mask, cancellation and draft guarantees. Keep the existing
first-run behavior until the diagnostic path
is qualified. The [target journey](../roadmap/phases/mvp-9/provider-model-journeys.md#first-use)
and [current CLI reference](../reference/cli/provider-and-model-management.md)
describe different stages.

Choosing the next available row makes keyboard input timing-dependent.
Reconfirming every metadata refresh makes normal navigation cumbersome.
Binding the action to material facts keeps harmless edits cheap. Inferring
a user's intended tool access from current capabilities would silently
widen it. A mandatory paid starter check tests the wrong scope when the
account serves a different deployment.

## Consequences

### Positive

- Search can stay responsive during updates while the chosen recipient
  and chat restrictions remain predictable.
- A person can retain a valid connection when one test model is unavailable.

### Negative

- Setup can finish with unverified facts. Label each state and keep the
  matching repair accessible without revisiting successful steps.
- More provenance and ordering information requires compatible storage.
  Keep old filtered results conservative and bound retained data.
