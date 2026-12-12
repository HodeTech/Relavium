# Provider and model implementation log

[MVP-9](../mvp-9.md) · [Plan and acceptance gates](provider-model-redesign.md#implementation-and-review-plan) · [Reproduction inputs](provider-model-evidence.md)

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

The existing 257-round replay passed in isolation but exceeded its 15 s
timeout under concurrent workspace load. `097d92f61` aligns that integration
test with the 60 s suite limit. Its transcript, round count, checks and
measured performance requirements remain unchanged.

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
also identified a pre-existing transcript incompatibility in the published reader.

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
