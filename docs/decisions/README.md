# Architecture Decision Records

Every non-trivial architectural, product, or process decision in Relavium is recorded here as an **ADR** (Architecture Decision Record) using a lightweight **MADR** (Markdown Architectural Decision Records) style.

## Why ADRs

- They preserve the **why**, not just the **what**. The reasoning behind a choice is the information that decays fastest and is most expensive to re-derive later.
- They make the evolution of the project readable: you can follow the numbered history and see how the design language developed, including the options that were rejected.
- They give future contributors (human or AI) a way to disagree with a decision by writing a *new* ADR that supersedes an old one, rather than silently changing code or docs.

Concrete specifications (workflow/agent YAML, the SSE event schema, the IPC contract, store shapes, DB DDL) live in their canonical [reference/](../reference/README.md) files. ADRs cite those by relative link and never restate them; they capture the *decision and its drivers*, not the spec.

## Format

Every ADR is a single file named `NNNN-short-kebab-slug.md`, where `NNNN` is a zero-padded four-digit sequence number. Each one opens with an H1 title and bold metadata lines, then three sections:

- **Context** — the situation, the problem, the constraints that applied.
- **Decision** — the option chosen, the alternatives considered, and the drivers that connected them.
- **Consequences** — split into **Positive** and **Negative** effects, with mitigations where relevant.

