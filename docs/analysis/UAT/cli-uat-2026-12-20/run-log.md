# CLI acceptance execution log

[Plan](plan.md) · [Cases](cases.md) · [Inventory](inventory.md)

## 2026-12-20 · Plan accepted for local execution

Three independent plan reviews completed before UAT. No product change. Development head fb1663642116f873aeeecfacd8d7caa7ee9f5b2f. macOS 27.0.1 arm64, Node 22.23.1, pnpm 9.12.3. The two deployment runbook edits and untracked test workflow and Caddy file existed on arrival. All 83 cases start open. Resume from each individual ledger and keep evidence levels separate.

## Local execution in progress

- Seven workspaces built with `pnpm turbo run build --force` (no cache hits). The unchanged Git revision was copied outside the project and installed from the locked offline pnpm store for `pnpm gate --profile fast --keep-going --with-ci-owned`. The reviewers have started W, T and C in separate disposable projects.
- All 75 help invocations matched their paths, exit 0 and empty stderr. With only stdin or stdout piped, CI=true or bare JSON, the entry displayed usage. With CI=false or 0 on an 80×24 PTY the sample picker appeared. The harness stopped those two processes after observation. An initial PTY teardown timed out, so exit behaviour needs separate T16 evidence.
- `python3 -B tools/website/build-docs.py --check` verified 300,337 bytes. Installer, packaging and receiver fixtures passed 7, 4 and 14 tests. Site script typecheck passed. Chrome for Testing 161.0.8219.4 headless passed the loopback smoke for six languages and 18 templates. It logged one blocked autofocus on fragment navigation. The existing smoke assertions passed.
- The local policy check with a simulated push event for v0.2.0 returned 1 because ADR-0121 remains Proposed. No tag or external workflow was created.
- Independently reproduced the sample issue in a second temporary home. Without either input the public YAML exits 0 with undefined greeting target and null count. Supplying only one fixes only its field. With Ada and 3 it gives Ada and 6. A disposable copy marking both inputs required exits 2 before execution if omitted.

## Independent model, migration and server checks

- Built both PR #109 at 24d861616 and tag v0.1.1 at a852ef853 from local Git archives with their own frozen offline dependencies. Generated a run, session, provider registration and preferences using the older CLI. After migration the journal increased from 5 to 66 entries. The original 8 events matched, including ID and output. The session identity was unchanged with added usage metadata. Integrity passed, no foreign key errors, history mode 0600 and configuration unchanged. Repeated twice. A legacy reader saw the session on a separate copy. Its older list lacks --runs.
- Independent local receiver on a transient loopback port reproduced a failure to set the default for an approved streaming local model, user and project. The explicit one-shot succeeded with and without route. Two discovery reads, one probe and two streaming requests reached the fixture. The first test receiver did not support chunked upload. Its failed attempts are excluded.
- Registering a synthetic stdio program and listing from two projects made zero starts. Unapproved test exited 2. Approved discovery saw all 12 tools with exactly one process and no tool invocation. The next unapproved test, disabled server and changed declaration all refused. Reusing a stale revision failed, then a fresh enable succeeded. Removal left no registration. Offline transport changes accepted HTTP, SSE and explicitly local WebSocket and refused remote WebSocket.

## 20:15 TRT · Acceptance and engineering checks

