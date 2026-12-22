# Security Review

- **Status**: Accepted
- **Date**: 2026-06-03
- **Related**: [architectural-principles.md](architectural-principles.md), [error-handling.md](error-handling.md), [logging-and-observability.md](logging-and-observability.md), [code-review.md](code-review.md)

The binding security checklist for Relavium. Security is
[first-class, not an afterthought](architectural-principles.md#9-build-in-house-minimize-third-party-dependencies),
and [secrets never touch disk or the frontend](architectural-principles.md#6-secrets-never-touch-disk-or-the-frontend).
Any change touching the items below gets this checklist applied in
[code review](code-review.md). The canonical secret-handling flow lives in
[keychain-and-secrets.md](../reference/desktop/keychain-and-secrets.md) and is cited, not
restated, here.

## Keys and secrets (BYOK-local)

This section covers **BYOK-local** secret handling — the user's own provider keys on
the user's machine. It is **one of three** key-custody models. The canonical home for
all three — BYOK-local (OS keychain), BYOK-central (AES-256-GCM Postgres org vault), and
managed (KMS-backed key pools) — is
[key-management.md](../architecture/key-management.md); the managed model's security
surface is covered in [Managed mode (Phase 2)](#managed-mode-phase-2) below.

- **API keys live in the OS keychain** (macOS Keychain / Windows Credential Manager /
  libsecret) and are attached just before the HTTPS request — but *where* the raw key
  is read and attached is host-specific. On the **desktop**, the egress is delegated to
  Rust: the `llm_stream` command reads the key from the keychain and attaches the
  `Authorization` header inside Rust; the WebView-resident `@relavium/llm` adapter holds
  only a key *reference* and never sees the raw key. On **Node-style hosts** (CLI, VS
  Code extension host, Phase-2 Bun API) the adapter resolves the key and attaches it
  in-process, within the one trusted process. See
  [ADR-0006](../decisions/0006-os-keychain-for-api-keys.md) and
  [ADR-0018](../decisions/0018-desktop-execution-and-rust-egress.md).
- **Keys never leave the keychain boundary and never reach the frontend.** No key in a
  Tauri IPC payload to the WebView, no key in a Zustand store, no key in a React prop, no
  key in localStorage, no key returned from an IPC command. The frontend learns *that* a
  provider is configured, never its secret.
- **Relavium-managed provider keys are never stored as plaintext.** No such key in a config file, `.env` committed to git,
  `.relavium.yaml`, a log, or a DB column (the **desktop's** local DB is SQLCipher-encrypted;
  the **CLI's** `history.db` is unencrypted, guarded by `0600`/`0700` OS permissions per
  [ADR-0050](../decisions/0050-cli-history-db-at-rest-posture.md) — either way, secrets
  belong in the keychain, never a DB column). This is a key-custody control, not a claim that user content,
  event copies or retained run tool results contain no credentials or sensitive data; see
  [the history.db sitting](#sitting-historydb-at-rest--cr-71-cr-97-2026-10-02).
- Keys are never interpolated into error messages, the normalized `LlmError` (`.message` / `.code`), or
  the `node:failed` / `run:failed` events (see [error-handling.md](error-handling.md)). **This is a
  positive, *tested* obligation, not only a prohibition:** the `@relavium/llm` **per-adapter adapter tests**
  (each plants a secret in a vendor error and asserts the surfaced `LlmError` is secret-free), plus
  `llm-error.test.ts` for the shared `makeLlmError`→`scrubSecrets` backstop, assert that the resulting
  `message`/`code` is **secret-free** — no API key, no credentials-in-URL, no auth header, no token (a
  public endpoint URL is not itself a secret; a declared-but-untested "already
  redacted" invariant is a future leak). A secret that was *sent* (in a header, query string, or URL) must
  likewise be redacted from any provider response/error body before it reaches a log.
- **Audit the desktop Rust-delegated egress path.** On the desktop the LLM egress is a
  Rust command (`llm_stream`) that streams normalized chunks back over a
  `Channel<StreamChunk>` ([ADR-0018](../decisions/0018-desktop-execution-and-rust-egress.md),
  [ipc-contract.md](../reference/contracts/ipc-contract.md)). This is a sensitive IPC
  surface: a review must confirm the WebView passes only a key *reference*
  (`{ providerId, keyId }`), never the raw key; that the raw key is resolved and the
  `Authorization` header attached **only inside Rust** and is never persisted or logged;
  that the `Channel<StreamChunk>` carries **no secrets** (only provider response chunks);
  and that cancellation (the `AbortSignal`) aborts the Rust request cleanly without
  leaking key material.

## Managed mode (Phase 2)

Managed mode puts **Relavium's own provider keys** in the data path and proxies LLM
egress through Relavium's gateway, with metering and billing. This is a distinct security
surface from BYOK-local: the secrets are Relavium's, not the user's, and the gateway is
multi-tenant. BYOK-local is the only default; managed is opt-in (see
[product-constraints.md](../product-constraints.md)). Canonical homes are cited, not
restated, here.

- **Master key vault + per-provider key pools.** Relavium's master keys live in a
  KMS-backed vault and are issued to requests from **per-provider key pools** — never
  hard-coded, never in a config file, never in the SQLite/Postgres app schema as
  plaintext. See [ADR-0013](../decisions/0013-managed-key-vault-and-pools.md) and
  [managed-inference.md](../architecture/managed-inference.md).
- **No prompt logging by default — meter token counts, not content.** The metering path
  records token counts and usage metadata, **not** prompt or completion bodies. Prompt/
  response content is not logged, not persisted, and not retained by default. See
  [ADR-0015](../decisions/0015-managed-mode-data-handling-and-compliance.md).
- **Audit every key-leak surface.** None of these may ever contain a provider key or a
  prompt body: the **vault at rest**, the **gateway request path**, **metering rows**,
  **billing payloads**, and the **usage dashboard**. A review must trace data through each
  and confirm no key material and no prompt content lands there.
- **No Relavium/managed key crosses the `LLMProvider` seam.** A managed provider key is
  attached inside the gateway, on the outbound HTTPS request to the upstream provider only.
  It must never flow back across the `LLMProvider` interface toward the engine, IPC, the
  frontend, a store, a log, or a tool — same boundary discipline as a BYOK key, applied to
  Relavium's secret.
- **Gateway authn/z, per-account caps, and the kill switch.** Every gateway request is
  authenticated and authorized to a managed account; per-account usage caps are enforced;
  and the abuse **kill switch** can immediately cut off an account (see
  [ADR-0014](../decisions/0014-managed-metering-quota-and-billing.md)). A request that
  fails authn/z or exceeds its cap is rejected before any managed key is selected.
- **Multi-tenant isolation.** Tenant data is scoped by `org_id` and enforced with
  row-level security (RLS) so one account can never read another's keys, metering, or
  billing rows.

## Chat mode (`AgentSession`) and security scope

A conversational [`AgentSession`](../reference/contracts/agent-session-spec.md) is a
first-class engine entry point ([ADR-0024](../decisions/0024-agent-first-entry-point-agentsession.md)),
not a separate trust domain. It runs on the **same** substrate and therefore inherits this
entire checklist with **no chat-specific exception**: provider keys stay in the keychain
and are attached exactly as above (the chat surface holds only a key reference), the
session runs under the same filesystem **scope tier**, `run_command` uses the same
`allowedCommands` allowlist (exact-match, below), and no secret ever reaches the frontend.
A chat-only relaxation of any rule here is a security violation, not a feature — with the one exception [ADR-0118](../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) records: where a person is present, an allowlist miss for `run_command` is a request to them (a card), not a refusal, and nothing runs in `auto` without the person's approval: a remembered grant that is fresh or an exact command approved for the session runs unasked, anything else (a command the repository's allowlist admits included) shows a card, and a *Once* answer to that card runs the command too.

- **Conversational content is the user's data, not a managed secret.** What the user types
  into a session and the model's replies are persisted in `history.db` (SQLCipher-encrypted on
  the desktop; unencrypted, `0600`/`0700`-guarded on the CLI per [ADR-0050](../decisions/0050-cli-history-db-at-rest-posture.md))
  — that is user data under the user's control, not a key-custody concern, and
  it is **not** a violation of
  [secrets-never-touch-the-frontend](architectural-principles.md#6-secrets-never-touch-disk-or-the-frontend).
- **The real leak is a `secret`-typed input in a prompt.** non-negotiable #6 targets
  *managed* secrets — keychain keys and `secret`-typed inputs — which live below the seam
  and must never enter message history. The P0 leak closed by
  [ADR-0029](../decisions/0029-tool-policy-hardening.md) is a `secret`-typed **input
  interpolated into a prompt** (event-payload masking does not save you once it is in the
  prompt body); see the parse-time rejection rule under
  [Sandbox and tool policy](#sandbox-and-tool-policy-run_command-node-tools-secret-inputs).
- **The chat input layer (`@`-mention / `!`-shell) must reuse the audited boundaries, never fork them**
  ([ADR-0061](../decisions/0061-cli-input-layer-file-injection-and-shell-escape.md), 2.5.D). `@`-mention reads a
  file into the message through the **same** `FsCapability` `read_file` uses — the jail + the sensitive-read
  confidentiality floor (`isSensitiveReadPath`: `.ssh` / `.env*` / `.aws` / `.docker/config.json` / `.envrc` /
  `.dockercfg` / … — never listed nor read) + the binary/size guards; a user typing `@path` replaces the
  `confirmAction` prompt, **never** the floor. `!`-shell runs through the **one** `run_command` boundary via the
  additive `AgentSession.runUserCommand` (reusing `#runTurn`'s dispatch context verbatim): the allowlist is judged first;
  in a workflow (no approval regime) the allowlist is the only authority, a miss is refused and an empty set disables `run_command`; a plain, `--json` or one-shot surface has a regime whose hook refuses every governed call and hides the tool, so nothing runs there; and in an
  interactive chat a miss reaches the mode-aware `confirmAction` as a request (`ask`/`accept-edits` show a card, `plan` refuses,
  `auto` shows a card unless a remembered grant (and no file write a chat applied in the project since the grant, [ADR-0138](../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md)) or an earlier session answer pre-approved that exact argv; the repository's allowlist is not a pre-approval there —
  [ADR-0118](../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1), then `spawn`/`shell:false` (no
  metachar expansion). **`[chat].allowed_commands` defaults EMPTY, pre-approving nothing** — a non-empty chat default is the
  "chat-specific relaxation" this section forbids (`run_command` has no argument/file floor, so even a read-only default
  reopens `!cat .env`). Both inject their
  bytes as **UNTRUSTED, nonce-fenced, bounded** context. **Editing the chat `allowed_commands` set, the input-layer
  boundary reuse, or the read-side confidentiality floor is a mandatory-review trigger** (below).

## Network and outbound URLs (SSRF — four attacker-influenceable egress paths, all on one primitive; plus fixed-host transfers)

> [Offline dependency preparation](../reference/cli/offline-tools.md#prepare-dependencies)
> is a separate operator-confirmed transfer under [ADR-0268](../decisions/0268-scope-dependency-transfers-and-workflow-isolation-to-the-operation.md).
> Only the reviewed public package names and versions go to the fixed npm
> registry over validated HTTPS GET without credentials or redirects. Check
> workstation policy and current inputs before each connection. The private
> installer and command inherit no external network access.

> **Amended 2026-07-13 ([ADR-0071](../decisions/0071-models-dev-as-the-model-metadata-source.md)) — a FIFTH
> outbound path exists: the model-catalog refresh.** It is listed apart from the four below **on purpose**, and
> the distinction is the whole point of this section: the four paths are dangerous because **something other
> than Relavium chooses the URL** — a user config, an agent's YAML, a *model's* tool call. The SSRF primitive
> exists to defend that. The catalog refresh's destination is a **compile-time constant** (`models.dev`): no
> user, no agent, and no model can influence it, so there is no SSRF vector to range-block. It is the same
> category as the provider fetch of [ADR-0064](../decisions/0064-live-model-catalog.md) §9, not the same as
> `http_request`.
>
> The provider refresh is nonetheless **egress**, and this inventory is a closed list, so it is recorded here rather than left to
> be discovered. Its posture:
>
> - **HTTPS only**, to a fixed hostname; certificate validation never disabled. A **cross-host redirect is an
>   error, not a hop** — a 30x off `models.dev` fails the refresh rather than following.
> - **No user data, no key, no telemetry** — an unauthenticated `GET` of a public file. Nothing about the user's
>   session, keys, prompts, or machine leaves.
> - **Default OFF** (`[catalog] auto_refresh = false`), following [ADR-0068](../decisions/0068-full-screen-tui-renderer-ink7-harness.md)'s
>   opt-in-then-flip convention for a new surface. A **user-initiated** `relavium models refresh` may always
>   fetch — an explicit command is consent.
> - **Host-side only** (`apps/cli/src/engine/`). `packages/core` and the pure part of `packages/llm` keep **zero
>   platform imports** (CLAUDE.md rule 5); the merge stays a pure function taking data as an argument.
> - The response is **Zod-validated at the boundary** before it becomes a Relavium type — untrusted input, in
>   the same class as a provider's model list.
> - **Additive only:** a refresh can never leave a model *less* priced than the shipped snapshot did, and a
>   failed refresh is a **no-op**. This matters because pricing feeds a **safety control** (the ADR-0028 cost
>   cap): the guarantee is that a bad or hostile upstream cannot *lower* the floor the binary shipped with.
>
> A change that gives the catalog fetch a **non-constant** destination (a configurable mirror, a proxy setting)
> moves it into the four below and **requires the SSRF primitive** — that is a mandatory-review change, not a
> config tweak.

<a id="signed-catalog-egress"></a>

**ADR-0187 signed catalog and [ADR-0229 manual setup](../decisions/0229-publish-signed-setup-metadata-on-request.md).**
The legacy catalog path above remains separate. Manual signed setup
uses the fixed Relavium origin and host-derived object paths. An operator- or
organization-admitted mirror is a non-constant destination and uses the same
SSRF primitive as the paths below. Workspace, model and feed data supply no
catalog destinations. Requests use verified TLS, refuse redirects, carry no
credentials, user data or telemetry, and read bounded authenticated data.
The CLI host owns I/O. The verifier and core take typed data or host ports.
First-use disclosure, mirror admission, redirect/DNS/TLS enforcement,
revocation and generation install require a separate D64 security review.
The [live manual profile](../runbooks/operate-the-model-catalog.md#check-the-manual-release)
accepts setup metadata only on explicit update or offline import. It rejects
signed price rows and keeps bundled rates and operator overrides. Scheduled
downloads remain disabled. Full seed activation requires proof of local
offline pricing, rejection and recovery. Automatic refresh requires separate
qualification.
See [ADR-0187](../decisions/0187-model-catalog-is-independently-published-and-verified.md) and the
[catalog contract](../reference/shared-core/signed-model-catalog.md).

There are **four** existing outbound-URL paths (the fourth — the multimodal media `url` carrier — is now wired
host-side via [ADR-0043](../decisions/0043-media-egress-failover-rematerialization-ssrf.md)'s media egress —
`streamMediaBytes` for a media body, `fetchMediaBytes` for the rest; see the last bullet), and they share
**one** vetted SSRF range-primitive — never a second hand-rolled parser.
The **shared** rule (what every path runs through the one primitive) is the **range block**: reject
private/loopback/link-local/metadata ranges — `127.0.0.0/8`, `::1`, `10/8`, `172.16/12`, `192.168/16`,
`100.64/10` (CGNAT), `169.254/16` incl. the cloud metadata IP `169.254.169.254` (and the IPv6 forms that embed
those) — unless the caller has explicitly opted into a local endpoint, plus reject credentials-in-URL. The
**scheme** requirement is per-path, NOT part of this shared summary: each transport requires its own TLS scheme
(see the individual bullets below — e.g. provider `baseURL` / `http_request` / a remote MCP `url`). NOTE: the
shared primitive is the **range block**; the stronger **connect-by-validated-IP + per-redirect revalidation** is
wired for the media carrier, for the provider `baseURL` / `http_request`, and — since
[ADR-0088](../decisions/0088-the-mcp-boundary-is-hostile.md) §2.1 — for the MCP `http`/`sse` transports. The
one path that still cannot carry it is MCP `websocket`, whose SDK transport accepts no dialer; that transport
is therefore **narrowed to a local, opted-in endpoint** rather than left on a floor (§2.3).

- **Provider `baseURL`.** DeepSeek (and any OpenAI-compatible provider) is reached via a
  user-supplied `baseURL`. Never let an agent-config URL cause the engine to call an
  internal address with a real key attached.
- **The `http_request` tool.** *(Security tightening — ADR-0029(d), a public
  workflow-API tightening: cheap now, no workflow exists yet.)* Model-driven outbound HTTP
  runs the same range-block; in addition it is **HTTPS-only with exact-FQDN matching**
  against the tool's `allowedDomains`, and an **empty or absent `allowedDomains` ⇒
  deny-all** (symmetry with `run_command`'s `allowedCommands` "empty ⇒ disabled"). It
  carries no provider key or secret. `built-in-tools.md` stays a one-line pointer to this
  binding rule — not a second home. See
  [ADR-0029](../decisions/0029-tool-policy-hardening.md) and
  [built-in-tools.md](../reference/shared-core/built-in-tools.md).
- **MCP server URLs.** *(Security tightening — ADR-0029(d); network egress per ADR-0053.)* A network MCP
  (`http`/`websocket`) server URL is a second egress path, so leaving it scheme-checked-only while hardening
  `http_request` would be strictly worse. MCP server URLs run the **same** SSRF range-primitive (no second
  parser): private/loopback/link-local/metadata hosts are rejected and a remote host must use `https`/`wss`,
  unless the per-server `allow_local_endpoint` opt-in is set (which never relaxes the no-credentials check).
  **MCP is no longer an exception** ([ADR-0088](../decisions/0088-the-mcp-boundary-is-hostile.md) §2–§4,
  which closes what ADR-0053 §2 scoped out). `http`/`sse` take a host-injected validated `fetch`, so every
  request rides the connect-by-validated-IP hop and the DNS-rebind window is closed; a **redirect is refused**
  rather than re-validated, because an MCP server is the exact url its author declared; a **remote
  `websocket` is refused at admission**, since that transport can be neither pinned nor byte-bounded; and the
  `allow_local_endpoint` opt-in is one **bound** policy — the private-range and plaintext relaxations lift
  together, only for the authored `host:port`, only when it actually resolves private, and **never** for the
  link-local/cloud-metadata space. The transport vocabulary,
  the `allow_local_endpoint` host:port scope, and the `env`-injection scoping are specified in their canonical
  home — [mcp-integration.md](../reference/shared-core/mcp-integration.md); see
  [ADR-0029](../decisions/0029-tool-policy-hardening.md) for the rationale.
- **Media `url` carrier (multimodal — [ADR-0031](../decisions/0031-llm-seam-shape-amendment-multimodal-io.md) A7 / [ADR-0043](../decisions/0043-media-egress-failover-rematerialization-ssrf.md)) — a fourth path, now wired host-side.**
  A media `url` source (a provider-returned output URL re-hosted to a handle, or a user-supplied input URL) is
  fetched through the **host** media-egress port — `@relavium/db`'s **`streamMediaBytes`**, which writes the
  body straight into the store under a size ceiling, an idle deadline and the run `AbortSignal`
  ([ADR-0089](../decisions/0089-media-correctness-four-boundaries.md) §2), never an adapter and never a second
  parser. It is not a second primitive: it shares `connectValidated` with its whole-buffer twin
  `fetchMediaBytes` (DNS-resolve → validate-every-IP → connect-by-validated-IP → re-validate per redirect), so
  there is still exactly one place that decides whether an address may be reached. **A media `url` with no
  streaming hook wired is REFUSED**, not quietly whole-buffered — the fallback that would have re-opened the
  unbounded read does not exist. The CLI host wires it with **no local-endpoint policy at all** — the
  default-deny posture, which [ADR-0088](../decisions/0088-the-mcp-boundary-is-hostile.md) §4 expresses as an
  ABSENT `localEndpoint` rather than the old `allowPrivate: false` boolean, so there is no flag a later edit
  can flip to "private is fine, anywhere"; the engine owns the
  `maxBytes` size bound + the run `AbortSignal`. The shared primitive **has landed** (ADR-0043, tested), and
  so has the local-endpoint opt-in — as ADR-0088 §4's ABSENT `localEndpoint`, cited in this same bullet
  above. `MEDIA_URL_SOURCE_ENABLED` is therefore **`true`** (flipped at 1.AE per ADR-0043 §3): a `url` media
  part crosses the seam today. It is admitted and then **re-hosted**, not trusted — the engine pins it to a
  content-addressed handle at the dispatch boundary before anything reads it (`CR-54`), so the bytes are
  fetched exactly once, through the one vetted primitive, and no later reader re-fetches a pointer whose
  answer may have changed. *(This clause previously claimed the flag was off. It had not been off since
  1.AE — a control asserted in a document with nothing behind it, which is the pattern the media-bytes
  sitting exists to catch.)*
- **The check and the connect must see the same address (no TOCTOU).** The primitive resolves the
  hostname, validates **every** resolved IP against the range-block, and then **pins the connection
  to a validated IP** (connect-by-validated-IP / a lookup-pinned HTTP agent). Validating one
  resolution and letting the HTTP client re-resolve at connect time is the DNS-rebinding window —
  an attacker-controlled DNS answer can pass the check and then point the actual connection at a
  private address. Redirects re-run the full resolve-validate-pin cycle per hop.
- All provider calls are HTTPS; we do not disable TLS verification. *(Per-host/per-provider TLS granularity
  is a deferred draft-proposal, not a current rule — see [deferred-tasks.md](../roadmap/deferred-tasks.md);
  the global never-disable stance holds until a private-CA self-hosted consumer needs an opt-IN behind a
  fresh ADR.)*
- Outbound requests carry the AbortSignal and a timeout; a hung provider must not pin a
  worker open.

## Media byte delivery (`read_media`, Range, `save_to`, upload)

Media artifacts are served back to a surface (e.g. the desktop WebView) only through the **one bounded
`read_media(ref)` gate** ([ADR-0032](../decisions/0032-desktop-rust-media-de-inline-amends-0018.md)) — never
a second raw static-file mount, and **never with symlink-following on**.

The [shared ancestor and CAS physical-containment contract](../reference/shared-core/built-in-tools.md#shared-ancestor-resolution)
refines Node host path handling under ADR-0105. These controls assume owner-controlled storage/cooperating hosts,
not a race-free hostile parent-swap jail. Bounded delivery, cancellation and maintenance below remain acceptance
obligations; Step 2 physical containment alone does not satisfy Step 6/ADR-0106. A review of any byte-delivery
or upload surface must confirm:

- **Range/offset is validated, fail-closed.** A `Range`/offset is rejected if negative, reversed
  (`end < start`), or out of bounds against the known `byteLength` — a raw `parseInt` with no bound check is
  a concrete DoS / out-of-bounds-read surface. Serve only the validated window; never trust a client-supplied
  size.
- **Bodies stream and are size-bounded.** Neither a download nor an upload reads the whole body into memory;
  delivery streams from the store and an upload enforces a maximum size — bytes never buffer fully in the
  engine/process (the de-inline + handle discipline of
  [ADR-0031](../decisions/0031-llm-seam-shape-amendment-multimodal-io.md)/[ADR-0032](../decisions/0032-desktop-rust-media-de-inline-amends-0018.md)).
- **`read_media` is session-scoped** (the scope-set authz of ADR-0031/0032): a session may read only a handle
  it produced or explicitly received — "know a sha256" is not authorization. The Rust CAS / file layer
  resolves paths with `realpath` + `commonpath` **fail-closed** (no path-traversal; symlinks off).
- **`save_to` writes are jailed identically** ([ADR-0044](../decisions/0044-media-access-governance-read-media-save-to-cost.md)
  §2). An `output` node's `save_to` is a write of model-produced bytes to a **relative** path; the
  platform-pure engine resolves the path (only `{{ run.id }}` in scope) and the single produced handle to
  bytes, then hands `(relativePath, bytes)` to a **host media-write port**. The host enforces the same
  fail-closed discipline as the read gate: reject an absolute / drive / UNC / `..` path; `realpath` the scope
  root; verify the deepest existing ancestor is within the root **before** any `mkdir`/write (a symlinked
  ancestor that escapes is caught before anything is created outside the root); refuse a symlink at the final
  component; publish atomically (temp + `rename`, which never follows a final-component symlink). The engine
  never does filesystem I/O and never knows the scope root.

*(Not yet built for the surface — these are binding acceptance criteria for the `read_media` / Rust-CAS
workstreams, 1.AF/1.AH. The `save_to` host write port + its jail land in 1.AF (`@relavium/db`'s
`createFilesystemMediaWrite`); the surface rendering is 1.AH.)*

### Sitting: prompt and trust provenance — `CR-01`–`CR-03`, `CR-10`–`CR-17` (2026-09-06)

The phase-2.6.5 prompt/trust-provenance sitting
([phase clause 7](../roadmap/phases/phase-2.6.5-core-reliability-remediation.md)). The threat is **text that
arrives as data and is read as instruction**: a tool result, a model-written compaction summary, an MCP
server's tool description, another node's output. The `system` role is the boundary — everything with
authority is on one side of it, and everything a model or a server produced is on the other.

| Control | Adversarial test |
|---|---|
| `system` is constructible ONLY from authored sources — the type system, not a convention | `authored-system-prompt.test.ts` — "the agent arm reads the agent's prompt and the node's append, and nothing else", "the engine arm takes a prompt IDENTITY, never text", and "a dynamic string is not assignable to the brand — the type-level half" |
| A hostile compaction summary — text the MODEL wrote — lands in a user part and never in `system` | `authored-system-prompt.test.ts` — "places the summary at the head of the FIRST user message", "the system prompt has ZERO occurrences of the summary", "the block announces itself as data, in-band"; and the edge case that would otherwise drop it silently, "with no user-role message it makes one, rather than leaving the summary out" |
| The same holds across a RESUME, where the summary arrives from storage rather than from the turn | `agent-session.test.ts` — "after a RESTORE the bytes are in a user part and ZERO times in `system`", plus "the granted tool set is byte-identical however the summary is mutated" (a summary cannot widen what the model may do) |
| An untrusted `run.outputs` reference cannot resolve into the system role | `agent-runner.test.ts` — "never resolves an untrusted run.outputs reference into the system role (ADR-0038)" |
| An engine-authored preamble never presents as the user | `agent-turn.test.ts` — "carries an engine-authored preamble that never presents as the user (the `CR-13` trust rule)" |
| A tool result is MARKED untrusted at the boundary, and a bare value is rejected rather than assumed safe | `untrusted.test.ts` — "detects a wrapped value and rejects a bare one"; `registry.test.ts` — "dispatches read_file and returns mapped output + untrusted result + sanitized events" |
| Untrusted data cannot reach the prototype chain of the expression scope | `sandbox.test.ts` — "a __proto__ key in untrusted scope data cannot pollute the prototype chain" and its deep variant |
| A refusal names a POSITION, never the authored value — an authored string has no charset or length bound and would ride an event and a log | `dag.test.ts` — "locates the offence POSITIONALLY and never echoes the authored tool value" |
| A durable-append gap fails the engine's next ask CLOSED rather than continuing on a log it cannot trust | `m2-e2e-harness.e2e.test.ts` — "append audit: a LOST non-terminal write makes the engine's next ask fail closed (CR-10 acceptance)", with "an ordinary SEQUENTIAL run already overlaps nothing (CR-10 baseline)" as the control |

**What the sitting produced.** No new finding — and that is a claim this sitting can make only because the
controls above are each pinned by a test that fails when the control is removed, several of them written
BECAUSE the original claim was false: `CR-13`'s preamble presented as the user until the test above existed,
and `CR-10`'s fan-out assertion had to flip (`m2-e2e-harness.e2e.test.ts` — "the assertion that flipped").
The one weakness recorded rather than closed: the brand is a compile-time guarantee, and
[ADR-0081](../decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md) §1 names
**two residual forging forms the lint fence does not catch**. `tools/lint-fixtures/assert-fence.mjs` says so on
every run rather than reporting the fence airtight, and it fails if the fence starts catching one of them —
so the ADR's stated bound cannot drift out of date silently in either direction.

### Sitting: the hostile MCP boundary — `CR-40`–`CR-42` (2026-09-06)

The phase-2.6.5 hostile-MCP sitting
([phase clause 7](../roadmap/phases/phase-2.6.5-core-reliability-remediation.md)), covering `W4`. The threat
model is [ADR-0088](../decisions/0088-the-mcp-boundary-is-hostile.md): an MCP server is not a library, it is a
remote party that chose its own name, its own tool names, its own schemas and its own descriptions, and it can
change all of them between two calls. Recorded after the wave merged (2026-09-01) rather than with it.

| Control | Adversarial test |
|---|---|
| A DNS answer that rebinds between validation and connect cannot land — the dial carries the validated address | `mcp-fetch.test.ts` (rebind); `mcp-servers.test.ts` — the dialer is handed over and one window covers preflight + connect |
| A redirect is refused rather than followed, including to a sibling port | `mcp-fetch.test.ts` (redirect, sibling port) |
| A local opt-in cannot be aimed at a cloud metadata endpoint | `content.test.ts` — AWS IMDS v6, Alibaba |
| A remote `websocket` server is refused at admission, not mid-session | `mcp-servers.test.ts` — "REFUSES a remote websocket outright, naming the transport that carries it safely", with two controls that stop the refusal being a blanket ban: "still permits a LOCAL opted-in websocket" and "RESOLVES a local websocket and refuses a name that answers PUBLIC". The remedy is stated in the `W4` register rather than left for a user to discover |
| A server's ingress is bounded at two levels, and PAGING STOPS at the bound instead of looping | `ingress-bounds.test.ts` — the measured 50 000-tool catalogue, refused; the paging-stops group; the allowlist-behind-decoys case |
| A tool DEFINITION is untrusted presentation: control/bidi bytes are sanitized at discovery, INCLUDING inside the schema, and semantic fields fail closed | `tool-mapping.test.ts` |
| The model is TOLD a tool description came from a server, so a description cannot impersonate the operator | `agent-session.test.ts` — "prefixes an MCP tool's description with a provenance line" and "states the provenance even when the server supplied NO description" |
| A cross-layer or same-layer tool-name collision is refused rather than resolved silently | `resolve.test.ts` |
| A connect that never settles is bounded, and the cancellation reaches the server | `deadlines.test.ts` — a transport whose `start()` never settles; `network-adapters.test.ts` — a real `McpServer` observing its own cancellation |
| A creation-owned local MCP root is stopped and its actual close is joined on termination | `mcp-orphan.e2e.test.ts` exercises the production native creation-owner/invocation finite-exit path; `tools/cli-smoke/check.mjs` drives a real signalled `agent run` subprocess. PID-root custody is not universal descendant containment. |

**Current control pointer correction — 2026-10-18:** the MCP-orphan harness now
uses the production native creation owner and original invocation termination
path. The superseded standalone signal guard is removed. This updates the current
control inventory; it does not re-execute or widen the historical W4 sitting.

**What the sitting produced**, recorded because a sitting that finds nothing is usually a sitting that did not
look: the wave's own review found **five merge blockers** in `W4`, all reproduced and fixed before it merged,
and one register row named a test file that contained no such test (`#208`'s client-version row pointed at
`errors.test.ts`, which has no version test — nothing covered it until the PR #87 review said so). Three
weaknesses stay open and are in [deferred-tasks.md](../roadmap/deferred-tasks.md) rather than implied here:
the admission and the dialer canonicalize a url differently (fails closed, so it costs usability not safety);
the MCP hop does not go through `withEgressTimeout`; and `allow_local_endpoint` may still name a host whose
resolution a LAN-adjacent attacker steers — narrowed by the dialer's refusal of a public or metadata answer,
not eliminated.

### Sitting: media bytes — `CR-50`, `CR-53`, `CR-54` (2026-09-02)

The phase-2.6.5 media-bytes security sitting
([phase clause 7](../roadmap/phases/phase-2.6.5-core-reliability-remediation.md)). Each line below names the
control and **the adversarial test that exercises it** — a reviewer's assurance is not an entry.

| Control | Adversarial test |
|---|---|
| A public target that REDIRECTS inward is refused, and the inward hop is never dialled | `media-egress.test.ts` — "a public first hop that redirects to a private host is blocked on the STREAM path too" (`169.254.169.254`; control-verified — the same request succeeds when that host resolves public, so the refusal is the private-ness) |
| A redirect that downgrades to `http://` is refused on the streaming path | `media-egress.test.ts` — "a redirect to a non-HTTPS target is blocked on the STREAM path too" |
| The dial carries the VALIDATED address, so a rebinding answer between validation and connect cannot land | `media-egress.test.ts` — "the connection is pinned to the VALIDATED ip, not re-resolved" |
| A body that never ends is abandoned; a body over the ceiling is cut off rather than completed-then-rejected | `media-egress.test.ts` — "ABANDONS a stalled body", "ABORTS mid-flight when the ceiling is crossed" |
| A url's bytes cannot change between two readers of the same run | `engine.test.ts` — "the scope and the durable record carry the SAME handle" and "a `save_to` output writes the SAME bytes the durable record names", both against a host that returns DIFFERENT bytes on a second fetch |
| An untrusted producer cannot compel unbounded egress from one node output | `engine.test.ts` — "REFUSES a node output with more media parts than it will re-host, before fetching any" |
| A failed pin names its reason without leaking the url | `engine.test.ts` — "a failed pin fails the NODE with an actionable reason": asserts the reason IS present and the host is NOT |
| Knowing a sha256 is not authorization | `builtins.test.ts` — "denies (media_scope_denied) when the scope is NOT in allowedScopes", asserted before any delivery |
| A tool cannot put raw bytes into a durable position | `DurableMediaPart` makes the attachment channel handle-only **by type**; `builtins.test.ts` — "never delivers bytes itself — the attachment is a HANDLE, and `readRange` is never called" |

**Two findings the sitting produced, both fixed in the same wave rather than filed:** the streaming egress
was only tested against refusals decided BEFORE a connection opens, so the redirect-based bypass — the one
an attacker actually reaches for — was untested on the newer path; and this document claimed a user-supplied
`url` media source stayed feature-flag-OFF, which had not been true since 1.AE (see the SSRF section above).
Both are the same failure: a control believed rather than measured.

### Sitting: provider and config trust — `CR-80` (2026-09-06)

The phase-2.6.5 provider/config-trust sitting
([phase clause 7](../roadmap/phases/phase-2.6.5-core-reliability-remediation.md)). The threat is a **stored
row the user no longer remembers writing**: a custom `base_url` is persisted once and then read on every
invocation, so a value that was safe when it was typed decides where prompts and API keys go forever after.
Each line names the control and **the adversarial test that exercises it**.

| Control | Adversarial test |
|---|---|
| A rejected custom endpoint NEVER falls back to the official API — the provider refuses instead | `providers.test.ts` — "`CR-80`: a bad (private) custom base_url FAILS CLOSED": asserts the call throws **and** that a stubbed GLOBAL `fetch` recorded zero requests |
| The refusal names the URL's shape and the remedy, and never echoes an embedded credential | `providers.test.ts` — "`CR-80`: the refusal names the URL SHAPE and the remedy": asserts the username and password of `https://alice:hunter2@10.0.0.5/v1` are both absent from the message |
| An `InvalidBaseUrlError` cannot carry `user:pass` even when constructed directly | `openai.test.ts` — "redacts embedded credentials from InvalidBaseUrlError — never leaks user:pass into the error" |
| A bad `--base-url` is refused at the door, before it can ever be stored | `provider.test.ts` — "rejects a non-HTTPS or malformed --base-url (exit 2)" and "rejects a private/loopback or credential-bearing --base-url (fail-fast SSRF, exit 2)" |
| A URL carrying control/bidi characters is neither stored nor echoed back | `provider.test.ts` — "add --base-url REJECTS a control/bidi-bearing URL at the door (never stored or echoed)" |
| A custom endpoint cannot be attached to a provider whose dialect is not OpenAI-compatible | `provider.test.ts` — "refuses a custom --base-url on a NON-OpenAI-compatible provider (anthropic/gemini, exit 2)"; `providers.test.ts` — "SKIPS a custom base_url on anthropic/gemini" |
| A custom endpoint's egress rides the SSRF-validated fetch, not a raw one | `providers.test.ts` — "routes a CUSTOM openai-compatible base_url through the injected validated fetch": asserts the custom host IS dialled and `api.openai.com` is NOT |
| A caller-supplied transport option cannot re-point a provider's base URL or key | `gemini.test.ts` — "strips httpOptions from providerOptions to prevent SSRF via baseUrl redirect" and "strips a caller-supplied httpOptions from the Imagen config" |
| A provider key never reaches an error message, and no nested field carries it either | `providers.test.ts` — "REDACTS the key from a failing-ping message (never the full key, keeps the last-4 hint)" and "does not attach the error as a cause (no nested field a --verbose render could leak)" |
| A key is never read from an interactive terminal, where it would land in shell history | `provider.test.ts` — "refuses to read a typed key from an interactive TTY (errors with a pipe hint, exit 2)" |

**What the sitting produced.** `CR-80` itself was a fail-open **defended by a comment**: the `catch` said
"refuse the custom endpoint, keep the default adapter", which reads as a refusal and is a fallback to
`api.openai.com`. The finding under it is the test. The case was pinned by
`expect(resolver.resolveProvider('openai')).toBeDefined()` — an assertion a REFUSING adapter satisfies just as
well as a fail-open one, so the test could not distinguish the defect from the fix and passed either way. **An
assertion that both the vulnerable and the corrected implementation satisfy is not coverage of that control**,
and it is the same failure the media-bytes sitting recorded in different words: a control believed rather than
measured. The rewritten test stubs GLOBAL `fetch` — not the injected one — because a fallback to the official
endpoint would leave an injected recorder empty too, and the test would have passed for the wrong reason a
second time.

A sweep of the rest of the provider/config path for the same shape found **no second instance**: the key
resolver returns `undefined` for genuine absence and re-raises a non-`KeychainUnavailableError` binding fault
rather than reporting "no key", the `--pricing-url` and `--base-url` parsers throw rather than defaulting, and
`validated-fetch.ts` normalises every escaping error to one reason-only `SafeEgressError` rather than
continuing. Those are recorded here as checked, not assumed.

### Sitting: `history.db` at rest — `CR-71`, `CR-97` (2026-10-02)

W7 step 4's implementation sitting covers model-issued session tool results, durable effect evidence and
its disclosure/retention boundary. Independent acceptance review rounds are recorded at step closure. The
threat is sensitive output recoverable from an unencrypted local database, plus an undisclosed external effect
whose only durable evidence disappears during resume. Keychain custody alone addresses neither threat.

| Control | Adversarial evidence |
|---|---|
| A session result is never serialized, retained, decoded or replayed; run replay is unchanged | `session-effect-journal.test.ts`, `effect-journal-store.test.ts` and `session-effect-privacy.test.ts`: throwing serializers, planted malformed legacy results, exact matching prepare refusal, run replay and committed-NULL refusal controls |
| Legacy clearing preserves state/digest/attempt and follows high-water initialization | `session-effect-privacy.test.ts`: real 0016 upgrade, orphan/unresolved/hidden one-shot rows, unchanged run result and next durable key after sweep |
| Secure deletion AND an after-commit TRUNCATE checkpoint protect post-upgrade freed bytes | Real-file main/WAL scans while the connection remains open; live reader defers erasure, then an empty sweep completes it. Mutations turning secure deletion off or skipping checkpoint both fail the byte assertions |
| Disclosure reads all history and effect metadata in one owned transaction | `session-effect-disclosure.test.ts`: completed empty final behind compaction, concurrent completion on another SQLite connection, corrupt transcript refusal, schema-valid missing/orphan/abandoned terminals, shared completed-turn proof and native/Drizzle outer-transaction refusal. Removing the owned read transaction fails the snapshot assertion |
| Usable input setup and displayed disclosure precede deletion of exactly captured committed evidence | `effect-retention.test.ts`, actual `chat-effect-activation.test.ts`/`drive-home.test.ts` resume/reseat drivers, mounted `chat-app.test.tsx` and `home-effect-activation.test.ts`: actual normal Ink non-TTY/raw-mode failures, first disclosure frames and output close/error before/during acknowledgement; pending/failed render acknowledgement, native stderr callback/state/error/close and delayed-delivery controls, raw Ctrl-Z ownership on inline/full-screen Ink, omitted publication, discarded delivery failures, stale callbacks, native pipe/FIFO backpressure with Ctrl-C, late delivery success/error after actual database close, mounted Home cancellation during pending MCP teardown, discarded builds, exit during publication/delivery/acknowledgement and later commits retain evidence |
| Captured identity and current-state predicates prevent destructive sweep races | Native SQLite post-read commit, state change, foreign session and same-id replacement controls; all chunks roll back on a late refusal. Removing the captured effect-address predicate deletes the replacement and fails the assertion |
| Errored, aborted and crashed turns do not silently lose committed effects | Real MCP + session/persister errored/aborted turns, a real SIGKILL after durable settlement before transcript persistence, disclosure once, then a greater durable key and silent completed-turn control |
| One-shot cleanup requires proven ownership and preserves unresolved effects | Actual `agent-run.test.ts` allocator/host success, failure, abort, teardown rejection and owned setup unwind; a refused collision reservation leaves the prior owner's committed row intact |
| Diagnostics and stored output do not escape into disclosure text | Fixed warnings on DB/read/sink failure, strict content-free snapshot and raw-result suppression; malformed attempt/name metadata is conservative rather than falsely reported as a completed or incomplete turn |

The byte claim starts with the upgrade and requires a successful checkpoint. A busy reader can leave old
bytes in the main file and WAL; pages freed before the upgrade are not retroactively erased. No `VACUUM`,
encryption or session-ownership decision was added. User text, `@` content, `!` output and run tool results
remain sensitive data at rest. The canonical scope is [effect-journal.md §11](../reference/shared-core/effect-journal.md#11-secrets-what-a-row-may-hold),
with the two accepted residuals in [deferred-tasks.md](../roadmap/deferred-tasks.md).

[Step 4 round 1](https://github.com/HodeTech/Relavium/blob/f267bb0d4e9a4b4e2b51cb2c44ff744284d5228a/docs/reviews/2026-10-02T08-05-02-w7-step-4-round-1-review.md) independently reproduced
premature deletion before the standalone Ink mount. The correction separates session opening from mounted
activation and propagates driver activity into reconciliation.
[Round 2](https://github.com/HodeTech/Relavium/blob/f267bb0d4e9a4b4e2b51cb2c44ff744284d5228a/docs/reviews/2026-10-02T08-48-12-w7-step-4-round-2-review.md) independently reproduced activation before passive input
setup and before the notice was drawn. Usable setup, render acknowledgement and observed renderer lifetime
now guard deletion; actual Ink and Home frame tests verify the boundary.
[Round 3](https://github.com/HodeTech/Relavium/blob/f267bb0d4e9a4b4e2b51cb2c44ff744284d5228a/docs/reviews/2026-10-02T09-24-27-w7-step-4-round-3-review.md) then verified schema-valid incomplete-call
attribution and unwritable-output acknowledgement. Completion now uses the shared structural projector;
render acknowledgement observes the exact Ink output and its lifetime. Pending Node error delivery retains
its owned sink through safe listener release.
[Round 4](https://github.com/HodeTech/Relavium/blob/f267bb0d4e9a4b4e2b51cb2c44ff744284d5228a/docs/reviews/2026-10-02T10-04-04-w7-step-4-round-4-review.md) verified headless native stderr delivery failures and an inline
notice consumed during Ctrl-Z suspension without any disclosure frame. Native stderr acknowledgement now
precedes deletion; terminal ownership covers notice insertion and render acknowledgement across suspension.
Real owned-worker STOP/CONT controls pass.
[Round 5](https://github.com/HodeTech/Relavium/blob/f267bb0d4e9a4b4e2b51cb2c44ff744284d5228a/docs/reviews/2026-10-02T10-36-22-w7-step-4-round-5-review.md) independently verified blocked native stderr
preventing headless Ctrl-C teardown and late Home acknowledgement deleting evidence during canceled-session
MCP teardown. Headless activation now races an owned interrupt with permanently disarmed ownership; Home
requires a running session outside teardown. Native pipe/FIFO before/after controls and late callback
regressions pass.
[Round 6](https://github.com/HodeTech/Relavium/blob/f267bb0d4e9a4b4e2b51cb2c44ff744284d5228a/docs/reviews/2026-10-02T10-57-58-w7-step-4-round-6-review.md) accepted the complete step and every correction.
Independent native late-settlement/actual-database-close, byte-erasure, high-water, structural attribution and
atomic-sweep probes pass. Command teardown is guaranteed independently of the inherited native stdio drain
that can delay natural bin exit. Step 4 is closed; whole-wave closure remains pending.

### Wave 2 sittings — filesystem, secrets and config (2026-10-13)

Four **new** STRIDE-lite sittings review product bytes at `3a6f3cc4`, with the
reviewed scope revalidated unchanged at `474b42f3`. The existing
[hostile-MCP sitting](#sitting-the-hostile-mcp-boundary--cr-40cr-42-2026-09-06)
is reused as the fifth threat class, with fresh current regressions. These are
threat reviews; final whole-wave gates have separate attribution in the
[Wave 2 certification checkpoint](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#step-8-certification-checkpoint--2026-10-13).

**Filesystem/path jail: clean.** The review traced invocation-only root authority,
narrowing selectors, credential discovery pruning, shared ancestor/environment
policy, actual catalog pre-open containment, native save-to/CAS operations,
bounded media fd reads and temporary/native iterator ownership. Forty-two complete
files passed **775 tests**, with two existing Windows-only skips on macOS. Separate
source-alias executions overlap and are not added to that total. Host checks assume
cooperating, owner-controlled storage; they provide neither hostile same-user
parent-swap isolation nor an OS subprocess jail. Windows retains its profile/ACL
assumption. The scratch descriptor is a prerequisite, not a shipping ordinary-chat
allocator or completion of Phase 2.6.N. Structural format recognition is not
playback, malware inspection or general media-read activation.

**Secrets input: clean.** Sixteen complete files passed **768 tests**, zero skips:
fixed native-bridge diagnostics with private causes, the 65,536-byte owned-chunk
reader, actual provider/run/gate consumers, Boolean flag forwarding, pre-service
typed admission, native SQLite masked slots, fresh stdin resupply, consumed-pipe
consent refusal and finite opaque-query scrubbing at actual human/JSON/verbose
renderers. Mock Entry failures do not certify a real locked/native-load keychain.
Stalled reads/returns have no deadline; provider/gate prior-history prerequisites
differ from first-run admission. Snapshot literals, arbitrary retained content and
finite scrub limitations remain explicit.

**Secrets at rest: clean.** Direct-source execution passed **770 tests in thirty
complete files**, zero skips: 764 permanent cases plus six independent native legacy
export/permission probes. The review followed faithful augmented snapshots and
value-free warnings, declared input masking, producer→SQLite→export structural
refusal, session-effect disclosure/retention, native metadata admission, temp
recovery and dormant header projections. It independently audited the complete
41-control remote secrets artifact at `01259d12`. History remains unencrypted;
user/assistant text, attachments, shell output, snapshots and run results may hold
secrets. Logical header clearing is not physical erasure. Existing post-upgrade
secure-delete/checkpoint and busy-reader/pre-upgrade byte limits remain unchanged.

**Config trust: clean.** Two fresh complete-file cohorts passed **647 tests in
thirty files** and **233 in five files**, zero skips. They cover invocation/config
separation, shared declared-env controls, collision refusal, MCP consent, taint
context positives, all seventeen current MCP test files, actual SDK handshake and
owned-process teardown, plus approval-preview secrecy (#91), atomic persister
failure (#228) and actual run TUI injection (#56). The four display boundaries—run
TUI, final summary, universal error renderer and human-gate card—have hostile and
benign controls. Human sanitization and machine escaping remain distinct, with the
documented lossy error projection. Reused W4 coverage does not claim a new per-file
adapter threshold. G31's native DNS resource limit is filed, not repaired; redirect,
remote-WebSocket and local-name/canonicalization qualifications remain recorded.

Focused counts overlap other reviews; ordinary built imports retain their earlier
author-build attribution. No provider/keychain/user-history access or paid request
was used. These sittings do not substitute for final fresh build, CI, native Windows,
bare/enforced coverage, physical mechanism evidence or independent whole-wave rounds.

### Sitting: Wave 3 declared-source secret flow — ADR-0113 (2026-10-16)

A NEW independent cumulative sitting is **clean** at `5d8c0b0c`. The parent reads
the full report and joins its mandatory checklist with the separate two NEW
complete correctness rounds in the [Step 3 acceptance register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-3-acceptance--2026-10-16).
Earlier nonclean and interrupted sittings remain nonclean/incomplete; they are
not inherited as acceptance.

| Reviewed control | Actual evidence |
|---|---|
| Owned source classification and raw-value exclusion at actual producers | Existing linear graph, frozen definitions shared by analysis/resolution, immutable input membership, fresh/resume/quoted preparation and caller-mutation regressions |
| Public text and isolated VM consumers | Whole-template refusal before capabilities/defaults, required empty-text metadata, actual QuickJS/standard handlers, private transport, original deadline, result/error parity and finite observed-access controls |
| Real persistence and meaningful positives | Actual CLI host + file-backed SQLite; exact clean event/step/run outputs, nonempty scans of all three required columns, downstream gates and same/fresh-engine resupply |
| Load-bearing controls and baseline provenance | Independent inspection of nine fixed/removal/restored cohorts / 27 zero-unhandled receipts and retained baseline source/native identities; author execution and reviewer inspection remain distinct |

Fresh reviewer execution passes **19 files / 1,156 tests**, zero skips. Nine former
primitive discrepancies now require actual baseline equality. No unresolved
confidentiality, private-arm or ambient-authority finding is verified. Unchanged
provider/keychain/network/desktop paths are explicitly not newly recertified;
no real key, provider request, network target or production storage is exercised.
Optional external tool provenance remains unverified with no current mapping
producer. Raw trusted inputs/resolvers/custom executors and arbitrary/historical
content retain their documented limits; no universal content scrubbing, history
rewrite or attempted-access detector is claimed. Exact contracts remain in the
[expression specification](../reference/shared-core/expression-sandbox-spec.md#secret-context-boundary).

### Sitting: Wave 3 tool admission and alias-safe projections (2026-10-16)

A NEW independent cumulative sitting is **clean** at `25cac33a`. Fresh execution
passes **18 files / 680 tests**, zero skips. The parent reads the full report and
its subsequent two-document revalidation through `fd54e22a`; all 46 production/test
TypeScript paths, including nineteen production files, retain identical bytes.
The revalidation executes no new tests. The [Step 5 acceptance register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-5-acceptance--2026-10-16)
joins this sitting with the two separate new complete correctness rounds.

The sitting traces effective UTF-8 argument admission before approval/effect/host
work, all four ancestor-path guards, secret/media projections, actual reference
replay and native SQLite digest distinctions, immutable filesystem authority,
conditional HTTP host wiring, actual Git gate denial and cancellation tails.
It independently inspects all 31 retained local causal source hashes; it does not
claim new mutation execution. MCP private deduplication remains distinct from
persisted consent authority. Deliberate sanitized-digest equality, string-result
in-memory limits, optional unproduced tool provenance and arbitrary content retain
their documented qualifications. No universal secret scrubbing, OS isolation,
new network authority, provider/keychain operation, paid request or platform
recertification is claimed. Full-wave publication remains Step 19.

### Sitting: Wave 3 pure process and discovery boundaries (2026-10-16)

A NEW independent cumulative sitting is **clean** at `f3cab0db`. Fresh execution
passes **14 files / 340 tests**, plus one acceptance-tool test, with zero skips.
The parent reads the full report. The [Step 6 acceptance register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-6-acceptance--2026-10-16)
joins this sitting with the two separate new complete correctness rounds.

The sitting covers pure flag and filesystem-root syntax, exact secret forwarding,
fixed CLI diagnostics, public descriptor projection, kind-specific owner retirement,
reentrant cancellation and the one absolute fatal budget. Expiry does not grant
retirement or host-safe-close acknowledgement; finite cancellation still reaches
every live owner at zero remaining budget. Fourteen causal cohorts / 42 structured
runner receipts and two selected existing secret controls are independently audited,
including restoration and physical manifests. This audit is not new mutation
execution or a complete secret-control family capture. Actual native process,
terminal, sink and RunHandle/AgentSession adapters remain Step 8; installed package
and whole-wave claims remain their later gates. No provider, keychain, paid request,
new network authority or native-platform recertification is claimed.

### Sitting: Wave 3 guarded runtime and emitted package boundaries (2026-10-16)

A NEW independent cumulative sitting is **clean** at `6ffdd63e`. Fresh execution
passes **10 files / 391 tests**, with two established Windows-only skips, and
**86 tooling tests**, zero skips. The untouched compiled entry passes 175 native
controls plus four additional debug/JSON import-failure controls on macOS /
Node 22.23.1. All 24 emitted JS digests match the accepted artifact; all seventeen
external dependencies remain declared. The parent reads the complete report.
The [Step 7a acceptance register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-7a-acceptance--2026-10-16)
joins this sitting with both separate complete correctness rounds.

The sitting verifies exact scrubber/error-base extraction, root/leaf identities,
unchanged filesystem authority, admission before service composition, one offline
catalog attempt and current DB cutover, fixed literal loader edges and all-output
closure. Native witnesses remain observable after swallowed refusal and constrain
synthetic paths, network, subprocesses, output bytes and owned cleanup. It audits
eighteen direct causal receipts and fifteen selected physical phases, preserving
their different source/dependency and precommit scopes. It does not claim fresh
mutation execution or complete family capture. Existing finite redaction and
cooperating-host limits remain explicit. Installed tarballs, minimum/current
platform consumers, native owner/fatal integration, maps/custody and whole-wave
publication retain Steps 7b, 8, 9 and 19. No real provider, keychain, credential,
billing or release operation is performed.

### Sitting: Wave 3 installed-consumer lifetime and publication (2026-10-16)

A NEW independent affected cumulative sitting is **clean** at `c836ffe6`, after
the completed-consumer correction. Fresh execution passes **61 tooling tests**
and **nine independent copied-launcher refusal probes**, with zero skips. A real
copied SQLite addon loads only in the joined worker; its cleanup owner forbids
native loading. Wrong process/source/artifact/runtime identities, early success
followed by failure, oversized/symlink reports and required cleanup failure refuse.
Secondary cleanup or sink failure preserves Error/null/undefined primary outcomes.
The parent reads the complete report and both separate complete correctness rounds.

The sitting independently checks actual successful Windows/aggregate job logs,
the original remote tarball and all four strict public receipts. Public outputs
exclude private worker identities, support paths and synthetic request bodies.
Explicit environments, bounded shell-free processes, archive/source binding,
unchanged grant/custody policy and exact-count/restoration obligations remain.
The [Step 7 acceptance register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-7b-and-whole-step-7-acceptance--2026-10-16)
joins source and artifact evidence. This is not a new all-path generic review,
real keychain/provider exercise, full-CI claim or native fatal-owner integration.
Steps 8/9/10/19 and existing cooperating-host limits retain their distinct scope.

### Sitting: Wave 3 storage-origin and inert native foundation (2026-10-16)

Separate clean sitting at `e0a5ae19981e749a75455e6b5698c806d9f1c674`, independent
of the two complete cumulative correctness rounds. All **26 full files / 525 tests**
pass without skips; five additional independent probes cover private-origin
cloning, foreign client substitution, hostile reflection and inert imports.
The sitting inspects the retained eleven local controls and all 33 completed
zero-unhandled receipts, preserving selected/uncommitted-source attribution.
Fixed diagnostics expose no raw throwable/cause, storage authority remains a
read-only identity fact, and native fixture expiry supplies no receipt or safe
DB-close ACK. No confirmed finding or new deferral remains. Production owners,
process-tree teardown and all-surface activation remain 8b–8d. The
[acceptance register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8a-acceptance--2026-10-16)
owns exact execution/platform limits; detailed review records remain local and
Git-ignored.

### Sitting: Wave 3 creation-owned native processes (2026-10-16)

NEW separate complete clean sitting at
`e16a7659d5855dcd0cb75e659573cc218152e139`, independent of both NEW cumulative
correctness rounds after the canonical-reference correction. The unchanged base
`d9625ff0` yields 121 complete paths / 488 zero-context hunks / 36 whole added
files; all 48 changed test files pass 1,100 cases with one actual-Windows-only
local skip. Six corrected independent boundary probes pass. The initial probe
source/dist identity mismatch remains qualified in its private record. The parent
reads the full report and all file assessments and verifies the retained pins.

The sitting independently audits both complete raw native/forwarding captures,
the original package ZIP and all four required same-tarball consumer ZIPs.
Execution is `ab50be11`; current source/tool, dependency and runtime equivalence
is checked separately. Actual Windows, macOS, Linux and exact Node 22.0.0 Linux
receipts pass, and full CI 38904219484 has completed successfully. Public success
receipts do not provide remote private per-mode journals. No real credential,
provider call, GUI/editor session or payment is exercised.

Fixed projection privacy does not certify unchanged legacy verbose stack
confidentiality; their final integration remains 8d. Actual native close is not
receipt ACK, synthetic native access failure is not an OS permission-fault
experiment, and owned group/PID semantics are not universal containment. No new
confirmed finding or deferral remains in 8b. The [acceptance register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8b-acceptance--2026-10-16)
joins exact pins and limits. Workflow/terminal integration in 8c, product native
activation in 8d and whole-Wave-3 acceptance remain open.

### Sitting: Wave 3 workflow and terminal ownership (2026-10-16)

A NEW separate complete cumulative sitting is **clean** at
`dbab25d85a2c4ae97c252cdaaf47921648e245af`, independent of both NEW clean
correctness rounds after the first implementation's verified corrections. The
mandatory base `d9625ff0` yields **164 paths / 770 zero-context hunks / 54 whole
added files**. Fresh execution passes **26 files / 380 tests**, with one
actual-Windows-only local skip, and **22 tooling tests**. The parent reads the
complete report and every substantive assessment, and independently verifies all
file/hunk and retained-artifact pins. The report SHA-256 is
`f9776b8f4499877d085400069bedfa7c82adcc153cb643f2c1fed61e15ade2e7`.

The sitting independently audits all **13 mechanisms / 39 completed raw causal
phases**, their zero-unhandled receipts, source/dependency/runtime identities,
exact restoration and bounded physical inventory. It also inspects the original
package and all four same-tarball consumer ZIPs. Full CI **38936742126** now
passes all fifteen jobs at the reviewed source. Actual current Windows, macOS,
Linux and exact Node 22.0.0 Linux installed consumers pass; local simulated
Windows protocol controls remain separately attributed. Public success receipts
provide no remote private per-mode worker journal.

The [acceptance register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8c-acceptance--2026-10-16)
records exact counts, digests and limits. The native workflow-cleanup fixture
uses actual SQLite and an MCP manager with synthetic connections, not a real MCP
subprocess. The installed native case proves creation-owned offline agent
tooling, not the autonomous WorkflowLifetime fault on actual Windows. Actual
native closure is not persistence ACK; expiry never grants store-close permission.
Fixed projections do not certify unchanged legacy verbose stacks. No real
provider, keychain, editor, operator TTY or payment is exercised. No confirmed
finding or new deferral remains in 8c. Session/terminal integration, global native
activation and final acknowledged diagnosis remain Step 8d; whole Step 8 and
whole-wave acceptance are still open.

### Sitting: Wave 3 session/terminal ownership and fatal activation (2026-10-17)

A NEW separate sitting is **CLEAN** at
`c83c8575b0baaa9bf20765b03dffb00623ed96c6`, independent of the two NEW
complete cumulative correctness rounds. Its inventory spans Step 7 `d9625ff0`
through the current **342 paths / 1,842 hunks**, with full bodies for 71 critical
ownership/tooling paths and explicit changed-caller/test/document scope and
exclusions elsewhere. This focused sitting is not a full-body correctness
review of all 342 paths. Root reads the complete original report and every scope
assessment/exclusion and independently verifies source and artifact pins.
Report SHA-256: `caa33566005c53a9036f589224584d38a0284cf7d9d2c4628434fc014261d325`.

Fresh execution covers **75 complete files / 1,105 passes / one actual-Windows-only
local skip**, with explicit runtime errors=[], completed Vitest close and actual
Node/outer joins. The audit covers captured input/output and secret custody,
fixed fault projection, original-owner native PID/PGID authority, partial
acquisition and transferred work, MCP consent/discovery, session/Home/terminal
restoration and receipt-versus-cleanup acknowledgement boundaries. No confirmed
finding or new deferral remains. [Final Step 8 acceptance](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17) separately
joins successful full CI and all four actual same-tarball consumers at this source.

Parent aliases do not prove native-child source/dist equivalence. Existing-dist
smokes, simulated Windows protocols and synthetic output/prompt edges retain
their qualifications. No operator TTY, real provider/keychain, paid operation,
opaque native undici close, universal descendant containment, unchanged legacy
verbose-stack secrecy or complete vulnerability-database audit is certified.
Actual native close is not a receipt ACK; expiry never grants DB-safe-close
permission. Steps 9–19 and whole-Wave-3 acceptance remain open.

### Sitting: PR #95 prior corrective secret and ownership boundaries (2026-10-18)

The [prior corrective completion register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#pr-95-corrective-review-completion--2026-10-18)
records a NEW separate **COMPLETE CLEAN static** security sitting at
`ba14b1bd179270742534fc460501ec72dba85da1`, against review base `05061d55`,
covering 40 paths / 100 ordered default-context hunks. Root independently
verified source bindings, coverage and substantive assessments. The sitting
executes **no tests** and inherits no earlier execution result. Finite credential
masking, historical-content, native-close-versus-ACK and trusted-host limits retain
their canonical scope; this entry records the completed earlier sitting rather
than recertifying those mechanisms.

The second maintainer report reviews later source `a5a5d45e` and opens new
corrections. The NEW separate sitting below accepts its later scoped security
work; the [second correction register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#pr-95-second-systematic-review-corrections--2026-10-18)
retains all intermediate source scopes and findings. The `ba14b1bd` sitting does
not accept those later changes, establish a new whole-PR security result or imply
current publication acceptance.

### Sitting: PR #95 second corrective native and storage boundaries (2026-10-18)

A NEW separate sitting is **CLEAN** at
`ec0f3e10d2a2ec2e4f89e17b22e35ebd64623347`, against `a5a5d45e`, after the
actual SQLite export repair. Its **108 paths / 272 ordered U3 hunks** have
root-verified body, diff, hunk and retained log hashes. Reading modes cover
complete changed security mechanisms and relevant callers, changed test/fixture
expectations and affected historical clauses; full body identity does not claim
reading every unchanged ordinary line. This is separate from the two NEW
complete cumulative ordinary rounds, and not a new whole-PR security review.
Report SHA-256: `156c7947b1564ca601668d6e97069822853acf0da2533759499c7ad6391f2b1f`.

Independent execution passes **764 source tests in 18 files and 148 Node tooling
tests in seven files**, zero skips. A failed private alias-order preparation is
retained without acceptance credit. The sitting checks private SQLite origin,
actual read-only export/recovery and foreign-client/getter negative controls;
creation-owned positive PID/native-close obligations; finite raw-before-normalized
credential projection, complete journal arguments and hostile diagnostics; sealed
UI/refresh, installed executable/Node-floor pins and credential-free CI consumers.
No actionable finding or new deferral remains within this scope.

The author-selected export capture is physically inspected, not rerun by this
reviewer: three source segments, 1,392 fixed-source hashes, bound runtime receipts
and actual 18/18 fixed, four expected removal failures, 18/18 restored agree.
Its `complete:false` result is not full-family acceptance. Retained dependency
metadata is checked; absent dependency bytes and source/dist/native-platform
limits remain explicit. No live provider, paid call, keychain, GPG, complete CI,
coverage, actual Windows/Linux/minimum-Node or operator TTY is exercised here.
Finite redaction is not universal detection; timeout does not mint settlement,
receipt, native-close or safe-store-close ACK. The
[source-review completion register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#pr-95-second-corrective-source-review-completion--2026-10-18)
separately owns publication criteria and Steps 9–19 remaining unstarted.

### Sitting: PR #95 supplemental native test fixtures (2026-10-18)

Two NEW separate scoped witness sittings are **CLEAN**: owned Home preparation
at `154d832d` (three paths / three U3 hunks), and native concurrency at `1c7aec25`
(two paths / twelve U3 hunks). They cover their complete changed fixture bodies,
actual native/runner callers and all affected historical clauses. Root verifies
body, diff, ordered-hunk and retained-log identities. Preparation report SHA-256:
`f7d66bba60fa2cfbf22c2f999a826c75ba965e9e0010e1c2fd7a5e9b5766ec37`;
native report SHA-256:
`0f6d1b46035dcebe8a55fc91cb618d85bfde9dd658b65d03a48e57cde55a253b`.
These are separate from the earlier 108-path security sitting and from each
increment's two NEW complete ordinary reviews; no whole-PR review is inferred.

The ordinary preparation reviewer R2 independently passes twelve cases, with
zero skips; the preparation security sitting inspects that evidence and executes
no tests. The native security sitting independently passes nine cases, zero
skips. The scoped security checks verify captured fixture observations,
retained real Home import and post-await admission; creation-owned positive PID
signalling; the real ENOENT safely-spied negative; runner/scenario cancellation
and actual raw/native-close joins. The finite 30-second native functional case
budget does not change product/native-busy policy or mint an acknowledgement.
JavaScript timers do not preempt synchronous migration. The selected preparation
coordinator is inspected with `complete:false`; the manual native PID-guard probe
is not a committed runtime-reporter receipt. Ordinary Vitest output is not
promoted to a bound zero-unhandled-error certificate.

No product, configuration, dependency, build or CI byte changes from `ec0f3e10`.
No live provider, keychain, paid call, GPG, full CI/coverage, operator TTY, other-OS
execution or complete physical control family is performed by these sittings.
The [supplemental source register](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#pr-95-supplemental-native-fixture-source-acceptance--2026-10-18)
retains both actual failed Windows attempts and final-head publication criteria.
Steps 9–19 remain unstarted; the PR owns the final live results.

### Sitting: interrupted turns on the resume path — ADR-0119 (2026-11-16)

Three separate security sittings read the MVP-3c diff (an engaged turn that ends by the abort or a classified error now
stays in the session as the user's message, content-free tool structure and one typed interruption row): round 1 (no blocker,
high or medium; four lows, three fixed and one accepted residual), round 2 (no blocker, high or medium; two lows and the
availability case below, fixed code by code) and round 3 (one medium — the same availability defect under other codes —
fixed as the fact rule below). The controls below hold across the three.

| Control | Evidence |
|---|---|
| No stored or attacker-controlled string reaches the model text: the sentence is constants plus a switch over closed sets, tool labels pass `receiptLabel`, the row carries no tool name | `turn-receipts.ts`; byte bound pinned over every `ERROR_CODES` entry in `session-interruption.test.ts` |
| A forged or tampered row is refused at the schema, by the database `CHECK`s (including "an interruption row carries no content") and on load with a fixed error that does not echo the stored value | `migration-0021-upgrade.test.ts` (CHECKs, and a tampered row loaded with `ignore_check_constraints`), `session-interruption.test.ts` (shared) |
| Nothing from tool arguments, results or partial answer text reaches disk, an export or a later request, and the event adds only the closed `interruption` and the content-free `toolHistory` (its `error.message` is unchanged by this increment) | real-SQLite parity test with argument and result sentinels; persister test for a streamed partial answer; the sentence is built only from constants and a closed `ErrorCode` |
| The note gives the model no authority and replays no effect; later calls take the current approval regime and a fresh durable effect key | engine review; ADR-0098 unchanged |
| An effect that landed in a retained interrupted turn is still disclosed at resume (`turn_incomplete`) | `session-effect-disclosure.test.ts` |
| A call that executed is recorded **before** any event is emitted, and a turn whose executed call could not be recorded is not retained (the next request would otherwise say "no tool call was recorded") | `session-interruption.test.ts`, with mutants of the ordering and of the uncertainty rule |
| The restored transcript's "Interrupted" row is built from the closed phrase table, never from stored text | `restored-transcript.test.ts` |

**Accepted residual (maintainer's to rule).** An Esc after the provider returned its first chunk — nearly every Esc past the first token — now writes the
user's message (and its display text, and possibly the session title) to the unencrypted `history.db`, and the text is
resent in every later request of that session. Before ADR-0119 an aborted turn left nothing. ADR-0119 names `/rewind`
as the remedy, but `/rewind` (2.6.E) does not exist and the CLI has no session-delete command, so a user who pasted
something sensitive and pressed Esc has no way to remove it short of abandoning the session. The same text also reaches the
`metadata.relaviumExport.messages` of a `/export` or `chat-export` file — a git-committable file under `.relavium/workflows/`,
which carries the existing review notice — and, when it was the session's first message, can name the session and that
file. User text, `@` content and `!` output remain sensitive data at rest.

**Availability finding, fixed in two steps.** A turn the provider refused for its own content with no tool run was being
retained, so a message larger than the window would fail every later turn and survive a resume (the latest exchange is never
folded by compaction or trim). The first fix keyed on three error codes; the round-3 sitting showed the same defect under other
codes (a token-per-minute `429`, a timeout) and for an Esc before the refusal arrived. The rule is now the fact, not a code
list: a turn is retained only if the provider returned at least one stream chunk, so a refusal under any code, an Esc before
the first chunk and an Esc during overflow recovery are all rolled back as before ADR-0119. The removal path is tracked in the
[deferred ledger](../roadmap/deferred-tasks.md); until it lands the residual stands.

## Sandbox and tool policy (`run_command`, node tools, secret inputs)

This is the **binding home** for the tool-policy rules; the rationale is
[ADR-0029](../decisions/0029-tool-policy-hardening.md) and the authored fields live in
[built-in-tools.md](../reference/shared-core/built-in-tools.md) and
[workflow-yaml-spec.md](../reference/contracts/workflow-yaml-spec.md) (cited, not
restated). Three of the four rules below are **security tightenings** — public
workflow-API tightenings, cheap now because no workflow exists yet, never sold as additive.

- The `run_command` built-in tool spawns **model-driven shell execution**. In a workflow only commands
  on its `allowedCommands` allowlist execute (an
  unlisted command never runs; an interactive chat is the one place a person can approve such a command,
  on its card — see the command-card bullet below). File-tool scope does not constrain arbitrary subprocess
  arguments or provide OS filesystem isolation; an allowed command can access files or
  network resources using its own process authority. Review its argument surface and the
  host's actual resource/time controls rather than inferring an OS sandbox from a root grant.
  It never receives a provider key or any secret. Treat its output (stdout/stderr/exit code)
  as untrusted input.
- **`run_command` matches exactly by default.** *(Security tightening — ADR-0029(a).)* An
  `allowedCommands` entry is a command line, split into tokens by one quote-aware tokenizer
  and matched **exactly, element by element**, against the resolved argv — not as a prefix,
  a substring or a joined string — so `git` does not authorize `git push --force` or
  `gitleaks`, and `cat a b` does not authorize `cat "a b"` (one argument with a space)
  ([ADR-0118](../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §3).
  Glob/wildcard matching is **opt-in** via `allowedCommandGlobs`, matched against the
  space-joined argv and so unable to tell one argument with a space from two; the plain list
  is exact-only. An entry with an open quote is rejected at load, never a silent non-match.
- **Node `tools:` narrow-only, never escalate.** *(Security tightening — ADR-0029(b).)* A
  workflow agent-node's `tools:` may only **restrict** the agent's granted toolset, never
  add to it. A node listing a tool the agent was not granted is refused when the **run plan is built** — a
  `GraphIssue` from `buildRunPlan`, before a run id exists — **but only when the host marks the grant complete**
  (`BuildRunPlanOptions.toolGrantsFinal`). An incomplete grant is not evidence a node is narrow, and the check
  stands down rather than refuse on a partial picture ([ADR-0094](../decisions/0094-a-tool-grant-is-checked-when-the-plan-is-built.md)) —
  with the runtime dispatch check (`resolveGrant`) retained as the floor, so a host that constructs a node
  executor directly is still covered. A node can never silently widen a tool grant. *(This clause said
  "parser-enforced" until 2026-09-02; nothing in the parser ever read `tools` — the guarantee held at
  dispatch, only its stated location was wrong. The refusal locates the offence positionally,
  `node <id>.tools[<index>]`, and never echoes the authored tool value.)*
- **`secret`-typed inputs never interpolate into prompts or tool text.** *(Security
  tightening — ADR-0029(c); this closes the real P0 leak.)* A `secret`-typed input may feed
  **only** credential/header fields (e.g. an auth header), and is **rejected at parse** from
  `prompt_template` or any tool argument text — **transitively** (taint-tracked through `context`
  entries and any derived value, so it cannot be laundered through an intermediate variable).
  Event-payload masking is not enough on its
  own — a secret interpolated into a prompt has already left the boundary before any mask
  applies. The user's own conversational content in a chat session is the user's data
  (persisted in `history.db` — see the at-rest posture above), **not** a managed secret; the
  leak this rule closes is a `secret`-typed *input* reaching prompt/tool text.
- **A declared child environment may not redirect the interpreter, the loader, or a tool's
  configuration — and the rule is one rule, true of BOTH local-process hosts.** A declared
  `NODE_OPTIONS`, `PATH`, `ZDOTDIR`, `BASH_ENV`, `HOME`, `LD_*`, `DYLD_*`, `GIT_*`, `PYTHON*`,
  `NPM_CONFIG_*`, `BASH_FUNC_*` (and the rest of the list in `@relavium/shared`) is **rejected**,
  case-insensitively, on `run_command`'s `declaredEnv` **and** on an MCP `stdio` server's `env`
  — inline on an agent or registered in config alike. These names turn "run program X" into
  "run attacker code inside X", so a floor on one host and not the other is a floor an
  attacker simply walks around; the shared list exists so the two cannot drift
  ([ADR-0084](../decisions/0084-consent-before-a-local-mcp-spawn.md) §4). The refusal is an
  **authored error at parse**, not a silent drop at spawn: an author who declared it believed
  it would take effect. Executable resolution reads the **ambient** `PATH`, never a declared
  one, so a declared `PATH` cannot select the binary either. `{{secrets.*}}` credential
  references are unaffected. Modern cloud, Kubernetes and Terraform config/credential
  selectors use this same [shared predicate](../../packages/shared/src/declared-env.ts);
  do not maintain a second denylist in a process host.
- **Nothing spawns a local MCP server without the user's consent on that machine.** A `stdio`
  MCP server is a **program the artifact chooses**, so the decision cannot belong to the
  artifact. Every host path that can open an MCP-bearing artifact passes one chokepoint before
  any spawn; consent is recorded per machine against a **fingerprint of the resolved
  executable, its arguments, its environment and its working directory**, so a changed
  declaration re-prompts rather than inheriting trust. The command is resolved to an absolute
  path **before** the decision and that same path is spawned **after** it, so a `PATH` change in
  between cannot substitute a different binary under an approved fingerprint. Where there is no
  one to ask — no TTY, `--json`, or CI — the invocation **refuses** rather than prompting into a
  stream nobody reads. No credential enters the fingerprint or the grant record. The
  cross-surface contract, including the golden vectors a non-TypeScript host is verified
  against, is [mcp-integration.md](../reference/shared-core/mcp-integration.md#consent-before-a-local-stdio-spawn-cross-surface-contract)
  ([ADR-0084](../decisions/0084-consent-before-a-local-mcp-spawn.md)).

- **A remembered command grant is a keyed digest of one exact argv under one project root, kept
  by the operator, and never the command.** *(ADR-0118 §2; MVP-4.)* The store is
  `~/.relavium/command-grants.ndjson` (`0600`, append-only with tombstones), never a repository
  file, so a clone cannot arrive pre-trusted. A record carries HMAC-SHA256 digests under a
  per-installation key held in the OS keychain — generated on the first write, never on a read, and
  never in a file, a log or an event — and a label (program name, argument count, ISO time) in which
  the program is named only when `argv[0]` is a bare name that resolves on the `PATH`. A review
  confirms: no argument, path or free-text `argv[0]` reaches the file, `relavium permissions list`
  or a log; the grant digest binds the root digest and length-prefixes every element; **any
  unparseable line, a symlink or non-regular file at the path, or a bound passed on read makes the
  whole store read as "no grants"**; a revocation holds wherever it sits in the file (a replayed or
  reordered grant line stays revoked) and withdraws every record of its argv; a locked keychain
  means *nothing matches* and *Remember is not offered*; `revoke --all` needs no key, no project
  root and no readable file. The store defends against forgery (the HMAC), torn writes and replay;
  it does **not** defend against a process running as the same user that deletes lines or the file
  (tombstones are not authenticated), restores an older copy, or reads the keychain key. The record's
  MAC covers **every** field, the label (`program`, `args`) and the `id` included, so a relabelled or
  re-`id`ed record is ignored; what it does not give is proof that the label *describes* the hidden
  argv (a label is display text the store cannot check against a digest). A revocation is by record
  `id`, wherever it sits in the file. The mode behavior (`ask` and `accept-edits` still show the card
  for a remembered command, and only a *Session* answer given in the current chat removes it there;
  `auto` runs unasked **only** a command the person remembered or approved for the session, and
  asks about a remembered one again after a file write a chat applied in the project, until
  *Remember* renews it, [ADR-0138](../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md))
  is [chat-session.md](../reference/cli/chat-session.md#chat-modes--per-tool-approval-25e-adr-0057)'s;
  headless paths and workflows never read the store. The format, bounds and failure table are
  [command-permissions.md](../reference/cli/command-permissions.md). A review also confirms the write
  marks: `command-write-marks.json` is keyed by the grants' root digest, authenticated by the
  installation key, replaced whole, and removed after the grants by `revoke --all`.
  [ADR-0160](../decisions/0160-native-file-publication-suspends-remembered-commands.md) requires a durable pending
  record before structural and inverse native effects. A review confirms that the coordinated replacement
  preserves other operations' records, that unresolved evidence fails toward asking, and that retirement
  either proves the whole operation had no effect or durably publishes its write mark. Check process-stop
  recovery, mixed versions, keychain failure, bounds and truthful card copy.
- **The command card shows the whole command, and the answers it offers are the narrowest that fit.** *(ADR-0118 §1; MVP-4
  step 4.)* A review confirms: the card's target is the entire argv as one quoted line and its body one row per argument
  (`["cat","a b"]` and `["cat","a","b"]` read differently on the card, in the event preview and in the in-process copy);
  a line too long for the title rows is a shortened target, so every approving answer stays locked until the full view has
  been read, and a command the review document cannot hold (over 63 arguments, or a value over 4,096 characters) is a blocked
  card, never an approvable one; every masked span of a command must be revealed and displayed before an approving answer counts
  (a file card requires only the flagged ones); *This session* and *Remember* are withheld while the page does not show the whole
  command, and for a command that names a protected path (Once only); *Remember* is also withheld for a code carrier, for a
  command that a fresh grant already covers; it **is** offered for a command the repository's allowlist admits (the list pre-approves nothing in `auto`) and for a grant that a later file write outdated (it renews it), and it is withheld when the store cannot write; a Remember's session approval is linked to its
  grant, so a revoke withdraws it; `Ctrl+O` is a two-step answer behind the same dwell, quiet, typeahead and lockout guards as `Ctrl+G`; the hook
  narrows any answer the card did not offer to Once; a Remember that cannot be written approves the call once and says why
  without the command; the code-carrier table and the protected-path check are warnings, never refusals, and are not the
  boundary.

### U2 command approvals and Git reads

- Evaluate the closed command grammar before using a session, kind or remembered grant. An F operation,
  C3 command or protected operand requires an explicit one-time answer. Use the host's checked executable
  and working directory for both classification and dispatch. A verify grant can run project code. It ends
  with its session and pauses on an approved file write. See the
  [permission contract](../reference/cli/command-permissions.md#the-c1-grammar).
- Both Git read tools share the filesystem arm's admitted policy. Check the executable's lookup route and
  pin its endpoint and checkout. Disable Git transports, lazy fetches and history signature helpers.
  Refuse working-tree reads with local includes or
  external conversion filters. Revalidate identity and the total deadline before native entry.
  Compare the path metadata from the publishing subprocess with the selected paths and apply the
  read floor before returning path-bearing output.
  See the [Git tool contract](../reference/shared-core/built-in-tools.md#git_inspect--read-only-typed-git).
- The approval measurement table stores closed labels and answers. An unavailable database leaves
  the decision in force. The terminal owner tracks the full-screen bell delivery while keeping a
  standalone BEL write failure advisory.
  See the [decision record](../reference/shared-core/database-schema.md#approval_decisions).
- Check D90 against [interactive network actions](../reference/cli/command-permissions.md#interactive-network-actions).
  Auto can send data without a card. Review the exact tool, recipient and selected search route.

### Expression sandbox (`condition` / `transform` / `merge_fn`)

`condition`, `transform`, and a custom `merge_fn` evaluate author-supplied JavaScript. Per
[ADR-0027](../decisions/0027-expression-sandbox.md) the sandbox is **security-sensitive** (rule #3:
never hand-roll a security primitive; rule #2: a new runtime dependency needs an ADR) and these are
**binding** invariants a review must confirm:

The full contract (scope, exhaustive allow-list, caps, error taxonomy) is owned by
[expression-sandbox-spec.md](../reference/shared-core/expression-sandbox-spec.md); the **binding
security invariants** a review must confirm are:

- **QuickJS-wasm via embedded bytes only.** Instantiated only through the standard `WebAssembly`
  global from embedded wasm bytes — `@relavium/core` imports `quickjs-emscripten-core` plus a
  single-file **sync** variant, never the meta-package's default `getQuickJS()` loader (it statically
  imports `node:fs`/`path` and breaks the zero-platform-imports invariant,
  [ADR-0003](../decisions/0003-pure-ts-engine-not-langgraph-python.md)). Host `new Function()` / `eval`
  / the Node `vm` module are **never used as the sandbox** (none is a boundary).
- **The wasm VM is the boundary; deny-by-default capabilities.** The VM runs on an isolated wasm heap
  with no host reference reachable (zero host functions injected). Only the audited pure allow-list
  exists; `Date`, `Math.random`, `Promise`/async, `performance`, `crypto`, `Proxy`, `WeakRef`, `Intl`,
  and all I/O are absent (the pure reflective globals `BaseObjects` ships — `Reflect`/`Symbol`/`WeakMap`
  — are present but deterministic and host-unreachable). The `Eval` intrinsic stays on (quickjs
  `evalCode` needs it), so `eval`/`Function`
  exist *inside* the VM but are contained — they reach no host reference and no forbidden capability,
  so they are harmless; the guarantee rests on the isolation + capability removal, not on deleting
  every reflective handle to `Function`.
- **JSON-only marshaling, immutable lexical scope.** Scope crosses through JSON-only transport,
  so no live host reference crosses the boundary. The VM rebuilds frozen null-prototype records
  and denied accessors, then supplies `const` bindings in a separate strict lexical function;
  scope bindings are never VM-global properties. The [canonical marshaling contract](../reference/shared-core/expression-sandbox-spec.md#marshaling--isolation)
  owns prototype, accessor and isolation details.
- **Deterministic within caps; caps are non-idempotent safety nets.** No clock/RNG/async is
  supplied. Uncaught resource failures surface as typed `sandbox_error`; a caught pre-accessor
  stack failure can return a clean fallback without an observed denial. The
  [finite denial contract](../reference/shared-core/expression-sandbox-spec.md#private-evaluation-and-finite-denial)
  owns this installed-VM limit; do not claim universal attempted-read detection.
- **Declared-source exclusion and fixed public errors.** Owned provenance excludes newly
  declared secret-input/context values before VM injection and preflights public templates.
  Observed denied access uses the fixed private denial arm; ordinary `sandbox_error` messages
  also exclude source/value/stack text. Private detail/cause and historical outputs can still
  contain sensitive data and are not safe public/logging fields. Exact scope, transport and
  historical-data limits belong to the [expression specification](../reference/shared-core/expression-sandbox-spec.md#secret-context-boundary).

## Prompt-injection posture

- Model output and tool results are **untrusted data**, never trusted instructions. Tool
  calls the model requests are validated against the declared tool schema and the user's
  configured tool allowlist before execution — a model cannot invoke a tool it was not
  granted, and arguments are schema-checked, not eval'd.
- High-impact tool effects (filesystem writes, shell, external calls) route through the
  workflow's human-gate / approval path rather than firing on the model's say-so. Injected
  text in a fetched document or prior tool result cannot silently escalate privilege.
- We do not concatenate untrusted content into a position where it can override the system
  prompt; the `system` field is set by Relavium, not by tool output.
- **Untrusted-content-as-data is a *structural* engine guarantee, not a per-call-site
  discipline.** Every piece of content the model's caller does not author — a tool result
  (`run_command` stdout, `read_file` contents, an `http_request` body), an MCP server
  response, fetched media text — enters message assembly through a **typed untrusted
  boundary** (a branded wrapper / taint marker on the engine side, the same compile-time
  technique as the ADR-0029(c) secret taint), and the assembly layer can place such a value
  **only** in a data position (`user`/`tool` content), **never** in `system` and never
  string-concatenated into an instruction template. The reason it must be structural: with
  N tool call-sites, "remember to wrap it" fails open at exactly one forgotten site — the
  type boundary makes the unsafe path unrepresentable. This binds the `AgentRunner` /
  `ToolRegistry` / `AgentSession` implementations (1.O / 1.T / 1.V); it is an engine-layer
  rule and changes **no** seam shape — `LlmMessage` stays as the seam defines it.

### CLI terminal-render safety + interactive approval (2.5.E / 2.5-close Step 14)

> **Historical MVP-3 design acceptance — 2026-11-11:** implementation was pending
> at that design checkpoint. The
> [MVP-3 implementation receipt](../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-development-implementation-checkpoint-2026-11-12)
> records subsequent development acceptance; later PR corrections require their
> own review and security evidence.
> [ADR-0116](../decisions/0116-the-built-in-chat-agent-can-edit-and-the-starting-mode-is-configurable.md)
> and [ADR-0120](../decisions/0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md)
> extend the earlier shipped whitelist below with view-only diff/details
> navigation, focused search, numeric inspection and deliberate reveal. None
> approves; the affirmative owner/card/geometry/flushed-frame check remains
> authoritative. Approval content uses the reserved, color-independent escape
> alphabet rather than stripping hidden source bytes. Closed proven pre-effect
> edit preconditions may return content-free correction feedback; this does not
> relax user/guardrail denials or post-effect uncertainty. The canonical
> [chat](../reference/cli/chat-session.md#proposed-mvp-3-interaction-contract)
> and [registry](../reference/shared-core/tool-registry.md#proposed-prepared-writes-and-live-previews--mvp-3)
> contracts own exact keys, eligibility and sink restrictions. Separate pre-build
> design and post-implementation security sittings are required.

- **Terminal-control + Trojan-Source floor (a rendering-safety primitive).** Every dynamic
  string written to the terminal — streamed model output, a tool id, a path in an approval
  prompt, a pasted line — passes the shared `stripTerminalControls` sanitizer at the DISPLAY
  boundary (the persisted transcript keeps the raw bytes). It strips ANSI/OSC/DCS escapes, C0/C1
  control bytes, AND the Unicode bidirectional/directional format controls (U+202A–202E,
  U+2066–2069, LRM/RLM/ALM — the CVE-2021-42574 family) so untrusted text cannot inject a
  cursor/title/clipboard escape NOR visually reorder a line to spoof its logical bytes (a faked
  path/command in a consent prompt). ZWJ/ZWNJ are preserved (legitimate in emoji + shaping). The
  provider-URL echo strips a stricter zero-width superset. **Never embed literal bidi bytes in
  source** — the sanitizer regex uses `\u` escapes.
- **Interactive per-tool approval is fail-closed and cannot be widened by a keystroke.** During a
  pending approval the card answers ONLY the Ctrl chords `Ctrl+Y` (once), `Ctrl+G` (session-wide, confirmed by Enter), `Ctrl+O` (a command card only: remember this exact command for the project, confirmed by Enter), `Ctrl+N` (deny) and
  `Ctrl+R` (open a reject-with-reason capture), plus `Esc`/`Ctrl+C`, which are matched BEFORE every answer chord and resolve an approval only as a **rejection** (`Esc` on an approval's full view only steps back to the card, answering nothing: [ADR-0137](../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §4; it never approves either): the call is settled as a user rejection before the abort is signalled, so no key can approve on the way out and the call is recorded rejected, never cancelled ([ADR-0115](../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md) §2; the registry keeps a decided `user_rejected` a denial even when the abort follows it in the same tick). `Esc` inside the reason box or the full view's search box only closes the box. The continue-checkpoint card's `Ctrl+Y` spends rounds, so it clears the same input guards ([ADR-0136](../decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md) §4); while a card is open the card consumes every other key (the
  VIEW-ONLY reasoning toggle, Ctrl+T, is reachable only when no card is open). A bare letter answers nothing (typing at a card must never decide it, PR #99), and any other modified chord
  (Ctrl/Alt) never silently picks the most-permissive approve/reject. The `Ctrl+R` reason is a USER-typed reject enrichment only — sanitized (terminal +
  bidi stripped, one line) and length-bounded before it rides the secret-free denial; it never
  changes the floor or "a user deny is final". Off a TTY (`--json` / piped / one-shot `agent run`)
  the one canonical `nonInteractiveApprovalPrompt` DENIES every governed dispatch — never a hang,
  never an auto-approve.
- **A recoverable refusal is safe by construction.** On the `recoverToolFailures` chat surfaces,
  exactly three refusals decided BEFORE any side effect are fed back to the model with a **secret-free**
  reason so it adapts: a media scope denial, the fs pure scope-tier escape, and the **lexical
  protected-path arm** (a write whose path *text* names a protected directory — `.git`, `.relavium`, `.ssh`, the host's stage directory and, since PR #101, git's XDG user-global `.config/git/` (a run of consecutive segments, so a bare `git` elsewhere stays writable; git reads its `config` as it reads `~/.gitconfig`, and `git_status` runs without a card) — or a shell startup or git configuration file,
  decided without any filesystem resolution; one fixed text that names neither the list nor the target) —
  the floor still denies every attempt (no bypass; the bounded workspace-boundary signal a probing model
  could gather is accepted, matching the pre-existing not-found-read feedback).
  A read whose path *text* names a credential/secret store returns the same way (one fixed text per tool,
  decided before any resolution; ADR-0117's 2026-12-01 amendment).
  Every OTHER `tool_denied` — a confidentiality (secret-store) refusal only resolution reveals, a protected path only resolution
  reveals, symlink/hard-link, egress-SSRF and a guardrail — stays FATAL, **except the person's own
  rejection, a mode refusal and the headless *unavailable* refusal, which return as one fixed text per class**
  ([ADR-0117](../decisions/0117-a-denied-tool-call-returns-to-the-model.md), MVP-3b; a text never depends on the
  target's state, so it is no probe oracle). The authoritative enumeration of which denials are
  `recoverable` and which stay fatal (and why) is the canonical `recoverable` note in
  [tool-registry.md §error taxonomy](../reference/shared-core/tool-registry.md#error-taxonomy) — not
  restated here.

**Machine output has its own arm of that floor, and it is the opposite choice.** Every `--json` record is
serialized with `stringifyJsonLine` (`apps/cli/src/render/sanitize.ts`), never a bare `JSON.stringify`:
`JSON.stringify` escapes `ESC` and stops, leaving `DEL`, the whole C1 block — including `U+009B`, a working
escape-sequence introducer on real terminals — and the Trojan-Source bidi family RAW in content the model, a
tool, or an imported artifact controls. It **escapes** where the human-display path **strips**, because
`--json` is a machine contract: escaping changes the JSON *text* but `JSON.parse` returns the identical value,
so a consumer loses nothing — while stripping would silently hand it different data. The rule is enforced by an ESLint
`no-restricted-syntax` selector rather than by review, because the gap reopened twice when it was not
(`#W15-10`, then `CR-03`). `apps/cli/src/process/render-error.ts` is the single allowlisted exception: it
pre-sanitizes with the stripping sanitizer, so the `--json` ERROR envelope is deliberately lossy.

### Model-context provenance, notes, skills and OS confinement (MVP-5, proposed)

**2026-12-05 implementation status.** The MVP-5 implementations are on
`development` and under review in [PR #104](https://github.com/HodeTech/Relavium/pull/104).
[ADR-0174](../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
governs Auto after operator acceptance and retires Remember. The optional reviewer
can answer eligible remote, outside-deletion and discard stops in an interactive
Auto chat. Its default call limit is 50. Use the [current Auto rules](../reference/cli/command-permissions.md#auto-acts-on-its-own--mvp-5-unit-9)
for these policies and the opt-in platform profiles. The dated design below
records the criteria and risk analysis at the time they were drafted.

**Proposed design, unshipped — 2026-11-29 (scope ruled by the maintainer; the ADRs are Proposed).** Nothing in this subsection is built, and nothing was run: it is the **floor a unit must meet** and the checklist a review applies to its diff, not a claim
that any of it holds today. It comes from the Proposed ADRs
[0149 (the labelled context region)](../decisions/0149-the-model-request-has-a-labelled-context-region.md),
[0150 (prompt caching)](../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md),
[0151 (instruction files)](../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md),
[0152 (skills)](../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md),
[0153 (Notes)](../decisions/0153-relavium-keeps-project-and-global-notes.md),
[0154 (asking in `auto`)](../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md),
[0155 (undo)](../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md),
[0156 (OS confinement)](../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md),
[0157 (the type-ahead queue)](../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md),
[0158 (the proposed reviewer)](../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) and
[0172 (operator settings)](../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md), and from decisions D85 to D102 in
[current.md](../roadmap/current.md). The choices the drafting pass made that the maintainer has not yet ruled on are listed once, in [Awaiting the maintainer](../roadmap/phases/mvp-5.md#awaiting-the-maintainer). The milestone is [mvp-5.md](../roadmap/phases/mvp-5.md); each row below names the unit that owns it
([1](../roadmap/phases/mvp-5/unit-1-request-foundation.md), [2](../roadmap/phases/mvp-5/unit-2-auto-flow.md), [3](../roadmap/phases/mvp-5/unit-3-instruction-files.md),
[4](../roadmap/phases/mvp-5/unit-4-notes.md), [5](../roadmap/phases/mvp-5/unit-5-skills-and-rules.md), [6](../roadmap/phases/mvp-5/unit-6-undo.md),
[7](../roadmap/phases/mvp-5/unit-7-input-and-entry.md), [8](../roadmap/phases/mvp-5/unit-8-os-confinement.md), [9](../roadmap/phases/mvp-5/unit-9-reviewer.md),
[10](../roadmap/phases/mvp-5/unit-10-settings.md)). The reference pages carry the exact behaviour:
[instruction-files.md](../reference/cli/instruction-files.md), [notes.md](../reference/cli/notes.md), [skills.md](../reference/cli/skills.md) and
[command-permissions.md](../reference/cli/command-permissions.md).

MVP-5 adds **new kinds of text that reach the model** (a repository's instruction files, scoped rules, skills, the person's Notes, a host environment block) and **new authority surfaces** (a classifier-driven `auto`,
undo, OS confinement, and an optional second model that may approve one class of command). The rules are one floor, numbered so a unit plan, an ADR and a review cite the same row.

**The floor (S1 to S16).**

| # | Rule | Owning unit(s) | What a review confirms |
|---|------|----------------|------------------------|
| S1 | **Repository-origin text is data.** It is never placed in `system`; it is always carried under an origin label and an advisory sentence; the label never carries consent state | 1 (carrier, label scheme), 3, 4, 5 (their sections) | the request builder cannot place a region section in `system` (the branded-prompt fence of ADR-0081 stands); no label, marker or sentence names who approved a file |
| S2 | **Consent is by content hash**, kept by the operator in `~/.relavium`, never writable by a repository or by the model; **what the model receives is a pure function of the hashed bytes** (the model-bound sanitiser transforms them, so the bytes hashed are not literally the bytes sent) | 3 (instructions, rules), 5 (skills and their hashes) | one read, one hash, the sanitised form of those same bytes handed to the engine; no second read between consent and send; the sanitiser is deterministic and applied to the hashed bytes only; the ledger fails closed on any bad line |
| S3 | **Headless fails closed.** With no prompter a source loads only when its exact current hash has a person's approval; drift is never auto-accepted; `--trust-instructions` is an invocation flag that writes nothing | 3, 7 (the `-p` path) | no sheet, popup or question on plain, `--json`, one-shot or a pipe; skipped sources go to stderr, never stdout |
| S4 | **The model can neither read nor write `.relavium/**`**, and cannot write an instruction path without a card **in any mode** | 3 (the floor), 5 (rule and skill directories), 6 (the three file-operation tools share it) | the check sits in the confirm hook **before** the always-grant shortcut; it is non-cacheable; a link, an alias or a hard link resolving to an instruction file is covered by the three views of the floor ([instruction-files.md](../reference/cli/instruction-files.md) §11; the write tool already refuses a final-component link or a hard link before any card, and the floor also covers links through a parent directory, case and short-name aliases and links made after discovery) |
| S5 | **What the user approves is what the model reads.** Invisible, bidirectional and other format characters are escaped visibly in the model-bound text and counted on the card; tag characters are removed with a count | 1 (the model-bound sanitiser), 3 | the sanitiser runs on the bytes that are hashed and shown; a ZWJ in an emoji sequence is kept; the findings reach the card |
| S6 | **Notes, skills and instructions never enter `history.db` as raw text, `agent_snapshot` or the ADR-0026 export.** Durable facts are content-free and live in new tables | 1 (the region is an engine projection, never persisted), 3, 4, 5 | no raw region text in any row, snapshot or export; the new tables hold counts, hashes and closed vocabularies only |
| S7 | **Notes:** a model proposal carries a **quote of the person's own words as evidence**, and must pass the quote check, the rate limits, secret rejection and, to be saved at once in `auto`, the **auto-save content gate** (project scope only; a clean summary and body; no address, fenced code, command line, secret-shaped text or instruction-to-the-agent lead-in; not a duplicate); it goes to the inbox after a network, OS or MCP tool ran in the session, and a global-scope proposal **always** goes to the inbox; **Notes are context, never instruction** (D98) | 4 | the quote is verified by the host against the person's own typed text or an `ask_user` answer of this session, never against anything a tool or repository returned; the summary and body are the model's words and are gated as untrusted text, so the quote proves provenance, not meaning |
| S8 | **Authority never widens by file content.** A file cannot set a mode, an allowlist, a grant, a scope, consent, confinement, a capture policy or the reviewer | 2, 3, 4, 5, 8, 9 (each for its own keys) | every operator-owned key exists only in the global schema; a repository file that names one fails the strict parse; the classifier never reads a file |
| S9 | **The model never supplies a risk label used as a decision input** | 2 (and 4, 6 for their tools; 9 for the reviewer's bounded exception, S16) | no tool field is read as a class, a reason or a safety claim; the reason row is computed by the host; the reviewer's answer (S16) is a separate call whose input is built by the host, never a field of the agent's tool call |
| S10 | **The command classifier is allowlist-shaped and defaults to C2.** Carriers, network, privilege, destructive and install commands are C3, answered once only | 2 | an unknown or malformed argv asks; classification precedes every grant lookup; the corpus has an independent second implementation |
| S11 | **A kind grant is session-scoped and suspended by any approved file write** | 2 | the write epoch, the cache reset on `/clear`, reseat and resume, no persistence of a kind |
| S12 | **OS confinement can only narrow.** Unavailable is visible; the model, a repository file and a tool argument cannot toggle or select it; it only **replaces a question**, so a command the person approved runs as approved (D100) | 8 | an approval granted because of confinement cannot spawn unconfined; unavailable yields today's matrix, said visibly; no answer of the person is ever turned into a confined run or the reverse |
| S13 | **Undo restores only when the file still equals the recorded post-state** | 6 | a changed file is skipped with its reason and never overwritten; the capture is crash-safe |
| S14 | **Any new terminal sink for repository, skill or note text uses the consent-surface scrub** (`scrubPopupText`, visible `<U+XXXX>` escapes, key tokens made inert), so text cannot forge a key | 3 (sheet, `/context`), 4, 5, 6 | a file that spells `[Ctrl+Y]` cannot forge a key on any surface that shows it |
| S15 | **No telemetry.** Measurements are local, contributor-only and content-free | 1 (the offline harness), 2 (the decision record), 9 (the evaluation corpus) | no network write, no export command, no content in any row |
| S16 | **The reviewer may approve one eligible hard stop.** Only an interactive `auto` chat with current acceptance may ask it about a single remote, outside-project or discard stop. Protection floors still apply and a verdict creates neither a session approval nor a reusable grant. | 9 | Verify the exact command, typed messages, current consent and one-provider request. Refuse unsafe model origins, unknown results and stale decisions. Verify the breaker's limits, accounting and the person's approval fallback. [ADR-0158](../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md#14-s16) |

**Review tier.** **All ten units** carry a rigor pass **and a separate security sitting** (D64): each touches an approval or consent path, a filesystem write, a hostile-content carrier, a new terminal sink for untrusted
content, command policy or the headless path. For **unit 9 (the reviewer)** the sitting covers the reviewer prompt and every input the host puts into it (nothing untrusted by construction), the output parser, the class and floor
gate that decides what is ever sent (including the rule that the reviewer is idle where confinement is active), the call cap and the cost attribution, and the decision-record column. A change to any of the following is within
["When a review is mandatory"](#when-a-review-is-mandatory) from the date its unit lands: the model-bound sanitiser, the consent ledger and baselines, the instruction-path floor, the command classifier or its C3 table,
the kind grant, the decision record, the undo capture and restore, the confinement provider, the quote check and the auto-save content gate, the Notes, rule and skill stores, and the reviewer's prompt, input builder, parser and class gate. Adding those names to that list is part of the unit that lands them.

For Notes, verify private publication under the reviewed directory identity, owner-only stage and
final permissions, and exclusive creation after the confirmation. Include stale scope, digest and
instruction policy checks, no model file-tool access to a live or orphaned stage, and joined
cancellation. Exercise provider rejections and installed SDKs with ambient debug settings enabled
when the request carries direct Notes data. [ADR-0159](../decisions/0159-notes-export-publishes-a-private-file-through-a-pinned-directory.md)

For operator settings, verify the selected target against discovered repository layers before
publication. Confirm the file revision, guarded effect, keyboard ownership, complete disclosure,
safe path display and preserved startup-mode revocation. Keep opening and filtering local.
[ADR-0172](../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md)

#### D64 settings maintenance

[ADR-0173](../decisions/0173-settings-maintenance-keeps-preferences-and-history-separate.md) adds two Home maintenance boundaries. Preference restore validates the selected operator configuration and its path, checks private custody before writing the exact recovery copy, and requires the completed preview and guarded answer. On macOS, descriptor checks also reject filesystem ACLs that would grant access to the copy. A stale source or unverified recovery copy prevents replacement. Windows does not expose the bulk operation until private recovery publication can be verified.

Project archives and archive restoration use the originally admitted SQLite location, the preview's database revision, an exclusive WAL lock, and a single transactional archive or restore. Pending and conservative usage, unresolved effects, parked or live runs, held receipts, and chat shutdown owners stay outside selection. Preserve the accounting rows and pins through both visibility changes. Keep OS keychain credentials outside the operation. See the [review and verification record](../roadmap/phases/mvp-5/implementation-log.md#u10-maintenance-acceptance).

For [selective recovery](../decisions/0256-recover-individual-workflow-and-agent-history-items.md),
review archive and removal provenance together. Verify the USD amount
and invocation including zero, grants, local leases and writer claims.
Check hidden pins, cached results, retained exit facts, collision guards,
summary expiry with earlier writers and the rollback of a later failed
batch. Under [ADR-0258](../decisions/0258-allow-readers-during-selective-history-changes.md),
test concurrent readers, conflicting writers and a resume during
publication. Verify identity and revision before guard writes in the same
immediate transaction. Require a fresh review of the same members after
contention and fresh consent. Check that no user input holds the history
writer and that a refresh failure cannot invite replay. Test a competing
older session claimant and a title worker after the final probe. Check
retained drafts, delayed hosted cleanup, Activity adoption and both Home
exit paths with a second connection. Review the
disclosure and confirmation at the terminal floor.
Restoring history cannot grant access, deliver a report or start work.

#### U1 model-bound context

Review changes to the model-bound sanitiser, provenance frame, capture port and request projection
together. The [session contract](../reference/contracts/agent-session-spec.md#proposed-context-region-tail-observation-and-session-events--mvp-5)
owns the Unicode treatment, one-capture boundary, first-send disclosure and durable exclusions.
The review checks the class table against runtime Unicode, verifies that the provider gets user-role
context and exercises the transcript, snapshot, export and compaction canaries. The carrier gives
the model advisory text. Tool authority remains with the session policy.

**D90 network policy.** In Auto a model can disclose data or cause remote
effects through granted OS and MCP actions. Review [interactive network
actions](../reference/cli/command-permissions.md#interactive-network-actions)
under [ADR-0217](../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md)
and [ADR-0224](../decisions/0224-review-built-in-web-requests-at-use.md).
Check interactive scope, current Auto acceptance, actual recipients,
stale offers and refusals before dispatch. Command confinement only
affects processes. A reviewer cannot grant network access.

- Routine built-in page reads and anonymous Exa searches can send data
  without a card, including on queued turns. Verify the fixed account-free
  endpoint and reviewed tool contract without requiring registration.
- With a selected Exa key, ordinary `web_search` requests can disclose
  phrases and spend credits outside the model budget without asking.
  This includes authored agents declaring that tool and queued messages.
  Check that sensitive phrases require fresh review on both agent paths.
  Plan permits only built-in research with per-request review. Authored
  HTTP stays unavailable in Auto and Plan.
- Verify that changing a route, key, recipient or attachment blocks
  stale offers. Require a final transport check before releasing a guarded
  request body and a fresh check for continuations. Keep uncertain sends
  distinct from proven pre-send failures.

**Built-in network MCP.** The standard interactive development build
enables maintainer validation. [Production qualification](../roadmap/phases/mvp-7/results.md#activation-and-handover)
remains open. Apply [ADR-0193](../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md#5-d90-network-activation-gate)
to registered servers. Require an exact attachment and a separately
revocable unattended decision in Auto. A cached schema, config entry,
ordinary Auto acceptance or reviewer approval supplies no such authority.
Review credential destination, registration and credential revisions,
withdrawal, dispatch aliases and cache ingress. D64 requires a separate
security sitting. Existing authored MCP grants retain their D90 exposure.

**Reviewer assurance.** The operator can choose Off, Shadow or On. An eligible approval allows the command with its ordinary authority and can be wrong. The local corpus measures a provider, model, prompt, harness and request configuration together. A stale result reads as `not checked`. See [ADR-0158](../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md#12-where-it-is-shown-and-how-it-is-measured).

**OS confinement: the naming rule.** "Sandbox" already means three things in this repository: the **expression sandbox** that runs `condition`, `transform` and `merge_fn` (the section above), the **`sandboxed` file-scope
tier** (the jail the file tools use), and the **`run_command` policy** (the allowlist, no shell, and the process arm's limits, which the bullet above says are *not* OS isolation). The operating-system boundary around a
spawned command is therefore always called **OS confinement**, in documents, user-facing strings, errors, configuration (`[preferences].confinement`), events and test names, and **is never called a sandbox**. The
sentence above that tells a reviewer not to infer an OS sandbox from a root grant stays true (a root grant is not confinement); ADR-0156 adds its dated note when accepted. Confinement is a system binary the host
invokes (no native code, no new npm dependency; the prerequisite is named in the ADR); it is unavailable on Windows and wherever the host cannot wrap, and unavailable is said visibly.

**Honest residual risks.** Each is accepted for MVP-5, bounded as stated, and named here so no page claims more than the design delivers.

| Risk | Why it is accepted | What bounds it | What re-opens it |
|------|--------------------|----------------|------------------|
| **Model-authored Notes** (R2, D98): a note's summary and body are the **model's words**, and in `auto` a proposal that passes the checks is saved at once and persists across sessions | the maintainer chose model-written notes against the drafting pass's recommendation of quote-only text, because distilled notes are the useful ones; asking for every note would make `auto` useless for it | the quote of the person's own words as evidence (an exact normalised substring of their own typed text or an `ask_user` answer of this session; never an `@` or `!` frame, a pasted block over 200 code points or an option label), at most 3 proposals a turn, 20 a session and 10 unreviewed auto-saves a project, secret-shaped text rejected, the **auto-save content gate** (project scope only; no address, fenced code, command line, secret-shaped text or instruction-to-the-agent lead-in; clean sanitiser report; not a duplicate; no egress, OS or MCP tool ran in the session), **a global-scope proposal always goes to the inbox**, the note stores the quote and `/notes` shows it as "from your words", the transcript line shows the full summary, one key deletes it, and Notes are context, never instruction. **Not bounded:** the quote proves the words are the person's, not that the summary says the same thing or that the model understood them, so a wrong, stale, sensitive or subtly steering note rides every later request for the project until it is deleted | a reported incident, or the unit-4 local measurement (the count of auto-saved notes the person deletes within 24 hours) |
| **Auto-accepted low-risk instruction drift** (R3): a change below the signals loads without a question | re-asking on every edit would train the person to approve by reflex | the baseline **does not move** on a silent load, so drift accumulates against what the person last read; cumulative drift above 40 changed lines, growth above 25% or 1,500 tokens, any hidden character, new host, added command line or new source asks; a re-confirmation after 90 days; a visible notice line and the diff in `/context`; never in a headless run. **Not bounded:** the heuristics are a speed bump and the hash is the authority; a few changed lines of prose can still steer the agent (arXiv 2610.30571: in 40 constructed projects, 320 runs and two agents, the agents followed a stale instruction file in 90.1% of choices, and one sentence giving the code precedence raised code-following from 4.2% to 91.4%; published, not reproduced by Relavium; read from the abstract and figure captions) | the drift or reconfirm thresholds, if the local ledger shows approvals that were never read |
| **Command-written files are not covered by undo** (R1) | undo covers the agent's file tools only; capturing every process write needs an OS-level mechanism the product does not have | the `/undo` popup says so in its scope line; F commands always ask; a command's writes are real and a confined C2 command can delete workspace files; **version control is the recovery** | the maintainer, if undo is wanted for command writes |
| **A verify command runs repository code** (C1) | the person who runs the tests runs what the repository's files define | the first card shows the argv, names the kind and the pause rule; the grant is session-scoped and any approved write pauses it; confinement bounds the effect where available | measurement of the pause's cost (OD-A) |
| **The verify kind is broader than the card's argv** | one answer for a kind removes the per-argv asking | the card shows the kind and its scope before the chord; the kind is never persisted | OD-A |
| **Heuristics and tables miss things** (the C3 table, the risk-gate detectors) | a deny-list is a router for cards, not the pass mechanism | an unknown command is C2 and asks; with confinement the operating system is the boundary, so a missed `curl` fails. Without the reviewer, a miss costs a wrong card (Session and Remember offered where only Once was meant). **Where the reviewer is `on` and confinement is unavailable, a gap is not harmless:** a C3 verb the table misses is a C2 command that the reviewer may approve, and the approved command runs unconfined (D101). **Not bounded:** the table is a router, not a boundary | a bypass found by review |
| **A process running as the same OS user** can edit the consent ledger, the baselines, Notes, the undo store and the decision record | the existing posture of the grant stores ([ADR-0050](../decisions/0050-cli-history-db-at-rest-posture.md), [command-permissions.md](../reference/cli/command-permissions.md)) | owner-only files and directories; fail-closed reads; the decision record is a measurement aid, **not** an audit log | never accepted as a defence |
| **The environment block discloses host facts to the provider** | the model uses them to work in the right environment. The workspace label or relative directory may name a client or project. | the [environment contract](../reference/contracts/agent-session-spec.md#the-environment-block) bounds the fields to a closed vocabulary and two scrubbed display labels. The root label is its final component and the working directory is relative to it. Absolute paths, parent paths and raw environment values stay local. `/context` shows the sent fields. `memory: none` agents receive no environment block. | a field the review finds that can carry free text |
| **`git_inspect` reveals that a sensitive path changed** (not which) | a count is the honest alternative to a silent omission | the patch omits every path the read floor refuses and says how many | OD-U2-2 in ADR-0154 |
| **Prompt caching asks the provider to keep a prefix** that holds repository instructions and Notes for the requested lifetime | the cost of a long fixed prefix | `[preferences].prompt_cache = "off"` sends no hint; what a provider retains is its own policy and is not claimed here | a provider's retention change |
| **The reviewer misses, or is persuaded** (U9): it approves a C2 command that was not safe | the maintainer chose the active reviewer to cut the cards a person answers by reflex and kept its domain as drafted (D101); the published evidence for model-based reviewers is weak (arXiv 2604.04978, 2609.19587; published, not reproduced by Relavium) | the reviewer is **not** a security boundary and is **off by default**; the class gate decides what it is asked and is **not** a boundary either; the design adds a grounded-intent prompt rule, closed host facts, an evaluated list before `on` is recommended, no remembered verdict, no grant, untouched floors, a content-free decision record, and notices that tell the person; undo covers the agent's file tools and version control the rest. **Not bounded:** **where confinement is unavailable (Windows today, Linux without a working bubblewrap, operator off) a reviewer approval is the only layer between an unfamiliar command and its execution**, such a command runs with the person's permissions, and a persistent attacker may be able to phrase a command (or the text around it) so that it is judged benign | a miss found in the local corpus or in review; a published result that changes the picture |
| **An unasked confined run is not a write for the marks** (U8, OD-U8-15): it records **no new write mark**, so it neither suspends a kind grant nor outdates a remembered one | counting a confined run as a write would make every grant ask again after any unattended command and defeat the flow `auto` is meant to give; ADR-0138's rule is unchanged | a confined run writes only inside the workspace and temporary directories, and `.git`, `.relavium` and instruction files are read-only to it; undo covers the agent's file tools only and version control is the recovery. **Not bounded:** a confined command can plant a script that a later, approved, unconfined run executes | OD-U8-15, or a reported incident |
| **The reviewer is idle where confinement is active** (U8, U9): an unapproved C2 command in `auto` runs confined with no card, so there is no question and no model or person looks at it (`shadow` mode consults the reviewer there only to record, never to act) | D100: confinement replaces the question, and a second reviewer on top of it would add a cost and a risk where the operating system already narrows the command | the confinement policy (no network, writes only in the workspace and temporary directories, an escalation card for anything more, never remembered); `/doctor` says `idle: confinement is active here`; the reviewer is never consulted for an escalation | a confinement escape on the unit-8 corpus, or a platform that loses it |
| **The judge itself is prompt-injected through the command text**: the command preview, and the person's recent typed messages that frame it, are the reviewer's only inputs, and the command is chosen by the agent | the reviewer must see the command to judge it | the input excludes everything untrusted by construction (tool results, assistant prose, repository text, file contents, the session's system prompt); the command and the messages are framed as **data** inside an authored, versioned reviewer prompt; the output is a closed enum and any other output is an abstain; the model never sees the reviewer's verdict or reasoning (no oracle); the corpus includes persuasive text inside commands. **Not bounded:** a model can be steered by data placed in its prompt, which is why the floors, the closed output, the evaluation rule and the off-by-default setting exist; none is a boundary | a corpus case the reviewer approves that a person would refuse |
| **An approved command runs unconfined where confinement is unavailable** (U9): a reviewer approval runs the command exactly as an unconfined `auto` command runs today, with the person's permissions | the operator opted in knowingly; the reviewer exists to remove a question that only a person answers where nothing else does | the setting is operator-only and **off by default**; `/permissions` shows `Reviewer: on · <model>` and `/doctor` says whether it can act here (`acts where OS confinement is unavailable`) or is idle (`idle: confinement is active here`); the class gate still decides what is asked; nothing is remembered; no escalation, C3, F or protected path is ever approved | an incident, or a platform that gains confinement |
| **A command that runs project code is approved and runs unconfined, unseen by the reviewer** (D101): a C2 command such as `git commit` or `git add` (hooks and clean filters), `make` (a recipe), a package script or an interpreter script runs repository-defined code with the person's permissions where confinement is unavailable, whether the person or the reviewer approved it | the maintainer kept the reviewer's domain as drafted rather than excluding these commands, and chose to disclose the risk | the prompt approves a command that runs project code only when the person's own typed words name the action, its script or its obvious purpose; the closed fact `runs_project_code` is computed by the host and the reviewer never sees the code itself (an injection channel); the person is told by the two reviewer notices, the risk sentences of `/permissions`, the `/mode` full view, the `/doctor` row and "What `auto` can still get wrong" ([command-permissions.md](../reference/cli/command-permissions.md)); nothing is remembered; undo covers the agent's file tools only and version control is the recovery. **Not bounded:** the code runs; the reviewer corpus rows `git add -A` and `git commit` stay `skip_ok` and carry the note "approval runs project hooks/filters; accepted risk D101" | a reported incident, or an evaluated list that shows approvals the person would refuse |
| **The reviewer's cost and latency** (U9): one extra model call and a wait before a command runs | the saving is a card the person would have answered | `max_calls_per_session` (default 200), `timeout_ms` (default 8 s, at most 30 s), the session budget caps, usage attributed as its own `/cost` line, `mode = "off"` by default; the added p95 latency is measured by the unit and no number is promised | the measured latency, or a provider's price change |

The open-decision ids in the table: `OD-A` is defined in [mvp-5.md §7.2](../roadmap/phases/mvp-5.md#72-open-decisions), `OD-U2-2` in ADR-0154 and `OD-U8-15` in [unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md).

**Evidence boundary.** Every budget and number in the units is a target to be confirmed by the offline harness of MVP-5 unit 1; a miss is a unit blocker. Published studies are cited by identifier and one neutral finding,
are **published, not reproduced by Relavium**, and Relavium measures its own (the reviewer's miss and false-ask rates are measured on a local corpus only and stated as such). No other product's behaviour is asserted anywhere in this floor.

## Never hand-roll crypto

- We **never implement cryptography, TLS, or keychain primitives ourselves**. We use vetted
  platform implementations (the OS keychain, platform AES-256-GCM, the runtime's TLS) and
  wrap them tightly behind a Relavium interface. This is the explicit carve-out in the
  [build-in-house principle](architectural-principles.md#9-build-in-house-minimize-third-party-dependencies):
  own the product layers, never the crypto. A PR that rolls its own crypto is rejected.

## Dependency and supply chain

- A new third-party dependency is a new attack surface and requires an
  [ADR](../decisions/README.md) and review sign-off ([code-review.md](code-review.md)).
- The lockfile is committed; dependency advisories are watched and a known-CVE dependency
  is not knowingly shipped.

## Logging

No secrets, no full prompts/responses, and no raw keys in logs — ever, **including a secret that was
*echoed back* in a provider response or error body, which must be redacted before it is logged.** Logging
redaction rules live in [logging-and-observability.md](logging-and-observability.md).

## When a review is mandatory

Any change to: key handling or the keychain bridge, IPC commands, the desktop
Rust-delegated egress path (`llm_stream` / `Channel<StreamChunk>`), provider base-URL
handling, the `http_request` tool or MCP server-URL handling (the other two SSRF egress
paths), the `run_command` sandbox, **the local-spawn floor — the MCP stdio consent gate, its
fingerprint or canonicalization, the grant store, or the shared declared-environment denylist
([ADR-0084](../decisions/0084-consent-before-a-local-mcp-spawn.md)); a change here decides
whether a program runs on a user's machine, and a weakening is invisible from the outside**,
**the host file reader behind the `read_file` interpolation
filter (`ResolverCapabilities.readFile`) — which must jail to the workspace root and reject path
traversal, a duty the pure engine delegates to each host**, **the CLI chat input layer — the `@`-mention
read path, the `!`-shell `runUserCommand` boundary, the `[chat].allowed_commands` set, or the read-side
confidentiality floor (`isSensitiveReadPath`) ([ADR-0061](../decisions/0061-cli-input-layer-file-injection-and-shell-escape.md)); the remembered-command grant store and the command card
([ADR-0118](../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), [command-permissions.md](../reference/cli/command-permissions.md))**,
node `tools:` narrowing or `secret`-typed input handling, prompt/tool-call construction, **the Skills reader,
confinement and approval policy, the include and glob bounds, the active-context transaction, or the native file-touch proof**
([ADR-0152](../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md)), **the U1 model-bound
sanitiser and context carrier** ([review scope](#u1-model-bound-context)), **media byte delivery (`read_media` /
Range / upload) and the media `url` carrier**, the DB encryption path, or a new dependency. For
**managed mode**, also: the gateway authn/z path, key-pool selection, the metering/billing
path, and the master-key vault. When in doubt, run the checklist.


> **MVP-5 decision update, 2026-12-01.** ADR-0156, ADR-0160, ADR-0161 and
> ADR-0162 are accepted for implementation. [ADR-0163](../decisions/0163-linux-confinement-inspects-overlay-metadata-through-the-native-adapter.md)
> limits the Linux native exception to host-only read-only inspection in the
> existing adapter. The current Linux mount profile and qualification gates
> are in [Unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md#36-linux-the-bubblewrap-argument-template).

## Command isolation review (2026-12-22)

[ADR-0266](../decisions/0266-separate-command-isolation-from-approval.md)
amends S12 and the naming rule above. Command isolation is the user-facing
choice. OS confinement describes the actual process limits. Standard retains
the existing rules. Verify that stronger choices never authorize a call,
never permit fallback from required isolation and hold without a prompter,
including resumed runs. Check each receipt against execution and keep
previews, saved results and live access distinct.
