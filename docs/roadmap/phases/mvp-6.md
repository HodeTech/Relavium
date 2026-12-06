# MVP-6 — Conversational authoring

- **Follow-up**: [Approved authoring/private run and library plan](mvp-6/authoring-from-chat-follow-up.md) — ADR-0194 and ADR-0195, implementation pending.
- **Status**: Complete and merged to `main` through [PR #105](https://github.com/HodeTech/Relavium/pull/105) on 2026-12-06 (merge commit `ee5514136`); the follow-up and the remaining qualification items stay open.
- **Date**: 2026-12-06
- **Evidence**: [Implementation record](mvp-6/implementation-log.md)
- **Related**: [Current roadmap](../current.md#next-work--the-cli-mvp), [ADR-0058](../../decisions/0058-relavium-authoring-package-and-conversational-authoring.md), [ADR-0060](../../decisions/0060-session-ctx-prompt-interpolation.md)

## Outcome

Start a workflow or agent from `/create` in the Home or chat. Describe a workflow in
an authoring chat, review the exact YAML, save it, and launch it through the same
confirmation as `/run`. Use the prompt on stdin and repeatable named data with
`agent run --input`. The same workflow checks apply in the CLI and authoring chat.

The [phase 2.6 scope](phase-2.6-conversational-authoring.md#chat-orchestration-and-the-cli-mvp-boundary)
places child agents, one-off model-initiated runs and their background work presentation in
2.6.N/O. Starter content (MVP-A19) and the session export hint are part of this milestone.

## Document and code review

Baseline `development` at `ed766d0d`. [PR #104](https://github.com/HodeTech/Relavium/pull/104)
merged at `670c2386`. Its merge tree matches its reviewed head. The local commit
`ed766d0d` adds the later background work proposal.

| Source | Verified baseline and disposition |
| --- | --- |
| [2.6.A](phase-2.6-conversational-authoring.md#26a--relaviumauthoring-package-promotion--catalog-aware-pre-flight) and [ADR-0058](../../decisions/0058-relavium-authoring-package-and-conversational-authoring.md) | Authoring's document core lives alongside CLI-specific catalog/path/read/write code. Run separately checks catalog and unwired host arms. Inline model lookup from #88 is fixed by `56a315db`. Preserve that branch, extract the pure core, and activate the still-unwired external-agent resolution and validation. |
| [2.6.B](phase-2.6-conversational-authoring.md#26b--conversational--wizard-authoring-in-the-home), [ADR-0026](../../decisions/0026-session-export-to-workflow.md), [ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) and [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) | The shell wizard gathers raw text. Session export and the launch flow exist. Launch binds the workflow source and file scope. Extend that binding to resolved agents. Give generated YAML its own reviewed save through the shared popup. Preserve the distinction between an authoring draft and the linear transcript export. Stdio consent already belongs to ADR-0084. |
| [2.6.D](phase-2.6-conversational-authoring.md#26d--session-ctx-prompt-interpolation), [ADR-0060](../../decisions/0060-session-ctx-prompt-interpolation.md), [ADR-0081](../../decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md) and [ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md) | The session system constructor uses authored text. Workflow system fields are literal, though the agent reference still describes interpolation generally. The one-shot parser explicitly refuses `--input`. The accepted direction separates authored and invocation data. The user-facing contracts describe the new shape and identify its pending delivery. |
| [CR-64 residuals](../deferred-tasks.md#phase-265-w6-residuals--cr-64-adr-0094-2026-09-02), [workflow YAML](../../reference/contracts/workflow-yaml-spec.md) and [run forms](../../reference/cli/home.md#running-a-workflow-run-mvp-8-step-3-increment-5a-2026-11-23) | Resolve and confirm referenced files on CLI launch, freeze the resolved graph for new resumes, and retain legacy resume admission behavior. Verify the affected residuals against source before closing them. |
| [MVP-11](mvp-11.md) and [MVP-9 readiness](mvp-9.md#readiness-to-start) | Use the existing popup, sheet and key confirmation host. Inject model catalog facts so MVP-9 can provide its new resolver through the same validation boundary. |

The maintainer accepted the revised decisions on 2026-12-05 after the supplied review findings were reconciled and an independent security design review.
The current design review found three trust boundaries worth binding up front:
verified project-relative reads and an immutable launch snapshot, explicit publication
and independent launch consent, and separate provider message roles for invocation data.
The preflight also keeps output-ceiling advice distinct from hard structural rejection.

The pre-implementation baseline passed 225 CLI tests across launch, agent loading,
one-shot execution, create, import and both forms of export. The engine's parser and
catalog suites passed 35 tests. These runs establish the existing behavior on Node 22.

### Security design review

- Authoring accepts workflow data from the model. The validator returns bounded findings
  without raw draft fragments. The model can submit a revised candidate. Only the popup
  can authorize publication of the inspected bytes. Block model authority in the authoring
  turn itself as well as in the workflow it proposes.
- Confirmation uses data from the effective workflow, including resolved agent grants.
  Bind source identity before secrets, key resolution, MCP consent or execution. Keep
  the existing MCP consent and verify that a stored definition preserves the admitted
  graph through run history and resume.
- Prompt construction uses the existing authored brand. Keep the opt-in literal values
  with that source and project one-shot values through the user role. Check the one-shot
  renderer, event context, history and export independently.

This review covers the design. Each affected implementation still needs its separate
security sitting and tests. The maintainer supplied three document reviews on 2026-12-05.
Their findings are reconciled in the revised contracts, the session and carrier lifecycle,
linked ADRs, explicit admission limits and the phase index. The CLI keeps its existing
behavior until each implementation step lands. The `.agent.yml` alias is already supported
in the CLI, so its documentation now matches both suffixes.

## Implementation steps

| Step | Work and acceptance |
| --- | --- |
| **1. Shared authoring and run pre-flight** | Add the private `packages/authoring` workspace and dependency fences. Keep CLI storage, discovery and provider selection in the host. Use the common checks in shell and TUI artifact paths and run preparation. Resolve bounded external agents and bind them to hosted launch, snapshots and resume. Map real parser errors to safe, positioned exit-2 diagnostics on chat and one-shot. Verify input/output bounds, model overrides and fallback, unwired tools, relative references, resolved MCP grants and old/new snapshot compatibility. Keep advisory text off machine stdout. Shipped-package smoke must exercise the new workspace bundle. |
| **2. Authoring experience and starter content** | Ship `/create` for Home and chat, the shared field normalization, explicit `/author`, derived guidance and model validation/correction. Add inspect, save and launch through the existing UI. Make `/export` discoverable after the first eligible successful exchange via an idle hint that yields to prompts and can be dismissed. Add a Settings preference. Ship starter workflows and agent templates that cover a deterministic first run without credentials and a provider-backed example using the configured model. Validate fixtures, authoring-turn tool restrictions as well as the generated-graph policy, exact save/launch authority, focus and blocked states, scaffold run hints and the installed CLI. |
| **3. Session context and one-shot named input** | Implement `session_context` in AgentSchema and its frozen snapshot; validate direct references at parse and at construction. Deliver bounded `--input` through the user-role carrier from MVP-5 U1, including `memory: none`, with project-context capture off. Preserve stdin and exit/NDJSON contracts, keep historical variables readable and out of replay, and verify fallback/reseat/resume/export. Update the agent YAML, session, CLI and machine-event references in this implementation commit. |

Steps 1 and 2 share the artifact pre-flight and the launch boundary. Step 3 uses
an independent engine projection and can be reviewed as one complete change.
Each step lands its own implementation commit, then two independent review rounds
with new reviewers in the second. Fix and commit verified findings after each round.
Run the separate D64 security sitting for the new trust boundaries and refresh review
when needed to clear a material finding. Close with doc and installed-workflow
evidence, then open the `development` to `main` PR. [PR #105](https://github.com/HodeTech/Relavium/pull/105)
merged as `ee5514136` on 2026-12-06; the [implementation record's merge checkpoint](mvp-6/implementation-log.md#pr-105-merge-checkpoint-2026-12-06)
owns the evidence and what remains owed.

## Acceptance evidence

- **Experience.** Exercise the entire keyboard path in Home and standalone chat.
  Keep a usable review at 80×24, narrow and no-color, with focus restoration, long
  YAML inspection, a visible next action, and an explanation for unavailable Save or Run.
  Verify the popup, held keys, approval ownership, queued prompts and cancellation in real terminal tests.
- **Performance.** Keep normal startup and chat-turn paths free of authoring scans
  and guide construction. Measure cold and repeated local pre-flight with an inline
  workflow and a multi-reference workflow. Open each distinct reference once per
  preparation, enforce the 64-entry reference limit and the cumulative catalog byte and YAML-token budgets, and avoid filesystem work on
  paint and keystroke. Measure validation and file reads independently from provider latency.
- **Security.** Test exact candidate and launch binding, project containment, collisions,
  cancel/retry around publication, model diagnostics without payloads, tool privilege
  enforcement and visible scope. The generated-draft policy also checks indirect
  file reads and effective capabilities across the graph. Test prompt provenance at
  the model request, events, history and export with inert marker values. Existing
  key custody, session compaction and workflow launch gates remain authoritative.
- **Compatibility.** Cover CLI and TUI parity, shell and in-TUI export, historical
  agent artifacts and sessions, legacy run snapshots, no-provider workflow output,
  and a provider-backed fixture without live credentials.
- **Close-out.** Record per-step commits, reviews, safety evidence and final source
  checks. Run repository CI and enforced coverage, update the canonical references,
  the changelog, roadmap and implementation record, and verify the PR checks on the
  published head.
