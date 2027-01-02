# Run Event Schema

- **Status**: Stable
- **Canonical type**: the `RunEvent` discriminated-union Zod schema lives in `@relavium/shared` (`run-event.ts`) and is **consumed / re-exported** by `@relavium/core`. **This document is the authoritative contract**; the schema is its runtime-validated implementation — if the two ever diverge, the doc wins and the schema is corrected to it (see the note under [Selected definitions](#selected-definitions))
- **Transport**: Phase 1 — in-process `RunEventBus` (the engine runs in-process on **every** surface, including the desktop WebView). Phase 2 — HTTP `text/event-stream` (SSE) from the cloud API.
- **Related**: [ipc-contract.md](ipc-contract.md), [workflow-yaml-spec.md](workflow-yaml-spec.md), [../shared-core/store-shapes.md](../shared-core/store-shapes.md), [../shared-core/llm-provider-seam.md](../shared-core/llm-provider-seam.md) (canonical `costMicrocents` unit + the `cost:updated` figures), [../../architecture/execution-model.md](../../architecture/execution-model.md), [../../architecture/state-management.md](../../architecture/state-management.md), [ADR-0018](../../decisions/0018-desktop-execution-and-rust-egress.md)

Every workflow run produces a single ordered stream of `RunEvent` objects. This stream is the **one contract** that all surfaces consume to render live progress — streaming tokens on a node face, per-node status rings, cost waterfalls, and human-gate prompts. The events are emitted by `@relavium/core` and are identical regardless of where the engine runs.

The **transport** differs by surface and phase, but the **event shape does not**:

```mermaid
flowchart LR
  E["@relavium/core\nRunEventBus\n(runs in-process on every surface)"] -->|in-process, WebView-side| D[Desktop WebView stores]
  E -->|in-process bus| C[CLI ink renderer]
  E -->|in-process bus| V[VS Code extension host]
  E -. Phase 2 .->|HTTP SSE| P[Cloud Portal]
```

On the desktop the engine runs in the WebView's JS runtime ([ADR-0018](../../decisions/0018-desktop-execution-and-rust-egress.md)), so its `RunEventBus` and the consuming stores share one runtime — most run events **never cross IPC**. The only Rust→WebView channel on the LLM hot path is the delegated egress's `Channel<StreamChunk>` (the WebView adapter folds those chunks into `agent:token` run events locally); see [ipc-contract.md](ipc-contract.md#run-events-are-webview-side). The cross-surface `RunEvent` union below is the same one HTTP SSE carries in Phase 2.

## Event envelope

Every event extends a common base:

```ts
interface BaseEvent {
  type: string;             // discriminator (see table below)
  runId?: string;           // correlation key on a workflow RUN (omitted on a session)
  sessionId?: string;       // correlation key on an agent SESSION (omitted on a run)
  timestamp: string;        // ISO 8601
  sequenceNumber: number;   // monotonic per run OR per session
  cumulativeCostMicrocents?: number; // known realized sum; never an admission estimate
  cumulativeUnpricedCalls?: number;  // accepted unpriced observations; emitted by runs
  usageCoverage?: UsageCoverage;    // authoritative uncertainty; absence is unverified
}
```

> **Correlation key.** Exactly one of `runId` / `sessionId` is present — `runId` on a workflow run, `sessionId` on an agent session. The reused `agent:token` / `agent:reasoning` / `agent:tool_call` / `agent:tool_result` / `cost:updated` / `budget:estimate_committed` events carry `runId` on a run and `sessionId` on a session; `agent:approval_requested` (ADR-0057) is also dual-envelope but **session-only-emitted** in Phase 2.5. Consumers route on whichever is present.

The exported `BaseEventSchema` validates this correlation invariant and projects
only the envelope. Full event parsers share that check while retaining each
variant's declared payload; a full event must never be replaced by its envelope
projection. The exported `BaseEvent` and `HumanGateEvent` types remain available.
Correlation validation applies after variant parsing: a run-only or session-only
lenient variant still strips an undeclared opposite key, whereas a dual-envelope
variant rejects both or neither. Existing strict accounting boundaries and other
cross-field guards retain their stricter rules. The stored run reader still drops
an unknown nonempty discriminator independently of its body, while refusing a
known damaged event; envelope validation does not precede discriminator selection.

`RunEventBusOptions.validate` remains an exported compatibility option. Omitted or `true` validates
the full payload before consuming a sequence number; `false` skips that payload validation and
retains supplied fields. Both modes enforce the raw exactly-one-correlation rule before reading the
clock, consuming a number or notifying listeners. This opt-out does not weaken persisted-store
validation or turn an invalid payload into a valid contract event.

`sequenceNumber` is monotonic per run and is the basis for **gap detection**: if a consumer sees a jump in `sequenceNumber`, it triggers a full state resync (re-read the durable run state) rather than trusting a partial view. This is what makes reconnection lossless. The **envelope** fields (`sessionId` / `runId`, `sequenceNumber`, `timestamp`) are stamped by the bus, not the producer: `WorkflowEngine` emits through the `RunEventBus`, and `AgentSession` (1.V) emits *envelope-free payload drafts* through an injected `SessionEventSink` — wiring that sink onto the bus, where the per-session `sequenceNumber` (and its same gap/resync rule) is assigned, is **1.W**. So a session's monotonic numbering is the bus's responsibility, not the session core's.

## The `RunEvent` union

**Usage coverage (ADR-0104).** The three durable run events below bracket potentially billable
invocations independently of whether a cost cap exists. Pending and disposition also share the session envelope. The shipping session host establishes
the basis in typed rows at creation/adoption and stamps its aggregate onto session envelopes;
it does not publish a separate basis event or create a run ledger for chat.

| Event | Meaning |
| --- | --- |
| `cost:coverage_started` | Establishes `basis: complete` for a genuinely fresh owner, or `legacy_unverified` for history without a trustworthy basis. It precedes activation, including an ordinary human gate. It never resets resumed uncertainty. |
| `cost:usage_pending` | Contains bounded `model` and `invocation` correlation. Its durable acknowledgement precedes the invocation, including failover, tool rounds and summarisation. A workflow may include optional `providerManaged: true` for a request governed by the provider's billing terms. It protects an unfinished vertex from replay until non-invocation or a definitive refusal is recorded. Separate-endpoint generation sets `mediaSubmission: true` before dispatch. An acknowledged `media_job:submitted` or synchronous `node:completed` for that node closes the pending marker without a token receipt. An interruption before handoff or an unusable success leaves billing uncertain and blocks automatic resubmission. The row records a possible invocation independently of any charge. |
| `cost:usage_disposition` | Resolves pending into incomplete evidence, proven non-invocation, or official pre-content refusal. Incomplete evidence increments unknown usage; complete evidence resolves through the existing sole actual-money writer. |

Coverage is `{unverified, pendingInvocations, unknownCalls}`; all must be clear before a reported
amount is complete. Canonical envelopes can carry optional `usageCoverage` alongside a numeric
known sum. Its absence means unverified history, never proof of free usage. Missing prices remain
independent (`priced: false` / `unpricedCalls`). Run envelopes also carry optional
`cumulativeCostMicrocents`: the engine stamps the existing actual-money counter on durable events,
including the first resumed gate decision. An attempt settlement retains its own captured total.
Live readers restore this absolute sum before rendering that frame; they never add the snapshot
as another charge. Authoritative coverage snapshots replace inherited display aggregates; later
pending/disposition events without snapshots apply their correlated deltas to that aggregate.
Duplicate delivery cannot advance accounting. Run envelopes also carry optional
`cumulativeUnpricedCalls`, a non-negative safe integer counting accepted unpriced cost observations.
The workflow engine increments it once per observation, stamps it on durable boundaries and restores
the maximum on replay. This preserves native separate-endpoint media's missing-price qualification
without introducing a token-attempt ledger for its authored volume basis. Readers take the maximum
of this snapshot and legacy unpriced attempt counts, never their sum; a queued boundary may already
contain a later counter. Historical absence does not establish complete price coverage.

The workflow writer folds each acknowledged coverage transition before delivering it. Subsequent
durable lifecycle envelopes capture that acknowledged prefix after joining the ordered writer,
including when preparation or persistence is asynchronous. Durable `cost:` events omit the aggregate
coverage envelope: their own correlated transition determines the new coverage. This includes
`cost:attempt_settled`; a pre-settlement snapshot must never overwrite its completion. A workflow's
live `cost:updated` observation carries the last acknowledged coverage and omits `invocation`;
only the private actual-money port retains its exact settlement identity. Observing complete usage
before the actual write acknowledges cannot complete public coverage. Under ADR-0078 a failed or
refused nonterminal accounting ask can still be delivered in-process. That nonpersisted delivery
keeps its type, sequence and payload but carries the unchanged authoritative `usageCoverage`.
A workflow live reader projects that qualified snapshot without applying its correlated transition;
successful durable accounting ACKs remain envelope-free. Strict replay only folds stored rows.
Media preparation stays outside the
append queue and cannot reserve a sequence before producing a durable-safe draft.

Coverage does not estimate an invoice, alter an
admission estimate, or authorize egress. Invocation correlation contains `producerId`, an
owner-wide positive `ordinal`, `dispatchId`, zero-based `round` and positive `chainAttempt`.
It grants no authority and does not replace existing money uniqueness keys.
Correlate an opening from an event with the original run or session,
node, model, invocation and delivery type. A sibling or a different
owner cannot settle it. On run replay a transient update cannot
consume a durable opening. Count a matching settlement once and retain
the route exposure until the corresponding amount is acknowledged.
Legacy event slices without openings retain their aggregate semantics.
The fold owns a scalar snapshot of retained invocation correlation. Mutating a delivered public
event cannot mutate its private pending identity or change acceptance of a later exact receipt.

The incremental fold retains only unresolved and explicitly receipt-eligible identities. An
incomplete disposition's optional literal `receiptPending: true` retains that correlation for
an exact, process-local late receipt; it is not permission to charge after restart. A final
incomplete disposition retires it without incrementing unknown usage again. Completed identities
retire into aggregate counts. A settled attempt can include `cacheReadTokens`
and `cacheWriteTokens`. Absence preserves unknown usage. Inline runs pass
the settled child invocation and its counters to the parent ledger, including
receipts arriving after the terminal event and before host departure.
`cost:attempt_settled.invocation` correlates run completion;
`cost:updated.invocation` does so on live session streams, after the direct actual write. Terminal
closure never reopens the primary stream for late receipts. The append-only disk ledger keeps its
existing run retention policy; bounded fold state does not imply a global disk cap.

Individually schema-valid rows can still form an inconsistent usage history. A second owner basis
or a non-increasing pending ordinal is a `CorruptRunEventError` carrying the offending run, sequence
and event type. Strict checkpoint reconstruction refuses that history; Home/status discovery
marks only the affected run unavailable/unverified and preserves healthy neighbors. Unrelated
runtime, database and observer failures retain their original classification and identity.

For [chat titles](../cli/chat-session.md#chat-names), session events
`cost:usage_pending`, `cost:usage_disposition` and `cost:updated` may carry
`titlePurpose` (`automatic` or `suggestion`). Require `sessionId` and the
corresponding `invocation`. Reject workflow, media submission and
delegated cost attribution on these events. The host stamps its ordinary
session sequence after the accounting owner acknowledges each transition.
Attribute amounts to the root session once. Exclude both purposes from
the active turn's model, cache, token summary and transcript, even during a
later turn on the same model. Absence of the field cannot establish a
title request. The [durable association](../shared-core/database-schema.md#title-requests)
governs attribution after a restart. No event includes an excerpt or name.

See [child and nested-run attribution](#child-and-nested-run-attribution)
for the optional origin of a delegated receipt or a child workflow.

Persisted session hosts publish one `cost:updated` after the direct actual writer acknowledges.
Its amount, unpriced-call count and coverage come from one atomic durable breakdown, including
historical receipts settled since construction or resume. Pending/disposition and session lifecycle
boundaries refresh this tuple; token/tool frames reuse it without another database read. A failed
actual write publishes no completion and retains pending coverage. A projection or observer failure
after a successful write cannot undo its ACK or become a second actual write. Unavailable projection
data remains qualified as unverified until a successful refresh; the host retains the distinct
publication failure for admission and safe-close reporting.

The executable predecessor harness refuses each new discriminator independently before executing
or reading credentials, including the ordinary-gate prefix. The session downgrade defence uses
[mutation revisions and transactional acknowledgements](../shared-core/database-schema.md), since
session resume reads typed rows. The [LLM seam](../shared-core/llm-provider-seam.md#6-usage) owns
complete/partial/missing evidence and native omission rules.

```ts
export type RunEvent =
  | RunAdmissionContractEvent
  | RunStartedEvent
  | RunDispatchBlockedEvent
  | RunDispatchReleasedEvent
  | NodeStartedEvent
  | AgentTokenEvent
  | AgentReasoningEvent
  | AgentToolCallEvent
  | AgentToolResultEvent
  | AgentApprovalRequestedEvent // dual-envelope; session-only-emitted in Phase 2.5 (ADR-0057)
  | AgentFilePatchProposedEvent
  | CostUpdatedEvent
  | NodeCompletedEvent
  | NodeFailedEvent
  | NodeSkippedEvent
  | NodeRetryingEvent
  | MediaJobSubmittedEvent
  | HumanGatePausedEvent
  | HumanGateResumedEvent
  | RunCompletedEvent
  | RunFailedEvent
  | RunCancelledEvent
  | RunPausedEvent
  | RunTimeoutEvent
  | BudgetWarningEvent
  | BudgetAuthorizationEvent // RUN-ONLY (ADR-0100) — authoritative frozen pause/decision
  | BudgetPausedEvent
  | BudgetEstimateCommittedEvent // dual-envelope (ADR-0074 §2) — a conservative ESTIMATE, never realized spend
  | CostAttemptSettledEvent // RUN-ONLY (ADR-0076) — the REALIZED money record
  | CostCoverageStartedEvent // run-only (ADR-0104); a session establishes its basis in typed rows
  | CostUsagePendingEvent // dual-envelope (ADR-0104) — acknowledged before invocation
  | CostUsageDispositionEvent; // dual-envelope (ADR-0104) — incomplete or proven non-invocation
```

> `RunPausedEvent` is the multi-gate aggregate (below); `RunTimeoutEvent` / `BudgetWarningEvent` / `BudgetAuthorizationEvent` / `BudgetPausedEvent` / `BudgetEstimateCommittedEvent` are the resource-governance events defined in [Workflow governance and reserved events](#workflow-governance-and-reserved-events).

| `type` | Meaning | Key payload fields |
| --- | --- | --- |
| `run:started` | A run began. | `workflowId` (the `workflows.id` **UUID** FK, not the authored slug — [ADR-0022](../../decisions/0022-run-references-workflow-by-uuid.md)), `inputs` (secret-typed inputs **masked** — see [Security](#security-credential-boundaries-and-sensitive-content)), `executionMode: 'local' \| 'cloud' \| 'managed'` |
| `run:admission_contract` | First owned durable event (sequence 1) for an attested run; strict replay checks its position and event version; the CLI resume path separately compares admission metadata with the persisted run row. See [ADR-0195](../../decisions/0195-workflow-resume-retains-the-admitted-catalog-contract.md). | `version` (positive safe integer; 1 = staging, 2 = initial text/data, 3 = reviewed composition, future profiles use distinct versions); no authority or credential payload |
| `run:dispatch_blocked` | Durable text-profile admission hold; no fabricated human gate or media job. Records the affected unsent work and immutable continuation basis. | `reason: 'catalog_unavailable' \| 'route_changed' \| 'authority_changed'`, `nodes: [{ nodeId, nextAttemptNumber, deadlineAt?, startedSequenceNumber? }]` (1–512 distinct node IDs) |
| `run:dispatch_released` | Exact current-writer transition from the durable hold, under the lease and append guard. Continue preserves retry evidence; abandonment and cancellation are one transaction. | `blockedSequenceNumber`, `disposition: 'continue' \| 'abandon'` |
| `node:started` | A node began executing. | `nodeId`, `nodeType`, `attemptNumber?` (1-based; absent ⇒ attempt 1, present + >1 ⇒ a node-retry re-dispatch — 1.S) |
| `agent:token` | A streaming LLM token from an agent node. | `nodeId`, `token`, `model` |
| `agent:reasoning` | A streaming reasoning ("thinking") delta from an agent node (EA6, 2.5.H — a pure host-emit: the `@relavium/llm` seam already carries the reasoning chunks; the turn core emits one per `reasoning_delta`). A **dual-envelope** event like `agent:token` (carried on the session stream too), so a surface renders a live, collapsible "thinking" panel. Never carries the ephemeral same-provider `signature` (ADR-0030). Amends [ADR-0036](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md). | `nodeId`, `text`, `model` |
| `agent:tool_call` | An agent invoked a tool. | `nodeId`, `model` (the invoking model — so a tool call is attributable across a failover), `toolId` (a **registered** tool's id; for a call whose name is not a registered tool — a hallucinated or hostile name, whether the failure is an unknown tool or a grant or policy refusal — the fixed `unknown_tool`, never the model's own text: [A node's tool trace](#a-nodes-tool-trace-toolactivity)), `toolInput` (registry-sanitized event copy; see [credential/content limits](#security-credential-boundaries-and-sensitive-content)), `attemptNumber?` (1-based, matches `cost:updated`) |
| `agent:tool_result` | A tool returned. | `nodeId`, `toolId` (the same id rule as `agent:tool_call`), `success`, `durationMs?` (the whole milliseconds the registry's dispatch of this call took, measured by the turn on the engine's clock, including any wait inside it for a per-tool approval; **present** on a result whose dispatch ran — including an unsuccessful remote response or a thrown failure handed back to the model — and **absent** for a refusal decided before the tool ran (an unknown tool, invalid arguments, a grant, policy or user denial, a repeated denial) and when the host supplied no clock or a reading failed; a streamed field, never persisted on its own, the source of the node's `toolActivity` durations), `outputSummary` (truncated for UI; for `ask_user` a **fixed content-free phrase** — `answered N question(s)`, `skipped`, `not asked` — because the result carries the person's own words, [ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md) §6), `attemptNumber?`, `managedCommandAttention?`, `offlineExit?` (workflow only, see the tool trace below) |
| `agent:approval_requested` | A side-effecting tool dispatch is awaiting an **interactive per-tool approval** decision (ADR-0057 EA3/EA5). The engine's `confirmDispatch` emits it — for **every** governed dispatch reaching the gate, whether the host then prompts a human or auto-decides — just before invoking the host's `ConfirmActionHook`; the registry then awaits the verdict (approve ⇒ dispatch, reject ⇒ a fatal `tool_denied`). A **dual-envelope** event (`runId`/`sessionId`), like `agent:tool_call` — in Phase 2.5 emitted only on the chat session path (the approval regime), and **carried on the session stream** (not run-only — it is **not** dropped like `agent:file_patch_proposed`). | `nodeId`, `toolId`, `action: 'fs_write' \| 'process' \| 'egress' \| 'os'` (the governed side-effect class — [tool-registry.md](../shared-core/tool-registry.md)), `preview` (**secret-free, display-only**: `{ path? }` for a write, `{ command? }` for a process, `{ host? }` for egress, `{}` for an `os` action like `read_clipboard`/`notify` — never a full URL/query, never a secret. Secret-freedom is **enforced** by the registry's redaction, not asserted, so a field **may contain the literal `[redacted]` marker and is not guaranteed to be a resolvable path/command/host — a machine consumer must never parse it**; see [tool-registry.md](../shared-core/tool-registry.md) §Preview redaction), `attemptNumber?` |
| `agent:file_patch_proposed` | An agent proposed a file change (**gated — no write until the user accepts**; e.g. the VS Code inline-diff review). | `nodeId`, `patches: [{ uri, unifiedDiff }]` (≥1 — an empty proposal is meaningless), `attemptNumber?` |
| `cost:coverage_started` | Run-only coverage basis; see [coverage semantics](#the-runevent-union). | `basis` |
| `cost:usage_pending` | Durable invocation pending. See [coverage semantics](#the-runevent-union). | `model`, `invocation`, optional `providerManaged` or `mediaSubmission` |
| `cost:usage_disposition` | Discriminated settlement disposition; see [coverage semantics](#the-runevent-union). | `model`, `invocation`, `disposition`: `incomplete` (with `evidence` and optional literal `receiptPending: true`), `not_invoked`, or `official_refusal` |
| `cost:updated` | A node's token cost was tallied (drives the cost waterfall). | `nodeId`, `model`, `inputTokens`, `outputTokens`, `costMicrocents`, `cumulativeCostMicrocents` (integer micro-cents — canonical unit in [llm-provider-seam.md](../shared-core/llm-provider-seam.md#6-usage); **includes realized media spend**, folded as a disjoint addend per [ADR-0044](../../decisions/0044-media-access-governance-read-media-save-to-cost.md) §3 — the per-unit `Usage.mediaUnits` axis is **not yet a field on this event**, deferred, see [deferred-tasks.md](../../roadmap/deferred-tasks.md)), `attemptNumber?` (1-based **within-chain** FallbackChain attempt — resets per node-retry re-dispatch; **distinct** from `node:*.attemptNumber`, see the [two attemptNumber families](#two-attemptnumber-families) note), `priced?` (**ADR-0070** — additive + optional, so an older reader ignores it: `false` when the egress could **not be priced**. An unpriced **model** still emits this event with its **real tokens** and `costMicrocents: 0`, which makes "cost 0 + tokens > 0" ambiguous between *could not price* and *genuinely free* — an ambiguity nothing else in the event resolves. Since [ADR-0089](../../decisions/0089-media-correctness-four-boundaries.md) §4 it **also** covers a priced model whose produced media modality carries no rate; there `costMicrocents` is **not** 0 but a **floor** holding the token cost with the media charge omitted, so `priced: false` means *this figure is not the whole charge*, never *this figure is zero*. The durable `session_costs` row records it as an `unpriced_calls` **counter**, not a boolean, because a model can be priced **mid-session**). **Generative-node variant (1.AG Section C, [ADR-0045](../../decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md) §5):** a `media_surface: 'generative'` agent node emits **exactly one** `cost:updated` with `inputTokens` / `outputTokens` **= 0** (no token billing — the spend rides entirely in `costMicrocents` as the per-modality media addend) and **no `attemptNumber`** (no FallbackChain on the generative path — one provider, no failover). It carries `priced: false` whenever the model has no rate for the produced modality — the common case today, since no shipped catalog row prices media (ADR-0089 §4). The **async media-job** settle emits the same shape on every terminal (success, fail, deadline, cancel — the provider bills regardless). |
| `node:completed` | A node finished successfully. | `nodeId`, `output`, `tokensUsed: {input, output, model?}` (`model` only for LLM nodes), `durationMs`, `selected?` (a `condition`'s chosen target ids — the authoritative branch record checkpoint/resume restores from, 1.R; **may be an empty array** when the condition routes to no branch, dimming all downstream), `attemptNumber?` (1-based **node-retry** dispatch attempt — 1.S; absent ⇒ attempt 1), `cumulativeCostMicrocents?` (the run-wide running total snapshotted at this node boundary — **one of the durable absolute totals** checkpoint/resume maxes over, alongside `node:failed`'s, `budget:paused.spentMicrocents`, `budget:authorization.authorization.spentMicrocents` on a pause, and `cost:attempt_settled.cumulativeCostMicrocents` since [ADR-0076](../../decisions/0076-durable-per-attempt-realized-cost-ledger.md); see the fold rule below for why it is a max and never a sum. This snapshot is still the ONLY carrier of media spend, which emits no attempt row. `cost:updated` is streamed-only and is not a durable source at all. The engine always populates this field. `node:failed` mirrors it, 2.S/D-GC), `toolActivity?` / `toolActivityTruncated?` (the attempt's content-free tool trace — always written by the engine, `[]` when the node made no tool call, so absence means only a log from before the field: [defined once below](#a-nodes-tool-trace-toolactivity)) |
| `node:failed` | A node failed (TERMINAL — exactly one per node; emitted when the node-retry budget is exhausted, on a fatal / `retry_on`-excluded failure, **or** when a pending retry is abandoned by a cancel or a sibling abort — see 1.S). | `nodeId`, `error: {code, message, retryable, correlationId?}` (`code` is an [`ErrorCode`](#error-code-taxonomy); `correlationId` is a secret-free id joined to the internal log — ADR-0036), `attemptNumber?` (the last attempt, when a retry budget was spent — 1.S), `cumulativeCostMicrocents?` (the run-wide running total snapshotted AT this node boundary — the durable fail-cost so a billed-but-failed **paid media job**'s realized spend survives the transient `cost:updated`, 2.S/D-GC [ADR-0045](../../decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md) §5; mirrors `node:completed`), `toolActivity?` / `toolActivityTruncated?` (the same content-free tool trace of the attempt that ended in this terminal failure, written under the same always-present rule — [defined once below](#a-nodes-tool-trace-toolactivity); `node:retrying` never carries it) |
| `node:retrying` | A retryable node attempt failed and the engine will re-dispatch the whole node (1.S, [ADR-0040](../../decisions/0040-node-retry-budget-above-the-chain.md)) — **non-terminal** (the node continues; `node:failed` is the terminal). | `nodeId`, `attemptNumber` (the attempt that just failed, 1-based), `error: {code, message, retryable}` (the `NodeFailure` shape — **no** `correlationId`; that anchors the terminal failure), `delayMs` (backoff before the next attempt) |
| `node:skipped` | A node was skip-propagated (never ran). | `nodeId`, `reason: 'branch_not_taken' \| 'upstream_unreachable'` (`branch_not_taken` = a `condition` routed away from it; `upstream_unreachable` = every in-edge is dead because an upstream was skipped/failed). Emitted so the event log is a **complete, replayable** record — checkpoint/resume reconstructs a skipped vertex from it ([run-plan.md](../shared-core/run-plan.md)) and a surface can render the dimmed path instead of the node silently vanishing. |
| `media_job:submitted` | An async media-generation job was submitted; the engine owns its poll/checkpoint/resume/cancel loop (1.AG, [ADR-0045](../../decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md)) — **non-terminal** (the node parks until its `node:completed`/`node:failed`). **Durable** so a crash-resume re-attaches (re-polls the opaque `jobId`) instead of re-submitting; per-poll progress is **transient** (off this durable stream). | `nodeId`, `jobId` (Relavium-opaque — never the vendor op-name), `provider`, `model`, `modality: 'image' \| 'audio' \| 'video'`, `startedAt`, `deadlineAt`, `units?`, `acceptedCostMicrocents?` |
| `human_gate:paused` | Execution suspended at a human gate. | `nodeId`, `gateId`, `gateType: 'approval' \| 'input' \| 'review'`, `message`, `assignee?`, `timeoutMs?`, `timeoutAction?: 'approve' \| 'reject'` (on-timeout policy, present only with `timeoutMs`), `expiresAt?`, `allowanceQuote?` (budget companion only) |
| `budget:authorization` | Authoritative durable budget pause/decision; see [Durable budget authorization](#durable-budget-authorization). | `nodeId`, `gateId`, `authorization` |
| `human_gate:resumed` | A gate decision was applied; execution continues. Budget companions cannot complete an agent. | `nodeId`, `decision: 'approved' \| 'rejected' \| 'input_provided'`, `decidedBy`, `payload?`, `gateId?` (required on W7 budget companions), `allowanceQuote?`, `approvedAmountMicrocents?` |
| `run:paused` | The run is suspended on **≥1 gate AND/OR ≥1 async media job** — the multi-suspension aggregate (parallel branches may each reach a gate or a media job). `pendingGateCount` is the count of `gateIds[]` (they must agree) and both are `0`/empty for a media-only park; `pendingMediaJobNodeIds` lists nodes parked on the engine-owned `pollMediaJob` loop (1.AG Section D, [ADR-0045](../../decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md) §2). At least one suspension reason (a gate or a media job) always holds. A resume disambiguates by registry: a gate by `gateId` (a decision), a media job by `nodeId` (a re-attach). | `pendingGateCount`, `gateIds[]`, `pendingMediaJobNodeIds[]?` |
| `run:completed` | The run finished. | `outputs` (a record **keyed by each terminal `output` vertex's node id**, the value being that vertex's captured output — see [run-plan.md §output capture](../shared-core/run-plan.md)), `totalTokensUsed`, `totalCostMicrocents` (integer micro-cents closing total for the whole run), `durationMs` |
| `run:failed` | The run failed. | `error: {code, message, retryable, nodeId?, correlationId?}` (`code` is an [`ErrorCode`](#error-code-taxonomy); `nodeId` is the root-cause node; `correlationId` joins to the internal log — ADR-0036), `partialOutputs`, `cumulativeCostMicrocents?` (the run-wide running total at failure — the durable fail-cost for a **paid media job** a sibling node's failure abandoned, whose lone estimate addend is folded just before this terminal _after_ the root-cause `node:failed` snapshot, 2.S/D-GC [ADR-0045](../../decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md) §5; mirrors `run:cancelled` and the `run:completed` counterpart `totalCostMicrocents`) |
| `run:cancelled` | The run was cancelled. | `cumulativeCostMicrocents?` (the run-wide running total at cancellation — the durable fail-cost for a **paid media job** pending at the cancel, whose lone estimate addend is folded just before this terminal, 2.S/D-GC [ADR-0045](../../decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md) §5; the `run:completed` counterpart is `totalCostMicrocents`) |
| `cost:attempt_settled` | **One settled provider attempt's REALIZED charge, made durable** ([ADR-0076](../../decisions/0076-durable-per-attempt-realized-cost-ledger.md)) — the realized twin of `budget:estimate_committed`, emitted from the same callback and joined at the same barriers ([ADR-0077](../../decisions/0077-realized-cost-ledger-uses-the-conservative-commitment-barrier.md)). It exists because `cost:updated` is streamed and never persisted, so before this event a crash mid-agent-loop discarded every charge since the last node boundary — and the resumed run spent it AGAIN, against a cap understated by exactly that amount. **RUN-ONLY** (`runId` always, never `sessionId`), unlike `cost:updated` and unlike its estimate twin: the session path already records the same per-attempt increment into `session_costs` synchronously (ADR-0070 + `#W15-4`), so it needs no arm here. **Scope:** it covers the provider attempts of an AGENT TURN. A media job's realized cost (ADR-0045 §5) does **not** emit one and does not need to — it is already durable through the `node:completed` / `node:failed` / `run:*` cumulative snapshots. And no cost event of any kind makes a TOOL EFFECT idempotent; that is a separate decision about a separate failure. | `nodeId`, `model`, `attemptNumber` (**required**, 1-based within-chain — optional on `cost:updated` only because that event predates this one and has historical rows; a per-attempt ledger row that cannot say which attempt it is, is not a ledger), `inputTokens`, `outputTokens`, optional `cacheReadTokens` and `cacheWriteTokens`, `costMicrocents` (**this attempt's delta**, not a cumulative — `0` is reachable for an unpriced or genuinely free model; a delta a restoring reader must **never sum** — see the fold rule below), `cumulativeCostMicrocents` (the run-wide total **after** this attempt — a durable ABSOLUTE total, and one of the inputs a restoring reader takes `Math.max` over; the fold rule below is the canonical statement), `priced` (**required**, same reason as `attemptNumber`: without it `costMicrocents: 0` with real tokens cannot distinguish *could not price* from *genuinely free*, which is the ambiguity a ledger exists to remove) |

Under [ADR-0285](../../decisions/0285-resume-a-started-private-attempt-before-provider-entry.md)
a private v2 hold may identify the original `node:started` by its positive
`startedSequenceNumber`. In that case `nextAttemptNumber` is the number of
that same attempt. The original deadline, dispatch count and joined proof
of non-entry must survive restoration. Omission retains the unstarted
dispatch meaning. A release that survives an interruption is consumed
once. Separately confirmed cancellation after release appends only
`run:cancelled`.

The [v3 composition profile](../../decisions/0283-compose-authored-workflows-under-the-root-run.md)
uses the same proof for an unsent text attempt. A release before a
new start survives a crash under its exact recorded sequence. Recheck
the complete tree and all live owners before dispatch. A pending
subworkflow rejoins its bound child. A failed sibling or another
unfinished start without a safe continuation prevents further work.
When the durable budget authorization precedes a missing display
event, derive the original question from the frozen allowance and
deadline. Reconstructing the question writes no event.

A failed managed command can carry `managedCommandAttention` on its tool result even when the turn is cancelled.
Its optional `progress` has the observed exit code, number of confirmed writes, whether a later write needs verification, and the publication and cleanup states. It carries no paths or command output. The operator can see what needs inspection before repeating the command.
The optional `managedCommandAttention.offline` field applies to the
[offline profile](../cli/offline-tools.md). A value of `not-sent` means
that the command was never submitted and environment cleanup is uncertain.
With `install-failed` the private installer failed and removal needs
verification. No command exit is known because the command did not start.
With `unconfirmed` the payload may have run and removal needs verification.
It can carry a verified exit in `progress` with zero confirmed writes and
unconfirmed cleanup. The value `retired` confirms removal while leaving the
command outcome unknown. None authorizes a retry or file publication.

> **Which cost event is authoritative for what — the three-way split, stated once.** `cost:updated` is the **live observation**: streamed, never persisted, and carries an absolute run-wide snapshot. Live readers retain the highest known nonterminal sum so a delayed parallel sibling snapshot cannot erase money; an authoritative run terminal retains its closing semantics. `cost:attempt_settled` is the **durable record of what was charged**: one row per settled attempt, and the only cost event a reader can trust after a restart. **Restoring** a run's realized total is `Math.max` over every durable ABSOLUTE total in the log — the node-boundary snapshots (`node:completed` / `node:failed` / `run:*` `cumulativeCostMicrocents`), `budget:paused.spentMicrocents`, `budget:authorization.authorization.spentMicrocents` on a pause, and `cost:attempt_settled.cumulativeCostMicrocents`. Each is read immediately after its own increment, so each is a true run-wide total at that instant and the largest is the engine's real total whatever order the rows landed in. **Do not sum the attempt deltas**, by either obvious route: adding `costMicrocents` into the same total double-counts against a node snapshot that already includes those attempts, and summing them into a *separate* accumulator to max against the snapshots **under-counts** — the two sources cover different money, since a media node writes a snapshot and emits no attempt row at all, so every attempt made after the last node boundary vanishes whenever earlier media spend is the larger figure. (`Math.max` is right here and wrong for the conservative twin below for one reason only: realized spend is monotonic, while a conservative commitment can be deliberately released.) The derived `run_costs` / `runs` rows this folds into are specified in [database-schema.md](../shared-core/database-schema.md), not here.

The media job record keeps the original [provider identity](../shared-core/provider-and-model-resolution.md#identity-and-lookup)
when the connection becomes unavailable. Polling requires that original connection. Failover applies to a new request.

> **The money basis is FROZEN at submit time** ([ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §3). `units` is the authored billed volume the submission was priced on, and `acceptedCostMicrocents` is what the admission actually reserved. A resume restores the reservation from `acceptedCostMicrocents` with **no pricing lookup**, so neither a workflow edit nor a user-price/catalog change between submission and resume can move a commitment the provider has already accepted, or rewrite the job's historical cost. `acceptedCostMicrocents: 0` is meaningful and distinct from absent — it says the submission was priced and reserved nothing, which is what an unpriced model's allow-degrade path does. **`acceptedCostMicrocents` present ⇒ `units` required** (schema-enforced): a frozen cost on an unfrozen basis would restore the old reservation while re-deriving the volume, which is the drift §3 exists to prevent. The converse does NOT hold — `units` alone remains legitimate for historical submissions or an injected executor without an admission. The W7 runner keeps its pricing hook installed after approval and freezes the held admission's accepted cost; the historical approved bypass is removed. An absent cost must not be reinterpreted as a priced zero. Rows missing the frozen cost or volume remain readable. Resume must leave such a job parked because repricing it could understate the accepted commitment. Before entering a status read, the host must also [prove the original provider account](../shared-core/provider-and-model-resolution.md#identity-and-lookup).

### Two attemptNumber families

`attemptNumber` appears on two **independent** counter families that must not be conflated (1.S, [ADR-0040](../../decisions/0040-node-retry-budget-above-the-chain.md)):

- **Node-retry dispatch attempt** — on `node:started` / `node:completed` / `node:failed` / `node:retrying`. The engine's **above-chain** whole-node re-dispatch index. Absent ⇒ attempt 1; present + >1 ⇒ a re-dispatch (distinguishes "attempt N starting" from a replay).
- **Within-chain attempt** — on `cost:updated` / `cost:attempt_settled` / `agent:tool_call` / `agent:tool_result` / `agent:file_patch_proposed` (and `budget:estimate_committed`). The **within-chain** `FallbackChain` attempt index inside a *single* node dispatch; it **resets to 1 on every node-retry re-dispatch** (a fresh chain runs each time). It is optional on all of them except `cost:attempt_settled`, where it is required — that event has no historical rows to accommodate, and it is the one whose identity *is* the attempt.

The two do **not** join: on a node the budget retried, `node:completed.attemptNumber` may be `2` while the accompanying `cost:updated.attemptNumber` is `1`. To attribute cost to a node-retry attempt, **partition the `sequenceNumber`-ordered stream at each `node:started` / `node:retrying` boundary** — do not key by `(nodeId, attemptNumber)` across families. (Run totals are unaffected: `cost:updated.cumulativeCostMicrocents` is the engine's authoritative running total **for a LIVE reader**. A reader reconstructing a run's total from the durable log uses the three-way split above instead — `cost:updated` is never persisted, so it is not available to one.)

### Workflow attempt evidence

The optional `evidence` on `node:completed`, `node:failed` and `node:retrying`
belongs to the reported node attempt. Older readers can ignore it.
The shell's `run`, `gate` and `budget resume` commands use the original
event shape under `--json` ([ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md)).
The [event bus](../../../packages/core/src/engine/event-bus.ts) defaults
`includeAttemptEvidence` to true. Home and interactive runs can persist
this evidence. The CLI sets the option to false when preparing a workflow
run or resumption under `--json`. The bus omits the field from live
delivery and normally from persistence. A completed [required answer](workflow-yaml-spec.md#agent-node)
retains its validated receipt in history even then. A later owner needs
the receipt before applying a decision. The NDJSON renderer serializes
the projected event. `logs --json` replays stored events and can show
this receipt or evidence already recorded by another surface.
[The closed schema](../../../packages/shared/src/run-event.ts) carries
the processing stage and what was observed at the model boundary.

- `not-invoked` records a refusal before invocation. `invoked` alone cannot
  prove receipt. `received` records a response. `unknown` makes no claim.
- For a [required inspection](workflow-yaml-spec.md#agent-node),
  `verifiedRead` identifies a complete host-observed `read_file` or
  `list_directory`. A failed attempt may instead carry `readGap`.
  Values distinguish an absent observation (`missing`), a wrong
  request (`request`), a failed or incomplete return (`result`) and
  disagreement with the expected source (`snapshot`). Neither field
  carries arguments, file contents or credentials. These observations
  alone cannot prove answer accuracy. A completed required inspection
  needs the matching tool and no gap, including after a pause.
- `stopReason` and [`requestEvidence`](../shared-core/llm-provider-seam.md#what-must-be-normalized)
  describe a terminal response when available. An earlier tool round
  cannot supply the terminal for a later failure.
- `delivery` records the kind of answer observed. A reasoning-only
  response can also have a length stop. A visible answer can still be
  truncated. Ordinary workflows may accept empty output. A required
  [deliverable](../../../packages/core/src/engine/deliverable.ts) checks
  the task's requirements and host observations independently.
- `cause` can distinguish the per-response call limit from a round,
  tool or correction limit, a deadline and a route refusal over
  admission, request size or reported usage. `deploymentIndex` identifies
  the primary (zero) or the numbered fallback needing review. These
  fields never contain error text.
  `usageCoverage` is an attempt snapshot. The durable ledger owns
  settlement and later corrections.

Use `run:failed.error.nodeId` for the initiating task. Do not infer
causality from event order or a correlation id. Siblings can finish,
fail independently or be cancelled. Only a `node:skipped` event proves
a skip. Inline summaries can also show admitted tasks that had no
start or no terminal when the run stopped, with up to eight blocking
dependencies and a count of further dependencies.

### A node's tool trace (`toolActivity`)

`node:completed` and the terminal `node:failed` carry two fields, [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §4: `toolActivity` (at most **50** entries, `{ toolId, ok, resultRecorded, durationMs?, offlineExit? }`, in call order) and `toolActivityTruncated` (the count of calls beyond the kept 50). They record the tool calls of the **one attempt that produced that terminal**; `node:retrying` never carries them.

- **Absent versus empty.** The engine **always** writes `toolActivity` on a new log — an **empty array for a node that made no tool call** — and writes `toolActivityTruncated` **only when it is above 0**. So `toolActivity: []` means "this attempt made no tool calls", an absent `toolActivity` means only "a log written before this field existed" (the schema keeps it optional for that reason and for [older binaries](#forward-compatibility)), and an absent `toolActivityTruncated` means "nothing was cut". A reader must not read absence as "no tool calls" on a log that may predate the field, and must not read `[]` as "unknown".
- **Content-free.** Only the tool's id, whether a result was recorded for the call, whether that result succeeded, how long the dispatch took and a confirmed private command exit when present — never the arguments, the result text or a summary. A tool's result is not kept as durable content anywhere else either ([ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md)), and the entry schema drops any other key it is given instead of keeping it.
- **Private command exit.** [ADR-0269](../../decisions/0269-record-confirmed-offline-exits-in-the-workflow-tool-trace.md) allows `offlineExit` (0 through 255) on a successful workflow `run_command` result and its paired entry only. The process host confirmed the private job's exit and removal. The job had private loopback only and no authority to publish files. A nonzero exit is possible with successful tool delivery. Setup failure, unknown cleanup, replay and chat do not supply this observation. Absence is inconclusive.
- **The id is bounded, and never model-chosen text.** `toolId` matches `^[A-Za-z0-9_.:-]{1,128}$` — the registered-id charset (a built-in name, or an MCP `mcp_{server}_{tool}` id, which is held to `[A-Za-z0-9_-]` and 128 characters; `.` and `:` are headroom nothing registered uses today) — and the schema rejects anything else. Two layers keep a node event the engine wrote inside that bound. **At the source**, a call whose name is **not a registered tool** carries the fixed `unknown_tool` as the `toolId` of **both** its `agent:tool_call` and its `agent:tool_result`, whatever the characters of the name and whichever refusal it met (an unknown tool, or a grant or policy refusal naming a tool the registry does not have); a registered tool keeps its own id on every path, including a refusal. The human-readable reason (the unknown-tool message, which names the model's text) stays in the **live, never-persisted** `outputSummary`. **In the tracker**, as a backstop, any id outside the pattern is recorded as `unknown_tool` on the call and the result alike, so they still pair.
- **A call is recorded when it starts.** The turn announces every tool call it attempts to the engine **before** it decides anything about it — a call that is then refused or denied is announced too — and before the registry is entered, under the id the call is attributed to (the registered id, or `unknown_tool`). The engine records the call from that announcement, **not** from the `agent:tool_call` event: that event is emitted only after the dispatch returned, and an event emitted after the node is no longer live is dropped. The `agent:tool_call` event keeps its position and content and records nothing, so a call is counted once.
- **Pairing rule.** `agent:tool_call` and `agent:tool_result` carry no call id, so a result pairs with the **oldest still-unpaired call of the same node and the same `toolId`** (first in, first out). A result with no such call is ignored. With two parallel calls of one tool that finish out of order the two durations are swapped; that is the cost of an id the events do not have.
- **Outcome and duration: `resultRecorded`, `ok` and `durationMs` are three separate facts.** `resultRecorded` is `true` when a result paired with the call — whether it succeeded, failed or was a refusal — and `false` when the node ended with the call still unpaired. `ok` is the paired result's `success`, and `false` for an unpaired call. `durationMs` is the **measured** span the result carried (`agent:tool_result.durationMs`, the registry's dispatch on the engine's clock, never below 0) and is **present only when it was measured**: the tracker never substitutes a guess, and the two events are emitted back to back **after** the dispatch returns, so the duration is measured around the dispatch by the turn, never taken as a difference between the events' arrival times (that difference is about zero). What an entry shows, by outcome:

  | Outcome | `resultRecorded` | `ok` | `durationMs` | What happened |
  |---|---|---|---|---|
  | **succeeded** | `true` | `true` | present when measured | the dispatch ran and returned |
  | **refused** | `true` | `false` | absent | the call got a failed result but the tool never ran: an unknown tool, invalid arguments, a grant, policy or user denial (a repeated denial included); in a workflow node only the first two reach this row, since the turn hands back only those, and any other denial ends the turn and is unpaired (below) |
  | **failed and measured** | `true` | `false` | present when a reading was available | the dispatch ran and the tool threw, and the turn handed the failure back to the model as a failed result (a surface that recovers tool failures; a workflow node recovers only an unknown tool and invalid arguments) |
  | **unpaired** | `false` | `false` | absent | no result was recorded before the node ended — see the next two items |

  A refusal and an unpaired call are both `ok: false` with no duration; only `resultRecorded` tells them apart, and a reader must not describe a `resultRecorded: true` entry as "no result recorded". The schema refuses the two combinations that follow and that no writer produces: an unpaired entry (`resultRecorded: false`) with `ok: true`, and an unpaired entry with a `durationMs`, a `0` included. The optional `offlineExit` also requires the paired, successful command result described above.
- **A fatal tool failure is unpaired.** A failure the turn does not hand back to the model — a non-recoverable denial, a cancel in the middle of a call, a fatal tool error (every tool that throws in a workflow node, which recovers only the two refusals above) — emits `agent:tool_call` and then **throws**, with no `agent:tool_result`. Its entry is therefore `resultRecorded: false`, `ok: false`, no duration, the same as a call the node ended before answering. This is accepted and stated, not fixed: the node's own `error` says why it failed; the trace says only which tools were called.
- **A call in flight when its node is cut is shown, as unpaired.** The trace of an attempt includes **every call the attempt started**, up to the 50 kept. A node cut by its authored deadline (`timeout_ms`), or abandoned after the run's grace window, has its terminal written while a tool may still be running; that call was recorded when it started, so the terminal carries it as `resultRecorded: false`, `ok: false`, no duration, instead of omitting it. A call a dispatch announces **after** it lost the node (the terminal already took the trace) is ignored, the same fence that drops its other late events, and a node that starts again discards the earlier attempt's trace.
- **Source and ordering.** The two bus events are streamed and never persisted; the engine aggregates them in process and writes the result onto the terminal it was already going to emit. The field changes no event's order, no sequence number and nothing the checkpoint fold reads.
- **Older binaries.** Both node schemas are lenient (not strict), so a binary that predates the fields ignores them on read — a display read and a replay alike, since neither an unknown `type` nor an unparseable known body is involved ([Forward-compatibility](#forward-compatibility), [ADR-0075](../../decisions/0075-fail-closed-resume-on-an-unreadable-event-log.md)). A reader must treat both fields as absent-able, with the meaning above.

### Selected definitions

> These TypeScript shapes are **illustrative**. The enforced, runtime-validated
> implementation is the Zod schema set in `@relavium/shared` (`run-event.ts`), from which
> the TS types are inferred ([ADR-0020](../../decisions/0020-zod-runtime-schema-library.md)).
> This document remains the canonical **contract** (the human-readable spec the schema
> implements); if the two ever diverge, this spec wins and the schema is corrected to it.

```ts
export interface AgentTokenEvent extends BaseEvent {
  type: 'agent:token';
  nodeId: string;
  token: string;            // streaming LLM token
  model: string;
}

export interface AgentReasoningEvent extends BaseEvent {
  type: 'agent:reasoning';  // EA6 (2.5.H) — reasoning counterpart of agent:token; dual-envelope; host-emit
  nodeId: string;
  text: string;             // streaming reasoning ("thinking") delta — never the ephemeral signature (ADR-0030)
  model: string;
}

export interface CostUpdatedEvent extends BaseEvent {
  type: 'cost:updated';
  nodeId: string;
  model: string;                  // canonical model id the cost was priced against
  inputTokens: number;
  outputTokens: number;
  costMicrocents: number;         // integer micro-cents (canonical unit defined in llm-provider-seam.md); this attempt, from Relavium's pricing table (never the provider)
  cumulativeCostMicrocents: number; // integer micro-cents running total for the whole run — INCLUDES realized media spend, folded as a disjoint addend (ADR-0044 §3)
  // NOTE (1.AF): the per-unit `Usage.mediaUnits` axis (image per-count, audio/video per-second; a token-based
  // provider's audio rides as unit:'count') is NOT yet a field on this event. Realized media spend already
  // folds into `cumulativeCostMicrocents`; surfacing the disjoint per-unit counts here needs `MediaUnitsEntry`
  // relocated to `@relavium/shared` first (run-event.ts cannot import the `@relavium/llm` seam type). Deferred —
  // see deferred-tasks.md.
  attemptNumber?: number;         // 1-based WITHIN-CHAIN attempt; resets per node-retry re-dispatch — distinct from node:*.attemptNumber (see "Two attemptNumber families")
  priced?: boolean;               // ADR-0070 — additive + optional, so an older reader ignores it and an older producer may omit it (absent ⇒ treat as priced). `false` = the egress could NOT be priced: for an unpriced MODEL the tokens are real and `costMicrocents` is 0, which must not be read as "this model is free"; for a priced model with an unrated media modality (ADR-0089 §4) `costMicrocents` is a non-zero FLOOR that omits the media charge. Either way the figure is not the whole charge. The durable `session_costs` row keeps it as an `unpriced_calls` COUNTER, not a boolean — a model can become priced mid-session.
}

export interface NodeCompletedEvent extends BaseEvent {
  type: 'node:completed';
  nodeId: string;
  output: unknown;
  // `model` is present only when an LLM produced the tokens. A non-agent node (condition,
  // transform, merge, parallel, input, output, human_gate) completes with input/output 0 and
  // no model — so `model` is optional.
  tokensUsed: { input: number; output: number; model?: string };
  durationMs: number;
  selected?: string[];      // a `condition` node only: the immediate target ids it routed to (the live branches); MAY be empty when it routes to no branch (all downstream skip-propagated). The authoritative record checkpoint/resume restores `selectedTargets` from (1.R).
  attemptNumber?: number;   // 1-based NODE-RETRY dispatch attempt (1.S); absent ⇒ attempt 1 — distinct from cost:updated.attemptNumber (see "Two attemptNumber families")
  cumulativeCostMicrocents?: number; // run-wide running total at this node boundary — the durable cost source checkpoint/resume restores (cost:updated is streamed-only); engine always populates. node:failed mirrors it (2.S/D-GC)
  toolActivity?: ToolActivityEntry[]; // ADR-0140 §4 — the attempt's content-free tool trace, at most 50 entries; the engine ALWAYS writes it ([] for a node that made no tool call), so absent = a log from before the field. node:failed carries the same pair (see "A node's tool trace")
  toolActivityTruncated?: number;     // the calls beyond the 50 kept entries; written only when above 0
}

export interface ToolActivityEntry {
  toolId: string;        // /^[A-Za-z0-9_.:-]{1,128}$/ — a registered tool's id, or the fixed 'unknown_tool' for a name that is not registered
  ok: boolean;           // the paired result's `success`; false for an unpaired call
  resultRecorded: boolean; // true when a result paired with the call (succeeded, failed or refused); false when the node ended with the call unpaired — the one fact that tells a refusal from a call that never got an answer. REQUIRED
  durationMs?: number;   // the dispatch span the paired result carried, measured by the turn; absent for a refusal, for an unpaired call (the schema refuses one with a duration, and one with ok: true) and for a result that carried none
}

export interface NodeSkippedEvent extends BaseEvent {
  type: 'node:skipped';
  nodeId: string;
  reason: 'branch_not_taken' | 'upstream_unreachable';
}

export interface NodeRetryingEvent extends BaseEvent {
  type: 'node:retrying';        // 1.S — a retryable attempt failed; the engine will re-dispatch the whole node. NON-TERMINAL.
  nodeId: string;
  attemptNumber: number;        // the attempt that just failed (1-based); the next attempt is attemptNumber + 1
  error: { code: ErrorCode; message: string; retryable: boolean }; // the NodeFailure shape — no correlationId (that anchors the terminal node:failed)
  delayMs: number;              // backoff before the next attempt
}

export interface MediaJobSubmittedEvent extends BaseEvent {
  type: 'media_job:submitted'; // 1.AG/ADR-0045 §2 — an async media job was submitted; the node PARKS (non-terminal suspension). DURABLE (resume re-attaches). ADR-0074 §3 adds units?/acceptedCostMicrocents? — the frozen money basis; both absent = a legacy row.
  nodeId: string;
  jobId: string;               // the Relavium-opaque job id the engine re-polls — never the vendor operation-name (ADR-0011 I1)
  provider: LlmProviderId;     // validated provider identity bound to the original job
  model: string;               // canonical model id
  modality: 'image' | 'audio' | 'video';
  startedAt: string;           // ISO-8601 submit time
  deadlineAt: string;          // ISO-8601 = startedAt + [defaults].media_job_deadline_ms; on resume now > deadlineAt short-circuits a doomed re-poll
}

export interface HumanGatePausedEvent extends BaseEvent {
  type: 'human_gate:paused';
  nodeId: string;
  gateId: string;           // stable id of this gate instance; required by the resume path — engine.resume(runId, gateId, decision)
  gateType: 'approval' | 'input' | 'review';
  message: string;
  assignee?: string;
  timeoutMs?: number;
  timeoutAction?: 'approve' | 'reject';  // on-timeout policy (present only with timeoutMs); lets a surface show how the gate auto-resolves and a Phase-2 crash-resume re-arm the timer from the log
  expiresAt?: string;
  allowanceQuote?: AllowanceQuoteResult; // budget companion; scalar frozen evidence only
}

export interface BudgetWarningEvent extends BaseEvent {
  type: 'budget:warning';
  spentMicrocents: number;
  limitMicrocents: number;
  thresholdPct: number;     // 0–100, rounded from spent/limit at the pre-egress check point
}

export interface BudgetPausedEvent extends BaseEvent {
  type: 'budget:paused';
  nodeId: string;           // the agent node whose next LLM call would exceed the cap
  spentMicrocents: number;
  limitMicrocents: number;
  gateId: string;           // stable id of the budget gate; required by engine.resume(runId, gateId, decision)
  allowanceQuote?: AllowanceQuoteResult; // absent on a legacy pause
}

export interface BudgetEstimateCommittedEvent extends BaseEvent {
  type: 'budget:estimate_committed';
  nodeId?: string;          // the agent node that owned the attempt; on a session turn, the agent ref (as on cost:updated)
  attemptNumber?: number;   // 1-based WITHIN-CHAIN attempt, same semantics as cost:updated
  model: string;            // canonical model id — the per-model conservative attribution key
  estimateMicrocents: number;                 // THIS commitment's bounded amount
  cumulativeConservativeMicrocents: number;   // the owner-local running total after it (a snapshot, not a delta)
}

export interface RunTimeoutEvent extends BaseEvent {
  type: 'run:timeout';
  elapsedMs: number;
  timeoutMs: number;
}

export interface CostAttemptSettledEvent extends BaseEvent {
  type: 'cost:attempt_settled';
  invocation?: UsageInvocation; // producer, ordinal, dispatch, round and chain attempt
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  // RUN-ONLY: `runId` always, `sessionId` never — unlike its estimate twin and unlike cost:updated.
  nodeId: string;           // required — on the run path every attempt has an owning vertex
  model: string;            // canonical model id this attempt actually ran on
  attemptNumber: number;    // 1-based WITHIN-CHAIN attempt. REQUIRED here, optional on cost:updated — see below
  inputTokens: number;
  outputTokens: number;
  costMicrocents: number;   // THIS attempt's realized charge. A restoring reader must NOT sum these — see the fold rule above. 0 is reachable (unpriced/free)
  cumulativeCostMicrocents: number; // the run-wide total AFTER it — a durable ABSOLUTE total; restore is Math.max over the absolutes, never a sum of the deltas
  priced: boolean;          // REQUIRED here, optional on cost:updated — see below
}
```

### Security: credential boundaries and sensitive content

On the [interactive Web path](../shared-core/tool-registry.md#interactive-web-projections)
the registry emits an empty `toolInput` and a content-free `outputSummary`
from the host receipt or the registry's fixed fallback.
The event never supplies the private review or the source list. A remote
refusal can produce `agent:tool_result` with `success: false` even though
the request was sent. The model receives a bounded, untrusted error result.
Check the [effect journal](../shared-core/effect-journal.md#3-what-is-journaled)
separately for attempts that may incur charges or change remote state.

Provider credentials are host-resolved and are not part of the event contract. The desktop's
raw provider key does not reach the WebView: egress is Rust-delegated
([ADR-0018](../../decisions/0018-desktop-execution-and-rust-egress.md)). Tool-call event copies
use the registry's shape-based input sanitization; tool-result summaries are bounded. These are
specific credential/field protections, not universal redaction of arbitrary content. User, model
and tool text can contain sensitive material, including in persisted run outputs. The bus is not
a content redactor; see [ADR-0050's at-rest correction](../../decisions/0050-cli-history-db-at-rest-posture.md).

`run:started.inputs` replaces every **secret-typed** input slot with `{ secret: true, ref }`,
never its supplied raw value. **The `ref` is a SELF-reference — `inputs.<name>`, naming the slot
that was masked — not a keychain or env reference.** It cannot resolve a credential. On resume,
[ADR-0083](../../decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md) §6
verifies that the same named secret slot is re-supplied, not that its value or credential is unchanged.

The input node likewise returns these **`MaskedSecret`** placeholders, which may flow into
`node:completed.output`, `run:completed.outputs` and `run:failed.partialOutputs`. This input-slot
masking is not a global scrub of every other node's text or output. **A surface rendering a
`MaskedSecret` object must show a redacted placeholder, never treat it as displayable data.**

## Consuming the stream

The consumer pattern is identical for every surface, local or cloud:

```ts
const handle = engine.start(workflowId, inputs);
for await (const event of handle.events) {
  switch (event.type) {
    case 'agent:token':        renderStreamingToken(event.nodeId, event.token); break;
    case 'node:completed':     markNodeDone(event.nodeId, event.tokensUsed);    break;
    case 'human_gate:paused':  showApprovalUI(event);                           break;
    case 'run:completed':      showResult(event.outputs);                       break;
  }
}
```

On the desktop the same events are produced and consumed WebView-side over the engine's in-process `RunEventBus` (they do not cross IPC) — see [ipc-contract.md](ipc-contract.md#run-events-are-webview-side). On the cloud portal (Phase 2) they arrive over HTTP SSE. In all cases the consumer routes by `nodeId` into the per-node status map in `runStore` (kept deliberately separate from the canvas store to avoid re-rendering ReactFlow on every token — see [../shared-core/store-shapes.md](../shared-core/store-shapes.md)).

### Terminal publication and late ledger receipts

Under [ADR-0103](../../decisions/0103-a-paused-run-hands-off-its-local-producers-before-its-host-closes.md),
the bounded run terminal can precede settlement of already registered raw or receipt work. A
permitted late incurred `cost:attempt_settled` remains durable through the same sequence source,
ordered writer and exact retained ownership fence after an acknowledged terminal. It does not
publish another terminal, alter the already delivered terminal's payload/tokens/cost snapshot,
reopen the closed primary stream or announce a fresh ordinary `cost:updated` total there. Native
history accounting records the receipt using its existing per-attempt and cumulative rules.

An uncertain terminal persistence acknowledgement refuses every subsequent local run-event ask
before another store entry or head change, preserving the original terminal-outbox recovery.
Required money failure remains distinct from terminal durability. The ordered acknowledgement
rules live in [execution-model.md](../../architecture/execution-model.md#per-append-acknowledgement-and-late-incurred-receipts),
and retained receipt lifetime in [shared-core-engine.md](../../architecture/shared-core-engine.md#internal-departure-foundations-adr-0103).
Public host-safe departure is implemented separately under the
[engine lifecycle contract](../../architecture/shared-core-engine.md#internal-departure-foundations-adr-0103).
These receipt rules do not change the event union.

## Human-gate suspend/resume across the stream

A human gate threads two events through the stream around a suspension:

1. Engine reaches a `human_gate` node, persists full run state, emits `human_gate:paused` **carrying the `gateId`**, and suspends — the process may even exit.
2. A surface renders the approval UI and the user acts; the surface calls `engine.resume(runId, gateId, decision)`, passing back the `gateId` it received on the paused event (it identifies *which* gate is being resolved).
3. The engine reloads state, emits `human_gate:resumed`, and the run continues.

The gate decision object:

```ts
export interface GateDecision {
  decision: 'approved' | 'rejected' | 'input_provided';
  decidedBy: string;        // user id, or 'timeout' when a gate auto-resolves on timeout
  payload?: unknown;        // for gate_type = input
  comment?: string;
  approvedAmountMicrocents?: number; // budget approval: exact frozen safe amount, explicitly including zero
}
```

Timeout behavior (`timeout_action` on the node) maps to `decidedBy: 'timeout'` when a gate auto-resolves. The `timeout_action: escalate` value is **reserved** in v1.0 (a timeout resolves only as `approve` or `reject`); see [workflow-yaml-spec.md](workflow-yaml-spec.md#human_gate-node).

Ordinary gate payload pinning is asynchronous. The claimed gate stays pending during preparation;
after the pin, the engine rechecks the run's settlement/cancellation/abort state and the vertex's
paused state before completing it or publishing the decision. A pin finishing after cancellation,
a deadline or an already observed fenced closure produces no late decision event for persistent subscribers and no
new run-scoped media reference. An uncancellable CAS write may still finish with an unreferenced
blob; storage completion is distinct from retained run authority ([ADR-0085](../../decisions/0085-the-node-executor-owes-liveness-and-the-engine-enforces-it.md)).

Media retention follows the ordered append acknowledgement. If another owner completes the run
before a held pin returns and the original heartbeat has not yet observed takeover, the store's
fence still refuses its late append; that refused event creates no run media reference. A terminal
refused for another store fault retains its media while waiting in the outbox, and a successfully
persisted terminal reclaims its run references. The existing non-terminal fault-delivery contract
remains unchanged ([ADR-0078](../../decisions/0078-ordered-durable-append-and-the-terminal-outbox.md),
[ADR-0079](../../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md)).

### Durable budget authorization

`budget:authorization` is a **run-only, durable** event with required `runId`, `nodeId`, `gateId`
and `authorization`. Its runtime schemas and inferred types live in
[`budget-authorization.ts`](../../../packages/shared/src/budget-authorization.ts), and its envelope
in [`run-event.ts`](../../../packages/shared/src/run-event.ts). Nested authorization and quote objects
are strict: unknown fields, raw requests, provider options, credentials and process-local capabilities
are refused. Optional absence and numeric zero retain the same identity through JSON persistence.

`authorization.state` selects two bodies:

- `paused`: `allowance`, `spentMicrocents`, `limitMicrocents`, and any existing `timeoutMs`,
  `timeoutAction`, `expiresAt`. Observational spend/limit preserve the existing finite, nonnegative
  integer range. The deadline fields preserve the original values, including historical partial
  tuples; authorization does not introduce a deadline.
- `decided`: `allowance`, `decision: 'approved' | 'rejected'`, nonempty `decidedBy`, optional
  `approvedAmountMicrocents`, and the same existing deadline fields. Rejection carries no grant.

`allowance.kind` is `frozen` with an `AllowanceQuoteResult`, or explicit `legacy_no_allowance`.
A frozen result is `quoted` with `quote`, or `unpriced` with structured `excludedEntries`. A quote
contains `amount`, scalar `provenance` and `excludedEntries`. `amount.kind: 'representable'` carries
safe, nonnegative integer `microcents`; `unrepresentable` carries no number. Provenance records
the version, route, call/attempt counts and each eligible entry's model, provider, actual endpoint,
attempt count and request estimate. That estimate retains non-cached input/output rates,
current input size, output reservation, context tier and disjoint media units/rates for native estimates.
Native-only provenance retains version 1. If any estimate is `scoped_route`,
the complete quote requires version 2. That estimate carries `microcents`,
`routeKey`, `priceSha256`, `inputLimit` and `outputLimit`. An older reader
cannot use the new authorization. Inconsistent versions fail validation.
Exclusions identify the candidate and the unsupported or unpriced reason.
The quote retains no prompt or tool content.
Sizing and debit rules are described in [agent-runner.md](../shared-core/agent-runner.md#dispatch-allowance-foundation).

A frozen approval requires an **explicit exact** `approvedAmountMicrocents`, including zero;
unpriced/unrepresentable quotes are reject-only. A legacy approval supplies no amount and grants no
allowance. Native budget decisions are binary and carry no `payload`; ordinary human-gate input behaviour
is unchanged. A recorded legacy budget `input_provided`, with neither native authority nor a frozen
allowance, counts as rejection and its historical payload never becomes agent output. Native/frozen
input decisions remain corrupt. The whole current quote, rather than the amount alone, must match before the gate
claim/timer disarm. A refusal leaves rejection available.

For a pause, the engine observes the authoritative append's acknowledgement before accepting a
decision or publishing `budget:paused` and `human_gate:paused`. For a decision, it acknowledges
authority before publishing `human_gate:resumed` or activating a dispatch allowance. Awaiting the
ordered writer alone is insufficient: it absorbs write failures, so the budget barrier also observes
actual persistence and rechecks failure, cancellation and ownership. An authoritative-write failure
publishes no decision companion and grants no egress. Existing gap-free in-process event delivery
and terminal/outbox failure handling remain in force.

Companions join by `(runId, nodeId, gateId)`. W7 budget decision companions always carry `gateId`,
optional `allowanceQuote` and the exact approved amount when granted. Matching historical duplicates
do not overwrite a real output or resolve a later gate; contradictory persisted companions are corrupt
in either arrival order. A present companion approval amount must equal the authority's amount;
absence remains compatible with historical companions and `legacy_no_allowance` cannot grant an amount.
Conflict means disagreement within the authoritative semantic domain: triple identity, frozen quote,
repeated authoritative state, decision/actor/payload and any present grant. Budget spent/limit counters
are checked when a paused authority supplies that witness; a decided authority has no such counters.
Present deadline fields must fit witnessed authority and other present deadline values. Missing legacy
fields retain their explicit compatibility rules. Human-pause message, gate type and assignee are
presentation, not budget authority; sequence/time identify rows, not semantic equality.
A decided authority witnesses absent-versus-matching-amount duplicate compatibility: each present
amount must independently match its grant. Without that decided witness, differing optional amounts
remain corrupt. This never inserts an amount into a historical row or changes its stored bytes.
A legacy `human_gate:resumed` without `gateId` joins only the **single then-outstanding** gate at its
sequence position; zero/multiple matches refuse. Budget identity comes from `budget:paused` or
`budget:authorization`, never the ordinary `approval` gate type. Checkpoint and interrupted-run
discovery use the same ordered reducer. A pause authority alone is resumable; an approval leaves the
agent pending with no invented output and no restored allowance; rejection remains fatal on an
eligible resume. Individual authority does not emit an aggregate pause or release a live sibling's lease.

Interrupted-run discovery is an aggregate fail-closed operation: damaged known state-bearing rows
or contradictory suspension history refuse the whole discovery call, including when another run is
healthy. It does not silently skip a run or return a partially trusted list. SQLite and the reference
store report the same platform-free `CorruptRunEventError` with run, sequence and event-type context;
`@relavium/db` preserves its existing public re-export. Read-only unknown-event tolerance and strict
replay refusal remain unchanged.

The derived interrupted-run projection marks a recorded budget rejection separately from whether
any gate is still resumable. This is ephemeral store metadata, not a new durable event or status.
If an eligible crash reconciliation sees that rejection without a run terminal, it appends the existing
`run:failed` with `budget_exceeded` and no dispatch. An ordinary non-resumable interruption keeps
`internal`; outstanding gates retain the existing resumable policy. Both give way to
`effect_needs_attention` when the run left an external effect unresolved or its effect journal cannot be
read ([effect-journal.md §8](../shared-core/effect-journal.md#8-needs_attention)): the precedence is
`effect_needs_attention`, then `budget_exceeded`, then `internal`. The `effect_needs_attention` message names at
most twenty of the unresolved effects and counts the rest (`, and N more`), as the resume gate's message does. A decided rejection may leave the
materialized run status `running` until that terminal is durably appended. Neither discovery nor
reconciliation fabricates a terminal or output during the ordered suspension fold.

The new discriminator enforces [ADR-0100](../../decisions/0100-budget-authorization-is-durable-state-with-a-replay-barrier.md)
through the existing strict replay read: a pre-W7 binary refuses the unknown authoritative row before
execution, while read-only display remains tolerant. A current binary still reads legacy logs.

CLI status folds this strict authority into separate human/budget discovery. Plain and TUI consumers
join authority and companions by the same triple identity to render one scalar budget card; JSON
run output remains the original event stream. Exact CLI flags, scalar status fields, confirmation
and resume lifecycle are defined in [commands.md](../cli/commands.md#relavium-budget-resume).

## Session event namespace

An [agent session](agent-session-spec.md) ([ADR-0024](../../decisions/0024-agent-first-entry-point-agentsession.md)) is driven on the **same** `RunEventBus`, but emits a **disjoint `session:*` namespace** keyed by `sessionId` instead of `runId`. Consumers route purely on the `type` discriminant, so the two namespaces never collide.

```ts
interface BaseSessionEvent {
  type: string;             // 'session:*' (see below)
  sessionId: string;
  timestamp: string;        // ISO 8601
  sequenceNumber: number;   // monotonic per session — same gap-detection/resync rule as a run
}

export type SessionEvent =
  | SessionStartedEvent       // 'session:started'   — { agentRef, model, context }
  | SessionContextLoadedEvent // 'session:context_loaded' — context counts
  | SessionTurnStartedEvent   // 'session:turn_started'   — a user message began an assistant turn
  | SessionTurnCompletedEvent // 'session:turn_completed' — { stopReason, tokensUsed, toolHistory?, interruption?, error? }; `interruption?: { reason, code?, responseLimit?: { requested, allowed } }` (ADR-0119, implemented as MVP-3c) is set exactly when the engine retained an aborted/failed/denied/`turn_limit` turn — the persister writes the interruption row iff it is present; stopReason is the SESSION superset (the 5 LLM StopReasons + 'aborted' — the EA7 mid-turn abort, ADR-0057)
  | SessionUndoAppliedEvent   // session:undo_applied, counts from a user revert
  | SessionCancelledEvent     // 'session:cancelled' — cancel() was called; the session ends (terminal). NOT a mid-turn abort (EA7), which keeps the session alive — see session:turn_completed{stopReason:'aborted'}.
  | SessionExportedEvent      // 'session:exported'  — { workflowPath } (chat-to-workflow export)
  | SessionCompactingEvent    // 'session:compacting' — { reason:SessionCompactionReason, windowUnknown?:boolean } (ADR-0062 §7: compaction STARTED — the "Summarizing…" moment; carries no counts, they ride the terminal below)
  | SessionCompactionFailedEvent // 'session:compaction_failed' — { reason:SessionCompactionReason, error, deliveryUncertain?:true }
  | SessionCompactionBudgetRefusedEvent // 'session:compaction_budget_refused' — { reason:'auto-threshold', error:{code:'budget_exceeded',message,retryable} }
  | SessionCompactedEvent     // 'session:compacted' — { reason:SessionCompactionReason, summary, keptMessageCount, keptTurnCount?, tokensBefore, tokensAfter, tokensUsed } (ADR-0062: model-summarised compaction; tokensUsed is the summarization spend, accounted to the session budget)
  | SessionTrimmedEvent;      // 'session:trimmed'   — { reason:'manual'|'auto-fallback', keptMessageCount, keptTurnCount?, droppedMessageCount } (ADR-0062: deterministic history trim, no LLM call, no cost; the view surfaces the auto-fallback trim)
```

For CLI session NDJSON only, project the optional verified width pair
as `responseLimit` on the outer `session:turn_completed` event. Keep
`interruption` at `{ reason, code? }` for strict older clients. Omit
the counts on all other stops. The in-process event and stored marker
use the nested pair in the [session contract](agent-session-spec.md#interrupted-turns--adr-0119).

`SessionCompactionReason` is `manual | auto-threshold | pre-send | overflow-recovery`.
All compaction/trim events are side events, never stream terminals. The engine opens
`session:compacting` only after the first summariser admission succeeds. Its one matching end is
`session:compacted`, `session:compaction_failed`, or terminal `session:cancelled`. Failure carries
a classified `error` and optional `deliveryUncertain: true` when a summary may have run.
That uncertainty pauses automatic messages even if the idle summary followed a successful
turn. Failure keeps the previous history and writes no boundary. A later pass's budget
refusal closes that moment once with `budget_exceeded`. A first-pass refusal opens
no moment. The idle after-turn
caller reports that first-pass case through `session:compaction_budget_refused`, preserving the
already successful turn. Manual first-pass refusal is returned to the command caller instead.
`windowUnknown: true` requests an acknowledged pre-egress surface disclosure for manual bounded
best effort. The [session contract](agent-session-spec.md#measured-compaction-and-one-shot-recovery)
owns operation policy. Only successful `session:compacted` and deterministic `session:trimmed`
write append-only boundary markers; pending users are excluded from `keptTurnCount`. A trim
fallback follows an ordinary failed after-turn operation and is distinct from its failed-moment
terminal. Budget refusal and cancellation never trigger it.

The optional interruption on `session:turn_completed` can carry a verified
response width. Follow the [retained marker](agent-session-spec.md#interrupted-turns--adr-0119)
for its exact shape. No rejected arguments enter this marker.

A turn that **fails** (a provider error, a rate limit, an exhausted budget cap) still emits `session:turn_completed` with an `error?: { code, message, retryable, correlationId? }` — the same closed [`ErrorCode`](#error-code-taxonomy) taxonomy and secret-free correlation id as run events (ADR-0036) — so a surface can render the failure rather than a silent stall. On such a failure `tokensUsed` carries the turn's **real accumulated usage** — non-zero when a provider had already engaged before the failure (e.g. a tool round or a later turn that then failed), and zero when the failure was pre-egress (a no-plan-entries / budget-pause / hard-cap block engaged no provider); EA2, [ADR-0055](../../decisions/0055-cli-host-capability-seam-tool-environment-factory.md). When the engine **retains** the turn — one the provider had accepted (it returned content) that ended by the abort or a classified error ([ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md)) — the event also carries `interruption`, the user's message stays in the transcript and the persister writes one interruption row; every other failed turn is rolled back as before. A **cancellation** is distinct: it emits `session:cancelled` (not `turn_completed`) and the in-flight user message is rolled back from the transcript, so a cancelled turn leaves no partial assistant turn behind (see [agent-session-spec.md](agent-session-spec.md)). A **mid-turn abort** (ADR-0057 EA7, the `Esc` interrupt) is distinct from BOTH: it settles **one** `session:turn_completed` with `stopReason: 'aborted'` and **no** `error` (it is user-initiated, not a failure), and **keeps the session alive** (→ idle); a turn the provider had already accepted (returned content) is **retained** as an interrupted turn (`interruption: { reason: 'aborted' }`, [ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md)), while an abort before the provider returned anything rolls its pending user message back (the rules are in the session spec's *Not retained* list) — it is **not** `session:cancelled` (the session continues). `'aborted'` is a session-only stop-reason (the `@relavium/llm` `StopReason` stays its five values).

On an error or mid-turn abort, `session:turn_completed.toolStop` may carry a
strict, nonempty object of content-free observations (ADR-0222). Older
readers can ignore this optional field. Missing evidence is unknown.
This live projection changes neither error codes nor tool history. It
does not enter durable receipts, grant retry authority or prove a chat save.

- `limit?` records which tool limit ended an error turn with `tool_failed`.
  `corrections_disabled` means zero corrections were allowed.
  `correction_limit` means the consecutive correction budget was exceeded.
  `stopped_commands` means a limit specific to stopped commands ended the turn.
- `refusal?` describes **only the last call** of a stopped dispatch or
  exhausted round, when that call was a built-in file write or edit refused
  before execution. `missing_parent` requires a verified preparation refusal
  of `write_file`. `declined` includes an identical repeat of a declined
  call. `mode` and `protected` record a mode decision and a lexical refusal
  respectively. Never infer a refusal from text or an earlier round.
- `written?: true` records at least one successful, fresh built-in file
  write or edit in this turn. `uncertain?: true` flags an unresolved
  publication or effect that needs inspection. Both can hold for distinct
  calls. Neither refers to the contents or current state of a file.

The in-process tool observer can carry the corresponding per-call
`writeOutcome` on completion (one of the four refusal labels, `written`
or `uncertain`). No new event or call identifier is added to the stream.

The optional `deliveryUncertain: true` on `session:turn_completed`
means the provider may have received an attempt without a confirmed
outcome. This includes cancellation after dispatch. Pause automatic queue
delivery, preserve drafts and let the user decide whether to send another
turn. An absent flag on an older event cannot prove a request was unsent.
See [ADR-0211](../../decisions/0211-send-once-and-recover-by-operation-outcome.md).

A session `cost:updated` event may carry `delegated: true` when the parent
records a worker's usage. This contributes to the parent's usage coverage
and any realized charge counts once in the parent total. The producing model
of the parent reply stays unchanged. See the [delegation contract](delegation-io.md).

Within a turn, the conversational work reuses the **same** `agent:token` / `agent:reasoning` / `agent:tool_call` / `agent:tool_result` / `cost:updated` event shapes the `AgentRunner` already emits — carried on the session envelope (`sessionId`). The per-turn append is persisted as `session_messages` (see [database-schema.md](../shared-core/database-schema.md)); the contract is owned by [agent-session-spec.md](agent-session-spec.md). **A successful completed turn appends its user, ordered structural call/result pairs, and an explicit terminal assistant text row (empty text counts).** `session:turn_completed.toolHistory` is an optional, additive array of strict `{call, result}` pairs. The ids must match within each pair and be unique across the array; exact part fields and byte units live in [the database contract](../shared-core/database-schema.md#session-content-parts). The producer always sends this array on success, including `[]` for a text-only turn. It is content-free except for one optional field: the `ask` record of an `ask_user` call that showed a card ([ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md)), which is conversation content and rides **only** here (never `agent:tool_result.outputSummary`); a consumer that logs events wholesale must treat `toolHistory` like the person's own messages. An errored or aborted turn persists no exchange **unless it was retained as an interrupted turn** (its event then carries `interruption` and its history, and it is stored as the user message, the structural pairs and one interruption row). Streaming tool payloads do not feed it. `session:compacted` and `session:trimmed` carry `keptTurnCount` from the producer so split structural rows and empty finals map to a whole-turn durable boundary. The field remains optional for older events; `keptMessageCount` retains its in-memory message meaning. On every surface session events are produced and consumed **in-process** exactly like run events — only `llm_stream` crosses IPC on the desktop ([ipc-contract.md](ipc-contract.md#run-events-are-webview-side)). So the **complete typed event stream for a session** is the `session:*` lifecycle and side events (the `SessionEvent` union above — started / context_loaded / turn_started / turn_completed / undo_applied / cancelled / exported / compacting / compaction_failed / compaction_budget_refused / compacted / trimmed) **plus** `agent:token` / `agent:reasoning` / `agent:tool_call` / `agent:tool_result` / `cost:updated` / `cost:usage_pending` / `cost:usage_disposition` (and, on the chat approval path, `agent:approval_requested` — ADR-0057) carrying `sessionId` — plus `budget:estimate_committed` when [ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §4 commits an admitted uncertain session attempt — this full set is exactly what `relavium chat --json` emits (`agent:reasoning` included: a `--json` consumer that does not want it filters on `type`).

Fresh named invocation inputs are not fields of `session:started.context` or `session:context_loaded`.
Historical contexts containing `variables` remain readable. See the
[session contract](agent-session-spec.md#named-invocation-data-mvp-6-step-3) for projection and lifetime.

**The session stream (`SessionHandle`, 1.W).** A session is **long-lived across turns**, so — unlike a run's exactly-one-terminal `RunHandle` — the `SessionHandle.events` async-iterable stays **open across turns**: `session:turn_completed` is a per-turn boundary, **not** a stream terminal. The stream closes **only** on `session:cancelled` (the session's sole terminal); `session:exported` is a side event (1.Z), never a terminal. The bus assigns the **per-session** `sequenceNumber` — a monotonic counter keyed on `sessionId`, independent of any run's `runId` counter on the same shared bus (ADR-0036 "one bus, two namespaces") — with the **same** gap-detection / resync rule as a run. `AgentSession` (1.V) emits *envelope-free* drafts through its injected `SessionEventSink`; 1.W's `createSessionEventSink` attaches the `sessionId` and the bus stamps the `sequenceNumber` + `timestamp` at the one authoritative translation point. The bus's validation gate accepts both families via the combined `RunOrSessionEventSchema` (`@relavium/shared`). `agent:file_patch_proposed` is **run-only** (it carries `runId`, emitted by the `AgentRunner` workflow adapter — not the shared turn core), so it is **not** part of a session stream; `createSessionEventSink` drops it defensively at the seam. By contrast, `agent:token` / `agent:reasoning` (EA6), `agent:approval_requested` (ADR-0057 EA3/EA5) are dual-envelope events the chat session path emits, so the sink **carries** them (they are not run-only). `budget:estimate_committed` (ADR-0074 §2) is dual-envelope and the sink carries it too, and the session governor emits it when a conservative commitment is retained. `cost:usage_pending` and `cost:usage_disposition` ([ADR-0104](../../decisions/0104-unknown-provider-usage-is-durable-cost-uncertainty.md)) are dual-envelope and belong to the exported `SessionStreamHandleEvent` union for both iteration and subscription. Their session host publishes only after the SQLite usage writer acknowledges the corresponding mutation. `cost:coverage_started` remains a run-only production event: a session establishes its coverage basis in SQLite rows. `cost:attempt_settled` ([ADR-0076](../../decisions/0076-durable-per-attempt-realized-cost-ledger.md)) is **run-only like `agent:file_patch_proposed`**. The session supplies the same turn-core money port, but its host acknowledges the direct `session_costs` writer and publishes `cost:updated` rather than a run-only ledger event ([ADR-0070](../../decisions/0070-durable-per-model-session-cost-attribution.md), [ADR-0077](../../decisions/0077-realized-cost-ledger-uses-the-conservative-commitment-barrier.md)). The [session publication contract](#event-envelope) above governs the amount/coverage tuple and ACK before the next egress (`#W15-4`).

### Child and nested-run attribution

[ADR-0280](../../decisions/0280-correlate-delegated-costs-and-nested-workflow-runs.md)
adds two optional display fields, each a nonempty identifier of at most 256
characters. A delegated session `cost:updated` can name the producing
`childRunId`. It requires `delegated: true`, an invocation and a distinct
root `sessionId`. A forwarded receipt keeps its original child. A title
or workflow charge cannot carry this field. An older unlabelled charge
has no known child. Resolve outstanding usage through the
[child association](../shared-core/database-schema.md#child-attribution).

Only a nested run's `run:*` lifecycle events can name its immediate
`parentRunId`, distinct from the child's `runId`. Keep each stream's
sequence and accounting separate. Keep parent run identifiers out of
session and strict usage envelopes. The owning store and reader must
both support the relationship before emission. A display reader can omit this field.
Continuation requires compatible durable parentage and a matching
dispatch attempt. Event text alone cannot establish either.

## Workflow governance and reserved events

`@relavium/core` resource governance adds four run events — the first three from [ADR-0028](../../decisions/0028-workflow-resource-governance.md), the fourth from [ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md):

| `type` | Meaning | Key payload fields |
| --- | --- | --- |
| `budget:warning` | Pre-egress worst-case cost estimate would exceed the configured cap, and `on_exceed: warn` is set. Emitted once per run before the capped egress; execution continues. `thresholdPct` is `clamp(round(spent / limit * 100), 0, 100)` observed at the pre-egress check point. | `spentMicrocents`, `limitMicrocents`, `thresholdPct` |
| `budget:paused` | Companion of the acknowledged budget pause authority; the agent waits for an exact frozen-amount approval or rejection. Approval remains governed; rejection fails `budget_exceeded`. See [Durable budget authorization](#durable-budget-authorization). | `nodeId`, `spentMicrocents`, `limitMicrocents`, `gateId`, `allowanceQuote?` |
| `budget:estimate_committed` | A **conservative budget commitment** made durable ([ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §2): a provider may already have accepted or billed a call, but the response carried no trustworthy usage (a clean EOF with no terminal usage, a partial-stream failure, a cost-tracker failure), so the reservation is retained at its bounded estimate instead of being released — releasing it would reopen a strict cap against money that may already be owed. **An ESTIMATE, never realized spend**: it is deliberately its own `type` rather than a field on `cost:updated`, because folding it into actual-cost reporting would present an upper bound as an invoice. `cost:updated`, the per-model actual-cost attribution, and the `total_cost_microcents` totals all stay realized-only. **Dual-envelope** (`runId` on a run, `sessionId` on a session) — the governor is shared by workflows and resumable chat. **Durability lands per surface**: on a run it is a `run_events` row; on a session it is a durable session-budget write plus a streamed session event (it is not a `run_events` row there). A surface renders the amount as *estimated, possibly billed*, and — per §1 — also offers to release it. | `nodeId?` (the agent node; on a session turn the agent ref, as on `cost:updated`), `attemptNumber?` (1-based within-chain, as on `cost:updated`), `model`, `estimateMicrocents` (**positive**), `cumulativeConservativeMicrocents` |
| `run:timeout` | The run hit its `timeout_ms`. | `elapsedMs`, `timeoutMs` |

> **How a reader RESTORES the conservative total: sum `estimateMicrocents`, less any release. Never last-wins over `cumulativeConservativeMicrocents`.** That snapshot is a producer-side convenience for display and cross-checking (a refinement pins `cumulativeConservativeMicrocents >= estimateMicrocents`), not the restore source, for two independent reasons. **Order:** the engine assigns `sequenceNumber` *after* an `await` in `#emitDurable` and explicitly states that "concurrent events have no canonical order", so under a `fan_out` the lower `seq` can carry the higher cumulative — and restoring from the last one would hand already-owed money back to the cap as headroom, the exact bypass ADR-0074 closes. (`cost:updated` does use last-wins, but only because it is **streamed, never persisted**; the durable snapshot sibling `node:completed.cumulativeCostMicrocents` is folded with `Math.max` precisely for order-independence.) **Monotonicity:** `Math.max` over those snapshots *is* order-independent and would be correct today — each snapshot is read immediately after its own increment, so the largest is the true running total — but it stops being correct the moment §1's deliberate release DECREASES the total. A sum of signed deltas is correct in both worlds, so that is the rule. Until the reserved release event below is activated, the sum is unsigned and no release exists.

These four (and `run:paused` / `human_gate:paused`) are **non-terminal** — they signal a governance/suspension state, not the run's end. A run that cannot continue past a timeout or budget cap still closes with **exactly one** `run:failed` carrying `code: run_timeout` / `budget_exceeded`. The exactly-one-terminal-event invariant (`run:completed | run:failed | run:cancelled`) and its precedence are owned by [ADR-0036](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md).

**Reserved (declared, but emitted by no Phase-1 code):**

- **Loops** ([loops ADR, 0030+](../../decisions/README.md)): `iteration:started` / `iteration:completed`, and an optional `iterationIndex?` / `iterationTotal?` on node-level events. Reserved so the schema is future-proof without Phase-1 bloat.
- **Conservative-commitment release** ([ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §1): `budget:estimate_released`, carrying the same envelope plus `model`, `nodeId?`, `attemptNumber?`, `releasedMicrocents` and the post-release `cumulativeConservativeMicrocents` — i.e. the commit event's identity fields, not just the amount. `model` is load-bearing rather than symmetric: §4 commits to a **per-model** conservative attribution beside the owner-level aggregate (keyed the way `session_costs` is keyed), and without it a release can decrement the grand total but not say *which* model's bucket to decrement — so the aggregate and the breakdown would diverge the first time a user released anything. Cheap to settle here while it is still prose; a one-way door once it ships. §1 requires that a commitment be clearable by an explicit user decision — "what is forbidden is the system silently deciding the estimate was wrong" — and a release must be durable or it silently returns on the next resume. Reserved rather than emitted because Phase-1 has no surface for the decision yet; declaring it now is what makes the restore rule above ("sum, less any release") a settled contract instead of an open question. When it lands, the fold subtracts it and the sum becomes signed.
- **Steering** ([agent-sessions.md](../../architecture/agent-sessions.md)): `agent:directive_injected` (`mode: 'non_blocking' | 'blocking'`, **`directiveLength` — not the content**, so no secret/PII enters the stream), `agent:context_compacted`, `agent:context_cleared`. Security envelope: a directive applies **only** to a running or paused agent; completed nodes are immutable.

## Error-code taxonomy

`node:failed.error.code` and `run:failed.error.code` use the following closed `ErrorCode` enum. Read the event's `retryable` field separately.

`validation` · `context_overflow` · `content_filter` · `provider_auth` · `provider_rate_limit` · `provider_unavailable` · `tool_denied` · `tool_failed` · `tool_unavailable` · `budget_exceeded` · `effect_needs_attention` · `run_timeout` · `turn_limit` · `cancelled` · `sandbox_error` · `internal`

**`run_timeout` is carried by THREE distinct causes** — the workflow's `timeout_ms` cap, a `human_gate` node's authored `timeout_ms`, and (since [ADR-0085](../../decisions/0085-the-node-executor-owes-liveness-and-the-engine-enforces-it.md) §2) an `agent` node's authored `timeout_ms`. `error.nodeId` distinguishes them: absent for the run cap, present and naming the node for the other two. The code was not widened for the third, on ADR-0082 §9's reasoning — a closed taxonomy every surface switches on should not gain a member for a distinction the `nodeId` already carries.

[Error handling](../../standards/error-handling.md) defines the retry policy.
Neither `provider_rate_limit` nor `provider_unavailable` alone permits a
retry. For example, exhausted credit or uncertain delivery stops automatic
replay. Consumers must respect the observed [send outcome](../shared-core/llm-provider-seam.md#fallback-lives-outside-the-adapter)
and the engine's retry decision. A terminal failure does not ask a client
to dispatch the node again.

`tool_unavailable` is a required `ToolHost` capability arm (`fs`/`process`/`egress`/…) not being wired — a host/config gap, not the model's fault — so a surface names the missing capability + the tool actionably instead of an opaque `internal` (EA1, [ADR-0055](../../decisions/0055-cli-host-capability-seam-tool-environment-factory.md)); it is distinct from `tool_denied` (a policy/grant denial of a *present* capability). `content_filter` is a provider content-policy rejection (text or media generation) — a fatal cause distinct from `validation` (an authoring/shape error), so a surface shows the right reason; the `content_filter` `LlmErrorKind` maps here (1.AG, [ADR-0045](../../decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md) §6). `turn_limit` is the limit-family code for a **hard** agent/session turn/round cap (the exact knob is settled with `AgentSession`, 1.V) — and, since [ADR-0086](../../decisions/0086-absolute-admission-ceilings-on-authored-values.md) §4, for the **run-level dispatch cap** (500 `node:started` events in one run). The code was not widened for that second carrier, on the same ADR-0082 §9 reasoning `run_timeout` follows above: it is the same limit family, and the message names which cap tripped — distinct from `run_timeout`/`budget_exceeded` so a capped conversation surfaces its own cause rather than a silent stop; continuing past it is an explicit user action, never a retry. It is **not** the `[chat].max_messages` knob, which is a session-history **trim** threshold ([config-spec.md](config-spec.md)) — trimming continues the session and emits no error. `effect_needs_attention` is a durable EXTERNAL side effect whose outcome this process cannot establish, on a tool the engine may not safely retry ([ADR-0080](../../decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md); [effect-journal.md](../shared-core/effect-journal.md)) — fatal and deliberately **not** retryable, because retrying is the duplicate the effect journal exists to prevent. It is distinct from `tool_failed` (the call demonstrably did not happen) and from `internal` (an engine fault): here the effect may well have SUCCEEDED, and that ambiguity is the whole content of the code. Messages remain user-safe and secret-free.

## Forward-compatibility

This schema is **versioned by additive evolution**, not a version field. The following are always v1.0-legal and never a breaking change, provided consumers **ignore unknown `type`s and unknown fields** and treat an **absent optional field as omitted (not `null`)**:

- adding a **new optional field** to an existing event;
- adding a **new event `type`** (including activating any reserved type above).

Removing or repurposing an existing field/type is a breaking change and is not done within the contract.

**Where "ignore unknown `type`s" is actually enforced.** For a long time it was not: `RunEventSchema` is a `z.discriminatedUnion('type', …)`, so it *throws* on a type it does not know, and every stored row was parsed through it — one event written by a newer binary made an entire run unreadable to an older one. [ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §5 settles it at a single seam: `parseStoredRunEvent` ([run-event.ts](../../../packages/shared/src/run-event.ts)) is the read boundary, and it draws exactly one distinction — an **unknown `type`** is a newer writer, so the row is dropped; a **known `type` with an unparseable body** is corruption, so it still throws ([ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)'s durability-first posture). Every **write**-side parse stays strict, because a producer emitting an unknown type is a bug, not forward evolution. A new reader of stored events uses that function; it must never re-implement the rule or wrap a read in a `catch`.

**Where the promise does NOT apply: a REPLAY.** "Ignore unknown `type`s" is addressed to consumers that RENDER the stream. A caller that reconstructs authoritative state in order to *do* something — `checkpointer.ts` seeding `engine.resumeFromCheckpoint` — cannot safely ignore a row it does not understand: it has no way to know whether that row was a node terminal, an async job submission, a gate decision or a cost commitment, so tolerating the hole means re-running completed work or re-submitting an already-billed job, silently. [ADR-0075](../../decisions/0075-fail-closed-resume-on-an-unreadable-event-log.md) narrows ADR-0074 §5 accordingly: the replay read (`loadRunEventLogForReplay`) **refuses** when any row was skipped, and every display read stays tolerant. There is no session counterpart because no session resume reads a stored event log — a session's durable state is typed rows, not events.

**`cost:attempt_settled` is the first event to exercise that carve-out, and it is why ADR-0075 landed first.** Adding it is additive and v1.0-legal for every RENDERING consumer — an older `relavium logs` drops the row and shows the rest of the run. It is deliberately **not** additive for a REPLAY: an older binary resuming a log that contains it would re-run paid work against a cap missing the very charges the event exists to record, which is the failure that makes the fix self-defeating on a downgrade. The refusal is the correct behaviour, and the remedy is an upgrade. Read the two halves together before adding the next durable type — "adding a new event `type` is never a breaking change" is true of the stream and false of the resume.

**A new `ErrorCode` member is not additive for stored events.** `context_overflow` in a
persisted `node:failed` or `run:failed` is an unknown value inside a known event type to an
older binary. Its strict read rejects that row as corruption for display as well as replay;
unknown-type skipping does not apply. Upgrade the reader before opening such history. This
is the accepted ADR-0096 compatibility rule, also applicable to `effect_needs_attention`.

## Context-loaded, undo and cache-accounting events — MVP-5

**MVP-5 events.** Two new `session:*` events and two additive optional fields on `cost:updated`. Owned by
[ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md) (`session:context_loaded`),
[ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) (`session:undo_applied`) and
[ADR-0150](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md) (the cache fields). These events are
built by [unit 1](../../roadmap/phases/mvp-5/unit-1-request-foundation.md) (the cache fields and the region),
[unit 3](../../roadmap/phases/mvp-5/unit-3-instruction-files.md) (the instruction counts) and
[unit 6](../../roadmap/phases/mvp-5/unit-6-undo.md) (undo) of the [MVP-5 plan](../../roadmap/phases/mvp-5.md). The undo event is emitted after a completed interactive revert changes the workspace.
Consumers route by `type` and ignore event variants they do not recognise.

Both events are **lenient**: each is a plain object, an unknown field is stripped rather than refused, and a consumer with a `default` arm
ignores an unknown `type` ([Forward-compatibility](#forward-compatibility)). Both are **content-free**: no path, file name, digest or text, only
counts, so a consumer that logs events wholesale learns nothing a file or a note holds. Neither is a durable row and no session resume reads an
event log, so the replay carve-out under [Forward-compatibility](#forward-compatibility) does not apply. Both ride the session envelope
(`sessionId`, `timestamp`, `sequenceNumber`). The host that owns the work produces them through the session event sink; when each is emitted is
owned by the [agent-session spec](agent-session-spec.md#proposed-context-region-tail-observation-and-session-events--mvp-5). The CLI host emits `session:context_loaded` after `session:started` for a fresh chat. For a resumed chat,
the host waits for the surface's start callback so subscribe-only consumers, including `--json`, can read it.
A model reseat sends the counts from the held bundle. If the first applicable model changes how the
bundle fits, the host publishes the revised counts before invoking that request. These emissions
require the builder's `requestContext: 'chat'` choice. The `relavium agent run` builder uses `'none'`. The accepted [named-invocation design](agent-session-spec.md#named-invocation-data-mvp-6-step-3) keeps this choice and adds no context-loaded event for explicit inputs.
Consumers treat the event as optional.

| `type` | Meaning | Key payload fields |
| --- | --- | --- |
| `session:context_loaded` | The model-facing [context region](agent-session-spec.md#proposed-context-region-tail-observation-and-session-events--mvp-5) was rebuilt for this session: how much of each kind was loaded, cut, skipped or accepted, and how large it is. Emitted after a build, reload or change in the fitted region. | `instructions`, `rules`, `skills`, `notes`, `environment`, `totalTokens` |
| `session:undo_applied` | An `/undo` finished: how many files it considered and what it did to them. Once per completed undo that changed the filesystem. | `turn`, `files`, `restored`, `deleted`, `skipped` |

```ts
interface SessionContextLoadedEvent extends BaseSessionEvent {
  type: 'session:context_loaded';
  instructions: ContextSourceCounts;   // instruction files, the global file included
  rules: ContextSourceCounts;          // host-delivered rule files (same shape; proposed — OD-SSE1)
  skills: { catalog: number; tokens: number; omitted: number };
  notes: { global: number; project: number; tokens: number; inbox: number };
  environment: { tokens: number };
  totalTokens: number;
}

interface ContextSourceCounts {
  sources: number;       // sources whose text is in the region after the budget
  tokens: number;        // estimated tokens of those sources
  truncated: number;     // sources cut or left out by the budget
  skipped: number;       // discovered but not loaded (see below)
  autoAccepted: number;  // loaded under a low-risk silent acceptance, not an approval by the person
  consent: 'none' | 'ledger' | 'trust_flag' | 'declined';   // proposed — OD-SSE1
}

interface SessionUndoAppliedEvent extends BaseSessionEvent {
  type: 'session:undo_applied';
  turn: number;       // >= 1: the earliest turn reverted (the turn the person chose); later turns revert with it
  files: number;      // distinct files considered
  restored: number;   // a pre-image was written back (including a file the agent deleted)
  deleted: number;    // a file the agent created, removed because it still held what the agent wrote
  skipped: number;    // left alone: changed since, missing or unreadable
}
```

- **Types.** Every figure is a non-negative safe integer (`turn` at least 1). Token figures are **estimates** from the shared text estimator,
  counted once per source per session, not provider-billed counts.
- **`session:undo_applied`** carries `files` (the entries considered), `restored`, `deleted` and `skipped`; a removed folder adds to `deleted` and not to `files`, so the three outcome counts need not sum to `files` (ADR-0155), and a producer emits no event whose `restored`, `skipped` and file-`deleted` figures exceed `files`. `turn` uses the `/undo`
  turn numbering of [ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md).
- **`skipped` (context)** counts a source discovered but not loaded: consent declined or absent, unreadable, not a regular file, over the read
  cap, or an active item whose bytes no longer match the recorded digest. (The closed reasons are [instruction files](../cli/instruction-files.md)'s. A second path to
  one file is not a source of its own: it is dropped and noted as `also at <path>`, so it is not counted.)
- **`consent` (a closed set; `proposed — OD-SSE1`).** `none`: nothing was discovered, or instructions are off. `ledger`: every loaded source
  matched an entry of the consent ledger (an approval by the person, or a low-risk silent acceptance). `trust_flag`: loaded because the invocation
  carried `--trust-instructions`, with no ledger approval and no ledger write. `declined`: at least one discovered source was refused (the person
  declined, or a non-interactive run found no approved digest) and is counted in `skipped`. A value never names a path.
- **`notes.inbox`** is the number of proposals waiting, not notes in the region; `notes.global` and `notes.project` count the notes whose text
  or index line is in the region.
- **`totalTokens`** is the estimated size of the whole region as sent, wrappers and the active skills and rules included, so it can exceed the
  sum of the group figures (`proposed — OD-SSE2`).
- **Why counts and no names.** The person inspects names, sizes and diffs in `/context`; the event feeds a status line and a log without a
  content channel.

### `cost:updated`: cache tokens

Two additive optional fields on [`CostUpdatedEvent`](#selected-definitions) (the existing fields and their meaning do not change):

```ts
interface CostUpdatedEvent {
  // ...every existing field, unchanged...
  cacheReadTokens?: number;    // tokens this attempt read from the provider's prompt cache
  cacheWriteTokens?: number;   // tokens this attempt wrote to the cache
}
```

- **Optional and additive.** An older reader ignores them and an older producer omits them, like `priced`. A non-negative safe integer when
  present.
- **Present only on evidence.** A class is present only when the attempt's complete usage evidence carried it explicitly, an explicit `0`
  included. **Absent means "not reported", never zero**: no omitted field is evidence that its class equals zero
  ([the seam's usage rules](../shared-core/llm-provider-seam.md)).
- **Disjoint from `inputTokens`.** `inputTokens` stays **net** of cache, and net input, cache reads and cache writes are disjoint billing
  classes, so one attempt's prompt total is `inputTokens + cacheReadTokens + cacheWriteTokens` and its cache hit share is
  `cacheReadTokens / (that total)`. Real-provider hit rates are measured from these fields and never claimed from a design.
- **No second money path.** `costMicrocents` is priced by the seam's cost tracker from the catalog's per-class rates; these fields add
  observation only. The catalog's per-tier cache-write rates are fixed before any cache request is sent
  ([ADR-0150](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md)).
- **Both envelopes, one durable home.** The event is dual-envelope and the fields are populated wherever the producer holds complete usage
  evidence, on a run and on a session. The durable counterpart is two additive columns on `session_costs` (`cache_read_tokens`,
  `cache_write_tokens`; DDL in the [database schema](../shared-core/database-schema.md)), accumulated per model like the net token columns.
  Settled attempts now allow both counters for late receipts. Run cost tables remain unchanged. The migration that adds the two
  columns takes the **next free number at landing** (0024 for whichever of units 1, 2 and 5 lands first) and is never shared with another unit's
  migration.
- **No purpose field, no new column.** A side request made through a narrow engine entry (the reviewer call of
  [ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)) emits an ordinary `cost:updated`
  (the session's agent ref as `nodeId`, the model it ran on as `model`), so the stream's running total and the durable total stay equal. The
  event carries no purpose and no field is added: the host tags the call `purpose = 'reviewer'` in its own in-memory tally for `/cost`'s Reviewer
  line (which reads "this run" after a resume), and the spend stays inside the per-model rows
  ([ADR-0150](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md) §7).

### Open decisions of this section

Each is a proposal of the drafting pass, not a maintainer ruling.

| Id | Question | Proposal |
|---|---|---|
| OD-SSE1 | The `rules` group (the same shape as `instructions`) and the closed `consent` set (`none`, `ledger`, `trust_flag`, `declined`) | adopt; the set is the smallest that tells a consumer why a source did not load |
| OD-SSE2 | What `totalTokens` counts | the estimated size of the whole region as sent, wrappers and the active skills and rules included, so it can exceed the sum of the group figures |
| OD-SSE3 | Whether `cost:attempt_settled` and the run cost tables gain the cache fields | Adopted for the event as optional counters. The run cost tables retain their existing columns. |

### Pins the units must carry

1. Both new events parse with an unknown field stripped, reject a negative or non-integer figure and a `consent` outside the closed set, and
   are accepted by the combined run-or-session schema; both names are in `SESSION_EVENT_TYPES`; the persister's exhaustive switch names both.
2. **Content-free:** a canary string in an instruction file, a note, a skill name and a file path appears in neither serialised event.
3. `restored + skipped ≤ files` holds for every `session:undo_applied` a test can provoke (including an undo with an already-restored entry, a conflict, a created file,
   with a deleted file).
4. `cost:updated`: an event from before this change still parses; a scripted two-request session shows `cacheReadTokens` on the second request
   and none on a provider that reports none; an explicit `0` stays `0`, an unreported class stays absent.
5. A `relavium chat --json` run lists both new events and every existing one, and a consumer written against the old union (a `default` arm)
   keeps working.

## Transport notes

### Primary stream consumption (in-process)

An execution chooses `EventConsumption` once, before event production:
`'iterated'` (the compatibility default) or `'subscribe-only'`
([ADR-0087 §1 and its corrections](../../decisions/0087-consumed-streams-size-bounds-and-run-retention.md)).
`WorkflowEngine.start` and `resumeFromCheckpoint` accept `eventConsumption`; the choice is local
to that execution, not persisted workflow configuration or inherited resume authority.
`createSessionHandle` takes the mode after its existing capacity argument. Existing positional
arguments keep their meaning. A supplied capacity must be a positive safe
integer. If the workflow host clock repeatedly fails and even the terminal
event cannot be stamped, local delivery closes with an internal failure.
The terminal outcome remains uncertain. No synthetic time or durable
terminal is reported. A host constructing a standalone `AgentSession` wires the chosen
handle's `whenConsumersReady` through its `whenReady` dependency.

| Mode | Primary delivery and producer readiness |
| --- | --- |
| `iterated` | Every owed event is retained, including a terminal published before the first pull. Readiness waits below capacity even before that first pull. The producer must honour readiness; iteration eventually drains the buffer and observes closure. |
| `subscribe-only` | No primary events are buffered; depth and legacy `unpulledOverflow` are zero and readiness resolves immediately. Acquiring an iterator or calling `next()` refuses with `RunLoopInvariantError` / `invalid_consumer_mode`, even after closure. Passive subscribers remain live-only. |

The CLI workflow driver explicitly selects `iterated`; fresh, resumed and reseated chat/Home/agent
sessions explicitly select `subscribe-only`. Session subscribers attach before `start()` or the
next resumed turn: there is no transient session-event replay. A passive callback never certifies
primary consumption. Paused run departure without an iterated primary refuses `invalid_departure`;
actual terminal/fenced closure can still join host work. Construction-time terminal error and
durability observations remain available independently of primary buffering.

Readiness is advisory rather than a reserved emission permit. Concurrent ready producers and
finite synchronous lifecycle bursts can exceed capacity; the existing exact-capacity residual
in [deferred-tasks.md](../../roadmap/deferred-tasks.md) remains open. No event is dropped to hide
that residual, and subscribe-only iteration never pretends to be clean EOF.

### Phase 1 — local (in-process on every surface)

- **Desktop**: the engine runs in the WebView's JS runtime ([ADR-0018](../../decisions/0018-desktop-execution-and-rust-egress.md)), so run events are delivered **WebView-side** over the engine's in-process `RunEventBus` — they do **not** cross IPC as `RunEvent`s. The one Rust→WebView channel on the hot path is the delegated LLM egress's typed, backpressure-aware `Channel<StreamChunk>`: if the WebView consumer lags, the Rust sender awaits, throttling the egress without dropping chunks; the adapter folds those chunks into `agent:token` events on the WebView-side bus. See [ipc-contract.md](ipc-contract.md#run-events-are-webview-side).
- **CLI / VS Code**: the engine runs in-process; events are delivered via the engine's `RunEventBus` (a platform-free, in-house typed event bus — **not** Node's `node:events`; [ADR-0036](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md)) or the co-equal `RunHandle.events` async iterable.

### Phase 2 — cloud (HTTP SSE)

The cloud API exposes the same stream as Server-Sent Events. Reconnection uses `sequenceNumber` (and SSE `Last-Event-ID`) for gap detection and resync against durable run state. A singleton `SseManager` owns the `EventSource` lifecycle with exponential-backoff reconnect (500ms → 1s → 2s → 4s, cap 30s) and a `GET /runs/:id/state` resync on reconnect.

> **Legacy event-name note.** Earlier design drafts used dotted event names (`node.started`, `node.token`, `node.completed`, `node.error`, `run.complete`, `human_gate.pending`, `cost.update`) with a `{ type, nodeId, payload, seqNo }` envelope. The canonical contract going forward is the colon-namespaced `RunEvent` union above with `sequenceNumber`. New code targets the union; the dotted names are recorded here only to disambiguate older references.

## MVP-9 catalog and route provenance

[ADR-0188](../../decisions/0188-model-spend-uses-the-approved-route-and-records-its-basis.md)
keeps the price basis with the invocation. The public stream retains the existing
model and USD counters. Qualified route and session identities live in the
[ledger](../shared-core/database-schema.md#mvp-9-provider-catalog-and-spend-persistence).
A reader cannot derive native credit totals from a zero USD increment.
Use the receipt's unit and scale. Missing historical evidence remains unknown.

| Record | Meaning |
|---|---|
| `cost:usage_pending` | The invocation is durable before transport. `mediaSubmission: true` fences an independent generation until a confirmed handoff, completion or disposition. |
| `media_job:submitted` | New jobs preserve `units` and `acceptedCostMicrocents` for polling. Both and a reader bound to the original account are required for recovery. |
| `cost:updated` | `delegated: true` advances the parent total without relabelling its answer, turn token classes or model. |
| Budget pause and decision | Version 2 of the quote provenance binds scoped USD estimates to the reviewed route and its frozen price. |

An adopted catalog view is checked when the host resolves and admits work.
There is no public `session:catalog_changed` event. Catalog and provider
content cannot supply approval events. Raw credentials, price files and
provider response bodies stay outside the event stream.

### Composition ownership

[Admission version 3](../../decisions/0283-compose-authored-workflows-under-the-root-run.md)
keeps a separate sequence per run. Each child carries its immediate
`parentRunId` on lifecycle events. Match a gate decision to the run,
node and pending gate id. A child wait does not create a human gate.
For a quoted tree allowance, `limitingRunIds` identifies the one to
four distinct owners that require approval for this same dispatch.
An owner outside the path cannot spend it. An ordinary allowance
omits the list. Replay still requires the [durable assignment](../shared-core/database-schema.md#workflow-composition).

On a composed run, `run:paused.pendingChildRunIds` names parked direct
children. The aggregate can have zero human gates. Reopen the root
to reach those waits. Do not manufacture a gate id or replay a question
from a display event. After a terminal, a final usage disposition can
retire the exact outstanding v3 invocation once. It cannot reopen work.
