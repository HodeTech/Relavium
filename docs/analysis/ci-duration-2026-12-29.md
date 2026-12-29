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
