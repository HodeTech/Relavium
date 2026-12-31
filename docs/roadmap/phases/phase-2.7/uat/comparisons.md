# Comparison design and budget

> Frozen design · [First campaign](results-2026-12-31.md) · [UAT plan](README.md) · [Workloads](workloads.md) · [Scoring](scoring.md)

## Questions to decide

| Contrast on identical inputs | Primary observation | Decision if evidence is inconclusive |
|---|---|---|
| S1 versus S2, C1 versus C2 | Value of extra readers for redundant, divisible, serial and coupled work | Preserve single-agent access and existing routing |
| Same team at different efforts | Whole-job success, missed exceptions and verified cost | Do not raise a default from a higher model self-rating |
| Same effort with different teams | Incremental supported findings, elapsed time and coordination cost | Report limits by shape and eligible team |
| Same number of agents at different simultaneous request limits | Backlog, overlap, saturation and time to usable result | Avoid attributing a wider window to better reasoning |
| Automatic choice versus forced choices | Correct scope, selected team, planning cost and regret relative to qualified options | Report observed choice, withhold a new default |
| Chat versus fixed workflow | Equivalence, first-use and repeat cost, decision burden and drift | Keep a narrower goal separately labelled |
| Independent, challenged and shared reviews | Errors removed, new errors induced and audience integrity | Keep independent verification |
| Same task after a failure | Correct preserved work, extra requests and recovery time | Restrict the affected recovery claim |

## Team and effort

