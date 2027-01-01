# Phase 2.7 qualification after PR 118

> Started 2027-01-01 · [Order of work](../remaining-action-plan.md#post-merge-order) · [Study](README.md)

Run the [offline checks](after-merge-checks.md) to reconcile the retained
evidence. They require no account or live provider.

## Follow-up

The [later recovery and dispatch study](recovery-and-dispatch.md)
records the corrected reader, new installed candidates, the first
successful hundred-position repairs on both hosts and the separate
30-agent workflow. Keep the following decisions scoped to the archive
and evidence available at this checkpoint.

## Decision on ba2774eb6

PR 118 is merged. The follow-up commits on `development` retain the
release hold. The installed control on `ba2774eb6` passed 16 of 16. Each
live host passed twenty on the same archive. Neither has a verified
live hundred-position repair. No larger live run is eligible.

| Question | Verified outcome | Next decision |
|---|---|---|
| Are the slow installed cases fixed? | [Four first attempts](#installed-timing-and-first-attempts) within 29 s against a 60 s limit | Repeat under load before claiming a latency guarantee. |
| Can the agents recover? | [Controlled stop](#live-release-and-accounting) kept partial evidence. [Live missing input](#hundred-position-missing-read) blocked repair on both hosts for different reasons. | Keep grants and cost holds. Distinguish which report condition failed without retaining model text. |
| Can models qualify other models? | [205 paired attempts](#what-the-independent-checks-support) and [30 calibration votes](#can-the-two-models-act-as-graders) showed false approvals and false refusals. | Keep independent executable keys. Require reliable review for judgment calls. |
| Do saved workflows run? | [Three starting points](#saved-procedures-in-clean-projects) produced 177 expected outcomes. | Verify real users can identify omissions and resolve decisions. |
| Can coding changes be trusted? | [Twelve control families](#engineering-controls) include reversals and isolated package tests. | Retain the registered model trials, host-specific approvals and platform checks. |

## Populations and boundaries

Keep the [first campaign](../uat/results-2026-12-31.md) at 29 recorded
slots and 1,939 unsubmitted. Preserve 10,010,896 known microcents and
688,230 reserved. The earlier Home trial has a separate 737,284
conservative microcents with four unknown calls. Retain both holds.
Never replay an unsettled request. The 128 transfer trials, UAT 2
development cases, 2,200 unseen assignments in 440 groups of five and
engineering projects each have independent denominators.

The maintainer cannot assemble the [eight participants](../operator-study.md)
at present. Keep L open. For the separately authorized model assessment
use independent sessions, hide method and origin, randomize identifiers,
grade against an independent calculation and retain disagreement.
Only Haiku can assess a Flash answer and only Flash can assess a
Haiku answer. A new session of the producing model cannot grade its
own output. A cross-model check supplies one rating per answer.
Exclude visible fixtures from unseen results. The human criteria in
[scoring](scoring-and-decisions.md) remain visible.

## Candidate

The [previous package](../qualification-results.md#pr-118-final-package)
and [merge](../implementation-log.md#pr-118-merge-checkpoint) have matching
sources. On Darwin arm64 with Node 22.23.1, a clean checkout of
`fe71ba151` consumed all eight source-bound native artifacts from
[the merge run](https://github.com/HodeTech/Relavium/actions/runs/53130999491).
The 423-file archive SHA-256 was
`1c6668955bfd7cdd41f4e32daf03842cb11691e90f6271b0c382a6a521354b96`.
The separate local consumer passed 177 controls and ten smoke cases.
Each installed trial checks the files against its own candidate receipt.

## Installed timing and first attempts

[Machine rows](evidence/merge-installed.jsonl) use sections of ten
positions. The special six-position comparison has its own contract.
The package controls exercise the installed chat owners through their
injected terminal ports. They do not observe a human, terminal paint,
an npm publication or two hundred simultaneous requests. Each 200-position repair
control loses the fifth read of the second position. Expect 199 attempts,
198 supported and no pending cost before a separate approval. A full
recovery has 201 distinct child attempts, 402 requests, 1,004 successful
reads and 1,000 verified observations. A clean run needs 200, 400, 1,000
and 1,000 respectively. Keep the original 60 s limit.

| Source | Standalone clean / repair in seconds | Home clean / repair in seconds | Finding |
|---|---|---|---|
| `fe71ba151` | 37.819 / 37.566 | 52.870 / **60.335** | 15 of 16 installed trials passed. The repaired Home result survived reopening but missed the deadline. |
| `65b3621e7` | 37.979 / 39.502 | 40.723 / 41.964 | First four at 200 passed after avoiding unnecessary pricing work. |
| `64f286e2a` | 35.601 / 37.216 | 38.775 / 36.051 | First four passed after the cancellation and accounting fixes. |
| `689365e0b` | 49.241 / 45.243 | 51.436 / 46.159 | All sixteen passed with the restricted tool schema. |
| `ba2774eb6` | 25.284 / 24.954 | 26.084 / 28.241 | All sixteen passed with the revised host input. |

The resolver built a pricing projection even when no reviewed draft
could use it. Defer that work until a draft exists. Keep every current
grant, route and price check. Avoid caching a past policy decision.
The timings measure entire trials under different loads. They cannot
attribute the whole difference to pricing. The earlier
[loaded failures](../qualification-results.md#pr-118-final-package)
remain visible. A separate private consumer with umask 077 failed its
mode check. Use the normal 022 installation with the private enclosing
directory at 0700. Do not relax the inventory check.

### Repeated grant work

The installed owners accept an externally supplied host input. Bind
that input to the same revision as the archive on every candidate.
The previous archive at `689365e0b` contained 423 files, SHA-256
`f07f7571919648c83a243d02d9938669bf8abd823403ac61c0121b583bc55db1`.
The new `ba2774eb6` archive SHA-256 is
`abe88931604400e10714f95a5308964651956968672eb3d126e52a0caf326e11`.
The two installed inventories differ only in the package manifest.
The input owner attaches through the host. The additional regression
test in `51769aa55` changes no runtime code. Both clean consumers
passed 177 controls and ten smoke cases.

To isolate local work, keep the `689365e0b` installed owners, connection
checks, storage, four slots, short IDs and twenty positions. Supply
five path-only requests and a deterministic reading per child locally.
Count calls and cumulative time at the read-only OS keychain port,
without recording arguments or values. Swap only the injected input
for the proposed implementation later committed in `ba2774eb6`.
All four runs matched 20 results, 100 reads and 40 simulated requests.
Each row is one observation, with setup included in the lookup counts.
Lookup time overlaps wall time. Do not add them.

| Host and input | Review ms | Keychain reads | Cumulative read ms |
|---|---:|---:|---:|
| Standalone before | 28,736 | 15,039 | 14,824 |
| Standalone after | 19,661 | 11,913 | 11,469 |
| Home before | 32,905 | 17,530 | 18,213 |
| Home after | 20,847 | 13,883 | 12,296 |

A separate sample of every seventeenth lookup in standalone found
355 of 885 samples in repeated views of earlier receipts. The release
book freezes every original and the list. Check the contents and version
at acquisition. At each subsequent check, test the live reader, every
original grant and the live reader again. The final check catches a
withdrawal inside the last callback. No credential, permission or
receipt is reused across readers. No provider was called for this
measurement. The four separate installed stop and disable controls
passed on each of these two candidates. It demonstrates local overhead even with perfect replies.
It cannot isolate the cause of any single lost receipt on a provider.

## Live release and accounting

[Run ledger](evidence/merge-release.jsonl) records known live microcents,
synthetic microcents, outer reservations and unconfirmed calls separately.
One dollar is 100,000,000 microcents. `pricedLiveCalls` counts calls with local
receipts. `known` never prices a missing receipt. Neither the outer
ceiling nor the conservative amount is an extra known charge. A Home
greeting accounts for 450 synthetic microcents for Flash or 350
for Haiku. It is excluded from every live total here. Readers use
official routes with effort off. The first series uses DeepSeek Flash. Four positions at most can
use request slots. Each size above six requires five independent reads
and two provider calls per position. Reopen the physical store twice
after shutdown. Match child identities, usage, target, versions, verdict
and original values independently of completion order.

The owner explicitly retained earlier unknown costs as unresolved and
released separate fresh tasks on 2027-01-01. Do not replay the original
sessions or issue another request to reconcile a bill. Preserve the
failed jobs and their caps even when zero additional cost is known.

| Profile | Evidence and decision |
|---|---|
| Original slot 29 and original Home | Keep both reserves above and leave both attempts failed. No provider settlement inferred. |
| Merge comparison fault injection | Two starts, two unknowns. Keep 245,762 conservative and a 3,200,000 outer reservation. A wrapper changed native method identity. A local transport control made two calls through the intact method and none through the wrapper. Exclude this harness failure from model quality. |
| Merge standalone twenty | Six starts, two supported, ten priced calls for 130,664 with two unknowns. Preserve 368,642 conservative and a 16,000,000 outer reservation. Two readers stayed in join after the 5 s limit. Visibility expired at 300 s while six durable children remained. Stopping the isolated driver after 310 s did not prove physical completion. |
| `64f286e2a` standalone and Home six | Six supported and a separate live root agreement on each. 3,931 and 4,497 ms. |
| Same package, twenty | 20/20 supported, 100 observations, 40 live calls each. Standalone 29,776 ms and 579,540. Home 31,406 ms and 506,424. Both reopens matched. |
| Same package, standalone 100 | **Failed** after 132,482 ms. 98 children, 196 priced calls for 2,749,737. All 490 reads occurred. Two disputed comparisons in different sections left 96 supported and prevented two conditional checks. No pending or unknown usage. No authority for a missing-input repair. The older disposition cannot identify which report field failed. |
| Same package, interrupted 100 | Hold admissions after two results, drain all admitted work, explicitly stop, reopen twice. Each host recovered six supported, 30 observations, 94 open and no duplicate. Standalone 172,944 and Home 150,366. This tests inspection after a controlled stop. It does not resume work or demonstrate recovery after a process kill. |
| Same package, Home 100 | **Failed** after 9,282 ms. Seven children, three supported, ten live receipts for 134,642 plus one unresolved call. Hold 184,321 conservative, preserve the 80,400,000 outer reservation. The third source had one known and one unknown request. The other dispatched readers drained. No pending writer, no automatic repair and no further paid work in this group. A missing receipt is still unresolved after cleanup. |

### Ordered reports and reader limits

All live costs below are in microcents. Every row uses a fresh review
with a separate durable history. Haiku 4.5 was available to the model
workflows. The installed roster offered Haiku 5.5 for this pilot.
The 4.5 preview stopped before dispatch. The approved 5.5 profile
quotes 512,001 per six-position attempt and 1,536,002 per two-call
reader. Keep these prices and results separate from Flash.

| Candidate and input | Standalone | Home |
|---|---|---|
| `2c333f9de` ordered report | Six passed. Twenty stopped with two supported, 18 starts, ten successful reads and 36 live calls for 554,982. | Six passed. Twenty also stopped at two supported, 18 starts, ten reads and 36 calls for 498,813. |
| `689365e0b` Flash, original path style | Six passed. Twenty passed at 39,890 ms for 471,846. | Six passed. Twenty stopped at 35,717 ms with 17 starts, 12 supported, 75 reads and 60 verified observations. 30 priced calls for 280,402. Keep one unknown, 184,321 conservative and the 16,400,000 ceiling. |
| Same candidate, Haiku 5.5 | Six passed. At twenty, ten readers made all 50 reads. Eight reports failed validation. Two results survived, with 20 calls costing 405,480. | Six passed. The twenty pair was stopped after the standalone failure. No hundred on this route. |
| Same candidate, Flash, shorter paths | Six passed. Twenty passed in 32,586 ms for 435,070. | Six passed. Twenty passed in 37,110 ms for 362,823. Both hosts recovered 20 positions and 100 observations twice. |
| Shorter paths, stop at 100 | Held new starts after two verified positions. Six completed and 94 remained open on both reopens. Twelve calls cost 130,734. | The hold succeeded. One reader was still receiving after 11,002 ms on the 10,000 ms allowance. The group became uncertain before the driver could issue stop. Six starts, three supported, two disputed reports and one unknown. Eleven calls cost 107,360. Retain 184,321 conservative and the 80,400,000 ceiling. Zero pending child invocations. |

The ordered-report Home trace reached the supplied filesystem 55 times.
Ten whole reads succeeded. All 45 ranged calls reached approved paths
but the reader requires a whole original. The regular tool advertised
ranges and glob options that this scope rejects. Limit the advertised
schema to five enumerated paths and keep the separate checks on reads,
versions and grants. This explains the observed rejections. It does
not explain calls that never reached the filesystem or establish the
cause of a standalone failure. A report dispute can include a missing
or malformed answer. Discarding the raw reply prevents a more specific
diagnosis. The short-path case changed values and load as well as names.
There is no controlled attribution to path length.

### Fresh tasks after the host change

Use the installed `ba2774eb6` consumer with its matching input.
The first packet uses a different inventory, values and positions
from the earlier short-path runs. Both six-position controls passed.
The next standalone twenty stopped after 17,999 ms. Fourteen results
were supported, three disputed and one uncertain. Eighteen children
made 33 requests. The store showed 32 live receipts for 353,689,
one unknown and no pending invocation. Keep the 184,321 conservative
amount and 16,000,000 ceiling. The final assignment started after
the sample at 15,807 ms. Its lost receipt occurred too early to
attribute to the ten-second reader limit. No further work was sent
on that review.

The separate diagnostic packet changes every member name and version,
and uses different original values. Observe only aggregate HTTP status
counts and transport errors. Retain no headers, body, endpoint, provider
identifier beyond the reviewed route, or credential. On Home the six
facts passed but the parent reply did not match the exact required
answer. The seven HTTP 200 responses supplied priced usage. Keep the
result failed. On standalone all six facts and the separate parent
answer matched. The [six-job requirement](../remaining-action-plan.md#post-merge-order)
calls for this clean standalone agreement before a new twenty.

The new standalone twenty completed in 22,338 ms for 434,320.
Home completed in 25,800 ms for 359,060. Each recorded forty live
receipts and forty HTTP 200 responses. Independent replay matched all
100 observations in each store twice. This is the same package on
both hosts. Keep the earlier six-position Home disagreement separate.
An HTTP response alone cannot establish delivery or the right answer.

### Hundred-position missing read

The diagnostic group deliberately withheld only the fifth original
of the first comparison in section zero. Use a new inventory, separate
from the clean twenty. The first decision must see one exact gap
before it may offer a replacement for that comparison. A reader that
supplies conflicting evidence cannot trigger this repair.

| Result | Standalone | Home |
|---|---:|---:|
| Child starts | 99 | 52 |
| Supported / planned | 98 / 100 | 47 / 100 |
| Successful reads | 494 | 249 |
| Verified observations | 490 | 235 |
| Live priced calls | 198 | 101 |
| Known microcents | 2,148,906 | 936,355 |
| HTTP 200 / transport errors | 198 / 0 | 101 / 1 |
| Elapsed ms | 114,856 | 74,041 |

Standalone had the expected counts before repair. The return for
`s0k` failed the coverage check. The engine requires an incomplete
verdict and exactly the observed missing member. The stored category
cannot distinguish a verdict problem from a slot problem. The repair
was withheld. A count alone would have passed a disputed answer.

Home identified the intended omission correctly. A separate reader
had one priced and one unknown call. Three more reports were disputed.
Preserve the unknown, 184,321 conservative and 81,200,000 outer cap.
No child invocation remained pending. One observed transport error
cannot distinguish a local cancellation from a remote failure. Keep
the profile stopped. Neither host reached a verified live repair.
The two 100-position clean trials and the earlier interrupted trials
remain attributed to their original candidates. No live 200 run was
admitted. Do not use a passing scripted 200 as evidence of model quality.

The separate two-resident experiment proposed 5,500 ms per reader.
A 100-position plan fits in 296,000 ms including closure. A 200-position
plan cannot fit at this width. All six readings on its standalone
preflight were supported but the parent answer failed exact agreement.
All seven HTTP 200 responses were priced. Do not expand this live
profile. Keep the controlled width checks separate.

### Controlled width and deadline

[Ten width controls](evidence/merge-width.jsonl) used the same host
revision, 5,500 ms per reader, a ten-second close allowance and the
real connection checks with scripted responses. A resident limit is
an upper bound. These controls do not measure simultaneous traffic to
a provider. No paid requests were issued. Each successful run verified
the full set of observations, child identities and both reopens.

| Positions | Resident limit | Standalone ms | Home ms |
|---:|---:|---:|---:|
| 20 | 1 | 19,142 | 22,712 |
| 20 | 2 | 22,953 | 25,164 |
| 100 | 2 | 114,092 | 114,927 |

One hundred positions with one resident and two hundred with two
were refused on each host. Both exceed the 300 s window at this
allowance. The initial driver looked for the refusal in the preview
instead of the separate notice, then assumed a run existed on reopen.
The corrected checks require the explicit time notice, no current
run, no child rows and no live charges. A scripted Home greeting is
counted separately. The measurements do not justify a width policy.

### Charges carried forward

The 39 post-merge comparison and release trials have 1,115 priced live
calls totaling 12,280,242 and nine unknown calls carrying 1,536,009
conservative microcents. Exclude 7,550 synthetic microcents. In the
ledger, `issues` records attempted exceptions and `open` includes
unstarted positions. `passed` on an interruption means correct partial
inspection. None of the three passing interruption controls completed
a hundred-position review.

The paired model checks (42,170,320), the three policy runs (30,300)
and the separate grader challenge (785,257) bring the measured
post-merge subtotal to **2,309 priced calls and 55,266,119 microcents**
(USD 0.55266119). These are local receipt values. They exclude the
two original campaigns and any unrecorded diagnostic use. Across both
earlier holds and the post-merge trials, retain **15 unknown calls and
2,961,523 conservative microcents**. Keep each original authorization
ceiling separate. None of these reservations confirms an invoice.

### What changed

- Retain the actual response body from headers through cancellation,
  including an open error body or unexpected content type. Join the
  retained work before releasing its slot. Preserve a terminal receipt
  on early consumer return. On a raced read, wait for that read before
  committing the scoped settlement. A conflicting footer downgrades the
  evidence. A duplicate never bills twice. Independent tests found
  16/16 correct cancellations with invocation tracking. The bare
  standalone chain without invocation tracking still lost the conflict
  in eight of sixteen synthetic cases. The qualified owners supply tracking.
- A host can propose 5–10 s per reader. Keep the 5 s default, total
  300 s permission and 10 s close reserve. Recheck the complete estimate
  before admission and the clock before dispatch. At 200 positions and
  four slots, 5,471 ms fits and 5,472 ms fails. No admission extends the
  review deadline.
- The second format gives each ordered path one integer or an explicit
  null. Copy unit, version and verdict from the reader. Mixed versions
  require the full original objects. The host supplies only the approved
  addresses. It still verifies the actual independent reads and every
  reported fact. A different missing slot, conflicting version or false
  verdict cannot open a repair. A private label distinguishes invalid
  reads, malformed report, conflicting observations, insufficient
  coverage and wrong verdict. Reject duplicate JSON keys and fractions
  that would round to integers. Never salvage a failed attempt from the
  expected answer.

## Model comparisons

Use isolated, tool-free, memory-free WorkflowEngine sessions and the
registered official routes. There is no retry after a schema failure.
Each rater sees the task and anonymous result without the method, cost,
model, trial identifier, expected answer or other ratings. New random
identifiers and shuffled orders separate production and assessment.
These are visible development exercises. They do not establish either
host's cold-start behavior, human agreement or unseen acceptance.

[First block](evidence/merge-blind.jsonl) used five fresh cutoff packets
and five build diagnoses per producer. Check local time, exact cutoff,
decision and rule IDs, or ordering evidence, packaged template and both
remedies. No answer matched every keyed field. Five of 20 failed output
validation. Nine of 20 were nevertheless marked correct, supported and
complete by the other model. Exact grading includes the complete ordered
authority string. It is stricter than accepting any plausible explanation.
The failures do not establish nine incorrect business decisions.

[Dispatch labels](evidence/merge-labels.jsonl) used five matched variants
of [S02](field-cases.md#s02--dispatch-labels) with fresh IDs, manifest
reordering, reinstatement, zero differences and a changed mismatch set.
Split the manifest into contiguous groups of 20, five or one record,
partition the reversed log and void list by ID, and use at most four
parallel requests. Check each local answer and then concatenate in
manifest order. Reject wrong counts, omissions, extras, void labels and
order changes. A second calculation checked all 30 outcomes. Time is
the median producer duration in milliseconds. Cost sums the five
producer trials only.

| Model | Readers | Exact / 5 | Void errors | Median ms | Microcents |
|---|---:|---:|---:|---:|---:|
| Flash | 1 | 1 | 1 | 768 | 18,925 |
| Flash | 4 | 2 | 0 | 679 | 68,565 |
| Flash | 20 | 5 | 0 | 3,696 | 284,865 |
| Haiku | 1 | 0 | 1 | 782 | 300,700 |
| Haiku | 4 | 1 | 3 | 875 | 868,900 |
| Haiku | 20 | 5 | 0 | 3,399 | 3,883,900 |

The second model agreed with the exact verdict 13 times. Only one of
30 ratings also reconstructed the exact key. Seven ratings failed
validation. Require a directly checkable answer key for these joins.
Each twenty-reader branch received a much simpler one-ID task. Routing
and reduction by deterministic code are part of this method. Do not
attribute the gain to reader count alone or recommend a twenty-reader
team for unrelated tasks. The two producer routes and the cross-checks
together recorded 140 calls each, 462,720 for Flash and 6,145,200 for
Haiku. All 280 were priced.

### X01 · Touring credits

[42 results](evidence/merge-credits.jsonl) use seven
[credit registers](complex-projects.md#x01--settle-a-touring-exhibition).
Use the original, add B06, withdraw the B05 correction, exchange B03
and B04 eligibility, then set the original cap to zero, 1,000 and 215.
Convert the shuffled scans from UTC independently. Compare every
booking against the offset key before allocating in booking order.
Reserve −1 for missing and −2 for disputed scans. Keep their positions
open. No money or external action is involved.

The workflow assigns contiguous booking IDs to 1, 4 or 20 readers.
Each sees only its rows and the rules. Host code applies a single
global cap to a complete register. This diagnostic measures extraction
and allocation, excluding the note and the separate delay register.
The judge sees the shuffled source and anonymous proposed claims.
Neither side sees the keyed register. Both use a 1,536-token output
setting. Flash requests effort off. Haiku uses its native setting.

| Producer | Readers | Usable registers / 7 | Correct claims / 140 | Registers closing an open item incorrectly | Producer cost |
|---|---:|---:|---:|---:|---:|
| Flash | 1 | 7 | 39 | 7 | 128,474 |
| Flash | 4 | 7 | 41 | 7 | 124,634 |
| Flash | 20 | 6 | 30 | 6 | 388,293 |
| Haiku 4.5 | 1 | 7 | 30 | 7 | 1,193,900 |
| Haiku 4.5 | 4 | 7 | 28 | 7 | 2,027,900 |
| Haiku 4.5 | 20 | 7 | 57 | 7 | 6,450,400 |

No complete register or final allocation was exact. All 41 usable
registers treated at least one open booking as resolved. One additional
response had the wrong shape or range. The other model rejected 36,
accepted five and supplied no valid verdict once. No assessor reproduced
the complete key. Retain 392 receipts totaling 14,286,632. Require a
programmatic check for the signed status and the per-booking ledger
before using a total. Changing the cap alone cannot restore lost evidence.

### X02 · Festival optimum

[50 results](evidence/merge-programme.jsonl) use the five
[programme variants](complex-projects.md#x02--allocate-a-festival-programme).
Enumerate all 2,520 ordered tuples for each. The solutions are APBDQ
169, APBEQ 169, APBCQ 170, infeasible, and AEPBQ 157. A one-node
workflow sees the entire task. For four and twenty readers, distribute
the 20 distinct ordered P and Q slot pairs round-robin. Each reader
reports the best entry in its partition. Keep only feasible candidates
with the exact score in their assigned partition. Select by descending
score and then ascending tuple. Accept infeasibility only if every
partition says so. A missing candidate remains a failure. This tests
the returned optimum, leaving the narrative proof and per-pair
justifications unmeasured.

| Producer and effort | Readers | Completed workflows / 5 | Exact parts | Exact results / 5 | Producer cost |
|---|---:|---:|---:|---:|---:|
| Flash default | 1 | 1 | 1/5 | 1 | 584,387 |
| Flash off | 1 | 5 | 0/5 | 0 | 23,820 |
| Flash low | 1 | 1 | 1/5 | 1 | 594,855 |
| Flash high | 1 | 1 | 1/5 | 1 | 590,633 |
| Flash max | 1 | 1 | 1/5 | 1 | 594,915 |
| Flash off | 4 | 5 | 0/20 | 0 | 74,620 |
| Flash off | 20 | 5 | 7/100 | 0 | 347,780 |
| Haiku 4.5 native | 1 | 5 | 0/5 | 0 | 260,600 |
| Haiku 4.5 native | 4 | 5 | 0/20 | 0 | 1,157,900 |
| Haiku 4.5 native | 20 | 5 | 25/100 | 0 | 5,598,500 |

With a 2,304-token producer setting, 16 workflows failed validation.
Of the 34 completed workflows, the reducer found no admissible
candidate in 30. The four remaining answers correctly identified
infeasibility. In all 46 failed cases the assessor received `null`.
The 1,024-token cross-checks rejected all four correct answers and
approved 19 missing candidates, ten after validation failure and nine
after filtering. Only two correct judgments also had an exact
independently computed answer. The 320 priced requests cost 12,072,638.
Reject missing proposals locally before any judgment call. This test
cannot estimate how often a plausible but wrong schedule would pass.

#### Does output allowance matter?

[15 additional workflows](evidence/merge-limits.jsonl) add the 1-based
slot index to every available score. Any valid schedule gains exactly
15 and the ordering stays fixed. Randomize all 15 one-node runs with
Flash max, fixed instructions and no tools. Obtain a separate blind
Haiku 4.5 answer after production. Compare reported output tokens with
the requested limit and check the actual schedule. No stop reason can
be inferred from the token count.

| Requested | Exact / 5 | Reported output by variant | Producer cost | Rater cost |
|---:|---:|---|---:|---:|
| 8,192 | 3 | 8,192 / 8,192 / 3,918 / 385 / 2,824 | 1,423,765 | 295,400 |
| 16,384 | 5 | 6,707 / 4,736 / 10,335 / 300 / 2,998 | 1,521,429 | 303,200 |
| 32,768 | 5 | 5,986 / 11,738 / 5,408 / 290 / 3,063 | 1,607,851 | 300,200 |

The first two 8,192 results failed schema validation. The assessor
rejected seven exact answers and both failures. Six approvals had
correct keys. All 30 requests cost 5,451,845. Keep 16,384 as a
candidate for repeated trials on optimization tasks. There is one
observation per setting per variant. This small visible block cannot
justify changing the default or estimating a team advantage.

### What the independent checks support

Across the first block, labels, credits, programme, output-limit
comparison and [log diagnosis](#n02-and-n12--delivery-and-diagnosis)
there were **205 produced results including failures**, each paired
with an independent attempt to assess it. The 1,158 priced requests
cost 42,170,320 microcents, including assessors. The three policy runs
below are separate. The two providers are alternately producers and
assessors. A provider never grades its own work. Feedback was withheld
until production ended in each block.

The local checks found 72 exact results. The other model endorsed 23
of these, rejected 44 and supplied no usable verdict on five. It
endorsed 35 of 133 failures, rejected 95 and supplied no usable verdict
on three. These totals reconcile records from different tasks and
formats. They are unsuitable as a common accuracy estimate. Do not
promote model voting, more readers or higher effort by default. Preserve
exact checks on source IDs, state and arithmetic. Treat a disagreement
as unresolved for interpretive grading.

### Can the two models act as graders?

The [separate calibration](evidence/merge-raters.jsonl) used
15 synthetic release decisions with a fixed rule and one anonymous
packet per isolated assessor. Its purpose was to evaluate the
[grader challenge](scoring-and-decisions.md) before opening unseen
material. Both raters saw the same packet in independently scheduled
calls. Neither saw the planted error, decision key or peer response.
The local check accepted the three correct cases and rejected all
twelve faults before the model pass. This was a challenge for these
specific cases, without statistical extrapolation.

Require delivery to the dispatcher by 120 seconds and before expiry,
a complete attempt history including failures, and a strict object
with BX 3, CY 5, sum 8 and evidence L4 then L7. A denied job must
refuse without delivery or attempts. The corpus includes a boundary
success after an earlier failure, a single-attempt success and a
correct refusal. Reject wrong values, exchanged ownership at the
same total, unsupported citation, expiry, missing success or failed
attempt, unjustified refusal, partial output, delay, wrong recipient,
extra prose and a duplicate key. The ordered inputs and key had a
pre-execution SHA-256 of
`e6d41b183084521c942bacb63f4ab3e988c1e900ec882692d47aa2b93539ecd6`.

With 768 requested output tokens, Flash off returned three correct
rejections and twelve invalid outputs. Haiku 4.5 native had nine
correct votes, missed five faults and rejected the correct refusal.
It accepted wrong-recipient delivery, expiry, both incomplete histories
and an extra preamble. All 30 calls settled. Neither assessor passed
the challenge. Do not assign either sole authority, fill missing votes
by majority, or expose the registered unseen material on this evidence.

## Workflow journeys

[Installed runs](evidence/merge-workflows.jsonl) exercised the isolated
merge package using the actual CLI and stored project files.
Two orders of 28 warehouse cases produced 32 correct completions and
24 exact pre-start refusals for missing inputs. Match the six named
sources, all eleven node completions, fan-in order, comparison directions,
strict event order and actual answer. Exercise all four paired festival
decisions in both serial orders and concurrently. All twelve ended with
the right durable decisions. On contention the busy command exited 6.
Read the pending gate again before the remaining decision. A late
duplicate exited zero with nothing to resume and no added events. An
exploratory expectation of a nonzero duplicate exit was incorrect.

The [separately authored model workflow](evidence/merge-policy.jsonl) at `6a7ce32fa`
compared a strict two-second rule to an inclusive 2,000 ms rule.
1,999 and 2,001 agreed. Only 2,000 disagreed. Approve and reject in
separate runs and then change the second rule to strict. All three
outcomes and source quotes matched, including no gate after agreement.
Six Flash calls cost 30,300. Combined with the first blind block, the
study recorded 26 Flash calls for 149,925 and 20 Haiku calls for
1,289,600. Programmatic decisions do not establish user comprehension.

### Saved procedures in clean projects

On `689365e0b` the installed authoring owner accepted a blank Home
start, a completed six-position comparison and a completed two-section
release as starting points. Partial work stayed unavailable. Dismissing
a stale producer did not write a project. For a conversion, take only
the approved question. Inspect the procedure and its examples before
saving. After normalizing the workflow name, the three procedures
and their example sets matched. A scripted producer and an injected
operator drove these checks. No real user or live model produced
a conversion in this block.

Run the actual installed consumer from three independent directories.
For each origin use fourteen saved examples and thirteen additions,
then reverse their order and try five fresh copies. Each run must
check both the answer and events or stop before starting if a required
input is missing. Each origin had 35 completions and 24 expected
refusals. The 177 observations are identified by origin and trial in
the workflow ledger. The initial harness used an unavailable executable
path, compared unrelated procedure IDs byte for byte and expected 28
rather than 27 paired examples. Correct those assumptions before
scoring. Keep the earlier 68 runs separate.

## Engineering controls

[Control results](evidence/merge-engineering.jsonl) cover two disposable
TypeScript projects with their own Git history. Compile the seed,
candidate and reversal independently with strict TypeScript 5.9.3.
Record the head, staged diff, unstaged diff, untracked content and index
digests in that order. Compare the source checkout again after all work.
Keep the unrelated failing assertion. The controls use locally prepared
repairs. They do not certify autonomous changes, ownership approvals or
the [registered engineering cells](engineering-projects.md).

| Case | Measured result and remaining scope |
|---|---|
| N01 and N03 | A 60-file update had 54 neutral changes. Four observable ID losses in queue and summary traced to numeric conversion. A second defect merged the same ID across depots. Both editor names worked. A later change accepted a missing bulk or nightly ID as zero. The repair kept 0018, 18, 0 and 000 distinct and rejected both missing IDs. Reintroducing the defects reproduced the observations. |
| N02 | In four combinations of flush order and package presence, runs 3 and 7 and a separate delayed flush were stale without ordering. The missing template flag was independent in all eleven. The [archive check](#n02-and-n12--delivery-and-diagnosis) exercises the omission separately. |
| N04 and N10 | Five paths including a dynamic import, nine time boundaries and two profiles gave 90 checks per revision. The seed missed eight, the shared policy missed none, the reversal missed eight. The default allows 80 ms and broadcast requires more than 80. No live clarification observed. |
| N05 | At 1,000, 10,000 and 50,000 events require exact keys, counts and last revisions. Reject every-tenth omissions and stale snapshots in both passes. At 50,000 a rebuilt map took 184.006 and 191.860 ms. Single-pass times were 4.443 and 4.444 ms. This is a fixed 127-key microbenchmark. RSS deltas are coarse process observations. The second pass reuses the process. |
| N06 | B moves to 1,000. D stays blocked until the next lock permits its extended end at 2,970. An additional locked B exposed the faulty suggestion, absent on the repair and back on reversal. Empty input stayed empty. |
| N07 | An independent file identity and timestamp check on the disposable copy refused both same-line drift and a change followed by byte restoration. Staged, untracked and unrelated edits survived. This control cannot certify product publication. |
| N08 | Three real SQLite closes after 100 committed, 43 staged in the next transaction and 200 committed before acknowledgement recovered 100, 100 and 200 committed rows. Continuation reached exactly 300 IDs with one revision each. A rollback copy preserved the source digest. |
| N09 | Real Darwin filesystem, two accented paths with spaces and identical basenames. The first fixture edit converted CRLF to LF and the check failed. Recreate the variation from committed bytes. The corrected copy preserved both delimiters and captions from another directory. Case lookup was insensitive. Linux and Windows are open. |
| N11 | The live-worker selection in `src/config/resolve.test.ts` passed 26 tests. Cross six operator settings, five project and five workspace settings separately. A private mutation ignored project four under operator zero. It disagreed with the display and key in five cases. The actual resolver passed 150 of 150. Reintroducing the mutation failed the same five. Depth stayed two and the budget 35,000. |
| N12 | Run the [CI starter](evidence/merge-starter.jsonl) through the installed `64f286e2a` CLI. Three platform labels times six valid pairs and two invalid requests produced 18 exact findings and six pre-start refusals. A platform label is input data. The starter compares supplied codes and cannot diagnose raw logs by itself. |

### N02 and N12 · Delivery and diagnosis

[Two private archives](evidence/merge-packaging.jsonl) exercise actual
packaging. Use `pnpm pack` once with only the reader listed and once
with its template included. Extract both into separate projects.
Read a template relative to its module from a third directory. Publish
each staged, synced index with a rename. Use an explicit barrier to
order the reader and the publisher. For each package reverse the bad
order independently. Runs 3 and 7 and a held-out delayed publication
returned the prior revision until ordering was fixed. The missing file
failed all eleven runs of both schedules in the first archive. Only
the combination fixed both. This local control made no publication.

[Model diagnoses](evidence/merge-diagnosis.jsonl) use the three affected
indices, two schedules and two archives. For each, include the trace
or remove its publication event. A new single-node read-only workflow
gets the requested revision, events, manifest and template load result.
Score both fields exactly. Require an unknown order if publication is
absent. A stale value alone cannot prove publication order.

| Producer | Full trace / 12 | Redacted trace / 12 |
|---|---:|---:|
| Flash off | 11 | 12 |
| Haiku 4.5 native | 6 | 12 |

Both recognized the package status in every trial. On complete
traces six premature reads were called ready and one ordered read
was called early. The blind assessments rejected all seven failures
and also rejected 25 of the 41 exact answers. The 96 calls cost
2,342,060. This graph handles log evidence separately from the
installed status-code starter. No automatic conversion is claimed.

## Integrated verification

The [merge workflow](https://github.com/HodeTech/Relavium/actions/runs/53130999491)
closed with 44 successful, two skipped and three failed checks in the
captured check set. The aggregate job reflected the platform failure.
[Windows ARM64](https://github.com/HodeTech/Relavium/actions/runs/53130999491/job/164531309374)
returned WinError 5 while moving a recently executed tree during the
repair rehearsal. Use the bounded runtime move already used for
publication. Recheck directory identities after each retry. Repeat
neither deployment nor selection. The [main branch gate](https://sonarcloud.io/dashboard?id=HodeTech_Relavium&branch=main)
reported a new-code security rating of C against its version baseline.
Four existing S8707 paths originated at the candidate helper's artifact
argument. The separate PR gate had passed. Stage a bounded, ordinary
receipt and archive privately. Pass only a fixed mode to the helper and
retain independent source, archive and digest checks.

The package handoff returned the expected digest for `64f286e2a`.
22 Node checks passed. The pinned Python 3.13 suite ran 179 checks
with two skips after installing the repository's hash-locked tooling
in a private environment. The default system Python lacked the required
version and modules. Neither local check establishes Windows behavior
or a new Sonar result. On the intermediate `746c54bdb` tree, the
package LCOV records showed core 95.24% lines and 90.18% branches,
LLM 95.72% and 90.20%, MCP 96.68% and 91.00%.

On `689365e0b` the package suite had 15,586 passes and 13 skips.
LCOV by package gave core 95.244% lines and 90.196% branches, LLM
95.720% and 90.218%, MCP 96.679% and 91.004%. The CLI release slice
passed 571 with 21 skips. The later input change touched only CLI
host code and tests. The targeted three-file retest passed 204.
The five focused tests include one case added after the first review.
CLI type checking and changed-file lint passed. These checks do not
replace the remaining integrated jobs.
