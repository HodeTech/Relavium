# One task pool with bounded execution and accountable returns

```mermaid
flowchart TD
    U["Operator goal and constraints"] --> A["Host validates the complete proposed scope"]
    A -->|admitted| M["Immutable positions and required checks"]
    A -->|cannot fit| X["Explain the limiting constraint before launch"]
    M --> Q["Ready queues by dependency, branch and route"]
    Q --> C["Claim one position and reserve its return"]
    C --> R["Recheck live authority and physical capacity"]
    R -->|wait| Q
    R -->|admitted| W["Read-only child session"]
    W --> H["Transfer result and source proof to collector"]
    W -->|question| D["Correlated decision"]
    D --> Q
    H --> V["Verify facts against current inputs"]
    V -->|unblocks| Q
    V --> J["Check required set and current recipient"]
    J -->|gap| P["Review exact omissions or propose a repair"]
    P -->|new revision| M
    J -->|ready| O["Local result or one authorized synthesis"]
    O --> F["Check claims and publish once"]
```

> Proposed local design · 2026-12-29 · [Index](README.md) · [Terms](../../glossary.md)

The scheduler should be able to finish the already authorized independent checks
while the root model is silent. The root chooses the question and proposes changes.
A single local owner commits changes to scope and authority. Many workers can pull
eligible assignments, verify local conditions and return evidence concurrently.
The host can compute progress, release successors and close mechanical work
without requesting a model decision. Content sharing is a separate decision
in the [collaboration design](collaboration-2026-12-29.md).

## Build on the current owners

| Current owner at `3650cc9b` | Keep | Add or investigate |
|---|---|---|
| [Turn dispatch](../../../packages/core/src/engine/agent-turn.ts) and [admission ceilings](../../../packages/core/src/limits.ts) | Whole-response check before dispatch under [ADR-0086](../../decisions/0086-absolute-admission-ceilings-on-authored-values.md) | An exclusive, validated group proposal. If ordinary output is too wide, state zero dispatch for this response and retain earlier receipts |
| [WorkMandate](../../../apps/cli/src/chat/work-mandate.ts) | Origin, observed revisions, single-use target and restricted adaptive offer | A fresh group authority bound to the operator's reviewed inputs. A worker report cannot create or expand it |
| [DelegationHost and DelegationTree](../../../apps/cli/src/delegation/host.ts) | One tree, actual child grants, parentage, live slot and cleanup ownership | Lazy starts over bounded descriptors. Route grouped returns to a dedicated owner before any optional notification |
| [AdaptiveRun](../../../packages/core/src/engine/adaptive-run.ts) and [its profile](../../../packages/shared/src/adaptive-workflow.ts) | Typed revisions, operation replay checks, invalidation, reviewed omissions, explicit join | Reuse tested predicates and extract common scheduling pieces where equivalent. Its 16 tasks, four concurrent jobs and 128 requests do not cover 100 two-request workers |
| [Workflow engine](../../../packages/core/src/engine/engine.ts) | Dependency-driven scheduling, failure, checkpoint, retry and effect ownership | Share physical admission signals where equivalent. Preserve the authored graph's concurrency and event semantics |
| [Return packing](../../../apps/cli/src/delegation/delivery-batch.ts), [retention](../../../apps/cli/src/delegation/agent-retention.ts), [history](../../../apps/cli/src/delegation/report-history.ts) | Bounded ordinary inbox and preview semantics, separate conversation and report lifetimes | Reserve group proof independently of an idle context. No eviction of an unread required record to admit another |
| [Evidence checks](../../../apps/cli/src/chat/adaptive-evidence.ts) and [assessment](../../../packages/core/src/engine/deliverable.ts) | Current inspection per operation, required ID set, generation outcome and explicit omissions | Add task-specific truth checks and join validation. A valid report can contain an incorrect assertion |
| [Transport](../../../apps/cli/src/providers/route-transport.ts) and [fallback chain](../../../packages/llm/src/fallback-chain.ts) | Last physical gate, delivery outcome, cooldown and accounting | Share only known quota pressure across attempts. Prevent a second retry loop above the existing owner |