- A new process with and without native adapter initialization changed the default command from failure to success and back for both scopes. Explicit and inherited successful conversations reached the intended local recipient once each. A disabled provider stayed disabled. See [F01](findings.md).
- A separate process confirmed F02 with a held 8.5-second request. The run was active, the retry reported a stopped run and the owner dispatched only once. A terminal output tap independently confirmed the repeated decision announcement in F05.
- The signed catalog update, pin, export and clean import verified 138 entries. Malformed input did not disturb the selected release. Two interactive MCP discovery runs covered cancel and select. Only the selected two tools appeared in the first project. Detach and stale revision controls left zero attachments and zero tool calls.
- The Node 22.23.1 workspace gate passed 52,389 tests with 98 skipped. Package smoke and map controls each stopped with INCOMPLETE. The local inventory covers one of eight release targets. The separate Node 22.13.0 compatibility check first passed 2,541 CLI tests with five skips, then exited 1 on a worker reporting timeout under load. Preserve that run and retry when quiet. Node 24 and the remaining gate checks continue independently.
- First matched 30-pair performance comparison under parallel build and test load recorded zero missing responses and zero idle inline bytes in two ten-second samples. Startup tail latency requires a quieter repeat.

## 20:24 TRT · Cross-platform and regression checkpoint

- Node 22.0.0 verified three native profiles with the same source digest. The Linux GNU and musl profiles ran in isolated arm64 containers. A separate offline Linux source build needed pnpm's workspace build because its optional Turbo executable was absent. The local default control succeeded in both scopes on Linux. Its unavailable keychain prompt, key echoes, idle bytes and exits were checked independently.
- First Node 24 pass failed one streaming-signal assertion. All three signals passed together five times and all 229 tests in the same file passed. Full workspace retry in progress. Node 24 forced build passed 7/7.
- Node 22 gate passed startup, CLI, media, overflow and budget smoke. The acceptance tools passed 1,239 tests and failed one on three changed export controls. Isolated replay yielded the same failure. See [F06](findings.md). A further forced CI-environment suite is running.
- Hosted and standalone empty-turn behaviour was independently reproduced through two different adapters. The one-shot command reports empty output. Interactive chat counts the turn silently. Separate controls confirmed receipt of the next answer and one send per explicit submission. Logged as F07.
- An extended [recording trial](diagnostics.md) passed controlled rotation, retention, concurrent stop and data checks. The [Web ledger](web.md) has 24 dispositions. [Authoring](authoring.md) now includes private drafts, revision and the 64/65 reference boundary. A standalone adapter replay identified all 11 skips. The [connection ledger](integrations.md) records the 16 provider journeys separately.

## 20:27 TRT · Additional terminal paths

- Reconciled 87 long option spellings with the full executable help. Of these 85 are visible. Two future price options independently returned 2 as specified. The inventory also includes five short aliases. The active price input and output options were accepted.
- A second Home harness reproduced F09 in offline YAML validation. Agent and workflow creation and model switching are under repeat testing for unexpected termination. A terminal sweep initially retained the help popup. Those later keys are excluded. Fresh-process trials are replacing the affected rows.
- Node 24's second concurrent workspace run has a different failure in recording retention under shared load. Preserve both full reports and confirm any affected suites with lower concurrency before closing.

## 20:35 TRT · Completed interactive sweeps and evidence review

- All 89 slash placements reached their target in separate controls. In both chat hosts the model picker made one GET to /v1/models. Isolated editor files were mode 0600 and removed. The OSC 52 transcript and answer bytes were captured inside a detached terminal. Two additional sessions confirmed the text and failure marks between successive tool calls. See [command evidence](commands.md).
- Both authorship and perspectives can end standalone chat with 13. In the generated draft trial three delays reproduced on simulated OpenAI, and the matched Anthropic controls all exited 4. Three workflow histories retained session identities and resumed with 4. The command and device [withdrawal trials](permissions.md) passed, including the absent-confinement case.
- Independent audit reconciled 83 unique rows and flagged precision issues in option counts, missing provider IDs, route scope and draft-only exit semantics. A new provider trial verified missing IDs, disabled and removed listings, and repeated removal. The inventory now distinguishes 87 long spellings from five short aliases. The count of passing workspace files is 1,986.
- The Node 22.13.0 floor retry completed with 2,963 tests passed and 5 skipped. The forced CI-environment run failed one archive test, then its two-test file passed three times under matching runtime and CI flags. A wrong-ABI fixture attempt used Node 22 against Node 24 SQLite and is excluded. Under load a second Node 24 run was interrupted after three signal failures and a retention assertion. Both affected files passed all 242 tests with one worker. A fresh CLI suite with eight workers is running.
- Each of the three blocked export controls independently stopped its assigned shard. The wire controls passed. Filesystem, usage and coverage checks are still running.

