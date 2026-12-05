# ADR-0060: Session `{{ctx.*}}` prompt interpolation

- **Status**: Accepted 2026-12-05
- **Date**: 2026-06-28
- **Related**: [ADR-0024](0024-agent-first-entry-point-agentsession.md), [ADR-0027](0027-expression-sandbox.md), [ADR-0058](0058-relavium-authoring-package-and-conversational-authoring.md), [ADR-0059](0059-cli-mid-session-model-reseat.md), [ADR-0081](0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md), [ADR-0113](0113-secret-derived-context-keeps-provenance-at-public-sinks.md), [ADR-0149](0149-the-model-request-has-a-labelled-context-region.md), [MVP-6 plan](../roadmap/phases/mvp-6.md), [2.6.D](../roadmap/phases/phase-2.6-conversational-authoring.md#26d--session-ctx-prompt-interpolation), [agent YAML](../reference/contracts/agent-yaml-spec.md#session-context-literals), [session contract](../reference/contracts/agent-session-spec.md#session-context), [CLI commands](../reference/cli/commands.md#relavium-agent-run).
- **Extends**: ADR-0081’s authored constructor and ADR-0149’s explicit invocation-data projection.

> Revised 2026-12-05. A security design review of the session-prompt provenance path is mandatory before acceptance. A separate implementation security sitting is required for the new projections.

## Context

Agent sessions currently pass their authored system prompt through the branded constructor
and preserve its text. `relavium agent run --input name=value` is reserved and rejected.
The workflow engine already parses template references and limits where derived or secret
data may be used. Session context needs a boundary between literals authored with the agent
and data supplied at invocation. The boundary must also hold across tool rounds, provider
fallback, chat reseat, resume and export.

## Decision

**Allow a definition to opt in to session-system interpolation using its own literal
`session_context` entries. Deliver one-shot `--input` entries to the model in the labelled
user-role context region.**

- Extend the existing authored-system constructor from [ADR-0081](0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md)
  for an agent session. Its input is the admitted agent snapshot. The only expandable references
  are direct `{{ctx.name}}` lookups of that snapshot's declared string literals. Reuse the
  engine's template grammar, check the restricted references at authored admission and
  enforce the restriction at construction. Resolve the literals once against an owned view
  and charge the expanded prompt to the normal context budget. Allow no filters, nested
  path access, environment lookup, file resolution or evaluation. Expand one pass only.
  Diagnostics name the field and reason with no values or source excerpts.
- Presence of `session_context` opts the standalone agent into this grammar for session
  use. Agents without it keep the existing literal prompt, including text that uses braces
  to teach another template language. See the [agent YAML field contract](../reference/contracts/agent-yaml-spec.md#session-context-literals). The same agent retains workflow system-prompt
  semantics when used in a workflow. A conversation export projects the authored session
  prompt into the scaffold; it does not copy ephemeral invocation inputs. Use the frozen
  agent snapshot when reseating or resuming. The LLM provider seam is unchanged.
- Treat entries from `--input`, legacy flat `SessionContext.variables` and caller context
  as untrusted invocation data. Represent provenance by entry in the engine-owned projection.
  The two sources enter through separate inputs. A caller or stored event cannot mark a
  value system-eligible. Derived or merged values inherit untrusted provenance whenever
  any source is untrusted. Keep these entries out of system construction, persisted
  session context, event and machine-output projections, and session export. Historical
  records remain readable. Old persisted values are never replayed as input on resume.
  Explicit, newly supplied input enters the bounded user-role request projection, using
  the carrier from [ADR-0149](0149-the-model-request-has-a-labelled-context-region.md)
  delivered by [MVP-5 U1](../roadmap/phases/mvp-5/unit-1-request-foundation.md). The explicit
  invocation entries accompany the current user message even under `memory: none`.
  Repository-context capture stays off in `agent run`; no instructions, rules, skills,
  Notes, date, environment or context-loaded event is enabled by this decision.
- `agent run` will continue taking the task from stdin and will accept repeated `--input name=value`
  for accompanying plaintext. Split at the first equals sign. Reject invalid names,
  duplicates, collisions with authored literals and over-budget input before provider or
  MCP effects. Keep the prompt on stdin literal. Neither the session input channel nor
  the authored template resolver obtains secrets from keys, environment or workflow
  secret bindings. The command's help explains where plaintext is sent and that command
  arguments are visible to the host. Existing no-TTY effect policy still governs the run.

Considered assigning every value the same context namespace at system construction. Separating
the admitted literal source from invocation data makes the authority check enforceable by
construction. Considered leaving the system prompt entirely verbatim. Authored literal substitution is useful
for reusable session profiles. Considered a CLI string replacement. The engine owns the
source and the provider role boundary. Considered interpolating every existing prompt and stdin payload. Opt-in
preserves authored brace examples, and a labelled user-role projection preserves the supplied
stdin task and makes attached data explicit.

## Consequences

### Positive

- Authored literals are deterministic and prompts stay compatible across provider changes.
- One-shot agents can receive named inputs without promoting them into the system role
  or putting them in the CLI's persisted context or diagnostic stream.

### Negative

- A session template has a narrower grammar than workflow node input templates. Errors
  point to `system_prompt` or `session_context` and link to the applicable contract.
- The model may quote submitted plaintext or use it in its answer. Public diagnostics and
  output are tested separately from model content. A separate security review covers each
  ingress and projection before acceptance.


> Amended 2026-12-05: [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md) distinguishes display-only host results from explicitly attached untrusted user-role data. Attachment content is not operator instruction or review/Notes evidence; historical named invocation behavior remains unchanged.
