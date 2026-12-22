# Command isolation delivery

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

The rows distinguish product behavior from evidence still needed. A refused
launch supplies evidence for a closed boundary only. It does not count as
an isolated success.

| # | Scenario | Evidence to collect |
| --- | --- | --- |
| 01 | Fresh Standard | No required setup, optional profile OK in Doctor |
| 02 | Compatible local Node | Discovery before transfer |
| 03 | Cancel project selection | Private binary can be reused without granting access |
| 04 | Missing Git or unsupported host | Reason and applicable next step only |
| 05 | Granted Node | Verified private workspace and no network |
| 06 | Package tests | Exact arguments, child lifetime and actual result |
| 07 | Failing test | Preserve exit status without escalation |
| 08 | Dependency acquisition | Confine transfer to the reviewed source and operation |
| 09 | Temporary service | Private loopback, no general LAN access |
| 10 | Concurrent edit | Preserve user changes during publication |
| 11 | Withdrawal | Recheck before launch and publication |
| 12 | Unconfirmed cleanup | Retain uncertainty and prevent replay |
| 13 | Parallel writers | Separate outputs and conflict detection |
| 14 | Read-only delegation | Local MCP launch and invocation stay separate |
| 15 | Remote tools | Independent service authority and model disclosure |
| 16 | Terminal floor | 80 by 24, keyboard, no colour, resize and return |
| 17 | Approval lifetime | Once, scoped chat and separate project grant |
| 18 | Broader permission | Show scope before consent, no implicit wildcard |
| 19 | Revoked authority | Review grants again without overriding restrictions |
| 20 | Three preferences | Compare the same argv without a broader profile |
| 21 | Partial platform support | Never replace required containment with local execution |
| 22 | Drift after preview | Resolve target and workspace again |
| 23 | Private and shared files | Distinguish direct access and private copies |
| 24 | Undo after a later edit | Reject conflict, never imply remote rollback |

## Local observations

On 2026-12-22 a temporary project on macOS arm64 exercised the real CLI
process capability through the tool registry and chat approval hook. For a
version query outside the Node test profile, all combinations of four modes,
three preferences and two simulated human responses matched the expected
launch decision. Plan refused every case. Isolated started none. Protected
ran only after explicit approval. The 24 combinations are distinct from
the 24 acceptance scenarios above. No live model, account or production
project was used.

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
