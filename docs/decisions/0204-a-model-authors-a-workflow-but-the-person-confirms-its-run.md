# ADR-0204: A model authors and requests a workflow, and the person confirms its run

- **Status:** Accepted
- **Date:** 2026-12-06
- **Deciders:** maintainer, implementation review
- **Related:** [ADR-0058](0058-relavium-authoring-package-and-conversational-authoring.md), [ADR-0060](0060-workflow-context-variables-and-taint-propagation.md), [ADR-0139](0139-a-workflow-run-is-hosted-inside-the-home.md), [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md), [ADR-0200](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md), [ADR-0203](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md)

## Context

The CLI could author a workflow only through `/author` / `/create`, and run it only through the Home's `/run` or the
standalone launch. The main chat model could not create a workflow or ask for one to run, even though it can already
delegate read-only work. The 2.6.O plan describes on-the-fly generation and execution, but its own gate says generated
execution needs a dedicated security review; 2.6.P (the authored `subworkflow` node and `schema_version` 1.1) is a
separate composition surface. Neither is implemented here.

The gap is real: a person who asks the agent to "make a review workflow and run it" has to leave the conversation,
re-type the request into `/author`, review the generated draft, save it, then type `/run` and fill the same inputs. The
agent cannot even honestly say it created the file.

## Decision

Two model-facing tools, offered only on an interactive chat that already wired the delegation host (so never on a
delegated worker, a headless run or a workflow node):

- **`author_workflow { slug, yaml }`** is a reviewed **write**. The model supplies the complete strict YAML. The host
  parses it with the same authoring parser, validates it with `validateGeneratedArtifact` (read-only project tools
  only, no secrets, no MCP servers, manual trigger, text output only, direct data references, sandboxed project
  scope), and publishes it through the same reviewed, no-overwrite destination a generated draft uses. The approval
  card is the engine's ordinary `fs_write` card, naming the destination. A policy or parse failure is a typed,
  secret-free refusal returned to the model; nothing is written. An existing file is never overwritten.
- **`run_workflow { workflow }`** is a **request, not an execution**. It takes a catalog slug, never a path, and
  enqueues the request. The chat host drains the queue **after the turn** and opens the ordinary launch view. That
  view owns the keyboard, displays the workflow, asks for any declared inputs and secret slots, and takes the normal
  confirmation. The model cannot start a run by itself, cannot supply a secret value, and cannot name a file.
  A host that wires no launch view refuses the request instead of leaving it pending.

The model's tool result says the run is queued and that the launch view must confirm it. The assistant must not claim a
workflow ran before that confirmation. The workflow tools are not part of the delegated-worker grant, so nesting can
never acquire authoring or launch authority.

**Not decided here.** This ADR does not implement the `subworkflow` node, `schema_version` 1.1, dynamic
`invoke_workflow` from a workflow agent node (D57 remains deferred), model-generated execution without an operator
confirmation, or a durable child/workflow-run lineage. The generated-execution security review of 2.6.O remains the
gate for anything that removes the confirmation.

## Consequences

### Positive

- The main agent can turn a conversational request into a real, validated, git-committable workflow file, and can ask
  for its run without the person retyping the work.
- The write stays inside the existing reviewed-write and approval floor; the run stays inside the existing launch
  flow, with its inputs, secrets, source digest and confirmation.
- The generated policy bounds the artifact to read-only project tools, so a poisoned model output cannot make the
  saved workflow write, run commands, reach the network or connect MCP.

### Negative

- The approval card for `author_workflow` names the destination, not the whole YAML; the generated policy is the
  content bound and the person reviews the saved file with `/workflows`. That is weaker than the `/author` review
  page, and is the reason unconfirmed execution is not part of this decision.
- A run still needs the person's confirmation, so "the agent executed it" means "the agent prepared and requested it,
  and the person confirmed the launch". The tool result and the prompt say so.
- The workflow is a project file, so deleting or changing it is an ordinary reviewed filesystem action; there is no
  private draft or one-off run artifact in this increment.
