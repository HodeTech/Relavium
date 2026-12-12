# Provider and model qualification · 2026-12-13

This record covers Relavium `9709036f2..248b4355f` and relavium-catalog
`99a7e23..0b92d81` on `development`. The [implementation log](implementation-log.md)
and [PR corrections](pr-106-corrections.md) give the earlier baselines.
The [activation decisions](../mvp-9.md#decisions-and-release-gates) still apply.
No stable publication, provider traffic, production key change, automatic
conversion or npm release took place.

## What changed for operators

| Priority | Local result | Remaining decision or evidence |
|---|---|---|
| P0 · Signed catalog | A complete staging transfer from the publisher survives two independent installations, export and offline reopening. The comparison rejects staging as evidence for a stable seed. | Establish the stable origin, reviewed public pins and signed recovery seed, qualify the pricing and connection changes and complete the operating trial. |
| P0 · Official Responses | Twelve exact packaged OpenAI model IDs pass the offline pilot. Cancellation retains validated usage, even when the consumer stops at the first text. | Qualify real accounts, API behavior, data controls, prices and recovery before enabling named official routes. The existing built-in still uses Chat Completions. |
| P1 · Coverage | The local directory includes all 20 providers and 111 public records. Four new listings are available for inspection. | Review the separate setup and evidence changes before adding executable routes. The existing setup package still covers 107 records. |
| P1 · Per-model evidence | The CLI distinguishes recorded text streaming, verified tool round trips and missing proof. The browser separates routes with the same display name and keeps different tariff scopes visible. | Qualify each exact deployment and operation. A successful listing or rate lookup cannot certify inference. |
| P1 · Resolution | Operation checks and spending admission use the same account membership decision. Setup and management restrict the default to the confirmed account and recheck it at write time. | Keep legacy entry points until every consumer can preserve route identity, cost and recovery semantics. |
| P1 · Durable choices | A cleared protected project revision still fences old writes. A legacy session can be reviewed for conversion only after ending and retiring all receipts. | Drain or isolate previous writers, prove each supported reader and recovery path and obtain a reviewed conversion decision per scope. No automatic migration is enabled. |
| P2 · Experience | Local picker, browser and terminal measurements are recorded below. | Complete the participant study and remaining platform and accessibility checks in the [journey plan](provider-model-journeys.md#release-evidence). |

## Signed catalog rehearsal

The publisher comparison uses the pinned client setup and review contract.
The current display supplement is checked separately against the publisher.
Maintaining that distinction lets reviewers see both the new public records
and the still-unapproved setup delta.

Run from the Relavium checkout with the sibling repository at the reviewed
revision. Use Node 22 and Python 3.13. Keep generated files outside the checkout.

```sh
set -eu
scratch="$(mktemp -d)"
publisher=../relavium-catalog
node tools/model-catalog/check-export.mjs
python3.13 -B "$publisher/scripts/compare_catalog.py" "$publisher/curation" > "$scratch/comparison.json"
python3.13 -B "$publisher/scripts/normalize_catalog.py" "$publisher/curation" staging 1 1 > "$scratch/staging.json"
RELAVIUM_CATALOG_REHEARSAL="$scratch/staging.json" pnpm --filter relavium exec vitest run src/engine/signed-catalog/catalog-install.test.ts
```

Run the strict release check separately. At this cut the expected result
is exit 1. Treat any unexpected difference as a review item.

```sh
python3.13 -B "$publisher/scripts/compare_catalog.py" "$publisher/curation" --require-ready > "$scratch/readiness.json"
```

| Input or check | Observation |
|---|---|
| Runtime contract SHA-256 | `770673fe3c26791a0ad2ba3c4f257b825b4c26b5840e4c217d7eff21bc98d79d` |
| Normalized staging projection SHA-256 | `3be1a920761bc80cf39f7cde6976e160f49b6b4609cc6b839698f065e8bb380a` |
| Publisher candidate | 20 providers, 149 deployments, 31 price records, 275 evidence records. Normalized size 150,265 bytes. The comparison reports 22,767 gzip bytes. |
| Strict holds | `browser_only_additions`, `setup_mismatch`, `setup_connection_mismatch`, `missing_verified_seed`, `price_coverage` |

The [installation test](../../../../apps/cli/src/engine/signed-catalog/catalog-install.test.ts)
uses ephemeral test roots. It verifies the projection after strict parsing,
installs the supplied wire bytes and compares the decompressed second copy
byte for byte. It checks per-provider counts and the four additional exact
identities and limits. A separate test always covers the bundled setup.
Without `RELAVIUM_CATALOG_REHEARSAL` the external sample is omitted.
Supplying a missing file fails the run. The client has no embedded stable
root in its [channel profile](../../../../apps/cli/src/engine/signed-catalog/catalog-profile.ts).

The publisher also checks selected withdrawals, removed evidence, connection
changes and inherited default-route dependencies. Review these changes before
signing. Follow [catalog operations](../../../runbooks/operate-the-model-catalog.md)
and the [promotion plan](catalog-delivery.md#promotion-and-recovery) for
independent custody, owner and backup or approved limited mode, provenance,
regional retrieval, last-known-good recovery, rotation and the four-week log.
The rehearsal cannot establish any elapsed operating history.

## Coverage by provider

Counts use the exact provider, route and upstream ID in the comparison's
`coverage` array. A rate candidate is a normalized candidate for a selected
deployment. A client must still admit its time, units, scope and meters.

| Provider | Source | Public | Setup | Rate candidates |
|---|---:|---:|---:|---:|
| alibaba | 3 | 3 | 3 | 0 |
| amazon-bedrock | 28 | 28 | 26 | 1 |
| anthropic | 8 | 8 | 8 | 0 |
| deepinfra | 10 | 10 | 10 | 6 |
| deepseek | 2 | 2 | 2 | 0 |
| evren | 5 | 5 | 5 | 0 |
| fireworks-ai | 4 | 3 | 3 | 0 |
| gemini | 7 | 7 | 7 | 3 |
| meta | 3 | 3 | 3 | 2 |
| minimax | 3 | 3 | 3 | 2 |
| moonshotai | 2 | 2 | 2 | 0 |
| nvidia | 4 | 3 | 3 | 0 |
| openai | 13 | 13 | 12 | 1 |
| openrouter | 37 | 1 | 0 | 0 |
| subq | 1 | 1 | 1 | 0 |
| tencent-tokenhub | 2 | 2 | 2 | 0 |
| togetherai | 9 | 9 | 9 | 9 |
| xai | 1 | 1 | 1 | 0 |
| xiaomi | 3 | 3 | 3 | 3 |
| zai | 4 | 4 | 4 | 4 |
| **Total** | **149** | **111** | **107** | **31** |

The four [display additions](../../../../apps/cli/src/engine/signed-catalog/browser-listings.ts)
are one OpenAI, one OpenRouter and two Amazon Bedrock GPT-6.3 Astra routes.
For example, `relavium models explain openrouter/openai/gpt-6.3-astra`
preserves the upstream slash. It reports a public listing, limits and
unverified capabilities. It grants no route, account or price. Returning
from OpenRouter setup restores the previous query and row. The remaining
38 source records are 36 OpenRouter, one Fireworks AI and one NVIDIA.

The built executable was checked against **every source tuple** using
`node apps/cli/dist/index.js models explain <provider>/<model> --route <route> --json`
in an empty temporary home without credentials. For the 111 selected
records, compare the provider, route, full model ID, both token limits
including absence, streaming status and tool proof with `coverage` in
the publisher report. For the other 38 require exit 2 and `refused`.
The run returned 29 `builtin-catalog`, 78 `published-catalog`, four
`browser-only` and 38 refusals. All checks matched. The temporary home
contained zero files afterwards. This exercise checks the local answers
given to the operator. It cannot establish provider-side availability.

Of the 111 selected records, 80 lack a normalized price candidate.
The holds comprise 33 multiple invoice scopes, 30 unqualified billing
conditions, nine observation-only prices, six missing observations and
two calendar cases. The comparison also tracks 44 held declarations.
Treat these as a separate measure from price holds.

Five packaged EVREN records have recorded text streaming. Four have
an exact tool round trip. The exception is `glm-5.3`. None of these five
has a normalized price candidate. The other 102 packaged records and the
four display additions lack this publisher stream proof. Native adapter
tests and independent account membership remain separate evidence.
Review capability sources before exposing additional claims. The browser
withholds unsupported declarations from its verified filters.

## Request and accounting checks

The [official pilot](../../../../apps/cli/src/engine/official-responses-pilot.test.ts)
constructs a named choice in its harness. It tests 12 IDs through both
picker and shell choices, including tool continuation, cancellation,
reopening the database and cost attribution. Its 72 effort cases include
omission, `off`, `low`, `medium`, `high` and `max`. Of these, 68 reach the
injected exchange. Four unsupported `off` choices stop locally. Two models
map `max` to `xhigh`. The model list and price snapshot must both support
the required controls. The pilot does not make the live shell accept a
new built-in route.

The [protocol checks](../../../reference/shared-core/provider-protocol-profiles.md)
apply to both profiled adapters. The [stream reader](../../../../packages/llm/src/adapters/provider-event-stream.ts)
processes already delivered frames before yielding text. It combines
long runs of adjacent deltas within one read. Tests cover 255, 256 and
257 deltas, 1,024 ordered text fragments, a pending read, delayed cleanup,
an early consumer return and an abort following the first visible chunk.
The first error stays primary. A duplicate receipt followed by a conflicting
one in the same read downgrades the evidence, including after a failed
Responses event. Unverified identity cannot confirm a charge.

One scoped USD test confirms 37 synthetic microcents exactly once on
both early return and cancellation. The attempt sees the charge before
the observer runs. Missing or contradictory usage retains uncertainty.
No extra provider request is made to complete a receipt. See the
[accounting contract](../../../reference/shared-core/llm-provider-seam.md#invocation-correlation-repairs-and-late-receipts).

## Selection and recovery

- A complete environment account check returning one EVREN model offers
  exactly one default in setup and after refresh in connection management.
  An unlisted ID or a changed account at confirmation leaves the default
  unchanged. Temporary evidence stays in that invocation. The [resolution
  contract](../../../reference/shared-core/provider-and-model-resolution.md#account-discovery)
  distinguishes this from an owned durable observation.
- `/models` offers a project save only with a writable project scope.
  An inherited choice after a protected deletion keeps its revision.
  Both a new legacy value and `inherit` refuse the protected write.
  Reading the revision and previous value uses one database snapshot.
- The [selection store](../../../../packages/db/src/model-selection-store.ts)
  verifies session state at review and again in the conversion transaction.
  Active, idle and exported sessions are excluded. Both pending and incomplete
  receipts can still update costs. The storage check cannot retire a plan
  already held in an old process. Keep the [reader transition](provider-model-execution.md)
  disabled until that independent requirement is met.

## Browser and terminal measurements

Built the reviewed public site locally. Chromium and WebKit exercised
selection, nested details, removal, Back and Forward navigation, distinct
Bedrock IDs, Global and US tariff scopes and keyboard focus restoration.
The layouts covered 320×256, 320×568, 568×320, 667×375, 844×390, 390×844
and 1440×900. On return to the remaining chip the recorded vertical
position was unchanged in each engine. Firefox could not start its
local profile. These are automated browser checks without participants.

### Dense picker

Run `RELAVIUM_CATALOG_BENCH=1 pnpm --filter relavium exec vitest run src/engine/model-catalog-scale.test.ts`
on an otherwise idle host. The [scale test](../../../../apps/cli/src/engine/model-catalog-scale.test.ts)
uses an in-memory database, 300 providers, 10,000 model occurrences,
three warm-ups and 30 timed runs per case. It verifies the first visible
selection and the exact filtered ID. Typing and paste issue no additional
database statements, credential checks or route inspections.

| macOS arm64 · Node 22.23.1 | First render ms / statements | Warm open p50 / p95 ms | Paste p50 / p95 ms | Type p50 / p95 ms |
|---|---:|---:|---:|---:|
| One approved provider | 12.09 / 28 | 0.47 / 1.18 | 0.11 / 0.20 | 0.06 / 0.12 |
| All 300 approved | 185.08 / 29 | 4.16 / 5.28 | 0.91 / 1.14 | 1.85 / 1.91 |

The dense first render is a single cold sample. It needs separate
profiling before extrapolating the warm result to a first visit.
The highest sampled process RSS during the dense case was 471.78 MiB,
including Vitest, fixtures, database and the application. It does not
measure the CLI's retained heap. The [journey targets](provider-model-journeys.md#performance-and-invalidation)
for warm open and warm filtering are 150 ms and 50 ms respectively.
The fixture measures local projection and rendering, excluding terminal I/O.

In a separate run with Vitest forks and `--expose-gc`, the test collected
garbage before and after the open, filter and close loop. With 300 approved
providers the observed change was +14.83 MiB of JavaScript heap and
+3.34 MiB of process RSS. This short test cannot establish long-session
retention or peak resident memory. The first dense render took 185.59 ms
on this run.

### Built CLI

Each platform exercise uses the [prior comparison](implementation-log.md#final-terminal-comparison)
method. Use a fresh empty home, a monochrome 80×24 PTY, no provider
credentials and the corresponding migration directory for each build.
Rotate the three builds and reverse order on alternate rounds. Time
process start to the Home heading and Enter on `/models` to visible
controls on first open and reopen. Sample RSS after reopen. Each row
reports nearest-rank p50 / p95 over 30 independent processes.

| Platform and revision | Cold Home ms | First popup ms | Reopen ms | RSS after reopen MiB | Highest sampled RSS after reopen MiB |
|---|---:|---:|---:|---:|---:|
| macOS, pre-MVP-9 `cc340da35` | 532.18 / 600.80 | 25.18 / 30.90 | 19.18 / 27.94 | 171.27 / 173.83 | 173.83 |
| macOS, redesign base `5e7fe840b` | 596.92 / 631.46 | 34.30 / 37.70 | 11.89 / 18.77 | 221.81 / 225.83 | 226.06 |
| macOS, candidate `248b4355f` | 560.08 / 610.66 | 33.85 / 38.11 | 11.10 / 19.66 | 194.56 / 196.42 | 196.75 |
| Linux, pre-MVP-9 `cc340da35` | 469.50 / 563.97 | 43.25 / 47.52 | 38.80 / 44.19 | 190.67 / 196.04 | 196.25 |
| Linux, redesign base `5e7fe840b` | 514.85 / 607.22 | 48.70 / 54.51 | 27.78 / 35.00 | 244.51 / 247.23 | 247.23 |
| Linux, candidate `248b4355f` | 476.78 / 521.94 | 48.96 / 52.72 | 29.90 / 34.51 | 214.29 / 218.40 | 218.79 |

The macOS arm64 comparison used Node 22.23.1. Relative to the redesign
base, cold p95 decreased by 20.80 ms and post-reopen RSS p95 decreased
by 29.41 MiB. First open increased by 0.41 ms and reopening by 0.89 ms.
The cold p95 increase from pre-MVP-9 was 9.86 ms. Small differences
between distributions are descriptive and can include host noise.

Linux used Node 22.23.2 in a network-disabled arm64 container on the
same host. The CLI bundles used their own database migrations, the
container's installed dependencies and the locally verified native assets.
An initial harness without the migration directories failed before Home
and was excluded. Relative to the Linux redesign base, cold p95 decreased
by 85.28 ms and post-reopen RSS p95 decreased by 28.83 MiB. First open
decreased by 1.79 ms and reopening by 0.49 ms. Compare builds within
each environment. Container results do not qualify a native Linux desktop
or a Windows release.

## Review and verification

Each implementation group received two independent review rounds.
Reproduced findings were corrected and checked against the associated
fixtures. The source revisions below identify the implementation and
subsequent corrections in order.

| Repository and group | Initial | First review | Second review |
|---|---|---|---|
| relavium-catalog publication comparison | `d08eb97` | `96358a4` | `fae28fe` |
| Relavium staging and Responses | `4f25b6b58` | `37a52416c` | `851932f47` |
| relavium-catalog browser | `880e73e` | `a9169ca` | `0b92d81` |
| Relavium inspection, selection and accounting | `2a446bd58` | `0cb1bc9d5` and `c1beec649` | `9eaacdc3f` and `944728a61` |

A separate read of the standards and custody boundaries identified the
duplicate-then-conflicting receipt case. Both new tests failed on the
prior implementation and passed with `248b4355f`. The changes add no
runtime dependency, public SDK type or platform import in the engine.

- Workspace lint, type checking and tests passed across 28 tasks.
  The full run counted 46,423 passes and 96 skips. After the final
  two regression cases, all 85 LLM suites ran again with 2,896 passes
  and 11 skips. Seven targeted CLI files ran with the external staging
  input and passed 207 tests, including the worker, session and
  installation exercises. These runs overlap.
- The final workspace build and formatting check passed all eight tasks.
  The runtime contract export still matched the digest above.
- `pnpm smoke:cli-package` passed 177 controls and ten installed-command
  cases on macOS arm64, Node 22.23.1. The isolated local copy of
  `248b4355f` used the frozen lockfile and the existing complete native
  inventory after validating its source and build inputs against this
  checkout. Package SHA-256 was
  `6dc1588ddb2ccafd40e98e4e7e5bb1291d8ccb27e190eaa8a13cec2f8b4c491e`.
  The host result leaves the required CI platform matrix open.
- The publisher passed 50 Python tests, type checking and 51 Node tests
  on macOS. The Linux-only reference gzip check was skipped there. A
  separate network-disabled Linux run on Node 22.23.5 with the pinned
  runtime contract and `CATALOG_CHECK_GZIP_REFERENCE=1` passed all 52.

## Remaining evidence to collect

1. **Distribution.** Reconcile the five holds, sign through the qualified
   publisher and prove retrieval, recovery and rotation across the intended
   environments. Keep operational records from the actual trial.
2. **Inference.** For each named deployment, record the exact account scope,
   terms, allowed controls, usage, pricing, refusal, cancellation and
   recovery evidence with an authorized spend limit. Start with the
   intended starter. Restrict activation to qualified operations.
3. **Compatibility.** Exercise previous readers and writers alongside
   each affected selection store. Prove the process drain, reviewed
   conversion and recovery path. Preserve old defaults when any part
   remains uncertain.
4. **Usability.** Include at least five representative participants with
   consent. Time first setup, selection, recovery and next-day reopening
   separately. Check that people can name the destination, tool access
   and possible charge before confirming. Capture abandonment, wrong
   selections, assistance and lost work. Include Windows, real terminals,
   assistive technology and long sessions. Retain only redacted results.
