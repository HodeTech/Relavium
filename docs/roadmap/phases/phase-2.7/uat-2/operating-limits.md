# Rechecking release, recovery and engineering decisions

> 2027-01-01 · Development follow-up · No promotion or change to public defaults

## Scope and acceptance

Start at `fffcc3e5f` on development. Keep every reservation and all
negative results in the [previous study](reader-time-and-triage.md).
The [remaining plan](../remaining-action-plan.md#post-merge-order)
owns the original campaigns. Use separate evidence for these actions.

1. **Home and recovery.** Trace the 2,279 extra availability probes
   in Home at twenty. Remove a check only when the same native
   credential and a live, stricter account check are proved at that
   admission. Retain workspace, notice, session and recipient guards.
   Test unavailable accounts, different valid replacements, alternate
   models and decorated adapters. Repeat the local profiles with no
   provider traffic. Inspect a disconnected review from another
   connection before and after a late charge. Verify an earlier
   selection is stale, and a second inspection buys no work.
2. **One decision for related gaps.** Test a complete repair preview,
   exact approval, refusal, changed scope, stopped or unpriced work,
   capacity and a second failure. Verify dependent readers and
   independent rechecks. Account for every old and new attempt.
   Do not silently enlarge the hard storage limit.
3. **Assessment and engineering.** Challenge a blinded grader with
   fresh controls and exact expected evidence. Keep independently
   computed outcomes separate from judgments. Exercise the
   [twelve projects](engineering-projects.md) under their individual
   rules, including negative and restored versions. Keep trial counts,
   unavailable platforms and independent review explicit. Match
   campaign rows only by their registered route, data and method.

Each change requires local checks and two independent review rounds.
Keep live calls limited to synthetic inputs on approved routes.
A partial or ambiguous receipt does not authorize a retry.

## Home and local history

A release admission reached the Home send guard and then the captured
account guard. Each of the first checks could ask the operating system
whether an available key existed. The [previous timing sample](reader-time-and-triage.md#isolating-local-work)
isolated 2,279 extra reads at twenty. The new path requires the actual
turn probe, matching native methods, resolver, provider and model.
The stricter identity check runs at every admission. Ownership, workspace,
notice, recipient, policy and catalog checks remain live. Other turns,
overrides and decorated probes keep their original checks. No credential
or positive result is cached.

On Darwin arm64, install the local archive from `d43d54038`. Repeat the
same v121 profile with remote fetch disabled, a read-only native store
and two scripted responses per position. Count calls inside the store
wrapper, time spent inside that wrapper and elapsed wall time. Keep these
[three new observations](evidence/home-admission.jsonl) separate from
paid traffic. All reads, dispositions and reopen checks passed.

| Surface and positions | Store calls before → after | Wrapper ms before → after | Elapsed ms before → after |
|---|---:|---:|---:|
| Home 20 | 9,236 → 6,957 | 7,700 → 5,997 | 16,432 → 13,858 |
| Standalone 20 | 6,957 → 6,957 | 4,746 → 7,055 | 10,982 → 15,741 |
| Home 100 | 46,068 → 34,695 | 34,101 → 26,486 | 73,259 → 62,020 |

The twenty-position count difference closed. At one hundred the reduction
was 11,373 calls, 7,615 ms in the wrapper and 11,239 ms overall. These
are individual timings. The standalone timing moved in the opposite
direction with unchanged call count. Do not infer a reliable percentage
improvement in total latency or a tail bound. Store access still took
26.486 s. Trace remaining synchronous calls before considering any
additional consolidation.

In a second offline exercise, switch between two nonempty synthetic
credentials on the first model request, using the installed resolver
and the real host entry points. Both hosts recorded two claimed readers,
one send, withdrawal, no repair and no HTTP traffic. In the local recovery
test a second database connection inspected a dropped stream, pending
sibling and unpriced call. A late receipt raised recorded spend from
47 to 66 microcents. The old view became stale. Repeated inspection
kept the same totals. In both interactive hosts the saved coverage
panel exposed pending, unknown, unpriced and unlinked counts and
retired the old display after a receipt change. This exercise models
persisted outcomes. It supplies no external billing receipt.

## Controlled package checks

Use the [installed procedure](../implementation-plan.md) and the
native component inputs from run `53130999491`. An initial consumer
check at `d43d54038` caught an installation mode mismatch under a
private umask (0600 instead of 0644). Reinstall inside the private
parent with normal package modes. The unmodified check verified all
423 files. The early two-omission mock treated a missing fifth slot as
an object. It stopped before completing the first scripted repair.
Handle null as an explicit incomplete result in the fixture and keep
the product verifier intact. Neither setup failure purchased a call.

Two later local archives passed the [complete controlled matrix](evidence/installed-operations.jsonl).
Each combination ran in its own process with an inventory check.
Test both hosts, clean and one planted failure, at 6, 20, 100 and 200.
The six uses the separate comparison procedure. The larger sizes use
the release pilot. Each set includes four 200-position cases.

| Source | Package SHA-256 | Passed |
|---|---|---:|
| `9783f7910` | `33d9e3f9b5b05bde1de9faa89758de94c034b7a502e43ad4bf364df54bc54548` | 16/16 |
| `426b43b88` | `957cc144a6abb3613a68e0bb7f6783dcfade6e752f6ef1ba03dbbbbea2827a36` | 16/16 |

The second archive includes the displaced-selection fixes. Later
test changes and the offline laboratory do not change its runtime.
The timing samples from this matrix used simulated traffic and are
unsuitable for provider latency or keychain comparisons.

Compare the twelve release cells with the
[original installed reference](../qualification-results.md#o--installed-package-after-both-reviews).
All stayed below 60 seconds. Five standalone cells on the first archive
and two on the second exceeded the 25% investigation threshold. No Home
cell exceeded it. For the second archive the four 200-position cases
took 33,683 and 28,732 ms in standalone, 27,699 and 30,000 ms in Home,
clean then repair, rounded up.

Run the [two flagged cases](evidence/installed-timing-rechecks.jsonl)
twice more on the second archive and once on the pre-repair archive.
Use the same driver, one process at a time. The first repeat command
stopped at the source identity check in the working directory. Run from
each clean matching source instead. Check all 423 files each time.
Keep all original measurements.

| Standalone ms, rounded up | Original reference | Final first | Final repeat 1 | Final repeat 2 | Before batch repair (`d43d54038`) |
|---|---:|---:|---:|---:|---:|
| Clean 200 | 26,078 | 33,683 | 33,316 | 27,844 | 32,571 |
| Repair 20 | 2,747 | 3,471 | 2,984 | 3,259 | 3,372 |

The clean 200 exceeded the relative threshold again on the first repeat.
The two final repeats straddle the pre-repair timing in both cases.
All six additional results match the expected reads and ledger. This
small sequential sample cannot isolate a regression in batch repair.
Keep the clean 200 on the latency watch list and compare interleaved
samples under controlled load before making a speed claim.

## Repair and live readers

[ADR-0308](../../../../decisions/0308-review-missing-release-readings-together.md)
and the [contract](../../../../reference/contracts/delegation-io.md#release-selection)
govern this decision. The CLI and Home show each missing occurrence,
total starts, extra cost, the maximum for all remaining work and
the review deadline. A conditional reader can become unnecessary.
A different, unrelated permission change can also displace a scheduled
recheck. Invalidate only the entitlement that lost selection. Keep
the original charge and missing disposition available to storage
and inspection unless authority for that evidence is lost.

The regression suite reproduced four distinct limits.

- The selector, funds renewal and receipt store each assumed one
  replacement. After fixing admission alone, the last independent
  reader still lost its third receipt. Derive storage from the bounded
  assignment count. Retain all physical charges on the original owner.
- Two failed rechecks could leave an invalid target at the head of the
  queue. Reproduce permission loss before proposal, during review,
  after approval, during dispatch and on a spare in another section.
  The unaffected sibling proceeds. A completed check retains its premise.
- The first queue fix treated displacement as withdrawal. The in-flight
  test now checks the paid failure remains in history and has a storable
  disposition. A genuine permission loss still revokes access.
- Four missing comparisons in forty positions required four fresh
  readings and four previously blocked checks. Observe 44 attempts,
  88 requests, 216 successful reads and 200 supported observations.
  At 200 positions two extra starts cannot fit a fully used 200-start
  plan. Separately retire unused conditional capacity, then admit
  two, three and four missing checks with exactly 201 total starts
  and 402 requests in each case. Keep disputes, a second round and
  five simultaneous gaps ineligible.

### Matched live attempts

Use the final archive with DeepSeek Flash, effort off, four residents
and a 10 s reader limit in private sessions. The owner enables the pilot
and supplies only synthetic inputs. At six check the parent comparison.
At twenty read the clean inventory first. In a separate inventory
omit slot five once on two comparisons in different sections. Confirm
only an exact list of those two failures, two dependent checks and
22 total starts. Reopen twice, including the historical evidence when
complete. Fresh cohorts use distinct contents. Verify the installed
inventory before each run and after each success. Exclude the scripted
Home opening from both cost and call totals.

[Per-attempt results](evidence/live-operations.jsonl) retain the
failure. The two repair tasks are matched across surfaces within each
cohort. Keep the earlier failure even when the new cohort succeeds.

| Cohort | Task | Standalone verified / attempts | Home verified / attempts | Standalone / Home elapsed ms |
|---|---|---:|---:|---:|
| 1 | Parent comparison | 6/6 | 6/6 | 3,468 / 3,345 |
| 1 | Clean | 20/20 | 20/20 | 18,223 / 17,341 |
| 1 | Two omissions | 20/22 | 15/18 | 27,047 / 14,218 |
| 2 | Parent comparison | 6/6 | 6/6 | 3,302 / 4,028 |
| 2 | Clean | 20/20 | 20/20 | 15,944 / 15,931 |
| 2 | Two omissions | 20/22 | 20/22 | 20,722 / 18,646 |

In the first Home repair, `s0d` also returned observations that
conflicted with the originals. The two omissions were `s0w` and
`s1b`. All 36 calls settled. The host withheld repair and the cohort
stopped. No further call could make this a successful trial. In the
three successful repairs, 16 supported results after 18 starts became
20 after 22 starts. Each used 44 calls and read 108 values, of which
100 supported the final report. The second cohort used new versions,
values and identifiers. Both parent checks and both clean twenties
passed before either new repair.

### Four omissions at one hundred

On a fresh v971 inventory, first run both hosts with network egress
disabled and scripted model results. Then run the paired live pilot.
This is a separate stress case after the second successful pair of
clean twenties. It does not repeat the earlier cohort or the broader
single-repair qualification sequence. Omit the fifth slot on four
comparisons in different sections. Withhold approval unless the exact
four subjects, four further independent checks and the new 104-start
limit match. Use one decision and no retries.

| DeepSeek Flash | First verified / starts | Final verified / starts | Priced calls | Elapsed ms | Microcents |
|---|---:|---:|---:|---:|---:|
| Standalone | 92/96 | 100/104 | 208 | 72,185 | 1,203,781 |
| Home | 92/96 | 100/104 | 208 | 72,997 | 1,016,256 |

In both cases the initial 476 successful reads included 460 supported
observations. The final 516 included 500 supported observations. Verify
every subject, revision, selected recheck, original observation and
superseded attempt. Reopen twice. Both histories matched the ledger
and neither left unknown or pending exposure. This sample used a
real model. The earlier clean 100-position timing sample had no network
traffic. Those durations answer different questions.

## Twelve project controls

Use [disposable ParcelDesk and CueRoom fixtures](after-merge.md#engineering-controls).
The first local run omitted explicit garbage collection for the memory
experiment. The next lost a line ending in a disposable worktree.
Repeat with garbage collection exposed and the original bytes restored
from the fixture commit before applying the controlled edit. Neither
setup error counts as a candidate failure. Keep the [42 local measurements](evidence/project-rechecks.jsonl)
and the [registered assignment](engineering-projects.md) distinct.

| Case | Local result and next constraint |
|---|---|
| N01 and N03 | Four text identities lost on the seed, none lost after correction, all four lost after restoration. Both invalid inputs rejected and both depots preserved only on the corrected version. |
| N02 | Stale reads on schedules 3, 7 and 11 disappeared with the flush barrier. Omitting the template still failed all 11. |
| N04 and N10 | Violations across five paths went from 0/2/4/0/2 to zero on all five, then returned. Keep a separate owner decision on the broadcast exception. |
| N05 | Three input sizes, cold and warm, four implementations. Only full rebuild and single pass did equal work with an exact digest. On 50,000 cold rows the sample fell from 231.198 to 5.395 ms. Skipping rows and using stale data both failed. |
| N06 | The corrected preview never moved locked B. The normal preview still proposed B and left D blocked. |
| N07 | Two stale approvals refused. Retain staged and unrelated local work. |
| N08 | Interruptions after commit, during staging and before acknowledgement exposed 100, 100 and 200 durable rows. All reached 300 applied once on eligible recovery. |
| N09 | Two distinct byte digests on a case-insensitive Darwin volume. Linux and Windows remain unobserved. |
| N11 | All 26 live-worker configuration cases passed in `src/config/resolve.test.ts`. The [earlier 150-case matrix](after-merge.md#engineering-controls) remains separate. |
| N12 | Replay the [24 starter inputs](evidence/merge-starter.jsonl) through installed `d43d54038`. Eighteen exact verdicts and six refusals before start. Platform names in this test are input labels. |

### Project decisions with real models

Use [the packet generator and exact grader](../../../../../tools/coordination-controls/project-cases.mjs)
in fresh in-memory Relavium workflows. The 356 [recorded cases](evidence/project-checks.jsonl)
retain the input digest, output, ordered marks, price, token pairs and
missing usage. Score the whole case only when all four keyed decisions
and integer counts match. A missing report loses all four marks. Keep
tool access and retries disabled. Each team has the same four records.
One agent returns a keyed object. Four return one object each, merged
in declared order. No model sees the answer key or another vote.

The first block used Flash off, 600 output tokens and width four.
One validation failure on N03, seed 2, four readers, left a fourth
request without final usage. Three receipts cover 8,175 microcents.
Retain the full 9,200,000 microcent workflow ceiling separately.
Exclude this task in both methods of both later routes. Keep the earlier
60th pair and the failure. The revised instructions give an explicit
answer shape, ask for independent verification, use width one and
4,096 tokens with Flash low or Haiku native. Those changes are joint.
This cannot isolate a causal effect of effort or concurrency. An early
dispatcher stopped at a ledger boundary while another seed was active.
Continue unstarted cells with distinct seed ownership after checking
the existing receipts. No reservation was reused.

| Model and shape | Completed | Exact cases | Exact role answers | Priced calls | Microcents |
|---|---:|---:|---:|---:|---:|
| Flash off, one | 41/60 | 10/60 | 86/240 | 60 | 508,455 |
| Flash off, four | 58/60 | 10/60 | 100/240 | 239 | 663,630 |
| Flash low, one | 59/59 | 51/59 | 212/236 | 59 | 3,937,650 |
| Flash low, four | 54/59 | 38/59 | 193/236 | 232 | 9,768,120 |
| Haiku native, one | 59/59 | 14/59 | 99/236 | 59 | 7,337,300 |
| Haiku native, four | 59/59 | 2/59 | 52/236 | 236 | 9,709,100 |

Each cell below counts exact cases across five runs. N03 has four in
the revised block. Count distinct four-record inputs after stripping
the revision label. Repeated content measures repeatability. The role
labels alone do not establish independent engineering work.

| Project | Distinct blocks of five | Flash off one / four | Flash low one / four | Haiku one / four |
|---|---:|---:|---:|---:|
| N01 | 5 | 0 / 0 | 5 / 5 | 0 / 0 |
| N02 | 5 | 0 / 0 | 4 / 5 | 0 / 0 |
| N03 | 5 | 1 / 0 | 4 / 3 | 0 / 0 |
| N04 | 3 | 0 / 0 | 5 / 0 | 0 / 0 |
| N05 | 5 | 2 / 0 | 0 / 1 | 0 / 0 |
| N06 | 5 | 0 / 0 | 5 / 5 | 0 / 0 |
| N07 | 5 | 4 / 5 | 5 / 5 | 4 / 2 |
| N08 | 3 | 0 / 3 | 3 / 0 | 0 / 0 |
| N09 | 1 | 1 / 0 | 5 / 5 | 5 / 0 |
| N10 | 3 | 1 / 2 | 5 / 4 | 0 / 0 |
| N11 | 3 | 1 / 0 | 5 / 5 | 0 / 0 |
| N12 | 1 | 0 / 0 | 5 / 0 | 5 / 0 |

All five N04 four-reader Flash low failures ended in output validation
with a final receipt at 4,096 output tokens. No automatic retry or
higher ceiling was granted. N05 also exposed confusion between rows
processed and rows missed. A valid schema is insufficient for either
semantic correctness or a claim that a change is safe.

### A different division of work

The [diagnostic workflow](../../../../../tools/coordination-controls/diagnostic-rehearsal.mjs)
uses four tool-free readers, width two, current and stale records,
a declared-order merge, a local transform, an approval gate and a
conditional report. Readers extract the current revision and two
literal integers. The transform checks caption limits, computes
missing rows, separates durable and acknowledged boundaries, and
classifies intermittent CI. The fixture decision compares each row
and the merge with an independent snapshot. A rejected decision
returns a null report. It grants no other action.

- In the [initial ten trials](evidence/diagnostic-rehearsal.jsonl)
  both models passed five cases each, including one refusal. The
  gate checked inclusion of the displayed lines. A contradictory
  extra summary survived that check in review. Historical evidence
  does not bind a complete preview.
- Freeze the expected report. Change the input revisions, pairings
  and stale alternatives. Bind the complete prompt including heading,
  order and wording. In [ten fresh trials](evidence/diagnostic-bound.jsonl)
  both models passed five cases each. Keep the digest of the observed
  message. Two planned refusals withheld both reports. Local mutations
  for changed heading, extra summary, old revision, wrong count and
  reordered join fail closed.

These twenty runs cover a narrower extraction and verification problem.
Do not credit them as repaired project answers. Use this pattern for
deterministic checks, and continue measuring whether independently
assigned interpretation improves a user's actual task.

## Blind grading

Seal the [32 new records and ballot](../../../../../tools/coordination-controls/receipt-audit.mjs)
before judging. Each rater sees the same records in a separate random
order with no route, expected result, mutation label, peer explanation
or prior vote. Each judgment uses a fresh one-node workflow capped at
768 tokens. Permission, time, attempts, format and evidence must all
pass. The [64 judgments](evidence/receipt-audit.jsonl) are diagnostic.
A deterministic mismatch cannot be waived by agreement. Reject missing
votes as grading evidence and keep them distinct from negative votes.

| Judge | Binary matches | False accept | False reject | Missing vote | Exact reason on 13 single-rule faults |
|---|---:|---:|---:|---:|---:|
| Flash off | 24 | 1 | 1 | 6 | 3 |
| Haiku native | 28 | 3 | 1 | 0 | 1 |

At least one ballot failed or was missing on 11 of 32 records. Both
judges matched the final decision on 11 of the 13 single-rule faults.
For example, Flash rejected the wrong audience while passing the
permission check. Haiku rejected an expired record while passing its
time check. Score the specific reason separately. Malformed bodies
with more than one plausible failing check lack a unique reason.
Never use these votes alone to admit an unseen block. Keep ballot
definitions immutable and each reader's schema isolated across trials.

## Usage reconciliation

All numbers are local estimates in microcents. The initial scripted
Home greetings and all simulated traffic are excluded. The one unknown
call retains its workflow ceiling separately, including the possibility
of overlap with the three known charges. No billing reconciliation or
automatic replay is implied.

| Evidence block | Runs | Priced calls | Microcents |
|---|---:|---:|---:|
| [Installed live sessions](evidence/live-operations.jsonl) | 14 | 772 | 4,061,253 |
| [Project cases](evidence/project-checks.jsonl) | 356 | 885 | 31,924,255 |
| [Blind ballots](evidence/receipt-audit.jsonl) | 64 | 64 | 2,427,691 |
| [First diagnostic flow](evidence/diagnostic-rehearsal.jsonl) | 10 | 40 | 851,285 |
| [Bound diagnostic flow](evidence/diagnostic-bound.jsonl) | 10 | 40 | 851,885 |
| Total | 454 | 1,801 | 40,116,369 |

Keep the 9,200,000 microcent ceiling distinct from the amount above.
The local test suite recomputes the exact binary grades, project cost
from the delivered token counts, decision digests and failure
denominators. It also rejects changes to recorded scope and dropped
negative controls.

## Decisions and limits

1. Keep the account optimization and both independent admission
   checks. Do not reuse identity decisions across dispatches. Measure
   event-loop delay and store calls again under contention before
   changing where native reads run.
2. Offer one priced repair only for eligible missing readings.
   Explain a conflicting observation and preserve its evidence.
   Never silently expand the hard cap, turn a disagreement into a
   missing reading or assign a dispatched check a different premise.
3. Preserve unresolved charges across reconnection. Compare subsequent
   provider evidence to the original request before closing any hold.
   Keep earlier [exposure](reader-time-and-triage.md#usage-in-this-study)
   separate. A new request cannot establish what was charged previously.
4. Keep model votes advisory. Require complete negative and positive
   controls and credible independent interpretation before releasing
   unseen tasks. Retain the existing routing defaults. Separate local
   calculations from extraction when the contract permits it. Do not
   infer the ideal team size or a universal effort setting from this sample.
5. Preserve the [registered campaigns](../remaining-action-plan.md#post-merge-order).
   The 1,939 original unsubmitted slots, 128 transfers and 2,200
   unseen submissions remain separate. Neither these probes nor model
   votes count as human observations. The [operator study](../operator-study.md)
   needs eight participants including screen reader users. The full
   twelve-project protocol still requires independent ownership, real
   edits, isolation, multi-platform evidence, per-role review, interrupted
   writes, refusal, verification and rollback on qualifying hosts.

## Reproduction

The final focused pass covered 201 core and 319 CLI tests, type checks
for shared, core and CLI, changed-code formatting and lint, engine
dependency restrictions, import fences and test isolation. The two
review rounds for each implementation step included a separate safety
review. These local checks do not establish release or platform coverage.

Run `node --test tools/coordination-controls/*.test.mjs` for local study
checks. These tests consume only the recorded observations. No provider
account is needed. The live runner used isolated local home directories,
read-only provider access and separate reservation files outside the
repository. It is not part of the shipping package. Never place customer
content, account records, prompts from real work or secrets into the
study. See the [engineering procedures](engineering-projects.md) for
the additional requirements of a qualifying session.
