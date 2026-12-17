# Deferred tasks — planned work

> Last updated: 2026-12-17

[PR #109](deferred-tasks-history.md#pr-109-merge-checkpoint-2026-12-17)
put all 16 [B and C fixes](deferred-tasks-history.md#before-mvp-12--b-and-c)
on `main`. The [roadmap](current.md#next-work--the-cli-mvp) puts MVP-12 next,
with Web qualification in parallel and MVP-10 owning the release.

## How to read the register

| State | Where to record it | Entries on 2026-12-17 |
|---|---|---:|
| `[ ]` Planned | This file. Keep phase work and release checks distinct. | 22 |
| `[~]` Parked | [Unscheduled work and later phases](deferred-tasks-parked.md). Keep any trigger, severity and owner with the finding. | 638 |
| `[x]` Closed | [History](deferred-tasks-history.md). Record the fix, superseding decision or reason for declining. | 133 in the [sweep](deferred-tasks-history.md#sweep-of-2026-12-16) and 16 in [B and C](deferred-tasks-history.md#before-mvp-12--b-and-c) |

Move the entry when its state changes. Keep the unresolved part of a mixed finding
visible. The [earlier review links](#earlier-review-links) lead to the original
review groups. Relative positions such as “above” in older evidence refer to
the layout at the time of the review.

## Watch list

- Confirm that the [intended CI requirements](../../.github/workflows/ci.yml)
  apply to `main`. On 2026-12-17 GitHub reported no branch protection or
  matching branch rules. The [PR #109 checkpoint](deferred-tasks-history.md#pr-109-merge-checkpoint-2026-12-17)
  links to the separate final-head and merge checks.
- Before v0.2.0, track [terminal checks](#terminal-qualification) and [upgrade notes](#release-notes).
  [D59 and the proposed release ADR](../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md)
  still govern publication.
- [Installer risk](#website-installer-lifecycle-scripts) was accepted for the
  current site publication only.
- High-severity items outside this plan remain visible in the
  [parked watch list](deferred-tasks-parked.md#watch-list).

## MVP-12

Use the [unit plan](phases/mvp-12.md#delivery-order) for scope and acceptance.
These findings supply cases for the relevant units. A unit number alone does
not settle an outstanding maintainer decision.

### Baseline and inventory

Check these against the [unit 0 baseline](phases/mvp-12/verification.md)
and [unit 10.2 inventory](phases/mvp-12/management.md).

- [ ] **Check command coverage against the registry.** The hand-maintained
  matrix in `surface-matrix/product-surfaces.ts` has no completeness test.
  Check `home.first-run-setup` and `run-app.live`, marked `NOT_COVERED_YET`,
  and the unused `chat.mode-prompt` card. Revisit automatic coverage when a
  command or the matrix changes. *(MVP-11 close-out)*

- [ ] **Verify built popup placements from the registry.** The PR #103 review
  (F9, E15) and MVP-11 close-out found 36 placements still listed under
  `POPUP_NOT_BUILT_YET`, with `POPUP_MODULES = {}`. Account for built modules
  in [the registry test](../../apps/cli/src/commands/repl-registry.test.ts).
  Check the `BUILT_BY` notes and whether `placement.surface` is declarative.
  A new placement must not pass without coverage.

### PR 107 provider label timeout

- [ ] **Investigate on recurrence.** The first [CI attempt at `d5c841df6`](phases/mvp-7/results.md#pr-107-checks-at-d5c841df6)
  reached the provider-label case timeout. Retry and focused local repetitions passed.
  Preserve the failure logs and compare runner load, timing and the last observed
  UI state before attributing a cause or changing a timeout.

  On 2026-12-15, two local combined runs on macOS arm64, Node 22.23.1,
  reached 60,015 and 60,007 ms in the first case of the
  [parameterized provider test](../../apps/cli/src/home/drive-home-providers.test.ts#L355).
  The second case took 10,001 and 10,003 ms. CLI lint and type checking ran
  alongside the tests in both runs and in a passing run. The failing logs
  did not identify the last UI state. The file passed alone. In three
  concurrent instrumented picker checks the popup closed, the expected
  session builder ran once and Home regained control in about 10.7 s.
  The cause remains unconfirmed. The timeout and assertions are unchanged.

### Layout and input

- [ ] **Protect an unsent Home draft on a second `Ctrl+C`.** Capture the
  current behaviour on Home and standalone chat before [unit 2a](phases/mvp-12/transcript.md).
  Verify [ADR-0221](../decisions/0221-protect-unsent-work-and-keep-decisions-in-context.md) and keep the first-run secret exclusion. *(MVP-11, low)*

- [ ] **Settle the inspection body height (D1).** MVP-11 unit 8 and PR #103
  describe the same decision. The popup has 12 rows at 80×24. [ADR-0148](../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §7
  specifies 14, and keeping the target and message rows leaves at most 13.
  Measure the [unit 1 layout](phases/mvp-12/visual-system.md) with unit 6,
  then record the maintainer’s decision.

- [ ] **Review the approval card’s 12-row budget (D7).** At 80×24 the
  controls and command facts used 13–15 rows in PR #103 and 13–18 in PR #101
  Report B. The reported false “Review unavailable” message was refuted.
  Verify the critical actions in [unit 6](phases/mvp-12/reviews-and-questions.md).
  Decide whether to cap the facts or revise the budget. *(medium)*

- [ ] **Review `plainTextRefusal` for conjunct scripts.** Under ICU 78,
  `ask_user` can refuse ordinary Hindi words such as `स्वास्थ्य` and `राष्ट्रीय`,
  as well as Bengali and Khmer text. Review the shared core rule in units 1
  and 6.4. Test combining marks and invisible controls before deciding
  whether to change the grapheme limit. *(MVP-11 unit 9 and PR #103)*

### Reviews and permissions

- [ ] **Complete a parked input gate from Home.** [Unit 6.3](phases/mvp-12/reviews-and-questions.md)
  owns the missing text field. Test explicit submission, refusal, pasted text and
  stale decisions. *(MVP-8 step 5)*

- [ ] **Explain effective access across permission sources.** Track the
  project, session and outbound access summary in [MVP-12 unit 7](phases/mvp-12/access.md#72-permissions-as-an-answer).

- [ ] **Withdraw a remembered local MCP program approval (U01-2).**
  [Unit 8](phases/mvp-12/mcp.md) owns the user action. The [consent store](../../apps/cli/src/engine/mcp-consent.ts)
  has `appendRevocation` with no production caller. Test digest identity,
  concurrent reapproval and failed writes independently of attachment
  withdrawal and network credentials. *(PR #102, low to medium)*

## Qualification and release preparation

Keep each qualification separate. Passing one profile does not qualify the others.

### Web production checks

- [ ] **Qualify unattended personal search for production.** Verify native
  noninteractive keychain behavior, service terms, billing and withdrawal
  on installed builds under the [profile gates](phases/mvp-7/results.md#what-remains-to-qualify).

### MVP-5 Unit 8 platform activation

- [ ] **Qualify the remaining OS profiles individually.** [ADR-0184](../decisions/0184-enable-the-first-managed-node-confinement-profiles.md) and
  [ADR-0189](../decisions/0189-enable-the-first-current-project-node-confinement-profile.md) enabled selected macOS profiles. Keep the rest of the
  [platform matrix](phases/mvp-5/unit-8-os-confinement.md#31-phase-0--the-spike)
  open under [ADR-0175](../decisions/0175-automatic-confinement-is-qualified-by-macos-profile.md) for macOS and [ADR-0168](../decisions/0168-mvp-5-closes-confinement-with-platforms-unavailable.md) for Linux.
  Record containment, lifecycle, compatibility, timing, three same-tree
  repetitions and any conditional ruling in the [activation record](phases/mvp-5/implementation-log.md#u8-activation-evidence).

### Provider conformance

- [ ] **Obtain live provider evidence when CI keys are available (D37).**
  The [catalog workflow](../../.github/workflows/models-catalog.yml) already
  schedules conformance checks. [Job 153107554067](https://github.com/HodeTech/Relavium/runs/153107554067)
  passed 556 tests and skipped nine. Anthropic, OpenAI and Gemini live checks
  lacked keys. Record which providers actually ran before closing the
  [conformance](../../packages/llm/src/conformance) obligation.

### Website installer lifecycle scripts

- [ ] **PR #108 · Sonar `shell:S6505`** — Website and CLI packaging owners.
  The [final PR analysis](https://github.com/HodeTech/Relavium/runs/153217651532)
  and [merge analysis](https://github.com/HodeTech/Relavium/runs/153219039580)
  reported security rating C against required A for [the Bash installer](../../site/install.sh).
  Its standard global npm install permits dependency lifecycle scripts to run
  as the installing user. On 2026-12-16 the maintainer accepted that risk for
  the current site publication and requested open tracking. The finding
  remains [open on main in Sonar](https://sonarcloud.io/project/issues?id=HodeTech_Relavium&branch=main&issues=AaJ9mkBDbpwonfn7gHga).
  No exclusion or gate change was applied.

  On 2026-12-17 the [PR #109 merge analysis](https://github.com/HodeTech/Relavium/runs/154479554501)
  again rated security C on `main`. Sonar listed this same issue at
  `site/install.sh` line 13 as the only open vulnerability in its new-code
  period. The installer was unchanged between `6d7f4c291` and `24d861616`.

  In a disposable home on macOS arm64 with Node 22.23.1, install
  `relavium@0.1.1` locally using pnpm with `--ignore-scripts` and no
  side-effects cache. The version command passed. Running the
  [first example](../../site/hello.relavium.yaml) failed when opening run
  history because `better-sqlite3@12.11.1` lacked its native binding.
  This control isolates the effect of disabling scripts. It does not
  exercise a global npm installation.

  Verify a narrower installation path against the
  [native driver requirement](../decisions/0067-node-supported-floor-22-reaffirm-better-sqlite3.md).
  Include an unexpected dependency hook that must stay inert, a successful
  keyless run, history access and a failing installation that returns a
  nonzero exit. Check clean supported hosts, the website command, both
  manual editions and the Sonar result before closing.

## MVP-10 · v0.2.0

Collect terminal evidence and update the release notes before publishing.

### Terminal qualification

- [ ] **Complete the [popup spike matrix](phases/mvp-11/spike/README.md).**
  Cover Windows Terminal, iTerm2, SSH, inline use in VS Code and Terminal.app,
  ambiguous-width settings, focus and stale legends after resize. The maintainer
  accepted the missing Windows row for the first-run secret popup on 2026-11-24.
  Record each result under [ADR-0148](../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §9 and apply its docked fallback if needed.

- [ ] **Run the [MVP-11 Windows checks](phases/mvp-11/implementation-log.md).**
  Cover synchronized updates (`ESC[?2026h`), held keys, card lockouts,
  `r`, the picker and tinted selection with colour enabled.

- [ ] **Complete MVP-8 runbook rows 1–38.** Record real Windows Terminal
  and legacy console results separately from CI. *(PR #102)*

- [ ] **Run the usability protocol in §2.5 B.** The [close-out evidence](phases/mvp-11/closeout-evidence.md)
  covers the automated checks. The manual round needs the maintainer and three
  to five volunteer developers. *(MVP-11 close-out)*

- [ ] **Check approval keys on real terminals.** Carry the PR #99 security
  follow-up through MVP-12 units 6 and 11 to the release matrix. Check
  `Ctrl+G` followed by `Enter`, held keys, intercepted chords, `modifyOtherKeys`
  and bracketed paste in VS Code, tmux and Windows Terminal. Check look-alike
  answer tokens and the refusal wording separately. [ADR-0115](../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md) already
  resolved `Esc` in the reason box. *(low, terminal evidence owed before v0.2.0)*

### Release notes

- [ ] **Complete the [CLI changelog](../../apps/cli/CHANGELOG.md) for v0.2.0.**
  Reconcile the existing Unreleased section with the merged MVP-3, MVP-4
  and MVP-8 changes and subsequent work on `main`.
  Include the two user-facing changes below. *(MVP-11 close-out, D59)*

- [ ] **Tell users to finish or cancel 0.1.x runs before upgrading.**
  `relavium@0.1.1` takes no run lease. When a newer version reconciles
  the same operator home, `run`, `gate`, `budget resume` or opening Home can
  settle the older run as crashed. The one-minute grace period in [ADR-0079](../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md) §3
  leaves longer runs exposed. See [active downgrade execution](../reference/shared-core/database-schema.md).
  *(MVP-1 1b, liveness-1, low, release note required)*

- [ ] **Explain the preflight exit change (E8, MVP-A23).** Unsupported grants
  can now cause `relavium run` to refuse a workflow before execution with
  exit `2`, where earlier versions could fail at first use with exit `1` or
  complete without calling the tool. Verify `http_request`, `web_search`,
  `read_clipboard` and `notify` against the release profiles before listing
  examples in the changelog. *(PR #97, low)*

## Earlier review links

Older decisions and phase records link here. Use the review name for the remaining backlog or the last column for the evidence behind closed findings.

| Source | Planned work | Closed findings |
|---|---|---|
| <a id="pr-95-independent-review--unactioned-findings-2026-10-18"></a>[PR #95 review](deferred-tasks-parked.md#pr-95-independent-review--unactioned-findings-2026-10-18) | — | [History](deferred-tasks-history.md#pr-95-independent-review--unactioned-findings-2026-10-18--closed-entries) |
| <a id="native-file-identity-on-windows--approved-increment-2026-10-24"></a>[Windows file identity](deferred-tasks-parked.md#native-file-identity-on-windows--approved-increment-2026-10-24) | — | [History](deferred-tasks-history.md#native-file-identity-on-windows--approved-increment-2026-10-24--december-sweep) |
| <a id="wave-3-approved-later-wave-ownership--2026-10-16"></a>[Wave 3 ownership](deferred-tasks-parked.md#wave-3-approved-later-wave-ownership--2026-10-16) | — | [History](deferred-tasks-history.md#wave-3-approved-later-wave-ownership--2026-10-16--closed-entries) |
| <a id="phase-265-w6-residuals--cr-64-adr-0094-2026-09-02"></a>[CR-64 and agent references](deferred-tasks-parked.md#phase-265-w6-residuals--cr-64-adr-0094-2026-09-02) | — | [History](deferred-tasks-history.md#phase-265-w6-residuals--cr-64-adr-0094-2026-09-02--december-sweep) |
| <a id="mvp-3b-mvp-3c-mvp-3d-and-the-pr-99-reviews-2026-11-16-to-2026-11-18"></a>[PR #99 and MVP-3](deferred-tasks-parked.md#mvp-3b-mvp-3c-mvp-3d-and-the-pr-99-reviews-2026-11-16-to-2026-11-18) | [Keys](#terminal-qualification) | [History](deferred-tasks-history.md#mvp-3b-mvp-3c-mvp-3d-and-the-pr-99-reviews-2026-11-16-to-2026-11-18--december-sweep) · [Native review](deferred-tasks-history.md#native-adapter-review) |
| <a id="pr-99-merge-ci-observations-2026-11-18"></a>[PR #99 CI](deferred-tasks-parked.md#pr-99-merge-ci-observations-2026-11-18) | — | [History](deferred-tasks-history.md#pr-99-merge-ci-observations-2026-11-18--december-sweep) |
| <a id="mvp-4-step-2-follow-ups-2026-11-19"></a>[MVP-4 step 2](deferred-tasks-parked.md#mvp-4-step-2-follow-ups-2026-11-19) | — | — |
| <a id="pr-101-review-2026-11-21--findings-answered-refuted-and-deferred"></a>[PR #101](deferred-tasks-parked.md#pr-101-review-2026-11-21--findings-answered-refuted-and-deferred) | — | [History](deferred-tasks-history.md#pr-101-report-a--december-sweep) · [Command review](deferred-tasks-history.md#command-and-output-masking) |
| <a id="closed-by-the-pr-101-fix-increment-and-what-its-own-review-round-left-open"></a>[PR #101 corrections](deferred-tasks-parked.md#closed-by-the-pr-101-fix-increment-and-what-its-own-review-round-left-open) | — | [History](deferred-tasks-history.md#closed-by-the-pr-101-fix-increment-and-what-its-own-review-round-left-open--december-sweep) · [Command review](deferred-tasks-history.md#command-and-output-masking) |
| <a id="sonarcloud-gate-on-pr-101-2026-11-21"></a>[PR #101 SonarCloud gate](deferred-tasks-parked.md#sonarcloud-gate-on-pr-101-2026-11-21) | — | [History](deferred-tasks-history.md#sonarcloud-gate-on-pr-101-2026-11-21--december-sweep) |
| <a id="mvp-8-step-1-review-2026-11-22--the-lows-left-open-on-purpose"></a>[MVP-8 step 1](deferred-tasks-parked.md#mvp-8-step-1-review-2026-11-22--the-lows-left-open-on-purpose) | — | [History](deferred-tasks-history.md#mvp-8-step-1-review-2026-11-22--the-lows-left-open-on-purpose--december-sweep) |
| <a id="mvp-8-step-2-review-2026-11-22--the-lows-left-open-on-purpose"></a>[MVP-8 step 2](deferred-tasks-parked.md#mvp-8-step-2-review-2026-11-22--the-lows-left-open-on-purpose) | — | [History](deferred-tasks-history.md#mvp-8-step-2-review-2026-11-22--the-lows-left-open-on-purpose--december-sweep) |
| <a id="mvp-8-step-3-review-2026-11-23--the-lows-left-open-on-purpose"></a>[MVP-8 step 3](deferred-tasks-parked.md#mvp-8-step-3-review-2026-11-23--the-lows-left-open-on-purpose) | — | [History](deferred-tasks-history.md#mvp-8-step-3-review-2026-11-23--the-lows-left-open-on-purpose--december-sweep) |
| <a id="mvp-8-step-4-review-2026-11-23--round-1-closed-by-the-fixes-and-what-is-left-open"></a>[MVP-8 step 4](deferred-tasks-parked.md#mvp-8-step-4-review-2026-11-23--round-1-closed-by-the-fixes-and-what-is-left-open) | — | [History](deferred-tasks-history.md#mvp-8-step-4-review-2026-11-23--round-1-closed-by-the-fixes-and-what-is-left-open--december-sweep) |
| <a id="mvp-8-step-5-review-2026-11-23--what-the-reviews-closed-and-what-is-left-open"></a>[MVP-8 step 5](deferred-tasks-parked.md#mvp-8-step-5-review-2026-11-23--what-the-reviews-closed-and-what-is-left-open) | [Input gate](#reviews-and-permissions) | [History](deferred-tasks-history.md#mvp-8-step-5-review-2026-11-23--what-the-reviews-closed-and-what-is-left-open--december-sweep) |
| <a id="pr-102-review-2026-11-24--findings-answered-refuted-and-deferred"></a>[PR #102](deferred-tasks-parked.md#pr-102-review-2026-11-24--findings-answered-refuted-and-deferred) | [MCP consent](#reviews-and-permissions) | [History](deferred-tasks-history.md#pr-102-decisions-and-catalog-limits--december-sweep) |
| <a id="mvp-11-pr-103-review-follow-ups-2026-11-28"></a>[MVP-11 and PR #103](deferred-tasks-parked.md#mvp-11-pr-103-review-follow-ups-2026-11-28) | [Layout and input](#layout-and-input) | [History](deferred-tasks-history.md#mvp-11-pr-103-review-follow-ups-2026-11-28--december-sweep) |
