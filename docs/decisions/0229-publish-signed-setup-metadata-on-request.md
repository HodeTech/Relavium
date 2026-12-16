# ADR-0229: Publish signed setup metadata on request

- **Status**: Accepted
- **Date**: 2026-12-15
- **Partially supersedes**: [ADR-0187](0187-model-catalog-is-independently-published-and-verified.md) for the activation order only.
- **Related**: [Provider evidence](0227-use-provider-evidence-for-interactive-catalog-models.md), [delegated chat](0228-keep-interactive-model-support-on-the-chat-deployment.md), [spend](0188-model-spend-uses-the-approved-route-and-records-its-basis.md)

## Context

Provider setup has a reviewed public selection. The draft also contains
unpublished models and incomplete prices. Replacing the native offline
inventory with this draft would lose coverage. The maintainer approved
a first manual stable release and single-operator custody on 2026-12-15.

## Decision

Publish a separate signed generation for model and connection metadata
before the full seed transition. For the first release require exact
agreement with the reviewed client setup and the public selection. Exclude
draft-only records and price rows. Reject signed prices under this client
profile, including on offline import. The native inventory, bundled prices,
operator overrides and strict spend checks remain in force. Identical
definitions retain the bundled capabilities. Changed definitions still
require independent checks and connection approval. Honor signed withdrawals.

Embed three stable public roots in the client. Two distinct roots authorize
a time-limited publisher. Keep all private keys outside both repositories,
CI and the serving host. The approved restricted mode uses separately
encrypted keys and separate Keychain entries under one operator. A compromise
of that operator's unlocked machine can compromise the threshold. Keep
independent offline backups and use a trusted client release if root trust
is lost. The public directory and staging keys cannot establish stable trust.

A fresh home uses local data. Only an explicit update or offline import
installs a generation. Keep scheduled downloads disabled. Verify immutable
objects before publishing the keys pointer, then publish the manifest last.
Test both paths using isolated homes. Renew before expiry with a higher
sequence. Keep the existing rollback, freshness, mirror and incident rules.

## Consequences

Manual updates can ship while full seed, rate and automatic refresh
qualification continue separately. Waiting for full coverage would delay
reviewed metadata. Trusting the unsigned browser export would bypass
the release signature and replay checks.
