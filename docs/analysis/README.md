# Analysis

This folder holds **research and analysis** that informs the product but is not itself a
binding spec. It answers two kinds of question: *what is the competitive landscape and
where do we win?* and *where did the design in the rest of the tree actually come from?*

It has two parts:

- **Living research** — dated analysis documents (competitive analysis, market notes).
  These carry an ISO date in the filename and may be superseded by a newer dated file.
- **`_archive/`** — the frozen raw analysis JSONs that seeded the entire `docs/` tree,
  plus a [provenance map](_archive/README.md) linking each frozen section to the living
  doc it became.

## Documents

| Document | What it is |
|----------|-----------|
| [CLI acceptance evidence](UAT/README.md) | Dated acceptance reports, scenarios, findings and execution ledgers. |
| [managed-inference-business-model-2026-06-03.md](managed-inference-business-model-2026-06-03.md) | Decision analysis: BYOK vs managed inference (Relavium's own keys, metered by license). ToS/legality, competitive pricing, unit economics, gateway architecture, compliance. Led to the dual-mode decision ([ADR-0012](../decisions/0012-managed-inference-dual-mode.md)). |
| [Multimodal I/O design](multimodal-io-design-2026-06-07.md) | Input and output media, storage and provider normalization decisions. |
| [models-dev-dynamic-catalog-enrichment-2026-07-11.md](models-dev-dynamic-catalog-enrichment-2026-07-11.md) | Design analysis: enriching the model catalog with per-model **price** + **effort/capability** data from the open `models.dev` database. Five alternatives (runtime-dynamic, vendored snapshot, hybrid, status quo, live-only) with pros/cons against local-first, cost-cap safety, and the frozen seam. Informs a future ADR extending [ADR-0064](../decisions/0064-live-model-catalog.md). |
| [cli-ux-benchmark-2026-11-08.md](cli-ux-benchmark-2026-11-08.md) | Retained terminal UX requirements and the dated Relavium Home reach inventory; informs ADR-0122 and MVP-2. |
| [macos-file-write-compatibility-2026-11-15.md](macos-file-write-compatibility-2026-11-15.md) | Local metadata compatibility and the in-place versus atomic-publication tradeoff informing ADR-0127. |
| [chat-context-command-and-latency-2026-11-15.md](chat-context-command-and-latency-2026-11-15.md) | Source-grounded context omission, latency evidence limits, scoped correction proposal and notes for existing MVP-4/MVP-5 work. |
| [approval-card-and-chat-modes-2026-11-16.md](approval-card-and-chat-modes-2026-11-16.md) | Measured weaknesses of the approval card and the four chat modes, a product-neutral survey of how comparable agents place, size and word consent prompts and define read-only modes, and the patterns adopted (ADR-0129/0130/0131). |
| [chat-child-execution-2026-12-04.md](chat-child-execution-2026-12-04.md) | Independent agent and workflow execution from chat, including follow-ups, questions, approval routing, recovery, result delivery, and private retention. Informs the 2.6.N and 2.6.O ADRs. |
| [web-search-2026-12-13.md](web-search-2026-12-13.md) | No-account search, free allowances, search quality in Turkish and English, and the independent Web and network MCP paths in MVP-7. |
| [search-provider-routing-2026-12-13.md](search-provider-routing-2026-12-13.md) | Second account-free search pilot, live schema compatibility and trade-offs in selecting a backup. |
| [auto-network-approvals-2026-12-13.md](auto-network-approvals-2026-12-13.md) | Web and MCP approval patterns, an Auto policy check and the limits of prompt counts. |
| [account-free-search-2026-12-14.md](account-free-search-2026-12-14.md) | Follow-up on two independent backup recipients, public MCP admission and a bilingual search sample. ADR-0215 retained. |
| [diagnose-mode-2026-12-16.md](diagnose-mode-2026-12-16.md) | [MVP-12 unit 10.6](../roadmap/phases/mvp-12/diagnose-mode.md) · CLI Diagnose mode. Settings walkthrough, source coverage, private recording and reviewed support reports. |
| [provider-subscription-access-2026-12-16.md](provider-subscription-access-2026-12-16.md) | Subscription eligibility for ChatGPT, Claude, GitHub Copilot and Google AI. Direct model access, local runtimes, credential renewal, account-specific model selection and spending controls. |
| [dynamic-workflows-2026-12-17.md](dynamic-workflows-2026-12-17.md) | Six parallel review attempts, authoring, failure and cost analysis, controlled context probes and the rationale for [dynamic workflows](../roadmap/phases/mvp-12/dynamic-workflows.md) and [agent continuity](../roadmap/phases/mvp-12/agent-continuity.md). |
| [dynamic-workflows-2026-12-18.md](dynamic-workflows-2026-12-18.md) | Savant effort and output limits. Clarifies the original investigation and distinguishes the two catalog revisions. |
| [Scaling chat delegation to 100 or more subagents](subagent-scaling-2026-12-28.md) | Turn limits, protected worker results, measured delivery gaps, nested scheduling and acceptance criteria. |
| [Designing agents and workflows around verifiable outcomes](agent-workflow-improvement/README.md) | 2026-12-29 · Product journeys, local experiments, bounded scheduling, shared evidence, workflow reuse and proposed evaluation gates. |
| [CI duration and scheduling](ci-duration-2026-12-29.md) | Measured job times, duplicate work, test partitioning and checks for the next full run. |
| [_archive/README.md](_archive/README.md) | Provenance map: which living docs were seeded by which frozen raw-analysis section. The archive is frozen apart from its explicitly recorded maintainer-directed editorial redaction. |

## Conventions

Analyses record observations and proposals. Accepted [decisions](../decisions/README.md)
and the [reference](../reference/README.md) govern implementation. Confirm a
measurement on the candidate revision before using it as acceptance evidence.

- **Dated research** uses an ISO-date suffix: `managed-inference-business-model-2026-06-03.md`.
  When the analysis is redone, a new dated file is added rather than overwriting the old
  one — the dated trail is the point.
- **Analysis is not a spec.** Concrete specs (schemas, contracts, DDL, node types) live
  in their one canonical home under [reference/](../reference/README.md); analysis links
  to them rather than restating them (see
  [documentation-style.md](../standards/documentation-style.md) §6).
- **The archive is one-way and frozen.** Apart from its documented editorial
  redaction, the archive receives no edits or new "current" content. See [_archive/README.md](_archive/README.md).

For where this folder sits in the overall taxonomy, see
[documentation-style.md](../standards/documentation-style.md) §4.

## Maintainer documentation direction — 2026-11-15

Retain technical findings and Relavium acceptance requirements without naming or
linking the external agent products investigated. This editorial pass removes
such comparisons from the tracked research and dependent documentation; it does
not change accepted technical decisions or published version history. The
[archive redaction exception](_archive/README.md#maintainer-directed-editorial-redaction--2026-11-15)
is recorded explicitly; ignored local working research is not product documentation. Required dependency/provider provenance and truthful contributor-tool
attribution remain separate from product comparisons.
