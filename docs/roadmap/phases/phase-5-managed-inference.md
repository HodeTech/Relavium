# Phase 5 — Managed inference in Relavium clients

> Status: Planned · **Product Phase 2** · Build Phase 5 · 2026-12-19
>
> [ADR-0252](../../decisions/0252-allow-isolated-managed-development.md) permits isolated individual pilot work.
> Real integration still requires Product Phase 1, R1 and explicit authorization.
> The [current CLI milestone](../current.md) keeps its place.

## Goal and ownership

Let a person choose [Managed inference](../../glossary.md) on a local
agent session or workflow. The engine, tools, files, checkpoints and run
history stay local. A selected request may contain context, file excerpts,
media or tool results. Explain that transfer before use. Local BYOK remains
the account-free default and works independently during a Managed outage.

This plan describes the Relavium client work. The proposed split in
[ADR-0251](../../decisions/0251-align-managed-clients-and-account-ownership.md)
places client selection, credentials and the gateway adapter here, account
services, the gateway, pricing and metering in Portal, and official technical
definitions in Catalog. **Ownership and commercial rules await R5-00.**
The workstreams below describe candidate behavior and acceptance tests.
Disputed behavior remains on hold. [Cloud execution](phase-6-cloud-execution-portal.md)
has a separate review.

## Review evidence

