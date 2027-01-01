# ADR-0284: Review generated work and join independent children

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [Generated work and siblings](../roadmap/phases/phase-2.6-conversational-authoring.md#26o--on-the-fly-generation--parallel-orchestration-highest-risk), [invocation data](0060-session-ctx-prompt-interpolation.md), [private drafts](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md), [admission profiles](0196-qualify-marked-workflow-admission-by-run-profile.md), [ephemeral specialists](0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md), [delegation](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [group delivery](0281-reserve-read-only-work-through-verification.md), [child ownership](0282-review-child-work-and-retain-eligible-results.md)

## Context

A release review can need two independent opinions and a later synthesis.
Waiting for both after each assignment would idle one worker. Waiting
for the first reply and treating the group as finished could hide a
missing opinion. Failure, a new assignment under the same worker id and
a question for the operator all change what the caller can rely on.

An operator can also need a specialist or a complete workflow that is
absent from the catalog. A generated prompt can repeat instructions from
a document, tool result or fetched page. Even a valid definition can
ask a model to transmit data elsewhere, invoke a tool or turn an
unverified result into an instruction. Saving it to the project would
give that request a lifetime beyond the original conversation.

## Decision

Keep independent work under its original chat, workflow and accounting
owners. Use the existing [authoring and validation path](0058-relavium-authoring-package-and-conversational-authoring.md)
and the [private run contract](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md)
for a person asking to prepare and run a one-off definition.
Use a suitable existing catalog entry first when selecting a specialist
for an assignment. Preserve the separate [ephemeral worker](0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md)
and [inline workflow](0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md)
profiles. No new model-facing launch or publication tool follows.

### Generated definitions

Only the person can supply the exact isolated authoring request or
choose a pasted definition for validation. Keep foreground preparation
independent of a model turn. Preserve any prior draft on interruption.
Use the [qualified drafting connection](0209-chat-drafting-can-use-a-qualified-catalog-connection.md)
and existing auxiliary reservations. Permit one request and at most
one correction, each without retry or fallback. Preserve [literal drafting](0197-explicit-chat-drafting-does-not-need-a-choice-popup.md)
and [sample testing](0198-reviewed-text-drafts-can-be-tested-with-supplied-samples.md).
Do not send history, project context, tool results, attachments,
credentials or implicit instructions to the generator. Cancel or retire
generation with its owner. Reject late delivery into another draft slot.

Treat generated prompts, descriptions and examples as untrusted
content through every edit, transfer and read. A generated instruction
may guide only the isolated model invocation for which the person
reviewed it. Keep it outside host policy, the parent's instructions,
grants, approvals, Notes and later tasks. A model's proposed specialist
role remains bounded labelled data under ADR-0201. A proposed agent
cannot grant itself a tool, recipient or permission. For a reviewed standalone agent, retain the authored
literal separately from invocation and derived values. The latter
enter only the labelled user role under ADR-0060. Apply the full
agent or workflow validator, then the selected producer policy. The
effective grant is bounded by the current parent, mode, generated
policy, reviewed ceiling and destination. Reject wider declarations.
Require explicit empty tool grants for private text agents, including
every embedded agent. Check the entire graph after resolution. Refuse
secret slots, secret references, recognized credentials, file inputs
and outputs, external definitions, nested calls, code, command execution,
MCP, media, arbitrary endpoints and implicit access to project data.
A recognized-secret check cannot establish that ordinary prose is
safe to share. Show the actual selected data and recipients for review.

Require an attended review separate from generation, sample evaluation,
saving and any decision inside a run. Show the complete effective
definition, purpose, workspace, destination, inputs, selected routes and
effort, potential charges, effective grants and retention. Bind the
review to that exact invocation and one owner. Refuse a missing or
stale binding. Recheck enabled mode, host authority, content, workspace
and every route including fallback before first dispatch and at use.
Private execution requires current verified official text routes.
Generated private drafts stay on the selected deployment. A separately
reviewed pasted candidate can use eligible workflow fallback routes. No automatic approval
in Auto. Keep Plan limited to its existing in-memory preparation.
Editing creates a fresh candidate. An operator restart needs new consent. An already reviewed
workflow retry, fallback or continuation remains subject to its
original limits and fresh authorization checks. Use the existing launch owners as follows.

Reserve one user activity per originating chat across private agents
and hosted workflows. A second confirmation cannot duplicate a start.
This activity does not occupy a delegated worker slot. Account for
physical requests under the existing route limits.

- A one-shot private agent runs in a separate tool-free `AgentSession`
  with only the reviewed task and permitted named plaintext inputs.
  No chat history, continuation, delegation or durable child transcript.
  Give each attempt a durable, distinct operation identity in the
  originating chat's usage ledger. Reserve under both its reviewed
  USD ceiling and the current session spend owner before sending.
  Refuse an unbounded price or missing reservation. Bind the price
  and recipient to that operation. Settle once on the root ledger
  without also posting worker usage. Preserve pending and uncertain
  charges on cancellation, result loss and reopen. Stop the session
  at settlement. Keep its reviewed definition in private custody for
  the life of the operation. Retaining a draft or result needs its own
  action.
- A temporary workflow uses the [version 2 text and data profile](0196-qualify-marked-workflow-admission-by-run-profile.md)
  under the ordinary workflow host. Preserve its distinct concurrency
  boundary, budget, workflow gates, original deadlines and failure
  policy. Associate exact private material with the run and originating
  chat before dispatch. Use the original authority binding and frozen
  definition on recovery. Only the verified host can reattach and
  resolve the current question. Keep blocked work available for
  explicit recovery or abandonment. A temporary definition stays
  private until the last dependency is released. Preserve historical
  runs, protected markers and refusal by earlier readers.

Keep this work independent of the parent turn. A launch is a visible
operator action in a live, attended host. No unattended daemon or
recursive launch. Show the bounded result, partial state, questions,
usage and uncertainty to the originating operator. Only an explicit
reviewed attachment may transfer eligible output to a later model
request as labelled untrusted data. Apply the [origin restrictions](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md)
through retention, compaction and reselection. Check purpose and
recipient again at use. Preserve Plan and cap other modes at Ask for
that exchange. Refuse transfer if these checks cannot be enforced.
Keep the result display outside the chat transcript, automatic
projection and export. A project save requires its own
scope check, target review and publication. Preserve provenance after
copy or import.

### Waiting for siblings

Keep the existing [delegation status and control](../reference/contracts/delegation-io.md#status-and-control)
limits and the [worker ceiling](0202-delegation-limits-and-budgets-are-operator-controls.md).
A launch returns its own identity. A parent can do unrelated work or
wait for an explicit set of immediate children. Freeze each assignment
revision for the wait. Preserve first occurrence order, return one
slot per distinct requested id and keep a missing or changed position
in place. Count the input list before deduplication. Join until all
selected assignments settle, the bounded wait expires or the caller leaves. A failed or
cancelled member settles its own position. Other eligible siblings
continue. A question remains pending. Return each member's actual
status and eligible result independently. Preserve expired, missing,
withdrawn, superseded and uncertain outcomes as gaps. Check authority
again before returning data. A changed assignment cannot satisfy an
earlier wait.

Waiting occupies no provider request permit. A wait timeout ends the
wait. It never cancels a worker, renews a grant or starts a retry.
Interrupting the parent wait ends its observation without consuming
the answer. Branch stop and host closure retain their existing
[scope](0282-review-child-work-and-retain-eligible-results.md).
The ordinary bounded status read retains its existing timeout.
A coordinated dependency wait yields the parent turn on a new or
already pending question. Service the existing immediate-parent relay
before waiting again. Only the exact current question revision can
receive an answer. Coalesce unrelated notifications, keep both
questions available when they arrive together and let other eligible
work continue. Both hosts must preserve the composer and a visible
leave-wait control. Leaving ends the dependent observation. It does
not stop the selected workers. Revalidate revisions and use only the
remaining original deadline when returning to that wait. Preserve completed
siblings through the applicable return window and reconcile accepted
usage even if the consumer has left.

For a required dependency, admit the consumer only when every required
current result is usable. A status snapshot, a truncated report and
a settled process cannot prove that condition. Preserve ordinary model
read semantics. A group needs its own evidence of authorized capture,
delivery, actual use and coverage under [ADR-0281](0281-reserve-read-only-work-through-verification.md).
A partial result requires an explicit policy and visible omissions.
Failure never grants a replacement, retry or automatic partial agreement.

### Qualification

Before activation, require a dedicated generation security sitting
covering untrusted instructions and provenance, the grant intersection,
secret exclusion, effective route, private custody, reader compatibility,
result projection and every producer boundary. Apply the cumulative
[per-producer qualification](0196-qualify-marked-workflow-admission-by-run-profile.md)
including version 2 startup and outbox checks after lease expiry with
an immutable predecessor, an already open connection and a fresh one.
Prove forward refusal by the actual v2 reader. Record the minimum
qualifying build, custody and disclosure evidence and a practicable
rollback with outstanding holds. Measure initial validity,
bounded corrections, accepted definitions, refused effects, time to
review and generation charges on a representative corpus of agents
and graphs. Publish denominators and first-pass and corrected yields.
Set the interactive threshold before measuring review-ready latency.
Exclude time spent reading the review. Verify that invalid
material never starts. Exercise independent agent and workflow results,
a same-run gate resume after host restart and a clean project catalog
in both interactive hosts.
Keep scripted, real-provider, packaged and operator evidence distinct.
Require the dedicated generation sitting and evidence of sibling
overlap, waits, question relay, interruption and partial failures
before connecting any group, including a catalog-only group. Existing worker counts alone cannot establish readiness.

## Consequences

### Positive

A missing specialist can be tried without publishing it. A caller can
wait for related opinions without suppressing independent progress.
Reviewers can distinguish each charge, delivery and gap.

### Negative

An operator has to review a fresh launch and may have to restore the
original workspace before continuing. Private state uses local storage.
Show the exact recovery choices and retention terms. A tool-free model
cannot investigate the project on its own. Use the separately authorized
read-only worker path for that work.
