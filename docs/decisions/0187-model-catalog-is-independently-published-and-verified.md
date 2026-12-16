# ADR-0187: The model catalog is separately published and verified

- **Status**: Accepted
- **Date**: 2026-12-04
- **Related**: [ADR-0028](0028-workflow-resource-governance.md), [ADR-0071](README.md#adr-0071), [ADR-0072](0072-model-metadata-in-the-db-behind-a-generated-offline-floor.md), [ADR-0104](0104-unknown-provider-usage-is-durable-cost-uncertainty.md), [ADR-0186](0186-provider-identities-resolve-to-approved-routes.md), [ADR-0188](0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [product constraints](../product-constraints.md), [MVP-9](../roadmap/phases/mvp-9.md).
- **Partially supersedes**: ADR-0071 §§1, 3, 4, 4a, 8 and 9 and ADR-0072 points 1–3 and 5–7, to the extent specified below.

> **Accepted 2026-12-06.** Adopt the publication and migration policy below.
> Activation requires the implementation and operational acceptance evidence.

> **Activation order amended 2026-12-15 by [ADR-0229](0229-publish-signed-setup-metadata-on-request.md).**
> Manual setup metadata can precede full seed migration.

## Context

The current snapshot pins a shipped model's price and wire behavior to a
reviewed binary release. Additive runtime refresh can introduce priced models
outside the snapshot, and the database can refresh informational fields for
shipped models. One reviewed publication line will let Relavium correct shipped
metadata and prices independently of binary updates while preserving the
operator's control and a usable local baseline.

## Decision

Publish signed data for the four built-in providers and qualified additions
from a separate Relavium-owned publication repository. The publisher owns
reviewed source records, evidence and promotion. The main Relavium repository
owns the runtime schema and its versions. Publisher CI consumes the exact
versioned schema artifact exported by Relavium and verifies compatibility
with its shared contract fixtures. Upstream sources supply attributable
curation proposals. The local-first CLI starts from an embedded verified seed
and treats catalog downloading as optional.

**Offline floor and operator intent.** The embedded seed is the terminal
offline baseline. It covers the complete shipped model set and prices all
shipped metered models on their qualified routes. Fresh and offline homes,
empty or torn databases, and rejected candidates retain that baseline when
its trust permits use. Required prices cannot silently disappear. Known
revocation or an invalid baseline refuses affected new metered work before
egress. Preserve visible divergence and applicable operator rates subject to
organization policy, then organization rates, then admitted catalog rates.
Keep operator aliases, visibility, manual models, negotiated rates and
reviewed custom-route bindings through installation. Account availability
continues to come from provider discovery. The
[field authority contract](../reference/shared-core/provider-and-model-resolution.md#resolution-by-field)
and [ADR-0188](0188-model-spend-uses-the-approved-route-and-records-its-basis.md)
own resolution and spend semantics.

**Trust and activation.** Each client ships out-of-band public root pins for
its channel. Root signatures authorize short-lived publishers. The stable
policy is two distinct signatures from three offline root keys, with staging
trust and publisher custody separate. Assign independent stable custodians or
obtain explicit approval for a restricted operating mode before promotion.
A replaced or lost root trust threshold requires a trusted client release.
Recover from a compromised publisher using root-authorized revocation and a
new epoch. Use platform cryptography in the host and a qualified production
signer. Validate both against shared fixtures. Review new build dependencies
as well as runtime dependencies and signature policy changes.

**Refresh and egress.** Once qualified, interactive Home and chat default to
catalog refresh mode `auto` after the one-time Settings → Catalog disclosure
has been acknowledged. The background operation can check, verify and install
a complete eligible generation using the same gates as a manual update.
`[catalog].refresh = "off"` persists the opt-out. CI and headless use local data
by default. Only an explicit operator `always` setting extends the scheduled
policy to headless runs. Keep automatic network checks disabled until the
stable publisher, privacy controls, rotation, recovery and client security
acceptance are qualified. The host owns anonymous HTTPS GETs, bounded input,
TLS verification and redirect refusal. It sends no keys, user data or telemetry.
An operator or organization may admit a mirror through the existing SSRF
primitive. The catalog can propose a provider route for distinct operator
approval, and may suspend curated routes under its scoped policy. Built-in
catalog removal is advisory. Catalog data grants no credentials and supplies
no authority over the catalog fetch destination. This design is recorded in
the [closed egress inventory](../standards/security-review.md#signed-catalog-egress).
D64 security review gates activation, including the mirror and installer.

### Transition from existing decisions

| Earlier provision | Accepted disposition |
| --- | --- |
| ADR-0071 §§1, 3 and 4 | The signed publication supplies public metadata. Its embedded seed takes over the terminal offline floor from the generated snapshot. Verified generations may update reviewed shipped prices and wire facts under the new admission rules. Interactive refresh follows the gated policy above. |
| ADR-0071 §4a and §8 | Preserve the manual refresh axes and compatible reports. Route the catalog axis through the signed host fetch after cutover. Keep anonymous bounded validated reads and host ownership. Apply the mirror policy and refuse redirects. |
| ADR-0071 §9 and ADR-0072 point 5 | Move the human gate for shipped pricing and wire changes to the protected publication path. Retain live reasoning-effort conformance, request descriptors, effective price tier enforcement, source-backed lifecycle notices under §§6, 10–12, and attribution for qualified records. |
| ADR-0071 §5, §10 and §K7 | Keep the visible operator override, applicable full-input fallback for absent cache-read discounts, and refusal before egress for unpriceable strict work. ADR-0188 owns any extension to spend rules outside those invariants. |
| ADR-0072 points 1–3 and 6–7 | Keep legacy `model_metadata`, `catalog_meta` and file-cache reads under their existing gates until the first verified signed generation is admitted. Then signed generations and durable trust and price projections own public metadata. Preserve finite positive required metered rates, missing cache values, bounded fetches outside DB transactions and a shared validation boundary. Retire the legacy network fetch in V7. |
| ADR-0072 point 4 and operator overlays | Preserve reachability, visibility, account observations, user prices and historical receipts. Legacy metadata does not supply an independent price override after cutover. |

Migrate explicit legacy `auto_refresh = false` to `off` and explicit `true`
to `auto`. An absent preference takes the qualified interactive default after
disclosure. Preserve `models refresh --catalog` and its established machine
output during migration. The
[catalog reference](../reference/shared-core/signed-model-catalog.md) owns
serialization, trust validation, effective price admission, privacy and
operational acceptance. Its proposed pricing windows and thresholds retain
their ADR-0188 gate. Deployment and live qualification are separate from
design acceptance.

A binary-only price authority couples corrections to binary releases.
Direct upstream consumption couples release, trust and price authority to
upstream behavior. Separate signed static publication supports controlled
corrections, independently testable recovery and offline operation.

## Consequences

### Positive

- Compatible clients can learn curated metadata and rate corrections between releases.
- A single verified format supports local startup, CI, offline exchange and recovery.

### Negative

- Stable publication requires accountable operators, qualified source use
  and an incident path. Reviewed manual promotion is available while
  qualifying automation.
- The client needs proof of custody, rotation, revocation, cold offline pricing
  and partial-failure recovery before automatic distribution is enabled.
