# Reducing the time to a required CI result

Measured on 2026-12-29 for [PR 117](https://github.com/HodeTech/Relavium/pull/117).
The [testing standard](../standards/testing.md#ci-gate) defines the gate.
The [workflow](../../.github/workflows/ci.yml) and its
[scheduling tests](../../tools/ci/workspace-scheduling.test.mjs) own the executable contract.

## Where the time went

[Run 52464471147](https://github.com/HodeTech/Relavium/actions/runs/52464471147)
took 70 min 20 s from creation to completion. The workspace job started
4 min 20 s after creation and finished 19 s before the workflow ended.
It passed. Native installation checks failed in parallel. Faster installation
checks alone would have left the longest wait unchanged.

| Measured work | Elapsed time | What can overlap |
| --- | ---: | --- |
| [Workspace job](https://github.com/HodeTech/Relavium/actions/runs/52464471147/job/162302900155) | 65 min 41 s | CLI test files can run on different hosts |
| Lint and typecheck within that job | 4 min 41 s and 1 min 32 s | Keep the large heaps separate on one host |
| Shared package tests and prerequisites | About 8 min | Preserve native DB execution and process diagnostics |
| CLI suite within the same job | 47 min 3 s | Partition by file, build on each host |
| Remaining setup, build and checks | About 4 min | Keep the smoke tests with the build they inspect |
| [Longest secrets job](https://github.com/HodeTech/Relavium/actions/runs/52464471147/job/162302900358) | 47 min 55 s | Assign entire controls independently |
| [Usage job](https://github.com/HodeTech/Relavium/actions/runs/52464471147/job/162302900215) | 34 min 58 s | Separate the 14 min 38 s of mutations from the 16 min 40 s permanent cohort |
| [Longest filesystem job](https://github.com/HodeTech/Relavium/actions/runs/52464471147/job/162302900212) | 22 min 24 s | Already partitioned into three independent groups |

Rows overlap. Summing them would overstate elapsed time. On
[run 51755438302](https://github.com/HodeTech/Relavium/actions/runs/51755438302)
the workspace job took 44 min 39 s and the slowest secrets job took
46 min 47 s. Either can determine the finish time.

## Schedule and cost

- Three CLI jobs run beside the shared packages. At the measured revision
  Vitest assigned 502, 502 and 501 files. Their union contained all 1,505
  paths once. For the installed Vitest version, listing files alone ignores
  sharding. Check the actual test run or apply the installed sequencer to
  the full list. The CLI task depends on its own build and all upstream
  builds. Test results remain uncached.
- The wire job runs the offline tooling tests once for the same checkout,
  lockfile and Node version. All eight previous executions consumed
  1,099 runner-seconds. The retained invocation took 113 seconds. The
  difference of 986 runner-seconds precedes the cost of extra runner setup.
  Each causal job still runs its own product checks.
- The secrets controls keep each fixed, removed and restored sequence in
  one process group. Replaying the measured control times in declaration
  order gave the following estimates for the longest group. These estimates
  exclude provisioning, queueing and export. The round-robin assignment
  explains why a sixth runner can take longer than five.

| Secrets groups | Longest projected control workload |
| ---: | ---: |
| 3 | 44 min 42 s |
| 5 | 23 min 20 s |
| 6 | 25 min 14 s |
| 7 | 17 min 50 s |

Seven groups retain all 141 controls. Both usage jobs check the same
declaration. The first executes all 23 mechanisms over eight groups.
The second retains the 671-case permanent workload and all 71 native
children. A successful shard claims only its own members. Evidence names
include the shard, run and attempt. The join requires every matrix to pass.
The local gate queues these same controls behind eight workers so extra
hosted capacity does not increase local process pressure.

## Local verification

A fresh macOS ARM64 installation on Node 24.24.0 built all seven workspaces
and passed all 1,316 tooling tests. The Node 22.23.1 checkout passed the same
suite. Each installation used the SQLite binding for its own Node ABI.

Running the seven secrets groups together on one 18-core machine took
11 min 37 s, including evidence export. The first group had 21 controls
and each other group had 20. The exported inventories matched all 141
declarations exactly once. Each phase ran 23,840 cases. Fixed and restored
runs passed. Removing the controls produced the expected failures, and all
restored source hashes matched the originals. These local timings describe
one machine. Hosted queue time, runner speed and total CI duration still
need a complete run.

## Waiting for a hosted runner

In [run 52520302791](https://github.com/HodeTech/Relavium/actions/runs/52520302791)
the two x64 test hosts finished in 2 min 2 s from matrix creation. The
[Apple Silicon job](https://github.com/HodeTech/Relavium/actions/runs/52520302791/job/162488700105)
never received a runner. GitHub reported a capacity constraint and abandoned
the job after 15 minutes with zero steps. Seven profiles passed. Coverage,
Windows and the Mac advisory rejected the abandoned dependency. The join
rejected the skipped installation rehearsal. That run provides no elapsed
time for the new CLI or control shards.

The [native workflow](../../.github/workflows/native-fs.yml) now schedules
two disjoint groups in CI. The Linux GNU and Windows x64 profiles unblock
20 host jobs while the other six profiles run. Both groups use the same
build, profile checks and immutable upload steps. The Mac advisory waits for
its own group. Assembly, product map controls and the required join demand
both groups. The release and full Node 22 workflows still request all eight.

On a first attempt with eight artifacts, filtering by target changes the
21 single-target jobs from 168 potential artifact downloads to 21. The two
assembly jobs still download every target. Every consumer checks all
attempts for each target it uses. Download counts measure transfer work,
not elapsed time.

CI pins the Apple Silicon component, metadata check and installation
rehearsal to [macOS 26 ARM64](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).
The [installed consumer](https://github.com/HodeTech/Relavium/actions/runs/52464471147/job/162303456710)
already ran on this image. This changes which image CI requests without
guaranteeing capacity. The release and full Node 22 profiles retain macOS 15.
Intel, the deployment target and the separate confinement evidence are unchanged.

## Boundaries and follow-up measurement

The new schedule aims to put the longest work after native asset preparation
near 20–25 minutes on runners comparable to the measured run. This is a
projection. Additional hosted jobs can queue. The native host profiles,
own-run artifact validation, package provenance, platform checks, coverage
thresholds and supported Node versions remain independent. Cross-run reuse
of native binaries or mutation results would lose evidence for this commit.

In [run 52513012440](https://github.com/HodeTech/Relavium/actions/runs/52513012440)
the Intel Mac reservation test failed and the required join stalled in
Git fetch. A skipped workspace job provides no timing sample. The join
uses a sparse checkout of the Node version, the W8 guard and its entry
helper. The [Intel Mac test](../../apps/cli/native/fs-metadata/src/stage_index.rs)
advances a test clock at real lock transitions under [ADR-0135](../decisions/0135-concurrent-processes-on-one-operator-home-wait-for-the-allocation-claim.md).
Its production deadline remains two seconds. A job cancelled before an
assigned runner takes its first step is a separate capacity observation.

For subsequent full runs compare creation-to-completion time, the last
required job to finish, queue time before the first step and summed active
runner time. Compare the combined CLI inventories and skips on the same
platform, mutation memberships, permanent cohort and DB evidence. Keep
partial and cancelled runs separate. Rebalance only after comparing
several full runs, especially when runner availability changes.

## Hosted comparison after parallelization

Compare the first attempts of [52464471147](https://github.com/HodeTech/Relavium/actions/runs/52464471147)
and [52533307796](https://github.com/HodeTech/Relavium/actions/runs/52533307796/attempts/1).
The table groups jobs by the result they deliver. Each row starts at the
earliest job creation in its group and ends at the last completion. Times
include the group's queue, setup and cleanup. Do not add overlapping rows.

| Successful work on both revisions | Before | After |
| --- | ---: | ---: |
| Workspace and CLI | 65 min 49 s | 17 min 46 s |
| Secrets | 48 min 02 s | 20 min 30 s |
| Usage | 35 min 06 s | 17 min 06 s |
| Filesystem | 22 min 31 s | 30 min 29 s |
| Coverage | 12 min 23 s | 16 min 10 s |
| Windows | 12 min 20 s | 7 min 10 s |
| Wire | 3 min 11 s | 3 min 19 s |
| Node 22 compatibility | 3 min 26 s | 3 min 51 s |

From workflow creation to the last of these results, elapsed time fell from
70 min 01 s to 33 min 47 s (51.75%). Both CLI runs recorded 1,505 files,
39,102 passes and 92 skips. Summing each job's start-to-finish interval
across the same groups gives 303 min 22 s for 12 jobs and 286 min 12 s for
20 jobs (5.7% less active runner time). This excludes queueing, other jobs
and retries. Billing rules can differ. One pair of different revisions
cannot establish a stable median or attribute every change to scheduling.

The [slowest filesystem shard](https://github.com/HodeTech/Relavium/actions/runs/52533307796/job/162534045610)
spent 13 min 08 s in one Git fetch. Measure transfers separately before
adding shards. Recheck coverage and the floor on several comparable hosts.
The successful groups alone cannot establish time to a green PR.

The [full run at `4cd25c9bd`](https://github.com/HodeTech/Relavium/actions/runs/52533307796)
ended red after **96 min 21 s** from creation through attempt 3, including
the gaps between attempts. The earlier run ended red in 70 min 20 s.
All eight native profiles eventually passed. Three subsequent Apple Silicon
jobs received no runner. The installed-package join rejected the missing
consumer. Both Windows rehearsals stopped at the SQLite path check and
the required join refused the incomplete rehearsal. The separate
[website run](https://github.com/HodeTech/Relavium/actions/runs/52533315273)
passed without deployment. Record abandoned jobs separately from test
failures. Retrying unchanged product failures cannot repair them.

## What each check contributes

Keep a check when it catches a distinct failure, verifies a different
revision, host or artifact, or protects a separate authority. Share setup
only when the consumer can verify identical inputs. The following review
covers the ten workflows in this checkout.

### Push and package checks

| Check | Failure that matters | Scheduling decision |
| --- | --- | --- |
| [Scope and content](../../.github/workflows/ci.yml) | An incomplete diff can hide executable changes. Generated docs, shell installers, the receiver, example plans, browser flows and the unpublished preview can drift. | Keep the complete push and open PR comparison first under [ADR-0272](../decisions/0272-scope-push-checks-to-content-changes.md). Preserve the content gate and its standalone link and skill checks. |
| Workspace validation | Type errors, forbidden imports, tool configuration, dependency or provider drift, stale migrations and mutable test fixtures have different failure modes. | Keep lint, typecheck, formatting, dependency fences, catalog checks, isolation and build. Use one shared Linux cache writer. Keep strict peer installation separate so it evaluates clean dependency resolution. |
| Workspace execution | Source tests can pass with a broken bundle or a missing native child. | Retain fresh CLI shards, package tests, per-attempt DB process evidence and compiled command, media, overflow and historical budget replay checks. |
| Coverage and Sonar | Execution alone cannot establish branch coverage or code quality. | Keep the independent package and CLI coverage floors, measured core coverage and external PR quality gate. Instrumented runs retain one worker. |
| OS-specific behavior | Windows locking, permissions, process handling, PowerShell, media and no-TTY behavior differ from Linux. Mac metadata and private recording have platform-specific semantics. | Preserve real hosts. The short focused Windows media run overlaps DB tests but can still diagnose media after an earlier failure. Keep the Mac prerequisite guard on failed builds. |
| Causal controls | An ordinary green test can miss a removed check. | Keep wire, usage, filesystem and secrets controls uncached. Check that removal fails as expected and restoration succeeds. Run their common orchestration suite once. Preserve independent evidence uploads. |
| [Native assets](../../.github/workflows/native-fs.yml) | A build for the wrong CPU, libc, OS or revision can look valid on its producer. | Require all eight executed profiles with immutable run and attempt identities. Two profiles unblock host tests early. Single-host downloads keep every attempt for their target. |
| Pack, map and install | A source build can hide an unusable package, misplaced file, invalid map or stale receipt. | Assemble once from all eight profiles. Corrupt isolated copies. Keep four independent external installations, including Node 22.0.0, and verify every receipt against the same tarball. |
| [Private native trials](../../.github/workflows/native-cli.yml) | The launcher, compiler, SQLite addon, update and recovery paths depend on the host. | Keep six hosts, target checks, locked Rust and Python tests and offline package assembly. Intel Mac proves installation only under the current signer lock. Five targets also exercise updates. Repeated formatting is cheap and keeps each trial independently runnable. |
| Required results | A skipped matrix or missing consumer can look like success if only completed steps are counted. | Keep explicit joins, independent coverage and Windows results and existing advisory status. [Release admission](../../tools/cli-package/release-evidence.mjs) also inspects the main push run. Never infer a release result from the PR. |

The filesystem inventory at this revision is 116 controls across three
shards, with 39, 39 and 38 controls. Test counts and scheduling are
different measurements. Compare each exported inventory with the
declarations and check the fixed, removed and restored outcomes before
accepting a change in partitioning.

### Checks outside the main push path

| Workflow | Decision |
| --- | --- |
| [Full Node compatibility](../../.github/workflows/node-floor-full.yml) | Retain four nightly or on-demand Node 22.13.0 shards, the unpartitioned authoring set and the independent Undo timing run on the repository Node version. The short push suite cannot expose every compatibility regression. |
| [Confinement evidence](../../.github/workflows/confinement-evidence.yml) | Preserve path filtering and explicit dispatch. Distinguish OS capability, launch isolation, managed checkout teardown, fresh-process overhead and real workload measurements from unit checks. |
| [Model catalog](../../.github/workflows/models-catalog.yml) | Keep weekly snapshot drift informational and shipped-price changes blocking in that job. Retain separate live provider checks on their own cadence. A shared upstream snapshot is worth considering only if both consumers verify the same bytes and still report separate failures. |
| [Native trust](../../.github/workflows/native-trust.yml) | Retain the hourly main check and guarded dispatch. Without a production root the planner reports that it checked no metadata. Count live verification only after configuration. |
| [Website](../../.github/workflows/website-hetzner.yml) | The PR merge revision may differ from the push. Keep validation, Windows history and installer behavior, Mac brand export, receiver and clean archive checks. Retain dispatch authorization, protected deployment and public HTTPS verification. |
| [Helsinki test](../../.github/workflows/helsinki-test.yml) | Retain the separate development dispatch, identity, revision check and exact archive validation. It adds no work to ordinary pushes. |
| [Release](../../.github/workflows/release.yml) | Keep tag and source admission, protected approvals, candidate binding, signing, publication and final verification independent. Never reuse a PR rehearsal as release authority. |

## Follow-up changes and validation

The following changes came after the first comparison. The later hosted
sample measures them together with runner availability and other changes.

- Coverage saved the Linux Turbo key before the workspace job could reserve
  it. Coverage now restores only. The workspace job saves and Windows keeps
  its own key. The floor, native and causal checks retain their isolation.
- Bound stalled Git transfers in checkout steps. This lets the existing
  checkout retry mechanism handle long periods below one byte per second.
  The 45-second low-speed window does not cap total checkout time.
- Only the usage mutation shard needs the immutable predecessor. The
  permanent shard completed all 671 cases and 71 native children in a
  depth-one checkout. Its report certifies that shard alone.
- A successful evidence job now fails on an empty upload. Preserve available
  diagnostics after a failure. If the Mac producer fails, report the missing
  input before checkout on Linux. Successful Mac tests still require Apple
  Silicon.
- On the Node floor, build all seven workspaces once on each host. Run only
  the selected tasks after that build. Comparing installed Turbo task graphs
  reduces the per-push forced build count from 13 to 7 and the nightly total
  from 83 to 28. The identical nightly typecheck runs once across the four
  hosts. A scheduling test rejects omitted tasks and new dependencies that
  would invalidate the ordering.
- Running the full suite on Node 22.13.0 exposed 24 failures in the title
  channel test. The child starts without inherited Node flags and could not
  load TypeScript. The fixture now loads the actual CLI sources on the floor.
  The push slice includes the 34-case file. All 34 passed, with 3,009 passes
  and five skips across the updated local slice.

For the next five comparable full code runs record first-attempt and
eventual completion separately, along with the last required job, queue
and checkout time, summed runner time, retries, missing evidence and
inventory differences. Compare medians and the slowest observations.
Investigate a slower group before increasing concurrency. Revert a
scheduling change if it loses evidence or hides a required failure.

## Third hosted sample

The [first attempt at `fae06b281`](https://github.com/HodeTech/Relavium/actions/runs/52554777654/attempts/1)
finished in 28 min 55 s. The eight groups above all passed again. Their
last result arrived 23 min 06 s after workflow creation, down 67.0% from
70 min 01 s. Summed active time for these groups fell from 303 min 22 s to
253 min 54 s (16.3%). The CLI still reported 1,505 files, 39,102 passes and
92 skips. This comparison excludes the native installation trials and the
required joins. Both full workflows failed.

| Group using the same queue-to-completion measure | Third sample |
| --- | ---: |
| Workspace and CLI | 17 min 47 s |
| Secrets | 18 min 48 s |
| Usage | 13 min 45 s |
| Filesystem | 15 min 24 s |
| Coverage | 19 min 41 s |
| Windows | 7 min 45 s |
| Wire | 3 min 19 s |
| Node 22 compatibility | 4 min 40 s |

The [coverage job](https://github.com/HodeTech/Relavium/actions/runs/52554777654/job/162608459467)
was last among these groups. Engine instrumentation took 16 min 57 s,
followed by 2 min 13 s of CLI coverage. Build took three seconds. Running
the two measurements separately could have saved at most 2 min 13 s in
that job. The secrets group finished only 53 seconds before coverage.
Neither change would have shortened this attempt while installation was
waiting for a host. Preserve both coverage checks.

The [Mac installation job](https://github.com/HodeTech/Relavium/actions/runs/52554777654/job/162611170062)
received no runner for 20 min 32 s. Its [targeted retry](https://github.com/HodeTech/Relavium/actions/runs/52554777654/job/162625458796)
waited 5 min 03 s and ran successfully in 2 min 03 s. The installed
consumer join then passed. The full run ended red after 36 min 54 s
including the retry. Both [Windows x64](https://github.com/HodeTech/Relavium/actions/runs/52554777654/job/162611170449)
and [Windows ARM64](https://github.com/HodeTech/Relavium/actions/runs/52554777654/job/162611170320)
passed the binary path checks and reached the first offline takeover
probe. It returned `changed` where the test required `conflict`. The
required join rejected the incomplete rehearsal. The retry did not
rerun the Windows jobs.
