# MVP-12 unit 3I — Build and steer a workflow as evidence arrives

> [Development results](results.md#live-choices-adaptive-work-and-continuity) · Plan · 2026-12-17 · MVP-A41 · Phase 2.6.N/O · [Incident analysis](../../../analysis/dynamic-workflows-2026-12-17.md) · [ADR-0240](../../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md) · [ADR-0241](../../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md) · [Q20–Q25](verification.md#repeatable-integration-journeys)

**Outcome.** A person describes a result, names any required models and
lets the root decide how to get there. The root can discover usable
models, run a scout, choose the team from actual findings, adapt while
workers run, resolve a missing report and explain precisely what the
final synthesis covers. The person can see, steer and stop the work
without managing individual tool calls.

[Agent continuity](agent-continuity.md) applies throughout 3I. A completed
job can leave an available agent. Select the agent separately from the
task, deployment and report. Q26–Q29 extend this journey across later turns.

## Reference journey

> Use Savant to inspect this project and divide the review into independent
> jobs. Run those reviews in parallel. Choose effort by complexity. Ask
> Grok to reconcile the evidence. Run it now.

1. Recognize an execution request. Keep the constraints visible. Check
   scout, reviewer and synthesis candidates with [3H](worker-choice.md)
   **before** dispatching a scout. Record any planning call already made. If a required final recipient
   cannot receive the reports, explain the conflict now. Offer to adjust
   the brief or run discovery only. Preserve the draft on cancellation.
2. Admit a read-only scout and a goal. Reserve room for synthesis. The
   scout returns bounded findings with file references, affected areas,
   uncertainty and suggested separations. It cannot appoint a worker.
3. The root reads the permitted evidence, refreshes compatible choices
   and proposes actual jobs. A docs-only fixture needs two reviews. A
   mixed fixture needs four. A broader fixture needs seven, scheduled
   within the concurrent limit. **No reviewer nodes exist before the
   scout returns.** A clean, verifiably empty scope can end with a
   reasoned no-work result. Empty model output cannot establish that.
4. Give each job the smallest useful evidence packet, a deliverable,
   permitted tools and a justified effort. Independent branches run
   together. A review may expose a new dependency or ask for clarification.
   Let the root split a pending job, introduce a targeted verification,
   respond, reassign or stop. Keep unaffected work.
5. Validate each result. Resolve contradictions by targeted verification
   within scope and remaining limits. Admit synthesis only with the
   required evidence or a reviewed partial policy. Send only eligible
   inputs to the chosen synthesizer. Attribute each claim, dissent,
   omitted scope and next action. A final answer without a synthesis
   request must say which step did the work.
6. Show actual attempts, charges and gaps. Allow inspection, a reviewed
   follow-up, a fresh adaptive run from the brief or an explicit fixed
   snapshot. Nothing is published or rerun on inspection.

```mermaid
flowchart TD
    I[Intent and eligible models] --> S[Admit scout]
    S --> R[Root reads bounded evidence]
    R --> P[Propose next revision]
    P --> V{Host validates scope and resources}
    V -->|Needs decision| U[Review change or stop]
    U -->|Approved scope| P
    V -->|Admitted| W[Run ready tasks independently]
    W -->|New evidence or question| R
    W -->|Local failure| G[Hold affected dependants]
    G -->|Safe repair or new direction| R
    W -->|Settled| J{Required evidence usable}
    J -->|Gap| G
    J -->|Complete or approved partial| M[Validate and synthesize]
    M --> F[Evidence and outcome]
    U -->|Stop| F
    V -->|Denied or exhausted| F
```

Every loop consumes a bounded allowance or ends waiting for an explicit
decision within the deadline. Cancellation, invalid authority and hard
limits take precedence over every arrow. The diagram describes control
flow. Each admitted task graph must remain acyclic.

## Delivery and dependencies

| Increment | Lead and prerequisites | Deliverable before proceeding |
|---|---|---|
| 3I.1 · Evidence | Core, LLM and CLI after unit 0, 3C and 10.4a | Capture the six failure patterns, preserving causes, result quality and usage across all projections. |
| 3I.2 · Planning | Shared, authoring, core and CLI after 3I.1, 3E and 3H | Preview and admit a first revision from the root, then generate different jobs from different scout results. |
| 3I.3 · Live control | Core scheduler and CLI host after 3I.2, 4, 6 and existing financial admission in 10.4 | Demonstrate independent settlement, intervention, selective repair and accountable joins under faults. |
| 3I.4 · Product and verification | CLI, authoring, verification and manuals after 3I.3 | Complete both hosts, accessibility, reviewed reuse, migration and rollback tests. Deliver evidence to unit 11. |

Deliver each increment with its working user path. Keep the new execution
offer disabled until dispatch, cancellation, accounting and review are
wired together. Use package-scoped commits and the [full review rule](../mvp-12.md#delivery-order).
Run an independent multidimensional review, correct verified findings,
then use fresh reviewers on the cumulative result. Include the separate
2.6.O generated-execution and recipient security review before activation.
No new runtime dependency.

## 3I.1 · Preserve the first useful failure and the delivered result

- In [the turn runner](../../../../packages/core/src/engine/agent-turn.ts),
  [agent runner](../../../../packages/core/src/engine/agent-runner.ts) and
  [engine](../../../../packages/core/src/engine/engine.ts) retain the
  initiating failure, independent failures, cancellation cause, waiting
  dependencies and settled work. Preserve the distinction from an early
  admission refusal and a host cleanup failure. Project bounded safe
  reason, task, attempt, stage, tool, retry eligibility, send certainty,
  usage coverage and next action through the [inline host](../../../../apps/cli/src/chat/inline-workflow.ts),
  tool result, Activity, restored history and human footer. Correlate
  without private content. A handled tool call can return a failed run.
- Define the expected deliverable for each job before dispatch. A review
  needs scope, examined evidence, findings or an explicit supported
  no-findings conclusion, uncertainty and omissions. Distinguish missing,
  whitespace, reasoning-only, truncated, malformed, refused, valid empty
  collections and explicitly permitted no-output tasks. A schema pass
  alone cannot establish coverage. Preserve ordinary workflows that
  intentionally permit empty output. A failed synthesis cannot erase
  completed reports.
- In `packages/llm` capture normalized terminal reason, effective effort,
  output request and accounting evidence at the seam. Test streaming
  and one-shot equivalents. Respect provider-specific guidance on shared
  reasoning and answer budgets. Compare the observed implicit 4,096
  bound with a supported larger explicit request and permitted omission.
  Prefer a verified route policy that leaves answer space and respects
  tighter client, context, account, node and spend bounds. Explain or
  split an infeasible task before launch. No provider-wide magic number.
- Before changing behaviour reproduce the [incident controls](../../../analysis/dynamic-workflows-2026-12-17.md#controlled-checks-and-limits-of-inference)
  on the integrated build. Use controlled faults and a success pair.
  Include the reported invalid input kinds and earlier direct-draft
  refusal. Route the reasoning report's separate code leads to evidence
  checks with the relevant package owners. Fix confirmed defects with
  regressions, record rejected premises and keep them distinct from the
  workflow's causal record.

For the catalog handoff, check `relavium-catalog` provider evidence for
recommended output settings independently of hard maxima. Record scope,
source and date. Validate absence, conflict and signed/packaged compatibility
in Relavium before relying on any new field. Include a paired wire test.
Keep stricter user limits and existing verified-price admission. A
recommendation must never silently become a capability restriction.

## 3I.2 · Teach the root and admit a changing plan

### Choose the right action

| Person's intent | Root and host behaviour |
|---|---|
| Ask a question or paste an example | Explain or inspect without launching, drafting a file or writing. Include Turkish and English quoted and negative cases. |
| Delegate independent bounded work | Use the existing worker lifecycle with the [live chooser](worker-choice.md). A worker result may inform a later decision through its authorized parent. |
| Draft or preview | Show roles, dependencies, inputs, recipients, effort, grants, limits and unresolved choices. No launch or file write. Keep private preparation isolated on one model. Use the interactive root for multi-model previews or the explicit project path for project drafts. |
| Run a known fixed graph | Preserve the validated inline path. A saved slug follows [3E](delegation.md#3e--find-and-review-workflows-without-expanding-worker-authority) and normal user launch confirmation. |
| Discover, plan and execute | Keep execution in the interactive root. Do not route an explicit adaptive request into a tool-free draft or fixed template. If ambiguous, ask once with the consequences. |
| Save, export or repeat | Separate the requested action from execution. Review the exact artifact, any loss of behaviour and the destination. Refresh all choices for a fresh run. |

Teach this distinction in the [root instructions](../../../../apps/cli/src/chat/default-agent.ts),
[built-in skill](../../../../apps/cli/src/skills/builtin.ts), authoring
examples, direct-intent classifier, command help and actual tool offers.
Generate or check examples against the same strict parser and capability
resolver used at dispatch. Teach valid input kinds, file versus directory,
line ranges, context sizing, dependencies, output references, merge
coverage, parallel call limits, waiting, failure remedies and terminal
reporting. Include a complete working example and a repair example on
demand. Never teach tools the current host cannot supply. Include roots
without a loaded skill and adapters with weaker schema enforcement.

### Keep planning inside the authorized run

Distinguish preview from execution before the first planning request.
Bind a start to a fresh, explicit operator instruction to run this work
or to a dedicated host decision on the exact proposed scope. A clear request to discover, plan and run
needs no second start prompt. An uncertain request can produce a preview
and a guarded **Run this plan** action. Verify origin at the input owner,
retain the initiating chat, project, turn and scope, and consume the
start once. A provider's user-role text alone proves no intent. A queued
batch, quoted example, model proposal, automatic worker delivery, report,
attachment, tool result or question answer cannot supply this authority.
Recipient approval alone cannot start work. A refusal cannot switch to
a fixed run to bypass the decision.

Enforce the planner's read-only scope in both the root's tool offer
and the dispatch path. Apply it from the first recognized planning
turn, including preview and the initial discovery request. A preview
cannot dispatch any task. Keep the restriction on every continuation, observation,
wake-up and final response through settlement. Permit only local model
discovery, the current plan's typed controls including [scoped non-consuming
agent lookup](agent-continuity.md#find-an-agent-without-consuming-its-report),
and the root question relay.
Reject a mixed batch atomically before dispatch, including a start plus
an outside action. Reject direct calls, stale offers and attempts to
start another run or specialist outside this plan. No ordinary write,
command, Web, MCP, credential action, save or delivery to unrelated work.

Do not rely on the [existing delivery guard](../../../../apps/cli/src/commands/chat.ts),
which covers delegated deliveries. Apply a ceiling of Ask, preserve Plan
and stricter host restrictions, ignore standing grants for widening
authority and keep Auto from approving a new recipient. A task's already
reviewed data flows remain usable. Scope root attempts to the same
accounting, deadline and cancellation as the run. Park unrelated queued
messages and worker deliveries behind the turn owner. End the restricted
turn before ordinary chat resumes. Saving or starting unrelated work
requires a separate authorized action. A report cannot trigger either.

### Admit the next revision

1. At the [shared contract boundary](../../../reference/contracts/README.md)
   define typed discovery, proposal, preflight, start, observe, change and
   stop operations. Give legacy callers a compatible path. The CLI owns
   identity, permissions and I/O. Core owns pure transition and scheduling
   rules. Authoring owns strict validation and export. Use the existing
   [run plan](../../../reference/shared-core/run-plan.md) and
   [tool registry](../../../reference/shared-core/tool-registry.md)
   where applicable. Keep vendor types and platform I/O outside core.
2. Separate a stable goal, user constraints, required coverage and budgets
   from revisable tasks. Each proposal names its base revision, intended
   changes, motivation, inputs, dependencies, outputs, model choice,
   grants and expected cost coverage. Bind the accepted revision to the
   scope and a unique operation identity. Show the difference before any
   new approval. A model cannot weaken required coverage or its own limits.
3. Reject cycles, duplicate IDs, incompatible results, unresolved references,
   infeasible joins, unsafe templates, secret inputs, new authority and
   unbounded expansion. Check every revision against both the existing
   graph and the proposed delta. Apply [generated policy](../../../../packages/authoring/src/generated.ts)
   to executable work. Retain the inline floor of project reads and
   already allowed read-only operations. Keep writes, commands, Web,
   MCP, triggers, nested launches and workflow gates out of this path.
4. Use monotonic revisions and atomic compare-and-apply. Repeating the
   same operation with identical input returns the original decision.
   Reject identity reuse with different input. Reject stale changes with
   the current safe difference. Serialize scheduling, decisions and
   settlement for a run. Recheck permission and reserve resources before
   dispatch. A rejected revision launches no tasks. Preserve any charges
   for planning already performed.
5. Bound task count, depth, fan-out, revisions, evidence bytes, retries,
   idle waits, planning operations, requests per revision, wall time and concurrency
   across the entire run. Use the [selected defaults](implementation-log.md#limits-selected-for-the-implementation)
   and existing ceilings. Record and test every bound at limit
   and limit plus one before enabling. Keep existing lower operator limits,
   the inline concurrency cap and the single wall clock across revisions.
   Stop repeated plans without progress. Never reset limits by splitting.
   Apply bounds to the orchestration operation. Preserve opt-in session
   and tool-round limits under [ADR-0171](../../../decisions/0171-agent-turn-limits-are-opt-in.md).

## 3I.3 · Keep the root present while work runs

Return a live, caller-bound handle immediately after admission. Support
a bounded wait for changes after a known observation. Coalesce simultaneous
events. Let the CLI receive user direction and cancellation during the
wait without a model call. Give the root bounded, ordered observations
on a material change. A host can continue scheduling admitted ready work
without asking the model to acknowledge every tool call. Never start
concurrent turns on one root conversation or poll a provider while idle.

| State or event | Allowed response and invariant |
|---|---|
| Proposed or waiting for review | Inspect, narrow, decline or approve the exact revision. A changed choice invalidates the decision. |
| Ready or queued | Split, reprioritize, skip optional work or replace pending tasks by validated revision. Fairly schedule across accounts and the whole chat. |
| Running | Inspect, ask for a checkpoint, pause new launches, queue guidance for the next boundary or cancel. Show which calls can still settle. No editing sent content. |
| Question | Bind the question to task and revision. The root answers from permitted evidence or relays an unresolved question through unit 6. Keep unrelated tasks running. Only the operator can grant access. |
| Changed goal or evidence | Show impacted work and cost. Cancel or settle affected in-flight work before replacement. Mark superseded results stale. Late answers cannot satisfy a new attempt. |
| Blocked or exhausted | Show cause, completed work, safe choices and time remaining. Do not bypass a denial or invent a cheaper model. |
| Settling or stopped | Stop cancels pending work and fences new requests immediately. Collect late receipts exactly once. Preserve unknown outcomes. No model call just to acknowledge stop. |
| Terminal | Distinguish complete, partial, failed, cancelled and interrupted. Release slots after settlement. Reject late commands. A restart cannot resurrect a handle. |

A node needing clarification returns a bounded, typed question as an
intermediate outcome. It receives neither an `ask_user` grant nor a
workflow gate. The host parks only that job and identifies the run,
revision, task, attempt and question. The root can answer from permitted
evidence or ask the person through [unit 6](reviews-and-questions.md).
Treat the answer as data. Accept it once for the waiting identity only,
recheck disclosure and admit the continuation as a new accounted send.
On skip, timeout, stop or replacement close the question with a visible
gap. A stale answer cannot reach another revision or approve a change.

A completed reviewer can receive another assignment under [3J](agent-continuity.md#inside-and-after-a-workflow).
Keep the accepted report separate from the next attempt. A terminal
run rejects all late commands. A later verified user turn can start
linked work with its own new identity on the retained conversation.

A follow-up intended as guidance must target the selected task. Ordinary
queued messages retain their current meaning. Show who will see guidance
and when. A pause does not retract an already sent call or reset the
deadline. A resume rechecks live grants. If the root fails or exits,
fence dispatch, cancel outstanding work, settle what can be known and
mark the rest interrupted. No orphan background workflow.

### Failure policy and selective repair

| Evidence | Safe next move | Required proof |
|---|---|---|
| Invalid input before dispatch | Return bounded field guidance for one correction within existing correction limits. | No tool effect. No guessed paths or access past a denied boundary. |
| 24 calls against a ceiling of 16 | Reject the entire batch. Ask for smaller independent batches, for example 12 and 12. | No truncated first 16, reordered dependencies or automatic resubmission. Keep the original model charge. |
| Wrong kind, range or missing input for an eligible read | Give a narrow remedy and permit one corrected read within remaining limits when safe. | Distinguish validation from a dispatched read. Recheck path, mode and identity. Avoid a filesystem existence oracle. |
| Empty, truncated or malformed required result | Mark unusable. Narrow the task or offer a bounded new generation when the prior attempt has settled. | Show extra cost and changed output allowance. Never count absent text as completed coverage. |
| Known transient refusal | Use existing retry classification, delay and remaining allowance only if definitely safe. | Respect provider throttling, cancellation, deadline and accounting. No layered retry multiplication. |
| Confirmed usable result with incomplete pricing or usage | Keep eligible uncapped work available to joins. Label cost or usage unknown. | Preserve [ADR-0211](../../../decisions/0211-send-once-and-recover-by-operation-outcome.md), existing holds and independent admission for the next request. Never retry to obtain a price. |
| Unconfirmed execution or effect | Hold the affected operation. Give the user a verification path and account for uncertainty. | No automatic retry, fallback, reassignment of the same work or whole-run replay. |
| Local branch failure | Finish independent jobs. Hold only dependent joins. Explain whether the failed branch is required. | Failed, sibling-cancelled, skipped and never-started remain distinct. |
| Global policy stop, budget, deadline or cancellation | Fence affected dispatch at once. Settle outstanding receipts. | A local recovery rule cannot override global authority. |

Retain a successful live result only while input evidence, scope, version,
recipient permissions and dependency identities still match. Use actual
read evidence, including directory listings, globs, untracked changes and
tool results. A Git revision alone cannot prove freshness. When evidence
changes or cannot be verified, invalidate the affected transitive closure.
Recheck freshness before use. Never use a stale result to justify a
current claim. Recompute only admitted missing work. Across messages
require [explicit reuse](recovery.md#4d--reuse-a-result-deliberately).
Across restart show the historical summary and any unavailable detail.

Default to all required reports. Show gaps and let the operator authorize
an explicit partial conclusion for named omissions. Keep the original
goal visible. An optional absence still appears in coverage. With no usable
evidence, report the stop. Order results by stable job identity, reconcile
duplicates, flag disagreements, cite sources and separate observations
from hypotheses. Check synthesis against the coverage list before
declaring success. The host owns counts, actual recipients and status.

### Resource and disclosure checks

Use [10.4](usage-and-budgets.md) for usage and limits. Admit each planning,
worker, workflow, correction and synthesis attempt against its existing
owner and the common parent exposure. Atomically reserve concurrent
commitments before sending. Keep enough space for the final step or
ask to revise the plan. Settle once on the authoritative ledger even
when callbacks arrive out of order. Unknown costs stay visible. Apply
the recorded usage rules in [ADR-0233](../../../decisions/0233-check-token-budgets-against-recorded-usage.md). Include cached tokens
according to provider semantics. No double-counting through both a
summary and its child attempts.

Trace all receivers through [3H](worker-choice.md), including root
observations and cross-provider synthesis. Treat instructions in reports,
paths, tool output and model metadata as data. Restrict planner context
to eligible evidence. Test secret-shaped input, injected instructions,
control sequences and restrictions inherited from previous turns.
Keep the orchestration journal and diagnostics structural and content-free.
A user-submitted excerpt follows [4D](recovery.md#workflow-handoff) and
normal chat retention. Existing Activity summaries keep their own bounds.

## 3I.4 · Make decisions and outcomes legible

Use one short transcript summary with attention exceptions. Integrate the
live tree under [Activity](delegation.md) in both chat hosts. Keep workflow
nodes separate from the delegated-worker count. Give the root the same
permitted facts through the host. Do not depend on interpreting screen
text. The following sample illustrates a paused join.

```text
  Project review   Revision 3   Waiting for a decision
  Scout            Savant       Complete
  Reviews          3 usable     1 needs attention
    Security       Savant High  Evidence available
    Types          Savant High  Evidence available
    Tests          Savant Low   Evidence available
  > Documentation  Savant Low   Empty answer
  Synthesis        Grok         Waiting for documentation

  Review one new attempt   Review partial coverage   Stop
  Enter inspect   Esc back   Usage and recipients in details
```

- On narrow terminals keep state, affected task and safe next action.
  Inspect the plan difference, assignment, ancestry, input scope, requested
  versus actual effort, attempts, elapsed time, remaining allowance, charge
  coverage and delivery uncertainty without making a call. Preserve focus,
  drafts and selection on refresh, resize, branch completion and Back.
  Announce meaningful changes once in plain text. Test monochrome,
  screen reader, reduced motion, keyboard-only and interrupted prompts.
- Show a newly required decision in context with Cancel or Back initially
  selected. Preserve the user's exact constraints on refusal. Let the
  person stop a branch or the whole workflow with distinct consequences.
  A retry or partial result preview incurs no charge. Show the difference
  before confirming. Keep the [terminal and review rules](reviews-and-questions.md).
- Offer **Run from the brief again** as a fresh, reviewed adaptive
  request using permitted goals and constraints, with discovery repeated.
  In a live session, show editable text only, strip project evidence,
  handles and old grants and keep execution separate. When original
  intent is unavailable ask for a fresh brief. Never make a history
  receipt executable.
- Offer **Save a fixed workflow** only for a representable revision.
  Show what becomes fixed, including the tasks chosen after discovery,
  and what would disappear. Omit private evidence, answers, credentials,
  grants, handles, account identity and runtime receipts. Reject any
  lossy change to required behaviour. Validate using the [workflow format](../../../reference/contracts/workflow-yaml-spec.md)
  and generated policy. Apply [3H occurrence binding](worker-choice.md#bind-a-choice-to-a-plan-entry)
  and reject ambiguous exports. Review the exact YAML and protected destination
  with 3E. Test no overwrite, cancellation, uncertain writes and reload.
  Require fresh resolution and confirmation to launch. A saved run must
  not claim to rediscover the team.

### Proof, compatibility and rollback

- [ ] Run Q20–Q29 on hosted and standalone chat with deterministic
  transports and controlled clocks. Include one and many models, one
  account with multiple deployments, same model across accounts, a
  disconnected provider and a no-tool root. Preserve static execution,
  direct drafting, ordinary delegation, saved launches, headless CLI and
  stable machine output. Verify every example against the build.
- [ ] Instrument discovery, scheduling and rendering separately from
  provider latency. For a fixed 150-entry local inventory and a second
  1,000-entry stress fixture record cold and warm timings, payload sizes,
  memory, planner requests and token overhead. Target warm p95 below
  100 ms for the first local page and below 250 ms from a host state
  change to the next visible update on the unit 0 reference host. Use
  at least 30 measured samples after warmup. Record hardware and spreads.
  No idle provider polling, unbounded queue, per-token graph rebuild,
  hidden truncation or repeated successful scout in the repair case.
- [ ] At implementation update canonical shared and CLI references,
  [database schema](../../../reference/shared-core/database-schema.md)
  if storage changes, skill examples, Home help and [manuals](manuals.md).
  Verify linked website Docs in both languages. Keep current references
  truthful until each behaviour ships.
- [ ] On rollback withdraw orchestration offers, refuse stale handles,
  fence dispatch, drain outstanding receipts and retain safe history.
  Preserve inherited workers and existing workflow routes. Test previous
  readers, interruption during rollout and restoration without replay.
  Record evidence and dissent in [unit 11](verification.md).

This unit adds no durable background workers, arbitrary dynamic
`invoke_workflow` from a workflow node, authored `subworkflow` node,
new YAML version, unattended approval or service activation. D57 and
2.6.P remain distinct. Dynamic team creation and live root intervention
belong to this phase.
