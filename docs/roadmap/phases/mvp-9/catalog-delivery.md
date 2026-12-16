# Catalog delivery across the two repositories

> Target handoff for MVP-9 V1, V3, V4, V5 and V7 · Revision 2 · 2026-12-12

[Redesign](provider-model-redesign.md) · [Current evidence](provider-model-evidence.md) ·
[Catalog contract](../../../reference/shared-core/signed-model-catalog.md) ·
[Operator runbook](../../../runbooks/operate-the-model-catalog.md)

The [Relavium Catalog](../../../glossary.md#relavium-catalog) should answer
what was published for an exact deployment, what evidence supports each
claim and which client can interpret it. The client determines what this
operator can run, now, under the current budget. Account membership, balances,
personal rates, preferences and credentials stay local.

The [December 15 release](handover-2026-12-15.md#publication) updates
the original review below. Manual setup metadata is live under
[ADR-0229](../../../decisions/0229-publish-signed-setup-metadata-on-request.md).
The full seed and price qualification track remains open.

## Coverage at the review cut

This is the 2026-12-12 baseline. See the [2026-12-13 comparison](qualification-2026-12-13.md#coverage-by-provider)
for the current directory, setup and price counts. The older comparison
remains reproducible against its own pinned inputs.

The local publisher at `994643b` contains 20 provider definitions and 145
model records. The reviewed Pages asset at `b38fcc4` and the CLI's
[setup artifact](../../../../apps/cli/src/engine/signed-catalog/setup-proposals.generated.ts)
have exactly the same 107 distinct provider, route and model tuples across
19 providers. The other 38 are 36 OpenRouter, one Fireworks AI and one
NVIDIA entry. Verify the selection rationale before widening coverage.
Inclusion is an editorial decision with independent qualification gates.

| Evidence, limited to those 107 tuples | Count | Operational consequence |
|---|---:|---|
| Declared protocol | 64 Chat Completions, 21 Responses, 15 Messages, 7 Gemini | Count defaults and named routes by their effective protocol. Compatibility with a native adapter requires separate evidence. |
| Both numeric context and output limits | 44 | Track missing values individually. Never copy a limit from a similarly named model on another host. |
| Recorded text-stream conformance in the publisher | 5 | All five belong to EVREN. 102 lack this particular proof. Native client evidence is a separate input. |
| Tool evidence in current curation | 4 verified, 80 documented, 10 advertised, 13 unverified | Keep the evidence class on each claim. The four verified deployments are a subset of the five stream-qualified ones. |
| Normalized rate candidates | 31 | A candidate still needs route, time, unit, meter, evidence and client admission. None of these 31 intersects the five stream-qualified tuples. |
| Rates held | 76 | 33 multiple invoice scopes, 27 unqualified billing conditions, 8 observation only, 6 no observation, 2 calendar cases. All five EVREN records have observation-only pricing. |

**The seed migration is blocked on coverage.** Within the 29 packaged
built-in rows, the publisher produced rate candidates for four. They are
`gpt-5.4-mini` on Responses and `gemini-4-carbon`, `gemini-4-hydrogen` and
`gemini-4-neon` on their default route. Of the four current starters, only
`gpt-5.4-mini` has a candidate. The Anthropic and Gemini starters have
unqualified billing conditions. DeepSeek's starter has multiple invoice
scopes. Terra also has an unqualified billing condition. This comparison
measures readiness to replace the native price floor. It says nothing
about what a live account owes. Preserve the existing eligible floor until
the [offline guarantee](../../../decisions/0187-model-catalog-is-independently-published-and-verified.md)
is proved independently for every shipped metered deployment.

**A regeneration changes behavior-relevant data.** The packaged source is
`4e13833` with a Pages selection at `b38fcc4` and tool evidence referencing
`4e13833` and `0619ffc`. Regenerating that selection from `994643b` in a
temporary directory moves declared `tools=true` from 40 to 84 while the
four exact proofs remain four. Require review of the 44 additions even
though provider count, model count and proof count stay constant. Retain
the existing artifact until the field differences have a disposition.

**How to reproduce.** In the publisher use Python 3.11 to run
`scripts/normalize_catalog.py curation staging 1 1` once for the candidate
and once with `--report`. Join `deploymentInventory` to the local Pages
asset `catalog/assets/9de71c3cad3513d12f0b5be5/catalog.json` at the stated
revision using the exact provider, effective route and opaque model.
Default a missing route to `default`. Reject duplicate tuples before
comparing counts. Run the [proposal generator](../../../../tools/catalog-connection-proposals/generate.mjs)
with the candidate, full source revision, public JSON and full Pages
revision into a scratch file. Compare each field and proof with the
packaged artifact. Keep the [regeneration procedure](../../../runbooks/operate-the-model-catalog.md#regenerate-packaged-connection-proposals)
as the authority for real changes.

At the `994643b` baseline the publisher workflow pinned the
`test/fixtures/runtime-contract-v1` manifest at SHA-256
`37b9f98941a2ffa64f57f31030d316ae2b0724d97b47039508f8f13c5e778951`.
The [joint implementation record](implementation-log.md#initial-integration)
identifies the new pin, client revision and comparison results.
The local staging candidate passed that baseline build and the
[shared validator](../../../../packages/shared/src/signed-catalog.ts).
For scale, the complete draft candidate occupied 147,358 expanded bytes
and 22,322 gzip bytes on this host. This was an offline compatibility
check. It does not establish identical validator builds, a stable signature,
a deployed origin or a production compression golden.

## The three client inputs

| Input | Keep during transition | Target behavior |
|---|---|---|
| [Public directory](../../../../apps/cli/src/engine/signed-catalog/public-directory.ts) | Display names, counts and discovery status. Allow a directory-only item with an explanation. | Generate from the publication selection, show the revision and availability of setup separately. Directory data cannot choose a request target, control, key or price. |
| [Bundled setup](../../../../apps/cli/src/engine/signed-catalog/setup-proposals.ts) and [legacy metadata](../../../../packages/llm/src/catalog/lookup.ts) | Preserve current offline proposals, native behavior, applicable prices, overlay semantics and compatible command reports. Keep separate source labels. | Replace duplicated public data with a verified embedded generation after complete offline parity. Keep native protocol constraints, operator entries, overrides and history independently. |
| [Verified installation](../../../../apps/cli/src/engine/signed-catalog/catalog-install.ts) | The [embedded channel map](../../../../apps/cli/src/engine/signed-catalog/catalog-profile.ts) now pins stable for manual setup. Staging remains unconfigured. A mirror setting changes a base address only. | Use the admitted generation and current withdrawal state under [ADR-0187](../../../decisions/0187-model-catalog-is-independently-published-and-verified.md). Keep selected, active and last known good evidence distinguishable. |

A verified generation, its price decisions and its withdrawal state must
remain coherent. An unreadable selected generation suspends affected
catalog routes even with a local rate. Respect withdrawals learned before
a bundle became available. A deleted catalog item cannot reappear as a
manual entry merely because a lookup now misses. Keep the distinction
between curated suspension and advisory removal of a built-in listing.

## Ownership and effective changes

**M1 · Local ownership.** The host records how an operator registration
originated and keeps that provenance with the stable local identity.
Official implementations are code-owned. A managed adoption retains its
catalog lineage through edits, missing generations, withdrawal and offline
reopen. An independently reviewed private connection retains its original
owner. A slug is a lookup name. It cannot transfer control between them.

| Event | Result |
|---|---|
| A release adds a public `acme` when the operator already uses a private `acme` | Keep the private binding and label both origins. The public item remains browse-only under that name. No account, rate, tool proof or default crosses the boundary. Preserve applicable existing withdrawal and organization checks. |
| The operator wants both | Preview affected references. Register the private definition under a fresh independent slug through normal review. Require fresh binding, then explicit edits to local defaults and authored references. Only release the old name after the operator confirms retirement. Catalog adoption still requires its own review. |
| Re-import, retirement or removal | Compare immutable origin and approved destination. Retain historical references and prevent a saved or locally bound plan from following a recycled slug. A managed item missing from the release stays managed and unavailable. |
| Existing registration without proven origin | Keep history and applicable restrictions. Require review of its provenance and target before resolving a conflict. Never infer independence from a missing catalog lookup or a local price. |

Use the same ownership result in discovery projection, selection,
qualification and the final spending check. A local name change cannot
remove an applicable withdrawal. If its scope cannot be disambiguated,
suspend the affected route and explain why. Test private creation →
publication of a different recipient → withdrawal → offline reopen →
re-import, including cancellation halfway through repair. Verify the
old identity never follows the new recipient.

**M2 · Effective compatibility.** Keep [definition V1](../../../reference/shared-core/provider-and-model-resolution.md#file-and-field-representation)
semantics. A model patch covers every matching exact ID within the
provider and can override a named route's settings. Resolve effective
profiles before and after an edit. List every impacted deployment,
changed control and dependent proof in local review and publisher CI.
Requalify that set. For a route-specific exception that V1 cannot
express, refuse the incompatible edit with a scoped explanation.
Do not silently change precedence or introduce a second V1 syntax.
An independently reviewed new format is required to extend it.

Use default and secondary routes with the same ID and different explicit
controls. Change one shared model patch, capture both resulting wire
fields and compare a case variant and an incompatible protocol. Reject
a candidate advertised as a one-route change when the effective diff
touches two. Preserve unrelated proof and price bytes.

## Work in the two repositories

```mermaid
flowchart TD
  A["Relavium exports validator, schema and cases"] --> B["Publisher pins and verifies contract"]
  C["Provider records, evidence and approved selection"] --> D["Normalize once and review field changes"]
  B --> D
  D --> E["Directory and public browser"]
  D --> F["Versioned candidate and coverage report"]
  F --> G["Client fixtures and compatibility review"]
  G --> H["Approved signing and offline verification"]
  H --> J["Immutable objects then current pointer"]
  H --> K["Client embeds same eligible seed"]
  K --> L["Check offline startup and history"]
  J --> M["Check client update, pin and remedy"]
  L --> N["Record operating evidence"]
  M --> N
```

### First joint change · reproducible comparison

The [implementation log](implementation-log.md#step-4-first-independent-review)
records the source comparison and the three original promotion holds.
The [follow-up comparison](qualification-2026-12-13.md#publisher-comparison)
identifies six current holds. A baseline
pass covers a reviewed set of exclusions. The local
[Linux reproduction](implementation-log.md#publisher-reproduction) passed.
A verified production seed and strict readiness remain open.

- [x] **Relavium** use the [contract exporter](../../../../tools/model-catalog/export-contract.mjs)
  from a clean build. Attach its manifest, validator, schema and fixture
  hashes to a versioned artifact. Include both a valid mixed-protocol
  result and negative cases for route collision, stale proof, price on the
  wrong deployment, unknown required behavior and scoped withdrawal.
- [x] **Publisher** pin the reviewed artifact and run its fixtures before
  normalization. Produce one machine-readable comparison of the previous
  approved selection, new candidate, directory, reviewed CLI selection
  and verified seed where present. Keep exclusions and held rates explicit.
  If the seed is absent, report that gap directly.
- [x] **Both** record exact source, selection, overlay and contract revisions.
  Fail on unreviewed changes to targets, protocol, auth, caps, controls,
  evidence, lifecycle, tariff or selection. Distinguish display-only changes
  from runtime changes. Rebuild from clean inputs twice and compare normalized
  bytes. Check compression identity on the pinned Linux producer.
- [x] Retain the hosted Linux job receipt. [Catalog checks on `6c3579f`](https://github.com/HodeTech/relavium-catalog/actions/runs/49050890926/job/150879443836)
  passed on Ubuntu 24.04 with Node 22.23.5. The job compared the pinned
  runtime contract and gzip descriptor with the publisher build. This
  verifies reproducibility. Production promotion remains on hold.
- [x] **Exit** when the current 107 tuples and four proofs reproduce and the
  44 extra declarations require review. Compute the [effective affected
  set](#ownership-and-effective-changes) for each edit. Preserve all
  unrelated proofs and economic fields.

### Second joint change · qualify useful combinations

Prioritize the first usable journey for each family before expanding counts.
Keep a coverage report per deployment and operation. Its input should include
the implementation and profile version, dated evidence, limits, dependencies
and the reason a claim is held. Existing references own its eventual schema.

| Priority | Publisher action | Client proof and release condition |
|---|---|---|
| First | Reconcile the four starters, all 12 OpenAI deployments on the named Responses route and 55 snapshot pairs absent from the setup artifact. Audit the Gemini limit difference, missing Anthropic bounds and conditions on DeepSeek prices. | Compare each shipped wire behavior and required rate. For every legacy pair, preserve support, document an approved compatibility path or obtain an explicit lifecycle decision with repair. Missing coverage blocks retirement. |
| First | Associate Responses controls and tools with the actual profile. Keep `off`, omitted effort and supported effort values distinct. | Exercise text, streaming, tool round trip, required control combinations, usage, interruption and continuation on the named route. Require independent evidence for each model. |
| First | Keep EVREN's five streams and four tool proofs separate from credit tariff, balance and settlement evidence. | Verify the [provider qualification cases](../../../reference/shared-core/provider-protocol-profiles.md#evren-qualification), terms and listing gate. Unverified economics remain visible on authorized uncapped use. Block a cap that cannot be enforced. |
| Next | Close price holds by billing scope, conditions, observed-only rates, missing sources and calendar. Split deployments when the billing audience actually differs. | Exercise time boundaries, peak pricing, context tiers, cache read/write, rounding, missing counters, credits and a dated decline. Compare against independent expected values, including [the existing arithmetic fixture](../../../reference/shared-core/provider-and-model-resolution.md#billing-record-and-arithmetic). |
| Next | Categorize remaining public rows and 38 unselected drafts. Show support by operation, including listing-only and unsupported profiles. | Require one supported entry journey per declared family. A provider requiring an unsupported authentication driver stays discoverable with a reason. Never borrow the capabilities of another endpoint. |

`scripts/normalize_catalog.py` should produce the reviewed evidence view
used by `scripts/build_catalog_site.py` and the signed candidate builder.
Keep public editorial descriptions and private review notes separate.
`scripts/catalog-artifacts.ts` and `scripts/verify-offline.ts` should exercise
the same pinned artifacts as the consuming client. The public browser should
let a reader distinguish model maker, billing provider, protocol, evidence
age and known limitations. Avoid statements about the viewer's account.

### Third joint change · reader compatibility and offline transition

| Test pair | Expected outcome |
|---|---|
| Last supported reader with proposed generation | Consume a compatible fixture or retain only an independently eligible view. Run the [withdrawal transition](#withdrawal-across-a-reader-upgrade) before relying on the previous generation. |
| Candidate reader with previous and new generations | Preserves exact selections, rates, aliases and history. Applies eligible corrections with their effective dates. Explains what needs operator review. |
| Clean offline home with candidate binary | Every shipped metered route has an admissible price floor. The four starters work according to their qualified operation and local authority. No network wait. |
| Corrupt, missing or interrupted installation | Keep the last permitted view, preserve withdrawals and show recovery. An invalid baseline cannot authorize affected new metered work. |
| Active chat, worker, pending quote, workflow and media job during upgrade | Keep ownership of attempts already sent. Recheck the next admissible boundary. Preserve historical basis, enforce stricter current policy and prevent automatic replay. |

After proof, move the compatible `models refresh --catalog` path onto the
signed host operation. Migrate explicit refresh preferences, test manual
update and import, then remove the older metadata network path in V7.
Eliminate separate public setup generation when the same selection can be
derived from the verified seed. Keep historical readers for the lifetime
required by the [database contract](../../../reference/shared-core/database-schema.md).
No client should consult two active public price authorities for one attempt.

## Withdrawal across a reader upgrade

**H9.** Keep the existing [verification order](../../../reference/shared-core/signed-model-catalog.md#verification-and-recovery).
A client cannot rely on withdrawals inside a manifest it must reject.
For a compatibility break involving a new withdrawal use the existing
root-authorized minimum sequence in the same epoch. The following is
one ordered publication procedure across the two repositories.

1. Inventory supported readers and retained generations. In generation
   N+1 publish the cumulative withdrawal with the previous reader's
   compatible manifest and bundle. Keep that generation available for
   recovery. Verify a reader that stays at N+1 actually suspends the
   withdrawn managed route.
2. Before making the incompatible N+2 current, issue and distribute
   compatible root-authorized key metadata raising the minimum to N+1.
   Keep the verified chain reachable for clients returning after a gap.
   The first allowed generation and **every** subsequent generation must
   carry the withdrawal under the existing epoch rules. If this order or
   compatibility cannot be proved, hold the promotion.
3. Demonstrate on the previous supported binary that it commits the new
   trust state independently of successful manifest or bundle installation.
   A client pinned at N that skipped N+1 must stop new work relying on N
   once the higher floor is known, even if N+2 is incompatible or its
   download fails. Show the upgrade or compatible import remedy. The
   deliberate cost is that an old generation can lose eligibility for
   other catalog-dependent calls until the user recovers a permitted view.
4. Package a recovery exchange for N+1 carrying the complete current
   key chain, with the original manifest and signer still valid. An
   archived exchange with only the previous key set cannot recover a
   client that learned the new floor. Require upgrade if no eligible
   exchange exists. Once a client has accepted the N+2 manifest, a
   failed bundle download calls for a retry or forward correction.
   Never import N+1 across that accepted sequence.
5. Verify online refresh, compatible offline import, restart between
   pointers, failed download, skipped bridge, unchanged healthy N+1,
   a reader of N+2 and subsequent correction. Never lower a watermark.
   If a withdrawal becomes necessary after an incompatible release,
   advance the authorized floor above all affected generations and
   publish the cumulative correction. Affected older clients must
   upgrade if no compatible eligible generation remains.

A disconnected client cannot learn an unseen change. Retain the existing
offline rules until verified evidence arrives. Keep built-in listing
removal advisory under the [catalog contract](../../../reference/shared-core/signed-model-catalog.md).
Do not extend a data withdrawal to unrelated private authority.
Previously admitted work still has its original settlement owner.

### H9 local reader evidence · 2026-12-12

Ran the bundled `runCatalogOperation` from development `5e7fe840b` and the
Step 4 working build based on `94a068424` on macOS arm64, Node 22.23.1.
Each offline operation ran in a fresh Node process on a temporary home.
The [fixture publisher](../../../../apps/cli/src/engine/signed-catalog/fixtures/staging-publisher.ts)
generated disposable staging signatures. Both builds used their stamped
0.1.1 reader with injected fixture roots and a fixed test clock. The
newer-reader cases injected 0.2.0 for compatibility checks. Neither version
label claims qualification of an npm release.

| Exercise | Observed |
|---|---|
| Pin 1, skip 2, import incompatible 3 with minimum 2 | Both builds retained key set 2 and latest manifest 1. Verification refused the pin. The rejected manifest contributed zero withdrawals. The original single-key-set exchange for 2 failed. |
| Stay on compatible 2 and learn the new minimum | Both builds retained the eligible generation and one withdrawal. Baseline export carried only key set 1. Step 4 exported both sets. The baseline reader pinned at 1 imported the new export, still refused the pin, then verified 2 with one withdrawal after explicit unpin. |
| Return to reader 0.1.1 after 0.2.0 installed 3 with pin 2 | In five fresh processes the corrected status and verification paths reported epoch 1, accepted sequence 3, root minimum 2, import minimum 3 and retained pin 2. Verification refused and advised an upgrade. |
| Pin incompatible 3 and install compatible 4 | The old reader checks the active object and withdrawals before offering diff and explicit unpin. A historical diff refusal leaves 4 usable. |
| Pin compatible 2, install incompatible 3, interrupt correction 4 | Status is partial and verification refuses. Finishing the pending correction restores agreement between verification and execution without removing the pin. |
| Accept 3 but fail its object integrity check | Both builds retained the manifest and withdrawal, refused recovery to 2 even with both key sets, accepted an exact retry and then installed correction 4. |

The [command tests](../../../../apps/cli/src/engine/signed-catalog/catalog-recovery.test.ts)
also exercise manual update with injected DNS and HTTP, interruption
between pointers, initial object failure and refusal to export an omitted
withdrawal. The [dispatch test](../../../../apps/cli/src/engine/signed-catalog/catalog-install.test.ts)
checks an already resolved route with a local tariff and an independent
connection. See [operator recovery](../../../reference/shared-core/signed-model-catalog.md#recovering-after-a-reader-upgrade).
The packaged CLI without fixture injection reported `unconfigured` for
status and refused update. Production signing, live distribution, embedded
seed parity, automatic refresh and replacement of the legacy metadata path
remain gated.

## Promotion and recovery

- **Before stable.** Assign the operator and backup, independent custody
  or the explicitly approved limited mode, a controlled origin, incident
  contact and source-use review. Complete the existing
  [production gates](../mvp-9.md#decisions-and-release-gates). Keep staging
  fixtures isolated. Record owner and outstanding dependencies from the
  first comparison run so the operating trial can start as soon as eligible.
- **Promote.** Validate the candidate against previous and current clients,
  approve the field diff, sign through the qualified process and verify the
  offline exchange. Publish immutable objects first. Check retrieval of both
  generations, advance and verify the keys pointer, then advance and verify
  the manifest pointer. Confirm visibility from two
  regions and a clean installed client, including an offline import.
- **Rehearse failure.** Interrupt publication between pointer updates. Verify
  the new keys and finish the same candidate or correct forward. Exercise stale cache, invalid
  candidate, outage, expiration, key rotation, loss of a custodian, withdrawal
  without the next bundle and an affected in-flight run. Suspend affected
  new work, retain evidence, and issue a corrected authorized generation
  advancing the trusted version. Never lower the client's trust state.
- **Measure four weeks.** Record source changes, triage time, held reasons,
  hours of review, response against the 24-hour goal for supported launches
  and increases, publication-to-visible latency, region failures, bundle size,
  cache hits, requests and bytes per client in controlled trials. Include a
  complete recovery and rotation exercise. Report unqualified items separately.
- **Enable independently.** Qualify manual signed distribution, then the
  embedded floor, then interactive background checks after acknowledgement
  under the [network policy](../../../reference/shared-core/signed-model-catalog.md#network-privacy-and-performance).
  Preserve explicit opt-out and headless defaults. A successful staging
  build alone enables none of these. Document manual reviewed publication
  when automated publication remains unqualified.

The publisher keeps the promotion record, correction process, owners and
source evidence. Relavium keeps the client compatibility report, approved
seed revision, release qualification and operator-visible recovery evidence.
Cross-reference the two immutable revisions in the phase checkpoint.
