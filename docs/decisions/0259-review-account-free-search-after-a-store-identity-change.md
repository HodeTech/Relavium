# ADR-0259: Review account-free search after a store identity change

- **Status**: Accepted
- **Date**: 2026-12-21
- **Related**: [Local first](../standards/architectural-principles.md#3-local-first-by-default), [network decisions](0217-bind-chat-network-access-to-the-reviewed-request.md), [public Web](0224-review-built-in-web-requests-at-use.md), [MCP storage](../reference/shared-core/database-schema.md#mcp-authority-store--mvp-9)

> **Amended 2026-12-21 by [ADR-0261](0261-review-a-new-search-account-after-a-store-change.md).**
> A new account can be reviewed separately within the same recovery scope.

## Context

An interactive chat could use its model while both Search and page reads
were unavailable. Settings suggested checking local permissions. The
private journal passed SQLite integrity checks and had the expected file
modes, but the recorded physical identity differed. The host correctly
withheld its decisions. The user could neither see why nor make a new
account-free choice for the project.

## Decision

Keep the original journal closed on an identity mismatch. Only a verified
file with a well-formed identity from the supported schema can report this
specific condition. Other storage failures stay unavailable.

Allow the operator to make a fresh, explicit account-free Search decision
in the built-in Web review for this project. Scope its separate private
journal to the observed identity change. Use the existing verified storage,
project identity, independent decision marker, operator claim and revision
checks. No decision in this journal means review is required. Limit its
choices to account-free Exa and Off. Recheck the original store state at
confirmation and request admission. Keep the normal mode, recipient,
request, cost and withdrawal rules. Do not send or replay a query during
recovery.

Rebinding the original store could activate unrelated permissions. Removing
it could lose withdrawals and the record of paid accounts. An automatic
switch could disclose a phrase after the operator had turned Search off.
A separate explicit choice limits the change to the request the user reviewed.

## Consequences

### Positive

- The operator can search again without transferring MCP approvals,
  reading an old account key or losing prior decisions.
- A changed or repaired original store invalidates the recovery choice.
  The shared project marker protects against reviving a superseded route.

### Negative

- A further change of physical scope can require a new review. Show this
  in Settings and preserve earlier journals for recovery.
- Pages, personal search accounts and MCP attachments remain blocked by
  the original mismatch. Explain that limit in the review and keep local
  chat available.
