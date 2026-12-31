# ADR-0201: An ephemeral specialist is a reviewed, clamped definition

- **Status**: Accepted, partially superseded by [ADR-0240](0240-select-live-models-for-specialists-and-workflow-nodes.md) for mandatory route and effort inheritance in planned MVP-12 selection, amended 2026-12-06 by [ADR-0202](0202-delegation-limits-and-budgets-are-operator-controls.md) and [ADR-0203](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md)
- **Date**: 2026-12-05
- **Amended**: 2026-12-06 — the role now travels in the first user message as labelled data (never the child's
  system prompt), and the grant is the read-only floor plus child delegation tools when depth remains and a
  relayed `ask_user` when the host wires one. The no-approval/no-write boundary stands.
- **Related**: [ADR-0240](0240-select-live-models-for-specialists-and-workflow-nodes.md) (partial replacement, 2026-12-17), [ADR-0060](0060-session-ctx-prompt-interpolation.md), [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md), [ADR-0200](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md)

## Context

2.6.O's highest-risk surface is **model-generated and executed agents**. Untrusted content in the parent's
context (a tool result, a fetched page, a file) can steer a model to generate an agent whose system prompt
becomes a persistent instruction surface, and whose tool grant or model route could exceed what the person
authorized. Free-form generated YAML makes schema validity the only gate, and schema validity is not
containment. The dedicated 2.6.O security review remains the ship gate for the full capability.

The product still needs the common half now: the main model should be able to say "review this change for
data-loss risks and for test coverage" and get two focused workers without first authoring two YAML files.
The worker's *job* is model-chosen; its *authority* must not be.

## Decision

An **ephemeral specialist** is a structured, host-built definition, not model-generated YAML:

- `delegate_task` accepts `{ name, role?, task, context?, files?, tools? }`. The host builds the
  `AgentDefinition` itself, runs it through the strict parser and the same agent ceilings a saved agent faces,
  and starts it through [ADR-0200](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md)'s child
  lifecycle.
- **Route is inherited.** The specialist uses the parent session's verified provider and model. The model cannot
  choose a route, a fallback chain, an MCP server, a secret, a `base_url` or a temperature/effort knob.
- **Tools are a request, not a grant.** The requested ids are intersected with the parent's offered tools and
  the read-only floor. Anything else is omitted and named in the launch note. The child cannot ask, approve,
  write, execute, egress or delegate.
- **The role is bounded data.** It is capped at 4,000 characters, refused when it contains recognized
  credential-shaped text, and placed after a fixed preamble that restates the read-only/no-ask/no-delegation
  rules. The task and context travel as user-role data. A malicious role can still mislead the worker's
  reasoning, but it cannot change its authority or reach a new effect; the result is framed as untrusted data to
  the parent.
- **Saving is explicit and reviewed.** The model is instructed to ask the user before `save_agent`. The call is
  an `fs_write`-governed tool, so the operator's approval card is the consent. The project catalog accepts the
  canonical definition through the confined authored write (never overwriting). The personal library accepts
  only a tool-free generated definition revalidated by `preparePrivateDraft`; a tool-using specialist belongs in
  the project where its grant is visible.
- **No generated workflow.** A one-off workflow generated from model text is not admitted by this increment.
  The Home's `/run` remains the reviewed, operator-confirmed workflow path.

Considered alternatives: free-form generated YAML parsed per launch (rejected: the prompt itself becomes an
unreviewed executable artifact and validity is not containment), a fixed built-in "worker" with only a task
string (rejected: it cannot express the focus that makes parallel review useful), and saving automatically to
the project (rejected: an unattended catalog write is a change the person did not review).

## Consequences

### Positive

- The model can specialize a worker without handing it a new authority surface; the dangerous parts of 2.6.O
  (route, tools, secrets, recursion, generated YAML) are removed rather than validated after the fact.
- A useful specialist can be promoted to a real project or library agent through the paths the person already
  trusts, with its definition visible before it is reused.

### Negative

- The model cannot generate an entirely new agent shape (a custom output schema, a different provider, an MCP
  server or a workflow DAG); the full 2.6.O capability still needs its ADR and dedicated security review.
- The structured spec is less expressive than YAML, and the parent's route/tool offer bounds what a worker can
  do. A task that needs a grant the parent does not hold is refused or narrowed, not escalated.
- The personal library's tool-free ceiling means most useful specialists can only be saved to the project.

### Review correction — 2026-12-06

The destination-only ordinary write approval cannot establish that an operator saw a specialist's complete
definition. Until there is a separate operator-owned definition review, the model's persistent-save tool
requires a human gate (not furnished by chat) and declares a tier-3 effect. An acting mode or an earlier
model reply does not authorize persistence. See [delegation-io.md](../reference/contracts/delegation-io.md#saving-a-specialist).

> Amended 2027-01-01: [ADR-0300](0300-bound-a-direct-reader-and-explain-a-rejected-reply.md) adds an optional single-read restriction to a temporary assignment. It can only narrow the live grant.
