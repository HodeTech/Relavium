# Independent child execution in chat

> 2026-12-04 · Maintainer product direction and design analysis for Phase 2.6.N and 2.6.O. The workstreams' ADRs will settle the implementation contracts.

## Product behavior

Starting a child agent or workflow returns a tracked identity after submission and lets the parent
continue. The parent may wait explicitly where its next step needs the result. A child can outlive
the turn that started it and settle while the parent is busy, idle, or on another screen. The parent
and the person can steer a live child agent, see what it is waiting for, and continue recoverable work
after an interruption. A child sends its result and disposition back to the originating chat.

The Phase 2.6 delivery boundary remains between [operator-reviewed project authoring](../roadmap/phases/phase-2.6-conversational-authoring.md#chat-orchestration-and-the-cli-mvp-boundary),
[catalog delegation](../roadmap/phases/phase-2.6-conversational-authoring.md#26n--child-session-foundation-catalog-spawn-standardized-io-lineage), and
[generated and parallel child execution](../roadmap/phases/phase-2.6-conversational-authoring.md#26o--on-the-fly-generation--parallel-orchestration-highest-risk).
The catalog foundation needs parent/child overlap even if it admits just one active child. The later
workstream adds sibling concurrency and generates one-off agents and workflows.

## What the current engine can reuse

| Area | Evidence and gap |
|---|---|
| Parent turn | [`AgentSession.sendMessage`](../../packages/core/src/engine/agent-session.ts) admits one turn at a time. The [tool loop](../../packages/core/src/engine/agent-turn.ts) awaits calls in effect order. Returning a launch receipt can keep that ordering and let later parent work proceed. Awaiting a child's final output inside the launch call would hold the parent. |
| Chat input | [ADR-0170](../decisions/0170-waiting-messages-form-one-follow-up-turn.md) releases waiting input at a safe turn boundary. Its composer queue has UI ownership and teardown rules. It provides a model for delivery timing. Child messages need their own recipient, sender, lifecycle, and consumption record. |
| Result and approval | [ADR-0139](../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md#3-a-leg-lives-in-the-background-a-pause-hands-off) already keeps a workflow's view and execution independent, and can park a gated run durably. It produces a foreground notice and hosts one executing leg. [ADR-0133](../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md) preserves answered questions in a session. Unresolved child requests and results still need delivery to the parent model. |
| Recovery | [ADR-0119](../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md) and [ADR-0098](../decisions/0098-a-session-effect-row-holds-no-result-and-never-replays.md) retain the durable session boundary and refuse session tool-effect replay. [ADR-0083](../decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md#5-resume-reconstructs-identity-the-callers-copy-is-verified-not-trusted) binds a workflow resume to its admitted snapshot and inputs. Its recorded same-id agent-body limitation matters when recovery involves external or generated agent definitions. |

## Starting, steering, and receiving work

- **Independent execution.** Return a launch receipt promptly, with a durable pending or started state
  and a way to inspect, wait, or cancel by child identity. Acceptance of the launch request can precede
  preparation and admission. Any gated effects wait for authorization. Keep the ordered tool loop for
  effects. A dedicated explicit wait may suspend the dependent parent path and yield the composer so the
  person can still steer or answer the child. The ADR must choose the turn and UI mechanics for that wait.
  Track each run or attempt so a retried start, duplicate notification, or an old attempt cannot create
  another child or settle a newer attempt. Define ownership when leaving a view, interrupting a parent turn,
  closing the chat or process, or explicitly cancelling one child or the whole delegation. A process exit
  can preserve recoverable work for reopening. Continuous progress without a live host is a separate design.
- **Addressed follow-ups.** The operator or parent model can send a prompt to a named live child agent.
  Queue it with sender, destination and delivery status. Deliver it at the next safe child boundary, or
  use it as the answer to a named information request. Acknowledging receipt and applying a prompt are
  distinct events. A follow-up arriving during provider streaming or an effect waits for a safe admission
  point. An explicit stop-and-steer action, if admitted, stops at the existing safe boundary and shows what
  already happened. Preserve recipient and ordering across reopen. Apply task messages as labelled data with
  their original provenance. They cannot rewrite the child's system prompt, widen grants, or answer an
  approval. Workflow input follows its authored input and gate interfaces. Any future workflow steering
  needs an explicit authored receiving point and preserves the admitted graph.
- **Questions and approvals.** A child may ask the parent for information and suspend its own dependent
  work. The parent can answer from authorized context or route the question to the person. A consent,
  permission, human or budget gate is a typed request under its existing authority. The parent can surface
  it with the child identity and reason. A model-written reply or a queued prompt cannot stand in for a
  required operator decision. Bind each answer to the child, the pending request and its current attempt.
  Re-read before applying it and handle cancellation, expiry, duplicate answers and answers from another
  view. A waiting child should leave independent work and input available.
- **Results and notifications.** Persist a bounded, provenance-labelled result or authorized artifact
  reference with the outcome. Surface the disposition to the operator and make the result available to the
  parent at the next safe turn boundary, including on reopen. Distinguish successful, failed, cancelled,
  and recoverably paused work. Commit the disposition with recoverable notification evidence, then make
  delivery and consumption idempotent. An idle parent must retain a pending result for inspection or its
  next eligible turn. Decide when a parent follow-up turn can be started automatically under existing
  mode and budget authority. A transient UI notice alone would lose the handoff on restart.

General orchestration references support independent asynchronous messages, separately tracked
acknowledgement, and deduplication after redelivery. A transactional outbox is a useful comparison for the
existing local [ADR-0078](../decisions/0078-ordered-durable-append-and-the-terminal-outbox.md) model. The
Relavium inference is to evaluate these properties against the local store and effect journal.
[Message passing](https://docs.temporal.io/encyclopedia/workflow-message-passing) ·
[External events and deduplication](https://learn.microsoft.com/en-us/azure/durable-task/common/durable-task-external-events#best-practices) ·
[Transactional outbox](https://learn.microsoft.com/en-us/azure/architecture/databases/guide/transactional-out-box-cosmos)

## Continue from the last safe boundary

| Interruption | Proposed recovery behavior |
|---|---|
| Provider disconnect or transient failure | Use bounded provider retry where already safe. After exhaustion, show the child's recoverable state and allow continuation using completed turns, admitted inputs, and confirmed progress. A new child turn gets that durable context. Unknown external effects remain visible for reconciliation or operator action. |
| Configured session or tool limit | Report the effective limit and the authority that set it. [ADR-0171](../decisions/0171-agent-turn-limits-are-opt-in.md) keeps configured limits binding. Continue only when the governing policy permits further work. Keep lineage if an authorized continuation needs a new session attempt. An attempt change cannot reset spend or bypass a task-level hard limit. |
| Workflow paused, host closed, or workflow terminal | Reattach or resume an eligible run from its verified checkpoint and existing lease, with any required input or approval. A terminal failure without a supported checkpoint is a distinct, linked rerun when authorized. Show whether the selected action continues the existing run or starts a new one. |

Recovery after an interrupted model stream starts at a durable boundary. Preserve the identity of cancelled or
uncertain work and respect the [effect journal](../decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md).
It should preserve already delivered results and distinguish known partial work from unfinished work.

## Generated definitions, project catalog, and retention

| Option | Trade-off |
|---|---|
| Keep the generated definition only in memory | Avoids disk writes, but reopening loses the definition and can strand a pending question, result or checkpoint. Useful only for explicitly nonrecoverable execution. |
| Write generated YAML to the project's `.relavium/` catalog | Makes the definition easy to inspect and reuse. Also changes the checkout, adds unattended catalog entries, and allows a later edit to diverge from the admitted run. Reserve project publication for an explicit reviewed save or promotion. |
| Keep minimal recovery state in private operator storage | Lets a one-off run survive a host restart without a project artifact. Prefer the existing local history/checkpoint boundary for the bounded, validated definition and execution metadata. Evaluate a private host-issued artifact store for larger necessary data, with verified references and ownership. |

Recommend private, bounded recovery state by default. Preserve the exact admitted definition and resolved
agent bindings needed to verify resumption, plus lineage, pending messages or decisions, recoverable
progress and the deliverable result. Keep scratch and speculative drafts disposable. Garbage collection
must account for live and recoverable work and undelivered results, even after the originating chat or
process closes. Retention duration, storage layout and explicit discard are ADR decisions. Secret-typed
values and credentials stay outside persisted definitions, messages and logs. Reacquire required secret
input through the existing boundary. Promotion to project YAML reuses the validated authoring and
reviewed write path.

## Evidence to collect before acceptance

1. Start one child while the parent is editing an independent target. Show a parent operation finishing
   while the child is live. Exercise explicit waiting for a true dependency and prove it leaves the
   operator able to answer the child.
2. Address a child from both operator and parent while its model is streaming and while it is waiting for
   information. Check ordered safe delivery, an answer to the correct request, and refusal of a model
   reply, copied text, or stale response as operator approval.
3. Inject a disconnect and configured cap after real child progress. Reopen and continue only from an
   eligible durable boundary, keep earlier usage and results, and demonstrate that an ambiguous tool
   effect is not repeated. Exercise a workflow gate, eligible resume and distinct linked rerun.
4. Crash around launch and around completion delivery. Show one logical child per admitted launch and
   a single effective result in the parent after reattachment. Exercise cancellation racing completion,
   reopening with pending messages or approvals, and expiry with no remaining authorized action.
5. Run one-off work in a clean project and verify the project catalog is unchanged. Reopen and recover
   from private state. Prove explicit promotion writes a reviewed artifact, and cleanup preserves every
   retained checkpoint and pending delivery it still references.
