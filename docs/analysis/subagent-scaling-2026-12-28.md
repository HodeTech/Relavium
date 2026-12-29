# Scaling chat delegation to 100 or more subagents

- **Date** 2026-12-28
- **Scope** Local CLI, Home and standalone chat, direct and nested [agent sessions](../glossary.md)
- **Baseline** `development` at `3650cc9b320acfd191898cdce76e833168d14a0b`
- **Status** Investigation and recommendations. The [delegation contract](../reference/contracts/delegation-io.md) remains in force.

## What to fix first

A person should be able to request 100 independent checks in one message,
see how many are waiting and why, and get an answer that accounts for all
100. The number of simultaneous model requests should follow actual
capacity. A machine with room for four requests can still finish 100 jobs.

Three findings determine the design.

1. **The parent can fail before starting a single worker.** A response with
   20 launch calls exceeds the engine's width of 16. Two responses of ten
   pass that check. The same user request can produce either shape.
2. **A successful status check can close the path to further delegation.**
   The parent now has protected information. The CLI reports a mode
   problem even in Auto. This also affects attempts to schedule the next
   group by asking the model to poll the previous group first.
3. **The main risk at scale is an incomplete answer that looks complete.**
   In six controlled 100-worker bursts with five local tool calls per
   worker, all 500 calls succeeded each time. Only 40 distinct reports
   reached a parent request each time. Sixty automatic deliveries were
   dropped. A different timing or payload can change these numbers.

**Recommendation** — let one authorized operation describe a group. Admit
small job records, create sessions as capacity opens, and reserve space
for each result before committing work. Make completion depend on the
requested coverage. Keep the existing protections for ordinary tool
responses, recipient permissions, budgets and uncertain operations.

