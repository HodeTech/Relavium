# Tool Registry & the `ToolHost` Seam

- **Status**: Stable ([ADR-0037](../../decisions/0037-engine-tool-execution-boundary.md) is Accepted)
- **Canonical home**: the contract for the engine-side `ToolRegistry` + dispatch in `packages/core` (`@relavium/core`) and the host-injected `ToolHost` capability seam it performs side effects through — workstream **1.T**
- **Related**: [../../decisions/0037-engine-tool-execution-boundary.md](../../decisions/0037-engine-tool-execution-boundary.md) (the decision), [../../decisions/0029-tool-policy-hardening.md](../../decisions/0029-tool-policy-hardening.md) (the guardrails), [built-in-tools.md](built-in-tools.md) (the tool catalog + the concrete result-bounding / config-only-param shapes), [node-types.md](node-types.md) (the `tool_config` / `agent_config` blocks that carry `parameters` / `input_mapping` / `output_mapping`), [mcp-integration.md](mcp-integration.md) (the MCP tool transport, 2.R), [llm-provider-seam.md](llm-provider-seam.md) (the canonical `ToolDef` the `ToolNormalizer` lowers), [../contracts/sse-event-schema.md](../contracts/sse-event-schema.md#error-code-taxonomy) (`agent:tool_call` / `agent:tool_result` payloads + the `tool_denied` / `tool_failed` codes), [../../standards/security-review.md](../../standards/security-review.md#prompt-injection-posture) (the untrusted-data + SSRF + secret rules), [../../standards/error-handling.md](../../standards/error-handling.md) (the retryable/fatal mapping), [../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md) (the sibling `ExecutionHost` seam + the single event-translation point), [../../decisions/0031-llm-seam-shape-amendment-multimodal-io.md](../../decisions/0031-llm-seam-shape-amendment-multimodal-io.md) (durable media handles)

This page is the **one canonical home** for the tool-execution *contract* — how the engine registers a tool, resolves it, assembles and validates its effective arguments, enforces [ADR-0029](../../decisions/0029-tool-policy-hardening.md)'s guardrails, performs the side effect through the host, bounds the model-facing result, and marks it untrusted. The *why* (the engine↔host boundary, the policy/mechanism split) lives in [ADR-0037](../../decisions/0037-engine-tool-execution-boundary.md); the *tool catalog* (the built-in catalog, their return shapes, FS scope tiers, and the concrete result-bounding thresholds) lives in [built-in-tools.md](built-in-tools.md). This file is the dry reference its consumers (the 1.T registry, the 1.O `AgentRunner`, the 1.V `AgentSession`, each surface's `ToolHost` wiring) bind to. Where any other doc names a tool-dispatch rule it links here and never restates it.

> **The one rule that shapes everything here.** `@relavium/core` has **zero platform-specific imports** (CLAUDE.md rule 5). Filesystem, process, network, OS and media-store I/O stay behind host capabilities; `invoke_agent` is engine-internal. The engine owns **policy + dispatch** (pure); the **mechanism** is injected as a `ToolHost`, the same purity seam as `ResolverCapabilities.readFile` (1.L2) and the injected HTTP transport ([ADR-0018](../../decisions/0018-desktop-execution-and-rust-egress.md)). The TypeScript shapes below are the canonical interface the implementation mirrors.

## The `ToolDef` — a registered tool

A tool is registered as a `ToolDef`: its identity, an **executable** args validator (not just a JSON Schema), its guardrail/capability classification, and a pure `dispatch` that runs against the injected host.

```ts
/** Exact-match registry key. Built-ins use the fixed catalog ids; MCP ToolDefs are host-side assembled (2.R, ADR-0052). */
type ToolId = string; // e.g. 'read_file' | 'run_command' | 'mcp_{server}_{tool}' | 'plugin_{pkg}_{tool}'

interface ToolDef<Args = unknown, Result = unknown> {
  readonly id: ToolId;
  readonly source: 'builtin' | 'mcp' | 'plugin';
  readonly description: string;

  /**
   * The EXECUTABLE args validator AND the source of truth for the parameter shape — a Zod schema's
   * `parse` (Zod is already a `@relavium/core` dependency; no new dep). It validates the COMPLETE
   * effective argument set (model + `input_mapping` + config-only), not just model args, and throws
   * `ToolArgsInvalidError` on a miss. A bare `JSONSchema7` is data, not a validator — it cannot gate
   * dispatch, so it is never the validation mechanism.
   */
  parseArgs(raw: unknown): Args;

  /**
   * The LLM-VISIBLE projection of the parameter shape — and ONLY this — is what the `ToolNormalizer`
   * (1.E) lowers to each provider's wire shape; a model can supply only these. Derived from the
   * LLM-visible subset of the args schema (an in-house emitter or a hand-maintained projection),
   * excluding every `configOnlyParams` entry. Typed `JsonSchema` (= `Readonly<Record<string, unknown>>`,
   * exported by `@relavium/core`) — opaque data the engine carries, NOT the `@types/json-schema`
   * `JSONSchema7` type (the engine never imports it).
   */
  readonly llmVisibleParams: JsonSchema;

  /**
   * Names of CONFIG-PINNED parameters: their VALUES come from the node's `tool_config` / `agent_config`
   * block ([node-types.md](node-types.md)) via `ctx.config`, are merged at dispatch (config wins), and
   * NEVER appear in `llmVisibleParams` — a model argument can never override one (a pinned root path /
   * base URL / timeout the model can't touch).
   */
  readonly configOnlyParams?: readonly string[];
  /** Explicit pure field selection; absent means name-only, never enumerate arguments. */
  readonly preview?: (args: Args) => ToolPreview;
  /** Trusted first-party filesystem preparation; invocation is read-only, before approval. */
  readonly prepare?: (
    args: Args,
    host: ToolHost,
    ctx: ToolDispatchContext,
  ) => Promise<ToolPreparedCall<Result>>;
  readonly requiresFsMethod?: 'findFiles' | 'searchFiles' | 'prepareWrite';
  // The dispatch-context delegate this tool needs; a surface that wires none is never offered the tool (CR-73).
  readonly requiresDelegate?: 'invokeAgent' | 'mediaRead' | 'askUser';
  // A pure function of THIS tool's own result that replaces the derived `outputSummary` (built-ins only, ≤ 64 printable ASCII
  // characters, else `completed`). See the registry-owned outcome summaries below for workflow delegates.
  readonly displaySummary?: (result: Result) => string;
  // A pure, total function of the VALIDATED args and THIS tool's own result that builds the question record the call leaves in the
  // session (built-ins only; the registry re-validates it against `SessionAskRecordSchema` and drops it on a throw or a refusal).
  // `ask_user` is the one user (ADR-0133); its output rides `ToolDispatchOutcome.ask`, never an event.
  readonly askRecord?: (args: Args, result: Result) => SessionAskRecord | undefined;
  readonly effect?: (args: Args) => EffectTier | undefined;
  readonly duplicationBenign?: boolean; // trusted built-ins only; see effect-journal.md §3

  readonly policy: ToolPolicyClass;

  /**
   * Where this tool's guardrail target lives in the effective args, so the registry enforces the
   * allowlist generically: a `spawnsProcess` tool returns the resolved command — its `argv` (compared
   * element by element with each exact `allowedCommands` entry) and the space-joined `command` string (read by
   * `allowedCommandGlobs`); an `http` egress tool returns the `url`. Omitted ⇒ no target
   * (the generic allowlist check is skipped — e.g. a pre-approved `git_status` or an `os`/delegate tool).
   * SECURITY: a `spawnsProcess` / `egress:'http'` tool that omits this has its allowlist check silently
   * skipped (fail-open) — supply it, or pin the model-controlled args as config-only. A target that supplies a
   * `command` but no `argv` fails CLOSED: the registry treats `command` as one program name, so a multi-token
   * entry can never match it.
   */
  readonly policyTarget?: (args: Args) => PolicyTarget; // { command?: string; argv?: readonly string[]; url?: string; path?: string }

  /**
   * Pure dispatcher: validated+merged effective args in, the FULL result out. Performs side effects
   * ONLY via `host`; never imports `node:*`/`fetch`. Threads `ctx.signal` (cooperative cancel). The
   * model-facing bounding (built-in-tools.md) is applied by the pipeline AFTER `output_mapping`, never
   * inside `dispatch`, so the full result reaches workflow state intact.
   */
  dispatch(args: Args, host: ToolHost, ctx: ToolDispatchContext): Promise<Result>;
}

interface ToolPolicyClass {
  /** Needs the FS scope tier — `read_file`, `write_file`, `list_directory`. */
  readonly fsScoped: boolean;
  /**
   * The fs operation is a WRITE (`write_file`), not a read. `fsScoped` alone is `true` for reads AND
   * writes alike, so it cannot tell `write_file` from `read_file`; this additive discriminator is the one
   * the per-tool approval needs to gate writes ([ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md) EA3)
   * and the `fs-write` `ActionClass` [ADR-0041](../../decisions/0041-external-action-governance-seam.md) proposes —
   * landed once, credited to both. Absent/false ⇒ a read-only fs tool (never governed by approval).
   */
  readonly fsWrite?: boolean;
  /** Spawns an OS process under the `allowedCommands` allowlist — `run_command`, `git_*`. */
  readonly spawnsProcess: boolean;
  /** Outbound egress — DISCRIMINATED by kind, because the three paths have different policies. */
  readonly egress?: 'http' | 'search' | 'mcp';
  /** An OS-integration action — `read_clipboard` (an un-jailed read of ambient, secret-bearing OS state) /
   *  `notify`. A governed action class (ADR-0057 §security review): gated by the interactive approval floor,
   *  never merely the advertise-filter. Absent/false ⇒ not an os action. */
  readonly os?: boolean;
  /** Requires a human-gate approval in an automated workflow before it may execute — `git_commit`. */
  readonly requiresGateApproval: boolean;
}
```

The canonical `ToolDef` that crosses the `@relavium/llm` seam to a provider is the leaner
`{ name, description?, parameters }` shape ([llm-provider-seam.md](llm-provider-seam.md)); the
`ToolNormalizer` (1.E) lowers `id` → `name` and `llmVisibleParams` → `parameters`. **`configOnlyParams`
never crosses the seam** — that is the point.

## The `ToolHost` capability seam

The host (CLI / VS Code Node host, desktop Rust commands, Phase-2 cloud worker) injects a `ToolHost`.
Every method is the engine's only path to a side effect. Each capability is **optional**: a tool whose
capability is absent fails with a typed `ToolUnavailableError` (never a crash, never a platform import
sneaking into the engine) — exactly as an absent `ResolverCapabilities.readFile` fails the `read_file`
interpolation filter.

Prepared file diffs use `yieldControl` at bounded work intervals so host input and deadlines can run.
The host must resolve it after an event-loop turn; if it is absent when a diff needs to yield, preparation
fails closed and releases its handle before approval or journaling.

