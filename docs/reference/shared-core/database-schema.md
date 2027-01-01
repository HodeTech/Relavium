# Database Schema (Local SQLite)

> Last updated: 2026-12-20

- **Status**: Reference
- **Surface**: Shared — Desktop (Tauri v2, `tauri-plugin-sql`/SQLCipher), CLI (`better-sqlite3`, [ADR-0021](../../decisions/0021-node-sqlite-driver-better-sqlite3.md)/[ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)), and VS Code (a wasm SQLite build). One schema, three drivers — see [Concurrency & transaction behavior](#concurrency--transaction-behavior) and [Encryption at rest](#encryption-at-rest) for the per-surface divergences.
- **Scope**: Phase 1, local-first. Schema managed by Drizzle ORM in `packages/db` (see [project-structure.md](../../project-structure.md)).
- **Related**: [desktop/keychain-and-secrets.md](../desktop/keychain-and-secrets.md), [desktop/tauri-plugins.md](../desktop/tauri-plugins.md), [../contracts/workflow-yaml-spec.md](../contracts/workflow-yaml-spec.md), [../contracts/sse-event-schema.md](../contracts/sse-event-schema.md), [../../architecture/cloud-phase-2.md](../../architecture/cloud-phase-2.md), [../../architecture/managed-inference.md](../../architecture/managed-inference.md), [../../architecture/local-first-and-security.md](../../architecture/local-first-and-security.md)

This is the canonical reference for the **local** run-history and catalog database that the desktop app (and the Phase-2 CLI) persists on the user's machine. There is no cloud, no account, and no server in Phase 1 — every table below lives in a single local SQLite file. **At-rest encryption is per-surface:** the desktop opens `history.db` with SQLCipher, while the Phase-2 **CLI** opens the same **path** with `better-sqlite3` **unencrypted, guarded by `0600`/`0700` OS permissions** ([ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)). Because a standard `better-sqlite3` build cannot open a SQLCipher file (nor vice-versa), the two surfaces **cannot share one file** — see [Encryption at rest](#encryption-at-rest) and the cross-host callout under the agent-session tables. The Phase-2 PostgreSQL divergences are described at the end and detailed in [../../architecture/cloud-phase-2.md](../../architecture/cloud-phase-2.md).

## Storage layout

```mermaid
flowchart TB
  subgraph Global["~/.relavium/ (global, cross-project)"]
    H["history.db<br/>(desktop: SQLCipher · CLI: 0600/0700 OS perms)<br/>full run + event + cost history"]
  end
  subgraph Project["{projectRoot}/.relavium/ (per-project, git-committed)"]
    WF[".relavium/workflows/*.relavium.yaml<br/>workflows (source of truth)"]
    AG[".relavium/agents/*.agent.yaml<br/>agents (source of truth)"]
  end
  WF -. parsed at run time .-> H
  AG -. parsed at run time .-> H
```

The CLI stores run and chat history in the operator database. The project
contains authored definitions. The CLI creates no project history mirror.

| Database | Path | Encryption | Contents | Git |
|----------|------|-----------|----------|-----|
| Global history | `~/.relavium/history.db` | Desktop: SQLCipher (key from OS keychain) · CLI: none — `0600`/`0700` OS perms ([ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)) | Full runs, every event, every cost row, the catalog tables | Never committed |

Private authoring definitions and personal library templates are separate
non-database operator state, not run history or project catalog aliases.
The checked storage layout, ownership and recovery contracts are in
[artifact custody](../cli/artifact-custody.md).

The database is opened with `PRAGMA journal_mode = WAL` (readers never block the writer and vice-versa — but SQLite still allows **only one writer at a time**, so engine authors must funnel `run_events` and other hot-path writes through a single serialized writer, never concurrent writers) and `PRAGMA foreign_keys = ON` per connection (SQLite does **not** enforce foreign keys by default). The CLI has no automatic 90-day expiry for run events. Archiving history changes visibility and keeps the records available for restoration.

The Node client also uses `secure_delete = ON`. After migration and session-effect high-water initialization,
it clears all legacy session effect results in an owned transaction, then checkpoints WAL with `TRUNCATE`;
every session effect sweep repeats that after-commit checkpoint, including an empty sweep. Logical suppression
is immediate; physical erasure requires a successful checkpoint. A busy reader and pages freed before the
upgrade remain accepted residuals. See [effect-journal.md §11](effect-journal.md#11-secrets-what-a-row-may-hold).

> Workflows and agents are **not** the database's source of truth. The git-committable YAML files (`.relavium.yaml` / `.agent.yaml`) are authoritative; see [../contracts/workflow-yaml-spec.md](../contracts/workflow-yaml-spec.md) and [../contracts/agent-yaml-spec.md](../contracts/agent-yaml-spec.md). The catalog tables below cache and snapshot them for fast querying, run reproducibility, and offline browsing.

## Node client failure provenance

`@relavium/db` exports `isOwnedStorageFailure(value: unknown): boolean` as a
read-only origin query for the Node client. Its authority is private object
identity recorded at an owned native database or filesystem operation, not a
public error constructor, message, errno-shaped field or arbitrary cause.
Callers cannot mint or decode that authority through the package's public API.
`DbOpenError` retains its existing constructor, code/path, identity and cause
contract; an owned failure can transfer its fact to the existing wrapper.

Factory-created clients retain an exact private association with their native
connection. SQLite classification requires the installed native `SqliteError`
brand and an explicit storage-code allowlist; generic `SQLITE_ERROR`, malformed
native failures and unknown codes do not qualify. Owned filesystem failures
require the native Error shape and matching code/errno for `EACCES`, `EPERM`,
`ENOSPC` or `EROFS`. Creation, configured PRAGMAs, migration/privacy operations
and actual media-filesystem/SQLite-lock catches supply or transfer facts at their
operation boundaries. This is not a classifier for arbitrary SQL or foreign
clients.

Migration continues to call the installed Drizzle migrator unchanged. At that
one owned operation, a verified imported public `DrizzleError` may transfer a
fact from its single own data `cause` only when that cause is the verified
native SQLite error. There is no recursive cause traversal, driver fork,
connection instrumentation or replacement query/transaction implementation.
Foreign clients and wrappers without the factory's exact native association
supply no origin authority.

Checkpoint failures retain native origin before conversion to the existing
privacy error. Busy/locked checkpoint deferral, logical versus physical
erasure, recovery and migration locking retain their existing semantics.
Media wrappers transfer only already-established facts; typed reason `io`
alone grants none. Media error grammar, identity checks and retention policy
remain unchanged. The [CLI disposition contract](../cli/commands.md#failure-classification-and-remedies)
owns presentation and recovery advice; origin does not certify receipt
durability, absence of effects or safe retry.

## SQLite type conventions

Because this schema is adapted from a Postgres-first design (see [../../analysis/_archive/](../../analysis/_archive/)), the following local-first conventions apply consistently across every table:

| Concept | Postgres (Phase 2) | SQLite (Phase 1, here) |
|---------|--------------------|------------------------|
| Primary key | `UUID DEFAULT gen_random_uuid()` | `TEXT` UUID generated in application code (Drizzle) |
| Structured blob | `JSONB` | `TEXT` (JSON string); query with `json_extract()` |
| String array (tags) | `TEXT[]` | `TEXT` (JSON array, e.g. `["review","ci"]`); query with `json_each()` |
| Timestamp | `TIMESTAMPTZ` | `INTEGER` (Unix epoch ms) for reliable ordering; timezone handled in app code |
| Money / cost | `NUMERIC(14,8)` | `INTEGER` **micro-cents** (USD x 100,000,000, i.e. cents x 1,000,000 — one micro-cent = 1e-8 USD = 1e-6 cent) to avoid IEEE-754 rounding. The `NUMERIC(14,8)` Postgres form is consistent: 8 fractional digits = 1e-8 USD = one micro-cent. Canonical unit definition: [../shared-core/llm-provider-seam.md](../shared-core/llm-provider-seam.md#6-usage). |
| Enum | `CREATE TYPE ... AS ENUM` | `TEXT` with a `CHECK` constraint |
| Soft delete | `deleted_at TIMESTAMPTZ` partial index | `deleted_at INTEGER NULL`; partial indexes supported since SQLite 3.8.9 |

See the [PostgreSQL divergences](#phase-2-postgresql-divergences) for cloud execution.

## Tables

The local schema is the Postgres 13-table design reduced to what a single-user, local-first app needs. The two LangGraph checkpoint tables are **dropped** (the engine is pure TypeScript — no LangGraph; see [decision 0003](../../decisions/0003-pure-ts-engine-not-langgraph-python.md)); checkpoint/resume needs no dedicated table — engine state is **reconstructed from `step_executions` + `run_events`** (+ `messages` for an orchestrator's history), per [execution-model.md](../../architecture/execution-model.md#5-checkpoint-each-node-boundary). `workflow_schedules` is **Phase 2 only** (schedule/webhook triggers require a cloud listener; see [../../ideas/scheduled-and-webhook-triggers.md](../../ideas/scheduled-and-webhook-triggers.md)). The `*_versions` tables are unnecessary locally because version history is provided by git on the YAML files.

### Entity relationships

This diagram focuses on execution, session and history records. It shows
structural columns. See the [provider, catalog and spend inventory](#mvp-9-provider-catalog-and-spend-persistence)
for the other tables and the [Drizzle schema](../../../packages/db/src/schema.ts)
for the complete column definitions.

Every edge is a real foreign key in `schema.ts`; two are deliberately absent — see the note beneath the diagram. `model_metadata` and `catalog_meta` ([ADR-0072](../../decisions/0072-model-metadata-in-the-db-behind-a-generated-offline-floor.md)) are **FK-less leaves** (no edges): `model_metadata` is keyed by `model_id`, not the `model_catalog` UUID, on purpose. `run_effects` ([ADR-0080](../../decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md)) is a third, for a different reason: an unresolved effect row is exactly the record an operator needs **after** the run is purged, so a cascade would delete it at the worst moment. `run_pins` ([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §5) is a fourth: a workflow pin names a catalog slug that lives on disk, and a run pin must outlive its run's purge to be shown as gone.

```mermaid
erDiagram
    llm_providers {
        uuid id PK
        text name
        text display_name
        text kind
    }
    model_catalog {
        uuid id PK
        uuid provider_id FK
        text model_id
        text display_name
        text source
    }
    agents {
        uuid id PK
        uuid model_id FK
        text slug UK
        text name
    }
    workflows {
        uuid id PK
        text slug UK
        text name
    }
    runs {
        uuid id PK
        uuid history_archive_id FK
        uuid workflow_id FK
        text status
        text execution_mode
    }
    step_executions {
        uuid id PK
        uuid run_id FK
        uuid agent_id FK
        uuid model_id FK
        text node_id
        text status
    }
    messages {
        uuid id PK
        uuid step_execution_id FK
        text run_id "denormalized, no FK"
        int sequence_number
        text role
    }
    run_events {
        uuid id PK
        uuid run_id FK
        text step_execution_id "denormalized, no FK"
        int seq
        int checked_previous_seq
        text event_type
    }
    run_costs {
        uuid id PK
        uuid run_id FK
        uuid model_id FK
        text node_id
    }
    run_admission_writes {
        uuid run_id PK
        integer private_delivery
    }
    run_leases {
        uuid run_id PK, FK
        text owner_id
        integer generation
        integer expires_at
    }
    run_effects {
        uuid id PK
        text scope
        integer slot
        text tool_id
        text state
    }
    agent_sessions {
        uuid id PK
        uuid history_archive_id FK
        int effect_turn_high_water
        int usage_invocation_high_water
        uuid agent_id FK
        uuid model_id FK
        text status
        text title
    }
    history_archives {
        uuid id PK
        text project_root
        integer archived_at
        integer restored_at
    }
    session_names {
        uuid session_id PK, FK
        text seed
        text source
    }
    title_activations {
        text operator PK
        text activation
    }
    session_title_usage {
        uuid session_id PK, FK
        text purpose PK
    }
    chat_removals {
        uuid session_id PK, FK
        text operation_id
    }
    session_model_attempts {
        uuid session_id PK, FK
        integer ordinal PK
    }
    approval_decisions {
        integer id PK
        uuid session_id FK
    }
    session_active_context {
        uuid session_id PK, FK
        text kind PK
        text rel_path PK
    }
    session_messages {
        uuid id PK
        uuid session_id FK
        uuid model_id FK
        int sequence_number
        text role
    }
    session_activity {
        uuid id PK
        uuid session_id FK
        text kind
        text ref_id
        text status
    }
    removed_session_activity {
        uuid id PK
        uuid session_id FK
        text working_dir
        text operation_id
        integer removed_at
    }
    run_removals {
        uuid run_id PK, FK
        text operation_id
        text project_root
        integer removed_at
    }
    session_usage_coverage {
        text session_id FK
        text model
        integer pending_invocations
        integer unknown_calls
    }
    session_artifact_sets {
        text operation PK
        text session_id FK
        integer expires_at
    }
    session_artifacts {
        text operation PK,FK
        integer position PK
        text session_id FK
        text child_run_id FK
        integer revision
        text state
    }
    session_review_owners {
        text operation PK,FK
        text session_id FK
        text project
        text recipient
    }
    session_review_positions {
        text operation PK,FK
        integer position PK
        text session_id FK
        text pending FK
    }
    session_review_links {
        text child_run_id PK,FK
        text session_id FK
        text operation
        integer position
        integer revision
        integer attempt
    }
    session_child_continuations {
        text session_id FK
        text previous_child_run_id PK,FK
        text next_child_run_id UK,FK
    }
    session_children {
        text session_id FK
        text child_run_id PK
        text worker_id
        text parent_child_run_id FK
        integer depth
    }
    session_child_usage {
        text child_run_id PK,FK
        integer assignment PK
        integer cost_microcents
        integer pending_invocations
        integer unknown_calls
    }
    session_child_invocations {
        text session_id FK
        text producer_id FK
        integer ordinal FK
        text child_run_id FK
        integer assignment FK
    }
    session_usage_invocations {
        text session_id FK
        text producer_id
        integer ordinal
        text dispatch_id
        integer round
        integer chain_attempt
        text model
        text coverage_state
    }
    session_costs {
        uuid id PK
        uuid session_id FK
        uuid model_catalog_id FK
        text model "raw string, deliberately not the FK key"
        bool is_legacy
    }
    media_objects {
        uuid id PK
        text handle UK
        text modality
        int byte_length
    }
    media_references {
        uuid id PK
        text handle FK
        text scope_kind
        text scope_id
    }
    run_pins {
        text kind PK "run | workflow"
        text project_root PK "'' for a run pin"
        text ref PK "run id, or workflow slug"
        int pinned_at
    }
    model_metadata {
        text model_id PK "the CATALOG_SNAPSHOT key, NOT a UUID"
        text provider "coerced, no FK"
        text origin "shipped | refreshed"
        int catalog_schema_version
    }
    catalog_meta {
        int id PK "singleton, id = 1"
        text seeded_snapshot_sha
        int catalog_checked_at
    }

    history_archives |o--o{ runs : history_archive_id
    history_archives |o--o{ agent_sessions : history_archive_id
    agent_sessions ||--o| session_names : "session_id CASCADE"
    agent_sessions ||--o| chat_removals : "session_id CASCADE"
    agent_sessions ||--o{ session_title_usage : "session_id CASCADE"
    agent_sessions ||--o{ session_model_attempts : "session_id CASCADE"
    agent_sessions ||--o{ approval_decisions : "session_id CASCADE"
    agent_sessions ||--o{ session_active_context : "session_id CASCADE"
    llm_providers ||--o{ model_catalog : provider_id
    model_catalog ||--o{ agents : model_id
    model_catalog |o--o{ step_executions : "model_id (nullable)"
    model_catalog |o--o{ run_costs : "model_id (nullable)"
    model_catalog |o--o{ agent_sessions : "model_id (nullable)"
    model_catalog |o--o{ session_messages : "model_id (nullable)"
    model_catalog |o--o{ session_costs : "model_catalog_id (nullable)"
    workflows ||--o{ runs : workflow_id
    runs ||--o{ step_executions : "run_id CASCADE"
    runs ||--o{ run_events : "run_id CASCADE"
    runs ||--o{ run_costs : "run_id CASCADE"
    runs ||--o| run_removals : "run_id CASCADE"
    runs ||--o| run_leases : "run_id CASCADE"
    step_executions ||--o{ messages : "step_execution_id CASCADE"
    agents |o--o{ step_executions : "agent_id (nullable)"
    agents |o--o{ agent_sessions : "agent_id (nullable)"
    agent_sessions ||--o{ session_messages : "session_id CASCADE"
    agent_sessions ||--o{ removed_session_activity : "session_id CASCADE"
    agent_sessions ||--o{ session_activity : "session_id CASCADE"
    agent_sessions ||--o{ session_costs : "session_id CASCADE"
    agent_sessions ||--o{ session_usage_coverage : "session_id CASCADE"
    agent_sessions ||--o{ session_artifact_sets : "session_id CASCADE"
    session_artifact_sets ||--|{ session_artifacts : "session_id and operation"
    session_artifact_sets ||--o| session_review_owners : "reader 2"
    session_artifact_sets ||--o{ session_review_positions : "reader 2"
    session_children |o--o{ session_review_positions : "pending"
    session_children ||--o| session_review_links : "usage lifetime"
    session_children ||--o| session_child_continuations : "session_id and previous_child_run_id"
    session_children ||--o| session_child_continuations : "session_id and next_child_run_id"
    session_children |o--o{ session_artifacts : "session_id and child_run_id"
    agent_sessions ||--o{ session_children : "session_id CASCADE"
    session_children ||--o{ session_child_usage : "child_run_id CASCADE"
    session_child_usage ||--o{ session_child_invocations : "child and assignment"
    session_usage_invocations ||--o| session_child_invocations : "receipt CASCADE"
    agent_sessions ||--o{ session_usage_invocations : "session_id CASCADE"
    media_objects ||--o{ media_references : "handle CASCADE"
```

> **A run has AT MOST one lease, not exactly one** — hence `||--o|`. A lease row exists only while some
> process owns the run: it is created on acquire and DELETED on release, so most runs have none for most of
> their lifetime, and a finished run has none at all. The diagram read `||--||` and would have told a
> future store author to make the row mandatory.

> **Two edges are deliberately missing above.** `messages.run_id` and `run_events.step_execution_id` are denormalized for read-path efficiency — the schema comments say so explicitly ("the reference DDL declares no FK here"). They carry the value but not the constraint, so they're annotated on the entities above, not drawn as relationships.

### Catalog tables

#### `llm_providers`

Registered LLM providers. The dedicated provider API-key field holds only a reference; the resolved key is stored in the OS keychain (see [keychain-and-secrets.md](../desktop/keychain-and-secrets.md)). Historical `default_headers` values may contain credentials and remain sensitive, as specified below.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `name` | TEXT | NOT NULL UNIQUE (e.g. `anthropic`, `openai`) |
| `display_name` | TEXT | NOT NULL |
| `base_url` | TEXT | NOT NULL — a custom endpoint (2.5.G S9); actually used at routing time for an OpenAI-compatible provider (ADR-0065 §3) |
| `api_key_keychain_ref` | TEXT | NULL — keychain `account` identifier, not the key itself |
| `default_headers` | TEXT (JSON) | NOT NULL DEFAULT `'{}'` |
| `kind` | TEXT | NULL — the protocol `ProviderKind` (`anthropic`/`openai-compatible`/`gemini`), added by migration `0008` (ADR-0065 §5). Populated for uniformity; validated against `PROVIDER_KINDS` at the store read boundary (no DB CHECK — SQLite `ALTER ADD` limit; a foreign value ⇒ `undefined`). Load-bearing only for a future custom provider. |
| `pricing_reference_url` | TEXT | NULL — a pricing-page URL (a UX pointer for user-supplied pricing, S10), added by migration `0008` (ADR-0065 §5) |
| `is_active` | INTEGER (bool) | NOT NULL DEFAULT 1 |
| `deleted_at` | INTEGER | NULL |

| `created_at` | INTEGER | NOT NULL |
| `updated_at` | INTEGER | NOT NULL |

```sql
CREATE UNIQUE INDEX idx_llm_providers_name ON llm_providers (name) WHERE deleted_at IS NULL;
```

##### Interim provider-header policy

[ADR-0108](../../decisions/0108-provider-headers-stay-gated-until-keychain-custody.md)
tightens the exported `ProviderStore.upsert` API without changing the column or
activating HTTP headers. The store captures one `defaultHeaders` admission branch
before its clock callback, UUID allocation, SQL or retry work:

| Supplied field | Result |
|----------------|--------|
| No own or inherited `defaultHeaders` property | Preserve existing raw JSON exactly. |
| Own data property whose value is `undefined` | Preserve existing raw JSON exactly. |
| Own data property containing an empty ordinary (`Object.prototype`) or null-prototype object | Explicitly clear to canonical `'{}'`. |
| Any other shape | Refuse with `ProviderHeaderPolicyError`. |

Every nonempty map is refused, including benign-looking literals. Empty arrays,
custom instances, primitives, null, own accessors and inherited fields are refused.
Any own key, including a symbol or non-enumerable key, makes a map nonempty. The
field's descriptor and map prototype/own keys are inspected without invoking a
field getter or caller serializer; reflection failures become the same fixed
refusal. This narrow field gate does not own the rest of `ProviderUpsert` or sandbox
JavaScript reflection traps. The captured branch is not reread after callbacks.

An admitted new row always writes `'{}'`. An existing row preserves its exact
stored JSON bytes on omission/own `undefined`, inside the existing IMMEDIATE
transaction; explicit clearing writes the constant `'{}'` without serializing the
caller object. Later ordinary updates preserve the cleared value. This is a
logical clear: SQLite pages, WAL files and backups are not certified erased.
There is no automatic rewrite, scrub, migration or keychain copy. The existing
`provider remove-key` command deletes the keychain key and clears its reference;
`clearKeychainRef` clears only that reference. Neither clears headers. This step
adds no header-clear CLI command. A trusted store caller can explicitly clear through `upsert({ ...providerFields, defaultHeaders: {} })`.

`@relavium/db` exports `ProviderHeaderPolicyError` and
`isProviderHeaderPolicyError` from its public barrel. A newly constructed refusal
has these fixed own data fields and no cause:

| Field | Value |
|-------|-------|
| `code` | `provider_header_policy` |
| `name` | `ProviderHeaderPolicyError` |
| `message` | `Provider headers are disabled until keychain custody is implemented.` |

The guard accepts an `Error` with those exact own data discriminants, including a
compatible error from another bundle; it does not require this class's identity.
Accessors do not qualify, and inspection faults return false. The CLI maps a
recognized refusal to `invalid_invocation` (exit 2) using the fixed message rather
than an incoming diagnostic. Header names, values and caller inspection causes are
not retained by the store refusal.

Trusted `get`, `list` and `upsert` results still expose the validated legacy map in
`ProviderRecord.defaultHeaders`; this compatibility field is sensitive, not a public
projection. Stored JSON must be an object with string members; malformed JSON,
arrays, null and non-string members throw a content-free `TypeError` with message
`Stored provider headers are invalid.` and no original parse cause. Valid own keys,
including `__proto__`, remain own data without mutating the output prototype.

At the CLI boundary, these corruption errors use the fixed `cli_internal`
projection (exit 9), following the [CLI failure classification](../cli/commands.md#failure-classification-and-remedies).
They are not policy refusals or silent empty maps. The fixed projection contains
no stored header names or values.

The provider-list human and NDJSON paths, with or without `--verify`, omit the
header map and its names/values. Diagnostic projections must also omit them. The
first-party host factory does not consume either new or legacy maps as HTTP
headers, on default or custom endpoints. These output/wire limits do not remove
the trusted store API data. The CLI database remains unencrypted under
[ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)'s sensitive-history
posture; retained header credentials share that limit.

Future activation remains outside this wave and requires the keychain-reference
schema, trusted-host egress resolution, header precedence/validation, content-free
reference failures, safe projections and reviewed legacy migration/recovery policy
specified by [ADR-0108](../../decisions/0108-provider-headers-stay-gated-until-keychain-custody.md#decision).
The interim gate does not implement keychain-backed headers or historical cleanup.

#### `model_catalog`

Models offered by each provider, including pricing used for local cost tracking. The `*_per_mtok_microcents` columns are price **per million tokens, in integer micro-cents** (one micro-cent = 1e-8 USD = cents x 1,000,000; see the [money/cost convention](#sqlite-type-conventions)). The three `media_*_cost_microcents` columns are the projection of `ModelPricing.mediaOutputRates` (1.AF/D17, [ADR-0044](../../decisions/0044-media-access-governance-read-media-save-to-cost.md) §3) — integer micro-cents **per billed media-output unit** (per image, per audio-second, per video-second); **NULL** when the model has no metered media rate — and NULL means **unpriced**, not free. [ADR-0089](../../decisions/0089-media-correctness-four-boundaries.md) §4 replaced the old degrade-to-zero behaviour this sentence used to describe: a missing rate is now reported as an unpriced modality on both cost paths, counted in `unpriced_calls`, and **refused** under `strict_cost_cap` with a runnable remedy. A `0` written here is a *stated* free rate and is honoured as one; the two are no longer the same value. `document`/PDF is excluded (it bills as tokens). No shipped model carries a media rate yet, so these are NULL across the seeded catalog.

**Live-discovery cache role ([ADR-0064](../../decisions/0064-live-model-catalog.md) §4/§5).** As of 2.5.G this table doubles as the **live-discovery cache** — "which model ids a given key can reach" — filled by a bulk refresh over the seam's `listModels`, with the generated model catalog (ADR-0071) enriching **at read time**. This table's own cost columns are still reserved for **`source='user'`** pricing — the generated catalog's money is **never** written into them. As of [ADR-0072](../../decisions/0072-model-metadata-in-the-db-behind-a-generated-offline-floor.md) the generated catalog IS mirrored into the sibling [`model_metadata`](#model_metadata) table (a durable backing for the refresh overlay), but that mirror is **not a pricing authority**: the binary snapshot floor stays terminal, and `model_metadata` never joins to this table (it is keyed by `model_id`, not the catalog UUID). The `source` discriminant records provenance: **`static`** (a hardcoded capability/media seed — the media-routing `upsert` path's default), **`live`** (discovered via `listModels` — the refresh writes it), **`user`** (user-supplied pricing, [ADR-0065](../../decisions/0065-provider-economics-and-extensibility.md)). `last_refreshed_at` records the row observation. A current published keychain binding uses `native_keychain_discovery.checked_at` for the 24-hour refresh interval, including successful empty results. Environment observations stay in memory. The bulk refresh (`replaceProviderModels`) **soft-deactivates** (`is_active = 0`, `deleted_at` left NULL) every currently-active `source='live'` row of a provider whose model id vanishes from the new list, and **reactivates** a reappearing one by reusing the same row — it **never hard-DELETEs** (`model_catalog.id` is an FK target from **six** tables: `agents`, `step_executions`, `run_costs`, `agent_sessions`, `session_messages`, and `session_costs` since [ADR-0070](../../decisions/0070-durable-per-model-session-cost-attribution.md)) and **never touches a `source='user'` or `source='static'` row** (a refresh must not clobber user pricing or regress the media-routing seed). The existing narrow media-routing projection (`resolveMediaSurface` / the D15 capability load-check) is untouched by the widening. Because SQLite `ALTER TABLE ADD` cannot carry a CHECK, the closed `source` value set is validated at the store read boundary (`coerceModelCatalogSource`, degrading a foreign value to `static`), like `media_surface`.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `provider_id` | TEXT | NOT NULL REFERENCES `llm_providers(id)` |
| `model_id` | TEXT | NOT NULL (e.g. `claude-sonnet-4-6`) |
| `display_name` | TEXT | NOT NULL |
| `context_window_tokens` | INTEGER | NOT NULL |
| `max_output_tokens` | INTEGER | NOT NULL |
| `input_cost_per_mtok_microcents` | INTEGER | NOT NULL DEFAULT 0 |
| `output_cost_per_mtok_microcents` | INTEGER | NOT NULL DEFAULT 0 |
| `cached_input_cost_per_mtok_microcents` | INTEGER | NOT NULL DEFAULT 0 |
| `cached_input_stated` | INTEGER (bool) | NOT NULL DEFAULT 0 — did the USER state the cache rate (migration 0011, ADR-0071 §10)? `0` ⇒ derive it from the catalog discount; `1` ⇒ the number above is the user's own |
| `token_rates_stated` | INTEGER (bool) | NOT NULL DEFAULT 0 — did the USER state the token rates (migration 0016, [ADR-0089](../../decisions/0089-media-correctness-four-boundaries.md) §4)? The sibling of `cached_input_stated`, for the same reason: the two rate columns are `NOT NULL DEFAULT 0`, so "never said" and "stated free" are the same bytes. `0` ⇒ a reader inherits the catalog's rates; `1` ⇒ the numbers are the user's own, zero included. **Derived by the store** from the presence of both rates, so no writer can forget it. It became load-bearing when a media-only `models pricing` invocation became legal — without it, adding an image rate to a catalog-priced model wrote `0`/`0` into a row that outranks the catalog, billing every token on that model at nothing |
| `media_image_cost_microcents` | INTEGER | NULL — µ¢ per output image (1.AF/D17). **`NULL` ⇒ unpriced; an explicit `0` ⇒ stated free.** The distinction is load-bearing and is why these are NULLABLE where the token columns are `NOT NULL DEFAULT 0` with a `cached_input_stated` companion: a reader that collapses the two makes a modality the cost cap cannot enforce look like one that costs nothing ([ADR-0089](../../decisions/0089-media-correctness-four-boundaries.md) §4). Written by `models pricing --image`; carried verbatim (`null` included) through `ModelCatalogListing` into `ModelPricing.mediaOutputRates` |
| `media_audio_cost_microcents` | INTEGER | NULL — µ¢ per output audio-**second**; same `NULL` vs `0` rule. `models pricing --audio` |
| `media_video_cost_microcents` | INTEGER | NULL — µ¢ per output video-**second**; same `NULL` vs `0` rule. `models pricing --video` |
| `media_surface` | TEXT | NOT NULL DEFAULT `'chat'` — `'chat'` \| `'generative'`; routes an agent node to the normal turn vs `generateMedia()` (1.AG/ADR-0045 §1) |
| `supports_tool_calling` | INTEGER (bool) | NOT NULL DEFAULT 0 |
| `supports_vision` | INTEGER (bool) | NOT NULL DEFAULT 0 |
| `supports_streaming` | INTEGER (bool) | NOT NULL DEFAULT 1 |
| `supports_json_mode` | INTEGER (bool) | NOT NULL DEFAULT 0 |
| `capabilities` | TEXT (JSON) | NOT NULL DEFAULT `'{}'` |
| `deprecation_date` | INTEGER | NULL |
| `source` | TEXT | NOT NULL DEFAULT `'static'` — provenance: `'static'` \| `'live'` \| `'user'` (the live-discovery cache discriminant, [ADR-0064](../../decisions/0064-live-model-catalog.md) §4); validated at the store read boundary (no DB CHECK — SQLite `ALTER ADD`) |
| `last_refreshed_at` | INTEGER | NULL — epoch-ms a live refresh last wrote this row (ADR-0064 §5 TTL freshness); NULL for a static/user or never-refreshed row |
| `visible` | INTEGER (bool) | NOT NULL DEFAULT 1 — per-model **picker visibility** ([ADR-0072](../../decisions/0072-model-metadata-in-the-db-behind-a-generated-offline-floor.md) point 4); a HARD filter ABOVE §6's "dim, never hide" availability rule, ORTHOGONAL to `is_active` (a reachable-but-hidden model is `is_active=1, visible=0`). Set by `/settings > /models`; every write path that rewrites a row must PRESERVE it (read-modify-write) |
| `is_active` | INTEGER (bool) | NOT NULL DEFAULT 1 |
| `deleted_at` | INTEGER | NULL |
| `created_at` | INTEGER | NOT NULL |
| `updated_at` | INTEGER | NOT NULL |

```sql
CREATE UNIQUE INDEX idx_model_catalog_provider_model ON model_catalog (provider_id, model_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_model_catalog_provider ON model_catalog (provider_id);
CREATE INDEX idx_model_catalog_active   ON model_catalog (is_active) WHERE deleted_at IS NULL;
```

#### `model_metadata`

The **DB mirror of the models.dev catalog** ([ADR-0072](../../decisions/0072-model-metadata-in-the-db-behind-a-generated-offline-floor.md)) — price/limits/reasoning/capabilities + pure enrichment for **every** model, refreshed from models.dev and replacing the `~/.relavium` file cache as the durable backing for the runtime overlay. Keyed by **`model_id` alone** — the same key space as the generated `CATALOG_SNAPSHOT` (`Record<string, CatalogModel>`), **not** the `model_catalog` UUID — so an entry is stored **once**, provider-agnostic (a `CatalogModel` carries its own `provider`). A **leaf** table: no FK referrers, and deliberately **no FK to `model_catalog`** (a long-tail model may name an unregistered provider). **This table is never the terminal money source** — the binary snapshot floor stays authoritative for shipped ids; the DB only *backs* the additive overlay, so a fresh/torn/older-schema DB degrades to the snapshot, offline (ADR-0072 point 2). The DB→`CatalogModel` projection maps a NULL cache rate to **`undefined`, never `0`** (ADR-0071 §10), and the shared `admitRefreshedModels` gate admits a `refreshed` row only if both base rates are finite and `> 0`.

| Column | Type | Constraints |
|--------|------|-------------|
| `model_id` | TEXT | PRIMARY KEY — the canonical id (the `CATALOG_SNAPSHOT` key), NOT a UUID |
| `provider` | TEXT | NOT NULL — a `ProviderId` as coerced text; **no FK** (a long-tail model may name an unregistered provider); validated at the read boundary |
| `display_name` | TEXT | NOT NULL |
| `context_window_tokens` | INTEGER | NOT NULL |
| `max_output_tokens` | INTEGER | NOT NULL |
| `input_cost_per_mtok_microcents` | INTEGER | NOT NULL — µ¢ per Mtok; a `refreshed` row must have this `> 0` (CHECK) |
| `output_cost_per_mtok_microcents` | INTEGER | NOT NULL — µ¢ per Mtok; a `refreshed` row must have this `> 0` (CHECK) |
| `cached_input_cost_per_mtok_microcents` | INTEGER | **NULL** — absent ≠ 0; projected to `undefined`, never `0` (ADR-0071 §10) |
| `cache_write_cost_per_mtok_microcents` | INTEGER | **NULL** — as above |
| `context_tiers` | TEXT (JSON) | NULL — `CatalogPriceTier[]`; absent ⇒ flat rate at every length |
| `reasoning` | TEXT (JSON) | NULL — `ReasoningControls`; NULL ⇒ the SAFE default (no reasoning/no knob) — **not** the `supports_*` reject default |
| `request_capabilities` | TEXT (JSON) | NULL — `RequestCapabilities`; NULL ⇒ accept-ALL (a field appears only when the model REJECTS that parameter) |
| `input_modalities` | TEXT (JSON) | NULL — pure enrichment (`string[]`); absent ⇒ assume text |
| `output_modalities` | TEXT (JSON) | NULL — pure enrichment (`string[]`) |
| `knowledge_cutoff` | TEXT | NULL — pure enrichment (e.g. `'2024-10'`) |
| `description` | TEXT | NULL — pure enrichment; models.dev publishes none today (carried per the maintainer's request) |
| `origin` | TEXT | NOT NULL — `'shipped'` (money+wire pinned to the reviewed snapshot; a refresh rewrites only its enrichment columns) \| `'refreshed'` (a long-tail model admitted through the shared gate); CHECK-enforced (initial CREATE) |
| `catalog_schema_version` | INTEGER | NOT NULL — the normalizer version that wrote this row; a read admits it only when it matches the running binary, else falls to the snapshot |
| `refreshed_at` | INTEGER | NULL — epoch-ms of the last refresh that wrote this row |
| `created_at` | INTEGER | NOT NULL |
| `updated_at` | INTEGER | NOT NULL |

```sql
-- Money floor at rest: a REFRESHED long-tail row must be priced on both sides; a SHIPPED row is whatever the
-- reviewed snapshot says (a free shipped model, input 0, is legitimate and pinned) — so the check is scoped.
CHECK (origin IN ('shipped', 'refreshed'));
CHECK (origin = 'shipped' OR (input_cost_per_mtok_microcents > 0 AND output_cost_per_mtok_microcents > 0));
CREATE INDEX idx_model_metadata_provider ON model_metadata (provider);
```

#### `catalog_meta`

The **singleton cursor** for the DB-backed catalog ([ADR-0072](../../decisions/0072-model-metadata-in-the-db-behind-a-generated-offline-floor.md) points 6-7) — **at most one** row (`id = 1`; the PK + CHECK forbid a second row and any id ≠ 1, but neither forces a row to exist — it is created lazily by the host's first `upsertMeta`, with no bootstrap seed, so the table is 0-or-1 rows). Holds the SHA of the snapshot the `shipped` rows were last seeded from (gates re-seeding after a binary upgrade), the normalizer version of the stored rows (a read admits DB rows only when it matches), the two independent per-axis TTL cursors (availability = first-party provider lists, default-ON; catalog = third-party models.dev, default-OFF), and the last upstream ETag for conditional revalidation.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | INTEGER | PRIMARY KEY — CHECK `id = 1` (singleton: PK + CHECK forbid a second row / any id ≠ 1 — **at most** one row; created lazily, not seeded) |
| `seeded_snapshot_sha` | TEXT | NULL — the `CATALOG_SNAPSHOT` SHA the shipped rows were last seeded from |
| `catalog_schema_version` | INTEGER | NULL — the normalizer version of the rows currently in `model_metadata` |
| `availability_checked_at` | INTEGER | NULL — epoch-ms of the last provider-list (first-party) refresh |
| `catalog_checked_at` | INTEGER | NULL — epoch-ms of the last models.dev (third-party) refresh |
| `catalog_source_etag` | TEXT | NULL — the last models.dev ETag, for conditional revalidation |
| `updated_at` | INTEGER | NOT NULL |

#### `agents`

A cached/snapshot copy of agent definitions for fast catalog browsing and run reproducibility. The `.agent.yaml` file remains authoritative.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `name` | TEXT | NOT NULL |
| `slug` | TEXT | NOT NULL UNIQUE |
| `description` | TEXT | NULL |
| `model_id` | TEXT | NOT NULL REFERENCES `model_catalog(id)` |
| `system_prompt` | TEXT | NOT NULL DEFAULT `''` |
| `tools` | TEXT (JSON) | NOT NULL DEFAULT `'[]'` |
| `config` | TEXT (JSON) | NOT NULL DEFAULT `'{}'` (temperature, max_tokens, fallback_chain) |
| `input_schema` | TEXT (JSON) | NULL |
| `output_schema` | TEXT (JSON) | NULL |
| `tags` | TEXT (JSON array) | NOT NULL DEFAULT `'[]'` |
| `source_path` | TEXT | NULL — workspace-relative path to the `.agent.yaml` file |
| `is_active` | INTEGER (bool) | NOT NULL DEFAULT 1 |
| `deleted_at` | INTEGER | NULL |
| `created_at` | INTEGER | NOT NULL |
| `updated_at` | INTEGER | NOT NULL |

```sql
CREATE UNIQUE INDEX idx_agents_slug   ON agents (slug) WHERE deleted_at IS NULL;
CREATE INDEX idx_agents_model         ON agents (model_id);
CREATE INDEX idx_agents_active        ON agents (is_active, created_at DESC) WHERE deleted_at IS NULL;
-- tags are queried with json_each(); SQLite has no GIN index (see cloud-phase-2.md)
```

> Postgres `version INTEGER` + the separate `agent_versions` table are dropped locally — git history on the YAML file is the version record.

#### `workflows`

Cached/snapshot copy of workflow definitions. The `definition` column holds the parsed workflow graph (the canonical format is [../contracts/workflow-yaml-spec.md](../contracts/workflow-yaml-spec.md)).

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `name` | TEXT | NOT NULL |
| `slug` | TEXT | NOT NULL UNIQUE |
| `description` | TEXT | NULL |
| `definition` | TEXT (JSON) | NOT NULL — parsed graph (nodes, edges, agents, context) |
| `input_schema` | TEXT (JSON) | NULL |
| `tags` | TEXT (JSON array) | NOT NULL DEFAULT `'[]'` |
| `source_path` | TEXT | NULL — workspace-relative path to the `.relavium.yaml` file |
| `is_active` | INTEGER (bool) | NOT NULL DEFAULT 1 |
| `deleted_at` | INTEGER | NULL |
| `created_at` | INTEGER | NOT NULL |
| `updated_at` | INTEGER | NOT NULL |

```sql
CREATE UNIQUE INDEX idx_workflows_slug ON workflows (slug) WHERE deleted_at IS NULL;
CREATE INDEX idx_workflows_active      ON workflows (is_active, updated_at DESC) WHERE deleted_at IS NULL;
```

### Run-history tables

#### `runs`

One row per workflow execution. `workflow_definition_snapshot` freezes the exact graph that ran, so a run can be replayed or inspected even after the YAML file changes. Cost is stored as integer micro-cents.

Frozen run definitions use `WorkflowSnapshotSchema` at the CLI gate reader and engine
resume-identity boundary. It shares current structural fields and the prior whole-document
invariants, including parallel member uniqueness, strict keys, input defaults/enums,
merge requirements and edge consistency. Newly introduced author-only fallback tuple,
condition-match and orphan gate-action refusals do not make an unchanged historical run
unreadable. Fresh parsing still uses WorkflowSchema; frozen content is neither repaired
nor normalized to evade its exact identity comparison.


> **"The exact graph that ran" includes MCP-discovered tool grants.** A surface that augments the parsed workflow before starting the engine — `relavium run` unions each inline agent's `tools` grant with the tools its declared `mcp_servers` discovered — must freeze the **augmented** definition, not the authored one. It did not, until [ADR-0083](../../decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md) §5: on every workflow with `mcp_servers`, the column recorded a graph that never ran, and a cross-process `relavium gate` rebuilt the run from it. The grants are part of workflow identity, so an MCP server returning a different tool set on resume is a divergence — and one that can only be detected if what was frozen is what was executed.

> **Admission contract (migration 0028).** [ADR-0195](../../decisions/0195-workflow-resume-retains-the-admitted-catalog-contract.md) adds a typed, one-run arm to the history writer. The exact definition and marker are inserted with the starter; the first fenced append at sequence 1 is the matching admission event. A starter alone cannot progress or complete. Failure or cancellation can settle an interrupted starter. Historical rows and their input, definition and event bytes are not backfilled. The production CLI producer is not armed yet; the recovery and route checks remain implementation acceptance gates.

> **Protected admission suspension (migration 0029).** [ADR-0196](../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md)
> reserves v2 for the initial private tool-free text/data profile. A durable
> `run:dispatch_blocked` event records a real paused remainder; it is not a
> gate or media job. `active_run_dispatch_holds` derives the active state
> from block/release events. SQLite guards protect active v2 run writes
> and event history even for an already-open incompatible writer. The
> internal table `run_admission_writes(run_id TEXT PRIMARY KEY NOT NULL, private_delivery INTEGER DEFAULT 0 NOT NULL)`
> carries a current-writer witness only inside a history transaction and
> is empty at commit; it is not an invocation grant or a replacement for
> the exact lease and append checks. A release appends its verified event
> before changing the derived status, in the same transaction. Explicit
> abandonment appends release and `run:cancelled` atomically. No change
> is made to legacy unmarked history. The v2 production producer and
> dispatching resume are not yet activated.

> **Logical `Run` vs persisted `RunRow`.** `@relavium/shared` exports `RunSchema` — the **narrow, engine-/surface-facing** view of a run (status, trigger, inputs/outputs, token + cost totals, timestamps). This `runs` table is the **persistence** shape and carries additional columns that are a database concern, modeled by `@relavium/db` as a distinct `RunRow` mirroring the DDL below: `workflow_definition_snapshot` (the frozen graph for replay/resume), `trigger_metadata`, `workflow_path`/`project_root`, the `catalog_admission_version` and `private_authority_binding_json` fields, and the `deleted_at` soft-delete cursor. Those are intentionally absent from the logical `RunSchema`; a consumer that needs them reads the `RunRow`. The split keeps the engine view free of storage details while `@relavium/db` owns the row ↔ column mapping. The logical validator permits missing legacy `startedAt`/`completedAt`, error and outputs; when present, `completedAt` requires completed/failed/cancelled status, `startedAt` is forbidden while pending, and `error` requires failed status. Existing temporal checks still apply. These are logical-view admission rules, not new SQL constraints, migrations or stricter persisted-row readers.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `workflow_id` | TEXT | NOT NULL REFERENCES `workflows(id)` — the surrogate **UUID** PK, **not** the authored kebab id (that lives in `workflows.slug`). `RunSchema.workflowId` mirrors this UUID FK ([ADR-0022](../../decisions/0022-run-references-workflow-by-uuid.md)). |
| `workflow_path` | TEXT | NULL — source `.relavium.yaml` path |
| `project_root` | TEXT | NULL — workspace that owned the run |
| `workflow_definition_snapshot` | TEXT (JSON) | NOT NULL |
| `catalog_admission_version` | INTEGER | NULL — historical unmarked run; 1 = unqualified staging; 2 = initial text/data contract, 3 = reviewed composition; other values are distinct, unsupported versions |
| `private_authority_binding_json` | TEXT (JSON) | NULL — bounded host-owned source, workspace, effective definition and route identity; an authority ceiling, not a grant |
| `status` | TEXT | NOT NULL DEFAULT `'pending'` — `CHECK (status IN ('pending','running','paused','completed','failed','cancelled'))` |
| `execution_mode` | TEXT | NOT NULL DEFAULT `'local'` — `CHECK (execution_mode IN ('local','cloud','managed'))`; which mode the run used (cost/billing attribution + history) |
| `trigger_type` | TEXT | NOT NULL DEFAULT `'manual'`, no CHECK. The run-history store writes `'manual'` on every run it inserts; no writer records another value yet. The other trigger types the [workflow YAML spec](../contracts/workflow-yaml-spec.md#triggers) declares (`file_change`, `mcp_call`, and the Phase-2 `webhook` and `schedule`) are the values a trigger-started run would carry. |
| `trigger_metadata` | TEXT (JSON) | NOT NULL DEFAULT `'{}'` — authenticated workflow launches also record a versioned set of registration names and non-secret binding witnesses as the resume ceiling |
| `input_json` | TEXT (JSON) | NOT NULL DEFAULT `'{}'` |
| `output_json` | TEXT (JSON) | NULL |
| `error_json` | TEXT (JSON) | NULL |
| `started_at` | INTEGER | NULL |
| `completed_at` | INTEGER | NULL |
| `total_input_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `total_output_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `total_cost_microcents` | INTEGER | NOT NULL DEFAULT 0 |
| `deleted_at` | INTEGER | NULL |
| `created_at` | INTEGER | NOT NULL |
| `updated_at` | INTEGER | NOT NULL |

```sql
CREATE INDEX idx_runs_workflow      ON runs (workflow_id, created_at DESC);
CREATE INDEX idx_runs_status        ON runs (status, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_runs_cost          ON runs (workflow_id, created_at, total_cost_microcents) WHERE deleted_at IS NULL;
-- Backs the workflow-agnostic recency lists (listRuns/listActiveRuns + the 2.5.B Home strip): ORDER BY
-- (created_at DESC, id DESC) over the non-deleted set is served off this partial index instead of a filesort.
CREATE INDEX idx_runs_created       ON runs (created_at DESC, id DESC) WHERE deleted_at IS NULL;
-- Migration 0022 (ADR-0140 §4). Backs the Home's project-scoped History page: one project's runs in the keyset
-- order (created_at DESC, id DESC), index-served with no filesort. A project-and-status filter rides it too.
CREATE INDEX idx_runs_project_created ON runs (project_root, created_at DESC, id DESC) WHERE deleted_at IS NULL;
```

#### `history_archives`

The CLI's reversible history archives use the existing `deleted_at` tombstone on both `runs`
and `agent_sessions`. Migration `0027` adds a nullable `history_archive_id` referencing
`history_archives(id)` to each and indexes the associated rows. An archive records `id`,
`project_root`, `archived_at`, `restored_at`, `session_count`, and `run_count`. Its index serves
the current project's unrestored archives in descending creation order.

Applying an archive sets both owner fields in the same SQLite transaction as the archive insert.
Restoration clears the matching tombstones and marks that archive restored in one transaction.
The archive changes visibility and keeps the original owners and their dependent rows.
The CLI validates run events in cancellable pages during preview. At publication, it verifies
the original database file's identity and the preview's database revision under exclusive WAL
access before writing the tombstones. Check the Home and external session
writer claims at preview and again under the lock. Reject changes to held
membership in either direction. Restore only when the archive members
are free of active claims. Preview, publication and restore also check each
run holder independently of the current or last run shown in Home.
Restore checks groups of up to 200 owners in the same transaction.
Selective removal reserves each run through commit or rollback. If a lock
release cannot be confirmed, the receipt distinguishes a committed change
from a rollback. Restart Relavium before making another selection.
Migration `0027` includes `history_archive_id` in the
session usage revision trigger's business column inventory.
See [ADR-0173](../../decisions/0173-settings-maintenance-keeps-preferences-and-history-separate.md).

#### Run and activity removals

[Migration 0064](../../../packages/db/drizzle/0064_recoverable_run_history.sql)
implements [ADR-0256](../../decisions/0256-recover-individual-workflow-and-agent-history-items.md).
[Settings](../cli/settings.md#runs-and-activity) uses the chat review
and publication protocol for two independent sets of members.

The CLI holds a shared SQLite read on a private, content-free file in
`run-holders/` named by the run ID digest. A hosted start takes it before
persisting the first event. Resume takes it before engine commitment.
The claim survives engine lease release until the host acknowledges
retirement. A retained owner keeps the claim until process exit.
Probe existing files for sole access during eligibility checks. A held
or unverifiable file keeps that run visible. The claim allows overlapping
hosts during handoff and grants no execution authority. Other live lease,
outbox, terminal and accounting checks continue to apply. Refresh a retired
result's visibility on Activity open and before inspection.

- `run_removals` stores a primary `run_id` referencing `runs(id)` with
  cascade, `project_root`, `operation_id` and positive `removed_at`.
  Index by project, newest removal first, then descending run ID.
  Require the matching `deleted_at`, project and operation and a null
  `history_archive_id`. Publish the removal and visibility change
  together. Preserve run owners, pins and all receipts. Exclude removed
  runs before paging pins. New archives and individual moves require a
  settled terminal run. Check pending grants, charges and effects.
  Match every settled USD receipt to a priced ledger event for the same
  invocation and realized amount in microcents, even at zero. Resolve
  effect ranges and charge owners in groups of up to 200. Read up to
  200 charges or 64 events at a time, seeking by owner and usage digest
  or by run and sequence number. Keep the ledger and coverage fold
  separate for every run.
- `removed_session_activity` preserves the [activity row](#session_activity),
  including its ID, parent foreign key, timestamps and payload. Require
  `working_dir`, `operation_id` and positive `removed_at`. Use the same
  project index order with the summary ID as the tie breaker. The parent
  chat must be visible and settled in the same canonical folder. Page
  through eight members per review batch plus one bounded lookahead.
  Check retained worker lineage across both lists in windows of eight.
  Probe a parent chat's writer once per list read, review or publication.
  Start publication with new probes under the lock.
  A missing parent worker is allowed. A contradictory retained link keeps
  that chat's worker summaries in place. Move only checked
  summaries in one transaction. The two tables share the ID and
  `(session_id, kind, ref_id)` uniqueness rules through insert and update
  guards. Inserting new activity retains the newest 32 across both by
  descending creation time and ID. A removed summary may expire.

[Migration 0065](../../../packages/db/drizzle/0065_history_and_inline_grant_guards.sql)
requires positive safe integer removal times, integer Activity timestamps
and bounded JSON for moved summaries. It also links new unpriced inline
claims to the parent session so they block archival, chat removal and
Activity changes even without a summary. Check retained inline run IDs
on both sides of the recovery list for outstanding effects and older
grants. These references can only exclude a chat from a change. They
cannot establish ownership. The CLI now uses the engine run ID as the
inline Activity reference. Earlier CLI versions generated independent
Activity IDs. Even a surviving summary from those versions cannot link a
claim to its parent unless another record provides the actual engine ID
or a parent digest. Do not infer that link from timestamps or names.

#### `step_executions`

One row per node attempt within a run. This is what drives the per-node run trace, the Gantt timeline, retry-from-node, and per-node cost attribution. `agent_snapshot` freezes the agent config that executed the node.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `run_id` | TEXT | NOT NULL REFERENCES `runs(id)` ON DELETE CASCADE |
| `node_id` | TEXT | NOT NULL — graph node id |
| `node_type` | TEXT | NOT NULL — one of the engine node-type enum values, since this column records what the engine executed (see [../shared-core/node-types.md](../shared-core/node-types.md)) |
| `agent_id` | TEXT | NULL REFERENCES `agents(id)` |
| `agent_snapshot` | TEXT (JSON) | NULL |
| `model_id` | TEXT | NULL REFERENCES `model_catalog(id)` |
| `attempt_number` | INTEGER | NOT NULL DEFAULT 1 |
| `status` | TEXT | NOT NULL DEFAULT `'pending'` — `CHECK (status IN ('pending','running','completed','failed','skipped'))` |
| `input_json` | TEXT (JSON) | NOT NULL DEFAULT `'{}'` |
| `output_json` | TEXT (JSON) | NULL |
| `error_json` | TEXT (JSON) | NULL |
| `started_at` | INTEGER | NULL |
| `completed_at` | INTEGER | NULL |
| `duration_ms` | INTEGER | NULL |
| `input_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `output_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `cached_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `cost_microcents` | INTEGER | NOT NULL DEFAULT 0 |
| `created_at` | INTEGER | NOT NULL |
| `updated_at` | INTEGER | NOT NULL |

```sql
CREATE INDEX idx_step_exec_run       ON step_executions (run_id, created_at ASC);
CREATE INDEX idx_step_exec_run_node  ON step_executions (run_id, node_id, attempt_number);
CREATE INDEX idx_step_exec_agent     ON step_executions (agent_id, created_at DESC) WHERE agent_id IS NOT NULL;
CREATE INDEX idx_step_exec_model     ON step_executions (model_id, created_at DESC) WHERE model_id IS NOT NULL;
CREATE INDEX idx_step_exec_cost      ON step_executions (model_id, created_at, cost_microcents) WHERE model_id IS NOT NULL;
```

#### `messages`

The LLM conversation for each agent step (prompt, completion, tool calls). Cascades from `step_executions`. Used for run inspection and to seed retry-from-node.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `step_execution_id` | TEXT | NOT NULL REFERENCES `step_executions(id)` ON DELETE CASCADE |
| `run_id` | TEXT | NOT NULL |
| `sequence_number` | INTEGER | NOT NULL |
| `role` | TEXT | NOT NULL (`system`, `user`, `assistant`, `tool`) |
| `content` | TEXT | NULL |
| `content_parts` | TEXT (JSON) | NULL — multimodal/structured parts |
| `tool_calls` | TEXT (JSON) | NULL |
| `tool_call_id` | TEXT | NULL |
| `name` | TEXT | NULL |
| `finish_reason` | TEXT | NULL |
| `created_at` | INTEGER | NOT NULL |

```sql
CREATE INDEX idx_messages_step ON messages (step_execution_id, sequence_number ASC);
CREATE INDEX idx_messages_run  ON messages (run_id, created_at ASC);
```

#### `run_events`

The append-only event log for a run — the persistent record of the [SSE/RunEvent stream](../contracts/sse-event-schema.md). This is what the run-detail log drawer replays and what powers reconnect/resync. `seq` is monotonic per run and is used for gap detection.

The SQLite reader validates every stored row before applying tolerant unknown-event parsing or
excluding genuine streaming events from a state/discovery fold. The raw JSON `type` must agree with
`event_type`; a known event must also parse and agree with its run-id and sequence projections. A
mismatch is the existing `CorruptRunEventError` on display, state reads, interrupted-run discovery
and strict replay; a damaged SQL streaming discriminator cannot hide a known suspension and permit
reconciliation to append a terminal. Genuine streaming events remain excluded from the returned
state fold, but validating persisted history includes their JSON/schema cost. A matching unknown
type retains read-only display/discovery tolerance, while strict replay refuses the unreadable log.
Discovery remains aggregate fail-closed, with corrupt evidence retained and no partially trusted
result; see the [event contract](../contracts/sse-event-schema.md#durable-budget-authorization).

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `run_id` | TEXT | NOT NULL REFERENCES `runs(id)` ON DELETE CASCADE |
| `step_execution_id` | TEXT | NULL |
| `seq` | INTEGER | NOT NULL — monotonic per run |
| `checked_previous_seq` | INTEGER | NULL unless a guarded nonterminal append crossed a stream gap. The previous durable sequence verified in that transaction. |
| `event_type` | TEXT | NOT NULL — e.g. `node:started`, `human_gate:paused` |
| `level` | TEXT | NOT NULL DEFAULT `'info'` |
| `node_id` | TEXT | NULL |
| `payload_json` | TEXT (JSON) | NOT NULL DEFAULT `'{}'` |
| `ts` | INTEGER | NOT NULL |

```sql
CREATE UNIQUE INDEX idx_run_events_run_seq ON run_events (run_id, seq ASC);  -- seq is monotonic per run: (run_id, seq) is unique
CREATE INDEX idx_run_events_step        ON run_events (step_execution_id, ts ASC) WHERE step_execution_id IS NOT NULL;
CREATE INDEX idx_run_events_run_type    ON run_events (run_id, event_type, ts ASC);
```

Live events such as `agent:token` consume stream numbers without becoming
durable history. [Migration 0075](../../../packages/db/drizzle/0075_checked_event_predecessor.sql)
adds the optional predecessor for [historical comparison](../contracts/workflow-cases.md#historical-comparison).
[ADR-0296](../../decisions/0296-verify-durable-predecessors-in-workflow-comparisons.md)
excludes terminal and unchecked writes. Leave existing rows untouched.
The predecessor belongs only to this local projection.

> **Timestamp unit at the persistence boundary.** The wire `RunEvent.timestamp` is an **ISO-8601 string** ([sse-event-schema.md](../contracts/sse-event-schema.md) envelope), but it is persisted here as `run_events.ts` = **epoch-milliseconds `INTEGER`** (the table convention, for reliable ordering). The conversion ISO ↔ epoch-ms happens at the `@relavium/db` write/read boundary; the logical `RunSchema` timestamps (`createdAt`/`startedAt`/…) are already epoch-ms and pass through unchanged.

#### `run_costs`

Denormalized per-node cost rows for fast cost-waterfall rendering without re-aggregating `step_executions`. Stored as integer micro-cents.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `run_id` | TEXT | NOT NULL REFERENCES `runs(id)` ON DELETE CASCADE |
| `node_id` | TEXT | NOT NULL |
| `model_id` | TEXT | NULL REFERENCES `model_catalog(id)` |
| `input_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `output_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `cost_microcents` | INTEGER | NOT NULL DEFAULT 0 |
| `created_at` | INTEGER | NOT NULL |

```sql
CREATE INDEX idx_run_costs_run ON run_costs (run_id);
```

#### `run_leases`

Which process currently **owns** a run, and at which fencing generation
([ADR-0079](../../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md)). Two `relavium`
processes can otherwise resume one paused run and become two independent side-effect producers for it — both
dispatching the same nodes and calling the same tools. The compare-and-append guard below stops the second
one *writing the same row*; it does not stop either of them *doing the work*, because the effect happens
before anything is written.

Its own table rather than columns on `runs`, because that row is a **derived projection** the event fold
rewrites (`applyDerived`): mixing authoritative, non-derived ownership state into it invites a fold to
clobber it. A table is also queryable — by a human diagnosing a stuck run.

| Column | Type | Constraints |
|--------|------|-------------|
| `run_id` | TEXT | PRIMARY KEY REFERENCES `runs(id)` ON DELETE CASCADE |
| `owner_id` | TEXT | NOT NULL — the owning engine's identity, one per `WorkflowEngine` |
| `generation` | INTEGER | NOT NULL — the fencing token; bumps on every successful acquire, but **not** monotonic across a run's life (`release` deletes the row, so the next acquire restarts at 1). The fence is `(owner_id, generation)` pair-equality plus fail-closed on a missing row — [ADR-0079](../../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md) §1's 2026-08-17 amendment |
| `expires_at` | INTEGER | NOT NULL — epoch ms, compared **store-side** against the store's injected clock |
| `created_at` | INTEGER | NOT NULL |
| `updated_at` | INTEGER | NOT NULL |

A fresh run's lease is acquired just **after** its `run:started` is folded, as a separate write, rather than in
the same transaction as ADR-0079 §3 first described. The FK needs only the `runs` row to exist first, so the same
transaction would work once that row is inserted; what shipped is the separate acquire. The window it leaves is
contended — `reconcile()` runs at `run`, `gate` and `budget resume` start and on Home open — and what bounds it is
that `reconcile()` leaves a run younger than one lease TTL alone (ADR-0079 §3's 2026-11-06 note), with the
terminal refusal below as the backstop.

TTL **60 s**, heartbeat every **20 s** (`RUN_LEASE_TTL_MS` / `RUN_LEASE_HEARTBEAT_MS` in
`@relavium/shared`): three missed beats permit a takeover — wide enough that a long provider call or disk
pressure is not mistaken for death, narrow enough that a crashed run is not locked for more than a minute.

#### `run_effects`

The durable **effect journal** ([ADR-0080](../../decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md);
the contract, identities and state machine live in [effect-journal.md](effect-journal.md)). One row per effect
OCCURRENCE, written by a `prepare` **before** an effectful tool dispatch leaves the process and updated by a
`settle` after it returns or fails.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `scope` | TEXT | NOT NULL — `run:<runId>:<nodeId>` or `session:<sessionId>:<turn>`, the correlation with the **retry attempt dropped** |
| `slot` | INTEGER | NOT NULL — which effect within the correlation (an ordinal across the turn's tool calls) |
| `tool_id` | TEXT | NOT NULL |
| `tier` | INTEGER | NOT NULL — `1` \| `2` \| `3`; everything that ships is `3` |
| `state` | TEXT | NOT NULL — `prepared` \| `dispatched` \| `committed` \| `ambiguous` \| `needs_attention` |
| `args_digest` | TEXT | NOT NULL — current `v5:` prefix + SHA-256 over canonical JSON of the full redacted effective args; secret-tainted keys are **removed before hashing**. Unversioned, `v2:`, `v3:` and `v4:` legacy rows refuse matching prepare; see [effect-journal.md §11](effect-journal.md#11-secrets-what-a-row-may-hold). |
| `target_idempotency_key` | TEXT | NULL — tier 1 only; what a safe retry reuses verbatim |
| `result_json` | TEXT | Always NULL for `session:` scopes, including legacy rows after open-time clearing; RUN scopes retain the bounded result when re-delivery is possible |
| `attempt_json` | TEXT | NOT NULL — the audit occurrence (node attempt, provider attempt, tool-call id, owning fence) |
| `created_at` | INTEGER | NOT NULL |
| `updated_at` | INTEGER | NOT NULL |

```sql
-- THE dedup constraint: two processes preparing the same effect collide here, so one loses and learns
-- another attempt exists. That is what makes `prepare` a concurrency boundary rather than a log line.
CREATE UNIQUE INDEX idx_run_effects_identity ON run_effects (scope, slot, tool_id);
CREATE INDEX idx_run_effects_scope ON run_effects (scope);  -- the resume gate reads one correlation
```

**No foreign key to `runs`, deliberately** — see the ER note above. The `scope` is an opaque string rather than
a `run_id` column for the same reason it drops the attempt: a SESSION effect has no run at all, and the
node-retry attempt resets to 1 on both a crash-resume and a budget approval, so a key containing it would miss
the row the gate looks for. Retention is stated in [effect-journal.md](effect-journal.md) §9 and is **partly implemented, by design**:
the `committed` sweeps SHIP — a run's rows go when it reaches a terminal; a resumed session's captured rows go
only after a successful all-history disclosure read and active notice delivery, while a never-resumed one-shot
sweeps its owned rows at teardown. There is no completed-turn-count bound. **Unresolved rows (`prepared` /
`dispatched` / `ambiguous` / `needs_attention`) are
never swept by age**. That asymmetry is the contract, not a gap: an unresolved row is the record an operator
needs, and it outlives its run deliberately, which is the same reason the table carries no foreign key to
`runs`. (This paragraph previously said no sweep touches the table at all, which contradicted both the
shipped `effect-retention.ts` and §9 of the effect-journal reference.)

#### `run_pins`

The operator's pinned runs and workflows ([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §5, migration `0022`). Global to the home database like the runs they name; a pin names something and never changes it. **No foreign key**, deliberately (see the entity-relationships note above).

| Column | Type | Constraints |
|--------|------|-------------|
| `kind` | TEXT | NOT NULL — `CHECK (kind IN ('run','workflow'))` |
| `project_root` | TEXT | NOT NULL DEFAULT `''` — the project directory of a workflow pin; `''` for a run pin (a run id is globally unique) |
| `ref` | TEXT | NOT NULL — the run id of a run pin, or the workflow's slug within its project |
| `pinned_at` | INTEGER | NOT NULL — epoch ms, a non-negative safe integer (`0` is a valid time, a negative one is refused with `invalid_time`), as the caller stated it |

`PRIMARY KEY (kind, project_root, ref)`: the key is the identity, so pinning twice is a no-op. `createRunPinStore(db)` (`packages/db/src/run-pins.ts`) is the only writer and holds these rules:

- `pinItem({ kind, projectRoot, ref, at })` returns `'pinned'`, `'already-pinned'` or `'full'`. The existence check, the 50-row cap over the whole table and the insert are **one `BEGIN IMMEDIATE` transaction** under the busy retry, so two processes cannot together pass the cap. `'already-pinned'` wins over `'full'`.
- `unpinItem({ kind, projectRoot, ref })` returns whether a row was removed. It matches the **exact stored key** and judges neither its content nor its length; it refuses only an unknown kind or a ref or project root that is not text. `listPins({ kind?, projectRoot? })` returns the pins newest first, a tie broken by the key, each with its SQLite `rowid` and an `oversized` flag. `unpinByRow(rowid)` removes exactly the row with that `rowid` and nothing else (`invalid_row` for a value that is not a safe integer): it is the way out for a row whose key cannot be spelled back, a ref that is not valid UTF-8 (listed as replacement characters, which match no key) or one over its bound, so such a row never holds a slot of the cap for good. A `rowid` names a row in the listing it came from: SQLite hands a deleted last row's number to the next insert, and `VACUUM` may renumber the table.
- **A workflow pin's project root is keyed by its real path.** `canonicalRoot(path)` (`realpath`, falling back to the path as given when it cannot be resolved: a directory that is gone, an unusable string, the empty string) is applied before the root is stored, matched or listed, so a symlink and its target are one pin; the real path is held to the same length and character rule as a given root. Only the pin key is canonicalised: `runs.project_root` stays as the run recorded it.
- **`listPins` never reads an over-long text whole.** `ref` and `project_root` pass a byte gate in the statement (`length(CAST(col AS BLOB))` at most 3 bytes per UTF-16 unit of the bound, 1,536 and 12,288); a column over its bound (only a row written outside the store can be) comes back as its first 64 code points, with `oversized: true`, and is not the key.
- The write path (`pinItem`) accepts a `ref` of 1 to 512 characters that holds none of: a control character (C0, DEL, C1), a Unicode format character (`\p{Cf}`: the bidirectional controls U+202A to U+202E and U+2066 to U+2069, the zero-width space, the soft hyphen, the byte-order mark), the line and paragraph separators (U+2028, U+2029), or a lone surrogate (which SQLite stores as bytes that read back as replacement characters, so the pin could not be matched by the ref listed for it). Exactly two format characters are allowed, the zero-width non-joiner (U+200C) and the zero-width joiner (U+200D): they belong to the spelling of ordinary Persian, Indic and emoji-sequence directory names, so a workflow in such a project stays pinnable. A run pin carries `projectRoot: ''` and a workflow pin must carry its project root (at most 4,096 characters, the same character rule). Anything else is a `RunPinError` whose message never echoes the value.

#### Summary, detail and tail reads — ADR-0140

The additive reads of `RunHistoryReader` that the Home's management browsers use ([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §4 owns the reasons; the contracts are here). `listRuns`, `loadRun`, `loadStepExecutions`, `loadLatestRunPerWorkflow` and every other existing read are unchanged, so `list`, `status` and the other shell surfaces read what they always read. Every plan below is pinned by a test that plans the statement the reader actually prepares, never a mirror of it: `listRunSummaries`, `loadRunEventsAfter`, `loadRunLeases`, `listStepSummaries` and `loadStepDetail` in `apps/cli/src/harness/perf-budget.e2e.test.ts`, and `loadRunDetail`, `loadStepDetail` (again, with the size gate in its select list), `loadLatestRunPerWorkflowInProject` and the workflow-only filter of `listRunSummaries` (first page and keyset page) in `packages/db/src/run-history-reads.test.ts` (`query plans`).

| Read | Contract | Index |
|------|----------|-------|
| `listRunSummaries({ limit, before?, status?, projectRoot?, workflowId? })` | `RunSummaryRecord[]`, newest first by `(created_at DESC, id DESC)`, soft-deleted excluded. `before: { createdAt, id }` (epoch ms) is a keyset cursor: the rows strictly after it in that order, so runs sharing a millisecond are neither repeated nor skipped across a page. `limit` must be a finite positive integer no larger than 200 (`MAX_RUN_SUMMARY_PAGE`); anything else, a larger limit included, is a `RunHistoryReadError` (`invalid_limit`), never a silent clamp that would read as the end of the list. The SELECT names summary columns only: never `workflow_definition_snapshot`, `input_json`, `output_json` or `error_json`. The record is `RunRecord` plus `projectRoot` when the run recorded one. | `idx_runs_created`; with `projectRoot`, `idx_runs_project_created` (a status filter inside a project is a residual filter on it). A status-only or workflow-only filter uses `idx_runs_status` / `idx_runs_workflow` and sorts only the last ORDER BY term, as `listRuns({ status })` already does. |
| `loadRunDetail(runId)` | `RunDetailRecord \| undefined`: the summary plus `outputJson` / `outputByteLength` and `errorJson` / `errorByteLength`, **as stored text** (the engine masked secrets at the write boundary, ADR-0050; a consumer parses and renders through the bounded, scrubbed renderer). **Each document is size-gated in the statement**: the text is returned only when the stored document is at most 1 MiB of UTF-8 (`MAX_RUN_DETAIL_DOCUMENT_BYTES`, 1,048,576 bytes), written as `CASE WHEN length(CAST(col AS BLOB)) <= 1048576 THEN col END` with the byte length as `length(CAST(col AS BLOB))` (a byte count, not `length()` of text, which counts characters). Above the bound the record carries `null` for the text and the document's byte length, so the document never enters JavaScript and the caller refuses it with its own fixed text. A document the run does not have is `null` for both fields. **No `inputJson`**: the run's inputs are secret-adjacent ([ADR-0113](../../decisions/0113-secret-derived-context-keeps-provenance-at-public-sinks.md)) and no surface shows them, so the statement does not select `input_json`. No frozen snapshot: `loadRunSnapshot` owns that. Soft-deleted excluded. | `runs` primary key |
| `listStepSummaries(runId)` | `StepSummaryRecord[]`, one row per **attempt** in execution order (`created_at`, then insertion order), with the token counts and no `input_json`, `output_json` or `error_json`. At most `MAX_RUN_STEP_SUMMARIES` (5,000) rows, the first ones in execution order: the writer's own bound is `nodeDispatchesPerRun` (500 dispatches per run, carried across a resume), so the cut is a read-side backstop that no log this engine wrote reaches, and a result of exactly that length is the signal that it was made. Keyed by `runId` alone, like `loadStepExecutions`. | `idx_step_exec_run` |
| `loadStepDetail(runId, nodeId, attemptNumber)` | `StepDetailRecord \| undefined`: one attempt's `outputJson` / `outputByteLength` and `errorJson` / `errorByteLength` and its token columns. The two documents are size-gated in the statement exactly as in `loadRunDetail` (text at most 1 MiB of UTF-8, otherwise `null` with the byte length; `null` for both when the column is NULL). `input_json` is never selected. | `idx_step_exec_run_node` |
| `loadRunEventsAfter(runId, afterSeq, limit)` | `{ events, scannedThroughSeq, skipped }`: the events with `seq > afterSeq` in `seq` order, through the same row reader as `loadRunEventLog` (a row of a newer, unknown type is skipped and listed in `skipped`; a damaged row throws `CorruptRunEventError`). It loops over 256-row batches until it holds `limit` events, the log ends, or it has scanned `MAX_RUN_TAIL_SCAN_ROWS` (50,000) rows, readable or not, so it does not return an empty page while readable rows remain within that many rows of the cursor. The cap is the backstop for a log made mostly of rows this binary skips (a newer binary's types): a page shorter than `limit` is the end of the log only when the scan stopped short of the cap, and a caller that must read to the end continues from `scannedThroughSeq` until a call scans nothing past the cursor it passed. `scannedThroughSeq` is the highest `seq` scanned **including skipped rows**, and equals `afterSeq` when nothing was scanned; a caller advances its cursor to it, never to the last event. `limit` must be a finite positive integer and is clamped to 1,000 (this read clamps; the page and lease reads refuse an over-cap input); `afterSeq` is a safe integer (`-1` reads from the start). Keyed by `runId` alone. | `idx_run_events_run_seq` (`run_id = ? AND seq > ?`) |
| `loadRunLeases(runIds)` | `ReadonlyMap<runId, { ownerId, generation, expiresAt }>` for the runs that have a lease; a run with none is absent. At most 200 ids (`MAX_RUN_LEASE_IDS`), more is a `RunHistoryReadError`, never a truncation; an empty input issues no query. The reader holds no clock, so it states the expiry and leaves the liveness verdict to the caller. | `run_leases` primary key |
| `loadRunSummariesByIds(runIds)` | `ReadonlyMap<runId, RunSummaryRecord>` for the runs that exist and are not soft-deleted; an id that names no run is absent, not an error (a pin whose run is gone reads as a missing entry the caller can show and remove). At most 200 ids (`MAX_RUN_SUMMARY_IDS`), more is a `RunHistoryReadError` (`too_many_run_ids`), never a truncation; an empty input issues no query. Summary columns only, like `listRunSummaries`. The History tab reads its pinned runs with it. | `runs` primary key |
| `loadLatestRunPerWorkflowInProject(projectRoot)` | The shape of `loadLatestRunPerWorkflow`, restricted to runs whose `project_root` is `projectRoot`. The window CTE selects the summary columns only, so no frozen snapshot or JSON document passes through the row-number sort. | `idx_runs_project_created`, then a window sort over that project's runs |

`RunHistoryReadError` carries a `code` (`invalid_limit`, `invalid_cursor`, `too_many_run_ids`) and a content-free message. A damaged event row still fails a single-run read loudly and is isolated per run in listings; there is no store-level skip-and-report ([ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §5, [ADR-0075](../../decisions/0075-fail-closed-resume-on-an-unreadable-event-log.md)).

#### Columns that are never written

These columns exist in the DDL and **nothing writes them**; a row always holds the column's default. They stay so the schema keeps its Postgres shape ([ADR-0005](../../decisions/0005-sqlite-drizzle-local-postgres-cloud.md)) and are not populated retroactively. A reader must not treat their value as data ([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §4 substitutes a read-derivation for each).

| Column | Always | Where the fact lives instead |
|--------|--------|------------------------------|
| `step_executions.agent_id`, `agent_snapshot`, `model_id` | `NULL` | the model(s) actually used: the `cost:attempt_settled` events of the run; the authored agent and model: the run's frozen workflow snapshot |
| `step_executions.input_json` | `'{}'` | nowhere, on purpose: a node's input is the rendered template, can be secret-derived ([ADR-0113](../../decisions/0113-secret-derived-context-keeps-provenance-at-public-sinks.md)), and is not recorded |
| `step_executions.cached_tokens` | `0` | No writer populates this column from the optional [settled attempt](../contracts/sse-event-schema.md) cache counters. Absence on an event means unknown. |
| `run_costs.model_id` | `NULL` | the event's raw provider string cannot become a catalog id here; the `cost:attempt_settled` event carries the model |
| `runs.workflow_path` | `NULL` | the run's frozen snapshot and `project_root` |

`runs.trigger_type` is deliberately not in this list: the store writes it, always as `'manual'`, when `run:started` inserts the run (`applyDerived`), and no other trigger exists before Phase 2.

The fold that writes the derived `runs` / `step_executions` / `run_costs` rows (`applyDerived`) is **exhaustive over `RunEvent`**: every event type is an explicit case, the ones that write nothing say why, and the switch ends in `assertNever`, so a new durable event type cannot be dropped silently ([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §4).

### Saved names and deleted chats

Migration [0062](../../../packages/db/drizzle/0062_saved_chat_names_and_removals.sql)
adds two independent records for each kind of change. Their foreign keys
refer to `agent_sessions.id`. No transcript read is needed for the upgrade.

- `session_names` is keyed by `session_id`. The display `source` begins
  at `none` with null `value` and `comparison` and revision zero. A
  validated `local` or `user` name has a positive `revision`, NFC `value`
  and its NFKC `comparison`. The same holds for a validated `model` name. Only a
  local name may carry the `clipped` bit. A user save compares the
  revision inside the session writer claim, checks the stored project,
  visibility and database identity, and updates the metadata alone.
  Keeping a local spelling changes its ownership. Saving an unchanged
  user name changes nothing. Ordinary session writes preserve both names.
- `seed` tells the [workflow exporter](../contracts/agent-session-spec.md#export-to-workflow)
  how to interpret `agent_sessions.title`. Upgrade marks existing rows
  `legacy` and leaves their display name absent. A new undecided record
  starts `pending`. The first retained user turn or earlier authorized
  export changes that to `fixed`. A fixed null means the ID fallback.
  `session_seed_fixed` rejects a change to a legacy or fixed seed.
  [Migration 0065](../../../packages/db/drizzle/0065_history_and_inline_grant_guards.sql)
  fills missing metadata for predecessor inserts since 0062. A later
  predecessor insert reads as an unnamed legacy owner until an edit,
  eligible local name or approved export materializes the same choice.
  A new authored turn can supply a local label when the legacy title
  is null. Its export still uses the original ID fallback. Existing
  legacy text stays hidden. Neither a discovery read nor a name change
  acknowledges an older writer's accounting revision.
  [Migration 0066](../../../packages/db/drizzle/0066_title_owner_and_receipt_guards.sql)
  protects an existing title left on a pending seed by a predecessor.
  It is a hidden legacy export identity. An existing user label stays
  visible. The next eligible turn, rename or export materializes this
  ownership atomically without changing its accounting generation.
  The owner cannot be removed while the chat exists or rebound through
  replacement. New title receipts allow up to 4,096 bytes of invocation
  JSON and 64 bytes per nonempty attempt or timestamp field, with no NUL.
  The migration does not rewrite prior rows.
- `chat_removals` is keyed by `session_id`. Each member records the
  operation ID, canonical working directory and removal time. Publication
  sets `deleted_at` to that time and requires a null `history_archive_id`.
  The project index orders deleted rows by descending removal time and
  session ID. Restore verifies the current operation and clears only
  its reviewed rows and tombstones. Other members retain their identities.
  A later move creates a new operation. An archive restore refuses
  mixed provenance.
- A hidden owner refuses session updates, transcript appends, activity
  edits, active context changes and model selection changes. These checks
  run inside the write transaction. Settlement and reviewed restoration
  keep their own admission rules. A hidden owner also refuses new
  conservative commitments and releases, including a zero release.
  A manual name change tries to acquire
  the writer once and restores the connection timeout before reading the
  owner. If another writer holds the database the editor can offer retry.

[Chat history](../cli/settings.md#chat-history) reviews a bounded explicit
selection by ID or scans a project in groups of 100. A cancelled, stale or
partial scan cannot authorize publication. Under [ADR-0258](../../decisions/0258-allow-readers-during-selective-history-changes.md),
selective moves and restores of chats, runs and Activity accept concurrent
WAL readers. Take the outer `BEGIN IMMEDIATE` once with zero busy timeout.
Before any model or usage guard writes, compare the admitted file,
connection-local change count, schema version and external data version
with the reviewed snapshot. Recheck membership, retained work, writer
claims and accounting eligibility in the same transaction. A reviewed
selection cannot be replayed. Restore the original busy timeout on exit. The original
costs, receipts and dependent content remain associated with the same
owner. A maintenance write conveys no authority to dispatch work.
An unfiltered review can identify a structurally valid but withheld
name by reference. For a filter, use the same
[visible matches](#bounded-session-discovery) as Resume.
Damaged metadata prevents review in both cases.

For chat maintenance, check unacknowledged settled USD attempts in pages
of 64. A measured missing or partial usage record can still prove zero
charge under the [reviewed non-metered basis](provider-and-model-resolution.md#budget-and-billing-admission).
Recheck the basis digest, deployment, reservation, observed interval,
reported quantities and outcome. Require a usage identity and enough
incomplete calls in both the session total and the matching model's coverage,
with no pending work. After receipt retirement these counters establish
aggregate coverage only. They cannot reconstruct individual receipt pairs.
Keep the original coverage and accounting records unchanged. This also
applies to existing chats and their Activity summaries. Complete usage
still requires actual-cost acknowledgement. Uncertain charges, unresolved
effects and the separate workflow ledger checks still block maintenance.

#### Title requests

[Migration 0063](../../../packages/db/drizzle/0063_chat_title_authority_and_usage.sql)
adds three pieces of state for [ADR-0244](../../decisions/0244-generate-chat-titles-on-the-selected-connection.md).

- `title_activations` keeps the [versioned permission](../contracts/config-spec.md#chat-title-authority)
  under the operator identity. Replacement compares the generation inside
  an immediate transaction. Withdrawal installs a new generation without
  a grant. Neither an old preference file nor a restart activates a grant.
- `session_names.title_generation` is immutable. A null marks an older
  chat without coverage from creation, an empty string marks a new chat
  without automatic permission and a UUID binds the original grant.
  Only `createFreshSession` can establish coverage from creation.
  Generic `createSession` imports keep unverified accounting and treat
  supplied titles as legacy export inputs. Automatic publication compares
  the revision, grant, attempt and owner and changes only the display
  fields. User ownership takes precedence.
- `session_title_usage` holds at most two rows per session, one per
  purpose. It links the current attempt to its root usage invocation and
  keeps cumulative calls, input, output, cost and unresolved counts.
  Preparation records the association and the pending receipt together.
  Settlement or retirement updates the matching row and root coverage
  together. These are subsets of the session totals. Updates preserve
  activity order. The [CLI accounting owner](../../decisions/0249-use-one-cli-child-per-title-attempt-for-accounting.md)
  retains the original receipt until settlement. A pending or uncertain
  result cannot publish a name. For titles, `settled` requires a priced
  zero-cost receipt from this attempt. A charge outside that contract
  still updates the totals and closes the attempt without publication.
  An earlier unresolved charge still blocks a binding limit. It does
  not invalidate a later, fully verified suggestion in an uncapped chat.

Migration 0065 checks new names and title records on insert and update.
It enforces integer counters, allowed seed and source combinations,
bounded text, generation format and JSON object shape. The store checks
the complete value and the current authorization. Activation changes
and claim writes must each affect one row. Malformed activation JSON
gives a content-free `receipt_invalid` refusal.

For a downgrade, first retire the grant on the newer CLI, confirm the
withdrawal, stop all writers and reconcile outstanding usage. Keep the
newer recovery path available if any of those steps fail. Older readers
have no authority to change these records. Reopening a chat after upgrade
does not repeat an automatic attempt.

### Agent-session tables

These tables persist **agent sessions** (the agent-first chat entry point —
[ADR-0024](../../decisions/0024-agent-first-entry-point-agentsession.md),
[agent-session-spec.md](../contracts/agent-session-spec.md)). They live in the **same
`~/.relavium/history.db`** (desktop: SQLCipher-encrypted; CLI: unencrypted + `0600`/`0700` OS perms,
[ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)) as run history — there is **no** separate
`sessions.db`. They are **bound to a session**, deliberately **distinct** from the per-step run
[`messages`](#messages) table (which is bound to `step_executions` within a workflow run); the two
share a shape family but must not be merged, because a session and a run have different lifecycles.

#### `agent_sessions`

One row per chat session. `context_json` freezes the workspace `SessionContext` (active file and
selection); `agent_snapshot` freezes the agent config the session ran against. Historical variables
remain readable; fresh named data follows the [transient invocation contract](../contracts/agent-session-spec.md#named-invocation-data-mvp-6-step-3).
Its `AgentSnapshotSchema` retains the existing structural and MCP-identity checks.
Fresh [agent authoring](../contracts/agent-yaml-spec.md#retry-vs-fallback) additionally
rejects duplicate fallback model/provider tuples through `AgentSchema`; that new
rule does not invalidate historical snapshots. History loading and session updates
preserve their ordered fallback entries and attempt budgets without deduplication.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `agent_id` | TEXT | NULL REFERENCES `agents(id)` |
| `agent_slug` | TEXT | NOT NULL — the authored `agent_ref` the session is bound to |
| `agent_snapshot` | TEXT (JSON) | NULL — frozen agent config for reproducibility |
| `title` | TEXT | Nullable workflow export seed. See [Saved names and deleted chats](#saved-names-and-deleted-chats). |
| `model_id` | TEXT | NULL REFERENCES `model_catalog(id)` — the session's **configured primary** model (resolved at start); the actual per-turn model, which may differ under fallback, is `session_messages.model_id` |
| `working_dir` | TEXT | NULL — session-context workspace root |
| `git_ref` | TEXT | NULL — branch/commit at session start, for provenance |
| `fs_scope_tier` | TEXT | NOT NULL DEFAULT `'sandboxed'` — `CHECK (fs_scope_tier IN ('sandboxed','project','full'))` (the same tier enum as workflows; see [built-in-tools.md](../shared-core/built-in-tools.md#filesystem-permission-tiers)) |
| `status` | TEXT | NOT NULL DEFAULT `'active'` — `CHECK (status IN ('active','idle','exported','ended'))` |
| `context_json` | TEXT (JSON) | NOT NULL DEFAULT `'{}'` — the frozen `SessionContext` |
| `total_input_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `total_output_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `total_cost_microcents` | INTEGER | NOT NULL DEFAULT 0 |
| `total_conservative_microcents` | INTEGER | NOT NULL DEFAULT 0 — the session's **conservative** total ([ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §1/§4): money a provider MAY already have billed for an attempt that returned no trustworthy usage. An **ESTIMATE**, deliberately apart from `total_cost_microcents` — it consumes cap capacity across a resume without ever inflating a reported cost. Single-writer (`recordSessionConservativeCommitment`), like its realized sibling |
| `effect_turn_high_water` | INTEGER | NOT NULL DEFAULT 0 (migration 0017) — durable effect identity, written only by the session effect-key allocation operations; never SET by session updates/turn flushes or exposed as the reconstructed `max_turns` count |
| `usage_mutation_revision` | INTEGER | NOT NULL DEFAULT 0 — database-maintained session business revision; safe integer, advances for every relevant INSERT/UPDATE/DELETE, including an equal-valued business assignment |
| `usage_ack_revision` | INTEGER | NOT NULL DEFAULT 0 — new writer's final acknowledged revision, never greater than `usage_mutation_revision` |
| `usage_unverified` | INTEGER (bool) | NOT NULL DEFAULT 1 — migrated and predecessor-inserted history is unverified; sticky once inherited or detected |
| `usage_pending_invocations` | INTEGER | NOT NULL DEFAULT 0 — possibly invoked token-provider attempts without disposition; never an observed-call count |
| `usage_unknown_calls` | INTEGER | NOT NULL DEFAULT 0 — invoked incomplete outcomes with unknown charge, separate from missing price and conservative money |
| `usage_invocation_high_water` | INTEGER | NOT NULL DEFAULT 0 — safe integer monotonic allocator across all producers of this owner; metadata only |
| `exported_workflow_path` | TEXT | NULL — set when the session is exported to a `.relavium.yaml` |
| `deleted_at` | INTEGER | NULL |
| `created_at` | INTEGER | NOT NULL |
| `updated_at` | INTEGER | NOT NULL |

A session update (`updateSession`, and the `writeTurn` flush, which share one column set) writes only what its record carries. A record that omits `agent_id`, `exported_workflow_path` or `deleted_at` leaves the stored value alone, so none of the three is cleared by omission (a record that carries a value overwrites it, which is how `chat-export` records its path); a flush after a resume therefore cannot erase a session's export path, its agent link or its soft-delete mark.

```sql
CREATE INDEX idx_agent_sessions_status ON agent_sessions (status, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_agent_sessions_agent  ON agent_sessions (agent_id, created_at DESC) WHERE agent_id IS NOT NULL;
-- Backs listSessions + the 2.5.B Home "recent sessions" strip: ORDER BY (updated_at DESC, id DESC) over the
-- non-deleted set is served off this partial index rather than a filesort (the session counterpart of idx_runs_created).
CREATE INDEX idx_agent_sessions_updated ON agent_sessions (updated_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_agent_sessions_working_dir_updated ON agent_sessions (working_dir, updated_at DESC, id DESC) WHERE deleted_at IS NULL;
```

#### `session_messages`

The **append-only** conversation transcript for a session — the session-scoped counterpart of the
run `messages` table. Never updated or deleted in normal operation (mirrors the run-event-log
pattern). Cascades from `agent_sessions`.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `session_id` | TEXT | NOT NULL REFERENCES `agent_sessions(id)` ON DELETE CASCADE |
| `sequence_number` | INTEGER | NOT NULL — monotonic per session (append-only) |
| `user_display_text` | TEXT | NULL — host-recorded user display only (migration 0020); separate from canonical content and validated by the display read |
| `role` | TEXT | NOT NULL (`system`, `user`, `assistant`, `tool`) |
| `content` | TEXT | NULL |
| `content_parts` | TEXT (JSON) | NULL — multimodal/structured parts |
| `tool_calls` | TEXT (JSON) | NULL |
| `tool_call_id` | TEXT | NULL |
| `name` | TEXT | NULL |
| `finish_reason` | TEXT | NULL |
| `model_id` | TEXT | NULL REFERENCES `model_catalog(id)` — the model that produced an assistant turn (**fallback-aware**, so the transcript shows which model answered; NULL for non-assistant rows) |
| `compaction_dropped_through_sequence` | INTEGER | NULL — ADR-0062: set ONLY on a `role='system'` compaction/trim boundary marker; the durable `sequence_number` through which older messages are superseded (resume drops rows at/below it). Additive nullable column (migration 0006); NULL on every normal transcript row |
| `interruption_reason` | TEXT | NULL — ADR-0119 (migration 0021): set ONLY on the empty-content `role='system'` terminal row of a retained interrupted turn; `CHECK` in (`aborted`, `failed`, `denied`, `turn_limit`) |
| `interruption_code` | TEXT | NULL — ADR-0119 (migration 0021): the closed `ErrorCode` taxonomy; present **iff** `interruption_reason = 'failed'` |
| `response_requested` / `response_allowed` | INTEGER | Nullable pair for a verified reply limit under ADR-0300 (migration 0076). See [the interruption contract](../contracts/agent-session-spec.md#interrupted-turns--adr-0119) |
| `record_kind` | TEXT | NULL — ADR-0148 §6 (migration 0023): set ONLY on a content-free `role='system'` **record row**; `CHECK` in (`mode_change`, `cost_release`). See [Record rows](#record-rows--adr-0148-6) |
| `record_from` | TEXT | NULL — migration 0023: the previous chat mode of a `mode_change` record; `CHECK` in (`ask`, `plan`, `accept-edits`, `auto`) |
| `record_to` | TEXT | NULL — migration 0023: the new chat mode of a `mode_change` record; the same `CHECK`; never equal to `record_from` |
| `record_microcents` | INTEGER | NULL — migration 0023: the amount a `cost_release` record cleared; a non-negative safe integer (`CHECK` `typeof` integer, between `0` and `9007199254740991`) |
| `created_at` | INTEGER | NOT NULL |

```sql
CREATE UNIQUE INDEX idx_session_messages_seq ON session_messages (session_id, sequence_number);
CREATE INDEX idx_session_messages_session    ON session_messages (session_id, created_at ASC);
```

> **The per-message `input_tokens` / `output_tokens` / `cost_microcents` columns were DROPPED** (migration 0009,
> [ADR-0070](../../decisions/0070-durable-per-model-session-cost-attribution.md) §5). They were never written — the
> persister never passed a metadata payload, so every shipped row held `0` — and, decisively, a per-message cost
> column is **structurally incapable** of holding the truth for a turn whose tool loop billed **two models**. Money
> attribution lives in [`session_costs`](#session_costs). `model_id` **stays**: it *is* written ([ADR-0059](../../decisions/0059-cli-mid-session-model-reseat.md))
> and remains the per-message "which model wrote this reply" label.

#### Proposed user display storage — MVP-2

**Implemented and independently accepted on development — 2026-11-10.**
The historical heading remains for stable inbound links; the
[step-4 acceptance](../../roadmap/phases/phase-2.6-conversational-authoring.md#step-4-acceptance-2026-11-10)
records the reviewed source and checkpoint gates.
[ADR-0123](../../decisions/0123-restored-transcripts-use-host-recorded-display-text.md)
requires an additive nullable `user_display_text TEXT` column on `session_messages`.
Add optional `userDisplayText: string` to strict `SessionMessageMetaSchema` and
the DB's `SessionMessageMeta`. It is permitted only with a `role: 'user'` row;
non-string/unknown metadata refuses. Empty text is legal. NULL means no
host-recorded display text, never an inferred empty prompt.

The migration leaves every existing row NULL. Every host user-row insert with
captured display metadata includes that field in the same transaction. MVP-2
uses the existing completed-turn transaction; ADR-0119's interruption transaction
(MVP-3c, implemented in migration 0021) inherits this rule: the user row, the structural rows and the interruption row, with
the display metadata, are one transaction.
Updates/backfills of historical rows
are not introduced. Metadata writes and the separate display read reject display
metadata on non-user roles within their admitted rows.
Expose a separate `loadUserDisplayTexts(sessionId, sequenceNumbers)` DB read for
the UI. In order: validate a maximum of 500 distinct non-negative safe sequence
numbers; select `sequence_number`, `role` and `user_display_text` for those rows
within that session, with no SQL user-role filter; reject any selected non-user
row carrying a non-NULL display value; then return only user sequence/text pairs.
The DB read boundary performs role validation before projecting the role away.
An empty selection performs no query. Absent values remain absent; malformed or
wrong-role stored metadata refuses with the existing fixed boundary diagnostic.
Do not attach presentation metadata to `loadMessages` or `SessionMessage`, or
add a display-metadata validation failure to their canonical read path: model
restore, export and completed-turn identity remain unchanged. The display reader
owns validation of its selected rows; it does not claim to scan or certify all
archive rows. Caller selection includes the completed user/terminal identities
within the restored window. Malformed/unreadable metadata refuses interactive
restore before host activation, with retry/return and no canonical-text fallback.
The persister never substitutes submitted canonical content for absent display
metadata; only an explicit pre-expansion host display value is written.

Existing denormalized content equality, transcript mutation/coverage triggers and
at-rest permissions remain in force. Verify the current transcript-trigger
behavior for direct display-column changes as part of migration acceptance.
Choose the next free migration number at implementation, without rewriting a
published migration; mirror the generated migration into the CLI through its
existing build path. Test an older writer omitting the new column followed by a
new reader. Migration `0020_cultured_pet_avengers.sql` adds the nullable column
without backfill; the existing transcript-update trigger covers direct metadata
updates. Canonical reads never inspect the display column.

#### Bounded session discovery

`SessionStore.listSessionPage` selects only ID, title, agent slug, update time and
working directory. It never loads transcript, context, snapshot or usage rows.
Optional `workingDir` scopes exactly; omission lists all directories. `title` is
a literal substring of the effective display label. Normalize both operands to
NFKC, bound both original and comparison query to 256 UTF-16 units and
escape LIKE metacharacters. Keep SQLite's existing case behavior. Validate
the bounded page and lookahead before returning a filtered result.
In Resume and Chat history, skip valid names withheld by current
display policy. Count visible matches only, including the lookahead.
If a literal match is withheld, continue from the last candidate
inside the same read snapshot, in batches of at most 101. Validate up to
5,000 name candidates per call, including withheld matches. If another
candidate is needed, throw `SessionNameSearchLimitError` and return no
partial page. The user can narrow the filter. External
cursors identify visible rows only. Reject damaged matching metadata.
Limit defaults to 20 and is bounded to 1–100; the picker requests six.
Ordering is `(updated_at DESC, id DESC)`, using bounded forward/backward keyset
cursors and one lookahead row. Invalid options refuse with a fixed discovery
boundary error rather than falling back to an unbounded query. The new partial
`idx_agent_sessions_working_dir_updated` index serves directory scope; the
existing update index serves all-directory discovery. Deleted rows are excluded.

The indexed working directory is discovery data. Resume must independently
validate the canonical context and invocation filesystem authority before build.
These additions do not change the compatibility `listSessions` API or exports.

#### `session_activity`

The bounded, operator-facing history of settled delegated workers and inline workflow runs (migration 0030). It
is a display journal, not a child transcript: it holds no messages, tool arguments or model context, and never
enters a model request. The CLI upserts one row per `(session, kind, ref_id)`, keeps the newest 32 rows per
session, and skips a row whose stored JSON no longer validates. A resumed `/activity` reads it under **Earlier in
this session** as a read-only summary.

Migration 0064 fills a missing project paging key from the parent chat
only where `session_activity.working_dir IS NULL`. Every existing summary
starts with a null key when the column is added, including summaries of
hidden parents. A populated key is left untouched. Deleting a parent
physically also removes its Activity rows. The Activity writer acquires
the immediate transaction before checking visibility and retries the
whole operation on lock contention. An ignored upsert fails before pruning.

The [journal reader and writer](../../../apps/cli/src/chat/session-activity.ts)
accept earlier worker summaries and version 2. The latter can link a
descendant to its parent and record depth, revision, delivery and
bounded model and effort facts. The optional `delivery.toolRead` flag
records a complete return by a status or control call independently of
the automatic frame, including a dropped or uncertain delivery.
A pruned parent is unavailable.
Validate identity, kind and settled status against the envelope.
Report limited or damaged history without dropping the other valid rows.
Inline receipts can include [attempt evidence](../contracts/sse-event-schema.md#workflow-attempt-evidence).
The inline payload limit is 64,000 characters. The display marks lost
detail. This JSON change does not require a migration.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `session_id` | TEXT | NOT NULL REFERENCES `agent_sessions(id)` ON DELETE CASCADE |
| `kind` | TEXT | NOT NULL; `CHECK` in (`worker`, `inline_workflow`) |
| `ref_id` | TEXT | NOT NULL — the worker id or inline run id |
| `status` | TEXT | NOT NULL — the settled status the activity row draws |
| `payload_json` | TEXT (JSON) | NOT NULL — the bounded snapshot the CLI validates (worker/result or inline run) |
| `created_at` | INTEGER | NOT NULL — the run's start time, preserved across an update |
| `updated_at` | INTEGER | NOT NULL — the last settle write |
| `working_dir` | TEXT | Nullable for older clients. Migration 0064 backfills from the parent chat and a trigger fills it after insert. |

```sql
CREATE UNIQUE INDEX idx_session_activity_ref ON session_activity (session_id, kind, ref_id);
CREATE INDEX idx_session_activity_session ON session_activity (session_id, created_at DESC);
CREATE INDEX idx_session_activity_scope ON session_activity (working_dir, updated_at DESC, id DESC);
```

#### `session_costs`

The durable **per-`(session, model)` money attribution** ([ADR-0070](../../decisions/0070-durable-per-model-session-cost-attribution.md)) — what `/cost` renders.

> **The invariant, true by construction for every session:**
> `SUM(session_costs.cost_microcents) == agent_sessions.total_cost_microcents`.
>
> That invariant is **realized-only**, and stays so. `agent_sessions.total_conservative_microcents` is a separate
> aggregate reconciled by `SUM(session_costs.conservative_microcents)` ([ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §4),
> written only by `recordSessionConservativeCommitment` in the same one-transaction, two-additive-writes shape.
> The two totals are never added together: one is spend, the other an upper bound on spend that may already have
> been billed, and folding them would present an estimate as an invoice.
>
> Both sides are fed by the **same** `cost:updated` egress, with the same arithmetic, in the **same transaction**,
> from a **single owner** (`SessionStore.recordSessionCost` — `total_cost_microcents` is written by nothing else).
> It holds across resume, reseat, failover, tool loops, compaction, errored turns and aborted turns. It is
> **internal** consistency, not the provider's invoice: an egress that streamed content but ended without a usage
> chunk, and a mid-stream failure, are recorded as 0 on **both** sides (ADR-0070 §3), so the reported spend is a
> systematic **under**-estimate of the bill.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY |
| `session_id` | TEXT | NOT NULL REFERENCES `agent_sessions(id)` ON DELETE CASCADE |
| `model` | TEXT | NOT NULL, CHECK (`model` <> '') — the **RAW provider model string**, and the attribution **key** |
| `model_catalog_id` | TEXT | NULL REFERENCES `model_catalog(id)` — optional enrichment when all recorded calls and outstanding commitments resolve to the same catalog row. Mixed or unproved attribution leaves this field empty. The raw model string remains the key. |
| `input_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `output_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `cache_read_tokens` | INTEGER | NOT NULL DEFAULT 0 — sum of the provider-reported cache reads |
| `cache_write_tokens` | INTEGER | NOT NULL DEFAULT 0 — sum of the provider-reported cache writes |
| `cost_microcents` | INTEGER | NOT NULL DEFAULT 0 |
| `conservative_microcents` | INTEGER | NOT NULL DEFAULT 0 — the per-model **conservative** attribution ([ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §4), on the SAME `(session_id, model, is_legacy)` key as the realized figure so the two are joinable per model. An estimate; a surface renders it as *estimated, possibly billed* and never sums it into `cost_microcents` |
| `call_count` | INTEGER | NOT NULL DEFAULT 0 — **every** `cost:updated` folded into this row, priced or not. **Since ADR-0074 §4 a row may exist with `call_count = 0` and `is_legacy = 0`** — a conservative commitment made before any realized egress on that model. Any repair/audit query that treated `call_count = 0` as "not a real egress row" must account for it |
| `unpriced_calls` | INTEGER | NOT NULL DEFAULT 0 — the **subset** of `call_count` we could not price (a `$0` row with real tokens is **unpriced**, not free). `unpriced_calls <= call_count` always; `/cost` renders it as "price unknown for N of M calls" |
| `is_legacy` | INTEGER (bool) | NOT NULL DEFAULT 0 — `1` **only** on the aggregate row a pre-2.6.C session was backfilled with (0009 writes the row, **0010** adds this column and flags it; [ADR-0070](../../decisions/0070-durable-per-model-session-cost-attribution.md) §4). It is in the unique index, so a real egress (always `0`) can never upsert onto that row. **Branch on this column, never on the `model` string** — the `(pre-2.6.C)` label is not reserved, and a custom model may legally be named it |
| `created_at` | INTEGER | NOT NULL |
| `updated_at` | INTEGER | NOT NULL |

```sql
CREATE UNIQUE INDEX idx_session_costs_session_model ON session_costs (session_id, model, is_legacy);
CREATE INDEX        idx_session_costs_session       ON session_costs (session_id, cost_microcents);
```

> **Why the key is the raw model string and NOT the catalog FK** — a deliberate, load-bearing divergence from
> [`run_costs`](#run_costs) that a reviewer must not "fix" back. The FK target is a catalog UUID that resolves to
> **NULL** for an uncataloged model (custom, self-hosted, brand-new), and **NULLs are DISTINCT under UNIQUE in both
> SQLite and Postgres** — so keying on it would make `ON CONFLICT` never match: every uncataloged egress would insert
> a *new* row, and two different uncataloged models would collapse into one indistinguishable bucket.
>
Migration 0024 adds the cache columns with two `ALTER TABLE … ADD COLUMN` statements.
It preserves the existing index, three usage triggers and older writers whose inserts omit the columns.
Each settlement folds the cache counters in the same transaction as money. Existing rows start at zero.
The cache counters use integer addition through the JavaScript safe-integer limit. `9007199254740992`
marks overflow for that counter and persists across later settlements. The report qualifies a model total
or a cross-model share outside the reporting range. Costs and call counts still settle normally.

`input_tokens` is net. The share of recorded input read from cache is
`cache_read_tokens / (input_tokens + cache_read_tokens + cache_write_tokens)`.
A zero counter can mean the provider reported zero or omitted that class. The cost report describes this
as recorded usage and includes known counts across resumed models and fallback.

> **Counters, not booleans.** `unpriced_calls` is a count because 2.6.Q can price a model **mid-session**, so one
> `(session, model)` row folds both priced and unpriced egresses; a boolean would become meaningless the moment that
> happens.
>
> **Legacy sessions.** Migration 0009 backfills one row per pre-existing session with the sentinel model
> `(pre-2.6.C)` carrying its whole legacy total — the per-attempt increments that would have split it were never
> kept. The invariant is therefore true for **every row in the table**, not only post-migration ones; `/cost` renders
> the sentinel as *"per-model breakdown unavailable"* rather than as an implied single-model session.
>
> **Secret-free by construction** — no free-text or JSON column.

#### Session usage coverage foundations — ADR-0104

Migration [`0018_windy_rhodey.sql`](../../../packages/db/drizzle/0018_windy_rhodey.sql)
adds the five owner columns and two coverage-only tables below, without rebuilding any existing
table or changing historical money, token, transcript or conservative-commitment rows. Its
SQLite trigger DDL is migration-owned because Drizzle's table snapshot does not represent triggers.
The schema-sync generator checks columns/tables; native migration and trigger-inventory tests also
check the trigger mechanism.

**W8 Steps 5–6 activation:** the revision/acknowledgement protection remains installed on every
business writer. Additive migration [`0019_regular_stingray.sql`](../../../packages/db/drizzle/0019_regular_stingray.sql)
adds `agent_sessions.usage_invocation_high_water` (safe integer, default zero, monotonic) and
`session_usage_invocations.coverage_state` (`pending` or `incomplete`). The generated table rebuild
copies existing inert invocation rows as `pending`; historical migrations and money are unchanged.
Rebuild CHECKs use unqualified column identifiers: a temporary-table qualifier can fail during
rename on SQLite 3.54. `pnpm --filter @relavium/db db:generate` normalizes only newly generated
rebuild SQL, retaining Drizzle's schema snapshots and leaving applied migrations untouched.
The upgrade control retains 0018 rows, money, monotonic identities, constraints and foreign-key
enforcement through the real migration batch. Foreign keys stay enabled throughout; toggling
that PRAGMA inside Drizzle's transaction would be ineffective.
`createSessionUsageStore` now brackets invocations with live receipt authority. The
[W8 closing register](../../roadmap/phases/phase-2.6.5-core-reliability-remediation.md#w8-closing-register--2026-10-11)
owns shipping-host, crash, downgrade and every-reader evidence beyond this storage foundation.

`createFreshSession` accepts a seed with identity, agent/context and creation metadata only. It
refuses supplied historical totals/lifecycle/coverage fields and any physically existing id,
including a tombstone hidden by `loadSession`. In one transaction it inserts an empty active owner,
clears only that fresh insertion's default taint and acknowledges the insertion revision. It never
upserts/replaces, and generic `createSession`, resume, reseat, imported history and one-shot identity
existing tombstones cannot acquire this privilege. A timestamp or zero numeric total is not proof of freshness.

`loadCoverage` reads aggregate and per-model coverage through one transaction handle and never
acknowledges a revision. Its `UsageCoverage` is defined by the shared schema and the
[event contract](../contracts/sse-event-schema.md); effective `unverified` is persisted taint OR
`usage_mutation_revision != usage_ack_revision`. Every model inherits that effective owner taint,
including a historical money row with no new coverage row. The returned `models` array is the union of money-only and coverage-only raw models; missing
coverage rows carry zero known pending/unknown counts and the aggregate's effective `unverified`.
`loadSessionCostBreakdown` returns `{ totalCostMicrocents, rows, coverage, models }` from one
SQLite snapshot, so a concurrent settlement cannot tear numeric amounts from their coverage.
Absence never proves complete history. There is no independently
clearable per-model taint or fabricated unknown-call count for an old writer.

| Entry / operation | Committed result | Coverage interpretation |
| --- | --- | --- |
| Migrated owner | `(revision=0, ack=0, taint=true)`; amounts unchanged | Legacy/unverified, even if all amounts are zero |
| Predecessor INSERT | Default taint true; insertion advances revision without acknowledgement | Unverified |
| Explicit fresh-owner creation | Insertion revision acknowledged; taint false; pending/unknown zero | Complete zero, only before that new owner's first eligible invocation |
| Old write from `(10,10,false)` | `(11,10,false)` | Read classifies mismatch as unverified; it does not repair/acknowledge |
| New write entering `(11,10,false)` | Entry mismatch first latches taint; own writes advance to final revision, e.g. `(12,12,true)` | Acknowledged but permanently unverified |
| Subsequent new write or estimate release | Final revision acknowledged, prior taint retained | Cannot recover complete/free coverage |
| Business/acknowledgement failure or crash before COMMIT | Business writes, taint and acknowledgement all roll back | Original mismatch remains visible |
| Read | No write or acknowledgement | Classifies mismatch without laundering it |
| Pending/disposition/retirement transaction | No business revision increment; outer wrapper latches entry mismatch and acknowledges final revision | Prior taint and aggregate uncertainty survive |
| Complete correlated settlement | Coverage change and the existing actual-money writes commit together | Exact live authority only; duplicate cannot replay money |

All session business store operations use the package-private `withSessionUsageWrite` wrapper:
refuse nested transactions; one outer `BEGIN IMMEDIATE`; read all affected owners' entry revision,
ack and taint before business writes; latch mismatches; perform writes; acknowledge each final
trigger-produced revision; commit. All statements use the transaction handle. `withBusyRetry`
wraps the **whole** outer transaction with the existing bounded deterministic policy. A lock retry
cannot repeat only the acknowledgement or accidentally send a provider request. Even a no-op
conservative release visits entry classification before returning zero. A multi-owner `writeTurn`
classifies all message/session owners before the first mutation.

The concrete SQLite trigger inventory is:

| Trigger | Covered columns / effect |
| --- | --- |
| `session_usage_owner_insert` | Every owner INSERT advances the inserted row's revision |
| `session_usage_owner_update` | `UPDATE OF id, agent_id, agent_slug, agent_snapshot, title, model_id, working_dir, git_ref, fs_scope_tier, status, context_json, total_input_tokens, total_output_tokens, total_cost_microcents, total_conservative_microcents, exported_workflow_path, deleted_at, created_at, updated_at` advances that owner once |
| `session_messages_usage_insert` / `_update` / `_delete` | Every transcript INSERT/UPDATE/DELETE, including canonical content and denormalized display metadata; deletion advances OLD owner; reparenting advances OLD and NEW owners once each |
| `session_costs_usage_insert` / `_update` / `_delete` | Every monetary/model/token/counter/attribution/timestamp INSERT/UPDATE/DELETE, with the same old/new owner rules |
| `session_usage_bounds_insert` / `_update` | Validate the five initial owner bookkeeping columns; revision/ack/counts are integers in `[0, 9007199254740991]`, ack ≤ revision, taint is 0/1; these guards never advance a revision |
| `session_usage_high_water_insert` / `_update` | Validate integer `usage_invocation_high_water` in `[0, 9007199254740991]`; updates cannot decrease it; no business revision increment |

The business UPDATE trigger is column-targeted, not a comparison of changed values: adding zero
or flushing the same status is still an old business write. `updated_at` is included because a
usage-less or aborted turn may leave only a session flush. Transcript's denormalized `content`,
`tool_calls`, `tool_call_id`, `name`, `finish_reason`, model and timestamp are business data, not
revision bookkeeping. All six usage owner fields and the two coverage tables are excluded from revision
advancement, as is allocator-only `effect_turn_high_water` (including open-time seeding and sweep
preservation). The compatibility one-shot tombstone INSERT follows unverified defaults. The explicit
`createFreshOneShotOwner({ sessionId, now })` operation uses the same original physical-id and
historical-effect-scope refusal in one transaction, inserting the fresh hidden tombstone with
complete-zero coverage and final acknowledgement. It returns an opaque `SessionUsageOwner` with
`effectTurnKey`; only that exact connection-bound object can be passed as the second argument to
`beginInvocation` for the deleted owner. Generic admission refuses deleted rows. A copied or
reloaded owner gains no authority, and no transcript, visible/resumable session, prompt or context
is introduced. The existing one-shot reservation API retains its numeric compatibility behavior.

`SessionStore.visitSessionSummaries(visitor)` is the full discovery/accounting read for
`chat-list --json`: a synchronous visitor exhausts indexed 256-owner keyset pages ordered by
`(updated_at DESC, id DESC)` in one read transaction. Each page reads owner identity, known money
and coverage, then groups the independent unpriced-call counters for that page. It loads no
transcript, context or per-model attribution and holds no all-session result array. The page
bound does not truncate results; all pages and their accounting use the same SQLite snapshot.
Visitor failures release the read transaction and propagate unchanged. `listSessions` retains
its full-record/top-N compatibility interface for human listing and Home.

Permanent revision controls derive business columns from the Drizzle owner schema, excluding
only the six usage bookkeeping fields and allocator-only `effect_turn_high_water`. The migrated
native column set and actual `UPDATE OF` trigger inventory must match that derived set; every
business column is exercised even with an unchanged assignment. A future unclassified native
column or a missing trigger column fails the structural gate. Settlement guards check exact
session/producer/ordinal binding and indexed plans for SELECT, UPDATE and DELETE, including
cached statements; owner-prefix mutations are independently rejected.

`loadSessionCostBreakdown` reads the retained owner's numeric total directly by physical id in
the same read transaction as per-model money and coverage. Hidden one-shot and soft-deleted
owners retain their actual known sum; the visibility filter used by `loadSession`, `loadFull`
and `listSessions` cannot replace it with zero. This accounting-only snapshot grants neither
transcript discovery nor admission, resume or receipt authority. An absent owner remains
unverified with no invented money.

Triggers never price, reconcile, change actual/conservative money, or acknowledge. Revision
exhaustion refuses the entire business statement with the fixed
`session_usage_revision_exhausted` marker; store boundaries expose `SessionUsageError` with
`revision_exhausted`. There is no wrap, floating-point increment or saturating acknowledgement.
An active outer transaction is refused with `transaction_active`, because a savepoint release is
not an outer durability boundary. A child cascade never creates an absent parent. Explicit owner
deletion cascades its coverage; generic reinsertion remains unverified.

#### `session_usage_coverage`

One coverage aggregate per raw model and session, separate from the money key and its legacy
aggregate discriminator. Neither a model-catalog FK nor a reserved string is its identity. This
keeps pending markers out of `session_costs.call_count` and preserves coverage independently of
an old writer's monetary child deletion. Pending admission, disposition and complete settlement update
aggregate and model counters atomically, without changing the sole actual-cost writer or money arithmetic.

The model breakdown joins this coverage table with **non-legacy** `session_costs` models.
An `is_legacy` aggregate represents unattributable historical money, not a model or a
zero-cost usage-only call. Its amount and unavailable-breakdown disclosure remain visible
in the monetary rows. The discriminator is the flag, never the model string: a real money
or coverage model literally named like the legacy sentinel remains attributable.
Historical monetary rows retain their exact raw model identities under the existing money-read
contract, even when a name exceeds the new coverage/invocation bound. That bound applies to
new coverage records, not retroactively to valid retained money. Such history remains unverified;
reading it neither grants a receipt nor permits an over-bound new invocation.

| Column | Type | Constraints |
| --- | --- | --- |
| `session_id` | TEXT | NOT NULL REFERENCES `agent_sessions(id)` ON DELETE CASCADE |
| `model` | TEXT | NOT NULL; CHECK length between 1 and 4096; shared model validation at the read boundary |
| `pending_invocations` | INTEGER | NOT NULL DEFAULT 0; integer CHECK in `[0, 9007199254740991]` |
| `unknown_calls` | INTEGER | NOT NULL DEFAULT 0; integer CHECK in `[0, 9007199254740991]` |

```sql
CREATE UNIQUE INDEX idx_session_usage_coverage_model
  ON session_usage_coverage (session_id, model);
```

#### Child attribution

Migration 0067 adds the following views of acknowledged root charges
([ADR-0280](../../decisions/0280-correlate-delegated-costs-and-nested-workflow-runs.md)). The host registers a child
before starting its session. A read of any of these tables grants no
admission or settlement authority. No row contains the assignment text,
a worker response, a provider key or a model prompt.

- `session_children` has a text primary key `child_run_id`, an owning
  `session_id` referencing `agent_sessions(id)` with cascading deletion,
  a `worker_id` unique per session and a nullable `parent_child_run_id`.
  The composite parent reference stays in that session. A direct child
  has depth one and no child parent. A descendant adds one to its
  registered parent's depth up to the three-worker limit. Activity
  identifiers and child identifiers are nonempty and at most 256
  characters. Only the live child owner may admit an attributed call.
- `session_child_usage` has a composite primary key of `child_run_id`
  referencing the child with cascading deletion and positive integer
  `assignment`. The nonnegative safe integer counters `input_tokens`,
  `output_tokens`, `cache_read_tokens`, `cache_write_tokens`,
  `cost_microcents`, `calls`, `unpriced_calls`, `pending_invocations`
  and `unknown_calls` default to zero. These are contributions already
  included in the root. Never sum them into the total again.
- `session_child_invocations` uses the root receipt identity
  `(session_id, producer_id, ordinal)` as its primary key and cascading
  reference. It joins that receipt to the exact child and assignment.
  Pending, incomplete, released and late complete transitions update
  both projections in one transaction. Retiring a receipt removes this
  join and leaves any outstanding coverage on both projections.

Hiding the session or its activity preserves this accounting. A worker
reference is visible only for a matching current Activity row. After
removal or eviction show its direct charge without the reference.
Independently visible descendants keep their own labels. Historical charges
without a child relationship stay unattributed.

#### Private child evidence

[Migration 0068](../../../packages/db/drizzle/0068_session_artifacts.sql)
adds the store for the separately admitted inspection profile under
[ADR-0282](../../decisions/0282-review-child-work-and-retain-eligible-results.md).
Ordinary live delegation creates no evidence set. The local database
is unencrypted. This profile excludes grants, processes, credentials,
worker transcripts and arbitrary text. It cannot resume execution.

- `session_artifact_sets` binds a random operation ID to its owning
  session, reader version, reviewed scope digest, position count
  (1–200), admission and exclusive expiry in epoch milliseconds.
  Admit no later than the reviewed deadline. Expire at the earlier
  of that deadline or 24 hours from admission. The parent reference
  cascades on deletion. Inspecting a hidden session is refused.
- `session_artifacts` keys each position by operation and ordinal.
  Composite references to the operation and producing child enforce
  the same session. Admission materializes every unstarted position.
  For reader 1 a pending revision replaces any earlier capture before dispatch.
  Commit the child identity, revision, payload and disposition together.
  Record withdrawal without a payload or child reference. Deleting
  evidence leaves the usage ledger intact.
- Reader 1 accepts the [closed observation format](../../../packages/core/src/engine/child-artifacts.ts).
  Each capture is at most 256 KiB of UTF-8. Charge the operation
  2 KiB for the header and each index entry against its 8 MiB limit
  before adding payloads. Header and slot SHA-256 digests detect
  accidental damage. Authorization requires fresh local checks.
  A lost or withheld premise also withholds its derivatives.
  Explicit inspection reads at most 200 positions. An acknowledgement
  failure fences new work under this admission. A reader may still
  inspect eligible committed results. Expiry blocks access even before
  cleanup, which can reclaim up to four operations per batch.

[Migration 0074](../../../packages/db/drizzle/0074_review_inspection.sql)
adds reader 2 under [ADR-0290](../../decisions/0290-reopen-a-local-review-without-resuming-work.md).
The [recovery contract](../contracts/delegation-io.md#recoverable-review)
governs consent and the inspection lifetime. Existing reader 1 operations
keep their format. Each reader refuses the other's records. Ordinary
chat and a live-only release create none of these records.

- `session_review_owners` locates a review by session, project and
  recipient. Use a bounded page of up to 20 candidates and verify
  the original operation, scope, expiry and visible session. A digest
  covers the owner and header. A match grants no access to the content.
- `session_review_positions` has one sealed requirement per position
  and an optional pending child. The [writer](../../../packages/db/src/session-review.ts)
  keeps the committed slot in the original table. Promote a capture and
  clear the pending child together. A pending replacement leaves the
  earlier attempt identifiable. Recovery reports a pending gap.
  Removal clears the requirement and capture together. Deleting the
  evidence set cascades to the candidate index and positions.
- `session_review_links` associates the original child with an opaque
  operation, position, revision, assignment and attempt. Each child,
  operation attempt and position revision can bind only once.
  The usage owner keeps this link across evidence removal. The
  session and child reference cascades when the child is deleted.
  Inspect charges by child and assignment, independently of payloads.
- Before admission reserve 4 KiB per operation, 1 KiB per possible
  attempt, 4 KiB per position, the encoded requirements and two full
  payload allowances per position against the 8 MiB logical limit.
  The envelope accounts for both the current and staged slots. It
  gives no guarantee about filesystem allocation. A failed write
  fences the writer. Inspection [recomputes coverage](../../../packages/core/src/engine/review-recovery.ts)
  without reconstructing a queue or granting continuation.

[Migration 0069](../../../packages/db/drizzle/0069_child_continuation.sql)
links the two assignments in the [two-read profile](../contracts/delegation-io.md#two-read-continuation).
The previous child is the primary key. The new child is unique and
must differ from the first. Both references include the session and
cascade on child deletion. This association records a consumed
attempt. Both workers remain direct children of the same root.
Removing the private evidence preserves the link and charges.
The writer rechecks the original record and acknowledged usage
inside the transaction that binds the new owner. Only the winning
writer can proceed to dispatch.

#### `session_usage_invocations`

Bounded correlation storage for unresolved or still-authorized invocations, not a session attempt
ledger or second money deduplication key. The shared invocation schema owns the identity contract.
Reading a row grants no invocation, allowance or receipt authority.

| Column | Type | Constraints |
| --- | --- | --- |
| `session_id` | TEXT | NOT NULL REFERENCES `agent_sessions(id)` ON DELETE CASCADE |
| `producer_id` | TEXT | NOT NULL; CHECK length between 1 and 256 |
| `ordinal` | INTEGER | NOT NULL; integer CHECK in `[1, 9007199254740991]`; minted from the session-wide high-water mark; never caller-supplied |
| `dispatch_id` | TEXT | NOT NULL; CHECK length between 1 and 256 |
| `round` | INTEGER | NOT NULL; integer CHECK in `[0, 9007199254740991]` |
| `chain_attempt` | INTEGER | NOT NULL; integer CHECK in `[1, 9007199254740991]`; not the node retry counter |
| `coverage_state` | TEXT | NOT NULL DEFAULT `pending`; CHECK `pending` or `incomplete` |
| `model` | TEXT | NOT NULL; CHECK length between 1 and 4096 |

```sql
CREATE UNIQUE INDEX idx_session_usage_invocations_identity
  ON session_usage_invocations (session_id, producer_id, ordinal);
```

`beginInvocation({ sessionId, model, producerId, dispatchId, round, chainAttempt })` mints an
owner-wide ordinal and commits its pending row plus both counters before returning an immutable
`SessionUsageReceipt`. Its fields disclose correlation only; a package-private WeakMap binds the
exact receipt object to the originating DB connection. A copied/serialized receipt is refused.
No read/resume API recreates authority, and admission never accepts an old ordinal for re-admission.

`disposition(receipt, disposition)` changes pending to one unknown call for incomplete evidence,
or removes pending for proven non-invocation/official refusal without adding money or a call.
An incomplete row remains available for authorized late complete evidence. Complete evidence is
accepted only by `SessionStore.recordSessionCost({ ...entry, usageReceipt })`, which resolves
pending/unknown and writes both monetary aggregates inside its existing sole transaction. The
method returns false for an already consumed/retired receipt, before another money write.
It consumes in-memory authority only after successful commit, so an ACK failure rolls back coverage,
money and revision together and permits the original receipt to retry. An uncorrelated legacy
cost API call preserves numeric behavior and latches unverified coverage; native separate-endpoint
volume accounting explicitly supplies `accountingBasis: 'native_media'` and retains its basis.

`retire(receipt)` ends positive live authority and deletes that identity, preserving pending/unknown
aggregate counts. Settled identities have no lifetime registry or permanent per-producer tombstones.
The single high-water mark prevents reusing prior ordinals; the WeakMap has no enumerable completed
history. Partial/missing duplicate callbacks add no durable record. Metadata is bounded by models,
unresolved identities and still-authorized late receipts. Permanent native SQLite query controls
validate the exact session/producer/ordinal bindings on every receipt lookup and inspect the
identity-index SEARCH plan once per SQL shape. An owner-prefix scan cannot satisfy that structural
control merely by preserving monetary outcomes. Retired duplicates perform no additional receipt
lookup or actual charge; legitimate outer revision/acknowledgement SQL remains permitted.

The separate 100,000-settlement scale control pins 100,064 admissions, 100,000 retirements,
64 unresolved identities, three model aggregates and a 100,064 high-water mark. It verifies
50,000 unknown calls, then refines one pending control to complete once, leaving 63 pending
and 50,001 observed calls without changing the unknown aggregate. All 150,002 receipt lookups
bind the exact identity; query-plan inspection is cached by SQL shape, while parameter validation
runs every time. This state bound does not promise a constant-size append-only run ledger or
automatic deletion of retained history.

No session lease is introduced. Resuming/reseating a session cannot declare another live instance's
pending rows orphaned. ADR-0103's retained exact-fence receipt authority applies to runs; genuine
session unresolved state must remain until its producing authority is positively ended. No
constant bound is claimed for genuinely unresolved or receipt-eligible work.

An older executable cannot display these coverage fields or enforce the new accounting contract.
Active downgrade execution is unsupported. Revision protection retains uncertainty after durable
old writes; it cannot reconstruct usage/calls that left no durable trace, and existing conservative
commitments do not cure the predecessor's synthetic-zero release behavior.

#### Incremental strict run replay

`RunHistoryReader.visitRunEventsForReplay(runId, visitor, { streamingIncluded, visitSteps })` uses indexed
256-row sequence batches inside one SQLite read transaction. The method returns the typed
`RunRecord | undefined` for that same snapshot: its first SELECT reads the owning `runs` row and
pins the snapshot before visiting event rows. Coverage readers must qualify this returned row's
`totalCostMicrocents`, not a prior `listRuns`/`loadRun` discovery amount. The existing stored-money
projection remains authoritative; the reader does not introduce a second actual-cost fold. Raw
replay remains keyed by run id, including retained deleted rows, and visibility remains the caller's
responsibility. An absent owner returns `undefined` after strict validation of any stored rows. Its synchronous visitor folds each
validated event without materializing the full prefix. Every stored row is validated before any
stream exclusion; an unknown discriminator raises `UnreadableRunEventLogError`, and malformed or
mismatched projections raise `CorruptRunEventError`. The caller discards its partial fold on failure.
The [event contract](../contracts/sse-event-schema.md#event-envelope) also classifies inconsistent
coverage sequences as per-run corruption; strict reconstruction refuses them, while discovery
preserves healthy neighbors with explicit degradation for the affected run.
The original array-returning strict read remains available for compatibility; the production
checkpointer uses the incremental port. Concurrent WAL writes cannot enter the snapshot halfway
through replay. This does not compact or delete the authoritative append-only event log.

The optional synchronous `visitSteps` callback receives the existing per-node step projection
after strict event validation succeeds, read through the same transaction handle as the owner and
event batches. Status uses it to pair each step's amount and lifecycle with that snapshot's coverage.
Each `node:started` establishes that node's coverage under the owner's current basis, including
native-media and ordinary nodes without token-invocation events. A pre-basis node remains
unverified; a later owner basis cannot retroactively qualify its history.
It must not join a later standalone `loadStepExecutions` result to the earlier fold. Other visitors
do not query or allocate step rows. A strict failure invokes no step callback; display degradation
may still show standalone step detail only with explicitly unverified coverage and an unavailable
usage marker. This grants no resume or mutation authority.

#### Interruption rows — ADR-0119

**Implemented in migration `0021` (MVP-3c).** An interrupted turn
([ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md);
[contract](../contracts/agent-session-spec.md#interrupted-turns--adr-0119)) ends with a `role: 'system'` row
whose `content` is empty and whose typed `interruption` field is stored in nullable columns of
`session_messages`:

| Column | Type | Rule |
|---|---|---|
| `interruption_reason` | text | `CHECK` in (`aborted`, `failed`, `denied`, `turn_limit`); only on a `role = 'system'` row; `NULL` on every other row and whenever `compaction_dropped_through_sequence` is set |
| `interruption_code` | text | the closed `ErrorCode` taxonomy; present **iff** the reason is `failed` |
| `response_requested` / `response_allowed` | integer | Migration 0076. Both absent or the [verified width](../contracts/agent-session-spec.md#interrupted-turns--adr-0119). The store validates the pair on read and write |
| (shape) | — | an interruption row also has empty `content_parts` (`NULL` or `'[]'`): the database refuses text in the structured body, not only the schema (the denormalised `content` column is not constrained; the row loader refuses text there) |

The row carries no text, tool name, argument or result. It is not a content part: the strict session-only
content union below is unchanged. `SessionMessage.interruption` is strict. Migration 0076 adds the pair without rebuilding the table.
The row loader refuses incomplete counts or counts on another row kind. Existing rows are
`NULL`; there is no backfill.

**Migration 0021 is hand-written and additive.** Two `ALTER TABLE … ADD COLUMN` statements, each carrying its own
column `CHECK`; the cross-column rules (a `failed` reason iff a code; a reason only on a `system` row without a
compaction marker) are column constraints (the cross-column shape rule is attached to `interruption_code`, the later of the two added columns, because it names both), which SQLite accepts on `ADD COLUMN`. A
generated table rebuild was rejected: it would drop the ADR-0104 triggers on `session_messages`, move the table's
root page, and copy rows through a statement that selected columns the old table does not have. The upgrade path
is pinned by a test that opens a database at the previous migration, adds legacy rows, applies this one, and
checks the rows, the triggers and the CHECKs.

A migration that has been applied is immutable. Migration 0021 was amended before release to add the "no content" clause; a development
database that ran the earlier draft keeps the weaker `CHECK` (its row loader still refuses text on an interruption row), and is
recreated or lived with — drizzle decides what to apply by the journal timestamp, never by a file's text.

#### Record rows — ADR-0148 §6

**Implemented in migration `0023` (MVP-11 unit 5, 2026-11-25).** A **record row** is a content-free fact a session keeps
about itself: an effective change of chat mode, or a release of the session's held estimates
([ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §6;
[contract](../contracts/agent-session-spec.md#record-rows--adr-0148-6): who writes one, what it means, and that it is never
drawn, never sent to a model and dropped by an export). It is a `role = 'system'` row with empty content whose typed
`SessionMessage.record` field (`SessionRecordSchema` in `@relavium/shared`) is stored in four nullable columns of
`session_messages`, so the columns are the table's own and no new table exists:

| Column | Type | Rule |
|---|---|---|
| `record_kind` | text | `CHECK` in (`mode_change`, `cost_release`), written from the schema's own kind list; `NULL` on every other row |
| `record_from`, `record_to` | text | each `CHECK` in the four chat modes; present, and unequal, **iff** the kind is `mode_change`; `NULL` otherwise |
| `record_microcents` | integer | `CHECK` `typeof` integer and between `0` and `9007199254740991`; present **iff** the kind is `cost_release`; `NULL` otherwise |
| (shape) | — | `NULL` kind means every record column is `NULL`; a kind belongs only to a `role = 'system'` row that is not a compaction boundary or an interruption row and has empty `content_parts` (`NULL` or `'[]'`) |

The row carries no text, tool name, argument or result, and the strict session schema is unchanged for every other row.
The store reads a row's record columns through its explicit column list and refuses a row that violates the rules at its
boundary (a value the kind does not own, or record fields with no kind) as well as in the database; the row takes the
session's next `sequence_number`. An older binary's column list does not name the new columns, so it reads a record row as an
inert `system` row. Existing rows are `NULL`; there is no backfill.

**The migration is hand-written and additive**, for migration `0021`'s reasons: four `ALTER TABLE … ADD COLUMN` statements
whose five constraints are written as column constraints (SQLite accepts and tests them on `ADD COLUMN`; the shape check is
attached to `record_microcents`, the last added column, because it names every other), not a generated table rebuild, which
would drop the ADR-0104 triggers on `session_messages` and move the table's root page. A fresh database and an upgraded one
both come from the same file, so they carry identical constraints. The upgrade path is pinned by
`packages/db/src/migration-0023-upgrade.test.ts` and `migration-0023-shape-gaps.test.ts`.

#### Session content parts

`SessionMessage.content: SessionContentPart[]` is the canonical body in `content_parts`.
This strict session-only union retains text, signature-less reasoning and handle-only user media,
and replaces raw tool values with the following structural parts:

| Part | Required fields | Meaning |
|---|---|---|
| `tool_call` (assistant row) | `type`, `id`, `name`, `argsBytes` | Registry-resolved tool id, or fixed `unknown_tool`; UTF-8 bytes of the JSON arguments issued by the model. No arguments, signatures, provider ids or digests |
| `tool_result` (tool row) | `type`, `toolCallId`, `resultBytes`, `outcome` | Matching engine id; UTF-8 bytes of the bounded model-facing JSON result (0 when the result is absent), rather than the full host result or event summary; `ok` / `error` / `denied` / `cancelled` |
| `tool_result` optional `ask` | `status`, `items[]` (`header`; `question` on an answered item only; `selected?`, `other?`) | **The one tool whose result row keeps content** ([ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md)): an `ask_user` call that showed a card with outcome `ok` keeps what the person was asked and answered — one-line strings, 1–4 items, the person's own text masked and at most 500 code points. Its fields and bounds are in [built-in-tools.md](built-in-tools.md#ask-the-user--mvp-3d). `content_parts` is a JSON column, so this needs no migration |
| `session_instruction` | `version`, `instruction` | An instruction with positive personal origin, even when its text resembles an old worker delivery |
| `session_evidence` | `version`, `purpose`, `frames`, and `instruction` for an attachment | An automatic delivery or one instruction with selected reports |
| `session_derivative` | `version`, `purpose`, `scope`, `body` | An answer or summary that inherits restrictions |

These [version 1 parts](../../../packages/shared/src/session-origin.ts) are closed.
Each of one to eight frames binds a source, unique assignment, positive revision,
excerpt, clipping flag and scope. The scope uses an inert audience, live parent
reuse, local retention and an export rule. Assignment and audience use 32 lower
case hexadecimal digits each. Each excerpt and the combined attachment are
limited to 24,000 UTF-16 code units. All frames have the same audience.
A worker question cannot be an attachment. On a protected turn the
[session writer](../../../apps/cli/src/chat/persisted-origin.ts) omits the
entire `ask` record, including the answer, even after interruption. Either
half can quote protected material. The structural receipt survives.
The ordinary question and answer retention rule applies outside that scope.

An older reader rejects the new parts. Do not write with both versions at once.
Adoption compares the complete history inside the writer transaction.
[Session origin](../contracts/agent-session-spec.md#origin-of-delegated-messages)
defines what a later request, summary or export may use.

An optional result `media` array contains strict handle-only media metadata (`type`, `mimeType`,
`source`, optional `byteLength` / `durationMs`). It has no filename or transcript field. Sizes are
non-negative safe integers. Names have the admitted tool charset `[a-zA-Z0-9_-]`, at most 128
characters; the registry outcome, not syntax alone, establishes resolution. The completed-turn
producer derives these fields from actual registry outcomes. A recovered host error without its
own tool id retains the exact call name only after verifying registry membership; unresolved names
still use the fixed marker. A recovered policy denial remains
`denied`, while another recovered dispatch failure is `error`. An unrecovered failure has no
completed-turn transcript. Byte measurement preserves native JSON encoding, including string/key
escaping, and counts deeply nested plain JSON iteratively when native serialization exceeds the
call stack; structural metadata does not prevent correction of valid model JSON. Generic durable
run/event/IPC tool parts retain their existing shape. Every other tool's parts remain content-free:
no tool output, argument or digest is stored, whatever the tool returned.

The engine id is `session-tool:<effect-turn-key>:<slot>`, with canonical decimal safe integers,
a positive turn key and a non-negative whole-turn slot. No provider- or model-chosen string is part
of it. The key is separate from the reconstructed hard-turn-cap counter. The host allocates it in
one `BEGIN IMMEDIATE` transaction, advancing `effect_turn_high_water` before dispatch; errors,
aborts, crashes and missing transcript writes do not return a key. Exhaustion or an invalid persisted
mark fails closed. Reservation must own its outer commit: an already-open transaction is refused
with `transaction_active`, because a savepoint release cannot prevent an outer rollback from erasing
an issued key. Open-time initialization, under the migration lock, seeds legacy rows from all
historical terminal assistant rows (empty text counts; tool preambles do not), ignoring compaction,
and from the greatest retained session effect scope key before any cleanup. Subsequent journal
sweeps cannot lower it. Open-time discovery batches uninitialized sessions and inspects only those
with historical assistant or matching effect evidence; empty idle sessions remain zero without
per-session history reads or writes. An invalid legacy scope or historical assistant payload leaves
only its affected session uninitialized, with the original evidence intact. Opening the database and
initializing healthy sessions still succeeds; reserving an effect key for the affected session continues
to refuse with `history_invalid`. No inferred floor, deleted evidence or reused identity repairs that
corruption. Before deleting captured committed rows for an existing session, the sweep repeats the
same initialization **inside its deletion transaction**. Invalid history refuses the sweep and preserves
all rows; a trustworthy floor commits atomically with all deletion chunks. Rollback cannot consume
evidence without retaining its floor. Row-less orphan privacy erasure remains available because those
scopes cannot be resumed or allocated. Other initialization faults still fail the operation. Allocation
repeats initialization for a new session whose mark is still zero.
The required engine host allocator is late-bound by each interactive persister. The engine caches
one key for idle `!` commands and the next model turn, consuming it on every model-turn exit.
Commands use disjoint negative slots and engine ids `session-command:<key>:<ordinal>`; model
calls use non-negative slots across all tool rounds. Per-call ids reach `run_effects.attempt_json`
and the structural transcript unchanged; provider ids remain within the live protocol.

The fresh-only `reserveOneShotEffectTurnKey` owns an outer `BEGIN IMMEDIATE` and commits
an already-tombstoned, minimal identity row with high-water 1 for `agent run`. It stores no
snapshot, context content, prompt or transcript. Existing live/tombstoned ids and row-less effect
scope collisions are refused. The tombstone stays absent from listing, resume and export and is
retained after teardown; normal allocation still refuses missing/deleted sessions.

All supplied scalar metadata is validated on write and read: `content` equals the canonical text
parts joined with two newlines; `tool_calls` equals the canonical structural call array; `name`
matches a single call; `tool_call_id` matches a single result; `finish_reason` belongs to the fixed
stop-reason vocabulary on an assistant row. Absent projections are NULL. Unknown metadata/part
fields, raw tool values and malformed JSON are refused, never stripped. Boundary errors carry fixed
codes rather than raw JSON/parser/unknown-property diagnostics. Consistent legacy scalar metadata
remains readable without rewriting it; a mismatch refuses the affected session rather than relaxing
the structural boundary. Money attribution remains solely
in [`session_costs`](#session_costs).

> A `secret`-typed value is never persisted into `session_messages` — per
> [ADR-0029](../../decisions/0029-tool-policy-hardening.md) secrets are rejected from prompt/tool text
> at parse, so they never reach a message body. The user's own conversational content is stored here
> and is protected at rest by `history.db`'s SQLCipher encryption on the desktop, and by `0600`/`0700`
> OS file permissions on the CLI ([ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)).

> **Cross-host access (CLI / VS Code) and the at-rest divergence.** The same `history.db` path is
> opened by the non-Tauri hosts: the **CLI** uses the `better-sqlite3` path
> ([ADR-0021](../../decisions/0021-node-sqlite-driver-better-sqlite3.md), re-affirmed under the `>=22` floor by [ADR-0067](../../decisions/0067-node-supported-floor-22-reaffirm-better-sqlite3.md)); the **VS Code extension host**
> uses a **wasm SQLite** build (no native module — respects
> [ADR-0003](../../decisions/0003-pure-ts-engine-not-langgraph-python.md)'s no-arbitrary-native-modules
> constraint). **At-rest encryption is per-surface and not yet unified:** the desktop opens the file with
> SQLCipher, but the **CLI opens it unencrypted** (no passphrase), guarded by `0600`/`0700` OS permissions
> ([ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)). A standard `better-sqlite3` build
> cannot open a SQLCipher file (nor vice-versa), so the desktop (SQLCipher) and the CLI (unencrypted)
> **cannot share one file at `~/.relavium/history.db`**. In Phase 2 there is **no live collision** — the
> desktop does not exist yet (Phase 3) and the CLI is the sole writer. **Cross-surface session/run resume
> across the desktop and CLI is therefore a named Phase-3 follow-on**
> ([ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)): the desktop phase reconciles the
> shared-path posture (a uniformly-unencrypted shared store, per-surface separate files, or a CLI/Node
> SQLCipher-capable build). Until then there is **no** cross-surface shared session/run store.

### Media tables (1.AF)

These two tables are the **media retention/GC store** ([ADR-0042](../../decisions/0042-engine-media-storage-substrate-mediastore-deinline-retention.md)) — the **first persisted, mutable state outside the [ADR-0003](../../decisions/0003-pure-ts-engine-not-langgraph-python.md) derived-from-`run_events` model** (a retention store, NOT a checkpoint store). The byte blobs themselves live in a host content-addressed store (a filesystem CAS on CLI/VS Code, the Rust CAS on desktop — [ADR-0032](../../decisions/0032-desktop-rust-media-de-inline-amends-0018.md)), **not** in the database; these tables track existence, metadata, references (the refcount), and the `read_media` authz scope-set. The content-addressed `media://sha256-<64hex>` handle **is** the integrity hash — there is no separate checksum column. *(At P1+P2 the schema is landed but the row-writer / refcount / sweep wiring is not — P3/P4, D10/D11 — so these tables ship empty.)*

#### `media_objects`

One row per distinct stored media blob, keyed by its content-address handle.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `handle` | TEXT | NOT NULL **UNIQUE** — the `media://sha256-<64hex>` content-address. A UNIQUE **constraint** (not merely an index) so the `media_references` Postgres FK can target it ([ADR-0005](../../decisions/0005-sqlite-drizzle-local-postgres-cloud.md) parity) |
| `mime_type` | TEXT | NOT NULL |
| `modality` | TEXT | NOT NULL — CHECK in (`image`, `audio`, `video`, `document`) (the `@relavium/shared` `MEDIA_MODALITIES` set) |
| `byte_length` | INTEGER | NOT NULL — what a `read_media` `Range` request is bounded against (host-populated; never a client-supplied size) |
| `duration_ms` | INTEGER | NULL — audio/video only |
| `last_referenced_at` | INTEGER | NOT NULL — epoch-ms; the grace-window basis for GC |
| `deleted_at` | INTEGER | NULL — soft-delete (the table convention); set by GC byte-reclamation |
| `created_at` | INTEGER | NOT NULL |

```sql
CREATE UNIQUE INDEX media_objects_handle_unique ON media_objects (handle);
CREATE INDEX idx_media_objects_gc ON media_objects (last_referenced_at) WHERE deleted_at IS NULL;
```

#### `media_references`

The **per-distinct-reference junction** the refcount derives from, and the persistence home of the `read_media` scope-set authz. Cascades from `media_objects`.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY (UUID) |
| `handle` | TEXT | NOT NULL REFERENCES `media_objects(handle)` ON DELETE CASCADE |
| `scope_kind` | TEXT | NOT NULL — CHECK in (`run`, `node`, `session`, `workspace`) (the `MEDIA_SCOPE_KINDS` superset) |
| `scope_id` | TEXT | NOT NULL |
| `created_at` | INTEGER | NOT NULL |

```sql
CREATE UNIQUE INDEX idx_media_references_unique ON media_references (handle, scope_kind, scope_id);
CREATE INDEX idx_media_references_scope  ON media_references (scope_kind, scope_id);
CREATE INDEX idx_media_references_handle ON media_references (handle);
```

#### Media metadata admission

[ADR-0106](../../decisions/0106-media-publication-requires-bounded-verified-bytes.md) separates
mandatory pre-publication metadata admission from post-ACK best-effort reference retention.
`MediaReferenceStore.admitProducedMedia(batch)` synchronously owns and validates every descriptor
before deduplicating or entering SQLite. `recordObject` uses the same singleton-batch path.
One `BEGIN IMMEDIATE`, with the [existing busy retry](#concurrency--transaction-behavior), checks
and writes the entire batch. Its timestamp is captured once and remains stable across retries.
Statements use the transaction handle. There is no schema migration or second descriptor DTO.

For a given handle, canonical MIME, modality and actual nonnegative safe byte count are immutable,
including on soft-deleted rows. The supported lexical aliases share canonical identity; alias
normalization cannot relabel an incompatible format. Optional duration is a positive safe integer
on audio/video only. Unknown duration may be enriched, equal known duration is idempotent,
absence preserves known evidence, and conflicting known duration refuses. Compatible admission
refreshes `last_referenced_at` and clears `deleted_at`; conflict changes neither.

A conflict in the final item rolls back earlier insertion, enrichment, resurrection and cursor
refresh in that batch. Admission adds **no** `media_references` rows or read grants. The engine
awaits it before state/`save_to` and before durable append. Append failure may leave compatible,
unreferenced object metadata for ordinary grace GC. After ACK, `recordRunMedia` and `reclaimRun`
retain their existing best-effort lifetime semantics; their failures cannot revoke publication.
Byte/format verification and exact host shapes live in the
[media publication contract](llm-provider-seam.md#bounded-verified-media-publication-adr-0106).

> **Refcount ↔ authz keying — one junction, two roles ([ADR-0042](../../decisions/0042-engine-media-storage-substrate-mediastore-deinline-retention.md) §3 / [ADR-0044](../../decisions/0044-media-access-governance-read-media-save-to-cost.md)).** A handle's refcount is its **row count** here. `scope_kind` is a deliberate **superset**: `run` / `node` references are lifetime/refcount entries ONLY (the terminal-state sweep reclaims a run's `run` rows when it reaches `run:completed|failed|cancelled`), while `session` / (reserved) `workspace` are ALSO the `read_media` authz `Scope` kinds — `read_media` authz consults **only** the `session`/`workspace` rows, so a `run`/`node` reference **never grants read**. A handle may carry both a `run` reference (lifetime) and a `session` reference (authz); the terminal sweep removing the run row leaves the handle alive while a session row remains.

> **Retention / GC ([ADR-0042](../../decisions/0042-engine-media-storage-substrate-mediastore-deinline-retention.md) §4).** A handle whose reference count reaches zero enters a **grace window** (default **7 days**, measured from `last_referenced_at`); refcount-GC reclaims the bytes and sets `deleted_at` only after it elapses. GC ownership is the host's (Rust on desktop / filesystem on CLI/VS Code).

## Proposed approval-decision and active-context tables — MVP-5

The prompt-cache counters and approval decisions are implemented on `development`. Active context and reviewer
outcomes follow their owning units.

| Addition | Decision | Build |
|----------|----------|-------|
| two columns on `session_costs` | [ADR-0150 (prompt caching is a seam hint with measured accounting)](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md) | [unit 1](../../roadmap/phases/mvp-5/unit-1-request-foundation.md) |
| table `approval_decisions` | [ADR-0154 (the policy of asking in auto: command classes, a session grant for a kind, typed git inspection and a decision record)](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) | [unit 2](../../roadmap/phases/mvp-5/unit-2-auto-flow.md) |
| table `session_active_context` | [ADR-0152 (skills are a catalog the model and the user can open)](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md) | [unit 5](../../roadmap/phases/mvp-5/unit-5-skills-and-rules.md) |
| one nullable column `reviewer` on `approval_decisions`, and the scope value `reviewer_pass`: **created with the table** (no second migration, no rebuild) | [ADR-0158 (a second model may approve what auto would ask and can never refuse or grant)](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) | created by [unit 2](../../roadmap/phases/mvp-5/unit-2-auto-flow.md), written by [unit 9](../../roadmap/phases/mvp-5/unit-9-reviewer.md) |

The cache counters and approval decisions are in `packages/db/src/schema.ts` as of migrations `0024` and `0025`.
The DDL blocks below describe the **shape** each
unit implements, not the generated migration (drizzle-kit writes that). Vocabularies are closed lists written from the code's
own constants, as the tables above do. Where this page picks a value the proposed design leaves open, it says
*(proposed — OD-D…)* and the unit's design review confirms it.

### What is stored, and what is deliberately not

Every durable fact added here is **content-free**: a closed vocabulary, an integer, a time in epoch milliseconds, a count, a relative path
or a hash — never a prompt, a note, an instruction, a skill body, a command line, a file's bytes, a URL or a user's own
words. That is [ADR-0095](../../decisions/0095-what-an-agent-session-remembers-across-turns.md)'s invariants 1 and 2 (no tool
content at rest; nothing model- or server-chosen in a stored part) applied to the new tables, on the footing of
[ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md) (on the CLI `history.db` is unencrypted and guarded by
`0600`/`0700` permissions, so it holds nothing the operator would not leave on disk).

The following are **not in the database**, by design. They are files under `~/.relavium/`, outside the model's filesystem
authority, with their own lifecycle:

| Content | Where it lives | Owned by |
|---------|----------------|----------|
| Notes (project and global) | `notes-v1/` | [ADR-0153 (Relavium keeps project and global notes)](../../decisions/0153-relavium-keeps-project-and-global-notes.md) |
| The instruction-consent ledger and the approved baseline copies | `instruction-consent.ndjson`, `instruction-baselines-v1/` | [ADR-0151 (repository instruction files are consented by content and labelled as data)](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md) |
| Skill and rule bodies | read from the repository or home on demand; never copied | ADR-0152 |
| Undo pre-images (file bytes before an agent's file operation) | `undo-v1/<sessionId>/` | [ADR-0155 (file changes are snapshotted and can be undone)](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) |

Their raw text never enters `history.db`, the frozen `agent_snapshot`, or the session export of
[ADR-0026](../../decisions/0026-session-export-to-workflow.md). A notes store outlives sessions, a consent ledger is
revocable, and an undo store is garbage-collected by age and size, so none of them fits a table whose rows live and die with
a session. The two new session events (`session:context_loaded`, `session:undo_applied`) carry counts only and are not
written to any table (the persister's no-op list).

### `approval_decisions`

One row per **governed approval decision** the chat host takes: what class of action, in which mode, answered how, and how
long the person took. It is the only durable decision record: `agent:approval_requested` is a request event the persister
drops, and no decision event exists (the reasons are in
[ADR-0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §7). A read that never
reaches the approval hook (class C0) is not a row, which makes the denominator "governed decisions". It is a measurement
aid, not an audit log: a process running as the same operating-system user can edit it, and the cap forgets. Local only; no
Postgres counterpart is designed.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | INTEGER | PRIMARY KEY, monotonic (AUTOINCREMENT is the baseline *(unit 2 confirms)*); it is also the retention key |
| `session_id` | TEXT | NOT NULL REFERENCES `agent_sessions(id)` ON DELETE CASCADE, like the neighbouring session tables |
| `turn_index` | INTEGER | NOT NULL — the session's completed-turn count at the decision (`!` commands included); safe non-negative integer (`typeof` check, `0..9007199254740991`) |
| `created_at` | INTEGER | NOT NULL — epoch ms |
| `action_class` | TEXT | NOT NULL — `CHECK` in (`fs_write`, `process`, `egress`, `os`): the list `TOOL_ACTION_CLASSES` in `@relavium/shared` |
| `tool_label` | TEXT | NOT NULL — **no `CHECK`**. The closed set is `BUILTIN_TOOL_IDS` plus the fixed marker `other_tool` (the same `receiptLabel` classification the ADR-0128 receipts use); an MCP or plugin tool, whose name a server or an author chose, is stored as `other_tool` and its name is discarded. There is no `CHECK` over the list (and none on its length), so adding a built-in never needs a table rebuild; the store validates the label at its boundary (1 to 64 characters, a member of the set) |
| `mode` | TEXT | NOT NULL — `CHECK` in (`ask`, `plan`, `accept-edits`, `auto`): the mode in force after the no-approver degrade |
| `command_class` | TEXT | NULL — `CHECK` null or in (`C0`, `C1`, `F`, `C2`, `C3`). The class the host's classifier assigned to a command; never a label the model supplied. `CHECK` that it is null unless `action_class = 'process'`; the store requires it for a `process` row |
| `scope` | TEXT | NOT NULL — `CHECK` in (`once`, `session`, `kind`, `remember`, `tool_always`, `auto_pass`, `reviewer_pass`): the basis of the decision (`reviewer_pass` is created here and written only by unit 9). A rejection is `once` (it grants nothing) |
| `answer` | TEXT | NOT NULL — `CHECK` in (`approve`, `reject`) |
| `denial_class` | TEXT | NULL — `CHECK` null or in (`user`, `mode`, `unavailable`): the three classes of [ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md). Cross-column `CHECK`: present **iff** `answer = 'reject'` |
| `latency_ms` | INTEGER | NULL — milliseconds from card shown to answered; **`NULL` when no card was shown** (a mode's own rule, a headless refusal), which is what makes a card countable; otherwise a safe non-negative integer |
| `reviewer` | TEXT | NULL — **created with the table by unit 2's migration** (nothing writes it until unit 9). `CHECK` null or in (`approve`, `abstain`, `timeout`, `error`, `shadow_approve`, `shadow_abstain`): the outcome of the optional reviewer for this decision; null when it was not consulted. Cross-column validity (store boundary, not `CHECK`): non-null only when `action_class = 'process'`, a process command class of any value and `mode = 'auto'`; `reviewer = 'approve'` iff `scope = 'reviewer_pass'`; no `denial_class` on a `reviewer_pass` row. Never a prompt, reasoning text or command text |

```sql
CREATE INDEX idx_approval_decisions_session ON approval_decisions (session_id, id DESC);
```

The index serves "the latest decisions of this session" (the `/permissions` Recent decisions list, newest first, 20
shown). `id` order is the order of decisions, so the retention prune needs no second index.

**Vocabulary meanings** (the cross-column validity is enforced at the store boundary, not by `CHECK`, so a list can grow
without a table rebuild):

| `scope` | Meaning | Applies to |
|---------|---------|-----------|
| `once` | one call, one answer; also the scope of every `reject` | any class |
| `session` | an exact-argv approval kept for the session | `process` |
| `kind` | a session grant for a *kind* of command (the verify kind) | `process`, `command_class = 'C1'` |
| `remember` | a project-remembered command grant (*no writer after unit 9 if the maintainer retires Remember, OD-U9-38; old rows stay readable*) | `process` |
| `tool_always` | a tool-level always grant (`Ctrl+G` on the tool), withdrawable from `/permissions` | any class |
| `auto_pass` | approved by a rule of the mode (or of OS confinement) with no card shown | any class; the `mode` column says which rule |
| `reviewer_pass` | *(written by unit 9)* approved by the reviewer with no card shown; not remembered, creates no grant | `process`, `mode = 'auto'`, `reviewer = 'approve'`; any command class with a reviewable hard stop ([ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md), Accepted 2026-12-03) |

`command_class` meanings (C0 free, C1 session-grantable verify, F file-structure command shown but still asked, C2 default,
C3 carrier, network, privilege, destructive or install) are owned by ADR-0154 and
[command-permissions.md](../cli/command-permissions.md); this page stores the letter and nothing else.

**Write rule** (owned by ADR-0154 §7). The row is written from inside `confirmFor`, the one choke point every governed
dispatch passes, after the decision is fixed and before it returns to the registry, by a required decision-log port. The
write is best effort and never changes the outcome; a failure is counted and told once per session in `/permissions`. A call
cancelled before an answer is not recorded. A committed Remember surviving cancellation is recorded. An `Esc` at the
card is recorded as a user rejection. A repeated refusal of an identical call within the same turn
(the "repeat" text of ADR-0117) reuses the original decision (OD-D2).

**Retention: at most 5,000 rows per database, oldest first.** The prune runs at session start and on every 100th insert, so
the table can reach 5,100 rows before it is cut back. The cut is one statement, for example
`DELETE FROM approval_decisions WHERE id <= (SELECT id FROM approval_decisions ORDER BY id DESC LIMIT 1 OFFSET 5000)`.
A physical delete of a session cascades its rows; a soft-deleted session (`deleted_at` set) keeps them until the prune.

**Why unit 9 adds no migration (OD-D6 and OD-U9-6, accepted with ADR-0154 on 2026-11-30).** Unit 2's migration creates `approval_decisions` **with** the nullable `reviewer` column and with `reviewer_pass` already in the `scope` check. SQLite cannot alter a `CHECK`, so widening the check later would rebuild the table (copy, drop, rename); carrying both from the start avoids that rebuild at the price of a nullable column and an enumerated scope that have no U2 producer. Their use starts after ADR-0158 is accepted and U9 lands. Unit 9 therefore changes the table's writer and reader and adds no DDL; the upgrade test of unit 2 asserts the column and the scope value exist from the first migration.

**Reads.** `/permissions` reads the newest 20 rows of the current session (a reviewer outcome, where there is one, reads as a word beside the basis). A contributor reads the table with plain queries
on their own database to measure how often cards appear, how they are answered and how long they wait, before any class is
widened (ADR-0154 §10). Nothing in this table is exported, sent anywhere, copied into `agent_snapshot`, read by any model-facing
path or counted as telemetry.

### `session_active_context`

Migration `0026` adds content-free rows for the session's skills, scoped rules and nested instructions.
The [Skills reference](../cli/skills.md#6-the-active-set) owns activation and projection behavior.

| Column | Type | Constraints |
|--------|------|-------------|
| `session_id` | TEXT | NOT NULL REFERENCES `agent_sessions(id)` ON DELETE CASCADE |
| `kind` | TEXT | NOT NULL, one of `skill`, `rule`, `nested_instruction` |
| `rel_path` | TEXT | NOT NULL, length 1–1024. The checked consent ledger path, relative to the work root or `~/` for an operator skill; a built-in uses the pseudo path `relavium://skills/<name>/SKILL.md` (ADR-0205) |
| `root_key` | TEXT | NOT NULL, 64 lowercase hexadecimal digits. The bound work root, operator scope, or the product root for a built-in (ADR-0205) |
| `sha256` | TEXT | NOT NULL, 64 lowercase hexadecimal digits. Digest of the checked source bytes |
| `real_digest` | TEXT | NOT NULL, 64 lowercase hexadecimal digits. Digest of the checked filesystem route |
| `state` | TEXT | NOT NULL, `active` or `suppressed`. Suppression is valid for `rule` rows |
| `activated_seq` | INTEGER | NOT NULL, non-negative safe integer. The transcript sequence at activation |
| `activated_ordinal` | INTEGER | NOT NULL, non-negative safe integer. The order inside the activation transaction |

The primary key is `(session_id, kind, rel_path)`. `idx_session_active_context_order` indexes
`(session_id, activated_seq, activated_ordinal)`. The store retains up to 32 active items, including
at most 16 scoped rules. The checked name limit also bounds persisted rule suppressions per session.
The repository compares the prior set inside the write transaction. A concurrent stale update fails
with a fixed error and the transaction rolls back.

A completed turn applies its context changes in the same `writeTurn` transaction as the transcript.
Idle operator actions use a separate owned transaction. A stopped rule remains suppressed after resume
and reseat until explicit restoration or a new session. The host revalidates checked routes, hashes and
current consent when it restores or reloads active items. Request capture uses the held, verified
projection. The rows carry no descriptions, file text, arguments or provider output.

### `session_costs` — two additive columns

Migration 0024 implements the [session cost columns](#session_costs) in unit 1.

### Migration numbers and the generation flow

1. **Number rule.** Generate each unit's next migration after the highest committed entry in the [Drizzle journal](../../../packages/db/drizzle/meta/_journal.json) with `db:generate`. Even units landing together have separate migrations. Allocate numbers at generation time.
2. **Ordering.** Drizzle's snapshots form one linear chain (`meta/NNNN_snapshot.json` with the journal) and a migration
   that has been applied is immutable. The unit that lands second therefore rebases `schema.ts` on the first, runs
   `db:generate` again and takes the next number; it never renumbers a published file.
3. **Flow.** Edit `packages/db/src/schema.ts` → `pnpm --filter @relavium/db db:generate` (runs
   `tools/db-sync/generate.mjs`) → commit the generated SQL, snapshot and journal → `pnpm db:sync-check` (regenerates and
   fails if anything under `packages/db/drizzle` changes; it is part of `pnpm run ci`) → update this page → add
   `migration-NNNN-upgrade.test.ts` → mirror the generated migration into the CLI through its existing build path.
4. **Upgrade test.** The test opens a database at the previous migration, adds legacy rows, applies the new migration and
   checks the rows, the ADR-0104 triggers and the constraints, then opens it with an older writer that omits the new
   columns followed by a new reader.
5. **`session_messages` is not touched.** Its closed `record_kind` check (`mode_change`, `cost_release`) is not widened: a
   widening would need the table rebuild that migration `0023` avoided because it drops the ADR-0104 triggers and moves the
   root page. New durable facts take new tables, as above.

### Open decisions of this section

| Id | Question | State |
|----|----------|-------|
| OD-D2 | A refusal that repeats an identical call within a turn (the "repeat" text of ADR-0117) writes no `approval_decisions` row | accepted for U2: reuse the original refusal record |
| OD-D4 | The stored form of `rel_path`: a leading `~/` means home-relative (a global skill), anything else is work-root-relative | proposed as written in the table |
| OD-D5 | What a rolled-back turn leaves in `session_active_context` | **closed**: the row is written in the activating turn's own transaction, so a rolled-back turn leaves none (the session spec's OD-SES5 says the same) |
| OD-D6 | Whether unit 9 needs a migration for the `reviewer` column | **resolved** 2026-11-29: unit 2's migration creates the column and the `reviewer_pass` scope value, so unit 9 adds none |
| OD-S1 | The active-set cap of 32 items | defined in the open-decisions list of ADR-0152 |

## Common query patterns

| Pattern | Where it's used | Index relied on |
|---------|-----------------|-----------------|
| Replay a run's event stream in order | Run-detail log drawer | `idx_run_events_run_seq` |
| Resume a paused run from its last checkpoint | Human-gate resume | `idx_step_exec_run`, `idx_run_events_run_seq` |
| Cost analytics grouped by workflow/model | Cost tracking screen | `idx_runs_cost`, `idx_step_exec_cost` |
| List workflows with their last-run status | Workflows list screen | `idx_workflows_active` + a `ROW_NUMBER()` subquery (SQLite has no `DISTINCT ON`) |
| Page the run history, newest first, optionally one project's | Home History browser | `idx_runs_created`, `idx_runs_project_created` |
| Tail a run's events after a cursor | Home Active tab, `logs --follow` | `idx_run_events_run_seq` |

> Postgres `DISTINCT ON (workflow_id)` for "latest run per workflow" is **not** supported in SQLite. Use `ROW_NUMBER() OVER (PARTITION BY workflow_id ORDER BY created_at DESC)` instead — it works identically in both engines, easing the Phase-2 port.

## Concurrency & transaction behavior

The Node factory `createClient(path, captureClose?)` can hand its idempotent native
close capability to the original host synchronously, immediately after the SQLite
constructor and before PRAGMAs or Drizzle setup. CLI openers forward this optional
handoff before hardening, migrations or store construction can fail. A setup
failure attempts native release and preserves its primary cause. If release also
fails, both causes survive in an `AggregateError`; the escaping open failure does
not inherit operational storage provenance. A returned handle, swallowed cleanup
error or elapsed shutdown budget is not evidence of native release. CLI ownership
and refusal projection follow the [CLI lifecycle contract](../cli/commands.md#management-ownership-implementation-checkpoint).

A file-backed migration waits up to ten seconds for an exclusive transaction
on the separate lock database. If acquisition is still busy, the waiter
releases its connection and stops before running any migrations. Retry after
the other process finishes. A busy auxiliary database also stops the opener.
Only non-contention failures opening or acquiring the auxiliary lock
retain the run-then-reconcile fallback. In-memory databases skip the lock.
See [ADR-0270](../../decisions/0270-refuse-contended-migration-after-timeout.md).

`runMigrations(db, { dbPath, captureClose? })` forwards the separate migration-lock
connection's idempotent native close immediately after its constructor and before
its PRAGMA or lock acquisition. The CLI opener transfers one composite close to
its original owner before main-connection setup, adds each auxiliary capability
to that same composite, and returns the same capability. It attempts independent
releases even if another fails, removes only successfully released capabilities,
and retains failed releases for the original owner's cleanup. A lock-close
failure preserves any migration failure alongside it and never acquires
operational SQLite provenance, even if the native error is storage-shaped.

`history.db` is a **single shared file** two concurrent `relavium` processes may write at once — e.g. a `run` persisting events while a `chat` refreshes the live model catalog ([ADR-0064](../../decisions/0064-live-model-catalog.md) §5). The Node/CLI path (`better-sqlite3`, [ADR-0021](../../decisions/0021-node-sqlite-driver-better-sqlite3.md), re-affirmed by [ADR-0067](../../decisions/0067-node-supported-floor-22-reaffirm-better-sqlite3.md)) hardens this at the connection and the transaction level; this is the one canonical home for the policy that `packages/db/src/retry.ts` and the store doc-comments cite.

- **Existing registry and title writers** use `secure_delete = ON`
  like the ordinary client. They retain the zero lock wait and
  `synchronous = FULL` policy. Deleted cells can remain in WAL frames
  until checkpointing. History removal itself preserves the records.
- **Connection PRAGMAs** ([`client.ts`](../../../packages/db/src/client.ts)): `journal_mode = WAL` (readers never block the single writer, and vice-versa), `busy_timeout = 5000` (SQLite's built-in busy handler waits up to 5 s for a contended lock before returning `SQLITE_BUSY`), `synchronous = NORMAL` (the recommended durability/throughput trade-off under WAL), and `foreign_keys = ON`.
- **Write transactions use `BEGIN IMMEDIATE`**, never drizzle's `DEFERRED` default. A DEFERRED transaction that reads before it writes takes a read lock first and must *upgrade* to a write lock on the first write — if another connection committed in between, that upgrade fails immediately with `SQLITE_BUSY` (`SQLITE_BUSY_SNAPSHOT`), which `busy_timeout` does **not** cover. `BEGIN IMMEDIATE` takes the write lock up front, so the upgrade race cannot occur. Applied to every multi-statement writer: `persistEvent` (run history), the model-catalog `replaceProviderModels` (bulk live-upsert) and `upsert` (per-model pricing), the provider `upsert` read-then-write, the pin store's `pinItem` (the 50-row cap is checked inside it), and the media-reference GC writes (`addReference`, `removeRunReferences`, `reclaimExpired`). It applies only to the OUTERMOST `BEGIN` — a store method called inside another transaction is demoted to a `SAVEPOINT` and the IMMEDIATE behavior is ignored, so a future batch-in-one-transaction caller must itself open `BEGIN IMMEDIATE`.
- **The bounded retry** (`packages/db/src/retry.ts`, `withBusyRetry` / `withBusyRetryAsync`) wraps those write transactions and retries only `SQLITE_BUSY` / `SQLITE_LOCKED` / `SQLITE_BUSY_SNAPSHOT` / `SQLITE_BUSY_RECOVERY` up to a bounded attempt budget (default 5) with a **deterministic** linear backoff — **no jitter**, never `Math.random`, per the no-jitter/deterministic-replay convention of [ADR-0040](../../decisions/0040-node-retry-budget-above-the-chain.md). `better-sqlite3` reports the **extended** result code, so the stale-DEFERRED upgrade failure arrives as the distinct string `SQLITE_BUSY_SNAPSHOT`, not as a `SQLITE_BUSY` prefix — matched exactly, so an unrelated future `SQLITE_BUSY_*` code is not swept into the set. It is **fail-loud**: on an exhausted budget (or any non-lock fault) it rethrows the original error and never silently drops a write, preserving [ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)'s durability-first `persistEvent` posture. A retried transaction rolls back with no partial write and re-runs the whole (idempotent) body. Because each attempt's `BEGIN IMMEDIATE` can itself wait up to `busy_timeout` (5 s) for the lock, the compounded worst case under sustained contention is ~25 s (5 attempts × 5 s + the sub-300 ms backoffs) of blocking before the fail-loud rethrow — a deliberate durability-over-latency trade on a path that only stalls under pathological multi-writer contention.
- **Two retry twins, one policy.** `withBusyRetry` is synchronous, because the driver is. `withBusyRetryAsync` is the twin for the one call site whose caller is genuinely async today — `persistEvent` (run history) — where the backoff **yields the event loop** rather than parking the thread on `Atomics.wait`. Both share the retryable-code set, the attempt budget, the linear schedule and the fail-loud exhaustion; only the sleep differs. Read the scope precisely: this removes the **sub-300 ms** term of the ~25 s worst case above, not the dominant one — for `SQLITE_BUSY`/`SQLITE_LOCKED`, the codes that actually fire, each attempt still blocks inside the synchronous driver for up to `busy_timeout` (~5.2 s measured). `SQLITE_BUSY_SNAPSHOT` returns *immediately*, so for that code the backoff is the whole cost; it cannot reach a synchronous call site today because every one of them is `IMMEDIATE`, single-statement, or read-only. The remaining store methods stay synchronous deliberately: converting them would change five port interfaces and ripple through every CLI consumer without making a single write non-blocking. The async twin's `await` between attempts is an **observable yield**, so a sibling writer may commit during the backoff — the outcome the backoff exists to allow — which makes the "`fn` must be one self-contained, re-runnable transaction" requirement load-bearing rather than incidental.
- **Single-statement writes** (e.g. `appendMessage`, `setKeychainRef`) go straight for the write lock and need no explicit transaction — `BEGIN IMMEDIATE` would buy nothing, since a lone INSERT/UPDATE takes the write lock directly and cannot hit a read→write upgrade race. They still use `withBusyRetry` where failure is user-visible data loss. **ADR-0104 exception:** session creation/update/message append now perform entry classification and final revision acknowledgement as well, so these formerly single-statement operations use the [session usage outer transaction](#session-usage-coverage-foundations--adr-0104).
- **Reads that must be consistent across statements** use a read transaction: `sessionStore.loadFull` reads the session row and its transcript inside one deferred transaction so **both reads observe a single consistent DB snapshot** (never a two-`SELECT` straddle across a concurrent commit). This now composes with **turn atomicity** on the write side: `sessionStore.writeTurn` appends a turn's messages and flushes the session row in ONE `BEGIN IMMEDIATE` transaction (#228), so a snapshot can no longer observe messages ahead of their totals, and a failed write leaves neither a half-written turn nor an unanswered `user` row that resume cannot roll back. This discharges the per-turn-transaction follow-up this section previously tracked.
- **The durable append is compare-and-append** ([ADR-0078](../../decisions/0078-ordered-durable-append-and-the-terminal-outbox.md) §2). `persistEvent` takes an optional `DurableWriteContext` carrying `expectedLastSequenceNumber` — the sequence the caller last *asked* to append, not the last it saw succeed. When present, the store reads `max(run_events.seq)` for that run **inside the same `BEGIN IMMEDIATE` transaction, through the transaction handle**, and refuses the append with a typed `AppendConflictError` when the two differ. `UNIQUE(run_id, seq)` bars a duplicate and says nothing about order or holes; this is what makes the committed log a *prefix* of what was asked rather than merely a set. Three properties are deliberate: the read is `max(seq)` rather than a denormalized `runs.last_event_seq` column, so there is no migration and no second source of truth that can drift from the rows; the check runs **before** the derived `runs`/`step_executions`/`run_costs` writes, so a refusal leaves nothing behind; and `AppendConflictError` is **not** in the retryable-code set above — a conflict is a stale belief, not lock contention, and retrying it five times would waste five transactions and report the wrong cause. The engine exempts the run TERMINAL from the guard, because exactly-one-terminal ([ADR-0036](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md)) outranks it; a terminal the store will not take is ADR-0078 §4's outbox to own. **The exemption does not hold under an unproven re-take** ([ADR-0079's stale gate card amendment](../../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md#stale-gate-card-amendment--2026-11-22)): after a gate park hands the claim back and the process re-takes it, and until the store acknowledges a write under that claim, the terminal is guarded against the last sequence the process asked for at its park. In that window an `AppendConflictError` whose durable head differs from that head — on the terminal or on any other write — is ownership loss, not a store fault: no terminal, no outbox entry (the exception to the outbox rule above), the re-taken lease released by its exact fence. The first acknowledged write ends the window.
- **The same write is fenced by run ownership** ([ADR-0079](../../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md) §2). `DurableWriteContext` carries a second, **independent** claim beside `expectedLastSequenceNumber`: a `fence` of `{ ownerId, generation }`. When present, the store reads the run's `run_leases` row **inside the same `BEGIN IMMEDIATE` transaction, through the transaction handle** — outside it, the read and the write would be two statements another process could interleave, which is the exact race the check exists to close — and refuses with a typed `LeaseFencedError` when the owner or generation differs, **or when the row is absent**: a writer that cannot prove ownership fails closed. It is checked *after* the append guard, because a stale belief about the log is the more specific diagnosis when a writer has both problems. The two fields are independent because the run TERMINAL carries the fence *without* the append guard — exempt from one, not the other — outside the unproven re-take window above, where it carries both. An **absent** `fence` is a pass rather than a refusal: a caller holding no ownership claim has nothing stale to catch. Like `AppendConflictError`, `LeaseFencedError` is **not** in the retryable set — a stale fence is an expected refusal, not lock contention.
- **A log holds exactly one terminal, and the store refuses a second** ([ADR-0036](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md)'s exactly-one-terminal). When the event is `run:completed`, `run:failed` or `run:cancelled`, `persistEvent` looks for an existing terminal row for that run inside the same transaction, after the guard and the fence and before the derived writes, and refuses with a typed `RunAlreadyTerminalError` if one is there. It reads the event rows rather than `runs.status`, for the same no-second-source reason as `max(seq)`. Neither claim above can do this: outside an unproven re-take the engine exempts its terminal from the append guard, and a writer that never acquired a lease carries no fence. The case it guards is a `reconcile()` (which the CLI calls at `run`/`gate` start and on Home open) that settles a run in the moment between its durable `run:started` and its lease acquire, then releases its claim. Reconcile leaves a run younger than one lease TTL alone, so that takes a reconciler that claims it anyway — a development build without that rule, or a clock more than a TTL off, either way. The run's own acquire then succeeds, and its terminal would land behind the first. The refused terminal goes to ADR-0078 §4's outbox, the run reports exit `5`, and the next drain drops the entry because the run is no longer open. The in-memory reference store refuses the same way. It also refuses a duplicate `(runId, seq)` as SQLite's `UNIQUE(run_id, seq)` index does, with an untyped error like SQLite's constraint error, and checks it last — after the guard, the fence and the terminal refusal — as SQLite's insert is last; a write stale on two counts therefore reports the same refusal on both stores.
- **Cross-platform:** `BEGIN IMMEDIATE` + the retry behave identically on every OS. The `0600`/`0700` at-rest guard below is a documented Windows no-op, so the concurrency test lane gates POSIX-permission assertions off Windows only.

This realizes the concurrent-process write requirement recorded in the [ADR-0064](../../decisions/0064-live-model-catalog.md) §5 amendment note (2.5.I).

## Encryption at rest

At-rest encryption of `history.db` is **per-surface**:

- **Desktop:** opened with SQLCipher. The passphrase is derived from a stable machine secret (combined with the OS keychain entry) so the database opens on restart without prompting the user; see [keychain-and-secrets.md](../desktop/keychain-and-secrets.md).
- **CLI (Phase 2):** opened with `better-sqlite3` **unencrypted**, guarded by owner-only OS file permissions — `~/.relavium/` at `0700` and `history.db` (with its `-wal`/`-shm` sidecars) at `0600`, set with an explicit `chmod` (umask-independent, applied even to a pre-existing directory). On Windows, POSIX mode bits do not apply (`chmod` is a no-op); protection falls to the per-user `%USERPROFILE%` NTFS ACL. Relavium-managed provider keys stay in the OS keychain ([ADR-0006](../../decisions/0006-os-keychain-for-api-keys.md)) and a `secret`-typed input persists only as its `{ secret: true, ref }` placeholder ([ADR-0036](../../decisions/0036-run-loop-substrate-event-bus-and-execution-host.md)). This custody guarantee does not imply that the file contains no credentials or sensitive content. The retained-content limits follow [ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)'s note of 2026-09-14: tool-I/O redaction is shape-based and applied upstream to event copies, not by the bus; and user-injected content plus a committed tier-3 effect's bounded result are genuinely at rest (a run's until that run's terminal sweep). W7 Step 4, merged to `main` in PR #90 on 2026-10-10, implements [ADR-0098](../../decisions/0098-a-session-effect-row-holds-no-result-and-never-replays.md): session effect results are SQL NULL, legacy result values are cleared, and sessions never replay them. Rationale and the cross-surface Phase-3 follow-on: [ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md).


### Secrets at the write boundary

The history writer is **pass-through**: it does not re-mask opaque JSON or implement a runtime
content-secret detector. Protected input slots are already `{ secret: true, ref }` placeholders,
and tool event copies receive the upstream shape-based scrub. The package's secrets fixture
(`run-history-store.test.ts`) checks preservation of already-masked placeholders supplied to
the writer. It does not exercise upstream input masking or tool-event sanitization, or prove
that arbitrary user, model, tool or completed-output text contains no sensitive data.

The retained `run_events.payload_json`, step input/output/error JSON and workflow snapshots must
therefore be read with [the event security boundary](../contracts/sse-event-schema.md#security-credential-boundaries-and-sensitive-content)
and [ADR-0050's at-rest correction](../../decisions/0050-cli-history-db-at-rest-posture.md).
Raw provider credentials are not a history field, and declared secret inputs are recorded only
as masked slots; arbitrary retained content can nevertheless contain credentials or other
sensitive material. A future desktop/cloud writer inherits these upstream field protections,
not a promise that a pass-through writer performs universal content redaction.

### Historical output and error data

[ADR-0113](../../decisions/0113-secret-derived-context-keeps-provenance-at-public-sinks.md)'s
[current context projection](expression-sandbox-spec.md#secret-context-boundary) excludes newly
projected declared secret-input/context values from public text and expression scopes. It does
not scrub stored history, scan values, or certify historical resume/replay data as secret-free.
Previously persisted event, step and run outputs can contain secret-derived content, and
restored `run.outputs` can expose it again. Historical or arbitrary authored `SandboxError.detail`
is private potentially sensitive error text; never automatically render it as a public diagnostic.
Arbitrary literals/user/model/tool content are not declared-source taint merely because they
contain sensitive-looking values.

Before sharing history or recovering a run, review retained outputs and the workflow's downstream
consumers under this sensitivity limit. Current fixed denial diagnostics do not certify an older
record or sanitize replayed content. Existing effect/money recovery requirements remain in the
[effect journal](effect-journal.md) and [CLI recovery guidance](../cli/commands.md#exit-codes).

## Phase 2 (PostgreSQL) divergences

> The following applies only to **Phase 2 cloud execution**. None of it ships in Phase 1. See [../../architecture/cloud-phase-2.md](../../architecture/cloud-phase-2.md) for the cloud design.

Drizzle ORM is used for both engines, so table and column names are identical and only the driver changes. The notable divergences:

- **Types restored to native Postgres**: `TEXT` UUIDs → `UUID DEFAULT gen_random_uuid()`; JSON `TEXT` → `JSONB` (with GIN indexes on `tags`, `definition`); epoch `INTEGER` → `TIMESTAMPTZ`; micro-cent `INTEGER` → `NUMERIC(14,8)`; `CHECK`-string statuses → native enums.
- **Multi-tenancy**: an `org_id` column is added to every table with Postgres row-level security and team-level sharing permissions.
- **`run_events` partitioning**: the unbounded event log uses Postgres declarative `RANGE`-by-month partitioning (or a TimescaleDB hypertable) with `pg_cron` retention `DROP TABLE`. Local SQLite uses a single table without a scheduled expiry.
- **Concurrency**: Postgres MVCC supports many concurrent writers; SQLite's single-writer WAL lock is adequate locally but would bottleneck cloud-scale parallel runs.
- **Session usage revision protection (ADR-0104)**: PostgreSQL must implement the same entry-mismatch/sticky-taint/final-acknowledgement transition table with dialect-specific triggers and locking/migration tests before that persistence target is enabled. SQLite's migration-owned trigger DDL is not portable by driver substitution. This local W8 foundation implements/tests SQLite only; it claims no PostgreSQL implementation or tested parity.
- **Reintroduced tables**: `workflow_schedules` (cron/interval triggers) becomes functional in Phase 2; `*_versions` tables may return if portal-managed (non-git) versioning is needed.

### Managed-inference tables (Phase 2)

> These tables exist **only in the Phase-2 managed-inference gateway** and have **no SQLite/local counterpart** — managed inference is a cloud capability (Relavium holds the provider key and meters usage; see [../../architecture/managed-inference.md](../../architecture/managed-inference.md)). They are Postgres-native and follow the same Phase-2 conventions as every other cloud table: integer **micro-cents** for money, an `org_id` column with **row-level security**, `TIMESTAMPTZ` timestamps, and `JSONB` blobs. They are governed by [ADR-0013](../../decisions/0013-managed-key-vault-and-pools.md) (key vault/pools), [ADR-0014](../../decisions/0014-managed-metering-quota-and-billing.md) (metering/quota/billing), and [ADR-0015](../../decisions/0015-managed-mode-data-handling-and-compliance.md) (data handling).

#### `provider_key_pool`

The pool of **Relavium's own** provider keys the gateway draws from, one row per key. The **key value is never stored here** — only a reference to the KMS entry that holds it, mirroring the local "keychain ref, not the key" rule for `llm_providers.api_key_keychain_ref`. Multiple rows per provider give per-provider rate-limit headroom, rotation, and 429-cooldown.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | UUID | PRIMARY KEY DEFAULT `gen_random_uuid()` |
| `org_id` | UUID | NOT NULL — RLS tenant (platform-org for the shared pool) |
| `provider` | TEXT | NOT NULL — `anthropic` / `openai` / `gemini` / `deepseek` |
| `region` | TEXT | NULL — segregation key for residency/ban containment |
| `kms_key_ref` | TEXT | NOT NULL — **reference to the KMS entry; never the key value** |
| `status` | TEXT | NOT NULL DEFAULT `'active'` — enum `('active','cooldown','rotating','retired','quarantined')` |
| `cooldown_until` | TIMESTAMPTZ | NULL — set on a 429; key skipped until then |
| `last_used_at` | TIMESTAMPTZ | NULL |
| `created_at` | TIMESTAMPTZ | NOT NULL DEFAULT `now()` |
| `updated_at` | TIMESTAMPTZ | NOT NULL DEFAULT `now()` |

```sql
CREATE INDEX idx_pkp_provider_status ON provider_key_pool (provider, status) WHERE status = 'active';
ALTER TABLE provider_key_pool ENABLE ROW LEVEL SECURITY;
```

#### `subscriptions`

A **mirror of the billing provider's subscription state** — the control plane's source of truth for "what tier is this org on, and is it current." Synced from **billing-provider webhooks** (the merchant-of-record is the primary rail; a direct Stripe integration is the mutually-exclusive alternative — [ADR-0014](../../decisions/0014-managed-metering-quota-and-billing.md), [tech-stack.md](../../tech-stack.md)); never authoritative over the billing provider. The columns are **provider-neutral**: `billing_provider` records which rail issued the ids, and `billing_customer_id` / `billing_subscription_id` hold that rail's identifiers.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | UUID | PRIMARY KEY DEFAULT `gen_random_uuid()` |
| `org_id` | UUID | NOT NULL UNIQUE — RLS tenant |
| `billing_provider` | TEXT | NOT NULL — `paddle` / `lemonsqueezy` / `stripe` (MoR primary; Stripe is the alternative rail) |
| `billing_customer_id` | TEXT | NOT NULL — customer id in the configured billing provider |
| `billing_subscription_id` | TEXT | NULL — subscription id in the configured billing provider |
| `tier` | TEXT | NOT NULL — `free` / `pro` / `team` / `enterprise` (see [../portal/api-reference.md](../portal/api-reference.md#licensing-tiers)) |
| `status` | TEXT | NOT NULL — mirrors the billing provider (`active`,`past_due`,`canceled`,`trialing`,…) |
| `included_usage_microcents` | INTEGER | NOT NULL DEFAULT 0 — the **hard included-usage cap** for the period |
| `prepaid_credit_microcents` | INTEGER | NOT NULL DEFAULT 0 — remaining prepaid balance |
| `current_period_start` | TIMESTAMPTZ | NULL |
| `current_period_end` | TIMESTAMPTZ | NULL |
| `created_at` | TIMESTAMPTZ | NOT NULL DEFAULT `now()` |
| `updated_at` | TIMESTAMPTZ | NOT NULL DEFAULT `now()` |

```sql
CREATE UNIQUE INDEX idx_subscriptions_org ON subscriptions (org_id);
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
```

#### `quota_policies`

The enforceable budget/quota **policy** per org (the control-plane record the gateway reads at reserve time). Separate from `subscriptions` so a tier can carry several policies (per-day, per-model) and so enterprise can set custom limits.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | UUID | PRIMARY KEY DEFAULT `gen_random_uuid()` |
| `org_id` | UUID | NOT NULL — RLS tenant |
| `scope` | TEXT | NOT NULL — `org` / `user` / `model` |
| `scope_ref` | TEXT | NULL — user id or canonical model id when scoped |
| `period` | TEXT | NOT NULL — `day` / `month` |
| `budget_microcents` | INTEGER | NOT NULL — the cap for the period |
| `enforcement` | TEXT | NOT NULL DEFAULT `'hard_stop'` — `warn` / `throttle` / `hard_stop` |
| `warn_threshold_pct` | INTEGER | NOT NULL DEFAULT 80 |
| `is_active` | BOOLEAN | NOT NULL DEFAULT true |
| `created_at` | TIMESTAMPTZ | NOT NULL DEFAULT `now()` |
| `updated_at` | TIMESTAMPTZ | NOT NULL DEFAULT `now()` |

```sql
CREATE INDEX idx_quota_policies_org_scope ON quota_policies (org_id, scope, period) WHERE is_active;
ALTER TABLE quota_policies ENABLE ROW LEVEL SECURITY;
```

#### `usage_events`

The **immutable, append-only billing ledger** — one row per metered managed request, written when the gateway **settles** the reserve→settle metering (see [../../architecture/managed-inference.md](../../architecture/managed-inference.md#metering-quota-and-budgets-reserve--settle)). **No prompt or completion bodies are stored** — only counts and costs (meter content, not text; [ADR-0015](../../decisions/0015-managed-mode-data-handling-and-compliance.md)). The UNIQUE `request_id` is what makes settle **idempotent**: a retried settle is a no-op, so a delivery retry can never double-bill. Because it is unbounded and time-ordered, it uses the same **`RANGE`-by-month partitioning** as `run_events`.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | UUID | PRIMARY KEY DEFAULT `gen_random_uuid()` |
| `org_id` | UUID | NOT NULL — RLS tenant |
| `request_id` | TEXT | NOT NULL **UNIQUE** — idempotency key for reserve→settle |
| `user_id` | UUID | NULL — the member who incurred the usage |
| `provider` | TEXT | NOT NULL — `anthropic` / `openai` / `gemini` / `deepseek` |
| `model_id` | TEXT | NOT NULL — canonical model id (the pricing key) |
| `pool_key_id` | UUID | NOT NULL REFERENCES `provider_key_pool(id)` — which Relavium key served it |
| `input_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `output_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `cache_read_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `cache_write_tokens` | INTEGER | NOT NULL DEFAULT 0 |
| `usage_source` | TEXT | NOT NULL DEFAULT `'streamed'` — `streamed` / `estimated` / `reconciled` (how the counts were obtained) |
| `provider_cost_microcents` | INTEGER | NOT NULL — **COGS**: Relavium's cost from the canonical pricing table |
| `billed_cost_microcents` | INTEGER | NOT NULL — what the tenant is charged (margin = billed − provider) |
| `occurred_at` | TIMESTAMPTZ | NOT NULL — partition key |
| `created_at` | TIMESTAMPTZ | NOT NULL DEFAULT `now()` |

```sql
-- immutable ledger: append-only, no UPDATE/DELETE in normal operation
CREATE UNIQUE INDEX idx_usage_events_request ON usage_events (request_id);
CREATE INDEX idx_usage_events_org_time ON usage_events (org_id, occurred_at DESC);
CREATE INDEX idx_usage_events_org_model ON usage_events (org_id, model_id, occurred_at DESC);
-- PARTITION BY RANGE (occurred_at) — monthly partitions, pg_cron retention, as for run_events
ALTER TABLE usage_events ENABLE ROW LEVEL SECURITY;
```

#### `usage_aggregates_daily`

A pre-rolled **daily rollup** of `usage_events` per org (and per model) so the portal's usage/quota dashboards and the reserve-time per-day budget check do not scan the raw ledger. Rebuilt by the nightly reconciliation job, so it is the **reconciled** view of spend.

| Column | Type | Constraints |
|--------|------|-------------|
| `id` | UUID | PRIMARY KEY DEFAULT `gen_random_uuid()` |
| `org_id` | UUID | NOT NULL — RLS tenant |
| `day` | DATE | NOT NULL |
| `model_id` | TEXT | NULL — NULL row = all-models total for the day |
| `input_tokens` | BIGINT | NOT NULL DEFAULT 0 |
| `output_tokens` | BIGINT | NOT NULL DEFAULT 0 |
| `request_count` | INTEGER | NOT NULL DEFAULT 0 |
| `provider_cost_microcents` | BIGINT | NOT NULL DEFAULT 0 |
| `billed_cost_microcents` | BIGINT | NOT NULL DEFAULT 0 |
| `updated_at` | TIMESTAMPTZ | NOT NULL DEFAULT `now()` |

```sql
CREATE UNIQUE INDEX idx_usage_agg_daily_org_day_model ON usage_aggregates_daily (org_id, day, COALESCE(model_id, ''));
CREATE INDEX idx_usage_agg_daily_org_day ON usage_aggregates_daily (org_id, day DESC);
ALTER TABLE usage_aggregates_daily ENABLE ROW LEVEL SECURITY;
```

## MVP-9 provider, catalog and spend persistence

The forward-only [migration chain](../../../packages/db/drizzle) stores
[provider resolution](provider-and-model-resolution.md) and [signed
catalog](signed-model-catalog.md) state in the operator's history database.
For aliases, favorites, visibility, project defaults and removal state see
[provider lifecycle and local model preferences](#provider-lifecycle-and-local-model-preferences).

| Table or column | Key and stored projection |
|---|---|
| `local_model_selections` | Migration 0052. Primary key `(scope, owner_id)` with a strictly increasing positive revision. A protected session stores its agent, ordered entries, deployment references and tool restriction in one validated versioned value. Conversion verifies the ended session and transcript high water under an immediate write lock, then clears `agent_snapshot` atomically. Session values cannot be cleared. Project and plan deletion leaves a revisioned tombstone. Admission triggers fence legacy session, message and project writes. A fresh protected session publishes the choice in the same transaction as creation with a null snapshot. Compatible transcript, effect and admission writers check the current selection revision under the write lock. The writer flag closes before commit and rolls back with any failure. A stored choice alone cannot authorize inference. |
| `session_model_attempts` | Migration 0056. One row per protected `(session_id, ordinal)`. Copy the producer, revision, slot, deployment reference and model from the admitted occurrence in the same transaction as its pending invocation. Finish it with the existing coverage and cost writes. Totals still come from `session_costs`. An in-memory receipt can settle its original attempt across a selection change. Reopening history grants no settlement or replay authority. |
| `provider_draft_origins` | Migration 0052. An exact local definition revision and digest identify the registration origin. The matching entry takes precedence over the legacy bit. A missing match cannot prove independence. A signed slug collision records catalog scope separately, preserves the local draft and blocks implicit adoption. |
| `provider_discovery_order` | Migration 0052. For each exact provider UUID, route, approval and key revision, allocate an increasing start number before refresh. Retain distinct last attempt and complete numbers with coverage (`legacy-filtered` or `inventory`). Guards fence predecessor writers after the first allocation. Only the ordered writer opens them inside its immediate transaction. |
| `model_diagnostics` | Migrations 0052 and 0056. A time and ID index supports recent diagnostic history. One opaque invocation ID owns an operation, provider/model, destination digest, binding revision, billing mode, timestamps, status and bounded usage evidence. A priced diagnostic also owns one `route_spend_attempts` entry. A pending diagnostic survives restart without permission to repeat it. No API key, raw request, response body or exception is stored here. |
| `native_keychain_models` | Migration 0055. Keep each positively observed ID separately from price and seed ownership. A pending native credential write invalidates the earlier observation before the OS operation. An interrupted publication leaves durable account evidence unavailable. |
| `native_keychain_discovery` | Migration 0054. Keychain listings with a published local binding use a durable start order and a separate completed check time. Commit the accepted ordinal with the live replacement, including an empty inventory. Skip earlier completions after a newer successful inventory for that registration. Other credential sources have no durable inventory or freshness authority. |
| `llm_providers.native_binding_revision` | Migrations 0053 and 0057. A previously unversioned canonical saved reference starts at generation one on upgrade. No account evidence is inferred and pending or nonstandard references remain unconfirmed. Publishing the keychain reference increments a local revision even when the reference and timestamp repeat. Retire that registration's active live catalog rows in the same transaction. Preserve static data, local prices and history. Independent keychain writes and other homes cannot be ordered by this counter. |
| `provider_definition_drafts` | Migrations 0031 and 0050. `catalog_managed` records legacy catalog ownership. Neither value establishes a proven origin without a matching record. An earlier installer could set this bit on a name match alone. Provider slug primary key, schema version, revision, canonical portable definition, SHA-256 and creation time. This separate store records proposals with no keychain reference. Registration reserves the slug in one immediate transaction, including against legacy provider rows. The same definition returns the existing draft. A different definition increments the revision only when the caller supplies the current revision and definition digest. Replacement uses the existing fully synchronized authority writer and checks the named registry identity under the immediate write lock on each attempt. |
| `operator_provider_identities` | Migration 0035 assigns a host-generated UUID to the provider slug on its first valid route review. The immediate approval transaction creates or preserves this row. Rebound routes and later draft revisions keep the UUID. Reconfirming an unchanged approval made before migration can establish the UUID. Built-in identities keep their existing provider rows. |
| `provider_route_approvals` | Migrations 0032 and 0058. The serialized authority is limited to 4096 UTF-8 bytes. One immutable approval revision per draft provider and route. Records the exact draft revision, definition digest, deployment fingerprint, approval time and bounded authority metadata. A policy records its digest, expiry, credential source and permitted operations. A transaction compares the prior approval and current draft before appending. The row has no credential or reference and confers no executable connection. |
| `provider_route_bindings` | Migration 0033 records local custody for `(provider_slug, route_id, binding_revision)` and references the exact approval revision. Scope admits one current record. A keychain record holds a fresh host-generated key UUID and creation time. Retirement and cleanup timestamps allow safe retry. Migration 0034 adds the physical registry-scope digest. These rows record local custody. Activation also needs the provider UUID, qualified deployment and current dispatch evidence. |
| `provider_mutations` | Migration 0033 records a fresh key UUID, provider/route, exact approval revision, expected current binding revision, owning process and creation time. One writer per route. Migration 0034 adds the physical registry-scope digest. The host stores the intent before native keychain entry and recovers it under the exclusive custody claim. The row holds no key value. |
| `provider_discovery_refreshes` | Migrations 0036 and 0050. `last_complete_finished_at` records when the latest complete list finished. Older lists use their recorded complete start time when the finish time is NULL. `(provider_uuid, route_id, approval_revision, binding_revision)` keys the latest typed refresh result and the time of the last complete result. Binding revision `0` identifies a reviewed no-key route. Environment credentials produce invocation-scoped observations. Under one immediate transaction the writer compares the active registry, draft, approval and credential, then records the status. An older refresh cannot replace a newer result. |
| `provider_model_observations` | Migration 0036. The refresh key plus the exact bytewise `model_id`. A complete batch replaces these bounded account observations in the same transaction as the refresh status. A partial, failed or unsupported result preserves the previous complete batch. Migration 0052 advances attempt status and the last complete inventory by their separate start ordinals. Observation times determine freshness. The consumer derives freshness from observation age and the latest refresh outcome. |
| `provider_absent_model_restrictions` | [Migration 0060](../../../packages/db/drizzle/0060_absent_model_restrictions.sql). Primary key `(provider_uuid, route_id, approval_revision, binding_revision, model_id)`. The first four columns reference `provider_discovery_refreshes`. The case-sensitive model ID and its last explicit context and output limits and capability denials fit in a 4,096-byte `observation_json` value. This evidence grants no availability. [Migration 0061](../../../packages/db/drizzle/0061_absent_model_restriction_guards.sql) restricts inserts, updates and deletes to the ordered writer for the affected binding. |
| `signed_catalog_key_sets` | Migration 0037. `(channel, version)` identifies one verified original signed envelope and the digest of its decoded payload. Latest key trust is independent of installed data. |
| `signed_catalog_provider_ids` | Migration 0050. Provider IDs accumulate across verified signed generations so withdrawal or missing catalog data cannot turn a catalog-owned identity into an operator draft. |
| `signed_catalog_receipts` | Migrations 0037 and 0051. The `provider_scope_recorded` flag attests that the generation’s provider IDs were stored. Older receipts start false and acquire this fact when the verified bundle is read and its scope is recorded. `(channel, sha256)` identifies the signed manifest, with a unique accepted sequence within each epoch and channel. Retain signed bytes, the key-set version used at first admission, the immutable bundle hash, and local admission and installation timestamps. |
| `signed_catalog_heads` | Migration 0037. Channel key, current key-set watermark, latest authenticated manifest, latest manifest verification key version, separate installed and pinned pointers, local clock watermark, the wall and monotonic clock pair from verified installation, and a scoped HTTP validator. A signed withdrawal can advance the trust head before bundle transfer. A complete validated and synchronized object in `catalog-objects/` is required before the install transaction can advance the active pointer. |
| `signed_catalog_withdrawals` | Migration 0046. Cumulative scope and reason for each accepted channel and epoch. An incomplete successor cannot lift a withdrawal. The ready generation of a new epoch retires the older set. |
| `catalog_retry_windows` | Migration 0045. Channel and anonymous origin digest identify the next allowed update time supplied by an HTTP 429. A subsequent command consults the persisted window before contacting that origin. |
| `catalog_price_admissions` | Migration 0040. `(channel, deployment, effective_from)` associates a normalized candidate, observed time, previous bound and exact route key with one verified manifest. Persist dated candidates in the same immediate transaction as the active generation. An unchanged economic digest keeps its first observation through reissues. A revised preceding period requires a fresh comparison even for an active candidate. The execution lookup uses activation state independently of display pins. |
| `catalog_price_history` | Migration 0040. `(channel, deployment, route_key, price_sha256)` retains the effective rate vectors for the [rolling 30-day comparison](signed-model-catalog.md#effective-price-admission). Each vector records the last millisecond it applied. Separate meter or tier transitions can produce several vectors in one period. |
| `route_price_overrides` | Migration 0038. `(provider_uuid, route_id, model, revision)` identifies immutable operator price intent. Match the exact route key, approval revision and credential-binding revision before applying a price. A clear appends a revision without rate data. |
| `route_spend_attempts` | Migrations 0038, 0039 and 0042–0044. An invocation ID identifies an immutable price basis, billing unit and scale, exact scopes, reservation, dispatch intent and terminal receipt. A unique owner and usage digest correlates the attempt with the run or session accounting receipt. A session cost transaction acknowledges the matching realized route amount. A run node identifier prevents redispatch when the checkpoint cannot establish completion. Inline workflow USD receipts use the session money scope. Native receipts keep their account and child workflow caps plus a parent reporting link. The execution view uses a separate owner, route, model and optional session turn, so an approved price stays traceable across calls. Repeating the same terminal receipt is idempotent. |
| `route_unpriced_grants` | Migrations 0041, 0042 and [0065](#run-and-activity-removals). The nullable `parent_session_scope_sha256` column and `idx_route_unpriced_parent` index identify the parent session of an inline run. A new claim replaces or clears that link. One-use claims are keyed by grant digest and record the exact provider, route, model, request limits, expiry, disposition and matching run owner and node when present. A proven unsent attempt can release its claim. A dispatched or interrupted claim preserves uncertainty and prevents reuse. |

A complete refresh atomically moves restrictions for missing models out of
`provider_model_observations` and restores them when the same ID returns on
the same binding. A newly reported field replaces only that field. Both tables
retain context and output limits independently. Reads cap visible output at
the current context size. Each inventory holds at most 5,000 rows per binding.
Missing guards, an unexpected write count or overflow aborts the transaction
and preserves both inventories and their previous completion status.

A missing signed head with retained keys, receipts, withdrawals or prices
for its channel blocks trust initialization. An HTTP 429 can create a retry
window before the first key download. The presence of any signed catalog,
price or retry table rules out a pre-0037 database when the head table is
missing.

[Migration 0059](../../../packages/db/drizzle/0059_diagnostic_and_model_integrity.sql)
checks flags and numeric ranges in `session_model_attempts`, `model_diagnostics`
and `catalog_price_admissions`. It preserves diagnostic row IDs, including gaps.
The `idx_model_diagnostic_unresolved` partial index covers pending and unknown
rows by provider, model, route key and binding revision. A reverse scan
selects the latest insertion even when the clock moved backwards.
Write triggers guard `llm_providers` and `local_model_selections` without
replacing the existing session guards. Legacy `provider_scope_recorded`
and `catalog_managed` flags are validated on read.

The CLI holds a native SQLite writer claim for each open persisted conversation.
The operator's private `session-writers/` directory contains content-free
session and title lock files named by the session ID digest. A second host cannot begin a turn in
that conversation while the owning host can still send or record provider
work. Resume checks the stored agent, deployment bindings, money and transcript
sequence again under the claim. Session contexts store reviewed fallback route
identities and destination digests for reconfigurable built-in fallbacks. A
resumed chat requires a matching destination before using those fallbacks.
Home and standalone chat retain the same claim across a model switch,
tool refresh and any recovery attempt. The old writer drains before the
replacement verifies and adopts the saved snapshot. A standalone
`/clear` starts a different chat. Recheck the previous chat's visibility
before suggesting it as a resume target.

History claims open an existing private file in WAL mode. Listing and
review allow a 2 ms busy timeout per claim file so simultaneous previews
are less likely to mistake each other's brief probes for live work.
Owner acquisition, publication and final checks keep zero timeout.
These claims need no application schema or migration. A large selection
may exceed the host's open file limit even when it fits the review.
Keep the operation atomic and offer smaller selections.

Selective publication reserves the title slot and then the primary slot
for each distinct chat owner. Keep both until commit or rollback, even
when an earlier client can attempt adoption. A missing claim file may
be created at confirmation. Never allocate it during listing or review.
A claim failure rolls back the whole selection. An uncertain release
after commit qualifies the receipt. Load saved Activity after acquisition
so a concurrent move cannot seed a new view from an earlier snapshot.
Home retains its claim while retiring
a chat or holding unsent work from a failed handoff. Only that Home can
adopt the retained work. The OS releases the claim on close or exit.

Amounts use checked integers in the units described by the model contract.
Keep stored uint/safe-int bounds and non-negative count checks. Query hot
indexes by provider/route/active status, last complete discovery revision,
and session/run plus unit, with stable tie order. Route/provider removal
soft-deactivates rows. Preserve existing `model_catalog.id` UUIDs and foreign
keys used by agents, steps, history and exports. A new observation may be
absent without removing the old model row or breaking history.

### Upgrade and cutover

The SQLite migrations preserve historical model and cost rows. A legacy
credential reference does not attest to the account's current inventory.
A local origin needs an exact draft match and, for a reserved public name,
proof of an independent destination. In the absence of that proof the user
must review the connection. An older executable must use a backup taken
before migration. Opening a history row does not authorize a new attempt.

A route receipt stores its own price basis. Its charge and the corresponding
usage row describe one spend. Sum each unit independently and keep open
receipts visible until the original invocation supplies a definitive
outcome. Clearing a conservative chat commitment leaves those receipts in
place. The embedded model list continues to work without a configured
signing profile. A signed generation can affect execution only through the
[verified installation rules](signed-model-catalog.md).

### Provider lifecycle and local model preferences

Migrations `0047`–`0049` add the following operator-local state to `history.db`.
The CLI checks the current registry, route and authority independently of the
model picker's cached display.

| Table | Identity and responsibilities |
|---|---|
| `model_picker_preferences` | Exact provider, route and case-sensitive upstream ID. Stores local alias, normalized alias key, favorite, visibility and last selection. An alias is unique within its provider. |
| `project_chat_model_defaults` | An operator-local identity derived from the canonical directory path, device and inode. Stores the provider, model, optional reviewed route fingerprint and effort. A copied project obtains its own identity. Read pre-0047 histories without a project choice and 0047–0048 choices without an effort. A missing migrated table or effort column blocks selection. A damaged migration journal, including an absent `created_at` column or a NULL timestamp, cannot establish an older schema. |
| `operator_provider_lifecycle` | Imported provider ID, monotonic revision, `enabled`, `disabled` or `removed` and publication time. The dispatch fence compares the current lifecycle revision with the route approval and key binding before new calls. A removed ID remains available for history and credential cleanup. |

A legacy project default and its protected revision are read in one
transaction. A cleared protected selection leaves no default to apply
and still fences legacy writes. Conversion of a saved session requires
`ended` status and no live session usage invocations both at review
and under the conversion lock. An incomplete receipt can still post a late
cost until retirement. These storage checks cannot drain an
older process with an in-memory plan. Production conversion remains off.

## MCP authority store — MVP-9

The store at `~/.relavium/mcp-authority.db` belongs to the local operator
and has its own schema version. Use the guarded local SQLite writer with
verified parent, regular file and sidecar ownership, `0700` directory
and `0600` database on POSIX, and equivalent verified security on other
platforms. Refuse authority on an unqualified storage profile. Follow the
[existing SQLite custody durability controls](provider-and-model-resolution.md#approval-and-credential-lifecycle).
The store is separate from history and portable configuration.

### Web authority and account tests

[ADR-0217](../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md),
[ADR-0218](../../decisions/0218-isolate-search-credentials-and-journal-account-tests.md)
and [ADR-0219](../../decisions/0219-read-static-pages-as-bounded-live-evidence.md) use the same revisioned
journal and independent markers. Store the selected project route and
recipient binding, the search account generation, per-host generations
and project origins under distinct subjects. Bind unattended network
tools to the approved attachment and current model recipients. A missing
marker or a stale version cannot authorize a send.

[ADR-0259](../../decisions/0259-review-account-free-search-after-a-store-identity-change.md)
covers a changed physical store identity. The original store stays closed.
Fresh account-free, personal-key and Off decisions use a separate private
`mcp-search-<scope>.db` journal. The scope binds the verified current
store identity and the recorded identity. The journal has its own file
identity and the same custody and revision checks. Both journals use the
same independent project Search marker. A missing or mismatched recovery
decision requires review. No account, attachment or page permission
transfers. A different store or project invalidates that choice.

[ADR-0261](../../decisions/0261-review-a-new-search-account-after-a-store-change.md)
uses separate account and account-test markers for this scope. The
keychain service uses the recovery journal's physical identity. Count
affected selections within that journal. Require the same scope at
save, project review, test and dispatch. A second identity mismatch
cannot create another fallback. Keep the previous journal closed.

A confirmed account test receives its own attempt identity. Prepare
before admission, settle only that attempt and retain unresolved work
on restart. Keep request text, responses, key material and model identity
out of the record. Never replay after interruption. The keychain holds
the [credential](../desktop/keychain-and-secrets.md#entry-naming).
Changing a key compares the reviewed affected set under the operator
claim. A count alone cannot authorize a replacement. The separate
[effect journal](effect-journal.md#3-what-is-journaled) covers calls in chat.

### Logical records

| Logical table | Key and field responsibilities |
|---|---|
| Store identity | Singleton schema version and local physical store identity. Recompute against the verified real owner directory and database identity before use. A copied/restored file or mismatched scope cannot authorize dispatch or keychain cleanup. |
| MCP registration and destination decisions | Stable source-qualified server identity, scope, revision, normalized registration fingerprint, optional canonical project root identity, approved destination or stdio proof and current state. Record each explicit approval, change, suspension and withdrawal with its own revision. |
| MCP credential bindings | Stable binding identity and monotonic revision, destination and registration revision, isolated opaque keychain reference, recorded and retired times. Keep one current revision per exact binding. Pending intent and retired cleanup work are recoverable under the same physical scope. |
| MCP attachments | Identity and revision scoped to the source-qualified server and admitted operator or project root. Persist the exact registration, destination or stdio proof, optional credential revision, and selected tool IDs and canonical schema digests. Attachments and withdrawal records carry no tool content. |
| MCP unattended decisions | Exact attachment revision, bound network tool set and a separately reviewable active or withdrawn revision. Keep at most one active decision for the same attachment scope and tool set. |
| Project search choice | Project identity and version, selected route or Off, required recipient and account or guided attachment binding. |
| Page-host generation | Host identity and current generation. A stale host generation cannot authorize a restricted origin. |
| Project page origins | Project identity, current page policy and any restricted origins with their host generations. |
| Search-key slot | Operator account identity, credential generation and custody state. The key itself remains in the keychain. |
| Management account-test attempt | Unique attempt identity and preparation or settlement state. Preserve unresolved attempts across restarts. |

Use one immediate transaction to compare source, physical identity and expected
revision and append a decision or withdrawal. Live authority derives from the
latest admitted compatible records. Revocation, edit, disable and rotation
must fence future dispatch before success is shown, even if a retained
registry still advertises a tool. Keychain cleanup follows durable revocation.
No key value, cache descriptor, tool argument, tool result or process object
enters the authority database. Migration, corruption and restore recovery
require the same fail-closed registration and [attachment contract](mcp-integration.md#built-in-chat-agent-attachments).

### Workflow composition

[Migration 0070](../../../packages/db/drizzle/0070_composition_runs.sql)
adds two tables for [ADR-0283](../../decisions/0283-compose-authored-workflows-under-the-root-run.md).
The run admission version is independent of the authored schema. Every
participant uses admission version 3, even a 1.0 leaf.

- `composition_runs` has one row per participant. A depth-zero root
  retains the admitted snapshot. Each child names the root and an
  immediate parent run, node and attempt. The unique dispatch tuple
  binds one child. Plan and invocation digests bind the reviewed
  bytes and the effective definition, project and inputs.
- `composition_writes` holds a transient witness for one run within the
  same immediate transaction as a protected mutation. Triggers on
  `runs`, `run_events` and `run_leases` refuse unqualified writes.
  Rollback removes the witness and any partial start. There is no
  backfill.

Check all active ancestor leases, generations and owning step attempts
for child work. Releasing a writer still checks its own fence. General
startup reconciliation excludes the tree. A compatible host reopens it
through the root and verifies the snapshot and event history. Test
upgrade with [the previous writer](../../../tools/db-sync/verify-composition-predecessor.mjs)
both before and after opening a new connection.

Store held outcomes in `terminal-outbox.ndjson.composition` beside the
ordinary outbox. Read both for history protection. Ordinary startup
can acknowledge an exact already-committed duplicate. Only a bound
reopen or [reviewed closure](../cli/commands.md#closing-a-retained-workflow-tree)
may commit a pending tree outcome. Closure checks the project,
membership, log heads, outstanding requests and leases, then settles
leaves first under one immediate transaction. Cancellation of an aged
starter never adds the missing admission event. Moving or restoring
history requires a terminal tree without a live writer.

## Temporary workflow custody

[Migration 0071](../../../packages/db/drizzle/0071_private_run_custody.sql)
adds `private_run_custody` for [private text runs](../../decisions/0284-review-generated-work-and-join-independent-children.md).
An empty table preserves old runs. A receipt identifies the owning chat
and a unique private artifact. It records a source digest and an
invocation digest covering the encoded authority and admitted inputs.
The existing run snapshot and input columns retain their data. The
receipt supplies no permission to use a model.

| State | Transition and recovery |
|---|---|
| Pending | Reserve the run id before publishing the source association. The run row does not yet exist. A cancellation and the first history append take the same write lock. |
| Entered | The first run event binds `entered_run_id` to the identical run id in its transaction. Dispatch and resume check the receipt, frozen definition, version 2 binding and exact invocation. |
| Retiring | Set `retiring` before removing checked temporary files. An unentered run cannot start. An entered run needs a terminal history, no live lease, settled usage and delivery or explicit discard. Resume interrupted retirement by identity. |

Keep both history owners while the receipt exists. Delete only the
matching retiring receipt after the file operation succeeds. The run,
its charges and any separately kept definition have independent
retention. A missing source, an expired lease and a lost confirmation
are each insufficient to start another attempt. One-shot agents use
the originating chat's usage ledger and have no workflow row.

[Migration 0072](../../../packages/db/drizzle/0072_guard_private_history.sql)
prevents an already open earlier reader from hiding, renaming or
deleting either history owner while delivery is pending. Reservation
requires the visible chat in the reviewed workspace. Retirement pins
one database revision across charge and event inspection through the
immediate write transaction. It checks the definition snapshot, source
digest and admission barrier, allowing a failure or cancellation
directly after the starter when no node could have run.

[Migration 0073](../../../packages/db/drizzle/0073_private_admission_writer.sql)
requires a transaction-local `private_delivery` witness while a private run
is in custody. Earlier version 2 writers supply only the profile witness.
The additional check covers the gap after a durable release and before
the next dispatch, including startup reconciliation and terminal outbox
replay. It remains active until retirement. See
[ADR-0285](../../decisions/0285-resume-a-started-private-attempt-before-provider-entry.md).
