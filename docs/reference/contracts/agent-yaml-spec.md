# Agent YAML Specification

- **Status**: Stable
- **File extension**: `.agent.yaml` or `.agent.yml` (stored under a project's `.relavium/` directory, or inline in a workflow's `agents:` list)
- **Validated by**: the `AgentSchema` Zod definition in `@relavium/shared`
- **Related**: [workflow-yaml-spec.md](workflow-yaml-spec.md), [config-spec.md](config-spec.md), [../shared-core/built-in-tools.md](../shared-core/built-in-tools.md), [../shared-core/mcp-integration.md](../shared-core/mcp-integration.md), [../shared-core/llm-provider-seam.md](../shared-core/llm-provider-seam.md) (the `model`/`provider`/`fallback_chain` runtime contract), [../../architecture/multi-llm-providers.md](../../architecture/multi-llm-providers.md)

An **agent** is a named, reusable LLM configuration: which model, which provider, the system prompt, generation parameters, the tools it may call, and its resilience behavior (retry + multi-provider fallback). Agents are referenced from workflow `agent` nodes by `agent_ref` (see [workflow-yaml-spec.md](workflow-yaml-spec.md)).

Agents are **git-committable** and shareable. An agent may live as its own `.agent.yaml` file (so it can be reused across workflows) or be declared inline inside a workflow's `agents:` array. Both forms validate against the same schema.

