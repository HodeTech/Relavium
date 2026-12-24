# Deferred tasks — closed record

> Last updated: 2026-12-24

Use [planned work](deferred-tasks.md) and [parked findings](deferred-tasks-parked.md)
for outstanding work. This record preserves fixes, decisions and their evidence.
Earlier descriptions reflect the review date. The dated disposition governs each
entry, including older plain `DONE` and `DECLINED` bullets.

## Website installer lifecycle scripts

- [x] **PR #108 · Sonar `shell:S6505`** — Website and CLI packaging owners.
  The [final PR analysis](https://github.com/HodeTech/Relavium/runs/153217651532)
  and [merge analysis](https://github.com/HodeTech/Relavium/runs/153219039580)
  reported security rating C against required A for [the Bash installer](../../site/install.sh).
  Its standard global npm install permits dependency lifecycle scripts to run
  as the installing user. On 2026-12-16 the maintainer accepted that risk for
  the current site publication and requested open tracking. The finding
  was [initially open on main in Sonar](https://sonarcloud.io/project/issues?id=HodeTech_Relavium&branch=main&issues=AaJ9mkBDbpwonfn7gHga).
  No exclusion or gate change was applied.

  On 2026-12-17 the [PR #109 merge analysis](https://github.com/HodeTech/Relavium/runs/154479554501)
  again rated security C on `main`. Sonar listed this same issue at
  `site/install.sh` line 13 as the only open vulnerability in its new-code
  period. The installer was unchanged between `6d7f4c291` and `24d861616`.

  On 2026-12-24 the [PR #112 merge analysis](https://github.com/HodeTech/Relavium/runs/159048445563)
  reported the same security rating and finding at `a4d074050`. The file
  still matches `6d7f4c291`. The passing PR analysis applies to the PR diff.

  In a disposable home on macOS arm64 with Node 22.23.1, install
  `relavium@0.1.1` locally using pnpm with `--ignore-scripts` and no
  side-effects cache. The version command passed. Running the
  [first example](../../site/hello.relavium.yaml) failed when opening run
  history because `better-sqlite3@12.11.1` lacked its native binding.
  This control isolates the effect of disabling scripts. It does not
  exercise a global npm installation.

  On 2026-12-24 repeated the control with the [0.2.0 rehearsal
  archive](phases/mvp-10.md#pr-112-merge-checkpoint), macOS arm64,
  Node 22.23.1 and pnpm 9.12.3. With scripts and the side effects
  cache disabled, the installed version command passed, the sample
  exited 9 and opening an in-memory database confirmed a missing
  `better-sqlite3@12.11.1` binding. In a separate temporary installation,
  allowing only that package to build enabled the sample and history
  readback. A local fixture with an unlisted postinstall hook stayed
  inert. Its marker appeared when invoked separately as a control.
  These local pnpm results leave the global npm installer decision open.

  [ADR-0271](../decisions/0271-stage-the-website-cli-installation.md)
  moves the website installer to a private npm prefix. On 2026-12-24,
  the [offline checks](../../tools/website/test-installer.py) exercised
  npm's directory rebuild with synthetic hooks, including an unrelated
  package and another copy of the same driver version. Both stayed idle.
  A missing native binding, CLI version mismatch, cancelled download or
  failed build stopped activation.

  Tested the published package in disposable homes on macOS arm64
  (Node 22.23.1, npm 10.9.8 and 12.2.3) and Debian containers on arm64
  (Node 22.23.1, npm 10.9.8) and emulated x64 (Node 24.22.3, npm 11.19.1).
  Each ran the keyless file example and read its history. A missing
  version failed on both Linux hosts and preserved the working command.
  On macOS the npm 12 global example also passed in a temporary prefix.
  A separate npm 12 trial substituted the verified PR #112 dispatch
  archive for the unpublished candidate and simulated its registry URL
  in the fixture lockfile. The updated launcher reported 0.2.0, directed
  the user to Home and passed the example and history checks.

  Closed 2026-12-24. The [merged Sonar analysis](https://github.com/HodeTech/Relavium/runs/159134623008)
  passed at `5cd609f92` and Sonar recorded the issue as fixed. The
  deployed script matched the reviewed file. The [published MVP](phases/mvp-10.md#verified-publication)
  passed clean macOS and Linux installations. The [site checks](../../site/README.md#manual-and-installer)
  cover installer validation. The Windows npm route is separate.

## MVP-10 release notes

On 2026-12-23 the [0.2.0 changelog](../../apps/cli/CHANGELOG.md#unreleased)
closed three documentation items for [MVP-10](phases/mvp-10.md).

- The highlights include editing and approvals, the Home workflow browser,
  command isolation and the subsequent chat, model and recovery changes.
- The upgrade steps warn that a newer process can settle a live 0.1.x run
  after the [lease grace period](../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md).
- The [preflight test](../../apps/cli/src/commands/run.test.ts) exercises all
  four unsupported workflow grants. The compiled CLI returned exit 2 for
  each in a temporary home. Earlier releases could fail at first use or
  finish without calling the tool.

## MVP-12 interactive checks

On 2026-12-19 the nine implementation items below had local evidence
on `development`. See [integrated results](phases/mvp-12/results.md)
for qualification limits. The [PR #107 timeout](deferred-tasks.md#pr-107-provider-label-timeout)
keeps its recurrence trigger.

### Baseline and inventory

- [x] **Command coverage.** The [matrix](../../apps/cli/src/render/tui/surface-matrix/surface-matrix-completeness.test.ts)
  matches 218 states. Include automatic first-run setup and a live
  standalone run. Exercise the old native mode prompt only as a
  synthetic full-height header fixture.
- [x] **Popup placements.** The [registry](../../apps/cli/src/commands/repl-registry.test.ts)
  checks that every registered placement has a declared module path
  that exists. The matrix requires a separate witness on its host. The three inventories cover 65 popup placements.

### Layout and input

- [x] **Unsent work.** [Step 2a](phases/mvp-12/implementation-log.md#step-2a--unsent-work)
  records the Home and chat interruptions and the protected discard
  path. First-run secrets stay outside draft retention.
- [x] **D1 inspection.** [ADR-0254](../decisions/0254-keep-twelve-inspection-rows-at-the-terminal-floor.md) adopts the [78×23 frame](phases/mvp-12/visual-system.md)
  at 80×24. Keep the target and message visible. A one-row Ask reason
  reduces the twelve-row base to eleven evidence rows.
  The earlier 14-row estimate did not account for those rows.
- [x] **D7 approval.** Under the maintainer's delegated MVP-12 authority,
  Codex retained the [ADR-0129](../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md)
  limit of 12 rows for the docked approval card at 80×24. The
  [second integrated review](phases/mvp-12/implementation-log.md#step-8c--second-integrated-review)
  verified 984 frames. Combine related warnings and
  show keys that work in the current state. The [command host cases](../../apps/cli/src/render/tui/command-card-host.test.tsx)
  include masked and shortened commands and a denial in both chats.
  Shortened targets and masked values keep Allow locked until inspected.
  Off-screen argument rows can limit wider grants while still allowing
  a one-time decision.
- [x] **Conjunct scripts.** [ADR-0253](../decisions/0253-admit-bounded-conjuncts-in-structured-questions.md)
  permits a bounded single cluster. Keep the field byte limits,
  normalization, invisible control and combining-mark checks.

### Reviews and permissions

- [x] **Parked input.** [Step 2b](phases/mvp-12/implementation-log.md#step-2b--answering-a-gate-and-reviewing-consent)
  covers text, paste, submit, refusal and stale decisions in Home.
- [x] **Effective access.** [Step 5](phases/mvp-12/implementation-log.md#step-5--entry-access-and-tool-choice)
  checks the project and session decisions and outbound access.
- [x] **Local MCP approval U01-2.** [Withdrawal](phases/mvp-12/mcp.md)
  targets the reviewed program grant independently of attachment
  removal or credential custody. The [Step 5 evidence](phases/mvp-12/implementation-log.md#step-5--entry-access-and-tool-choice)
  includes changed identity and concurrent state.

## Before MVP-12 · B and C

On 2026-12-16 the maintainer authorized both batches on `development` and delegated
the implementation decisions. The 16 entries follow the register order at
`45530d22f`. The [unreleased notes](../../apps/cli/CHANGELOG.md#unreleased)
explain changes for operators. The entries below describe the original fixes.
The [PR #109 merge checkpoint](#pr-109-merge-checkpoint-2026-12-17)
records their integration and the subsequent review corrections.

### Export destination

- [x] **B1 · MVP-1 1b sec-2 and export-6.** [Live export](../../apps/cli/src/chat/export.ts)
  checks the real project and its `.relavium` directory before catalog discovery
  and again on write. A link to the project itself or outside it is refused.
  [Creation and own-export replacement](../../apps/cli/src/chat/export-project-pin.test.ts)
  cover changed discovery, directory swaps and legal in-project links. The popup
  binds a single confirmation to the session, directory identities, workflow id
  and replacement identity including its digest. A changed target requires a new
  preview. There is no fallback to another suffix after confirmation. As with
  other path-based writes, a directory can still move between the last check
  and the filesystem operation.

### Command and output masking

- [x] **B2 · PR #101.** [Command reviews](../reference/cli/command-permissions.md)
  share the event's fallback decision and map joined and quoted spans to the title
  and rows. [Card tests](../../apps/cli/src/render/tui/command-card-masking.test.ts)
  cover the masked copy, details, mandatory inspection and deliberate reveal.
  Conflicting quote readings hide the arguments. Tests include the executable
  alone and shell context supplied to the model. Of 41,580 generated argument
  vectors, 22,083 hid the synthetic marker in the event. All 22,083 also hid it
  in the masked review fields.
- [x] **B3 · PR #97 D3.** [Output masking](../../apps/cli/src/render/output-masking.ts)
  protects credential containers before traversal on the [summary and node page](../../apps/cli/src/render/output-masking.test.ts).
  A label still protects its value when escapes split the name or the name is
  itself masked. An unrepresentable member still counts as masked. JSON `null`
  and boolean flags matched only by the exact list stay visible. A public member
  can retain the engine's masked-input marker.

### URL credentials

- [x] **B4 · PR #96 A4 and PR #97.** [ADR-0237](../decisions/0237-add-url-credential-masks-on-original-text.md)
  adds comma and slash password masks on original offsets. The [regressions](../../packages/core/src/tools/url-credentials.test.ts)
  exercise HTTP, Git, token and database URLs, separate URLs, numeric ports, dense
  input, line joins and public paths. When two readings could erase different
  public targets, the [journal](../reference/shared-core/effect-journal.md) refuses
  the identity before prepare. This covers ambiguous port, query, backslash and
  username cases. Settled `v5:` digests still require equality. See the [finite boundaries](../reference/shared-core/built-in-tools.md#finite-diagnostic-credential-masking)
  and the [earlier reversal](#pr-96-review--recorded-findings-and-sonar-dispositions-2026-11-04--december-sweep).

### Workflow defaults

- [x] **B5 · PR #97 M8.** [ADR-0236](../decisions/0236-keep-authored-defaults-out-of-pattern-matching.md)
  refuses an authored input with both a default and a pattern, even with a length
  limit. Remove one of the two declarations. Frozen definitions retain their
  fields and resumed inputs remain subject to identity checks. Shared parsing
  covers `list`, `/workflows`, `/export`, `create`, `import` and `export`. A disposable
  CLI home verified listing beside a valid entry, exporting it and refusing
  invalid imports and exports without a write. Explicit input matching and
  [authored output schemas](deferred-tasks-parked.md#phase-265-w6-residuals--cr-61-adr-0092-2026-09-03)
  have separate contracts.

### Native adapter review

- [x] **B6 · PR #100.** A separate D64 security review covered the Linux
  `capture_parent` change, the post-round-4 changes and the merge tree at
  `1e71f6525`. Two policy samples cover ownership, mode, flags, ACLs and extended
  attributes against a held directory identity. The publisher checks credentials
  again. The checks cannot detect every change undone between samples.
  The independent review found no blocking defect. The [allocation and recovery limits](../reference/cli/native-filesystem-metadata.md) now distinguish the two scans.
  The reviewer read and retained [ADR-0135](../decisions/0135-concurrent-processes-on-one-operator-home-wait-for-the-allocation-claim.md).
  This records delegated acceptance only. The maintainer's personal reading
  was not independently confirmed.

  On macOS arm64 the isolated custody tests passed 32 cases with one ignored
  fixture. Inventory and concurrency checks passed 36 cases with two Windows-only
  skips. Linux and Windows execution evidence remains the [merge checkpoint](phases/phase-2.6-conversational-authoring.md#pr-100-merge-checkpoint-2026-11-18).
  The [native follow-ups](deferred-tasks-parked.md#native-adapter-follow-ups) remain separate.

### Schema and validation

- [x] **C1 · PR #87.** The [input dialect](../reference/shared-core/json-schema-subset.md#per-keyword-matrix)
  remains lenient under ADR-0092 and the ADR-0052 amendment. Typed MCP inputs
  enforce nested `minimum` and `minItems` but ignore `exclusiveMinimum` and
  `multipleOf`. Generic `mcp_call` checks its envelope. [ADR-0238](../decisions/0238-guard-mcp-output-patterns-before-sdk-compilation.md)
  closes a separate SDK compilation path. Unsafe or unsupported output schemas
  can fail the entire server startup batch. [Discovery](../reference/shared-core/mcp-integration.md)
  bounds validator creation per walk, including concurrent refreshes.
- [x] **C2 · PR #97 F8.** [Workflow input bounds](../../packages/shared/src/workflow.ts)
  must be finite. Tests cover both signs, YAML errors and finite serialization.
  Retained the positive-integer `[chat].max_tokens` setting and the model ceiling
  where known. A universal cap would also change custom routes.
- [x] **C3 · PR #97 security-1.** [MCP consent](../../apps/cli/src/engine/mcp-consent-gate.test.ts)
  escapes U+2028 and U+2029 without splitting an escape at the display cap.
  Literal escapes remain distinguishable after Home folds compatibility and
  invisible characters. The fingerprint and launched arguments retain the original bytes.

### Resource limits and output

- [x] **C4 · PR #102.** [Directory listing and glob reads](../../apps/cli/src/engine/tool-host/fs.ts)
  each share a 16,777,216-unit matcher budget across one invocation. Protected
  names are filtered before charging. The refusal gives narrowing guidance.
- [x] **C5 · Phase 2.6.5 W3.** An oversized nonterminal event now has an
  engine regression proving the bound runs before sequencing and persistence.
  Disabling the check allowed start through completion. Restoring it produced
  only `run:failed` at sequence zero.
- [x] **C6 · Spill ranges.** [Session output reads](../../apps/cli/src/engine/tool-host/session-output-store.ts)
  clip an excessive end to the final available line. An out-of-range start
  remains an error.

### Reference corrections

- [x] **C7 · PR #86 W3.** Removed the duplicate [agent field](../reference/contracts/agent-yaml-spec.md)
  and reconciled the [plan ceiling](../reference/shared-core/run-plan.md) with
  condition branches, default targets and data references, including agent prompts.
- [x] **C8 · Full-project review #141.** Removed the nonexistent adapter example
  and marked [outbound MCP](../reference/shared-core/mcp-integration.md) unimplemented.
  The [server implementation](deferred-tasks-parked.md#full-project-review-2026-07-19--deliberately-unscheduled-findings)
  remains unscheduled.
- [x] **C9 · MVP-1 1b round 5 export-2.** The [session contract](../reference/contracts/agent-session-spec.md)
  distinguishes the `chat-export` session-id default from live `/export`'s
  available workflow slug and own-export replacement.
- [x] **C10 · PR #96 R12b-09.** The [phase record](phases/phase-2.6-conversational-authoring.md)
  links CR-70 to the release observation. The original three bugs no longer
  govern reconsideration. This closes the remaining phase-document half
  marked open in the [November sweep](#sweep-of-2026-11-18). The separate
  implementation trigger remains [parked under CR-70](deferred-tasks-parked.md#phase-265-deferrals--cr-93-and-cr-95-long-half-recorded-2026-09-06-cr-70-cr-94-remainder-and-the-in-turn-overflow-continuation-recorded-2026-09-14-the-errored-or-aborted-turn-residual-the-pre-upgrade-free-page-bytes-and-the-estimators-calibration-recorded-2026-09-18).

### Implementation and verification

Each step had two rounds with fresh reviewers for the second round and an
independent security review under [D64](current.md#next-work--the-cli-mvp).

| Scope | Implementation | First review corrections | Second review corrections |
|---|---|---|---|
| B5, B6, C1, C2, C4–C8 and C10 | `195a0af9c` through `556adbd02` | `cc14feb45` through `be9ef76ee` | `aa6220d7a` and `afabb3947` |
| B1–B4, C3 and C9 | `d64a6bed6` through `63940ce16` | `26d792cea` through `a6e1da254` | `bee9d2afd` through `d0d656d40` |

The first step's reviews covered workflow admission, MCP discovery, filesystem
work and engine limits. They corrected YAML messages, protected-name charging,
SDK output checks, dependency maps, format handling and validator lifetime.
An independent follow-up checked dependency refusals and concurrent refreshes.
The second step's reviews covered export identity, display and journal masks,
command inspection and consent. The separate follow-up found two more ambiguous
readings. The tests failed before `1f4a2b6da` (composed port expansions) and
`8618fc112` (screen filtering of literal escapes). After both changes, the
reviewer verified 14 placeholder cases, four ordinary ports and 100 Home renderings.
The cumulative code reviews and a separate security sitting found no blocker,
high or medium issue at `8618fc112`. The security review also identified a
pre-existing spelling with a password starting in `//`. Follow-up review found
that an unrecognized inner scheme could leave a credential visible. Explicit
inner masks and refusal of ambiguous journal inputs resolved the finding.
Both the cumulative reviewer and the independent security reviewer verified
the correction in `0e87d8fcc`, including unrecognized and numeric prefixes. A further
100,000-case security comparison found no lost spans or weaker ambiguity checks.

The settings popup test now waits for its lazy import and releases the driver on
failure. Its timeout is unchanged.

A local differential check compared the core, diagnostic and journal projections
with `64fb8772`, `b3cf117e` and `45530d22f`. No previously hidden marker reappeared
in 1,198,521 comparisons over 34,128 generated cases or in 395,328 summary
comparisons with and without a credential sibling. These are finite samples.
The checked-in regressions cover the individual cases. In isolated controls at
`d0d656d40`, disabling the core and diagnostic userinfo checks failed 36 and
27 cases respectively. Disabling the corresponding stability checks failed five
and three. All 234 core and 224 diagnostic cases passed after each restoration.

The optimized scan skipped separators that cannot reach an `@`. Its spans
matched a scan of every candidate on 160,000 generated strings. A local timing
check of `redactSecretShapedText` used five warm samples on macOS arm64 under
Node 22.23.1 after workspace verification. Ordinary prose near 1 MiB took
about 1.7 ms in all three versions. For `https://u:p,` repeated up to a final
`tail@h` near 1 MiB, the medians were 10.3 ms at `45530d22f`, 71.5 ms at `8618fc112`
and 42.1 ms at `0e87d8fcc`. The optimized medians at roughly 256 and 512 KiB
were 10.4 and 21.0 ms. These timings describe synthetic inputs only.

The workspace passed lint, type checks, tests and build in both steps.
At `0e87d8fcc` all 28 lint, type-check and test tasks passed, with 47,841
tests passed and 96 skipped. All seven build tasks passed.
Test isolation, tools lint, tools type checks and changed source formatting passed.
The acceptance tools passed 1,227 tests. CLI and bootstrap smoke checks,
engine imports, package fences and bundle closure passed locally. Budget replay
confirmed all 16 predecessor refusals and both positive controls offline.
`pnpm check:map-controls` stopped at package production with `INCOMPLETE`. This
machine has only the macOS arm64 development asset. The release check requires
all eight matching native assets in CI. These results do not qualify a release.

### PR #109 review

The counts above describe `0e87d8fcc` only. `484d67569` ended that
documentation pass. Later changes include executable changes in
`4d0fd22e0` despite its documentation title. The full range also covers
catalog admission, masking and the cost ledger. The [intermediate
revision](https://github.com/HodeTech/Relavium/actions/runs/50032742353)
at `2cd6d302b` failed the causal checks. The [merge checkpoint](#pr-109-merge-checkpoint-2026-12-17)
separates that result from subsequent verification.

Local corrections through `539a2d212` address both review reports.
This verification used the installed Turbo 2.11.13. The final PR also
included the 2.11.17 pin from `2c66b74b6`. Earlier commit
subjects and same-day ADR amendments remain in the history. ADR-0201
still governs specialist ownership and bounds. The
[decision index](../decisions/README.md) identifies the narrower change
to model selection. The earlier R12b-09 item closed under C10 above.

Two review rounds covered the revised code. Regression cases include
a split credential in the program or a quoted argument, a legacy truncated
save with a misleading success label, a wrapped prompt mistaken for a run
instruction, a conflicting export and local MCP references that would
otherwise select different data during inspection and compilation.
The export path requires hard-link support for new files and retains the
[directory race limitation](../reference/cli/chat-session.md).

Local verification on macOS arm64 with Node 22.23.1 found the following.

- All 29 workspace tasks passed without a cache hit, including lint, type
  checks, build and formatting. Package tests passed 48,076 cases and skipped
  96. Acceptance tooling passed 1,227 cases. The CLI bootstrap, CLI, media
  packaging, overflow capture, budget replay and reviewer checks passed.
- The five selected secret controls covered lazy startup, nested userinfo,
  ambiguous journal paths, summary normalization and unsettled projections.
  Each removed protection failed its named assertions and the restored
  source passed. This was a targeted selection from the secrets suite.
- All 23 usage controls passed across eight groups. The permanent suite
  passed 631 cases with 71 native children and one readiness timeout control.
- The enforced package coverage thresholds passed. LCOV line and branch
  totals were 16,766/17,413 and 6,102/6,648 for LLM and 2,704/2,780 and
  1,201/1,296 for MCP. The 13,605 passing package coverage cases overlap
  the workspace tests above.
- Workflow lint and six offline redirect cases passed. No deployment ran.
  The package map check reported `INCOMPLETE` with only the host native
  component present. Full package-consumer and map verification require
  the other platform artifacts. No hosted checks were rerun.

### PR #109 merge checkpoint 2026-12-17

[PR #109](https://github.com/HodeTech/Relavium/pull/109) merged `development`
at `bebf3729c` into `main` as [`24d861616`](https://github.com/HodeTech/Relavium/commit/24d8616163df55b98674edd6ec3799467df3ea9a).
Both commits have tree `12a951210`. All 23 review threads were resolved.
The six B entries and ten C entries above are complete on `main`. This
confirms the existing closures and leaves the [register](deferred-tasks.md)
at 22 planned and 638 parked entries.

**Delivered in the source build**

- [Workflow agent nodes](../decisions/0239-allow-bounded-catalog-attempts-in-workflows.md)
  can attempt eligible text requests on approved catalog routes, including
  SubQ Savant 1.4. Chat distinguishes a request to create and run a workflow
  from instructions inside a draft. A queued run still needs confirmation.
- Inline runs report failures, refusals and incomplete costs. Media charges
  count once. Budget resumes use the node that owns the frozen quote.
  The [migration notes](../../apps/cli/CHANGELOG.md#unreleased) cover input
  defaults, pattern checks and export destinations.
- [MCP discovery](../reference/shared-core/mcp-integration.md#tool-discovery)
  rejects duplicate names across pages and requires a successful listing
  before dispatch. An old validation failure leaves a refreshed listing
  intact. [URL masking](../decisions/0237-add-url-credential-masks-on-original-text.md)
  preserves public destinations and protects nested credentials across
  diagnostics, tool output and replay checks.
- The [website redirect](phases/mvp-9/implementation-log.md#pr-108-merge-checkpoint-2026-12-16)
  and its checks are now on `main`. The [installer finding](deferred-tasks.md#website-installer-lifecycle-scripts)
  remains open.

**Verification by revision**

- At `c3b936743`, the last code revision, a forced local run on macOS arm64
  with Turbo 2.11.17 passed all 29 tasks, including build and formatting.
  Tests passed 48,118 cases and skipped 96. The acceptance tooling passed
  1,227 cases. Both URL controls failed with the protection removed and
  passed all 45 cases after restoration.
- On that revision [CI](https://github.com/HodeTech/Relavium/actions/runs/50082630404)
  passed the workspace, causal controls, native builds, coverage, Windows,
  package map and all installed CLI consumers. Two advisory macOS 15 jobs
  received no runner and executed no steps, leaving both workflows red.
  See [metadata](https://github.com/HodeTech/Relavium/actions/runs/50082630404/job/154412820407)
  and [confinement](https://github.com/HodeTech/Relavium/actions/runs/50082630094/job/154407237999).
  Local macOS 27 checks passed 63 cases. Those runner failures belong to
  the first attempts. GitHub subsequently reported success on attempt 2
  of both [CI](https://github.com/HodeTech/Relavium/actions/runs/50082630404/attempts/2)
  and [confinement](https://github.com/HodeTech/Relavium/actions/runs/50082630094/attempts/2).
- The [last commit](https://github.com/HodeTech/Relavium/commit/bebf3729cbf76b400cb274348b2993b38481c432)
  changed only documentation. The [final head](https://github.com/HodeTech/Relavium/actions/runs/50100730479)
  and [merge commit](https://github.com/HodeTech/Relavium/actions/runs/50100792471)
  had separate CI runs outstanding at merge. GitHub cancelled the final
  head's [ARM64 metadata job](https://github.com/HodeTech/Relavium/actions/runs/50100730479/job/154471336003)
  after 15 minutes without a macOS runner. No steps ran. The coverage,
  Windows, installed CLI and workspace gates failed their prerequisite
  checks. Both macOS metadata profiles, the host mapping check and the
  installed macOS CLI check passed on the merge commit.
- The final head's
  [SonarCloud gate](https://github.com/HodeTech/Relavium/runs/154474071947)
  passed with 36 findings and no security hotspots. The separate
  [merge analysis](https://github.com/HodeTech/Relavium/runs/154479554501)
  failed on the [open installer finding](deferred-tasks.md#website-installer-lifecycle-scripts).
  See the [watch list](deferred-tasks.md#watch-list) for branch protection.

**Next** · [MVP-12 unit 0](phases/mvp-12/verification.md#unit-0--capture-before-changing-behaviour)
starts from this tree. The merge includes the [workflow and chat plans](phases/mvp-12.md#scope-update-on-2026-12-17).
Live specialist selection, dynamic orchestration, agent continuity and chat
titles still need implementation and acceptance. The published CLI remains
`0.1.1`.

## Sweep of 2026-12-16

The audit started from `a6393fa48` after [PR #108](phases/mvp-9/implementation-log.md#pr-108-merge-checkpoint-2026-12-16).
The 815 source entries comprise 512 marked entries in the planned file
and 293 marked entries plus nine explicit declines and one completed
item without checkbox markers in the parked file. The two explanatory
command-scope bullets are outside this count. The total included 109 already closed, ten whose reported behaviour
had been resolved, and 14 settled by a decision or a superseding design.
These 133 entries are [archived below](#entries-archived-on-2026-12-16).
The [November sweep](#sweep-of-2026-11-18) remains intact.

| Source | Already closed | Resolved on review | Superseded or ruled | Other source entries |
|---|---:|---:|---:|---:|
| `deferred-tasks.md` | 84 | 7 | 14 | 407 |
| `deferred-tasks-parked.md` | 25 | 3 | 0 | 275 |

Of the 682 other entries, eight repeated an existing finding. The combined
entries cover inspection height, conjunct scripts, popup tests, credential-store
workspaces, session output schemas, Gemini signatures, session budget pauses and
`RunCard.update`. Two entries each needed separate planned and parked work
(the native adapter review and outbound MCP documentation). This initially left
**38 planned and 638 parked**. The [B and C implementation](#before-mvp-12--b-and-c) subsequently closed 16 planned entries. These counts refer to register entries.
Only the cases identified in this sweep were checked against current behaviour.

### Decision scope

[ADR-0174](../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §1 retired Remember and project write marks. The relevant paths
are [chat permissions](../../apps/cli/src/permissions/chat-permissions.ts#L13)
and [legacy command grants](../../apps/cli/src/permissions/command-grants.ts#L21).
The 12 closures for this change cover new grants, display, freshness and invalidation.
[Legacy store ownership](deferred-tasks-parked.md#report-a-code-and-security-review), [partial revocation and key scope](deferred-tasks-parked.md#report-b-systematic-review)
still matter for `permissions list` and `permissions revoke`. Session verification
has its own rules. The other two decisions concern the Home agent picker and K9.

### Evidence for partially resolved findings

The original analyses below describe the situation when recorded. Each remaining
action has its own destination.

- [CI speed](deferred-tasks-parked.md#open-decisions-collected-2026-11-18) retains Y4 and Y5.
  C4 and Y2/C3 shipped. C5, C6 and C7 were declined.
- [PR #100 review](#native-adapter-review) and
  [later native work](deferred-tasks-parked.md#native-adapter-follow-ups) remain separate.
- [Catalog scanning](deferred-tasks-parked.md#mvp-8-step-5-review-2026-11-23--what-the-reviews-closed-and-what-is-left-open) still has byte-accounting and skipped-id questions.
- [Default agent file operations](deferred-tasks-parked.md#the-default-chat-agent-cannot-rename-move-copy-or-delete-a-file-found-2026-11-15) now include move, rename and delete.

<details>
<summary>CI decisions and evidence from PR #100</summary>

**Gate and CI speed-up left for a decision (2026-11-17) — decided 2026-11-18: C4 and Y2/C3 applied, C5, C6 and C7 dropped, Y4/Y5 stay deferred (see the last paragraph).** (C4) The `push` and `pull_request` runs of one commit are two full CI runs (about 544 job-minutes per commit) and, today, two sets of macOS runner requests that GitHub cancelled for capacity; limiting `push` to `main` would halve it, but a `development` push with no open pull request would get no CI, and the workflow's own concurrency comment records that the two runs are kept apart on purpose (a cancelled required check blocks a merge) — a policy choice for the maintainer. (C5) Build the eight native targets only when native sources change (the macOS arm64 leg is the one GitHub cancels). (C6) A path filter for docs-only pull requests (a skipped required check counts as passing, so it needs its own design). (C7) A shared `pnpm install` cache. (Y2/C3) Scope the enforced coverage run to the packages that have a floor (`llm`, `mcp`): about −10 to −14 minutes, but the other packages' tests may contribute coverage, and it changes what the floor measures, so it needs an experiment first. (Y4/Y5) Share the fixed/restored phases between controls that use the same tests (about half the phases) or cut a phase's fixed cost: the mutation evidence model, a security-owner and ADR decision.
**Analysis (2026-11-18, read-only; recommendations, not decisions).** *Facts:* `main` requires exactly three checks — `lint · typecheck · test` (the `ci` aggregate), `engine coverage floor (llm, mcp)` and
`windows · db concurrency + filesystem + headless smoke` (`strict: false`, admins not enforced: PR #99 merged while `coverage` was cancelled in both runs); `development` is unprotected.
The `ci.yml` comment on separate concurrency groups (lines ~42-48) only keeps a push and its same-SHA PR run from cancelling each other; no test pins `on:` or `concurrency`.
Required contexts attach to the head SHA, so a `push` run can satisfy a development→main PR. Native artifacts are own-run only by design (the delivery model refuses a foreign
`run-id`; `delivery.test.mjs` mutates it). A complete run costs 250-310 job-minutes; the repository is public, so the cost is wall time and queueing, not money. 22 commits of the
last week ran twice, and 27 of 52 `development` pushes had no PR (17 of them quick Windows-native debugging failures). **C4 — do now, low risk:** keep `push` for `main` and `development`
(optionally `'**'`), drop `pull_request`, add `workflow_dispatch`, rewrite the comments at lines ~1-2 and ~42-48 and add one pin test for the `on:` keys; it saves one run per
commit while a PR is open (the analysis averaged 186 job-minutes per duplicate over 22 pairs, because cancelled runs are cheap; a complete run is 250-310). The price: PRs from forks or from a branch other than `development` get no automatic CI (2 of the last 40 merged PRs did); the alternative (keep
`pull_request`, drop the development push) loses CI for pushes without a PR and needs a standing draft PR. **C5 — drop:** about 5% of minutes and 3-5 min of wall time, and it would
break the own-run trust model and five pin sets. **C6 — drop:** about one checkpoint PR in six is docs-only, a PR path filter sees the whole accumulated diff, a workflow-level
`paths:` filter leaves required checks Pending, and the aggregate redesign touches about 65 `if`/`needs` pins. **C7 — drop:** the setup-node pnpm cache already shares one store per
OS per ref and a warm install takes about 2 s (median of 530 samples). **Y2/C3:** verified, about 22-32 min, not 10-14 — see the coverage entry in the PR #99 merge observations.
**Y4/Y5:** stay deferred (they change what each causal-control proof means and do not move the critical path). Aside: `pnpm test:acceptance-tools` runs in seven jobs per run (about 10
job-minutes); deduplicating it would touch the evidence model. **Maintainer questions:** the trigger set of C4; whether to switch `enforce_admins` on.
**Decided (maintainer, 2026-11-18):** C4 as recommended (`push` on `main` and `development` plus `workflow_dispatch`, no `pull_request`; commit `48ea618a`, with a pin test on the
trigger set, the group and `cancel-in-progress`); Y2/C3 as the coverage narrowing (commit `63123bd9`); C5, C6 and C7 are dropped, not deferred; Y4/Y5 stay deferred and are the only
part of this entry still open. `enforce_admins` was not asked and is unchanged. **Not yet proved:** that a development -> main PR is satisfied by the `push` run alone — it rests on
GitHub's rule that required checks attach to the head SHA by name, and the first real PR after this change is the evidence; if the merge box shows the checks as missing, restore
`pull_request` and keep the rest.
**Evidence (2026-11-19, PR #100).** The premise held: at head `2ce6a252` the pull request was `CLEAN` and `MERGEABLE` with no `pull_request` run, its three required checks satisfied by the `push` run alone. The maintainer then pushed a docs-only head and merged ten seconds later
with that head's run unfinished, so that merge went ahead with required checks pending (admins are not enforced, as in PR #99); it shows nothing about a pending head, and `enforce_admins` remains unasked. *(low · tools/ci, .github/workflows/ci.yml)*

</details>

<details>
<summary>Native adapter increment 1 and the PR #100 checks</summary>

**Native adapter increment — concurrent processes on one operator home ARE supported (maintainer, 2026-11-17). Inc 1 implemented 2026-11-18 and merged to `main` in PR #100 (`1e71f652`; four independent review rounds, the fourth without blocker or high; all eight native legs green on `2ce6a252`; the [delegated ADR-0135 review and separate security sitting](#native-adapter-review) followed on 2026-12-16); Inc 2 and Inc 3 open.** Measured on the built addon
(macOS; throwaway probes of 2026-11-17, not kept): (a) the allocation and cleanup locks are one nonblocking try; two concurrent writers made 27 of 60 writes fail at stage (`changed:not_needed`)
and 3 end `possibly_published:uncertain` with the target already written. Fix: bounded retry on EWOULDBLOCK only for the reserve and cleanup locks, inside
the existing 2 s budget and the cancellation flag; `recover`'s per-record claim stays one-shot (a failed claim there means a live producer). (b) N-1:
`Index::entries` treats ENOENT between `read_dir` and `open_nofollow` as a fatal `changed` (78 of 200 recovers under a tight churner); skip a vanished
`.reserved` or `.prepare` as the TypeScript reader does, keep `.record` strict. (c) H2: Linux `mkdirat(0o700)` has no `fchmod`, so a setgid parent yields
mode 02700 and `verify_private_directory` refuses after approval and claim (by reading only; add the `fchmod` that `macos.rs` ~884 has). (d) N-2:
`Record::encode` does not enforce `decode`'s invariants (unreachable through the TypeScript host, which realpaths first). (e) N-3: the operator script's
`removed + retained > 128` bound is wrong for entry counts (`native-filesystem-metadata.md` ~630-631; up to 385). (f) N-4: Windows stage verify and publish
lack `nNumberOfLinks == 1`; N-5: Linux and Windows do not re-prove the staged payload before publish (macOS checks length only); N-6: the Linux private
file create skips the parent policy check; N-7: `pin_empty` unlinks `.reserved` without identity revalidation. (g) No `SAFETY:` comments exist (ADR-0125
does not require them; a `clippy::undocumented_unsafe_blocks` gate is a quality choice). Needs a native rebuild, the source-binding pins, a security
sitting and the eight-target CI legs; Linux and Windows behaviour is verifiable only in CI.
**Work breakdown (2026-11-18, read-only analysis; the lock sites, the `open_nofollow` sites and the `unsafe` counts below were spot-checked against the code, the other anchors were not).**
Every finding is Rust-side except one found later by an external review: the TypeScript inventory reader (`fs-stage-inventory.ts`) has the same two vanishing-entry windows and was fixed in Inc 1; the thin TypeScript binding (`fs-native-*.ts`) and `fs.ts` needed nothing, so the work does not overlap the approval path. The stage drops come from
`stage_index.rs`: `allocation_lock_checked` (~532, called by reserve at ~626) and `cleanup()` (~887) take one nonblocking try and every errno maps to `Changed`, and the host turns
any native stage failure into a non-retryable `effect_needs_attention` (`fs-native-write.ts` ~92-150). `recover` has a third one-shot allocation-lock site (~1196) that the text above
does not name; retrying it too is a maintainer decision. How much of the 27 of 60 belongs to the lock and how much to N-1 is not separated, and the probes (`n3.cjs` K writers,
`n1.cjs` churner) exist only in the session scratchpad and were not re-run. Corrections to the text above: N-3's bound is at most 384 entries counted by `recover` (385
includes the permanent lock, which `entries` skips); Linux can be exercised locally through the Dockerfiles by hand (smoke only, not acceptance evidence); there are 257 `unsafe`
lines and no `SAFETY` comment. **Proposed split.** *Inc 1 (M-L), concurrency liveness:* a NEW bounded-retry lock function (keep `lock()` one-shot, its tests assert it errors),
N-1 (an `open` variant that exposes NotFound; `.record` stays strict), N-2, N-7, N-3 (doc-only, may ship earlier), a deterministic test in the cross-platform `custody_tests` as
the CI gate (the statistical probe would be flaky on slow arm64 runners), the contract text (`native-filesystem-metadata.md` ~452-461, ~503, ~630-631) and a dated ADR-0126 note;
"concurrent processes are supported" is recorded only in the register and the phase doc, so a short ADR is recommended. *Inc 2 (M), Linux and Windows parity:* H2 (`linux.rs`
~658, mirror `macos.rs` ~884) before N-6 (Linux parent check, ~727-770), N-4 (`windows.rs` ~1328 and the publish paths), N-5 (the length re-proof is macOS-only in `common.rs`;
a content re-read is a design change and needs an ADR). *Inc 3 (S), SAFETY comments,* last, because a comment edit changes the source binding and re-triggers the rebuild and
the eight legs. **Constraint:** `recover`'s per-record claim (~1208) must stay one-shot: a writer holds its record claim while it waits for the allocation lock, so a retrying
claim would make a wait cycle. **Mechanics.** `node tools/native-fs/build.mjs` (cargo +1.98.0, release, locked) writes the git-ignored `runtime/`; copy `runtime/` aside first to
keep the "before" binary. Each new Rust test must join the exact-name set in `tools/native-fs/profile-catalog.mjs`, a new checkpoint joins `CHECKPOINTS` (`common.rs` ~2000) and
`profile.test.mjs`, a new lifecycle case joins `NODE_LIFECYCLE_CASES`. `NATIVE_BUILD_INPUTS` includes `native-fs.yml` and four `tool-host` TypeScript files, so editing them
shifts the build binding; the only committed source pin is the loader hash. `native-fs.yml` has no `workflow_dispatch`, so Linux and Windows evidence needs a push and a whole
`ci.yml` run (each push costs one). D64 applies (writes, lease and resume paths): one rigor round plus a separate security sitting per increment.
**Inc 1 — status (2026-11-18; the maintainer chose it before MVP-4).** [ADR-0135](../decisions/0135-concurrent-processes-on-one-operator-home-wait-for-the-allocation-claim.md)
records the decision, the measurements and the limits. *Done:* the allocation claim is waited for (a 2 ms poll) at the four claim sites: reserving and recovery inside the operation's deadline and cancellation
flag; cleanup after a publication and cleanup before a pin under a fresh budget, ignoring cancellation, and beyond the waiter limit with a 500 ms grace instead of 100 ms (a cleanup cannot be retried, but must not park the pool for two seconds); work under a claim, at every site,
measures its budget from the instant the claim was acquired (`AllocationClaim.held_since`); the lock file is re-opened by name after the wait and must be the locked file; at most pool size minus one threads per
process wait (the pool size read the way libuv reads `UV_THREADPOOL_SIZE`), a reservation beyond that polls for 100 ms and is then refused with `changed`, and cancellation is checked first; only contention is
repeated; the per-record and marker claims stay single attempts (no wait cycle). The Rust scan **and the TypeScript inventory reader** skip an uncommitted `.reserved` or `.prepare` that vanishes before it is opened,
**after** (the unlinked file reads link count zero and its identity differs, so it was `Unsupported`, not `Changed`) or whose `lstat` already reads link count zero; the Rust scan treats a held file at link count zero as gone even while the name still resolves (Linux lowers the count before the name leaves the directory cache; a name-only check failed 25 of 60 local arm64 gnu churn runs and the `aarch64-unknown-linux-gnu` leg of PR #100), otherwise the name must really be absent; the reader runs the
whole scan again (up to eight whole scans) for a committed `.record` that vanishes in any of those ways; a skipped entry still counts toward the nonce bound and both scans accept every nonce count the directory-entry bound holds (384; a fixed slack of eight was an assumption) while `reserve` refuses at 128; N-2
(`encode` shares `decode`'s validators; the locator in normalized form like the reader's `resolve(stage) === stage`), N-7 (a pin removes only the reservation it created) and N-3 (the contract bound is 384).
*Measured* on the rebuilt addon (macOS, in-process writers; the same probes as before): two writers 60/60 clean (before 30/60 clean, 28 failed at stage and 2 wrote the target but ended uncertain), four 120/120,
eight 240/240, two writers plus a recovery loop 60/60 with 2,288/2,288 recoveries, the churn probe 200/200 (before 98/200); no leftover entries; behind a claim held by another process `fs.stat`, `dns.lookup` and
`crypto.randomBytes` took 0 ms with up to four writers, about 0.1 s with six and about 0.3 s with eight (about 0.1 s per caller beyond the limit, the price of the grace; 1.8 s and 3.8 s before the limit).
*Proof kept in the repo:* 21 cross-platform and 9 POSIX-only Rust custody tests pinned in `tools/native-fs/profile-catalog.mjs` (Windows population 26 → 47, macOS 54 → 84, Linux 21 → 51; the darwin catalog equals
the binary's own list, 89 of 89), TypeScript inventory tests for each vanishing window, the entry-bound overshoot, a replaced name and a denied lookup, `fs-native-concurrency.test.ts` (three concurrent writers through the real host
path, which fails with `NativeWriteNeedsAttentionError` when the claim is one nonblocking attempt again; skipped on Windows so that the required `windows-concurrency` job does not run an unverified platform), and the
three probes in `tools/native-fs/concurrency-probes/` (writers, recovery under churn, worker-pool stall; run against the pre-change binary they show 21 stage failures and 9 uncertain outcomes in 60 writes and 48 of 100
failed recovery passes); a 46-mutant Rust sweep killed 45 (the survivor is equivalent: the private-mode check of the file under the name is implied by the identity comparison with the already-checked reservation
handle) and the seven TypeScript mutants are killed; the Windows type check passes (a deliberate error in the Windows-only code is caught, so it does check it); `build.mjs --verify-profile` passes. One rebuild failed once with `ENOTEMPTY` while replacing
`runtime/` and passed on the immediate retry; not reproduced.
*Review rounds.* **Round 1** (two independent read-only reviewers, conclusions withheld): no blocker or high; mediums: pool starvation (every native call is an `AsyncTask` on Node's shared four-thread pool; with four
and eight writers behind a held claim `fs.stat`, `dns.lookup` and `crypto.randomBytes` stalled 1.8 s and 3.8 s; fixed by a waiter limit), a pin-level proof that was missing, the pre-pin cleanup budget started before
the wait; lows: a skipped entry was not counted (fixed), tests that slept for their assertions (hook-driven now), POSIX-only gating. **Round 2:** no blocker or high; mediums: the limit refused a fourth caller even
behind a holder that was merely busy in another process (fixed with a pool-derived limit and a 100 ms grace), the budget-origin property was unpinned (typed claim); lows: the lock-file inode window (closed),
unpinned behaviours. **Four external document reviews** (written without the process): the TypeScript reader had the same vanishing windows (fixed, tested), cancellation had to outrank the waiter limit (fixed),
the ADR misdescribed the cleanup wait, the measurement wording, the locator claim, the status line, and the lack of a repo-reproducible end-to-end proof (all corrected or added). **Round 3** (two new, cumulative; the
second also ran real OS processes: 2, 3 and 6 processes completed every write, the claim forced back to one attempt completed 30 of 60 and 30 of 90, twelve cold starts of six processes on a fresh home completed
72 of 72): no blocker or high; mediums: the encode test left the length and nonce invariants unpinned (self-consistent cases now, the dead `CurDir` arm removed), the budget origin was pinned at the claim but not where it
is used (three tests with a shortened budget and slow work under the claim now cover reserve, pre-pin cleanup and recovery, and the mutants that restore the old origin are killed), and the required Windows job would
have run the new end-to-end test (skipped on Windows); lows: the remaining TypeScript windows (`lstat` at link count zero, a record unlinked between the stats; ~0.02% of scans in the reviewer's churn; fixed), the
scan slack mirrored in the reader, `reserve` measuring its work from before the wait (fixed), a post-publication cleanup beyond the limit refused after the grace (6 `changed` and 1 uncertain in 240 writes; cleanups
were exempted in round 3, and given a longer grace instead in round 4 because the exemption let four cleanups park the pool for 1.8 s), the pool-size parse (`2x`, garbage, negative values now follow `atoi`), and wording (status, "both readers", "until recovery drains them", the cleanup and recovery counts).
**Round 4** (two new, cumulative; no blocker or high): the security sitting: the cleanup exemption let cleanups park the whole pool (fixed, see above), a refused pre-pin cleanup after a two-second wait leaks one slot and a junk
stage directory (added to the leak entry below), the TypeScript `lstat` link-count-zero skip does not require the name to be absent because the name is still there for a moment in about half of those cases (documented), a skipped
`.prepare` that was just renamed to `.record` is missing from that snapshot (the point-in-time design, as before); the review: the budget origin was unpinned at the post-publication cleanup and at the post-claim recheck, the
waiter limit, the cleanup grace and recovery's cancellation were proven on the helpers but not at their call sites (five wiring mutants survived; seven new tests and eight new mutants now drive `reserve`, `recover` and both cleanups), and the reader
still refused tool calls when a record vanished in three scans in a row under churn with 100 leftover entries and 8 to 12 concurrent writers (up to 9 of 64 refused; the retry cap is eight now); lows: the register heading,
"its identity no longer matches" (it is the same inode, only the link count reads zero), `lstat` attributed to the Rust scan, the measurements not reproducible from the repo (the probes are kept now). One test failed once in
12 parallel runs of one reviewer and passed in 117 further runs; hooks are per thread and the contending tests are serialised, so it was not reproduced (the older macOS tests do fsynced work without sharing the fixture lock
the new tests could also take).
**PR #100 (2026-11-18, the first push run and an automated review; dispositions checked against the code).** The first Linux execution of the POSIX-only churn test failed the
`aarch64-unknown-linux-gnu` leg: `unlink` lowers a file's link count before the name leaves the directory cache, so the name-only proof of a vanished entry lied (25 of 60 runs in a local arm64 gnu container,
reproduced with the OrbStack image; fixed in the Rust scan by the held file's link count, and the TypeScript reader has the same rule now; the CI log keeps no panic text, which is why a local Linux run was needed).
Review findings, fixed: the fixed slack of eight past 128 nonces was an assumption (both scans now accept the 384 the entry bound holds, with tests that fill to that bound independently of the constant); an opened file
of a different identity stays fatal even when the name is then absent, and a committed record whose name belongs to a different file at link count zero is fatal instead of rerunning the scan; the pool-size parse
skipped Unicode spaces where `atoi` does not; a test built a `File` from an unopened descriptor; the probes (flags among numeric arguments, a churn handshake, a rejected publication counted as success, an unawaited
async call); the concurrency test waited with `Promise.all`; ADR-0126's amendment still said cleanups are never refused beyond the waiter limit; ADR-0135's wording of the cap and its Related field; docs (the merge
checkpoint's two CI observations, the CI provenance paragraph, the coverage prose, the moved register entries and one stale status). SonarCloud's gate failed on one condition, `new_security_rating` B, from
S4036 (`spawn('perl')` resolved through `PATH` in a probe; now `/usr/bin/perl`); its remaining new items are minor: `await` in loops (S9382) is the sequential protocol of the probes and is left, and
`inspectOpened`'s cognitive complexity (S3776, 21 of 15) now has its checks in two small pure functions (re-scored on 2026-11-19: S3776 is gone at `2ce6a252`). *Left, with reasons:* none of the review findings was rejected outright; the reviewers' multi-process probe
and the Windows execution stay below.
**PR #100, second push run (2026-11-18, found by the CI run, not by review).** The concurrent-writers end-to-end test failed once on Linux at *prepare*, not at the allocation claim: the Linux
parent snapshot compared the destination directory's ctime across its policy reads, and a directory's ctime also moves when another writer creates, renames or removes an entry in it, so writers
publishing into the same directory made snapshots fail (about 1 write in 120 with four writers on the arm64 gnu container, `prepare:changed:not_needed`; nearly every snapshot under a tight
churn). macOS and Windows have their own snapshots and never compared it. It is a defect independent of ADR-0135's claim, in the supported mode of several processes writing in one project
directory; the snapshot now reads the policy twice and compares the values (a change of mode, owner, flags, ACL or attributes still differs), with a Linux test that fails under the old check
(100 of 100 pass, 20 of 20 fail with it restored) and 8 writers x 40 writes completing 320 of 320 on the container. Windows and the other Linux targets are covered only by the eight-target CI. **Owed:** a separate security sitting on this change (it touches the filesystem-write path; D64), not held yet.
*Left, low (checked by mutation 2026-11-18, not introduced by the S3776 extraction of `inspectOpened`):* no test kills two defensive byte checks of the TypeScript reader, the committed record's read bound
(bytes read over the record bound, the scan total, or a read that differs from the stat size) and the per-entry bound of an uncommitted entry; the earlier `lstat` size bound already refuses an oversized entry,
so they matter only if a file grows between the `lstat` and the read.
**CI failure review (2026-11-19, after repeated red runs on PR #100).** Of the 14 red `ci` runs between 2026-11-12 and 2026-11-18, at least seven were a failed native leg whose guard then failed or skipped every
downstream job (the native code was being developed, and the guard shows one layer per push: native legs, then the workspace and Windows jobs, then the causal shards), one was the merge run's 10-second timeout, one was a lone aggregate whose
identical commit passed as a pull-request run, one failed with no failed job, and four (installed-CLI consumers and causal shards, 2026-11-15 and 2026-11-16) were not re-investigated here. The two failures of this
pull request after the claim fix were found by the first full downstream run: a Linux-only `ctime` comparison (fixed above) and a Windows case timeout. The timeout is a budget, not a race: the case `counts the final recovery cleanup winner
when its peer loses at rmdir` holds three cold starts of a TypeScript fork, takes 4.5 to 10.3 s on Windows (file 53 to 98 s, 104 s in the failing run) and had a 15 s ceiling, which the causal-controls fence
(`tools/causal-controls/timeout-setup.mjs`) enforces on the Linux physical phases. Windows is not in those phases, so only Windows now gets 45 s for that case and for the sibling
`media-reference-store-process.e2e.test.ts` (9.5 s of 15 s); the per-stage deadlines still bound a hang, and the fence is checked to still reject a wide budget off Windows. The merge run's 10-second `native-process` test (typically 0.2 to 1.4 s, 13.97 s
once, because it copies the Node executable twice) has 30 s. Measured headroom (worst observed over three green runs against the configured timeout) leaves these on the watch list, **not changed**, because the five-second default is deliberate and none has failed:
`saved-snapshot-resource.test.ts` and `inline-text.test.ts` (3.9 s of 5 s on the workspace job), `run-media-prune.test.ts` (3.2 s of 5 s), `question-card-host.test.tsx` and `suspended-owner-resource.test.ts` (3.0 s of 5 s), `run-snapshot-notice.test.ts` (17.7 s of 30 s)
and `question-card.test.ts` (30.8 s of 60 s); a slow-runner failure there should raise that test's own budget with its measured worst case, not the default. The earlier instrumented figures (4.1 s of 5 s) came from the coverage job, which no longer runs the apps tests.
A developer aid now documents how to reproduce a Linux leg locally ([tools/native-fs/README.md](../../tools/native-fs/README.md#reproducing-a-linux-leg-on-a-macos-or-windows-machine)); run a changed or racy native test there before pushing.
*Unproven or left open, recorded:* a multi-process probe kept in the repository (the reviewer's scripts were throwaway); Linux and Windows execution (only the eight-target CI shows it), including a Windows scan
meeting a delete-pending entry, `LockFile` behaviour beyond the type check and the Windows e2e test; network homes that emulate `flock`; the cold-start race (twelve independent cold starts completed 72 of 72, which is
evidence, not a proof); a reservation beyond the grace behind a holder in another process is still refused as before (a distinct "busy" result retried by the host without holding a thread stays an option);
closing the producer's reservation handle after the pin removes it (a possible Windows hardening); the exported `recoverMetadataStaging` has no product caller although every native stage runs a recovery pass
first; sibling `open_nofollow(&entry.path())` sites in cleanup paths were reviewed and left alone; the retired-index check is made once per operation. *Outstanding before merge.* The maintainer's reading of ADR-0135, a separate
security sitting on the delta since round 3 and all eight native legs green on the final head.
**Update (2026-11-19, PR #100 merged as `1e71f652`).** CI run `44402914088` on `2ce6a252` passed all 29 jobs, including all eight native legs (Linux gnu and musl, macOS and Windows, x86_64 and aarch64), so the last of those three is met. The head that was merged,
`639134b2`, differs from it only in `tools/native-fs/README.md`; its own run was still in progress when the maintainer merged ten seconds after the push, so no completed run exists on it. *(Updated 2026-11-21: that run, `44424575691`, completed and passed on `639134b2`, and the merge commit's push run, `44424607930`, passed too; checked with `gh run view`.)* The [delegated review and security sitting](#native-adapter-review) on 2026-12-16 covered the remaining work. The security
delta is everything after round 4 (the held-link-count scan check, the nonce bound of 384, the `capture_parent` double read, the reader's pure-function extraction); the Inc 1 status above stays the record of what shipped.
*(medium · apps/cli/native/fs-metadata, apps/cli/src/engine/tool-host/fs-stage-inventory.ts)*

</details>

<details>
<summary>Catalog token budgets in PR #102</summary>

**The YAML duplicate-key check builds one library error per key** (a 2 MiB document of 373,885 distinct keys takes 3.3 s and 816 MB: linear and bounded; answering "no" per key would bring the quadratic cost back). Files up to 8 MiB are charged to the catalog scan by bytes though the parser refuses more than 2 Mi characters, so two early junk files can spend the budget (later files are flagged, not hidden), and `takenWorkflowIds` cannot see an id inside a skipped file, so once the directory is thinned two files can carry one id. *Trigger:* a report, or a duplicate-id check in the catalog. *(low · packages/core/src/yaml-decode.ts; apps/cli/src/workflows/catalog.ts)*
**Cost closed 2026-11-24 (PR #102 review: P1-15; `e0f848f4`, replaced by `33266015`):** the decode cost and the scan total are bounded now, and the per-key part above no longer applies to a document that large. The first fix, a budget of 100,000 map keys (`MAX_MAP_KEYS`), did not bound the cost (a flow sequence of maps at 2 MiB took about 4 to 9 s and 1.2 GB with it in place, eight such files 51 s and 2.75 GB), and is gone. `decodeHardenedYaml` now counts the source's structural characters (`\n \r , : - [ {`; one linear pass, an over-count) and refuses a source over `MAX_YAML_TOKENS = 120,000` with code `RESOURCE_EXHAUSTION` and the fixed message `the document is too large to read safely`, before the library composes anything; the catalog scan charges the same count per scan against `MAX_CATALOG_SCAN_TOKENS = 200,000` (see the entry in the [PR #102 section](deferred-tasks-parked.md#pr-102-review-2026-11-24--findings-answered-refuted-and-deferred)). Eight hostile 2 MiB files: 26.8 s and 2.7 GB before, 10 ms and 115 MB after. Pinned by `yaml-decode.test.ts`, `catalog.test.ts`. **Still open here:** the byte-versus-character point (a file the token cap refuses is still charged its bytes, so early junk files can spend the byte budget) and the id of a skipped file that `takenWorkflowIds` cannot see.

</details>

<details>
<summary>Original file operation request on 2026-11-15</summary>

> **Found in use:** after attaching a file, the user asked the agent to rename it. The agent has no rename tool, so
> it says so, offers to create a new file under the new name with the same content, and states that it cannot delete
> the original. That is the grant working as designed and the model describing it truthfully; the gap is the
> capability, not the wording.

**What is true today.** The built-in agent holds seven tools ([ADR-0116](../decisions/0116-the-built-in-chat-agent-can-edit-and-the-starting-mode-is-configurable.md)):
`read_file`, `list_directory`, `git_status`, `search_files`, `find_files`, `write_file`, `edit_file`. None can rename,
move, copy or delete, and no accepted or proposed ADR adds such a tool. The nearest thing the model can do is read the
old file and `write_file` the same bytes elsewhere, which is a copy, not a rename; it cannot remove the original.
Observed 2026-11-15: the model already discloses exactly that, so no prompt change was made. (A first reading
assumed it presented the copy as a rename; the user's transcript showed otherwise, and a prompt sentence added on
that assumption was reverted before it was committed.)

**What is planned, and what is not.**

- **Planned, as a command, not a tool.** MVP-4 ([ADR-0118](../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md),
  D63) gives the default agent `run_command` behind a typed argv/cwd approval card, so `mv a b` and `rm a` become
  possible there as ordinary approved commands (`shell: false`, executable plus argv, no globbing). Until then the
  only route is the user's own `!mv a b`, which is disabled unless `[chat].allowed_commands` names that exact string.
- **Not planned: a dedicated `move_file` / `delete_file` tool.** It would be a new filesystem write path (jail and
  protected-path checks on both ends, symlink and cross-device cases, native metadata preservation per
  [ADR-0125](../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), an approval
  preview that shows source and destination, and an effect-journal identity), so it needs its own ADR, a rigor pass
  and a separate security sitting under the D64 bar.

**Decision needed from the maintainer, after MVP-4 has been used:** whether a command card for `mv`/`rm` is good
enough (the card shows the argv but not the files' content or metadata, and a command is not `fsWrite`-governed), or
whether rename/move earns a typed tool. **Trigger to revisit:** MVP-4 observed in use, or a second report of a
rename/move/delete request. **MVP-4 acceptance should include** a rename through the approved command path and a
refusal when the command is declined. *(medium · apps/cli/src/chat/default-agent.ts; ADR-0116, ADR-0118)*

</details>

## Entries archived on 2026-12-16

### MVP-11 follow-ups (2026-11-24) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-11-follow-ups-2026-11-24)

- [x] **The two open sub-questions are ruled (2026-11-24, maintainer):** the Home's one-line title is the spaced wordmark, and the three default-model paths share one starter table of current models (Haiku 5.5 for Anthropic). The plan's remaining "proposed, not ruled" items (the execution order, the cut line, the sheet class and the popup mechanism, the palette orders) are settled by the ADRs and the ten-unit plan; the cut line no longer applies, the transcript grid being in v0.2.0.

### MVP-11 PR #103 review follow-ups (2026-11-28) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-11-pr-103-review-follow-ups-2026-11-28)

- [x] **Resolved on review.** [ADR-0206](../decisions/0206-node-22-compatibility-is-verified-in-two-tiers.md) replaced the old Node 22.13 job with two tiers.
  [All four full-suite shards](https://github.com/HodeTech/Relavium/actions/runs/49664062066)
  passed on the PR #107 merge and the [targeted job](https://github.com/HodeTech/Relavium/actions/runs/49736851443/job/153217486691)
  passed on the PR #108 merge.

  *Original finding.* **The Node 22.13 floor job (E1).** The advisory job derives some expectations from `Intl.Segmenter`'s Unicode 17 data without a version guard (Node 22.13 carries Unicode 16) and was cancelled at its 45-minute limit on the pull request's last head, before any CLI result: with `--maxWorkers=1` and `--concurrency=1` the whole suite no longer fits in 45 minutes since MVP-11, so the job cannot finish even when every test passes. *Done:* the four re-derivation tests in `terminal-widths.test.ts` now run only where `process.versions.unicode` is 17 or later (`itPinned`). *Not done, and not verified:* no Node 22.13 was available to the author (downloading one was refused), so whether those four are all of the review's seven failures is not known; the simulated terminal's own clustering also reads the runtime's segmenter (the review's `s9401-7461` case: simulated 4, measure 5, the measure is the safe side). *Options for the maintainer:* (a) leave the job advisory and read its first finished run; (b) run the floor job on a test subset (typecheck, build, the files that do not read Unicode data) so that it finishes; (c) raise the minimum Node to 24 (breaking, reopens ADR-0067). *Trigger:* the maintainer rules.

### MVP-11 unit 8 follow-ups (2026-11-27) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-11-unit-8-follow-ups-2026-11-27)

- [x] **The question card's settle read `Date.now`** (V6a-02 of the report C entry below): it reads the monotonic clock since unit 8 and the display-clock shift test covers the question and the checkpoint; the other display clocks of that entry stay open.

### MVP-11 unit 6 follow-ups (2026-11-26) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-11-unit-6-follow-ups-2026-11-26)

- [x] **`(wait)` is not on the chat store's approval, command, question and checkpoint cards or the Home's gate, budget and exit cards** (their legend builders are their own). *Closed 2026-11-28 (MVP-11 unit 8, ADR-0147): six of the seven system-asked cards wear the sheet frame and say `(wait)` on the keys a lockout holds; the hosted leg's MCP consent card (outside the frame) and the question card (no lockout layer) are the two exceptions, kept in the unit 8 follow-ups.* *(low, UX)*

### ADR-0137 follow-ups (2026-11-20) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#adr-0137-follow-ups-2026-11-20)

- [x] **Superseded on review.** There is no new remembered record to carry a display line. See the [decision scope](#decision-scope).

  *Original finding.* **A stored display line for a remembered command**, so two `npm, 1 argument` rows can be told apart. It changes ADR-0118 §2 ("never the command") and the scrub is heuristic. *Trigger:* a separate decision with its own security reading.

- [x] **Repository allowlist, Web access and MCP controls in `/permissions`.**
  Home shows the repository allowlist. The [permission reference](../reference/cli/command-permissions.md)
  covers the Web and MCP controls delivered through PR #107.

- [x] **Moving `/models`, `/effort`, the palette, reverse search, mention and the session picker onto the shared frame and legend builder.** *Closed 2026-11-28 (MVP-11 close-out):* one hint builder (`render/tui/legend.ts`, 62 production importers; the hint ledger records 3 files and 5 prose literals outside it), `/models`, `/effort` and `/resume` are popups, the palette, reverse search and mention legends come from the builder. *Was, trigger:* [MVP-11](phases/mvp-11.md): [Step 3](phases/mvp-11.md#step-3--language-scaffolding) puts the hand-written hints of the palette, reverse search and mention behind the legend builder, and Steps 4c and 4d move `/models`, `/effort` and the session picker into the popup host (its ADRs take the next free numbers; 0135 was taken by the native adapter).

- [x] **Superseded on review.** Home no longer opens the old command store to render permissions. See the [decision scope](#decision-scope).

  *Original finding.* **The bare Home's sheet reads the grant key from the keychain once per open and twice per withdrawal, synchronously** (every read and withdrawal opens its own store, so a key replaced by another terminal is never missed). `@napi-rs/keyring` reads block the event loop, so a macOS item whose access list no longer covers this `node` binary (after an upgrade), answered "Allow" and not "Always Allow", prompts on each and `Ctrl+C` does nothing until it is answered. *Trigger:* a report, or an async keychain port.

- [x] **Superseded on review.** The live chat popup no longer authorizes commands from the cached grant key. See the [decision scope](#decision-scope).

  *Original finding.* **A chat's own `/permissions` sheet reads the grant store its session cached**, so a key replaced by another terminal's `revoke --all` is invisible to a chat already open (it lists nothing, while chats started later read the new grant). The bare Home's sheet opens a store on every read; the chat's store also serves the card's `Remember` and the engine's `matches`, so changing it is a session-store decision. *Trigger:* the next change to `openCommandGrants`, or a report.

- [x] **Superseded on review.** The live popup uses session approvals. The old per-row store lookup is gone. See the [decision scope](#decision-scope).

  *Original finding.* **`matches()` re-reads the grant store once per approval when the sheet loads and twice per approval on a project withdrawal.** Bounded by the store's own size limits, and a person has few approvals. *Trigger:* a report, or a change that gives `matches` a cached view.

### Multimodal forward-obligations (carry the not-yet-coded pieces — see ADR-0031) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#multimodal-forward-obligations-carry-the-not-yet-coded-pieces--see-adr-0031)

- [x] **MCP network Bearer custody.** PR #106 landed the [typed network authentication contract](../reference/shared-core/mcp-integration.md#network-authentication) and isolated host custody. [Built-in network attachment and execution](phases/mvp-7/network-mcp.md) are available for maintainer validation under [ADR-0224](../decisions/0224-review-built-in-web-requests-at-use.md). Production qualification remains open.

- [x] **MCP discovery cache and local cancellation.** PR #106 delivered the [bounded tool-list cache](../reference/shared-core/mcp-integration.md#discovery-cache-and-registry-boundaries) and [local cancellation checks](phases/mvp-9.md#step-6-mcp-implementation-and-review--2026-12-07). SDK signal propagation landed with ADR-0088 §1.2.

### Engine/seam policy & surface follow-ups (2026-06-09 hardening-analysis pass) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#engineseam-policy--surface-follow-ups-2026-06-09-hardening-analysis-pass)

- [x] **Run-submission idempotency / request-dedup.** Distinct from the content-addressed
  media cache and any managed-mode metering `request_id`: should an identical run-create request be
  de-duplicated so a double-submit does not start two runs? **Open:** a Phase-1 engine run-create hook vs a
  surface concern. Low-stakes; recorded so it is not lost. **Scheduled → MVP-8 step 3** (the Home can start a
  workflow there, making double-submit real; the launch is single-flight in the Home controller and pinned by a test, [ADR-0139](../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md)). *(WorkflowEngine run-create; 1.N)*
  **Closed 2026-11-23 (MVP-8 step 3, increment 5a):** the launch machine is the latch and `RunHost.start` is single-flight; `apps/cli/src/home/run-launch.test.ts`, "two Enters in one tick start exactly one run (one engine built)".

### Phase 2.6.5 `W6` residuals — `CR-64` ([ADR-0094](../decisions/0094-a-tool-grant-is-checked-when-the-plan-is-built.md), 2026-09-02) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#phase-265-w6-residuals--cr-64-adr-0094-2026-09-02)

- [x] **CLI `$ref` agent resolution — closed 2026-12-05 (MVP-6 Step 1).** The CLI resolves and
      validates bounded project-relative files before preparation, confirms the effective reference digest,
      and freezes inline definitions in new runs and portable exports. The shared core stays
      host-independent. Desktop and VS Code consume the shared validation seam when their authoring
      hosts are built. See [ADR-0058](../decisions/0058-relavium-authoring-package-and-conversational-authoring.md)
      and the [MVP-6 implementation record](phases/mvp-6/implementation-log.md).

### Phase 2.6.5 `W1` residuals (PR #83, merged 2026-08-24) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#phase-265-w1-residuals-pr-83-merged-2026-08-24)

- [x] **Check-then-write symlink window on the append-only files.** The MCP grant store and the terminal
  outbox both `lstat` a path and then append to it by name, and their comments admit the window. On POSIX a
  descriptor-based open with `O_NOFOLLOW | O_APPEND | O_CREAT` followed by `fstat`/`fchmod` closes it. Recorded
  as defense-in-depth rather than a blocker: the present threat already requires write access to the user's
  `~/.relavium` directory. *(apps/cli/src/engine/{mcp-consent,terminal-outbox}.ts)*
  **Closed 2026-11-24 (PR #102 review: M-E2, `e0f848f4`):** both files append through `appendToOwnerOnlyFile`
  (`apps/cli/src/engine/owner-only-append.ts`: one open with `O_NOFOLLOW | O_NONBLOCK`, `fstat` must say a regular file, the
  write and the `0600` mode on that descriptor), and both reads (`readRegularFile`) refuse a link, a FIFO, a device, a
  directory and an oversize file (4 MiB for the consent log, 32 MiB for the outbox). Pinned by `owner-only-append.test.ts`,
  `mcp-consent.test.ts` and `terminal-outbox.test.ts`; [ADR-0084](../decisions/0084-consent-before-a-local-mcp-spawn.md)
  carries the note.
  **Followed 2026-11-24 (third security sitting, `33266015`):** the append also refuses a file with **more than one hard link**
  (`nlink` from the descriptor: a hard link passes `O_NOFOLLOW` and the regular-file check, so the write and the `fchmod` would land
  in the file the other name belongs to), the consent log caps a line at 16 KiB by trimming comparison metadata only, a record that
  would take it past its 4 MiB read cap is refused at the write with the way out named, and the unreadable-store warning ends with
  that way out. Reads through a hard link still work, on purpose. Pinned by `owner-only-append.test.ts`, `mcp-consent.test.ts` and
  `terminal-outbox.test.ts`; the ADR-0084 note of the same date carries it.

### Checkpoint/resume + human gate (1.R / 1.Q) follow-ups — December sweep

> **2026-06-15 1.R/1.Q implementation + two pre-merge review passes (PR #22).** The derived `Checkpointer`
> + cross-process `resumeFromCheckpoint` and the `human_in_the_loop` gate (suspend/resume + one-shot
> `setTimer` timeout port) landed; both review rounds' findings were folded in the PR. The items below are
> the deliberately-deferred forward work — each is a **Phase-2** concern that needs real persistence and/or
> a store-level guarantee the in-memory reference cannot provide, recorded so it isn't lost.

- [x] **Content-level workflow-identity guard on resume** *(done: `resumeFromCheckpoint` verifies the frozen `runs.workflow_definition_snapshot` against the resumed graph with `verifyFrozenWorkflowContent`, [ADR-0083](../decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md) §5; found stale and struck on 2026-11-22, MVP-8 pre-flight)* — `resumeFromCheckpoint` compares the surrogate
  `workflowId` (catches resuming a *different* workflow → `workflow_mismatch`), but not a *same-slug,
  edited-content* workflow. The stronger guard rides on the frozen `runs.workflow_definition_snapshot` column
  ([database-schema.md](../reference/shared-core/database-schema.md)) — a Phase-2 persistence concern wired with
  the real `RunStore`, not the event-derived in-memory state. **Scheduled → 2.6.H.** *(low · packages/core/src/engine/engine.ts; Phase-2)*

- [x] **Cross-process concurrent gate-resolve (TOCTOU)** *(re-scoped 2026-11-22, MVP-8 pre-flight: the lease first, then the compare-and-append guard and the fence already close the window in the store; MVP-8 step 2 proves it with a two-process test instead of adding an expression index, and closes this entry with the test's name)* — idempotent re-delivery holds within a process
  (`#resolvedGates`) and across processes once the prior process's `human_gate:resumed` is persisted (the
  checkpoint reconstructs `resolvedGateIds`). The residual window — two processes loading the *same* still-pending
  gate before either persists — is closed by a store-level uniqueness constraint on `human_gate:resumed` per
  `(runId, gateId)`, a Phase-2 SQLite/cloud-store guarantee, not the in-memory reference. **Scheduled → 2.6.H.** *(low · checkpoint.ts/engine.ts; Phase-2 store)*
  **Closed 2026-11-24 (PR #102 review: P02a-1, T02a-2, `26025249`):** the lease is acquired **before** the checkpoint is read
  ([ADR-0079](../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md) §4), so two processes cannot both load the
  same pending gate; the loser is refused `run_owned_elsewhere` before it reads or writes, and a stale in-memory card that answers
  meanwhile is refused at its re-take and ends fenced. Two barrier-held, interleaved tests hold the winner inside the window and
  prove both orders on the in-memory reference store: `packages/core/src/engine/stale-gate-card.e2e.test.ts`, the describe "two
  engines deciding the SAME gate at once, interleaved". No Phase-2 store constraint is needed, and the JSDoc of
  `resumeFromCheckpoint` now says so. The test with separately spawned OS processes stays registered, in the
  [MVP-8 step 2 section](deferred-tasks-parked.md#mvp-8-step-2-review-2026-11-22--the-lows-left-open-on-purpose).

### Home's chat has no way to view or pick the bound agent (found 2026-07-14) — December sweep

- [x] **Superseded on review.** [ADR-0140](../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §3 and [ADR-0148](../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) provide the [agent picker](../../apps/cli/src/home/drive-home.test.ts#L3155)
  and [bound-agent report](../../apps/cli/src/popups/agent-popup.ts#L99).
  `/agents` starts a chat, and `/agent` shows settings, tools and a bounded prompt preview.

<details>
<summary>The July report</summary>

> Raised while answering a question about editing the agent used by a Home-opened chat. The headline gap is
> **already tracked** at [phase-2.6-conversational-authoring.md §2.6.G](phases/phase-2.6-conversational-authoring.md)
> — recorded here anyway because the investigation surfaced a narrower residual that 2.6.G's current task
> description does not clearly cover, so it doesn't get lost when that workstream starts.

**Confirmed today:** `apps/cli/src/home/drive-home.tsx:510` launches every Home chat with
`agentRef: undefined` — i.e. always the built-in `buildDefaultChatAgent` (`apps/cli/src/chat/default-agent.ts`:
fixed system prompt, a 3-tool read-only grant, no `temperature`). There is no picker, no `--agent`-equivalent
affordance, and none of the registered chat slash commands
(`apps/cli/src/commands/repl-commands.ts` — help/exit/cancel/export/workflows/cost/doctor/mode/effort/
thinking/compact/trim/clear/models/scrollback/edit/copy) shows or edits the bound agent's full config. The
only way to bind a custom `.agent.yaml` today is `relavium chat --agent <ref>` from a shell — a path Home
never takes.

**The "pick a different agent" half is already scheduled — do not re-file it.** 2.6.G's task list says, almost
verbatim: *"`/agents` browser (Home + chat): tabs Defined | Sessions. Defined: the agent catalog with
'start a chat with this agent' (closing the Home's built-in-agent-only gap)."* That is this exact gap, already
named and owned.

**The narrower residual 2.6.G's current description does not clearly cover:** a **read-only** view of the
*full* config of the agent already bound to the *current* session — system prompt, tool grant, `temperature`,
`reasoning_effort`, provider — not just picking a different agent for a *new* chat. 2.6.G's *Sessions* tab is
described only as *"recent + in-progress sessions... a detail view (transcript summary, cost, model
attribution)"* — model attribution (which model/provider) is there, but system prompt / tools / temperature /
reasoning_effort are not mentioned. Today there is nowhere at all — Home or the terminal `chat` command — to
inspect that for a session already in flight.

**This should stay read-only, not become an edit surface.** `resolveChatAgent`'s doc comment is explicit that
one agent binds a session for its whole lifetime by design — *"ADR-0024 — one agent per session, no
mid-session switching."* So the fix here is a **view**, not a live-mutate command: "show me what I'm actually
talking to" (worth having even by itself, e.g. after a `/clear` reseat or a `--agent` invocation where the
resolved config isn't obvious), not "let me tweak the running agent." Changing agents mid-session is already
correctly out of scope by design, and 2.6.G's "start a chat with this agent" (a *new* session) is the
sanctioned way to switch.

**Home:** 2.6.G — when that workstream is scoped, confirm the Sessions-tab detail view (or a lightweight
`/agent` / `/whoami`-style command available in both Home and the terminal `chat` command) explicitly
includes system prompt, tool grant, `temperature`, and `reasoning_effort` for the *current* session, not only
model/provider/cost. If it's deliberately left out, that should be a stated decision, not a silent gap.

</details>

### AgentSession (1.V) follow-ups — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#agentsession-1v-follow-ups)

- [x] **Session `{{ctx.*}}` prompt interpolation and `agent run --input` — closed 2026-12-05.**
  [ADR-0060](../decisions/0060-session-ctx-prompt-interpolation.md) and [MVP-6 Step 3](phases/mvp-6/implementation-log.md)
  delivered opt-in authored literals, bounded current-user-role invocation data, historical context
  compatibility and the separate implementation security sitting.

### Phase 2.5.E (chat modes + per-tool approval) follow-ups — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#phase-25e-chat-modes--per-tool-approval-follow-ups)

- [x] **Extract the `[c]` reason-capture to a shared pure reducer (2.5-close Step 14 review, test-parity).** *Closed 2026-11-19 (MVP-4 step 2): moot — the older reason-draft path it describes was deleted together with the legacy approval prompt; the approval card's own reason box is the one path and has tests in both hosts.* The
  reason-capture keystroke glue is duplicated inline in `ChatApp` (chat-ink.tsx) and the Home controller; the shared
  primitives (`reduceApprovalKey`, `sanitizeApprovalReason`, `reduceEditorMotion`) are unit-tested and the Home path
  has an integration test, but the ChatApp inline copy has no direct test (matching the existing no-ChatApp-integration
  boundary). Extracting the capture step to one pure reducer (like the mention/effort submodes) would let both
  surfaces test the same function. **Scheduled → 2.6.M** (with tool-render v2). **Not pulled into the CLI MVP (checked 2026-11-04):** MVP-3 takes only render v2's two named behaviours, and paused Step 14b owns the shared reducer's call-site swap. *(low · apps/cli/src/render/tui/chat-ink.tsx + home-controller.ts)*

- [x] **Live `web_search` credential resolution in chat.** PR #107 delivered
  the [approved keyed operation](phases/mvp-7/implementation-log.md#unit-3b-controlled-implementation)
  in both interactive hosts. Search credentials stay outside generic HTTP
  and MCP. See the [live adapter checks](phases/mvp-7/results.md#live-adapter-checks).

### Phase-2 CLI (2.D) follow-ups — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#phase-2-cli-2d-follow-ups)

- [x] **The CLI chat persister writes a turn non-atomically — messages then session totals in separate
  auto-committed statements.** `apps/cli/src/chat/persister.ts` appends the user + assistant messages and then
  `updateSession`s the running totals as separate writes, so the DB legitimately passes through a state where a
  turn's messages are present but its totals are stale. `sessionStore.loadFull`'s read transaction (2.5.I S1)
  guarantees *snapshot* consistency (both reads see one DB snapshot) but not *turn* atomicity — a snapshot can
  observe messages ahead of their totals. To make "totals always match the returned messages" hold, wrap each
  turn's message-appends + `updateSession` in one host-side `db.transaction` (BEGIN IMMEDIATE). Bounded, host-side.
  **Scheduled → 2.6.H.** *(low · apps/cli/src/chat/persister.ts; surfaced during 2.5.I S2 review)* **Done:** `store.writeTurn` is one `BEGIN IMMEDIATE` transaction for the messages and the session totals (`packages/db/src/session-store.ts:667`, called from `persister.ts`); struck 2026-11-22, MVP-8 pre-flight.

### 2.I read-command follow-ups (PR #48 multi-agent review, 2026-06-24) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#2i-read-command-follow-ups-pr-48-multi-agent-review-2026-06-24)

- [x] **`AgentParseError` diagnostics on `chat --agent` / `agent run` — closed 2026-12-05.**
  MVP-6 Step 1 promotes the typed parser error to a safe field-named exit-2 invocation diagnosis,
  with relative source labels, in both human and machine-facing paths. The original parser error
  remains typed (the error is not retagged at source resolution). See [MVP-6](phases/mvp-6.md).

### Test depth — December sweep

- [x] **Resolved on review.** The [migration test](../../packages/db/src/migrate-lock.e2e.test.ts#L38)
  runs two [workers](../../packages/db/src/fixtures/migrate-racer.mjs#L19)
  against built `dist/index.js`. The [installed CLI smoke](../../tools/cli-package/smoke/workflows.mjs#L146)
  also exercises run history.

  *Original finding.* **dist-resolution packaging test** — the migration runner is tested only from `src/`; add
  a smoke test that imports built `dist/index.js` and runs `runMigrations` (the path consumers
  use). *(minor · packages/db/src/client.test.ts)* **Deferred 2026-06-07:** fragile as a Vitest unit
  test (it must import `dist/` which only exists after `turbo run build`, so it would skip or fail
  depending on run order). Belongs in a dedicated post-build packaging-smoke step, not the unit suite.

### 2.6.F (full-screen renderer) — deferred by ADR-0067 / ADR-0068 (recorded 2026-07-09) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#26f-full-screen-renderer--deferred-by-adr-0067--adr-0068-recorded-2026-07-09)

- [x] **Resolved on review.** [ADR-0069](../decisions/0069-string-width-for-the-cli-renderer.md) replaced the hand-built table.
  The [viewport tests](../../apps/cli/src/render/tui/viewport.test.ts#L209)
  cover wide text. All 72 cited code points measured two columns locally.

  *Original finding.* **`isWide` still under-counts a few non-emoji EAW=Wide BMP punctuation code points (Step-4b-2 Sonnet review, NIT).**
  The per-code-point `isWide` table misses a handful of East-Asian-Width=Wide BMP points immediately adjacent to ranges
  it already handles: U+2329/232A angle brackets, U+268A–268F (Yijing monogram/digram symbols), and the U+4DC0–4DFF
  Yijing Hexagram Symbols block (just past the 0x4DBF CJK-Ext-A cutoff). These render 2 cells but count 1 — the same
  UNDER-count class the emoji-presentation fix closed, only for rare glyphs no chat realistically emits. Safe-direction
  bias means over-counting is fine, so this is cosmetic. Fold the missing ranges into the deferred `Intl.Segmenter`/EAW
  wrap-cache hardening below rather than a one-off patch. *(low · apps/cli/src/render/tui/viewport.ts)*

- [x] **Cache writes use the selected context tier's rate.** `ratesFor` (`packages/llm/src/cost-tracker.ts`)
  moves input, output and cache-read onto the tier a prompt lands in (ADR-0071 §11), but cache-write stays on the flat
  `cacheWritePerMtokMicrocents` — because models.dev's tier schema publishes `input`, `output` and `cache_read` and
  **no `cache_write`**, so a per-tier write rate is not a number we have. Scaling one from the input tier's multiple
  would be a guess on a money path, which is the thing this ADR exists to stop. The exposure is a cache-write-heavy
  prompt above the 272k threshold on the four `gpt-5.6` variants (the only shipped models with both a cache-write rate
  and a tier). Resolve by extending `CatalogPriceTier` + the upstream schema **if models.dev starts publishing it**, or
  by asking upstream to.
  **2026-11-26 (MVP-11 unit 6 round-1 security sitting): the trigger has fired.** models.dev now publishes a tier `cache_write`
  for 24 rows, among them `claude-haiku-5-5` (the new zero-config chat default: $0.625 per Mtok above 100k against the flat
  $0.125), and `toPriceTiers` (`catalog/models-dev-schema.ts`) still drops it. Exposure today is none: no adapter sends
  `cache_control`, so no request writes the cache. The first adapter that does (or a provider that bills writes on its own)
  must carry `cacheWritePerMtokMicrocents` on `CatalogPriceTier` and use it in `ratesFor`; regenerate the snapshot then.
  **Closed 2026-11-30.** MVP-5 U1 added the tier rate to the estimator and accounting in `7409d866`.
  The approved models snapshot in `85d89676` carries the 15 published rates. The tier and strict-cap
  tests exercise billing and reservation across the threshold.
  [U1 implementation evidence](phases/mvp-5/implementation-log.md#u1-evidence).
  *(medium · packages/llm/src/cost-tracker.ts + catalog/models-dev-schema.ts; found by the 2.6.Q Step-6 Sonnet review)*

### Full-project review (2026-07-19) — deliberately unscheduled findings — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#full-project-review-2026-07-19--deliberately-unscheduled-findings)

- [x] **Resolved on review.** The [fallback tests](../../packages/llm/src/fallback-chain.test.ts#L1798)
  now expect transport failure and missing usage for a stream with no stop.
  [ADR-0082](../decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md) and [ADR-0104](../decisions/0104-unknown-provider-usage-is-durable-cost-uncertainty.md) preserve cost uncertainty.

  *Original finding.* **Annotate the `FallbackChain` cost-underreporting pinning tests as a KNOWN GAP, not a deliberate
  contract.** `fallback-chain.test.ts`'s "records a content-free success with no usage when the stream omits
  a stop chunk" (line 984) and its sibling (line 1000) assert `trace[0]?.usage`/`trace[0]?.cost` are
  `toBeUndefined()` when a provider stream ends without a usage chunk — literally encoding the known
  spend-under-reporting gap (the two failure paths named in [current.md](current.md)'s 2.6.C carry-overs,
  filed against 2.6.Q/[ADR-0070](../decisions/0070-durable-per-model-session-cost-attribution.md) §3) as the CORRECT,
  asserted behavior, with nothing in the suite signaling that the assertion itself is a product gap rather
  than a design choice. Add a comment on both tests marking them as pinning a known gap (with a pointer to
  the 2.6.Q fix) so a future engineer editing this file understands it is not a green test to preserve as-is.
  Independently shippable now — the comment-only annotation does not need 2.6.Q's 7 open maintainer decisions
  to land, unlike the underlying fix. *(low · packages/llm/src/fallback-chain.test.ts:984,1000; #292)*

### MVP-3b, MVP-3c, MVP-3d and the PR #99 reviews (2026-11-16 to 2026-11-18) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-3b-mvp-3c-mvp-3d-and-the-pr-99-reviews-2026-11-16-to-2026-11-18)

- [x] **ADR-0117 — return a protected-path refusal.** *Closed 2026-11-21 (found by the PR #101 review; the work was done in MVP-4 step 1, commit `c059a16f`, 2026-11-19): the lexical arm returns to the model with the fixed `PROTECTED_PATH_REFUSAL`, the credential-store arm and every refusal that only resolution reveals stay fatal ([ADR-0117](../decisions/0117-a-denied-tool-call-returns-to-the-model.md), its 2026-11-19 implementation note and its 2026-11-21 amendment). The XDG `~/.config/git/` directory joined the lexical arm in the PR #101 review (`2a852e4e`).* The protected-path predicate also covers credential stores,
  which the rule keeps fatal; split the two so a refused protected path can return to the model while a credential
  store stays fatal. *(The allowlist-miss half is closed: a command outside the allowlist is a card since MVP-4 step 4,
  and the `!` escape's config-line hint is retired.)* *(medium · apps/cli/src/engine/tool-host/fs.ts)*

- [x] **Delete the dead legacy approval prompt (found 2026-11-17, with the chord change).** *Closed 2026-11-19 (MVP-4 step 2, commit `066c8b64`): deleted behind a characterization test, with the `approve`/`reject`/`reject-with-reason`/`cancel` key actions, the `approvalPending` parameter, the reason-draft state in both surfaces and the dead `ChatView` block.* The store opens a card for EVERY approval (`requestApproval` builds a fallback review when the call has no preview), and `handleReviewInput` answers `handled` for every key while one is open, so the older prompt is never reached: the `approval={review === undefined ? approval : undefined}` block in `chat-ink.tsx` / `home-app.tsx` (its hint text is kept truthful meanwhile), the `reasonDraft`/`applyReasonDraft` capture and its React state, `reduceApprovalKey` in `chat-input.ts`, and the `approve`/`reject`/`reject-with-reason` members of `ChatKeyAction` that nothing produces any more. Delete them together with their tests; it touches the approval path, so it takes a review round. Other bare-letter confirms in the CLI (the native prompt host's `y/N`, MCP consent, the workflow gate prompt) are line prompts that a running turn cannot be typed over, a separate surface and not part of this.
  **Analysis (2026-11-18, read-only; the always-`undefined` prop and the abort route were re-checked against the code).** Correction: `reduceApprovalKey`'s Esc is **not** dead.
  `home-app.tsx` ~683-688 forwards a card `abort` as a synthesized Esc into `home-controller.ts` ~1789, then `reduceChatKey(approvalPending)` and `reduceApprovalKey`; it goes
  with ADR-0115's keymap work (or the synthesized Esc becomes a direct abort), not before. Proof by reading that the block never renders: `approval` is assigned only at
  `chat-store.ts` ~863 and `review` at ~871 in the same synchronous executor before the only `flush()` (~877), so `approval={review === undefined ? approval : undefined}`
  (`chat-ink.tsx` ~1822, `home-app.tsx` ~215) is always `undefined`, and the three action kinds are produced by nothing, so `reasonDraft` is never set. Not proved: a
  synchronous throw between the two assignments would leave an approval with no card (none found by reading); add a store property test, `approval !== undefined` implies
  `review !== undefined`. **Delete (about 200 production and 200 test lines):** the `approval` and `reasonDraft` props and block, `applyReasonDraft`, `reasonCaptureOpen` and
  its capture handler in `chat-ink.tsx`; the matching lines in `home-app.tsx` and in `home-controller.ts` (`reasonDraft` state, `routeReasonKey`); the three action kinds and
  `reasonCaptureOpen` in `chat-input.ts`; `formatApprovalTarget` (`chat-projection.ts` ~757) with its tests. **Keep** `answerApproval`, `requestApproval`, `PendingApproval`,
  `snapshot.approval` (the card host reads it), `denialReasonDisclosure`, `sanitizeApprovalReason` and the `approvalPending` gates. **Tests to adapt:** `chat-input.test.ts` ~173-309
  and ~596-604, `readable-feedback.test.tsx` ~28-62 (the disclosure stays pinned in `tool-review-host.test.tsx` and `chat-app.test.tsx`), the `reasonDraft` assertions in
  `home-controller.test.ts`. Recommended order: the first steps of MVP-4 (see the S3776 entry below), so one cumulative D64 round and one sitting cover it; a stand-alone
  increment would need two rounds and would refactor code the keymap rewrites anyway. *(low · apps/cli/src/render/tui)*

### PR #99 merge CI observations (2026-11-18) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#pr-99-merge-ci-observations-2026-11-18)

- [x] **The required `coverage` job stopped at its 45-minute limit on PR #99's final head, in both runs (2026-11-18) — analysed the same day; the narrowing is applied and closed by its first CI runs (2026-11-19).** The `pull_request`
  run `44222406356` (job started 02:58:01) and the `push` run `44222399222` (started 02:54:03) each ended exactly 45 minutes after their own start, with the annotation
  "The job has exceeded the maximum execution time of 45m0s" and the step "Engine coverage floor" cancelled. It was not a hang (the log shows test files completing
  normally seconds before the stop) and not a manual cancel (the two stops are four minutes apart, each at its start plus 45:00). The job took 26 to 38 minutes in
  six earlier completed runs (`de0573b1`, `a15c8f8e`, `13a79431`), 29 and 38 at `13a79431`; since then only seven `apps/cli/src/render/tui/tool-review-*` files changed in
  product code (the Sonar fixes, which the full local gate verified with the enforced coverage run: 917 files, 20,745 tests, 20,720 passed and 25 skips). The limit was 30 until
  2026-11-04, when the job took 15 to 27 minutes, and is 45 now. The merge commit's run `44232410834` passed it in 41 min 10 s (the same tree as `bb6f1671`).
  **Analysis (2026-11-18, read-only, 57 completed runs with logs): both slower and larger.** Runner speed varies 1.9× on identical code (the same tree took 29.4, 38.2 and
  41.2 min, and needed more than 45.3 on `bb6f1671`); the two runs of a same-SHA push/PR pair are independent draws (correlation 0.04 over 19 pairs, and lone runs are not faster),
  so the double trigger does not make them contend. The workload also grew: between `de0573b1` and `13a79431`, on equally fast runners, test time rose 1,048 → 1,199 s, 75% of
  it `tool-review-host.test.tsx` (36 s → 119 s, 144 → 266 tests). The step is 99% of the job and runs **all 917 test files** (20,745 tests) at `--maxWorkers=1`, although
  thresholds exist only for `packages/llm` and `packages/mcp`: apps/cli is about 74% of the test time, `packages/db` 17%, core 4.7%, llm and mcp 3.5%. The six per-test 5 s
  timeouts since 11-11 were all apps/cli CPU-bound tests running under coverage on a slow runner; a higher job limit would not fix them. **Remedy verified locally (2026-11-18):**
  `vitest run --coverage --maxWorkers=1 --dir packages` under `CI=true GITHUB_ACTIONS=true RELAVIUM_COVERAGE_ENFORCED_ONLY=1` passed 407 files in 4 min 44 s (at machine load
  about 13), and every enforced or reported line and branch figure equals the CI run of `002dda58` to two decimals (llm 97.80 / 95.72, mcp 96.56 / 91.30, core 96.83 / 91.59,
  db 97.85 / 93.21; only `shared` lines differ, 96.62 against 96.72, and it has no floor), so narrowing the instrumented run does not change what the floor measures; the apps
  tests still run in `ci-work`. Expected saving about 22-32 min per run. A change touches `tools/coverage-gate/run.mjs`, the pins in `tools/ci/workspace-scheduling.test.mjs`
  (run args ~line 47, timeout ~195-196) and `tools/ci/local-gate.test.mjs` ~99-122 (the local `pnpm gate` coverage lane shares the script), and a note in
  `docs/standards/testing.md`. Raising the limit to 60 saves nothing and only postpones this; sharding the run would move the thresholds into a merge job and rewrite many
  pins, which the narrowing makes unnecessary; do not remove `--maxWorkers=1` (commit `122e8189` made it on purpose, "retaining every case, threshold and native concurrency assertion"; its footer cites ADR-0111, whose title is about the lazy packaged runtime, so the commit message is the only recorded reason). Hot spots if more is needed
  later: `tool-review-host.test.tsx` (about 120 s on every runner) and `packages/db/src/session-usage-scale.test.ts` (one test, 91-215 s). It matters because a required check
  that cannot finish blocks every PR, and since the speed-up it is the longest job. **Applied (maintainer chose it 2026-11-18; commit `63123bd9`):** `tools/coverage-gate/run.mjs` passes `--dir packages`, the pin test expects it (mutation-checked) and the real
  `pnpm coverage:enforced` entry passed under the CI environment (407 files, 4 min 50 s, same figures). **Closed 2026-11-19:** the first CI runs on `development` after the change show the job's own duration and a green result: 10 min 56 s in run `44395981912` (`cf5ad1d3`) and 12 min 25 s in run `44402914088` (`2ce6a252`), against 26 to 45+ minutes before. The step ran 407 test files (11,214 tests passed, 11 skipped; the earlier job ran 917 files) and `llm` read 97.80 lines and 95.72 branches, the figures of the `002dda58` run. The apps tests keep running in `ci-work`, and the
  hot spots named above stay a possible later optimization, not an open item. *(medium · .github/workflows/ci.yml,
  tools/coverage-gate)*

### PR #101 report A — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#report-a-code-and-security-review)

- [x] **Superseded on review.** Removing new remembered grants removed the misleading `canRemember` offer. See the [decision scope](#decision-scope).

  *Original finding.* **`writable()` is a best-effort `accessSync` that follows a symbolic link (A·M2).** `canRemember` can say yes for a path that is a link; the write itself refuses a link (`O_NOFOLLOW`), so nothing is bypassed, but the card can offer *Remember* and then fail. Mirror the reader's `lstat` and `O_NOFOLLOW` discipline in the pre-check. **Owner: not assigned.** *(low · apps/cli/src/permissions/command-grants.ts)*

### PR #101 report B — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#report-b-systematic-review)

- [x] **Superseded on review.** The old grant section is absent from Home. Legacy inspection remains in `permissions list`. See the [decision scope](#decision-scope).

  *Original finding.* **The Home's sheet store tells nothing about ignored records (B·H14, Home half).** `permissions list` now says on stderr that records made with another key were ignored (`5d2ac9ab`), and a chat's store reports it once through `notify`; the Home's per-read store (`drive-home.tsx` ~1806) passes no `notify`, so after a reset keychain its sheet shows "nothing remembered" for a file that holds unverifiable records. Pass a sanitized notice, or return the ignored count in the port's list result. **Owner: not assigned.** *(low · apps/cli/src/home/drive-home.tsx)*

- [x] **Superseded on review.** The grant creation path that reported a concurrent revocation as a successful remember is gone. See the [decision scope](#decision-scope).

  *Original finding.* **A `remember` that finds a live record reports success without re-reading (B Medium).** If another process tombstones that grant between the read and the answer, the person is told it is remembered and the grant is dead; append a new record or re-fold after the write, and add a two-store test. **Owner: not assigned.** *(low · apps/cli/src/permissions/command-grants.ts)*

### PR #101 report C — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#report-c-adversarial-pass-decisions-and-open-questions)

- [x] **Ruled on review.** K9 already records the session exemption. No implementation was requested.

  *Original finding.* **K9 (rationale recorded; no work): a *Session* answer is exempt from the write rule.** The maintainer's round 2 ruling of 2026-11-19 (ADR-0118, step 4) is that a session approval given knowingly is not affected by a later write: the person saw the whole command on the card and answered it for that chat; [ADR-0138](../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) §3 limits the exemption to that chat. Kept as ruled. K5 (a grant is root-scoped, not directory-bound) and K7 (the Home's draft) are documented in [command-permissions.md](../reference/cli/command-permissions.md) and [home.md](../reference/cli/home.md); K6 (a repository `[chat]` limit above the operator's base is a hard error naming the layer) is kept, and no compatibility path is needed (no deployed users; [config-spec.md](../reference/contracts/config-spec.md#chat-limits)).

### Closed by the PR #101 fix increment, and what its own review round left open — December sweep

The incremental fixes landed on `development`. See [the later review](deferred-tasks-parked.md#closed-by-the-pr-101-fix-increment-and-what-its-own-review-round-left-open) for the residuals.

[Remaining findings from this review](deferred-tasks-parked.md#closed-by-the-pr-101-fix-increment-and-what-its-own-review-round-left-open)

- [x] **B6: the *Remember* cancellation guards had no tests.** *Closed 2026-11-21 (`7a1f8cfa`): four tests (an answer after the abort writes no grant; a write that aborts the signal keeps the grant, says so once and cancels; a cancelled failed write announces nothing; the normal path), each guard proved by a mutation.* *(high · apps/cli/src/chat/chat-mode-commands.test.ts)*

- [x] **H1: the keychain fake ignored a failing `delete` (B·H1).** *Closed 2026-11-21 (`52dfff9c`): both fakes throw when locked; the tests assert the file is removed, the key stays and no keychain error is printed.* *(high · apps/cli/src/permissions, apps/cli/src/commands/permissions.test.ts)*

- [x] **H12: the absolute-backstop test (B·H12).** *Closed 2026-11-21 (`38ce5ff1`): measured at 5.4 s, not 50 s; 87% of it was V8 capturing a stack trace for every brand probe in `packages/llm/src/inert-data.ts` (a quadratic cost per round); the test runs the turn with `Error.stackTraceLimit = 0` and takes about 0.9 s. The cost in `inert-data.ts` itself is the open entry below.* *(packages/core/src/engine/agent-turn.test.ts)*

- [x] **U1, U2 and T1 (Report C).** *Closed 2026-11-21: U1 (`ecd9aae5`) the Review tab wraps each answer whole or says how many characters it hides; U2 (`d971dfc3`) an arrow key while a withdrawal is armed is not typing (the arrow still moves nothing: the question is dropped, as ADR-0137 documents); T1 (`64787e66`) the grapheme tests use an `Intl.Segmenter` oracle and a generator that no longer falls back to `xxxxxxxx`. V6a-11 (a `d` refused on a too-small terminal counts as typing) was refuted: ADR-0137 round 3 F3 pinned it.* *(apps/cli/src/render/tui)*

- [x] **Superseded on review.** Remembered commands no longer depend on wall-clock write marks. See the [decision scope](#decision-scope).

  *Original finding.* **A clock set ahead keeps a grant fresh past a later write, and a renewal in the same millisecond as the mark stays stale** ([ADR-0138](../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md)). The mark never moves backwards and a renewal needs a strictly later time; the fix is `max(previous, now, the root's latest grant time + 1 ms)` for a mark and `mark + 1 ms` for a renewal. *(low · apps/cli/src/permissions)*

- [x] **Superseded on review.** The retired project marks no longer have to invalidate grants across nested projects or MCP writes. See the [decision scope](#decision-scope).

  *Original finding.* **A write is recorded against the chat's own root only** (ADR-0138 §6): a chat rooted at a parent directory that edits a nested project's file does not outdate that project's grants, and a file written by an MCP tool (an egress-class action, approved with no card in `auto`) is never marked. Fix: mark every ancestor root that has a grant; mark an approved MCP write. *(low · apps/cli/src/chat/chat-mode.ts)*

- [x] **Superseded on review.** The popup has no remembered rows to mark stale. Session verification is a separate mechanism. See the [decision scope](#decision-scope).

  *Original finding.* **The `/permissions` sheet shows no stale state, and the Home's port has no `standing`.** A remembered row reads the same whether `auto` will run it or ask; the card says why when it asks. The note for a withdrawn session approval was hedged (`auto may run it unasked`). *(low · apps/cli/src/permissions/chat-permissions.ts, apps/cli/src/render/tui/permissions-sheet.ts)*

- [x] **Superseded on review.** The per-write keychain read for project marks is gone. See the [decision scope](#decision-scope).

  *Original finding.* **Each approved file write reads the OS keychain** (ADR-0138: the key is read afresh so a chat that cached a replaced key signs with the current one). It is synchronous and small; a long `auto` turn pays it per write. Cache with a short lifetime if it shows. *(low · apps/cli/src/permissions/command-grants.ts)*

### SonarCloud gate on PR #101 (2026-11-21) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#sonarcloud-gate-on-pr-101-2026-11-21)

- [x] **Fixed 2026-11-21 (16 findings).** The bug; three super-linear regexes in `programName`/`codeCarrier` (S8786: the three suffix rules backtracked quadratically on a long near-miss name from a model-written argv, 20,000 characters 0.6 s and 100,000 about 54 s, now a linear loop, pinned by a bound test that fails on the regex form); four tests with no `expect` of their own (S2699: they ended on a polling wait that throws on timeout, which is a real assertion Sonar cannot see; each now ends on a plain `expect`); three generic matchers (S5906), `[0-9]` to `\d` (S6353), three duplicate imports (S3863) and one `??` (S6606).

- [x] **38 smells refactored on 2026-11-22 (`c27a350c`), counted on `main` against the lines the PR added (the pull request's own 43 count differs by a few sites, and two more went away with them).** 28 nested ternaries (S3358), seven cognitive-complexity findings (S3776), two index keys (S6479) and the optional-chain suggestion (S6582) became named helpers with no change of behaviour, behind a differential harness, a mutation sweep, four reviews (one of them a security sitting) and permanent tests for every helper the adequacy review found unpinned; see the [Sonar cleanup before MVP-8](phases/phase-2.6-conversational-authoring.md#sonar-cleanup-before-mvp-8-2026-11-22).

### MVP-8 step 1 review (2026-11-22) — the lows left open on purpose — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-8-step-1-review-2026-11-22--the-lows-left-open-on-purpose)

- [x] **Unpin by row, for a ref that is not valid UTF-8.** A crafted `run_pins` row whose ref is invalid UTF-8 is listed as replacement characters, so its listed ref matches nothing and the row holds a cap slot. Needs same-user write access to `history.db`. *Trigger:* a report of a full pin list, or the step-4 browser's pin key ([ADR-0140](../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §5) is built, whichever comes first; the fix is to return the row's `rowid` from `listPins` and delete by it. *(low · packages/db/src/run-pins.ts; security sitting 2026-11-22)*
  **Closed 2026-11-23 (MVP-8 step 4, increments 4a, 6 and 7; commits `6d8eb96b` and `015683cd`):** `listPins` returns each pin's `rowid` and an `oversized` mark, `unpinByRow` removes exactly that row, and the browsers' `p` uses it for any pin whose key cannot be spelled back: a pin whose workflow left the catalog and a pin whose run is gone are removed by their row, and the run detail's `p` toggles the run under its full id by the same path as a History row. Pinned by `packages/db/src/run-pins-rowid.test.ts`, "is listed as replacement characters, matches no key, and is removed by its row" and "frees the slot it held at the cap, so a fifty-first pin that was refused goes in once the row is removed"; `apps/cli/src/render/tui/tab-host-pin.test.ts`, "removes a pin whose workflow left the catalog by its row" and "removes a pin whose run is gone by its row"; and `apps/cli/src/render/tui/tab-host-node.test.ts`, "pins under the run`s canonical key, shows the mark in the header, and unpins with the next p" (the detail's `p`).

- [x] **The absence vocabulary and the run's held terminal in the run detail.** The run detail decides "finished" from the run row's status only, so a run whose terminal is held in the outbox reads `in progress`; and the absence texts (`did not run`, `did not finish`, `in progress`, `not recorded (older log)`, `not recorded for this attempt`, `refused`, `failed after N ms`, `ok in N ms`) appear in no reference yet. *Owner: MVP-8 step 4 (the node page), which draws them; state the vocabulary in the reference when it lands.* *(low · apps/cli/src/history/run-detail-model.ts; docs/reference/cli/)*
  **Closed 2026-11-23 (MVP-8 step 4, increments 6 and 7).** *The held terminal:* the run detail reads the terminal outbox first and builds a run whose end is held as finished (`readRunDetail`, commit `015683cd`), so the page says `held` and no figure says `in progress`; pinned by `apps/cli/src/history/run-detail-source.test.ts`, "says in progress for a run that is running, and never for the same run once its end is held", and `apps/cli/src/render/tui/tab-host-history.test.ts`, "a run whose end is held says `held` and never `in progress`". *The vocabulary:* the Home reference's [Words for what is absent](../reference/cli/home.md#words-for-what-is-absent) lists every sentence (thirteen) and the four tool outcome words (`ok`, `ok in <duration>`, `refused`, `failed after <duration>`); `apps/cli/src/render/absence.ts` is the one module that spells them, and the run detail's model and the node page import them and write none of their own. `apps/cli/src/render/absence.test.ts`, "lists exactly the sentences of the module: none missing from the reference, none only in the reference" (and the same for the outcome words), compares the module with the reference read from disk in both directions, and `apps/cli/src/render/tui/tab-host-node.test.ts`, "has a page for every sentence the reference lists, and lists every sentence a page can say" and "draws `<sentence>` exactly as the reference spells it" (one case for each sentence), draw each of them on a real node page. The step added four sentences (`not yet run`, `no output`, `(empty)`, `unavailable`), named `skipped` and `no tool calls`, and changed one: a node of the frozen workflow that has no record in a run that has not ended says `not yet run`, where the model said `in progress` for a pending row.

### MVP-8 step 2 review (2026-11-22) — the lows left open on purpose — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-8-step-2-review-2026-11-22--the-lows-left-open-on-purpose)

- [x] **The blank-secret refusal lives in the CLI shell, not in `resolveSecretInputs`.** The run core checks only a missing and an unexpected name; a blank value is refused by `parseSecretLines`, so a host port that does not use it would pass `''` through as "re-supplied". A Home port must refuse a blank value itself. *Trigger:* the Home run host (MVP-8 step 3). *(low, step 3 obligation · apps/cli/src/run-core/resume-run.ts:625; apps/cli/src/secrets/parse-secret-lines.ts:8)*
  **Closed 2026-11-23 (MVP-8 step 3, increment 3, commit `ed9c33a2`):** the Home's port refuses a blank value itself (`refuseBlankSecrets` in `apps/cli/src/home/run-host.ts`, fixed text, on a start and on a resume); pinned by `apps/cli/src/home/run-host.test.ts`, "(d) is refused by the wrapper when its value is blank", and, for a resume that leaves the gate pending, `apps/cli/src/home/run-host-resume.test.ts`, "refuses a blank value at the port, and leaves the gate pending for another answer".

- [x] **A resumed hosted leg must not skip the per-machine consent check ([ADR-0084](../decisions/0084-consent-before-a-local-mcp-spawn.md)) on the ground that the run was started with `--allow-mcp-stdio`.** The flag is a per-invocation digest list, not a recorded decision. *Trigger:* the step 3 port review. *(low, step 3 obligation · apps/cli/src/engine/mcp-consent-gate.ts:106 and :159)*
  **Closed 2026-11-23 (MVP-8 step 3, increment 7a, commit `de5faea6`):** a hosted resume builds the same consent gate a start does (`#consentGate` in `apps/cli/src/home/run-host.ts`), so a server this machine holds no grant for is asked about through the Home's consent card and one it approved starts without a question; pinned by `apps/cli/src/home/run-host-resume.test.ts`, the "(b) a resumed leg runs the consent check again" group (asks through the card, asks nothing for an approved server, refuses with the gate still pending when the card says no).

- [x] **The head recorded at a park is the last sequence ASKED, not the last acknowledged: settled, and the path does not exist.** A failed non-terminal write fails the run at once: `#writeDurable` sets `#failure`, and `#step` settles `run:failed` before `#handleIdle` could pause, with no reset of `#failure` anywhere. So no park follows a failed ask. The guarded ask moves `#lastAskedSequenceNumber` (`engine.ts:5456`), so any later ask conflicts with the durable head instead of parking. In-flight writes settle before a park (`#parkAfterReceipts` and `#depart` join the host work first). Settled by code reading on 2026-11-22; no test was needed because the sequence cannot occur. *Re-open trigger:* a non-fatal non-terminal write failure, or any path that clears `#failure`. *(low · packages/core/src/engine/engine.ts:5456, 5510–5530, 2381–2387)*

- [x] **The unreachable `RunResources` guard throw in a `finally` would skip `closeHistoryDb`.** `releaseMcp` throws on a reused object before the database close runs. Not reachable in production; a step 3 host must create one `RunResources` per run. *Trigger:* the step 3 host. *(low · apps/cli/src/run-core/run-resources.ts:91; apps/cli/src/commands/gate.ts:301 and apps/cli/src/commands/run.ts:260)*
  **Closed 2026-11-23 (MVP-8 step 3, increment 3, commit `ed9c33a2`):** the Home host creates one `RunResources` for each leg (`#hostLeg` in `apps/cli/src/home/run-host.ts` calls `#createResources` once per leg, and a leg's tail releases it once), so the guard is never reached; `apps/cli/src/home/run-host.test.ts` runs a pause and the resume that answers it on one host (a reused object would throw its typed single-use error), and its "(f) tears down in the ADR order" case runs the real `releaseMcp` through the leg's own object. The guard itself stays, as the single-use backstop.

### MVP-8 step 3 review (2026-11-23) — the lows left open on purpose — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-8-step-3-review-2026-11-23--the-lows-left-open-on-purpose)

- [x] **Live node rows are glyph-only for pending, running and skipped.** *Closed 2026-11-28 (MVP-11 close-out): `RunApp.tsx` draws `{mark} {wordOf(role)} {nodeId}` from the one glyph table, so every node row carries a word beside its glyph.* *Was:* The run view mounts the `RunApp` projection, whose rows for those three states draw a glyph and no word, so with colour off the difference is the glyph alone (ADR-0122 §7.2 asks for a glyph and a word). Pre-existing in `relavium run`. *Trigger:* [MVP-11](phases/mvp-11.md) Step 3b (every status table imports the one glyph table, and [that table](phases/mvp-11.md#410-the-visual-language) puts a word beside every glyph), or an accessibility report. Check at that step that the run view's rows for pending, running and skipped show the word; if the step does not reach `format.ts`, this stays open. *(low · apps/cli/src/render/tui/format.ts)*

- [x] **Resolved on review.** The [Home totals](../../apps/cli/src/home/home-store-totals.test.ts#L318)
  and [Attention rows](../../apps/cli/src/render/tui/home-pages-urgent-ladder.test.ts#L195)
  cover omitted rows and partial reads.

  *Original finding.* **The Attention rows have no `+N more` cue.** At most eight parked runs are read, and the rows that fit the terminal are drawn with the window following the focus; a project that parks more shows no count of the rest. *Trigger:* a project that parks more than the rows that fit, or the Active tab of step 4, which lists them all. *(low · apps/cli/src/render/tui/home-view.tsx, `parkedRows`; home-attention.ts `PARKED_RUNS_MAX`)*

- [x] **Resolved on review.** The PR #102 fixes `27519b99` and `acb61f22` bind the confirmed
  workflow to the [launch digest](../../apps/cli/src/home/run-launch.ts#L123).
  The [host test](../../apps/cli/src/home/run-host.test.ts#L1514) refuses changed content.

  *Original finding.* **The workflow file is read three times, so a file changed between `Yes` and the start runs the changed file.** The catalog reads it for its label, the pick reads it (`catalog.load`) to show the file, and `prepareRun` reads it again to start, so a file edited after the person said `Yes` is the one that runs. Outside the cooperating-storage threat model (the workspace is the person's own). *Trigger:* a shared or untrusted workspace is supported; the fix is to hand the parsed definition (or its digest) from the pick to `prepareRun` and refuse a start whose file no longer matches. *(low · apps/cli/src/home/run-launch.ts, `catalog.load`; apps/cli/src/home/run-host.ts and apps/cli/src/run-core/prepare-run.ts, `prepareRun`)*

### MVP-8 step 4 review (2026-11-23) — round 1: closed by the fixes, and what is left open — December sweep

- [x] **C1: a History page re-read after its eviction could leave a stale next page.** *Closed 2026-11-23:* `recordNext` drops every kept page past a page whose cursor changed or ended. Pinned by `apps/cli/src/history/history-source.test.ts`, "drops the pages past a page whose boundary moved, so a page 0 re-read after its eviction never leaves a stale next page". *(medium · apps/cli/src/history/history-source.ts)*

- [x] **C2: the Active poll re-read every paused run's log and re-parsed the outbox at each tick.** *Closed 2026-11-23:* the gate count is kept per run under a key of the run's row (status and `updated_at`) and read again after one lease TTL; the outbox's held ids are kept under the file's size and mtime stamp; the token carries the hosted run's id; a read does not touch a database closed while the outbox was awaited; a cost read that throws no longer ends a key. Pinned by `apps/cli/src/history/active-source.test.ts`, "a paused run's gate count is kept per run, so a tick does not read every log again" (six tests) and "the asynchronous read" ("parses the outbox again only when its stamp moved, and a held set that changed is picked up", "does not read the database when it closed while the outbox was being read"), `apps/cli/src/history/change-probe.test.ts`, "the hosted run", `apps/cli/src/engine/terminal-outbox.test.ts` ("stamps the file by its size…") and `apps/cli/src/render/tui/tab-host-history.test.ts`, "never throws out of a key for a cost that cannot be read for a reason that is not the run's". *Two events in one millisecond leave a run's row as it was, so a kept count can be one gate behind until the next event or one lease TTL; the card itself reads the log afresh.* *(medium · apps/cli/src/history/active-source.ts, active-poll.ts, change-probe.ts)*

- [x] **C3: the pin cap counted every pin in the store while the Defined tab listed only this project's.** *Closed 2026-11-23:* a workflow pin of another project is a row marked `? other project`, removable by `p` (by its row), and a pin refused at the cap names the stored total and how many are in other projects or are runs. Pinned by `apps/cli/src/render/tui/tab-host-pin.test.ts`, "at the cap names what the store holds, lists the pins of other projects as rows, and p on such a row removes it so the pin then fits", `apps/cli/src/history/defined-model.test.ts`, "a pin of another project", and `apps/cli/src/home/defined-port.test.ts`, "lists the workflow pins of other projects as rows, and says what the store holds in all". The cap itself stays global at fifty (the maintainer's decision). *(medium-low · apps/cli/src/render/tui/tab-host-workflows.ts, apps/cli/src/home/defined-port.ts)*

- [x] **C4: the tab's cost copy grew with every row scrolled over.** *Closed 2026-11-23:* the copy is bounded to the source's own 500 entries (round 2 made both drop the run asked for least recently, not the one read first). Pinned by `apps/cli/src/render/tui/tab-host-history.test.ts`, "keeps at most 500 costs, the oldest read going first, however many rows were scrolled over". *(low)*

- [x] **S1: an output node whose id names a credential showed its value on the node page and masked it on the run summary.** *Closed 2026-11-23:* the page is given the node id and masks a primitive value whole by the summary's own rule. Pinned by `apps/cli/src/history/node-detail-model.test.ts`, "masks the value of an output whose node id labels a credential, whole, as the final summary does for the output of that name", and `apps/cli/src/render/output-masking.test.ts`, "masks the value of an output whose NAME labels a credential on both surfaces". *(low)*

- [x] **S2: the authored model was only sanitized.** *Closed 2026-11-23:* it is scrubbed whole and then cut, as a stored model is. Pinned by `apps/cli/src/history/node-detail-model.test.ts`, "masks an authored model that is shaped like a key, as it masks a stored one". *(low)*

- [x] **S3: two valid files with one workflow id made `r` and `x` take the first silently.** *Closed 2026-11-23:* both refuse, naming both paths. Pinned by `apps/cli/src/home/run-launch.test.ts`, "two files that declare one workflow id", `apps/cli/src/commands/export.test.ts`, "rejects an id that two valid workflow files declare, naming both paths, and exports neither", and `apps/cli/src/render/tui/export-card.test.ts`, "refuses an id two workflow files declare, before the card asks, naming both files". *(low)*

- [x] **S4: the repository allowlist on the Permissions tab was escaped and not masked.** *Closed 2026-11-23.* Pinned by `apps/cli/src/render/tui/tab-host.test.ts`, "masks an entry that is shaped like a key, command and pattern alike". *(nit)*

- [x] **S5: no re-sanitize at draw time.** *Closed 2026-11-23:* every line the tab host draws passes `sanitizeInline` once more. Pinned by `apps/cli/src/render/tui/tab-host-view.test.tsx`, "TabHostView sanitizes at draw time". *(nit)*

- [x] **U1: the `masked · shortened` note sat on the heading's right and was dropped at 80 columns.** *Closed 2026-11-23:* the notes are a row of their own under the heading. Pinned by `apps/cli/src/render/tui/tab-host-node.test.ts`, "at 80 columns a masked and shortened output shows both words, on a row of its own under the heading". *(medium)*

- [x] **U2: a gate card's `Ctrl+C` or a run view's close left the "command is the tab host" flag set, so a later `Esc` left the Home.** *Closed 2026-11-23:* the flag is read before it is cleared and the command ends with its screen (round 3 made `closeScreen` do that; see the rounds 2 to 4 section). Pinned by `apps/cli/src/render/tui/home-tab-host.test.ts`, "the command is over once its screen is gone, however it went". *(medium)*

- [x] **U3 to U6: the reference and the runbook said what the code did not.** *Closed 2026-11-23:* the tab memory, the keys of the host, the hint below 80×24 (`Enlarge the terminal — Esc steps back, or closes at the list.`, `TAB_HOST_TOO_SMALL`), the Defined row's contents, the status line's place, the permissions screen's wording, the detail header (the workflow's name is cut first), the legends of a detail that is loading, missing or unreadable (no scroll key) and the `Tab` item where it fits. Pinned by `apps/cli/src/render/tui/tab-host-history.test.ts`, "the run detail says what it could not read, and keeps what identifies the run", and `apps/cli/src/render/tui/tab-host.test.ts`. *(medium and low · docs/reference/cli/home.md, docs/runbooks/windows-interrupt-evidence.md rows 28 and 30)*

- [x] **T1: the run detail's three notices and the node page's partial-log notice were drawn by no test.** *Closed 2026-11-23.* Pinned by `apps/cli/src/render/tui/tab-host-history.test.ts` ("draws a notice for an outbox it could not read, for a log longer than the pages read, and for rows a newer version wrote") and `apps/cli/src/render/tui/tab-host-node.test.ts` ("draws the notice a log longer than the pages read leaves, and none for a log that was read whole"); `RUN_DETAIL_MAX_PAGES` (20) and `RUN_DETAIL_EVENT_PAGE` (1000) are pinned by `apps/cli/src/history/run-detail-source.test.ts`, "reads at most 20 pages of 1,000 events…". *(medium)*

- [x] **T2: a mutant of the held-terminal loader survived.** *Closed 2026-11-23.* Pinned by `apps/cli/src/history/run-detail-source.test.ts`, "reads the outbox first…" (an unfinished run the outbox does not name). *(medium)*

- [x] **T3: the batch bounds were tested through the exported constants.** *Closed 2026-11-23:* the literals 200 and 201 are asserted in `packages/db/src/run-history-store-batched.test.ts` and `packages/db/src/run-history-summaries-by-id.test.ts`, and `apps/cli/src/history/batched-state-events.test.ts`, "chunks at exactly the size the store accepts, 200", pins the CLI's chunk to the store's bound. *(medium)*

- [x] **T4: clock assertions, substring matches and two tests that read an operator home.** *Closed 2026-11-23:* the `performance.now` and `Date.now` comparisons are gone (the work counts carry the claim: round 2, 2026-11-23, replaced the four that survived in `node-detail-model.test.ts` and `run-detail-model.test.ts` with the scrubber's call and character counts and a counted string walk, as `output-masking.test.ts` does), the absence sentences are compared by whole figure (`figuresOf` in `tab-host-node.test.ts`), the vacuous `toBeDefined` is gone, and `export-bytes.test.ts` and `catalog-nodecount.test.ts` are handed a temporary home (`ExportCommandDeps.homeDir`). *(low)*

- [x] **T5: three sentences were spelled outside `absence.ts`.** *Closed 2026-11-23:* `no message recorded` and `no node was recorded` are in the module and the reference (fifteen sentences; `not recorded` is the existing `NOT_RECORDED`). Pinned by `apps/cli/src/render/absence.test.ts`, "has fifteen sentences…", and `apps/cli/src/render/tui/tab-host-node.test.ts`, "every absence sentence is the one the reference lists". *(medium)*

### MVP-8 step 4 launch review — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-8-step-4-review-2026-11-23--round-1-closed-by-the-fixes-and-what-is-left-open)

- [x] **Resolved on review.** The same digest check as the step 3 finding covers `r`.
  See the [original fix](#mvp-8-step-5-review-2026-11-23--what-the-reviews-closed-and-what-is-left-open--december-sweep).
  [Configuration and grant coverage](deferred-tasks-parked.md#mvp-8-step-5-review-2026-11-23--what-the-reviews-closed-and-what-is-left-open) remains separate.

  *Original finding.* **`r` reads the workflow file twice, so a run can start from content other than what was confirmed.** The launch flow loads the file for the form and the confirmation (`catalog.load(choice.path)` in `pick`), and the host reads it again when the run starts (`host.start({ workflow: choice.path })`): a file changed between the two (a second process, a checkout, an editor's save) runs as the second content under a confirmation that named the first. The path is now compared with the row's own (round 2) and the file's id is checked at the pick (round 3), which close a different file; the same file's content is not. *PLAUSIBLE, and outside the cooperating-storage threat model: the writer needs access to the project's files.* *Trigger:* a shared or untrusted workspace is supported; the fix is to hand the host the parsed definition (or a digest it checks) instead of a path it reads again. *(low · apps/cli/src/home/run-launch.ts, `pick` and `start`; apps/cli/src/home/run-host.ts)*

### MVP-8 step 4 review (2026-11-23) — rounds 2 to 4: closed by the fixes, and what is left open — December sweep

- [x] **R4-1: the node page's first-failed key was tested in lower case only.** *Closed 2026-11-23:* `N` is pressed and must set the first failed node's message. Pinned by `apps/cli/src/render/tui/tab-host-node.test.ts`, "names exactly the keys it answers to, and each does what it says". *(medium · tests)*

- [x] **R4-2: a key that moves nothing did not ask again for a cost that could not be read, so "press a key to retry" was false on a one-row list.** *Closed 2026-11-23:* a key that leaves the cursor in place reads the window's faulted costs again; a window with known costs reads nothing. Pinned by `apps/cli/src/render/tui/tab-host-history.test.ts`, "a key that moves nothing asks again for a cost that could not be read". *(low)*

- [x] **R4-3: the `pinOnDefined` comment said a removed row's cursor never lands on another row of the same name; it can.** *Closed 2026-11-23:* the comment is corrected and the test that pins the second of two same-name pins is renamed to what it shows. The residual is open below. *(low · tests and comments)*

- [x] **R4-4: the launch refusals for a moved file and for two files with one id put the paths after a filler, and at 80 columns no path showed.** *Closed 2026-11-23:* the two-files refusal names the files by their stems, or by their full file names when the stems are equal (`fileNames` in `apps/cli/src/home/run-launch.ts`); the moved-file refusal names the file that holds the slug now, by its full file name (`launchMoved`); the remedy comes first in both. Pinned by `apps/cli/src/render/tui/tab-host-defined.test.ts`, "a refused launch names its files on the message row at 80 columns", and `apps/cli/src/home/run-launch.test.ts`, "two files that differ only by suffix keep their suffixes" and "a file that moved to a name with the same stem". The two-files sentence can be cut at the slug when both file names are long (the suffixes kept); the remedy and the names are kept. *(medium · UX)*

- [x] **R4-5: a bare `relavium permissions` whose permissions could not be read on the way back from a view exited `0` without a word.** *Closed 2026-11-23:* the way back leaves through `leaveTabHost` with the reason, as a fault with a note does, so the Home stays with the sentence. Pinned by `apps/cli/src/render/tui/home-tab-host.test.ts`, "a permissions file that cannot be read on the way back from a view says so on the Home". *(nit · security)*

- [x] **R4-6: the History and node hints said "Read-only" while `p` writes a pin.** *Closed 2026-11-23:* the run detail's hint says "No run is changed here; p only marks one.", where `p` works. The node page has no `p`, so its footer says "No run is changed here." (`NODE_CHANGES_NO_RUN` in `tab-host-node.ts`). The first version of this fix put "p only marks it" on the node page too; the round-5 review caught it, and the commit message that claims it is `d602cc2b`. *(low · UX)*

- [x] **R4-7: the reference left out `Backspace` on Permissions and named the wrong path for the remedy.** *Closed 2026-11-23:* `docs/reference/cli/home.md` lists `Backspace` among the keys a legend leaves out on Permissions and says the launch sentences name file names; `docs/runbooks/windows-interrupt-evidence.md` names row 27 among the rows that `Ctrl+C` may differ on. *(low · docs)*

### MVP-8 step 5 review (2026-11-23) — what the reviews closed, and what is left open — December sweep

- [x] **HOMECTL-1 (high): Enter was dead on every screen opened from a focused strip run.** *Closed 2026-11-23, `079298b6`:* the swallow gate applies on the landing only; pinned by a RootApp-level test (`home-screen-enter-app.test.tsx`).

- [x] **LAUNCH-3: an export write fault (EACCES, EROFS, ENOSPC …) ended the Home.** *Closed, `079298b6`:* the card returns a fixed sentence; any other fault is still rethrown (ADR-0139).

- [x] **LAUNCH-1: `/run` opened another run's view.** *Closed, `7f33a639`:* one rule (`launchStartedRun`) for `/run` and `r`.

- [x] **HOMECTL-2: a line that starts with `/` never reaches the model.** *Closed, `7f33a639`:* the landing answers every such line and never starts a chat; the earlier "text after a word is a first message" rule was wrong and is withdrawn by a correction note in ADR-0140.

- [x] **TABHOSTA-1: a tab forgot its state when another tab took the front.** *Closed, `7f33a639`:* History's scope, filter and focus and Active's focus are carried (History's page is read again from the first page, as documented).

- [x] **LAUNCH-4: the `/run` picker could not be used with more than about twenty workflows.** *Closed, `b47b5d51`:* the native select pages its options with `▲`/`▼` markers and PgUp/PgDn.

- [x] **SEC-1 and V3-B: a hostile YAML file froze the process (41 s), and a catalog scan had no byte bound.** *Closed, `d0f69bef`:* a linear duplicate-key check (341,547-document differential, 0 differences) and a 16 MiB scan budget.

- [x] **TUICARDS-1 and SEC-5: a gate message could spell an answer chord past the card's guard.** *Closed, `4861b03c`.*

- [x] **Test gaps (fsScopeTier default, the resumed leg's takeover, the strip's executing-run filter, the Active poll's age bound, the Active read's read-only rule).** *Closed, `d4b1f4ea`.*

- [x] **The security sittings' lows:** the hardened re-read and the changed-definition refusal at `c` (5a); the pricing card's invisible-character ids and the commit-time cross-provider check (7, `3351966e`); the FIFO-swap read and the commit-time id check of `/import` (6, `70ace782`).

- [x] **Document drift (DOCS-1 to DOCS-5).** *Closed, `35c9d88e`:* the status lines, the runbook's row 16, and as-built notes in ADR-0139 and ADR-0140 (the six points of ADR-0139 still await the maintainer's ruling).

- [x] **HOSTLIFE-1: a run parked on media jobs alone had no way back from the Home.** *Closed 2026-11-24, `aba9e7c9` and `b4213a9a`:* the maintainer chose to wire it. A media request of `resumeRun` and `RunHost.resume` continues it behind a Yes/No question (default No); a gate or budget decision cannot be skipped; a live lease refuses before any secret or MCP work. A security sitting passed it. The shell is unchanged.

- [x] **HOSTLIFE-3: an unclassified fault in a leg ends the Home.** *Closed by ruling, `f97ba095`:* deliberate and pinned (ADR-0139 §6); the as-built points of ADR-0139 are ruled in the same note.

- [x] **LAUNCH-2, and the palette's name ranking.** *Closed, `ad7b8e35`.*

- [x] **LAUNCH-5 and SEC-2: the confirmation was not bound to the file's bytes; `PreparedRun.start()` had no single-use guard.** *Closed, `27519b99` and `acb61f22`:* a digest of the confirmed text is checked before anything is parsed; a second `start()` throws. A security sitting passed it; what the digest does not bind is named in the code and in `home.md`.

- [x] **Homoglyph forms of an answer chord, TUICARDS-4's sentence, TUICARDS-6.** *Closed, `3797d19c`.*

- [x] **A symlinked kind directory sent an import's (and a create's) write outside the project; `readAgentFile` read outside `agents/`; `relavium import`'s missing read floor; ADR-0035's note; the 16 MiB scan budget in the reference.** *Closed, `d0682f19`.*

- [x] **RUNCORE-3 (a config path in a transcript), HISTORY-1 (`logs --follow` after a sleep), MISC-2 (`search_files` skips).** *Closed, `8ac8413b`.*

- [x] **`listPins` limit, the second copy of the price flag names, grid tables in CJK/combining/ZWJ/RTL, RUNDETAIL-1's qualifier.** *Closed, `8d5c95f3`.*

- [x] **The strip's lows:** the failed-read backoff, a failed parked-rows read, the `other project` marker, the Enter after a vanished focus, `Resume cancelled.`, and the driveHome wiring test. *Closed, `9c3eb31b`.*

- [x] **The `/agent` sheet's tool marks and `File` row.** *Closed, `d12966d6`* (the row after a `/clear` is the entry below).

- [x] **The typed-word rule and the six as-built points of ADR-0139.** *Ruled by the maintainer, `05092e3f` and `f97ba095`.*

### MVP-8 step 5 follow-up fixes — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-8-step-5-review-2026-11-23--what-the-reviews-closed-and-what-is-left-open)

- [x] **A destination that is itself a symlinked FILE leading outside the project still writes through the link under `--force`** (the kind directory is confined; the file is not). *Trigger:* the next change to `writeAuthoredFile`. *(low · apps/cli/src/authoring/authoring.ts)*
  **Closed 2026-11-24 (PR #102 review: P0-1, H2, P05-5, T05-1; `75c87a44`, `2de9eefe`), and it was a medium, not a low:** a forced write of `import`, `create`, `export` and the Home's two commits looks at the final component without following it; a link, a FIFO, a socket or a device is refused (exit 2) with a fixed sentence and nothing is written, and a plain file is replaced through a fresh temporary and a rename, which never follows a link, keeping its mode and group. The write goes through the directory it was confined to and refuses if that directory stops resolving to itself; that look narrows a swap of the directory's name and does not close it, so a forced write also checks after the rename that the name holds the file that was written and reports a write that may have gone to another directory (`34151720`; the in-chat project export is pinned the same way). Pinned by `write-authored-file.test.ts`, `authored-paths.test.ts`, `write-pinned-directory.test.ts` and `forced-write.test.ts`. What a swap in the last instant can still do is in the [PR #102 section](deferred-tasks-parked.md#pr-102-review-2026-11-24--findings-answered-refuted-and-deferred).

- [x] **The pricing confirmation sentence can differ from the card:** for `1e-9` the card shows the stored `$0/Mtok` and the sentence after the write says `$1e-9/Mtok`; `Number()` also accepts `0x10`, `0b11` and `0o7`. The shell's behaviour, characterised over 76 cases; changing the sentence changes the shell's output. *Trigger:* the maintainer asks for stricter price input. *(low · apps/cli/src/commands/models-pricing.ts)*
  **Closed 2026-11-24 (PR #102 review: U06-1, H4, P1-12; `ff3e47fb`), and it was worse than a wording: `Math.round(usd * 1e8)` stored a positive price below one micro-cent as `0`, which the cost path believes as "free".** A price is now read digit by digit into whole micro-cents with no floating-point multiplication; a positive price below `$0.00000001` per million tokens, or with more than eight decimal places, is refused with a fixed sentence naming the smallest price, hex, binary, octal and separated numbers are refused, `0` in any spelling stays a believed "free", and every human line prints the stored value. The characterisation file is 75 cases (the "76" was 75 plus its one meta test; it is 77 tests now) and its expected values were not edited: `ff3e47fb` changed the test only to remove the `CHARACTERIZE_DUMP` path that could skip every comparison and rewrite the oracle. Pinned by `pricing-fields.test.ts`, `models-pricing.test.ts` and `pricing-port.test.ts`.

- [x] **Closed 2026-11-24 (the gate and the build that were listed here as owed).** The whole local gate (`pnpm gate --keep-going`, run from an isolated git worktree because the mutation controls need an unmoving tree) passed on a still tree at the code head `ae0326d9`: lint, build and format, the five smokes, `test-acceptance-tools`, the workspace tests under the CI environment, the wire, usage and filesystem mutation lanes, the three secrets-mutation shards and the enforced coverage run; it caught the count pins this branch had moved (the usage cohort, the secrets and provenance counts, the retained source-manifest bound, the workspace job timeout), fixed in `02930b38`. `lint:test-isolation` ran inside it. The installed-CLI smoke (`smoke:cli-package`) is CI-owned (it needs every platform's native component) and passed in CI on `f9cf2627`. The final CI run (`45322172313`, all 29 jobs) is the authority for the two commits after the gate (`04645e2e`, tests; `f9cf2627`, documents).

### PR #102 decisions and catalog limits — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#decisions-the-maintainer-owes)

- [x] **Superseded on review.** Workflow writes no longer have a persistent command grant to invalidate. See the [decision scope](#decision-scope).

  *Original finding.* **ADR-0138's write marks are recorded only on the chat's approval hook** (U01-1). A workflow's file writes, now started from the Home, are not marked, so an `auto` chat can run an edited `npm test` from a grant that a workflow's write should have outdated, without a card. *Trigger:* the maintainer decides whether a hosted workflow's writes enter [ADR-0138](../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md). *(medium · apps/cli/src/permissions/write-marks.ts and the chat's approval hook; the run host; **MAINTAINER DECISION**)*

- [x] **The catalog scan has no deterministic bound on its total decode cost.** *Closed 2026-11-24 (PR #102 review: P1-15; `33266015`).* The first fix, `e0f848f4`, bounded one decode by a key budget that did not bound the cost: the third security sitting measured eight hostile 2 MiB files at 51 s and 2.75 GB for a shape it does not cover. A **token budget** replaced it: one decode refuses a source over 120,000 structural tokens (`MAX_YAML_TOKENS`, `the document is too large to read safely`, no line and column), and one scan charges the same count per file, in name order, before the parse, against 200,000 (`MAX_CATALOG_SCAN_TOKENS`, `apps/cli/src/workflows/catalog.ts`). A file over the per-file cap is listed `valid: false` with the fixed reason `too large to read safely`, charged nothing and never parsed; the first file that would pass the scan's total is skipped with `skipped: the catalog is too large to read safely; move some files out of .relavium/<kind>/`, and so is every later file, unread. Eight hostile 2 MiB files: 26.8 s and 2.7 GB before, 10 ms and 115 MB after; one decode at the bound is 0.2 to 0.5 s and 150 to 240 MB, a scan at its bound one to two seconds at the most; the repo's own files are 66 to 223 tokens, and a 2 MiB prose prompt passes. Pinned by `yaml-decode.test.ts` and `catalog.test.ts`. The alternatives (a lower byte budget, discovery off the UI thread) were not built and are not needed for the bound; the scan still runs on the UI thread, now for at most a second or two. **If a legitimate file ever exceeds the cap, raising `MAX_YAML_TOKENS` (and `MAX_CATALOG_SCAN_TOKENS` with it) is a one-constant change**, and the cost scales linearly with it. *(was medium · packages/core/src/yaml-decode.ts; apps/cli/src/workflows/catalog.ts; P1-15)*

### Wave 3 Step 9a.1 — recorded low findings (2026-10-24) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#wave-3-step-9a1--recorded-low-findings-2026-10-24)

- [x] **The map-source length bound is pinned on its admitted side only.** *Nit; closed in Step 9a.2a (2026-10-24), whose finalizer tests add the 1025-character source.* *(round 13, TCA-9A1-R13-2)*
  `finalize.test.mjs` admits a 1024-character source and refuses a 1031-character one, so loosening
  `source.length > 1024` to any bound up to 1030 passes. The source must still resolve to an existing original
  file, so nothing is exposed. **Re-check:** add a 1025-character source (`../src/${'a/'.repeat(507)}x.ts`)
  expecting `MAP_SOURCE_PATH`. *(nit · tools/cli-package/finalize.test.mjs)*

- [x] **Documentation corrected in the acceptance commit.** *(round 13)* The contract's store-discovery list
  now names `NPM_CONFIG_STORE_DIR`, which the code forwards (low; PLAN-9A1-R13-1 = INT-9A1-R13-1, also
  PFC-R13-N1 and TCA-9A1-R13-3); the deadline's group kill is described as happening when the grace ends or as
  soon as the stage exits (PLAN-9A1-R13-N1); the guard's wording says it sets its exit code to 1 before its rule
  runs (CRIT-9A1-R13-N1, wording half); and this file's freshness line is current (PLAN-9A1-R13-N2 =
  INT-9A1-R13-N1). **Re-check:** the contract's list equals `STORE_DISCOVERY_VARIABLES` in
  `tools/cli-package/candidate.mjs`. *(docs/reference/cli/packaging.md, tools/cli-package/README.md,
  .github/workflows/release.yml)*

### PR #96 review — recorded findings and Sonar dispositions (2026-11-04) — December sweep

See the [A4 resolution](#url-credentials) for the later change.

[Remaining findings from this review](deferred-tasks-parked.md#pr-96-review--recorded-findings-and-sonar-dispositions-2026-11-04)

- [x] **DECLINED — `S9382` (seven sequential awaits) and `S7758` (five `charCodeAt`).** The awaits are ordered process
  steps by design (`map-controls-core.mjs`, `pipeline.mjs`, `symbolicate.mjs`), and `source-map.mjs` is a code-unit
  VLQ parser that advances one code unit at a time, which `codePointAt` would misstate.

- [x] **DECLINED — declaring `RELAVIUM_CLI_CANDIDATE_STAGING` in `turbo.json`.** The candidate build never runs through
  Turbo (`pnpm exec tsc` and `pnpm pack`), and Turbo 2's strict environment mode withholds an undeclared variable, so
  a Turbo build is always map-free; declaring it would let one become a candidate build.

- [x] **DECLINED 2026-11-05 — moot: the `,`/`/` reading was removed (see [A4](#url-credentials)).** **A raw `?` or `#` after a URL password's `,` or `/` keeps the password public** (`https://user:pa,ss?1@host`);
  the LLM backstop masks the comma spelling. Admitting them needs a public-query test on the tail like
  `isPublicQueryContact`. Documented in built-in-tools.md. *(low · packages/core/src/tools/bounding.ts · round-1 F5,
  DOC-2)*

- [x] **DECLINED 2026-11-05 — moot: the `,`/`/` reading was removed (see [A4](#url-credentials)).** **The `,`/`/` reading stops at the first `@`; the main userinfo path masks to the last.**
  `https://user:pa/ss@word9@host.example/x` keeps `word9` visible. Extend the mask to the last `@` before the next
  `/`, `?`, `#`, whitespace or quote. *(low · packages/core/src/tools/bounding.ts · round-1 SEC-6)*

- [x] **DECLINED 2026-11-05 — moot: the `,`/`/` reading was removed (see [A4](#url-credentials)).** **The `,`/`/` tail scan runs once per scheme occurrence.** On dense `scheme://x:y,` input at the 1 MiB CLI
  output cap the projection costs about six times more than before (linear: each scan stops at 512 characters, so no
  ReDoS). Track the next `@` monotonically across matches and pin the cost with an admitted-size case. *(low ·
  packages/core/src/tools/bounding.ts · round-1 F7)*

- [x] **DECLINED 2026-11-04 (maintainer) — enabling `enforce_admins` on `main`.** The branch protection does not bind
  administrators, and the sole maintainer is one; the maintainer keeps the green-CI rule by practice, as
  code-review.md and current.md state. *(low · repository settings · round-1 DOC-9)*

**D64 round 2 (2026-11-04, at `6155c6dd`).** A new cumulative round of the same shape confirmed one medium finding, a
boolean flag whose last word names a credential consuming the credential flag after it (`--pass-credentials --password
<pw>`), and it was fixed with the round's lows but these two recorded limits:

- [x] **DECLINED 2026-11-05 — moot: the `,`/`/` reading was removed (see [A4](#url-credentials)).** **A URL password that begins with its `,` or `/` stays public** (`postgres://app:/Xk9@db`,
  `https://user:,pw@host`): the port test reads the empty text after the colon as a port. Treating only a non-empty
  digit run as a port needs the scheme check to cover the authority's trailing colon
  (`https://xhttps://user:pw@h.example/`). Documented in built-in-tools.md. *(low ·
  packages/core/src/tools/bounding.ts · round-2 RED-2)*

- [x] **DECLINED 2026-11-05 — moot: the `,`/`/` reading was removed (see [A4](#url-credentials)).** **A non-numeric port with an `@` in its path reads as a password** (`http://localhost:$PORT/users/@me` →
  `http://[redacted]@me`), masking benign text and merging the journal identities of calls that differ there. Fix
  idea: leave a placeholder-shaped port (`$NAME`, `${…}`, `<…>`) after a host-shaped name public. Documented in
  built-in-tools.md. *(low · packages/core/src/tools/bounding.ts · round-2 RED-3)*

**D64 round 3 (2026-11-04).**

- [x] **DECLINED 2026-11-05 — moot: the `,`/`/` reading was removed (see [A4](#url-credentials)).** **A URL password with an `@` before its `,` or `/` keeps its tail after that `@`**
  (`https://user:p@ss/word@vault/x` → `https://[redacted]@ss/word@vault/x`): the authority scan finds the `@` first,
  so the `,`/`/` reading never runs. Pre-existing; documented in built-in-tools.md. Fix idea: when the userinfo before
  the first `@` holds a password and the next delimiter is `,` or `/`, read on through the next `@` with the port
  guard. *(low · packages/core/src/tools/bounding.ts · round-3 SEC-R3-3)*

- [x] **DONE 2026-11-18 (stale-entry sweep) —** `docs/roadmap/deferred-tasks.md:374` says the PR95 independent review's medium and 'three of its four' lows were
  corrected in a3e164b5. LOW-2's change was reverted in ebbec1c0, and the same paragraph lists LOW-1 and LOW-2 as
  approved deferrals, so the net is two of four (LOW-3, LOW-4). Reword it. *(low · docs/roadmap/deferred-tasks.md:374
  · first-pass R12b-08)*

- [x] **DONE 2026-11-18 (stale-entry sweep) —** The 'CLI render-layer (ink component) test harness' entry in `docs/roadmap/deferred-tasks.md` is still '[ ]
  Scheduled → 2.6.F', although 2.6.F is done and apps/cli now uses ink-testing-library; close it or re-point it. The
  '[ ]' tooling-nits entry at :437 records its accepted tooling half inline but stays open for 19b's headings; split
  it into a closed and an open half. *(low · docs/roadmap/deferred-tasks.md:2552 · first-pass R12b-12)*

- [x] **DONE 2026-11-04 (D64 round 3 follow-up).** Four in-page links in the record 964994c7 moved into the phase 2.5.5
  register pointed at `current.md`'s live sections instead of their moved copies: 'Execution order — Phase 2.5.5 +
  Phase 2.6 … below', two 'Active now' links and the 'Wave 3 queue' link. They now point in-page
  (`#execution-order--phase-255--phase-26-temporary`, `#what-is-active-now`, `#wave-3--clear-the-ground`). *(low ·
  docs/roadmap/phases/phase-2.5.5-hardening-and-remediation.md · first-pass R11-06, round-3 DOC-R3-4)*

### MVP-1 1b — recorded low findings (2026-11-05) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-1-1b--recorded-low-findings-2026-11-05)

- [x] **Resolved on review.** With a global directory present, a disposable projectless
  export wrote under the working directory’s `.relavium` as selected by
  [project discovery](../../apps/cli/src/config/project-directory.ts#L36).
  A [linked root](#export-destination) is a separate case.

  *Original finding.* **Under the home directory, `/export` with no project writes into the global `~/.relavium/workflows/`.**
  *Low.* *(round 1, export-6)* Project discovery walks up to the first `.relavium/`, and under `$HOME` that is the
  global data directory, so the scaffold and its transcript land there and appear as a project workflow from every
  other non-project directory under home. The reference now states this. **Re-check:** exclude the global
  configuration directory from project discovery for `/export` (writing `<cwd>/.relavium/workflows/` instead), or
  ask before writing there. *(low · apps/cli/src/chat/export.ts, apps/cli/src/config/paths.ts)*

- [x] **On a resumed run the outputs note names `<runId>`.** *Low; cosmetic.* *(round 2, outputs-5)* **Fixed
  2026-11-06** (the MVP-1 1a milestone review, runid-2): the run view takes the run id from a resumed stream's first
  event, so the footer, the summary's id line and this note all name it. The original entry follows. The TUI final
  summary passes `state.runId`, which only `run:started` sets, so after `relavium gate` or `budget resume` a shortened
  or masked block says `relavium logs <runId> --json`; the plain renderer names the id. **Re-check:** fold the
  terminal's `runId` into the view state (or carry it on the summary) and pass that. *(low ·
  apps/cli/src/render/tui/final-summary.ts, apps/cli/src/render/tui/run-view-model.ts)*

- [x] **`relavium list` prints a workflow's name without stripping terminal controls, and `/export` now feeds it
  session titles.** *Low for 1b.* *(round 5, export-1)* **Fixed 2026-11-06** (maintainer: fix it before the
  MVP-1 milestone review): `list` passes every catalog field it prints (slug, name, tag; the parse reason already
  did) through `sanitizeUntrustedInline`, pinned by a test whose name, tag, file-name slug and agent name carry
  `ESC ] … BEL`, `ESC [2J` and U+202E. The original entry follows. The scaffold's `name` is the raw session title (only its
  whitespace is collapsed, so ESC and BEL survive), and since MVP-A3 `/export` writes into `.relavium/workflows/`,
  which `list` scans and prints raw; a piped first message holding an OSC or CSI sequence then reaches the terminal
  on `relavium list`. The sink predates 1b: any committed workflow name, a tag and an invalid file's stem print raw
  the same way, and a cloned repository reaches it more easily. **Re-check:** pass `entry.name`, each tag and an
  invalid entry's slug through `sanitizeUntrustedInline`, as `list.ts` already does for `entry.error`, and pin it
  with an `ESC ] … BEL` name. *(low · apps/cli/src/commands/list.ts)*

### MVP-1 1a milestone review — recorded low findings (2026-11-06) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#mvp-1-1a-milestone-review--recorded-low-findings-2026-11-06)

- [x] **Run and step status strings print raw.** *Low.* *(history-12, security-1)* `status` and `list --runs`
  sanitize every history identifier but not the status column; only the SQLite CHECK keeps it clean, and a file
  written with `ignore_check_constraints` gets past it. **Fixed in the PR #97 review correction (2026-11-06):** the
  run and step status in `status`, the `--runs` row and the catalog line's `[last: …]` in `list`, and the run id and
  status in `logs`'s header now get the one-line floor, each pinned by a forged-status or forged-id test. *(low ·
  apps/cli/src/commands/status.ts, apps/cli/src/commands/list.ts, apps/cli/src/commands/logs.ts)*

### PR #97 review — fixed findings and recorded lows (2026-11-06) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#pr-97-review--fixed-findings-and-recorded-lows-2026-11-06)

- [x] **Resolved on review.** The [forced export test](../../apps/cli/src/chat/export-force.test.ts#L172)
  verifies refusal of a final-file link. The [directory case](#export-destination) closed separately.

  *Original finding.* **`chat-export --force` writes through a link at `--out`.** *Low; pre-existing.* *(C2)* **Re-check:** under
  `--force`, write a temp and rename it over the target. *(low · apps/cli/src/process/owned-storage.ts)*

- [x] **Resolved on review.** [ADR-0118](../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §3 and the [registry](../../packages/core/src/tools/registry.ts#L1169)
  now compare exact arguments [individually](../../packages/core/src/tools/registry.test.ts#L393).
  Explicit glob rules retain their text semantics.

  *Original finding.* **The `run_command` allowlist compares the space-joined argv.** *Low; pre-existing.* *(D11)* `["cat a b"]`
  admits `["cat", "a b"]` and `["cat a", "b"]`. ADR-0118's remembered grants match element-wise; this must be fixed
  before that ships. **Re-check:** compare tokenized entries element by element. *(low ·
  packages/core/src/tools/registry.ts, packages/core/src/tools/builtins.ts)*

- [x] **The "required checks cannot be skipped" test pins 7 of the `ci` job's 29 steps.** *Low; closed (2026-11-18).* *(F7)* A
  `continue-on-error` on Format check passes it; `f213d2a8`'s subject overstates it. **Re-check:** assert no
  `continue-on-error` on any `ci` step, with the two known `if`/`shell` exceptions. **Closed:** the `ci` job is now a thin
  aggregate and its checks run in `ci-work`; `checkWorkspaceSteps` asserts that every `ci-work` step has no `continue-on-error` and no
  `working-directory`, an `if` only on the diagnostics upload and a `shell` only on the replay fetch, and the case "a check tolerating
  failure" (`continue-on-error` on `format:check`) must be refused. `node --test tools/ci/workspace-scheduling.test.mjs` passes (36 tests). *(low ·
  tools/ci/workspace-scheduling.test.mjs)*

- [x] **The notice says "your answer" when no card was drawn.** *Low; cosmetic.* *(gates-3)* A deadline that fires
  while the view unmounts for the card prints it anyway; so does an idle card a deadline closes (round 2's gates-3).
  **Fixed 2026-11-06 (D64 round 2):** the notice now says no answer from this terminal was recorded, which holds in
  every case. *(low · apps/cli/src/commands/drive.ts)*

- [x] **ADR-0120's approval escape completeness — closed in MVP-3 on development (2026-11-12).**
  *Maintainer ruling 2026-11-07.* Rounds 2 to 5 each found a further way an approval preview could hide content
  (zero-width and tag runs, U+2028 and U+2029, line-end whitespace and endings, code inside a mask), each rated medium
  against the draft's claim that a preview never hides what it approves. The draft now states its rules as a starting
  set and claims only them; the mandatory security review confirms or extends them before the card is built, and the
  correction's later rounds do not treat a further gap as a finding against the draft. **Trigger:** MVP-3's approval
  card. *(docs/decisions/0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md)*
  **Closure:** the pre-build design sitting and independent implementation/security
  reviews verify the escaped, masked, inspectable approval projection. The
  [MVP-3 checkpoint](phases/phase-2.6-conversational-authoring.md#mvp-3-development-implementation-checkpoint-2026-11-12)
  owns actual execution evidence and remaining PR CI/maintainer review.

- [x] **Answering a stale gate card after another process decided the gate fails a healthy run.** *Medium;
  pre-existing (on `main` before the correction); must be fixed before v0.2.0 (maintainer ruling 2026-11-07).*
  *(security-2)* When terminal B decides gate g with `relavium gate` and releases its lease, terminal A's open card for
  g still takes an answer. A's resume reclaims the lease under a fresh fence, its guarded append is refused on its
  stale head, and since only a fence refusal counts as losing ownership, A writes `run:failed{internal}` at a sequence
  B already used. SQLite refuses it, the outbox holds it for good (A exits `5`, and `relavium status` says the run
  FINISHED while it is paused at its next gate), and the held entry keeps every later reconcile from repairing that
  run if it crashes. The in-memory store, with no `(runId, seq)` uniqueness, lands the bogus terminal instead. Ctrl-C
  at the stale card writes a held `run:cancelled` the same way. **Re-check:** treat a guarded-append refusal after a
  reclaim as ownership loss (no terminal, no outbox entry, the re-acquired row released, exit `6`), or have
  `#reclaim()` give the claim back when the store's last sequence moved; add a two-engine SQLite test, and make
  `InMemoryRunStore` refuse a duplicate `(runId, seq)`. A lease-path change: its own D64 security-tier increment.
  *(medium · packages/core/src/engine/engine.ts, packages/core/src/engine/execution-host.ts; ADR-0079 §4)*
  **Implemented 2026-11-22 on `development` and committed in `0494fad5`; closed 2026-11-24 by the record that its closing condition
  was met: MVP-8 step 2 ran three review rounds on it, and round two included the opus security sitting on the lease fence and the
  secret, consent and resume paths (verdict PASS, D64; the [step 2 record](phases/phase-2.6-conversational-authoring.md#mvp-8-step-2-implementation-record-2026-11-22)).** Classified at the write, not read in `#reclaim()`: a claim `#reclaim()` re-takes stays unproven until a
  write under it is acknowledged. Until then a terminal is guarded against the last sequence this process asked for at its park, and
  an `AppendConflictError` whose durable head differs from that head is ownership loss: no terminal, no outbox entry,
  the re-taken row released by its exact fence, and `uncertain` with no terminal (exit `6`). The answer and the Ctrl-C
  case are both covered. `InMemoryRunStore` now refuses a duplicate `(runId, seq)` with an untyped error, as SQLite's
  index does, checked after the guard, the fence and the terminal refusal. Tests:
  `packages/core/src/engine/stale-gate-card.e2e.test.ts` (two engines on one reference store),
  `packages/core/src/engine/execution-host.test.ts`, and the native SQLite proof
  `apps/cli/src/engine/stale-gate-card.native.test.ts` (commit `81449aab`: engines built on the CLI's own host, each on
  its own `better-sqlite3` connection to one `history.db` file in one OS process, with a negative control that emulates
  the pre-fix classification). Round 1's corrections (2026-11-22) added a store fault on the first write after the
  re-take while another process has moved the log, which must still end fenced, and a pin on the in-memory store's
  check order; ADR-0079 and ADR-0078 §2 carry dated notes.

### Native file identity on Windows — approved increment (2026-10-24) — December sweep

Found by Step 9a.2a's push CI (the advisory Windows job of run 40105286543). The maintainer approved a separate
increment, after 9a.2b and before 9b (register row NI), rather than a deferral; this entry tracks it until then.
NI is independently accepted on `development` at `fc5af701` (2026-10-25,
[acceptance](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-ni-acceptance--2026-10-25)); the item stays
open until the Windows clause below closes it after three consecutive green advisory Windows runs on pushed heads.
**Closed 2026-10-26:** the third consecutive green advisory Windows run (push CI run 40276471445 at `5a328bca`, probe
`0 of 200`) closed the Windows clause ([NI acceptance](phases/phase-2.5.5-hardening-and-remediation.md#wave-3-ni-acceptance--2026-10-25)); the scoped limits below stay open.

[Remaining findings from this review](deferred-tasks-parked.md#native-file-identity-on-windows--approved-increment-2026-10-24)

- [x] **Identity checks compare `ino` as a JavaScript number, which Windows file IDs overflow.** *High; security,
  Windows.* `statSync`, `lstatSync`, `fstatSync` and `FileHandle.stat` without `{ bigint: true }` return `ino` as a
  number, but on Windows `ino` is the volume's 64-bit file ID; above 2^53 neighbouring IDs round to the same value,
  so a replaced file or directory can compare as the original. `apps/cli/src/engine/tool-host/fs-policy.test.ts`,
  "revokes a selected subdirectory replacement even when its enclosing grant is unchanged", read the replacement on
  the Windows runner (its first failure in sixty runs). Sites: `apps/cli/src/engine/tool-host/fs-policy.ts`
  (`pinDirectory`/`validatePin`), `apps/cli/src/workflows/catalog.ts` (the open check), and
  `packages/db/src/media-store-paths.ts` (directory pins and `assertOwnedFile`), `media-store-read.ts` (the
  read's before/after check) and `media-store-temporaries.ts` (`same` and the `Number(...)` comparison in
  `nativeFile`). **Re-check:** every identity is read with `{ bigint: true }` and compared as `bigint` (or its exact
  string), with a replacement test per site that fails when the comparison goes back to a number; the Windows job
  passes the fs-policy test repeatedly. *(high · the five files above)*

### Phase 2.6.5 deferrals — `CR-93` and `CR-95` (long half), recorded 2026-09-06; `CR-70`, `CR-94` (remainder) and the in-turn overflow continuation, recorded 2026-09-14; the errored-or-aborted turn residual, the pre-upgrade free-page bytes and the estimator's calibration, recorded 2026-09-18 — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#phase-265-deferrals--cr-93-and-cr-95-long-half-recorded-2026-09-06-cr-70-cr-94-remainder-and-the-in-turn-overflow-continuation-recorded-2026-09-14-the-errored-or-aborted-turn-residual-the-pre-upgrade-free-page-bytes-and-the-estimators-calibration-recorded-2026-09-18)

- [x] **An errored or aborted turn persists nothing, including one whose tools already ran.** *Medium; closed 2026-11-18 (MVP-3c).* **NARROWED
      2026-11-16 by [ADR-0119](../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md) (MVP-3c, implemented;
      accepted and on `main` through PR #99, 2026-11-18): a turn the provider accepted that ends by the abort or a classified error is now persisted as the
      user's message, its structural pairs and one interruption row; what still persists nothing is listed in that ADR's
      implementation note and the session spec's *Not retained* list — read the paragraph below as the pre-ADR-0119
      record.** Recorded
      2026-09-18, because [ADR-0095](../decisions/0095-what-an-agent-session-remembers-across-turns.md)'s Negative
      section calls it "recorded as a residual" and no record existed. The engine rolls the user message back and
      the persister writes no row, so a turn that dispatched a tool and then failed leaves no transcript trace at
      all — only its effect row, which ADR-0098 discloses on the next resume.
      - **The claim it narrows.** [agent-session-spec.md](../reference/contracts/agent-session-spec.md)'s durable
        transcript is "completed exchanges only"; under `W7` it carries the STRUCTURE of every completed turn, and
        still nothing of a turn that failed or was aborted.
      - **Trigger.** The first surface that needs to show, or resume from, what a failed turn did — a coding
        assistant replaying a half-finished edit, or an audit view over a session's tool use.
      *(medium · apps/cli/src/chat/persister.ts, packages/core/src/engine/agent-session.ts; `CR-71`, ADR-0095)*
      **Pulled into the CLI MVP 2026-11-04 (D67) as "the CR-71 residual"** — CR-71 itself closed in `W7`: a failed, denied or aborted turn stays in context as a
      content-free interruption marker (ADR-0095 §1), behind an ADR-0095 amendment. **Moved 2026-11-16 out of MVP-4 into MVP-3c;** ADR-0119 Accepted, ADR-0095 amended.
      **Closed 2026-11-18:** MVP-3c is complete and merged to `main` with [PR #99](https://github.com/HodeTech/Relavium/pull/99); the
      [MVP-3 merge checkpoint](phases/phase-2.6-conversational-authoring.md#mvp-3-merge-checkpoint-2026-11-18) records its review, security and maintainer gates as closed.
      The cases ADR-0119 deliberately leaves unretained are the next entry.

### Phase 2.6.5 `W3` residuals (PR #86, merged 2026-08-30) — December sweep

[Remaining findings from this review](deferred-tasks-parked.md#phase-265-w3-residuals-pr-86-merged-2026-08-30)

- [x] **An un-pulled stream DROPS the terminal event ([ADR-0036](../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md)).** *CLOSED on `main` in PR #92, 2026-10-11.*
  *Former blocker; the following defect describes the pre-W8 tree.* A `BoundedEventStream` at capacity 2 given three pushes and a `close()`
  delivers a clean EOF and never the terminal, with no `sequenceNumber` gap to signal it. **The claim it
  narrows:** ADR-0036 promises a gap-free, no-drop canonical stream, and `run-handle.ts` repeats it — neither
  held for an un-pulled stream at that checkpoint. **Trigger:** any consumer that attaches after `capacity` events,
  which on the session path is every consumer. The fix is
  [ADR-0087](../decisions/0087-consumed-streams-size-bounds-and-run-retention.md) §1 — a handle declares
  whether its stream is consumed. That ADR was Accepted on 2026-09-04 before §1 was implemented.
  **Current checkpoint — 2026-10-10:** [W8 Step 1](phases/phase-2.6.5-core-reliability-remediation.md#w8-step-1-consumption-modes--2026-10-10)
  implements the immutable mode through both standalone session handles and workflow
  start/checkpoint resume. Iterated streams retain every publication before first pull;
  subscribe-only streams retain no primary buffer and refuse iteration with a typed error.
  CLI builders select their actual consumption mode. Three NEW cumulative review rounds
  verify runtime and living-document corrections, with the final round clean in both
  dimensions. The linked register records exact heads, causal controls and scoped acceptance.
  **Merged to `main` — 2026-10-11:** PR #92 completes publication; the
  [merge checkpoint](phases/phase-2.6.5-core-reliability-remediation.md#w8-merge-checkpoint--2026-10-11)
  joins final checks and maintainer acceptance. The separate exact-capacity residual below is unchanged.
  *(packages/core/src/engine/event-stream.ts, run-handle.ts, session-handle.ts)*

- [x] **Media is measured as a handle but RETAINED as base64.** *Medium — CLOSED 2026-09-04, fixed in `W5`.*
  `state.output`, the completed state and every downstream template held the raw bytes while the durable event
  held the handle. **The claim it narrowed:**
  [ADR-0042](../decisions/0042-engine-media-storage-substrate-mediastore-deinline-retention.md)'s "the engine
  references media by handle", and CR-32's own memory bound — a 1 MiB image passed a 256 KiB node-output limit
  and was then held in full. **Closed by `CR-54`**, not by a `W3` follow-up: `#pinMediaOutput` runs at the
  dispatch boundary, `#settleCompleted` writes the pinned value into `#states`, the async media-job path
  re-enters through the same pin, and `deInlineMedia` rewrites a `base64` source into a handle exactly as it
  does a `url` — so ADR-0087 §3 is implemented. It stayed open here for two waves because it was fixed under a
  different item number, and a stale comment in `size-bounds.ts` ("`state.output` keeps the raw form") kept
  saying otherwise; a 2026-09-04 review read that comment and concluded §3 was unimplemented, which is the cost
  of a comment outliving its code. *(packages/core/src/engine/engine.ts, size-bounds.ts)*

### Earlier review dispositions

> **Intentional — not a defect (do not "fix"; recorded so Sonar's generic suggestion isn't re-litigated):**
> `bounding.ts` uses `charCodeAt` deliberately for **WTF-8 lone-surrogate** byte counting (and the
> matching test asserts surrogate pairs per UTF-16 unit) — `codePointAt` would merge pairs and break the
> pinned tests. `type ToolId = string` is a deliberate **semantic domain alias** for readability, not a
> redundant alias.

**One finding was REFUTED and is recorded so it is not re-raised**: "resume seed accepts oversized or invalid
outputs". `CheckpointState` is derived by replaying the durable log, never stored, so a checkpoint carrying
state the current bounds would refuse cannot exist in the shape the finding describes.

### Earlier register notes

<details>
<summary>Updates through PR #108</summary>

> Last updated: 2026-12-16 · [PR #108](phases/mvp-9/implementation-log.md#pr-108-merge-checkpoint-2026-12-16)
> delivered the packaged MVP-9 scope. Track [installer lifecycle scripts](deferred-tasks.md#website-installer-lifecycle-scripts)
> separately from the merge and site publication.
>
> Earlier: 2026-12-15 · [PR #106](phases/mvp-9/implementation-log.md#pr-106-merge-checkpoint-2026-12-13)
> closed MCP credential custody, local discovery and cancellation work.
> [PR #107](phases/mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15)
> delivered Web, keyed chat credential resolution and built-in network MCP.
> The [profile register](phases/mvp-7/results.md#activation-and-handover)
> keeps the remaining production gates open.

> Earlier: 2026-11-29 — PR #103 is merged (`79479a62`); the section [MVP-11 PR #103 review follow-ups](deferred-tasks-parked.md#mvp-11-pr-103-review-follow-ups-2026-11-28) gained two entries from the last commits (the `/models` popup miss whose cause was not found, and the limits left alone on purpose), and nothing in it was closed by the merge. Earlier, 2026-11-28 — a new section, [MVP-11 PR #103 review follow-ups](deferred-tasks-parked.md#mvp-11-pr-103-review-follow-ups-2026-11-28), holds the maintainer decisions and the deferrals the external review of PR #103 left open. Earlier the same day: [MVP-11 close-out follow-ups](deferred-tasks-parked.md#mvp-11-close-out-follow-ups-2026-11-28), what the close-out audit left open on purpose. Earlier: 2026-11-27 — a new section, [MVP-11 unit 9 follow-ups](deferred-tasks-parked.md#mvp-11-unit-9-follow-ups-2026-11-27), holds what unit 9's six review rounds and security sittings left open on purpose. Earlier: 2026-11-27 — a new section, [MVP-11 unit 8 follow-ups](deferred-tasks-parked.md#mvp-11-unit-8-follow-ups-2026-11-27), holds what unit 8's three review rounds left open on purpose. Earlier: 2026-11-27 — a new section, [MVP-11 unit 7 follow-ups](deferred-tasks-parked.md#mvp-11-unit-7-follow-ups-2026-11-27), holds what unit 7's two review rounds and three focused sittings left open on purpose. Earlier: 2026-11-26 — a section, [MVP-11 unit 6 follow-ups](deferred-tasks-parked.md#mvp-11-unit-6-follow-ups-2026-11-26), holds what unit 6's two review rounds left open on purpose. Earlier: 2026-11-24 — a new section, [MVP-11 follow-ups](deferred-tasks-parked.md#mvp-11-follow-ups-2026-11-24), holds the open sub-questions and the spike evidence still owed. Also 2026-11-24 — [PR #102](https://github.com/HodeTech/Relavium/pull/102) is merged (`c17e9763`): the entries that listed the full gate and the build as owed are closed with the run that met them (the Windows runbook rows stay owed), the three stray fixture directories were removed, and one entry holds the 138 intentional SonarCloud smells that need a maintainer's mark on `main`. Also 2026-11-24 — five entries that named the "common-language increment" now name [MVP-11](phases/mvp-11.md) (the legend builder move, the legend rewording, the glyph-only node rows) or say that nothing owns them yet (the gate-notice rows, the agent strip row). Also 2026-11-24 — the PR #102 review and its three security sittings are in [their section](deferred-tasks-parked.md#pr-102-review-2026-11-24--findings-answered-refuted-and-deferred); four older entries are closed in place (the append-only files' symlink window, the cross-process gate-resolve TOCTOU, a symlinked destination file under `--force`, the pricing sentence), and three carry an update. Earlier: 2026-11-23 — the MVP-8 step 5 reviews are in [their section](deferred-tasks-parked.md#mvp-8-step-5-review-2026-11-23--what-the-reviews-closed-and-what-is-left-open). Earlier: the MVP-8 step 4 review round 1 is recorded in [its section](deferred-tasks-parked.md#mvp-8-step-4-review-2026-11-23--round-1-closed-by-the-fixes-and-what-is-left-open), and rounds 2 to 4 in [theirs](deferred-tasks-parked.md#mvp-8-step-4-review-2026-11-23--rounds-2-to-4-closed-by-the-fixes-and-what-is-left-open). 2026-11-22 — the 38 smells PR #101's own lines introduced are refactored (`c27a350c`) and 149 false positives are marked on `main`; see [SonarCloud gate on PR #101](deferred-tasks-parked.md#sonarcloud-gate-on-pr-101-2026-11-21) and the [Sonar cleanup before MVP-8](phases/phase-2.6-conversational-authoring.md#sonar-cleanup-before-mvp-8-2026-11-22). 2026-11-21 — PR #101 (MVP-4) is **merged to `main`** (`0a599a36`; the [merge checkpoint](phases/phase-2.6-conversational-authoring.md#pr-101-merge-checkpoint-2026-11-21) owns the evidence); its Sonar gate fix and the 47 smells left on purpose are in [SonarCloud gate on PR #101](deferred-tasks-parked.md#sonarcloud-gate-on-pr-101-2026-11-21). Earlier the same day PR #101 was opened and its review (three reports) answered: the new section [PR #101 review (2026-11-21)](deferred-tasks-parked.md#pr-101-review-2026-11-21--findings-answered-refuted-and-deferred) holds what stays open, and the entries it closed (the ADR-0117 protected-path split, the allowlist widening in `auto`, `reduceApprovalKey`) are marked below. 2026-11-19 — PR #100 (native adapter Inc 1, CI once per commit, the narrowed coverage run) is merged to `main`; the native adapter entry, the C4 entry and the PR #99 merge CI observations carry the update. 2026-11-18 — the register is now three files, every checklist entry carries one of three markers, and a stale-entry sweep reworded or closed the entries listed in [Sweep of 2026-11-18](deferred-tasks-history.md#sweep-of-2026-11-18). PR #99 (MVP-3) is merged to `main`; the CLI MVP still comes first (maintainer, 2026-10-26) and Wave 3 Steps 9c–19 stay pending, not declined. The header text that stood here before is kept in the [closed record](deferred-tasks-history.md#earlier-file-headers-verbatim).

</details>

## Sweep of 2026-11-18

A first pass of the Gate 0 *stale-entry sweep* ([current.md](current.md)) was applied to this file: entries were checked against the code and the documents where that was practical, and the rest of the register was **not** re-verified. Every change is listed so it can be reverted entry by entry:

- **Closed:** the `MODEL_PRICING` rows entry (superseded by ADR-0071), the struck-through gate-timeout duplicate, the CLI render-layer harness entry (the harness exists), and the tooling half of the "Tooling and documentation nits" entry (accepted with Step 9a.1; the entry was split in two, the duplicate-heading half stays open for 19b).
- **Reworded:** the PR #95 review intro ("three of its four lows" → two of four, per the revert in `ebbec1c0`), the CR-70 schedule (now states the observation it waits for), and the MVP-3b D64 entry (PR #99 was merged).
- **Moved:** the Sora 2 entry (the provider shut the API down on 2026-09-24) and the CI speed-up question to *Open decisions*; the MVP-3 / PR #99 entries got a subheading of their own (they had sat directly under the 2026-10-16 Wave 3 ownership heading).
- **Markers added:** five open entries at the end of the 2.6.F section, written as bare bullets without a marker (so no count saw them), became `- [ ]`; two narrative sections that had no checkbox at all got a one-line entry marker ("Home's chat has no way to view or pick the bound agent" `- [ ]`, "The default chat agent cannot rename, move, copy or delete a file" `- [~]`); the `relavium budget resume` tracking pointer became `- [x]`.
- **Marked:** 278 `- [ ]` entries became `- [~]`, each on the evidence of its own text (an approved deferral, a named limit, a *Trigger*, or a plain condition such as "only when a real workflow needs it") or of its section intro. Five entries that an owner or a recorded ruling holds stay `- [ ]` although their section is a trigger ledger: the URL-password reading A4, the 0.1.x run settled by a newer reconcile and the stale gate card (all owed before v0.2.0), and the two entries filed "for Step 10a" and "for Step 9c". Apart from the closures above and the two documentation-hygiene entries marked done (R12b-08, R12b-12), no other marker changed; R12b-09 is half done and stays parked with the rest of its group, whose trigger (the sweep) has fired for this register only.
- **Pointers added:** bracketed *[Moved 2026-11-18 …]* notes (search for that phrase) where an open or sweep-written entry says "above" or "below" about an entry that now sits in another file; the paragraph *Position words* under *How to read the register* covers the rest.
- **Other documents:** the 27 links into the register were retargeted by file name only (one of them is in ADR-0105; its visible link text was left unchanged); in the living documents the visible text of a retargeted link now names the file it points to; two prose references in `packaging.md` and three in the phase 2.6 register were pointed at the new files; `roadmap/README.md` indexes the three files.
- **Not done:** the stable register IDs asked for by the documentation-hygiene entry (R12b-07); the stale entries that sit in other documents (`current.md`, phase registers, ADRs) — `current.md` still lists the sweep of this register *and* of the phase 2.6 bullets as pending, and only the register half has had a first pass; and a re-check of the many older entries whose staleness could not be shown quickly (for example `OPENAI_REASONING_CAPS`, the `mediaUnits` mapping, the 1.AE media-in conformance fixtures, the Home agent picker).
- **Then split:** the sections and closed entries moved to the two other files as unchanged blocks. A one-off script (not kept in the repository) checked that every non-blank line of the old file appears exactly once in the three new files, apart from the lines this sweep and split wrote. Phase 2.5.H, whose last open entry the sweep closed, moved whole.

## Sections closed in full

### Node.js runtime — dev/CI bump + supported-floor bump (the floor is now EOL)

- [x] **⚠ Supported floor (Node 20.12, EOL) → `>=22` — DONE (Phase 2.6.F Step 1, commit `367e4f5`).**
  Node 20 was EOL (2026-04-30) with no `better-sqlite3` prebuild (forcing a C++ source build). **Both halves
  shipped together** in Step 1: **(A)** `.nvmrc` 22 → 24 (Active LTS); **(B)** the supported floor 20.12 →
  `>=22` — a **breaking release** for published `relavium` (pre-1.0 → a **0.x MINOR** bump, e.g. `0.2.0`, at
  publish — *not* a SemVer-major) that restored `better-sqlite3` prebuild coverage and unlocked ink 7, and
  superseded [ADR-0021](../decisions/0021-node-sqlite-driver-better-sqlite3.md) via
  [ADR-0067](../decisions/0067-node-supported-floor-22-reaffirm-better-sqlite3.md) (`better-sqlite3`
  re-affirmed over node:sqlite). `vitest` 5 / `eslint` 10 remain deferred to their own PRs (see the 2.6.F
  deferral entries below *[Moved 2026-11-18: the open ones are in the [2.6.F section](deferred-tasks-parked.md#26f-full-screen-renderer--deferred-by-adr-0067--adr-0068-recorded-2026-07-09) of the parked register]*). Analysis: [phases/node-runtime-upgrade.md](phases/node-runtime-upgrade.md).
  *(package.json engines + .nvmrc + pnpm-workspace catalog @types/node + tech-stack.md + ci.yml floor leg)*

### MVP-2 planning — the global `~/.relavium` is found as a project folder (2026-11-08)

> **Closed on development by MVP-2 step 3 (2026-11-10, `ee49871d`):** the
> shared discovery/authoring guard and `init` now exclude global state and its
> aliases. Existing artifacts stay in place; catalog `list` and `/doctor` name the
> [move/import remedy](../reference/cli/commands.md#relavium-init). Three cumulative
> reviews and the separate filesystem sitting passed; the
> [acceptance record](phases/phase-2.6-conversational-authoring.md#step-3-acceptance-2026-11-10)
> records the actual-target corrections and verification.

> **Merged to `main` — 2026-11-11:** PR #98 (`0db4c940`); see the
> [MVP-2 merge checkpoint](phases/phase-2.6-conversational-authoring.md#mvp-2-merge-checkpoint-2026-11-11).

Found while planning `init`. `findProjectConfigDir` (`apps/cli/src/config/paths.ts`) walks up from the working
directory to the filesystem root and returns the first `.relavium/` directory it finds. The global configuration
directory is `~/.relavium/`, and it always exists after a first run. From any directory under the home folder that has
no project `.relavium/` of its own, the search therefore returns the global folder.

Verified on 2026-11-08 by calling the function with a fake home: from `<home>/projects/foo` with no project folder it
returned `<home>/.relavium`.

- `relavium create` and `import` (through `resolveProjectConfigDir`) and the chat's `/export` (through the loaded
  `projectConfigDir`) write workflow and agent YAML into `~/.relavium/workflows/` and `~/.relavium/agents/`.
- `relavium list` and `relavium run <id>` then find those files from every such directory, so authored workflows
  leak across unrelated projects.
- A `workspace.toml` or `project.toml` placed in `~/.relavium/` would load as project configuration for every
  directory under the home folder. Relavium does not create those files.

**Fix:** the search stops before the global configuration directory, which is never a project folder. Existing files
already written into `~/.relavium/workflows/` are left in place; slice 2b decides how an affected user is told.

### `chat-resume` opens on an empty viewport (2.6.C spin-off, 2026-07-12)

> **Closed on development — MVP-2 step 4, 2026-11-10 (`cecb6191`).**
> Both renderers restore safe visible history, with explicit legacy placeholders,
> archive/memory notices and initial entry budgets. The
> [acceptance record](phases/phase-2.6-conversational-authoring.md#step-4-acceptance-2026-11-10)
> owns the evidence. The description and scheduling discussion below are historical.

> **Merged to `main` — 2026-11-11:** PR #98 (`0db4c940`); see the
> [MVP-2 merge checkpoint](phases/phase-2.6-conversational-authoring.md#mvp-2-merge-checkpoint-2026-11-11).

> **Found while fixing 2.6.C's F1** (the `/models` reseat blanking the alt-screen viewport). Deliberately scoped
> OUT of that fix, and recorded here so it is tracked work rather than a discovery that gets lost.
>
> **Scheduled 2026-11-04:** the CLI MVP's MVP-2 repaints a resumed session's transcript
> ([current.md](current.md#next-work--the-cli-mvp)); close this entry when that lands.

`relavium chat-resume <sessionId>` restores the model's context from `history.db`, but opens on an **empty
viewport** — the prior conversation is never repainted. This is **not** the 2.6.F regression F1 is: it has been
true in *every* mode and *every* version, because **nothing anywhere projects `session_messages` into rendered
`TranscriptEntry`s** — that projection has simply never been written. Inline and alt-screen behave identically.

It shares F1's *root* (`SessionViewSeed.transcript`, now the seam 2.6.C adds) but not its *cause*, and fixing it
needs machinery F1 does not:

- a DB → `TranscriptEntry` projection (`session_messages` rows → the `{role, text}` / `{role:'assistant', text,
  summary}` union), including what to do with rows a `/compact` or `/trim` dropped;
- a decision on whether the **inline** renderer should repaint history on resume too — which would be a genuine
  behaviour *change*, not a regression fix (today it prints nothing, and that is consistent).

Why it was not folded into 2.6.C: F1 is a regression on the just-shipped default surface and ships as a hotfix; this
is a long-standing UX gap that would have added a DB read path and an inline behaviour change to a view-only fix.
The seam it needs (`SessionViewSeed.transcript` + `carriesSeedTranscript`) is already in place after 2.6.C Step 2,
so the remaining work is the projection and the inline decision.

**Original schedule → 2.6.G** (the `/agents > Sessions` browser owned resume-in-place).
MVP-2's closure above supersedes that schedule. The earlier "2.6.C's natural sibling or 2.6.G, whichever reaches it first" hedge is spent: 2.6.C shipped 2026-07-13 without it.

### Cross-turn tool-call memory as a default-off toggle (2.6.C spin-off, 2026-07-12)

> **Status, 2026-09-14: decided, and this entry is superseded by three records.**
>
> - **The three prerequisite defects** it names are decided in
>   [ADR-0096](../decisions/0096-a-request-is-measured-before-it-is-sent.md) and scheduled into `W7`, tracked
>   since 2026-09-18 as register item `CR-98`:
>   - no measurement of a request before it is sent;
>   - an overflow that kills the turn;
>   - a budget estimate that ignores input.
> - **Carrying itself is deferred** in
>   [ADR-0095](../decisions/0095-what-an-agent-session-remembers-across-turns.md) §2. Its deferral record is in the
>   Phase 2.6.5 deferrals above *[Moved 2026-11-18: now in [deferred-tasks-parked.md](deferred-tasks-parked.md#phase-265-deferrals--cr-93-and-cr-95-long-half-recorded-2026-09-06-cr-70-cr-94-remainder-and-the-in-turn-overflow-continuation-recorded-2026-09-14-the-errored-or-aborted-turn-residual-the-pre-upgrade-free-page-bytes-and-the-estimators-calibration-recorded-2026-09-18)]*. The default-off toggle idea survives there as a user-scoped `[preferences]` key,
>   not a `[chat]` key.
> - **Some analysis below is out of date.** It was written before `W1`–`W6`, and its line numbers no longer match.
>   It is kept as the record of the original analysis.

> Raised while investigating a "`/models` reseat forgets tool calls" report (2.6.C / PR #75). The investigation's
> findings are restated in full below — every claim carries its own `file:line`, so this entry stands alone.
> Recorded here — deliberately **not actioned** — pending a maintainer call on sequencing and risk.

The premise behind the original report is wrong: the engine drops `tool_use`/`tool_result` pairs at **every**
turn boundary, model switch or not — a deliberate design cut (ADR-0062 §6, deferred to Phase 3 by ADR-0059).
This is the same gap already tracked below as **"Faithful cross-turn transcript (tool + reasoning history)"**
in the AgentSession (1.V) follow-ups section. This entry adds one new idea surfaced during the analysis —
gating the eventual fix behind a default-off config toggle — plus the risks that come with it.

**The idea:** ship cross-turn tool-call carry behind a **default-off** `[chat]` config toggle (e.g.
`carry_tool_history`), the same opt-in-then-flip pattern ADR-0068 already established for the mouse-wheel
default. Note the toggle really only has **one** meaningful axis, not several: reasoning/`signature` can never
be carried regardless of any toggle (ADR-0030 — a structural, cryptographic replay boundary, not a
preference), and `@`-mention file content already carries correctly today (fixed in `8ba7737`). So "which
data types carry across a model switch" reduces to a single boolean, not a multi-way settings panel.

**What the toggle would gate (confirmed touchpoints — no schema migration needed):**
- `DurableContentPart` (`packages/shared/src/content.ts:626-660`) already has `tool_call`/`tool_result` arms;
  `session_messages.content_parts` (`packages/db/src/schema.ts:475`) already round-trips them. The
  `tool_calls`/`tool_call_id` columns are write-only denormalized metadata never read back
  (`packages/db/src/session-store.ts` `fromSessionMessageRow`) — not a blocker.
- The persister (`apps/cli/src/chat/persister.ts` `appendText`, lines 118-131) writes **text only**; it never
  touches `agent:tool_call`/`agent:tool_result` events.
- `reconstructSessionState` (`packages/core/src/engine/session-resume.ts:110-141`, `textOf` 43-48) flattens
  every non-text part to text on replay — would need to splice paired assistant/tool `LlmMessage`s back in
  instead.
- `agent-session.ts` builds `#messages` text-only today (declaration :363, pushes at :548/:575-576) with an
  explicit deferral comment at :567-574 — this is the actual splice point.

**Why the toggle doesn't remove the prerequisite risk.** The three 🔴 gaps the analysis found are independent,
**already-live** bugs today, not side effects of tool-carry:
1. No pre-egress context-window check — `#maybeAutoCompact` (`agent-session.ts:619`) runs after the request
   already went out; nothing checks the outbound request against the window before sending.
2. Overflow kills the turn outright — a 400 (`bad_request`, `packages/llm/src/llm-error.ts:43`) isn't in
   `RETRYABLE_KINDS` (`:15-20`), so FallbackChain never engages; there's no `context_overflow` kind to catch it.
3. The budget gate only prices output tokens — `estimateMaxNextCost` (`packages/llm/src/budget-estimator.ts:16-26`)
   ignores a growing input history entirely.

A default-off toggle narrows **who** hits these (opt-in users only), not **whether** they're real. And the
opt-in population — power users, and especially the future VS Code coding-assistant surface where remembering
a file a tool read 3 turns back is the actual point — is exactly the segment most likely to run long sessions,
and therefore most likely to hit an overflow. Shipping the toggle before the three fixes trades a vague "model
forgot" complaint for a harder "turn died mid-conversation with no recovery" complaint, for the very users who
opted in.

**Sequencing implication:** fix the three prerequisite bugs first (independent value regardless of tool-carry);
design tool-carry from the start behind the default-off toggle so it can follow immediately after, rather than
waiting for a strictly separate later window. A new ADR is required either way — one that **supersedes**
ADR-0062 §6 (ADR-0059 needs no change; it already says "deferred to Phase 3").

**Also open:** the toggle's discoverability depends on a `/settings` surface, which doesn't exist yet (no
workstream scaffolds it today). Don't advertise "change this in `/settings`" in the model-switch notice
(`apps/cli/src/chat/repl-info.ts` `modelSwitchNotice`, lines 171-177) until that surface is real — pending a
maintainer call on whether to point at a `config.toml` key in the interim, or say nothing until `/settings`
ships.

**Home:** Phase 3 (or a later Phase-2.6 workstream) — natural sibling to the AgentSession (1.V) "Faithful
cross-turn transcript" item just below; whichever lands first should absorb the other.

### Phase 2.5.H (reasoning rendering + live-turn feedback) follow-ups

> **2026-07-07 2.5.H (EA6 + live-turn feedback).** The reasoning-event emit + the TUI reasoning/latency render
> shipped. The bounded pieces below were deliberately deferred (each additive, none blocks the feature):

- [x] **CLOSED 2026-11-18 (stale-entry sweep) — CLI render-layer (ink component) test harness.** The harness this entry
  asked for exists: `apps/cli` declares `ink-testing-library` as a devDependency (`apps/cli/package.json`) and mounts components with it
  (`transcript-viewport.test.tsx`, `measured-frame-acknowledgement.test.tsx`, `home-app.test.tsx`), and the very regression test the entry
  names — the Home live timer's elapsed counter advancing as the clock moves across `store.tick()`-driven renders — is
  `home-app.test.tsx` "advances the elapsed counter as the wall clock moves across ticks". 2.6.F is done (PR #74). The original entry follows.
  The CLI has **no** component-render test (no
  `ink-testing-library` / `react-test-renderer`) by design — all logic lives in pure reducers/formatters that ARE
  unit-tested. But this leaves the React **prop-plumbing / render-cadence** layer untestable: the 2.5.H Home
  live-timer fix (threading the clock as a `now: () => number` FUNCTION so the per-frame `ChatRegion` re-reads it,
  vs a frozen number captured at the parent `RootApp`'s render) is verified only by tracing + the type-shape guard,
  not by a regression test. Adding a harness is a first-of-its-kind test-architecture decision for `apps/cli`
  (a new devDependency; possibly an ADR) — track it, then a smoke test could tick a fake clock across two
  `store.tick()`-driven renders and assert the displayed elapsed advances. **Scheduled → 2.6.F** (behind the
  full-screen renderer + harness ADR). *(low · apps/cli/src/render/tui/home-app.tsx
  + chat-ink.tsx; testing.md "every bug fix lands with a regression test")*
- [x] **Compact abort hint during token streaming — DONE (2.5-close Step 12, Batch B; PR #69).** A pure
  `streamingAbortHint(busy)` renders a compact dim `Esc to stop` line beneath the streaming CONTENT (a STATUS line
  already carries its inline hint), so the abort affordance persists for the whole turn (EA7). *(apps/cli/src/render/tui/chat-projection.ts + chat-ink.tsx)*
- [x] **Bound the EXPANDED reasoning panel by rendered LINES, not just chars — DONE (2.5-close Step 12, Batch B; PR #69).**
  `formatReasoningPanel` now tails the expanded body to the last `MAX_REASONING_PANEL_LINES` (12) RENDERED rows
  (each logical line counts as `ceil(len/columns)` wrapped rows; a single over-budget line is head-sliced), so a
  full 4000-char buffer cannot wrap into a flickering, screen-filling panel on a short terminal. The live width is
  threaded via a `columns` prop (ChatApp reads `process.stdout?.columns`; the Home passes its resize-tracked
  `size.cols`). *(apps/cli/src/render/tui/chat-projection.ts + chat-ink.tsx + home-app.tsx)*
- [x] **Allow `Ctrl+T` / `/thinking` during a pending approval — DONE (2.5-close Step 14, D-4; PR #69).**
  `reduceApprovalKey` whitelists exactly the view-only reasoning toggle (Ctrl-without-meta `t` → `toggle-reasoning`,
  a pure store repaint with zero session/approval/decision effect) through the fail-closed swallow, so a user can
  expand the thinking to inform the decision; every other key (mode cycle, edits, the most-permissive approve/reject
  chord) stays swallowed. *(apps/cli/src/render/tui/chat-input.ts)*

### The CLI e2e suite opens and MIGRATES the developer's real `~/.relavium/history.db` (2.6.C spin-off, 2026-07-13)

> **DONE 2026-07-13 (PR #76 review fold).** `regression.e2e.test.ts` now redirects `HOME`/`USERPROFILE` to a
> fresh `mkdtempSync` dir in a suite-wide `beforeEach` (restored + removed in `afterEach`), so the full-shell
> `run(argv)` case migrates a throwaway db, never the developer's real history. A guard in the same hook refuses
> to proceed if the redirect fails to take (`resolveHomeDir({}) === realHome`), so a future test cannot silently
> re-acquire the default path. The evidence and rationale below are kept for the record.

> Found while diagnosing a red CI run during 2.6.C (PR #75). Verified, not inferred — see the evidence below.

`apps/cli/src/harness/regression.e2e.test.ts` drives the real CLI shell (`run(argv('run', …, '--json'), io)`)
without pointing it at a database, so the run resolves the **default** path and opens
`~/.relavium/history.db` — the developer's actual chat history. It does not merely read it: it **runs
migrations against it**.

**Evidence.** Executing that one test file with `HOME` pointed at an empty directory creates
`$HOME/.relavium/history.db` with all 11 migrations applied. Under a real `HOME` those migrations land on
real data. (The sibling test at `:315` does this correctly — `mkdtempSync` + an explicit `dbPath` — so the
isolation exists; this path just does not use it.)

**Why this is worth fixing rather than tolerating.** It is not a hypothetical: during 2.6.C the coupling
actively **hid a bug from CI and converted it into damage to real data instead**. A migration was re-cut
while in development, which changes its journal timestamp; drizzle replays such a migration, so
`CREATE TABLE session_costs` ran a second time against the table it had itself created. On CI this is
invisible — a fresh runner has no `~/.relavium/history.db`, so nothing had been applied and nothing could
conflict. The failure surfaced only on the maintainer's machine, against a 3.3 MB database of real
sessions. A test suite that writes to real user data both damages it and blinds CI to the damage.

**Fix:** give the failing path the same isolation the sibling already has — a temp dir + an explicit db
path — and, as a floor, make the e2e harness refuse to run against the default history path at all, so a
future test cannot silently re-acquire it.

**Home:** a `chore` pass, or whichever workstream next touches the CLI harness.

### Declined findings (closed — recorded for the record, never actionable)

- **Sandbox `Math.random` fallback re-check narrowness — DECLINED, accepted residual.**
  `packages/core/src/expression/sandbox.ts:219-225` re-checks `typeof Math.random === 'function'` after the
  neutralizing `delete`, not the wider "is not undefined"; a hypothetical future QuickJS variant that left
  `Math.random` as some non-function, non-undefined value after a failed delete would slip past this
  narrower guard. **Declined:** `Object.freeze(Math)` two lines later is the real backstop regardless of
  what value `Math.random` holds, the currently-pinned QuickJS variant is fully covered by
  `sandbox.test.ts` (lines 112-116, 533-545), and the finding's own analysis concludes no action is needed
  until the QuickJS variant changes. *(polish · packages/core/src/expression/sandbox.ts:219; #84)*

- **Alt-screen `restore()`'s idempotent latch-after-success design — DECLINED, verified strength, not a
  defect.** `apps/cli/src/render/alt-screen.ts:88-109` sets its idempotence latch only AFTER the
  terminal-restore write succeeds, so a transient EIO/EPIPE on a half-dead TTY during one teardown net
  (finally / `process.on('exit')` / a signal handler) leaves the terminal recoverable by the NEXT net rather
  than being permanently marked "restored" after a failed write. **Declined:** the review confirmed this is
  the correct pattern, not a bug — recorded here as the bar (`suspend.ts`'s `suspendFullScreen` already
  matches it) the rest of the codebase should be held to, not as an item to fix.
  *(polish · apps/cli/src/render/alt-screen.ts:88; #67)*

- **Full-repo `knip` dead-export inventory — DECLINED, no further action beyond its two spin-offs.** A
  full-repo `knip` pass surfaced 3 unused-file hits (2 false positives — ESLint fixture configs consumed via
  ESLint's file-path API, not a TS import), 7 "unused dependency" hits in `apps/cli/package.json` (all false
  positives — declared for ADR-0051's tsup bundle closure, not directly imported), 39 "unused" function/const
  exports, and 112 "unused" exported types. Manual verification of all 39 function/const exports found every
  one but `isDispatchableId` is used internally within its own declaring file (an unnecessary `export`, not
  dead code); the 112 types are near-entirely `...Deps`/`...Options`/`...Args` DI interfaces exported for
  documentation, a standard low-cost pattern here. **Declined:** the finding's own conclusion is no action
  beyond the two genuine hits it already spun off (`isDispatchableId`, the `@relavium/llm/adapters` subpath
  export) — already tracked under the quality dead-code cleanup work; the remaining ~150 hits are confirmed
  false positives, not deferred work. *(polish · packages/db/src/media-write.ts; #245)*

## Closed entries moved out of active sections

### Multimodal forward-obligations (carry the not-yet-coded pieces — see ADR-0031) — closed entries

*Origin: the section [Multimodal forward-obligations (carry the not-yet-coded pieces — see ADR-0031)](deferred-tasks-parked.md#multimodal-forward-obligations-carry-the-not-yet-coded-pieces--see-adr-0031) of the original register.*

- [x] **MCP SDK network transport — upgrade to connect-by-validated-IP ([ADR-0053](../decisions/0053-mcp-network-transport-egress-security.md) §2).** *Closed in 2.6.5 `W4` Step 2 ([ADR-0088](../decisions/0088-the-mcp-boundary-is-hostile.md) §2–§4). `http`/`sse` take an injected validated `fetch`, so the pin covers the whole session rather than the first dial, and the local opt-in's `host:port` scope is enforced at the dial — which is what `SEC-EGRESS-3` required of any wiring of it. Two clauses of the entry below were NOT met as written and were superseded rather than quietly dropped: a redirect is **refused** instead of re-validated per hop, and `websocket` — whose SDK transport accepts no dialer and parses frames before Relavium sees a byte — is **narrowed to a local endpoint** instead of carrying the floor. The original text is kept below for the record.*  2.R ships **pre-connect host validation** as the floor for the `http` (Streamable HTTP) / `websocket` MCP transports — the `@modelcontextprotocol/sdk` opens its **own** socket, architecturally distinct from the `EgressCapability.fetch` hook above. When the SDK transport exposes an injectable `fetch`/dialer hook, upgrade to **connect-by-validated-IP**: resolve DNS → validate the IP against the shared range-block primitive → connect to that IP, re-validating on each redirect hop — closing the residual DNS-rebind window. **The dialer + redirect re-validation MUST enforce the authored `host:port`** (ADR-0053 §3 / SEC-EGRESS-3), not just the host: an `allow_local_endpoint` server is permitted exactly its declared `host:port`, so a resolved/redirected target on a *different* port of the same permitted-private host (`:6379`/`:5432`/`:22`/the Docker socket) must be re-blocked. (2.R's pre-connect floor is host:port-safe by construction — the SDK dials exactly the one authored url — so this constraint binds the dialer, not the floor.) Each MCP network mechanism gets a dedicated security-review pass when it lands. *(packages/mcp/src; ADR-0053 §2/§3; ADR-0043 mechanism)*
- [x] **MCP `stdio` spawn — consent before a local spawn ([ADR-0084](../decisions/0084-consent-before-a-local-mcp-spawn.md), CR-16).** *Closed in 2.6.5 CR-16, and **re-scoped on the way**: the original entry gated only an "untrusted-provenance" import, which drew the line in the wrong place — a `git pull` changes a committed `.relavium.yaml` with no import step, and "my own repo" is a provenance claim about a file, not about the program it names. ADR-0084 gates **every** stdio server on **every** CLI path that can open an MCP-bearing artifact, per machine and per resolved declaration. Resolution happens **before** the decision and the resolved absolute path is what is spawned, so a `PATH` change cannot substitute a binary under an approved fingerprint; the declared-environment denylist is now shared with `run_command`. The desktop's Rust spawner is **outside** this gate and owes the same contract — see [mcp-integration.md](../reference/shared-core/mcp-integration.md#consent-before-a-local-stdio-spawn-cross-surface-contract). *(apps/cli/src/engine/mcp-consent\*.ts; packages/shared/src/{canonical,declared-env}.ts; ADR-0084)*
- [x] **MCP host boundary — strip `McpConnectError.cause` from `--json` / event output (2.R Step 3, [ADR-0052](../decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §2).** *Resolved in the 2.R Step 3 host wiring:* `startMcpClientFailLoud` (apps/cli/src/engine/mcp-servers.ts) wraps an `McpError` into a typed `CliError` whose message is the secret-free MCP summary with **no** `{ cause }` attached, and the top-level `--json` renderer (apps/cli/src/process/render-error.ts) serializes only `{ type, code, message }` — never `cause`. Regression-locked by `run.test.ts` (`expect(err.cause).toBeUndefined()`). *(apps/cli; packages/mcp/src/errors.ts; 2.R Step 3)*
- [x] **Per-model `media_surface` lookup — wired by the CLI (✅ PR #52, 2.S; verified + checked off 2026-07-08).**
  Section C added `AgentRunnerDeps.resolveMediaSurface?(model) → MediaSurface` (the inline-vs-generative routing
  discriminator, default `'chat'`; tests inject it). The production wiring — the host reading
  `model_catalog.media_surface` and supplying the lookup — landed with 2.S: `media-wiring.ts` supplies
  `catalog.resolveMediaSurface` (the `model_catalog` projection) and `build-engine.ts` threads it into
  `AgentRunnerDeps`, so a generative model routes by its catalog surface on the CLI. The sibling D15/D17/D8
  host-wiring items were checked off at PR #52; this one was missed then. The desktop/VS Code surfaces reuse the
  same injectable port (Phase-3/Phase-4). *(apps/cli/src/engine/media-wiring.ts + build-engine.ts; PR #52)*
- [x] **SUPERSEDED 2026-11-18 (ADR-0071) — Verified generative model rates + `MODEL_PRICING` rows (1.AG Section C → 1.AH).**
  *Stale-entry sweep, 2026-11-18:* the `MODEL_PRICING` table this entry asks to extend no longer exists —
  [ADR-0071](../decisions/0071-models-dev-as-the-model-metadata-source.md) retired it (`packages/llm/src/pricing.ts`
  now only defines the contract), and the ADR's media-output-rates row records the rates as **absent** (`cost: null` on
  every image model), "filled from a Relavium overlay if ever needed"; a user can price a modality with `models pricing
  --image`. What survives of the entry is its **test follow-up** (no non-zero media-cost dispatch assertion, because no
  shipped model carries a rate): it is tracked by the "Budget-governor media-cost block/warn/fail path has no
  non-zero-estimate test" entry in the 1.AF section of the active register and by the `CR-55` residuals. The original entry follows. The Section C cost
  mechanism (pre-egress estimate + the one realized `cost:updated`) reuses `estimateMediaCost`/`mediaCost`, which
  **degrade to 0 on a missing rate** (H4). No generative model rows were added to `MODEL_PRICING` — fabricating
  billing rates is a mis-bill risk and the existing rows are all "verified". Add the generative rows (gpt-image-1,
  Imagen, OpenAI-TTS, Sora, Veo) with **verified** `mediaOutputRates` (image per-image; audio/video per-second) when
  the catalog/pricing-page values are confirmed; until then a generative call is correctly gated/folded at 0 cost
  (no mis-bill). **Test follow-up:** the realized-cost vertical (`realizedMediaCost` → a non-zero `cost:updated`)
  cannot be exercised end-to-end until a generative model carries a rate; the cost MATH is unit-tested via
  `mediaCost` against a constructed rate, and a non-zero dispatch assertion lands with these rows. *(packages/llm/src/pricing.ts; verified rates → 1.AH)*
- [x] **Durable realized cost for a FAILED/CANCELLED paid media job — ✅ Done (PR #52, 2.S Part 3).**
  `node:failed`, `run:cancelled`, AND `run:failed` now each snapshot `cumulativeCostMicrocents` onto the durable
  terminal (the `#emitMediaJobCost` fold runs just before the terminal), so a durable-log reader reconstructs a
  billed-but-failed/cancelled media job's cost from the persisted log, not only the live `cost:updated` stream.
  The checkpoint fold reads cost only from `node:completed`, so resume is unaffected (ADR-0045 §5).
  *(packages/core/src/engine/engine.ts; shared/run-event.ts; PR #52)*

### 1.AF P4 forward-obligations — engine policy landed, HOST WIRING deferred (review 2026-06-19) — closed entries

*Origin: the section [1.AF P4 forward-obligations — engine policy landed, HOST WIRING deferred (review 2026-06-19)](deferred-tasks-parked.md#1af-p4-forward-obligations--engine-policy-landed-host-wiring-deferred-review-2026-06-19) of the original register.*

- [x] **`validateWorkflowWithCatalog` (D15) — wired by the CLI loader (✅ PR #52).** `run` and `gate` call it
  post-parse via `assertWorkflowCatalogValid` (the shared `drive.ts` helper) over the DB `model_catalog`, so an
  incapable / malformed-generative authored `output_modalities` fails fast at LOAD (exit 2) on a fresh run AND a
  resume — not only at the runtime FallbackChain pre-skip. The desktop/VS Code loaders reuse the same
  `WorkflowModelCatalog` projection (phase-3/phase-4). *(apps/cli; PR #52)*
- [x] **`[defaults].media_cost_estimate` → `AgentRunnerDeps.mediaCostEstimate` (D17) — wired by the CLI (✅ PR #52).**
  `config/resolve.ts` reads the key and `media-wiring.ts` / `build-engine.ts` thread it into the engine, so the
  media cost governor uses the configured per-modality estimate (falling back to `DEFAULT_MEDIA_UNIT_ESTIMATE`
  only when unset). *(apps/cli; PR #52)*
- [x] **`resolveForEgress` (D8) — wired by the CLI host (✅ PR #52).** `build-engine.ts` injects the
  `FilesystemMediaStore.resolveForEgress` re-materialization hook, so a durable handle in a transcript message is
  re-materialized on the failover/egress path rather than sent unchanged. *(apps/cli; PR #52)*
- [x] **CAS-orphan crash window for `save_to` — ✅ Done (PR #52).** The host media GC's CAS-orphan sweep
  (`runHostMediaGc` step 3, ADR-0042 §4) deletes row-less CAS bytes (a crash between `put` and `recordObject`) —
  gated on no other active run AND an `orphanMinAgeMs` age-guard so a concurrent writer's fresh blob is never
  swept. *(apps/cli host GC; PR #52)*
- [x] **Clean-terminal media-reclaim retry — ✅ Done (PR #52).** The host media GC's clean-terminal reclaim-retry
  (`runHostMediaGc` step 1) re-attempts `removeRunReferences` for every settled (terminal/gone) run whose inline
  `#reclaimRunMedia` was dropped by a crash — never the current run (the engine reclaims it inline) and never a
  paused run (its media must survive a resume). *(apps/cli host GC; PR #52)*
- [x] **`save_to` resumer-cwd vs original-run project root — ✅ Done (PR #53).** `run` now persists the run's cwd
  to `runs.project_root` at run-start (threaded through `openHistoryStore` → `RunHistoryStoreDeps.projectRoot`),
  and `loadRunSnapshot` returns it; `gate` re-jails `save_to` under that ORIGINAL root (`snapshot.projectRoot ??`
  the resumer's cwd for a pre-column run), so a run started in dir A and resumed from B writes its deliverables
  under A. The `realpath`+`commonpath` jail holds under either root. *(apps/cli + @relavium/db; PR #53)*
- [x] **`[defaults].media_gc_grace_days` wired (✅ PR #53).** Added to the config Zod schema; `config/resolve.ts`
  resolves it (last-writer-wins) and normalizes DAYS → ms (`mediaGcGraceMs`); `run`/`gate` thread it into
  `sweepHostMediaBestEffort`'s `graceMs`. Absent ⇒ the built-in `DEFAULT_MEDIA_GC_GRACE_MS` (7-day) default
  (ADR-0042 §4c). *(apps/cli + shared config; PR #53)*
- [x] **`read_media` result must be schema-conforming for a multi-turn message (1.AH read_media contract).**
  ~~`read_media` returns a `{ type:'media', source:{ kind:'base64', data } }` MediaPart placed in
  `tool_result.result` … the result should carry a **handle**.~~ **Closed 2026-09-02 by `CR-50`**
  ([ADR-0089](../decisions/0089-media-correctness-four-boundaries.md) §1), and closed differently from what
  this item proposed: the tool returns **no `MediaPart` at all**. Its result is a short text descriptor and
  the media travels the media-INPUT rail on a synthesized `user` message, because `tool_result.media` is a
  position nothing lowers. Sub-item (c) — threading `AbortSignalLike` into `describe` — landed and is
  pinned by a test. Sub-item (b), narrowing `MediaReadAccess.readRange`, is **superseded**: the engine no
  longer calls `readRange` at all, so the wide type is no longer reachable from here; it is re-recorded in
  the `CR-50` residuals above *[Moved 2026-11-18: now in [deferred-tasks-parked.md](deferred-tasks-parked.md#phase-265-w5-residuals--cr-50-adr-0089-1-2026-09-02)]* as an arm awaiting its 1.AH desktop caller. *(Marked closed rather than
  deleted: this item and the `CR-50` residual disagreed with each other in the same file for a day.)*

### PR #95 independent review — unactioned findings (2026-10-18) — closed entries

*Origin: the section [PR #95 independent review — unactioned findings (2026-10-18)](deferred-tasks-parked.md#pr-95-independent-review--unactioned-findings-2026-10-18) of the original register.*

- **DONE 2026-10-19 — SonarCloud's quality gate was red on `main` after every merge.** *(author)* The `main`
  analysis failed `new_security_rating` (C, required A) against the `previous_version` baseline (2026-06-04) because nine
  vulnerabilities were open there: seven `githubactions:S6505` ("omitting `--ignore-scripts`") on the
  `pnpm install --frozen-lockfile` lines in `.github/workflows/ci.yml` (120, 432, 463, 487), `release.yml` (94) and
  `models-catalog.yml` (51, 95); one `jssecurity:S8707` at `tools/budget-replay-compat/lifecycle-smoke.mjs:47`; one
  `javascript:S4036` at `tools/cli-package/aggregate.mjs:58`. The gate had failed after the PR #90, #92, #94 and #95
  merges while the PR-level analyses passed, because SonarCloud statuses are per branch and the existing dispositions lived
  on PR branches and on other `main` records. SonarCloud is not a required check. At the maintainer's direction the
  dispositions were applied on `main` through the SonarCloud API after re-verifying each rationale at `6d2a7372`: the seven
  S6505 and the S8707 as false positives (same reasons as their `main` siblings; the install-script posture comment at the top of
  `ci.yml` and the Sonar backlog section below *[Moved 2026-11-18: the parked register's [Sonar backlog](deferred-tasks-parked.md#sonar-code-quality-backlog)]*), the S4036 accepted as on the PR #95 branch. SonarCloud then reported zero
  open vulnerabilities and an OK gate for `main`. No rule, threshold or gate was changed; the per-issue record is local
  and Git-ignored. *(was medium · process)*
- **DONE 2026-10-22 — Wave 3 PR95 increment, closed under the maintainer's round cap. An `api-key` header label erases the `Bearer`/`Basic` label that follows it, so the token leaks.** *Low (security).* *(author)* `scrubSecrets('api-key:Bearer abcdefghijkl123456')` returns `api-key:[REDACTED] abcdefghijkl123456` — the `api-key` rule consumes the word `Bearer` as the header's value and the Bearer rule then has no label to anchor on. The pre-PR matcher returned `api-key:Bearer [REDACTED]`. Surfaced by the post-merge security sitting, reproduced independently; it came from the PR's rule order, not from `a3e164b5`, and was not fixed when recorded. A plain `Authorization: Bearer …` was unaffected. **Closed by the PR95 increment:** a header value may begin with up to eight `Bearer`/`Basic` labels, and the example now returns `api-key:Bearer [REDACTED]` (re-checked at `b3cf117e`, 2026-11-04). *(low · packages/llm/src/scrub-secrets.ts)*
- **DONE 2026-10-22 — Wave 3 PR95 increment, closed under the maintainer's round cap. URL userinfo containing a raw `?` or `#` before the first `:` (or with no `:`) is not masked.** *Ruled 2026-10-19:* mask unless the text before the `?`/`#` is host-shaped (a dotted hostname, `localhost` or a bracketed IP, with an optional `:port`) **and** an `=` assignment lies between the `?`/`#` and the authority `@`; a plain host-shaped exemption would still leave `https://my.user:1234?TOKEN@h/` open. The same predicate applies to core's twin in `packages/core/src/tools/bounding.ts` (its colonless short-handle rule and `]` delimiter stay, recorded as differences). *Low (security).* *(author, from two independent differential runs)* When recorded, `https://us?er:TOKEN@h/`, `http://#TOKEN@h` and `https://my.user:1234?TOKEN@h/` passed through unchanged; the pre-PR matcher masked all of them. **Closed by the PR95 increment:** all three return masked userinfo (re-checked at `b3cf117e`, 2026-11-04). It follows from the deliberate host-query policy in `maskUrlUserinfo` (a raw `?`/`#` may begin public query text, e.g. `https://host?contact=a@b.c`) and the colon-first cases are pinned by tests; it is identical at `19c99968` and is not introduced by the follow-up. (As recorded, it asked for a maintainer call and proposed the host-shaped exemption the 2026-10-19 ruling above adopted.) *(low · packages/llm/src/scrub-secrets.ts)*
- **DONE 2026-10-22 — Wave 3 PR95 increment, closed under the maintainer's round cap. Credentials in URLs of other schemes are outside the finite rule.** *Ruled 2026-10-19:* extend the finite list with postgres, postgresql, mysql, mariadb, redis, rediss, mongodb, mongodb+srv, amqp, amqps, ssh, sftp, ldap, ldaps, smtp and smtps, masking only colon-bearing userinfo for the new schemes; malformed `https:/u:p@h`, a raw `/` inside a password and invisible characters inside the scheme stay documented limits. *Low, informational.* When recorded, `postgres://`, `redis://`, `mongodb(+srv)://`, `ssh://` userinfo, malformed `https:/u:p@h`, a raw `/` inside a password, and invisible characters inside the scheme were not masked, identically before and after the follow-up. **Closed by the PR95 increment** as ruled: the listed connection-string schemes mask colon-bearing userinfo (`postgres://u:p@db` → `postgres://[REDACTED]@db`; a bare `ssh://git@host` stays), and the other three stay documented limits (re-checked at `b3cf117e`, 2026-11-04). The file states its shapes are finite; a database connection error is the realistic carrier (as recorded, it asked for the decision the 2026-10-19 ruling above made). *(info · packages/llm/src/scrub-secrets.ts)*
- **DONE 2026-10-22 — Wave 3 PR95 increment, closed under the maintainer's round cap. The URL rule's split-credential scan costs 2.1–2.5× on letter-heavy input, and nothing times that loop.** *Low / nit.* When recorded, with `NO_BOUNDARY` the scanner tested every ASCII letter start for the URL rule; at 8 MiB the worst case stayed under about 1.1 s and linear (1–16 MiB scaling checked), and the 8 MiB timing case of the time contained no `@`, so it returned before the loop. **Closed by the PR95 increment:** the URL rule's split probe now runs only within 32 characters of a `://` (`anchor: { text: '://', window: URL_SCHEME_WINDOW }`), and `reaches the split URL scan over admitted-size letter-heavy text` drives 8 MiB of letters through it under the case deadline instead of a wall-clock assertion (re-checked at `b3cf117e`, 2026-11-04). *(low · packages/llm/src/scrub-secrets.ts)*
- **DONE 2026-10-22 — Wave 3 PR95 increment, closed under the maintainer's round cap. Two latent invariants in `hasSplitCredential` are unchecked.** *Nit.* A boundary-bearing rule with neither `\b` nor a `joinedPattern` makes `scrubSecrets` throw a `SyntaxError` on LF/TAB input no earlier rule has redacted (the suite fails at once, so it is caught, but it would break `makeLlmError`'s no-throw claim); and `wordBlocksStart` tests `boundary.test('a')` as a proxy for "rejects every ASCII word character", true for all current boundaries. An assertion at module load would pin both. **Closed by the PR95 increment:** `splitProbe` checks the scanner's two invariants at module load, so a misconfigured rule fails fast with a typed error (re-checked at `b3cf117e`, 2026-11-04). *(nit · packages/llm/src/scrub-secrets.ts)*
- **DONE 2026-10-22 — Wave 3 PR95 increment, closed under the maintainer's round cap. The userinfo control's joined-view half is not separately witnessed.** *Low (coverage).* *(author, from an independent run)* When recorded, mutating only `joinedPattern` of the URL rule left 111/111 tests green, and no causal control pinned the glued-scheme behaviour. **Closed by the PR95 increment:** the `diagnostic-joined-url-userinfo` control replaces the URL rule's `joinedPattern` with a never-matching pattern, and `diagnostic-url-glued-scheme` pins the glued-scheme behaviour (re-checked at `b3cf117e`, 2026-11-04). *(low · tools/secrets-controls/mutations.mjs)*
- **DONE 2026-10-22 — Wave 3 PR95 increment, closed under the maintainer's round cap. `bounds admitted-size failed header and URL preparation` is load-sensitive.** *Low.* *(author)* It allows
  5 s for two 8 MiB scrubs that take about 0.75 s in total, and it failed twice with the load average near 65 (6.4 s
  in the run that logged the duration). Measured alternately, the pre-change code and the corrected code take the same
  time, so the failures were load, not the correction. Two independent reviewers saw it too (5,590 ms and 3,453 ms at load averages near 88–97) and recorded that `tools/secrets-controls/README.md` says the fixture runs without a machine-speed threshold, which this assertion contradicts; six controls run this file, so a loaded runner can turn a fixed phase red. The test
  guards against a quadratic regression, so any loosening must stay far below minutes. **Closed by the PR95
  increment:** the eight-MiB cases no longer assert a duration; their bound is the case deadline
  `ADMITTED_SIZE_CASE_TIMEOUT_MS` (15 s, the largest the secrets causal-control phases admit), far below the minutes a
  quadratic scan would need (re-checked at `b3cf117e`, 2026-11-04). *(low · packages/llm/src/scrub-secrets.test.ts, `SECRETS_B2_HEADER_PREPARATION`)*
- [x] **DONE 2026-10-24 (Wave 3 Step 9a.1) — the two tooling nits → 9a.1. Tooling and documentation nits (closed half).** *Split off in the 2026-11-18 stale-entry sweep from the "Tooling and documentation nits" entry, which had been left wholly open although its tooling half was closed; the open half (the duplicate headings, Wave 3 19b) stays in the PR #95 section of the original register.* *The tooling half is accepted with Wave 3 Step 9a.1 (implemented 2026-10-22, accepted at `cf97b7f1` on 2026-10-24):* the unreachable `TAR_FORMAT` branches are removed, and `installedModulesOwner` (`tools/cli-package/smoke/installation.mjs`) replaces the ancestor loop. *Nit, (reviewer).* Unreachable `TAR_FORMAT` branches at
  `tools/cli-package/archive.mjs:126,135`; no `break` in the ancestor loop at `tools/cli-package/smoke/worker.mjs:64-65`
  (the outermost `node_modules` wins). *(nit · the files above)*
- **No action, recorded 2026-10-19 — informational items kept in view.** No change is proposed for any of them; the `git_commit` approval wording is already covered by Wave 3 Step 5's #308 disposition. *(reviewer)* `packages/mcp/src/manager.ts:228-236` — a comment omits
  the bare `Error` in the throwing-observer branch (behaviour is canonical); `packages/core/src/tools/bounding.ts` —
  the removed 4k pre-clip in `makeSummary` is required for correctness (8 MiB takes about 49 ms, about 200 ms with
  line feeds) and the alias DAG is `2^d` (depth 18 is 786k nodes in 404 ms) for host/embedder graphs only, never model
  JSON; `packages/core/src/tools/builtins.ts:451-452` — the `git_commit` description promises human-gate approval
  while no producer sets `gateApproved=true` (not verified by the reviewer); `commands/workflow-lifetime.ts:204`
  can return a raw signal code above 9 that the physical exit never uses, a note for future embedders. No action
  is proposed for any of these.

### AgentRunner (1.O) / reasoning-replay follow-ups — closed entries

*Origin: the section [AgentRunner (1.O) / reasoning-replay follow-ups](deferred-tasks-parked.md#agentrunner-1o--reasoning-replay-follow-ups) of the original register.*

- [x] **Gemini part-level `thoughtSignature` replay** — ✅ closed 2026-09-02 by `CR-52`. Gemini carries the
  continuity signature on any `Part`, and the adapter dropped it on a `functionCall` while `toGeminiParts`
  dropped every `reasoning` part outright — so the token was captured and then discarded one function away.
  Both halves now round-trip:
  [ADR-0090](../decisions/0090-a-continuation-token-rides-the-part-it-belongs-to.md) put an optional
  `signature` on the canonical `tool_call` part and on the streamed `tool_call_end`, with
  `DurableContentPartSchema` forking a signature-less arm so "never persists" is structural; and a SIGNED
  reasoning part is now lowered back as a `thought` part carrying its token. ADR-0089 §3's sidecar was
  unbuildable — capture and replay straddle two adapter calls on a stateless adapter. The sibling
  **`redacted_thinking` opaque `data`** deferral is untouched and still open, as is the text/`inlineData`
  half recorded immediately below.
  *(was high · packages/llm/src/adapters/gemini.ts; ADR-0030 follow-up)*
- [x] **`output_schema` deep JSON-Schema conformance** — ✅ **DONE (2026-09-03, `CR-61`,
  [ADR-0092](../decisions/0092-output-schema-is-validated-by-the-compiler-we-already-own.md)).** An
  `agent` node's `output_schema` was validated **parse-as-JSON only**, so `{"wrong":true}` passed for a
  `{ n: number }` schema; `transform` shared the gap and did not check its schema at all. Both now compile
  the schema at PARSE in `strict` mode and enforce conformance at run time, a miss failing `validation`
  (`retryable: false`).
  **The premise this entry rested on was false, and that is the part worth keeping:** it said deep
  conformance "needs a JSON-Schema validator … a new runtime dependency requiring an ADR". The project
  already owned a dependency-free JSON-Schema→Zod compiler at the MCP boundary, one package away. The
  deferral outlived its own reason by three phases because nobody re-checked the sentence that created it.
  *(packages/core/src/engine/agent-runner.ts, packages/core/src/engine/node-handlers/transform.ts,
  packages/shared/src/json-schema-compiler.ts; docs/reference/shared-core/json-schema-subset.md)*

### Node-type handlers (1.P) follow-ups — closed entries

*Origin: the section [Node-type handlers (1.P) follow-ups](deferred-tasks-parked.md#node-type-handlers-1p-follow-ups) of the original register.*

- [x] **`secret`-typed input flowing into an agent prompt (1.O parallel to the 1.P fix)** — the AgentRunner
  resolves `{{ inputs.<name> }}` in a `prompt_template` against the **raw** `RunScope` (agent-runner.ts), so a
  `secret`-typed input interpolates raw into a USER message sent to the provider. This is provider **egress**
  the author opted into (not an event-payload leak, so it does not violate the events rule the 1.P fix
  enforces), but whether a `secret`-typed input should be silently interpolated into a prompt — vs masked /
  rejected at parse — is a policy call. **Decided (2026-06-21, maintainer): REJECT AT PARSE** — a
  `{{ inputs.<secret_name> }}` reference inside a `prompt_template` is a parse-time error with a clear
  message (secure-by-default; surfaces author intent explicitly rather than silently egressing or silently
  masking). **Resolved — verified already-satisfied during 2.D (2026-06-22).** The decided policy was
  already enforced by the 1.L2 parse-layer taint analysis: `collectReferences` covers the agent node's
  `prompt_template` (`collect.ts`), `analyzeSecretTaint` flags any tainted reference reaching model-visible
  text, and `parseWorkflow` turns a non-empty result into a `WorkflowSecretLeakError` (`secret_interpolation`)
  before a `WorkflowDefinition` is ever produced — so a run never starts on such a file. Covered by tests for
  the direct case (`analyze.test.ts` "rejects a secret-typed input interpolated directly into a prompt"), the
  transitive-via-`context` case, and `$ref`/registry agents (`analyzeResolvedAgentTaint`). 2.D made
  `relavium run` the first live `prompt_template` consumer and confirmed the guard holds end-to-end; no new
  code was required. *(low → 2.D · packages/core/src/interpolation/analyze.ts + collect.ts + parser.ts;
  security-review.md)*

### Checkpoint/resume + human gate (1.R / 1.Q) follow-ups — closed entries

*Origin: the section [Checkpoint/resume + human gate (1.R / 1.Q) follow-ups](#checkpointresume--human-gate-1r--1q-follow-ups--december-sweep) of the original register.*

- [x] **Re-arm a still-pending gate's timeout on cross-process rehydration — ✅ Done (Phase 2.6.5 `CR-22`, 2026-08-27).**
  Closed exactly as this note predicted: no backfill was needed, because `timeoutAction` + `expiresAt` were
  already durable on `human_gate:paused`. The gap was one layer up — `reconstructCheckpointState`'s fold
  dropped both fields, so `#seedFromCheckpoint` had nothing to re-arm from. The fold now keeps them and
  rehydration arms at `expiresAt − now`; a past deadline arms at zero so it travels the same
  `#onGateTimeout` path as a live expiry. The original entry follows.
- [x] ~~**Re-arm a still-pending gate's timeout on cross-process rehydration**~~ — `resumeFromCheckpoint` applies
  the target gate's decision immediately, but a *remaining* pending gate (multi-gate run, crash-while-paused)
  is rehydrated without re-arming its timer, so its deadline is lost until the next restart. The data needed
  (`timeoutAction` + `expiresAt`) is now persisted on `human_gate:paused` (PR #22), so no backfill — Phase-2
  crash-reconciliation re-arms from the log against a real clock. **Scheduled → 2.6.K.** *(low · packages/core/src/engine/engine.ts `#seedFromCheckpoint`; Phase-2)*

### AgentSession (1.V) follow-ups — closed entries

*Origin: the section [AgentSession (1.V) follow-ups](deferred-tasks-parked.md#agentsession-1v-follow-ups) of the original register.*

- [x] **Structural transcript/export implemented in W7; carrying stays separately deferred (`CR-70`).** **Superseded 2026-09-14:** persistence and
  export are decided by [ADR-0095](../decisions/0095-what-an-agent-session-remembers-across-turns.md) §1 and §3
  (`CR-71`, implemented in `W7`), and carrying is deferred under the `CR-70` record in the Phase 2.6.5 deferrals section.
  Reasoning is never carried (ADR-0030). The original note follows. 1.V appends only the final
  assistant **text** across turns: the turn core keeps the within-turn `tool_use`/`tool_result` pairs internal
  (so the transcript carries no orphaned `tool_use` and stays protocol-valid), and reasoning is dropped (a
  `signature` is a within-turn same-provider replay token — ADR-0030/0039 — that must not span turns). Carrying
  the full per-turn tool/reasoning history needs the turn core to **expose its intermediate messages**
  (`runAgentTurn` copies its input and returns only final content) — revisit when 1.X persistence / 1.Z export
  needs faithful turns, once `agent-turn.ts` is settled. *(medium · packages/core/src/engine/agent-session.ts + agent-turn.ts; 1.X/1.Z)*
- [x] **`[chat].max_turns` surface wiring — RESOLVED in 2.5.G S11 (PR #66).** The hard turn cap is an
  **engine-API** knob in 1.V (`SessionDeps.maxTurns`, finite default 50); the CLI now maps the `[chat].max_turns`
  config default onto `SessionDeps.maxTurns` (`config/resolve.ts` `max_turns`→`maxTurns`, threaded through
  `session-host.ts`, enforced by a `session-host.test.ts` pin). *(config-spec.md + surfaces)*

### Phase 2.5.D (`@`-mention / input ergonomics) follow-ups — closed entries

*Origin: Phase 2.5.D (`@`-mention / input ergonomics). The original section has no remaining entries.*

- [x] **Advisory `.gitignore` / `.relaviumignore` completion trim — DONE (2.5-close Step 15, Batch E; PR #69).** A
  dependency-free, ReDoS-safe in-house matcher ([gitignore.ts](../../apps/cli/src/render/tui/gitignore.ts)) folds
  the workspace-root `.gitignore` + `.relaviumignore` into the `@`-mention candidate filter (comments/blanks, `!`
  negation, dir-only `/`, anchoring, `*`/`**`/`?` globs; a LINEAR two-pointer glob matcher — no regex, so no
  backtracking/ReDoS on a crafted pattern), complementing the fixed `NOISE_DIRS` set. A
  UX/privacy nicety, NOT a security control — the confidentiality floor + listing-gate remain the authoritative
  fs-capability enforcement. Documented subset limits: nested per-dir ignore files + `[a-z]` char classes deferred
  (they only UNDER-hide, never a security gap). *(apps/cli/src/render/tui/gitignore.ts + mention.ts; ADR-0061)*
- [x] **Strip Unicode bidi/format controls at the shared display boundary — DONE (2.5-close Step 14, D-5; PR #69).** The
  shared `stripTerminalControls` (chat-projection.ts) now strips the Trojan-Source reordering family (U+202A–202E,
  U+2066–2069, LRM/RLM/ALM) at every display boundary; ZWJ/ZWNJ preserved; the source uses `\u` escapes (no literal
  bidi bytes). *(apps/cli/src/render/tui/chat-projection.ts)*

### Phase 2.5.E (chat modes + per-tool approval) follow-ups — closed entries

*Origin: the section [Phase 2.5.E (chat modes + per-tool approval) follow-ups](deferred-tasks-parked.md#phase-25e-chat-modes--per-tool-approval-follow-ups) of the original register.*

- [x] **`[c]` reject-with-typed-reason approval prompt — DONE (2.5-close Step 14, D-1; PR #69).** A `[c]` at the approval
  prompt opens a keyboard-owning reason-input sub-mode (both `relavium chat` + the Home); on submit it rejects with
  the sanitized + 300-char-bounded reason via the existing `ToolApprovalDecision.reject.reason` seam. The floor is
  unchanged. *(apps/cli/src/render/tui/chat-input.ts + chat-ink.tsx + home-controller.ts)*
- [x] **Conversationally recover from a SCOPE denial in chat — DONE (2.5-close Step 14, D-3; PR #69).** The `recoverable`
  flag moved to the base `ToolDispatchError`; exactly two `tool_denied`s opt in — `ToolPolicyError('media_scope_denied')`
  and the fs **pure scope-tier escape** (`FsScopeDeniedError` from `assertInScope`) — so on the `recoverToolFailures`
  surfaces the model is fed the denial and adapts to an in-bounds path. The confidentiality / protected-path / symlink
  / SSRF / user / guardrail denials stay FATAL. *(packages/core/src/tools/errors.ts; apps/cli/src/engine/tool-host/fs.ts; ADR-0057)*
- [x] **Plain / non-TTY non-interactive approval policy — DONE (2.5.E "High 9" + consolidated in 2.5-close Step 14,
  D-2; PR #69).** A non-interactive driver (plain non-TTY / `--json` / one-shot `agent run`) uses the one canonical
  `nonInteractiveApprovalPrompt` — every governed dispatch is DENIED (never a hang, never an auto-approve).
  *(apps/cli/src/chat/chat-mode.ts; apps/cli/src/commands/chat.ts + agent-run.ts)*
- [x] **Approval-consent-line zero-width hardening — closed in MVP-3 on development (2026-11-12).** The shared render
  floor strips the Trojan-Source REORDERING controls everywhere (the CVE-2021-42574 vector is closed), but the
  highest-trust surface — the approval consent line's target (`formatApprovalTarget` → `sanitizeInline`) — still
  passes NON-reordering zero-width chars (ZWSP U+200B / word-joiner U+2060 / BOM U+FEFF), which the provider-URL echo
  already strips. Running the stricter zero-width superset on the consent-line target would be defense-in-depth. Not
  a CVE gap (those chars cannot reorder a command to masquerade). **2026-11-06:** they can still hide content in an
  approved diff or argument (a tag-character run, a zero-width space in a literal); ADR-0120 (accepted 2026-11-11, implementation pending) makes the
  approval preview escape every default-ignorable and format code point, which covers this target when it lands.
  **Scheduled → 2.6.M** (with tool-render v2). **2026-11-11 preflight correction:** the
  earlier 2026-11-04 exclusion is superseded by ADR-0120's mandatory approval-preview
  escaping in MVP-3; see the [accepted plan](phases/phase-2.6-conversational-authoring.md#mvp-3-plan--editing-search-and-reviewable-effects-2026-11-11).
  Design acceptance is complete; implementation remains pending and this item is not closed by design approval.
  **Implementation closure 2026-11-12:** the mandatory ADR-0120 projection escapes
  default-ignorable/format and other hidden source code points in targets and
  review fields, with actual inspection/visibility guards on both hosts. The
  [Step 2 acceptance](phases/phase-2.6-conversational-authoring.md#mvp-3-step-2-acceptance-2026-11-12)
  records implementation tests and separate security sittings; earlier pending
  wording above is historical. Shared `[c]` extraction below remains separate.
  *(low · apps/cli/src/render/tui/chat-projection.ts)*
- [x] **`relavium budget resume` CLI command — accepted in W7 Step 11, 2026-10-04.**
  The maintainer deferred this security-sensitive cross-process surface on 2026-07-08 and moved it to
  W7 on 2026-09-18. It now shares the resume core in `commands/gate.ts`; the manifest and dispatch expose
  `relavium budget resume <runId> [--gate <gateId>] --approve-amount <microcents> | --abort` without a
  second command core. The amount must exactly match the recorded frozen allowance, and engine admission
  remains authoritative. See the [canonical command](../reference/cli/commands.md#relavium-budget-resume),
  [ADR-0097](../decisions/0097-a-budget-approval-is-an-allowance-not-an-exemption.md) and the
  [W7 execution plan](phases/phase-2.6.5-core-reliability-remediation.md#w7-pre-implementation-review-and-proposed-execution-plan--2026-10-02).
  [Step 11 round 3](https://github.com/HodeTech/Relavium/blob/f267bb0d4e9a4b4e2b51cb2c44ff744284d5228a/docs/reviews/2026-10-04T01-17-23-w7-step-11-round-3-review.md) accepts the complete
  path after the two corrective rounds; this closes the moved command follow-up, not the W7 register.
  *(low · apps/cli/src/commands/gate.ts + manifest.ts + dispatch.ts; ADR-0028, ADR-0097)*
- [x] **`project`-tier invocation roots/selectors (carried from 2.5.A; accepted 2026-10-12).** Independently accepted in [Wave 2 Step 2](phases/phase-2.5.5-hardening-and-remediation.md#step-2-acceptance--2026-10-12), including platform gates. Explicit invocation grants provide authority; strict project/workspace selectors only narrow it. Full Phase 2.6.M remains open.
- [x] **Exact host-issued scratch floor prerequisite (L605; accepted 2026-10-12).** Independently accepted in [Wave 2 Step 2](phases/phase-2.5.5-hardening-and-remediation.md#step-2-acceptance--2026-10-12), including platform gates. This replaces the historical inert `tmpDir` prerequisite with a host-only exact private descriptor/factory, lexical/canonical containment, identity checks, POSIX private-directory checks and retained nested floors. Automatic global tmp provisioning is removed without deleting existing directories. Windows retains the owner-controlled profile/ACL assumption. Ordinary chat has no production allocator; production provisioning/isolation/join/cleanup/recovery remains 2.6.N.

### Phase-2 CLI (2.D) follow-ups — closed entries

*Origin: the section [Phase-2 CLI (2.D) follow-ups](deferred-tasks-parked.md#phase-2-cli-2d-follow-ups) of the original register.*

- [x] **`relavium budget resume` workstream — single tracking point.** The former unnumbered Phase-2
  follow-up was moved to W7 on 2026-09-18 and is implemented under Step 11. Its acceptance state is tracked
  only in the Batch-E entry above; the [canonical command](../reference/cli/commands.md#relavium-budget-resume)
  describes the actual flags and frozen-allowance boundary. *(ADR-0028, ADR-0097)*
- [x] **Re-provide `secret`-typed inputs on cross-process resume — shared path accepted, 2026-10-04.**
  The 2026-07-08 deferral required stdin rather than argv and an independent security review. The ordinary
  human-gate path already implements ADR-0083 §6: `--secret-stdin` reads `name=value` lines, requires every
  masked slot and refuses unknown, missing or empty values without echoing secret values. Without the flag,
  a secret-bearing resume still fails closed with exit `2`. W7 Step 11 reuses that implementation for budget
  resume and verifies secret admission alongside frozen amount, ownership and MCP consent. Drained stdin
  disables a later interactive gate prompt. See the [canonical stdin contract](../reference/cli/commands.md#relavium-gate)
  and [ADR-0083](../decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md).
  [Step 11 round 3](https://github.com/HodeTech/Relavium/blob/f267bb0d4e9a4b4e2b51cb2c44ff744284d5228a/docs/reviews/2026-10-04T01-17-23-w7-step-11-round-3-review.md) accepts the complete shared
  path. The inherited secret-stdin interval before the connect/build signal guard remains qualified
  in the canonical command; this does not introduce a whole-stdin signal-handling promise.
  *(medium · apps/cli/src/commands/gate.ts; ADR-0006, ADR-0083)*

### 2.I read-command follow-ups (PR #48 multi-agent review, 2026-06-24) — closed entries

*Origin: the section [2.I read-command follow-ups (PR #48 multi-agent review, 2026-06-24)](deferred-tasks-parked.md#2i-read-command-follow-ups-pr-48-multi-agent-review-2026-06-24) of the original register.*

- [x] **History-read query indexes — DONE (2.5.B, migration 0005).** The `(created_at DESC, id DESC) WHERE
  deleted_at IS NULL` partial index landed on **both** `runs` (`idx_runs_created`) and `agent_sessions`
  (`idx_agent_sessions_updated`), so `listRuns`/`listActiveRuns`/`listSessions` order off the index instead of a
  `USE TEMP B-TREE` filesort, and the 2.5.B Home reads bound to an indexed top-N (`{ limit }` on
  `listRuns`/`listSessions`). **Still open (cloud-scale only):** offset/cursor **pagination** for the read
  *commands* (`relavium list` / `loadLatestRunPerWorkflow` still return the full set) — genuinely unneeded at
  single-user CLI scale; add a cursor API before the desktop/cloud surfaces drive these reads at volume.
  *[Moved 2026-11-18: the still-open pagination follow-up is no longer closed work. It is its own parked entry in the parked register's [2.I read-command follow-ups](deferred-tasks-parked.md#2i-read-command-follow-ups-pr-48-multi-agent-review-2026-06-24); this entry closes only the index work.]*
  *(low → scale · packages/db/src/run-history-store.ts; database-schema.md)*
- [x] **`AgentParseError` line/column — DONE (2.5-close Step 13, `fix(core)`; PR #69).** `agentSyntaxErrorFrom` (the
  agent sibling of parser.ts's `syntaxErrorFrom`) now threads `LineCounter` positions into a positioned
  `YAMLParseError`: optional 1-based `line`/`column` fields (parity with `WorkflowSyntaxError`) plus a folded
  `(source — line L, column C)` locator in the message so the position reaches every `.message`-surfacing
  consumer. The echoed YAML rule is secret-free (`prettyErrors: false`; verified across a 14-case + 12-case
  adversarial sweep — no authored key/value ever rides the message). *(packages/core/src/agent-parser.ts)*

### Phase 2.5.A (tool-environment factory) follow-ups — closed entries

*Origin: the section [Phase 2.5.A (tool-environment factory) follow-ups](deferred-tasks-parked.md#phase-25a-tool-environment-factory-follow-ups) of the original register.*

- [x] **`egress` + `os` host arms wired (governed) — RESOLVED in 2.5.E.** *Landed in 2.5.E ([ADR-0057](../decisions/0057-cli-chat-modes-and-per-tool-approval.md), PR #63, merged 2026-07-03):* `apps/cli/src/engine/tool-host/egress.ts` (over the shared `connectValidated` connect-by-validated-IP mechanism, Host/`:authority`-header-strip) + `os.ts`, wired by the `chat-read-write` factory profile as **governed** classes on the fail-closed approval floor (denied in `ask`, prompt in `accept-edits`). *(apps/cli/src/engine/tool-host/; security-review.md)*
- [x] **Project-tier path-allowlist (`extraRoots`) — historical 2.5.A carry.** The invocation-grant/selector prerequisite is accepted in [Wave 2 Step 2](phases/phase-2.5.5-hardening-and-remediation.md#step-2-acceptance--2026-10-12) and the Phase 2.5.E entry above. This reconciles the duplicate pointer; full M/N workstreams and production child/scratch lifecycle remain open.
- [x] **Write-capable chat — RESOLVED in 2.5.E.** *Landed in 2.5.E ([ADR-0057](../decisions/0057-cli-chat-modes-and-per-tool-approval.md), PR #63, merged 2026-07-03):* the `relavium chat` default profile is now the full-capability `chat-read-write` host — `write_file` is wired and gated by the per-tool approval floor (denied in the default `ask` mode as `tool_denied`, not `tool_unavailable`); a declared `full` tier is still **clamped to `project`** for the chat surface (an unjailed read exfiltrates `~/.ssh` / `~/.aws`, a write-capable chat shares that risk). *(apps/cli/src/chat/session-host.ts; ADR-0057)*
- [x] **Profile-unaware advertise-filter — DONE (2.5-close Step 15, Batch E; PR #69).** `wiredToolIds` now takes a
  `{ readOnly }` option: on a read-only host a WRITE-class (`fsWrite`) tool is no longer advertised (its `fs` arm is
  wired but always denies the write — an always-denied advertisement), the advertise-side complement to the
  read-only fs arm's dispatch refusal. The default (read-write) is unchanged, so the live `chat-read-write` session
  host is inert. *(apps/cli/src/engine/tool-host/assemble.ts)*
- [x] **Two transitively-covered test gaps — DONE (2.5-close Step 11, Batch A; PR #69).** Both now have an
  explicit pin: the chat-session-dispatches-`git_status` e2e was ADDED this round (session-host.test.ts —
  "dispatches git_status through the process arm end-to-end", asserting the tool_result folded back with a clean
  `{"exitCode":0}`); the failed-turn **real**-token persister fold was CONFIRMED already explicitly pinned
  (persister.test.ts — "flushes the running cost on a failed turn so a resumed budget governor sees the true
  spend"). *(apps/cli/src/chat/session-host.test.ts + persister.test.ts; testing.md)*

### 2.6.F (full-screen renderer) — deferred by ADR-0067 / ADR-0068 (recorded 2026-07-09) — closed entries

*Origin: the section [2.6.F (full-screen renderer) — deferred by ADR-0067 / ADR-0068 (recorded 2026-07-09)](deferred-tasks-parked.md#26f-full-screen-renderer--deferred-by-adr-0067--adr-0068-recorded-2026-07-09) of the original register.*

- [x] **Step 4b-2: harden `displayWidth` so it never UNDER-counts vs ink (grapheme-aware) — DONE (Step 4b-2).**
  `displayWidth` + `wrapLogicalLine` now segment with `Intl.Segmenter` (Node 22, ADR-0067) + measure per grapheme
  cluster: a VS16 `❤️` / enclosing keycap `1️⃣` counts 2 (was 1 — the dangerous under-count), a ZWJ family counts 2 (was
  4), a flag/skin-tone counts 2, and a cluster is never split mid-glyph — so the 1-DisplayLine-==-1-real-row invariant
  holds under the persisted-offset scroll. Pinned in viewport.test.ts.
- [x] **Step 4b-3: memoize the transcript wrap so an append/resize doesn't re-segment all of history — DONE (Step 4b-3).**
  `wrapTranscript` (`chat-projection.ts`) memoizes per ENTRY in a `WeakMap<TranscriptEntry, { cols, lines }>` keyed on
  the immutable, append-only entry object: an append is O(history) map lookups + ONE `wrapEntry` (the new entry), a
  resize replaces each entry's single cached wrap, and it NEVER thrashes (holds exactly the live entries, GC-reclaimable)
  — `viewport.ts` `wrapText` is pure again. (The first cut was a fixed-size per-line LRU; the Step-4b-3 Opus review
  showed it thrashed to a 0% hit rate once a session exceeded the cache size, so it was replaced.) Pinned in
  chat-projection.test.ts (incremental append + same-object-on-hit + a >8192-entry repeatability case).
- [x] **Step 4b-3: route mid-session raw-`io` notices through the CURRENT session's view store so they survive alt mode
  — DONE (Step-4b-3 Sonnet fold).** The budget-cap **`onBudgetWarning`** (fires mid-turn) and the `/clear`/reseat
  **MCP-skipped** diagnostic were writing via raw `io.writeErr` WHILE the hoisted alt buffer was entered, so ink's next
  frame overwrote them → LOST on the default full-screen path. Fixed with a file-private `liveSessionNotice` pointer
  that `driveOneSession` sets to the live session's `store.notice` for its lifetime (a REPL runs one session at a time)
  and clears in its finally: all four `onBudgetWarning` wiring sites now route through it (falling back to raw `io` only
  when no session is live), so the warning renders as a transcript notice. The re-drive MCP-skipped diagnostic (which
  fires between sessions, before the sink is live) routes to the fresh session's `store.notice` directly via the new
  `mcpSkippedLines` helper. Pinned by a live-routing test (break-verified) + the fallback test + a `mcpSkippedLines` unit test.
- [x] **Step 4b-3: keep the alt buffer entered across a `/clear` / `/models`-reseat re-drive (inter-session flicker) — DONE (Step 4b-3).**
  Fixed by the HOIST (chosen over DEC-2026, which cannot span a primary↔alt switch): `driveInk` now passes the ink
  render option `alternateScreen:false` (ink toggles the buffer no more — it still full-screen-renders via log-update),
  and the hoisted `runReplLoop` (`withHoistedAltScreen`) enters DECSET-1049 ONCE above the per-session loop, clears
  between re-drives, and exits ONCE, so a `/clear` / reseat no longer flips the terminal. Exit-safety net (ink's own
  1049-exit is now inert): idempotent `restore()` on the finally + a `process.on('exit')` net (the second-SIGINT force
  quit) + explicit SIGTERM/SIGHUP/SIGQUIT handlers. Verified against ink 7.1.0's compiled build; unit-tested
  (`withHoistedAltScreen`, 10 cases); real-TTY signal validation (double-Ctrl-C, `kill -TERM`) is a manual PR-time check.

### Full-project review (2026-07-19) — deliberately unscheduled findings — closed entries

*Origin: the section [Full-project review (2026-07-19) — deliberately unscheduled findings](deferred-tasks-parked.md#full-project-review-2026-07-19--deliberately-unscheduled-findings) of the original register.*

- [x] **Agent memory policy (`memory: none|window|summary`) implemented in W7 (`CR-72`).**
  The shared projection consumes frozen authored memory before folding, including empty completed turns
  and restored summary exclusion. The same policy controls after-turn, pre-send and overflow recovery.
  Workflow nodes have no cross-turn session memory. See the
  [canonical memory contract](../reference/contracts/agent-session-spec.md#request-projection-and-history-operations)
  and [W7 closing review](phases/phase-2.6.5-core-reliability-remediation.md#w7-closing-register--2026-10-10).
  This closes the old ownership/implementation follow-up; tool-history carrying remains CR-70.

### Wave 3 approved later-wave ownership — 2026-10-16 — closed entries

*Origin: the section [Wave 3 approved later-wave ownership — 2026-10-16](deferred-tasks-parked.md#wave-3-approved-later-wave-ownership--2026-10-16) of the original register.*

- [x] **Closed on `main` — MVP-2 step 1: alt-screen word wrapping (#61).**
  Implemented and independently accepted at `b636be5f` (2026-11-10), with Unicode,
  tab, prefix-exhaustion, source-preservation and both-renderer regression evidence;
  see the [acceptance record](phases/phase-2.6-conversational-authoring.md#step-1-acceptance-2026-11-10).
  Merged 2026-11-11 through PR #98 (`0db4c940`); the
  [MVP-2 merge checkpoint](phases/phase-2.6-conversational-authoring.md#mvp-2-merge-checkpoint-2026-11-11)
  closes its combined verification and maintainer gate.
  **Historical scheduling:** the maintainer
  approved retaining character-wrap replacement with render-v2/D18 and picker
  positioning #60, so that renderer restructuring and the palette sweep occur
  once. Wave 3 still owns grapheme/tab/resize/cache/editor bounds; this disposition
  does not waive Phase 2.5.5.I's eventual word-wrap/full acceptance. The
  [approved execution plan](phases/phase-2.5.5-hardening-and-remediation.md#proposed-implementation-increments)
  and [Wave 5a owner](current.md#wave-5a--paint-before-you-build) retain the split; close only
  after actual word-wrap implementation and regression evidence land.
  **Moved 2026-11-04 (D65):** into the CLI MVP's MVP-2 ([current.md](current.md#next-work--the-cli-mvp)); the Wave 5a
  ownership ends, and the close condition above stands.

### MVP-3b, MVP-3c, MVP-3d and the PR #99 reviews (2026-11-16 to 2026-11-18) — closed entries

*Origin: the section [MVP-3b, MVP-3c, MVP-3d and the PR #99 reviews (2026-11-16 to 2026-11-18)](deferred-tasks-parked.md#mvp-3b-mvp-3c-mvp-3d-and-the-pr-99-reviews-2026-11-16-to-2026-11-18) of the original register.*

- [x] **DONE 2026-11-18 (merged in PR #99) — ADR-0119 — a failed, aborted or refused turn stays in the session (MVP-3c, ahead of MVP-4).**
  **Accepted 2026-11-16** after a twelve-finding design review (see the ADR's disposition table); **implemented on
  `development` the same day** (shared field and event, migration `0021`, turn-core history channel, `AgentSession`
  retention, persister, restored transcript, export, effect-journal disclosure); the author's chosen mutants are all killed (see the register's "Mutation evidence" — not an exhaustive sweep).
  **Rounds 1–3 with their separate security sittings, the gates (before the final fixes) and a two-provider real sample have run** (see the
  phase register; `smoke:cli-package` and `check:map-controls` are owned by the platform CI legs). **Closed:** round 4, four separate security sittings, the gates on the final source and the maintainer's merge of PR #99 on
  2026-11-18 (no fifth round was run on round 4's fixes; see the [MVP-3 merge checkpoint](phases/phase-2.6-conversational-authoring.md#mvp-3-merge-checkpoint-2026-11-18)); the follow-ups are the entries below *[Moved 2026-11-18: in the parked register's [MVP-3b section](deferred-tasks-parked.md#mvp-3b-mvp-3c-mvp-3d-and-the-pr-99-reviews-2026-11-16-to-2026-11-18)]*. Work list in the
  [phase register](phases/phase-2.6-conversational-authoring.md#mvp-3c--the-failed-turn-stays-and-mvp-3d--ask_user-2026-11-16).
  *(high · product · packages/core/src/engine/agent-session.ts, apps/cli/src/chat/persister.ts)*
- [x] **MVP-3b D64 round and separate security sitting (approval card, modes, denial text — ADR-0129/0130/0131).** Recorded as owed in ADR-0129 and
  ADR-0130, the phase register and `current.md`, but until the PR #99 independent review (2026-11-17) there was no entry here. **Decision (maintainer,
  2026-11-17): run one combined round and a separate security sitting over MVP-3b and that day's consent-path corrections** (a repository config layer can
  no longer choose `accept-edits`; the review card's target projection now reserves the verb prefix so a long path cannot hide its end behind an unlocked
  Allow; the "Allow stays locked" sentence only before inspection; `[n]` accepted while the card is not visible; `agent run` no longer offers governed
  tools). **Done 2026-11-17** — one four-reviewer D64 round (one high, three mediums, all fixed), a separate security sitting (one high, two mediums, one low) and two further
  sittings (a medium and two lows; a medium and three lows) ran; every finding is fixed, the lows and residuals are in the entries below *[Moved 2026-11-18: in the parked register's [MVP-3b section](deferred-tasks-parked.md#mvp-3b-mvp-3c-mvp-3d-and-the-pr-99-reviews-2026-11-16-to-2026-11-18)]*, and the 21-step gate passes on the final source
  (the [record](phases/phase-2.6-conversational-authoring.md#pr-99-independent-review-corrections-2026-11-17)). The last medium's fix (the Enter-confirmed `[a]`) was verified
  by the third sitting's own reproductions, not by a fourth sitting; the maintainer decides whether D64 needs one. The maintainer's acceptance is owed. *(high · process · apps/cli/src/render/tui, apps/cli/src/chat)*
  **Update 2026-11-18 (stale-entry sweep):** the maintainer merged PR #99 on 2026-11-18 (see the [MVP-3 merge checkpoint](phases/phase-2.6-conversational-authoring.md#mvp-3-merge-checkpoint-2026-11-18)); the checkpoint records MVP-3 as complete and merged, so the acceptance this entry lists as owed is no longer pending. The phase register still states that the last medium's fix was verified by the third sitting's own reproductions, not by a fourth sitting.
- [x] **DONE 2026-11-17 — the full gate and the required CI check were shortened without weakening a control (maintainer authorised the actions after the private analysis of 2026-11-17).** *(author, reviewed by an independent read-only reviewer)* (1) **`pnpm gate`** ([tools/ci/local-gate.mjs](../../tools/ci/local-gate.mjs)): the local gate in parallel. It reads the steps from the root `ci` script (no second list), runs the ordinary steps serially, the wire/usage/filesystem/secrets causal controls as parallel lanes cut into the same `--shard i/n` counts CI runs, then the enforced coverage run alone, adds the workspace tests under the CI environment (`CI=true GITHUB_ACTIONS=true`, `--concurrency=1 --force`), and fingerprints the working tree before and after. 24 tests; thirteen mutations of the runner were each killed by them. (2) **C1**: the required context `ci` (job id and name `lint · typecheck · test` unchanged) is now a thin `if: always()` aggregate; the 14.8-minute lint/typecheck/test/build/smoke work moved to a new job `ci-work` (`needs: native-fs-assets` only) that runs beside the long control jobs, and the aggregate asserts its result like the others. The pins moved with it: `tools/ci/workspace-scheduling.test.mjs` pins the join (15 mutation cases), every `ci-work` step (10 mutation cases; the old pins never covered a `continue-on-error`, a conditional or an echo on most of its steps, and the review found the aggregate's own `continue-on-error` unpinned after the split), `require-w8-acceptance`, `require-packed-cli` and `native-fs/delivery`. (3) **C2**: the secrets causal controls run in three shards instead of two (47/46/46 of 139 controls; a half took 41–52 minutes on CI and was the critical path), under every unchanged bound. *Evidence:* the prototype of the runner measured **44 minutes** twice (against 94); the Node runner's first full run passed every step except five mutation lanes that failed together at one minute with "missing completed report" — every causal phase has a 90-second deadline, and one-minute load had spiked machine-wide (the first coverage run on 2026-11-17 failed the same way at a load of 56, unexplained) — and the same five lanes passed when re-run alone through the same runner (17 minutes, peak load 18); so no single end-to-end green run of the Node runner exists, only the prototype's two and this pair. The runner now logs the load while the lanes run. The unit pins pass (1,180 acceptance-tool cases), `actionlint` is clean. **Not verified:** a real CI run of the split workflow (the first push is its test), GitHub's concurrent-job limit (the workflow now peaks at about 15 jobs per run, two runs per push), Windows (the runner stops only a step's own process there, not its process group). *Follow-up 2026-11-18 (after the push `2ca08aec`):* SonarCloud's gate on PR #99 failed on the new reliability rating (C) and the new security rating (B), both from this runner and nothing else. S3403 (`result.code === 0` in `runGate`, a bug): the TypeScript checker inferred the elements of the untyped `results` array as `code: undefined`, so the comparison looked always false although `code` is a number at run time; the array now carries a JSDoc type (`number | undefined`), checked with the compiler's own API. S4036 (a vulnerability): `treeFingerprint` ran a bare `git`, and pnpm puts every `node_modules/.bin` of the workspace first on the PATH of the scripts it runs, so a dependency could have installed a `git` there. `resolveGit` now takes the first `git` on the PATH that is not inside the repository (empty and relative entries and links into the repository are refused; no git outside it is an error, never a fallback). Two tests were added (1,182 acceptance-tool cases); seven mutations of `resolveGit` and its use are each killed. The eight S4036 findings accepted earlier on this PR were for fixed-argument calls in tools the maintainer reviewed; this one was fixed in source instead, so no disposition needs a token. *First real CI run of the split workflow (PR #99 head `bb6f1671`, 2026-11-18):* it worked as designed. The required `ci` aggregate ended 36.5 and 36.8 minutes after the downstream jobs started (the same point in four earlier runs, at `de0573b1` and `a15c8f8e`, took 63 to 68 minutes), the secrets shards took 27 and 33 minutes (41 to 52 as halves) and `ci-work` 14 and 18 beside them. It also moved the critical path: the required `coverage` job, 26 to 38 minutes before, now outlasts everything and hit its limit (see the next section *[Moved 2026-11-18: "PR #99 merge CI observations" in [deferred-tasks-parked.md](deferred-tasks-parked.md#pr-99-merge-ci-observations-2026-11-18)]*), and the downstream jobs started 34.5 and 38.5 minutes after the runs were created because the macOS arm64 native leg only started about 33 minutes in (a runner wait; the downstream jobs of those earlier runs started 2 to 4 minutes after the run was created). GitHub's concurrent-job limit is still not verified.

## Earlier file headers (verbatim)

The header paragraphs the register carried before the 2026-11-18 split, kept unchanged.

> Last updated: 2026-11-04 — the CLI MVP comes first (maintainer, 2026-10-26; decisions D58–D72 ruled 2026-11-04): Wave 3 is paused after Step 9b.2 and its Steps 9c–19 are pending, not declined; the order is in [current.md](current.md#next-work--the-cli-mvp). Wave 2 is merged in PR #94 and Wave 3 Steps 1–8 in PR #95; PR95, 9a.1, 9a.2a, 9a.2b, NI (its Windows clause closed on 2026-10-26), 9b.1 and 9b.2 are accepted with their recorded findings below and reached `main` with the `development`→`main` checkpoint (PR #96, merged 2026-11-04). The independent PR #95 review's findings keep the maintainer's 2026-10-19 owner rulings, and the masker's edge cases the 2026-10-21 bar and the 2026-10-22 rulings. Existing approved deferrals remain; entries the MVP pulls forward say so.
> The [merge checkpoint](phases/phase-2.5.5-hardening-and-remediation.md#wave-2-merge-checkpoint--2026-10-15) records completed prerequisites; full M/N lifecycle and other scheduled work remain with their owners.
>
> Earlier triage: the Phase-2.6 rewrite triaged every open item, the 2026-07-19 full-project
> review added the deliberately-unscheduled block at the end, Phase 2.6.5's `W1` and `W2` residual
> sections were appended as those waves closed, and the `W7` document review added three deferrals, re-owned
> the `memory` policy and the delegate fields, and moved `relavium budget resume` into `W7`.
>
> **Lifecycle states**, because this file mixes three: `- [ ]` = unscheduled and actionable ·
> **Scheduled → 2.6.X / → 2.5.5.X** = owned by that workstream, still unchecked until the PR that lands it ·
> **DONE / DECLINED** = closed history, written as a plain bullet, never a checkbox.