This is an extension of the two [engine entry points](../../architecture/shared-core-engine.md).
A group is an execution facility. It does not introduce another chat runtime,
workflow interpreter, daemon or arbitrary model-authored program.

## Admission and identity

1. **Capture intent.** Identify the project, original operator input, authorized
   scope, objective, definition of done, intended audiences, cost controls and
   deadline. Distinguish preview, new work, continuation, additional deliverable,
   replacement and inspection. A preview cannot start a worker.
2. **Enumerate.** For repeated work use one bounded brief over a host-verified
   selection. For heterogeneous reviews validate each brief. Reject unknown
   fields, incomplete listings, outside inputs, dependency cycles, unsupported
   tools, conflicting exclusivity and attempts to hide unrelated calls in the
   start. Bound the proposal itself before allocation. A long input may be staged
   in pages. Verify and seal the whole expected set before any pilot dispatch.
3. **Define the unit.** Each position includes the subject version, question,
   required observations, role and multiplicity. Repeated names do not collapse
   positions. One observation may support several comparisons if allowed. A
   reused read cannot satisfy two required fresh inspections. Keep exact tool
   quotas distinct from evidence requirements.
4. **Check both directions.** Validate the reader, approved connection, allowed
   inputs, minimal tools, return to immediate parent and any final destination.
   Model selection and disclosure are separate. Test the ability to finish
   under current evidence, retention and request limits. Unknown future
   provider availability is an explicit risk, never a guarantee.
5. **Accept atomically.** Allocate a bounded index, final proof capacity and
   expense policy for the set. Reject the whole proposed group with zero child
   starts on an impossible constraint. The person may approve a new smaller
   scope. Show planning expense already incurred. A failure after admission
   leaves a disposition for every accepted position.

