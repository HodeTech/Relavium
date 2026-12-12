---
name: add-llm-adapter
description: >
  Add a new LLM provider adapter behind the LLMProvider seam in packages/llm without leaking a single vendor SDK type across it: implement the seam interface, normalize system-prompt placement / tool schema / tool-call round-trip / streaming events / stop reasons / usage to the canonical Relavium types, map the provider into the generated model catalog for cost, wire it into the fallback runner config, and add the per-provider conformance test (recorded fixtures on PR, live nightly). USE FOR: integrating a new model provider into @relavium/llm. DO NOT USE FOR: adding a new top-level workspace package (use ../add-package/SKILL.md), changing the seam *interface* itself (that supersedes ADR-0011 — use ../write-adr/SKILL.md), or restating the seam contract (it has one canonical home in docs/reference/shared-core/llm-provider-seam.md).
---
# Add an LLM provider adapter

## Purpose
Integrate a new model provider into `packages/llm` (`@relavium/llm`) as a thin adapter that lives **entirely behind the `LLMProvider` seam** — so `packages/core` and every surface keep talking to one provider-agnostic interface in Relavium/Zod types only. The adapter translates one provider's wire behavior into the canonical request/result/stream shapes and back; nothing SDK-shaped escapes it. This is the highest-leverage Relavium-specific scaffold: get the normalization and the conformance test right and provider drift becomes a red CI run instead of a production incident. The seam itself is the immovable contract from [ADR-0011](../../../docs/decisions/0011-internal-llm-abstraction.md); its canonical types live in [llm-provider-seam.md](../../../docs/reference/shared-core/llm-provider-seam.md). This skill changes the *implementation behind* the seam, never the seam.

## When to use
- A new API-based provider must be callable from an agent node (a model id routes to it).
- A provider you already support ships a new wire dialect that needs its own normalization path.
- For a data-only registration, first check the existing [protocol profiles](../../../docs/reference/shared-core/provider-protocol-profiles.md). A reviewed provider can share an existing transport.