> **Strict validation.** `AgentSchema` rejects unknown/mistyped keys (e.g. `temprature`) rather than silently dropping them ([ADR-0023](../../decisions/0023-strict-authored-yaml-validation.md)). `temperature` is bounded to a finite `[0, 2]`, and a declared MCP `url` must use an `http(s)`/`ws(s)` scheme. The standalone parser retains field paths and uses the same [authored diagnostic reasons](workflow-yaml-spec.md#validation-and-versioning-rules) as workflow parsing.

## Schema

```yaml
id: string                  # required, unique, kebab-case — referenced by agent_ref
name: string                # human-readable display name
description: string         # what this agent does (used in UI and tool descriptions)

model: string               # required, e.g. 'claude-sonnet-4-6', 'gpt-4o', 'gemini-2.5-pro'
provider: string            # required, e.g. 'anthropic' | 'openai' | 'gemini' | 'deepseek'

system_prompt: string       # required, literal authored text
session_context:             # optional authored literal mapping (ADR-0060)
  key: string                # authored plaintext literal
temperature: number         # optional, default per-provider
max_tokens: number          # optional output cap
reasoning_effort: string    # optional: off | low | medium | high | max (ADR-0066); sent only to a reasoning-capable model

input_schema: object        # optional JSON Schema for the agent's expected input shape
output_schema: object       # optional JSON Schema for the agent's produced output shape

tools: string[]             # tool ids this agent may call (built-in, mcp, plugin). `ask_user` is offered only on an interactive chat surface; in a workflow node it is inert
mcp_servers: McpServerRef[] # optional MCP servers this agent consumes
memory:                     # optional conversational memory policy
  type: none | window | summary
  window_size: number       # when type = window

limits:                     # optional turn limits (ADR-0171)
  max_turns: number          # user turns per chat session
  max_tool_turns: number     # cumulative tool rounds per task
  checkpoint_tool_turns: number # interactive continue interval

retry:                      # node-retry budget ABOVE the fallback chain (ADR-0040): re-run the whole node on a retryable failure
  max: number               # total attempts, including the first
  backoff: linear | exponential
  backoff_ms: number        # optional base delay (ms) the backoff scales; engine-defaulted when omitted
  retry_on: [error-code]    # optional; one or more of: provider_rate_limit, provider_unavailable, tool_failed, sandbox_error (a non-retryable code is rejected at parse)

fallback_chain:             # ordered alternates tried after the primary is exhausted
  - model: string
    provider: string
    max_attempts: number
```

| Field | Required | Notes |
| --- | --- | --- |
| `id` | yes | Unique, kebab-case. Target of `agent_ref`. |
| `name` | recommended | Display name. |
| `description` | recommended | Surfaced in pickers and, when the agent is exposed via MCP, in the tool description. |
| `model` | yes | Exact upstream model ID within the [model identity rules](../shared-core/provider-and-model-resolution.md#identity-and-lookup). |
| `provider` | yes | Validated [provider identity](../shared-core/provider-and-model-resolution.md#identity-and-lookup). Execution requires a corresponding admitted connection. |
| `system_prompt` | yes | Literal multiline YAML scalar. Session interpolation is opt-in through the [session context literals](#session-context-literals). Workflow node user prompts have their own [template fields](workflow-yaml-spec.md#context-and-interpolation). |
| `session_context` | no | Optional authored literal mapping for session interpolation under [ADR-0060](../../decisions/0060-session-ctx-prompt-interpolation.md). |
| `temperature` | no | Sampling temperature. |
| `max_tokens` | no | Output token cap. |
| `reasoning_effort` | no | Normalized reasoning-effort tier — `off` / `low` / `medium` / `high` / `max` ([ADR-0066](../../decisions/0066-normalized-reasoning-effort-control.md)). Each adapter maps it to its provider's native tier; sent only to a reasoning-capable model (else withheld). A chat surface can override it per-session via `/effort` / the `/models` picker without a reseat. |
| `input_schema` | no | JSON Schema describing the input this agent expects. **Purely additive metadata — the engine never reads it**, and it does not change run-time execution. It round-trips through export/import and is stored on the agent row; the type-safe node chaining and VS Code completion it is intended to drive are **not built yet** (no consumer exists in `apps/vscode-extension` or `packages/ui` today). |
| `output_schema` | no | JSON Schema describing the output this agent produces. **Unlike `input_schema`, this DOES affect a run — on a workflow `agent` node.** An [`AgentSession`](agent-session-spec.md) (`relavium chat`, `relavium agent run`) neither lowers nor enforces it today: `agent-session.ts` does not read the field at all, so the same agent behaves differently depending on which entry point runs it. Recorded as a residual in [deferred-tasks.md](../../roadmap/deferred-tasks.md) rather than papered over. On the workflow node: it is lowered to the seam's `responseFormat` and the returned content is validated against it, a miss failing the node with `validation` (`retryable: false`) — see [agent-runner.md](../shared-core/agent-runner.md) and [ADR-0092](../../decisions/0092-output-schema-is-validated-by-the-compiler-we-already-own.md). What a schema may CONTAIN — the per-keyword enforced/refused matrix, the bounds, and the two modes — is [json-schema-subset.md](../shared-core/json-schema-subset.md); a schema outside that subset is refused at **parse**, not at run time. |
| `tools` | no | Tool ids — see [../shared-core/built-in-tools.md](../shared-core/built-in-tools.md). |
| `mcp_servers` | no | See [../shared-core/mcp-integration.md](../shared-core/mcp-integration.md). |
| `memory` | no | `none`, `window` (with positive integer `window_size`) or `summary`; omitted preserves the full working transcript. Enforced by `AgentSession`; see [Conversational memory](#conversational-memory). **No effect on a workflow `agent` node**, including a node produced by session export: the node executes one turn. |
| `retry` | no | Node-retry budget **above** the fallback chain — re-runs the whole node on a retryable failure, up to `max` total attempts ([ADR-0040](../../decisions/0040-node-retry-budget-above-the-chain.md)). `max` may not exceed **10** ([ADR-0086](../../decisions/0086-absolute-admission-ceilings-on-authored-values.md), which supersedes ADR-0040's "intentionally unbounded" clause). |
| `fallback_chain` | no | The `(provider, model)` pair must be unique within the fallback list, irrespective of `max_attempts`; equality with the primary is permitted. Switch to a *different* model/provider **within an attempt** (the within-chain failover); the node `retry` budget then re-runs the whole chain above it. At most **5** entries, each with `max_attempts` at most **10** ([ADR-0086](../../decisions/0086-absolute-admission-ceilings-on-authored-values.md)) — the two multiply, so both are bounded. |
| `tools` | no | The tools this agent may call. A single model RESPONSE may request at most **16** tool calls ([ADR-0086](../../decisions/0086-absolute-admission-ceilings-on-authored-values.md) §2) — a turn over that is refused before any of them is dispatched, so no effect fires. This is the model's width, not the author's; there is no field to raise it. |


### MVP-9 provider identity

`provider` is a validated registry slug. `model` stays the exact
case-sensitive upstream id, even when it contains slashes. Export and
authoring keep the two separate fields for the primary agent and every
fallback. An unavailable, retired or unrecognized id remains readable
in history. Execution resolves the pair against an admitted route and
explains an unavailable selection. Shared
[identity rules](../shared-core/provider-and-model-resolution.md#identity-and-lookup)
also govern CLI selectors and route ambiguity. Fresh authoring validates the model
identifier in the primary entry and every fallback. Stored snapshots preserve the model
spelling they originally recorded.

## Session context literals

> Session interpolation is opt-in under ADR-0060.

The presence of `session_context` opts the agent into direct session-system lookups.
Opted-in declarations are validated for standalone and workflow-referenced agents;
workflow execution still uses the referenced agent prompt literally.
This mapping contains at most 64 distinct names matching `[A-Za-z_][A-Za-z0-9_-]{0,63}`.
Each value is a string literal of at most 4,096 UTF-16 code units.
The sum of key and value lengths is at most 16,384 code units.
No settings, environment or invocation arguments supply these literals.
Empty mappings are valid. Duplicate keys, non-string values and invalid names are
authored errors. The template uses the existing engine grammar for complete references.
Each reference must be a direct `ctx.<name>` lookup of a declared name, without a
filter or further path access. Unmatched opening braces follow the existing
template grammar's literal treatment. A literal value is substituted once and
its contents are never reinterpreted as a second template. The expanded prompt
must be nonempty and fit the existing prompt admission and context ceilings.

For example, a standalone summarizer can declare:

```yaml
id: summarizer
model: claude-sonnet-4-6
provider: anthropic
session_context:
  focus_area: accessibility
system_prompt: |
  Summarize the input in three bullet points.
  Focus on: {{ctx.focus_area}}
```

An agent without this mapping keeps its system prompt literally. A workflow
node keeps the literal system-prompt behavior described in the
[workflow contract](workflow-yaml-spec.md#context-and-interpolation).
Invocation data is described in the [session contract](agent-session-spec.md#session-context).

## Turn limits

An agent may opt in to independent [turn limits](config-spec.md#chat-limits) in
its `.agent.yaml` or an inline workflow agent.

```yaml
limits:
  max_turns: 80
  max_tool_turns: 60
  checkpoint_tool_turns: 20
```

Every field is optional. `max_turns` ranges from 1 to 1,000. The two tool-round
fields range from 1 to 256. In a chat the smaller value applies when both the
effective host configuration and the agent set a field. `max_turns` applies to
conversational sessions. `max_tool_turns` also applies to `agent run` and
workflow agent nodes. Checkpoints apply where a person can answer. The hard
cap takes priority. A reopened chat uses the agent's saved snapshot. To use an
edited agent definition, start a new chat with that agent.

## Conversational memory

The policy is copied and frozen when the session instance binds its agent. Resume uses the durable
`agentSnapshot`; a model reseat carries that snapshot's policy. Editing YAML changes a new session,
not a resumed one. The working transcript and durable archive remain distinct: request selection
does not delete or rewrite either. [ADR-0095](../../decisions/0095-what-an-agent-session-remembers-across-turns.md)
§4 and its September 18 note decide these semantics.

| Policy | Model-facing conversation | Automatic compaction permission | Manual history operations |
|---|---|---|---|
| omitted | The complete working transcript, with any standing summary as untrusted user-role data | `[chat].auto_compact` (absent means enabled) | `/compact` and `/trim` allowed |
| `none` | Only the current user message, alongside the authored system prompt. Explicit named input will accompany this message under [ADR-0060](agent-session-spec.md#named-invocation-data-mvp-6-step-3). | Never | `/compact` and `/trim` refused with a policy reason |
| `window` | Current user message plus the last `window_size` turns (a retained interrupted turn takes one slot, ADR-0119) | Never | `/compact` refused; `/trim` allowed |
| `summary` | The complete working transcript, with any standing summary as untrusted user-role data | Permitted even when `[chat].auto_compact = false` | `/compact` and `/trim` allowed |

A completed turn with empty final text still occupies one window slot. The current pending message is
explicitly tracked and is never counted as a completed turn. Legacy text with no proven terminal
remains in the archive and ordinary working transcript; `window` selects only proven turns (completed, or retained as interrupted),
excluding unproven legacy prefixes, gaps and tails. Under `none` or `window`, a restored
summary remains durable but is excluded from the request. After selection, adjacent user/assistant
messages are folded with explicit in-band separators; the archive stays unfolded.

Automatic permission does not itself trigger or fund a summariser. A one-shot `agent run` makes no
after-turn summariser call. Manual `/trim` retains its message-unit bound and may keep a complete
exchange beyond that bound to avoid an orphaned assistant message. The engine API and typed refusals
are specified in [agent-session-spec.md](agent-session-spec.md#request-projection-and-history-operations).

**W7 implementation status, 2026-10-02:** step 5 implements request projection, frozen policy,
engine/CLI refusals and policy permission for the existing after-turn trigger on `development`.
The measured pre-send trigger, overflow recovery and revised compaction primitive remain subsequent
approved steps; the complete wave is still open.

## Retry vs. fallback

These are two distinct resilience layers:

- **`retry`** is the engine's **above-chain node-retry budget** ([ADR-0040](../../decisions/0040-node-retry-budget-above-the-chain.md)): on a retryable failure (timeouts, rate limits, a transient tool/sandbox error) it re-dispatches the **whole node** up to `max` total attempts with the configured `backoff` (base `backoff_ms`), optionally restricted to specific codes via `retry_on` (one or more of `provider_rate_limit`, `provider_unavailable`, `tool_failed`, `sandbox_error` — a non-retryable code is rejected at parse, never a silent no-op). It applies to non-agent nodes too (`condition`/`transform`/`merge`). *(Historically `retry` meant within-chain same-model retry; ADR-0040 amended that.)*
- **`fallback_chain`** handles a model being unavailable or repeatedly failing by moving to the **next** provider/model in the list **within a single attempt**. Each entry has its own `max_attempts`. The chain is tried in order; the first entry that succeeds produces the node output. This is the mechanism behind the multi-model fallback killer feature.

```yaml
retry:
  max: 3
  backoff: exponential
fallback_chain:
  - model: gpt-4o
    provider: openai
    max_attempts: 2
  - model: gemini-2.5-pro
    provider: gemini
    max_attempts: 1
```

The resolution order **within one attempt** is: primary `model` → first `fallback_chain` entry (with its `max_attempts`) → next entry → … ; the node `retry` budget ([ADR-0040](../../decisions/0040-node-retry-budget-above-the-chain.md)) then re-runs this whole sequence, above the chain, on a retryable failure. The `model`/`provider` pair and the `fallback_chain` are resolved against Relavium's provider-agnostic `LLMProvider` seam: each entry selects a provider adapter and a canonical model id, and the fallback is executed by the `withFallback` runner that sits *outside* the adapters (the adapters stay dumb). Provider-key resolution and cross-provider tool-schema normalization are likewise handled by `@relavium/llm`. The immovable contract for all of this — the request/result/stream types, the normalization rules, and where `fallback_chain` `max_attempts` is enforced — is [../shared-core/llm-provider-seam.md](../shared-core/llm-provider-seam.md); the rationale and supported-model matrix are in [../../architecture/multi-llm-providers.md](../../architecture/multi-llm-providers.md).

## MCP servers (`mcp_servers`)

Each entry of `mcp_servers` is an **`McpServerRef`** — one of two mutually-exclusive forms ([ADR-0052](../../decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §5):

- **Inline** — self-contained: `{ id, transport, … }`, where the transport (`stdio | http | websocket`, plus the deprecated `sse` alias of `http` for older servers) dictates the required connection field — `stdio` needs a `command` (with optional `args`/`env`); a network transport needs a `url` (and may set `allow_local_endpoint` to opt into a private/loopback endpoint). Any transport may raise its connect deadline with `connect_timeout_ms`. **A `websocket` server must be local**: a remote `wss://` one is rejected at parse-adjacent admission (exit `2`) because its transport can be neither address-pinned nor byte-bounded — declare it as `http` (Streamable HTTP) instead ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §2.3).
- **By-name `ref`** — `{ ref: <registration-name>, tools_allowlist? }`: identity AND connection come from a `[[mcp_servers]]` registration ([config-spec.md](config-spec.md)); the inline connection fields — `id`, `transport`, `command`, `args`, `env`, `url`, `allow_local_endpoint`, `connect_timeout_ms`, and the MVP-9 `auth` — are forbidden alongside `ref` (the registration provides them). `tools_allowlist` is the only field that may accompany it.

**`connect_timeout_ms`** (optional, any transport) raises this server's connect deadline in milliseconds, up to **600 000**. A value above the ceiling, zero, a negative or a non-integer is **rejected at parse** (exit `2`), never clamped — running under a limit its author did not write is how a bound becomes a surprise instead of a contract ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §1.4, the admission shape [ADR-0086](../../decisions/0086-absolute-admission-ceilings-on-authored-values.md) established). Omitted, the per-transport default applies — see the deadline table in [../shared-core/mcp-integration.md](../shared-core/mcp-integration.md#connect-and-call-deadlines). The field exists because the canonical `command: npx` example can outrun any sane default on a cold cache.

A `stdio` entry's **`env` may not declare a name that redirects the interpreter, the dynamic loader, or a tool's configuration** — `NODE_OPTIONS`, `PATH`, `ZDOTDIR`, `BASH_ENV`, `HOME`, `LD_*`, `DYLD_*`, `GIT_*`, `PYTHON*`, `NPM_CONFIG_*`, `BASH_FUNC_*` and the rest of the shared denylist. This is an **authored error**: the declaration is rejected at parse (exit `2`) rather than silently dropped at spawn, because an author who wrote it believed it would take effect. The match is case-insensitive, and the same rule governs `run_command`'s `declared_env` and a `[[mcp_servers]]` registration — one list, in `@relavium/shared`, so the two process hosts cannot drift ([ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md) §4). A server's **credentials** belong in `env` as `{{secrets.*}}` references, which are unaffected.

MVP-9 allows a typed inline `auth` reference as a proposed network
binding. By-name references inherit the registered authentication. The
[network authentication contract](../shared-core/mcp-integration.md#network-authentication)
requires local endpoint approval before any credential can be sent.

For an explicitly selected authored agent, declaring a server grants that agent its (allowlist-narrowed) discovered tools, namespaced `mcp_{server}_{tool}`. Entries are unique per agent on `ref ?? id`. Declaring `mcp_servers` is a JSON-Schema-validated shape; the **full contract** (the field-by-field schema, the SSRF floor, named-secret resolution, transport reconciliation) lives in its canonical home, [../shared-core/mcp-integration.md](../shared-core/mcp-integration.md) — this section is only the agent-surface summary.

## Example

```yaml
# .relavium/agents/summarizer.agent.yaml
id: summarizer
name: Summarizer Agent
description: Produces a concise 3-bullet summary.
model: claude-sonnet-4-6
provider: anthropic
system_prompt: |
  You are a concise summarizer. Summarize the input in 3 bullet points.
  Focus on the key points.
temperature: 0.3
max_tokens: 512
tools: []
retry:
  max: 3
  backoff: exponential
fallback_chain:
  - model: gpt-4o
    provider: openai
    max_attempts: 2
  - model: gemini-2.5-pro
    provider: gemini
    max_attempts: 1
```

## Referencing an agent from a workflow

```yaml
nodes:
  - id: summarize
    type: agent
    agent_ref: summarizer          # resolves to the agent above
    prompt_template: '{{inputs.text}}'
```

A node may override the agent's `model`, `temperature`, and `max_tokens` for that node only (see [workflow-yaml-spec.md](workflow-yaml-spec.md#agent-node)). The agent definition supplies the defaults.

## Validation and secrets

- Validated against `AgentSchema` (Zod) at load; invalid agents fail fast.
- Relavium resolves configured provider credentials from the OS keychain at call time and does not insert those values into the agent file. Arbitrary authored strings, including `system_prompt` and MCP `env`, can still contain pasted credentials or sensitive content; validation and faithful serialization do not redact them. Review the document before sharing. The CLI's [bounded authoring review](../cli/commands.md#relavium-import--relavium-export) supplies value-free notices without altering it. See [key custody and content retention](../desktop/keychain-and-secrets.md).

### W7 implementation landing — 2026-10-10

The earlier dated W7 status is historical. Measured request reuse, atomic multi-pass compaction,
pre-send and single pre-content overflow recovery, finite frozen allowances and the CLI resume surface
are implemented with scoped independent acceptance. The
[closing register](../../roadmap/phases/phase-2.6.5-core-reliability-remediation.md#w7-closing-register--2026-10-10)
tracks W7's final acceptance and approved limits. The
[canonical roadmap](../../roadmap/current.md) owns subsequent W8 status.
