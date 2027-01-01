# Agent Session Specification

- **Status**: Stable
- **Validated by**: the `AgentSessionSchema` / `SessionMessageSchema` / `SessionContextSchema` Zod definitions in `@relavium/shared` — `SessionContextSchema` lands with the event union (1.L.0); `SessionMessageSchema` / `AgentSessionSchema` land with the agent-first sub-spine (1.V/1.X), as they reference the shared-owned `ContentPart`
- **Canonical home**: the runtime contract for an `AgentSession` — its lifecycle, message shape, context, and export-to-workflow contract
- **Related**: [workflow-yaml-spec.md](workflow-yaml-spec.md), [agent-yaml-spec.md](agent-yaml-spec.md), [config-spec.md](config-spec.md), [sse-event-schema.md](sse-event-schema.md) (the `session:*` event namespace), [../shared-core/llm-provider-seam.md](../shared-core/llm-provider-seam.md) (the `LlmMessage` runtime type this maps to), [../shared-core/built-in-tools.md](../shared-core/built-in-tools.md), [../shared-core/database-schema.md](../shared-core/database-schema.md) (the `agent_sessions` / `session_messages` tables), [../../architecture/agent-sessions.md](../../architecture/agent-sessions.md), [../../decisions/0024-agent-first-entry-point-agentsession.md](../../decisions/0024-agent-first-entry-point-agentsession.md), [../../decisions/0026-session-export-to-workflow.md](../../decisions/0026-session-export-to-workflow.md)

An **agent session** is an ongoing, multi-turn conversation between a user and a single agent. It is
Relavium's **agent-first entry point** — a first-class peer of a workflow run that **reuses the same
engine substrate** (the `AgentRunner`, the `ToolRegistry`, the `@relavium/llm` seam, and the event
bus) rather than a parallel implementation; see
[ADR-0024](../../decisions/0024-agent-first-entry-point-agentsession.md) for the decision and
[agent-sessions.md](../../architecture/agent-sessions.md) for how it is built. This document is the
**one canonical home** for the session *contract*; it **cites** the event schema, the DB schema, and
the seam rather than restating them.

> **Enforced source of truth.** The TypeScript shapes below are **illustrative**. The runtime-validated
> source of truth is the Zod schema set in `@relavium/shared`, from which the types are inferred
> ([ADR-0020](../../decisions/0020-zod-runtime-schema-library.md)). This document is the canonical
> human-readable contract; if the two diverge, this spec wins and the schema is corrected to it.

## What a session is (and is not)

