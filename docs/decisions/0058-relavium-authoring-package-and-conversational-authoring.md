# ADR-0058: `@relavium/authoring` package and the conversational-authoring pre-flight contract

- **Status**: Accepted 2026-12-05
- **Date**: 2026-06-28
- **Related**: [ADR-0026](0026-session-export-to-workflow.md), [ADR-0055](0055-cli-host-capability-seam-tool-environment-factory.md), [ADR-0057](0057-cli-chat-modes-and-per-tool-approval.md), [ADR-0060](0060-session-ctx-prompt-interpolation.md), [ADR-0084](0084-consent-before-a-local-mcp-spawn.md), [ADR-0094](0094-a-tool-grant-is-checked-when-the-plan-is-built.md), [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [ADR-0130](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md), [ADR-0139](0139-a-workflow-run-is-hosted-inside-the-home.md), [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [MVP-6 plan](../roadmap/phases/mvp-6.md), [2.6.A](../roadmap/phases/phase-2.6-conversational-authoring.md#26a--relaviumauthoring-package-promotion--catalog-aware-pre-flight), [architectural principles](../standards/architectural-principles.md).

> Revised 2026-12-05 for the current CLI. A security design review of the write surface is mandatory before acceptance. A separate implementation security sitting is required for each affected step.

## Context

The CLI's authoring module validates YAML for `create`, `import` and `export`. Run preparation adds
model and tool checks. The pure engine can validate resolved agents, while the CLI currently
leaves external `$ref` agents unresolved. The Home has a workflow launch flow. Chat's
`/export` preserves a conversation as a linear scaffold and has its own review.

MVP-6 also lets a person describe a workflow in chat, inspect the draft and save it in the project.
The workflow can then go through the normal launch with its input, budget and approval boundaries.
The engine stays platform-free, and desktop and VS Code can reuse the authoring contract.
See the [product constraints](../product-constraints.md) and the
[phase boundary](../roadmap/phases/phase-2.6-conversational-authoring.md#chat-orchestration-and-the-cli-mvp-boundary).

## Decision

**Extract the pure `@relavium/authoring` package and share the `validateAuthoredWorkflow`
pre-flight across authoring and run preparation. Give conversational drafts an explicit save
and use the existing run confirmation for the saved result.**

### Shared validation and external agents

- Promote the portable parts of `apps/cli/src/authoring/authoring.ts` to the private
  `@relavium/authoring` workspace package. Its runtime dependencies are `@relavium/core` and
  `@relavium/shared`. The host owns discovery, paths, model-route lookup, effects and CLI exit codes.
  The package takes data already read by the host and returns typed, bounded diagnostics suitable
  for host projection. Terminal and model projections contain field locations and safe reasons.
- Share workflow pre-flight across shell and interactive `create`, `import`, artifact export,
  generated drafts, and fresh run preparation. Validate the graph, model capabilities, resolved
  grants, and the CLI's wired tool arms. Pre-flight does not connect to providers or MCP servers.
  A known output ceiling below the authored value produces a field-level advisory. Preserve
  the authored maximum and the existing runtime clamp per route. Unknown or custom endpoint
  capabilities remain unknown. Runtime credentials, MCP discovery, current budgets,
  input/secret admission and launch authority are checked by the execution path.
- Resolve explicit `$ref` entries relative to the declaring workflow file, within its
  verified project root. The CLI reads bounded regular `.agent.yaml` or `.agent.yml` files,
  admits the path using the existing project artifact restrictions and verifies file identity.
  Reject absolute/remote paths, protected paths, ambiguous agent ids and unresolved references.
  Limit each preparation to 64 reference entries and reuse the catalog’s cumulative byte and YAML-token budgets.
  Resolve the files once per preparation, reapply graph, secret-text and grant checks to the
  resolved definitions, and use that owned result for model, MCP and runtime preparation.
  A hosted launch also confirms these definitions. A source change after review requires
  a new confirmation. New runs freeze the resolved definitions under the existing workflow
  snapshot contract. A resumed run uses its snapshot. Portable artifact export and relocation
  by import embed the validated referenced definitions to preserve their meaning.
- Supply an agent validator over the same strict parser. Check known model constraints and
  tool identifiers with host knowledge, with an optional caller-supplied grant ceiling.
  An unavailable live capability may prevent a future execution. Parse-only inspection and
  historical session export remain available. A conversation export is evidence and a scaffold
  that may need repair before it can run. Its run action requires the common execution checks.

### Author, review and run

- Start an authoring request explicitly with `/author` or the conversational choice in
  `/create`. The authoring assistant uses a product-owned guide derived from the canonical
  workflow and node contracts, with validated examples. The guide is loaded on demand.
  Draft submission is a bounded, side-effect-free operation. The authoring turn has a finite
  correction budget and its findings name only safe fields and expected shapes.
- Generated launchable drafts may use the existing DAG, including inline per-agent model choices,
  parallel branches and human gates. Their effect policy permits data processing and admitted
  read-only project tools. They cannot request command execution, file output, OS/network tools,
  MCP connections, external references, secret inputs, or authored regular-expression validators.
  Continue to apply the existing expression ceilings and request/budget guards. The review
  explains the actual tool access and that permitted project data may reach the selected model.
  The general hand-authored workflow path retains its existing vocabulary and approval policy.
- Keep a draft in the live interactive session. Show the project-relative target, validation
  state and effect summary. Allow inspection of the exact YAML with a bounded, safely rendered
  view. Ask, Accept Edits and Auto all require explicit Save. Plan can draft and inspect.
  A user cancellation leaves the draft available while the owning session is active. A write
  happens through the checked, metadata-preserving host publication path, with no overwrite.
  Recheck target and artifact identity before publication. A stale view or name collision
  returns to review. An ambiguous publication is reported before any retry is offered.
- After save, offer the existing `/run` flow for the saved file. Launch verifies the exact
  saved definition and the admitted sandboxed project scope before using that flow. Launch
  consent is independent of save consent and uses the normal confirmed start and single-start
  guard. Esc can leave the run flow with the saved file available under `/workflows`.
  The authoring assistant has no launch capability. Child sessions and model-initiated runs
  are covered by the [later orchestration work](../roadmap/phases/phase-2.6-conversational-authoring.md#chat-orchestration-and-the-cli-mvp-boundary).
- Add the user-started `/create` wizard over the common popup host, with the shell wizard using
  the same input normalization and builders. A dismissible `/export` hint appears in an idle
  interactive chat eligible for export. The operator can turn it off in Settings.

### Alternatives considered

Considered equipping normal chat with publishing tools. That would mix a draft with regular
file edits and the current chat mode's authority. Explicit authoring lets the host inspect the
same candidate it may publish. Considered a separate run path for generated workflows. Reusing
the Home launch keeps workflow inputs, gates, cost and durable history on one path. Considered
adding catalog discovery to the shared authoring package. Injected facts let other surfaces
use the validator with their own admitted artifact and provider sources.

## Consequences

### Positive

- An author gets the same deterministic validation before saving and before running.
- The person sees and approves each project write and launch. Workflow runs retain the
  existing durable snapshot and history rules.

### Negative

- Relocating a workflow with external agents embeds definitions, so the review needs to say
  what the resulting file contains. See the
  [workflow YAML contract](../reference/contracts/workflow-yaml-spec.md).
- Model-generated drafts have a narrower effect vocabulary. The UI explains unsupported
  capabilities where they are requested. New write and authority paths require a separate
  security sitting before acceptance.


### Implementation clarification (2026-12-05)

The sandboxed project scope requirement in “Author, review and run” applies to
model-generated drafts. Product starters and manually entered wizard drafts
(`generated: false`) continue to use the configured, explicitly confirmed run
file scope, including project or full scope where the existing launch policy
permits it. Exact definition/identity binding and independent launch confirmation
apply to every draft. This clarification records the delivered behavior; it does
not widen generated-draft grants.


> Amended 2026-12-05: [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md) adds user-opened authoring from the ordinary chat and independently confirmed private execution before optional project publication. [ADR-0195](0195-workflow-resume-retains-the-admitted-catalog-contract.md) binds the effective run admission contract and preserves the historical resume contract. The original parser, publication and tool floors remain. Implementation is tracked in the [follow-up plan](../roadmap/phases/mvp-6/authoring-from-chat-follow-up.md).