## When not to use
- You need to change the seam *interface* — add a method, a chunk variant, or let a vendor type through. That supersedes [ADR-0011](../../../docs/decisions/0011-internal-llm-abstraction.md); stop and run ../write-adr/SKILL.md. The seam is immovable; this skill works strictly behind it.
- You are adopting a multi-LLM *framework* (LangChain, a router, **and never the Vercel AI SDK**) — forbidden by ADR-0011 absent a named-trigger superseding ADR.
- You are scaffolding a brand-new workspace package — use ../add-package/SKILL.md.
- A supported local server only needs an operator connection. Follow the [local server wizard](../../../docs/reference/cli/provider-and-model-management.md#local-server-wizard).

## Inputs
| Input | Description |
|-------|-------------|
| Provider id | A built-in ID in `LLM_PROVIDERS` or a reviewed provider identity. `BuiltInLlmProviderId` is closed. `LlmProviderId` also admits validated registered names. |
| SDK / transport | The official TS SDK to wrap, or `openai` + a custom `baseURL` if OpenAI-compatible. An SDK dependency stays strictly inside `packages/llm/src/adapters/*`. |
| Capabilities | `{ tools, streaming, parallelToolCalls, vision, promptCache, reasoning }` — what this provider genuinely supports, for the `supports` capability flags. |
| Model IDs and source | Exact upstream identifiers, route, protocol, billing audience, dated tariff and applicable public or private authority. |
| Wire facts | The provider's native system-prompt placement, tool schema shape, tool-call/result round-trip, streaming events, stop reasons, and usage fields — the six things to normalize. |

## Workflow
1. **Confirm the seam doesn't have to move.** Read [llm-provider-seam.md](../../../docs/reference/shared-core/llm-provider-seam.md) end to end. Map every one of this provider's behaviors onto the *existing* canonical types (`LlmRequest`, `ContentPart`, `LlmResult`, `StopReason`, `Usage`, `StreamChunk`, `CapabilityFlags`). If something genuinely does not fit, that is an ADR (../write-adr/SKILL.md) superseding ADR-0011 — not an edit here. Reach provider-specific features only through the typed `providerOptions` escape hatch and the `supports` flags, never by widening the seam.
2. **Choose the protocol and operation.** Inspect `packages/llm/src/adapters/{anthropic,gemini,openai,profiled-chat,openai-responses}.ts`. Check whether an existing protocol profile can represent the complete wire behavior. Keep SDK imports inside the adapter. Measure cold startup if adding eager imports. Never infer support from a spelling or base URL.
3. **Implement `LlmProvider`.** Provide `id`, `generate(req, key)`, `stream(req, key)`, and `supports`. The `key` argument is **host-aware** ([ADR-0018](../../../docs/decisions/0018-desktop-execution-and-rust-egress.md)): a **resolved key** on the Node-style surfaces (CLI, VS Code host, Phase-2 Bun API), where the adapter attaches it just before the request inside the one trusted process; and a **key *reference*** on the desktop, where the adapter hands the request shape + reference to its injected transport and the Rust `llm_stream` command reads the actual key from the keychain and attaches the `Authorization` header — the raw key never enters the WebView. Either way the key (sourced from the OS keychain at call time per [ADR-0006](../../../docs/decisions/0006-os-keychain-for-api-keys.md)) is never serialized into a checkpoint, a run event, or a log line. Keep the adapter's **HTTP transport injected** so the one adapter runs on every host (desktop wires the Rust-delegated transport, the Node surfaces a direct `fetch`/SDK one) and `@relavium/llm` stays platform-agnostic. Thread `req.signal` (`AbortSignal`) through so cancellation works identically on every host (on desktop it aborts the Rust request). A provider `raw` payload may be carried out as `unknown` for debugging — never typed as a vendor shape.
4. **Normalize the six things — canonical in → native out, native in → canonical out.** Cite the per-provider tables in [llm-provider-seam.md](../../../docs/reference/shared-core/llm-provider-seam.md); do not restate them here, implement against them:
   1. **System-prompt placement** — `req.system` is one top-level field; route it to the provider's home (Anthropic top-level `system`, OpenAI/DeepSeek a prepended `{role:'system'}` message, Gemini `systemInstruction`).
   2. **Tool / function schema** — one canonical `JSONSchema7` per `ToolDef` reshaped into the provider's native tool shape. If the provider restricts JSON-Schema (the Gemini case: no `$ref`, limited formats), **validate and strip unsupported keywords before sending** — never pass an unsupported schema through.
   3. **Tool-call / result round-trip** — map assistant tool calls and tool results both ways. If the provider exposes **no tool-call id** (the Gemini case), **synthesize and track ids by name + order inside the adapter** and rehydrate them into `ContentPart.tool_call.id` / `tool_result.toolCallId` — callers always see ids.
   4. **Streaming events** — fold the native event stream into the one `StreamChunk` union (`text_delta` / `tool_call_start` / `tool_call_delta` / `tool_call_end` / `stop` / `error`). Concatenate tool-arg JSON deltas across `tool_call_delta` and **parse once at `tool_call_end`**. Some providers need an opt-in to emit final usage (OpenAI's `stream_options:{include_usage:true}`) — set it.
   5. **Stop reasons** — map every native reason onto the five-value `StopReason` enum (`stop | length | tool_use | content_filter | error`). No native string leaks out.
   6. **Usage** — map native token fields into `Usage.inputTokens`/`outputTokens` (+ `cacheReadTokens`/`cacheWriteTokens` where the provider exposes them). The final `stop` chunk always carries `stopReason` + `usage`.
5. **Prove metadata and economics.** Use [provider and model resolution](../../../docs/reference/shared-core/provider-and-model-resolution.md) to identify the exact deployment. Review the built-in mapping in `packages/llm/src/catalog/catalog-providers.ts` where applicable. Compare the published profile against the installed code by model and operation. Check the unit, dated rate, context, output limit, cache, effort and independent tool evidence. A missing rate stays unknown. A strict cap requires a verifiable bound. Never copy prices across routes or from response totals.
6. **Bind each occurrence.** Wire the factory in `packages/llm/src/providers.ts`. Use `modelPlanEntries` and the CLI host resolver for the effective primary, each fallback and separate auxiliary calls. Retain approved destination and binding through the final dispatch guard. Validate reordered and identical pairs, rotation before send, resume and old-reader behavior. See [ADR-0210](../../../docs/decisions/0210-bind-each-plan-entry-to-its-selected-deployment.md).
7. **Register the consumer.** Built-ins use `LLM_PROVIDERS` in `packages/shared/src/constants.ts` and `KNOWN_PROVIDERS` in `apps/cli/src/engine/providers.ts`. Reviewed identities follow the approved registration and profile. Prove the real starter and shell path, keyless browsing, exact confirmation, time-based invalidation and honest repair. Saving credentials sends no generation. Record each paid check under its diagnostic owner.
   For native discovery follow [ADR-0213](../../../docs/decisions/0213-validate-native-model-pages-before-publication.md) and the [discovery contract](../../../docs/reference/shared-core/llm-provider-seam.md#model-discovery--the-listmodels-capability-adr-0064). Exercise the real response reader before SDK defaults, including missing collections, decoded size, partial responses, pagination, account changes and cancellation during a body read. Keep the last complete observation on failure.
8. **Exercise the installed wire offline.** Follow [conformance](../../../packages/llm/src/conformance/README.md). Use a recording test transport and independent expected values. Compare the selected route, actual sends, live controls and reopened ledger. Include cancellation, refusal, duplicate and missing receipts, later tool rounds, partial usage and a wrong adapter. An uncertain delivery stops retries and fallback under [ADR-0211](../../../docs/decisions/0211-send-once-and-recover-by-operation-outcome.md). Live qualification needs its own authorized run. Never turn on production from a fixture.
9. **Verify with no vendor leak.** Run the full graph; confirm the boundary lint passes (the SDK import is confined to the adapter file) and no vendor type appears in `index.ts` or any `packages/core` test.
   ```bash
   pnpm turbo run lint typecheck test --filter=@relavium/llm...
   ```
10. **Commit** with ../commit-and-pr/SKILL.md scoped to the package: `feat(llm): add <provider> adapter behind the LLMProvider seam` with a `Refs: ADR-0011` trailer.

## Outputs
- A qualified profile or adapter, its consumer wiring and reproducible offline evidence.
- A comparison of the old and new paths, with any retained gates identified.
- No vendor SDK type anywhere above the adapter; the boundary lint green.

## Done criteria
- [ ] The seam interface was **not** changed; everything fits the existing canonical types, with provider-specific features only via `providerOptions`/`supports`.
- [ ] SDK import is confined to `adapters/*`; no vendor type is re-exported or crosses into `packages/core`; `raw` is `unknown`.
- [ ] All six normalizations implemented: system-prompt placement, tool schema (with unsupported-keyword stripping if restricted), tool-call/result round-trip (with id synthesis if the provider has no ids), streaming → `StreamChunk`, stop reasons → the 5-value enum, usage → `Usage`.
- [ ] The target, limits, price basis and effective controls agree across consumer, native request and receipt.
- [ ] Provider registered in the factory and usable in a `fallback_chain`; errors classified as `LlmError` (retryable/fatal).
- [ ] Check the built-in starter and registration lists for a native integration. Exercise approval and activation for a reviewed profile.
- [ ] Key handling host-aware (ADR-0018): a resolved key attached in-adapter on the Node-style hosts; a key *reference* passed to the Rust `llm_stream` egress on desktop (raw key never in the WebView); never logged/checkpointed/sent to the frontend; `AbortSignal` threaded through.
- [ ] The offline conformance suite passes. Live evidence and unresolved gates are labelled separately.
- [ ] The normalized `LlmError.message`/`code` is **secret-free** (no key / `baseURL` / auth / token) — asserted by a secret-bearing-error conformance fixture, not assumed (a declared-but-untested "already redacted" invariant is a future leak; [security-review.md](../../../docs/standards/security-review.md)).
- [ ] **Provenance + default-off.** Any new runtime dependency/SDK the adapter pulls in has an ADR (CLAUDE.md #2) and supply-chain sign-off (security-review.md §Dependency and supply chain); a community / non-official provider or aggregator gateway is **default-off / opt-in**, never auto-listed in the default `fallback_chain`.
- [ ] `pnpm turbo run lint typecheck test --filter=@relavium/llm...` is green; the boundary lint passes.

## Common pitfalls
- **Leaking a vendor type across the seam** — typing `raw` as a vendor shape, re-exporting an SDK enum, or pattern-matching a vendor chunk in `packages/core`. This is the one failure ADR-0011 exists to prevent.
- Widening the seam interface to fit a provider instead of using `providerOptions` — that is an ADR, not an edit.
- Using a model-only lookup for a new route, guessing tariff units or treating a listing as tool qualification.
- Enabling a new writer before the compatible-reader and migration gates pass.

## Related
- The canonical seam types & the six normalization tables: ../../../docs/reference/shared-core/llm-provider-seam.md
- Why the seam is immovable / framework-never stance: ../../../docs/decisions/0011-internal-llm-abstraction.md
- Provider-layer rationale (adapters, fallback, cost, conformance): ../../../docs/architecture/multi-llm-providers.md
- Conformance modes (fixtures on PR, live nightly) & coverage bar: ../../../docs/standards/testing.md
- No-vendor-type-across-the-seam, no-`any`: ../../../docs/standards/code-style-typescript.md
- `LlmError` retryable/fatal classification: ../../../docs/standards/error-handling.md
- Keys from the OS keychain at call time: ../../../docs/decisions/0006-os-keychain-for-api-keys.md
- `fallback_chain` field shapes: ../../../docs/reference/contracts/agent-yaml-spec.md · cost event: ../../../docs/reference/contracts/sse-event-schema.md
- Sibling skills: ../add-package/SKILL.md, ../write-adr/SKILL.md, ../commit-and-pr/SKILL.md
