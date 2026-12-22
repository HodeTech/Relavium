# ADR-0026: Session export to workflow YAML — the chat-to-workflow continuum

- **Status**: Accepted
- **Date**: 2026-06-05
- **Related**: [0024-agent-first-entry-point-agentsession.md](0024-agent-first-entry-point-agentsession.md), [0008-local-first-phase-1-cloud-phase-2.md](0008-local-first-phase-1-cloud-phase-2.md), [0009-git-native-workflow-yaml.md](0009-git-native-workflow-yaml.md), [../reference/contracts/agent-session-spec.md](../reference/contracts/agent-session-spec.md), [../reference/contracts/workflow-yaml-spec.md](../reference/contracts/workflow-yaml-spec.md)

> **Amended 2026-09-14 by [ADR-0095](0095-what-an-agent-session-remembers-across-turns.md) §3 — a refinement, not a reversal.**
> The export now reflects the flow that happened, and still carries no tool content:
>
> - the `tools` union is filled from the persisted, resolved tool names;
> - `metadata.relaviumExport.messages` carries structural tool rows — names, engine-assigned ids and sizes — with no
>   argument and no result;
> - a completed turn with empty final text is exported.
>
> ADR-0095 is **Accepted** as of 2026-09-14 with its implementation staged for `W7`.

> **Corrected 2026-09-18 (the `W7` pre-implementation review).** The list above omits one field the structural rows
> carry: **whether each tool call errored**. It is part of what ADR-0095 §1 records, and the export copies the rows
> as stored. The exact shape — the fields, the size unit, the outcome vocabulary and the engine id form — is defined
> in [database-schema.md](../reference/shared-core/database-schema.md) and
> [sse-event-schema.md](../reference/contracts/sse-event-schema.md) when `W7` lands, because the export makes it a
> committed-file contract.

## Context

The agent-first pivot ([ADR-0024](0024-agent-first-entry-point-agentsession.md)) makes a chat
`AgentSession` a first-class entry point. The pivot's strategic value is the **continuum**: a
throwaway conversation in any other tool stays throwaway, but in Relavium a high-value session can
**graduate** into a reusable, git-committable, CI-runnable workflow. That graduation needs a defined
export. The question is what the exported `.relavium.yaml` actually contains — and how much fidelity
to promise — without over-claiming an automatic "conversation → optimal DAG" compiler we cannot
honestly deliver.

## Decision

**An `AgentSession` can be explicitly exported to a `.relavium.yaml` workflow, producing a
human-reviewed scaffold — a linear chain of agent nodes plus the full conversation preserved as YAML
metadata — never an auto-inferred parallel/conditional/looping graph.**

- The export reconstructs the session's agent turns as a **linear sequence of `agent` nodes** in the
  order they occurred, carrying the agent binding, the resolved prompts, and the tools that were
  used.
- The **complete transcript is preserved in the workflow's durable `metadata` field** (a schema field that survives parse → serialize, not fragile comments) so the authored file is
  self-documenting and the human can see exactly what the agent did.
- Export is an **explicit, user-initiated action presented for review before commit** — it is never
  silent and never auto-commits. It produces a *starting scaffold* the author then refines on the
  canvas (adding parallelism, conditions, gates).
- The export **produces** the format owned by
  [workflow-yaml-spec.md](../reference/contracts/workflow-yaml-spec.md); it does **not** redefine it.
  The export contract (what maps to what) has its single home in
  [agent-session-spec.md](../reference/contracts/agent-session-spec.md).

Considered: **(A)** best-effort DAG reconstruction (infer parallel/conditional structure from the
tool-call sequence) — *rejected for v1*: brittle, surprising, and over-promises; a wrong graph is
worse than an honest linear one. **(B)** a single orchestrator node that replays the transcript —
*rejected*: faithful but opaque and not a "designed" graph the user can evolve. **(C)** transcript as
comments only, no nodes — *rejected*: makes the user rebuild everything. **(D, chosen)** the
linear-chain-plus-transcript hybrid with mandatory review, positioned in the product as a
**"scaffold"**, not a finished workflow. Because the output is git-native YAML
([ADR-0009](0009-git-native-workflow-yaml.md)) it is reviewable and diffable like any authored
workflow, and the whole flow stays local-first ([ADR-0008](0008-local-first-phase-1-cloud-phase-2.md)).

## Consequences

### Positive

- Closes the continuum loop with an honest, predictable artifact users can read and trust.
- Reuses the existing YAML contract and review/commit flow — no new authored format.
- Sets a clean forward path: richer reconstruction (parallel/condition inference) can be a later,
  opt-in enhancement without changing the v1 promise.

### Negative

- The scaffold is linear; users who chatted through inherently parallel work must add the structure
  themselves on the canvas (mitigated by positioning it as a scaffold + the preserved transcript).
- The transcript-as-metadata must obey the secret rules — a `secret`-typed value must never be
  serialized into the exported file ([ADR-0029](0029-tool-policy-hardening.md) forbids secret
  interpolation into agent text in the first place).

### W7 implementation landing — 2026-10-10

The approved W7 implementation and scoped independent reviews are complete. Final whole-wave
acceptance, per-item causal evidence, canonical landing checks and approved residuals are joined in
the [W7 closing register](../roadmap/phases/phase-2.6.5-core-reliability-remediation.md#w7-closing-register--2026-10-10).
This dated note preserves the earlier decision and status history; W8 and the phase remain open.

### Wave 2 export refinement — 2026-10-12

The approved Wave 2 plan refines title-derived scaffold identifiers with deterministic
ASCII normalisation and a bounded session-identity fallback, and adds a value-free
continuity/review notice on both CLI export surfaces. The exact mapping and retained
content limits live in [the session contract](../reference/contracts/agent-session-spec.md#export-to-workflow);
[CLI commands](../reference/cli/commands.md#relavium-chat-export) owns output behaviour.
This does not reconstruct omitted working context, alter the archive or add raw tool
content. Implementation is staged in Step 5; independent acceptance remains required.

### Wave 2 live notice delivery correction — 2026-10-12

The second implementation review reproduced a live export warning written to raw
stderr but absent from the actual full-screen transcript and Ink frames. Live
exports now use the existing interactive-aware notice channel shared by standalone
chat and Home; plain/JSON drivers and the standalone export command retain stderr.
The [CLI output contract](../reference/cli/commands.md#relavium-chat-export) owns
the exact delivery behaviour. A real renderer regression and independent routing
removal control are required; this correction does not itself record acceptance.


### Wave 2 implementation landing — 2026-10-13

The applicable Wave 2 implementation is accepted on `development`. The
[closing register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-2-closing-register--2026-10-13)
joins the per-item disposition, two NEW clean complete whole-wave review rounds,
security sittings, exact-source gates and preserved limits. Earlier dated pending
checkpoints remain historical. This landing does not claim a merge, future header
activation, full M/N lifecycle or removal of approved residuals.


### Wave 2 merge landing — 2026-10-15

The applicable Wave 2 implementation and maintainer corrections merged to `main`
as PR #94 (`ab08209e`). The [merge checkpoint](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-2-merge-checkpoint--2026-10-15)
joins final reviewed source `4cdfe011`, review scopes, execution evidence and preserved
limits. Earlier pending/unmerged notes are historical; this landing adds no decision,
future feature, deferral or claim of merge-commit execution.

> Refined 2026-12-18 by [ADR-0245](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md). Only a person's separable instruction can become a workflow step. The same origin rules apply to embedded history and inherited grants.
