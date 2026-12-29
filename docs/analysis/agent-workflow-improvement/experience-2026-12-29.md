# From a question to a result the operator can defend

> Product proposal · 2026-12-29 · [Design index](README.md) · [Terms](../../glossary.md)

A developer is about to release a CLI. The manual says a queue holds 21
requests. The implementation appears to allow 12. The developer asks,
“Check every documented limit against this release. Tell me what I need to
change and show your sources.” They have one minute now and may come back
for the details. The product should get the decision, the evidence and the
remaining uncertainty onto one screen. The people who need the agents' working
details should be able to reach them without reading a hundred conversations.

The following journeys, labels, counts and controls are design examples.
[Home](../../reference/cli/home.md), [chat](../../reference/cli/chat-session.md)
and the [surface language](../../reference/cli/surface-language.md) describe
current behavior. Keep the same interaction in both chat hosts.

## Choose how much help to use

Start with the outcome and the constraints the person specified. For a choice
that materially changes cost, disclosure or scope, show the reason, the consequence
and the smallest viable alternative. A request for a plan remains a preview.
A clear in-scope execution instruction can supply the start when the selected
feature's admission rules permit it. Changing recipients still has its own review.
A quota choice, quoted example or answer to a worker question cannot start work.

| Person's words | What the root should infer | What the host should enforce |
|---|---|---|
| “Explain why this one call fails” | One coherent investigation with a shared evolving hypothesis | Keep the turn local to that session. Offer an independent check only if uncertainty remains |
| “How would a team review this?” | An explanation or preview | Zero child starts, no save, no launch. Disclose any paid planning request separately |
| “Check the 100 entries I selected” | Coverage of 100 entries. Use exact comparisons where possible and small groups for the rest | Verify enumeration. Preserve each target even if several share a reader. State the actual number of sessions |
| “Use a different fresh agent for each entry” | 100 distinct fresh sessions and 100 outcomes | No deduplication, context reuse or silent substitution with a smaller team. Offer a changed plan if infeasible |
| “Investigate the whole project and follow leads” | The set is unknown | Use [adaptive discovery](../../roadmap/phases/mvp-12/dynamic-workflows.md). Display scope limits and require a new admission for any later bounded list |
| “Have two people check this independently” | Two blind responses to the original evidence | If actual people are required, route to human review. Never describe two model calls as people or as statistically independent proof |
| “Use the same reviewer to inspect the fix” | A new assignment with continuity if eligible | Show freshness, retained context and new charge. When identity is lost offer a fresh replacement explicitly |
| “Do this on every release” | Reusable, reviewed procedure | Show a [portability review](workflows-2026-12-29.md). A request to save does not enable recurring execution |

**The promise is allowed to be narrower than a universal answer.** If the
workspace listing was truncated, say “100 selected entries” and show how they were
chosen. Do not say “the whole project”. If the user required the whole project,
incomplete enumeration blocks admission or needs an explicit change of scope.
Expose skipped paths, unreadable inputs, duplicates and aliases as separate counts.

## A release review from start to finish

### 1. Establish the question

In the example a permitted listing finds 100 documented limits. The root groups
by subsystem, observes that the comparison is independent within a fixed release
and proposes one final report with links. A host can compare literal values
only when units, profile and precedence are established. Ambiguous defaults,
overrides and runtime behavior go to specialists.

```text
Review documented limits                         Plan
100 selected entries · 10 sections · read only
Compare value, unit, version and effective setting
68 direct comparisons · 32 need interpretation
Up to 4 active reviewers · same approved connection
One report · include mismatches and missing evidence
Cost estimate unavailable · current chat limit applies

Review inputs    Review recipients    Change plan    Start review
```

This illustrates a future mixed plan. The first pilot covers direct, independent
read-only assignments. The split between deterministic and model work is allowed
only when the host can prove the deterministic predicate and the user permits
that split. A preview can display a range instead of inventing exact counts.
Selecting an action that will spend or disclose follows the existing protected
interaction for that action. A default selection cannot authorize it.

**Review inputs** shows the full ordered scope with paging, the predicate, required
versus optional work and a sample decision. **Review recipients** lists effective
model and effort by role, proposed data in each direction, account disambiguation
visible only to the operator, fallback constraints and which step may block.
Show the cost already incurred, priced range if supported, unpriced attempts,
token boundary and whether a hard money check can be enforced. Explain the
cost of asking for independent opinions. Avoid prompting the person per item.

### 2. Keep working while the group runs

```text
Limits review · 61 checked · 4 running · 34 queued · 1 needs you
2 differences found so far · /activity
```