The [accepted local decision](../../decisions/0252-allow-isolated-managed-development.md#decision)
records the product owner's Option A and its limits. Portal ADR-0007 and
the P-series register are private records in `relavium-portal`. Authorized
reviewers can consult `docs/roadmap/tracking.md` for status and
`docs/roadmap/entry-review.md` for evidence. The identifiers below let a
reviewer check the boundaries without access to a sibling checkout.

| Review | Evidence and effect |
| --- | --- |
| P00-08 | Isolated development only. Use private fixtures and synthetic data with no authority over external services. |
| [R5-00](#r5-00-reconcile-product-decisions) | Record the product owner's resolution of ADR-0251, affected clauses, approved service origins and owners. A proposal alone grants no implementation authority. |
| P00-07 | Before building or connecting a real integration, including staging and vendor test accounts, require Product Phase 1 field evidence, [R1](../../compliance/provider-tos.md#r1--the-gono-go-gate), merchant and processing controls, reconciled decisions and explicit owner approval. Payment, pilot and release still need their own decisions. |

Use R5 identifiers for client work. P and C5 identifiers denote external
prerequisites. Record the reviewed revision and approval for each dependency.
Missing evidence keeps the corresponding gate open.

## Dependencies and release boundaries

- [Phase 4](phase-4-vscode.md) closes Product Phase 1. Preserve the shipped
  and field-tested prerequisite in [ADR-0008](../../decisions/0008-local-first-phase-1-cloud-phase-2.md)
  and the Managed preconditions in [ADR-0012](../../decisions/0012-managed-inference-dual-mode.md)
  and [ADR-0015](../../decisions/0015-managed-mode-data-handling-and-compliance.md).
  [ADR-0252](../../decisions/0252-allow-isolated-managed-development.md) narrows only the start condition.
- R5-00 remains a documentation review. In parallel, P00-08 permits R5-01 and
  subsequent isolated client work as technical inputs
  become available. Use private builds, disposable identities, local endpoints
  and synthetic releases. Exercise BYOK behavior without sending Managed data.
  Keep customer credentials, external callbacks and public packages out of scope.
- Require the [P00-07 review](#review-evidence)
  before building real bindings or connecting to a service, including staging.
  Record isolated results separately. Repeat R5-13 with the approved joint release
  and return actual R5-14 evidence before candidate approval. Hold disputed
  behavior for R5-00. No authority to publish follows from either entry decision.
- The proposed public individual pilot exercises the CLI. R5-15 and R5-16 qualify their
  respective Managed surfaces separately. Preserve account-free regression
  coverage on every shipped surface throughout. R5-17 is for the first
  commercial release. A pilot result alone cannot certify these later paths.
- Keep the [engine seam](../../reference/shared-core/llm-provider-seam.md)
  and [ADR-0011](../../decisions/0011-internal-llm-abstraction.md) intact.
  Adopt the reviewed contract revision for each integration. A conflict with
  an accepted decision needs explicit resolution before changing behavior.

## 5.0 Product alignment

### R5-00 Reconcile product decisions

**Depends on** P00-05.

Review [ADR-0251](../../decisions/0251-align-managed-clients-and-account-ownership.md) clause by clause with the product owner. Include ADRs 0012–0015, 0150 and 0188, the framework and runtime constraints in
[ADR-0016](../../decisions/0016-api-framework-hono.md) and [ADR-0017](../../decisions/0017-cloud-runtime-bun.md), the legacy API reference and [Phase 6](phase-6-cloud-execution-portal.md). Resolve model selection, account ownership, customer and safety limits, local budgets and billing basis. Keep existing ADR bodies intact and record any accepted amendment or successor in the index.

**Acceptance.** Return the reviewed resolution, affected references and named owners to P00-07. An open conflict or a proposal by itself cannot satisfy this review. No Managed code is needed to perform it.

## 5.1 Client compatibility

Start with the [provider resolution rules](../../reference/shared-core/provider-and-model-resolution.md),
[signed catalog contract](../../reference/shared-core/signed-model-catalog.md),
[ADR-0186](../../decisions/0186-provider-identities-resolve-to-approved-routes.md),
[ADR-0187](../../decisions/0187-model-catalog-is-independently-published-and-verified.md)
and [manual setup policy](../../decisions/0229-publish-signed-setup-metadata-on-request.md).
Review the [MVP-9 corrections](mvp-9/pr-106-corrections.md) and
[release checkpoints](mvp-9/implementation-log.md) before editing these paths.

### R5-01 Baseline the client and assign contracts

**Depends on** P00-08.

Capture CLI Home, scripted commands, chat, workflow, direct-provider setup, signed seed, offline resume and keychain behavior. Identify the owner and compatible release of each client contract. Flag legacy auth command, domain and repository references for review.

**Acceptance.** Record baseline fixtures, supported hosts and the approved contract split. Demonstrate an account-free run before and after the change. Reconcile any ADR change explicitly.

### R5-02 Define the official provider reader

**Depends on** R5-01.

Specify a trusted, versioned path for the Relavium profile and offers. Keep the reserved identity and prefix closed to custom providers, operator overrides, generic v1 setup and legacy directory entries. Keep the gateway origin and login flow under client control.

**Acceptance.** Publish the versioned schema and valid, malformed, stale, revoked and unsupported-version fixtures for Catalog. An old reader still accepts the full legacy directory and setup. A lookalike cannot acquire Managed authority.

### R5-03 Resolve and persist model choices

**Depends on** R5-02, P01-03.

Distinguish a Managed connection and a direct connection to the same underlying model. Define stable selection, account scope and safe persistence for agents, saved workflows, exported sessions and checkpoints. Review schema evolution before introducing any new stored identifier.

**Acceptance.** Round-trip chat to workflow to resume. A missing account, incompatible client, changed route or withdrawal prompts safe recovery before spending. Export contains no token or credential. Existing BYOK documents keep their meaning.

## 5.2 Device identity and selection

Use the [Home](../../reference/cli/home.md), [provider manager](../../reference/cli/provider-and-model-management.md)
and [CLI reference](../../reference/cli/commands.md) for interaction conventions.
The proposed pilot uses `relavium login` with `portal.relavium.ai` for approval
and `api.relavium.ai` for account interactions. Use local substitutes under P00-08. The account credential
establishes identity. Only an explicit model choice enables Managed use.

### R5-04 Connect from Home and the CLI

**Depends on** R5-01, P01-03.

Expose the interactive connection in Home and support `relavium login` for the approved device flow. Show the verification address and code even if opening a browser fails. Respect polling intervals, slowdown, cancellation, expiry and explicit refusal. Keep script output separated from interactive prompts.

**Acceptance.** Complete browser and SSH sign-in against fixtures. A denied, stale or cancelled request cannot switch a model. No secrets appear in terminal history, machine-readable output or diagnostic recordings.

### R5-05 Keep sessions in host custody

**Depends on** R5-04, P02-03.

Use the CLI OS keychain for reusable credentials. Bind refresh, logout and revocation to the selected account and device. Avoid plaintext fallback. Handle locked keychains, account change, expired access and sessions revoked elsewhere.

**Acceptance.** Prove that disconnecting one device and disconnecting all devices invalidate the right sessions. Local work, checkpoint files, BYOK keys and active direct choices survive.

### R5-06 Offer Relavium in the provider picker

**Depends on** R5-02, R5-05, C5-03.

Use the approved official entry in Add from catalog and route it to device approval. Require no upstream key. Offer the picker on first interactive login with an explicit skip and a way to return. Separate connection state from activation.

**Acceptance.** Login, opening the picker, cancelling and selecting BYOK each preserve the previous connection and consume zero Managed allowance. Generic provider installation still works offline.

### R5-07 Read the account catalog

**Depends on** R5-03, R5-06, P03-05.

Use the authenticated view for the full offer list, plan-specific recommendations, limits, model capabilities and Extra Usage labels. Refresh after login, plan change, picker opening, publication notice or stale response. Recheck while connected. Show age when offline and withhold unverified availability. Keep private account data off the public Catalog origin.

**Acceptance.** Compare offer identities and revision with the public view. Show three eligible, distinct suggestions for Free and the common paid trio. A stale, charge-changing choice cannot silently proceed.

## 5.3 Local execution through the gateway

The proposed inference origin is `gateway.relavium.ai`. The earlier
`gateway.relavium.com` was illustrative. Neither is authorized for use by
this plan. Use a local substitute until [review](#review-evidence). Preserve the
[stream grammar](../../decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md),
[approved spend basis](../../decisions/0188-model-spend-uses-the-approved-route-and-records-its-basis.md)
and [measured cache behavior](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md).
Keep local cost estimates distinguishable from authoritative account usage.
Follow the [media store](../../decisions/0042-engine-media-storage-substrate-mediastore-deinline-retention.md),
[egress](../../decisions/0043-media-egress-failover-rematerialization-ssrf.md),
[access](../../decisions/0044-media-access-governance-read-media-save-to-cost.md)
and [polling](../../decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md) decisions.

### R5-08 Add ManagedGatewayProvider

**Depends on** R5-03, R5-05, P01-03.

Implement the adapter in @relavium/llm behind the existing LLMProvider interface. Select it only for explicitly chosen Managed work. Use Relavium request, result, stream and usage types. Keep the engine and vendor type boundary unchanged.

**Acceptance.** Run the same local chat, agent, tools and workflow via direct and Managed connections. Only the selected model call uses the gateway. Verify no Relavium provider key reaches any client. Compare the enforceable customer charge with a strict local workflow cap before dispatch. Reject missing or incompatible price units under that cap. Retain the actual route reference and charge basis on resume without revealing private rates.

### R5-09 Handle interruption and replay

**Depends on** R5-08, P05-03.

Carry one logical request identity through dispatch, cancellation, status checks and reconnects. Distinguish resuming an uncertain attempt from a newly authorized call. Map queue, deadline, denial, partial stream, usage and final status without exposing upstream exceptions.

**Acceptance.** Drop the stream before and after the first token and after settlement. A replay never dispatches a second paid call. A timeout after possible dispatch preserves exposure and leads to a status lookup, never automatic fallback. Verify terminal ordering, bounded waits and an explicit outcome when the gateway is unreachable.

### R5-10 Preserve local execution and media

**Depends on** R5-09, R5-07, P05-04.

Check the selected offer's operations and media combinations at load. Keep execution, tools, checkpoints and history local. Poll authorized media jobs through the gateway, de-inline results to the local media store and keep resume, cancellation and access decisions in the host.

**Acceptance.** Replay a supported media completion and a billed failure or cancellation. Verify local storage, one job identity, no duplicate call on resume and early refusal of incompatible modalities. Unsupported operations stay unavailable.

## 5.4 Usage and consent

### R5-11 Show limits and actions

**Depends on** R5-07, R5-09, P04-06.

Show selected account, model, funding path, relevant percentages, reset times and 80% and 100% notifications. Surface queue reason, wait and cancellation. Link to applicable upgrade, top-up and consent actions. Show a BYOK option only for an existing compatible connection.

**Acceptance.** Compare Free, all five paid plans and simultaneous devices. Ultra has no five-hour warning. Max has monthly warnings only. Cancelling a queued request never consumes allowance. Compare the Portal
F17 examples (private `docs/roadmap/verification.md`)
with the CLI. Distinguish an absent limit from an unopened window at 0% used.
Display a countdown only for a known server reset. Check an interrupted included
call, simultaneous hosts and a completion after expiry. Provider costs stay private.

### R5-12 Respect paid selection and explicit return

**Depends on** R5-11, P05-05.

Show the Extra Usage label and explain prepaid spending before a Free user starts a request on an off-list model. Require opt-in once for Extra Usage. Leave eligible included capacity intact and avoid repeated prompts while consent, terms and available funding still apply. Keep automatic paid fallback independent. On a switch to BYOK offer an unchecked automatic return option bound to the previous account and selection.

**Acceptance.** Check that a first off-list prepaid call leaves the included clock unopened. A later included dispatch starts it once across devices. After a partial reset stay on BYOK. When every applicable window and the original model qualify, notify and wait by default. Only prior return consent allows automatic return on the next eligible request. Never use a personal key on a Managed failure.

## 5.5 CLI acceptance

Apply the [review standard](../../standards/code-review.md) and
[security review](../../standards/security-review.md). Use redacted
evidence. A screenshot of the picker does not establish billing correctness.

### R5-13 Qualify the integrated CLI

**Depends on** R5-10, R5-12, P02-04.

Exercise installed clients from old and current versions with an isolated account. Test skipped and approved login, real local execution against staging, renewal and revocation, offline operation and recovery after an offer is withdrawn. Include the noninteractive path and accessibility.

**Acceptance.** Return a client version, fixture revision, sanitized request references and a host matrix. Match the actual selected model and final status to one usage record and show that BYOK remains usable through an outage.

### R5-14 Prepare release and rollback

**Depends on** R5-13.

Update the CLI reference, user guides, privacy notices and troubleshooting. Include the current device command, switching, limits, stale clients, disconnect and recovery. Review changes affecting egress, keys, consent, resume or release under the repository acceptance standard.

**Acceptance.** Attach review and independent security evidence, regression results, version compatibility and rollback rehearsal. Disabling Managed restores direct use without deleting work or reissuing settled requests. Follow the separate release policy.

## 5.6 Other host and organization milestones

Follow the [desktop secret boundary](../../reference/desktop/keychain-and-secrets.md)
and [extension API](../../reference/vscode/extension-api.md). Each host needs its own
result before it can advertise Managed access.

### R5-15 Qualify desktop integration

**Depends on** R5-14.

When the desktop surface is in scope, reuse the verified reader, adapter and explicit account selection through the native host. Keep secrets outside the webview and add connection, usage, interruption and revocation states.

**Acceptance.** Record desktop keychain, IPC, offline resume and mode isolation results before offering Managed on desktop.

### R5-16 Qualify VS Code integration

**Depends on** R5-14.

When the extension is in scope, use the extension host and SecretStorage for device credentials. Cover workspace switches, remote hosts and trust changes without sharing account state across unintended scopes.

**Acceptance.** Record extension-specific tests for consent, withdrawal, revocation, no secret in the webview and unchanged direct-provider usage.

### R5-17 Support organization contexts

**Depends on** R5-14, P11-01, P11-04.

After the individual pilot, distinguish individual, Team and Enterprise contexts in selection, resume and usage. Bind account changes to explicit confirmation and invalidate stale workspace access.

**Acceptance.** A revoked membership or exhausted shared pool never spends personal funds or changes an existing direct connection. Exercise an isolated test pool for Team. Provide Enterprise context fixtures here and require integrated evidence against the actual Enterprise billing configuration at P12-07.

## Milestones and exit

| Client milestone | Last prerequisite | Evidence returned to Portal |
| --- | --- | --- |
| Compatible identity | R5-03 | Versioned fixtures and a saved selection round trip |
| Connected CLI | R5-07 | Device approval and account offer comparison |
| Local Managed operation | R5-10 | Stream, tool, media and resume evidence |
| Consent and limit handling | R5-12 | Window and return tests on all individual plans |
| CLI ready for pilot review | R5-14 | Installed version, host regression matrix and rollback result |
| Other surfaces and organizations | R5-15 to R5-17 | Separate results for the corresponding scope |

The client contribution to **M6** requires R5-00 through R5-14 and the
joint release decision recorded by the approved release owner. Report each later host independently.
Keep the [release process](../README.md) and [current release restrictions](../current.md)
in force. Completing documentation or a local test run never authorizes publication.

## Risks and recovery

| Observation | Client response |
| --- | --- |
| Connection expired or destination changed | Stop the affected request, present the account or route again and require fresh approval where needed. |
| Cached selection has changed cost, model or funding | Refresh and explain the change before any new spend. An old session cannot revive revoked access. |
| Unknown outcome after a stream disconnect | Reconcile the existing request identity. Keep the interruption visible and preserve local recovery. |
| Host cannot protect a session or a version cannot parse a record | Leave Managed unavailable with a recoverable explanation. Preserve the local provider configuration. |
