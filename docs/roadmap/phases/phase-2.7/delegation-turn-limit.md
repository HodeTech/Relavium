# Twenty workers and a response limit

> Incident reviewed 2026-12-31 · Development update 2027-01-01 · [Phase action plan](remaining-action-plan.md) · [Workspace](README.md)

## Development update

The [decision](../../../decisions/0300-bound-a-direct-reader-and-explain-a-rejected-reply.md)
keeps the response limit at 16. The earlier history still establishes
zero registered workers. Its refused call count remains unknown.
A [controlled replay](implementation-log.md#step-1-verification) deliberately
requested 20 calls in one response after a directory lookup. It showed
both counts on reopen, retained that lookup and started zero workers.

A separate [direct assignment check](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
used scripted model replies and real child sessions on isolated files.
Two replies with ten launches each produced twenty distinct children
and twenty returns per host configuration. The
[one-read requirement](../../../reference/contracts/delegation-io.md#one-read-per-assignment)
is opt-in per direct assignment. It cannot make a planner request
twenty workers or verify the facts in their answers. There is no new
batch tool. Keep the [live and installed checks](#d4--prove-the-original-user-outcome)
open. The incident and proposed experiments below preserve the original
evidence and success criteria.

## Ten starts and ten refusals

The second supplied chat on 2027-01-01 matches a different local
session by the failed worker ID. Read only this session's typed message
parts, child and usage rows, and activity counts. Preserve the original
session without retrying it. The results below are independent of the
earlier zero-start case and the two historical usage holds.

| Turn origin | Host record | What it establishes |
|---|---|---|
| Human instruction | Ten `delegate_task` tool receipts with outcome `ok`, then a normal stop | Ten distinct registered children. There was no response-width interruption |
| Automatic return of two frames | Ten `delegate_task` receipts marked denied, then a stop | The parent had already ended the user's turn. No second group started |
| Automatic return of six frames | One successful `delegation_status` | A status read can consume a result instead of a later automatic frame |
| Automatic return of one frame | One successful parent `list_directory` | The supplied display says the list stopped at 200 entries. This call is outside the child count |

**Accounting.** All ten assignments have one successful tool execution,
two metered model requests and no outstanding usage. Nine children
completed. One failed. There are nine automatic delivery receipts and
one tool return. A notification can describe a failure. There were
28 metered Flash requests including the 20 child requests, costing
3,780,074 local microcents in all. No pending, unknown or unpriced
calls appeared in the inspected record. Effort `max` is host evidence.

**Two mistakes in the narrative.** The denial did not impose a
ten-worker ceiling. A status observation and a subsequent delivery
of the same failed assignment did not create another worker. There
was one assignment for that ID and no matching second start for the
other ID claimed in the final text. Count nine usable returns out of
twenty requested. The parent lookup cannot fill a missing position.

The failed assignment had one successful directory call. The parent
later saw `truncated: true` and `incomplete: true` on the same large
directory. Incomplete data is a likely explanation. The child tool body
was not retained. A generic failure does not establish the exact
rejected condition. The [decision](../../../decisions/0303-finish-direct-launches-before-automatic-delivery.md)
keeps the refusal and clarifies what to do before ending the turn.
Never substitute a wider grant, retry a failed worker automatically
or count a message as an additional attempt.

### Regression coverage

The scripted [CLI tests](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
exercise both Home and standalone chat. One control stops at ten
accepted IDs, including a cut-short directory. It attempts ten more
starts and a parent lookup on automatic delivery. The host rejects
both, allows status and restores normal reads on a new user turn.
The other control sends two launch rounds in the original turn and
gets twenty distinct returns. A third run collects the twenty reports
in one bounded status request. A serial control sends one launch
per reply in the same user turn and collects all twenty reports.
The nested checks run with and without the status grant. A substitute
read fails in both cases. If the lead calls an ungranted status tool,
its assignment fails and the root receives no invented success. These checks cover
execution with a scripted planner. Whether Flash follows the new guidance in a fresh
live chat remains unmeasured. The [local package control](qualification-results.md#installed-controls-for-the-second-chat)
also returned all twenty markers on both installed drivers using a
scripted provider.

## Incident and impact

One Turkish chat requested twenty subagents, one tool call by each
and a returned result from each. There was no requirement for twenty
simultaneous starts, different tools, a source for each worker, or eleven
directory reads. The assistant chose repository discovery, streamed a
description of its intended launches and stopped with `turn_limit`.
The operator saw successful tool rows and no usable group report.

**Outcome in the matching history is 0 of 20 registered children.**
The current engine rejects an entire response above 16 calls before the
first dispatch in that response. The operator can see a plan before the
engine decides whether to accept it. The product needs to plan within
the limit, explain that refusal, and verify the requested unit of work.

### What the evidence establishes

| Source | Observation | Boundary |
|---|---|---|
| Supplied display | Reviewer and workspace notices, a successful `list_agents` and eleven successful `list_directory` rows, intent text, a stop and the specific advice “Ask for fewer tool calls in each reply.” | Notices cannot establish a reviewer decision, a worker start or its cost. An intent statement has no launch authority |
| Exact request match in local history | One matching active conversation, one user turn. Read-only inspection of message kinds, names and outcomes found 12 root call/result pairs followed by a system interruption. No completed `delegate_task`, `invoke_agent` or `delegation_status` | Discovery lists resources. No room to count these as child work. The record does not establish whether the directories repeated or what justified them |
| Child and usage records for that conversation | Zero registered children and zero child invocation records. Native `deepseek-flash`, root snapshot `max`, four metered model calls, zero unpriced. Pending, unknown and unverified usage indicators were clear | The snapshot is a requested setting. Four model requests do not reveal the distribution of tool calls among responses. No evidence that reasoning effort or funds caused this stop |
| Interruption on reopening | The history preserves `turn_limit`. The rejected batch and its count are unavailable in that record | The specific advice and code imply **at least 17** calls at this revision. Twenty launch requests in one reply would suffice. Their actual count, kinds and order remain unknown |

This is a separate diagnostic observation outside the [UAT 2 population](uat-2/execution-record.md).
Keep only the aggregates here. For an authorized local audit, open the
session store read-only with query-only mode. Bind the supplied request
as an exact user-text predicate, exclude deleted and archived sessions,
require a unique match, then limit all queries to that session and turn.
Order `session_messages` by position, compare tool/result pairs, count
`session_children` and `session_child_invocations`, and cross-check
`session_costs`, the root snapshot and usage flags. Do not export prompts,
IDs, arguments, directory names or the database. A missing or ambiguous
match leaves the launch count unknown. The incident binary fingerprint
was unavailable. Source references below describe `development` at
`bb520508aff7c48ce080d1c0d50493e25ea547ac`.

### Where the stop happens

1. [Tool definitions](../../../../packages/core/src/tools/builtins.ts)
   distinguish discovery, one asynchronous delegation per direct launch,
   and later status collection. The [launch receipt](../../../reference/contracts/delegation-io.md#the-launch-receipt)
   distinguishes registration and the work that still has to finish.
2. In [agent-turn.ts](../../../../packages/core/src/engine/agent-turn.ts),
   `dispatchToolUseTurn` collects the tool calls of one provider response.
   Model output may already have streamed. `dispatchToolCalls` checks
   `ADMISSION_CEILINGS.toolCallsPerResponse` from [limits.ts](../../../../packages/core/src/limits.ts)
   before the batch hook or the first dispatch. All tool types count.
   More than 16 sets `response_call_limit` and throws a non-retryable
   `turn_limit`. The model request can still cost money. Earlier responses
   keep their effects. At most 16 only passes this particular check.
3. [Chat recovery](../../../../apps/cli/src/render/tui/chat-recovery.ts)
   selects this advice in `turnAdvice` only for that diagnostic. Session
   turns, tool rounds, an unanswered checkpoint and media count have
   different branches under the same error family. [Session history](../../../../packages/core/src/engine/agent-session.ts)
   loses this distinction on the observed interruption. Raising
   [turn settings](../../../../packages/shared/src/chat-limits.ts) or
   changing the model would leave the response ceiling in force.
4. [ADR-0086](../../../decisions/0086-absolute-admission-ceilings-on-authored-values.md)
   protects the whole response against partial execution. Preserve that
   property for reads, writes and mixed replies. Never drop the suffix,
   execute the first 16, split a rejected response behind the operator's
   back or automatically resend it.

### Four different counts

| Count | How to reason about this request |
|---|---|
| Response width | At most 16 tool calls in each model reply, including discovery and status. Earlier successful responses use none of the next response's width |
| Active workers | [Delegation limits](../../../reference/contracts/delegation-io.md#limits) default to 20 live workers across the tree and depth 3. Check operator ceilings, project/workspace precedence, explicit zero, active siblings, depth, deadlines and spending at admission. The root is outside the requested 20 |
| Requests in flight | Count real model requests, including coordination and closing work, separately from workers. A small window can serve more distinct workers over time. Report peak overlap. Reject an impossible simultaneous requirement explicitly |
| Work performed | One allowed tool name limits capability. It can still be called zero or multiple times. A success here needs twenty distinct children, exactly one authorized tool dispatch and successful result per child, and twenty attributable returns actually available to the parent and represented in the final answer |

## Controlled reproduction

On 2026-12-31 a local in-memory driver exercised the built core
`runAgentTurn` with a scripted stream and counting tool registry. No
model account, real directories, actual child sessions or side effects
were involved. Each row is one user turn. A plus inside a reply adds a
different tool. An arrow starts another provider reply.

| Scripted launches | Prior discovery dispatches | Provider streams | Launch dispatches | Status dispatches | Terminal result |
|---|---:|---:|---:|---:|---|
| 15 | 0 | 2 | 15 | 0 | stop |
| 16 | 0 | 2 | 16 | 0 | stop |
| 17 | 0 | 1 | 0 | 0 | turn_limit |
| 20 after discovery | 12 | 4 | 0 | 0 | turn_limit |
| 16 + 1 status | 0 | 1 | 0 | 0 | turn_limit |
| 10 → 10 after discovery | 12 | 6 | 20 | 0 | stop |
| 16 → 4 | 0 | 3 | 20 | 0 | stop |
| 4 → 17 | 0 | 2 | 4 | 0 | turn_limit |

To repeat, use the scripted provider pattern in [agent-turn.test.ts](../../../../packages/core/src/engine/agent-turn.test.ts).
Start each row with fresh default limits, one user message, one provider
attempt and the four named tools granted. For the discovery prefix emit
one catalog request, five directory requests and six directory requests
in three replies. This partition is illustrative. In each launch reply
emit an intent text delta, unique call start/end pairs for `delegate_task`
and any listed status, then a `tool_use` stop with complete synthetic
usage. Return one successful matching tool result per dispatch. Queue
one final text and normal stop. Error cases must never consume that
final stream. Capture streamed intent separately from the dispatch
counter. Intent appeared in all eight rows. Promote the table to lasting
tests in the first correction. Successful registry counts prove only
that the response-width check permits those shapes.

The following focused checks also passed on the source revision. The
core filter selected one test out of 284. All 20 CLI recovery tests ran.

```sh
pnpm --filter @relavium/core exec vitest run src/engine/agent-turn.test.ts -t 'refuses a response with too many tool calls' --maxWorkers=1
pnpm --filter relavium exec vitest run src/render/tui/chat-recovery.test.ts --maxWorkers=1
```

## Corrective sequence

D1–D3 describe the implementation sequence now recorded in
[the decision register](decision-register.md). D4 remains an acceptance
exercise. The first two increments use the direct-call contract. A general guarantee for the
requested shape needs enforcement beyond prompt wording.

### D1 · Make the refusal inspectable

Core, shared contracts, storage and CLI. First pin the eight cases above
and a mixed-effects sentinel that must never dispatch. Carry the existing
typed cause and bounded requested/allowed counts from the check to the
live renderer. Preserve the interruption family. Decide additive storage,
event and compatibility changes before promising replay. Use the same
source for Home, standalone, inline, plain and machine views. Never print
a raw provider diagnostic. Old records without counts stay unknown.

Show the number refused **in this reply**, the earlier verified work
in the turn, child registrations, ongoing work and unsettled usage as
distinct facts. Example for a controlled 20-call refusal with full
evidence, “20 calls requested in one reply. Limit 16. No calls from
this reply ran. 12 earlier lookups completed. 0 of 20 workers started.”
A missing ledger must never generate a zero. Mark streamed prose as
intent until authoritative receipts arrive. Keep generated text out of
trusted status. Preserve separate recovery for cost, rounds, checkpoint,
attachment and session limits. Compare fresh display and restart.

### D2 · Plan before emitting tool calls

Core tool guidance, provider offer and both chat hosts. Use the effective
constant in host-owned instructions and tool descriptions. Teach the
planner to distinguish a requested headcount from a request for a faster
answer. Keep the original task through separate model replies. Prefer
the supplied scope and account for discovery. A simple capability check
should not require broad repository enumeration. When a source or
permission is necessary and missing, obtain it before launching.

- In the next reply reserve room for **all** other tools. Bound proposed
  direct launches by remaining distinct assignments, remaining response
  width and eligible live capacity. Apply depth, scope, time, money,
  rate, request and closing checks independently at their real boundaries.
  A snapshot cannot promise a slot. Reconcile every receipt before planning
  the next reply. Retain a gap if a launch is denied.
- For an empty eligible tree, two replies with ten direct launches each
  are one possible plan. Sixteen then four also fits if no other call
  shares the first reply. Use smaller groups when necessary. Collect by
  accepted IDs with [bounded status](../../../reference/contracts/delegation-io.md#status-and-control).
  A status wait can expire while work continues. Budget later collection
  and final synthesis. Neither shape guarantees the model will comply.
- Return a compact result per unique worker with the observed outcome,
  missing assignments and actual count. Say “partial” when evidence is
  missing, multiple reads occurred or only a summary survived. A model
  claim cannot substitute for dispatch evidence. Record extra parent
  calls, planning latency, cost and the number of corrective turns.
- If the model still exceeds the ceiling, use D1 and stop. No extra
  automatic model attempt. An explicit continuation must first reconcile
  the original child IDs, remaining authority and live state. Never
  substitute one worker doing twenty reads or nineteen plus the root.

### D3 · Decide and enforce one call per worker

Engineering decision by core, CLI, shared and storage owners with a
separate security review. First test the smallest design that meets the
request with normal direct launches and a host-enforced per-assignment
call allowance. For a guaranteed group shape evaluate reuse of the
[finite review plan](../../../reference/contracts/delegation-io.md#finite-review-plans),
pool, receipts and verification. [ADR-0278](../../../decisions/0278-admit-finite-read-only-review-plans.md)
gives no general model tool for this. Record an ADR before changing
authority, authoring, lifetime or the public tool surface. Keep new
behavior opt-in until qualified. Do not add unrestricted batch execution.

1. Admit a finite inventory with an immutable group, positions, selected
   source, allowed reader and recipient, count, demand for distinctness,
   deadline, scope, caps and final result format. Show the proposed
   method, total costs and any difference from requested simultaneity.
   Resolve missing consent or sources. Preview creates zero work.
2. Bind each position to a unique direct child before start. Limit the
   child to its approved read, with no nested delegation, prompts for
   new authority, writes or unrequested follow-up. A permit for a tool
   name cannot enforce a count. Check and debit a single-use allowance
   atomically at authorized dispatch. Reject an over-wide child request
   before partial work. Guard later replies, retries, duplicate events,
   concurrent claims and crashes. An ambiguous dispatch stays uncertain.
3. Distinguish proposed, admitted, registered, started, dispatched, result
   received, eligible, consumed and settled. Check the exact join from
   position to child, tool receipt, return and final use. Reject duplicate,
   missing, stale, forbidden or untraceable contributions. A failed call
   consumes a dispatch. Keep it failed. Do not replace a child silently.
4. Stop revokes fresh starts. Surface physical cleanup and late usage
   separately. After restart inspect retained eligible results without
   activating the group. Enforce expiry through the last consumer. If a
   hard guarantee remains unavailable, disclose the supported scope and
   keep exact-count automation off. Roll back the new offer independently
   of inspection, settlement and the original width guard.

### D4 · Prove the original user outcome

Use the original Turkish intent without scheduling hints, then a held-out
paraphrase in each supported language. Compare with explicit grouping
as a diagnostic arm only. Give access to an isolated, authorized fixture
with twenty harmless, independently checkable items. Also run an open
target variant like the reported request. Different targets are a test
aid, never an extra success condition for a user who did not ask for them.

| Experiment | Required outcome |
|---|---|
| D1 controls, 0, 1, 15, 16, 17, 20 and mixed replies | Exact boundary, no partial dispatch from a rejected response, truthful interruption, earlier four preserved in 4 → 17. Same result in live and eligible reopened views |
| One worker returns text only, requests two reads in one or two replies, gets denied, times out, truncates, or repeats an ID | No completion for that position. No second dispatch under D3. Exactly one successful read plus a verified return restores the positive case |
| Requested 20, fewer available slots, occupied tree, disabled nesting, effective ceiling absent or zero, 21st active claim, request widths 1/2/4 | Honor the effective bound. If allowed, progress in waves with distinct identities. No invented simultaneity. Explicitly impossible constraints stop before commitment |
| Approval declined, insufficient close budget, 90% launch fence, rate limit, stale source, lost notification, stop before or after dispatch, restart, delayed charge | No unauthorized start or double charge. Report verified prior work, unresolved usage and remaining gaps exactly. No inspection starts a worker |
| Complete path in packaged Home and standalone, both renderers | Per qualified run, 20 distinct child identities, 20 successful single dispatches, 20 usable returns mapped once in the parent answer, zero extras or unresolved charges. Record child versus parent tool and model totals, elapsed time, first progress, peak overlap, effort and export/inspection parity |
| Explicit small task, neutral task, ordinary multi-read child and ordinary workflow | Existing rights and behavior preserved outside the profile. No fixed team or one-call restriction silently applied elsewhere |

Start with scripted models and real isolated child sessions. Gate fresh
paid trials on the [action plan](remaining-action-plan.md#large-groups-and-recovery).
Start the matched live case on DeepSeek Flash with requested root effort
`max`. Change one dimension at a time. Compare default, off, low and high
when supported, then vary active capacity separately. On the fixture
with all authorized targets supplied, require zero parent directory scans
unless the task itself needs discovery. For open targets record the
reason and cost of each lookup, including repeated unchanged reads.
Run five fresh attempts per declared host, effort and task variant for
repeatability. Report compliance and whole-task quality separately, with
failures in both denominators where applicable. A single successful
example cannot qualify a default. This direct chat case and the
[Home receipt incident](qualification-results.md#home-receipt-reconciliation)
need separate passing evidence.

## Operator guidance

Check `/activity`, `/details` and `/cost` for accepted, live or uncertain
work before continuing. This history shows no children. In a fresh
authorized test, request small groups across separate replies, count
other tools too and collect the accepted results before closing. Stop
on any uncertainty. On this development version confirm `single_read`
on each direct assignment. Earlier versions and ordinary tool grants
cannot enforce exactly one read. Preserve earlier results and avoid
restarting the full task when a partial group already exists.
