# Provider and model implementation log

[MVP-9](../mvp-9.md) · [Plan and acceptance gates](provider-model-redesign.md#implementation-and-review-plan) · [Reproduction inputs](provider-model-evidence.md)

## PR #108 merge checkpoint (2026-12-16)

[PR #108](https://github.com/HodeTech/Relavium/pull/108) merged `development`
into `main` at 06:40:01 UTC. The [merge commit](https://github.com/HodeTech/Relavium/commit/6d7f4c291829dd3fefe405ff2283b3583fa27ad9)
`6d7f4c291` joins `859cc1df5` and `36b0f6182`. The PR head and merge share
tree `8a8d7e9ff`. The PR covered 88 commits and 347 files.

**MVP-9 is complete under [ADR-0227](../../../decisions/0227-use-provider-evidence-for-interactive-catalog-models.md).**
[PR #106](#pr-106-merge-checkpoint-2026-12-13) delivered the foundation.
[PR #107](../mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15)
integrated the network tools. PR #108 completed the following work.

- [x] Integrate provider and model selection, account limits, capability
  evidence and effort controls. Preserve project choices and recheck
  retained adapters when signed evidence changes.
- [x] Bind worker spending and optional Auto review to the selected
  connection. Recheck withdrawals and account changes before using a verdict.
- [x] Reconcile streamed responses and usage, correct price history and
  protect retained model restrictions. See the [review corrections](#pr-108-corrections-2026-12-16).
- [x] Integrate [manual signed setup](#manual-setup-14-2026-12-16) and
  the [packaged handover](handover-2026-12-15.md). The current profile
  keeps bundled prices and requires an explicit update.

### Verification by revision

[CI for the review corrections](https://github.com/HodeTech/Relavium/actions/runs/49726837648/attempts/2)
passed all 30 jobs at `fcdd3d914` after retrying a macOS arm64 runner
allocation failure. The [final commit](https://github.com/HodeTech/Relavium/commit/36b0f61829eb4dae5abb4c1cf0db9b579afdc2f0)
added the installer, manuals and site tooling. Its [website checks](https://github.com/HodeTech/Relavium/actions/runs/49736825422)
passed. The final PR and merge Sonar quality gates failed on the
[installer lifecycle finding](../../deferred-tasks.md#website-installer-lifecycle-scripts).
The website publication decision leaves that finding open.

The [final development run](https://github.com/HodeTech/Relavium/actions/runs/49736818361)
was [cancelled by the maintainer](https://github.com/HodeTech/Relavium/runs/153217393121).
The [merge run](https://github.com/HodeTech/Relavium/actions/runs/49736851443)
passed all 30 CI jobs on its first attempt. These included eight native
profiles, the package build, four installed CLI checks, Windows tests,
engine coverage, workspace checks and the filesystem, secrets, wire and
usage controls. Sonar reported separately.

### Website and catalog verification

The [website deployment](https://github.com/HodeTech/Relavium/actions/runs/49737498898)
published `6d7f4c291` after the receiver and Caddy upgrade. The previous
release passed preview and restoration before the switch. The approved
archive and local package shared SHA-256
`88c0fef9c6471dbb3095f0f992a15a420408d50696b44c0719144943b6258cf7`.
HTTPS readback matched the 37 files, including the custom 404, plus
`/docs` and `/docs/?lang=tr`. The [manual](https://relavium.ai/docs)
and [installer](https://relavium.ai/install.sh) are live.

The existing www DNS alias lacked a TLS host. The [site configuration](../../../../infra/hetzner/website-public.caddy)
in `87a64851f` was applied separately after publication. Both HTTP and HTTPS
returned 308 directly to the apex, preserving paths and queries across
ten checks. The [public check](../../../runbooks/deploy-website-to-hetzner.md#verify-the-www-redirect)
also passed locally against the published archive. The .com apex still
redirects to [relavium.ai](https://relavium.ai/).

The [catalog merge](https://github.com/HodeTech/relavium-catalog/pull/9)
at `9237056` reproduced the [live catalog](https://catalog.relavium.ai/catalog/).
All 43 browser files matched over HTTPS, including the custom 404.
The five stable 1/4 files and three immutable 1/3 files matched the
[release receipts](https://github.com/HodeTech/relavium-catalog/tree/9237056888eeec8d7a75b5fb080e88770146bece/releases/stable).
The compiled CLI installed the live setup in a fresh home. A second
home imported the export. Each verified the 1/4 manifest digest,
20 providers, 138 deployments and zero signed price rows. The existing
operator profile was untouched. No catalog redeployment or signing was needed.

### Remaining work

Start [MVP-12 unit 0](../mvp-12/verification.md#unit-0--capture-before-changing-behaviour)
from the integrated tree. Continue [Web qualification](../mvp-7/results.md#what-remains-to-qualify)
in parallel. Full pricing migration, automatic updates and further
[live provider checks](#live-protocol-checks-2026-12-16) remain distinct
from the packaged scope. MVP-10 owns CLI publication. The website
installer still targets the published package, currently `0.1.1`.

## PR 108 corrections (2026-12-16)

The [review](https://github.com/HodeTech/Relavium/pull/108)
covered `fd2a00cd4`. At that revision the PR reported 47,641 passing
workspace tests, 96 skipped and 1,226 acceptance-tool tests. The counts
in the [handover](handover-2026-12-15.md) belong to earlier checkouts.
The [CI run](https://github.com/HodeTech/Relavium/actions/runs/49682777001)
lost its macOS arm64 job before runner assignment. The
[merge checkpoint](#pr-108-merge-checkpoint-2026-12-16) records the later runs.

- Keep the project deployment through standalone startup. A retained
  plan cannot adopt a replacement credential. Check the reviewer
  recipient and withdrawals again when a verdict returns. Keep pre-send
  credit refusals out of the failure count.
- Recheck cached capabilities after a signed update. A fixture narrows
  EVREN vision support and compares fresh and retained resolution.
  Preserve independently qualified JSON requests. Interactive privileges
  follow the selected connection, including a worker on that connection.
  A different fallback or an auxiliary operation such as compaction
  still needs its own qualification. The [reviewer exception](../../../decisions/0230-bind-the-reviewer-to-the-selected-chat-connection.md)
  only covers the bound primary connection.
- Preserve explicit account limits independently of temporary context
  clamps. Already discarded evidence needs a fresh observation.
  [Storage guards](../../../reference/shared-core/database-schema.md)
  cover restrictions retained across an absent model. Exercise different
  price waits and history expiry on the full-price test channel.
  [Manual setup](../../../reference/shared-core/signed-model-catalog.md#current-stable-scope)
  still refuses price installation.
- Exercise protocol conflicts, interrupted reads and complete and partial
  receipts offline. In the CLI, distinguish unknown costs, unavailable
  connections, disabled MCP registrations and rejected requests.

All 49 original test files passed together after correction (2,273 cases,
one skipped), including the local reseat ratio check. All 1,227 acceptance
tool tests and 21 reviewer evaluations passed. The packaged chat fixture
simulates the portable key lock on Windows. It exercises account rotation
and deployment checks without claiming OS key storage qualification.
These tests make no new live provider or production quality claims.

### Review follow-up

Two rounds with independent reviewers included a dedicated review of
connection authority. The first covered the Auto disclosure before the
first authenticated turn, contradictory provider events, loss of the
selection journal, per-process test isolation and corrections to a
previous price while another meter changes. The second covered shifted
price dates, identical reissues, stale effort labels, Home Auto disclosure
and final text parts that disagree with the terminal response. A verified
reviewer decision is still conditional on the connection at use.

For a local comparison with `9ccd5bc99`, alternating two prices across
1,000 half-hour periods and one open interval produced the same result on
day 60. Four reads on macOS arm64 with Node 22.23.1 took 821–2,272 ms
before coalescing equivalent billing references and 42–47 ms afterward.
A separate comparison of 18 generated schedules at 17 points each agreed
on all 306 results. These synthetic checks cover the full-price path.
They do not predict live latency or measure every possible tariff.

After the second round, the combined lint, typecheck, build, formatting
and test run passed 29 tasks (47,739 tests passed and 96 skipped across
seven workspaces). All 1,227 acceptance-tool tests passed with three
concurrent test files. Compiled CLI smoke, migration sync, the 21 reviewer
evaluations, isolated wire controls and the catalog contract passed.

The local package check stopped at `INCOMPLETE` with only the development
macOS ARM64 asset installed. Use the [CI package and consumer checks](https://github.com/HodeTech/Relavium/pull/108/checks)
for the eight native target receipts. This local check preceded the merge.

## Session review and Responses compatibility (2026-12-16)

[ADR-0230](../../../decisions/0230-bind-the-reviewer-to-the-selected-chat-connection.md)
covers an opt-in, isolated reviewer request on the selected connection.
The [account test](../../../../apps/cli/src/chat/catalog-reviewer.test.ts)
exercises Meta, SubQ, xAI and EVREN with controlled responses and a real
temporary session store. It checks spending, tool isolation and key changes.
The [Responses tests](../../../../packages/llm/src/adapters/openai-responses.test.ts)
cover missing reasoning summaries, an optional trailing end marker, token
subsets, contradictory receipts and interrupted streams. These fixtures
cannot identify the exact bytes of an earlier live request.

Two review rounds exercised account changes before and during a call,
withdrawals on a retained route, timeouts during synchronous checks,
reconnection, model origin after clearing a chat and ambiguous verdicts.
Further checks covered Muse Ember 1.1 at maximum effort and Grok 4.7 at
high effort. An unfinished function call or changed message ID must never
release a tool. A rejected HTTP request carries a fixed diagnostic in both
chat renderers, including when a spending reservation remains open.
The [dispatch test](../../../../apps/cli/src/engine/signed-catalog/catalog-install.test.ts)
admits all four historical OpenRouter models and excludes the two additions
when the earlier signed catalog is selected.

### Live protocol checks (2026-12-16)

The operator authorized two synthetic requests per provider with at most
128 requested output tokens each. These checks used the approved connections
without sending project content or retaining response bodies.

- Muse Ember 1.1 at maximum effort returned a completed stream with a
  colon-delimited reasoning item ID and a trailing end marker. The prior
  parser rejected that ID. The sanitized fixture reproduces the observed
  counts of 462 input tokens, zero cached and 84 output including 73
  reasoning tokens. A separate forced named choice returned HTTP 400.
  [Meta documents automatic choice only](https://dev.meta.ai/docs/tool-calling).
  The corrected tool selection path was exercised offline.
- Both Grok 4.7 requests returned HTTP 400. The second response explicitly
  rejected the saved API key. The parser now recognizes that bounded
  authentication response and gives the user key repair guidance without
  echoing server text. Successful generation on that account remains
  unverified. [High effort is supported](https://docs.grok.com/developers/model-capabilities/text/reasoning).

### Manual setup 1/4 (2026-12-16)

[Catalog PR #8](https://github.com/HodeTech/relavium-catalog/pull/8)
added OpenRouter Juice 1 and Qwen3.8 Flash Next. The
[browser release](https://github.com/HodeTech/relavium-catalog/actions/runs/49673895655)
and the separately signed [stable 1/4 record](https://github.com/HodeTech/relavium-catalog/pull/9)
cover the same 138 deployments. The maintainer approved the transition using
the new development client. Earlier builds with the same version string
can lose access to four OpenRouter deployments after updating. Follow the
[upgrade procedure](../../../runbooks/operate-the-model-catalog.md#check-the-manual-release).
The new client recognizes the exact 136-deployment setup from 1/3 without
extending that exception to other subsets.

The pointer advanced on December 15 at 23:39 UTC. Both HTTPS reads matched
the five wire assets. Isolated homes verified upgrade from 1/3, repeated
installation, offline export, import and rollback rejection. All 138
route-specific `models explain --json` results matched the packaged
client both offline and after the live upgrade. The existing publisher
authorization, four tool proofs and built-in price floor remain intact.
The packaged TypeScript module now carries JSON text. Setup decodes it
once before validation. The client, contract and native export hashes
are unchanged.

## Delegated chat follow-up (2026-12-15)

On `development`, [ADR-0228](../../../decisions/0228-keep-interactive-model-support-on-the-chat-deployment.md)
extends interactive model support to workers on the chat's retained connection.
A Savant specialist had stopped before dispatch with a price and token warning.
[The regression test](../../../../apps/cli/src/delegation/catalog-worker.test.ts)
now exercises three read tools, two usage receipts and a key change. A separate
[provider matrix](../../../../apps/cli/src/home/portable-provider-setup.test.ts)
checks nine packaged providers with and without tools.

A separate security review and two review rounds covered deployment
identity, spending, tool grants and activity history. Workers retain the live
connection. [Legacy one-use policies](../../../../apps/cli/src/commands/provider-route-discovery.test.ts)
also check it before claiming the grant. A refused worker leaves the grant
available. The activity view distinguishes incomplete costs from confirmed
totals, including after resume. See the
[delegation contract](../../../reference/contracts/delegation-io.md#the-read-only-floor-child-delegation-and-depth)
for the resulting behavior.

Additional local checks exercised a model-issued delegation, nested work,
a resumed chat, missing usage and explicit limits. Simulated metered
replies for SubQ and Meta produced matching worker and root totals.
No paid provider calls or catalog changes were made.

The final lint, type check and test run passed all 28 tasks, with 47,529
tests passing and 96 skipped. All seven build tasks passed. The
[intermittent Home picker timeout](../../deferred-tasks.md#pr-107-provider-label-timeout)
occurred in two earlier runs and remains under investigation.

## Packaged catalog handover (2026-12-15)

The [local acceptance record](handover-2026-12-15.md) updates the
post-merge list below. The packaged provider changes and local MCP work
are complete on `development`. The next product increment is
[MVP-12](../mvp-12.md). Keep the [earlier measurements](#final-terminal-comparison)
and the rollout register as dated evidence.

## PR #106 merge checkpoint (2026-12-13)

[PR #106](https://github.com/HodeTech/Relavium/pull/106) merged `development`
into `main` at 01:43:58 UTC on 2026-12-13. The [merge commit](https://github.com/HodeTech/Relavium/commit/7d0c44f0e227be43b30897087de27df1222cf83f)
`7d0c44f0e` has parents `ee5514136` (PR #105) and `b9cd41a5f` (final PR head).
The head and merge have the same Git tree, `a0e4b2128`. The 368 commits
changed 875 files. This closes the implementation and review of the
submitted changes. The [subsequent handover](#packaged-catalog-handover-2026-12-15) covers the local qualification that remained open at merge.

### Completed in the merge

- [x] Land the [provider and model lifecycle](../../../reference/cli/provider-and-model-management.md)
  in Home, chat and the shell. Connect an account, select and explain an
  exact deployment, preserve the choice through resume and review checks.
- [x] Merge the [four redesign steps](#document-review--2026-12-12),
  [review corrections](pr-106-corrections.md) and [qualification follow-up](qualification-2026-12-13.md#follow-up-verification).
  These include account-aware discovery, ordered route selection, spending
  and recovery, qualified draft preparation and delegated attempt accounting.
- [x] Include the public directory, bundled setup choices, signed catalog
  verification and offline recovery exercises. The [publisher check](catalog-delivery.md#first-joint-change--reproducible-comparison)
  belongs to a separate repository and revision.
- [x] Merge [MCP management](../mvp-9.md#step-6-mcp-implementation-and-review--2026-12-07),
  including credential binding, discovery, selected local stdio tools,
  consent, cancellation and withdrawal. Network use by the built-in agent
  still depends on [MVP-7](../mvp-7/network-mcp.md).
- [x] Record the [MVP-7 plan](../mvp-7.md), ADR-0215 and ADR-0216.
  The final commit changed documentation only. Search, page reading and
  built-in network MCP remain inactive.

### Verification at the merge

| Revision | Verified result |
|---|---|
| Final PR head `b9cd41a5f` | [CI run 49046595153](https://github.com/HodeTech/Relavium/actions/runs/49046595153) passed all 30 jobs, including all six filesystem and secrets shards, workspace checks, targeted Node 22 compatibility, the engine coverage job and four installed CLI environments. |
| PR checks | 31 successful checks including [SonarCloud](https://github.com/HodeTech/Relavium/runs/150867001383). CodeRabbit and Sourcery skipped their reviews. The earlier failures in the PR description and [correction log](pr-106-corrections.md#merge-conditions) refer to older commits. |
| Merge `7d0c44f0e` | [CI run 49052661724](https://github.com/HodeTech/Relavium/actions/runs/49052661724) started separately on `main`. It was still running when this checkpoint was recorded. |

The SonarCloud quality gate passed with 511 new issues, zero accepted
issues, zero security hotspots, 1.3% duplication and 0.0% reported coverage
on new code. The [engine coverage job](https://github.com/HodeTech/Relavium/actions/runs/49046595153/job/150866396646)
enforces line and branch coverage for LLM and MCP and measures core.
Its scope differs from SonarCloud's new-code metric. Review the findings
and coverage reporting separately. The green checks do not certify the
full Node matrix or interactive platform behavior.

### Work after the merge

This list records the handoff on December 13. For current priorities see [the roadmap](../../current.md).

1. Start [MVP-7 unit 0](../mvp-7.md#delivery-order) against this baseline.
   Check the network policy and review the integrated Web and MCP path
   before enabling it.
2. In parallel, address the [six catalog holds](qualification-2026-12-13.md#publisher-comparison)
   and [remaining qualification evidence](qualification-2026-12-13.md#remaining-evidence-to-collect).
   Keep official Responses in the offline pilot, retain compatible writers
   and follow the [rollout register](#rollout-register) for each consumer.
   Finish the [release evidence](provider-model-journeys.md#release-evidence)
   and V7 handover before closing MVP-9.
3. [MVP-10](../../current.md#next-work--the-cli-mvp) owns the release
   decision and npm publication. The merge did not publish v0.2.0.

## Implementation record before merge

The original handoff ends at `a14124625`. The [PR #106 correction record](pr-106-corrections.md)
tracks subsequent changes, their verification and the remaining external checks.
The [2026-12-13 qualification record](qualification-2026-12-13.md) follows
that work with the two-repository rehearsal, Responses pilot, account
selection and cost corrections, reviews and terminal measurements.

## Document review · 2026-12-12

Three independent readings preceded implementation at `5e7fe840b`.
The [execution plan](provider-model-execution.md) now separates generated
ambiguity from portable authored defaults, protects a new choice against a
reader that strips unknown fields and binds retries to the same occurrence.
The [journeys](provider-model-journeys.md) require durable account order and
an independently owned test of an active credential. The [catalog plan](catalog-delivery.md)
retains local pricing and requires a recovery artifact before transition.
[ADR-0210](../../../decisions/0210-bind-each-plan-entry-to-its-selected-deployment.md),
[ADR-0211](../../../decisions/0211-send-once-and-recover-by-operation-outcome.md)
and [ADR-0212](../../../decisions/0212-preserve-operator-intent-across-provider-refreshes.md)
were adopted in `a8d2cf85b`. They define the target and its activation conditions.

The existing 257-round replay exceeded its 15 s timeout under concurrent
workspace load. `097d92f61` initially increased the timeout to 60 s. The
isolated export control enforces a 15 s ceiling. `5204048af` restored
the original limit. The unchanged workload took 7.33 s in a focused rerun.

## Step 1 · Native transport · 2026-12-12

`e0a070bc6`, `d8e6ea6ed` and `fae352571` cover the seam, turn, allowance and
CLI. The initial negative test reproduced the incompatible call.
[Adapter checks](../../../../packages/llm/src/adapters/openai.test.ts)
now cover generate and stream. The [fallback test](../../../../packages/llm/src/fallback-chain.test.ts)
checks skipped attempts and credential reads. The [packaged roster test](../../../../apps/cli/src/engine/published-model-roster.test.ts)
checks all four starters, all twelve packaged OpenAI routes, a local tool
refusal and the retained legacy text path against a recording fetch.
These tests make no paid requests. No new protocol has been activated.

The [scale test](../../../../apps/cli/src/engine/model-catalog-scale.test.ts)
ran with 300 providers after the parallel workspace checks stopped. Thirty
timed iterations after three warmups gave these local measurements.

| Projection | p50 ms | p95 ms |
|---|---:|---:|
| Connected drafts | 0.21 | 0.65 |
| All drafts and built-ins | 324.04 | 338.10 |
| Approved draft store only | 33.34 | 33.95 |
| Connected approved models | 353.70 | 370.00 |

The dense load alone exceeds the warm picker target. Retain the same
fixture alongside the terminal gate. The [predecessor exercise](provider-model-evidence.md#predecessor-session-readers)
also identified a pre-existing transcript incompatibility in the reader compiled from the `v0.1.1` source.

### First review

Two independent cumulative reviews and a separate D64 sitting identified
the native option precedence, context window, preflight key, mixed skip,
diagnostic origin, chat selection and successful receipt cases. The added
fixtures reproduced the native tool send, wrong window and key refusal.
Corrections cover the effective Chat Completions tool and function fields,
the fallback window before capture, and the first eligible credential on
fresh and restored chats. A mixed skip retains multiple reasons. Only a
local chain refusal carries the specific private-safe protocol explanation.
The picker distinguishes tool-bearing chat from text-only use. A real
chat host with a synthetic stream now verifies the legacy API path, model,
attempt and exact token counts that reach the usage writer. The old receipt
does not identify the API independently.

Workspace lint, types and tests completed with 28 successful tasks and the
build completed with seven. The CLI reported 32,962 passing tests and 83
skips on the initial implementation. An earlier overlapping run picked up
a partially updated picker fixture and failed a timing ratio. Both passed
on a clean repeat with unchanged assertions.

### Second review

Two new reviewers and a new D64 sitting traced the same eligibility rule
through Home, startup, resume, send and the default picker in `/providers`.
Using raw authored tools was insufficient. Examples included an unwired
`ask_user` delegate, an MCP-only grant and a tool-bearing plan without
an eligible fallback. Check a stable grant after host wiring. Leave a
mode-dependent or MCP-only choice to the chain. Home uses the built
session's bound resolver. An authored text-only reseat stays available
under This chat. Neither new-chat default picker can save the restricted
row, and local declarations do not qualify an alternative. Missing credentials
and protocol restrictions are reported separately.

The three control suites for the session host, account setup and picker
passed 264 tests with one skip. The LLM and core runs after the first
review passed 2,771 and 6,477 tests respectively. Tests use synthetic
keys and transports. The legacy receipt confirms the model and token
counts but carries no independent deployment proof.

## Step 2 · Resolution and persistence · 2026-12-12

The first implementation ends at `784c7b30c`. Shared references retain
the effective pair, ordered occurrence and retry budget. Core exposes
one occurrence resolver for sessions and workflow nodes. Native and
reviewed catalog projections consume pure operation decisions. Migrations
0052 and 0053 introduce protected choices, registration provenance,
ordered reviewed inventories, a local native publication revision and
durable diagnostic ownership. Protected product writers and named
protocols remain inactive. See [the storage contract](../../../reference/shared-core/database-schema.md)
and [predecessor results](provider-model-evidence.md#protected-conversion-exercise).

### First independent review

Two fresh reviews and a separate D64 sitting requested changes.
The following cases were reproduced locally.

- A repeated pair could pass preflight by borrowing the primary route.
  An injected refusal could be lost in the legacy wrapper or auxiliary
  calls. Recheck every position before key or MCP setup. Resolve the
  actual auxiliary model and each job status read independently.
- An earlier installer set the ownership bit on a name collision.
  Require matching provenance for positive catalog authority. A prior
  managed bit alone keeps restrictions and requires explicit revision
  review. Separate conflicts from actionable catalog changes and refuse
  unreadable project choices before using any other default.
- Native environment evidence could survive restart and older network
  completions could overwrite newer listings. Keep environment results
  in the invocation. Migration 0054 orders keychain refreshes. A
  superseded reviewed refresh is no longer reported as a saved result.
- Preserve unknown account coverage. Apply explicit negative capabilities
  to projected and governed behavior. Keep the review action when a
  supported publication adds a previously unknown local route.

The [native fixtures](../../../../apps/cli/src/engine/published-model-roster.test.ts)
compare 29 packaged rows on each of two endpoint classes. The
[reviewed fixtures](../../../../apps/cli/src/engine/reviewed-model-differential.test.ts)
compare 19 projections with the predecessor on the same database and
classify intentional changes. These cover the named consumers only.
The first workspace attempt passed all 1,423 database tests. CLI failures
included two archived-connection fixtures, a mixed-revision test and
a synthetic media producer's five-second startup deadline. A clean
targeted run passed the 16 media checks, 213 CLI cases with one skip and
169 package cases after corrections. No external credentials were used.

### Second independent review

Two new reviewers and a separate D64 sitting evaluated the cumulative
implementation through `f8bbfbd6b`. They identified differences across
the command, builder and workflow launch layers and the operator-facing
provider list. Workflow startup and resume now check effective ordered
entries per node, with the same retry budgets as core. A refused node
cannot disable a sibling's identical pair or a job status read. Shell
resume checks the stored destinations before interactive setup.
The inventory tests cover bundled-only, signed and unproven legacy
registrations, including retained approvals. Loss of the protected
choice table after migration is an error.

The native path also needs a barrier **before** an OS change. Migration
0055 retires prior evidence on entry to a mutation and keeps a separate
positive ID set so local prices and successful empty inventories retain
the correct check time. A failed publication cannot confirm the new
account. Out-of-band OS edits and separate homes remain outside this
proof. Native inventory omission cannot deny access.

Two independent contract builds produced identical output with manifest
SHA-256 `72901763730bde3348bec342b09f9507fb5b5da4129bf08152c8ca1e24570a4a`.
The publisher's runtime loader accepted that contract at `994643b`. This
establishes a baseline for the [publisher comparison](catalog-delivery.md#first-joint-change--reproducible-comparison).
It confers no production signing or release authority.

Round two verification included the shared, LLM, core and database suites
(1,924, 2,787, 6,481 and 1,428 passing tests), workspace static checks and
builds. After the final native changes, 393 focused CLI, 43 migration and
route and 76 database tests passed. Chat had 206 passes before the last
manual membership recheck, whose affected case passed again. An
environment-only result lives for one invocation. A later process cannot
derive a previously unseen ID from it. Explicit legacy recovery requires
the exact historical ID. These focused reruns do not count as a full CLI
suite on the final revision.

## Step 3 · Selection, physical attempts and the Responses pilot · 2026-12-12

The step spans increments 4–6 of the [redesign](provider-model-redesign.md).
The review range starts after `e0ada269f`.

- **Local choice.** The popup can reuse prepared local observations, route
  indexes and prices. Live revisions, time and eligibility still matter.
  A material change asks for a new decision. Typing into an already prepared
  list makes no database, verifier or keychain calls in the scale fixture.
  Account checks share a concurrency bound per history handle.
- **Physical starts.** The chain checks the current connection at handoff,
  preserves authored retry limits and estimates the selected request. A
  retained late receipt can settle spending after an uncertain start.
  Automatic queue release and node restart now distinguish an unsent
  refusal from a possible delivery. An injected adapter without a physical
  dispatch marker retains the legacy behavior.
- **Diagnostics.** Saving a native credential and sending a billable
  generation are separate operations. List verification requires an exact
  batch preview. The noninteractive deep report skips generation. An
  uncertain diagnostic remains visible after restart. Diagnostic history
  never grants permission to repeat a call.
- **Protected sessions.** Migrations 0056 and 0057 add the original
  deployment to a protected session's receipt, index diagnostic history
  and initialize existing canonical key references without inheriting
  account observations. The writer guard covers pending admission, effect
  allocation and transcript commit. A late settlement uses the original
  receipt even when the operator has already changed the selection.
- **Offline Responses experiment.** The [actual session exercise](../../../../apps/cli/src/engine/official-responses-pilot.test.ts)
  drives two exact rows through streamed text, reasoning, an effect and its
  result. A second frame completes the answer. The session closes, the
  database reopens, and a new turn resumes without replaying an effect.
  After review the greeting and both tool rounds produce three complete
  16-input and 4-output receipts totaling 9,000 microcents for the starter
  and 10,800 for Terra. A fourth, interrupted send remains incomplete. No encrypted bytes survive in the event stream or
  SQLite file. The ten other packaged IDs are individually held. A
  text-only selection cannot dispatch tools. No runtime setting installs
  this fixture or changes the built-in protocol.

The scale fixture ran 30 warm trials per distribution with exposed GC.
At 300 providers and 10,000 repeated model names, open, paste and typing
p95 measured 7.93, 2.46 and 4.58 ms. The sparse case measured 1.44,
0.29 and 0.20 ms. The first uncached dense composition took 247 ms and
29 prepared SQL statements. The dense Vitest process peaked at 400.31 MiB
RSS, retaining 4.25 MiB RSS and 16.03 MiB heap after GC. The fixture uses
synthetic approvals. These numbers measure reducer and popup composition.
A cold miss still builds synchronously and policy-priced views recheck
their volatile inputs. The [qualification matrix](provider-model-journeys.md#performance-and-invalidation)
separates packaged evidence and real operator trials.

A preliminary rotating 30-pair PTY run on Apple M5 Max with Node 22.23.1,
a fresh empty home, no provider credentials and an 80×24 monochrome display
compared the three locally bundled entries. The Step 3 build preceded
the final upgrade migration and consent edits. Other tests ran concurrently.
Measure from process creation to the Home heading and from Enter to model
controls on the second open. These are whole-process samples.

| Revision | Home p50 / p95 ms | Warm popup p50 / p95 ms | RSS after popup p50 / p95 MiB |
|---|---:|---:|---:|
| Pre-MVP-9 `cc340da35` | 639 / 1174 | 16.69 / 24.62 | 172 / 175 |
| Redesign base `5e7fe840b` | 725 / 1098 | 9.45 / 13.04 | 225 / 228 |
| Step 3 sample | 702 / 1393 | 10.16 / 18.35 | 225 / 231 |

Cold p95 exceeded the proposed regression bound under contention.
Already before the popup the median RSS values were 175, 212 and 216 MiB.
The older memory finding remains open. Repeat on an idle machine before
drawing a release conclusion.

The package runs passed 1,924 shared, 2,803 LLM, 6,484 core and 1,429 DB
tests. Targeted checks after the credential lifetime and upgrade edits
passed another 30 package and 59 CLI cases. Broader CLI testing and
independent reviews follow on the integrated revision.

### Step 3 first independent review

Two full reviews and a dedicated D64 sitting covered `e0ada269f..9bfd2e8b2`.
The workspace run on the initial change exposed old doctor consent
fixtures, key bootstrap doubles and replay expectations. The corrections
use the real accounting store and the configured database. The offline
executor still exercises the original retained-result mismatch matrix.
Charged invocations now prove zero repeated sends.

- Session continuity covers follow-up messages and the last handoff.
  A changed connection keeps queued input local. The same native choice
  has an explicit reconnect action. When a retained host observes an OS
  edit, its pickers withhold prior discovery and freshness until publication.
  External edits before this process are outside the comparison.
- Operator, project and effective defaults are read again before mutation.
  Search releases the original focus pin. A filter cannot settle an
  ambiguous identity. Declared tools and verified alternatives are distinct.
- Unpublished environment accounts need individual checks. Interactive
  confirmation and credential retrieval must agree. A custom 429 remains
  uncertain. An unqualified custom 400 cannot trigger tuning repair. A
  qualified omission cannot suppress the next request's temperature.
- A protected terminal receipt rejects conflicting duplicate totals.
  Pending or settled sibling work cannot re-enter a paid loop during
  accepted media recovery. Recovery retains the interrupted leg on restart.
- The Responses matrix now uses the CLI persister, real receipt owner,
  cancellation during dispatch, revocation before transport, the next
  tool-round context limit and reopened history. Keyboard selection and
  shell model parsing share the isolated qualified fixture. Its shell route
  and text-only intent are test inputs. Production built-ins still reject
  an explicit named route.

Focused reruns included 114 lifecycle and accounting cases, 36 discovery
cases, 15 disposition cases, 27 replay scenarios, 266 model and doctor
renderings, and 12 offline pilot cases. These overlapping runs cannot be
added to obtain a unique test count.

### Second independent review

Two new general reviewers and a separate reviewer examined the combined
step through `c54c27282`. The first broad CLI run caught seven failures
while fixes were underway. Two assertions had seen different revisions,
two setup tests depended on the previous configuration read order, two
custom endpoints expected a definitive refusal and the pilot did not use
the real deadline host. Repeating cancellation with that host reproduced
a conflict between provisional and final incomplete evidence.

- `288a624c7` through `2a84af7b3` recheck the active price interval, repair
  state and connection. An earlier unresolved check is visible even beyond
  the latest history page. Disclosure and admission refer to the same record.
  A live owner can refine incomplete evidence once counted. Retirement
  still rejects conflicting evidence. The 12 pilot cases and four protected
  store tests passed against the rebuilt store.
- `8e4058ce3` and `d3b105d2b` preserve the issuing target across cooldown
  expiry and hold queued input after uncertain compaction. Cancellation
  and observer failure cannot convert that result into a new send.
  The focused interaction and queue suites passed 431 tests.
- `08e769b04` and `087f9e79b` narrow the earlier recovery result. Mixed
  recovery needs a host reader bound to the original job and account.
  Unmarked CLI history cannot supply that proof and stays parked. With
  a proven reader a lookup fault keeps the job. A confirmed terminal
  result or deadline settles its node at the accepted charge. The focused
  suites passed 425 core and 26 CLI tests, including offline Gemini calls.
- `7873d738d` and `f1fd07b38` compare the project owner, revision and
  defaults in the transaction. Operator publication rechecks current
  settings before rename. Reconnection, changing the provider in place,
  discovery refresh and an invalid config retain an explicit remedy.
  The focused scope and connection run passed 315 CLI and two DB tests.

## Step 4 · Consumer and catalog qualification · 2026-12-12

1. Exercise ordered resolution in the production CLI session and workflow
   hosts. Preserve the portable grammar, legacy route and original protected
   writer gates. Compare actual transport and store outcomes independently.
2. Compare the client contract with the publisher selection and directory.
   Rehearse trust and withdrawal with disposable offline fixtures. Keep
   activation separate from verification.
3. Measure startup and repeated use. Reduce unnecessary SDK work, check
   import boundaries and document each retained path and its exit condition.
   Verify both repositories and use two fresh review rounds.

### Initial integration

The preceding CLI pass recorded 33,069 successes, 83 skips and 19 failures.
Eighteen historical header tests inserted the pre-migration revision into
a migrated store. `628c73014` models the actual 0057 result. The remaining
tool-group keyboard check passed on rerun together with all 47 historical
header cases and the other 15 tool-group tests. This rerun is separate
from the integrated suite.

- `0da8bcd81` and `981b12bb7` defer Gemini SDK evaluation. The emitted
  import and adapter ownership are checked by the bundle test. The
  focused adapter suite passed 249 cases with one skip.
- `f68512a24` installs the ordered resolver. The CLI tests exercise
  a recording SDK transport, persisted usage, two routes for one pair,
  overrides and stale registration. The [independent comparison](../../../../apps/cli/src/engine/model-operation-parity.test.ts)
  exercised four physical starts and four completed receipts in two
  tool loops, plus two blocked operations. No mismatches, missing joins,
  duplicates or sends after refusal were observed. The check fails on
  each injected mismatch. These denominators cover the two fixtures only.
- `611daf427` adds [provider checks](../../../reference/cli/commands.md#relavium-provider).
  Command routing, descriptors and read-only checks passed 205 tests.
- `9de7b90d0` covers [reader recovery](catalog-delivery.md#h9-local-reader-evidence--2026-12-12).
  There were 77 focused passes. The local rehearsal has no production roots.
- Relavium `99ae82afad5cb5cfd6594d123fa70569934473ee` and relavium-catalog
  `619b2cf` pin manifest `770673fe3c26791a0ad2ba3c4f257b825b4c26b5840e4c217d7eff21bc98d79d`.
  Two exports compared byte for byte. The publisher reported 49 Node
  passes, one platform skip and 41 Python passes. Its comparison selected
  107 of 145 deployments, preserved four exact proofs and held 44 extra
  declarations. There are 31 rate candidates and 76 held prices. No
  verified production seed was supplied. The strict check refuses promotion.

### Local terminal comparison

After the concurrent workspace tests ended, three packaged builds alternated
over 30 trials each. Each process used an empty temporary home, monochrome
80×24 PTY and no provider credentials. Measure from process start to the
Home headline, then from Enter on `/models` until the popup text appears.
Measure resident memory before opening and after reopening. Values are
p50 / p95. This test measures first paint. It cannot establish task
completion or peak allocation between samples.

| Build | Cold Home ms | First popup ms | Reopen ms | RSS after reopen MiB |
|---|---:|---:|---:|---:|
| `cc340da35` | 616 / 737 | 26 / 31 | 16 / 20 | 172 / 175 |
| `5e7fe840b` | 653 / 792 | 32 / 41 | 10 / 12 | 223 / 229 |
| Step 4 integration | 647 / 791 | 32 / 39 | 10 / 12 | 202 / 214 |

The candidate's slowest cold start was 1,207 ms. The p95 increase versus
the earlier checkpoint stayed below 100 ms. The p95 memory difference
versus that checkpoint still exceeds 32 MiB. Deferring Gemini reduced the
difference relative to the immediate baseline. Keep the separate scale,
cross-platform and participant gates open.

### Step 4 first independent review

Two independent reviews and the separate D64 sitting covered
`94a068424..98f824704` and publisher `994643b..619b2cf`.
The initial combined pass had 33,106 CLI successes, 83 skips and two
failures. A test required object identity from a host that now wraps its
resolver, and a popup test failed under load. The corrected run assertion
checks the actual injected dependencies. The popup passed on rerun.

- `b4db3718f` rejects a retained route after reapproval at the same URL.
  The binding includes the provider instance, lifecycle, draft and
  approval revisions, definition digest and credential source and revision.
- `63a3a431a` tests a delegated worker and the pilot using the same model
  and account. After the first send the pilot is suspended. Its second turn
  makes zero sends. The legacy worker completes two Chat Completions calls.
  The test joins each to the live acknowledgement and checks the reopened
  parent aggregate. The worker quote is synthetic. Only the pilot preserves
  a separate per-send receipt in this experiment.
- `7c3c2139b`, `81a541173` and `69652f0a5` check the current account
  through native listing, defer the Anthropic client and release a media
  reservation only on a proven pre-send stop. A stale connection or
  cancellation during Gemini initialization makes zero requests. A replaced
  method has no right to defer the reservation. Focused checks passed 963
  adapter, 24 allowance, 212 CLI and 107 bundle tests.
- `1ea2bea97` reports the retained trust minimum after downgrade. The
  [reader rehearsal](catalog-delivery.md#h9-local-reader-evidence--2026-12-12)
  uses separate processes.
- Publisher `429a7d8` compares billing across every deployment and
  separately compares connection details even on empty routes. The
  previously invisible EVREN billing change affected five deployments in
  the regression fixture. Publisher typecheck, 49 Node and 43 Python cases
  passed. One platform-specific Node case was skipped. The baseline report
  SHA-256 was `49576b578e37dc5fd860f5f682cd14b219056dc5dec7017bccad54e835ad81fd`.
  The three promotion holds are setup parity, verified seed and price coverage.

Thirty further rotating PTY trials per build used the same inputs, after
deferring both SDKs and before the second review fixes. The earlier
checkpoint is `cc340da35`. The immediate baseline is `5e7fe840b`.
All four columns show p50 / p95, with nearest-rank percentiles.

| Build | Cold Home ms | First popup ms | Reopen ms | RSS after reopen MiB |
|---|---:|---:|---:|---:|
| Earlier checkpoint | 548 / 639 | 24 / 28 | 15 / 27 | 171 / 175 |
| Immediate baseline | 606 / 663 | 28 / 33 | 8 / 11 | 222 / 228 |
| Step 4 first corrections | 567 / 634 | 29 / 35 | 9 / 11 | 195 / 197 |

Reopen RSS p95 was 22 MiB above the earlier checkpoint and 31 MiB below
the immediate baseline. The first popup took 2.40 ms more at p95 than the
immediate baseline. A fresh home does not exercise a dense connected
catalog or prove stable retention over a long session.

### Step 4 second independent review

The two fresh reviews and D64 sitting covered `94a068424..1ea2bea97`
and `994643b..429a7d8`. Both reviewers independently observed duplicate
paid submissions under the workflow retry budget with offline transports.
The reproductions and the additional review of the new discovery path
changed the following decisions in code.

- **Media.** `fda4cd087` and `0f1f41774` share the post-dispatch
  classification. In the [engine test](../../../../packages/core/src/engine/m2-e2e-harness.e2e.test.ts)
  both an HTTP 504 and a deadline after the first request produced two
  physical starts before the fix. Each now produces one start, zero retry
  events and a non-retryable failure. A live poll that loses its account
  reports a credential failure. A status-only recovery keeps its job.
  The focused engine pass covered 452 cases.
- **Recovery.** `0afd1c9ab` verifies an alternative active object before
  offering diff and explicit unpin. A compatible pin over an incompatible
  active generation and a partially downloaded correction cannot report
  successful verification. The older reader can finish the correction.
  Withdrawal labels are visible even when the release notes are empty.
  `67d393cdb` applies the terminal display policy to each field and retains
  machine-readable values. All 12 recovery cases passed.
- **Inventory.** A missing list or continuation had been normalized to
  a successful result. The [new decision](../../../decisions/0213-validate-native-model-pages-before-publication.md)
  records why the Gemini list needs a bounded HTTP reader. Review reconciled
  the existing SDK decision, transport contract, account publication rules
  and key lifecycle before the change. `6aa576d87` and `9a9e5a2a1` guard
  each page and its publication. A custom endpoint test now proves both a
  refused obsolete credential and a successful current binding. The other
  integrated failure occurred while the active-generation regression was
  still red. That pass had 33,112 CLI successes and 83 skips.
- **Correction verification.** Fresh review and D64 inspection found
  misleading content headers, HTTP partial responses, unsupported cursors,
  a dropped valid sibling of a malformed Gemini row and terminal formatting.
  `754eb32df` preserves decoded JSON through SDK parsing. A complete page
  with one malformed row keeps its valid siblings. Unreadable pagination
  or an entirely broken shape cannot replace a successful list. The
  [native listing tests](../../../../packages/llm/src/adapters/native-discovery.test.ts)
  include interrupted body reads, cancellation from inside credential
  resolution and replay with inaccurate length and encoding. The affected
  suites passed 89 listing and 89 CLI cases.

The independent follow-up confirmed six targeted tests and 25 separate
offline checks on the built adapters. The D64 reassessment at `67d393cdb`
closed both of its findings. These are local acceptance results.

## Rollout register

Read this table alongside the [nine increments](provider-model-redesign.md#implementation-and-review-plan).
An active entry describes behavior merged in PR #106. A gate names the
evidence required to widen it. No comparison performs a second live send.

| Family or consumer | Active behavior and local evidence | Boundary for the next activation |
|---|---|---|
| Native Anthropic | Keep Messages and exact dated request IDs. Check membership and display aliases separately. Discovery validates the original page and requires a usable cursor for another page. | No alias authorizes a new deployment. Repeat caps, cache, usage, continuation and account checks per new model. |
| Native Gemini | Keep SDK generation and status. Bound REST discovery at the same origin. Mixed valid and malformed rows retain the usable rows. Image and video sends distinguish local stops from uncertain delivery. | Only a compatible original job reader may recover a paid submission. A new modality needs its own price, recipient and request evidence. |
| Native OpenAI and DeepSeek | Keep Chat Completions and compatible legacy text. The UI separates catalog protocol and actual API. Known incompatible tool use stops before the call. | No built-in switches to Responses based on a catalog declaration. Test each model, operation and control before widening. |
| Reviewed Chat Completions and Responses | Existing approvals and exact route qualification remain in force. Ordered bindings distinguish two occurrences of a pair. Reapproval invalidates the earlier plan. | Requalify changed controls, account, transport, pricing or tool evidence. Never grant a private registration public authority based on a matching name. |
| Official named Responses | All twelve packaged OpenAI entries pass the synthetic [session pilot](../../../../apps/cli/src/engine/official-responses-pilot.test.ts) through both entry points. The [mixed worker test](../../../../apps/cli/src/engine/official-responses-worker.test.ts) separates consumer activation. | Test-only. No live supplier qualification, signed rates or compatible cross-version writer transition has been established. |
| Local, intranet, private and listing-only | Preserve the existing endpoint checks and registration owner. No public listing changes the active URL or enables free inference. | Each newly admitted destination requires its own host policy, explicit binding and conformance evidence. Keep unsupported capabilities unavailable. |
| Home, shell, settings and defaults | Local search, explain, material-change confirmation and project compare-and-set use current facts. A refreshed projection cannot authorize a request. | Keep the old operator configuration grammar. The [store transition](provider-model-execution.md#reader-and-writer-transition) requires proof against an older writer and an active owner before enabling new choice formats. No configuration key or YAML syntax was added. |
| Chat, resume, compaction, fallback and reviewer | Recheck occurrences, the effective tool grant, recipient and attempt outcome. A possible send can hold queued input. Existing saves retain their executable meaning. | The protected writer and persistent text-only restriction are exercised in isolation. Do not convert an active legacy session or let a predecessor ignore a new restriction. |
| Workflow, overrides and delegated work | The [leg resolver](../../../../apps/cli/src/engine/model-plan.ts) checks position through preflight and execution. Earlier charges stay attached to their original owner. | A parent aggregate cannot provide individual worker receipts after reopen. Keep new writer activation per consumer until the [journey matrix](provider-model-journeys.md#execution-and-recovery-tests) passes with its real store. |
| Drafts, history and export | Preserve the portable authored pair and existing admitted drafting route. Keep history, charge basis and deployment evidence readable. No new production producer emits a protected pilot binding. | Keep readers and legacy export semantics. Never reconstruct a missing historical grant from a current default. A new persistent producer needs a compatible versioned reader and recovery evidence first. |
| Diagnostics | Review the batch before a paid check. The [read-only history command](../../../reference/cli/commands.md#relavium-provider) exposes unresolved sends. An operator can inspect without new provider traffic. | A saved credential, completed discovery or former paid success grants no permission for another generation. |
| Catalog publication | The [publisher comparison](catalog-delivery.md#first-joint-change--reproducible-comparison) identifies billing, profile, evidence, setup and directory drift. Staging recovery retains withdrawals across upgrades. | Leave the shipped model and price floor, connection proposals and existing metadata refresh in place. The signed replacement needs an approved seed, proof and price parity, real custody, rotation, a recovery rehearsal and four weeks of operating evidence. Automatic network refresh has a separate gate. |

### Original finding coverage

| Review IDs | Trace and remaining qualification |
|---|---|
| H1, M6 | Ordered plan and negative controls in Steps 2 and 4. Mixed consumer receipts remain limited to the two tool loops and pilot/worker fixtures. |
| H2, H8 | The [earlier reader experiment](provider-model-evidence.md#protected-conversion-exercise) preserves history and restrictions. The published predecessor reports an unhelpful generic error. No unattended conversion or public text-only writer. |
| H3, H4, H10 | Steps 3 and 4 cover uncertain starts, recipient-specific continuation, media submission and accepted recovery. Unmarked history without original authority stays parked. |
| H5, H6, M3 | Separate diagnostic ownership and discovery order. A missing, stale or partial response cannot deny access or replace a newer observation. |
| H7, M5 | Keyboard and scope regression fixtures plus terminal and scale timings. Representative task completion, stable focus and platform measurements are still required. |
| H9, M1, M2 | Local withdrawal rehearsal, registration provenance, model-wide overrides and publisher comparison. Stable promotion depends on the operator gates above. |
| M4 | Dated aliases remain a display/availability rule. Retain the requested ID for execution, registration and billing. |

The [release evidence](provider-model-journeys.md#release-evidence) also
requires representative operators, supported packaging and platform
qualification. The MVP-7 network gate for MCP and the D59 publication
guard remain separate. This work neither changes production keys nor
publishes a package, a catalog generation or a pull request.

### Publisher reproduction

Ran publisher `429a7d8` in a separate source archive on Linux x64 under
local emulation. Verified the [official Node 22.23.5 archive checksums](https://nodejs.org/dist/v22.23.5/SHASUMS256.txt)
before running the binary. The test processes ran without a network.
The pinned gzip reference was enabled and passed. All 50 Node tests
and 43 Python tests passed, including the release fixture skipped on macOS.

| Artifact | SHA-256 | Size |
|---|---|---:|
| Normalized candidate on both hosts | `9880d16dcef3d35d09d9afc991297d8cce8e83dfb54cc75b8505996260bf960d` | 147,358 bytes |
| Linux gzip, Node 22.23.5 | `665dd52b878ceedb616a6b2291cdc235a0ea84348fd4c48d740435f718779ff7` | 21,683 bytes |
| macOS gzip, Node 22.23.1 | `c7b378dea60776c492b57dec10342d675b702d75ea2ee97be24b92deb4af5d37` | 22,322 bytes |

The Linux build and its comparison report agreed byte for byte on the
descriptor. A second archive build reproduced the same descriptor and
normalized input. The cross-host difference is confined to compressed
output. Compare that digest on the designated producer. Comparing it to
the macOS report fails. The Linux report SHA-256 is
`5c7317a2991298d9174526b9d59905e6661037134731f90cef75e7dda8c3cf37`.
The ordinary comparison passed. With `--require-ready` the same report
returned exit 1 for the three recorded holds. Hosted CI, publisher custody
and operating evidence remain independent.

## Integrated verification · 2026-12-12

The final product change was `67d393cdb`. Two CLI fixtures still expected
the previous Gemini request shape and a 15-second deadline. `a64a0c6f3`
requires the bounded list operation and the 10-second deadline. The 25
focused cases passed. `6733ce1fa` updated the receipt removal controls.
The workspace run at that revision completed all 28 lint, type and test
tasks. All seven build tasks succeeded.

| Workspace | Passed | Skipped |
|---|---:|---:|
| Shared | 1,925 | 1 |
| LLM | 2,849 | 11 |
| Core | 6,502 | 1 |
| DB | 1,434 | 0 |
| Authoring | 52 | 0 |
| MCP | 257 | 0 |
| CLI | 33,115 | 83 |
| **Total** | **46,134** | **96** |

These are the workspace suite totals. The focused, replay, publisher and
tooling numbers are separate and can include repeat executions. Tests
used local transports and synthetic credentials. They establish no live
provider price, availability or delivery guarantee.

- **Compatibility.** The replay worker previously stopped at the first
  new shared import. `439bc32d7` recognizes six exact entries only for the
  current producer. The [replay audit](../../../../tools/budget-replay-compat/evaluation-audit.mjs)
  requires runtime evidence for each. The frozen predecessor rejects all
  six. Its source inventory is unchanged. The replay passed 16 strict
  refusals and two positive controls.
- **Build and format.** `a0482f9d4` matches the setup generator's JSON
  output with a single-file Prettier override. The reviewed file stayed
  byte-identical. Workspace formatting, migration sync, test isolation,
  dependency and import boundaries, tool lint and tool types passed.
  Bundle closure checked 219 outputs and 1,018 inputs. The compiled CLI
  bootstrap, isolated workflow, MCP shutdown, budget, overflow capture and
  reviewer checks passed. The SDK wire matrix passed 32 tests, detected
  all six injected changes and passed after each restoration.
- **Media.** The loopback fixture passed an HTTPS agent to its HTTP server.
  That stopped the command before the intended file-write failure. Using
  a dedicated HTTP agent after checking the original request exercised
  cleanup on both the base and the updated CLI. The workspace and
  [bundled CLI checks](../../../../tools/fs-policy-controls/fixtures/media-native-packaging.mjs)
  passed. No production network policy changed.

### Handover checks

The updated setup, architecture, event and error references were checked
against the command handlers and dispatch code in two additional reviews.
One example matters when reading older instructions. A built-in provider ID
still selects a potentially billable generation with a custom base URL.
The [CLI reference](../../../reference/cli/commands.md#relavium-provider)
distinguishes it from listing on a separate imported ID. The
[recovery policy](../../../reference/shared-core/llm-provider-seam.md#fallback-lives-outside-the-adapter)
also explains why an empty response gives no permission for another send.

`e58364559` corrected the local media fixture. `458db903d` counts the two
new chat tests that change the connection during teardown and setup.
The export controls now require 208 chat cases. The permanent usage cohort
requires 608 cases and the original 71 native children. The acceptance
tool run first reported 1,199 passes and one inventory mismatch. After
the correction all 1,200 passed with Node test concurrency set to two.
`1bcacd7c5` distinguishes recorded HTTP from SDK-only checks and
`ff10417f2` aligns the fallback comments with the observed outcomes.

The workspace rerun included the restored 15 s test limit from `5204048af`
before CLI collection. It passed all 28 checks with the same totals above.
The long chat test took 12.55 s. All seven builds and the format check
passed. Re-exporting the [client contract](../../../../tools/model-catalog/export-contract.mjs)
at `5204048af` reproduced all five files from `99ae82afa` byte for byte.
The publisher pins remain valid for these inputs.

There were 28 targeted filesystem and secrets controls. The selection
covers every control whose production anchor or declared test file
changed since `5e7fe840b`. All eight filesystem and twenty secrets
mechanisms detected their injected failures and passed after restoration.
The local run selected individual mechanisms. Full filesystem and secrets
jobs remain CI work. Under concurrent workspace load the two export controls had failed
on the long chat replay. At `5204048af` they ran serially under the original
15 s ceiling. Removing the review notice failed three tests. Routing it
away from the interactive transcript failed one. Both baselines and both
restorations passed all 208 cases. Keep the concurrent timing observation
when interpreting the local run.

Earlier usage checks interrupted by source edits were discarded. With
`5204048af` held fixed, `pnpm check:usage-mutations` completed all 23
mechanisms in eight groups. All 23 detected the intended change. The fixed
and restored case counts matched in every group. All 608 permanent cases
passed with 71 joined native children. The separate wire rerun on this
commit passed the 32-case baseline and all six restorations.

### Final terminal comparison

Measured the rebuilt CLI at `5204048af` after the other checks finished.
Each build ran 30 times on the same Apple M5 Max, macOS arm64, Node
22.23.1. The 80×24 PTY used monochrome output, a new empty home for
each process and no provider credentials. Rotate the three builds on each
round and reverse the order on alternate rounds. Measure process start to
the Home heading, then Enter on `/models` to visible model controls,
twice in that process. Read resident memory after the second open.
Each pair is the nearest-rank p50 / p95.

| Revision | Cold Home ms | First popup ms | Reopen ms | RSS after reopen MiB |
|---|---:|---:|---:|---:|
| Pre-MVP-9 `cc340da35` | 529.96 / 553.68 | 28.84 / 31.88 | 22.13 / 25.63 | 171.22 / 173.48 |
| Redesign base `5e7fe840b` | 581.88 / 600.82 | 34.06 / 35.81 | 13.17 / 15.91 | 219.91 / 229.38 |
| Final build `5204048af` | 550.47 / 580.38 | 34.46 / 35.79 | 14.50 / 17.64 | 193.98 / 196.58 |

Against the redesign base the cold p95 fell by 20.44 ms and RSS p95
fell by 32.80 MiB. First open changed by 0.02 ms. Reopening took
1.73 ms longer at p95. Against the earlier checkpoint the final cold
p95 remained 26.70 ms higher and RSS p95 was 23.10 MiB higher. These
samples cover short empty-home sessions. They do not establish dense
inventory latency, long-session retention or cross-platform usability.

### Package boundary

`pnpm smoke:cli-package` stopped during package production with
`NATIVE_FS_ASSET_INCOMPLETE`. The macOS arm64 checkout contains the
single-target `development-current` inventory. Release packaging requires
the [eight validated target artifacts](../../../../tools/native-fs/README.md).
No asset was substituted. The local bundle checks above do not certify
the release tarball or its source-map controls.

## Independent review handoff

Compare the following local ranges on `development`. Neither range includes
a publication, a production credential or a trust-root change. The CLI
baseline already contains earlier MVP-9 work. A branch comparison against
`main` will also show that work.

| Review unit | Relavium range | Related evidence |
|---|---|---|
| Decision and test preparation | `5e7fe840b..e0a070bc6^` | [Initial review](#document-review--2026-12-12) |
| 1 · Native transport | `e0a070bc6^..fdb20f406` | [Native API and tool checks](#step-1--native-transport--2026-12-12) |
| 2 · Resolution and persistence | `fdb20f406..e0ada269f` | [Store and identity changes](#step-2--resolution-and-persistence--2026-12-12) |
| 3 · Selection and attempts | `e0ada269f..94a068424` | [Interaction, spend and pilot](#step-3--selection-physical-attempts-and-the-responses-pilot--2026-12-12) |
| 4 · Consumers and handover | `94a068424..a14124625` | [Adoption](#step-4--consumer-and-catalog-qualification--2026-12-12) and [verification](#integrated-verification--2026-12-12) |
| Publisher | `994643b..429a7d8` in `relavium-catalog` | [Publisher reproduction](#publisher-reproduction) |

### Review prompt

```text
Review the provider and model redesign on development in Relavium
(5e7fe840b..a14124625) and relavium-catalog (994643b..429a7d8).
Use the repository guides, ADRs 0210–0213 and the MVP-9 implementation
log as starting points. Follow the actual behavior independently.
Trace selection, display, dispatch, accounting and recovery across a
change of account or route. Check operator control, usability, performance,
compatibility and the evidence for each enabled or suspended path.
Distinguish recorded fixtures from operator or production evidence.
Report material discrepancies with their impact, source location and a
reproducible check. Identify which claims the available evidence supports.
```

## MVP-7 return to V6 and V7 · 2026-12-14

**Update · 2026-12-15.** [PR #107](../mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15)
delivered the network implementation on `main`. Use `859cc1df5` as the
integrated baseline. Start with the [V6 operator journey](../mvp-9.md#v6--complete-the-daily-workflow)
and carry the [remaining qualification evidence](qualification-2026-12-13.md#remaining-evidence-to-collect)
into V7. The network dependency is implemented. Its production approval
remains open.

The [controlled results](../mvp-7/results.md#activation-and-handover)
exercise the built-in agent with an explicit network tool set, its
separate Auto subset and a selected guided route. The [combined task](../mvp-7/results.md#combined-auto-exercise)
covers Home and standalone chat in both renderers with an installed
SDK and controlled connections. Registration alone still conveys no
permission.

V6 retains the operator and real-terminal trial, the installed transport
matrix and two-process withdrawal. V7 retains service and native platform
qualification, recovery, catalog and release evidence. The [standard development build](../mvp-7/results.md#activation-and-handover) now enables supported profiles for maintainer validation. Production requires the independent gates. Local stdio is unchanged.
