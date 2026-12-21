# ADR-0029: Tool-policy hardening — command match, tool narrowing, secret interpolation, SSRF

- **Status**: Accepted
- **Date**: 2026-06-05
- **Related**: [0006-os-keychain-for-api-keys.md](0006-os-keychain-for-api-keys.md), [0011-internal-llm-abstraction.md](0011-internal-llm-abstraction.md), [0023-strict-authored-yaml-validation.md](0023-strict-authored-yaml-validation.md), [../standards/security-review.md](../standards/security-review.md), [../reference/contracts/workflow-yaml-spec.md](../reference/contracts/workflow-yaml-spec.md), [../reference/shared-core/built-in-tools.md](../reference/shared-core/built-in-tools.md), [../reference/shared-core/mcp-integration.md](../reference/shared-core/mcp-integration.md)

> **Amended 2026-06-18 by [ADR-0044](0044-media-access-governance-read-media-save-to-cost.md).** A refinement, not a reversal: ADR-0044 adds the `read_media` scope-set authz and an **additive** `ToolPolicyDenyReason` member `media_scope_denied` (alongside this ADR's existing six reasons). This ADR's tool-policy decisions are unchanged.

> **Amended 2026-07-07 (append-only, no reversal — surface-specific at-rest posture).** Rule (c)'s parenthetical below says user conversational content is "encrypted in `history.db`". That phrasing predates [ADR-0050](0050-cli-history-db-at-rest-posture.md) and is **surface-specific**: on the **CLI** surface `history.db` is **not** encrypted at rest — it is guarded by `0700`/`0600` owner-only permissions with API keys in the OS keychain only (no credentials at rest); only the **desktop** surface uses a SQLCipher-encrypted store. Read the phrase surface-specifically (mirrors the [ADR-0024](0024-agent-first-entry-point-agentsession.md) amendment note). This ADR's tool-policy decisions are unchanged.


> **Corrected 2026-09-18 — rule (c)'s at-rest premise, not its decision.** The 2026-07-07 note above fixes the
> word "encrypted" surface by surface. The sentence's other half — that what sits in `history.db` is safe because
> the file holds no credentials and the engine masks tool I/O before persistence — was narrowed by
> [ADR-0050](0050-cli-history-db-at-rest-posture.md)'s note of 2026-09-14: the masking is shape-based redaction
> applied upstream to event COPIES rather than anything the `RunEventBus` does, user-injected content (`@`-attached
> files, `!`-shell output) is already at rest as user data, and a committed tier-3 effect keeps its bounded result
> until its sweep. This ADR's tool-policy decisions are unchanged; only the at-rest premise its parenthetical leans
> on is narrower than it reads.

> **Amended 2026-09-02 by [ADR-0094](0094-a-tool-grant-is-checked-when-the-plan-is-built.md).** §(b)'s
> "Enforced by the parser" was never true — nothing in `parser.ts`/`dag.ts`/`run-plan.ts` reads `tools`.
> The narrowing is enforced when the PLAN IS BUILT (a `GraphIssue` in `buildRunPlan`), with the runtime
> dispatch check retained as defence in depth. The security guarantee §(b) states — a node can never widen
> a grant — held throughout; only the stated location was wrong.

## Context

Four tool-policy ambiguities in the current specs are individually small and collectively a real
attack surface. Because no production workflow exists yet, tightening them now is nearly free; doing
it after the engine ships would be a breaking change to a public contract. Each is a **deliberate
behavior change**, not an additive field, and is labeled as such:

1. **`run_command` match semantics are undefined** — the spec says only "matched against the resolved
   command string" ([workflow-yaml-spec.md](../reference/contracts/workflow-yaml-spec.md)), which a
   naive implementation reads as a substring/prefix match → `allowlist: ['git']` would permit
   `git push --force`. An escalation footgun.
2. **Node `tools:` vs agent `tools:` has no relationship rule** — a node lists `tools:`
   ([workflow-yaml-spec.md](../reference/contracts/workflow-yaml-spec.md) `agent` node) and so does
   the agent ([agent-yaml-spec.md](../reference/contracts/agent-yaml-spec.md)); a plain reading lets a
   node *add* a tool (e.g. `run_command`) the agent was never granted — privilege escalation.
3. **`secret`-typed inputs can be interpolated into prompts** — secret masking exists only in *event*
   payloads ([sse-event-schema.md](../reference/contracts/sse-event-schema.md)); a `secret` input
   interpolated into a `prompt_template` is sent to the model and persisted in the message store. A
   keychain-leak-class hole ([ADR-0006](0006-os-keychain-for-api-keys.md)).
4. **SSRF protection is scoped to provider base URLs only** — [security-review.md](../standards/security-review.md)
   blocks private/loopback/link-local/metadata ranges for a provider `baseURL`, but the `http_request`
   tool's `allowedDomains` and the **MCP server URLs** are a *second and third* egress path with no
   range-block — and MCP URLs additionally carry injected secrets, so leaving them open is worse than
   leaving `http_request` open.

## Decision

**Adopt four tool-policy tightenings, each validator- or engine-enforced and each carrying a "public
workflow-API tightening" migration note:**

- **(a) Exact command match by default.** `allowedCommands` entries match the resolved command
  **exactly**; pattern matching is opt-in via a separate `allowedCommandGlobs`. The binding rule lives
  in [security-review.md](../standards/security-review.md); the authored fields in
  [workflow-yaml-spec.md](../reference/contracts/workflow-yaml-spec.md).
- **(b) Node tools narrow-only.** A node's `tools:` may only **intersect** (narrow) the agent's
  granted tools; it can never add a tool the agent lacks. Enforced by the parser
  ([ADR-0023](0023-strict-authored-yaml-validation.md)).
- **(c) No secret interpolation into agent text.** `secret`-typed inputs are **rejected at parse**
  from `prompt_template` and any tool text field; they may feed only credential/header fields. The
  rejection is **transitive (taint-tracked)** — a `secret` assigned to a `context` entry, or any value
  derived from one, is equally tainted and rejected from prompt/tool text, so it cannot be laundered
  through an intermediate variable. (User
  *conversational* content is the user's own data, encrypted in `history.db`, and is out of scope of
  this rule.)
- **(d) One SSRF policy, three egress paths.** The existing provider-`baseURL` range-block is the
  **single vetted primitive**, reused (never re-implemented) for the `http_request` tool **and** MCP
  server URLs: HTTPS-only, block private/loopback/link-local/metadata ranges, exact-FQDN
  `allowedDomains` match, and **empty/absent `allowedDomains` ⇒ deny-all** (symmetry with
  `allowedCommands`). `http_request` and MCP URLs are added to the mandatory-review trigger list in
  [security-review.md](../standards/security-review.md); [built-in-tools.md](../reference/shared-core/built-in-tools.md)
  and [mcp-integration.md](../reference/shared-core/mcp-integration.md) stay one-line pointers, not
  second homes.

Considered for each: documenting the loose status quo (rejected — exploitable), or a `schema_version`
bump (rejected — these are pre-implementation tightenings of a not-yet-shipped contract, so no
authored workflow can break). Chosen: tighten now, label as behavior changes, keep one canonical home
per rule.

## Consequences

### Positive

- Closes a privilege-escalation path (b), a command-allowlist bypass (a), and a keychain-leak-class
  hole (c) before any engine code is written.
- One SSRF primitive guards every egress path (provider base URL, `http_request`, MCP), so a future
  egress cannot quietly skip the check.
- Secure-by-default posture: deny-all empty allowlists, exact matching, narrow-only tools.

### Negative

- A workflow author must now opt into globbing (`allowedCommandGlobs`) and cannot widen tools at the
  node — slightly more typing for explicit safety; documented as a tightening.
- Rejecting `secret` interpolation removes a (dangerous) convenience; the supported path is
  credential/header fields, which is documented.

> Amended 2026-10-12 by [ADR-0105](0105-filesystem-roots-are-invocation-grants-not-project-authority.md): The CLI now separates host invocation grants from committed narrowing selectors, with mode-independent credential/protected-write floors. Core command allowlist decisions remain intact. File-tool roots do not constrain arbitrary subprocess arguments or create an OS sandbox. Exact mechanisms are in the [tool filesystem contract](../reference/shared-core/built-in-tools.md#filesystem-permission-tiers), with [argv authority](../reference/cli/commands.md#global-options) and [config selectors](../reference/contracts/config-spec.md#chat-filesystem-root-selectors) in their canonical homes. Implementation review/gates remain open.

### Wave 2 context admission refinement — 2026-10-12

A direct `secrets.*` workflow-context reference is refused at parse time even when
unread because that context has no named-secret resolver. This narrow G22 correction
preserves caller-supplied secret-input propagation through intermediate contexts and
its transitive model/human text-sink refusal. It does not activate Proposed ADR-0060
or alter the separate MCP `env` resolver. The [workflow context contract](../reference/contracts/workflow-yaml-spec.md#context-and-interpolation)
owns the rule. Step 5 implementation still requires independent acceptance.


### Wave 2 implementation landing — 2026-10-13

The applicable Wave 2 implementation is accepted on `development`. The
[closing register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-2-closing-register--2026-10-13)
joins the per-item disposition, two NEW clean complete whole-wave review rounds,
security sittings, exact-source gates and preserved limits. Earlier dated pending
checkpoints remain historical. This landing does not claim a merge, future header
activation, full M/N lifecycle or removal of approved residuals.


### Wave 2 merge landing — 2026-10-15

The applicable Wave 2 implementation and maintainer corrections merged to `main`
as PR #94 (`ab08209e`). The [merge checkpoint](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-2-merge-checkpoint--2026-10-15)
joins final reviewed source `4cdfe011`, review scopes, execution evidence and preserved
limits. Earlier pending/unmerged notes are historical; this landing adds no decision,
future feature, deferral or claim of merge-commit execution.

## Wave 3 decision acceptance — 2026-10-16

> Amended 2026-10-16: [ADR-0112](0112-chat-network-grants-and-onboarding-state-are-operator-owned.md) is accepted by the maintainer. The built-in chat HTTP tool obtains global-only, invocation-live monotonically narrowing authority, independent of tool grants, approval and SSRF. Workflow, shell, provider and MCP egress retain their separate contracts. The approved [execution plan](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#proposed-implementation-increments) owns implementation and review gates; this note does not claim implementation landing.

[ADR-0113](0113-secret-derived-context-keeps-provenance-at-public-sinks.md) additionally refines this boundary: Declared-source provenance removes raw derived values before standard VM/template sinks; external secretArgKeys remains an unverified optional compatibility field with no current mapping producer.


## Wave 3 Step 3 implementation landing — 2026-10-16

The ADR-0113 portion is implemented and independently accepted at `5d8c0b0c` on
`development`, after two NEW complete cumulative clean reviews and a separate
clean secret-flow security sitting. The [Step 3 acceptance register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-3-acceptance--2026-10-16)
joins every verified correction, permanent/causal evidence and precise trust/
historical-content limits. Earlier decision-acceptance notes do not claim this
later implementation landing. Other Wave 3 decisions and increments remain
staged; this note does not close ADR-0112 policy work, whole-wave publication or
merge. No historical ADR body is rewritten.

> Amended 2026-11-19 by [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §3: an exact `allowedCommands` entry is split by one quote-aware tokenizer and compared to the call **element by element** (`PolicyTarget` carries the argv), so `cat a b` no longer admits `["cat","a b"]`. Globs stay string-level and opt-in; an open quote in an entry is a strict-config error.

> Amended 2026-12-22 by [ADR-0268](0268-scope-dependency-transfers-and-workflow-isolation-to-the-operation.md). Workflow and named agent step requirements can only narrow process access.
