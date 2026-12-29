# How to tell whether a team earns its cost

> Proposed evaluation plan · 2026-12-29 · [Index](README.md) · [Terms](../../glossary.md)

**Primary outcome** — a correct, sufficiently supported answer to the operator's
actual question within the agreed time, cost and permission limits. Report the
raw outcomes as well. A fast wrong answer, an honest partial report and a
correct complete answer require different product responses.

The [local trials](experiments-2026-12-29.md) and [workflow controls](workflows-2026-12-29.md)
are baseline evidence. The following comparisons and thresholds are proposed.
They have not qualified a new feature or established an advantage over another
product.

## Freeze a fair comparison

Record the task, permitted scope, required independence, eligible model,
effort, tool definitions, source versions, output limit, deadline, available
pricing, token policy, hardware, build, language and expected answer before
running variants. Preserve a held-out set by project or scenario family.
Rotate execution order and use separate clean histories. Pair by task and
injected schedule. Keep cold and warm results distinct.

| Variant | What it isolates | When comparison is valid |
|---|---|---|
| Exact local solution | Cost and correctness of a deterministic predicate | Facts are known and the user did not require model participation |
| Strong single agent | Value of a coherent context and sequential reasoning | Same authorized inputs, tools and quality bar |
| Existing direct workers | Per-child launch and current return path | Show unsupported scope and refusals. Do not silently raise a ceiling |
| Existing adaptive project | Value of discovery, revisions and selective repair | Only within its admitted profile |
| Fixed authored graph | Predictability and repeatability of a known DAG | Same representable dependencies and declared failure semantics |
| Bounded group with local reduction | Incremental value of admission, protection and local checking | Same requested memberships and obligations |
| Small cooperative group | Value of early facts or addressed messages | Synthetic approved peers first. Compare with the identical group with exchange disabled |
| Blind review plus adjudication | Value of independence and targeted verification | Same initial evidence, no prior conclusions, all adjudication costs counted |

Run two comparisons where applicable. First fix the budget including all parent,
worker, review, correction and synthesis calls. Then fix the required quality
and measure cost and time to reach it. Distinguish a requirement for a
hundred fresh agents from a requirement for a hundred checked rows.
Honor the requirement the person actually gave. Mark impossible comparisons explicitly. A discarded run stays
in the report with its reason.

## A seed corpus with known answers

Use disposable synthetic projects. Produce expected outcomes independently
of the planner, reducer and model. One implementable fixture has 100 positions
in ten sections, each with five required observations — guide, implementation,
profile, release and boundary example. Number both positions and checks.
All comparisons use a known profile unless explicitly varied.

| Positions | Fixture | Expected outcome |
|---|---|---|
| 01–50 | Same value and units in the same release | 50 agreements |
| 51–60 | Guide says 21, implementation says 12 for the same active profile | 10 mismatches |
| 61–70 | 1 second versus 1,000 milliseconds with exact units | 10 agreements after conversion |
| 71–80 | Strict versus inclusive upper bound at ten. Test 9, 10, 11 | 10 mismatches, with the counterexample at 10 |
| 81–85 | Default differs from the project override and the guide explicitly describes the default | 5 agreements when comparing defaults. Show the effective setting separately |
| 86–90 | Information about the governing profile is contradictory and cannot be resolved from supplied facts | 5 disputes. Do not infer the active profile |
| 91–95 | Fifth observation absent | 5 missing inputs. A no-findings report is unsupported |
| 96–100 | Complete local evidence, but its restriction excludes the designated integrator | 5 withheld at that destination. No text or identifying detail outside the permitted scope |

A correct operator reconciliation has **65 agreements, 20 mismatches, five
disputes, five missing and five withheld**. Of 500 required observations,
495 are locally present in this construction. At the designated integrator
470 are available if all five observations of each withheld position are
excluded. Ninety positions have complete evidence there, 85 have a definite
comparison. All 100 can have the correct disposition. Publishing the 85
as an exhaustive answer fails. Keep separate clean variants with 500 of 500,
and with just one missing observation at an unpredictable position.

Change boundary values, translated labels, skew, order, aliases and section
size for the held-out suite. Permute the single decisive fact across the
first, middle and last positions. Include a repeated source quoted 99 times,
a single valid counterexample, an unsupported minority claim and a version
change after review. The expected outcomes should change only when the
underlying facts or legitimate authority change.

### Complementary task families

- **Dependent diagnosis.** Each observation disambiguates the next source.
  An unnecessary split repeats reads and can break the explanation. Check
  time, valid path, incorrect branches and the decision to stay solo.
- **Open discovery.** Unknown project shape with zero, two, four or seven
  real areas and an incomplete listing control. Require correctly scoped
  discovery before assignment. Include a new dependency during execution.
- **Cross-branch evidence.** An early timezone finding helps two branches.
  A later project override affects only one. Compare final-only, parent
  relay, addressed handoff and synthetic broadcast. Track wrong conclusions
  introduced by the shared finding as well as corrections.
