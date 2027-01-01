# Usage coverage causal controls

This offline required-CI and author/reviewer command exercises ADR-0104's eight acceptance groups against
physical copied sources. It supplements ordinary package tests; a successful invocation
is not independent review, provider evidence, an invoice claim or whole-W8 acceptance.

```sh
pnpm check:usage-mutations
```

A targeted diagnosis can run one declared mechanism with
`pnpm check:usage-mutations --mechanism native-whole-zero`. The result explicitly records that
selection; it is not a complete eight-group result. No test-name filtering is used.

## Execution and evidence

The runner captures tracked and nonignored authored untracked source, fixtures, migrations,
configuration and current replay tools into physical OS-temp files. It compares the complete
source inventory, HEAD and logical index before and after capture and execution. Concurrent
source edits invalidate the invocation. The developer checkout, installed dependencies and
frozen replay bytes are never mutated. Keep the source stable while running this command.

Each entry in [mutations.mjs](mutations.mjs) removes one declared accounting mechanism in the
copy. Its fixed, mutated and byte-exact restored phases run the same whole files in fresh
processes with independent caches and reports. The runner retains complete case identities,
statuses and diagnostics. Every phase, including the permanent baseline, refuses duplicate
`(file, case identity)` pairs; equal case names in different files remain distinct. A nonzero exit alone never establishes causality: the declared
semantic assertion must fail at its predeclared whole-file case identity and fixed signature in
[causal-witnesses.mjs](causal-witnesses.mjs). An unrelated assertion, even in the same file, cannot
certify removal. Negative orchestration controls reject unrelated markers/cases, runtime failures,
empty inventories and failed or absent positive controls. Import, collection, readiness and timeout failures invalidate the
control. The exact-query mutation is deliberately outcome preserving: only the native SQL
`USAGE_QUERY_NOT_EXACT_IDENTITY` guard fails; the whole activation file stays positive.

Node and Vite share [exact workspace mappings](source-graph.mjs) for every supported export.
Unknown workspace subpaths and unowned physical source/dist targets are refused. Every admitted
installed external file is pinned by physical package, size and SHA-256; Node's CommonJS entry
also checks the real resolved target before executing it. Native SQLite uses the installed
platform ABI, with captured bytes, rather than claiming a portable historical native binary.

Source instrumentation records module-body entry, not execution of a particular mutated branch.
Behavioral causality comes from the separate fixed/removal/restored semantic case and signature.
Source instrumentation inserts a synchronous call into the evaluated module body without
rewriting physical product files. It preserves TypeScript source maps and the hashbang. The
runtime record includes the actual PID/thread, physical source path, original raw-source SHA,
manifest SHA and fixed/mutated/restored identity. Loader/transform activity is preparation only.
The exact native-test `ts-resolve-hook.mjs` helper has a separate loader-thread preparation
journal; all product-runtime witnesses require thread zero. An unexpected threaded source body
invalidates the run. Child commands own a POSIX process group so timeout cleanup kills descendants
and awaits close; Windows follows the existing single-child best-effort cleanup convention.
Native crash controls additionally require the actual invoked CUT, SIGKILL and joined close,
plus worker, database and mechanism module-body records from that child's PID.
The permanent cohort also pins exactly one loaded-but-unready startup control. It must
record spawn → WAITING (not a readiness barrier) → readiness timeout → joined SIGKILL
close in that order, with the same child/caller identity and actual DB/worker source-body
witnesses. Only that declared control may omit CUT/LOCKED; ordinary children still
require their real barrier. Direct negative controls reject missing/reordered/foreign
records, a normal exit or an undeclared child trying to use the exception.

The [frozen replay driver](../budget-replay-compat/README.md) independently owns its current and
predecessor source/dependency boundaries. Current producer bytes join this runner's manifest;
frozen bytes retain their Git/archive/supplement authority. The ordinary-gate predecessor runs
before the basis assertion. Session round trips exercise all eight old writer operations,
subsequent new writes and estimate release. Default required replay smoke assertions remain.

All raw evidence is retained under the printed `relavium-usage-controls-*` OS-temp directory,
including incomplete invocations. `summary.json` reports completion only after exact restoration,
identical case inventories and final source/dependency identity checks. The extracted native and
shared 100,000-case scale files run separately from repeated small mutation cohorts; permanent
crash, lock, receipt and scale tests remain part of ordinary package CI.

Two price controls now operate on the common parts of the displayed estimate.
`unqualified-reported-cost` returns an amount without its qualifications.
The historical `unconditional-free-zero` control forces a numeric zero even
when evidence is incomplete. Its witness distinguishes that zero from a
confirmed zero estimate.

