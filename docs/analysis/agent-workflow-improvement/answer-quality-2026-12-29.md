# Make the agent responsible for the requested outcome

> Product and engineering proposal · 2026-12-29 · [Index](README.md) · [Terms](../../glossary.md)

“Review these changes” can mean “find any reason to stop the release”, “check
every file against five rules” or “get two independent opinions”. A single
confirmed blocker can answer the first question. It cannot close the second.
One reader who finds everything still cannot supply the second opinion.
Start by choosing the test for success.

## Improve the individual agent first

**At the start of a turn**, identify the requested decision, constraints,
admissible evidence, stopping condition and any irreversible step. Keep this
a compact working view. Ask only when alternatives would materially change
the outcome or permission. For an ordinary question do not force the person
through a planning wizard. No preliminary model call is necessary when the
requested work is already clear.

**Before each additional round**, distinguish missing information from an
incomplete action or a presentation problem. If the needed fact is already
present and current, use it. If a tool failed, use the concrete reason.
If an operation is uncertain, stop that branch. Check whether a different
observation could change the decision before buying another call.

| Signal | Preferred next step | Stop condition |
|---|---|---|
| Simple exact question over trusted typed inputs | Local calculation or comparison, if permitted | Inputs and result displayed |
| Uncertain scope | Narrow discovery over authorized inputs | A verified inventory, a named limitation or a question |
| Several reads with no cross-dependency | Batch within the offered response limit where supported. Keep actual dispatch semantics | Required observations acquired or individual gaps classified |
| A search returns no matches | Verify scope, completeness, filters, encoding, truncation and source version | A supported negative result or explicit uncertainty |
| Same action and same state again | Inspect the previous outcome and change one justified variable | Stop if no new evidence can arise. Do not repeat an uncertain operation |
| Conflicting trusted observations | Normalize units and conditions, request one decisive boundary case | Explain the scope distinction, confirm the defect or expose the unresolved conflict |
| Weak final report after useful reads | Recover from available eligible facts, or request a narrowly scoped correction | Preserve good observations. Do not repeat the investigation to repair formatting |
| User requests execution | Require the actual operation outcome and any necessary postcondition | A plan, tool offer or generated file alone cannot establish execution |

