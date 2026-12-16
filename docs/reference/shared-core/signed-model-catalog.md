# Signed model catalog

- **Status**: Publication and trust policy accepted in ADR-0187. The [packaged integration](../../roadmap/phases/mvp-9/implementation-log.md#pr-108-merge-checkpoint-2026-12-16) is on `main`. The [manual setup profile](../../decisions/0229-publish-signed-setup-metadata-on-request.md) is live. Runtime billing decisions follow ADR-0188.
- **Related**: [Catalog publication decision](../../decisions/0187-model-catalog-is-independently-published-and-verified.md), [provider and model resolution](provider-and-model-resolution.md), [CLI experience](../cli/provider-and-model-management.md).

## Current stable scope

Only an explicit update or import installs signed model and connection data.
Three pins ship with the CLI. The manual profile rejects price rows, uses
no HTTP validators and leaves scheduled downloads disabled. The existing
native snapshot and operator prices still apply. Full seed and automatic
refresh requirements below remain prerequisites for those later transitions.

A verified manifest establishes a rollback floor and withdrawals independently
of object activation. Even if a setup object is rejected for carrying prices,
retain the authenticated floor and withdrawals. Never activate that object
or use its prices.

An exact match with a bundled provider preserves its reviewed interactive
features. Recheck retained adapters against current evidence. An explicit
capability denial overrides bundled hints and requires renewed review
when it narrows an approved definition. Filtering a withdrawn model cannot grant new features or remove
unrelated models. Before first installation, apply retained withdrawals to
the local setup even when a download fails. A lost active object or missing
trust anchor with retained signed records blocks dependent work. Check wall
clock rollback on this profile. The uptime continuity rule for price dwell
does not apply to setup-only records.

## Authority and publication

The [Relavium Catalog](../../glossary.md#relavium-catalog) is the versioned source of the public provider list, models,
lifecycle facts, limits, supported capabilities and dated rates for supported
deployments including the four built-ins. The seed is a verified catalog
generation bundled at client release, with its verified chain for cold offline
startup. It is the first locally known generation. The last known good view is
usable when the network is down, with applicable age and revocation rules.
The seed covers every shipped model and applicable price for every shipped
metered route. Fresh, offline, empty or torn homes and rejected candidates use
the authorized seed. Missing or revoked required facts refuse fresh metered
dispatch. Verify cold-start budget enforcement and preservation of operator
overrides and history. Operator data resolves under the [field authority table](provider-and-model-resolution.md#resolution-by-field).

The catalog repository owns human-readable provider definitions and model data
with dated evidence. The Relavium repo owns the runtime schema and its versions.
The publisher consumes the Relavium-generated, versioned schema artifact.
Run Relavium compatibility fixtures against the same version before signing. For every material fact retain the provider/deployment,
source, observed date and effective date, unit and review method. A display label
must attribute provider claims and distinguish domain control, adapter proof and
publication source. Domain control does not certify how the operator uses data.

| Publisher change | Review rule |
|---|---|
| Launch, capability or limit | Trust first-party API or dated public evidence for the specific deployment. Require tests and review. Establish drift coverage before permitting the narrowly scoped machine-evidenced rows to merge automatically. |
| Price increase | Require first-party evidence and unit, counter, effective-time and range checks. Automate only evidenced changes within the reviewed class and envelope. |
| Price decrease, multiplier/rate tier change, removal or billing-class change | Human review using effective-price diff and corroborated evidence. Keep dated prior facts. Keep lifecycle tombstones for history. |
| Endpoint, authentication, protocol, repository policy and publish code | Protected review by designated owners with exact affected route and a qualification report. Production signing operates on the protected ref. Data contributions cannot select the signer or change validation. |

Treat upstream catalogs and provider data as input to a drift proposal. Start with
permitted machine-readable APIs and human-verified price evidence. Automated
vendor-page ingestion, provider terms copies and reuse licenses require explicit
source qualification. Keep attribution from every imported upstream and publish
a public correction and removal procedure. Terminal and support output uses
bounded sanitized fields. No raw vendor payload becomes trusted copy.

An installed signed generation reserves its provider IDs in the operator
registry. Catalog activation records those claims with its trust checkpoint,
and local registration checks the claims in the draft write transaction.
Revalidating an earlier installation can backfill the claims from its verified
object. An unreadable selected generation suspends the affected catalog routes,
regardless of tariff source. Previously verified withdrawals still apply.
A generation installed before the provider scope was recorded must be
reverified before requests can rely on knowing which providers it covers.

A later reservation cannot take over an operator registration. An exact
operator origin and a loopback recipient or a host distinct from every
known public recipient preserve the original local binding. Compare the
bundled, active and selected definitions before filtering withdrawn rows.
A shared host, missing recipient evidence or unknown origin suspends the
affected collision for review. The public model list, prices and tool
evidence do not cross into the private registration. An unrelated private
name needs no catalog trust read. An explicit replacement under a reserved
name may retain existing destinations but cannot add or change recipients.

With an embedded channel profile, native resolution checks verified
provider, default-route and model withdrawals. Retained plan checks repeat
that decision. Account refresh checks the route before listing and filters
withdrawn models before publication. An unverifiable selected generation
stops native execution until verified again. Reviewed connections also
check current qualification inside the registry transaction immediately
before starting a new generation request.

## Publisher source and validation

Catalog source lives in a separate publication repository. Use
`providers/<provider>.toml` for definitions,
`models/<provider>/<opaque-file-id>.toml` for model and dated-rate records,
and `evidence/<id>.json` for attributable observations. Filenames use
reviewable stable ids or a digest, never a raw path derived from an upstream
model id. Metadata carries the real upstream id. Public evidence fields
are `id`, `provider`, `appliesTo`, `sourceUrl`, `retrievedAt`, `effectiveFrom`,
`method` (`provider_api`, `published_documentation`, `contract` or
`approved_manual`), and optional `sourceSha256`. External data may trigger
a drift alert. Rate admission requires traceable evidence for the deployment.

Keep a reviewed source allowlist with owner, collection method, public
redistribution decision and required attribution. Start with permitted
machine-readable APIs and human-reviewed public facts. Put automatic
collection from provider web pages behind an explicit per-source approval.
Publish factual identifiers, modeled limits and dated rates with attribution.
Store any private contract or account-specific proof in its authorized
location and keep only the safe evidence reference in review. Publish the
data license, required attributions, terms for contributions and the correction
contact before accepting public entries.

The build adds an explicit schema and artifact version, validates all
references and duplicates, normalizes source data, computes complete
effective price diffs, and produces deterministic bundle bytes and their
full digests before signing. Validate currency/per-unit conversions,
negative quantities, nonfinite rates, meter absence, interval overlaps,
lifecycle gaps, disappearing rows, unsupported route/profile and every
referenced evidence id. Fail on an unexplained provider or model deletion
or a partial source refresh. Price evidence and correction entries are
append-only. The common output remains independent of a user's active
models or credentials.

Export the publisher contract from a reviewed Relavium checkout with
`node tools/model-catalog/export-contract.mjs <new-output-directory>`.
The export includes the Draft 2020-12 schema, a standalone validator that
uses the client's exact record checks and positive and negative compatibility
cases. The command prints the SHA-256 of `contract.json`, which names and
hashes each artifact. Confer that digest separately through the approved
release record before using the contract in the publisher. The publisher
checks it before loading executable validation code, checks the schema
and cases, and records the contract digest alongside the validated bundle.

Provide a publisher check mode and a build mode over the same implementation
and checked-in fixtures. A drift job consumes permitted machine-readable
sources, computes candidate changes and opens a bounded reviewed queue.
No bot holds root authority. Classify route/auth, deletion, meter and
billing changes for human review. Auto-publish may be enabled only for the
tested evidence class after the operating trial. Sign exactly the digest
that passed validation, using a protected production signer and separate
staging credentials. Publish objects before the manifest. Verify the
final URLs and served bytes from outside the CI worker. The
[operating runbook](../../runbooks/operate-the-model-catalog.md) defines the
owner, promotion and restore/rotation duties.

## Distribution contract

Use a stable primary Relavium origin and a versioned additive path. Candidate
hosts are statically replaceable through the same origin. The host serves signed
data without application credentials. The schema version governs fields and
compatibility. The wire package carries the signed manifest and key sets,
one content-addressed bundle, and a bounded offline transport. Publish the
machine-readable schema and compatible
verification fixtures with the runtime that owns them. See
[wire objects and bounds](#wire-payloads-and-bounds) and
[request paths](#request-paths-and-trust-state).

The signing pipeline promotes immutable bytes before advertising the mutable
manifest. It verifies artifacts through the production verifier, probes earlier
and candidate versions at multiple edges and retains all served referenced files
through propagation. Cache headers distinguish immutable content and revalidated
pointers. A CDN cache miss, partial deploy or rewrite is an ordinary retriable
installation failure with the last good view preserved.

### Wire payloads and bounds

All version-1 payloads are UTF-8 JSON with unique object keys, finite safe
integer counters and strict required fields. Publish deterministic object
ordering for reproducible artifacts. The verifier authenticates the exact
received bytes, then parses the same byte buffer. A digest is 64 lowercase
hex characters of SHA-256. Times on the wire are UTC RFC 3339 timestamps.
Opaque generation ids are generated from the validated tuple and never
used as unchecked path segments.

Decode UTF-8 strictly and reject duplicate object keys after escape
decoding. Reject trailing data and bound structural depth before schema
validation. Permit up to 32 nested JSON levels in the wire format, subject
to stricter record-level limits. `JSON.parse` alone cannot enforce the
duplicate-key rule. Apply the same byte and ambiguity checks to
unsigned envelopes and authenticated payloads. Bind signature verification
and later parsing to the same decoded payload instance.

Hash the decoded immutable manifest and key-set payload bytes for
`manifestSha256` and `previousKeySetSha256`. Envelope encoding and
signatures are outside those identities. Hash the exact compressed
or identity transfer bytes for the bundle. For a compressed bundle serve
the gzip object as an asset with identity HTTP content encoding. Validate
the transfer digest and size before decompressing. Read `minClientVersion`
as SemVer on the client and refuse a generation requiring a newer build.
Staging prerelease builds follow the staging channel's explicitly qualified
compatibility matrix.

Encode wire versions, epochs, sequences and byte counts as positive safe
integers using decimal digits only. This also applies to the sequence floor
and jump bound. Read the authenticated number tokens before floating-point
conversion can change their interpretation.

| Object | Required fields |
|---|---|
| DSSE envelope | `payloadType`, base64 `payload`, `signatures[]` of `sig` and optional `keyid`. Support DSSE's two base64 alphabets through strict bounded decoding. Signature is raw 64-byte Ed25519. The public key is the exact 32-byte Ed25519 key. `keyid` is a lookup hint derived from the public key digest and confers no authorization. |
| Root-authorized key set | `schemaVersion`, `channel`, `keySetVersion`, `previousKeySetSha256` (null only for the bootstrap set), `epoch`, `minSequence`, `maxSequenceJump`, `issuedAt`, `expiresAt`, and `publishers[]`. Each publisher has `id` (the lowercase SHA-256 of its raw public key), `publicKey`, `validFrom`, `validUntil` and `status` (`active` or `revoked`). Revocation is sticky for a key id. |
| Manifest | `schemaVersion`, `channel`, `keySetVersion`, `epoch`, `sequence`, `issuedAt`, `expiresAt`, `minClientVersion`, `bundle` and `revocations[]`. `bundle` carries `sha256`, `bytes`, `expandedBytes`, `compression` (`gzip` or `none`) and `payloadSchemaVersion`. Revocations have `kind` (`provider`, `route` or `model`), scoped `id` and `reason` (`security`, `integrity` or `safety`). |
| Bundle payload | `schemaVersion`, `channel`, `epoch`, `sequence`, `providers[]`, `prices[]`, `evidence[]` and `changes[]` (typed bounded descriptions). Bind its identity and exact compressed/uncompressed byte lengths to the verified manifest. Portable definitions and rates obey their canonical [model contracts](provider-and-model-resolution.md). |

Scope revocation IDs as `provider`, `provider/route` or
`provider/route/model`. In the last form the model occupies the entire
remaining string, so slashes and case in an upstream model ID are preserved.
Each price and time-rule evidence reference has `appliesTo` equal to this
exact deployment ID. Different deployments can cite the same official source
with separately scoped evidence IDs.

A model's published reasoning controls come from its exact provider, route
and model TOML. Record the native effort values, a supported independent
toggle or budget controls only with evidence from the serving API. Native
values and per-route evidence travel in the verified bundle. The CLI derives
which normalized effort options it can actually send through the reviewed
adapter. An account listing, similarly named model or reasoning-token rate
adds no permission to send an effort parameter. Local and manually defined
models use their reviewed local definition. Built-in routes retain the
bundled capability metadata for their current protocol under the manual
setup profile.

[ADR-0227](../../decisions/0227-use-provider-evidence-for-interactive-catalog-models.md)
separates an operator-selected attempt through a packaged definition from
verified qualification. It permits supported interactive requests using
provider evidence on the same approved recipient and profile. Numeric
bounds, account restrictions, spending controls and explicit denials apply
at dispatch. The following proof requirements govern the signed channel,
recorded observations and automatic qualification.

For curated deployments a documented or advertised streaming API is a
metadata fact. Positive `streaming` in the runtime candidate requires a
separate reviewed observation of a bounded text stream, visible text,
terminal completion and usage from that exact provider, route and model.
Retain an incomplete historical observation without promoting it. An
account listing does not establish this qualification. New catalog-backed
execution requires that the current roster and reviewed local declaration
both qualify the exact chat deployment and its numeric request bounds;
catalog membership alone is sufficient only for display and discovery.
Recheck the selected authorized roster before each new dispatch, including
through a previously resolved adapter. A narrower current published bound
or changed effective wire profile requires a current review before the old
declaration can send again. This does not interrupt already dispatched work
or relax the known withdrawal and pin rules.
Local and private operator definitions and the bundled native adapter floor
retain their existing authority rules.

A documented tool capability may be recorded in the catalog. Automatic
qualification on an earlier approved connection needs a bounded tool round
trip on the exact recipient and wire profile. Publisher evidence records
the structured tool call, matching tool result and final text response. The
published receipt uses method `contract`, the exact deployment in
`appliesTo`, and the ID `tool-round-trip-` followed by the lowercase
SHA-256 of that deployment ID. Bundled setup proposals keep an exact
deployment index tied to the publisher source commit. A prepared, admitted
receipt is checked again in the dispatch transaction. Explicit capability
restrictions in the reviewed definition still apply.

Use payload types `application/vnd.relavium.catalog.keys.v1+json` and
`application/vnd.relavium.catalog.manifest.v1+json`, bound to the channel
in the signed payload and path. Apply DSSE PAE and the platform Ed25519
verify operation. For key sets require valid signatures from two distinct
pinned root keys. For manifests require a valid signature from an active
authorized publisher for that channel. A publisher key must differ from the
channel's pinned roots. An author hint cannot satisfy a
threshold. The test oracle signs fixed bytes with fixture keys and varies
the authenticated payload bytes and signers separately. Keep one
independently generated valid fixture and rejection cases for duplicated
signer identity, the wrong envelope type or channel, and literal and
escaped spellings that decode to the same JSON key. Check that reading
the envelope cannot substitute a different payload after verification.
[DSSE specification and verification vectors](https://github.com/dsse-lf/dsse/blob/master/protocol.md)

Use UTC wire timestamps with a `Z` suffix and an optional fractional part of
one to three digits. Use these v1 ceilings on both publisher and client. Envelope
64 KiB before and after bounded decode, at most eight signatures per envelope,
and at most 64 publisher records per key set. Bundle transfer 8 MiB and expansion
24 MiB. At most 512 provider entries, 25,000 model entries and 100,000
qualified rates and evidence records combined. Each record must obey
its schema's own cardinality and length limits. Allow two concurrent asset requests. The v1 verifier and store require
the full chain starting at version one, up to 32 consecutive key sets.
A longer chain requires an explicit trust transition before publication.
Clients reject it without truncating history or replacing the last trusted state.
Loading or decompressing untrusted data requires an early exit on
size, time or cancellations. The v1 publisher emits one shared bundle.
A future sharded extension requires an explicit payload version, keeps a
single atomic install, and qualifies the audience privacy and performance
effects before enabling shard fetches. Information-only extensions in a
separately versioned namespace can be ignored. Unknown critical route,
price or meter semantics mark the corresponding record ineligible. An
invalid schema or integrity failure rejects the whole candidate.

### Request paths and trust state

- `GET /v1/<channel>/manifest.json` is the latest generation pointer.
  `GET /v1/<channel>/keys/latest.json` returns the latest signed key set.
  The signed channel is `stable` or `staging`. Each has its own root pins.
  `GET /v1/<channel>/keys/<keySetVersion>.json` retrieves immutable versions.
- `GET /v1/snapshots/<channel>/<epoch>/<sequence>/manifest.json` is the
  immutable manifest snapshot. `GET /v1/objects/<sha256>.json[.gz]`
  is the immutable bundle object. Derive the path from verified fields.
  Reject redirect responses for catalog fetches.
- Offline exchange is one UTF-8 JSON object with `schemaVersion: 1`,
  `manifest` (DSSE envelope), `keySets` (DSSE envelopes in increasing
  version order), and `bundle` (base64 transfer bytes). Cap the entire
  file at 16 MiB and each constituent at its ordinary online bound. Measure
  the original UTF-8 bytes of embedded envelopes, including internal spacing.
  The installer unwraps these
  into the same verifier entry points. Reject destination or command fields.
  Export includes only verified public bytes and omits local overlay,
  pricing overrides, credential bindings and trust history. On import,
  verify every ordered link before staging any local file.
- Match the key set to embedded roots, enforce strict chronological
  version continuity with previous keys digest, and enforce publisher
  validity at manifest issuance. Production accepts latest metadata only
  inside its validity window. A root-signed historical member may bridge
  version continuity while following the current verified head. A newer
  authorized epoch changes the sequence domain. A feed signer can neither
  alter the epoch nor undo a root revocation. Bound in-epoch sequence growth
  to `maxSequenceJump` (proposed default 4,096). If the latest key set exceeds
  the chain bound from the oldest known trusted member, retain the authorized
  local view and direct the operator to a compatible release with a newer
  embedded trust checkpoint.
- Track the last accepted key digest and greatest accepted manifest
  identity separately for each channel. A lower/equivocating version
  fails closed. Never regress the observed watermark on cache repair or
  switch of mirror. Root-authorized `minSequence` blocks new egress from
  lower generations in the current epoch. Runtime pins refer to an
  already verified local generation. For a pin or restore, independently
  check the latest known trust, route and spending rules. A pin may select
  an older model set. It cannot reduce known enforced rate floors.
- Limit future-dated issuance to five minutes of clock skew. Use the
  installed evidence's documented age for 7/30/90-day policy. Record
  local observed UTC and accumulated process time; a clock rollback or
  inconsistent anchor suspends signed spending and shows a clock fault.
  A full verified refresh records a new clock sample and restarts price dwell
  from local observation while retaining known rates. Signed issuance never
  backdates local first-seen time. The staging clock in
  tests is injectable.
- Serialize install under the existing owner/DB allocation lock. Stage and
  fsync immutable objects first, then write the active pointer, accepted
  policy state and data watermark in a single DB transaction. Commit a
  verified trust revocation even when that generation download fails.
  Carry every withdrawal scope within its root-authorized epoch. A signed
  successor that omits an earlier scope cannot authorize it again. The
  next epoch replaces that set only after its complete generation activates.
  Re-read current state in the commit transaction before advancing either
  pointer. Reconcile incomplete objects and cleanup on open by digest.
  After crash or competing installs a reader sees the previous or next
  complete view and checks the latest accepted revocation state.

## Verification and recovery

Use vetted platform signatures and hashes. The wire format uses a
[DSSE envelope](https://github.com/dsse-lf/dsse/blob/master/protocol.md) and
Ed25519. Validate distinct signatures over only the authenticated payload bytes
with exact type and channel context. The [TUF specification](https://theupdateframework.github.io/specification/latest/)
informs update integrity, freshness and key lifecycle. Production establishes
three pinned offline root credentials with a two-signature threshold. Feed
credentials are shorter-lived and authorized by those roots. Verify Ed25519
support in the chosen signing store and host runtime before promoting it.
Separate production and staging roots and signing environments. A one-person
staging rehearsal establishes key separation. Stable operation needs assigned,
real custodians or an explicit accepted restricted operating mode.

1. Verify bundled trust and any cached key metadata and generation at open.
   Acquire the local installation owner before modifying trust or install state.
   Benchmark outside first paint and cap the work required for an already accepted view.
2. Discover newer root-authorized key metadata on its own bounded schedule.
   Verify chain continuity, threshold, epoch and validity with vetted verifiers.
   Invalid remote metadata leaves admitted state intact. A known authorized key
   revocation and minimum generation take precedence over pinned data for fresh
   execution. Unusable generations remain available for historical explanation.
3. Admit a manifest only after verifying authenticity, compatibility, bounds,
   freshness and the key metadata it names. Enforce monotonic state with an epoch
   readable only from root-authorized metadata. Same sequence and same digest
   is idempotent. Same sequence and a different digest records a conflict and
   leaves the installed view intact. A contemplated recovery after rejected data
   uses a newer signed correction or root-authorized epoch transition.
4. Verify every bounded payload hash and length before indexing. Apply the price,
   route and capability policies to a complete candidate and preserve explanations
   for pending/rejected changes. Install accepted view, trust watermark and
   durable policy state with one recoverable transaction or journal. Readers
   see either complete view across parallel install, cancellation and crash.
5. A 304 optimizes transfer. Force a full request within 24 hours of the last
   unconditional verification. A repeated or invalid response cannot refresh
   generation freshness. Bound retry and respect `Retry-After`. A cached, still
   authorized generation can outlive online freshness with a degraded status,
   subject to the configured spending gates. A cached signature must have been
   valid at admission and remain unrevoked. Offline continuation is distinct
   from accepting a newly downloaded manifest with an expired signer.
6. Launch with a usable local view. Keep multiple verified generations for recovery
   and retain the minimal execution basis or immutable object needed by referenced
   history. Unpinning releases retention protection where history has a separate
   auditable basis. Import, mirror and pin re-use the same validator and obey
   known revocations. Import pinning has a reversible, explicit operator flow
   and cannot lower the accepted trust watermark.

Feed-level restrictions can suspend curated provider routes. Built-in provider and model
removal from the feed is advisory for execution and visible in selection. Root-authorized
revocations can withdraw a compromised generation from fresh execution. A pinned
record or an interrupted run cannot restore that authority.

Runtime callers cannot redirect catalog requests by including URLs in a signed
payload. Only host-owned destinations or an operator-configured mirror that
passes the same egress checks may be contacted. Immutable asset names can be
derived and verified with host-owned path rules. A mirror can delay delivery,
and its delay stays visible. No certificate-validation bypass is offered.
Keep a conditional manifest validator bound to its originating base URL and
current root-authorized key set. A change of origin or accepted key set needs
a complete manifest response.
A compromised online signer is mitigated by root revocation and a new authorized
epoch. Recovery from loss of the root threshold needs a new trusted client release.

### Recovering after a reader upgrade

A root-authorized minimum can advance before the local reader accepts the
next manifest. An incompatible manifest supplies **no** withdrawal evidence.
A reader that missed an intermediate compatible withdrawal still stops using
a generation below the new minimum. See the
[ordered publication exercise](../../roadmap/phases/mvp-9/catalog-delivery.md#withdrawal-across-a-reader-upgrade).

For a configured channel, use `catalog status` after a refused update or
import. It reads local state without contacting the publisher. The selected
generation can be a pin. The active installation and latest accepted manifest
can both differ from it. With verified local trust, the report includes
`trustEpoch`, the root-authorized `minSequence`, the current `keySetVersion`
and `minimumImportSequence`. The last number is the higher of the root
minimum and the manifest watermark for this epoch. All signature, validity,
digest and compatibility checks still apply. `admittedAt` records manifest
acceptance and `installedAt` records the first complete installation.

- After a downgrade the CLI can verify the retained key chain and read a
  local acceptance receipt even if it cannot revalidate that manifest.
  Status shows the minimum import sequence and retained pin as a partial
  report. A pin can be the only incompatible generation. If the current
  reader independently verifies the active object and latest withdrawals,
  review `catalog diff <active-digest>` before choosing `catalog unpin`.
  Then run `catalog verify`. An incompatible digest requested with `diff`
  or `pin` does not change the selection.
- On `upgrade_required`, upgrade the CLI or use `catalog import <bundle>`
  with a compatible generation meeting the current minimum. When none
  remains eligible, upgrade before resuming affected work.
- If `downloadPending` is true, retry `catalog update` or import the exact
  accepted manifest and object or a newer correction. The earlier bridge
  cannot lower the accepted sequence, even after restarting.
- A successful installation preserves any local pin. Review a different
  active installation with `catalog diff <active-manifest-digest>`. Use
  `catalog unpin` to select it and `catalog verify` to check the result.
  Verification of a generation grants no exception to a route withdrawal.

`catalog export <file>` carries the complete currently verified public key
chain with the selected original signed manifest and object. It rechecks
fresh admission under that chain. An exchange archived before a key update
cannot recover a client that has already accepted the newer keys. A selected
manifest missing a known withdrawal scope cannot safely convey that restriction
to a new home. Export refuses it with `withdrawals_missing`. Use a current
cumulative publication. Local withdrawal history stays private.

## Effective price admission

Compare the dated effective price schedule as a function over deployment, usage
meters, context, modes, time conditions and billing class. Treat removal of an
upper tier or multiplier and a discounted new meter as potential decreases.
A missing cache rate falls back to the full applicable regular rate where the
meter semantics permit it. Missing or unknown required meter semantics make
billing incomplete. For a known multiplier with an unknown condition include
a possible increase in the conservative estimate and exclude a possible discount.

Compare schedules by qualified deployment, model, billing class, unit and
meter. Partition the compatible schedules at the union of effective dates,
context-tier boundaries, enumerated modes and each time-condition boundary.
Treat a recurring condition as a bounded calendar rule with an explicit
timezone, validity horizon and holiday evidence when applicable. Compare
the composed rates within each comparable cell after unit conversion. A mixed
change can admit an increase and hold a decrease independently. Where a
counter was replaced or a condition cannot be proved equivalent, require
review and retain the last conservative admitted bound where it can still
price the same usage. Mark the meter incomplete otherwise. Apply only one
overlapping condition of the same kind unless the qualifier explicitly
defines the composition. Reject ambiguous overlaps at build time.

- An evidenced increase takes effect at its effective date, with outlier
  warnings and publisher range checks. A reduction waits from the client's
  recorded local first-seen time as well as its effective date. Replacing the
  proposed rate invalidates its pending decision. A stale signed issuance date
  cannot shorten the wait.
- Proposed default decline windows are 24 hours for ordinary decreases and seven
  days below 0.4× the applicable rolling reference. The reference is the highest
  admitted equivalent rate in the preceding 30 days. Near-zero rates, below
  0.1× reference or zero, cannot remotely replace a built-in metered rate.
  A verified remote billing-class transition on a curated provider also needs
  the class-specific operator review. Quantify unequal counters with reference
  fixtures and test repeated small decreases and effective-date changes.
- Track first-seen for the digest of the normalized candidate rate or condition
  and its comparison cell, rather than the enclosing generation. Republishing
  equivalent facts carries forward the original dwell. Changing the economic
  rule starts a new dwell. Keep the rolling reference history through restart,
  rollback, mirror changes and pinning. If a candidate loses its eligibility
  while pending, re-evaluate before application and keep the admitted floor
  until the comparison is complete.
- A new model can acquire an immediate rate within the established, evidenced
  same-provider family band of 0.25×–4×. A lower outlier waits at least seven
  days and is marked as awaiting price. An unanchored family waits 24 hours
  unless the operator provides a qualified rate directly. A high outlier
  applies with an explanation after validity and upper-limit checks. A qualified
  initial seed needs complete review of the bootstrap rates.
- Rates include explicit meter, unit, decimal amount, effective date and
  provenance. Unknown units never resolve to zero. Preserve explicit operator
  price intent and show pending, applied, refused and basis details in the
  [experience](../cli/provider-and-model-management.md#catalog-health-and-change-review).
  Temporary or incomplete pricing never bypasses the runtime
  [spend admission](provider-and-model-resolution.md#budget-and-billing-admission).

## Network, privacy and performance

Network starts after first usable frame or by a deliberate operator action.
Once the stable channel qualifies under ADR-0187, the interactive default
is `auto` after the persisted one-time Settings → Catalog acknowledgement.
Background refresh verifies and installs complete eligible generations.
Explicit `off` is preserved and scheduled checks wait for stable qualification.
Headless, CI and offline policy use the local view by default. An operator's
explicit `always` may extend scheduling to headless runs. An explicit
update can run in CI. Support an explicit local pin and a verifiable bundle
for reproducible and isolated use. Proposed strict headless age ceiling is
90 days for metered egress unless an accepted operator policy is stricter.
Informative staleness is visible at seven days and prominent at 30.

Use a fixed public URL set, generic user agent and anonymous HTTPS. Never send
provider keys, user content, configured provider lists, account/session ids or
install identity. Each v1 client polls and installs the same public bundle
regardless of configured providers. Send `relavium-catalog/1` and reuse only
shared artifact validators. Omit cookies, authorization and user-specific
request headers. Fetch through the host's catalog egress client. Age,
settings and diagnostic activity stay local. The first-use disclosure
names the host, its ability to observe network address and generic client
name, and the local off switch. Before default-on, publish the contact and
review retention, infrastructure logging and the applicable privacy terms.

Reuse a cheap prepared local view per generation. Bound object size, update
work, concurrent pulls and retained data. Single-flight refreshes run
off the input path. Use a proposed 12-hour mean interval with a persisted
random phase and bounded ±20% jitter. Background retry uses exponential
delay with jitter and a 24-hour local cap. Respect a longer valid
`Retry-After` as a no-request window. Keep failure and next-attempt
timestamps for the same origin and channel across processes. An explicit
foreground action makes one attempt. Apply a five-second deadline to
metadata or object-fetch attempts and at most two retries per asset in a
background refresh, subject to a combined 30-second refresh deadline.
Only a manual recovery action can restart an incomplete update before its
automatic backoff, subject to the server's no-request window.
At cancellation a verified installation can complete safely with an
explicit outcome. Provider account discovery and public catalog refresh
stay independently observable and cancellable.

Qualify actual transfer and serving costs before choosing the production
host. For a 30-day month, budget about 60 scheduled polls per active
client at the proposed interval, plus explicit updates and recovery
traffic. For each active client count manifest/key revalidation, changed
bundle downloads, newly required key chain objects and any unconditional
rechecks. Multiply observed request and byte totals by forecast active clients.
Record the bundle bytes and measured cache hit, 304, object download
and offline rates. Measure synchronized recovery traffic separately.
Use the same public paths across hosting changes and rehearse propagation
before enabling the stable pointer. Bound distribution using the actual
static-serve quota and regional availability.

## Operational acceptance

Follow the [operator runbook](../../runbooks/operate-the-model-catalog.md) for
the rehearsed publication, revocation and recovery process. Stable qualification
includes corrective publication, key expiry and rotation, full outage and offline import. Stable
publication needs a controlled domain, protected pipeline, qualified endpoint
and latest-compatible seed, verified source licenses/terms and an accessible
security contact. A four-week trial measures drift accuracy, maintenance time,
propagation, regional accessibility, and scope sustainability. When automated
publish is unqualified, use reviewed manual publishing on the same signed
contract. Diagnose feature, price and protocol eligibility independently per
provider. Vendor qualification never comes from popularity or a successful
unauthenticated listing alone.
