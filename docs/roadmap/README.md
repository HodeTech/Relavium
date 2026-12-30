# Roadmap

> Status: Living

- **Related**: [current.md](current.md), [../product-constraints.md](../product-constraints.md), [../project-structure.md](../project-structure.md), [../tech-stack.md](../tech-stack.md), [../vision.md](../vision.md), [../decisions/README.md](../decisions/README.md), [../standards/README.md](../standards/README.md)

This directory is the **central map** for building **Relavium** — a multi-surface,
local-first AI agent workflow platform under the HodeTech org
(`github.com/HodeTech/Relavium`). It is the team's primary navigation aid: start
here to see the whole shape of the work, then follow a link into a single phase
file for the granular, ordered breakdown.

The roadmap is split into one file per phase so each phase carries its own scope,
ordered workstreams, acceptance criteria, in-phase milestones, and go/no-go gate
without the others churning. This README never duplicates that detail — it maps it:
the phase dependency graph, the phase index, the global milestone spine, the
critical path, and the cross-phase invariants that hold across every phase.

- **[current.md](current.md)** — what is active **right now** and the immediate
  next concrete actions. Read this first to know where the project actually stands.
- **[Public repository and open source review](phases/open-source-review.md)**
  covers continued visibility, rights, external contributions and the
  separate decision to recommend or publish a CLI package.
- **[phases/](phases/)** — one file per phase; each is a self-contained unit of
  work with an H1, a `> Status:` line, a goal, scope (in / explicitly out), an
  ordered work breakdown with per-workstream acceptance, in-phase milestones,
  dependencies, an exit gate, and risks.