A progress test can compare the outstanding obligations, acquired observations,
resolved decisions and failed attempts since the last check. New prose or the
same search with reordered arguments is weak progress. Preserve existing
correction, checkpoint and [turn limits](../../reference/contracts/agent-session-spec.md#within-turn-limits-and-the-checkpoint)
under [ADR-0131](../../decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md) and [ADR-0171](../../decisions/0171-agent-turn-limits-are-opt-in.md). A future repeated-work detector should initially
explain the suspected loop and offer a smaller next step. Measure false stops
before using it to end a turn.

## Decide whether to delegate

First honor explicit instructions about recipients, independence, scope,
budget and timing. Then check the following in order.

1. Can one permitted deterministic operation answer the question? If so,
   return the fact and its limitations.
2. Is each next input determined by the preceding result? Keep the dependent
   chain together. Parallelize only an independent portion such as a final
   check against an alternative specification.
3. Can a specialist state a useful result without reading its siblings'
   answers? If the answer is yes, estimate preparation, service, return and
   verification cost. If the answer is no, establish the common fact first.
4. Is the uncertainty large enough to justify an independent challenge?
   Specify in advance what observation would change the recommendation.
   Repeated opinions from the same evidence are correlated.
5. Can every required fact reach its final intended audience within a
   measured envelope? If not, narrow the plan with the operator or keep
   separate eligible views. A larger model cannot create permission.

A proposed team should beat an eligible single-agent alternative on at least
one stated outcome without crossing the others' agreed floors. Do not let
the scheduler spend on a predictor that requires the work to have run
already. Begin with transparent rules and record the reason for each choice
locally. [Evaluation](evaluation-2026-12-29.md) tests these rules against fixed alternatives.

### Assignment design

For the local-limit example, the root supplies the release, scope and question.
These sample briefs describe behavior. They grant no permissions.

| Role | Narrow task | A useful result | Evidence to exclude |
|---|---|---|---|
| Inventory reader | Identify the documented settings in the selected release | Verifiable enumeration, duplicates, missing pages and coverage limits | Unchecked guesses about the implementation |
| Documentation reader | Determine the exact stated constraint for one profile | Value, unit, relation, conditions, source and contrary wording | Implementation reader's answer during blind work |
| Runtime reader | Determine effective behavior under the same conditions | Observed precedence, exact boundary and any ambiguity about deployment | Unsupported assumption that a default always wins |
| Challenger | Find a case that distinguishes the competing rules | A counterexample or a scoped explanation of why it cannot be determined | Previous majority vote, hidden reviewer reasoning or unrelated context |
| Integrator | Explain the decision using permitted, checked claims | Actionable differences, exceptions, uncertainty and sources | New tool calls, silent scope changes and invented facts |

These jobs can be stages performed by the same investigator. Create distinct
agents only where the separation adds value. The [existing brief construction](../../../apps/cli/src/chat/adaptive-report.ts)
already asks for references, disagreements and omissions. Extend its checks
where a stronger claim is promised. More assertive prose alone cannot make
the comparison correct.

## Choose an eligible model and size the context

Filter through [ADR-0240](../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md), the [provider resolution rules](../../reference/shared-core/provider-and-model-resolution.md)
and the actual execution profile before ranking. Test the return route as
well as the worker. Honor pinned choices. Distinguish an inherited deployment,
a bounded attempt, a supported operation and an unavailable recipient.
A workflow occurrence and a chat specialist have different qualification.
No implicit account change, effort substitution or new destination for repair.

For each eligible combination track the task class, measured correctness,
unsupported answers, p95 time through verification, token use, known cost,
unknown usage and frequency of correction. Provide an explicit reason for
selection. Start with the current verified choice when measurements are
sparse. Escalate reasoning effort only for a specific unresolved decision,
within the existing review. A single expensive attempt can be cheaper than
repeated low-quality attempts.

**Illustrative break-even.** Assume a small reader costs two arbitrary units.
A rejected output requires a strong reader costing eight more. A check costs
one unit on either path. The two-stage route costs `3 + 8p` in expectation
when the repair probability is `p`. Direct strong review costs nine. The
two-stage route saves money only below 75% repair probability under these
assumptions. It can still be wrong more often if the checker misses defects,
or slower because the repair is sequential. Test those outcomes independently.
Unknown prices or costs make this comparison inconclusive.

Build each request from the smallest permitted evidence that can settle
the question. Reserve output room, required tool definitions, envelope bytes
and any documented effort allowance before optional context. Keep stable
eligible role instructions separate from volatile per-item data. Preserve
trust labels and invoke [prompt caching](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md)
only as measured by the provider seam. Never add unrelated private material
to improve a cache prefix. Recheck the actual projected request after a
model switch, compaction, fallback or replay. A summary inherits restrictions.
If a required fact was omitted, stop the dependent conclusion.

## Verify the result in layers

Use the following distinctions in tests and in the operator's detail view.
No new event schema is assumed.

| Question | Required evidence | Invalid substitute |
|---|---|---|
| Was the assignment accepted? | Host admission for this position and generation | A model's plan |
| Did the requested inspection occur? | Current successful host observation bound to input, operation, predicate and attempt | Available tools, successful launch or aggregate tool count |
| Did the worker return a usable report? | Correct identity, completion reason, intact required content and eligible source | Excerpt, status flag or a retained earlier answer |
| Did the required reader receive it? | Matching receiver, purpose and complete revision at the boundary promised | Local inspection, inbox pickup or opening Activity |
| Does the conclusion follow? | Deterministic comparator where possible, otherwise scoped evidence and independent assessment | Valid JSON, self-rated confidence, agreement count or textual similarity |
| Did the answer preserve it? | Source-backed claim or an explicit checked entry in the final deliverable, plus visible exceptions | An intermediate prompt containing the report |
| Was a requested effect completed? | Existing confirmed effect outcome and any required postcondition | A planned action or a positive model statement |

A host can usually establish the first four mechanically, depending on
the required boundary. It cannot prove a model's internal understanding.
Use words such as “present in the final request”, “checked locally” and
“reviewed by a person” only when those events happened. Avoid a generic
verified badge for arbitrary prose.

### Compute coverage without asking a model to count

Let **R** be the sealed required observation keys for the current scope.
A key includes position, subject, predicate and any required independent
occurrence. Keep one current version per key. Let **V** be the subset with
eligible, intact, current observations at the required consumer. Compute
**G = R ∖ V**. Reject foreign keys, contradictory duplicates and attempts
to use two revisions for one occurrence. Repeated identical receipts are
idempotent. Count source independence separately. An explicitly permitted
repeat of the same subject has a different occurrence.

Choose eligible sources before projecting them onto the keys. When a
position requires one fresh attempt, keep only observations from the
selected current attempt. Four reads from one attempt and the last from
its replacement cannot satisfy a five-read fresh review. Keep receipts
from both for accounting. Combine attempts only under an explicit reuse
rule and after rechecking versions, independence and permission.

- Full **inspection** coverage requires an established scope, an exact
  expected set and no gap. A verified empty selection has its own outcome.
  Unknown scope cannot become vacuous success. Optional work cannot fill
  an unrelated required position.
- Full **decision** coverage also requires a disposition for every requested
  comparison. A supported disagreement may completely answer “Are these
  consistent?” It cannot satisfy “Resolve every discrepancy”. Keep those
  acceptance conditions separate.
- Full **delivery** depends on the agreed reader. A local table can satisfy
  a local census without sending 100 reports to a model. If the person requires
  an external reviewer to receive each full report, a digest is insufficient.
  Check exact content at the final eligible request and report which boundary
  can be witnessed. If that cannot fit, offer a changed plan before spending.
- A **partial** result binds approval to the exact missing set, current
  evidence, recipients and consequences. Any change invalidates that approval.
  Never discard contrary evidence by calling it optional.

### Keep reduction loss visible

Retain a bounded current record per position. For a numeric comparison preserve
value, unit, operator, qualifiers, revision and source reference. Each section
combines disjoint positions in stable order, carries unresolved items, and
records which sources support which facts. Only combine compatible claims.
A repeated source does not acquire more weight by appearing in more sections.
A section with a missing child cannot claim full coverage.

A local reducer can produce the complete check table and a compact set of
exceptions. If an eligible model is useful, send the exceptions, the exact
scope, supporting facts and known limitations to a tool-free synthesis.
Charge any intermediary model summary. Recheck provenance through every
reduction. If an exception cannot fit, partition by real dependencies or
provide a local result. Never trim exceptions to force one polished answer.

A coherent release-wide claim requires an immutable inventory and matching
inputs. On a mutable workspace, label observations with their actual versions
and recheck membership as well as content. A file can change while the
next one is being checked. An atomic local decision cannot turn those reads
into a snapshot. Limit the claim or request a suitable source.

**Finalization rule.** Freeze the scope, report versions, witness versions,
permitted readers, reviewed gaps and decision criteria. Give one producer the
right to prepare this answer. Validate the actual outgoing projection before
sending. At completion recheck the frozen inputs. A changed source or
withdrawal blocks publication of the dependent claim. Account for the
attempt even if its draft must be discarded. Make the host's coverage block
authoritative. Reject a generated count or polarity contradicted by a known
fact. When a safe local result exists show that result and identify the
failed narrative. Do not silently start another paid turn.

### Worked fault sequence

Suppose 100 independent workers owe five distinct inspections each. All
500 tool calls return success. One worker reads check four twice and skips
check five. There are **499 distinct required observations** and at most
**99 fully inspected positions**. If another worker used a stale copy of
one file, 498 observations and 98 complete positions remain. These counts
assume different positions and one affected observation in each.

Repair only the missing or stale facts where the contract permits it.
If the user requires five inspections in a single fresh assignment, rerun
that complete assignment after confirming eligibility. A replacement does
not erase earlier expense. Once both are current the inspection count may
be 500. If 99 reports assert a limit of 21 and one reports 12, compare
subject, unit, profile and precedence. Under the same conditions retain
the conflict. Under different profiles explain both values. Never average
them. Test a claimed “less than ten” at 9, 10 and 11. The boundary at 10
distinguishes it from “at most ten”.

The [executable trial](reduction-trial-2026-12-29.md) moves the sole decisive
mismatch across all 100 positions and checks each possible omission.
This design makes missing evidence detectable. It leaves interpretation
quality measurable, open to challenge and distinct from execution success.