Test the actual [permission lifetime](../../reference/contracts/delegation-io.md)
against the queue and the final consumer. A single task permission cannot
authorize an entire series of starts. Delayed delivery must remain eligible
even when ordinary worker details are evicted. Run the
[expiry controls](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md#p27-g)
before promising that a long job can deliver early findings at close.

A group has an immutable original scope and a current plan generation. Within
it a position survives a replacement. The assignment revision identifies which
work is wanted. The attempt distinguishes physical execution. The report
revision identifies returned material. A consumer and purpose distinguish
receipts for that material. A generation fence prevents a closed owner from
writing to its successor. Display names, task text and completion order
supply none of these identities.

A repeated operation with the same host-issued identity and identical admitted
inputs reads the original outcome. Different input under that identity is
rejected. An intentional repeat receives a new operation. After an ambiguous
dispatch, inability to find the old record never permits a fresh send. In the
live pilot this idempotence has live scope only.

## What the pool does on a wake-up

A pilot has one foreground group per chat and cheap waiting records. Permit
ordinary authorized work under the same tree and actual physical limits.
Workers see eligible assignments under their own grants. A fresh-session mandate creates the session only
after a claim. Later continuity can match an idle, eligible session by identity.
A worker may decline or suggest a better match within a bound. The host owns
the selection, requeue decision and attempt generation.

| Transition | Commit under the local owner | Outside the short mutation |
|---|---|---|
| Ready | All required predecessor versions are usable, current and permitted. Bind eligibility to this generation | Resolve expensive input and model facts on a bounded work slice |
| Claim | Compare current generation and unclaimed position, reserve capture and cleanup, issue one owner token | Prepare the child. A competing claim reads the existing disposition |
| Start | Recheck stop, revision, authority and exact permits. Bind a physical attempt before any possible send | Perform the admitted work through existing host and provider ports |
| Wait | Record reason, owner, deadline, wake source and resources still held | Await capacity, a predecessor, a timer or one addressed answer. No spin or model polling |
| Settle | Accept one current report or a classified gap. Attribute any cost to the original attempt | Validate expensive observations, then recheck freshness before committing |
| Replace | Freeze affected dependants, advance revision, retire superseded eligibility | Revalidate only the affected closure. Retain independent accepted facts |
| Close | Claim the frozen join once. A stale decision cannot publish | Validate the actual projected input, result and final authority before releasing retained proof |

Use dependency counters, reverse edges, per-route ready lists, a wake-time
index and an incremental summary. Update only touched positions. When a
policy generation changes, mark affected items ineligible synchronously
then recheck in bounded slices. Keep a slow recomputation from immutable facts
as a test oracle. A UI subscriber can lag or disappear without blocking
settlement. Never hold a mutation lock across a provider call, approval, disk
wait or model response. After an asynchronous check compare its captured
generation again. If a permit became stale, return the unused resources once.

**Fairness proposal.** Remove delayed items from the candidate set before
ranking. A hold on an account excludes all its covered routes. One slow item
on a healthy route excludes only itself and its actual dependants. Within a
route, rotate branches with carried service credit. Initially charge a unit
per start and record wait age. Prefer an older eligible branch before allowing
unbounded repeat starts from a busy one. Charge a nested branch to its ancestor
as well so splitting cannot buy priority. Use a stable ordinal for ties.
With equal jobs, a stable eligible set of B branches and repeated single-slot
releases, give each a start within B group grants. At width one, test sustained
new arrivals as well. No fairness guarantee can overcome permanent refusal.

Foreground controls, cancellations and revocations do not need a model permit.
Prioritize ready continuations that release held proof and questions already
blocking a branch. Bound priority bursts and return to ordinary work. If there
is ready work, no running work and no scheduled wake, dispatch, expose a
specific operator hold or report an invariant failure. A silent idle loop is
never terminal success. The [simulation](experiments-2026-12-29.md) shows the trade-off
between reaching every branch early and keeping a slow collector fed.

## Resource ownership prevents deadlocks

| Resource | When it is occupied | When it can be released |
|---|---|---|
| Position and minimum proof | Acceptance through final consumption or explicit disposition | After the required consumer and its review window, or a visible expiry, refusal or cancellation |
| Transient return slot and worst-case encoded bytes | Before starting any producer, including a replacement | On atomic transfer into protected final storage or a classified gap |
| Live worker and resident memory | At actual creation under the tree ceiling. Track parked, idle and cleanup bytes separately | Per the existing worker lifetime. A parked conversation still counts wherever policy requires |
| Provider request and route | At dispatch admission through physical settlement including stream teardown | On the provider owner's release, even if the UI already says stopped |
| Read operations, file handles and verification | Only while doing the admitted operation | On completion or confirmed cleanup. Verification reads also consume capacity |
| Money and usage | Existing durable owner before each send. Failed, stale and uncertain attempts still belong to their original owner | Reconcile a confirmed charge once. Keep unknown exposure under existing rules |
| Questions and closing work | Separate bounded control capacity and space for one closing assessment | On matching answer, skip, stop, expiry or final disposition |

Use **two stages of return storage**. In a synthetic sizing example, 100 positions
at 512 bytes of index and 2 KiB of retained facts require 250 KiB. Eight concurrent
captures with a 24 KiB allowance add 192 KiB. This 442 KiB subtotal excludes object
overhead, references, retained restrictions, rendering, histories and model contexts.
If all 100 original 24 KiB bodies must remain available, the bodies alone need
2,400 KiB. The smaller plan cannot honor that promise. Reject, renegotiate or
use separately reviewed storage. Never count the same bytes as freed until
the destination has accepted custody. Charge any temporary double copy.

Reserve a finite combined bound for results, per-source proof, questions,
control records and a closing consumer. When the consumer stalls, stop starting
producers before space runs out. A result larger than its promised envelope
retains a gap and an inspectable preview only where allowed. Reduce or split
at an agreed evidence boundary. Splitting prose after a claim has lost meaning
cannot rescue it. If no current consumer can drain, expose the hold immediately.

**Nested work.** Prefer ten logical sections over ten live supervisors for
100 independent checks. A section can close locally as its own leaves settle.
For real leads, calculate the minimum simultaneously resident chain and the
return path to its immediate parent. A lead waiting for children releases
request and tool permits. This alone does not free a live worker. A limit of
one live session cannot run a resident lead and its child. Use a logical branch
when semantically equivalent or reject that topology. One request slot with
two resident sessions is a different case. A safe suspension that changes
worker accounting needs a decision under [ADR-0202](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md) and [ADR-0203](../../decisions/0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md).

Constrain cumulative expansion across revisions, including descendants never
started, replacement attempts, validation and synthesis. Ten children per
level through three levels could require 1,110 positions. Do not allow another
window per parent. Reserve enough headroom for at least one entire path
including its closing steps. Wait edges must remain acyclic. If an unanticipated
child would break that invariant, decline that request and surface the gap.

## Tune the measured bottleneck

For a fixed set of eligible jobs, a useful **lower bound** on the parallel
interval is the maximum of the following times. Add only serial stages
that truly cannot overlap.

- Longest dependency path including mandatory waits.
- Service demand per constrained resource divided by usable parallelism.
  For 100 workers with two three-second model calls each this gives 150 seconds
  at four slots or 75 seconds at eight, assuming no other binding limit.
- Requests or tokens divided by a verified sustained rate after accounting
  for available burst credits. At 60 requests per minute, 200 calls represent
  200 seconds of steady allowance without credits. Compute input and output
  limits separately where applicable.
- Required checked returns divided by the collector's sustainable drain rate.

A group of 100 × 5 can require 200 child model calls if each worker issues
five independent permitted reads in one response and then answers. One read
per response may require 600. Reuse the existing ordered call boundary. Do
not batch dependent reads, silently reduce independent checks or parallelize
arbitrary tools. Count planning, follow-ups, compression, retries, reviewers
and final generation as additional demand. A token estimate is a planning
aid. It cannot establish charge authority.

Begin with fixed windows of one, two and four in the pilot. Sample ready age,
queue wait, physical occupancy, stream duration, event-loop lag, resident bytes,
storage latency and unacknowledged bytes separately. Only after a stable
baseline, trial the following controller per verified pool.

1. Use the lowest applicable ceiling. Hold new work on hard resource limits.
   Treat unknown quota as estimated. Respect the [route transport](../../../apps/cli/src/providers/route-transport.ts)
   as a final backstop, including its process-local scope.
2. On credible throttling, reduce the affected start window, honor the full
   known reset interval and allow one eligible recovery probe when due.
   If a response is uncertain, reconciliation takes precedence. A probe is
   new eligible work, never a replay of the ambiguous call. The existing
   [normalized hint](../../../packages/llm/src/llm-error.ts) caps the delay at
   60 seconds. Treat a clipped reset as unknown. Test the proposed shared
   gate on physical sends including queued work and retries under the
   [capacity controls](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md#p27-f).
3. Trial halving on sustained pressure and adding one after three clean
   measurement windows with a backlog and available drain capacity. Keep
   the previous stable ceiling and a cooldown to avoid oscillation. These
   constants are experiments. Compare against fixed policies under identical
   traces before adopting them.
4. Never infer that a new key, model or account adds independent quota.
   Do not route around a limit. Shared-account signals require verified
   identity. Cross-process coordination remains unqualified.

## Stop, accounting and recovery

Cancellation closes admission first, then signals active work. The group
deadline starts at acceptance. Track queue time, worker runtime, decision
time, route deadline and return expiry separately. A queued item can expire
without sending. A user pause cannot extend a consent lifetime. A timed-out
claim can be reassigned only after proof that the prior operation permits it.
A late callback may settle money, never revive a cancelled answer.

Keep the root chat's [delegated accounting](../../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md)
and the existing [billing rules](../../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission).
The 90% launch check is distinct from the actual pre-send cost gate. Keep
turn-boundary recorded-token checks under [ADR-0233](../../decisions/0233-check-token-budgets-against-recorded-usage.md). A forecast of headroom
for review or synthesis cannot promise a hard token cap. If the final model
is blocked, show eligible local evidence and the exact missing step without
a hidden new call. Respect [ADR-0211](../../decisions/0211-send-once-and-recover-by-operation-outcome.md) across every enclosing retry.

A live group ends with its host. On reopen show only what existing authorized
history and durable usage establish. Do not reconstruct an active queue or
live permission from the last visible row. [Durability choices](phase-inputs-2026-12-29.md)
need their own checkpoint, migration and deletion decision. Keep the operator's
ability to inspect charges even when a report has become unavailable.
