# Command isolation delivery

> Status: On `main` through PR #110. Status checked on 2026-12-24. See the [verification checkpoint](#verification-checkpoint) and [platform evidence](#platform-evidence) for qualification limits.

The maintainer commissioned this work on 2026-12-22. The
[decision](../../decisions/0266-separate-command-isolation-from-approval.md)
and the [command reference](../../reference/cli/command-permissions.md) own
the product contract. Keep the existing [Node setup](mvp-12/node-test-setup.md)
and its release evidence.

## Implementation and acceptance

1. Connect operator config, Settings, Permissions, Doctor and chat through
   the same routing rules. Apply them again at CLI process entry, including
   workflows and noninteractive runs. Verify review scope, no-side-effect
   previews, 80-column rendering, stale state, actual exits and replay.
2. Add a separately authorized offline execution profile. Test TypeScript,
   Vitest, package scripts and builds with ready dependencies. Check private
   inputs, cancellation, complete process retirement, conflicting files,
   publication limits, device capabilities and cleanup. Measure launch costs.
3. Separate service and program access from command execution. Verify that
   package preparation, test services, MCP and agent or workflow steps have
   independent authority. Preserve completed effects and expose uncertainty.

Use synthetic projects for acceptance. No raw command or project content goes
into metrics. Require two independent reviews per implementation step and
separate security review under [D64](../current.md#next-work--the-cli-mvp).
Record observed results and unqualified platforms separately.

## Acceptance map

The table names the strongest local evidence for each scenario. **Host**
means a real invocation on this Mac or its local Linux engine. **Suite**
means automated checks, including simulated services and UI models.
**Partial** identifies a narrower operation or an untested comparison.
A refusal verifies a boundary, never an isolated success.

| # | Scenario | Observed outcome and evidence |
| --- | --- | --- |
| 01 | Fresh Standard | Host and suite. Doctor treats an optional, unselected Node profile as OK. Ordinary chat needs no setup. |
| 02 | Compatible local Node | Host and suite. Local signed Node passed the private test. Setup checks local candidates before offering a download. |
| 03 | Cancel project selection | Suite. Node setup separates a completed transfer from project approval. Esc preserves the prior grant. No fresh vendor download in this run. |
| 04 | Missing Git or unsupported host | Suite. Setup distinguishes missing Git, unsupported platform and invalid runtime. |
| 05 | Granted Node | Host. Private Git checkout test, protected inputs, checked publication and withdrawal. The platform preflight checked network limits separately. |
| 06 | Package tests | Host. Real pnpm, Vitest workers, checked exits and job removal. |
| 07 | Failing test | Host and suite. Private exit 7 stayed separate from successful dispatch, including SQLite history. No new permission or retry. |
| 08 | Dependency acquisition | Host and suite. One public dependency, private install without lifecycle scripts and spent authority. DNS and policy changes tested with doubles. |
| 09 | Temporary service | Host. Private loopback worked with a child and no external interface granted to the job. |
| 10 | Concurrent edit | Suite. Changed source rejected at publication. The newer content survived. |
| 11 | Withdrawal | Host and suite. A second host withdrew the grant. A prepared start and outstanding file review could no longer proceed. |
| 12 | Unconfirmed cleanup | Host and suite. Cancellation preserved uncertainty. A refreshed host in the same chat retained the stop. Replay produced no new observation. |
| 13 | Parallel writers | Host. Two private proposals collided at one target. Only the first applied. Concurrent workflow jobs publish no files. |
| 14 | Read-only delegation | Suite. Local MCP attachment decisions precede launch, including shared references and resume. Read-only workers gain no command grant. |
| 15 | Remote tools | Partial. Simulated remote MCP retained independent access checks. The model received only a private job summary. No live provider, remote MCP or Web request. |
| 16 | Terminal floor | Host and suite. Inline terminal resize, keyboard, popup navigation, narrow file previews and the 80-column saved command row in both glyph forms. No manual screen-reader session. |
| 17 | Approval lifetime | Suite. Once, exact eligible chat approval and the independent project grant have different lifetimes. A refusal creates no grant. |
| 18 | Broader permission | Suite. The enrollment review names the scope before confirmation. Protected offers no persistent command wildcard. |
| 19 | Revoked authority | Suite. Changed workstation policy, inputs and withdrawal stop pending operations. A reviewer cannot grant local execution under Protected. |
| 20 | Three preferences | Host. The same unenrolled pnpm test ran through all four modes, three preferences and both simulated answers. See [local observations](#local-observations). |
| 21 | Partial platform support | Partial. The Linux namespace probe was refused. Required commands with an unavailable route did not fall back locally. |
| 22 | Drift after preview | Suite. Replacement of an inspected executable, directory, argument set or project invalidates review. |
| 23 | Private and shared files | Partial. Private builds left the host untouched before publication. Standard local access is identified on the card. No shared container mount is offered. |
| 24 | Undo after a later edit | Host. Undo restored one file and preserved the user edit to its sibling. Local undo cannot retract external requests. |

The [command tests](../../../apps/cli/src/engine/tool-host/confinement/isolation-flow.test.ts),
[profile and publication tests](../../../apps/cli/src/engine/tool-host/confinement/offline-profile.test.ts),
[transfer checks](../../../apps/cli/src/engine/tool-host/confinement/offline-packages.test.ts),
[setup flow](../../../apps/cli/src/popups/node-setup-session.test.ts),
[settings tests](../../../apps/cli/src/popups/operator-settings-session.test.ts),
[workflow start and resume](../../../apps/cli/src/run-core/prepare-run.test.ts)
and [history rendering](../../../apps/cli/src/render/tui/tab-host-node.test.ts)
exercise the transitions without live accounts.

## Local observations

On 2026-12-22 a temporary project on macOS arm64 exercised the real CLI
process capability through the tool registry and chat approval hook. For a
version query outside the Node test profile, all combinations of four modes,
three preferences and two simulated human responses matched the expected
launch decision. Plan refused every case. Isolated started none. Protected
ran only after explicit approval. The 24 combinations are distinct from
the 24 acceptance scenarios above. At `00c71e62a` a package with a local
`pnpm test` script repeated all 24 combinations without offline enrollment.
All matched. In Auto, Standard started the script directly, Protected
required the human answer and Isolated refused. No live model, account or
production project was used.

## Step 1 reviews

- The first review found premature grant caching, a pre-launch denial
  that left an ambiguous workflow claim and incomplete descriptions on
  approval, withdrawal and result surfaces. Save consent after successful
  dispatch. Recognize the host's positive pre-launch refusal only. Preserve
  the real process exit in folded groups and details.
- The second review repeated the workflow test with a replaced working
  directory. It also identified stale mode copy, missing command details
  and an ambiguous program lookup failure. The fixes have registry,
  settings, mode, doctor, model-feedback and live chat regressions.
- Both rounds used fresh reviewers. A separate security sitting examined
  the command boundary. The initial full corrected run passed all 28 tasks
  and all seven builds. After the second review 414 focused CLI tests,
  changed-file lint and type checking passed.

## Step 2 pilot

[ADR-0267](../../decisions/0267-run-project-tools-in-a-disposable-offline-linux-environment.md)
keeps the [offline tools](../../reference/cli/offline-tools.md) profile
separate from the native grant. The design review required a checked
project and socket identity, independent cleanup, explicit approval of each
file and a separate admission decision for direct workflow launches.

The 2026-12-22 host was macOS arm64 build 26A434. A local Linux arm64 image
used Node 22.23.2, TypeScript 5.9.3, Vitest 3.2.6, pnpm 9.12.3 and Turbo
2.11.17. A five-file 420-byte synthetic checkout exercised the process
host with an enrolled immutable image, no host mounts and network mode
none. All 110 prepared launches completed with exit 0. The order rotated
between TypeScript no-emit, Vitest, pnpm test, pnpm run build and Turbo
lint plus typecheck. After ten initial launches, the next 100 had these
nearest-rank timings in milliseconds.

| Phase | p50 | p95 |
| --- | ---: | ---: |
| Preparation and input | 125 | 681 |
| Command and workers | 586 | 1,837 |
| Exit verification and cleanup | 53 | 227 |

The last samples overlapped workspace tests. The image was already
provisioned. These measurements cover the process capability, not a model
turn or a cold installation. They do not establish task success parity
or fewer prompts. The in-memory review limit was reached in the repeat
run. Subsequent build outputs were explicitly reported as skipped.

Separate real checks ran a private loopback service and child, verified
a private temporary write, observed exit 7, applied a new reviewed file,
rejected the second of two parallel proposals for the same target and
withdrew access from a separate host before dispatch. Cancellation during
execution reported uncertainty. The engine listed zero remaining labeled
jobs. A separate Linux namespace check in the local VM could not establish
a new user namespace. Native Linux, Intel macOS, Windows and WSL qualification
cannot be inferred from this environment.

## Step 2 reviews

The initial full run passed 27 of 28 tasks. A CLI source scan mistook
two Engine protocol fragments for UI commands. Separating the path from
the query and the scratch location from its environment key fixed both.
The scan and offline suites then passed 109 tests. All seven builds passed.

Three reviewers in each round checked execution, publication and user
interaction, including a separate security sitting. The first round led
to independent ownership checks after cancellation, exact review rendering,
an input inventory with its own result cap and a final route check before
local launch. The second round tested actual wrapped rows, retained cleanup
warnings for typed commands, exposed undo coverage and separated cancellable
review from confirmation. The [event contract](../../reference/contracts/sse-event-schema.md)
and cancellation tests cover the new status. On the final focused run
690 CLI tests passed with four conditional skips. The core session suite
passed 129 tests. A subsequent test also cancelled the pending scan.

A synthetic Git checkout on the same Mac used a locally verified signed
Node 22.24.0 installation. Native readiness took 2,058 ms. The first test
took 4,809 ms and its repeat 868 ms. Checked file publication, grant
withdrawal and rejection of an unsigned selection passed. The setup suite
also verified missing Git and changed permissions. The other architecture
fixture and a separately provisioned checkout were absent. A separate
Linux image check applied two files each from build and format, one
explicit review per file.

## Step 3 pilot

[ADR-0268](../../decisions/0268-scope-dependency-transfers-and-workflow-isolation-to-the-operation.md)
separates an operator's [one-use package transfer](../../reference/cli/offline-tools.md#prepare-dependencies)
from the offline install and [workflow requirements](../../reference/contracts/workflow-yaml-spec.md).
The design review separated project enrollment, workstation policy, review
expiry, cancellation, registry contact and consumption. A new enrollment
makes the effect of a workflow requirement visible in Standard. Earlier
pilot records can be withdrawn, but need a fresh review to authorize work.

A synthetic checkout pinned picocolors 1.1.1. A real reviewed public
transfer supplied one private install. The test used the installed copy
and verified that the install hook did not run. The host had no new
dependencies and the batch was spent. A separate four-way concurrent
registry check under Standard ran a private test and build, stopped a
required but unsupported version query and allowed an ordinary sibling
version query. It left no build outputs or pending file reviews on the host.
These checks used the real process and tool capabilities with synthetic
dispatch inputs. They did not contact a model or a remote MCP server.

### Warm performance by command

A second run at `cc599c2ae` used the same five-file fixture and a
provisioned image. All 550 launches exited successfully. Excluding the
first ten for each command gives 100 observations per row. Each pair
reports p50 and p95 milliseconds by nearest rank.

| Invocation | Prepare | Execute | Retire |
| --- | ---: | ---: | ---: |
| `pnpm run build` | 131 / 231 | 569 / 740 | 51 / 80 |
| `pnpm test` | 131 / 247 | 578 / 702 | 50 / 89 |
| `tsc --noEmit` | 130 / 245 | 400 / 551 | 50 / 72 |
| `turbo run lint typecheck` | 128 / 171 | 1,455 / 1,888 | 53 / 86 |
| `vitest run` | 128 / 218 | 404 / 528 | 50 / 76 |

These process measurements clear the proposed one-second warm preparation
threshold for this small fixture only. They omit human review, publication,
image provisioning and downloads. They cannot establish 80% coverage of
arbitrary agent requests, a 25% reduction in prompts or a two-point task
success margin. Those comparisons require representative paired tasks and
matching model budgets. Keep this profile opt-in.

### Matched local and agent trials

At `70f4e3eba`, the operator home and Git project were new for each
condition in ten batches. The fixture had a package manifest, an addition
function and one Node assertion. The order rotated each batch and each
invocation. Local Auto and the granted current-project profile used the same
explicit Node test. Isolated Auto invoked that test via `pnpm test` in the
private image. Local Node was 22.23.1, signed Node was 22.24.0, and image
Node was 22.23.2. These are comparisons of complete routes, including
different runtimes and a package manager.

Each row has ten first launches and thirty repeats. Times are p50 / p95
milliseconds using nearest rank. Setup includes enrollment and readiness
for disposable fixtures with existing software. First and repeat times
include policy and dispatch. The session rows also include an agent turn.
Workspace tests ran concurrently. Ten first launches give only the sample
maximum for p95. The OS and engine caches were not cleared.

| Trial and route | Setup | First | Repeat |
| --- | ---: | ---: | ---: |
| Registry, local | 0 / 0 | 77 / 89 | 75 / 79 |
| Registry, native | 1,263 / 2,070 | 4,763 / 5,536 | 1,068 / 1,239 |
| Registry, offline | 77 / 119 | 907 / 1,356 | 737 / 1,120 |
| Agent session, local | 0 / 0 | 88 / 95 | 92 / 106 |
| Agent session, native | 1,482 / 1,625 | 4,739 / 11,502 | 1,246 / 1,360 |
| Agent session, offline | 68 / 89 | 613 / 1,001 | 659 / 953 |

All 120 registry invocations produced exit 0 and the requested route.
The second series used a real `AgentSession` with an in-memory effect
journal and scripted provider. Each session received the same four
requests. Changing the sum for the second turn, then correcting it, gave
the expected 0, 1, 0, 0 sequence for all 30 sessions. The script checked
the tool result, two model calls per turn, the reported route and exit,
and unchanged input names. Offline results exposed neither the
test log marker nor assertion output to the provider. Each series had
80 isolated launches of 80 requested, 40 intended local launches and
zero additional command prompts after setup.

An **earlier session harness check** stopped at a native readiness failure
before any of its six intended calls. No command was retried. A new
six-call run passed, followed by the series above. The probe returned
`probe-failed`. A specific cause was not established. Including both
harness checks, 126 of 132 planned session calls ran and had the expected
outcome. The harness cancelled that entire first batch. It remains relevant to startup
reliability. No prompt reduction or model quality claim follows from a
single scripted task.

A separate 215-file fixture of about 845 KB passed all five tool checks.
Uncontended preparation took 325 to 351 ms after bounding concurrent
reads. Earlier under load it took seconds. Neither sample qualifies
repositories beyond the review and input limits.

## Step 3 reviews

Three reviewers in each round covered the service and process boundaries,
authority over time and the interaction from approval to recovery. The
security sitting covered process, file, network and tool policy independently.

- Round one separated private installation failure from the exit of the
  requested job. It fixed input routing in the settings editor, selection of
  installed tools and version matching. Ambiguous manifests and inventory
  drift after DNS resolution now fail before the next connection. The
  focused suites passed 992 CLI, 567 core and 305 shared tests.
- Round two retained in-flight cancellation evidence, checked input
  membership again, used a monotonic time budget and tightened lockfile,
  manifest and integrity parsing. Changing models or refreshing tools in
  the same chat cannot clear uncertain retirement. Tests covered withdrawal,
  expiry, cancellation during transfer and fresh and resumed MCP attachment,
  including optional and shared references. A required local server stops
  before startup on an affected agent. Other permitted services retain
  separate authority. The focused CLI run passed 999 tests with five
  conditional skips.
- A saved workflow could report successful tool delivery for a failing
  private test. The fix needed a change to the event contract. It received
  its own decision and two further review rounds below.

A second real transfer confirmed single use after the parser changes.
After applying two reviewed format proposals with undo enabled, a manual
edit between undo preview and execution survived. The other file returned
to its original content. Both outcomes appeared in the undo result.

## Verified workflow results

The design review for [ADR-0269](../../decisions/0269-record-confirmed-offline-exits-in-the-workflow-tool-trace.md)
kept the observation out of model responses, mappings and the replay
journal. The [event contract](../../reference/contracts/sse-event-schema.md)
permits a bounded host-confirmed exit only on an eligible workflow result
and its matched trace entry. Tool delivery and node success remain separate.
Real concurrent dispatch under Standard recorded 7 for the private test
and 0 for the private build. The unsupported required command stopped and
the ordinary sibling carried no private exit.

1. Independent execution and UX reviewers required explicit result words,
   an actual journal replay, a process callback check and reopening a
   stored node. Tests now count one launch across live dispatch and replay,
   withhold the observation on uncertain removal and go through the
   history reader over SQLite. The saved node and live view identify the
   failure even in plain text.
2. Fresh reviewers checked the public standalone validator as well as
   the run stream. Both now share one test for which results qualify.
   The single saved row keeps the exit, duration, offline status, network
   scope and removal visible at 80 columns in both glyph forms. The
   [guide](../../reference/cli/home.md#tool-outcomes) uses the actual labels.
   After each round 514 core, 217 shared and 366 CLI tests passed.

## Platform evidence

| Environment | Observations and remaining qualification |
| --- | --- |
| macOS arm64, build 26A434 | The local signed Node route and private Linux jobs ran on this host. The grant and runtime checks remain independent. The native preflight verified the tested network, write and exit controls. |
| macOS Intel | No physical Intel host was available. Verify signed runtime selection, process architecture, checked publication and network control on hardware. Translation does not supply this evidence. |
| Linux | Linux arm64 guests ran the offline jobs. The VM refused creation of a user namespace in a separate native probe. No native publication qualification or x64 host result follows from these jobs. |
| WSL | No WSL runner was available. Exercise Linux storage and Windows-mounted project roots separately, including identity, metadata and the engine selected by the Linux process. |
| Native Windows | No native command profile was activated. Require a local runner and evidence of process tree control, file permissions, network restrictions, retirement and setup before enabling one. |

The broader profile deliberately requires a trusted local engine and an
already provisioned matching image. The reviewed transfer covers a subset of
public pnpm packages. No general network grant, arbitrary package source,
image pull, external publishing or delegation of a user's credentials was
introduced. Platform qualification, representative model evaluations and
a production rollout are distinct from this implementation.

## Terminal qualification and reviews

The built CLI ran under a temporary operator home with no provider, inline
rendering and colour disabled. An 80 by 24 terminal grew to 110 by 33
and returned to 80 by 24. The preview persisted. Esc restored the
highlighted command checker. A first-run check showed Standard as OK.
The provider warning was independent.

This check caught a retired offline profile retained after saving Protected
on Home. A failing regression reproduced it before the fix. Keep the getter
on the owner so Home reads the current profile. Reject an outstanding
enrollment when its owner closes during verification. Also show a singular
file or archive count correctly, drop empty detail rows and label the
preview action once.

- First round. An independent security review checked replacement,
  revocation, ownership and cancellation. The UX review identified a
  failed preference reread that could imply local access. Until a successful
  reread, the preview now withholds both mode and route.
- Second round. Two fresh reviewers found the recovery action needed
  to work independently of the macOS project controls. Repairing an
  operator file also required reloading it on retry. Restoring defaults
  must refresh readiness. The [settings tests](../../../apps/cli/src/popups/operator-settings-session.test.ts)
  exercise recovery without a native project port, including a changed
  mode. All 221 focused CLI tests passed.

The final terminal check used an empty synthetic project with one package
manifest. In Protected, reviewing and confirming the private image changed
the preview to private Linux files and private loopback. Withdrawal stopped
the same command. Changing the fixture preference outside the popup and
choosing **Check project access again** selected Isolated. Restoring
defaults showed Standard in the summary and the preview without closing
Settings. No preview started a command. The last public transfer reported
one verified archive and no retained batch. No labeled jobs remained.
The temporary image was removed after verifying its identity.

## Verification checkpoint

- `70f4e3eba` passed all 28 workspace lint, type and test tasks without
  cached tasks. It preceded the terminal corrections above.
- `db6b1504e` was checked from a clean source export with a frozen offline
  install. All 28 tasks passed, 23 from the local task cache. Vitest
  reported 52,876 passing tests and 105 skipped across seven packages.
  The CLI itself ran 38,624 tests with 92 skipped. The isolated test
  runner used nine forks and a minimal environment. Earlier failures in
  crash recovery and adaptive workflow timing passed in both final runs.
  No safety or timeout limit was relaxed.
- Test isolation, engine dependency checks, CLI bundle closure, startup
  checks and compiled CLI smoke passed for the export. The smoke included
  a workflow in a temporary database, child retirement on a signal and
  budget recovery. Builds and format checks passed for both the export
  and the working tree. Build outputs are local.
- Independent managed catalog work continued on the same branch. The
  later `7b92c4f5f` change touched only a fixture test and attributes.
  A separate working-tree check passed 146 tests across five files,
  including that change and the final Home, settings and profile checks.
  These local checks do not attest hosted CI or qualify untested platforms.

## Independent review prompt

```text
relavium-reviewer, inspect the command isolation work on development from
785d85d55 through db6b1504e plus the linked delivery record. Exclude the
unrelated managed catalog changes in 839c8049a. Follow AGENTS.md and
CLAUDE.md. Review apps/cli, packages/core and packages/shared against
ADRs 0266 to 0269. Check live and saved modes, failed reads and recovery,
exact approval lifetimes, concurrent and resumed workflows, child process
retirement, private inputs, approval of file changes, transfer limits,
MCP startup and recorded exits. Distinguish partial platform evidence from
tested behavior. Report concrete file and line references, impact, a
reproduction and the smallest appropriate regression check. Do not edit.
```
