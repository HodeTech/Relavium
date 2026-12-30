# Phase 2.6 — Conversational Authoring and the First-Class CLI

> Status: **In progress** — **2.6.F** (platform floor + full-screen TUI, PR #74) and **2.6.C** (reseat
> transcript-carry + `/cost`, PR #75) are ✅ **Done**, and **2.6.Q P1–P5** landed with PR #76 (2026-07-26).
> Joint Wave 2 prerequisites and corrections merged in PR #94 (2026-10-15); the [merge checkpoint](phase-2.5.5-hardening-and-remediation.md#wave-2-merge-checkpoint--2026-10-15) records their exact scope. Full M/N lifecycle and remaining workstreams stay open.
> **CLI MVP first (2026-11-04):** the MVP order in [../current.md](../current.md#next-work--the-cli-mvp) takes slices of
> 2.6.A/B/D/E/G/H/I/J/K/M/Q ahead of the rest of the phase; new MVP items are defined under
> [CLI MVP additions](#cli-mvp-additions--2026-11-04). The phase scope, exit criteria and milestones are unchanged.
> **MVP-11 (2026-11-24)**, the CLI's one surface language (popups, sheets, the palette order, the speaker marker, the Home and the first run), is
> planned in its own file, [mvp-11.md](mvp-11.md). It builds the CLI-internal tables that 2.6.L's theme and locale catalogue will
> consume and takes none of 2.6.L's scope.
> **[MVP-12](mvp-12.md) · 2026-12-14.** D106 adds the bounded CLI display, worker inspection and recovery slices of 2.6.L/N/O alongside the existing MVP workstreams. Full localization, general themes and the wider child-session lifecycle remain open.
>
> **MVP-A40 · 2026-12-16.** Add [Diagnose mode](mvp-12/diagnose-mode.md) under 2.6.L. [Update the user manuals and website Docs](mvp-12/manuals.md) after the feature and after all MVP-12 changes.

> **MVP-A41 · 2026-12-17.** Include [live model choice](mvp-12/worker-choice.md) and [dynamic workflows](mvp-12/dynamic-workflows.md) in MVP-12. The interactive root coordinates read-only tasks. D57 and authored subworkflows keep their separate scope.

> **MVP-A42 · 2026-12-17.** [Agent continuity](mvp-12/agent-continuity.md) covers follow-ups across turns of the same open chat for direct specialists and dynamic workflow participants. Durable child recovery after restart remains separate.

> **MVP-A43 · 2026-12-17.** Include [local names, manual editing and optional title generation](mvp-12/chat-titles.md) in the CLI. Keep the same session and workflow identity through a rename.
>
> **[PR #109](../deferred-tasks-history.md#pr-109-merge-checkpoint-2026-12-17) · 2026-12-17.**
> The pre-MVP-12 fixes are on `main`. The merge includes the plans for
> MVP-A40 through MVP-A43.
>
> **Development checkpoint · 2026-12-19.** The [MVP-12 record](mvp-12/implementation-log.md)
> covers the work on `development`. [Integrated results](mvp-12/results.md)
> distinguish local evidence from open acceptance and release checks.
>
> **[MVP-10 publication](mvp-10.md#verified-publication) · 2026-12-24.**
> The [PR #112 checkpoint](mvp-10.md#pr-112-merge-checkpoint) covers preparation.
> The verified npm release closes the 2.6.F release clause and M2.6-1.
>
> Live progress is canonical in [../current.md](../current.md); the rest of the phase follows. Depends on the Phase 2.5
> spine (the wired tool-environment and the per-tool approval / mode system), which is **complete** (M2.5-4,
> PR #69, 2026-07-08), so this phase is unblocked.
>
> **Rewritten 2026-07-08**, last revised **2026-07-09** (child-session orchestration split into
> **2.6.N / 2.6.O / 2.6.P** along a safety gradient; the artifact-directory two-root model + the
> `schema_version` 1.1 additive-migration decision finalized; UX polish, syntax highlighting, expanded
> locales, Home mockup — after the Phase-2.5 close), expanding the original authoring-and-parity scope
> into the phase that makes the CLI a **first-class, Home-centric product**. The rewrite folds three
> inputs: the maintainer's CLI-experience findings, a terminal and workflow UX research pass, and a
> line-by-line triage of [../deferred-tasks.md](../deferred-tasks.md) (the now-doable items are pulled in
> below, each mapped to a workstream). Workstreams **2.6.A–E keep their original identities** (they are
> referenced by ADR-0058/0059/0060 and the deferred-tasks doc); **2.6.F–P were added**
> (child-session orchestration moved from Phase 3 by maintainer decision 2026-07-08, then split N/O/P
> on 2026-07-09).
>
> **Note (2026-07-07):** **2.6.C**'s mid-session `/models` model **reseat shipped early in 2.5.G** (ADR-0059,
> PR #66, merged 2026-07-07); 2.6.C is retained for the residual per-model cost-breakdown read and as the
> cross-reference home.

> **Authority (until Phase 2.5.5 and Phase 2.6 close):** [`current.md`](../current.md) is canonical for
> live progress and execution order; the phase documents stay canonical for scope and acceptance. Ordering
> differences between the two are deliberate. `current.md` may override recommended ordering — it may **not**
> redefine a security boundary, a scope line, or a milestone acceptance criterion.

- **Related**: [../README.md](../README.md), [phase-2.5-cli-consolidation.md](phase-2.5-cli-consolidation.md), [phase-2-cli.md](phase-2-cli.md), [phase-3-desktop.md](phase-3-desktop.md), [phase-5-managed-inference.md](phase-5-managed-inference.md), [node-runtime-upgrade.md](node-runtime-upgrade.md), [../deferred-tasks.md](../deferred-tasks.md), [../../reference/cli/commands.md](../../reference/cli/commands.md), [../../reference/cli/home.md](../../reference/cli/home.md), [../../reference/cli/chat-session.md](../../reference/cli/chat-session.md), [../../reference/shared-core/built-in-tools.md](../../reference/shared-core/built-in-tools.md), [../../reference/contracts/config-spec.md](../../reference/contracts/config-spec.md), [../../reference/contracts/workflow-yaml-spec.md](../../reference/contracts/workflow-yaml-spec.md), [../../reference/contracts/agent-yaml-spec.md](../../reference/contracts/agent-yaml-spec.md), [../../decisions/README.md](../../decisions/README.md) (ADR-0058–0060 + the new ADRs below)

The second half of the consolidation work begun in
[phase-2.5-cli-consolidation.md](phase-2.5-cli-consolidation.md), now widened into the phase that finishes
the CLI as a product. It realizes the tagline — *"Start as an agent. Ship the workflow. Own every run."* —
**entirely inside the terminal**: a conversation authors a standards-valid workflow, agents spawn sub-agents
and invoke workflows for complex tasks, the Home starts and monitors runs, the run history is drillable to
per-node detail. Every management task (providers, models, MCP, settings, gates) is doable from the Home
without dropping to a shell subcommand. The chat renders syntax-highlighted code blocks; the CLI ships in
English and Turkish over an n-locale catalog. When this phase closes, `relavium` in a terminal is a first-class experience on par with the
best agentic CLIs — while keeping the postures they lack: OS-keychain-only secrets, a fail-closed approval
floor, and git-committable YAML artifacts.

## TL;DR

Phase 2.6 makes bare `relavium` a **full-screen, Home-centric** product. Key outcomes in 7 milestones:

- **Conversational authoring** — a free-text request produces a strict-valid `.relavium.yaml`,
  authored and run from the Home; `{{ctx.*}}` interpolation and `agent run --input` land.
- **Everything managed from the Home** — providers, MCP servers, agents, workflows, runs, and
  run-ops (budget/gate resume) with no shell subcommand required.
- **Drillable, attributed run history** — list → run → node drill-down with per-node model/agent/cost
  attribution, bounded tool traces, and cross-process live watch.
- **Competitor-toolbelt parity** — `edit_file`, `search_files`, `find_files`, `todo`, `ask_user`,
  working `web_search`, wired `invoke_agent`; syntax-highlighted code blocks in chat — each
  YAML-selectable and mode-gated.
- **Agent orchestration** — chat agents autonomously spawn sub-agents and invoke workflows for
  complex sub-tasks; workflows call workflows via `subworkflow` nodes; standardized I/O contracts;
  parent-child lineage tracking; auto-cleaned artifacts.
- **Settings, theming, localization** — `/settings` over the config-write contract; three built-in
  themes (default / high-contrast / colorblind-safe); i18n shipping **`en` + `tr`** with CI key-parity, the
  catalog architected for n locales (`es`, `fr`, `de` staged).
- **Onboarding v2** — two auth paths: BYOK (live) + Relavium-account stub (disabled, Phase 5).
- **17 workstreams** (2.6.A–Q), substrate-first: 2.6.F (full-screen TUI + Node 22 floor) runs first;
  agent orchestration is split by safety gradient into 2.6.N (safe mechanism) → 2.6.O (model-generated
  execution, own security review) + 2.6.P (`subworkflow` node + schema v1.1).

## Goal

Make the bare `relavium` invocation a **full-screen, Home-centric** surface from which the entire product
is used and managed; close the **tool-breadth gap** against competitor CLIs (edit, search, find, todo,
ask-user, working web search) under the existing governance floor; land **conversational authoring** on the
shared `@relavium/authoring` core; give runs a **three-level drill-down** (list → run → node) over durable,
attributed history; enable **agent orchestration** — chat agents spawning sub-agents, workflows invoking
workflows, standardized I/O, and on-the-fly agent generation; and ship **settings, theming, localization,
and syntax-highlighted rendering** — all without breaking the `--json` / CI / non-TTY contract
([ADR-0049](../../decisions/0049-cli-machine-output-contract.md)) or any existing subcommand.

## Outcomes (Definition of Done)

- `relavium` on a TTY opens a **full-screen** (alternate-screen) Home with a scroll/auto-follow viewport;
  the inline renderer remains as an escape hatch; `--json` / `CI` / non-TTY behavior is byte-identical to
  today (regression-harness proven).
- **Everything is manageable from the Home**: provider + key CRUD, model picking, MCP server CRUD +
  status, settings (theme/language/preferences), workflow start/monitor/history with node-level
  drill-down, agent start (any catalog agent) + session resume, gate resolution (human **and** budget),
  and authoring (wizard + conversational). No routine task requires a shell subcommand; subcommands stay
  first-class for scripting/CI and are never removed.
- A `@relavium/authoring` package is the shared authoring core; a conversational request produces a
  strict-valid, catalog-validated `.relavium.yaml`, written only under approval, offered to run it in-place.
- The **toolbelt** reaches competitor breadth — `edit_file`, `search_files`, `find_files`, todo/plan,
  `ask_user`, an actually-working `web_search`, and `invoke_agent` (wired for chat) — each engine-pure,
  YAML-selectable, mode-gated, and rendered first-class (collapsible detail, diffs at the approval
  prompt, syntax-highlighted code blocks) behind a security-reviewed render contract.
- Session `{{ctx.*}}` interpolation lands (ADR-0060) and `agent run --input` is unblocked.
- Run history is **attributed and drillable**: per-node model/agent/cost durable, a bounded secret-free
  tool trace, gate-resolve TOCTOU closed at the store, crashed runs reconciled, cross-process runs
  watchable live at node granularity.
- The CLI speaks **`en` and `tr`** over an n-locale string catalog with CI key-parity (`es`, `fr`, `de`
  staged behind the same catalog, not shipped this phase), and ships a real theme system
  (default + high-contrast + colorblind-safe) with the color-free path staying legible.
- An agent in a chat session can **autonomously spawn sub-agents and invoke workflows** for complex
  sub-tasks, with standardized I/O contracts, parent-child lineage tracking, hierarchical cost
  attribution, and auto-cleaned temporary artifacts in `~/.relavium/artifacts/` — closing the
  largest deliberate parity gap. Workflows can invoke other workflows via `subworkflow` nodes.
- The onboarding wizard offers **two auth paths** — BYOK (live) and *Sign in with a Relavium account*
  (visible, disabled, honestly labeled as coming with managed inference) — behind an Accepted
  forward-design ADR.

## Scope

### In scope

The workstreams below: the authoring spine (2.6.A/B/D), the platform + full-screen TUI foundation (2.6.F),
the Home management surfaces (2.6.G/H/I/J/K), the experience arms (2.6.C residual, 2.6.E, 2.6.L, 2.6.M),
the **child-session and nested execution spine** (2.6.N foundation / 2.6.O generation + parallel /
2.6.P `subworkflow` node + schema v1.1),
and the deferred-tasks items each workstream absorbs (mapped in the
[pull-in table](#deferred-tasks-pulled-into-this-phase)).

### Explicitly out of scope (→ Phase 3 / later)

- The **`read_media` D12 cluster** (host `MediaReadAccess`, scope population, the result-shape contract)
  and `@`-mention of media files — the dedicated, security-reviewed follow-up stands.
- **Full-fidelity reseat tool-context** (the 1.X/1.Z persister/schema extension) — the reseat keeps its
  text-only-transcript notice.
- **File-snapshot undo** (revert of a message *and its file changes*) — 2.6.E ships
  conversation-level `/rewind`/`/fork` only.
  *(Amended 2026-11-29, D89: file-snapshot undo of the agent's file-tool edits is now in MVP-5 unit 6, [ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md); conversation-level `/rewind` and `/fork` are still not built.)*
- **retry-from-node** ([ADR-0040](../../decisions/0040-node-retry-budget-above-the-chain.md) Part B — needs the
  run-attempt model). The 2.6.G run-detail browser must be designed so a later "retry from this node"
  action slots in without rework, but the engine work is Phase 3.
- The **workflow-run `egress`/`os` arms** stay unwired (the recorded 2.5.E design boundary:
  `build-engine.ts` wires `fs`+`process` only). Revisiting that boundary requires its own ADR — it is not
  quietly reopened here.
- A multi-pane dashboard (desktop canvas territory), `output_schema` deep JSON-Schema conformance (new
  validator dependency), the `plugin` ToolSource loader, and cursor pagination for the read commands
  (scale-gated). Tracked in [../deferred-tasks.md](../deferred-tasks.md).

### In-window maintenance obligations (not workstreams)

Two items from [deferred-tasks.md](../deferred-tasks.md) fall inside the likely phase window and should be
actioned during it (maintainer calls, not workstreams): the **OpenAI Sora 2 shutdown (2026-09-24)** —
retarget or disable the 1.AH A3 Sora adapter arm before the date — and **enabling the live-nightly
conformance lane** (CI provider keys), which also unblocks the deferred media-in conformance fixtures.
Both stay tracked in their canonical [deferred-tasks.md](../deferred-tasks.md) entries.

## Work breakdown

### 2.6.A — `@relavium/authoring` package promotion + catalog-aware pre-flight

The [MVP-6 plan](mvp-6.md) records the CLI implementation steps and source review for
2.6.A, 2.6.B and 2.6.D. The revised [ADR-0058][] and [ADR-0060][] are Accepted (2026-12-05).
The implementation and both review rounds for each workstream are complete;
[PR #105](https://github.com/HodeTech/Relavium/pull/105) merged the work to `main` as `ee5514136`
on 2026-12-06. See the [MVP-6 implementation record](mvp-6/implementation-log.md) for close-out
evidence and the [PR #105 merge checkpoint](mvp-6/implementation-log.md#pr-105-merge-checkpoint-2026-12-06)
for what remains owed.

The authoring core that landed in-tree with 2.J has been promoted to a shared
`@relavium/authoring` package so desktop
([phase-3-desktop.md](phase-3-desktop.md)) and VS Code ([phase-4-vscode.md](phase-4-vscode.md)) can consume
the same core.

**Tasks:**

- Scaffold `packages/authoring` — pure TS, platform-free — and **extract-and-decouple** the existing core
  (it is **not** a free move: `CliError`, `discoverCatalog`, and `findProjectConfigDir` are `apps/cli`
  imports a package may not take — a forbidden `packages → apps` back-edge). Replace `CliError` with a
  platform-free typed error the CLI maps to exit codes at the boundary; keep catalog **discovery** and
  `findProjectConfigDir` CLI-side and pass the catalog **in**. Add an import-zone lint fence banning
  `packages/authoring → apps/cli`. Follow
  [.claude/skills/add-package/SKILL.md](../../../.claude/skills/add-package/SKILL.md).
- Expose a single `validateAuthoredWorkflow(definition: WorkflowDefinition, facts?: AuthoringFacts)` after parsing
  and resolving external references, using `validateWorkflowWithCatalog`, and **back-port** it into `create`/`import`/`export` (before MVP-6
  these commands were parse-only). The shared admission uses the same known capability facts as run
  preparation; runtime credentials, inputs, live providers and budgets retain their own checks.
  Also expose the agent-shaped sibling **`validateAuthoredAgent(agent: AgentDefinition, facts?: AuthoringFacts, options?: { knownTools?: ReadonlySet<string>; parentGrants?: ReadonlySet<string> })`**
  validates a parsed agent's model/catalog facts and tool IDs, with an optional caller-supplied parent-grant
  clamp. The authoring commands now use this agent validator for standalone artifact admission;
  **2.6.O's model-generated agents will execute behind it** — parse success proves none of catalog compatibility, tool
  validity, or permission containment, and 2.6.O's clamp cannot live only at spawn if the artifact is
  persisted. Unit-test its reject paths.
  *(L · `apps/cli/src/authoring/`; #2)*
- **`nodeCatalogIssue` never resolves the agent's own model, only a node-level override** *(review
  finding, pre-existing bug in the function this workstream promotes):* `validate-catalog.ts`'s
  `nodeCatalogIssue` reads a node-level model *override* but never the resolved agent's own `model:`, so
  the catalog pre-flight is silently dead for the canonical, documented authoring pattern — declaring the
  model once on the `agents:` block. Fix early in this workstream, since the acceptance criterion
  ("`create`, `import` and `export` all run the same run-equivalent catalog pre-flight") depends on this
  function being correct.
  *(M · `packages/core/src/validate-catalog.ts`; #88)*
  **Code check, 2026-12-04.** `56a315db` already fixed the inline-agent lookup. `candidateModels` uses
  the node override or the inline agent's model, then includes the agent's fallback models. Preserve
  that behavior in the shared pre-flight. MVP-6 now resolves external `$ref` agents on the CLI path
  before validation and freezes their definitions for new run snapshots. [CR-64 record](../deferred-tasks.md#phase-265-w6-residuals--cr-64-adr-0094-2026-09-02)
- **Run-path tool pre-flight for the unwired egress/os arms:** `build-engine.ts` always assembles the tool
  host at `profile: 'workflow-read-write'`, and `assemble.ts`'s `wireEgressOs` only wires
  `host.egress`/`host.os` when `profile === 'chat-read-write'` — so a workflow agent node granted
  `web_search`, `http_request`, `read_clipboard`, or `notify` is a permanent, by-design `tool_unavailable`
  on `relavium run`, with nothing validating the authored `tools:` grants against this before the run
  starts. Add a sibling check inside `validateAuthoredWorkflow`'s catalog pre-flight, and correct
  [`built-in-tools.md`](../../reference/shared-core/built-in-tools.md) /
  [`workflow-yaml-spec.md`](../../reference/contracts/workflow-yaml-spec.md), which currently document
  these tools as unconditionally available. Does **not** wire the arms themselves — that stays out of
  scope per the recorded 2.5.E design boundary (Phase 3+). **Ruled 2026-11-05 (maintainer, MVP-1):** the
  pre-flight refuses such a workflow before the run starts (exit `2`), naming the tool; MCP-discovered tools are
  exempt. Before MVP-6 back-ported `validateAuthoredWorkflow`, the check was `validateWorkflowToolArms`, beside
  `validateWorkflowWithCatalog`, and `relavium run` called it before any key was read. **Landed 2026-11-05 (MVP-1
  1a)**; its limits ($ref grants, `mcp_call` without a server, resumes) are in
  [built-in-tools.md](../../reference/shared-core/built-in-tools.md#the-built-in-tools).
  *(M · `apps/cli/src/engine/build-engine.ts`, `apps/cli/src/engine/tool-host/assemble.ts`; #37, G29)*
- **Catalog-aware `max_tokens` pre-flight** *(manual-test finding 2026-07-11):* extend
  the common pre-flight to surface a known output ceiling below the authored `max_tokens` on
  `create`/`import`/`export`. The existing run path clamps each route independently.
  Keep the authored maximum for fallback routes and leave an unknown capability unresolved.
  See [ADR-0058][].
- Add direct unit tests for `detectAndParse` / `buildAuthored` — today only their command wrappers are
  tested — and for the new `validateAuthoredWorkflow` this workstream introduces (it does not exist yet;
  only its `validateWorkflowWithCatalog` half ships today). Confirmed by the review as a real coverage gap
  in the core this workstream extracts. *(M · `apps/cli/src/authoring/authoring.ts`; #6)*

**Acceptance:** `@relavium/authoring` builds and imports **only** `@relavium/core` + `@relavium/shared`
(lint-fence enforced); the CLI consumes it with `create`/`import`/`export` round-tripping **unchanged**
(regression-tested); **all three of `create`, `import` and `export`** run the same run-equivalent catalog
pre-flight (`validateAuthoredWorkflow`, defined in the task above) that `relavium run` uses, so no authoring
entrypoint can skip the common static checks; the core is directly unit-tested. All three commands
also accept `.agent.yaml` via `detectAndParse` → `parseAgent`, with `validateAuthoredAgent` for standalone
artifact preflight. Historical transcript scaffolds retain the explicit compatibility exception in ADR-0058. **Required ADR:** [ADR-0058](../../decisions/0058-relavium-authoring-package-and-conversational-authoring.md)
(Accepted 2026-12-05).

### 2.6.B — Conversational + wizard authoring in the Home

The original conversational-authoring workstream, plus the in-Home wizard surface and two absorbed
deferred items. Built in [MVP-6 Step 2](mvp-6/implementation-log.md); merged to `main` through PR #105.

**Tasks:**

- **Conversational authoring** ([ADR-0058][]): an explicit `/author` flow
  whose system prompt references a **product-side knowledge pack derived — never restated** — from
  [node-types.md](../../reference/shared-core/node-types.md),
  [workflow-yaml-spec.md](../../reference/contracts/workflow-yaml-spec.md),
  [agent-yaml-spec.md](../../reference/contracts/agent-yaml-spec.md) and the Zod schemas (one minimal
  example per node type; a no-duplication check gates acceptance; never under `.claude/` — the product
  agent does not read repo-development skills). Self-correct loop: model → YAML → `detectAndParse` /
  `validateAuthoredWorkflow` → field-named, secret-free error → model fixes. The operator reviews the
  exact YAML and decides whether to save. A saved file can open the existing confirmed run flow.
- **In-Home authoring wizards**: bring `relavium create`'s wizard into the Home/chat palette (`/create` →
  an ink-native agent/workflow wizard over the same injectable prompter seam), so authoring starts from
  the Home, not only from a shell command.
- **Wizard TTY prompts don't normalize input** *(review finding):* `create-prompter.ts`'s free-text prompts
  return the typed value verbatim, so accidental leading/trailing whitespace reaches `CreateSpec`. Fix per
  field rather than blanket-trimming, in the same prompter seam this task brings into the Home's `/create`
  wizard. `gather()` collects `kind`, `name`, `provider`, `model`, `systemPrompt` and `tools`; the three
  free-text fields are:
  - **`model`** — the material case: trim, and **reject** a value still containing interior whitespace, since
    a model id is a single token. A trailing space breaks catalog lookup and currently 400s at the wire.
  - **`name`** — trim. It feeds both the display name and `toSlug()`.
  - **`systemPrompt`** — trim leading/trailing, preserve interior formatting so a multi-line prompt
    round-trips unchanged.

  Two guarantees already hold and must not be re-implemented: `required()` rejects whitespace-only input for
  every field, and `tools` is already trimmed per element. `toSlug()` also already normalizes whitespace
  (`my agent` → `my-agent`), so there is no slug prompt to police. Cover each policy with a prompter test,
  with interior whitespace in `model` and a multi-line `systemPrompt` as the boundary cases.
  *(S · `apps/cli/src/authoring/create-prompter.ts`; #5)*
- **`AgentParseError` reaches the chat surfaces** *(deferred pull-in)*: a malformed `.agent.yaml` on
  `chat --agent` / `agent run` currently collapses to a generic exit-1 internal error; resolve the design
  call (wrap into `CliError('invalid_invocation')` at `resolveChatAgent`, or teach the top-level renderer
  to render a typed `AgentParseError` as an exit-2 invocation fault), revise the pinned test deliberately,
  and relativize the echoed source path. The conversational self-correct loop depends on these diagnostics
  being visible.
- ~~**Import consent gate**~~ — **moved and re-scoped.** The consent half landed in **2.6.5 `CR-16`**
  ([ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md)), and provenance turned out to be the
  wrong axis: a `git pull` changes a committed artifact with no import step, so the gate covers **every**
  stdio server on every path, not an imported one. The `npx` version/integrity pinning half stays open with
  its own scheduling in [deferred-tasks.md](../deferred-tasks.md). Nothing is owed here.
- **Discoverability of the UVP** (unchanged): the proactive, dismissible, config-opt-out *"turn this
  session into a workflow with `/export`"* hint.

**Acceptance:** a free-text request yields a strict-valid `.relavium.yaml` passing the same pre-flight as
`relavium run`; an invalid draft is corrected via the secret-free loop; files are written only with
approval; `/create` works from the Home; a malformed agent YAML surfaces its field-named, positioned
diagnostic on every surface. A security review covers the write surface and secret-taint gate. The
existing local MCP spawn consent still applies when a workflow runs under
[ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md). **Required ADR:** shared with 2.6.A (ADR-0058).

#### Chat orchestration and the CLI MVP boundary

**Scope check, 2026-12-04.** Availability refers to the current CLI source on `development`.
[The current roadmap](../current.md#next-work--the-cli-mvp) governs delivery order.

| Capability | Delivery |
|---|---|
| Choose the current chat's model or reasoning effort | Already available through [`/models` and `/effort`](../../reference/cli/chat-session.md#model-reseat-models). This is a user choice on the current chat. |
| Run a workflow with distinct models and parallel branches | Already supported by authored [`agent`](../../reference/contracts/workflow-yaml-spec.md#agent-node) and [`parallel` / `merge` nodes](../../reference/contracts/workflow-yaml-spec.md#parallel-and-merge-nodes). The operator starts it from the [Home launch flow](../../reference/cli/home.md#running-a-workflow-run-mvp-8-step-3-increment-5a-2026-11-23). One hosted run can continue while a chat is in front, under [ADR-0139 §2–3](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md#3-a-leg-lives-in-the-background-a-pause-hands-off). |
| Ask chat to author a workflow and run the saved result | **MVP-6.** Chat drafts a project workflow against the existing YAML vocabulary, validates it, saves it through the authoring write path and offers the operator-confirmed launch. An authored DAG can use the existing parallel and per-agent model features. Session `/export` remains the [linear scaffold](../../reference/contracts/agent-session-spec.md#export-to-workflow). |
| Delegate to an existing sub-agent from chat | **Post-MVP, [2.6.N](#26n--child-session-foundation-catalog-spawn-standardized-io-lineage).** A user starts a catalog agent with `/spawn` or the chat delegates with `invoke_agent`. The first version admits one active child and allows the parent to keep working. The child uses its authored model configuration. |
| Generate a specialist or one-off workflow and execute it from chat | **Post-MVP, [2.6.O](#26o--on-the-fly-generation--parallel-orchestration-highest-risk).** This workstream builds on catalog delegation and MVP-6 validation. It also plans concurrent child agents. Task-driven model and effort selection and the background lifecycle need explicit design in its ADR. |

**Maintainer direction, 2026-12-04.** A child starts independently of the parent turn. The parent can
wait explicitly for a dependency. Both the operator and parent can steer a live child, and results,
questions and approvals return to the originating chat. Recoverable work needs a continuation path.
The [child execution analysis](../../analysis/chat-child-execution-2026-12-04.md) compares recovery and
artifact retention options and records the scenarios for the 2.6.N and 2.6.O ADRs. Chat-initiated work
uses the workflow host's admission and gate boundaries. Authored workflow nesting belongs to
[2.6.P](#26p--workflow-composition-the-subworkflow-node--schema_version-11), and runtime selection from
inside a workflow agent node follows [D57](../current.md#wave-gating-decisions). The
[background work UI proposal](#background-work-in-chat-ui-proposal) covers how the originating chat
shows and controls this work.

### 2.6.C — Mid-session model reseat — residual + transcript-carry fix — ✅ **Done (PR #75, merged 2026-07-13)**

> **Shipped early in 2.5.G** (ADR-0059, PR #66, 2026-07-07): the `/models` mid-chat reseat, per-message
> `modelId` attribution, and the context-loss notice. Retained for the residual below and as the
> cross-reference home.
>
> **Status:** ✅ **Done — merged to `main` 2026-07-13 (PR #75)**. Both tasks shipped, plus the residual that turned
> out to need its own ADR.
> The reseat now carries the rendered conversation (F1), with the switch marker landing beneath it; and `/cost` shows
> a per-model breakdown backed by a new durable `session_costs` table
> ([ADR-0070](../../decisions/0070-durable-per-model-session-cost-attribution.md) — the per-message `model_id` this
> ADR originally planned to derive it from **cannot** represent a turn whose tool loop billed two models). Two
> append-only notes were added to [ADR-0068](../../decisions/0068-full-screen-tui-renderer-ink7-harness.md) (the
> limitation its own alt-screen default created) and [ADR-0059](../../decisions/0059-cli-mid-session-model-reseat.md)
> (the notice's new shape; and the perf harness it claimed existed, which did not — now delivered).

**Tasks:**

- **Preserve the on-screen transcript across a reseat** *(manual-test finding 2026-07-11, HIGH —
  near-hotfix, do not wait for M2.6-5).* A `/models` mid-session switch builds a **fresh view store seeded
  header-only**, so the prior conversation **vanishes** from the full-screen alt-screen viewport — which
  2.6.F made the default (`render-mode.ts` `DEFAULT_ALT_SCREEN = true`) and whose alt buffer has **no native
  scrollback** to fall back on, unlike the inline `<Static>` path (which is unaffected). The durable DB
  transcript and the switched model's context are **intact** — only the *rendered* scrollback is dropped, so
  it reads as catastrophic data loss on a headline feature. Fix: extend `SessionViewSeed`
  (`session-view-model.ts`) with an optional `transcript`, seed `initialSessionViewState` from it instead of
  the hardcoded `[]`, and thread the OLD store's rendered transcript
  (`old.store.getSnapshot().state.transcript`) through `deps.reseatChat` into the reseat store construction
  on **both** the Home (`drive-home.tsx`) and standalone (`chat.ts` `seedResumedWiring`) paths; append the
  switch notice **after** the carried transcript as an inline "model changed X → Y" marker (the maintainer's
  requested shape). Keep the inline `<Static>` path byte-identical. Regression test: the reseated store's
  initial transcript equals the prior turns followed by the notice (today the reseat tests assert only
  turn-count / cost / notice). Carried entries are already-sanitized rendered projections — no key/secret and
  no [ADR-0030](../../decisions/0030-llm-seam-shape-amendment-reasoning-response-format-provider-executed.md)
  reasoning signature enters the store. **No new ADR** (store-construction fix under the Accepted ADR-0059).
- The per-model **cost breakdown** read (`/cost` gains a per-model section over the shipped attribution
  columns); verify the context-loss notice covers the whole `chat-resume` family.

**Acceptance:** a mid-session reseat keeps the full prior conversation **visible** in the alt-screen
viewport with an inline switch marker (regression-tested on both the Home and standalone paths); `/cost`
shows per-model spend for a reseated session; the notice is asserted on resume surfaces. **Required ADR:**
none (ADR-0059 is Accepted).

#### Implementation record (moved from current.md on 2026-11-04)

Driven by two maintainer manual-test findings. **F1:** a mid-session `/models` reseat **blanked the alt-screen
viewport** — the reseat builds a fresh view store, and on the full-screen renderer (the TTY default since 2.6.F, with
no native scrollback behind it) that store *is* the scrollback, so the whole conversation vanished the moment a user
switched models. The durable transcript and the new model's context were never at risk; the loss was the view. The
reseat now carries the rendered conversation, gated to full-screen (a seeded **inline** store would re-print the
conversation over the copy ink's `<Static>` already put in the terminal's scrollback), and the switch notice lands
**beneath** it as an inline `⇄ model changed <old> → <new>` marker, keeping ADR-0059's bound disclosure clause.

**`/cost`** now shows where the money went, behind a new
[ADR-0070](../../decisions/0070-durable-per-model-session-cost-attribution.md): a durable `session_costs` table with the
invariant **`SUM(rows) == agent_sessions.total_cost_microcents`**, true by construction. ADR-0059 had planned to
derive the breakdown from the per-message `model_id`, which **cannot work** — one row holds one model, but a turn
whose tool loop fails over bills two. Along the way it closed a **live bug**: `total_cost_microcents` was being SET
blindly by five writers, so two `chat-resume` processes could permanently corrupt a session's total. It now has a
single owner. `session_messages`' never-written token/cost columns were dropped rather than left as a second, wrong,
zero-valued source.

Four adversarial review rounds ran over the work and each found something real — including that a tripwire I shipped
was **armed in production** and **swallowed by ink** (so it could never fail), that a perf harness measured a
**pointer assignment** while its ADR note claimed it verified an O(n) bound, and that the `/cost` DB read — the
step's central change — had **zero test coverage** at any layer. All folded, each with a break-verified regression.

**Open obligations carried out of 2.6.C:**

- **`chat-resume` opens on an empty viewport** — it has never repainted prior turns, in any mode or version (nothing
  projects `session_messages` into rendered entries). Not a 2.6.F regression; tracked in
  [deferred-tasks-history.md](../deferred-tasks-history.md#chat-resume-opens-on-an-empty-viewport-26c-spin-off-2026-07-12) (closed by MVP-2 step 4).
- **Reported spend is a systematic under-estimate of the provider's invoice** — an egress that streamed content but
  ended without a usage chunk, and a mid-stream failure, are recorded as 0 on *both* sides of the invariant. That is
  a usage-capture gap in the seam, filed against **2.6.Q** (ADR-0070 §3) as its
  [usage-capture item](#26q--dynamic-model-catalog-enrichment-modelsdev-per-model-capability-matrix--pricing-long-tail---p1p5-landed-pr-76-2026-07-26-p6-and-the-settings--models-toggle-open).
- **Cross-turn tool-call memory** — a "the reseat forgets tool calls" report turned out to be an *engine* property,
  not a reseat one: tool pairs never cross **any** turn boundary (ADR-0062 §6). The measurement and recovery prerequisite has landed.
  [CR-70](../deferred-tasks-parked.md#phase-265-deferrals--cr-93-and-cr-95-long-half-recorded-2026-09-06-cr-70-cr-94-remainder-and-the-in-turn-overflow-continuation-recorded-2026-09-14-the-errored-or-aborted-turn-residual-the-pre-upgrade-free-page-bytes-and-the-estimators-calibration-recorded-2026-09-18) still requires observing recovery after v0.2.0 and a surface that needs cross-turn tool-call memory.
- **The CLI e2e suite migrates the developer's real `~/.relavium/history.db`** — verified, and it is what let a
  broken migration reach real data while staying invisible to CI. Tracked in [deferred-tasks-history.md](../deferred-tasks-history.md#the-cli-e2e-suite-opens-and-migrates-the-developers-real-relaviumhistorydb-26c-spin-off-2026-07-13) (done 2026-07-13).

### 2.6.D — Session `{{ctx.*}}` prompt interpolation

Built in [MVP-6 Step 3](mvp-6/implementation-log.md); merged to `main` through PR #105, with the adopted
ADR-0060 provenance and lifetime rule.

**Tasks:** resolve opted-in `{{ctx.*}}` literals in the session system prompt per [ADR-0060][].
Validate system template references at authored admission and preserve provenance at the engine's
construction boundary. Carry `agent run --input k=v` in the labelled user-role context region.
Workflow system fields retain their literal semantics and existing secret-text analysis.

**Acceptance:** `{{ctx.*}}` resolves in a session prompt with the taint rule enforced and tested;
`agent run --input` is accepted and reaches the prompt; the ADR-0060 mandatory security review passes.
**Required ADR:** ADR-0060 (Accepted 2026-12-05).

### 2.6.E — Chat & input parity polish

The competitor-parity chat ergonomics (the theme system moved to 2.6.L; tool-call rendering moved to
2.6.M). Everything here is TTY-interactive-only; the non-interactive contract is untouched.

**Tasks:**

- **Markdown + code-block rendering + syntax highlighting** in the transcript: a minimal in-house
  markdown renderer (code fences, inline code, bold/italic, headings, lists, blockquotes) with
  **`ink-syntax-highlight`** for first-class syntax highlighting in code blocks. `ink-syntax-highlight`
  is a thin ink-native wrapper around `highlight.js` + `cli-highlight` — it outputs native ink
  `<Text color>` elements (integrates with the 2.6.L theme system), supports 190+ languages with
  automatic detection, and tree-shakes to specific languages for bundle control. This requires a
  dedicated ADR (new dependency — `highlight.js` + `cli-highlight`; evaluated over the in-house
  alternative on breadth, maintenance burden, and bundle impact), a catalog entry in
  `pnpm-workspace.yaml`, and a tree-shaken language set (a curated default set for the built-in
  agent; additional languages load on demand). The
  markdown-to-ink component maps rendered nodes to ink's `<Text>` / `<Box>` primitives under the
  existing `stripTerminalControls` sanitization floor.

  > **Decided differently, 2026-11-23.** Syntax highlighting is an in-house lexical scanner with no dependency,
  > per the maintainer's D50 ruling and [ADR-0144](../../decisions/0144-fenced-code-is-highlighted-by-an-in-house-lexical-scanner.md)
  > (Accepted). The `ink-syntax-highlight`, `highlight.js` and `cli-highlight` text above is the plan as it stood
  > and is kept as history; a catalog entry for them is not wanted. The reference is
  > [markdown-rendering.md](../../reference/cli/markdown-rendering.md#syntax-highlighting).
- **Advanced `@`-injection**: glob / directory expansion respecting ignore files (the ADR-0061 follow-up;
  the in-house matcher from the 2.5 close is the substrate).
- **`/rewind` + `/fork`** at conversation level: rewind truncates to a chosen prior message and continues
  (via the `/clear`-style host-swap + `reconstructSessionState` machinery); fork branches a session into a
  new `sessionId` preserving the original. File-change revert is explicitly out (see out-of-scope).
  **Analysis gate:** the interaction with child sessions must be decided during implementation —
  (a) `/rewind` past a point where sub-agents were spawned: are in-flight children cancelled? are
  completed children's results retained in the truncated transcript? (b) `/fork` of a session that
  spawned children: does the fork include the child lineage or start clean? The answer affects the
  `reconstructSessionState` machinery and the parent-child DB model; a dedicated design spike during
  2.6.E implementation will resolve both cases before the feature lands.
- **Type-ahead message queue**: while the chat works, up to eight messages can wait. They advance together in one new turn after an ordinary completion or a plain composer `Esc` once the turn settles. Typed text never answers an approval. [ADR-0157](../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md) · [ADR-0170](../../decisions/0170-waiting-messages-form-one-follow-up-turn.md)
- **Input history search**: `Ctrl+R` reverse search over per-project prompt history.
- **`$EDITOR` compose** (`Ctrl+G`): edit the pending prompt in the external editor.
- **`/copy`**: copy the last assistant reply to the system clipboard. Additionally,
  **copy-on-select**: text selected with the mouse in the terminal copies to the clipboard
  automatically when the terminal supports it; no explicit command needed. The `/copy` command
  remains for keyboard-only workflows and terminals without clipboard support.
- **`/help` v2**: a full-screen, sectioned help screen (commands, keybindings, modes) replacing the flat
  text list, once 2.6.F's renderer lands. Supplemented by a **quick-reference cheat sheet** overlay
  (`Ctrl+O` or `?` — a half-screen modal summarizing current-context keybindings: the mode-aware
  approval keys, the browser nav keys, the chat input keys — dismissible with any key). The footer
  hint-bar remains the primary discoverability surface; the cheat sheet is the deliberate-lookup
  companion.
- **Transcript search** (`Ctrl+F` / `/find`): incremental text search within the visible chat
  transcript — type to jump to the first matching assistant turn, Enter for next match, Esc to
  dismiss. Scoped to the loaded transcript viewport (not a DB query); a full-history search is
  deferred (scale-gated, needs the transcript-index follow-up).

**Acceptance:** each affordance works in chat and the in-Home chat; `--json`/plain surfaces reject or
ignore them exactly as the ADR-0049 contract requires; the message queue and rewind have reducer-level
tests. **Required ADR:** `ink-syntax-highlight` dependency + markdown rendering architecture (*decided 2026-11-23: no dependency, [ADR-0144](../../decisions/0144-fenced-code-is-highlighted-by-an-in-house-lexical-scanner.md)*).

### 2.6.F — Platform floor + the full-screen TUI foundation — ✅ **Done (PR #74, 2026-07-11)**

> **Status:** ✅ **Done (PR #74, 2026-07-11)** — merged to `main` behind
> [ADR-0067](../../decisions/0067-node-supported-floor-22-reaffirm-better-sqlite3.md) (Node `>=22` floor,
> `better-sqlite3` re-affirmed), [ADR-0068](../../decisions/0068-full-screen-tui-renderer-ink7-harness.md)
> (ink 7 + the hand-built alt-screen renderer + the `ink-testing-library` harness) and
> [ADR-0069](../../decisions/0069-string-width-for-the-cli-renderer.md) (`string-width`, Accepted on the merge).
> The shipped inventory (incl. the `✓ Copied` copy-on-select toast), the two adversarial review rounds, and the
> open obligations carried out (short-terminal Home overflow → 2.6.G; `relavium run` stays inline; themes → 2.6.L)
> are in the implementation record at the end of this section, moved from current.md on 2026-11-04. Its release
> clause closed with [v0.2.0](mvp-10.md#verified-publication) on 2026-12-24.

The substrate workstream — it runs **first** because the browsers (2.6.G), settings screens (2.6.L), and
render-v2 (2.6.M) all build on it.

**Tasks:**

- **Node dev/CI bump now**: `.nvmrc` 22 → 24 (Active LTS) — one line, non-breaking, no ADR.
- **Supported-floor decision** *(maintainer decision, recommended: take it early in-phase)*: raise the
  published floor 20.12 → `>=22` — a breaking release for `relavium` (pre-1.0 → a 0.x MINOR bump, e.g. `0.2.0`, per [ADR-0067](../../decisions/0067-node-supported-floor-22-reaffirm-better-sqlite3.md)) that restores `better-sqlite3` prebuild
  coverage (Node 20 is EOL) and unlocks ink 7 / `node:sqlite` / eslint 10 / vitest 5. Full analysis:
  [node-runtime-upgrade.md](node-runtime-upgrade.md). This **supersedes
  [ADR-0021](../../decisions/0021-node-sqlite-driver-better-sqlite3.md)** → its own governed PR behind a
  superseding ADR. Ink 7 is evaluated in the same governed PR but adopted only if the floor is raised to
  `>=22`; otherwise the renderer ships on the current ink major.
- **Full-screen renderer**: an alternate-screen (DECSET 1049) mode for the Home + chat with a real
  viewport — scrollback inside the app (PgUp/PgDn, wheel where supported), **auto-follow** that pauses when
  the user scrolls up and resumes at bottom, and the input pinned to the bottom row. This structurally
  fixes the current bug where long responses clip/truncate content beyond the terminal height — scrolling
  up must reveal the full response from the beginning without top-truncation. The inline (scrollback)
  renderer is **retained** and byte-identical for non-TTY/CI; an explicit escape hatch (`--no-alt-screen`
  or a config key) keeps the inline mode available on a TTY. If the full-screen renderer is deferred or
  the inline mode is active, a separate inline-viewport fix must backfill the scrollback-preservation
  behavior for long responses so that content above the visible area is never lost. Renderer choice is
  orthogonal to session state (switching relaunches the view in place, conversation intact). The run TUI's
  persistent plain-text exit summary is preserved on unmount.
- **Branded Home banner** — ✅ **shipped in 2.6.F Step 5g**. `show_banner` is spec'd in
  [config-spec.md](../../reference/contracts/config-spec.md) and its behaviour in
  [home.md](../../reference/cli/home.md); this entry does not restate them. Two deviations from the plan
  above, recorded in [ADR-0068](../../decisions/0068-full-screen-tui-renderer-ink7-harness.md)'s dated
  amendments: the **"first five Home opens"** counter became an **empty-Home** trigger (a durable counter
  would need a `history.db` migration or a `config.toml` auto-write per open — the wrong trade for a
  cosmetic element), and **themes** moved to **2.6.L**, so 5g ships colour + `NO_COLOR` only.
- **TUI component test harness** *(deferred pull-in)*: the first CLI component-render harness (a new
  devDependency — part of this workstream's ADR), so render-cadence bugs (the 2.5.H frozen-clock class)
  get regression tests; add performance regression thresholds (frame time / render count) for the
  full-screen frame loop.
- Resize/degrade behavior and the documented screen-reader constraint (raw-mode TUI) with the non-TTY
  fallback — carried from the original 2.6.E and owned here. The full-screen alternate-screen mode
  (DECSET 1049) is inherently inaccessible to screen readers; the **`--no-alt-screen`** escape hatch
  and the config key `[preferences].alt_screen` provide an explicit path back to the inline renderer
  where the terminal emulator's own accessibility support applies. A dedicated accessibility note in
  the user-facing docs will document this trade-off and the escape hatch.

**Acceptance:** bare `relavium` on a TTY opens the full-screen Home; scroll + auto-follow work; the
`--json` / CI / non-TTY paths are byte-identical to today (harness-proven); the floor-bump ADR is Accepted
and released as a breaking 0.x MINOR bump (e.g. `0.2.0`, per ADR-0067) with migration notes; the component harness runs in CI with at least the
frozen-clock regression pinned. **Required ADRs:** the ADR-0021-superseding floor ADR + a full-screen
renderer & TUI-harness ADR.

#### Implementation record (moved from current.md on 2026-11-04)

The first 2.6 workstream. Behind [ADR-0067](../../decisions/0067-node-supported-floor-22-reaffirm-better-sqlite3.md)
(Node `>=22` published floor, `>=22.13.0` dev-install floor; `better-sqlite3` re-affirmed),
[ADR-0068](../../decisions/0068-full-screen-tui-renderer-ink7-harness.md) (`ink` 7 + a hand-built alternate-screen
renderer + the `ink-testing-library` harness), and
[ADR-0069](../../decisions/0069-string-width-for-the-cli-renderer.md) (`string-width` for display width — **Accepted**
on the PR #74 merge, the CLAUDE.md rule-2 approval it gated).

Shipped: `ink` 6→7 and the component-render harness; the alt-screen lifecycle with restore nets on every
termination path; a hand-built transcript **viewport** (grapheme-aware wrapping, windowing, scroll + auto-follow, a
per-entry wrap cache) and the inter-session alt-buffer **hoist**; the **`/scrollback`**, **`/edit`** and **`/copy`**
copy-and-search hatches over a `suspendFullScreen` primitive; **in-app mouse text selection with copy-on-select over
OSC 52** on both surfaces, with edge auto-scroll, a frozen auto-follow and a transient **`✓ Copied` toast** so the
otherwise-silent copy is confirmed; `--no-mouse` /
`[preferences].{alt_screen,mouse,copy_on_select,show_banner}`; a branded Home banner; and DEC-2026 synchronized
output — which `ink` 7 turned out to already emit, so the step **pins** it rather than building the planned
`stdout` Proxy.

The full-screen renderer is now the **default on a TTY**; `--no-alt-screen` and a machine / non-TTY / `--json` / CI
path stay on the byte-identical inline renderer.

Two adversarial review rounds (one per step, one over the whole phase) drove the last third of the work. The
whole-phase round found that **the caps-lift ADR-0068 exists to deliver was never implemented** — a name collision
with the Step-4b-3 wrap cache — so a >4000-character answer was still clipped in the very viewport built to scroll
it; that `displayWidth` under-counted 8 539 code points against `ink`'s own width function; and that a keyboard
Ctrl-C during a Home hatch stranded mouse reporting on the user's shell. All folded, each with a break-verified
regression test.

**Open obligations carried out of 2.6.F:**

- **The Home landing can overflow a short terminal** — a populated "Attention required" section pushes the top off,
  and the alt buffer has no scrollback to recover it. Predates 2.6.F (the strip is 2.5.B); **2.6.G**'s management
  browsers replace the strip wholesale, which is the right place to fix it.
- **`relavium run`'s TUI stays inline** (a deliberate 2.6.F scope cut); its retained-scrollable-history is tracked.
- **Themes** (beyond colour / `NO_COLOR`) are deferred to **2.6.L**, per the maintainer's Step-5 decision.
- Real-TTY signal paths (double-Ctrl-C, `kill -TERM`/`-HUP`/`-QUIT`, a hatch under `tmux`) remain a **manual PR-time
  check** — the unit tests pin the orchestration around injected seams, not the kernel.

### 2.6.G — Home management browsers: workflows, runs, agents

The interactive browsers that make the Home the management center. The interaction model follows the
proven three-level drill-down (list → detail → step detail) with `gh run`-style progressive disclosure
(every screen hints the next action) and picker-on-omitted-id semantics. The maintainer's separate-command
sketch (`/active-workflows`, `/workflow-run-history`, …) is **deliberately simplified** into two tabbed
browsers with argument deep-links — same reach, fewer commands.

The post-2.6 full-screen Home renders with the branded banner, the management strip, and the chat prompt
in a single viewport:

```text
╔══════════════════════════════════════════════════════════════╗
║  relavium                                v0.2.0 · en · ask  ║  ← banner (dismissed after 5 opens)
╚══════════════════════════════════════════════════════════════╝

  /workflows  /agents  /providers  /mcp  /settings  /permissions   ← tab bar (^T / click)

  ═══ Defined ─── Active ─── History ────────────────────────────
  ▶ deploy · last run 3h ago · ✓ completed                [Run] [Export]
    code-review · last run 1d ago · ✗ failed — Node 3     [Run] [Detach]
    nightly-build · invalid — unknown model "claude-5"          [Fix]

  ⭐ Pinned ─────────────────────────────────────────────────────
  ★ deploy · completed 3h ago · $0.04

  —————————————————————————————————————————————————————————————
  Enter drill-down · p pin · q Home · /filter · ↑↓ navigate
```

The **tab bar** provides one-key access to every management surface — `/workflows`, `/agents`,
`/providers`, `/mcp`, `/settings`, `/permissions`. `Ctrl+T` cycles tabs; each tab remembers its
last drill-down position.

> **Design note:** the ASCII mockup above illustrates the `/workflows` browser as a representative
> example. Every management tab (`/workflows`, `/agents`, `/providers`, `/mcp`, `/settings`,
> `/permissions`) will be designed with the same interaction model (drill-down navigation, breadcrumb
> header, loading states, pinned items where applicable) but with surface-specific content and
> actions. The exact visual design — layout, column widths, color assignments, status glyphs,
> action-button placement — will be developed during implementation through a multi-alternative
> evaluation (ASCII-art vs Unicode box-drawing, compact vs spacious, light vs dark, etc.) across
> the three built-in themes, with the chosen design applied uniformly to all tabs. The mockup
> above is a design *direction*, not a pixel-accurate spec.

**Tasks:**

- **`/workflows` browser** (Home + chat): tabs **Defined | Active | History**, deep-linkable as
  `/workflows [defined|active|history]`.
  - *Defined*: the disk catalog (slug, name, node count, last-run status/age; invalid files flagged) with
    actions — **Run** (foreground: graduate into the live run view), **Run detached** (print the runId,
    stay in Home), **Export**, reveal path. Starting a run from the Home is new — `run` stays shell-first
    for scripting, but the Home can now launch.
  - *Active*: live runs (status, current node, attempt, elapsed, cost) — including runs owned by **other
    processes** via a poll-based `run_events` tail (seq + WAL make this feasible today), disclosed as
    node-boundary granularity; a gate-/budget-blocked run shows the resolve affordance inline. Esc detaches
    without killing; cancel is offered with its cooperative semantics.
  - *History*: finished runs (status glyph, short id, workflow, relative start, duration, **cost** — the
    differentiator no competitor CLI lists) with keystroke filters (status/workflow) — no query DSL. Enter
    → **run detail**: header (status, timing, totals, entry point) + node table (per-node status, duration,
    attempt, tokens, cost) + a "jump to first failed node" key. Enter on a node → **node detail**: the
    input / output / duration / tokens / error quintet plus the bounded tool-trace and event timeline
    (Scheduled/Started/Completed triplets collapsed into one expandable row).
  - **Navigation**: Enter drills down (list → run detail → node detail); **Backspace** or **Esc**
    returns to the previous level; `q` returns to the Home strip from any level. The current
    level and parent breadcrumb are shown in the header row of every screen. The browser
    **preserves drill-down position** — returning from the Home to the browser restores the
    last-viewed screen rather than resetting to the top-level list.
  - **Loading states**: drill-down reads from `history.db` may encounter cold-cache latency;
    each navigation shows a bounded `Loading…` spinner (with Esc to cancel). A read that exceeds
    2s shows the elapsed time; a failed read surfaces a one-line error notice rather than a
    white screen.
  - **Bookmarking**: any run or workflow can be **pinned** from its detail screen (`p` key —
    persisted to `history.db`). Pinned items appear in a **⭐ Pinned** section at the top of the
    History tab, above the chronological list. Un-pin with `p` again. Pins survive across
    sessions.
- **`/agents` browser** (Home + chat): tabs **Defined | Sessions**. *Defined*: the agent catalog with
  **"start a chat with this agent"** (closing the Home's built-in-agent-only gap). *Sessions*: recent +
  in-progress sessions — Enter resumes **in place**, **with the prior transcript repainted** — the `session_messages` →
    `TranscriptEntry` projection into the 2.6.C view seed, including the policy for rows a `/compact`/`/trim`
    dropped and the decision on whether the inline renderer repaints too (the in-Home chat machinery), with a detail view
  (transcript summary, cost, model attribution). Child sessions spawned by a parent agent are shown
  **indented beneath their parent** with a `└─` tree-drawing prefix and the sub-agent's name; a
  collapsed parent hides its children (toggle with `Space`). A filter (`/sessions --roots`) shows
  only root (user-initiated) sessions, hiding children.
- **Actionable Home strip**: the Attention/Continue rows become focusable — a gate row opens an inline
  resolve card (approve / reject / input, via 2.6.K's shared resume core), a failed run opens its detail,
  a session row resumes, a run row opens detail. The strip refreshes on an idle tick while the Home is
  open (today it is snapshot-static).
- **Permission management** *(new — script execution + tool grants via slash commands)*: when an agent
  issues a `run_command` for a command that is not pre-approved (e.g. `python analyze.py`, `node build.js`,
  `curl -s https://...`), the interactive surface shows a typed, informative command card that names the exact
  argv and offers **once**, **this session** (the exact argv, in memory, gone on `/exit`) and **remember**
  (persisted for this project root). **Amended 2026-11-19 by [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md):**
  a remembered grant is **never** written to `.relavium/project.toml` or to `config.toml`. It is an
  operator-owned, append-only file, `~/.relavium/command-grants.ndjson`, holding a keyed digest of the argv
  (never the command) under a keychain key, keyed by the project root, so a clone cannot carry a grant. The
  first draft of this bullet (project grants in `project.toml`, global grants in `config.toml` through the
  ADR-0063 primitive) is the design ADR-0118 rejects. MVP-4 ships the store, `relavium permissions
  list|revoke` and the chat's `/permissions` (list and revoke the project's remembered grants and this
  session's); **this workstream's Home screen** (a single pane across command grants, domain allowlists, MCP
  servers and egress endpoints, with add/remove) is MVP-8's 2.6.G. **Amended 2026-11-20 by [ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md):** the chat's
  `/permissions` is a keyboard-owning sheet, withdraw-only for command grants (a grant can only be made on a command card), and the Home
  reaches the same sheet (MVP-4 steps 5 and 7); MVP-8's `/permissions` tab **composes** that sheet with the allowlist, domain, MCP and
  egress sections, and add/remove belongs to those sections, not to command grants. A **`once`-granted** command is never
  persisted. An allowlist whose *only* entry is default-approved (like the curl/wget research item in 2.6.M)
  is surfaced there as a built-in grant that can be revoked.
- **Liveness**: wire `engine.reconcile()` (never invoked today) on Home open and the browser/status reads,
  so crashed runs settle `run:failed{internal}` instead of showing as zombie `running` rows; expired gates
  settle per their timeout policy via 2.6.K's re-arm. Confirmed live by the review — `engine.reconcile()`
  is tested in `packages/core` but called from nowhere in `apps/cli` today, so a killed/crashed run stays
  `'running'` forever. *(S · `packages/core/src/engine/engine.ts` (`reconcile`), `apps/cli`; #229)*
  **Wired 2026-11-05 (MVP-1 1b):** `run`, `gate` and `budget resume` call `engine.reconcile()` at start, and the
  Home calls it on open, before its first read of the runs; `status` stays read-only, and the browser reads come
  with the browsers. Wiring it exposed a second-terminal race (a reconcile between a run's `run:started` and its
  lease acquire), so the store now refuses a second terminal
  ([database-schema.md](../../reference/shared-core/database-schema.md#concurrency--transaction-behavior)).
  Expired gates settling through 2.6.K's re-arm remain open.
- Non-interactive parity: extend the read *commands* minimally (`relavium list --runs`, `status <runId>`
  for finished runs, `logs --follow/--failed`) so scripting keeps pace with the TUI —
  [ADR-0049](../../decisions/0049-cli-machine-output-contract.md)-conformant. **`list --runs` and `status <runId>`
  landed 2026-11-05 (MVP-1 1a)**; `logs --follow/--failed` remain open.
- **Detached-run notification**: when a run is started as "Run detached" from the Home and completes
  (or fails), surface a notification on the Home's next idle tick — an `Attention required` row with
  the outcome, linked to the run detail. For a chat that remains open with a detached run in the
  background, surface a one-line `notice` in the transcript on completion. This hooks into the
  existing `notify` tool's desktop-notification path only when the OS-native notifier is configured;
  the Home-side notice is the reliable default.

**Acceptance:** every action above works from the Home without a shell command; the three-level drill-down
is complete over 2.6.H's data; a run started in another terminal is watchable live at node granularity;
zombie runs reconcile; the browsers degrade at <80×24; the machine-output contract is untouched
(harness-proven). **Required ADR:** management browsers + run drill-down contract (shared with 2.6.H). A session resumed from the browser or `chat-resume` opens with its prior transcript **visible** (or the inline renderer's behaviour is documented as a deliberate difference), restores its agent/model identity and continues — asserted by extending the existing resume chain in `apps/cli/src/harness/session-chain.e2e.test.ts`, with a long-transcript and an alt-screen case.

### 2.6.H — Durable run detail: the history data layer

The store/engine half that 2.6.G's browsers read. Today the durable record is node-boundary-only and
unattributed (step rows never carry agent/model/input; `run_costs.modelId` is always NULL; the firehose is
never persisted; several consistency gaps are recorded in the deferred doc). This workstream makes the
durable record complete enough for a first-class drill-down — additively.

**Tasks:**

- **Step attribution**: populate `step_executions.agentId/agentSnapshot/modelId/inputJson` and
  `run_costs.modelId` from the events the engine already has — `run_costs.modelId` is a **shipped dead column**
  (never written), the workflow-side twin of the session-side gap [ADR-0070](../../decisions/0070-durable-per-model-session-cost-attribution.md)
  closes; that ADR deliberately leaves it here rather than widening its own scope; give `node:skipped` a step row (thread
  `nodeType` additively); widen the `StepRecord` projection (output/error/tokens) + a step-detail read.
- **Exact per-node cost**: an optional `nodeCostMicrocents` on `node:completed` — an additive run-event
  schema field amending [ADR-0036](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md)
  append-only (optional for backward-compat with existing `--json` consumers; when present, the per-node
  cost is exact, not a cumulative-delta approximation) — so parallel fan-out attributes exactly instead of
  via cumulative deltas; carry final totals on `run:failed` / `run:cancelled` (closing the documented
  undercount). Confirmed independently by two review rounds: today `runs.total_cost_microcents` for a
  failed/cancelled run falls back to the last `node:completed` cumulative cost because `RunFailedEvent`/
  `RunCancelledEvent` carry no total-cost field of their own — `sum(run_costs) == total` only holds because
  both sides undercount together. *(M · `packages/core/src/engine/engine.ts`, run-event schema; #118, #232)*
- **Exhaustiveness guard on `applyDerived`'s `RunEvent` switch** *(review finding):* `run-history-store.ts`'s
  `applyDerived` switch over `RunEvent` has no `const exhaustive: never` guard, unlike the identical pattern
  already added to `engine.ts` after the EA6 `agent:reasoning`-omission bug — a new `RunEvent` variant could
  silently fail to update `runs.status`/`total_cost_microcents`. Add the same guard `engine.ts` already
  uses. *(S · `packages/db/src/run-history-store.ts`; #114)*
- **Resilient parse for a corrupted `history.db` event row** *(review finding, HIGH):* `loadRunStateEvents`
  (bare-invocation Home) and `loadRunEvents` (`relavium logs`/`status`) both do an unguarded
  `RunEventSchema.parse(JSON.parse(...))` with no try/catch — a single corrupted row anywhere in
  `history.db` crashes the entire read with a generic internal error. Fix once at the
  `run-history-store.ts` choke point with a `safeParse` + skip-and-report posture so both call sites
  benefit. *(M · `packages/db/src/run-history-store.ts`; #277, #282)*
- **Batch `loadRunEvents` instead of one query per run** *(review finding):* `relavium gate list` issues
  one `loadRunEvents(runId)` call per paused run instead of a single batched query, and
  `commands/status.ts` independently N+1s the full unbounded token-event firehose per active run instead
  of using the lighter `loadRunStateEvents` API that `home-store.ts` already established for
  `pendingHumanGates()`. Apply the same batching fix to both call sites.
  *(S · `apps/cli/src/commands/gate.ts`, `apps/cli/src/commands/status.ts`; G12, #273)*
- **Bounded durable tool trace** *(ADR decision)*: persist secret-free per-step tool **summaries** —
  toolId, the sanitized approval-preview target, outcome (ok/denied/failed), duration — never args or
  result bytes; the token/reasoning firehose stays unpersisted (the ADR-0036 posture holds). This is what
  the node-detail screen shows as "tool activity".
- **Store-level gate uniqueness** *(deferred pull-in)*: a uniqueness constraint on `human_gate:resumed`
  per `(runId, gateId)`, closing the cross-process gate-resolve TOCTOU window at the store.
- **Consistency fixes** *(deferred pull-ins)*: wrap the run-resume reconstruction reads
  (`loadRun` + `loadRunEvents` + `loadStepExecutions`) in one read transaction; make the chat persister's
  per-turn writes atomic (`BEGIN IMMEDIATE` per turn); the **content-level workflow-identity guard** on
  resume over the frozen `runs.workflow_definition_snapshot`.
- **Run-submission idempotency** *(deferred pull-in)*: a dedup guard for Home-launched runs (double-Enter
  must not start two runs).

**Acceptance:** a finished run's detail (attribution, exact per-node cost, tool summaries, skipped nodes)
is fully reconstructable from `history.db`; a failed/cancelled run's persisted total cost matches actual
spend incurred through its last event; the TOCTOU constraint holds under a concurrent two-process
test; a corrupted `history.db` event row degrades to a skip-and-report notice instead of crashing
`loadRunStateEvents`/`loadRunEvents`; the schema/event changes are additive and `--json` consumers are
unaffected; migration provided. **Required ADR:** shared with 2.6.G (browsers + durable run-detail; amends
ADR-0036 additively).

### 2.6.I — Provider & MCP management from the Home

> **MVP-9 scope direction, 2026-12-04 (D104).** The [MVP-9 plan](mvp-9.md) owns the full provider
> and model lifecycle across 2.6.I and the catalog successor. This workstream retains the original
> MCP scope and acceptance, as well as the history of the provider work.

**Merged 2026-12-13.** [PR #106](mvp-9/implementation-log.md#pr-106-merge-checkpoint-2026-12-13)
delivered provider and model management and the local MCP lifecycle on `main`.
[PR #107](mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15)
delivered the [network portion of MVP-A21](mvp-7/network-mcp.md) on `main`.
[PR #108](mvp-9/implementation-log.md#pr-108-merge-checkpoint-2026-12-16)
completed the packaged catalog, interactive model selection, worker accounting
and reviewer integration on 2026-12-16.
[Production qualification](mvp-7/results.md#what-remains-to-qualify) remains open.

This workstream addressed two gaps in the original CLI, provider and key management
outside the onboarding wizard and MCP registration through hand-edited `[[mcp_servers]]`
config. The implemented [provider](../../reference/cli/provider-and-model-management.md)
and [MCP](../../reference/cli/mcp-management.md) guides own the current entry points.
The [MVP-9 evidence](mvp-9.md#step-6-mcp-implementation-and-review--2026-12-07) records the local qualification.

**Tasks:**

- **`/providers`** (Home + chat palette): list providers with key status + redacted live verify; add a
  provider (SSRF-validated base URL rules unchanged); set key (masked, keychain-only — the wizard's tested
  `set-key` path); remove key (confirmed destructive); test. All over the existing `runProviderCommand`
  cores — no new key-handling code paths.
- **New-provider model-visibility default** *(manual-test finding 2026-07-11):* settle what a freshly-added
  provider contributes to the curated **`models_in_use`** set (2.6.L). Recommended policy: while the set is
  **empty/unset**, `/models` shows all (nothing to do); once the user **has** curated, a newly-added
  provider's models are **not** auto-added to the curated view — instead `/providers add` surfaces a hint
  ("N new models from `<provider>` — curate via `/settings`"), so the picker never silently re-floods after
  the user has deliberately narrowed it. Decide here, since `/providers add` is where a provider's live
  model list first lands.
- **MCP management** in Home, chat and shell follows the
  [accepted ADR-0193](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md),
  [interaction contract](../../reference/cli/mcp-management.md) and
  [command grammar](../../reference/cli/commands.md#mvp-9-mcp-commands).
  This includes conditional operator writes, typed HTTPS Bearer custody,
  sanitized discovery evidence, explicit built-in chat attachments, and
  real cancellation and withdrawal checks. Opening management reads local state.
- **Network activation** for the built-in chat agent requires qualification
  under the MVP-7/D90 decision. Local stdio spawn consent remains under ADR-0084.
  A saved registration alone confers no attachment. Lazy connection stays
  deferred.

**Acceptance** follows the
[MVP-9 plan](mvp-9.md#acceptance-and-evidence) and
[normal-entry MCP evidence](../../reference/cli/mcp-management.md#acceptance-through-the-normal-entry-points).

### 2.6.J — Onboarding v2: two auth paths + the Relavium-account stub

The first-run wizard gains the product's future shape without pulling Phase 5 forward.

**Tasks:**

- **Auth-path select** as the wizard's first step:
  - **(a) Connect a provider (bring your own API key)** — the existing, live flow (provider select →
    masked key → live validation with cause-aware retry → keychain → starter default model), unchanged.
  - **(b) Sign in with a Relavium account** — **visible but disabled** ("coming with managed inference"),
    rendered dimmed with an honest one-line note. Discoverable from day one, selectable never (this
    phase).
- **The account-auth forward-design ADR** (Accepted in this phase; **implemented in Phase 5**,
  [phase-5-managed-inference.md](phase-5-managed-inference.md), riding
  [ADR-0012](../../decisions/0012-managed-inference-dual-mode.md)–[ADR-0015](../../decisions/0015-managed-mode-data-handling-and-compliance.md)).
  It records the decided shape so the stub is honest:
  - The account API key **determines entitlement server-side** — an individual subscription or an
    organization membership activates automatically from what the key is provisioned for; the user never
    picks at login.
  - **No-subscription UX is a first-class state, never a dead end**: a typed, actionable message with the
    BYOK path offered on the same screen.
  - **BYOK always coexists**: a signed-in user with no (or an exhausted) subscription keeps full BYOK
    provider use; at-limit degrades gracefully (finish the turn → wait/upgrade → BYOK fallback).
  - Mechanics reserved for Phase 5: key-paste first (copy from the account portal), browser OAuth +
    device-code later; keychain storage; plan-gated features; org-forced login method.
- Optional wizard polish once 2.6.L lands: a theme step; the outro points at `/help` + `/models`.

**Acceptance:** a keyless first run shows both paths with (b) disabled and honestly labeled; path (a) is
regression-proven unchanged; the forward-design ADR is Accepted with Phase-5 ownership explicit.
**Required ADR:** onboarding auth paths + Relavium-account forward design.

### 2.6.K — Run-ops: the resume-path follow-up (secret re-provide, gate lifecycle; budget resume moved to 2.6.5 `W7`)

The focused follow-up the 2.5 close deliberately deferred — both headline items refactor the
security-sensitive `gate.ts` cross-process resume path, so they land together with fresh context.

**Tasks:**

- **Extract a shared cross-process resume core** from `gate.ts` (snapshot reload → checkpoint reconstruct →
  `resumeFromCheckpoint` → drive) that the gate command, the budget command, and 2.6.G's inline resolve
  card all consume.
- **Validate the gate decision shape against `gateType` before resume** *(review finding, HIGH):*
  `decisionFromFlags` (`apps/cli/src/gate/decision.ts`) and `gateCommand` build a `GateDecision` purely
  from `--approve`/`--reject`/`--input` before the pending gate's `gateType` is even looked up, and
  `WorkflowEngine#resume` never cross-checks the decision kind against `gate.gateType` either —
  `relavium gate <runId> --input` against an `approval` gate silently writes the wrong decision shape with
  no error. Add `assertDecisionMatchesGateType` in `gate/decision.ts`, with `WorkflowEngine#resume` gaining
  the same check as defense-in-depth, as part of the shared resume core this task extracts.
  *(M · `apps/cli/src/gate/decision.ts`, `packages/core/src/engine/engine.ts` (`resume`); #0)*
  **Ruled 2026-11-05 (maintainer, MVP-1):** an `approval` or `review` gate accepts `approved` or `rejected`; an
  `input` gate accepts `input_provided` or `rejected`. The engine reads the gate type from the workflow
  definition's `gate_type`, since the checkpoint does not carry it.
- **`relavium budget resume`** — **MOVED to Phase 2.6.5 `W7` on 2026-09-18.**
  [ADR-0097](../../decisions/0097-a-budget-approval-is-an-allowance-not-an-exemption.md) makes an approval a
  shown, frozen allowance, and the inline `run` prompter is the only way to approve a budget gate today — so
  without this command the ADR's shown-amount and cross-process guarantees have no surface a script or a
  non-TTY run can reach. It lands with the rendering code `W7` writes anyway, as
  `relavium budget resume <runId> --approve-amount <microcents> | --abort`. What stays here: the **Home
  affordance** on budget-paused rows, which reuses the same amount rendering.
- **Secret re-provide on resume** *(deferred pull-in, security)*: let the operator re-supply a
  `secret`-typed input on a cross-process resume (stdin-only, `provider set-key` discipline; or keychain
  re-resolution keyed by the input `ref` (its stable identifier in the workflow YAML)),
  relaxing today's fail-closed `MaskedSecret` exit-2 — behind a
  **mandatory security review** (this deliberately relaxes a fail-closed guarantee into
  allow-with-re-provisioning).
- ✅ **DONE — closed in Phase 2.6.5 `CR-22` (2026-08-27), ahead of this workstream.** **Gate timeout re-arm on rehydration** *(deferred pull-in)*: re-arm a still-pending gate's persisted
  `expiresAt`/`timeoutAction` against a real clock on reconcile/resume, so a crash-while-paused run's
  deadline is honored.
- **Exit-code fidelity** *(deferred pull-in)*: distinguish a gate park from a media-only park on
  `run:paused` (media parks are reachable since 2.S) in the human message and, if decided, the exit code —
  documented in [commands.md](../../reference/cli/commands.md).
- **Session budget pause/resume** *(deferred pull-in, engine)*: the chat cost-cap `pause_for_approval`
  rides the EA4 pause/resume machine (today it settles the turn loudly) — the ADR-0028 session arm.

**Acceptance:** a budget-paused run is resumable from the CLI and the Home; a secret-bearing run is
resumable via re-provide with the security review passed; timers re-arm; a chat hitting its cost cap can
pause-and-approve instead of failing the turn; a decision whose kind mismatches the pending gate's
`gateType` is rejected (CLI + `WorkflowEngine#resume` both enforce it), never silently written; the shared
resume core is the only resume path (no duplication). **Required ADR:** none new (rides ADR-0028/ADR-0006);
the security review is the gate.

### 2.6.L — `/settings`, the theme system, and localization

**Scope update · 2026-12-14.** [MVP-12](mvp-12.md) takes shared CLI roles, two opt-in [colour profiles](mvp-12/palette.md), reduced motion and the [settings inventory](mvp-12/management.md). Reuse that implementation here. Leave the broader theme and localization work in this workstream. The planning decision does not qualify a renderer.

**Scope update · 2026-12-16.** [MVP-A40](mvp-12/diagnose-mode.md) adds opt-in local recording to Settings, with a private directory, adjustable write interval, stop and expiry, review before manual sharing and a warning about personal data. The [analysis](../../analysis/diagnose-mode-2026-12-16.md) covers the CLI stack. The [technical decisions](mvp-12.md#readiness-on-2026-12-16) were proposed on that date. The [implementation review](mvp-12/findings.md#implementation-decisions--2026-12-17) records acceptance of ADR-0234 and ADR-0235 on 2026-12-17.

> **D102 (2026-12-02).** The [Unit 10 popup](mvp-5/unit-10-settings.md) owns the single `/settings` entry point under [ADR-0172](../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md). This workstream extends that popup for its later preferences.

The personalization arm: a settings surface over an extended config-write contract, a real theme system,
and the first localized agentic CLI (a genuine differentiator — competitor i18n is white space).

**Tasks:**

- **Theme system**: a palette abstraction replacing the hardcoded literal ink colors; named built-ins —
  `default`, `high-contrast`, `colorblind-safe` (the accessibility pair carried from the original 2.6.E),
  and a terminal-respecting `ansi` theme (`NO_COLOR`/`--no-color` overrides every theme identically: all
  color codes dropped, semantic markers degraded — the `ansi` theme is not a color-free bypass);
  `[preferences].theme` (schema-present, read by nothing today) finally read; **`/theme`** switcher with
  live preview. Semantic markers (`✓`/`✗`/`⏸`) survive `--no-color`/`NO_COLOR` and degrade to ASCII
  (`[v]`/`[x]`/`[||]`) without Unicode.
- **Close five `NO_COLOR`/ASCII-degrade gating gaps in the render layer** *(review findings):* `bold` (an
  SGR code) is never gated by the `color` flag at 5 call sites, unlike every other style prop (the
  `colorProps`/`dimProps` pattern) — add a shared `boldProps()` helper alongside them (#68, high). Status/
  warning glyphs have no ASCII fallback under `NO_COLOR`, unlike `banner.ts`'s already-solved pattern
  (#70). An attachment-bar pictographic emoji renders unconditionally, contradicting the render layer's
  own documented no-pictographic-emoji rule (#59, near-duplicate #71). `NO_COLOR=''` (present-but-empty)
  is treated as absent, diverging from the no-color.org contract (#72).
  *(M · render-layer style helpers (`colorProps`/`dimProps`), `banner.ts`, the attachment-bar component;
  #59, #68, #70, #71, #72)*
- **`/doctor`'s glyph constants have no ASCII fallback** *(review finding):* `/doctor`'s `GLYPH` constants
  render Unicode check/cross marks unconditionally, with no ASCII-degrade path when `NO_COLOR`/non-ANSI
  output is active — unlike the semantic-marker degrade this workstream is standardizing everywhere else.
  Fix `/doctor`'s glyph rendering as part of the same rollout. *(S · `apps/cli/src/chat/doctor.ts`; #9)*
- **`/settings`** (Home + chat): a sectioned screen (appearance / language / chat defaults / models in use
  / update channel) over the **extended** [ADR-0063](../../decisions/0063-cli-config-write-contract.md)
  typed-setter (new keys: `theme`, `language`, `models_in_use`, `show_pricing`; still
  global-preferences-only, atomic, secret-incapable by construction — project files stay hand-authored).
- **Curated "models in use" list** *(manual-test finding 2026-07-11):* a `/settings` section where the user
  picks which catalog models are "in use", so **`/models` shows only the curated set** instead of the whole
  merged catalog — today `/models` lists **every** reachable model from **every** provider and only a live
  text filter narrows it, so adding a provider **floods** the picker (choice overload). Persist the set as
  the new `[preferences].models_in_use` key; the picker reads it purely as a **display filter**, never a
  capability gate — an uncurated model stays reachable by exact id / `--model`, and an **empty/unset set
  shows everything** (back-compatible, so nothing hard-blocks). The **default for a newly-connected
  provider** (seed all / none / a starter subset) is owned by **2.6.I** (see there). No new ADR beyond the
  ADR-0063 key addition.
- **Price-visibility toggle** *(picker display preference, same shape as "models in use"):* a `/settings`
  switch for whether the `/models` picker renders each model's `$/MTok` badge
  (`formatModelPrice`, `apps/cli/src/render/tui/model-picker.ts:357`). **Default OFF** — a user picking a
  default model has not spent anything yet, so a wall of per-token prices up front reads as sticker shock
  rather than useful information; showing it is a deliberate ask, not the first thing a new user sees.
  Persisted as `[preferences].show_pricing` (boolean, default `false`) via the same extended ADR-0063
  setter as `models_in_use`/`theme`. Scope precisely, so this stays cosmetic and never safety-relevant:
  - Gates the **picker's** price column only — never `/cost` (a session's *already-incurred* spend) or
    `models pricing` (an explicit, user-requested price lookup): those are post-commitment or
    explicitly-asked-for moments, not the "before I've tried this" moment the toggle protects.
  - A model with **no known price at all** (`priceKnown: false` — the ADR-0028 cost cap will not apply to
    it) keeps that warning visible regardless of the toggle: it is a safety disclosure, not a price
    display, and hiding it would let a user select an unprotected model without knowing.
  - Interactive-only, mirroring the i18n stance below: `--json`/machine output is unaffected either way
    ([ADR-0049](../../decisions/0049-cli-machine-output-contract.md)) — a script always gets full data.
  - The onboarding wizard's first model pick (2.6.J) reuses this same picker, so default-OFF applies there
    too with no extra wiring — the exact moment the sticker-shock concern is about.

  No new ADR beyond the ADR-0063 key addition.
- **i18n foundation**: an in-house string catalog (data ≠ code — zero conditional logic in translation
  data; no runtime dependency expected, else ADR); `[preferences].language`; the catalog is architected for
  **n locales** but only **`en` + `tr`** ship in-phase (maintainer ruling, 2026-07-26 — `es`, `fr`, `de` are
  staged: their key files may land empty/partial, they are not offered in `/settings` until complete);
  a CI **key-parity test** (fails on missing/extra keys across the shipped locales)
  + a dead-string lint — landing the deferred i18n standard as a `docs/standards/` entry. Both shipped
  locales are **Latin-script**, so in-phase rendering needs only accent-safe (valid Unicode, no special
  handling) and combining-character-safe layout; full **IME composition** and **wide-character / bidi**
  handling are **not** in-phase acceptance gates. The catalog architecture stays CJK/RTL-ready (data ≠ code,
  no hardcoded width assumptions) so a future CJK or RTL locale needs no re-architecture — a deliberate
  forward-compat posture, not an in-phase deliverable.
  - **`tr` is the locale that actually exercises the seams**, and it is in acceptance scope: Turkish takes
    **no plural suffix after a numeral** ("3 çalıştırma", never "3 çalıştırmalar"), so the pluralization
    helper must select by locale rule rather than assume the English count-based form; and Turkish's
    dotless/dotted `ı`/`i` makes any locale-sensitive `toLowerCase`/`toUpperCase` or `localeCompare` on an
    identifier a live defect — the same hazard 2.5.5.G's `compareIdentifiers` sweep (`#258`, `#259`) closes
    for sorting. Neither needs new architecture; both need a test.
  - **`es`, `fr`, `de` are staged, not acceptance scope.** Their accented characters are valid Unicode and
    need no special handling, and German/French plural forms are already expressible in the same
    count-variant helper — so completing them later is catalogue work, not a re-design.
- **i18n-foundation scope inputs — hand-rolled `Intl` formatting and the cost-locale question** *(review
  findings, planning inputs for the task above, not separate work):* onboarding and the Home chrome
  currently hand-roll `toLocaleString('en-US')`/relative-time/pluralization strings (~228 unindirected
  literals) instead of `Intl.NumberFormat`/`Intl.RelativeTimeFormat`/`Intl.PluralRules`, and
  `[preferences].language` does not exist in config yet — both fold directly into the i18n foundation task
  above. Decide and record in the i18n architecture ADR whether `$`/period cost formatting stays fixed
  (English/US) under a `tr`/`es`/`fr`/`de` locale, or localizes too.
  *(S · onboarding + Home chrome string literals, `config-spec.md`; #73, #261, #262, #263)*
- Diagnostics/`--json` output stays English-stable (machine contract); localization applies to the
  interactive surfaces.

**Acceptance:** `/settings` edits persist atomically and round-trip; the curated `models_in_use` set
filters `/models` to the chosen models (unset ⇒ all, back-compatible); `show_pricing` defaults off and
hides only the picker's `$/MTok` badge (never `/cost`, never `models pricing`, never an unpriced-model
safety warning, never `--json` output); themes switch live incl. the
accessibility pair; the color-free path stays legible; `NO_COLOR` gating is consistent across every style
prop including `bold`, `NO_COLOR=''` is honored as set, every status/warning glyph (including `/doctor`'s)
has an ASCII-degrade form, and no pictographic emoji renders unconditionally; interactive surfaces run
fully in the shipped locales (`en`, `tr`) with CI-enforced key parity across every catalog key; diagnostics and `--json` remain English-stable per
[ADR-0049](../../decisions/0049-cli-machine-output-contract.md); the machine-output contract is
character-for-character unaffected. **Required ADR:** i18n +
theming architecture.

### 2.6.M — The first-class toolbelt: breadth + rendering

**MVP-7 · 2026-12-15.** [PR #107](mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15)
delivered both search routes, bounded page reads and source inspection on
`main`. The [integration results](mvp-7/results.md) identify the remaining
production checks for each profile.

**MVP-3 implementation checkpoint (2026-11-12):** its selected filesystem,
rendering and startup-mode slice is independently accepted on `development`;
the [checkpoint](#mvp-3-development-implementation-checkpoint-2026-11-12)
records delivered steps, review/security evidence and required PR CI/maintainer
review. The broader toolbelt bullets retain their existing later milestones;
command permissions are MVP-4 and web activation is MVP-7.

At planning time the registry had 13 built-ins. It lacked file editing, content search,
file discovery, a task list and structured questions. The original `web_search`
had no credential resolver. Every addition is engine-pure (Zod args, `llmVisibleParams`,
policy class, bounded results), documented in
[built-in-tools.md](../../reference/shared-core/built-in-tools.md), selectable in agent/workflow YAML, and
sits under the existing governance floor (advertise-filter + fail-closed approval + protected-path/
sensitive-read floors).

**Tasks:**

- **`edit_file`** — exact old→new string replacement (+ `replace_all`, uniqueness guard, read-before-edit
  safety), `fs_write`-governed with a **diff preview** at the approval prompt. The single biggest gap.
- **`search_files`** — bounded in-house content search (workspace-jailed, sensitive-read floor,
  ignore-file-respecting; linear matcher — no regex-DoS surface), idempotent.
- **`find_files`** — glob file finding across the tree (mtime-sorted, bounded), idempotent — promoting the
  current read_file/list_directory glob options into a first-class discovery tool.
- **Todo/plan tool** — a structured, session-scoped task list the model maintains, rendered as a live TUI
  checklist (persists across compaction); ungoverned (no host arm).
- **`ask_user`** — *(Superseded in its timeout, key and shape details by [ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md),
  Accepted 2026-11-16: no timeout, `Esc` stops the turn and `Ctrl+S` skips, multi-select, tabs with a Review tab, one to four questions; the question and answer are stored with the session, [ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md).
  The text below is the original plan.)* a structured mid-turn question (options + free text) on interactive surfaces via a
  keyboard-owning overlay; typed `tool_unavailable` on non-interactive surfaces; workflows keep
  `human_gate`. When the agent emits `ask_user` mid-turn, the engine **pauses the turn** (stops
  streaming, holds the in-flight state), renders the overlay, waits for user input, then **resumes**
  the turn with the user's answer injected as the tool result — so there is no keyboard-ownership
  race between streaming tokens and the overlay. A turn paused on `ask_user` shows
  `Waiting for your input…` in the transcript; a timeout (configurable, default 5min) auto-dismisses
  the overlay with a `timed_out` error the agent can handle.
- **`web_search` activation** *(interactive implementation complete in PR #107)*.
  [ADR-0215](../../decisions/0215-offer-account-free-search-through-one-selected-route.md) selects
  [one project search choice](mvp-7/search.md#one-task-with-distinct-execution-paths).
  Under [ADR-0224](../../decisions/0224-review-built-in-web-requests-at-use.md)
  built-in account-free search uses the fixed Exa MCP endpoint on demand
  without registration. An explicit guided attachment retains its own
  permissions and Auto grant. A personal Exa API account requires explicit
  selection. A known URL uses an independently authorized read.
  - The [original GET path](mvp-7/baseline.md#what-can-be-demonstrated-today)
    predates the controlled [typed POST and effect handling](mvp-7/web-execution.md#search-dispatch).
    Standalone and Home chat resolve the selected account for the approved
    operation. The workflow restriction in `build-engine.ts` and general
    HTTP policy remain separate. See [setup and management](mvp-7/experience.md#search-setup)
    and the [built-in reference](../../reference/shared-core/built-in-tools.md).
  - Production access remains closed pending [native and service qualification](mvp-7/results.md#what-remains-to-qualify).
- **Historical G30 finding about `allowedDomains` for chat** *(original review,
  structurally the same gap as the `web_search` activation above):* `http_request` is advertised to chat
  agents (`wireEgressOs=true` for `chat-read-write`), but only `allowed_commands`/`allowed_command_globs`
  are threaded into `chatToolPolicy` (`session-host.ts`) — there is no config path to ever populate
  `allowedDomains`, so every `http_request` call deterministically fails `domain_not_allowed` before the
  approval prompt even renders, defeating the ADR-0057 approval-floor investment. Wire an `allowed_domains`
  config path alongside the credential-resolver activation above — the same fix pattern.
  *(S · `apps/cli/src/chat/session-host.ts` (`chatToolPolicy`); G30)*
  *(pulled forward, 2026-10-19)*: G30 is not 2.6.M work any more. The approved Wave 3 plan lands it in
  [Phase 2.5.5 execution row 13](phase-2.5.5-hardening-and-remediation.md#proposed-implementation-increments) under
  Accepted [ADR-0112](../../decisions/0112-chat-network-grants-and-onboarding-state-are-operator-owned.md): a
  global-only `[chat_http].allowed_domains` with live narrowing authority, explicitly **not** coupled to the
  credential-resolver or `web_search` activation above. The prescription in this bullet is historical.
  [MVP-7](mvp-7/implementation-log.md#g30-row-13a) delivered all three
  G30 increments under controlled conditions.
- **`extra_roots`** *(pulled forward, 2026-10-12)*: invocation grants and committed narrowing selectors are accepted in [Wave 2 Step 2](phase-2.5.5-hardening-and-remediation.md#step-2-acceptance--2026-10-12). Config never grants authority.
- **Tool-call rendering v2** (with 2.6.F's renderer): keep the collapsed one-line annotation as the
  default, add a **details view** (a `/details` toggle or transcript overlay) revealing *sanitized,
  bounded* target/arg previews and result summaries, and **diff rendering** (width-adaptive stacked /
  side-by-side) for `edit_file`/`write_file` at the approval prompt and in details. This deliberately
  revises 2.5's never-render-args posture — it is sanctioned only via the ADR + a security review (every
  string through the shared sanitize floor; secrets structurally excluded; bounded).
  - **`write_file`'s approval flow has no diff/preview and is silent in `auto` mode** *(review finding,
    high — a real blind spot on the highest-consequence built-in tool)*: `write_file`'s approval card
    shows no diff or content preview of what will be written, produces no post-write trace event, and is
    silent end-to-end when running in `auto` accept-edits mode. Close it as part of render v2's diff
    rendering, even though `write_file` predates this workstream.
    *(M · built-in tool registry (`write_file`), the render-v2 diff component; #305)*
- **Target-scoped approval cache**. The filesystem follow-up remains
  separate. [ADR-0217](../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md) rules out
  reusable per-tool or per-host approval for MVP-7 network calls.
- **Dynamic `invoke_workflow` from within a workflow agent node** — **not a 2.6.M deliverable, and not a
  2.6.P one either.** It is tracked *alongside* 2.6.P (workflow composition), whose `subworkflow` node and
  nested-run event namespace are its natural home, but the capability itself is **deferred past Phase 2.6**
  (D57): 2.6.P's ADR records the deferral and its rationale rather than implementing it. (`invoke_agent` is
  wired for chat in 2.6.N — agent spawning is separate from workflow composition.)
- **Default chat agent grant review**: widen the built-in agent's grant to the new idempotent read tools
  (search/find/todo); write/exec/egress stay opt-in via mode + approval.
  *Direction set 2026-11-04 (D62, see [MVP-A14](#cli-mvp-additions--2026-11-04)):* the built-in agent also gets
  `write_file`/`edit_file` and `run_command` under the approval card; this lands only with its ADR-0057 amendment and
  security review.
- **D49 decision for MVP-7** · 2026-12-13. The
  [comparison of Web access paths](mvp-7/baseline.md#ways-to-reach-the-web)
  supports no default exemption for `curl`, `wget`, `httpie` or `xh`
  on either built-in or authored agents. A direct command can avoid account
  setup but cannot provide uniform destination review, credential handling
  or source evidence across installations. The selected account-free route
  addresses first use while retaining explicit network permission. Existing
  reviewed command grants keep their own policy. [ADR-0217](../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md) records the decision.

**Acceptance:** the toolbelt covers read / edit / search / find / exec / web / todo / ask-user /
`invoke_agent` (now wired for chat — 2.6.N); each tool
is YAML-selectable and correctly mode-gated on every **surface that wires its capability arm** — egress/OS
tools on the chat surfaces only, with 2.6.A's pre-flight rejecting an egress/OS grant in an authored workflow
rather than shipping a permanent `tool_unavailable`; render v2 ships with diffs and the details
toggle behind a passed security review, including `write_file`'s approval card (content diff/preview, a
post-write trace event, and visibility in `auto` mode); a chat `http_request` call reaches the approval
prompt instead of deterministically failing `domain_not_allowed`; the filesystem approval cache is target-scoped and MVP-7 network decisions are never reusable per-tool or per-host approvals. The
tool-gap table in the research record is closed or explicitly deferred per item. **Required ADR:** toolbelt
additions + tool-render/approval-preview contract (extends ADR-0029/ADR-0057 posture).

### 2.6.N — Child-session foundation: catalog spawn, standardized I/O, lineage

Close the largest deliberate parity gap — in three workstreams (**2.6.N / 2.6.O / 2.6.P**, split from a
single over-large 2.6.N on 2026-07-09 along a safety gradient: **N is the safe mechanism**, **O the
high-risk model-generated-and-executed half** with its own security review, **P the schema-versioned
workflow-composition half**). 2.6.N is the foundation: let a chat session spawn a **catalog-resolved**
sub-agent — user-initiated or model-driven — with a standardized I/O contract, parent-child lineage, cost
roll-up, scoped cancellation, and the host artifact-store substrate. **On-the-fly generation is deliberately
NOT here** (2.6.O); **the authored `subworkflow` node is NOT here** (2.6.P). Requires a dedicated ADR
before implementation.

**Tasks:**

- **Child-session ADR (foundation)**: record independent start, explicit dependency wait, steering,
  recovery, result delivery and cleanup. Add parent-child lineage and cost attribution. Decide separate
  scopes for interrupting a turn, cancelling a child, ending a conversation and closing the host. A child
  failure is visible to the parent and leaves independent parent work available. Pass explicit task
  context as provenance-labelled input under the child's authored prompt. Specify visible progress and
  authorized output details. Use the [child execution analysis](../../analysis/chat-child-execution-2026-12-04.md)
  for acceptance scenarios. Extends ADR-0024 (AgentSession) and ADR-0036 (event bus).
- **Standardized agent/workflow I/O contract**: define a canonical I/O contract that every agent and
  workflow honors — a structured input (task description + optional context and file references) and a
  structured output (result text + optional artifact references + optional error). The exact schema is
  authored once in `@relavium/shared`, consumed by the engine's `invokeAgent` delegate, and documented in
  its **one canonical reference spec** under `docs/reference/` (the phase doc never restates it). Existing
  workflow `inputs`/`outputs` map to this contract: a workflow's declared `inputs` schema is the validation
  gate; its `output_mapping` shapes the result. Agents without declared schemas get a free-form text
  contract. Standardized I/O means any agent can invoke any other without ad-hoc prompt engineering — the
  contract is the interop surface, and it is the seam 2.6.O's generation and 2.6.P's `subworkflow` node both
  target.
- **Engine: `invokeAgent` delegate wired for chat — catalog-resolved only**: inject `ctx.invokeAgent` into
  the `AgentSession`'s tool dispatch context. Resolve the catalog agent and submit a child session with
  explicit input and durable lineage. Return its identity and launch status to the caller. Deliver the
  bounded outcome and result separately to the parent, including when it is busy or later reopens.
  The parent and the person may send addressed follow-ups, inspect or wait for the child. A missing
  catalog entry returns a typed error. 2.6.N admits one active child alongside the parent. 2.6.O adds
  sibling fan-out and generation of a new one-off definition.
- **Artifact management and the host artifact-store port.** The 2026-07-09 two-root model separates
  project files and private host files by ownership. Under the 2026-12-04 direction, recoverable work
  keeps the private state it needs across composer and process lifetimes.
  - **Project `.relavium/`** (walk-up-discovered) — the **user-facing, committable** artifacts (authored
    workflows/agents the user reviews and commits). Unchanged.
  - **A private device-level root** under `~/.relavium/` for per-session scratch and larger retained
    artifacts where required. Isolate by owner. Cleanup can discard scratch when the owner retires.
    The ADR must define retention for recoverable children, admitted definitions, checkpoints, and
    pending deliveries before reclaiming their state. Evaluate the existing history store for bounded
    snapshots and metadata using the [retention analysis](../../analysis/chat-child-execution-2026-12-04.md#generated-definitions-project-catalog-and-retention).
  - **Core-purity (rule #5):** `packages/core` cannot know `~/.relavium/` or do filesystem I/O. The engine
    defines an **artifact-store port** (write/read/list/cleanup keyed by `parentSessionId`); the **CLI
    host** implements it against the central root, injected like the `MediaStore` / `Checkpointer` ports.
    "Relavium-core's central dir" is therefore a host-provided port, not an engine path.
  - **fs-floor prerequisite (L605; pulled forward 2026-10-12):** the [Wave 2 Step 2 acceptance](phase-2.5.5-hardening-and-remediation.md#step-2-acceptance--2026-10-12) records the exact host-issued private scratch descriptor/factory and removes automatic global tmp provisioning. It replaces the historical inert `FsHostConfig.tmpDir` prerequisite; no basename or general home-anchor exemption is granted. Lexical/canonical containment, pinned identities, POSIX private-directory checks and nested floors apply; Windows retains the owner-controlled profile/ACL assumption. Independent Step 2 review and platform gates are accepted. This supplies no ordinary-chat allocator or child lifecycle: production provisioning, per-parent isolation, join, cleanup and recovery remain 2.6.N obligations.

- **Chat UX for sub-agent spawn (foundation)**:
  - **Model-driven or user-driven start.** `invoke_agent` and `/spawn <agent> <task>` lead to the same
    host-owned activity and result projection. See the [background work UI proposal](#background-work-in-chat-ui-proposal).
  - **Permission model + hard guardrails (bind everything, incl. 2.6.O)**: bound a child's effective
    authority by the parent grant and the child's own host policy. The ADR must define any allowed
    grant reuse and respect scope and approval lifetimes. Route a child's information request or
    approval to the originating chat with its identity. Apply required approval through the owning
    host and the operator action it requires. Two engine-enforced limits, one fixed and one
    tunable: maximum nesting depth is **3** (parent → child → grandchild; a grandchild cannot spawn further)
    and is **not configurable**; maximum concurrent children per turn is a **configurable ceiling**
    (default **5**). Fixing the depth bound — and giving the concurrency ceiling a known default — lets
    downstream UX (error messages, history tree views, cost indentation) design against stable limits from day one.
    **Analysis gate:** test a child trying to widen its mode, parent or queued text offered as approval,
    and a response targeting a stale or different request. *(The generated-agent self-grant case is 2.6.O.)*
- **Cost attribution**: child run costs (tokens, tool usage) roll up to the parent's `cost:updated` event
  with a `childRunId` discriminator. `/cost` shows a hierarchical breakdown (parent total, then per-child
  contributions indented); the 2.6.H run-history drill-down includes child runs as expandable rows.
- **Child interruption / partial output**: distinguish cancellation, recoverable pause and terminal
  failure. Surface authorized, bounded partial work and unsupported or uncertain effects. Ordinary
  parent-turn interruption does not target the child. Continue an eligible child from the last safe
  durable boundary under the effective limits and authority. Retain lineage and prior spend.

**Acceptance:** launch a catalog agent from chat and finish an independent parent operation while it
runs. Deliver an addressed follow-up, route a child information request and an approval, and recover the
child's result across reopen. Demonstrate eligible continuation after interruption and scoped cancellation.
Keep durable lineage, cost roll-up, the host artifact boundary and the depth and concurrency ceilings.
**Required ADR:** child-session foundation (extends ADR-0024 and ADR-0036).

#### Background work in chat UI proposal

**Surface increment, 2026-12-05.** The Home-hosted chat can return to its
composer after an operator-confirmed authored workflow launch and inspect or
stop the existing hosted run through
[`/activity`](../../reference/cli/chat-session.md#hosted-workflow-activity-in-chat).
This reuses the single Home workflow owner and does not activate child
sessions, model-directed workflow launch or generation. Two independent
review rounds checked the surface increment; the native confirmation and
non-cancelling watch dismissal, actual completed run output, Home composer
retention, and typed routing in both terminal renderers have focused local
evidence. The last broad CLI run passed 32,270 tests (83 skipped); three
assertion failures from the changing implementation/notice expectations
were corrected and passed their final focused regression. CLI typecheck,
changed-file lint and build passed. The proposal below remains the wider
workstream scope.

**Design proposal, 2026-12-05.** The existing plan proposes transcript status and child details.
The Home can already show and inspect a hosted run. This proposal covers the user's complete loop in
the originating chat. The [child execution analysis](../../analysis/chat-child-execution-2026-12-04.md)
owns the lifecycle options. The N and O ADRs will settle the implementation and the key bindings.

**Keep the composer in place.** Show one host-owned `Background work` row immediately above the
composer while this chat has active work, unresolved requests or new results. Group by `running`,
`needs you`, `can continue` and `new results`. At narrow widths keep the next actionable count and the
entry point. The parent status identifies its own work or names the child it is explicitly waiting for.
The user can still write. Launch, new requests and terminal outcomes get a short transcript marker
with the work's name and an action where appropriate. Progress and logs stay in detail. A waiting
clock never writes transcript history. A quiet chat omits the row when it has nothing actionable.

**Use the existing surface language.** The compact row leads to a user-opened, centered work picker.
`/activity` and `Ctrl+X` then `a` are candidate entry points. Verify them against the existing palette,
input queue and terminal key behavior. The picker covers the originating conversation, groups items
by next action, and keeps selection by work id as states change. Show kind, name, status and next
action. Open one item's detail as a browsable screen. Reuse the workflow run view for workflow nodes,
logs and gates. Show an agent's state, last safe progress, model, elapsed time, spend and authorized
output in its detail. Leave `/details` scoped to tool calls and `/agent` scoped to the bound agent.
Use one keyboard owner and the existing popup and sheet hosts. Entering the proposed work picker
during a parent turn needs a narrow host review because current popups generally open between turns.
The picker reads host state while the parent executes. It preserves the parent's draft, queue,
attachments and scroll position. [CLI surface language](../../reference/cli/surface-language.md)

| User goal | Proposed interaction |
|---|---|
| See what just started | Show a compact receipt with kind, name and starting state. If a workflow needs launch approval, show `needs approval` until the confirmed definition starts. Keep automatic scheduling delays separate from a required decision. |
| Steer a running agent | Open `Send to <agent>` on that item's detail. Name its target in the input and acknowledge `Queued for <agent>`. Show a separate delivered state when the child consumes it. Preserve the main composer and the child draft separately. Workflow inputs stay at their authored entry or input gate. |
| Resolve several simultaneous requests | Keep `needs you` visible, with the oldest pending requests first. Select a specific request to open its docked question or approval sheet. Show who asks, why, what scope will change and how long it has waited. Closing leaves it pending and restores the former focus. A newly arrived request never takes the keyboard from the composer or an open sheet. |
| Read a finished result | Keep the terminal marker and authorized result reachable after reopen. Detail distinguishes `Ready for the parent` from `Delivered to the parent`. Reading the result is independent of the model consuming it. Saving a reusable workflow is an explicit reviewed action. |
| Recover after a disconnect | Show why the item stopped and which progress was retained. Use `Continue from checkpoint` or `Continue from last saved turn` only when eligible. Show `Run again` as a separate confirmed action with a new linked run. An uncertain external effect receives its own attention reason. |
| Stop or go back | Esc returns one level and preserves work and drafts. `Stop this work` identifies the selected child and uses the applicable confirmation. Stopping the parent turn keeps independent children available. A parent waiting for a result can leave that wait through its own scoped action. |

**Approval and focus.** Opening an item inspects it. The operator intentionally opens a sheet for a
particular request. The owning host enforces its existing keys, painted-frame acknowledgement and
confirmation guards. A stale request or an item that settled elsewhere invalidates its controls.
Existing workflow input, budget and human-gate behavior governs the answer. Fixture the case where
an approval appears just after a queued prompt or while a different sheet owns the keyboard. For
the web review preview, announce state changes without moving focus and restore focus when a dialog
closes. [W3C status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) ·
[W3C dialog focus](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)

**Alternatives considered.** A persistent split pane keeps several jobs visible but costs transcript
width and gives every result the weight of the main task. Inline-only branches keep eyes on the
transcript but make a pending request hard to find after scrolling or reopening. The compact row and
on-demand detail support both monitoring and deep inspection in the existing single-column chat.

**Findings from the terminal UI comparison, 2026-12-05.** Keep a shared entry point for all work
associated with this chat, with a direct jump from its transcript marker. After entering a child, make
the input target explicit and provide a direct return to the parent with its draft intact. Fold repeated
message and progress events in detail. Give workflows a run → node → detail path with counts when the
denominator is known. Distinguish a child's idle report or partial result from work that has settled.
Show pause reason, attempt and retained progress together so `Continue` and `Run again` describe
different actions. List one-off and saved-workflow executions together for this chat, with their
origin on the run detail. The project catalog lists saved definitions. Give one-off runs the same
inspection and recovery entry points, and offer explicit save where the definition can be promoted.

**Review evidence.** In both chat hosts and renderers, exercise a long draft while a child completes,
navigation during an active parent turn, two simultaneous requests, a targeted child prompt, an
interrupted child and a reopen with an undelivered result. At 80×24 with color off, preserve a usable
draft, readable state, a reachable decision and visible escape keys. Test the terminal's narrower
fallback, stale or repeated keys, preserved scroll, and focus recovery after a concurrent state change.
2.6.N exercises catalog-agent flows first. 2.6.O adds generated work, sibling concurrency, and the
workflow-detail and gate path under the existing workflow-host policy.

### 2.6.O — On-the-fly generation + parallel orchestration (highest-risk)

2.6.O adds model-generated one-off agents and workflows and concurrent sibling execution. It builds on
2.6.N's independent child lifecycle and 2.6.B's authoring loop. Generated execution requires a dedicated
security review. The [child execution analysis](../../analysis/chat-child-execution-2026-12-04.md) records
the background workflow, recovery and result-delivery cases for the ADR. The
[background work UI proposal](#background-work-in-chat-ui-proposal) covers the common chat projection.

**Tasks:**

- **On-the-fly agent/workflow generation.** Use the authoring infrastructure to prepare a specialist
  when the catalog has no match, or a one-off workflow when the task needs a DAG. Validate before
  execution with 2.6.A's `validateAuthoredAgent` or `validateAuthoredWorkflow`. Preserve the agent
  validator's parent-grant clamp and apply the workflow host's authority and admission rules to runs.
  Expose the selected model route and govern what context it receives. Keep preparation and execution
  independent of the parent turn. Retain the admitted definition as private recovery state according
  to the ADR. Project publication requires a separate, reviewed save.
- **Generation security review (mandatory, dedicated — the plan's highest-risk surface):** generating and
  running model-authored agents is a **prompt-injection → code-execution** path. Untrusted content in the
  parent's context (a tool result, a fetched web page, a read file) can steer the model to generate an
  agent whose **system prompt itself** — model-controlled persistent instruction text — becomes a new
  injection surface, beyond "is the YAML schema-valid." The review must cover: (a) schema validity is
  necessary but not sufficient; (b) a generated agent's `tools:` list is **clamped to the parent's granted
  set** (narrow-only, never escalated — validator-enforced); (c) generated agents **never** carry secrets;
  (d) the generated system-prompt-as-injection-vector explicitly, with the untrusted-content provenance
  boundary (ADR-0060's taint model is the relevant precedent). This is the gate the capability ships behind.
  **Analysis gate:** measure (a) generation success rate on a representative task corpus, (b) that
  malformed generated YAML never reaches execution (the pre-flight is the gate), (c) generation latency
  acceptable for an interactive turn.
- **Parallel sub-agent spawn.** Multiple children run concurrently within the ceiling, each with its
  own visible status and result. The parent can continue independently and wait where a dependency asks
  for one or several results. The ADR must decide how a requested group wait handles sibling failure,
  timeout, cancellation, and completed partial results. Preserve the workflow host's separate
  concurrency boundary for hosted runs.

**Acceptance.** A one-off agent and a one-off workflow pass pre-flight, run independently of the
parent, and deliver results to the originating chat. Exercise gated workflow resume and show a clean
project catalog. Reject generated agent definitions with unknown tools, uncatalogued models, secret
values or grants wider than the parent's. Demonstrate sibling overlap and explicit dependency waits
under the chosen error policy. **Required ADR.** On-the-fly generation and parallel orchestration,
with the dedicated security review, tool-grant clamp, and ADR-0060 provenance boundary.

#### Attended text and sibling observation · 2026-12-30

[ADR-0284](../../decisions/0284-review-generated-work-and-join-independent-children.md)
covers both paths. The [attended pilot](phase-2.7/qualification-results.md#eh--attended-text-pilot)
uses one-shot agents and private text workflows with reviewed destinations,
a bounded return and an independent recovery record. The
[implementation log](phase-2.7/implementation-log.md#eh--generated-text-work-and-sibling-waits)
records the generation review, authoring trials and earlier reader checks.
The [worker wait](../../reference/cli/chat-session.md#wait-for-workers)
leaves sibling questions with the existing immediate parent. It adds no
workflow concurrency or implicit permission to synthesize partial results.
The pilot covers this local attended profile. Broader generated execution
and phase-wide qualification remain separate.

#### First delegation increment — 2026-12-05

The first vertical slice of 2.6.N (with 2.6.O's safe, read-only half) is implemented and on
`development`: the delegation host, the standardized I/O contract, catalog and ephemeral read-only
workers, five-worker fan-out, automatic result delivery, the Home `/activity` worker rows, and the
reviewed project/library save. Decisions: [ADR-0200](../../decisions/0200-chat-delegation-runs-on-independent-read-only-child-sessions.md)
and [ADR-0201](../../decisions/0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md);
the canonical contract is [delegation-io.md](../../reference/contracts/delegation-io.md), and the chat
behavior is in [chat-session.md](../../reference/cli/chat-session.md#delegated-work-in-chat).

**Landed:** independent `AgentSession` children behind `invoke_agent` and `delegate_task`; the list/status/
control/save tools; the read-only tool floor and parent-offer clamp; launch receipts and typed refusals;
batched, deduplicated result delivery into the parent model; a per-child budget slice and launch refusal
near the parent cap; `/activity` worker listing, detail/result and stop; a validated project save and a
tool-free personal-library save; and the full test/doc set.

**Still owed after the first increment:** child questions/approvals, write/exec workers, nested children,
durable lineage/recovery and generated workflows.

#### Second delegation increment — 2026-12-06

The second slice adds the interactive observation surface and the two safe capabilities that do not need a
child effect identity: a relayed `ask_user` and nested workers. Decisions:
[ADR-0202](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md) and
[ADR-0203](../../decisions/0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md); the
canonical behavior is [delegation-io.md](../../reference/contracts/delegation-io.md).

**Landed:** an agents dock in both chat hosts, opened by `Down` on an empty composer and usable while a turn
runs; a stand-alone `/activity` with full result wrapping and `[c]` copy; a worker `ask_user` relay answered by
the parent model through `ask_user` and `delegation_control {action:'answer'}`; nested `DelegationHost`s up to
depth three under one shared `DelegationTree`; operator-editable `delegation_max_active` (default 20, `0`
unlimited), `delegation_max_depth` (default 3), and optional per-chat/per-worker cost and token budgets (off by
default) in `/settings` → **Agents & budgets**; a turn-boundary token cap; result delivery guarded as `ask`
when the chat acts without cards; and the review corrections listed in the implementation log.

**Still owed (2.6.N / 2.6.O):** child approvals; write/exec/egress/MCP workers behind a consent design and a
durable child effect identity; durable child transcripts, lineage events (`childRunId`), recovery across a
process restart, the private artifact store, strict shared budgeting and cost roll-up into `/cost`; and the
model-facing researched workflow-generation path with its dedicated security review. The full 2.6.O ADR and
security review remain the ship gate for generated execution.

#### Model-authored workflow request — 2026-12-06

The main interactive chat gained the narrow, safe half of the model-facing workflow path while 2.6.O's generated
execution review remains open. Decision:
[ADR-0204](../../decisions/0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md); the canonical
behavior is [chat-session.md](../../reference/cli/chat-session.md#model-authored-workflows-in-chat) and the tool
contract is [built-in-tools.md](../../reference/shared-core/built-in-tools.md).

**Landed:** `author_workflow { slug, yaml }`, which parses strict YAML, validates it as a generated workflow
(read-only project tools only, no secrets, no MCP, manual trigger, text only, sandboxed scope) and publishes it
through the reviewed no-overwrite write behind the ordinary `fs_write` card; `run_workflow { yaml, inputs? }`, which
runs the generated workflow inside the turn on a `chat-read-only` host and returns its output nodes, node summary,
spend, tokens and duration, with a human gate, secret, output write, effectful grant or a tool outside the chat's
own offer refused before the engine starts; `run_workflow { workflow }`, a catalog slug only, which queues the request and opens the ordinary launch view
after the turn for the operator's confirmation, inputs and secret prompts; the tabbed **work sheet**
(Agents/Workflows) opened by `Down`, each worker's operator-only chat flow, and an inline run's generated
definition, node status and bounded output; the product-owned built-in `workflow-authoring` skill
(ADR-0205) with its tool pointer; the field-named multi-issue authoring refusals; the workflow tools are absent
on every delegated worker and every host that did not wire delegation; `/activity` (and the work sheet) now
opens while a turn runs, with the stop/watch actions still turn-gated; the ADR-0148 dated note and the
reference updates.

**Still owed:** the 2.6.O generated-execution security review for **effectful** execution; unconfirmed effectful
execution; durable child/workflow-run lineage; the `subworkflow` node + `schema_version` 1.1 (2.6.P); and dynamic
`invoke_workflow` (D57 remains deferred). The inline read-only path's boundary and its remaining independent
sitting are recorded in ADR-0204.

### 2.6.P — Workflow composition: the `subworkflow` node + `schema_version` 1.1

Authored **workflow-in-workflow** composition — a workflow invokes another as a sub-graph via the
`subworkflow` node — plus the additive schema-version bump that makes it authorable. Separable from the
chat-side orchestration (N/O) because it is a **YAML-surface, schema-versioned** change with its own
migration story; depends on 2.6.N for the parent-child lineage substrate.

**Tasks:**

- **Wire the `subworkflow` node + `schema_version` 1.1** *(mechanics + decision finalized 2026-07-09 by
  the schema-version analysis)*: the `subworkflow` engine node type is **already reserved**
  ([node-types.md](../../reference/shared-core/node-types.md) — `subworkflow_config` =
  `{workflow_id, input_mapping, output_mapping}` is spec'd; it is in `ENGINE_NODE_TYPES` but not the
  authored `WORKFLOW_NODE_TYPES`). Promote it to the authored surface behind **`schema_version` 1.1** — a
  **first-of-its-kind, additive, opt-in** bump. **Finalized decisions:**
  - **Additive / opt-in, never force-migrated.** `WorkflowSchema.schema_version` (`z.literal('1.0')` today)
    becomes version-aware (accepts `'1.0'` **or** `'1.1'`); `subworkflow` authoring gates on `>= 1.1`. **1.1
    is a strict superset of 1.0** (adds an authorable type, changes nothing existing) — so **existing 1.0
    files stay valid as 1.0 and are NOT force-migrated**; a file declares 1.1 only when it uses a 1.1
    feature. This is the only design consistent with "workflows are versioned, git-committable public-API
    objects" — old files must keep working (the `workflow.ts` comment already anticipates "evolution across
    `schema_version`s … via the version literal and a migration path"). A 1.0 file using `subworkflow` is
    **rejected** (must declare 1.1) — the strict-validation contract (ADR-0023) holds.
  - **1.1 promotes `subworkflow` ONLY — NOT `loop`.** The invariant is **authored surface == executable
    surface**: a reserved engine slot graduates to authorable only in the version that **also ships its
    handler**. `subworkflow` ships an executable handler here, so it graduates; `loop` has no handler in
    Phase 2.6, so promoting it would create a "parses under 1.1 but fails at runtime" trap — exactly the
    anti-pattern reserved-rejected-at-parse avoids. `loop` stays a reserved engine slot, promoted to
    authorable only in the future version that ships its handler (a later 1.2). This keeps `schema_version`
    an honest capability marker.
  - Establishes the **first version-migration path** in the codebase (there is none today): the parser
    accepts both versions, the [workflow-yaml-spec](../../reference/contracts/workflow-yaml-spec.md) grows a
    v1.1 section, and a migration note documents "1.0 files need no change."
- **The `subworkflow` handler + nested-run events**: a `subworkflow` node references another `.relavium.yaml`
  by path or catalog id, passes mapped inputs, and collects mapped outputs — like a `tool` node routes
  data, but executing a full nested workflow DAG. The child run is recorded with `parentRunId` (2.6.N's
  lineage); its `run:*` events nest under a `run:child_*` namespace (or the bus carries a `parentRunId`
  discriminator — decided in the ADR). This enables **arbitrary workflow composition** — pipelines built
  from smaller, independently testable units without the engine knowing any workflow's domain.
- **Dynamic `invoke_workflow` from a workflow agent node — DEFERRED past Phase 2.6** *(decision D57,
  recorded in [current.md](../current.md#wave-gating-decisions))*: a running workflow's agent node selecting
  a sub-workflow at runtime by model judgment is exactly the unauthored composition that 2.6.P's
  *authored surface == executable surface* invariant exists to prevent, and it has no cost-governance
  boundary yet. **2.6.P ships the authored `subworkflow` node only.** Its ADR records the deferral and the
  rationale rather than deciding the design; reopening it needs its own ADR + security review covering
  (a) target selection, (b) the nested-run event namespace, and (c) cost/resource governance. Tracked in
  [../deferred-tasks.md](../deferred-tasks.md).

**Acceptance:** a workflow invokes another via an authored `subworkflow` node under `schema_version: '1.1'`;
existing `schema_version: '1.0'` files parse **unchanged** (no forced migration); a 1.0 file using
`subworkflow` is rejected with a version-hint error; the child run carries `parentRunId` lineage and its
events attribute to the parent; the parser/spec/migration-note establish the reusable version-migration
path. **Required ADR:** `subworkflow` node + `schema_version` 1.1 additive migration (new — the
first versioned-schema bump; the nested-run event namespace; the recorded deferral of dynamic `invoke_workflow`).

<a id="phase-2-6-q"></a>

### 2.6.Q — Dynamic model-catalog enrichment (models.dev): per-model capability matrix + pricing long-tail — 🟡 **P1–P5 landed (PR #76, 2026-07-26); P6 and the `/settings` → `/models` toggle open**

> **MVP-9 scope direction, 2026-12-04 (D104).** The [MVP-9 plan](mvp-9.md) owns adoption, migration
> and retirement of this catalog path for the CLI MVP. The existing runtime follows the accepted
> ADRs recorded below until its replacements are accepted and implemented.

Added **2026-07-11** from three maintainer manual-test findings that share one root cause — **Relavium has no
per-model economics or capability data beyond a ~12-entry hand-maintained registry**, and no provider API
returns either. The full design analysis (five alternatives, the recommended hybrid, the security surface, and
six open ADR questions) is in
[models-dev-dynamic-catalog-enrichment-2026-07-11.md](../../analysis/models-dev-dynamic-catalog-enrichment-2026-07-11.md);
this workstream is its execution. Scope is **enrichment, not extensibility** — it attaches richer data to the
models the four shipped adapters can **already** call and to ADR-0065 custom endpoints; it adds **no**
`ProviderId` (the enum stays closed). The three findings resolve into **two separable payloads**:

- **Capability matrix** (fixes findings **F3 + F4**, near-zero risk — *ship first*): today reasoning-effort
  capability is a provider-global **binary** (does the model reason at all?), never a per-model set of
  *accepted* tiers, so the `/effort` picker offers all five tiers to every reasoning model and the adapter
  attaches the chosen tier with **no clamp** — a model that rejects it returns an HTTP 400 that collapses to an
  opaque `error: validation` on the chat surface. The same blind spot leaves `max_tokens` unclamped against any
  per-model output ceiling. models.dev supplies `reasoning_options.values` (accepted tiers), `limit.output`,
  `temperature`, `structured_output`, `modalities` — the data to **clamp-or-reject before the wire**.
- **Pricing long-tail** (fixes finding **F5**, HIGH safety — *guardrailed, second*): any live-listed id absent
  from the static `MODEL_PRICING` gets `priceKnown: false`, and the pre-egress budget governor then **catches
  `UnknownModelError` and returns `{ kind: 'allow' }`** — so `max_cost_microcents`, a *safety* control, is
  **silently skipped on every check** for a reachable-but-unpriced model, and realized cost is swallowed too.
  models.dev's `cost.*` fills the long tail so the cap can enforce.

**Tasks:**

- **Cost-cap safety hardening** *(F5, data-source-INDEPENDENT — ship FIRST, before any fetch).* At the
  pre-egress governor (`packages/core/src/engine/budget-governor.ts`), distinguish a genuinely-unpriced
  self-hosted model (custom `base_url` — keep the deliberate allow-degrade, H4: never hard-fail a valid run)
  from a **reachable first-party** model the registry simply hasn't caught up to, and gate the latter behind a
  **strict-cap mode** so the blanket `UnknownModelError → allow` is not the only guard; re-enable realized-cost
  visibility (`fallback-chain.ts` no longer swallows the record once the id is priced). This closes the safety
  hole even before the models.dev tier lands.
- **Per-model capability payload** *(F3 + F4 — ONE work item).* Widen `ModelCatalogEntry` / `ModelPricing` and
  `modelSupportsReasoning` from a boolean to an **accepted-effort-tier set** plus `limit.output` and the
  temperature/structured-output/modality flags. Clamp-or-reject **before the wire**: the OpenAI adapter
  (`OPENAI_REASONING_EFFORT` / `buildCommonBody`) and the engine gate (`packages/core/src/engine/reasoning-effort.ts`)
  coerce/drop a tier the target model does not accept; `resolveGenKnobs` (`agent-runner.ts`) and the session
  path (`agent-session.ts`) clamp `max_tokens` to the model's output ceiling (mirroring the adjacent
  `gateReasoningEffort`), leaving an unknown ceiling as provider-default. Fix the OpenAI adapter to emit
  `max_completion_tokens` (not legacy `max_tokens`) for reasoning-capable ids. The `/effort` picker
  (`effort-picker.ts`) offers only the model's accepted tiers.
- **Non-opaque param errors** *(F3, near-term).* Before the full matrix lands, add a static accepted-tier
  bridge table for the known OpenAI reasoning ids to clamp, **and** stop rendering a bare `error: validation`
  for a param-400 (`chat-projection.ts`) — a static actionable hint mirroring `looksLikeContextOverflow`
  ("this model rejected the reasoning-effort tier — pick another via `/effort`"), weighing the deliberate
  privacy exclusion of provider `validation` text.
- **The models.dev pricing tier** *(F5).* Add a `'models-dev'` `PricingSource` and tier to the **pure**
  `mergeModelCatalog` (`packages/llm/src/model-catalog.ts`) with precedence **`registry > user > models-dev >
  none`** — the tier may fill unknowns but must **never** lower `priceKnown` or override a verified/user price.
  Surface a "community price — verify" provenance annotation in the picker.
- **Host-side fetch + bundled floor** *(F5).* Fetch `https://models.dev/api.json` **host-side**, extending
  `ModelRefreshService` (`apps/cli/src/engine/model-refresh.ts`) — **never** in `packages/core` or the pure
  parts of `packages/llm` ([CLAUDE.md](../../../CLAUDE.md) #5); TLS-only, unauthenticated GET carrying **no**
  keychain secret / prompt / model selection; the JSON normalized to Relavium types **before** the pure merge
  (no vendor type crosses the [ADR-0011](../../decisions/0011-internal-llm-abstraction.md) seam). Bundle a
  pinned snapshot floor (+ a committed CI regeneration script) as the offline/first-run default and the
  integrity fallback; integrity-validate the payload (reject non-object / empty / below-floor-count /
  shrank-past-ratio → last-known-good); ship a **disable-able** egress switch (local-first honesty).
- **The ADR** *(extends [ADR-0064](../../decisions/0064-live-model-catalog.md)).* Record the hybrid
  (bundled-floor + host-side runtime fetch), capability-first / pricing-second, the precedence + integrity
  rules, the disable-able egress, the SSRF floor if the URL is ever made configurable (rides
  [ADR-0065](../../decisions/0065-provider-economics-and-extensibility.md)), the new capability fields' canonical
  home, and resolve the six open questions — chiefly the **default egress posture** (on-by-default *fresh* vs
  opt-in *local-first*) and **clamp vs reject**. It closes the `error: validation` gap in
  [ADR-0066](../../decisions/0066-normalized-reasoning-effort-control.md). A **mandatory security review** of
  untrusted-community-pricing-into-a-safety-control is a co-gate.
- **Usage capture for streams that end without usage** *(added 2026-11-04, after the MVP; 2.6.C's open
  obligation, [ADR-0070](../../decisions/0070-durable-per-model-session-cost-attribution.md) §3 exceptions
  1–2).* Since W8, an egress that streamed content but ended without a usage chunk, and a mid-stream
  failure, carry `missing` or `partial` usage evidence
  ([ADR-0104](../../decisions/0104-unknown-provider-usage-is-durable-cost-uncertainty.md)): their realized
  money stays 0, and the money surfaces already qualify the total ("usage unknown for N calls") without
  inventing a quantity. What remains is capture: where a provider does report usage that an adapter still
  drops, if any, read it at the seam so the realized total stops under-reporting, and ADR-0070 §3's
  exceptions narrow with it. An estimate is out of scope here: it would need an ADR amending ADR-0104's
  rule that missing evidence contains no invented quantities. A PR #96 review found 2.6.C's "filed against
  2.6.Q" with no item here; the maintainer ruled this phase owns it, and the D64 round-1 review narrowed it
  to what W8 left (2026-11-04).
- **Tests:** an over-ceiling `max_tokens` is clamped per model; an OpenAI reasoning id uses
  `max_completion_tokens`; an out-of-range effort never reaches the wire and the picker offers only accepted
  tiers; a reachable-but-unpriced id gets a models-dev price so the cap applies (or is refused under
  strict-cap); a param-400 renders a non-opaque chat line; integrity validation rejects a shrunk/empty payload
  and falls back to last-known-good; a lint-fence + purity test prove the fetch never enters the pure packages.

**Acceptance:** a live-listed but registry-absent first-party model gets a models-dev price so
`max_cost_microcents` enforces (or is refused under strict-cap) — **F5 closed**; selecting **any** listed model
with **any** offered effort tier never produces an opaque `error: validation` (the picker offers only accepted
tiers; the adapter/engine clamps-or-rejects before the wire with a legible message) — **F3 closed**; an
over-ceiling `max_tokens` is clamped per model and OpenAI reasoning ids use `max_completion_tokens` — **F4
closed**; the fetch runs host-side in `apps/cli` only (proven by lint-fence + purity test), is disable-able,
integrity-validated, with a bundled snapshot floor; `ProviderId` stays the four adapters; no vendor type
crosses the `@relavium/llm` seam; precedence never lowers `priceKnown` or overrides a verified/user price; the
mandatory security review passes. **Required ADR:** Dynamic model-catalog enrichment (models.dev) — **new**,
extends ADR-0064; rides ADR-0065 (SSRF / user-pricing precedent) and ADR-0066 (the effort-capability payload);
[ADR-0011](../../decisions/0011-internal-llm-abstraction.md)-respecting (host-side data source, not a
`listModels` call). Mandatory security review is a co-gate.

## CLI MVP additions — 2026-11-04

The CLI MVP (decision D58, milestone M3.5, v0.2.0) is ordered in [current.md](../current.md#next-work--the-cli-mvp).
Most of its items already have a home in a workstream above. This section is the one home for the items that had
none, found by the 2026-11-04 review of the code at `5a328bca` and ruled by the maintainer
([priority reset](phase-2.5.5-hardening-and-remediation.md#mvp-priority-reset--2026-11-04)). Each belongs to the
workstream named in its row and follows that workstream's ADR and security gates. MVP-A24 to MVP-A30 were added
on 2026-11-08, when MVP-2 was re-planned around the Home
([ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md),
[MVP-2 plan](#mvp-2-plan--home-first-2026-11-08)).
MVP-A31 through MVP-A35 were assigned to [MVP-12](mvp-12.md) on 2026-12-14.
The [2026-12-16 review](mvp-12.md#readiness-on-2026-12-16) adds MVP-A36
through MVP-A39. The maintainer added [MVP-A40](mvp-12/diagnose-mode.md)
on the same date and [MVP-A41](mvp-12/dynamic-workflows.md) on 2026-12-17.
The maintainer also added [MVP-A42](mvp-12/agent-continuity.md) and [MVP-A43](mvp-12/chat-titles.md) on 2026-12-17.
The [evidence protocol](mvp-12/verification.md) covers MVP-A31 through MVP-A43. See [implementation decisions](mvp-12/findings.md#implementation-decisions--2026-12-17) for accepted ADRs and [integrated results](mvp-12/results.md) for the separate qualification status.

| ID | Workstream | Item and acceptance |
|---|---|---|
| MVP-A1 | 2.6.G | **Human run output.** `relavium run` and `logs` print the workflow's outputs on the human surfaces, bounded and through the shared sanitize floor; `--json` is unchanged. |
| MVP-A2 | 2.6.G | **The run id is visible.** The TTY run view and its final summary show the run id that `logs`, `status` and `gate` accept. |
| MVP-A3 | 2.6.B | **`/export` writes where workflows live.** It writes into `.relavium/workflows/` with a slug from the session title (no UUID file in the working directory) and offers to run the result. |
| MVP-A4 | 2.6.J | **The default model follows the stored key.** With no configured default, the chat model comes from a provider that has a key, and a missing key yields the actionable "no API key … `provider set-key`" error instead of an opaque credential failure. |
| MVP-A5 | 2.6.J | **`relavium chat` offers onboarding** when no key exists, without re-running the wizard on every launch when the keychain is unavailable (#55's loop stays fixed in its own row). **Home-first (2026-11-08):** the offer is the Home's in-TUI setup (MVP-A28), and the keychain-unavailable case is handled by MVP-A27 in MVP-2 itself ([MVP-2 plan](#mvp-2-plan--home-first-2026-11-08)). |
| MVP-A6 | 2.6.J | **Standard provider environment variables** (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`) are read after the `RELAVIUM_*` variables, never logged or echoed; [config-spec.md](../../reference/contracts/config-spec.md) is updated with the code. Key-custody review. **Settled 2026-11-08:** a standard variable is never applied to a provider with a custom `base_url`; interactive surfaces ask once before using one, and non-interactive paths use it directly ([MVP-2 plan](#mvp-2-plan--home-first-2026-11-08), decision 2). |
| MVP-A7 | 2.6.Q | **Interactive output budget.** No implicit 4,096-token cap on interactive Anthropic chat: the default is the catalog ceiling (not clamped: the chat's per-attempt deadline scales with it instead, ADR-0101 2026-11-06; chat surfaces only), with a `[chat].max_tokens` key; the budget estimate's interplay (ADR-0101) is checked. Recorded as a dated amendment to ADR-0101 (maintainer, 2026-11-05). |
| MVP-A8 | 2.6.M | **Truthful tool rows.** A failed tool call shows a failure mark, not ✓, and the assistant's text between tool calls stays visible. **Split 2026-11-08:** MVP-2 ships the mark; the text between tool calls lands with MVP-3's tool-call rendering v2. |
| MVP-A9 | 2.6.M | **Ranged reads.** `read_file` takes line or byte ranges and bounded output spills to a wired `ToolHost.outputStore`; its model-visible description matches the CLI's binary refusal. |
| MVP-A10 | 2.6.M | **Denials reach the model.** A user or guardrail denial returns to the model as a `tool_result` instead of ending the turn (ADR-0057 amendment, D67). |
| MVP-A11 | 2.6.M | **Configurable, finite ceilings.** Tool rounds, correction attempts and the session turn limit are configurable with conservative defaults and stay finite (ADR-0086). *(Refined 2026-11-19 by [ADR-0136](../../decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md): on a surface with a person the round limit is a checkpoint that asks to continue (default every 32 rounds, an absolute backstop of 256); where nobody can answer it is a hard stop (default 16); a repository can only lower the limits.)* |
| MVP-A12 | 2.6.E | **One keymap.** Ctrl+C interrupts the running turn, a second Ctrl+C ends the session, and Ctrl+C at a pending approval rejects it before anything else (keymap ADR, D68; supersedes the 2026-10-19 `/cancel` wording; approval-path sitting). |
| MVP-A13 | 2.6.M | **`[chat].default_mode`.** The starting mode is configurable (default `ask`), with a one-time hint that Shift+Tab changes it (ADR-0057 amendment, D62). |
| MVP-A14 | 2.6.M | **Default grant (D62).** The built-in agent gets the read, search and find tools, `write_file` and `edit_file` (hidden in ask/plan, per-call diff approval in accept-edits) and `run_command` under MVP-A15. [PR #107](mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15) adds [request-time review and Auto rules for built-in Web tools](../../reference/cli/command-permissions.md#interactive-network-actions). Lands only after the approval diff; ADR-0057 amendment and security review. *(Updated 2026-11-16 by [ADR-0130](../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md): the edit tools are offered in `ask` with a card on every call; `accept-edits` applies workspace file edits without a card; a repository config layer cannot choose `accept-edits`.)* |
| MVP-A15 | 2.6.G | **`run_command` approval card (D63).** A non-allowlisted command prompts once / for the session / to remember; remembered grants live outside the repository, in an operator-owned append-only file keyed by project root ([ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), 2026-11-19); accept-edits keeps prompting for allowlisted commands; headless paths stay fail-closed; `!` uses the same card. New ADR amending ADR-0029(a)/0061/0063, and a security sitting. |
| MVP-A16 | 2.6.D | **Project instructions.** A project instructions file (`AGENTS.md`) and an environment block enter the system prompt under explicit provenance rules (new ADR; independent of ADR-0060's `{{ctx.*}}`). **Amended 2026-11-29 (D86, D87):** "enter the system prompt" is read as "enter the model-facing context under explicit provenance" — a labelled user-role region, never `system` ([ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md), [ADR-0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md)); the scope grows to global and project layers, content-hash consent, scoped rules, skills and Notes (MVP-5 U3–U5, [plan](mvp-5.md)). |
| MVP-A17 | 2.6.E | **Session entry flags.** `relavium chat --model/--provider` and a one-shot prompt mode; headless stays fail-closed; both follow ADR-0110's compatibility rules. **Planned 2026-11-29:** MVP-5 unit 7 ([plan](mvp-5/unit-7-input-and-entry.md)), together with the type-ahead queue ([ADR-0157](../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md)). |
| MVP-A18 | 2.6.B | **A minimal `relavium init`** scaffolds `.relavium/` instead of being a dead command. **Home-first (2026-11-08):** `/init` in the Home shares its core and shows what it will create before writing; the search for a project's `.relavium/` stops treating the global `~/.relavium` as a project folder ([MVP-2 plan](#mvp-2-plan--home-first-2026-11-08), decision 9). |
| MVP-A19 | 2.6.B | **Starter content.** Two or three starter workflows and agents a new user can run unchanged. |
| MVP-A20 | 2.6.I | **Complete in PR #106.** Masked `provider set-key` on a TTY. See the [provider checks](mvp-9.md#step-6-guided-setup-and-registration-correction--2026-12-07). |
| MVP-A21 | 2.6.I | **Implementation complete through PR #107.** PR #106 delivered explicit local stdio tool attachments for the built-in agent under [ADR-0193](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md) and ADR-0084 consent. PR #107 delivered [network attachment, execution and withdrawal](mvp-7/results.md#activation-and-handover). Production qualification remains open under MVP-9 V6 and V7. |
| MVP-A22 | 2.6.F | **Upgrade from `0.1.1`.** A populated `0.1.1` home (history.db with migrations 0000–0004, config.toml, keychain entries) upgrades through v0.2.0, with a seeded-then-migrated test. |
| MVP-A23 | 2.6.F | **Release prerequisites for v0.2.0.** The D59 release ADR and guard change; version and CHANGELOG including the Node ≥22 break; npm token, 2FA, provenance and the `v*` ruleset verified; the publish credential scoped to the release job, either npm trusted publishing (OIDC, no long-lived token) or the `release` deployment environment with a `v*`-tag deployment policy and a required reviewer holding `NPM_TOKEN`, with the repository-level secret deleted (PR #96 review, 2026-11-04; chosen in the D59 release ADR); the interactive Home and chat checked on a real Windows terminal; a manual three-provider end-to-end turn; first-read docs (README, npm README, tutorials, runbooks) describing what ships. |
| MVP-A24 | 2.6.G | **Actionable Continue rows (first slice of the actionable strip).** At an empty Home prompt, Down moves focus into the recent sessions; Up and Down move, Enter resumes, Esc returns to the prompt. Run and gate rows stay display-only until the hub milestone. A row from another directory shows that directory and, on Enter, how to open it there. The focused row and the keyless row always stay on screen at 80×24, until MVP-3's row budget replaces this rule. Keyboard-first, inline parity ([ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) §4). |
| MVP-A25 | 2.6.G | **`/resume` session picker.** In the Home and the in-Home chat: this directory's sessions by default, one key for every directory, type to filter, rows show title and age (and directory when widened). `relavium chat resume` without an id on a TTY shows the same picker before the chat host mounts, then resumes the chosen session as `chat resume <id>` does; `relavium chat --continue` resumes this directory's latest session; non-TTY still requires an id. The standalone `relavium chat` palette does not list `/resume` ([MVP-2 plan](#mvp-2-plan--home-first-2026-11-08), decision 14). |
| MVP-A26 | 2.6.I | **`/providers`, keys slice.** Lists the four providers with key status and key source (keychain, `RELAVIUM_*` variable or a standard variable, never the value), and connects or replaces a key through MVP-A28's masked field. Its description names connecting, logging in and API keys, so the palette (which matches descriptions) finds it by any of those words; the slash set stays alias-free (ADR-0056). Removing and testing keys, custom providers and MCP stay with MVP-9. Key-custody sitting. |
| MVP-A27 | 2.6.J | **Typed key availability** (ADR-0112's approved observation, pulled out of row 16b). A provider's key is usable, missing, unavailable, or found only in a standard variable that the TUI has not been allowed to use (MVP-A6). A locked keychain therefore shows guidance once instead of re-running setup on every launch (#55). Availability is computed when the Home opens and after a key change, never on each strip read. |
| MVP-A28 | 2.6.E | **A native in-TUI prompt host.** Select, confirm, text and masked fields inside the ink tree, abortable, with [ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) §7's overlay keys. It can also run on its own before a standalone host mounts. A secret never enters React state, input history, the transcript, the copy hatches or error text. The first-run setup moves onto it from clack-before-mount; its flow logic is unchanged. |
| MVP-A29 | 2.6.E | **In-TUI discoverability and remedies.** Every command MVP-2 adds is in the Home palette with a description and an argument hint; a remedy shown inside the TUI names the in-TUI action, while plain, `--json` and shell output keep the subcommand ([ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) §6, §9). |
| MVP-A30 | 2.6.E | **The way back on exit.** When the process exits after a session with at least one turn, it prints that session's resume line. |
| MVP-A31 | 2.6.E/L | [Terminal system](mvp-12/visual-system.md) and [chat](mvp-12/transcript.md). Retain unsent work, read status and action keys with or without colour and recover safely from resizing. [Development checks](mvp-12/results.md#source-dispositions). |
| MVP-A32 | 2.6.M/N/O | [Activity](mvp-12/delegation.md) and [recovery](mvp-12/recovery.md). Inspect a descendant, prove delivery, correct a pre-effect folder failure and reuse only a reviewed result. [Development checks](mvp-12/results.md#entry-decisions-and-shell). |
| MVP-A33 | 2.6.E/G/J/K | [Discovery](mvp-12/entry-and-discovery.md) and [decisions](mvp-12/reviews-and-questions.md). Run the local sample, read earlier context and complete an eligible parked input. [Development checks](mvp-12/results.md#entry-decisions-and-shell). |
| MVP-A34 | 2.6.I/L/Q | [Access](mvp-12/access.md), [MCP](mvp-12/mcp.md) and [management](mvp-12/management.md). Configure from Settings, inspect access, browse checked tools offline and verify withdrawal. [Development checks](mvp-12/results.md#entry-decisions-and-shell). |
| MVP-A35 | 2.6.G/H | [Human output](mvp-12/scripting.md). Read the outcome and next action on a plain terminal. Preserve machine output and the paused compatibility boundaries. [Development checks](mvp-12/results.md#entry-decisions-and-shell). |
| MVP-A36 | 2.6.I/M | [Tool choice](mvp-12/tool-choice.md). Prefer an eligible direct command for equivalent work, preserve explicit user choices and prevent duplicate effects after refusal or uncertainty. Q11. [Development checks](mvp-12/results.md#integrated-chat-and-history). |
| MVP-A37 | 2.6.N/O | [Activity](mvp-12/delegation.md#counting-workers) and [live model choice](mvp-12/worker-choice.md). Reconcile counts, return with Up and prove the actual authorized recipient and effort. Q12–13. [Development checks](mvp-12/results.md#live-choices-adaptive-work-and-continuity). |
| MVP-A38 | 2.6.E/G | [Chat history](mvp-12/chat-history.md). Reach older chats by arrow, remove only reviewed chats and restore one without affecting workflow runs. Q14–15. [Development checks](mvp-12/results.md#integrated-chat-and-history). |
| MVP-A39 | 2.6.N/Q | [Usage and budgets](mvp-12/usage-and-budgets.md). Display tokens without a price, qualify estimates and prove independent limit checks across restart. Q16–17. [Development checks](mvp-12/results.md#integrated-chat-and-history). |
| MVP-A40 | 2.6.L | [Diagnose mode](mvp-12/diagnose-mode.md). Configure and stop local recording, prove privacy and save a reviewed incident without sending it. Q18–19. Require [manuals and website Docs](mvp-12/manuals.md) after this feature and across all MVP-12 work before closure. [Development checks](mvp-12/results.md#local-support-evidence). |
| MVP-A41 | 2.6.N/O | [Live model selection](mvp-12/worker-choice.md) for specialists and workflow nodes, [adaptive planning and execution](mvp-12/dynamic-workflows.md), root control, selective repair and evidence-based synthesis. Q20–25. [Development checks](mvp-12/results.md#live-choices-adaptive-work-and-continuity). |
| MVP-A42 | 2.6.N/O | [Agent continuity](mvp-12/agent-continuity.md). Reuse a retained reviewer after completion or choose a new one. Verify context quality, identity, independent reviews, handoff, terminal runs and safe release. Q26–29. [Development checks](mvp-12/results.md#live-choices-adaptive-work-and-continuity). |
| MVP-A43 | 2.6.E/G/Q | [Chat titles](mvp-12/chat-titles.md). Rename locally in chat or Resume. Offer one optional automatic title on the selected connection. Verify search, export stability, manual priority, privacy and cost. Q30–Q33. [Development checks](mvp-12/results.md#identity-naming-and-spend). |

**Done:** MVP-A1, MVP-A2, MVP-A3, MVP-A4 and MVP-A7 shipped with MVP-1, accepted 2026-11-06 and on `main` since
PR #97 (merged 2026-11-07); the acceptance record is [current.md](../current.md#next-work--the-cli-mvp) item 1.

## MVP-3 plan — Editing, search and reviewable effects (2026-11-11)

**Status: Accepted plan (maintainer, 2026-11-11); implementation in progress.**
Baseline: `6c8a89e1` on `development`, after MVP-2 merged through PR #98.
This is the one home for MVP-3's implementation plan; the existing MVP-2 records
below remain historical. No new branch, dependency, release or history migration
is proposed. Implementation follows `/implement-task`; approval covers the
cross-package public API changes and new in-TUI views listed here.

### Documentation preflight and decisions

The author and three read-only Sol/Terra preflight agents compared the relevant
existing documents with current authority, filesystem/dispatch and both chat
hosts. This was design review, not implementation acceptance. The governing
documents reviewed were ADRs 0029, 0033, 0037, 0055, 0057, 0059, 0062, 0063,
0068, 0069, 0080, 0083, 0086, 0087, 0094, 0095, 0098, 0102, 0105, 0112,
0113, 0116, 0120, 0122 and 0123; the built-in-tool, registry, config, chat,
Home and accessibility references; the relevant standards; 2.6.M, MVP-A8/A9/
A13/A14 and the recorded Wave 3 row 15c split. The ADR corpus was inventoried
in numerical order; this is not a claim that every unrelated ADR or entire
historical phase register received a new full review.

| Confirmed gap or ambiguity | Proposed disposition and canonical home |
|---|---|
| Global mode key, layer precedence, model-writable `--config`, headless mode | [ADR-0116 proposal refinement](../../decisions/0116-the-built-in-chat-agent-can-edit-and-the-starting-mode-is-configurable.md#proposal-review--2026-11-11), [config contract](../../reference/contracts/config-spec.md#starting-chat-mode--mvp-3): explicit global preference, repository `auto` refusal, invocation ceiling and trusted picker. |
| Home clear currently synthesizes a new built-in agent instead of preserving its bound snapshot | Correct to existing ADR-0062 same-agent contract; preserve authored and legacy built-in grants across clear/resume/reseat. Never infer built-in provenance from its id. |
| A ranged/truncated read does not prove the model saw the whole file; prior-turn tool content is not carried | [File-tool contract](../../reference/shared-core/built-in-tools.md#edit-search-and-ranged-reads--mvp-3): bounded current-turn observed intervals tied to unchanged source bytes. |
| Current approval happens before host write preparation; append can mutate in place | [Registry contract](../../reference/shared-core/tool-registry.md#prepared-writes-and-live-previews--mvp-3): read-only preparation, exact-byte binding, effect barrier, final gates and atomic publication. |
| Wholly masked changes and Unicode policy were explicitly open | [ADR-0120 proposal refinement](../../decisions/0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md#proposal-review--2026-11-11): deliberate inspection of masked changes, conservative span provenance and escaped/code-point view; separate implementation security sitting remains mandatory. |
| Optional general details timing was unset; full approval view was already mandatory | Include both in Step 2, sharing inspection primitives; no details-browser deferral. |
| Native setup has flushed-frame consent evidence, legacy chat approvals do not | Reuse the acknowledgement/ownership pattern on both chat hosts; dimensions alone never authorize hidden input. |
| Restore currently omits tool rows and budgets only conversation entries | [Chat contract](../../reference/cli/chat-session.md#mvp-3-interaction-contract): bounded content-free groups, safe call-id correlation and explicit omission counts; no preamble/content restoration. |
| Protected-path prompt wording can imply authority; preview copying can reach disk hatches | Approval cannot override the host's hard denial; keep previews/reveal buffers out of history/export/editor hatches and provide masked in-view copy. |
| Consent zero-width ledger still says excluded from MVP-3 | Correct its scheduling to the mandatory ADR-0120 preview work; shared `[c]` extraction stays with paused Step 14b. |

Two additional independent proposal reviews (GPT-6.1 Sol/high and GPT-6.1
Terra/high) covered the complete nine-document proposal diff and checked its
authority, preview/resource and UI contracts against current code. Verified
corrections distinguished the pre-build design sitting from post-implementation
security, existing authored writes from new grant activation, and intentional
diff pagination from clipped consent controls; revealed masked spans require
acknowledged display. Neither reviewer reported a remaining blocker after those
corrections. Author validation checked all newly added relative links/anchors,
documentation hygiene and unchanged executable inputs; lint/typecheck passed.
This is approval-ready proposal review, not a passed implementation, source-bound
runtime CI or completed pre-build security design sitting.

**Maintainer acceptance — 2026-11-11:** the maintainer directed verification and
correction of two supplied reviews, followed by acceptance of the documents and
continued implementation without another approval stop. Both ADRs, the linked
reference designs and this three-step plan are accepted together. No new ADR
number is needed. Backward-compatibility adapters/migrations are not required
for the unused development product; preserving frozen grants remains a security
rule, not an old-version compatibility promise.

| Supplied finding | Verified disposition |
|---|---|
| Startup-auto admission could survive deliberate narrowing | Fixed in ADR-0116/config contract: shared revocable live authority; narrower reads, errors and confirmed non-auto defaults revoke before replacement/persistence. Failed/stale hosts cannot restore it; explicit current-mode auto is separate. |
| Synthetic whitespace/ending marks could equal literal source | Fixed: all approval tokens share reserved `<...>` syntax; every source `<` is escaped once, with no color dependency. Test literal token/dot/tab pairs on both sides and narrow layouts. |
| Missing final newline unspecified | Fixed: final ending is LF/CRLF/none, explicit unterminated marker, empty/new-file states, newline-only add/remove tests. |
| Expected edit preconditions could end a chat without useful feedback | Fixed: a closed content-free correction refusal is eligible only at the proven read-only pre-effect preparation cut; existing recovering chat paths/budgets apply. User/guardrail denials and uncertain effects remain fatal; MVP-4 denial recovery stays separate. |
| Repository authority claim too broad | Corrected: a repository may request prompting and advertise writes; it cannot choose startup auto or approve for the operator. |
| ADR-0059 reseat forward note missing | Added alongside dated 0037/0055/0057/0062/0063/0105/0112 notes and the security-standard refinement. |
| Built-in id collision and accidental/reflex approval concerns | Step 3 requires an authored `relavium-chat` id negative control; mounted tests verify no implicit/default affirmative and visible current-mode/scope disclosures. No claim that automated tests measure human reflex behavior. |
| Rich preview channel ambiguous | Fixed in registry contract: optional third in-process hook context, separate from closed `ToolApprovalRequest.preview` and durable events; correlated live observer covers auto/read traces. |
| Unicode property availability | Verified locally on Node 22.23.1 and 24.22.2: 14 positive/negative vectors each for C, Z and Default_Ignorable_Code_Point. This supports language-runtime feasibility, not visual or implementation acceptance. |
| Restore stats, MCP preview, related links and command timing | Diff stats explicitly not restored; unaudited MCP previews remain name-only; related decisions/security references added; default command grant explicitly MVP-4. Existing custom-agent command tests remain possible, without activating the new MVP-4 card. |

A separate **pre-build security design sitting** must first
confirm the masked-change/reveal policy and Unicode/inspection contract on the
final approved documents. The general preflight is not a substitute. Its ruling
is recorded here before any approval-card implementation; the later per-step
security sitting tests the actual code as well.

**Pre-build security design sitting — 2026-11-11:** a separate GPT-6.1 Terra/high
review of the corrected accepted documents and existing dispatch/filesystem,
sanitizer and native acknowledgement mechanisms found no blocking design
finding. It confirmed the conservative reveal/acknowledgement rules, single-pass
reserved token alphabet, EOF/empty states, bounded Unicode/code-point inspection,
no universal visual guarantee, exact prepared-byte and journal binding, ephemeral
sinks and shared revocable startup-auto authority. Step 2 card implementation
may proceed under those contracts; existing in-place append, span-losing masking
and legacy approval routing must actually be replaced. SSRF/command/keychain/IPC
changes are outside this sitting. No implementation test or post-code security
acceptance is claimed. A separate Sol/high authority/correction check found no
substantive gap; its remaining stale acceptance/rollback/compatibility wording
was corrected, and this later acceptance is linked from the dated MVP-2 checkpoint.

### Three cohesive implementation steps

The boundaries are dependency and security boundaries. Combining all three would
make filesystem, consent/rendering and startup authority difficult to inspect;
splitting individual tools or screens would repeat reviews of the same seams.
Step 2 deliberately keeps editing, preview, input custody and trace rendering
together: no newly offered edit may exist without its reviewable effect path.

| Step | Deliverable | Principal code and canonical docs |
|---|---|---|
| **1 — Bounded reading, search and session output** | Ranged `read_file`, current-turn read evidence, literal `search_files`, glob `find_files`, visible directory/discovery caps and private bounded output-store provisioning/read/cleanup/sweep. Freeze measured resource limits before tool registration. Keep the built-in default grant unchanged. | Core `tools/types.ts`, `builtins.ts`, `registry.ts`, `bounding.ts`; CLI `engine/tool-host/fs.ts`, `fs-policy.ts`, `assemble.ts`, new focused traversal/output-store modules and session-owner wiring; promote the relevant [file-tool contract](../../reference/shared-core/built-in-tools.md#edit-search-and-ranged-reads--mvp-3). |
| **2 — Reviewable editing and truthful tool presentation** | After the pre-build design sitting: prepared atomic `edit_file`/`write_file`; typed live previews, bounded in-house diff, full review/reveal and general details; target/diff-stat traces, ordered live assistant segments and safe restored structural groups; both-chat 80×24/input guard and Home row budget. New `edit_file` and the later built-in write grant are enabled only with their complete approval path. Existing authored `write_file` gains that path in this same step; no unrelated workflow/headless grant is removed. | Core engine-side `ToolDef`/dispatch/host capability and curated exports; CLI prepared filesystem writer, preview/diff projection, shared views/reducers/acknowledgement, `session-view-model.ts`, `chat-store.ts`, `chat-ink.tsx`, `home-controller.ts`, `home-app.tsx`, `home-view.tsx`, `restored-transcript.ts` and hatches. Promote [registry](../../reference/shared-core/tool-registry.md#prepared-writes-and-live-previews--mvp-3) and [chat](../../reference/cli/chat-session.md#mvp-3-interaction-contract) contracts; update Home/accessibility and view command references. |
| **3 — Enable the built-in agent and startup-mode UX** | Add read/search/find/write/edit grant only after Step 2; truthful prompt; strict mode/hint keys and resolver; shared mode/default picker and writer; invocation ceiling, first-frame mode, headless clamp; fresh/resume/clear/reseat parity and same-agent Home clear correction. Complete integrated milestone verification and documentation. | Shared `config.ts` and curated schema exports; CLI `config/load.ts`, `resolve.ts`, `write.ts`, `chat/default-agent.ts`, mode/session-host owners, `commands/chat.ts`, Home wiring and REPL manifest/palette/help. Promote [config](../../reference/contracts/config-spec.md#starting-chat-mode--mvp-3), grant/mode and CLI contracts; update roadmap, first-read docs and adjacent ADR notes. |

File lists identify owned seams, not a requirement to edit every named file.
Keep new helpers focused and shared between hosts; do not decompose unrelated
god files or activate paused work merely because a caller is nearby. Core stays
platform-pure; no new runtime dependency or vendor type crosses the LLM seam.
Additive exported capability/preview types, config schemas and curated index
exports are covered by the accepted plan. Missing capability paths fail closed;
no legacy preview/write bypass is retained. Provider wire tool normalization is
reused, not redesigned.

Step 2 also owns the [ADR-0124 replay refinement](../../decisions/0124-inspect-retained-run-effects-before-file-preparation.md):
shared `run.ts`, a shared retained-envelope schema/decoder and curated exports;
core `execution-host.ts`, `engine.ts`, `effect-receipt-health.ts` and registry;
DB `effect-journal-store.ts` and its port; CLI durability forwarding and explicit
test doubles. This remains one cohesive step with prepared writes, not a fourth
increment. Strict evidence validation must gate node scheduling independently
of model regeneration; exact invocation/mapping comparison belongs at replay.
The scoped proposal and supplied-review disposition below govern acceptance.

### Interaction ledger

| Surface | Intended change and boundary |
|---|---|
| Bare Home and its chat | Mode/default settings and live tool details are in the palette; native diff review stays in the app. Geometry changes do not activate run/gate/agent management. |
| Standalone interactive chat/resume | Same mode/settings, approval and details views, inline/no-color parity and safe restoration; no new Home-only management palette items. |
| `/mode` | Bare interactive form becomes a picker; direct name/Shift+Tab remain unsaved per-turn changes. Home bare form configures startup only. Exact semantics live in the chat contract. |
| `/details` | New interactive, read-only view; unavailable historical preview is labelled. Non-TTY/JSON has no overlay or new raw-content dump. |
| New file tools | YAML-selectable through the existing tool registry; no new top-level shell command. Existing read/write arguments keep their meaning; range/edit/search arguments and finite bounds are documented in their single reference home. |
| Headless/JSON and workflow execution | No interactive startup-mode grant or richer display event payload. Headless chat remains `ask`; workflow author trust/effect semantics stay separate. Test existing machine fixtures rather than assuming an in-TUI change cannot leak there. |
| Resume/clear/reseat | Mode is newly resolved; per-instance approvals/read evidence/spills reset. Frozen agent grants remain frozen; starting a new built-in conversation is the upgrade path. |
| Development compatibility | No older-binary migration, alias or compatibility adapter is required; authority floors, frozen grants and current machine-output discipline remain. |

### Acceptance and review loop

Each step is a D64 security-tier increment. The maintainer requested two fresh
independent review rounds per step; that is the chosen process even though the
standing tier's minimum is one clean cumulative round. For each step:

1. Implement with direct negative/failure-path tests; self-review the cumulative
   milestone diff, seams, resource ownership and changed canonical contracts.
2. Run author gates (`pnpm run ci` and `pnpm coverage:enforced`), commit the
   coherent implementation, then launch round 1 with fresh Sol/Terra reviewers.
   Partition the whole cumulative scope into explicit, overlapping-risk-aware
   assignments; do not substitute unrelated sampled files for full coverage.
3. Reproduce/verify findings, fix those that hold, run affected checks and commit.
   Give skipped findings a concrete reason. Run round 2 with new reviewer agents
   over the final cumulative scope, repeat verified fixes and commit.
4. Perform a separate scoped security sitting. An unresolved blocker/high/medium
   or material correction requires fresh complete validation/review of the
   affected cumulative scope; two rounds are not a license to leave a defect.
   No verified MVP-3 issue is deferred merely to save a review. Keep local review
   reports ignored and put concise source-bound acceptance in this register.
5. Push the accepted increment on `development`, observe its CI and automatically
   continue to the next step. Do not switch branches. Stop only for an actual
   blocker or a new decision outside the approved contract.

Required evidence includes real filesystem and host paths, not only mocks:

- Step 1: ranges/UTF-8, binary/secret/symlink/hardlink floors; huge nonmatching
  trees/files/ignore data, finite work and abort; exact skipped/omitted reporting;
  native concurrent-session spill isolation, partial writes, producer shutdown
  and crash sweep, with live/unknown-owner preservation.
- Step 2: unique/replace-all/observed-range rules; replace/append/createDirs and
  stale/retargeted file refusal; journal/dispatch ordering and zero mutations
  on reject/abort; same prepared bytes shown/written. Test masked code/whole
  changes, Unicode/line endings, budget refusal, no-color/code-point inspection,
  all preview sinks, auto/always traces, ordered segments and historical caps.
  Drive both mounted hosts through resize, backpressure, stale-card ownership,
  paste/coalesced input, hidden affirmatives and inline/full-screen parity.
  Include literal marker collisions, empty/new files and final-newline-only
  changes; pin the chosen diff algorithm and finite work/memory budgets.
  Exercise a real SQLite post-settle/pre-checkpoint edit replay with zero file
  preparation/publication or second settle; strict shared decoder and SQLite/
  memory gate parity, including malformed valid JSON before any model execution,
  valid absent values, missing old evidence, same-presence mapping replacement,
  changed destination keys, key-order equivalence and absent versus empty mapping.
  Test saved-result confirmation without new mutation cache authority, both
  replay entry points, projection refusal before lookup, inspection-fault no
  retry/recovery, fencing/producer joins, atomic miss/prepare races and different
  regenerated calls/order without claiming deterministic redelivery.
- Step 3: actual fresh/resume/clear/reseat construction matrix for both hosts,
  authored/legacy agents, strict-layer precedence including shadowed `auto`,
  writable-config escalation, explicit operator auto, failed/stale builds,
  headless/JSON, first-frame footer/policy agreement, approval cache resets,
  hint acknowledgement and preference publication/durability failures.
  Include authored-agent id `relavium-chat`, startup-auto → narrower default →
  model file rewrite to auto, retained old hosts, failed/stale replacements and
  explicit current-mode auto as a separate control. No implicit/default approval.

Use causal negative controls on security gates and deterministic work counters
for complexity; wall-clock evidence supplements them. Keep existing deadlines,
coverage floors and test populations. Re-run the complete combined author/CI
gates at milestone closure, plus applicable native filesystem/secret/Windows
and packaged-consumer gates for the changed surfaces. Do not represent offline
transport tests as a live-provider or physical Windows terminal check.

The failure glyph already shipped in MVP-2. Default `run_command`, new command
approval/denial recovery, interrupt persistence/keymap and finite-ceiling config
remain MVP-4; web is MVP-7, hub content MVP-8, MCP MVP-9, npm release MVP-10.
Todo/`ask_user`, target-scoped approval caching, shared `[c]` extraction and the
rest of paused Wave 3 retain their existing owners. These are existing scope
boundaries, not newly deferred MVP-3 work. At the end, update delivered docs and
open the `development` → `main` PR for maintainer review; do not merge or publish.

### Step 1 delivery and review record (2026-11-11)

The first increment implements bounded ranged reads, literal search, glob
discovery and explicit directory/discovery limits. Native read observations are
staged only for exact, untruncated model-facing results and promoted after the
next model response; same-response sibling calls cannot borrow unseen evidence.
Scopes are private engine identities and are released on every turn outcome.
The built-in chat grant is unchanged; editing remains Step 2.

Native chat/one-shot builders provision isolated private output stores. Opaque
references remain instance-local; store shutdown seals admission, joins actual
I/O and removes only pinned owned entries. Bounded startup maintenance preserves
live, reused and uncertain owners. Partial initialization rolls back only proven
owned entries and reports cleanup uncertainty. Fresh/resume/clear/reseat and
Home teardown share the owning lifecycle, including abandoned builds.

The original author gates cover the executable inputs committed as `9f148c70`:
the complete `pnpm run ci` passes with all 32 changed TypeScript files unchanged
throughout the run. Workspace tests include 7,466 CLI and 4,992 core
passes; the 11 existing CLI and 11 LLM skips retain their platform/provider
conditions. Build/format, isolation, package/bootstrap/CLI/media smokes, 1,031
acceptance-tool tests and the wire, 23 usage, 115 filesystem and 130 secret
mutation controls pass. Fixed/restored runs pass and their negative controls
detect the intended semantic failures. No deadline, population or coverage
floor was reduced. The source-worker import uses strip-compatible TypeScript;
asynchronous host fixtures use isolated homes and explicit readiness.

`pnpm coverage:enforced` also passes on the same unchanged TypeScript inputs;
the existing package-floor scope is unchanged. The required two fresh
independent review rounds and separate implementation security sitting are
pending. Author implementation agents and
the earlier design sitting do not count as those reviews. This entry records
delivered scope, not Step 1 acceptance or whole-MVP-3 completion. Native Windows
CI and real-terminal acceptance are not claimed from the local macOS run.

**Independent round 1 — `3c4211cd..9f148c70`:** three fresh reviewers covered
the entire increment: GPT-6.1 Terra/high on native filesystem behavior,
GPT-6.1 Sol/high on private storage, and a separate Sol/high on core/lifecycle
and canonical docs. Four findings were independently verified; none was skipped.

| Verified finding | Correction |
|---|---|
| Scoped discovery treated a nested ignore file as workspace-root input | Compare its canonical directory with the canonical workspace root, independent of the requested walk's depth; test both ignore names and both discovery tools. |
| A candidate open failure aborted `find_files` | Return the bounded partial result with unreadable/incomplete metadata, preserving cancellation precedence. |
| Initial temp `fstat` failure leaked uncounted files and allowed further admission | Track exclusive creation separately; seal the instance, retain reservations and report uncertainty when no inode pin exists. Never delete an unpinned file. |
| Scratch section claimed native chat had no allocator | Distinguish the implemented session-output lifecycle from the still separate child-artifact foundation. |

Root native probes reproduced both discovery defects and the store quota
failure before correction. Four new regression cases failed on the reviewed
production code and pass after the fixes; the focused native/filesystem/host
matrix passes 329 tests with three existing platform skips. Workspace
lint/typecheck, build/format, test isolation, compiled CLI/bootstrap smokes and
finite bundle closure pass. The fresh second round and separate security
sitting are still pending; Step 1 is not accepted.

**Independent round 2 — `3c4211cd..fc35776a`:** fresh Terra/high reviewed native
filesystem/core/assembly and a fresh Sol/high reviewed private storage and every
lifecycle/caller boundary. The latter was clean (37 focused tests); the former
passed 35 CLI and 236 core tests but found one further completeness defect:
an unsupported ignore file in an ancestor above the selected directory was not
visited. Root independently reproduced `src/.gitignore` with a `src/sub` walk
for both discovery tools; the finding was accepted, not deferred.

The correction checks only admitted ancestors, stops at workspace/grant/confidentiality
boundaries and caps additional ancestor inspection at 32 directories. Nested
ignore presence is checked before directory enumeration, using the filesystem's
actual name resolution rather than guessing filename case. Four regressions
failed before correction and now pass, including extra-root authority and the
depth limit. An additional boundary control caught and corrected an intermediate
scratch-root regression before commit: its protected parent is a boundary, not
an input to inspect or a reason to hide the explicitly granted scratch subtree.
The native discovery suite now has 20 passing tests; the combined native/host
matrix passes 334 tests with three existing platform skips. Workspace
lint/typecheck, build/format, compiled CLI smoke and bundle closure pass. A
fresh clean cumulative round remains due before the separate security sitting
and Step 1 acceptance.

**Independent round 3 — `3c4211cd..04b02024`:** fresh Terra/high covered native
filesystem/private storage and fresh Sol/high covered core/lifecycle/docs. The
latter was clean after 783 tests across 14 suites. The native review found one
cancellation defect: the root-ignore read catch could return incomplete results
after abort. Root reproduced all eight find/search cancellation cuts. The catch
now rechecks abort before error classification, and discovery rechecks before
returning a partial/final result. Eight regressions failed on the reviewed code
and pass after correction; the native/host matrix passes 342 tests with three
existing platform skips. The engine's independent cancellation floor is
unchanged. Workspace lint/typecheck, build/format and compiled CLI smoke pass.
A fresh cumulative review and the separate security sitting remain due;
Step 1 is not accepted.

**Independent round 4 — `3c4211cd..e5ca8a4d`:** a fresh Sol/high reviewer
covered all 35 changed files, their real callers and persistence boundaries;
928 tests across all 17 changed suites passed. Two native-probed medium
findings remained: anchored ignore matching used the lexical workspace alias,
and an existing dangling root ignore link was treated as an absent input.
Root independently reproduced both for find/search. Matching now uses the
canonical workspace root; fixed-name absence is distinguished from resolution
failure after `lstat` proved presence. Four regressions failed before correction
and now pass; the native/host matrix passes 346 tests with three existing
platform skips. Workspace lint/typecheck, build/format and compiled CLI smoke
pass. A fresh clean cumulative review and separate security sitting are still
required before Step 1 acceptance.

**Independent round 5 — `3c4211cd..7f6f2398`:** a fresh Terra/high reviewer
completed all 35 changed files and their persistence/export/ownership callers;
216 focused tests passed. One medium finding remained: late-detected binary or
invalid UTF-8 candidates consumed source reads without charging the search byte
budget. Root independently measured 21,135,360 actual bytes for twenty 1 MiB
late-invalid candidates while the result claimed zero bytes and a complete scan.

Every search descriptor read now observes a shared remaining budget, including
binary probing and failed decoding. Whole-file reads reuse the probe rather than
reading its prefix twice. Three regressions failed before correction and pass
afterward; the native/host matrix passes 349 tests with three existing platform
skips. An independent native descriptor probe now measures exactly 16,777,216
bytes, matching the returned count and explicit `incomplete`/`bytes` limit.
Workspace lint/typecheck, build/format and compiled CLI smoke pass. A fresh clean
cumulative review and separate security sitting remain due before acceptance.

**Step 2 design gate (opened 2026-11-11; closed below on 2026-11-12):**
[ADR-0124](../../decisions/0124-inspect-retained-run-effects-before-file-preparation.md)
was Proposed pending explicit maintainer approval. The existing retained-run
replay path needs a read-only inspection before file preparation to survive the
post-settle/pre-checkpoint crash window without reusing old read evidence or
creating a journal row on an edit precondition refusal. Its independent proposal
review found no blocker; this is not an implementation security sitting. Step 1
continued independently; no Step 2 source change preceded approval.

**Independent round 6 — `3c4211cd..5f35fb1b` (2026-11-12):** a fresh Sol/high
reviewer completed all 37 changed files (including the separately Proposed
ADR-0124/index) and surrounding callers; all 17 changed suites passed 935 tests.
One medium finding remained in glob reads: full-source UTF-8/NUL validation
returned a binary skip before aggregate charging. Root independently measured
20,971,520 candidate bytes read while returning only ten valid text bytes.

Glob admission now charges fully read skipped sources independently of returned
text size. The existing bounded prefix-only binary skip remains separate; the
opened descriptor's size must fit the remaining budget before a full read.
Two new regressions failed before correction, and an in-budget positive control
preserves accurate returned text size. The native/host matrix passes 352 tests
with three existing platform skips. The same native probe now refuses at the
8 MiB aggregate limit after 7,348,224 candidate bytes (including the final
bounded probe); the search probe still stops at exactly 16 MiB. Workspace
lint/typecheck, build/format and compiled CLI smoke pass.

A separate Terra/high implementation security sitting at `5f35fb1b` reported no
security finding after 333 tests. It predates the later glob correction and
does not accept the final increment. A fresh complete cumulative round and a
fresh affected security sitting are required before Step 1 acceptance.

### MVP-3 Step 1 local acceptance (2026-11-12)

The executable Step 1 source at `7df16ec2496877ae3c361aaeaf4d5ce1f018b483`
has completed the requested review/fix cycle with no unresolved finding and no
new deferral. All verified findings from rounds 1–6 were corrected; the original
author gates and their source binding are recorded above. Post-correction
workspace lint/typecheck, build/format, native/host tests and compiled CLI smoke
pass. Test isolation remains intact; no deadline, test population or coverage
floor was weakened.

**Fresh complete cumulative round 7:** Terra/high independently reviewed all
37 changed files and relevant callers, ownership, persistence/export and
canonical contracts. It found zero findings; all 17 changed suites passed
938 tests. Native descriptor probes independently confirmed the glob refusal
and exact 16 MiB search ceiling. The reviewed files remained unchanged.

**New separate implementation security sitting:** a fresh Sol/high independently
reviewed that same final cumulative source, including the glob correction.
It found zero findings after 22 complete suites/1,475 passing tests, zero skips,
and independent native controls for budgets, prefix-only limits, read-receipt
identity/lifetime, private-store permissions, actual producer joins and cleanup.
Its source/caller/sink audit covers the affected security boundaries; unchanged
provider, SSRF, desktop IPC and live keychain paths are not newly recertified.
The prior `5f35fb1b` sitting is historical and does not substitute for this one.

This is local implementation acceptance. Push the checkpoint on `development`
and observe its applicable CI before the next step; native Windows evidence
comes from that CI, not these local macOS tests. Physical-terminal and live
provider/keychain execution are not claimed. Step 2/3 remain unimplemented, the
built-in default grant is unchanged. At this local acceptance, ADR-0124's
separate approval gate remained open; the later design acceptance below closes
it. This does not complete MVP-3 or authorize a merge or publication.

### ADR-0124 review and design acceptance (2026-11-12)

The maintainer supplied two reviews and explicitly directed verification,
necessary corrections, acceptance and continued implementation; no older-binary
compatibility obligation applies. Root and two independent source audits
verified the findings against the current implementation, not their assumed
exploitation scenarios. Read-only runtime probes reproduced the inherited
SQLite/memory gate and registry mapping defects. No Step 2 source was changed.

| Supplied concern | Verified disposition |
|---|---|
| Valid JSON with unusable replay structure passes the node gate | Confirmed in SQLite and memory with `{}`/unknown-version results. One strict shared decoder now belongs in the accepted contract for the gate and both replay entry points; block before model execution, preserving valid explicitly absent values. |
| Mapping presence is weaker than mapping identity | Confirmed directly at the public registry: changed source paths with mapping still present returned the old projection. Bind the exact admitted mapping snapshot and distinguish absent/empty; no migration or guessed old evidence. |
| Claimed CLI YAML-edit impact | Narrowed: current production callers do not supply `outputMapping`, and frozen workflow verification already rejects covered workflow drift. The registry contract defect still warrants correction in this same step. |
| Universal replay/redelivery implication | Corrected: improvement is conditional on reproduced correlation/slot/tool, journal arguments and mapping; different regenerated calls/order retain current bounded guarantees, not logical exactly-once execution. |
| Skip active confirmation on replay | Recommendation rejected: retain existing hook/mode/deny floors with an explicit saved-result delivery card, no current diff and no new mutation-cache authority. Existing actual-dispatch hook remains skipped only because no dispatch occurs. |
| Inspection and post-hit errors | New inspection storage faults are explicitly non-recoverable/non-retryable; conflicts remain effect attention. Preserve cancel/fence precedence and prohibit typed or generic post-hit errors from re-enabling retries. This does not relabel every existing pre-prepare store fault. |
| Session present row should be a miss | Recommendation rejected: a present identity conflicts under ADR-0098; absence alone is a miss. A normal content-free row is not corruption and its result column is never consumed. |
| Signature, eligibility, stable projection and forwarding unspecified | Canonical protocol now owns required miss/replay signature, first-party prepared-hook plus journaled-tier eligibility, prelookup unsettled refusal and projection reuse, explicit fenced/lifetime/receipt/durability wrappers and doubles. |
| Missing related links, reference order and public-API scope | Added ADR-0075/0079/0083 links, dated ADR-0080/0120 notes, shared/DB/core/CLI Step 2 scope, dispatch diagram, exact evidence protocol, current roadmap and regression matrix. The existing map/bound/settle order is accurately recorded. |

A **fresh Sol/high corrected-design/security review** inspected all five
substantive corrected documents and actual source boundaries. It found no
unresolved blocker/high/medium design finding. Its checks specifically include
legitimately absent mapped results and atomic prepare discovering replay after
ordinary approval; the latter must replace the card and must not let delivery
seed/expand mutation `always` authority. This is a design/source inspection,
not runtime evidence for unimplemented behavior or the later implementation
security sitting.

ADR-0124 and its linked public-contract expansion are **Accepted** under the
maintainer's instruction. The original three-step boundary is unchanged; all
replay/evidence corrections belong to Step 2 alongside prepared writes.
Its implementation begins after the Step 1 CI checkpoint. No further design
approval is required for these verified corrections; ordinary implementation,
two fresh review rounds, affected fixes and a separate security sitting remain.

### MVP-3 Step 1 source checkpoint CI (2026-11-12)

The pushed checkpoint `7889737c776f6891f2af046307a3fce06f490556` passed
[CI run 43100476225](https://github.com/HodeTech/Relavium/actions/runs/43100476225):
all 18 jobs succeeded, including all required contexts, complete causal-control
families, exact packed CLI consumers, Windows and the advisory floor/peer jobs.
The primary job verified complete causal/packed/map evidence before workspace
execution, then passed lint/typecheck, every workspace, native DB diagnostics,
build/format, isolation, fences, bundle closure and compiled/offline smokes.
Workspace tests include 7,492 CLI passes/12 existing platform skips and 4,992 core
passes. Coverage independently passed all 860 files, 18,003 tests/23 existing
platform skips, under the unchanged llm/mcp thresholds and measured core scope.

All 15 reviewed production files remain byte-identical to `7df16ec2` through
the later documentation and test/CI-only extension. That extension's affected
local validation and actual Windows execution supplement this complete source
checkpoint; its initial Windows pass does not claim the two newly selected
suites ran. Step 2 follows closure of the native validation clause below.

### MVP-3 Step 1 Windows validation extension (2026-11-12)

The initial pushed checkpoint's Windows job passed its selected existing
filesystem suites, but its explicit selection did not include the new
`fs-mvp3.test.ts` and `session-output-store.test.ts`. Add both to that same
serialized step, retaining all previous cases, failure guards and deadlines.
The expanded command passes locally: 14 suites, 402 tests and ten existing
platform skips. This macOS result is not Windows execution evidence.

A fresh Sol/medium selection review identified one source-backed fixture
portability defect: a self-killed Windows child reports exit 1 with no POSIX
signal, so the unconditionally expected `SIGKILL` was incorrect. Root verified
the installed Node runtime's upstream libuv implementation. The fixture now
requires synchronous post-publication readiness, no spawn error or stderr,
and the strict platform-specific termination result. Actual crashed-owner
reclamation and live-owner preservation remain unchanged and unmocked.

A new Luna/high review found no issue in the corrected test/CI scope. The two
complete native suites pass 63 tests; workspace lint/typecheck, build/format
and the final expanded 14-suite selection pass. Application production sources
remain identical to `7df16ec2`; no population, coverage floor or case/job timeout
was weakened and no new skip was introduced.

**Native validation closed:** on `ee50195b56f2b313e19acec1d574d8e9c2d70bb1`,
the [extended Windows job](https://github.com/HodeTech/Relavium/actions/runs/43110550553/job/130825105102)
passed its complete 14-suite selection: 393 tests and 19 existing platform
skips. This explicitly includes all 25 output-store tests and 37 native
MVP-3 filesystem passes with its one declared POSIX-permission skip. The job's
other native suites and headless smoke also pass. These are actual Windows
results, separate from the local counts above.

Together with the complete 18-job source checkpoint, this closes Step 1's
implementation/review/security and affected CI validation. Application sources
were unchanged between those checkpoints. The later full CI repetition at
`ee50195b` completed with the actual Windows extension green, but six causal
jobs stopped before their controls because the exact Windows scheduling guard
still expected twelve files; the dependent primary job consequently skipped
its workspace checks. Commit `e82a4a95` aligns that guard with all fourteen
intentionally selected files, preserving exact equality, existing cases and
bounds. Its seven scheduling tests, lint and formatting pass locally; two new
independent reviews (Terra/medium, Luna/high) found no issue in that exact
guard-only correction. Replacement CI is required; the failed repetition is not recorded
as green causal or workspace evidence. Step 2 source work continues on
`development`; whole-MVP-3 acceptance, final combined CI and PR review remain open.

**CI repetition and bounded diagnostics:** the full repetition at `e82a4a95`
completed with sixteen jobs passing. Filesystem causal shard 2 stopped at
`invocation-forward`'s mutated phase because the runner reported two unhandled
errors; the dependent primary job did not run its workspace checks. Intended
semantic mutation failures alone do not satisfy that control. The retained
receipt exposed only the error count, so the original Linux/Node 24.22.2 cause
remains unknown. Isolated fixed/mutated/restored repetitions on macOS and
Linux/Node 24.22.3 did not reproduce those errors; they are not equivalent to
the original CI population.

Commit `2d9c3a42` adds bounded allowlisted error kinds and manifest-owned source
locations to forensic stderr, with no raw message, cause, stack or private
root. Its synchronous sink cannot leave a late write error after the receipt.
The strict completion protocol and zero-unhandled gate remain unchanged.
Invocation fixtures now always terminate and join in `finally`, including
assertion failures; that verified cleanup gap is not attributed as the cause
of the original errors. All 194 tool tests and 19 invocation tests pass
locally. New independent Sol/high and Luna/high reviews and a separate
Sol/high security sitting found no issue in the six-file increment. The
[replacement CI](https://github.com/HodeTech/Relavium/actions/runs/43128764609)
then correctly refused three stale coordinator-test assertions that still
required empty stderr. Its causal controls did not run. Commit `cbf4f2f4`
asserts the exact allowlisted diagnostic, fixture-owned source frame and
absence of raw markers/private fixture prefixes, preserving receipt refusal,
hash restoration and cleanup assertions. An isolated committed-source copy
with physically installed frozen dependencies passes all 1,037 acceptance-tool
tests, with no skips; scoped lint/formatting pass. Fresh independent
Terra/medium and Luna/high reviews are clean. The
[new repetition](https://github.com/HodeTech/Relavium/actions/runs/43131456310)
completed all eighteen jobs successfully at `cbf4f2f4`, including both
filesystem shards, all causal families, coverage, Windows and the four installed
consumers. This validates that committed checkpoint, not the later Step 2
implementation. The original two unhandled-error identities remain unknown;
the passing repetition does not establish their cause.

### MVP-3 Step 2 implementation start (2026-11-12)

The three-step boundary stays unchanged. Parallel authors own coherent backend,
native filesystem and shared UI areas within this one increment, with root
integrating CLI/session/command wiring. Core preparation/preview types are
agreed first. The UI reuses the existing `@relavium/llm/scrub-secrets` rule
authority through an additive original-mask-range helper; no second credential
rule set, runtime dependency or LLMProvider wire/type change is introduced.
Always answers remain provisional through atomic replay resolution, using a
narrow in-process approval-decision lifecycle rather than making the preview
or display observer an authorization channel. These are implementations of the
accepted span-preservation and replay-cache floors, not a new product decision.

**New metadata design gate:** a separate source/security audit reproduced an
ACL-denied append becoming a successful mode/uid/gid-only replacement, with ACL,
quarantine and custom-xattr loss on macOS. Historical overwrite behavior is not
authority for that new append behavior. The prototype is not native-security
accepted. [ADR-0125](../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md)
and its proposed metadata contract define a preserve-or-refuse host-native
boundary and explicit native-source/build/packaging exception for maintainer
review. No Rust/native package implementation precedes approval. Backend/UI and
other independent integration work can continue; metadata-dependent publication,
Step 2 author acceptance and the Step 3 grant remain gated.

The corrected proposal received a separate Sol/high read-only review with no
finding blocking maintainer direction approval. It explicitly limits effective
access checks, metadata visibility, native dependency families and delivery
targets; Windows replacement candidates cannot bypass the existing atomicity
contract by relabeling known partial failures as uncertainty. This is proposal
review only: exact supported profiles, pinned/audited inputs, actual native and
packaging proofs, fresh implementation reviews and a separate native security
sitting remain due after approval.

### ADR-0125 supplied review and design acceptance (2026-11-12)

The maintainer instructed verification/correction of the supplied reviews,
then design acceptance and continued implementation, with no compatibility
obligation for the unaccepted prototype. ADR-0125 and its canonical metadata
contract are **Accepted** under that instruction; native implementation and
whole-Step-2 acceptance are separate and remain open.

- **Durable overwrite uncertainty:** source inspection confirmed overwrite/new
  `write_file` calls had no row. Every variant now requires tier-3 durability in
  the accepted design, including empty/unchanged content. Existing strict-v2
  inspection/resume and session non-replay apply; no adapter journal or guessed
  old receipt is added. Missing-journal embedding paths refuse. A stale source
  comment is not evidence of a registered `--no-history` CLI flag.
- **Creation and recovery:** bind/revalidate OS-derived destination inheritance,
  parent/default ACL/group/mask/credential inputs and admitted parent creation.
  Named stages require bounded private ownership evidence before payload,
  exclusive safe orphan cleanup and preservation of live/unknown owners. The
  canonical contract defines timing, budgets and operator recovery. Owner-only
  OS permissions also require an enforceable cross-host/process model-filesystem
  exclusion for stages and aliases; otherwise placement refuses.
- **Delivery/governance corrections:** lazy loading, original path/scope floors,
  non-root ownership refusal, quarantine/Zone.Identifier, Cargo cooling review
  and guide/principle forward notes are explicit. The new adapter is the third
  native component. Its no-compile/no-extra-download rule does not describe
  SQLite's existing prebuild/node-gyp or keyring's optional-package installation.
  Eight targets are the new component's proof obligation, not an inferred
  historical CLI support list. The unsafe prototype is no fallback obligation.
  Node-API 8 is conservative; 9 also supports the exact Node 22.0.0 floor.
- **Evidence scope:** the tracked developer probe was independently rerun by
  root on non-root macOS arm64/Node 22.23.1. It verifies direct append refusal
  and metadata loss under historical replacement/copy algorithms. Earlier
  inline probes were likewise OS/algorithm experiments, not complete-host or
  native adapter tests. No successful flags or Windows execution is inferred.
  The [canonical receipt](../../reference/cli/native-filesystem-metadata.md#baseline-reproduction)
  owns the reproducible command and exact observation limits.

A fresh Sol/high complete design review found no remaining material issue.
An independent Terra/high authority review found the named-stage model-access
gap; after the explicit exclusion/refusal and consumer-proof correction, its
affected re-review was clean. These are design reviews only. Concrete native
profiles/allowlists, pinned/audited inputs, actual native and exact-artifact
proofs on all enabled targets, two fresh implementation rounds and a separate
native security sitting remain required. No native component was implemented
before this design approval.

### MVP-3 Step 2 author checkpoint (2026-11-12)

The implementation now joins prepared edits/writes, strict retained-result
inspection, native metadata-preserving publication and the shared approval/detail
views in one increment. Every model `write_file` variant and `edit_file` claims
tier-3 evidence before directory/stage creation or publication. Resume rejects
unusable retained results before node execution, and replay binds the exact
mapping configuration. Saved-result delivery preserves policy/confirmation floors
without inventing a current diff or granting future mutation approval.

Both chat hosts use engine-call-correlated live rows, preserve assistant text
between calls and offer the same bounded full-review/details view. Inspection
tracks original spans and actually flushed frames, including masked-only changes;
raw/revealed previews remain in process memory and are sealed on departure.
Restored tool groups retain structural outcomes rather than preview content.
The new default editing grants and starting-mode work remain Step 3.

The [native metadata contract](../../reference/cli/native-filesystem-metadata.md)
owns the frozen platform profiles, creation inheritance, staging/index proof,
operator recovery, dependency audit and evidence limits. Local native execution
covers macOS arm64/APFS (28 Rust parent cases, three parent-owned child fixtures
and eleven Node lifecycle cases) and non-root Linux arm64 GNU/musl profile runs.
The real workflow/SQLite/native regression cohort has 23 cases covering claims,
publication/settlement cuts, saved results, malformed evidence, identity changes
and provisional `always` decisions. Native-unit kill cuts separately exercise
partial metadata and payload; they are not whole-workflow cuts inside the native
producer. Windows cross-checking is not Windows runtime proof.

Author verification passed workspace lint/typecheck and all 18,303 tests, with
22 existing skips; build/formatting, test isolation, DB sync, seam/dependency
fences, bundle closure and compiled CLI/bootstrap/media/overflow/budget smoke
also passed. The permanent usage cohort grows from 449 to 452 only because
`chat.test.ts` adds one plain `/details` case and a two-case interactive/plain
integration table; its 71 native children and deadlines are unchanged.
Required coverage/Windows contexts explicitly fail when native production fails,
rather than becoming dependency-skipped successes.
All 1,068 root acceptance-tool tests pass without skips; final tools typecheck,
lint and focused formatting checks pass as well.

The source remains unaccepted. The running complete coverage gate, final
two fresh implementation review rounds, separate native
security sitting, all eight actual native target receipts and all four exact
installed-tarball consumers remain to be closed. A current-host development
asset is not a complete release inventory and cannot pass packing. The existing
publication guard remains in force. No Step 3 grant or whole-MVP-3 completion
is implied by this author checkpoint.

### MVP-3 Step 2 first implementation review corrections (2026-11-12)

The author checkpoint is `4ba04e1f`. Fresh Sol/Terra agents reviewed backend,
native/delivery and UI areas. Their reports are review evidence, not authority;
root checked the actionable cases against the implementation before changing it.
The native read did not claim a complete security verdict. The following verified
issues are corrected together, without changing the three-step plan:

| Finding | Correction and evidence |
|---|---|
| Empty inheritance templates could escape ownership on normal pre/post-move or adoption failures | A held-identity guard owns each exclusively created template immediately; a trusted synchronous callback transfers ownership before post-move validation. Exact empty-object cleanup is tested through 132 repeated failures; links, swaps and uncertain cleanup preserve evidence. Three additional parent controls run on every native profile. |
| Approval cards omitted the governed tool and action | Both shared views measure escaped mandatory identity/action rows, including saved-result delivery, and refuse incomplete identity evidence. Undeclared tools still expose name-only previews, never enumerated arguments. |
| External suspension could revive prior frame/reveal evidence | Actual suspend entry and reclaim invalidate review state; custody loss discards acknowledged and pending frame evidence. Held-redraw tests exercise both real host wrappers. |
| Explicit review copy inherited mouse-selection preferences | An independent review clipboard capability remains wired in inline/no-mouse/disabled-selection modes; automatic copy preferences keep their original meaning. |
| A retained summary was inaccessible after absent/evicted preview | Summary-only details explicitly disclose the unavailable preview and retain masking, bounded selection and truthful outcome/identity. |
| An output-root alias could write staging index evidence | The captured index boundary now rejects lexical/canonical descendants before creation and opened index/record/lock identities. Actual `createCliHost`/DB writes preserve the lock and refuse new records/directories while ordinary writes succeed. |
| Diff chunk yields stayed entirely in the microtask queue | A host `yieldControl` capability supplies a real event-loop turn. Missing capability refuses and releases preparation. Actual timer cancellation and joined release tests prove no approval, claim or dispatch occurs after cancellation. |

The first complete coverage run reached all 873 files but failed one existing
surface-acquisition test: it expected the second close after one `setImmediate`,
before asynchronous host teardown necessarily joined. An isolated repetition
failed the same assertion on another surface. The fixture now waits for the exact
second attempt within its existing wait bound; native-open, owner, signal,
finite-exit and unsettled-result assertions remain unchanged. All 38 related
tests pass. A complete final-source coverage run is still required; this failed
run is not coverage acceptance.

The [author-source CI](https://github.com/HodeTech/Relavium/actions/runs/43142517047)
executed six macOS/Linux native profiles successfully. Both Windows builds and
protocol probes succeeded, but the first selected native Rust case failed; its
exact stage was not retained by that version of the validator. Dependent
controls did not run, and the required aggregate/coverage/Windows contexts
correctly failed instead of passing by skip. The validator now emits bounded
fixed case/checkpoint/source-coordinate diagnostics without raw child output.
Source inspection separately confirmed a documented access mismatch:
directory handles later passed to `FlushFileBuffers` lacked its required write
access. Corrected opens retain inspection rights and request that OS-checked
access without mutating directories or ignoring failed flushes. A native
Windows parent test now includes actual flush and denial checks. This correction
does not establish the cause of the previous failure or prove NTFS durability;
both actual Windows legs remain required.

The local macOS profile now passes 31 parents plus eleven Node lifecycle cases,
with three child fixtures exercised by their parents. Non-root Linux GNU/musl
cleanup controls pass; Windows source cross-checking supplies no runtime proof.
The Windows source cohort also grows from fourteen to twenty serial files to
exercise the new prepared writes, mask helper, inventory/namespace guards,
workflow replay cuts and actual host output guard. Deadlines and old cases are
unchanged. The permanent usage cohort grows from 452 to 455 solely for three
explicit-copy command regressions; all 71 native children remain required.

After these corrections, workspace lint/typecheck and all 18,335 tests pass.
The 23 skips comprise the prior 22 plus the new Windows-only index-spelling
control on the local macOS run; that control is included in the expanded
Windows cohort. Build/formatting, 874-file isolation, DB sync, tools
typecheck/lint and seam/dependency fences pass. The original UNC-before-I/O
controls also remain strict: raw input is rejected before the newly captured
trusted-home canonical path is resolved.
All 1,072 acceptance-tool tests pass on the frozen source. Bundle closure,
177 compiled bootstrap controls and the real compiled workflow write/journal
smoke pass with the current-host native artifact. This is source/build evidence,
not a complete eight-target or installed-tarball acceptance.

Fresh complete affected reviews, the separate security sitting and final
combined/native/installed-consumer evidence remain open. Step 2 is not accepted,
and Step 3 grants are not enabled.

### MVP-3 Step 2 second implementation review (2026-11-12)

New independent Terra/Sol reviewers completed the cumulative backend,
native/filesystem and delivery partitions at `64509d9f` without a verified new
finding. The delivery sitting independently passed 342 focused controls. These
source reviews do not establish Windows runtime or complete artifact acceptance.
The UI sitting verified two medium findings: copy used a fixed viewport instead
of the acknowledged page, and an admitted long target could not enter a usable
full view. Both are corrected: copying uses the exact emitted source window's
masked companion, while a truncated target pages normally and requires actual
visible inspection. Existing mask reveal requirements remain separate from
ordinary target visibility. All 393 focused UI tests, CLI typecheck and targeted
lint pass; thirteen new regressions leave the 455-case permanent cohort unchanged.
A new complete affected UI review is required after this material correction.

The `64509d9f` Windows arm64 repetition reached index creation and the
`index-parent-flush` checkpoint before refusing; that last checkpoint alone does
not distinguish the flush from the following recheck/allocation-lock work.
`23449920` adds only test-gated subphase/private-policy checkpoints and the
matching closed diagnostic vocabulary. No raw child output, SID or ACL is
forwarded, and the release binary is unchanged. The macOS native profile and
eight diagnostic controls pass; the Windows cause remains under investigation.

Root's follow-up source audit also found the same early-ownership class in
private stage directory/payload creation. A real native failure-injection test
reproduced an empty stage and retained reservation after a normal held-handle
failure. No payload is written, but repeat failures can consume bounded inventory
slots. The fix is in progress; a directory whose identity cannot be established
after creation must remain preserved rather than deleted by name. The earlier
native review does not cover this subsequent correction. Step 2 and the final
coverage/security/platform gates remain open.

### MVP-3 Step 2 affected UI follow-up (2026-11-12)

A new complete cumulative Sol/high UI sitting at `9ffb5a76` verified the exact
page-copy and long-target corrections, both hosts' visibility/inspection/input
paths, bounded details, restoration and content-exclusion boundaries. It passed
115 focused tests but found one medium search defect: rejecting a masked first
match skipped later visible matches on the same line. The fix exhausts eligible
same-line candidates using bounded slices and binary mask lookup; hidden and
absent matches still share the generic no-match response. Six regressions pass,
including overlapping/cursor/cross-line cases; the focused 81-case model/host
cohort, typecheck and lint pass. A final new affected review remains due.

The review's tentative uncertainty-label concern was not promoted: a failed call
and its separate durable-effect uncertainty/remedy are distinct existing facts.
No retry or error classification was changed for that interpretation question.

The `23449920` Windows proof run localized private-file owner and DACL mismatch
on the allocation lock. Private Windows artifacts now receive an explicit
TokenUser owner and protected sole-user descriptor at creation, retaining exact
readback checks. Ordinary destination files/templates keep their OS-derived
policy. A separate Sol/high design/security read verified that accepting only
the same effective token's OS-designated TokenOwner as an alternative payload
owner fits ADR-0125's concrete profile mandate; private index authority stays
TokenUser. It requires same-handle/bracketed context checks, actual final-policy
access evidence, and truthful current-pass recovery limits. It does not approve
arbitrary owner groups, historical token lineage or weakened private records.
This implementation/proof is in progress and receives a fresh native review
and the separate final security sitting before acceptance.

### MVP-3 Step 2 final affected validation (2026-11-12)

A fresh complete Terra/high cumulative UI review at `3a04f219` closed the
same-line search correction with no blocker/high/medium finding and 82 focused
passes. A separate complete Sol/high UI security sitting passed 318 tests in
twelve files and found no material issue in consent, visibility, input custody,
copy/reveal, restoration and ephemeral-content boundaries. These verdicts cover
the unchanged UI production source, not the later native or delivery changes.

The Windows diagnostic run at `23449920` confirmed that newly created private
allocation-lock ownership and DACL did not match the required private policy.
Private files now receive the effective TokenUser's protected descriptor at
exclusive creation. Destination policy remains OS-derived; supported payload
ownership is limited to that same effective token's User or designated Owner.
The same opened token supplies bracketed statistics and owner/user evidence;
current-operation context is rechecked before destructive work. Recovery makes
no claim to reconstruct a dead producer's historical token. New-file, stage and
marker creation retain held identity through adoption; failures that cannot
prove an exclusively owned empty object preserve the reservation instead of
deleting by name. A fresh complete Terra/high affected-native source review
found no blocker/high/medium issue. Actual Windows execution remains required;
the separate implementation security sitting is recorded below.

The local final native profile passes 33 macOS parent cases and eleven Node
lifecycle cases; non-root Linux GNU and musl controls pass thirteen parent
cases each. The full workspace run passes 18,354 tests, with 23 declared
platform skips; build/format, lint/typecheck and boundary checks pass. These
results are local evidence, not an eight-target or installed-consumer verdict.

A fresh complete Sol/high affected delivery review found one medium runtime
loader defect: the Windows owner-proof requirement trusted an unbound receipt
platform. A synthetic acquisition witness reproduced the bypass before the
fix. The loader now binds platform, architecture and libc to each finite target
and derives the owner requirement from that target. Both Windows architectures
have independent zero-acquisition refusal controls. All 22 profile/asset tests
pass. Synthetic receipts certify only validator behavior. Actual Windows CI
and complete assembly require a genuine
distinct TokenOwner context separately on x64 and arm64; release binaries must
also be free of the fixed test-hook/checkpoint prefix.

The complete 1,075-case acceptance-tool run first stopped on seven stale native
source bindings and the root-removal interruption fixture. After refreshing
the source-bound asset, only the interruption fixture failed. An isolated run
showed approximately 49 seconds spent constructing its 20,000 files before
cleanup began, consuming most of the 60-second check-exit bound. The fixture
now constructs that same tree before spawning the check and atomically adopts
it into the check root. The shrink-triggered interrupt, exact population,
60-second exit bound, exit 130 and complete-root-removal assertions remain.
The targeted case passes; full tool and final coverage repetitions remain due.
Neither failed run is acceptance evidence. Step 2 and the Step 3 grant remain
open until all remaining review, security and source-bound platform gates pass.

**Final source-review closure:** a new complete independent Sol/high affected
delivery review found no blocker/high/medium finding after the loader fix.
It independently passed all 22 asset/profile tests and twelve additional
temporary zero-acquisition refusal controls, including each Windows target's
spoofed platform, owner evidence, architecture and libc. The adjacent cleanup
fixture correction preserves its original population and assertions; all
fifteen tests in that file pass. No platform execution is inferred.

Separate final implementation security sittings are clean for backend
(Terra/high, 170 focused passes), native/filesystem (Sol/high, 59 passes and
one Windows-only name-folding skip) and delivery (Sol/high, the independent
controls above), in addition to the earlier UI sitting. The native sitting
binds source `d6b6f511fb0a1367c589245c802011cc6af8cc4fa440df91fb273a0f60705447`
and build recipe `de7d5c4bcd688b7aea0595743a23b1f9b05f6af25a3327fb87bfff1aa752832c`;
both loader pins bind `bed61aeebd3a9533f2770f6d31528d3444f17dc0087dd2a14158ebcb0e54c21b`.
Each partition completed its production-function/caller ledger. These are
source/targeted-test verdicts, not final coverage, actual Windows, complete
eight-target artifacts, installed-consumer or combined CI acceptance.

**Frozen checkpoint validation:** `3beeefea1e6881be46e378f3496708003b998471`
passes all 1,075 acceptance-tool tests with no skips. Enforced coverage passes
all 874 files and 18,354 tests with 23 declared platform skips in 1,066.88 seconds,
retaining the existing llm/mcp thresholds and measured core scope. This closes
the earlier coverage-fixture failure on these source bytes.

The [checkpoint CI](https://github.com/HodeTech/Relavium/actions/runs/43154464489)
passes all six Linux/macOS native profiles. Both Windows architectures still
fail the first producer-crash parent before its requested phase. The previous
private owner/DACL mismatch no longer appears, but the rolling checkpoint
suffix is dominated by cleanup and does not identify the original failure.
No cause is inferred from that suffix. A test-only first-failure diagnostic
is being reviewed; it must preserve original failure precedence, fixed bounded
output and release exclusion. The failed CI is not Windows, artifact,
installed-consumer, causal-control or combined acceptance.

**Test-only first-failure correction:** fixed native boundary/class evidence now
survives later cleanup checkpoints. An independent Sol/high review caught a
diagnostic-precedence gap where an unwrapped primary error could still be
replaced by cleanup evidence. The corrected patch records setup, payload and
reservation errors before cleanup while preserving earlier deeper evidence.
A new real `stage_new` control injects both an unwrapped source failure and a
cleanup failure; a second control verifies nested precedence, successful empty
state and single evaluation. Neither control reproduces the Windows cause.

The corrected full affected review is clean, followed by a separate Terra/high
diagnostic/tooling security sitting with no blocker/high/medium finding. Hooks,
storage and injection compile only into tests; the production macro expands
to the original operation. The exact allowlist gains 43 fixed tokens while
retaining the 16-token/1,024-character receipt limit and malformed/unknown
refusal. Selected parent populations are now macOS 35, Linux 15 and Windows 18;
owned ignored fixtures and eleven Node lifecycle cases are unchanged. Local
macOS passes all 35 parents and eleven Node cases; the release binary remains
byte-identical to the coverage checkpoint, with all 43 tokens, the injected
phase and test-hook prefix absent. Windows GNU cross-checking is compilation
evidence only. New actual Windows execution remains required.

**Windows token-contract correction:** the actual first-failure repetition at
`21c4a2b0` passes all six Linux/macOS native profiles but still fails on both
Windows architectures: x64 reports `first-pin`/`Changed`, while arm64 reports
`first-metadata`/`Unsupported`. These identify boundaries, not root causes.
Source review independently confirmed that primary-token comparison included
ImpersonationLevel even though Windows defines that member only for an
impersonation token. Normalize it only for a primary token, preserve the real
impersonation level and every other selected statistic, and reject an unknown
token type. Same-handle user/owner bracketing and ModifiedId checks remain.
The existing Windows context parent now tests those distinctions and all three
token identifiers; its native Windows execution remains due.

Another 23 fixed test-only cuts distinguish the remaining pin/context and
metadata/stream stages without changing stream admission. The complete Rust/JS
allowlists match at 114 entries; output remains bounded to sixteen entries and
1,024 characters. A new complete Terra/high affected review and a separate
Terra/high security sitting are clean. Local macOS native/Node and lint,
typecheck, build/format gates pass with an unchanged macOS release binary.
This fixes a documented contract defect without claiming it caused either
Windows failure or accepting either Windows profile.

**Empty Windows stream inventory:** actual arm64 execution at `670e58bd`
reaches `first-stream-no-data-header` after successful BackupRead exhaustion;
x64 reaches `first-pin-rename`, an I/O failure mapped to `Changed`, not a
token-context comparison. The empty-primary correction accepts only the
descriptor-bound case specified in the native contract: both held/reopened
handles must remain the same regular, non-reparse NTFS file with primary size
zero before and after the complete bounded inventory. Unknown/duplicate/
oversized streams and malformed or incomplete data still refuse. The only
retained alternate stream is the already parsed, bounded Zone.Identifier.

A complete affected Terra/high review identified a medium regression-test
gap. The corrected existing Windows metadata parent retains actual unforced
empty/Zone-only and exact-copy controls, and adds explicit test-only forced
EOF on empty/nonempty files, truncated-header refusal and growth of an owned
empty fixture before the post-check. These synthetic faults verify rejection
boundaries, not OS behavior. The final affected review and separate Sol/high
security sitting are clean. Selected test populations and all receipt bounds
remain unchanged. Test phases use the scanned release-exclusion prefix.

The x64 rename remains unchanged and unresolved. A Windows-test-only classifier
maps its error to eleven fixed known categories, without raw codes, messages
or paths; the original `Changed` result, operation and deadline remain.
Rust/JS diagnostic allowlists match at 125 entries, still admitting at most
sixteen per bounded receipt. Actual Windows native and artifact acceptance
remain open after these corrections.

**Held Windows record publication:** the `bc0b145e` repetition confirms a
sharing violation on x64's private record path rename. Windows now uses the
existing handle-bound no-replace primitive for `.prepare` to `.record`, keeping
the source handle, pending full identity and index-directory handle throughout.
Unix retains its previous rename. A conflicting record is preserved; uncertain
failure still refuses before payload and does not permit a retry. The Windows
parent retains both handles through positive identity/content and destination
collision controls. This is an implementation alternative to the observed
sharing failure, not proof of which internal reopen conflicted.

ARM64's failure has advanced to metadata verification. Exact owner/group/DACL/
control, stream, attribute, binding and token-context comparisons remain; new
fixed field and fixture-phase labels make the next failure distinguishable.
The error classifier now observes the actual handle-rename primitive in tests
and still emits only closed categories. Both allowlists match at 142 entries,
with unchanged receipt and test-population bounds. A new complete affected
Terra/high review and separate Terra/high security sitting are clean. Local
native/Node, 127 affected tools, lint/typecheck and build/format pass; actual
Windows and combined acceptance remain open.

**Windows parameter measurements:** the `ec00ff46` repetition fails on both
architectures with `case-existing-metadata`/`rename-invalid-parameter` before
metadata application. A Windows/test-only root case now runs first and measures
48 fixed parameter combinations on fresh private fixtures. Held-parent relative
forms and absolute diagnostic baselines, two information classes, three buffer
sizes and creation/replacement are observed independently. Successful rows
require held identity/content, no-clobber collision or old-open-target checks;
inconsistent observations are labelled `mutation`. Production remains unchanged
and fail-closed while these measurements are collected.

Tooling requires exactly 48 unique complete known records within 64 KiB and
256 bytes per line, then emits only normalized, measurement-only JSON. Both
the diagnostic probe and owner case still require successful single Rust-test
completion. Windows now selects nineteen parents, retaining every previous
eighteen, owner proof and eleven Node cases; other platforms are unchanged.
This does not weaken artifact certification or select a fallback.

Complete independent Sol/high code and separate Sol/high security reviews are
clean after one verified cleanup finding was corrected: the private test-root
guard now suppresses checkpoint I/O only during its proof checks, with scoped
thread-local restoration, so a broken traced stdout cannot panic in cleanup.
Normal crash checkpoints remain active. Cleanup validates binding/private
policy and the probe's volume/file-index witness, closes its handle and removes
only its owned synthetic tree; unknown proof preserves it. This is test-fixture
cleanup, not a replacement for production full-identity recovery. Local
macOS native/Node, 131 affected tools, lint/typecheck and build/format pass;
Windows measurement and ordinary-profile acceptance remain due.

**NT measurement scope:** actual `14404c19` observations show all 24 Win32
held-parent relative variants returning `invalid-parameter` on both targets,
irrespective of the three buffer sizes. ARM64 has eighteen successful absolute
observations; x64's 24 absolute observations return `sharing-violation`.
Neither target reports a mutation in the cohort. These observations do not
authorize an absolute-path production fallback.

A separate Sol/high architectural scope audit verified that the existing
ADR-0125 approval delegates minimal `windows-sys` feature closure and isolated
mechanism experiments. Testing the documented user-mode Nt entry within those
same guarantees needs no new ADR or renewed permission. A new decision would
still be required for weaker atomicity/target authority, bypass checks, a new
dependency family or changed support commitments.

The test-only cohort now includes twelve held-parent relative Nt class-65
observations, for sixty rows total. Class 66 is excluded. Only two necessary
SDK features are added in the existing locked crate, with no crate/version or
lockfile graph change. Pending handling retains native storage and handles
through proven completion; an unproved wait aborts only the test subprocess
before unwind and produces no successful receipt. Observed pending stays
labelled `pending`. This is measurement, not production adoption or a production
exception policy. All previous postconditions, ordinary parents, owner proof,
Node cases and parser bounds remain. Complete independent Sol/high affected
review and separate Terra/high security inspection are clean; local native/
Node, 132 affected tools and lint/typecheck/build/format pass. Actual Windows
NT measurements and the original production acceptance gates remain open.

**Directory-rights measurements:** `4c5ee32f` executes all twelve NT relative
variants successfully on ARM64, with no pending or mutation observation. x64
still reports sharing violations for all twelve. These results establish
neither a production strategy nor the source of the cross-target difference.
The test-only cohort adds eight padded NT observations comparing non-DELETE
read/write directory peers with thin traverse/read-attributes/read-control/
synchronize peers. Both directory identities and private policies are checked
while predecessor handles remain held. Cleanup transfers first, then all prior
creator or read/write handles retire before the respective observations.
File DELETE rights, postconditions and pending handling remain unchanged.

The original sixty records remain, and the parser requires all sixty-eight
fixed unique complete records within the existing caps. No production code,
grant, ACL or privilege changes. A new complete Sol/high affected review and
separate Sol/high security sitting are clean; local native/Node, 132 affected
tools and lint/typecheck/build/format pass. The peer rows still require actual
execution on both Windows architectures before a profile strategy is selected.

**Peer results and production refinement:** at `9f12246a`,
[CI run 43166086388](https://github.com/HodeTech/Relavium/actions/runs/43166086388)
returns `ok` for all eight peer observations on x64 and ARM64, with no pending
or mutation observation. Both read/write and thin peers succeed after retiring
the broad creator handles. This does not isolate one particular omitted right
as the cause. The six Linux/macOS native targets pass; ordinary Windows parents
still stop at the unchanged Win32 relative publication, so combined CI is red
and no profile or Step 2 acceptance is inferred.

The canonical Windows profile now selects the measured padded, held-parent
relative Nt class-65 mechanism and a continuous creator-to-read/write-peer
handoff before private-directory adoption. It retains directory flush rights,
source DELETE access, full identities, exact metadata and all publication
postconditions. Production implementation, safe joined completion handling,
fresh affected reviews and actual Windows ordinary-profile/consumer execution
remain required before Step 2 closes. Step 3's editing grant remains gated.

**Refinement source validation:** the production implementation now uses that
single relative request and verified read/write handoff. Its owned completion
context keeps a stable boxed status block, aligned buffer and both held handles
through any exceptional pending drain; a pending observation always settles as
possibly-published after proven completion. Fresh review verified two issues
and both were corrected: the test-only directory ACL helper now acquires a
short-lived, full-identity/policy-verified WRITE_DAC peer, and deterministic
channel-driven controls exercise the actual production completion helper's
failed wait, stale signal, backoff, final success/error and resource lifetimes.
The production directory peer was not widened. All existing parent populations
and sixty-eight parameter observations remain required.

A new complete Terra/high affected code review and separate Sol/high security
sitting are clean on native source SHA-256
`7e97d2a4c3d8ede41371401324abd1786a48e389457f8fdfbb16f31857338755`.
Local macOS native 35/three declared owned children and eleven Node lifecycle
cases, 246 affected asset/delivery/packaging controls, tools lint/typecheck and
nineteen workspace lint/typecheck/build/format tasks pass. Windows GNU test-code
compilation and a standalone execution of the exact extracted completion
controls pass; neither is actual Windows execution. The next source checkpoint
must still pass both actual Windows ordinary profiles and all combined gates.

**Descriptor-control measurements:** actual `f3c266f8`
[CI run 43167960381](https://github.com/HodeTech/Relavium/actions/runs/43167960381)
passes the earlier Windows relative rename and reaches payload staging on
both architectures. Each refuses at `first-metadata-control-changed`; this
does not yet identify which compared bit changed or in which direction. The
exact protection/automatic-inheritance comparison remains mandatory.

A Windows/test-only root case now measures nine fixed combinations of actual
protected, unprotected and genuinely inherited fixture policy against the
current component setter and two full-descriptor Nt setter forms. Source
bytes/policy and held stage identity are checked; only bounded, validated fixed
categories leave the child. The current production setter remains unchanged.
This is a mechanism experiment within ADR-0125's delegation, not permission to
use arbitrary descriptor flags or normalize inheritance. The diagnostic splits
protection and automatic-inheritance mismatches, while all existing ordinary
parents, sixty-eight rename observations and owner/Node controls remain.
Windows selects twenty parents; success of the experiment cannot certify any
candidate or Step 2.

A fresh complete Terra/high affected review and separate Sol/high security
sitting are clean on native source SHA-256
`3f96186e39c0b0372b7652cc51716acd716fbd2bcff2474818cde80ce683bfc0`.
Both reviewers independently pass the eighteen profile-tool controls. Root
passes local macOS native 35/three owned children, eleven Node lifecycle cases,
249 affected tools, tools lint/typecheck and nineteen workspace lint/typecheck/
build/format tasks. Windows test code cross-compiles; the nine actual Windows
observations remain pending. Dependency pins, lockfile, release inventory and
all production guarantees are unchanged.

**Initial descriptor results:** actual `12ad03b0`
[CI run 43169448108](https://github.com/HodeTech/Relavium/actions/runs/43169448108)
returns the same nine results on both Windows targets. The component setter
changes the auto-inherited bit for protected/unprotected policy and DACL bytes
for inherited policy. Both full-descriptor Nt forms exactly preserve the first
two cases and preserve inherited DACL bytes, but differ in its auto-inherited
bit. The ordinary producer now independently reports
`first-metadata-auto-inherited-changed`. No candidate covers the full profile.

Three additional `nt-request` observations retain the existing nine, using
the OS control-bit setter on a captured-descriptor clone to request DACL
auto-inheritance only when the captured auto-inherited bit is set. The Nt call
then uses only OWNER/GROUP/DACL. Exact owner/group/DACL/protection/inheritance
readback and source/stage checks remain unchanged. This twelve-row cohort
remains test-only and cannot accept a production mechanism by itself.

The new complete Terra/high affected review and separate Sol/high security
sitting are clean on native source SHA-256
`aa9e8f0f80442c6eeb5770497eafc8c646d2c565edc4d3add3777389b7570353`.
Both independently pass all eighteen profile-tool controls. Root repeats local
native 35/eleven Node cases, 249 affected tools and tools/workspace lint,
typecheck, build and format successfully. Windows test-code compilation passes;
actual request-bit measurements remain due on both architectures.

**Request-form results and production selection:** actual `edee61c1`
[CI run 43170192486](https://github.com/HodeTech/Relavium/actions/runs/43170192486)
reports `exact` for all three request-form policies on both Windows targets.
The production component setter still refuses at the unchanged strict
auto-inherited-bit check, so this is not a profile or combined-CI pass.
The canonical Windows profile selects the measured full-descriptor request
form with basic OWNER/GROUP/DACL flags, using the OS control-bit setter only
on a bounded captured-descriptor clone. Production and the request experiment
will share the helper; legacy setters remain test-only diagnostic baselines.
All source/access/readback, staging, journal and publication gates remain.
Implementation, fresh affected reviews and the complete ordinary native and
consumer gates remain required before Step 2 closes.

A separate Sol/high completion-design inspection distinguishes this direct
security setter from the IOSB-based rename interface. Its input remains owned
through the actual documented call; only exact success proceeds, and every
other status is a fatal metadata refusal. No pending protocol, file-signal
completion inference or indefinitely parked producer is invented for an API
that exposes none. A blocked OS call still retains its actual producer under
the existing cooperative cancellation limit.

**Shared production-helper validation:** the measured request form now backs
production and its probe through one bounded descriptor helper. Existing native
parents add protected, ordinary unprotected and genuinely inherited production
copies, exact inherited-AI and unchanged-snapshot assertions. The direct-call
classifier tests pending/success/denial without simulating an asynchronous OS
request. There is no parent-population, dependency or lockfile change.

A new complete Sol/high affected code review and separate Sol/high security
sitting are clean on native source SHA-256
`094470ea52dadad04c9f11e4c9fe5e0a3aeb09cd9e8347dcbb98e71c5dc49091`.
Independent profile/assets controls pass 30/30, and both reviewers execute six
source-extracted one-call/status controls successfully. Root passes local native
35/eleven Node lifecycle cases, 249 affected tools and tools/workspace lint,
typecheck, build and format. Windows test code cross-compiles. The actual
modified production source still requires both ordinary Windows profiles,
complete combined CI and installed consumers before Step 2 acceptance.

**Windows fixture-order correction:** actual `1015c90a`
[CI run 43171692315](https://github.com/HodeTech/Relavium/actions/runs/43171692315)
passes all six Linux/macOS profiles. Both Windows targets complete the first
sixteen sequential native parents, including the earlier producer/crash and
exact-metadata cases, then stop in the parent-policy-change test's fixture
creation. Its deny/restore helper intentionally leaves inheritable ACEs; a
later private-file helper correctly refuses that non-private parent. Move
only the source fixture's creation before those ACL changes. Every denial,
snapshot/change and unchanged-byte assertion remains, and production predicates
are unchanged. The other ACL-mutating fixture sites were audited for the same
ordering issue.

Fresh complete Terra/high affected review and separate Sol/high security
test-gate audit are clean on native source SHA-256
`1ec69a92837ae0aabcc6d1549c87df1bd921527da6931edefd9c5a883c6f228d`.
Local native 35/eleven Node cases, thirty profile/asset controls and nineteen
workspace lint/typecheck/build/format tasks pass; Windows test code compiles.
The remaining Windows parents, Node lifecycle, combined CI and consumers still
require actual execution; Step 2 acceptance remains open.

**First complete native matrix and combined integration findings:**
`c6cbb295` [CI run 43172318349](https://github.com/HodeTech/Relavium/actions/runs/43172318349)
passes all eight native targets, both Windows twenty-parent/eleven-Node
populations, the exact packed producer, product-map and wire/usage controls.
This is not combined Step 2 acceptance. Four filesystem/secrets legs stop
before their causal cohorts at a new delivery fixture's dependence on missing
workspace `dist` exports. The fixture now resolves only three exact curated
source exports; a source-only metafile assertion and cold/warm unaliased
negative prevent generated local output from concealing that dependency.

Windows replay workers also received a drive-letter path as an ESM `--import`;
use its file URL, keeping all twenty-three cut/receipt assertions and joins.
The other eight Windows scratch positives exposed a real shared-home/private-
index integration gap; do not hide it by making every fixture native-private.
That placement correction follows separately within ADR-0125's delegation.

Installed consumers fail at the workflow case on all four legs; three
non-macOS legs also fail native load. The exact tarball passes all ten smoke
cases on a runtime-aligned local macOS installation, but that is not a CI
consumer receipt. Local macOS and an ARM Linux container do not reproduce a
hardlink failure. Keep product loader policy unchanged until actual evidence
identifies the cause. The existing failure diagnostic now projects only fixed,
case-fenced native-load/workflow checkpoints and eleven literal asset link-state
enums; raw paths, stacks and private child content remain excluded under the
unchanged eight-KiB one-line ceiling.

Fresh complete Terra/high affected review and separate Sol/high security
sitting are clean for this seven-file test/tool batch. Independent smoke tests
pass 87/87 and delivery tests 10/10; root passes all twenty-three real SQLite
replay cases, 115 affected tools, tools lint/typecheck and nineteen workspace
lint/typecheck/build/format tasks. Native production source and all acceptance
assertions/populations remain unchanged. Consumer causes and combined CI are
still open; Step 3 grants remain gated.

**Dedicated private staging-parent correction:** a separate Sol/high scope
audit confirms the Windows fresh-journey gap: Home/config/DB first create the
shared `.relavium` directory through Node, while native staging requires an
exact TokenUser-private parent. Ordinary Windows inheritance cannot satisfy
that stronger predicate. The refusal is safe but blocks the normal editing
journey. Correcting only synthetic scratch setup would hide the product issue.

ADR-0125 delegates concrete placement while preserving custody. The canonical
contract now selects a dedicated native-created
`<operator-home>/.relavium-fs-private-v1/fs-staging-v1/` sibling, with all strict
private ownership/ACL, identity, alias, model-exclusion and recovery checks.
The shared config/database directory is unchanged; onboarding and read-only
startup gain no eager native dependency. No new ADR or approval is required
for this invariant-preserving placement refinement.

The unreleased old index is never silently ignored or migrated. Any presence
refuses new inventory/write/recovery with an operator-recovery-required fact;
only absence under pinned/rechecked ancestors permits progress. Old evidence
and namespaces remain protected. Stop previous cooperating development hosts
for the transition; no cross-version lock or older-binary compatibility is
claimed. A retained trusted old adapter may recover only what its existing
proof permits; unknown/live artifacts remain for explicit operator resolution.
The canonical procedure owns those limits. Implementation and real Node-created
Windows home/config/DB integration evidence precede acceptance.

**Private-parent implementation review:** a fresh complete Terra/high affected
round verified the sixteen-file correction. Its earlier high finding was
reproduced: the new sibling's whole namespace also needs the permanent model
path floor, independently of a captured inventory or the directory's existence.
The shared parent constant now feeds lexical/canonical, sensitive-read and
protected-write checks. Actual capability regressions fail before correction
and pass afterward, including discovery, aliases and prepared writes.
A new independent Terra/high static security sitting reviewed the complete
corrected scope and callers with zero blocker/high/medium findings; it did
not execute tests. The complete affected code round is also clean.

Root verification passes 7,657 CLI tests with twelve conditional platform
skips, 249 affected tools, nineteen workspace lint/typecheck/build/format
tasks and tools lint/typecheck. Fresh macOS native execution passes all
thirty-five parents, three declared owned child exclusions and eleven Node
cases. The native source binds to
`ae293645e29852c82ea2825bb3652d5547b7f661fc5705df723da23ee4941c26`;
build binding is
`dd0231a86da30f3aa0033555874ca4137734b70e03a4c766f6d411401f0e8874`.
Actual Windows fresh config/database integration and all-target/combined CI
for this placement remain required before Step 2 acceptance.

The earlier `691c782c` consumer diagnostics now establish multiple links on
all eleven literal native assets on Linux/Windows, where the strict loader
refuses; macOS loads but stops at the denied-effect workflow checkpoint.
These causes and the causal-control integration failures remain open. No
loader policy is weakened and no installed-consumer success is claimed here.

**Installed-asset and control integration correction:** a separate Sol/high
design audit distinguishes ordinary package-manager hardlinks from archive,
build and staging custody. The fixed installed shim/manifest/notices/binary
paths now admit regular hardlinked files; fixed inventory, bounds, hashes,
non-symlink checks and descriptor/path identity and stability checks remain.
The canonical packaging contract records the trusted package/store boundary;
it does not promise atomic verified-byte loading against a concurrent writer
with authority over that installation. No store-name exemption, copy-only
consumer setting or executable cache is introduced. Singleton requirements
for build/archive custody, model targets and private staging remain intact.

Fresh complete Terra/high affected review covers all seventeen changed files
and callers with zero blocker/high/medium findings; 44 asset/profile/provenance
and eighteen preload/diagnostic tests pass independently. A new independent
Terra/high static security sitting is also clean for that complete scope; it
performs no execution. Fresh macOS native 35/three declared child exclusions
and eleven Node cases pass, including a joined actual compiled-addon load
through genuinely hardlinked assets. All 42 native asset/profile/delivery
tests, nineteen workspace lint/typecheck/build/format tasks and tools
lint/typecheck pass. The source binding remains `ae293645e29852c82ea2825bb3652d5547b7f661fc5705df723da23ee4941c26`;
the build binding is `345c5cd05063e2f35fb8f850f9be1c2f7b8cc68af0857667d2894dbd971195cf`,
and the shim pin in both owners is `9f234956841c944cdff8024f644fdd08bfcbda7647c0a2359a39ed90ff912b3f`.
The complete CLI rerun passes 7,657 cases with twelve conditional platform
skips. An earlier run concurrent with physical control workers had nine
timeout/readiness failures in three unchanged lifecycle/snapshot files;
the quiet rerun keeps the same source, cases and timeout limits.

The denied-effect smoke now admits the already exact, owned read-only umask
query needed by older macOS preparation; generic process and network calls
stay forbidden. Both actual macOS assets in the earlier complete artifact
declare that query requirement, while the author machine's newer OS does not.
The required older-macOS CI consumer remains the acceptance proof.

Four repaired filesystem controls complete all twelve physical fixed/removal/
restored phases with accepted source/dependency/evaluation/runtime receipts:
scratch exactness uses a nested sensitive read rather than a write independently
blocked by another guard; three floor controls now receive their owned host
home. Two live-export declarations retain the full chat file and move from
133 to 139 for six already authored details/clipboard cases. Independent
collection audits all 66 declared files/2,348 cases without count drift. Local
macOS fixed runs pass all 139 cases with zero unhandled errors, but do not
naturally exit after reporting; the unchanged ninety-second watchdog kills
and joins them and correctly refuses certification. Their removal/restored
proof and the complete Linux CI matrix remain required; no timeout, process
join, population or semantic assertion is weakened.

**Windows Node probe follow-up:** at `e011cca1`, both Windows Rust
populations pass before the Node lifecycle command exits nonzero without an
operation-specific diagnostic. The test now completes its hardlink child and
removes that fixture before loading the original addon in the parent. This
avoids overlapping mapped-module lifetime during link creation/cleanup; it
does not establish that overlap as the observed Windows failure's cause.
Eleven lifecycle cases, compiled-byte checks and child deadlines remain.

A complete Sol/high affected review finds one medium in the new closed-stage
diagnostic: truncation can hide a duplicate marker or manufacture a newline
after a malformed one. Root reproduces it with pure strings; regression
inputs fail before correction. Lifecycle parsing now accepts only complete
original stderr within 64 KiB, including its UTF-8 byte size; otherwise the
stage is unavailable. Other native diagnostics and success receipts are
unchanged. Fresh macOS native 35/three declared child exclusions, eleven Node
cases, 43 asset/profile/delivery tests and tools lint/typecheck pass. The
native source and shim pins remain unchanged; build binding is
`3ffa16b4f3d37ac451fb69c8226f938091d3f93bfeef0cc8041c3cc51e43ff0f`.
A fresh complete affected round and separate security sitting follow this
correction; actual Windows and all-target/consumer CI remain required.

**Corrected probe review and selected control closure:** a new complete
Terra/high affected round at `195bb92b` is clean after 33 independent
profile/asset tests. A new independent Sol/high static security sitting
also reports zero blocker/high/medium findings for all four committed
files and callers, without executing tests. Actual `e011cca1` CI passes
the six non-Windows native targets; its two Windows lifecycle failures
remain refused evidence, not a claimed mapped-module diagnosis.

The two live-export controls now complete all six physical phases on an
immutable `e011cca1` Debian ARM64/Node 22.23.2 source candidate: review notice
is 139 passed / 136 passed plus three named failures / 139 passed; routing
is 139 / 138 plus one named failure / 139. Every phase naturally exits and
joins with zero unhandled errors, accepted source/dependency/evaluation/body
receipts and exact restoration. Independent retained-evidence verification
passes. Whole retained trees, including `export.json`, are 25 files each and
8,698,498 / 8,697,572 bytes, within the unchanged limits. Together with the
four filesystem controls above, all six selected controls/eighteen phases
are certified. The unchanged Mac inventory retains its actual Darwin/ARM64
metadata as lazy infrastructure in that Linux candidate; these are Linux
causal runtime proofs, never Linux native-profile or consumer proofs. The
earlier Mac post-report timeouts stay refused; a quiet sequential diagnostic
rerun remains open. Complete current-head CI is still required for acceptance.

**Native and installed-package integration — `e163f4cc`:**
[CI run 43185672320](https://github.com/HodeTech/Relavium/actions/runs/43185672320)
passes all eight native profiles, Windows database/filesystem/headless
integration and all four installed CLI consumers, including the exact Node
floor. This proves the corrected private-parent journey, installed hardlink
loading and older-macOS denied-effect preparation on their actual platforms;
it does not make the overall run green. Filesystem control shard 2 identifies
one remaining fixture integration defect in `ancestor-error`.

The persistent synthetic `EACCES` also reached prepared-write's independent
parent revalidation, concealing removal of the earlier shared ancestor guard.
The fixture now injects the error once at that exact path, records its hit and
delegates later calls to real resolution. It retains both tool/`save_to`
witnesses, all 21 cases and the no-directory-creation assertion. Independent
Terra/high code and Sol/high static security reviews are clean; neither
executes tests in these sittings. Selected physical phases pass 21 / 19 plus
both named failures / 21, naturally joined with accepted source/dependency/
evaluation/runtime receipts; independent retained replay passes. The complete
115-control matrix runs on an immutable source candidate before acceptance.
No product guard, mutation anchor, population, deadline or evidence rule changes.

The quiet sequential Mac rerun also closes both live-export control cohorts
at `195bb92b`: all six phases naturally exit and join within unchanged bounds,
with independently verified retained evidence. The original parallel-run
timeouts remain refused and do not reproduce in this quiet run; no source
fix or claimed underlying-handle diagnosis is needed. Their 25-file retained
trees total 10,416,638 / 10,415,042 bytes including `export.json`.

### MVP-3 Step 2 acceptance (2026-11-12)

The Step 2 implementation at `bc8c34b21ff82a7cd9ee2ea4608badb69e763e05`
is accepted on `development` under the requested review/fix cycle. The preceding
records preserve each verified finding, correction and source-bound review.
Complete backend, UI, native and delivery affected rounds and separate security
sittings are clean after their corrections. No verified finding or new deferral
remains. Later static sittings are identified as static; they do not claim the
execution proofs supplied by author runs and actual CI.

[CI run 43188556943](https://github.com/HodeTech/Relavium/actions/runs/43188556943)
completes successfully with all 26 jobs. This includes all eight actual native
profiles, Windows database/filesystem/headless integration, all four installed
consumers and their aggregate, both filesystem and secrets control shards,
wire/usage and product-map controls, exact Node 22.13.0 floor, enforced coverage
and the final lint/typecheck/test/build/format/fence/smoke checks. The final
workspace run passes 18,359 tests with 24 conditional platform/provider skips;
the Linux CLI portion passes 7,656 with thirteen conditional skips. The author's
quiet macOS CLI run passes 7,657 with twelve skips. No timeout, coverage floor,
semantic witness or control population was reduced.

The independent local full filesystem capture matches the committed fixture
bytes and accepts all 115 controls/345 phases/8,247 case executions. Both retained
exports replay successfully with exact inventories, named removal witnesses,
source restoration and naturally joined processes. Their whole retained trees
are 1,051 files/30,461,044 bytes and 1,033 files/30,091,557 bytes, inside the
unchanged 2,000-file/64-MiB limits. Quiet Mac and Linux live-export captures also
complete; earlier refused loaded runs stay refused in the historical record.

Final native bindings are source
`ae293645e29852c82ea2825bb3652d5547b7f661fc5705df723da23ee4941c26`,
build `3ffa16b4f3d37ac451fb69c8226f938091d3f93bfeef0cc8041c3cc51e43ff0f`,
loader `9f234956841c944cdff8024f644fdd08bfcbda7647c0a2359a39ed90ff912b3f`
and unchanged locked dependencies/notices. Actual Windows success after the
hardlink fixture ordering correction does not retroactively establish the
precise cause of the earlier opaque failure.

Step 3 now starts under the already accepted ADR-0116/plan: strict starting-mode
configuration, shared revocable invocation authority and mode/default UX, frozen
agent identity across lifecycle rebuilds, and the new built-in grant. Static
preparation confirms the existing per-turn confirmation-hook identity and CLI
final-dispatch seam suffice; no additional shared/core dispatch API or ADR is needed. This does
not enable the grant before its implementation. Whole-MVP-3 documentation,
integrated acceptance and the `development` to `main` PR follow Step 3; maintainer
PR review, merge and release are not claimed here.

### MVP-3 Step 3 author checkpoint (2026-11-12)

The cohesive final increment implements ADR-0116: the new built-in agent receives
the seven read/search/find/write/edit tools after Step 2 acceptance. Commands,
egress and ambient OS tools remain opt-in. Strict global mode/hint preferences,
repository mode exclusion, precedence and separate closed writers are wired to
one invocation runtime. Fresh/resumed/cleared/reseated hosts share live startup-auto
revocation; the exact confirmation hook captured by the engine binds each turn
to its original mode provenance at the final CLI dispatch gate. Explicit current
mode choices remain separate, and every headless mode action stays effective `ask`.

Home and standalone chat share the native current/default picker, explicit auto
confirmation, visible rewrite disclosure and truthful publication outcomes. A
revocation revision prevents a delayed successful save from restoring authority
after a newer narrowing, read error, cancellation or owner replacement. The hint
is acknowledged only after actual visible delivery. Home clear now uses its
bound agent/context/policy closure, preserving older read-only and authored
`relavium-chat` snapshots. Failed clear resets only its pending swap request so
the retained conversation can accept another turn or exit normally. Strict
model-settings reload refusals remain visible without misreporting a completed
publication as unsaved.

The author adds 112 cases: sixteen shared schema cases and 96 CLI cases, including
real captured-turn/durable-prepare races, both-host lifecycle construction,
owned malformed-config refusal, actual Ink mode/default input custody and
measured hint delivery/refusal. Full workspace tests pass 18,472 cases with 23
conditional skips, including 7,753 CLI passes/twelve skips. The passing complete
run uses `pnpm turbo run test --concurrency=1 -- --maxWorkers=4`, with unchanged
case/hook bounds and inventories. An earlier run caught strip-only Node source
syntax and stale fixtures, corrected and verified by 109 focused passes. A
subsequent default-worker run hit three existing native/markdown deadlines;
the same final source passes the complete quieter run. Neither failed run is
acceptance evidence or a claimed underlying scheduling diagnosis.

All seventeen workspace lint/typecheck tasks and six build tasks pass, as do
format, tooling lint/types, database sync, fence/engine-dependency/bundle-closure
checks and compiled CLI bootstrap/smoke. Four new physical causal controls pass
all twelve fixed/removal/restored phases (177 case executions/eight required
removal witnesses). Independent retained replay verifies named outcomes,
identical inventories, source/dependency/evaluation/runtime receipts and naturally
joined processes. Each retained tree has 25 files and 9.76–9.83 MB including its
export record. These are selected controls, not whole-family acceptance; the
unchanged full matrix grows from 130/513 to 134 controls/521 named witnesses,
preserving every previous control and all evidence bounds.

This is the author checkpoint only. The requested first review/fix round, fresh
second cumulative round, separate security sitting and current-head combined CI
remain required before whole-MVP-3 acceptance. No new ADR, runtime dependency,
design approval or backward-compatibility layer is needed.

### MVP-3 Step 3 first independent review (2026-11-12)

Three fresh Sol/high and Terra/high reviewers inspect `a751fd4a..8eea1eca`
across authority/configuration/final dispatch, UI/input/visible publication,
and both-host lifecycle/frozen identity. No confirmed blocker, high or medium
finding remains. The authority review is static; lifecycle executes 29 focused
cases, and UI executes 37 actual/shared-flow cases with one worker. Neither
claims full native-platform or separate security acceptance.

The lifecycle review identifies one stale read-only grant comment; it and adjacent
starting-mode comments/read-only reference wording are corrected. A suggested
old-selection generation fence is withdrawn after checking ADR-0116: deliberate
trusted default-auto action may re-admit the shared authority, whereas explicit
current-auto actions and stale save continuations cannot do so. No extra state
machine or unapproved behavioral restriction is introduced. These comment/reference
corrections pass format/diff checks; runtime semantics are unchanged. A new
cumulative second round and separate final-source security sitting follow.

### MVP-3 Step 3 second review corrections (2026-11-12)

The fresh second cumulative round and separate security sitting examine
`4599b1cb`. UI and authority reviewers report no confirmed finding; the authority
review executes 89 focused cases. Lifecycle review verifies a high finding:
live `/export`, `/workflows` and `/doctor` could validate narrower or invalid
configuration without notifying the shared startup-auto authority. The security
sitting independently confirms that path and a medium sibling in actual
preference preparation. Neither finding-bearing sitting is acceptance evidence.

Every live reader now uses the invocation's pinned configuration runtime,
including both hosts' doctor probes. Model fallback retains repository model
provenance from the same validated layers instead of reopening them. All five
closed preference setters report actual validated source mode and source
inspection/load failures before merging an update. Home model/setup, standalone
fresh/resumed setup, hint acknowledgement and mode settings pass the same
authority observer. A deliberate symlink write-only refusal does not invent a
configuration read failure; unrelated serialization/publication failure does not
substitute for a source observation.

An explicitly confirmed startup-auto save may replace the identical semantic
global mode already displayed and revoked on opening the picker. Its revision
is still captured before preparation: a different newer narrowing, invalid source
or independent revocation defeats re-admission. Positive known-baseline and
explicit-current-mode cases remain, alongside changed-after-confirmation,
five-writer and actual both-host observation regressions. The correction adds
46 CLI cases; 149 focused cases and all seventeen workspace lint/typecheck tasks
pass, with tooling lint/types, format and 887-file isolation checks.
The complete quieter workspace rerun passes 18,518 cases with 23 conditional
skips, including 7,799 CLI passes/twelve skips across all 488 CLI files. Its first
run exposed two stale boundary assertions expecting fallback to reopen project
files. Both existing cases now prove snapshot-only fallback followed by actual
owned-read global-alias refusal and configured-auto revocation; all fifteen
boundary/fallback cases pass separately before the complete passing rerun.
All six workspace build tasks, database sync, engine/fence/bundle closure and
compiled bootstrap/CLI smoke checks pass on the corrected production source.

All nine startup controls pass 27 physical fixed/removal/restored phases,
711 case executions and 36 required named removal witnesses. An independent
replay rechecks retained stdout/stderr, exact named assertion outcomes, complete
inventories, source/dependency/evaluation/runtime receipts and naturally joined
processes. Each retained tree has 25 files and 9.76–9.97 MB including its export
record, within unchanged bounds. Earlier selected captures with a misdeclared
parameterized witness name were refused; matching the actual runner identity
corrects that declaration without weakening outcome or retention checks. Selected
evidence remains `complete: false`. The whole manifest now declares 139 controls
and 549 required witnesses; every original 130 control declaration is preserved.

This closes the verified code findings, not Step 3 acceptance. A fresh complete
cumulative review and separate final-source security sitting remain required,
followed by current-head combined CI and maintainer PR review.

### MVP-3 Step 3 credential bootstrap correction (2026-11-12)

Two fresh regular reviewers examine cumulative `a751fd4a..e376215e` without
verified findings. Authority/lifecycle runs 102 focused cases; UX/configuration
runs 89. The separate Sol/high security sitting runs 129 cases and identifies
one medium residual: standalone credential bootstrap opened configuration again
only to obtain `homeDir`, after the starting-mode owner existed. A narrower
successful observation there could escape sticky revocation if a subsequent
owned read saw `auto` again. This finding-bearing security sitting is not
acceptance, and the regular verdicts do not supersede it.

Chat's production resolver now forwards `homeDir` from its already validated
snapshot through both interactive and headless key construction. The existing
opened-database branch and other commands' strict loader behavior stay intact;
no second chat configuration observation occurs merely to locate history.
Four new actual dispatcher/resolver regressions fail on `e376215e` and pass with
the correction, across fresh/resumed command routes and both output modes.
They use a changed invalid source, real in-memory provider storage/custom-endpoint
binding and a mocked keychain; they assert the exact selected home, joined
temporary resource and absence of credential reads. All 44 affected dispatcher
cases pass. This is evidence for eliminating the redundant read, not a runtime
reproduction of the transient narrowing exploit or a live-keychain test.
The full workspace rerun passes 18,522 cases with 23 conditional skips,
including all 489 CLI files and 7,803 CLI passes/twelve skips. All seventeen
lint/typecheck tasks, six prerequisite build tasks, format and 888-file
isolation checks pass. Existing causal declarations and their bounds are unchanged.

Fresh complete cumulative and separate security reviews on the corrective
commit remain required before implementation acceptance.

### MVP-3 Step 3 acceptance (2026-11-12)

The final corrective source is `f6b614746922f53779f6b9674428215255564c92`.
A fresh Terra/high complete cumulative review of `a751fd4a..f6b61474` reports no
verified finding and independently passes 54 cases across four focused files.
A new, separate Sol/high security sitting reviews that exact cumulative source,
reports no verified finding and independently passes 182 cases across sixteen
files with one worker. It verifies the removed credential-bootstrap reread,
all live reader/writer observations, captured-turn dispatch, confirmed-default
revision checks, native input/publication custody, hints and frozen grants.
Earlier finding-bearing security verdicts remain historical; they are not
counted as clean sittings. Interrupted broad reviewer invocations are not
acceptance runs; the stated counts come from completed bounded reruns.

Root's complete passing workspace run has 18,522 cases and 23 conditional skips;
CLI contributes 7,803 passes/twelve skips across 489 files. Seventeen lint/typecheck
tasks, six build tasks, format, 888-file isolation, database sync, engine/fence/
bundle closure and compiled bootstrap/CLI smoke pass. The latest correction
repeats the affected full toolchain and compiled checks; unchanged Step 2 native
profiles retain their separately bound acceptance. No local claim replaces actual
Windows/eight-target/installed-consumer or full causal-matrix CI execution.
The nine selected startup controls and independent retained replay are recorded
in the [second review corrections](#mvp-3-step-3-second-review-corrections-2026-11-12).
No confirmed MVP-3 finding is deferred, and no new design decision is pending.

### MVP-3 development implementation checkpoint (2026-11-12)

- [x] [Step 1](#mvp-3-step-1-local-acceptance-2026-11-12): ranged reads,
  bounded discovery/search, observed-read evidence and owned output storage.
- [x] [Step 2](#mvp-3-step-2-acceptance-2026-11-12): prepared exact writes,
  inspectable approvals/details, safe restored tool groups, retained workflow
  replay and native metadata-preserving publication/delivery. All 26 combined
  checkpoint CI jobs pass at `bc8c34b2`.
- [x] [Step 3](#mvp-3-step-3-acceptance-2026-11-12): the seven-tool default grant,
  configurable startup modes, current/default settings, live authority and
  both-host lifecycle integration, independently reviewed on `f6b61474`.

The development implementation is complete. The `development` to `main` PR
requires combined CI on its own head and the maintainer's detailed review;
this record does not claim that future run or a merge. The next implementation
milestone is MVP-4 under the existing decisions and its still-required ADR
approvals. The published npm version remains `0.1.1`, and the release guard is
unchanged. Physical-terminal/live-provider manual testing complements the
automated evidence; it is not claimed by source or mounted-terminal tests.

### MVP-3 SonarCloud follow-up (2026-11-12)

At `49f340e3`, both push and PR #99 GitHub Actions runs complete all 26 jobs
successfully, including the full filesystem/secrets matrices, eight native
profiles, Windows integration and four installed consumers. The separate
SonarCloud application check fails its new-code reliability/security ratings.
Its complete public API catalog has 209 issues: 183 code smells, nineteen
bugs and seven vulnerabilities; GitHub annotations expose only fifty.

Fresh Terra/high triage of all 26 bug/vulnerability reports finds no demonstrated
application vulnerability or correctness defect in their observed call paths.
The nineteen sorting reports concern deliberately ordinal string equality,
catalogs and source-bound inventories; locale-sensitive sorting would change
the contract. Three traversal reports treat explicit contributor/test argv as
LLM input. Two PATH reports concern the existing trusted contributor/CI
toolchain boundary, not installed runtime lookup. The GNU download verifies a
hard-coded per-architecture SHA-256 before extraction; this proves integrity,
not absence of public-request exposure or denial of service on downgraded
transport. The Docker producer overrides the image default with nonzero
UID:GID, dropped capabilities and no-new-privileges. These are source-context
dispositions, not a remote Sonar classification or a claim that its gate passed.

Fresh Sol/high source triage covers all 183 code smells across forty files and
33 language-qualified rules. It verifies two medium responsiveness problems:
root ignore preprocessing uses an unanchored repeated whitespace suffix regex,
and Windows private-stage path folding uses an equivalent repeated dot/space
suffix regex before OS path rejection. Admitted adversarial input exhibits
quadratic work: 64 KiB ignore lines stall for roughly 1.7–2.2 seconds, and raw
Windows `save_to` components can reach normalization without an OS component
length bound. The remaining 181 reports are optional readability/style choices
or inapplicable suggestions; no extra mandatory defective branch is established.
In particular, ordered awaits, code-unit surrogate checks, own-property checks,
the undeclared bundler define, and digest-pinned image tags keep their intended
semantics. No quality-profile suppression or remote issue closure is made.

The correction removes only the unnecessary repetition from the boolean ignore
suffix check and reuses the already-linear filesystem component fold in one
CLI-private pure helper. Stream-prefix, case, trailing ASCII dot/space and
protected-namespace semantics remain. Differential local verification matches
4,681 short mixed/Unicode/control inputs against the prior stage expression.
Six named performance assertions fail on the preserved prior algorithms,
while thirteen semantic controls pass; all nineteen pass after correction.
The production discovery regressions cover both tools and both root ignore
files, with separate CRLF/blank/comment/trailing-whitespace controls.

The complete passing workspace run has 18,541 cases, 23 conditional skips and
491 CLI files (7,822 CLI passes/twelve skips), with the corrected production
bytes. The subsequent test-only Windows guard addition is a declared extra
POSIX skip; its final focused cohort passes 32 cases with two Windows-only
skips on macOS. Windows CI now explicitly includes the new two files and the
actual inventory guard's long raw-component regression. Seventeen lint/typecheck
tasks, six prerequisite builds, formatting, 890-file isolation and causal
declaration provenance pass. Native Rust/build/loader inputs and the 139/549
secrets declarations remain unchanged. Fresh corrective cumulative/security
reviews and new current-head CI precede renewed PR readiness.

#### Corrective source acceptance

The exact corrective source is `7af8e05a`. A fresh Terra/high complete cumulative
review finds no verified finding and independently passes 32 focused cases with
two Windows-only skips on macOS. Its exhaustive Unicode scalar/suffix comparison
finds no normalization difference. A new, separate Sol/high security sitting
reports no verified finding on the same source, independently passes 108 cases
with the same two skips, and matches 17,440 additional normalization controls.
It follows actual ignore input and raw `save_to` admission through production
callers and checks protected paths, publication ownership and cancellation.

Root's exact-head full workspace run passes 18,541 cases with 24 conditional
skips across 890 files; CLI contributes 7,822 passes/thirteen skips across 491
files. All twelve requested test/build tasks complete successfully. The extra
Windows inventory guard accounts for the additional macOS skip; actual Windows
execution remains a current-head CI requirement. This locally accepts the
corrective source without replacing eight-target native, installed-consumer or
complete causal-matrix CI evidence. PR #99 stays draft for the corrected-head
run. Browser review access is unavailable, so no remote Sonar issue classification
is made and its separate quality gate is not claimed as passing.

#### Windows scheduling inventory correction

Both corrected-head CI attempts at `2e817559` reach and pass all eight native
profiles and package production. Their shared acceptance-tool prelude then
rejects the stale twenty-file Windows scheduling assertion: the workflow
already selects both new preprocessing regression files, but its test inventory
does not. The named assertion is independently reproduced locally before the
correction. These failures are retained as failed CI attempts, not complete
causal-matrix evidence.

`b20d7d1e` adds those two files in the same order, asserts twenty-two files and
updates the case name. All original twenty files, strict command equality,
serial execution, media cohorts, required conditions and timeout checks remain.
Root's complete acceptance-tool suite passes all 1,093 tests with no skips;
focused ESLint, formatting and tools typechecking pass. Fresh independent
Luna/medium correctness and Sol/medium gate-preservation reviews both report no
finding and independently pass all eight scheduling tests. Production bytes
remain at `7af8e05a`; no runtime/native change or new approval is introduced.
The final head still requires combined CI before PR readiness.

SonarCloud's `2e817559` analysis automatically closes both corrected S8786
issues as `FIXED`, adds no issue key and retains the other 207 open reports.
Its reliability/security gate remains red on the previously documented
source-context dispositions; no profile suppression or manual remote
classification is made.

#### Geometry fixture coverage deadline

At `9e6661e9`, the development coverage job passes. The PR coverage
[job](https://github.com/HodeTech/Relavium/actions/runs/43244826843/job/131280362364)
finishes 889 files successfully and reports one default-deadline failure:
`bounds reverse-backtick geometry with 'ZWJ' boundaries` takes 5,023 ms against
Vitest's default 5,000 ms. Its three siblings take 4,837, 4,842 and 4,958 ms.
The remaining population is 18,539 passing cases and 25 conditional skips.
Production markdown, this fixture and coverage orchestration have no change
from the merged MVP-2 source; this is not a demonstrated MVP-3 runtime defect.

A separate Sol/high investigation inspects the installed Vitest 3.2.6 elapsed
check after a synchronous callback and the live 4,000-unit projection bound.
Each fixture preserves three depths (48/96/192), 336 reverse append/draw
operations, initial/final draws, three full-source parse/layout oracles, nine
deterministic work bounds per depth and two normalized-work comparisons.
Independent normal timings are 891–975 ms per kind; focused V8 timings are
1,466–1,595 ms with every assertion passing. That focused coverage command exits
nonzero because four CLI cases cannot meet unrelated engine coverage floors;
it is diagnostic timing evidence, not full coverage acceptance.

`16fad5a2` defines a finite 15,000 ms deadline only for those four cases, matching
the adjacent 400-draw fixture and the existing causal deadline ceiling. All
inputs, draws, oracle comparisons and work bounds remain. Root's full-file AST
comparison, after removing only that deadline and comments, matches `9e6661e9`
exactly. All 92 stream tests pass with no skips, alongside 77 causal timeout/
outcome tests, CLI typechecking, focused lint and formatting. Fresh Luna/medium
and Terra/medium reviews report no finding; Luna independently passes all four
focused cases. No production source, global deadline, coverage threshold,
exclusion, dependency or control manifest changes. Corrected-head combined CI
remains required before PR readiness.

#### Authenticated catalog remediation

The historical `4e337553` checkpoint completes both PR and development CI runs
with 26/26 successful jobs. The maintainer subsequently authorizes authenticated
SonarCloud issue management and requests action on the complete remaining
catalog. The following source and remote dispositions supersede the earlier
read-only triage; the historical failed attempts above remain recorded.

All 207 open baseline keys are individually reconciled, with no missing or
extra key. The source correction is `42bba7f2` / `5228da6d` / `9f7811ae`:

| Action | Count | Basis |
|---|---:|---|
| Implemented correction | 131 | Cohesive private phases for all 36 complexity reports; explicit presentation/validation mappings and equivalent language idioms; two independent fixed-input I/O cohorts parallelized; HTTPS-only download redirects and a nonroot musl image default. Both reviewed loader integrity pins are refreshed. |
| False Positive | 36 | Nineteen canonical ordinal string sorts; three contributor-owned argv reports; four indirect Error subclasses; four dependent partial reads/writes; intentional UTF-16 operations, undeclared-global detection, hexadecimal grouping and literal string-pair inference. |
| Accepted intentional behavior | 40 | Thirty dependency/custody/cancellation-ordered awaits; three stateless viewport row keys; two contributor toolchain PATH lookups; two ordered target-tuple defaults; one native-probe boolean, one ordinal tie comparator and one owned-map cleanup snapshot. These are retained designs, not deferred implementation tasks. |

Every False Positive and Accepted transition includes its source rationale and
is independently read back from the project/PR-scoped API. The immediate catalog
receipt is 131 OPEN / 40 ACCEPTED / 36 FALSE_POSITIVE / two already FIXED S8786
reports. Implemented corrections require a fresh source analysis for scanner
closure; no quality profile, severity, exclusion or suppression is changed.
Detailed per-key working records remain local under `docs/reviews/` in accordance
with the documentation standard; tracked acceptance is this register.

The refactors preserve exact read/write offsets, finite diff/discovery budgets,
policy and ownership checks, native metadata/publication custody, replay
validation, rendered wording and source-backed masked review. Root's review
adds an admission check after the extracted asynchronous mode action, before
opening another prompt. Both cancellation and owner replacement regressions
fail when that check is removed and pass when restored. The extraction also
retains discovery error propagation outside `finally`; no validation branch is
discarded to lower a metric.

Local verification passes 18,543 workspace cases with 24 conditional skips,
all 17 lint/typecheck tasks, all six builds plus formatting, 1,093 acceptance-tool cases
without skips, formatting, DB synchronization, isolation and seam/engine/bundle
closure. The actual macOS profile passes all 35 declared Rust parents and eleven
Node lifecycle cases. The canonical profile executes fault-injection parents
individually; a default parallel cargo invocation is not substituted for that
evidence. Local complete wire and 23-mechanism usage causal controls, compiled
bootstrap/CLI, media, overflow and budget-replay smoke checks pass. A local
`development-current` native asset set deliberately refuses complete-platform
package production; actual eight-target profiles, four installed consumers,
the full filesystem/secrets matrices and the final combined CI remain the
current-head PR checks.

The first fresh Sol/high complete cumulative review and Terra/high native,
delivery and core review report no finding; they independently pass 25 mode and
ten delivery cases. A separate fresh Sol/high security sitting reports no
finding after reviewing the complete delta, actual callers and all 207
dispositions; its independent cohorts pass 386 cases with two Windows-only
skips. Root verifies its 41 source hashes and per-key reconciliation. The fresh
second Terra/high complete cumulative and Sol/high CLI/UX/disposition reviews
also report no finding. Sol independently passes 128 focused cases and compares
135 documents, 53,258 pages, 466,560 key actions and 121 line-diff pairs against
the baseline with exact equality. Both rounds and the separate security sitting
bind the `9f7811ae` implementation before the scanner follow-up below.

No runtime/Cargo dependency, public package contract, accepted architectural
decision or release permission changes. Work stays on `development`; maintainer
review and merge remain separate. The latest scanner and combined platform
results are owned by [PR #99's checks](https://github.com/HodeTech/Relavium/pull/99/checks),
which must match its final head before merge; local checks do not certify them.

#### Fresh analysis correction receipt

The fresh analysis explicitly binds `372e5488` and automatically marks every one
of the 131 source-correction keys FIXED. Twelve obsolete contextual records also
close as the code moves. Six new records are checked against their actual new
sites: two string-inventory sorts receive independently verified False Positive
transitions, and two ordered parent-validation/orphan-sweep awaits receive
independently verified Accepted transitions. Their underlying canonical ordering,
cancellation, custody and resource limits remain intentional.

`3240fb88` fixes the other two records: a redundant zero assignment in line-range
selection is removed, and the pure Windows probe buffer-size calculation is
extracted from its remaining over-threshold test helper. The allocation, pointer
writes, I/O status block and pending syscall lifetime remain together in the
original attempt. This changes no registered parent, 60+8 rename rows, twelve
security measurements, syscall parameter or production Windows publication.

Full workspace verification is repeated successfully: 18,543 passing cases,
24 conditional skips, lint/typecheck and six builds. The focused filesystem
cohort passes 98 cases, the actual macOS profile again passes all 35 parents and
eleven lifecycle cases, and pinned Windows test cross-compilation passes without
claiming Windows execution. A new Sol/high complete cumulative review examines
all 45 changed files through `3240fb88`, reports no finding and independently
passes 99 cases without skips. A new Terra/high focused corrective security
sitting reports no finding after verifying exact read bounds, ABI size formulas,
types, held buffers and the unchanged pending-operation handling; it runs no
independent test suite and does not recertify unrelated code.

Final native source SHA-256 is
`7937e1ab3698eaadc6068fc86daf76cfd904d24dd76156fed9d909f3cdf53d47`;
reviewed recipe and loader bindings remain
`1209fc99aff264a3ea04afc1ec0fbef4a95a683d2e8e54df57ef6b163c0ba198` and
`e7edb7aeb59fdd61fd933dade7d05eae852db6a69b8dff97590a94119e74040a`.
The two `372e5488` CI attempts are superseded and cancelled rather than counted
as passing combined evidence. The corrected final PR head must obtain its own
complete scanner/platform checks. No finding is manually marked fixed; source
closure remains a fresh-analysis result.

#### Causal inventory correction receipt

The `f13c6a1b` PR run correctly refuses the secrets matrix with `Declared
workload drift`: the two Sonar prompt-boundary regressions extend the complete
mode-settings file from 23 to 25 cases. Four declarations had retained the old
counts. The two picker-only controls now require 25 cases and the two combined
writer/picker controls require 48; the writer-only cohort remains 23.

All four affected controls pass fresh physical fixed/removal/restored runs with
the complete 25/48-case inventories, their existing named negative witnesses,
exact restoration and unchanged developer sources. These selected diagnostic
runs retain `complete: false`; they do not substitute for the complete CI family.
All 1,093 acceptance-tool cases pass without skips. No test selection, assertion,
mutation, witness, timeout, evidence bound or runtime source changes. The failed
PR run and superseded push retry remain historical evidence; the corrected head
must pass fresh complete scanner/platform checks before merge.

### PR #99 correction plan (2026-11-13)

**Status: implementation and local review complete; current-head CI/scanner
checks and maintainer review govern the merge checkpoint.**
The maintainer supplied additional independent reviews against `80e8cd88`.
Their claims are checked against current code and accepted contracts, with
focused reproductions where needed. The review-owned Home catch is rejected:
it silences an existing visible configuration error and fails its regression;
restoring the existing owner catch makes both affected cases pass. Approximate
finding counts and grep-only coverage claims are not accepted as defect proof.

Keep the verified corrections in **one cohesive increment**, with package-scoped
commits, instead of creating a review cycle for each small finding:

- Runtime correctness, privacy and UX: output-reference projections, source/diff
  admission, current approval/notice visibility, protected aliases, discovery
  work and ignore roots, owned teardown and truthful uncertain-write outcomes.
- Native ownership and proof: source admission, producer custody and recovery
  completion under accepted [ADR-0126](../../decisions/0126-native-write-admission-and-recovery-keep-explicit-lifetime-proof.md).
  The maintainer authorized implementation after the supplied design findings
  were checked and required clarifications incorporated. Preserve
  existing atomic publication, security policy and evidence on uncertainty.
- Verification and delivery: targeted real boundary/negative tests, byte-pin
  checkout rules, source-bound artifact retry behavior, measured outer CI
  scheduling and current reference/runbook status. Keep every case, witness,
  internal deadline and release gate unless separately justified and approved.

The detailed disposition register belongs in ignored `docs/reviews/`, with an
individual outcome for each supplied claim and evidence for confirmed fixes or
rejections. Existing accepted limitations remain explicit; no issue is moved to
a future milestone merely to close this increment. ADR-0121 is not accepted,
filesystem containment is not relaxed and symlinked private storage is not
silently enabled by following a reviewer suggestion.

After implementation, run the appropriate complete toolchain and actual native
profiles, two fresh independent cumulative review rounds and a separate native
security sitting. Fix verified findings and commit them, then obtain fresh
source-bound complete CI and Sonar results on the final PR head. The passing
`80e8cd88` PR run (26/26) is historical evidence, not acceptance of later fixes.
Its push retry's cancelled Node-22 advisory job completed typecheck, tests and
build before the outer watchdog, but is not counted as a successful check.
Maintainer review and merge remain separate.

#### Correction author checkpoint (2026-11-13)

The verified corrections are implemented on `development`; fresh independent
review and final-head platform acceptance remain open. ADR-0126 is Accepted,
including the quiescent upgrade boundary, exact v1/v2 exclusion rules, the
single Linux source-admission cut, lifetime claims and bounded cleanup tail.
Native failure facts stay private, and interrupted sessions disclose unresolved
effects only after actual producers join. No release authority is added.

The author toolchain passes **18,626 workspace tests / 24 conditional skips**,
lint, types, build, formatting, DB sync, isolation and engine/seam/bundle gates.
All **1,116 acceptance-tool cases** pass without skips. Compiled bootstrap,
CLI workflow/cancellation, overflow capture and budget-replay smoke checks pass.
The source-bound macOS profile passes **42 Rust parents / four subprocess
helpers ignored** and all eleven Node lifecycle cases. The actual native-record
TypeScript inventory suite passes 15 cases with two platform-specific skips.
Windows source and test bodies cross-check with the locked bindings; this is
not Windows runtime evidence.

Targeted native arm64 GNU and musl controls exercise image-layer overlay files,
replace/append, exact byte/policy refusal, post-open cancellation/error/crash,
unavailable `faccessat2`, and effective-versus-real UID ACL denial. The isolated
ACL worker receives no network or source tree and only its required capabilities.
The separate PID-namespace harness is mandatory in Linux CI. Its local attempt
refuses the available Docker Btrfs volume, outside the accepted filesystem
profile; no namespace proof is inferred from that refusal. All eight native
targets and four installed consumers must still pass on the corrected head.

The complete filesystem/secrets declarations reconcile 254 controls against
2,455 collected cases across 72 cohort files; all source anchors remain exact.
The two chat cohorts now require 143 cases, and the usage permanent cohort
requires 459 while retaining its 71 native children and timeout/readiness rules.
No mutation, witness, assertion selection or internal deadline was removed.
Earlier failed author runs exposed stale inventory pins and a contingent
artifact-read diagnostic; the frozen-source complete tools run is green.
The supplied review register retains each original claim and its disposition;
it is not a substitute for the two new cumulative rounds and separate security
sitting required below this checkpoint.

#### Correction round 1 and repairs (2026-11-13)

Three fresh scoped reviewers examined `80e8cd88..29002276`. Terra/high found no
native source issue and ran no independent tests. Sol/high's CLI sitting found
the required interruption notice could reach an already unmounted store, and
the newly added append byte-count description contradicted the native result;
476 existing cases and two reproductions passed. A separate Sol/high sitting
found the required production host/native lower-overlay proof absent, plus
stale ADR-0126 approval wording and missing model-schema bounds; 444 focused
cases passed. These findings prevented acceptance of that review round.

The Home repair retains a fixed content-free fallback until acknowledged stderr
delivery after actual producers and terminal restoration join. Seven real
fresh/resume/clear/reseat and delivery regressions fail on `29002276` and pass
after repair. Model schemas now communicate the existing byte floors, and the
canonical result description preserves `write_file`'s append-fragment count
and `edit_file`'s complete-file count. ADR-0126's current descriptions say
Accepted, while final implementation/platform acceptance stays open.

A source-bound contributor bundle drives the actual TypeScript filesystem,
registry and native addon on image-layer lower files. Unprivileged, networkless
arm64 GNU and musl runs pass overwrite/append, unchanged preparation evidence,
stale-source refusal and cancellation before claim, after publication before
settlement, and after committed settlement. The pre-settlement case observes
real published bytes while the production in-memory journal is still prepared;
it then retains that row and cancels delivery. This is not SQLite durability or
mid-native-call cancellation evidence. An isolated `80e8cd88` source and native
build genuinely refuses during preparation on the same lower-file mechanism:
bytes and identity stay unchanged while ctime changes. No loader-pin mismatch
is used as the negative witness.

The `29002276` CI checkpoint correctly fails two new proof/gate mismatches:
the test-marker scan also rejected the fixed production error prefix, and a
small producer PID collided with a consumer's Node worker PID. The corrected
scan permits only the exact production prefix and continues rejecting other
test hooks, including markers after it. The namespace fixture advances its own
PID allocation and independently proves distinct namespaces and `ESRCH` while
the producer lives. Its complete native recovery proof remains mandatory in CI.
Linux contributor tooling uses the existing workspace Node floor; the actual
GNU/musl native profile still executes exact Node 22.0.0 inside pinned images.

Repair validation passes 18,634 workspace tests with 24 conditional skips and
all 1,116 acceptance-tool cases without skips. The final contributor-only cut
also passes actual GNU/musl runs and direct CLI types; refreshed native binding,
30 asset/delivery/checkout tests, build and formatting pass. A late UI author
edit missed the earlier cached typecheck; a stable state capture and the final
direct typecheck correct that checkpoint gap. The source-bound macOS population
remains 42 Rust parents, four subprocess helpers and eleven Node lifecycle cases.
Fresh cumulative round 2, the separate security sitting and corrected-head
complete CI/scanner acceptance remain open; these author receipts do not close them.

#### Correction round 2 and standalone repairs (2026-11-13)

Fresh Terra/high native and Sol/high core/delivery reviewers report no source
findings at `d382cff0`; they independently pass 74 and 625 focused cases
respectively, with their named platform skips. A fresh Sol/high CLI reviewer
passes 480 existing cases but reproduces a high-severity standalone disclosure
gap: a suspended TTY can hide the notice, and a late producer can send its raw
warning before alternate-screen restoration. That finding prevents round-two
acceptance. It does not change the already repaired Home behavior.

The standalone repair shares a command-owned fixed pending notice across fresh,
resume, clear and reseat. TTY delivery follows actual host join and acknowledged
terminal restoration. Plain/JSON start a retained, captured stderr write while
the session is active; final cleanup awaits that same acknowledgement, and a
later joined turn starts a fresh warning epoch. No durable notice or stdout
frame is added. All 17 new controls fail on `d382cff0` and pass after repair;
286 scoped cases pass.

The native security sitting separately reviews `d382cff0` and finds no confirmed
native/effect/filesystem/delivery issue. Its 281 focused cases pass, with named
fixture/platform skips. It does not certify standalone delivery or unrun
platforms. The later CI fixture delta requires a scoped security follow-up:
namespace numbers may be reused after the producer namespace has ended, so
identity separation is required while both namespaces are alive. Recovery
after producer death still requires the real joined death and retained native
claim proof. Three protocol controls preserve the live separation guard and
allow a reused dead namespace number; the old script fails that negative
control. They are synthetic protocol tests, not native platform evidence.

Repair author verification passes 18,651 workspace tests / 24 conditional skips,
all 1,119 acceptance-tool cases without skips, lint, types, build and formatting.
The source-bound macOS profile retains 42 Rust parents, four ignored subprocess
helpers and eleven Node lifecycle cases; 33 focused asset/delivery/checkout and
protocol controls pass. Complete cohort reconciliation preserves all 254 source
anchors and witnesses across 72 files / 2,472 cases. The two chat cohorts require
160 cases; usage requires 476 with its 71 native children, readiness and deadline
rules unchanged. A new clean cumulative round, separate CLI security sitting,
the native delta check and final-head complete CI/scanner checks remain open.

#### Correction cumulative review and security checkpoint (2026-11-13)

A fresh Sol/high complete cumulative round reviews `80e8cd88..6389cd9b` and
the exact model-description correction committed at `7f00febd`. It reports zero
remaining findings and independently passes 1,081 focused cases, with two
platform skips and one ignored Rust subprocess fixture. The one optional
directory-description suggestion is corrected and reviewed against the actual
result contract; it does not change runtime result semantics.

The separate Terra/high CLI/session/sink security sitting at `6389cd9b` reports
no confirmed issue and independently passes 453 focused cases. A separate
Sol/high native delta sitting preserves the earlier 281-case native security
receipt: its three protocol controls pass, and the actual post-death native
recovery requirement remains intact. These are scoped security receipts, not
certification of unrun platforms or unrelated unchanged systems.

Both `6389cd9b` CI runs execute all eight native target producers and all four
installed consumers successfully. Their Windows integration cohort correctly
rejects two new test-fixture mistakes: a Unix-only expected path separator, and
a manually created private hierarchy without Windows' required protected DACL.
The test-only correction at `b3b36169` uses native path separators and lets the
native adapter create its exact secure hierarchy. All version/identity/privacy
assertions and the Windows test remain enabled. No ACL or admission floor is
relaxed. These failed integration runs are not counted as passing combined CI.

#### Correction scanner follow-up source checkpoint (2026-11-13)

The fresh correction scan adds 43 records. Each is checked against source:
16 receive source fixes, six are verified False Positives and 21 are Accepted
intentional patterns. All 27 remote transitions include a reason and pass an
independent read-back. The detailed per-key register stays in ignored
`docs/reviews/`; no profile, severity or exclusion is changed.

The source fixes through `76cf3fda` name the existing snapshot, discovery,
display-retention, review-transition and bounded-diff phases without moving
authority or cleanup checks. Fixture outcomes become explicit statements;
equivalent numeric patterns, generated probe text and Docker recipe populations
are preserved. The namespace contributor helper now rejects option-shaped
images and unencoded Docker mount CSV delimiters before any Docker action.
Ten real orchestrator admission controls include nine failures on the old
source; they are argument-boundary evidence, not native platform execution.
Necessary sequential yields/observations, ordinal evidence sorting and the
trusted contributor toolchain boundary remain explicit intentional choices.

The unchanged final-source populations pass **18,651 workspace cases / 24
conditional skips**, including 7,919 CLI cases / 13 skips across 494 files,
and **1,129 acceptance-tool cases without skips**. Lint, strict types, tooling
checks, build and formatting pass. The source-bound macOS profile retains
42 Rust parents, four ignored subprocess fixtures and eleven Node lifecycle
cases; 71 focused native tool controls pass with refreshed assets.

The first full CLI attempt has two existing child-deadline failures and one
existing acquisition-wait failure; isolated controls and the unchanged complete
CLI repeat pass. Their cause is not established and no assertion or deadline
is changed. An acceptance-tool attempt overlaps the author's commits and
correctly rejects changed HEAD/index evidence; the frozen-source complete
repeat passes all 1,129 cases. These failed attempts remain separate receipts.

The final source acceptance below owns the completed review/security receipts.
Verified outcomes for every source-corrected scanner record and corrected-head
complete CI remain required in current PR checks; historical local or partial
platform receipts do not supply that merge authority.

#### Correction final development source acceptance (2026-11-13)

The correction's implementation, requested review/fix rounds and separate
security acceptance are complete on `development` through `76cf3fda`.
The original supplied review register retains every claim's concrete disposition;
no confirmed correction finding is deferred to MVP-4. The later 43-record
scanner follow-up remains individually auditable as described above.

Fresh round-one reviewers inspect the complete `6389cd9b..76cf3fda` delta:
Sol/high's CLI/core review reports zero findings, independently collects 29
filesystem passes / two platform skips and verifies 210 exact baseline/current
diff-output and callback comparisons. Terra/high's native/delivery review reports
zero findings, independently passes 50 tool controls and verifies generated
child-program bytes and both recipe populations are unchanged.

A new Terra/high round two examines the complete `80e8cd88..76cf3fda` correction,
surrounding invariants and pending phase checkpoint. It reports no confirmed
material finding and independently passes 648 Vitest cases / two platform skips
plus 33 native delivery/protocol controls. This is a complete cumulative review,
separate from the earlier clean 1,081-case round and the security sitting.

A fresh Sol/high separate corrective security sitting at `76cf3fda` finds no
confirmed security issue in its examined cumulative boundaries. Its independent
checks pass 733 TypeScript cases, 65 Node tooling cases and 18 Rust cases, with
two Windows skips and two ignored subprocess fixture entry points. It traces
native admission/custody/recovery, terminal/notice authority, privacy, consent,
bounded work and source-bound delivery. Unrelated unchanged systems and unrun
platforms are not recertified.

Final author checks retain the 18,651 workspace and 1,129 acceptance-tool totals,
893-file isolation, DB sync, engine/seam/bundle gates and the source-bound macOS
profile. The compiled bootstrap's 177 controls and workflow/cancellation,
overflow-capture and budget-replay smoke checks pass on the corrected bundle.
The subsequent documentation-only checkpoint does not change executable source,
native build inputs, assertions, workloads or deadlines.

The [current PR #99 checks](https://github.com/HodeTech/Relavium/pull/99/checks)
must still supply successful final-head scanner/quality-gate, all eight actual
native profiles, Windows integration, four installed consumers and complete
combined CI before merge. This record claims development source/review
acceptance; maintainer review, merge and publication are separate. ADR-0121
remains Proposed and the publication guard remains closed.

#### Correction scanner rescan follow-up (2026-11-13)

The `f18e8434` scan confirms 14 of the original 16 source keys Fixed, retains
one preparation complexity record at 16 and reports one new retention-helper
complexity record at 16. The guarded contributor mount call still receives the
taint report: its exact image and CSV-source admission, ten real orchestrator
controls and independent security/general reviews establish a False Positive
after the hardening. The relocated sequential fixture-read record receives the
same individually reviewed Accepted rationale. Both remote transitions pass
read-back; they do not suppress a real unguarded argument boundary.

The two complexity records receive the smallest additional helper extractions
at `e61ae0fa`: failed-preparation release retains its ownership guard and fixed
error precedence; synchronous list reconciliation remains after eviction and
before frame flush. A fresh Sol/medium scoped general reviewer finds no issue
and reconstructs both files to verify helper-only changes. The separate
Sol/high security delta sitting confirms unchanged authority, custody and
classification. The additional Promise continuation occurs only after actual
release on failed preparation; no admission or producer work moves with it.
This readability-only follow-up does not replace the preceding complete
cumulative round or independent security sitting.

Author checks pass 148 affected cases, CLI strict types/lint/format, the unchanged
complete CLI population of 7,919 cases / 13 skips, and all seven build/format
tasks. Other workspace source, native source/build inputs, acceptance-tool
workloads, assertions and deadlines are unchanged; their prior source-bound
receipts retain their exact scope. The new analysis must confirm both remaining
complexity fixes, and complete current-head platform/consumer/CI remains the
merge requirement.

#### Controlled publication fixture follow-up (2026-11-13)

The `c278c7c6` push checkpoint passes all 25 prerequisite jobs but its final
workspace run fails one prepared-write fixture: two competing executes both
reject where the test assumes exactly one fully acknowledged success. The
other 7,917 CLI cases pass with 14 platform skips. This is not accepted as an
infrastructure failure or retried unchanged.

A private unchanged-source GNU reproduction records 22 zero-fulfilled outcomes
in 564 races, including exact winner bytes with `possibly_published` and
uncertain cleanup. An observational pass correlates an actual nonblocking
inventory-lock refusal with retained evidence. macOS and nonroot GNU negative
controls do not reproduce the failure. The historical CI log omitted both
exceptions, so this proves the same-source failure mechanism and invalid
liveness assumption, not the exact historical CI syscall. The accepted contract
requires exclusive publication and conservative cleanup uncertainty, rather
than guaranteed progress for uncontrolled contenders.

The test-only correction at `a0acfc66` keeps all eleven cases and the original
mutation-free missing-parent checks. It holds one real native stage at its
publication-dispatch boundary while the competing host execute must publish
and join cleanup successfully, then invokes the captured real native publication
for the stale writer. Assertions require both native calls, the exact winner
result/bytes, typed nonretryable refusal, no target clobber, no stage/record
remnants, both prepared releases joined and the loader spy restored. No native
outcome is fabricated. This is a controlled stale-target cut, not a new
uncontrolled-write progress guarantee or direct observation of an OS rename.

Author checks pass the actual macOS eleven-case file, CLI types/lint/format and
fresh GNU/musl nonroot standalone production-host/native fixtures. The Linux
standalone wrapper is distinct from the Vitest loader spy; actual Windows and
corrected-head full CI remain required. Production TypeScript/Rust, native
inputs, workloads, case counts and deadlines are unchanged. Independent reviews
and the scoped security follow-up own acceptance of this verification-only
change; no ADR or product-policy change is introduced.

Fresh Terra/high round one and Sol/high round two each report zero findings
and independently pass the actual macOS eleven-case file. A separate Sol/high
security follow-up confirms that the fixture calls both real native publication
methods, joins actual cleanup, preserves the no-clobber oracle and owns its
temporary resources. Its 505-entry non-test runtime/native/core/tooling/workflow
tree comparison is byte-identical to the preceding accepted source. These are
scoped verification-only follow-ups; the prior complete cumulative and separate
security sittings retain their unchanged production scope. Corrected-head
Windows, complete CI and scanner checks remain the final merge gate.

### ADR-0127 supplied review and design acceptance (2026-11-15)

**Design accepted; implementation authorization and acceptance pending.**
The maintainer requested reconciliation of three supplied design reviews,
acceptance of the corrected documents and a separate approval before product
implementation. A subsequent instruction added a careful file-publication mechanism comparison before proceeding. That instruction changes the documentation
work, not the reserved implementation gate.

[ADR-0127](../../decisions/0127-macos-write-metadata-has-distinct-parent-and-file-profiles.md)
and its [canonical native design](../../reference/cli/native-filesystem-metadata.md#macos-parent-and-file-attribute-profiles--adr-0127)
now make runtime post-rename proof mandatory before success. They separate the
actual OS-managed parent and actual-user-interaction evidence from synthetic
probes, restrict last-used admission to the file role, and preserve the existing
uncertainty/cleanup/journal boundary. The
[chat design](../../reference/cli/chat-session.md#denial-guidance-design--adr-0127)
and linked runbooks own denial guidance and reproducible evidence collection.

Supplied review disposition (A/B/C identify the three reports in order):

| Supplied item | Verified disposition |
|---|---|
| A1 — runtime versus test-only post-publication proof | Confirmed ambiguity. Native design now requires joined target identity/metadata and parent verification before successful return/settlement; failed proof after rename uses the possible-publication path, never a pre-effect denial or repair/retry. |
| A2 — real parent MACL evidence | Confirmed underspecification. All four actual host operations must run under a previously observed OS-managed MACL parent without changing its label; unavailable evidence remains an open gate. |
| A3 — actual create/use/edit | Confirmed coverage gap. A separate controlled actual-user interaction and full edit case records visible names/outcome facts. Synthetic last-used regression remains separate; unsupported names are honest product limits, not ordinary-use passes. |
| A4, B1, C1 — actionable and consistent denial presentation | Confirmed UX gap. Exact neutral code-based hint, fixed aggregate native explanation, safe-reason parity and a user troubleshooting destination are specified for Home/TUI/continuing plain chat. One-shot/JSON behavior remains separate. |
| B1/C1 — error-shape assertions | Corrected the reports' premise: `errorRecoveryHint` already accepts code/message/context. `user_rejected` is an approval reason on an error whose public code is still `tool_denied`; the subtype does not survive as a typed presentation field. No message parsing or new discriminator is selected; generic loss of the mode shortcut is explicit. |
| B2 — parent last-used admission and new-file value origin | Confirmed unjustified expansion. Parent admission removed; a new file preserves only the exact value/absence actually observed on its OS-created template. |
| B3 — reproducible mechanism evidence | Confirmed missing tracked reproduction. The verification runbook records contributor commands, the exact synthetic name, dated observations and their scope. It distinguishes its context-managed reproduction from the original handle setup and does not claim a new execution. |
| B4 — source attribution and suffix semantics | Confirmed overstatement. DTS attribution is narrowed to its tentative 2019 observation/UUID setup; no stable MACL inheritance claim is inferred. The exact `#PS` copy/save property rationale is sourced, without broad name admission or value parsing. |
| B5, C6 — temporary workspace/dependency state | Confirmed roadmap hygiene issue. Temporary working-tree guidance removed; unrelated dependency changes are outside the correction and unchanged. |
| B6 — terms, four journeys and related decisions | Clarified profile versus object role, named create/overwrite/append/exact-edit explicitly, and tied the native/UI increment to ADR-0120. |
| C2 — related ADR links | Added ADR-0057 and ADR-0117 (then Proposed, Accepted 2026-11-16), without activating its separate return-to-model policy. |
| C3 — fragment stability | Preserve the historical proposed-section fragment as an explicit alias and link current text to the accepted-design heading. New local fragments are checked alongside document links. |
| C4 — forward note | Added a dated ADR-0125 amendment pointing at the accepted corrected design and reserved implementation gate; its historical body is retained. |
| C5 — bounds | Retain the existing bounded metadata observations rather than invent a wider parent allowance or new unproved limit. No implementation claim follows from agreeing the bounds. |

A fresh Terra/high design review found one medium procedure gap: the full
actual-interaction edit was accidentally conditional on observing last-used.
That condition is removed; the reviewer reread the corrected unconditional
success/refusal/attention path with no remaining finding. A separate Sol/high
security design review and final procedure reread report no security design
finding. These reviews cover the corrected documents, not implementation or
upstream binary behavior. Document checks pass whitespace, new local links and
fragments, one H1 outside fences, and syntax-only parsing of both documented
Python probes. The probes were not executed in this checkpoint.

The [publication tradeoff analysis](../../analysis/macos-file-write-compatibility-2026-11-15.md)
distinguishes destination write/truncate from private-stage replacement. It does
not infer an exact metadata guarantee from successful writing, documentation or
user reports. This establishes a real compatibility tradeoff but does not authorize
silently replacing Relavium's accepted atomic publication with in-place writes.
The dated ADR-0127 amendment links that reasoning and retains the real-use gate.

This checkpoint changes documentation only. Existing product/native source,
assets, effect formats and dependency policy are unchanged. No source build,
product test, actual-user interaction, platform/consumer acceptance, merge or
publication is claimed. The maintainer's separate implementation approval is
the next gate; the current native source can still reproduce the reported denial.

### ADR-0127 further supplied review reconciliation (2026-11-15)

**Corrected design accepted; implementation remains unauthorized and unstarted.**
The maintainer supplied three further reports and again explicitly required
waiting for separate implementation approval. Each finding was checked against
the current source and the existing design rather than adopted as an instruction.
This follow-up retains one cohesive correction increment and its review gates.

The [native profile](../../reference/cli/native-filesystem-metadata.md#macos-parent-and-file-attribute-profiles--adr-0127),
[diagnostic policy](../../reference/cli/chat-session.md#denial-explanation-trust-and-output-policy),
approval reference and runbooks now own the refined requirements. The dated
[ADR-0127 amendment](../../decisions/0127-macos-write-metadata-has-distinct-parent-and-file-profiles.md)
records the clarification without rewriting earlier decision text. A/B/C below
refer only to the three reports supplied for this follow-up, in order.

| Supplied item | Verified disposition |
|---|---|
| B1 — generic `user.*` includes content-dependent `#C` | Confirmed high-priority design gap in the existing prefix-only native rule. The corrected file role refuses every generic name containing ASCII `#`, including known, unknown, empty and mixed suffixes; unchanged-parent suffix values remain opaque revalidation evidence only. Exact quarantine and last-used rules stay separate. Native refusal and parent non-copying regressions are required. |
| B2 — not every denial explanation is a fixed host label | Confirmed. The approval UI accepts optional user text which enters the public error message; terminal control stripping is not redaction. The canonical policy retains typed explanations with explicit diagnostic-output scope, existing finite producer redaction before its cap, bounded untrusted Home/TUI/plain rendering and redirected-output/JSON-value fixtures. No subtype is inferred from text and no schema is added. |
| C1 — new-file size could be taken from the empty template | Confirmed ambiguity. Runtime proof uses the completed pinned payload length, proved against the reviewed output buffer's byte length before publication; security policy still derives from the source/template. Empty, multibyte and full appended output are required controls. |
| C2 — continuing plain chat lacks a reason line | Confirmed in `drivePlain`; the previous intent was insufficiently explicit. Adding the shared safe explanation before the hint is now a named implementation requirement with presentation tests. Existing source is not claimed to do this. |
| C3 — hint attributed to ADR-0120 | Confirmed attribution error. The append-only ADR amendment identifies 2.5.H's `errorRecoveryHint` as its origin; ADR-0120 remains related UX context. |
| C4 — help URL is unavailable before merge | Confirmed delivery dependency. Before an artifact carrying the constant URL is published, the guide must exist on `main` in release ancestry and the URL must resolve. Local source users use the tracked file meanwhile; there is no runtime request or new publication permission. |
| C5 — reviewer reran the mechanism probes | Retained as a separately attributed supplied observation in the verification runbook, including the no-MACL negative result. The earlier author checkpoint truthfully records that its probes were not executed then. No independently bound product/platform acceptance or benchmark is inferred from the supplied report. |
| A1/A4 — distinguish accepted design from shipped implementation | Clarified implementation metadata as not authorized or started. Keep the canonical `Status: Accepted` enum rather than invent a composite status; indexes/reference/roadmap preserve the separate implementation gate. |
| A2/A3, A5, A9/A10 — uncertainty, strict parent proof, exact names and comparison/forward notes | Retained. These reports confirm the selected boundaries; they justify no retry, relaxed validation, generic suffix admission or new product guarantee. |
| A6 — absent last-used on a new template described as loss | Corrected the premise. Preserving actual absence loses no observed value and authorizes no synthesis or parent copying. A real interaction that produces no name remains missing evidence for that specific gate. |
| A7/A8 — stage tests or split chat into another ADR | Run evidence in a practical order within the existing cohesive increment. All real-parent/use gates remain required. A separate hint-only ADR or extra implementation/review step adds no distinct decision and is unnecessary. |
| A/B/C performance recommendations | Require before/after p50/p95 for all four host operations with ordinary and dense supported attributes, plus verifier cost. No measurements exist yet; reject unqualified fastest/least-error rankings. Joined bounded proof still needs fresh post-rename OS reads; no cached proof, skipped check or relaxed guarantee is an optimization. |

The [performance procedure](../../runbooks/verify-macos-write-metadata.md#performance-comparison)
separates formerly unsupported refusals from comparable successful-write baselines.
The [subsequent supplied observations](../../runbooks/verify-macos-write-metadata.md#subsequent-supplied-review-observations-2026-11-15)
preserve probe actor/time/scope without changing the earlier receipt. The generic
file-suffix regression addresses a preexisting flaw, not a regression introduced
by the still-unimplemented parent/file split.

A fresh Terra/high focused design review and a separate Sol/high security
design follow-up each report no actionable finding in the refined canonical
contracts, ADR and procedures. They independently checked the acknowledged
source gaps without running product code. Documentation checks cover clean
whitespace, one H1 outside fences, 740 local path/fragment references across
13 changed/new Markdown files, syntax-only parsing of both documented Python
heredocs, and preservation of ADR-0125's original text as an unchanged prefix.
Product/native/tooling/workflow source is unchanged; the preexisting dependency
edits retain their recorded hashes. These are design/documentation checks,
not source or platform acceptance.

This follow-up changes documents only. No product/native code or assets were
changed, and no source build, native probe, product test or performance run is
claimed. Implementation, fresh source reviews/security sittings and current-head
platform/artifact checks remain future gates after maintainer authorization.

### ADR-0127 implementation author verification (2026-11-15)

**Implementation authorized and implemented; independent source review in progress.**
The maintainer's subsequent "devam edelim" authorizes the corrected design's
single implementation increment on `development`. Earlier design-only receipts
retain their actor/time/scope. This increment does not activate ADR-0117/0119.

The native adapter now separates parent evidence from file preservation,
refuses suffixed generic file attributes, preserves the exact supported last-used
name/value, and verifies the published payload/parent before successful return.
Completed UTF-8 payload length is retained independently of source/template size.
Post-rename proof failure remains possible publication with separate cleanup
facts; native crash/recovery controls preserve published targets without rollback.
Home/standalone/plain denial output shares bounded untrusted projection and the
neutral hint. Optional typed explanations use the existing finite producer
backstop before capping and explicitly disclose their diagnostic-output scope.

Author verification on macOS 27.0.1, build 26A434, arm64, Node 22.23.1 and local
APFS passes:

- 18,674 workspace tests (24 declared skips), workspace lint/types and the full
  workspace build. The source tree's existing unrelated Turbo update remains
  outside this increment; its recorded workspace/lock hashes are unchanged.
- All 1,129 acceptance-tool cases, tool types/lint, formatting, test isolation,
  import/dependency fences and emitted bundle closure. Native input LF pins
  include the two new contributor benchmark files. The permanent causal cohort
  is now 481 cases because five plain-printer cases were added; its 71 native
  children, strict inventory checks and deadlines are unchanged.
- The current-target native profile's exact 49 Rust parents and eleven Node
  lifecycle cases. Five declared helper/timing cases remain ignored by that
  ordinary profile; the contributor timing case was separately executed. The
  production binary contains neither test-hook nor proof-timing markers.
- Actual CLI host/registry calls with the reference in-memory journal directly
  under the observed OS-managed MACL project parent: create, overwrite, append
  and exact edit all commit in auto and accept-edits. Auto prompts zero times;
  accept-edits prompts once per operation. Private equality checks establish
  unchanged parent MACL; no value is copied into a child or diagnostic.
- Two operator-reported actual interactions on separate host-created controlled
  files. After VS Code open/close (installed default bundle 1.146.0), names still
  contain provenance only and full host edit succeeds. After TextEdit open/close
  (installed system bundle 1.21), the exact last-used name is observed; full host
  edit commits and a private before/after check confirms byte-identical value.
  This records the observed interval, not an inference about which component
  wrote metadata. Successful controlled fixtures are removed afterward.

The current production native SHA-256 is
`dec1da6da5c676607bd326b4d446ff98756dcace68d9ddb336124f0f2f44a89f`;
its native source binding is
`f3c43fc606605051fb2b7b19b03617a63c28894bbc2879ba3ab0da1259c3c4ce`.
Current-head target/consumer CI remains separate from this local arm64 sitting.

#### Performance investigation and measured limit

The checked-in [contributor procedure](../../runbooks/verify-macos-write-metadata.md#performance-comparison)
owns reproduction. The earlier source was exported from unchanged development
HEAD `fd9f3d86` without switching branches and built with its own locked recipe.
A private comparison bundle explicitly selects that genuine rebuilt earlier
component (`d1a2adfd4908f5c3185e6f56e0d8e872ece27170f783bbd2ba691c15c9a52f87`)
or the current component under the same current host, real auto policy and
reference journal. This substitution is measurement infrastructure, not a
production fallback or an installed-consumer claim.

Two separate counterbalanced old/new runs contain 100 measured attempts plus
10 warmups per implementation in every cell: 3,200 measured operations and
3,520 ordered operation records in total, all successful. No ordered operation
in these two runs exceeds 100 ms. Each pair reverses execution order on alternate
attempts. Native-method and whole-operation timestamps are retained privately;
raw metadata values are excluded. Nearest-rank p50/p95 ranges across the two
runs are in milliseconds:

| Cohort / operation | Earlier p50 / p95 | Corrected p50 / p95 |
|---|---|---|
| Ordinary create | 50.73–52.42 / 53.48–55.53 | 50.81–52.34 / 53.72–55.82 |
| Ordinary overwrite | 45.53–45.57 / 49.47–50.51 | 45.58–45.61 / 47.59–50.45 |
| Ordinary append | 45.27–45.44 / 48.21–48.42 | 45.47–45.54 / 48.43–50.34 |
| Ordinary edit | 44.75–45.75 / 48.54–48.60 | 45.37–46.16 / 47.51–48.57 |
| Dense create | 54.52–55.50 / 57.46–57.50 | 55.85–56.61 / 58.91–60.69 |
| Dense overwrite | 56.53–56.68 / 58.61–60.80 | 58.37–58.66 / 61.47–64.45 |
| Dense append | 55.72–56.26 / 58.65–60.65 | 58.36–58.40 / 61.66–62.44 |
| Dense edit | 55.59–55.69 / 60.69–62.61 | 57.68–57.69 / 60.48–60.57 |

Dense creation uses 64 bounded parent attributes and actual OS-created child
policy; dense existing writes also carry 64 supported file attributes. Reviewed
output is 65,531 bytes, or 65,537 complete bytes for append. Non-create timings
include the real read/evidence promotion. Setup and post-outcome assertions,
provider latency and human response time are excluded.

Separate release-test proof measurements, including inactive test-hook checks
but excluding N-API, report normal new/existing p50 about 0.069/0.048 ms and
dense new/existing p50 about 0.812/1.516 ms (p95 about 0.983/1.608 ms for dense).
These are measurements of the proof method, not exact attribution of all
production latency or AsyncTask queueing.

Earlier fixed-order measurements included p95 samples around 0.5–1.0 seconds
in some corrected dense cells; other fixed-order and instrumented repetitions
were quiet. Those results are retained, not discarded. Their cause was not
established and they did not reproduce in the two matched counterbalanced
runs. The controlled comparison shows a small measurable cost (up to about
2.7 ms p50 and 3.7 ms p95 across matched cells), not a demonstrated persistent
large correction-dependent regression. No fastest-strategy, hard tail-latency
or environmental-cause claim is made. No proof, flush, bound or safety check was
removed to obtain these results.

The first implementation commit, two fresh review rounds, any verified
corrections, and a separate native/privacy security sitting follow this author
checkpoint. Full target-matrix, installed-consumer and current-head PR checks,
maintainer merge review and the guide's release-time public-URL check remain
distinct gates. No merge or publication is claimed.

### ADR-0127 first implementation review corrections (2026-11-15)

The first implementation commit is `4dab2d28`, against base `fd9f3d86`.
Separate read-only source reviews by Sol/high (native behavior and delivery)
and Terra/high (UX, diagnostic trust and privacy) each identified one Medium
acceptance gap. Both were verified against the source:

- The native role predicate and real-parent positive test did not prove all
  required MACL refusals. Five additional native parent cases now cover parent
  addition/removal/change, unreadable length/value and oversized observations,
  source-file and new-template MACL refusal, unchanged/absent targets before
  publication, and possible-publication classification after rename. These
  controlled inspection faults run through the real bounded reader and
  stage/publication paths; they never create, remove or interpret OS consent
  labels. They complement, rather than replace, the actual OS-managed parent
  and user-interaction observations above. All injection machinery is test-only.
- The typed-reason prompt's abbreviated privacy notice was unclear and could
  truncate. Both approval views now explicitly say the reason may appear in
  session and redirected output and is not a private note. Width-aware wrapping
  retains the full notice; the shared review page reserves its actual height.
  Mounted Home/standalone controls at 80×24 and legacy-view controls at 32/80
  columns verify the complete disclosure without weakening consent visibility.

The five targeted MACL cases and focused UI controls pass. The corrected native
profile now declares 54 Rust parent cases, five ignored helper/timing cases and
eleven Node lifecycle cases. This is a new correction population; the earlier
49-parent receipt and measured binary above retain their historical scope.
The corrected source also passes 18,682 workspace tests (24 conditional skips),
workspace lint/types/build, all 1,129 acceptance-tool cases, tool lint/types,
formatting, isolation, seam/dependency fences and emitted CLI closure. The
production addon excludes the inspection fixtures and proof/test markers.
Fresh cumulative source review and a separate security sitting remain required
before this increment's local acceptance.

### ADR-0127 final local source acceptance (2026-11-15)

**Locally accepted on `development`; merge/release acceptance is separate.**
Implementation `4dab2d28` and verified first-review corrections `b7ce337b` form
one cohesive increment against `fd9f3d86`. Fresh Sol/high native/delivery and
Terra/high denial/UX/privacy reviewers each examined that entire cumulative
range and reported zero verified findings. A separate Sol/high security sitting
examined the same final source, surrounding ownership/authority boundaries,
native test isolation, diagnostic confidentiality and contributor containment;
it reported zero unresolved security findings. These were independent static
reviews: none reran the author's tests, benchmarks, editor interactions or CI.

The correction author checks pass: 18,682 workspace tests (24 conditional skips;
CLI 7,950 passes/13 skips), lint/types/build, all 1,129 acceptance-tool cases,
tool lint/types, formatting, test isolation, seam/dependency fences and emitted
CLI closure. The current arm64 native profile passes all 54 exact Rust parents
and eleven Node lifecycle cases, with five declared helper/timing cases ignored
by the ordinary profile. Production-byte inspection excludes the MACL fault
fixtures, proof-timing and test-hook markers. User-owned workspace/lock changes
remain unstaged and unchanged; local execution used installed Turbo 2.11.11.

The corrected native SHA-256 is
`253ff133c2f5bb272905cd5f4636e511dfa81a9bc507c4de20be09d04af898ca`,
source binding
`b8a1bfd29e35262129d76c2942796bcfdaac3ae8663ae05c87bbe4440ed72ca7`.
The earlier actual MACL-parent host operations and reported VS Code/TextEdit
interactions retain their exact recorded build/interval scope above. The new
inspection-fault controls complement those positives without manipulating OS
labels. A current-source benchmark repetition passes all 800 measured writes
plus 80 warmups: ordinary p50 44.7–50.4 ms/p95 48.3–55.3 ms, dense p50
54.6–58.5 ms/p95 58.6–65.8 ms. This repetition is not a paired attribution
experiment; the earlier counterbalanced comparison and unexplained historical
tails remain as reported above.

Current-head eight-target execution, four installed-consumer legs, scanner and
PR checks, maintainer merge review and release-time public-guide delivery still
own their respective acceptance. Local APFS success does not certify every
macOS installation or another platform. File/template MACL, unlisted metadata
and concurrent policy changes remain explicit refusal cases. No merge, npm
publication, in-place fallback or activation of proposed MVP-4 ADRs is claimed.

### ADR-0127 CI and scanner follow-up (2026-11-15)

The first pushed source checkpoint `b60bb1e5` passes all eight native execution
profiles and four installed-consumer legs in PR run
[43703499391](https://github.com/HodeTech/Relavium/actions/runs/43703499391).
Its later controls exposed two declared secrets workloads still expecting 160
chat cases after five denial-printer cases were added. Both declarations and
their independent provenance pins now require 165. All anchors, named witnesses,
native-child counts and deadlines remain unchanged. Focused fixed/mutated/restored
runs for both controls pass their exact populations and expected causal failures.

The scanner produced 15 new records. Each was checked against source:

| Sonar key | Disposition |
|---|---|
| `AaHeugWUGiVmDmX-ym2k` | Accepted remotely with rationale; sequential benchmark parent setup precedes sampling. |
| `AaHeugWUGiVmDmX-ym2m` | Accepted remotely with rationale; remove the same target before the next create sample. |
| `AaHeugWUGiVmDmX-ym2n` | Accepted remotely with rationale; seed bytes before the measured overwrite/append/edit. |
| `AaHeugWUGiVmDmX-ym2p` | Accepted remotely with rationale; current read evidence must precede write dispatch. |
| `AaHeugWUGiVmDmX-ym2q` | Accepted remotely with rationale; await dispatch before timing/verification/next sample. |
| `AaHeugWUGiVmDmX-ym2r` | Accepted remotely with rationale; verify this sample's bytes before resetting its target. |
| `AaHeugWUGiVmDmX-ym2l` | Source action: use fixed `/usr/bin/python3` for the controlled parent attribute fixture. |
| `AaHeugWUGiVmDmX-ym2o` | Source action: same fixed utility path for controlled file attributes. |
| `AaHeugiiGiVmDmX-ym2u` | Source action: explicit locale-independent source-name comparator for fingerprint ordering. |
| `AaHeugiiGiVmDmX-ym2v` | Source action: reuse the named comparator instead of a nested ternary. |
| `AaHeugZGGiVmDmX-ym2s` | Source action: flatten the continuing plain denial/overflow branch. |
| `AaHeugNXGiVmDmX-ym2h` | Source action: flatten the summary's optional denial-reason branch. |
| `AaHeugWRGiVmDmX-ym2i` | Source action: name the append metadata-preservation predicate; keep opaque bytes out of failed assertion output. |
| `AaHeugWRGiVmDmX-ym2j` | Source action: name the edit preservation predicate under the same diagnostic boundary. |
| `AaHeugbRGiVmDmX-ym2t` | Source action: extract the test-only crash-receipt forwarding loop; keep phase barriers, kill/join and recovery assertions unchanged. |

All six Accepted states were read back in the authenticated UI with explanatory
comments and without sharing comments for analyzer training. They are intentional
sequencing, not incorrect detections, so none was mislabeled False Positive.
Nine source actions awaited the fresh scanner read-back recorded below; no quality-profile,
exclusion or severity change is used. The fixed Python helper is contributor-only,
outside measured dispatch, and does not add a product runtime dependency.

The correction passes 18,682 workspace tests/24 conditional skips, workspace
lint/types/build, all 1,129 acceptance-tool cases, tool lint/types, formatting and
CLI closure. The current macOS native profile still passes 54 Rust parents and
eleven Node lifecycle cases with five declared ignored helpers. Test-only helper
extraction leaves the production binary SHA-256 unchanged at
`253ff133c2f5bb272905cd5f4636e511dfa81a9bc507c4de20be09d04af898ca`;
the source binding is now
`94afadd244ee5ca56c6c023f3a34e297dfc713ca377565985b1c65b49c1b6365`.

The first push run's filesystem shard 2 separately failed at
`catalog-directory/fixed`, where `FS_CAUSAL_ANCESTOR_CLIMB tool` received a
`NativeWriteNeedsAttentionError`. Its preceding `cas-nlink` restoration had
passed. The retained receipt does not identify the underlying native cause;
this is not classified as runner flakiness or repaired by weakening a guard.
The focused local catalog control passes fixed/mutated/restored, preserving the
historical failed receipt and its platform limit.

Follow-up source `b1bd59a7` has two fresh clean review rounds: Terra/high examined
the complete CI/scanner delta; a new Sol/high reviewer examined the entire
`fd9f3d86..b1bd59a7` increment. A separate Sol/high security delta sitting is
clean and independently verified that the extracted reader body and control
definitions preserve their former behavior. These were read-only reviews,
without broad test repetitions or independent execution of the author's evidence.
The fixed-helper benchmark also completes all 800 measured operations and 80
warmups successfully with unchanged source/asset bindings. Fresh final-head CI
and maintainer merge remain separate gates.

**Scanner read-back:** the analysis bound to `70b4e4ca` passes Quality Gate,
with zero open findings and zero security hotspots. GitHub check `132787494318`
is successful. All fifteen keys above were individually read back through the
Sonar API: nine are Fixed, six are Accepted; no record is left open. This certifies
that source head and preserves earlier failure evidence. Later documentation
commits still require their own current-head CI checks; no merge is claimed.

## MVP-2 plan — Home-first (2026-11-08)

On 2026-11-08 the maintainer set the CLI's direction (D73): the user types `relavium`, lands in the full-screen
Home and does everything there; subcommands stay for scripts.
[ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) records it. This section is the one home
for MVP-2's scope, slices, decisions and acceptance under that direction.

**Completion receipt — 2026-11-11:** all four approved steps, review corrections
and combined verification are complete and merged to `main` through PR #98;
see the [merge checkpoint](#mvp-2-merge-checkpoint-2026-11-11).
The dated research, preflight and initial verification notes retain their
historical baseline; the acceptance records establish the delivered state.

The plan rests on three pieces of research:

- the [terminal agent CLI UX benchmark](../../analysis/cli-ux-benchmark-2026-11-08.md) of eleven current products;
- a map of what the Home can reach today: 3 of 25 leaf subcommands fully, 8 partly;
- a technical read of every MVP-2 item against the code at `0ef53496`.

The maintainer delegated the non-major decisions on 2026-11-08. Those taken are listed below with their evidence,
and the maintainer ruled the major ones the same day: D75 (the hub milestone runs right after MVP-4) and D76
(2a's tier), with ADR-0114 and ADR-0122 accepted. They are in [current.md](../current.md#wave-gating-decisions).

### What a user gets

1. **A first run that never ends in an error.**
   - With no key, `relavium` opens setup inside the TUI.
   - A provider key found in the environment is offered, not adopted silently.
   - Skipping setup leaves a persistent line on the Home that opens setup again.
   - A locked keychain gets one clear message, not a setup loop.
2. **Keys managed inside the TUI.** `/providers` shows each provider's key status and where the key comes from, and
   connects or replaces a key through a masked field.
3. **Sessions resumed inside the TUI.**
   - The Home's recent sessions can be opened with the keyboard.
   - `/resume` opens a picker for this directory.
   - A resumed session shows its conversation.
   - Leaving prints the way back.
4. **A project set up inside the TUI.** `/init` shows exactly what it will create and creates `.relavium/`.
5. **A readable transcript.** Markdown with tables, word wrap, tabs that keep the layout, and tool rows that show
   failure.
6. **Shell hygiene.** Extra arguments are refused, and `agent run` says when it is waiting for stdin.

### Scope

| Item | In-TUI form | Shell form | Slice |
|---|---|---|---|
| Typed key availability (MVP-A27) | One-time guidance when the keychain is unavailable | Same | 2b |
| Standard env-var keys (MVP-A6) | Ask-once card; source shown in `/providers` and `/doctor` | Used directly | 2b |
| Native prompt host (MVP-A28) | Select, confirm, text and masked fields | — | 2b |
| First-run setup (MVP-A5) | Setup on the prompt host, inside the Home | Interactive `relavium chat` with no key runs the same setup before the chat mounts | 2b |
| `/providers` keys slice (MVP-A26) | `/providers`, found in the palette by "connect", "login" or "key" | `provider` unchanged | 2b |
| Keyless nudge (#51, row 16b) | A row on the Home; Enter opens setup | — | 2b |
| Project init (MVP-A18) | `/init` with a confirm card | `relavium init` | 2b |
| Resume repaint (deferred `chat-resume` entry) | The resumed chat shows its conversation | `chat resume <id>` too | 2c |
| Session picker and continue (MVP-A25) | `/resume` | `chat resume` without an id shows the same picker before the chat mounts; `chat --continue` | 2c |
| Actionable Continue rows (MVP-A24) | Down, Enter on a recent session | — | 2c |
| Way back on exit (MVP-A30) | — | One resume line on exit | 2c |
| Markdown rendering (2.6.E, [ADR-0114](../../decisions/0114-in-house-markdown-rendering-for-the-chat-transcript.md)) | Transcript | — | 2a |
| Full-screen word wrap (#61) | Transcript | — | 2a |
| Tab expansion (#65, row 15a) | Transcript | — | 2a |
| Failure mark (MVP-A8, the mark only) | Tool rows | — | 2a |
| Excess positional arguments refused (row 10b) | — | Every non-variadic command | 2a |
| `agent run` stdin hint (#24, row 17a) | — | One stderr line on a TTY | 2a |
| Discoverability and remedies (MVP-A29) | Palette entries; messages name in-TUI actions | Unchanged | each slice |

### Slices and order

- **2a — A readable transcript.** The order is #65, then #61, then MVP-A8, then markdown, plus row 10b, #24 and
  the copy toast (decision 13).
  - #65 and #61 come first because ADR-0114's layout reuses their tab rule and word wrap.
  - ADR-0114 was accepted on 2026-11-08, so markdown can start once #65 and #61 have landed.
  - **Tier (D76, ruled by the maintainer 2026-11-08):** D64's milestone review, plus a scoped security sitting on
    the markdown parser's bounds, link display and sanitize order. The parser handles untrusted model text on every
    frame.
- **2b — First run in the Home.** The order is MVP-A27, MVP-A28, setup moved onto MVP-A28, MVP-A6, MVP-A26, #51,
  MVP-A5, then MVP-A18 with the project-folder fix (decision 9).
  - MVP-A6 comes after the prompt host, so no state on `development` ever adopts a standard variable silently.
  - **Tier:** D64's security tier (keys and secrets, filesystem writes), with one key-custody sitting covering
    both.
- **2c — Sessions in the Home.** The order is the transcript projection and repaint, MVP-A25, MVP-A24, then MVP-A30.
  - **Tier:** D64's security tier (the resume path).

2a has no dependency on 2b or 2c and goes first. 2b precedes 2c because a first run comes before a resume in the
user's journey.

### Decisions taken (2026-11-08)

1. **Every MVP-2 item gets an in-TUI form, re-hosting the same core** ([ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md)).
   One-shot scripting commands (`agent run`) keep a shell-only fix.
2. **Credentials.**
   - **Order.** The resolution order stays as ruled: keychain, then `RELAVIUM_<PROVIDER>_API_KEY`, then the
     standard variable.
   - **Names.** Only the four names in MVP-A6 are read. `GOOGLE_API_KEY` is not read, because it commonly holds
     non-Gemini Google keys.
   - **Custom endpoints.** A standard variable is never applied to a provider configured with a custom
     `base_url`. Otherwise an ambient key could be sent to an arbitrary gateway.
   - **The TUI asks once** before using a standard variable. "The TUI" means the Home and an interactive chat
     session.
     - **The card.** It reads, for example: "Found ANTHROPIC_API_KEY in your environment. Use it for Anthropic?",
       with the choices use it, enter a different key, or not now.
     - **Where the rule is enforced.** In the key resolver, not only at the card. The TUI's resolver returns no key
       for a provider whose standard variable has not been allowed; MVP-A27 reports that provider as "found in the
       environment, not yet allowed". Every egress inside the TUI shares that resolver: chat, the `/models`
       refresh and `/doctor --deep`.
     - **The answer.** It is a global-only preference per provider, written through ADR-0063's config-write
       contract. It is never read from project or workspace configuration, so a cloned repository cannot grant
       it. It stores the variable's name, never its value. Extending ADR-0112's operator-owned onboarding state
       this way gets a dated note on ADR-0112 in slice 2b.
     - **Rationale.** Explicit source disclosure and consent prevent an ambient
       environment key from silently changing the interactive user's billing account.
   - **Subcommands use a standard variable directly.** That covers `run`, `agent run`, `models refresh`,
     `provider test`, and plain and `--json` chat: these are the scripting surface. `RELAVIUM_*` variables keep
     their direct use everywhere.
   - **Source shown.** `/providers` and `/doctor` show each key's source by name, never its value.
3. **Setup lives inside the TUI.**
   - The first-run wizard's flow logic stays as it is. It moves from clack-before-mount onto the native prompt host
     (MVP-A28).
   - That gives one look, works in the inline renderer, and lets `/providers` and the keyless row re-enter it.
   - The alternative, running clack under a suspended screen, was rejected. It is unproven on Windows, and the
     screen flips away and back.
4. **Key management in MVP-2 is a slice of `/providers`:** status, source, connect and replace. Removing and
   testing keys, custom providers and MCP stay in MVP-9; until then, `/doctor --deep` inside a chat tests keys.
   - **Name.** The command is `/providers`, and the slash set stays alias-free (ADR-0056).
   - **Discovery.** Its palette description names connecting, logging in and API keys. The palette filter already
     matches descriptions, so a user typing "connect", "login" or "key" finds it.
5. **Session scope.**
   - **Scope.** The picker shows sessions whose working directory is this directory. One key widens to every directory. Typing filters titles.
   - **Rows** show the title and age, plus the directory when widened.
   - **`--continue`** resumes this directory's latest session. With none, it says so and exits 2.
   - **Non-TTY.** `chat resume` without an id still exits 2.
   - **Other directories.** Resuming another directory's session from inside the Home is not in MVP-2, because
     the Home's filesystem authority is anchored at launch. Applies to the picker and to the Home's Continue rows
     (MVP-A24), which list recent sessions from every directory.
     - Such a row shows its directory. On Enter, it shows how to open the session there.
     - `relavium chat resume` without an id is different: its picker runs before the standalone host mounts, and
       that host re-derives the session's own workspace authority, as `chat resume <id>` does today. Every
       directory's sessions can therefore be resumed from the shell.
     - In-Home re-anchoring is a recorded follow-up.
6. **Repaint.**
   - **Both renderers repaint.** The inline renderer gets a first-mount restore, because its `<Static>` cannot take
     the seed the full-screen renderer uses.
   - **What is shown:**
     - user prompts in their displayed form, where an attachment appears as its marker and never as the attached
       content;
     - assistant answers;
     - saved-context dividers following the [approved restore-display contract](../../reference/cli/chat-session.md#proposed-restored-transcript-display--mvp-2)
       (2026-11-09 qualification): archive, summary and later-trim regions are
       distinguished, and memory policy determines the next request. A trim may
       preserve an earlier summary; no blanket "earlier turns are unseen" claim.
   - **What is not shown:**
     - restored turns carry no per-turn usage line, because none is stored;
     - tool rows are not repainted in MVP-2; existing content-free structure is
       already stored. MVP-3 owns richer tool-row presentation.
   - **Bounds.** A resume restores at most the last 500 entries into the full-screen renderer and at most the last
     200 into the inline renderer.
     - The first restored line counts the entries left out. They stay in `history.db`, and the model's context
       follows the existing restore rules, so nothing is lost.
     - Paging older entries in on scroll is a follow-up.
     - **Qualified 2026-11-09:** the caps bound only the initial restored prefix,
       including notices/dividers/placeholders. New live entries append under
       existing behavior; caches track retained view entries. No permanent live
       store ceiling or archive byte bound is claimed.
   - **Shared rules, distinct projections (corrected 2026-11-09).** Archive
     display ignores the drop boundary, while model restore honors it and omits
     empty assistant terminal text. Both reuse shared turn rules and compatible
     legacy context. Verify their defined identity/order relationship before
     UI capping and request folding, then independently verify display substitution
     and the authored memory projection. No raw equality between the capped
     archive display and model context is required. Exact tests and dividers live
     in [chat-session.md](../../reference/cli/chat-session.md#proposed-restored-transcript-display--mvp-2).
7. **Actionable rows (MVP-A24).**
   - Down at an empty Home prompt focuses the recent sessions, Enter resumes, and Esc returns. The footer shows the
     key.
   - It is keyboard-first: mouse capture stays off on the landing, as [home.md](../../reference/cli/home.md) records.
   - Only session rows are actionable in MVP-2. The rows carry the session's working directory, so a row from
     another directory follows decision 5.
   - **Small terminals.** MVP-2's provisional Home budget keeps the prompt, the
     keyless row (#51) and the focused row visible at 80×24: management lists trim
     and scroll first, and long diagnostics page without source loss. The
     [Home reference](../../reference/cli/home.md#minimum-terminal-size) owns the
     delivered behavior. MVP-3 retains the wider strip/browser geometry work.
8. **The way back (MVP-A30).** On exit after a session with at least one turn, one line names both ways back: run
   `relavium` and use `/resume`, or `relavium chat resume <id>`.
9. **Project init.**
   - **One core.** `/init` and `relavium init` share one core. It creates `.relavium/workflows/` and
     `.relavium/agents/` in the working directory.
   - **No files.** It writes no config file, because an empty `project.toml` has no effect.
   - **Safety.** It never overwrites, refuses a symlinked `.relavium`, and reports "already initialised" when the
     folder exists (exit 0).
   - **Confirm card.** In the TUI a card lists exactly what will be created before anything is written. The shell
     command is explicit, so it prints what it created.
   - **Nested projects.** Inside an existing project, `init` names that project's folder instead of nesting
     another.
   - **Pre-existing defect fixed here.** The upward search for a project's `.relavium/` reaches the global
     `~/.relavium` from any directory under the home folder that has no project folder of its own. It was
     verified on 2026-11-08 against `findProjectConfigDir`. The effects:
     - `/export`, `create` and `import` write workflows into the global folder;
     - `relavium list` shows them from every such directory;
     - a `workspace.toml` or `project.toml` there would load as project config everywhere.

     **The fix: the global configuration folder is never a project folder.**
     - The upward search stops before it.
     - The fallback that names `<cwd>/.relavium` does not apply when the working directory is the home folder
       itself. That fallback is used by `resolveProjectConfigDir` and the chat's `/export`.
     - At the home folder, `init`, `create`, `import` and `/export` refuse with a remedy: run them in a project
       directory.
     - Workflows and agents already authored into `~/.relavium/workflows/` or `agents/` are left in place and are
       no longer discovered from projects. `relavium list` and `/doctor` name the folder and say how to move its
       files into a project with `relavium import`, while it holds any. The product has no users yet (D72's
       reasoning), so no migration is built.

     Recorded in [deferred-tasks.md](../deferred-tasks.md).
   - **Not in MVP-2.** Writing an `AGENTS.md`, which most products' `/init` does with the model, belongs to MVP-5's
     project instructions (MVP-A16), which can extend `/init`. No unsolicited "initialise this project?" prompt:
     Relavium users often chat in directories that are not projects.
10. **Tool rows.** A success shows `✓` and a failure `✗`, by glyph as well as colour. The `agent:tool_result` event
    already carries `success`; the view ignores it today. An interrupted state needs persisted tool rows (MVP-3).
11. **Markdown** follows [ADR-0114](../../decisions/0114-in-house-markdown-rendering-for-the-chat-transcript.md)
    as revised on 2026-11-08. Tables render as a grid when they fit, and a streaming table is held back until it
    ends.
12. **Shell hygiene.**
    - **Excess arguments.** Every non-variadic command refuses extra positional arguments, and Commander's message
      names counts, not values. A mistyped subcommand keeps its error and never opens the Home.
    - **`agent run`.** With a TTY on stdin it writes one stderr line: "reading the prompt from stdin — finish with
      Ctrl-D (Ctrl-Z, Enter on Windows); for an interactive session run `relavium`".
13. **The copy toast tells the truth** ([ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md)
    §8). Copying goes to the clipboard over OSC 52, which a terminal can drop without telling anyone. Today's
    `✓ Copied` toast therefore claims more than Relavium knows.
    - In 2a the toast wording says the copy was sent to the terminal's clipboard, not that it arrived.
    - A local write failure is reported as a failure.
    - Using a platform clipboard tool first, which can confirm the write, is a follow-up.
14. **Where the new commands live.**
    - `/resume`, `/providers` and `/init` are Home-tree commands: they run in the Home and in a chat started from
      it.
    - The standalone `relavium chat` host does not list them. The registry gains a surface value that tells the
      in-Home chat from the standalone host. The research flagged this two-host risk: building every overlay twice
      is the cost the Home-first direction avoids.
    - The two shell entries that need these screens run the shared components before the standalone host mounts:
      setup for a keyless `relavium chat`, and the picker for `chat resume` without an id.
    - Whether the standalone host should become an entry into the Home tree is ADR-0122 §5's open consolidation.
      MVP-2 records the measured cost of keeping it: three commands missing from its palette.

### Contract changes in MVP-2

[ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) §2 keeps every invocation a subcommand
accepts today byte-identical on its machine surface (`--json` and plain stdout, non-TTY behaviour, exit codes). MVP-2
changes the following, each under [ADR-0110](../../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md)'s
compatibility rules. "TTY" means an interactive terminal on both stdin and stdout, without `--json` and outside CI:
the same gate that opens the Home.

| Change | Today | TTY | Non-TTY or CI | `--json` | Basis |
|---|---|---|---|---|---|
| `chat resume` without an id | Exit 2, missing argument | Shows the session picker, then resumes the chosen session as `chat resume <id>` does, with its exit codes | Unchanged: exit 2 | Unchanged: exit 2 | ADR-0122 §5 |
| `chat --continue` (new flag) | Unknown option, exit 2 | Resumes this directory's latest session | Same as `chat resume <id>` with the resolved id; exit 2 when none exists | Same as `chat resume <id> --json`; exit 2 when none exists | Additive |
| `relavium chat` with no usable key | Exit 2 with the MVP-A4 remedy | Runs setup before the chat mounts, then the chat; cancelling setup exits 2 with the same remedy | Unchanged | Unchanged | MVP-A5 |
| Extra positional arguments on a non-variadic command | Silently ignored, except `run` and `media prune-temporaries` | Exit 2 invocation error naming counts, not values | Same | Same | ADR-0110, "invalid grammar refuses" (row 10b, D65). **The one deliberate break for invocations accepted today** |
| `agent run` with a TTY on stdin | Waits silently | One stderr hint line, kept under `--quiet` (the Step 17 ruling) | No change: stdin is piped | Stdout unchanged; the hint is stderr | #24 |
| `relavium init` | "Not available yet" | Creates `.relavium/` and prints what it created; refuses at the home folder | Same | Its result shape is defined in commands.md with the code | MVP-A18 |
| `create`, `import`, `/export` with no project folder | Write into the global `~/.relavium/` when run under the home folder | Write into `<cwd>/.relavium/`; refuse at the home folder itself | Same | Same | Decision 9 (a defect fix) |
| The way back on exit | Nothing | One line after an interactive session ends | Never printed | Never printed | MVP-A30 |
| Remedies shown inside the TUI | Name subcommands | Name in-TUI actions | Unchanged | Unchanged | ADR-0122 §6 |

### Acceptance

**Every slice:**

- [ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) §7: inline parity, colour off, 80×24,
  the overlay keys (Ctrl-C and Esc close and never confirm), the sanitize floor, bounded work, and secret safety
  for any screen that takes a secret. The full ADR-0115 keymap is MVP-4's, and MVP-2 does not depend on it.
- `pnpm run ci` and `pnpm coverage:enforced` green.
- The canonical docs updated in the same slice: [commands.md](../../reference/cli/commands.md),
  [home.md](../../reference/cli/home.md), [chat-session.md](../../reference/cli/chat-session.md),
  [config-spec.md](../../reference/contracts/config-spec.md), and a new `docs/reference/cli/markdown-rendering.md`
  for 2a.
- **Pinned test files.** Before adding a test to any file, run `grep -rln <file> tools/`. A `tools/` control that
  pins a file's test count or a witness title breaks CI when the file changes.
  - Pinned today, among others: `commands/chat.test.ts`, both `run.test.ts` files, `dispatch.test.ts`,
    `specs-forwarding.test.ts`, `fs-invocation.test.ts`, `chat-export.test.ts`, `create.test.ts`, `import.test.ts`,
    `gate.test.ts`, `format.test.ts` (by witness title) and `sanitize.test.ts`.
  - New tests go in new files. Implementing `init` replaces the three `init`-stub tests in `apps/cli/src/run.test.ts`
    one for one, keeping its count.
- Plain, `--json` and non-TTY output stay byte-identical for every invocation accepted today, except the
  [contract changes](#contract-changes-in-mvp-2) listed above, each tested in all three modes. The packaged chat
  smoke and the Windows headless smoke drive these paths.

**2a:**

- Every construct in ADR-0114's subset is tested, including adversarial and pathological input.
- Parsing stays linear.
- The one-row invariant holds with tabs, wide characters and tables.
- The cold-wrap performance guard still passes.
- A failed tool call shows `✗` in both renderers.
- The copy toast never claims a copy arrived.

**2b:**

- A key typed into the masked field never reaches React state, input history, the transcript, the hatches or any
  error text.
- A locked keychain never loops setup.
- A standard variable is never sent to a custom `base_url`.
- A standard variable the TUI has not been allowed to use reaches no egress inside the TUI: chat, the `/models`
  refresh and `/doctor --deep`.
- The ask-once answer survives a restart, stores no value, and is ignored in project and workspace configuration.
- `init` refuses a symlinked folder and never overwrites.
- The global folder is never treated as a project folder, including when the working directory is the home
  folder.

**2c:**

- The repaint shows no attachment content.
- The archive/retained projections satisfy the approved
  [structural identity and empty-terminal relationship](../../reference/cli/chat-session.md#proposed-restored-transcript-display--mvp-2),
  with safe display substitution and separately tested memory-policy requests.
  The earlier raw-equality acceptance wording is superseded by this 2026-11-09 correction.
- A Continue row from another directory never resumes inside the Home.
- At 80×24 the focused row and the keyless row stay on screen.
- A 5,000-turn session resumes with at most 500 restored entries (full-screen) and 200 (inline), and the
  left-out count is right.
- The cold-wrap performance guard covers a 500-entry restore.
- The picker pages instead of loading every session.
- The picker's scope and widening work.
- A picker that cannot read `history.db` shows the error and stays usable.

### Not in MVP-2 (recorded)

- **Resuming another directory's session inside the Home.** It needs in-Home re-anchoring.
- **Running a workflow, answering a gate, and reading status or logs inside the Home.** These belong to the hub
  milestone and its run-hosting ADR ([ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) §10).
- **Transcript search, and reprinting the transcript to the normal screen on exit.** Candidates under ADR-0122 §8.
- **The rest of `/providers`:** removing and testing keys, custom providers, and `/mcp`. These stay in MVP-9.
- **Picker extras:** preview, rename and delete.
- **Writing an `AGENTS.md` from `/init`.** This is MVP-A16.
- **Consolidating the standalone `relavium chat` host into the Home tree** ([ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) §5).
- **An "interrupted" tool-row state.** This is MVP-3.

### MVP-2 preflight and execution proposal — 2026-11-09

**Accepted execution plan — maintainer approval 2026-11-09.** This
preflight follows the maintainer's 2026-11-09 request to review existing documents,
settle decisions upfront, and implement on `development` through committed steps
with two fresh independent review rounds each. It refines the 2026-11-08 plan;
the maintainer authorized correcting supplied review findings, accepting the
corrected documents and continuing implementation. No product implementation or
milestone acceptance follows from design approval alone.

#### Document review and required actions

Three independent reviewers read ADRs 0001–0122 across their assigned numerical
ranges, the repository guide, relevant standards and the MVP-2 contracts. The
contract and UX reviewers also read the full Home/chat/config/accessibility
references and the benchmark; the security reviewer read the full security
standard. Code checks covered persistence, restore, rendering, setup, provider
resolution, config writing, project discovery and verification harnesses.

| Verified issue | Accepted resolution before implementation |
|---|---|
| The markdown ADR promises newline-stable parsing while tables need header lookahead and block-end conversion | Dated qualification in [ADR-0114](../../decisions/0114-in-house-markdown-rendering-for-the-chat-transcript.md); the new [markdown reference](../../reference/cli/markdown-rendering.md) defines the exact subset, fixed limits, geometry and incremental-work evidence |
| Stored user text contains expanded `@`/`!` context; the original compact view is not recorded | [ADR-0123](../../decisions/0123-restored-transcripts-use-host-recorded-display-text.md), display-only metadata in the [DB contract](../../reference/shared-core/database-schema.md#proposed-user-display-storage--mvp-2), and its [session relationship](../../reference/contracts/agent-session-spec.md#proposed-user-display-text--mvp-2) |
| The display/model string-equality test conflicts with hidden attachments, legacy prefixes and memory selection | Compare selected structural identities/order against real reconstruction, then test the separate safe display mapping; never claim display text equals model input |
| A later trim can retain an earlier compact summary | Policy-aware saved-context dividers distinguish summarized history, subsequently trimmed history and retained text; no blanket claim that all earlier text is unseen |
| The restore cap is described both as an initial limit and a permanent store ceiling | Bound only the initial restored prefix, including notices; select whole exchanges. New live entries append, full-screen reseat carries the current view, inline reseat does not reprint it, and clear starts empty |
| The plan says MVP-3 will store tool rows although content-free structure already persists | MVP-2 omits restored tool rows; MVP-3 owns richer/interrupted tool-row presentation. The durable content-free interruption marker is MVP-3c under ADR-0119 (Accepted 2026-11-16) |
| New consent writes depend on shared-writer protections still assigned to paused row 16a | Pull only final-symlink refusal, safe typed recovery, existing-file comment-loss disclosure and truthful onboarding outcomes into step 2; row 16a's other obligations remain with their owner |
| Consent cancellation/write failure and old-binary recovery need exact semantics | Accepted, unimplemented [config contract](../../reference/contracts/config-spec.md#proposed-standard-environment-key-consent--mvp-2) and dated ADR-0063/0112 refinements, including pre-publication failure versus published-but-unconfirmed directory sync |
| The compaction overview repeats superseded triggers/fallbacks; the security skill claims an OS subprocess jail | Correct the existing chat reference and security skill to their accepted canonical contracts; no runtime policy change |
| The roadmap still lists MVP-1's repaired behavior as broken | Correct current status and qualify the historical Proposed-ADR list |

The supplied document reviews were independently checked against the implementation
before acceptance. Archive display uses all completed turns without the drop boundary;
model reconstruction still honors compact/trim boundaries and omits empty assistant
terminal text. Both contracts now state their selection relationship explicitly.
Markdown precedence distinguishes literal Setext pairs, rules and pipe tables and
specifies container indentation. The config contract distinguishes pre-rename failure
from published writes with unconfirmed directory sync, and separates the closed
operator-state writers from the three model-preference setters. Neighboring key-source
references qualify the accepted, unimplemented step-2 extension; ADR-0119 remains
Proposed with forward-compatible atomic display metadata requirements.

Two suggested mechanical corrections were rejected after verification: GitHub heading
anchors retain doubled hyphens around the removed em dash, and ADR-0112's authored
date differs legitimately from its later acceptance date. Approval marks the design
Accepted; it does not label unimplemented runtime behavior shipped.

The approved legacy display choice is explicit: an older
user row without recorded compact display becomes a neutral placeholder, including
an ordinary prompt without attachments. Assistant answers remain visible. Explain
once that original user text stays stored and may enter model context. No pattern
match, nonce or guessed frame parser establishes missing historical provenance;
there is no backfill. New user prompts restore their exact recorded display form.

#### Approved decisions and scope qualifications

- ADR-0123 and the linked metadata contract are accepted. Canonical
  `SessionMessage`, model restore, export and the LLM seam stay unchanged. A new
  nullable migration and bounded DB metadata read are needed; this is a public
  shared-metadata/DB API change, covered by this approval.
- The ADR-0114 clarification and markdown reference are accepted, including
  table/nesting bounds and literal fallbacks. The accepted in-house/no-dependency
  direction, source hatches and color-off source rendering remain.
- The ADR-0112/config refinement is accepted: only affirmative named-source consent
  persists after atomic publication; defer/cancel before publication grants nothing,
  and pre-publication failure requires a second explicit choice before ephemeral
  use. Directory-sync failure after rename is published with a truthful qualified
  durability notice, not an unsaved grant. The necessary row-16a writer floor moves
  into 2b before any new preference is written; unrelated HTTP activation stays
  with its recorded milestone.
- `chat --continue` rejects `--agent` and combinations with `resume`, `list` or
  `export` before history/key/provider/MCP work. Resume retains its saved bound
  agent; the new flag never silently overrides it. An omitted-id picker cancel
  exits 0 without starting a host; an empty picker offers cancel, with no automatic
  new session. Explicit resume IDs keep their current behavior.
- The initial restore budgets are entry-count limits, not a total archive byte
  bound or a permanent live-store ceiling. No silent truncation of a large
  restored message or live conversation is added. Measure representative and
  large-message workloads, and resolve a demonstrated unacceptable result before
  accepting the affected step rather than claiming performance from entry count.
- New Home-tree commands show disabled reasons when they cannot run, argument
  hints where needed, nearest-match typo guidance without auto-execution, and
  remedies suitable for the actual host. Standalone chat keeps its recorded
  three-command exclusion and names reachable alternatives.

These qualifications introduce no new runtime dependency or provider call.
The full ADR-0115 interrupt map remains MVP-4; Esc/Ctrl-C cancellation for the new
screens already binds under ADR-0122. The existing scope exclusions above remain,
including in-Home cross-directory re-anchoring and MVP-9's broader provider work.
Missing legacy display provenance is an explicitly disclosed historical limit,
not unfinished reconstruction work.

#### Implementation steps

**Revised and approved — 2026-11-09.** After the maintainer asked to reconsider review
and execution cost, the eleven implementation checklist items are consolidated
into **four steps**. The earlier list separated internal prerequisites into
review checkpoints even where they share one user journey, code path and
acceptance evidence. The four steps below replace that execution breakdown;
scope, accepted contracts, dependency order and security obligations are unchanged.

Each row delivers a complete behavior that can be exercised end to end. Internal
implementation order is a checklist, not another commit/review/acceptance loop.
Package-scope commits can still separate changes where appropriate; independent
reviews cover the entire step, including all its internal commits, once its
complete implementation is ready. Canonical contracts land with their behavior.

| Step | Slice | Complete deliverable | Internal implementation order | Required evidence beyond ordinary gates |
|---|---|---|---|---|
| 1 | 2a | Readable chat and truthful CLI feedback | Tab expansion and word wrap → tool failure glyphs/copy feedback → pure markdown parser/layout → streaming/render integration and source hatches; excess-argument refusal and the `agent run` stdin hint join this slice | Every markdown construct/fallback and exact/+1 limit; linear incremental-work evidence before live tailing; Unicode/tab/selection and one-row invariants including prefix exhaustion at widths 1/2; rich assistant cold-wrap; both renderers/color modes/80×24; local clipboard failure versus sent OSC52; grammar diagnostics without reflected values; machine snapshots; scoped parser security sitting; cumulative 2a acceptance |
| 2 | 2b, credentials | First run and provider keys managed inside the Home | Typed key availability and shared writer floor → native select/confirm/text/masked prompt host → rehosted setup → standard-env consent → `/providers`, persistent keyless row and keyless `chat` setup | Typed usable/missing/unavailable/pending/ineligible observations without per-frame key probes; symlink/dangling-link preservation before read/chmod; atomic publication with qualified crash durability, separately fault-injected file/directory sync and truthful failure/ephemeral outcomes; secret-free UI state/history/hatches/errors; bounded paste/input and cancellation/cleanup; actual resolver egress tests for chat/refresh/deep doctor; custom-endpoint and cross-layer refusals; restart/revocation behavior; palette discovery; separate credential/config security sitting |
| 3 | 2b, projects | Safe project initialization and discovery | Shared `init` core → `/init` confirmation and shell result → global-versus-project discovery fix across all consumers → existing-global-artifact remedies | All authoring/discovery consumers, home-folder refusal, no overwrite, symlink refusal, nested projects and existing global artifacts; shell/JSON contracts; inline/full-screen/color-off confirmation/cancel; separate filesystem security sitting and cumulative 2b acceptance, including interaction with step 2's config/setup paths |
| 4 | 2c | Find and resume a session with its safe visible history | Shared display metadata and additive migration → safe projection/repaint → indexed paged picker and `/resume`/omitted-id/`--continue` → actionable Continue rows/landing geometry → exit resume line | Metadata boundary/upgrade tests and every submit path; legacy placeholders, empty finals/prefixes, compact→trim and memory policies; unchanged model/export bytes and disclosure activation; 5,000-turn archive, restore budgets and rich cold-wrap; indexed SQL-side scope/filter/cursor tests; empty/error/retry and stale-result handling; shell grammar; original-workspace authority and no cross-directory Home resume; focused/keyless/prompt visibility at 80×24 in both renderers/color modes; separate resume security sitting and complete MVP-2 acceptance |

Step 1 combines the former items 1–4; step 2 combines 5–7; step 3 is the former
item 8; step 4 combines 9–11. No deliverable is dropped or moved past MVP-2.
Geometry/parser/draw and metadata/projection/picker are reviewed together, so
their integration is not repeatedly rediscovered in separate rounds.

Keep project initialization separate from credential setup: it changes project
discovery and authoring destinations across commands, has its own filesystem
failure cases, and can be validated without the setup UI. Combining them would
make the largest step cover two distinct behaviors and security scopes. Conversely,
separating a parser from its renderer or a session picker from safe resume would
add review overhead before the intended behavior can be exercised completely.

The baseline is therefore **eight independent review rounds instead of twenty-two**,
plus the required separate security sittings and any clean re-review D64 requires
after substantive fixes. This reduces repeated setup and context loading; it is
not a prediction that total implementation time or tokens falls by the same ratio.
Additional steps require a demonstrated independent risk/dependency or a review
scope that cannot be covered reliably; file count or an internal helper alone is
not a reason to split. Record the concrete reason before adding a checkpoint.

Core execution stays platform-pure. Only existing shared history selection is
reused; display metadata and picker/storage additions belong to shared validation,
DB and CLI, with no new model/runtime branch in the engine. Inspect exact export
surfaces before touching public APIs; the approval covers the narrowly described
metadata, paging and CLI additions, not unrelated API changes.

#### Commit, review and acceptance loop

For each of the four steps (not each internal checklist item or commit):

1. Implement and self-review against `/implement-task`; add meaningful regression
   and journey tests. Check `tools/` pinning before touching an existing suite;
   prefer new test files. Replace the three `init` stubs one for one as already
   required. Update canonical docs with that step.
2. Use targeted checks while implementing internal items. Before the implementation
   commit and step acceptance, run `pnpm ci:workspaces`, build/format, isolation,
   coverage and the applicable smoke/causal checks. Preserve the skill's
   lint/typecheck/test/build obligations; a failing applicable gate is not waived
   by review. Run the complete CI family on the final combined MVP-2 revision
   before merge, using the repository's declared shards for the large filesystem
   and secrets cohorts. Required remote CI remains mandatory. Commit the green
   implementation on `development` with truthful Codex trailers.
3. Run a fresh independent comprehensive round over that committed step and its
   affected existing paths: correctness/contracts, UX/accessibility/performance,
   and security/lifecycle where relevant. Validate every finding before fixing;
   commit fixes with appropriate regression evidence.
4. Run a second round with new reviewer agents over the entire cumulative step,
   including the fixes. Validate, fix, test and commit any confirmed findings.
   The second round is independent of the first, not its authors rechecking only
   their own comments.
5. Apply D64 as well as this two-round minimum. Security-tier steps need a new
   complete cumulative round with no blocker/high/medium after the last fixes,
   plus the separate applicable security sitting. If round 2 needs substantive
   fixes, obtain the necessary new clean round; do not mark an unreviewed fix
   accepted. Resolve in-scope lows rather than creating avoidable deferrals.
6. Record reviewed revisions, verified findings/resolutions, checks and remaining
   gates concisely in this register; detailed timestamped records stay local in
   `docs/reviews/`. Proceed to the next step automatically. Push the combined
   `development` revision for the final PR and observe all required CI; do not
   restart unrelated long native matrices for each intermediate review fix.

#### Step 1 acceptance (2026-11-10)

The readable-chat step is accepted on `development` at `b636be5f`. Round 12's
fresh independent parser and integration reviews and separate D76 security
sitting are clean over the cumulative diff from `6d1e7c40`. At that checkpoint,
steps 2–4 were unimplemented and proceeded in their approved order; this is not whole-MVP-2 or
release acceptance.

| Round | Reviewed revision | Verified corrections / result |
|---|---|---|
| 1 | `d7520833` | `3a86e653` |
| 2 | `3a86e653` | `e5ece476` |
| 3 | `e5ece476` | `5e07e083` |
| 4 | `5e07e083` | `8c88992c` |
| 5 | `8c88992c` | `cf8eb674` |
| 6 | `cf8eb674` | `0436af99` |
| 7 | `0436af99` | `7c7d27c2` |
| 8 | `7c7d27c2` | `9d255667` |
| 9 | `9d255667` | `f287fc43` |
| 10 | `f287fc43` | `b6f1aad7` |
| 11 | `b6f1aad7` | `b636be5f` |
| 12 | `b636be5f` | Clean cumulative reviews and separate security sitting |

The verified corrections cover physical/container ownership and literal
fallbacks; exact opaque targets; Unicode/tab geometry and invalid-width
acknowledgement; clipboard lifecycle; and indexed CPU/retention bounds. Detailed
timestamped evidence remains local in `docs/reviews/`. Round 12 independently
passed 88 parser tests and 15,000 mixed-block comparisons; 237 integration tests,
40 native startup-width cases and long-source/geometry/sanitizer probes; and
546 security tests plus hostile-control and resource probes. Finite measurements
establish neither an all-input proof nor a universal heap ceiling.

Exact-source gates pass: workspace lint/typecheck/tests (CLI 416 files, 6,852
passing and 11 existing skips), 737 Markdown tests, build, format, isolation
(803 files), finite bundle closure and compiled CLI smoke. Earlier failed timing
runs remain recorded: independent helper size/container cases were separated
without removing inputs, assertions or work bounds; each uses the default
five-second deadline. Aggregate scheduling/budget granularity changed, not
production performance. The R10 helper profile attributed most sampled time to
the full-source oracle; this does not turn the failed aggregate run green.

The package coverage floors previously passed and their production sources are
unchanged by this CLI-only step. Final combined coverage, the complete declared
CI families below and required remote checks remain due on the final MVP-2
revision. Native/headless fixtures do not replace the real Windows terminal
acceptance assigned to MVP-10.

#### Step 2 acceptance (2026-11-10)

The credential step is accepted on `development` at `85f0e691`. Round 4's fresh
independent correctness and native UX/lifecycle reviews and separate
credential/config security sitting are clean over the cumulative diff from
`5861f805`. Project initialization and safe history/resume remain steps 3 and 4;
this is not whole-MVP-2 or release acceptance.

| Round | Reviewed revision | Verified corrections / result |
|---|---|---|
| 1 | `60e6ecfc` | `0b60ee00`: saved-default recovery, fixed operator diagnostics, fresh catalog credential observations, exact visible native admission and Home remedy |
| 2 | `0b60ee00` | `280be241`: preserve model preferences during additional key maintenance, name usable sources, keep rejected-paste recovery visible |
| 3 | `280be241` | `85f0e691`: retain existing interactive keyless-resume recovery and native provider/context-specific action copy |
| 4 | `85f0e691` | Clean cumulative reviews and separate security sitting |

The native host shares one input owner with Home, retains its chat subtree and
checks the complete current card, raw geometry, actual flush and custody at
admission and again before config rename. Per-lookup credential authority, global
operator state, saved/unconfirmed/explicitly ephemeral outcomes and project
precedence remain distinct. [Home](../../reference/cli/home.md#first-run-onboarding-wizard-25g-s8)
and the [credential-source contract](../../reference/contracts/config-spec.md#proposed-standard-environment-key-consent--mvp-2)
own the behavior; detailed timestamped evidence stays local in `docs/reviews/`.

Round 4 independently passed 112 correctness tests; 194 native tests across 26
files plus four mounted Home recovery controls; and 467 security tests across 40
disjoint files plus 11 offline probes. The native run deliberately filtered two
broad Home suites (123 other cases were not run in that sitting); the author ran
the full workspace separately. Actual-command security probes retain resumed
workspace/MCP consent, refuse keyless sends and compaction without recording a
prompt, permit an explicitly granted source, block again after its removal and
close injected owners once. These finite offline checks do not certify physical
terminal/keychain behavior or real Windows-terminal acceptance.

Self-verification and review failures remain recorded. Fresh credential refusal
again precedes session-history acquisition, preserving the existing causal guard.
Existing Home write assertions await asynchronous settlement before the same
checks. The later-manual-save regression now removes the prior usable source
first; additional-key maintenance has its own unchanged-preference regression.
New native harness preconditions and one test mock's contextual type were fixed
without removing or weakening assertions, deadlines or causal controls. Baseline
in-memory old-module probes fail the new regression cases; no branch or worktree
switch, source restoration or paid provider call was used.

The accepted source passes full workspace lint/typecheck/tests (CLI 436 files,
7,036 passing, 11 existing skips), build, format, isolation, finite bundle closure,
compiled bootstrap/CLI smoke, seam/engine fences and DB sync. Initial enforced
coverage passed 815 files and 17,400 tests, with 22 existing skips and required
package floors. Later corrections changed CLI production sources only; those
required package sources are unchanged. Final combined coverage, complete declared
CI families below and mandatory remote checks remain due on the final MVP-2
revision. Steps 3 and 4 proceed automatically in their approved order.

#### Step 3 acceptance (2026-11-10)

Project initialization and global-state exclusion are accepted on
`development` at `ee49871d`. Three fresh cumulative rounds and a separate
filesystem sitting satisfy the required review gates. The [init contract](../../reference/cli/commands.md#relavium-init)
owns shell results, Home confirmation, existing/nested projects, final-marker
link refusal, partial cleanup and global-artifact remedies. Existing global
files are left in place. Safe display metadata and history/resume remain step 4.

The prepared core writes only the marker, workflows and agents directories.
Home uses the existing native owner with a default-No card and exact visible
admission at each directory publication; both renderers retain their chat view.
Cleanup removes only identified, invocation-created empty directories and reports
uncertainty without removing concurrent contents or replacements. These Node
path/identity checks retain the owner-controlled-ancestor assumption; they do not
claim race-free isolation from a hostile same-user process.

Shared discovery and automatic authoring destinations exclude home/global state
and canonical aliases. Unresolvable global boundaries refuse rather than silently
discarding a project's settings. `create` checks before prompting and again after
its asynchronous wizard. A new regression first demonstrated that a marker
changed to a global alias during that wait could otherwise publish there; the
corrected guard refuses it without a global write. Old-discovery in-memory probes
also fail the new configuration/consumer checks.

The initial workspace run found nine test-premise/metadata failures: old fixtures
used home as their project and registry expectations still advertised an init
stub. Fixtures now separate project and home; all original DB custody, notice-I/O,
native-close and precedence assertions remain. The immutable 24-entry legacy
manifest fixture is unchanged and still compared exactly, with the new init
entry checked separately. Three run-stub tests were replaced one for one; that
pinned suite remains 28 cases and its causal witness names are unchanged. Initial
native harness failures are retained: text-plus-CR was separated into the parser's
submit gesture, and half-column resize checks observe actual pending admission
rather than claiming a complete instruction can be painted there.

The initial implementation passed full workspace lint/typecheck/tests (CLI 440
files, 7,088 passing, 11 existing skips), build, format, isolation, finite bundle
closure, compiled CLI/bootstrap smoke, seam/engine fences, DB sync and tooling
typecheck. Native coverage includes
Home/Home-chat, both renderers and colour modes, No/Esc/Ctrl-C, bracketed paste,
post-flush resize/recovery/cancel and retained inline history. Actual CLI, driver
and config/create/import/export/list/doctor journeys pass offline. This entry
does not replace the required independent reviews or final combined gates.
Required production package sources remain unchanged by this CLI-only step;
final combined coverage remains due under the scheduling rule below.

R1 verified actual catalog-directory/file aliases that could admit global reads
or forced writes, plus missing local `/init` typo guidance. `5d4af759` fixed them.
R2 verified automatic project/workspace config-file aliases, including the
invocation-default reread, and default portable/session export targets that could
write global files. `ee49871d` applies the shared actual-target boundary there,
including default session export from home/global directories. Explicit selected
config, input files and output paths retain their existing contracts. Baseline
module controls fail the new regressions before each fix. Only the earlier safe
export-refusal message expectations changed in two existing tests; their error
codes, test counts and preservation assertions remain.

Fresh R3 reviews at `ee49871d` found no verified findings across the whole step:
correctness/contracts (78 independent tests), native UI/lifecycle/performance
(246 tests), and the separate filesystem security sitting (97 tests plus 12
compiled disposable-home probes). The final source passes workspace
lint/typecheck/tests (CLI 443 files, 7,116 passing, 11 existing skips), build,
format, isolation, seam/engine fences, tooling typecheck, finite bundle closure
and compiled CLI/bootstrap smoke. Whole-MVP-2 gates remain due; step 4 proceeds
with safe display metadata, history projection and session discovery/resume.

#### Step 4 implementation (2026-11-10)

The approved metadata/migration, safe archive projection, shared native picker,
Home `/resume` and Continue navigation, canonical chat shell entries and exit
resume hint were implemented on `development` at `22994112`. This subsection
records the initial author evidence; the final cumulative review and acceptance
follow below. No new design or dependency was introduced beyond ADR-0123 and the
approved four-step plan.

Author verification passes all workspace lint/typecheck/tests (CLI: 451 files,
7,182 passing, 11 existing skips), build/format, isolation and required coverage
(842 files, 17,669 passing, 22 existing skips). After coverage, only CLI UI hints,
their existing native tests and Windows test scheduling/profile changed; measured
package production sources did not. Current UI and full workspace checks pass.
The packaged local CLI passes 177 controls and 10 smoke scenarios; compiled
bootstrap/CLI, media, overflow, budget replay, map controls and 1,031 acceptance-tool
tests pass. No seam, engine-dependency or unsafe-any escape was introduced.

Two misleading UI hints are corrected: empty Home does not advertise Continue,
and rejected search input offers editing rather than an unavailable Enter retry.
A mounted renderer control fails with the old footer substituted in memory;
the corrected view passes the complete renderer matrix; the developer source is unchanged by that control.
The original pinned 449-case/71-child usage cohort and Commander-opacity source
anchor remain intact; new restore cases live in a separate file. Initial failed
runs remain recorded locally rather than being counted as acceptance.

The preceding remote revision exposed Windows timing failures: the 200-pair NTFS
identity diagnostic completed but exceeded its implicit five-second default;
an unchanged retry passed it and instead timed out parallel media publication
and migration setup. The diagnostic now uses the existing 15-second native
profile with all 200 pairs/assertions retained. Windows media runs the same eight
files serially; media case/hook, causal-phase/evidence and job bounds remain unchanged.
The exact workflow invocation is checked by the existing scheduling guard.
Required Windows verification on the final combined revision remains due.

#### Step 4 acceptance (2026-11-10)

The complete session-discovery and safe-restoration step is accepted on
`development` at `cecb6191`. Round 4's fresh complete correctness/contracts and
native/UX reviews and its **separate D64 security sitting** are clean over
`528eae0f..cecb6191`. They cover the entire step and its affected existing callers,
including all preceding corrections, rather than only the last patch.

| Round | Reviewed revision | Verified findings and resolution |
|---|---|---|
| 1 | `22994112` | Four medium findings: truncated Home diagnostics/remedies, hidden Home activation below minimum geometry, standalone post-await credential admission, and unsafe saved-ID recovery commands. Fixed in `60bfadbb`. |
| 2 | `60bfadbb` | Two medium findings: picker typing lost under native output backpressure and a Home post-build credential admission gap. Fixed in `14399d21`. |
| 3 | `14399d21` | Two distinct medium findings: pasted drafts retained Continue focus and were lost on Enter; local restoration cancellation failed to stop new MCP/key admissions. Native/security cancellation reports describe the same finding. Fixed in `cecb6191`. |
| 4 | `cecb6191` | Complete cumulative correctness, native/UX and separate security reviews: no actionable blocker, high, medium or low finding. |

The corrections preserve exact current-card acknowledgement for picker selection,
paging and scope changes while a previously visible editor retains filter input
during result repaint. Home restoration cancels only its pending replacement
owner, passes the supported MCP connect signal, retains actual work/cleanup and
keeps the old Home/chat. Only that owner's stopped identity is benign; an
independent infrastructure failure retains exit `9`. Typed and pasted edits both
leave Continue focus before submission. No in-scope finding is deferred.

The reviewed source passes full workspace lint/typecheck/tests (CLI: 457 files,
7,232 passing, 11 existing skips), build/format and isolation (848 collected
files). Permanent native backpressure, draft and cancellation tests include
landing/retained-chat, before/during-connect, post-build and independent-fault
controls. In-memory prior-source controls reproduce the repaired failures while
leaving the checkout unchanged. The final correctness reviewer independently
passed 452 scoped tests; the separate security reviewer passed 385 with zero
skips. Review totals overlap and are not added together.

A current-source representative layout probe at 80 columns wrapped 500 fresh
rich entries in 69–97 ms across five samples, and a 120 KB individual answer in
70 ms across 1,540 rows without source loss. These local, warmed-process/fresh-entry
measurements are exploratory functional evidence, not a cross-platform latency
or memory guarantee. The required cold-wrap/native guards remain CI gates.

All **four approved MVP-2 implementation steps and their independent review
loops are complete**. Required combined CI, coverage, the full declared causal
families and platform jobs gate the checkpoint PR, which records their final
source-bound results for the maintainer. This acceptance does not merge the PR,
publish npm, close the wider Phase 2.6 workstreams, or change the approved MVP-3…10
scope and release guard.

**Final CI verification — 2026-11-10.** At `9bbf42e1`, the push coverage
run passed all 848 files (17,718 tests and 23 existing Linux skips), while the
same-tree PR run exceeded the default five-second allowance in three markdown
test cases. A selective retry then exposed four markdown case timeouts in the
ordinary workspace run; two included the same grouped/scale workloads. Both PR
Node-22 compatibility attempts exhausted their 25-minute whole-job allowance.
These incomplete/failed runs are not checkpoint acceptance.

Independent focused measurements found no production defect: the 400-line
paragraph experiment passed its exact structural bounds, and all relevant
raw-marker/EOF cohorts passed under coverage. The verification correction
separates independent raw-marker size/prior, omitted-prefix and EOF chunk
variants into individual cases, preserving every input and assertion execution.
The inseparable 400-draw experiment retains all draws and operation limits with
an explicit 15-second test allowance; its 100/200-draw cases retain the default.
The four native quote tests get a 20-second outer allowance around their existing
15-second child deadline. Their 256 MB process heap cap, 128 MB retained-heap
assertion and causal limits are unchanged. This explicitly qualifies the earlier
unchanged-case scheduling statement for these newly introduced markdown tests;
security/native-media readiness, causal phase/evidence limits, pinned 449/71
inventories and coverage floors remain unchanged. Only the advisory Node-22
whole-job allowance increases to 35 minutes. No production behavior or dependency
changes, and the final checkpoint still requires source-bound CI results.


**Verification scheduling refinement — 2026-11-10.** The step-1 full local CI
invocation passed workspaces, build/format, package/bootstrap/smoke, acceptance
tools, wire and all 23 usage mutation controls. Its 115-control filesystem family
stopped at `media-temp-claim-identity/restored` without a completed report. The
isolated unchanged fixed/removal/restored retry passed all 23/22/23 cases with
source invariance verified; this does not make the interrupted family complete.
The repository's required CI already runs filesystem and secrets as two shards
with unchanged phase/case/evidence bounds and 60/75-minute job allowances.
Use scoped checks during the steps and complete those full declared families on
the final combined revision. No required merge gate, test inventory, deadline or
review round is removed; retain the incomplete-run record and do not call the
single interrupted `pnpm run ci` invocation green.

Use current available Sol/Terra models with high effort for parser, security,
storage and lifecycle review; Luna may cover a narrower low-complexity UX/docs
pass. Use no Astra unless the maintainer later explicitly requests it. Each round
uses fresh agents; no implementation author reviews its own work as independent.

Every new screen is checked in inline/full-screen, color on/off and 80×24, with
paste, Esc/Ctrl-C, resize, cancellation and recoverable failures. Package/Windows
headless smokes establish machine-contract compatibility only. Mounted Ink and
native-input tests establish the exercised interactive paths; a real Windows
terminal remains MVP-10's separately recorded acceptance check, never inferred
from headless success. Do not make paid provider calls or claim live validation
from offline fixtures.

The new markdown reference, accessibility/copy wording, command/Home/chat/config
references, metadata/DB contracts and their indexes are updated in their owning
steps. A final consistency pass updates current status, the phase acceptance and
deferred-task closures without prematurely claiming unrelated MVPs complete.
Then prepare the `development`→`main` PR for the maintainer's detailed review;
merge and publication are not part of this implementation instruction.

#### PR #98 supplied-review follow-up (2026-11-11)

The maintainer supplied two reports. The corrected report binds the actual PR to
`c04e6c13..3cae8c09` (250 files, +36,126/−1,045); the older 520-file report used a
stale local base. Its findings were still checked against the actual code and
accepted contracts. The following dispositions refer to those report-local IDs,
not to a new risk-acceptance decision. No new ADR, runtime dependency or seam
change is needed for these corrections.

| Supplied finding | Verified result and action |
|---|---|
| Corrected report 1 and 3: destination mismatch / missing standalone origin | Fixed. Both native hosts obtain safe destination copy from the same private endpoint snapshot as the actual adapter. A second-process SQLite registry edit cannot change the card independently of its request. Real Home and standalone tests exercise validation with a recording transport and verify a fresh resolver adopts the new endpoint. Invalid stored endpoints retain their refusing adapter and fixed safe copy. |
| Corrected report 2: quadratic email autolink rejection | Fixed with a single-pass predicate preserving the supported grammar. Differential and cold/split-live tests cover acceptance equivalence. Native cold wrapping and live final-`>` append regressions use 200,000 dots, a 256 MiB heap cap and a ten-second child deadline; the prior predicate times out on both paths. No provider or actual network request is used. |
| H1: conservative-commitment durability | Fixed the narrower verified latch inconsistency. Failed writes now set the existing sticky durability latch and retain the original rejection. A real governor/store/host regression proves later cached-key command dispatch refuses even after store recovery. The report's provider-budget-bypass claim was not established: the existing governor barrier and host accounting-failure latch already refuse later provider egress. |
| H2, M1: close at an exhausted cleanup deadline | No defect established. The promise acknowledges actual cleanup; the registry separately bounds its wait and reports unacknowledged owners. Calling `complete()` on deadline would falsely certify cleanup. |
| H3, M10: autolink control bytes / metadata | No reachable sanitizer bypass established. Actual cold/live display boundaries sanitize before parsing, and link metadata is not a navigation, fetch or OSC-8 sink. The accepted parser precondition remains in force. |
| H4, M9: oversized table/source retention | No defect established. Full-table literal fallback and source hatches require retaining the complete source; stream state resets at its existing ownership boundaries. Breaking early or dropping stabilized source would change that contract. |
| M2: effect-turn reservation | No unsafe dispatch or identity reuse established. Typed transactional reservation refusals happen before dispatch; successful keys are durable before issue. Applying the transcript/cost latch indiscriminately would turn typed refusals into a new sticky-failure policy. |
| M3: explicit export destination | Explicit `--out` is selected-file authority under the existing export contract. Automatic project targets keep their own boundary checks. No new project jail is introduced. |
| M4, M5: remembered consent / exported config primitive | Remembered global consent is accepted user authority, not an untrusted project grant. The atomic writer has typed production callers and a fault-test seam; no plaintext-key write or bypass was found. |
| M6: custom-adapter fetch injection | ADR-0065 assigns DNS-pinned transport to the host. The CLI always supplies its validated transport; no CLI SSRF bypass was established. Requiring a different package factory contract is not justified by this finding. |
| M7, M8: table padding / exhausted row width | Existing grid-width invariants and boundary tests contradict a negative-padding reproduction. Narrow positive geometry preserves source; true zero geometry already suspends interaction. Clamps or empty rows would hide an invariant failure or lose text. |
| L1–L4: zero geometry, picker cancellation, unresolved boundary, endpoint classification | Zero remains zero so hidden approvals cannot be enabled by an 80-column fallback. Picker active/generation guards discard cancelled reads. Unresolved boundaries intentionally fail closed. Host-based wire classification is the accepted factory policy, including normalization; displayed recipient origins now retain actual ports. |
| L5: own-export read | Existing link, descriptor identity and stat-size gates were already present. A narrower growth-after-`fstat` resource gap was reproduced and fixed: the admitted descriptor reader stops at the existing byte ceiling plus one sentinel. A real appended-file regression preserves the grown candidate and selects a new export name. |
| L6–L9: grapheme clipping, heading indices, position radix, astral words | No defect reproduced. Clipping finds the boundary across concatenated spans; headings consistently use UTF-16 offsets for ASCII markers; the radix pruning boundary is an exact power of two; the existing two-unit word window captures the preceding astral point. Per-span segmentation would break cross-style clusters. |
| L10–L12: ADR implementation wording | Existing dated implementation receipts already qualify historical proposal wording; the Markdown reference remains the canonical complete subset contract. No duplicate ADR amendment is necessary. |
| O1–O3: performance evidence and CI | Native resource regressions supplement structural-work assertions; timings alone do not prove linearity. Against the actual base, only the advisory Node-floor job allowance changed from 25 to 35 minutes. Coverage/secrets allowances and required Windows/dependent map controls predate this PR. Causal bounds, inventories and coverage floors remain intact. |

The original Sonar analysis at `3cae8c09` really failed reliability (C rather than
A): its three open BUG issues are two split synchronous/async promise-handler
warnings and a one-iteration loop. Targeted probes found no corresponding
behavioral failure. Small clarity refactors express awaited failure handling and
the single conditional directly, preserving same-dispatch owner admission, actual
work joins and safe failure copy. Permanent lifecycle tests additionally observe
unexpected presentation errors through the existing Home fatal path. No Sonar
suppression or external issue-status change was made; only a new analysis can
establish the corrected remote gate result.

**Initial follow-up state.** Post-correction cumulative reviews, a separate
security sitting and final combined verification were pending when this follow-up
opened. Earlier step acceptance did not accept the new corrections. The final
correction-review acceptance below supersedes this initial review status;
source-bound combined checks still gate the checkpoint's readiness.

**Cumulative correction round 1 — 2026-11-11.** Fresh native/storage/contracts
and renderer reviews account for all 258 changed paths in `c04e6c13..71aaca04`;
a separate D64 sitting finds no additional actionable security issue. The native
pass finds five stale reference descriptions (Home actions, `/resume`, operator
writer status and two CLI-index summaries), corrected in their canonical homes.
The renderer pass establishes a medium live-rendering defect: expiring a literal
bracket label at LF exposes its inner markers to enclosing delimiter queries.
Independent reduction confirms text/style/newline loss and incorrect tab geometry;
canonical source and finalization stay intact.

The correction retains multiline opaque label ownership. Expanded regressions
also isolate a preexisting query-liveness defect when a provisional thematic break
closes and then reopens a paragraph: cached fixed-scope queries keep an obsolete
end. Growing root flushes now advance that scope through the existing targeted
threshold queue, reactivating only affected owners instead of invalidating the
entire retained prefix. Thirty-three permanent cases cover four bracket forms, six
wrapper markers, split boundaries, clipped semantic suffixes, tab geometry and
two independent destination/reference reopen controls. A bounded view may rewrap
its clipped prefix; the tests compare wide-layout character/style/newline/tab
suffixes rather than asserting an unsupported cold/live row alignment.

A bounded mixed-input author probe then exposed stale inner-autolink decisions
when a literal enclosing group replaces an earlier opaque owner. The reduced
cases establish two further cache-custody faults: replacement notified newly
covered bytes but not existing owner-identity observers, and restoring a body
during gap/fill work could enqueue dirty work after the flush's initial drain.
Queries now subscribe to the actual opaque owner record, with disposal under the
existing observer lifetime; replacements wake those observers. Flush settles its
dirty/gap/fill phases iteratively before projection. This avoids a new global
answer index or retained-prefix scan. Existing nested-target, suspended-owner and
opaque-crossing work/retention bounds remain unchanged. The three additional
permanent cases cover crossing code, a reopened bare group and nested autolinks;
the isolated diagnosis includes a finite-scope interior true-to-false transition.

The bounded mixed-input replay also reduced a preexisting no-progress defect to
five UTF-16 units: an escaped backtick exposed inside an unfinished bracketed link.
The old live run index returns the start for that literal tick, producing a
zero-length item; an isolated `71aaca04` child reproduces nontermination. The live
run helper now consumes at least the current matching character and an adjacent
physical run, retaining growth observation and literal/code parity in constant
time. Two killable native whole/split cases cover multiple run lengths, heap and
unchanged indexed-work limits; both time out before the correction and pass after.
The final bounded 400-sample mixed-input author replay completes with zero
semantic/style/tab mismatches. This is supplementary evidence, not exhaustive
input coverage or an independent acceptance round.

A pre-final, uncommitted candidate's concurrent workspace run has 16 case
timeouts and five Vitest RPC timeouts while the exploratory probe is CPU-bound;
it is not a green gate. On this loaded local host, the replacement workspace
verification keeps every test and case deadline and passes `--maxWorkers=2` to
each Vitest task, with workspace concurrency one. Repository/CI commands and
timeouts remain unchanged. The installed Turbo package has no bundled `docs/`
directory; its version-matched `run --help` confirms argument forwarding. Final
source-bound results still gate acceptance.

Workspace checks and the native package/smoke/tooling gates passed on `71aaca04`.
An earlier map-control invocation correctly refused a concurrent HEAD change and
was rerun successfully on the frozen commit. Its later superseded coverage run
was intentionally stopped after the new renderer defect was verified; that run
is incomplete, not a green coverage receipt. A fresh cumulative round and final
combined source-bound gates remain required after these corrections.

**Cumulative correction round 2 — 2026-11-11.** Fresh native/storage and
renderer/TUI reviewers complete the 261-path cumulative assignment at `168aaef0`
without an actionable finding in those scopes. Their independent runs pass
266 and 169 cases respectively; the renderer also checks 1,928 bounded input
prefixes. These overlapping cohorts are not added to a test total.
The separate D64 sitting passes 384 focused cases and establishes one medium
finding: both accounting writers resolve model-catalog identity outside their
common durability latch. A real `makeCatalogIdResolver` with an injected native
catalog-query failure rejects an actual missing-usage or complete-usage turn,
but a later cached-key command still dispatches in an optional-owner host.
The finding does not establish a later provider-budget bypass or a bypass of
production-owner termination.

Both once-only catalog lookups now run inside the existing durable-write wrapper.
Two permanent actual-turn regressions use real SQLite, the production catalog
resolver, governor, persister and journal; they prove native query failure sets
the original sticky error and blocks subsequent dispatch even after recovery.
Both fail before the correction. The later superseded coverage invocation at
`168aaef0` was intentionally stopped after this verified finding and is incomplete.
No coverage, causal or CI acceptance is inferred from it. The final writer
correction needs fresh independent correctness and security review; unchanged
renderer code retains its source-bound round-2 review evidence.

The writer candidate's two-worker local CLI run completes with three timeout
failures (one existing native crash deadline and two existing Markdown timing
cases), without a semantic assertion failure. The unchanged 200-cycle sibling
passes after the 50/100-cycle timeouts. This run is not accepted as green. Repeat
the entire CLI suite with one file worker, retaining every case and deadline;
the other five workspace suites and their source identities are unchanged.
The complete one-worker CLI repeat passes all 466 files / 7,424 cases, with the
same 11 existing skips; build/format also pass. Together with current workspace
lint/typecheck, isolation and the unchanged five package suites, this completes
the author gate without raising a deadline. Independent writer review and final
combined acceptance are still pending.

##### Final correction review acceptance (2026-11-11)

The corrected source is accepted on `development` at `2e57e10a`. Fresh round-3
correctness review and its separate D64 security sitting are clean for the final
accounting increment and complete affected cumulative accounting/session flows.
SEC-R2-01 is closed for both usage kinds. The previously completed round-2 native
and renderer reviews remain bound to exact unchanged source: all 257 paths outside
the final four-file increment match `168aaef0`, including all 114 renderer paths.
The independently recomputed renderer identity digest is
`a46b2b9ab4be7be853a713b52e0af104c10779af592fc5c3f243eeb3e139f1f4`.
This retains reviewed immutable code rather than claiming a third fresh renderer
audit or treating the round-2 security finding as a clean result.

Round 3 independently passes 199 correctness cases and 277 security cases, plus
nine bounded accounting scenarios and two late-dispatch races. They establish
original-error identity, once-only catalog reads, missing-catalog success,
catalog/UUID/time fault latching, sticky refusal after recovery, refusal after
approval/preparation and discard of a prepared claim. Constructor and event-only
projection reads are distinguished from durable money operations. Review cohorts
overlap and are not added to a test total; the finite evidence is not universal
proof or a real-provider/keychain/terminal certification.

All verified in-scope supplied and subsequent findings are fixed; none is deferred.
No new ADR, dependency, seam, authority grant, deadline increase or floor change
was needed. Canonical references and status summaries are reconciled. Author
verification includes current workspace lint/typecheck, the unchanged five package
suites, the complete one-worker CLI run (466 files / 7,424 passes / 11 existing
skips), build/format and isolation (857 collected files).

This completes correction review, not the combined CI gate. Final enforced
coverage, complete declared wire/usage/filesystem/secrets families, package/smoke
and platform checks bind the checkpoint source; their actual outcomes and run
links belong in [PR #98](https://github.com/HodeTech/Relavium/pull/98). Its draft
state is removed only after those results are verified for maintainer review.
Earlier incomplete/failed runs above remain incomplete/failed. The published CLI,
release guard and wider MVP-3…10 scope retain their existing status.

##### Final CI harness follow-up (2026-11-11)

At `dfcf108b`, local enforced coverage passed all 857 files (17,911 cases,
22 existing Darwin skips), and the complete wire/usage/filesystem/secrets controls
passed with retained source/restoration and runtime evidence. The first final-source
[PR CI](https://github.com/HodeTech/Relavium/actions/runs/43009284696) and
[push CI](https://github.com/HodeTech/Relavium/actions/runs/43009275434) coverage jobs
remain failed: respectively one and seven five-second renderer case overruns, plus
two unhandled Vitest task-update RPC timeouts each. Their outcomes are not replaced
by the local passing run or by successful sibling jobs.

Independent diagnosis reproduced the RPC failure with the installed Vitest 3.2.6
on both Node 22.23.1 and CI's Node 24.22.2: 100 synchronous 650-ms cases all pass
their unchanged five-second budgets, but the 65-second file starves an update reply.
The identical workload with an `afterEach` event-loop yield passes without the RPC
error on both versions. The two long synchronous Markdown suites now yield between
cases. Separately, the anchored-inline fixture measures its invariant Unicode body
once and subtracts independently measured complete units, avoiding a quadratic
reference calculation. All 1,920 former oracle values were checked for equivalence;
every factory operation, assertion, counter bound, size and deadline is retained.

The focused Node-22 run and Node-24 V8 diagnostic each pass the unchanged 256-case
four-file cohort; they are not replacements for full enforced coverage. Other
streaming case overruns are not attributed to the inline oracle or RPC failure
without evidence.

Two fresh independent source reviews accept the test-only correction at
`f73ea504`. Round 1 verifies all 1,920 exact old/new oracle expressions on both
Node versions and all 2,004 unchanged tree entries outside the five-file delta.
Round 2 independently verifies oracle equivalence and passes all 223 cases in
the three affected files. Both reviews confirm unchanged test bodies, workloads,
structural assertions and deadlines, and explicitly retain the unresolved
individual CI overruns as a required verification gate. These overlapping
cohorts are not added to the full-suite test total. All production, tooling,
configuration and security sources retain their accepted identities; this does
not claim a fresh production security sitting. Only this acceptance/status record
changes after the reviewed test commit. Final combined source-bound CI and
maintainer review still gate the checkpoint PR.

#### MVP-2 merge checkpoint (2026-11-11)

**Complete and merged to `main`.** The maintainer merged
[PR #98](https://github.com/HodeTech/Relavium/pull/98) on 2026-11-11 at
`0db4c9408853f8770ea1ceb5c0cf27d515931ec0`. Its Git tree,
`907c5e303b5e5a122a3da43bc4523f3ea1156fd9`, is identical to reviewed and tested
head `81416f0d` and PR merge candidate `5868a8db`. `development` was fast-forwarded
to the merge commit before this documentation close-out, without switching branches.

- [x] [Step 1](#step-1-acceptance-2026-11-10): readable Markdown, wrapping/tabs and truthful CLI feedback.
- [x] [Step 2](#step-2-acceptance-2026-11-10): native provider setup, typed key availability and source consent.
- [x] [Step 3](#step-3-acceptance-2026-11-10): shared Home/shell initialization and global/project separation.
- [x] [Step 4](#step-4-acceptance-2026-11-10): safe visible history, indexed discovery, `/resume`, Continue and exit hints.
- [x] Verified supplied and subsequent findings resolved; required cumulative reviews and separate security sittings complete.
- [x] Test-only fairness/oracle correction accepted after two fresh independent source reviews.
- [x] Final source-bound verification and maintainer review/merge complete.

The final [PR CI](https://github.com/HodeTech/Relavium/actions/runs/43017944352)
and [development push CI](https://github.com/HodeTech/Relavium/actions/runs/43017937579)
each passed all **18 jobs**, including the declared causal families, the Node-22
floor, Windows native checks, all four installed-package consumers, and the main
lint/typecheck/test/build/smoke gate. Each full Linux coverage run passed
**857 files / 17,910 tests / 23 existing skips**, with no RPC errors. Final local
build and enforced coverage passed at `81416f0d` (**17,911 tests / 22 existing
Darwin skips**); SonarCloud's final-head quality gate passed. The merged PR retains
the detailed checks, source identities and earlier failed/incomplete attempts;
this closure does not relabel those attempts as successful.

This checkpoint closes MVP-2's implementation, correction, CI and maintainer gates,
including the MVP-2 splits pulled from paused Wave 3. No verified MVP-2 finding is
deferred. Pending-gate wording in the dated step and correction records above is
historical and is superseded by this checkpoint.

MVP-3 is next under [the existing execution order](../current.md#next-work--the-cli-mvp).
ADRs [0116](../../decisions/0116-the-built-in-chat-agent-can-edit-and-the-starting-mode-is-configurable.md)
and [0120](../../decisions/0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md)
remain Proposed and require acceptance before implementation. Their implementing
increments retain the prescribed security review and D64 acceptance bar.
> **Later update — 2026-11-11:** the maintainer subsequently accepted corrected
> ADR-0116/0120 and their implementation plan; the [MVP-3 record](#mvp-3-plan--editing-search-and-reviewable-effects-2026-11-11)
> owns that acceptance and implementation progress. The Proposed wording above
> preserves this earlier merge-checkpoint state.

Phase 2.6, Phase 2.5.5 and milestone M3.5 remain open. npm
still serves `0.1.1`; the D59 release guard and MVP-10 release gates remain in force.

## Deferred-tasks pulled into this phase

The [deferred-tasks.md](../deferred-tasks.md) triage (2026-07-08) mapped these confirmed-open items into
workstreams — each stays checked off **only** in the PR that lands it:

| Deferred item (deferred-tasks.md) | Lands in |
|---|---|
| Node floor: dev/CI bump + supported-floor decision (EOL Node 20) | 2.6.F |
| CLI render-layer (ink component) test harness | 2.6.F |
| `AgentParseError` invisible on `chat --agent` / `agent run` | 2.6.B |
| MCP `stdio` consent gate ([ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md)) — **closed in 2.6.5 `CR-16`**; the `npx` pinning half stays in [deferred-tasks.md](../deferred-tasks.md) | ~~2.6.B~~ → 2.6.5 |
| Parse-time gate on system-bound fields (trusted `{{ctx}}`) | 2.6.D |
| `@`-glob / directory expansion (ADR-0061) | 2.6.E |
| `chat-resume` opens on an empty viewport (`session_messages` → `TranscriptEntry` projection) | 2.6.G |
| Cross-process gate-resolve TOCTOU (store uniqueness) | 2.6.H |
| Run-resume torn-read wrap · chat-persister turn atomicity | 2.6.H |
| Content-level workflow-identity guard on resume | 2.6.H |
| Run-submission idempotency / double-submit dedup | 2.6.H |
| MCP tool-list cache · network header auth (§6) · mid-call abort | 2.6.I |
| `relavium budget resume` command — implemented and merged in PR #90 | Phase 2.6.5 `W7` (moved from 2.6.K, 2026-09-18) |
| Re-provide `secret`-typed inputs on cross-process resume | 2.6.K |
| Re-arm a still-pending gate's timeout on rehydration | ~~2.6.K~~ → 2.6.5 (closed in 2.6.5 `CR-22`, 2026-08-27) |
| `run:paused` gate-park vs media-park exit distinction | 2.6.K |
| Session budget pause/resume (EA4 ride; 1.V follow-up) | 2.6.K |
| i18n CI key-parity + data/code separation standard | 2.6.L |
| Live `web_search`/`http_request` egress credential resolver | 2.6.M |
| `project`-tier invocation roots/config selectors — complete on main (PR #94) | [Wave 2 Step 2 acceptance](phase-2.5.5-hardening-and-remediation.md#step-2-acceptance--2026-10-12) |
| Exact host-issued scratch floor prerequisite — complete on main (PR #94); production lifecycle remains 2.6.N | [Wave 2 Step 2 acceptance](phase-2.5.5-hardening-and-remediation.md#step-2-acceptance--2026-10-12) / 2.6.N |
| Target-scoped approval cache + structured MCP preview | 2.6.M |
| Approval-consent-line zero-width hardening · shared `[c]` reducer | 2.6.M (with render v2) |

Items evaluated and **kept deferred** (Phase-3/1.AH homes, SDK-blocked, accepted residuals, or
scale-gated) remain in [deferred-tasks.md](../deferred-tasks.md) with their reasons — notably the
`read_media` D12 cluster, retry-from-node, the desktop tool host, and the media/seam 1.AH cluster.

## Review findings folded into this phase (2026-07-19)

A 377-finding multi-agent code review of `HEAD f88b0e8` (373 findings survived two-lens adversarial
verification, against a green toolchain throughout) triaged 27 confirmed findings — 16 work items, one per row
below — into this phase's still-open workstreams, folded directly into the `**Tasks:**`/`**Acceptance:**` text
above. Listed here for traceability; each row's fix is already merged into its workstream's task list, not a
separate backlog.

| Finding(s) | Issue | Lands in |
|---|---|---|
| #2 | `create`/`import`/`export` run parse-only validation while `relavium run` additionally runs the catalog pre-flight (`validateWorkflowWithCatalog`), so an authored file can pass `create` and still be rejected at `run`. | 2.6.A |
| #6 | The in-tree authoring core (`apps/cli/src/authoring/authoring.ts`) that this phase extracts into `packages/authoring` has no direct unit tests for `detectAndParse`/`buildAuthored`/`validateAuthoredWorkflow` — coverage today is incidental, via command-level integration tests only. | 2.6.A |
| #88 | `nodeCatalogIssue` (`packages/core/src/validate-catalog.ts`) only reads a node-level model *override*, never the resolved agent's own `model:`, so the catalog pre-flight is silently dead for the canonical pattern of declaring a model once on the `agents:` block. | 2.6.A |
| #37, G29 | A workflow agent node granted `web_search`, `http_request`, `read_clipboard`, or `notify` is a permanent, silent `tool_unavailable` on `relavium run` — `build-engine.ts` never wires the egress/os host arms for the `workflow-read-write` profile, nothing validates the authored `tools:` grants against that fact before the run starts, and the docs claim these tools are unconditionally available. | 2.6.A |
| #5 | The onboarding/`create` wizard's TTY prompts (`create-prompter.ts`) never `.trim()` typed input, so accidental leading/trailing whitespace silently corrupts an authored value. | 2.6.B |
| #229 | `engine.reconcile()` is tested in `packages/core` but is called from nowhere in `apps/cli` — a killed or crashed run's `runs` row stays `'running'` forever, with no PID/heartbeat mechanism to detect it. | 2.6.G |
| #118, #232 | A failed or cancelled run's persisted `total_cost_microcents` silently undercounts real spend, because `RunFailedEvent`/`RunCancelledEvent` carry no total-cost field of their own and fall back to the last `node:completed` cumulative figure. Found independently by two review rounds. | 2.6.H |
| #114 | `run-history-store.ts`'s `applyDerived` switch over `RunEvent` has no `const exhaustive: never` guard, unlike the identical pattern already added to `engine.ts` — a new `RunEvent` variant could silently fail to update `runs.status`/`total_cost_microcents`. | 2.6.H |
| #277, #282 | `loadRunStateEvents` (bare-invocation Home) and `loadRunEvents` (`relavium logs`/`status`) both do an unguarded `RunEventSchema.parse(JSON.parse(...))` with no try/catch — a single corrupted row anywhere in `history.db` crashes the entire read with a generic internal error. | 2.6.H |
| G12, #273 | `relavium gate list` issues one `loadRunEvents(runId)` query per paused run instead of a single batched query, and `commands/status.ts` independently N+1s the full unbounded token-event firehose per active run instead of the lighter `loadRunStateEvents` API `home-store.ts` already established. | 2.6.H |
| #0 | `decisionFromFlags`/`gateCommand` (`apps/cli/src/gate/decision.ts`) build a `GateDecision` purely from `--approve`/`--reject`/`--input` before the pending gate's `gateType` is even looked up, and `WorkflowEngine#resume` never cross-checks the decision kind against it either — `relavium gate <runId> --input` against an `approval` gate silently writes the wrong decision shape with no error. | 2.6.K |
| #9 | `/doctor`'s `GLYPH` constants render Unicode check/cross marks unconditionally, with no ASCII-degrade path when `NO_COLOR`/non-ANSI output is active. | 2.6.L |
| #73, #261, #262, #263 | Onboarding and the Home chrome hand-roll `toLocaleString('en-US')`/relative-time/pluralization strings (~228 unindirected literals) instead of `Intl.NumberFormat`/`Intl.RelativeTimeFormat`/`Intl.PluralRules`, and `[preferences].language` does not exist in config yet; an open design question on cost-formatting-under-locale needs a recorded decision. | 2.6.L |
| #59, #68, #70, #71, #72 | Five `NO_COLOR`/ASCII-degrade gating gaps in the render layer: `bold` is never gated by the `color` flag at 5 call sites (unlike every other style prop); status/warning glyphs have no ASCII fallback under `NO_COLOR`; an attachment-bar pictographic emoji renders unconditionally; `NO_COLOR=''` (present-but-empty) is treated as absent. | 2.6.L |
| #305 | Historical missing write diff/trace: **closed on development in MVP-3**, 2026-11-12 ([Step 2 acceptance](#mvp-3-step-2-acceptance-2026-11-12)). | 2.6.M |
| G30 | `http_request` is advertised to chat agents (`wireEgressOs=true` for `chat-read-write`), but no config path ever populates `allowedDomains` for chat — every call deterministically fails `domain_not_allowed` before the approval prompt renders. | 2.6.M |

## Milestones

| In-phase | Completed by | Outcome |
|----------|--------------|---------|
| M2.6-1 Foundation | 2.6.F | Node floor decided/shipped; full-screen renderer + TUI harness — the substrate for every arm *([completed 2026-12-24](mvp-10.md#verified-publication))* |
| M2.6-2 Authoring core shared | 2.6.A | `@relavium/authoring` + catalog-aware pre-flight |
| M2.6-3 Conversational authoring | 2.6.B + 2.6.D | "define a workflow…" → valid YAML in the Home; `{{ctx.*}}` lands |
| M2.6-4 The Home-managed CLI | 2.6.G + 2.6.H + 2.6.I + 2.6.J + 2.6.K | Every management task doable from Home; drillable, attributed run history; onboarding v2 |
| M2.6-5 First-class experience | 2.6.C + 2.6.E + 2.6.L + 2.6.M + 2.6.Q | Toolbelt parity + settings/theme/i18n + chat polish + per-model capability matrix (effort/output-limit clamp) & models.dev pricing long-tail closing the cost-cap safety hole and the opaque `error: validation` |
| M2.6-6 Orchestration foundation | 2.6.N | Catalog child-session spawn + standardized I/O + lineage + the artifact-store substrate |
| M2.6-7 Nested execution & generation | 2.6.O + 2.6.P | On-the-fly generation (security-reviewed) + parallel fan-out + the authored `subworkflow` node (schema v1.1) — **phase close** |

> The **F5 cost-cap safety subset** of **2.6.Q** (the data-source-independent budget-governor hardening) is a
> candidate to pull earlier into **M2.6-4** given its severity — a safety control silently off, and it needs
> no models.dev fetch. The full capability-matrix + pricing enrichment stays in M2.6-5.

## Sequencing & parallelization

### Dependency matrix

→ = "must land before"; empty = independent (can start immediately).

| Workstream | Depends on | Blocks |
|------------|-----------|--------|
| **2.6.A** | — | 2.6.B |
| **2.6.B** | 2.6.A, 2.6.D | 2.6.O (generation path) |
| **2.6.C** | — | — (residual, any time) |
| **2.6.D** | — | 2.6.B |
| **2.6.E** | 2.6.F, 2.6.L (theme) | — |
| **2.6.F** | — | 2.6.E, 2.6.G, 2.6.L, 2.6.M (render-v2), 2.6.N (chat UX) |
| **2.6.G** | 2.6.F, 2.6.H, 2.6.K | — |
| **2.6.H** | — | 2.6.G, 2.6.N (lineage), 2.6.P (lineage) |
| **2.6.I** | — | — |
| **2.6.J** | — | — |
| **2.6.K** | — | 2.6.G (shared resume core) |
| **2.6.L** | 2.6.F | 2.6.E (theme integration) |
| **2.6.M** | 2.6.F (render-v2), 2.6.N (invoke_agent wiring) | — |
| **2.6.N** | 2.6.H (lineage), 2.6.F (chat UX) | 2.6.O, 2.6.P, 2.6.M (invoke_agent acceptance) |
| **2.6.O** | 2.6.N (spawn mechanism), 2.6.B (generation) | — (phase close) |
| **2.6.P** | 2.6.N (lineage) | — (phase close) |
| **2.6.Q** | — | — |

2.6.Q (model-catalog enrichment) is **Day-1 independent** — the pure `mergeModelCatalog` and the host
`ModelRefreshService` it extends already exist, and it does **not** need 2.6.F. It **soft-enhances** 2.6.C
(the reseat `/effort` sub-step), 2.6.I (`/providers` per-model annotations), 2.6.L (`/settings` "models in
use"), and 2.6.E's effort UX, but **hard-gates none** of them; the F5 cost-cap safety subset is standalone.

### Critical path

```text
2.6.F ──────────────────────────────→ 2.6.M (render-v2) ──────────────→ phase close
   │                                                                       ↑
   ├─→ 2.6.L → 2.6.E                                                       │
   ├─→ 2.6.G (via H + K)                                                   │
   └─→ 2.6.N (chat UX) ┐                                                   │
                       ├─→ 2.6.N (foundation) ─→ 2.6.O (generation+parallel) ┤
2.6.H (lineage) ───────┘                     └─→ 2.6.P (subworkflow + v1.1) ─┘
2.6.A → 2.6.D → 2.6.B ─────────────────────────→ 2.6.O (generation path) ───┘
```

**2.6.F is the bottleneck** — the full-screen renderer gates 5 workstreams (E, G, L, M render-v2, N chat UX). Ship it first, unblock the rest. The **orchestration spine is now three-stage along a safety gradient**: 2.6.N (foundation — needs only F + H) → 2.6.O (generation + parallel — needs N + B) **and** 2.6.P (`subworkflow` + schema v1.1 — needs N), the two closing the phase (M2.6-7). The **authoring spine** (A → D+B) feeds 2.6.O's generation, and the **data spine** (H → G) runs in parallel with F. **2.6.M (render-v2)** depends only on F (the details view / diff rendering need the viewport, not the browser data); **2.6.M (invoke_agent acceptance)** gates on 2.6.N (catalog invoke_agent), not on O/P.

### Parallelization tracks

Eight independent streams (2.6.Q joins as Day-1 independent — it does not need 2.6.F):

| Track | Workstreams | Starts when | Produces |
|-------|------------|-------------|----------|
| **Substrate** | 2.6.F | Day 1 | Full-screen Home, Node 22 floor, TUI harness |
| **Data** | 2.6.H | Day 1 | Attributed run history, tool traces, gate uniqueness |
| **Authoring core** | 2.6.A | Day 1 | `@relavium/authoring` package |
| **Run-ops** | 2.6.K | Day 1 | Shared resume core, secret re-provide (budget resume moved to 2.6.5 `W7`) |
| **Ctx** | 2.6.D | Day 1 | `{{ctx.*}}` interpolation, `agent run --input` |
| **Toolbelt engine** | 2.6.M (tools only) | Day 1 | `edit_file`, `search_files`, `find_files`, `todo`, `ask_user`, `web_search` |
| **Catalog enrichment** | 2.6.Q | Day 1 | models.dev capability matrix + pricing long-tail; cost-cap safety; effort/`max_tokens` clamp |
| **Management** | 2.6.I, 2.6.J | Any time | Provider/MCP mgmt, onboarding v2 |

Once their deps land:

| Track | Workstream | Starts when | Produces |
|-------|------------|-------------|----------|
| **Authoring** | 2.6.B | A + D landed | Conversational YAML authoring, /create wizard |
| **Browsers** | 2.6.G | F + H + K landed | /workflows, /agents, actionable strip, permissions |
| **Orchestration foundation** | 2.6.N | F + H landed | Catalog child-session spawn, standardized I/O, artifact-store port + central root, lineage, cost roll-up, guardrails |
| **Chat UX** | 2.6.E | F + L landed | Syntax highlighting, rewind/fork, message queue, /copy, cheat sheet |
| **Theme/i18n** | 2.6.L | F landed | Theme system, /settings, n-locale catalog (`en`+`tr` shipped) |
| **M render-v2** | 2.6.M (render half) | F landed | Tool-call details view, diff rendering |

Final integration (last to land — **phase close**):

| Track | Workstream | Depends on | Produces |
|-------|------------|-----------|----------|
| **Generation + parallel** | 2.6.O | N + B landed | Model-generated agents/workflows (**security-reviewed**), parallel fan-out + error policy |
| **Workflow composition** | 2.6.P | N landed | Authored `subworkflow` node, `schema_version` 1.1 (additive), nested-run events |
| **Toolbelt final** | 2.6.M (invoke_agent) | N landed | invoke_agent acceptance |
| **Residual** | 2.6.C | Any time | /cost per-model breakdown |

```mermaid
flowchart LR
    subgraph Day1["Independent (start Day 1)"]
        F["2.6.F<br/>full-screen foundation"]
        H["2.6.H<br/>run-detail data"]
        A["2.6.A<br/>authoring package"]
        K["2.6.K<br/>run-ops resume"]
        D["2.6.D<br/>ctx interpolation"]
        M_t["2.6.M<br/>tools (<i>engine-pure</i>)"]
        I["2.6.I<br/>provider + MCP mgmt"]
        J["2.6.J<br/>onboarding v2"]
        C["2.6.C<br/>reseat transcript-carry + /cost"]
        Q["2.6.Q<br/>catalog enrichment<br/>(capability + pricing)"]
    end

    subgraph AfterF["After 2.6.F (+ deps)"]
        L["2.6.L<br/>settings · theme · i18n"]
        G["2.6.G<br/>browsers"]
        E["2.6.E<br/>chat polish"]
        N["2.6.N<br/>orchestration foundation<br/>(catalog spawn)"]
    end

    subgraph AfterA["After 2.6.A"]
        B["2.6.B<br/>conversational authoring"]
    end

    subgraph Final["Final integration — phase close"]
        O["2.6.O<br/>generation + parallel<br/>(security-reviewed)"]
        P["2.6.P<br/>subworkflow + schema v1.1"]
        M_r["2.6.M<br/>render-v2 + invoke_agent"]
    end

    F --> L
    F --> G
    F --> E
    F --> N
    H --> G
    K --> G
    A --> B
    D --> B
    H --> N
    L --> E
    N --> O
    N --> P
    B --> O
    N --> M_r
    M_t -. part of .-> M_r
```

## Dependencies

- **Phase 2.5** complete — specifically 2.5.A (the wired tool-environment), 2.5.E (per-tool approval /
  modes), 2.5.B/C (the Home + the two-registry command model), and ADR-0063 (config-write) — all met.
- **2.J** (the in-tree authoring core 2.6.A promotes) — landed.
- **2.6.N** (orchestration foundation) needs only **2.6.F** (chat UX) + **2.6.H** (lineage) — catalog-only
  spawn does **not** depend on the authoring package. **2.6.O** (on-the-fly generation) additionally
  requires **2.6.B**'s authoring loop; **2.6.P** (`subworkflow` node) requires **2.6.N**'s lineage
  substrate. So the orchestration spine is F+H → N → {O (with B), P}.
- **2.6.H** (durable run detail) — required by 2.6.N/2.6.P for parent-child lineage in `history.db`.
- The Node supported-floor decision (2.6.F) gates the ink-7 evaluation but **not** the rest of the phase
  (every workstream must land on the current floor if the maintainer defers the bump).

## Exit criteria (go / no-go → Phase 3)

1. `relavium` on a TTY opens the **full-screen Home**; `--json` / CI / non-TTY behavior is byte-identical
   (regression-harness proven); the inline renderer remains available.
2. **The Home manages everything**: providers/keys, models, MCP servers, settings, workflow
   start/monitor/history with node-level drill-down, agent start/resume (a resumed session repaints its transcript, restores its agent/model identity, and continues), gate + budget resolution, and
   authoring — no routine task requires a shell subcommand. (Subcommands and the ADR-0049 machine surface
   are untouched and permanent; whether to de-emphasize interactive duplicates in `--help` is a phase-end
   review decision, never a removal.)
3. A conversational request produces a strict-valid, catalog-validated `.relavium.yaml`
   (pre-flight-proven, security-reviewed); the knowledge pack is derived, not restated; `{{ctx.*}}` lands
   and `agent run --input` is unblocked.
4. The **toolbelt** ships (`edit_file`, `search_files`, `find_files`, todo, `ask_user`, working
   `web_search`, `invoke_agent` wired for chat) — YAML-selectable, mode-gated, rendered with diffs,
   details, and syntax-highlighted code blocks behind a passed security review.
5. Run history is attributed and drillable (list → run → node with the quintet + tool summaries); the
   gate TOCTOU is store-closed; crashed runs reconcile; cross-process live watch works.
6. `/settings`, the theme system (incl. the accessibility pair), and **`en` + `tr`** localization ship with
   CI key-parity.
7. **Orchestration ships across the safety gradient.** 2.6.N implements independent catalog child
   execution with addressed follow-ups, question and approval routing, scoped cancellation, recovery,
   result delivery, lineage and cost roll-up. 2.6.O adds model-generated one-offs and parallel siblings
   under a dedicated generation security review, with bounded private recovery state. 2.6.P adds the
   authored `subworkflow` node under `schema_version: '1.1'` and keeps `1.0` files readable. See the
   [child execution analysis](../../analysis/chat-child-execution-2026-12-04.md) for the N and O cases.
8. The required ADRs are Accepted, and every touched spec's canonical home
   ([commands.md](../../reference/cli/commands.md), [home.md](../../reference/cli/home.md),
   [chat-session.md](../../reference/cli/chat-session.md),
   [built-in-tools.md](../../reference/shared-core/built-in-tools.md),
   [config-spec.md](../../reference/contracts/config-spec.md),
   [database-schema.md](../../reference/shared-core/database-schema.md)) is updated — no docs-debt carried
   out of the phase.

## Required ADRs

> **This table is the canonical tracker for ADR status, owning workstream, and disposition across
> the phase.** Workstream sections reference it rather than restating ADR details.

| # | ADR | Topic | Status | Workstream |
|---|-----|-------|--------|------------|
| 1 | [ADR-0058][] | `@relavium/authoring` + conversational authoring | Accepted | 2.6.A / 2.6.B |
| 2 | [ADR-0059][] | Mid-session model reseat | **Accepted** (shipped 2.5.G) | 2.6.C (residual) |
| 2b | [ADR-0070][] | Durable per-model session cost attribution | **Accepted** | 2.6.C |
| 3 | [ADR-0060][] | Session `{{ctx.*}}` interpolation | Accepted | 2.6.D |
| 4 | [ADR-0067][] | Node supported-floor `>=22` (supersedes ADR-0021) | **Accepted** | 2.6.F |
| 5 | [ADR-0068][] | Full-screen TUI renderer + component test harness | **Accepted** | 2.6.F |
| 5b | [ADR-0069][] | `string-width` for the CLI renderer | **Accepted** | 2.6.F |
| 6 | [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) | Management browsers + run drill-down + durable run detail (amends ADR-0036 additively) | **Accepted** (2026-11-22, by the maintainer, after the review below) | 2.6.G / 2.6.H (MVP-8) |
| 6b | [ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) | A workflow run is hosted inside the Home (the run-hosting ADR of ADR-0122 §10; amends ADR-0115) | **Accepted** (2026-11-22, by the maintainer, after the review below) | 2.6.G / 2.6.K (MVP-8) |
| 7 | *(new)* | MCP management surface + config-write extension (extends ADR-0063) | Drafted when 2.6.I starts | 2.6.I |
| 8 | *(new)* | Onboarding auth paths + Relavium-account forward design (rides ADR-0012–0015) | Drafted when 2.6.J starts | 2.6.J |
| 9 | [ADR-0120](../../decisions/0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md) (part 1) | Toolbelt additions + tool-render/approval-preview contract (extends ADR-0029/ADR-0057); `ask_user` mid-turn pause is a separate later ADR | **Accepted**; MVP-3 slice independently implemented/reviewed on `development`, 2026-11-12 ([checkpoint](#mvp-3-development-implementation-checkpoint-2026-11-12)). Later toolbelt slices retain their milestones. | 2.6.M |
| 9b | [ADR-0116](../../decisions/0116-the-built-in-chat-agent-can-edit-and-the-starting-mode-is-configurable.md) | Built-in chat editing/search grant and configurable starting mode (D62, amends ADR-0057) | **Accepted**; MVP-3 filesystem grant/startup-mode slice independently implemented/reviewed on `development`, 2026-11-12 ([Step 3](#mvp-3-step-3-acceptance-2026-11-12)); command permissions remain MVP-4. | 2.6.M |
| 10 | *(new)* | i18n + theming architecture | Drafted when 2.6.L starts | 2.6.L |
| 11 | *(new)* | Syntax highlighting dependency (`highlight.js` + `cli-highlight` via `ink-syntax-highlight`) + markdown rendering architecture | Drafted when 2.6.E starts *Split 2026-11-04 for the MVP: part 1 is an in-house markdown/code-block renderer with no dependency (MVP-2); the highlighter decision follows the MVP.* **Part 2 decided 2026-11-23: an in-house scanner with no dependency, [ADR-0144](../../decisions/0144-fenced-code-is-highlighted-by-an-in-house-lexical-scanner.md), Accepted.** | 2.6.E |
| 12 | *(new)* | Child-session **foundation** (extends ADR-0024/ADR-0036). Independent catalog starts, standardized I/O, lineage, steering, approval routing, recovery, result delivery, scoped cancellation, host artifact boundaries, cost roll-up and depth/concurrency guardrails. | Drafted when 2.6.N starts | 2.6.N |
| 13 | *(new)* | On-the-fly **generation + parallel orchestration security** (the generation-as-codegen threat model, schema-valid≠safe, tool-grant clamping, the parallel error-policy contract; sits on ADR-0060's taint precedent) — **mandatory security review is the ship-gate** | Drafted when 2.6.O starts | 2.6.O |
| 14 | *(new)* | `subworkflow` node + **`schema_version` 1.1** additive migration (the first versioned-schema bump — additive/opt-in, subworkflow-only not `loop`; the nested-run event namespace; the recorded deferral of dynamic `invoke_workflow`) | Drafted when 2.6.P starts | 2.6.P |
| 15 | [ADR-0071][] | models.dev as the model-metadata source | **Accepted** | 2.6.Q |
| 15b | [ADR-0072][] | Model metadata in the DB behind a generated offline floor | **Accepted** | 2.6.Q |
| 16 | [ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md) | The model request has a labelled context region (user-role carrier, environment block, tail observation, model-bound sanitiser) | Accepted 2026-11-30 | MVP-5 U1 |
| 16b | [ADR-0150](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md) | Prompt caching is a seam hint with measured accounting | Accepted 2026-11-30 | MVP-5 U1 |
| 17 | [ADR-0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md) | Repository instruction files are consented by content and labelled as data (MVP-A16) | Accepted 2026-11-30 | MVP-5 U3 |
| 17b | [ADR-0152](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md) | Skills are a catalog the model and the user can open | Accepted | MVP-5 U5 |
| 17c | [ADR-0153](../../decisions/0153-relavium-keeps-project-and-global-notes.md) | Relavium keeps project and global Notes | Accepted 2026-11-30 | MVP-5 U4 |
| 18 | [ADR-0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) | The policy of asking in `auto`: classes, families and a decision record (amends ADR-0118, 0130, 0137, 0138) | Accepted 2026-11-30 | MVP-5 U2 |
| 18b | [ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) | File changes are snapshotted and can be undone | Accepted 2026-12-01 | MVP-5 U6 |
| 18c | [ADR-0156](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md) | Commands run confined by the operating system where it can (spike-gated) | Accepted for implementation 2026-12-01 | MVP-5 U8 |
| 19 | [ADR-0157](../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md) | Input typed ahead is queued and never answers a card (2.6.E) | Accepted for implementation 2026-12-02 | MVP-5 U7 |
| 20 | [ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) | A second model may approve what `auto` would ask and can never refuse or grant (the reviewer; opt-in) | Accepted 2026-12-03 | MVP-5 U9 |

[ADR-0058]: ../../decisions/0058-relavium-authoring-package-and-conversational-authoring.md
[ADR-0059]: ../../decisions/0059-cli-mid-session-model-reseat.md
[ADR-0060]: ../../decisions/0060-session-ctx-prompt-interpolation.md
[ADR-0067]: ../../decisions/0067-node-supported-floor-22-reaffirm-better-sqlite3.md
[ADR-0068]: ../../decisions/0068-full-screen-tui-renderer-ink7-harness.md
[ADR-0069]: ../../decisions/0069-string-width-for-the-cli-renderer.md
[ADR-0070]: ../../decisions/0070-durable-per-model-session-cost-attribution.md
[ADR-0071]: ../../decisions/0071-models-dev-as-the-model-metadata-source.md
[ADR-0072]: ../../decisions/0072-model-metadata-in-the-db-behind-a-generated-offline-floor.md

> **Deferred:** A future validator-dependency ADR will be needed for `output_schema` deep JSON-Schema
> conformance (currently out of scope for this phase; tracked in
> [deferred-tasks.md](../deferred-tasks.md)).

## Risks & mitigations

| Risk | Mitigation |
|------|------------|
| **Scope breadth** — seventeen workstreams invite drift | Milestone gating (M2.6-1..7); the additive arms (E/L parts, M render-v2, 2.6.Q enrichment) can defer individual items without breaking the spine; the pull-in table keeps deferred-tasks as the single overflow home |
| **Generation-as-codegen** — the model authors and runs agents (2.6.O) | Split out of the safe foundation (2.6.N) with its **own dedicated security review** as a ship-gate; schema-valid ≠ safe (the generated system-prompt is an injection surface); tool grants clamped to the parent's set, never escalated; secrets structurally excluded; sits on ADR-0060's taint precedent |
| Full-screen renderer performance/fragility on ink | The floor bump unlocks ink 7; the component harness carries performance regression thresholds; the inline renderer is retained as a first-class fallback, and non-TTY paths never change |
| Child-session cascade failure — a sub-agent failure kills the parent turn | Child failure surfaces as a structured error in the parent's tool result, never a crash; the parent agent can recover (retry with a different agent, rephrase the task, report to user); the `tool_failed` recovery path (2.5.H) handles the child-error class explicitly |
| Rendering args/diffs leaks sensitive data (reverses a 2.5 posture) | Sanctioned only by the toolbelt-additions ADR + a mandatory security review; every string passes the shared sanitize floor; bounded previews; secrets structurally excluded (keychain-only, never in tool args by construction) |
| Secret re-provide relaxes a fail-closed guarantee | stdin-only discipline, keychain re-resolution preferred, mandatory security review, and the shared resume core keeps one audited path |
| Authoring knowledge drifts from the specs (restate) | Derived from the Zod schemas / reference docs; a no-duplication check is an acceptance gate |
| Authored YAML smuggles secrets | The `parseWorkflow` secret-taint gate + the write-surface security review |
| Browser complexity balloons | Hard cap at the three-level drill-down; keystroke filters, no query DSL; tabs + deep-links instead of six commands; the desktop canvas stays the rich escape hatch |
| i18n churn destabilizes strings | Data ≠ code catalog; CI key-parity + dead-string lint land **with** the first locale, not after |
| Syntax highlighting bundle size (highlight.js is large untrimmed) | Tree-shake to the built-in agent's curated default set; lazy-load the rest on first use; the `ink-syntax-highlight` ADR gates the cost decision. *Closed 2026-11-23: no dependency, so no bundle growth beyond the scanner's own source ([ADR-0144](../../decisions/0144-fenced-code-is-highlighted-by-an-in-house-lexical-scanner.md)).* |
| ADR load stalls the phase | ADRs are drafted per-workstream as Proposed when the workstream starts (the 2.5 pattern), not all up front |
| Competitor-copy erodes Relavium's posture | Patterns are stolen, postures are not: keychain-only secrets, fail-closed approval, YAML-first artifacts, and the ADR-0049 machine contract are non-negotiable filters on every borrowed idea |

Part of [roadmap/](../README.md). Carry-over hardening lives in [../deferred-tasks.md](../deferred-tasks.md).
## Status record moved from current.md — 2026-11-04

> Moved verbatim from `docs/roadmap/current.md` as it stood at `5a328bca` by the
> [PR #96 review correction](phase-2.5.5-hardening-and-remediation.md#moved-by-the-pr-96-review-correction--2026-11-04).
> Only relative links were rewritten for this directory and heading levels lowered by one.

### Not started yet

The rest of **Phase 2.6 — Conversational Authoring and the First-Class CLI**
([phase-2.6-conversational-authoring.md](phase-2.6-conversational-authoring.md), in progress —
**2.6.F is done**,
unblocked by the 2.5 close and **re-scoped 2026-07-08** from maintainer UX findings + a competitor
research pass + the deferred-tasks triage): a full-screen, Home-managed CLI (browsers for
workflows/runs/agents, provider + MCP + settings management, onboarding v2 with the Relavium-account
stub), competitor-breadth tools under the governance floor, settings/theming/`en`+`tr` localization,
the run-ops resume follow-up — plus the original spine: the shared `@relavium/authoring` package and
a chat that **authors** standards-valid `.relavium.yaml`. Then the surfaces and the cloud —
everything after the engine critical path: the desktop app (Phase 3) and the VS Code extension (Phase 4), then **Product Phase 2** — first **managed
inference** ([phase-5-managed-inference.md](phase-5-managed-inference.md), the opt-in
`managed` gateway, engine still local), then the **cloud execution layer and web portal**
([phase-6-cloud-execution-portal.md](phase-6-cloud-execution-portal.md)), the two
decoupled per Option B. See the [phase index](../README.md#phase-index) and the
[milestone spine](../README.md#global-milestone-spine) (M3 onward).

## Chat investigation follow-ups — 2026-11-15

**Maintainer scope direction:** keep scheduled work in its current milestone.
The [context/latency investigation](../../analysis/chat-context-command-and-latency-2026-11-15.md)
provides these implementation inputs without external product comparisons or
advancing MVP-4/5. This register records follow-ups, not implementation acceptance.

| Owner | Notes to use when implementing | Acceptance emphasis |
|---|---|---|
| MVP-4 / MVP-A15 / ADR-0118 | Distinguish executable-plus-argv execution (`shell: false`) from explicit interpreter execution. An installed executable is not a grant; file-tool roots do not isolate a subprocess. Inspect the full admitted command/cwd and settle any shell-interpreter policy in its own approved design. | Controlled command fixtures; Once/Session/Remember and revocation; headless refusal; cancellation/output bounds/producer join. Never imply pipes or redirection work as shell syntax by default. |
| MVP-3b/MVP-3c/MVP-4 / MVP-A10/A12 / ADR-0117/0119 | Keep user denial final and describe recorded outcomes accurately. Failed/aborted turn markers (MVP-3c) are separate from successful-turn historical receipts but render through the same block. | Pre-dispatch refusal is not execution; partial effects and interruption remain truthful; no unsupported success claims or automatic approval. |
| MVP-4 / ADR-0118 / file rename, move, delete | The default agent has no rename/move/delete tool and none is planned; the planned route is an approved `run_command` (`mv`, `rm`); the model already says it cannot rename and offers a copy (observed 2026-11-15). A dedicated typed tool needs its own ADR and security sitting. See the [register entry](../deferred-tasks-parked.md#the-default-chat-agent-cannot-rename-move-copy-or-delete-a-file-found-2026-11-15). | A rename through the approved command path and a refusal when the card is declined; a copy is still never described as a rename. |
| MVP-5 / MVP-A16 | Typed execution-host OS/architecture, project/cwd, actual runner kind, observed shell, IANA timezone, date/offset and current capabilities/mode. Unknown facts stay unknown; remote/container/WSL execution can differ from the client. Do not infer location/language from timezone. | Platform and timezone transitions; no wholesale environment, credentials or unrelated machine inventory in prompts. Host observations and repository instructions retain their separate provenance. *Planned 2026-11-29: MVP-5 unit 1, [plan](mvp-5/unit-1-request-foundation.md).* |
| MVP-5 / prompt caching | Keep stable instructions/tool schemas separate from changing time observations. Measure cache hit/miss and prefix invalidation under equivalent tasks rather than promising a latency reduction from aggregate usage. | Token classes when actually reported; identical correctness/approval behavior; no silent effort/model changes or raw-content diagnostic capture. *Planned 2026-11-29: MVP-5 unit 1, [plan](mvp-5/unit-1-request-foundation.md); [ADR-0150](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md).* |
| CR-70 / v0.2.1 | Full raw tool-content carrying and in-turn overflow continuation retain their existing trigger and schedule. The historical facts in the proposed receipt correction are not a full-content archive. | Future design still resolves bounds/toggle, live handoff, provider signatures/conformance and restart/storage privacy. Do not mark CR-70 complete from receipts. |
| Context correction / ADR-0128 (Accepted 2026-11-15) | Bounded recorded call/outcome notes from existing structural evidence; no raw arguments, paths or results. | See the [canonical projection](../../reference/contracts/agent-session-spec.md#content-free-action-receipts--adr-0128) and the ADR's acceptance set. |
| Performance investigation | Start with controlled offline session/registry measurements; separate request rounds/attempts, first stream frame, first visible text, tool work and persistence using monotonic time. Actual-provider attribution requires an approved observation boundary if a public API changes. | Missing timing/usage is unknown, not zero; overlapping phases are not additive. Optimize only a measured bottleneck, keeping admission, money/durability acknowledgements and native safety proofs. |

The latest source examination found no independently established latency defect
explaining the reported 47.3-second turn. Its footer and persisted usage do not
provide a phase breakdown. The user's explicit `/effort` control remains
available; this investigation changes no default or active choice. Offline
scripted timings cannot establish provider/network latency or answer fidelity.

The documentation-only cleanup also removes external agent product names and
comparison links from tracked research and dependent prose at the maintainer's
request. Technical decisions, dependency/provider provenance, truthful tooling
attribution and version history retain their meaning. No runtime source or
published contract is activated by these notes.

### Context correction design review — first round, 2026-11-15

The first independent Sol/high design review covered `696520a0..1f750eb5`;
a separate Terra/high security design sitting reviewed the same documents and
source boundaries. Confirmed actions: complete the remaining named-product
cleanup; treat restored structure as unverified local claims; map non-built-in
names to a fixed label and keep stored ids out of model notes; bound added input
validation/copying/derivation work; and conservatively classify structural-empty
restored turns as unavailable. The compaction draft now explicitly preserves
whole receipt records before oversized text truncation. Existing raw carrying,
MVP-4/5 scheduling, store format and runtime remain unchanged.

Source-grounding checks passed all 246 existing cases across session, resume,
request projection, compaction reliability and effort admission. These verify
current behavior, not the proposed receipt implementation or hosted latency.
Fresh cumulative design/security checks and maintainer ADR approval remain
required before runtime implementation.

### Context correction design review — cumulative closure, 2026-11-15

A fresh Terra/high cumulative design review and a new separate Sol/high security
design sitting covered `696520a0..e4d158bb`. No technical design finding remained.
The cumulative round found one remaining named-product clipboard comparison;
its parenthetical is removed without changing the follow-up. The separate
security sitting reports no finding at any severity. This is design review,
not runtime implementation acceptance or maintainer ADR approval.

All 1,196 local documentation paths/fragments across the 26 changed files resolve;
changed Markdown has one H1, the two narrowly redacted archive JSON files parse,
and whitespace checks pass. A tracked-tree whole-word scan finds none of the
four named agent products from the context investigation. No runtime source,
dependency, event/store format, effort selection, permissions or publication
policy changed. The existing 246 source-grounding tests remain the scoped test
evidence; full workspace/platform/provider runs were not repeated for docs.

**Gate cleared 2026-11-15:** the maintainer accepted ADR-0128 after the design-review
findings below. Its one cohesive context correction and the implementation reviews
follow. Performance work must start with controlled measurement;
no actual-provider attribution or speedup is claimed. Scheduled MVP-4/MVP-5 and
CR-70 work remains in place.

### Context correction design review — third round and acceptance, 2026-11-15

Three further independent design reviews read the Proposed ADR-0128, its contract
draft and the investigation. Each finding was checked against the code before it
was accepted or declined. Folded: the four durable outcomes (`ok`, `error`,
`denied`, `cancelled`) are now an explicit table with what each does not establish
(`denied` is written today only for a refused `read_media` scope and every other
`tool_denied` ends the turn; `cancelled` has no completed-turn producer); one ordered
retention rule replaces the separate turn/record/byte caps (a 32-turn-block admission
cap would have refused a valid 33-turn resume, the default hard turn cap being 50 with
no upper limit); zero-row restored turns are disclosed by one fixed request notice
instead of a per-turn line; pairing and uniqueness are claimed only over the inspected
rows of one turn and a bad turn degrades to incomplete rather than failing resume; the
ADR-0095 references name §1, §2 and §4; the eviction/prompt-caching interaction, the
failed-turn side-effect gap, the `other_tool` indistinguishability and the new egress
class are recorded as negatives; the reseat disclosure and summarizer prompt are
pinned as landing obligations; the acceptance set now lives only in the ADR. Declined:
an `Untrusted` brand on receipt text, because the receipt grammar carries no free-form
string (classify-and-discard at the reconstruction boundary replaces it). No runtime
source, store format or published contract other than the receipt section changed.

### ADR-0128 implementation checkpoint — 2026-11-15

The one cohesive step is implemented on `development`: the pure receipt projection and retention rule
(`turn-receipts.ts`), live collection from the typed `toolHistory`, resume/reseat derivation from the persisted
structural rows, request projection (turn blocks plus the single notice), summariser input with whole-record
handling, host-supplied admission, the corrected reseat notice and the summariser prompt. `CompletedTurnSpan.receipts`
is required, so a host that forgets it fails to compile rather than claiming a known-empty turn.

Evidence, scoped: the core package passes 5,224 tests, including 61 pure and 14 session-level receipt tests and a
live-versus-restored request parity check across nine turns with eviction; the CLI passes 7,951 (13 skipped, unchanged),
including the real SQLite resume/reseat suites now pinning where receipts sit. A 19-mutation sweep over the
receipt rules killed 18; the survivor (the span restore when the completion sink refuses a compaction after
installation) now has a test and that mutant is killed on re-run. Writing the tests exposed one defect in the first
implementation (the per-operation part budget was spent only after a turn finished), fixed and covered. Measured sizes and costs are in the ADR's implementation note.

Still owed before acceptance: the maintainer's two fresh independent review rounds, a separate security sitting, a
real-provider text-projection conformance sample where a key is available, and the final-head CI. No merge,
publication or paid replay is claimed, and CR-70, MVP-4 and MVP-5 are unchanged.

### MVP-3b — approval card v2, honest modes and refusals that return (2026-11-16)

Recorded on `development` after the maintainer's decisions of 2026-11-16. Source evidence is unit and
component-harness evidence; **no independent review round, no separate security sitting, no real-provider
sample and no full CI run is claimed** (D64: the increment touches the approval path).

| Decision | Result |
|---|---|
| Mode model | Four modes, true names ([ADR-0130](../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md)): `ask` asks (default), `plan` is read-only, `accept-edits` accepts file edits, `auto` unchanged. With no one to answer, governed tools are hidden. |
| Card placement | Docked below the conversation; `[v]` and `/details` remain the only takeover screens ([ADR-0129](../../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md)). |
| Reject / Esc | `[n]`/`[c]` deny and continue (the refusal returns to the model, [ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md)); `Esc`/Ctrl-C stop the turn. |
| Correction budget, range clip, failure footer | [ADR-0131](../../decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md). |
| Sequencing | Ahead of MVP-4, so the command card is built on the new card. |
| ADR-0119 | Requested for this increment but **not built** here: live-only retention would shift the persister's index-to-sequence mapping and break resume parity. Revised after a twelve-finding review and **Accepted 2026-11-16** as its own increment, [MVP-3c](#mvp-3c--the-failed-turn-stays-and-mvp-3d--ask_user-2026-11-16), ahead of MVP-4. |
| Type-ahead queue | Stays in MVP-5. |

Implementation facts a reviewer should check first: the registry keeps a refusal **fatal** after an
effect was admitted and for a saved-result delivery; a revoked starting-`auto` authority stays fatal
(`ToolDeniedByUserError` `fatal`); `accept-edits` still asks for a protected target, a non-edit class
and a saved result; the card's `compact` page skips the `=before N` duplicate of a context line and
its hidden counts come from separate suffix arrays; an ending token prints only where a line's ending
differs (`endingShown`); an end-of-range clip reports `requestedEnd`. Mutation checks were run against
the three layout behaviours (the card hiding the conversation, an ending token on every line, a
four-row body cap) and each broke its test.

Open for the security sitting: that every disclosure the contract requires is either always shown or
shown whenever non-zero; that the omitted-count row and the key rows cannot be the rows the budget
drops; that a wrapped warning cannot push the controls out of the frame; and that `canAsk:false` cannot
be reached with a person present.

### MVP-3c — the failed turn stays, and MVP-3d — `ask_user` (2026-11-16)

Maintainer decisions of 2026-11-16. **MVP-3c is implemented on `development` (2026-11-16); D64 rounds 1–4 and four security sittings are done and their fixes are in; the gates pass on the final source (`56c63ab0`) and the maintainer's acceptance is owed. MVP-3d: [ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md) is Accepted and implemented on `development`, and [ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md) (the question and answer are stored with the session) is implemented with it. ADR-0132's own design/implementation reviews and security sitting are recorded in it. ADR-0133's D64 cumulative round ran on 2026-11-16 (five independent reviewers: core data path, card UI, resume/reseat, test honesty with mutations, documents); its findings are fixed on `development`. ADR-0133's cumulative round, separate security sitting and the full gate have since run (see the ADR-0133 record below); still owed: the final-head platform checks and the maintainer's acceptance. No merge or publication is claimed.**

**MVP-3c — [ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md), Accepted.** A twelve-finding
design review read the Proposed ADR against the code and contracts; each finding was verified and dispositioned in the ADR's
review table. The material changes: the marker is a typed `interruption` row field stored in two `CHECK`-constrained columns
(one migration), **not** a new content part; the turn core carries the settled tool history out of an error path and records an
in-flight call as `cancelled` (ADR-0128's "unknown", its first live producer); the model sees ADR-0128's receipts block plus one
fixed, pinned sentence with no tool names of its own; a turn is retained only when a provider engaged and (the round-3 rule) accepted the request, so the live and restored
hard-cap counts agree; session-ending cancellation, process death and unclassified throws keep today's rollback; ADR-0115 is not
a dependency. Work list: shared schema and `session:turn_completed.interruption`; the migration and store; the turn core's
channel and `cancelled` entry; `AgentSession` retention and spans; request rendering and receipt byte accounting; resume and
the hard-cap count; compaction, trim, `window` and reseat; the persister; the restored transcript; export; the summariser prompt
line; live-versus-restored parity tests; the ten acceptance tests in the ADR; two D64 review rounds and a resume-path security
sitting.

**MVP-3c implementation status (2026-11-16).** Built across shared, db, core and the CLI: the strict `interruption` field and
`session:turn_completed.interruption`; migration `0021` (hand-written, additive); the turn core's settled tool history on a
failed outcome and the `cancelled` entry for an in-flight call; `AgentSession` retention in two sites (the abort branch and
`#settleTurnError`; a session-ending cancel, a crash, an unclassified throw, an observer fault and a no-engagement turn are
rolled back as before); request rendering through `renderTurnBlock`; resume admission (an interruption span is one message);
the summariser input and prompt line; the persister's single interruption row and boundary slot; the restored transcript's fixed
dim row; export skipping an interrupted turn as a workflow step; and the effect-journal disclosure keeping such an effect
`turn_incomplete`. [ADR-0119's implementation note](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md#implementation-note--2026-11-16)
records where building it corrected or refined the ADR.

**D64 round 1 (2026-11-16, `development` at 5f1af19b).** Four read-only reviewers — the engine; persistence, resume and the CLI
surfaces; the honesty of tests and claims; and a separate security sitting (the one opus run) — found **no blocker or high
finding**. Substantive findings, all addressed: a retained turn could omit a call that had already executed when an event sink
threw between dispatch and recording (the call is now recorded first, and a turn whose executed call cannot be recorded is
not retained); `turn_limit` also covers the tool-calls-per-response and media-attachment ceilings (the phrase is now `it reached
a limit on tool use`); a raw throw that raced an Esc was retained as an abort (now only a classified turn error is); the shape
`CHECK` did not require an interruption row to be empty; legacy bare-user context before an interrupted turn dropped out of
export; stale rollback wording remained in four reference docs; two accepted ADR sentences had been rewritten in place instead
of corrected by a dated note; the mutation claim was broader than what had been run; the `481 → 486` usage-coverage pin was
attributed to this increment when the drift predates it (earlier commits changed cohort files; none changed here); and tests were
missing or hollow for several cases (an observer fault with an abort, a non-recoverable tool failure, a real unclassified throw,
`trim`, two consecutive interrupted turns, a reentrant abort, `turn_limit` and restored `cancelled` parity, the hard-cap count,
a real transaction failure on the interruption row, a partial streamed answer, reseat, argument sentinels, the migration's
trigger/root-page preservation and its drift against `ERROR_CODES`). Three reviewers called an "unknown tool history after an
overflow retry" path a medium; the security sitting showed it cannot occur (overflow recovery is only attempted before the first
tool round), so the concept was deleted rather than patched. One finding is an accepted **residual** for the maintainer: an Esc'd
turn's user text is now at rest and resent, and its removal path (`/rewind`) does not exist — recorded in the security-review
sitting and the deferred ledger.

**D64 round 2 (2026-11-16, `development` at d195039d).** Four fresh reviewers — the engine; persistence, resume and the CLI surfaces;
the honesty of tests and claims; and a second separate security sitting (opus) — found **no blocker or high finding**. The engine
review reported one **medium** and the honesty review four; the persistence review and the security sitting found none (two and
four lows; the round-2 sitting rated the refused-turn availability defect low where the engine review rated it medium). Substantive findings, all addressed: a turn the provider refused for its own content with no tool run was
retained, so a message larger than the window would fail every later turn — compaction and trim never fold the latest exchange;
the engine review and the security sitting found it independently, and the first fix rolled such turns back by error code
(superseded by the round-3 rule below); the persister's fail-closed check, the export's legacy-prefix carry, the summariser's truncation path, the event helper's
`stopReason` arms and the orphan-code load path had no test (now bound, each mutation-checked); the abort branch's `instanceof`
is guarded and the live interruption is validated and copied before it reaches the request text; a stored code with no reason now
fails closed on load; the deferred ledger still carried the broad mutation claim and four reference docs plus three status lines
still said "owed" or described the old behaviour; the ADR note had an incorrect cancel/counter sentence; and the residual for an
Esc'd turn's user text now names the `/export` file and the session title. Recorded but **not** changed: a second encoding of a
denial (`failed` with `tool_denied`) still passes the schema and `CHECK` (the engine never emits it); an older binary reading a
newer database forgets the turn without leaking or losing data; migration 0021 was amended before release, so a development
database that ran the earlier draft — including the maintainer's own `history.db`, which the real-provider sample used — keeps the
weaker "no content" `CHECK` (its row loader still refuses text on an interruption row); and the fatal-failure site's uncertainty
mark has no trigger a test can produce (defence in depth). The accepting round — a new complete round with no blocker, high or
medium finding — and a re-run of the gates on the final source are still owed.

**D64 round 3 (2026-11-16, `development` at 2c301678).** Four fresh reviewers again — engine, persistence/resume/CLI, tests and
claims, and a third separate security sitting (opus). The engine and persistence reviews found **no blocker, high or medium**
(three lows each at most: a retention condition written twice, an Esc on an approval card recorded `cancelled` although nothing
ran, a code-less `failed` accepted by the event helper, a migration sentence one column short, an event with no pending user not
latched); a 20,000-set fuzz of the projections and a faithful copy of the persister's staging found no disagreement. The security
sitting found **one medium**: the round-2 rule rolled a no-tool turn back only when its *final error code* was one of three, so
the same defect remained for a refusal reported under another code (a token-per-minute `429`, a timeout) and for an Esc that
arrived before the refusal, and the stuck state survived a resume. The honesty review found **two mediums**: five canonical
reference lines still described the old contract, and a defence the ADR note claimed (live-seam validation and copy) had no test.
All fixed: a turn is now retained only if the provider **accepted the request — returned at least one stream chunk** (an
engine-level fact, not a code list; one predicate serves the abort and error branches), a refusal under any code, an Esc before
the first chunk and an Esc during overflow recovery roll back as before, each bound by a test and mutation-checked; the
overflow retry's content decides for the retried attempt; the event helper requires a code for `failed`; the five reference lines,
ADR-0057's pointer (a dated update) and the remaining status lines are corrected; tests now bind the window slot, the degraded
turn's single notice, the restored unit size and the window notice wording. Recorded and **not** changed: the abort branch's
`instanceof` classification and the live parse have no producible failing input (defence in depth), a stored `content` column on
an interruption row is not covered by the `CHECK` (the loader refuses it), and an Esc at an approval card is recorded `cancelled`
("outcome unknown") although the tool never ran (ADR-0128's vocabulary; deferred). A fourth round, on the final source, follows.

**D64 round 4 (2026-11-16, `development` at 65812b07).** Four fresh reviewers again. The engine and persistence reviews found **no blocker, high or medium** (two lows each: stale "engaged" comments, the media-out path never setting `contentReceived`); a fuzz of 20,000–60,000 row sequences per generator and a 21-row forged-loader probe found no disagreement, and the loader, migration, persister, disclosure and export paths held. The security sitting found **no blocker, high or medium** and two lows: a `context_overflow` that arrives after the first chunk with no tool run shows the message sits at the window edge and would overflow every later turn (now rolled back — a narrow rule, because overflow is a statement about the message's size, not about the model's work), and a refusal the adapter reports as a *stop reason* (a blocked prompt) completes as a normal turn and is kept, as before this increment (a pre-existing behaviour; the contract text now says so). The honesty review found **one medium** — the round-3 "provider accepted" rule had not reached the spec's `abort` row, the SSE schema, `chat-session.md` and three code comments, which still said an Esc after the request was *sent* is kept — fixed with the lows (a mismatched status line, a ledger entry left unnarrowed, a test title, a broken link, tests for a reasoning-first stream, the tool-calls-per-response ceiling, a pre-egress refusal and the overflow-after-content rule). Recorded, not changed: non-streaming media-out turns are never retained (no chunk stream; no tool loop; rollback is the safe default and the spec says so); a lone `stop` chunk counts as content (the provider answered with a terminal; the chain's separate "content committed" notion is stricter). The gates are re-run on the final source after these fixes.
**Mutation evidence, stated precisely.** The author's mutants of the new production logic (retention predicate, reason mapping,
span push, event field, rollback on a refusing sink, resume length check, rebase, abort retention, in-flight outcome, sentence,
calls clause, summariser, reconstruct, export, the uncertainty rule and its two call sites, the recording order, the persister
gate, row type, boundary slot and argument passing, the restored row and its phrase, the content `CHECK`) are all killed by the
tests; one mutant (the observer-fault check in the abort branch) is redundant with the classified-error check and is killed only
when both are removed. This is the mutants the author chose, not an exhaustive sweep.

**Gates run (2026-11-16, `development` at 8541074c, before the round-1 fixes).** `pnpm run ci` ran every step; two stopped locally
and are owned by the four-platform CI legs: `smoke:cli-package` and `check:map-controls` end in `INCOMPLETE` (the local
native-asset inventory is not `release-complete`; `smoke:cli-package` was shown to fail identically at the pre-MVP-3c commit
c7031781). All other steps pass, including `check:wire/usage/fs/secrets-mutations` after the pinned inventories were moved (the
usage-coverage inventory 481 → 486 — its drift predates this increment — and three export controls 25 → 26 for the one added
serializer test) and a shared test-table typing fix found by the gate. The workspace tests under `CI=true GITHUB_ACTIONS=true`
and `coverage:enforced` pass. **The gates are re-run after the round-1 fixes before the round that accepts the increment.**

**Real-provider sample (2026-11-16, before the round-1 fixes, at 5f1af19b).** The built CLI was driven through a pseudo-terminal with the keychain's own keys (deepseek-flash
and claude-haiku-5-5, about $0.001 in total): a request to read six files, Esc after the tool calls, then "which files did you read?".
Both sessions persisted `user → call/result pairs (sizes and outcomes only) → interruption row(aborted)`, and both models answered
from the note, correctly and without inventing a result ("one/six successful read calls are recorded, the files and contents are
unknown, results were discarded"). One more run aborted 78 ms after the send, before any token: the request had been sent, so the turn
was retained with no calls and the model said none were recorded — **a case the round-3 rule now rolls back** (the provider had
returned nothing). Not sampled with a real provider: a classified failure, a denial and
the tool-round limit (covered by the session-level tests).

**Gates run on the final source (2026-11-16, `development` at `56c63ab0`).** Every step of the `pnpm run ci` chain, run one by one, exited
0: test isolation, `ci:workspaces`, `db:sync-check`, tools typecheck and lint, build + `format:check`, the fence, engine-deps and
bundle-closure checks, the five smoke checks (`cli-bootstrap`, `cli`, `media-packaging`, `overflow-capture`, `budget-replay`),
`test:acceptance-tools` and the four mutation controls (wire, usage, fs, secrets); `coverage:enforced` passed. The first
`CI=true GITHUB_ACTIONS=true` workspace-test step reported 0 in one second because turbo replayed 11 cached results (`CI` is not in its cache
key), so it proved nothing; it was **re-run with `--force`** — 12 tasks, none cached, all passed (shared 1,585, core 5,296, db 1,139, CLI 8,021
with 14 skipped, and the other packages). `smoke:cli-package` and `check:map-controls` still end in `INCOMPLETE` locally (the native-asset
inventory; identical at `c7031781`) and are owned by the four-platform CI legs.

Not yet done: the maintainer's acceptance. Round 4's findings were fixed and judged by the author to leave no blocker, high or medium
finding, but **no fifth round was run on those fixes**; whether round 4 plus its fixes satisfies D64's "one new complete round" is the
maintainer's call. (At the time of this paragraph nothing was pushed; the branch is now on `origin/development` as PR #99.) Earlier receipts keep their scoped meaning and are not replaced by this paragraph.

**MVP-3d — `ask_user`.** *(The paragraph below keeps the original brief for the record; where it says keys `1`–`9`, "`Esc` returning a 'declined' result", the native prompt host, a five-minute timeout or "nothing model-initiated exists", [ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md) and its contract are the current design.)* **[ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md) is Accepted (2026-11-16)** after four independent design
reviews (the dispositions are in the ADR), with its tool contract in [built-in-tools.md](../../reference/shared-core/built-in-tools.md#ask-the-user--mvp-3d).
The maintainer ruled the forks: **no timeout** (the earlier design's five minutes is dropped), the **question and answer are not stored** *(reversed the same day: [ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md) stores them in an optional `ask` record on the result row, still with no migration, and later turns and a resumed session see them)*, and **`Esc` stops the turn** (skipping a question has its own key: `s` as ruled, `Ctrl+S` since the first manual test — a bare `s` is the first letter of a person's own answer).
**Implemented (2026-11-16):** `packages/core/src/tools/ask-user.ts` (schema, delegate, per-turn state, fixed texts, answer validation), the tool in `builtins.ts`, `ToolDef.displaySummary` in the registry, `SessionDeps.askUser`, and the export rule; in the CLI the pure card model and layout (`question-card-model.ts`, `question-card.ts`), the store's `requestQuestion`, the ink host mounted in the chat and Home, and `chat/ask-user-port.ts` feeding both advertise gates from one option. What follows is the brief the ADR answers. Decided: its own increment after MVP-3c and ahead of MVP-4 (it had been "after v0.2.1"). It begins with
an ADR, because the Phase 2.6 design (a structured mid-turn question with options and free text, a keyboard-owning overlay, the
engine pausing the turn and returning the answer as the tool result, a configurable five-minute timeout, `tool_unavailable`
without a terminal, `human_gate` for workflows) **omits multiple choice with multi-select**, and the ADR must settle: the
question/answer shape (one to four questions, two to four options each with a description, single or multiple selection, a
free-text "other"); the engine pause and how an interrupted paused turn is recorded (ADR-0119); the host seam and the docked
card (ADR-0129's layout, the native prompt host's select/text primitives, keys `↑/↓`, `1`–`9`, `Space`, `Enter`, `Esc` returning a
"declined" result); bounds and sanitization of model-authored question text (a new terminal sink for untrusted content);
non-interactive behaviour; and that an answer is **never consent** (no `always`, no approval-cache effect). Building blocks that
exist today: the native prompt host (select with hints, text, masked, directory picker — host-initiated only, no multi-select),
the approval store's promise-and-overlay primitive, the engine's per-tool approval pause, and the workflow `human_gate`
(`input` kind). Nothing model-initiated exists.

**ADR-0133 — review and gate record (2026-11-16; gated on `ebe8b361` plus the corrections then committed as `a15c8f8e`).** A cumulative round on the
stored-question source, a separate security sitting (opus, read-only, probes against the built packages) and a focused corrective sitting
ran; the findings and their dispositions are in the ADR's amendments. The sitting found **one medium** — a skipped multi-question call
(`Ctrl+S` from any tab) stored every question's text although most were never shown, and the receipt note replayed it in a user-role message
across resume and a `/models` reseat — fixed so a skipped call stores `{ header }` only (`SessionAskItemSchema.question` is optional,
required on an answered item; a stored skipped row that still carries one is read and ignored by every consumer), and **three lows**, deferred
with notes in [deferred-tasks.md](../deferred-tasks.md). The corrective sitting found **no blocker, high or medium**; its three lows are
documented (ADR amendment 7; the "host shows every question before it returns `answered`" invariant is now in
[built-in-tools.md](../../reference/shared-core/built-in-tools.md)). It also exposed a stale test filter in the restored-transcript test, fixed
with a mutation-proven row. The gate on the final source passes: 21 steps, 911 test files / 19,365 tests passed plus 25 skipped, 1,129
acceptance-tool cases, the 487-case usage cohort and the fs, secrets and wire mutation controls; the enforced coverage run is green. Three
load-sensitive timeouts the gate exposed (the seed stream tests, the run-close watchdog, the db stage wait) got headroom on hang bounds only;
the db case stays at the 15 s policy ceiling, so heavy local load can still trip it. **Not claimed:** no fresh general round on the last fixes
(whether the corrective sitting plus the gates satisfy D64's "one new complete round" is the maintainer's call); the installed-CLI smoke
(`smoke:cli-package`) and `check:map-controls` are CI-owned; the escaping design the sitting's third low names is unmeasured. The maintainer's
acceptance is owed; the corrections are in `a15c8f8e` on `origin/development` (PR #99).

### PR #99 independent review corrections (2026-11-17)

Three pasted external review reports against PR #99 (about 150 claims) were verified claim by claim by six read-only agents; about a third were refuted or are
behaviour an Accepted ADR chose (the `#foldableEvidence` trim offset — its spans are rebased —, retention rules #1/#2, #5, #7, #8, #10, #11, #14–#16, U-5, U-8 and
U-9 are settled; do not re-litigate them). The maintainer's rulings: the app is not in use, so no backward compatibility is owed; fix the consent-path items and the
small filesystem/database items now; run **one** combined D64 round and a **separate** security sitting over MVP-3b and these corrections; concurrent processes on one
operator home *are* supported, so the native-adapter findings become their own increment after this round.

**Corrected on `development` (on top of `a15c8f8e`; the commit that carries this record carries the corrections):**

- *Consent path.* A repository config layer can no longer choose `accept-edits` (`RepositoryChatModeSchema` in `@relavium/shared`; the global layer keeps every
  mode). `agent run` no longer offers governed tools, and the turn policy degrades `accept-edits`/`auto` to `ask` whenever no card can be shown. A mode change while
  a turn runs is refused with a notice, because the running turn keeps the policy it was snapshotted with.
- *The approval card says what it grants.* It opens on the first changed line (minus three lines of context); if any changed line is not drawn it says so
  (`⚠ N changed lines not shown — press [v] for the full diff.`) and offers no `[a]`; the target projection reserves its verb prefix so a long path cannot hide its end; the "Allow
  stays locked" sentence appears only before inspection; `[n]` works while the card is not visible; a created parent is named by its predicted canonical path; a line-ending change is called out.
- *The approval keys resist a stray keystroke.* A layered guard (400 ms dwell, 300 ms quiet gap, typed-ahead and foreign-key refusal, a sliding 2 s lockout, a monotonic clock) and an
  Enter-confirmed two-step session-wide grant (`Press Enter to allow all <scope> this session`; any other key cancels). **Every answer key then became a Ctrl chord** (the next section): `Ctrl+Y`, `Ctrl+G`, `Ctrl+N`, `Ctrl+R`, never a bare letter. The design is recorded in the append-only notes of
  [ADR-0129](../../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) (notes 6–11) and
  [ADR-0130](../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md) (notes 5–7).
- *Filesystem and store.* `list_directory` no longer resolves a link's target (resolving it was a "does a credential store exist behind this link" oracle); it lists the entry by its
  own name and `lstat` as type `symlink`, and every read or write through the link still takes the jail and the credential floor. The floor also covers `.gnupg`, `.password-store`, `.config/gnupg`
  and the `gh` CLI directories. Stage-inventory scans retry whole (three attempts) instead of failing on a vanished record; `releasePreparation` rethrows `ToolDispatchError`; a diff's
  line-ending analysis ignores an unterminated last line; the persister propagates read errors of a superseded reseat; the session store no longer writes null columns it does not own.
  The review document is built once per frozen preview and not at all in `plan`.
- *CI.* `relavium#test` is `cache: false` (the native runtime is git-ignored and not a task input, so a replayed pass could report tests that ran against a native build it never saw), and an advisory `macos-native-metadata` job runs the native metadata tests on macOS.
- *Documentation.* The ADR amendments above, the mode table in `chat-session.md`, `config-spec.md`, `tool-registry.md`, `built-in-tools.md`, `effect-journal.md`, the native-filesystem-metadata
  contract, the READMEs and `deferred-tasks.md` now match the code.

**Reviews (D64).** One new four-reviewer round (approval logic, card/TUI, filesystem/core/db, honesty and pins) found **one high** — the card opened on the top of the file, so a change at
line 80 showed only unchanged lines and still offered `[y]` and `[a]` — and **three mediums** (a shortened target showed Allow unlocked on its first frame; Shift+Tab mid-turn changed the footer while the
turn kept its policy; stale canonical docs). All are fixed. A separate security sitting (read-only, with probes against the built packages) found **one high, two mediums and one low** in the same
area (a held or typed-ahead key could approve; `[a]` was offered on a page that did not show everything it grants; a created parent was not named; a link target was observable through the listing); a focused
corrective sitting found **one medium and two lows** and a third found **one medium and three lows** (typed text such as `aa` and a held `a` could reach the session-wide grant, a held `y` at slow repeat rate could approve the next card, and text typed into the search or question box could count as approval). Every finding was fixed.
**The last medium's fix — the Enter-confirmed `[a]` — was verified by the third sitting's own reproductions, not by a fourth sitting.** Lows and residuals are listed in [deferred-tasks.md](../deferred-tasks.md).
The two consent residuals the sittings left — a `y` that was the first key after 1.5 s of silence (one write) and a lone `a` plus Enter 0.8–5 s later (the session-wide grant) — were closed the same day by the chord change below.

**Gate on the final source** (the tree at `a15c8f8e` plus the corrections, run on a quiet machine, step exits read from the logs): 21 steps. The first run passed 18 steps and failed three —
`ci:workspaces`, the CI-environment test run and the enforced coverage run — on the **same 15 cases** in `fs-policy.test.ts`: the Terraform and git-worktree credential-floor tests still asserted that a link to a credential file is
*hidden* from a listing, which is the target-resolving behaviour the corrections removed. That was a stale test, not a product defect (the same tests still assert that every read and write through the link is refused);
the two tests now assert that the link is listed as `symlink` and that entries whose own name is protected stay hidden. The three failed steps re-ran green. Results: **914 test files, 19,834 tests (19,809 passed, 25 conditional skips)** in the
CI-environment run and the identical count under coverage; CLI **507 files, 8,615 tests (8,601 passed, 14 skips)**; lint and strict types for 17 tasks; build and format; fence, engine-dependency and bundle-closure checks; the five
smoke steps; **1,129 acceptance-tool cases**; the usage cohort at **487** cases; the wire, usage, filesystem and secrets mutation controls; the enforced coverage run. The mutation controls do not reference the edited test file, so
they were not repeated after the correction.

**Not claimed.** No fourth security sitting on the final guard fix (above). `smoke:cli-package` and `check:map-controls` are CI-owned and were not run locally. The native adapter findings (the
allocation and cleanup locks are one nonblocking try, so two concurrent writers can fail at stage; the setgid case; encode invariants) are their own increment after this round, with a native rebuild, source-binding pins, a security sitting
and the eight-target CI legs. The 44 non-gating Sonar maintainability findings and the `surface-db-acquisition.test.ts` CI hang stay open by the maintainer's ruling. Final-head platform, scanner and PR checks and the maintainer's acceptance are owed.

**Answer keys became Ctrl chords (2026-11-17, after the gate above).** The maintainer asked whether the rule the question card already follows (its skip key went from a bare `s` to `Ctrl+S` after a manual test) should also apply to `y` and `a`. It should: the residual the sittings had accepted — a lone `y` as the first key after 1.5 s of silence, a lone `a` plus Enter — is the realistic hazard, not an edge case (the model asks a question in its text, the person types "yes …" while the turn runs, the card opens during the pause, and the `y` approves a write), and no timing guard can tell typing from a decision when the answer is a letter. Other terminal coding agents were read from their source for comparison: none uses a chord; one answers with a highlighted option plus Enter and has open reports of typed-ahead keys approving a prompt, one answers with bare letters but delays showing the prompt until its composer has been idle for a second, and two use a list plus Enter (one asking twice before an "always"). Decisions (maintainer, 2026-11-17): **`Ctrl+Y`** allow once, **`Ctrl+G`** then Enter the session-wide grant, **`Ctrl+N`** deny, **`Ctrl+R`** deny with a reason (`Ctrl+A` is out: readline line-start, GNU screen prefix); a bare letter answers nothing and counts as typing. The dwell, quiet gap, typeahead window, lockout and Enter confirmation are unchanged ([ADR-0129](../../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) note 12, [ADR-0130](../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md) note 8). Also changed: the card's key rows and legends; the unreachable bare-letter reducer in `chat-input.ts` (it mapped `y`, `a`, `1`, `2` with no guard) now answers nothing; `ask_user` refuses the new key tokens anywhere in model text (a forged `[Ctrl+Y] Allow` row), keeping the old ones refused too.

*Verification.* Conversion and new tests by three workers (`chat-store-approval-guard` 159→209 tests, `tool-review-host` 118→144, the five remaining files 326→355, core `ask-user` 172→178); the CLI suite went from 8,601 to **8,706 passed (14 skips)** and core from 5,564 to 5,570. Mutation checks: with the answer check changed so a bare `y`/`g`/`n`/`r` answers, 61 tests fail (the weaker single-function variant fails 2, because a bare key also never enters the chord branch); with the legacy reducer approving a bare `y`, 4 fail; with the `ask_user` regex reverted, exactly the 6 new token cases fail; the workers' 13 + 8 further mutants on scratch copies were all killed. The gate steps affected re-ran on the final source: lint and strict types (17 tasks), every workspace test (CI environment), build, fence/engine/bundle checks, the compiled-CLI smoke, **1,129 acceptance-tool cases** and the enforced coverage run (914 files, **19,945 tests: 19,920 passed, 25 skips**) pass. The wire/usage/filesystem/secrets mutation controls were not repeated: nothing they run or pin was touched. A separate security sitting (opus, read-only, probes through the real Ink parser) found **no blocker, high or medium**: every bare key answers nothing with every guard off, no terminal reply, output sequence or clipboard content produces an answer chord while the always-mounted paste listener is present, and no input path is weaker than before. Its four lows and four informational notes are in [deferred-tasks.md](../deferred-tasks.md) (the Ctrl+G reflex, `modifyOtherKeys` terminals, token look-alikes, wording); it also corrected two sentences of the ADR note and one stale line of the security standard.

**Not claimed.** No manual test in a real terminal (VS Code's integrated terminal, tmux, Windows Terminal, iTerm): whether a host swallows one of the four chords is unverified here, and `Esc` always stops the turn. The legacy approval prompt and its `reasonDraft` capture are dead code still in the tree (deferred-tasks); final-head CI and the maintainer's acceptance are owed. *(Updated 2026-11-21: the legacy approval prompt and the `reasonDraft` capture were deleted in MVP-4 step 2 on 2026-11-19, and `Esc` no longer always stops the turn: it steps back one level, [ADR-0115](../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md) §3 and [ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §4. PR #99 was merged on 2026-11-18, so the acceptance owed here was given.)*

### The full view and the tool details — ADR-0134 (2026-11-17)

After a manual test the maintainer found the full view (`[v]` on the approval card) and `/details` hard to use, and asked whether the Ctrl-chord answer keys were
a mistake, since the card has no free-text field. Decisions (maintainer, 2026-11-17): **keep the chords** (the exposure is the composer's type-ahead, which lands
on the card while a turn runs, not the card's content; a held prompt closes the same window the 1.5 s typeahead refusal closes, and only a chord closes the
first key after silence), **keep the tool-call list and detail screens and rebuild them**, and `p` writes **only non-ASCII characters** as `<U+…>`.
[ADR-0134](../../decisions/0134-the-full-view-and-the-tool-details-are-one-readable-inspection-screen.md) records it; it amends ADR-0120's layout and keys and
ADR-0129 §1. The card, its keys, the guard and the answer chords do not change.

**Built on `development` (uncommitted when this was written).** One `ReviewScreen` for both doors: it opens on the first change, lists each unchanged line once
(the `=before N` copy is skipped when no mask touches it), keeps one measured frame (chrome counted once, a reserved message row, a target slot), and has line and
page scrolling, `Home`/`End`, `Tab`/`Shift+Tab` between changes (and between the pages of a long change), a position/percentage and a status rule that names the
changed lines off the page by side. Details open on the newest call and list `tool · target · +a −r`; a call without a diff shows no `0 changed lines` rows. The
legend is a key row in the card's style. New files: `tool-review-scroll.ts` (motion), `tool-review-screen.ts` (words, chrome, call list).

**Reviews (D64) and separate security sittings.** Four review rounds and four separate security sittings (opus, read-only, probes through the real Ink host)
ran over the increment. They found: **one high** — a row wider than its page was cut by the renderer after the projection had counted its bytes as shown, which
opened the mask and shortened-target locks on bytes never drawn (a digit plus U+20E3 measures two cells as a cluster and one as a sum; the same cause existed on the
card's title rows before this ADR); **mediums** — the first fix was quadratic (65,536 combining marks froze a page 65 s), a keycap row's giving-back loop was still
quadratic, the body's height changed when a message or the target row appeared, a search matched a skipped copy, `Tab` was O(document) (16 s on an 8 MiB keycap
document), `Tab` stepped over part of a long change, and the context above a change was counted in lines where rows were meant (prose lines wrap). All are fixed at their roots (the row is
measured as the whole string the renderer measures and is never cut; growth by token-width sum, one verified whole-row measure, a halving search; `Tab` by
halving over the change index; backward `Tab` lands on the page that ends on the nearest changed line above); each fix has the reviewer's reproduction as a test,
and the workers' oracle and mutation tests found several further real defects the probes had missed. The amendments in the ADR record each round. The fourth round's
findings were verified with the reviewers' own reproduction and fuzz scripts (the Tab walks, the exhaustive `escapedFit` check, the stale-note guard, the
cluster cases) and **not** by a fifth full review round, by the maintainer's choice.

**Tests.** The eight review/approval test files hold **1,315 tests** (`tool-review` 263, `tool-review-host` 266, `tool-review-scroll` 137, `tool-review-listing`
140, `tool-review-screen` 243, `tool-review-card` 41, `chat-store-review-document` 16, `chat-store-approval-guard` 209); every new family was mutation-checked on
scratch copies, and the worker tests assert properties (every changed line is drawn on some landing, a key moves strictly, the last page is full) as well as the
fixtures. A Sonar S6389 on a literal bidi character in a test was fixed in source with `String.fromCharCode`.

**Gate on the final source (2026-11-17), run in parallel for the first time** (`run-gates-par.zsh`, a local runner that is not in the repository: serial quick steps,
then the wire, usage, filesystem and secrets mutation controls cut with their own `--shard i/n` in parallel lanes on isolated copies, then the enforced coverage run
alone; the tree fingerprint was identical before and after). Every step passes: workspace lint and strict types, the build and format check, the fence, engine-dependency and
bundle-closure checks, the five smoke steps, **1,129 acceptance-tool cases**, every workspace test under the CI environment, the usage cohort and the wire, usage,
filesystem and secrets mutation controls, and the enforced coverage run (**917 files, 20,740 tests: 20,715 passed, 25 skips**). The whole gate took **44 minutes** (the serial gate
takes about 94). The first coverage run failed once: three `stream-containers` composition tests (markdown, untouched by this change) timed out at 5 s while the machine's
one-minute load average spiked to 56 (unexplained source; the swap was 97% full); the same tests take 0.33–0.55 s alone under the coverage configuration, and a second
coverage run on the identical tree passed with a peak load of 3.7 — one failure and one pass, not a measured rate, so it is recorded here and not as "flaky".

**After the push (2026-11-17).** The maintainer committed and pushed the increment (`13a79431`). Its `push` CI run failed because GitHub could not acquire a macOS arm64
runner for `native metadata profile (aarch64-apple-darwin)` (the job was cancelled; five "require …" jobs downstream failed with it); the failed jobs were re-run, and the
`pull_request` run had no failure when this was written. SonarCloud's gate was OK; of its 98 open non-gating code smells, 43 were new, and 36 were fixed in source (ADR-0134
amendment 9 and the [deferred-tasks entry](../deferred-tasks.md)); the seven cognitive-complexity findings stay open by the maintainer's choice. The eight review test files now hold 1,320 tests.

**Not claimed.** No fifth complete review round and no sitting after the final round's fixes (see above). The width model follows `string-width`, which is what Ink measures; what a real terminal draws for a cluster `string-width` counts differently is the standing
ADR-0069 assumption the measured acknowledgement cannot see, so a manual look in real terminals (VS Code, iTerm, tmux, Windows Terminal) is owed for `v`, `/details`, `p` and the chords.
Low items are in [deferred-tasks.md](../deferred-tasks.md). Final-head CI and the maintainer's acceptance are owed.

### MVP-3 merge checkpoint (2026-11-18)

**Complete and merged to `main`.** The maintainer merged [PR #99](https://github.com/HodeTech/Relavium/pull/99)
("feat(cli): complete mvp-3 editing and reviewable file writes") on 2026-11-18 at 03:43:29Z as
`002dda58fcc28a8ba42bc5592e8b947b0adccaab` (parents `0db4c940`, the PR #98 merge, and `bb6f1671`). Its Git tree,
`c5fcd9c85b61179178cc480d3a111fb85415da99`, is identical to head `bb6f1671`'s. `development` is at `bb6f1671`, one merge commit behind `main` with
identical content. npm still serves `0.1.1`; the D59 release guard is unchanged.

What the PR carried, each with its own record:

- [x] MVP-3 [Step 1](#mvp-3-step-1-local-acceptance-2026-11-12), [Step 2](#mvp-3-step-2-acceptance-2026-11-12) and [Step 3](#mvp-3-step-3-acceptance-2026-11-12):
  ranged reads and bounded search, exact `edit_file`, reviewable write approvals and tool details, preserved filesystem security metadata through the native
  adapter, the seven-tool default grant and configurable startup modes.
- [x] The [2026-11-12 SonarCloud follow-up](#mvp-3-sonarcloud-follow-up-2026-11-12) and the [2026-11-13 correction](#correction-final-development-source-acceptance-2026-11-13)
  (ADR-0126's native write admission and recovery).
- [x] The [ADR-0127 macOS write-metadata correction](#adr-0127-final-local-source-acceptance-2026-11-15) and the
  [ADR-0128 content-free receipts](#adr-0128-implementation-checkpoint--2026-11-15).
- [x] [MVP-3b](#mvp-3b--approval-card-v2-honest-modes-and-refusals-that-return-2026-11-16) (ADR-0129, ADR-0130, ADR-0131, ADR-0117),
  [MVP-3c](#mvp-3c--the-failed-turn-stays-and-mvp-3d--ask_user-2026-11-16) (ADR-0119) and MVP-3d (`ask_user`, ADR-0132, ADR-0133, same section).
- [x] The [2026-11-17 independent-review corrections](#pr-99-independent-review-corrections-2026-11-17) (every approval answer key is a Ctrl chord) and
  [ADR-0134](#the-full-view-and-the-tool-details--adr-0134-2026-11-17) (the full view and the tool details as one inspection screen).
- [x] The gate and CI speed-up ([deferred-tasks.md](../deferred-tasks.md)): `pnpm gate`, the required `ci` context split into a thin aggregate plus the `ci-work` job,
  and the secrets causal controls in three shards. Its first real CI run was the final-head run below.
- [x] The two SonarCloud findings that failed the PR's quality gate on `2ca08aec`, both in `tools/ci/local-gate.mjs` and fixed in `bb6f1671`:
  S3403 (a type-inference false alarm on `result.code === 0`, now typed) and S4036 (a bare `git` resolved through a PATH that pnpm fronts with every `node_modules/.bin`;
  `resolveGit` takes a `git` outside the repository).

**Final-head evidence, and what it does not show.**

- The final head `bb6f1671` ran twice, as the `pull_request` run `44222406356` and the `push` run `44222399222`. Each ran 29 jobs and **28 succeeded in each** —
  including the required `lint · typecheck · test` aggregate, the Windows job, the native-metadata legs, the installed-CLI legs, the wire, usage, filesystem and
  secrets causal controls and the packed-CLI and map controls. **The required `engine coverage floor (llm, mcp)` job did not complete in either:** GitHub stopped both
  at its 45-minute limit (annotation "The job has exceeded the maximum execution time of 45m0s"; they started 02:54:03 and 02:58:01 and ended 45 minutes later). The log
  shows tests still completing normally when it was stopped, so it was not a hang. The same job passed at `13a79431` (29 minutes in the `pull_request` run, 38 in the
  `push` run) and its earlier runs took 26 to 38 minutes; after `13a79431` only seven `apps/cli/src/render/tui/tool-review-*` files changed in product code (the 36
  Sonar fixes, which the full local gate verified: 917 files, 20,745 tests, 20,720 passed and 25 conditional skips, with the enforced coverage run). **No green
  final-head coverage run exists.** The merge went ahead with that required check cancelled; this checkpoint does not turn that into a pass. The cause is an open
  item in [deferred-tasks.md](../deferred-tasks.md).
- SonarCloud's quality gate is OK on the PR head (all five conditions) and on `main` after the merge (no bugs, no vulnerabilities, no hotspots; 989 baseline code
  smells, including the seven cognitive-complexity findings the maintainer left open).
- The merge commit's own `push` run (`44232410834`) was still in progress when this was written, so this checkpoint records no result for it. Its first completed
  failure is noted in deferred-tasks.md: one acceptance-tool test hit its 10-second limit (13.97 s) in a secrets-control shard's verify step, on a tree identical to the
  one whose two earlier runs passed that step.
  **Update (2026-11-18, later):** run `44232410834` is complete. Attempt 1 failed (the secrets shard 1 test timeout above, then the `ci` aggregate), and its `engine coverage floor
  (llm, mcp)` job passed in 41 min 10 s on the tree identical to `bb6f1671`'s; attempt 2 re-ran the failed shard and the aggregate and concluded `success`. This does not
  create a green coverage run on the final head `bb6f1671` itself, and the test timeout stays an open low item in deferred-tasks.md.

**Still not claimed.** A manual look in real terminals (VS Code, iTerm, tmux, Windows Terminal) for `v`, `/details`, `p` and the answer chords (the ADR-0069 width
assumption); a fifth review round on ADR-0134's last fixes (the maintainer chose the reviewers' own reproductions); the native adapter findings of the 2026-11-17 review,
which are their own increment (Inc 1 landed in PR #100, see the [PR #100 merge checkpoint](#pr-100-merge-checkpoint-2026-11-18)); and the seven open cognitive-complexity findings. The remaining low items are in [deferred-tasks.md](../deferred-tasks.md).

This checkpoint closes MVP-3, MVP-3b, MVP-3c and MVP-3d's implementation, review, security and maintainer gates, except for the coverage evidence above. Pending-gate
wording ("final-head CI, scanner or maintainer acceptance is owed") in the dated records above is historical and is superseded by this checkpoint.

**MVP-4 is next** under [the existing execution order](../current.md#next-work--the-cli-mvp); [ADR-0115](../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md)
and [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) are still Proposed and need the maintainer's acceptance before it starts.
Phase 2.6, Phase 2.5.5 and milestone M3.5 remain open.

### PR #100 merge checkpoint (2026-11-18)

**Merged to `main`; this is not an MVP step.** The maintainer merged [PR #100](https://github.com/HodeTech/Relavium/pull/100)
("fix(cli): wait for the native allocation claim (ADR-0135) and run CI once per commit") on 2026-11-18 at 23:54:00Z (2026-11-19 02:54 in the maintainer's time zone) as
`1e71f6525a6d5ed871b7e4d684fd9ccda068f10c` (parents `002dda58`, the PR #99 merge, and `639134b2`). Its Git tree, `cac99bc37ba8c947a0ea5ce94068994e235d6e84`, is
identical to head `639134b2`'s, so `development` was fast-forwarded to the merge commit and the two branches had the same content *(until MVP-4 work followed; PR #101 carries it)*. The PR carried 28 non-merge commits (35 files,
+6,249 −3,030 lines). npm still serves `0.1.1`; the D59 release guard is unchanged. The work was done between MVP-3 and MVP-4 on purpose: the maintainer chose the native
adapter's first increment and the two CI decisions before MVP-4 starts (the register owns the reasoning).

What the PR carried, each with its record in [deferred-tasks.md](../deferred-tasks.md) unless a link says otherwise:

- [x] **Native adapter Inc 1 — [ADR-0135](../../decisions/0135-concurrent-processes-on-one-operator-home-wait-for-the-allocation-claim.md).** Concurrent processes on one operator home
  wait for the staging inventory's allocation claim instead of failing (a 2 ms poll, a waiter limit of pool size minus one, a 100 ms or 500 ms grace); the Rust scan and the TypeScript
  inventory reader skip an uncommitted entry that vanishes; N-2, N-3 and N-7. Four independent review rounds ran before the PR; the fourth had no blocker or high finding.
- [x] **Two Linux-only defects the first Linux CI runs found,** neither visible on macOS: a held inventory entry at link count zero is proof that it is gone (Linux lowers the count
  before the name leaves the directory cache; the name-only check failed 25 of 60 local runs), and `capture_parent` compares the parent's policy twice instead of the directory's
  `ctime` (a `ctime` moves with any entry created beside the file). The scan's nonce bound is 384, the entry bound minus the lock, not a fixed slack. Each has a test that fails without it and a
  mutation check.
- [x] **CI decisions C4 and Y2/C3 (maintainer, 2026-11-18).** `push` on `main` and `development` plus `workflow_dispatch`, no `pull_request` trigger (`48ea618a`, with a pin test), so a commit
  runs CI once; the enforced coverage run covers `packages/` only (`63123bd9`). C5, C6 and C7 were dropped; Y4/Y5 stay deferred.
- [x] **A CI failure review and its fixes.** Of 14 red `ci` runs between 2026-11-12 and 2026-11-18 the review sorted the causes; a Windows-only wider case budget for two cold-start tests, a
  30-second bound for the copy-heavy installed-CLI test, and a developer recipe for reproducing a Linux native leg locally
  ([tools/native-fs/README.md](../../../tools/native-fs/README.md#reproducing-a-linux-leg-on-a-macos-or-windows-machine)) came out of it.
- [x] **The MVP-4 preparation analyses** (the next section), the register split into three files with a stale-entry sweep, and two SonarCloud items on the PR's own code (S4036 and S3776).

**Final-head evidence, and what it does not show.**

- CI run `44402914088` on `2ce6a252` ran 29 jobs and **all 29 succeeded**, including the three required checks (`lint · typecheck · test`, `engine coverage floor (llm, mcp)`, `windows · db
  concurrency + filesystem + headless smoke`) and all eight native legs. The first run with the narrowed coverage (`cf5ad1d3`, run `44395981912`) took the coverage job 10 min 56 s, this one 12 min 25 s
  (it took 26 to 45+ minutes before), so the 45-minute limit that PR #99 hit is not close. At that head the PR was `CLEAN` and `MERGEABLE` with only `push` runs, which is the premise of C4: required
  checks attach to the head SHA by name, so a `push` run satisfies a development→main PR.
- SonarCloud's quality gate was OK on `2ce6a252`, with the S4036 and S3776 findings of earlier pushes gone. Its remaining new items are six minor S9382 findings (`await` in a loop) in the concurrency probes, which are sequential on
  purpose and were left as they are. The analysis of the merge commit on `main` had not run when this was written, so no result is recorded for it.
- **No completed CI run exists on the final head.** The head `639134b2` differs from `2ce6a252` only in `tools/native-fs/README.md` (22 lines of documentation), but the maintainer merged ten seconds
  after its push, while its run (`44424575691`) was still in progress, and the merge commit's own `push` run (`44424607930`) had also not finished when this was written. The required checks were
  therefore pending at the merge (admins are not enforced, as for PR #99); this checkpoint does not turn that into a pass.

**Update 2026-12-16.** The [separate review and ADR-0135 disposition](../deferred-tasks-history.md#native-adapter-review)
cover the Linux snapshot and post-round-4 changes. The other native investigations remain [parked](../deferred-tasks-parked.md#native-adapter-follow-ups).

**Outstanding at merge.** A separate security sitting (D64) on the `capture_parent` change and on the ADR-0135 delta since round 4 (both touch the filesystem-write path); the maintainer's
reading of ADR-0135; a multi-process probe kept in the repository (the writers run in one process on separate file descriptions); Linux musl, Windows and the other targets are evidenced only by the
eight-target CI (a Windows scan meeting a delete-pending entry is not claimed); Inc 2 (Linux and Windows parity) and Inc 3 (SAFETY comments), each its own increment; an ADR for reclaiming entries that
a crashed producer leaked (found by a security sitting; pre-existing); four installed-CLI and shard failures of 2026-11-15 and 2026-11-16 that the CI review did not re-investigate; and a watch list of
low-headroom tests. A scheduled `model-catalog` run was red on 2026-11-18 at 16:02Z (the live DeepSeek effort test hit its five-second default; the same workflow also failed once on 2026-11-16, in a different job that was not read) and is unrelated to the PR.

**MVP-4 is next,** unchanged from the checkpoint above: ADR-0115 and ADR-0118 first, then the decisions in the next section.

### MVP-4 preparation — read-only analyses and the decisions they need (2026-11-18)

> **Resolved 2026-11-19.** The maintainer decided the questions below and the three ADRs were revised or written the same day: [ADR-0115](../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md) (K1, K2 and K4: `Esc` and `Ctrl+C` both reject first and stop at a card, only `Ctrl+C` arms the exit window, and `Esc` closes a card's text box before it stops the turn), [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) (K3, K7, Q1, Q3, Q4, Q7 and Q8: the full D63 answer set with Remember, the append-only grants file, element-wise allowlist entries, and `relavium permissions` plus `/permissions` in MVP-4) and [ADR-0136](../../decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md) (Q5 and Q6, replaced: a continue checkpoint instead of a larger fixed ceiling; this ADR also took the number the UI/UX plan had claimed). The findings and the table below are kept as the analysis that led there; where they differ from the ADRs, the ADRs are the decision. The step plan was reduced from eleven steps to four (see [the implementation record](#mvp-4-implementation-record)).

Two read-only analyses of MVP-4's planned work (the tools backend; the keymap and the command card) and two of the open items next to it (the approval-path refactors; the
deferred CI decisions) were run on `development` after `origin/main` was merged (tree of `002dda58`). **No code changed and no test was run.** Anchors are read from the code
as of that date; what is marked unverified was not checked. The recommendations below are not decisions. The findings on the items outside MVP-4 (native adapter, legacy approval
prompt, cognitive complexity, the `coverage` job, the CI decisions) are in [deferred-tasks.md](../deferred-tasks.md).

**What the analyses found that changes the plan**

1. **Ctrl-C at an approval card is not swallowed today:** it stops the turn exactly as Esc does (`tool-review-model.ts` ~366-367; the Home forwards a synthesized Esc,
   `home-app.tsx` ~685-688). [ADR-0115](../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md)'s context and §2 ("does nothing", "only unmodified keys answer") describe the
   retired bare-letter prompt, and [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1 repeats it; since the chord change
   ([ADR-0129](../../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) note 12) every answer is a Ctrl chord. Both ADRs are Proposed and may be revised
   before acceptance, so they need a factual re-basing, not a superseding ADR. ADR-0115 also says Esc "keeps aborting" and that both keys take the same reject-then-abort path in
   one passage; the accepted [ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md) (~line 158) says ADR-0115 will not change Ctrl-C at a card; and Windows
   raw-mode Ctrl-C appears only under Consequences, with no acceptance criterion.
2. **ADR-0118's mode table is stale against the Accepted [ADR-0130](../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md):** it says `ask` and `plan` are
   "denied" and headless "stays fail-closed", while `ask` is a card on every governed call, `plan` is a mode refusal returned to the model, and headless hides governed tools. Its
   "Session like ADR-0057's `[a]`" is false: that cache is keyed per tool id (`apps/cli/src/chat/chat-mode.ts` ~132-141, ~291), so once `run_command` is granted one answer would
   approve every later command; `run_command` needs an exact-argv session grant.
3. **ADR-0118 §2 stores grants in the global config through the [ADR-0063](../../decisions/0063-cli-config-write-contract.md) primitive,** which is read-modify-write, last writer wins,
   with no lock: a concurrent `relavium` process can silently restore a revoked grant (fail-open), and a malformed grants section would break every command's config load.
   [ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md) §5 solved this for MCP consent with an append-only NDJSON log with tombstones
   (`apps/cli/src/engine/mcp-consent.ts`, `~/.relavium/mcp-consent.ndjson`, mode 0600, an unparseable line means "no grants") and rejects "a config layer".
4. **The allowlist defect is real.** `packages/core/src/tools/builtins.ts` ~750 builds `policyTarget` as `[command, ...args].join(' ')` and `registry.ts` ~825-836
   (`commandAllowed`) compares that string, so an exact entry `cat a b` admits `["cat","a b"]` and `["cat a","b"]`, and `./s/build.sh --release` admits a file literally named
   `build.sh --release`; an entry typed with quotes never matches the tokenised `!` line. The `!` deny hint (`shell.ts` ~95-106) tells the user to add the quote-stripped line, which an
   element-wise compare would no longer match. Register: `deferred-tasks-parked.md` ~1537.
5. **[ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md) status.** Done in MVP-3b: the user rejection with its typed reason, the mode refusal, the headless
   `unavailable`, the repeat refusal, the budget draw ([ADR-0131](../../decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md)) and the recoverable scope-tier escape.
   Missing: the protected-path refusal (a fatal `FsScopeDeniedError`, `fs.ts` ~936-943), the allowlist miss (a fatal `ToolPolicyError('command_not_allowed')`) and Ctrl-C rejection
   (the keymap).
6. **No HMAC code exists** in `apps/` or `packages/`; the grants store is its first use (`node:crypto`; `packages/core` must not import it, so the HMAC and the matching live in the CLI
   host).
7. **The plans disagree about who owns the grant list/revoke screen.** Phase 2.6.G "Permission management" (~lines 620-632 above) writes project grants to
   `.relavium/project.toml` and lists allowlists, domains, MCP servers and egress endpoints under `/permissions`; D63 and ADR-0118 §2 keep grants only in operator config keyed by
   project root, Session memory-only, and say the UI "belongs to that workstream"; `current.md` ~414 says "ruled by D63" without saying whether the screen is in MVP-4; MVP-8's 2.6.G
   list omits `/permissions` and MVP-9 has only `/providers` and `/mcp`.
8. **ADR number 0135 was claimed twice** (the UI/UX common-language plan, a private note, and the turn-ceilings analysis, which proposes an ADR that amends
   [ADR-0086](../../decisions/0086-absolute-admission-ceilings-on-authored-values.md)) **and is now taken by the native adapter's
   [ADR-0135](../../decisions/0135-concurrent-processes-on-one-operator-home-wait-for-the-allocation-claim.md)** (written 2026-11-18, the first of the three to be needed). The UI/UX and
   the ceilings ADRs take the next free numbers when they are written; their plans' "0135" is a placeholder.

**Decisions needed before the steps they gate (recommendation first)**

| # | Question | Recommendation | Gates |
|---|---|---|---|
| K1 | Does Esc at a card reject first, as Ctrl-C will? (D68 decided only Ctrl-C) | Yes: one path, the call is recorded as rejected | ADR-0115 §2, keymap |
| K2 (D4) | Esc inside the card's text boxes (reason, full-view search, the `ask_user` own answer) | Keep today's behaviour (stops the turn) and say so in the hint; "Esc leaves the box" is a small separate increment. The accepted ADR-0129 (note 8), ADR-0132 (§3) and [ADR-0134](../../decisions/0134-the-full-view-and-the-tool-details-are-one-readable-inspection-screen.md) (§5) are not rewritten: each gets a dated amendment note appended, and wherever the change reverses a decision (ADR-0132 records "Esc stops the turn everywhere" as a maintainer ruling) the increment writes a superseding ADR instead | keymap |
| K3 | Command-card Session and Remember answers | MVP-4 ships Once / Session (exact argv) / Deny; Remember arrives with the in-app revoke surface, the keychain HMAC and its own chord (`Ctrl+K` is only a candidate; a clash in VS Code or tmux was not checked) | card |
| K4 | Does the first Ctrl-C at a card also start the exit window? | Yes (one rule), with a "refines ADR-0132 §3" note | ADR-0115 |
| K7 | ADR-0118's `ask` column | Follows ADR-0130: a pre-approved command is a plain approval card, a session-approved one runs | ADR-0118 |
| Q1 | Where grants live | An ADR-0084-style append-only NDJSON file, not `config.toml`; revise ADR-0118 §2 and add an ADR-0063 note | B4 |
| Q3 | Grammar of exact allowlist entries | A quote-aware tokenizer shared with `!`; the hint emits a re-parseable quoted line; globs stay string-level | B1 |
| Q4 | Protected-path scope | Only the lexical directory/rc arm returns to the model; credential-store and post-resolution refusals stay fatal | B2 |
| Q5, Q6 | Ceiling keys, defaults, caps | `[chat].max_tool_turns` and `max_tool_corrections`, defaults 16 and 3 (and 50 for `max_turns`), caps 64, 10 and 1,000 (the caps are the analysis's suggestion, not documented); project and workspace layers may raise up to the cap | B3 |
| Q7 | Grant details | HMAC over the root and a version tag, bounds 64 per root and 1,024 in total, no cwd or env binding | B4 |
| Q8 | Owner of list/revoke | The backend and a small scripting command in MVP-4, the Home screen with MVP-8's 2.6.G; amend the 2.6.G bullet | B7 |

Not blocking acceptance: D2, D3 (only the strings MVP-4 rewrites need one spelling) and the arming-window value (suggest 2 s as one named constant). D12 and the UI/UX plan's §5
disagree on whether A3 precedes MVP-4; the recommendation is that A3 waits and MVP-4 writes its own Ctrl-C strings.

**Step plan** (ADR work first: revise and accept ADR-0115 and ADR-0118, add dated amendment notes to ADR-0061, 0132, 0122 §7.4, 0057, 0117 and 0029, and write the turn-ceilings ADR)

| Step | What | Gate | Size | Tier |
|---|---|---|---|---|
| I1 | Delete the legacy approval prompt, keeping `reduceApprovalKey`; characterization tests first | none | M | rigor (folds into the final round) |
| B1 | Element-wise exact allowlist: `PolicyTarget.argv`, `commandAllowed`, a shared `command-line.ts` tokenizer and quoter, the `!` hint | none (defect fix); Q3 | M | rigor |
| B2 | The protected-path refusal returns to the model (lexical stage only) | ADR-0117 Accepted; Q4 | M | rigor |
| B3 | Turn ceilings, one shared validator, rejection never clamp | the ceilings ADR; Q5 | M | self-review and one scoped round; not a D64 path (no approval, key, write or terminal-sink change), with the caveat that ADR-0117 and `agent-turn.ts` call `maxToolTurns` the "egress ceiling", so a literal D64 reading would move it up a tier |
| B4 | Grants store `~/.relavium/command-grants.ndjson`, an HMAC-SHA256 key in the keychain (`KeychainStore`, its own account), `timingSafeEqual`, bounds, failure modes | revised ADR-0118; Q1, Q7 | L | rigor |
| I2 | Keymap per ADR-0115: a pure `interrupt-keymap.ts`, reject-first (`chat-store.ts` ~668), a direct interrupt replacing the synthesized Esc, delete `reduceApprovalKey`, wire Ctrl-C, strings | ADR-0115 Accepted; K1, K2, K4 | L | rigor and a security sitting |
| B5 | Engine seam: `ToolApprovalRequest` carries the in-process argv, an interactive allowlist miss asks, the mode table, an exact-argv session cache | ADR-0118; after B1 | L | rigor |
| I3 | Command card UI: argv rows with visible delimiters, the new inspection lock, answers, capability flags | ADR-0118; I2 landed; B4, B5 | L-XL | rigor and a security sitting |
| B6 | Host wiring and the default agent's `run_command` (grants; `!` opens the card instead of the hint) | B4, B5, I3 | L | rigor and a security sitting |
| B7 | Grant list/revoke backend (a tombstone) | B4; Q8 | S-M | rigor |
| I4 | Windows Terminal and conhost: a raw-mode Ctrl-C arrives as a key, rejects and arms. CI cannot cover it (the required Windows job is headless; a ConPTY harness would be a new dependency and needs an ADR) | I2 | S plus a Windows machine | evidence before the final round |

**Conflicts.** B1 to B4 are disjoint in source files and could proceed in parallel; B1 precedes B5 (both touch `registry.ts` and `types.ts`); B3 edits the config schema and
`config/resolve.ts`, so it precedes anything else that edits them (with the NDJSON store B4 does not). I1 to I4 live in `render/tui/**`, `process/signals.ts`, `commands/chat.ts` and the
Home; B1 and B6 touch `shell.ts` and `chat-mode.ts`, which I3 also needs (`ApprovalCache`, `ApprovalAnswer`), and `packages/core/src/tools/ask-user.ts` must refuse any new chord token
(`APPROVAL_KEY_TOKEN`). The docs overlap on `built-in-tools.md` and `config-spec.md`: edit separate sections. After the engine and keymap steps run `pnpm turbo run build` (the
maintainer runs the minified bundle).

**Not determined.** No test or terminal was run. Unverified: whether the plain and `--json` first SIGINT already aborts the in-flight turn (it looks so; no test pins it); whether
`session.abort()` stops a `!` child; Windows raw-mode Ctrl-C and Ctrl-Break; whether the "Waiting for your answer" line is right for an approval opened by `!` with no turn running;
a clash of `Ctrl+K`; what the headless path does with an allowlisted command (ADR-0130 §4 hides governed tools); whether the displayed argv would cross `agent:approval_requested`
(`run-event.ts` is strict); the keychain prompt on first macOS access; the cost of a D64 round (not recorded in the docs read).

### MVP-4 implementation record

**Started 2026-11-19 on `development`.** The ADRs ([0115](../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md), [0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), [0136](../../decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md)) were revised or written, reviewed and accepted before any code (the revisions and the review's dispositions are in each ADR's revision note and in the commit history). Four steps replaced the eleven of the preparation table at the start, because every step carries two review rounds and the eleven were not independent enough to justify that cost (ADR-0137, accepted 2026-11-20, then added steps 5 to 7: **seven steps, all implemented on `development`**, the last on 2026-11-21): B1, B2 and B3 touch disjoint files but share one review surface (the engine floor), I1, I2 and I4 are one keymap, B4, B5 and B7 are one grants backend, and I3 and B6 are one card and its wiring.

| Step | Contents | Tier |
|---|---|---|
| 1. Engine floor | B1 element-wise allowlist (`PolicyTarget.argv`, shared tokenizer and quoter, open-quote refusal, the `!` path on the new tokenizer); B2 the lexical protected-path refusal returns to the model; B3 the four limits (bounds as data, `[preferences]` base and lower-only `[chat]`, the engine's checkpoint hook and the guard before dispatch, the absolute backstop); the reference-document updates for these | rigor and a security sitting |
| 2. Interrupt keymap | I1 the legacy approval-prompt reducer and the older reason-draft path deleted behind characterization tests; I2 `interrupt-keymap.ts`, reject-first, `Esc` one level, the arming window, the plain and `--json` SIGINT pin, the strings; the checkpoint card; I4 the Windows evidence recipe | rigor and a security sitting |
| 3. Command permissions backend | B4 the grants store and key; B5 the engine seam (the request's argv and flag, the interactive miss asks, the exact-argv session cache, the mode table); B7 revoke and list; `relavium permissions` | rigor and a security sitting |
| 4. Command card and wiring | I3 the command card (argv rows, standing row, code-carrier and protected-path rows, the answers, the inspection lock); B6 `!` through the card, `run_command` and the new prompt in the default agent; the chat's `/permissions` | rigor and a security sitting |
| 5. The permissions sheet | [ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §2, §5: `revokeById` and the session withdraw-by-argv, the sheet reducer, view, frame and legend builder, the core export of the scrub, the typed forms removed, both chat hosts, the references | D64 rigor + security sitting |
| 6. `Esc` out of the full view | [ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §4: the reducer row, the full view's answer row, the call list's and the unreadable-frame hints, the Home's routing, the references | D64 (the approval path) + security sitting |
| 7. Home entry points | [ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §3: the bare Home `/permissions`, a bare `relavium permissions` on a TTY, the ADR-0110 compatibility rows | per-milestone review |

Each step ends with a review round, its fixes, a second review round and its fixes (agents: Sonnet and Haiku, Opus for the security-critical rounds, never Fable; step 5 needed a third round). After step 7: the whole gate, the remaining reference documents and the register, then the PR: **PR #101 (`development`→`main`) was opened on 2026-11-21**, and the corrections its review caused are in [the section below](#pr-101-review-corrections--2026-11-21).

**Progress.**

- **Step 1 — Engine floor: done 2026-11-19** (`c059a16f`; two review rounds, the second fixed in `354daa20` and its follow-ups). Review round 1 (five reviewers: security and engine on Opus, CLI/config, documentation and tests on Sonnet) found no blocker or high finding; its verified findings were fixed in `fbd35b55` and `810aecb6` (the checkpoint hook is raced against abort and fails closed, a one-shot `agent run` keeps the engine bounds, the returned protected-path refusal is decided from the path text alone, the TOML deny hint, the loader message, and the docs). Round 2 (a fresh adversarial Opus pass on the cumulative diff, a repository regression sweep, documentation and test-adequacy reviews) found no blocker; its verified findings — a non-numeric limit that turned the round guard off, a stale pinned workload in the secrets mutation control, the hook being called with an already-aborted signal and being handed to compaction, and test gaps at the per-response boundary — were fixed and mutation-checked. The security review of step 1 ran as a separate Opus pass in each round. The whole gate (including the fs and secrets mutation controls, which pin anchors in files step 1 changed) runs once after step 4. **Not wired yet:** the checkpoint card (step 2); until then `checkpoint_tool_turns` is accepted and unused and every chat surface stops at `max_tool_turns` — the three places that say so ("Not yet wired") are removed in step 2.

- **Step 2 — Interrupt keymap and checkpoint card: implemented 2026-11-19; rounds 1 and 2 done.** `dff6ccb7` (the keymap module, reject-first in the store, `Esc` closing a box before it stops, the legends), `066c8b64` (the keymap wired into the standalone chat and the Home controller, the checkpoint card and its host wiring through `AskUserPort` and the session host, the legacy approval prompt and the reason-draft path deleted behind a characterization test, the `ask_user` chord refusal, the plain and `--json` first-SIGINT pins), `c72185e4` (the documents), and the test follow-ups. Mutation checks on the new logic (reject-first, the checkpoint dwell and visibility guards, the stop result, the abort-or-not routing in both hosts, the disarm rule, the window boundary, the draft rule, `Esc` in the own-answer field, the interval threading) each fail the tests that name them. Review round 1 (five reviewers: security on Opus; keymap correctness, checkpoint and hook, documentation and test adequacy on Sonnet) found one **high**, which the security reviewer demonstrated against the built registry: reject-first did not reach the record, because the surface signals the abort in the same synchronous stack as the rejection and the registry's outer catch then recorded the call as cancelled ("outcome unknown"). It is fixed in `packages/core/src/tools/registry.ts` (a decided `user_rejected` with no effect and no replay stays a denial), pinned by a registry test and an end-to-end session-host test through the real store and session, and mutation-checked in both. The other verified findings were fixed: the live view now says `stopped at a checkpoint after N tool rounds` (ADR-0136 §2 had it and no code did), the one-overlay guard holds in both directions, the Home host disarms on any key and on a paste (one exported routing function the controller tests share), the full view's search state names its own keys, the checkpoint card gets the mouse gate, the dead `formatApprovalTarget` and stale comments are gone, the single Ctrl+C matcher is shared, hollow or missing tests were added (the dwell re-acknowledgement guard, the quiet gap, exact elapsed time with the wait excluded, no timeout, `!` commands and every overlay row, the Home host's card routing, the latch, a paste), and the documents were corrected (a stale "Ctrl-C is `/cancel`" sentence, the runbook's flag, ADR amendment notes). Review round 2 (a fresh Opus security pass, a Sonnet correctness and regression pass, a Sonnet tests-and-documentation pass) found no blocker, high or medium; its verified lows were fixed: a sealed store now cancels an open approval instead of rejecting it, the registry exception gained a `dispatchStarted` guard with boundary tests (journaled-tool refusal, wiring-fault refusal, refusal from inside the tool, a rejected saved delivery), a Ctrl+C that clears a draft drops a pending `@` read, a running turn acknowledges the first Ctrl+C, the `ask_user` chord refusal covers homoglyph `+` chords, the checkpoint hook is pinned on every command-level build path, vacuous or tautological test assertions were replaced, and the remaining stale text was corrected. Accepted and recorded in ADR-0115's notes: a held `Ctrl+C` counts as two presses. **Open from this step:** the Windows manual evidence of ADR-0115 §5 ([runbook](../../runbooks/windows-interrupt-evidence.md)), the maintainer's ruling on the held-key residual, and the repository-wide anchor rot, the last two in the [register](../deferred-tasks.md#mvp-4-step-2-follow-ups-2026-11-19).

- **Step 3 — Command permissions backend: implemented 2026-11-19; review rounds 1 and 2 done and fixed.** `e2fcd46d` (the engine seam: with an approval regime an allowlist miss reaches the host hook as a request carrying the frozen `argv` and `commandAdmitted`, without one it still throws), `cffb66b4` and `fba942e0` (the grant store: keyed digests in an append-only operator file, a keychain key generated on the first write, fail-closed fold, the 64/1,024/8,192/2 MiB bounds, labels only for a bare `PATH`-resolving program name), `8b5b6252` (the command rows of the mode table, the exact-argv session cache and the remembered grants in the hook) and `23168c5b` (`relavium permissions list` and `revoke <number>|--all`, `list` with no key yet reporting an empty list rather than a keychain fault, `revokeAll` telling "nothing to remove" from "could not remove", and one `commandGrantRoot` function shared by the chat and the command). The reference is [command-permissions.md](../../reference/cli/command-permissions.md); ADR-0118 carries a step 3 implementation note. What is deliberately **not** in step 3: the command card, `Session` and `Remember` as answers, `run_command` in the default agent's grant and the chat's `/permissions` (step 4), so until then nothing writes a grant and a `!` command (or an authored agent's call) outside the allowlist shows the generic approval card. **Review round 1** (a security sitting on Opus; correctness, test-adequacy and documentation-truth reviews on Sonnet) found no blocker or high finding that held up; its verified findings were fixed: revocation made order-independent and two records for one argv made one grant (a concurrent double-remember had left a command approved after its revoke), the store read as a regular file only (a FIFO had blocked the approval hook, a symlink was followed on read), the per-root and total bounds enforced on read, a revoke at the line bound refused instead of corrupting the file, the time field validated as an ISO instant (a hand-edited time had put a row into the listing), `realpath.native` for the root, `canRemember` checking writability, the `auto` mode asking for a command request that carries no argv, the session answer refusing a blank preview, the allowlist skip tied to the `process` classification, `openCommandGrants` no longer re-reading config, `revoke --all` independent of the keychain and the project root, the confirmation naming what was revoked, and the stale sentences found in round 1 in `security-review.md`, `config-spec.md`, `tool-registry.md`, `agent-session-spec.md`, `chat-session.md` and six code comments. The test gaps it named were closed (the exact line, size, per-root and total bounds, the unwritable revoke, the real lazy and dispatch routes, the frozen argv, the hybrid-tool classification), and a mutation sweep over the new logic left no survivor that is not an equivalent mutant. **Review round 2** (new reviewers: a security sitting on Opus, correctness-and-tests and documentation-truth on Sonnet) found no blocker or high finding that held up and one medium: a revoked grant could be replayed under a new `id` (and an older copy of the file restored after `revoke --all` came back), because a grant record was not bound to its `id`. Fixed with a MAC over every field of a grant record under the installation key (a record not made with the key is ignored), `revoke --all` also deleting the key, and the documentation saying plainly that tombstones are unauthenticated and a same-user process can delete one. Its other verified findings were fixed too: the write path now opens without following a link or blocking and checks the descriptor (a FIFO or link swapped in after the read), a symlink is refused on every platform by an `lstat`, exactly the bytes `fstat` reported are read, a path that cannot be inspected is no longer read as an empty store (so `--all` cannot claim "nothing to remove" over a file it could not see), `remember` reads the file before it generates the key, each distinct failure is reported once, the tombstone byte reserve is its real size, and the stale statements it found (`built-in-tools.md`, the tutorial, `agent-sessions.md`, the `[redacted]` preview bound, the headless-regime wording, `command-permissions.md` cells and eight code comments). The test gaps it named were closed, including a non-hanging FIFO test and a known-answer layout of the digests and the MAC. A mutation sweep over the round 2 changes (24 mutants) left four survivors: two were test gaps and are closed (the `.native` canonicalization and the store's own `revokeAll` forgetting the key), and two are equivalent (the read buffer's size, which the read loop makes irrelevant, and twins keyed by root and grant, since a grant digest already binds its root).

- **Step 4 — Command card and wiring: implemented 2026-11-19; review rounds 1 and 2 done and fixed.** `run_command` gets a real approval preview (the whole command as one quoted line as the target, one row per argument; the event and in-process previews use the same quoted line), `apps/cli/src/chat/command-facts.ts` (the closed code-carrier table, the lexical protected-path check, the standing and the answers a card offers), the hook's facts and offers with *Remember* writing the grant and then behaving as *Session*, `Ctrl+O` then Enter as a second two-step answer behind the same guards in the review model, store, card chrome and full view, the standing / directory / warning rows on the card and its full view, `run_command` in the default grant with a rewritten prompt, the `!` escape's allowlist hint retired, and `/permissions` (list, `--revoke`, `--session`). The card is the existing reviewed approval card extended, not a second card; a command too long for the title rows is a shortened target, so the existing lock covers it. The contract is [command-permissions.md](../../reference/cli/command-permissions.md#the-command-card); ADR-0118 and ADR-0129 carry implementation notes, and [extension-api.md](../../reference/vscode/extension-api.md) now says a consumer appends the quoted line, not a joined string. **Review round 1** (security, UX, correctness and test-adequacy, and documentation-truth reviews; every finding verified against the code before it was fixed) changed the contract in these ways, recorded in ADR-0118's step 4 note: a command's rows are bare values so a realistic command keeps all three answers at 80×24; every masked span of a command must be revealed; the protected-path check reads the text after the first `=` of any argument and the program name ignores Windows spellings; *Remember* is not offered for an already pre-approved command; a Remember's session approval is linked to its grant; a blocked card says why; `/permissions` reports a typo or a second number instead of guessing. The tests that could not fail (blocked-card Enter legs, a headless advertisement check, a hollow wait) were rewritten and the new host tests cover the full view, long commands, credential masks and escapes in both hosts; the mutation of the blocked card's refusal layers is an accepted equivalent (three independent layers refuse it). Windows delivery of `Ctrl+O` is manual evidence still owed ([the runbook](../../runbooks/windows-interrupt-evidence.md), row 13).

  **Review round 2** (a security sitting on Opus; correctness, test-adequacy, documentation-truth and UX reviews on Sonnet; every claim verified before it was fixed) found one **high** and two rulings that needed the maintainer, answered on 2026-11-19. The high, from the security sitting: a cloned repository's `[chat]` allowlist pre-approved any command for `auto`, and with `run_command` now in the zero-config agent a prompt-injected agent could run `npm install` or `npx` unasked; the maintainer ruled that **in `auto` only the operator's own pre-approval (a remembered grant or a session approval) skips the card**, and that **a remembered command asks once after the session has approved a file write**. *(Replaced 2026-11-21 by [ADR-0138](../../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) after the PR #101 review: the write is recorded per project, so the grant asks again in every chat until renewed, not once and not only in this session.)* The other verified findings were fixed: the event preview lost its secret masks when the line was quoted (an element-wise scrub with the joined line as the oracle, pinned by a superset test that fails on the old scrub); two core tests were red since round 1 (the CLI tests consume core's built `dist`, so they had stayed green); 144 unhandled rejections failed the whole CLI run with every test passing (the host fixture sealed the store with cards open); a refusal note took a row of the command and with it the Session and Remember answers at 80×24 (the card now has no identity row, one row for standing and directory, one row per warning, and a reserved note row, so six elements fit with every answer); the not-shown warning contradicted the offers; the blocked card's refusal reached the model as the person's words (now a `mode` refusal); an abort during a Remember left a silent grant (now an abort guard and an honest notice); a revoke missed the session approvals of a twin record and said "it asks again" where the project grant still covered the command; the code-carrier and protected-path tables read versions, option clusters, `HEAD:.env`, `-d@.env` and drive-relative names; the test legs that could not fail (a chord with no confirming Enter) now send it. The unmatched lows are in [deferred-tasks.md](../deferred-tasks.md). The pinned test inventories moved (usage-coverage 487 → 493, the secrets controls' `chat.test.ts` 165 → 171; two of the six predate step 4). The whole local gate then passed every step except those pins, which the gate itself found.

- **Step 5 — The permissions sheet ([ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §2): implemented 2026-11-20; three review rounds done and fixed; the withdraw action made visible 2026-11-21.** The chat's `/permissions` is a docked, keyboard-owning sheet (standalone chat and in-Home chat); a permission is withdrawn by identity (grant `id`; session argv), `d`/`Delete`/`Backspace` then `Enter`, with a clock like the card's; the typed `--revoke` forms are removed. `revokeById`, the session withdraw-by-argv, the core's `scrubbedCommandDisplay`, a pure sheet module, the shared frame (`sheet-frame.ts`) and legend builder, the references and the Windows runbook row 14. **Round 1** (a security sitting on Opus; correctness and test adequacy, and UX and documentation truth, on Sonnet; every claim probed) found one **medium** — keys typed ahead after `/permissions` and `Enter` could withdraw the first row, which the ADR's "two steps" reasoning had not covered (now timed, and a modified `Enter` no longer confirms) — and a run of lows: `Enter` live after a shrink below the floor, `sanitizeInline` deleting what the sheet should show, answers that read a stale "remembered" link, markers that counted lines, a heading alone above `▼`, a wide-character overshoot, an unbounded megabyte row, a missing card-wins close in the Home, unguarded `load`, and the revoke subcommand still naming the removed form. A mutation sweep (45 mutants) found hollow `waitFor` assertions in the first host tests (it never throws) and an unreachable window loop; all mutants are now killed. **Round 2** (a new complete round; a security sitting on Opus, correctness and test adequacy, and UX and documentation truth; every claim probed) found two **mediums** and lows: a typed line at human pace still withdrew (28–44 % of a slow typist's lines ending in `d`; the gap-based clock was the wrong tool, the rule is now "once anything but navigation was typed, `d` arms nothing until an arrow key", with 4,000 random typed streams and a real-time mounted test), and a project withdrawal's answer that claimed a session approval remained when it was another command's (only the approvals the grant covered count); and the mode note and answers said less ran unasked than does (a session approval, which every *Remember* leaves, removes the card in every mode that asks; the step 4 *Remember* notice had the same flaw). Also: the window counts rows (no `▲ 0 more`, no lone heading, no cut sentence; a brute force over every shape), `d` says why it was refused, `Enter` has an upper window (10 s), a rejected typed form says where its job went. A 75-mutant sweep covers the new rules and the pins (all killed). **The polish (2026-11-21, the maintainer's report that the withdraw key was shown nowhere).** The action is now on the row it acts on (`[d] withdraw`, `[Enter] withdraw` while the question is up, the key in the danger or attention colour), the row under the list says what withdrawing the selected row will do before it is done, the legend brackets its keys as the card does, an answer carries `✓`/`✗` as well as a colour (the port returns `{ tone, text }`), the title is the opening rule, and a windowed list keeps one height. **Round 3** (a confirming, new and complete round: a security sitting on Opus, and correctness, test adequacy, UX and documentation truth) found no blocker, high or medium: four lows, fixed — a hasty `Enter` and a withdrawal left the typed flag set so the next `d` was refused, a window could start mid-sentence for nothing remembered and five approved (and the test that claimed otherwise asserted only below a `▲` that shape never draws; the rule is now checked on the first body line of every frame), fifteen surviving mutants pinned, and the documentation truth (the sample frame, this heading, `current.md`). The confirming `Enter` now waits 800 ms (the card's minimum), and no answer says `The chat asks about it again` (false in `plan`). Declined, in the deferred register with a trigger: a Home card that arrives while the sheet is open is dropped on the next key, not on arrival (the sheet opens only at an idle prompt, so none can). The [third implementation note](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) owns the detail.

- **Step 6 — `Esc` out of the full view ([ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §4): implemented 2026-11-21; two review rounds and two security sittings done and fixed (no blocker or high in either; round 1's one medium was in the documents, not the code).** On an approval's full view `Esc` returns to the card (the same state change as `[b]`): the call stays pending, nothing is answered, and no acknowledged frame is needed to leave (it grants nothing, and a person who cannot read the full view must still be able to step out of it without stopping the turn). The ladder is one level per press: search box or reason box, the full view, the card, then the press that stops; `Ctrl+C` is unchanged and stops from anywhere. After the step back the card must be seen again and the guards apply as after `[b]` (pinned in the host tests). Three legends changed together: the full view's second answer row (`[Ctrl+N] Deny   [b] Back to the card   Esc back   Ctrl+C stops the turn`), the unreadable-frame hint of the full view (`[Ctrl+N] denies · Esc back · Ctrl+C stops the turn.`; the card's is unchanged) and a case the ADR had not named: while a session-wide or remember question waits on the full view, the card's `Esc stops the turn` would be false there, so its second row reads `Any other key cancels · Esc back · Ctrl+C stops the turn` (a command's: `Enter confirms · any other key cancels · …`); `Esc` cancels the question and steps back, granting nothing. The ADR's third legend, the call list's hint under an approval, has no screen to apply to: an approval never shows the call list (it opens only for details), which the reducer test pins. The Home needed no new routing: the step back is a state change the store consumes, so it never reaches the controller (a `routeKeyThroughCards` test pins that a wrong mapping would end the turn silently). A 22-mutant sweep over the reducer, the three legends and the hint killed every mutant after one added assertion (the cursor reset). **Round 1** (a security sitting on Opus; correctness, test adequacy, UX and documentation truth on Sonnet; every claim probed in both hosts with a turn running) found no medium in the code and a documentation medium: the keymap reference and the home key table still said `Esc` stops the turn wherever nothing is left to close; also ADR-0137 §4's claim that `Esc` is a foreign key (neither it nor `[b]` is; the 300 ms quiet gap and the 400 ms dwell guard the answer), an untested `Esc`+`Meta` double tap, and the stop key `Ctrl+C` not drawn as a key. **Round 2** (new agents: an adversarial security sitting on Opus, and test, UX, documentation and sibling review on Sonnet, mutating through a module redirect) found eight lows and no medium: the first note over-stated "any other key only cancels" (`[b]`, `p` and `/` also do their own job; none grants), four test gaps (`Esc` is not a foreign key at 600 ms; a step back keeps `requiredTarget` and `inspected`; the `Ctrl+C` branch of `keyLabelParts`; the Remember question on a command's full view), a hint that offered `[v]` on the full view (older than this step) and four stale siblings (the security standard, the denial runbook, the Stop row of the permissions reference, a store comment). About 40 more mutants over the reducer, legends, view and store were killed or shown equivalent. The Home still needed no routing.

- **Step 7 — The Home entry points ([ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §3): implemented 2026-11-21; two review rounds done and fixed, each with an independent security sitting.** The bare Home's palette (and a pasted `/permissions` (or one typed with a leading space)) opens the same sheet over the Home with the project's list only; a bare `relavium permissions` on a terminal starts the Home with the sheet open and ends the run with exit 0 when it is closed. One fold function now serves the four hosts (the standalone chat, the in-Home chat, the bare Home, the command), so a faulting port and an unreadable reload are handled once; the Home controller no longer needs a chat for its sheet, and `driveHome` builds the Home's port over the real store. The command is routed in `run.ts` and not by a descriptor, so discovery, `list`, `revoke` and the non-terminal behaviour are byte-identical (commands.md carries the ADR-0110 rows for the bare form); it opens the Home rather than a new host, to reuse the terminal ownership the Home already has. Windows runbook row 16. **Round 1** (a security/correctness sitting on Opus; test, UX, documentation and sibling review on Sonnet; 59 mutants through a module redirect) found two mediums: a keyless Home opened the provider-setup card (and an environment-key consent card) over the sheet, and the Home's grant store cached the digest key for the life of the Home (every read and withdrawal now opens its own store); plus a seam test that did not pin the project root or home, the command flag outliving a close on a fault, more than one `--` counting as the bare form, and docs that said an unreadable store opens the Home with a notice and that a piped run reports a missing-subcommand error (it is the group's help on stderr, exit 2). **Round 2** (new agents: an adversarial security sitting on Opus; tests, UX, documentation and sibling review on Sonnet, 97 mutants through a module redirect) found one security medium and test gaps: the Home's sheet kept the project root from when the Home started, where a chat finds it again when it is built (a `.relavium/` that appears above the working directory changes the root: the Home now finds it on every read), the port precedence in a chat with both ports wired, the Home's `revokeById` wrapper, the `run.ts` stdout gate and wiring, and the palette's uniqueness; and lows: the inline renderer's last frame after the command was the Home's prompt (the closed state is no longer published on the way out), a split escape sequence ends a `relavium permissions` run (the step 6 behaviour; recorded), keychain reads on the Home's port are synchronous and one per action (recorded). The tier is per-milestone; both rounds ran a security sitting because the step reaches the grant store and the keychain from a new place.

**Carried to later steps** (found in step 1's review rounds; each is owned by the step that touches the code). The two step-2 items were answered in step 2: the budget governor refuses a continued turn loudly at its cap and a chat has no resumable allowance, and a checkpoint on a correction-only round is not worth code; both are in [ADR-0136's second implementation note](../../decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md#implementation-note--2026-11-19-mvp-4-step-2), and the three "Not yet wired" statements are gone.
- **Step 4 (done in step 4):** the approval preview and the `agent:approval_requested` event showed `run_command` as a space-joined string, so `["cat","a b"]` and `["cat","a","b"]` render alike; the command card puts `quoteCommandLine(argv)` into the preview (still redacted), and [extension-api.md](../../reference/vscode/extension-api.md)'s "Allow Always appends the command" must say a consumer appends the quoted line, not a joined string.

### PR #101 review corrections — 2026-11-21

[PR #101](https://github.com/HodeTech/Relavium/pull/101) (`development`→`main`, head `9c5985ac`, 210 files, 78 commits, opened 2026-11-21) was reviewed in three reports: **A** (a code and security review), **B** (a systematic review: 10 reviewers, then the author's own probes) and **C** (an adversarial pass with about 130 verified claims and a list of decisions). Each finding was checked against the code and the other documents before it was classified; the reports read documents and did not know the project's process, so some claims were wrong and are recorded as refuted. **The corrections are on `development`** (the commits `5d2ac9ab` to `2bc73222` and the `docs:` commits after it, `git log 9c5985ac..HEAD`). The register holds what stays open: [deferred-tasks.md, PR #101 review](../deferred-tasks.md#pr-101-review-2026-11-21--findings-answered-refuted-and-deferred). The reports' ids (M, L, B, H, K, S, U, T, V) are used below.

**Needs a human.**

1. **Windows, rows 1 to 16 of [the interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md), on real terminals** (Windows Terminal and the legacy console host). No row was ever run: step 2 listed the whole of ADR-0115 §5 as owed (rows 1 to 12) and rows 13 to 16 were added by steps 4 to 7 and also never run. CI runs the tests, not a person at a console. MVP-4's "final round" acceptance is **conditional** on these rows (A·M9, B·H10, C·V4b-03).
2. **A ruling on enforcing core coverage in CI (A·M10).** The `coverage` job measures `packages/core` and gates only `llm` and `mcp`.
3. **The turbo pin was KEPT by the maintainer on 2026-11-21 although it was not cooled (B·H8, C·K11).** turbo 2.11.13 was published 2026-11-18T15:28:52Z and committed in `d5693343` on 2026-11-19T09:16:16Z, 17 h 48 min later, inside the 72-hour window that [architectural-principles.md §9a](../../standards/architectural-principles.md#9a-dependency-bump-cooling-window) blocks. The 72-hour window ended 2026-11-21T15:28:52Z and the 14-day preference ends 2026-12-02. No reason for the original bump is recorded; the maintainer's decision to keep it, on 2026-11-21, is the recorded justification, and `pnpm-workspace.yaml` says so (its comment no longer calls the pin "cooled").
4. **Where the VS Code extension's *Allow Always* lives (C·K13).** The spec appended to a committed workflow, the exposure ADR-0118 rejected for the chat; it now records an open decision for the extension's phase and an ADR.
5. **Design rulings parked in the register:** the grants directory's mode (M1), a safe truncate-back for a torn append (H2, K8), scoping the keychain account by home (H15), counting approved process commands as writes (K2), a card warning for project-code runners (K4), the replayable mutation artifact, and moving the process logs out of ADR-0118 and ADR-0137 (V4a-06).
6. **The PR description** (a human edit): it says `Ctrl+C` stops everywhere (not during a keychain read), it says "one high" where this record lists two (steps 2 and 4), and its checklist is stale (C·V4b-04, V4b-05; B's "one high" contradiction).
7. **The increment's own review round** (a security sitting on Opus and a correctness review on Sonnet, 2026-11-21) found no blocker or high finding. Its lows that stay open are in [the register](../deferred-tasks.md#closed-by-the-pr-101-fix-increment-and-what-its-own-review-round-left-open); notably the card does not mirror the engine's mask-every-argument fallback for quote-heavy split secrets, and a clock set ahead keeps a grant fresh past a later write.

**Fixed (commit).**

| Finding | What changed | Commit |
|---|---|---|
| B1, K3: *Remember* was not offered for a listed command | *Remember* is offered for a listed command and for an outdated grant; the person's grant outranks the allowlist on the standing row | `5d2ac9ab` |
| S2, K1: the write marker was shorter than a session | A file write a chat applied is recorded per project (`~/.relavium/command-write-marks.json`); a remembered grant older than it asks again in `auto`, in every chat, until renewed; `revoke --all` removes the file | `5d2ac9ab`, [ADR-0138](../../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md); `4c049cdf` (a root at its grant bound can still renew) |
| H13: a grant skipped the card for an argument naming a protected path from the working directory | `auto` asks when an argument reaches a protected path from where the chat runs | `5d2ac9ab` |
| V2-01 (and B's "`revokeAll` key cache"): a *Remember* could write under a key another process had cleared | a *Remember* reads the keychain afresh | `5d2ac9ab` |
| H14: `permissions list` said "no remembered commands" when records were ignored | `list` says so on stderr (count, file, `revoke --all`); the chat's store already told it once. The Home's sheet store passes no `notify` and says nothing (open, in the register) | `5d2ac9ab` |
| The sheet's `auto` note | `Auto runs approved commands; remembered ones ask again after a file write.` | `5d2ac9ab` |
| S1: git's XDG user-global config was not write-protected (older than the PR, on `main`) | `~/.config/git/` is refused as a run of segments, like `.gitconfig` | `2a852e4e` |
| B4, H11: the card's masked copy and `/details` showed credentials the event preview masks, and the split-secret test skipped its assertion whenever the oracle leaked | the card, `c` and `/details` hide every span `secretShapedRanges` says the event hides; the test asserts unconditionally | `b092ec1a`, `120e13a6` |
| B5: a `!` command's frame sent the raw line to the model and the history | the frame's `cmd` is the scrubbed line; the process still runs the typed argv | `a7b2e4dc` |
| H9: a command card could open over an empty preview | refused in fixed words before any card opens | `4494245d`, `6b5caf86` |
| C1-1 / V6a-01: `as unknown as` in `chat-store.ts` (CLAUDE.md rule 1); a fractional round limit rounded up; `ToolActionPreview.command` JSDoc said "space-joined" | cast-free comparison; rounds down; JSDoc names the quoted line | `4494245d` |
| B2, B3, H3 to H7, H10 and the medium and low documents | the documents: ADR-0118, 0115, 0117, 0130, 0131, 0132, 0136, 0137 (amendments and a ledger), 0084, 0061; `config-spec.md`, `chat-session.md`, `home.md`, `command-permissions.md`, `commands.md`, `tool-registry.md`, `built-in-tools.md`, `extension-api.md`, `accessibility.md`, the tutorial, `apps/cli/README.md`, the glossary, `security-review.md`, `troubleshoot-tool-denials.md`, the Windows runbook, the status documents and the secrets-controls README counts (28 to 34 and 165 to 171, read from `tools/secrets-controls/mutations.mjs`) | the `docs:` commits after `2bc73222` |
| H8: the "Exact cooled pin" comment | the comment states what happened and the maintainer's decision | `pnpm-workspace.yaml` |
| M6 to M8, L28 to L31, the CI-status and date claims | MVP-4 has seven steps, all implemented on `development`; PR #101 opened 2026-11-21; the CI runs `44424575691`, `44424607930` and `44895457644` exist and passed; the stale "legacy approval prompt dead code" line, the step 5 and step 6 round counts, and the "last updated" dates | the `docs:` commits |
| B6, H1, H12, U1, U2, T1 (the tests and the two UX defects) | the *Remember* cancellation guards are tested and mutation-proved; the keychain fakes honour a locked `delete`; the backstop test runs in about 0.9 s; the Review tab shows each answer whole or says what it hides; an arrow key while a withdrawal is armed is not typing; the grapheme tests can fail | `7a1f8cfa`, `52dfff9c`, `38ce5ff1`, `ecd9aae5`, `d971dfc3`, `64787e66` |
| A secret split over two arguments stayed readable in the event preview (found by the test agent, confirmed by probe) | a joined-line mask that touches an argument the element-wise scrub left alone falls back to masking every argument after the program | `13325d6f` |
| Security sitting (medium): a write made while the keychain was unavailable was never recorded | recorded as one unauthenticated `unkeyed` time that outdates every older grant; the key is read afresh for every write; a rewrite keeps entries it cannot verify; `revoke --all` removes the marks last; *Remember* is not offered while the marks cannot be read; the stored note for a carried `!` command is scrubbed | `550b054e` |
| Correctness review: the outdated row in `ask`, a grant at the bound could not be renewed from the card, a refused renewal reported as remembered, a reset keychain told nothing on `list`, wording | `autoAsks`; `canRemember(argv)`; `remember` refuses over unreadable marks; `list` counts records ignored for lack of a key; a hook-plus-real-store test of six chats | `8c9ff6de` |
| SonarCloud's gate on the PR was red (`new_reliability_rating` C): one bug among 63 open findings | `answerRows` passed a two-parameter function straight to `.map` (S7727), fixed; three quadratic regexes in `programName` and `codeCarrier` (S8786; 100,000 characters took about 54 s) are a linear loop with a bound test that fails on the regex form; four tests with no `expect` of their own end on one (S2699); three generic matchers, one `\d`, three duplicate imports, one `??`. 47 smells were left on purpose ([register](../deferred-tasks.md#sonarcloud-gate-on-pr-101-2026-11-21)) | `9e77ff04` |

**Refuted (the claim was wrong, or the finding is not PR #101's).**

- **A·M3 and A·L7** (`..` is not normalized before `resolve()`): `namesProtectedPath` resolves each candidate against the working directory first (`isProtectedPath(resolve(cwd, candidate))`), the lexical arm of the write floor is documented as text-only, and the write path re-checks the canonical target after resolving.
- **A·M4, A·M5 and A·L17** (the macOS `dlsym` and `transmute`, the Windows `is_unlinked`): `apps/cli/native/fs-metadata/src/` is not in `git diff 1e71f652..9c5985ac`; they are PR #100 / `main` code (owners: ADR-0125, ADR-0127 and ADR-0135). Kept in the register as pre-existing.
- **A's "908 files"**: the base was wrong; the PR is 210 files.
- **B's "the *Remember* toast says 'this chat will not ask again' before dispatch"**: the session approval is recorded when the person answers, and the notice is sent after the grant is written; a failed spawn does not un-approve the command, and the notice does not claim it ran.
- **C's refuted list** (its section 6): the `max_tool_turns` budget-quote document claim (the document was right, V4b-11); `relavium --no-color permissions` does open (V5-05); "the first-run test of the agent is weak" (the test is sensitive, V6b-13); a persistent approval by tool id does not happen (V1-10); the F5 function key adds no input (V6a-18).
- **Already true when checked:** A·L30 (the tokenizer's path is corrected in ADR-0118's 2026-11-19 implementation note; a pointer note was added) and A·L31 (every landing obligation of ADR-0136 was met; a note says so).

**Deferred (the register, one entry each).** A·M1, M2, M10, L1 to L3, L5, L6, L8 to L14, L18, L19, L21 to L27; B·H2, H15, the medium table's rows that are not document fixes, B's low list and its mutation-sweep evidence; C·K2, K4, K9 (rationale recorded), K10, K13, V6a-03, V6a-13, V1-06 (not verified here), the lows and tests, and the documents' leftovers. K5 (a grant is root-scoped, not bound to the working directory) and K7 (a Home draft is lost on the second `Ctrl+C`) are **documented, not deferred** ([command-permissions.md](../../reference/cli/command-permissions.md), [home.md](../../reference/cli/home.md), [ADR-0115](../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md)); K6 (a repository `[chat]` limit above the operator's base is a hard error naming the layer) is **kept**, and no compatibility path is needed (the product has no deployed users, [config-spec.md](../../reference/contracts/config-spec.md#chat-limits)); K12 (ADR-0137's in-place edits after acceptance) is answered by the ledger at the end of that ADR.

### PR #101 merge checkpoint (2026-11-21)

**Merged to `main`: MVP-4 is complete.** The maintainer merged [PR #101](https://github.com/HodeTech/Relavium/pull/101) on 2026-11-21 at 20:22:00Z (23:22 in the maintainer's time zone) as
`0a599a36e6ef9a39a216c9853ead41eab85e5b9e` (parents `1e71f652`, the PR #100 merge, and `9e77ff04`). Its Git tree, `cf7e28d6825ecc61a4bd83772c5faf3b350f28fa`, is identical to head
`9e77ff04`'s, so `development` was fast-forwarded to the merge commit and the two branches have the same content. The PR carried 106 non-merge commits (221 files, +26,408 −1,702 lines).
npm still serves `0.1.1`; the D59 release guard is unchanged.

What the PR carried:

- [x] **MVP-4's seven steps** ([implementation record](#mvp-4-implementation-record)): the engine floor (element-wise allowlist, the protected-path refusal returned to the model, four finite turn limits),
  the one interrupt keymap and the continue checkpoint, the command-grant store and `relavium permissions`, the command card and `!` through it, the `/permissions` sheet, `Esc` out of the full view
  and the Home entry points. Each step had two review rounds (three for step 5) and a security sitting where the D64 tier required one.
- [x] **The ADRs:** [0115](../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md), [0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) and
  [0136](../../decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md) (accepted 2026-11-19), [0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md)
  (2026-11-20) and [0138](../../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) (2026-11-21, written while answering the review).
- [x] **The review corrections** ([the section above](#pr-101-review-corrections--2026-11-21)): the per-project write marks, masking parity between the event and the card, the `~/.config/git/` write
  floor, the documents, and the fixes of the increment's own review round (a security sitting and a correctness review; one medium, fixed).
- [x] **The SonarCloud fix** (`9e77ff04`): one reliability bug and 15 small findings.

**Final-head evidence, and what it does not show.**

- CI run `44941661476` on `9e77ff04` ran 29 jobs and **all 29 succeeded** (created 19:34:30Z, last job done 20:05:21Z, so before the merge at 20:22:00Z), including the three required checks
  (`lint · typecheck · test`, `engine coverage floor (llm, mcp)`, `windows · db concurrency + filesystem + headless smoke`). The pull request showed 30 passing checks and two skipped reviewers.
  The full local gate (24 steps, coverage included, 31 minutes) passed on the same content before the push; an earlier gate run was voided because a test fix was made while it ran.
- SonarCloud's gate was **red on `60b65954`** (`new_reliability_rating` C, one S7727 bug) and **OK on `9e77ff04`** (reliability, security and maintainability A, duplication 1.5%, hotspots 100%), with
  no open bug or vulnerability. 47 code smells stay open on the pull request by decision (the [register](../deferred-tasks.md#sonarcloud-gate-on-pr-101-2026-11-21) lists them: 26 nested ternaries, 12
  cognitive-complexity findings, four S1940 that fail closed on `NaN` on purpose, and a few single items). **The analysis of the merge commit on `main` had not run when this was written**, and a
  status is per branch, so `main`'s gate can differ from the pull request's (see the note on `main`'s gate after earlier merges); the merge commit's own `push` run (`44945900314`) was still in progress.
- **The conditional acceptance stays conditional.** MVP-4's "final round" acceptance depends on rows 1 to 16 of [the interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md) being run by a
  person on Windows Terminal and the legacy console host; no row was ever run, and CI runs tests, not a console. Core coverage is still measured and not enforced (a maintainer ruling is parked), and
  the register's other open items from the review (the card's mask-every-argument fallback for quote-heavy split secrets, a clock set ahead keeping a grant fresh, nested-root and MCP writes not marked) are
  unchanged.

This checkpoint closes MVP-4's implementation, review, security and maintainer-merge gates except the Windows evidence above. Pending-gate wording ("opened", "under review", "implemented on `development`")
in the dated records above is historical and is superseded by this checkpoint. **MVP-8 (the Home as hub) is next** under [the existing execution order](../current.md#next-work--the-cli-mvp); its run-hosting
ADR ([ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) §10) is written and accepted before it starts. Phase 2.6, Phase 2.5.5 and milestone M3.5 remain open.

### Sonar cleanup before MVP-8 (2026-11-22)

The maintainer asked, before MVP-8 starts, for `main`'s SonarCloud state to be read, the false positives marked and the cleanup done; the scope question was answered "all of it, one increment" (a full review round and a separate security sitting, because the approval card, the permissions sheet, the grant store and the masking sit in the D64 tier).

- [x] **`main` is clean and its checks are green.** The merge commit's CI run (`44945900314`) finished **29 of 29 jobs successful**. SonarCloud's gate on `main` is OK (reliability, security, maintainability, coverage, duplication and hotspots all OK). The two things the [PR #101 merge checkpoint](#pr-101-merge-checkpoint-2026-11-21) said were still owed (the merge commit's Sonar analysis and its CI run) are therefore settled.
- [x] **149 false positives marked on `main`** (with the maintainer's token, each with a comment saying why): four S1940 that fail closed on `NaN` on purpose, 26 S2699 (a test that ends on a polling wait, which is a real assertion Sonar cannot see) and 119 S9382 (an `await` in a loop that is sequential on purpose). Open issues on `main`: 1,035 → 886. What is left is real style debt, owned by the register's backlog, not by this increment.
- [x] **The 38 smells PR #101's own lines introduced became named helpers, with no change of behaviour** (`c27a350c`: 13 files, +541 −300). The set was found by intersecting `main`'s open issues with the lines the PR added: S3358 nested ternary ×28, S3776 cognitive complexity ×7, S6479 index key ×2 and S6582 ×1. Seven functions were split (`foldPermissionsSheetKey`, `rowLine`, `bodyLines`, `readFold`, `askAboutCommand`, `permissionsRevokeCommand`, `secretShapedRanges`) into helpers of at most 11; every nested ternary became a named const or function; the two index keys use the existing `keyed` helper.
- [x] **Equivalence evidence (throwaway, kept in the session's scratch area, not in the repository).** Each refactored file was compared with its `0a599a36` copy by a seeded differential harness (the card, the sheet's key fold and rows, the grant store's read fold over generated and torn files, the masking ranges), by a per-file comparison of every string literal, and by a mutation sweep over the new helpers (a harness whose mutants survived was widened until they died). A small AST counter measured nested ternaries and cognitive complexity; it matches Sonar on two functions and over-counts on others, so it was read as a delta.
- [x] **Four independent reviews, none found a defect.** Render equivalence; stores, chat-mode and masking equivalence (it confirmed one deliberate, stricter-only difference: a program name with a line break after a colon is now cut at the colon in `programName`, so it can only add a code-carrier classification); the **security sitting** (Opus: nothing found on the approval, grant and masking paths; it also showed by 1.38 million argv checks that `9e77ff04`'s `stripTrailing` can only add classifications, never remove one); and a test-adequacy review that ran about 200 mutants against the new helpers.
- [x] **The adequacy review's findings, closed by permanent tests.** It found helpers whose words or branches no test pinned: `documentCache` (the one high: every test preview was unfrozen, so the cache was bypassed, and a collision between the strict and the command cache would have shown Allow with no mask required), `commandRowsOfferNote`, `cardTitleRows`, `reviewUnavailableText` and its call-site arguments, `rowLine`'s armed flag, `rowSpans`'s narrow-row guard, `rowTarget`, `homeHint`, `idleHint`, the two unreadable-file reasons, and the denial of an ordinary call whose review cannot be drawn. Each has a test now and each test was run against the mutants the review named (all died; two mutants of the denial answer are pinned by the host file, not the store file). `cardTitleRows`, `reviewUnavailableText` and `idleHint` are exported for those tests, as `keyTone` already was. Two stale doc comments and one return type were corrected.
- [x] **The full local gate passed on the final tree** (`pnpm gate`, 33 minutes, every step including the three mutation families and the coverage run; the tree was not touched while it ran). The run is local; CI has not seen these commits yet.
- [ ] **Not verifiable yet:** SonarCloud analyses `main` and pull requests, not `development`, so the 38 clearing cannot be read from Sonar until the next merge; the review's own count (the 38 sites gone, no new smell of the same rules, ESLint clean on the 12 files) stands in for it.
- [ ] **Left open on purpose** (the register lists them): `reduceToolReviewKey` (S107, eight parameters), the complexity of `ToolReviewHost` and of `session-view-model.ts` and `chat-projection.ts` (older than PR #101), `modeDecision`, the sequential `await` in `agent-turn.ts`, and the two `command-grants.ts` S1940 sites (fail closed on `NaN`; marked false positive on `main`, they need a `NOSONAR` with a comment if the pull-request status is ever to be clean).
- **A process lesson.** A review agent's in-place mutation run on the shared tree was stopped once and left a mutated `tool-review-card.ts` behind; `git status` after the agent finished caught it and it was restored. Mutation runs by agents belong in a copy of the tree, or must be followed by a `git status` and a diff against the commit.

### MVP-8 pre-flight review and plan (2026-11-22)

MVP-8 (the Home as hub) is the largest remaining piece of the CLI MVP. Before any code, the maintainer asked for every document it rests on to be reviewed against the code, the actions taken, the ADRs written and approved, and the work planned with its UX, performance and security confirmed. Five read-only reports (the Home's code, the run, gate and resume path, the history data layer, the ADRs and references, the roadmap and the UX analysis) were produced from the source on `development` at `15b30d68`; every claim that decides something below was checked against the code or the document it cites.

#### What the review found

- **Answering a gate is hosting a run.** `relavium gate` resumes in a fresh process that becomes the host; a gate row in the Home is the same problem as "run a workflow". One run core and one resume core, shared by the shell and the Home, is the answer ([ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §1).
- **The shell's run core is welded to a process.** `driveRun` takes `WorkflowLifetime`, which claims the invocation's one signal custody; a session surface cannot publish the workflow health codes. The Home cannot reuse either as written.
- **The prompts are clack** (gate, budget, MCP consent, secrets) and own raw mode; the Home has one raw-mode owner and a rule that a secret stays out of React state. The cards must be native.
- **Four 2.6.H items were stale or unbuildable as written.** The final totals on `run:failed` and `run:cancelled`, the content-level workflow-identity guard and the chat persister's turn atomicity are done. `run_costs.model_id` is a foreign key to the model catalog and an event carries a raw provider string; the agent columns reference a table nothing writes. A store-level "skip a corrupt row" contradicts ADR-0074 §5 and ADR-0075. Per-node model and exact cost are already durable as `cost:attempt_settled` ([ADR-0076](../../decisions/0076-durable-per-attempt-realized-cost-ledger.md)), so they are **read-derived** and only the tool trace needs a new (optional, bounded) field.
- **Documents disagreed with each other and with the code.** The plan's `Ctrl+T` collides with the chat's reasoning toggle, `Ctrl+O` and `Ctrl+G` with the card chords; "click" and `[Run]` buttons contradict a keyboard-first, mouse-off landing; "Home + chat" collides with ADR-0122 §10; `current.md` said a hosted run "shows approval cards" with the ADR-0137 `Esc` ladder, which is wrong for an unattended workflow; "cancels … gated runs" in the MVP sentence has no mechanism; the permissions tab was to compose domain, MCP and egress sections whose stores do not exist yet.
- **Owed items MVP-8 must close or prove:** the stale-gate-card defect (a lease-path fix, an owed medium, "before v0.2.0"), run-submission idempotency, the cross-process gate-resolve window (closed by the lease and the compare-and-append guard; MVP-8 proves it with a two-process test), the bound-agent read-only view, the Home's layout budget and small-terminal hint.
- **The Home controller** has grown by a field and about six reset sites per overlay. The decomposition (paused Wave 3 row 14b) stays paused (D65); MVP-8's new screens go through **one** `screen` slot instead, and the six existing overlays are untouched ([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §1).

#### Actions taken on 2026-11-22

- [x] The register: the content-level identity guard and the persister atomicity entries struck with their evidence; the gate-resolve entry re-scoped (a test, not an index); the run-submission idempotency entry rescheduled to step 3 ([deferred-tasks.md](../deferred-tasks.md)).
- [x] [`current.md`](../current.md): the MVP sentence's "cancels … gated runs" reading, the MVP-8 scope and the corrected carry-in sentence about approval cards.
- [x] ADR row 6 is [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md); the run-hosting ADR, which the table did not track, is row 6b, [ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md). Both are **Accepted** by the maintainer on 2026-11-22, after the review recorded below.
- [ ] To do with each step: the code-comment drift the reports found (`home-controller.ts` says only `/exit` applies in the Home, its test says the set is `[exit, doctor]`; the `home-store.ts` gate-deadline comment), the dated notes on the amended ADRs (written when the two ADRs are accepted), and the reference sections each ADR lists under *Landing obligations*.

#### Maintainer rulings of 2026-11-22

1. A hosted leg lives in the background: `Esc` leaves its view and the leg keeps running; one executing leg at a time; a pause hands off (the lease is released and the answer starts a fresh leg).
2. `Ctrl+C` on a running leg takes two presses (the first arms, the second cancels); a cancelled run cannot be resumed.
3. A run parked at a gate has no cancel in MVP-8; `current.md` is reworded.
4. Pins, the durable tool trace, the `/import` form and the `models pricing` form are **in** MVP-8.

#### The review of the drafts and its dispositions (2026-11-22)

Two independent reviews of the drafts were checked against the code and the cited documents before anything was changed. What was **confirmed and fixed**: the amendment notes were described as written when they did not exist (they are written on acceptance, and both ADRs stay Proposed until the maintainer accepts them); the consent card's `Esc` and `Ctrl+C` contradicted the card rule (it is now a start card, refusal by default, outside the run view); the run view's `Ctrl+C` contradicted the overlay rule (two presses while a leg executes, one press when none does); `PRAGMA data_version` does not see the same connection's writes (checked in SQLite), so the poll and the strip also use the in-process generation; `driveRun`'s dependency on the terminal and the lifetime is enumerated in full, which the first draft did not do; the stale-card race remains on the shell's inline card, which the same lease change fixes; the lease rule of ADR-0079 §4 applies to every re-pause; the tail cursor advances over skipped rows; `listRuns` selects every column, so new summary reads with a plan test replace the list-read claim; `agent:tool_call` has no call id, so `toolActivity` pairs first-in-first-out and is content-free; node cost falls back to the boundary and reports `not recorded` rather than `0`; a workflow pin is keyed by project and slug; the `/permissions` entry points each follow one rule; the `models pricing` form is generated from the shell's own field table; the import, export and pricing cores are split into prepare and commit; the overdue gate, the secret field and the launch form have stated interrupt behaviour; the alternatives section is written; the secret-input premise was wrong (the shell takes secrets from stdin) and is corrected. **Partly right:** a media-only park has no CLI answer, but the engine accepts a resume with neither a gate nor a decision, so step 2 wires and tests it, with a stated fallback. **Decided:** a chat and a leg may run together, each with its own budget ledger, and one screen is in front. No finding was dropped.

#### The plan: five steps

The scope is split only where the work changes kind or review focus; each step ends with its own commit, a first aggressive multi-dimension review round (correctness, UX and accessibility at 80×24 / inline / colour off, performance and bounds, security, test adequacy by mutation, documents against code), the verified findings fixed and committed, a second round with new reviewers, and its fixes. Review agents are `sonnet` or `haiku`; the separate D64 security sittings are `opus`; none is `fable`. A review agent that mutates code works in a copy of the tree, and `git status` is read after it finishes.

| Step | What it builds | Packages | Tier |
|---|---|---|---|
| **1. The durable record and its reads** | Migration `0022` (`run_pins`, `idx_runs_project_created`) with schema, snapshot and upgrade test; the keyset page, the event tail, the lease read, the step detail and the widened projections; the pins store; `toolActivity` (schema, core aggregator, controls, reference; content-free); the `applyDerived` guard; the pure run, node and active view-models; `logs --follow` and `--failed`; batched `gate list` and `status` reads | `db`, `shared`, `core`, `cli`, docs | D64 + security sitting (new persisted content, migration) |
| **2. One run core for two hosts, and the lease-path fix** | The stale-gate-card fix (ownership loss after a refused guarded append, a duplicate-sequence refusal in the in-memory store, a two-engine SQLite test); the two-process gate-resolve test; `prepareRun` and `resumeRun`; `RunLifetime` and `HostedRunLifetime`; `driveRun` generalised; the prompts as ports; byte-identity proof of `run`, `gate` and `budget resume` (stdout, stderr, `--json`, exit code) | `core`, `cli` | D64 + security sitting (lease and resume path) |
| **3. The Home hosts a run** | The `screen` slot; `/run` (a picker of the project's workflows) and the launch form (inputs, masked secrets, confirmation, MCP consent); the native gate, budget, consent and secret cards with their guards; the run view over `RunApp`, the disposition card and the strip row; single-flight start; notices; the interrupt rows with their table test, the exit guard, the teardown order, the owner and the exit observation; Windows runbook rows 17 and up | `cli` | D64 + security sitting (approval, consent, secrets, lease, signals) |
| **4. The browsers** | The tab host; `/workflows` Defined, Active, History, run detail and node detail with paging, the poll, pins and the export card; the permissions tab over the sheet refactored into body and chrome | `cli` | D64 + security sitting (a new sink for stored content) |
| **5. The rest of the hub** | The actionable strip with its idle refresh and the budget rows; `/agents` Defined and Sessions, the agent detail, chat with an agent; `/agent`; `/help` and the typed-slash fix; the `/import` and `models pricing` forms | `cli`, docs | D64 + security sitting (agent binding, two writes) |

After step 5: the reference documents, the accessibility paragraph, the runbook rows, the phase and `current.md` records, the full `pnpm gate`, and the pull request for the maintainer's review.

#### UX, performance and security confirmed before building

- **UX.** Keyboard-first; one tab grammar (`Tab`, `←` `→`, `Enter`, `Esc`, `Ctrl+C`), no key that collides with a card chord or the chat's toggles; every screen on the shared frame so it renders the same inline and full-screen; 80×24 with a stated row budget; glyph and word for every state; a card never takes the keyboard from another screen; leaving a run never cancels it by accident (`Esc` leaves, two presses cancel, exiting the Home asks); a typed `/word` at the Home never starts a chat.
- **Performance.** Every read is indexed, bounded and keyset-paged; a list read never selects a blob; at most three pages cached; the Active poll is 1.5 s, coalesced, generation-guarded, and re-reads when the Home's own generation or `PRAGMA data_version` has moved (the latter does not change for writes through the same connection, so the leg's own writes bump the generation); the strip tick is 5 s under the same guard; coverage-qualified costs are fetched for the rows on screen and cached per terminal run; new plans join the perf-budget test; the run's event reader never blocks on the paint.
- **Security.** Sanitize floor on every stored string; the bounded, scrubbed output renderer for node output; `toolActivity` is content-free (a tool's id, its outcome and its duration); native cards answer only on chords, never on a paste, behind the ADR-0129 guards and a painted-and-measured frame; the budget card shows the frozen allowance from its structured field; masked fields stay out of React state; a workflow stays unattended (no card, no remembered grant, no `--allow-fs-root`); a run is actionable only in its own workspace; the owner registers before work is admitted and the Home's database closes last; the lease-path fix has a two-engine test.

#### What stays open on purpose

Several concurrent legs, a detached child process, a warm engine across answers and cross-process cancel (each its own ADR; ADR-0139 §8); cancelling a parked run (ruling 3); the child-session tree (2.6.N); the permissions tab's network, MCP and egress sections (MVP-7, MVP-9); the full cheat sheet of 2.6.E (Wave 6); themes (2.6.L); session budget pause (a session concern); the Windows evidence rows 1 to 16 and the new rows, collected by hand at MVP-10 with the owed ones.

### MVP-8 step 1 implementation record (2026-11-22)

**What step 1 delivers** (the durable record and its reads; [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §§2, 4, 5, 7):

- **Migration `0022`** (`packages/db`): the `run_pins` table (kind, project root, ref, pinned-at; the composite key; a CHECK on kind) and the partial index `idx_runs_project_created` on `runs(project_root, created_at DESC, id DESC) WHERE deleted_at IS NULL`. Additive and hand-checked: one CREATE TABLE, one CREATE INDEX, no rebuild.
- **Reads** (`packages/db`): `listRunSummaries` (a keyset page, refused above 200), `loadRunDetail`, `listStepSummaries`, `loadStepDetail`, `loadRunEventsAfter` (a tail whose cursor advances over rows a newer binary wrote; capped at 1000), `loadRunLeases` (primary key, capped at 200 ids), `loadLatestRunPerWorkflowInProject` (summary columns only). Documents are size-gated in SQL: above one MiB the record carries the byte length and no text, and `inputJson` is no longer read.
- **Pins** (`createRunPinStore`): a 50-row cap checked inside `BEGIN IMMEDIATE`; the write refuses control, bidi and format characters and lone surrogates, allowing only the zero-width joiners U+200C and U+200D; unpin matches the exact stored key.
- **`toolActivity`** (`packages/shared`, `packages/core`): an optional, content-free field on `node:completed` and `node:failed`, always written (an empty array when a node made no tool call), with a required `resultRecorded` flag that separates a refusal, a failed dispatch that ran and was measured, and an unpaired call. Every call is recorded when it starts, through a hook, so a call cut by a deadline is shown. The duration is the engine clock around the registry dispatch; no duration is guessed. A tool id the registry does not know is recorded as `unknown_tool`, and the stored id is bounded to 128 characters of a fixed set.
- **`logs --failed` and `logs --follow`** (`apps/cli`): the failure view, and the live tail with its stop rules, one NDJSON line per event under `--json`, and notes on stderr. `--follow` ends at a terminal state, at a gate park, or when the run has no live owner (judged one full lease TTL after expiry, and only for a run older than one TTL).
- **Pure view models** (`apps/cli/src/history`): the run detail, the node detail (with a bounded, masked output preview), the Active tab's classes and the History rows. They are not drawn yet; their first consumer is step 3 and step 4.

**Review and proof.** Three full rounds of independent review, each over the whole step, with the findings verified against the code, fixed, and every new guard proven by a deliberate mutation that the tests kill. Round 1 found a duration that measured nothing and a model-chosen tool id stored verbatim (both high, both fixed), and an unbounded output preview and a project overlay that read every column (fixed). Round 2 found the failed-versus-unpaired confusion, a call lost at a deadline, the token rule and the follow's last event (fixed). Round 3 found medium findings in the user-facing wording (an unpaired call worded as if the node ended first; skipped and unfinished rows shown as not recorded) and in test coverage (mutants that survived), and lows (all fixed). No round found a blocker. Because round 3 found mediums, the bar of the increment rules (one new complete round with no blocker, high or medium finding) is **not yet met**: a clean round four on the cumulative change is owed after the security sitting, and it is run before this step is closed. Test suites at the end of the step: `packages/shared` 1,642, `packages/core` 5,746, `packages/db` 1,240, `apps/cli` 10,731 (13 skipped); typecheck and lint are clean in each. A separate security sitting (opus) runs on the cumulative change; its result is recorded below.

**Deliberate deviations from the plan text** (recorded so they are not silent):

- The plan's "batched `gate list` and `status` reads" are **not** in step 1. Their per-run isolation is what the reads must keep, and `gate list` is re-hosted in step 3; they move there.
- The plan's "wire-conformance, budget-replay and usage-coverage controls change together" is verified as not needed: no file under `tools/` names `toolActivity`, and the engine's anchors still match. The full gate is the final confirmation.
- The timeline's "Scheduled (derived)" row is not shown: no such event exists, so the timeline lists only the node's durable lifecycle events.
- Sessions (`AgentSession`) do not supply the elapsed clock, so a session's tool results carry no duration. The trace is a workflow-node record in step 1.
- A run whose owner is an older binary with no lease is judged owner-less by `--follow` and stalled by the Active tab after its TTL. The follow's rule is in the reference (`commands.md`); the Active tab's stalled rule is in [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) (its round-three note) and in the Active model's code.
- The output preview is a floor. Step 3 must replace it with the final summary's masking core, which step 1 exports (`namesCredential`, `maskedAsMember`), and that replacement is the step-3 obligation below.

**Open obligations carried into step 3 and step 4** (each is a plan item, not a finding left behind):

- Step 3 fills the Active tab's pending-gate map for this project's paused runs (`classifyActiveRuns` takes it; until it is filled no paused row is actionable, and a missing run reads as `gate state not read`).
- The Home's pinned-run set comes from `listPins({ kind: 'run' })` only, so a workflow pin whose slug equals a run id cannot mark that run pinned.
- A project root is canonicalised (realpath) before it is pinned or compared; the store does not canonicalise, so two spellings of one directory are two pins until the caller does.
- The Active source set can exceed 200 run ids; the caller chunks `loadRunLeases`, which refuses more.
- Every caller of `listRunSummaries` stays at or under 200.
- The output preview's masking is the final summary's core, once step 3 calls it.
- A fatal tool failure in a workflow node is shown as `no result recorded`, which is accepted and stated: the failure ended the node.

**The security sitting (opus, separate, D64).** Run on the cumulative change `d598cffa..e93bb9c0`, read-only with throwaway probes that were deleted. Verdict: no blocker, no high, no medium. Two lows, both fixed in `cd80e962`: an unpin refused its own listed key when the row was over-length (a foreign row could hold a pin slot for good); and the scrub of a long value relied on a caller gate that no caller had (now a fixed refusal above the bound, so no cut happens before the scrub). The sitting also checked the persistence (`run_pins`, `toolActivity`: no secret-shaped byte, no model-chosen string), the display surfaces, the size gates, the cuts at the window boundaries, the pin key and atomicity, the foreign-row refusal, the notices and the content-free claim. Two notes are for step 3, below.

**Obligations added by the sitting, for step 3** (the Home's pin wiring):

- A pinned workflow ref is looked up in the catalog and is never joined into a path. A crafted ref such as `../../other/.relavium/workflows/x` is accepted by the store, so the lookup, not the store, keeps it inert.
- Pinned refs and project roots are displayed through the sanitize floor, because `listPins` returns stored text as stored (an escape or a bidi character in a crafted ref reaches the terminal unless the view cleans it).

**Round four is owed before the step closes.** The bar requires one new complete cumulative round with no blocker, high or medium finding; round three had mediums, all fixed. Round four is run on the cumulative change, then the full local gate.

**Round four (2026-11-22, four independent reviewers on the cumulative change).** Correctness, security, CLI behaviour and text, and tests with docs. No blocker and no high. Two mediums, both fixed: a scrub-bound test that could not fail (it now expects the fixed refusal, and its mutants are killed), and two stale unpin texts that the code no longer matched (corrected in the code comments and the reference). The round also found lows, fixed or entered in the [deferred register](../deferred-tasks.md#mvp-8-step-1-review-2026-11-22--the-lows-left-open-on-purpose): a re-dispatched node listed its first attempt twice (fixed), a future timestamp read as now (fixed), the follow's lease rule was one millisecond looser than the Active tab's (aligned), the page scrubbed before it capped (fixed); the rest are recorded with their triggers. Round four is not yet clean, because it had mediums: **a fifth clean round on the cumulative change is owed** before the full local gate, and the step is not closed until it passes.

**Closed (2026-11-22).** Round five is clean: four independent reviewers found no blocker, no high and no medium; their lows were fixed in the commits that follow (`b60e97b5`, `51638cf6`) or entered in the register. The full local gate (`pnpm gate`) passed on `1f964360`, every step green, including the coverage run. Its first run had stopped on one pinned count: the usage-coverage cohort counts the step's 58 new `logs` cases, so the pin moved from 493 to 551 deliberately, with its reason in the README and the fixture following it. Step 1 is closed; step 2 (one run core for two hosts, and the stale-gate-card lease fix) is next.

### MVP-8 step 2 implementation record (2026-11-22)

**What step 2 delivers** (one run core for two hosts, and the lease fix the Home's gate cards need; [ADR-0079](../../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md)'s stale gate card amendment and [ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md)'s run lifetime):

- **A stale gate card ends fenced, not failed** (`packages/core`, `0494fad5`). A gate park deletes the lease row, so another process can decide the gate, move the log and hand the lease back, and the parked process's re-take then succeeds under a fresh fence. Until an acknowledged write lands under the re-take, a refused write whose durable head differs from the last sequence the process asked for at its park is ownership loss: no terminal, no outbox entry, the re-taken lease released by its exact fence, outcome `uncertain`, CLI exit `6`. A terminal is guarded against that head in the window, which covers Ctrl-C at a stale card. The in-memory reference store refuses a duplicate `(runId, seq)` as SQLite's unique index does. Before this step, a stale card's answer or Ctrl-C failed a healthy run.
- **One run core for two hosts** (`apps/cli`, `00827d82`). `prepareRun` and `resumeRun` are now the only path for `run`, `gate` and budget resume. The shell supplies the prompts, the MCP connector and the lifetime as ports; `WorkflowLifetime` implements the `RunLifetime` contract, and `RunResources` owns the MCP runtime and the history handle. Before the move, 48 characterization cases pinned stdout, stderr, exit codes, the order of side effects and the close counts; they passed unchanged after it.
- **The native proof** (`81449aab`). `apps/cli/src/engine/stale-gate-card.native.test.ts` runs the stale-card scenarios on the CLI's own host over real SQLite: each engine on its own `better-sqlite3` connection to one database file, in one process. A negative control re-creates the pre-fix classification at the store seam and covers the answer path only; the control's header says so.
- **Order pins, characterization and single use** (`c64164fc`, `82ebb99e`). Four check orders that no test pinned are now pinned: the unwired-tool refusal against admission, the key preflight before the MCP connect, and the human gate's decision-fit check before the secret read. Eight characterization cases cover a SIGINT during a gate resume, an MCP release that never settles on run and on gate, and `--allow-mcp-stdio` with a matching, a wrong and an absent digest. `RunResources` enforces single use: a second call to any of its methods throws a typed internal error whose message names only the slot.
- **Wiring pins follow the move** (`d0cd749c`). The effect-journal and effect-resume pins read the shared core's files.

**Deliberate changes that are not a pure refactor** (recorded so they are not silent):

- The lease fix changes outcomes in the park-reclaim race, as above: a stale card's answer and Ctrl-C no longer fail a run another process decided.
- A pre-run refusal in `run` (config, parse, admission, key preflight) now passes through the shared owner's catch and finally. Stdout, stderr and exit codes are unchanged, as the characterization shows; an internal failure publishes its finite exit a few microtasks earlier.
- `nativeProcessesForInvocation` is built after input parsing instead of before the first checkpoint. It is memoized and inert.
- `RunResources` refuses reuse. A second distinct close capture throws where the old code overwrote silently. No production path reuses one: each command builds one per run and releases it from one `finally`.

**Review and proof.**

- **Round one** (the core fix and the extraction): docs drift in ADR-0078 §2, ADR-0079 and the schema reference; no test for the head clearing on a failed write; four unpinned orders; characterization blind spots; `RunResources` single use unenforced; a register note still saying "uncommitted". Fixed in `aff830ec`, `c64164fc` and `31973ecb`, and every new guard was killed by a deliberate mutation.
- **Round two** (four read-only reviewers on `022e182d..c64164fc`, and the opus security sitting on the lease fence and the secret, consent and resume paths, D64): no blocker, high or critical finding. The sitting's verdict was PASS. The tests reviewer raised two mediums: the harness waited on a tick count around real file-system calls, which could flake under load (now a ten-second real-time deadline; 20 of 20 runs passed), and the native control accepted any throw (now it matches the first failing expectation). The behaviour reviewer found one undocumented low, recorded above.
- **Round three** (three read-only reviewers on the round-two fixes and the cumulative change): no blocker, high or medium. The nits were fixed: the re-take head is described as the last sequence asked for at its park, the register's line references point at the code, and the two hang cases get a timeout above their own wait. The park-head residual in the register is settled by reading: a failed non-terminal write fails the run before any park can persist, and no path clears that failure.
- **Claims checked against the code they describe**, not only read. The eight new characterization cases reproduce at `022e182d`, and the original 48 pass there unchanged. At `022e182d` the real native stale-card tests fail (answer and Ctrl-C), three of the six core stale-card scenarios fail (the three that pin the fix; the uncontended-path guards pass, as they should), and the in-memory duplicate test fails. So `81449aab`'s message, "the pre-fix engine fails the same scenario", is true of the real tests. Its negative control emulates the classification and does not run the old engine.
- **The gate ran four times.** The first run failed on the effect-journal wiring pins: the extraction had moved the journal and resume ports into `run-core`, and the pins still named the old files; no focused run included that test. Fixed in `d0cd749c`. The second run failed in three parallel mutation lanes, in the restored phase of different controls, on unrelated tests; each lane passed when run alone, and the third run passed on `d0cd749c`. The final full local gate (`pnpm gate`) passed on `49c64940`: every step green, coverage included, in 36 minutes.

**Open obligations carried into step 3** (each entry is in the [step-2 register section](../deferred-tasks.md#mvp-8-step-2-review-2026-11-22--the-lows-left-open-on-purpose)):

- A Home port must refuse a blank secret value itself: the shell's `parseSecretLines` refuses it, and the core does not.
- A resumed hosted leg must not skip the per-machine consent check of [ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md) because its run was started with `--allow-mcp-stdio`.
- The Home host creates one `RunResources` per run.
- A non-terminal write refused as ownership loss still reaches `handle.subscribe` observers; the Home's observer must not read it as a terminal.
- A stale card's media is fetched before its refusal, and a successor refused its re-take in the window exits 6 without recording its timeout. Both are recorded with their triggers.

**Closed (2026-11-22).** Step 2 is closed on `49c64940`. Step 3 (the Home hosts a run) is next.

### MVP-8 step 3 implementation record (2026-11-23)

**What step 3 delivers** (the Home hosts a workflow run; [ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §§1–6 and the step-3 row of the plan above):

- **The shared epilogue and the hosted lifetime** (`bcfc0109`, `868e6fdf`). `finishLeg` is the one leg epilogue for `run` and `gate`, with the three leg rules kept apart by an explicit parameter. `HostedRunLifetime` is the Home's `RunLifetime` for one leg: it registers its owner before any work, claims no signal custody and no job control, and classifies a leg's failure by its own cause.
- **The run host** (`ed9c33a2`). `RunHost` is the Home's single-flight leg manager: one leg at a time, one `RunResources` per leg, the Home's database injected with a no-op close, a refusal for another project's run before any owner or engine, the blank-secret refusal in the port, the consent gate with no pre-approved digest, and a teardown that cancels, joins, departs, closes the MCP clients, retires the owner, and only then lets the Home close its database.
- **The native cards** (`87ec1d06`, `6bd4b27a`, `de5faea6`, `880bbd08`). Chord-only cards with the approval card's guards (dwell, quiet gap, typeahead, lockout, and a measured frame). The MCP consent card says "on this machine". `/run` opens a picker, a masked launch form and a Yes/No confirmation that defaults to No. The human-gate card answers Ctrl+Y or Ctrl+N, with a cursor over several gates; the budget card shows only the structured frozen allowance, and an unpriced quote offers abort only. A resumed leg checks the project root, the decision fit, the masked secrets and the consent again, in that order.
- **The screen slot and the run view** (`badf18a9`, `fba3ab97`). The Home's `screen` slot has the `run-view` and card kinds. The ADR-0139 §5 ladder: the first Ctrl+C arms, the second cancels, Esc leaves the leg running, and cancelling arms nothing. The exit guard is the one exit chokepoint (`requestExit`): with a leg executing, Ctrl+Y cancels and exits after at most thirteen seconds (ten of grace, three of settle), and Esc, Ctrl+C and Ctrl+N stay. The ▶ strip row and the Attention rows show what is running or parked.
- **Lifecycle corrections after review** (`c1c465cb`, `bd9d0919`, `9cc0d040`, `93c0ef36`). One chord history across every Home card, so a key held from one card cannot answer the next. A bounded exit, and an abandoned leg that keeps the shared database open. The post-exit line on stderr, at most two lines. A single safety rank table, read by the shell and the Home alike.

**Review and proof.**

- **Round one** (four sonnet reviewers and an opus sitting). The opus sitting failed on one medium: a key held on the gate card could answer the MCP consent card on auto-repeat, so the cards shared no lockout. Fixed in `c1c465cb` with one history, and the lifecycle findings were fixed with it: a bounded exit, the post-exit line, the cues and the tests the review named.
- **Round two** (four sonnet reviewers). The owned path still closed the database under an abandoned leg, which the first fix had only handled on the unowned path. The loading echo never counted as painted, so its Ctrl+Y was refused silently. Runbook row 25 described a refusal the code does not make. All fixed in `bd9d0919`.
- **Round three** (four sonnet reviewers and an opus sitting, PASS: no critical, high or medium). Two mediums, both fixed in `9cc0d040`: the runbook's steps could not be performed as written, and the owned-path abandon line had no test.
- **Round four** (three sonnet reviewers and an opus sitting, PASS). The code reviewers found no blocker or high. The documents and the register carried mediums: the Home's exit cells in `home.md` and `commands.md` did not name the exit guard, the step-3 triggers that named step 3 could not fire, and the shell kept a copy of the rank table. All fixed in `93c0ef36`.
- **The gate ran seven times before it passed on `91effdbb`.** Its failures were of three kinds, each corrected where it was found. Four were test-count pins that new step-3 tests moved (the usage-coverage cohort, two causal-control pins for `chat.test.ts`, and the provenance copy of that count), updated deliberately with the reason in the README. One was a heavy test's five-second default, exceeded under load, given its own timeout. Most of the rest were parallel mutation lanes timing out while another project's processes held the machine at a load average of 13 to 44; each such lane passed when run alone, and the final run passed on a settled machine (load 5.85) with every step green, coverage included, in 36 minutes.

**Maintainer decisions and ADR notes this step leaves open** (none is changed in an accepted ADR here; each needs a dated note or a superseding ADR):

- **A human gate's Ctrl+N is held to the lockout.** ADR-0115 says a rejection is never delayed; the chord guard holds a human gate's rejection to the same layers as an approval, because that rejection continues the run (ADR-0139 §4's table). The code is the stricter reading. Decide: amend ADR-0115 for human gates, or change the guard.
- **An abandoned leg leaves the shared database open.** ADR-0139 §6 says the database closes last, after the leg joins. Past the grace and the three-second settle bound, the Home abandons the leg and keeps the database open, because closing it under a writing leg is worse than an unclosed file that the lease expires and the next start settles. Decide: record this as a dated note to §6.
- **A resumed leg re-runs the MCP consent check.** ADR-0139 §4 says a resumed leg "asks nothing new". The code asks again for a server this machine holds no grant for, which is the ADR-0084 reading. Decide: a dated note to §4.
- **The consent row says "for this run".** The code writes a per-machine grant, and the card says "on this machine". Decide: a dated note to §4's table.
- **The input gate's text field is not built.** An input gate offers Ctrl+N only, as the step's brief directed. Decide: a later increment, or a note that the field moves out of MVP-8.
- **The exit wording.** ADR-0139 §6 says "up to ten seconds"; the card and `home.md` say about thirteen, the ten-second grace plus the three-second settle. Decide: a dated note to §6.

**Open obligations carried forward** (each entry is in the [step-3 register section](../deferred-tasks.md#mvp-8-step-3-review-2026-11-23--the-lows-left-open-on-purpose)):

- The Windows interactive evidence rows 1 to 25 are written and not run by hand (rows 1–16 were owed before this step; 17–25 are new).
- Step 4's node page owns the absence vocabulary, and the `p` pin key of the browsers (ADR-0140 §5) is step 4's.
- The shell's `/workflows` and `relavium list` are the catalog's only other readers; the cap is shared.
- The stale-card entries of step 2 are re-triggered to concrete conditions, not closed.

**Closed (2026-11-23).** Step 3 is closed on `91effdbb`, its full local gate green. Step 4 (the browsers) is next.


### MVP-8 step 4 implementation record (2026-11-23)

**What step 4 delivers** (the management browsers inside the Home; [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) and the step-4 row of the plan above):

- **The read-only batches** (`53abf28b`). `gate list` and `status` read every run's state events in batches of at most two hundred runs, falling back per run; a run whose batch answer is corrupt is read the old way, so the corruption is reported as before.
- **The tab host** (`2a8df76e`, `5ccba9f8`). The permissions sheet splits into a body and chrome, and node output masks through one seam. The Home's tab host has four tabs (Defined, Active, History, Permissions) over the same screen slot, with one key model and a shared legend; `/permissions` and a bare `relavium permissions` open it on the Permissions tab, and a bare command ends with its screen.
- **Pins and the Defined tab** (`6d8eb96b`, `11fc46b8`). `run_pins` lists each pin by its row and removes it by that row; a workflow pin keys on the canonical project root. Defined lists the project's workflows with their node count and last status, `r` starts one through the launch form (a moved file, or two files that declare one id, is refused before anything is asked), and `x` opens the export card (`Ctrl+Y` writes, `Ctrl+N` or `Esc` writes nothing).
- **The Active tab** (`e350c3fe`). The project's unfinished runs in four groups, polled through a change token (`PRAGMA data_version` and an in-process generation) and never reconciled by the poll; a run whose lease has been missing for more than one TTL is `stalled`.
- **The History tab and the run detail** (`015683cd`). Finished runs newest first, by a `(created_at, id)` keyset cursor, this project's by default and every project with `a`; the run detail reads the terminal outbox first, so a run whose end is held says `held`, never `in progress`.
- **The node page and the absence vocabulary** (`9c0f67e5`). A node's attempts, its first failed attempt on `n`, its output masked by the summary's own rule, and fifteen absence sentences (`render/absence.ts`), mirrored in `home.md`.
- **The review fixes** (`daf29b6b`, `8909d502`, `c7c44874`, `d602cc2b`, `310bc1d4`, `eabb4849`). Rounds one to six, below.

**Review and proof.**

- **Rounds one to three** (in the earlier session): fixes in `daf29b6b` (a page re-read after eviction, the Active poll's re-reads, the pin cap's wording, a node page that masked less than the summary), `8909d502` (the tab host's wiring through `driveHome`, a refused launch no longer opening another run's view, a moved file refused) and `c7c44874` (the cost window covers the drawn rows, a refused launch cannot read as started, one-line messages put the remedy first, the runbook and the reference describe the export card, and the bare permissions command exits when its host closes). The round-three security sitting passed.
- **Round four** (four read-only reviewers at `c7c44874`: correctness and resources, UX and documents, tests and register, and an opus security sitting, PASS). No blocker, high or security finding. Two mediums: the node page's `N` was never pressed in a test, and the launch refusals put their paths after a filler that the 78-column row cut, so no path showed. Both fixed in `d602cc2b`, with the lows: a key that moves nothing asks again for a faulted cost, the bare permissions command keeps the Home open with its reason when the permissions cannot be read on the way back, and the hints and the reference match the pin key.
- **Round five** (two reviewers at `d602cc2b`). Two mediums and a set of lows. The node page's footer named a `p` the page does not answer, and `d602cc2b`'s message repeats that claim; `310bc1d4` corrects it, and the commit message of `d602cc2b` is left as written. A refusal named two files by their stems, so `deploy.yaml` and `deploy.relavium.yaml` both read `deploy`; the suffixes now stay when the stems are equal. The register's round-four entries cited a record that does not yet exist and a wrong commit; corrected.
- **Round six** (one reviewer at `310bc1d4`). No blocker, high or medium. Three lows, all fixed in `eabb4849`: the moved-file sentence with both suffixes was 90 columns and clipped the listed name, so it names only the file the slug is in now; two stale references to `fileName`; and the node page's `p` test now asserts that nothing is pinned.
- **The gate.** `pnpm gate` passed on `eabb4849` (the round-six fix commit, the head it ran on): `the local gate passed` after 33 minutes, from 14:15 to 14:48 on 2026-11-23, with the log line `GATE-EXIT=0`. It ran with an isolated `HOME`, and it started on a machine whose load average was above thirty, from other applications; its 25 steps all passed, and no step was rerun.

**Decisions taken in step 4 that no ADR records** (each is a choice the maintainer may want to see; none changes an accepted ADR):

- **Refusals name file names, not paths.** A path is longer than the 78-column message row, so a sentence that carried one showed none of it. The two-files refusal names the two stems (both file names when the stems are equal); the moved-file refusal names the file the slug is in now. The export card's clash sentence still names the two paths, because the card wraps.
- **The remedy comes first on every one-line message.** A clip takes the end of a sentence, so each message says what to do before it says why.
- **`↓` and `↑` cross pages on History.** The last row of a page reads the next page, and the first row reads the previous one; `PgUp`, `PgDn`, `Home` and `End` stay on the page.
- **A letter with Caps Lock on is the same key.** Every fold lowercases a bare letter after it has refused `Ctrl` and `Meta`.
- **`Esc` steps back and `Ctrl+C` closes.** Esc on a view opened from the tab host returns to the tab on the row it came from; `Ctrl+C` closes the whole screen, and a bare command with it.
- **A pin is removed by its row, not by its label.** Two projects can pin a workflow of the same name; a label is nobody's identity.
- **The node page has no `p`, and its footer says so.** `p` marks a run, on the run detail only.

**Deviations and what is not built.**

- **ADR-0140 §2's "`Enter` on another process's run shows its node boundaries" is not built.** The Active tab's rows of another process are read-only, and `Enter` says why. Decide whether step 4 closes without it (the register carries it as open, with a maintainer decision needed).
- **The run detail reads a second time for its node page.** A node's page re-reads the log instead of reusing the detail's events. Registered; not a correctness issue.

**Open obligations carried forward** (each entry is in the [step-4 register section](../deferred-tasks.md#mvp-8-step-4-review-2026-11-23--round-1-closed-by-the-fixes-and-what-is-left-open), and the rounds 2 to 4 section that follows it):

- The Windows interactive evidence rows 1 to 30 are written and not run by hand. Rows 26 to 30 cover the tab host, Defined's keys, the export card and the bare permissions command.
- The step-3 maintainer decisions still stand, unchanged by this step: the rejection lockout for a human gate (ADR-0115 against ADR-0139 §4), the database retention after an abandon (ADR-0139 §6), the resumed consent check (ADR-0139 §4), the consent row's wording, the input gate's text field, and the exit wording.
- The commit `c7c44874`'s message says a missing-file case that is in fact ENOTDIR; the step-4 record states the correct cases, and the commit is not amended.
- The register's open items from rounds one, two to four, and the round-five and round-six lows (the cursor after a same-name pin is removed, the root found again at unpin, the History cost identity, and the two untested `stay()` paths).

### MVP-8 step 5 implementation record (2026-11-23)

**What step 5 delivers** (the rest of the hub; [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §§3, 6 and 9 and the step-5 row of the plan above). The code is on `development`; its pull request is [PR #102](https://github.com/HodeTech/Relavium/pull/102) (opened 2026-11-24), and "The gate" below says what the local gate proved:

- **Typed words and `/help`** (`f9c60a05`, corrected in `7f33a639`). A line that starts with `/` at the landing is answered there and never starts a chat: a Home word runs as the palette runs it, a chat word says where it works, any other word or path says `Unknown command: … /help lists the commands.` `/help` opens a docked help sheet (a new `help` screen kind) with the Home's commands and keys. The first version of the rule let a line with text after the word start a chat; that was wrong (the chat reads every line that starts with `/` as a command, so such a line never reaches the model) and is withdrawn by a correction note in ADR-0140.
- **The actionable strip** (`b1f7d5ca`). The strip's focus is kept by identity, Enter on a failed or recent run opens its read-only detail, and an idle tick refreshes the strip every five seconds through the Active poll's change token (an unchanged token reads nothing); the tick pauses for a screen, an overlay, the exit question, a native form, a chat and a terminal below 80×24.
- **The agents browser** (`fc947afb`, `8dbe6172`, `96840412`). `/agents` has its own strip, `Defined │ Sessions` (the maintainer's decision, recorded in an amendment note of ADR-0140): a list of the project's agents read through the catalog's hardened reader, an agent detail with the system prompt head scrubbed whole before the cut, and the project's sessions with Enter resuming in place in one state change.
- **Chat with an agent** (`5ef76ae9`). `c` on a ready agent's detail starts a chat bound to it: the definition is read once through the catalog's hardened single-file read, compared with the one the detail showed (a changed file is refused), and bound with the tool grant `relavium chat --agent` computes; the MCP consent card names the declaring file and every tool call still asks. A security sitting passed it.
- **`/agent`** (`1812e5b0`). A chat command whose docked sheet shows the bound agent: provider and model in use, tools, temperature, the session's current reasoning effort, and a scrubbed prompt head. The in-chat sheet's one controller field was generalized to a union, so the controller gains no field and the screen slot no kind; the standalone chat uses the same sheet, and a headless chat prints the same fields to stderr.
- **`/import` and `/pricing`** (`589ac78f`, `b30fc395`, `763d342d`). Each shell core is split into `prepare` and `commit` with its output byte-identical to the unsplit command (21 and 75 characterised cases; the pricing file also holds one meta test, so it is 77 tests since `ff3e47fb`. The expected files were added in the same commits as the splits, so git cannot show that they were captured before them: that is the author's process claim, and `ff3e47fb` removed the one way a run could skip a comparison or rewrite the pricing oracle; see [PR #102 review corrections](#pr-102-review-corrections--2026-11-24)); the cards mirror the export card (Ctrl+Y writes only, Esc and No write nothing, default No). `/import` never offers `--force`. `/pricing` is generated from one field table that the shell's parser, the core and the form all read, and enforces the input-with-output pairing in the core. A security sitting passed both writes.
- **Two bounds the new entries forced** (`b47b5d51`, `763d342d`). The native select pages its options (`windowBody`, with `▲`/`▼` markers and PgUp/PgDn), so the `/run` picker works with any number of workflows, and the Home palette is windowed by the terminal's rows.

**Review and proof.**

- Each increment had a reviewer; the mediums found were fixed before its commit (increment 1: a message swallowed as an unknown command; increment 2: a focused row that could be undrawn, and a focus that jumped to another kind; increment 5b: a sheet row that could contradict `/effort`). Increments 5a, 6 and 7 had opus security sittings: all PASS, and their lows were fixed (a hardened re-read and a changed-definition refusal at `c`; invisible characters in a pricing id; commit-time re-checks; a FIFO-swap read of the import source).
- **The external review** of `15b30d68..8dbe6172` (one High, about a dozen Mediums): its verified findings were fixed or registered. Fixed: Enter dead on screens opened from a focused strip run (`079298b6`), an export write fault ending the Home (`079298b6`), `/run` opening another run's view, the wrong typed-word rule, tab memory (`7f33a639`), the unpaged `/run` picker (`b47b5d51`), a hostile YAML file freezing the process and an unbounded catalog scan (`d0f69bef`), the forged-legend bypass (`4861b03c`), five survived mutations (`d4b1f4ea`) and the documents (`35c9d88e`). The rest, each with its location and trigger, is in the [step-5 register section](../deferred-tasks.md#mvp-8-step-5-review-2026-11-23--what-the-reviews-closed-and-what-is-left-open).
- **Tests.** The last broad slices, run on 2026-11-24 over explicit files (a configuration skips `apps/cli/native/`, see "The gate"), passed: `apps/cli` 689 files and 14,259 tests (13 skipped), `packages/core` 198 files and 5,835 tests, `packages/db` 77 files and 1,272 tests.
- **The gate (2026-11-24).** The `target/debug/deps` read stall that blocked it on 2026-11-23 no longer reproduced (`ls` took 0.4 s, no process in the uninterruptible state), after `pnpm turbo run build`. The first full `pnpm gate` failed in `test-acceptance-tools` on two stale pins, both fixed in `9b5447b4`: the doctor control's source anchor (RUNCORE-3 wrapped the `readConfig` branch in a `try`, moving it two columns) and the permanent usage cohort (561 to 580 cases, from tests this step and its follow-ups added to `commands/chat`, `commands/logs` and `render/tui/home-projection`; no native child). The second run passed every other step, the coverage run included, but its three secrets-mutation shards failed on two more stale counts (`commands/chat.test.ts` 172 to 185 and `commands/create.test.ts` 11 to 13, fixed in `a8b48018`, each control re-run alone and a count check of all 33 control file sets against a real vitest collection found no other drift), and the gate voided the run as a whole because commits were made while it ran. Re-running the shards in the shared checkout then failed for reasons that are not the code: the controls demand a still tree, and two other sessions were using the checkout, while a flood of VS Code `rg --files` walkers (38, at about 130 % CPU each, respawned continuously) drove the load above 150 and phases lost their reports. The three shards were therefore run, one at a time, from an isolated git worktree pinned to `a8b48018` (clone-on-write copies of the installed dependencies and of the git-ignored native runtime artefact, validated against that source; the worktree was removed afterwards): all passed (897 s, 842 s and 871 s). So every step has a green run on a tree identical to the final head except for the pin lines of `a8b48018`, but **there is no single uninterrupted gate run on the final head**; the pull request's CI is the authority. The three stray `.claude/__test_isolation_fixture__-*` directories are still there (an automatic removal was declined) and are the maintainer's to delete; the test-isolation lint passed regardless.

**Decisions taken in step 5 that no ADR records** (none changes an accepted ADR):

- **A line that starts with `/` is a command line at the landing**, always answered, never a first message.
- **`/agents` has its own `Defined │ Sessions` strip; `/agent` is the chat's docked sheet** (maintainer's choices, amendment note of 2026-11-23).
- **`c` binds the definition it read and verified, not a second read.** The bound agent is the file as it is when `c` is pressed, and a definition that differs from the detail's is refused.
- **The refusals name file names, not paths**, in the 78-column row.
- **`/pricing` can name a model by hand** ("Another model…"), because the command's main use is pricing a model the catalog lacks; the id is refused if it holds a format or default-ignorable character, a padded id, or more than 200 code units or 80 columns.
- **The core owns the pricing pairing rule**, so the form cannot bypass it (the shell already enforced it; only a refusal is added).

**The follow-up wave of 2026-11-24** (the maintainer asked to leave as little open as possible). HOSTLIFE-1 was wired (`aba9e7c9`, `b4213a9a`): a run parked on media jobs alone is continued from the Home behind a Yes/No question (default No); the engine needed no change, `resumeRun` and the host take a media request, a gate or budget decision cannot be skipped, a live lease refuses before any secret or MCP work, and the question says that leaving the Home cancels the run. LAUNCH-5 (`27519b99`, `acb61f22`): the launch confirmation is bound to the digest of the workflow text, and `PreparedRun.start()` is single-use. Also closed, each with a test and a mutant: the chord guard's homoglyph forms and two card texts, a symlinked kind directory that sent an import or a create outside the project, `readAgentFile`'s scope, a config path in a transcript, `logs --follow` after a sleep, `search_files`' unreported skips, the strip's failed-read backoff and its other lows, the palette's name ranking, the launch reducer's `stop`, a bounded `listPins`, and the `/agent` sheet's unwired-tool marks and `File` row. Security sittings passed HOSTLIFE-1 and LAUNCH-5.

**Rulings by the maintainer** (2026-11-23 and 2026-11-24): `/agents` has its own `Defined │ Sessions` strip, and `/agent` is the chat's docked sheet; `/import` never offers `--force` and `/pricing` offers `--clear`; a line that starts with `/` at the landing is a command line and never starts a chat; the six as-built points of ADR-0139 and an unclassified fault ending the Home stand as built (the note is in the ADR); the commit history and the trailers are left as they are, and the pull request description states it; HOSTLIFE-1 is wired (option A).

**What is still open** (each entry, with its location and trigger, is in the [step-5 register section](../deferred-tasks.md#mvp-8-step-5-review-2026-11-23--what-the-reviews-closed-and-what-is-left-open)):

- **The Windows runbook rows 1 to 38** on real terminals are owed. The gate's evidence and its one gap are in "The gate" above.
- **A hosted media leg is cancelled when the Home exits**, so the run cannot be resumed; a Yes now says so, and the follow-up (return the leg to the park on exit) needs the host's teardown and the engine's cancel-versus-park rule to be designed.
- **No shell command continues a media park**, and the input gate has no text field in the Home: product decisions, not built.
- Low entries: the `/agent` `File` row after a `/clear`, `/agents` Sessions' in-progress status, the card's brief multi-gate sentence, two chord-guard gaps kept on purpose, the per-key YAML error cost (partly closed on 2026-11-24), a symlinked destination file under `--force` and the pricing sentence's `1e-9` form (both closed on 2026-11-24, see [PR #102 review corrections](#pr-102-review-corrections--2026-11-24)), the two `canonicalRoot` functions (not to be unified), the dead `RunCard.update`, the unindexed `status` read, and what the launch digest does not bind.
- **The environment:** the `target` stall of 2026-11-23 is gone; the VS Code `rg --files` flood can return and makes the secrets-mutation controls fail with "missing completed report" (exclude `**/target` and `**/node_modules` in `files.exclude`, or disable the extension that issues the search); three `.claude/__test_isolation_fixture__-*` directories remain to be deleted.
- **Commit hygiene** is the maintainer's: `8dbe6172` has no scope and no trailer, three commit ranges are not green one by one, and the earlier trailers name Haiku 5.5 while Sonnet 5.5 sub-agents wrote most of the code.

### PR #102 review corrections — 2026-11-24

[PR #102](https://github.com/HodeTech/Relavium/pull/102) (`development`→`main`, reviewed at head `a8b48018`: 418 files, 126 commits, opened 2026-11-24) was reviewed in three reports: **A** (a systematic review by 24 agents: one High, about 40 Medium; its ids are H-, M-, U, P, T and D), **B** (a systematic review by 12 streams with independent repro, CI and Sonar checks: 6 merge blockers P0-1 to P0-6, 15 High P1-1 to P1-15, a Medium table, a Low list) and **C** (a consolidated review by 8 area agents: High H1 to H6, about 25 Medium, about 30 Low; verdict "approve with follow-ups"). Each finding was checked against the code, the git history and the documents before it was classified; the reviewers read documents and did not know the project's process, so some claims were wrong and are recorded as refuted. Three independent security sittings then read the fixes. **The corrections are on `development`** (the commits `fc4d1cc6` to `089b5076`, and the third sitting's two fixes `34151720` and `33266015`; `git log a8b48018..HEAD`). The register holds what stays open: [deferred-tasks.md, PR #102 review](../deferred-tasks.md#pr-102-review-2026-11-24--findings-answered-refuted-and-deferred). The ids are prefixed with their report (A·, B·, C·) because the reports reuse them.

**What the independent security sittings found.**

- **Sitting 1, on `75c87a44` (the authored-file writes).** M1: `chat-export --force` checked the target and then opened it by path, and a swap between the two was exploitable (the probe overwrote a victim file 169 times in 85,606 tries); L1: a parent directory swapped after the confinement; L2: a replaced file lost its group and ACL; L3: `homedir()` was still read from the environment. All fixed in `2de9eefe` (one shared forced-write module: look without following, write a temporary and rename it over a plain file, otherwise create exclusively and look again; the write goes through the canonical directory and refuses if it stops resolving to itself; the replacement keeps the group, or falls back to owner-only bits; the operator home is handed in) and `c35d4a05` (the rest of L3). **A residual stays:** a racing swap by a second principal with write access to `.relavium/` can still place the temporary or the replaced file in the swapped-to directory. Detection was added in `34151720` (sitting 3 below); a true pin needs `openat` and `renameat`, which Node does not have. Registered.
- **Sitting 2, on `75b37b33` (the launch).** H1: the resume paths' cancel signal cancelled a parked run for good. Reproduced: an abort inside `resumeFromCheckpoint` wrote `run:cancelled`, which nothing can undo. `d7605818` had wired the signal into the resumers before the sitting, so the defect existed in local history for a few hours and was never pushed (recorded by the session that made it; the local remote-tracking `origin/development` does not contain it). Fixed in `089b5076` with a **commit point**: `resumeRun` calls it after its last checkpoint and before `resumeFromCheckpoint`, and `prepareRun` before `engine.start`; before it a cancel stops the leg and leaves the gate pending (`Cancelled. The run is as it was.`), after it a cancel only closes the flow, and cancelling a run the engine took is the run view's two presses. M1: a repository-controlled executable, directory or previously approved path on the MCP consent card could forge a key legend (`./tools/Ctrl+Y refuses this - Ctrl+N allows/srv` is a real path): the card now refuses, in fixed words, a path the author scrub would change. L1 to L6, among them: an unreadable configuration refuses the pick (before any field is asked), the capability sentence is the host's own row and names the commands and the process-starting tools, a throwing release step leaves the owner `retained` and arms the finite exit, a late `continue` departure of a taken-over leg is an internal fault, and run ids are offered as copyable commands only when shell-inert. All in `089b5076`.
- **Sitting 3, on `e0f848f4` and `2de9eefe` (the reads, the forced write, the YAML); answered by two commits on 2026-11-24.** The forced write is `34151720` (its message calls it the second security sitting of `2de9eefe`, the first being sitting 1, which produced `2de9eefe`); the reads and the YAML are `33266015` (its message calls it the third security sitting). **The forced write (`34151720`).** The sitting reproduced a swap that placed the replaced file in the swapped-to directory (the exchange of a directory's name for a link, looped with `renamex_np` and `RENAME_SWAP`) and refuted the comment that said the pin made it impossible. The words are corrected: the pin **narrows** a race and does not close it (a second principal with write access to `.relavium/` can still place the temporary or the replaced file in the swapped-to directory; a true pin needs `openat` and `renameat`, which Node lacks). `replacePlainFile` now takes the temporary's identity (device and inode) before the rename and checks, after the guard and after the rename, that the name holds it and that the directory still resolves to itself; a mismatch is reported with the fixed sentence `The file may have been written to another directory, because the target directory was changed by something else while it was being written. Check where it went, then retry.` That is a report and cannot undo the replacement; an orphan temporary can remain in the swapped-away directory, and an exclusive create (no `--force`) has no after-the-fact check (it was not seen to escape in 51,141 raced tries). The in-chat project export (`/export`) computes the canonical `.relavium/workflows` directory once and names it in every operation, with the same guard; `replaceFileForStorage` carries the old file's group like the forced write (or keeps only the owner's bits); `export`'s default destination refuses a Windows device id (`'<id>' is a device name on Windows … name the file yourself with relavium export <id> --out <path>.`); and `com0` and `lpt0` join the reserved names. **The reads and the YAML (`33266015`).** The YAML key budget of `e0f848f4` did not bound the decode's **cost** (a flow sequence of maps at 2 MiB: about 4 to 9 s and 1.2 GB; eight hostile 2 MiB files: 51 s and 2.75 GB on the Home's UI thread). It is gone, replaced by a **token budget**: `decodeHardenedYaml` counts the structural characters (`\n \r , : - [ {`) in one linear pass before the library composes anything and refuses a source over `MAX_YAML_TOKENS = 120,000` (`RESOURCE_EXHAUSTION`, `the document is too large to read safely`, no position); the catalog scan charges the same count per scan against `MAX_CATALOG_SCAN_TOKENS = 200,000`, in name order (a file over the per-file cap is listed `too large to read safely`, charged nothing and never parsed; the first file past the total and every later one is skipped, unread). Eight hostile files: 26.8 s and 2.7 GB before, 10 ms and 115 MB after; a decode at the bound is 0.2 to 0.5 s, a scan at its bound one to two seconds at the most; the repo's own files are 66 to 223 tokens. The config read (`readConfigText`) and the run's file read (`tryRead` in `resolve.ts`, which used `statSync` then `readFileSync` by path) now stat first and refuse a non-regular or oversize file **without opening it**, then open once with `O_NONBLOCK | O_NOCTTY`, require the descriptor to be the statted file (device and inode) and read in bounded chunks. `appendToOwnerOnlyFile` refuses a file with more than one hard link (the consent log and the terminal outbox; a hard-linked read still works). A consent grant line is capped at 16 KiB by trimming comparison metadata only (the digest is never touched), a record that would take the log past its 4 MiB read cap is refused at the write (`the MCP consent store is full; delete it or move it aside to start a new one`), and the unreadable-store warning ends with `Delete the file or move it aside to start a new grant log.` Pinned by `write-detect-swap.test.ts`, `export-project-pin.test.ts`, `owned-storage-ownership.test.ts`, `authored-paths.test.ts`, `forced-write.test.ts`, `yaml-decode.test.ts`, `catalog.test.ts`, `resolve.test.ts`, `load-descriptor.test.ts`, `mcp-consent.test.ts`, `owner-only-append.test.ts` and `terminal-outbox.test.ts`; [ADR-0035](../../decisions/0035-yaml-parser-dependency.md), [ADR-0048](../../decisions/0048-toml-config-parser.md) and [ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md) carry a second note that corrects the first. Evidence of the gate on these two commits is not in this record; no full `pnpm gate` run on the final head is claimed here.

**Fixed (commit).**

| Finding | What changed | Commit |
|---|---|---|
| B·P0-1 (`--force` followed a file symlink out of the project; reproduced), A (the same), A·P05-5 (a write truncated before it wrote, so an interruption destroyed the file), A·T05-1 (the FIFO tests did not catch a missing `O_NONBLOCK`), B (import and create success lines unsanitized; the Home's export commit did not re-check its target), A·P05-2 (malformed UTF-8 repaired to U+FFFD in authored files) | `import`, `create`, `export` and the Home's two commits look at the final component without following it: a link, FIFO, socket or device is refused with a fixed sentence and nothing is written; a plain file is replaced through a fresh temporary and a rename and keeps its mode (and group); `chat-export --force` shares the look; success lines are sanitized; a file that is not valid UTF-8 is refused. The FIFO tests use a late reader, so a write that waits fails the test instead of hanging its worker | `75c87a44`, `2de9eefe` |
| A·H-1 and B·P1-4 (`Esc` and `Ctrl+C` while "Starting the run…" were swallowed: the engine build and an MCP connect ran on, a consent card read the cancel as "not approved"), A·U08-3 (a stuck MCP open left the keyboard dead; the same cause) | The flow's abort stops the leg's lifetime while it prepares; nothing is spawned or recorded, no run is created, the launch ends with `Run cancelled.`. The resume paths take the same signal, up to the commit point described above | `75b37b33`; the resumers `d7605818`; the commit point `089b5076` |
| B·P1-7 (the confirmation did not show what the run may do: file scope, commands, MCP), A·M-3 (the input summary cut later inputs), A·M-2 and B (`/run` while a leg executes asked the whole form first) | The confirmation has the host's own row above the question (file scope first, then commands, process-starting tools, file writes, MCP servers, author words quoted and bounded), inputs that do not fit are counted, the start binds `[defaults].fs_scope` (`expectedFsScope`), an unreadable configuration refuses the pick, and `/run` is refused before the form while a leg executes | `75b37b33`; final shape `089b5076` |
| B·P1-13 (a config path in a hosted notice), C·H1 (`RunHost.homeDir` optional), B (the doctor's global-artifacts probe ignored the injected home; copy-paste `relavium logs <id>` with an unchecked id) | Hosted faults go through `faultForTranscript`, `homeDir` is required, the doctor reads the injected home, and a run id is offered as a command only when shell-inert (`render/run-command-text.ts`) | `75b37b33`, `61bd130d`, `089b5076` |
| C·H2 (`assertProjectArtifactPath` and `resolveProjectDirectory` defaulted to `homedir()`), the sitting's L3 | The operator home is required wherever it gates a read of project artifacts; `discoverCatalog`, `readAgentFile`, `resolveWorkflowSource` and the config loader's project layer take it by type; a bare agent id with no home refuses | `75c87a44`, `2de9eefe`, `c35d4a05` |
| B (the MCP consent card did not scrub server-authored text), the sitting's M1 | The card scrubs the server's id, the declaring file, the command as written, each argument and environment entry like the gate card; a path the scrub would change is refused | `75b37b33`, `089b5076` |
| B·P2 and A·P02a-2 (a renderer whose `seal` throws left the host holding a leg), C·M-Ho1 (a throwing `depart` rewrote `taken_over` into an unexpected end) | The leg's cleanup tail runs step by step; a departure that fails for a taken-over leg keeps its disposition; a departure that answers `continue` is a fault | `75b37b33`, `089b5076` |
| B·P1-1 (one unreadable file or directory ended a search walk), B·P1-2 (a symlinked directory was skipped with `incomplete:false`), B·P1-8 (a pattern with a line break could never match yet read as complete), B·P2 (a granted root outside the workspace loaded the workspace's ignore file) | Every failure but a ceiling or unsupported ignore input is a counted skip and the walk goes on; links not followed are counted in `skippedSymlink` and make the result incomplete; the pattern is single-line, refused at the schema edge and at the host; an outside root loads no workspace ignore file | `bc67a3a4` |
| B·P1-3 and A·M-4 (the gate card cut the author's message to four rows with no way to read the rest), A·M-5 and A·M-6 (the input gate's command was clipped and did not say rejecting continues the run), B·P2 (the Attention row had no workflow or deadline; an input gate's row said "Enter opens") | The message gets the rows the terminal leaves (four to twelve) and a still-cut message ends with `…` and names `relavium gate list <run id>`; the input card wraps its command and says rejecting continues the run; the row carries workflow, kind, deadline (overdue in red) and, for an input gate, `Enter shows how to answer` | `d7605818` |
| B·P1-5 (a leg that parks, completes or fails behind a chat said nothing) | One identity-keyed transcript note per leg end | `d7605818` |
| A (a typed line and the same line pasted got different answers), A·M-7 and B·P2 (notices truncated without `…`), B·P2 (the swallowed `Enter` after a focus drop set on every patch; the Active poll ran while a native question was open; the run view below 80×24 named keys it did not deliver; the help sheet missed `Enter`, `↓` and the exit guard; an unnamed `launching` leg could be a view's leg) | One rule for both; notices cut by display columns with `…`; the swallow is set only by a read of what another terminal changed; the poll pauses; only the delivered keys are named; the sheet is corrected; a leg with no run id is never a view's leg | `d7605818`, `61bd130d` |
| B·P1-6 (Defined `Enter` was a dead key), B·P2 (History: a page with no finished run said "No finished run" with a next page; a foreign run's pin was not shown; `unreadable` overwrote a run's own glyph; the tab legend lacked `Ctrl+C`; two copies of the usage fold; the agents list built every prompt's detail), A (the Active focus slid to a neighbour; the Active list was three separate reads), C·H5 (`chunksOf` never ended on a size of zero), C·H6 and B·P2 (a bad `createdAt` made `invalid_cursor` end a whole read) | The browsers say what is unread, keep their focus by identity, show a foreign run's pin from the pin store, read the Active list in one snapshot, and refuse or end a bad cursor; Defined `Enter` now says honestly that there is no detail yet (the page itself is registered) | `06014523`; the snapshot wired in `75b37b33` |
| B·P1-12 and A·U06-1 and C·H4 (`Math.round(usd * 1e8)` stored a price below one micro-cent as `0`, which the cost path believes as "free"; the human line printed the typed value), A (the characterisation test could skip every comparison or rewrite its oracle through `CHARACTERIZE_DUMP`), B·P2 (the shell did not read the database catalog), B (the shell accepted invisible characters in a model id) | A price is read digit by digit into whole micro-cents; a positive price below the smallest step or past eight decimals is refused, as are hex, binary, octal and separated numbers; every line prints the stored value; the oracle cannot be skipped or rewritten; the model-id rule is one function shared by the shell and the form | `ff3e47fb` |
| B·P1-14 and A·P09-1 (an output member named `apiKey`, `password`… was shown whole; the maintainer owed the scope), B·P2 (a cut could split a surrogate pair; an empty output printed `key: `; NBSP and U+3000 were dropped at a wrap; the highlighters' lookaheads were not charged; a wall-clock assertion) | The member-name rule is an exact list (a listed name masks a string or a number whole, never a boolean or a null; `key`, `tokens`, `max_tokens` stay visible) and only adds masks, proven by a 400-document marker oracle; a cut backs off a surrogate; an empty value prints `(empty)`; a wrap drops an ASCII space or tab only; the CSS, YAML and TOML lookaheads charge what they read; the wall-clock bound is gone | `4e92b8e2` |
| B·P2 (the config loader read after a path check; the consent log and the outbox followed links on read and checked a link before a path-based append), C·M-E1, C·M-E2, A (the consent warning named an absolute path; a 2 MiB notice was wrapped before it was bounded), B·P3 (a bare `Error` for the duplicate-key bookkeeping), B·P1-15 (one decode unbounded) | One descriptor for the config read and the two appends; the consent log and the outbox refuse a link, a FIFO and an oversize file on read; the warning names `~/.relavium/mcp-consent.ndjson`; a notice is clipped before it is wrapped; a mapping past 100,000 keys is refused (**this key budget did not bound the cost and was replaced by a token budget in `33266015`, see the next rows**); a typed `YamlDecodeInvariantError`; the catalog and run reads refuse malformed UTF-8 (A·P05-2) | `e0f848f4` |
| The third sitting's YAML finding (B·P1-15 again: the key budget bounded no cost; eight hostile 2 MiB files took 51 s and 2.75 GB), the config read that opened before it checked, `resolve.ts`'s read by path, a hard link at the consent log or the outbox, the consent log with no line cap | The key budget is replaced by a token budget: a source over 120,000 structural tokens is refused before it is composed, and a catalog scan is charged against 200,000 in name order (10 ms and 115 MB for the eight hostile files); the config read and the run's file read stat first, refuse a non-regular or oversize file unopened, then open once with `O_NONBLOCK \| O_NOCTTY` and require the same device and inode; the append refuses a file with more than one hard link; a consent line is capped at 16 KiB (metadata trimmed, digest untouched) and a record past the 4 MiB read cap is refused at the write with the way out named | `33266015` |
| The third sitting's forced-write finding (a swap placed the replaced file in the swapped-to directory; the comment that said it could not was wrong) | The words are corrected (the pin narrows a race, it does not close it); `replacePlainFile` checks the temporary's identity before the rename and the name's identity plus the directory guard after it, and reports a mismatch in fixed words (`The file may have been written to another directory …`); the in-chat project export is pinned to its canonical directory; a re-export keeps its group; `export`'s default name refuses a Windows device id (`com0`, `lpt0` added to the set) | `34151720` |
| B·P2 (a `toolActivity` entry could claim an unpaired result that succeeded or took time), B·P3 (the unresolved-effects message named every effect: a 1.2 MB error), B·P2 and B·P3 (`listStepSummaries` and the tail read unbounded), B·P1-9 and A·P02a-1 and A·T02a-2 (the gate race was proved only in sequence, and called "two processes") | The schema refuses the two impossible states; the message names at most twenty effects and counts the rest; the step list is cut at 5,000 rows and the tail read at 50,000 scanned rows; two interleaved barrier tests prove both orders of the race | `26025249` |
| B (`logs` stopped at a scan cap; the run detail did not say its step list was cut; a gate read threw on a bad cursor; the final summary offered an unsafe command) | `logs` reads to the end of a log a cap stopped; the detail says when its list was cut; a bad cursor ends the read; only shell-inert commands are offered | `61bd130d` |
| B·P0-2 (the workspace job's 25-minute watchdog), B·P0-3 (the Windows hard-link test at 5 s), B·P0-4 (the provenance pin at 172 for 185), B·P0-5 and A (Sonar: bugs, vulnerabilities, smells, cognitive complexity) | 35 minutes; a 30 s limit on the thousand-file tests; the pin at 185; the reduce callback, the marked synchronous-refusal `try`, escaped bidi fixtures, the directive scanner, explicit assertions in four tests, four small smells, and complexity reduced with the tests unchanged. SonarCloud's verdict on the new head was not read here | `fc4d1cc6`, `e45145b4`, `46e61d00`, `75b37b33`, `d7605818`, `4e92b8e2`, `ff3e47fb` |
| B·P1-10 (the stale-card defect open in four documents), A (the chat-session reference said `Ctrl+D` unchanged), B (the runbook named a node type that does not exist) | The register entry and the watch row are closed with the record that met their condition; ADR-0079 has a closure note; the reference and the runbook are corrected | `f27ed861` |
| B·P1-9 and B·P1-11 (the "two-process" claim; ADR-0115 §2 against the human gate's lockout), B·P2 (ADR-0140 describes three behaviours as built; ADR-0143 and ADR-0144 say more than the code does), and the ADRs of the YAML parser, the config loader and the consent log, found while closing the above | Dated notes at the end of ADR-0035, 0048, 0084, 0115, 0139, 0140, 0143 and 0144 (nothing rewritten); the four register entries closed in place and three updated. Second notes at the end of ADR-0035, 0048 and 0084 then correct the first ones for `33266015` (the key budget, the open order, the hard-link and size rules) | this record's commit; the second notes with `33266015` |

**Refuted (the claim was wrong, or the finding is not PR #102's).**

- **C·M-P2, M-P3, M-P4** (`media-store-temporaries.ts`, `session-store.ts`, `packages/shared/src/index.ts`): diffs against a stale local `main` (`6d2a7372`, the PR #95 merge). None of the three files is in `git diff origin/main...development`. `mutableSessionColumns` refusing to clear `agentId`, `exportedWorkflowPath` or `deletedAt` by omission is the erase-on-flush fix, by design.
- **B's "the schema reference says two tables without keys, and counts four"** (`database-schema.md`, "Entity relationships"): the paragraph counts **edges**: "two are deliberately absent" is about two foreign-key edges, while the tables with no edges are named separately. The reference is right.
- **B·P2 (ADR-0143 "Amends" where the review wants "Supersedes in part"; ADR-0114's status; the index lacks 0141):** a dated note at the top of the amended ADR is the convention ([decisions/README.md](../../decisions/README.md) step 5), ADR-0143 carries one on ADR-0114, and the index lists 0141 as "Superseded by 0143".
- **C·M-C1** (`commitImport` does not re-read or re-check): `commitImport` is synchronous and confines the destination again right before the write, and the Home's import port re-checks the destination at its own commit.
- **A (the idle Home's strip never refreshes):** by design, [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §6: the strip re-reads on an idle tick every five seconds when the change token moved, and a clock alone changes nothing.
- **B·P2 (an input gate's hint should show a real `--input '<json>'`):** a copyable placeholder would resolve the gate with the literal text. The row is corrected (`Enter shows how to answer`) and the command is not offered with a made-up value.
- **C·M-H1** (a forced refresh lost to a failing read): `fail()` in `active-poll.ts` clears `applied`, so the next tick reads again, token or not.
- **A's "76 cases" of the pricing characterisation:** the expected file holds 75 cases, and the file has one meta test besides (76 tests then, 77 now). The step 5 record's sentence is corrected above.
- **C·H3** (`export --out` skips the global-state guard): by design. `--out` is the person's explicit path; it is subject to the same final-component rule as every forced write.

**Deferred (the register, one entry each).** The Defined workflow detail page, a strip row for an agent, and the operator approval and `$ref`/MCP gaps of the confirmation; the forced-write residuals (the instant between a check and the next system call, an orphan temporary in a swapped-away directory, a replacement that detection reports and cannot undo, the exclusive create's missing after-the-fact check, Windows); `list_directory`'s FIFO as `file`, `.git` in a search, an unbounded glob matcher; the liveLease wording; `resumeRun`'s `statSync` of the recorded root (`EACCES`); a degraded gate read cached for a TTL; the torn consent line; two credential-name lists; `stripTerminalControls`'s zero-width characters; `run_pins`'s index, shape and cap sentence; the table parser's cell trim; the test double's O(n) check; test gaps; and the report items that no fix addressed and that were not re-verified here (A·M-8, U01-3, P07a-2, P07a-3, T08b-2, T08b-3, B's picker and its low list, C's M-H2 to M-H4, M-R1, M-R2, M-C2, M-C3, M-C5, M-E3). The four older entries closed in place and the three updated are named at the top of the register section.

**Corrections to this record.** This section first said that the third sitting's fixes were "not done at the time of writing" and that a token budget and a detection "were being added"; they are `33266015` and `34151720`, and the sitting 1 residual, the sitting 3 paragraph, the fixed table, the deferred list and item 9 below now say so. The step 5 record said "21 and 76 characterised cases, written before the split and not edited after": it is 75 cases (77 tests), and the expected files were committed together with the splits (`589ac78f`, `b30fc395`), so git cannot show the order; the sentence now says so. A link to the step-3 register section had lost its heading's second half and is repaired. The step 5 record's list of open lows named a symlinked destination file and the pricing sentence: both are closed, and the list now says so.

**Needs the maintainer.**

1. **The pull request description** (a human edit) disagrees with the records and with the reviewed head: it says the full `pnpm gate` ran twice while the step 5 record says no single uninterrupted gate run exists on the final head; it says the commit trailers name "first Haiku, then Sonnet" (report A counted five Sonnet commits, 83 Haiku, one with no trailer, then 37 Sonnet); its "not verified" list omits the Windows job and the Sonar gate, both red at the reviewed head, and the claim that the acceptance run passed on a second try; and its commit count is out of date.
2. **Evidence nobody has produced:** the full `pnpm gate` on the final head, `lint:test-isolation` on a CI run (it never completed there because the workspace job hit its watchdog; the gate paragraph of the step 5 record says it passed locally), the Windows runbook rows 1 to 38 on real terminals, and the review's report that a local control run once rewrote `packages/core/src/tools/bounding.test.ts` to 101,718 lines (restored; the report marks it "needs confirmation", and it could not be checked here).
3. **Whether a hosted workflow's writes enter ADR-0138** (A·U01-1): an `auto` chat can run an edited `npm test` from a grant that a workflow's write should have outdated.
4. **Whether to build a withdraw command for an MCP consent** (A·U01-2): `appendRevocation` has no production caller, the Home card says "remember", the reference says "withdrawn".
5. **Whether ADR-0142 needs the separate security sitting it named while Proposed** (the ADR records that it was accepted without one).
6. **Whether a repository's `fs_scope = "full"` needs an operator-level approval step** (B·P1-7), beyond the confirmation that now names it.
7. **Whether the node page keeps its second, whole-text scrub** (it corrupts indented JSON where a header-named member holds an object; [home.md](../../reference/cli/home.md) promises it and two tests pin it).
8. **The `--force` id-shadowing product choice** (B·P05-4): replace the declaring file, refuse, or write the canonical name.
9. **The catalog scan's total decode cost** (B·P1-15, and the third sitting): answered by the token budget of `33266015` (a lower `MAX_CATALOG_SCAN_BYTES` and discovery off the UI thread were not built and are not needed for the bound), so nothing is owed unless a legitimate file ever exceeds the cap, where raising `MAX_YAML_TOKENS` is a one-constant change.
10. **The exact list of output member names that are masked whole** (A·P09-1, B·P1-14). It is the scrubber's own query names less `key` and `auth`, an exact list on purpose (a broader rule masks ordinary data); a security-posture decision the reviews asked the maintainer to confirm.
11. **Whether the Defined workflow detail page, the strip's agent row and the Active tab's node boundaries are built or dropped from ADR-0140.** Each is described as built by the ADR and is not; the 2026-11-24 note of that ADR says so.

### PR #102 merge checkpoint (2026-11-24)

**Merged to `main`: MVP-8 (the Home as hub) is complete.** The maintainer merged [PR #102](https://github.com/HodeTech/Relavium/pull/102) on 2026-11-24 at 08:04:46Z (11:04 in the maintainer's time zone) as
`c17e9763a2ad7745e3cbb41e1e84cca922e7c2d8`. Its Git tree, `42f45337167d9029263ab2404fda62771767e484`, is identical to head `f9cf2627`'s. `development` took the merge commit back (`c59d072d`) and
holds one commit `main` does not: `29d18159`, the [MVP-11](mvp-11.md) plan. The PR was opened on 2026-11-23 at 21:59Z (after midnight in the maintainer's time zone) and carried 157 non-merge commits
(`0a599a36..f9cf2627`; 485 files, +118,109 −3,860 lines). npm still serves `0.1.1`; the D59 release guard is unchanged.

What the PR carried:

- [x] **MVP-8's five steps** ([step 1](#mvp-8-step-1-implementation-record-2026-11-22), [2](#mvp-8-step-2-implementation-record-2026-11-22), [3](#mvp-8-step-3-implementation-record-2026-11-23),
  [4](#mvp-8-step-4-implementation-record-2026-11-23), [5](#mvp-8-step-5-implementation-record-2026-11-23)): the durable run record and its reads (migration `0022`), one run core for the shell and the Home with the
  lease-path fix, the Home hosting a run (`/run`, the native cards, the run view, the background leg and the exit guard), the management browsers (`/workflows`, the permissions tab), and the rest of the hub (the
  actionable strip, `/agents`, `/agent`, `/help`, the typed-slash rule, the `/import` and `models pricing` forms, and the media-parked run continued from the Home). Each step had its review rounds, and a
  separate security sitting where the D64 tier required one.
- [x] **The ADRs:** [0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) and [0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md)
  (accepted 2026-11-22, before any code), and the rendering ADRs [0141](../../decisions/0141-a-table-too-wide-for-its-grid-renders-as-records.md) (superseded by [0143](../../decisions/0143-a-wide-table-keeps-its-grid-and-records-are-the-last-resort.md)),
  [0142](../../decisions/0142-a-literal-search-is-linear-and-its-work-budget-charges-what-it-reads.md) and [0144](../../decisions/0144-fenced-code-is-highlighted-by-an-in-house-lexical-scanner.md); dated notes at the end of
  ADR-0035, 0048, 0084, 0115, 0139, 0140, 0143 and 0144 correct what the code did differently (nothing was rewritten).
- [x] **The answers to the review** ([the section above](#pr-102-review-corrections--2026-11-24)): three external reports (about 100 findings, each probed before it was classified), three independent security
  sittings that found real defects in the first fixes (the resume abort that cancelled a parked run, the swap that placed a replaced file elsewhere, the YAML cost), and the register entries for what stays open.
- [x] **The Sonar fixes:** the gate's reliability and security conditions (two bugs and ten bidi fixtures, then the one more bug, an `S2871` sort, and the three bidi fixtures that the review fixes introduced; `1ca7ff79`), and the maintainability findings the PR introduced (seven cognitive-complexity
  functions split, sixteen nested ternaries and six nested templates removed, a linear trailing-zero trim; `ae0326d9`, 60 files, read for equivalence before the gate).

**Final-head evidence, and what it does not show.**

- CI run `45322172313` on `f9cf2627` ran 29 jobs and **all 29 succeeded** (created 03:49:45Z, last job done 04:31:02Z, before the merge at 08:04:46Z); the pull request showed 30 passing checks and two skipped.
  The run on `04645e2e` was cancelled by the next push. Earlier heads had red runs, each answered: the pins and timeouts in the [review corrections](#pr-102-review-corrections--2026-11-24) (the provenance count, the
  workspace job's watchdog, the Windows hard-link test's limit) and `1bfb607d` (a Linux-only miss: a test tried a fixed forty poll positions of a walk, and it now tries every position up to the walk's last).
- **The whole local gate** (`pnpm gate --keep-going`: lint, build and format, the smokes, `test-acceptance-tools`, the workspace tests under the CI environment, the wire, usage and filesystem mutation lanes, the three
  secrets-mutation shards and the enforced coverage run) **passed on a still tree at the code head `ae0326d9`**, run from an isolated git worktree because the mutation controls refuse a tree that moves and other
  sessions were using the checkout. It closes the gap the [review corrections](#pr-102-review-corrections--2026-11-24) named ("no full `pnpm gate` run on the final head is claimed here"). The two commits after it
  are tests and documents (`04645e2e`: the sweep of every microtask position at which a cancel can reach the resume path; `f9cf2627`), and CI run `45322172313` is their evidence. The installed-CLI smoke is CI-owned.
- SonarCloud's gate on the pull request was **OK on `f9cf2627`** (reliability, security and maintainability A, duplication 0.4%, hotspots 100% reviewed; no bug and no vulnerability). It was red on earlier heads (reliability
  and security) until the fixes above. **138 smells stay open on the pull request by decision, all `MINOR`**: 132 `S7758`, 5 `S9382` and 1 `S6582`, each intentional and listed in the
  [register](../deferred-tasks.md#pr-102-review-2026-11-24--findings-answered-refuted-and-deferred) entry "SonarCloud on PR #102 at the merge". **SonarCloud's analysis of the merge commit on `main`** (`c17e9763`, 08:05:00Z) **finished: the gate is OK, with no bug and no vulnerability and 962 code smells** (886 before; 162 `S7758` are open on `main`, 132 of them
  this PR's). A status is per branch, so the pull request's marks do not reach `main`. **The merge commit's own `push` run (`45353015865`) was still running at 08:13Z** (its first nine jobs had succeeded, and the shards,
  the workspace checks, the coverage floor and the Windows jobs started at 08:09Z); its result is not claimed here, and its tree is the tree of the pull request's last run, which passed.
- **The conditional acceptance stays conditional.** Rows 1 to 38 of [the Windows interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md) (rows 1 to 16 are MVP-4's) have never been run by a person on
  Windows Terminal and the legacy console host; CI runs tests, not a console. The forced-write module's link, FIFO and race tests are skipped on Windows, so its behaviour there is untested.
- **What no fix addressed** is in the register and in the review record's "Needs the maintainer" list: whether a hosted workflow's writes enter ADR-0138's marks, a command to withdraw an MCP consent, whether ADR-0142
  needed the security sitting it named, `fs_scope = "full"` and an operator-level approval, the node page's whole-text scrub, the `--force` id-shadowing choice, the member-name list, and whether the Defined detail
  page, the strip's agent row and the Active tab's node boundaries are built or dropped. The forced-write residuals (Node has no `openat` or `renameat`) are registered with their limits.
- **The pull request's description is the text written before the review corrections** and was not rewritten after the merge. It says a "two-process gate-resolve test" (the tests are two interleaved engines in one
  process), that no single uninterrupted gate run exists on the final head (one does now), and that the trailers name "Haiku until the model was switched, Sonnet after" (the order is five Sonnet commits, 83 Haiku, one
  with no trailer, then Sonnet). This record and the register are the authority.

This checkpoint closes MVP-8's implementation, review, security and maintainer-merge gates except the Windows evidence and the maintainer decisions above. Pending-gate wording ("opened", "open for review",
"implemented on `development`") in the dated records above is historical and is superseded by this checkpoint. **[MVP-11](mvp-11.md) (one surface language for the CLI) is next** under
[the execution order](../current.md#next-work--the-cli-mvp): its Step 1 (decisions, ADRs, a real-terminal spike and a baseline, no product code) comes first. Phase 2.6, Phase 2.5.5 and milestone M3.5 remain open.

### PR #103 merge checkpoint (2026-11-28)

**Merged to `main`: MVP-11 (one surface language for the CLI) is complete.** The maintainer merged [PR #103](https://github.com/HodeTech/Relavium/pull/103) on 2026-11-28 at 21:38:04Z (00:38 on 2026-11-29 in the maintainer's time zone) as
`79479a62f056d06ee9e338d98ace46bfc9f8a613`. Its Git tree, `95bf4a70029ebd477ffd555731cfb3a440791720`, is identical to head `66e362a7`'s, and `development` was fast-forwarded to the merge commit, so the two branches have the same content.
The PR was opened on 2026-11-28 at 00:47Z and carried 108 non-merge commits (`c17e9763..66e362a7`; 1,244 files, +216,202 −30,509 lines, which counts the README images and their generator, the frames and the documents). npm still serves `0.1.1`; the D59 release guard is unchanged.

What the PR carried:

- [x] **MVP-11's ten units** ([plan](mvp-11.md), [implementation log](mvp-11/implementation-log.md)): the decisions and ADRs 0145 to 0148 (accepted 2026-11-24, before any code); the registry with a class for every command and the palette order; one hint grammar, one glyph
  table and the host-glyph set; the popup host and the four reports; the settings as popups (`/models`, `/mode`, `/effort`, `/permissions`); the flows and the first run as popups; the calm two-page Home and the chat's presentation; the sheets with a wait
  clock, the inspection popup, the Home's management popups, the Runs screen and the one-list `/mode`; the chat's transcript grid with a margin the host owns; and the close-out. Each unit had its review rounds and, where the D64 tier required one, a separate security sitting (unit 9: six sittings, then a differential against tmux by the maintainer's ruling).
- [x] **The close-out evidence** ([closeout-evidence.md](mvp-11/closeout-evidence.md)): of the 17 acceptance criteria, **5 are met, 2 met with a deviation, 8 partly met and 2 not met and owed** (13: nothing ran on a real Windows, iTerm2, VS Code or SSH terminal; 15: the usability
  protocol needs volunteers). The surface-language reference page, the glossary entries and four rewritten reference documents are in.
- [x] **The answers to the external review** (three reports, each claim checked by a read-only agent before it was acted on; about one in five was refuted or ruled), their fixes, and the register entries for what stays open (the [PR #103 review follow-ups](../deferred-tasks.md#mvp-11-pr-103-review-follow-ups-2026-11-28)).
- [x] **The CI findings of its first heads** and their fixes (closeout evidence, "CI on the pull request's first head"): tests that were only wrong on a slow runner, the worker-RPC timeout from a file that never yielded, and twelve SonarCloud bugs and twenty-two vulnerabilities.
- [x] **The README** with a pastel hero, two diagrams and a tour of the Home made of real frames (`assets/readme/`, its generator and a verifier of the hand-written GIF encoder), and an honest status table.
- [x] **The last three commits are about the tests' limits, not the product** (`395b8815`, `b29a0adc`, `66e362a7`): a limit in a test is a **ceiling on a hang, never a measure of speed** (`vitest.config.ts`: 60 s a test and a hook, 30 s for `expect.poll`; 37 named waits, 38 `waitFor` limits and 10 child watchdogs at 30 s), two tests that
  raced were fixed where they raced (`report-hosts` asserted "no popup" 30 ms before one opened; `openModelsPopup` opened with one `Enter`), and the causal controls' 15-second fence on every test of the files they run (`tools/causal-controls/timeout-setup.mjs`) was met by putting four limits back
  (`66e362a7`, the maintainer's commit). The rule and its evidence are in the closeout's CI table and the log's lessons.

**Final-head evidence, and what it does not show.**

- **No CI run on the final head is claimed.** The runs on the last four heads were: `2d6f7a8e` red (five tests on the default limits and one wall-clock bound), `395b8815` red (one test, the `/models` popup's wait), `b29a0adc` red in three secrets shards (the 15-second fence above; the run was cancelled by the next push) and
  `66e362a7`, the head that was merged, whose run (`46192569156`) and whose merge commit's run (`46192591449`) had **not finished** when this was written (the first jobs had succeeded); read them in the Actions tab. The merge commit's tree is the tree of `66e362a7`.
- **What was run locally.** The whole CLI suite under four workers and thirty busy loops (a closer imitation of the runner than the two-worker run before it, which passed where the runner failed): before the last fixes it failed once (`report-hosts`), after them it ran 1,132 files and 29,407 tests with none failing (894 s);
  the five other packages pass on the new limits; and the four secrets controls that use the two files the fence concerned pass (fixed, mutated, restored). **No full `pnpm gate` run on the final head is claimed.**
- **SonarCloud's gate on the pull request is OK** (read on 2026-11-29). Its analysis of the merge commit on `main` was not there yet (the last analysis of `main` is `c17e9763`'s, 2026-11-24); a status is per branch, so the pull request's marks do not reach `main`.
- **The conditional acceptance stays conditional.** Every live row of [the Windows interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md) (56 of its 59 rows are live, rows 1 to 16 are MVP-4's, 17 to 38 MVP-8's, 39 to 59 MVP-11's) is owed on real terminals; the usability protocol was not run; and rows 51 to 53 were derived from the
  reference, not observed.
- **Open decisions and deferrals** are in the register, not repeated here: the maintainer's list (gate messages on `--json`, the inline spinner against ADR-0145 §9, the 12-row inspection body, the approval card's chord tokens, the invisible-character set, History's roots, the approval card's chrome against its 12-row budget, `relavium run`'s refusal of a
  credential-store workspace, the Node 22.13 floor job, `plainTextRefusal`) and the unowned deferrals. **Two are new from the last commits:** the cause of the one `/models` popup miss on the runner was not found (the helper now repeats the line and names its tries and the Home's answer, and a retry is a remedy, not a diagnosis); and the 1,090
  `vi.waitFor` calls on vitest's one-second default and the wall-clock bounds that guard a cost's shape were left alone on purpose.

This checkpoint closes MVP-11's implementation, review, security and maintainer-merge gates except the real-terminal evidence, the usability protocol, the final-head CI read and the maintainer decisions above. Pending-gate wording ("in review", "open, not merged") in the dated records above is historical and is superseded by this checkpoint.
**MVP-5 (context and parity) is next** under [the execution order](../current.md#next-work--the-cli-mvp) and was **redesigned on 2026-11-29** (D85–D100; the plan is [mvp-5.md](mvp-5.md), the ADRs 0149 to 0158 are Proposed; nothing is built), then MVP-6, MVP-7, MVP-9 and MVP-10 (v0.2.0). Phase 2.6, Phase 2.5.5 and milestone M3.5 remain open.

### MVP-5 implementation and close-out evidence

MVP-5 adds the labelled context region, consented instructions under MVP-A16,
Notes, Skills, scoped rules, file Undo, waiting messages and standalone entry
options under MVP-A17, operator Settings and the Auto policy with an opt-in
reviewer. The [MVP-5 implementation record](mvp-5/implementation-log.md)
tracks unit acceptance and review. The [phase exit criteria](mvp-5.md#9-acceptance-and-exit-criteria)
cover final-head checks and the remaining evidence. Automatic OS confinement
has its own [platform qualification](mvp-5/implementation-log.md#u8-activation-evidence).