[Incident evidence](#what-happened-in-the-three-chats) ·
[Experiments](#controlled-reproductions) ·
[Capacity](#where-work-stops-today) ·
[Design](#proposed-execution-model) ·
[User experience](#what-the-person-should-see) ·
[Qualification](#implementation-and-acceptance)

## What happened in the three chats

The evidence comprises the inline exchange and two supplied transcripts.
A read-only check matched the exact submitted prompts in this project's
active local history. It used structural receipts, [Activity summaries](../../apps/cli/src/chat/session-activity.ts#L538-L567),
timing, grants, delivery flags and counts. No raw transcripts, private
paths, per-user identifiers or provider responses are reproduced here.
The original binary revision and raw provider batches are unavailable.
The following separates historical observations from reproduction on
the baseline.

| Request | Recorded outcome | Interpretation |
|---|---|---|
| 20 workers × 1 call, first inline attempt | Three successful parent directory calls, then `turn_limit`. No worker record or launch receipt. | Earlier rounds ran. The oversized response stopped before dispatch. |
| Same request, next attempt | `turn_limit` again, no preceding tool receipt for this attempt. | Repeating the prompt leaves batch size to the model. |
| 20 × 1 in another chat | 20 successful launch receipts, one status read, 20 completed workers, one successful tool call each. All 20 reports were returned by tool. | The model described two groups of ten. Start times form two clusters. The exact provider grouping is inferred. |
| 20 × 5 in that chat | `turn_limit`, no new worker. | The five requested reads per worker never got a chance to run. |
| 15 × 5 next | Four successful parent directory calls, then 15 denied `delegate_task` receipts. No new worker. | A different failure. The parent previously read worker evidence. Switching mode is misleading advice. |
| 2 leads × 2 leaves × 2 calls per leaf | Six completed workers. Each of the four leaves recorded two calls, two successes and zero errors. Both leads produced an automatic delivery after the first root answer. | The nested work ran. The parent generated two closing answers and did one further directory check. |

### Why 20 sometimes worked

The [response limit](../../packages/core/src/limits.ts#L86-L87) counts
**all tool calls in one model response**. The [dispatch loop](../../packages/core/src/engine/agent-turn.ts#L2031-L2085)
checks the entire response before the first tool, then dispatches in order.
A launch can return while its child keeps running. The [recovery renderer](../../apps/cli/src/render/tui/chat-recovery.ts#L157-L188)
uses the reported wording about fewer calls only for that width error.
The retained marker omits the rejected calls, so the actual count is
known to exceed 16, without evidence that it was exactly 20.
No evidence here points to a provider concurrency failure.

[ADR-0086](../decisions/0086-absolute-admission-ceilings-on-authored-values.md)
protects against partially executing an oversized response and repeating
effects. [ADR-0171](../decisions/0171-agent-turn-limits-are-opt-in.md)
concerns session turns and tool rounds. Changing either preference or
increasing **Live workers** cannot change the width check.

For the successful 20, the first ten starts spanned 0–423 ms and the next
ten 3,687–4,061 ms relative to the first. Worker lifetimes ranged from
2,261 to 4,222 ms and the last ended at 7,972 ms. Peak overlap was **13**
using half-open intervals from recorded start to end. This counts worker
lifetimes, including setup and waits. It gives no count of open HTTP
requests. The 20.9 s turn in the transcript includes work outside those
intervals. The single status result occupied **45,228 bytes** against a
default 51,200-byte tool result budget.

The recorded child cost subtotal was 1,269,785 microcents (about $0.0127).
[Root accounting](../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md)
already includes child attempts. Adding the subtotal to the chat total
would double count. Recorded worker input varied between 4,343–4,408 and
479–542 tokens in the two groups. These counters alone cannot attribute
the difference to caching.

### Why Auto refused 15

The failure is reproducible with an unchanged Auto policy. The surviving
15 denial receipts each record 157 result bytes, consistent with the
JSON-encoded [generic mode refusal](../../packages/core/src/engine/denial-text.ts#L73-L78).
The precise historical policy branch is absent from a content-free
receipt. The prior status read, matching output and controlled replay
make the following explanation high confidence.

1. [Launch receipts](../../apps/cli/src/chat/session-host.ts#L1292-L1302)
   protect handles while allowing independent starts. A status read with
   a real worker adds a [worker contribution](../../apps/cli/src/delegation/port.ts#L242-L250),
   even if the worker is still running.
2. [Live evidence](../../apps/cli/src/chat/live-evidence.ts#L110-L117)
   requires a current audience for another delegation. The [host policy](../../apps/cli/src/delegation/host.ts#L820-L855)
   withholds onward delegation for ordinary worker contributions. Free
   text generated after reading a report can carry parts of that report
   to a new recipient. A new user turn alone does not clear that history.
3. [EvidenceTools](../../apps/cli/src/chat/evidence-tools.ts#L29-L39)
   maps this restriction to `mode`. The parent receives generic advice to
   switch modes. A full tree instead returns a [capacity refusal](../../apps/cli/src/delegation/host.ts#L1797-L1819).
   The unsuccessful 20-call attempt encountered the width check first.

Keep the recipient check. Give it a distinct, bounded explanation and an
operator-controlled **independent assignment** with a clean input. A
status poll must never grant permission to send another worker's data.
The existing [independent review path](../../apps/cli/src/delegation/report-selection.ts)
and [work mandate](../../apps/cli/src/chat/work-mandate.ts) already
distinguish user input from a model-authored follow-up.

### Why success looked like failure

**Attention.** The only recorded omission common to the 20 workers and
the two direct leads was `git_status` with reason `not_granted`. All
20 could use the read tool. The [default candidate list](../../apps/cli/src/delegation/catalog.ts#L106-L114)
can include a tool unavailable to the parent, even without an explicit
request for it. The [launch observer](../../apps/cli/src/delegation/host.ts#L2019-L2026)
flags any omitted candidate. The [transcript](../../apps/cli/src/render/tui/launch-summary.ts#L46-L68)
accumulates unique alerts without clearing them on success. Activity
separately considers [explicit reductions](../../apps/cli/src/delegation/host.ts#L1947)
and [delivery warnings](../../apps/cli/src/delegation/worker-activity.ts#L437-L457).
This explains the apparent 20 issues. The receipts do not preserve the
original optional tool list. Distinguish default omissions, explicit
reductions and blocked required tools.

**Two conclusions.** The four leaves returned results to their leads by
tool. The root polled three times, answered, then received two marked
excerpts together in a new automatic turn. Both lead reports contained
two retired worker-reference markers. The stored results were only
3,168 and 3,827 characters. The [host](../../apps/cli/src/delegation/host.ts#L3514-L3558)
can mark a [sanitized reference](../../apps/cli/src/delegation/worker-references.ts)
as truncated even when the size limit was never reached.
A [partial read](../../apps/cli/src/delegation/host.ts#L3571-L3621)
cannot consume delivery, so [automatic delivery](../../apps/cli/src/commands/chat.ts#L3559-L3579)
can start another paid turn. A short synthetic report containing one
worker handle reproduced this exact distinction. The saved flags cannot
establish every original transformation. Keep separate facts for hidden
references, removed material, clipping and receipt. Never mark a partial
result complete merely to suppress another answer.

**Actual scope.** The four leaves made eight successful tool calls. The
two leads made another four and five. Together with the root's two starts,
three polls and one later read, that is 23 recorded tool calls. A granted
tool list describes capabilities. [Event counters](../../apps/cli/src/delegation/host.ts#L2820-L2844)
prove counts and outcomes. The summary cannot independently establish
every leaf's exact tool names, arguments or the cause of the reported
36/37 directory count. Two leaves had only two read tools wired. The other
two also had relay and delegation tools. All four had one depth level
remaining. Neither depth alone nor a natural-language instruction enforces
a tool quota. The initial instruction-change, reviewer and workspace
notices supply no causal evidence for these failures.

## Controlled reproductions

These capacity tables are historical observations from temporary fixtures.
The reproduction notes below describe the controls needed to repeat
the experiment. The observations cannot qualify a release on their own.

All probes used macOS arm64, Node 22.23.1, pnpm 9.12.3 and Vitest 3.2.6.
The scripted provider ran locally with isolated homes, scratch workspaces
and test databases. No paid inference, real service rate-limit test or
user credential was needed. The command-level tests used the real
session, delegation, read tools, accounting and delivery machinery.
Only the separate transport fixture measured route admission.

### Parent dispatch and policy

| Scripted response widths in one turn | Calls dispatched | Result |
|---|---:|---|
| 15, or 16 in separate cases | 15, or 16 | Success |
| 17, 20, or 100 in separate cases | 0 | `turn_limit` |
| 3 then 20 | 3 | Earlier calls remain recorded |
| 10 then 10 | 20 | Success |
| Six responses of 16 then one of 4 | 100 | Success at the engine layer with a stub tool |

In both chat hosts, a fresh Auto chat ran ten launches twice and one
status read. A second prompt eliciting 20 in one response stopped with
`turn_limit`. A third eliciting 15 returned 15 mode denials, leaving the
original 20 workers. An isolated comparison also reproduced the
restriction after reading **one still-running** or one completed worker.
A launch receipt alone passed the same next-launch check.

### Direct workers with real sessions

The root issued ten responses of ten launch calls. Child provider streams
waited behind one latch until the root finished its launch turn. Each child
then requested one or five `list_directory` calls in one response and
returned a distinct marker plus 900 characters in the next response. The
parent acknowledged each automatic delivery. Counts below compare unique
markers in the **latest** message of each delivery request with Activity
and the live delivery receipts. Recounting the entire conversation on
every request would multiply results.

| Live ceiling | Calls per worker | Requested / accepted / completed | Successful child tools | Child model requests | Sent / dropped | Parent delivery turns | Saved Activity rows |
|---:|---:|---|---:|---:|---|---:|---:|
| 20 | 1 | 100 / 20 / 20 | 20 | 40 | 20 / 0 | 3 | 20 |
| 20 | 5 | 100 / 20 / 20 | 100 | 40 | 20 / 0 | 3 | 20 |
| 100 | 1, two runs | 100 / 100 / 100 each | 100 each | 200 each | 40 / 60, then 38 / 62 | 5 each | 32 each |
| 100 | 5, six runs | 100 / 100 / 100 each | 500 each | 200 each | 40 / 60 each | 5 each | 32 each |

The 80 excess launches at the lower ceiling never entered a waiting list.
At the higher ceiling, automatic sends could drain during settlement. The
32 pending places are reusable, which explains how more than 32 reports
could arrive. No duplicate marker appeared. **Dropped** refers to this
automatic delivery path. The worker can still have a locally inspectable
result, subject to separate retention. The 32 saved Activity rows form
a recent window, never a census of delivery outcomes.

Each 100 × 5 run used 11 root planning requests, 200 child requests and
five automatic follow-ups. These 216 requests still yielded partial
coverage. With five sequential reads in separate model rounds the same
100 children could require 600 child requests alone, excluding retries
and summaries. Estimate capacity from the expected number and size of
model requests.

Across those six runs, admitting the work took 549–571 ms. Releasing
the latch through observed settlement and delivery took 2,534–2,735 ms.
A 10 ms interval on the test event loop observed a longest tick gap of
330–346 ms per run, compared with 193 ms for 20 × 5. These are diagnostic
wall times from an instrumented test including SQLite, polling and test
overhead. Profile UI responsiveness separately before attributing delays
to rendering, model transport, validation or storage.

### Why smaller pages alone do not solve delivery

A separate [host fixture](../../apps/cli/src/delegation/host.test.ts)
held fake children, released all together, collected outgoing frames
without draining them, then tried one status read followed by reads of
eight IDs in launch order. Reports contained 900 ASCII characters.
The unpaged result for 32 or more was a preview, acknowledging zero.
This preserves the current [complete-read rule](../reference/contracts/delegation-io.md#delivery-to-the-parent).

| Accepted jobs | Offered automatically | Dropped before pickup | Live records before paging | Complete results read in pages | Unavailable while paging |
|---:|---:|---:|---:|---:|---:|
| 32 | 32 | 0 | 32 | 32 | 0 |
| 33 | 32 | 1 | 33 | 33 | 0 |
| 100 | 32 | 68 | 100 | 80 | 20 |
| 128 | 32 | 96 | 112 | 80 | 48 |
| 256 | 32 | 224 | 112 | 80 | 176 |

Reading a pending result changes retention. Under pressure, an older
unread sibling can leave the live host while later pages are being
collected. The count 80 in these samples reflects 16 idle contexts
plus up to 64 released records after pending holds drain. Byte limits
can lower both. A direct host control that launched ten, collected ten,
then repeated ten times under the default ceiling read all 100.
That control operated below the chat evidence layer. It supports
host-owned pacing and does not imply a model can reproduce it by polling.

### Nested workers

The scripted root launched leads in one response. Each lead requested
its leaves in one response, waited for status and summarized. Each leaf
called a directory tool once. The test counted unique markers received
by the **immediate** parent and checked both Activity pages.

| Requested tree | Live ceiling | Observed result |
|---|---:|---|
| 2 leads × 2 leaves | 20 | All four leaf reports reached two leads and both lead reports reached the root. |
| 10 × 10 | 20 | 10 leads and only 10 leaves completed. 90 launch calls failed. The visible worker failure count was zero. |
| 5 × 10, 8 × 10 and 9 × 10, exploratory runs | 55, 88 and 99 respectively | All leaves finished. The root received 5 of 5, 7 of 8 and 9 of 9 successful lead markers. There is no clear safe cutoff from a single run. |
| 10 × 10, eight observed replays | 110 | 100 leaves finished each time. The number of leads failing with evidence unavailable was 1, 2, 3, 1, 2, 3, 1 and 4 respectively. The root received only 6–9 successful lead markers per run. |

During these eight replays an observer recorded the result of the
unchanged live policy. In each run the turn check rejected a worker
contribution whose ID the owning host could no longer resolve. The
[released-detail owner](../../apps/cli/src/delegation/host.ts#L3168-L3203)
can remove such IDs under [shared history pressure](../../apps/cli/src/delegation/report-history.ts#L90-L133).
The [audience check](../../apps/cli/src/delegation/host.ts#L822-L847)
then correctly stops use. The association was observed directly. The
exact eviction order depends on timing. Retain a verifiable source while
needed or defer new work. Never relax authorization to rescue a summary.

### Physical request capacity

A [fake transport](../../apps/cli/src/providers/route-transport.test.ts#L318-L389)
held response bodies open, submitted simultaneous governed generation
requests to one route, then consumed the bodies and drained the queue.
Busy refusals occurred locally before connecting.

| Requested concurrency | Submitted | Initially active | Waiting | Busy |
|---:|---:|---:|---:|---:|
| 1 | 20 | 1 | 16 | 3 |
| 4 | 20 | 4 | 16 | 0 |
| 8 | 20 | 8 | 12 | 0 |
| 8 or 100 | 100 | 8 | 16 | 76 |

These are independent experiments. The scripted 100-worker tests had
no real HTTP bottleneck. The 76 local refusals are neither a prediction
for every provider nor an explanation for the three historical turn limits.

## Where work stops today

The following map identifies independent limits on this revision. Use the
[contract](../reference/contracts/delegation-io.md#limits) and linked source
for the current rules.

| Layer | Current behavior | Consequence for a large request |
|---|---|---|
| Parent response | [16 calls](../../packages/core/src/engine/agent-turn.ts#L2031-L2047), mixed tools included | A flat list of 100 needs at least seven correctly sized model responses with today's single-worker API. |
| Tree admission | [20 by default](../../packages/shared/src/delegation.ts#L75-L88), [setting 0–256](../../apps/cli/src/config/operator-settings.ts#L325-L345), up to three worker levels | Zero removes the configured live ceiling. No pending launch is created when a positive ceiling is full. Leads occupy slots while collecting children. |
| Assignment | [Eight follow-ups](../../packages/shared/src/delegation.ts#L60-L67), [eight turns for an ephemeral specialist](../../apps/cli/src/delegation/catalog.ts#L130-L134), default 15-minute worker clock | These are independent of the number of new workers. The [question relay](../reference/contracts/delegation-io.md#worker-questions-relay) can wait ten minutes. |
| Transport | [Up to 8 active and 16 waiting](../../apps/cli/src/providers/route-transport.ts#L89-L163) per provider/route key in one process. [Deadline](../../apps/cli/src/providers/route-transport.ts#L254-L285) up to 120 s including waiting | Only [eligible generation](../../apps/cli/src/providers/route-adapter.ts#L207-L222) can wait. A full queue returns [route_busy](../../apps/cli/src/providers/route-adapter.ts#L298-L319). A [continuation](../../apps/cli/src/delegation/host.ts#L2375-L2382) can be refused earlier. |
| Worker return | [32,000 characters captured, 24,000 delivery limit](../../packages/shared/src/delegation.ts#L49-L57), [eight frames within 24 KiB](../../apps/cli/src/delegation/delivery-batch.ts) after encoding, 32 root inbox entries | A [nested mailbox](../../apps/cli/src/delegation/host.ts#L2621-L2657) holds eight. [Return eligibility](../../apps/cli/src/delegation/host.ts#L3146-L3158) also expires. |
| Conversation and report retention | [16 idle / 8 MiB, 32 held / 16 MiB](../../apps/cli/src/delegation/agent-retention.ts), [64 prior reports / 4 MiB](../../apps/cli/src/delegation/report-history.ts#L90-L133) shared across the tree | Limits protect memory. A new automatic delivery can be [dropped before enqueue](../../apps/cli/src/delegation/host.ts#L3278-L3297). |
| Status and permissions | Up to 256 IDs and 30 s wait. [50 KiB / 2,000 lines](../../packages/core/src/tools/types.ts#L664) by default. [256 distinct contributions per scope, 4,096 cached combinations](../../apps/cli/src/chat/evidence-grants.ts) | Request width says little about how many complete reports fit. Revisions, questions and discovery also use capacity. |
| Activity and restart | [100 rows per page and two pages of released summaries](../../apps/cli/src/delegation/worker-activity.ts#L12-L16). [32 saved rows per chat, 256 KiB per row](../../packages/db/src/session-activity.ts#L24-L35) shared with inline runs | Live inspection, saved Activity, automatic delivery and model access have different lifetimes. Restoring a chat does not restart children. |

One settings discrepancy also deserves a regression test. The settings
copy says a project can only lower the ceiling. [Resolution](../../apps/cli/src/config/resolve.ts#L376-L399)
uses the repository value when the operator value is absent, even if it
exceeds the default or is zero. A project value takes precedence over
workspace. In five isolated resolver checks, no setting gave 20. A project
value of 100 or 0 gave 100 or 0 respectively with no operator setting.
With an explicit operator value of 20, both projects resolved to 20.
Make the displayed default a real upper bound unless
the operator explicitly chooses more, show the effective source, and
review compatibility with [ADR-0202](../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md).

### What other systems and provider contracts teach us

- [OpenAI rate limits](https://developers.openai.com/api/docs/guides/rate-limits)
  account for both request and token throughput. Failed attempts can
  consume quota. [Anthropic rate limits](https://platform.claude.com/docs/en/api/rate-limits)
  separate input and output rates and describe burst ramp limits. Increase
  pressure gradually and use provider-specific counters where available.
- [Gemini limits](https://ai.google.dev/gemini-api/docs/rate-limits)
  are shared by project. [DeepSeek limits](https://api-docs.deepseek.com/quick_start/rate_limit/)
  include account-level concurrency. A second API key need not provide
  more capacity. A local route limit cannot establish the provider's
  actual allowance or the traffic from other processes.
- [AWS scheduling guidance](https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html)
  relates parallelism to downstream capacity. [Selective recovery](https://docs.aws.amazon.com/step-functions/latest/dg/redrive-executions.html)
  illustrates retaining successful work. [Ray's pending work guidance](https://docs.ray.io/en/latest/core/patterns/limit-pending-tasks.html)
  explains why queued work itself needs a bound. [Executor deadlock examples](https://docs.python.org/3/library/concurrent.futures.html#threadpoolexecutor)
  show what can happen when running jobs wait for work in a saturated pool.

These observations support local scheduling. They add no runtime
dependency, hosted control plane, external usage tracking or new recipient.

## Proposed execution model

Keep the engine portable. Let the CLI supply local capacity, clocks,
persistence and the reviewed connection. Implement a shared TypeScript
scheduler for direct and nested work. Reuse the [adaptive scheduler's](../../packages/core/src/engine/adaptive-run.ts#L817-L844)
separation of queued jobs, eligibility and execution. Its [own limits](../../packages/shared/src/adaptive-workflow.ts#L7-L23)
include 16 tasks and four concurrent jobs. Routing arbitrary requests
through that workflow would change their meaning and retain another
small ceiling. Preserve [dynamic workflow semantics](../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md).

```mermaid
flowchart TD
    U[User instruction] --> G[Validate group and freeze assignments]
    G -->|Refusal| X[Explain what did not start]
    G -->|Accepted| Q[Bounded queue shared by the tree]
    Q --> A{Eligible now?}
    A -->|Temporary pressure| W[Show reason and wait for capacity]
    W -->|Wake and recheck| A
    A -->|Expired or revoked| H[Hold for review or close]
    A -->|Capacity and return space| S[Start or resume child session]
    S -->|Authorized children| Q
    S -->|Question or dependency| P[Park parent and release execution capacity]
    P -->|Decision or reports| A
    S --> R[Record result and its revision]
    R --> C[Check recipient and acknowledge coverage]
    C -->|Required work unresolved| Q
    C -->|Ready or explicitly partial| F[One synthesis with coverage]
```

### 1. Admit work as a group

- Offer a bounded group operation for a repeated brief with indexed
  inputs, or a validated list of distinct briefs. Reuse the existing task,
  model choice, grant and depth validation for each item. For long plans,
  allow bounded pages under one user instruction and seal the expected
  set before dispatch. Preserve the single-worker tools. Never infer
  authorization from a worker's output or split a mixed oversized batch
  into side effects.
- Match exactly what the user asked for. A stress test can declare
  independent sessions, an allowed set of tools, a maximum number of
  invocations and a required number of successes. Count dispatched
  attempts, denied calls, successes, retries and failures separately.
  Stop at the agreed attempt bound. Report a shortfall if a tool failed
  or the model finished early. Do not add filler calls or silently merge
  identical assignments when the person asked for separate workers.
- Give each group a root-owned identity, each item a stable position and
  direct parent, and each attempt and report a revision. Repeated
  submission of the same operation returns its existing status. A
  deliberate repeat gets a fresh identity. Validate count, serialized
  size, depth, required capabilities, scoped cost and result capacity.
  Reject an invalid group before starting it, or obtain explicit agreement
  to a smaller scope. Show the exact accepted count.
- Bound outstanding **jobs and bytes** across the entire tree, including
  deferred descendants, and limit cumulative expansion per instruction.
  For example, ten children per level over three levels can produce
  1,110 jobs. Admit 100 and 256 in qualification. Larger workloads can
  advance through a bounded input window and an authoritative progress
  cursor. Never keep one promise, transcript or database handle per
  unstarted job. A full window must pause the producer visibly.
- Separate a zero-work width rejection from an action of uncertain
  outcome. Teach the model the actual response width, prefer the group
  tool and report counts. A bounded replan is appropriate only with
  confirmed zero dispatch for that response, preserved prior receipts,
  current authority and budget. Keep the ordinary engine check intact.

### 2. Schedule the whole tree

| Constraint | Policy when unavailable | Wake-up condition |
|---|---|---|
| Worker execution, memory, file handles, local read pool or disk pressure | Keep a compact queued item. Show the limiting resource. | Completion, cleanup or sustained headroom |
| Model request concurrency | Wait outside the transport, indexed by the approved connection and any known shared account pool. | Permit released and current route verified |
| Request or token rate | Pace starts, use bounded estimates and reconcile actual usage. Cool down only the affected pool. | Refill or credible reset time |
| Protected context, changed connection, scope, depth or missing tool | Explicit hold or refusal with safe next action. No automatic switch. | Fresh eligible instruction or reviewed choice where applicable |
| Budget, unknown cost under strict policy or exhausted credits | Pause affected launches, keep existing results, identify the controlling limit. | Reconciled spend, authorized change or stop |
| Missing outcome after send | Mark uncertain and retain the reservation. | Reconciliation or a deliberate user decision |

Keep separate counters for admitted jobs, resident conversations, runnable
workers, active model requests, local tools and pending returns. Charge
resources only for their actual lifetimes. Start the child lazily. Before
each physical request recheck cancellation, assignment revision, route,
permissions, pricing, deadline and root and child budgets. Read current
policy again after every wait. Keep the [root ledger](../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md)
as the single cost owner. Preserve [recorded-token semantics](../decisions/0233-check-token-budgets-against-recorded-usage.md)
and label scheduling forecasts as estimates.

Use fair rotation across branches with aging for older work. Prefer
resuming a lead with ready results and servicing questions or foreground
input. At concurrency one, let a suspended lead yield execution to its
children and reacquire it later. Bound the suspended conversation's memory
separately. If a configured live-worker cap includes parked sessions,
reserve descendant headroom or reject an impossible topology explicitly.
Changing that cap's meaning requires an ADR. Never enqueue a dependency
behind its own permanently occupied slot. The current
[descendant wait](../../apps/cli/src/delegation/host.ts#L2673-L2706)
plus a naive FIFO would risk exactly that stall.

Use a group deadline from acceptance, explicit queue age, a running-work
clock, and separate provider and question deadlines. Report expiry before
dispatch separately from interrupted execution. Preserve the
[physical cancellation rule](../../apps/cli/src/delegation/host.ts#L3014-L3035)
until an in-flight operation settles. Stop a subtree atomically for new
admissions and release unsent reservations. Fence late callbacks by
revision and charge any usage that still arrives.

Start conservatively and adjust only within reviewed bounds. Use the
smaller of current resource headroom and configured capacity for each
pool. Reduce starts during sustained event-loop lag, memory pressure,
slow storage, 429s or rising latency. Increase gradually after successful
windows. Use queue age to prevent starvation. Share verified common quotas
across routes where ownership is known. Document process-local limits
until multiple CLI processes have a tested common owner. A route reporting
no quota data should start conservatively and show capacity as estimated.

**When should 100 actually run at once?** Qualify successively larger
request windows with an operator-approved route, alongside the ability
to queue 100 jobs on a small machine. The current transport clamps even
an explicit 100 to eight. Revisit that constant under a separate capacity
decision once the queue, result reservations and tests exist. Permit 100
active sessions and, separately, 100 simultaneous requests only when
memory, file descriptors, transport, quota, user ceilings and delivery
all allow it. Retain the highest stable window for the tested profile.
Do not add connections to evade a shared limit.

For sizing, a batch of 100 workers with two three-second requests each
needs at least 75 seconds at eight concurrent requests, ignoring setup,
root work and tool time. At a steady allowance of 60 requests per minute,
the same 200 requests represent 200 seconds of sustained allowance before
token limits. Burst credits and reset timing change actual elapsed time.
Show a measured wait reason until the host has enough samples to estimate
a finish time. Optimizing tool rounds can save more than adding slots.

[Transport waiting](../decisions/0257-bound-local-chat-requests-and-wait-for-route-capacity.md)
already exists. Keep it as a last check. The [LLM layer](../../packages/llm/src/fallback-chain.ts#L1849-L1862)
has per-binding cooldowns and the [delay parser](../../packages/llm/src/llm-error.ts#L141-L175)
caps waits at 60 seconds. Coordinate the existing retry owner with the
group scheduler. For a longer provider reset, hold new work until eligible
or surface a pause. Avoid independent retry loops in each layer. A failed
request can consume quota. Preserve [unknown outcomes](../decisions/0211-send-once-and-recover-by-operation-outcome.md)
and [confirmed quota failures](../../packages/llm/src/fallback-chain.ts#L600-L621).
Never change the model, account or data recipient merely to find capacity.

### 3. Make delivery part of completion

1. **Reserve before launch.** Acquire bounded space for the report and
   its source and recipient proof along with the job. If space is scarce,
   drain completed reports before starting more jobs. Releasing an idle
   conversation must not invalidate a pending report's provenance. Check
   expiry and revocation again before each use.
2. **Separate progress from content.** A host view can report counts and
   reason codes without sending a model any child text. A model request
   for a report stays subject to all existing audience checks. A queued
   sibling uses the original authorized input, never the accumulated
   parent narrative. Where new input is required, offer a fresh
   user-authored brief or a reviewed, bounded handoff.
3. **Collect by stable revision.** Bind each report to its immediate
   parent. Page by encoded bytes and model context using a stable cursor
   over pending items. Pin unread entries until acknowledged, retired
   explicitly, or expired with visible disposition. Keep delivery
   acknowledgements idempotent across a status read, automatic return,
   cancellation and a reopened worker. A partial read cannot acknowledge
   the complete report. An Activity view never consumes a model result.
4. **Join once.** For homogeneous checks, compute counts, failures and
   distinct results from host facts. For substantive work, combine
   bounded batches with coverage IDs, retain conflicts and allow selective
   drill-down. Bind summaries to all contributing restrictions under
   [ADR-0245](../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md).
   Questions can interrupt. Routine completions should update a progress
   row without a model turn per batch. Allow one final synthesis after
   all required inputs are accounted for or the user accepts a clearly
   partial answer. Preserve ordinary interactive delivery for ungrouped work.
5. **Remember enough to reconcile.** Store a compact group summary with
   counts, parentage, dispositions and coverage gaps. Separate metadata,
   private result retention and live authority. A restart may show
   completed, interrupted and unknown items. It cannot recreate a grant,
   resend work, or promise that an expired body is recoverable. A new
   local spool or longer retention needs an explicit storage decision,
   quotas, cleanup, archive/delete semantics and review. Avoid writing
   full child transcripts into history.
6. **Prove progress cheaply.** Maintain incremental counters and stable
   ordering. Coalesce routine progress and display updates. Keep question,
   refusal, cancellation, usage and authority transitions immediate. Test
   bounded UI updates and transaction costs. Never buffer mandatory spend
   or permission records behind an optional progress flush.

A group should reconcile every requested position, including rejected
starts. At a settled boundary, requested equals completed plus failed,
cancelled, refused, expired and unresolved outcomes, with each position
in exactly one category. Count attempts separately. Show delivered,
partial, pending, withheld and unknown results on a second axis. A
successful lead with nine refused children is incomplete against its
requested coverage. A provider accepting a message proves neither model
comprehension nor use of all the evidence.

## What the person should see

Use one updating row per group. The following numbers illustrate a
proposed UI. They are independent of the experiment counts.

| Situation | Chat or Activity copy |
|---|---|
| Work in progress | **100 checks** · 24 done · 8 running · 68 queued · /activity |
| A route is full | 68 waiting for model capacity · 8 requests in progress · Resumes automatically |
| Local pressure | Waiting for memory · 24 checks saved · New checks will start when space is available |
| Temporary rate limit with a known reset | Provider asked us to wait · Next check in 18s · Other work continues |
| User decision | 1 question from a worker · Open Activity to answer |
| Clean start required | This chat contains protected results. Start an independent check with only your new instruction. |
| Partial launch | 10 of 100 leaf checks started · 90 could not start · Review remaining checks |
| Partial delivery | 100 checks finished · 40 reports reached the main agent · 60 missing from this answer |
| Exact count verified | 20 of 20 checks completed · 20 successful reads · All reports received |
| Oversized reply today, improved diagnosis | This reply requested 20 tools. The limit is 16. No tool in this reply ran. Three earlier calls completed. |

Use numbers only when known. For the exact-read label, require a trusted
per-tool count. Otherwise say “20 successful tool calls”. Keep optional
grant differences in details. Reserve attention for required missing
capabilities, questions, failures, decisions or unresolved delivery.
If only a cooldown is known, avoid predicting completion time.

In [Activity](../roadmap/phases/mvp-12/delegation.md), show the tree,
requested and accepted totals, oldest wait, limiting resource, effective
setting and cost coverage. Preserve focus and draft while rows change.
Offer **Pause new starts**, **Resume**, **Stop remaining**, **Stop branch**,
**Inspect result** and **Retry eligible items** with the affected count
and potential additional cost. Mark completed work untouched by a pause.
Keep stop and questions accessible at 80 × 24, with keyboard, click,
inline output and screen reader support. Avoid one notice per descendant.
Use local counters and sanitized reason codes. Never expose private
prompts, full route identifiers or worker handles in progress text.

### Practical guidance on the present build

For a small test in a fresh chat, ask for two groups of ten launch calls
in separate model responses. Request a single permitted read per worker.
Finish asking for launches before inspecting reports by tool. Check the
actual counts in Activity. The model can still choose another response
shape. Do not repeat a failed group without checking earlier receipts.
Keep sensitive results in their authorized chat. A new independent chat
should contain only the new instruction. Raising **Live workers** or
choosing **Unlimited** does not solve the response, evidence or delivery
limits. There is no reliable 100-worker guarantee today.

## Implementation and acceptance

### Delivery order

| Increment | Work | Exit evidence |
|---|---|---|
| 1. Diagnostics and baseline | Distinguish response width, grant reduction, protected context, busy route, spend hold and uncertain action. Expose structural counts and distinguish sanitized from missing data. Pin the transcripts as sanitized, scripted regression cases. | Both hosts explain each outcome accurately. A clean assignment cannot contain earlier worker evidence. Only actionable alerts stay visible. |
| 2. Group execution and collection | Introduce a group mandate, stable identities, bounded queue, lazy creation, fair tree scheduling, rate pacing, return reservations, revision-based collection and coverage checks together. | 100 and 256 are accepted under the agreed workload bounds. No silent drop, missing required input, duplicate charge, runaway expansion or nested starvation. |
| 3. Operator controls and qualification | Finish Activity, interruption, reconciliation, history, accessibility and deployment-specific performance qualification. Review retention, documentation and migrations together. | Controlled overload and recovery pass. Measured resource envelopes and real provider limits are documented before raising any default. |

Before implementation, review decisions on group authority and the
response boundary, parked-worker accounting, and evidence lifetime and
storage. Preserve [worker grants](../decisions/0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md),
[assignment continuity](../decisions/0242-continue-eligible-agents-across-chat-turns.md),
[operator recovery](../decisions/0222-inspect-delegated-work-and-recover-without-replay.md),
[verified choices](../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md)
and [token checks](../decisions/0233-check-token-budgets-against-recorded-usage.md).
If policy changes, record the applicable ADR before modifying the
[contract](../reference/contracts/delegation-io.md). This analysis makes
no authorization or release decision.

### Required scenarios for the proposed design

| Scenario | Observable pass condition |
|---|---|
| 15, 16, 17, 20 and 100 calls, including mixed tools and a prior successful round | Existing ordinary dispatch remains atomic. The new group path uses a bounded request. Counters distinguish unsent from completed work. |
| 20 × 1, 20 × 5, 100 × 1, 100 × 5, 256 × 1, and input larger than the pending window | Exact requested, admitted, dispatched, successful and received totals agree. Excess stays visibly pending or explicitly unaccepted. No missing middle page. |
| 2 × 2, 10 × 10 and three worker levels with capacity 1, 2, 4, 8 and 20 | Every eligible branch progresses. A parked parent cannot block its child. Failed child starts prevent a claim of full coverage. |
| One slow route, one healthy route, shared account, two CLI processes and a local model under pressure | No starvation or exceeding a declared shared limit. Display the actual scope of enforcement. A busy worker cannot delay a user stop. |
| Transient 429, long reset, exhausted credit, late stream failure, cancelled queue entry, expired approval and withdrawn model | Wake only eligible work. Verify no network send before admission, no replay of an uncertain operation and no silent change of recipient. |
| Status before completion, after completion, simultaneous completion, filtered handles and stale revisions | Only exact full receipts consume results. A clean brief excludes prior data. A late update cannot trigger a second final answer. |
| 8/9 nested frames, 32/33 pending results, 64/65 released records, 100/101 Activity rows, large Unicode and escaped results | Backpressure starts before a promised report is lost. Live, restored and model-visible counts are distinguished. Verify evidence-set bounds with multiple revisions. |
| Questions during saturation, group pause, branch cancellation, crash, history deletion and restart | Input remains usable. Decisions address the right revision. Pending work stops safely, no ghost workers or silent resumption, charges reconcile once. |
| One dishonest or mistaken worker, fewer or more tool attempts than requested, conflicting summaries | The root cites verified counts and unresolved gaps. Neither an optimistic prompt nor a success marker can manufacture coverage. |

Measure p50/p95/p99 queue wait, time to first useful result, end-to-end
completion, time to last acknowledged report, peak resident memory, event
loop delay, database write latency, cancellation latency, provider attempts,
tokens and cost per usable result. Compare equal workloads with fixed
provider delays, then repeat on supported platforms and approved live
routes. Include a long soak with intermittent slow consumers. Proposed
initial interaction targets are p95 input feedback under 100 ms and
visible stop acknowledgement under 250 ms on agreed reference hardware.
Measure physical cancellation separately. Require zero silent omissions,
zero unauthorized transfers, zero duplicate effects and one reconciled
disposition per requested item. Do not advertise a simultaneous request
count from a successful queued batch.

### Reproduction notes

The checked-in baseline passed **939 tests across 25 files** in two
targeted runs (625 and 314). Run from the repository root after the
[development setup](../runbooks/local-dev-setup.md).

```bash
pnpm exec vitest run --maxWorkers=3 --minWorkers=1 \
  packages/core/src/engine/agent-turn.test.ts apps/cli/src/delegation/ \
  apps/cli/src/chat/{evidence-tools,evidence-grants,work-mandate}.test.ts \
  apps/cli/src/providers/{route-transport,route-adapter}.test.ts \
  apps/cli/src/render/tui/chat-recovery.test.ts
pnpm exec vitest run --maxWorkers=3 --minWorkers=1 \
  apps/cli/src/commands/chat-delegation-delivery.test.ts \
  apps/cli/src/render/tui/chat-store.test.ts \
  apps/cli/src/chat/{session-activity,default-agent}.test.ts \
  apps/cli/src/home/activity-history.test.ts \
  apps/cli/src/popups/activity-tree.test.ts \
  packages/shared/src/delegation.test.ts packages/db/src/session-activity.test.ts
```

**Historical measurements only.** The capacity measurements used 43
temporary probes in six files. The original fixtures and raw runs were not
retained in the repository. The commands above run the maintained tests.
They cannot reproduce those tables unaided. Exclude these numbers from
release and capacity gates until versioned fixtures reproduce them. We ran
each suite separately and repeated the full set with one Vitest worker.
The tables combine both passes and identify separate exploratory cases.
Successful probes establish that the measurements ran. They do not
certify delivery or production capacity. To reconstruct the probes on
this revision, use the following fixture variants.

1. In the [turn suite](../../packages/core/src/engine/agent-turn.test.ts#L846-L880)
   script the width sequences above, end with a text reply and count
   registry dispatches before any error.
2. In the [chat delivery harness](../../apps/cli/src/commands/chat-delegation-delivery.test.ts#L1369-L1448)
   use `openChat` with Auto accepted and a separate scripted child provider.
   Replay the three parent requests in both hosts. For bursts, vary the
   injected live cap, gate child streams together and record the counts
   before releasing them. Apply the workload described above. Compare
   every unique child marker in parent sends, live delivery state by
   revision, both Activity pages and the saved journal separately.
3. Extend the [nested case](../../apps/cli/src/commands/chat-delegation-delivery.test.ts#L1041-L1157)
   with indexed lead and leaf tasks, one list call per leaf, a status wait
   of up to ten seconds per lead and short distinct completion markers.
   Observe the original policy's return value and whether its direct host
   still resolves the source. Keep the policy unchanged. Repeat because
   settlement order varies.
4. Use the [host rig](../../apps/cli/src/delegation/host.test.ts#L179-L308)
   with hanging children and its [registry read helper](../../apps/cli/src/delegation/host.test.ts#L2889-L2923)
   for the paging comparison. Count unique acknowledgements over time.
   A later lookup can fail after earlier consumption. For transport,
   issue all requests before reading the first body. For limits, compare
   absent and explicit operator values against project values 0 and 100.

The findings extend the [original child-execution study](chat-child-execution-2026-12-04.md)
and [continuity analysis](dynamic-workflows-2026-12-17.md). They cover
one local revision and controlled conditions. Physical terminal UAT,
native Windows and Linux performance, live quota behavior, machine-wide
coordination, provider billing and long-duration stability remain to be
qualified. No product behavior was changed in this investigation.