- **[deferred-tasks.md](deferred-tasks.md)** lists planned follow-ups (`[ ]`). [Parked work](deferred-tasks-parked.md)
  (`[~]`) keeps unscheduled findings, later owners and triggers.
  [History](deferred-tasks-history.md) (`[x]`) records fixes, superseding decisions
  and declines. See [how to read the register](deferred-tasks.md#how-to-read-the-register)
  for the current split.

## How this roadmap is organized

### Two senses of "phase" — never conflate them

- **Product Phase 1 (local-first)** — the shippable product with **zero cloud
  dependency**: no account, no subscription, no server. Agents run on the user's
  machine; API calls go directly to LLM providers; privacy is a feature. Product
  Phase 1 spans **build phases 0 → 4** below
  ([product-constraints.md](../product-constraints.md)).
- **Product Phase 2 (managed inference, cloud and proposed Hub)** — optional, opt-in capabilities
  added *alongside*, never replacing, the local-first BYOK surfaces. Its execution work spans **build
  phases 5 → 6**. Real Managed integration and cloud execution remain hard-gated
  on all of Product Phase 1 being shipped and battle-tested by real users
  ([ADR-0008](../decisions/0008-local-first-phase-1-cloud-phase-2.md)). Per the
  **Option-B** decision ([ADR-0012](../decisions/0012-managed-inference-dual-mode.md)),
  Product Phase 2 is split so that **managed inference (build phase 5) ships first,
  decoupled from and ahead of cloud execution (build phase 6)**:
  - **Build phase 5 — managed inference** keeps the engine local. The
    [client plan](phases/phase-5-managed-inference.md) owns Relavium work.
    [ADR-0252](../decisions/0252-allow-isolated-managed-development.md) allows isolated work in parallel
    with Product Phase 1. The [review summary](phases/phase-5-managed-inference.md#review-evidence)
    distinguishes the requirements for isolated work, integration
    and release. [ADR-0251](../decisions/0251-align-managed-clients-and-account-ownership.md)
    proposes how Relavium, Portal and Catalog would divide responsibilities.
  - **Build phase 6 — cloud execution** adds server-side workers and
    integrates with the control plane. It follows Managed inference.
    [Ownership review](phases/phase-6-cloud-execution-portal.md#ownership-review)
    covers all workstreams and M7 before implementation.
  - **Build phase 7 — Hub and marketplace** is a [draft](phases/phase-7-hub-marketplace.md).
    It depends on the engine and authoring contracts and approved account and
    organization ownership. The Hub would distribute existing workflow and agent files.

  Throughout Product Phase 2, **BYOK stays first-class**: managed never deprecates
  BYOK, and no mode crosses silently
  ([ADR-0012](../decisions/0012-managed-inference-dual-mode.md)).

Milestones are **phase-relative**, never calendar dates. The isolated work
allowed by ADR-0252 leaves the release order unchanged.

### Engine-first build order

The engine is the critical path. Surfaces are built only after the engine is
proven, and the cloud layer only after Product Phase 1 is battle-tested. The
canonical dependency order is:

**`packages/shared` → `@relavium/llm` → `@relavium/core` → CLI → desktop → vscode → managed inference → cloud**

This mirrors [../project-structure.md](../project-structure.md) and the architecture
decisions. No surface code begins before the engine milestones (Phase 1 exit) are
met; the CLI exists in part to validate the engine API ergonomics — as the first
real consumer and the engine's regression harness — before UI complexity is
introduced. The two Product Phase 2 steps both sit behind the **same immovable
`LLMProvider`/`ExecutionHost` seams**: managed inference adds a new
`ManagedGatewayProvider` (engine stays local), and cloud execution adds a
`CloudExecutionHost` (engine runs server-side) — neither forks `@relavium/core`.

## Phase dependency graph

The graph shows the engine-first critical path through Product Phase 1
and the gates for real integration. Under **Option B**
([ADR-0012](../decisions/0012-managed-inference-dual-mode.md)), **managed inference
(Phase 5) is the first Phase-2 deliverable, decoupled from and ahead of cloud
execution (Phase 6)**.

```mermaid
flowchart LR
    subgraph P1["Product Phase 1 — local-first BYOK (no account, no cloud)"]
        direction LR
        P0["Phase 0<br/>foundations<br/>(shared schemas + CI)"]
        P1E["Phase 1<br/>engine + llm<br/>CRITICAL PATH"]
        P2["Phase 2<br/>CLI<br/>(first engine consumer)"]
        P25["Phase 2.5<br/>CLI consolidation<br/>(Home + modes + root-cause)"]
        P255["Phase 2.5.5<br/>hardening & remediation<br/>(parallel with 2.6, no gate)"]
        P26["Phase 2.6<br/>conversational authoring<br/>+ first-class CLI"]
        P27["Phase 2.7<br/>agent and workflow coordination"]
        P3["Phase 3<br/>desktop<br/>(Tauri agent center)"]
        P4["Phase 4<br/>VS Code<br/>(standalone ext)"]
        P0 --> P1E --> P2 --> P25 --> P26 --> P3 --> P4
        P26 -. "planned follow-up" .-> P27
        P25 -. "concurrent, non-blocking<br/>(remediates pre-2.6 code)" .-> P255
    end
    subgraph P2C["Product Phase 2 — managed inference, cloud and proposed Hub"]
        direction LR
        P5["Phase 5<br/>Managed clients · local engine<br/>isolated work allowed in Phase 1 (ADR-0252)"]
        P6["Phase 6<br/>cloud execution + portal<br/>(engine server-side)"]
        P7["Phase 7<br/>Hub and marketplace<br/>(draft)"]
    end
    P4 -. "real integration only<br/>P1 field use + R1 + P00-07 approval" .-> P5
    P4 -. "hard gate (ADR-0008)" .-> P6
    P26 -. "draft · account and organization contracts pending" .-> P7
    P5 -. "decoupled — P6 does NOT depend on P5<br/>(Option B · ADR-0012)" .-> P6

    classDef crit fill:#fde68a,stroke:#b45309,color:#000;
    classDef rev fill:#bbf7d0,stroke:#15803d,color:#000;
    class P1E crit;
    class P5 rev;
```

Product Phase 1 must ship and see field use before real Phase 5 integration
or Phase 6. [P00-07](phases/phase-5-managed-inference.md#p00-07-real-integration)
also requires R1 for each provider, merchant and processing controls,
reconciled decisions and explicit owner approval. The
dotted P5→P6 edge is **sequencing, not a dependency** — cloud execution does not
require managed inference, and managed inference ships without the cloud plane.

The engine packages (`@relavium/llm` + `@relavium/core`, Phase 1) are the single
critical-path node: every surface depends on them, and they have no surface above
them to lean on. Phase 0 exists only to make Phase 1 safe to start against a frozen
contract and a green CI gate.

## Phase index

| Phase | Objective | Depends on | Exit gate (one line) | Link |
|-------|-----------|------------|----------------------|------|
| **0** | Stand up the Turborepo + pnpm monorepo, land `packages/shared` (the Zod schemas + inferred types that are the single source of truth), and wire the tooling/CI/docs spine every later phase builds on. | — (build-order step 1) | Clean `pnpm install` + green `pnpm turbo run lint typecheck test` across all workspaces in CI; `@relavium/shared` round-trips the reference YAML with no drift; the `RunEvent` union matches the canonical colon-namespaced schema (type-level + runtime test); seam lint fence live. | [phases/phase-0-foundations.md](phases/phase-0-foundations.md) |
| **1** | Build the two engine packages everything depends on — `@relavium/llm` (the provider-agnostic `LLMProvider` seam, 3 adapters, fallback runner, cost) and `@relavium/core` (YAML→DAG, runner, checkpoint/resume, retry) — proven end-to-end from a Node harness. **The critical path.** | Phase 0 | A Node harness runs a 3-node workflow end-to-end with live streaming, canonical events, checkpoint/resume, retry, and provider fallback; all 3 adapters pass conformance (fixtures on PR, live nightly); no vendor type crosses the seam; zero platform imports. | [phases/phase-1-engine-and-llm.md](phases/phase-1-engine-and-llm.md) |
| **2** | Ship the `relavium` CLI as the **first real engine consumer** and the engine's **regression harness** — `run / list / logs / gate / status`, an `ink` TUI, and a deterministic `--json` CI mode. | Phase 1 | A 3-node workflow runs via `relavium run` with the live TUI; durable history powers `list`/`logs`/`status`; human-gate pause/resume works interactively and via `relavium gate`; `--json` NDJSON is asserted by a green no-TTY CI regression harness; keys live only in the keychain (or documented fallback); `npm i -g relavium` verified on macOS/Linux/Windows. | [phases/phase-2-cli.md](phases/phase-2-cli.md) |
| **2.5** | Consolidate the CLI into a conversation-first **Home** at the bare invocation, with a slash palette, reseat-less chat modes + per-tool approval, onboarding, and reasoning rendering — plus the bounded engine amendments and docs-debt Phase 2 deferred. Fixes the capability-gap root cause (advertised-but-unwired tools → bare `internal`). | Phase 2 | `relavium` (TTY) opens Home; `--json`/CI/non-TTY keep help + exit `0` (regression-harness proven); the built-in agent's tools actually work and `capability_unavailable` never surfaces as `internal`; modes + per-tool approval + mid-turn abort ship with no one-key bypass; the required ADRs are Accepted. | [phases/phase-2.5-cli-consolidation.md](phases/phase-2.5-cli-consolidation.md) |
| **2.5.5** | Close out the 373-finding 2026-07-19 full-project review's verified defects against the Phase 0–2.5 codebase and the already-merged 2.6 slices (2.6.C, 2.6.F) — engine/LLM/persistence hardening, MCP/secrets, the CLI operator-safety net, TUI terminal safety, docs accuracy, and CI/test-infrastructure. | Phase 2.5 (subject-matter lineage only — runs **concurrently with the active Phase 2.6** and blocks none of it) | All nine sub-streams (2.5.5.A–I) land or are explicitly re-deferred; the three CRITICAL findings — the unredacted tool-approval preview, the non-atomic chat-turn persister write, and unsanitized `relavium run` terminal output — are closed; no 2.6 workstream is blocked or re-sequenced. | [phases/phase-2.5.5-hardening-and-remediation.md](phases/phase-2.5.5-hardening-and-remediation.md) |
| **2.6** | Make the CLI a **first-class, Home-centric product** *(re-scoped 2026-07-08)*: a full-screen Home from which everything is managed (providers/keys, models, MCP, settings, workflows, agents, gates), a three-level run drill-down over attributed durable history, competitor-breadth tools (edit/search/find/todo/ask-user/working web search), settings + theming + `en`/`tr` localization, onboarding v2 with the Relavium-account stub, the run-ops resume follow-up — plus the original spine: promote the authoring core to a shared `@relavium/authoring` package and let a chat **author** standards-valid `.relavium.yaml`. Realizes *"Start as an agent. Ship the workflow. Own every run."* at the terminal. | Phase 2.5 | `relavium` (TTY) opens a full-screen Home managing everything — no routine task needs a shell subcommand, and the ADR-0049 `--json`/CI contract is byte-unbroken; a conversational request yields a strict-valid, catalog-validated workflow YAML; the toolbelt ships mode-gated behind a security-reviewed render contract; `{{ctx.*}}` lands; run history is attributed + drillable (list → run → node); `en`+`tr` ship with CI key-parity; the required ADRs are Accepted. | [phases/phase-2.6-conversational-authoring.md](phases/phase-2.6-conversational-authoring.md) |
| **2.6.5 — complete** | Core reliability remediation interlude — restore the guarantees of existing execution surfaces before the next remediation wave. | Between Waves 1 and 2 of the joint 2.5.5/2.6 execution order; see [current.md](current.md) | Complete with approved deferrals, PR #92 (2026-10-11): all seven exit criteria met, 49/51 items closed; approved residuals retain their triggers in the phase file and deferred register. | [phases/phase-2.6.5-core-reliability-remediation.md](phases/phase-2.6.5-core-reliability-remediation.md) |
| **2.7 — [qualification open](phases/phase-2.7/README.md#review-checkpoint)** | Coordinate individual agents and adaptive teams. [Design, test, operate and compare workflows](phases/phase-2.7-agent-workflow-coordination.md#p27-m) from scratch or from verified work. | [Phase 2.6 delegation, lineage and composition](phases/phase-2.7-agent-workflow-coordination.md#dependencies-and-phase-ownership) | Both CLI hosts qualify 100 and 200 distinct workers with bounded concurrency, authorized exchange, selective repair and recoverable results. Verify repeated agent and workflow outcomes. | [phases/phase-2.7-agent-workflow-coordination.md](phases/phase-2.7-agent-workflow-coordination.md) |
| **3** | Ship the Tauri v2 desktop **agent-management center**: ReactFlow canvas, live run monitoring, local SQLite history, OS keychain — offline, no account. **NOT an IDE** ([ADR-0007](../decisions/0007-desktop-is-not-an-ide.md)). | Phase 2.6 | Signed builds on macOS/Windows/Linux launch to a working agent center; build + run a 3-node workflow on the canvas with live streaming and per-node cost — all offline; SQLite history supports trace/Gantt/replay/retry-from-node; gates pause/resume; no secret crosses into the WebView; ADR-0010 perf gate passes; per-platform Playwright e2e green. | [phases/phase-3-desktop.md](phases/phase-3-desktop.md) |
| **4** | Ship the standalone VS Code extension that **bundles `@relavium/core` in-process**: right-click run, sidebar + status-bar monitor, human-gate webview — with **no desktop app required**. Closes Product Phase 1. | Phase 3 | With only the extension installed: right-click a file → pick a workflow → watch streaming in the sidebar/status bar → approve a gate in a webview → run completes; same canonical events + same local SQLite history as CLI/desktop; keys only in `SecretStorage`; import-zone check passes; `relavium.relavium` published and installs on macOS/Windows/Linux. | [phases/phase-4-vscode.md](phases/phase-4-vscode.md) |
| **5** | **Product Phase 2 — Managed inference clients.** Device approval, official model selection, the local gateway adapter, usage and consent across supported hosts. | [Isolated development](../decisions/0252-allow-isolated-managed-development.md) under P00-08. Real integration under P00-07 requires [Product Phase 1](../decisions/0008-local-first-phase-1-cloud-phase-2.md) shipped and field-tested plus [R1 and all other review conditions](phases/phase-5-managed-inference.md#p00-07-real-integration). | Installed-client evidence shows explicit selection, local execution, safe interruption and intact BYOK. Record joint release approval separately. | [Client work](phases/phase-5-managed-inference.md) |
| **6** | **Product Phase 2 — cloud execution and control-plane integration.** Share the engine and consume approved accounts, permissions and usage contracts. | Product Phase 1 shipped and field-tested under [ADR-0008](../decisions/0008-local-first-phase-1-cloud-phase-2.md). Resolve [ownership](phases/phase-6-cloud-execution-portal.md#ownership-review) at R5-00 and in a separate cloud proposal. | Verify replay, triggers and gate decisions, tenant isolation, usage reconciliation, security review and account-free local operation. | [Phase 6](phases/phase-6-cloud-execution-portal.md) |
| **7** | **Product Phase 2 — Hub and marketplace (draft).** Discover and share agents and workflows. | Phase 2.6 and approval of the [account and organization contracts](phases/phase-7-hub-marketplace.md#dependencies). Ownership remains open. | Proposed [milestones](phases/phase-7-hub-marketplace.md#milestones) cover discovery, installation, publishing and private registries. | [Phase 7](phases/phase-7-hub-marketplace.md) |

## Global milestone spine

The milestones are the cross-phase checkpoints the whole plan is anchored on. Each
is achieved by specific workstreams inside one phase (the workstream ids are local
to that phase's work breakdown).

| ID | Milestone | Product phase | Achieved by (phase · workstreams) |
|----|-----------|---------------|-----------------------------------|
| **M0 ✅** | **Foundations green** *(achieved 2026-06-04)* — monorepo + tooling + CI are green on a clean checkout; `@relavium/shared` exports the full Zod schema set and round-trips the reference YAML with no drift; the canonical `RunEvent` union (`sequenceNumber`, `cost:updated`) is pinned by a type-level + runtime test; the no-vendor-type seam fence is live; `@relavium/db` is scaffolded. | 1 | Phase 0 · 0.A–0.I *(done, PR #1–#3)* |
| **M1 ✅** | **LLM seam proven** *(achieved 2026-06-07, PR #9)* — `@relavium/llm`'s provider-agnostic `LLMProvider` seam with 3 adapters (Anthropic, the OpenAI-compatible adapter serving OpenAI + DeepSeek, Gemini), all passing one shared conformance suite (fixtures on PR, live nightly reserved/pending keys); no vendor SDK type crosses the seam. The `FallbackChain` runner (1.K, PR #13) and the cost tracker (1.B) have since landed, completing 1.m2. (Built **first** per the engine-first order — the engine's `AgentRunner` depends on it.) | 1 | Phase 1 · `@relavium/llm` seam + 3 adapters — conformance green at **1.J** (1.G–1.J; FallbackChain + cost tracker at 1.m2 / 1.B, 1.K) |
| **M2 ✅** | **Engine end-to-end (critical-path milestone)** *(achieved 2026-06-16, PR #27)* — `@relavium/core` parses YAML→DAG and runs it (the `WorkflowEngine` + `AgentRunner` over all node types, emitting canonical events through the `RunEventBus`, with checkpoint/resume, retry, the deterministic expression sandbox, and the pre-egress budget governor), with the M1 seam wired in; the 1.U Node harness runs a workflow end-to-end with live streaming, checkpoint + cross-process resume, retry, and a provider fallback. Zero platform-specific imports. | 1 | Phase 1 · `@relavium/core` parser + runner + checkpoint/resume + retry + **expression sandbox (1.AB) + budget governor (1.AC)** + Node harness (1.L–1.U, all landed); the agent-first sub-spine (1.V–1.AA) lands in parallel (1.m5) |
| **M3 ✅** | **CLI + engine regression harness** *(achieved 2026-06-23, PR #43)* — the `relavium` CLI drives the engine end-to-end with a live `ink` TUI and a deterministic `--json` CI mode; a small fixture suite runs in CI on every engine change as the agreed regression gate for Phases 2.5–6. (Phase 2 shipped complete as **v0.1.1**, PR #58; the CLI consolidation/authoring work continues in Phases 2.5–2.6 before M4.) | 1 | Phase 2 · 2.D (run wiring), 2.F (`--json` / CI mode), 2.K (regression harness) |
| **M3.5** | **CLI MVP — `relavium` v0.2.0 on npm** *([released 2026-12-24](phases/mvp-10.md#verified-publication), decision D58)* — a new user installs the CLI, onboards with any of the four providers, chats with an agent that reads, searches, edits and runs commands under approval with diffs, authors workflows conversationally, runs them and sees their outputs, manages runs and sessions, completes [provider, model and MCP management](phases/mvp-9.md) from the Home, and reaches the web under the chat egress authority. Includes [MVP-12](phases/mvp-12.md) for readability, recovery, effective access, [live model choice](phases/mvp-12/worker-choice.md), [dynamic workflows](phases/mvp-12/dynamic-workflows.md), [agent continuity](phases/mvp-12/agent-continuity.md), [chat history](phases/mvp-12/chat-history.md), [editable and automatic chat titles](phases/mvp-12/chat-titles.md), [usage](phases/mvp-12/usage-and-budgets.md) and [Diagnose mode](phases/mvp-12/diagnose-mode.md), with [manual and website checks](phases/mvp-12/manuals.md) before release. Follow the order for MVP-1…MVP-12 in [current.md](current.md#next-work--the-cli-mvp) (MVP-11, the CLI's surface language, was added 2026-11-24 by D79; [plan](phases/mvp-11.md); MVP-5, context and parity, was re-planned under D85–D101 on 2026-11-29 and 2026-11-30, [plan](phases/mvp-5.md)); it closes 2.6.F's release clause and M2.6-1, and takes slices of Phase 2.6 and the paused Wave 3 of Phase 2.5.5 without closing either phase. | 1 | Phase 2.6 · slices of 2.6.A/B/D/E/G/H/I/J/K/L/M/N/O/Q + the [CLI MVP additions](phases/phase-2.6-conversational-authoring.md#cli-mvp-additions--2026-11-04); Phase 2.5.5 · recorded Wave 3 splits |
| **M2.5.5** | **Hardening & remediation review closed** — the 373-finding 2026-07-19 full-project review's verified defects against the Phase 0–2.5 codebase (and the merged 2.6.C/2.6.F slices) are resolved or explicitly re-deferred; the three CRITICAL findings (an unredacted tool-approval preview, a non-atomic chat-turn persister write, unsanitized `relavium run` terminal output) are closed. Runs **concurrently with Phase 2.6** — not a gate on M4/Phase 3, and not itself gated by any 2.6 workstream. | 1 | Phase 2.5.5 · 2.5.5.A–2.5.5.I |
| **M2.7** | **Agent and workflow coordination** — an operator can steer, verify and recover a team's work and turn a supported procedure into a tested workflow. | 1 | Phase 2.7 · [Milestones](phases/phase-2.7-agent-workflow-coordination.md#milestones) and [exit gate](phases/phase-2.7-agent-workflow-coordination.md#exit-gate) |
| **M4** | **Desktop agent-management center** — a signed, offline, no-account Tauri v2 app: ReactFlow canvas with all node types, live execution theater, gate overlay, local SQLite history (trace/Gantt/replay/retry-from-node), OS keychain; ADR-0010 perf gate + per-platform e2e green. | 1 | Phase 3 · 3.K (packaging), 3.L (e2e + perf gate), 3.P (sign-off) |
| **M5** | **Product Phase 1 complete** — the standalone VS Code extension is shipped to the Marketplace: right-click run, live monitoring, human-gate webview, **no desktop app required**, same engine + events + SQLite history as the other surfaces. | 1 | Phase 4 · 4.E (right-click run), 4.H (gate webview), 4.K (Marketplace publish) |
| **M6** | **Managed inference shipped.** The installed client can opt into Managed with local execution. BYOK stays independent. Under the proposed split, Portal would coordinate joint approval. | **2** | [Phase 5 client exit](phases/phase-5-managed-inference.md#milestones-and-exit) and a separate joint release decision |
| **M7** | **Joint cloud release after M6.** Relavium supplies client and engine parity evidence. The approved execution and control-plane owners supply dispatch, replay, permissions, account and audit evidence. | **2** | [Phase 6](phases/phase-6-cloud-execution-portal.md#milestones) · 6.A–6.L and product owner approval |

## Critical path

> **The critical path is the engine: Phase 1 (`@relavium/llm` + `@relavium/core`).**
> Phase 0 only de-risks it; every surface (Phases 2–4) and both Product Phase 2
> layers — managed inference (Phase 5) and cloud execution (Phase 6) — sit on top of
> it. A slip in Phase 1 slips everything. This is why the build order is engine-first
> and why the CLI (Phase 2) follows immediately as the first real consumer and
> regression harness — to prove the engine API ergonomics before any UI complexity,
> and to keep the engine green through every later phase. The two Phase-2 layers both
> attach behind existing seams and **do not depend on each other**: per Option B
> ([ADR-0012](../decisions/0012-managed-inference-dual-mode.md)), managed inference
> (M6) ships first and decoupled from cloud execution (M7). Phase 2.5.5 (hardening &
> remediation) sits off this path entirely — it runs concurrently with Phase 2.6,
> remediating code that already shipped, and carries no blocking edge into or out of
> Phase 2.6 in the dependency graph above.

```mermaid
flowchart LR
    M0(("M0<br/>foundations")) --> M1(("M1<br/>LLM seam"))
    M1 --> M2(("M2<br/>engine e2e"))
    M2 --> M3(("M3<br/>CLI harness"))
    M3 --> M4(("M4<br/>desktop"))
    M4 --> M5(("M5<br/>VS Code<br/>= P1 done"))
    M5 -. "P00-07 for real integration<br/>separate release approval" .-> M6(("M6<br/>Managed clients shipped<br/>local engine"))
    Sim["ADR-0252 · Phase 5 simulations during Product Phase 1<br/>no integration or release authority"]
    M5 -. "hard gate (ADR-0008)" .-> M7(("M7<br/>cloud + portal"))
    M6 -. "decoupled — sequencing,<br/>not a dependency (ADR-0012)" .-> M7

    classDef crit fill:#fde68a,stroke:#b45309,color:#000;
    classDef rev fill:#bbf7d0,stroke:#15803d,color:#000;
    class M1,M2 crit;
    class M6 rev;
```

## Cross-phase invariants

These hold in **every** phase; each phase's exit gate re-verifies the ones it
touches. They are the contract that lets the engine phases (0–6) share one engine
without drift.

1. **One engine, no fork.** `@relavium/core` + `@relavium/llm` are the only execution
   engine. Every surface (CLI, desktop, VS Code) and both Product Phase 2 layers
   *consume* the same engine: managed inference attaches a new `ManagedGatewayProvider`
   behind the `LLMProvider` seam with the engine **local** (Phase 5,
   [ADR-0012](../decisions/0012-managed-inference-dual-mode.md)), and cloud-only
   behavior lives behind the `ExecutionHost` seam (Phase 6) — never in a parallel
   engine ([ADR-0008](../decisions/0008-local-first-phase-1-cloud-phase-2.md)).
2. **No vendor type crosses the LLM seam.** Only Relavium/Zod types cross the
   `LLMProvider` seam; provider SDK imports are confined to
   `packages/llm/src/adapters/*`. The import-zone lint fence is scaffolded in
   Phase 0 and enforced from Phase 1's first adapter import
   ([ADR-0011](../decisions/0011-internal-llm-abstraction.md),
   [code-style-typescript.md](../standards/code-style-typescript.md)).
3. **Zero platform-specific imports in the engine.** `@relavium/core` runs identically
   in Node, the Tauri WebView, the VS Code extension host, and (Phase 6) the Bun API
   — verified since Phase 1, relied on for bundling in Phase 4 and cloud hosting in
   Phase 6. (Managed inference in Phase 5 keeps the engine local — only LLM egress is
   proxied — so it adds no new host.)
4. **One canonical `RunEvent` union.** The colon-namespaced events with `sequenceNumber`
   and the `cost:updated` payload are encoded once in `@relavium/shared` (Phase 0).
   Every surface and both transports (in-process/IPC and HTTP SSE) emit the *same*
   union ([sse-event-schema.md](../reference/contracts/sse-event-schema.md)).
5. **One Drizzle schema, two dialects.** A single Drizzle schema targets local SQLite
   (Phases 2–4) and cloud Postgres (Phase 6) with no fork; cost is always stored as
   integer micro-cents, never floats ([ADR-0005](../decisions/0005-sqlite-drizzle-local-postgres-cloud.md),
   [database-schema.md](../reference/shared-core/database-schema.md)).
6. **Secrets never leak across a boundary.** API keys live only in the OS keychain
   (or the documented headless/`SecretStorage` equivalent), are resolved at call time,
   and never appear in the WebView, logs, `--json`/SSE event payloads, run records, or
   exported YAML ([ADR-0006](../decisions/0006-os-keychain-for-api-keys.md),
   [local-first-and-security.md](../architecture/local-first-and-security.md)).
7. **Local-first BYOK, no account, through Phase 1.** Phases 0–4 require no cloud, no
   account, no server. Both Product Phase 2 layers (managed inference, Phase 5; cloud
   execution, Phase 6) are additive and must never break this — each phase's exit gate
   re-verifies that every Phase 1 surface still runs fully locally, unchanged. **BYOK
   stays first-class:** managed inference never deprecates BYOK, and no mode crosses
   silently — a BYOK user is never billed without an explicit managed opt-in
   ([product-constraints.md](../product-constraints.md),
   [ADR-0012](../decisions/0012-managed-inference-dual-mode.md)).
8. **The desktop is an agent-management center, not an IDE.** No code editor, file
   browser, or terminal; inline code review belongs to the VS Code extension. A
   scope-regression e2e guards this in Phase 3
   ([ADR-0007](../decisions/0007-desktop-is-not-an-ide.md)).
9. **Workflow files are git-native.** `.relavium/*.relavium.yaml` and `.agent.yaml`
   are first-class artifacts designed to be committed, PR'd, and reviewed; every
   surface round-trips them and strips secret references on export
   ([ADR-0009](../decisions/0009-git-native-workflow-yaml.md)).
10. **Engine gaps fold back, never get papered over.** Any engine ergonomics gap a
    surface discovers is filed as a Phase 1 amendment and re-tested in the CLI
    regression harness — never patched as a surface-only workaround.

## Conventions for this roadmap

- No YAML front-matter. Each file leads with an H1 and a `> Status:` line, then
  bold **Related** links, then the body. Headings are sentence case.
- File and link names are kebab-case; internal links are **relative** so they
  resolve on GitHub. Reference, architecture, and decision docs are cited by link —
  this roadmap maps them, it does not duplicate them (one canonical home per artifact).
- Milestones are **phase-relative** (no calendar dates); ISO dates are used only for
  the `> Last updated:` line in [current.md](current.md).
- Mermaid is used where a graph or sequence clarifies a dependency.
- Product Phase 2 content is marked explicitly so it is never mistaken for shipped
  Phase 1 behavior.