```ts
interface ToolHost {
  readonly yieldControl?: () => Promise<void>; // resolves after a host event-loop turn
  readonly fs?: FsCapability;            // file read/write/list, jailed to the active FS scope tier
  readonly process?: ProcessCapability;  // process spawn — host-resolved executable + base env; shell:false
  readonly egress?: EgressCapability;    // outbound HTTPS — shared SSRF primitive; host-resolved credential ref
  readonly os?: OsCapability;            // clipboard / native notification
  readonly mcp?: McpCapability;          // MCP client transport (ADR-0034; wired at 2.R)
  readonly outputStore?: ToolOutputStore; // host-scoped bounded spill for over-ceiling results (below)
}

interface ProcessCapability {
  /**
   * Spawn an already-authorized command (the allowlist admitted it, or in an interactive chat the person approved it) with **`shell: false`**. The HOST resolves the executable
   * (platform PATH lookup — `npm`/`git` are unresolvable without it) and supplies the platform-minimal
   * base environment, then merges ONLY the engine-declared extra vars under an audited allowlist —
   * **never** the full ambient `process.env`. The engine cannot build a platform base env (it is
   * platform-free), so env construction is the host's job; the engine supplies the *policy* (the
   * allowlist-checked command + the declared vars) and the host enforces the FS scope tier + a
   * CPU/mem/time budget. stdout/stderr/exit are untrusted.
   */
  spawn(command: string, args: readonly string[], declaredEnv: Readonly<Record<string, string>>,
        opts: SpawnOpts, signal?: AbortSignalLike): Promise<ProcessResult>;
}

interface ToolHostCallOptions {
  readonly retainWork?: <T>(factory: () => Promise<T>) => Promise<T>;
}

interface McpCapability {
  call(input: McpCallInput, signal?: AbortSignalLike, options?: ToolHostCallOptions): Promise<unknown>;
}

interface EgressCapability {
  /**
   * Perform an outbound HTTPS request the engine has ALREADY policy-checked (per egress kind, below).
   * The host implementation MUST run the one shared SSRF range-primitive (block
   * private/loopback/link-local/metadata/CGNAT; DNS-resolve + connect-by-validated-IP +
   * per-hop-redirect-revalidate — security-review.md). A `credentialRef` is an OPAQUE secret-store
   * reference (the `web_search` provider key, an auth header value) the host resolves and attaches
   * INSIDE its trusted boundary — the ADR-0006/0018 key-reference pattern, so the raw secret never
   * enters the engine / WebView. v1.0 bounding is applied post-hoc by the registry over the in-memory
   * `EgressResponse.body`; a future `maxBytes` on `EgressRequest` (with 1.AE) enables source-side truncation.
   * Ships feature-flag-OFF until the shared primitive lands at 1.AE.
   */
  fetch(request: EgressRequest, signal?: AbortSignalLike, options?: ToolHostCallOptions): Promise<EgressResponse>;
  // EgressRequest = { method, url, headers, body?, credentialRef?: string }
}

interface ToolOutputStore {
  /** Spill an over-ceiling result within its host-owned lifetime; return an authorized handle + byte length.
   *  Reclaim after actual producers join. A genuinely streamed huge source is bounded by its host capability
   *  at the boundary (returning an already-bounded payload); this spills the in-memory result a
   *  `dispatch` returned, so the engine hands the model a preview + the spill handle, not the full bytes. */
  spill(text: string, limits: ToolResultLimits, signal?: AbortSignalLike): Promise<SpilledResult>;
}
```

> **Sibling seams, one host.** `ToolHost` is a distinct seam from [ADR-0036](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md)'s `ExecutionHost` (persistence / clock / transport) and from 1.L2's `ResolverCapabilities` (the `read_file` filter). The host wires all of them; in Phase-2 cloud the relocated `ExecutionHost` provides the `ToolHost`. None is folded into another — each stays minimal and auditable.

