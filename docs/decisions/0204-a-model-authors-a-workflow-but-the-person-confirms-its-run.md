# ADR-0204: A model-authored workflow runs inline read-only, or as a saved run the person confirms

- **Status**: Accepted
- **Date**: 2026-12-06
- **Deciders:** maintainer, implementation review
- **Related:** [ADR-0058](0058-relavium-authoring-package-and-conversational-authoring.md), [ADR-0060](0060-session-ctx-prompt-interpolation.md), [ADR-0139](0139-a-workflow-run-is-hosted-inside-the-home.md), [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md), [ADR-0200](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md), [ADR-0203](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md)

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

Two model-facing tools — `run_workflow` with a saved-slug request form and an inline generated form — offered only
on an interactive chat that already wired the delegation host (so never on a delegated worker, a headless run or a
workflow node):

- **`author_workflow { slug, yaml }`** is a reviewed **write**. The model supplies the complete strict YAML. The host
  parses it with the same authoring parser, validates it with `validateGeneratedArtifact` (read-only project tools
  only, no secrets, no MCP servers, manual trigger, text output only, direct data references, sandboxed project
  scope), and publishes it through the same reviewed, no-overwrite destination a generated draft uses. The approval
  card is the engine's ordinary `fs_write` card, naming the destination. A policy or parse failure is a typed,
  secret-free refusal returned to the model; nothing is written. An existing file is never overwritten.
- **`run_workflow { workflow }`** is a **request, not an execution**. It takes a catalog slug, never a path, and
  enqueues the request. The chat host drains the queue **after the turn** and opens the ordinary launch view. That
  view owns the keyboard, displays the workflow, asks for any declared inputs and secret slots, and takes the normal
  confirmation. The model cannot start a saved run by itself, cannot supply a secret value, and cannot name a file.
  A host that wires no launch view refuses the request instead of leaving it pending.
- **`run_workflow { yaml, inputs? }`** is an **inline generated run**: it writes nothing and has no launch view. The
  host parses the document with the same authoring parser, validates it through the same generated policy, clamps
  every requested grant to the read-only tools the chat itself offers, and refuses a `human_gate`, a secret, an MCP
  server, an output write and an effectful policy before an engine exists. It then runs the document inside the
  parent turn on a `chat-read-only` host (filesystem read/list and the pre-approved read-only `git_status`; no write,
  model command, egress or OS arm) and returns its output nodes, node summary, spend, tokens and duration to the
  model. A second run in the same turn is admitted against the parent's realized spend plus conservative
  commitments. The form is a foreground action bounded by the run's wall clock (default 15 minutes, capped at 30).
  When a budget exists — the workflow declares a cap or the parent chat has a positive cap — it is a `fail` budget
  derived from those caps, and an unpriced model is refused rather than silently bypassing it. With neither cap, no
  budget is installed and the unpriced model is not refused; the wall clock still bounds the run. A parent-turn abort
  cancels the engine.

The model's tool result for the saved-slug form says the run is queued and that the launch view must confirm it; the
assistant must not claim that workflow ran before that confirmation. The inline form needs no launch confirmation
because it saves nothing and has no input/secret surface of its own: its safety is the generated read-only policy
plus the read-only host, and its whole interaction is the model's tool call inside the turn. Its status, node
summary and bounded output are operator-readable in `/activity`; the store keeps the newest eight inline runs, so a
ninth removes the oldest settled run's summary and output even while the chat remains open. It creates no project
file, catalog entry or durable run record beyond the parent session's cost ledger. The workflow tools are not part of the
delegated-worker grant, so nesting can never acquire authoring or launch authority.

**Not decided here.** This ADR does not implement the `subworkflow` node, `schema_version` 1.1, dynamic
`invoke_workflow` from a workflow agent node (D57 remains deferred), or a durable child/workflow-run lineage. The
generated-execution security review of 2.6.O remains the gate before inline generated execution is treated as
settled; this ADR fixes its current boundary, not a wider removal of confirmations.

## Consequences

### Positive

- The main agent can turn a conversational request into a real, validated, git-committable workflow file, and can ask
  for its run without the person retyping the work.
- The write stays inside the existing reviewed-write and approval floor; a saved-slug run stays inside the existing
  launch flow, with its inputs, secrets, source digest and confirmation. The inline form gives the model a bounded,
  read-only proof of the workflow in the same turn.
- The generated policy bounds the artifact to read-only project tools, so a poisoned model output cannot make a saved
  workflow — or an inline run — write, run commands, reach the network or connect MCP.

### Negative

- The approval card for `author_workflow` names the destination, not the whole YAML; the generated policy is the
  content bound and the person reviews the saved file with `/workflows`. That is weaker than the `/author` review
  page, and it is why the saved-slug form keeps its independent launch confirmation.
- A saved-slug run still needs the person's confirmation, so "the agent executed it" means "the agent prepared and
  requested it, and the person confirmed the launch". The tool result and the prompt say so.
- An inline run has no durable run record of its own: `/activity` keeps its node summary and bounded output for the
  newest eight runs (a ninth drops the oldest settled one), and its spend lives in the parent session's ledger.
- A saved workflow is a project file, so deleting or changing it is an ordinary reviewed filesystem action; there is
  no private draft or one-off run artifact in this increment.

> **Implementation note (2026-12-06).** The inline form's generated policy and `chat-read-only` host are independent
> guards: the policy refuses an effectful grant, secret, MCP server, output `save_to`, effectful `workflow.tools`
> block and human gate; the host cannot write, run a model command, reach the network or the OS clipboard even if a
> future policy gap allowed a grant. Its grants are also clamped to the read-only tools the parent chat itself offers.
> The run has an absolute wall clock (default 15 minutes, capped at 30). When a budget exists — the workflow declares
> a cap or the parent chat has a positive cap — it is a `fail` budget derived from those caps, an unpriced model is
> refused, and no budget is installed when neither cap is set, so the unpriced model is not refused then. A parent-turn
> abort cancels the engine through the run handle. Its status, node summary and bounded output are operator-readable
> in `/activity`, which keeps the newest eight inline runs; it has no separate transcript surface and is never part of
> `delegation_status`. Realized spend is recorded per egress in the parent session's durable ledger and folded into
> the parent governor; a conservative commitment is written through the parent's own ADR-0074 writer. The next parent
> egress and a resume both see them. The independent 2.6.O security sitting remains owed.

> Amended 2026-12-20: aligned the status and date labels with the ADR template. The record date and decision are unchanged.
