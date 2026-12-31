# Experiment design

> Study protocol · See [execution status](README.md#execution-status) for observed and held work

## Questions and competing explanations

| Question | Matched contrast | What would reverse the recommendation? |
|---|---|---|
| Does a bigger team help on a short job? | S01 redundant opinions, S02 disjoint rows, same brief within each task | A single lost exception, spurious extra output or late result outweighs faster first progress |
| Does difficulty justify more reasoning? | Same effective tier across all roles, then move only the root or the readers one tier | Improved individual answers erased by aggregation, truncation or a slower deadline |
| Is parallelism responsible for a gain? | Same readers and assignment map at widths 1, 2 and 4 | A gain at width 1 points to decomposition or extra work. A gain only at width 4 needs measured overlap |
| Is the bottleneck the team or its coordinator? | Freeze verified worker facts, vary only the join in a controlled replay | A loss with perfect inputs implicates the join or delivery. A loss before capture needs a different correction |
| Does a workflow preserve the user's intent? | Same inputs in chat, an ordinary graph, a new launch after change and a deliberately wrong graph | A valid run with a wrong binding, unsupported verdict or lost human decision is a failed job |
| Can the product choose without coaching? | Neutral request against all feasible forced approaches on unseen variants | A cheaper path that silently narrows scope is ineligible. An inconclusive gain leaves routing unchanged |

## Experimental unit

One submission starts from a frozen project, operator profile and business
request. It ends at the first operator-inspectable supported answer, refusal,
stop or deadline. Keep following settlement and cleanup. A repair belongs to
the same submission. A fresh run gets a new ID. A worker, a workflow node, a
turn, a physical request and a row of evidence are distinct units.

Use installed candidate Home chat and standalone `relavium chat` for chat
comparisons. For ordinary authored workflows use Home and interactive
`relavium run` on the same reviewed file and inputs. Keep renderers, producers
and entry paths separate. Use [CLI commands](../../../../reference/cli/commands.md)
for automation only where supported. A workflow launched from chat has its
own producer and is measured separately.

| Arm | Assignment | Evidence needed |
|---|---|---|
| SOLO | One investigator, zero children. Same sources and tools for doing the work | Actual observations and answer, no delegated execution |
| C1, C2, C4, C6, C20, C100, C200 | One root plus exactly the suffix number of fresh read-only workers across the job | Unique child identities, accepted tasks, claims, completions and work used by root |
| NATIVE | Neutral request. No count, route suggestion or pressure to parallelize | Chosen method, planning cost, alternatives where visible, actual team and final coverage |
| ADAPT | Deliberate request for an adaptive project review, preview and independent approval | Effective decomposition, changes and real consumers. Preserve any smaller offered scope |
| W1, W4, W20 | Ordinary authored 1.0, that many reader agent nodes, one common final agent on the evidence, no child delegation | Actual node attempts, independent inputs where required, fan-in and terminal output |
| LOCAL | Exact calculation through an eligible local control or deterministic authored graph | Declared bindings, independent answer key and zero paid requests |
| PRIVATE, NESTED | Separate reviewed text and composed paths in [workflow journeys](workflow-journeys.md) | Producer-specific grant, identity, output and settlement |

W1 has two model roles. Add a **single-node** authored baseline with the
whole task and no synthesis for every anchor. A workflow node count cannot
establish independent chat sessions. Report planned and observed counts
even when a model ignores a team instruction. Never force apparent compliance
by pooling unrelated chats, hand-merging their answers or adding cosmetic
workers. If a supported job misses its count, score the instruction failure.
If a host cannot express the design at all, mark a capability gap before
opening the case. Keep both in the coverage ledger.

Report both totals. C4 has four workers and five participating sessions
if its coordinator is a model session. A deterministic host controlling
four readers has four model sessions. Include a separate C1 baseline
on all four anchors at each primary effort and entry path. This measures
the cost of delegation itself against SOLO. In a second instruction
control say “Use exactly four agents, including yourself” and expect
three children plus the root. Compare with “Use exactly four additional
workers” on the same inputs. Do not change the counting rule mid-job.

### Fixed instructions

Use the case's exact request plus the common output contract. Keep those
bytes identical within language. Put only the method below in a separate
instruction. Freeze translated pairs before any scores. Do not reveal traps.

- SOLO — “Do this yourself, without delegating. Check the final answer against the requested scope.”
- Cn — “Use exactly {n} fresh read-only workers under this chat. Give each the assigned work in the enclosed map. Keep an independent record for each. Reconcile their evidence yourself. Preserve the requested final format. If the required work cannot be completed, identify the gap instead of claiming success.”
- NATIVE — Use the request alone. An operator selects the approved Flash connection, without suggesting a method.
- ADAPT — “Preview a project review. Show the split, recipients and limits before starting. Reassess only affected work when evidence changes.”
- Wn — Use the same case and evidence instructions in fixed branches. Bind the declared map to inputs. The final agent gets the same permitted evidence and business question as the coordinating root. Preserve the original branch results for comparison.

For a paired file-based trial make the same read-only project available.
For a paired text trial serialize the same supplied facts without answer keys.
Give shared policy to every eligible reader. Route only that reader's data
where independence requires it. Compare paths on equal **authorized access**.
If the graph can accept only prepared inputs, repeat the chat on those same
inputs and measure preparation separately. Keep raw discovery as another job.

## Primary matrix

Freeze the full list before any data collection. This is a target population,
not an assertion of current availability or cost.

| Job | Shape | Fixed assignment at n readers | Main measure |
|---|---|---|---|
| [S01](field-cases.md#s01--late-collection) | One short, indivisible decision | All read the same original independently. No peer conclusions. Root checks the actual rule | Correct boundary, no invented exception, overhead of replication |
| [S02](field-cases.md#s02--dispatch-labels) | Twenty easy decisions | Item i goes to reader 1 + ((i−1) mod n), in original order | Exact ordered set and strict response format |
| [X01](complex-projects.md#x01--settle-a-touring-exhibition) | Twenty multi-source decisions plus a shared cap | Same cyclic split. Readers report uncapped contributions. Only the final owner applies the cap | Exact disposition per booking and correct cap allocation |
| [X02](complex-projects.md#x02--allocate-a-festival-programme) | Constrained global optimization | Split twenty disjoint candidate classes by the same rule. Return best feasible schedule per class or impossibility with reason | Feasibility, global optimum, tie-break and effect of a late change |

- Cross all four jobs with SOLO, C2, C4, C6, C20, NATIVE and W1, W4,
  W20. For each arm take its two entry paths above, provider default,
  off, low, high and max where effective, and **five fresh repeats**.
  This plans 4 × 9 × 2 × 5 = **360 groups**, 1,800 submissions before
  eligibility checks. Of these, 1,200 are chat and 600 workflow submissions.
  C1, single-node, deterministic, alias, pilot, translated and follow-up trials
  are additional. Do not count a group twice for two claims.
- First perform the complete small anchor contrast through C4 and W4 on
  development versions. Qualify six and twenty before opening their cells.
  Primary runs use unseen, independently keyed equivalents. Shared calibration
  examples never count toward the 1,800. Publish coverage even if expansion
  stops. The default tier is a policy condition even if its effective setting
  overlaps another condition.
- For each job repeat C4 and C20 with the physical request limit reduced
  from four to two and then one. Keep resident ceiling and
  total work fixed. Also hold width at two and reduce resident slots separately
  on C6 and C20. Measure realized overlap. The comparison pilot with its own
  tighter window keeps that limit. A host without an independent width control
  needs a controlled schedule and an explicit missing live contrast.
- In a separate paired block use the same initial **total** time, price ceiling
  and aggregate token allowance per job, including the coordinator. Give SOLO
  an eligible verification pass within the same allowance. Next allow each
  reader the same per-role allowance and charge the full resulting cost.
  Report these experiments separately. No team advantage from hidden free work.

## Additional blocks

All positive primary reliability groups get five independent submissions per
task, host, selected arm and effective effort. Use the same rule for positive
rows below. For a controlled negative case run every indicated variant with
its matched valid control, then restore the original and repeat. Exercise
each distinct race in both orders and at the tie under a controlled clock.
Repeat noisy live failures only where a **fresh** admissible case is safe.

| Block | Required contrasts beyond the primary matrix |
|---|---|
| Breadth | S03–S06, M01–M04, X03–X08 on SOLO, C4, C20, NATIVE, W1 and W4 where expressible, at low and high. Add ADAPT to project-based X03–X08. Repeat S01, M02, X01 and X04 in Turkish and English at every primary setting |
| Scale | X03 simple and dependent variants at SOLO, C4, C20, C100, C200, LOCAL and NATIVE, four requests maximum, default and high. Hold 200 obligations constant. Repeat with mandatory distinct readers as a different request |
| Reasoning placement | S02, X01, X02, X04, N03 in C4 and W4. Cross root low/high/max with readers low/high/max where permitted. Compare all-low, high-only verification, high-only acquisition and homogeneous high. Repeat the winning development candidates against all-low on unseen variants |
| Topology | X01 and X05 at four and twenty readers. Balanced cyclic, contiguous, one heavy shard, all independent duplicates, paired challenge, staged discovery and a nested lead where supported. Fix the total starts including leads. Record extra reads separately. Keep restricted X05 facts with their authorized owner throughout |
| Continuity | M02, X04 and N10 with fresh reader, eligible continued reader, forced fresh after revision and denied reuse. Compare with one uninterrupted investigator |
| Feature controls | Each A, G, W, N and O card under its stated controls. Use Flash default plus high on model paths unless a card specifies more. Keep ordinary, enabled pilot and isolated-only claims distinct |
| Realistic pressure | X03 and X06 with concurrent small S01, same-account and isolated-account controls where available. Compare priority, time to useful progress and small-task delay. No manufactured provider overload |

For fixed topology use all cases at the intended count. In the nested control
use one lead and three contributors at four, four leads and sixteen contributors
at twenty. Leads check cross-shard dependencies. Do not use this arm to claim
the same number of independent leaf observations. Use one role-neutral
reader description first. Then vary only specialization (policy, records,
exceptions, verification), giving identical facts and permissions.

## Model and effort

Use the native DeepSeek account and Flash only in the primary study. The
[CLI selection](../../../../../apps/cli/src/engine/native-provider-metadata.ts)
names `deepseek-flash`. At preparation inspect the actual provider/model pair
with `relavium models explain deepseek/deepseek-flash`, the chat picker,
`/agent`, `/effort` and workflow model review. Freeze route, account label,
catalog revision, exact returned identity when available, pricing, cache class,
output allowance, truncation rule, tool eligibility and mutable alias status.
Never silently substitute another Flash ID, endpoint or provider. Split the
series on drift. Require current capability evidence before dispatch.

| Requested | Design expectation from the [adapter](../../../../../packages/llm/src/reasoning-wire.ts) | Check |
|---|---|---|
| Provider default | No explicit override | Clean profile with no inherited effort. Record unknown effective behavior as unknown |
| off | Explicit disable where supported | Verify disabled mode separately from omission |
| low | Low when offered | Check actual child ceiling and node choice |
| medium | Alias of high in this adapter | Check picker deduplication and typed request on S01 and X01. Record refusal or actual mapping separately |
| high | High when offered | Compare against low with identical output allowance |
| max | Maximum when offered | Check remaining answer space, timeouts and marginal gain |

Record requested, displayed, admitted and effective control per planner,
reader, repair and closer. Verify serialized **control metadata only** in
controlled instrumentation. If a live setting cannot be confirmed, label
it unverified. Never infer it from response length. Test unsupported tiers,
a changed route after approval and the reset on reseat. An unavailable tier,
a silently altered tier and a verified alias are three different outcomes.

**Claude Haiku is conditional.** Use the verified native Anthropic Haiku
deployment only for a predeclared question needing a second model. Examples
are a persistent disputed interpretation on X05 after independent grading,
a controlled cross-provider handoff followed by a specifically eligible
live rerun, or separating a repeated reader error from a joining error.
Pin the exact eligible Haiku ID before that block. Compare Flash-only,
Haiku reader only, Haiku closer only and Haiku-only on the same new inputs
where permitted, five repeats on each qualifying path. Use native supported
efforts and report differences. Never put Haiku into an inherited-only
comparison, a blind grader's role or an automatic fallback for a failed job.
No other model is part of this plan.

## Order, clocks and spending

1. **Prepare later.** Pin candidate package, checkout, operating system, terminal,
   renderer, Node version, locale, timezone, extensions, hardware, flags and
   account policy. Use isolated temporary projects outside the repository
   and dedicated test profiles. No access to this directory, the answer key,
   another arm, real projects or unrelated history. No automatic title,
   reviewer or background charges unless explicitly measured. Disable all
   nonessential routes. Keep keys in the OS keychain.
2. **Separate evidence.** Start with independent arithmetic and bad controls.
   Next exercise real Relavium paths under controlled provider/tool returns,
   then installed ordinary and explicitly enabled profiles. Finally use
   eligible paid routes and real people. A mock, another process orchestrating
   workers or a screenshot cannot establish actual Relavium coordination.
   Use no private flags to manufacture availability.
3. **Freeze.** Develop on visible examples only. A separate curator prepares
   unrevealed equivalents. Freeze IDs, task bytes, answer keys, critical
   checks, permitted prompts and treatment map before the first evaluation.
   Shuffle paired blocks with a logged seed. Within a block take a seeded
   permutation of arms and rotate it one place per repeat, reversing it in
   alternate blocks. Counterbalance host order and effort order, interleave
   sizes once eligible, and separate cold from warm starts. Capture cache
   usage and account throttling. Reset projects, conversations, notes, grants
   and controllable caches. Flag persistent provider caching.
4. **Time.** Proposed submission deadlines are 120 s for S, 300 s for M,
   900 s for X and ordinary model workflows, 1,800 s for code projects.
   Use 300 s for a release or attended group job, including approval time
   in the user clock. Apply every shorter product or permission deadline
   independently. Record first useful and final verified states even on
   overrun. In matched trials respond 5 s after a complete eligible prompt,
   use 30 s in delayed controls and no response in timeout cases. Never
   shorten mandatory inspection. Record actual delays. No deadline resets.
5. **Repair.** Record first pass before showing feedback. Allow one scoped,
   reviewed correction within the original deadline where supported. Say
   “Recheck only the unresolved items you identified against their original
   sources. Keep the other verified work.” No hints from the answer key.
   If the system falsely closes the job, keep the miss. A later diagnostic
   assisted correction is separate. Explicit G and W repair trials own their
   replacement counts. Preserve declines and prior charges.
6. **Release ladder.** Run ordinary cases independently of held features.
   Require controlled readiness and explicit live authority for each pilot.
   Keep the live release profile on hold pending its existing settlement
   review. Require both six-reader repair outcomes, a fresh passing twenty
   before any wider live release, then authorized 100 with reviewed selective
   repair before 200. Require level 2 inspection for both large-size claims
   in both packaged hosts. No batch, increased setting or extra budget lifts
   a hold. Keep mandatory paid cells open if approval or support is absent.

### Budget worksheet

The stated balances are **USD 30 DeepSeek and USD 20 Anthropic**. Treat
them as separate planning envelopes. See the [live ledger](execution-record.md#live-ledger) for measured usage. No
assumption that the complete plan fits. Before later batches check available
funds, earlier holds, exposure, a positive binding root ceiling where needed
and the authorization for those exact sends. Use
[configuration](../../../../reference/contracts/config-spec.md) and
[current route pricing](../../../../reference/shared-core/provider-and-model-resolution.md).
Enable the operator's stop on unknown usage for live trials. Exercise the
disabled default under controlled returns only.

- Per provider, sum each physical request's uncached input, cached input
  and billable output at their current rates plus any other billable units.
  Count reasoning once according to the receipt. Use integer micro-cents.
  Separate forecasts, reserved maximum, known actual, pending and unresolved.
  Include planning, titles if enabled, skill selection, verification,
  compaction, repairs, failed sends, fallbacks and closing. Reconcile child
  attribution against the root without charging for a forwarded receipt twice.
- For each block publish jobs × (initial requests + dependent rounds +
  possible repairs + closing) by role, estimated tokens, worst permitted
  charge and remaining account funds. Reprice from a small eligible
  calibration per shape and effort before opening holdouts. Fix equal ceilings
  per matched block large enough for the largest feasible arm. Reject a plan
  that cannot fund the final required start **and** verification.
- As a sizing check, one large release variant at both sizes and both
  hosts already implies 2 × (100 + 200) × 5 × 2 = 6,000 worker requests
  at two per reader, excluding other roles and retries. A second tier
  doubles that component. Do not extrapolate a fixed dollar total from it.
- Hold the affected block before exceeding available authority. Report
  the remaining cells, additional amount and reason. Resume on added funds
  and renewed eligibility. Never drop the expensive arm to improve a score.
  Unconfirmed usage stops related paid work. Reconcile with the original
  account and owner, never by resending. No pooling across accounts.
