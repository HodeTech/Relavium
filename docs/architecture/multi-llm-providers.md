# Multi-LLM providers (`packages/llm`)

> Last updated: 2026-12-12

```mermaid
flowchart TB
    Host["Host • account and deployment"] --> Plan["Ordered plan for this operation"]
    Plan --> Core["AgentSession or WorkflowEngine"]
    Core --> Chain["FallbackChain • select an eligible entry"]
    Chain --> Admit["Check binding and spending authority"]
    Admit -->|Approved| Seam["LLMProvider • Relavium types"]
    Admit -->|Refused| Stop["Local outcome"]
    Seam --> Adapter["Protocol adapter"]
    Adapter --> Transport["Host transport"]
    Transport --> Provider["Selected deployment"]
    Provider --> Evidence["Outcome and usage evidence"]
    Evidence --> Receipt["Host accounting and history"]
    Evidence -->|Normalized stream| Core
    Evidence -->|Only if retry is permitted| Chain
```

The CLI resolves the ordered choices for an operation. A primary and a fallback
can name the same model on different connections. The host keeps the selected
occurrence through admission and dispatch. The engine receives Relavium types.
The adapter owns the provider's HTTP representation and SDK types. Only a
trusted host resolves credentials. See the [shared engine](shared-core-engine.md)
and the [provider and model architecture](provider-and-model-management.md).

