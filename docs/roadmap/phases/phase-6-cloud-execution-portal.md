# Phase 6 — Cloud execution and web portal

> Status: Not started — **PRODUCT PHASE 2**, the **second** Phase-2 deliverable (after [phase-5-managed-inference.md](phase-5-managed-inference.md)). Hard-gated on all of Product Phase 1 (Phases 0–4) being shipped and battle-tested by real users.

- **Related**: [phase-5-managed-inference.md](phase-5-managed-inference.md) (prior phase, the first Phase-2 deliverable), [phase-4-vscode.md](phase-4-vscode.md) (closes Product Phase 1), [../README.md](../README.md), [../../architecture/cloud-phase-2.md](../../architecture/cloud-phase-2.md), [../../architecture/managed-inference.md](../../architecture/managed-inference.md), [../../architecture/local-first-and-security.md](../../architecture/local-first-and-security.md), [../../architecture/shared-core-engine.md](../../architecture/shared-core-engine.md), [../../reference/portal/api-reference.md](../../reference/portal/api-reference.md), [../../reference/contracts/sse-event-schema.md](../../reference/contracts/sse-event-schema.md), [../../reference/shared-core/database-schema.md](../../reference/shared-core/database-schema.md), [../../decisions/0008-local-first-phase-1-cloud-phase-2.md](../../decisions/0008-local-first-phase-1-cloud-phase-2.md), [../../decisions/0012-managed-inference-dual-mode.md](../../decisions/0012-managed-inference-dual-mode.md), [../../decisions/0005-sqlite-drizzle-local-postgres-cloud.md](../../decisions/0005-sqlite-drizzle-local-postgres-cloud.md)

## Ownership review