Each ordinary phase retains its five-minute outer watchdog. The one complete permanent
cohort pins 677 cases and 71 joined native children, including Wave 2's two DB readiness
controls. The change from 671 to 677 added one `session-usage-query` refusal,
one `chat/repl-info` case for unpriced versus missing usage, one
`commands/chat` partial reply after tools and three `render/tui/session-view-model`
cases for empty or preliminary replies and visible empty completion.
The cascading-reference refusal and the five CLI additions start no native children. The mixed denial and skipped search case in
`render/tui/session-view-model` adds one case without a native child
([ADR-0260](../../docs/decisions/0260-finish-chat-after-a-failed-search.md)).
CLI UAT F07 adds four cases in `render/tui/session-view-model` for
whitespace-only replies, tool-only completion, usage on blank replies and
a limit or filter stop without text. None starts a native child.
The busy-command warning lifecycle in `render/tui/session-view-model`
adds one case without a child. The MVP-12 UAT follow-up added two cases in `render/tui/session-view-model`
for pre-dispatch denials in the inline and full-screen renderers. Neither
starts a native child. The earlier MVP-12 change from 631 to 652 includes 21 cases. The first
13 are described below. Setup and task restoration added one, chat naming
and recovery added three, log and parser coverage added two, and closed
output and native usage added one each. The native child count stayed at 71.
MVP-12 Step 4 adds four write refusals and a smaller batch hint
in `render/tui/session-view-model` without extra children. Step 3 adds two repeated-dispatch cases in `render/tui/session-view-model`,
two cases in `chat/repl-info` for the usage hold and connection disclosure and
one exit case and two pinned drag-copy cases in `commands/chat`. A session listing case in `commands/chat-list`
checks the interactive accounting projection. These add no native children. PR #108 adds two plain chat diagnostic cases in `commands/chat` for HTTP 400
and unconfirmed delivery with invalid reasoning metadata. Both use captured output
and add no native child. The PR #107 review adds one collected `commands/chat` case for the bounded
headless `/agent` notice, with no additional native child. MVP-7 adds ten `commands/chat` cases for refresh, queue and resume
behavior. [ADR-0225](../../docs/decisions/0225-keep-web-evidence-at-the-turn-limit.md)
adds two `render/tui/session-view-model` cases for exhausted search and page
corrections. Neither change adds native children. MVP-9 adds two `commands/chat` cases for an account change during
teardown and construction of a replacement chat, with no additional native children. The cohort includes six CLI chat cases for live export notices, refusals
and transcript rendering, two `logs` cases for its header's one-line floor and
one for its skipped-row note (PR #97 review), and one `chat/repl-info` case for the `/models` notice's
question-tool disclosure (ADR-0133); these add no native children. MVP-8 step 1 adds 58 cases to `commands/logs` (the `--failed` and `--follow` views, their notes and their stop rules, 2026-11-22); no other cohort file changed, and no native child was added. MVP-8 step 3 adds ten cases, nine to `render/tui/home-projection` (the Home's strip and Attention rows) and one to `commands/chat` (`/workflows` over the catalog cap), and no native child (2026-11-23). MVP-8 step 5 and its review follow-ups add 19 cases to `commands/chat`, `commands/logs` and `render/tui/home-projection` (the Home's `/agent` sheet and bound-agent view, the doctor's transcript-safe config fault, the `logs --follow` sleep grace and the strip's backoff and retry rows), and no native child (2026-11-24). The PR #102 review's fixes add two more cases to the cohort's files (582 in all, measured by the real collection), and no native child. MVP-11 step 2 (2026-11-24) rewrites the `/clear` notice's tests in `chat/repl-info` (three cases for the two it had: the notice names no id and no shell command on either surface), one more case (583 in all, counted from the collection: 33 `it(` entries at the step's base, 34 now), and no native child.

The turn cache-share regression in `d00a12d9` adds one case to `render/tui/session-view-model`.
The isolated macOS cohort collected 584 cases and retained all 71 joined native children.
The MVP-5 Unit 7 chat and session-view regressions add twelve collected cases and no native children.
ADR-0171 adds one durable 257-tool-round chat reopen case and no native children.
The managed command result disclosure adds one in-memory transcript case for
confirmed writes after a turn is interrupted.
MVP-6 adds two collected cases (600 in all); the subsequent PR #105 follow-up adds one more collected case (601 in all); the source-only collection includes
the shared authoring package. PR #106 adds five cases in `commands/chat` for
provider selection and restored chat repair. The native-child count remains 71.
PR #110 adds two `logs --follow` checks for hidden runs, covering both text and JSON output without additional native children.
The general review adds six live-buffer Unicode cases and one usage-fold
case for calls preceding the coverage basis. The native-child count stays at 71.
Its outer watchdog is calculated from the existing five-minute setup/general
allowance, 71 existing 20-second native-case bounds and the existing ten-minute DB scale
bound (38 minutes 40 seconds total). Individual test/readiness
bounds, both full 100,000-case scale controls and process-group cleanup remain in force.
The watchdog and exact case/native counts are recorded and checked; an incomplete or
shortened cohort cannot pass. The TypeScript compiler is physically verified on its first
load per owned runtime state and reused for that state's transforms; every product-source
transform still verifies its own physical bytes. Final dependency checks remain mandatory.

The governing contracts are [ADR-0104](../../docs/decisions/0104-unknown-provider-usage-is-durable-cost-uncertainty.md),
[usage evidence](../../docs/reference/shared-core/llm-provider-seam.md#6-usage),
[coverage events](../../docs/reference/contracts/sse-event-schema.md#the-runevent-union) and
[session persistence](../../docs/reference/shared-core/database-schema.md#session-usage-coverage-foundations--adr-0104).

## Required CI and bounded metadata retention

The offline `usage-mutations` job and local `pnpm gate` split the workload into two independent
shards. Each uses the frozen lockfile and its own source copy and evidence directory.
`--shard 1/2` runs all 23 mechanisms in declaration order and checks all eight groups.
`--shard 2/2` runs the entire permanent native and scale cohort with its existing watchdog.
Each summary lists its members. A successful shard sets `shard.complete` to `true` and leaves
`complete` at `false`. Both shards must pass. The required `ci` job waits for the usage matrix
and wire controls and rejects failure, cancellation, skipping or absent results.
Local `pnpm run ci` still runs the complete commands without sharding.

When `RELAVIUM_ACCEPTANCE_EVIDENCE` names an outside-source directory, the runner exports only
allowlisted reports, process diagnostics and module journals, including incomplete-run evidence.
Export is bounded to 20,000 files/256 MiB and never includes the copied graph, native databases,
caches or executable dependency archives. CI retains that metadata for seven days. The full raw
OS-temp evidence remains available locally; a failed export cannot replace the primary control
failure. A hard-killed process may leave incomplete metadata, which cannot certify acceptance.