Both discovered MCP tools and `mcp_call` forward `ctx.hostCallOptions` separately from their
validated arguments. The trusted optional capability registers transitive transport work before
entry; it is never authored or serialized. The [MCP lifetime contract](mcp-integration.md#invocation-and-transport-lifetimes)
owns SDK request/handler custody and native-close acknowledgement.

### Native process completion

The CLI process host rechecks cancellation at actual native spawn, after executable/cwd
resolution and argument/environment copying. Cancellation during those asynchronous steps
refuses entry; attaching a listener afterwards cannot observe an abort that already happened.
The existing command allowlist, jailed cwd, minimal environment and `shell: false` remain the
normal admission requirements.

For a child that was created, the host Promise settles only after the actual native `close`
event acknowledges the child and its stdio lifetime, including failed spawn. An `error` records
its fixed failure reason and starts process-group cleanup once; it does not certify closure or
remove timeout/abort listeners early. A repeated kill error cannot recursively start cleanup.
Cancellation retains precedence when an error also arrives. This follows the installed
[Node child-process contract](https://github.com/nodejs/node/blob/v22.23.1/doc/api/child_process.md#event-close)
and [ADR-0103](../../decisions/0103-a-paused-run-hands-off-its-local-producers-before-its-host-closes.md).
It establishes this host's local child lifetime, not complete workflow host departure or
termination of remote work.

### HTTP producer completion

At actual agent execution, the runner supplies transient `hostCallOptions` from its local
receipt-lifetime registration. The prepared dispatch context cannot supply this authority; actual dispatch explicitly
clears any runtime field when execution supplied no retainer.
The ordinary `http_request` and `web_search` implementations forward
it as the separate third `fetch` parameter. The controlled chat profiles
also pass the work owner to their bounded transports. It never
enters `EgressRequest`, tool arguments, provider request data or a durable event. The hook
owns raw work and does not authorize a new effect, money operation or fresh I/O after a
refusal. Standalone hosts may omit it.

A tool-local host retention refusal crosses registry error classification only as a fixed,
private marker. The original opaque value remains in private identity storage and is restored
before conversational tool recovery or diagnostic events. Pre-entry refusal invokes no raw
factory; post-entry refusal keeps already-entered work owned. Genuine synchronous factory
faults retain ordinary tool classification. The captured turn reports host-origin provenance
and known usage without reflecting, serializing or treating that cause as a model-correctable
failure.

The CLI text-egress host registers the complete credential/request operation before entry.
The shared DB mechanism separately registers the raw DNS/connection/body operation before
racing its bounded timeout. Already-aborted work does not enter, and a DNS answer arriving
after cancellation cannot open a native connection. An entered operation remains owed until
its actual Promise settles even when the caller has already received a timeout or terminal.
Existing URL, IP, port, header and redirect policies remain the admission authority.

The native Node opener also registers its created request independently of the header
Promise. Headers, errors and `destroy()` do not acknowledge completion: both the native
`ClientRequest` and its owned `IncomingMessage` must emit `close`. A reusable pooled socket
is host infrastructure; this contract covers the request and its response, rather than
claiming that every pooled socket has physically closed. A trusted retention refusal keeps
its exact opaque identity without throwable reflection. If it happens after native entry,
the abandoned header Promise is still observed while the already-entered close lifetime
remains owned. Ordinary I/O faults retain their fixed, secret-free diagnostics.

These HTTP controls cover shipped agent/registry dispatch with both reference and SQLite
host fences. They do not yet certify MCP's transitive sends/readers, media polling, all engine
actors, final receipt health, public departure or acknowledged CLI teardown; those remain
[ADR-0103](../../decisions/0103-a-paused-run-hands-off-its-local-producers-before-its-host-closes.md)
implementation obligations.

## Resolution & the dispatch lifecycle

`registry.dispatch(toolCall, ctx)` runs a fixed, pure pipeline. **Security order matters:** the
effective argument set is assembled *before* the guardrail checks, so a policy never runs on
half-populated args (a `tool` node has no model args — every value arrives via `input_mapping` — so a
policy that ran before assembly would inspect nothing and a command allowlist would be bypassed). The
host is touched once, in the middle.

0. **Reject a provider-executed call.** If `toolCall.providerExecuted === true`, reject immediately with `ToolPolicyError(reason: 'provider_executed')` **before** id resolution — the engine never dispatches a provider-executed `tool_call` (content.ts; ADR-0030/0029).
1. **Resolve by exact id, then check the grant.** Look up `toolCall.name` by **exact match** — unknown / misspelled → `UnknownToolError` listing the available ids (**never** fuzzy / nearest-name, [ADR-0029](../../decisions/0029-tool-policy-hardening.md)). Then verify the id is in `ctx.grantedToolIds` (the node's narrowed grant, 0029(b)); a registered-but-not-granted tool (e.g. a hallucinated / injected `tool_call`) → `ToolPolicyError`. The registry holding a `ToolDef` is **not** authorization to dispatch it.
2. **Assemble the effective argument set.** Start from the model-supplied args (for an agent tool-call) and/or `ctx.config.input_mapping` (for a `tool` node, where there are no model args), apply `input_mapping`, then merge `configOnlyParams` **last (config wins)**.
3. **Validate the COMPLETE effective set** via `tool.parseArgs` **and** the secret-taint check — `input_mapping`/config-derived values are validated identically to model args; a secret-tainted value reaching a non-credential arg is rejected (0029(c)). A miss → `ToolArgsInvalidError`.
4. **Enforce the guardrail policy on the EFFECTIVE args** (the resolved command / URL is now the real value): exact `allowedCommands` — each entry a command line split by the shared quote-aware tokenizer and compared to `PolicyTarget.argv` **element by element** ([ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §3: `cat a b` admits `["cat","a","b"]`, never `["cat","a b"]`) — (+ opt-in `allowedCommandGlobs`, matched against the space-joined `PolicyTarget.command`; deny-all-empty); per egress kind (table below); `git_commit` refused unless `ctx.gateApproved`. A denial → `ToolPolicyError` → **before any host call**. **One exception, by design** ([ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1): when `ctx.approval` is present and the call is classified a `process` action, an allowlist **miss does not throw** — it reaches step 4b as a request carrying `commandAdmitted: false`, and the host's hook decides (a regime with no hook still fails closed there). Without an approval regime (a workflow) a miss throws as above; a plain, `--json` or one-shot surface has a regime whose hook refuses every governed call.
4b. **Per-tool approval — the interactive consent gate ([ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md) EA3).** Runs only when `ctx.approval` is present (the **interactive-approval regime** — the chat path; absent ⇒ the workflow author-trust path, unchanged) and the dispatch is a **governed class**: `fsWrite`, an `egress` of any kind, an `os` action (`read_clipboard` / `notify` — the clipboard is an un-jailed exfiltration sink), or a `spawnsProcess` with a model-controlled `command` target (so the pre-approved `git_status`, which exposes no command, is **not** gated — matching step 4). The engine consults the host-injected `ctx.approval.confirm` hook with a **secret-free preview** (resolved path / command / host — never a full URL/query, never a secret); just before invoking that hook, the **engine's `confirmDispatch`** emits `agent:approval_requested` (via `ctx.approval.emitApprovalRequested`) for **every** governed dispatch reaching this gate — whether the host then prompts a human (`ask` on every governed call; `accept-edits` for everything except a workspace file edit) or decides without one (`plan` refuses with a fixed text that returns to the model; `auto` approves, except a command nothing pre-approved, which it asks about). A protected path never reaches this gate: it is refused while the write is prepared, in every mode. **Fail-closed:** under an active regime a governed dispatch *requires* a decision — an **absent `confirm` hook ⇒ denied** (`ToolDeniedByUserError`, reason `no_approval_hook`), never silently allowed, so a wiring bug cannot let `ask` mode write. A reject ⇒ `ToolDeniedByUserError` (reason `user_rejected`) carrying the existing **`tool_denied`** code (never retried; in an agent session the refusal is returned to the model as the call's result and the turn continues — [ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md), the section "Refusals that return to the model" below); an abort while prompting routes to the **cancellation** path (cancel precedence). The host's `confirm` owns the mode policy (ask / plan / accept-edits / auto), the once/always cache, and the protected-paths rule — the engine stays mode-agnostic. This composes *after* step 4 and, when an `ActionGuard` ([action-guard-seam.md](action-guard-seam.md)) is also injected, *alongside* it (the org governor's `decide`/`commit` and the user's `confirm` each only further restrict).
5. **Call the host capability** (the single side effect), threading `ctx.signal`. Absent capability → `ToolUnavailableError`; an `AbortSignal`-origin failure → the **cancellation** path (`cancelled`, never `tool_failed` — preserves ADR-0036 cancel precedence); any other host throw → `ToolExecutionError`. A host capability MAY itself throw a typed `ToolDispatchError` subclass for a **deterministic host-side denial** (e.g. the CLI `fs` arm throwing a `tool_denied` when a path escapes the FS scope tier, or `ToolUnavailableError` for a read-only fail-close) — the registry passes any `ToolDispatchError` through **verbatim**, exactly as it does an engine-side `ToolPolicyError`, so such a denial is fatal (never burns the node-retry budget); only a *raw* host throw becomes the retryable `ToolExecutionError`.
5b. **Split off a media attachment**, if the dispatch returned one (`CR-50`,
   [ADR-0089](../../decisions/0089-media-correctness-four-boundaries.md) §1). A tool that answers with media
   returns a private-symbol envelope pairing an ordinary result with handle-only `DurableMediaPart`s; the
   split happens HERE, at the dispatch boundary, so every step below sees the plain result and never the
   envelope. The parts leave on `ToolDispatchOutcome.mediaAttachments` (branded untrusted) and the turn loop
   delivers them on one synthesized `user` message after **all** of the response's tool results. Only
   `read_media` produces one today. A **journaled** (tiered) dispatch returning an attachment is REFUSED:
   the journal round-trips JSON, so a replay would restore the result and deliver no media.
6. **Apply `output_mapping` to the FULL result** → workflow state gets the real value, never the bounded preview.
7. **Bound the model-facing result** (§Result bounding and spill-to-file) from the result via `ctx.limits` + the host `outputStore` — over the ceiling the model gets a preview + a spill handle, the full result still flows to `output_mapping`.
8. **Mark the result untrusted** (§Untrusted-data taint) and hand the structured `tool_call` / `tool_result` data + its taint/secret markers to the bus's single translation point ([ADR-0036](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md)) for `agent:tool_call` / `agent:tool_result` emission.

The durable [effect bracket](effect-journal.md) prepares a tiered call after approval and settles it
after model-facing bounding. Its prepare carries the journal projection of the effective arguments;
when that projection has not settled within three passes (credential-shaped text with no stable
redacted form, [built-in-tools.md](built-in-tools.md#finite-diagnostic-credential-masking)), or when two
member names of one object project alike and would leave one member for two argument sets, the call
is refused with a loop-correctable `ToolArgsInvalidError` before anything is prepared or dispatched. It
names the affected arguments through the same masker, since an open schema lets the model choose an
argument's name. Immediately before step 5, after any asynchronous approval and preparation,
the registry invokes the optional trusted `ctx.beforeDispatch(toolId, target)` synchronously for **every actual
dispatch**, including unjournaled tools. No asynchronous work may occur in that hook. It uses the resolved
registry id and the [frozen target](#proposed-wave-3-http-authority-and-secret-provenance).
Existing callbacks can ignore the second argument. A retained-result replay skips this hook.
A refusal proves no dispatch started. The registry discards a prepared claim.
If discard fails, the claim remains unresolved. This admission
check does not guard settlement of an effect that already started. Session hosts use it to enforce their
live durability latch independently of journal tier or cached effect identity.

A trusted editing host can additionally supply `beforeLocalDispatch`
for one [integration operation](../../decisions/0293-bind-integration-evidence-to-one-reviewed-candidate.md).
It runs synchronously after the ordinary guard at each dispatch or
release check. The registry admits a direct built-in replacement with
no append or directory creation, or a built-in command without
environment, timeout or working directory overrides. Other calls on
that restricted context fail closed. Pass the same frozen target,
including the literal argument vector for a command. Require the
[prepared session claim](effect-journal.md) for this dispatch.
The slot and tool must match. The host also checks the physical
row, session, turn and current candidate. A managed command uses
the same claim at the second check immediately before release.
A missing or different claim blocks dispatch. A different row at
settlement leaves the effect uncertain. The registry adds a private
`commandOutcome()` reader to that dispatch. It can report a pre-spawn
toolchain release denial after discard or the committed integer exit
before output mapping. Until then it returns no result. Bind the
independent test observation to this exact in-process claim. Refuse
an inconsistent exit, a copied claim or an observation carrying its
own operation, command or candidate. For a replacement
also pass the parsed content privately to the host for comparison with
the approved bytes. Keep this check local and out of events and
diagnostics. No permission comes from this hook. Replay skips both
guards and cannot confirm a new integration effect.

> **Loop-correctable vs terminal.** `UnknownToolError` and `ToolArgsInvalidError` are **thrown** by the registry; the agent loop (1.O) **catches** them and synthesizes a correctable `isError` `tool_result` (from the secret-free `error.message`) so the model can fix its call, within a **bounded correction budget** it owns — escalating to a node `ErrorCode` only when that budget is spent. A `ToolPolicyError` is structurally fatal (`tool_denied`) and **never** fed back as a correctable result (re-asking a denied tool just burns budget), with **one Step-14 exception**: a `recoverable` SCOPE denial (`media_scope_denied` / the fs pure scope-tier escape — refused before any side effect) IS fed back on the `recoverToolFailures` surfaces (chat / Home / one-shot `agent run`) so the model can adapt to an in-bounds path (see the `recoverable` note under the error taxonomy). A `ToolDeniedByUserError` whose reason is `user_rejected` is **also fed back** on those surfaces ([ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md), implemented in MVP-3b): the person's rejection, a mode refusal and the headless *unavailable* refusal each return as one fixed-text `isError` result and draw on the correction budget, and an identical repeat the person already declined in the turn is refused without asking again. The two wiring faults (`no_approval_hook`, `approval_error`), a revoked starting-`auto` authority and a workflow run (which never sets `recoverToolFailures`) stay fatal. See [agent-runner.md §the failure ladder](agent-runner.md). A `ToolCancelledError` maps to `cancelled` ahead of all other classifications (cancel wins).

```ts
interface ToolDispatchContext {
  readonly onToolLiveEvent?: ToolLiveObserver; // synchronous, ephemeral display only; no authority
  readonly readScope?: ToolReadScope;       // current tool-loop read evidence; never persisted
  readonly effects: EffectDispatchPort;    // REQUIRED; unwiredEffectJournal refuses journal operations
  readonly effectSlot: EffectSlot;         // engine-owned ordinal across the current tool loop
  readonly effectAttempt?: Pick<EffectAttemptId, 'providerAttempt' | 'toolCallId'>;
  readonly hostCallOptions?: ToolHostCallOptions | undefined; // trusted execution-only lifetime authority, never tool arguments
  readonly nodeId: string;
  readonly grantedToolIds: ReadonlySet<ToolId>;  // the node's narrowed grant (0029(b)); dispatch refused outside it
  readonly config: ToolNodeConfig;        // resolved tool_config/agent_config block: configOnly VALUES + input/output_mapping (node-types.md)
  readonly toolPolicy: ToolPolicy;         // resolved allowedCommands/-Globs/-Domains (@relavium/shared)
  readonly fsScope: FsScopeTier;           // descriptive host-captured tier; cannot widen the host's immutable policy
  readonly gateApproved: boolean;          // registry gate floor; both production agent producers currently pass false
  // Per-tool approval regime (ADR-0057 EA3). PRESENT ⇒ the interactive-approval (chat) path: a governed-class
  // dispatch requires `approval.confirm`'s decision, and an absent confirm is fail-closed → denied. ABSENT ⇒
  // the workflow author-trust path (unchanged). `confirm` is the host-injected ConfirmActionHook (the engine
  // defines the interface + the invocation point, the host supplies the implementation — ADR-0037-clean).
  readonly approval?: { readonly confirm?: ConfirmActionHook };
  // The effective-arg keys whose resolved value is secret-tainted (ADR-0029(c)); the registry rejects
  // any present one from tool args (re-applying the parse-time taint gate on the effective set).
  // No live authored mapping producer exists. Absent means unverified external provenance, not clean;
  // see Secret argument provenance below before activating a future mapped path.
  readonly secretArgKeys?: ReadonlySet<string>;
  readonly invokeAgent?: (nodeId: string, input: unknown) => Promise<unknown>; // engine delegate (invoke_agent); absent ⇒ ToolUnavailableError
  readonly askUser?: AskUserDelegate;      // engine delegate (ask_user, ADR-0132): the host's question card; absent ⇒ the tool is never offered
  readonly askUserTurn?: AskUserTurnState; // the per-turn skip state (no card count), built once per session turn and shared by reference; travels WITH askUser
  readonly limits?: ToolResultLimits;      // the result-bounding ceilings; absent ⇒ DEFAULT_TOOL_RESULT_LIMITS
  readonly beforeDispatch?: (toolId: ToolId, target: PolicyTarget) => void; // synchronous admission immediately before dispatch
  readonly beforeLocalDispatch?: (toolId: ToolId, target: PolicyTarget, claim: PreparedSessionEffect & { commandOutcome: () => number | 'denied' | undefined }, replacement?: string) => void;
  readonly reviewNetwork?: (args: unknown, target: PolicyTarget) => ToolPreview; // trusted local inspection only
  readonly networkReceipt?: () => {
    readonly summary: string;
    readonly failed: boolean;
    readonly sent?: boolean;
  };
  readonly signal?: AbortSignalLike;
}
```

`ctx.config` is populated by the `AgentRunner` (1.O) / DAG builder (1.M) from the node's resolved
config block ([node-types.md](node-types.md) `tool_config` / `agent_config`) — that is where the
config-only VALUES and the `input_mapping` / `output_mapping` come from. `invokeAgent` is an
**engine-provided delegate**, not a `ToolHost` capability — `invoke_agent` is pure orchestration
(dispatch another node by id), no platform I/O, no full router selection this phase. `askUser` is likewise a delegate: it carries
the host's card for `ask_user`, which the tool awaits like the approval hook but which is **not governed** (no action class,
approval, effect journal entry or cache). A `ToolDef` that dispatches through a delegate declares it in `requiresDelegate`
(`invokeAgent` / `mediaRead` / `askUser`), and a surface that wires none never offers the tool. A tool may also declare
`displaySummary`, a pure function of its own result that replaces the derived `outputSummary` (used by `ask_user` because
its result carries the person's words), and `askRecord`, a pure function of its validated arguments and its own result that builds the
record of what the person was asked and answered ([ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md)):
built-ins only, re-validated by the registry, delivered on the optional `ToolDispatchOutcome.ask` and from there into the typed
`SessionToolHistoryEntry` (never an event payload). The contract is [built-in-tools.md](built-in-tools.md#ask-the-user--mvp-3d).

### The per-tool approval seam (`ConfirmActionHook`, ADR-0057 EA3)

`ctx.approval.confirm` is the host-injected interactive-consent hook the dispatch lifecycle's step 4b
consults — the same dependency-inversion pattern as the `ToolHost` (the engine defines the interface +
the invocation point; the host supplies the implementation, so [ADR-0037](../../decisions/0037-engine-tool-execution-boundary.md)'s
tool-execution boundary holds). The host implementation owns the mode policy (ask / plan / accept-edits /
auto), the once/always cache, the protected-paths rule, and emitting `agent:approval_requested` — the
engine stays mode-agnostic and only asks "may this governed action proceed?" then honors the verdict. The
preview is **secret-free, display-only**.

```ts
/** Present on `ctx.approval` ⇒ the interactive-approval regime is active (the chat path). Absent ⇒ the
 *  workflow author-trust path (governed tools proceed under the step-4 floor, unchanged). */
interface ToolApprovalContext {
  readonly confirm?: ConfirmActionHook; // ABSENT under an active regime ⇒ fail-closed deny (no_approval_hook)
  readonly emitApprovalRequested?: (request: ToolApprovalRequest) => void; // original closed request only
}

type ConfirmActionHook = (
  request: ToolApprovalRequest,
  signal?: AbortSignalLike, // SHOULD be honored — an abort while prompting routes to the engine's cancel path
  live?: ToolApprovalLiveContext, // in-process only; never part of the durable approval request/event
) => Promise<ToolApprovalDecision>;

interface ToolApprovalRequest {
  readonly toolId: ToolId;
  readonly action: ToolActionClass; // 'fs_write' | 'process' | 'egress' | 'os' (@relavium/shared TOOL_ACTION_CLASSES)
  readonly preview: ToolActionPreview;
  /**
   * The same field selection as `preview`, UNSCRUBBED — for IN-PROCESS CLASSIFICATION ONLY (#91). A host that
   * classifies the target (the CLI's auto-mode protected-path check) must read this, never `preview`, because
   * the scrub can turn a protected path into an unprotected-looking one. Deliberately ABSENT from the
   * `agent:approval_requested` event, and MUST NEVER be serialized, logged, persisted, or forwarded across the
   * event / IPC / `--json` boundary. Optional so a hand-built request stays constructible; the engine always
   * sets it.
   */
  readonly unredactedPreview?: ToolActionPreview;
  /**
   * The command as an argv — the program and its literal arguments, spawned without a shell — for a `process` request, else
   * absent (ADR-0118 §1). The host's session cache and remembered grants are keyed by this, element by element: `["cat","a b"]`
   * and `["cat","a","b"]` are different commands, which is why the preview quotes the line (`cat 'a b'` and `cat a b`) and the
   * card shows one row per element. Frozen, UNSCRUBBED and in-process only, like `unredactedPreview`: never on
   * `agent:approval_requested`.
   */
  readonly argv?: readonly string[];
  /** Whether the allowlist admitted this call. Present only for a `process` request; a miss under a regime arrives as `false`. */
  readonly commandAdmitted?: boolean;
  readonly preparedCommand?: PreparedCommandFacts;
  readonly coverage?: UndoCoverage;
  readonly targets?: readonly string[];
}

/** Secret-free (ENFORCED, not asserted), display-only — never a full URL/query, never a secret. */
interface ToolActionPreview {
  readonly path?: string;    // fs_write — the resolved target path, scrubbed WHOLE-STRING
  readonly command?: string; // process — the command as ONE quoted line (`quoteCommandLine(argv)`), scrubbed whole
  readonly host?: string;    // egress — the target host ONLY
}

type ToolApprovalDecision =
  | {
      readonly outcome: 'approve';
      readonly commandDisposition?: CommandDisposition;
      readonly onDispatchSucceeded?: () => void; // commit a provisional grant after a successful new call
      readonly onMutation?: () => void; // invalidate authority even if delivery fails
    }
  | {
      readonly outcome: 'reject';
      readonly reason?: string;
      readonly isolationBlocked?: true | 'inspection';
      readonly denialClass?: ToolDenialClass;
      readonly steer?: 'file_ops_use_typed_tools';
      readonly unattendedStop?: true;
    };
```

**Denial explanation content.** An optional `reason` can be a fixed host label
or user-authored text collected by that host. A `string` type or `tool_denied`
code proves neither static origin nor absence of secrets. The registry currently
appends this text to the public denial message, so callers must not supply
managed secrets or raw native details. Terminal-only cleanup is not a redaction
guarantee. The accepted
[ADR-0127 CLI diagnostic policy](../cli/chat-session.md#denial-explanation-trust-and-output-policy)
requires producer and presentation protection for its typed-rejection path.
That policy changes no approval decision shape, authority, retry behavior or
return-to-model contract; other host implementations own their input protection.

**Preview redaction (#91).** "Secret-free" is enforced by the registry, not asserted: every preview field is
scrubbed with the same `redactSecretShapedText` detector applied to `agent:tool_call.toolInput`, because the
ADR-0029(c) taint gate only covers *declared* `secret`-typed args — a model-placed credential in a
`run_command` arg or a `write_file` path is not one. Two consequences a consumer must know:

- **A field may contain the literal `[redacted]` marker and is NOT guaranteed to be a resolvable
  path/command/host. Never parse it.** It is a display projection; the dispatch always runs against the real,
  unscrubbed target.
- **The scrub is whole-string, and a CLASSIFIER must not read it.** Two detector patterns have value classes
  containing `/`, which cuts both ways: whole-string catches a credential whose value spans a separator, but
  one match can also swallow the rest of a path (`./Access Token Backup/.ssh/authorized_keys` →
  `./Access Token [redacted]`). No pattern gives both. So the two *uses* are split: `preview` is the display
  copy, and `ToolApprovalRequest.unredactedPreview` carries the same field selection unscrubbed for
  in-process classification only. It is deliberately **not** the raw `PolicyTarget` — an egress entry carries
  the host and never the URL, whose query string is where a credential lives — and it is absent from the
  `agent:approval_requested` event, so it never crosses the event / IPC / `--json` boundary.
- **A `command` preview can be shaped to blind the approver.** The command is fully model-controlled and the
  detector's patterns are public, so an injected model can match one deliberately and be displayed as
  `[redacted]` — which reads as "we protected you" rather than "you cannot see this". Bounded, where no one can answer, by
  `allowedCommands`/`allowedCommandGlobs` being deny-all by default; in an interactive chat a command outside them reaches the
  card ([ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1), so there the bound is the
  card itself — the command card shows the whole command as one quoted line and every argument on its own row, and every masked
  span must be revealed before an approving answer counts — and the fs/egress floors, but real; surfacing "this was redacted" to the prompt
  is an open follow-up.

`scrubbedCommandDisplay(argv)` (exported from `@relavium/core`, [ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §2) is the same scrub for an argv a host holds **without** a tool call: it returns the line the command card's title shows for that command (quoted, element-wise scrubbed, with the joined line as the oracle). The CLI's `/permissions` sheet uses it for the session approvals; the command and the review card share one projection.

`commandMaskPolicy(argv)` returns `display` (the scrubbed quoted line),
`joinedSpans` (UTF-16 offsets in the original arguments joined with a
single space, including credential-flag values) and `hideArguments`.
The last flag requires the conservative display when element and joined
readings cannot be reconciled. Never use it to reveal the original
arguments. The [command card](../cli/command-permissions.md) applies
the same masks to its detailed rows. This affects display and injected
command labels only. The process receives the approved original argv.

`secretShapedRanges(text)` (also exported from `@relavium/core`) says **where** that scrub's secret projection masks a text, as sorted, non-overlapping ranges of the *original* text (UTF-16 offsets): for a surface that shows the text itself and has to hide the same spans, which it cannot read back from the replacement text. The ranges are the projection's first pass and are exact only when that pass is the whole projection; a text whose split header labels the pass joins first, or one that needs a second pass, is one range over the whole text (over-masking is the safe direction). The command card uses it so that what the event preview hides, the card hides ([command-permissions.md](../cli/command-permissions.md), "The command card"). A `!` command's raw line never reaches the provider either: the `<command … cmd="…">` frame that carries its output names `scrubbedCommandDisplay`'s line, while the process is spawned with the typed argv.

A reject ⇒ `ToolDeniedByUserError` (reason `user_rejected`); a hook that throws a non-abort error ⇒ the same
fatal `tool_denied` (reason `approval_error`, fail-closed — consent could not be obtained, never the
retryable `tool_failed` a *host-capability* throw gets); an absent hook under an active regime ⇒
`tool_denied` (reason `no_approval_hook`). All three carry the existing non-retryable `tool_denied`
`ErrorCode`. The action class is derived from `ToolPolicyClass` (§The `ToolDef`): `fsWrite` ⇒ `fs_write`,
any `egress` ⇒ `egress`, a `spawnsProcess` **with a model-controlled `command` target** ⇒ `process`
(so the pre-approved `git_status`, which exposes no command, is **not** gated), and `os` ⇒ `os`
(`read_clipboard` — an un-jailed exfiltration sink — / `notify`).

## Guardrail enforcement (policy = engine-pure; mechanism = host)

The canonical guardrail home is [security-review.md §Sandbox-and-tool-policy](../../standards/security-review.md#sandbox-and-tool-policy-run_command-node-tools-secret-inputs) and [ADR-0029](../../decisions/0029-tool-policy-hardening.md); this table shows **where each half runs** — every engine-pure check is on the **effective** args (step 4).

| Guardrail | Engine-pure check (the policy) | Host mechanism |
|-----------|-------------------------------|----------------|
| Node `tools:` grant | `id ∈ ctx.grantedToolIds` (exact); registered ≠ granted | — |
| `run_command` allowlist | resolved argv compared **element by element** with each `allowedCommands` entry (a tokenized command line); opt-in glob via `allowedCommandGlobs` over the joined string; **empty/absent ⇒ deny-all** in a workflow (no approval regime); under a regime a miss is a request to the host's hook (ADR-0118 §1) | `process.spawn`, `shell:false`, FS scope tier + CPU/mem/time budget |
| Subprocess environment | engine supplies the **declared** vars + the policy | host resolves the executable + the platform-minimal base env, merges only allowlisted declared vars — **never** ambient `process.env` |
| `http_request` (egress `http`) | **HTTPS-only**, **exact-FQDN** `allowedDomains`, **empty/absent ⇒ deny-all**; an `input_mapping`-derived URL runs the same check (0029(d)) | `egress.fetch` runs the shared SSRF primitive + connect-pinning (1.AE) |
| `web_search` (egress `search`) | untrusted-data-validated **query** (transits a query, **not** an FQDN allowlist — [security-review.md §Prompt-injection](../../standards/security-review.md#prompt-injection-posture)) | `egress.fetch` to the configured provider; key via host-resolved `credentialRef` |
| `mcp_call` (egress `mcp`) | configured MCP **server** URL (not `allowedDomains`); secrets injected host-side | `mcp` transport runs the same SSRF primitive (0029(d); 2.R) |
| `git_commit` | refused unless `ctx.gateApproved`; production agent contexts currently pass false, and chat confirmation cannot substitute | `process.spawn` |
| node `tools:` narrowing | enforced at **plan build** when the host marks the grant complete (`BuildRunPlanOptions.toolGrantsFinal`), with `resolveGrant` as the dispatch floor for a directly-constructed executor ([ADR-0094](../../decisions/0094-a-tool-grant-is-checked-when-the-plan-is-built.md)); narrow-only, 0029(b)/[ADR-0023](../../decisions/0023-strict-authored-yaml-validation.md) | — |
| secret args | Parser refusal covers declared secret references in text (transitive taint, 0029(c)); externally supplied `secretArgKeys` is checked on **top-level** effective-arg keys before approvals/effects (step 3). There is no live authored mapping producer; absent metadata is unverified. See [secret argument provenance](#secret-argument-provenance) for the future mapped-path obligation | host resolves an opaque `credentialRef` inside its trust boundary |
| FS scope tier | descriptive `ctx.fsScope` does not grant access | `fs.*` enforces its host-captured immutable policy + rejects path traversal |

Built-in effective-argument bounds are canonical in
[built-in tools](built-in-tools.md#tool-input-bounds). Validation precedes policy targets, confirmation,
effect preparation and host dispatch. Registry IDs and field-only refusal lists use shared UTF-16
code-unit ordering, independent of ambient locale.

### Interactive Web projections

[ADR-0217](../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md)
requires a recognized definition and a current recipient plan. Build
the runtime offer independently from the saved grants. Recheck the same
request through approval, effect preparation, credential resolution
and native admission. The host owns the complete private review.
A public tool preview or a remembered approval cannot stand in for it.

The [chat projections](built-in-tools.md#interactive-web-tools) use
bounded evidence and untrusted-data marking. They bypass the generic
full-result spill. Keep arguments, response bodies and source text
out of structural events. Recheck recipients before key resolution and
at model handoff even when no tools remain on offer. A stale recipient
plan withheld before provider entry has the local usage disposition
`not_invoked` with reason `admission_refused`. A completed remote error
still counts as a request for the warning against repetition. A local
denial cannot establish that fact.

For a journaled call that entered dispatch, discard a prepared claim
only on typed proof that the effect never left the process. The registry
recognizes `ToolUnavailableError` or a `tool_denied` dispatch error with
`refusedBeforeSend: true`. The guarded MCP host can establish this for
the initial POST when a fresh socket fails before connection. Losing a
reply or a later continuation cannot establish it. Preserve ambiguous
effects and unresolved claims when settlement fails.

The `networkReceipt` send flag is display evidence only. A live completion
can carry `networkNotSent: true` for a cancellation before dispatch,
a typed pre-send refusal or a trusted unsent observation. An unknown
network outcome takes precedence over a conflicting display flag.
A confirmed unsent cancellation appears as an unsuccessful call and
a denial remains a denial. Live labels do not change the streamed event
schema or reappear on resume.

## Result bounding and spill-to-file

The result a tool hands **back to the model** (which re-enters the next `LlmRequest`) is bounded —
distinct from the *event* `outputSummary`, which the registry bounding stage produces before bus stamping/delivery
([ADR-0036](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md)). Three rules:

- **Bounding is model-facing only.** `output_mapping` runs on the **full** result (step 6) so workflow state holds the real value; only the model-facing `tool_result` is replaced by a **bounded preview + an explicit truncation marker + the spill path** (step 7).
- **The full result is spilled to the host `outputStore`; the model gets a preview + handle.** *v1.0 caveat:* the bound is over the **in-memory** result the `dispatch` returns — the seam's `FileRead.content` / `EgressResponse.body` / `ProcessResult.stdout` are `string`, so the engine holds the full result transiently before spilling. A **stream-and-incrementally-spill-at-the-boundary** guarantee (the engine never holding the full bytes) requires a **host-capability contract**; it is not provided by this string-returning seam. Hosts own their source limits, and network availability depends on the surface/profile wiring. The shipping CLI wires egress in `chat-read-write`; its `chat-read-only` and `workflow-read-write` profiles omit that arm. This does not claim streamed engine results or shipping workflow HTTP. The model-facing context-window protection (the stated purpose) holds today regardless. The output store is its **own** `ToolHost` capability, so bounding does not depend on the optional `fs` capability (a `web_search` / MCP host with no `fs` still bounds).
- **Reclaimed by its host lifetime.** Native CLI chat wires an ephemeral per-session-instance store, closed only after actual producers join. A host with no store returns a preview and an explicit unavailable note; the workflow factory does not yet wire a spill producer. A future run-scoped store must obey the existing run-terminal ownership contract.

The ceiling is a **byte/line** bound (no token count — that needs a provider-specific tokenizer, which would break engine purity); concrete defaults and the marker shape are canonical in
[built-in-tools.md](built-in-tools.md#tool-result-bounding). `ToolResultLimits` carries them into `ctx`.
The bound also counts the inline media a result still holds, although its summary, spill and preview show
only a marker for it ([built-in-tools.md](built-in-tools.md#tool-result-bounding), 2026-11-04).

Observability and journal-argument projections distinguish shared siblings from ancestor cycles.
Each walk removes a visited object when its branch finishes, including native/binary/media early
returns. A genuine ancestor back-reference becomes `[cyclic]`; repeated non-cyclic objects are
projected at every occurrence. The model-facing value and existing secret/media redaction policies
are unchanged. Sanitized effective arguments also feed the existing journal identity; preserving a
clean sibling avoids incorrectly treating distinct selections as a replay. This does not make the
projection a lossless canonical encoding or claim detection of arbitrary sensitive text.

Diagnostic truncation follows complete recognized-span redaction. `toolInput` applies
secret/media projection before clipping its string leaves; `outputSummary` recognizes
supported LF/TAB-split shapes before normalizing complete materialized text to one line,
then recognizes ordinary spans and bounds length. The
[finite credential masking contract](built-in-tools.md#finite-diagnostic-credential-masking)
owns supported spans, ambiguous continuation and public-prose boundaries. A closing
quote or URL authority separator beyond a preview boundary must not make a supported
credential shape unrecognizable. Raw model results, full spills and arbitrary unlabelled
sensitive text retain their existing content-sensitive handling.
Recorded replay results retain the [existing journal contract](effect-journal.md);
this diagnostic correction does not rewrite historical content.

## Untrusted-data taint (1.T marks; 1.O places)

Every tool result is wrapped in the engine's branded untrusted marker at the registry boundary (the
same compile-time technique as the 0029(c) secret taint). **Both halves of a dispatch outcome are branded**:
`toolResult`, and — since `CR-50` — `mediaAttachments`, the handle-only media a tool asks the engine to
deliver on a synthesized `user` message
([ADR-0089](../../decisions/0089-media-correctness-four-boundaries.md) §1). The second needs the brand more
than the first: the model chose that handle, and the message it rides is a `user` position, so a directive
painted into an image arrives as user speech. It is unwrapped once, at the single placement site, and the
message is fenced with an opening and a closing line telling the model to treat the attachment as reported
content — the same discipline the compaction summary uses. The 1.O message-assembly layer can then place
a tainted value **only** in a `user` / `tool` position, **never** `system` and never string-concatenated
into an instruction template — the type makes the unsafe path unrepresentable rather than relying on
per-call-site discipline ([security-review.md §Prompt-injection](../../standards/security-review.md#prompt-injection-posture), binding on 1.T/1.O/1.V). 1.T owns the **marking**; 1.O owns the **placement**. This also covers a value that flowed through 1.L2's `resolveTemplate` (which drops provenance), per the 1.O acceptance criteria.

## Built-in tool → capability map

| Tool | Capability / delegate | Guardrail |
|------|----------------------|-----------|
| `read_file` / `write_file` / `edit_file` / `list_directory` / `search_files` / `find_files` | `host.fs` (`readFile`, prepared `prepareWrite`, `listDirectory`, `searchFiles`, `findFiles`) | FS scope tier; writes additionally require preparation, approval and durable admission. Binary/media boundary below. |
| `run_command` | `host.process` | exact `allowedCommands` + host-resolved executable + declared env, `shell:false` |
| `git_status` | `host.process` | pre-approved git allowlist |
| `git_commit` | `host.process` | **human-gate approval required** |
| `http_request` | `host.egress` (`http`) | HTTPS-only + exact-FQDN `allowedDomains` + SSRF at the wired host; availability is profile-dependent |
| `web_search` | `host.egress` (`search`) | provider key via host-resolved `credentialRef`; untrusted query |
| `read_clipboard` / `notify` | `host.os` | — |
| `mcp_call` | `host.mcp` | server URL runs the same SSRF primitive (0029(d); 2.R) |
| `invoke_agent` | `ctx.invokeAgent` (engine delegate) | pure orchestration — no `ToolHost` I/O |
| `ask_user` | `ctx.askUser` (engine delegate) + `ctx.askUserTurn` | a question to the person, not governed; per-turn skip state — [ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md) |

**Binary / media results.** A tool returning binary or media content (a `read_file` on a non-text file,
a media `http_request` body) returns a **durable media handle** (`tool_result.media`,
[ADR-0031](../../decisions/0031-llm-seam-shape-amendment-multimodal-io.md)) — **never** inline base64 in
`tool_result.result`, which the ADR-0031 backstop rejects. The host writes the bytes to its media store
and returns the handle (the desktop CAS path of [ADR-0032](../../decisions/0032-desktop-rust-media-de-inline-amends-0018.md)); this threads through the media sub-spine (1.AF) and is gated until it lands.

## Error taxonomy

All typed, narrowed on a discriminant, **secret-free** (names a tool id / field, never an arg value, a
resolved path, or a host stack — [error-handling.md](../../standards/error-handling.md)). The
retryable/fatal split is owned by [error-handling.md](../../standards/error-handling.md) and the closed
codes by [sse-event-schema.md](../contracts/sse-event-schema.md#error-code-taxonomy):

| Error | When | Run `ErrorCode` | Class |
|-------|------|-----------------|-------|
| `UnknownToolError` | id not an exact match | `tool_failed` | fatal (loop-correctable first) |
| `ToolPolicyError` | a guardrail / grant denial — `not_granted`, `provider_executed`, `command_not_allowed`, `domain_not_allowed`, `insecure_url`, `gate_required`, `media_scope_denied` (the full `ToolPolicyDenyReason` union; `media_scope_denied` is `read_media`'s scope-set denial, [ADR-0044](../../decisions/0044-media-access-governance-read-media-save-to-cost.md) §1) | `tool_denied` | **fatal** — EXCEPT `media_scope_denied` is `recoverable` (a Step-14 SCOPE denial; see the note below) |
| `ToolDeniedByUserError` | an interactive **per-tool approval** denial ([ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md) EA3) — `user_rejected` (rejected by the user / mode policy), `no_approval_hook` (fail-closed: a governed dispatch under an active regime with no confirm hook wired), `approval_error` (fail-closed: the hook threw a non-abort error, so consent could not be obtained) | `tool_denied` | **returns to the model** for `user_rejected` on a `recoverToolFailures` surface ([ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md), one fixed text per class, drawing on the correction budget); **fatal** for `no_approval_hook`, `approval_error`, a revoked starting-`auto` authority and every workflow run |
| `ToolArgsInvalidError` | effective args fail `parseArgs` / secret-taint, or a tiered call's journal projection does not settle or projects two member names alike | `validation` | fatal (loop-correctable first) |
| `ToolUnavailableError` | the required `ToolHost` capability is absent (host/config gap, not the model's fault) | `tool_unavailable` | **fatal** (names the tool + the unwired arm actionably — never a bare `internal`; EA1, [ADR-0055](../../decisions/0055-cli-host-capability-seam-tool-environment-factory.md)) |
| `ToolExecutionError` | the host capability threw a non-cancel error (cause kept off the message, for logs) | `tool_failed` | retryable (node budget) |
| *(AbortSignal abort)* | the run was cancelled mid-tool | `cancelled` | fatal (cancel path, not `tool_failed`) |

**`recoverable` (the base `ToolDispatchError` flag; default `false`).** STRICTER than `retryable` (which lets a
*fresh node-retry* re-run the whole node): `recoverable` gates the WITHIN-TURN recovery on the
`recoverToolFailures` surfaces (the chat-read-write host —
[ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md): `relavium chat` / the Home / the one-shot
`agent run`; a WORKFLOW node never sets `recoverToolFailures`, so it ignores the flag — fail-fast always) — a
recoverable error is fed back to the model as an `isError` tool result so it can adapt (conversational recovery),
while everything else ends the turn. Two disjoint sources set it:
- `ToolExecutionError` — `true` only for an **idempotent read** (no `fs_write` / `process` / `egress` / `os` side
  effect), stamped at the wrap from `governedAction`; a governed / side-effecting failure stays `false` (fail-fast,
  so the model never re-attempts a non-idempotent side effect — a half-run command, a POST that may have landed).
- A **SCOPE denial** (Step 14) — a `tool_denied` refused BEFORE any side effect, so it is safe to feed back and the
  model can adapt to an in-bounds path (the floor still denies every attempt). Exactly four refusals decided before any side effect carry it (two scope denials and the two lexical arms, protected-path and confidential-read): the engine's
  `ToolPolicyError('media_scope_denied')`, and the CLI `fs` arm's **pure scope-tier escape** (`FsScopeDeniedError`
  `'the path escapes the allowed filesystem scope'`, thrown by `assertInScope` before any write; the only residual
  is an already-accepted parent-symlink-swap race whose sole preceding effect is an idempotent empty `mkdir`, never
  the payload write), and the CLI `fs` arm's **lexical protected-path arm** (`FsScopeDeniedError` with the fixed `PROTECTED_PATH_REFUSAL`, decided from the path text alone before any resolution — see [built-in-tools.md](built-in-tools.md#refusals-that-return-to-the-model)) and its **lexical confidential-read arm** (`FsScopeDeniedError` with the fixed `sensitiveReadRefusal(tool)`, a read whose path text names a credential/secret store, decided the same way; ADR-0117's 2026-12-01 amendment). Every OTHER `tool_denied` stays fatal (`false`), except the person's own decision: a `ToolDeniedByUserError` with reason `user_rejected` is `recoverable` too (ADR-0117, MVP-3b), while its fail-closed wiring faults stay fatal. The rest: the other `ToolPolicyError` guardrail reasons (the command-allowlist miss included: where an approval regime is present a miss is no error but a request to the host's hook, [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1, and in a workflow, which has none, it is a fatal `command_not_allowed`), an egress **SSRF** denial, and the fs
  **confidentiality** (a secret-store read that only resolution reveals) / post-resolution protected-path / symlink refusals — feeding those back would re-deny,
  risk a re-execution, or leak a probe oracle. (The scope-escape signal a model can gather across the bounded
  `maxToolCorrections` rounds is a secret-free workspace-boundary probe, accepted — the reason interpolates no path
  and the same round-bounded feedback already existed for an idempotent not-found read.)

**Interactive Web turn limits.** [ADR-0225](../../decisions/0225-keep-web-evidence-at-the-turn-limit.md)
uses a recoverable mode denial only for local search or page exhaustion.
The host checks that the authority is current and the search route has
not stopped. The chat loop requires the live recipient check, the matching
tool and the host's typed reason. It pairs the [fixed feedback](built-in-tools.md#refusals-that-return-to-the-model)
with an empty argument object for that call. Sibling results and
continuation tokens stay in order. No extra send, permission card, route
change or counter reset follows. An unproductive round still counts
against the correction budget.

[ADR-0260](../../decisions/0260-finish-chat-after-a-failed-search.md) applies
those checks to an unsent search after a confirmed service failure.
The host marks this separate refusal as `search_stopped` and distinguishes
it from exhaustion. The failed request retains its own receipt. The new
call is recorded as denied and shown as skipped. Search remains closed
until the next turn. Uncertain sends, cancellation and changes in authority
or recipients keep their original handling.

## Instantiation

```ts
// Engine-pure: register the tools, inject one host. Both entry points share one instance.
const registry = createToolRegistry({
  tools: BUILTIN_TOOLS,   // the ToolDef catalog (built-in-tools.md); MCP ToolDefs are host-side assembled (2.R, ADR-0052)
  host: toolHost,         // the surface's ToolHost (Node fs/process/fetch; desktop Rust commands)
});
// Per dispatch, the node's grant + resolved config gate the call (ctx.grantedToolIds / ctx.config):
const result = await registry.dispatch(toolCall, ctx);
```

`createToolRegistry` performs **no** I/O and reads **no** ambient state — a stub `ToolHost` makes the
whole registry unit-testable with zero real side effects (the engine coverage bar applies). The registry
holds every registered `ToolDef`, but a dispatch is authorized only by `ctx.grantedToolIds`, so adding a
tool to the catalog never widens what a given node may call. An MCP or media tool is an additive
`ToolDef` + `ToolHost` capability later (2.R / 1.AF), not a shape change here.

## Proposed Wave 3 HTTP authority and secret provenance

**HTTP authority — G30 rows 13a through 13c on development, 2026-12-13.**
[ADR-0112](../../decisions/0112-chat-network-grants-and-onboarding-state-are-operator-owned.md)
defines the [staged chat integration](../../roadmap/phases/mvp-7/implementation-log.md).
The target and callback contract is implemented. Activation remains separate.
The separate [secret argument provenance](#secret-argument-provenance) section describes the
current boundary under ADR-0113. This combined heading remains for existing inbound links.

HTTP policy compares canonical **hostname**, not URL host-with-port. Reuse the
shared HTTPS authority parser and one pure DNS normalizer/comparator for both
request and allowlist. Permission is exact, with no suffix/subdomain match;
existing HTTPS ports remain allowed, not 443-only. Native DNS/range, pinned
connection, redirect/time/size floors still apply. Chat's global policy is defined
only in [config-spec.md](../contracts/config-spec.md#proposed-wave-3-chat-policy-and-preferences);
workflow policy and independent command/MCP/provider egress are not expanded here.

The synchronous `beforeDispatch(toolId, target)` receives the same owned
`PolicyTarget` used in policy and approval, including on command release.
During argument admission the registry copies and freezes the known fields
and a separate copy of the argument vector before any await. One-argument
callbacks remain compatible. The CLI wrapper forwards both arguments.

In the [controlled G30 path](../cli/chat-session.md#authored-http-review),
the CLI checks HTTP against current non-suspended authority after approval
and effect preparation, then invokes
the existing journal callback. Refusal discards any prepared effect under the
existing protocol. A static host allowlist remains an earlier ceiling. The
check applies only to chat HTTP, independently of search and MCP.

The trusted host can supply a per-call `reviewNetwork` function. It sees
validated inputs and the owned policy target before the approval hook.
Its return travels only in `ToolApprovalLiveContext.privateReview`.
Keep the ordinary preview, observer and events separate. Require a
confirmer and decline unreviewable requests. The registry suppresses
generic spill, uses a content-free summary and empty public input, and
settles a committed network effect with a content-free receipt. It can
deliver bounded untrusted content to the reviewed model plan only.
The session's optional `networkRecipientsCurrent` check runs before
key resolution and at provider admission when the request contains a
Web call, including a refusal or a continuation that offers no tools.
Recheck before every retry and fallback credential lookup. A changed
recipient plan prevents the next handoff. An earlier model
attempt can already have the result. Use the current attempt's invocation
and uncertainty evidence, since the final native binding check can still
prevent delivery. A provider failure after dispatch keeps its own
classification even if the binding subsequently changes.

An explicit refusal by the person can continue the conversation.
A confidentiality refusal, invalid arguments, withdrawal or suspension
ends the affected turn without another model request. This includes
malformed inputs that never reached the local review. Retire an open review immediately.
Recovery requires a new review.

Cancellation while waiting for preparation discards the new claim
before dispatch. A failed reviewed write after dispatch with no
confirmed outcome is `effect_uncertain` in the registry. The turn
reports `effect_needs_attention` and directs the person to check the
target before repeating the action. This includes a transport `AbortError`
while the caller's signal remains live. A confirmed missing capability
discards the prepared claim.

Live authority changes only at explicit rebuild/refresh, not file watching. Old
and pending hosts share it, so failed replacement cannot restore a grant. A
request admitted before narrowing may finish. Workflow domains remain separately
owned and are not switched to global chat policy.

<a id="proposed-prepared-writes-and-live-previews--mvp-3"></a>

## Prepared writes and live previews — MVP-3

**Step 2 accepted on development (2026-11-12):** implements
accepted [ADR-0120](../../decisions/0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md),
[ADR-0124](../../decisions/0124-inspect-retained-run-effects-before-file-preparation.md)
and the [effect-journal protocol](effect-journal.md#retained-evidence-and-early-inspection--mvp-3).
The [source-bound acceptance record](../../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-step-2-acceptance-2026-11-12)
records clean implementation/security reviews and combined CI.
[ADR-0125](../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md)
defines the all-write durability and native metadata completion requirements,
accepted as corrected design after maintainer review. The interfaces below
describe the accepted Step 2 implementation, including its validated native
target matrix. Existing event and secret-provenance
contracts remain in force.

The engine-side `ToolDef` gains an optional pure preview declaration, separate
from the LLM-facing tool schema. It selects a target, explicit named fields
and optional prepared-file diff; absent declaration means name-only display.
No generic argument enumeration is permitted. Declared secret fields,
`credentialRef` and tainted effective inputs are ineligible. Unknown external
provenance keeps its existing documented limits; string types and shape masking
are not proof that arbitrary user/model text contains no secret.

`ToolPreview` is a bounded, immutable live display value. The core `ToolHost`
filesystem seam gains optional read/search and prepared-write capabilities;
their exact source/range semantics belong in
[built-in-tools.md](built-in-tools.md#proposed-edit-search-and-ranged-reads--mvp-3).
No Node filesystem object, descriptor number, SDK type or terminal span crosses
the seam. An opaque preparation binds one validated target, before/after byte
snapshot and execution operation; model arguments cannot construct or substitute
it. A missing new capability
refuses the dependent operation rather than approving a blind fallback.

A trusted first-party filesystem `ToolDef.prepare` hook declares a prepared
operation without running preparation. Its presence and a non-`undefined`
`journaledTier` identify a dispatch eligible for early replay inspection.
Neither model arguments, a tool-name heuristic nor MCP metadata can declare
this behavior. Capability availability is checked before dependent host work.
Under [effect-journal.md §3](effect-journal.md#3-what-is-journaled), every built-in
`write_file` call and every `edit_file` call is tier 3, so new-file creation,
overwrite, append and empty/unchanged writes take the early lookup path. Read-only
file tools and GET requests remain outside it. All admitted new file writes
require the existing durable journal seam before directory creation, staging or
execution; missing wiring refuses rather than selecting a blind or native-owned
journal fallback.

### Prepared capability and live display types

The model arguments in the [tool catalog](built-in-tools.md) remain separate
from this host-only union: `old_string`, `new_string` and `replace_all` are
validated and lowered to the camel-case fields below. `readScope` carries only
current-loop observed-byte evidence; its absence does not waive read-before-edit.

```ts
type ToolReadScope = object;
type FsPrepareWriteRequest =
  | {
      readonly kind: 'write';
      readonly path: string;
      readonly content: string;
      readonly append?: boolean | undefined;
      readonly createDirs?: boolean | undefined;
    }
  | {
      readonly kind: 'edit';
      readonly path: string;
      readonly oldString: string;
      readonly newString: string;
      readonly replaceAll?: boolean | undefined;
      readonly readScope?: ToolReadScope | undefined;
    };

interface FsPreparedWrite {
  readonly foldersToCreate?: number;
  readonly path: string;
  readonly before: string | null;
  readonly after: string;
  execute(signal?: AbortSignalLike, options?: ToolHostCallOptions): Promise<FileWritten>;
  release(): void | Promise<void>;
}

interface FsCapability {
  prepareWrite?(request: FsPrepareWriteRequest, signal?: AbortSignalLike): Promise<FsPreparedWrite>;
  readFile(path: string, opts: FsReadOpts, signal?: AbortSignalLike): Promise<FileRead>;
  writeFile(path: string, data: string, opts: FsWriteOpts, signal?: AbortSignalLike): Promise<FileWritten>;
  listDirectory(path: string, opts: FsListOpts, signal?: AbortSignalLike): Promise<DirListing>;
  findFiles?(path: string, opts: FsFindOpts, signal?: AbortSignalLike): Promise<FsFindResult>;
  searchFiles?(path: string, opts: FsSearchOpts, signal?: AbortSignalLike): Promise<FsSearchResult>;
  acknowledgeReadResult?(scope: ToolReadScope, result: unknown): void;
  promoteReadScope?(scope: ToolReadScope): void;
  releaseReadScope?(scope: ToolReadScope): void;
}

interface ToolPreparedCall<Result = unknown> {
  readonly preview: ToolPreview;
  dispatch(ctx: ToolDispatchContext): Promise<Result>;
  release(): void | Promise<void>;
}

interface ToolDiffSourceSpan {
  readonly line: number;
  readonly start: number;
  readonly end: number;
}
interface ToolDiffLine {
  readonly kind: 'context' | 'added' | 'removed';
  readonly text: string;
  readonly ending: 'lf' | 'crlf' | 'none';
  readonly before?: ToolDiffSourceSpan;
  readonly after?: ToolDiffSourceSpan;
}
// A file's convention. A final line with no terminator has no ending to compare, so with more than one line it does
// not make the file `mixed` (`a\nb` is `lf`); each `ToolDiffLine` still carries its own ending (`none` for that line).
// `none` is a file whose only line is unterminated.
type ToolFileEndings = 'empty' | 'lf' | 'crlf' | 'mixed' | 'none';
interface ToolFileDiff {
  readonly before: string | null;
  readonly after: string;
  readonly lines: readonly ToolDiffLine[];
  readonly beforeEndings: ToolFileEndings;
  readonly afterEndings: ToolFileEndings;
  readonly stats: {
    readonly addedLines: number;
    readonly removedLines: number;
    readonly beforeBytes: number;
    readonly afterBytes: number;
  };
}
interface ToolPreview {
  readonly append?: true;
  readonly foldersToCreate?: number;
  readonly kind: 'operation' | 'saved-result';
  readonly target?: string;
  readonly fields: readonly { readonly name: string; readonly value: string }[];
  readonly diff?: ToolFileDiff;
}
interface ToolApprovalLiveContext {
  readonly privateReview?: ToolPreview;
  readonly callId: string;
  readonly preview: ToolPreview;
}
type ToolLiveEvent =
  | { readonly phase: 'started'; readonly callId: string; readonly toolId: string }
  | { readonly phase: 'preview'; readonly callId: string; readonly toolId: string;
      readonly preview: ToolPreview }
  | { readonly phase: 'completed'; readonly callId: string; readonly toolId: string;
      readonly outcome: 'success' | 'failure' | 'denied' | 'unknown';
      readonly commandExecution?: PreparedCommand['execution'] | {
        readonly route: 'blocked';
        readonly inspection?: true;
        readonly privateInstallFailed?: true;
      };
      readonly writeOutcome?: FileWriteOutcome;
      readonly workflowStatus?: RunWorkflowResult['status'];
      readonly workflowCause?: WorkflowAttemptEvidence['cause'];
      readonly networkNotSent?: true;
      readonly networkLimit?: 'search' | 'page'; // Display only, confirmed unsent at the local limit.
      readonly searchSkipped?: true; // Display only, unsent after a confirmed failure.
      readonly summary?: string;
      readonly undoUncovered?: Extract<UndoCoverage, { state: 'uncovered' }>['reason'] };
type ToolLiveObserver = (event: ToolLiveEvent) => void;
```

`FsPreparedWrite` owns one source identity, frozen before/after bytes and one-shot
execution through private host closures. It exposes no native token, descriptor
or metadata blob. `before: null` means a new file; `before: ''` means an existing
empty file. Execution consumes the preparation after final admission and
revalidation; release also runs on denial, cancellation, replay races and errors.
`ToolPreparedCall` keeps that ownership inside the registry. Built-in file writes
use this path, never a legacy `writeFile` preview/publication fallback. The
[native metadata contract](../cli/native-filesystem-metadata.md) owns platform
access checks, preservation and publication requirements.

Diff spans use one-based source line numbers and absolute half-open UTF-16
`start`/`end` offsets into their exact side snapshot. A span includes its line
ending; `text` excludes it, and `ending` records it separately. UTF-8 byte counts
are the independent `beforeBytes`/`afterBytes` statistics, never guessed from
UTF-16 lengths. Empty files have zero source lines. Complete diff coverage must
account for every source line on each applicable side, including unchanged
context, both sides of every changed byte, line-ending-only changes and an
unterminated final line. A shortened card states omissions; full inspection can
traverse all admitted changes and original spans. Budget failure refuses with
`diff_limit`; it never produces an approved coarse replacement or silently
clips the diff.

The synchronous `onToolLiveEvent` observer receives `started` and `completed`
for every registry dispatch attempt, including validation failure, denial,
read-only calls and auto/always writes. `preview` is optional declared display
state. Completion carries the outcome and may include a bounded summary,
the [confirmed absence of a network send](#interactive-web-projections)
or an undo limitation. Omit raw arguments and result bodies.

The optional `FileWriteOutcome` follows the [session stop observations](../contracts/sse-event-schema.md#session-event-namespace).
The host may mark a lexical write denial with `protectedWrite: true` before
resolution. It conveys no execution authority. A failure after execution
started cannot establish a missing folder or a lexical refusal. An
identical repeat of a declined write has its own started and completed
observations without a second preview, approval or dispatch.

The [adaptive binding](built-in-tools.md#adaptive-project-workflow) of
`run_workflow` returns a decision with `status: 'ok'` or `'refused'`,
an optional reason, observation and bounded information for the root.
A refusal or unrecognized reply fails the call. A decision carries no
`workflowStatus`. Read the observation for job states, gaps, revision,
sequence, request count and remaining time. Keep report content out of
the public summary.

For YAML and slug calls to `run_workflow`, the optional `workflowStatus` on
`ToolDispatchOutcome` and the completed live event preserves the
[run result](built-in-tools.md) before bounding or output mapping.
`completed` and `queued` have a successful tool outcome. The latter
only requests a confirmed saved launch. `failed` and `refused` set
`toolResult.isError`, a failed live outcome and `success: false` on
the tool-result event. An unrecognized status counts as failed. The
summary is exactly `Workflow <status>`. Partial results stay available
to the model within the usual bounds. A failed result can carry the initiating
[attempt's cause](../contracts/sse-event-schema.md#workflow-attempt-evidence)
as `workflowCause` on the live event. Use only a validated initiating
receipt at the head of the summary. Keep error prose, results and other
tasks out of that field even when the preview is truncated.

For a fresh `author_workflow` call the registry requires the host's
`authorWorkflow.prepare(request)` and an interactive confirmation hook.
Preparation returns a typed refusal or a private review and single-use
`publish(signal, current)` operation. The approval binds the reviewed YAML to
the logical `.relavium/workflows/<slug>.relavium.yaml` destination. For a nested
working directory the Save view shows the resolved project path. Both the live
result and session receipt retain the write marker. A refusal before approval has no effect to
journal. Only `ToolApprovalLiveContext.privateReview` carries the proposed
file to the pending approval. The live observer receives the slug preview
and the durable tool-call event has empty input. The original arguments
still determine effect identity. The host revalidates the generated document
and destination before publication. See the [chat review](../cli/chat-session.md#model-authored-workflows-in-chat).

For `author_workflow`, a saved receipt must match the requested slug and
include a nonblank path, display name and note to earn `Workflow saved`.
A typed refusal yields `Workflow save refused`.
Invalid receipts yield `Workflow save unconfirmed` with a fixed reason
to check the destination before retrying. Both failures use the same
error signals as a failed run. On effect replay validate the structured
receipt again or, for a truncated preview, use only the registry's
retained outcome labels. A truncated success requires the internal label
`Workflow saved (validated receipt)`. Older registries also used
`Workflow saved` for malformed responses, so that label alone leaves a
truncated result unconfirmed. Preserve the bounded preview and the separate
mapped output even for an unconfirmed result. Replace malformed legacy
evidence with the fixed unconfirmed result before mapping and bounding.
A replay never repeats the write.

The engine owns session call IDs. A registry may
issue private ids for other in-process callers. Provider/model ids never become
this authority. Consumers correlate by these ids, not tool names or durable
event order: the current turn emits sanitized durable tool-call/result events
after dispatch, and failed attempts may have no durable tool-call event.
Observer failures grant no authorization and do not change dispatch. No live
value becomes an event, history row, journal field, seed or export.

An approving hook may return `onDispatchSucceeded` to commit a provisional
`always` choice. The registry invokes it only after an actual successful
non-replay call and its normal mapping, bounding, settlement and cancellation
checks. The initial approval must not eagerly populate the mutation cache:
atomic prepare may instead return a replay. Denial, cancellation, preparation
failure and either replay path leave that provisional grant uncommitted.
Saved-result delivery never invokes this callback, even if a hook returns one.
This is an in-process decision receipt; neither `ToolPreview` nor the display
observer is an authorization channel. Pre-existing cache/mode authority retains
its normal floor.

### Dispatch ordering

The dispatch order is:

1. Resolve/grant-check, assemble and byte-bound effective arguments, validate
   schemas/provenance, classify the immutable raw target, and enforce policy.
   For a journaled call, compute its stable journal projection now; reject
   unsettled/colliding projections before inspection and reuse it at prepare.
2. For a prepared, journaled dispatch, call the required `inspectReplay` port.
   A hit validates the shared retained envelope and exact current mapping, then
   takes the saved-result confirmation/delivery path below with no filesystem
   preparation/publication. A miss reserves nothing; a failure never becomes
   a miss or a loop-correctable edit precondition.
3. On a miss, if required, prepare through read-only, bounded, cancellable host work. This
   includes no directory creation, temporary file or effect. Freeze content and
   compute a bounded diff; refused preparation reaches neither approval nor write.
4. Pass a separate, optional third in-process argument to `ConfirmActionHook`:
   an immutable live approval context carrying the engine call id and
   `ToolPreview`. Do not widen `ToolApprovalRequest.preview`/`ToolActionPreview`.
   The event emitter receives the original closed request only, never this live
   context. A separate call-id-correlated live display observer handles read
   rows and auto/always traces; it is not an event/history producer. Keep the
   original target for classification; never classify a redacted target.
5. Obtain the existing mode/once/always decision, prepare the durable effect row
   for every new built-in write/edit,
   and retain all existing post-approval/post-prepare `beforeDispatch` gates.
   If atomic prepare instead finds a retained result, use the same strict replay
   validation and saved-result path; release the unused preparation.
6. Revalidate and execute the owned preparation once, map/bound/settle results
   under existing effect/cancellation precedence, and release preparation state
   on every outcome. No preview or new display callback can bypass journaling,
   make a tier-3 failure retryable, or replay session effects.

**Saved-result confirmation is not a new file-byte approval.** A replay live
preview explicitly says saved-result delivery/no new filesystem operation;
it contains no invented current diff, file snapshot or new change statistics.
An active approval regime still requires its hook and current mode/decision,
using the original policy target and existing closed approval request. The
optional live context identifies replay to the in-process host. An absent hook,
denial or abort cannot be bypassed because a result is recorded. Approval of
delivery never creates/expands a future mutation's `always` cache; a prompting
replay offers delivery-once/deny, while existing mode/pre-existing cache policy
can decide under its normal floor. A prepare-race replay replaces the live
projection and uses this same delivery confirmation rather than claiming that
the previously previewed file bytes were published. Author-trusted workflows
receive no interactive approver.

Replay skips only the actual-dispatch `beforeDispatch` hook and file execution,
as the existing replay already does. Inspection's ownership/fencing and actual
producer lifetime, grants/provenance/policy and cancellation remain enforced.
Its recorded result is validated at both entry points; neither a corrupt
envelope nor an inspection error manufactures `undefined` success. Error and
resume-gate rules belong in the effect-journal protocol linked above.

```mermaid
flowchart TD
    A[Resolve, grant, validate and enforce policy] --> B[Stable journal projection; reject unsettled]
    B --> C{Prepared and journaled?}
    C -->|Yes| D[Read-only inspectReplay]
    D -->|Retained hit| E[Validate envelope and mapping]
    E --> F[Saved-result decision and delivery]
    D -->|Proven miss| G[Read-only filesystem preparation if required]
    C -->|No| G
    G --> H[New-operation approval]
    H --> I[Atomic durable prepare if journaled]
    I -->|Proceed| J[beforeDispatch, revalidate and execute]
    I -->|Replay race| E
```

An `auto`/explicit-`Ctrl+G` write still prepares/revalidates, records its normal
effect and emits a bounded live outcome/target/diff-stat projection. Approval
absence in an author-trusted workflow does not create an interactive approver.
Core never renders. Public durable events and `agent:approval_requested` retain
their existing closed schemas; they do not receive the richer preview, diff,
reveal buffer or opaque preparation. Logs, session history/effects, display
metadata and export code likewise receive none of those values. Curated new
core exports and these additive capability signatures are part of the MVP-3
plan's public-API approval; no LLM wire/seam schema change is proposed.

**Missing parent.** The [file tool contract](built-in-tools.md#file-tool-inputs-results-and-resource-limits)
also permits `missing_parent` for an admitted `write_file` before any effect.
It requires a new call and never enables node retry. A protected destination,
denied access or a write that already made a directory cannot use this route.

**Correctable edit preconditions.** A closed typed preparation refusal identifies
only `read_required`, `stale_file`, `match_not_found`, `match_not_unique`,
`unobserved_match`, `unsupported_text` or `diff_limit`, with fixed content-free
guidance to re-read, narrow the match or reduce the change. It is not a permission
denial and carries no source/path/match excerpt. Only the registry's read-only
preparation cut, before durable effect preparation and dispatch, may classify it
as recoverable `tool_failed`; node retry remains disabled. On existing
`recoverToolFailures` chat paths it becomes a bounded `isError` tool result under
the existing finite tool/correction budgets; workflow nodes retain fail-fast
policy. A same-shaped failure after effect preparation/dispatch is not eligible.
Final revalidation failure stays conservatively fatal if its no-effect status
cannot be established through the existing journal protocol. Native metadata
admission failures are fixed-reason fatal safety refusals, never additions to
this correction vocabulary. Generic read-only preparation failure does not
prove that classification: the native host must map metadata refusals to an
existing fatal denial or fixed-diagnostic `ToolExecutionError` with both
`recoverable: false` and `retryable: false`. User/mode rejection,
protected/confidentiality/guardrail denial, cancellation and uncertain effects
keep their current classifications. No generic side-effect failure or denial
recovery is activated before MVP-4.

The CLI composes transcript sanitization with a distinct approval-safe projection.
It needs a bounded, source-span-preserving masking projection, at least as
conservative as the existing finite masker, including whole-field fallback.
Never guess original offsets from replacement-string lengths or weaken existing
event/journal redaction. Uncertain mapping refuses review, or requires deliberate
inspection of the whole eligible field as escaped, in-memory content. Literal
mask/escape notation must be distinguishable without color. Full-view behavior
and permitted sinks belong in the
[chat interaction contract](../cli/chat-session.md#proposed-mvp-3-interaction-contract).

## Step 1 read/search capability and evidence — MVP-3

**Implemented on development; locally accepted (2026-11-12).** The
[source-bound record](../../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-step-1-local-acceptance-2026-11-12)
distinguishes local review/security acceptance from checkpoint CI. `FsReadOpts`
adds `range`; filesystem capabilities may provide `findFiles`/`searchFiles`.
The exact range/discovery inputs and bounded result fields live in
[built-in-tools.md](built-in-tools.md#file-tool-inputs-results-and-resource-limits).
An engine-side `ToolDef.requiresFsMethod` declaration names `findFiles` or
`searchFiles`; the advertise filter checks that method, while dispatch retains
its typed capability-unavailable backstop. This declaration never crosses the
LLM wire schema.

Every captured agent tool loop creates a fresh private object identity in
`ToolDispatchContext.readScope`. After successful bounding, the registry forwards
only an untruncated built-in read's exact raw result to
`fs.acknowledgeReadResult(scope, result)`. The native host recognizes its own
frozen result through a WeakMap and stages source-version/interval evidence;
generic/model-created values are not receipts. The next model response's tool
batch calls `registry.promoteReadScope(scope)` before dispatching that batch,
promoting only previously staged observations. No promotion occurs between
sibling calls, so a read and edit requested together cannot imply the model saw
the read. `releaseReadScope` drops staged/promoted evidence in a finally block
on every turn outcome. A cleanup callback failure cannot substitute an error
for canonical accounting/outcome; a fresh identity still prevents future reuse.
These synchronous hooks perform no I/O or durable/event writes. Session and
workflow agents share this one substrate; no cross-turn content carry is added.

## Secret argument provenance

**Current boundary — 2026-10-16.**
[ADR-0113](../../decisions/0113-secret-derived-context-keeps-provenance-at-public-sinks.md)
retains the optional external `secretArgKeys` interface. Nonempty tainted effective-argument
keys refuse before approvals/effects. Its absence is **unverified external provenance**,
not proof that effective arguments are clean. No live authored tool-input mapping producer
exists: current agent/session dispatches supply empty config, and model JSON has no
declared-input provenance. Neither this guard nor expression-context qualification detects
arbitrary credentials pasted into model/tool text. This is the documented #92 mapping
limitation, separate from the repaired [expression-context exposure](expression-sandbox-spec.md#secret-context-boundary).

Activating any future mapped path requires fail-closed refusal of missing provenance and
projection of taint **after final model/mapping/config precedence** to top-level effective
argument keys, including parents of tainted nested paths, before approval persistence or
effect dispatch. Marker serialization cannot clear provenance. That is a prerequisite for
a future feature, not an implemented or exercised mapping producer in this wave.

## Proposed registry and host additions — MVP-5

The typed Git read capability, prepared process facts, decision labels, Notes and skills delegates, and prepared
structural operations are implemented on `development`. The confinement hint remains Proposed. The tool arguments and approval behavior are in
[built-in-tools.md](built-in-tools.md#notes-skills-git-inspection-and-planned-file-structure-tools--mvp-5). The
decisions are [ADR-0155 (file changes are snapshotted and can be undone)](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md),
[ADR-0154 (the policy of asking in auto)](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md),
[ADR-0153 (Relavium keeps project and global notes)](../../decisions/0153-relavium-keeps-project-and-global-notes.md),
[ADR-0152 (skills are a catalog the model and the user can open)](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md),
[ADR-0156 (commands run confined by the operating system where it can)](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md)
and, for one note on the confinement hint, [ADR-0158 (the reviewer)](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md);
the builds are MVP-5 units [2](../../roadmap/phases/mvp-5/unit-2-auto-flow.md),
[4](../../roadmap/phases/mvp-5/unit-4-notes.md), [5](../../roadmap/phases/mvp-5/unit-5-skills-and-rules.md),
[6](../../roadmap/phases/mvp-5/unit-6-undo.md) and [8](../../roadmap/phases/mvp-5/unit-8-os-confinement.md). Every addition
is additive and optional, so an older host and a host that wires none of them keep working; new core exports go through
the same curated public-API approval as the MVP-3 additions. Method and field names below are this page's baseline
*(proposed — OD-R1)* and are confirmed by the owning unit's design review.

### 1. `FsCapability` — one prepared structural operation

[ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) §4 adds a single optional method that
prepares a structural operation, in the shape of `prepareWrite`. The three tools differ in the request they send.
The contract and the interactive CLI host are implemented on `development`.

```ts
interface FsCapability {
  // ...every existing member unchanged...
  prepareStructural?(request: FsStructuralRequest, signal?: AbortSignalLike): Promise<FsPreparedStructural>;
}
type FsStructuralRequest =
  | { readonly kind: 'mkdir'; readonly path: string }
  | { readonly kind: 'move'; readonly from: string; readonly to: string }
  | { readonly kind: 'delete'; readonly path: string };

// The typed fact the approval hook decides on: ADR-0155 §4's shape, plain values, no I/O.
type ToolCoverage =
  | { readonly state: 'covered' }
  | { readonly state: 'uncovered'; readonly reason: 'file_over_8_mib' | 'undo_off' | 'store_full' | 'store_unavailable' };

interface FsPreparedStructural {            // owned like FsPreparedWrite: one-shot, released on every outcome
  readonly preview: ToolPreview;
  readonly coverage: ToolCoverage;           // host-set; the model cannot influence it
  execute(signal?: AbortSignalLike, options?: ToolHostCallOptions): Promise<StructuralResult>;
  release(): void | Promise<void>;
}
// ToolPreparedCall gains the same optional, host-set `coverage`, and the in-process ToolApprovalRequest that the engine's
// confirmDispatch builds gains `coverage` and `targets` (below), so the registry can hand both to the approval hook.
// ToolDef.requiresFsMethod widens from 'findFiles' | 'searchFiles' | 'prepareWrite' to name the new method too.
```

The method and type names are placeholders; unit 6's design review fixes them *(proposed — OD-R1)*; the `coverage` value and
the request kinds are [ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) §4's and
[unit 6](../../roadmap/phases/mvp-5/unit-6-undo.md)'s, copied here and not decided here. The closed uncovered reasons are
`file_over_8_mib`, `undo_off`, `store_full` and `store_unavailable`; a card words them as `file over 8 MiB`, `undo is
off`, `undo store full` and `undo store unavailable`. A request with no `coverage` reads as uncovered (the fail-closed
side). The results are `{ path, created }`, `{ from, to, bytes }` and `{ path, bytes }`.

1. **Optional, like every capability.** A host that does not wire the method never advertises `make_directory`, `move_file`
   or `delete_file` (the advertise filter reads `requiresFsMethod`); a dispatch that reaches an absent method throws the
   existing `ToolUnavailableError`, which stays the authoritative backstop.
2. **The same checks as a prepared write.** The lexical and canonical scope, the protected-path floor (the lexical arm decided
   from the path text before any resolution), the sensitive-read floor, the invocation path policy and the stage-inventory
   identity capture all apply. The operations use plain filesystem calls on already-admitted canonical paths and never the
   native write adapter, because none publishes new bytes. **A call that names two paths has each of them classified**, by
   the registry's protected-target check before any card (over `targets`, item 4) and again by the host method.
3. **Capture before act.** The host writes the undo copy and its index line durably, then performs the operation, in
   `execute`, immediately before the `unlink`, the link-and-unlink or the `mkdir` and after the final strict comparison. The
   engine neither sees nor imports the store (it stays platform-free); it sees a prepared call that resolves or throws. A
   call prepared as covered whose capture then fails is **not applied**: it returns a recoverable failure with the fixed
   text of the tool catalog page, and nothing has changed.
4. **Approval decides on `coverage`.** The engine's `confirmDispatch` copies the prepared call's `coverage` into two optional,
   in-process fields of the confirm request `ToolApprovalRequest`, beside `unredactedPreview`: `coverage` (the typed value
   above) and `targets` (the unredacted list of **every** path the call names: `[from, to]` for a move, otherwise the one
   path; for classification only, so the protected-path check and the instruction-file floor of ADR-0151 judge a move's
   destination as well as its source). Neither is ever read from an event or an argument, logged or forwarded. Covered means no card in `accept-edits`
   and `auto`, uncovered means a card that names the reason with the why code `undo_uncovered` (`undo cannot cover this ·
   asks every time`; the why-asked table of [command-permissions.md](../cli/command-permissions.md)), `ask` always asks (its card's code is `mode_ask`, covered or not; `undo_uncovered` is produced only in
   `accept-edits` and `auto`), and `plan` refuses the call whatever its coverage.
   `agent:approval_requested` and every durable event keep their closed schemas and gain nothing.
5. **Governed as `fs_write` and journaled.** The policy is the file-write policy (`fsScoped`, `fsWrite`), `policyTarget`
   returns `{ path }` for the display target (the second path of a move travels in the preview, and `PolicyTarget` gains no
   field), and `effect` is tier 3 like `write_file`. The tools declare a `prepare` hook, so they take the whole
   [Dispatch ordering](#dispatch-ordering), including early replay inspection: a retained result takes the saved-result
   path and performs no filesystem operation.

### 2. Host delegates for the note and skill tools

The Notes tools use the optional dispatch-delegate pattern established by `ask_user`. The planned
skills tools `use_skill` and `read_skill_file` use the same capability boundary.

| Property | Rule |
|----------|------|
| Wiring | `propose_note` requires `noteProposal` and `recall_note` requires `noteRecall`. `ToolDelegateName` and `ToolDispatchContext` carry the two optional capabilities independently. Unit 5 owns the skills delegate design. |
| Advertisement | `ToolDef.requiresDelegate` names it, so the advertise filter drops the tool on a surface that wired none. The dispatch check stays authoritative: an absent delegate throws `ToolUnavailableError`. |
| Condition | The CLI supplies Notes delegates to an eligible interactive chat with a ready store and model Notes enabled. The proposed skills delegate depends on a populated catalog. |
| Ownership | The engine owns the tool schemas, dispatch and observer projection. The host owns the stores, file reads and Notes admission counters. |
| Governance | The Notes tools carry no action class or effect journal entry. The host capture policy decides where a proposal is stored, and the Notes store owns its review and recovery. |
| Per-turn state | The CLI creates the Notes proposal and recall closures once per turn. The proposal closure enforces admission and its turn limits. |
| Inheritance | Delegated child agents and workflow nodes receive no Notes delegates. |
| Failure | A delegate resolves, or rejects with an `AbortError`; any other throw is a `ToolExecutionError` with its cause kept off the message. |
| Text safety | Text a delegate returns (a note, a skill body, a skill file) has already passed the model-bound sanitiser on the host side, and is bounded and branded untrusted by the registry like every result. |

### 3. Per-attempt command confinement

[ADR-0156](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md)
defines the CLI policy. An approved command may carry a host-only
`commandDisposition`. The registry passes it only to the same
`PreparedCommand.dispatch` that supplied the checked facts. Returning a saved
result, cancelling the call or failing preparation creates no authority for a
later attempt. A disposition without a prepared command fails closed.

| Value | Meaning |
|-------|---------|
| `release` | The invocation uses the person's current approval and runs as approved. |
| `require` | The host admitted this attempt through confinement. A start failure refuses the attempt with `the command was not run: OS confinement could not start`. |
| absent | No command authority is conveyed by this field. The host uses its existing policy. |

The model-visible `run_command` schema, workflow process interface and
persistent approval records carry no disposition. The dedicated typed Git read
launcher applies the host confinement policy independently. Any retry outside
confinement requires a fresh one-time answer for the same prepared command.
A confined command does not advance the file-tool write epoch. See
[command-permissions.md](../cli/command-permissions.md#confinement-in-auto-and-the-escalation-card)
for the operator-facing contract.

### 4. The `git-readonly` environment profile

`ToolHost` provides an optional typed Git read capability for the two built-in Git inspection tools.
A host without that capability returns a fixed unavailability result. The core tool passes the closed
operation and validated arguments. The host owns physical roots, the Git binary, revision admission and
the read floor as documented by the [built-in tool reference](built-in-tools.md#git_inspect--read-only-typed-git).

The environment profile sets `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL` to the platform's null device,
`GIT_TERMINAL_PROMPT=0` and `GIT_CEILING_DIRECTORIES` to the parent of the admitted checkout. Host-owned
values override the base environment. `GIT_NO_LAZY_FETCH=1` disables on-demand object hydration where supported, and
an empty `GIT_ALLOW_PROTOCOL` denies every transport across the supported Git versions.
See [Git lazy-fetch configuration](https://git-scm.com/docs/git#Documentation/git.txt-GITNOLAZYFETCH) and
[Git 2.32 transport configuration](https://git-scm.com/docs/git/2.32.0#Documentation/git.txt-GITALLOWPROTOCOL).
Declared `GIT_*` keys remain forbidden. The profile supplies the
platform-specific empty hooks location and uses the same resolved executable and total deadline for
every operation. The executable and workspace identities do not come from model arguments.

The host neither selects the profile by command name nor applies it to `run_command`. That tool uses
its separate governed process path. Plain chat, the Home, resumed and authored grants share the same
specific Git read capability.

### 5. Receipt and decision labels derive from the catalog

`receiptLabel(name)` classifies a name into `BUILTIN_TOOL_IDS` plus the fixed marker `other_tool`. The eight new built-in
ids therefore become closed receipt labels, and the `approval_decisions.tool_label` set, automatically, and need no second
list. Unit 2 alone takes the catalog from 17 to 18 (`git_inspect`); 25 is the total after units 4, 5 and 6, and the reviewer
(unit 9) adds no tool. A receipt of a new tool stays content-free: the label and an outcome word. The pins that enumerate the catalog (the
identifier-order, builtins, registry and model-schema tests, and the CLI default-agent test) change with the catalog.

### 6. Built-in tool → capability map, additions

| Tool | Capability / delegate | Guardrail |
|------|----------------------|-----------|
| `git_inspect`, `git_status` | `host.git` under the `git-readonly` profile | typed arguments, revision grammar, read-floor paths, fixed argv template; no `policyTarget`, so ungoverned like `git_status` |
| `make_directory` / `move_file` / `delete_file` | `host.fs` (the prepared structural method) | scope tier and floors; `fs_write` approval, decided on typed undo `coverage`; undo copy first |
| `propose_note` / `recall_note` | the notes delegate | quote evidence, limits and the auto-save content gate in the host; capture policy; not governed |
| `use_skill` / `read_skill_file` | the skills delegate | consent covers the file's hash; confined to the skill folder; not governed |

No error class is added: a refusal is a `ToolPolicyError` or the fs arm's scope and protected-path errors, an absent method
or delegate is `ToolUnavailableError`, and a host failure is `ToolExecutionError`, with the mapping the
[Error taxonomy](#error-taxonomy) already gives.

### 7. Pins that change with this section

`ToolDelegateName` and `requiresFsMethod` unions and their advertise-filter tests; the process capability's environment
merge (profile wins, a declared `GIT_*` variable is still refused, `run_command` gets no profile); the structural method's
scope, protected-path and no-overwrite tests, including a move that names a protected second path and a covered call whose
capture fails; the approval hook's decision on `coverage` (a model-supplied value is never read); the serialised
`run_command` schema before and after the `confinement` hint; and a release being recorded only for an approval that a
person's answer or a fresh grant produced. The host-side mutation controls that pin `fs.ts` anchors and the process spawn site are run explicitly when these
change.

### 8. Open decisions

- **OD-R1.** The method, type and field names of this section (`prepareStructural`, `FsStructuralRequest`, `FsPreparedStructural`, `ToolCoverage`, the two delegate names, the typed option that selects a host environment profile, and the way the `core.hooksPath` value reaches the argv) are this page's baseline and not final. Recommendation: keep them unless the owning unit's design review finds a clash; a rename is made in this page and in the unit plans in one commit.