- A session **binds one agent** (an `.agent.yaml`, [agent-yaml-spec.md](agent-yaml-spec.md)) for the whole
  conversation. There is **no mid-session agent switching**; multi-agent orchestration remains a *workflow*
  concern. The **model** and its memoized `fallback_chain`, by contrast, belong to the `AgentSession`
  **instance**: the CLI's mid-chat **reseat** (`/models`) resumes a *new* instance on the chosen model and
  rebuilds the chain for it — the session id is unchanged, the instance is not
  ([ADR-0059](../../decisions/0059-cli-mid-session-model-reseat.md); behaviour in
  [chat-session.md](../cli/chat-session.md#model-reseat-models)). Each instance still has exactly one model.
- A session is **multi-turn and stateful**: each user message produces an assistant turn that may
  include tool-call round-trips, exactly like a workflow `agent` node — the difference is the *entry
  point and lifetime*, not the execution.
- A session is **auto-persisted and resumable** (below); it is **not** a workflow run and does not
  appear in run history. It can be **exported** to a workflow ([export](#export-to-workflow)).

Request data handed to the controlled provider chain follows the
[seam's supported inert-data and ownership contract](../shared-core/llm-provider-seam.md#request-data-ownership).
The shared turn core captures before admission/money awaits and reuses its owned round through
pre-attempt hooks and dispatch, retaining live cancellation and creating fresh owned tool rounds.
The factory-measured first request can be reused by exact identity as described in the
[runner contract](../shared-core/agent-runner.md#pre-egress-injection-contract). Core reuse and Step 8's
session measurement, atomic compaction and overflow recovery have independent acceptance;
[final wave review](../../roadmap/phases/phase-2.6.5-core-reliability-remediation.md#w7-closing-register--2026-10-10) is accepted separately.

## Lifecycle

Hosts select primary delivery when constructing the session handle, following the
[stream consumption contract](sse-event-schema.md#primary-stream-consumption-in-process).
The CLI attaches live subscribers before production; standalone iterated hosts must drain the
primary stream and wire its readiness to the session. Session cancellation closes delivery
without inventing a replayable transient event log.

```mermaid
stateDiagram-v2
    [*] --> Idle: start(agentRef, context)
    Idle --> Streaming: sendMessage(text)
    Streaming --> Streaming: tool-call round-trip
    Streaming --> Idle: assistant turn complete
    Streaming --> Idle: abort (Esc) — turn ends, session lives (ADR-0057)
    Idle --> Idle: setTurnPolicy (reseat-less mode change, ADR-0057)
    Streaming --> Streaming: setTurnPolicy (stored; no effect this turn, applies next, ADR-0057)
    Idle --> Idle: resume (reload from history.db)
    Idle --> [*]: cancel / end
    Idle --> Exported: export → .relavium.yaml
```

| Operation | Meaning |
| --- | --- |
| **start** | Open a session for an `agentRef` with an initial [`SessionContext`](#session-context). Allocates a `sessionId` and persists the session row. |
| **sendMessage** | Append the pending user to the **working transcript**, run one assistant turn through the shared turn core (streaming + tool-call loop), and retain the final assistant **text** on success. The host atomically persists the completed turn's [durable messages](#session-messages), including content-free tool structure and an explicit terminal even for empty final text. Working context excludes tool pairs; carrying them to a later request is deferred ([ADR-0095](../../decisions/0095-what-an-agent-session-remembers-across-turns.md) §2). The request instead carries bounded, content-free [receipts](#content-free-action-receipts--adr-0128) of earlier completed turns' recorded calls and outcomes ([ADR-0128](../../decisions/0128-content-free-tool-receipts-ground-later-chat-turns.md)). |
| **setTurnPolicy** | Set/clear the **reseat-less mode policy** (ADR-0057) — the advertise-filter + the interactive approval hook — on the **same** session instance (no reseat, no tool-context loss). Snapshotted at each turn start, so a change applies on the **next** turn. The ask / plan / accept-edits / auto enum lives in the host; this is its mode-agnostic engine projection. Callable in any state, including mid-turn; **inert once cancelled** (a cancelled session runs no further turn, so the policy is never read again). |
| **abort** | **Mid-turn abort** (ADR-0057 EA7): end the *in-flight turn* via its `AbortSignal` but **keep the session alive** — settle **one** `session:turn_completed{stopReason:'aborted'}` (no error), and return to `idle`. A turn the provider had already **accepted** (it returned at least one stream chunk) is **retained** as an interrupted turn ([ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md): the event carries `interruption: { reason: 'aborted' }`); an abort before the provider returned anything rolls its pending user message back (see [Interrupted turns](#interrupted-turns--adr-0119), *Not retained*). **Distinct from `cancel`** (which is terminal): no `session:cancelled`, no new status. No-op when no turn is in flight; a concurrent `cancel` wins. A **late** abort that lands after the turn already resolved is **also a no-op** — that turn completes normally and its reply is **kept** (`abort` interrupts an in-flight turn only, never discards a finished one). |
| **cancel** | Abort the in-flight turn via `AbortSignal` **and end the session** (the terminal `session:cancelled`); the session stays resumable from its persisted transcript. |
| **runUserCommand** | Run a **USER-invoked `!`-shell command** (2.5.D, [ADR-0061](../../decisions/0061-cli-input-layer-file-injection-and-shell-escape.md)) — the additive method that routes a shell escape through the **one** `run_command` dispatch boundary, **reusing the same dispatch-context construction as a turn** (`toolPolicy` allowlist, `fsScope`, `gateApproved:false`, the mode-aware `confirmAction`): the allowlist is judged first (with no approval regime a miss is `denied{allowlist}`; under the chat's regime a miss reaches the mode-aware `confirmAction` as a request instead, [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1) → `spawn`/`shell:false`. The caller pre-tokenizes the line into `command` + `args` (no shell expansion); the user grant of `run_command` is scoped to this one-off dispatch and never reaches the model. Returns a classified `UserCommandOutcome` (`ran` \| `denied{allowlist}` \| `failed` \| `cancelled`) — no raw error escapes. Callable only when **started + idle** (a `!` never races a turn); leaves the session idle. |
| **resume** | Reload a persisted session (messages + context) and continue. |
| **compact** | Summarise the older working context, retain the latest complete exchange and append a durable boundary marker. Callable only when started and idle; returns a typed `CompactionResult`. Memory-policy refusal precedes no-op detection, provider planning, events and egress. |
| **trimHistory** | Keep a suffix under a message-unit bound, starting at a user boundary; append a marker without an LLM call. Callable only when started and idle; returns a typed `TrimResult`. Memory-policy refusal precedes bound/no-op checks and mutation. |
| **export** | Serialize the session to a `.relavium.yaml` scaffold ([export](#export-to-workflow)). |

The turn loop, tool dispatch, streaming, and fallback are the **same** code paths a workflow `agent`
node uses: the session is a thin wrapper over the **correlation-agnostic turn core** — the `runAgentTurn`
path the `AgentRunner` (1.O) also wraps for a workflow node — managing conversation state and context.
*(1.V drives that turn core directly; it does **not** route through the run-only `NodeExecutor` the
`AgentRunner` exposes. "Same `AgentRunner` path" means the shared turn-core execution, not the
`NodeExecutor` surface.)* The lifecycle emits the `session:*` event namespace — defined, with the run
namespace, in [sse-event-schema.md](sse-event-schema.md#session-event-namespace) (this spec does not
enumerate event names). 1.V keeps the conversation **in-memory** (the in-flight `LlmMessage`/`ContentPart`
form) and emits session events through an injected sink; wiring that sink onto the shared `RunEventBus`
(per-session `sequenceNumber` + gap/resync) is **1.W**, and the durable [`SessionMessage`](#session-messages)
schema + persistence is **1.X**.

### Request projection and history operations

The authored [`memory` contract](agent-yaml-spec.md#conversational-memory) selects one request
projection, also used by the session's context estimate. It applies to fresh, resumed and model-reseated
instances. Selection and summary placement happen before same-role folding; generated summaries
remain untrusted user-role data and cannot change the authored system prompt. Each request owns
its message/content arrays and text parts, so request consumers cannot mutate the working transcript.

`AgentSession.memoryPolicy` returns the copied, frozen policy. `automaticCompactionAllowed` exposes
its resolved permission independently of whether a trigger or budget permits a call. `compactionRefusal`
and `trimRefusal` expose the same `MemoryPolicyRefusal` that the operations return:
`{ kind: 'policy_refused', memory: 'none' | 'window', message: string }`. The message is a fixed,
secret-free explanation. Lifecycle misuse still throws `SessionStateError` before a policy outcome.
Hosts use these getters before progress or bound validation; the engine remains the authority.

`reconstructSessionState(record, messages)` returns a text-only, unfolded `SessionResumeState`.
Alongside its messages, costs and turn counter, it supplies required `completedTurnSpans`: ordered,
non-overlapping `{ start, end, receipts, interruption? }` indices into that message array, with exclusive `end`. Each
span starts with a user and contains either that user alone for an empty final or for a retained interrupted turn (whose span
then carries the `interruption` and must be exactly one message long), or the user plus its final assistant text.
Structural durable rows are excluded. Legacy text remains outside spans rather than
being invented into a completed turn. The current pending user is tracked separately during a send.
Build resume state with this helper; `AgentSession.resume` validates span bounds, roles and text-only
parts before host cost callbacks, refuses invalid metadata with `SessionStateError` code
`invalid_resume_state`, and copies the admitted state. A compact/trim rebases surviving whole spans;
a turn that ends in a session-ending cancel, an unclassified throw, an observer fault or a refusal before any content
creates none, while a retained interrupted turn (below) creates a one-message span.

### Content-free action receipts — ADR-0128

**Accepted 2026-11-15 ([ADR-0128](../../decisions/0128-content-free-tool-receipts-ground-later-chat-turns.md));
implementation status is recorded at the end of this section.** A session request
carries bounded, content-free *receipts* of earlier completed turns' recorded
tool calls beside those turns' text. Receipts are a projection of the durable
structure [ADR-0095](../../decisions/0095-what-an-agent-session-remembers-across-turns.md) §1
already stores. They are not carried tool content: no argument, result, path,
stored id or byte size survives into the request, and no tool-protocol message
is fabricated. (One bounded exception, [ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md):
the record of a successful `ask_user` call also carries the question and the person's answer —
see *Question notes* below. It is conversation, not tool output.) CR-70's raw-content carrying remains separately deferred. The
acceptance cases live in the ADR and are not restated here.

- **Source and identity.** A completed turn's receipt records come from exactly
  three sources: the typed `SessionToolHistoryEntry[]` the turn returns on
  successful completion (the `toolHistory` field, already Zod-parsed and
  content-free but for the `ask_user` question record, ADR-0133; never `agent:tool_call`/`agent:tool_result` events, summaries or
  any other payload), the same typed list carried on the failed `session:turn_completed` of a **retained interrupted
  turn** (ADR-0119), or the durable turn's structural row pairs on resume/reseat. A record is one adjacent `assistant(tool_call)` + `tool(tool_result)`
  pair whose engine-form ids match. Pairing and uniqueness are validated **within
  one completed turn's inspected rows only**; an id is never used across turns and
  is never rendered, so a session-wide uniqueness property is neither needed nor
  claimed. This is structural validation, not authenticated proof of historical
  execution or registry membership: a modified store can forge a syntactically
  valid pair, so restored evidence is labelled an unverified local record. Do not
  infer receipts from assistant prose. A turn whose inspected rows are
  malformed (unpaired, mismatched or duplicate ids) yields **no receipts for that
  turn and is marked incomplete**; derivation never fails a resume and never emits
  a partial or guessed pair. Metadata that a host *supplies* to
  `AgentSession.resume` is a programming contract and is refused through the
  existing `invalid_resume_state` path when it violates the caps below.
- **Safe labels.** Only exact built-in tool ids from the code-owned catalog may
  be emitted as names. Every other historical/custom/MCP-discovered name becomes
  the fixed label `other_tool`, regardless of syntactic validity or current
  discovery. A call to the built-in `mcp_call` renders as `mcp_call`; a
  discovered external tool is indistinguishable from any other unlisted tool. This
  substitution makes no registry-membership assertion, including for a forged
  built-in name. Never echo a rejected name in a diagnostic. The stored name,
  id and outcome are classified at the reconstruction boundary into a closed
  record type (`label` is a built-in id or `other_tool`; `outcome` is the
  four-value enum) and the original strings are discarded there, so no free-form
  store- or model-chosen text can reach request text. Call ids serve only
  bounded internal pairing; render a per-turn ordinal instead.
- **Excluded data.** No stored ids, arguments, paths/targets, results, byte sizes, media,
  reasoning, signatures, native metadata or error bodies enter receipt notes.
  Receipt state is auxiliary to `messages` and never creates durable rows,
  export fields, events or a raw-content archive.
- **Outcome vocabulary.** The four durable values are rendered verbatim, never
  merged, and each states what it does *not* establish. Rendering is an
  exhaustive switch over the schema enum, so a future fifth value fails to
  compile rather than being silently folded into another.

  | Stored outcome | Rendered | It records | It does not establish |
  | --- | --- | --- | --- |
  | `ok` | `ok` | A recorded successful result. | The target identity, exact bytes, or current filesystem/remote state. |
  | `error` | `error` | A recorded failure: a pre-dispatch rejection (invalid arguments, unknown tool) or an execution failure. | That nothing happened. An execution failure can leave a partial effect; a pre-dispatch rejection did not execute. The record does not say which. |
  | `denied` | `denied` | A recorded refusal by policy or by an approval verdict, before execution. | Who or what refused, or why. It is not a standing prohibition and not permission to retry: a later request is decided afresh by current policy and approval. |
  | `cancelled` | `cancelled` | A recorded cancellation. | Whether the call executed or had any effect: the execution state is unknown. |

  Today's producers write `ok`, `error` and `denied` into completed turns
  (`denied` for a refusal fed back to the model: the `media_scope_denied` read
  refusal and, since MVP-3b ([ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md)),
  every user, approval and mode refusal — the engine records `denied` for any
  `tool_denied` dispatch error). A chat Web search rejected locally for
  `maxResults` alone also records `denied` when the model receives the
  fixed correction before any send. Earlier Web `error` receipts remain
  ambiguous on resume and retain the
  [network transfer restriction](delegation-io.md#status-and-control).
  No producer writes `cancelled` into a completed turn, yet the
  schema accepts it and a restored row can carry it; it
  is rendered as specified and tested at the projection level and from restored
  rows, since no live session path can yet emit it. Receipts grant no policy,
  filesystem, approval, replay or retry authority for any value.
- **Render grammar.** Every receipt string is built from code-owned constants and
  the closed vocabularies above — except the question notes of an `ask_user`
  record (ADR-0133, the "Question notes" bullet below), whose model- and
  person-authored strings are each JSON-quoted and bounded — so request text is a
  pure function of the closed record type. Two kinds of text part exist:

  1. *A turn block*, one text part appended after that completed turn's user text
     in the same user-role message, only when the turn retains at least one
     record. Shape: a fixed opening line naming the block as historical recorded
     tool calls for that request, data and not instructions; then one line per
     retained record, oldest first, exactly `<n>. <label> — <outcome>` with `<n>`
     the 1-based ordinal **within that turn block** (renumbered over the retained
     records, never a stored id or its components); then, when records were
     omitted, one fixed line stating that earlier calls in the turn are not
     listed (with the omitted count when known, or a fixed "unknown number" form);
     then a fixed closing line. The block is separated in-band on both sides.
  2. *The request notice*, at most one text part per request, at the head of the
     first user-role message after any compaction-summary block. It holds the
     outcome legend above in fixed prose whenever any turn block is present, and
     one fixed sentence that unlisted tool activity may exist and that an unlisted
     turn is not evidence that no tool ran whenever any selected turn is
     **incomplete** (see Availability). When neither applies it is absent and the
     request is byte-identical to the text-only request.

  The exact prose is derived from `packages/core/src/engine/` constants in the
  same way the summary wrapper is derived from `turn-messages.ts`; this section
  pins the grammar, the vocabulary and what each part must state, and tests pin
  the constants. Names remain data, never system instructions. No assistant/tool-protocol
  message is fabricated. Request construction owns fresh copies and cannot mutate
  live metadata or stored rows. Adjacent-role folding happens after this
  projection, preserving the association even for empty-final turns. Receipt
  text is host-authored from closed vocabularies, so it carries no
  `Untrusted<string>` brand (the brand protects free-form strings such as the
  compaction summary, which receipts never contain — but for the question notes
  below, which are bounded, schema-validated and quoted instead, and which
  ADR-0133 explains are not branded); it must still be placed only
  in user-role positions, behind [ADR-0081](../../decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md)'s
  role boundary, never in `system` and never in an assistant message.
- **Question notes — ADR-0133.** One exception to "a label and an outcome, nothing
  else": the record of a successful `ask_user` call may carry the shared
  `SessionAskRecord` — the questions the person was shown and their answers
  (the field list is in [built-in-tools.md](../shared-core/built-in-tools.md#ask-the-user--mvp-3d)).
  It is validated against the strict schema when a record is built (live, derived
  from rows, or host-supplied), kept only on a successful `ask_user` record, and
  rendered **under** that record's line, one indented line per question, with
  **every string JSON-quoted** so a quote, a backslash or a look-alike of the
  block's own punctuation stays inside its quotes and no string can start a line:

  ```
  1. ask_user — ok
     answered: "Scope" — "Which module?" → chose "alpha"; own text "keep the API stable"
     skipped: "Scope"                              (a skipped call: the headers only, never a question text)
  ```

  A successful `ask_user` record without a note reads
  `<n>. ask_user — ok (no question text kept)`; a failed or cancelled one gets
  nothing added. Bounds, applied identically to the live source, derivation from
  rows and admission: one call's note at most **1,280 bytes** (questions that do
  not fit are replaced by one `[N more questions not listed]` line; a note whose
  first question does not fit is not shown), the person's own text clipped to
  **160 code points** with `…` in the note (the stored record keeps up to 500),
  and one turn's notes at most **2,560 bytes** together, spent newest first — the
  first note that does not fit, and every older one in the turn, is dropped. A
  host-supplied note over its budget is refused, never trimmed. Notes count
  toward the per-turn and total byte caps, so retention evicts a note-heavy block
  by the same newest-first rule, and the summariser sees the same text. The
  request notice gains one fixed sentence, present whenever a selected turn lists
  a note, saying that the questions are the **assistant's** words (they now ride a
  user-role message), that an answer is what the person said at that time, and
  that neither is a new request. The question text is model-authored: it is
  bounded and plain-text-only at ingestion, quoted here, and framed as
  historical data, which is the whole mitigation for a poisoned question (the
  person saw the card when it was asked).
- **Selection.** First apply the existing memory policy: `none` includes no
  prior receipts, turn blocks or request notice; `window` includes only its
  selected turns and evaluates incompleteness over those turns only;
  omitted/`summary` follows retained history. No receipt creates a new completed
  turn or changes `/trim` message units, counters or durable boundary mapping.
- **Retention and bounds.** One ordered rule applies identically to a live
  session, to resume and to reseat. It is a pure function of the ordered
  completed-turn evidence, never of the order in which that evidence arrived,
  so every route to the same history retains the same records. Normal overflow is
  eviction, never an error.

  1. *Inspection* (derivation from durable rows only): walk turns **newest first**
     and, inside a turn, record pairs newest first, inspecting at most 256 parts
     per turn and 4,096 parts per operation, always at whole-record boundaries.
     Uninspected detail is unknown: that turn is marked incomplete. Never scan
     past the budget to count.
  2. *Per turn*: retain at most the newest 32 records and 5,120 UTF-8 bytes
     (4,096 before [ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md)
     added question notes), counting wrappers, notes and omission line; older
     records of the turn are omitted whole, in order, never partially truncated.
  3. *Across turns*: walk turns newest first and retain each turn's block whole
     while the running total stays within **128 records and 16,384 UTF-8 bytes**
     after reserving the request notice's fixed bytes. The first block that does
     not fit, and every older block, is omitted. Do not skip a large block to keep
     a smaller older one. There is **no separate cap on the number of turns**:
     only turns with at least one retained record cost anything, so the record
     cap alone bounds turn blocks. A turn that loses its record or its block to
     steps 2-3 is marked incomplete.

  The retained payload is bounded by step 3 in a live session as well (oldest
  block evicted when a new turn would exceed it); because eviction always removes
  the oldest retained block, the live result equals the newest-first result of
  step 3 over the same history. Beside the payload, each already-retained
  completed-turn span carries O(1) availability metadata. Check array and string
  lengths before copying, byte counting or uniqueness work; never reuse an
  unbounded history-array parse for this metadata. Use saturated counts with an
  explicit unknown state, never unchecked arithmetic. Derivation and projection
  are synchronous over these fixed caps and need no internal cancellation
  points; an operation that publishes receipt state observes its own existing
  cancellation immediately before its atomic installation. This bounds added receipt processing,
  not the existing whole-history load. All wrappers and notices count toward
  request admission and token measurement.
  Supplied auxiliary state is admitted only if it already satisfies steps 2-3
  (at most 128 records and 16,384 bytes in total, at most 32 records per turn);
  a host that derives it through this section's helper cannot exceed them.
  Typical reach is stated in the ADR; the cap that binds first depends on turn
  shape and is a measured property, not a promise.
- **Availability.** A turn is **incomplete** when any of its evidence may be
  missing: omitted or evicted by retention, uninspected, malformed, or
  *ambiguous*. A live turn that observed no tool call is known empty and is not
  incomplete. After resume/reseat, zero durable tool rows cannot distinguish a
  no-call turn from legacy missing structure because there is no completeness
  marker, so such a turn is ambiguous, hence incomplete; add no migration or
  marker to infer otherwise. Missing, evicted or uninspected evidence never
  means no call occurred. Incompleteness is disclosed **only** by the single
  request notice, never by a per-turn line, so a plain-chat history costs one
  fixed notice (and none in a live session, where every turn is observed).
  Live/restore parity applies to the retained records and to conservative
  meaning, not to exact knowledge of empty turns or exact omitted counts.
- **Compaction and trimming.** Feed the same bounded observations for the
  foldable turns into measured summarizer input. Current request construction
  alone is insufficient. Keep exact receipts only for surviving whole turns,
  rebased with their spans after an atomic successful compaction/trim. Failed or
  cancelled compaction keeps the original metadata. A generated summary can
  report earlier actions but remains lossy, untrusted text; it is not an exact
  receipt. Every summarizer pass measures its actual notes and keeps the current
  four-pass/all-or-nothing bounds and irreducible kept-turn floor.
  Preserve whole receipt records through the summarizer's oversized-message
  handling. A message's receipts are rendered beside its text and are never
  flattened into the text that head/tail truncation clips. If a message still
  does not fit with an empty text and its receipts, those receipts are dropped
  whole (disclosed by the notice, since the dropped state is incomplete) before
  the existing does-not-fit failure is reported. Never turn a clipped
  label/ordinal/outcome into a new record.
- **Lifecycle.** Publish receipt metadata only with the existing successful
  completed-turn installation; observer/durability failure rolls back its
  installation with the text. A process restart rebuilds only existing durable
  structural evidence; a model reseat follows the same reconstruction. This
  introduces no live raw-content handoff. Since ADR-0119 (MVP-3c) an engaged turn that
  ended by abort, a fatal denial or another classified error keeps its recorded calls
  and a fixed interruption note; the cases listed under *Not retained* in
  [Interrupted turns](#interrupted-turns--adr-0119) (a session-ending cancel, a crash, an unclassified throw, an observer
  or host fault, an unrecordable call, a turn before any provider content) still create no receipt even when a tool ran
  (the user-facing disclosure is
  [ADR-0098](../../decisions/0098-a-session-effect-row-holds-no-result-and-never-replays.md)
  invariant 4); [ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md)
  (Accepted 2026-11-16, MVP-3c) owns that gap — see
  [Interrupted turns](#interrupted-turns--adr-0119). Current cancellation, financial
  acknowledgement and session non-replay rules hold.

Measure the added request bytes/tokens and local cost against an otherwise
identical text-only baseline, including a plain-chat history with no tool calls
(live: no added bytes; restored: the one fixed notice). Do not treat synthetic
provider timings as a measurement of a real hosted model.

**Implementation status (2026-11-15):** implemented on `development` as one step
(the pure projection, live collection, resume/reseat derivation, request and
summariser integration, and the reseat notice). The independent review rounds,
the separate security sitting and the measured request-size results the ADR
requires are still owed; no merge or publication is claimed. Measured: the legend
is 409 bytes and the gap sentence 109 bytes; a block is 148 bytes for one record
and 791 for 32 (worst case 1,232, so the 4,096-byte per-turn cap could not bind; with ADR-0133's question notes the by-construction worst is under 4,300 bytes, hence 5,120);
the 128-record cap binds first from about two calls per turn (105 turns of
evidence at one call per turn — 107 before ADR-0133 reserved 274 more bytes for the fixed notice in every session — and 32 at four); projection and retention cost under
0.1 ms per 1,000 turns and derivation about 1 ms. See the ADR's implementation
note.

### Interrupted turns — ADR-0119

**Status: implemented on `development` (MVP-3c, 2026-11-16); D64 rounds 1–4 are done and the final gate run passed (see the phase register); the maintainer's acceptance is owed.**
A session-ending cancel, a crash and an unclassified throw are still rolled back and forgotten (below).
[ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md) owns the decision; this
section owns the contract.

**What is retained.** A turn the session accepted, in which a provider engaged and returned content (engagement is the predicate that counts a turn
against the hard cap), that ended by the turn-level abort or a classified error. The engine says so on the event:
`session:turn_completed.interruption = { reason, code? }`, together with the additive `toolHistory`. The
persister writes the interruption row **iff** the event carries `interruption`.
[Live tool stop observations](sse-event-schema.md#session-event-namespace)
are independent of this retention decision and never become receipts.

| Terminal event | `reason` | `code` |
|---|---|---|
| `stopReason: 'aborted'`, no error | `aborted` | absent |
| `error.code = tool_denied` | `denied` | absent |
| `error.code = turn_limit` from a within-turn limit (the tool-round limit or its checkpoint "stop", the tool-calls-per-response and media-attachment ceilings) | `turn_limit` | absent |
| any other classified error | `failed` | the `ErrorCode` literal |

Not retained, today's rollback stays: session-ending cancellation (`session:cancelled`), process death, an
unclassified throw, a refusal before the message was accepted (including the **session hard cap**, whose
`turn_limit` is raised before acceptance — see [Hard turn cap](#hard-turn-cap)), a turn in which no provider
engaged, a non-streaming (media-out) turn — it has no chunk stream, so it is never retained — a turn that ended **before the provider returned any content** — a refusal under any error code
(`context_overflow`, `content_filter`, `validation`, a token-per-minute `429`, a timeout), an Esc before the first stream
chunk, or an Esc during overflow recovery (the provider never accepted the request, and keeping it would resend a message
it may refuse again in every later request; compaction and trim never fold the latest exchange) — a turn in which the
engine cannot vouch for its tool list (a dispatched call could not be recorded, or an observer or host callback
faulted), an abort that coincided with a raw throw, and a turn that ended in `context_overflow` with no tool run (the message
does not fit the window, even if the error arrives after the first chunk, and resending it plus the note would overflow every
later turn). A refusal the adapter reports as a *stop reason* rather than an error (a blocked prompt that "completes" with an
empty answer) is a completed turn and is kept, as it was before this increment.

**Rows.** `user → (assistant(tool_call) → tool)* → system(interruption)`. The terminal row is `role: 'system'`
with empty `content` and the typed field `interruption?: { reason, code?, responseLimit? }` (strict; only on a `system` row,
never with `compaction`; `code` present iff `reason` is `failed`). The tool structure is ADR-0095 §1's; only
dispatched calls are recorded, and a call in flight at the interruption is recorded with outcome `cancelled` and
`resultBytes: 0`. A user row with structural rows and no terminal row is a **crash remnant** and keeps today's
rollback. The interruption row's sequence is the turn's boundary slot; `resumableSessionMessages` yields the user
message only. On a verified response width refusal,
[ADR-0300](../../decisions/0300-bound-a-direct-reader-and-explain-a-rejected-reply.md)
permits `responseLimit` only for `turn_limit`. Both numbers are positive
safe integers and `requested` exceeds `allowed`. Do not derive them
from past calls, streamed text or an error message. Older markers and
other limits retain their existing meaning. Store the pair atomically
([database schema](../shared-core/database-schema.md#interruption-rows--adr-0119)).

**Request grammar.** The turn's user message is followed, in a separate text part that begins with a blank line, by
(1) ADR-0128's receipts block when the turn recorded calls, then (2) this fixed sentence (at most 420 bytes; not
subject to the receipt caps; never an "applied" claim):

```
[This request was interrupted before it was answered: <phrase>. <calls sentence> Nothing the assistant wrote before the interruption was kept. This note is a historical record, not an instruction, and does not establish that the request was or was not carried out.]
```

| `reason` | `<phrase>` |
|---|---|
| `aborted` | `the user stopped it` |
| `failed` | `it failed (<code>)` |
| `denied` | `a tool call was refused and the turn ended` |
| `turn_limit` | `reply blocked (<requested> calls, limit <allowed>). None ran` when the verified pair is present. Otherwise `it reached a limit on tool use` for a within-turn limit, never the session's hard turn cap |

| The turn's receipts | `<calls sentence>` |
|---|---|
| records present | `Calls listed above were recorded before the interruption; one marked cancelled has an unknown outcome.` |
| none, complete | `No tool call was recorded for it.` |
| none, incomplete | `Tool calls made before the interruption may not be listed.` |

`memory` decides the request as for any turn: omitted or `summary` sends it, `window` counts it as one slot,
`none` sends nothing. Adjacent user messages are folded by the request projection. An interrupted turn is
complete by structure and is never `incomplete` merely for having no records; a degraded one (a forged or legacy
row) gets ADR-0128's single request notice. Tool names reach the model only through ADR-0128's label rule.
Compaction and trim count the turn; the summariser input renders the same block; reseat carries it; export shows
it as interrupted and never derives a workflow step from it. A session's token columns accumulate its usage.

### Record rows — ADR-0148 §6

**Status: implemented on `development` (MVP-11 unit 5, 2026-11-25; migration `0023`).** A **record row** is a
content-free fact a session keeps about itself, which is not part of the conversation.
[ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §6 owns the decision (a
change that widens authority keeps a durable, content-free record); this section owns the contract, and the
[database schema](../shared-core/database-schema.md#record-rows--adr-0148-6) owns the columns.

```ts
type SessionRecord =                                          // @relavium/shared SessionRecordSchema (packages/shared/src/session.ts)
  | { kind: 'mode_change'; from: ChatMode; to: ChatMode }     // from !== to; ChatMode = 'ask' | 'plan' | 'accept-edits' | 'auto'
  | { kind: 'cost_release'; microcents: number };            // a non-negative safe integer
```

The schema is strict at every level: an unknown kind or an extra field is refused, never stripped.

- **Rows.** The row is `role: 'system'` with empty `content` and the typed `record` field. It is never together
  with `compaction` or `interruption`, and a `mode_change` names two different modes. The store refuses a row that
  breaks these rules at its boundary, and the database refuses it again.
  **Where `from !== to` is enforced** (noted 2026-11-28, PR #103 review): `SessionRecordSchema` on its own accepts two equal
  modes; the rule lives in `SessionMessageSchema`'s refinement (the row) and in the database `CHECK`, so a caller that parses a
  bare record must apply it itself.
- **`mode_change`.** The effective chat mode of a live, interactive session changed from `from` to `to`. Every
  effective change is recorded, so the record of a mode has its end as well as its start; a non-interactive or
  `--json` session always runs in `ask` and records nothing. A **widening** change is applied only if its row
  landed (the record is written first; a record that cannot be written refuses the change, and does not latch the
  session's egress). A **narrowing** change always applies, and its record is best effort.
- **`cost_release`.** The person released the session's held conservative estimates
  ([ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §1). `microcents` is the durable
  amount the release cleared, read and written inside the release's own transaction, and only when that amount is
  above zero: a release is never without its record, and a release of nothing records nothing.
- **A record row is not a message and not a boundary.** It takes the session's next `sequenceNumber`, and the one
  structural history projection treats a system row that is not an interruption as inert, so resume, reseat,
  compaction and trim map their boundaries as they would without it. It is **never drawn** in the transcript and
  **never sent to a model**; it is read back only through the session store.
- **Export drops it.** `sessionToWorkflow` leaves record rows out of the exported transcript
  (`packages/core/src/export/serializer.ts`): a workflow file is meant to be committed and shared, so a person's
  mode history and a money figure stay in `history.db`.
- **An older binary** does not name the record columns in its explicit column list, so it reads a record row as an
  inert `system` row.

### Measured compaction and one-shot recovery

Automatic work is permitted by the resolved memory policy, independently of funding. Pre-send
and after-turn triggers measure the actual next owned request (system, projected history, tools,
kept exchange and pending user), using the first attemptable entry's authoritative window and
shared output reservation. Billed input/cache/tool-round usage does not drive the trigger.
Unknown/custom windows and providers managing their own context skip automatic work. A trigger
compares input with `compactThreshold × window`, and input plus output reservation with the full
window. The irreducible kept exchange/pending user, tools, system and maximum summary wrapper
are compared with the full window; if they cannot fit, pre-send compaction is skipped and that
turn cannot start another recovery cycle. A failed/skipped pre-send operation sends the original
owned request. Budget refusal or cancellation sends no main request and settles the active turn.
`SessionDeps.afterTurnCompaction: false` disables only unused after-turn work; the CLI one-shot
uses it while retaining explicit summary permission at active entry points.

One inner operation shares the active turn's signal; idle `compact()` owns its own controller.
It greedily folds older whole messages through at most four budget-gated passes, keeping the
latest completed exchange, following legacy text and the explicit pending user verbatim.
Every summariser construction fits every known attemptable entry's measured input-plus-output
bound. An individually oversized foldable message uses disclosed head-and-tail truncation;
system text, running summary, kept exchange and pending user are never truncated. All passes
must succeed with nonempty text before one summary/history replacement and one boundary event.
For a summary derived from protected evidence, both `compact()` and
`session:compacted` expose only the omission marker. The host selects the
protected value for the synchronous persistence boundary and clears that
selection even when the sink throws. Reuse still requires the matching
evidence grant. Cancellation, refusal or failure installs no partial
summary. Engaged spend remains accounted.
`keptTurnCount` includes retained legacy user slots and empty-final exchanges, excluding the
pending user, so the persister advances only the dropped completed-history boundary.

For manual unknown/mixed-window compaction, each pass additionally respects the fixed 16,384-token
soft input bound. This is an operational bound, not model metadata or a fit guarantee. The
surface acknowledges a fixed unknown-window disclosure through `SessionDeps.onCompactionStart`
before the first admitted call can egress. A failed acknowledgement sends nothing. The callback
receives the current operation's signal and checks it before queued publication. Cancellation
races a pending acknowledgement, releases unused admission and returns the session to idle
without waiting for the terminal sink. Late acknowledgement/rejection is observed and grants
no egress authority. Automatic
paths never use the soft bound. All opened moments end with success, one failed-moment event,
or terminal session cancellation; first-admission refusal opens no moment.

`CompactionResult` distinguishes `budget_refused {message, momentOpened}` from ordinary `failed`,
`cancelled`, `nothing_to_compact` and policy refusal. Manual refusal returns its safe cap message
without a turn terminal. After-turn refusal preserves the successful reply and all history;
first-pass refusal emits a standalone side notice, later refusal closes the open moment once.
Budget refusal never trims. Ordinary after-turn failure retains the configured deterministic
trim fallback; cancellation does not trim. Active pre-send/recovery refusal settles one
`budget_exceeded` turn terminal naming the cap. Event shapes have one home in
[sse-event-schema.md](sse-event-schema.md#session-event-namespace).

### Financial request inputs

`SessionDeps.maxTokensEstimate` is an optional estimate-only fallback copied at construction. CLI
fresh/resumed/reseated chat and one-shot entry points pass the resolved config value, including when
no budget governor exists. The shared turn core estimates every current tool round before cross-provider
reasoning stripping and forwards required cap-plan/request identity, input estimate and the same frozen
fallback to admission. The canonical estimator, cap precedence, handoff and failure-evidence contract
lives in [llm-provider-seam.md](../shared-core/llm-provider-seam.md#current-request-estimates-and-bound-output-caps).
The same owned construction and cap authority govern measured session context and each compaction pass.

### Classified context-window failures

An unrecovered official, fixture-matched overflow settles the turn with `context_overflow`, never a
provider-authored message. The engine names the attempted model, its authoritative window
(or fixed `size unknown` wording) and whether tools already ran. The internal recoverability
fact is true only before any tool round or committed content; it is not persisted or emitted.
Before content/tool commitment, one genuine overflow may invoke compaction and one fresh measured
retry when automatic permission and an authoritative applicable window allow it. Observer failures
cannot forge this private invocation-bound evidence, even by rethrowing a genuine error from a
previous call. A failed/skipped prior pre-send operation suppresses
recovery. Nothing to fold or ordinary recovery failure retains the original overflow; budget refusal
settles `budget_exceeded`. Retry overflow is final. Main-attempt usage is accumulated across the two
attempts; summariser spend remains separate and never consumes a user-turn slot. A turn
that already dispatched tools is never restarted by this classification. Native Anthropic
context stops retain their actual usage through the failed turn and money ledger. The
[LLM seam](../shared-core/llm-provider-seam.md#classified-context-overflow) owns the dialect
criteria, custom-endpoint downgrade and admission-release evidence; the
[CLI](../cli/chat-session.md#actionable-error-recovery-25h) owns command-specific remedies.

### Hard turn cap

A session can enable a hard turn cap through `SessionDeps.maxTurns` or the
authored agent. [ADR-0171](../../decisions/0171-agent-turn-limits-are-opt-in.md)
sets the default to Off. With both sources present, the lower limit applies.
After a configured cap, a send completes with `stopReason: 'error'` and
`error.code: 'turn_limit'` before provider egress. See the
[configuration contract](config-spec.md#chat-limits) for ranges and resolution.

Only provider-engaged turns consume a slot, including failed or aborted turns whose trusted host
callback throws. Engagement is recorded on actual non-error provider chunks and chain-owned provider
invocation evidence, independently of a budget hook, the exception type or a positive token count.
Local preparation, credential, deadline setup and provider-method lookup refusals before invocation
consume no slot.
Accounting uses an internal outcome carrier without mutating the thrown value, including frozen
classified exceptions. Terminal usage retains known prior attempts and an observed valid terminal
usage chunk; an unreported current attempt adds no
invented usage. Ordinary raw callback/money errors remain visible to the API caller after the fixed,
secret-free session terminal. If prototype or diagnostic-field inspection during session presentation itself throws, the fixed
terminal still uses canonical accounting and the original throwable is rethrown. A successful turn
counted before its later durability flush is counted
once even if that flush fails; its known quantities outrank unrelated exception metadata for every
error class. A later-round budget pause retains earlier engagement and usage. Terminal `cancel()`
retains its sole cancellation event.
Provider diagnostic normalization and cause classification follow the normal turn taxonomy, with opaque
provider causes kept private. Nested diagnostics must retain actual invocation evidence and cannot
permit another send past the hard turn cap.

The shared turn driver records the exact throwable escaping its attempt observer. Inline generated
responses preserve that observer failure without entering provider classification, even when the
observer throws an `LlmProviderError`; genuine provider failures retain their normal mapping. A later
tool round guards budget-error inspection so a throwing prototype or diagnostic cannot replace the
original callback failure. External emit/readiness/record and chain clock/backoff failures have
call-local origin distinct from internal admission settlement. Workflow callers refuse retry/gate
and failure-writer authority from that origin. Admission/money causes are unwrapped only with exact
current pre-attempt provenance, never solely by error class.
Session preserves classified-error delivery and raw rejection while using fixed internal,
non-retryable observer presentation; the callback diagnostic cannot become public authority.
Post-success completion and commitment-flush callbacks carry the same exact observer provenance;
readable classified errors use fixed internal, non-retryable presentation, while raw/opaque failures
retain their original rejection. Already engaged turns keep their real usage and consume one slot.
The session attempts its fixed terminal with canonical accounting; a throwing sink cannot guarantee
publication, and a sink recording before throwing may see multiple notification drafts. Compaction uses the same
captured outcome and preserves observer origin through its start/finish lifecycle notifications.
Readable classified observer failures return a fixed private-safe `failed` result; ordinary raw or
opaque observer failures reject with the original value. Actual cancellation and genuine pre-egress
budget refusal retain their existing handling. Controller-factory failures in send, compaction and
user commands release running/abort state and reject the original value without classified delivery.
A throwing turn-start notification receives the same cleanup before any provider call. Terminal
cancellation keeps precedence; a refused initialization consumes no provider-engaged slot.
Compaction clears its running/abort state on every exit. If a trusted controller factory raises
abort or cancel before returning its controller, the returned signal carries that recorded intent
before work begins; terminal cancellation permits no later start/compaction notification or command.
Cold compaction planning also rechecks terminal cancellation after provider resolution and before
arming a controller. Cancellation there permits no credential or provider call and keeps the session
closed; idle abort remains a no-op and a warm memoized plan does not rerun the resolver.
If the resolver starts another real session operation, compaction rechecks its idle precondition
and throws the existing lifecycle refusal before arming a second controller. The running operation
retains the controller targeted by abort and cancel.
A successful commitment flush rechecks terminal cancellation before installing the reply or
publishing completion. Known usage, cost and provider-engaged turn consumption remain accounted.
Compaction estimates the prospective summary/history projection before installing it and rechecks
terminal cancellation after the provider-supplied estimator. A cancellation during that estimator
retains the previous history and summary. Ordinary estimator failure remains best-effort; the existing
EA7 late-abort no-op after successful summarisation remains unchanged.

### Within-turn limits and the checkpoint

[ADR-0171](../../decisions/0171-agent-turn-limits-are-opt-in.md) provides
independent controls for a task's total tool rounds and its continue interval.

- A configured `AgentTurnLimits.maxToolTurns` limits tool rounds, including rounds with denied calls or correctable failures.
  The engine checks a requested next round before dispatch and ends the
  turn with `turn_limit` when the cap is reached. The final text response can
  still be produced after the last allowed round.
- A configured `checkpointToolTurns` interval invokes `onToolRoundLimit` on an
  interactive host. A continue grants the interval up to any remaining hard cap.
  The engine holds the tool round and releases provider and budget admission
  while waiting for the answer. Only a literal continue grants rounds. Stop or
  an invalid answer ends the turn with `turn_limit`. Cancellation wins the race.
  The [CLI card](../cli/chat-session.md#the-continue-checkpoint--mvp-4-adr-0136)
  owns live presentation. The checkpoint decision has no separate history field.
- A tool-round grant carries no money. The budget checks each provider attempt.
- The engine periodically yields through the host scheduler so cancellation can
  reach long in-process tool loops.

- **The correction budget** (`maxToolCorrections`, default 3) counts consecutive rounds in which no call ran to a result ([ADR-0131](../../decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md)); the turn ends with `tool_failed` in the round that would be the *(N+1)*th, so with 3 a model gets three corrections. A checkpoint does not reset it.
- **Admission.** The session refuses a host-supplied limit outside its published bound (`CHAT_LIMITS` in `@relavium/shared`) when it is constructed.

## Session context

`SessionContext` is the workspace situation a session runs against, auto-detected from the launching
surface and overridable by the user.

```ts
interface SessionContext {
  workingDir: string;        // workspace root (auto-detected; overridable)
  activeFile?: string;       // the surface's active file, if any
  selection?: { file: string; startLine: number; endLine: number };
  gitRef?: string;           // current branch / commit, for provenance
  fsScopeTier: 'sandboxed' | 'project' | 'full';  // same tiers as workflows; default sandboxed
  variables?: Record<string, string>;             // legacy plaintext surface data, never trusted system literals (§ Tools, secrets)
}
```

`fsScopeTier` and the command allowlist are the **same** filesystem-scope tiers and `allowedCommands`
policy a workflow uses (see [built-in-tools.md](../shared-core/built-in-tools.md#filesystem-permission-tiers)
and [workflow-yaml-spec.md](workflow-yaml-spec.md#tool-policy-spectools)); the chat-mode **defaults**
(`fs_scope`, the command allowlist, `default_model`, `max_turns` (the hard turn cap → `SessionDeps.maxTurns`),
`max_messages`, and an optional pre-egress cost
cap `max_cost_microcents` / `on_exceed` — the same [ADR-0028](../../decisions/0028-workflow-resource-governance.md)
governor a workflow budget uses) live in the `[chat]` block of [config-spec.md](config-spec.md) and
reference those canonical homes — they are not re-declared here.

### Named invocation data (MVP-6 Step 3)

[ADR-0060](../../decisions/0060-session-ctx-prompt-interpolation.md) defines the
separation between authored system literals and fresh invocation data.

System interpolation uses the [agent snapshot's authored literals](agent-yaml-spec.md#session-context-literals).
A host can provide fresh plaintext invocation data, including legacy flat variables,
through `AgentSessionParams.invocationInputs`. A fresh legacy `context.variables` mapping is admitted with it, not merged by precedence. The same name and size limits apply. Duplicate keys and
collisions with authored literals are refused. These values have untrusted provenance,
are owned by the engine for the current invocation and are projected in a labelled
user-role frame accompanying the current request. They remain available to that turn's
provider retries and tool rounds, including agents with `memory: none`. The data is discarded when that turn settles and is not attached to later turns.
The projection is counted in context admission and stays out of the transcript,
`session:started`, persistence and export. Historical session contexts that contain
`variables` remain readable and their stored values do not supply new invocation data
when resuming. There is no rewrite of historical rows.

The project-context carrier introduced in MVP-5 remains disabled on the one-shot path.
Only explicit invocation data is projected. The model may quote plaintext in its
ordinary response. Managed credentials stay in their existing resolution boundary.

## Session messages

`SessionMessage` is the **persistence / transcript** type for a turn. It is **append-only** (mirroring
the run-event log): messages are never edited or deleted, only appended.

```ts
interface SessionMessage {
  id: string;
  sessionId: string;
  sequenceNumber: number;                 // monotonic per session
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: SessionContentPart[];          // session-only durable union: structural tools, handle-only media, signature-less reasoning
  modelId?: string;                       // canonical model id for an assistant turn (fallback-aware; mirrors session_messages.model_id)
  compaction?: { droppedThroughSequence: number };  // ADR-0062: present ONLY on a role:'system' compaction/trim boundary marker — the durable seq through which older messages are superseded (mirrors session_messages.compaction_dropped_through_sequence)
  interruption?: { reason: 'aborted' | 'failed' | 'denied' | 'turn_limit'; code?: ErrorCode; responseLimit?: { requested: number; allowed: number } };  // ADR-0119: present ONLY on the empty-content role:'system' terminal row of a retained interrupted turn; code iff reason is 'failed' (mirrors session_messages.interruption_reason / interruption_code)
  record?: SessionRecord;                 // ADR-0148 §6: present ONLY on a content-free role:'system' record row (empty content, never with compaction or interruption) — see "Record rows" below (mirrors session_messages.record_kind / record_from / record_to / record_microcents)
  timestamp: string;                      // ISO 8601
}
```

The session-only `SessionContentPart` union is owned by `@relavium/shared`
([ADR-0095](../../decisions/0095-what-an-agent-session-remembers-across-turns.md)). Its exact structural
tool fields, byte-size units and engine id form live in
[the database contract](../shared-core/database-schema.md#session-content-parts). It refuses raw arguments,
results, continuation signatures and unknown fields instead of silently dropping them. Non-tool media
remains handle-only; tool attachments carry only handle metadata, never result filenames or transcripts.
The generic `DurableContentPart` used by run/event/IPC positions is unchanged.

`SessionMessage` is mapped into the seam's `LlmMessage`, rather than copied. The next turn sees the
text projection plus content-free [receipts](#content-free-action-receipts--adr-0128) (and the `ask_user` question notes under them, ADR-0133): carrying earlier tool rounds is deferred. Both forms are Relavium-owned, so
no vendor SDK type crosses the seam ([ADR-0011](../../decisions/0011-internal-llm-abstraction.md)).
A completed turn persists its user row, ordered structural call/result rows, and one terminal
assistant row containing a text part, even when that text is empty. The additive `toolHistory`
field on [the completed-turn event](sse-event-schema.md#session-event-namespace) supplies only
structure; streaming tool inputs and result summaries never feed transcript persistence.
The persister commits the entire exchange and session totals atomically. A failure latches
and stops later model/command egress. Admission checks the live latch at each provider attempt and
effect preparation, and immediately before every actual tool dispatch, including unjournaled tools,
a cached idle-command key and a cost-write failure after provider admission.
Conservative-commitment and realized-cost writes include catalog resolution in
the same sticky failure latch: a catalog read or store write failure preserves
its original error and refuses later dispatch even if the store subsequently
recovers. This supplements the governor's settlement barrier.
The dispatch check runs
after asynchronous approval and preparation. Its refusal proves dispatch never started and releases
any prepared claim. Settling or discarding an already-started effect remains available to record its outcome.
An error or abort commits no completed exchange; a turn the engine **retains** ([ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md), below) is stored as the user message, its structural pairs and one interruption row instead, and every other one commits nothing. Billed cost remains real either way.

Resume, model reseat, export, boundary mapping and effect disclosure share the pure structural history
projection in `@relavium/shared`; existing core exports remain available. `completedSessionTurns`
selects its completed exchanges; `resumableMessageSequences` and `resumableTurnBoundarySequences`
supply the matching host boundary seeds. A tool-call row
with preamble text is never a terminal, and an unfinished exchange rolls back. An empty-final turn
restores its user message alone and counts as a completed turn. Compaction/trim boundaries retain
whole turns; `/trim` still takes message units. Export reads all historical completed turns,
including those superseded by a working-context boundary. The engine's internal projection-event
emit boundary requires `keptTurnCount` for both compaction and trimming, so current producers cannot
fall back to message count. The public event schema still accepts older events without that additive
field; the persister's legacy compatibility does not weaken the current producer requirement.

**Legacy empty-final compatibility.** Before explicit empty terminals, the writer could persist a
successful empty final as a user row alone. A bare user immediately followed by another user retains
its text in resumed/reseated context, matching the old projection. It prefixes the next completed
export prompt and has its own compaction/trim boundary slot. It does not create a terminal row or add
to the reconstructed hard turn cap. The final bare user still rolls back, and unterminated structural
exchanges (crash remnants, which have no terminal row) stay excluded. Legacy prefix text without a later terminal remains resumed context and
export metadata; it does not invent an exported node. Explicit empty-terminal turns retain their
ordinary distinct identity. No historical row is rewritten.
The legacy rollback is a read projection: a later append can make a previously trailing bare user
nontrailing, preserving the old archive's ambiguity rather than permanently deleting its text.

> **Relationship to the run `messages` table.** A session's messages are persisted in
> **`session_messages`**, bound to a **session** — distinct from the existing per-step run `messages`
> table, which is bound to a **`step_executions`** row within a workflow run. The two are deliberately
> separate (different lifecycle and FK parent); see the table definitions in
> [database-schema.md](../shared-core/database-schema.md). They share a shape family but must not be
> merged, to avoid coupling the session and run persistence stories.

## Proposed user display text — MVP-2

**Implemented and independently accepted on development — 2026-11-10.** The maintainer approved
[ADR-0123](../../decisions/0123-restored-transcripts-use-host-recorded-display-text.md).
The historical heading remains for stable inbound links; the
[step-4 acceptance](../../roadmap/phases/phase-2.6-conversational-authoring.md#step-4-acceptance-2026-11-10)
records the reviewed source and checkpoint gates.
The existing `SessionMessage` interface above remains the shipped contract.

Keep `SessionMessage` and its canonical `content` unchanged. The host separately
records user display metadata through the existing completed-turn write boundary;
its exact shape and storage live in the
[database contract](../shared-core/database-schema.md#proposed-user-display-storage--mvp-2).
The host supplies the compact displayed prompt before attachment expansion.
Readers must never substitute display metadata into `LlmMessage`, a compaction
summary, an exported workflow prompt or export message metadata. No export shape
changes as a consequence of this addition.

Every host user-row insert path that has captured display text writes it in the
same transaction as that user row. MVP-2 uses the completed-turn transaction;
[ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md)
(MVP-3c, implemented) interruption transaction inherits this rule: a retained interrupted turn writes its user row, its
structural rows and its interruption row, with the display metadata, in one transaction. Metadata validation
is role-restricted, not restricted to a successful-turn status. No optional
denormalized `content` metadata is repurposed: that remains checked against
canonical content. The host explicitly supplies display text captured before
expansion, even for a plain prompt. A caller without that representation leaves
metadata absent; never infer it from canonical submitted text. Existing rows
remain absent; no backfill guesses provenance.
Plain/JSON drivers explicitly pass their captured, unexpanded input as the
display argument, rather than relying on a persister fallback.

On restored UI paths, absence causes a fixed legacy-prompt notice instead of
displaying that user row: its compact display was not recorded and it may include
attached context. This also hides plain legacy prompts. Do not infer safe display
from attachment-tag/nonce syntax or absence. Assistant text is sanitized and shown.
Display metadata is itself untrusted and passes the normal display sanitizer.
This rule does not change raw history, model restore or export, and must not be
represented as universal redaction. The notice explicitly states that original
user text may still be part of model context under the existing memory policy.
Display-read or validation failure refuses interactive restoration before host
activation with a fixed safe diagnostic and retry/return action; it never causes
fallback to canonical user text. Presentation metadata is not read by canonical
machine resume and does not change its failure behavior.

### Origin of delegated messages

Under [ADR-0245](../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md)
the host can submit evidence to a live parent. An automatic delivery
contains no personal instruction. An explicit attachment accompanies
one separable instruction. Both use the user role at the model seam.
The private submission carries their [typed source](../shared-core/database-schema.md#session-content-parts)
before projection. A public event, display label or quoted wrapper cannot
supply this distinction.

Keep protected text out of titles, recall, accounting, labels and ordinary
exported prompts. A model response or compaction can quote the same text.
Apply all applicable restrictions to each inseparable derivative, including
a separately stored summary. When a question could reveal protected text,
keep its structural tool receipt without the optional question record.

The reader checks whole exchanges before applying the memory policy. A
withheld message occupies its original slot and cannot retrieve an older
turn or summary. Preserve separable instructions and interruption markers.
A local reader can display a permitted historical answer. Resuming a
conversation restores no live recipient authority.

Check the terminal answer of a typed delivery against its audience.
An old successful worker status or control call could have returned
a report with only a structural receipt in storage. A successful empty
status list contains no report. Withhold ambiguous replies and later
untraceable derivatives, including summaries. Refuse affected exports
and disclose the withheld history when the chat opens.

## Optional chat title requests

[ADR-0244](../../decisions/0244-generate-chat-titles-on-the-selected-connection.md)
adds the `chat-title` arm to `runAuxiliaryRequest`. Its single-use
authorization names either an automatic attempt or a confirmed suggestion.
The caller supplies the original root deployment, live checks and a
separate accounting port. Foreground review or a new turn cancels the
title without waiting for that port. The host retains the owner until
settlement, including when no result can be used.

Use a constant [engine prompt](../../../packages/core/src/engine/authored-system-prompt.ts)
and one bounded user message. Include only the host's eligible excerpt.
There is no agent prompt, history, cache hint, tool definition or fallback.
Keep the original model, use temperature zero and respect a tighter
output cap. Apply the [transport check](../shared-core/llm-provider-seam.md#exact-auxiliary-completion).
Accept one normal text response only. Apply [the shared limits](../../../packages/shared/src/chat-title.ts)
and host projection before returning the name. A fabricated numeric issue
reference, hidden line or markup-only response cannot become a name.
Do not forward title content to events or add a transcript turn. The
receipt owner reports acknowledged costs through the ordinary session
sequence.

## Optional root comparison check

For the [separately approved packet](delegation-io.md#root-review-of-a-comparison)
use the session's exact, tool-free auxiliary path. Bind the complete
engine instruction and reviewed input to the sole original root endpoint.
Require the idle session and an unchanged selection after credential
lookup and at final dispatch and publication. Revalidate the exact
request on the rejecting path. Observe the confirmed handoff separately.
An observer cannot grant or veto dispatch.

The session owns cancellation and a work registry for this check alone.
Join its retained effects, final usage receipts and budget commitments
before releasing capacity. Preserve accounting failures through the join.
Cancel when the parent is interrupted, the selection is withdrawn or
the original deadline passes. Do not wait for unrelated chat work on
this path. Apply [exact auxiliary completion](../shared-core/llm-provider-seam.md#exact-auxiliary-completion)
and the normal session accounting barrier. This request neither records
a turn nor participates in the next history projection.

## Proposed context region, tail observation and session events — MVP-5

**U1 is implemented on `development`.** Owned by [ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md)
(the labelled context region), with [ADR-0150](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md) (cache
breakpoints), [ADR-0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md) (instruction files),
[ADR-0152](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md) (skills and rules),
[ADR-0153](../../decisions/0153-relavium-keeps-project-and-global-notes.md) (Notes),
[ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) (undo) and
[ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) (the reviewer's authored prompt identity);
ADR-0149 and ADR-0150 are Accepted. Later ADRs have their own acceptance gates.
[Unit 1](../../roadmap/phases/mvp-5/unit-1-request-foundation.md) builds the region, tail, environment block and
sanitizer and updates the built-in agent. The [MVP-5 plan](../../roadmap/phases/mvp-5.md) tracks the units that
add the remaining sections. The context region currently carries the environment block.
What the files mean and how they are discovered, consented and budgeted is owned by
[instruction files](../cli/instruction-files.md), [Notes](../cli/notes.md) and [skills](../cli/skills.md); this section pins what the engine
and the session own: where the text goes in a request, when it is captured, what is never stored, and the two new session events.

### What the region is

The **context region** is the host-assembled, model-facing text that stands before the conversation: the user's instruction files, scoped
rules, a skills catalog, the skills and rules activated in this session, Notes and a typed environment block. It is an **engine request
projection**, in the family of the compaction summary block and the [receipt notice](#content-free-action-receipts--adr-0128): built for a
request, handed to the provider, never part of the working transcript.

- **Carrier.** The user role, as labelled blocks at the head of the request. `system` stays author-only:
  [ADR-0081](../../decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md)'s branded authored system prompt is
  untouched, and no region text can be handed to it. The engine accepts each section only as host-framed text carried as `Untrusted<string>`
  (the existing brand), so the type, not discipline, keeps repository text out of `system`; the host frames each section with a nonce
  because the engine has no nonce source (`proposed — OD-SES1`). The roadmap's "enters the system prompt" for instruction files is read, by
  ADR-0149, as "enters the model-facing context under explicit provenance". The closed set of authored prompts is not widened by the
  region: `system` still comes only from the `agent` arm and the closed `engine` identities (today `compaction`), and the one other authored
  prompt MVP-5 adds is the reviewer's (`reviewer-prompt-v1`, a further closed `engine` identity listed beside `compaction`, taking no free
  string; [ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)). The reviewer request is a
  side request made through a narrow engine entry (ADR-0158; placeholder name `runAuxiliaryRequest`), not a session turn: it carries no
  region, no tail, no notice and no cache hint.
- **Provenance.** Every section opens with an origin label from a closed vocabulary (proposed set: `instruction file`, `rule file`,
  `skills catalog`, `skill`, `note`, `host environment`) and says that its text is advisory context from that origin, not a system instruction
  and not new authority. **The label never carries consent state**: text a repository can write must not be able to forge "approved".
- **Sanitised before framing.** Every section's text and every display path passes the one model-bound sanitiser in `@relavium/shared`:
  Unicode tag characters removed and counted; zero-width, bidirectional and other format (Cf) characters replaced by a visible `<U+XXXX>`
  escape (a zero-width joiner inside an emoji sequence and a variation selector 16 are kept); C0 and C1 controls escaped (line breaks and
  tabs excepted). The raw-input cap applies before scanning. Escapes are themselves stable, but their output can
  exceed the source cap. The host sanitises each bounded source once. The consent sheet shows the findings list.
  The bytes read are hashed once, and **what the model receives is a pure function of the hashed
  bytes** (the sanitiser is a deterministic transform that adds nothing, so the bytes sent are not the bytes hashed, and approval by hash
  covers what is sent), so what the person approved is what the model reads. The engine does not sanitise again (`proposed — OD-SES1`).

### Where it sits in the request

```mermaid
flowchart TB
  T["tools"] --> S["system: authored only (ADR-0081, unchanged)"]
  S --> F["first user-role message of the selected request"]
  F --> F1["1. region sections, fixed order (below)"]
  F1 --> F2["2. compaction summary block (existing)"]
  F2 --> F3["3. receipt notice (existing)"]
  F3 --> F4["4. that turn's own user text"]
  F4 --> H["retained history"]
  H --> P["pending user message: the person's text and attachments"]
  P --> NT["host notices, when any: at most 2, 1,200 characters each (projection only)"]
  NT --> TL["last part: the tail observation (projection only)"]
```

1. The region is a run of text parts at the head of the first user-role message of the selected request, **ahead of** the summary block,
   or its own leading user message when the selected messages do not begin with one (the leading-message rule the summary already follows).
2. The receipt notice keeps its place relative to the summary ("at the head of the first user-role message after any compaction-summary
   block"); the region precedes both. ADR-0149 amends ADR-0128's placement sentence accordingly.
3. **Separators are in-band prose.** The OpenAI adapter joins text parts with no separator, so a part boundary is invisible there; every
   section's opening and closing lines are the separator and no section depends on a part boundary.
4. Adjacent-role folding runs **after** region placement, as it does for the summary. The session's own context estimate is taken over
   the same projection, so it includes the region and the tail; the irreducible floor of
   [compaction](#measured-compaction-and-one-shot-recovery) (system, tools, kept exchange, pending user, summary wrapper) now also includes
   the region. Compaction never reduces the region, so the host keeps it from making the floor unreachable: **at every capture the whole region is limited to
   the smaller of the sum of the section budgets and 25 % of the bound model's authoritative context window** (the window the compaction
   decision already uses; an unknown or custom window has no limit), shedding in this fixed order until it fits: skills catalog, notes, active
   skills and rules, rules, instructions (closest-first inside it). A shed section is replaced by its frame with `cut="yes"` and no body, so
   the model and `/context` both see the omission; **the environment block is never shed**, and the floor includes the region. When the floor
   still cannot fit, the existing "cannot fit" outcome applies and the overflow message names `/context` as the place to see the region's
   share. [ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md) §8.3 is the canonical statement.
5. Cache breakpoints are the seam's, not this section's. The engine may mark **two** parts with the engine-only `cacheBreakpoint`
   (and the provider's automatic marker covers tool rounds): marker 1 at the end of the **stable block** (instructions, rules, skills catalog;
   the last part of the region when none of those exists) and marker 2 at the end of the person's own text in the pending message, before
   notices and the tail; each only when the estimated prefix through it is at least 2,048 tokens. The marker is **refused by the strict
   session union and stripped by the durable part schema** (the durable union drops the unknown key on parse; only the session union is
   strict), so it can never persist
   ([ADR-0150](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md), [the seam](../shared-core/llm-provider-seam.md)).
6. **The pending message is, in order: the person's own text part(s), the host notices, the tail.** A **host notice** is the same projection class
   for a fact that is true for exactly one request: a host-authored, closed-vocabulary text part, rendered after the person's text and before the
   tail, **at most two per turn and 1,200 characters each** *(proposed, ADR-0149 OD-R3: it keeps a notice from becoming a second region)*; the
   undo note of [ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) is the first user. Like the tail, a notice is in
   the pending message of the request that carries it and absent from that message in the next one; a `memory: none` agent receives none. Marker 2
   sits before the notices, so a notice never enters a cached prefix.

### Gating by `memory`

The region is independent of the window and summary gates: it is not a turn, takes no `window` slot and is not dropped with a summary.
ADR-0149 amends the "model-facing conversation" column of the [memory table](agent-yaml-spec.md#conversational-memory); that table is not
rewritten here.

| `memory` | Head region | Tail observation | Why |
|---|---|---|---|
| omitted | yes | yes | the full working transcript, plus the region |
| `summary` | yes | yes | as omitted |
| `window` | yes | yes | the region is not counted in `window_size` |
| `none` | **no** | **no** (no environment, no date, no mode) | an agent that asks to remember nothing is sent nothing about the project either |

A workflow `agent` node (memory has no effect there, one turn) receives **no** default injection; an explicit field may be added later and is
outside MVP-5. A delegated child session (the read-only `invoke_agent`/`delegate_task` path of
[delegation-io.md](delegation-io.md)) is built with instructions off and **inherits nothing**: no region, no tail, no active set, no notes,
skills, undo, MCP or delegation delegates. `relavium agent
run` sends no project-context region either (its builder option is `'none'`). Explicit invocation data follows the [MVP-6 contract](#named-invocation-data-mvp-6-step-3). Each of those three call sites passes **`instructions: off` explicitly** to the
instruction loader, so a later change of a default cannot start injecting repository text into an unattended run.

### One capture per turn

The turn core builds the model-facing messages many times in one turn: the measurement before sending, the admission estimate, each tool
round, the compaction-floor check and the one-shot overflow retry. The region and the tail must be byte-identical across all of them, or
the estimate would differ from what was sent and a provider cache could never hit.

1. **Capture once.** `AgentSession` calls a **required** `SessionDeps` member exactly once per turn, when the turn is accepted (the instant
   `setTurnPolicy` snapshots the mode, ADR-0057). It returns an immutable capture used by every projection of that turn, including a retry and
   a compaction inside it; the next turn captures again. (The member's name and the capture's type names are fixed by unit 1's design review.)
2. **The capture's content.** Already-sanitised, already-framed sections in the fixed order below (possibly none), and the typed tail
   (below). It holds `Untrusted<string>` text only; no engine code reads a file.
3. **Required, not optional.** The member has no default: a host with nothing to say passes an explicit empty source and omission is a
   compile error, because optional wiring has been lost between a call site and its consumer before. On the session builders the required
   option is a choice, `requestContext: 'chat' | 'none'`, from which the host builds the source (`'none'` is the empty source). The seven build
   call sites (four in `apps/cli/src/commands/chat.ts`, two in `apps/cli/src/home/drive-home.tsx`, one in
   `apps/cli/src/commands/agent-run.ts`, all reaching the shared runtime builder) each carry a surface-level test that starts a session
   through the surface's own entry point and inspects the outgoing request. Six pass `'chat'`; `agent run` passes `'none'` (unit 1, resolving
   OD-SES2), so its request stays byte-identical to today's.
4. **Cheap by construction.** The capture reads the host's already-loaded bundle: no filesystem access, no hashing and no consent work on the
   turn path; assembly is pure and memoized; the text estimator runs once per source per session. Discovery, hashing and consent happen at **four reload
   points only**: session build, resume, `/clear` and an explicit `/context` reload (`[r]`). A model reseat **reuses the loaded bundle**: it
   re-applies the region ceiling under the new model's window and reads nothing. A file edited mid-session is not re-read (no watcher), and the
   capture never stats a file.
5. **Mode.** The tail's mode is the effective mode when the turn was accepted; a `setTurnPolicy` during the turn applies to the next one.

### The region's sections and their order

Order is fixed; a section with nothing to say is absent, not an empty frame, and costs no tokens. Budgets are defaults and operator settings
([config-spec.md](config-spec.md#proposed-instruction-notes-skills-undo-and-prompt-cache-settings--mvp-5)); **the numbers in the "Default budget" column restate the
owners' pages** (config-spec, [skills](../cli/skills.md), [Notes](../cli/notes.md)), which are the canonical homes of every bound.

| # | Section | Origin label | Holds | Default budget | Owner |
|---|---|---|---|---|---|
| 1 | `instructions` | `instruction file` | the sources of the chain from the work root down to the working directory, and the global file | 8,000 tokens in all, 4,000 per file, closest file kept first | [instruction files](../cli/instruction-files.md) |
| 2 | `rules` | `rule file` | host-delivered rule files loaded at build | to be fixed by unit 5's design review (`proposed — OD-SES3`) | [skills](../cli/skills.md) |
| 3 | `skills catalog` | `skills catalog` | one line per skill (name and description) | automatic: `clamp(1 % of the window, 500, 3000)` tokens | [skills](../cli/skills.md) |
| 4 | `active skills/rules` | `skill`, `rule file` or `instruction file` | the items in `session_active_context` (below) | to be fixed by unit 5's design review (`proposed — OD-SES3`) | [skills](../cli/skills.md) |
| 5 | `notes` | `note` | index lines, or full bodies when the whole store is at most 1,000 tokens; stale notes only when pinned | 2,000 tokens | [Notes](../cli/notes.md) |
| 6 | `environment` | `host environment` | the typed block below | about 300 tokens with the tail | this section |

Sections 1 to 3 form the **stable block** (they change only at a build, a resume, `/clear` or a reload) and lead the region; sections 4 to 6
follow it, and sections 4 and 5 can change inside a session (a skill or rule activated, a note saved). The first cache marker sits at the end of
the stable block. After section 6 come the existing blocks, unchanged: the compaction summary block and the receipt notice, then the turn.

**No project.** When the working directory is `$HOME`, an ancestor of it or `/`, there is no project: the project-scoped sections (the
repository's instruction files, rules, project skills, project Notes) are absent in that directory, the global layers still apply, the
environment block still renders, and the host says so in one line.

- **Truncation is never silent.** A section cut by its budget ends with a fixed marker line the model can read, and the same fact is shown to
  the person (`/context`, the consent sheet). The cut order is the owner's.
- **Typical cost.** A chat with no instruction file, no skill and no note adds only the environment block and the tail. The worst case at the
  default budgets is about 21,000 tokens: 8,000 for instructions and always-on rules together, 3,000 for the skills catalog, 2,000 for Notes and
  about 300 for the environment and tail (about 13,000 in all), plus an 8,000-token pool for the active skills and rules, which is a pool of
  its own. `[instructions].max_tokens` bounds only the first of those sums ([config-spec.md](config-spec.md) defines it once). Both figures are
  targets that unit 1's baseline harness confirms or refuses, not measurements.

### The tail observation

A **tail observation** is a bounded, typed fact the host captures with the region and the engine renders as the **last text part of the
pending user message** — and nowhere else. It is projection-only: it is not appended to the working transcript, so the next request carries
that user message without it, the retained history stays byte-stable, and only the last part changes from turn to turn.

| Field | Vocabulary | Notes |
|---|---|---|
| `date` | `YYYY-MM-DD` | the local calendar date at capture |
| `weekday` | `Monday` … `Sunday` | English, closed set |
| `time` | `HH:MM` | local, 24-hour, minute resolution |
| `utcOffset` | `±HH:MM` | the offset in force at capture; the engine renders it after the fixed word `UTC` (`UTC+03:00`), so the stored value never holds the word ([ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md) §5) |
| `timeZone` | an IANA identifier matching `^[A-Za-z][A-Za-z0-9_+-]*(?:/[A-Za-z0-9_+-]+){0,2}$`, at most 64 characters | anything else renders the literal `unknown` |
| `mode` | `ask`, `plan`, `accept-edits`, `auto` | the four chat modes, no other value |

The engine renders it from these fields with code-owned constants, so the only free string that reaches the line is the regex-validated
`timeZone`. Illustrative rendering (the constant is pinned by tests; the field set and vocabularies above are the contract; `proposed — OD-SES4`):

```
[Observation recorded by Relavium when this turn started, not typed by the user: 2026-11-29 Sunday 14:05, UTC+03:00, Europe/Istanbul. Mode: auto.]
```

The clock is supplied by the host through the capture (the engine reads none). A `memory: none` agent receives no tail.

### The environment block

A typed block of **seven** host facts, section 6 of the region. **This section is the one statement of the field set, the vocabularies and the rendered keys**; [ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md) §6 holds the decision and links here, and [unit 1](../../roadmap/phases/mvp-5/unit-1-request-foundation.md) §3.8 holds the sources and the worked frame. A fact the host cannot establish is the literal `unknown` and is **never inferred from an unrelated signal**; the field set is closed and adding a field needs an ADR-0149 amendment. The OS, time-zone and remote-host provenance rules of the [chat investigation notes](../../roadmap/phases/phase-2.6-conversational-authoring.md#chat-investigation-follow-ups--2026-11-15) apply to how each value is established.

| Field (typed name) | Rendered key | Vocabulary | Notes |
|---|---|---|---|
| `os` | `os` | `macos`, `linux`, `windows`, `other`, `unknown` | the host platform |
| `arch` | `arch` | `x64`, `arm64`, `other`, `unknown` | |
| `shellFamily` | `shell` | `posix`, `powershell`, `cmd`, `other`, `unknown` | a family only: never a path or a version |
| `runner` | `runner` | `local`, `wsl`, `container`, `ssh`, `unknown` | where the host runs |
| `timeZone` | `timezone` | as in the tail | the stable copy; the tail repeats it with the offset |
| `workspaceLabel` | `workspace` | final component of the work root | sanitize, scrub and bound the rendered label to 160 code points. `unknown` on an unreadable root, home, an ancestor of home or a filesystem root |
| `workingDirectory` | `directory` | the working directory relative to the work root, POSIX form | `.` at the root; passes the sanitiser, bounded like the root |

The host reads the basename of `$SHELL` to identify a shell family, normalising `.exe` and case on Windows. Runner markers are presence-only. Raw values, absolute and parent paths, usernames, machine inventory and versions stay outside the block. When the adapter hands the first prepared request carrying the block to its transport, the interactive CLI shows `Workspace context sent · /cost`. At home, an ancestor of home or the filesystem root, it adds `no project in this directory` before the shortcut. The [chat layout](../cli/chat-session.md#selection-copy-and-the-documents) shows the full text when it fits on one row. If the notice needs folding, the shorter heading keeps the no-project status where applicable. A local request refusal does not consume the notice. `--json` uses the content-free event and plain output sends the notice to stderr.

**Rendered form.** The block's body prints one `key: value` line per field, in the order of the table, under the **rendered keys** of its second column; the typed names (`shellFamily`, `timeZone`, `workspaceLabel`, `workingDirectory`) are never printed. The frame around it is the region's, with `origin="host environment"`.

### What is never persisted

| Where | Region, tail and environment text | What is kept instead |
|---|---|---|
| `session_messages` | **never**: the user row holds the person's own text and the host's display text only | nothing |
| `agent_snapshot` | **never**: it is the authored agent, frozen | nothing |
| The [ADR-0026 export](#export-to-workflow) | **never**: instruction files, rules, skills, Notes and the environment are absent from the exported scaffold and its transcript metadata | the export is unchanged |
| Events | **never**: `session:context_loaded` carries counts only | counts |
| Receipts, interruption notes, the compaction summary | **never**: the summariser reads the transcript, which never held them | nothing |
| `history.db` | no text | content-free rows only: `session_active_context`, the decision record and the cache-token columns, whose DDL is in the [database schema](../shared-core/database-schema.md) |

This is why the region is a projection and not a user row: the host-framed user line is persisted raw and exported, and anything placed there
would reach `history.db` and every exported workflow.

### Active context across turns and resume

A turn's tool results are not carried to later requests ([ADR-0095](../../decisions/0095-what-an-agent-session-remembers-across-turns.md) §2), so a skill
body the model opened would vanish after its turn. The **active set** keeps it: a content-free row in `session_active_context`, re-projected into section 4
of every later request.

| Column | Meaning |
|---|---|
| `kind` | `skill`, `rule` or `nested_instruction` |
| `rel_path` | the file's path relative to the work root; a leading `~/` means home-relative (a global skill); a built-in uses `relavium://skills/<name>/SKILL.md` and a product root, and resume re-reads the package body rather than a file |
| `sha256` | the digest of the exact bytes the person consented to and the model was sent |
| `activated_seq` | the session's next free `session_messages.sequence_number` when the item was activated; orders the section |

1. **Activation** is by `use_skill` (the model), `/skills <name>` (the person), a file-touching tool whose path matches a rule's globs, or a
   nested instruction file met under a touched directory. Rows are written in the activating turn's own transaction, so a rolled-back turn
   leaves none (decided by the drafting pass; **OD-SES5 is closed** by this sentence, and [database-schema.md](../shared-core/database-schema.md) OD-D5 says the same).
2. **Re-projection is hash-verified.** At resume and at an explicit reload (`/context [r]`) the host re-reads each file-backed `rel_path`, hashes
   the bytes once and projects the item only if the digest equals the recorded `sha256` **and** the consent ledger covers that digest. A built-in
   skill has no file or consent entry: it is verified by its product identity and package digest instead. **`/clear` empties the active set**
   (the rows go with it) and re-reads nothing. A changed, missing, unreadable or unconsented file-backed item is **dropped from the set** with one visible line
   (`<name> changed since it was activated · use it again to reload`), counted as skipped in `session:context_loaded` and listed by `/context`, and
   **its row is deleted at once**, so it does not come back by itself when the file returns to the recorded bytes: using it again activates it anew
   (a changed project file then needs consent as a new hash; [ADR-0152](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md) owns the rule).
   Within a live session the host holds an immutable verified projection. Capture reads that projection and a model reseat reuses it.
3. The count and token bound of the active set is fixed by unit 5's design review and applies before the compaction floor is computed
   (`proposed — OD-SES3`).

### Session events

Two events join the `session:*` namespace. Both are **lenient** session events (unknown fields are stripped, a consumer with a default arm
ignores an unknown type), both are produced by the **host that owns the work** through the session event sink (the engine emits neither;
`proposed — OD-SES7`), and neither is ever a durable row. The shapes and rows are owned by
[sse-event-schema.md](sse-event-schema.md#context-loaded-undo-and-cache-accounting-events--mvp-5).

| Event | Emitted | Never |
|---|---|---|
| `session:context_loaded` | once per session build and once per reload (start, resume, `/clear`, an explicit `/context` reload), after the load finishes and before the next turn; after a model reseat it is emitted again from the same place with the held bundle under the new model's ceiling (`proposed — OD-SES8`); **not** per turn; **only when the build's `requestContext` is `'chat'`**: a `'none'` build (`relavium agent run`) builds no region and emits nothing | carries a path, a file name or text |
| `session:undo_applied` | once per completed `/undo` that changed the filesystem, at its end; the note telling the model what was reverted is a separate host-framed line in the next user message, not this event | carries a path or content |

Consumers: the persister lists both in its no-op arms (an exhaustive switch must name them); the CLI view model may show a status segment or a
transcript notice; `relavium chat --json` emits both like every session event, and `relavium agent run --json` emits **neither** (its build is
`'none'`, so `session:context_loaded` is not produced, and it has no `/undo`). Both names join `SESSION_EVENT_TYPES`. The
[event schema](sse-event-schema.md#context-loaded-undo-and-cache-accounting-events--mvp-5) owns emission
order. The surface-level resume test exercises subscriber attachment through `--json`.

### The default chat agent

The table records the MVP-5 changes to the default chat grant. See the
[registered catalog](../shared-core/built-in-tools.md) for all built-ins.
The effective grant can be smaller and depends on the surface and mode.

| Tool | Change | In the effective grant | Unit |
|---|---|---|---|
| `git_status` | leaves the default grant; stays a registered built-in, hardened in place | explicit agents only | U2 |
| `git_inspect` | joins in its place; typed, read-only, ungated in every mode including `plan` | always | U2 |
| `make_directory`, `move_file`, `delete_file` | join; governed as `fs_write`, approved without a card in `accept-edits` and `auto`, refused in `plan` | always | U6 |
| `propose_note`, `recall_note` | join | only when the Notes store is available and the surface can ask a person | U4 |
| `use_skill`, `read_skill_file` | join | only when the skills catalog is not empty | U5 |

At the MVP-5 checkpoint the unconditional default grant included twelve tools (`read_file`, `list_directory`, `git_inspect`, `search_files`, `find_files`,
`write_file`, `edit_file`, `make_directory`, `move_file`, `delete_file`, `run_command`, `ask_user`) and at most four more are conditional. The
tools' contracts are in [built-in-tools.md](../shared-core/built-in-tools.md); the approval classes are in
[command permissions](../cli/command-permissions.md).

ADR-0199 adds `text_perspectives` as a further conditional interactive-only
capability. The host supplies a fresh
literal text-turn admission, verified route and content-free progress port.
The core requires an active interactive Auto turn, a declared effective grant
and a one-batch delegate. The delegate is absent from other turns and revoked
at settlement; it issues only fixed, tool-free, budgeted auxiliary requests.
See the [canonical chat behavior](../cli/chat-session.md#independent-text-perspectives-in-auto-chat).
The workflow export omits the interactive-only grant; the structural tool
history remains historical data.

- **Conditional tools are unioned at build time, not frozen.** The recorded `agent_snapshot` of a built-in session holds the unconditional list;
  a conditional tool is added to the session's effective grant at every build (new, resume, reseat, `/clear`), the way the MCP grant is
  unioned beside the snapshot today. A resumed older session therefore sees the grant that holds *now*, and only a snapshot recognised as built-in
  (below) is ever extended: an authored agent keeps exactly the tools its author wrote ([ADR-0029](../../decisions/0029-tool-policy-hardening.md)
  narrowing rule). (`proposed — OD-SES6`: the mechanism is confirmed by units 4 and 5.)
- **The built-in prompt gains two sentences** (unit 1): repository instructions are advice, and where they conflict with the code or a tool
  result the code is to be trusted and the person told; and the assistant does not save a note about a tool failure or about what it cannot do.
  Later units edit the prompt's tool descriptions in step with the tools above. The two requirements are fixed and the one pinned text is
  [unit 1](../../roadmap/phases/mvp-5/unit-1-request-foundation.md) §3.9's.
- **The recognition list.** `isBuiltInChatAgent` is true today only when the agent equals, field for field, what the builder makes for the
  agent's own model, provider and reasoning tier; a snapshot written before the built-in definition changed reads as an authored agent. Each
  change above would orphan every older session, so the host keeps a code-owned, **append-only** list of recognised definitions, each a
  `(system_prompt, tools)` pair, newest first:

  ```ts
  // apps/cli/src/chat/default-agent.ts (illustrative; the list's name is fixed by unit 1)
  const RECOGNISED_BUILT_IN_DEFINITIONS: readonly { systemPrompt: string; tools: readonly string[] }[] = [
    /* head: what buildDefaultChatAgent produces now */
    /* then, newest first, every definition a unit replaced; the oldest is the one on `main` before MVP-5 */
  ];
  ```

  `isBuiltInChatAgent(agent)` is true iff `agent` equals the built-in agent over the agent's own model, provider and reasoning tier with **any**
  listed pair; those three stay free, as `/models` swaps them. A unit that edits `DEFAULT_CHAT_SYSTEM_PROMPT` or `DEFAULT_CHAT_TOOLS` moves the
  definition it replaces into the list **in the same commit**. Older entries are frozen strings, never derived from the current constants.

### Pins the units must carry

1. A table-driven request test over `memory` omitted, `summary`, `window` and `none`: the region and the tail are present exactly as the gating
   table says, and `none` sends neither.
2. **Capture once:** a turn with three tool rounds, a pre-send compaction and an overflow retry calls the capture member exactly once, and every
   request of the turn carries byte-identical region and tail text.
3. A type-level test that omitting the required member fails to compile, and one surface-level test per call site that reads the outgoing
   request of a session started, resumed, reseated and cleared through that site (`agent run`: byte-identical to today's).
4. **Never persisted:** after a turn, canary strings placed in an instruction file, a note, a skill and the workspace path appear in no
   `session_messages` row, no `agent_snapshot`, no export (`sessionToWorkflow`) and no event payload.
5. The tail is the last part of the pending user message only, is absent from that message in the next request, and a `timeZone` failing the
   regex renders `unknown`. The environment block accepts no field outside its closed list.
6. The sanitiser canaries: a tag character removed and counted, a right-to-left override escaped as `<U+202E>`, an emoji with a zero-width joiner
   unchanged; the bytes hashed equal the bytes before sanitising.
7. Placement: region before summary before receipt notice, and a join with no separator (the OpenAI adapter's) still shows each section's
   opening and closing lines.
8. A resumed session drops an active item whose file changed, counts it as skipped in `session:context_loaded`, shows the one line and deletes its row
   at once; `/clear` empties the active set and a model reseat keeps it.
9. Both events parse with unknown fields stripped, appear in `SESSION_EVENT_TYPES`, and are no-ops in the persister. The cache marker is
   refused by the strict session part union and dropped by the durable part schema (both directions pinned).
10. The recognition list: the head equals the current builder output; each older entry is a frozen string; a snapshot written by each prior
    version is still recognised; an authored agent with the built-in prompt and a different tool list is not.
11. Scripted-provider cache test: the second request of a session reads at least 90 % of region, system and tool tokens from cache, and from
    the third request at least 90 % of the previous request's tokens up to the second marker (targets of the baseline harness; real-provider hit
    rates are measured, never claimed).

### Open decisions of this section

Each is a proposal of the drafting pass, not a maintainer ruling.

| Id | Question | Proposal |
|---|---|---|
| OD-SES1 | Who frames and sanitises a section | the host frames each section with a nonce and sanitises it; the engine has no nonce source and does not sanitise again |
| OD-SES2 | Whether `relavium agent run` receives the region | no: it passes `'none'` (resolved by [unit 1](../../roadmap/phases/mvp-5/unit-1-request-foundation.md) OD-U1-4) |
| OD-SES3 | The budgets of the `rules` section and of the active set | unit 5's design review; its plan proposes a separate 8,000-token pool for the active set |
| OD-SES4 | The exact rendered sentence of the tail observation | the field set and vocabularies above are the contract; the sentence is a constant pinned by tests and fixed by unit 1 |
| OD-SES5 | When a `session_active_context` row is written | **closed**: in the activating turn's own transaction, so a rolled-back turn leaves none |
| OD-SES6 | How the conditional tools reach the effective grant | unioned at every build, not frozen in the snapshot; units 4 and 5 confirm the mechanism |
| OD-SES7 | Who emits the two session events | the host that owns the work, through the session event sink; the engine emits neither |
| OD-SES8 | Whether a model reseat emits `session:context_loaded` again | yes, from the held bundle under the new model's ceiling |

**Evidence boundary.** Nothing in this section was run. The token figures are default budgets and targets, not measurements; unit 1's offline
baseline harness measures them before any is relied on.

## Tools, secrets, and security scope

A session uses the **same** tool surface as a workflow agent: the built-in `ToolRegistry`
([built-in-tools.md](../shared-core/built-in-tools.md)), the same FS-scope tiers, and the same
mandatory guardrails (`run_command` allowlist; `git_commit` behind approval). Per
[ADR-0029](../../decisions/0029-tool-policy-hardening.md):

- a session inherits the agent's tools and may only **narrow** them, never escalate;
- a `secret`-typed value is **never interpolated** into a prompt or tool text;
- Legacy `context.variables` remains readable in stored records; fresh data follows
  the [named-invocation contract](#named-invocation-data-mvp-6-step-3).
  Both channels must carry plaintext only and exclude secret values. Provider keys and MCP named credentials use their keychain-backed
  resolvers. Workflow `secret` inputs have a separate [caller-supplied admission contract](workflow-yaml-spec.md#inputs);
  this does not authorise putting resolved credentials in session `context.variables`;
- `http_request` / MCP egress is subject to the same SSRF policy as a workflow.

The user's own **conversational content** typed into a session is the user's data: it is persisted in
the `history.db` (on the CLI surface, **unencrypted at rest**, guarded by `0600`/`0700` OS permissions per
[ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md); the desktop's SQLCipher-encrypted store
is a separate surface) and is *not* a managed secret — this boundary is stated in
[security-review.md](../../standards/security-review.md).

## Events

A session emits on the **`session:*` namespace** — its single canonical home is
[sse-event-schema.md](sse-event-schema.md#session-event-namespace), which defines the `SessionEvent`
union, the shared base envelope, and `sequenceNumber` gap-detection. The **steering** events
(`agent:directive_injected` / `agent:context_compacted` / `agent:context_cleared`) are **reserved**
in Phase 1; the steering channel narrative lives in
[agent-sessions.md](../../architecture/agent-sessions.md).

## Export to workflow

Per [ADR-0026](../../decisions/0026-session-export-to-workflow.md), a session exports to a
`.relavium.yaml` **scaffold** that the author reviews before committing:

- eligible completed logical turns become a **linear chain of `agent` nodes**, in order, carrying the
  agent binding, resolved prompts and the deduplicated union of resolved structural tool names,
  per [ADR-0095](../../decisions/0095-what-an-agent-session-remembers-across-turns.md) §1 and §3.
  An empty terminal assistant text still completes a turn; tool preambles do not create extra nodes;
- the **eligible transcript is preserved in the workflow's durable `metadata` field**, including
  content-free tool structure and user/terminal assistant text. It survives parse → serialize
  round-trips. Tool arguments/results are excluded, while user-authored and assistant text can
  contain sensitive content. Prompt interpolation neutralisation does not redact that text;
- parallel / conditional / loop structure is **not** auto-inferred — the author adds it on the canvas.

Apply [the origin check](#origin-of-delegated-messages) to intact exchanges first.
Skip automatic deliveries and omit direct evidence and typed derivatives from
metadata. For a message with attachments, the step uses only the person's
instruction. Refuse a broken binding, an explicit export restriction or an
ambiguous legacy delivery. A retained reply can still quote a report.

Successful CLI `chat-export` writes a fixed continuity/review notice to stderr, including
in JSON mode. It also warns that historical agent snapshots may need edits to pass current
authored validation before running. Live `/export` renders the same notice in the interactive chat/Home transcript
and uses stderr on plain/JSON drivers; the machine event stream is unchanged. A scaffold does not recreate the
session's working context: summarised, trimmed or omitted context may not transfer, and no raw
model-issued tool arguments/results are available to restore. Historical persisted turns and
content-free tool structure are mapped as below. Retained user/assistant text, `@` attachments,
`!` output and authored agent literals still require review before running or committing. The
notice does not redact them, and there is no raw-tool-content export opt-in.

The export **produces** the format owned by [workflow-yaml-spec.md](workflow-yaml-spec.md); the
**mapping** (session turn → `agent` node, transcript → metadata) is the contract owned here. The
desktop "Export to Canvas" affordance and the CLI `relavium chat-export` both drive this one contract.
The CLI refuses to write a scaffold above the [workflow node ceiling](workflow-yaml-spec.md#admission-ceilings) and retains the conversation.

**Precise mapping (1.Z).** Given a loaded `AgentSessionRecord` + its ordered `SessionMessage[]`, the
exporter builds a `WorkflowDefinition` deterministically (no wall-clock / randomness, so the artifact is
reproducible; snapshots satisfying current authored validation round-trip):

- **Nodes** — a single `input` node (`id: input`), then **one `agent` node per eligible completed logical turn** in
  `sequenceNumber` order (`id: turn-1`, `turn-2`, … — 1-based), then one `output` node (`id: output`). A
  *logical turn* begins at its user row and ends at its terminal assistant text part (empty text counts).
  Preserved nontrailing legacy bare-user text prefixes the next completed prompt; it creates no extra node.
  Structural tool preambles/results do not create nodes. An interrupted exchange is omitted from the chain
  and remains in metadata when eligible. Each `agent` node carries `agent_ref` = the session's `agentSlug`;
  `prompt_template` = the user text, with interpolation openers neutralised (omitted if empty);
  `tools` contains the distinct exportable names in the structural calls.
  Exclude private context and interactive capabilities, including
  [`ask_user`](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md),
  delegated tasks, interactive authoring and the [chat Web tools](../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md).
  Calling `http_request` or `web_search` in chat cannot establish a workflow
  grant. Apply the same rule to `mcp_` attachments in a recorded built-in
  chat, including guided search. These bindings belong to the invocation.
  Authored MCP tools retain their normal workflow mapping.
  Keep only structural Web and built-in attachment receipts, with zero input and result byte
  counts. An interactive-only turn emits an explicit empty tool list.
  A prose turn also emits an empty list if omission would inherit Web tools
  from the saved agent.
  Remove interactive and private context tools from the embedded agent too. Preserve an explicit empty list when all grants were removed.
  The fixed unresolved `unknown_tool` marker never becomes a grant. No
  `model`/`temperature`/`max_tokens`/`retry`/`output_schema` are emitted — those are authoring concerns the
  user adds on the canvas, not replay fields.
- **Edges** — a straight linear chain `input → turn-1 → … → turn-n → output` (just `{ from, to }`); when a
  session has no completed turn the chain is `input → output`. No parallel/conditional/loop edges (ADR-0026).
- **Saved chat identity** follows [ADR-0243](../../decisions/0243-keep-chat-names-separate-from-workflow-identity.md).
  The CLI supplies the [stable export seed](../shared-core/database-schema.md#saved-names-and-deleted-chats).
  The first retained user turn fixes its local label or the ID fallback.
  If an export publishes first, the writer fixes the fallback before file
  I/O. A preview or denial fixes nothing, and a later file error leaves the
  choice fixed. Manual names never change this input. Review binds the
  session, project, transcript and destination. For older records the
  project writer also checks existing file ownership by session ID.
  It checks the original fixed text against current title display rules
  before deriving or showing a project path, even after a rename.
  Unverified text, conflicts and incomplete ownership checks prevent a
  project write. A manual rename cannot authorize it. That ownership
  scan parses the whole catalog, so a legacy scaffold must pass the same
  parser before preview or publication. If a historical agent needs repair,
  preserve it with `relavium chat-export <sessionId> --out <path>` outside
  the catalog and review the file before adding it.
- **Workflow `id`** — deterministic ASCII kebab-case, matching `kebabIdSchema`. The input label (the saved seed for CLI chats) undergoes
  NFKD compatibility decomposition, combining-mark removal, lowercase and explicit dotless-i (`ı` → `i`)
  and sharp-s (`ß` → `ss`) mappings; other non-ASCII runs become separators. The resulting slug is limited to
  128 characters with no trailing separator. This is not universal transliteration. An absent or unusable
  title uses `exported-session-<session-id>` when the session id is legal lowercase kebab-case and at most
  111 characters (ordinary UUIDs survive unchanged). Other external ids use `exported-session-id-` plus
  four-digit hexadecimal UTF-16 encoding of their first 24 code units. Generated workflow ids are bounded
  and renameable, not guaranteed unique: normalisation and truncation can collide. Full original identity
  stays in metadata. `relavium chat-export` defaults to `<sessionId>.relavium.yaml`.
  Live `/export` uses the first available slug derived from that seed (`<slug>`, `<slug>-2`, …) for both
  the workflow id and the file stem in `.relavium/workflows/`. It may update its own earlier
  export after verifying session ownership. The canonical `.relavium` directory must stay
  strictly below the real project directory at both preview and publication.
  The popup binds its first preview to the project, marker and destination directories,
  the workflow id and the identity of any earlier export. If a directory or file changes,
  it asks for a new review. The confirmed write cannot fall through to a different slug.
  Directory checks narrow the race between a check and the actual filesystem operation.
  They do not provide a descriptor-relative atomic write.
- **`agents`** — the session's frozen `agentSnapshot` (an inline `Agent`) is emitted as the sole `agents[]`
  entry so `agent_ref` resolves. For an opted-in session, the exporter materializes the authored
  system prompt and removes `session_context`; it does not replay or copy named invocation data.
  Historical snapshots retain their ordered fallback entries and attempt
  budgets even when current [authored admission](agent-yaml-spec.md#retry-vs-fallback) rejects them
  (for example, repeated model/provider tuples). Such a scaffold requires deliberate author repair
  before it parses/runs; export never silently deduplicates the frozen agent or rewrites history.
  When no snapshot was captured, `agents` is omitted and `agent_ref` resolves
  against the workspace agent registry at author time (the file still parses — `agent_ref` resolution is the
  engine's job, not the schema's).
- **`metadata`** — the full persisted transcript, including content-free tool structure — **except the stored `ask_user` question records** ([ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md)): a tool row's `ask` field is dropped from the exported rows, because an exported workflow is meant to be committed and shared and a question/answer is not provenance of it — under a single reserved key: `metadata.relaviumExport = { source:
  'session', sessionId, agentSlug, title?, createdAt, updatedAt, messages: SessionMessage[] }`. It is a real
  schema field (`z.record`), so it survives parse → serialize round-trips.
- **Determinism + exclusions** — the YAML emitter (1.Z, `serializeWorkflow`; 1.L is parse-only) sorts map
  keys alphabetically and preserves array order, so `parse → serialize` is byte-stable. The strict
  `SessionContentPart` transcript refuses raw model-issued tool arguments/results and continuation
  signatures ([ADR-0095](../../decisions/0095-what-an-agent-session-remembers-across-turns.md)). User
  conversational text remains user data in the export.

## Validation and persistence

- Validated against `AgentSessionSchema` / strict `SessionMessageSchema` / `SessionContextSchema` (Zod, in
  `@relavium/shared`) — invalid input fails fast, like every other authored/runtime contract
  ([ADR-0023](../../decisions/0023-strict-authored-yaml-validation.md)).
- Persisted in the global `history.db` (`agent_sessions` + `session_messages`; on the CLI surface
  unencrypted at rest, `0600`/`0700`-guarded per [ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)); the DDL is
  canonical in [database-schema.md](../shared-core/database-schema.md). Credential retrieval uses the OS
  keychain and does not copy application-held keys into rows, messages or event payloads
  ([keychain-and-secrets.md](../desktop/keychain-and-secrets.md)); this is distinct from the sensitive
  content a user can supply in their conversation.

The session store also validates every denormalized metadata field against the canonical body on
write and read. A text projection must equal its canonical text; structural `toolCalls` must equal
the canonical call parts; `name` and `toolCallId` must match the appropriate single part; `finishReason`
is a fixed stop-reason value on an assistant row. Unknown fields and malformed JSON are refused with
fixed boundary errors. This prevents metadata from becoming a second tool-content channel. User
conversational text, including `!` output and `@` file injection, remains user data at rest.

## Usage coverage through session lifetime

A shipping persisted host attaches a required usage writer independently of its optional cost governor. Fresh creation alone establishes a complete-zero basis; resume/reseat explicitly adopt the existing owner and preserve pending, unknown and historical uncertainty. Pending acknowledgement precedes conversational, tool-round and summariser invocation. Complete actual money and coverage resolve atomically through one direct writer, rather than a second bus subscriber. The CLI waits for retained producers and accounting writes before closing that writer or SQLite. One-shot agent runs use an opaque hidden owner without a transcript or resume privilege.

Public cost completion follows that direct writer's acknowledgement. The persisted host refreshes the
amount, missing-price count and coverage together at accounting and lifecycle boundaries, including
the next turn after resume/reseat; construction-time counters cannot overwrite a newer durable sum.
Content frames reuse the cached projection. The [event contract](sse-event-schema.md#the-runevent-union)
owns the acknowledgement, projection-failure and uncertainty rules.
