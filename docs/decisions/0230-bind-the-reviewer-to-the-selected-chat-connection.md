# ADR-0230: Bind the reviewer to the selected chat connection

- **Status**: Accepted
- **Date**: 2026-12-16
- **Related**: [Auto review](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md), [deployment identity](0210-bind-each-plan-entry-to-its-selected-deployment.md), [interactive support](0228-keep-interactive-model-support-on-the-chat-deployment.md), [product constraints](../product-constraints.md)

## Context

An operator who enables review expects a separate call to the model they
selected. A list of built-in provider names excluded even the operator's own
catalog connection. A catalog signature establishes provenance of setup
data. It cannot establish which connection the operator chose.

## Decision

Extend the session-model option of [reviewer settings](../reference/contracts/config-spec.md#reviewer)
to a live operator-selected chat connection, including an approved deployment
or an explicitly bound custom endpoint, including a keyless local server. Use the same model, route and account
for that call. Keep a separately configured model subject to independent
qualification on the same official provider. Never silently substitute a model.

Keep the [Auto policy](../reference/cli/command-permissions.md), isolated
prompt, strict verdict parser, deadline and one attempt. Drop previously
typed words on a model, account or route change while carrying denials, counts and breaker
state. Missing identity, a changed connection or an unusable response leaves
the decision to the person. A repository cannot select a review recipient.

Apply interactive billing only to the exact primary deployment's reviewer.
Retain operator limits, strict pricing, cost reporting and route withdrawal
checks. Missing price metadata alone need not disable an uncapped chat.
Prefer off, then the lowest verified effort. Omit unsupported controls.
Allow up to 64 output tokens, or up to 512 with required reasoning. A reasoning-only or truncated reply cannot approve.

Treating all models at a matching URL as interchangeable would also
authorize changed accounts. Requiring new provider-specific approval code
would duplicate the existing route checks.

## Consequences

### Positive

- The reviewer can use the selected model without a second provider setup.

### Negative

- Another request may incur charges, including reasoning tokens. Disclose
  the call, apply the session limits and keep unknown usage visible.
- An operator-selected endpoint can make a bad recommendation. Retain
  the narrow approval scope, manual fallback, shadow mode and off switch.
  Eligibility gives no claim of measured reviewer quality.
