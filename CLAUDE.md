# Claude agent guide — Relavium

This file is the entry point for Claude-based AI agents (Claude Code, the Claude
API, subagents) working in this repository. Read it fully before taking any
action. Other AI agents should read [AGENTS.md](AGENTS.md), which points back here.

## What this project is

**Relavium** is a multi-surface, **local-first** AI agent platform — a
product of **HodeTech** ([github.com/HodeTech/Relavium](https://github.com/HodeTech/Relavium)).
*Start as an agent. Ship the workflow. Own every run.* You begin in a conversational
**agent session** — a first-class engine entry point on every surface (CLI `relavium chat`,
a desktop chat tab, a VS Code coding-assistant) — and graduate that session into a
multi-agent, multi-model **workflow** authored as **git-committable YAML**, run across a
Tauri desktop app, a VS Code extension, and a CLI. Both entry points — `AgentSession` and
`WorkflowEngine` — sit on one **pure-TypeScript engine shared by every surface**, reusing the
same tool registry, `@relavium/llm` seam, and event bus. See
[ADR-0024](docs/decisions/0024-agent-first-entry-point-agentsession.md) and
[ADR-0026](docs/decisions/0026-session-export-to-workflow.md).

The [project structure](docs/project-structure.md#packages) lists the six shared
packages with manifests in this **Turborepo + pnpm monorepo** and the planned UI library.

| Package / App | What it is |
|---------------|-----------|
| `packages/shared` (`@relavium/shared`) | Zod schemas + inferred types — the single source of truth (workflow/agent/run-event/config). |
| `packages/llm` (`@relavium/llm`) | Relavium's **own** multi-LLM abstraction: the `LLMProvider` seam + thin hand-rolled adapters over the official provider SDKs. No Vercel AI SDK, no LangChain. |
| `packages/core` (`@relavium/core`) | **The engine** — YAML→DAG parse, runner, checkpoint/resume, retry. **Zero platform-specific imports.** The most important package. |
| `packages/db` (`@relavium/db`) | Drizzle schema + migrations — same schema for SQLite (local) and Postgres (cloud). |
| `packages/mcp` (`@relavium/mcp`) | The inbound MCP client — the SDK-fenced package and the `http`/`sse`/`websocket` transports behind the SSRF floor. (The dependency-free JSON-Schema→Zod compiler moved to `@relavium/shared` — [ADR-0092](docs/decisions/0092-output-schema-is-validated-by-the-compiler-we-already-own.md) §1.) |
| `packages/authoring` (`@relavium/authoring`) | Shared validation and review of generated agents and workflows. |
| `packages/ui` | Planned shared React components. This placeholder has no manifest. |
| `apps/desktop` | Placeholder for the Tauri v2 agent-management center with a canvas and run monitoring. |
| `apps/cli` | Terminal CLI (`commander.js` + `ink`). The engine's first real consumer + regression harness. |
| `apps/vscode-extension` | Placeholder for the standalone extension that will bundle the engine. |

The **Product Phase 2** execution API and web control plane have no assigned
app paths here. [Service ownership](docs/roadmap/phases/phase-6-cloud-execution-portal.md#ownership-review)
is proposed pending R5-00 and a separate cloud decision.

A run executes in one of **three execution modes** behind the one `LLMProvider` seam —
**local** (BYOK, the Phase-1 default), **cloud** (BYOK-central, Phase 2), and **managed**
(Relavium's own keys via a metered egress gateway; engine still runs locally, Phase 2). The
engine is identical across all three. See [ADR-0012](docs/decisions/0012-managed-inference-dual-mode.md) to [ADR-0015](docs/decisions/0015-managed-mode-data-handling-and-compliance.md)
and [docs/architecture/managed-inference.md](docs/architecture/managed-inference.md).

**Status (2026-12-24): the CLI MVP is published.** Phase 1 (engine and LLM) is complete; Phase 2
(CLI) is feature-complete and `relavium@0.2.0` is the published version; Phase 2.5 (CLI Consolidation) is
complete (M2.5-4, PR #69, 2026-07-08); Phase 2.6.5 (Core reliability) is complete with approved deferrals
(49/51, PR #92, 2026-10-11). Phase 2.5.5 (Hardening and Remediation): Waves 0–2 are merged (Wave 2: PR #94),
Wave 3 Steps 1–8 are merged (PR #95, 2026-10-18), and PR95, 9a.1, 9a.2a, 9a.2b, NI, 9b.1 and 9b.2 are
accepted and on `main` since the `development`→`main` checkpoint (PR #96, merged 2026-11-04). **On 2026-10-26 the maintainer paused Wave 3 — Steps 9c–19 are pending, not
declined — and put the CLI MVP first:** `relavium` v0.2.0 on npm (milestone M3.5), originally ordered as MVP-1…MVP-10 in
[current.md](docs/roadmap/current.md#next-work--the-cli-mvp) under decisions D58–D72 (ruled 2026-11-04), plus MVP-11
(2026-11-24, D79–D82; below).
Phase 2.6 (Conversational Authoring and the First-Class CLI) is in progress: 2.6.C and 2.6.F are done
(2.6.F's release clause closed with v0.2.0) and 2.6.Q P1–P5 landed; the MVP takes slices of the rest.
**MVP-1 is accepted (2026-11-06) and on `main` with the second checkpoint (PR #97, merged 2026-11-07).
MVP-2 is complete and on `main` through PR #98 (`0db4c940`, merged 2026-11-11), including all four steps,
review corrections, separate security sittings and passing combined CI.**
See the [merge checkpoint](docs/roadmap/phases/phase-2.6-conversational-authoring.md#mvp-2-merge-checkpoint-2026-11-11).
**MVP-3, with MVP-3b, MVP-3c and MVP-3d, is complete and on `main` through PR #99 (`002dda58`, merged
2026-11-18):** editing and search tools, trustworthy approval previews and tool-call rendering v2, native metadata
preservation, the built-in editing grant and startup-mode settings (MVP-3's three steps); the docked approval card,
honest chat modes and refusals that return to the model (MVP-3b: [ADR-0129](docs/decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md),
[ADR-0130](docs/decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md), [ADR-0131](docs/decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md),
[ADR-0117](docs/decisions/0117-a-denied-tool-call-returns-to-the-model.md)); an interrupted turn that stays as a content-free marker (MVP-3c,
[ADR-0119](docs/decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md)); `ask_user`, whose question and answer are kept with the
session (MVP-3d, [ADR-0132](docs/decisions/0132-the-model-can-ask-the-user-a-structured-question.md) and
[ADR-0133](docs/decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md)); the native write-admission proof
([ADR-0126](docs/decisions/0126-native-write-admission-and-recovery-keep-explicit-lifetime-proof.md)), the macOS write-metadata correction
([ADR-0127](docs/decisions/0127-macos-write-metadata-has-distinct-parent-and-file-profiles.md)) and the content-free tool receipts
([ADR-0128](docs/decisions/0128-content-free-tool-receipts-ground-later-chat-turns.md)); every approval answer key as a Ctrl chord
(`Ctrl+Y`/`Ctrl+G`+Enter/`Ctrl+N`/`Ctrl+R`); and the approval card's full view (`[v]`) and `/details` rebuilt as one readable
screen ([ADR-0134](docs/decisions/0134-the-full-view-and-the-tool-details-are-one-readable-inspection-screen.md)). The independent reviews and separate
security sittings are recorded in the phase register. The [MVP-3 merge checkpoint](docs/roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-merge-checkpoint-2026-11-18) owns the evidence and its two CI
observations: the required `coverage` job stopped at its 45-minute limit on the final head in both runs, so no green final-head
coverage run exists (the merge commit's identical tree passed it in 41 min 10 s); and one acceptance-tool test hit its 10-second
limit in the first attempt of the merge commit's push run, which a re-run (attempt 2, success) cleared. SonarCloud's gate is OK on
the PR and on `main`. **PR #100 (`1e71f652`, merged 2026-11-18) then put the native adapter's first increment on `main`** (concurrent
processes on one operator home wait for the staging inventory's allocation claim instead of failing a write,
[ADR-0135](docs/decisions/0135-concurrent-processes-on-one-operator-home-wait-for-the-allocation-claim.md)) with CI once per commit and a coverage run narrowed to
`packages/`. Its final-head run `2ce6a252` passed all 29 jobs; the docs-only final head `639134b2` was merged before its own run finished, and that run
(`44424575691`) and the merge commit's (`44424607930`) then completed and passed. The separate [Linux parent snapshot review](docs/roadmap/deferred-tasks-history.md#native-adapter-review) closed on 2026-12-16 (the
[PR #100 merge checkpoint](docs/roadmap/phases/phase-2.6-conversational-authoring.md#pr-100-merge-checkpoint-2026-11-18) owns the evidence). **MVP-4 is complete and on `main` through PR #101 (`0a599a36`, merged 2026-11-21):** steps 1–7 (steps 1–4 on 2026-11-19; step 5, the `/permissions` sheet, on 2026-11-20 and 21; step 6, `Esc` out of the full view, on 2026-11-21 with two review rounds and two security sittings; step 7, the Home entry points, on 2026-11-21 with two review rounds and two security sittings; [ADR-0137](docs/decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md), Accepted 2026-11-20, steps 5 to 7), with
[ADR-0115](docs/decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md),
[ADR-0118](docs/decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) and
[ADR-0136](docs/decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md) accepted: all seven steps (engine floor; interrupt
keymap and continue checkpoint; command permissions; the command card with `/permissions`; the permissions sheet; `Esc` out of the full view; the Home entry points)
are in with two review rounds each, three for step 5. In `auto` only the operator's
own remembered or session-approved commands skip the card, never the repository's allowlist (the maintainer's ruling on the second round's security
sitting). **PR #101 (`development`→`main`) was opened on 2026-11-21**, and its review (three reports) was answered the same day by corrections before the merge:
[ADR-0138](docs/decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) records a file write per project so that a remembered command asks again
after it, and the phase record's [PR #101 review corrections](docs/roadmap/phases/phase-2.6-conversational-authoring.md#pr-101-review-corrections--2026-11-21) lists what was
fixed, refuted, deferred and what needs a human (the [implementation record](docs/roadmap/phases/phase-2.6-conversational-authoring.md#mvp-4-implementation-record) owns progress).
The final head `9e77ff04` passed all 30 CI checks, and SonarCloud's gate went OK after one reliability bug and 15 small findings were fixed; the maintainer merged, and the
[PR #101 merge checkpoint](docs/roadmap/phases/phase-2.6-conversational-authoring.md#pr-101-merge-checkpoint-2026-11-21) records the evidence and what is still owed (above all the Windows
runbook rows 1–16 on real terminals). **MVP-8 (the Home as hub) is complete and on `main` through [PR #102](https://github.com/HodeTech/Relavium/pull/102) (`c17e9763`, merged 2026-11-24):** its five steps ([ADR-0139](docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) and [ADR-0140](docs/decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md), Accepted 2026-11-22; the markdown, table and code rendering ADRs 0141 to 0144), the answers to three external review reports and three security sittings (the phase record's "PR #102 review corrections"), and the Sonar fixes. The final head `f9cf2627` passed all 29 CI jobs (30 checks on the pull request) and SonarCloud's gate on the pull request was OK; the whole local gate passed on a still tree at the code head `ae0326d9`. The [PR #102 merge checkpoint](docs/roadmap/phases/phase-2.6-conversational-authoring.md#pr-102-merge-checkpoint-2026-11-24) owns the evidence and what is still owed (above all the Windows runbook rows 1–38 on real terminals, and the maintainer decisions the register lists). **MVP-11 (one surface language for the CLI) is complete and on `main` through [PR #103](https://github.com/HodeTech/Relavium/pull/103) (`79479a62`, merged 2026-11-28 at 21:38Z): units 1 to 10 were built** (the decisions and ADR-0145 to ADR-0148; the registry and the palette order; the language; the popup host and the reports; the settings popups; the flows and the first run as popups; unit 7: the calm Home as two pages with a directory-scoped work page, the chat's presentation, `r` run-again, the unreadable-run card, `@` file picking on the Home; unit 8: the sheets with a wait clock, the inspection popup, the Home's `/workflows`, `/agents`, `/permissions` and `/help` as popups with the Runs screen, and the one-list `/mode`; and unit 9: the chat's transcript grid, a margin the host owns and a content column on the Home's grid, with a screen filter and a measure that count what a terminal draws; and unit 10: the close-out evidence, the surface-language reference page, the owed ADR notes and the pull request), each after review rounds and focused security sittings (unit 9 took six sittings; its last wave was verified by a systematic differential against tmux, not by a seventh sitting, by the maintainer's ruling); **the close-out evidence ([closeout-evidence.md](docs/roadmap/phases/mvp-11/closeout-evidence.md)) records what is met (5 of 17 criteria), met with a deviation (2), partly met (8) and owed (2: the real-terminal rows and the usability protocol), and the [PR #103 merge checkpoint](docs/roadmap/phases/phase-2.6-conversational-authoring.md#pr-103-merge-checkpoint-2026-11-28) the merge: no CI run on the final head `66e362a7` is claimed (its run and the merge commit's had not finished), SonarCloud's gate on the pull request is OK, and the tests' time limits were reset by one rule (a limit is a ceiling on a hang, not a measure of speed; the causal controls fence every test of their files at 15 s)**. The plan is [docs/roadmap/phases/mvp-11.md](docs/roadmap/phases/mvp-11.md), the unit 9 plan and its rulings are [docs/roadmap/phases/mvp-11/unit-9-plan.md](docs/roadmap/phases/mvp-11/unit-9-plan.md) and the running record is [docs/roadmap/phases/mvp-11/implementation-log.md](docs/roadmap/phases/mvp-11/implementation-log.md). At the MVP-11 merge, npm served `0.1.1`. Exact status lives in [current.md](docs/roadmap/current.md).
On 2026-11-08 the maintainer made the full-screen Home the interactive product: the user types `relavium` and
does everything there, and subcommands stay for scripting ([ADR-0122](docs/decisions/0122-the-home-is-the-interactive-product.md)).
MVP-2 delivers readable replies, native provider setup, project initialization and safe session resume around it.

MVP-5 is complete on `main` through [PR #104](https://github.com/HodeTech/Relavium/pull/104)
(`670c2386`); platform qualification governs automatic confinement activation. See the
[MVP-5 merge checkpoint](docs/roadmap/phases/mvp-5/implementation-log.md#pr-104-merge-checkpoint-2026-12-05).
MVP-6 (conversational authoring, ADR-0058 and ADR-0060) is complete and on `main` through
[PR #105](https://github.com/HodeTech/Relavium/pull/105) (merge commit `ee5514136`, merged
2026-12-06). The [MVP-6 implementation record](docs/roadmap/phases/mvp-6/implementation-log.md)
owns the evidence and the PR #105 merge checkpoint; the accepted authoring/private-run follow-up
and the remaining qualification items stay open. The same merge landed the bounded `/activity`
history after `chat resume` and [ADR-0206](docs/decisions/0206-node-22-compatibility-is-verified-in-two-tiers.md)'s
two-tier Node 22 verification (a targeted per-commit slice plus a nightly/on-demand full suite).

[PR #106](https://github.com/HodeTech/Relavium/pull/106) merged the MVP-9 provider,
model and catalog foundation and local MCP management into `main` on 2026-12-13
(`7d0c44f0e`). Read the [merge checkpoint](docs/roadmap/phases/mvp-9/implementation-log.md#pr-106-merge-checkpoint-2026-12-13)
and [review corrections](docs/roadmap/phases/mvp-9/pr-106-corrections.md) before changing these paths.
[PR #107](https://github.com/HodeTech/Relavium/pull/107) merged the [MVP-7](docs/roadmap/phases/mvp-7.md)
implementation into `main` on 2026-12-15 (`859cc1df5`). Read the
[merge checkpoint](docs/roadmap/phases/mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15)
and [integration results](docs/roadmap/phases/mvp-7/results.md) before changing Web or built-in network MCP.
[ADR-0224](docs/decisions/0224-review-built-in-web-requests-at-use.md) governs interactive research.
Auto requires [version 6 acceptance](docs/decisions/0226-make-web-turn-limits-optional.md)
for unattended research.
[PR #108](https://github.com/HodeTech/Relavium/pull/108) merged the remaining
[MVP-9](docs/roadmap/phases/mvp-9.md) work into `main` on 2026-12-16
(`6d7f4c291`). The [merge checkpoint](docs/roadmap/phases/mvp-9/implementation-log.md#pr-108-merge-checkpoint-2026-12-16)
records the packaged catalog, signed setup, worker and Auto reviewer changes,
the site deployment and the [installer resolution](docs/roadmap/deferred-tasks.md#website-installer-lifecycle-scripts).

[PR #109](https://github.com/HodeTech/Relavium/pull/109) merged the pre-MVP-12
fixes into `main` on 2026-12-17 (`24d861616`). Read the
[merge checkpoint](docs/roadmap/deferred-tasks-history.md#pr-109-merge-checkpoint-2026-12-17)
before changing workflow execution, MCP discovery or URL masking.
[MVP-12](docs/roadmap/phases/mvp-12.md) is on `main` with qualification open
under D106. Read the [implementation record](docs/roadmap/phases/mvp-12/implementation-log.md)
and [integrated results](docs/roadmap/phases/mvp-12/results.md) before changing these paths.
See the [command isolation record](docs/roadmap/phases/command-isolation.md)
for implementation and outstanding platform checks.
[MVP-10](docs/roadmap/phases/mvp-10.md#verified-publication) shipped on 2026-12-24.
The release record distinguishes verified package checks from the maintainer's
production attestation for this archive.
On 2026-12-05 the first **2.6.N / 2.6.O delegation increment** landed: independent, read-only child
`AgentSession`s (`invoke_agent` for a catalog agent, `delegate_task` for a structured ephemeral
specialist), the standardized [delegation I/O contract](docs/reference/contracts/delegation-io.md),
parallel workers (20 active by default, configurable), automatic result delivery to the parent model, the Home `/activity`
worker rows, and a reviewed project/library save ([ADR-0200](docs/decisions/0200-chat-delegation-runs-on-independent-read-only-child-sessions.md),
[ADR-0201](docs/decisions/0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md)). On
2026-12-06 the second increment added the agents dock (`Down` on an empty composer, usable while a
turn runs and in both chat hosts), a stand-alone `/activity`, relayed child questions answered through
the parent's `ask_user`, nested workers under a shared live-worker tree, and operator-editable limits
and cost/token budgets with no budget by default ([ADR-0202](docs/decisions/0202-delegation-limits-and-budgets-are-operator-controls.md),
[ADR-0203](docs/decisions/0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md)).
Also on 2026-12-06 the main chat gained `author_workflow` (strict model-supplied YAML, validated as a
read-only generated workflow and published through the reviewed no-overwrite write) and `run_workflow`, which
runs generated YAML inside the turn on a read-only host and returns its outputs, or queues a saved catalog
slug for the operator's launch confirmation; `/activity` and the dock's `Enter` may open during a running
turn as a bottom sheet, and a clicked worker leads with its operator-only chat flow
([ADR-0204](docs/decisions/0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md)).
Child approvals, write/exec/egress workers, durable lineage/recovery, strict shared budgeting, cost
roll-up, unconfirmed effectful generated execution and the `subworkflow` node / `schema_version` 1.1 remain owed
in 2.6.N/O/P.

Two rules shape every MVP increment. [ADR-0121](docs/decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md)
governs pre-1.0 publication. Production qualification, dedicated security
review and protected release approval remain mandatory.
The acceptance bar is tiered (D64):
an increment touching an approval or consent path, egress, keys or secrets, filesystem writes, a new terminal
sink for untrusted content, the lease or resume paths, or release keeps a rigor pass, one NEW complete
cumulative round with no blocker, high or medium finding, and a separate security sitting; other UX,
rendering and command increments are reviewed per milestone. `development` is pushed after each accepted
increment.

For live status, per-PR history, milestone dates, and open obligations, see the canonical
home [docs/roadmap/current.md](docs/roadmap/current.md);
[README.md](README.md) is the public overview;
[docs/roadmap/phases/phase-2.6-conversational-authoring.md](docs/roadmap/phases/phase-2.6-conversational-authoring.md)
has the full Phase 2.6 plan.

## Non-negotiable rules for AI agents

These apply to every AI agent in this repo, regardless of model, runner, or tool.

1. **TypeScript-first, strict.** Application/engine source is TypeScript. Strict mode; no `any`,
   no unsafe `as`. Prefer type guards. [ADR-0125](docs/decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md)
   permits the Rust/Node-API filesystem metadata adapter.
   [ADR-0275](docs/decisions/0275-install-a-private-cli-runtime-per-platform.md)
   permits Rust only for the additional native launcher and installation/update helper.
   Application policy, shared/core and the LLM seam remain TypeScript.
   See [docs/standards/code-style-typescript.md](docs/standards/code-style-typescript.md).
2. **Build in-house; minimize dependencies.** Write our own better implementations
   for the core. **No new runtime dependency without an ADR.** Never adopt the
   Vercel AI SDK or LangChain for the LLM layer — Relavium owns `@relavium/llm`.
   See [docs/standards/architectural-principles.md](docs/standards/architectural-principles.md)
   and [ADR-0011](docs/decisions/0011-internal-llm-abstraction.md).
3. **Never reinvent security-critical primitives.** Use vetted crypto, TLS, and the
   OS keychain — wrap them, never hand-roll them.
4. **No vendor SDK type crosses the `@relavium/llm` seam.** The `LLMProvider`
   contract is expressed only in Relavium/Zod types. See
   [ADR-0011](docs/decisions/0011-internal-llm-abstraction.md) and
   [docs/reference/shared-core/llm-provider-seam.md](docs/reference/shared-core/llm-provider-seam.md).
5. **The engine (`packages/core`) has ZERO platform-specific imports** — it runs
   identically in Node, the Tauri WebView, the VS Code extension host, and (Phase 2)
   the Bun API.
6. **Local-first, secure by default.** API keys live in the OS keychain — never in
   plaintext, never in logs, never sent to the frontend or into a job payload. See
   [ADR-0006](docs/decisions/0006-os-keychain-for-api-keys.md) and
   [docs/standards/security-review.md](docs/standards/security-review.md). *(Phase-2
   managed mode)* Relavium's own provider keys live in a KMS-backed master-key vault and
   per-provider key pools, attached only inside the gateway on the outbound request — they
   never cross the `LLMProvider` seam either ([ADR-0013](docs/decisions/0013-managed-key-vault-and-pools.md)).
7. **The desktop app is an agent-management center, NOT an IDE.** A conversational
   chat tab — an agent *capability* — is allowed and co-equal with the canvas; the
   forbidden boundary is the **IDE shell**: no code editor, no file-tree browser, no
   terminal. See [ADR-0007](docs/decisions/0007-desktop-is-not-an-ide.md), refined (not
   reversed) by [ADR-0025](docs/decisions/0025-agent-surface-refines-desktop-scope.md).
8. **One canonical home per artifact.** Concrete specs (workflow/agent YAML,
   run-event schema, IPC, config, node types, DB schema) live only in their
   [docs/reference/](docs/reference/) file; everything else links to it, never
   restates it.
9. **Record non-trivial decisions as ADRs** in [docs/decisions/](docs/decisions/)
   using the condensed MADR form. ADRs are
   **append-only**. Preserve the original decision. Use a
   [dated amendment](docs/standards/documentation-style.md#7-adrs-english-madr)
   for a clarification or correction that leaves the decision intact.
   Supersede it with a new ADR for a reversal or replacement.
10. **English, kebab-case files, relative doc links, Mermaid diagrams,
    Conventional Commits** (one documented scope, reference the ADR/task). See
    [docs/standards/commit-style.md](docs/standards/commit-style.md) and
    [docs/standards/documentation-style.md](docs/standards/documentation-style.md).

**Research documentation direction (maintainer, 2026-11-15):** retain technical
findings and Relavium requirements without naming or linking external agent
products. Follow the [documentation direction](docs/analysis/README.md#maintainer-documentation-direction--2026-11-15).
Required dependency/provider provenance and truthful assisting-tool attribution
remain explicit; this instruction does not rewrite published Git history.

## Where to find things

| Need | Path |
|------|------|
| What & why (product) | [docs/vision.md](docs/vision.md) · [docs/product-constraints.md](docs/product-constraints.md) · [docs/uvp.md](docs/uvp.md) |
| The pinned stack | [docs/tech-stack.md](docs/tech-stack.md) |
| Monorepo layout | [docs/project-structure.md](docs/project-structure.md) |
| How it's built | [docs/architecture/](docs/architecture/) |
| Why it's built this way (ADRs) | [docs/decisions/](docs/decisions/) |
| Exact contracts/specs | [docs/reference/](docs/reference/) |
| Binding rules (code/test/security/commits) | [docs/standards/](docs/standards/) |
| What's active + the phase plan | [docs/roadmap/current.md](docs/roadmap/current.md) · [docs/roadmap/phases/](docs/roadmap/phases/) |
| Recurring agent procedures | [Source](.agents/skills/) · [Index and compatibility copies](.claude/skills/README.md) |
| Project terms | [docs/glossary.md](docs/glossary.md) |

## Reading order

1. [README.md](README.md) — what Relavium is.
2. **This file (CLAUDE.md).**
3. [docs/glossary.md](docs/glossary.md) — the vocabulary used everywhere.
4. [docs/roadmap/current.md](docs/roadmap/current.md) — what's active now.
5. The ADRs in [docs/decisions/](docs/decisions/) in numerical order.
6. The [docs/standards/](docs/standards/) relevant to your task.
7. The matching procedure in the [skills index](.claude/skills/README.md).

## Build, test, lint

All work goes through pnpm + Turborepo:

```bash
pnpm install
pnpm turbo run lint typecheck test    # across all workspaces, in dependency order
pnpm turbo run build
```

Never use `npm` or `yarn`. Respect `pnpm-workspace.yaml` and the `workspace:*`
protocol for inter-package dependencies. No circular dependencies.

## Skills

When the maintainer asks for a recurring task — write an ADR, scaffold a package,
add an LLM adapter, review a diff — there is usually a **skill** at
`.claude/skills/<slug>/SKILL.md` describing the correct procedure step by step.
Read the skill in full and check its done-criteria before finishing. Skills are how
the project keeps recurring work consistent; they cite the standards and ADRs,
never duplicate them. Edit shared procedures in [.agents/skills/](.agents/skills/)
and [sync the compatibility copies](.claude/skills/README.md#sync-the-compatibility-copies)
under `.claude/skills/`.

A project-aware reviewer subagent lives at
[.claude/agents/relavium-reviewer.md](.claude/agents/relavium-reviewer.md).

## Before starting work

1. Read the ADRs in numerical order — they are the design language of the project.
2. Read the [docs/standards/](docs/standards/) relevant to your change before editing.
3. If a task spans more than two or three files, propose a plan first.
4. If a change touches security-relevant code (keys, crypto, the keychain, custom
   provider base URLs, the JS sandbox), flag it for explicit review.
5. Respect package boundaries and the `@relavium/llm` seam.

## Escalation

If a requested change would violate any non-negotiable rule above, **stop and ask**
before proceeding. It is better to pause than to silently weaken a guarantee.
