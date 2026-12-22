# Release, upgrade and usability evidence

- **Target** Development `fb1663642116f873aeeecfacd8d7caa7ee9f5b2f`, 2026-12-20
- **Contract** [R01–R12](cases.md#r--release-engineering-usability-and-documentation) · [M3.5](../../../roadmap/current.md) · [Verification protocol](../../../roadmap/phases/mvp-12/verification.md)
- **Environment** macOS 27.0.1 arm64, pnpm 9.12.3, default Node 22.23.1. Additional macOS runtimes were checked against their published SHA-256 digests. The gate used a local single-branch clone of the recorded revision with a frozen offline install. Native builds used separate source archives. The agent tests used temporary operator profiles.

## Execution ledger

| ID | Result | Observation and remaining work |
|---|---|---|
| R01 | PASS | Seven workspaces rebuilt with zero cache hits. All 72 canonical command paths and three legacy aliases returned matching usage, code 0 and empty stderr on --help. Bare piped input or output, CI=true and bare --json produced usage. PTYs with CI=false and CI=0 showed the first sample. Unknown command, unknown option and missing run operand returned 2 on stderr. See [entry and exit controls](terminal.md) and the [complete command sweep](commands.md). |
| R02 | FAIL | Package smoke and private map controls both exited 1 with INCOMPLETE. An independent source mismatch also failed the preflight and all three associated verification shards. See [F06](findings.md#f06--three-export-controls-no-longer-match-the-current-implementation) and the [local gate](#engineering-gate). |
| R03 | BLOCKED | The development manifest, --version and [changelog](../../../../apps/cli/CHANGELOG.md) still identify 0.1.1 as published. The [policy](../../../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md) remains Proposed. No eight-target inventory, tagged candidate, exact-revision hosted CI or signed release evidence was available. |
| R04 | PASS | A real 0.1.1 source build created a populated profile using a test keyring and simulated model. A profile copy upgraded once and reopened in fresh processes without losing prior records. An older reader opened another copy successfully. [Upgrade detail](#upgrade-and-readback). |
| R05 | BLOCKED | The one-target contribution build cannot be packed. Fresh consumer installation, native write, chat and removal with one verified archive remain open for all [required consumers](../../../reference/cli/packaging.md). |
| R06 | PASS | Both manual editions and generated web guide matched. Headless browser checks covered in-page links, translated search, keyboard focus, mobile layout and validated examples. [Website evidence](#manuals-and-public-site). |
| R07 | PASS | The local site completed simulated approval and rejection, exchanged the writer model, retained it across language changes and downloaded matching YAML. Clipboard failure selected the full command for manual copy. No-JavaScript fallback remained visible. Published and development behaviour are distinguished. Installer distribution still needs R05. |
| R08 | PARTIAL | Three local arm64 adapter profiles passed. [Terminal evidence](terminal.md) covers macOS PTYs and tmux. Missing evidence includes Windows, x64, target-specific physical terminals, native keychain prompts and the complete [macOS metadata trial](../../../runbooks/verify-macos-write-metadata.md). |
| R09 | BLOCKED | Zero participant trials. All 18 [participant tasks](../../../roadmap/phases/mvp-12/verification.md#participant-protocol) remain open for at least five first-time participants per task, including assistive technology. No human time, comprehension or success rate can be inferred. |
| R10 | PARTIAL | [Timing measurements](#timing) cover a fixed Home startup, key feedback and idle display. The complete performance protocol includes real token arrivals, long history, full Activity, full tools, process contention and resource measurements. |
| R11 | BLOCKED | No live three-provider or production Web service trial. The [local model trials](local-model.md) used a single model offline. Run the fixed multilingual corpus on a single approved route, measure source quality, availability, latency and account charges, then run the real three-provider manual journey. See [controlled results and historical gaps](web.md#production-evidence-still-required). |
| R12 | BLOCKED | D64 sign-off, separate security sitting where required, promotion, rollback rehearsal and final acceptance still need named approvers for the actual release build. No prior release or merged branch is used as sign-off. |

## Engineering gate

Use `pnpm install --offline --frozen-lockfile` followed by `pnpm gate --profile fast --keep-going --with-ci-owned --out <external-directory>` on a fresh copy. This runs the workspace checks, replays tests under CI environment flags and includes enforced coverage. Captured outcomes below count repeat executions separately. See [local runner](../../../../tools/ci/local-gate.mjs) and [CI](../../../../.github/workflows/ci.yml).

| Workspace | Passed on Node 22.23.1 | Skipped | Passing files |
|---|---:|---:|---:|
| Shared | 2,141 | 1 | 75 |
| LLM | 3,140 | 11 | 86 |
| Engine | 6,910 | 1 | 234 |
| Database | 1,608 | 0 | 110 |
| MCP | 376 | 0 | 20 |
| Authoring | 59 | 0 | 5 |
| CLI | 38,155 | 85 | 1,456 |
| **Total** | **52,389** | **98** | **1,986** |

Nine additional CLI files were skipped. Workspace lint and type checks succeeded. The two CI-owned checks require [a complete inventory](../../../../tools/native-fs/assets.mjs#L183). The local CLI reports development-current with aarch64-apple-darwin only. The same failure in two commands is one missing prerequisite. Separate profiles cannot be combined into a release outside the approved process.

### Full gate disposition

The initial local gate ran from 19:56:28 to 20:50:34 TRT. It returned 1. Of 29 steps, 22 passed and seven failed. Each number below counts steps, including individual shards. The failures have three distinct explanations.

| Steps | Passed | Failed | Observation |
|---|---:|---:|---|
| Isolation, workspace, database sync, tool types and lint, build and format, catalog, dependency fences and bundle closure | 10 | 0 | Fresh workspace passed. |
| Complete package and map controls | 0 | 2 | Both require an eight-target native inventory and stopped at INCOMPLETE. |
| Bootstrap, CLI, media, overflow and budget smoke | 5 | 0 | Source-based controls passed. |
| Acceptance tools and three export-related shards | 0 | 4 | [F06](findings.md#f06--three-export-controls-no-longer-match-the-current-implementation). The preflight and all three shards stop at stale source matches. No evidence for those omitted checks. |
| Reviewer evaluation | 1 | 0 | 21 tests passed. |
| Forced CI-environment workspace tests | 0 | 1 | One archive interaction assertion failed under load. See the separate repeat record. |
| Wire, three filesystem groups and usage | 5 | 0 | All passed. The permanent usage workload passed 655 cases. |
| Enforced shared-package coverage | 1 | 0 | Passed both required thresholds. |

### Release admission

A locally simulated push environment with GITHUB_REF set to refs/tags/v0.2.0 gave exit 1 from `node tools/cli-package/native-release-admission.mjs` as expected. The [release workflow](../../../../.github/workflows/release.yml) separately retains its publish guard. No tag, release, upload or secret operation occurred. No hosted push or pull request run was returned for this exact development revision. Branch protection, v* controls, 2FA, provenance, deployment approval and publish credential scope remain unverified. The release owner must record these, the accepted policy, the Node 22 minimum in versioned release notes, a clean same-artifact consumer matrix, guard approval and rollback instructions before promotion.

## Upgrade and readback

1. Build tag v0.1.1 (`a852ef853`) with its own frozen lockfile. Create a private operator directory with preferences, project settings, a registered provider backed by a synthetic presence flag, one successful downloaded hello workflow, one user turn and its reply. Confirm five migrations, eight run events, two messages, one provider and one model call.
2. Copy the profile and use the candidate to list chats, read the run log and list the provider. Repeat in fresh processes. SQLite applied 66 migrations in total. Integrity returned ok with no foreign key errors. History mode was 0600. Configuration was unchanged. All old chat-list fields matched, additional usage metadata appeared and all eight events matched the old log. Removing and resetting the fixture credential changed keySet from true to false and back. The synthetic value was absent from history.
3. A new candidate process resumed the same ID and accepted /exit with code 4, context loaded and canceled. The fixture still counted one total request. On a separate copy of the migrated profile the old CLI returned the original chat-list and log. Its older list does not support --runs. Keep a backup for rollback. These controls prove readback of the seeded history only. They do not establish arbitrary downgrade writes or physical credential migration.

## Native profiles

Run `node tools/native-fs/build.mjs --verify-profile` from an archive of the candidate using Rust 1.98.0 and Node 22.0.0. The Linux runs used cached arm64 baseline images, no external network, a read-only source copy and a private target under an unprivileged user. Each receipt reported protocol 1 and source hash prefix 1946f2d2db. Counts below are the exact validated populations, including separately declared ignored fixtures.

| Target | Runtime | Rust passed | Rust ignored | Node lifecycle cases |
|---|---|---:|---:|---:|
| aarch64-apple-darwin | macOS 27.0.1 | 86 | 5 | 13 |
| aarch64-unknown-linux-gnu | glibc 2.28 | 54 | 6 | 13 |
| aarch64-unknown-linux-musl | musl 1.2.5 | 54 | 6 | 13 |

Each build reported development-current. Windows arm64 and x64, macOS x64 and Linux x64 GNU and musl remain open. All 68 [Windows rows](inventory.md#windows-and-cross-platform-checks) and the additional Settings checks are blocked pending real Windows terminals. On macOS the source-built CLI also returned 0.1.1, initialized a project, ran hello with Ada and 3, produced Ada and 6 and listed the completed run under Node 22.0.0 and 22.13.0.

## Manuals and public site

- `python3 -B tools/website/build-docs.py --check` verified 300,337 bytes. Strict type checking of workflow.js, script.js and docs.js passed. Installer, packaging and receiver tests passed 7, 4 and 14 cases using local fixtures.
- [Website smoke](../../../../tools/website/smoke.mjs) passed against a loopback server in Chrome for Testing. It checked six languages, 18 generated templates, reduced motion, approval, rejection, a Gemini writer change, 404 recovery and download contents. Core parsed and planned the examples. The README, embedded and downloadable sample matched the manual. Guide search, both diagnostic editions, phone layout and article visibility without scripts passed. A blocked autofocus notice on the diagnose-mode fragment did not fail focus assertions.
- A second local run with Chrome for Testing 152.0.7977.75 inspected Home without scripts and found visible fallback, installation text and sample download. A test clipboard received exactly both displayed package commands, the Bash installer command and the full Ada sample command. Rejecting each write selected the same text and showed manual copy advice. Page width exceeded the viewport in zero of 30 checks across en, tr, de, fr, ar, zh at widths 320, 375, 768, 1024 and 1440. This headless session logged display-link warnings. No command was executed from the page. The [installer lifecycle issue](../../../roadmap/deferred-tasks.md#website-installer-lifecycle-scripts) still needs release-owner disposition.

## Timing

Compare PR #109 (`24d861616`) with this development build using the same Node version and machine. Alternate execution order in each of 30 pairs. Create a fresh keyless, setup-skipped home and an 80×24 no-colour PTY for every trial. Use monotonic elapsed time from spawn to the first visible No provider text. Allow the terminal to settle for 260 ms, type x and measure to its rendered echo. Remove it and exit normally. A separate inline trace per build measures ten idle seconds. These are process-level indicators. Screen painting and speech are outside this measurement.

Each cell below is median / p95 / maximum in milliseconds. Each row has 30 trials per revision, nearest-rank p95 and zero missing observations. The loaded series overlapped builds and workspace tests. The second series ran after these suites and local inference exited, with the usage controls still running. Neither condition represents an unloaded laboratory.

| Measurement | PR #109 | Candidate | Change in p95 |
|---|---:|---:|---:|
| Startup under load | 1,384.46 / 1,712.24 / 1,738.32 | 1,368.17 / 2,199.46 / 2,793.20 | +487.22 |
| Key echo under load | 7.23 / 12.56 / 12.74 | 8.22 / 11.95 / 41.95 | −0.61 |
| Startup under lighter load | 565.97 / 572.90 / 576.69 | 579.17 / 593.59 / 594.05 | +20.69 |
| Key echo under lighter load | 4.09 / 4.29 / 4.31 | 4.32 / 6.48 / 7.72 | +2.19 |
| Bracketed paste echo | 1.98 / 2.07 / 2.13 | 1.84 / 2.32 / 4.01 | +0.25 |
| First Help opening | 17.07 / 17.71 / 18.54 | 27.38 / 29.08 / 45.27 | +11.37 |
| Repeated Help opening | 3.36 / 5.37 / 5.53 | 3.65 / 5.68 / 6.02 | +0.31 |
| Repeated Esc to Home | 23.03 / 23.71 / 23.77 | 44.48 / 45.59 / 45.87 | +21.88 |

The second series also timed a single eleven-character bracketed paste to its visible string. After clearing the draft, type /help and time Enter to the visible Keys section. Median bytes read through the matching frame were 1,377 versus 1,226 for paste and 1,722 versus 1,663 for Help. Median process resident size shortly after Help was 230,816 versus 237,960 KiB from ps. The four ten-second inline traces across the two revisions and two series produced zero idle bytes. All measured startup processes exited 0.

**Performance watch.** Startup p95 rose 28.5% under load but 3.6% on the second series. The large tail change did not reproduce at the same magnitude. The relative key and paste p95 changes under lighter load were above 10% but small in absolute time. All measured local interactions stayed within 100 ms. That feedback target does not cover process startup.

To separate first-open work from repeated use, keep one process per revision, discard one warm-up and alternate 30 open/close pairs. First-open overhead largely disappeared on later openings. Repeated Esc took about 22 ms longer. This is consistent with the candidate's [Home input filter](../../../../apps/cli/src/home/drive-home.tsx#L3741) waiting [20 ms for a lone escape](../../../../apps/cli/src/render/tui/legacy-mouse.ts#L75). It is an association, not an isolated causal test. The terminal owner should measure the same controls in physical terminals and profile first-open rendering before changing input handling. Preserve protection for incomplete mouse and paste sequences.

## Linux source build

On a separate network-isolated Linux arm64 container, Node 22.23.2 and pnpm 9.12.3 installed the current archived tree with its own frozen lockfile and local package cache. The offline store lacked the optional Linux Turbo binary. The initial orchestration attempt was stopped. Building dependency workspaces directly with `pnpm --filter 'relavium...' --workspace-concurrency=2 run build` succeeded. Version, init, hello, run history, provider list and an empty MCP list were exercised. Hello returned the same Ada and 6. In both 80×24 renderers the unavailable OS store was reported explicitly, the draft echoed and /exit returned 0. An inline ten-second idle trace emitted zero bytes. A macOS-specific startup marker was absent, and the cursor split the next placeholder probe. Exclude these traces from startup timings.

With no outside network the local HTTP fixture accepted exactly one explicit chat request and one subsequent implicit chat request. Saving a project default twice and user default twice succeeded in fresh processes. Disabling the provider then returned 2 on selection with no request. This is a useful [F01 control](findings.md#f01--a-working-local-model-cannot-be-saved-as-the-default-on-macos). It does not qualify the installed product.

## Repeated runs under load

- The Node 22.13.0 floor check initially finished 2,541 CLI assertions with five skips, then Vitest timed out reporting onTaskUpdate and the job exited 1. A retry of `pnpm test:node-floor` with the same settings returned 0. Its five groups passed 2,541, 73, 211, 135 and 3 tests, or 2,963 total, with five skipped.
- Under CI=true and GITHUB_ACTIONS=true the forced Node 22.23.1 replay passed 52,387 and skipped 99. One [archive check](../../../../apps/cli/src/home/history-maintenance-hosts.test.ts#L43) observed no armed chord. A retry in the wrong dependency tree could not load the Node 24 SQLite binary under Node 22. That fixture was discarded. In the matching tree both tests passed in each of three isolated invocations with the same CI flags. These six checks established only the isolated file result.
- On Node 24.24.0, `pnpm ci:workspaces` passed lint and types, then passed 52,388 tests with 98 skipped. One [streaming signal test](../../../../apps/cli/src/commands/chat.test.ts#L437) did not see the initial token in time. A forced build succeeded in all seven workspaces. The three signal cases then passed in five isolated repetitions and all 229 cases in that file passed together. A second workspace run overlapped the CI replay and reported the three signal failures plus a recording-retention failure. It was interrupted to reduce machine load. It has no full-suite result. Both files then passed all 242 tests with a single worker. A further clean CLI run on Node 24.24.0 with `pnpm --dir apps/cli exec vitest run --minWorkers=1 --maxWorkers=8` passed 38,155 tests in 1,456 files in 651.43 seconds. It skipped 85 tests and nine files. Preserve these observations as timing and repeatability risks.

### Clean CI-environment replay

A separate frozen local clone of the same head ran `pnpm gate --only workspace-tests-ci-env --out <external-directory>` from 20:50:34 to 21:00:27 TRT. It returned 0 in 593 seconds, with no concurrent Node 24 suite. All seven workspaces passed. Across 1,986 passing files, 52,388 tests passed and 99 were skipped. The CLI contributed 38,154 passes and 86 skips, with nine skipped files. Both archive assertions passed in 1.66 seconds. Local terminal trials continued during this replay. The initial failure did not recur. Its cause has not been isolated. This selected retry changes neither the historical 22/29 result nor the unresolved package and export failures.

## Coverage by package

The enforced run completed in 647 seconds with 530 files, 14,234 passes and 13 skipped tests. These are shared-package tests already included in the workspace count. Recompute from the run's LCOV records by summing LH, LF, BRH and BRF for every source file under each package, including nested directories, then divide totals. Percentages follow the reporter's two-decimal truncation. The [configuration](../../../../vitest.config.ts#L128) and [enforced run](../../../../tools/coverage-gate/run.mjs) apply required minima to LLM and MCP. CLI files are outside this coverage run.

| Package | Lines hit / total | Branches hit / total | Gate |
|---|---:|---:|---|
| authoring | 710/758 (93.66%) | 284/336 (84.52%) | Reported |
| core | 27,747/29,002 (95.67%) | 12,312/13,305 (92.53%) | Reported |
| db | 15,851/17,631 (89.90%) | 5,058/5,585 (90.56%) | Reported |
| llm | 17,263/17,923 (96.31%) | 6,428/6,971 (92.21%) | 90% both |
| mcp | 2,739/2,813 (97.36%) | 1,223/1,315 (93.00%) | 90% both |
| shared | 12,959/13,930 (93.02%) | 4,577/5,133 (89.16%) | Reported |
| All | 77,269/82,057 (94.16%) | 29,882/32,645 (91.53%) | Reported |
