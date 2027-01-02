# Provider and model resolution

- **Status**: Implemented on `development` for [MVP-9](../../roadmap/phases/mvp-9.md) within the activation limits below.
- **Related**: [Provider identities and routes](../../decisions/0186-provider-identities-resolve-to-approved-routes.md), [spend and price basis](../../decisions/0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [LLM provider seam](llm-provider-seam.md), [signed model catalog](signed-model-catalog.md).

This contract owns identity, definition admission, resolution and the effective
billing basis. [Agent YAML](../contracts/agent-yaml-spec.md) owns authored agent
fields, [config](../contracts/config-spec.md) owns persisted preference keys,
[database schema](database-schema.md) owns DDL, and the [event contract](../contracts/sse-event-schema.md)
owns event serialization.

**Activation limits.** The CLI supports built-in connections, packaged
catalog proposals and explicitly reviewed operator definitions. The stable manual profile adds
signed setup metadata. The native inventory and price authorities remain
local until full seed qualification. See
[signed catalog commands](../cli/commands.md#signed-catalog-commands).
A description of a wire format or local reader does not enable execution
through an unqualified adapter.

## Identity and lookup

| Identity | Contract |
|---|---|
| Provider | A validated 2–32 character lowercase ASCII slug, beginning with an ASCII letter or digit, followed by letters, digits or hyphens. Reserve built-in ids, host-owned prefixes, MCP and secret namespaces, and platform-reserved file names. Reserve ids across trust sources and persisted provider instances. Imported aliases cannot shadow an established id. |
| Model | An opaque, case-sensitive, bounded upstream id. Preserve the original characters on the wire. Control characters, unsafe path interpretations and invalid encoding are rejected at admission. Display names, canonical cross-vendor ids and aliases are metadata. |
| Model reference | A structured pair of provider and upstream model. The documented short spelling splits on the first slash in a qualified input position. An explicit provider makes the supplied model value opaque, preserving legacy slash-containing ids. Bare inputs use exact eligible matches and the documented legacy entry policy. Ambiguity returns candidates and a repair. |
| Route | A validated deployment, including effective protocol, normalized origin and API base path, auth mode, profile and any account/region parameters that affect the product reached. A model may select a route within its provider. Usage, prices and trust qualify this internal identity when routes can differ. A canonical model id carries no route or pricing authority. Resolve the declared route or the operator-approved default for that model. Ask for a route when the qualified pair still leaves multiple eligible choices. |

Core and LLM entry points resolve a reference against an injected registry and
authorized routes. Durable readers accept well-formed retired and unknown ids.
A stored id can remain visible in history while execution refuses with a reason
and the next authorized action. A provider id's syntax and its execution
eligibility are distinct checks.

### Ordered entries and saved choices

Use `modelPlanEntries` on the effective agent after a node override. Entry
zero is the primary. Each later position retains its own exact provider,
model and attempt budget even if two pairs compare equal. Sessions and
nodes without an outer retry share `DEFAULT_PRIMARY_MAX_ATTEMPTS`. A host
that supplies `resolveModelEntry` owns the complete plan. An unavailable or
mismatched result stops resolution for that occurrence. Legacy injected
built-in adapters remain supported. Legacy chat destinations expand in
their recorded order, skipping providers without configurable endpoints.

The CLI installs ordered resolution for new and resumed chat, inline
workflows and new and resumed workflow legs. A session retains its owner
and plan. A workflow retains the effective plan per node. After first
resolution, subsequent admissions for the same position must match its
binding. A primary reviewed route affects that exact selection and its
matching auxiliary call. Independent workflows use the original unbound
resolver. A different reviewer model resolves independently. A named
built-in target cannot silently redirect to the built-in default.
This in-memory comparison ends with the host. Durable choices and accepted
jobs still require their own recorded evidence on restart.

[ADR-0239](../../decisions/0239-allow-bounded-catalog-attempts-in-workflows.md)
allows text operations in inline and saved workflow agent nodes on the
same packaged, personally approved keychain routes as interactive attempts.
Each node and fallback resolves its own deployment. Check the run, node and
start time at dispatch. The parent session pays for an inline run without
lending its selection or widening its grants. A local request bound can
cover a missing output maximum. A missing context size still precludes
a metered reservation. Keep the [billing rules](#budget-and-billing-admission)
and explicit account or provider restrictions.

Version 1 local selections are separate from portable YAML. Match the
owner, plan revision, length and every ordered entry before consulting a
deployment. A native reference fixes the default protocol. A reviewed
reference includes the registration UUID, route, origin and digest. The official Responses
reference is readable ahead of activation. A recognized reference does
not establish credential availability, tool support, a rate or permission
to send. Keep ordinary product writers on the previous representation
until their reader and execution gates pass. Reviewer calls and accepted
job status reads resolve one operation-specific entry with the exact
requested model. For every persisted media job the host must prove the
original target and account, and recover the frozen volume and accepted
cost, before any status request or new work. A model name and today's
configured key cannot establish that proof. The CLI keeps unmarked jobs
parked without prompting for a replacement credential. A failed read
also keeps the job parked. A terminal job outcome ends status polling
without authorizing new requests for blocked siblings.

A disconnected plan leaves the transcript readable
without starting an MCP client or probing the chat credential. A protected session or
project choice that this host cannot execute requires a compatible client.
See [storage](database-schema.md) and the
[transition matrix](../../roadmap/phases/mvp-9/provider-model-execution.md#reader-and-writer-transition).

A draft retains its origin across review and restart. A bundled or signed
catalog proposal is catalog-managed. An independent import or manually
defined connection is operator-owned. Matching the ID or even the complete
definition of an operator connection cannot transfer its review to a
publisher. A catalog withdrawal applies within its scope to catalog-managed
connections. An independent operator route does not inherit a withdrawal
by slug alone. An older record with unresolved ownership needs review.
The absence of a current bundle cannot establish private ownership.
Inspect [connection state](../cli/provider-and-model-management.md#connection-state-and-focus)
before reconnecting.

## Definition contract

The public artifact, operator files and the wizard use the same normalized,
versioned definition. Validate bounds and syntax before schema validation.
Zod in `packages/shared` owns the normalized schema. Export its versioned JSON
Schema and test parser parity against the same fixture corpus. Site and editor
URLs are annotations only. Validation uses the installed schema offline.

The v1 decoder and its structural JSON Schema export are available from
`@relavium/shared/provider-definition`. The host checks exact UTF-8
byte counts, reserved identifiers and cross-field relationships with
the decoder. The exported schema describes the portable shape.
Successful local validation produces a SHA-256 digest of the canonical
decoded definition. This digest identifies the proposal for later
review. An operator can replace a saved draft by supplying its current
revision and digest together. The compare and update are one registry
transaction. Restoring identical content does not revive older revisions. An identical
definition keeps its revision. A new revision needs its own route review
before activation. Route normalization and approval belong to the host.

### File and field representation

The CLI reads a single explicitly selected `.toml`, `.yaml` or `.yml`
file through its bounded configuration reader. It resolves relative paths
from the working directory. The definition’s `id` supplies the provider
identity independently of the filename. `provider init` writes TOML to
stdout by default. See the [import and replacement commands](../cli/commands.md#arguments-and-local-policy).

There is no automatic scan of `~/.relavium/providers/` or project folders.
Editing a file does not update a saved definition. Import the new revision
explicitly, then review its destination and credential source again.

Accept UTF-8 up to 256 KiB with maximum depth 12, up to 16 routes including the implicit default, 500 authored
models, 64 scoped profile overrides and 32 bounded discovery field mappings.
Use the existing TOML parser and a YAML 1.2 core parser with one document.
Reject duplicate keys, aliases, anchors, merge keys, application tags,
unsafe map keys and non-data values. Both decoders map only JSON-like primitives
and records to the input validator. Optional fields are absent when unknown.
Paths, label strings and model data are byte-bounded after decoding as well.

| Field | v1 input and rule |
|---|---|
| `schema_version`, `id`, `name` | Required. Version is integer 1. Use the [provider id rules](#identity-and-lookup) and a nonempty visible name of at most 128 UTF-8 bytes. |
| `protocol`, `base_url`, `[auth]` | Required default route. `protocol` is one of the four named protocols. `base_url` is an absolute URL of at most 2,048 bytes, normalized by the host. Auth accepts exactly `mode`, one of `bearer`, `x-api-key`, `api-key`, `x-goog-api-key` or `none`. Gemini's native auth stays in its built-in adapter. `none` needs a qualified local route. A provider file expresses an auth mode. The host chooses credential custody. |
| `description`, `[links]`, `[operator]` | Optional. Description up to 2 KiB. Link keys are `docs`, `signup`, `terms`, `pricing`, each a validated public HTTPS URL without user information, a query or a fragment. Operator keys `name`, `type`, `region`, `data_use_note` carry bounded statements. `type` is `company`, `public_sector`, `nonprofit`, `individual` or `unknown`. Signed curation links sourced claims to an evidence id. An operator file's statements are labeled local unless matched to independently qualified evidence. |
| `preset`, `[compat]` | Optional versioned preset id and typed overlay. An absent preset chooses the safe preset for the given protocol. The [profile reference](provider-protocol-profiles.md) enumerates keys, values and merge semantics. |
| `[limits]` | Optional `max_concurrency`, `request_timeout_ms`, `stream_idle_ms`, `max_response_bytes`. Safe positive integers that narrow the host cap where present. A profile cannot extend the remaining attempt or run deadline. |
| `[discovery]` | Optional `enabled`, `path`, `shape` and a bounded `field_map` as specified [below](#account-discovery). Disabled with a usable manual model list unless the operator enables a supported recipe. |
| `[[routes]]` | Optional named route objects with `id`, `protocol`, `base_url`, `auth` and optional `preset`, `compat`, `limits`, `discovery`. Route id `default` is implicit and reserved. Each extra route gets its own approval and credential source. Express caller-dependent deployments as separate explicit routes. |
| `[[models]]` | Optional static entries. Required `id`, optional `alias`, `name`, `kind`, `route`, `limits`, `capabilities`, `reasoning`, `status`, `retires_at`, `replacement` and `local_execution`. `id` is opaque, up to 512 UTF-8 bytes and unique within a route. Multiple routes may carry the same model ID. `alias` is operator-local and unique within the provider, distinct from exact ids. `route` selects an approved route id and defaults to `default`. |
| `[[model_overrides]]` | Optional scoped patches `model` plus typed `compat`. Exact provider-local model id match. At most one patch per model. A patch carries wire behavior only. |
| `[billing]` | Optional `class`, one of `metered`, `credits`, `plan`, `free`, `local`, `unknown`. Optional `unit` and `description`. Class defaults to `unknown`. A declaration describes billing and requires independent admission before spending. Effective rates use the [billing record](#billing-record-and-arithmetic) through catalog publication or an operator-owned price override. |

Model `kind` is `chat`, `image`, `audio`, `video`, `embedding`, `rerank`, or
`other`. Its default is `chat` for an operator-entered id on a chat protocol, with
unverified capabilities. Provider discovery classifies an unknown type as
`other` until evidence establishes a supported use. `limits` accepts
`context_tokens` and `max_output_tokens` as positive integers, with output at
most context when both are known. The tri-state capability fields are
`streaming`, `tools`, `parallel_tools`, `vision`, `audio_input`, `structured_output`,
`reasoning` and `prompt_cache`. An omitted field is unknown. `status` is
`active`, `deprecated` or `retired`. `replacement` is a qualified model
reference and needs its own eligibility check. `reasoning` describes known
effort tiers from the existing [reasoning contract](llm-provider-seam.md)
for that model and its adapter capabilities.

Routes and provider ids are case-sensitive. The CLI permits explicit
`--provider <id> --model <id>` with an opaque model id. For a qualified field
split at the first slash and validate the first segment. For a legacy
bare lookup, preserve the earlier unambiguous syntax. Use catalog and
registry matches so a legacy model id containing a slash does not silently
select a different deployment. A cross-provider canonical id or alias
is only a hint for display. Reject equivalently normalized route or model
entries that would leave resolution ambiguous.

### Working definition examples

```toml
schema_version = 1
id = "example-ai"
name = "Example AI"
protocol = "openai-chat"
base_url = "https://api.example.com/v1"

[auth]
mode = "bearer"

[discovery]
enabled = true
shape = "openai-data"

[[models]]
id = "example/chat-v1"
kind = "chat"

[models.limits]
context_tokens = 32768
max_output_tokens = 4096

[models.capabilities]
streaming = true
```

```yaml
schema_version: 1
id: example-ai
name: Example AI
protocol: openai-chat
base_url: https://api.example.com/v1
auth:
  mode: bearer
discovery:
  enabled: true
  shape: openai-data
models:
  - id: example/chat-v1
    kind: chat
    limits:
      context_tokens: 32768
      max_output_tokens: 4096
    capabilities:
      streaming: true
```

A static-only definition can leave out discovery. The on-screen and machine
validation result carries `schemaVersion`, `valid` and bounded diagnostics with
`code`, `fieldPath`, `line`/`column` when known, and operator-facing
repair guidance. Render only controlled text when the rejected value might
contain a secret. Local validation and export also refuse recognized
credential-shaped text in free-form fields. Confirmation and export
render the portable projection, with no private grant, key reference,
raw provider payload or captured key.

### Account discovery

Support `openai-data` (`data[]`), `anthropic-data`, `gemini-models`
(`models[]`), and `bare-array` on a qualified profile. Default path and
pagination come from the [protocol profile](provider-protocol-profiles.md).
Allow a single leading slash in an explicit relative discovery path interpreted
under the approved base. Reject traversal, embedded origin, query, fragment
and ambiguous encoding. Field mapping is a fixed set of fields (`id`, `name`,
`kind`, limits and explicit capabilities) to bounded literal JSON Pointers
with at most 8 segments. Apply compatible type and range validation. Preserve
case in raw model ids. A discovered price is evidence for an explicit price
review, never a price-authority field.

An explicit reviewed listing is scoped to the provider UUID, route and
credential binding revision. The CLI runs at most three concurrent account
checks and limits a portable listing to ten pages, 5,000 rows, 2 MiB decoded
per page and 10 seconds overall. A complete page requires HTTP 200,
`application/json`, the declared collection and conclusive pagination for
the selected profile. HTTP 206, `Content-Range`, `Link`, unsupported continuation
indicators, repeated cursors, authentication failures, throttling and aborted
requests leave the last complete batch intact. A schema-valid terminal list
can be empty. A missing collection cannot confirm an empty account.

Only a complete, current `provider refresh` result for a keychain binding
or approved no-key loopback connection can replace its durable observation.
An environment-source listing and `provider test` on a custom ID are
invocation-only. When a complete environment listing is available during
setup or connection management, choosing a default is limited to IDs in
that listing. The write rechecks the reviewed route and the same local
credential witness. Leaving the connection discards this temporary list.
Order durable refreshes by start within the same binding
so a late result cannot overwrite a newer completed check. Apply the batch
atomically and retain manual declarations, prices, visibility and aliases.
For the same approval and credential revision, retain explicit capability
denials and numeric limits when the next listing omits those fields. An
excluded model remains unavailable. Migration 0060 stores its restrictions
apart from the active inventory so a sparse reappearance cannot erase them.
An explicit replacement value updates that field. A new binding has its own
history. The store can retain 5,000 absent IDs per binding. An overflow
rolls back the whole refresh.
A prior filtered result can exclude only IDs it covered. A built-in listing
can confirm a returned ID but leaves omitted IDs unverified. See the
[native discovery contract](llm-provider-seam.md#model-discovery--the-listmodels-capability-adr-0064).

Refreshing a model list leaves the connection definition untouched. Check
that the adapter still addresses the registered endpoint before discovery,
then check the registration again in the same write transaction as the
list replacement. Discard a result from a changed registration and ask the
operator to restart for a changed adapter destination or refresh again for
a registration change on the same destination. A stored legacy endpoint
outside the client's supported routes remains intact. Discovery refuses to
send credentials on that connection and offers a compatible connection.

## Approval and credential lifecycle

For a built-in account, bind the adapter to the original destination
by value. Read endpoint and key-change state from one current
registration before each native lookup, then read a fresh registration
afterwards, including when the backend reports unavailability. Discard
the result if the destination, record identity, account reference,
revision or active state changed. An interrupted publication requires
repair. Do not substitute an environment credential for a changed
binding. Reopen the client after a destination or account change.
A prepared query can be reused. Its values and any credential remain
specific to the operation. Display presence cannot authorize use.

| Source | What it may authorize |
|---|---|
| Built-in code | Fixed official routes, auth and protocol guardrails for all four ids. Optional existing environment credentials follow host-owned consent and precedence. The catalog supplies models and metadata. |
| Signed catalog | Presents a provider and its proposed routes. Requires a local operator binding before first use. A change to the effective destination, credential audience, protocol or auth mode suspends the old binding for that action. |
| Operator file or wizard | Creates a draft. The same local review and target verification apply to either source. Organization policy can narrow, constrain or require approval without granting the execution capabilities of a project file. |
| Project | References an existing operator-approved route or presents a proposal for explicit import. Proposed bytes and their resolved target are shown and reviewed. Direct project configuration cannot grant credentials, egress, an unpriced exception or mirror authority. |

The host prepares one immutable route projection, displays its origin and meaningful
API path/account scope, and uses that same projection for the confirmation and
the request. Approval precedes every first authenticated discovery or probe,
with separate disclosure for the first model request from a workspace or an
explicit cross-provider fallback. Recheck live credential binding, missing grants,
revocation and destination immediately before every egress, including retry,
resume, reviewer, model refresh and non-TTY. A stale dialog cannot authorize a
changed target. Address validation uses the existing shared egress primitive.
For a portable route, the host checks the exact registry, policy and binding
under a short SQLite write fence and starts the validated native connection
within that fence. Replacement or revocation blocks new admissions. Native
work already admitted keeps its existing lifetime and accounting ownership.
Applicable catalog provider and route withdrawals remain in force during
account discovery and catalog setup even if the selected bundle cannot be read.

Public endpoints require certificate-validated HTTPS. Local support is an
operator-only, exact loopback origin and port permission. HTTP requires literal
loopback and an explicit local decision. This permission uses no inherited
credentials, address discovery or redirects. An HTTPS intranet route or mirror
requires a separately reviewed operator/organization host policy bound to
the exact origin and admitted address scope, with validated DNS/TLS and redirect
refusal. No configuration can widen an approved route implicitly.

Allocate a fresh credential reference when replacing a key. Publish the
definition, approved route identity and reference together through a versioned
host transaction. Read-back/activation checks precede retirement of the previous
reference. During cancellation, partial failure or a parallel edit, preserve the
last complete binding or show a recoverable inactive draft. Use a durable,
secret-free pending record for cleanup and never delete a reference still used
by another committed binding. A bad or detached custom route refuses execution.
To use a legacy custom endpoint with the new registry, import an independent
provider ID and supply the credential through its reviewed source. Existing run
records retain their recorded provider and model identity.

### Binding identity and credential selection

Normalize using the shared URL validation path. Lowercase and IDNA-normalize
the host, materialize the scheme and effective port, and remove a single
trailing API-base slash. Reject URL user information, fragments, origin
queries, unsafe mode combinations and ambiguous path segments before
creating a binding. Relative request paths retain the approved base prefix.
Require the approved protocol to own the request framing and auth header.

Compute `routeKey` as SHA-256 of the UTF-8 JSON tuple
`["route-v1", providerId, routeId, scheme, host, port, basePath, protocol, authMode, accountScope]`,
where `accountScope` is the literal reviewed scope or `null`. `revision` is a
positive host-assigned sequence for the approved definition and its own
configuration. The route key identifies the deployment. The definition
digest also binds protocol profile and model-level overrides. A confirmation challenge binds action, complete
definition digest, expected prior revision and current prompt ownership.
Any change to the compared revision, bytes or effective route invalidates
the challenge. Availability and probe cache keys additionally carry the
credential binding revision. Fingerprints carry no resolved secret. Draft
inspection computes this tuple with `accountScope = null` and shows the
proposed route fingerprint. A binding must use its own reviewed account
scope and expected prior revision when it admits the route.

The offline review flow records the selected credential source and appends a
route approval revision. It compares the reviewed draft revision, definition
digest, route fingerprint and prior approval revision in one transaction.
An unchanged approval returns its existing revision. The draft remains inactive
until the host admits the credential binding and the runtime qualifies the
connection. The approval stores neither a credential value nor a credential
reference. The approval transaction assigns the operator's stable provider
UUID when it first records or reconfirms an admitted review. The UUID stays
the same across later drafts and route revisions. A registry awaiting migration
keeps existing drafts and approvals readable. Re-import the definition to
apply the migration before recording or reconfirming an approval. The
[database contract](database-schema.md#mvp-9-provider-catalog-and-spend-persistence)
owns its persistence.

For a route approved with the OS keychain source, the host can record a
locally verified key before the runtime connection is enabled. The key is
entered through a masked prompt or a pipe. A policy-based approval requires
the same owner-controlled binding policy at reservation and publication.
The host compares the exact approval, current definition and previous
binding under the write lock, reserves a fresh account in a durable intent,
writes and reads it back through the OS keychain, and publishes the new
binding revision. The previous locally recorded key remains available until
that commit. The new binding is still a draft and is ineligible for egress.
A runtime-active binding must also follow the qualification and dispatch
ownership checks below before retirement.

The CLI holds an exclusive SQLite claim in a separate private lock file
while entering the keychain and updating custody. Kernel release of that
claim permits another command to recover an interrupted intent. The
history DB uses full commit synchronization for custody writes. On macOS
it also requests full filesystem synchronization for custody commits
and history checkpoints. The keychain service is scoped to the device,
inode and birth timestamp of the owner directory and database. Copying a
registry to a new file identity gives it a separate namespace and requires
fresh credential entry. Restore to a new file and replace the old path
with writers stopped. In-place rewriting of the SQLite file is outside the
custody restore contract.

Cleanup can delete only a retired or abandoned account within the verified
registry scope and outside any current binding. Removing the local binding
commits before keychain deletion. A stop after commit keeps the outcome and
reports pending cleanup when the output is still deliverable. Local
inspection reads recorded authority and custody without retrieving a key.

For these reviewed routes the CLI admits keychain custody on verified local APFS and the qualified
Linux storage profiles. Windows needs native registry ACL verification
before this custody path can be enabled. Offline route review remains
available according to the platform rules below. On a profile without
reviewed key storage, Home can present the generated environment source
for an authenticated HTTPS route. It requires a present credential and
explicit approval. Such a route appears in the picker while that source
is available. A keyless local connection needs neither source. Built-in
key storage follows its separate [credential-source contract](../contracts/config-spec.md#proposed-standard-environment-key-consent--mvp-2).

Built-ins keep their existing standard environment consent and precedence
on their official routes. For a custom binding select the source explicitly:
an OS keychain account, an operator-provisioned environment entry or the
qualified no-key local source. The generated default-route environment
name is `RELAVIUM_PROVIDER_<UPPERCASE_ID_WITH_UNDERSCORES>_API_KEY`.
For a named route, generate `RELAVIUM_ROUTE_<UPPERCASE_ROUTE_KEY>_API_KEY`
using the entire hexadecimal route key. The environment name never comes
from a definition or project file. An additional route requires its own
operator binding. A keychain failure and
an absent key have distinct diagnostics. A failed keychain read never
searches unrelated environment names. Attach one owned header at dispatch.
Known vendor credential names remain reserved outside the matching official
route.

Launch checks the keyless connection of the primary and every declared
fallback before sampling provider credentials or attaching tools. A required
workflow node includes a connection repair in its refusal. If a branch can
skip a disconnected agent, the workflow can start and leaves that agent's
MCP connections idle. Resumed workflows preserve the frozen grants and skip
MCP startup for disconnected agents. Interactive chat can restore their
transcripts. In the resumed chat, use `/models` and **This chat** to choose
an available model before sending. Scripted resume requires an available
connection. Saved chats also retain the reviewed deployment of each portable
fallback and the endpoint digest of each OpenAI or DeepSeek fallback. A
missing or changed binding requires a fresh selection for that chat. A
legacy chat without one of these bindings opens the same repair flow.

The host admits egress in this order: resolve provider/model/route, check
caller scope and current grant/registration state, prove output and budget
bounds, acquire the route's current dispatch ownership, validate the
destination, resolve the bound credential, and send on the validated
connection. Abort stops release of pending work. Publishing a suspension
or removal fences future admissions. In-flight requests keep their
recorded endpoint, revision and billing basis. Use the shared validated
route primitive for public, exact loopback and explicitly admitted intranet
modes. Public HTTPS and qualified intranet keep TLS hostname verification.
Provider and catalog transfers have independent egress ports.

### Publication and recovery

1. Begin a compare-and-set mutation at the current provider revision and
   persist intent, approved digest and expected prior revision. Preview or
   cancelled validation has no committed effect.
2. For a new key, allocate a fresh namespace account and write the key to
   the OS keychain. For file-backed changes stage the exact validated file
   under the [config publication contract](../contracts/config-spec.md).
3. Verify the candidate and atomically activate its durable projection with
   approval and keychain reference. SQL read-side operations admit only a
   committed revision. A changed file is a new proposal. An authorized edit
   to the host or auth configuration suspends the previous binding for that
   candidate while the operator reviews it.
4. After commit, retire superseded key references through a recoverable
   cleanup task. Never retire a reference held by another active revision
   or admitted operation. Cancellation before commit leaves the previous
   committed revision and a cleanup record. Cancellation after commit
   reports the committed result. Recover only when recorded proof, file
   digest and keychain state match. Otherwise leave the candidate inactive
   with a repair and keep previously verified history.

### Headless provisioning

The operator or CI administrator can provision an explicit operator-owned
route policy containing the canonical deployment identity and allowed
credential source before invoking Relavium. Use an owner-readable,
owner-controlled regular TOML file in the operator home or an admitted
administrator policy location outside the workspace. The CLI accepts
operator-owned TOML under the operator home on Linux and macOS. It checks
the directory chain, refuses linked files and requires `0600` on the file.
On macOS, it also verifies effective access controls on the held file and
each directory descriptor. Windows uses interactive route approval until
headless policy ownership can be verified there. Administrator policy locations
require a separate admitted policy root. Select the file explicitly with
`--binding-policy <file>` when admitting the route. A checked-in file that
copies these fields cannot activate itself.

The file has `schema_version = 1` and one or more `[[bindings]]` entries.
Each entry has `provider`, `route`, `route_key`, `definition_sha256`,
`credential_source` (`keychain`, `environment` or `none`),
`expires_at` (UTC timestamp with seconds and `Z` or `+00:00`) and
`allow_operations` (a subset of
`bind`, `discover`, `probe`, `generate`). Reject duplicate routes and
unknown fields. Use the exact digests from a local preview. Route, definition
and policy digests are bound on admission. On each approval attempt, the CLI
reads the policy and checks its exact digest after acquiring the SQLite write
lock. Lock retries yield to cancellation. Approval uses an initialized registry
so permission changes and migrations stay outside the approval transaction.
The writer verifies the [local registry permissions](database-schema.md#encryption-at-rest)
before opening and under the write lock. The host rechecks operation, expiry
and policy revision before dispatch.
A missing or changed policy
causes a local refusal until re-admitted. Interactive approvals and existing
built-in defaults do not require a headless policy file.

For an intranet HTTPS route, add `intranet_addresses` to its operator policy
entry. Supply 1–16 distinct RFC 1918 IPv4 or unique-local IPv6 literals.
Every DNS answer must be in that set. The transport dials an admitted address
and verifies TLS for the reviewed hostname. Changing the address set requires
reviewing the new policy digest. Exact loopback continues to use its own route
permission and a literal `127.0.0.1` or `[::1]` API base.

For a named local route, copy `routeKey` and `definitionSha256` returned by
`relavium provider explain example-ai --route local --json` into a private
TOML file in the operator home. Choose a future UTC expiry.

```toml
schema_version = 1

[[bindings]]
provider = "example-ai"
route = "local"
route_key = "<routeKey>"
definition_sha256 = "<definitionSha256>"
credential_source = "none"
expires_at = "2030-01-01T00:00:00Z"
allow_operations = ["bind"]
```

Provision the environment or keychain outside the workflow and through
the host's existing credential path. An allow-listed probe operation
requires the independent budget and probe limits. A deliberate
environment binding is scoped to one provider and is never inferred from
a vendor-style variable name supplied by an imported file. Air-gapped
installation can use the catalog bundle and a separate local definition
with the same policy. An incomplete provision returns a typed local
diagnostic before networking.

## Resolution by field

| Field | Authority and result |
|---|---|
| Route and behavior | Built-in protocol and auth guardrails or the operator-approved definition. A discovered value may suggest a supported setting for review. Unknown required behavior disables that route with a compatibility reason. |
| Account availability | Explicit provider evidence for that approved credential/route. A complete reviewed listing can mark an in-scope model absent. A native omission leaves access unchecked. Timeouts, 401/403, throttles and aborted pagination keep the prior list with a reason. Manual entries and historical references survive discovery. |
| Capabilities and limits | Resolve operator constraints, organization restrictions, verified probe evidence, bounded provider discovery and signed metadata field by field. Unknown stays unknown. A credible restrictive limit wins for a wire request and a conservative upper bound wins for an estimate. A file or probe cannot promote an unverified feature to an automatic execution grant. |
| Pricing | Use explicit operator rates with a visible divergence and subject to organization policy, then applicable organization rates, then admitted signed rates for the resolved deployment. A provider's live discovery price may be shown as evidence for reviewed import. Keep all relevant counters, currency, source, observed date and effective date. |
| Display and lifecycle | Keep operator aliases and visibility above signed information and discovery. Choose a documented earliest retirement when sources disagree. Retired models remain explainable and get a replacement suggestion where evidenced. Switching is an explicit user action. |

The effective view distinguishes selected, available, priced, eligible and verified.
It includes separate timestamps for signed metadata and account discovery.
The [reviewer](../contracts/config-spec.md#reviewer) uses the operator-selected
chat connection by default when enabled. An explicit alternative requires
independent eligibility on the same built-in provider's official endpoint. A workflow, fallback or resume cannot infer
a new recipient from a stale alias. Conflicting values and missing data are
inspectable through the same explanation service used by the GUI projection and CLI.

### Selection order

| Entry | Selection |
|---|---|
| Authored workflow or `--agent` | Use the authored provider/model pair, or the next explicit entry under the existing fallback policy. Unavailable entries report the authored location and applicable repair. |
| Reopen existing chat | Restore the recorded selection, then revalidate against the current admitted route and spending policies. Change it only through a successful reseat. An unavailable saved selection opens the repair flow. |
| Fresh chat or one-shot | Use an explicit invocation selection first, then the operator’s local project choice, the resolved project/workspace `[chat]` default, the operator’s global preference, or a key-aware starter. A stale explicit preference presents a repair. Advancing to a different provider is a deliberate choice. |
| Reviewer | Revalidate the exact chat connection for session review. Check route, price and features independently for an explicit alternative. Where it is unavailable, follow the reviewer entry point's explicit recovery. |

Retain legacy chat flags and operator defaults where they identify one eligible
pair. Try exact model matches first. A legacy case-insensitive spelling can
resolve during compatibility only when an exact match is absent and exactly
one compatible historical id remains. Report the qualified repair on ambiguity.
An explicit `provider` plus opaque model sends the registered upstream id.
A valid provider identity in an authored file, default or saved session can
outlive its connection. Keep the reference readable. Runtime admission needs
an active route for that identity before reading any route credentials. A
draft or retained record alone supplies no endpoint, credentials, rates or
capability verdicts. Built-in setup and vendor environment variable names
apply only to the built-in adapters.

Visibility, favorites and recent activity affect picker ranking. They cannot
change an authored or saved selection. Project defaults live in the operator
preference store under the admitted project identity and are subject to
organization route restrictions.

## Billing record and arithmetic

Represent amounts as a decimal string without exponent, sign, locale
separator or rounding at import. Require a normalized currency/unit and
quantity denominator for each meter. Reject duplicate meters and overlapping
rate entries with different rates. A record identifies `provider`,
`model`, the distribution's named `route`, `effectiveFrom` (UTC timestamp),
`unit`, `scale`, `rates`, `contextTiers`, optional `timeRules`, and
`evidenceRef`. Optional `effectiveUntil` is exclusive. Public catalog price
entries use the provider's published route template, never an operator's
local address or binding. Resolve to the local approved route and confirm
that its billing scope matches before applying a rate.

| Billing field | Meaning |
|---|---|
| `unit` and `scale` | `USD` with scale 8 (one microcent is 10⁻⁸ USD), or immutable provider-scoped credit unit `<provider>:<code>` with decimal scale 0–8. One provider bill may have multiple measured quantity types and one currency unit. |
| `rates[]` | `meter`, decimal `amount`, integer `per` and `quantityUnit`. Use base meters `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, independently documented `reasoning_tokens`, `output_images`, `output_audio_seconds`, `output_video_seconds`, or `requests`. Use `tokens` with denominator 1,000,000 for token meters. Other v1 meters use denominator 1 and quantity unit `images`, `seconds` or `requests`. |
| `contextTiers[]` | Ascending positive `minInputTokens` thresholds, inclusive, with complete `rates` vectors for differing tiers. Empty means use the base rates. Tier activation uses total input including cache read and cache write. A context threshold or multiplier is part of the effective price function and participates in decline detection. |
| `timeRules[]` | Optional ordered rules with `weekdaysUtc` (ISO weekday integers from 1 through 7), inclusive `startUtc` and exclusive `endUtc` (minute-resolution `HH:MM`, where only the end may be `24:00`), decimal `multiplier`, `meters`, `evidenceRef` and optional `calendar`. Calendar includes `id`, `version`, inclusive `validFrom`, exclusive `validUntil` and `excludedDates` as UTC dates. Split overnight windows. Apply only non-overlapping rules for a meter. |
| `evidenceRef` | Record id from the [catalog evidence model](signed-model-catalog.md#publisher-source-and-validation) or an operator revision. Carries source, observation and effective date. Users see issuer, scope, and qualification, without relying on raw vendor output. |

Validate exact spelling, non-negative decimals, positive multipliers,
at most 12 fractional digits and the meter's accepted range. Limit a rate
record to 16 tiers, 16 time rules and 12 meters. Bound its intermediate
integer products to a 256-bit unsigned range and return only checked
safe integer amounts. Existing USD CLI flags keep their documented
8-decimal input rule in the built-in pricing store. The
[reviewed route command](../cli/commands.md#pricing-an-approved-route)
uses the record below. A valid record alone does not qualify a tariff for
execution. The CLI’s reviewed text path requires input and output meters
and does not admit a schedule with a distinct `cache_write_tokens` rate.

```json
{
  "provider": "example-ai",
  "model": "example/chat-v1",
  "route": "default",
  "effectiveFrom": "2026-12-04T00:00:00Z",
  "unit": "USD",
  "scale": 8,
  "rates": [
    {"meter": "input_tokens", "amount": "0.25", "per": 1000000, "quantityUnit": "tokens"},
    {"meter": "output_tokens", "amount": "1.00", "per": 1000000, "quantityUnit": "tokens"}
  ],
  "contextTiers": [],
  "evidenceRef": "example-standard-text-v1"
}
```

Base input, cache read and cache write are disjoint. Convert provider totals
into disjoint quantities with presence-aware checks before pricing.
A billable reasoning subset is charged once. When a separate reasoning
rate applies and the reported output includes reasoning, subtract the known
reasoning count from ordinary output. An unavailable quantity for a required
meter marks the route incomplete. Free pricing requires evidence and explicit
admission. A missing cache-read discount uses the regular input rate when
authorized by the meter semantics. Unknown cache-write pricing is incomplete
when the request can incur a distinct write fee. Media already priced as input
tokens is excluded from a separate token charge.

For each meter compute `quantity × rate × multiplier ÷ denominator` using
integer numerator/denominator arithmetic and bounded bigint intermediates.
Convert into the smallest unit at the contract boundary, reject unsafe results,
and use the existing half-up accounting rule for complete usage, with
conservative round-up for reservation. Reserve the highest applicable estimate
across admitted rate tiers and feasible time windows using the approved output
cap and input/media estimates. Include candidate higher multipliers when a
condition is unknown and exclude candidate discounts. Build the realized
basis only from authoritative usage and the frozen rate rules. When the
application window cannot establish the exact bill, keep the conservative
exposure and record incomplete usage/pricing under ADR-0104.

Example acceptance fixture using DeepSeek V4 Pro's published rates on
2026-12-04. A 1,000-token, output-only arithmetic fixture gives 198,000 µ¢
at `1.98 USD/Mtok` and 396,000 µ¢ at `3.96 USD/Mtok`. The publisher must model
the documented UTC weekday periods and holiday exception as dated evidence.
Unknown calendar coverage keeps the possible peak charge in the estimate.
These are test vectors for rate arithmetic and migration. Live prices enter
through governed evidence. [DeepSeek published prices](https://api-docs.deepseek.com/quick_start/pricing/)

### Spending state

| State | Admission before provider I/O |
|---|---|
| Qualified price and compatible policy | Reserve in the matching cap unit and record the effective price basis. Release the reservation on provable pre-dispatch abort. Settle with complete usage, or transfer applicable reserved exposure to the uncertain ledger on an unknown outcome. |
| Missing price or meter, unsupported currency, stale strict view | Refuse when a compatible financial cap or strict policy is in effect. Report the concrete gap. A local draft may still be validated and a read-only account check may be available. |
| Authorized uncapped BYOK | Admit an otherwise authorized request on a qualified protocol with the normal credential, model, transport, request-bound and egress checks. The provider's terms govern acceptance. Missing pricing or telemetry and a reported zero balance are observations. Record the attempt and the available usage or cost evidence. A configured financial cap or strict policy still refuses unbounded spending. [ADR-0208](../../decisions/0208-provider-account-limits-govern-uncapped-byok.md) |
| Verified local, plan or free classification | Use a separately approved class grant and configured operational limits. An expired promotion or an unproven plan moves to missing billing until qualified again. |
| Credits | Use the matching provider/account/unit cap and durable reservations. USD totals and native credit totals remain separate. Unknown required meters or a mismatched account policy refuse credit egress. A USD-only workflow has no credit allowance. |
| Outcome unknown after dispatch | Suppress automatic retry and fallback for that attempt. Display the pending or uncertain result. A qualified status request has its own route guard and operation budget. |

An executable route, an active credential, an applicable price, and a budget
reservation are distinct facts. A preview or previous successful probe cannot
stand in for the request's current authorization. Persist one effective basis
before dispatch, reuse it at settlement, and update ledger and projections
with the existing durable effect/usage identity. A duplicate settlement
is idempotent. The [budget and billing admission](#budget-and-billing-admission)
rules govern repricing and continuation.

## Budget and billing admission

For a reviewed portable model, admission uses the exact provider, model and
approved route. The supported USD text path checks the price revision before
setting up the request and under the native connection fence. It reserves
from the approved context ceiling and the effective output cap or known
output ceiling. A successful call settles from qualified provider usage.
Unknown outcomes retain their exposure, and a call that proves it never
dispatched releases its reservation. See the [database
schema](database-schema.md) for the durable fields.

[ADR-0257](../../decisions/0257-bound-local-chat-requests-and-wait-for-route-capacity.md)
separates the token estimate from the transport limit for an operator-defined
OpenAI Chat deployment on keyless loopback. It must declare local execution
and use a verified non-metered operator price, without an unpriced grant.
Estimate the current request including tool definitions and history. Reserve
space for the effective output allowance within the tighter of declared and
account context limits. When the deployment declares an output maximum
and the request omits a cap, use at most 4,096 tokens and half the effective
window, respecting any tighter model or account limit. Quote and send the
same allowance. Cap the serialized body at four bytes per input token
of that context, up to 8 MiB. This estimate cannot guarantee a particular
tokenization. Check reported input and output separately and enforce the
shared window on their sum and on any reported total. Charged,
unpriced and catalog connections retain their existing byte checks.

For governed generation the physical concurrency ceiling is eight per
provider and route in this process, or the smaller configured limit. Up to
16 requests may wait in order. Waiting consumes the original deadline and
does not extend a quote. Cancellation removes a waiter. Recheck the route
after admission and before dispatch. Actual transport work retains its slot
through disposal. Discovery and probes do not join the queue.

[ADR-0246](../../decisions/0246-reserve-answer-space-on-the-reviewed-savant-connection.md)
sets one deployment preference. For the reviewed personal Savant 1.4
connection, prefer 16,384 when the context exceeds that amount and the
request omits an allowance. Keep the 4,096 default in narrower windows.
Respect explicit limits and tighter account bounds. Apply the effective
output allowance while retaining the approved input ceiling for the
reservation. A larger allowance can increase the charge. Lower
`max_tokens` to keep the request small.

The exact direct route shares up to four million tokens between input
and output. The [binding check](../../../apps/cli/src/providers/shared-output-window.ts)
also applies the fit check without the preference. First compare the
estimated input with the window left by output. Then check the serialized
body's UTF-8 byte length and the actual output allowance before transport.
The conservative estimate may reject a prompt the tokenizer could fit.
An oversized receipt or conflicting usage leaves settlement uncertain.
Cache and reasoning subsets count once. The policy introduces no
catalog field, new probe or model-wide output maximum.

The portable text transport bounds the serialized request before DNS and
credentials. It sends the explicit output cap or a qualified model limit.
A receipt outside the admitted bounds remains uncertain, and the chain
stops automatic continuation. A signed withdrawal applies even while its
new generation's bundle is unavailable.

For native credits, set `credit_cap` in the exact operator binding entry.
Use the provider id, qualified native unit, decimal scale and
`max_minor_units`. A workflow supplies the matching
[`credit_caps` entry](../contracts/workflow-yaml-spec.md#resource-governance-specbudget)
to narrow this authorization. The transaction enforces both the durable
account exposure and that run's subset. A provider's credit balance remains
separate from USD. An operator may set `local_execution = true` in the exact
`[[models]]` deployment on a keyless loopback route and approve the resulting
definition revision. The declaration attests that inference executes on the
device and incurs no upstream charges. Each deployment needs its own declaration,
including when a loopback API also offers hosted models. A remote `free` or
`plan` route also needs the matching `non_metered_billing` in the operator binding. A reviewed
zero-rate basis can settle the charge at zero while the original missing
or partial provider usage remains visible. A reported quantity above the approved
limits keeps settlement uncertain even when other counters are missing. Input
aggregates can enforce the input limit without inferring a cache split. Invalid,
contradictory and interrupted evidence stays uncertain. A complete usage receipt
is required for metered settlement.

For a reviewed route, HTTP 400, 401, 402, 403, 404, 409, 413 and 422
identify a refusal and guide recovery. The status alone cannot establish whether the service
charged a dispatched request. Retain unresolved exposure and keep a
consumed single-use grant closed. A proven pre-dispatch failure releases
the reservation. See [receipt review](../cli/chat-session.md) before
starting another billable request.

A meter with a verified zero rate or zero quantity contributes zero across
a tariff change. All required counters still need evidence. Contiguous
intervals with the same effective multiplier can span midnight. A gap
uses the base rate, including a day excluded by the calendar. An interval
with more than one possible price for a billable quantity requires review.

Authorized uncapped text uses normal deployment admission and records
unverified cost when a reliable rate is unavailable. Existing
`unpriced_grant` bindings and their durable records remain readable. A
configured legacy one-invocation policy retains its own accounting semantics.
A financial cap, strict pricing or a signed withdrawal still controls
admission before dispatch. A completed uncapped request with a known tariff
may return its response when only trustworthy usage fields are absent. The
route ledger retains the outstanding estimate and reports unverified cost.
Invalid, contradictory, out-of-bounds and interrupted evidence preserve the
uncertain outcome. Workflow pending records protect an unfinished vertex from
redispatch. Inline workflows and delegated workers await the parent ledger's
acknowledgement before sending a provider-managed request.

A native temperature repair consumes a fresh attempt and admission after a
qualified rejection. The omission applies only to the repaired request.
An unverified compatible endpoint's response cannot establish a safe
repair. A native session rechecks its observed recipient before admitting
waiting input and again at the physical start. The session retains only a
private comparison capability. Neither a credential nor a derived account
identifier belongs in a receipt. External edits that predate the current
process cannot be detected from a keychain reference alone.

- Normalize USD into Relavium's integer microcents with conservative upward
  rounding for reservation. Pin applicable time, context, modalities, cache and
  output meters, including unknown meter/condition behavior and output caps.
  The [signed catalog](signed-model-catalog.md#effective-price-admission) owns
  acceptance of candidate rates. Estimate, reserve and settle against the
  same admitted basis. Unknown counters or incomplete usage remain explicit
  under [ADR-0104](../../decisions/0104-unknown-provider-usage-is-durable-cost-uncertainty.md).
- A finite monetary cap or strict policy refuses a route whose required spending
  cannot be bounded in the applicable unit. Headless automation needs the
  existing authority for its deployment. With that authority and no financial
  cap or strict pricing policy, missing pricing or account telemetry leaves
  ordinary admission available. Workflow data, fallback and chat mode use
  the deployment authority already granted to their caller.
- Credit limits are provider/account scoped and use a named unit with a declared
  decimal precision. Reserve the worst-case amount and settle only against
  supported usage with explicit uncertain cost for a possibly billed attempt.
  Use an enforced aggregate cap for concurrent attempts. A credit provider without
  a verified rate/meter implementation may serve qualified uncapped requests
  under its own terms. Budgeted credit requests require an enforceable rate and
  metering. Verified free, plan and local billing each carry their distinct
  evidence for qualified settlement.
- Freeze the workflow price view for each run while retaining the actual
  effective time/usage curve for future attempts. Chat may adopt only a
  conservatively higher accepted basis at a turn boundary with a new recorded
  reference. An affected pending offer follows the existing stale-quote rule.
  An aged or superseded view cannot authorize fresh spending after a stricter
  global policy or security revocation takes effect. At a safe boundary require
  an explicit repricing action if the older basis would understate the currently
  established higher rates. Already admitted media jobs settle from their
  durable submission evidence. A historical total stays attached to its
  original evidence.
- Record generation, manifest digest and effective route/rate provenance used by
  the estimate and realized accounting. A manifest alone cannot reconstruct
  an operator override or a partially applied price decline. Store the minimal
  effective basis, or a stable reference to retained immutable basis data,
  sufficient for explanation after refresh, deletion and retention. Store no
  credential reference or request content in that audit projection.
- A completed uncapped request may have unverified billing. An ambiguous
  dispatch outcome remains uncertain without automatic repeat or fallback.
  A protocol-specific status query uses an explicit supported operation on
  the same approved provider.

### Provider account observations

Use documented, reviewed read-only endpoints on the approved destination.
Route and credential guards, DNS and address policy, cancellation and bounded
response parsing apply. Model output and workflow data have no authority to
choose account endpoints. Retain normalized values in the provider's native
unit with their account or route scope and observation time. Only show a reset
time when the provider reports one. Keep native credit and USD separate unless
an approved conversion exists. Account values live outside the model catalog.

Scope cached facts to the provider, approved route and current credential
binding. Credential or approval changes retire the old observation. Display
age or staleness and offer an explicit refresh. On failure retain the last valid
observation or show the unavailable state. Keep account reads off the dispatch
path. A cached zero or exhausted quota is informational. A current provider
refusal supplies the actionable account outcome. Log only bounded error
categories and safe facts. Raw account payloads and secrets stay in the host.

### Usage and account outcomes

| Evidence | Display and persistence |
|---|---|
| Measured usage | Record the counters the provider actually supplied, with their native quantity and scope. |
| Catalog-derived estimate | Label the effective rate, calculation basis and estimate independently from collected charges. |
| Provider-settled charge | Show the verified collected amount in its native unit, including a verified zero. |
| Unknown or partial | Retain the observed fields and mark the remaining amount or usage unavailable. Each dispatched attempt retains a durable usage identity. Settlement is idempotent. |

Show an informational billing line in connection or usage details when a new
route or credential has unverified costs. A quota or credit refusal offers an
account remedy without an automatic retry for that refusal. A temporary
throttle follows the existing retry policy. Authentication errors direct the
operator to the credential. A post-dispatch unknown outcome keeps its
uncertainty and stops automatic repeat or fallback. A reported or cached zero
balance is an observation for an otherwise permitted request.

## Protocol and migration evidence

Qualify wire behavior and discovery using the
[protocol profiles and fixtures](provider-protocol-profiles.md).
Any retained remote state or provider-executed tool needs its own
capability, authorization and billing evidence. Keep opaque continuation
values within the approved protocol, route and model through reseat and fallback.

Every read/migration test covers legacy configuration, YAML, declared defaults,
user price overrides, model refs and cost/usage records. Move source-attribution
writes to the new key after compatible reads have landed. Entries with an ambiguous
historical provider retain an explicit legacy attribution. Cross-check totals
before and after schema migration. The [MVP-9 acceptance plan](../../roadmap/phases/mvp-9.md#acceptance-and-evidence)
owns the end-to-end evidence and the [database reference](database-schema.md)
owns schema and downgrade compatibility.
