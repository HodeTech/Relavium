# Desktop Keychain & Secrets

> Last updated: 2026-12-23

- **Status**: Shared custody rules and CLI behavior apply today. Desktop integration is [planned](../../project-structure.md).
- **Surface**: Desktop (Tauri v2)
- **Scope**: Phase 1, local-first. API-key and passphrase storage. No key ever leaves the machine except in outbound LLM API calls.
- **Related**: [tauri-plugins.md](tauri-plugins.md), [database-schema.md](../shared-core/database-schema.md), [../../architecture/local-first-and-security.md](../../architecture/local-first-and-security.md), [decision 0006](../../decisions/0006-os-keychain-for-api-keys.md), [../../runbooks/add-a-provider-key.md](../../runbooks/add-a-provider-key.md)

This is the canonical reference for how the desktop app stores LLM provider API keys and the database passphrase. Provider API keys stay in the OS keychain, are never sent to the WebView/frontend, and have no value field in workflow YAML. Declared workflow `secret` inputs have a separate [caller-supplied input contract](../contracts/workflow-yaml-spec.md#inputs); its masking covers recorded input slots and input-node results, not arbitrary authored or generated content.

## Storage model

```mermaid
flowchart TB
  subgraph OS["OS-native secret store (Phase-1 only store)"]
    KC["macOS Keychain (Security.framework)<br/>Windows Credential Manager<br/>Linux libsecret / GNOME Keyring"]
  end
  RUST["Tauri Rust backend<br/>(resolves keys at call time)"]
  LLM["LLM provider APIs"]
  WV["WebView / React frontend"]
  WV -- "invoke llm_stream (key ref, never the key)" --> RUST
  RUST -- read at call time --> KC
  RUST -- Authorization header --> LLM
  RUST -.->|never sends keys| WV
```

API keys are read **at LLM-call time** by the Rust backend (via the `llm_stream` command — the WebView passes only a key *reference*), used to set the request `Authorization` header, and never round-tripped to the frontend. The WebView only ever sees a non-sensitive **key hint** (e.g. last 4 characters) for display. The command shape is canonical in [../contracts/ipc-contract.md](../contracts/ipc-contract.md#rust-delegated-llm-egress).

## The key store — OS keychain (the only Phase-1 store)

In Phase 1 the OS-native secret manager is the **only** key store, accessed via `tauri-plugin-keychain` (the keyring/keychain plugin; see [tauri-plugins.md](tauri-plugins.md)). The plugin dispatches to the platform backend:

| Platform | Backend | Notes |
|----------|---------|-------|
| macOS | Security.framework (Keychain Services) | Hardware-backed on Apple Silicon (Secure Enclave); integrates with the OS lock screen |
| Windows | Windows Credential Manager | Per-user credential vault |
| Linux | libsecret (GNOME Keyring / KWallet via Secret Service API) | Requires a running Secret Service provider |

### Entry naming

Each secret is stored as a **separate** keychain entry so individual keys can be rotated or revoked independently:

- `service` = `relavium`
- `account` = `{providerId}:{keyId}` (e.g. `anthropic:default`, `openai:work`)

The legacy `search-provider` account is separate from the
[interactive search account](../cli/provider-and-model-management.md#search-accounts).
Under [ADR-0218](../../decisions/0218-isolate-search-credentials-and-journal-account-tests.md),
use service `relavium.search.<storeIdentity>` with a fresh opaque account
per key generation. The active marker and value verification material
stay inside that service. A project selects a binding in the private
[authority store](../shared-core/database-schema.md#mcp-authority-store--mvp-9).
Display reads only local metadata. There is no fallback to an environment
variable, legacy account, MCP credential or provider key. Auto requires
verified noninteractive access. Leave unsupported backends unavailable.
A [separate recovery account](../../decisions/0261-review-a-new-search-account-after-a-store-change.md)
uses the identity of its own journal. No lookup or copy from the
previous keychain service takes place.

**Inbound MCP named secrets** (2.R, [ADR-0052](../../decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §6) live in a **separate, isolated namespace**:

- `account` = `mcp-secret:<name>` (e.g. `mcp-secret:github-token`)
- env-var fallback = `RELAVIUM_MCP_<NAME>` (the name upper-cased, non-`[A-Z0-9]` → `_`), mirroring the provider `RELAVIUM_<PROVIDER>_API_KEY` chain. **The env-var mapping is lossy** — two secret names differing only in separators (`gh-api` vs `gh.api`) collapse to the same `RELAVIUM_MCP_GH_API`, so the env-var fallback can serve one name's value for the other. The **keychain** account (`mcp-secret:<name>`) is the exact, lossless source; the collision is confined to the isolated namespace (it can never reach a provider key) and never surfaces a value, but for the headless env-only path keep secret names charset-distinct in `[A-Z0-9_]`.

**The remembered-command digest key** (MVP-4, [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §2) is one more entry in a third, internal namespace: `account` = `relavium-internal:command-grants-digest-key`, 32 random bytes (base64), retained by older installations and deleted by `relavium permissions revoke --all`. It is read only for legacy housekeeping and keys the historical HMAC digests of [command-permissions.md](../cli/command-permissions.md) and can never collide with a provider, search-provider or `mcp-secret:*` account.

A `{{secrets.<name>}}` placeholder in an MCP server's `env` resolves **only** within this `mcp-secret:*` namespace (keychain → env var → fail-closed) and is injected **only** into the spawned server's child environment — never a committed YAML, a log, an event, or a `--json` line. The isolation is load-bearing: `{{secrets.*}}` can **never** reach a provider-key account (`{providerId}:{keyId}`) or `search-provider`, so a hostile imported workflow naming a *provider* key resolves an unrelated (normally-empty) `mcp-secret:*` account instead of the real key — closing the exfiltration path under the "a shared/imported workflow is the invite" distribution model.

The `llm_providers` table stores an `api_key_keychain_ref` (the `account` identifier) for the provider API key — **never its resolved value**. Historical arbitrary header values remain sensitive and inert under the [canonical provider-header policy](../shared-core/database-schema.md#interim-provider-header-policy). [ADR-0108](../../decisions/0108-provider-headers-stay-gated-until-keychain-custody.md) requires keychain-reference custody before future header activation; the interim gate implements no header-reference namespace or keychain migration.

## MCP network Bearer custody — MVP-9

The [typed auth reference](../shared-core/mcp-integration.md#network-authentication)
identifies a named proposed binding. After operator review, its provisioned
value lives only in an isolated `mcp-secret:network:<opaque-id>` OS keychain
account under a service scoped to the verified local authority store. The
network resolver accepts only a current approved binding and that account
family. It has no access to `mcp-secret:<name>` stdio accounts, stdio
environment fallback, provider credentials or search-provider credentials.
Supply fresh network credentials. Legacy arbitrary headers and stdio values
are never promoted to network authority.

Show the provider-independent server identity, normalized HTTPS target and
credential name in the local review. The host reads the value immediately
before the admitted header construction. Missing/locked custody, stale
approval or an unreadable authority store yields a content-free typed
refusal before egress. Logs, public JSON, list/export views, config,
IPC and event data contain no values or keychain account identifiers.
Portable config holds only the typed reference. Only the trusted transport
can own the resolved header for the authorized request lifetime.

Record a durable intent before writing a new keychain account. Verify
readback and publish a new immutable binding revision before retiring its
predecessor. Withdrawal revokes dependent authority before native deletion.
Defer cleanup when the keychain is inaccessible. Retry cleanup only with
proven retired, unreferenced custody ownership. After a copied/restored
authority store, require new local review and fresh provisioning. Follow the
existing [credential lifecycle and recovery controls](../shared-core/provider-and-model-resolution.md#approval-and-credential-lifecycle)
where applicable. Stdio keeps its own consent and resolution chain.

The native service also holds a binding marker with the current opaque
account ID or a withdrawal marker. Admission compares it with the SQLite
decision before reading the value. Publish and verify the native marker
before the corresponding database decision. This keeps an older database
snapshot from reviving an earlier key when the previous account still owes
cleanup. An interrupted transition is handled through the recorded intent.

## Encrypted-file fallback — deferred past v1.0

There is **no** encrypted-file key store in v1.0. A headless/CI fallback for environments without an OS keychain is **reserved** for a later release, and when it lands it must use a **proper KDF** (e.g. Argon2id over a user passphrase) — Relavium does **not** hand-roll key derivation, so the earlier machine-secret-XOR scheme is explicitly off the table. For v1.0 the OS keychain is the only key store; where no Secret Service / keychain is available, the app surfaces an error rather than falling back to a hand-rolled file format (see [No silent plaintext fallback](#operational-notes)).

## Database passphrase (SQLCipher)

The global run-history database (`~/.relavium/history.db`) is encrypted with SQLCipher **on the desktop** (see [database-schema.md](../shared-core/database-schema.md)). Its passphrase is derived from the same stable machine secret combined with a keychain entry, so the database opens automatically on restart without prompting the user. The passphrase is set in the Rust `setup()` hook **before** the SQL plugin initializes — if it is not present when the database is opened, the open fails.

The **Phase-2 CLI does not use SQLCipher**: it opens the same `history.db` with `better-sqlite3` **unencrypted**, guarded by `0600`/`0700` OS file permissions ([ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)). Relavium-managed provider keys stay here in the OS keychain. The CLI accepts first-run declared `secret` inputs through bounded [non-TTY stdin](../cli/commands.md#relavium-run), rejects them in ordinary `--input` arguments, and persists their recorded input slots and input-node results as `{ secret: true, ref }` placeholders. The workflow definition snapshot faithfully records the parsed workflow and may contain other authored literals. This is a key-custody and input-slot guarantee, not a guarantee that the file contains no credentials or sensitive content, and [ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)'s note of 2026-09-14 says what it does hold: tool-I/O redaction is shape-based and applied upstream to event copies rather than by the bus, user-injected content (an `@`-attached file, `!`-shell output) is at rest as the user's own data, and a committed tier-3 run effect keeps its bounded result until that run's sweep. Session effect rows hold no result and never replay ([ADR-0098](../../decisions/0098-a-session-effect-row-holds-no-result-and-never-replays.md)); their physical erasure guarantee requires secure deletion and a successful WAL checkpoint, with busy-reader and pre-upgrade freed-page residuals stated in [effect-journal.md §11](../shared-core/effect-journal.md#11-secrets-what-a-row-may-hold). The two at-rest postures cannot share one file at the same path; reconciling cross-surface coexistence is a named Phase-3 follow-on (ADR-0050).

The [historical output/error guidance](../shared-core/database-schema.md#historical-output-and-error-data)
owns the separate limit for previously persisted secret-derived content and replay/resume;
current context qualification does not scrub or certify those records.

## Key custody and retained content

| Surface | Guarantee |
|---------|-----------|
| Frontend / WebView | Receives only a key hint (last 4 chars). Never the key. |
| Workflow / agent YAML (`.relavium.yaml` / `.agent.yaml`) | Relavium does not insert resolved provider keys; configured credentials use keychain references. Arbitrary authored strings may still contain pasted credentials. Serialization preserves values and drops comments; it does not scrub. Author MCP `env` credentials as `{{secrets.*}}` placeholders. The CLI's [bounded value-free review notices](../cli/commands.md#relavium-import--relavium-export) do not certify safe sharing or alter the admitted snapshot. |
| Declared workflow input slots and input-node results | A `secret`-typed value is represented by a masked `{ secret: true, ref }` marker in the run event/history fields that record those slots. This says nothing about independent authored literals, model/tool content, messages or other event fields; see [workflow inputs](../contracts/workflow-yaml-spec.md#inputs). |
| VS Code IPC (desktop-enhanced mode) | The VS Code extension is **standalone** and keeps its own keys in `vscode.SecretStorage`; the loopback desktop↔extension channel **never carries a raw key in either direction**. The handshake (dynamic port + bearer token) is canonical in [../contracts/ipc-contract.md](../contracts/ipc-contract.md#vs-code-mirror-loopback-http). |
| Tray / notifications | Never include secret material. |

## Operational notes

> **CLI MVP-2 step 2 accepted on development — 2026-11-10:**
> runtime resolution uses the
> [eligible standard-variable fallback](../contracts/config-spec.md#proposed-standard-environment-key-consent--mvp-2),
> with explicit Home/TTY-chat source consent and custom-endpoint exclusion.
> This qualifies older two-source shorthand below and changes no desktop key custody rule.

- **SQLCipher passphrase must be set before plugin init.** Derive it from a stable machine secret (not hardcoded) so restarts do not require a user prompt.
- **Capability gating.** Every keychain plugin call the frontend can trigger must be declared in the Tauri v2 capabilities manifest (`src-tauri/capabilities/`); a missing capability surfaces as a silent "not allowed" runtime error.
- **Linux dependency.** libsecret requires a Secret Service provider to be running; if none is present in v1.0, key storage is unavailable and the app surfaces an error (the KDF-based file fallback is deferred — see [Encrypted-file fallback — deferred past v1.0](#encrypted-file-fallback--deferred-past-v10)).
- **No silent plaintext fallback.** If the OS keychain cannot be used, the app surfaces an error rather than writing a key in the clear; it never hand-rolls an alternative key store. _(The CLI's run-time key resolver additionally falls through to the `RELAVIUM_<PROVIDER>_API_KEY` env var when the keychain is absent or unavailable — an env var is not an on-disk plaintext store, so this is not a plaintext fallback; the `provider set-key` **write** path still surfaces an unavailable keychain as a clean error.)_
- **CLI native diagnostics.** OS-keychain construction and get/set/delete failures become fixed,
  operation-specific errors. Native messages, account values and key values are not incorporated into
  those diagnostics, including verbose and JSON output. The original cause remains private to the
  process. Secret stdin follows the
  [CLI reader limit](../cli/commands.md#secret-stdin-limits).

## Phase 2 divergence

> Applies only to **Phase 2 cloud execution**. See [../../architecture/cloud-phase-2.md](../../architecture/cloud-phase-2.md).

In cloud mode, provider keys for cloud-executed runs move from the OS keychain to an AES-256-GCM-encrypted column in PostgreSQL, with the encryption key sourced from a server-side secret manager. Keys are decrypted in-process at call time, never logged, and never placed in queue (BullMQ/Redis) job payloads. Local-mode runs continue to use the OS keychain exactly as described above. The CLI and VS Code extension use their own platform stores (`@napi-rs/keyring` — not the archived `keytar`, see [ADR-0019](../../decisions/0019-cli-node-keychain-library.md) — and `vscode.SecretStorage` respectively); see [../cli/commands.md](../cli/commands.md) and [../vscode/extension-api.md](../vscode/extension-api.md).
