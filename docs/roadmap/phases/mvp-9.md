# MVP-9 — Provider, model and MCP management

- **Status**: Steps 1–6 and the four provider and model implementation steps merged into `main` in [PR #106](mvp-9/implementation-log.md#pr-106-merge-checkpoint-2026-12-13) on 2026-12-13 (`7d0c44f0e`). MVP-9 remains open for qualification and handover.
- **Workstreams**: [2.6.I](phase-2.6-conversational-authoring.md#26i--provider--mcp-management-from-the-home), [2.6.Q](phase-2.6-conversational-authoring.md#phase-2-6-q).
- **Related**: [Current state](../current.md#next-work--the-cli-mvp), [Home as the CLI](../../decisions/0122-the-home-is-the-interactive-product.md), [MVP-11](mvp-11.md), [release decision](../../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md).

The [provider and model target design](mvp-9/provider-model-redesign.md)
of 2026-12-12 covers the remaining routing and catalog work across V1–V7.
Revision 2 records the [disposition of all 16 review findings](mvp-9/provider-model-redesign.md#review-disposition).
The [review checkpoint](#provider-and-model-design-review-2026-12-12)
separates the original evidence from implementation and release gates.
The [review corrections](mvp-9/pr-106-corrections.md) and [rollout register](mvp-9/implementation-log.md#rollout-register)
distinguish merged behavior from test-only paths. Track the [six publication holds](mvp-9/qualification-2026-12-13.md#publisher-comparison),
[remaining evidence](mvp-9/qualification-2026-12-13.md#remaining-evidence-to-collect)
and [network MCP qualification](mvp-7/results.md#what-remains-to-qualify)
under the corresponding activation gates.

**2026-12-15 · Maintainer decision.** [ADR-0227](../../decisions/0227-use-provider-evidence-for-interactive-catalog-models.md)
sets the current acceptance scope. Use public provider evidence, the
reviewed packaged catalog and local integration and recovery checks.
Post-release feedback is voluntary. Paid inference, a fixed participant
count, production signing, recovery-seed custody and a four-week trial are
outside the MVP-9 exit criteria. Retain the signed-channel requirements
before any change of price authority or automatic distribution. Earlier
checkpoints below record their original scope.

## Outcome

A person installs Relavium, connects a provider, sees which models their account can
use, chooses one and starts work. They can add a private gateway or a local runtime,
move a definition to another machine, rotate a key, recover from a failed update,
and explain an old run's model and price from the Home. A change to a model or price
in the Relavium Catalog reaches compatible clients through a catalog publication.

The maintainer's scope direction brings the **complete provider and model
management lifecycle into MVP-9**. MVP-9 owns its design, implementation,
public directory, packaged catalog, migrations, local evidence and operator handover.
MVP-10 still owns the publication of the CLI binary. The original MCP scope and
its acceptance stay in 2.6.I. This plan owns the provider and model acceptance
and the integration with MCP on the shared Home.

| Owner | Canonical home |
|---|---|
| Execution order and live progress | [Current state](../current.md) |
| Scope, review units and acceptance | This plan |
| CLI journeys, screens and copy | [Provider and model experience](../../reference/cli/provider-and-model-management.md) |
| MCP registration, tool grants and management | [MCP management](../../reference/cli/mcp-management.md) · [MCP transport contract](../../reference/shared-core/mcp-integration.md#mvp-9-credential-discovery-and-authority-contract) |
| Command names, scripting and compatibility | [CLI commands](../../reference/cli/commands.md#mvp-9-provider-model-and-catalog-commands) |
| Model identity, route admission, pricing and durable history | [Provider and model resolution](../../reference/shared-core/provider-and-model-resolution.md) |
| Provider wire profile, account discovery dialects and probe matrix | [Protocol profiles](../../reference/shared-core/provider-protocol-profiles.md) |
| Catalog build, delivery and verification | [Signed model catalog](../../reference/shared-core/signed-model-catalog.md) |
| Catalog publishing and incident procedures | [Operator runbook](../../runbooks/operate-the-model-catalog.md) |
| Settings, authored files, DB and events | [Config](../../reference/contracts/config-spec.md#mvp-9-provider-and-catalog-configuration) · [Agent YAML](../../reference/contracts/agent-yaml-spec.md#mvp-9-provider-identity) · [Workflow YAML](../../reference/contracts/workflow-yaml-spec.md#mvp-9-provider-routing-and-credit-caps) · [SQLite storage](../../reference/shared-core/database-schema.md#mvp-9-provider-catalog-and-spend-persistence) · [Events](../../reference/contracts/sse-event-schema.md#mvp-9-catalog-and-route-provenance) |
| Technical decisions | [Open decisions](#decisions-and-release-gates) |

## Research and current baseline

| Evidence | Design consequence |
|---|---|
| I1. The [native setup](../../reference/cli/home.md#first-run-onboarding-wizard-25g-s8) already shows the actual adapter origin before validation, owns masked input through cancel/resize and supports retry. The [shell commands](../../reference/cli/commands.md#relavium-provider) already register, list, set, test and remove keys. | Extend the coordinator and command operations. Qualify the proposed connection flow in both hosts and preserve existing machine results. |
| I2. [Provider factories](../../../packages/llm/src/providers.ts) choose three protocols from four ids. A custom HTTPS address reuses an OpenAI or DeepSeek id. [Model metadata lookup](../../../packages/llm/src/catalog/lookup.ts) and [pricing](../../../packages/llm/src/cost-tracker.ts) key by model id. [Admission](../../../packages/core/src/engine/budget-governor.ts) forwards that id to its estimate. | Establish the pair throughout the selector, call, estimate, quote, settlement and history. Order this before a new identity becomes executable. A price from the official deployment can currently be returned for the same id on a custom route. |
| I3. [Database schema](../../reference/shared-core/database-schema.md) already has provider-qualified live rows. Metadata and session-cost aggregation have different older keys. The [reviewer](../../../apps/cli/src/chat/reviewer-model.ts) also requires a priced, operator-selected model of the session's provider. | Keep the live row identity and qualify the other reads and writes. Migrate historical attributions conservatively. Recheck every execution entry and the reviewer. |
| I4. [The model popup](../../../apps/cli/src/popups/models-session.ts) loads a local projection and refreshes connected providers in the background. [Catalog refresh](../../../apps/cli/src/engine/catalog-refresh.ts) has a distinct opt-in metadata fetch path. [ADR-0072](../../decisions/0072-model-metadata-in-the-db-behind-a-generated-offline-floor.md) keeps shipped price and wire fields pinned. | Carry forward cache-first interaction and refresh ownership. A governed catalog update needs its own status, a complete verified install and an immutable view per run. |
| E1. Provider APIs return different data. The Anthropic model list describes capabilities and limits. Gemini exposes token limits and supported methods. OpenAI documents Responses with typed items and a separate event flow. | Distinguish listing, usability, billing authority and protocol support. Test Chat Completions and Responses as separate adapters. [Anthropic model list](https://platform.claude.com/docs/en/api/models/list) · [Gemini models](https://aistudio.google.com/api-reference/models) · [OpenAI Responses migration](https://developers.openai.com/api/docs/guides/migrate-to-responses) |
| E2. A checked-in flat model row can omit a real price condition. The DeepSeek V4 Pro public schedule on 2026-12-04 describes a 2× output rate in peak UTC weekday windows with an exception for Chinese public holidays. The checked-in snapshot does not express this condition. | Compare the complete effective price function before admission. Confirm applicability with dated first-party evidence, account for missing calendar evidence conservatively, and test an explicit correction during seed migration. [DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing/) · [Current snapshot](../../../packages/llm/src/catalog/snapshot.ts) · [Arithmetic fixture](../../reference/shared-core/provider-and-model-resolution.md#billing-record-and-arithmetic) |
| E3. Signed-update specifications separate trust roots, authenticated content, freshness and consistent snapshots. HTTP validators optimize transfer. Static distribution can expose a mix of deployments during propagation. | Practice rotation and recovery. Install only complete verified generations, keep earlier files through propagation and exercise a cache that stays on 304. [TUF specification](https://theupdateframework.github.io/specification/latest/) · [DSSE protocol](https://github.com/dsse-lf/dsse/blob/master/protocol.md) · [HTTP conditional requests](https://www.rfc-editor.org/rfc/rfc9110.html#name-conditional-requests) · [Static asset deployment](https://developers.cloudflare.com/workers/static-assets/#how-it-works) |

I1–I4 are repository observations. E1–E3 are supported by the linked provider
or standards documents. The 2026-12-04 focused baseline passed 369 existing
tests in 14 suites covering lookup, merge and pricing, provider commands,
native target disclosure, refresh, model selection, spend admission and
SQLite cost attribution. These tests characterize the current checkout.
Production host ownership, regional/proxy access, signing
hardware and KMS compatibility, provider terms, licensed data provenance and
service quotas need acceptance evidence on the chosen environment. The UX and
performance targets below are prospective. [Evidence to collect](#acceptance-and-evidence)

## Scope

- **Find and connect.** Built-in, curated catalog, custom HTTPS, local loopback, and
  TOML/YAML import. Team suggestions enter the same operator-owned review flow.
  Support key diagnostics, origin disclosure, safe testing, rotation, rebind,
  disable, removal and secret-free export. Use the same typed operations in the
  Home, chat and scripting entry points.
- **Find, use and govern models.** Account discovery, manual entry, exact provider
  and model identity, aliasing, lifecycle, availability, favorites, recent and
  curated models, capability filters, per-provider routes, defaults, chat reseat,
  reviewer and fallback. Support price overrides, budgets, currency/credit policies,
  explanations, history and deterministic resume. Distinguish advertised capabilities
  from a profile or functionality verified by a probe.
- **Support protocols.** Qualify existing Anthropic Messages, Gemini and Chat
  Completions behavior, a data-driven compatibility profile, and a separate OpenAI
  Responses adapter. Support Bearer and the reviewed API-key header modes. Provide
  explicit localhost API support and scoped discovery under its own decision.
- **Operate the catalog.** Retain one canonical source across the built-in four
  and additional curated providers. Implement curation, dated prices, provenance,
  packaging, signature verification, keys, safe updates, incident recovery,
  status/diff/explain, offline bundles, pinned generations and team/CI policies
  including an operator-configured mirror. Provide a submission and correction route,
  a publish/restore runbook and a maintenance owner.
- **Close Phase 2.6.I.** Finish provider management in the Home and shell alongside
  the already planned MCP list/add/edit/remove/test, default-agent attachment,
  permissions, header custody and the recorded MCP lifecycle work. The MCP
  [implementation contract](../../reference/shared-core/mcp-integration.md) owns
  its behavior and its acceptance remains part of MVP-9.

MVP-9 covers the lifecycle for the CLI's supported provider classes. A vendor
listing depends on its published eligibility evidence. An unqualified route is
discoverable only at the level the catalog has verified and carries a specific
reason whenever offered. New protocol families beyond the four above, interactive
OAuth and cloud IAM drivers have an explicit unsupported admission state.
**Product Phase 2** owns vendor billing through Relavium's managed gateway and cloud
execution. Desktop and VS Code consume the shared contracts in their existing
product phases. The isolated localhost scope covers a running endpoint and leaves
model download, provisioning and administration to its owner.

## Work order

### Transition to the provider registry

The maintainer chose fresh authorization for the new registry on 2026-12-07.
Register custom endpoints under their own provider IDs and enter their
credentials again through the approved route. Preserve retained history,
stored legacy rows and the existing command contracts. Cover upgrade cases
needed for the new registry and durable history. The
[resolution contract](../../reference/shared-core/provider-and-model-resolution.md#approval-and-credential-lifecycle)
owns the approval and credential behavior.

### Readiness to start

The following was the pre-implementation sequence. It was completed
through [PR #106](mvp-9/implementation-log.md#pr-106-merge-checkpoint-2026-12-13)
for the merged paths. For further activation use the [release gates](#decisions-and-release-gates).

The [current roadmap](../current.md#next-work--the-cli-mvp) governs milestone
order. MVP-5 closed through PR #104 and MVP-6 merged through PR #105. The MVP-6
[authoring plan](mvp-6.md) and [validation port](../../../packages/authoring/src/validation.ts)
give MVP-9 an existing boundary for host-supplied model and route facts.
MVP-6 also writes the agent, session, event and config contracts used by MVP-9.
Before opening a shared code or reference path for a write, verify that the
MVP-6 owner has completed its changes and that the recorded validation boundary
has settled. Use the corresponding accepted checkpoint as the integration base.
Reserve shared CLI settings, Home, permissions, and MCP network activation
until the responsible MVP-6/MVP-7 work and decisions are ready.

The first implementation step is an offline catalog tool and
verifier test path. Its source, synthetic data and work files are separate
from the CLI runtime, live user home and the MVP-6 change set. Start it only
after the plan and catalog trust policy are approved. Published production
keys, network fetching, case-specific prices, schema cutovers in shared
packages and user-facing enablement follow their owning steps. Record any
change in the product milestone order in the current roadmap.

Before each write and commit, inspect the current `development` branch,
the working-tree changes, and the paths touched since the prior checkpoint.
Use explicit paths and include only the incremental MVP-9 diff. A concurrent
edit to the same file or unstable shared contract moves that work behind
its owner's checkpoint. Keep reviews anchored to the step's immutable
commit range so unrelated work on `development` cannot enter the findings.
Run isolated tests with temporary operator and project state.

### Implementation steps and review boundaries

The V1–V7 rows below remain the workstream coverage index. The six steps
below group that coverage into changes that can be implemented, verified
and reviewed together. Complete each step's commit and review evidence
before its dependent step starts.

| Step | Change and verified boundary | When it can start |
|---|---|---|
| **1. Offline catalog publisher and verifier fixtures** | V4 publisher foundation. Develop the offline publisher and fixture verifier in the separate catalog repository. The production CLI verification path retains its own integration gate and consumes the published contract fixtures. The publisher and tests use the same wire contract. Leave the public LLM exports and CLI runtime consumers for the integration step. Prove deterministic bundle bytes, crossed channels, root threshold, tampering, expiry, rollback, and offline exchange against fixed fixtures. Use synthetic provider records and defer their full semantic validation to the canonical shared provider schema in Step 2. | ADR-0187 and this isolated publisher step were approved on 2026-12-06. Use synthetic data and fixture trust while shared milestones proceed. No product authority is enabled in this step. |
| **2. Identity, registry and route custody** | V1 and V2. Add compatible readers first, preserve history and defaults, and bind portable definitions, approved destinations and credentials through the real host operations. Use the settled authoring port for validation facts. Prove collision, migration, rotation, cancel and two-process edit scenarios. Preserve a guarded cutover for any new egress until its price and capability policy is exercised. | Stable MVP-6 authoring, agent, event and session contracts, the recorded product sequence, and ADR-0186. ADR-0188 applies to any spending change in this step. |
| **3. Protocols, discovery and local providers** | V3. Preserve built-in wire goldens, add Responses and bounded data profiles, qualify each supported route class, and prove a local and custom account journey using controlled servers. Keep capability disclosure and probe limits on the actual adapter paths. | Step 2, and approved route and header policy. Exercise charged production requests only after the relevant admission controls are available. |
| **4. Verified catalog install and auditable spending** | Remaining client-side V4 and V5. Install complete generations and effective price decisions atomically. Connect route, cap, quote, settlement and history through the execution paths. Rehearse revocation, pin, restart, rollback refusal, native credits and old resume compatibility. | Steps 1–3 and ADRs 0187/0188. Start authorized staging rehearsals as soon as the verifier and operator prerequisites are ready. |
| **5. Provider and model experience** | Provider/model part of V6. Complete first run, Connections and Models, Settings, diagnostics, shell/CI parity and migration UX. Use the existing terminal surface conventions and prove usable first paint, keyboard focus, cancellation, small terminals and latency on the named fixtures. | Steps 2–4 and completed shared Home, settings and command boundary work. |
| **6. MCP experience and milestone integration** | MCP part of V6 and V7 integration. Land registration, credentials, cache, cancellation and attachment through Home, shell and permissions. Rehearse the complete production catalog and rollback/restore workflows and finish final-head acceptance, docs and operator handover. Start catalog operational qualification before this step once Step 4 and operating custody are ready. | Accepted ADR-0193 and Step 5 for independent management and qualification. Closed MVP-7/D90 review for built-in network attachment or execution. Product completion requires all V7 evidence. |

Start each step from its recorded base, run the exact focused checks and the
repository lint/typecheck/test/build gate on the candidate and update the
affected reference in the owning commit. The maintainer approved resuming on
`development` after the MVP-6 pull request merged.
Run two fresh independent review rounds. For each round, verify evidence
against the pinned change range, fix confirmed findings and commit the
fixes. Use reviewers covering correctness/compatibility and UX/performance
or security as the step warrants. Retain the separate D64 security sitting
on trust-boundary changes. Refresh the targeted review when a correction
changes the authority boundary so the final security-sensitive diff has
the required clean evidence. Run the full installed-CLI and product
acceptance at the milestone close, then open the `development` to `main` PR
for the maintainer.

#### Step 1 evidence — 2026-12-06

The catalog repository's local `development` branch contains the offline
fixture path in `1c8e623`, security and publisher corrections in `0c479dc`,
and pre-parse resource bounds in `28c05de`. Build, pack and verify use a
shared wire contract with independent signed fixture data and separately
supplied public roots. The final fixture checks passed type checking, all
21 tests, layout validation, exact record-count boundaries and repeated
CLI pack/verify with identical output and no overwrite.

Two independent review rounds and a separate security pass checked
authentication, rollback, key separation, resource limits, reproducibility
and atomic output. The final security follow-up confirmed the corrections.
The main Relavium client still needs the versioned schema export, trusted
checkpoint continuation, host verification and installation. Production
publication and automatic refresh require the operational acceptance below.

For the Relavium documentation change, lint, type checking and build passed
in the isolated checkout. The full test gate remained red on CLI mouse
selection in Chat and Home. The same two assertions failed in a clean
`2c2cf0f9e` checkout without the catalog documentation changes.

#### Provider discovery checkpoint — 2026-12-06

The isolated `codex/mvp-9-provider-model-management` branch started at local
`development` commit `6e0e6117b`. Commit `b3944e7ac` records the maintainer's
approval of ADRs 0186 and 0188. The initial discovery safeguard (`c504e839c`)
and its review corrections (`c1eda75a8`, `2dbf268de`, `45372dd81`) make model
refresh retain the registered destination and previous models when the connection
changes or the refresh is cancelled. Discovery rechecks registration at request
and commit boundaries and retries the complete SQLite write. The model picker
gives a recovery action for each affected connection. Legacy native routes with
the supported trailing-slash spelling still refresh in place. Unsupported custom
destinations for native profiles keep their records and show how to continue.

Two independent review rounds, separate D64 security reviews and a targeted
follow-up verified the fixes. The reviewed code at `45372dd81` passed 221
focused CLI and DB tests, scoped lint and type checking, and build across
all seven packages. The terminal tests verify recovery at 80×24.

The full lint, type checking and test gate completed 27 of 28 tasks. The CLI
suite passed 32,437 tests, skipped 83 and failed two mouse-selection tests
in Chat and Home. Both failures reproduced with the same assertions in a
clean checkout of `6e0e6117b`.

This checkpoint covers an independent part of Step 2. The versioned registry,
credential rotation and explicit route rebind, history migration and authoring
integration remain in Step 2. The maintainer authorized merging the isolated
work after PR #105 landed on `main`. The discovery checkpoint joined
`development` in `4c9883fef`.

#### Provider draft checkpoint — 2026-12-07

The [portable definition decoder](../../reference/shared-core/provider-and-model-resolution.md#definition-contract),
[CLI draft commands](../../reference/cli/commands.md#mvp-9-provider-model-and-catalog-commands)
and [draft storage](../../reference/shared-core/database-schema.md#mvp-9-provider-catalog-and-spend-persistence)
landed together in `3f1ab0eb0`. Validation is offline. Import saves an
inactive draft and preserves an existing connection or conflicting draft.
The first review corrections are in `9b4bfe3d7`. The second review
corrections and completed portable workflow are in `83058efc9`. Operators
can scaffold, validate, import, inspect a named route and export to the
other portable format. The binary exercised competing imports against a
fresh operator home, stable reimport and refusal to overwrite a destination.
Inspection identifies the saved revision and the proposed route digest.

Two independent review rounds covered schema and migration compatibility,
terminal and machine behavior, and the packaged command boundary.
Separate D64 review and targeted rechecks covered parser bounds, decoded
credential screening, local file admission and native cleanup. The new
commands reject linked registry entries and check identity around SQLite
operations. These checks inherit the pathname race in the current native
storage and file publication helpers. The remaining case requires a
concurrent change to the operator-owned directory or a file stored there.
The draft has no active registration or network permission.

The exact `83058efc9` tree passed all 28 tasks in the lint, type check and
test gate, all seven build tasks and the CLI bundle closure check. The CLI
suite passed 32,531 tests and reported 83 skips. The offline validation and
scaffold closures load only parser dependencies and built-ins. An
independent migration check used a pre-0031 home and preserved its legacy
provider row through import and upgrade.

#### Provider route approval checkpoint — 2026-12-07

The [CLI route review](../../reference/cli/commands.md#mvp-9-provider-model-and-catalog-commands)
and its [approval lifecycle](../../reference/shared-core/provider-and-model-resolution.md#approval-and-credential-lifecycle)
landed in `65669036c`. The first independent review and security corrections
are in `97a06c390`. The second independent review corrections are in
`f15cdf9`. This checkpoint records the exact route and the
chosen credential source. Connections still require custody and runtime
qualification.

Two independent review rounds covered transaction admission, schema and
revision integrity, terminal review and machine outcomes. A separate D64
sitting and its targeted recheck verified the policy and authority boundaries.
The POSIX writer checks registry ownership and permissions before opening and
again inside the write lock. Windows continues to use the profile ACL for
local history and offers interactive review. The headless policy path requires
verified policy file ownership.

The final candidate passed repository lint, type checks, workspace tests,
build and the CLI bundle closure check (32,539 CLI tests and 83 skips).
A packaged macOS terminal exercise covered explicit approve and Cancel, paged review with the
origin on each page, resize and restore before confirmation, SIGINT during a
competing SQLite write, and refusal for shared registry permissions. The
headless exercise covered exact policy matching, repeat approval without a new
revision, refusal for extended ACL grants and the distinction between a pending
migration and damage to committed schema. The tests used synthetic
definitions and operator homes.

#### Route-bound key custody checkpoint — 2026-12-07

Custom `provider set-key` and `provider remove-key` reached the normal CLI
entry points in `f4058763a`. The first review corrections are in
`9080609a9`. The second review corrections are in `74637d0`.
The [operator commands](../../reference/cli/commands.md#mvp-9-provider-model-and-catalog-commands),
[credential lifecycle](../../reference/shared-core/provider-and-model-resolution.md#approval-and-credential-lifecycle)
and [persistence contract](../../reference/shared-core/database-schema.md#mvp-9-provider-catalog-and-spend-persistence)
own the implementation details.

Two independent review rounds and a separate D64 sitting with targeted
rechecks covered custody, admission, cleanup, CLI outcomes and input
ownership. A real macOS PTY exercised mode verification with synthetic
terminal replies, rejected multiline and oversized pastes, and kept input
hidden until a split frame closed after cancellation. An isolated SQLite
exercise with two processes verified the exclusive claim before and after
owner termination on macOS. The installed SQLite driver also exercised
that kernel claim on a Linux overlay filesystem.

The exact candidate passed workspace lint, type checks, tests, build,
bundle closure and migration synchronization (32,559 CLI tests and 83 skips). Tests exercised set, rotation,
cleanup and abrupt-stop outcomes with a fake keychain. OS keychain behavior
under power loss and the remaining platform qualification still need a
controlled environment. Windows custom custody requires an admitted native
ACL check. Stored keys retain draft status pending runtime qualification.

Step 2 continues with provider and model identity, history and defaults, and
the settled authoring facts port. Protocol qualification and spend admission
still govern runtime enablement.

#### Draft revision and model inspection checkpoint — 2026-12-07

`cf121e5e9` added conditional draft replacement and read-only qualified
model inspection. Review corrections landed in `fac05a84b` and
`bb22e0ab6`. The [CLI command contract](../../reference/cli/commands.md#mvp-9-provider-model-and-catalog-commands)
owns revision tokens, former-route cleanup, exact model spelling and
structured outcomes. The [registry specification](../../reference/shared-core/provider-and-model-resolution.md)
owns draft and route authority.

Two independent rounds covered transaction and compatibility behavior,
operator experience, and separate D64 security sittings. The final
targeted D64 recheck cleared the schema, identifier and owned-open
boundary corrections. The exact tree passed workspace lint, type checks
and tests, the complete build and bundle closure with 149 outputs.
CLI tests reported 32,575 passes and 83 skips. The physical storage and
command checks used synthetic local state.

Two packaged CLI writers contending on one version yielded one accepted
revision and one refusal. Restoring identical definition bytes kept the
earlier version stale. A pathname swap while waiting for the previous
registry lock left both registry revisions unchanged. Cancelling under
contention left the approval and definition intact. A controlled failure
at the actual driver's missing-parent check was projected as a typed
operational result by both entry points. Former-route cleanup tests used
a fake keychain and enforced the reviewed draft revision after a route was
restored. Power-loss durability continues to rely on the qualified writer
and the separate platform evidence above.

Step 2 continues with the authoring, history and session identity migration.
The MCP architecture was accepted independently in `dda07d065`. MVP-7/D90
still gated built-in network activation at that checkpoint. See the later [development validation decision](../../decisions/0224-review-built-in-web-requests-at-use.md).

#### Provider identity readers checkpoint — 2026-12-07

Implementation landed in `cdea69c57`. Review corrections landed in
`3f9e41476` and `e0c75d3a2`.

The shared schemas accept a well-formed [provider identity](../../reference/shared-core/provider-and-model-resolution.md#identity-and-lookup)
in authored agents, workflow history, preferences and provider events. The built-in
adapter and standard credential maps remain finite. A disconnected
identity can be read without asking the built-in credential lane.
Local authoring facts and chat reasoning controls qualify catalog
metadata by the selected provider.

[Fresh chat](../../reference/cli/commands.md#relavium-chat-model-provider-one-shot) accepts the exact
qualified short form and the opaque `--provider` plus model form. The selection snapshot reads active and
retained inventory and checks exact declarations in the draft registry.
An exact unavailable identity or ambiguous folded spelling asks for an
explicit repair before credentials are sampled. Unqualified stored
defaults use the same provider evidence. The existing usage bound and
terminal-safety checks still apply to legacy spelling.

Two independent review rounds corrected recipient ambiguity, stale defaults,
provider-scoped reasoning controls and model catalog foreign keys.
Session receipts from an inline workflow leave provider attribution
unknown until the originating route is available. An existing raw-model
cost bucket keeps its identifier only when every realized call and
outstanding estimate agrees. The mixed-attribution fixture preserves
four realized calls totaling 42,000 microcents across both the ledger
and session. The targeted D64 recheck exercised that fixture, subsequent
settlements and a conservative commitment. It also checked genuine
draft collisions, stale names, opaque identifiers and unreadable storage.
The final `e0c75d3a2` tree passed all 28 workspace lint, type check and
test tasks, with 32,587 CLI passes and 83 skips. Bundle closure verified
149 outputs and the database schema matched the migrations.

Step 2 continues with exact authored model admission and route identity
and registry integration. The production protocol and spend cutover
follow in their scheduled steps.

#### Step 2 local acceptance — 2026-12-07

The final identity and authored-route increment landed in `04457f39d`.
Its independent review corrections are in `8053d3ea8` and `6f486d6d3`.
The final D64 correction landed in `739fe872f`. The
[resolution contract](../../reference/shared-core/provider-and-model-resolution.md)
owns exact model selection, registered destinations and credentials.
The [run plan](../../reference/shared-core/run-plan.md) owns startup
checking of ready and pending tool grants.

A successful current route approval records the provider's stable local
UUID in the same transaction. The packaged CLI verified that a registry
awaiting migration stayed readable, a new approval required migration,
a damaged uniqueness index refused inspection, and approving two different routes
kept the same provider UUID. Concurrent local SQLite fixtures checked
one stable identity, a rolled-back approval and a consistent authoring
read during a competing registry change.

The final launch reviews exercised ordinary and referenced agents, exact
model spelling, fallback resolution, branch reconvergence and alternative
paths that each require a disconnected provider. A viable optional branch
kept its disconnected agent's MCP connection idle. When execution reached
such an agent, its captured resolver refused before a credential or model
call. The independent frozen-run exercise preserved the original workflow
bytes and pending gate after rejecting a changed discovered tool grant.
The restored-chat exercise kept the transcript visible and routed the
operator to **This chat** in `/models` before interactive setup, reviewer
or send-time credential probes. A retained unqualified default refused
before automatic setup. A fresh launch with no saved default could
still enter setup.

Two fresh independent review rounds and separate D64 sittings, with a
final targeted D64 go, completed this increment. The final code passed
workspace lint, type checks, tests, build, bundle closure and database
migration synchronization. CLI tests reported 32,601 passes and
83 skips. On the local 18-core Mac17,6, the keyless workflow check took
p95 1.42 ms in 30 warm trials with 404 graph nodes, including 400 optional
unavailable agent nodes. This measurement covers graph admission.

Step 3 owns the protocol, local endpoint and discovery qualification.
Step 4 owns verified catalog and spend activation. The platform and
operating qualifications in the roadmap still apply.

#### Step 3 local acceptance — 2026-12-07

The protocol and discovery increment landed in `3932306eb`.
Two independent review rounds corrected request lifetime and address
pinning, discovery persistence and JSON reports, and protocol and usage
evidence. The separate D64 security sittings and targeted rechecks closed
at `d0eaaf838` (tree `01041c416171e5bfb450db8bd053b2779ef1f94d`).
The [protocol reference](../../reference/shared-core/provider-protocol-profiles.md)
owns supported profiles, the operation boundaries, and their limits.

Controlled fixtures exercised all four built-in providers, separate
stateless Responses and profiled Chat Completions requests, and the
literal-loopback CLI journey. They covered exact model spelling, scoped
credential use, the admission fence across a concurrent registry write,
operator policy revocation, response cancellation and final socket
ownership. A partial or failed discovery preserved the last complete
listing. The synthetic text probe respected cancellation and sent at most
one request when the fixture supplied a bounded spending grant.

The packaged CLI refused authenticated discovery before dispatch with
HTTP, stream or wildcard HTTP diagnostics enabled. With diagnostics
disabled it sent one authenticated request to the controlled recipient.
An isolated native TLS fixture checked the pinned address, hostname
verification and zero connections to the ambient proxy. Invalid or
missing trailing usage preserved a verified receipt. Different valid
counters for the same response downgraded the settlement. No commercial
provider was called for qualification.

The full CLI run at `c2ccc2136` recorded 32,622 passes and 83 skips.
Subsequent corrections were confined to LLM receipt validation and its
tests. At the final reviewed tree, all 10 package test tasks passed
(2,743 LLM passes and 11 skips), as did 88 focused CLI tests and all
21 lint, typecheck and build tasks. Bundle closure checked 154 outputs
and 915 inputs. The committed database migrations matched the schema.

Paid generation on new routes uses Step 4 admission. Independent stable
catalog operations and broad activation evidence remain in V7.

#### Step 4 local acceptance — 2026-12-07

The client and publisher candidates went through two independent review rounds.
The first corrections address exact price and usage receipts, retained price
history, trusted dispatch observations and client–publisher withdrawal parity.
The second corrections cover strict chat admission, parent-session receipt
ownership, consistent budget approval quotes, rate-limit recovery and separate
native-credit reporting.

The controlled staging fixture uses independently signed bytes and scoped test
roots. The publisher exercises the pinned validator against the fixture and
the current 145 model declarations from 20 providers. The build retains 31
qualified wire price periods. Editorial observations that require additional
billing or capability evidence appear in the publisher review report. The
fixture roots stay in test fixtures.

The separate D64 sitting closed at `195a37a41`. Its corrections bind the
pricing clock to a monotonic witness, carry authenticated withdrawals through
reissues and serialize spending in a persisted conversation across CLI hosts.
A real Home session kept its writer claim through a model switch and committed
another turn under the chosen model. A bounded retirement that could not be
confirmed left the conversation available to resume from Home.

All 21 lint, typecheck and build tasks and all 14 package test tasks passed at
that tree. The CLI recorded 32,653 passes and 83 skips. The focused Home,
provider migration and process recovery run recorded 205 passes. The database
schema matched its migrations. Bundle closure checked 159 outputs and 942 inputs.

This checkpoint qualifies the remaining provider and model UX work locally.
V7 still owns production signing custody, the stable origin, the embedded
release seed and built-in priced-route cutover. Its operating trial must also
qualify evidenced same-provider family comparisons, per-cell price provenance,
retention and recovery from a newer trust checkpoint before activating the
affected capabilities.

#### Step 5 local acceptance — 2026-12-07

Home and shell share the connection and model inventories. The operator can
connect a local server or a public HTTPS API, import a portable definition,
select a verified catalog proposal, review a route, manage a credential and
disable or remove a provider. The picker shows route-specific capability,
limits, price and recovery actions. Model selection distinguishes the next
chat, project defaults, new chats and the current conversation. Settings
uses the same local catalog operations as the shell.

The two independent review rounds checked the normal Home and chat flows,
project precedence, exact route restoration, scoped effort and model-list
performance. Corrections through `5d24c8ac9` preserve scoped choices, open
unbound historical custom chats for inspection, fence retired models and
keep inspection and repair actions reachable at 80×24. The separate D64
sitting closed at `c0671d08b`. It verified that the shown recipient and
selected deployment come from the same registry snapshot and that priced
and one-use unpriced generation recheck retirement after spending
qualification. The controlled unpriced test reused the released grant
exactly once after a refused call. Unavailability, route withdrawal and
custody remain independent of the display projection.

All 28 repository lint, typecheck, build and test tasks completed at
`c0671d08b`. The CLI recorded 32,672 passes and 83 skips. Thirty paired
rendering trials with 10,000 models and 300 providers on Apple M5 Max,
Darwin 27.0.0 and Node 22.23.1 measured warm filter and popup composition at
1.014 ms p95, from 6.159 ms at the Step 5 base. Cold composition measured
7.424 ms p95, from 7.415 ms. This fixture measures the renderer.

A separate 30-pair run through a monochrome 80×24 pseudo-terminal compared
the pre-MVP-9 checkout `cc340da35` with `c0671d08b`. Cold Home frame p95 was
610 ms, from 614 ms. Reopening the model picker within the same Home
measured 30 ms p95, from 27 ms. Resident memory after the popup was
229 MiB p95, from 173 MiB. An eight-pair diagnostic also measured
approximately 37 MiB of the increase before opening the picker. This is
an open V7 performance finding. Recheck the contribution of startup
imports and the model-list projection on the integrated fixture, including
network delay, account state and the remaining platform and usability runs.

#### Step 6 provider and catalog evidence — 2026-12-07

Two independent provider reviews covered the catalog connection path,
local model discovery, review focus, billing classification and exact
effort translation. Corrections through `88d71e705` keep the operator's
stored connection labels and bound native picker pages. The separate
D64 review and follow-up bind an on-device and no-charge declaration
to the exact model deployment and approved definition revision. Retained
provider and route withdrawals apply to setup and discovery even when the
selected catalog bundle is unavailable. Discovery rechecks the retained
trust in the same write fence that starts the native connection.
Generation-only entries remain available to compatible scripted work.
Interactive chat selection requires declared streaming support.

Packaged 80×24 alternate-screen and inline terminal runs opened
`/providers`, searched for EVREN, returned to the same row and refreshed
the live directory. On a loopback fixture, discovered and manually
entered models each streamed a real turn through the reviewed adapter
and spending chain. A hosted-model declaration declined at the local
review made only the approved model-list read and created no new route.
The local fixture also checks that input and reasoning overages and a
contradictory receipt stop the turn with uncertainty. Aggregate counts
enforce the reviewed limits without supplying a missing cache split.
The [provider guide](../../reference/cli/provider-and-model-management.md#local-server-wizard)
documents the resulting flow.

The catalog source has 145 proposals across 20 providers. Every record
has capability, reasoning and cache status. Evidence labels retain
unverified or advertised facts where the serving API has not qualified
an exact control. The staged wire candidate validates against the pinned
Relavium contract. The [reviewed display directory](https://hodetech.github.io/relavium-catalog/catalog/providers.json)
serves 19 providers and 107 models, including EVREN. Its 1,507 bytes
matched the browser build after [Pages deployment](https://github.com/HodeTech/relavium-catalog/actions/runs/47801628663).
That delivery completes the public directory path. V7 still owns stable
signature authority and migration of the built-in connections to verified
catalog metadata.

Thirty paired trials on the Step 5 reference machine compared the
pre-MVP-9 checkout with the provider review candidate in an 80×24
monochrome pseudo-terminal under an empty operator registry. Cold Home
frame p95 was 628 ms, from 602 ms. First `/providers` open was 45 ms,
from 39 ms. Reopening in the same Home was 23 ms, from 12 ms. RSS after
the popup was 222 MiB p95, from 170 MiB. A separate startup snapshot measured
the Home's physical footprint at 194 MiB, from 155 MiB, before opening the
selector. The integrated packaged entry loads a larger static import graph
than the baseline. These readings measure the whole binary. V7 retains
component attribution, the 10,000-model and 300-provider fixture, and the
remaining platform checks.

#### Step 6 MCP implementation and review — 2026-12-07

Two independent MCP reviews and the follow-up commits through
`43b836a70` covered scoped attachment, complete discovery, restart
retirement, the reviewed write path, masked credential handling and
recovery at page and cancellation boundaries. At that correction the
focused suites passed 254 SDK, 401 CLI and 65 popup and authority tests.
Packaged terminal runs covered exact stdio attachment, recovery after a
schema change during review, and masking and resize in Home and standalone
chat. The 300-registration fixture measured 118 ms p95 for first open
and 79 ms for reopen. It used unprovisioned HTTP registrations with
separate readiness evidence for stdio.

The separate D64 sitting found credential echoes, canonical workflow
provenance, exact executable display, project authority after rollback,
and authenticated dispatch defects. The corrected runtime makes the
credential check and byte budget agree with the installed SDK's response
framing. The independent follow-up passed 700 focused CLI, SDK and native
tests, including delivery of CRLF, split CRLF and lone CR events on a
connection that stays open. Canonical launch and resume, withdrawal,
and cross-agent refusal were covered. The
[ADR-0193 D90 gate](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md#5-d90-network-activation-gate)
continues to govern activation.

#### Step 6 integrated local checks — 2026-12-07

The integrated candidate at `2af82e044` passed all 21 lint, typecheck and
build tasks and all 14 test tasks. The CLI passed 32,749 tests with 83 skips.
Database migration consistency, the bundle closure and the compiled CLI
smoke passed. The complete package producer requires the source-bound native
asset matrix. The local attempt returned `INCOMPLETE` with only the macOS
ARM64 asset staged.

At `ec03b20f7` the provider picker keeps its whole frame inside the Home
overlay after loading, including when opening at 120×30. The independent
review passed 505 targeted geometry, prompt and acknowledgement tests.
Packaged terminal runs verified search, EVREN selection, Escape and live
refresh at 80×24 and 120×30, in alternate screen and inline. A Linux ARM64
container using Node 22.23.2 passed 197 focused provider, catalog, MCP and
framed terminal tests. The stable signed operating trial, representative
participant sessions, Windows and the complete installed package matrix
remain in V7.

#### Step 6 guided setup and registration correction — 2026-12-07

`/providers` separates catalog setup, local servers, saved connections and
other connection options. A connection-ready catalog entry supplies the API
address and protocol. The EVREN account wizard uses the pinned publisher
setup before the signed profile is provisioned. It shows the destination,
opens a masked key field and reports the account listing separately from
pricing qualification. Escape returns from key entry to destination review.
An account check can be retried deliberately, or resumed later from the
saved connection. An identical local draft is reused on retry.

Two independent usability reviews exercised both flows. Their corrections
keep the provider review and key binding current through discovery, and
protect another session's newly assigned key. The separate D64 pass at
`df8c0af3f` passed 59 focused CLI and DB tests. With a retained signed
withdrawal, the wizard refuses approval, credential publication and new
account checks. Local keychain failures give a separate repair action.

MCP add and edit expose labeled input fields, keep the prior value on an
over-limit paste and require complete paging before the save chord.
Reviews preserve exact safe addresses and arguments, show each environment
reference and mask credential-shaped drafts. Restrictive changes remain
available for legacy registrations. The separate D64 check closed at
`b48f338e3` after managed Test and Attach were also fenced before showing
legacy credential arguments. Model Alias and signed Catalog input use
labeled fields in the same Home popup frame.

Packaged macOS runs reached the EVREN destination, masked key field and
previous review at 80×24 and 120×30 in alternate and inline modes. At
80×24 alternate and 120×30 inline, packaged MCP runs rejected an oversized
paste, showed the remaining-review instruction, saved the corrected exact
URL after the chord and withheld sensitive drafts. The runs used isolated
registries and synthetic account values. The final executable also saved
and listed stdio, Streamable HTTP, SSE and local WebSocket registrations
across the two terminal sizes and render modes.

The application candidate at `b27c8f1b8` passed all 21 lint, typecheck and
build tasks and all 14 package test tasks. The CLI passed 32,806 tests with
83 skips. The database migration consistency check, compiled CLI smoke and
bundle closure passed on the same candidate. Linux ARM64 with Node 22.23.2
passed 130 focused provider, catalog, model and MCP tests at that commit.

#### Step 6 catalog-wide key setup and removal — 2026-12-07

The packaged CLI offers all 19 providers and 107 model deployments from the
reviewed public catalog. The packaged proposals reproduce byte for byte from
publisher commit `84c0543e7b89aa12f8bc3534d210ed925c3a1e50` and the data
published by Pages commit `8716d454ac2344673428f3c50dd834646750b6f1`.
A connection uses the selected model group's API destination and shows a
masked key field. The four built-ins use their native key setup and retain
their existing shell command for account-wide key removal.

A saved custom catalog connection can replace or remove a key from the
wizard or connection menu. With an abandoned write intent, removal
recovers custody, revokes the exact captured binding and reports pending OS
keychain cleanup separately. Keep key returns to the action that opened
confirmation. A removed or disabled catalog connection keeps its history
and can be reviewed and approved again under a new revision. Invalid
catalog settings leave local credential removal available.

Two independent review rounds and a separate D64 sitting covered catalog
provenance, route and key changes, and terminal recovery. An installed
signed fixture verified the key-to-account-to-default journey, declined to
offer a default when checking was skipped, and refused to publish a
default if its model was withdrawn while preferences were being written.

The compiled macOS CLI reached the destination, masked field and previous
review for new Xiaomi setup and archived EVREN reconnect at 80×24 alternate
screen and 120×30 inline. An 80×24 terminal with a synthetic keychain
stored an unchecked Xiaomi key, returned to its saved connection after
Keep key, then confirmed removal and displayed its receipt. The workspace
suite passed all 14 tasks. The CLI passed 32,814 tests with 83 skips.

The setup artifact has no production price authority. The Pages site
serves the editorial directory. Its stable manifest path returned HTTP
404 and the executable has no provisioned stable trust profile. Production
activation in V7 still needs independent signing custody, a qualified
publication, protocol and usage evidence, and route-specific rates and
limits. The reviewed EVREN records still need an admitted credit tariff
and settlement evidence before their hosted chat routes can be enabled.

#### Step 6 provider reset and catalog navigation — 2026-12-07

The Home provider popup now starts with current saved connections.
Unconfigured built-ins are available in the catalog search. Search-result
navigation uses the arrow keys across all pages. Local drafts, disabled
connections and pending key cleanup remain available in saved connections.

A confirmed connection removal retires the local portable route bindings in
the same transaction that archives the connection. It then clears scoped
OS keychain accounts, including former routes and interrupted writes. A
new or rotated key during confirmation refuses the entire change. A locked
keychain leaves an inactive connection with explicit cleanup recovery.
The catalog can reopen a previous archived registration, finish clearing
an old key and review a new definition revision before taking a new key.

The four native connections serialize configuration and key mutations on
the OS user's per-provider custody claim. The Home removes the shared saved
key and archives the active registry's row. It preserves the previously
reviewed endpoint for in-place edits and requires a new invocation when
the original custom registration was archived.

Two independent reviews and the separate D64 check covered the archive,
key scope and concurrent mutation boundaries. With a synthetic keychain,
the compiled macOS CLI reached all 19 catalog rows with arrows at 80×24
alternate screen and 120×30 inline. Each run saved a key, found the active
connection first, removed it and reached an empty key field after selecting
the same catalog identity again. A separate two-process fixture used the
actual SQLite custody claim and different CLI homes with one isolated OS
profile. A concurrent native key write was refused during confirmation
and accepted after the claim was released. All 21 lint, typecheck and build
tasks and all 14 workspace test tasks passed. The CLI passed 32,824 tests
with 83 skips. Database consistency, the compiled smoke and bundle closure
passed.

The public Pages directory matched the shipped 19 providers and 107 model
records. The stable manifest still returned HTTP 404. The reviewed staging
candidate contained wire price records for 31 public deployments across
nine providers. EVREN account discovery has an approved read-only path.
Live chat still needs an admitted native-credit tariff and cap, measured
stream and settlement evidence, and stable signed publication. A key
check alone supplies none of these authorities.

#### Step 6 saved connection and model picker — 2026-12-07

Home checks current local custody metadata independently of the chat default.
With a saved, reviewed connection but no usable default, Enter opens
`/models` and keeps the draft. The default Models view reads connected
routes. Favorites and Hidden still show deliberately saved preferences for
disconnected routes. Shell catalog listings and pricing keep their full scope.
On macOS, Home and chat prepare the native permission check for reading
reviewed routes across restarts. The
[model picker reference](../../reference/cli/provider-and-model-management.md#model-picker-and-preferences)
owns the behavior.

On macOS, the compiled CLI passed the EVREN-only journey at 80×24 in the
alternate screen and 120×30 inline. Each clean process opened all five EVREN
models, explained the pending credit tariff and usage verification, and
preserved the draft. The isolated fixture performed no provider calls.

Account checks and model browsers now intersect observations with the published
deployment list. The terminal fixture leaves extra account-only IDs out of the
five EVREN rows, including when reopening a saved connection. The quota
diagnostic distinguishes a known account refusal from an uncertain request
outcome. [ADR-0208](../../decisions/0208-provider-account-limits-govern-uncapped-byok.md)
tracks provider-governed admission and account information for uncapped BYOK.

#### Provider-managed allowance follow-up

- **Admission and model selection.** Resolve the effective cap and strict policy
  at the actual dispatch boundary. Apply the same result in the picker, guided
  setup, default selection and resumed chat. A verified pricing basis retains
  its existing reservation and settlement paths. An authorized uncapped route
  with incomplete accounting can return a response with unverified cost once
  the route's protocol is qualified. Test the same
  one-shot, automation and chat requests with and without explicit spend policy.
- **Account facts.** Put account information on the connection using read-only,
  reviewed provider endpoints. Cache safe observations by provider, approved
  route and current credential binding. Show the native unit, observation time
  and reset if known, and clear stale evidence on credential change. Never
  require an account fetch at chat entry. Qualify the EVREN quota fixture with
  remaining credits, daily remaining tokens and reported UTC reset as separate
  values. Offer a clear unavailable state for routes without qualified data.
  [EVREN API contract](https://evren-llmapi.ssyz.org.tr/openapi.json)
- **Usage and recovery.** Keep token usage, catalog estimates and settled
  charges separate across chat, summaries and durable records. Verify missing
  charges, confirmed zero, known quota refusal, throttling and unknown outcomes.
  Keep discovery evidence and execution eligibility separate from the model's
  published identity and capabilities.

The initial EVREN catalog qualification authorized text streaming and terminal
token usage for the exact `default` / `deepseek-v4.1-flash` deployment. The
qualified stream retained visible text, a terminal finish and token usage.
A separate bounded synthetic tool round trip also retained the explicit
function call, matching result replay and final visible response. The
[December 8 follow-up](#evren-text-streaming-follow-up--2026-12-08)
records exact text-stream qualification for the four remaining EVREN
deployments. Current account access, the complete
credit tariff and settlement are separate gates. The bundled setup uses the
reviewed Pages deployment selection with the new catalog source metadata.
Public publication and production signed rate authority have their own
release checks.

Retiring the legacy `unpriced_grant` binding and
`route_unpriced_grants` table is a separate migration item. Before removing
them, inventory explicit grants, define the disposition of their audit
records, and verify registry and policy compatibility under a separate
approved decision. Existing explicit grants remain supported in MVP-9.

#### Connected model picker and provider settings follow-up

The model picker checks connected accounts directly, reports the latest saved
list alongside any refresh failures, and preserves catalog-defined model
metadata. The Home guides the operator back from an unavailable deployment
to the relevant connection. Connected native and reviewed providers expose
account checks and model selection. The custom and local paths retain manual
entry and use discovered choices when the connection supports them.

Two independent reviews covered cancellation and custody, terminal layout,
model selection, account refresh ordering, and local registration. The
compiled CLI was exercised with a continuously drained terminal at 80×24
and 120×30 in overlay and inline modes. A separate 80×24 test used an
isolated loopback listing and verified that one explicit refresh persisted
the account check. No real provider credential was used in these terminal
tests.

#### Exact deployment qualification checkpoint — 2026-12-07

The publisher's dated inventory, `curation/qualification-2026-12-07.json`
and accompanying Markdown report in `relavium-catalog`, enumerate 20
providers, 25 declared routes and 145 exact deployments (24 routes with
model rows). The checkpoint compares the official source URLs, listing and
tariff scope independently. Public inventory matched all 51 IDs from three
public feeds; all 137 deployments with price observations have a scoped
tariff recheck, including changed advertisements. The eight unpriced rows
retain explicit route or entitlement restrictions. These are not current
account or execution proof. 101 deployments lack at least one numeric limit. The source normalizer
produces 31 representable candidate price periods and holds 114
deployments' prices; it does not admit account-specific charges. Four
catalog corrections are in `27e3989`, `4364410`, `b87b49f` and
`8e0cb62`. The later review records are `1a35cb1`, `5fcdc27`
and `95d362d`, `eb0f139`, `8612d3c`. Bedrock lifecycle facts and
the independently reviewed browser source projection are in `7efe695`
and `53f59f4`: 24 Active and two Oregon Legacy deployments, whose
2027-03-30 published EOL date is not an exact retirement instant. The
separate exact EVREN tool-record changes are
`0a20b4b`, `f104816` and `45be49b`.

In Relavium, `135814913` and `a6c49e1ce` separate roster membership,
account observation and execution admission. A previously resolved adapter
rechecks the authorized current roster at spend preparation and immediately
before dispatch. New narrower bounds, route/profile changes and retirement
require review rather than silently sending with stale declarations.
Packaged setup is generated in `a1060291d` from catalog `53f59f457` and
the separately reviewed Pages commit `8716d454` (19 providers, 107
deployment rows).
Only EVREN DeepSeek V4.1 Flash has complete recorded exact stream
qualification; 144 other deployments remain held at that boundary. The
bundled native adapter continuity and independently approved local/private
route rules are unchanged.

Two independent catalog reviews (Sol and Terra) corrected route-specific
identity and visible-text evidence requirements. Later lifecycle and
tariff changes received Luna and Terra review. The independent Sol runtime
review corrected retained-adapter dispatch authority and stale limits;
a second Luna review and a separate Terra D64 sitting reported no further
validated findings in the pinned correction range. Luna and Terra
independently reviewed the final price inventory, Bedrock lifecycle
evidence, browser projection and generated setup changes.

On macOS, a compiled CLI keyboard run at 80×24 with a disposable home and
loopback synthetic listing tested local connection, manual model entry,
discovery and refresh, model and scope selection, catalog directory
refresh, failed refresh with last-good listing, recovery and removal;
custom HTTPS setup fields remained accessible. The controlled server
received three model-list GET requests and no generation POST. Supported
reasoning effort is covered by the model-host fixtures, not claimed from a
live provider check. Catalog install and smaller-limit/stream withdrawal
are exercised with signed fixtures and an already resolved adapter.

No current key binding for the authorized live test accounts was available
on recheck. No new authenticated or paid request was sent by this
qualification audit. The dated inventory records the gaps by exact
deployment. Stable publisher custody and access, account visibility and
bounded feature-specific live tests, account tariff and settlement
qualification, and the operational V7 release gates remain outstanding.
The catalog Python checks passed 29/29, Node checks 42 passed and two
skipped, runtime-contract fixtures 19 passed and one skipped, and
typecheck and layout passed. The final staged candidate passed both pinned
and exported runtime validators with identical 17,792-byte transfer
bytes, SHA-256
`93b8fb05de428b439f6ac48326b708547611916735cc792e71979956302e1cd7`.
A local ephemeral synthetic root/publisher staging pack, verify, prepare,
and publication-file comparison passed. The reviewed local browser source
projection digest is
`073d9c90276e1c3fc462f7aba7747d3899340653c4866eb3194d37e4cf0e488d`.
There was no stable publication or remote branch push.

The earlier runtime checkpoint passed all 28 lint/typecheck/test tasks
with 32,856 CLI tests passed and 83 skipped. The later pinned integrated
gate at `f6ce9801e` passed 32,854, skipped 83 and failed 14 CLI tests in
six suites; other package tests passed. The failures covered one
model-host effort selection assertion, two chat/Home timeout cases,
nine SQLite partial-acquisition cases and two native filesystem/undo
cases. A lower-concurrency rerun of the five non-picker suites' selected
cases passed 19/19, and the final focused run including the full model-host
suite, keyless journey, catalog install, setup, route discovery and
credential route-key tests passed 192/192 across eleven suites. The final
`lint typecheck build` gate passed all 21 tasks on the generated setup
checkpoint `a1060291d`. The live CLI catalog status was `partial / unconfigured` on `stable`, with the
shipped seed selected. Those reruns do not replace a clean integrated final-head gate. V7 remains
open.

#### EVREN text streaming follow-up — 2026-12-08

The Relavium Catalog source at `b403992` records bounded live text streams
for Gemma 4 31B, GLM-5.3, Qwen3.8 Flash Next and Qwen3 VL 30B on EVREN.
Each request returned visible text, a normal stop and terminal token
counters. The packaged setup still uses the reviewed Pages deployment
selection and now qualifies all five EVREN models for chat. DeepSeek
retains its separate tool round-trip qualification. The CLI checks the
resolved wire profile against the qualified settings in its regression
suite.

The saved-connection regression starts with the previous EVREN definition
and an already bound key. One catalog review and fresh key binding make
all five account-listed catalog models selectable. The update leaves the
default model under operator control. Production catalog publication
remains part of the release checks.

#### Catalog tool calling evidence — 2026-12-08

Relavium Catalog source `0619ffc` audits 145 deployments across 20
providers and records a tool status on every model. It adds official
tool documentation for 51 deployments. Four EVREN models have an exact
catalog round trip. The new proofs cover Gemma 4 31B, Qwen 3.8 Flash Next
and Qwen3 VL 30B. The packaged setup adds their tool evidence against the
previous reviewed Pages selection. Existing approved routes accept the
new claims when their recipient and effective profile agree. EVREN
GLM-5.3 returned HTTP 503 in two bounded probes. Its existing text proof
and provider-reported tool claim continue to describe the route.

Both official DeepSeek models completed the synthetic round trip through
their native adapter. The source report distinguishes those observations
from portable route proof. Other providers' live account checks await
authorized credentials for their exact serving routes. Stable signed
publication remains part of V7.

The final CLI suite passed 32,927 tests with 83 conditional skips.
The read-only operator registry check resolved four EVREN tool-capable
deployments against the existing approval. The catalog fixture validated
with the pinned runtime contract. Browser model details and comparison
show the qualified and provider-reported tool statuses.

#### Step 6 large local catalog measurements — 2026-12-07

An independent 80×24 alternate-screen run on Apple M5 Max, Darwin 27.0.0,
and Node 22.23.1 used 300 synthetic provider drafts and 10,000 declared
models in the operator registry. The terminal rendered 10,081 models from
304 providers, including built-ins. Over 30 warm trials, p95 was 73 ms from
`/providers` submission to first options, 1,336 ms from `/models` submission
to first rows, 2,679 ms to settled rows, 10 ms for a typed filter and 11 ms
for a pasted exact match. The keyboard journey also passed inline.

`b27c8f1b8` avoids reading the catalog again when automatic refresh finds no
stale connected provider. It retains the current filter and row. A five-trial
follow-up, with other Node work running, measured 1,016 ms median from first
model rows to settled rows, from 1,289 ms in the earlier run. The 50 ms
filter target passed in the independent run. The 150 ms model opening target
still requires V7 projection profiling and tuning. The synthetic trial covers
local registry and rendering behavior. The signed operating trial, slow
provider isolation, cross-platform trials and memory attribution remain
separate V7 qualifications.

#### Provider, model and MCP journey audit — 2026-12-08

The audit covered connection setup, discovery, model selection, workflow
effort, reviewer qualification, delegated budgets, conversational authoring,
MCP management and the public catalog browser. The published directory
contains 19 providers and 107 deployments. The publisher's curation contains
20 providers and 145 deployments. Five catalog-backed EVREN deployments
have exact positive text-stream qualification and numeric bounds. The four
built-in providers still follow the native adapter path. The public directory
and a completed account listing supply discovery data.

The shell refresh now checks reviewed routes and reports their outcomes
individually. The provider picker separates qualified chat offers from account
setup that still needs model conformance. Filtering the connected registry
in SQLite skips decoding unapproved drafts. On the existing synthetic
300-draft and 10,000-model fixture, four warm connected-projection reads
had a median of 57.3 ms before the change and 1.2 ms after it. These are
projection timings. Profiles with many active approvals and the complete
terminal target still require measurement.

Workflow effort follows the effective node model and its adapter. Reviewer
selection and execution check the same actual recipient. The root gate and
individual worker budgets follow their separate controls. MCP cancellation
keeps the session active, registration review shows the reviewed destination,
existing attachments remain withdrawable when their proof needs review, and
large inventories reach subsequent pages. A verified text-only chat avoids
starting attached MCP servers.

[ADR-0209](../../decisions/0209-chat-drafting-can-use-a-qualified-catalog-connection.md)
qualifies the selected exact catalog binding for tool-free draft preparation.
The [custody contract](../../reference/cli/artifact-custody.md#private-previews)
describes the currently available review and storage actions. Offline tests
through Home and standalone chat confirm a single qualified request, usage
attribution and no durable transcript entry for the draft. They also confirm
refusal before native dispatch after a lifecycle change, and refusal after
project save confirmation when the reviewed connection has changed. The
independent security sitting passed 139 focused cases.

In the publisher, `c9fc6e7` adds reviewed lifecycle annotations, visible
shared-link recovery and tariff scope in comparison. `4e13833` validates
exact wire pricing conversions and holds unrepresentable schedules. The
current candidate remains byte-identical under normalization. The CLI's
bundled setup uses the reviewed Pages selection at `b38fcc4` and the
corresponding provider and model metadata. Stable signing and release
qualification remain V7 work.

Three runtime intersections need independent qualification. Environment
credential policies can authorize a dispatch without yielding the
keychain-backed deployment identity used by the model picker and resume.
The context display shows declared route limits while automatic compaction
still requires an authoritative execution window under
[ADR-0099](../../decisions/0099-compaction-has-an-idle-budget-outcome-and-an-unknown-window-policy.md).
Delegated execution on a priced portable route needs a durable spend owner
that the ledger can settle under [ADR-0188](../../decisions/0188-model-spend-uses-the-approved-route-and-records-its-basis.md).
D90 remains the qualification gate for built-in network MCP attachment.

The final CLI run passed lint, typecheck, build and 32,924 tests, with
83 conditional skips. The core, database, LLM, shared, MCP and authoring
workspace checks passed before the last CLI-only corrections. Migration
consistency, bundle closure and compiled CLI smoke passed. The publisher
passed 32 Python tests and 47 Node tests with the pinned runtime contract.
The Linux-only gzip golden was skipped on this macOS host.

### Units and dependencies

V1–V7 are the coverage areas of MVP-9. Each area has vertical acceptance
evidence and can involve several package-scoped commits within the review
boundaries above.

| Unit | Work and normal entry points | Dependency and exit evidence |
|---|---|---|
| **V1. Identity and migration** | Shared id and model references → LLM reads/overlays → DB history → core quote and spending operations → CLI validation and renderer projections. Inventory settings, picker, authoring, import/export, fallback, reviewer, usage and all resume paths. | MVP-6 authored validation and MVP-5 reviewer/settings contracts. Prove collisions across providers and within distinct approved routes, case-sensitive opaque model ids, old and new DB/YAML, forward repair, concurrent open and preserved totals. Prices and built-in wire behavior have separate golden comparisons. |
| **V2. Registry and connection** | Data-only TOML/YAML and catalog definition contract. Operator registry, account reference and route approval, import/export, create/rotate/rebind/remove, guarded discovery and model entry. Deliver one complete custom Chat Completions journey through the real Home/CLI operations over fixtures. | V1. Wrong key, unchanged key, stale preview, host/tenant change, disconnect, cancellation during validation or persistence, locked keychain and repeat/concurrent mutation preserve security and consistency. Wire parity guards behavior changes. |
| **V3. Protocols and capability** | Shared compatibility profiles, distinct Responses adapter, named header credentials, loopback and model-level routes. Add adapter-specific list/test/stream and multi-turn tool/reasoning fixtures. Validate explicit opt-in live probes separately. | V2; decisions for amendments to the seam/header policy and product constraint. One real compatible smoke per supported entry family, local loopback fixture and fixed egress deadlines. Probe result labels distinguish unsupported, unverified and skipped. |
| **V4. Catalog publisher and verifier** | Canonical schema → separate catalog repo → import current model set with provenance → CI classifies changes → staging and static distribution. Shared catalog verification, atomic install, last known good, seed, key rotation/expiry, import/export and a signed corrective publication. | Schema decisions start the publisher track during V1–V3. V1 and V2 for consuming the artifact. Test parity, loss/recovery of one root, authorization of signing, revocation, expiry, restart during install and regional/host measurement. |
| **V5. Pricing and run provenance** | Asymmetric catalog pricing, provider-specific credits, limit/uncertainty states, exact route quote and accepted basis, resume/reviewer/fallback integration, migrations and pricing UX operations. Drive the existing spent/reserved/uncertain accounting paths. | V1–V4. Matrices for strict and non-strict, missing meters, different units, rejected/discounted price changes, planned increases, time, replay, reservations and in-flight generations. Independent money-path review. |
| **V6. Complete Home and shell** | First run, provider browser and forms, model search, aliases/defaults/reseat/favorites, catalog management, actionable diagnostics, headless/CI and org policies. Integrate Phase 2.6.I MCP through its normal entry points without multiplying secret input paths. | V2–V5 and [MVP-11 surface language](../../reference/cli/surface-language.md). Usability, accessibility and latency evidence from real terminal and scripted entry points. One integrated Home acceptance includes the original MCP scenario. |
| **V7. Production and handover** | Operate the curated stable catalog for the built-in four and qualified additional providers. Publish seed and compatibility evidence, rehearse incidents, close old metadata-refresh routing and sync the canonical references. Verify publication commitments and document qualified/restricted providers. | V4–V6. Recorded operating trial, recovery and permission reviews, no externally blocked required gate represented as passed. MVP-9 exits before MVP-10's release check. |

Package boundary order is V1's order across all units. V4's publisher preparation
can proceed in parallel with local experiments, with one accepted schema as the
shared dependency. Core consumes pure model facts and host ports. Vendor SDK types
stay inside LLM adapters. Hosts own egress, storage and keychain. One-way
migration tests check that new readers preserve existing durable data and
that a route under the new registry requires its own approval and credential.
The signed catalog retains its client-version and rollback gates. Record the
compatible read path or operator-visible incompatibility for each affected artifact.

### Implementation and verification by unit

Each entry names the initial code owners, exercise and sequence. Update the
unit evidence with files added, compatibility findings and measured results
as changes land.

**V1 · Qualify every identity.** Extend shared [agent](../../../packages/shared/src/agent.ts),
[workflow](../../../packages/shared/src/workflow.ts) and [config](../../../packages/shared/src/config.ts)
decoders. Keep the built-ins as constants and use one validated runtime
provider id type at expansion boundaries. Use the qualified resolution input
in [LLM catalog lookup](../../../packages/llm/src/catalog/lookup.ts) and
[CLI catalog projection](../../../apps/cli/src/engine/model-catalog-view.ts).
Add columns and tables in the [DB schema](../../../packages/db/src/schema.ts)
and the generated [migrations](../../../packages/db/drizzle), then adapt
[model catalog reads](../../../packages/db/src/model-catalog-store.ts)
and [session usage reads](../../../packages/db/src/session-usage-read.ts).
Exercise both [workflow](../../../packages/core/src/engine/engine.ts) and
[session](../../../packages/core/src/engine/agent-session.ts) reload with old
YAML, a copied persisted home and exact model ids containing slashes and mixed
case. Add two providers and two routes with the same raw model id. Confirm
the same tuple follows selection, dispatch, estimate, receipt and history.
Use MVP-6's [authoring facts port](../../../packages/authoring/src/validation.ts)
to project the same qualified route verdict into proposed, imported, saved,
and executable artifacts. Keep the existing distinction between advisory
ceilings and execution refusal. Prove an unknown preferred route, an exact
custom route with an official model-id collision, an inline override, and a
resolved external agent through both the authoring and CLI launch paths.
Only locally admitted fixture definitions are executable during this cutover.

**V2 · Make a connection round-trip through real hosts.** Lower a shared
decoded definition into the [CLI provider host](../../../apps/cli/src/engine/providers.ts)
and [factory](../../../packages/llm/src/providers.ts). Route the
[provider command](../../../apps/cli/src/commands/provider.ts) and
[Home setup](../../../apps/cli/src/home/provider-setup.ts) through one application
operation each for preview, approval, verification and commit. Fault at
each publish boundary with a fake keychain and real SQLite transactions.
Race a key replacement against old discovery and two processes binding
the same route. Test official-to-custom and custom-to-custom destination
changes, a proposal edited after confirmation, and local network refusal.
Compare pre/post registry, custody and dispatch facts across both entry points.

**V3 · Qualify protocol families.** Extend the [adapter factory](../../../packages/llm/src/providers.ts)
and [usage normalization](../../../packages/llm/src/adapters/native-usage.ts).
Use a dedicated Responses adapter and share only appropriately owned
seam mechanics. For each adapter pass the protocol profile's wire and stream
matrix through a controlled server, test local refusal before network and
retain existing built-in goldens. On admitted accounts, collect dated
conformance for list, regular and streaming text, a bounded tool round trip
where supported, and usage meter presence. The offline matrix owns unsafe
input and failure simulation. A protocol or provider listing enters stable
only within its qualified profile and capabilities.

**V4 · Prove publication and install.** Define schema and fixed signing
fixtures before integrating the publisher's separate protected repository.
Extend the host [catalog refresh](../../../apps/cli/src/engine/catalog-refresh.ts),
[seed](../../../apps/cli/src/engine/catalog-seed.ts) and
[metadata](../../../apps/cli/src/engine/catalog-metadata.ts) paths. One
verifier accepts the publisher's staging output online, as an offline
bundle and as an embedded seed. Inject delayed CDN edges, wrong bytes,
clock movement, repeated 304, revocation during install and crash before
and after DB commit. The paid path reads only a complete accepted view.
Qualify retention and regional access separately from fixture correctness.

**V5 · Cut over money and continuation.** Thread the immutable price basis
through [estimate](../../../packages/llm/src/budget-estimator.ts),
[bound output](../../../packages/llm/src/output-cap.ts),
[cost tracking](../../../packages/llm/src/cost-tracker.ts),
[budget authorization](../../../packages/shared/src/budget-authorization.ts),
[governor](../../../packages/core/src/engine/budget-governor.ts),
[per-turn dispatch](../../../packages/core/src/engine/agent-turn.ts) and
[events](../../../packages/shared/src/run-event.ts). Use disjoint regular,
cache, reasoning and media fixtures. Cover a lower rate waiting, a peak
increase while paused, cross-credit-account refusal, refusal with missing
meters, an unpriced exception exhausting its limits, no automatic replay
after an ambiguous billable attempt, and a crash or duplicate during
settlement. Exercise the workflow resume and
[chat reviewer](../../../apps/cli/src/chat/reviewer-model.ts) against both
prior and newly admitted generations. Compare observed requests and
accounting against an independent fixture ledger.

#### V6 · Complete the daily workflow

Use the
[command manifest](../../../apps/cli/src/commands/descriptors.ts),
[chat model entry](../../../apps/cli/src/commands/chat-entry-model.ts)
and [models popup controller](../../../apps/cli/src/popups/models-session.ts).
Run the interactive actions and non-TTY commands against the same scenario
fixtures. Include a slow provider, hidden favorite, wrong key, inactive
draft, route review, user and project defaults, chat reseat and offline
catalog repair. Verify descriptor, argument, NDJSON and legacy scripts.
In the same Home acceptance, add and test an MCP server, attach it to the
default agent, exercise its permission and credential paths, then edit
and remove it under [2.6.I](phase-2.6-conversational-authoring.md#26i--provider--mcp-management-from-the-home).

#### V7 · Hand over the stable system

Run the operator procedures using
the seeded checkout and candidate public artifacts. Compare every migrated
official model, route, effective rate and exception with the check-in
baseline. Show downgrade behavior for an unsupported schema, certify
the oldest compatible update path and retain affected immutable artifacts.
Run the stable signing, key-rotation, corrective-publication and offline
restore rehearsals. Capture the owner, measured operating load, source
qualification and open restrictions before marking the milestone complete.

## Decisions and release gates

[PR #107](mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15) delivered the [MVP-7 network work](mvp-7/network-mcp.md) for MVP-A21
attachment, execution, withdrawal and [Auto execution without prompts](mvp-7/qualification.md#auto-interruption-test).
The [controlled results](mvp-7/results.md#activation-and-handover)
return to V6 and V7. The [D90 decision](../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md)
still requires production qualification. [ADR-0224](../../decisions/0224-review-built-in-web-requests-at-use.md) permits maintainer validation in the ordinary interactive development build.

The agreed scope is the maintainer's direction. The following technical
policies govern the staged implementation. The current runtime retains its
existing behavior until the corresponding cutover is qualified.

| Decision | Disposition and gate |
|---|---|
| Identity, route authorization, protocol breadth and local access | [ADR-0186](../../decisions/0186-provider-identities-resolve-to-approved-routes.md). Accepted 2026-12-06. Qualify the provider registry, route authorization and migration before runtime cutover. Header custody remains subject to ADR-0108. |
| Public catalog, trust and operating posture | [ADR-0187](../../decisions/0187-model-catalog-is-independently-published-and-verified.md). Accepted 2026-12-06. The ADR records refresh, the offline floor, operator authority and partial supersession. Verify trust, install and egress requirements before V4 changes catalog authority. Production origin, custody and live publisher qualification govern signed activation. |
| Effective price, unknown cost and run pins | [ADR-0188](../../decisions/0188-model-spend-uses-the-approved-route-and-records-its-basis.md). Accepted 2026-12-06. Prove unknown-price and credit-cap behavior, safe repricing, and historical provenance before the money cutover. |
| MCP management and built-in network access | [ADR-0193](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md) was accepted on 2026-12-07 and owns the management and typed config writer for [Phase 2.6.I](phase-2.6-conversational-authoring.md#26i--provider--mcp-management-from-the-home). The scoped attachment and separate unattended decision are the conditional floor. The [MVP-7/D90 checks](../current.md#wave-gating-decisions) govern production. [ADR-0224](../../decisions/0224-review-built-in-web-requests-at-use.md) permits scoped network MCP validation in the standard interactive development build. |
| Evidence of current price defects | Exercise the custom-route estimate locally, including a collision, and verify the DeepSeek multiplier against eligible original evidence. Close both within V1/V5 with fixtures and compare the first catalog seed against an explicit list of approved corrections. |
| Public operations | HodeTech selects a stable domain and publisher owners, confirms host access and retention, proves signer compatibility and chooses the licensed source policy before stable publication. The staging trial can use offline test roots and fixture data while those dependencies are resolved. |
| Vendor-specific launch gates | Verify Evren's live account model list, terms, native credit policy and outcome-unknown behavior. Record an actual listing review before enabling it in the public catalog. Prove the general credit and recovery flow in MVP-9 with controlled fixtures even if any particular provider remains unqualified. |
| Rollout | MVP-9 owns the packaged catalog and public browsing under ADR-0227. MVP-10 owns the CLI binary release and the existing release guard under the [release ADR](../../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md). Existing interactive/headless configuration is migrated with its explicit preferences. |

The [nine redesign increments](mvp-9/provider-model-redesign.md#delivery-sequence)
build on the original six implementation steps. Before changing behavior,
review the [accepted ADRs](mvp-9/provider-model-redesign.md#decision-boundaries)
with the existing identity, catalog, spending and MCP decisions.
Give particular attention to the catalog's
interactive refresh default after disclosure, refusal of unpriced capped
work, operator-global MCP writes, and explicit unattended network MCP
permission. HodeTech's production repository and stable origin, publisher
owner and backup, offline root custodians, signing-store access, and
authorized live test conditions determine signed-channel readiness. Obtain those
operating inputs early. Use synthetic accounts and test trust for the
initial characterization. Production access is unnecessary for it.

D64 applies the rigor pass, one clean cumulative review round and separate
security sitting to credentials, URL/egress, first-use consent, catalog trust,
terminal sinks, durable migration/resume and publication. Name the [security
standard](../../standards/security-review.md) surfaces in each unit review.
Check [testing standards](../../standards/testing.md), strict TypeScript, platform
imports, seam exports, local ownership, typed public failures and redaction.
A price or routing fixture must fail on removal of the protective rule.

## Acceptance and evidence

| Area | Exit criterion |
|---|---|
| First use and daily use | From a fresh Home reach a first model with a curated provider, URL, local runtime and imported definition. Reopen, connect another provider, rotate a key, set a project default, switch in chat, restore a saved session and use a workflow fallback. Exercise with controlled accounts and record outcomes. Collect voluntary feedback after release. |
| Discovery and UX recovery | Invalid/locked credentials, wrong route, unavailable model, terms, organization permission, unknown usage/pricing, disabled protocol, quota/429, transport failure, stale offline data, and budget refusal all give a local status plus the next action. All outstanding work has cancel or back with a defined outcome. Badge semantics survive monochrome, focus stays on a stable id, and the selected/default model changes only by explicit user action. |
| Accessibility and presentation | Evidence at 80×24, 120×30, below the popup floor, resize while entering a secret, keyboard-only, monochrome and inline renderer. Include macOS, Linux and Windows terminals according to the [surface runbook](../../reference/cli/accessibility.md). Check long CJK/RTL names, opaque ids, paging, truncation, and focus after insert/remove. |
| Performance | On one recorded reference machine and terminal, run ≥30 paired cold/warm trials against the pre-MVP-9 checkout. Compare p50/p95 process-to-first-usable-frame, open-to-ready, input-to-paint and resident memory. With 10,000 models and 300 providers in fixtures, target p95 ≤50 ms warm filter-to-paint, ≤150 ms warm local popup-to-rows and ≤100 ms cold Home regression. Render viewport rows, prepare/cache normalized search once per view, and prove network delay, 429 and one slow provider add zero synchronous waits to Home or selection. Repeat stress for rapid edits, cancel and concurrent refresh. |
| Security and recovery | With fixtures and fakes, test validated destinations, credential precedence and rejection before egress, keychain/DB partial failures, URL changes, stale approval, protection against dangerous profile fields, signed stale/partial generations and rollback/rotation. Record exact local pre- and post-conditions and which entry performs the final request. |
| Accounting and determinism | Establish independent expected estimates and receipts for same-named cross-route models, cache/peak rates, temporally valid quotes, media, missing meters, native credits and strict headless freshness. Run both the actual UI and headless execution paths. Resume, audit and rollback must honor the pinned basis and current revocations. |
| Catalog operations | Compare the public directory with the reviewed build, verify the offline listing and rehearse interruption, rollback and rotation with fixtures. Keep the [signed-channel trial](../../runbooks/operate-the-model-catalog.md#run-the-operating-trial) separate. |
| Release compatibility | Current published CLI retains its historical data behavior. The candidate reads the agreed legacy fixtures and honors compatible commands, exit codes and NDJSON records. Build and verify product artifacts under the existing publication rules. Run the scope-appropriate CI gates and capture post-merge or manual-platform evidence using the phase practice. |

Measurements stay in local, synthetic or consented usability evidence. The operator
can export a redacted diagnostic report for support. The product sends no usability
or latency telemetry. Qualification evidence records measured results and gaps
without converting a proposed target into a result.

For the paired latency run use the same CPU/power mode, terminal dimensions,
binary build mode and seeded operator home in both checkouts. Record startup,
popup request, key input, meaningful row paint and usable input as distinct
monotonic timestamps. Use fresh processes for cold samples, repeat in an
open Home for warm samples and vary execution order to control drift. Check
the same fixture with normal I/O, 30 seconds of stalled provider discovery,
429 and offline policy. Count requests and bytes before first paint and on
key-to-paint paths. Prove catalog and account fetches contribute zero waits
there. Report p50/p95, peak RSS and the warm/cold measurements by scenario
with the final acceptance. Investigate a sustained memory increase above
32 MiB on the seeded fixture before approval.

Use package-local Vitest suites for each increment and run the repository's
lint, typecheck, tests and artifact build for close-out. Acceptance records
identify the ref, host/platform, fixtures or qualified non-sensitive test
conditions, observed outcomes and actual review state. Store only redacted
reports. Use the normal project and CLI entry points to produce evidence.

### Provider and model design review (2026-12-12)

Six independent reviews covered the [first design](mvp-9/README.md) against
`5e7fe840b` and the catalog handoff at `994643bce`. The first review left
ten high and six medium findings open. Retain the shared evaluator, one
dispatch path and separate historical evidence. Characterization, local
diagnostics and publisher comparisons can proceed. Existing acceptance
and release status stay unchanged.

| Before activating | Open decisions and evidence |
|---|---|
| New selections and readers | Distinguish primary and ordered fallback choices even for the same pair. Prove old and concurrently open clients cannot drop a pin or send to a different protocol. Resolve private and published name collisions, shared overrides and dated aliases. |
| Account and picker changes | Establish coverage and refresh order for account evidence. Preserve deliberate text-only use. Test queued Enter when the focused row disappears and measure successful recovery and correct interpretation alongside latency. |
| Paid operations | Give setup and diagnostic generations an owner. Make uncertain dispatch stop automatic progression. Qualify continuation, media input and pending job recovery across binding changes. Compare the shown route with independently captured transport and receipts for each active consumer. |
| Catalog promotion | Demonstrate withdrawal delivery to a supported pinned client that skipped a release and cannot consume the new bundle. Keep the existing offline and operating trials. |

Local checks on Node 22.23.1 passed 912 targeted tests in 21 files.
Synthetic checks reproduced pair-only binding, loss of an unknown session
field and equal-timestamp refresh suppression. These checks characterize
the current client. Cross-version binaries, participant tasks, provider
qualification and the existing release reviews remain outstanding.

### Provider and model design revision 2 (2026-12-12)

The [decision matrix](mvp-9/provider-model-redesign.md#review-disposition)
assigns each of the ten high and six medium findings a target behavior,
owner and acceptance case. All 16 are answered in the design. The
[implementation log](mvp-9/implementation-log.md) records the subsequent
changes, their independent reviews and the remaining limits on activation.

| Accepted decision | Required before activation |
|---|---|
| [ADR-0210](../../decisions/0210-bind-each-plan-entry-to-its-selected-deployment.md) · entry identity and selection compatibility | Prove [ordered binding and reader protection](mvp-9/provider-model-execution.md#one-binding-for-each-plan-entry) for every affected store. |
| [ADR-0211](../../decisions/0211-send-once-and-recover-by-operation-outcome.md) · send and recovery | Prove [outcome precedence](mvp-9/provider-model-execution.md#one-disposition-per-send), diagnostic ownership, continuation and accepted job recovery. |
| [ADR-0212](../../decisions/0212-preserve-operator-intent-across-provider-refreshes.md) · first use and refresh | Prove [selection integrity and task completion](mvp-9/provider-model-journeys.md#release-evidence), scoped observations and [catalog compatibility](mvp-9/catalog-delivery.md#withdrawal-across-a-reader-upgrade). |

Keep the [current-path fixtures](mvp-9/provider-model-redesign.md#delivery-sequence)
and repeat the producer comparison with each contract change. Retain the
original acceptance record, staged activation and V7 qualification until
the corresponding evidence exists.