**Planning only.** Resolve ownership for every workstream **6.A through
6.L** and M7 before scheduling implementation. [ADR-0251](../../decisions/0251-align-managed-clients-and-account-ownership.md)
is Proposed. The product owner must resolve it or adopt a replacement at
[R5-00](phase-5-managed-inference.md#r5-00-reconcile-product-decisions).
Reconcile that outcome with Portal service plans and record a separate cloud
proposal naming the host, repository and accountable owner of each
extension. [ADR-0252](../../decisions/0252-allow-isolated-managed-development.md)
allows isolated Managed development only. It grants no Phase 6 authority.

The workstreams below use these **candidate responsibilities**.

| Owner | Contribution if approved |
| --- | --- |
| Relavium | Local hosts, shared engine and schema contracts, client integration and parity tests. |
| Cloud execution | Infrastructure, workers, execution data and APIs, including triggers, replay and enforcement of delegated permissions. The host and repository remain open. |
| Portal | Accounts, organizations, roles, gateway, billing, entitlements, usage and administration. Extend the control plane for cloud runs. |
| Product owner | Resolve ownership, assess deployment evidence and decide launch. |

No workstream assigns an API or portal app to this workspace. Use one
customer, subscription and ledger throughout. Preserve the account-free
local default and keep Managed inference independent of cloud execution.

## Goal

Add optional cloud **execution** and views in the web control plane so teams
can run workflows server-side (24/7 automation, sharing, cloud triggers), manage
usage/quota/licensing, and govern access — with a **transparent local→cloud switch
behind the engine's execution-mode interface**, so the *same* `@relavium/core`
runs in both modes with no fork ([ADR-0008](../../decisions/0008-local-first-phase-1-cloud-phase-2.md)).
This is the **heavy cloud-execution plane**, distinct from and sequenced **after**
the thin managed-inference gateway ([phase-5-managed-inference.md](phase-5-managed-inference.md),
[ADR-0012](../../decisions/0012-managed-inference-dual-mode.md)): there the engine
stayed local and only LLM egress was proxied; here the engine itself runs in cloud
workers. Cloud workers may use **BYOK-cloud** (the user's key in a server-side
store) and/or the Phase-5 managed gateway for LLM egress, but `managed` inference
does not depend on this phase. Build this only after Phase 1 reveals which workflows
users actually share, which triggers they use, and where the engine's real
bottlenecks are.

## Outcomes (Definition of Done)

- A stable **`ExecutionHost` interface** resolves local-vs-cloud once at engine
  creation; surfaces never branch on mode and never change code to run in the cloud.
- The **execution API** wraps `@relavium/core` with queue dispatch, durable
  state and HTTP SSE, emitting the canonical `RunEvent` union unchanged.
- **Cloud workers** pull BullMQ jobs and run the unmodified engine in isolated,
  egress-restricted processes; ephemeral storage is wiped on completion.
- The execution API honors the account authority's tenant and permission
  decisions. Data-layer isolation applies to every tenant-owned row.
- The existing control plane presents runs, gates, usage and audit evidence.
- **Webhook and schedule triggers** are functional; **human-gate notifications**
  go out over email/Slack with idempotent, first-decision-wins resolution.
- **Billing and quota enforcement** (budget alerts, warn/pause/hard-stop) and a
  **passing multi-tenant security audit** of the four key-leak surfaces.
- All Phase 1 surfaces still run fully locally with **no account**, unchanged.

## Scope

### In scope (all Product Phase 2)

- The **engine execution-mode switch** (`ExecutionHost` seam) so local and cloud
  share one engine and one event contract.
- The **execution API** for run submission, dispatch, Redis Streams SSE
  (`sequenceNumber` gap detection and `Last-Event-ID` resync per the
  [SSE event schema](../../reference/contracts/sse-event-schema.md)), state,
  tenant enforcement, gate fulfillment and triggers.
- **Cloud workers** — BullMQ worker pools (orchestrator / node / system) running
  the same `@relavium/core` + `@relavium/llm` with a server-side AES-256-GCM key
  store and restricted egress.
- Control-plane integrations for replay URLs, the gate inbox and cost
  reporting, using the existing account, role and billing contracts.
- **Triggers**: webhook endpoint enqueues a run; cron via BullMQ repeat jobs.
- **Human-gate notifications** via email/Slack; unified gate inbox.
- Runtime enforcement of approved spending limits and reporting of usage.
- A `sync to cloud` path on desktop + CLI driven by the engine mode switch.
- A **multi-tenant security review** before ship.

### Explicitly out of scope (even within Phase 2)

- **Rewriting or forking the engine for the cloud.** The API *wraps* the same
  `@relavium/core`; any cloud-only behavior lives behind the `ExecutionHost`
  interface, never in a parallel engine ([ADR-0008](../../decisions/0008-local-first-phase-1-cloud-phase-2.md)).
- **Breaking any Phase 1 surface.** Local-first must keep working with no account.
- **Syncing full LLM transcripts.** The cloud is a control/execution plane, never
  a transcript archive — transcripts stay local (local mode) or in ephemeral
  worker storage wiped on completion (cloud mode).
- Building a second identity service, portal, subscription system or ledger.
- **A shared public workflow marketplace** (later, if ever).
- **Self-hosted / VPC / data-residency deployment** beyond design hooks — an
  Enterprise concern tracked, not delivered, this phase.

## Work breakdown

Ordered workstreams. Each maps to the global spine; ids `6.C`, `6.D`, `6.E`,
`6.G`, `6.J`, `6.K` are on or near the critical path (`6.C → 6.D → 6.E → 6.J`).
The dependency flow:

```mermaid
flowchart TB
    A["6.A · gate review<br/>+ infra bootstrap"] --> B["6.B · packages/db<br/>Postgres target + RLS"]
    A --> C["6.C · ExecutionHost seam<br/>(mode switch)"]
    B --> D["6.D · execution API<br/>+ BullMQ dispatch"]
    C --> D
    D --> E["6.E · Redis-Streams SSE<br/>(gap-detect + resync)"]
    D --> F["6.F · cloud worker pool<br/>+ server key store"]
    B --> G["6.G · account integration<br/>+ multi-tenancy"]
    G --> D
    E --> H["6.H · triggers +<br/>gate notifications"]
    F --> H
    G --> J["6.J · portal views<br/>(control plane)"]
    E --> J
    G --> I["6.I · usage +<br/>quota enforcement"]
    I --> J
    J --> K["6.K · enterprise<br/>(permissions/audit)"]
    I --> K
    H --> L["6.L · security audit<br/>+ launch"]
    K --> L
```

### 6.A — Phase-2 go-gate review and cloud infra bootstrap

**Lead under proposal · Product owner.** Check the [ownership review](#ownership-review)
and [ADR-0008](../../decisions/0008-local-first-phase-1-cloud-phase-2.md) gates
before any cloud code or provisioning. Record field evidence from Phases
0–4, requested triggers, run volume, approved account contracts and a
named execution host. Check the platform-independent engine boundary.
Only then may the cloud execution owner provision private staging,
CI/CD, database, queues, object storage and secret custody for execution.

**Acceptance.** Document the decision and approved scope. Demonstrate
the staging dependencies from CI without a new account service or engine fork.

### 6.B — `packages/db`: Postgres target, multi-tenancy, and migrations

**Proposed leads.** Relavium would maintain the shared schema contract
and preserve local SQLite behavior. Cloud execution would own the Postgres
deployment, migrations and tenant isolation under that contract ([ADR-0005](../../decisions/0005-sqlite-drizzle-local-postgres-cloud.md)).

**Tasks:**
- Target the existing `runs` / `run_events` / `run_costs` schema (canonical DDL in
  [database-schema.md](../../reference/shared-core/database-schema.md)) at Postgres,
  handling the documented SQLite-vs-Postgres dialect differences in `packages/db`.
- Store execution data, trigger registrations and audit references against
  stable account, workspace and quota identifiers. Keep users, memberships,
  authorization tokens and balances in the account service.
- Add `org_id` to every multi-tenant row and enforce **Postgres Row-Level Security**
  so tenancy isolation lives at the data layer, not in app code alone.
- Bring the `media_objects` / `media_references` tables (canonical DDL in
  [database-schema.md](../../reference/shared-core/database-schema.md), [ADR-0042](../../decisions/0042-engine-media-storage-substrate-mediastore-deinline-retention.md))
  under tenancy: add `org_id`, enforce RLS on both, and scope the object-storage
  retention sweep per `org_id`. Decide the **cross-org CAS dedup** boundary — content-addressed
  bytes may be physically shared, but a `media_reference` (and any count/byte usage signal) is
  never visible across `org_id`, consistent with managed-mode counts-not-content
  ([ADR-0015](../../decisions/0015-managed-mode-data-handling-and-compliance.md)).
- Build the migration toolchain validated against **both** SQLite and Postgres in
  CI; document which dialect each migration targets.
- Define the opt-in local→cloud sync mapping (metadata only — `runId`,
  `workflowId`, status, duration, timestamps, tags; **never** outputs/transcripts)
  per the [sync model](../../reference/portal/api-reference.md#sync-model-opt-in-metadata-only).

**Acceptance:** migrations apply cleanly to a fresh Postgres 16; RLS blocks
cross-`org_id` reads/writes in a test that asserts isolation; the same schema still
builds against SQLite with the Phase-1 surfaces green.

### 6.C — `ExecutionHost` seam: the transparent local→cloud switch *(critical path)*

**Lead under proposal · Relavium.** Agree the host contract before the API.

**Tasks:**
- Define `LocalExecutionHost` (local process, OS keychain and SQLite) and
  `CloudExecutionHost` (client of the execution API).
- Resolve a user's explicit execution choice once at creation. A stored
  preference must still apply to this account and workflow. The default
  is local. Signing in alone never moves execution or selects Managed.
  Keep the [host boundary](../../architecture/cloud-phase-2.md#the-transparent-localcloud-switch)
  separate from inference selection.
- Guarantee both hosts emit the **identical** `RunEvent` union from the same
  `RunEventBus`; only the transport differs (in-process/IPC vs HTTP SSE). Add a
  parity test asserting event shape equality across hosts.
- Enforce the two non-negotiable safety rules: **never silently fall back from
  cloud to local** (raise an explicit error suggesting a switch), and **never sync
  full transcripts** in any mode.
- Keep all cloud-specific behavior behind this seam; add an import-zone lint so
  cloud concerns cannot leak into `@relavium/core`.

**Acceptance:** the same workflow runs via `LocalExecutionHost` and (against
staging) `CloudExecutionHost` with byte-identical `RunEvent` types and no surface
code change; the no-silent-fallback and no-transcript-sync rules are covered by tests.

### 6.D — Execution API and dispatch *(critical path)*

**Lead under proposal · Cloud execution.** The API enqueues work and
delegates execution to workers.

**Tasks:**
- Connect the execution router to Postgres and Redis. Accept identities
  only through the approved account contract.
- Implement run submission: `POST /runs` accepts `workflow + inputs + identity`,
  persists run state, enqueues a BullMQ job, returns a `runId`; `GET /runs/{runId}`
  returns current state, outputs, and an events replay (per the
  [cloud execution endpoints](../../reference/portal/api-reference.md#cloud-execution-endpoints-phase-2-data-plane)).
- Define the BullMQ queues and job payloads for the **orchestrator / node / system**
  worker pools; add the **lint rule that bans serializing any provider key into a
  job payload**.
- Add a Redis sliding-window rate limiter and per-org concurrency caps.
- Add the media byte-delivery endpoint `GET /media/{handle}` (with `?range` / HTTP `Range`): stream stored media from the object-store `MediaStore`, gated by the same `org_id`-scoped scope-set authz and byte-range bound as the engine's `read_media` gate ([ADR-0044](../../decisions/0044-media-access-governance-read-media-save-to-cost.md) §1 — the cloud host of the deferred `MediaReadAccess` impl + session-scope population). The browser consumer (a portal preview) is wired in 6.J; no media bytes ever reach a job payload or an SSE frame.
- Enforce authenticated `org_id` scoping on every route. Use fixtures only
  for isolated contract tests. Require 6.G before admitting real callers.

**Acceptance:** a `POST /runs` from `CloudExecutionHost` enqueues a job whose
payload carries no secrets; `GET /runs/{runId}` reflects the queued/running state;
all routes reject requests outside the caller's `org_id`.

### 6.E — Redis-Streams SSE transport (gap-detection + resync) *(critical path)*

**Lead under proposal · Cloud execution.** Deliver the canonical event
stream over HTTP SSE. Recheck account and run access on subscription,
replay and resync, including after a permission change.

**Tasks:**
- Workers publish each `RunEvent` to a per-run Redis Stream; `GET /runs/{runId}/events`
  serves `text/event-stream`, mapping the SSE `id:` field to `sequenceNumber`.
- Implement reconnection: `Last-Event-ID` resumes the stream; a `sequenceNumber`
  jump triggers a full resync via `GET /runs/{runId}/state` against durable Postgres
  state (per the [SSE schema](../../reference/contracts/sse-event-schema.md#phase-2--cloud-http-sse)).
- Match the documented client `SseManager`: singleton `EventSource` lifecycle with
  exponential-backoff reconnect (500ms → 1s → 2s → 4s, cap 30s).
- Confirm `agent:tool_call.toolInput` is sanitized and `agent:tool_result.outputSummary`
  truncated over SSE exactly as over IPC; no secret ever appears in a stream frame.
- Add a chaos test: kill the connection mid-run and assert zero lost/duplicated
  events after resync.

**Acceptance:** a long run streamed over SSE survives forced disconnects with
lossless reconnection (gap-detect + resync); the delivered event sequence is
identical to the same workflow run locally over IPC.

### 6.F — Cloud worker pool + server-side key store

**Lead under proposal · Cloud execution.** Run the unmodified engine
in isolation. Honor the delegated tenant, run and spend permissions.
Keep provider credentials for Managed inference at the gateway.

**Tasks:**
- Build the BullMQ worker that pulls jobs and invokes the **same** `@relavium/core`
  + `@relavium/llm` (one worker thread per agent node, mirroring local execution).
- Implement the server-side **AES-256-GCM** key store for
  BYOK-cloud runs; keys are read at call time inside the worker and **never** serialized
  into job/checkpoint/log/event data.
- Isolate workers: egress restricted to allowed LLM providers + declared MCP
  servers; ephemeral run storage wiped on completion; large outputs to object storage.
- Wire checkpoint/resume to Postgres so a paused (human-gate) run survives worker
  recycling and resumes on any worker.
- Add per-worker resource limits and graceful drain for deploys.
- Implement the **object-storage `MediaStore`** variant (the cloud twin of the local CAS): content-addressed `put`/`readRange` over the object store provisioned in 6.A, plus a **BullMQ periodic sweep** that runs the engine's terminal-state + grace-window reclaim against `media_references`/`media_objects` (the cloud owner of the host GC obligation — the CAS-orphan and clean-terminal-reclaim sweeps deferred from 1.AF), per [ADR-0042](../../decisions/0042-engine-media-storage-substrate-mediastore-deinline-retention.md). The byte-egress failover + re-materialization (`resolveForEgress`) wired in the worker is the cloud `resolveForEgress` host of [ADR-0043](../../decisions/0043-media-egress-failover-rematerialization-ssrf.md).

**Acceptance:** a multi-node workflow completes on the worker pool using the
encrypted key store with no key in any payload/log; a run paused at a human gate
resumes on a *different* worker; egress to a non-allowed host is blocked.

### 6.G — Delegated identity and tenancy *(critical path)*

**Lead under proposal · Cloud execution.** Consume Portal identity,
workspace membership and scoped permissions. Validate them on each route,
in queue consumers and at resume. Enforce 6.B row-level security.
Keep device credentials in host custody. Account selection, revocation
and refresh follow the [reviewed client contract](phase-5-managed-inference.md#52-device-identity-and-selection).

**Acceptance.** Verify access through the API and directly at the data
layer. A revoked member loses access. A different tenant cannot see runs,
gates, usage or tokens. Signing in leaves local execution unchanged.

### 6.H — Triggers and human-gate notifications

**Lead under proposal · Cloud execution.** Bind registrations, scheduled
dispatch and gate decisions to current delegated permissions. Portal
provides the authenticated inbox and delivery preferences.

**Tasks:**
- **Webhook triggers**: an authenticated endpoint validates the payload and enqueues
  a run; signature verification + per-trigger rate limits.
- **Schedule triggers**: cron via BullMQ repeat jobs, registered in the `triggers`
  table; pause/resume/inspect from the portal (design from
  [ideas/scheduled-and-webhook-triggers.md](../../ideas/scheduled-and-webhook-triggers.md)).
- **Gate notifications**: on `human_gate:paused`, fan out email/Slack to the assignee
  with a deep link; the unified gate inbox lists pending gates across surfaces.
- Gate fulfillment is **idempotent — first valid decision wins** across any channel
  (`POST /runs/{runId}/gates/{gateId}/decide`); a decision emits `human_gate:resumed`
  and the run continues; `timeout_action` maps to `decidedBy: 'timeout'`.
- Notifications carry **no transcript content** — only metadata + the decision link.

**Acceptance:** a scheduled run fires on cron; a webhook enqueues a run; a paused
gate emails a deep link and approving it (from email or portal) resumes the run
exactly once even if two channels respond concurrently.

### 6.I — Usage reporting and quota enforcement

**Lead under proposal · Cloud execution.** Read approved budget and
entitlement decisions from Portal at submission and during a run.
Enforce holds and stops. Send usage with stable run and dispatch
identifiers so retries cannot create another charge. Keep direct BYOK
available independently.

Persist realized costs even on failed or cancelled paid media jobs
([ADR-0045](../../decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md)
§5). Keep unknown prices distinguishable from zero and enforce the
[approved spend basis](../../decisions/0188-model-spend-uses-the-approved-route-and-records-its-basis.md).
Portal provides alerts, customer terms, usage aggregates and exports.

**Acceptance.** Test concurrent submissions, interruptions, denied
continuation, terminal costs and replay. Reconcile the account ledger
and exported usage against the same dispatches exactly once.

### 6.J — Cloud views in the control plane *(critical path · M7)*

**Lead under proposal · Portal.** Add execution views to the existing
control plane. Cloud execution supplies the APIs and enforces permissions.

**Tasks:**
- Implement **run-replay URLs**: open a run by id, stream live `RunEvent`s over SSE
  (6.E), or replay a finished run from durable state — the same per-node status map
  and cost waterfall the desktop renders.
- *(lower priority · record-only)* Progressive media-preview over portal SSE — the reserved streaming triad (`media_start`/`media_delta`/`media_end`) + `partialRef` partial-write semantics ([ADR-0046](../../decisions/0046-inline-media-out-via-generate-streaming-triad-deferred.md) §4; the reserved `partialRef` in [ADR-0044](../../decisions/0044-media-access-governance-read-media-save-to-cost.md)). Deferred: it touches the frozen `StreamChunk` seam and needs an output-side de-inline hook, so it lands only if a portal progressive-preview surface is genuinely demanded; a media-output turn is typically terminal/single-shot.
- Connect the gate inbox to authorized decisions and link to the existing
  account usage and export views.
- Keep the browser out of the data path: it **never** calls LLM providers directly —
  all cloud LLM calls go through workers, so no key ever appears in a network tab.

**Acceptance:** a team member logs in, watches a live cloud run replay over SSE,
shares a run-replay URL a teammate can open, decides a pending gate from the
browser, and views usage-vs-quota — with no provider key visible in any network tab.

### 6.K — Enterprise permissions and audit *(M7)*

**Lead under proposal · Cloud execution.** Consume Portal SSO-backed
identities, workspace membership, roles and retention policies. Apply
the current decision at every protected action and at the data layer.

**Tasks:**
- Implement the reserved **`{ kind: 'workspace', id }` `read_media` authz scope** — the additive scope kind that lets a shared-asset / team-workspace consumer read media across sessions within an org (its first real consumer is the workspace feature above; no handle-model migration), per [ADR-0044](../../decisions/0044-media-access-governance-read-media-save-to-cost.md) (which shipped the `session` kind at 1.AF and reserved `workspace`).
- Emit tamper-resistant execution audit evidence with principal, workspace,
  action and result. Link it to the account audit trail. Portal supplies
  membership history and authorized exports.

**Acceptance.** Show that a role change affects the next action, including
a pending gate or media read. Verify the tenant-scoped audit export.

### 6.L — Multi-tenant security audit and launch

**Lead under proposal · Product owner.** Collect evidence for the named
revisions of all three contributions. Keep launch subject to independent
security review and an explicit decision.

**Tasks:**
- Audit the **four key-leak surfaces** named in
  [cloud-phase-2.md](../../architecture/cloud-phase-2.md#key-security-note-for-phase-2):
  the at-rest key store, job payloads, exported YAML, and the browser network tab.
- Verify tenancy isolation end-to-end (API + RLS + queues + SSE streams) and that
  cross-org access is impossible at every layer.
- Confirm the load-bearing privacy guarantee: **full LLM transcripts are never
  synced** in any tier or mode (local or cloud).
- Penetration-test webhook/trigger endpoints, rate limits, token revocation, and
  quota-bypass / cost-abuse vectors; run the
  [security review](../../standards/security-review.md) checklist.
- Verify every Phase 1 surface still runs fully locally with no account, unchanged
  (regression gate). Record the product owner’s decision before rollout.

**Acceptance.** The security audit passes with no open high or critical
findings across the four leak surfaces and tenancy isolation. Local
regression checks pass. Record the approved revisions and rollout result.

## Milestones

M7 is a joint product milestone. The candidate owners above each supply
their evidence, including the 6.L launch decision.

| # | Milestone | Completed by |
|---|-----------|--------------|
| 6.M1 | Gate met; infra + one Drizzle schema target Postgres with RLS | 6.A, 6.B |
| 6.M2 | `ExecutionHost` seam proven: same engine, identical `RunEvent`s, no fork | 6.C |
| 6.M3 | Cloud engine end-to-end: submit → enqueue → worker run → lossless SSE | 6.D, 6.E, 6.F |
| 6.M4 | Delegated identity and isolation verified | 6.G |
| 6.M5 | Triggers, gate notifications and usage reconciliation verified | 6.H, 6.I |
| 6.M6 | Cloud views, permissions and audit verified | 6.J, 6.K |
| **M7** | **Joint cloud release after security and local regression checks** | **6.A–6.L, product owner approval** |

## Dependencies

- **All of Product Phase 1 (Phases 0–4)** shipped and battle-tested by real users —
  the hard gate that starts this phase ([ADR-0008](../../decisions/0008-local-first-phase-1-cloud-phase-2.md)).
- The engine's clean hosting boundary (`WorkflowEngine.start()` against an interface, zero
  platform-specific imports in `@relavium/core`), designed in Phase 1 and exercised
  locally through Phase 4.
- The canonical **`RunEvent` union** ([sse-event-schema.md](../../reference/contracts/sse-event-schema.md))
  with `sequenceNumber` gap-detection — the same contract both transports emit.
- The **one Drizzle schema** and the SQLite↔Postgres dual-DB strategy
  ([ADR-0005](../../decisions/0005-sqlite-drizzle-local-postgres-cloud.md),
  [database-schema.md](../../reference/shared-core/database-schema.md)).
- Reviewed control-plane contracts for accounts, usage and permission
  decisions. The [API reference](../../reference/portal/api-reference.md)
  is a draft pending the ownership review.
- The cross-cutting **secret-handling rules**
  ([local-first-and-security.md](../../architecture/local-first-and-security.md))
  that carry forward into the server-side key store.

## Exit criteria (go / no-go)

All must be true to consider Product Phase 2 shipped:

1. A team logs in, imports a workflow YAML from git, runs it in the **cloud**,
   shares a run-replay URL, and approves a human gate via an **email link**.
2. The same `@relavium/core` executes the workflow in cloud mode with **no engine
   fork** — local→cloud is a mode flag through `ExecutionHost`, not a divergent
   code path.
3. Cloud SSE delivers the canonical `RunEvent`s with **lossless reconnection**
   (`sequenceNumber` gap-detection + state resync), identical in shape to local IPC.
4. **Multi-tenancy is provably isolated** (API + RLS + queues + SSE) and the
   security audit of the four key-leak surfaces passes with no high/critical findings.
5. Quota enforcement (warn / pause / hard-stop) and budget alerts fire correctly;
   full LLM transcripts are **never** synced in any tier or mode.
6. **All Phase 1 surfaces still run fully locally with no account, unchanged.**

## Risks & mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| **Premature cloud build** | Wasted effort on the wrong features | Hard gate (6.A): all of Phase 1 battle-tested first ([ADR-0008](../../decisions/0008-local-first-phase-1-cloud-phase-2.md)); build for the workflows/triggers users actually asked for. |
| **Engine fork pressure** | Two diverging engines, parity drift | All cloud behavior behind the `ExecutionHost` seam (6.C); import-zone lint keeps cloud concerns out of `@relavium/core`; the API wraps the same engine. |
| **Local vs cloud event parity drift** | Surfaces misrender cloud runs | Both transports emit the same `RunEvent` union from the same `RunEventBus`; cross-host parity + SSE chaos tests (6.C, 6.E). |
| **Multi-tenant data leakage** | Cross-org exposure, breach | Tenancy at the data layer (Postgres RLS, 6.B) plus app-level `org_id` scoping; isolation tests at API and DB (6.G); audit gate (6.L). |
| **Provider-key leakage in the cloud** | Credential compromise | AES-256-GCM at rest; lint bans keys in job payloads; keys read at call time only; audit the four leak surfaces before ship (6.F, 6.L). |
| **Silent cloud→local fallback** | Credential leak / bypassed enterprise controls | Engine never silently falls back; an unreachable cloud raises an explicit error suggesting a switch (6.C). |
| **Cost abuse / runaway spend** | Unbounded LLM bills | Per-org concurrency + rate limits (6.D); budgets with warn/pause/hard-stop enforcement at submission and mid-run (6.I). |
