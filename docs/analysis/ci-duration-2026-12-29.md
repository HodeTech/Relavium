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