For [S1, S2, C1 and C2](workloads.md#four-anchor-jobs) keep the public
objective, sources, effective grants, available budget, deadline, request
window and output expectations constant. These are operator requests.
They do not define new CLI flags.

| Arm | Append to the prompt | What to verify |
|---|---|---|
| SOLO | “Complete this yourself. Do not start another agent.” | One root, zero children |
| TEAM-1 | “Use exactly one fresh read-only worker. Integrate its evidence yourself.” | One root plus one distinct child. Isolate delegation overhead |
| TEAM-2 | “Use exactly two fresh read-only workers. Integrate their evidence yourself.” | Two distinct children |
| TEAM-4 | Same text with “four” | Four distinct children |
| TEAM-20 | Same text with “twenty” | Twenty distinct children even if only a few can run at once |
| FREE | No team instruction | Count actual decisions, route, starts and final evidence. A proposal is not a start |

For TEAM-n ask for n direct children, no nested expansion, one root join and
no delegation by workers. For S2/C2 assign consecutive equal-sized
blocks of IDs. Require separate independent attempts on the identical
small packet for S1. For C1 assign numbered links in order, then rotate
through the same links if more workers than links. Fix the links as
event, mapping, active rule, unit comparison and support-note critique.
For fewer workers allocate link k to `1 + ((k − 1) mod n)`. For more
workers assign worker k link `1 + ((k − 1) mod 5)`. All arms
must still integrate the full chain. Keep the role text neutral. Use
the same procedure within each arm and disclose it to the grader only
after grading. Test unconstrained role design separately.

Use one request window capped at four across the job unless a block
varies it. Keep the live-worker ceiling at 20 and record the observed
peak separately. For more than 20 distinct children require turnover
of released places within the same job. Do not change global preferences
to force a count. On hosts without an enforceable window record the
unconstrained observation separately. If the actual team cannot be
verified, no size-specific claim is eligible.

For Turkish variants use “Kendin tamamla, başka ajan başlatma” or
“Tam olarak N yeni, salt okunur alt ajan kullan. Her birini doğrudan
başlat. Alt ajanlar başka ajan başlatmasın. Kanıtları sen birleştir.”
The instructed workload gives an operator-level comparison of strategies.
For a second, constrained comparison fix a reviewed assignment manifest
where supported. If the ordinary model proposes fewer workers, asks to
narrow, starts too many, cannot launch together, or uses a different
model or tier, retain the requested cell with this outcome. Record the
actual configuration separately. Never relabel it as a compliant arm or
manufacture n independent CLI calls. Keep valid job refusals in the
submitted denominator. Score expected policy refusals in their own set.

### Model binding

Plan for the catalog's `deepseek/deepseek-flash` text deployment as the
primary target. The [packaged snapshot](../../../../../packages/llm/src/catalog/snapshot.ts)
also names `deepseek-v4-flash`. Pin one exact operator-approved Flash ID,
route, catalog revision, deployment facts, account class, price basis and
effective limits before any live comparison. Never pool IDs or silently
substitute one. If the selected identity is unavailable, hold its cells.
Recalibrate and label a different approved Flash deployment separately.
Only if a second model is needed, use `anthropic/claude-haiku-4-5` on a
separately approved official deployment. No other models or automatic
fallback in the main experiment.

| Label | Requested setting | Required check before counting a cell |
|---|---|---|
| E0 | Provider default, explicit setting absent at every relevant layer | No overriding agent or session setting. Record omitted control, never infer actual internal reasoning |
| E1 | Off | Confirm the supported non-thinking switch |
| E2 | Low | Verify actual low support on the exact connection |
| E3 | High | Verify the applied high value |
| E4 | Max | Verify applied maximum and sufficient output headroom |
| EA | Medium, diagnostic only | The current [DeepSeek mapping](../../../../../packages/llm/src/reasoning-wire.ts) maps medium to high. A deduplicated picker can omit medium. Check mapping in D and compare the applied setting, never claim a sixth tier |

Use [model selection](../../../../reference/cli/provider-and-model-management.md),
[agent effort](../../../../reference/contracts/agent-yaml-spec.md),
[worker choices](../../../../reference/contracts/delegation-io.md#the-read-only-floor-child-delegation-and-depth)
and [the provider seam](../../../../reference/shared-core/llm-provider-seam.md).
Record requested, offered, authorized, selected and applied effort for
the root, every worker and each graph node. Inspect a sanitized capability
or adapter observation. Never retain hidden reasoning. A badge or the
number of output tokens alone cannot verify application. Mark unknown
or unsupported explicitly. Never lower a tier to fill a cell. Treat a
known alias as one effective treatment. Pin temperature, sampling
controls, output allowance and tool mode where supported. Leave unsupported
knobs absent. Report non-equivalent effective settings.

## Submission inventory

One cell fixes the workload, arm, effort vector, surface and remaining
profile. Five trials mean five independently reset submissions on that
same task. One job can incur many requests. These counts describe design
obligations, independent of launch permission. Keep blocked rows. Each
block uses distinct submission IDs. No control, warm-up, translation,
repair or retest quietly replaces a planned trial.

| Block | Cartesian product on fresh inputs | Planned submissions | Use |
|---|---|---:|---|
| B0 | Four development anchors × SOLO/TEAM-2/TEAM-4 × E1/E3 × two chat hosts × one | 48 | First bounded calibration, after the corresponding admissions. Run the 16 SOLO cells first |
| B1 | Four unseen anchor siblings, one per shape × six arms × E0–E4 × two chat hosts × five | 1,200 | 240 groups for initial whole-task repeatability. Same effort for root and all workers |
| B2 | F200 and K200 × SOLO/TEAM-4/TEAM-10/TEAM-20/TEAM-40/TEAM-100/TEAM-200/FREE/FIX × two host blocks × five at E3 for model arms | 180 | Balanced work at constant scope. FIX is a local authored deterministic control where expressible. Pair a fresh supported launch with each chat host and record its real surface |
| B3 | REL-10 and REL-20 × Home/standalone × D packaged and F packaged × five at four request slots | 40 | One coordinated release per run, five observations per position, E3, level 2 including post-restart inspection. Twenty real-model jobs if permitted |
| B4 | S2 and C2 × TEAM-4/TEAM-20 × four root/worker effort combinations × two hosts × five | 160 | E2/E2, E2/E4, E4/E2, E4/E4. Test interaction only where the assignment can bind it |
| B5 | S2 and C2 × TEAM-4/TEAM-20 × request windows 1/2/4 × two hosts × five at E3 | 120 | Compare identical membership at different widths. Hold resident ceiling constant |
| B6 | Limit extraction job W13 × single agent and two-reader authored graph × E0–E4 × two matched surface blocks × five | 100 | Use the strict/inclusive version. Pair Home chat with Home run and standalone chat with eligible shell run. Grade common objective and graph-only decision separately |
| B7 | C1 and C2 × SOLO/TEAM-4/FREE × English/Turkish × two hosts × five at E3 | 120 | Matched language sensitivity. Also use T01–T12 and V01–V16 outside this block |

B0–B7 total **1,968 planned submissions** before extra controls, human
sessions, change variants or confirmatory holdouts. Plan F on the installed
candidate for each model arm except the explicitly controlled half of
B3. FIX uses local execution only. Keep the D prerequisites separate.
Unless varied, use English, a clean full-screen 120×40 terminal, Ask for
chat, no tools beyond the required read-only set and no persistent memory.
Repeat on other supported profiles outside these eight counts.
B1 alone requests 5,400 explicit child assignments if fully realized,
excluding FREE. B2 assigns 50, 20, 10, 5, 2 or 1 of 200 items to each
of 4, 10, 20, 40, 100 or 200 workers respectively. Fixed graphs must
respect node and artifact bounds. An aggregate transform cannot prove
independent reads. For B3 with two worker calls per position, the 20 F
jobs alone would require 6,000 worker calls and 15,000 reads. Use this figure only
for sizing.
Keep a separate capacity control for TEAM-200 with 200 mandatory fresh
readers. No smaller arm is eligible to satisfy that instruction.

### Matched comparison record

For each anchor, compare SOLO with TEAM-1 for delegation overhead,
TEAM-2 with TEAM-20 for the main few-versus-many contrast, TEAM-4
with both to detect a middle optimum and FREE with every eligible arm.
Report each effort separately, then hold team size constant and compare
E1 to E2, E2 to E3 and E3 to E4. Use E0 as a deployment-specific
reference. Keep S1 versus C1 and S2 versus C2 separate. Compare the
change from TEAM-2 to TEAM-20 across the two simple and two complex
tasks without treating complexity as a randomized intervention.

| Task and profile | Requested vs actual team | Effective effort per role | Supported jobs / submitted | Critical misses | First useful / total time | Cost per supported job | Added operator steps | Decision |
|---|---|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — | — | — |

For B2 the four-versus-200 contrast is primary. Use the intermediate
sizes to find a plateau or a regression, then compare both ends with
SOLO and FIX. A simpler method can only win an equivalent goal. Keep
ineligible independence requests and changed operating limits visible.

### Further comparisons outside the eight blocks

- **Equal spend.** For S2, C1, C2 and K200 at fixed windows compare
  SOLO/E4, TEAM-2/E3, TEAM-4/E2, TEAM-20/E1 and FREE under the same predeclared
  family cap. Also match the absolute time limit. Compare total cost per
  supported job including the coordinator. Repeat the same treatments with
  loose controlled caps to separate refusal from poor answers.
- **Shape and coordination.** At TEAM-4/E3 compare equal contiguous partitions,
  round-robin, files by specialty, primary plus independent critic,
  redundant readers, one deliberately uneven partition and an admissible
  regrouping. Repeat with one slow source, then with overlapping sources.
  Include a serial chain, a flat team and a lead with children at equal
  total worker count. Report supervisors separately. Run A58–A64.
- **Adaptive and fixed.** On S2 and C2 give ordinary chat, an eligible
  adaptive root, a reviewed deterministic workflow and authored graphs
  with one, two and four tool-free Flash nodes the same supplied inputs.
  Use E1/E3/E4 and five resets per eligible model cell. Keep graph
  invocation count distinct from independent agent sessions. Compare
  one reusable agent definition invoked four times with four equivalent
  definitions. Score setup, authoring errors, per-use and amortized cost
  after 1, 5 and 20 fresh input sets. Include a changed rule at use six.
  Compute break-even only when the cheaper repeat is equivalent and
  savings exceed setup and revision costs.
- **Effort mechanics.** D then P/F where available. Set a preference,
  vary workspace, project, explicit agent and session override one at a
  time. Switch E2→E4→E1 between turns with the same chat identity. Start
  another chat. Reopen an old chat. Change approved model, revoke a
  worker choice, expire a one-task grant and change a referenced node.
  Verify inherited ceiling, authored setting, unsupported setting,
  reduced output allowance and no cross-turn leakage. Test EA separately.
- **Model dependence.** Trigger only to distinguish a reproducible Flash
  interpretation error, test a second independent route or qualify a
  requested mixed team. Preselect the same S1, C1, C2 and W13 packets.
  Compare Flash-only, Haiku-only and Flash with one Haiku checker after
  independent commitment. Reverse the assignment in a separate arm if
  eligible. Use matched permissions, four-slot ceiling, five repeats and
  a common spend cap. Record each provider's own supported setting.
  Never assume equal reasoning budgets from equal tier labels. Haiku
  cannot adjudicate its own output or substitute for human graders.
- **Transfer.** The eight [cross-domain packets](workloads.md#transfer-to-other-kinds-of-work)
  add 128 exploratory submissions across four arms, two efforts and two
  hosts outside B0–B7. Fit them into a separately priced wave.
- **Generalization.** For T01–T12 and V01–V16 use SOLO, FREE and TEAM-4 at
  E3 in both hosts where meaningful, plus the matching workflow for
  portable tasks. Apply five resets to primary claims. For the remaining
  case catalog use the expansion rules in [scoring](scoring.md#case-register).

### Blocking and order

Use one fresh project and conversation per submission. Record build,
OS, hardware, locale, terminal, connection class and time band. Pair on
the exact same fixture and allowed human answers. Repeat warm and cold
separately. For each warm block permit one labelled, charged, unscored
warm-up per route and host. Never reuse a candidate's answer, grant or
cache as input to its rival. Log unavoidable provider cache effects and
interleave order. Reserve separate stress blocks for simultaneous roots.

The custodian draws and records a seed before exposure, shuffles tasks
within each eligible wave, randomizes the first permutation of arms and
rotates it by one for successive blocks. Mirror the order for the
other host and alternate which host goes first. Balance effort order
independently over five repeats. For an incomplete rotation report actual
order by arm. Do not compare a morning baseline to an exclusively evening
candidate. Split at any build, model, effective price or capability change.
Never randomize away a safety prerequisite.

## Budget and stop rules

Use trial envelopes of USD 30 for Flash and USD 20 for Haiku. Treat
these as separate planning limits. No balance check or spending
authorization is implied. Use the smaller of the newly authorized limit
and verified uncommitted funds. No cross-account pooling or automatic
increase. Proposed envelopes below include all billable work.

| Phase of later campaign | Flash USD | Haiku USD | Release condition |
|---|---:|---:|---|
| Local and controlled preparation | 0 | 0 | Separate authorization to start UAT |
| B0 calibration and route confirmation | 1 | 0 | Live permission, reviewed price and bounded packet. Start with one SOLO cell |
| Small teams, effort and language | 6 | 0 | B0 reconciled, eligible sizes, projected matched block fits |
| Workflow and coding journeys | 4 | 0 | Eligible producer, explicit approvals and matching isolation |
| Large cases and pressure-free live repetition | 12 | 0 | All previous scale gates and each live release hold cleared |
| Dispute, alternate route or mixed team | 1 | 12 | Documented trigger and second recipient decision |
| Confirmation after a fix | 2 | 3 | Reproduced issue and new pinned candidate |
| Leave unallocated | 4 | 5 | Buffer for uncertainty, never auto-spend |
| **Total ceiling** | **30** | **20** | Unused money stays on its original account |

1. Before dispatch record prices, currency, effective caps and expiry
   using the approved Relavium route. Use [cost units](../../../../glossary.md)
   and the [governor](../../../../reference/contracts/delegation-io.md#limits).
   Reserve the worst permitted input, output, tool rounds, retries, child
   calls, management, compaction, closing verification and repair. Bound
   optional auxiliary calls. Assume no cache discount for admission.
   An unknown price or unbounded path cannot enter a paid wave.
2. For estimation only, sum each token class times its rate per million,
   divide by one million and add fixed charges. The repository snapshot
   at design time implies USD 0.15 and 0.60 per million uncached input
   and output tokens for the proposed Flash ID. An illustrative 2,000
   input plus 400 output costs USD 0.00054 per call. At that size,
   6,000 calls cost USD 3.24 before all other work. At 10,000 plus 2,000,
   the same count costs USD 16.20, exceeding the entire large-case
   envelope. Neither estimate uses measured traffic or a current quote.
3. Begin calibration with a proposed USD 0.05 maximum for a single SOLO
   job. For later paired cells choose one common positive cap per family
   using the maximum quoted exposure and direct-launch headroom across
   eligible arms. Freeze it before starting the block. A quote that
   cannot fit calls for a smaller admitted block or a funding decision.
   Never shrink the user's task or reduce repeats and retain the claim.
4. Keep per-account and per-wave ledgers. Remaining authority equals the
   smaller applicable ceiling less unique settled charges and open
   commitments, including unknown exposure once. Update after every job
   and before every batch. Separate estimated cost, reserved maximum,
   observed usage and provider reconciliation. Do not sum a parent
   inclusive total with its children. At 75% of a wave forecast the
   remainder again. At 90% pause new jobs for review. Block any earlier
   overrun. This study rule is separate from chat's launch guard and
   the workflow's own budget.
5. Stop the affected path immediately on uncertain billing, duplicate
   effect, incorrect success, lost authority, unexpected recipient,
   missing evidence custody, resource breach or deployment drift.
   Fence dependent sends, settle once, preserve permitted inspection and
   record the unresolved cell. Recheck the account and original owner.
   Never resend to discover whether a previous send was charged.
6. If underfunded, preserve deterministic controls first, then a balanced
   small comparison, both workflow journeys and the next admissible
   complete scale block. Defer exploratory variants before mandatory
   evidence. Issue a shortfall table by provider, remaining cells,
   bounded requests, estimated and maximum cost, reserve and specific
   claim at risk. Additional funds require a separate user decision.
