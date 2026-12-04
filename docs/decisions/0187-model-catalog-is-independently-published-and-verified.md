# ADR-0187: The model catalog is independently published and verified

- **Status**: Proposed
- **Date**: 2026-12-04
- **Related**: ADR-0071, [ADR-0072](0072-model-metadata-in-the-db-behind-a-generated-offline-floor.md), [ADR-0186](0186-provider-identities-resolve-to-approved-routes.md), [ADR-0188](0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [MVP-9](../roadmap/phases/mvp-9.md).

## Context

The generated offline pricing floor and additive refresh protect existing rates
from a remote change. They also prevent new price and model facts for existing
providers from reaching a compatible binary without a release. The maintainer
directed that data for all supported providers be managed from one source.
Moving updates outside releases puts provider and billing facts into an ongoing
operational and security boundary.

## Decision

Publish Relavium's reviewed public catalog as signed data on a stable origin.
Generate both the client's verified offline seed and later compatible data
updates from the same publication line. Use one canonical schema, first-party
evidence, review rules and a separate publication trust chain. Restrict upstream
catalogs to inputs in curation and drift proposals. Use an authenticated,
versioned, atomic last known good install with expiry, rollback and revocation
policy. Root authorization is offline and thresholded. Production publication
uses a qualified signing service and protected owners. The proposed v1 format
uses DSSE pre-authentication encoding and the platform's Ed25519 and SHA-256
operations. Verify the signing store and the client verifier over identical
fixtures before promotion. A change to the signature profile or a new runtime
dependency requires its own review.

Hosts can update in the background in interactive contexts after disclosure
and with an off switch. Explicit opt-outs are preserved. CI and headless runs
use local state by default. Install, pin, mirror, offline import and recovery
all pass through the same trust policy. A data feed never activates a credential
or arranges its own network destination. The [catalog reference](../reference/shared-core/signed-model-catalog.md)
owns serialization, thresholds, operations and validation.

On acceptance this replaces ADR-0071's upstream-client, shipped-floor and
default/append-only refresh decisions and ADR-0072's catalog-mirror authority
and pinned rate clauses where they conflict. Their original bodies record the
previous runtime. The adopted supersession records will identify surviving
requirements including evidence, bounded fetching and host-side admission.

Considered keeping the binary as the primary rate authority, consuming an
upstream public catalog directly and maintaining a signed static Relavium
catalog. The binary couples rate correction to releases. Direct consumption
leaves release, trust and spending policy dependent on upstream behavior. A
reviewed static feed gives Relavium control and supports offline qualification.
The proposed verifier and custody process must demonstrate rotational recovery
before stable activation.

## Consequences

### Positive

- A compatible client can learn new models and rate corrections across all supported providers via one update path.
- Local operation, static hosting, explicit CI and audited recovery share a verified artifact.

### Negative

- Operations need sustained ownership, licensed source evidence and an incident path. Qualify a manual signed publication path while measuring automation.
- The trust chain and durable installer need rotation, revocation and failure evidence before enabling unattended checks.
