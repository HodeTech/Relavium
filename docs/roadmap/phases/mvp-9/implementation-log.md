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
