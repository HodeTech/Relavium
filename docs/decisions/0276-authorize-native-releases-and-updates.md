# ADR-0276: Authorize native releases and updates separately from npm

- **Status**: Accepted
- **Date**: 2026-12-27
- **Related**: [ADR-0274](0274-check-and-stage-cli-updates-by-user-choice.md) (supersedes), [platform packages](0275-install-a-private-cli-runtime-per-platform.md), [local first](../product-constraints.md#local-first-in-phase-1), [dependencies](../standards/architectural-principles.md#9-build-in-house-minimize-third-party-dependencies)
- **Amends**: [ADR-0121](0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md), [ADR-0272](0272-scope-push-checks-to-content-changes.md)

## Context

This supersedes ADR-0274 because registry signatures alone cannot select
fresh platform packages or withdraw one platform independently. The npm
path remains available. An installed client trusts its embedded root. Website or storage
access alone cannot authorize updates. A first install by shell still
trusts the website over TLS. Offer an independent publisher check.

## Decision

Use Cloudflare R2 Standard for immutable targets and separate signed
metadata. Use The Update Framework with an embedded root, offline root
quorum, distinct release and freshness signers and a persistent client
trust store. Use maintained TUF implementations for verification and
publishing, platform TLS and a locked HTTP client for bounded downloads.
Use a supported S3 client for restricted object writes. This decision
defines the architecture. Require a named dependency decision before
importing any new client. Reject a custom
signature format because it would also have to solve rotation, rollback
and expiry. A GitHub latest-release redirect cannot authenticate the
recommended patch per supported line. Keep GitHub for review and notes.

Retain every npm admission rule, including the custody sunset. A native
release additionally binds the approved target list, original npm archive,
source, attempt, final signed bytes and platform evidence. Test the signed
archives without signing rights. Verify immutable uploads before the npm
publication. Verify npm before publishing versioned metadata and conditionally
replace the timestamp last. Reconcile uncertain writes before continuing.
Treat executable installers and trust pins as code for CI. A content check
or a rehearsal can never authorize publication.

Retain the [npm controls](0274-check-and-stage-cli-updates-by-user-choice.md)
for existing installations. Verify identity, version and integrity with
the pinned registry key and bind integrity to the staged lock before the
SQLite rebuild. Switch only a verified owned launcher. Never fall back
between sources on failure. Permit explicit local recovery only to a
verified, unwithdrawn previous version with proven data read/write compatibility.
Start native updates in Manual with separate consent and cached results. Permit unattended changes
only for a compatible patch on the running line. Hold migration when writer
exclusion, backup or compatibility is uncertain. Never start network activity
to open an installed version. Keep installation independent of account,
provider and project settings. Follow the [release procedure](../runbooks/release-a-surface.md).

## Consequences

### Positive

- The operator can withdraw a recommendation without modifying an archive.
- An offline installation remains usable when metadata expires.

### Negative

- Two channels can diverge after partial publication. Keep a journal, retain
  the original bytes and require reconciliation before resuming.
- Signing operations require independent custody, a tested restore copy
  and regular renewal. Keep native publication disabled until operators
  qualify these controls and the [rollout gates](../roadmap/phases/cli-native-distribution.md#rollout-and-stop-conditions).