The diagram describes one request. Catalog updates, account discovery and
billable diagnostics each have their own owner. A discovery result cannot
grant permission to generate. The [rollout register](../roadmap/phases/mvp-9/implementation-log.md#rollout-register)
identifies which consumers use the new records and which retain legacy behavior.

## Context

[ADR-0011](../decisions/0011-internal-llm-abstraction.md) keeps the provider
layer in TypeScript under `@relavium/llm`. Local inference goes directly to
the approved destination. The CLI resolves a credential in its trusted
process. The [desktop design](../decisions/0018-desktop-execution-and-rust-egress.md)
keeps the key in Rust and gives the WebView a reference. See
[local-first execution](local-first-and-security.md).

## The seam

An agent turn requests an operation with a model, messages and any granted
tools. The host resolves a provider for the selected entry. Generation, streaming,
model discovery and media jobs have distinct capabilities. The engine sees
normalized results, usage evidence and a classified error if the operation
fails. [The provider interface](../reference/shared-core/llm-provider-seam.md#the-core-interface)
defines this boundary. The [resolution contract](../reference/shared-core/provider-and-model-resolution.md)
explains how identity, price and availability interact.

## What the adapters abstract

An adapter translates the approved operation into its provider's protocol.
It normalizes results before they reach the engine.

- **Streaming** — each adapter folds its provider's native event stream into the one
  canonical `StreamChunk` union (defined in the
  [LLM provider seam](../reference/shared-core/llm-provider-seam.md#the-core-interface)).
  Token chunks are re-emitted by
  `AgentRunner` on the engine's `RunEventBus` as `agent:token` events
  ([SSE event schema](../reference/contracts/sse-event-schema.md)), which drives the
  live token rendering on each canvas node face
  ([state-management.md](state-management.md)).
- **Tool schemas** — see [Tool normalization](#tool-normalization) below.
- **Transport.** Native generation uses the provider SDKs. OpenAI and
  DeepSeek built-ins use Chat Completions. Anthropic uses Messages and
  Gemini uses its own adapter. Gemini account listing uses a bounded
  HTTP reader under [ADR-0213](../decisions/0213-validate-native-model-pages-before-publication.md).
  A published Responses route does not switch the built-in API.
  Approved custom connections use the [profile for their route](../reference/shared-core/provider-protocol-profiles.md).
- **Cancellation.** The caller can stop waiting while a send still
  needs a final disposition. The engine and host retain ownership of
  admitted work under the [execution policy](../decisions/0211-send-once-and-recover-by-operation-outcome.md).

## Capabilities and the escape hatch

The seam represents text, tools, streaming and usage. The selected deployment’s
capabilities determine which operations can run. The canonical channels include
the **reasoning** content arm and stream triad
([ADR-0030](../decisions/0030-llm-seam-shape-amendment-reasoning-response-format-provider-executed.md))
and the **multimodal media** shapes — the `media` arm, `outputModalities`, the
per-modality `media` capability matrix with `vision` as its derived alias
([ADR-0031](../decisions/0031-llm-seam-shape-amendment-multimodal-io.md); shape landed
at 1.AD, behavior wired 1.AE+). The promotion rule: a capability several providers
share in both directions becomes first-class seam shape; a single-provider quirk —
Anthropic prompt-cache control and thinking budgets, OpenAI tool-call streaming
deltas, Gemini safety settings, parallel-tool-call toggles — stays deliberately
**out of the common path**, reachable only through a typed `providerOptions` escape
hatch on the request (and a `raw` passthrough on the result for debugging). This
keeps the common interface stable and prevents scope creep into a "second product";
escape-hatch usage stays out of `packages/core` and is confined to opt-in agent
config. The exact shapes live in
[llm-provider-seam.md](../reference/shared-core/llm-provider-seam.md).

## Tool normalization

The four providers describe tool/function calling differently — Anthropic uses
`input_schema`, OpenAI/DeepSeek use `function.parameters`, Gemini uses
`functionDeclarations` with a restricted OpenAPI-subset schema. A workflow author
should never have to care. The **`ToolNormalizer`** (in `packages/llm`, on the
Relavium side of the seam) takes the single canonical tool definition Relavium uses
(built-in tools and MCP tools alike — see
[../reference/shared-core/built-in-tools.md](../reference/shared-core/built-in-tools.md)
and [../reference/shared-core/mcp-integration.md](../reference/shared-core/mcp-integration.md))
and translates it into each provider's required shape on the way out, then normalizes
the provider's tool-call response back into one shape on the way in. (The engine-side
`ToolRegistry` and tool dispatch live in `packages/core`; the canonical-tool↔wire
translation lives here.) The result is that the same agent definition, with the same
tools, runs unchanged against any provider — which is also what makes fallback chains
across providers possible.

## Fallback chains

`FallbackChain` applies the [ordered plan](../decisions/0210-bind-each-plan-entry-to-its-selected-deployment.md)
inside a node attempt. The [agent configuration](../reference/contracts/agent-yaml-spec.md#retry-vs-fallback)
limits attempts. The [delivery outcome](../reference/shared-core/llm-provider-seam.md#fallback-lives-outside-the-adapter)
determines whether another send is allowed.

```mermaid
flowchart LR
    Request["Admitted attempt"] --> Outcome{"Observed result"}
    Outcome -->|Completed| Result["Return the answer"]
    Outcome -->|Safe refusal| Budget{"Another attempt allowed?"}
    Budget -->|Yes| Next["Recheck the selected binding"]
    Next --> Request
    Budget -->|No| Stop["Surface the failure"]
    Outcome -->|Possible delivery or committed content| Hold["Stop automatic replay"]
```

A response can be missing even if the provider processed the request.
Switching models in that situation could pay twice or repeat a tool action.
The [engine](shared-core-engine.md#retry-and-fallback) preserves this stop
when applying the outer retry budget.

## Cost tracking

Each physical start can incur a separate charge. Usage can be complete,
partial or missing. The host joins available evidence to the original
owner and applicable price basis even if the selected connection has since
changed. Unknown usage or a missing rate cannot establish free inference.
A reserved amount can remain outstanding when delivery is uncertain.
See [budget and billing admission](../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission),
[usage normalization](../reference/shared-core/llm-provider-seam.md#6-usage),
[run events](../reference/contracts/sse-event-schema.md) and
[durable records](../reference/shared-core/database-schema.md).

## Conformance and drift

Recorded fixtures exercise the adapter boundary without a live credential.
The [wire controls](../../tools/wire-conformance/check.mjs) change a request
or continuation in an isolated source tree and check that the tests catch
it. A successful restoration must pass the same cases.

The [scheduled effort checks](../../.github/workflows/models-catalog.yml) can
use live accounts. Each provider needs its own credential. A skipped provider
has no live result. Qualify a new deployment against the
[protocol and fixture matrix](../reference/shared-core/provider-protocol-profiles.md#probe-and-fixture-matrix)
before offering a capability to users.

## Migration stance

The stance is **internal-first**. Relavium does not adopt a multi-LLM framework, and
explicitly **never the Vercel AI SDK**. Because nothing SDK-shaped crosses the seam,
the implementation behind it is reversible: a thin 3rd-party TS library may be slotted
behind the **same** `LLMProvider` seam **only on a named trigger** — sustained
provider-drift maintenance cost exceeding the framework's coupling cost, or a must-have
capability that is not economically hand-rollable. Such a trigger fires a follow-up
ADR; it never silently changes the seam. See
[ADR-0011](../decisions/0011-internal-llm-abstraction.md) for the full decision and
trigger policy.

## Local, cloud, and managed

In the local design `packages/llm` runs inside the surface process (Tauri WebView, VS Code
extension host, or Node CLI) and reaches providers through its injected transport —
a direct `fetch`/SDK call on the Node-style surfaces, and the Rust-delegated
`llm_stream` egress on the desktop (so the desktop key never enters the WebView; see
[the transport note above](#what-the-adapters-abstract)). In **Phase 2** the **same
package** runs inside cloud workers; the only change is *where* the key comes from (an
encrypted server-side store instead of the OS keychain) and *where* the process runs.
The seam, the adapters, tool normalization, fallback, and cost logic are identical in
both modes — see [cloud-phase-2.md](cloud-phase-2.md).

**Phase 2** also adds a **third execution mode, `managed`** (extending `executionMode`
from `'local' | 'cloud'` to `'local' | 'cloud' | 'managed'`). The **factory selects
the `LLMProvider` implementation by execution mode**: `local` and `cloud` get the
direct provider adapters above; `managed` gets a new **`ManagedGatewayProvider`** —
a thin client that calls a Relavium gateway over HTTPS instead of a provider
directly. The gateway runs **these same adapters** server-side with **Relavium's**
key and meters usage. Crucially, this new implementation sits behind the **same
immovable seam** — no seam type changes — which is exactly the reversibility
[ADR-0011](../decisions/0011-internal-llm-abstraction.md) was designed to preserve.
Because the gateway holds keys for every provider, the **fallback chain can run
gateway-side** in managed mode (the same ordered-models policy from
[Fallback chains](#fallback-chains), executed in the gateway rather than on the
user's machine). The full design — key vault and pools, streaming usage capture,
and reserve→settle metering — is in
[managed-inference.md](managed-inference.md).

## Related documents

- [../reference/shared-core/llm-provider-seam.md](../reference/shared-core/llm-provider-seam.md) — the canonical `LLMProvider` seam types.
- [managed-inference.md](managed-inference.md) — the Phase-2 `ManagedGatewayProvider` behind the same seam: the gateway, key pools, usage capture, and metering.
- [cloud-phase-2.md](cloud-phase-2.md) — the cloud-execution plane and the three-valued `executionMode`.
- [shared-core-engine.md](shared-core-engine.md) — the engine that calls this layer.
- [execution-model.md](execution-model.md) — how token and cost events flow during a run.
- [../reference/shared-core/built-in-tools.md](../reference/shared-core/built-in-tools.md) · [../reference/shared-core/mcp-integration.md](../reference/shared-core/mcp-integration.md) — the tools the normalizer maps.
- [../reference/contracts/agent-yaml-spec.md](../reference/contracts/agent-yaml-spec.md) — where the fallback chain is declared.
- [ADR-0011](../decisions/0011-internal-llm-abstraction.md) — the internal `@relavium/llm` abstraction decision (supersedes the earlier Vercel AI SDK decision).
- [ADR-0018](../decisions/0018-desktop-execution-and-rust-egress.md) — desktop execution model: engine in the WebView, Rust-delegated LLM egress, host-aware `key` parameter.
