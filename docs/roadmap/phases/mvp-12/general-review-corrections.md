# General review corrections for PR #111

The review used the development tree at `c05c119ab` as its correction
baseline on 23 December 2026. The rows below group related observations
from the 75-item register. Evidence links point to tracked contracts and
tests. The original private reports stay outside the published tree.

## Runtime and CLI

| IDs | Decision and regression evidence |
| --- | --- |
| R01, R11 | Check all generated template sites with the engine's reference collector, including agent system prompts. Test grant, route, size and serialization boundaries in [reviewed drafts](../../../../packages/authoring/src/reviewed-draft.test.ts). Check dynamic MCP grants against the namespace, allowlist and available host inventory. Preserve hand-written authoring and the built-in `mcp_call`. |
| R02, R03 | Keep opaque JSON keys through durable events and vendor data, reject ambiguous snapshot identifiers, and share bounded canonical encoding for schema comparisons. See [run events](../../../../packages/shared/src/run-event.test.ts) and [canonical values](../../../../packages/shared/src/canonical.ts). |
| R04, R05, R36, R37 | Count [normalized fan-out](../../../../packages/core/src/limits.test.ts) once, keeping the raw limit. Refuse invalid stream capacities and [unmeasurable ordinary events](../../../../packages/core/src/engine/size-bounds.test.ts). Repeated clock failure ends local iteration with an uncertain outcome. The [delivery tests](../../../../packages/core/src/engine/engine-event-consumption.test.ts) cover the local stream. Host retirement still requires attribution and positive acknowledgement under the existing [host work contract](../../../../packages/core/src/engine/host-work-registry.test.ts). |
| R06, R17 | Exercise interleaved Responses replay, malformed layouts and streamed adapter endings. Keep late usage evidence without letting a later frame change the answer or selected tool. See [provider tests](../../../../packages/llm/src/adapters/openai-responses.test.ts). |
| R07, R08 | The observed catalog axis is `context`. A `tokens` discriminator would discard valid prices. Exclude unsupported axes, guard the output cap and retain context size as metadata. Round whole charges exactly and keep unsafe costs unpriced with the estimate reserved once. See [snapshot checks](../../../../packages/llm/src/catalog/snapshot-guard.test.ts) and [allowance tests](../../../../packages/core/src/engine/agent-runner-allowance-settlement.test.ts). |
| R09 | Preserve the [protocol limits](../../../reference/shared-core/provider-protocol-profiles.md). An explicit operator ceiling also applies to Responses streams. Test both an omitted limit and an explicit 8 MiB in [route transport](../../../../apps/cli/src/providers/route-transport.test.ts). |
| R10, R13 | Stop an overbroad name lookup with guidance to narrow the filter. Limit each [backfill batch](../../../../packages/db/src/session-effect-turns.test.ts). Keep a failed reconciliation visible in [Home](../../../../apps/cli/src/home/drive-home.test.ts) and on stderr without losing machine output or revealing raw exceptions. See [run startup](../../../../apps/cli/src/run-core/prepare-run.test.ts). |
| R12, R43, R46, R66 | Built-in account removal now enforces the documented confirmation even at the command boundary. Explain non-interactive flags, reject repeated path overrides, check working directories at execution and refuse saved unsupported endpoints. Re-adding the built-in account repairs the route. See [provider commands](../../../../apps/cli/src/commands/provider.test.ts) and [CLI contract](../../../reference/cli/commands.md). |
| R14–R16, R39–R41, R69, R70 | Clip while scanning, unify native prompt measurement and rendering, preserve Unicode boundaries, dismiss selection state with its popup and withhold invalid times. The landing already recomputed its editor window after measuring the notice. Pin that behavior and test [prompt wrapping](../../../../apps/cli/src/popups/wrap-estimate.test.ts). |
| R31–R33, R47 | See the [resource review](#literal-search-resource-review). Keep the Git approval requirement and require explicit literal project files at the CLI. Model commands still use preparation. Share a minimal child environment and omit unused clipboard pipes. See [process checks](../../../../apps/cli/src/engine/tool-host/process.test.ts). |
| R34, R35 | Keep primary and cleanup failures distinguishable, preserve billed receipts and await actual host retirement. Refuse a busy migration under [ADR-0270](../../../decisions/0270-refuse-contended-migration-after-timeout.md). In a manual timing check a second connection stopped with SQLite busy after 10.3 s, with zero tables migrated. The retry applied all 67 migrations after release. |
| R38, R45 | Find fitting compaction boundaries by growth and refinement. Admit dependent instruction files only after their parent receives capacity. Distinguish skipped children from budget omissions in the [instruction footer](../../../reference/cli/instruction-files.md#10-budget-and-loud-truncation). |
| R42, R44, R67 | Give domain, endpoint, symlink and local-consent failures typed, specific recovery. Check registration URLs before reading fields. Bound stdio credentials, [recheck retired network custody](../../../../apps/cli/src/mcp/network-custody.test.ts) and enforce [MCP result limits](../../../reference/shared-core/mcp-integration.md#discovery-and-result-ingress-bounds) including empty parts. |
| R50, R51, R75 | Share skill limits, history batch constants, exit codes, connection restoration and migration cutoffs. Test [journal parity](../../../../packages/db/src/migration-stamp.test.ts), genuine predecessor schemas, [two-process startup](../../../../packages/db/src/migrate-lock.e2e.test.ts), origin, quoting, parser depth, catalog digest, model kinds, credential masking, provider conformance and draft bounds. Migration 0066 was already implemented. The published [migration files](../../../../packages/db/drizzle/) are unchanged. Predecessor tests now apply a [journal prefix](../../../../packages/db/test-support/migrate-through.ts) in place of reverse SQL fixtures. |
| R61–R65, R68 | Name the reviewer exports, remove unused retention and delegation paths, keep public compatibility arguments and the documented adapter composition boundary. Extract shared leaves for rendering and macOS identity. Expose media fixtures via `@relavium/shared/test-vectors`. Replace unchecked projections with typed construction. |
| R71, R72 | Keep the original stop marker and distinguish partial run attempts. Test complete counts beyond the displayed tools, mandate identity, summary reduction and receipt disagreement. Keep the exercised name-edit branch and existing YAML selection. Fix display helpers and remove stale comments. |

### Additional decisions from the individual reports

- [Exact command matching](../../../../packages/shared/src/command-line.test.ts)
  preserves quoted whitespace. A direct Node process on macOS successfully
  launched a temporary executable named with two spaces. Unquoted whitespace
  still supplies no program. This also keeps the publisher's catalog contract
  unchanged.
- Keep the [Responses qualification harness](../../../../apps/cli/src/engine/official-responses-pilot.ts).
  Its fixture-only path is deliberate. Keep the deprecated parser parameter for
  callers, even though the CLI no longer supplies it.
- Scope the [route review layout](../../../../apps/cli/src/providers/route-review-pages.ts)
  to interactive paths. Offline provider definitions remain usable without a
  terminal renderer. The bundle closure check guards that separation.
- Keep the existing private-address policy and document the exact ranges.
  The [tool host](../../../../apps/cli/src/engine/tool-host/process.ts)
  checks literal Git files against project policy and the physical workspace
  even though the gate is currently unavailable.

## Literal search resource review

On 23 December 2026 a separate reviewer examined the file access lifecycle,
cancellation, match positions and work accounting under
[ADR-0142](../../../decisions/0142-a-literal-search-is-linear-and-its-work-budget-charges-what-it-reads.md).
The line cursor advances past each LF, charging the final empty line too.
It avoids a whole-file array and yields to the host every 16,384 lines.
The reviewer confirmed the file, scan, match and ignore ceilings and the
existing path and cleanup checks. Four focused suites passed 185 tests.
A subsequent [cancellation test](../../../../apps/cli/src/engine/tool-host/fs-mvp3.test.ts)
schedules an abort inside one dense file and checks the number of polls
before it takes effect.

For a local comparison, write 64 files of 1 MiB apiece into a temporary
workspace. Search case-insensitively for the absent literal `needle`.
Each row records a single observation. Both runs reported the work limit
and no matches.

| Repeated content | Files fully searched / read | Before | After |
| --- | --- | ---: | ---: |
| LF | 63 / 64 | 4,587 ms | 1,056 ms |
| `a` then LF | 42 / 43 | 1,815 ms | 794 ms |

Keep the existing charge. One long ASCII line can still occupy a synchronous
pass up to the per-file limit. Work units bound the algorithm per call.
Wall time, total memory and concurrent calls require separate measurement.

### First runtime review

Three reviewers checked the first nine commits through `c8eadaff3`.
Regression checks now cover timer cleanup during startup and lease retirement,
a missing local terminal after a buffered pause, a failed outbox read,
split graphemes and real protected file targets in a checkout fixture.
Project MCP allowlists once per validation. A migration refusal now gives
the operator a reason to wait for other instances. See the
[run tests](../../../../packages/core/src/engine/engine-event-consumption.test.ts)
and the [shell dispositions](../../../reference/cli/commands.md#failure-classification-and-remedies).

OpenAI Chat Completions, DeepSeek and Gemini retain the first confirmed
quantities as partial evidence when a later terminal observation conflicts.
See [OpenAI stream ownership](../../../../packages/llm/src/conformance/openai-stream-usage-ownership.test.ts)
and [Gemini usage ownership](../../../../packages/llm/src/conformance/gemini-usage-ownership.test.ts).

### Second runtime review

A fresh review by three agents through `d987f003d` reproduced a stalled end
when an abort subscriber failed. Notify the remaining subscribers, preserve
the primary failure and expire grace if a host cannot arm its timer. A
late executor still owns its lease until it joins. Reconciliation warns
once about unavailable lease storage and failed writes while leaving ordinary
contention quiet. Test both transports' [timeout guidance](../../../../apps/cli/src/commands/mcp-registration.test.ts).

Compare aggregate usage as well as individual counters. Only the selected
candidate can confirm a final receipt. Keep the separate [mutation
inventory](../../../../tools/usage-coverage-controls/README.md) exact with
671 cases and 71 native children. The seven additions cover six Unicode
boundaries and a usage fold before its coverage basis.

## Tooling, CI and documentation

| IDs | Decision and regression evidence |
| --- | --- |
| R18–R22, R60, R73 | Keep remote cache access on three Linux workspace steps. Hash the shared test setup and opt-in measurement switches. Keep the isolated usage runner's source overrides out of package CI so it exercises built DB code. Exclude output and private state from format inputs. Dry-run inspection retained CLI and shared sources. Pin Ink and keyring to the versions already resolved. Typecheck ESLint configuration and use the repository Node release for website CI. The [scheduling tests](../../../../tools/ci/workspace-scheduling.test.mjs) run real empty and below-floor Vitest fixtures. |
| R23, R48–R50 | Check promotion syntax and family ownership before writing or reporting. Limit worker streams and record incomplete outcomes. Resolve tool entrypoints through the physical path. Bound CLI shutdown, DB regeneration and test discovery. Share native build, Docker and comparison helpers. See [reviewer fixtures](../../../../tools/reviewer-eval/eval.test.mjs) and [bounded input checks](../../../../tools/ci/bounded-io.test.mjs). |
| R24–R30, R55–R59 | Align [architecture](../../../architecture/README.md), [reference](../../../reference/README.md), [reviews](../../../standards/security-review.md), roadmap milestones, tutorials, skills and provider setup with the shipped CLI. Separate planned features from qualification evidence. Keep both manual editions in sync and resolve old agent links. Check [ADR lifecycle and dates](../../../decisions/README.md), documentation indexes, paths and fragments in [CI](../../../../tools/ci/markdown-links.test.mjs). |
| R51, R52 | Run the CLI Web and MCP thresholds separately from package coverage. Require named platform suites on their respective hosts. Exercise all five opt-in Undo measurements in the [nightly and manual workflow](../../../../.github/workflows/node-floor-full.yml). The [native budget race](../../../../apps/cli/src/engine/budget-decision-native-races.test.ts) uses the engine's manual clock to consume one-shot timers even before acknowledgement. |
| R53, R54 | Adopt the [evidence maintenance procedure](../../../runbooks/maintain-review-evidence.md). Check indexes and duplicate groups without deleting historical evidence. Preserve original artifacts until verified restoration and retention decisions allow disposal. Remove dependencies on ignored files from public guidance. |
| R74 | Derive model labels and routes from the selected configuration. Bound catalog and qualification input. Use the release commit for manual source links. Revalidate scripts and documents, cache public artwork for one hour, clean stale owned uploads under the lock and support bundling outside the checkout. Keep unused station artwork under [assets](../../../../assets/website/) outside the 8 MiB archive. See the [deployment runbook](../../../runbooks/deploy-website-to-hetzner.md) and [packaging tests](../../../../tools/website/test-packaging.py). |

### Verification decisions

- The challenged sixteen fragments resolve through existing HTML aliases.
  The ADR-0213 discovery link resolves too. The old ADR-0066 filenames
  remain as historical text beside a working link. The index checks cover
  270 decisions. Date and status are compared with each original record.
- The CLI popup tests wait for the desired state, then observe the
  [input settle period](../../../../apps/cli/src/home/provider-popup.test-support.ts)
  before pressing Enter. A visible prompt alone does not admit a decision.
  Keep the real child shutdown window and the long-input performance checks
  that distinguish a regression from an ordinary result.
- Keep the [established coverage scope](../../../standards/testing.md#coverage-expectations).
  The package run reports shared, DB and core even when the required floors
  apply only to LLM and MCP. The Web job measures a defined CLI subset.
- The native loader checks the build evidence's Node version. The reported
  restriction on the operator's Node 23 process did not follow from that
  code. The builder policy remains intact. No Node 23 qualification is claimed.
- The receiver's service policy already protects system configuration on
  supported hosts. Keep TLS policy scoped to hosts with confirmed coverage.
  Deployment and qualification on remote machines are separate operations.

### First integration review

Three independent reviewers checked the second step at `0306a3e6f`.
A second reviewer promotion without rebuilding the shared package lost
the first entry in a local reproduction. Read the actual declaration,
preserve unrelated entries and require a calendar date. Resolve Git
consistently for candidate and source checks. Surface worker failures
before trying to read a missing report.

The fourth slice of the five-file authoring workspace exited with no
tests. Run that workspace once on the first leg and verify named paths
in the other cohorts. Add Web coverage to both local profiles. Keep
evidence jobs separate from ordinary benchmark switches. The isolated
causal timeout control exceeded its process launch window under parallel
load. Give its outer watchdog room for copying and startup while retaining
the fifteen-second case and hook checks. Publish a complete PID before
the process-tree test reads it.

The standalone tutorial now distinguishes the development CLI from
0.1.1 and explains additional roots. The engine guide separates shared
turn logic from recovery. Verify static agent bookmarks with scripts off
and Turkish fallback when example data is unavailable. All six languages
still expose the selected provider and model.

### Second integration review

Three new reviewers checked correctness, qualification and the operator
experience through `6cbd140a7`. A repeated reviewer promotion could still
rewrite a formatted list. Compare formatted bytes and check the source
again after formatting. The [regression tests](../../../../tools/reviewer-eval/eval.test.mjs)
exercise repeated and successive promotions. Use the same Git lookup in
the CI tests and keep the stand-in installation outside the checkout.
Check new Vitest packages for empty nightly slices in the
[scheduling suite](../../../../tools/ci/workspace-scheduling.test.mjs).

The [CI tutorial](../../../tutorials/cli/run-a-workflow-in-ci.md) now uses
a local workflow. The compiled CLI returned the expected greeting and
count. A wrong count failed the pipeline. An invalid number returned
exit 2 from the CLI and left standard output empty. The guide also
describes how to retain access to a parked run. Without workflow data,
the website keeps the example controls disabled and offers a localized
terminal link. The [browser check](../../../../tools/website/smoke.mjs)
covers both states.

## Decisions on remaining review questions

- [ADR-0252](../../../decisions/0252-allow-isolated-managed-development.md)
  keeps ownership under ADR-0251 proposed. [ADR-0240](../../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md)
  retains the existing ADR-0228 admission rules. Keep dated planning
  decisions as snapshots and use the roadmap for current status.
- Reject extra fields in stored agent sessions as in session messages.
  Use [chat](../../../glossary.md) in the interface and agent session for
  the engine concept. In the [first run](../../../usermanuals/en/getting-started/first-run.md),
  Ctrl+N cancels confirmation. Esc returns from results.
- An explicit zero rate makes a cache read free. When the rate is missing,
  use the full input rate. See the [pricing tests](../../../../packages/llm/src/pricing.test.ts).
  Keep the [diagnostic backstop](../../../reference/shared-core/diagnostic-secret-backstop.md)
  limited to documented shapes. Keep arbitrary content out of diagnostics.
- [Auto](../../../standards/security-review.md) still requires the
  current interactive authority checks. Desktop key custody, database
  encryption and egress require separate review when that host exists.
  No desktop implementation was certified here.
- Keep the five-second readiness limit. Nine local barriers took 470 to
  649 ms. The [earlier Linux record](../phase-2.5.5-hardening-and-remediation.md)
  also measures expiry and child retirement. A [session host](../../../../apps/cli/src/chat/session-hosts.ts)
  without positive retirement keeps the database open, including on
  unexpected close rejection.

## Local verification before the PR review

The workspace run covered the runtime changes on macOS arm64 with
Node 22.23.1. The final integration corrections through `5fbedb4b0`
received targeted tooling, site and document checks.

| Check | Observed result |
| --- | --- |
| Turbo lint and typecheck, build | 20 of 20 tasks, 7 of 7 tasks |
| Turbo test, serialized workspaces, up to ten workers | 14 tasks without cache hits, 53,315 tests passed and 105 skipped |
| Enforced coverage | 14,505 tests passed, 13 skipped. Combined lines 94.73%, branches 91.52% |
| CLI Web coverage | 983 passed, 1 skipped. Lines 92.27%, branches 85.72% |
| Node compatibility selection | 2,974 tests passed on the local Node version |
| Acceptance tools and reviewer evaluation | 1,262 passed and 26 passed respectively |
| Undo | 45 cases passed including the five opt-in measurements |
| Site | 15 receiver and 6 packaging tests passed. Chromium checked six languages and 18 templates. Both manuals matched their sources |
| Mutation controls | Six wire controls passed. The usage control `native-whole-zero` passed 62 baseline cases, detected 15 expected failures and restored 62 passes |

The frozen offline lockfile check, formatting, tools lint and typecheck,
import and bundle checks, database synchronization, catalog contract,
CLI bootstrap and smoke, budget replay, media packaging and overflow
capture passed. All 116 filesystem, 141 secret and 23 usage mutation
anchors matched once. This checks source alignment only. Full mutation
execution and the hosted OS and Node version matrix remain CI evidence.

Both `smoke:cli-package` and `check:map-controls` stopped at `INCOMPLETE`.
The local manifest contained only the current Apple Silicon component.
The [package check](../../../../tools/native-fs/assets.mjs) requires the
complete release inventory from the same sources. The [local gate](../../../../tools/ci/local-gate.mjs)
assigns those two checks to CI. No hosted checks, publication or deployment
are claimed for these commits.

## PR #111 review follow-up

The two follow-up reviews examined `bdfb0346a`. The preceding counts describe
the earlier run. Tests added for existing behavior provide coverage. The
failure cases below identify the behavior that changed.

- The [provider tests](../../../../packages/llm/src/adapters/) cover direct
  and streamed totals, cumulative media usage and conflicting receipts.
  The adapters retain billable evidence on protocol and cleanup failures.
  The [provider contract](../../../reference/shared-core/llm-provider-seam.md)
  records the decision on late Gemini blocks.
- [Engine recovery](../../../../packages/core/src/engine/engine.ts) reports
  incomplete cleanup once, keeps the first failure and avoids handling
  an already drained outbox record twice. A heartbeat that cannot rearm
  stops the run. The [migration lock tests](../../../../packages/db/src/migrate-lock.test.ts)
  exercise a short wait and check the default timeout separately.
- [MCP credential tests](../../../../apps/cli/src/mcp/network-custody.test.ts)
  vary the stored decision, revision and account set before retirement.
  Stdio secrets have the same byte bound on entry and retrieval.
  Closing the confirmation stream cancels provider key removal.
  [Git commits](../../../reference/shared-core/built-in-tools.md) require
  explicit files and a final check before spawn. The prompt editor keeps
  its limited desktop environment.
- [Prompt layout](../../../../apps/cli/src/render/tui/home-native-rows.test.ts)
  accounts for page controls, the wait marker and wide input. The context
  report distinguishes skipped parents from the token budget. Incomplete
  runs tell the operator to check external changes before retrying.
- [Tool resolution](../../../../tools/ci/tool-entry.mjs) excludes the running
  and target checkouts. The [native tests](../../../../tools/native-fs/delivery.test.mjs)
  cover Docker cleanup races. Scheduling checks cover the platform suites,
  Web thresholds and the isolated Undo timing build.
- The [website tests](../../../../tools/website/test-receiver.py) cover
  cleanup during publication and rollback. Static errors require
  revalidation. Manuals and model snapshots publish by atomic replacement.
  The browser checks cover the translated fallback and revision links.

The initial 40 commits remain intact. The `U10` reference in `e7ee447cc`
groups R11 tool references and the MCP result limits in R42, R44 and R67.
The earlier long commit bodies remain in published history. New messages
use the [commit style](../../../standards/commit-style.md).

### Two review rounds on the follow-up

Three reviewers examined the initial changes through `b5b53bc26`. Three
fresh reviewers checked the corrections through `f0527652f`. The following
checks address findings reproduced in those rounds.

- [Parked run tests](../../../../packages/core/src/engine/run-lease.test.ts)
  verify that failed timer setup after reacquisition still retires the
  lease. The [file-backed outbox](../../../../apps/cli/src/engine/terminal-outbox.test.ts)
  now reports failed removal and retries without duplicating a terminal.
- [Gemini](../../../../packages/llm/src/conformance/gemini-usage-ownership.test.ts),
  [OpenAI](../../../../packages/llm/src/conformance/openai-stream-usage-ownership.test.ts)
  and [profiled chat](../../../../packages/llm/src/adapters/profiled-chat.test.ts)
  cover late media on rejected frames. A malformed quantity can establish
  that media was involved. Pricing still needs a valid quantity.
- The [80×24 render test](../../../../apps/cli/src/render/tui/home-app-root-height.test.tsx)
  checks the combined chat and card. The [registration tests](../../../../apps/cli/src/commands/mcp-registration.test.ts)
  check corrections for inherited settings and credential-bearing URLs.
- [Record ownership](../../../../packages/shared/src/owned-record.ts) adds
  plain data checks and a shallow copy at domain boundaries. The catalog
  export matches the existing publisher pins without changing the pins.
- Native evidence runners require their own checkout. The namespace
  argument witness supplies its own executable fixture. New documentation
  collections require an index and the ADR checker accepts every lifecycle
  state in the documentation standard.

### Concurrent diagnostic recording on macOS

The [compiled check](../../../../tools/cli-bootstrap/diagnostics.mjs) on
[the first follow-up run](https://github.com/HodeTech/Relavium/actions/runs/51310416713/job/158513381849)
found the serial log and none of the four concurrent logs. All five
commands produced the expected output. The runner did not report the
internal writer timings.

On macOS arm64 with Node 24.24.0 the recording count and identity checks
passed in 12 isolated trials. Three concurrent copies at background priority
reproduced the missing logs in all three trials. Local
timings showed successful joins followed by initial polls whose replies
the parent did not process before the timeout during command loading.

The [controller](../../../../apps/cli/src/diagnostics/controller.ts) now
awaits that first bounded check before dispatch. Settings still starts
its check immediately. The [regression tests](../../../../apps/cli/src/diagnostics/controller.test.ts)
hold the reply across command admission and cover Settings activation.
All six trials in two subsequent batches at the same priority retained
the serial and four concurrent logs. The timeout, withdrawal checks,
shutdown budget and required number of recordings are unchanged.
The complete local bootstrap suite passed on Node 22.23.1.

### Nested Seatbelt detection

The [150 ms deadline](../../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md)
and exact refusal reason still apply. After platform and wrapper checks,
the [provider](../../../../apps/cli/src/engine/tool-host/confinement/provider.ts)
tests for a refused profile using a fixed, restricted `/usr/bin/true`
command from `/`. It verifies process group retirement before continuing.
An explicit nesting refusal now avoids the scratch directory, listener
and Node probe. A successful preliminary check grants no access. The full
behavioural check still governs admission.

Seven concurrent runs of the [nested check](../../../../apps/cli/src/engine/tool-host/confinement/provider.test.ts)
at background priority on local Apple Silicon took 159–193 ms before the
change and 77–124 ms afterward. All returned `nested-sandbox`. The
non-nested candidate test also passed. These local timing samples do
not qualify an Intel or hosted runner.
