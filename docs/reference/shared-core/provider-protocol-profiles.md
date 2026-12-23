# Provider protocol profiles

- **Status**: [MVP-9](../../roadmap/phases/mvp-9.md) protocol reference. Each route and capability requires qualification.
- **Related**: [Provider definitions and routes](provider-and-model-resolution.md), [LLMProvider seam](llm-provider-seam.md), [stream grammar](../../decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md), [continuation tokens](../../decisions/0090-a-continuation-token-rides-the-part-it-belongs-to.md).

This page owns the data profile and protocol qualification. The seam owns
the request, chunks and usage contracts. Assert the actual wire request
and its normalized result in the adapter tests.

The [contract exporter](../../../tools/model-catalog/export-contract.mjs)
ships the runtime profile resolver and cases for equal upstream IDs on
different protocols, route collisions, misplaced evidence and prices,
unknown behavior and withdrawal scope. A valid profile describes the
wire format. Model controls, price coverage, tools, streaming and the
consumer must each qualify independently. See
[activation evidence](../../roadmap/phases/mvp-9/implementation-log.md).

## Protocols and presets

Operations are relative to the approved API base. Built-in routes retain
their verified origin, base path and key mode. Characterize existing
behavior before moving it into a named profile.

| Protocol | Default operations and normalization |
|---|---|
| `openai-chat` | `POST /chat/completions`, `GET /models`. Map `messages` and `choices[]` to the seam, including tool indices and ids. Use the qualified output cap field and presence-aware accounting. A complete terminal choice precedes commit. |
| `openai-responses` | `POST /responses` and the qualified model-list operation. Use typed `input` parts, `function_call` and `function_call_output` with the original `call_id`, `max_output_tokens` and `text.format`. Use `store: false`. Local tools use the existing tool policy. |
| `anthropic-messages` | `POST /messages`, `GET /models`. Adapter-owned headers, cursors, text and tool blocks, usage and stop reasons. |
| `gemini` | Adapter-owned generate, stream and list operations. Interpret the resource prefix `models/` within the adapter, with protected model placement. Normalize multipart content, function parts and usage under the existing seam. |

Closed preset ids are `openai-chat-compatible-v1`, `openai-official-chat-v1`,
`openai-responses-stateless-v1`, `anthropic-messages-v1`, `gemini-v1` and
`deepseek-chat-v1`. Choose the family default for an omitted preset, with
`max_tokens`, standard roles and conservative optional fields for a generic
Chat Completions endpoint. Built-in factories select the official presets.
A preset's name grants no account or capability. Resolve protocol defaults,
preset, provider, approved route, then exact model overlay. Apply the
protected field check after merge. Hash the normalized effective profile.
Probe findings are observations until the operator reviews a compatible
change. Serialize a named tested transform only where a profile declares it.

### Fields

| Key in `[compat]` | Values and behavior |
|---|---|
| `output_field` | `max_tokens` or `max_completion_tokens` for Chat Completions. Other adapters own the field. Use the authorized cap without raising or bypassing it. |
| `system_role`, `text_parts` | `system` or `developer` on a qualified Chat route, and `string` or `parts`. Retain authority and order during role normalization. |
| `stream_usage`, `usage_layout` | `omit` or `include_usage` for Chat streaming. Layout ids `openai`, `deepseek`, `responses`, `anthropic`, `gemini` and `evren` select owned normalizers for presence, cumulative counters and attribution. |
| `tool_choice`, `parallel_tools`, `tool_strict` | Tool choice `omit`, `auto_only` or `auto_required_named`. Parallel format `omit` or `boolean`. Strict indicator is literal `"omit"` or the boolean `true` or `false`. Capability admission precedes tool serialization. |
| `structured_output` | `omit`, `json_object` or `json_schema`. Fail locally on an explicitly requested unsupported output shape. Schema normalization is adapter-owned. |
| `reasoning_control`, `reasoning_field` | Control ids `omit`, `openai-effort`, `deepseek-thinking`, `anthropic-thinking`, `gemini-thinking`, `evren-thinking`. Chat field `none`, `reasoning_content` or `reasoning`. Project documented model efforts through the adapter's finite mapping. |
| `reasoning_continuation` | `off`, `native-opaque` or `responses-encrypted` for applicable protocols. Off is the generic Chat default. Replay only opaque parts with their original approved route/model ownership and the retention contract from the seam. |
| `prompt_cache` | `omit`, `provider_default` or `native_hint`. Preserve usage coverage and ADR-0104 independent of the preference. |
| `error_profile` | `standard`, `deepseek` or `evren`. Each selects the adapter-owned closed disposition map. |