The four categories partition the 100 positions. Differences are a subset.
A checked position can disagree with another checked position. Keep the first
useful finding visible with its source and a provisional label. New discoveries
may invalidate it. Do not stream conclusions from workers into the root voice.
Show one row and a change indicator. Do not add one transcript answer per wave.

- Continue to edit a draft, inspect evidence and interrupt work. Retain the
  existing turn lock and foreground lifecycle. If sending another paid turn
  cannot run concurrently, preserve the text and offer a named next action.
  No simultaneous prompt can take over a pending decision.
- Routine completions update counters locally. The next user decision gets
  priority over progress. If a block is temporary, name its owner and condition,
  for example “12 waiting for the same account · retry time unknown”.
- Explain the effective ceiling and its source. A worker may be waiting on a
  result with zero open requests. Show active requests separately from live
  sessions. Keep optional default tool omissions in details and put a missing
  required inspection in the attention queue.

### 3. Resolve one decision in context

```text
Question · Limits review · Entry 37                 Waiting 00:18
Which profile governs this release?
The manual describes a local queue and a hosted queue.

Local profile       Both profiles       Write an answer       Skip
```

This is an information request. Use the [question relay](../../reference/contracts/delegation-io.md#worker-questions-relay).
The reply goes to the exact waiting assignment and question revision. Recheck
at submit. A skipped question can leave a gap. Choosing both profiles can imply
a wider job. Show the proposed change in targets, permitted inputs, recipients,
cost and deadline before admitting it. A question never grants this change.

A system question uses the existing docked sheet. An operator opening Activity
uses the current host's inspection affordance. Preserve the draft, focus by stable
item and scroll anchor when the order changes. Show the next unanswered question
count. If the branch ends while the person is choosing, dismiss its controls
and say why. Do not apply the response to the next item.

### 4. Inspect exceptions before agents

```text
Activity · Limits review                       100 requested
Results 97 supported · 1 disputed · 1 stale · 1 unconfirmed
Attention    Sections    Agents    Usage
  37  Queue size          21 in guide · 12 in local profile
  48  Retry delay         File changed after inspection
  91  Provider response   Outcome unknown · do not resend

Inspect evidence     Review repair     Pause starts     Stop
```

These are mutually exclusive **result** categories in a later snapshot.
The execution view separately shows who ran. Opening entry 37 shows the two
scoped claims, exact input versions, permitted excerpts and whether either
side used a shared observation. It shows the smallest test that could settle
the question. An operator can investigate an item with no further model call.

| Action | Preview and effect | Guard |
|---|---|---|
| Inspect result | Open a permitted finding, supporting reads, omitted content and age | Does not consume delivery, grant reuse or trigger a call |
| Pause starts | Say how many jobs wait and which in-flight calls can still settle | Keep return capture and cost reconciliation running. Deadlines continue |
| Continue | Explain remaining capacity and changed constraints | Revalidate the current scope. Never restore expired authority |
| Stop a branch | Show affected descendants, blocked dependants and unsettled requests | Fence new sends immediately. Let unrelated work finish. Stop cannot recall a request |
| Check again | Propose a new revision for affected items and any derived conclusions | Reprice and confirm when required. Disable for an uncertain prior send |
| Use partial results | Present the exact missing set, consequence and eligible subset | Require explicit acceptance bound to this snapshot. No implicit acceptance by timeout |
| Stop remaining work | Preserve inspectable results and display unknown charges | No automatic paid closing turn. Offer the local summary |

“Pause starts” in this proposal stops new worker admissions. A stronger pause
of every unsent model request must say so and define what happens to open tool
loops. Never imply stopped billing while calls can settle. If consent is withdrawn,
use the existing stronger withdrawal semantics immediately.

### 5. Publish an answer with its limits

Assume a current inspection resolved 37, a replacement rechecked 48, and the
operator accepted the outstanding gap at 91. A host-owned coverage block stays
attached even if the model's prose is short.

```text
The local queue holds 12. The guide says 21.
Change the local example before release. Keep the hosted example.

99 of 100 comparisons supported · 1 unconfirmed · Partial
3 differences · 96 agreements · Entry 91 excluded
Evidence for the queue finding    Other differences    Missing work
Usage includes reviewers · 1 charge unconfirmed
```

The example assumes the guide and host refer to the same release and profile.
Without that evidence the finding remains disputed. A supported comparison
can be a mismatch. “Check completed” and “safe to release” are separate claims.
No publication to a repository or external service follows from this answer.

A person asking “What changed since the first pass?” sees the new evidence at
37 and 48, the retained decisions, the open 91 and incremental cost. They can
request a fresh challenge without sharing the prior answer. If the private
proof has expired, say so and offer a new review. Do not infer recovery from
the presence of an Activity summary.

## Two contrasting workloads to test the product

**A migration that must run in order.** Determine the prior format, derive
the conversion, inspect the next version and only then evaluate rollback.
Keep one evolving investigation. A late independent check of the rollback
example may help. The person sees the blocking predecessor and any proposed
review cost. A request to perform the migration itself follows existing action
approval. The read-only group never writes.

**A catalog comparison with a shared dependency.** Two specialists check
different pages. Both need to know which timezone the import uses. Resolve the
one shared fact, with its version and authority, then let each branch evaluate
its own rule. Show “Two comparisons are waiting for the timezone rule”.
A corrected source invalidates just those claims. The [collaboration study](collaboration-2026-12-29.md)
describes the optional, permission-bound exchange. Under the initial policy
either supply the original allowed source to each worker or keep the question
with the parent.

For a coding example, follow [the worker-limit investigation](coding-journey-2026-12-29.md)
from a read-only explanation to an explicitly requested change.

## From a single request to 200 coordinated assignments

“Review all import formats for this release. Check for mismatches and
have a fresh reviewer verify each exception. Keep the review read-only.”

This is a proposed experience. The root first establishes the inventory.
Suppose it finds 20 formats, each with eight comparisons and one preliminary
source check. The number of exceptions is unknown. The first 180 assignments
are predictable. The plan can reserve up to 20 additional checks under an
explicit limit. It cannot promise that every exception will fit. Count
discovery and any manager or closing requests separately.

```text
Release review                                  Preview
20 formats · 160 comparisons · 20 source checks
Fresh rechecks only for exceptions · up to 20 more
Up to 200 workers over the job · 4 at a time
Read-only files · no commands · no peer messages
Cost estimate unavailable · review budget before start

Review assignments     Context and tools     Change limits
```

The operator can inspect a representative assignment for each distinct
profile. Show the active source versions and approved recipients, the
relevant procedure, required tools, possible questions, output limits and
what happens when the review reaches its allowance. A common plan view
must expose exceptional grants and omissions individually. Only group
equivalent decisions when the authorization mechanism supports it.

A section selects rechecks only after all eight comparisons are usable.
Until then its unassigned allowance sits outside the activated count.
Reserve one recheck per section for its first mismatch in inventory order.
Independent sections can use their own reservation immediately on selection.
Once all sections have made that choice, allocate spare reservations to
remaining mismatches in section and entry order. Show any holds or overflow.
If no exception appears, unused checks never start. If 20 appear, exactly 200 assignments can run.
If 21 appear, all 21 findings stay visible. Explain which one still needs
a reviewer and the additional cost and scope. If the mandate requires 200
distinct agents regardless of findings, agree on 200 substantive roles
up front. No silent reuse or busywork.

In the [one-missing-file trial](team-trial-2026-12-29.md), 199 workers had
started before repair. Under a hard ceiling of 200 starts, one retry plus
one remaining check would need 201. The product should say so before
repeating anything.

```text
199 activated · 198 supported · 1 incomplete
1 conditional recheck awaiting a target · not started
Section 01 · Comparison 04 needs a fifth source
One replacement and one pending recheck would bring starts to 201
Current allowance 200 · 198 completed positions can be kept

Inspect gap     Review additional start     Keep partial result
```

Restoring the file itself cannot raise the allowance. The test coordinator
automatically requeues the failed task and has no cumulative 200-start
gate. The proposed product must check the allowance before repair. Preserve previous usage and verify the new evidence. The final
view shows the original work, changes, outstanding uncertainties and the
procedure that can safely be [used on a later release](workflows-2026-12-29.md).

## Interaction quality bar

Use [accessibility guidance](../../reference/cli/accessibility.md) at 80 × 24
and larger. Ensure a keyboard path to inspect, pause, stop and find the first
gap. No action depends solely on color, pointer, animation or a clipped label.
Test keyboard control in both renderers. For screen readers use the
inline renderer with `--no-alt-screen` in Home and standalone chat.
Announce meaningful changes in words on this path. Coalesce
repetitive count updates. Full identifiers, file text and model claims stay out of host
status fields. Preserve the host's speaker margin, filtered untrusted text,
focus rules and existing interrupt behavior. Inline mode prints transitions
and the final accounting with stable references to details.

Test a busy screen, resize while deciding, two simultaneous questions, a
withdrawn result under the cursor, a paused route, a failed final model and
a clean exit. Success means a person can identify the missing item, its cost
state and the safe next action without reading the worker transcript.
The [evaluation protocol](evaluation-2026-12-29.md) defines how to measure this.