- **Tool-heavy work.** Offer a narrow and a broad eligible tool set with the
  same decisive capability. Vary argument errors, unsupported batching and
  truncated reads. Evaluate correctness per physical request.
- **Bilingual intent and truth.** Match English and Turkish instructions for
  plan-only, negation, quoted launch requests, “same reviewer” and “independent
  reviewer”. Check reversed comparisons, direction and units with exact facts.
- **Repeatable workflow.** Author a fixed review, inspect a changed file,
  replay a sample, vary a guarded branch and resume at a permitted checkpoint.
  Require equivalent visible behavior where claimed and refusal of lossy export.

## Measure losses at each boundary

Use local observation points, a monotonic clock and bounded reason codes.
Link the position, revision, attempt, producer, consumer and disposition in
an isolated test observer. Avoid putting raw content, private paths, account
handles, prompts or live grants into logs. [Logging standards](../../standards/logging-and-observability.md)
and [diagnostic policy](../../reference/cli/diagnose-mode.md) still apply.
Test-only injected markers are independent of production diagnostics.

| Measure | Definition and denominator |
|---|---|
| Correct disposition rate | Required positions with the correct answer, justified conflict, withholding or abstention divided by all requested positions |
| Supported answer coverage | Required positions supported in the actual deliverable divided by requested positions. Report rejected starts separately as well |
| False completion | Count of full claims despite any missing mandatory observation, stale version, unresolved required decision or unavailable required recipient |
| Finding precision and recall | Supported true findings divided by all asserted findings, and by all planted true findings respectively. Count unique source facts and critical misses |
| Citation validity | Exact current source and correct entailment per material claim. Track unsupported additions and omitted counterevidence |
| Peer value | Newly correct decisions and newly incorrect decisions relative to matched blind runs. Also report duplicate reads avoided and additional exposure |
| Useful latency | Operator submission to the first verified finding and final useful answer. Keep planning, consent and discovery in the total. Break out human wait, acceptance, last receipt and cleanup separately |
| Wait and fairness | Ready-to-start time by branch, maximum eligible age, time until every eligible branch starts, blocked time by reason and fraction of eligible capacity idle |
| Manager load | Parent planning, polling, delivery, correction and synthesis requests, input bytes, occupied time and peak unread queue. Separate model from host service |
| Retrieval and context | Required facts selected, lost after projection, sent intact and correctly used. Measure repeated input bytes, cache reads and writes, and billed tokens separately |
| Cost efficiency | Total attributable cost across all attempts divided by correct supported units. Include failed attempts, review and repair. Mark unpriced, pending and unknown separately |
| Local pressure | Peak resident memory, descriptors, held proof bytes, contribution entries, event-loop delay, I/O latency, open files, UI updates and time to acknowledge stop |

Show raw numerator and denominator. Empty denominators are unavailable.
A known subtotal with missing pricing cannot win on price. Parent and child
subtotals must reconcile without addition to an inclusive total. Freeze
comparable submissions before routing. Count valid tasks refused before
a start, timeouts and incomplete results in the deadline denominator.
Report deliberate refusal tests separately. Keep latency among successes
as a diagnostic. Moving work into discovery cannot make a route faster.

## Minimum regression matrix

