# ADR-0218: Isolate search credentials and journal account tests

- **Status**: Accepted
- **Date**: 2026-12-13
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [ADR-0006](0006-os-keychain-for-api-keys.md), [ADR-0215](0215-offer-account-free-search-through-one-selected-route.md), [ADR-0217](0217-bind-chat-network-access-to-the-reviewed-request.md).

> Amended 2026-12-14: [ADR-0224](0224-review-built-in-web-requests-at-use.md) authorizes unattended keychain trials in the development build. Publication still requires evidence.

## Context

A person can save a search key once and decide separately which projects
may use it. Replacing the value in a fixed account would let an old
approval charge a different account. A keychain write and a local database
transaction can also fail independently. A single success flag would
hide an unused key or a change in billing authority.

Testing the account is optional. It can cost credits before a chat exists.
A session effect identity would require a fictitious turn, and a volatile
flag would disappear on interruption.

## Decision

Give every MVP-7 search key a fresh opaque account in an operator-specific
search service in the [OS keychain](../reference/desktop/keychain-and-secrets.md).
Keep the active revision and a check of its value inside that service.
Keep all reusable credential material there. No fallback through a legacy
account, provider, MCP registration or environment variable. A backend
without verified noninteractive access cannot participate in Auto.

Use the [private operator journal](../reference/shared-core/database-schema.md#mcp-authority-store--mvp-9)
and independent revision markers for the reviewed binding. Reuse its
exclusive admission claim across setup, selection, withdrawal and native
send. A separate settings file would leave a second writer outside that
claim. Bind the exact service profile and key generation. Each project
must select a replacement explicitly. Turning off one project leaves the
shared key intact. Before replacement or removal show a count of affected
projects without paths or names. Compare the underlying set and revisions
under the claim. Any change requires fresh review and an empty input.
Local display reads metadata alone.

Record a recoverable intent before writing a new key. Verify custody
and the active or withdrawn keychain marker before publishing the
binding. Delete only proven retired, unreferenced values in the original
service. Keep a way to finish or discard an interrupted change, including
after a failed delete. Never infer an active binding from a keychain
entry alone or reactivate an older generation after a partial write.

At every admission, including an account test, compare the active
keychain marker with the approved binding before resolving the key.
Check the exact value for that send against the reviewed generation
and its private verification data. An unavailable backend blocks that
call. Observed loss or replacement retires the verification and affected
selections until fresh review.

Journal a confirmed account test as its own management operation under a
fresh identity in the same private store. One confirmation covers one
send. Persist preparation first and compare the reviewed revision at
admission. Cancellation closes admission. Separate a proven stop before
send from a possible charge. Keep unresolved attempts visible on reopen,
including after a crash or failed settlement. Never replay a test.

Order attempts by journal revision. Settle once for the matching attempt.
A cancelled or late response may settle its own attempt but cannot
publish verification or update a different screen. Retain the last
dated verification for its binding.
Record outcomes without requests, credentials, response data or model
identity. A test grants no access. Chat calls continue to use the
[effect journal](../reference/shared-core/effect-journal.md).
Keep live setup, test, offer and dispatch behind independent profile
qualification. Preserve local repair and withdrawal.

## Consequences

### Positive

- A restored settings record alone cannot redirect a project to a new key.
- The person can distinguish saving a key, checking the account and
  authorizing a project. No step requires an automatic search.

### Negative

- Keychain and journal failures add repair states. Keep removal available
  independently of model eligibility and surface incomplete cleanup.
- An unconfirmed outcome can outlive a successful request. Display that
  uncertainty and require a fresh, deliberate decision before another test.
- Platforms require separate [qualification](../roadmap/phases/mvp-7/qualification.md).
  Keep unsupported profiles disabled and preserve local chat.