## 20:39 TRT · Report verification

Independent reviewers reconciled the user journeys, the high-impact evidence and the status crosswalk. Current primary disposition is 59 passed, eight failed, eleven partial and five blocked. The 12 issue records include additional recoverable usability problems. Chromium checked all 83 interactive rows, links to the cases, text search, filters and page widths from 320 to 1160 pixels in the offline Turkish report. Final engineering evidence will be attached after the remaining runs finish.

## 20:42 TRT · Coverage checkpoint

The shared-package run passed its enforced floors in 647 seconds. The report counts 77,269 of 82,057 lines and 29,882 of 32,645 branches, with separate per-package counts in [release evidence](release.md#coverage-by-package). These results exclude CLI coverage. A fresh eight-worker Node 24 CLI run and the remaining independent verification controls continue.

## 20:50 TRT · Local model and lower-load controls

- The eight-worker Node 24.24.0 CLI run passed all 38,155 executed tests in 1,456 passing files, with 85 tests and nine files skipped. The earlier unrestricted results remain part of the record.
- [Devstral 24B](local-model.md) ran on two disposable Ollama endpoints with loopback-only destinations and local model assets. Sixteen invocations made 24 requests. Both transcript questions were correct. Four of eight file-value questions contained the expected final numbers. Exit 0 alone is insufficient for acceptance.
- The second 30-pair startup series completed with no missing responses. Across the two builds and two load conditions all four ten-second inline samples emitted zero idle bytes. Median first Help feedback increased from 17.07 to 27.38 ms. A repeat-open trace and an isolated CI-environment replay follow.
- All three filesystem control groups and the wire group passed. Only the usage group remains in flight in the original gate.

## 20:52 TRT · Full gate disposition

The original local gate returned 1. The 29 steps break down into 22 passes, two package prerequisites, the export control preflight and three failed shards, and a CI-environment archive assertion. Usage completed 655 permanent cases. A new, frozen copy is running only the forced CI-environment workspace step without the concurrent Node 24 suite. The benchmark completed with 30 pairs per series and 30 repeated open and close pairs. Measured local feedback stayed below 100 ms. Esc from Help increased from 23.71 to 45.59 ms at p95. The release ledger records the separate startup and idle observations.

## 20:59 TRT · Additional title controls

[Local name limits](conversation.md#local-name-limits-and-search) and [concurrent editing](conversation.md#concurrent-rename-and-picker-actions) supplemented C21. The 12 search trials included the 256-unit input and its stored NFC spelling. A 280-unit edit was visibly rejected. Both stale rename attempts preserved the winner. Ctrl+X exposed separate actions in all three pickers. M2–M5 retain the remaining combinations in the coverage register.

## 21:00 TRT · Closing checkpoint

The [clean CI-environment replay](release.md#clean-ci-environment-replay) finished at 21:00:27 with 52,388 passes and 99 skips. Both archive tests passed. Keep the original red gate, timing risks and six unresolved steps visible. The replay ran on the frozen candidate and did not deploy or publish anything.

Independent reviewers checked the ledgers against the observed outcomes. Corrections distinguish the one-time upgrade from subsequent reads, three recovered chat histories from two actual workflow launches, the offline model from a production recipient, and a missing exit summary from the conditional resume hint. The release recommendation remains **HOLD**. All 83 primary cases have dispositions. There are 59 passes, eight failures, eleven partials, five blocked cases and 12 open findings. No participant, production, platform or release approval was inferred. Continue from [the report](report.md), [retest conditions](findings.md) and [remaining qualifications](coverage.md) on a named revision.