Use this structure for every new decision. Older records may list consequences
together. Preserve their original structure and annotate material corrections
under the [amendment rule](../standards/documentation-style.md#7-adrs-english-madr).

Pinned tool and library versions are *not* restated in ADRs; they live in [tech-stack.md](../tech-stack.md) and are referenced from there.

## ADR spaces

Numbers are local to a repository. Qualify a cross-repository citation with
the owning repository. Never renumber a record to avoid
a collision. An unqualified citation here means a product ADR.

| Space | Scope |
| --- | --- |
| Product (this folder) | Shared engine, cross-surface behavior, product scope and phasing. |
| Portal (`relavium-portal`, private) | Portal service decisions. The product decision [ADR-0252](0252-allow-isolated-managed-development.md) governs isolated development in Relavium. |
| Cloud (reserved) | Execution backend internals, subject to the [Phase 6 ownership review](../roadmap/phases/phase-6-cloud-execution-portal.md#ownership-review). The historical `relavium-cloud` name does not allocate a repository. |

## Index

**Date** is the original record date, including the first draft where given.
**Status** starts with the decision lifecycle from the [template](../standards/adr-template.md).
A proposal may be Withdrawn before adoption. Accepted settles the decision.
Implementation, verification and release have their own evidence in the
[roadmap](../roadmap/current.md). Where recorded separately, the acceptance date
can follow the draft date, as for ADR-0110 through ADR-0113.

The index highlights qualifications, successors and selected amendments.
Consult the linked record for the full scope and history. Follow the dates
on amendment notes, which may appear beside the text they qualify.
For example, ADR-0144 applied ADR-0220's terminal roles on 2026-12-18,
four days after ADR-0220 was recorded.

| # | Title | Status | Date |
|---|-------|--------|------|
| 0001 | [Tauri v2 over Electron for the desktop app](0001-tauri-v2-over-electron.md) | Accepted | 2026-06-03 |
| 0002 | [Vite + React 19 + TanStack Router, not Next.js](0002-vite-react-tanstack-not-nextjs.md) | Accepted | 2026-06-03 |
| 0003 | [Pure TypeScript workflow engine, not LangGraph-Python](0003-pure-ts-engine-not-langgraph-python.md) | Accepted | 2026-06-03 |
| 0004 | [Vercel AI SDK for multi-LLM](0004-vercel-ai-sdk-multi-llm.md) | Superseded by 0011 | 2026-06-03 |
| 0005 | [SQLite + Drizzle local, PostgreSQL cloud](0005-sqlite-drizzle-local-postgres-cloud.md) | Accepted | 2026-06-03 |
| 0006 | [OS keychain for API keys](0006-os-keychain-for-api-keys.md) | Accepted | 2026-06-03 |
| 0007 | [The desktop app is not an IDE](0007-desktop-is-not-an-ide.md) | Accepted | 2026-06-03 |
| 0008 | [Local-first Phase 1, cloud Phase 2](0008-local-first-phase-1-cloud-phase-2.md) | Accepted, amended by [0252](0252-allow-isolated-managed-development.md) | 2026-06-03 |
| 0009 | [Git-native workflow and agent YAML](0009-git-native-workflow-yaml.md) | Accepted | 2026-06-03 |
| 0010 | [Zustand direct subscriptions for ReactFlow](0010-zustand-direct-subscriptions-for-reactflow.md) | Accepted | 2026-06-03 |
| 0011 | [Internal multi-LLM abstraction (@relavium/llm)](0011-internal-llm-abstraction.md) | Accepted, amended by [0031](0031-llm-seam-shape-amendment-multimodal-io.md) and [0066](0066-normalized-reasoning-effort-control.md) | 2026-06-03 |
| 0012 | [Dual-mode inference — managed inference as an opt-in third execution mode](0012-managed-inference-dual-mode.md) | Accepted, amended by [0252](0252-allow-isolated-managed-development.md) | 2026-06-03 |
| 0013 | [Managed-mode provider-key vault and key pools](0013-managed-key-vault-and-pools.md) | Accepted | 2026-06-03 |
| 0014 | [Managed-mode metering, quota, and billing](0014-managed-metering-quota-and-billing.md) | Accepted | 2026-06-03 |
| 0015 | [Managed-mode data handling and compliance posture](0015-managed-mode-data-handling-and-compliance.md) | Accepted, amended by [0252](0252-allow-isolated-managed-development.md) | 2026-06-03 |
| 0016 | [Hono as the `apps/api` framework](0016-api-framework-hono.md) | Accepted | 2026-06-04 |
| 0017 | [Bun as the `apps/api` runtime](0017-cloud-runtime-bun.md) | Accepted | 2026-06-04 |
| 0018 | [Desktop execution model — engine in WebView, Rust-delegated LLM egress](0018-desktop-execution-and-rust-egress.md) | Accepted | 2026-06-04 |
| 0019 | [Node-side OS-keychain access for the CLI — a maintained library, not the archived keytar](0019-cli-node-keychain-library.md) | Accepted | 2026-06-04 |
| 0020 | [Zod as the runtime schema and validation library](0020-zod-runtime-schema-library.md) | Accepted | 2026-06-04 |
| 0021 | [better-sqlite3 as the Node-side SQLite driver for `@relavium/db`](0021-node-sqlite-driver-better-sqlite3.md) | Superseded by [0067](0067-node-supported-floor-22-reaffirm-better-sqlite3.md) | 2026-06-04 |
| 0022 | [Run records reference the workflow by surrogate UUID, not the authored slug](0022-run-references-workflow-by-uuid.md) | Accepted | 2026-06-04 |
| 0023 | [Authored workflow/agent YAML is strictly validated — unknown keys rejected](0023-strict-authored-yaml-validation.md) | Accepted | 2026-06-04 |
| 0024 | [Agent-first entry point — `AgentSession` alongside `WorkflowEngine`](0024-agent-first-entry-point-agentsession.md) | Accepted | 2026-06-05 |
| 0025 | [The conversational agent surface — a refinement of ADR-0007's desktop scope](0025-agent-surface-refines-desktop-scope.md) | Accepted | 2026-06-05 |
| 0026 | [Session export to workflow YAML — the chat-to-workflow continuum](0026-session-export-to-workflow.md) | Accepted, refined by [0245](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md) | 2026-06-05 |
| 0027 | [Expression sandbox for `condition` / `transform` / `merge_fn`](0027-expression-sandbox.md) | Accepted | 2026-06-05 |
| 0028 | [Workflow resource governance — pre-egress budget, run timeout, concurrency cap](0028-workflow-resource-governance.md) | Accepted | 2026-06-05 |
| 0029 | [Tool-policy hardening — command match, tool narrowing, secret interpolation, SSRF](0029-tool-policy-hardening.md) | Accepted, amended by [0268](0268-scope-dependency-transfers-and-workflow-isolation-to-the-operation.md) | 2026-06-05 |
| 0030 | [`@relavium/llm` seam-shape amendment — reasoning channel, responseFormat, providerExecuted](0030-llm-seam-shape-amendment-reasoning-response-format-provider-executed.md) | Accepted, refined by [0090](0090-a-continuation-token-rides-the-part-it-belongs-to.md) | 2026-06-07 |
| 0031 | [`@relavium/llm` seam-shape amendment — first-class multimodal I/O](0031-llm-seam-shape-amendment-multimodal-io.md) | Accepted, refined by [0090](0090-a-continuation-token-rides-the-part-it-belongs-to.md) | 2026-06-08 |
| 0032 | [Desktop Rust-side media de-inlining on the egress path (amends 0018)](0032-desktop-rust-media-de-inline-amends-0018.md) | Accepted | 2026-06-08 |
| 0033 | [Local config files are strictly validated too (amends 0023)](0033-strict-config-files-amends-0023.md) | Accepted | 2026-06-09 |
| 0034 | [MCP client implementation — the official TypeScript SDK, scheduled in build phase 2](0034-mcp-client-sdk-dependency.md) | Accepted | 2026-06-10 |
| 0035 | [YAML parser for the engine — the `yaml` package, confined to `@relavium/core`](0035-yaml-parser-dependency.md) | Accepted | 2026-06-11 |
| 0036 | [Run-loop substrate — in-house `RunEventBus`, the `ExecutionHost` seam, and the exactly-one-terminal-event invariant](0036-run-loop-substrate-event-bus-and-execution-host.md) | Accepted | 2026-06-13 |
| 0037 | [Engine-side tool-execution boundary — the `ToolHost` capability seam, policy/mechanism split, bounded results](0037-engine-tool-execution-boundary.md) | Accepted | 2026-06-13 |
| 0038 | [AgentRunner LLM-call boundary — host-injected provider resolution, the per-node-execution `FallbackChain`, and the credential discipline](0038-agentrunner-llm-call-boundary.md) | Accepted | 2026-06-14 |
| 0039 | [Same-provider signed-reasoning replay — a behavioral amendment to ADR-0030](0039-same-provider-reasoning-replay.md) | Accepted | 2026-06-14 |
| 0040 | [Node-level retry budget above the provider fallback chain (1.S) — amends ADR-0038](0040-node-retry-budget-above-the-chain.md) | Accepted | 2026-06-15 |
| 0041 | [External action-governance seam — the optional, host-injected `ActionGuard` over side-effecting tool actions](0041-external-action-governance-seam.md) | Accepted | 2026-06-18 |
| 0042 | [Engine media storage substrate — the `MediaStore` host port, the `deInlineMedia` choke-point ordering, and the `media_objects` retention/GC store (amends 0036)](0042-engine-media-storage-substrate-mediastore-deinline-retention.md) | Accepted | 2026-06-18 |
| 0043 | [Media egress — the binary media-egress capability, the `FallbackChain`↔`MediaStore` re-materialization contract, and the SSRF mechanism half (amends 0031)](0043-media-egress-failover-rematerialization-ssrf.md) | Accepted | 2026-06-18 |
| 0044 | [Media access & spend governance — `read_media` scope-set authz, the byte-delivery gate, the `save_to` write port, and the per-modality media cost (amends 0028 and 0029)](0044-media-access-governance-read-media-save-to-cost.md) | Accepted | 2026-06-18 |
| 0045 | [Engine-owned async media-job loop (1.AG/A5) — the `generateMedia`/`pollMediaJob` poll/checkpoint/resume/cancel LRO, the `media_job:submitted` derived state, inline-vs-generative routing, and media-cost realization (amends 0031, 0036, 0040)](0045-async-media-job-loop-poll-checkpoint-resume-cancel.md) | Accepted | 2026-06-20 |
| 0046 | [Inline media-out routes through `generate()`; the streaming media triad is host-deferred (amends 0031, 0038)](0046-inline-media-out-via-generate-streaming-triad-deferred.md) | Accepted | 2026-06-20 |
| 0047 | [CLI framework — `commander` + `ink` + `@clack/prompts`, confined to `apps/cli`](0047-cli-framework-commander-ink-clack.md) | Accepted (single-output constraint partially replaced by ADR-0111) | 2026-06-22 |
| 0048 | [TOML parser for config files — `smol-toml`, confined to the `apps/cli` config loader](0048-toml-config-parser.md) | Accepted | 2026-06-22 |
| 0049 | [CLI machine-output contract (`--json` NDJSON stream + stderr diagnostics)](0049-cli-machine-output-contract.md) | Accepted (§5 infrastructure/storage and §6 explicit JSON help partially replaced by ADR-0110) | 2026-06-22 |
| 0050 | [CLI run-history `history.db` is unencrypted at rest, guarded by OS file permissions (refines 0005/0008 for the Node/CLI surface)](0050-cli-history-db-at-rest-posture.md) | Accepted | 2026-06-23 |
| 0051 | [CLI distribution — an engine-inlined ESM bundle that externalizes every third-party dependency (finalizes 0047's bundle boundary)](0051-cli-distribution-thin-bundle-private-engine.md) | Accepted (single-output constraint partially replaced by ADR-0111, publishing clarified by ADR-0121), amended by [ADR-0275](0275-install-a-private-cli-runtime-per-platform.md) | 2026-06-24 |
| 0052 | [Inbound MCP client — the `@relavium/mcp` package boundary, host-injected connection lifecycle, host-side tool registration, a dependency-free schema→validator compiler, and the agent↔config reference linkage (implements 0034)](0052-inbound-mcp-client-package-lifecycle-registration.md) | Accepted | 2026-06-26 |
| 0053 | [MCP network-transport (`sse`/`websocket`) egress security — SSRF enforcement on the one shared primitive, and the explicit per-server local-endpoint opt-in](0053-mcp-network-transport-egress-security.md) | Accepted | 2026-06-26 |
| 0054 | [Bare `relavium` invocation opens an interactive Home (TTY only), preserving the meta-op contract](0054-cli-bare-invocation-interactive-home.md) | Accepted | 2026-06-29 |
| 0055 | [Shared CLI tool-environment factory — `ToolHost`, `ToolPolicy`, and dispatch context as separate channels](0055-cli-host-capability-seam-tool-environment-factory.md) | Accepted | 2026-06-28 |
| 0056 | [In-app slash command system driven by a single command manifest](0056-cli-in-app-slash-command-system-and-manifest.md) | Accepted | 2026-06-29 |
| 0057 | [Reseat-less chat modes and per-tool approval (with mid-turn abort)](0057-cli-chat-modes-and-per-tool-approval.md) | Accepted | 2026-06-28 |
| 0058 | [`@relavium/authoring` package and the conversational-authoring pre-flight contract](0058-relavium-authoring-package-and-conversational-authoring.md) | Accepted | 2026-06-28 |
| 0059 | [Mid-session model switching via host-side reseat (refines ADR-0024)](0059-cli-mid-session-model-reseat.md) | Accepted | 2026-07-06 |
| 0060 | [Session `{{ctx.*}}` prompt interpolation](0060-session-ctx-prompt-interpolation.md) | Accepted | 2026-06-28 |
| 0061 | [CLI chat input-layer file-injection (`@`-mention) and shell-escape (`!`-shell) security model](0061-cli-input-layer-file-injection-and-shell-escape.md) | Accepted | 2026-07-03 |
| 0062 | [Context compaction — append-only conversation summarization and the CLI history commands (`/clear` · `/trim` · `/compact`)](0062-context-compaction-and-cli-history-commands.md) | Accepted | 2026-07-04 |
| 0063 | [CLI config-write contract — the first on-disk config writer, the global `[preferences].default_model` target, and the `resolveChat` global fallback](0063-cli-config-write-contract.md) | Accepted | 2026-07-05 |
| 0064 | [Live model catalog — the `listModels?` seam capability, the `kind` protocol abstraction, the `model_catalog` live cache, the refresh lifecycle, and the static/live merge](0064-live-model-catalog.md) | Accepted, amended by 0213 | 2026-07-05 |
| 0065 | [Provider economics and extensibility — user-supplied pricing, the cost-path pricing-injection seam, pricing-reference capture, and custom OpenAI-compatible endpoints](0065-provider-economics-and-extensibility.md) | Accepted | 2026-07-05 |
| 0066 | [Normalized reasoning-effort control — a provider-agnostic tier, per-adapter native mapping, and a per-model capability](0066-normalized-reasoning-effort-control.md) | Accepted | 2026-07-06 |
| 0067 | [Node supported-floor `>=22` and re-affirmed `better-sqlite3` (supersedes ADR-0021)](0067-node-supported-floor-22-reaffirm-better-sqlite3.md) | Accepted | 2026-07-09 |
| 0068 | [Full-screen TUI renderer, `ink` 7, and the CLI component test harness (refines ADR-0047)](0068-full-screen-tui-renderer-ink7-harness.md) | Accepted, amended by [0262](0262-browse-the-current-chat-without-an-external-editor.md) | 2026-07-09 |
| 0069 | [`string-width` for the CLI renderer's display-width measurement](0069-string-width-for-the-cli-renderer.md) | Accepted | 2026-07-10 |
| 0070 | [Durable per-model session cost attribution — the `session_costs` aggregate, single-owner cost writes, and the reconciliation invariant](0070-durable-per-model-session-cost-attribution.md) | Accepted | 2026-07-12 |
| <a id="adr-0071"></a>0071 | [models.dev as the model-metadata source; the hand-maintained registry is retired (supersedes two ADR-0064 clauses, corrects an ADR-0066 premise)](0071-models-dev-as-the-model-metadata-source.md) | Accepted, partially superseded by [0187](0187-model-catalog-is-independently-published-and-verified.md) | 2026-07-13 |
| <a id="adr-0072"></a>0072 | [Model metadata in the DB behind the offline snapshot floor (partially supersedes ADR-0064 §4's seed-prohibition; amends ADR-0071 §3/§4/§9)](0072-model-metadata-in-the-db-behind-a-generated-offline-floor.md) | Accepted, partially superseded by [0187](0187-model-catalog-is-independently-published-and-verified.md) | 2026-07-14 |
| 0073 | [`runMigrations` is serialized across processes by an OS lock file, not by a transaction](0073-history-db-migration-lock.md) | Accepted, amended by [0270](0270-refuse-contended-migration-after-timeout.md) | 2026-07-29 |
| 0074 | [Durable conservative budget commitments across run and session resume (amends ADR-0028, ADR-0036, ADR-0045, ADR-0070)](0074-durable-conservative-budget-commitments.md) | Accepted | 2026-07-29 |
| 0075 | [A resume fails closed on an unreadable event log (amends ADR-0074 §5)](0075-fail-closed-resume-on-an-unreadable-event-log.md) | Accepted | 2026-08-09 |
| 0076 | [A durable per-attempt realized-cost ledger (amends ADR-0070, extends ADR-0074)](0076-durable-per-attempt-realized-cost-ledger.md) | Accepted | 2026-08-09 |
| 0077 | [The realized-cost ledger uses ADR-0074 §2's barrier mechanism (amends ADR-0076 §1)](0077-realized-cost-ledger-uses-the-conservative-commitment-barrier.md) | Accepted | 2026-08-10 |
| 0078 | [The durable event log is an ordered append, and a terminal that cannot be made durable says so (amends ADR-0036 and ADR-0042 §4)](0078-ordered-durable-append-and-the-terminal-outbox.md) | Accepted | 2026-08-11 |
| 0079 | [Cross-process run ownership — a durable run lease with a monotonic fencing token (amends ADR-0036)](0079-cross-process-run-ownership-lease-and-fencing-token.md) | Accepted | 2026-08-12 |
| 0080 | [A durable effect journal, and a tiered effect contract that says what it can keep (amends ADR-0027, ADR-0037, ADR-0040, ADR-0041)](0080-durable-effect-journal-and-the-tiered-effect-contract.md) | Accepted | 2026-08-17 |
| 0081 | [The compaction summary is untrusted content, and the system prompt becomes a branded type (supersedes ADR-0062 §1)](0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md) | Accepted | 2026-08-18 |
| 0082 | [The stream grammar is a seam obligation the chain verifies, and every chain attempt has a hard deadline](0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md) | Accepted | 2026-08-18 |
| 0083 | [One input-admission gate in the engine, and a resume that verifies its own identity](0083-input-admission-and-a-resume-that-verifies-its-own-identity.md) | Accepted | 2026-08-19 |
| 0084 | [Consent before a local MCP spawn](0084-consent-before-a-local-mcp-spawn.md) | Accepted, amended by 0105 and 0223, amended by [0268](0268-scope-dependency-transfers-and-workflow-isolation-to-the-operation.md) | 2026-08-20 |
| 0085 | [The node executor owes liveness, the engine enforces it, and a late dispatch is fenced](0085-the-node-executor-owes-liveness-and-the-engine-enforces-it.md) | Accepted | 2026-08-25 |
| 0086 | [Authored values get absolute admission ceilings, and an omitted concurrency cap is finite](0086-absolute-admission-ceilings-on-authored-values.md) | Accepted | 2026-08-28 |
| 0087 | [A stream is bounded by whether anyone reads it; outputs and events are bounded by size; finished runs are bounded by count](0087-consumed-streams-size-bounds-and-run-retention.md) | Accepted 2026-09-04 | 2026-08-29 |
| 0088 | [The MCP boundary is hostile — a remote server is pinned and bounded, an unbounded one must be local and opted into](0088-the-mcp-boundary-is-hostile.md) | Accepted | 2026-08-30 |
| 0089 | [Media correctness — the four boundaries `W5` had to choose](0089-media-correctness-four-boundaries.md) (amends 0031, 0039, 0042, 0043, 0044, 0070, 0071) | Accepted (§3 superseded by 0090) | 2026-09-02 |
| 0090 | [A continuation token rides the part it belongs to](0090-a-continuation-token-rides-the-part-it-belongs-to.md) (supersedes 0089 §3; refines 0030, 0039, 0043) | Accepted | 2026-09-02 |
| 0091 | [`merge_strategy: first` means first DECLARED, not first to finish](0091-first-means-first-declared-not-first-to-finish.md) | Accepted | 2026-09-02 |
| 0092 | [`output_schema` is deep-validated by the JSON-Schema compiler we already own](0092-output-schema-is-validated-by-the-compiler-we-already-own.md) | Accepted | 2026-09-02 |
| 0093 | [An expression sees only what it is ordered after](0093-an-expression-sees-only-what-it-is-ordered-after.md) | Accepted | 2026-09-02 |
| 0094 | [A tool grant is checked when the plan is built](0094-a-tool-grant-is-checked-when-the-plan-is-built.md) | Accepted | 2026-09-02 |
| 0095 | [What an agent session remembers across turns](0095-what-an-agent-session-remembers-across-turns.md) | Accepted 2026-09-14, refined by [0245](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md) | 2026-09-12 |
| 0096 | [A request is measured before it is sent, and a context overflow is a classified failure](0096-a-request-is-measured-before-it-is-sent.md) | Accepted 2026-09-14 | 2026-09-12 |
| 0097 | [A budget approval is an allowance, not an exemption](0097-a-budget-approval-is-an-allowance-not-an-exemption.md) | Accepted 2026-09-14 | 2026-09-12 |
| 0098 | [A session's effect row holds no result, never replays, and discloses what did not complete](0098-a-session-effect-row-holds-no-result-and-never-replays.md) | Accepted | 2026-09-14 |
| 0099 | [Compaction has an idle budget outcome and an unknown-window policy](0099-compaction-has-an-idle-budget-outcome-and-an-unknown-window-policy.md) | Accepted | 2026-10-02 |
| 0100 | [Budget authorization is durable state with a replay barrier](0100-budget-authorization-is-durable-state-with-a-replay-barrier.md) | Accepted | 2026-10-02 |
| 0101 | [Configured output estimates apply only when the wire is uncapped](0101-configured-output-estimates-apply-only-when-the-wire-is-uncapped.md) | Accepted | 2026-10-02 |
| 0102 | [A measured request owns its inert data through egress](0102-a-measured-request-owns-its-inert-data-through-egress.md) | Accepted | 2026-10-04 |
| 0103 | [A paused run hands off its local producers before its host closes](0103-a-paused-run-hands-off-its-local-producers-before-its-host-closes.md) | Accepted | 2026-10-07 |
| 0104 | [Unknown provider usage is durable cost uncertainty](0104-unknown-provider-usage-is-durable-cost-uncertainty.md) | Accepted | 2026-10-10 |
| 0105 | [Filesystem roots are invocation grants, not project authority](0105-filesystem-roots-are-invocation-grants-not-project-authority.md) | Accepted | 2026-10-12 |
| 0106 | [Media publication requires bounded verified bytes](0106-media-publication-requires-bounded-verified-bytes.md) | Accepted | 2026-10-12 |
| 0107 | [First-run secret inputs use bounded stdin](0107-first-run-secret-inputs-use-bounded-stdin.md) | Accepted | 2026-10-12 |
| 0108 | [Provider headers stay gated until keychain custody](0108-provider-headers-stay-gated-until-keychain-custody.md) | Accepted | 2026-10-12 |
| 0109 | [Native media close ownership is explicit iterator provenance](0109-native-media-close-ownership-is-explicit-iterator-provenance.md) | Accepted | 2026-10-13 |
| 0110 | [CLI diagnostics and discovery have explicit compatibility](0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md) | Accepted 2026-10-16 | 2026-10-15 |
| 0111 | [CLI meta-operations use a lazy packaged runtime](0111-cli-meta-operations-use-a-lazy-packaged-runtime.md) | Accepted 2026-10-16 (pre-1.0 custody partially superseded by ADR-0121), amended by [ADR-0275](0275-install-a-private-cli-runtime-per-platform.md) | 2026-10-15 |
| 0112 | [Chat network grants and onboarding state are operator-owned](0112-chat-network-grants-and-onboarding-state-are-operator-owned.md) | Accepted 2026-10-16, amended by 0116 and 0217 | 2026-10-15 |
| 0113 | [Secret-derived context keeps provenance at public sinks](0113-secret-derived-context-keeps-provenance-at-public-sinks.md) | Accepted 2026-10-16 | 2026-10-15 |
| 0114 | [In-house markdown rendering for the chat transcript](0114-in-house-markdown-rendering-for-the-chat-transcript.md) | Accepted | 2026-11-05 |
| 0115 | [One interrupt keymap for the interactive CLI](0115-one-interrupt-keymap-for-the-interactive-cli.md) | Accepted, amended by 0137 and 0221 | 2026-11-05 |
| 0116 | [The built-in chat agent can edit, and the starting mode is configurable](0116-the-built-in-chat-agent-can-edit-and-the-starting-mode-is-configurable.md) | Accepted, amended by 0118, 0130, 0174 and 0217 | 2026-11-05 |
| 0117 | [A denied tool call returns to the model](0117-a-denied-tool-call-returns-to-the-model.md) | Accepted, amended 2026-12-31 | 2026-11-05 |
| 0118 | [A command outside the allowlist asks instead of failing](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) | Accepted | 2026-11-05 |
| 0119 | [An interrupted turn stays in the session as a content-free marker](0119-an-interrupted-turn-stays-as-a-content-free-marker.md) | Accepted, amended by [0300](0300-bound-a-direct-reader-and-explain-a-rejected-reply.md) | 2026-11-05 |
| 0120 | [The toolbelt grows, and a tool call shows what it does](0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md) | Accepted | 2026-11-05 |
| 0121 | [Pre-1.0 releases publish the smoke-verified package-test tarball](0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md) | Accepted 2026-12-23, amended by [ADR-0276](0276-authorize-native-releases-and-updates.md) | 2026-11-05 |
| 0122 | [The Home is the interactive product; subcommands are the scripting surface](0122-the-home-is-the-interactive-product.md) | Accepted | 2026-11-08 |
| 0123 | [Restored transcripts use host-recorded display text](0123-restored-transcripts-use-host-recorded-display-text.md) | Accepted | 2026-11-09 |
| 0124 | [Inspect retained run effects before file preparation](0124-inspect-retained-run-effects-before-file-preparation.md) | Accepted | 2026-11-11 |
| 0125 | [File writes preserve security metadata through a native host adapter](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) | Accepted, amended by 0163 and [0250](0250-coordinate-private-diagnostic-files-in-the-cli-adapter.md) | 2026-11-12 |
| 0126 | [Native write admission and recovery keep explicit lifetime proof](0126-native-write-admission-and-recovery-keep-explicit-lifetime-proof.md) | Accepted | 2026-11-13 |
| 0127 | [macOS write metadata has distinct parent and file profiles](0127-macos-write-metadata-has-distinct-parent-and-file-profiles.md) | Accepted 2026-11-15, local implementation at acceptance. See the [MVP-3 checkpoint](../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-merge-checkpoint-2026-11-18) | 2026-11-14 |
| 0128 | [Content-free tool receipts ground later chat turns](0128-content-free-tool-receipts-ground-later-chat-turns.md) | Accepted | 2026-11-15 |
| 0129 | [The approval card is docked, bounded and says only what matters](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) | Accepted, amended by 0221 | 2026-11-16 |
| 0130 | [Chat modes say what they do — `ask` asks, `plan` reads, `accept-edits` accepts](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md) | Accepted, amended by 0132, 0138, 0151, 0154, 0155, 0174, 0222 and 0224 | 2026-11-16 |
| 0131 | [A round that made progress resets the correction budget, and a line range past the end of a file is clipped](0131-a-round-that-made-progress-resets-the-correction-budget.md) | Accepted | 2026-11-16 |
| 0132 | [The model can ask the user a structured question mid-turn, and an answer is never consent](0132-the-model-can-ask-the-user-a-structured-question.md) | Accepted; §3 superseded in part by [0115](0115-one-interrupt-keymap-for-the-interactive-cli.md) (2026-11-19), §6 superseded in part by [0133](0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md), amended by [0253](0253-admit-bounded-conjuncts-in-structured-questions.md) | 2026-11-16 |
| 0133 | [An `ask_user` question and its answer are kept with the session](0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md) | Accepted | 2026-11-16 |
| 0134 | [The full view and the tool details are one readable inspection screen](0134-the-full-view-and-the-tool-details-are-one-readable-inspection-screen.md) | Accepted | 2026-11-17 |
| 0135 | [Concurrent processes on one operator home wait for the allocation claim](0135-concurrent-processes-on-one-operator-home-wait-for-the-allocation-claim.md) | Accepted direction. See the [PR #100 checkpoint](../roadmap/phases/phase-2.6-conversational-authoring.md#pr-100-merge-checkpoint-2026-11-18) | 2026-11-18 |
| 0136 | [A turn asks to continue at a checkpoint instead of dying at a ceiling](0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md) | Accepted | 2026-11-19 |
| 0137 | [`/permissions` is a sheet, and `Esc` steps back one level out of the full view](0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) | Accepted | 2026-11-20 |
| 0138 | [A file write the chat applied is remembered for the project, and it outdates the grants made before it](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) | Accepted | 2026-11-21 |
| 0139 | [A workflow run is hosted inside the Home, one executing leg at a time, under the Home's own owners](0139-a-workflow-run-is-hosted-inside-the-home.md) | Accepted | 2026-11-22 |
| 0140 | [The Home's management browsers read the durable run record, drill from a run to a node, and a few additive fields complete that record](0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) | Accepted, amended by [0269](0269-record-confirmed-offline-exits-in-the-workflow-tool-trace.md) | 2026-11-22 |
| 0141 | [A table too wide for its grid renders as records, not as its source](0141-a-table-too-wide-for-its-grid-renders-as-records.md) | Superseded by 0143 | 2026-11-23 |
| 0142 | [A literal search is linear in the text it reads, and its work budget charges what it reads](0142-a-literal-search-is-linear-and-its-work-budget-charges-what-it-reads.md) | Accepted | 2026-11-23 |
| 0143 | [A wide table keeps its grid, with each cell wrapped inside its column; records are the last resort](0143-a-wide-table-keeps-its-grid-and-records-are-the-last-resort.md) | Accepted | 2026-11-23 |
| 0144 | [Fenced code is highlighted by an in-house lexical scanner](0144-fenced-code-is-highlighted-by-an-in-house-lexical-scanner.md) | Accepted, amended by [0220](0220-use-shared-terminal-roles-and-a-readable-content-grid.md) | 2026-11-23 |
| 0145 | [The CLI has one surface language: who started it decides the surface, one `Esc` grammar, one glyph table, and a registry that orders the palette](0145-the-cli-has-one-surface-language.md) | Accepted, amended by 0151, 0220 and [0248](0248-confirm-a-fresh-chat-once-at-the-point-of-departure.md) | 2026-11-24 |
| 0146 | [The Home and the chat share one calm layout, and the first run has no dead end](0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md) | Accepted, amended by [0220](0220-use-shared-terminal-roles-and-a-readable-content-grid.md) and [0221](0221-protect-unsent-work-and-keep-decisions-in-context.md), first-run check superseded at cutover by [0212](0212-preserve-operator-intent-across-provider-refreshes.md) | 2026-11-24 |
| 0147 | [A system-started question is a sheet with one frame and a wait clock that no guard reads](0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md) | Accepted, amended by 0151 and 0220 | 2026-11-24 |
| 0148 | [A report, setting or flow the user starts is a centred popup, closed by `Esc` and leaving nothing behind](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) | Accepted, amended by 0172, 0174, 0220 and [0254](0254-keep-twelve-inspection-rows-at-the-terminal-floor.md) | 2026-11-24 |
| 0149 | [The model request has a labelled context region, projected by the engine once a turn and never stored](0149-the-model-request-has-a-labelled-context-region.md) | Accepted | 2026-11-29 |
| 0150 | [Prompt caching is a seam hint with measured accounting](0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md) | Accepted | 2026-11-29 |
| 0151 | [Repository instruction files are consented by content and labelled as data](0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md) | Accepted | 2026-11-29 |
| 0152 | [Skills are a catalog the model and the user can open](0152-skills-are-a-catalog-the-model-and-the-user-can-open.md) | Accepted, amended by [0190](0190-skills-use-the-slash-picker-and-reviewed-imports.md) and [0205](0205-relavium-ships-a-product-owned-built-in-skill-library.md) | 2026-11-29 |
| 0153 | [Relavium keeps project notes and global notes, as files the operator owns, with the model's text tied to a quote of the user's own words](0153-relavium-keeps-project-and-global-notes.md) | Accepted | 2026-11-29 |
| 0154 | [The policy of asking in `auto` — command classes, a session grant for a kind, typed git inspection and a decision record](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) | Accepted, amended by 0155, 0160, 0174 and 0222 | 2026-11-29 |
| 0155 | [File changes made by the agent's file tools are snapshotted and can be undone](0155-file-changes-are-snapshotted-and-can-be-undone.md) | Accepted | 2026-11-29 |
| 0156 | [Commands run confined by the operating system where it can, and the product says when it cannot](0156-commands-run-confined-by-the-operating-system-where-it-can.md) | Accepted for implementation, amended by 0163, amended by [0266](0266-separate-command-isolation-from-approval.md), [0267](0267-run-project-tools-in-a-disposable-offline-linux-environment.md) | 2026-11-29 |
| 0157 | [Input typed ahead is queued, and it never answers a card](0157-input-typed-ahead-is-queued-and-never-answers-a-card.md) | Accepted for implementation. See [Unit 7 local acceptance](../roadmap/phases/mvp-5/implementation-log.md#u7-local-acceptance) | 2026-11-29 |
| 0158 | [A second model may approve what `auto` would ask, and can never refuse or grant](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) | Accepted, amended by 0230 | 2026-11-29 |
| 0159 | [Notes export publishes a private file through a pinned directory](0159-notes-export-publishes-a-private-file-through-a-pinned-directory.md) | Accepted | 2026-11-30 |
| 0160 | [Pending native file publication makes remembered commands ask](0160-native-file-publication-suspends-remembered-commands.md) | Accepted | 2026-12-01 |
| 0161 | [Linux confinement requires a verified filesystem view](0161-linux-confinement-requires-a-verified-filesystem-view.md) | Accepted | 2026-12-01 |
| 0162 | [Linux auto confinement requires copy-on-write](0162-linux-auto-confinement-requires-copy-on-write.md) | Accepted, amended by [0267](0267-run-project-tools-in-a-disposable-offline-linux-environment.md) | 2026-12-01 |
| 0163 | [Linux confinement inspects overlay metadata through the native adapter](0163-linux-confinement-inspects-overlay-metadata-through-the-native-adapter.md) | Accepted, amended by 0164 | 2026-12-01 |
| 0164 | [Linux publication requires a verified merged view](0164-linux-publication-requires-a-verified-merged-view.md) | Accepted | 2026-12-01 |
| 0165 | [Linux verification uses checked toolchain runtimes](0165-linux-verification-uses-checked-toolchain-runtimes.md) | Accepted | 2026-12-02 |
| 0166 | [Linux confinement verifies workspace dependency inputs](0166-linux-confinement-verifies-workspace-dependency-inputs.md) | Accepted | 2026-12-02 |
| 0167 | [macOS confinement verifies developer tool targets](0167-macos-confinement-verifies-developer-tool-targets.md) | Accepted | 2026-12-02 |
| 0168 | [MVP-5 closes confinement with platforms unavailable](0168-mvp-5-closes-confinement-with-platforms-unavailable.md) | Accepted, amended by [0175](0175-automatic-confinement-is-qualified-by-macos-profile.md) | 2026-12-02 |
| 0169 | [Pending chat messages continue after a composer stop](0169-queued-messages-have-deliberate-next-actions.md) | Superseded by 0170 | 2026-12-02 |
| 0170 | [Waiting messages form one follow-up turn](0170-waiting-messages-form-one-follow-up-turn.md) | Accepted | 2026-12-02 |
| 0171 | [Agent turn limits are opt-in](0171-agent-turn-limits-are-opt-in.md) | Accepted | 2026-12-02 |
| 0172 | [Settings edits operator preferences one row at a time](0172-settings-edits-operator-preferences-one-row-at-a-time.md) | Accepted | 2026-12-02 |
| 0173 | [Settings maintenance handles preferences and history separately](0173-settings-maintenance-keeps-preferences-and-history-separate.md) | Accepted | 2026-12-03 |
| 0174 | [`auto` acts on its own once the person has accepted its risks](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) | Accepted, amended by 0185, 0193, 0217 and 0222, amended by [0266](0266-separate-command-isolation-from-approval.md) | 2026-12-03 |
| 0175 | [Automatic confinement is qualified by macOS profile](0175-automatic-confinement-is-qualified-by-macos-profile.md) | Accepted | 2026-12-03 |
| 0176 | [macOS confinement requires a verified workspace view](0176-macos-confinement-requires-a-verified-workspace-view.md) | Accepted | 2026-12-03 |
| 0177 | [macOS confinement can qualify an isolated project volume](0177-macos-confinement-can-qualify-an-isolated-project-volume.md) | Accepted, amended by 0185 | 2026-12-03 |
| 0178 | [Managed macOS admission retains native descriptors](0178-managed-macos-admission-retains-native-descriptors.md) | Accepted | 2026-12-03 |
| 0179 | [Managed macOS cleanup targets a retained disk object](0179-managed-macos-cleanup-targets-a-retained-disk-object.md) | Accepted | 2026-12-04 |
| 0180 | [Managed macOS checkouts have a separate mount root](0180-managed-macos-checkouts-have-a-separate-mount-root.md) | Accepted | 2026-12-04 |
| 0181 | [Managed macOS provisioning retains the checkout destination](0181-managed-macos-provisioning-retains-the-checkout-destination.md) | Accepted | 2026-12-04 |
| 0182 | [Managed macOS commands bind launch and publication receipts](0182-managed-macos-commands-bind-launch-and-publication-receipts.md) | Accepted | 2026-12-04 |
| 0183 | [macOS command qualification requires complete workload custody](0183-macos-command-qualification-requires-complete-workload-custody.md) | Accepted, amended by 0185 | 2026-12-04 |
| 0184 | [Enable the first managed Node confinement profiles](0184-enable-the-first-managed-node-confinement-profiles.md) | Accepted | 2026-12-04 |
| 0185 | [Confine eligible commands from the current project](0185-confine-eligible-commands-from-the-current-project.md) | Accepted, amended by 0189 | 2026-12-04 |
| 0186 | [Provider identities resolve to approved routes](0186-provider-identities-resolve-to-approved-routes.md) | Accepted | 2026-12-04 |
| 0187 | [The model catalog is separately published and verified](0187-model-catalog-is-independently-published-and-verified.md) | Accepted, activation order superseded by [0229](0229-publish-signed-setup-metadata-on-request.md) | 2026-12-04 |
| 0188 | [Model spend uses the approved route and records its basis](0188-model-spend-uses-the-approved-route-and-records-its-basis.md) | Accepted, amended by [0208](0208-provider-account-limits-govern-uncapped-byok.md) | 2026-12-04 |
| 0189 | [Enable the first current-project Node confinement profile](0189-enable-the-first-current-project-node-confinement-profile.md) | Accepted, amended by [0264](0264-qualify-node-22-24-for-guided-current-project-setup.md), now governed by [0265](0265-check-node-setup-by-host-capability.md) for runtime selection | 2026-12-04 |
| 0190 | [Skills use the slash picker and reviewed imports](0190-skills-use-the-slash-picker-and-reviewed-imports.md) | Accepted | 2026-12-04 |
| 0191 | [Settings controls automatic context compaction](0191-settings-controls-automatic-context-compaction.md) | Accepted | 2026-12-04 |
| 0192 | [Skill imports can complete existing folders](0192-skill-imports-can-complete-existing-folders.md) | Accepted | 2026-12-04 |
| 0193 | [MCP registration and default-agent authority are separate](0193-mcp-registration-and-default-agent-authority-are-separate.md) | Accepted, amended by 0223 | 2026-12-05 |
| 0194 | [Chat authoring prepares private run artifacts and an explicit library](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md) | Accepted, amended by [0196](0196-qualify-marked-workflow-admission-by-run-profile.md), [0197](0197-explicit-chat-drafting-does-not-need-a-choice-popup.md) and [0200](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md) | 2026-12-05 |
| 0195 | [Workflow resume retains the admitted execution contract](0195-workflow-resume-retains-the-admitted-catalog-contract.md) | Accepted, amended by 0196 | 2026-12-05 |
| 0196 | [Qualify marked workflow admission by run profile](0196-qualify-marked-workflow-admission-by-run-profile.md) | Accepted | 2026-12-05 |
| 0197 | [Explicit chat drafting does not need a choice popup](0197-explicit-chat-drafting-does-not-need-a-choice-popup.md) | Accepted, amended by 0198 and 0209 | 2026-12-05 |
| 0198 | [Reviewed text drafts can be tested with supplied samples](0198-reviewed-text-drafts-can-be-tested-with-supplied-samples.md) | Accepted | 2026-12-05 |
| 0199 | [Chat can request bounded independent text perspectives](0199-chat-can-request-bounded-independent-text-perspectives.md) | Accepted | 2026-12-05 |
| 0200 | [Chat delegation runs on independent read-only child sessions](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md) | Accepted, amended by 0202, 0203, 0214 and 0222, refined by [0245](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md), amends the single-activity clause of [0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md) | 2026-12-05 |
| 0201 | [An ephemeral specialist is a reviewed, clamped definition](0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md) | Accepted, partially superseded by 0240 (route and effort inheritance), amended by [0300](0300-bound-a-direct-reader-and-explain-a-rejected-reply.md) | 2026-12-05 |
| 0202 | [Delegation limits and budgets are operator controls](0202-delegation-limits-and-budgets-are-operator-controls.md) | Accepted, amends 0200, amended by 0214 and on 2026-12-30 | 2026-12-06 |
| 0203 | [A delegated worker can ask and delegate within the same boundary](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md) | Accepted; amends 0200 | 2026-12-06 |
| 0204 | [A model-authored workflow runs inline read-only, or as a saved run the person confirms](0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md) | Accepted | 2026-12-06 |
| 0205 | [Relavium ships a product-owned built-in skill library](0205-relavium-ships-a-product-owned-built-in-skill-library.md) | Accepted, amends [0152](0152-skills-are-a-catalog-the-model-and-the-user-can-open.md) | 2026-12-06 |
| 0206 | [Node 22 compatibility is verified in two tiers](0206-node-22-compatibility-is-verified-in-two-tiers.md) | Accepted, amended by [0272](0272-scope-push-checks-to-content-changes.md) | 2026-12-06 |
| 0207 | [Personal chats can use a bounded provider allowance](0207-personal-chats-can-use-a-bounded-provider-allowance.md) | Withdrawn in favor of [0208](0208-provider-account-limits-govern-uncapped-byok.md) | 2026-12-07 |
| 0208 | [Provider account limits govern uncapped BYOK](0208-provider-account-limits-govern-uncapped-byok.md) | Accepted | 2026-12-07 |
| 0209 | [Chat drafting can use a qualified catalog connection](0209-chat-drafting-can-use-a-qualified-catalog-connection.md) | Accepted; amends 0197 | 2026-12-08 |
| 0210 | [Bind each plan entry to its selected deployment](0210-bind-each-plan-entry-to-its-selected-deployment.md) | Accepted | 2026-12-12 |
| 0211 | [Send once and recover by operation outcome](0211-send-once-and-recover-by-operation-outcome.md) | Accepted | 2026-12-12 |
| 0212 | [Preserve operator intent across provider refreshes](0212-preserve-operator-intent-across-provider-refreshes.md) | Accepted | 2026-12-12 |
| 0213 | [Validate native model pages before publication](0213-validate-native-model-pages-before-publication.md) | Accepted, amends 0064 | 2026-12-12 |
| 0214 | [Delegated attempts use the root chat ledger](0214-delegated-attempts-use-the-root-chat-ledger.md) | Accepted, amends 0200 and 0202 | 2026-12-12 |
| 0215 | [Offer account-free search through one selected route](0215-offer-account-free-search-through-one-selected-route.md) | Accepted, amended by 0224 | 2026-12-13 |
| 0216 | [Run enabled Web and MCP tools without Auto prompts](0216-run-enabled-web-and-mcp-tools-without-auto-prompts.md) | Accepted, amended by 0224 | 2026-12-13 |
| 0217 | [Bind chat network access to the reviewed request](0217-bind-chat-network-access-to-the-reviewed-request.md) | Accepted, amended by 0224 | 2026-12-13 |
| 0218 | [Isolate search credentials and journal account tests](0218-isolate-search-credentials-and-journal-account-tests.md) | Accepted, amended by 0224 | 2026-12-13 |
| 0219 | [Read static pages as bounded live evidence](0219-read-static-pages-as-bounded-live-evidence.md) | Accepted, amended by 0224 | 2026-12-13 |
| 0220 | [Use shared terminal roles and a readable content grid](0220-use-shared-terminal-roles-and-a-readable-content-grid.md) | Accepted, amends [0144](0144-fenced-code-is-highlighted-by-an-in-house-lexical-scanner.md) and [0146](0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md) | 2026-12-14 |
| 0221 | [Protect unsent work and keep decisions in context](0221-protect-unsent-work-and-keep-decisions-in-context.md) | Accepted, amends [0146](0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md) | 2026-12-14 |
| 0222 | [Inspect delegated work and recover without replay](0222-inspect-delegated-work-and-recover-without-replay.md) | Accepted | 2026-12-14 |
| 0223 | [Separate configuration from effective access in the CLI](0223-separate-configuration-from-effective-access-in-the-cli.md) | Accepted | 2026-12-14 |
| 0224 | [Review built-in Web requests at use](0224-review-built-in-web-requests-at-use.md) | Accepted, amended by 0226 | 2026-12-14 |
| 0225 | [Keep Web evidence at the turn limit](0225-keep-web-evidence-at-the-turn-limit.md) | Accepted, amended by 0226, amended by [0260](0260-finish-chat-after-a-failed-search.md) | 2026-12-15 |
| 0226 | [Make Web turn limits optional](0226-make-web-turn-limits-optional.md) | Accepted | 2026-12-15 |
| 0227 | [Use provider evidence for interactive catalog models](0227-use-provider-evidence-for-interactive-catalog-models.md) | Accepted, amended by 0228, 0239 | 2026-12-15 |
| 0228 | [Keep interactive model support on the chat deployment](0228-keep-interactive-model-support-on-the-chat-deployment.md) | Accepted, amended by 0230, 0239 | 2026-12-15 |
| 0229 | [Publish signed setup metadata on request](0229-publish-signed-setup-metadata-on-request.md) | Accepted | 2026-12-15 |
| 0230 | [Bind the reviewer to the selected chat connection](0230-bind-the-reviewer-to-the-selected-chat-connection.md) | Accepted | 2026-12-16 |
| 0231 | [Offer reviewed model choices to the chat orchestrator](0231-offer-reviewed-model-choices-to-the-chat-orchestrator.md) | Withdrawn in favor of [0240](0240-select-live-models-for-specialists-and-workflow-nodes.md) | 2026-12-16 |
| 0232 | [Delete selected chats with a recoverable record](0232-delete-selected-chats-with-a-recoverable-record.md) | Accepted | 2026-12-16 |
| 0233 | [Check token budgets against recorded usage](0233-check-token-budgets-against-recorded-usage.md) | Accepted | 2026-12-16 |
| 0234 | [Record classified CLI failures without user content](0234-record-classified-cli-failures-without-user-content.md) | Accepted | 2026-12-16 |
| 0235 | [Keep diagnostic recordings under local operator control](0235-keep-diagnostic-recordings-under-local-operator-control.md) | Accepted | 2026-12-16 |
| 0236 | [Keep authored defaults out of pattern matching](0236-keep-authored-defaults-out-of-pattern-matching.md) | Accepted | 2026-12-16 |
| 0237 | [Add URL credential masks on original text](0237-add-url-credential-masks-on-original-text.md) | Accepted | 2026-12-16 |
| 0238 | [Guard MCP output patterns before SDK compilation](0238-guard-mcp-output-patterns-before-sdk-compilation.md) | Accepted | 2026-12-16 |
| 0239 | [Allow bounded catalog attempts in workflow agent nodes](0239-allow-bounded-catalog-attempts-in-workflows.md) | Accepted | 2026-12-16 |
| 0240 | [Select live models for specialists and workflow nodes](0240-select-live-models-for-specialists-and-workflow-nodes.md) | Accepted | 2026-12-17 |
| 0241 | [Coordinate dynamic workflows in the root chat](0241-coordinate-dynamic-workflows-in-the-root-chat.md) | Accepted | 2026-12-17 |
| 0242 | [Continue eligible agents across chat turns](0242-continue-eligible-agents-across-chat-turns.md) | Accepted | 2026-12-17 |
| 0243 | [Keep chat names separate from workflow identity](0243-keep-chat-names-separate-from-workflow-identity.md) | Accepted | 2026-12-17 |
| 0244 | [Generate chat titles on the selected connection](0244-generate-chat-titles-on-the-selected-connection.md) | Accepted | 2026-12-17 |
| 0245 | [Preserve the origin of a delegated message across session readers](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md) | Accepted | 2026-12-18 |
| 0246 | [Reserve answer space on the reviewed Savant connection](0246-reserve-answer-space-on-the-reviewed-savant-connection.md) | Accepted | 2026-12-18 |
| 0247 | [Keep refused or uncertain actions from switching tools](0247-keep-refused-or-uncertain-actions-from-switching-tools.md) | Accepted | 2026-12-18 |
| 0248 | [Confirm a fresh chat once at the point of departure](0248-confirm-a-fresh-chat-once-at-the-point-of-departure.md) | Accepted | 2026-12-18 |
| 0249 | [Use one CLI child per title attempt for accounting](0249-use-one-cli-child-per-title-attempt-for-accounting.md) | Accepted | 2026-12-18 |
| 0250 | [Coordinate private diagnostic files in the CLI adapter](0250-coordinate-private-diagnostic-files-in-the-cli-adapter.md) | Accepted | 2026-12-19 |
| 0251 | [Align Managed clients and account ownership](0251-align-managed-clients-and-account-ownership.md) | Proposed | 2026-12-19 |
| 0252 | [Allow isolated Managed development during Product Phase 1](0252-allow-isolated-managed-development.md) | Accepted, amended 2026-12-20, clarified 2026-12-22 | 2026-12-19 |
| 0253 | [Admit bounded conjuncts in structured questions](0253-admit-bounded-conjuncts-in-structured-questions.md) | Accepted | 2026-12-19 |
| 0254 | [Keep twelve inspection rows at 80×24](0254-keep-twelve-inspection-rows-at-the-terminal-floor.md) | Accepted, amended 2026-12-20 | 2026-12-19 |
| 0255 | [Keep compact chat views separate from execution](0255-keep-compact-chat-views-separate-from-execution.md) | Accepted | 2026-12-19 |
| 0256 | [Recover individual workflow and agent history items](0256-recover-individual-workflow-and-agent-history-items.md) | Accepted, amended by [0258](0258-allow-readers-during-selective-history-changes.md) | 2026-12-19 |
| 0257 | [Bound local chat requests and wait for route capacity](0257-bound-local-chat-requests-and-wait-for-route-capacity.md) | Accepted | 2026-12-20 |
| 0258 | [Allow readers during selective history changes](0258-allow-readers-during-selective-history-changes.md) | Accepted | 2026-12-21 |
| 0259 | [Review account-free search after a store identity change](0259-review-account-free-search-after-a-store-identity-change.md) | Accepted, amended by [0261](0261-review-a-new-search-account-after-a-store-change.md) | 2026-12-21 |
| 0260 | [Finish chat after a failed search](0260-finish-chat-after-a-failed-search.md) | Accepted | 2026-12-21 |
| 0261 | [Review a new search account after a store change](0261-review-a-new-search-account-after-a-store-change.md) | Accepted | 2026-12-21 |
| 0262 | [Browse the current chat without an external editor](0262-browse-the-current-chat-without-an-external-editor.md) | Accepted | 2026-12-21 |
| 0263 | [Guide Node setup for confined tests](0263-guide-node-setup-for-confined-tests.md) | Accepted, amended by [0265](0265-check-node-setup-by-host-capability.md) | 2026-12-21 |
| 0264 | [Qualify Node 22.24.0 for guided current-project setup](0264-qualify-node-22-24-for-guided-current-project-setup.md) | Superseded by [0265](0265-check-node-setup-by-host-capability.md) | 2026-12-21 |
| 0265 | [Check Node setup by host capability](0265-check-node-setup-by-host-capability.md) | Accepted | 2026-12-21 |
| 0266 | [Separate command isolation from approval](0266-separate-command-isolation-from-approval.md) | Accepted, amends [0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md) and [0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) | 2026-12-22 |
| 0267 | [Run project tools in a disposable offline Linux environment](0267-run-project-tools-in-a-disposable-offline-linux-environment.md) | Accepted, amended by [0268](0268-scope-dependency-transfers-and-workflow-isolation-to-the-operation.md) | 2026-12-22 |
| 0268 | [Scope dependency transfers and workflow isolation to the operation](0268-scope-dependency-transfers-and-workflow-isolation-to-the-operation.md) | Accepted, amends [0029](0029-tool-policy-hardening.md), [0084](0084-consent-before-a-local-mcp-spawn.md) and [0267](0267-run-project-tools-in-a-disposable-offline-linux-environment.md) | 2026-12-22 |
| 0269 | [Record confirmed offline exits in the workflow tool trace](0269-record-confirmed-offline-exits-in-the-workflow-tool-trace.md) | Accepted | 2026-12-22 |
| 0270 | [Refuse a contended migration after the lock timeout](0270-refuse-contended-migration-after-timeout.md) | Accepted, amends [0073](0073-history-db-migration-lock.md) | 2026-12-23 |
| 0271 | [Stage the website CLI installation before switching the launcher](0271-stage-the-website-cli-installation.md) | Superseded by [ADR-0275](0275-install-a-private-cli-runtime-per-platform.md) | 2026-12-24 |
| 0272 | [Scope push checks to content changes](0272-scope-push-checks-to-content-changes.md) | Accepted, amends [0206](0206-node-22-compatibility-is-verified-in-two-tiers.md), amended by [ADR-0276](0276-authorize-native-releases-and-updates.md) | 2026-12-24 |
| 0273 | [Stage the Windows CLI installation](0273-stage-the-windows-cli-installation.md) | Superseded by [ADR-0275](0275-install-a-private-cli-runtime-per-platform.md) | 2026-12-24 |
| 0274 | [Check and stage CLI updates by user choice](0274-check-and-stage-cli-updates-by-user-choice.md) | Superseded by [ADR-0276](0276-authorize-native-releases-and-updates.md) | 2026-12-25 |
| 0275 | [Install a private CLI runtime per platform](0275-install-a-private-cli-runtime-per-platform.md) | Accepted | 2026-12-27 |
| 0276 | [Authorize native releases and updates separately from npm](0276-authorize-native-releases-and-updates.md) | Accepted | 2026-12-27 |
| 0277 | [Use tough and python-tuf for native delivery](0277-use-tough-and-python-tuf-for-native-delivery.md) | Accepted | 2026-12-27 |
| 0278 | [Admit finite read-only review plans](0278-admit-finite-read-only-review-plans.md) | Accepted | 2026-12-30 |
| 0279 | [Scope live assignment guidance and facts](0279-scope-live-assignment-guidance-and-facts.md) | Accepted | 2026-12-30 |
| 0280 | [Correlate delegated costs and nested workflow runs](0280-correlate-delegated-costs-and-nested-workflow-runs.md) | Accepted | 2026-12-30 |
| 0281 | [Reserve read-only work through verification](0281-reserve-read-only-work-through-verification.md) | Accepted | 2026-12-30 |
| 0282 | [Review child work and retain eligible results](0282-review-child-work-and-retain-eligible-results.md) | Accepted | 2026-12-30 |
| 0283 | [Compose authored workflows under the root run](0283-compose-authored-workflows-under-the-root-run.md) | Accepted | 2026-12-30 |
| 0284 | [Review generated work and join independent children](0284-review-generated-work-and-join-independent-children.md) | Accepted | 2026-12-30 |
| 0285 | [Resume a started private attempt before provider entry](0285-resume-a-started-private-attempt-before-provider-entry.md) | Accepted | 2026-12-30 |
| 0286 | [Review supplied comparisons in the foreground chat](0286-review-supplied-comparisons-in-the-foreground-chat.md) | Accepted | 2026-12-30 |
| 0287 | [Verify one review input in the root session](0287-verify-one-review-input-in-the-root-session.md) | Accepted | 2026-12-30 |
| 0288 | [Allocate independent rechecks across a pinned release](0288-allocate-independent-rechecks-across-a-pinned-release.md) | Accepted | 2026-12-30 |
| 0289 | [Deliver one reviewed fact to named readers](0289-deliver-one-reviewed-fact-to-named-readers.md) | Accepted | 2026-12-30 |
| 0290 | [Reopen a local review without resuming work](0290-reopen-a-local-review-without-resuming-work.md) | Accepted | 2026-12-30 |
| 0291 | [Bind job controls to the displayed operation](0291-bind-job-controls-to-the-displayed-operation.md) | Accepted | 2026-12-30 |
| 0292 | [Rehearse portable workflow cases without launch authority](0292-rehearse-portable-workflow-cases-without-launch-authority.md) | Accepted, amended by [ADR-0296](0296-verify-durable-predecessors-in-workflow-comparisons.md) | 2026-12-30 |
| 0293 | [Bind integration evidence to one reviewed candidate](0293-bind-integration-evidence-to-one-reviewed-candidate.md) | Accepted | 2026-12-30 |
| 0294 | [Reorder ready sections within a release rotation](0294-reorder-ready-sections-within-a-release-rotation.md) | Accepted | 2026-12-31 |
| 0295 | [Retire a worker question without replaying its delivery](0295-retire-a-worker-question-without-replaying-its-delivery.md) | Accepted | 2026-12-31 |
| 0296 | [Verify durable predecessors in workflow comparisons](0296-verify-durable-predecessors-in-workflow-comparisons.md) | Accepted, amends [0292](0292-rehearse-portable-workflow-cases-without-launch-authority.md) | 2026-12-31 |
| 0297 | [Review additional tests with a blind reader](0297-review-additional-tests-with-a-blind-reader.md) | Accepted | 2026-12-31 |
| 0298 | [Stop chat spending on unknown usage](0298-stop-chat-spending-on-unknown-usage.md) | Accepted | 2026-12-31 |
| 0299 | [Verify declared tables before relying on a summary](0299-verify-declared-tables-before-relying-on-a-summary.md) | Accepted | 2026-12-31 |
| 0300 | [Bound a direct reader and explain a rejected reply](0300-bound-a-direct-reader-and-explain-a-rejected-reply.md) | Accepted, amended by 0303, amends [0119](0119-an-interrupted-turn-stays-as-a-content-free-marker.md), [0201](0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md) | 2027-01-01 |
| 0301 | [Require a usable text answer before workflow consumption](0301-require-a-usable-text-answer-before-workflow-consumption.md) | Accepted | 2027-01-01 |
| 0302 | [Check assigned records before accepting a final list](0302-check-assigned-records-before-accepting-a-final-list.md) | Accepted | 2027-01-01 |
| 0303 | [Finish direct launches before automatic delivery](0303-finish-direct-launches-before-automatic-delivery.md) | Accepted, amends [0300](0300-bound-a-direct-reader-and-explain-a-rejected-reply.md) | 2027-01-01 |
| 0304 | [Separate completed direct reads from new assignments](0304-separate-completed-direct-reads-from-new-assignments.md) | Accepted | 2027-01-01 |
| 0305 | [Read a pinned set through one local view](0305-read-a-pinned-set-through-one-local-view.md) | Accepted | 2027-01-01 |
| 0306 | [Keep template reads from activating skipped routes](0306-keep-template-reads-from-activating-skipped-routes.md) | Accepted | 2027-01-01 |
| 0307 | [Budget extra reader time at claim](0307-budget-extra-reader-time-at-claim.md) | Accepted | 2027-01-01 |
| 0308 | [Review missing release readings together](0308-review-missing-release-readings-together.md) | Accepted | 2027-01-01 |
| 0309 | [Require an observed read before workflow handoff](0309-require-an-observed-read-before-workflow-handoff.md) | Accepted | 2027-01-02 |
| 0310 | [Preserve quality in review selection](0310-preserve-quality-in-review-selection.md) | Accepted | 2027-01-02 |

## Creating a new ADR

1. Copy the [ADR template](../standards/adr-template.md) to the next available number, `NNNN-your-slug.md`.
2. Fill in the H1, bold **Status** / **Date** / **Related** lines, then `## Context`, `## Decision`, `## Consequences` (`### Positive` / `### Negative` with mitigations / optionally `### Neutral` for scope notes, non-reversals, and forward pointers).
3. Use `Proposed` for an open decision and `Accepted` for a settled one. Preserve the original date and record later acceptance separately. Cross-link siblings and reference [tech-stack.md](../tech-stack.md) for versions. Add an **Amends** line for decisions this one refines, link back from each affected record and update the index.
4. If a later ADR overrides this one, mark the old one `Superseded by NNNN` and link forward. Do **not** delete or rewrite the old ADR — the historical reasoning is the point.
5. To **refine, clarify, or reconcile** an Accepted ADR *without reversing it* (e.g. a later ADR refines its mechanism), amend it **in place** with a dated `> Amended YYYY-MM-DD: …` note that points to the driving ADR — never a silent rewrite. Reversing a decision is a supersession (step 4), not an amendment. The rule is in [documentation-style.md](../standards/documentation-style.md) §7.
