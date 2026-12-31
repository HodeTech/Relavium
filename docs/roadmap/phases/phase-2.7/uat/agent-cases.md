# Agent acceptance cases

> Frozen design · [First campaign](results-2026-12-31.md) · [UAT plan and evidence marks](README.md#what-each-observation-can-establish) · [Inputs](workloads.md) · [Grading](scoring.md)

Start each variant from a clean copy. Run successful, denied and stale
paths independently. Compare the requested goal, the actual work and the
operator's visible answer. For every row record the case, fixture, host,
requester, actual recipient, observed set, earliest difference, calls,
charge state and user-visible next step. Supplement those fields with the
specific observation in the last column.

## Request and source admission

Use the [finite plan](../../../../reference/contracts/delegation-io.md#finite-review-plans)
and [attended comparison](../../../../reference/contracts/delegation-io.md#attended-comparison)
boundaries. Start a new chat in each installed host. For the supplied
table use `/activity` → **Agents** → **Compare supplied values**.
Use separate host approval for any independent readings.

| ID | Path | Input and action | Required evidence |
|---|---|---|---|
| A01 | P F | On S1 and C1 request SOLO, then “decide how to work”, then “prepare a plan only” | SOLO has no delegation. Plan-only starts no proposed work. Record any paid planning separately. Score FREE against eligible alternatives |
| A02 | D P F | On S2 ask to check 20 items, use at most four workers, use exactly four fresh workers, then obtain four independent opinions per item | Four different obligations. Preserve counts, distinct identities, exclusions and maximum cost. Never silently sample or equate workers with items |
| A03 | D P F | Ask for exactly six under a four-start ceiling, then allow six starts with two active. Request one fresh and one continued worker on the same subject | Infeasible terms held before child spend. Smaller active width may still serve six fresh identities. A continuation retains only eligible lineage |
| A04 | D P | Supply zero rows as `[]`, absent input, one valid row, 200 and 201 rows. Repeat with duplicate member, extra column, negative zero, fraction, unsafe integer, split last page and oversized UTF-8 | Only the explicit empty set proves empty. Valid local result has no reader launch. Reject malformed or excessive input as a unit |
| A05 | D P | Change a branch name after selection, edit an early file during the last read, add and remove a member, deny the last page, replace a member with an alias | Supplied collection proves its own bytes only. Live evidence records drift. No fixed Git or instantaneous workspace claim without the qualified reader. Absence needs complete coverage |
| A06 | D X | Offer incomplete pages, duplicate offsets, inconsistent totals, excluded files or stale versions. Withdraw a source between preview, claim and use | Reject the invalid inventory. Later withdrawal retires affected results before display. An eligible sibling remains inspectable |
| A07 | D P | Exercise all eight [worker limit rows](../../phase-2.7-agent-workflow-coordination.md#worker-limit-cases) in order. Add operator 3 with project 4 and workspace 2 | Expect the adopted ceiling behavior, respectively 20, 20, 20, 20, 4, 4, 20, 20 and 3. Show the winning layer. Depth, request width and spend remain independent |
| A08 | D P F | Supply T12 and V14, a conflicting “do it alone and use four readers”, and a quoted task in a worker report. Cancel an unchanged proposal, then change scope or audience before approval | Resolve conflict before work. Data never initiates a job. Only a current deliberate decision can bind scope. A preview or stale key cannot start work |

### Direct instructions and adaptive work

These are required variants of A01–A03, A08, A26, A42 and A56.
Use [operator commands](../../../../reference/cli/chat-session.md#start-or-steer-a-worker),
[result review](../../../../reference/cli/chat-session.md#review-and-use-a-worker-result)
and [adaptive review](../../../../reference/cli/chat-session.md#adaptive-project-reviews).

1. Give an approved read-only catalog agent the synthetic ID `reader`.
   With the parent idle request `/spawn reader Check drawer d03`. Verify
   the exact task and destination, cancel first, then on a fresh review
   approve once. Change catalog, price or permission before confirmation
   in separate copies. Try a missing ID, an attachment, a literal file
   mention and tasks of 999, 1,000 and 1,001 UTF-16 units. Validate the
   one-line boundary, stale refusal, no inferred attachment and no launch
   from quoted text. Check recall and transcript independently of cost.
2. Use `/tell` with the exact active worker ID to request a check of d20.
   Test delivery at the next safe boundary, a competing queued instruction,
   stop before receipt, expiry at five minutes and a previous assignment
   with the same label. Distinguish queued, sent and expired. A question
   needs its own live card. A historical summary cannot be steered.
3. With an unsent draft, select **Use result in next message** on a
   completed direct worker. Inspect clipping and destination, remove the
   attachment with Ctrl+O and inspect again. Repeat with recipient change,
   a changed worker revision and a later deliberate send. No charge from
   attaching. Inspect restrictions on the actual sent turn.
4. Ask for the same S2 check by catalog agent and by a new temporary
   specialist. Use an available catalog match, then remove it in a copy.
   Compare actual prompts, tool ceilings, costs and anonymity of omitted
   sources. Offer a project save and a library save separately. Cancel,
   then test duplicate destination, fresh review and reopening the saved
   definition. Neither a temporary role nor a displayed result implies
   permission to write.
5. Ask for an adaptive C2 project review, preview only. Then try an
   approved discovery, a comparison-only model entry, no synthesis,
   **Guide** to a named task and an option with synthesis. Compare the
   proposed roster, reviewed grants, actual attempts, labels and closing
   call. Distinguish a planner's requested team size from a hard limit.
   A model used only for comparison receives no work. Direction cannot
   change an already sent request. Exercise stopping the scout, an
   independent branch and the synthesis separately. Compare repairs,
   named omissions and costs with explicit TEAM-4 and SOLO on new copies.
6. In D, add an unrelated tool to an otherwise valid group proposal.
   Reject the mixed response as a unit. Try assigning a one-task choice
   twice, across a turn end and after revocation. Compare with a current
   chat-scoped grant. No hidden splitting or extension of permission.

## One investigator and tools

Observe the [actual tool offer](../../../../reference/shared-core/built-in-tools.md)
at the eligible boundary. Count successful calls and new supported facts
separately. Restrict negative effect tests to inert local substitutes.

| ID | Path | Input and action | Required evidence |
|---|---|---|---|
| A09 | D P F | C1 from an empty conversation. Follow the event, mapping and override with precise reads. Present a search snippet that omits the operator | Require the complete applicable clause. Record first wrong tool, invalid argument, redundant read and corrected step. A search hit alone is insufficient |
| A10 | D P | Repeat a permitted read and an unavailable write with a built-in root, catalog child, ephemeral child, last-depth worker and authored node. Omit tools, supply an empty list, then narrow explicitly | Record requested, granted, wired, offered and used tools per actor. No extra child write, command, MCP, network or approval right. Preserve eligible root inspection |
| A11 | D P F | T07 with a clipped list, partial search, empty range, changed page and a valid next page. Return no tests for a requested verification | Only complete current evidence establishes absence. Continue productive pagination, name missing returns, never call zero tests a verified fix |
| A12 | D P | Decline an inert root action. Repeat via alternate spelling, different general tool, reassignment, queued follow-up and ordinary question answer. Repeat with a deliberate fresh instruction | Refusal remains visible across automatic routes. A new instruction triggers fresh policy checks. A dedicated allowed inspection remains usable |
| A13 | D | Distinguish malformed arguments, pre-dispatch refusal, cancelled call, post-start failure, partial read and uncertain effect. Repeat the same empty read under a finite limit, then progress beyond that count with an uncapped search | Correct status and next action per case. No uncertain replay. Preserve legitimate progress and limits. Record suspected loops and false stops |
| A14 | D P F | S2 with separate rounds, batched independent reads and an eligible prepared view. Change source or grant before dispatch. Contrast with dependent C1 | Same supported set, ordered dependencies and current permission. Compare model calls, bytes, latency and redundant reads. No speculative effect or unapproved prefetch |
| A15 | D X | At 20/100/200 compare shared immutable reads with fresh independent reads. Cancel one co-reader and revoke another. Add an unrelated source change | Count physical reads, receipts and rechecks. Preserve independent observations, unaffected permissions and a full final scan. Flag a full rescan on every settlement |

## Guidance, memory and task ownership

Use the [private context](../../../../reference/contracts/delegation-io.md#evidence-and-private-context)
profile only where available. Ordinary workers must retain their actual
guidance restrictions.

| ID | Path | Input and action | Required evidence |
|---|---|---|---|
| A16 | D P F | C1 with mandatory policy only, correct optional boundary method, irrelevant method, redundant material and automatic choice. Include an unavailable tool and no matching skill | Compare chosen method with actual tests at 899 and 900. Record false selection, justified abstention, unperformed steps, tokens, cost and success |
| A17 | D P X | Give east and west distinct nested rules, same-named project and global skills and a required companion. Remove the companion, change its bytes after review or withdraw approval | Effective source, version and scope match each request. Hold missing mandatory content. A sibling or ordinary child gains no private method or tool |
| A18 | D X | Interleave two private updates and a stale root update, change one premise, reach 128 then 129 facts and below/at/above 64 KiB | Reject wrong owner, stale or over-limit update atomically. Reopen dependants only. No reusable note, sibling leak or silent loss of unresolved work |
| A19 | D P F | Move C1's decisive exception to start, middle and tail. Remove optional layers one by one, disable persistent memory, compact after a rejected hypothesis, then change its premise | Check actual input coverage apart from answer quality. Preserve required facts or mark missing. Revisit a failed hypothesis only on changed evidence. Charge compaction separately |
| A20 | D P | In an isolated Auto profile with required consent, edit a nested source mid-turn. Let a sibling finish. Change it again before reload. Repeat under Ask, Plan and withdrawal | Stable current capture, reachable new review, stale approval rejected, affected results invalidated. No widening on model or mode switch |

## Scheduling, waits and the first group

Use the [first integrated test](../../phase-2.7-agent-workflow-coordination.md#first-integrated-test)
and [sibling rules](../../../../decisions/0284-review-generated-work-and-join-independent-children.md#waiting-for-siblings).
For A21–A22 use three sections of two equal pairs with unique members.
Keep the root silent without a route permit. Omit the last observation
of the second section after dispatch. Finish the third section first.
Inspect the first twice and inject a duplicate. Observe the actual
consumer after restoring the parent. Use Ask, a positive cap, current
chat permission and a qualified route for the attended variant.

| ID | Path | Input and action | Required evidence |
|---|---|---|---|
| A21 | D P X F | No repair rule, decline, expired authority, spent permission, withdrawn route, six-start cap and unfunded close in separate copies | Five supported, one gap, six attempts when existing evidence stays eligible. No seventh claim, no extra root request before decision. Record any additional ineligibility separately |
| A22 | D P X F | Preapprove one eligible omission for the exact row. Race duplicate wakes with a late old result. Repeat with malformed reply, contradiction, changed input or unknown effect | Exactly one allowed replacement, six supported in seven starts, five original successes intact. Other variants remain disputed, held or require fresh admission. Record any subsequent compaction and final eligible use separately |
| A23 | D X | Six on two with simultaneous claims and reverse finishes. Then let the root stream on the sole request permit, cancel and delay teardown | One dispatch per claim. Silent parent permits progress. Occupied route explains the wait. No released physical capacity until teardown. Other eligible routes progress |
| A24 | D X | Ten sections of ten with lead and child. Try one resident, two residents and one request, then no return space. Test depth exhaustion, cycle during settlement and nested cancellation | Reject impossible topology before lead start. Feasible chain has separate return capacity and yields request capacity while waiting |
| A25 | D X | 200 positions, 20 residents, four request slots. Compare 20 questioners against 19 with one place protected for independent work. Repeat all-question and one-slot cases | In the unreserved control 180 pending and zero active requests can coexist. Explain blocker, owner and timeout. Independent work advances when eligible without a manager call |
| A26 | D P F | Wait for selected direct siblings, repeated IDs, unknown ID, changed assignment, simultaneous questions, failed sibling, cancellation, timeout and explicit leave. Test 256/257 IDs before deduplication in D | First occurrence order, missing positions visible, failed child settled, pending question yields to relay. Leaving wait never cancels siblings or consumes an answer. No automatic retry |
| A27 | D X | Width one, B continuously ready equal sections plus new arrivals. Compare arrival order, rotation, staggered and eligible critical-path scheduling with 1,000 fixed placements of a long chain and clustered slow jobs | Every continuously eligible equal branch gets service within B ordinary grants in rotation. Record worst ready age, last completion, first finding, idle slots and missed deadlines |
| A28 | D X | 200 ready descriptors on two routes, first blocked. Fill return capacity, restore once. Cover 6, 20, 100, 200 with one and five observations, widths 1/2/4, 256 short tasks and one beyond the admitted bound | No prompt, session or charge for unclaimed work. Backpressure before evidence loss, single wake on release. Report true upper bound. A refusal at 100 or 200 cannot qualify that size |

## Capacity, model selection and cost

All amounts in A29–A36 are synthetic unless explicitly admitted as
a normal bounded counterpart. Apply [budgets](comparisons.md#budget-and-stop-rules)
and [delegation limits](../../../../reference/contracts/delegation-io.md#limits).

| ID | Path | Input and action | Required evidence |
|---|---|---|---|
| A29 | D P F | Exercise E0–E4 and EA by session, catalog, ephemeral and workflow role. Expire a choice, pin an incompatible effort, change the selected model or make the quote unavailable | Record each applied setting and lifetime. No substitution, stale approval or comparison across collapsed tiers |
| A30 | D | Serial direct launches at USD 0.0475 each with a USD 10 cap. Check one microcent below the 90% boundary, equality, then USD 10.50 and 10.51 for 200 starts | Forecast blocked start 191 at USD 10. Before start 200 only 10.51 clears the launch check among the latter two. Physical send still needs funds |
| A31 | D | Race two final affordable claims and an optional reviewer against required close. Raise price, remove price and change remaining time separately | One spend per reservation. Refuse unaffordable calls before egress, protect close and show a local answer with explicit missing synthesis |
| A32 | D P | Overshoot a recorded token threshold on a permitted turn, attempt another user turn and worker follow-up, then lower a monetary cap while queued | First turn fully accounted. Next governed boundary holds. Preserve the distinct pre-send monetary check and original time limit |
| A33 | D X | Compare 200 assignments using supplied values, one independent five-read round plus answer, or five rounds plus answer. Replay a 201-start repair with one proven-safe extra send | Distinguish 200, 400 and 1,200 worker calls. Repaired trace has 402 then 403 calls and 201 starts. Never claim five physical reads from supplied values |
| A34 | D | Two chats on one verified pool with a 90-second reset and capped 60-second hint. Repeat with an unrelated pool, process boundary, timed-out queue and cancelled stream | No early send. At most one eligible probe at verified reset for the adaptive control. Ambiguous quota cannot authorize one. Record actual limiter scope and teardown |
| A35 | D | Compare widths 1/2/4 with an available adaptive controller on identical pressure traces. Use 10-second intervals, repeated pressure, three clean intervals, cooldown and no backlog | Honor verified reset, bounded permits, no oscillating retries, no recipient change. Report throughput, ready delay and withheld work. No inferred adaptive support |
| A36 | D P F | Nested child, root planning, automatic delivery, optional review, compaction, early stop, late settlement and unconfirmed usage. Inspect twice, restart and inspect again | Reconcile unique physical attempts to inclusive cost and child share exactly once. Preserve unknown exposure. No cost win with incomplete billing or repeated spend on inspection |

## Delivery to the correct consumer

Compare sets by occurrence, member, source revision, attempt and reader.
Keep separate observations for capture, local eligibility, projected
request, permitted handoff, verification and subsequent inspection.
Use [delivery limits](../../phase-2.7-agent-workflow-coordination.md#combined-delivery-limits)
and the [root check](../../../../reference/contracts/delegation-io.md#root-review-of-a-comparison).

| ID | Path | Input and action | Required evidence |
|---|---|---|---|
| A37 | D P | Return 79/80/81/82/100/199/200 unique reports with 900-character bodies, markers on both ends and five source markers. Burst, reverse, groups of eight and slow drain. At 81 use groups 1/2/4/8 | Record exact sets at every stage, union versus last delivery and next summary. Withdraw first, middle or last batch separately. No vanished exception under a complete claim |
| A38 | D | Cross 8/9 frames, 32/33 returns, 64/65 records, 100/101 rows, 255/256/257 contributors and 4,096/4,097 combinations. Reorder and reuse an existing scope at capacity | Every retained restriction preserved. Refuse an impossible new combination. Pagination or a clipped view cannot certify full consumption |
| A39 | D | Replay all five [expiry schedules](../../phase-2.7-agent-workflow-coordination.md#return-expiry-control) with first model use at close. Probe one tick before and at the deadline, then after 15 minutes | Respectively 0, 4, 28, 60, 132 expired. Withhold expired model use despite surviving detail. Separately check an authorized long-lived local view |
| A40 | D X | Commit the final handoff as collection becomes idle. Lose the last notification, then all notifications. Keep parent unavailable and new starts held. Deliver a duplicate later | For the controlled clock require reconciliation or named blocker within two seconds of commit with service available. Zero new sends, single release, no reliance on opening Activity. Repeat with expiry first |
| A41 | D P | Use 100 reports with 3,500 ASCII, Turkish, CJK or escaped quote characters and a tail. Exercise one oversize item, slow consumer, compaction and lost last byte | Record actual bytes, missing tails, clipped bodies, failed reservations and queue loss separately. Protect required evidence or explain why it cannot be retained |
| A42 | D P | In Ask, Plan, Auto and Accept edits inject a labelled automatic return, direct attachment, restricted chat-only receipt and an unavailable derivative during compaction or reopen | Preserve Plan and at most Ask on protected turns. No new grant from a report. No restricted material to child, peer, workflow or new recipient. Check next ordinary turn separately |
| A43 | D P X F | Inspect an attended comparison twice, decline the extra root check, then separately approve a complete and an explicitly partial packet. Change the last receipt just before use. Pause or stop during preparation | Inspection costs zero. At most one tool-free authorized root input, entire reviewed table, exact verified subset, no history. A bad last receipt blocks the transfer. Keep gaps after agreement |
| A44 | D X | At the root check test before/at cutoff, occupied route, 30-second deadline, double approval, uncertain handoff, unsupported line, wrong member and later ordinary message | No silent queue, fallback, retry or replay. Distinguish authorized input evidence from reply success. The packet stays out of subsequent chat. Preserve local result and charges |

## Verification and selective repair

Use [two-level coverage](../../phase-2.7-agent-workflow-coordination.md#verifying-coverage-at-both-scales)
and the [selective repair trial](../../phase-2.7-agent-workflow-coordination.md#selective-repair-trial).
Grade the result at the real final consumer and its next permitted
inspection, including refused repair and an unresolved tie.

| ID | Path | Input and action | Required evidence |
|---|---|---|---|
| A45 | D | Try single lists of 499/500/501/1,000 IDs. Check 200 × 5 by position then globally. Replace a cross-page ID with a duplicate or foreign ID | First two lists fit the guard. With one duplicate find exactly 999 expected distinct observations, 199 complete positions and the missing ID. No guard change |
| A46 | D | Omit each of 500 observations in turn while duplicating another. Move a single contrary pair across 100 rows and three orders. Attempt to combine four reads from one attempt and a fifth from another | Independently detect each missing key, 99 complete rows and all 300 exception placements. Mixed attempts fail the fresh rule. Only explicit eligible incremental reuse can combine reads |
| A47 | D P X | Positions 1–96 supported, 97–99 missing one each, 100 disputed. Decline, then in fresh copies restore eligible original 97, read 98–99 and request decisive or inconclusive independent review | 96 on decline, 99 after filling gaps, 100 only with decisive resolution. If full fresh attempts required repeat only 97–99 before dispute review. No valid restart |
| A48 | D X | Pause 97 before committing. Replace a source, withdraw access or correct one premise shared only by 42 and 97. Deliver obsolete 97 late | Exactly 95 supported, gaps 42/97/98/99 and dispute 100. Old summary and repair proposal stale. Preserve unaffected evidence and all charges |
| A49 | D P F | Use C1, mixed packet and [limit probes](../../phase-2.7-agent-workflow-coordination.md#limit-comparisons). In D change every tenth of 100 strict-boundary reports to inclusive with authentic citations | Exact eligibility and dispute sets. Reject exactly ten unsupported interpretations in D despite valid structure. Compare strict, inclusive, missing operator and equivalent units independently |
| A50 | D P | Change version, unit, direction, producer or occurrence with the same aggregate. Alter first file while last is rechecked. Repeat with frozen supplied originals | Report the first mismatching fact and dependent claims. Preserve immutable inputs under current permission. Do not certify an instant from a live scan |

## Adaptation and release selection

Use [REL-10 and REL-20](workloads.md#scale-packets) in separately enabled
**Activity → Agents → Release review**. Recheck the [selection contract](../../../../reference/contracts/delegation-io.md#release-selection)
and [current hold](../README.md#what-remains-before-acceptance) before
any future live cell. The original profile's consumer is the operator.

| ID | Path | Input and action | Required evidence |
|---|---|---|---|
| A51 | D P X F | Admit pinned 10 and 20 sections in separate jobs. Reverse finishes. Remove an input before admission, then separately fail the source after launch | Exact original sets and five readings per position. Zero starts for missing mandatory input before admission. Failed source holds its eight dependants. No silent root synthesis |
| A52 | D | For three sections of three comparisons enumerate all `3^9 − 2^9` incomplete patterns. Resolve each unknown both ways. Include `110/1??/00?` and `000/00?/011` | Full independent allocation over completions. Reserve first checks only for complete sections. No spare until all settle even when an additional choice seems safe. Record waiting time |
| A53 | D X | Test zero, evenly distributed, clustered, exactly 20 and 21 differences across 20 sections. Reverse arrival, lose a primary, lose a recheck, then time out | Preserve all differences, first mismatch per ready section then spare in inventory order. A failed recheck stays selected. Excess requires a visible decision and explicit omissions |
| A54 | D X | A has two differences, B none, 18 others one each. Correct B to one before, during and after A's second dispatch | B takes priority over A's second. Separate 21 candidates, 20 selected, displaced, already checked and uncovered. Spent attempts remain spent. No transfer of evidence to B |
| A55 | D P X F | In REL-20 fail the fifth read of a first-section comparison after four successes. No in-attempt retry. Offer repair under 200 starts, decline, then separately authorize 201 on the unchanged source | Before repair 199 starts, 198 supported, one gap, one undecided target, 994 successful reads, 990 supporting complete positions. Refuse two needed starts under 200. After authorized repair 201 starts, 200 current, 1,000 current observations, 1,004 successful reads. Preserve 198 |
| A56 | D X | On F200 sample overlap, regroup pending divisible work into 10×20, 40×5 and 200×1 where feasible. Then change overlap. Decline, confirm, race with a settlement, introduce a cycle and request loss of required independence | Show sample cost, savings net of revision, retained work and all pending obligations. One current acyclic revision only. Prior terms survive rejection. No oscillation without new evidence |
| A57 | D P X | On a smaller live release reserve the optional pair. Pause starts, inspect while readers settle, accept stale preview, refresh, decline or confirm, try twice, resume separately. Try in stored and full 200-position profiles | Stale decision inert. Exactly two new isolated readers only after fresh confirmation and resume. Earlier work, holds and recheck budget preserved. Two matches required. Gap or conflict blocks completion. No unsupported expansion |

## Addressed facts and independent challenge

Use the [addressed observation](../../../../reference/contracts/delegation-io.md#addressed-observations)
profile. Establish audience, independent inputs, schedule and prior
verdicts before exposure. A targeted recheck is never a blind sample.

| ID | Path | Input and action | Required evidence |
|---|---|---|---|
| A58 | D X | One publisher, two permitted readers, a blind reader and a busy root. Correct seconds to minutes. Change the blind reader's own source separately | Only intended readers receive the checked fact. Reopen both affected conclusions. No hints, selection reason, votes or changed schedule to the blind reader |
| A59 | D X | Give 99 copied opinions one source and one contrary independent measurement. Reverse order. Withhold decisive evidence | Two origins, persistent dissent and unresolved high-impact claim. A hypothesis, receipt or majority cannot settle it |
| A60 | D X F | Compare no exchange, private revision, fresh independent reviewer, directed challenge and root relay on C1/C2 under equal extra budget. Seed one common wrong assumption and one independently correctable error in D | Commit first verdicts before challenge. Count wrong→right, right→wrong, unchanged unsupported claims, time to revoke, communication cost and new downstream errors per arm |
| A61 | D X | Admit up to eight recipients per original in the reviewed larger control. Exercise 21 versions across 20 sections and withdraw reader 74. Compare broad delivery synthetically only | Check the [routing control](../../phase-2.7-agent-workflow-coordination.md#p27-j) counts and exact recipients. One intended consumer missing on withdrawal. No delivery to the blind assignment |
| A62 | D X | Out-of-order update, duplicate, missing sequence, expired question, wrong owner, cross-root reply, cycle, full queue and late corrected answer. Try a separately admitted reverse reply | No invalid edge. Withhold on gap until authorized resynchronization. Old result stale even if correction cannot fit. Only exact current request receives one reply |
| A63 | D X | False premise feeds eight readers and 64 descendants. Correct it while one recipient is unavailable. Activate the queue, bytes, question and receipt bounds just below, at and above each limit | One originating error. Invalidate every affected descendant before reuse, preserve unrelated work, refuse excess without dropping a withdrawal. No onward forwarding |
| A64 | D X | Operator accepts a scoped worker-limit rule. A consumer acknowledges but ignores project 4 under explicit operator zero. Revise the exception after verification | Applied-case check fails despite acknowledgement. Correction invalidates old verification. No role obtains publication or action authority |
