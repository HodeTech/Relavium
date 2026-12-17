# ADR-0239: Allow bounded catalog attempts in workflow agent nodes

- **Status**: Accepted
- **Date**: 2026-12-16
- **Related**: [Account limits](0208-provider-account-limits-govern-uncapped-byok.md), [deployment identity](0210-bind-each-plan-entry-to-its-selected-deployment.md), [interactive attempts](0227-use-provider-evidence-for-interactive-catalog-models.md), [chat workers](0228-keep-interactive-model-support-on-the-chat-deployment.md), [product constraints](../product-constraints.md), [local-first routing](../standards/architectural-principles.md#3-local-first-by-default)

## Context

A personal catalog connection can support a bounded text request even
when the provider omits a numeric output limit or a paid tool round trip
has never been observed. A workflow using that same protocol could be
refused before dispatch, even on a tool-free agent node. For example,
SubQ Savant 1.4 publishes a context window without a numeric output limit.

## Decision

Extend ADR-0227 to text requests by agent nodes of a user-invoked workflow,
including inline execution, Home, `relavium run` (also with `--json`) and
gate or budget resumes. Text requests include supported structured output
and permitted tool rounds. Media stays on its existing path. Amend ADR-0228's
workflow exclusion only for this independent route. Each plan entry,
including a fallback, needs its own currently approved personal keychain
connection matching the packaged public deployment and installed protocol.
Check the engine's run and node identity at dispatch. An inline session ID
attributes charges to the parent. It grants no model or tool access.

Use the same bounded request controls, account exclusions, explicit capability
denials, retirement, catalog withdrawal and connection checks as interactive
attempts. Keep the workflow's tool policy. A client output bound describes
the request only. Preserve unverified costs and refuse an unpriced attempt
under a monetary cap, credit cap or verified-price requirement.

Keep the rules for chat workers, review, auxiliary generation, drafting,
diagnostics, operator policies and non-interactive chat. Inheriting the
parent chat's approval would let unrelated workflow models use it. Adding
a model-specific limit would misrepresent the provider's evidence.

## Consequences

### Positive

- The same reviewed text operation can run in chat and a workflow without
  a second setup or a paid qualification call.

### Negative

- An attempted operation can fail at the provider and can incur charges.
  An inline agent can send data to a different previously approved
  account without a saved-workflow launch screen.
  Preserve the workflow outcome and usage evidence. Show failed and refused
  runs as errors even when the host returned a well-formed result.
