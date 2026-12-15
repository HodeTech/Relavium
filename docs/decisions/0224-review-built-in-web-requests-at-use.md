# ADR-0224: Review built-in Web requests at use

- **Status**: Accepted
- **Date**: 2026-12-14
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [MVP-7](../roadmap/phases/mvp-7.md), [Auto](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [Settings](0223-separate-configuration-from-effective-access-in-the-cli.md)

> **Amended 2026-12-15 by [ADR-0226](0226-make-web-turn-limits-optional.md).**
> Auto version 6 covers optional Web limits.

## Context

The maintainer tried to summarize a public URL on the normal CLI. The
model had no tool and returned a description from memory. Rebuilding a
second binary, extending the operator HTTP list, approving each origin
and restarting also interrupted research on newly discovered pages.

## Decision

The maintainer authorizes one ordinary development build for validation.
Include the implemented page, search, authored HTTP and network MCP
profiles, including supported public HTTPS Bearer and keyed Auto.
Remove the private build. Record actual platform and service results
separately. This decision supplies no release evidence or personal keys.
Amend [ADR-0218](0218-isolate-search-credentials-and-journal-account-tests.md)
for maintainer validation. Exercise unattended keychain reads on the
development build with a personally selected account. Missing, locked
or changed credentials still stop the request. A native prompt or hang
is a failed trial. Apply the same development exception and publication
requirement to Bearer credentials on supported HTTPS transports.
Require real store evidence before publication.

Amend the built-in interactive chat path of [ADR-0215](0215-offer-account-free-search-through-one-selected-route.md),
[ADR-0216](0216-run-enabled-web-and-mcp-tools-without-auto-prompts.md),
[ADR-0217](0217-bind-chat-network-access-to-the-reviewed-request.md) and
[ADR-0219](0219-read-static-pages-as-bounded-live-evidence.md).
Offer public HTTPS page GET and anonymous Exa search on demand for a
capability without a prior project decision, including on resume of a
recognized built-in chat. Give each capability an independent, durable
Off choice. Missing proof, withdrawal, an empty restricted list or a
retired destination never restores the default. Bind each request to its exact validated input, project,
current model recipients, mode and turn. Connect to the fixed Exa MCP
endpoint only after admission. Check the live tool identity and schema,
supply only the reviewed phrase and fixed result count, and close the
client. This is a host-owned adapter. It never consults a registration
to choose its endpoint or borrows a saved server key. A selected guided
attachment still requires its own Auto grant. Preserve a user's explicit route, withdrawals and prior restricted
page choices. No fallback on errors. Keep the personal API opt-in.

Ask and Accept Edits show a once-only card. Extend [Plan](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md)
only to reviewed host-owned research reads, including a selected
billable API search with an explicit cost warning. Keep all other Plan
restrictions, including independently registered servers.
Interactive Auto with current risk acceptance can perform routine public
research without prompting. Use deterministic local checks to stop
unsafe destinations and secret-shaped inputs and ask the person about
riskier requests. A routine phrase or documentation path passes in Auto.
Show a private once-only card with a reason for a query-bearing URL,
nonstandard port or action-like link. Block secret-shaped or invalid
inputs, expired decisions and exhausted turns without a card.
A second model would receive the content, incur cost
and introduce another failure path. Keep the command reviewer scoped to
commands. A model cannot authorize a rejected destination. Increase
the Auto disclosure version for the expanded authority.

Do not turn a URL into a persistent global permission. Keep
[authored HTTP](0112-chat-network-grants-and-onboarding-state-are-operator-owned.md)
on its separate ceiling. Keep [registered tools](0193-mcp-registration-and-default-agent-authority-are-separate.md)
bound to their live attachments and exact Auto choices. Registration
alone cannot authorize arbitrary remote changes. Preserve the existing
transport controls, per-turn limits, evidence rules, withdrawal at native
entry, one-shot exclusions and automatic-delivery isolation.

## Consequences

### Positive

- A public page can be read on the first question. Search works without
  an account, a per-site ceremony or an eager connection on a fresh launch.
- People can check the specific data and recipients before a send.
  Existing credentials and selected MCP servers retain their custody.

### Negative

- Auto can disclose a phrase, path or query to another party. Explain
  that scope at acceptance, allow withdrawal and retain the hard limits.
- Lazy discovery adds latency to a search. Bound its lifetime, check
  the offered schema on every connection and report failures honestly.
- The ordinary build can expose untested platform combinations. Track
  real credential, provider and packaging checks in the [qualification record](../roadmap/phases/mvp-7/results.md).
