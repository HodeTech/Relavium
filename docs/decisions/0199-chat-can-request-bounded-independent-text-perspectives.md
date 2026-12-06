# ADR-0199: Chat can request bounded independent text perspectives

- **Status**: Accepted
- **Date**: 2026-12-05
- **Related**: [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md), [ADR-0198](0198-reviewed-text-drafts-can-be-tested-with-supplied-samples.md), [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md), [ADR-0081](0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md).

## Context

An operator asked for independent reviews of a commit; ordinary chat performed
one review from two perspectives instead. This is a symptom of a general
experience gap, not a reason to introduce a commit-specific feature. The
maintainer requested a natural conversational experience and delegated the
product decisions for this increment. General model-directed child sessions
with inherited tools, external targets, command execution, arbitrary generated
worker instructions and recursive workflow launches remain out of scope.

## Decision

Give the built-in interactive Auto chat one narrow, model-selectable **text
perspectives** capability. It is useful for supplied documentation, plans,
requirements, feedback, small data descriptions and ordinary prose. It is not
an AgentSession spawn API, a workflow executor or a security-testing system.
The operator's existing ordinary chat can still conduct a defensive code
review using its existing permissions; it must not claim independent agents
were started unless that is actually true.

- One batch per admitted literal user turn, with two or three distinct fixed
  perspectives: summary, clarity, open questions, requirements, organization
  or tradeoffs. The model selects only these enum values. It cannot supply a
  worker prompt, model, target, path, command, tool, attachment or data payload.
  The host captures the current individually submitted user text, not hidden
  context, model-generated instructions, repository data, tool results, Notes,
  attachments, queued groups or prior messages. No implicit data collection.
  Refuse unavailable, oversized or credential-shaped input; never truncate.
- The host offers it only to its verified built-in interactive Auto chat on a
  verified official text route. Explicit Auto selection is required; no new
  permission is inherited by authored agents, workflows, custom endpoints,
  one-shot, headless or Plan. No implicit use of a model other than the selected
  route. Before the first batch, disclose the maximum additional same-model
  requests and the narrow data scope in the chat. No separate modal for each
  perspective. The user can stop the owned turn with Escape.
- Each perspective is a real separate, bounded, single-attempt auxiliary
  model request. Reuse the session's existing exclusion lock, route, budget,
  cost durability, cancellation and tool-free prompt branding. One in-flight
  at a time preserves the shared budget contract. The fixed engine guidance
  limits the scope to harmless text/data assessment; no external actions,
  exploitation, offensive planning, code execution, credentials or further
  tool use. The only dynamic worker input is the literal text plus the closed
  selected perspective, framed as untrusted data. No previous worker output
  or hidden transcript enters the independent request.
- Show content-free progress per perspective, including success/refusal and
  partial completion. Return bounded results to the parent as tool result
  data, not instructions or permission. Never start further independent
  batches in the same turn, retry automatically, treat result text as authority,
  or launch a child/workflow. Unexpected accounting faults propagate; a
  cancelled turn stops further requests. Ordinary chat may summarize the
  results, or ask the user through its existing question tool when needed.
- Preset definitions remain in the explicit library. No generated worker YAML
  or durable child is created by this capability, so no misleading save prompt
  is offered. Existing reviewed authoring, explicit Keep and project launch
  remain separate. This decision does not qualify general delegation, private
  workflow execution, parallel child sessions or background orchestration.

## Consequences

### Positive

- Independent, separately accounted assessments of the same supplied text can
  enrich a normal chat without a special review command or YAML wizard.
- Fixed capability, input and output bounds preserve a narrow operator-owned
  interaction; no new tool authority or external data is delegated.

### Negative

- Calls are sequential under the existing exclusion and budget contract;
  latency and inference cost are visible. The user can cancel the entire turn.
- Workers cannot inspect the project, fetch a PR, run tests, ask questions or
  edit files. Any claim of general autonomous agent execution would be false.
