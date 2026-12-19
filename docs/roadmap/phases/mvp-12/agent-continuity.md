# MVP-12 unit 3J — Return to a specialist or start fresh

> [Development results](results.md#live-choices-adaptive-work-and-continuity) · Plan · 2026-12-17 · MVP-A42 · [ADR-0242](../../../decisions/0242-continue-eligible-agents-across-chat-turns.md) · [Observed behaviour](../../../analysis/dynamic-workflows-2026-12-17.md#what-survives-a-completed-task) · [Q26–Q29](verification.md#repeatable-integration-journeys)

**Promise.** After an agent finishes, the root can find it again several
turns later and ask it to take the work further. It can also choose a
fresh specialist. A finished assignment, a retained conversation and a
delivered report each have their own state. Never force a second agent
to rediscover the project solely because the first task completed.

## Reference journey

1. Ask a security specialist to review a queue. It reports a race between
   admission and cancellation. Inspect the report, close Activity and
   discuss an unrelated topic for several turns.
2. Change the queue implementation. Ask “Have the same reviewer check
   whether this fixes the race.” The root discovers the retained context,
   identifies the right reviewer, supplies the specific change, verifies
   current access and asks it to check the affected paths. It does not
   start a second discovery pass or transfer the intervening conversation.
3. Ask “Get an independent opinion.” Use a clean assignment without the
   earlier hypothesis, reports, derived summaries or verdict. Only after
   the independent answer arrives may the authorized parent compare them.
4. Repeat with a reviewer chosen after workflow discovery. Give it more
   work while the other branches run. Repeat after the final synthesis
   and two later chat turns. Preserve the old run, original evidence
   and costs. A new linked assignment can use the same retained reviewer.
5. Repeat after a restart. Show what is still recorded, why live context
   is unavailable and how to start fresh with permitted new input. No
   historical record or saved role can restart a model by itself.

## Choose deliberately

Use explicit user direction first. If discretion is delegated, consider
task continuity, overlapping files and open questions, actual retained
evidence, role, independence, recipient compatibility, remaining context,
expected rereads and price coverage. Prefer a compatible existing agent
when the task extends its work. Do not ask for another decision solely
because a normal follow-up arrives later. Explain the choice in a short
user-visible reason. Preserve a strict instruction to reuse or isolate.
When the requested action is impossible, show why and offer alternatives.

| Choice | What reaches the selected agent | Typical reason |
|---|---|---|
| Read a result | No model request | The user wants to see an existing finding. |
| Continue | Eligible conversation of the exact retained agent plus the bounded new assignment | Follow a lead, verify a fix, refine a report or inspect another part of the same issue. |
| Start with a handoff | A fresh context and an identified, minimal permitted summary or selected evidence | A different model or role is better suited, or history no longer fits. |
| Start independently | A new context with the original authorized task and clean evidence | Blind review, changed trust boundary or unrelated job. |

A new worker on the same model can be independent. A different model
receiving a previous verdict cannot be called blind. Build the independent
brief from the original instruction and independently verified scope,
using a host-owned clean input projection. Exclude prior reports from
planning instructions, task wording, file annotations, tools, inherited
messages, summaries, caches and provider conversation references. If a
clean brief cannot be established, request one from the user. Guarantee
input separation only, never statistical independence of two models.

Carry that separation through every follow-up, clarification, tool
result, dependency selection and synthesis input. A root that has read
the first verdict cannot silently write a clarifying answer for a blind
reviewer from that context. Obtain clean user guidance or use evidence
isolated from the outset. If the boundary is lost, stop labelling the
review independent, explain the contamination and offer a fresh check.
Never use the contaminated report as the required second opinion.

## Identity, ownership and context

| Record | Stable across | Changes with |
|---|---|---|
| Agent identity | Follow-ups in the same owning chat, project and immediate parent | New agent, replacement, disposal or lost ownership |
| Conversation version | A completed safe message boundary | A new accepted conversation turn, material compaction or context change |
| Assignment | One job, its user scope and permitted dependencies | New instructions that extend the work |
| Attempt and usage receipt | One admitted physical send | Each model call, tool continuation, compaction or retry |
| Report version | The exact delivered or reviewed result | A later usable deliverable receives a new version |
| Workflow identity and revision | Accepted historical plans and outcomes | A plan edit adds a revision. A terminal run stays terminal. |

Keep the chat worker's existing identity. For an adaptive node create a
host-owned conversation at its first admitted assignment. Associate it
with the run, role and original task, separately from a vertex ID or an
agent definition. Reuse the pure turn and message assembly code under a
workflow-scoped owner. The next task can target that conversation
without invoking arbitrary child tools. A reference to the same saved
agent does not opt a fixed YAML workflow into shared memory.

The host records the original authority ceiling, deployment binding,
evidence restrictions and provenance for comparison. These facts cannot
authorize another call. Every assignment rechecks [3H](worker-choice.md)
for its own operation. Keep the workflow agent on the workflow path,
including [ADR-0239](../../../decisions/0239-allow-bounded-catalog-attempts-in-workflows.md).
An ordinary worker keeps its own qualification rules. A root may follow
up with its own participant. To reach a grandchild, ask the immediate
parent under [delegation rules](delegation.md). Operator inspection
never confers transitive control.

Treat retention, disclosure to the root and dispatch as three separate
decisions. A reviewed [return to a busy parent](worker-choice.md#return-a-settled-result)
can outlast dispatch for one exact report. When that scope expires,
keep only state permitted by retention policy. Offer safe operator-only
lookup. Suppress restricted metadata and activity counts from the root
until the user permits disclosure again. Request new grouped consent for prior context and a
new task when required. A still-valid chat grant can cover the approved
flow. Refusal leaves prior evidence untouched and cannot authorize
substitution. Revocation of retention itself disposes the affected state.

### Find an agent without consuming its report

- Give the permitted parent a paged summary of **its own** eligible
  contexts before any decision to launch. Include stable local identity,
  role, short safe task description, last accepted job and revision,
  open question, project scope, context availability, current eligibility
  and a coarse reason. Scope opaque references to this owner and purpose.
  Keep hidden descendants, account details, raw prompts, private paths
  and provider payloads out. Never place the full roster in every prompt.
- Reuse the existing `delegation_control` send path for direct workers.
  Introduce non-consuming lookup separate from the current result-reading
  semantics of `delegation_status`. Preserve old callers. Discovery
  cannot suppress automatic delivery, change focus, queue work or cause
  a model request. A read can acknowledge only the exact, intact
  report it returns. Supersession and cancellation remain separate.
  A prior read never consumes a later result.
- Use current host state after compaction or when the root loses an ID.
  Match by identity and evidence. Disambiguate same-named workers using
  purpose, last job and origin. Never guess an account or select by
  array position. Show a short choice when user intent remains ambiguous.
- Teach this path through the root instructions, live tool descriptions
  and workflow-authoring examples. Explain completed-worker reuse,
  distinction from retry, independent review and explicit unavailable
  reasons. A project instruction, tool body, child request or retained
  report cannot issue the user mandate for unrelated work.

### Match a command to what was observed

The [existing controls](../../../../packages/shared/src/delegation.ts)
already require `questionRevision` on an answer. Preserve that check
and the relay card owner. Other commands can carry an ID and action
without an assignment or report version. Bind legacy calls at the
host to the originating offer, turn, operation, owner, worker and
observed revision. For a waiting read pin the targeted assignment and accept
only its settlement. Never retarget a delayed call to the latest question
or job. Reject ambiguous or stale controls without consuming anything
and return a bounded refresh path. Legacy syntax remains valid when
the host can prove the match.

Apply the [tool output bounds](../../../../packages/core/src/tools/registry.ts)
before acknowledging delivery. Limit decoded report lines separately
from the bytes and physical lines of the encoded response.
A response carrying a preview or missing an entry never consumes that
report. Commit consumption only for exact result versions included
intact in the bounded tool response under the turn lock. Do not infer
provider delivery from tool return. An uncertain send retains the
uncertain disposition without a new automatic attempt.

When report 1 is unread and assignment 2 starts, pause its pending
automatic frame. A valid replacement for the same deliverable explicitly
supersedes that frame. Retain the earlier version as inspected history
within its bounds. A distinct deliverable keeps its own pending frame
in assignment order. If assignment 2 fails, expires or is stopped,
show which earlier version remains available. Never silently consume,
automatically resend or attribute an earlier answer to the failed job.
Offer deliberate collection if automatic delivery is no longer eligible.
Apply the same rule to nested frames. A late callback cannot clear the
current queue entry. Supersession and explicit collection are separate
dispositions.

## Continue at a safe boundary

```mermaid
flowchart TD
    A[New instruction] --> B{Existing context eligible}
    B -->|No| C[Explain or propose fresh work]
    B -->|Yes| D{Busy or waiting}
    D -->|Busy| E[Queue bounded guidance]
    D -->|Question| F[Resolve the addressed question]
    D -->|Idle| G[Admit assignment]
    E --> G
    F --> T[Continue the waiting task only]
    G --> H{Authority, version and budget current}
    H -->|No| I[Reject without sending]
    H -->|Yes| J[Run one conversation turn]
    J --> K[Settle attempt and version the result]
    K --> L[Release capacity and retain eligible context]
```

1. Admit only a parent instruction within the active authorized task or a
   genuinely new user turn. A later adaptive assignment has the same
   [planner restrictions](dynamic-workflows.md#keep-planning-inside-the-authorized-run)
   as an initial one. No synthetic user-role delivery may create new
   work. Preserve the exact origin when guidance waits.
2. Validate the expected conversation and result versions and the
   assignment's operation identity. Identical retries of a submission
   return its disposition. Reject changed payloads with the same ID.
   Serialize concurrent continuations on one context. A stale answer,
   duplicate keypress, late result or stop cannot consume a different
   version. Never fork a live session implicitly.
3. If running, keep the existing bounded safe-boundary queue. Revalidate
   and order pending guidance after the preceding turn settles. If it
   depended on an obsolete result, require a new decision. A waiting
   question accepts only the correctly addressed answer. The answer
   unblocks the existing task. It cannot authorize a new job. Wait for
   descendant settlement before reopening a completed lead.
4. Before changing any visible result, acquire a live slot, check all
   applicable budgets, verify current scope and reserve the attempt.
   A pending admission or refusal must leave the previous report intact.
   Keep one active execution per agent. Show a full tree as waiting or
   refused according to the actual host. Never silently create a fresh
   agent to get around a refusal.
5. At dispatch, revalidate deployment, credential binding, project, role,
   allowed recipients, parent identity, original ceiling, current grant,
   mode, tool needs and effective model capabilities. Recheck on every
   later send and result relay. A lower permission can remove access
   but never introduce a new tool. A new effort may be selected only on
   the same compatible deployment after admission. A model, account or
   role change requires a new identity and, if authorized, a handoff.
6. On completion accept a new result revision only after validating its
   deliverable. Track previous, pending and latest accepted revisions
   separately. On failure retain earlier work with its original date,
   scope and freshness status. Do not report it as the new answer. Mark
   partial and unknown attempts separately. Never advance a context
   beyond a failed, cancelled or uncertain turn as though it succeeded.

### Inside and after a workflow

**Active run.** Use a [3I revision](dynamic-workflows.md#admit-the-next-revision)
to ask the same agent a new question or extend a completed job. Preserve
the previous vertex and report. Add an explicit dependency on the new
version wherever required. Invalidate affected downstream evidence and
recheck the join. An in-flight synthesizer cannot publish a verdict for
a superseded set. Unrelated branches continue. The run's deadline,
concurrency and financial exposure span all assignments.

**Terminal run, same open chat.** Close the run handle, timers, dispatch
authority and live scheduling resources. Retain only eligible conversation
state in the chat owner. A new operator mandate can start a distinct
linked read-only job for the same participant with a fresh execution
identity, fresh recipient checks and explicit current limits. Resolve the
new workflow occurrence separately. Keep the prior workflow ceiling as
an upper bound on authority. Never renew an exhausted task by relabelling
a retry. A later change does not rewrite old synthesis or mark the old run
active. Offer an updated synthesis as a separate action if needed.

**Fixed inline or saved workflow.** No conversation was retained for
its nodes. On a later request to return to one, say so. Offer a fresh
job with permitted input. Never silently replay a workflow or attach
a journal-only result. Give the same clear reason when a host rebuild
on model switch has disposed an earlier child.

**Interrupted or uncertain work.** Hold the affected operation for
reconciliation. Preserve any earlier completed version, with gaps. Do
not automatically reconstruct a partial conversation, retry through a
fresh agent or treat a previously settled result as approval. A known
safe replacement requires [3I repair checks](dynamic-workflows.md#failure-policy-and-selective-repair).
Confirmed, usable unpriced work follows the normal uncapped rules.

## Context quality and retention

- Apply [ADR-0095](../../../decisions/0095-what-an-agent-session-remembers-across-turns.md)
  to the direct child session. For adaptive work, apply the same projection
  rules to the new chat-owned conversation between one-turn assignments.
  Fixed workflow nodes still ignore authored session memory. Omitted
  memory uses the permitted working transcript. Respect no-history,
  window and summary policies. A one-turn window can lose the first
  role, which was supplied as data. Never promote it to system authority
  or bypass a memory choice by injecting omitted text. Reacquire a
  permitted role brief when necessary. If no history is eligible, show
  **Same agent · no earlier conversation** and do not promise continuity.
  Ask for necessary input before proceeding when the user requires it.
- Check the remaining engaged turns, token and financial limits before
  offering a continuation and again at dispatch. Distinguish the current
  one-off eight-turn ceiling from the eight queued messages. Neither
  an expired slot nor new instructions reset these bounds. Keep the
  underlying role and limit provenance visible. An exhausted child
  cannot displace its previous report on refusal.
- Keep only model-visible, eligible conversation history under the
  existing memory policy. Identify exact, summarized, trimmed, stale,
  unavailable and uncertain context. Do not retain raw tool bodies,
  reasoning traces, provider signatures, credentials, ephemeral routing
  handles or private instructions as new memory. A worker cannot inherit
  the entire parent chat. A workflow node receives only explicit inputs.
- Before a follow-up identify what changed since the earlier job.
  Revalidate prior dependencies, including untracked files, globs,
  directory membership, user corrections and newly withdrawn sources.
  Mark stale conclusions as historical. Re-read only the relevant
  authorized inputs. If scope cannot be separated safely, start clean
  or seek a reviewed handoff. Do not strip protections by summarizing.
- Apply recipient restrictions to the full old and new context, summaries,
  tool continuations, questions, compaction and outputs. Do not send old
  history to another receiver on fallback. A transferred summary needs a
  verified permitted source and destination. Protect [automatic frames](recovery.md#preserve-the-origin-of-automatic-worker-messages)
  even after they enter parent history. For evidence crossing into a
  new user message use [4D](recovery.md#workflow-handoff). An explicit
  independent check never carries that handoff.
- Release the active slot and stop the execution clock at settlement.
  Keep a separate bounded idle set by count and bytes, shared across
  chat workers and adaptive agents. Include retained child trees and
  dependencies. Measure actual retained state beyond the visible result.
  Apply the [retention limits](implementation-log.md#limits-selected-for-the-implementation)
  from the unit 0 measurements.
  Exercise below, at and above both limits. Preserve ordinary later-turn
  use across dock expiry and unrelated turns. Never use the dock's age,
  a result view or a live-worker slot as the retention limit.
- Remove least recently used eligible idle contexts first. Pin active,
  waiting, draining, committed pending delivery and under-review state.
  If nothing is safely reclaimable, report the capacity condition.
  Bound pending and pinned data too. Never evict live execution or
  lose a promised delivery to admit a new agent. Dispose resources
  exactly once. Keep separately retained reports until their own limits.
  No model call, background summarization or remote keepalive for idle work.
- Offer **Forget context** with an exact scope and consequence preview.
  This drops the selected idle conversation and fences stale controls.
  Report retained chat history and charges honestly. Handle revocation,
  project or parent changes, reset, archive, deletion, close, crash and
  resume. No durable child transcript, automatic reactivation or new
  persistence of live state. A resumed summary is display-only. A fresh
  authorized task can use independently supplied input. Durable child
  recovery remains separate under Phase 2.6.N.

## Activity and accounting

```text
Security review                  Same agent available
Task 1   Reviewed cancellation   Report 1 delivered
Task 2   Check the patch         Waiting for admission
Context  Earlier answer retained · Changed files need a fresh read
Model    Savant 1.4              High
Time     2m active               14m since launch

Continue with this agent    Start independently    Inspect report
```

Actions here prepare a targeted instruction for the root. Bind the
choice, precise target or clean-start constraint, expected versions
and scope to host-owned submission data separate from editable text.
Invalidate a stale target on eligibility or ownership change. Preserve
the draft and require fresh selection. Enforce this choice on offers
and dispatch, including direct and legacy tools, fallback and mixed
batches. A contradictory model call cannot spend on another worker
or continue instead of a requested fresh start. Require explicit
submission from the user. Preserve normal parent control during an active
run. Show when an action will send data and possible charges. Distinguish
**New agent with handoff**, **Earlier context unavailable** and **Prior
report only**. Protect drafts, selection and ownership on Back, resize,
settlement and expired state. Show why a choice is unavailable and the
next safe action. No dependency on a coloured marker.

Count an agent once, with separate tasks, attempts, result versions and
delivery status. A reopened direct worker re-enters the live count once.
A workflow participant stays within workflow counts. Report active,
waiting and elapsed time separately. Preserve per-worker usage, root
totals, route reservations and incomplete accounting across follow-ups.
A continuation can cost more than a targeted new task. Count compaction
and input replay where metered. Do not promise a cache hit or zero cost.

## Implementation and exit

Integrate this work into the existing increments. Use [full review](../mvp-12.md#delivery-order)
and the generated-execution and delegation security sittings.

| Delivery point | Owner and work | Proof |
|---|---|---|
| 0 and 3I.1 | CLI delegation, core and verification capture existing behaviour and separate report versions from execution status. | Convert the context probes and timing controls into maintained tests. Include failed continuation, lost delivery and clean controls. |
| 3H and 3I.2 | Shared, authoring, LLM and CLI define bounded lookup and targeting alongside deployment admission. | Match the right recipient, explain alternatives and keep discovery non-consuming. |
| 3I.3 | Core and CLI host serialize follow-ups, transfer eligible idle ownership at terminal settlement and enforce revision, budget and authority checks. | Q26–28 prove both lifecycles and races. |
| 3I.4 and 11 | CLI Activity, recovery and verification exercise removal, restoration, export and integrated user journeys. | Q29 proves bounded memory, disclosure, rollback and read-only history. |

At implementation update [delegation I/O](../../../reference/contracts/delegation-io.md),
[session semantics](../../../reference/contracts/agent-session-spec.md),
[run plan](../../../reference/shared-core/run-plan.md), chat help, activity,
budget and export references and [both manuals](manuals.md). Keep core
platform-free. Do not expose vendor state or change static YAML semantics.
On rollback withdraw new targeting, drain admitted work, expire new
references and preserve prior direct follow-up behaviour, reviewed results
and accounting. Never reinterpret a new handle as a legacy launch.
