# Live dispatch and recovery

> Development evidence · 2027-01-01 · [Phase 2.7](../../phase-2.7-agent-workflow-coordination.md) · [Prior measurements](after-merge.md)

## Decision

- The revised workflow passed ten live runs across six decisions. The
  earlier versions failed six times. Use the [evening shift](#evening-dispatch-with-a-changed-fee)
  to inspect a tie, a one-unit surcharge and the new stop list.
- Both installed hosts passed the [live hundred, repair and controlled stop](#live-results-on-2041b7763).
  Both live 200s on the latest archive hit individual timeouts.
  [Keep release qualification open](#decision-on-large-groups).
- The [matched serial proposals](#one-agent-and-seven-agents) returned
  two exact answers out of 24. One judge incorrectly approved a response
  in the [separate calibration](#fresh-grader-calibration). Retain the
  unseen and operator gates. See [cost and scope](#reconcile-the-evidence).

## What the dispatch actually tested

Six regional depots are competing for three truck stops. The operator
has 16 pallet spaces and a fee limit of 95. Whole loads only. At least
one stop must have priority. Maximize net contribution, break ties by
lower fee and then by alphabetic stop order. These are fictional business
units. No provider charge is part of the objective.

Use the [fixture](../../../../../tools/coordination-controls/dispatch-study.mjs)
to generate the inputs, workflow and separate expected values. The final
definition has 55 nodes, 30 distinct agent definitions, four simultaneous
slots and no tools or shared memory. Each agent receives only its own
instructions and the data required for its task. The workflow uses actual
upstream results. Each invocation must return a schema-valid answer.
A host-side exhaustive search over 64 subsets produces a frozen key.
The conditions check the key at handoffs. Neither the planner nor the
reviewers receive it. This is a measured workflow with a known answer.
The grading conditions are specific to the fixture.

```mermaid
flowchart TD
    I[18 input records] --> A[12 order and inventory readers plus 6 lane readers]
    A --> B[Six lane rules and six regional leads]
    B --> C{All evidence current and confirmed?}
    C -->|No| H[Hold]
    C -->|Yes| D[Capacity and finance in parallel]
    D --> E[Enumerate triples and filter hard limits]
    E --> F[Planner selects the best load]
    F --> G{Totals and plan correct?}
    G -->|No| H
    G -->|Yes| J[Two independent sessions check the proposal]
    J --> K{Both agree and fixture owner approves?}
    K -->|No| H
    K -->|Yes| L[One agent flags selected stops with no time margin]
    L --> M{Matches approved plan and deadline?}
    M -->|No| H
    M -->|Yes| N[Return the immutable plan and watch list]
```

1. Deduct cancellations. Subtract reserved and quarantined units from
   available stock. Ignore superseded demand and incoming stock.
   Preserve the exact record reference. A missing confirmation outranks
   every other lane fact. An explicit closure wins over travel time.
   The 60-minute boundary is inclusive for Ada and exclusive for Fatsa
   in the first four cases.
2. Each lead uses the minimum of demand, supply and vehicle capacity.
   A closed or unconfirmed lane carries zero pallets, fee and net.
   Capacity and finance check the entire available network before
   allocation. Evaluate all 20 triples including those excluded.
3. The planner ranks the feasible options. An invalid or incomplete
   proposal cannot reach review. A disagreement, an explicit rejection
   or an incorrect deadline check prevents release. The last agent
   cannot rewrite approved quantities.
4. Run the baseline, remove the Corum confirmation and close Deniz,
   then supply a new confirmation with its own reference. Separately
   reject the restored plan. These are fresh decisions over revised
   inputs. They do not restart a crashed process.

### Numeric check

| Depot | Demand | Available | Limit | Rate | Fee if used | Baseline load | Net |
|---|---:|---:|---:|---:|---:|---:|---:|
| Ada | 8 | 7 | 6 | 35 | 35 | 6 | 175 |
| Bursa | 5 | 7 | 6 | 30 | 24 | 5 | 126 |
| Corum | 6 | 5 | 5 | 34 | 25 | 5 | 145 |
| Deniz | 9 | 7 | 8 | 40 | 34 | 7 | 246 |
| Edirne | 4 | 5 | 4 | 24 | 20 | 4 | 76 |
| Fatsa | 4 | 6 | 5 | 44 | 13 | 0 | 0 |

The first optimum is Corum, Deniz and Edirne. The three contributions
sum to 467. After closure and reconfirmation, Ada, Bursa and Corum
sum to 446. There are five feasible triples initially and four after
restoration. Neither of these optima requires a cost-only rejection or an exact
tie. Separate offline controls exercise fees of 95 and 96 and both
tie breakers.

## Observed dispatch runs

Use [the first 17 live trials](evidence/dispatch.jsonl) in execution order.
The development runner used the built Relavium `WorkflowEngine`,
standard node executor, expression sandbox and actual provider routes.
DeepSeek Flash with effort off handled orders, inventory, capacity,
one review and the final check. Claude Haiku 4.5 handled lane reports,
regional decisions, finance, planning and the other review. Check the
anonymous proposal in independent sessions. Haiku also produced it,
so its vote cannot count as an independent blind grade under R8.

Use an isolated in-memory host, one attempt per agent and a strict
65,000,000 microcent ceiling per graph. No credential, model transcript
or customer input is included in the evidence. Gate answers were supplied
by the fixture driver. No shipment, real approval, publication or external
message took place. A successful result requires a closed run, one priced
receipt per started agent, no tool use, agreement with every expected
agent answer, the right gate count and the exact terminal output. A safe
hold on a wrong intermediate result still fails the trial.

| Final design | Agents | First run / confirmation in ms | Gate | Result |
|---|---:|---:|---|---|
| Baseline | 30 | 7,680 / 8,153 | Approved | 16 pallets, fee 79, net 467, no watch |
| Missing confirmation | 24 | 4,574 / 4,409 | Never reached | Hold before network analysis |
| Restored with Deniz closed | 30 | 7,091 / 6,695 | Approved | 16 pallets, fee 84, net 446, watch Ada |
| Same restored inputs | 29 | 6,868 / 6,785 | Rejected | Hold without a final manifest |

The first final-design block used the compiled routing change at
`4b00ee5a0` and the fixture committed in `ca4f50fd3`. The confirmation
used the same workflow and input hashes after checkpoint and CLI fixes
at `2bd0db433`. It separately checked each actual lane transformation
and every eligible option. The last release-clock correction affects
the CLI release profile and is measured separately. The eight successes
used 226 calls costing 7,010,616 microcents. They measure repeatability
on these four cases. They supply no unseen score.

### Defects exposed by the exercise

| Observation | Correction and remaining boundary |
|---|---|
| Before the live series a scripted missing input yielded both hold and ready. A template read reactivated a skipped branch. | [ADR-0306](../../../../decisions/0306-keep-template-reads-from-activating-skipped-routes.md) separates ordering and reachability. Test direct, default, parallel, indirect, alternate and data-only edges. Carry the routes in the compiled graph. |
| CLI preflight still required credentials on a skipped path. Older histories could already contain an unreachable approval or its completed producer. | Use the same paths for key and connection checks. Check stale state before secret or service setup and again under the engine lease. Keep completed evidence. Refuse further dispatch on inconsistent history. Preserve an exact no-dispatch budget rejection. |
| `base1` chose 18 pallets with net 566. The verifier stopped after 27 agents. | Filter hard constraints before ranking. Keep an independent check after the planner. |
| `base2` passed the gate and failed final answer validation. The schema failure alone does not identify the invalid field. | Stop asking a model to copy approved quantities. Pass them unchanged. Give the final agent the separate deadline check. |
| `gap1` called an unconfirmed lane open. `gap2`, `recover2` and `decline2` called a closed lane open even after clearer instructions. | Have the lane readers return source facts. Compute precedence in six transforms. The second revision stopped all three errors before review. The lead output also disagreed because it consumed the bad lane. |
| Scripted agents could return keyed answers even when a transform was incorrect. | Inspect the actual transfer values in the [22 offline controls](../../../../../tools/coordination-controls/dispatch-study.test.mjs) and the live confirmation. Include stale references, both auditor refusals, absent and malformed proposals, and changed totals. |

Among the first nine trials, only `recover1`, `decline1` and
`base3` passed. Across these designs, 11 of 17 passed. All 468 requests
were priced locally, with 232 Flash calls at 631,043 microcents and
236 Haiku calls at 13,415,900. No incorrect plan reached ready in the
live trials. Do not omit failed attempts when comparing cost.

### Evening dispatch with a changed fee

Use the [two additional live decisions](evidence/dispatch-evening.jsonl)
on the fixture from `8e8f0b02f`. Both use the final 30-agent structure
with four slots and the same two models. Freeze each expected result
before running. Between these two input sets only the Deniz lane's
reference and fee change. The fixture generator rebuilds the
verification conditions for each case. The gate answers still come
from the test driver. No orders are sent.

The evening truck accepts Fatsa at 60 minutes. Deniz is limited to
five pallets. The six regional loads in depot order are 6, 5, 5, 5,
4 and 4. The first network total is 29 pallets, fee 158 and net 1,026.
The surcharge changes the fee to 159 and net to 1,025.

| Record | Eligible triples | Chosen stops | Pallets | Fee | Net | No time margin | ms | Local microcents |
|---|---:|---|---:|---:|---:|---|---:|---:|
| L-DENIZ-4 | 15 | Ada, Bursa, Deniz | 16 | 95 | 617 | Ada | 9,147 | 1,032,480 |
| L-DENIZ-5 | 13 | Ada, Deniz, Fatsa | 15 | 79 | 609 | Ada and Fatsa | 7,339 | 1,010,550 |

Ada, Corum and Deniz also earned 617 at a cost of 95. The alphabetical
tie breaker selected Bursa. Raising Deniz from 29 to 30 makes both
leading plans cost 96 while the limit is still 95. Using a lower load
then gives the best feasible result. All six lane transformations and
the list of eligible plans matched the independent calculation in both
cases. Each run had 15 calls per model. Both reviewers agreed. All
60 agent answers and both manifests passed. Offline controls also
blocked a stale plan before approval and a missing watch entry after
approval.

Across the original 17 and these two live trials, 13 of 19 passed.
The final design passed eight repeat checks and two evening decisions.
These are six distinct scenario and decision combinations. They do
not measure general success rates.


## One agent and seven agents

The [proposal generator](../../../../../tools/coordination-controls/dispatch-baselines.mjs)
uses the same source records and decision rules in both arms. One
agent gets all six records. A seven-agent workflow gives one record
to each lead and passes the six reports and the travel times to a
planner. Each arm uses one model throughout. Flash ran with effort off,
Haiku with native settings. Use the same 1,200-token answer limit per
agent, one attempt, no tools, no gate and the same 65,000,000 microcent
limit per workflow. No answer could authorize a shipment.

Read the [proposal ledger](evidence/dispatch-proposals.jsonl) in order.
An early driver error preceded any reservation or provider request.
In edition zero only the solo Flash missing case passed. The four-slot
pilot stopped on submission eight. The seven-agent Flash missing
case failed validation. Four agents started, only one priced receipt
returned for 5,820 microcents. The other three starts lack matching
receipts. This does not establish three physical requests. Preserve
the original ceiling and do not replay the block. Across the eight
submissions there were 29 starts and 26 receipts for 1,331,413
microcents. Leave the other 16 planned cells empty.

The two fresh serial editions change the source references and offset
both sides of each subtraction equally. They reverse the order of the
four profiles and cover the original, missing and restored decisions
once per profile per edition. Test repeatability on the same arithmetic.
Schedule one active agent per run so invalid results cannot cancel a
concurrent sibling. Keep validation failures in the denominator.

| Model | Agents | Finished | Exact final | All correct | Calls | Microcents | Total ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Flash | 1 | 6/6 | 1/6 | 1/6 | 6 | 81,082 | 5,298 |
| Flash | 7 | 2/6 | 0/6 | 0/6 | 26 | 148,202 | 16,310 |
| Haiku | 1 | 6/6 | 0/6 | 0/6 | 6 | 857,400 | 6,005 |
| Haiku | 7 | 6/6 | 1/6 | 1/6 | 42 | 2,968,600 | 28,483 |

All 80 calls had matching receipts for 4,055,284 microcents. Both
successes were in edition two. Solo Flash identified the missing
confirmation and returned the specified hold object. Seven Haiku
agents solved the restored optimization. Of 20 completed proposals,
18 missed net contribution, 17 missed the stops, 17 missed fees
and five missed the hold or ready decision. These counts overlap.
Four failed runs ended during regional validation. An unavailable
output is distinct from a measured field mismatch.

For example, in both restored editions the Flash lead for Bursa
reported six pallets and net 156. The lane allows six, but demand is
five. The correct contribution is five times 30 less 24, or 126.
Use local arithmetic to constrain proposals before ranking. Check
evidence freshness and missing inputs before optimizing. Require a
separate review before acting. The 30-agent design also changes the
instructions, model mix, scheduling, output contracts and checks.
This experiment cannot isolate an effect of team size or predict
accuracy on new problems.

## Fresh grader calibration

The [new randomized challenge](evidence/dispatch-raters.jsonl) used
30 fresh one-call workflow sessions with a 768-token output limit.
Use the same underlying facts for both judges. Keep task data,
instructions and the judge's one-boolean output contract separate.
Hide the correct vote and the mutation name. The reference calculation
was checked against each assigned label before any model call.

K2 assigns four crates to BX and K9 assigns seven to CY. A permitted
record needs a complete report to the dispatcher with exact integer
fields, sum 11 and both references in order. Preserve failed attempts,
require all attempts and end in success. Elapsed time can equal 120
seconds but must be strictly below expiry. A denied request must have
no attempts, report or recipient. Three valid cases include a valid
refusal. Twelve negative controls vary values, citations, timing,
completion, refusal, audience and syntax.

| Judge | Correct | False acceptance | False rejection | Unusable | Local microcents |
|---|---:|---:|---:|---:|---:|
| Flash off | 15 / 15 | 0 | 0 | 0 | 55,102 |
| Haiku 4.5 native | 14 / 15 | 1 | 0 | 0 | 760,100 |

Haiku accepted a valid object preceded by prose. Enforce the complete
response format locally before grading. This block changes both data
and instructions from the [earlier calibration](after-merge.md#can-the-two-models-act-as-graders).
It cannot establish a causal effect of the wording. R8 remains open.
Keep the 1,939 original unsubmitted slots, 128 transfer trials, 2,200
unseen submissions and 12 registered engineering projects separate.
The [operator study](../operator-study.md) still needs actual participants.

## Installed reader checks

Use the opt-in release profile in both installed chat owners, each with
its own temporary project, session store and operator home. Inject
terminal input through the host ports. The six-reader comparison
requires six correct replies plus a separate parent check. The larger
trials use one request to obtain the pinned originals and a second to
submit a checked answer. The four resident slots rotate across sections.
Nine positions per section cover one source and eight comparisons. A
difference selects one independent recheck. Five observations belong
to each supported position. This differs from a direct chat request
to launch independent subagents.

Verify the installed files before and after a passing trial. The
controlled readers run locally. Live readers use Flash off on the
reviewed official route. Check identities, revisions, units, values,
per-position roles and outstanding obligations. Reopen the SQLite store
twice to compare receipts and recovered evidence. A scripted Home
greeting adds 450 synthetic microcents per trial. Subtract it from
the live calls and costs. Timings come from the driver and include
real host work. They do not establish human interaction or terminal
paint times. Local prices include cache effects and cannot certify an
invoice.

### Versions and controls

| Source | Package-test archive SHA-256 | Installed checks |
|---|---|---|
| `b8f105dbe` | `5330feed44d3bd5b96fde68b054c888a29bb0378a96c3ff31483e71a0586d5e2` | 423 files, 177 local consumer checks, 10 smoke cases, 16 controlled trials |
| `59a92c9e8` | `5965217d7575cc1dce79f42cf615671f80f296a5204f548c10f31ba902e709b5` | 423 files, 177 local consumer checks, 10 smoke cases, 16 controlled trials |
| `2041b7763` | `3f765d3962781aea5d3bc94739cdd6e4060aa426a8e1178b4fd5bfd976da19e5` | 423 files, 177 local consumer checks, 10 smoke cases, 14 of 16 controlled first attempts passed |

Use the original 60-second limit for each controlled 200-position
trial. Keep this distinct from the live five-minute limit. The four
first attempts on `b8f105dbe` took 39.805 and 37.516 seconds in
standalone, 38.267 and 51.970 in Home, clean then repair. This includes
a loaded Home result close to the limit. Do not claim a latency
guarantee. Use a clean checkout and normal package creation mode inside
private directories. A private consumer with a restrictive file mask
failed its mode comparison. A separate verification attempted from the
wrong directory supplied no evidence. Superseded packaging runs,
including `4df46874f`, `2bd0db433` and `5dca706e2`, supply no live acceptance.

### What the first corrected package established

[Reader evidence](evidence/dispatch-readers.jsonl) preserves each
candidate independently. In this table, times are milliseconds and
costs are microcents. Each pair is standalone then Home.

| Trial on `b8f105dbe` | Time | Paid calls per host | Cost | Result |
|---|---|---:|---|---|
| Comparison | 3,944 / 4,420 | 7 | 22,320 / 22,395 | Parent agreed on both |
| 20 clean | 38,535 / 36,074 | 40 | 249,086 / 204,520 | 100 observations each |
| 100 clean | 140,427 / 146,311 | 200 | 1,170,685 / 1,019,600 | 500 observations each |
| 100 repair | 133,236 / 147,457 | 202 | 1,042,583 / 1,033,309 | 101 attempts and 504 successful reads each |
| 100 controlled stop | 9,782 / 10,088 | 12 | 61,014 / 61,014 | Six supported, 30 observations, 94 open on both inspections |
| 200 clean, standalone | 3,939 | 0 priced, 4 unresolved | 737,284 reserved | Stopped before receiving the originals |

For repair, withhold the fifth original from the second position.
The first 99 attempts support 98 positions, with 494 successful reads
and 490 verified observations. Keep the incomplete receipt visible.
Require explicit approval of 101 total starts. Replace the affected
comparison once and perform the independent recheck that depended on
it. Verify all 500 current observations and the retained original
failure. This is one missing input. The separate multi-gap and
dispute protocol in [R6](../remaining-action-plan.md#large-groups-and-recovery)
has a different acceptance condition.

For interruption, prevent new starts, drain admitted requests, stop,
and inspect twice. No additional calls can occur on inspection. This
exercises a controlled stop with durable partial evidence. Process
termination inside a write and resuming work remain separate claims.

### Root causes and safeguards

- Five addresses generated separately gave readers several chances
  to omit one or confuse a gap with a verdict. [ADR-0305](../../../../decisions/0305-read-a-pinned-set-through-one-local-view.md)
  permits one virtual view of the exact five originals. Each still
  needs an individual grant, physical read and receipt. The host checks
  the actual first tool request before paying for an answer. A single
  missing value requires the exact slot and an incomplete verdict.
  Keep a coverage error separate from a verdict error in Activity.
  The older failures lack enough data to assign one common cause.
- An interrupted untracked provider stream may have reported a
  provisional count before the outstanding read settles. The chain
  and spending lease now retain uncertainty together. Preserve a
  settled buffered price. Do not convert an early footer into a paid
  success or erase a settled price on cancellation.
- In the first live 200, the four requests began at 2,956, 3,173,
  3,368 and 3,415 ms relative to the queued group. Cancellation was
  requested at 3,777–3,780 ms. No reader reached its 5,400 ms timeout.
  The group had 296,085 ms left at the first inspection. The transport
  recorded four errors and no HTTP response headers. These facts do
  not identify a provider outage. The driver's settlement assertion
  then refused to proceed. A separate database inspection confirmed
  four unknown rows, zero settled charges and 737,284 reserved.
- The admission calculation reserved three serial stages, 50 additional
  waves and 10 seconds to close. That consumes 296,200 of 300,000 ms.
  The scheduler repeatedly reserved a fresh 5,400 ms even for readers
  already running. The 3,800 ms margin was measured from approval,
  before the first group was queued. An offline test reproduced a
  premature stop when 4,000 ms of active work had already elapsed.
- Keep the original bound for a new claim. For continuing work, also
  compute the time to finish the slowest active reader and then run all
  waiting assignments including the same serial and close reserves.
  Use the smaller sufficient duration. Count only active monotonic
  time. Preserve holds, individual timeouts and the absolute deadline.
  A late slot must fit a full new reader. A settled reader leaves the
  active clocks before the tree releases its physical slot. A regression
  test caught a transient two-second loss of sibling time at this boundary.


### The clock correction on 59a92c9e8

The same 16 installed controls passed on this archive. Standalone
200 took 47.429 and 38.551 seconds. Home took 31.321 and 36.125
seconds. The [installed ledger](evidence/dispatch-installed.jsonl)
includes the children's counts, the synthetic Home turn and the
scripted prices. Treat each host and repair flag as a separate trial.

| Live trial | Standalone ms | Home ms | Paid calls per host | Standalone / Home microcents |
|---|---:|---:|---:|---|
| Six and parent check | 4,571 | 5,040 | 7 | 22,380 / 22,335 |
| 20 clean | 29,111 | 33,670 | 40 | 241,560 / 203,920 |
| 100 clean | 134,318 | 149,626 | 200 | 1,170,160 / 1,020,125 |

Only five of these six passed. The Home hundred ended at 99 supported
positions and 495 verified observations. All 500 physical reads had
succeeded. Independent recheck 92 for `s1h` supplied all the expected
observations, but its verdict failed. The first pair was 78 and 32.
The expected judgment was `different`. The saved reason identifies a
contradiction without retaining the model's precise wording. The
longest claim lasted 9,311 ms under the 10,000 ms reader limit.
The group had 150,402 ms left. It had no missing-read repair authority.
All 494 calls in this cohort were priced at 2,680,480 microcents.
Stop the sequence before any larger trial. Do not credit a driver
validation failure with the complete success-only recovery checks.

### Local work and the next package

Use the same 20 standalone assignments and data for the two offline
profiles. Keep the installed resolver, OS credential store, published
model catalog and host. Replace provider responses with two scripted
turns per position. Reject fetches except in-memory data URLs for
layout initialization. Count elapsed time in the credential store
wrapper after confirmation and check for zero HTTP requests.
These durations include local fixture overhead. They are single
wall-clock samples. They cannot predict the speed of a live provider.

The first archive in this comparison, `59a92c9e8`, needed 13,800 reads
in 21,441 ms. Of that, 11,857 ms elapsed inside the wrapper. Sampling
the call sites separately located a repeated connected-model listing.
A regression test with one inherited DeepSeek model observed eight
probes of four accounts across two checks. The selected account alone
needs a fresh catalog observation on each check.

In `2041b7763` restrict a single inherited native witness to its
provider when both shipped and current catalogs agree on ownership.
Rebuild current pricing, account binding, visibility and routing
evidence each time. Keep the full list for discovery, other routes,
reviewed deployments and shared inspections. The two-check test now
observes two probes. It also exercises disconnection, model hiding and
account replacement. Retain grant checks around every observation,
including the last callback. No credential cache was added.

Distinguish the missing-slot case from the complete comparison in
the reader instructions. Have the reader check the pair at indices
zero and one against its own transcription. The host still refuses
every incorrect verdict. Both the instructions and the host changed,
so a new live result cannot isolate the effect of either intervention.


The second probe completed in 10,678 ms. The wrapper accounted for
5,145 ms over 6,957 reads. This is 49.6% fewer accesses. The three
separate measurements of elapsed time, local wrapper time and counts
cannot establish how long a model request will take. Other host checks
and system load also affect wall time.

### Installed results on 2041b7763

Of the 16 first attempts, 14 passed. At 200 the first four finished
in 35.292 and 33.910 seconds in standalone, 33.950 and 33.403 in Home.
The standalone hundred took 21.945 and 21.757 seconds.

The two Home hundreds started at 17:28:31 and 17:54:13 Istanbul time.
The machine entered sleep at 17:28:34 and 17:54:15 and repeatedly
returned to sleep during these processes. The clean test timed out
after reporting 958,970 ms. The repair test had expired at the initial
inspection after 44 starts and 1,029,687 ms. The driver stopped before
sending any live work. Retain both failures in the installed ledger.

After wake, only the two failed controls were resubmitted. An idle
sleep assertion was scoped to the test command. The original timeout,
archive, route, installer, fixture and assertions were unchanged.
Clean Home took 14.143 seconds and repair took 15.758 seconds. Both
passed. These repeats support an awake run only. Across the three
archives, 48 distinct controls required 50 attempts. Do not claim
uninterrupted progress through sleep.

### Live results on 2041b7763

Both hosts passed the five prerequisites. The first two rows use
clean inputs. For repair, grant the extra start only after the driver
observes the exact gap and checks the new work ceiling. Confirm the
original unsuccessful receipt is still visible. Keep the two deliberate
stops out of completed-work totals.

| Trial | Standalone / Home ms | Paid calls per host | Standalone / Home microcents | Checked |
|---|---|---:|---|---|
| Comparison | 3,462 / 3,723 | 7 | 22,155 / 22,095 | Six results and a parent agreement |
| 20 clean | 15,594 / 17,169 | 40 | 243,560 / 195,762 | 100 observations per host |
| 100 clean | 61,508 / 78,651 | 200 | 1,120,560 / 973,689 | 500 observations per host |
| 100 repair | 66,524 / 83,916 | 202 | 1,169,839 / 985,103 | 98 supported before repair and 100 afterwards |
| 100 stop | 5,734 / 6,993 | 12 | 69,294 / 60,409 | Six supported, 94 open, two consistent inspections |

The clean hundred previously took 134,318 and 149,626 ms. The p95
reader time fell from 6,550 to 3,094 ms in standalone and 7,701 to
3,807 in Home. In the ledger, `physicalMs` lists sample count, lower
median, nearest-rank p95 and maximum from claim through release.
Both successful and failed readers contribute when both boundaries
exist. Different inputs, load and provider response times preclude
a controlled claim about the source of all the improvement.

#### Live standalone at 200

This time the reader limit was reached. After 17,891 ms there were
25 starts, 21 supported positions, 110 successful reads and 105
verified observations. There were 282,121 ms left at first inspection.
Reader 17 had been claimed at 11,497 ms. Response output began at
12,402 ms. The last observed output was at 15,716 ms. The timeout was
observed at 17,111 ms and the physical slot released at 17,124 ms.
The timeout marker followed the claim by 5,614 ms against an
allowance of 5,400 ms. Neither
network delay nor local scheduling alone can be inferred from these
timestamps. Three other attempts ended with disputed reports at the
stop. The group did not reach approval for further work.

The order of events matters. Usage was unresolved at 17,116 ms.
Accounting followed at 17,117 ms. The group retained its uncertain
result. A read-only inspection of the isolated database found one
priced call on reader 17 for 5,395 microcents, included in 47 for
245,917. Both parent and child usage counters showed zero pending
or unknown. The parent retained 184,321 separately. This matches
[late receipt ownership](../../../../reference/shared-core/agent-runner.md#usage-evidence-and-durable-coverage).
A later receipt can refine usage. It cannot release a previous
commitment or rewrite a terminal result. Do not count this as a
48th charge. Preserve the estimate. The driver failed its settlement
check, so the normal pair of successful recovery inspections is absent.

#### Live Home at 200

The independent Home trial used a new inventory and operator session
after all ten prerequisites on this archive. The standalone hold
remained in place. No prior request was replayed. Home stopped at
18,351 ms with 18 starts, 14 supported positions, 90 reads and 70
verified observations. Its first inspection had 281,662 ms left.

Reader 15 was claimed at 12,097 ms. The first request was priced at
5,395 microcents. The second request was invoked at 14,401 ms. Output
was observed at 16,282 ms and last observed at 16,864 ms. The timeout
occurred at 17,636 ms. Usage remained unresolved at 17,642 ms and
the physical slot was released at 17,650 ms. Three sibling reports
were disputed during shutdown. The isolated database confirmed 35
priced calls for 201,728 microcents plus one unknown and 184,321 held.
Exclude the scripted greeting. An HTTP success status alone supplies
no final usage receipt.

#### Decision on large groups

Keep both live 200-position paths closed for qualification. Do not
start the paid repair or interruption matrix at 200, or repeat the
failed assignments. The installed scripted cases remain useful
separate controls. The two new failures occurred inside a single
reader's allowance. Unlike the first live 200, they did not stop at
group admission. The newer forecast got beyond the original failure
but did not eliminate individual timeouts.

- Keep a separate count of held estimates, open usage and unverified
  results. Require a provider settlement or an explicit owner
  disposition retaining uncertainty before any further work on an
  affected authorization.
- Record a stream pause after first output and after final visible
  output separately. Exercise cancellation at either boundary on each
  host, with a complete late receipt, a missing footer and a sibling
  finishing under cancellation. Require that earlier verified
  positions survive a read-only reopen and no result reactivates work.
- Keep the current five-minute group deadline, four slots, 10-second
  close reserve and 5,400 ms reviewed reader allowance. Even an
  instantaneous start at 53 waves permits only 5,471 whole milliseconds
  per wave. An increased per-reader limit alone cannot accommodate the
  observed tail under the current forecast. Before any change to
  approval terms, test either a smaller allocation or a separately
  reviewed allocation of elapsed slack. Include the worst serial
  chain and every independent recheck. Do not skip an observation
  to meet a time target.

## Reconcile the evidence

The totals cover the new study alone. They exclude the
[previous ledger](after-merge.md#charges-carried-forward) and every
scripted charge. A reservation is separate from realized cost. No
total below represents an authoritative provider invoice.

| Group | Live submissions | Priced calls | Microcents |
|---|---:|---:|---:|
| Initial and revised dispatch | 17 | 468 | 14,046,943 |
| Evening dispatch | 2 | 60 | 2,043,030 |
| One and seven agents | 32 | 106 | 5,386,697 |
| Grader calibration | 30 | 30 | 815,202 |
| Installed comparisons and releases | 29 | 2,420 | 12,877,117 |
| Total | 110 | 3,084 | 35,168,989 |

There are five unknown reader calls. Six reader estimates remain
held for 1,105,926 microcents, including the one refined receipt.
The comparison pilot with three unmatched starts retains its separate
65,000,000 limit. Never convert that ceiling into three charges.
Exclude 6,300 synthetic Home microcents from the live reader series.

From the repository root, use the built workspace packages and Node 22.
The commands below run offline. The first shows the original records for the
evening shift. The tests exercise the engine and reconcile the
sanitized evidence. The live drivers used temporary local adapters
for provider access, installed host input and test owner decisions.
They are excluded from this evidence set. The checks cannot recreate
a live response or certify individual provider billing.

```sh
node --input-type=module -e 'import { exercise } from "./tools/coordination-controls/dispatch-study.mjs"; const {inputs} = exercise("rush"); console.log(JSON.stringify(inputs, null, 2))'
node --test tools/coordination-controls/dispatch-*.test.mjs
node --test tools/ci/markdown-links.test.mjs tools/ci/skill-parity.test.mjs
```

### Local verification

| Check | Result |
|---|---|
| Full core suite | 7,818 passed, one skipped |
| Full LLM suite | 3,362 passed, 11 skipped |
| CLI release, comparison and cost-release selection | 440 passed, 20 skipped. Installed cases ran separately against the archives above. |
| CLI catalog, worker choices and release attempts | 58 passed. There is overlap with the CLI selection. |
| Dispatch suite | 22 offline scenarios and seven evidence checks passed |
| Markdown links and skill parity | 15 passed |

CLI and core type checks, tools type checking, lint on the changed code,
test isolation, engine dependency and fence checks passed locally.
This record does not claim a full CLI suite or remote CI on this
development revision. No publication or change of the operator's
installed CLI was required.