The schema rejects unknown fields and incompatible protocol/field
combinations. Requests remain bound to approved routes, protected output
caps, the host's auth and header ownership, the engine's deadlines and
usage contract. Portable profiles contain only the specified data.

Chat Completions accepts the `openai`, `deepseek` and `evren` usage
layouts and the corresponding `openai-effort`, `deepseek-thinking` and
`evren-thinking` controls. Responses accepts `responses` and
`openai-effort`. Anthropic Messages and Gemini use their own layouts and
thinking controls. All protocols accept `omit` for reasoning control.
The named `deepseek` and `evren` error profiles apply to Chat Completions.
An exact model override must fit every declared route for that model.
The profiled DeepSeek path requires a qualified explicit thinking-off
setting when sending tools. DeepSeek thinking with tools requires native
reasoning replay across requests and keeps separate qualification.
An explicit strict OpenAI schema needs closed objects and a complete
required-property list. The adapter validates these constraints before
egress and preserves the authored schema. [DeepSeek thinking mode](https://api-docs.deepseek.com/guides/thinking_mode/#tool-calls) · [OpenAI strict schemas](https://developers.openai.com/api/docs/guides/function-calling#strict-mode)

## Streaming and failure

- For a metered Chat route with a positive reservation and no qualified
  `include_usage` option, the host requests one JSON completion. It checks
  the receipt before emitting reasoning, text, tool calls and a stop to the
  stream consumer. An absent receipt never triggers a second send. The
  [spending rules](provider-and-model-resolution.md#spending-state) govern
  incomplete evidence. Cache preferences do not establish a cache miss.
- Reject an SSE error event even when it carries a valid Chat delta
  or end marker. Reject a Chat reply or stream delta that mixes output with
  errors, legacy function calls or audio the profile cannot represent.
  TokenHub's `no_think` disables reasoning. A missing reasoning subtotal
  alone cannot make that receipt partial.
- A Chat `[DONE]` marker or a Responses terminal event ends the wait for
  network input. Check already buffered frames for conflicts and cancel
  the reader. The Responses frame limit accommodates escaped terminal
  text and its envelope. The reviewed host counts every wire byte, including
  repeated text and event headers. A successful Responses event stream has
  a 64 MiB limit. Other reviewed provider replies retain the 8 MiB limit.
  A smaller approved `max_response_bytes` always wins, including an explicit 8 MiB cap on Responses SSE. The adapter accepts
  up to 4,194,304 text code units subject to those independent wire limits.
  A failed
  response may carry final usage for the verified model and response.
  A mismatched identity cannot establish a charge for the approved model.

- Responses maps text, function-call arguments and item identities from typed
  SSE events. Process one terminal outcome. A single bare `[DONE]` marker
  may follow the terminal receipt. A marker alone cannot confirm usage.
  Compare the supplied message and function item IDs in full, including
  colon-delimited suffixes used in [Meta Responses](https://dev.meta.ai/docs/protocols/responses).
  Check supplied message IDs even on an incomplete terminal event.
  A later terminal envelope cannot override a streamed refusal or a
  conflicting message role, completion state or final message body.
  Reject a completed envelope with conflicting error or incomplete
  metadata. Never authorize an unfinished call.
  The [Meta Responses endpoint](https://dev.meta.ai/docs/tool-calling)
  accepts only automatic selection. Apply that rule to the endpoint even
  if the operator gives it another provider ID. Omit the selector, remove tools for
  `none` or offer just the named function. Check required and named calls
  against the completed result. A missing call fails without a second send.
  A reasoning item can omit its summary or send null. Cached input and
  reasoning output are subsets of the corresponding token totals.
  Only fixed protocol diagnostics can reach chat. Keep response bodies,
  payload identifiers and credentials out of error messages.
  Use the qualified stateless
  request with encrypted reasoning items where supported. Keep opaque items
  in their original approved route and model. No conversation id is generated
  for implicit remote state. [Responses protocol guide](https://developers.openai.com/api/docs/guides/migrate-to-responses)
- All adapters enforce one ordered terminal grammar, bounded bytes and
  tool-argument assembly, absolute attempt deadline and idle bound.
  Validate cumulative totals and disjoint cache/reasoning quantities.
  Contradictions and incomplete terminal usage use the existing coverage
  types. Conflicting usage from a second terminal receipt for the same
  response downgrades settlement. An unrelated or malformed trailing event
  preserves independently confirmed counters. A late frame cannot reopen
  an attempt.
- A profiled adapter marks dispatch before entering a fetcher unless a
  reviewed transport owns the final start check and acknowledgement.
  Authenticated transports must bind the attached credential before
  returning the response. Only explicitly keyless transports omit this step.
- The profiled transport checks the attached credential against decoded
  response fields before text, reasoning or tool data is published. Text
  screening keeps a partial match across frames and leaves ordinary
  deltas progressive. An opaque Responses continuation carries the
  serialized replay size in its ephemeral handle for request estimation.
- The native transport refuses authenticated profiled routes while Node HTTP
  or stream diagnostics are active. Clear those categories from
  `NODE_DEBUG` and restart the command. The transport checks this before
  resolving an address or reading a credential.
- Normalize bounded reasons `invalid_key`, `permission_denied`,
  `model_unavailable`, `feature_unsupported`, `terms_required`,
  `quota_exhausted`, `rate_limited`, `overloaded`, `network`,
  `route_request_rejected`, `protocol_invalid` or `outcome_unknown`.
  For HTTP 400, 409, 413 and 422, report the status through fixed local
  wording. For invalid Responses events, show at most a known field category.
  At the xAI API endpoint, a 400 with the recognized invalid-key
  envelope maps to `invalid_key`. Read at most 4 KiB for classification,
  observe cancellation during the read and release the body on every exit.
  Keep the HTTP status and leave any unresolved charge open.
  Never display provider error bodies, item IDs or parser issue text.
  Backoff requires existing
  retry authority and time. Limit `Retry-After` to the remaining deadline.
  Definitive auth, quota, terms and validation failures return a repair.
  An unconfirmed potentially billed outcome prevents automatic repeat
  or fallback. A successful probe cannot change production retries.
  A portable HTTP 429 carries any bounded retry hint as information while
  the request's billing outcome stays uncertain. Named profiles distinguish
  observed account balance and credits refusals. Account terms and request
  status need independently qualified protocol evidence.

## Discovery and provider qualification

Bind all pages to the same approved route and credential. Use cursor semantics
owned by the Anthropic adapter and a bounded Gemini page-token loop. Strip the
Gemini resource prefix at the adapter boundary. Chat and Responses default
to `data[]`. Report completion explicitly, with incomplete and failed lists
separate. Capabilities, account availability and rate authority stay distinct.
[Anthropic models API](https://platform.claude.com/docs/en/api/models/list) ·
[Gemini models API](https://aistudio.google.com/api-reference/models)

### Interactive catalog controls

[ADR-0227](../../decisions/0227-use-provider-evidence-for-interactive-catalog-models.md)
applies to a matching approved packaged route for the main chat,
[delegated turns on that deployment](../contracts/delegation-io.md#the-read-only-floor-child-delegation-and-depth)
and their tool continuations. [ADR-0239](../../decisions/0239-allow-bounded-catalog-attempts-in-workflows.md)
permits separately checked attempts on approved workflow agent deployments,
including inline nodes, fallback and budget resume. Preserve the exact protocol. Use the request shape
documented for that deployment, including nested `reasoning.effort` for
[OpenRouter](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens),
`reasoning_effort` on supported
[Z.AI](https://docs.z.ai/api-reference/llm/chat-completion) and
[Qwen](https://www.alibabacloud.com/help/en/model-studio/qwen4-max) Chat
routes, and `no_think` for the off choice on
[TokenHub HY4](https://cloud.tencent.com/document/product/1823/131208).
Keep controls absent when the user accepts the provider default.

For EVREN, send a boolean `thinking` to switch reasoning on or off and
`reasoning_effort` for a forwarded level. The gateway resolves its own
aliases. Do not send a fabricated effort level for the Gemma switch.
Keep the [account and billing requirements](provider-and-model-resolution.md#budget-and-billing-admission)
on every request. The [chooser guide](../cli/provider-and-model-management.md#choosing-a-model-without-a-price)
distinguishes reported provider capabilities and installed operations.

### EVREN qualification

Use this profile as an acceptance case for native credits, account-scoped
discovery and ambiguous outcomes. The public API schema observed on
2026-12-04 declares these operations. A schema is evidence of interface
shape. An admitted, authorized account supplies conformance evidence.
[Evren public API schema](https://evren-llmapi.ssyz.org.tr/openapi.json)

| Operation or case | Qualification recipe and Relavium behavior |
|---|---|
| `GET /models` | Check the approved API-key header and dated task, capability and limit fields using an authorized restricted account. Route only qualified chat entries into the picker. Keep source and returned model identities distinct from the operator's alias. |
| `POST /chat/completions` | Verify `max_tokens`, a bounded SSE stream with keepalives, qualified usage and the observed reasoning fields. Gate any optional parameter against the individual model profile. The output budget includes reasoning when the provider counts it against the bound. |
| `GET /v1/quota` | The CLI supports an explicit account-usage refresh over the approved public HTTPS EVREN route with a current OS keychain binding. Read `remaining_cr` as a decimal string in CR, `daily_remaining_tokens` as a nonnegative integer and `daily_reset_at` as a provider timestamp, displayed in UTC. The daily allowance is shared by the account’s API keys. Missing or invalid fields stay unknown. The request uses the provider transport with a four-second deadline and 32 KiB response ceiling, subject to any tighter approved route limits. |
| `GET /terms/status` and a terms-required outcome | Check published terms, access requirements and claims for that account before activation. Show the provider-owned terms action. Accepting terms stays with the user. An imported profile cannot automate this action. |
| `GET /requests/{request_id}` and `execution_unknown` | Test mapping a possibly billed outcome using fixtures first. Require authenticated read-only status support over the approved route and an explicit operator request. Record the provider request id under the diagnostic retention policy. Suppress automatic repeat or fallback while settlement remains unknown. |
| Rate limit, insufficient credit and post-dispatch input reduction | Separate retryable throttling, a quota reset, and an insufficient-credit refusal. Surface a qualified provider signal that input was reduced without logging the input. Where the requested feature or usage cannot be verified, preserve incomplete evidence. |

The `evren` profile uses the [OpenAI Chat Completions token
layout](llm-provider-seam.md#6-usage) for terminal usage. It has no
independent credit settlement normalizer.
An account balance, request usage tokens, or a provisional tariff amount alone
cannot establish what was collected for that request. With no qualified
settlement source, Relavium records charge evidence as unverified and does
not use this profile for a financial cap that requires a qualified tariff and
settlement basis.

Treat native credits as a separate unit and require positive evidence for any
free class. Record applicable data-use and retention terms before a public
listing. The [listing gate](../../roadmap/phases/mvp-9.md#decisions-and-release-gates)
governs enabling this provider in the public catalog.

## Probe and fixture matrix

| Step | Request and evidence |
|---|---|
| `connect` | Bounded authorized discovery or account request. Record authentication and availability separately. Manual model entry remains available when listing is unsupported. |
| `text`, `stream`, `usage` | A fixed synthetic prompt and explicit cap. Check regular reply and terminal stream shape, usage presence and coherence. Budget truncation gives an inconclusive status when no valid feature can be observed. |
| `tool-roundtrip`, `parallel`, `structured` | Extended probe with synthetic echo function, fixed tool result and short arguments. Verify assembly, call identity, schema and terminal response. Use local fixtures for negative assertions. No model-returned command or tool is executed by the probe. |
| `continuation`, `media`, `cache` | Extended opt-in on a supported configuration with explicit meter bounds. Retain typed proof or unresolved reason. Test cross-route rejection exclusively with local fixtures. |
| `cancel`, `deadline`, `errors` | Fixture paths for abort, partial usage, duplicate terminal, byte bounds, classified failure and wrong result shape. Assert rejection at the actual consumer and disposal of pending work. |

Default probe bounds are 4 requests, 4,096 total text tokens across
estimated input plus bounded output, ≤128 output tokens for a regular
request or ≤512 for reasoning, and 30 seconds overall. Extended opt-in
bounds are 16 requests, 32,768 total text tokens, an explicit media limit,
and two minutes overall. The pricing policy can set stricter bounds.
No qualified token/request bound means no implicit generation. Per-step
result is `pass`, `fail`, `unsupported`, `skipped_budget` or `inconclusive`.
Retain checked time, latency, profile and binding revision and typed
status class. Use synthetic content and export no raw payload or secrets.

The shell's regular text probe uses one fixed synthetic prompt, an input
allowance of 256 tokens, no tools and at most 128 output tokens. The
route's verified context, output and spending limits can narrow that
allowance. The 30-second probe deadline starts before spending admission.
Use fixture-owned admission for protocol tests and the live spending
authority for a real request.

Keep independent adapter golden fixtures and compare baseline built-in
requests field-for-field. Model evidence, estimation and cancellation
need fixtures whose protective assertion fails if the behavior is removed.
