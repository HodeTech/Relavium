# Reader authorization, team size and delivered evidence

> Development study · 2027-01-02 · Baseline `3497d46fb` · Source builds on macOS, Node 22.23.1

The [later owner decision](quality-first.md#r1-owner-decisions)
closed this study's interrupted attempt as failed without replay.
Keep its inclusive ceiling and unknown provider amount.

The host now does less synchronous work and gives input a turn between
reads. A planner can see the capacity for independent work and count
current reports. New fixed workflows require a normal finish and a nonblank
report before passing it on. **25 of 37 submitted workflows returned the
exact decision.** A completed run, a tool observation and a correct
decision answer different questions.

Keep these development controls outside the [registered cohorts](../remaining-action-plan.md#post-merge-order).
They do not qualify an installed package, an independent reviewer,
an operating system or the first-use experience.

## Where the time went

The [earlier 34,692 reads](scale-and-quality.md#synchronous-work)
came from a wrapped Home reader. That run saved totals without
individual stacks. It is impossible to assign each historical read
retrospectively. A fresh wrapped trace found **34,701**. A second
baseline with the same reader and no stack capture counted 34,689.
Inspection timers can trigger additional live checks.

During the active window the driver grouped the caller stack of every
store read by function. It kept counts only in the
[public evidence](evidence/reader-access.jsonl). These are calls to
the store wrapper. No count of prompts, distinct keys, logins, OS
syscalls or remote requests follows from them.

| Source of one lookup | Wrapped baseline | Exact baseline | Exact candidate |
| --- | ---: | ---: | ---: |
| Root connection in the active release check | 11,367 | 10,163 | 8,565 |
| Live catalog binding and native account witness | 11,367 | 10,163 | 8,565 |
| Selected inventory recipient | 11,367 | 10,163 | 8,565 |
| Retained connection guard | 300 | 300 | 300 |
| Resolve the key for a request | 200 | 200 | 200 |
| Reader session availability | 100 | 100 | 100 |
| Total | 34,701 | 31,089 | 26,295 |

The first three paths account for 34,101 of 34,701 reads (98.27%).
Each checks a different part of the active binding. Resolving the key
for the actual requests accounts for just 0.58%. Reducing dispatches
alone would leave the main cost intact. Never use captured stacks for
timing comparisons. Capture perturbs both timers and reader deadlines.

### Changes at the authorization boundary

- For the exact immutable reader, the first pre-observation check
  closes the member permission callbacks. A five-original batch now
  makes 32 live checks instead of 37. The decorated filesystem still
  needs twelve more, for 44 instead of 49.
- Share the closing dispatch check only for the captured scope and
  identical liveness function. Recheck spending and the live reader
  after member callbacks. A decorated scope keeps its full check.
  No authorization survives a callback that can change the source,
  another reader, an asynchronous wait or another request.
- Yield between originals and before each paid admission. Check the
  signal again before proceeding. Each physical read retains its own
  receipt. A transient lost permission, thrown guard or failed receipt
  invalidates the reader. A revoked original cannot turn into an
  eligible missing slot.
- The registry holds the identity of the immutable pair and functions
  in a weak map. It contains no password, positive grant or timestamped
  answer. No change to pricing, identity checks, admission limits,
  recipient selection or reader timeouts was needed.

See the [input controls](../../../../../apps/cli/src/chat/release-input.test.ts)
and [run controls](../../../../../apps/cli/src/chat/release-run.test.ts).
Tests include stop before the first send and between originals,
cancellation inside permission callbacks, a changed source, an
unrelated live function, approval withdrawal and a throwing witness.

### Paired measurements

Use the local release driver with a supplied input, simulated provider
traffic and a disposable history. Each position has five observations
and two simulated reader calls. Home has one additional scripted
greeting outside the reader totals. Require complete current results,
five reads per position, correct rechecks and settled ledger coverage.
A 25 ms process event loop monitor measures delay, including work
outside the timed window. It does not measure keypress-to-paint time.
The store timer includes the wrapper and restoration of the test home.
The two timestamps cannot isolate OS time.

The first paired blocks shared the machine with tests. Run the
candidate first in B and the baseline first in C. Use an exact reader,
the native store, no stacks and the same host and size within each
pair. The evidence groups files by name within each block.
All columns show baseline → candidate.

| Block | Host and size | Reads | Inside store, s | Elapsed, s | Longest delay, ms |
| --- | --- | ---: | ---: | ---: | ---: |
| B | CLI 20 | 6,237 → 5,283 | 5.725 → 5.903 | 11.632 → 11.409 | 3,748 → 631 |
| C | CLI 20 | 6,231 → 5,274 | 4.358 → 3.777 | 9.500 → 8.607 | 3,152 → 602 |
| B | Home 20 | 6,237 → 5,289 | 4.904 → 8.702 | 10.557 → 15.516 | 3,209 → 1,578 |
| C | Home 20 | 6,234 → 5,274 | 4.511 → 3.525 | 10.124 → 8.267 | 3,158 → 456 |
| B | Home 100 | 31,095 → 26,265 | 39.313 → 24.417 | 71.069 → 48.184 | 8,099 → 999 |
| C | Home 100 | 31,086 → 26,244 | 21.741 → 19.326 | 45.087 → 40.544 | 4,264 → 1,002 |

For Home 100 the two reductions in reads are 15.5% and 15.6%.
Store time still accounts for 50.7% and 47.7% of elapsed time.
The longest delay fell in each pair. A yield lets the monitor
sample more often (26 → 176 samples at 100). Treat the maxima as
diagnostics. **Home 20 in B took 47% longer**, above the 25% flag,
even as its peak delay improved. C did not reproduce the slowdown.
The untraced wrapped runs (pilot and D) had less room for safe reuse,
34,689 → 33,486 calls, 52.674 → 55.171 s. Do not promise a percentage
speedup from any one comparison.

On the candidate at **200 positions**, Home and standalone verified
200 each with 400 reader calls and 1,000 reads each. With the native
store Home took 78.479 s (36.562 s inside, 52,467 lookups, 811 ms
longest delay). Standalone took 86.398 s (42.290 s inside, 52,491
lookups, 922 ms longest delay). With a stub store the corresponding
totals were 13.656 s and 14.134 s. Do not subtract across separate
runs to estimate a saving. Both native totals exceed 60 s. The
[installed control](scale-and-quality.md#installed-performance-and-authorization)
has its own workload and limit.

Keep the unsuccessful interim stress run. Full stacks under concurrent
build and test load produced 90 attempts, 72 verified, 160 requests,
22,111 lookups and 11.350 s peak delay over 139.076 s. The driver
stopped before validating the ledger. No network was used in these
controls. Series A contrasts the stub and native store. D contains
the untraced candidate at 200 and a wrapped hundred.

### Repeats after the other Relavium suites stopped

Start the baseline first in E and the candidate first in F. The
other Relavium tests had ended. The machine still had unrelated
work. Sample the one-minute host load at startup and every ten
seconds. `loadRange` is the minimum and maximum of those samples,
rounded to two decimals. It is neither CPU utilization nor an
isolated measurement. `order` identifies execution order within B,
C, E and F, independent of how the evidence file is sorted.

| Block | Host and size | Reads | Inside store, s | Elapsed, s | Longest delay, ms |
| --- | --- | ---: | ---: | ---: | ---: |
| E | CLI 20 | 6,231 → 5,283 | 3.979 → 6.946 | 8.117 → 12.367 | 2,645 → 1,623 |
| F | CLI 20 | 6,231 → 5,286 | 5.434 → 7.977 | 10.602 → 14.028 | 3,681 → 793 |
| E | Home 20 | 6,231 → 5,265 | 4.234 → 3.623 | 8.704 → 7.332 | 2,808 → 503 |
| F | Home 20 | 6,237 → 5,286 | 6.018 → 7.269 | 12.057 → 13.758 | 4,121 → 1,311 |
| E | Home 100 | 31,089 → 26,283 | 23.235 → 28.755 | 46.414 → 54.076 | 3,334 → 1,303 |
| F | Home 100 | 31,089 → 26,286 | 26.478 → 29.458 | 50.762 → 56.539 | 4,849 → 1,432 |

**The total duration is still a concern.** Standalone 20 crossed
the diagnostic threshold in both orders (+52.4% and +32.3%). Its
mean time inside the wrapper per call rose from 639 to 1,315 µs
in E and from 872 to 1,509 µs in F. Time outside the wrapper also
rose by 1.283 s and 0.883 s respectively. The recorded loads differ
across the pairs. Neither the OS nor the yields can be singled out
as the cause. Keep the performance flag open.

Across all twelve pairs the candidate made fewer account reads and
had a shorter peak delay. Six total durations increased and six
decreased. For Home 100 the four baseline and four candidate medians
were 31,089 → 26,274 reads, 4,556.5 → 1,152.5 ms peak delay and
48.588 → 51.130 s elapsed. These small groups show no dependable
wall-time saving. The next control holds the requested
delay per lookup constant. A matched-load native replay remains open.

### Standalone delay control

Repeat CLI 20 in four blocks with a synthetic store, alternating
the baseline and candidate order. For each pair either return the
fixture immediately or request a 0.70 ms synchronous wait on a private
buffer per lookup. Reverse the order of those two conditions after
two blocks. Actual waits include scheduling delays. Other tests ran
on the machine. None of these lookups use an OS account.

| Requested delay | Median reads | Median elapsed, ms | Median peak delay, ms | Faster candidate |
| --- | ---: | ---: | ---: | ---: |
| None | 6,225 → 5,238 | 4,291 → 3,612.5 | 1,797.5 → 436 | 3/4 |
| 0.70 ms | 6,237 → 5,280 | 14,970 → 10,466 | 4,840.5 → 718.5 | 4/4 |

All [sixteen controls](evidence/reader-delay.jsonl) reached 20
verified positions and 40 reader and ledger calls. For each candidate
the test observed 80 yields between originals and 40 before sends.
The `member` and `send` tuples contain count, upper middle value and
maximum in milliseconds. The waits include other readers' work.
Do not sum overlapping intervals. In the delayed candidate runs the
upper middle values were 98–103 ms between originals and 229–275 ms
before sends. The no-delay control includes a slower candidate
(4.871 s versus 4.684 s). Neither condition reproduced a 25% slowdown.
The difference with the native runs warrants separate profiling of
native present-key latency, the resolver and other host work.

### Asynchronous feasibility

The [absent-account control](evidence/absent-account.jsonl) used the
existing keyring library on a random nonexistent service. No writes.
Warm both methods, rotate the order of synchronous, serial asynchronous
and four concurrent asynchronous reads, check every result for absence
and time the first zero-delay timer. Each block contained 480 lookups.
Across three blocks the synchronous runs took 3 ms with the timer at
3 ms, serial asynchronous 7–8 ms with the timer at 0–1 ms, and four
in flight 9–10 ms with the timer at 0–1 ms. Values are rounded.
An absent entry says little about the cost of retrieving a present
key. An asynchronous library call can free the event loop while total
time increases. Wrapping a blocking function in a promise still
executes it on the calling thread.

No asynchronous key lookup or cross-request sharing ships here.
Several current contracts return a boolean synchronously. Replacing
one with a promise could admit work before a decision. Preserve a
fresh final check until the owner can revalidate safely after a wait.

## Team decisions and report delivery

The [project tool](../../../../reference/shared-core/built-in-tools.md)
can offer the planner a first group after discovery. For one usable
scout and six independent required outcomes with three free slots, the
suggestion is three. A validated empty source uses zero and proposes
the normal join. A busy system with zero slots has no such evidence.
Queue approved work under the same limits. A join still checks live
receipts. Advice yields to actual reports if a page is full. A linked
review keeps its operator-selected reviewer.

Count review and verification jobs, current usable attempts, earlier
acknowledgements and continuations separately. Avoid adding repeated
pages to prior counts. An explicit number of reviewers, their
independence and a pinned model or effort remain part of the request.
The route comparison rejects an optional parallel proposal with more
assignments than independent sections. It is a preview. The live
planner receives guidance. Verify the actual team and provider setting.
The worker request reserve shares the engine limit with the planner.
A fresh revision can allow at most 28 worker requests before other
spending. One position can need several requests.

The default guidance favors one investigator for dependent work,
splits independently checkable outcomes and advises lower effort for
literal extraction and higher effort for conflict resolution when
the user delegates the choice. A long first draft consumed enough
of a narrow shared budget to prevent the workflow call in both
budget policies. Shortening the guidance restored both cases with
unchanged prices, caps and assertions.

[New fixed workflows](../../../../reference/cli/chat-session.md) require
normal, confirmed model completion plus a local nonblank check before
each handoff. A 16-assignment export has 16 model nodes, 16 local
checks, one input and one result. No extra model request is needed for
the check. The original task output IDs remain available. Tests reject
a valid-looking prefix after a length stop, a content filter, an
unconfirmed finish, a blank first report and a blank final report.
Legacy inline workflows keep their output policy with a separate warning.
These checks say nothing about whether a shipment or quotation is correct.

## Freight decisions with live agents

Use a new disposable directory with 16 empty files named by the
[synthetic manifests](fixtures/freight.json). Only `list_directory`
within the project was offered to the scout and reviewers. Synthesis
had no tools. Each run used the fixed project exporter, the CLI
inline engine and DeepSeek Flash. The scout precedes one, two or
four reviewers partitioned by lane prefix. The final reader receives
their reports. These are three, four and six model nodes respectively.
A graph with six nodes that can call the model does not imply six
simultaneously running agents.

Compute the decision independently. For each ID select the highest
revision before dropping holds. Subtract damage from gross, retain
net quantities of at least 50, sort by decreasing net then increasing
ID and take the first four. Check the exact ordered answer. Do not
repair order, guess missing items or extract plausible values from
free text. The [receipt checks](../../../../../tools/coordination-controls/reader-coordination.test.mjs)
recompute the reference from filenames, including an exclusion that
supersedes an earlier eligible shipment and a tie across the cutoff.

1. First case, one submission per team and uniform effort (`off`,
   `high`, `max`). Require `B2=67|D3=67|C2=61|C3=61`. With effort off
   the two-reviewer graph returned the right set in the wrong order.
   Four reviewers missed B2. One reviewer returned the correct answer
   with only one model request for that review. There was no second
   model request to consume a tool result.
2. Paired case, same team and effort matrix with changed quantities.
   Require `A3=70|B1=70|B2=67|D2=67`. Alternate the order within each
   pair. Hold the files, task inputs and graph checks constant.
   The revised prompts ask each inspector to read directly and ask
   synthesis to check exclusions, order and ties before shortening.
3. Transfer case, keep the revised graph. Change the quantities again.
   Require `C3=73|B2=67|D3=67|D2=62`. Compare asking the scout for
   all filenames with asking for counts only. Change only the scout
   instruction within each pair. Compare uniform `off` with `mixed`
   (only synthesis gets `high`). A prompt cannot enforce blinding.
   Intermediate answers were not retained as proof of isolation.

| Group | Submitted | Delivered | Exact | Last tool observed / expected | All markers present | Priced calls | Known USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| First | 9 | 9 | 7 | Unrecorded | Unrecorded | 65 | 0.03437336 |
| Paired, previous advice | 9 | 9 | 7 | 27/30 | 8/9 | 66 | 0.03136306 |
| Paired, revised advice | 9 | 9 | 8 | 27/30 | 7/9 | 66 | 0.03109242 |
| Transfer, full list | 5 | 4 | 2 | 10/17 | 1/5 | 36 | 0.01426558 |
| Transfer, counts only | 5 | 3 | 1 | 11/17 | 2/5 | 31 | 0.00856268 |
| Total | 37 | 34 | 25 | 75/94 recorded positions | 18/28 observed runs | 264 | 0.11965710 |

In the first two cases the one-reviewer teams scored 9/9, two
reviewers 7/9 and four reviewers 6/9. Uniform high and max each
scored 9/9 with 69 priced calls per tier at USD 0.03467220 and
0.03810025 respectively. Off scored 4/9 on those same cases.
The transfer case scored 1/6 with effort off and 2/4 with mixed
effort. Neither four-reviewer mixed team delivered the correct
decision. The two mixed teams with two reviewers never started.
There is only one observation per cell and only three related
manifests. Do not change default effort or infer a general ranking.

The paired improvement was one decision. Fewer complete sets of
tool markers were observed after the prompt change. A marker records
whether the last reported tool was `list_directory`, including on an
interrupted attempt. It cannot
establish a successful read, exactly one call, a particular input,
coverage or independent reasoning. An explicit missing-evidence
answer can be more useful than an invented ranking. Both fail the
exact decision test. Keep those categories separate in future work.

### Interrupted review and cost

The first two transfer failures stopped at synthesis validation.
In the third, the fourth lane reviewer (`reader-5`) failed validation
while `reader-3` had an outstanding request. Synthesis did not start.
Seven usage openings, six prices, two disposition notifications and
one conservative commitment were observed. The dispositions refer to
existing requests. The sanitized record cannot determine the provider
bill for the missing price or the invalid field. Keep this attempt
unresolved. The automatic stop prevented both remaining submissions.
Do not retry the interrupted request.

Of 37 submissions, 36 settled at USD 0.11824690 in total. The held
submission has USD 0.00141020 in known prices. Preserve its entire
USD 0.90 per-workflow ceiling, including those prices. An upper bound
for this study is USD 1.01824690. Do not add that ceiling again to
the known USD 0.11965710. Keep [earlier holds](scale-and-quality.md#charges-and-admission-decisions)
separate. These figures use local prices and caps. The provider bill may differ.

An offline regression recreates a validation failure after a sibling
has sent a request. Two openings produce one priced receipt and one
conservative commitment. The initiating validation error, sibling
cancellation and uncertain cost remain visible. A failed inline run
now directs the operator to `/cost` before retrying when the total
cannot be verified.

The [sanitized records](evidence/freight-delivery.jsonl) preserve each
planned cell, model request evidence, node status, token counts,
microcents and strict numeric rankings. A null ranking with delivered
output means a nonconforming answer. `pending` counts opening events.
`source` is recomputed from the case and assignment inputs. `packet`
and `graph` identify the original submission and rendered YAML by
digest. The check can verify their pairing without replaying a paid
request. It cannot reconstruct the original graph bytes from a digest.

## Action plan

Work in this order. Use the [phase acceptance gates](../../phase-2.7-agent-workflow-coordination.md#exit-gate)
for any change in release status.

### P0 · Keep authority and the answer correct

1. **CLI release owner, implemented and tested on development.**
   Keep same-operation reuse tied to the exact live function and
   source. Record store counts by role in an isolated test process.
   Retain wrapped, stale, rotated, revoked, aborted and throwing
   controls. A send after stop, wrong recipient, missing receipt,
   reused grant or a published partial set blocks release.
2. **Usage owner, partial.** Link every opening to its invocation,
   attempt, sibling disposition and last approved ceiling. Keep
   failed validation distinct from cancellation. The offline regression
   and operator warning are in place. Obtain the missing provider
   receipt or an owner disposition retaining the unknown amount before
   closing the held trial. Never infer zero from a disconnect.
3. **Authoring and execution, partial.** Fixed graphs check complete
   delivery. For a request requiring independent inspection, define
   the evidence contract before execution. Bind the required source
   version, task, attempt, tool, allowed count, success and truncation
   to host observations. Do not accept a self-reported read. A missing,
   repeated, wrong-version or truncated read must produce an explicit
   gap before synthesis. Do not impose a read on text-only work.
   The general workflow format cannot enforce this intent today.
   Review the contract and compatibility before adding a stored field.

### P1 · Remove blocking without retaining authority

1. **Measure a fresh platform baseline.** Use the same verified
   package on Home and standalone, exact and wrapped inputs, 20,
   100 and 200 positions, clean and repair. Separate idle and loaded
   runs. Alternate order and collect at least five pairs per cell
   before declaring a stable change. Measure input-to-paint, time to
   honour stop, queue wait, store time, total duration, peak delay,
   sample count, receipts and cost. Exclude no failed or slow samples.
   Investigate any 25% slowdown and preserve the installed 60 s bound.
2. **Prototype in the host.** Use the existing native asynchronous
   entry API behind an explicitly awaited lookup. Start with
   non-authorizing availability views. Keep the synchronous final
   credential check. Test macOS, Windows and Linux with disposable
   present and absent accounts, locked store, denied prompts, delayed
   results, removal and rotation outside this process. Reject stale
   completions after any await. No secret in telemetry, UI, cache,
   IPC payloads for coordination or a long-lived promise.
3. **Try coalescing only work still waiting to start.** Bound the
   queue per owner. Match provider, account identity, route, operation,
   generation, access policy and purpose. An arriving request cannot
   join a started lookup. Cancel individual waiters independently.
   Cancel the underlying job when everyone leaves. Drop late results.
   Never share the grant, actual key, receipt or dispatch decision.
   Revalidate each waiter, including external changes invisible to a
   local generation counter. Keep distinct lookups if equivalence
   cannot be proved. Measure the number of eligible collisions before
   adding production machinery.
4. **Decide on evidence.** An experiment needs zero stale sends,
   complete cost attribution after stop, lower tail latency and no
   material throughput regression. Exercise change between queue and
   dispatch, between physical originals and after network admission.
   Keep the existing fallback as a separate implementation choice.
   An unavailable or denied lookup cannot fall back to an earlier key.

### P1 · Choose a team and verify the decision

1. Use a verified empty result or one investigator when appropriate.
   Offer bounded parallelism only for disjoint contributions or
   required independent checks. Reserve capacity for joins and
   repairs. Preserve explicit counts, tools and effort. Explain any
   shortfall using distinct accepted IDs and current usable receipts.
2. Predeclare the result contract for each new task. Check required
   IDs, latest versions, exclusions, ties, order, units and totals
   locally when there is a deterministic rule. For open questions
   surface disagreements and cite the checked inputs. A model vote
   cannot establish that a tool ran. Keep operator review for
   decisions outside the tested contract.
3. On fresh, disjoint cases compare one reviewer with two and four,
   including asymmetric workloads, long shared inputs, conflicting
   evidence, identical errors, explicit larger teams and narrow budgets.
   Randomize block order. Include uniform effort, high effort only in
   review, high effort only in synthesis and the planner's own choice.
   Record planner, reviewer and synthesis requests independently.
   Demand both decision quality and proof of the requested process.
   A faster model with ineligible evidence cannot win.
4. Repair only a settled, localized gap with unchanged input and
   permission. Recompute dependent answers and verify again. A changed
   input needs a new snapshot. Unknown usage blocks automatic retry.
   Keep explicit user decisions, operator studies and the unseen
   campaigns separate. These trials do not replace them.

## Local verification

Run `node --test tools/coordination-controls/reader-coordination.test.mjs`
to reconcile disclosed counts, verify node states, recompute the
rankings and retain the interrupted and unsubmitted cases. The test
needs no account, model or network. It checks saved observations and
does not repeat latency measurements. Run the CLI, core and authoring
suites for the host, admission, cancellation and handoff behavior.

### Verification on development

Build, lint and type checks passed, as did the dependency, isolation
and import boundary controls. The six shared package suites reported
15,635 passes and 13 skips. The offline documentation and
coordination checks reported 128 passes.

An early CLI sweep overlapped edits and exposed the narrow-budget
regression and stale workflow expectations. Targeted checks also
caught an omitted instruction about rechecking a single source.
Restore that instruction and retain the existing budget assertions.

On the subsequent full CLI run with eight workers, 40,858 tests
passed, 114 were skipped and six failed. Rerun all four affected
files with one worker. All 295 tests passed, including all eight
packaged transport simulations. The catalog account test now requires
the exact limit error with the new cost warning. No time limit,
approval, billing rule or coverage threshold changed. There is no
single all-green full CLI invocation for this work.

Keep a load-related investigation open. In the parallel run one
project exercise ended with four of five usable reports. Two others
withheld work after uncertain simulated delivery. The other transient
failures concerned a streamed token before a signal and a Home mode
transition. No real provider was charged by these tests. Repeat with
controlled load and per-stage wait times before attributing the
failures to a particular resource. A successful isolated replay does
not establish reliability under contention.