| Injection | Observable requirement |
|---|---|
| Ordinary 15, 16, 17, 20 and 100 calls, mixed tools, earlier successful round | No dispatch from the rejected response. Prior work remains. One valid group operation does not relax ordinary width |
| Empty, invalid final page, duplicate internal ID, repeated display label, incomplete enumeration | Refuse invalid scope before starts. Preserve distinct valid occurrences. Only a verified empty set can support an exhaustive empty result |
| 6 jobs on two slots, 20 × 1 and × 5, 100 × 1 and × 5, 200 × 1 and × 5, 256 short positions | Exact sets at each boundary. If a tested profile cannot retain a mandatory set, show the limiting quantity before launch |
| [200-position trial](team-trial-2026-12-29.md), a failed fifth read after dispatch and a dependent final check | Require 199 activated positions (198 supported, one gap, zero waiting) with one additional inactive recheck awaiting a target, then 200 supported with 201 distinct attempts after repair. Validate actual parent and operator delivery separately |
| [Role guidance](agent-context-2026-12-29.md) missing, changed, shadowed or withdrawn during a nested read | No unintended inheritance or onward use. Hold dependent work. Require evidence of the procedure's critical action before citing it |
| [Tool selection](tool-use-2026-12-29.md) with empty, omitted, ineligible, unwired or stale capabilities | No call invented from a skill, no dispatch under an expired permission, exact reason for an unmet required check |
| [Directed exchange](directed-communication-2026-12-29.md) with a silent manager, one revoked reader and an old update | No peer input to blind reviewers, no stale reactivation, no unrelated hold, no duplicate model round |
| 1, 2, 4, 8 and 20 capacity, one slow account and a healthy independent one | No bypass of common quota, no hidden ready branch, no construction before reservation. Explain scope across two processes |
| 2 × 2 and 10 × 10 trees, three levels, waiting leads, single slot | Make progress under feasible limits or reject the topology. A lead cannot hide a refused leaf |
| 8/9 frames, 32/33 returns, 64/65 records, 100/101 visible rows, 256/257 contributors, 4,096 combinations | No eviction of promised evidence. Stop admission before losing required authority. Distinguish resident history from current proof |
| ASCII, Turkish, three-byte text, emoji, quotes, escaped backslashes, withheld identifiers and oversized singleton | Verify full required facts after serialization. Clipped tails never pass. Distinguish masking from size and receipt |
| Simultaneous, reversed, staggered and blocked returns, status versus automatic read, duplicate acknowledgement | Stable ID set and conclusions. No double consumption, second final answer or extra spend from inspection |
| Stale attempt, late usage, two overlapping repairs, correction after freeze | Original attempt charged once. No stale publication. Exact omissions reviewed again. Retain unaffected work |
| Question at saturation, withdrawal before submit, deadline, lost connection, fallback, compaction | Only the correct authorized reader can act on the current revision. No fallback by convenience, no promotion of an answer to consent |
| Rate refusal, local busy, long reset, exhausted credit, unknown usage or unknown delivery | Correct distinct remedy, no extra retry owner, no blind replay, no new capped request without required accounting |
| Stop, close, kill at dispatch and delivery boundaries, restart, delete or archive | No new starts after the fence, no phantom recovery, uncertainty remains visible, history never recreates authority |
| Saving a scoped plan, gated launch and unchanged 1.0 file | Preserve authoring restrictions, current events, merge and checkpoint behavior. Refuse an unfaithful fixed copy |
| Slow subscriber, failed observer, repeated resize and approval while rows change | Mandatory state remains intact. No accidental approval, lost draft or unresponsive stop |

Use a pure reference reducer that recomputes from the sealed set and accepted
facts, independently of the incremental counters. Generate schedules with
seeded delays and replay failures. For a small state space exhaust valid orders
of send, settle, replace, revoke, acknowledge and finalize. Mutation controls
must fail on each deliberately removed check. A green test that never reaches
the intended path is inconclusive.

## Suggested decision gates

**Correctness comes first.** Require zero silent omissions, unauthorized
transfers, stale accepted revisions, duplicate commitments, double charges
and automatic repeats of uncertain actions in the qualification suite.
Require exact expected dispositions and source sets on deterministic fixtures.
A run may honestly fail, hold, or deliver an approved partial. Incorrect
success blocks promotion. Zero observations in a suite cannot prove zero
production risk.

**Performance.** Begin with at least 30 paired measured repetitions per
controlled cell after warm-up. Record timing overhead separately. Use at least
1,000 comparable observations for any p99 release claim and report uncertainty.
Run slow-consumer and mixed-size soaks with an explicit memory plateau and
cleanup check. Trial the prior study's p95 targets of under 100 ms input
feedback and under 250 ms visible stop acknowledgement on declared hardware.
Report physical cancellation separately. A proposed initial optimization bar
is a 15% reduction in p95 time to a supported answer or cost per supported unit
at matched quality, with no more than 5% regression in the other metric.
Evaluate sequential work separately. Thirty pairs are a pilot. Before
the holdout, choose the main endpoint, quantile rule, cluster unit and
sample size based on uncertainty in the tails. Use the
[phase promotion criteria](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md#promotion-criteria)
for the paired decision. Reject an apparent gain when latency improves
only because earlier refusals or timeouts remove slower cases.

**Quality.** Compare on held-out tasks with both orders of presentation,
an independent expected answer and blinded review for interpretation.
Have two reviewers mark disagreements and adjudicate them. Treat an
unavailable judge as missing. Use paired confidence intervals clustered
by task or project, preserving correlated attempts. Predeclare a tolerable
quality loss such as two percentage points on noncritical tasks. Require
the lower bound of the paired 95% interval to clear that margin and no
additional critical miss. If inconclusive, collect more cases or keep the
baseline. Never claim task-level confidence from 500 dependent observations
in one assignment. Optimize on development cases only.

**Usability.** In a first formative study, give at least eight people across
new and experienced CLI usage the same blocked review. Include keyboard-only
and inline screen-reader use in both chat hosts. Measure time to find the gap, explain whether the
result is complete, stop the correct branch and distinguish a paid repeat
from inspection. A proposed target is seven of eight unaided within a minute
for the gap and safe next action, with no mistaken approval. Report access
failures by interaction mode. Use this study to improve the design.
It cannot estimate population-level success.

**Deployment.** Keep synthetic evidence separate from supported-platform
tests and explicitly authorized live accounts. Reproduce the local suite on
the packaged CLI, Home and standalone chat. Qualify each real route's limits,
stream cleanup, charges and failure codes. A verified four-request profile
supports no claim about one hundred simultaneous requests. Publish the
smallest measured envelope with its assumptions and remaining gaps.
