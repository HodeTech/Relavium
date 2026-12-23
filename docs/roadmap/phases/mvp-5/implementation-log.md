# MVP-5 implementation log

> Last updated: 2026-12-23

## PR #104 merge checkpoint (2026-12-05)

[PR #104](https://github.com/HodeTech/Relavium/pull/104) merged
`development` at `897f2c7c4` into `main` as `670c23869`, after MVP-11
at `79479a62f`. It delivered the [MVP-5 units](README.md), including
operator settings. The [close-out checks](#mvp-5-close-out-checks)
and the [review follow-up](#pr-104-review-follow-up) record the local
evidence. The merge does not qualify additional platforms for automatic
confinement. See the [activation evidence](#u8-activation-evidence) and
the later [command isolation record](../command-isolation.md).

## U1 design acceptance

The maintainer approved implementation after three supplied design reviews. ADR-0149 and ADR-0150 were accepted on 2026-11-30. Their dated amendment notes are in ADR-0011, ADR-0071, ADR-0081, ADR-0095 and ADR-0128. The product baseline is `73408b49` on `development`.

| Review area | Disposition |
|---|---|
| Model-bound text | Added the missing default-ignorable ranges and moved the input bound before either path. The frame encoder owns attribute escaping and separators. Each tag run keeps its own bounded finding. The environment's advisory covers provenance, authority and conflicts. |
| Workspace disclosure | Send a bounded project label and relative directory. Surface first use. Keep the rendered contract in the session reference. |
| Cache admission | Memoryless turns omit explicit caching. Candidate pricing covers base and tier writes and discounted reads. Legacy refreshed metadata keeps its existing rates. Workflow-only allowance replay remains cache-off. |
| Cache evidence | Record the pre-unit request before product changes. Use the simulator for the three marker policies and their net cost. Measure default-chat prefix size without padding. `/cost` uses recorded classes and explicitly describes empty evidence. |
| Context capture and delivery | Carry per-part estimates, determine markers after the first unmarked projection, and test omission at both builder boundaries. The resumed JSON stream must receive one context event. U6 owns its typed undo notice. |
| DB and CI | Generate migration numbers on `development` from the current journal. The existing required wire and usage mutation jobs already cover the CI wiring. Keep the pre-unit request fixture even when a later feature changes the intended request. |
| Later units | U3 and U5 use exact approval for global headless sources. U4 tests concurrent edit, delete and move, and omits proposal content from public tool events. U9 tests flag-aware invocation facts, operator-owned reviewer model selection and write or denial state through reseat and resume. These remain subject to their units' ADR and review gates. |

## U1 evidence

The first work step records offline measurements on the pre-unit product code. Product acceptance, runtime benchmarks and independent implementation review are pending.

### Pre-unit request baseline (arm A)

A fresh, synthetic 12-turn conversation ran with the ordinary, memoryless and three-turn-window projections on arm64 macOS 27.0.1 and Node 22.23.1. Each run made 15 real scripted provider attempts, including three tool rounds, and changed the advertised tool count on turn 9. The fixture pins the 45 pre-unit request digests. No provider call used the network.

| Scenario | Estimated first to last request tokens | Pre-send p50 / p95 (µs) | First token p50 / p95 (µs) |
|---|---:|---:|---:|
| Ordinary | 8,994 to 9,482 | 1,465 / 3,769 | 1,876 / 3,906 |
| Memoryless | 8,994 to 8,994 | 569 / 862 | 597 / 1,838 |
| Three-turn window | 8,994 to 9,072 | 1,013 / 1,105 | 1,061 / 2,504 |

These are one sweep of the synthetic fixture. The real default-chat arm, PTY startup measurements and cache-policy comparisons remain U1 evidence work. Use this baseline to confirm deterministic request equivalence. Confirm relative timing budgets with repeated same-machine A/B runs.


### Request foundation in progress

- The provider usage conformance tests and the Anthropic write-counter mutation ran offline. The mutation failed the exact-counter test.
- Commit `aad4d35f` adds migration 0024. The full DB package passed 1,328 tests, and `pnpm db:sync-check` confirmed the committed schema. The upgrade test preserves the legacy row, legacy writer, unique index and the three usage triggers.
- Commit `7409d866` carries tier write rates through the catalog normaliser, CLI DB projection, money fingerprint and tracker. The strict-cap fixture refuses a request whose write premium alone crosses the cap. The allowance quote uses the same bound. The budget-replay smoke passed in a PTY with six offline workers and no provider calls.
- The maintainer approved the 15 tier cache-write rates below on 2026-11-30. The live recheck matched the approved fingerprints, and data comparison verified that the regenerated snapshot adds exactly those rates. The sync check passed for 84 models (SHA prefix `5d5a43b370a6`). This closes ADR-0150 P1.
- Fresh and resumed JSON delivery, tool-detail ordering, model reseat and native shutdown acknowledgement passed 21 targeted CLI checks.
- The W7 control needed the existing shared subpath aliases in its isolated Vitest configuration. With those aliases, all six mutations failed their target assertions and the restored suites passed. The resumed NDJSON assertions extend the existing case, keeping the usage control cohort count fixed.
- The synthetic arm B drives the same 15 attempts and adds exactly 12 active-turn captures for the ordinary and three-turn-window runs. The memoryless arm captures zero times and simulates zero explicit writes.

| Scenario | Stable policy simulated read / write | Full policy simulated read / write | Pre-send p50 / p95 (µs) |
|---|---:|---:|---:|
| Ordinary | 123,619 / 25,074 | 125,647 / 23,046 | 1,496 / 2,273 |
| Memoryless | 0 / 0 | 0 / 0 | 758 / 866 |
| Three-turn window | 123,581 / 23,697 | 123,665 / 23,613 | 1,120 / 1,390 |

The ordinary scenario's modeled net benefit against no explicit cache was 52,494,300 µ¢ for the stable policy and
53,660,400 µ¢ for the full policy over the same 15 attempts. These are synthetic estimates calculated with the
committed catalog. The first three requests, the independent minimum and the expiry and twenty-position boundaries
have deterministic assertions. The manual-compaction request has a separate canary test for context omission.

The full-suite run observed worker scheduling delays in the pre-send samples. The harness test deadline
remains the CI hang guard. Isolated repeated comparisons still own the relative timing acceptance budget.

A real headless default chat built through the CLI measured 1,627 estimated tokens for its system prompt
and five offered tools. The first request, including the region and observation, measured 1,845 tokens.
This short request does not meet the 2,048-token engine marker floor.

The other scripted cases exercise a pause beyond the five-minute lifetime, resume with a rebuilt frame,
one manual compaction and enough real tool calls to exceed the retained receipt budget.

| Case | Requests | Observed simulation result |
|---|---:|---|
| Pause | 15 | The first request after the gap read 0 and wrote 9,398 tokens. The next read 9,362. |
| Resume | 15 | The first request after rebuilding the frame read 0 and wrote 9,407 tokens. The next read 9,371. |
| Compaction | 16 | The summariser received zero region and tail bytes. The next request read 9,315 tokens. |
| Receipt saturation | 24 | Eight earlier receipt blocks remained at the final request and the history disclosed evicted detail. |

The mixed-history and fallback report fixtures confirm that the popup and plain report show the same
cache share and composition. Build, lint, typecheck and tests passed all 24 tasks on `8feb7918`.
The compiled CLI smoke, the database sync check and the budget replay smoke passed.
The usage control suite ran all 23 declared mutations and restored the permanent 583-case cohort.

### Native cache wire and entry-point evidence

The installed-SDK matrix exercises four scenarios per provider and method, for 32 cases. Anthropic emits an
automatic directive and an explicit text boundary on an eligible request. The other three adapters emit the
same bytes with and without the hint. Five additional Anthropic cases cover longer-lifetime seam input,
the three-block limit, same-role folding, ineligible models and native options. The first workspace run
caught inherited array serialization introduced by the native-option filter. The filter now preserves both
array iteration and the inert serializer shadow. All 95 installed-SDK ownership cases passed after that correction.

The standalone command tests exercised fresh chat, resume, clear and model reseat. Home tests exercised
fresh and restored chat in both render modes, including actual provider egress after a key became available.
The one-shot command sent the original user message and omitted the cache hint and context event.

### Isolated performance evidence

The pre-send A/B used 100 retained user and assistant exchanges, 20 alternating orders and 240 samples per arm.
Arm A measured 9.099 / 9.716 ms (p50 / p95) and arm B measured 9.190 / 9.994 ms. The paired delta
was 0.109 / 0.845 ms. A thousand warmed in-process captures and projections measured 1 / 2 µs.
An earlier run during the workspace tests reached a 5.852 ms paired p95 under scheduler load. The acceptance
measurement ran with the workspace and PTY tests idle.

In 200 fresh creations, the complete environment port build was 0.042 / 0.063 ms. For 200 paired session
builds, the delta was 0.042 / 0.060 ms. These measurements use the real environment probes and a hermetic
session host with no MCP, model network access or operator files.

| Sanitizer fixture (UTF-16 code units) | Mixed p50 / p95 (ms) | ASCII p50 / p95 (ms) |
|---|---:|---:|
| 32,768 | 0.636 / 0.717 | 0.021 / 0.022 |
| 65,536 | 1.255 / 1.317 | 0.043 / 0.047 |
| 262,144 | 5.058 / 5.323 | 0.171 / 0.179 |

The sanitizer measurements use 100 samples per input after 20 warm-ups. The offline corpus includes an
exhaustive Unicode walk, exact finding counts and 5,000 seeded inputs with bounded expansion and idempotence.

The first-frame measurement used a 110 × 36 PTY and two private copies of the built CLI. Arm A used the
`'none'` builder option and arm B used the production chat option. Both copies marked the entry into
the Home or chat command, and the parent timed receipt of the first complete DEC 2026 frame. Each row
uses 20 pairs with alternating run order. The cold runs start with fresh operator homes and the warm
runs reuse initialized homes. A preload blocked network access and intercepted native keychain attempts.
The first process-launch samples included import and system-load variation, so the table records the
surface-entry measurement specified in the unit. The last column includes variation across the pairs.

| Surface and cohort | Arm A p50 / p95 (ms) | Arm B p50 / p95 (ms) | Paired p50 / p95 / range (ms) |
|---|---:|---:|---:|
| Home, fresh home | 47.161 / 67.651 | 47.431 / 66.622 | 0.216 / 5.528 / 26.401 |
| Home, initialized home | 36.481 / 38.522 | 36.894 / 39.372 | 0.249 / 3.088 / 7.835 |
| Chat, fresh home | 87.722 / 131.526 | 91.833 / 123.887 | 2.977 / 9.472 / 80.708 |
| Chat, initialized home | 66.012 / 74.116 | 68.617 / 71.694 | 2.102 / 5.666 / 15.072 |

The six wire mutation controls rejected each defect, including removal of either Anthropic directive.
After each mutation the restored 32-case matrix passed. The demotion control failed all 32 mutated cases.
The full workspace build, lint, typecheck and test run passed 24 tasks, including 29,436 CLI tests and
15 platform or opt-in skips. The rebuilt CLI sent one SDK request to an in-process fixture with
`prompt_cache_ttl = "1h"`. The fixture saw the five-minute default directive, the region and tail
in message content, and one content-free `session:context_loaded` event in stdout. It returned an SSE reply.

Fifteen mutations ran in copied sources with restored passing tests after each one. They removed marker 2,
reordered the tail, skipped clock validation, skipped workspace sanitization, added a second request
producer, dropped the tier write price, inserted the region in history, widened the joiner rule and changed the
context policy at each of the seven entry points. Each failed its targeted assertion. The native wire mutations
separately cover both Anthropic directives.

| Claim | Main boundary | Evidence |
|---|---|---|
| Legacy request shape and stable prefix reuse | `AgentSession` request projection | Pre-U1 SHA-256 fixture, prefix simulator and marker-2 mutation |
| Projection privacy | Request-only section, tail and marker | Session canaries, durable-part parsing, manual compaction test and content-free CLI stream |
| Pricing and reservation | Catalog tier, fallback admission, pre-egress bound | Approved snapshot, tier-price mutation, cap/allowance tests and compiled budget replay |
| Recorded counters | Disjoint provider usage, session cost rows, report | Four-provider cache usage tests, DB upgrade and report parity |
| Provider lowering | Core cache hint to installed SDK | 32 wire cases, five Anthropic cases and six rejected wire mutations |
| Surface parity | Fresh, restored, cleared, reseated and one-shot sessions | CLI and Home request captures, seven entry-policy mutations and the rebuilt CLI fixture |
| Bounded prompt text | Host facts, frame, timestamp and sanitizer | Exhaustive Unicode and seeded corpus, exact hostile fixtures and isolated timings |

### First independent implementation review

Three reviewers assessed `73408b49..948e2583` without editing the tree. The engine pass reproduced
premature schema inspection before the owned-request boundary and a coercible non-string tail field.
The CLI pass traced cancellation past the first-use notification, stale operator preferences at rebuild,
and inaccurate cache and request-composition lines. The SDK pass checked the wire and ownership controls.
The local gate on that checkpoint was stopped after the confirmed findings.

- Cache thresholds now use the owned request and its measurement. Most eligible turns reuse the
  prepared request without a second projection. The regression asserts zero schema accessor calls and zero egress.
- The engine validates primitive clock fields before formatting. No user-supplied coercion runs in the carrier.
- The context notice follows the actual adapter invocation, before the session can retire its notification
  owner. The one-hour setting gets one short-lifetime notice per chat when an eligible adapter is invoked.
  The environment block and no-project notice account for an aliased operator home. Native SIGINT fixtures
  check the plain notice while the provider and MCP shutdown acknowledgements are held. A built inline
  terminal run printed one reply and one notice. A second run disclosed the send before the operator
  cancelled the held request.
- `/cost` reads the measured size and cache choice of the latest dispatched foreground attempt. Compaction and
  overflow tests check that the summary calls receive no workspace text, foreground builds share their capture
  and admission failures leave no report for a never-invoked request.
- Fresh operator cache preferences reach sessions built from the Home or rebuilt through clear, restore or reseat.
  Tests change the setting while a surface is open and verify that the next request omits the explicit hint.

The corrected pre-send sample over 100 retained exchanges measured 9.011 / 9.712 ms for arm A
and 9.107 / 9.851 ms for arm B. The paired p95 delta was 0.678 ms.

### Second independent implementation review

Three fresh reviewers assessed `73408b49..e8e78def`. They reproduced the invalid host time-zone edge
and found gaps in reporting a rejected tail, the simulator's accounting and prefix assertions, and the
pre-U1 one-shot proof. They also identified the need to repeat the startup timings after the home alias fix.
The marker positions still come from the first owned estimate as specified by the accepted unit plan.

- The host normalizes an unrecognized runtime time zone to `unknown` before rendering either carrier.
  A rebuilt CLI using `TZ=InvalidZone` sent `unknown` in both the environment block and observation.
  An invalid host clock fails the capture. An invalid supplied tail shows a turn-details notice and
  preserves the valid workspace region.
- The scripted provider returns simulated read and write counters through real turn accounting. Each
  corresponding `cost:updated` must match the simulator. The harness compares provider-ordered blocks,
  verifies in-turn reuse and cross-turn boundaries, and records prefix churn with its scripted cause.
  The first receipt legend changes the head behind the stable region. A separate assertion pins
  the region's cache read at that transition.
- All six chat entry points reach the installed Anthropic SDK under both cache preferences. The
  one-shot fixture captures the installed-SDK body after a separate build of pre-U1 `73408b49`. Its
  1,531-byte body matches the current binary byte for byte. The named regression test pins
  SHA-256 `3fa432029b83b385387bbe5ef568be32d557a490887ddb0f789298e08291e37c` and the absence of a
  context event.

The corrected product head `b52d2073` ran the same isolated measurement protocol. The 200 fresh
environment builds measured 0.048 / 0.064 ms. Paired session builds added 0.048 / 0.061 ms.
The long-history pre-send delta was 0.114 / 0.571 ms, and a thousand warmed pure projections
measured 1 / 2 µs. The first-frame samples below supersede the earlier samples.

| Surface and cohort | Arm A p50 / p95 (ms) | Arm B p50 / p95 (ms) | Paired p50 / p95 / range (ms) |
|---|---:|---:|---:|
| Home, fresh home | 44.553 / 45.690 | 44.624 / 47.698 | -0.037 / 2.643 / 9.707 |
| Home, initialized home | 35.706 / 38.072 | 35.921 / 38.189 | 0.037 / 2.070 / 4.632 |
| Chat, fresh home | 85.936 / 116.245 | 89.197 / 122.077 | 3.097 / 6.202 / 36.969 |
| Chat, initialized home | 65.091 / 68.026 | 68.495 / 69.936 | 3.283 / 5.746 / 15.909 |

### Separate D64 security sitting

An independent reviewer traced request ownership and egress, cache pricing, context disclosure,
and session settlement on `73408b49..b52d2073`. A synthetic probe made no provider requests.
It reproduced cross-provider cache eligibility, cache fields accepted outside public schema parsing,
and durable rounding on two successful settlements. Three further boundaries are pinned on
`d944f007`:

- `d20c28df` verifies cache-write rate provenance against both the catalog and the effective row. The
  owned request rejects an invalid TTL, extra key, non-boolean enable switch and misplaced or invalid
  marker. The fallback test sees zero preflight, key and provider calls. The direct Anthropic test sees
  zero SDK transport calls from its generate and stream entry points.
- `17b447bf` preserves exact cache counts up to the safe-integer limit and stores an explicit overflow
  value after it. The migrated SQLite test checks integer storage, further writes, the unaffected cache
  class, four calls and all four charges in the same session.
- `f09dae9d` renders the reporting limit consistently in the `/cost` notice and popup,
  including when the combined sum exceeds the limit across individually representable rows. It also
  pins the required chat/none selection on both builders and applies the same time-zone syntax at the
  host and engine boundaries.

The example now explains when the automatic Anthropic marker can include the volatile tail and where
the cross-turn boundary ends. The bounded sanitizer test in `d944f007` keeps full visible escapes and
confirms that already-sanitized text is stable when it fits the supplied limit.

### Rerun the offline measurements

- Build, capture and long-history reports use `RELAVIUM_CONTEXT_HOST_REPORT` in
  [session-host.test.ts](../../../../apps/cli/src/chat/session-host.test.ts) and `RELAVIUM_LONG_HISTORY_REPORT`
  in [request-baseline.harness.test.ts](../../../../packages/core/src/engine/request-baseline.harness.test.ts).
  Run each with `pnpm --filter <workspace> exec vitest run <file>` and set the report path outside the checkout.
  The environment sample measures all fresh port creation, including the underlying host probes, so it is
  an upper bound for the separate facts read.
- The sanitizer report uses `RELAVIUM_BOUND_TEXT_REPORT` in
  [model-bound-text-hostile.test.ts](../../../../packages/shared/src/model-bound-text-hostile.test.ts).
  Run the three commands separately on a quiet machine.
- For first paint, build with `pnpm turbo run build --filter=relavium`. Place two copies of the compiled
  bundle in private scratch directories with their package dependencies and migrations available.
  In arm A only, change the six chat builders from `requestContext: 'chat'` to `'none'`. Add the same
  out-of-band timing marker at entry to `driveHomeBody` and `chatCommandBody` in both arms. Launch
  each over a 110 × 36 PTY. The parent starts its clock on the entry marker and stops when it has
  received a complete DEC 2026 frame with the composer and footer. Use the
  [offline guard](../../../../tools/cli-smoke/budget-offline-guard.mjs) and a dummy Anthropic key.
  For each surface, interleave the two arms in alternating order with 20 pairs per cohort. Use a
  fresh temporary operator home for every cold attempt and an initialized home per arm for warm
  attempts. Report the nearest-rank p50 and p95 of each arm and the paired differences, including
  the range of those differences. Preserve the first-paint samples separately from build timings.

### Cumulative D64 review and corrections

The fresh cumulative reviews of `73408b49..94c762a6` covered the engine, all CLI entry points,
the installed SDKs and migrated SQLite with receipt rollback and retry. The review reproduced
three product findings and a wire-regression proof gap. The gate on that candidate was stopped
when the findings required another code change.

| Finding | Correction and regression proof |
|---|---|
| Local Anthropic validation could emit the first-send notice before a request reached the SDK. | `2a047548` observes native handoff. The offline stream test refuses an unsupported temperature with zero transport calls or dispatch observations, then sees one observation and a successful dispatch for a valid request. |
| `/cost` could show the pre-strip input size after a fallback removed a provider's signed history. | `2a047548` uses the actual selected owned request for composition. The test checks both dispatched requests against the estimator and keeps the conservative pre-egress quote unchanged. |
| Separate cache-class rounding could exceed the reservation by one microcent. | `e8959a8b` retains the recorded rate and supplies the rounding margin in the common admission and quote kernel. The test uses the measured split and refuses a cap one microcent below the settled charge. |
| The replay oracle accepted JSON-equivalent payloads without proving equal serialized bytes. | `fd96869e` captures both bodies, including an unmarked baseline without the cache hint, and compares all six ignoring-provider paths byte for byte within the existing 32-case fixture. |

`ab723a93` shares the explicit Unicode class source between model-bound sanitising and terminal-only
folding. The exhaustive runtime parity check pins the terminal class across all code points while the
sanitiser keeps its separate tag, Braille and emoji treatment. The [security standard](../../../standards/security-review.md#u1-model-bound-context)
now links the required review boundaries.

The fresh engine and CLI/SDK cumulative pass on `875b41e1` reported no medium or higher findings.
The separate security amendment check reproduced a throwing direct adapter observer, an asynchronous
chain observer rejection, a provider wrapper whose unused metadata could prevent a send, and a budget
rounding miss at an eligible high integer price. `a4749bc9` keeps the transport hook private to the
chain's invocation, uses the already-read method identity and contains returned rejections. A forged
public observer field stays inert on both direct methods. `32808b2c` keeps eligible cache arithmetic
exact once the integer product exceeds the JavaScript safe range. The high-rate regression verifies
that 7,897,683,434,661,007 microcents reserved covers 7,897,683,434,661,005 microcents settled.

`a46a0e6e` uses native Promise observation without reading a caller's `catch` or `then` property.
`1ef132ee` binds settlement precision to the same admitted cache hint on success, failure and late
receipts. Without the hint, the operator-price fixture reserves and settles 288,231,185,623 microcents
with the prior calculation. The host's U1 notification contracts require a synchronous return through
the session, turn, chain and CLI builder boundaries. The compile-time tests pin that contract.

### U1 local acceptance

The [request foundation](unit-1-request-foundation.md) passed on a clean `development` tree at
`39a9d0187b77c41931b5872fbfd554edbddda5a4` on 2026-11-30. The fresh engine and CLI/SDK reviews
on this head and the separate security sitting found no remaining medium or higher findings.
The complete local gate passed in 34 minutes. It ran the build, workspace validation in local and
CI-mode environments, the offline smoke and wire checks, the usage, filesystem and secrets
mutation suites, and enforced package coverage (444 files, 11,879 passed and 13 skipped).
The multi-platform jobs `smoke:cli-package` and `check:map-controls` remain part of pull request
CI. All six W7 controls rejected the mutation and passed after restoration on the same head.

The offline installed one-shot baseline and candidate sent the same 1,531 request bytes
(SHA-256 `3fa432029b83b385387bbe5ef568be32d557a490887ddb0f789298e08291e37c`) and no context event.
A scripted Anthropic reply produced one context event before text in NDJSON and a single notice
in the compiled PTY. The quiet `1fe6498d` runs measured 0.759 ms p95 added for 240 history entries
and 0.059 ms p95 added for collecting the host environment. The earlier compiled PTY comparison
on `875b41e1` measured at most 5.333 ms p95 added across the Home and chat warm and cold runs.
The performance samples use those measured commits. The exact acceptance head verifies the
synchronous observer contract and cache settlement corrections that followed.

### Catalog approval evidence

The models.dev sync proposed the following additions to the published catalog. The table shows the
new write rate per million tokens above the existing context threshold. The additions use the 5-minute Anthropic and 30-minute OpenAI write rates. The shipped snapshot includes the approved additions.

| Model | Threshold | Cache write USD per million tokens |
|---|---:|---:|
| `claude-haiku-5-5` | 100,000 | 0.625 |
| `gpt-5.6` | 272,000 | 10 |
| `gpt-5.6-luna` | 272,000 | 0.5 |
| `gpt-5.6-sol` | 272,000 | 10 |
| `gpt-5.6-terra` | 272,000 | 5 |
| `gpt-6-astra` | 272,000 | 25 |
| `gpt-6-luna` | 272,000 | 0.25 |
| `gpt-6-sol` | 272,000 | 5 |
| `gpt-6.1-sol` | 272,000 | 5 |
| `gpt-6.1-terra` | 272,000 | 2.5 |
| `gpt-6.2-astra` | 272,000 | 20 |
| `gpt-6.2-astra-healthcare` | 272,000 | 20 |
| `gpt-6.2-sol` | 272,000 | 5 |
| `gpt-6.2-sol-healthcare` | 272,000 | 5 |
| `gpt-daybreak-blue-latest` | 272,000 | 10 |

Primary references for the write classes are [Claude Haiku 5.5 pricing](https://platform.claude.com/docs/en/models/haiku-5-5/overview)
and [OpenAI API pricing](https://developers.openai.com/api/docs/pricing). The proposed alias rates above are the values returned by models.dev.

## U2 design review

The maintainer supplied and approved action on three design reviews on 2026-11-30.
The resulting ADR-0154 is Accepted. This checkpoint covers design. Implementation
results will be recorded when the corresponding product paths run.

| Review area | Disposition |
|---|---|
| Grant order and file operations | F has an exact bounded shape and an Allow-once card. F, C3 and protected operands are evaluated before the session, kind or project grant. U2 and U8 use a common person-approval predicate. |
| Permission lifetimes | The maintainer kept the existing exact Session and Remember behavior and the approved-file-write suspension rule. A command such as an approved pull can change what a later grant executes. Unit 8's spike explicitly owns the new confinement-related permission freshness decision before unasked confined execution. A new human approval keeps D100's behavior. |
| Git tools | Pin the executable and checkout, validate commit IDs, scope porcelain status to the workspace, and apply the read floor to every path-bearing result, including merge statistics and the legacy diff. Unsupported author-pinned flags get a fixed validation refusal. Both tools require the typed host capability and the same version floor. |
| Classifier and reviewer facts | The permission reference owns closed tables, interpreter option treatment, reason copy and checked operand rules. The numbered corpus covers the reviewed publishing, Windows, shim, global-option, attached and explicit run cases. Unknown facts remain conservative. The reviewer domain is still D101's and no runtime reviewer is built in U2. |
| UX and measurements | Mode copy includes the live grant and exact approval exceptions. The screen reports the suspension time in UTC and the decision-log fault once. Home bells require a full-screen approval sheet. Replay uses the real policy and a separate baseline. The first-frame comparison follows U1's PTY protocol. |
| Decision storage and sibling units | U2 creates the future reviewer fields with the table and leaves them unwritten. ADR-0158 still gates their use. Use a bounded, host-owned decision batch. The Notes dispatch fact belongs to ADR-0153, and U6 owns the undo epoch test. The DB journal selects the generated migration after U1's 0024. |

The two review reports that quoted the working draft's C1 and C3 inconsistencies identified
genuine documentation conflicts. The command permission reference and the built-in tool
reference now own those details. Other open product decisions remain in their owning ADRs and units.

### U2 implementation candidate

The CLI uses prepared command facts for classification and dispatch. The current permission lifetime
rule is pinned by a replay in which an explicitly approved command runs and both the exact grant and
verify grant survive it. An approved file write still pauses the verify kind. The eight scripted
provider runs across the four modes and both verification loops compare the old and new card counts
and check that the decision record counts the same cards.

The generated `0025` migration is additive. The migration test starts from the prior schema, checks
the existing session, validates the decision fields, exercises retention and checks cascade deletion.
The UI carries the verify grant on the existing guarded chord. The Home-hosted chat and the standalone
chat exercise the two-step answer at 80 columns. Local Git fixtures cover scoped status and log, patch
and stat filtering, commit resolution, first-parent merge statistics and the hard-link read floor.

Remembered decisions from older builds store a keyed digest, a program label and an argument count.
`/permissions` marks legacy entries that the program label conclusively classifies as C3. For other
entries the full C3 check applies when the command is proposed. The grants file keeps its existing
format.

#### U2 first independent review and corrections

Three reviewers inspected the committed candidate at `14f762c5` across command policy, Git and native
processes, and the two chat surfaces. The corrections preserve the user's selected permission lifetime.
They bind verify renewal to the answer and successful dispatch, leave the grant live when a card only
delivers a saved result, and record a committed Remember that survives cancellation. Prepared commands
preserve their invocation name and repeat executable, working directory and operand checks after the
native reservation. The classifier checks the same Go paths that the host admits, and its C1 grammar
has an independent cross-product oracle and the C2 fact vectors.

Git disables all network transports and lazy object fetching. Status enumerates untracked names,
checks the read floor and keeps both records of a staged deletion with an untracked replacement. The
native witness observes preparation groups and keeps the readiness marker on stderr so the porcelain
parser receives only Git data. The permissions popup gives decision history a scrollable read-only
report. The bell checks terminal custody and decision timing begins at the first acknowledged frame.
The production chat test reads the resulting content-free decision from SQLite through the popup port.

The CLI typecheck, scoped lint and 59 native witness tests passed. The broader CLI selection ran 623
files with 20,339 passes and 13 opt-in skips, exposing three stale assertions in the mode confirmation
and doctor tests. The corrected focused rerun passed 671 tests across ten files. The local compiled
artifact passed the normal and bootstrap native witness cohorts. Release-package evidence still needs
the CI-owned release-complete native inventory.

An isolated tmux server ran the compiled chat in full-screen mode with an offline provider fixture.
With `bell-action any` and `monitor-bell on`, the waiting approval emitted one standalone BEL at the
default setting and set tmux's window bell flag. With `attention_bell = false`, the same card emitted
zero BELs and left the flag clear. Audio and the other named terminals remain unclaimed.

Twenty alternating pairs per first-frame cell on the same macOS host measured p95 changes of +3.558 ms
for fresh Home, +2.493 ms for warm Home, +3.892 ms for fresh standalone chat and +3.600 ms for warm
standalone chat against `e6c783be`. Git status still misses its separate 5 ms target. Fifteen pairs with
the real filesystem path policy and Git 2.54 on a 5,000-file checkout gave a median added wall time of
6.855 ms clean and 64.565 ms with all files modified. The path floor and checkout preflight remain in
force. Unit acceptance is open pending the next review and exact-tree checks.

#### U2 second independent review and corrections

Three new reviewers inspected the cumulative change through `ecd88262`. The revised Git host shares
the filesystem arm's admitted path policy. It checks the local and worktree configuration before
working-tree reads, preserves legitimate duplicate and combined conflict records, and revalidates the
total deadline after native reservation. Commit and index-only operations remain available when a
working-tree call is refused due to local Git configuration.

An unavailable command preparation now produces an explicit refusal for that call. Prepared commands
retain the selected invocation spelling for native executables and shebang scripts. The source and
destination identities are checked after the operands and the native reservation. The withdrawal
screen names the exact scope taken back, and legacy Once-only rows retain their remembered dates.
The replay pins each decision's class, scope, answer and latency presence. The migration check exercises
the prior writer against the upgraded database and the new reader, verifies the existing usage triggers,
and verifies the reserved reviewer values without a new migration.

The CLI, DB and tools typechecks, scoped lint, DB sync and test-isolation checks passed. The focused
14-file run passed 558 tests with four opt-in skips. A separate 246-test run passed the withdrawal,
legacy date and production chat storage checks. The rebuilt macOS CLI passed all six regular and
bootstrap native witness modes, using its exact configured Git preflight and target sequence.

In the post-correction startup measurement, the p95 added wall times were +0.605 ms for fresh Home,
+2.673 ms for warm Home, +2.571 ms for fresh standalone chat and +2.759 ms for warm standalone chat.
The 5,000-file Git fixture now uses 30 alternating pairs per cell, the real filesystem policy and the
same isolated home for both arms. Added Git status latency was median +12.934 ms and p95 +15.235 ms
when clean, and median +72.983 ms and p95 +77.999 ms with all files modified. The new configuration
preflight is included. The 5 ms budget disposition and final unit acceptance remain open.

#### U2 separate security sitting and corrections

The separate D64 review of `d62d0ff5` found that local Git signature display could invoke a
verifier, PATH checks could miss an intermediate link into a project, and a failed approval bell
could mark the invocation failed. The corrections disable signature verification in the two Git
history projections, check the selected executable's route through every link, and keep BEL delivery
with the terminal owner while treating a delivery rejection as advisory. The first local gate also
found the missing `git_inspect` expectation in the engine's all-tools model schema tests. The table
and the Git tool's argument descriptions now cover all four provider lowerings.

The corrective run passed 162 focused tests including failed bell delivery through both terminal
owners, Git history flags, executable route admission and model schemas. A full-screen standalone
chat in an isolated tmux server ran the 13 S12B steps with a scripted provider and benign process
fixtures. The edit turns first read their targets through the real reader. The result was five cards
and nine content-free decisions in SQLite, with the file write pausing verify and the following kind
answer restoring it. The offline guard observed no network request.

The corrected build's paired opening p95 deltas were +7.323 ms for fresh Home, +2.197 ms for warm
Home, +3.456 ms for fresh standalone chat and +4.288 ms for warm standalone chat. Thirty alternating
Git status pairs gave median +12.874 ms and p95 +16.462 ms on a clean working tree, and median
+69.477 ms and p95 +74.016 ms with 5,000 modified paths. The measurements preserve the admitted path
policy, executable route check and checkout and configuration preflights.

#### U2 final security corrections and the approved Git status budgets

The follow-up review of `e6bfbeae` checked the remaining options against the Git 2.32 source and
identified three corrections. The monitor override is now empty, which disables the hook on Git
versions predating boolean filesystem-monitor values. The executable route excludes each protected
directory by device and inode as well as spelling. Command preparation checks the path with the same
component order as the POSIX invocation and uses an absolute, checked invocation on Windows. A further
review of `43266afa` checked Windows native lookup against the Node 22.23.1 source. The prepared
command and Git paths both require an unambiguous final filename that the native launcher checks
exactly before trying suffixes. The 17 real Git host tests passed with a locally built Git 2.32.0 and
an isolated operator home.

The workspace gate on `e6bfbeae` also exposed eight previously missed CLI failures. `/permissions`
keeps its compact empty state when there are no grants, decision records or recording failures. The
doctor fixture supplies the Git availability arm, the command card and settings port tests pin the
new fields, and the reviewed legend records the scope-specific withdrawal copy.

On 2026-11-30 the maintainer kept the Git security checks and approved separate clean and fully
modified status budgets. The reference thresholds are +20 ms p95 for a clean checkout and +100 ms
p95 with all 5,000 files modified, measured as differences within alternating pairs. The corrected
host and fixed-profile Git ran 30 pairs per state on the same isolated macOS arm64 home with Apple
Git 2.54. Clean added latency was median +13.624 ms and p95 +17.047 ms, and fully modified was
median +70.883 ms and p95 +78.101 ms. The one-path comparison was supplemental (p95 +23.320 ms
clean and +15.562 ms fully modified). The measurements include the preflights and shared read floor.

### U2 local acceptance

The implementation started at `14f762c5`. Independent review corrections landed in `ecd88262` and
`d62d0ff5`. The separate D64 reviews and follow-up fixes reached a clean security disposition on
`5fc843e3`. The final source-backed Windows check covered both prepared command and Git paths. It
ran inert path vectors on macOS, with no Windows terminal or launcher claim.

| Acceptance area | Evidence on the code head |
|---|---|
| Approval policy, scopes and existing floors | `command-classifier.test.ts` pins classes, the reviewed argv corpus and an independent positive grammar. `chat-mode-kind.test.ts` pins grant order, successful dispatch, the exact grant lifetimes, file-write suspension, saved-result delivery and isolation from a failing log. Existing approval guards and terminal ownership suites passed. |
| Replay | The `session-host.test.ts` verification loop runs both variants in all four modes using the real chat policy and a scripted provider. The built macOS CLI also ran both in tmux with the native read and edit paths, harmless process fixtures and an offline provider. S12 produced 4 cards and 8 decisions. S12B produced 5 cards and 9 decisions. The SQLite rows carried only closed decision fields. The built Home-hosted chat also ran S12B with five cards and nine SQLite records. The ADR’s aggregate queries returned the expected class counts on the temporary operator database. |
| Read-only Git and native ownership | All 18 `git-read.test.ts` checks passed against locally built Git 2.32.0. The macOS build passed all six regular and bootstrap native witness modes. The full gate also tested the current Apple Git and the native adapter. |
| Permission UI and bell | The permission popup preserved its compact empty view and passed the scope, history, width and legend checks. In tmux the built CLI emitted one standalone BEL and set the window flag in full screen with the setting enabled. Disabled and inline emitted zero. |
| Storage, bounded history and retained behavior | The 0025 migration, prior writer, reader and usage trigger checks passed, as did DB sync. At 5,000 records, p95 append of 100 records was 1.459 ms and the 20-row query was 0.381 ms. The p95 decision enqueue was under 0.001 ms. |
| Independent defensive controls | All 18 unit controls passed their fixed tests, failed their intended assertions with the single control removed on a private copy, and passed after restoration. These include classifier order and literal operands, grant precedence and write epoch, the `Ctrl+G` scope, Git's option boundary and fixed environment, the output floor, bell timing and inline suppression, and decision-sink isolation. |

On the final code, 30 alternating Git pairs per condition measured +14.053 ms p95 clean and
+72.752 ms p95 with all 5,000 paths changed, against the approved +20 and +100 ms budgets. Both
conditions retained the Git tool's checkout, config and path checks. Taking 20 alternating pairs
per PTY cell, the added p95 was +0.811 ms for fresh Home, +1.827 ms for warm Home, +2.746 ms for
fresh standalone chat and +3.975 ms for warm standalone chat against `e6c783be`. The local
classifier p95 was 0.016 ms over 1,000 warm samples. Program resolution and the executable
route check took 2.636 ms p95. Full command preparation took 4.961 ms p95 in the quieter run. The budgets and exact changes are recorded in
[unit 2 §5](unit-2-auto-flow.md#5-performance).

The still-tree `pnpm gate --keep-going` run took 33 minutes on `5fc843e3`. Workspace checks passed
with 41,534 tests and 28 skips. The separate CI-environment run passed with 41,533 tests and 29 skips.
Build, formatting, lint, DB sync, bundle closure, CLI smoke and acceptance, and all four standard
mutation families passed. Enforced coverage ran 11,888 tests across 445 files with 13 skips. Aggregate
line coverage was 95.40 percent and branch coverage was 93.04 percent.

The release-package and map checks remain CI-owned because they require the release-complete native
inventory. Real Windows and the other named terminal-emulator rows remain in the platform runbook.

## U3 design review and approval

On 2026-11-30 the maintainer accepted [ADR-0151](../../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md)
after reviewing the ADR, the unit plan and the instruction-file reference against the landed request
region and auto-flow code. The four instruction layers are delivered by U3 and U5 owns both kinds
of rules, skills and nested discovery. The regular global file keeps its interactive notice. The
headless loader requires an exact approved current hash and checked target across every source,
with a guarded `/context` action for the current global and auto-accepted text.

A sheet with hidden characters or a clipped source or link target requires an acknowledged inspection
before the affirmative chord. A returned sheet receives a fresh acknowledgement. The 25 percent
growth signal applies at every file size. URL comparison preserves distinct destinations on the same
host. The consent store reserves room for withdrawal and verifies its result before reporting success.
The [unit 3 plan](unit-3-instruction-files.md) records the inspection spike, source and ledger work,
request projection, write floor, surfaces and their verification in one implementation unit.

### U3 inspection spike and design security sitting

The 80×24 and 100×30 experiments mounted a read-only `details` projection in the existing
tool-review container. Both showed the escaped U+200B finding, offered no approval control,
ignored `Ctrl+Y`, and went back on `Esc`. The instruction sheet owns the read-only inspection
and its return. The production adapter must acknowledge actual displayed disclosures and give
the returned sheet a fresh frame. The host waits for the loader before first send and keeps
the landed U1 per-turn capture synchronous (OD-U3-13 and OD-U3-15).

The independent design security sitting preceded the ledger work. It required a strict complete
ledger fold, a single cross-process claim for admission and confirmed withdrawal, sufficient
tombstone capacity under that claim, durable baseline-before-approval ordering and a generation
check on auto acceptance. Discovery binds the canonical root and the opened descriptor, checks
both lexical and physical routes, and revalidates every name used to account for multiple hard
links. The Node reader retains the reviewed middle-directory race from the unit plan. Windows
owner storage relies on the operator profile ACL under the existing at-rest posture. The final
separate sitting will review these controls on the integrated implementation.

### U3 implementation checks

The implementation keeps raw snapshots in the instruction loader and passes a display projection
to the consent store. The standalone terminal experiment showed that scheduling discovery on the
next macrotask could still place risk evaluation ahead of the first painted frame. Startup now
waits for the first standalone terminal frame to flush before scheduling discovery. The shared
send path separately waits for the accepted snapshot before it admits a turn.

The offline two-turn provider fixture waits for consent, changes the file while the card is open,
and approves the held version. Both requests contain the same instruction frame. The user history
and system prompt stay free of the fixture body. The real terminal-host checks exercise the
required disclosure, resize invalidation, the fresh answer guard and the small-terminal skip.
The Home's `/init` test reviews the native preview before creating the file in a temporary project
and writes its exact approval under a separate temporary operator home.

The discovery and ledger benchmark uses 30 runs in each of 27 cohorts, crossing 1, 3 and 10 files
with depths 1, 4 and 8 and source sizes of 2, 64 and 256 KiB. The warm sample is a second call in
the same process. The cold sample is the first call of a fresh process over ordinary OS file
caches. Collection and report work occur outside the renderer. Times are in milliseconds.

| Work | Largest cohort p95 | Budget |
| --- | ---: | ---: |
| Discovery and hash, warm | 5.281 | 15 |
| Discovery and hash, cold | 7.243 | 40 |
| Session instruction load with a ledger near 256 KiB | 12.835 | 25 |
| Constructor and started promise | 0.175 | 1 |
| Fold of a 261,888-byte ledger | 3.872 | 5 |
| Fold of a 4,194,300-byte ledger | 42.444 | Measured |
| Risk evaluation at 5,000 lines and edit distance 80 | 1.814 | 10 |
| Token budget projection | 0.095 | 0.2 |
| `/context` report data read | 4.883 | 50 for the first frame |

The [Windows runbook](../../../runbooks/windows-interrupt-evidence.md#repository-instructions-mvp-5-unit-3)
has terminal rows for the sheet and report. The initial implementation evidence is from macOS.

The initial implementation passed all 24 workspace lint, type-check and test tasks, with 29,890
passing CLI tests and 15 skips, and all six workspace build tasks. The review and final acceptance
evidence follow the subsequent changes.

### U3 first review and corrections

Three independent reviews at the initial implementation covered descriptor custody and storage,
session and request admission, and the terminal surfaces. The corrections keep the consent
snapshot held before both sends and manual compaction, use the first capability-applicable
model's window, and defer the Home's instruction work until its chat renderer acknowledges a
frame. A chat with piped input and terminal output uses the plain driver and the exact headless
rule. Tests cover rejected and accepted input through that driver.

The storage tests cover a separate process holding the writer claim, POSIX directory flush
failures and retry, oversized baseline replacement, and a saved group of 129 approvals with 128
copies retained. Low-risk changes share one checked ledger append. The project reader excludes
the physical operator-state directory and distinguishes an actual link from a different file-name
spelling. The command write floor follows literal path components in order under the work root.

The report keeps held text and the current disk comparison distinct, keeps file bodies off its
clipboard, and offers reload after a recoverable read failure. The exact approval is a child of
the report. Tests use both chat renderers and both terminal placements, require the disclosure
frame to be visible, and preserve the report on answer. The inline withdrawal test exercises
the measured confirmation at 80×24.

The initial implementation's paired standalone PTY measurement used the accepted design
checkpoint in the other arm, 20 alternating pairs per size and warm or cold home, and the first
complete flushed chat frame after the command-body entry mark. The added p95 was 1.498 ms and
2.584 ms at 80×24, and 2.283 ms and 3.025 ms at 100×30, in cold and warm order. The first
`/context` frame had p95 latencies of 26.344 ms and 25.764 ms at those sizes. These measurements
describe the initial implementation and are repeated on the accepted tree.

### U3 second review and corrections

Three fresh reviewers worked from `cdba6fee`. They exercised the mounted dialogs, the instruction
loader and both chat drivers, and reproduced the ledger retry, staged model replacement and
fallback reporting defects on isolated fixtures. The fixes require a successful ledger file
flush even when an interrupted withdrawal's tombstones are already visible. The report retains
the retry action while withdrawal is unverified. A bounded wait admits an overlapping writer
and a separate-process test verifies both records survive.

The changed-file sheet leads with the diff and keeps a full-text view. The approval states
what the fingerprint saves and when a later change will ask. The report now identifies the
no-project case. Doctor uses the existing lexical ignore matcher and checks bounded project
references. Bare `www` addresses retain their destinations when followed by prose punctuation.

Model staging owns its own projection of the retained bundle. The model switch keeps the
same nonce and skips disk discovery when it already has a valid bundle. JSON waits for the
initial content-free context event before ordinary input and publishes revised counts if a
smaller first applicable window cuts the region. Fixture tests cover immediate exit, fallback,
staged replacement, and distinguishing budget cuts from source skips. The installed Anthropic
adapter's offline transport verifies that two actual request bodies carry the approved text
once in the user message. The saved transcript has no copy.

### U3 closure review and security corrections

A fresh functional and terminal review and the separate D64 security sitting at `9e40c7e2`
found issues in the review displays and in `/init`'s directory custody. The diff, address
findings and shortened report preview now apply the credential scrub to the complete source
before they select displayed excerpts. The tests cover a credential whose identifying line is
unchanged and a display prefix ending inside a credential. The card requires disclosure when
the source summary is clipped, shows visible escapes for path tags, and puts diff text in its
own inspection view. Instruction notices use the same author-text and legend scrub.

`/context` exposes the seven environment facts and estimated share that the model receives.
The environment identifies the work root and gives the working directory relative to that root.
The report's clipboard includes the environment estimate. Token counts distinguish the source
body and cut marker actually included from the larger allocation reserved for that source,
including in the initial JSON event. Doctor reports skips and withdrawals with their reason.
A confirmed project withdrawal updates the consent outcome as well as the next-turn projection.

`/init` stages and flushes the skeleton before publishing the final filename with an exclusive
link. It checks the reviewed directory identity around staging and publication and checks the
published file again before approving it. A failed flush leaves the final filename available for
retry. With Node's path-based calls, a concurrent actor that can replace a parent directory can
still misplace the deterministic skeleton or its temporary file during the checks. A detected
change saves no approval.

The follow-up review at `53441e74` also exercised explicit reload after a work-root change and
the consent estimate under a narrow model window. Reload updates the two path facts in the held
environment alongside the instruction projection. The consent estimate uses a temporary projection
with the active window. Doctor applies the whole-source scrub before extracting references, and
the full and partial preview account for credentials recognized in the text before control
characters were escaped for the model.

The review of `d0833510` confirmed the work-root reload and staged creation. Its remaining
disclosure findings tightened the order of filename and target scrubbing and clarified that
the consent sheet's model limit is conditional. A later first applicable model can change the
estimate. The full size and held fingerprint still identify the source being approved.

The first measurement after that correction found that repeatedly scrubbing the omission
footer's path labels exceeded the 0.2 ms budget-algorithm target. Discovery now computes the
same bounded label once on each checked source. Budget fitting and request projection reuse it.

### U3 local acceptance

The candidate was `928a79f5` (product change `a6d2b1ba`) on `development`. The
maintainer accepted ADR-0151 before implementation. Two requested independent review
rounds ran, followed by cumulative closure reviews after verified findings. The final
functional review, terminal review and separate D64 security sitting found no open blocker,
high or medium issue on the candidate.

| Acceptance area | Verified evidence |
|---|---|
| Source identity, consent and write floor | Checked descriptor reads, exact headless hash and route, separate notice-only global flow, held approval, bounded drift, ledger withdrawal retry and overlapping writers. Seven concrete CLI builder choices and the compile-time absence control. Workflow nodes and delegated agents retain their separate instruction-free paths. |
| Session, provider and persistence | Real CLI and installed Anthropic SDK wire fixtures send the held instruction content once in the user role. The lifecycle tests cover first dispatch, fallback fitting, immediate JSON exit, reseat isolation, resume, live reload and the compaction guard. Region and source content stay out of the saved history and the content-free event. |
| Terminal and local management | The mounted consent, disclosure and report tests cover the alternate screen and inline, guarded answers, hidden and clipped identities, conditional token estimates, diff masking, staged `/init` failure and retry, `/doctor` reasons and `/context` withdrawal. The final focused disclosure and scrub suites passed 311 tests. The source-label move passed 51 focused tests. |
| Independent controls | 24 controlled variants passed the baseline, failed the named check after introducing the individual defect in a disposable copy, and passed after restoration. They cover consent priority, immutable baseline, raw hashing, held reads, invalid and withdrawn ledger records, seven typed entry options, frame acknowledgement and tick independence, role and labels, exact headless consent, jailed identity, bounded drift and path/address predicates. |

Measurements used Node 22.23.1 on arm64 macOS 27.0.1 (26A434), an offline provider
fixture, and the accepted design checkpoint `1ed8ba83` as the startup control. Twenty
alternating pairs per cell measured command-body entry to the first complete terminal frame.
Cold homes were new. Warm homes were used once before sampling.

| Terminal size and operator home | Chat added p95 | Home added p95 |
|---|---:|---:|
| 80×24, cold | 1.130 ms | 1.519 ms |
| 80×24, warm | 3.061 ms | 1.571 ms |
| 100×30, cold | 1.450 ms | 1.350 ms |
| 100×30, warm | 2.982 ms | 3.209 ms |

The first `/context` frame was 26.744 ms p95 at 80×24 and 26.491 ms at 100×30.
The source matrix used 1, 3 and 10 files, depths 1, 4 and 8, and 2, 64 and 256 KiB
files. Each of 27 cohorts took 30 samples. Cold discovery used a fresh process with normal
OS caches. The worst cohort p95s were 5.715 ms for warm discovery, read and
hash, 9.506 ms cold, and 7.915 ms for the loader with an approximately
256 KiB ledger. Synchronous loader startup was 0.153 ms, budget selection
0.033 ms and report data preparation 6.165 ms. The 256 KiB ledger
fold was 3.033 ms p95. The near-4 MiB record was
41.827 ms p95. The 5,000-line, distance-80 risk evaluation was
0.882 ms p95. The previous candidate's omission-label repeated scrub exceeded
the 0.2 ms budget-selection target. The checked-source label reuse met the same target.
One thousand turn captures over a held ten-source region retained the section array and
measured 0.004 ms p95.

The still-tree `pnpm gate --keep-going` passed in 32 minutes at `02016abc`. This
verification head has identical application and package sources to `928a79f5`. The initial
run caught a stale source anchor in the existing `run` stdin forwarding control. The adjusted
control recorded 14 passes at baseline, the intended single failure after removing forwarding,
and 14 passes after restoration. The exact-head security disposition carried over the
tooling-only change.

Workspace checks passed with 41,842 tests and 28 skips. The CI-environment run passed with
41,841 tests and 29 skips. All 1,194 acceptance-tool tests passed. The gate also passed build,
formatting, lint, DB sync, bundle closure, CLI smoke and replay, and all four standard
mutation families. The enforced package coverage run passed 11,900 tests across 445 files,
with 13 skips. Aggregate line coverage was 95.41 percent and branch coverage was 93.03 percent.

The real Windows Terminal and legacy console runs remain open in
[rows 60 and 61](../../../runbooks/windows-interrupt-evidence.md#repository-instructions-mvp-5-unit-3).
The recorded results cover macOS and the portable path and UI fixtures. The native package and
map check require CI's release-complete platform inventory. The checked `/init` pathname residual
is recorded in the security corrections above.

### U8 preliminary checkpoint evidence

On the maintainer machine, arm64 macOS 27.0.1 build 26A434, a temporary HOME, workspace, scratch,
and sibling output directory were used with the draft Seatbelt rule form. Each operation first
passed unconfined. The confined workspace and scratch writes passed. An outside write, a write
to the protected instruction filename, and reading a synthetic operator-state file each
returned status 1 with `Operation not permitted`. The invoked program received literal option
arguments. Forty alternating `/usr/bin/true` pairs measured 4.985 ms added median and 5.508 ms
added p95.

The local Docker context had no running daemon. This checkpoint supplies preliminary macOS
results. The Unit 8 gate still requires the published platform matrix, the verify and lifecycle
fixtures, and its full boundary evidence before ADR-0156 is submitted for approval.

### U4 design acceptance

The maintainer requested reconciliation of three external reviews before accepting the Notes
design. The accepted ADR-0153 and the canonical Notes reference settle known-clean live capture,
disk resume, argument and result privacy, contiguous typed provenance, staged cross-process
publication, and the narrow pending-inbox amendment to ADR-0130. Original arXiv abstracts
support the cited study identifiers and measurements. Unit 4 uses the existing runtime SQLite
dependency for bounded writer admission. This design uses the existing runtime dependencies.

### U4 implementation candidate

The shared config and note formats, engine delegates and CLI implementation are in the local
development history. The CLI uses the existing private state claim for reads and writes. The
intent journal preserves the publication order for move, dismissal and adoption. Notes have
independent proposal and recall grants, and the user can manage them from the Home or a chat.
The context and status surfaces show counts. Notes details must be shown before a proposal can
be accepted. The session archive and observers retain only the tool names and outcomes.

An isolated macOS harness measured a p95 of 2.66 ms for a warm snapshot of 200 notes. The
projection test removes the backing directory after the read and confirms that projection uses
the checked in-memory snapshot and honors its token budget. The focused CLI cross-check passed
117 tests, including the real store claim, interrupted move and dismissal states, popup
acknowledgement, status widths and tool availability. Independent review and the milestone
gate are recorded separately after this candidate.

### U4 first independent review

Three independent reviewers covered the engine and provenance, storage and recovery, and terminal
flows at `1f054f31`. The verified findings included a simultaneous first-save race, path changes
between review and project selection, stale derived indexes, missing provider-switch disclosure, and
lossy source input preceding quote verification. The follow-up changes preserve the original quote
span, bind review to the selected project, recheck instruction exclusions at export publication,
validate the reason for skipped files, and reconcile the bounded index from the note files. Both
project and global moves keep their confirmation. The normal `/remember` entry forwards the
registry's rest-of-line declaration and reports success through the notification channel.

The two-process first-save fixture lost one write in 18 to 20 of 24 pairs on the candidate. Retesting
24 pairs with the checked coordinator reopen preserved both writes every time. Terminal tests drew
the Notes disclosure at 80 by 24 and 100 by 30. The integration fixture drives `/remember`, lookup
and proposal through the real chat handler, mock provider and SQLite session store, and checks
the absence of the direct payloads in loaded session rows.

The first-round macOS harness at 200 notes split across two scopes measured p95 of 2.58 ms for warm
load, 13.40 ms for cold in-process load with a warm OS file cache, less than 0.01 ms for the memoised
region and 1.89 ms for lookup. The additional 400-note cohort measured 4.16 ms warm and 21.42 ms
cold. In separate publication fixtures, p95 was 64.21 ms for first publication (25 runs), 37.01 ms
for an automatic save in an initialized store (40 runs), and 29.15 ms for a later Inbox save (40
runs). These samples include the safety gate, file and directory flushes, and snapshot refresh.
The maintainer approved a 45 ms p95 limit in an initialized store and an 80 ms p95 limit
on first publication on 2026-11-30, with the recovery and flush requirements preserved.

### U4 second independent review

Three new reviewers examined `8f12f9eb..5e1610a7`. Twelve independent first-save pairs preserved
both writes. In twelve same-digest edit pairs, one write settled and the other reported a conflict.
Actual process interruption immediately after the manifest rename exposed a missing durability
barrier before recovery publication. Interrupting adoption after the destination rename recovered
the note and left the empty source scope. Recovery now flushes the manifest directory first and
includes source-scope cleanup in the committed adoption. Adoption checks the untouched auto-save
cap, and absent-store, directory-type, oversized-index and cache-stage cases have regression tests.

The terminal and engine reviewers confirmed a manual save could escape its selected project,
an explicit reload omitted the auto-save review count, and editing a picked filename could turn
host text into quote evidence. A fitted no-instructions request could also disagree with its
initial event. Direct lookup of a maximum-sized note now returns its marked summary when the body
cannot fit. Plain and JSON chats allow the operator's explicit local save and expose neither
Notes tools nor Notes context to their providers. The session archive keeps only tool names and
structural outcomes from direct Notes calls. Ordinary user and model messages follow the existing
history policy.

The opt-in isolated macOS harness recorded p95 of 2.382 ms warm load and 13.394 ms cold load for
200 notes across two scopes, 0.006 ms memoised capture, 2.311 ms lookup, 0.740 ms for the content
gate, 64.519 ms first publication, 40.218 ms initialized automatic publication and 29.045 ms
initialized Inbox publication. The 45 ms and 80 ms publication budgets were both met. The exact
second-round starting head also passed the acceptance-tool test lane under the local gate.

### U4 closing corrections

The closing reviewers tested `61030a72`, including real disposable stores and the real terminal
controller. The popup acknowledgement now credits the same rows the renderer draws, including
when a scroll marker hides an evidence row. The picker checks the insertion boundary again when
an asynchronous read returns. Doctor reports an unsafe scope or index while showing the counts
it could read. Reopen cleans abandoned root stages, and popup maintenance refreshes the reviewed
project's `lastSeen` once per local day.

The compiled CLI ran in macOS pseudoterminals with provider discovery stubbed and network
requests blocked. Home painted the disclosure and all three Notes tabs at 80×24 and 100×30.
Standalone chat saved an explicit note and displayed it in the Project tab at 80×24 in both
the alternate screen and inline renderer. These runs do not cover native Windows terminals.

The next recheck found that two insertions of one filename shared the same attachment and that
the details of a proposal with a body could omit its summary. The editor retains the position of
each unambiguous picker insertion. Edits to its contents or boundaries, or repeated literal
markers, invalidate quote evidence for that draft. Position checks use the editor's cursor before
and after the edit, including when a paste recreates the original marker text. Proposal details
show the summary, the distinct body and the verified source before acceptance. Optional cleanup
errors preserve the availability of checked Notes.

### U4 separate security sitting and corrections

The cumulative rigor recheck at `2abc71ce` passed 107 targeted cases with no medium or higher
finding. The separate security sitting then verified three privacy findings and a provenance
finding. Ambient SDK debug settings logged direct Notes tool data, and a provider rejection could
repeat it in the terminal session event. An `ask_user` paste could lose a shell-line evidence
boundary. The previous operator export staged plaintext in the workspace and used pathnames for
publication. The maintainer approved the [private native export](../../../decisions/0159-notes-export-publishes-a-private-file-through-a-pinned-directory.md).

The SDKs suppress request diagnostics and the session maps errors from requests carrying private
Notes to fixed prose. The mock-network tests exercise the installed OpenAI, DeepSeek, Anthropic,
and Gemini adapters. The input path withholds evidence when flattening erases a shell-line
boundary. The model file-tool floor reserves old reviewed-text stages. New exports use a
directory handle, owner-only staging and exclusive publication through the native adapter. The
host rechecks the reviewed digest, scope, directory, and current instruction policy before
publication. macOS passed 327 focused tests with one opt-in benchmark omitted, 84 Rust tests,
and the twelve Node lifecycle cases. Windows GNU cross-target type checking passed.

Fresh cumulative and security reviewers at `457be8e5` confirmed the SDK and provider privacy
corrections. They found missing final leaf proof on Linux and Windows, missing receipt delivery
after a confirmation flow was cancelled, a stale inventory during an opened payload read, and
a lost validation hint for apparent context overflow. They also confirmed that typing a single
exclamation mark could invalidate ordinary answer evidence. The new checks bind the published
leaf to the native parent and payload, preserve interruption receipts on the owned host channel,
and refresh stage identity for an opened payload before reading. The fixed validation hint
preserves classified recovery authority. The question reducer checks line breaks before
flattening and accepts the same punctuation whether typed or pasted. The focused recheck passed
234 cases, with two platform-specific cases omitted.

The next cumulative and security rounds at `5bf50c51` found two remaining edge cases. Landing
Notes work was owned by the Home invocation, while the terminal receipt flush could run before
that work settled. The Home now joins that work before it restores the terminal controls and
acknowledges the receipt. The free-text question editor also flattens pasted line breaks before
later input arrives. Answers still submit, while the Notes evidence boundary declines those
answers. Typed and pasted single-line punctuation remain equivalent. The macOS CLI published
the exact reviewed file with mode `0600` in both 80×24 terminal modes. The Windows runbook has
separate rows for the Notes popup, export permission, cancellation and acknowledgement checks.

The next rigor pass found that the shared editor cleaned coalesced typed chunks before the
Notes provenance check on the landing, hosted and standalone composers and in a free-text
question. All four check the original input against the cleaned editor text. Real mounted
renderers verify that the message still reaches the chat and that removed controls cannot make
joined text eligible evidence. The next clean submission remains eligible. The focused run
passed 151 cases, plus the isolated Home shutdown test.

The Home now reuses one checked Notes file cache across popup opens while its resolved Notes
settings match. Each open still checks the current files and scope. In 25 macOS pseudoterminal
opens at 80×24 with 200 Notes, p95 was 17.160 ms to the first popup frame and 31.640 ms to the
loaded list. The first open took 23.358 ms to its frame and 50.687 ms to its loaded list. These
figures include actual terminal rendering. The performance target in Unit 4 is first paint.

Native ARM64 profiles passed on Linux GNU (glibc 2.28) and musl (1.2.5) using Node 22.0.0.
Each passed the 52 Rust parent tests and all twelve Node cases, including the private export
case, as the unprivileged fixture user. The macOS profile covered the native operation and both
80×24 render modes. The Windows GNU cross-target check covers compilation. Native Windows
ACL and console evidence remains in the [platform runbook](../../../runbooks/windows-interrupt-evidence.md#notes-mvp-5-unit-4).

The `3962d930` cumulative review confirmed the original-input checks and Home cache. It found a
remaining difference between the chat's Unicode whitespace handling and the quote filter. The
filter now classifies each unexpanded source line using the same trimming semantics and keeps
shell-shaped lines as evidence boundaries. The acceptance vectors cover Unicode indentation,
LF, CRLF, CR, and both Unicode line separators. The focused correction run passed 175 tests.

The cumulative review at `8f990331` found that editing the CLI configuration to invalid TOML
while the Home was open could throw from its `/notes` command. The fresh read now runs inside
the owned popup callback. The Home reports the configuration error locally and a corrected
configuration can open Notes again. The Home controller and popup host regression uses a stubbed
renderer to verify both states after the first valid open. The
Unit 1 cache harness exercises four successive requests from the same session. When Notes
change alone, its full-cache simulation still hits the stable block, misses the history once,
and resumes history reads on the next request. This uses the local provider cache simulator.

The opt-in macOS timing fixture at `8f990331` measured 7.750 ms warm-load p95 while the broader
review tests were running. The isolated repeat measured 2.332 ms warm and 13.021 ms cold with a
warm OS cache. Its p95 was 0.006 ms for memoised projection, 2.291 ms for lookup, 0.903 ms for the
content gate, 63.380 ms for first publication, 39.357 ms for initialized automatic publication
and 30.779 ms for an initialized Inbox save. The isolated macOS ARM64 native profile passed all
84 Rust parent tests and twelve packed Node lifecycle cases.

The `ad59f494` rigor recheck verified the cache boundary and found two terminal issues. Notes
could open on an empty Inbox and omit action keys at 80 columns. The popup now counts each tab,
restores that tab's selection, merges recent proposals across scopes, and shows pinned notes first.
The detail legend fits all applicable action letters at 80 columns. Deletion uses `[d]` and the
existing acknowledged `Enter` confirmation. Pending Notes now load after the first paint in
standalone `chat --no-instructions` and in a Home chat with instruction files disabled, before any
model turn. The startup regressions exercise both drivers with a pending proposal.

The separate security sitting at `604da09d` found that an edited Inbox note had lost its guarded
deletion action. Editing leaves it pending and changes its author to the operator. The popup now
offers `[d]` for that state. The focused regression deletes an edited global draft from the Inbox
after the acknowledged confirmation. It checks that the draft stays pending until removal. All
eleven popup tests passed. Real macOS pseudoterminal runs at `604da09d` showed the counted tabs,
the selection marker and the Notes disclosure at 80×24 and 100×30. Empty tabs now use a text row
with no disabled-action suffix.

The cumulative and separate security reviews cleared `ac0c8987`. The cumulative review passed
88 focused cases and used a compiled macOS CLI at 80×24 in both terminal modes. The separate
review used an 80×24 terminal to edit and discard a Global draft, verify the scope disclosure,
and check that cancellation and early confirmation left the draft intact.

The first still-tree gate at `97c3584c` caught three integration regressions. The notice now
uses the shared consent text scrub directly, so opening an ordinary session keeps the popup
module lazy. A Notes disclosure from unreadable live settings remains conservative and lets
the model replacement reach its existing strict settings check and visible refusal. The native
stage prefix and old reviewed-text temporary names stay behind the existing fatal file floor.
The exact staging directory remains in the lexical floor. Both mounted configuration refusal
cases and the 161 focused filesystem, lazy-load and popup tests passed after these corrections.

### U4 local acceptance

Unit 4 passed local acceptance on `development` on 2026-12-01. The checked CLI correction was
`fd7bf76b` and the still-tree verification head was `5ef6c748`. The maintainer accepted ADR-0153
before the build and ADR-0159 before the native export correction. The two requested independent
rounds, the final cumulative review and the separate D64 security sitting closed with no open
blocker, high or medium finding.

The complete local gate passed in 34 minutes on the verified tree. Workspace validation passed
41,959 tests with 29 skips. The CI-environment repeat passed 41,958 tests with 30 skips. All 1,194
acceptance-tool tests passed. Build, formatting, lint, type checks, DB sync, bundle closure,
local smoke and all four mutation families passed. Enforced package coverage passed 11,919 tests
in 446 files with 13 skips. Aggregate line coverage was 95.16 percent and branch coverage was
92.99 percent. The local profile leaves the release-complete package and map checks to CI.

The isolated macOS timing at the verification head used 200 Notes split across the two scopes.
Warm load p95 was 2.889 ms, cold in-process load p95 with a warm OS cache was 14.450 ms, memoised
projection p95 was 0.007 ms and lookup p95 was 2.398 ms. First publication was 64.332 ms p95 in
25 runs. Initialized automatic and Inbox publication were 38.492 and 29.899 ms p95 in 40 runs
each. The content gate was 0.786 ms p95. In 25 real 80×24 Home opens with 200 Notes on the same
build, first paint was 15.716 ms p95 and the loaded list was 36.413 ms p95. The first open took
17.420 ms to first paint and 50.092 ms to the loaded list. The separate concurrent load result
and the isolated repeat above record the environment dependence of the warm-load measurement.

The real macOS terminals covered Notes startup, browsing, guarded acceptance and deletion, the
edited Global draft, and private exclusive export. The macOS and Linux GNU/musl ARM64 native
developer profiles passed. The Windows GNU target compiled. Native Windows ACL and console
verification remains due in [rows 62 and 63](../../../runbooks/windows-interrupt-evidence.md#notes-mvp-5-unit-4).

### U5 design acceptance

The maintainer approved [ADR-0152](../../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md)
and the [Unit 5 plan](unit-5-skills-and-rules.md#10-design-acceptance) on 2026-12-01. The decision
covers nearest-name precedence, global exact approval in headless chat, durable rule suppression,
completed-turn publication, and separate consent for bounded includes. Unit 5 is one review unit
with an ordered build plan. The [Skills reference](../../../reference/cli/skills.md) owns the
formats and limits. Unit 5 implementation follows local acceptance of Notes.

## Unit 5 implementation and review

The checked scan, Skills catalog, rule matcher, separate include consent, approval floors, active
version store and shared Home/chat flows landed in one review unit. The implementation base is
`97c3584c` and the first review head is `dddb208f`. The private tool results have no ordinary
output-store spill. Completion commits the turn and active versions atomically. A model reseat
keeps the held snapshot. Reload and disk resume check its versions again.

### U5 independent reviews

The first three reviewers covered scope and security, session/runtime, and terminal experience.
Corrections `a0dd7aca` and `e71de391` enforce current consent on active includes, close ordinary
Git and instruction-alias paths, retain the required selection at model submission, and expose
withdrawal and change state in Context. The 61 subprocess crash cases passed after removing
TypeScript syntax that the Node source loader cannot strip. A broad CLI run during that
correction wave passed 30,080 tests and skipped 18.

A different three-agent review at `e71de391` found missing child review in later approvals,
dormant include withdrawal, missing path witnesses, decoded-description drift, required-frame
fitting and fallback, and missing Skills close-out feedback. Corrections `7de04208`,
`5fdc4ad6` and `47fe7b42` use one startup sheet with per-source grants, give the manual approval
its checked include pages, retain checked route witnesses for the ordinary write floor, and show
which held active items did not fit. Unknown windows retain ADR-0149 handling. Known model
candidates must fit the composed request and reserved output.

The second runtime reviewer independently drove native find and read from the CLI session over
migrated SQLite and an offline provider. Find did not activate. Read activated the matched rule
and nested source on the next request. The database rows held versions without body content.
The stable provider cache breakpoint stayed byte-identical across activation.

### U5 separate security sitting

The independent D64 sitting at `47fe7b42` reviewed descriptor and consent identity, fitted
egress, model and host authority, private tool outcomes, bounded activation, acknowledgement
transactions and screen text. The reviewer ran 189 focused tests. The sitting identified
withdrawal of one approval shared across context layers and insufficient scrub on local
notices. Commit `9432dea1` also fixes the loss of the activation notice when Skills closes.
The sitting verified the corrective diff and reported no remaining blocker, high or medium
finding. The corrective CLI run passed 84 focused tests.

### U5 measured Skills and terminal evidence

Apple M5 Max, macOS 27.0.1, Node 22.23.1. At the first corrective head, 20 independently
prepared first scans measured p95 9.418 ms for 50 typical manifests, 60.261 ms for 200 manifests
near the aggregate bound and 7.340 ms for 50 rules. Fixture creation did not evict the OS page
cache. Fifty repeated trials measured p95 6.109 ms for a 32-item restore, 0.119 ms for a cached
16-rule touch and 0.038 ms for memoized request-context capture. A separate second-round run
confirmed the budgets and the unchanged stable prefix across activation.

At `e71de391`, the built CLI's 80×24 Home drew its first Skills frame with p95 10.468 ms in
the alternate renderer and 7.333 ms inline. A list of 50 manifests finished with p95 41.858 ms
and 37.335 ms respectively over 25 opens each. At `9432dea1`, offline real-terminal runs
confirmed read-only Home, chat activation and close with notice, tabs, the exact include
approval preview and a deliberately guarded confirmation in both 80×24 renderers. Windows
native filesystem and console evidence remains due in
[rows 64–65](../../../runbooks/windows-interrupt-evidence.md#skills-and-scoped-rules-mvp-5-unit-5).

At `9432dea1`, Linux ARM64 in a Debian Bookworm container, glibc 2.36 and Node
22.23.2, ran the checked scan, session activation, loader, write floor and Skills popup
suites as the unprivileged `node` user. All 64 tests passed against the tracked tree archived
from the commit. OrbStack was returned to its prior stopped state.

The isolated regression controls removed shared-key withdrawal, the separate include
disclosure, the required frame's compact projection and private-result spill protection
one at a time. Each normal test passed and each control failed its named assertion. The
include test now identifies the child's complete separate disclosure and its grant.

The compiled bootstrap witness exposed a bundle regression at `9432dea1`: evaluating
the shared schema barrel could reach Zod before filesystem grant admission. The pure
path comparison already used by the host now has a narrow package entry
(`75a82ff1`, `b8c3d82f`). The witness again observes the filesystem check first.
`a1c6810a` and `e0c35132` update the source-only replay and native fixtures. The
11 native delivery tests, including the real bundled host source graph, passed after the
source-bound native artifact was rebuilt. The supplemental security read confirmed that
the shared implementation is byte-identical and the change preserves grant authority.

The subsequent full workspace run identified a real approval reliability issue when a
large batch's baseline inventory reached the opportunistic collection deadline under
load. `4730981c` keeps 5 ms for optional maintenance and the 256-entry and 128-baseline
caps for capacity. An explicit approval completes the bounded inventory. The clock
control drives the same large batch past the maintenance budget and verifies that its
approvals remain durable. The ledger and loader suites passed 28 focused tests.

### U5 local acceptance

On 2026-12-01 the local gate took 32 min on the still `development` product and
test tree at `4730981c`. Both workspace test environments, compiled startup and package
checks, the acceptance tools, wire, usage, and filesystem controls and coverage passed.
Two secrets shards passed. The first stopped because its unchanged control still declared
127 registry tests after Unit 5 added two. Commit `b4e7ab05` changes only that workload
declaration and its tool documentation. The complete first shard passed on the new head
through `pnpm gate --only check-secrets-mutations-1of3`. These runs cover the local gate on
identical product and test code.

The ordinary CLI workspace run passed 30,088 tests and skipped 18. The installed
multi-platform package and map controls owned by CI remain in the CI matrix.
Windows native terminal and filesystem verification remains in the runbook.

The unit is locally accepted. Undo is next and its design remains subject to
the maintainer's ADR-0155 approval.

## U6 design review

**2026-12-01.** The maintainer supplied three reviews of ADR-0155 and its unit plan and authorized
acceptance after reconciliation. The [decision](../../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md)
is Accepted. [Unit 6](unit-6-undo.md) remains unshipped. One integrated review unit retains the two
fresh review rounds and the separate D64 security sitting.

- **Coverage and approval:** The scope line mentions the saved-snapshot condition. The filesystem
  floor refuses protected paths before approval. A structural call in ask and any uncovered
  structural call takes a fresh Once approval. Both move endpoints receive the instruction and
  protected-path checks. No-op mkdir does not advance write marks. Existing exact command grants
  and command classification follow ADR-0154. Extend command-card copy to cover the `cp` disclosure.
- **Forward and reverse effects:** One exclusive native rename replaces link/unlink. An unproved
  case-only route refuses. Observation alone does not prove creation ownership. Verify directory
  identities, clean up only owned empty parents and retain unsettled effects for inspection. An
  already-completed inverse retires without suppressing earlier entries; genuine conflicts keep
  older dependent entries. Reconstruct the note from keyed completed outcomes; delivery may repeat
  if termination occurs before the `told` record. An all-kept attempt has a Done screen.
- **Store and budgets:** Serialize takeover, capacity reservation, sweep and deletion with the
  existing owner-claim discipline. Bind the workspace in the marker independently of entries.
  Check fit before release; retain uncertain tails and reserve settlement space. Keep the journal
  cap visible and retain live entries when the journal fills. Bound encoded directories as well
  as their count. A persisted sweep cursor prevents starvation. The crash model and manual
  inspection path make no claim about sudden power loss.
- **Copy and wiring:** Preserve the live verify and existing command-grant sentences in /mode.
  Keep the teaching notice once per stored session. Use the existing built-in generation table,
  report registry and approval reason table, and cover all interactive session builders. The
  current registry has 22 built-ins; the three structural tools make 25. Unit 7's one-shot
  entry has explicit no-capture wiring. Binary delete previews use bytes. The amendments to
  ADRs 0130, 0138 and 0154 are dated.

The spike checks checked native publication, exact binary restore, equivalent security metadata,
object identity, platform limitations, and the original 5 ms p95 reference target. Its results
belong below this design record.

### U6 native discovery

The existing compiled addon on macOS arm64/APFS and Linux arm64 (unprivileged Debian Bookworm
container) published the same non-UTF-8 byte fixture twice through the new-file path. Mode, uid
and gid were equal for the same creation profile. A changed original mode failed that comparison
after recreation. A prepared overwrite also refused a distinct replacement with identical bytes
on both hosts. This confirms byte support and the need to verify a deleted file's profile
independently of its bytes.

The direct two-directory syscall fixture used pinned directories, an occupied destination,
then a vacant destination and a reverse move. macOS `renameatx_np(RENAME_EXCL)` and Linux
`renameat2(RENAME_NOREPLACE)` preserved the original inode, mode and link count on move and
reverse. Rejection preserved both entries when the destination existed. The case-only APFS
fixture checked the actual directory spelling after the exclusive operation and the same inode
after the reverse. The Linux fixture was case-sensitive. These were primitive probes, separate
from the host admission and recovery tests still needed. No native Windows runtime or
power-loss behavior was exercised.

The durability fixture created and wrote an exclusive temporary image, published its name,
synced the file, containing directory and intent journal before the measured capture boundary,
then appended and synced a settlement. After 20 warm-ups each cell had 1,000 samples.

| Platform and capture path | Image sizes | Capture p95 (ms) | Capture + settlement p95 (ms) |
|---|---|---|---|
| macOS APFS, Node FileHandle.sync control | 1 KiB / 64 KiB / 1 MiB | 12.395 / 12.510 / 12.718 | 16.518 / 16.681 / 16.642 |
| macOS APFS, plain native fsync | 1 KiB / 64 KiB / 1 MiB | 0.168 / 0.298 / 0.278 | 0.195 / 0.320 / 0.306 |
| Linux arm64 overlayfs, plain native fsync sequential control | 1 KiB / 64 KiB / 1 MiB | 6.868 / 8.794 / 8.405 | 9.185 / 11.779 / 10.745 |
| Linux arm64 overlayfs, concurrent plain native fsync | 1 KiB / 64 KiB / 1 MiB | 2.663 / 4.045 / 4.287 | 4.051 / 5.255 / 5.875 |

A separate macOS 200-sample control on an already-open file measured p95 0.025 / 0.130 ms
for `write + fsync` at 1 KiB / 1 MiB, and 3.900 / 4.060 ms for `write + F_FULLFSYNC`.
[libuv 1.52.1's Apple fsync path](https://github.com/libuv/libuv/blob/v1.52.1/src/unix/fs.c)
tries `F_FULLFSYNC` first, which explains why the Node control measures a different barrier.
Proceed with the ADR's plain process-crash barrier and join all capture flushes before
workspace publication. Keep the 5 ms p95 target for integrated capture and report settlement
separately. The probe does not measure journal validation, owner claims or end-to-end CLI cost.

## U6 implementation and review evidence

**2026-12-01.** The initial implementation landed at `1a8d5bf8`. The first independent
round covered native filesystem operations, journal recovery and CLI surfaces. Commit
`9511016c` corrected equal-content writes, checked directory creation, capacity admission,
interrupted image recovery, mutation write marks, and the three-step confirmation flow.
Three new reviewers then checked committed source and ran isolated fixtures on macOS. They
confirmed the stale confirmation arm, reverse move alias chains, interrupted mkdir ownership,
and the false pre-state that could remove a manually edited file. The second correction wave
binds confirmation to its current report, persists each checked directory creation, and
requires exact pre-state identities or recorded inverse witnesses. The private index is
cached after the checked open and advanced once per durable append.

The macOS/APFS terminal fixture used a local scripted provider and recorded an actual write,
review, guarded confirmation and restored file at 80×24 in standalone chat and Home chat,
in both alternate and inline rendering. Linux arm64 ran a freshly built GNU addon on the
native kernel under an unprivileged container account. The host fixture verified binary
delete and recreation with equivalent permissions uids and gids, and refused an unsupported
permission profile. The x86_64 Windows target compiled. The actual NTFS and Windows-terminal
checks are tracked as [rows 66–68](../../../runbooks/windows-interrupt-evidence.md#undo-mvp-5-unit-6).

| macOS APFS, integrated operation | p95 |
|---|---:|
| Capture, 1 KiB / 64 KiB / 1 MiB, 1,000 samples each | 1.824 / 1.827 / 2.146 ms |
| Check, 500 entries, cold / warm, 20 samples each | 12.985 / 0.090 ms |
| Confirm, 200 files and 20 MiB, 20 samples | 51.008 ms |

The earlier second-round reference head exceeded the capture budget at 1 KiB in two runs
(5.711 ms and 5.138 ms). The corrected implementation keeps a verified native sync function
for already-open undo descriptors and avoids repeatedly opening the loader. The measurements
above use the production journal and host observation paths. The isolated capture control
failed when the call to save the image and intent was removed, and passed after restoration.
The final still-tree gate and separate security sitting remain open at this checkpoint.

### U6 separate security sitting

Two independent reviewers read `c4ad1083`. The macOS snapshot path now verifies
the held file's privacy before the first byte, and a fixture with an inherited ACL
checks that a refused capture leaves its temporary file empty. Confirmed structural
and reverse publications advance the project write mark before appending their
settlements. A proved before-effect refusal leaves the mark alone. The first
structural publication in a multipart operation reports its mark once.

Retention runs with capture enabled or disabled. For an eligible directory too
large to validate in one bounded pass, the sweep moves checked regular files into
a checked private directory under the same session. It persists that directory's
identity and leaves the copies in place until all remaining names have been checked.
Unexpected contents block retirement without deleting the copies. After retirement,
it removes the copies in bounded passes and releases the store charge before
removing the last ownership evidence. A 650-image fixture exercises continuation.
The released chat's in-memory Undo actor and ownership now pass to a same-session
model reseat; a clear starts a new actor and points back to the prior session.

The acceptance correction passes the undo actor directly across a same-session model
change even when the agent disables conversation memory. A change to the effective
undo settings builds a new actor. Retention scans bounded batches, releases its
root claim before yielding, and rechecks the session owner when it takes the claim
again to remove a candidate. A session resumed in that gap keeps its images.

The macOS/APFS acceptance fixture verified 50 byte-identical restores (per-file
checked apply p95 45.096 ms) and a 2,000-directory pass that yielded to the terminal
turn and stopped after 256 slots in 48.083 ms. In the same single-worker run,
capture was 1.842 / 1.773 / 2.145 ms p95 at 1 KiB / 64 KiB / 1 MiB, Check was
12.573 / 0.076 ms p95 cold / warm, and Confirm was 48.911 ms p95 at 200 files
and 20 MiB. The two test files passed all 26 tests with timing fixtures enabled.

### U6 verification checkpoint

The focused D64 recheck confirmed private ACL validation before image writes,
grant marks before settlement, and protected handoff on a model reseat. It
also found an unrecorded interval while allocating the retention staging
directory. Commit `07262bd6` publishes the sweep intent before allocation and
recovers either side of the empty directory creation. It also shows an
exhausted index when no covered turns remain. The narrower publication-to-mark
interval is still open if the CLI process stops after the native filesystem
effect and before its outcome reaches JavaScript. A proposed permissions
decision is with the maintainer. The unit stays in local acceptance.

The OS terminal fixture completed Check, Confirm, guarded approval and a
byte-identical restore at 80×24 and 100×30, in colour and monochrome, on both
standalone and Home in alternate and inline rendering. Standalone and Home
resume both reopened the retained undo history and restored the recorded file.
The packaged CLI at `356ffe80` also kept the same session id and restored the
recorded file after an actual `/models` change in each terminal host.
The standalone fixture closed immediately after the revert and reopened.
Across four scripted provider invocations the next-request notice appeared
once. The planted pre-image marker was present in the private image and
absent from the provider body, the SQLite history, the agent snapshot and
the actual workflow export. The notice itself was also absent from the
history and export. The request-context regression covers a sent notice
with a zero-token stable region. An agent that disables memory retains
local undo history while following ADR-0149's request contract.

The workspace lint, typechecks and test matrix passed on the isolated committed
`07262bd6` tree (30,120 CLI tests, 23 skipped). The isolated controls
`workspace-admission`, `resume-grants` and `undo-capture` passed their
fixed/mutated/restored assertions on that same tree. The fresh unprivileged
GNU Linux ARM64 addon run at `be5307c5` reported 164 passes and eight skips in
the structural, journal and session-host files. The latest macOS native test
run reported 84 passes and five ignored. Windows was cross-checked at compile
time. The full gate on the final accepted tree and real Windows runtime
remain open.

With the parallel workspace suites stopped, the packaged CLI at `356ffe80`
ran 20 measured pairs per cell after four warm-up pairs. On and off used the
same binary, a scripted provider and 80×24 PTYs. A cold run used fresh operator
state, and a warm run reused it. Undo added 4.954 / 7.661 ms paired p95 in
standalone cold / warm and 6.812 / 3.984 ms in Home cold / warm. The startup runs
alongside the workspace suite showed substantially higher timing variance.

### U6 permission-publication review and evidence

**2026-12-01.** The maintainer accepted [ADR-0160](../../../decisions/0160-native-file-publication-suspends-remembered-commands.md)
after three supplied reviews. `b4508148` records the decision. `b1601baa` and `89465df8` wire the guard through the approved host dispatch and the Undo operation.

| Review | Verified corrections |
|---|---|
| First independent round | `3f6a5f3a` reads under the checked claim and preserves retirement ordering. Proved no-effect refusals retire without ageing a grant. An unverifiable native result preserves recovery evidence. |
| Second independent round | `8f918b49` verifies effective macOS directory custody, samples the current key at admission, distinguishes pending and unavailable card reasons, and admits Undo at the first actual publication. `84875f92` verifies covered and uncovered registry dispatch and saved-result delivery. |
| Separate security sitting and recheck | `7f41aaff` preserves inherited deny-only ACLs, keeps native loading off Home startup and listing, and writes a global mark when changed retirement cannot verify key continuity. The main Undo result is recorded separately from a kept-directory reason. The regression reopens the journal and verifies the user's file. `3d8a79dc` rechecks the key when the advisory Remember path recovers a stopped owner. |

The process fixtures stop a real uncovered move and a real reverse move before permission acquisition, after acquisition, after native publication and after the combined mark is published. Real staged restoration also stops after publication. Recreation uses the same guard when the host can verify the creation profile. The macOS fixture explicitly verifies refusal when that profile cannot be proved. Two live processes verify that retirement preserves their independent records. An installation-key change between the advisory read and the recovery claim leaves the record in place for the matching reader.

On `7f41aaff`, 358 focused macOS tests passed with two timing cases left to their opt-in harness. The same source on Debian GNU/Linux ARM64 passed 224 focused cases with four platform or timing skips. The two core suites passed 251 cases. A separate exact `3d8a79dc` macOS run passed the 56 permanent publication and Home-card cases. On `7f41aaff`, all four isolated controls failed the named assertions with the guard removed and passed after restoration. The controls cover structural admission, retirement without the write mark, reverse move admission, and staged restore admission. The Windows x86-64 native cross-check built the updated source.

On the macOS APFS host, a keychain fixture, 20 warm-up iterations and 100 measured iterations exercised admission and no-effect retirement. The process used the checked synchronous native barrier. After the verification gates ended, exact `3fb44639` measured a combined p95 of 1.893 ms with no other records, 1.724 ms with one other record, and 2.531 ms when admitting record 256. Lookup p95 at 0, 1 and 256 records was 0.316, 0.580 and 1.313 ms. The guard meets the 15 ms target. Earlier fallback measurements with the platform's stronger Node sync exceeded it. Structural moves of 1 KiB, 64 KiB and 1 MiB took 4.291, 3.628 and 4.088 ms p95. Preview and confirmed Undo together took 55.634, 55.585 and 55.197 ms p95 on those file sizes.

The first full gate at `3d8a79dc` passed workspace tests, compiled smoke checks and package coverage. The core registry test was regrouped to preserve the declared 131-case inventory. The macOS usage cohort now carries the verified native asset into its isolated checkout. Two temporary-file controls were rerun individually after baseline failures and then passed in the full matrix. `3fb44639` pins the added cache-share regression from `d00a12d9` after the permanent cohort collected 584 successful cases and 71 joined native children.

The exact macOS build passed 84 native tests with five ignored. The compiled CLI passed eight PTY write, review and Undo cases at 80×24 and 100×30 across standalone and Home chat, in alternate and inline rendering. At 64×20, both standalone renderers showed the popup-size notice without changing the file. Both Home renderers showed the Home-size notice before accepting input. The unit plan now follows the canonical popup floor in both renderers. A compiled CLI copy with the filesystem metadata assets absent still listed a real fixture grant through `permissions list --json`.

### U6 local acceptance

**2026-12-01.** Unit 6 passed the local acceptance set across two still checkouts of the same application source. At `4861dc43`, workspace lint, type checks, tests, build, formatting, bundle closure and compiled smoke checks passed. The CLI suite passed 30,158 tests with 23 skips under the normal environment, and 30,157 with 24 skips under CI settings. All 120 filesystem and 139 secrets controls and the wire controls passed. Enforced package coverage passed with 12,051 tests and 13 skips.

The original acceptance-tool run used the preceding permanent-cohort pin. The superseded usage lane stopped as the final run took over. The pin and its explanation are the sole changes from `4861dc43` to `3fb44639`. The final checkout passed all 1,194 acceptance-tool tests, all 23 usage controls and the 584-case permanent cohort with 71 joined native children. Debian GNU/Linux ARM64 passed 224 focused tests with four skips on `3d8a79dc`. Real NTFS and Windows terminal evidence remains in [rows 66–68](../../../runbooks/windows-interrupt-evidence.md#undo-mvp-5-unit-6). The multi-platform package and source-map checks run in CI.

Unit 8 is next in the approved sequence. Its platform evidence and the decision about reusing approvals after unattended confined writes remain prerequisites for accepting ADR-0156.

## U8 preliminary confinement evidence

**2026-12-01.** Phase 0 ran disposable fixtures only. On macOS 27.0.1 arm64
(26A434), the candidate Seatbelt profile allowed an in-workspace write and
refused an outside write, a private fixture read and a connection to the
host test listener. A profile with explicit write denials also protected
the fixture's existing `.git`, `.relavium` and `AGENTS.md` in three trials
with working unconfined controls. The added warm `true` startup p95 ranged
from 10.531 to 12.937 ms in those three 30-pair trials.

Bubblewrap 0.12.0 passed the equivalent fixture on an isolated Debian 13
arm64 guest and an Alpine 3.23 x86-64 userspace on the development Mac.
The paired warm p95 observations with the protected-path mounts were
9.427 ms and 11.185 ms respectively. The default unprivileged container
refused namespace creation. Running two of the same candidate Seatbelt
wrappers in succession on this macOS build succeeded. Their nested fixture
still refused the outside write and the test-listener connection. The nested
check therefore needs to consider the observed sandbox behavior on each OS build.

These are preliminary observations with a small fixture and a partial
environment matrix. G1–G6 remain open, and ADR-0156 remains Proposed.
GitHub [retired the hosted macOS 14 runner](https://github.com/actions/runner-images/issues/13518)
on 2026-11-02. On 2026-12-01 the maintainer set macOS 15 as the minimum for
confinement and kept the current Session, Remember and verify-kind lifetimes
after unattended confined workspace changes. The mode picker will disclose
the risk before selection. The [Unit 8 rulings and matrix](unit-8-os-confinement.md#maintainer-rulings)
record the choices and the remaining gate.

### U8 local compatibility checks

**2026-12-01.** The design review checked the already shipped Unit 2 seams.
The registry holds a prepared command and can return a saved result without
dispatch. The proposed confinement decision now follows that single prepared
attempt. The separate typed Git launcher retains its checked executable,
read-only environment and shared read budget.

On macOS 27.0.1 arm64 (26A434), a disposable workspace, scratch directory
and fake home exercised Node v22.23.1 and the system Git. Under the preliminary
Seatbelt profile, V01–V03 matched the unconfined output after stripping Node’s
elapsed-time rows. Exit codes 0, 1, 2, 126, 127 and 137, stdout and stderr, and
SIGTERM delivery matched their direct controls. Two sets of 200 interleaved
warm pairs after 20 warm-up pairs measured p95 added startup of 4.742 ms for
`true` and 6.018 ms for `node -e 0` on that preliminary profile.

The first V19 and V20 checks failed because the fixture profile denied a
write-open of `/dev/null`. This reproduced with both the system launcher and
the selected developer-tool Git. With only the literal `/dev/null` write
allowance added, the system launcher matched the direct controls for status
and log. This confirms the need for the candidate exception already listed
in the unit plan. These are local checks of the mechanism. The complete
verify corpus, product-path lifecycle, containment and repeated hosted
matrix still need verification for ADR-0156.

A sizing check used the existing popup wrapper and geometry at 80×24,
with the plain warning marker and two other rows reserved for inline
rendering. The draft active, unavailable with an acting reviewer, and
Home unknown-state views used 16, 20 and 15 rows respectively in both
placements. This sizes the proposed copy. The mounted `/mode` views and
startup-default confirmation remain Phase 1 acceptance cases.

### U8 hosted preflight

**2026-12-01.** The maintainer moved full platform qualification and its
repeated runs after integration. The short advisory run precedes the
implementation decision. Its two hosted legs are macOS 15 ARM64 and Ubuntu
24.04 ARM64. See [ADR-0156 §9](../../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md#9-hosted-preflight-and-final-platform-evidence).

The same preliminary script passed locally on macOS 27.0.1 ARM64 (Node
22.23.1) and on Ubuntu 24.04 ARM64 userspace with OrbStack's 7.2.12 kernel
(Node 18.19.1). Exit and stream fidelity, both allowed writes, both denied
writes and the loopback denial passed with their controls. A macOS 15
expectation on the macOS 27 host returned the expected nonzero
`unexpected-runner` result. The OrbStack kernel did not expose Ubuntu's
AppArmor user-namespace setting. The hosted run provides evidence for
the target operating systems and their runner policy.

The [hosted preflight](https://github.com/HodeTech/Relavium/actions/runs/46636143265)
completed on `3246c307dcb2aef07e71d25cfb6275ecb4083bc9`, attempt 1.
Both jobs uploaded the report. The workflow conclusion is failure
because the Ubuntu leg reported unavailable.

| Runner | Result | Evidence |
|---|---|---|
| `macos-15` ARM64 | Passed all six preflight checks | macOS 15.8.2 (24H232), Darwin 24.6.0, Node 24.22.3. [Job](https://github.com/HodeTech/Relavium/actions/runs/46636143265/job/142603028002) |
| `ubuntu-24.04-arm` | Unavailable, `userns-denied`. The wrapper exited 1 before the fixture ran | Ubuntu 24.04.5, Azure kernel 7.0.0-1020, Node 24.22.3, bubblewrap 0.9.0. Both `apparmor_restrict_unprivileged_userns` and `unprivileged_userns_clone` reported 1. [Job](https://github.com/HodeTech/Relavium/actions/runs/46636143265/job/142603027460) |

The runner settings were those supplied by GitHub. The restricted Ubuntu
leg shows the environment for the required unavailable fallback. The local
OrbStack pass demonstrates preliminary Linux mechanism viability on a
different kernel. It supplies no passing evidence for this Ubuntu runner.
Final qualification still needs a supported Linux runner where the
mechanism can start, the platform matrix and the denial-path evidence.

The maintainer requested a Linux-only follow-up. The [second hosted run](https://github.com/HodeTech/Relavium/actions/runs/46636714437)
finished on `f703e692dfa7bfbb7a35314913d9a0aecce238b9`. The preflight
script is identical to the first run. Both jobs uploaded their report.

| Runner | Result | Evidence |
|---|---|---|
| `ubuntu-22.04` x64 | Passed all six preflight checks | Ubuntu 22.04.5, Azure kernel 6.8.0-1073, Node 24.22.3, bubblewrap 0.6.1. The AppArmor namespace restriction reported 0 and unprivileged namespaces reported 1. [Job](https://github.com/HodeTech/Relavium/actions/runs/46636714437/job/142605018389) |
| `ubuntu-24.04` x64 | Unavailable, `userns-denied`, matching the ARM64 result | Ubuntu 24.04.5, AWS kernel 7.0.0-1018, Node 24.22.3, bubblewrap 0.9.0. Both namespace settings reported 1 and the wrapper exited 1 before the fixture ran. [Job](https://github.com/HodeTech/Relavium/actions/runs/46636714437/job/142605019029) |

The comparison supports the Linux implementation direction on runners
where the wrapper starts, under the final qualification gate. Both
Ubuntu 24.04 observations supply evidence of the unavailable environment.
Unit 8 still needs to verify the CLI fallback on that environment and run
the complete acceptance matrix on the integrated source.

### U8 candidate implementation

**2026-12-01.** The maintainer accepted ADR-0156 for implementation.
The candidate carries the release or require decision through one prepared
command dispatch. The session host supplies the Node provider and typed
Git launcher. Existing valid user approvals keep their effect. A failure
to apply required confinement refuses the call before an unconfined
spawn. Auto risk rows are visible before selection and when confirming a
startup default. The platform qualification list remains empty while
integrated evidence is collected.

The focused macOS run passed 130 policy, provider and popup tests. The
opt-in test exercised the real Seatbelt candidate in an isolated fixture
on the development Mac. The same provider's self-test and a trivial
confined command passed on an isolated OrbStack Linux guest with
bubblewrap 0.9.0. These runs cover the implementation path and remain
preliminary platform evidence.

### U8 first independent review

Three independent reviewers read the candidate at `5d68d0fe`. The host now uses a separate
wrapper status channel and reports an uncertain outcome conservatively when it cannot verify
what ran. The journal discards the claim only for a provably unstarted attempt. An unavailable
backend stays unavailable for the process after a start failure. Cancellation abandons the
caller's detection wait, and session close joins the underlying work. Scratch ownership and mode
are checked before use and cleanup. Cleanup errors cannot skip durable session joins.

The candidate carries configured instruction paths and checked instruction sources into the
wrapper. A bounded inventory that cannot be verified refuses the launch. Protection for as-yet
undiscovered nested paths and the full filesystem boundary still require qualification. The
production qualification list remains empty. The reactive card discloses the first exit status,
the possibility of workspace changes, and that Allow runs the command again outside confinement.
The Home's `/mode`, startup confirmation, `/permissions` and `/doctor` use one cached state.

The real Seatbelt candidate blocked writes to the two selected instruction files and wrote to
scratch on the development Mac. The same two paths stayed intact and the wrapper returned its
verified completion status on an isolated Ubuntu 24.04 ARM64 OrbStack guest with bubblewrap 0.9.0.
The guest uses a different kernel and namespace policy from the hosted Ubuntu 24.04 runners.
The workspace retains its ordinary approval flow on platforms pending qualification.

Forty alternating `/usr/bin/true` pairs with the wrapper protocol enabled added 10.84 ms median
and 11.72 ms p95 on the development Mac, and 2.81 ms median and 4.43 ms p95 in the OrbStack guest.
The timings include wrapper preparation and verified child close. The isolated fixture uses an
empty workspace and synthetic home. These samples supplement the hosted G3 measurements.

The general CI run on the hosted preflight head failed at `existing-replace-exact-bytes`
in the native metadata lifecycle job across multiple platforms. Its fixture still required a
Boolean result after Unit 6 changed publication to return an optional file identity. Commit
`1d22a4ad` checks the receipt against the published file wherever available and retains the
byte, policy and cleanup assertions. All twelve lifecycle cases passed on the development Mac.
The hosted rerun verifies the other platforms.

### U8 second independent review

Three new reviewers assessed `f703e692..8a1e0bf2` across the operating-system provider,
the prepared command and approval path, and the terminal surfaces. The [integrated smoke
run](https://github.com/HodeTech/Relavium/actions/runs/46644188639) passed all six jobs at
`8a1e0bf2` and retained six reports. All three macOS runners and Ubuntu 22.04 x64 observed
the active test candidate. Ubuntu 24.04 x64 and ARM64 observed `userns-denied`, as expected.

The follow-up pins one policy across a typed Git inspection and checks live admission
again before an authorized rerun. A proved pre-spawn interruption discards the prepared
effect claim. An unknown outcome remains unresolved. The process owner now joins the
self-test under a cumulative deadline and checks the runtime wrapper receipt. Deep doctor
can recheck a previously failed probe. Scratch identity and owner metadata are kept out
of the child-writable directory. A workspace-specific refusal affects that session.
The permissions popup displays the policy and can await the first observation. The Auto
picker covers the changed-code risk while the host state is pending.

The smoke results establish basic integration. Qualification remains closed. The Linux
candidate does not establish exclusion of host service endpoints or the write boundary for
existing protected objects throughout a writable workspace. The macOS candidate blocks the
selected nested instruction names and configured suffixes in a local fixture. The complete
filesystem boundary and platform evidence remain due.
G1 needs complete boundary evidence, G2 needs the verification toolchain matrix, G3 needs
representative measurements across the supported environments, G4 needs the lifecycle
matrix, G5 needs negative and induced failure timings, and G6 needs three equivalent
runs on the pinned implementation. Early timing samples and the smoke results do not
qualify either backend.

The [general CI run](https://github.com/HodeTech/Relavium/actions/runs/46644188745) passed
both native macOS and both native Windows producer jobs. The Linux producers advanced to
the production-host bundle step and failed there because a filesystem helper transitively
imported database error projection. Commit `47deab82` removes that import from the fixture's
production closure. The same source bundle now builds locally and the eight force-write
tests pass. The native Linux execution and downstream checks need hosted confirmation.

### U8 security sitting

The independent D64 sitting inspected `ba80216b`. The [integrated smoke run](https://github.com/HodeTech/Relavium/actions/runs/46647110565)
passed all six jobs on that source. Local lint, type checking, the workspace test gate and the
build passed. The CLI suite reported 30,174 passing tests and 24 skips. The native Linux
producers passed their execution and bundle checks in the [general CI run](https://github.com/HodeTech/Relavium/actions/runs/46647110569).
That result covers the Linux producer jobs. Downstream CI depends on the remaining jobs.

The sitting confirmed the closed production gate and the attempt-bound approval and journal
path. A follow-up verifies that the provider is still active immediately before native entry
and refuses the unstarted call if availability changed during the earlier identity recheck.
The focused process, typed Git and real Seatbelt suite passed 64 cases. The independent
review keeps platform activation blocked pending the complete acceptance evidence for each
environment, including the actual Linux distribution and policy where they affect eligibility.

### U8 Linux filesystem view prototype

The maintainer accepted [ADR-0161](../../../decisions/0161-linux-confinement-requires-a-verified-filesystem-view.md)
on 2026-12-01 and asked to measure the prototype before full implementation. The
[fixture](../../../../tools/confinement-spike/linux-workspace.mjs) starts with an isolated
temporary workspace, mounts the required Node executable and runtime files read-only, and
leaves the host root outside the view. It checks normal Node execution, scratch output,
an unpublished result, atomic creation, and preservation of a competing creation.

On the unprivileged Ubuntu 24.04 ARM64 OrbStack guest with bubblewrap 0.9.0 and Btrfs,
40 alternating warm launches added 3.02 ms median and 15.57 ms p95. Creating a private
copy of 5,000 small files with the Node copy API measured 542.81 ms median and 561.45 ms
p95 across 20 snapshots. The same synthetic tree copied with the distribution's reflink-enabled
`cp` measured 43.85 ms median and 59.71 ms p95. These observations rule out a per-command
copy at the 30 ms warm target on this fixture.

The existing native metadata adapter refused the Btrfs replacement as specified by its
filesystem policy. The exact [native Linux artifact](https://github.com/HodeTech/Relavium/actions/runs/46647110569/artifacts/15487084343)
from `ba80216b` passed checked replacement and preserved a concurrent edit in an isolated
OverlayFS fixture on the guest. The prototype covers two individually checked publications.
Multi-file publication, interruption and integration with the CLI journal remain open.

The unprivileged Debian 13 ARM64 OrbStack guest with bubblewrap 0.12.0 ran a separate
copy-on-write check with a private 5,000-file input tree. A synthetic command read the input,
wrote to the upper directory and left the original untouched. Forty paired `true` launches
added 1.01 ms median and 1.57 ms p95 with the overlay and wrapper status checked. This
measures launches against an already prepared lower tree. It supplies no evidence for
preparing a fresh lower tree or safely applying a general diff. The stock Ubuntu 22.04 and
24.04 preflight wrapper versions lack the [overlay options introduced upstream in 0.11.0](https://github.com/containers/bubblewrap/blob/main/NEWS.md#bubblewrap-0110).
The product's minimum wrapper capability and platform qualification remain open.

The [Ubuntu 22.04 hosted prototype](https://github.com/HodeTech/Relavium/actions/runs/46649270455/job/142648747710)
passed on `60f9f553` with bubblewrap 0.6.1 and Node 24.22.3. Warm start overhead across 40
pairs measured 5.93 ms median and 6.30 ms p95. Twenty fresh copies of 5,000 small files on
the runner's filesystem measured 1,473.34 ms median and 1,667.63 ms p95. The report
retained the normal operation, scratch, and no-clobber assertions.

### U8 local macOS compatibility sample

The current Seatbelt profile was compared with direct runs on the development Mac in
private fixture workspaces. The two Node test cases, the Node version and direct file
write, Go test and vet, a Make C build, and Git status and log returned identical normalized
results and project file sets. This covers V01–V03, V14–V15 and V18–V20 through the production
wrapper. The remaining verification rows and hosted runs remain due.

The workspace lint, type check and test gate passed at `60f9f553`, and the build passed.
The CLI reported 30,175 passing tests and 24 skips. The [advisory run](https://github.com/HodeTech/Relavium/actions/runs/46649270455)
passed all six legs. The [general CI run](https://github.com/HodeTech/Relavium/actions/runs/46649270842)
continued independently. A local V16 Cargo fixture also returned success with matching
stdout and project files. Confined stderr included Xcode SDK warnings, so V16 does not
count toward G2.

### U8 Linux copy-on-write candidate

[ADR-0162](../../../decisions/0162-linux-auto-confinement-requires-copy-on-write.md)
was accepted at `54d133fd`. The new Linux candidate takes a checked snapshot of regular
workspace inputs, passes pinned runtime file descriptors to bubblewrap, and uses a
separate copy-on-write output layer for each command. The process owner and the wrapper
completion record must agree before the host reads output. Eligible changes go through
the existing checked filesystem adapter. Ubuntu runner images with the previously tested
stock packages are expected to report `overlay-unavailable` in the candidate probe.

On local Debian 13 ARM64, with bubblewrap 0.12.0 and Node 24.22.3, the CLI exercised the
real wrapper and native adapter in a private OverlayFS fixture. It published both a
new UTF-8 file and a replacement. In a second command, an operator edit introduced
during checked write preparation survived and the CLI reported an unresolved
publication. The adapter was the verified GNU ARM64 artifact from
[native CI](https://github.com/HodeTech/Relavium/actions/runs/46647110569/artifacts/15487084343).
A separate 20-sample run on the local 5,000-file Btrfs fixture measured 7.91 ms median
and 9.80 ms p95 for warm input revalidation and 1,370.99 ms for one fresh capture.
These samples exclude full command execution and publication.

The candidate covers Node and system Git runtime files, ordinary UTF-8 file writes
and eligible new directories. Existing upper directories, deletions, symbolic links,
special files and binary output are rejected. Additional toolchains, full input and
output semantics, the platform acceptance matrix and the independent reviews remain
open. The production qualification record is empty.

The first integrated local gate at `3b2a02a8` passed lint, type checks, all workspace
tests and build. The CLI ran 30,177 passing tests and 29 skips. A preliminary 50-pair
Debian ARM64 comparison of complete confined and explicitly released no-op Node
commands on a 5,001-file tree showed 33.30 ms added p95 after warming and 2,503.88 ms
for the first confined invocation. The fixture includes host preparation and
completion. The G3 measurement protocol and final platform qualification remain open.

### U8 first copy-on-write review

Three independent reviews checked lifecycle, filesystem publication, command approval
and user-visible fallback. The corrections exclude credential and private state
paths from the private input, verify mount identity during capture, bind dependent
outputs to the native directory receipt, refuse unsupported output permissions,
and prohibit typed Git reads from publishing. Bubblewrap's command is namespace PID
1 before host publication can begin. Unsupported toolchains use the existing
approval card without stopping future supported commands. Confined command output
uses the checked writer without adding Undo coverage.

The Debian fixture again passed native create, replacement and preservation of a
concurrent operator edit. It also published an eligible private directory and its
new file using the checked directory receipt. Ordinary writes under existing
directories still need verified OverlayFS metadata. The proposed
[ADR-0163](../../../decisions/0163-linux-confinement-inspects-overlay-metadata-through-the-native-adapter.md)
records a narrow read-only extension to the existing adapter.

The Seatbelt sample added V04–V13. Corepack reads the installed manager
cache and stays offline. Yarn uses private scratch for its mutable paths. The
fixtures returned matching normalized output and file sets. Together with the
eight earlier cases, this is local evidence for 18 of 20 verification rows.
V16 and V17 also matched when the fixture selected the installed Rust toolchain,
put the real Xcode toolchain binaries on PATH and supplied its SDK root. The
default Cargo warning and outstanding hosted legs keep G2 open.

The corrected local workspace gate passed lint, type checks and tests. The CLI
ran 30,178 passing tests and 32 skips. A focused macOS run with real Seatbelt
also passed 35 cases, with eight Linux-only cases skipped.

The predecessor [CI run](https://github.com/HodeTech/Relavium/actions/runs/46649270842)
found a repository tooling lint error, a stale installed chat request fixture, a
stale repository-mode test count and a raw phase-manifest budget failure on each
filesystem shard. The corrections keep the evidence bounds and split the same
filesystem cohort over three shards. With the updated offline chat fixture, the
exact downloaded tarball passed 177 bootstrap checks and all ten installed smoke
cases locally on macOS ARM64 with Node 24.22.3. The hosted recheck remains due.

### U8 second copy-on-write review

The fresh independent review confirmed the normal approval path for unsupported
executables and the journal treatment when a command's output cannot be
confirmed. The card now names the unsupported toolchain. An incomplete wrapper
receipt stops the session's confinement while preserving the unknown command
outcome. Typed Git refuses an unsupported confined route before launch. The
wrapper's file identity is checked across detection and before launch. Linux
checks the installed metadata adapter before it reports the candidate active.

Linux output preflight now checks every proposed file and replacement preimage
before the first host write. Files whose parent already exists retain the
original native preparation during new-file publication. A separate review
found that the existing native mkdir receipt cannot yet prove the identity of
the newly created directory at the instant its name becomes visible. The
candidate now refuses directory output before publication. The earlier
successful directory fixture is evidence of the ordinary outcome only.

Credential exclusions combine the file-tool floor with confinement's
operator-home policy. Capture checks mount identity. Eight-file batches retain
descriptor checks while reducing the median fresh 5,000-file capture from
1,885.39 ms to 383.75 ms in a three-pair Debian ARM64 sample. Warm revalidation
in that sample stayed within 10.62 ms p95. The measurement does not include
the CLI command or output publication. Linux preparation and publication now
receive the attempt budget and signal.

An integration sample under concurrent host test load used 100 alternating
CLI Node pairs on the same 5,001-file Debian fixture. It measured 41.46 ms
added warm p95. The first scoped invocation took 1,086.49 ms. Twelve
invocations after an input edit measured 1,072.01 ms median and 1,299.40 ms
p95. Release measurements and the G3 qualification decision remain separate.

Linux overlay metadata, complete supported toolchain coverage and production
qualification remain open. The second corrected local gate passed lint, type checks,
workspace tests and build. The CLI ran 30,179 passing tests and 34 skips.
The [first hosted recheck](https://github.com/HodeTech/Relavium/actions/runs/46660770949)
also caught two guards that still expected two filesystem shards. The local
gate and the workflow assertion now both require the same three shards.

### U8 ADR-0163 acceptance and first implementation review

The maintainer supplied three document reviews and approved implementation after
the corrections. [ADR-0163](../../../decisions/0163-linux-confinement-inspects-overlay-metadata-through-the-native-adapter.md)
records the read-only exception to ADR-0125 and ADR-0156. The permission reference
now describes both snapshot formats, the closed approval reasons and the current
D100 boundary. At the pending-record limit the checked store can convert one
confirmed dead owner's record into a mark and admit the new record in one flush.

Three independent reviews covered permissions, the CLI surfaces, and the native
and artifact boundary. The first corrections make Home and chat use the same
Linux publication prerequisites, classify unreadable output as unavailable, and
obtain checked preparations for the full bounded file plan before any write.
The ordinary writer still verifies each effect against its current preimage.

The local workspace gate for the initial implementation passed, including 30,180
CLI tests and 36 skips. The independent Linux ARM64 GNU build used locked Rust
1.98.0 and Node 22.0.0. The native fixture accepted ordinary read descriptors and
refused a generic attributed file. The source-bound Debian contributor build
also passed the Node protocol probe. A real bubblewrap 0.12.0 run on Debian 13
ARM64 completed its ordinary command, then the adapter refused the root because
the kernel had attached overlay metadata during the mount. Production remains
unqualified. The observed result supplies neither nested publication nor a
verified merged workspace.

### U8 ADR-0163 second review and security sitting

Fresh independent reviews covered authority and permissions, the CLI surfaces,
and the publication lifecycle. The publisher now revalidates the complete
baseline after the bounded prepare phase, and a single attempt budget covers
wrapper preparation, execution and publication. The reference owns the closed
reasons and describes unconfirmed publication separately. Unqualified Linux
startup does not reserve a wrapper child. The focused macOS run passed 110 tests
with 16 platform-specific skips before the startup change.

A separate D64 static sitting on `a5f845ff` found no blocker for the fail-closed
increment. It reviewed held descriptor custody, the all-prepared publication
barrier, cleanup, the deadline, D100 and the unchanged dependency and core
boundaries. It did not qualify Linux. Previous Linux performance samples predate
strict overlay inspection and are historical.

The independent observation prototype mounted the same private overlay
read-only after verified command completion. It read the root output, the
nested new file and the untouched sibling in one 16.43 ms observation. The
production guard kept the exact unavailable reason. The maintainer accepted
[ADR-0164](../../../decisions/0164-linux-publication-requires-a-verified-merged-view.md)
to implement and measure this independent view.

### U8 ADR-0164 independent Linux observation

The candidate runs a fixed observer after verified command completion. The
observer checks the read-only overlay mount and returns a bounded digest of the
visible workspace. The host compares it with the checked lower tree and the
complete prospective file plan before admitting any effect. New directories and
other unsupported shapes fail the plan. Checked file preparations and final
host preimage checks remain in force.

The native extension passed its named ordinary-file and generic-attribute
fixture on Linux ARM64. A rebuilt source-bound addon passed the Node probe.
On Debian 13 ARM64 with bubblewrap 0.12.0, the actual probe independently
verified a new root file, a new file under an existing directory and its
unchanged sibling. The workspace writer then refused Btrfs, and the candidate
returned the specific `workspace-protection` reason. This verifies the actual
observer and filesystem fallback. It does not qualify workspace publication on
this system.

The preceding ADR-0163 head also passed 162 selected tests in an isolated Linux
container, including both Home suites that previously failed on the hosted
workspace job. The final macOS workspace run for the ADR-0163 corrections passed
30,182 CLI tests with 40 skips. Hosted verification remains tracked separately.

The first independent reviews tightened layer and runtime custody, bound the
mount table read, added a destination-parent write-access check, rejected
same-byte copy-up and gave writer readiness its own diagnostic. The observer
uses an empty-plan proof only after checking the same read-only mount profile,
the bound upper's emptiness and the lower and merged root inventories. Changed
output still receives a full manifest comparison.

Forty alternating no-output Node pairs on the 5,000-file Debian ARM64 fixture
measured 89.07 ms added warm p95 with full observation and 39.45 ms with the
empty-plan proof. The corresponding first-use samples were 744.89 ms and
583.79 ms. These use a readiness-only writer fixture that has no publication
authority. They measure the integrated process and observation path, while
formal G3 uses the documented executable, repetitions and supported profile.
The actual Btrfs fallback now reports `workspace-write-unverified`.
A separate Linux overlay-filesystem fixture used the source-bound addon and
real checked writer to admit and publish a two-file create/replace plan. This
proves the publisher's owned preparations on that fixture, separately from the
Debian mount observer. It does not establish a complete supported combination.

The second independent review identified receipt and mount-profile refinements.
The companion layer mounts now use the retained descriptors. The observer
checks the identity and version of each raw output again in its read-only
namespace. Workspace checks require canonical options and no nested mounts
under the observer's workspace or layer bindings. Destination access is
checked with the held parent descriptor before the native writer prepares the
plan. The exact writer credential profile and the relationship between the
wrapper's effective overlay sources and the retained layer receipts still
require qualification. The wrapper's public overlay flags take paths, so the
prototype's rechecks do not attest those kernel mount source descriptors.

The digest covers types, modes, ownership and data in the private workspace.
Filesystem timestamps changed by ordinary directory updates are not transferred
to the host. Same-byte file copy-up and an empty result with unexpected root
timestamp changes are refused. The checked writer owns actual filesystem
metadata and preimage validation. Bounded cleanup and end-to-end installed
publication still need a supported platform receipt.

### U8 ADR-0164 scoped acceptance and platform status

The separate D64 security sitting covered code head `a5b37c9c` and found no
blocking finding for the production-disabled candidate. The review checked
verified command exit, read-only observer authority, native attribute bounds,
checked publication and D100. It retained the effective overlay-source,
runtime version, writer credential and cleanup proofs for platform admission.

On the same code head, the complete local workspace gate and build/format
checks passed. The CLI reported 30,183 passing tests and 44 skips. The isolated
Linux ARM64 run passed 131 targeted tests with one opt-in skip. Rebuilding the
local source-bound native component cleared the delivery receipt and all 47
selected native tooling checks passed. The broader acceptance-tool run passed
all 1,194 tests.

The final Linux no-output fixture, with its readiness-only writer and 5,000
files, measured 41.17 ms added warm p95 over 40 pairs in a quiet run and
60.45 ms during the concurrent workspace gate. The quiet first invocation
took 593.98 ms. A local Seatbelt interleaving on macOS ARM64 build 26A434
measured 9.41 ms added warm p95 for `true` and 9.31 ms for Node, each across
200 pairs. These are local measurements. Formal G3 still needs all applicable
legs and its complete measurement record.

The [integrated smoke](https://github.com/HodeTech/Relavium/actions/runs/46677897325)
passed on all six hosted legs at the same code head. The macOS runs exercised
the Seatbelt candidate. The Ubuntu runs confirmed the expected unavailable
result for their packaged wrapper. The [repository CI run](https://github.com/HodeTech/Relavium/actions/runs/46677897486)
was pending at this checkpoint. Unit 8 and both production qualification
records remain open.

### U8 Debian ext4 publication and local process checks

Two fresh Debian 13 ARM64 guests ran the `a5b37c9c` candidate without external
network access. The guests used Linux `6.12.118+deb13-cloud-arm64`, Bubblewrap
`0.12.0`, Node `24.22.3` and the source-bound `aarch64-unknown-linux-gnu`
native writer. The unprivileged candidate ran against ext4 in `/var/tmp`.
Both runs verified an empty plan, updated an existing file, created a file
inside an existing subdirectory, and preserved the unchanged sibling. A mixed
plan with an unsupported directory creation left the host files untouched.
A separate guest run on tmpfs returned `workspace-write-unverified`.

With the checked writer and 5,000 files, each guest ran 40 paired no-output
Node samples. Added warm p95 was 39.11 ms and 38.60 ms. The first invocations
took 646.12 ms and 651.84 ms. The formal G3 measurement uses `true` and the
repetitions and environments in the [acceptance plan](unit-8-os-confinement.md#31-phase-0--the-spike).

On the second guest and on macOS ARM64 build `26A434`, the candidate preserved
six sampled exit codes, capped stdout at 1 MiB, joined the sampled timed-out
and aborted children, and completed 16 concurrent no-output calls. These
process checks cover a subset of G4. Linux compatibility beyond the current
Node and system Git executables, the remaining platform evidence and the
installed CLI checks still gate qualification.

During the repository CI run above, the hosted macOS consumer was cancelled
before reporting steps. A local ARM64 macOS install verified the exact Actions
tarball, all 160 installed files and the installed command's `--help` and
`--version` with Node `24.22.3`. The hosted consumer still needs a receipt.
Two filesystem controls stopped at a declared inventory of 45 tests after
`f4a7b3dc` added the 46th write-marks case. The local correction aligns both
declarations (`60c52aad`). All 46 tests and the 1,194 acceptance-tool tests
passed locally. Hosted CI has yet to exercise the correction.

### U8 macOS compatibility through the process host

The `089667b4` tree ran V01–V20 through `prepareCommand` and `dispatch`
on macOS ARM64 build `26A434` with Node `24.22.3`. All 20 pairs matched
on exit code, normalized stdout and stderr, and the recursive set of newly
created workspace files. Each pair rebuilt its fixture at the same path so
path-derived cache keys could be compared. Normalization folded paths, ANSI
and timing fields, including Jest's optional per-test durations. The offline
setup used the existing package-manager caches, direct Xcode tool binaries,
the installed Rust toolchain with Clippy, and explicit SDK selection.

A separate replay used the stock `/usr/bin/make` and `/usr/bin/git` launchers.
For V18–V20 the exit codes, stdout and files matched, and confined stderr
included Xcode launcher warnings. Record those rows as differences for that
launcher profile. The typed Git host with `/usr/bin/git` still returned the
same status and log output for the test repository. These observations cover
one development host. The hosted profiles and the full G2 result remain open.

On that host, 200 alternating pairs per target measured an added warm p95 of
8.14 ms for `/usr/bin/true` and 8.85 ms for Node. The first confined `true`
dispatch after detection had a 12.34 ms median across ten fresh processes
and 61.02 ms including the initial detection and command setup. Detection
on its own had a 47.66 ms median and 71.69 ms p95 across 20 fresh processes.
These measurements cover host dispatch on the local positive profile.

In the [repository CI recheck](https://github.com/HodeTech/Relavium/actions/runs/46688412896),
all three filesystem shards and the installed CLI consumer gate passed.

### U8 Debian verification commands and hosted macOS launcher comparison

The `b1d2ae7c` application source ran the admitted verification commands in a
fresh, offline Debian 13 ARM64 guest. Linux `6.12.118+deb13-cloud-arm64`, ext4,
Bubblewrap `0.12.0`, Node `24.22.3` and the checked native writer passed V01–V03
through the real process host. Node version, a regular file write and two
unit tests including a scratch write matched the unconfined results. The
distribution's root-owned Git `2.47.3` also matched V19 and V20. All five
matched exit code, stdout after folding timings and stderr. The regular file
write matched the expected contents. A second fresh guest repeated those
results and matched status and log through the typed Git host. `/usr/bin/true`
remained outside the admitted Linux runtime set and succeeded through the
ordinary release path. A separate Node fixture read a fixed string from a
shell subprocess on the ordinary path. The same subprocess was absent from
the confined runtime (`ENOENT`), and the candidate remained active. A verified
Node entry point alone therefore leaves shell-dependent verify scripts outside
the supported workload.

The macOS evidence workflow now collects paired output and recursive created-file
sets for V18–V20 on all three hosted macOS legs. Each half starts with the same
fixture and home paths restored from scratch. In the local run on build `26A434`,
the direct Xcode programs matched for all three rows. The stock launchers added
Xcode warnings in all three confined cases while exit codes, stdout and created
files matched. The raw launcher report retains these differences and completed
rows if a later measurement fails. Typed Git and Clang module-cache checks are
separate parts of platform acceptance.

A separate local Make fixture compiled and executed a C program importing a
Clang module. Both runs produced one compiled module with matching command
output after folding the cache path. Seatbelt redirected the module cache
from the direct run's fixture path into its private session scratch. No module
cache file appeared in the workspace.

On the [hosted comparison at `b1b0736a`](https://github.com/HodeTech/Relavium/actions/runs/46725119666),
both macOS 15 ARM64 (`24H232`) and Intel (`24G830`) with Xcode 16.4 reproduced
the same three diagnostic differences with the stock launchers and three
exact pairs with the direct Xcode programs. The first macOS 26 job was
cancelled before it received a runner. The targeted second attempt passed and
collected the same result on macOS 26 ARM64 (`25G332`) with Xcode 26.6. All
three hosted reports have matching exit codes, stdout and created-file sets.
The stock launchers add warnings in V18–V20, and the direct Xcode programs
match stderr in all three rows. A local replay with an explicit, matching
`DEVELOPER_DIR` still produced the stock-launcher differences. The workflow
passed after the retry and the launcher differences remain open under G2.

### U8 stock macOS profile and Linux shell pilot

The hosted launcher comparison had supplied `SDKROOT` and `CC` to the stock
launchers. The process host's normal environment supplies neither. On local
macOS ARM64 build `26A434`, V18–V20 all matched with the stock executables
and their normal environment. With only `SDKROOT` explicitly declared, all
three pairs reproduced the stderr differences. The direct Xcode pairs also
matched. V18 now builds and executes a C program that includes a standard
header. Two independent reviews found no blocking issue in the new probe.
An independent rerun set the ambient SDK and compiler selectors to invalid
paths and observed the same nine results. The corrected fixture is ready for
the three hosted legs.

In a disposable offline Debian ARM64 guest, npm `10.9.8` invoked through the
checked Node runtime reproduced `spawn sh ENOENT`. A temporary build pinned
the system `dash` and its shared libraries to the two verified shell aliases
used on that guest. The same test and regular Node shell fixture then matched
the direct results. The fixed observer retained its Node-only runtime. One
sample of the npm call took 79.21 ms directly and 238.36 ms with the prototype,
including command dispatch and output checks. These are individual timings.
The package-manager entry point was still Node. The cached pnpm bundle also
exceeds the workspace's existing 8 MiB per-file limit. Direct package-manager
admission and the performance of verified toolchain assets remain open.

### U8 ADR-0165 shell admission and the installed npm pilot

The maintainer accepted [ADR-0165](../../../decisions/0165-linux-verification-uses-checked-toolchain-runtimes.md)
on 2026-12-02. The candidate verifies the two system shell aliases and admits
their runtime files for Node when the admitted `PATH` selects that shell.
The read-only publication observer uses its minimal Node runtime. A refused
toolchain attempt leaves the session available. An aborted wait does not
cancel a verification shared by another call. On Debian ARM64 the review
correction passed npm via Node, the unverified `PATH` case, a refused command
followed by a usable session, and a cancelled call next to a successful call.
The second review retained the command and observer's verified runtimes
before launch, bounded the shell lookup and preserved the filesystem's
path walk. A pre-spawn toolchain refusal now offers the existing one-time
approval for the same command. The host rechecks admission before an approved
release. Focused tests cover approve and deny, a moved working directory,
cancellation during process reservation, the original fatal guard refusal,
and native startup failures with no spawned child.
Escape retains the explicit denial when it aborts the same turn. The registry
discards the journal claim when the host proves the command never started.
An offline Debian rerun exercised the guarded release
alongside shell compatibility, the refused PATH and concurrent cancellation.
It verified that both shell aliases were read-only bindings to the checked
system object. The local workspace gate passed with 30,186 CLI tests and
45 skips.

An independent Debian pilot ran the installed `npm test` launcher with a
2,464-entry private runtime tree. Binding a plain file at the original alias
changed Node's relative module lookup. Reconstructing the verified alias in
the private view preserved that lookup. A fixed startup check confirmed the
read-only mount identity before the installed launcher ran. All three paired
test runs matched the ordinary path. Preparing the tree took 1.06 s. Full
source revalidation took 216–288 ms in these samples. Verified preparation
and startup cost remain acceptance work for direct package-manager admission.

A follow-up on the same root-owned package used its recorded member identities
and a held source directory. Twelve alternating pairs again matched. The
prototype revalidated the 2,464 known entries in 5.07–7.87 ms. Preparing the
tree took 547 ms in this run. The dispatch comparison included validation
and added 34.22–67.18 ms across the twelve pairs. This is a pilot for the
larger-runtime preparation and its custody rules.

The next pilot checked the read-only mount and alias in the command's own
namespace, then used the installed Node's in-place process replacement. All
twelve direct `npm test` pairs matched. A deliberately wrong mount receipt
stopped execution before any npm output. These samples added 52–135 ms to
dispatch, with cold preparation taking 1.63 s while local workspace checks
were running. Node 22.13.0 lacks that process replacement API. The pilot
does not establish compatibility for that Node floor or qualify a runtime
for automatic use.

An alternative pilot used the verified system shell to replace itself with
the launcher after a fixed Node check of the read-only binding. On Debian
with Node 22.13.0, it matched all twelve direct `npm test` pairs and refused
the same incorrect mount receipt. Cold preparation took 1.08 s. Revalidating
the known entries took 9.72–15.56 ms and paired dispatch added 44.97–92.59 ms.
This compatibility result covers only the measured npm layout.

The [corrected macOS comparison](https://github.com/HodeTech/Relavium/actions/runs/46745796648)
confirmed that the stock launcher differences can also occur without explicit
`SDKROOT` on hosted macOS 15 ARM64 and macOS 26. The direct Xcode pairs matched
on both runners. The macOS 15 Intel job reached the default Make case's former
10-second command deadline before producing a complete pair. The evidence
test now retains per-sample errors and uses a bounded 25-second command wait.

### U8 installed npm candidate and runtime checks

The candidate admits the measured `npm test` launcher on Debian ARM64 with
bubblewrap 0.12.0. It prepares the root-owned npm 10.9.8 runtime outside the
writable workspace and checks names, entry kinds, executable bits and content
against the measured inventory. It reconstructs the checked launcher alias in
the private view. The fixed program verifies read-only mount identities and
Node selection in that view before running the original arguments. The
publication observer retains a separate Node runtime.

The first independent review required a dedicated pre-execution receipt,
in-namespace interpreter checks, a bounded installed inventory and safe
replacement of stale cached runtimes. The startup program reports through an
attempt-owned pipe that closes before npm runs. A verified startup refusal
offers one explicit approval. A genuine npm exit of 125 retains its ordinary
outcome. A stale npm tree retires after its last command releases it, and
revalidation joins a batch before releasing its source descriptor.

The offline Debian runs paired twelve direct `npm test` commands on each of
Node 24.22.3 and the [installed CLI floor](../../../reference/cli/packaging.md)
Node 22.0.0. Exit status, normalized output and the created file matched in
each pair. The measured dispatch increments were 43–58 ms for warm trials
and approximately 607–609 ms for the cold trials. Debian on the development
floor, Node 22.13.0, also passed. A deliberately incorrect mount receipt was
refused before npm started. An explicit rejection produced no output file
and an explicit approval executed once after the guard. An actual exit 125
remained an ordinary outcome. After an installed file's metadata was changed
in the fixture, a fresh receipt was prepared on the next call. These results
cover one npm profile. The full verification and performance gates remain open.

The second review preserved caller-supplied environment values across the
shell handoff, made the npm PATH lookup cancellable, and invalidated stale
participating receipts on a shared-library version conflict. In the exact
Node 22.0.0 Debian rerun, the two declared environment values reached the test
unchanged. After a shared library's metadata changed, Node refreshed its
receipt, a mixed npm receipt was refused, and the next npm call verified the
fresh runtime. The backend stayed available. The repository's real-provider
regression uses `RELAVIUM_CONFINEMENT_NPM_EVIDENCE=1` on the measured
installation. The full workspace suite passed on the first review correction
with 30,198 CLI tests and 46 skips.

The separate pnpm 9.12.3 pilot prepared a 1,136-entry installed tree and
matched twelve `pnpm test` pairs on Debian ARM64. The largest runtime file
was 9,559,895 bytes. The prototype allowed a 16 MiB file in its temporary
runtime build, with 260 ms initial preparation and 44–58 ms paired dispatch
increments after preparation. This was a small `node:test` project. The
product retains its 8 MiB workspace limit and the pnpm runtime is unadmitted.

The same launcher profile was measured with the npm packages bundled by the
official Linux ARM64 Node archives. npm 10.5.1 from Node 22.0.0, npm 10.9.2
from Node 22.13.0, and npm 11.19.1 from Node 24.22.3 each matched twelve
direct pairs including the workspace output file. The candidate records a
separate verified inventory for each package. The npm 10.9.8 proof remains
available for the independently installed package.

The [hosted rerun](https://github.com/HodeTech/Relavium/actions/runs/46753707891)
completed all macOS 15 comparisons on ARM64 and Intel. On both runners the
stock launchers added stderr and the direct Xcode cases matched. macOS 26
was cancelled before the job ran. The three stock Ubuntu profiles reported
the expected unavailable state. The associated [workspace CI](https://github.com/HodeTech/Relavium/actions/runs/46753707626)
failed its aggregate gates after the macOS ARM64 native asset job was
abandoned before its steps ran.

The [next advisory run](https://github.com/HodeTech/Relavium/actions/runs/46757851245)
completed all six jobs at `8cc75f02`. Each macOS runner returned all nine
comparisons. The three direct Xcode pairs matched on macOS 15 ARM64, macOS 15
Intel and macOS 26 ARM64. Their six stock launcher pairs differed only in
stderr. The three Ubuntu jobs verified the expected unavailable states.
The local workspace gate and build for the reviewed runtime passed with
30,198 CLI tests and 47 skips. The later bundled inventory change passed
its focused tests and the paired Debian checks for all three Node archives.

### U8 default pnpm dependency layout

A disposable offline pnpm installation on Debian ARM64 used the default
dependency layout with one harmless local dependency. The installed
`node_modules` entry was a relative symbolic link into its private `.pnpm`
directory. The dependency's installed source file had two hard links. The
ordinary Node command resolved and read the dependency. With the same
prepared command, the candidate refused the workspace before running it and
reported `workspace-protection`. The link-free pnpm launcher pilot does not
cover this project layout.

[ADR-0166](../../../decisions/0166-linux-confinement-verifies-workspace-dependency-inputs.md)
was accepted on 2026-12-02. The candidate captures checked dependency aliases
and copies eligible shared-inode files to private independent files. It counts
all readable names for an inode or checks its content against an independently
admitted workspace file. The command and observer verify read-only dependency
mounts. Checked publication uses direct workspace paths.

The Debian ARM64 candidate ran the verified pnpm launcher through a default
offline installation of the local dependency fixture. Nine paired package
script invocations matched exit, normalized output and generated workspace
files. A separate command confirmed that installed dependencies were read-only.
A write through a verified alias to a first-party package reached the ordinary
canonical file and published through the existing checked writer. One cold
sample added 392 ms. The eight warm increments ranged from 38 to 83 ms.
The fixture's lint and typecheck scripts use Node syntax checks. The standard
ecosystem fixtures and the complete platform acceptance remain separate gates.

The first review tightened warm reuse when protected paths or source mounts
change, bounded alias staging and mount pinning on cancellation, and retained
the explicit outside-confinement warning and workspace reason on the one-time
approval card. Package argv admission precedes workspace staging. The fixed
infrastructure shell is available for the mount verifier independently of the
operator's shell selection for a direct command.

The standard `pnpm run lint` fixture used ESLint 9.39.4 and its generated
executable alias. After verifying the exact `dirname`, `sed` and `uname`
runtime files, all four direct and confined pairs returned exit 0 with empty
stderr. The added cold time was 1,083 ms. Three warm increments were 174–190
ms. The complete Vitest and TypeScript installation exceeded the existing
8 MiB workspace file limit at the Linux esbuild binary and TypeScript program
files. Those confined attempts refused before launch in 824–1,032 ms. The
ordinary commands passed. These timings and refusals leave the full verify
corpus and performance qualification open.

The second review checked alias resolution in the completed private tree,
added the verified `/bin` helper route and retained dependency source checks
between output effects. The checked writer renews only the completed output
and its parent receipt. The next effect waits for a new source check. The
independent security sitting and the focused recheck of these corrections
reported no blocker or medium finding. The Debian ARM64 worktree and provider
suites passed 46 tests with 2 profile-gated skips, including the opt-in default
pnpm fixture.

### U8 platform acceptance status

The [advisory smoke run](https://github.com/HodeTech/Relavium/actions/runs/46820471445)
passed all six jobs on `dc842cb4`. The three stock Ubuntu profiles reported
the expected unavailable state. On macOS 15 ARM64 (`24H232`), macOS 15 Intel
(`24G830`), and macOS 26 ARM64 (`25G332`), the stock launcher rows V18–V20
matched exit, stdout and workspace outputs. Confined stderr contained the
Xcode FSEvents and developer cache diagnostics with and without an explicit
SDK selection. The direct Xcode pairs matched on every leg. Stock Git's
unconfined results also matched the confined direct Git rows V19–V20 on all
three legs. The native `make` pair did not match across the profiles because
the Xcode fixture selected a compiler by its absolute path. On the newest
local macOS build (`26A434`) the stock default and direct Xcode pairs matched.
An explicit SDK reproduced all three stderr differences there.

[ADR-0167](../../../decisions/0167-macos-confinement-verifies-developer-tool-targets.md)
was accepted on 2026-12-02. The candidate verifies the selected Apple Git
target, checks its installation route again at dispatch, and keeps the stock
Make profile on the once-only pre-launch approval path. Local paired tests on
`26A434` with Node `24.22.3` matched both default Git calls and the direct
Xcode calls. A declined stock Make or explicit selector refused before the
command ran. An approved release matched its original ordinary result.
The first independent review required a positive developer selection receipt
and a private signed Git image outside workspace and command scratch writes.
The verifier copies the opened, checked source version. It rechecks source,
selection and image identity through dispatch. Stock paths use the prepared
canonical identity while an approved release preserves the original spelling.
Typed Git keeps its existing fixed launcher and identity contract. Lookup
waits observe the command deadline. The local process tests cover a deadline,
a stale image, a wrong lookup result, a refused signature and equivalent
launcher spellings.

The advisory workflow measures prepared dispatch through result on the three
hosted macOS profiles. Its `true` and Node targets use 200 alternating pairs
each. Stock Git has a separate first-use sample and 40 warm pairs that
exercise developer-tool verification. The bench records the initial positive
detection as an individual sample and retains completed rows on failure. The
full spawn-to-close measurements, fresh-process repeats, workload timings and
universal detection checks belong to the full gate record.

The [repository CI run](https://github.com/HodeTech/Relavium/actions/runs/46820471456)
failed its Windows installed consumer during the governed-write denial
scenario. The aggregate consumer check failed as a consequence. The public
failure report identifies the case. The source-owned diagnostic now records
the fixed substage, the invocation, exit or guard phase, and a numeric child
exit code when available. Each child resets those fields before starting.
This helps distinguish a command failure from a receipt or persisted state
mismatch. The aggregate CI also failed on the missing Windows receipt.

The [next installed-package run](https://github.com/HodeTech/Relavium/actions/runs/46826652118)
passed the Windows consumer and the aggregate of all installed-package
consumers on `3597b8cc`. The original failure did not recur. Its root cause
remains unverified.

The [same-head advisory run](https://github.com/HodeTech/Relavium/actions/runs/46826651856)
reported a pre-launch refusal for stock Git on each of the three hosted macOS
legs. The direct Xcode controls passed. On local `26A434`, 19 of 20 workload
pairs matched and the single stock Make case refused before launch with a
working unconfined control. Paired warm dispatch p95 increments on this build
were 8.52 ms for `true`, 9.45 ms for Node and 6.84 ms for stock Git. The first
verified stock Git dispatch took 772.60 ms. These local measurements are not
hosted acceptance.

The second review checked the physical staged-image path for ACLs and
single-link identity, made source descriptor acquisition nonblocking, and
returned capacity for a failed preparation after cleanup. A healthy caller
can retry its own preparation if a shared preparer was cancelled. The
refreshed runner report includes installation and selection facts and the
closed stock Git verification outcome.

The [diagnostic matrix](https://github.com/HodeTech/Relavium/actions/runs/46828190413)
identified `source-route` on hosted macOS. The system selector is explicit.
The selected Xcode bundle and Git file are installed by the runner account,
while the local Xcode is owned by root. A system-selected application under
`/Applications` can use the operator-owned source route with the same
descriptor proof, checked private copy and Apple signature requirement. The
selection and the rest of the system route retain their existing proof.

The [rerun with that source route](https://github.com/HodeTech/Relavium/actions/runs/46829039595)
resolved the same `usr/bin/git` entry from the root-owned system selection but
reported an intermittent false refusal from the second, separately confined
`xcrun` lookup. The candidate uses the fixed Apple `xcode-select` lookup and
the signed Git entry of that checked installation. The hosted evidence
independently compares the expected entry with the ordinary `xcrun` result
before measuring output parity. Runtime verification uses one Apple selection
lookup.

The [final advisory run for `45fd9b66`](https://github.com/HodeTech/Relavium/actions/runs/46829907135)
passed all six jobs. Both stock Git commands matched on all three hosted
macOS legs. The stock Make profile had one explicit pre-launch refusal.
The local workload run matched 19 pairs and refused that one Make case.
Hosted warm `true` dispatch p95 was 27.12 ms on macOS 15 ARM64, 41.96 ms on
macOS 26 ARM64, and 58.08 ms on macOS 15 Intel. The full G3 protocol remains
due. The local workspace and build checks passed with 30,206 CLI tests and
55 skips. All 1,194 acceptance-tool tests passed.

The [Windows consumer on `45fd9b66`](https://github.com/HodeTech/Relavium/actions/runs/46829907191/job/143286306426)
reproduced the earlier failure. This time the fixed projection identified
the `denied-effect-command` child exit with code `1`. The next run adds a
closed turn outcome for that synthetic case and exercises the control three
times on Windows to capture the failure without publishing transcripts.

The same diagnostic run retained 200 warm `true` pairs on each hosted macOS
leg. Added dispatch p95 was 32.27 ms on macOS 15 ARM64, 68.41 ms on macOS 15
Intel and 39.57 ms on macOS 26 ARM64. These are dispatch measurements with
incomplete Git rows. They establish the need for full G3 measurement on the
pinned tree before any macOS activation.

| Gate | What completes platform acceptance |
|---|---|
| G1 | Complete the containment corpus on each required capability profile with valid controls. |
| G2 | Resolve the hosted stock Git refusals, then run all 20 workload pairs per required profile. Keep the 18-match minimum and record every closed denial. |
| G3 | Collect the complete overhead record on each required profile. Send a conditional warm result to the maintainer per ADR-0156. |
| G4 | Record the full lifecycle cohort on each required profile, including cleanup and concurrent dispatch. |
| G5 | Verify the fixed reasons and timing for required unsupported and induced failure profiles. |
| G6 | Repeat the complete applicable matrix three times on one pinned tree. |

Stock Ubuntu reports the unavailable behavior agreed in ADR-0162. A Linux
profile with copy-on-write support still needs full compatibility and
performance evidence, including the large installed dependency layouts
identified above. A failed profile keeps the ordinary approval policy. The
production qualification list stays empty until a profile qualifies.

### U8 implementation close-out

The maintainer accepted [ADR-0168](../../../decisions/0168-mvp-5-closes-confinement-with-platforms-unavailable.md)
on 2026-12-02. MVP-5 closes Unit 8 with the ordinary approval flow on macOS
and Linux. Production has no qualified profile. The candidate, advisory
workflow and earlier security and review findings are retained. The full
platform gates above remain open for activation.

The focused macOS validation at `83ccfe1a` passed 83 tests with five
profile-gated skips. A direct check of the production provider on macOS
ARM64 returned `qualification-pending` with zero native process
reservations. The [Windows installed consumer](https://github.com/HodeTech/Relavium/actions/runs/46831538010/job/143295747759)
passed all three governed-write denial checks. The
[installed package gate](https://github.com/HodeTech/Relavium/actions/runs/46831538010/job/143297513710)
passed. The previously observed Windows failure remains intermittent and
the bounded diagnostic remains available if it recurs.

The [activation entry](../../deferred-tasks.md#mvp-5-unit-8-platform-activation)
retains the work before any profile is enabled. Unit 7 follows under
ADR-0157.

### U8 activation evidence

The maintainer reopened platform activation on 2026-12-03. The local checks
used the production source at `d913c8d3` with the updated evidence tests.
The diagnostic reports continue to leave production qualification to
[ADR-0168](../../../decisions/0168-mvp-5-closes-confinement-with-platforms-unavailable.md).

**macOS 27.0.1 ARM64, build 26A434, Darwin 27.0.0, Node 24.22.3.**
Three complete warm timing runs measured both the native child interval
from spawn to stdio close and the prepared command through result, with
`HOME` and `TMPDIR` inside the fixture and `PATH` set to `/usr/bin:/bin`.
Each run used 200 interleaved pairs for `/usr/bin/true` and `node -e 0`,
and 40 for Apple Git 2.54.0. The Git row compares the stock launcher with
the checked Xcode Git image. Its preparation probes contribute to dispatch
time.

| Run | `true` child added p50 / p95 / p99 / max (ms) | `true` dispatch added p95 (ms) | Node child added p50 / p95 (ms) | Git launcher comparison added child p95 (ms) |
|---|---:|---:|---:|---:|
| 1 | 7.91 / 8.74 / 9.56 / 12.95 | 8.82 | 7.69 / 9.48 | 4.87 |
| 2 | 7.56 / 8.52 / 9.01 / 9.27 | 8.64 | 9.23 / 13.62 | 4.49 |
| 3 | 7.62 / 8.91 / 10.52 / 14.13 | 9.04 | 7.57 / 9.21 | 4.76 |

Twenty fresh test processes each waited five seconds before the probe and
first workload. Detection took 73.48 ms at the median and 79.83 ms at p95.
The first ten processes had a median of 39.56 ms for the initial Seatbelt
child and 10.50 ms for the first workload child. The five local workload
laps each matched 19 of 20 rows with the installed Clippy toolchain.
V18 (stock Make)
produced the expected refusal before launch when the test declined the
one-time release. The ratios of summed confined to direct workload durations
ranged from 0.956 to 1.042.

The focused run passed 140 cases with four platform or profile skips.
The real Seatbelt lifecycle checks preserved six exit codes, drained
100 MiB while retaining the 1 MiB output cap, and completed 16 concurrent
first-use commands sharing one scratch directory. The test verified that
closing the provider removed the entire scratch anchor. In three fresh-process
pairs at each size, added host peak RSS after preparation was 63–78 MiB
under Seatbelt and 64–72 MiB in the direct control at 100 MiB of output.
At 200 MiB it was 73–74 MiB under Seatbelt and 74–79 MiB in the direct
control. Both sizes drained the stream and retained the same output cap.
The isolated macOS preflight passed
all six checks. On the same host the integrated candidate returned
`nested-sandbox` in 51.48 ms inside an existing Seatbelt session. The
production provider returned `qualification-pending` in 0.15 ms, and
the compiled Home's `/doctor` listed the Confinement warning in a fresh
operator home. The default OrbStack container (Debian 13 ARM64, bubblewrap
0.12.0) returned `userns-denied` in the isolated preflight. On the dedicated
OrbStack Debian guest the integrated candidate with the staged Linux native
writer returned `workspace-write-unverified` for its Btrfs fixture. The
previous ext4 publication checks used a separate Debian environment.

At `1fabdbaf`, lint, typecheck and tests passed 24 of 24 tasks with the
installed Node 22.23.1 workspace dependencies. The CLI passed 30,429 tests
with 56 skips, and the workspace build passed all six tasks. Two independent
review rounds and a separate static D64 security sitting checked the evidence.
The final first-child and cleanup assertions passed their focused checks.
The workflow passed `actionlint`.

The [advisory workflow](../../../../.github/workflows/confinement-evidence.yml)
records child and dispatch distributions and fresh process samples for each
hosted macOS runner. Its fresh samples measure the initial Seatbelt child,
total detection, and the first workload after detection. The prior hosted result,
[46829907135](https://github.com/HodeTech/Relavium/actions/runs/46829907135),
predates these checks. The full containment and lifecycle corpora, the
required negative environment checks, and three complete same-tree hosted
matrix runs are still due. Linux still needs a supported profile with
passing workload compatibility and overhead. The production qualification
list is empty under ADR-0168.

#### Hosted macOS platform checkpoint

The [first hosted activation run](https://github.com/HodeTech/Relavium/actions/runs/46990633178)
completed all six advisory jobs on `8772d9e1`. The three Linux jobs matched
the expected unavailable profile. Their job status records the behavior
of the approval fallback.

| macOS runner | OS build | Architecture | `true` child p95 added | First Seatbelt child median | Detection median / p95 |
|---|---|---|---:|---:|---:|
| macOS 15 | 24H232 | ARM64 | 24.69 ms | 87.73 ms | 161.23 / 240.48 ms |
| macOS 15 Intel | 24G830 | x64 | 23.03 ms | 95.43 ms | 136.72 / 148.12 ms |
| macOS 26 | 25G332 | ARM64 | 30.22 ms | 90.75 ms | 127.30 / 192.81 ms |

The macOS 26 result falls in the conditional G3 band. Repeat the pinned
measurement before recording the maintainer's performance ruling. G5
applies the 100 ms target to negative detection cases, separately from the
positive detection samples above.

The follow-up evidence tests exercise real Seatbelt file protections
against writable and readable controls in a disposable fixture. The
controlled cases cover outside writes, selected operator credential
and persistence paths, protected project paths, and the expected readable
configuration fixtures. The same provider exercised timeout and cancellation
of verified child process groups. In a nested Seatbelt process on the local
macOS host the provider returned `nested-sandbox` in 22.38 ms.

The macOS workload harness ran V01–V17 locally on build 26A434 with all
17 pairs matching. It compares normalized stdout and stderr, process exit
status, and created file paths. The separate stock launcher test covers
V18–V20. The advisory workflow runs both in the hosted matrix, with tools
prepared before the workloads from frozen pnpm and hash-locked Python
fixture dependencies. Review identified a package lifecycle hook that could
perform a separate download. The [first expanded run](https://github.com/HodeTech/Relavium/actions/runs/46992991684)
was cancelled. The revised setup disables lifecycle scripts and selects the
locked Bun binary for the runner architecture.

The local follow-up compared the entire declared credential path inventory
against disposable read controls. It also denied writes through a link to
a sibling fixture and blocked access to disposable TCP, UDP and Unix
listeners. Each direct control reached its own listener before the
confined run. The environment check used a synthetic ambient marker and
verified the scratch overrides for `TMPDIR`, `XDG_CACHE_HOME`, and
`XDG_STATE_HOME`. The nested and workload JSON records carry exact
observations from their respective probes.

The local candidate also resolved a workspace alias to its physical
directory with spaces, quotes and a newline in its name. It allowed
ordinary fixture writes there and denied moving a fixture file across
the workspace boundary in either direction. A disposable process
received the direct signal control. Seatbelt rejected the same signal
from the confined workload and the fixture received no second signal.
In a separate P05 experiment on the same Mac, a bounded confined child
was still alive two seconds after its disposable CLI host was killed.
The child then exited at its fixture deadline. This is the documented
macOS process-lifetime gap.

In the [revised hosted run](https://github.com/HodeTech/Relavium/actions/runs/46993619079),
the ARM64 jobs returned the expected nested diagnostic in 54.33 ms on
macOS 15 and 71.31 ms on macOS 26. The Intel job returned the correct
diagnostic in 123.33 ms and failed the 100 ms G5 limit. The workload
prerequisite probe found Go absent from the runner's path on all three
jobs. The workflow now selects Go 1.26.7 explicitly. Warm child p95 added
was 27.55 ms on macOS 15 ARM64, 37.90 ms on macOS 26 ARM64, and
60.33 ms on macOS 15 Intel. The macOS 26 sample requires a conditional
performance ruling. The Intel sample exceeds the G3 maximum for
default-on activation.

The provider now reads the macOS version and build in one trusted
`sw_vers` call. On the local macOS build, five fresh negative runs
preserved the exact `nested-sandbox` reason at 17.65–17.76 ms.
The earlier isolated comparison with the two-call implementation had a
21.57 ms median against 16.95 ms for the prototype. The hosted recheck
will measure whether the reduction meets the Intel deadline.

With explicit Go setup and the single-version probe, the next
[hosted run](https://github.com/HodeTech/Relavium/actions/runs/46996144988)
reached all 17 ecosystem rows on all three macOS hosts. The same 16 rows
matched on each host. Cargo's V16 direct and confined runs both exited
successfully, and the confined linker emitted Xcode helper diagnostics.
The workstation workload fixtures already used the selected Xcode
toolchain directory. The hosted fixture now resolves that same directory
through `xcrun` and uses it in both arms. V16 continues to compare
stderr, with only path, timing and terminal formatting normalization.

In that run, Intel returned the correct nested diagnosis in 55.03 ms
and measured 28.68 ms warm child p95 added on `true`. The ARM64
`true` values were 31.83 ms on macOS 15 and 41.88 ms on macOS 26.
Both ARM64 samples are conditional under G3. The differences between
hosted runs reinforce the need to repeat the complete evidence on a
pinned tree for each configuration.

Three local runs on `18946a99` and build 26A434 matched 19 of 20
workloads in every run. In each run the stock Make command received
the classified pre-launch refusal and both stock Git commands matched.
Added warm child p95 on `true` was 8.38, 8.86, and 8.44 ms. The
nested probe reported the expected state in 16.78, 17.03, and 16.93 ms.
Twenty fresh processes on the same commit measured detection at
67.25 ms median and 84.19 ms p95. The first ten recorded 41.35 ms
median from the initial Seatbelt spawn through close and 10.53 ms
median for the first workload child. These repetitions covered the
current workload, launcher, approval, provider and timing fixtures.
The remaining containment and lifecycle cases still gate the profile.

The [hosted Xcode recheck](https://github.com/HodeTech/Relavium/actions/runs/46997785372)
matched all 17 ecosystem pairs on macOS 15 ARM64 build 24H232. The
two stock Git rows matched and the stock Make row produced its recorded
pre-launch refusal. Added warm child p95 on `true` was 29.82 ms.
The nested probe returned the expected state in 65.29 ms.
The macOS 26 ARM64 job on build 25G332 also matched all 17 ecosystem
pairs and completed successfully. It returned the expected nested state
in 33.40 ms and measured 38.14 ms warm child p95 added, which remains
in the conditional G3 band.

The Intel job on build 24G830 matched the same 19 of 20 workloads,
including the stock Make refusal. Its `true` child p95 added was
49.55 ms. It returned `nested-sandbox` in 136.67 ms and failed
the 100 ms G5 deadline. The run therefore finished with five successful
jobs and one failed job. The production qualification list is empty.

This checkpoint leaves the complete
containment and lifecycle corpus, hosted workload and negative checks,
and three same-tree full matrix runs open.

#### macOS profile hardening after ADR-0175 acceptance

The maintainer accepted [ADR-0175](../../../decisions/0175-automatic-confinement-is-qualified-by-macos-profile.md)
on 2026-12-03. The macOS candidates qualify independently by architecture,
kernel and OS build. The production list remains empty while the
applicable acceptance checks are open.

The Seatbelt changes through `5926985d` deny new
hard links and writes to nested project metadata, bound system metadata
queries, and refuse credential-path overlap. The configuration check covers
an operator-selected file and the default file, including links.
Automatic confinement requires the configuration to stay inside the
protected operator store. The provider checks again immediately before
spawning each confined command. The ordinary approval path applies when
detection cannot establish protection. A stock `cp -l` refusal can offer
one approval for the exact call under the current approval rules.

On local ARM64 macOS build 26A434, 48 tests passed in the paired candidate
run on `5926985d`. Four Linux rows and the separately run nested Seatbelt
row were skipped in that run. All 17 ecosystem pairs and both stock
Git pairs matched. Stock Make had a pre-launch refusal and matched after
one approval. Disposable controls verified the new nested metadata and
credential rules, new-link denial, process-group cleanup, and terminal
inaccessibility from a PTY-hosted session. Changing the selected path or
the default home alias stopped the prepared launch. The rejected profile
fixture left its command marker absent, offered no release and put the
session in `start-failed`. Its call outcome is reported as unverified,
leaving the exact P09 call classification open.

Three additional local warm timing runs on the same implementation
measured `true` child p95 additions of 10.35, 10.45, and 10.23 ms. The
separate nested check returned `nested-sandbox` in 44.54 ms. The local
workspace lint, typecheck, test and build run completed all 24 tasks on
the pushed tree, with 30,436 CLI tests passing.

The [hosted hardening run](https://github.com/HodeTech/Relavium/actions/runs/47050350399)
on `0e2c4c79` matched 19 of 20 workloads on all three macOS profiles. The
stock Make refusal remained classified. macOS 15 ARM64 (24H232) and Intel
(24G830) passed the advisory jobs with 31.09 and 30.13 ms added warm
child p95, respectively. Both measurements are in the conditional band.
macOS 26 ARM64 (25G332) measured 46.07 ms and returned the correct nested
reason in 100.09 ms, above the 100 ms deadline. All three Linux jobs
passed their expected unavailability checks.

Full admission still requires filesystem identity coverage for existing
aliases, the remaining process and native credential service checks, the
rest of the network and lifecycle cases, and three complete runs on one
integrated commit. The workload and local containment results here are
scoped evidence under ADR-0175.

#### Seatbelt startup classification and network controls

On 2026-12-03 the hardening in `4687cb87` distinguished the compiler's
exit 65 from a workload exit. The process host requires the fixed
Seatbelt launch protocol and a clean, empty receipt pipe. A broken
receipt remains an unverified outcome. The confined workload retains its
normal exit or signal result when the complete receipt arrived. The
verified refusal stops confinement, offers no release and leaves the
fixture command's marker absent.

The scoped run through `51d45fdf` passed 51 tests on macOS ARM64 build
26A434. It matched 19 of 20 workloads and recorded the stock Make
pre-launch refusal. The compiler rejection was correctly classified
in 8.05 ms, within the 100 ms bound. An intentionally faulted receipt
pipe exercised the ambiguous path through the actual process host.

Successful direct controls preceded each network denial. Dedicated
listeners counted all UDP and DNS datagrams. Confined IPv4, IPv6 and
Unix connections, DNS and UDP deliveries, a workload-local listening
socket and a loopback ICMP reply were blocked. One earlier combined
ICMP run timed out at the process host's three-second limit. The revised
test bounds `ping` with its own deadline and retains a separate host
timeout. It passed locally after the test change.

The results are scoped Seatbelt evidence for P09 and parts of E4. They
leave E6 file identity, E7 process inspection, E11 native services,
remaining E4 cases, and complete repeated profile qualification open.

The maintainer set the macOS `nested-sandbox` evidence deadline to 150 ms
on 2026-12-03. The [Intel sample at 111.84 ms](https://github.com/HodeTech/Relavium/actions/runs/47054043168/job/144072864861)
exceeded the previous 100 ms deadline. Its 60.18 ms warm p95 startup
measurement is assessed under G3.

#### macOS named pasteboard evidence

On 2026-12-03 the local ARM64 Seatbelt candidate on build 26A434 blocked
access to a unique, disposable AppKit pasteboard. The process host ran
the same helper directly before and after the confined check. Both
controls reported the test marker and the confined command reported
unavailability. The fixture releases its named pasteboard at teardown.
The result covers the pasteboard portion of E11 on this profile.

#### macOS workspace view preflight

On 2026-12-03 the maintainer accepted [ADR-0176](../../../decisions/0176-macos-confinement-requires-a-verified-workspace-view.md)
after supplying a design review. The decision records a distinct private CWD,
a closed filesystem read policy for the candidate, D103 admission and
post-launch outcomes, input proof, and checked output publication. It limits
the first publication scope to regular creates and replacements. The
capability result below stops production integration on this profile.

The [preflight](../../../../tools/confinement-spike/macos-workspace.mjs) runs
with `node tools/confinement-spike/macos-workspace.mjs`. It uses a fresh
temporary directory, the selected macOS SDK and Node to observe ordinary
cloning and path resolution. It reads no operator file contents and invokes
no workload under Seatbelt. The exact local profile was ARM64, Darwin 27.0.0,
OS build `26A434`, Node 22.23.1, and local case-insensitive APFS. Separately,
`stat` reported the same device for the checkout and fixture, and `diskutil`
identified that volume as the FileVault-enabled APFS Data volume. The
observations were:

- An ordinary clone matched the original's clone ID, had a distinct inode
  and reported a link count of one. An independent fixture reported a
  different clone ID. The kernel marked the full clone tracking capability
  bit valid and left it clear on this volume.
- A relative path followed the private CWD. An absolute path continued to
  resolve to the original disposable directory. The control ran outside
  Seatbelt and only establishes lookup behavior.
- The earlier native `clonefile` pilot took 1,065.99, 989.09 and 829.86 ms to
  prepare three separate trees of 5,000 regular 4 KiB files. These timings
  exclude verification, a workload and output publication. The stock
  Node forced-clone call returned `ENOSYS` on that pilot.

Two independent checks reproduced the capability and path observations. The
first led to validation of the returned volume record length and separate
attribution of the filesystem profile. The second pinned the distinction
between a classified G2 allowance and an unconfined outcome.
The local lint, typecheck and test gate passed all 24 tasks, and the build
passed all six tasks. The CLI suite recorded 30,659 passing tests. These
checks do not count as the platform qualification runs.

The preflight leaves E6, E7, E11 and the integrated acceptance matrix open.
The profile is unavailable under ADR-0176. Activation needs a candidate that
can prove input identity on its actual filesystem, together with the rest of
the exact-profile evidence. The production qualification list remains empty.

#### Hosted macOS workspace view preflight

On 2026-12-03 the [advisory run](https://github.com/HodeTech/Relavium/actions/runs/47094442401)
on `425e801f` uploaded APFS capability reports before dependency installation
and the integrated suite. All three hosted scratch volumes reported local,
case-insensitive APFS. Each confirmed the ordinary clone and path resolution
controls and reported full clone tracking as unavailable.

| Runner | Architecture | Darwin | OS build | ADR-0176 preflight |
| --- | --- | --- | --- | --- |
| `macos-15` | arm64 | 24.6.0 | `24H232` | Full clone tracking unavailable |
| `macos-15-intel` | x64 | 24.6.0 | `24G830` | Full clone tracking unavailable |
| `macos-26` | arm64 | 25.6.0 | `25G332` | Full clone tracking unavailable |

The tested APFS route stops at the capability preflight on all three hosted
profiles and the local profile. A rerun on the same profiles would leave the
activation decision unchanged. Resume this route only with evidence of a
different volume capability. An alternative macOS mechanism needs to meet
the same E6 requirement and profile gates before production integration.

#### macOS managed project volume prototype

The maintainer accepted [ADR-0177](../../../decisions/0177-macos-confinement-can-qualify-an-isolated-project-volume.md)
on 2026-12-03. The [local evidence fixture](../../../../apps/cli/src/engine/tool-host/confinement/macos-project-volume.evidence.test.ts)
runs with `RELAVIUM_MACOS_PROJECT_VOLUME=1 pnpm --filter relavium exec vitest run src/engine/tool-host/confinement/macos-project-volume.evidence.test.ts`.
It creates a dedicated APFS sparse image and checks out a fixed revision from
a disposable repository. It binds the backing file, OS attachment, and pinned
mount descriptor, and rechecks the confined input paths and bytes. A fixed
Seatbelt workload creates and replaces text in a private view. The ordinary
native-backed writer publishes both results on the mounted project, preserves
the xattr on replacement, and refuses a prepared operation with `stale_file`
when a newer edit exists. The original input is unchanged. A
second disposable image is refused at the original mountpoint, and the
original image is independently identified and reopened. Cleanup detaches
only an identified fixture attachment and removes the empty mountpoint
before deleting scratch artifacts.

Two independent review rounds and a separate static security sitting led to
the image-to-device readback, descriptor checks, owned detach, comparable
publication timings and exact `stale_file` assertion. This establishes scoped
prototype behavior. It leaves integrated command-effect journaling and
cross-process project recovery open.

The final two fixture runs measured image creation at 1.01–1.02 s and
attachment plus image-to-device binding at 286–288 ms. A fresh subprocess
attachment lookup took 129–136 ms. The fixed, prepared-view `true` launch
plus descriptor-mounted-device and input checks added 11.67 and 12.58 ms
at p95 across 60 interleaved pairs per run. It excludes view preparation
and the subprocess attachment lookup. Checked create took 93–105 ms and
replacement took 66–76 ms, including preparation, the checked effect and
release. The combined fixture and native metadata command passed all nine
tests. CLI lint on the fixture and CLI typecheck passed.

Separate controls on ARM64 Darwin 27.0.0, build `26A434`, measured a simple
descriptor `fstatfs` lookup at 0.87 μs mean over 2,000 calls. It reported the
same device as Disk Utility. A descriptor-relative bulk inventory returned
regular-entry identity, timestamps, mode, owner, link count and size for 5,000
synthetic files in 3.65 ms p95 across 27 warm runs. The volume did not return
a usable recursive generation counter. The inventory measures attribute
retrieval. It leaves complete tree comparison, data and xattr proof, and
freshness across execution open. Full preparation of the same-sized synthetic
tree required 412–447 ms in the earlier clone control in ADR-0177. A fresh
full clone per warm verify command is outside the launch budget.

The V01–V03-style controls used the official Node 22.23.1 ARM64 executable
checked against the release checksum. The narrow prototype matched version
output, an ordinary workspace write and a Node test with a private scratch
write. The fixture needed the specific OpenSSL configuration path and
metadata lookup of canonical ancestors. The other toolchains and the
integrated G2 corpus remain open. These equivalence controls do not count
as production platform qualification.

The production list stays empty while the project enrollment workflow,
admitted runtime closures, bounded changed-tree refresh and verified
publication are being proven. Apply E6, G2, G3 and the existing verify-loop
wall time limit before integrating the candidate. Activation still needs all
applicable profile evidence under ADR-0175.

#### macOS changed-tree refresh controls

On 2026-12-03 a disposable managed APFS volume on ARM64 Darwin 27.0.0,
build `26A434`, hosted 5,000 regular 4 KiB files in 25 directories. Each
sample compared an unchanged prepared-view inventory and the current
source, applied the identified changes to the inactive private view,
then compared both inventories again. The timed interval included the
refresh and a fixed Seatbelt `true` launch. Each case recorded 20 paired
samples after warm-up. Values are paired added p95 in milliseconds.

| Refresh control | No changes | One edit | 50 edits |
| --- | --- | --- | --- |
| Sequential replacement clones | 20.45 | 17.98 | 43.58 |
| Partitioned clones and parallel inventories | 13.40 | 13.40 | 35.10 |
| Fixed-size data update with attribute and ACL checks, run 1 | 17.05 | 16.85 | 21.31 |
| Fixed-size data update with attribute and ACL checks, run 2 | 17.21 | 17.85 | 21.35 |
| Fixed-size data update with attribute and ACL checks, run 3 | 33.69 | 33.75 | 52.51 |

The data update control compared bytes, mode, ownership, flags, xattrs and
ACLs for the touched regular files. It kept their source metadata and
checked the resulting view bytes. An ordinary edit injected during a
refresh caused the final source comparison to refuse the snapshot. A
retained ordinary file change in the view caused admission to refuse reuse.
The controls exercise fixed-size regular-file changes and a no-output
command. They leave directory and dependency changes, failed refresh
recovery, verified output publication and integrated admission outside the
measurement. The measured variance leaves G3 open for the complete route.

In two additional disposable Git controls, the privately staged Apple Git
binary matched the direct status and log output (V19 and V20). The profile
needed read and write access to the literal `/dev/null` endpoint and reads
of the verified Git and system attributes paths. With the earlier Node
controls this gives five scoped workload observations. The integrated
20-command corpus and platform qualification still govern activation.

#### macOS managed project volume workload corpus

On ARM64 Darwin 27.0.0, build `26A434`, the disposable
[corpus runner](../../../../tools/confinement-spike/macos-managed-corpus.py)
reused the shared V01–V20 workload definitions in a separate APFS image.
The direct and fixed Seatbelt lanes use the same toolchain versions and
synthetic project inputs. The fixtures use the installed developer tools,
the lockfile-pinned Node packages, hash-pinned Python packages and a
checksum-pinned Node 22.23.1 distribution. These fixture runtime roots
are set by the runner. The production route still needs verified runtime
admission.

All 20 commands matched on exit status, normalized streams and observed
path changes. V04 and V05 cache output stayed private. Three ordinary
text outputs matched byte for byte across lanes and were created in
disposable publication checkouts with the native checked writer. These
were V02's `out.txt` and V16/V17's `Cargo.lock`. V18 compiled and ran its
fixture successfully. The output check refused to publish its executable.
That leaves 19 rows eligible under this fixture's publication scope.
The runner also read ordinary files inside the project, confirmed a read
of a synthetic host file was denied there, and observed `EXDEV` on both
cross-volume link and clone controls using disposable files.

The companion changed-tree control used the same fixed profile and a
5,000-file tree. Paired added p95 for refresh and a `true` launch was
14.71 ms unchanged, 15.35 ms with one edit and 18.46 ms with 50 edits,
with 20 pairs per case. Those controlled refresh results exclude source
enrollment, integrated admission, recovery and publication.

| Cohort cache state | Direct command sum | Staging, confined commands and checked creates | Budget reference |
| --- | ---: | ---: | ---: |
| Fresh | 8.057 s | 9.220 s | 8.759 s |
| Reused | 4.463 s | 4.876 s | 4.986 s |

The confined column sums per-command staging, execution, inspection and
cleanup windows with the three checked creates. One earlier reused-cache
sample was 5.798 s against the 5.781 s reference. These component sums
exclude attachment and test-process startup. The gate still requires
five repetitions of the complete sequential verify loop.

Use a configured macOS ARM64 developer environment, repository
dependencies, the built native file adapter, Python 3.11+, Go, and a Rust
toolchain with Clippy. To reproduce both the fresh and reused-cache cohorts
on separate matched cache lanes:

```sh
fixture=$(mktemp -d /private/tmp/relavium-managed-corpus.XXXXXX)
RELAVIUM_MACOS_CORPUS_RUST=nightly-2026-01-15 \
  python3.11 tools/confinement-spike/macos-managed-corpus.py "$fixture"
```

The runner keeps the JSON reports in the private fixture directory and
detaches the identified image. Separate controls verified a timed-out
command group was drained and an owned APFS image registered without a
mountpoint was detached. The broader replacement and stale-file controls
remain in the earlier managed-volume fixture. The production qualification
registry stays empty pending the ADR-0177 admission and verify-loop
evidence and the ADR-0175 platform qualification.

#### macOS managed project input verification

The [read-only fixture helper](../../../../tools/confinement-spike/macos-project-admission.c)
receives descriptors for the already checked APFS mount and a private
synthetic host directory. It verifies separate device and filesystem
identities, opens the fixture checkout and private view relative to the
mount descriptor, and reads matched regular entries relative to their
parent descriptors. It compares names, bytes, type, owner, group and
mode. It requires single-link files, zero file flags and no ACLs. The
helper accepts the system-created `com.apple.provenance` attribute
only when its value matches on both sides. It skips the fixture's
root `.git` after confirming that entry is a directory on the mounted
device. Bounds are 8,192 entries per side, 24 directory levels, 8 MiB
per file and 64 MiB of file content.

On local ARM64 Darwin 27.0.0 build `26A434`, the helper compared 5,001
ordinary files and one directory, with a total of 20,480,017 bytes.
First complete helper invocations took 610–1,617 ms and warm full
invocations measured 248–479 ms at p95 across 12 observations per run.
The separate metadata scan of the 5,000-file synthetic subtree took
5.27–6.89 ms at p95 across 20 paired source and view reads per run. The
scan captured its metadata before the independent full read. The
subsequent control detected an ordinary source edit and an ordinary view
edit with distinct stale outcomes. Other fixture checks refused
same-device host and project roots, different bytes, an unknown xattr
and symbolic links. The existing fixed command and native checked create
and replacement controls still passed.

The full read observes successive file descriptors in a quiescent
test tree. The fast measurement checks only metadata for the flat
synthetic subtree and excludes launch, publication and process startup.
The prototype leaves ownership across dispatch, verification of the
designated protected routes, complete mount topology and admitted
runtime inputs open. The results support separate enrollment-time
content verification and warm freshness checks under ADR-0177.

#### macOS managed project dispatch and publication

The [managed dispatch fixture](../../../../apps/cli/src/engine/tool-host/confinement/macos-managed-dispatch.test-support.ts)
uses the normal CLI process host, its Seatbelt startup receipt, native
child lifetime management and the prepared file writer. Its confinement
adapter is injected only by the opt-in test. The already identified APFS
mount, backing image, source, view and admitted regular inputs are
rechecked around the selected command. Open input descriptors remain
owned until the process host finishes cleanup. The fixture verifies
Apple signatures with the exact identifiers for the fixed Seatbelt
wrapper, Bash, `awk` and `true`. It rechecks the named system routes
and file identities before launch and publication.

The fixed `awk` workload exercised both creation and replacement of an
ordinary text file through the checked writer. Edits to a view input
and to an existing view file selected for replacement refused launch.
An ordinary source edit after the child completed refused publication.
The in-place replacement kept its admitted view file identity through
the bounded output read. A new same-content file at that path was refused.
The test profile limits output changes to file creation and data writes.
The native observation of the output descriptor refuses unsupported
flags, ACLs and xattrs, and a host-side test xattr stopped publication.
Failure after the writer prepared a replacement retained the newer
destination contents and returned the existing uncertainty outcome.
The controls checked that both release callbacks remained unused.

On local ARM64 Darwin 27.0.0 build `26A434`, final scoped runs measured
9.09–15.46 ms paired added p95 on `true` across 20 interleaved pairs
after four confined warm-ups per run. Creation took 106–113 ms through
dispatch, including 93–94 ms in publication. Replacement took 72–85 ms
and 58–67 ms. Signature verification and attachment are setup costs
outside these timings. The output-free measurement includes
admission of the small fixture, launch, result collection, output inspection
and cleanup.

The full runtime dependency admission, the bounded refresh of a real
managed checkout through dispatch, designation and verification of
protected host routes, and the sequential 20-command gate remain open.
The test injects the confinement adapter at the CLI process boundary.
The production auto coordinator, command effect journal and integrated
platform evidence under ADR-0175 and ADR-0177 remain separate gates.

#### macOS managed project sequential verification

The [managed corpus runner](../../../../tools/confinement-spike/macos-managed-corpus.py)
executes V01–V20 in order five times per lane on local ARM64 Darwin 27.0.0
build `26A434`. The confined lane uses the CLI process host and Seatbelt
startup receipt. The separate direct lane runs the same fixed commands
and input definitions. The runner compares exit status, normalized
streams and observed path effects. It requires the three checked text
publications and the explicit V18 executable omission.

The native observer and writer use the actual confined output descriptor.
The host compares the reread published digest to both the direct result
and the confined observation. The disposable checkout receiving each
publication is a separate parcel. It does not model production source
publication and command-effect journaling. The runner waits for explicit
process group retirement and the worker's release acknowledgment before
detaching. An unverified shutdown retains the fixture attachment.

The two lanes use separate cache directories. Vitest, ESLint and
TypeScript have separate Seatbelt profiles for their installed package
and link sets: 57 roots and 86 aliases, 86 roots and 107 aliases, and
3 roots and 1 alias. The fixture checks the Node image digest and binds
the signed Apple Git image to the executable selected for the workload.
Installed compiler roots and the package closure still require product
admission and provenance.

Two private synthetic host directories exercise the provider's canonical
operator-relative paths. Direct controls establish that 30 ordinary test
entries exist in one tree and that the corresponding 30 paths are absent
in the other. All four fixture profiles deny the present entries and
return no bytes from the missing paths. The route lease rechecks both
trees around each confined command. A protected root on the managed
filesystem is refused.

The measured fixture wall includes per-case staging, inventory and
cleanup in both lanes and the checked writer and parcel cleanup in the
confined lane. Setup and worker startup precede those intervals. The
command-sum reference applies the same formula to only the timed direct
command calls. It excludes staging and sequencing gaps from the
denominator. Both references are prototype measurements.

| Round | Cache state | Direct fixture | Confined fixture | Fixture reference | Command-sum reference |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | Fresh | 8.828 s | 7.869 s | 9.570 s | 9.506 s |
| 2 | Reused | 5.113 s | 5.619 s | 5.669 s | 5.581 s |
| 3 | Reused | 5.175 s | 5.316 s | 5.733 s | 5.665 s |
| 4 | Reused | 4.968 s | 5.399 s | 5.516 s | 5.439 s |
| 5 | Reused | 4.842 s | 5.268 s | 5.384 s | 5.321 s |

All five pairs matched the 20 command observations and verified three
actual publications per confined lane. The five confined lanes met the
fixture reference. One warm round exceeded the stricter command-sum
reference by 38 ms. A previous confined-first run also showed sensitivity
to fresh host caches. The final read-only controls leave production
runtime admission, the real protected routes and the integrated
exact-profile qualification open.

The disposable image is capped at 1,536 MiB. The fixture bounds its
inventories at 8,192 entries, the protected route descriptors at 128
and each ordinary text output at 64 KiB. The workload and cooperative
worker shutdown have independent time bounds. Production admission
still needs aged-state and recovery evidence before setting the
corresponding production limits.

The final metadata hardening added an explicit executable-mode refusal
for text outputs. The focused managed-dispatch and process/metadata
suite passed after that addition.

### macOS native managed volume custody

**2026-12-03.** The maintainer accepted [ADR-0178](../../../decisions/0178-managed-macos-admission-retains-native-descriptors.md).
The first increment, `3ef0ba24`, retains the backing image and directory
descriptors for the fixture's independently matched APFS attachment.
The [native metadata reference](../../../reference/cli/native-filesystem-metadata.md#macos-managed-volume-admission)
owns the host-private contract.

Two independent review rounds and the separate D64 sitting led to
`cc6f8d9c` and `4417db42`. The corrections enforce the private ACL,
extended attribute and ownership policy, join native workers before
descriptor release, bind every traversed filesystem, check the
cooperative deadline during route inspection, and verify the managed
adapter revision independently of the existing protocol version.

The disposable APFS test on ARM64 Darwin 27.0.0 build `26A434` covered
a present synthetic configuration file, a newly created protected path,
an intermediate directory ACL, extended attributes, a replacement
mount, an incompatible adapter, and release while a recheck was active.
The focused command and metadata suite passed 47 tests. The previous
reviewed revision passed 830 host tests and 84 native tests. The focused
paired dispatch fixture measured 14.75 ms p95 added startup in a local
run with native verification during preparation.

The route lease is available to the disposable fixture. The managed
source and view receipt, host enrollment, runtime and publication
binding, and exact-profile production qualification remain open.

### macOS native managed input observation

**2026-12-03.** Commit `768ad435` adds bounded descriptor-relative
comparison for ordinary source and view entries. The first review and
the separate D64 sitting led to `9ca24217` and `6aeee71f`. They bind
each opened directory to the managed filesystem, keep a witnessed
route failure permanent, read only the bytes valid in Darwin directory
records, and exercise both-tree verification before the actual fixture
command starts. The existing source-only verification runs before the
fixture accepts command output for publication.

On ARM64 Darwin 27.0.0 build `26A434`, the native comparison on 5,002
entries took about 249 ms and reused observation took 11.51 ms p95.
The paired dispatch with the small fixture added 11.71 ms at p95.
These measure different workloads. The mounted fixture covered changed
source and view bytes, nested filesystem custody, a file over the size
bound, unsupported metadata, a link and an unexpected file. The focused
suite and the isolated committed CLI typecheck passed.

The [native contract](../../../reference/cli/native-filesystem-metadata.md#macos-managed-volume-admission)
defines the serial observation. The product needs independent stable
source and invocation-view ownership before using this evidence for
production dispatch. Host enrollment, recovery and exact-profile
qualification remain open.

### macOS managed attachment observation and custody

**2026-12-03.** The host checks the attaching owner's receipt against
the OS image registry and mounted APFS volume before and after native
acquisition. Commit `baf88d68` adds the handshake. The two reviews and
separate D64 check led to `8c0705a0` and `ba954aa8`. They bind the fresh
mount identity, route cancellation to the observer, and reserve custody
while native release is unconfirmed. The fixture rejects a conflicting
claim, a different UUID and a replacement mount. It keeps the lease
closed to new checks after a failed release and retries cleanup on the
same handle.

Commits `c41ac1cb` and `32132ec0` use owned asynchronous Apple system
utilities. The disposal tests check that cancellation, stdout failure
and stderr failure request a stop and wait for both physical close
and the owner's cleanup acknowledgment. Two timed attachment admissions
took 158–320 ms after the fixture had already inspected the mounted disk.
The small warm dispatch fixture reused its admission and added 9.77–19.09 ms
at p95. The 5,002-entry native input recheck recorded 8.50–10.97 ms at p95.
These local samples measure separate stages and workloads. The focused
suite passed 48 tests.

Enrollment, exclusive attachment ownership and recovery in the product
remain open. The production route also needs independent source-version
stability, verified runtime and result custody, and the exact-profile
acceptance runs before automatic confinement can activate.

### U7 design acceptance

The maintainer approved [ADR-0157](../../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md)
and proceeding with [Unit 7](unit-7-input-and-entry.md) on 2026-12-02 after addressing three
design reviews. The accepted plan records single-use clean-turn evidence, input ownership
in both chat hosts, attachment identity at release, the existing interrupt arm priority,
auto-mode disclosure and print's headless read-only floor. The CLI reference owns option
grammar and model diagnostics. The terminal shortcut and take-back evidence are captured
during implementation. No new ADR or runtime dependency is required by the reviewed design.

### U7 terminal key evidence

On macOS ARM64, a clean tmux 3.7b session writing to a raw PTY sent the following
bytes. Each key was delivered independently except the precomposed Meta-Return sequence.

| tmux key | Bytes | Installed Ink parse |
|---|---|---|
| Enter | `0d` | Return |
| Meta-Enter | `1b0d` | Meta and Return |
| Meta-Up | `1b5b313b3341` | Meta and Up |
| Meta-S | `1b73` | Meta and S |
| F2 | `1b4f51` | F2 in the parser, omitted by the public `useInput` key shape |
| Ctrl-Enter | `0d` | Return |
| Separately delivered Esc and Enter | `1b`, `0d` | Escape, then Return |

A coalesced Esc+Return is the same legacy sequence as Meta-Return. Meta-S shares
the legacy Escape prefix with a typed S. The PTY evidence does not verify any desktop
terminal's shortcut settings or an SSH path. The ordinary-arrow take-back fallback
and the two-key idle send have no terminal setting requirement. The optional
single-chord steer takes the existing cut line.

### U7 implementation candidate

The candidate adds the interactive queue to both chat hosts and uses the same bounded release
owner and selected-file recheck. The entry command resolves model flags offline and runs print
through the normal session owner in read-only headless mode. The composed view reserves rows for
the draft, queue, status and keys and carries the auto risk statement in the existing mode choice.

Local verification included the descriptor and manifest tests, the input and dialog timing tests,
the two mounted hosts, and the independently regenerated legend. The compiled CLI was exercised
with a local scripted provider in an isolated operator home, including a cold explicit-model run,
argv text, stdin NDJSON, literal flag-shaped prompts, nested-command refusal and a real PTY.
The candidate passed the workspace lint, types and tests, build and format check, and seam fence
at `adcfb2f6`.

### U7 implementation review round 1

Three independent reads covered the real Home dispatch and queue, the displayed input and mode
experience, and offline entry, billing and print. The real Home had dropped its final queue claim.
The correction forwards that claim through session admission, cancels outstanding preparation on
stop, and makes a card stop reach the session ahead of the picker. Compaction failure pauses the
queue and a held queue Enter cannot release it or answer a newly opened question. A paste ends a
pending wider approval confirmation. Selected file occurrences keep their positions across edits
and take-back. The preview bounds its input and the mode choice includes both existing risk rows
and the queued-turn effect.

Offline selection now uses admitted database metadata and reads live rows from legacy schemas
with the same case fold as the model catalog. Pricing and history keep the selected provider
when live IDs collide. Print publishes its existing JSON terminal event before first SIGINT
closes the output owner. Quiet print omits the routine context-sent notice.

### U7 implementation review round 2

Three fresh reviewers exercised both mounted keyboard owners and the compiled entry path.
Manual release and the busy file picker now pass their Enter claim to the question guard,
and a queued turn keeps its head and stays out of history when persistence is already
unavailable. Repeated picker selections keep separate positions and send one file frame.
A typed occurrence cannot inherit a selection. The narrow queue layout retains the
discard count and Ctrl+C, and identifies the effect of resuming multiple messages in auto.

Fresh, resumed, cleared and reseated chats now take authored pricing from the bound agent's
provider and use that provider's primary catalog row for history. Split print operands are
opaque to the root version parser. Registry-owned stops keep their signal exit status,
and quiet print preserves the explicit instruction trust notice.

The performance correction keeps live-turn layout and status work out of draft-only edits.
An isolated alternate-screen harness used 5,000 keys per host while injecting scripted
stream events. CPU p95, including input reduction, React reconciliation and Ink's draw,
was 0.81 ms in Home and 0.85 ms in standalone. Wall p95 with the harness's render flush
was 0.94 ms and 1.00 ms respectively. The production render cadence is a separate part of
wall latency.

Paired first-paint probes used the minified standalone CLI, an offline provider, real PTYs
and identical timing markers at chat command entry. Against the pre-unit baseline, 20 warm
pairs measured 3.34 ms added p95 and 20 cold pairs measured 2.54 ms added p95. Both meet
the 10 ms target.

At the production render cadence, the 250-token event stream with repeated draft edits
changed the paired median by 7.06 ms in Home and −2.05 ms in standalone across 12 pairs.
The added p95 was 36.96 ms and 21.65 ms, against no-edit paired variation of 28.92 ms
and 22.52 ms at p95. The most loaded synthetic sample, with an edit every fourth token,
took 26.04 ms and 23.62 ms longer at the median. These measure
rendering and input with scripted events on the local host.

### U7 cumulative and security corrections

Both mounted hosts now claim Enter while a turn is still stopping, including an empty
composer. The repeat cannot manually release a waiting message after the idle transition.
The cumulative recheck also verified a real authored fallback with one model string on
two providers. Existing model-keyed attribution remains in force for that ambiguous
authored chain. Explicit selection continues to use the bound provider across a resume
or rebuild. The permanent test inventory was updated after the installed collector
counted twelve additional tests and no new native process fixture.

### U7 local acceptance

**2026-12-02.** Unit 7 passed local acceptance on `development`. Two independent
implementation review rounds followed the candidate `adcfb2f6`. Their verified
corrections landed in `f724c202` and `20de793c`. The separate D64 security sitting
and cumulative recheck led to `0bb2b26b`. A fresh recheck on that application
commit passed all 519 focused cases, including both mounted chat hosts,
selected-file provenance, the headless read-only floor and the authored fallback
regression. The final independent application review had no open finding.

On macOS, workspace lint, types, tests, build, formatting, bundle checks and
compiled smoke checks passed at `0bb2b26b`. The normal CLI suite passed 30,257
tests with 55 skips and the CI-environment suite passed 30,256 with 56 skips.
The package coverage run passed 12,057 tests with 13 skips and measured 95.14%
line and 92.91% branch coverage. The compiled one-shot probes checked literal
flag-shaped operands, the trust notice and the terminal record when stopped by
SIGINT, SIGTERM or SIGHUP. They used an offline provider fixture. The one-shot
first-request probe measured 12 warm pairs against the pre-unit stdin route.
The baseline and print medians were 53.96 and 51.48 ms, with a paired median of
−1.89 ms and a maximum added time of 26.34 ms.

The terminal matrix selected the existing fallback. `↑` takes back the last
pending message into an empty draft. To steer, stop the active turn with `Esc`,
then press `Enter` once idle. The legacy encodings for Meta-Enter and a coalesced
Esc plus Enter are identical, so the optional single-chord shortcut takes the
agreed cut line.

The wire controls finished at `0bb2b26b` before the test inventory changed. That
full gate wrapper detected that `184bde8e` landed during its long-running
controls. That commit changes two declared export-case counts and their
provenance test, with the application tree unchanged. The reruns completed on
a still checkout of `184bde8e`. All 120 filesystem controls, 139 secrets
controls, 23 usage controls and 1,194 acceptance-tool tests passed, along with
the 596-case permanent usage cohort and its 71 joined native children. This is
split local evidence. The multi-platform package and source-map controls run in
CI on the combined MVP-5 work.

### U7 waiting-message follow-up

**2026-12-02.** [ADR-0169](../../../decisions/0169-queued-messages-have-deliberate-next-actions.md) is Accepted and the follow-up passed local acceptance on `development` at `284b7c0b`. A normal completion or a plain composer `Esc` advances all waiting messages as ordinary turns after settlement. The composer preserves the unsent draft and its attachments. The strip shows the waiting count and unnumbered previews. The queue shortcut focuses the next message and offers removal once that preview is readable. Empty-draft `↑` takes back the newest message. `Ctrl+C` stops and pauses from the composer.

Two independent review rounds followed `d6166ef3`. The verified corrections in `2558de4e` and `ab9fdb95` keep the action tied to the visible message and its input owner, including during resizing and transcript selection. They also keep the consequence of `Esc` readable during a removal notice and on narrow terminals. The separate D64 review led to `284b7c0b`, which preserves input ownership across picker and popup dismissals and terminal-reported repeats. The final focused D64 recheck passed all 14 cases in both hosts with no open blocker, high, or medium finding.

The 84-case keyboard suite and normal workspace lint, type checks, and tests passed on macOS. The CLI suite passed 30,289 tests with 55 skips. The first workspace run hit an incomplete result in the existing bounded Undo sweep test. Its isolated run and the unchanged full workspace retry passed. The same application commit passed test isolation, build and format, dependency and bundle checks, compiled CLI smoke, and all 1,194 acceptance-tool tests.

The compiled CLI passed four 80×24 tmux checks with an offline provider fixture. Both standalone and Home advanced two waiting messages after either normal completion or `Esc`, after removing an earlier waiting message. The unsent draft remained in the composer. Both renderers are covered by the mounted tests. The terminal parser maps a coalesced legacy double Escape to `Alt+Esc`. That input keeps the existing stop-and-pause behavior.

The 80×24 alternate-screen benchmark used 5,000 draft edits per host with scripted streaming and three messages waiting. Input, reconciliation, and draw CPU p95 on `284b7c0b` was 0.84 ms in Home and 0.88 ms in standalone, within the 1 ms target. The corresponding pre-follow-up measurements on `fcb700e4` were 0.82 ms and 0.87 ms. This record covers local verification.

### U7 single follow-up turn

**2026-12-02.** The maintainer accepted [ADR-0170](../../../decisions/0170-waiting-messages-form-one-follow-up-turn.md), which supersedes ADR-0169's separate turns. In both interactive hosts, clean completion or a plain composer `Esc` sends the waiting messages and their attachments in one follow-up turn. The group keeps its arrival order and the unsent draft stays in the composer. Empty idle `Enter` sends a paused group. The [chat reference](../../../reference/cli/chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs) owns the resulting behavior.

Two independent review rounds followed `ad72d153`. The first led to `4f18c5c9`, which keeps a group paused when the session's turn cap, budget or request checks refuse admission. The second led to `57941a64`, which keeps the preparing group and new arrivals visible and shows the available `Esc` action in both renderers. The separate D64 review led to `0e61fef1`. A local egress refusal leaves the group waiting. A late receipt belongs to its original attempt and cannot consume a later group. The targeted security recheck cleared the finding.

On macOS, the compiled CLI passed four 80×24 terminal cases using an offline provider fixture. Standalone and Home each sent two selected file attachments in one follow-up request after both normal completion and `Esc`. Each follow-up produced one SQLite user row and left the unsent draft intact. The mounted keyboard suite covers both renderers. The paired 80×24 comparison used 5,000 edits per host during a scripted stream with three waiting messages. Input, reconciliation and draw CPU p95 at `57941a64` was 0.805 ms in Home and 0.826 ms in standalone, under the 1 ms target. The `78e41eeb` baseline was 0.802 ms in Home and 0.834 ms in standalone.

Workspace lint, type checks and tests passed at `257d2e23`. The CLI passed 30,318 tests with 55 skips. Build and format, test isolation, dependency boundaries, bundle closure, compiled CLI smoke and all 1,194 acceptance-tool cases passed at `84254fb9`, before the final test-only legend ledger cleanup.

### Opt-in session and tool-round limits

**2026-12-02.** The maintainer accepted [ADR-0171](../../../decisions/0171-agent-turn-limits-are-opt-in.md). The engine and CLI preference writer are implemented on `development`. Sessions and tasks can continue past the former fixed turn counts. The three optional counts can be supplied by operator configuration, repository configuration or a saved agent definition where applicable. The [configuration reference](../../../reference/contracts/config-spec.md#chat-limits) and [agent YAML reference](../../../reference/contracts/agent-yaml-spec.md#turn-limits) give the ranges, precedence and examples. The `/settings` screen is being built separately and has a typed read and write contract. Saving preferences applies them at the next driver build.

The first independent review led to `7094723e`. Both chat hosts now load saved values at driver build and sustained tool loops leave time for the host to deliver cancellation. The second review led to `e7791c5c` and `a7af4cf9`. A rejecting host delay preserves cancelled-turn accounting and receipts. A long history is copied without overflowing the runtime's argument limit. A capped chat shows the effective count before another submission and preserves the composer and waiting messages. Workflow export checks the node ceiling before writing. The separate D64 review verified that an authoritative repository read observes a failed or narrowed startup mode and that limit validation leaves permission and finite budget checks intact. The corrective rechecks cleared the findings.

Local regressions exercised a 51st chat turn including reopen, 257 tool rounds including SQLite reopen with bounded receipts, and a synthetic 70,000-turn session that reopens and accepts another turn. Both hosts displayed the capped-session recovery controls at 80×24 in the alternate-screen and inline renderers. Budget replay preserved the exact approved amount and stopped on exhaustion. A timed 257-round SQLite fixture completed in 6.94 seconds on the development Mac with a scripted provider and stack capture enabled. This measures the full fixture including replay and is one local sample. Long turns still carry their accumulated tool context on each model request.

Four compiled CLI runs at 80×24 used an offline scripted provider. With an explicit one-turn cap, both hosts displayed the cap before another send and retained two waiting messages and the unsent draft. With the default settings, both hosts sent the two waiting messages in one follow-up request and kept the unsent draft.

The clean `d318b1af` application checkout passed workspace lint, type checks and tests, test isolation, build and format, engine and bundle boundaries, compiled CLI smoke, and all 1,194 acceptance-tool cases. The CLI suite passed 30,335 tests with 55 skips. The pinned collector found 597 permanent usage cases. The new replay case adds no native child. Multi-platform package and map checks remain CI-owned.

### U10 operator settings

**2026-12-02.** The maintainer approved [ADR-0172](../../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md) after reviewing the four supplied reports. D102 records the order and the single D64 review cycle. The correction to the design and roadmap is `d6ee476d`. The writer and registry are in `92bf7445`. The three interactive hosts use the popup from `2be14cde`. The [CLI settings reference](../../../reference/cli/settings.md) owns the visible behavior and the [configuration reference](../../../reference/contracts/config-spec.md) owns key semantics.

The first independent round verified the emitted byte limit, stale source observations, repository path aliases, lost save outcomes after a refresh error, hidden search actions and a long-path confirmation that could not fit. Commit `6ad4d007` enforces the bounded output, preserves the outcome and draft, and allows a complete path review before the save chord. The Home's installation view opens its existing diagnostics. In an 80×24 tmux terminal, the alternate-screen and inline Home both reached filtered search results and saved after reviewing a long explicit config path.

The second independent round verified the remaining repository lookup gaps in linked and automatic writers and the installation search entry. The corrected paths use the active and initial lookup starts, cover canonical and lexical names and pass the re-anchored workspace to provider setup on resume. The independent corrective review confirmed the two reported scope gaps were closed. The dedicated D64 sitting verified S8 and S14, the existing Notes and Undo guards, and local-only settings work under S15. Its findings on ambiguous path display, authored diagnostics and slow held Enter were fixed. The corrective D64 run passed 58 focused tests. The documented final comparison-to-rename interval remains.

The local data benchmark measured 600 warm samples on macOS with a temporary operator file. Opening the popup's data took 0.50 ms p50 and 17.29 ms p95. Dispatching a search filter took 0.013 ms p50 and 0.020 ms p95. One load ran per open, with no reload on search. The measurement ends at host state publication. Terminal measurements include renderer and tmux latency.

<a id="u10-maintenance-acceptance"></a>

### U10 installation and maintenance acceptance

**2026-12-03.** The maintainer accepted [ADR-0173](../../../decisions/0173-settings-maintenance-keeps-preferences-and-history-separate.md) and selected editable preference restore with an exact recovery copy, plus a recoverable archive of this project's settled history. The compiled CLI shows its package version at the top of This install. A source run shows the development sentinel.

The first increment landed in `d5138844`. Two independent reviews and the D64 sitting led to `4e8a53da` and `2696dd95`. They corrected private file and directory checks, receipt fidelity after conflicts, staging identity, distinct path display, and the explanation of Auto limits and inherited caps. The Windows bulk reset is unavailable because this writer cannot establish private durable recovery publication there. The typed row editors remain available.

The second increment landed in `61fa9668`. Two independent reviews and a separate D64 sitting led to `828c2ec3` and `d84f78a0`. They corrected database identity, stale and nested previews, WAL release, held chat owners, exported conversations, unsettled workflow usage, the session usage revision trigger, indexed event paging, ordinary chat Settings admission, and visibility of retained run pins. Archiving applies the existing tombstones using one SQLite transaction. Restoring clears the matching tombstones and returns retained pins to History. Both actions refuse publication when a different connection already uses the database.

The packaged CLI at `d84f78a0` passed both 80×24 terminal renderers on macOS using isolated data. The test checked the runtime version against `--version`, exact owner-only recovery bytes, refusal of an early approval chord, and scoped archive and restore receipts. The SQLite cases cover an independent process, rollback, nested preview refusal, identity replacement, usage and effects, and preservation of the original run and session records. On a local fixture of 500 completed runs and 100,500 events, the preview took 337 ms with a longest input-loop heartbeat gap of 14.6 ms. The synchronous archive publication took 4.8 ms and restoration 2.1 ms. The figures are one local sample.

Workspace lint, type checks, and tests completed all 24 tasks. The CLI reported 30,429 passing tests and 55 skips. The workspace build, compiled CLI smoke, migration synchronization, test-isolation checks, and 1,194 acceptance-tool tests passed. The isolated startup writer controls and both live export notice controls passed with their documented mutations. `021df3d0` aligns the unchanged 257-round replay case with the causal runner's existing 15-second ceiling. The full hosted package, map, and terminal platform checks remain CI evidence.

### U9 build and review

**2026-12-04.** Unit 9's five build steps are on `development` under
[ADR-0174](../../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
and [ADR-0158](../../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md).
The fifth step started at `2b56ef1b`. The first review corrections and
the model picker are in `8fd76bdd`, `9e871269`, `1e505c2d` and `55b3b99b`.
The interrupted second correction round was completed in `1e35f9d1`
and `61c567f1`.

Three new Sol reviewers assessed the corrected Step 5 at `61c567f1`.
They reviewed model authority, cancellation, accounting, operator surfaces,
the closed parser and offline measurements. Follow-ups in `65b51eea`,
`9c2bbbc8`, `1f16351a` and `797841ec` preserve provider response
parts and token usage, preserve model origin through clear and resume,
recheck consent before showing a reviewed mark, expose reviewer diagnostics
in both chat hosts, and keep blocked or cancelled results out of the approval
path. The model picker preserves an unavailable global selection unless the
operator chooses a new one. The contributor harness uses the auxiliary entry
and validates current request parameters and fingerprints before promotion.

The focused CLI run passed 907 tests, including 636 corpus checks. The core
reviewer and auxiliary request run passed 253 tests. The offline contributor
harness passed 21 tests. No real-model result was promoted.

### U9 cumulative review and local evidence

**2026-12-04.** The independent cumulative review and a separate D64 sitting
covered the five build steps through `797841ec`. They checked 1,048 and 1,840
offline cases respectively. The first reviewed the interactive and print-mode
policy, provider request continuity and implementation scope. The separate
sitting checked operator authority, reviewer data and requests, bounded
approval receipts, and the command stop and no-replay rules.

Commits `04514ceb`, `ffdf92b8`, `1acf52c3` and `1b14f5d4` require one native
attempt with explicit successful completion for auxiliary requests, stop before
later sibling calls when the stopped-command budget is exhausted, bind checked
model evidence to the official endpoint, and narrow to Ask before reviewer
fallback or attachment consent when the operator withdraws acceptance.
The real host fixture verifies equality of the next provider request after a
reviewer approval and an equivalent operator approval. A fresh corrective
review passed 729 offline tests and the 21 evaluator tests. Its Gemini
response-shape and evidence fingerprint findings led to `86c7a36e` and
`9a94cb93`. `2aaa6bd0` pins the withdrawal behavior for a new attachment and
the approved reviewer display and receipt semantics.

The local CLI, shared, LLM, engine and database lint, type check and test run
completed all 21 tasks with the Unit 9 corrective code through `2aaa6bd0`.
It recorded 31,913 passing CLI tests, 6,297 core,
2,712 LLM, 1,843 shared and 1,356 database tests. The CLI build and compiled
smoke passed. The evaluator corpus is exercised offline by the shipped
classifier and reviewer path. Provider quality results require a separately
measured and checked artifact. The Windows runbook and hosted package checks
remain platform evidence.

At `4fe5cedf`, all 1,215 acceptance-tool tests and the nine-task CLI lint,
type check and test gate passed. The packaging check at `9319ab26` verifies
that both build configurations include the evaluator fingerprints. `174f35f9`
stores the two hashes as scalar build literals. The rebuilt CLI passed the
finite ESM closure, compiled smoke and 46 focused CLI tests. At 80×24, the
compiled Home Settings search showed the Reviewer setting as Off and the
separate Reviewer model row in both terminal renderers. The isolated parser
echo and Gemini raw text-count controls each passed before and after a mutation
and failed their named assertion while the check was removed. This is the
corrective control run. Earlier step review commits record their own controls.

The pure stop classifier processed 31,400 samples over all 314 offline corpus
rows on the local ARM64 Mac. The median was 0.67 µs and p95 was 3.21 µs.
This measures command classification only.

### macOS managed project lease and enrollment record

**2026-12-04.** Commits `e9df0ac7`, `a655da8a` and `c19ad124` add an
exclusive descriptor-bound operator directory claim, with bounded verification
and retryable release. Two independent reviews and a separate D64 sitting
checked descriptor custody, native bridge validation and invalidation. The
mounted-path controls refuse changed directory identities and permissions.
A separate Node process cannot claim the same directory while the lease is
held and can claim it after release. An independent local process control also
observed the operating system releasing the claim on owner exit.

Commits `9750aadb` and `cea62e40` add the private enrollment record and checked
native publication with no replacement. `ef8d3c11` adds reopening under an
exclusive lease. Independent review and a separate D64 sitting found that
the pathname-based attachment did not prove the backing object, a stale addon
could omit the expected-directory identity check, and cleanup by BSD device
name lacked a binding to the original disk. `78a3f592` adds the backing
vnode check through Apple's registered image helper, verifies the native
capability revision, and uses a single canonical operator home. The mounted
fixture now publishes and reopens a real enrollment.
`d6ef1787` checks the same image helper before and after native admission,
moves descriptor observation to a joined worker, and refuses an incomplete
addon before issuing an attach. `65f24d8d` rejects the prior synchronous
backing observer at the capability check. Its local mounted run passed all
three focused tests and observed 10.21 ms added dispatch p95.

On local ARM64 Darwin 27.0.0 build `26A434`, the earlier mounted fixture
passed with verified private execution and checked publication. Under the
concurrent local test load, the earlier paired fixture's added dispatch p95
was 35.43 ms. The latest local disposable fixture passed with three focused
tests and observed 11.06 ms added dispatch p95 on its fixed commands. These
measurements cover the fixture only. Both system utilities refused an
inherited backing descriptor. The native helper observation independently
proved which file the system held open. Safe detach across interruptions,
product integration, and exact-profile qualification remain open. The
production qualifications list is empty.

### macOS managed teardown candidate

**2026-12-04.** The maintainer accepted [ADR-0179](../../../decisions/0179-managed-macos-cleanup-targets-a-retained-disk-object.md).
`5d12f883` implemented the managed image receipt and retained teardown.
`6c8a7928` answered the first independent reviews by binding the mount and
backing vnode to one live disk-image provider chain, checking provider and
helper exit, and classifying unsettled attachment scope exit. The second
independent review verified the reservation cancellation gap, the status of
an interrupted mount and the missing retry bound. The separate D64 review
verified the retained-root unmount contract and identified the need for a boot
witness, exact-profile disk-image provider evidence, and fixture cleanup that
does not target volumes by a BSD name.

`f9374250` records dispatch at subprocess creation, preserves the receipt
when cancellation precedes dispatch, bounds each teardown stage to three
attempts, and reports explicit uncertainty for interrupted mounts.
Native teardown now derives the backing path from the opened descriptor.
The attachment owner can distinguish one retired utility inventory entry from
the newly attached image after verifying that the old helper, kernel services,
and device nodes are gone. Final confirmation rechecks the retired row's device
nodes before excluding it. Multiple or unproven claims still refuse admission.

On local ARM64 Darwin 27.0.0 build `26A434`, the candidate recorded two busy
unmount attempts without forced teardown and reconciled normal teardown after
the fixture closed its file. Separate interrupted Node processes demonstrated
that a durable attach intent blocks a second attach during the same boot, that
an interrupted live mount stays quarantined, and that a second owner can
reconcile an eject that completed before its final receipt. A prior boot marker
in a test record exercises recovery after a confirmed boot change. The three
focused mounted checks passed, with 9.55 ms paired added command dispatch p95
on their fixed commands. The separate cancellation run confirmed that an
attachment cancelled after the mounted receipt tears down before reporting the
cancellation. One rapid series of reopens passed eject reconciliation and then
refused a later attach before dispatch because the utility inventory still
failed to prove a clean handoff. This sequence has no repeatable passing result.
The kernel calls remain joined if they run beyond the cooperative observation
deadline. The CLI build, typecheck and focused lint passed. The tool-host and
process suite passed 1,555 tests, and the serial native suite passed 84 tests.
The local development addon keeps macOS 11 as its binary deployment target
and resolves `funmount` dynamically. This evidence covers the local prototype.

The broader mounted fixture still uses a device-name cleanup for legacy mount
transitions; use a disposable host for that fixture before it contributes to
platform qualification. Product enrollment and command teardown still need a
shared owner that fences new launches, joins commands and publication, and
keeps confirmed command results distinct from unresolved cleanup. The exact
profile must establish that the original disk-image provider keeps the same
backing object through eject, run interruption controls during the OS operation,
and pass the three complete integrated qualification runs. Automatic
confinement remains unavailable on macOS and Linux.

### macOS attachment reopen and command ownership

**2026-12-04.** `80db92cf` preserves up to four retired media identities and
stops new work before the mounted owner joins active work and starts native
teardown. `3ab6b5ac` corrects history ordering and rechecks each inventory.
The corrective review found that pruning before the mount could lose a witness
on cancellation or on the first mounted observation. The intent now preserves
the complete predecessor, and the confirmed mount records the bounded survivor
set. The independent security review required fresh I/O Kit and device-node
checks. A reported BSD name either has no current service and node, or is bound
to the new verified disk-image object before a retired row can be excluded.
A fresh attach intent records the native boot UUID. Scope output returns the
confirmed callback value together with separate attachment and lease release
facts.

The local Darwin 27 ARM64 fixture passed all three checks. It verifies rollover,
cancellation before dispatch, retained device identity, and the close fence
with an actual child in the mounted scope. The fixed prepared-view commands
measured 9.97 ms paired added dispatch p95. The normal CLI writer refused a
file under the managed mount because its path includes the protected operator
store. The positive checked publication fixture uses a separate mount path.
The maintainer subsequently approved a separate checkout root in
[ADR-0180](../../../decisions/0180-managed-macos-checkouts-have-a-separate-mount-root.md).
The managed teardown test also runs as an advisory job on the disposable
`macos-26` runner. The job exercises this fixture independently of the existing
provider smoke. Product enrollment, full runtime admission and exact-profile
qualification still govern activation.

The required CI run on `425e801f` timed out in the Home provider picker save
test. `aa4db87a` uses the shared popup retry behavior without an unbounded
selection loop. Both picker and provider-setup routes passed the focused local
run. Enforced package coverage passed 471 files and 12,459 tests with 13 skips.

### Separate macOS checkout root

**2026-12-04.** The maintainer accepted ADR-0180 in `856fe946`.
`74972c51` separates the checkout mount from the private image and records.
The first review moved native path and metadata verification before dispatch
in `ce67ae1c`. The second review and D64 sitting led to `132cbce9`: native
custody locks the original directory, verifies the kernel mountpoint bit
through the pre-attach descriptor, and confirms the active APFS root and
kernel media before admitting mounted work. It retains the mount route
through the detached receipt. A failed route check invalidates the existing
admission and still allows independent teardown after the route is restored.
The separate security recheck of `132cbce9` found no blocking issue in those
corrections. The native unit suite passed 84 tests with five ignored controls.

On ARM64 Darwin 27.0.0 build `26A434`, native managed version 9 passed the
three mounted tests. The fixture verified the separate mount's enrollment,
reopen and inode restoration, joined a real child before teardown, and used
the normal CLI file writer in the independent checkout. The same writer
refused the operator record. A parent permission change refused admission
and input validation. The existing admission stayed invalid after restoration
and a fresh admission passed. The fixed prepared-view fixture with its own
adapter measured 11.51 ms added dispatch p95. Product enrollment, provider
activation and the exact-profile verify loop have separate evidence gates.

The [hosted advisory run on `97afde77`](https://github.com/HodeTech/Relavium/actions/runs/47269176922)
passed all six legs, including the disposable `macos-26` fixture at managed
version 7. `97afde77` also moves the reviewer test after its build inputs exist,
compares deterministic outcomes independently of timing measurements, and
updates the installed CLI check for the resume credential probes. Locally,
1,194 acceptance tools tests and 21 reviewer tests passed. Installing the
CI-built artifact outside the repository with Node 24.22.3 passed all ten
installed CLI smoke scenarios after correcting the acceptance assertion.

The first-enrollment fixture in `6c131d06` and `62ffe7b4` persists provisional
image custody, learns the APFS volume UUID, materializes a pinned Git revision
and requires the verified checkout and detached receipt before finalizing
enrollment. The fixture cancels a first attachment after native custody is
confirmed, then checks the incomplete enrollment refusal and the successful
retry. It verifies that an uncommitted source edit remains in the original
checkout. The second review preserved a completed checkout receipt across
reentry and reconciled a possible receipt write before teardown. A separate
disposable reattach changed the mount device number while preserving the
APFS volume UUID, checkout inode and birth timestamp. The saved checkout
identity uses those persistent fields and verifies the current device when
it is mounted. The corrected mounted suite passed three tests.
The separate security check required a durable start mark before Git can
write the checkout and an orderly detached receipt before enrollment. An
interrupted checkout that already created its directory remains a recovery
case. The fixture refuses enrollment and a second mount attempt for that
receipt.

The [required run on `97afde77`](https://github.com/HodeTech/Relavium/actions/runs/47269176935)
passed all four installed CLI legs. Its Ubuntu workspace suite reported one
failure out of 31,991 CLI tests because a BSD `sed` fixture inherited the
Linux runner's parser dialect. `3053ddb0` selects the BSD dialect explicitly
for that fixture. The focused local stop and differential suite passed its
99 tests.

### Descriptor-bound macOS checkout enrollment

**2026-12-04.** The maintainer accepted [ADR-0181](../../../decisions/0181-managed-macos-provisioning-retains-the-checkout-destination.md).
The enrollment flow persists the approved source, full commit, mount route
and image size before creating the backing image. The native adapter authenticates
the signed Git process and its working directory before it runs. Its bounded
source object snapshot stays in private operator storage. Only the selected
commit pack reaches the image. Publication uses an exclusive rename and a
receipt containing the stage operation, directory identity and checked tree digest.

On ARM64 Darwin 27.0.0 build 26A434, the mounted suite passed all four cases,
including enrollment and reopen through the host entry point. It recovered an
intact prepared stage under a new project claim and a published checkout whose
completion receipt had been interrupted. The source staged object remained
outside the published repository. The native profile passed 85 Rust cases
and the Node lifecycle checks, with five diagnostic or subprocess
fixtures ignored by the standard suite. The fixture cut points use orderly
detach, with the fresh-process pending-mount verification still due.

A built CLI in a disposable terminal showed the exact allocation and left the
operator home empty after the operator cancelled the preview. Confirmation
created the enrolled checkout. A separate `chat --managed` process opened the
pinned files and a signal after native custody restored the original directory.
An earlier signal during attachment can still leave an uncertain mount with its
receipt preserved. The platform gate requires recovery and ordinary confined
dispatch evidence through the managed session.

The later review required a private mount reservation across project names and
an image-allocation receipt before the create utility. The mounted suite now
interrupts the create utility's result handoff, checks the existing sparse APFS
image and finishes the same approved request without replacing that image.
Another name attempting the same mount receives a refusal before image creation.
The CLI quotes each approved path reversibly and distinguishes expected refusal
from an unconfirmed effect. Signal shutdown can restore the original mount
before the final inventory receipt is available to the next open.

### Managed macOS command-host candidate

The candidate now receives the mounted project's retained attachment through
the ordinary chat session factory. A real `createNodeProcessCapability` test
uses the private view for `/usr/bin/awk`, confirms its output and publishes the
new file through the checked writer. Twelve paired `/usr/bin/true` runs on that
same small disposable checkout measured 8.26 ms warm added p95 on local ARM64
Darwin 27.0.0 build 26A434. The fixture uses an explicit candidate gate. Its
runtime scope is currently Apple-signed `true`, `awk`, `bash` and `sh`.

The follow-up checks the child's observed working and scratch directory
identities before the ready receipt and probes the actual managed route during
candidate detection. It retains separate typed Git inspection and protects
common dependency and cache directories. The corresponding twelve-pair local
sample added 21.91 ms at p95 on the small fixture. The built CLI reached provider
setup after attachment using one signal owner and restored the original mount
directory after leaving setup. A pre-entry image utility refusal can be retried
after its no-start receipt, while an unconfirmed entered allocation stays held.

The [hosted run on `b29ddb85`](https://github.com/HodeTech/Relavium/actions/runs/47290780390)
reached the `ejecting` receipt after the completion-record interruption. The
next revision repeats the same detached-inventory proof within the existing
teardown deadline. The wider verification corpus, fresh-process pending-mount
recovery and three exact-profile runs remain open. The production qualification
list remains empty.

Under [ADR-0182](../../../decisions/0182-managed-macos-commands-bind-launch-and-publication-receipts.md),
the native adapter now obtains changed bytes from the admitted view and supplies
the checkout parent and existing target version to the checked writer. The
mounted production-path fixture confirmed creation and replacement, refused an
operator replacement with identical bytes, and prevented a generated instruction
file below an existing subdirectory. Review corrections verify the new file mode
and each destination parent's access before the first write. When the second
destination parent was read-only, neither planned write was published. The
native launch receipt holds the private working directory, scratch and selected
Apple system executable until the command has finished. Twelve paired warm
`/usr/bin/true` calls added 16.35 ms at p95 on the small fixture. That sample
exercises launches without publication. Ordinary C1 eligibility,
interrupted-view recovery and platform qualification remain open.

An operator write between two checked publications left the first file
confirmed and the later write uncertain. The CLI preserved the command's output,
and the session effect record separately preserved exit status, confirmed-write
count, possible subsequent write and cleanup status. The SQLite fixture checks
that this metadata survives an ambiguous settlement and stores no session
command output in the effect row. In a separate packaged CLI terminal exercise,
`SIGTERM` during provider setup returned 143, restored the original mount
directory and recorded `detached`.

The local managed ARM64 candidate also ran the ordinary Auto `node --test`
verification with official Node 22.23.1. It admitted the signed runtime,
verified the running process before starting the tests and published the
expected output file. A follow-up exercised the registered `run_command`
through the same Auto policy, closed the SQLite connection and reopened the
published-write receipt. The small fixture's paired no-output control added
15.53 ms at p95 in that run. The broader 20-workload comparison, exact-profile
containment corpus and fresh-process interrupted-view recovery remain open.
Independent review confirmed a further release blocker. The signed starter
and its original process group can be verified on this candidate. The
ordinary Node runner's later process identities and complete retirement
remain unresolved. Automatic activation stays gated. The follow-up keeps
uncertain command effects out of automatic continuation and prevents
managed attachment teardown while the command lifetime is unconfirmed.

### Limited managed macOS verification candidate

Under [ADR-0183](../../../decisions/0183-macos-command-qualification-requires-complete-workload-custody.md),
the mounted Auto fixture ran explicit in-process tests using signed Node 22.23.1
on ARM64 Darwin 27.0.0 build 26A434. The verified Node process applied Seatbelt
before test entry, received its launch grant and closed the startup channels.
The test observed a refused ordinary subprocess, ran an in-process worker thread
and published a checked file. An absent literal test file is refused before
launch without invalidating the backend. Existing Verify-kind grants keep their scope.
Reopening the SQLite connection preserved the result and confirmed-write count.
After review, the host also verified the working directory of the live signed
process and required the bootstrap to acknowledge its launch grant before any
publication. The Auto-to-Ask transition retains ordinary grant checks when
consent is withdrawn while verification is pending. The latest paired no-output
warm control added 21.88 ms at p95. Node's
test discovery precedes the bootstrap on these builds. The limited profile still
needs exact-profile checks for startup, interruption recovery and distribution
artifact custody before it can be enabled in settings. The general 18-of-20
compatibility gate still applies to broad automatic confinement.

The attachment record now binds the private view before a workload can use it.
For the in-process command it also records the verified process birth stamp
before sending the launch grant. The local APFS fixture reopened the committed
view receipt after normal command retirement and confirmed deletion of the
recorded directory. A native recovery control preserved a directory with a
mismatched anchor or child identity and removed the exact view after its scratch
directory was already gone. The view keeps its original boot identity across
recovery attempts, and failed initial writes remain reconcilable under the
retained custody handle. The earlier-boot recovery path uses positive media-absence
and mount-route checks before opening the recorded directory. Cleanup persists
an emptied receipt before removing the final anchor and reconciles a lost
release acknowledgement from the exact stored receipt. A disappearing directory
without the empty proof remains unresolved, as does a same-boot uncertain
attachment. A mounted fixture displaced a completed attachment with a simulated
older-boot receipt, cancelled the first reattachment before dispatch, and then
recovered the view on a second verified attach. A physical restart and the full
exact-profile acceptance remain open. The local no-output warm control added
18.88 ms at p95.

The packaged CLI also exercised the attachment through separate processes on
local ARM64 Darwin 27.0.0 build 26A434. It restored the original mount directory
on a normal managed chat `SIGTERM`, left a same-boot uncertain receipt held, and
recovered the bound registered APFS image from a simulated earlier-boot receipt
in a fresh CLI process. The checkout file survived unchanged and the final
attachment receipt was `detached`. The boot value was fixture data. This run
exercised the separate-process and physical-media paths without rebooting macOS.

The operator opt-in now has a settings row under **Models & permissions**. It
starts Off, checks the verified managed macOS profile before publication, and
applies to the next eligible managed chat. The runtime checks the exact platform
and Node version again. The launched, signed runtime reports the same full Node
version before it can enter the selected tests. General qualification does not
admit the in-process form without its own opt-in and runtime qualification.
`/clear` and model reseats reload the preference. Settings and `/mode` update when
the managed check completes, and `/mode`, `/permissions`, and `/doctor` show the
limited scope and version-specific command. The production qualification list
is empty while acceptance continues.

On ARM64 Darwin 27.0.0 build 26A434, signed Node 22.23.1 and 24.22.3 produced
the same test output and file bytes when run directly and through managed Auto,
after normalizing reporter timings. In the same fixture, a started workload
that reached its deadline retired and released its private view. Its pending
file never reached the checkout. The no-output warm controls added 21.34 ms
and 16.50 ms at p95, respectively. The Node 24 test host used the matching
SQLite prebuild in a disposable directory while the checkout command retained
its normal launch environment. These are scoped fixture runs.

The [macOS 26 hosted run](https://github.com/HodeTech/Relavium/actions/runs/47306300819)
exhausted three attempts to acquire the unmounted image's raw media for eject.
The native path now drops the retired filesystem descriptor after confirmed
unmount. It allows more pre-eject busy retries within the existing eight-second
window, with the same held media and route checks before every attempt.

Two later macOS 26 runs passed retained-media teardown in the mounted fixture,
then refused the checkout-based Auto candidate during preparation. The
advisory fixture now reports the refusal's cause for investigation.
[First run](https://github.com/HodeTech/Relavium/actions/runs/47311111651) ·
[Second run](https://github.com/HodeTech/Relavium/actions/runs/47312838466)

The next macOS 26 run reported a signature refusal for `/usr/bin/stat`.
The wrapper continues to require an Apple signature. It accepts the two exact
system identifiers when `/usr/bin/stat` and `/usr/bin/readlink` are verified
as the same root-owned file. A standalone `stat` still requires its own
identifier. The local Apple-signed pair reported `com.apple.readlink`.
[Hosted refusal](https://github.com/HodeTech/Relavium/actions/runs/47314059787)

On `9971805f`, three local mounted checkout runs passed on ARM64 build
`26A434` with signed Node 22.23.1. The no-output warm controls added
15.99, 16.42, and 16.02 ms at p95. The same tree passed the checkout fixture
with signed Node 24.22.3 at 15.88 ms p95. Both versions passed direct-output
and file parity and correlated the retired view with the timed-out workload.
The final source security sitting found no actionable issue in the opt-in
and paired signature changes.

Hosted build `25G332` reported `com.apple.stat` and passed the signature
stage on `9971805f`. That run then held the mount because command-view release
was unconfirmed. The next advisory run reports the first checkout error before
the teardown error and publishes the checkout log as soon as the step finishes.
[Hosted checkout run](https://github.com/HodeTech/Relavium/actions/runs/47315904881)

The checkout step passed all four tests on hosted build `25G332` at
`8fd138ca` with signed Node 24.22.3. It confirmed direct-output and file
parity, workload retirement and withdrawal of the timed-out view without
publishing its file, and the exact image teardown. The 12-pair no-output warm
control added 177.61 ms at p95 on that runner. That observation exceeds the
acceptance interval and requires a complete exact-profile performance run.
The production list has zero qualified profiles.
[Passing hosted checkout step](https://github.com/HodeTech/Relavium/actions/runs/47318172292/job/144990475166)

The fixture now uses 20 warm-ups and 200 alternating direct and confined
launch pairs. Local build `26A434` added 15.92 ms p95 on Node 22.23.1 and
16.39 ms p95 on Node 24.22.3 with that protocol. Hosted build `25G332` passed
the first Node parity command and failed to start the next Node test, before
its measurement. The replay handles a retry of the exact emptied view and
releases the unstarted launch when a route check refuses after native
preparation. The local APFS fixture verified the repeated empty-view check
and the 200-pair measurement again.
[Hosted follow-up](https://github.com/HodeTech/Relavium/actions/runs/47319204821/job/144994010583)

The full CLI rerun passed 31,933 tests. The acceptance-tool suite passed all
1,194 tests after the permanently collected usage cohort was pinned to the
597 cases Vitest now collects.

### First managed Node confinement rollout

[ADR-0184](../../../decisions/0184-enable-the-first-managed-node-confinement-profiles.md)
records the maintainer's direction to enable the three exact signed Node
profiles and open the MVP-5 PR on the available evidence. The hosted macOS 26
ARM64 checkout passed on build `25G332` with Node 24.22.3. It added 66.14 ms
at p95 over 200 warm launch pairs. The local checkout passed with Node 22.23.1
and 24.22.3 on build `26A434`. Operators can opt in under
**Models & permissions** in Settings.
[Passing hosted checkout step](https://github.com/HodeTech/Relavium/actions/runs/47320419578/job/144998178882)

### MVP-5 close-out checks

| Area | Evidence and remaining checks |
| --- | --- |
| U1–U7 | Each unit has a local acceptance record above. The [waiting-message follow-up](#u7-single-follow-up-turn) and [opt-in limits](#opt-in-session-and-tool-round-limits) govern the latest queue and composer behavior. |
| U8 | [The first managed Node profiles](#first-managed-node-confinement-rollout) are available for opt-in. [Exact-profile qualification](unit-8-os-confinement.md#8-acceptance-criteria) still governs expansion and general automatic confinement. |
| U9 | [Implementation and review](#u9-cumulative-review-and-local-evidence) passed local validation. The [reviewer harness](../../../../tools/reviewer-eval/README.md) verifies the offline pipeline. A real-provider measurement needs a selected model and its configured credential. Reviewer defaults to Off. |
| U10 | [Operator settings and maintenance](#u10-maintenance-acceptance) passed local acceptance. The [settings reference](../../../reference/cli/settings.md) describes the available actions and platform limits. |
| Final gate | The [phase exit criteria](../mvp-5.md#9-acceptance-and-exit-criteria) require the final-head gate and hosted checks. The [Windows terminal runbook](../../../runbooks/windows-interrupt-evidence.md) and the [manual usability protocol](../mvp-5.md#24-success-measures) hold the real-terminal and participant evidence requirements. |

## Current-project macOS confinement candidate

[ADR-0185](../../../decisions/0185-confine-eligible-commands-from-the-current-project.md)
was accepted after the design review. The normal Home and interactive chat
now share the candidate's readiness and operator settings. A separate
project grant binds native source verification and output publication.
The macOS profile table for this route started with no enabled entries.

Local ARM64, Darwin 27.0.0, build 26A434, official Node 22.23.1. In a
disposable Git project, an eligible test read edited tracked bytes,
excluded a fixture secret, published a checked file, refused publication
after a source edit, and observed grant withdrawal from a second owner.
Withdrawal after the first of two writes kept the confirmed effect and
refused the remaining write. The defensive review added reviewed root
identity, cross-process dispatch admission, runtime ancestor verification,
credential-path matching and independent cleanup custody. Replacing the
source directory refused both a stale confirmation and a later publication,
and the private view was released. The grant observation remains attached
to the chat across model reseats, including memoryless chats. The second
review verified the strict protected-operand route and added operator
recovery for a replaced checkout and withdrawal after runtime removal.
In the normal Relavium checkout, the in-process tests in
`tools/usage-coverage-controls/outcome.test.mjs` passed on the first and
three repeated commands in each of two local observations. Readiness
took 8–10 ms. Initial preparation took 3,988–4,525 ms. Repeated
preparation took 1,076–1,197 ms. Total dispatch took 4,496–5,074 ms
initially and 1,578–1,721 ms on repeated commands. The preparation figures
measure the additional work inside the confinement launch path. They exceed
the existing warm startup budget before the rest of the acceptance matrix.
The accepted rollout in ADR-0184 applies to its managed checkout entries.

### First current-project Node confinement rollout

[ADR-0189](../../../decisions/0189-enable-the-first-current-project-node-confinement-profile.md)
enables the local ARM64 profile on Darwin 27.0.0, build `26A434`, and
official signed Node 22.23.1. The maintainer approved the opt-in rollout
with the measured preparation cost. The global Node switch and project
grant remain separate. Wider rollout remains subject to the complete
platform qualification.

The local rollout check ran the normal checkout with the production profile
table. It verified the grant-required state, the global opt-in check, and
four successful in-process test runs. Initial preparation took 4,221 ms.
Repeated preparation took 1,122–1,157 ms. The regression group passed
154 tests. CLI lint, typecheck and build passed.

### Skill discovery, path input and context settings

[ADR-0190](../../../decisions/0190-skills-use-the-slash-picker-and-reviewed-imports.md)
adds the interactive picker and the reviewed copy into `.agents/skills`.
Tests exercised Home startup through the chat's approval and original
request, late catalog matches, and path entry on both chat surfaces.
Local macOS import tests exercised the private, no-replace directory
publication, unchanged original files, missing companions at publication,
cancellation and retry beside interrupted staging. Ordinary filesystem
tools and skill discovery exclude the temporary namespace.

[ADR-0191](../../../decisions/0191-settings-controls-automatic-context-compaction.md)
adds the automatic compaction switch and percentage in Settings. The
operator value is saved separately from its effective project or workspace
override. Fresh Home chat and `/clear` tests cover reading a changed or
reset value. The [skills](../../../reference/cli/skills.md) and
[settings](../../../reference/cli/settings.md) references cover operator use.

### PR #104 review follow-up

On 2026-12-05, the [CI run for `f9679dba`](https://github.com/HodeTech/Relavium/actions/runs/47407298807)
showed eight causal-control jobs stopping at their shared acceptance-tool check.
The GitHub aggregate then failed. Workspace checks, coverage, Windows smoke,
all eight native builds and the four installed CLI checks passed. The advisory
Node 22 floor job was cancelled at its 55-minute limit during the serialized
CLI test run. **2026-12-06:** [ADR-0206](../../../decisions/0206-node-22-compatibility-is-verified-in-two-tiers.md)
retires that per-commit full-suite model: the commit leg now runs typecheck, a targeted
runtime-sensitive slice and build, while the complete Node 22 suite runs sharded nightly and on a
manual `node-floor-full` dispatch. The floor and the Node 22.0.0 installed-CLI check are unchanged.
The permanent usage cohort now collects 598
cases and the two secrets controls covering `commands/chat.test.ts` expect 198.
The local acceptance-tool run passed all 1,194 tests with these exact counts.

The [SonarCloud gate](https://sonarcloud.io/dashboard?id=HodeTech_Relavium&pullRequest=104)
reported reliability C against the required A. Its issue API classified one
finding as a bug: S7727 on a unary path-folding callback. The call now passes
one argument explicitly. The other gate measures already passed.

The follow-up keeps possible `find` start points in the approval check and
stops at a recognized wrapper beyond the inspection limit. It checks named
instruction paths at each wrapper's effective directory, forwards the latest
Node opt-in to chat builds, holds plain command lines for Notes review, and
quotes context delimiters in source bodies. An uncertain Undo outcome reaches
the model with inspection guidance. Settings explains the Skills dependency
and the reviewer disclosure names the eligible remote changes. The
[permission reference](../../../reference/cli/command-permissions.md#confinement-in-auto)
now describes both opt-in macOS routes and their different pre-launch outcomes.
Local lint, type checks and build passed. The first parallel workspace run hit
test deadlines and stale expectations for the notices under revision. The
nine affected CLI files passed on retry with two workers after those expectations
were corrected. The fresh and resumed Home tests passed with the updated opt-in.

On the [hosted managed macOS fixture](https://github.com/HodeTech/Relavium/actions/runs/47407298538/job/145301149086),
the same head confirmed retained teardown and recorded 28.12 ms added p95
for the managed dispatch pairs. The separate warmed `true` probe recorded
35.67 ms added p95. This supports the fixture conditions on that build.
The ordinary current-project path still needs a behavioural self-test of its
native profile and automated evidence through the production qualification
table. The typed Git launcher still uses the hardened separate path for
managed and current-project macOS, leaving ADR-0156 §5's confinement promise
unresolved. Same-boot attachment recovery needs its own platform evidence.

Open review items also include preserving skill-turn attachments through
consent, popup key ownership in real terminals, resuming active context under
a reduced budget, and classifying unresolved forward Undo intents. The
reviewer evaluated-model list is empty. The 80-entry import bound includes
`SKILL.md`. In-place completion publishes that manifest separately and sends
at most 79 support entries to its native proof, so the reported rejection
at the allowed total does not occur through the import entry point. A local
native import at the exact 80-entry bound passed.

### PR #104 macOS confinement follow-up

The current-project readiness check now runs the same native Seatbelt profile
as an in-process Node dispatch, using a signed private image of the selected
runtime and synthetic data. It checks that view and scratch writes succeed,
and that reads and writes outside the profile, protected writes, loopback
and subprocess creation are denied. It caches successful checks by platform
and runtime identity. Readiness never opens the project volume. Launch still
verifies the live grant, runtime and checkout inputs independently.
The macOS probes use a checked private directory under the host temporary
root for their fixtures. They require process-group retirement before accepting
a result or cleaning up the directory. An unconfirmed probe retains its fixtures.

Typed Git uses the qualified read-only Seatbelt path with the existing
hardened Git launcher. Status, log and the inventory used for a current-project
copy stay bound to the live checkout. Readiness for Git is independent of the
Node test grant. A failed policy or launch check on a supported profile refuses
inspection. Failure to identify the macOS version also refuses the read. The
[command-permissions reference](../../../reference/cli/command-permissions.md#confinement-in-auto)
describes when this applies.
Current-project readiness also verifies that the confined Git launcher starts.
Apple's Git shim receives a fresh version check through the selected signed
Git executable.

The already published `b1727798` head passed SonarCloud. Its workspace job
stopped at ESLint on an unsafe matcher assignment in the Settings regression
test. The follow-up uses typed row assertions.
[GitHub workspace check](https://github.com/HodeTech/Relavium/actions/runs/47431627793/job/145388853000)

On ARM64 build `26A434` with signed Node `22.23.1`, the production-table
normal-checkout fixture passed the self-test, typed status, checked publication
and grant withdrawal. The unsigned runtime fixture remained unavailable.
Cold readiness took 1.20 s in the final isolated fixture with the Git check,
above the 150 ms target and within the 3 s approval deadline. The managed
checkout fixture also passed typed log inspection and in-process Node
dispatch. Its 200 warm dispatch pairs measured 16.90 ms added p95 after the
first review and 67.51 ms in the final run.

### PR #104 Settings and skill import follow-up

Settings uses titled dividers for the Confinement and Reviewer groups. The
[skills reference](../../../reference/cli/skills.md#import-a-skill) describes
how the Import tab omits candidates whose exact project destination already
contains a manifest. Checked review still reports a conflict when a manifest
appears after listing.

Two independent review rounds checked the Settings frames and import flow.
The fixes preserve focus through rescans, refresh imports independently of the
catalog, retain marked choices through a transient read error, and refresh
after a cancelled review settles. The final eight focused suites passed all
158 tests. An earlier full local workspace run passed lint and type checking.
The CLI suite had one failure in the existing multi-pass Undo cleanup test.
The Undo journal file passed on an isolated retry, with 13 passing tests and
three platform skips.
