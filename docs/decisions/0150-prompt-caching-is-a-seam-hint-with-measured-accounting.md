# ADR-0150: Prompt caching is a seam hint with measured accounting

- **Status**: Accepted 2026-11-30
- **Date**: 2026-11-29
- **Decides**: that the intent to cache is one provider-neutral request field (`cache`) and one engine-only marker on a text part (`cacheBreakpoint`), lowered by the Anthropic adapter and ignored by the others; the order of work (the money path and the measurement come before any directive is sent); the engine's marker policy and its 2,048-token floor; the TTL rule and the one-hour caveat; when the hint is enabled; the accounting fields on `cost:updated` and `session_costs` and their migration; the offline baseline harness, the scripted-provider acceptance test and the churn measurement; and what is not decided.
- **Amends**: [ADR-0011](0011-internal-llm-abstraction.md) (the Consequences line that puts prompt caching "out of the common interface by default; surfaced only through `providerOptions`": the caching intent, and only it, becomes a common-path request field; vendor shapes still never cross the seam). It applies [ADR-0030](0030-llm-seam-shape-amendment-reasoning-response-format-provider-executed.md)'s promotion rule and additive-amendment form and does not edit its body. It extends [ADR-0071](0071-models-dev-as-the-model-metadata-source.md) §11 (the context-tier rates gain a tier cache-write rate). It accepts, as an obligation, the measurement that [ADR-0128](0128-content-free-tool-receipts-ground-later-chat-turns.md) §Negative asks MVP-5's caching work to make.
- **Related**: [ADR-0149](0149-the-model-request-has-a-labelled-context-region.md) (the region this hint keeps stable, the tail and notices that change every turn), [ADR-0011](0011-internal-llm-abstraction.md), [ADR-0028](0028-workflow-resource-governance.md) (the pre-egress budget hook), [ADR-0070](0070-durable-per-model-session-cost-attribution.md) (`session_costs`), [ADR-0096](0096-a-request-is-measured-before-it-is-sent.md) (the estimator), [ADR-0102](0102-a-measured-request-owns-its-inert-data-through-egress.md) (request ownership), [ADR-0104](0104-unknown-provider-usage-is-durable-cost-uncertainty.md) (usage evidence), [ADR-0015](0015-managed-mode-data-handling-and-compliance.md) (managed-mode data handling), [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) (the reviewer: its calls are attributed by purpose, see §7), the [seam contract](../reference/shared-core/llm-provider-seam.md#proposed-prompt-cache-hint--mvp-5) (the field rules, the adapter obligations and the conformance list live there), [event reference](../reference/contracts/sse-event-schema.md#context-loaded-undo-and-cache-accounting-events--mvp-5), [database schema](../reference/shared-core/database-schema.md), [MVP-5 plan](../roadmap/phases/mvp-5.md), [unit 1 plan](../roadmap/phases/mvp-5/unit-1-request-foundation.md), the deferred-tasks entry "Cache WRITES are billed at the flat rate, never a context tier's" in [deferred-tasks.md](../roadmap/deferred-tasks.md), and the Phase 2.5.5 register items `#172`, `#188` and `#189` in [phase-2.5.5](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md).

> **Implementation.** U1 carries the accepted design. The [working record](../roadmap/phases/mvp-5/implementation-log.md) records test and release evidence.

## Context

**What exists, checked in the tree.**

- The Anthropic adapter declares `promptCache: true` and sends no cache directive anywhere: `body.system` is `req.system`, a plain string, and messages are mapped block by block and merged by role (`#172`). The flag is read by nothing (`#189`); the OpenAI, DeepSeek and Gemini adapters declare it too, because those providers cache implicitly.
- Usage is already normalised for all four dialects: OpenAI `cached_tokens`, DeepSeek hit and miss counts, Anthropic `cache_read_input_tokens` and `cache_creation_input_tokens` (both required for complete evidence), Gemini `cachedContentTokenCount`. `CostTracker` bills net input, output, cache read and cache write as disjoint classes.
- Three money-path gaps sit behind that. **(a)** The catalog's tier carries `input`, `output` and `cache_read` only; `toPriceTiers` drops the `cache_write` the upstream source now publishes for some tiers, so a write is billed at the model's flat rate whatever tier the prompt landed in. The register records that the trigger for fixing this fired on 2026-11-26 and that the zero-config default model is among the rows. **(b)** `cost()` bills `cacheWriteTokens` at `cacheWritePerMtokMicrocents ?? 0`: a model whose row states no write rate bills its writes at nothing. **(c)** The pre-egress estimate prices the whole input at the plain, non-cached input rate (`inputRateKind: 'non_cached'`); a request that writes the cache costs more than that, so under a strict cost cap the estimate under-states it.
- Nothing measures the benefit. `cost:updated` and `session_costs` carry net tokens only, so a hit rate cannot be shown, and the shared conformance suite has no `cacheWriteTokens` expectation (`#188`).
- ADR-0149 adds a region to every request: about 300 tokens in a chat with no instruction file, no skill and no note, and up to about 21,000 tokens at the default budgets (about 13,000 for the instruction, catalog, Notes and environment sections plus an 8,000-token pool for active skills and rules; ADR-0149, Consequences). It is the stable prefix worth keeping, and it is also the reason a cache write mistake gets expensive.

**The arithmetic, without prices.** A cache write costs more than plain input; a cache read costs less. A prefix written and never read inside its time-to-live is a loss. So caching is a bet on re-reading, the bet must be placed only where it is likely to win, and the only honest claim is a measured one. Break-even reads per write is `(write rate - input rate) / (input rate - cache-read rate)`; the figures come from the catalog row of the model in use, never from this document.

## Decision

**We will express the intent to cache as one provider-neutral hint on the request and one engine-only marker on a text part, lowered by the Anthropic adapter and ignored by the others; we will make a cache write priceable and the saving measurable before any adapter sends the hint; and we will account tokens by cache class on the event and in the session's cost rows, so that a hit rate is shown from data and never from the design.**

```mermaid
flowchart LR
  P1["P1 tier cache-write rate"] --> P2["P2 write rate stated, or no hint"]
  P2 --> P3["P3 cache-aware pre-egress estimate"]
  P3 --> P7["P7 seam fields and Anthropic lowering"]
  P4["P4 accounting: event, columns, migration"] --> P7
  P5["P5 conformance for cacheWriteTokens"] --> P7
  P6["P6 baseline harness recorded"] --> P1
  P6 --> P7
```

### 1. The order of work is part of the decision

Record P6 against the pre-unit request before changing product code. P1–P6 are prerequisites for lowering a cache directive. The implementation log records when each prerequisite passed. See the [U1 work steps](../roadmap/phases/mvp-5/unit-1-request-foundation.md#7-work-steps) for commit order.

| Step | What | Done when |
|---|---|---|
| P1 | **Tier cache-write rate.** `CostTierSchema` accepts `cache_write`; `toPriceTiers` carries it; `CatalogPriceTier` gains `cacheWritePerMtokMicrocents?`; `Rates` gains a write rate; `rateBasisFor` uses the tier's. The snapshot is regenerated through the existing money guard of ADR-0071 §9, and its money fingerprint covers the tier write rate. | A test costs a write above a tier threshold at the tier's rate (and fails on the flat-rate code); `pnpm sync:models` is green on the regenerated snapshot; the deferred-tasks entry is closed. |
| P2 | **Priced writes and discounted reads.** A candidate must declare write rates and read rates below its input rates for the base and each context tier. Check the effective overlay and the Anthropic adapter's catalog. | Iterate over the current catalog, including newly added models. Missing or non-discounted reads and missing tier writes suppress explicit directives. |
| P3 | **Cache-aware admission.** The owned request determines optional `cacheWritePossible` on `TextPreEgressInfo`, per candidate. Price input at the maximum of base and all tiers' input and write rates, retaining the durable `non_cached` literal. Prepared quotes use the same helper. Workflow quotes and their early cross-process re-check carry no cache hint. | A strict cap refuses when only the write premium crosses the cap. Cache-off estimates and workflow replay stay identical. |
| P4 | **Accounting** (section 7). | Verify the columns, upgrade and event fold using a scripted provider before enabling native lowering. |
| P5 | **Usage conformance.** `ConformanceExpectations` gains the cache-usage scenario (`#188`). P7 adds the request-side wire cases from the seam page. | A mutation that swaps or drops the write count fails the usage conformance suite. |
| P6 | **The baseline harness** (section 8) has produced its "before" numbers. | The report for the unmarked request shape is recorded in the unit log. |
| P7 | **The seam fields and the Anthropic lowering** (sections 2 to 6). | The seam page's conformance list passes. |

### 2. The seam additions

```ts
// LlmRequest gains one optional field; the in-flight text part gains one optional marker.
cache?: { enabled: boolean; ttl?: '5m' | '1h' };          // strict; absent is { enabled: false }
type TextPart = { type: 'text'; text: string; cacheBreakpoint?: true };   // seam-only arm; false is refused
```

The seam page owns the rules (a strict object and a closed enum, `true` or absent, never authored, never produced by a provider, the canonical field wins over a `providerOptions` key) and the conformance tests; this ADR decides *that* the fields exist and what they promise: **a cache hint never changes what the model is asked.** With or without it, the model input is identical; it can change cost and latency only. A conformance test compares the request body modulo the cache directive.

- **Engine-only, never durable.** The marker is set on a clone, at the one place where the turn parameters are built, after the projection of ADR-0149; the working transcript `#messages` never holds it. The session part schema is strict and refuses it; the durable union drops it on parse; the seam-only text arm is where it lives, because adding it to the shared base text schema would let the strict session union accept it. Both directions are pinned.
- **Every layer that lists request fields must carry it.** `AgentTurnParams` and `buildRequest` (which enumerates the fields it forwards), the request-ownership capture of [ADR-0102](0102-a-measured-request-owns-its-inert-data-through-egress.md) (which copies own enumerable data, so a plain boolean and a small object travel), the fallback chain's per-entry clone, and each adapter's body builder. A field lost between a layer and its consumer has happened twice in this repository, so a **surface-level test** per hop reads the wire body: a session started through each entry point with `prompt_cache = "auto"` shows the directive on the scripted Anthropic wire, and with `"off"` shows none.
- **No vendor type or vocabulary crosses.** No `cache_control` object, cached-content resource, cache key or retention parameter appears in a Relavium type. `ttl` is a neutral duration with a closed two-value vocabulary that another provider can honour or ignore.

| Considered | Why it lost |
|---|---|
| Keep it in `providerOptions` ([ADR-0011](0011-internal-llm-abstraction.md), the status quo) | The engine would have to know a vendor's option shape to set it, which is exactly what the seam rule forbids; a *positional* marker cannot be expressed in a request-level bag without an index that `foldAdjacent` and `mergeAdjacentSameRole` would invalidate; and a fallback chain has one request and several providers. |
| A flag on the adapter that gates the hint (give `supports.promptCache` a new meaning) | The flag is unconsumed today (`#189`) and all four adapters set it; changing its meaning is a seam break for no gain, because ignoring a hint is safe. The flag keeps its meaning. |
| A structured `system` with a per-block marker | Changes the seam's shape and `system`'s single-string authority (ADR-0081 untouched); the provider's own order already puts tools and system inside the prefix. |

### 3. What each adapter does

| Provider | With `cache.enabled` |
|---|---|
| Anthropic | The [seam contract](../reference/shared-core/llm-provider-seam.md#adapter-obligations) defines the automatic directive, the block mapping, the marker limit and the `providerOptions` precedence. The pinned SDK exposes the top-level field on its create-request type. The wire fixture verifies the lowering. |
| OpenAI and DeepSeek (the shared adapter, a custom base URL included) | Ignore `cache` and every marker. No cache key, retention or routing parameter is sent. Implicit prefix caching applies and the existing usage parser reads its counters. |
| Gemini | Ignores both. No cached-content resource is created. Implicit caching, when applied, is reported and parsed as today. |

A cache belongs to one provider and one model, so a failover or a reseat pays a fresh write; the usage fields show it. `ManagedGatewayProvider` (Phase 2) carries the field through; what a managed deployment may retain at the provider is [ADR-0015](0015-managed-mode-data-handling-and-compliance.md)'s question, not decided here.

### 4. The marker policy (the engine's, in `AgentSession` only)

**One pure function, applied where the turn parameters are built, clones the two messages it touches and never mutates `#messages`.** All markers of a request use the request's one TTL. The region's order is stable-first ([ADR-0149](0149-the-model-request-has-a-labelled-context-region.md) §2: instructions, rules and the skills catalog form the **stable block**; active skills and rules, Notes and the environment follow it), and the first marker sits at the end of the stable block.

| Marker | Where | Marked when |
|---|---|---|
| **1, the stable block** | the last text part of the last stable section that is present (instructions, rules, skills catalog), in the region at the head of the first user message; it sits *before* the compaction summary and the receipt notice. When no stable section is present (a chat with no instruction file, the state of unit 1) the marker sits on the last text part of the region *(proposed, OD-C5)* | a region exists **and** the estimated tokens of tools, system and the marked prefix are at least 2,048 |
| **2, the turn** | the person's own last text part of the pending user message, the last stable part before any host notice and the tail | that part is non-empty text **and** the estimated tokens of everything through it are at least 2,048 |
| **Automatic** | the provider's top-level marker, which follows the last cacheable block of the request | `cache.enabled` |

At most two explicit markers and the automatic one, three in all. The seam page's engine-side policy states the same number.

**Why marker 1 is after the stable block and not at the end of the region.** Sections after the stable block can change inside a session (a skill activated, a note saved). A marker at the end of the whole region would make each such change rewrite the tools, the system prompt and the instructions in front of it as well; a marker at the end of the stable block keeps that prefix readable, and a change after it costs only the tail of the region and the history behind it, which marker 2 and the automatic marker then re-write once. This position is also what units 4 and 5 asked of a "fourth marker before the changing sections": it is satisfied without a fourth marker.

**Why marker 2.** The tail observation of ADR-0149 is a projection: it is in the pending message of the request that carries it and absent from that message in the next request. The automatic marker therefore always lands after the tail, and the entry it writes ends in bytes that the next turn no longer sends, so no entry at a boundary the next turn shares would exist. Marker 2 is that entry: it ends at the user's own text, which is identical in this turn's request and in the next turn's history, so the next turn can read the whole conversation up to it. The automatic marker still serves the rounds *within* a turn, where tool results grow after the pending message and are stable inside the turn (the tail is captured once). Without marker 2, a turn with no tool rounds would pay a write on its whole history and read none of it, which is worse than not caching.

This relies on the provider matching an entry at a block boundary inside its published lookback (about twenty blocks when this was written, not re-verified here). The scripted provider of section 8 models that assumption; the live sample corrects it; if the harness shows marker 2 gains nothing, it is dropped. The policy of two explicit markers is a proposal of the drafting pass (OD-C3, 2026-11-29); the seam page and the unit plans state the same, and a later cut of marker 2 rests on the harness's data only.

**The 2,048-token floor applies to Relavium's explicit markers.** The provider independently applies its own model-specific minimum at each cache position, including the automatic marker. The harness exercises minimums below, at and above the engine's floor. [Anthropic cache limitations](https://platform.claude.com/docs/en/build-with-claude/prompt-caching#cache-limitations)

**What defeats a prefix, said now so that nobody discovers it later**, and each measured, not avoided: a **mode switch that changes the advertised tool set** (the set is filtered per mode by ADR-0057, for example into or out of `plan`, and tools come first in the provider's order, so such a switch is a full miss on the next request); a **reasoning-effort or model change**; a **change to any head section** (a note saved, a skill activated, a reload) and a **compaction**; **receipt eviction** in a saturated session; and a **`window` memory policy**, whose sliding window moves the first retained turn every turn so nothing after the head can be reused. A pause longer than the TTL expires every entry.

### 5. Time to live, and the one-hour caveat

`ttl` is `'5m'` (the default when absent) or `'1h'`. **A write at the longer TTL is billed at a higher write rate than at the shorter, and the catalog carries one write rate per model**; billing a one-hour write at that rate would understate the spend on a money path. Until the catalog (or a user's pricing row) states a rate that prices a one-hour write, **the engine never sends `'1h'`**: the operator setting `[preferences].prompt_cache_ttl = "1h"` is accepted, resolves to `'5m'`, and the host says so once *(a choice of the drafting pass, 2026-11-29, OD-C1; the wording is the unit's)*. No price is stated here.

### 6. When the hint is enabled

The CLI supplies optional `SessionDeps.promptCache` settings for its `'chat'` builder choice. The engine omits the hint when the settings are absent or disabled, or under `memory: none`. The hint requires a priced eligible candidate under P2. Each attempt checks eligibility and reserves spend per candidate, including on fallback. Workflow nodes, `agent run`, compaction and reviewer requests omit the hint. Chat-like `-p` uses the chat rules. Five minutes is the applied lifetime under §5.

### 7. Accounting

- **The public usage and tracker shapes stay compatible.** P1 updates the tracker's selection of write rates. `CostUpdate` gains `cacheReadTokens?` and `cacheWriteTokens?`, present exactly when the usage evidence carried that count as known, including an explicit zero; absent means not reported (the OpenAI chat dialect has no write counter and says nothing).
- **`cost:updated`** gains the same two optional, additive, non-negative integers. `inputTokens` stays net, so one attempt's prompt total is `inputTokens + cacheReadTokens + cacheWriteTokens` and its hit share is the read tokens over that total. Old readers ignore the fields; the event reference owns the row. The `--json` stream carries them like every event. Nothing leaves the machine (floor S15): the data is local and contributor-only.
- **`session_costs`** gains `cache_read_tokens` and `cache_write_tokens` (`tokenCount`: integer, NOT NULL, default 0), folded in the same transaction as the money and keyed like the net columns. The migration is the next free number **at landing** on `development`, never shared with another unit's migration, generated by `pnpm --filter @relavium/db db:generate`, checked by `pnpm db:sync-check`, with the database page updated and an upgrade test. **The money invariant is untouched**: `SUM(cost_microcents)` already includes cache classes, and the new columns are observation.
- **OD-C4 resolved.** `/cost` shows the recorded classes and their share of recorded input. When both totals are zero it says `Cache: no cache tokens recorded`. Legacy and unreported totals share that state. Keep the current durable totals and test mixed legacy rows, partial evidence and fallback. `run_costs` is unchanged.
- **Calls made for another purpose** (the reviewer of [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)) ride the same per-model attribution and need **no new column** *(proposed, OD-C6)*. The reviewer call is an ordinary seam request made through the narrow engine entry that [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) §11 owns (the canonical statement of the call path); its usage is folded by the same `recordSessionCost` into the `(session, model)` row of the model it ran on and announced by an ordinary `cost:updated` (no new event field), so the session total, the budget caps, the money invariant and the cache columns need no change. The host tags the call `purpose = 'reviewer'` in a **process-level in-memory tally** (it reads "this run" after a resume; OD-U9-5 of ADR-0158) (calls, tokens, cost) beside the call, and `/cost` shows its own Reviewer line from that tally (a part of the per-model rows' total, never added to it). The tally is not durable: a resumed session shows the line from its first reviewer call in that process, like the workspace-context line, while the total and the per-model rows stay complete. A durable per-purpose breakdown would need a purpose column on `session_costs` and a change of its unique key; it is not proposed here.

### 8. Measurement

**8.1 The offline baseline harness.** A **vitest harness in `packages/core`** (`src/engine/request-baseline.harness.test.ts`, with the prefix-cache simulator in `packages/llm` test support) that drives the real `AgentSession` through a scripted `LlmProvider`: no network, no key. **It is not a program under `tools/`**: it runs as a test, always asserts the deterministic quantities, and **writes a JSON report file only when `RELAVIUM_BASELINE_REPORT` names a path** (otherwise nothing is written; the report leaves the machine nowhere). A contributor runs it for numbers with `RELAVIUM_BASELINE_REPORT=<path> pnpm --filter @relavium/core exec vitest run src/engine/request-baseline.harness.test.ts`. **Its form, its report shape, its arms and its three layers are [unit 1](../roadmap/phases/mvp-5/unit-1-request-foundation.md) §3.3's** (canonical; this section says what the harness must be able to show). It is the verifier of the plan's budgets and the "before" for every later unit.

| Question the report must answer | Where unit 1's harness answers it |
|---|---|
| `plain`: the request shape of today (the baseline) | arm A, `noRequestContext` and no cache |
| `region`: the default-budget region and the tail, their token share and build cost | arm B against arm A |
| `toolloop`: request and attempt counts per turn when tool rounds carry results of about two thousand tokens | turns 4 and 6 of the 12-turn scenario |
| `modeswitch`: a switch between two modes that advertise different tools | turn 9 of the 12-turn scenario |
| `compaction`: a session that crosses the trigger once, the floor with the region, and the head rewrite | a further variant (proposed — OD-U1-15) |
| `receipts`: a saturated receipt history (ADR-0128), the eviction churn | a further variant (proposed — OD-U1-15) |
| `pause`: a gap longer than the TTL on a virtual clock, the write premium paid with no read | a further variant (proposed — OD-U1-15) |
| `resume`: build, two turns, rebuild from rows, a turn, the one-time miss | a further variant (proposed — OD-U1-15) |

The report holds, per request, the bytes and the estimated tokens of tools, system, region, tail and history, the **common prefix** with the previous request, the scripted provider's cache read, write and net input, and phase times from the monotonic clock where an unmeasured phase is `null` and never 0 and overlapping phases are never summed. **Request and attempt counts** are asserted equal to the scripted expectation (a four-round turn is four requests and four attempts), which catches a region or a capture that quietly adds a round.

**What CI gates and what it only reports.** CI gates deterministic quantities only: token estimates, common-prefix length, request and attempt counts, cache accounting through the scripted provider. Wall-clock figures (capture, assembly, build cost) are reported and judged by the contributor against the plan's budgets in the unit log; a test time limit is a ceiling on a hang, never a measure of speed.

**8.2 The scripted provider and the acceptance test.** The scripted provider simulates a prefix cache from the request it receives: entries exist at the marked boundaries and at the end, a read matches at a block boundary within a twenty-block lookback, a write is reported for the uncached remainder, an entry expires after the TTL on the virtual clock. **Acceptance:** the second request of a session reads at least 90% of the estimated tokens of tools, system and region as cache read. This proves the engine's request is prefix-stable and that the seam, the accounting and the event plumbing work; it says nothing about any provider's real hit rate, and the tests that use it say so in their title. The same run compares three policies (no marker; the stable-block marker and the automatic one; the full policy) and records the order of their net savings, so marker 2 is justified or dropped by data.

**8.3 The churn measurement** that ADR-0128 asks of this work. For every scenario the harness records, per turn, the estimated tokens rewritten (the prefix not shared with the previous request) and attributes them to a cause: the tail, receipt eviction, a head change (a note, a skill, a reload), a compaction, a mode switch, a model switch. By construction the common prefix of two consecutive requests of one turn is the whole earlier request (the tail is captured once), and across two turns it reaches at least the earlier turn's pending user text when no head change, compaction, receipt eviction, mode change or model change intervened and the memory policy is omitted or `summary`; a pin asserts both. The other numbers are **recorded in the unit log, not promised**. A refinement of receipt eviction that the numbers motivate is a separate ADR; this one pre-empts nothing.

**8.4 Real providers.** A live sample against a real provider is a contributor-run, opt-in measurement whose result (date, model, token classes) is recorded in the unit log. Nothing in a document or in the product states a hit rate, a latency gain or a percentage saved.

**8.5 The net figure.** The harness computes `reads × (input − cache read) − writes × (write − input)` per attempt and sums it per policy. Drop marker 2 if stable-plus-automatic matches or exceeds the full policy's net benefit across the scripted reuse scenarios. `/cost` reports recorded token classes.

### 9. What is not decided

Any cache key, retention or routing parameter for OpenAI-family providers, and any cached-content resource for Gemini (stateful and billed storage: its own decision); caching for workflow `agent` nodes (it changes the cost profile of unattended runs); sharing a prefix across sessions (ADR-0149's per-session nonce prevents it; a content-keyed nonce is the refinement); a one-hour write price source; keeping the tool list constant across modes to preserve the prefix (it changes what the model can do); a refinement of receipt eviction; recording cache tokens in `run_costs`; automatic disabling of the hint on a measured net loss (the `pause` scenario will show whether it is needed); any statement of a hit rate or a saving. No provider-specific field is added to a Relavium type under this ADR: [ADR-0011](0011-internal-llm-abstraction.md) and the project's non-negotiable rule 4 (no vendor SDK type crosses the `@relavium/llm` seam) stand.

**Review dispositions.** The OD identifiers remain stable for cross-references.

| Id | Question | Disposition |
|---|---|---|
| OD-C1 | A one-hour write is priced differently from a five-minute one, and the catalog has one write rate | the engine never sends `'1h'` until a rate that prices it exists; the setting resolves to `'5m'` and the host says so once (§5) |
| OD-C2 | Which models may receive cache control | require known write rates and discounted read rates in the base and every tier (P2, §1) |
| OD-C3 | How many explicit markers | two plus the automatic one; marker 2 is dropped if the harness shows it gains nothing (§4) |
| OD-C4 | Whether `/cost` needs a reported-calls counter to tell "not reported" from zero exactly | use the recorded-cache wording and existing totals (§7) |
| OD-C5 | Where marker 1 sits when no stable section exists | the last text part of the region (§4) |
| OD-C6 | How a side request's cost is attributed (the reviewer of ADR-0158) | the per-model rows plus an in-memory per-process tally, no column and no event field (§7) |

### 10. The amendment notes

Recorded as dated blockquotes when this ADR is Accepted:

- **ADR-0011**, under Consequences / Negative: *Amended by ADR-0150. The caching intent, and only it, is a first-class request field (`cache`) and an engine-only text-part marker; provider vocabulary (`cache_control`, cached-content resources, cache keys) still never crosses the seam, and the other provider-specific features in that list stay in `providerOptions`.*
- **ADR-0071**, under §11: *Extended by ADR-0150. A context tier also carries a cache-write rate where the catalog publishes one, and cache control is lowered only for a model whose write rate, and each tier's, is stated.*
- **ADR-0128**, under Negative (prefix churn): *Accepted as an obligation by ADR-0150 §8.3: the churn is measured and recorded; the eviction step is changed only by a later ADR.*

## Consequences

### Positive

- A provider-neutral hint with a closed vocabulary, lowered where it means something and ignored where it does not, so the seam shape does not bend around one vendor and no vendor type appears in a Relavium type.
- The money path is fixed first: a write is priceable per tier, an unpriceable write is never sent, and the cost cap sees the write premium.
- The saving is a measured, per-session number from data the product already has, and the harness gives every later unit a "before".
- Setting `prompt_cache = "off"` disables Relavium's explicit cache directives. The model receives the same prompt with either setting.

### Negative

- **A cache write is a bet.** A session that pauses beyond the TTL, switches mode often or compacts often pays the write premium without the reads. Mitigation: the 2,048 floor, the net figure in the harness, the `pause` and `modeswitch` scenarios, and the explicit cache preference; automatic disabling is left to the data.
- **Marker 2 (the turn) rests on a provider behaviour (boundary matching inside a lookback) that the offline harness can only assume.** Mitigation: it is stated, the live sample corrects it, and the marker is dropped if it gains nothing.
- **More moving parts on the money path**: a tier rate, an eligibility rule, a changed estimate. Mitigation: each is a numbered prerequisite with its own test, and the order is checked.
- **The hint's reach depends on a pinned SDK** that must expose the top-level directive. Mitigation: a recorded fixture, and the SDK route is the unit's decision.
- **A one-hour TTL is unavailable at first.** Mitigation: said once by the host; the setting is honoured when a rate exists.
- **Two seam additions and a migration** (two columns). Mitigation: additive and optional everywhere; the migration is a `NOT NULL DEFAULT 0` column add.

### Neutral

- OpenAI, DeepSeek and Gemini behave as they do today and gain visible hit counts through the accounting already parsed. Workflow runs are unchanged. Managed mode carries the field unchanged.

## Acceptance

The seam page's conformance list is canonical for the wire (a directive with `enabled: true` and one marked part, the TTL on both, no `cache_control` anywhere with `enabled: false` by a recursive scan, byte-equal bodies for the ignoring adapters, the marker refused or dropped by the session and durable schemas, ownership and failover). This ADR adds: the order of P1 to P6 visible in the log; the tier-write cost test and the money-guard run; the no-write-rate eligibility test; the strict-cap estimate test with no widened literal; a scripted two-request session whose second `cost:updated` carries `cacheReadTokens`; the baseline report with request and attempt counts asserted; the 90% scripted test with its honest title; the three-policy comparison; a test that marker 1 sits at the end of the stable block when one exists and at the end of the region otherwise, and that a change in a section after it leaves marker 1's entry readable; the churn table and the prefix-identity pin; a surface-level test per call site that `prompt_cache` reaches the request; and the control pins of the wire-conformance tool, run explicitly with their mutation checks. The unit is a rigor increment; its separate security sitting covers the stripping of the marker from durable schemas.

> **Implementation clarification (2026-11-30).** P3's cache-aware estimate also covers the one-microcent
> rounding difference between the combined input estimate and up to three disjoint, rounded input
> classes. Both admission and quote use the same kernel. The selected rate and `non_cached` basis
> are recorded as specified above.

> Amended 2026-12-20: corrected the event schema link after the MVP-5 heading changed.
