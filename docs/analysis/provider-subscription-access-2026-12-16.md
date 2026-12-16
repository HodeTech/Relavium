# Using provider subscriptions in Relavium

> 2026-12-16 · Technical analysis and proposed design · [Provider management](../reference/cli/provider-and-model-management.md) · [Deployment resolution](../reference/shared-core/provider-and-model-resolution.md) · [Catalog](../reference/shared-core/signed-model-catalog.md)

**Recommendation.** Give the operator one place to connect an account. Keep two
different kinds of execution visible. In a **model connection**, Relavium owns
each model request, the tool loop, permissions and accounting. In a **local
runtime connection**, a provider's installed program can plan, make multiple
requests and execute tools. A user can sign in successfully in both cases.
Only the first can serve as an ordinary [model deployment](../glossary.md)
without delegating control of the turn.

Start with **ChatGPT as the first candidate for a direct connection**. Request
commercial access and confirm the terms for a proprietary, locally installed CLI
before promising an integration. In parallel, test the connection and accounting
design with synthetic data. **GitHub Copilot is the first candidate for an
independent runtime experiment** if the product wants delegated execution.
The reason to start there is practical. OpenAI publishes the closest match
to Relavium's existing Responses work. GitHub publishes an SDK with
per-user authentication, model discovery and usage reporting. The two
experiments answer different questions about who controls execution.

| Account the user has | What the provider documents | Recommended next step |
|---|---|---|
| [ChatGPT Go, Plus or Pro](#openai-and-chatgpt) | Eligible users of participating commercial apps can grant plan use. The published direct client guide describes a narrower integration audience. | Seek acceptance for this client, the direct inference contract and each plan. Keep API-key access independent. |
| [Claude Pro, Max or Ultra](#anthropic-and-claude) | A person can sign into the provider's unmodified local program. Third-party applications face explicit limits on collecting credentials and routing subscription requests. | No direct subscription adapter. Evaluate a separately identified local runtime only under the provider's conditions. |
| [GitHub Copilot](#github-copilot) | A signed-in user or an app-authorized user can use the official SDK. The runtime owns the agent loop. | Qualify an isolated runtime or obtain a direct integration agreement. A GitHub login alone grants neither model access nor permission to use partner interfaces. |
| [Google AI Plus, Pro or Ultra](#google-ai-plans-and-gemini) | A time-limited direct pilot covers specific applications and eligible personal Ultra accounts. A separately supported runtime interface exists. | Keep direct access unavailable pending admission. Exclude Plus and Pro from pilot claims. Evaluate the runtime separately for eligible users. |

The provider sections below link the evidence and give the conditions that
would change each recommendation. **No subscription path is activated by this
study.** [MVP-9](../roadmap/phases/mvp-9.md) explicitly left interactive OAuth
unsupported. This proposal does not change the [release order](../roadmap/current.md),
accept an ADR or require a Relavium account. **Phase 2** cloud execution and
managed inference remain outside scope.

**Reading guide** · [Source trace](#how-a-connection-reaches-a-model) ·
[Relavium today](#what-relavium-can-reuse) · [Catalog measurements](#what-the-catalog-actually-contains) ·
[Design](#proposed-architecture) · [Account security](#account-security-and-recovery) ·
[Spending and failures](#dispatch-usage-and-failure-handling) ·
[User experience](#connection-experience) · [Rollout and tests](#delivery-and-verification)

## How a connection reaches a model

The review traced `/connect` through the terminal, server, credential store,
provider-specific code and tests in OpenCode (`anomalyco/opencode`) at
[revision `55249ec4a438ef9068bec9a360c69081f3dd6c3c`](https://github.com/anomalyco/opencode/commit/55249ec4a438ef9068bec9a360c69081f3dd6c3c) (2026-12-16). The findings here
describe that implementation. Its integrations and approvals do not transfer
to Relavium. The provider documents below govern what to pursue.

| Step traced | Observed mechanism | Implication for Relavium |
|---|---|---|
| Choose a method | The terminal command opens one integration picker. Saved connections are managed separately from methods. Methods include keys, external sign-in, a command and OAuth. | Let the host advertise supported methods. A provider file must never supply an executable, sign-in script or arbitrary issuer. |
| Complete a sign-in | An attempt has an ID, lifetime, scope, cancel path and a point at which persistence claims the result. The UI polls status. The host owns the callback or device polling. | An abandoned popup must close its listener and reject a late result. A committed connection needs an explicit disconnect action. |
| Select an account | Credentials have identities and can be activated independently. Resolving the active connection can refresh a token. In-process callers share work and a file lock serializes other processes. A changed row wins over a late refresh. | Keep the concurrency protection. Use Relavium's keychain and explicit per-session binding. Removing the current account must never choose another account for a running chat. |
| Build the picker | A provider can filter a baseline against the account list, derive routes from advertised endpoints, use a curated subset, or ask a local program for models. Switching connections triggers re-evaluation. | Record how each list was obtained and what an omission means. A cached label can help browsing without authorizing a request. |
| Send and settle | Provider code also changes request fields, transport, tool representation, limits, retry rules and the displayed cost. Some subscription paths remove API rates. | Represent the billing basis independently. Erasing a rate cannot prove a zero charge. |

**Source locations relative to the OpenCode repository root.** Paths in the first two rows start at
`packages/`. The remaining rows start at `packages/core/src/`.

| Behavior | Where to inspect |
|---|---|
| Command, method selection, status and cancellation | `tui/src/app.tsx` lines 1074–1080 and `tui/src/component/dialog-integration.tsx` lines 133–182, 365–403 and 693–873 |
| Shared handler and shell entry | `server/src/handlers/integration.ts` lines 26–33 and 105–233, `cli/src/commands/handlers/auth/login.ts` lines 175–239 |
| Authorization attempts, lookup and renewal | `integration.ts` lines 506–706 and 813–951, `credential.ts` lines 142–184 |
| Direct plan method versus older routes | `plugin/provider/chatgpt.ts` lines 110–234 and 277–356, `plugin/provider/openai.ts` lines 371–475, `plugin/provider/openai-subscription-models.ts` lines 98–138 |
| External runtime | `plugin/provider/claude-agent/` under `integration.ts`, `provider.ts` and `claude/sessions.ts` |
| Device authorization, entitlement and model routing | `plugin/provider/github-copilot.ts` lines 59–166 and 195–328, `github-copilot/models.ts` lines 123–155 and 187–285 |
| Per-user quota, exchange and renewal | `plugin/provider/google-ai-plan.ts` lines 108–219, 258–386 and 430–471 |

Tests inspected included credential activation, callback identity mismatch,
incomplete consent, account endpoint changes, quota classification and
proof-key renewal. This was static inspection of source and fixtures.
No external test or account was run.

## Provider findings

### OpenAI and ChatGPT

**Eligibility is the first gate.** [OpenAI's customer guidance](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites)
includes Go, Plus, Pro and Business for participating commercial integrations.
App limits, workspace policy and the user's separate approval of plan usage
matter. The [developer quickstart](https://developers.openai.com/siwc/quickstart)
describes selected private clients, a limited commercial trial and Plus/Pro
examples. The [direct guide](https://developers.openai.com/siwc/token-sharing-open-source)
covers open-source and locally hosted tools. Local execution fits the
architecture, but [Relavium's license](../../LICENSE) is proprietary. Neither
the open-source registration example nor a Go subscription settles commercial
eligibility. Use the [interest form](https://openai.com/form/sign-in-with-chatgpt-interest/)
and [client approval process](https://developers.openai.com/siwc/request-client-id).
Ask explicitly for a public native client, plan use, local callbacks, allowed
tiers, eligible territories, tool calls and automation. An identity-only approval
would leave inference disabled.

**Commercial constraint.** The [sign-in terms, sections 1–3](https://openai.com/policies/sign-in-with-chatgpt-terms/),
effective 2026-11-04, require a truthful app identity, user-controlled local persistence and a way to
use the connected plan without paying the integrating app. Confirm a free path
through the CLI and the applicable agreement before launch. Provide the privacy
notice before collecting data, support withdrawal and assign an incident contact.
The user's own activity may drive requests. Background work needs express
consent. Exclude pooled accounts, quota rotation, requests triggered by other
users, resale and a general-purpose proxy. A paid upgrade elsewhere in the
product needs separate assessment. These are release questions for the owner
of the agreement.

**How direct access works.** The reviewed implementation registers a plan
method alongside older browser and headless paths. It tracks an installation
identity, validates the issued client on reconnection, checks the signed ID
token and granted scope, loads account models, filters service tiers and
disables selected unsupported controls. It can show fallback models before
the account list arrives. For Relavium, treat those as suggestions only.
Use the documented public interface exclusively. Older clients' private
destinations, registration identities and compatibility headers provide no
authority for this client.

The following is a compatibility analysis of the published direct profile.
Confirm each point against the approved commercial profile before using it.

| Stage | Documented contract and design consequence |
|---|---|
| Registration | In the [native sign-in example](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), an opaque host ID survives restarts. The first callback supplies a client ID tied to a user and workspace. Reuse that issued ID on reauthorization. Check the OpenID Connect (OIDC) subject under the verified issuer and audience. Email alone cannot identify a workspace. Use the assigned registration method if commercial onboarding differs. |
| Permission | Identity and plan access are separate. The direct example requests `offline_access`, `resource.invoke` and `chatgpt.tokens.use.direct` alongside identity scopes. Check the grant returned by the token service. Missing direct use means no model calls. Keep a clear re-consent action. |
| Inventory | [List the account's models](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) with its access token at `GET /v1/models`. The response uses `models[]`, visibility and `slug`. Preserve list order, display the label, send the exact slug, qualify any speed tier separately. The ordinary OpenAI-style `data[].id` reader cannot stand in. |
| Inference | The public HTTP path is `POST https://api.openai.com/v1/responses`. Use server-sent events (SSE), streaming enabled, storage disabled and a complete input array. Use instructions or developer messages. Omit HTTP continuation by response ID. Keep local conversation state separate from provider-owned reasoning. |
| Completion | Wait for `response.completed`. A failure can follow visible output in an HTTP 200 stream. Classify the terminal event, preserve available usage and mark interrupted delivery. Never issue a second generation to fill a truncated display. |
| Renewal | [Session guidance](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) and the [token reference](https://developers.openai.com/siwc/token-sharing-open-source/token-reference) describe rotating refresh tokens. Respect returned expiry and earliest renewal. Serialize renewal. A confirmed invalid grant requires sign-in, while transient failures keep the connection recoverable. |

**The largest adapter mismatch is output control.** The [preview restrictions](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
exclude `max_output_tokens` and `temperature`. The current
[Responses serializer](../../packages/llm/src/adapters/openai-responses.ts)
writes a cap and can emit temperature. The
[official pilot](../../apps/cli/src/engine/official-responses-pilot.ts)
even requires an explicit agent cap. Its qualification is offline. Reusing
that body would fail. Simply dropping the cap would break the author's
request and could understate a reservation.

Design a distinct request profile that can express **no enforceable per-call
output parameter** from [cap preparation](../../packages/llm/src/output-cap.ts)
through dispatch. Refuse a caller requiring a tighter bound than the route
can prove. An uncapped foreground experiment still needs measured input,
a justified context and output safety policy, bounded bytes, cancellation and
a deadline. Stopping the reader cannot bound upstream charges. If the current
engine cannot represent this honestly, stop at discovery until the contract
is reviewed. Never reinterpret a deliberate limit as a suggestion.

The preview also changes tool encoding. Qualify namespaced function tools or
the supported additional-tool input form, tool choice, IDs, results and
reasoning replay on a second turn. A flat function list and hosted tools
cannot be assumed to work. Start text-only. Disable automatic summarization
and review calls for that connection until their independent limits can be
honored. The [session engine](../../packages/core/src/engine/agent-session.ts)
requests a bounded summary and the [reviewer](../decisions/0230-bind-the-reviewer-to-the-selected-chat-connection.md)
has its own short output requirement.

**A concrete spending case.** A Plus user allows connected apps to consume
available credits after reaching their included allowance. This is a
[provider-side preference](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites)
that can change outside Relavium. The same model and access token can now
consume credits. Unless the approved profile can enforce included use on
each request, display “Credits may apply” and keep the zero-rate option
unavailable. An app-specific weekly limit can also stop a request before
the account's general limit.

### Anthropic and Claude

The inspected integration registers an **external** method. It checks for a
local program, its version and login, obtains its model list, keeps a process
for a live session and coordinates pending tool results, interruption and idle
cleanup. A change of connection, system instructions, tools or output controls
can require rebuilding the process. It distinguishes subscription usage from
API billing. There is another agent runtime and another prompt boundary even
when the UI presents one conversation.

Three pieces of provider evidence answer different questions.

- [Subscriber guidance](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)
  explains how usage is counted when the person is signed in with their plan.
  API credits on selected plans follow a separate billing path.
- [Anthropic's integration conditions](https://code.claude.com/docs/en/legal-and-compliance)
  disallow a third-party Claude.ai login and the collection or intermediation
  of subscription credentials. They separately allow end users to authenticate
  in the unmodified provider program subject to commercial terms, preserving
  its authentication choices and direct user billing.
- [Linked billing](https://support.claude.com/en/articles/18467148-use-your-claude-platform-account-in-a-third-party-app)
  links eligible platform organizations. It excludes consumer subscription
  linking. A platform OAuth success would solve a different problem.

**Decision to seek.** Confirm the exact local embedding and tool mediation
with Anthropic. Keep the ordinary Messages adapter for API credentials.
A runtime experiment would launch the published, unmodified program with the
person's consent and let it perform sign-in. Identify the runtime and payer.
If it cannot attest the selected account, billing path or confinement, decline
the operation. Do not inspect another application's token files, synthesize a
Messages bearer, change the binary, suppress built-in authentication choices
or switch accounts at a limit. Do not equate successful local login with
approval to wrap the product as a general model proxy.

### GitHub Copilot

The reviewed direct integration starts a device authorization, distinguishes
the public service from enterprise deployments, waits on the device interval
and slows polling when asked. It checks chat entitlement separately from
login. It obtains an account-specific service address, refreshes the model
inventory on account changes and uses model policy, limits, tool capabilities
and endpoint support to choose among Messages, Responses and Chat Completions.
It also distinguishes user, child and utility traffic. A GitHub account and
a model name cannot reconstruct that routing or accounting context.

There are two possible products here.

1. **Direct inference.** Seek a documented agreement for Relavium covering
   client registration, endpoints and regional routing, account and seat
   checks, use categories, model permissions, headers, billing, quota and
   deprecation. The observed client uses a partner integration. The public
   SDK documents a different interface. This study found no public grant
   transferring the direct interface to Relavium. Never copy another app's
   identifier, simulate editor traffic or infer endpoints from a domain.
2. **Provider runtime.** The [SDK authentication guide](https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate)
   and [app integration guide](https://docs.github.com/en/copilot/how-tos/copilot-sdk/setup/github-oauth)
   support the signed-in user or an authorized user's token. Prefer an
   isolated user session. A Relavium-owned GitHub App can evaluate the
   [device flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)
   and [renewal for expiring user tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens).
   Verify the minimum permissions, seat and organization policy in test
   accounts. Do not request repository write access as a convenience.
   A provider-owned sign-in avoids taking custody of another token, but
   still needs proof of which account is active.

**SDK inspection revealed a credential boundary.** At the inspected
[SDK revision](https://github.com/microsoft/copilot-sdk/tree/99cddbb6ef74016031e1538d02693e02de0441ac),
the Node [client options](https://github.com/microsoft/copilot-sdk/blob/99cddbb6ef74016031e1538d02693e02de0441ac/nodejs/src/client.ts#L1396-L1399)
can default to the logged-in user. A client-level token enters the
[runtime environment](https://github.com/microsoft/copilot-sdk/blob/99cddbb6ef74016031e1538d02693e02de0441ac/nodejs/src/client.ts#L4796-L4833).
That path conflicts with the proposed custody boundary. Investigate the
[session token callback](https://github.com/microsoft/copilot-sdk/blob/99cddbb6ef74016031e1538d02693e02de0441ac/nodejs/src/types.ts#L163-L175)
with ambient authentication disabled. Test its remaining-lifetime condition,
cancellation, resume, model listing and quota calls independently. A
session-scoped token cannot be assumed to cover client-wide RPCs. Pin a
released SDK and runtime pair before implementation. The inspected development
tree and the documentation have different option names.

The [agent loop](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/agent-loop)
can execute several model calls and tools for a single submission.
Idle only indicates that processing stopped. Inspect final outcome and
permissions separately. [Usage metrics](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/usage-and-billing)
distinguish per-call usage, totals, price estimates and quota. [Individual
billing](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing)
and [organization billing](https://docs.github.com/en/copilot/concepts/billing-and-usage/organizations-and-enterprises/billing)
can involve AI credits. Treat the selected billing entity, model and unit
as material. Do not convert a prompt, quota delta or multiplier into USD.

### Google AI plans and Gemini

The [2026-12-09 announcement](https://blog.google/innovation-and-ai/technology/developers-tools/google-ai-ultra-eligible-coding-agents/)
and [eligibility and data guidance](https://aistudio.google.com/docs/google-ai-plan-in-other-apps)
describe a pilot through **2027-01-09**. Relavium was absent from the
eligible list on the research date. The pilot covers personal Ultra
subscribers and paying family managers in supported regions. Shared family
members, Plus, Pro, Workspace, Education and Ultra for Business are excluded.
The monthly allowance is shared across the participating applications and
models. It is separate from first-party limits. Do not infer renewal of the
program from a still-valid token.

**The data terms matter for a coding agent.** Google specifies unpaid-service
handling for this path. Code, tool interactions and responses may be used
for product improvement. Its guidance directs commercial code to a paid
API project. Exclude confidential and regulated projects. Before any
eligibility experiment, show the applicable terms and what context leaves
the machine. A normal chat can add instructions, remembered notes, file
content or tool results. An experiment limited to personally entered text
must actually suppress those additional inputs and automatic actions.

The reviewed source adds a separate plan connection. It narrows baseline
Gemini models to a supported set and remaps effort for the Interactions
protocol. Sign-in uses a browser, Proof Key for Code Exchange (PKCE),
a per-user quota scope and a separate proof-of-possession key (DPoP).
The implementation tests renewal immediately and handles a
fresh proof nonce and clock errors. It sends bearer-authenticated
Interactions requests through the pilot's per-user quota operation.
It separates short throttles from shared allowance exhaustion.
This partner profile requires separate admission. [Google's desktop OAuth documentation](https://developers.google.com/identity/protocols/oauth2/native-app)
explains the proof-bound refresh token. The access token can still be a
bearer token and needs destination protection.

The [current Gemini adapter](../../packages/llm/src/adapters/gemini.ts)
uses `generateContent` and `generateContentStream`. The pilot uses
`interactions:createPerUserQuota`. Replacing a header would still send
the wrong request to the wrong operation. The four
model families named in the pilot overlap the seven packaged Gemini IDs.
Even an exact model match does not qualify Interactions, the plan, a
service tier or its quota. Require a dedicated wire adapter with fixtures
for instructions, thought continuity, function calls, streaming, errors,
usage and cancellation. Review timeout compatibility before enabling it.
A future extension needs new dated evidence.

An independent option is the vendor's [supported local runtime interface](https://antigravity.google/docs/cli/acp/)
under its [integration rules](https://antigravity.google/docs/faq/).
Agent Client Protocol (ACP) can connect a UI to the unmodified runtime.
The runtime keeps its own identity, limits and permissions. This grants
no direct entitlement to the pilot or permission to move its credentials
to the Gemini adapter.

## What Relavium can reuse

The baseline is the CLI source after the [MVP-9 handover](../roadmap/phases/mvp-9/implementation-log.md#pr-108-merge-checkpoint-2026-12-16)
and [earlier review corrections](../roadmap/phases/mvp-9/pr-106-corrections.md).
This distinction matters for the installed release. The analysis concerns
the source build.

| Layer examined | Current behavior | Change a plan connection needs |
|---|---|---|
| [Home setup](../../apps/cli/src/home/provider-setup.ts), [portable setup](../../apps/cli/src/home/portable-provider-setup.ts), [inventory](../../apps/cli/src/providers/connection-inventory.ts) | First run and Home share a popup. Native availability is key-oriented. Reviewed connections can use other approved sources. | Show methods beneath a provider, then a specific account. Derive readiness from the selected operation. Preserve the key and local-server flows. |
| [Definitions](../../packages/shared/src/provider-definition.ts) and [binding policy](../../apps/cli/src/providers/binding-policy.ts) | Wire authentication describes a header or no authentication. The portable route identity ends in a null account scope. Credential source and spending grants are separate. | Add a host-owned grant and a private binding identity. Do not add issuer URLs, executable hooks or scopes to importable definitions. |
| [Provider resolution](../../apps/cli/src/engine/providers.ts), [session destinations](../../apps/cli/src/chat/session-model-plan.ts), [engine plan resolution](../../packages/core/src/engine/provider-resolution.ts) | Built-ins use their native route. A named selection cannot silently select the built-in default. Ordered entries and their owners survive resolution. | Install an explicit dispatch branch for a local plan selection before key lookup. Bind by owner, revision and occurrence, including repeated identical pairs. |
| [Local selections](../../packages/shared/src/model-selection.ts), [reviewed deployment](../../packages/shared/src/reviewed-model-deployment.ts), [stored selection](../../packages/db/src/model-selection-store.ts) | Version 1 distinguishes native, official OpenAI Responses and reviewed non-built-in targets. It has no subscription kind. | Version the selection and enforce a reader and writer barrier before any durable choice. Do not overload the existing official tag. |
| [Model eligibility](../../packages/llm/src/model-operation.ts) and [catalog qualification](../../apps/cli/src/providers/catalog-model-qualification.ts) | Installed support, account coverage, explicit denials, capabilities, operation and price constrain selection. Official activation is narrowly identified. | Add a plan-specific target and required grant evidence. No manual-model override of an account exclusion. Treat browser visibility and permission to send as separate decisions. |
| [Approval](../../apps/cli/src/providers/approved-route.ts), [transport](../../apps/cli/src/providers/route-transport.ts), [safe egress](../../packages/db/src/safe-egress.ts) | Reviewed routes recheck registration, approval and binding, select permitted operations and attach a credential at the transport. | Give each authorization, discovery and inference operation its own fixed recipient and lifetime. A model credential cannot select its own recipient. |
| [Key operations](../../apps/cli/src/providers/provider-key-operations.ts), [key intent store](../../packages/db/src/provider-key-store.ts), [OS keychain](../../apps/cli/src/secrets/os-keychain.ts) | A fresh reference, durable intent, read-back, guarded publication and cleanup protect replacement. The native claim accounts for multiple homes sharing one OS identity. | Extend the pattern for rotating sets, ambiguous renewal and disconnect races. The [single-header validator](../../apps/cli/src/providers/route-credential.ts) is unsuitable for a structured set of secrets. |
| [Model observations](../../packages/db/src/provider-observation-store.ts), [refresh](../../apps/cli/src/providers/reviewed-model-refresh.ts), [account facts](../../apps/cli/src/providers/provider-account-observations.ts) | Model observations can be scoped and durable. The separate balance reader has a narrow EVREN-specific gate and a short-lived UI cache. | Give each plan its own qualified inventory and optional quota reader. Keep observations out of the public catalog and balance reads off the send path. |
| [Spending](../../apps/cli/src/providers/route-spending.ts), [route ledger](../../packages/db/src/route-spend-store.ts), [session usage](../../packages/db/src/session-usage-store.ts) | A reviewed non-metered class with matching authority can create zero USD rates. Receipts and uncertain outcomes have durable owners. | Keep plan units, actual usage, account observations and monetary evidence distinct. Preserve reservations and the original payer through recovery. |

### What the catalog actually contains

I verified the publisher's stable **epoch 1, sequence 4** exchange against
the three public roots that match the [embedded profile](../../apps/cli/src/engine/signed-catalog/catalog-profile.ts)
and the exported client validator. The decoded provider definitions matched
the [packaged setup data](../../apps/cli/src/engine/signed-catalog/setup-proposals.generated.ts)
by provider ID, including every model and route. There were **20 providers,
138 deployments, 355 evidence entries and zero signed price rows**.

| Counted by effective model route | Deployments | Consequence |
|---|---:|---|
| Chat Completions | 82 | OpenAI's native default remains Chat Completions even though its published model rows below use Responses. |
| Responses | 32 | 13 belong to OpenAI. Neither all 32 nor the 13 constitute plan inventory. |
| Messages | 17 | Eight belong to Anthropic. These describe protocol deployments. |
| Gemini | 7 | Each uses the API-key path. No per-user plan route is present. |

By wire authentication, 119 use bearer, 12 use `x-api-key` and seven use
`x-goog-api-key`. One provider declares credits and 19 omit a billing class.
None declares `plan`. There is no Copilot provider in this selection.
The count is by deployment, so a vendor's default route and the routes
selected by its published models can differ.

I also exercised the local schemas with in-memory controls.

| Input change | Observed result |
|---|---|
| Parse the packaged OpenAI definition, then add only the plan billing class | Both parse. The `responses` route identity stays identical. The definition content changes, so approval checks still matter. |
| Replace authentication mode with `oauth` or put an issuer in the auth object | Both rejected. |
| Supply an otherwise valid example binding policy with plan approval | Keychain source passes. Replacing only the source with `oauth` fails. |
| Change just a valid project selection's official deployment discriminator to `subscription` | Version 1 refuses it. This probes parsing, without proving that every older binary will refuse every new stored artifact. |

This rules out a configuration-only change. As a concrete example, a user
might select `openai/gpt-6.1-sol` through a future plan and have an API
key for the same host. Both requests could carry bearer authentication.
The payer, permission, available tools and allowed parameters differ. The
current `providerRouteIdentity` cannot encode those differences by changing
the billing label. Likewise, if Copilot serves a Claude model, the approved
recipient is GitHub under that connection. The model family cannot authorize
an Anthropic credential.

## Proposed architecture

Keep [Relavium's provider boundary](../reference/shared-core/llm-provider-seam.md)
and [local execution model](../decisions/0011-internal-llm-abstraction.md).
The account answers who authorized use and how usage is charged. It does
not introduce another execution mode.

```mermaid
flowchart TD
    Home["Home · Providers"] --> Methods["Installed methods and eligibility"]
    Methods -->|API key| Keys["Existing native or reviewed connection"]
    Methods -->|Plan| Grant["CLI sign-in and grant owner"]
    Methods -->|Local runtime| Runtime["Separate supervised runtime"]
    Grant <-->|Private credential set| Vault["OS keychain"]
    Grant -->|Opaque binding and revision| Local["Local selection and account evidence"]
    Catalog["Verified public facts and withdrawals"] --> Policy["Operation eligibility"]
    Local --> Policy
    Keys --> Policy
    Policy -->|Exact eligible occurrence| Model["Relavium model adapter"]
    Model --> Send["Host checks recipient, spend and grant"]
    Send -->|Request current credential| Grant
    Send -->|One admitted request| Provider["Provider model service"]
    Provider -->|Stream and usage| Receipt["Existing attempt and usage owners"]
    Runtime -->|Separate permission and usage evidence| Task["Delegated result"]
```

### Separate identity, entitlement and renewal

Use three independently changing records. These are design concepts for
future contracts, with proposed ownership and invalidation rules.

| Record | Owner and contents | What a change invalidates |
|---|---|---|
| Installed integration | Reviewed client code fixes provider product, permitted grant type, issuer, resource, client policy, callback, operation destinations, wire profile, supported callers and effective dates. | A change of issuer, audience, scope, protocol, payer or destination requires fresh qualification and review. An unsupported client advertises no working method. |
| Account connection | Private host state binds a random local ID to the verified subject and workspace or organization, effective grant, applicable policy, selected product and an authorization revision. Keep sensitive identity evidence in protected storage. | A different account, tenant, authority, entitlement loss or revoked connection fences new work, observations, queued turns, model choices and private continuation. Never identify an account by email, token hash or a shared provider slug. |
| Credential generation | The keychain holds a versioned secret set including any retained identity token, proof key and renewal data. A local reference selects a generation. | A successful renewal with proven continuity replaces the generation. It can preserve the authorization revision. A lost scope or uncertain continuity blocks further sends. |

Model inventory, quota and price observations have their own freshness.
An expired quota observation says only that the displayed balance is old.
A revoked grant forbids use. Neither should be inferred from the other.

**Resolution.** Preserve the authored provider/model pair and native
defaults. Keep the account connection in an explicit local selection under
[ADR-0210](../decisions/0210-bind-each-plan-entry-to-its-selected-deployment.md).
Use a distinct deployment variant for a plan and a code-owned product/route
identifier. For a service that hosts other vendors' models, allocate a
provider identity only after checking existing custom IDs, imports and
legacy history for collisions. Never silently adopt an operator registration.
Do not encode an account in a model ID, YAML, endpoint override or public
catalog row.

On export, explain that the workflow carries only the authored model
reference. A later run may resolve that pair to a separately billed API
connection. Require an explicit execution review for that transition in
the local export journey. Do not promise that another machine can detect
the original plan from portable YAML. The receiving operator's local
permissions and spending policy govern execution there.

A new local selection must bind the plan owner, plan revision, entry index,
expected pair, exact route, connection ID, authorization revision and tool
mode. Verify them before resolving the adapter. The engine receives a
provider with an opaque per-attempt binding. The host resolves the grant
inside its protected transport. Current `keyFor(provider)` and
`onAuthError(provider)` cannot distinguish two accounts on the same
provider. Avoid looking up a global current account from either hook. Reuse
the reviewed transport's practice of keeping credentials inside the host.
If the seam requires a new capability, specify it in Relavium types and
review it before adoption. No OAuth types, native imports or token payloads
enter `packages/core`.

The CLI owns the first implementation. A future desktop port would keep
the callback, vault and authenticated request in the native host under
[ADR-0018](../decisions/0018-desktop-execution-and-rust-egress.md). An extension
would need its own trusted host and callback review, particularly for
remote workspaces. Share the pure eligibility rules and safe view data.
Never transfer a CLI token to another surface on the strength of a
matching account label.

**Why this design.** Three simpler choices produce different errors.

| Alternative | What it would simplify | What fails |
|---|---|---|
| Store an OAuth access token in the existing API-key slot | Existing key forms and header injection | The original key can be overwritten. The resolver loses renewal, scopes and the identity of the payer. |
| Mint a provider slug per account or plan tier | Existing lookup by provider and model | A portable file can expose a private choice. A renamed plan, a second workspace or a collision with an imported slug changes its meaning. |
| Add a login endpoint and bearer template to catalog data | Remote onboarding without a CLI release | The publisher could direct an authorization exchange. A signed model update would acquire authority over secret destinations. |

**Example.** A session on account A receives half a reply. Another terminal
connects B and makes B the default for new chats. The original selection
stays on A. If A is revoked, stop its stream where possible, preserve the
incomplete attempt and hold any queued input. B receives no transcript.
An empty chat with B can start after its own admission. Continuing the old conversation with B
requires an explicit review of the recipient and history being resent.
Drop provider-specific continuation and previous reviewer intent first.
If the user instead renews A with the same authority, subsequent requests
may proceed after the normal checks. The unfinished request stays unfinished.

### Keep private facts out of the publisher

[ADR-0187](../decisions/0187-model-catalog-is-independently-published-and-verified.md)
and [ADR-0229](../decisions/0229-publish-signed-setup-metadata-on-request.md)
separate publication from activation. Apply the following order.

1. **First experiment.** Ship no catalog schema change. Use a private,
   disabled client fixture for each new product with independently reviewed
   model capabilities. The existing setup can supply display hints. Matching
   a slug cannot import a price, API-key grant, tool permission or service
   tier. Require explicit withdrawal coverage before public enablement.
2. **Account inventory.** Use the reviewed provider operation on connect
   or explicit refresh. Bind the result to the connection, grant revision,
   audience and product. Record coverage and age. A complete authoritative
   list can remove access. A positive-only list cannot prove omission.
   For an account picker requiring listed models, absence of positive
   evidence leaves the row unavailable. With no listing API, use a separately
   qualified plan allowlist only if the provider contract permits it.
3. **Merge.** Intersect installed support, approved route, current grant,
   provider-specific eligibility, exact model and tier, account restrictions,
   caller scope and spending policy. Preserve explicit negative capabilities
   and the tightest proven limits. Unknown features remain visible as such.
   A new account-only model stays unavailable until qualified. A malformed,
   partial, throttled or late page cannot replace the last complete batch.
   A previous account's list must never flash as selectable for its successor.
4. **Publication if justified.** Add only public product identifiers,
   documented model mappings, dated evidence, lifecycle and withdrawal
   scopes through a versioned extension. Keep client IDs, issuer settings,
   private account lists, quotas, scopes authorizing use, tokens, executable
   instructions and dynamic endpoints outside the publication. Coordinate
   the [runtime schema](../../packages/shared/src/signed-catalog.ts),
   [contract exporter](../../tools/model-catalog/export-contract.mjs),
   publisher normalization, comparison pins, browser, bundled setup and
   reader fixtures. Preserve the setup-only price exclusion.
5. **Withdrawal.** Apply authenticated stops to the governed provider,
   plan route or model even when the new object fails or an older generation
   is selected. Do not broaden a plan-only stop to independent API routes.
   A manual-update client cannot promise instantaneous revocation from a
   publisher. Enforce known expiry locally, suspend on clock uncertainty
   for time-limited programs and honor provider denials immediately. Plan an
   emergency client release for a compromised built-in integration.

Keep Home and the model picker fast. Read local state while moving between
rows. Fetch no account or catalog data on a keystroke. Coalesce explicit
checks on the same binding, cancel abandoned work and commit only against
the captured revision. Reuse [bounded discovery](../reference/shared-core/provider-and-model-resolution.md#account-discovery)
where compatible. Measure cold Home, first account list, redraw under a
slow provider, cancellation and concurrent renewal against the key path.

## Account security and recovery

Use the [native app guidance](https://www.rfc-editor.org/rfc/rfc8252.html),
[OAuth security best practice](https://www.rfc-editor.org/rfc/rfc9700.html)
and [OIDC validation rules](https://openid.net/specs/openid-connect-core-1_0.html)
for the profile approved by the provider. Prefer reviewed protocol
libraries and platform crypto. A new runtime dependency needs its own
decision and provenance review.

### Browser and device flows

- Only a deliberate local operator action can begin authorization. Show the
  recipient, data use, plan implications and requested access first. A project,
  a model, a pasted slash command in generated content, a resumed process or
  a headless caller cannot start sign-in.
- For a desktop-style public client use the system browser with authorization
  code and PKCE S256. Bind a temporary listener to the permitted literal
  loopback address before opening the browser. Restrict path, host, method,
  size and lifetime. Reject repeated parameters, unknown attempts, issuer
  mismatches, reused state and unexpected client changes. Validate state on
  denial too. A stray callback must not complete another attempt.
- Keep a fresh state, verifier, nonce and exact redirect per attempt. Verify
  signed identity with a trusted key source, allowed algorithms, issuer,
  audience, expiry, nonce and subject. Verify the actual returned grant and
  resource separately. An ID token is never an inference credential. A public
  CLI cannot protect a distributed client secret. If a provider insists on
  a confidential backend, stop that design for local mode and seek a suitable
  registration.
- Render a fixed, script-free callback page with no reflection, external
  assets, caching or referrer forwarding. Restrict the browser launch to a
  host-owned URL and safe OS opener. Avoid passing identity hints on a command
  line. Keep callback URLs out of normal terminal output, logs and reports.
  Never ask for pasted cookies, tokens, callback URLs or copied credential files.
- Use [device authorization](https://www.rfc-editor.org/rfc/rfc8628.html)
  only where approved. Display the trusted verification host and temporary
  user code in the active popup. Keep the device secret in the host. Honor
  interval, slowdown, refusal, cancellation and expiration. Stop polling on
  exit. Without a supported remote login mechanism, explain why an SSH session
  cannot complete the local callback. Never bind a public listener to make it work.

### Egress and custody

Treat authorization, token exchange, signing-key lookup, renewal, revocation,
inventory, quota and inference as separate operations. Each network client
needs fixed HTTPS destinations, method and path checks, bounded responses,
validated DNS and addresses, deadlines, cancellation and controlled errors.
Recheck the destination immediately before attachment. Refuse redirects on
credential-bearing calls. Never forward provider credentials to a catalog
mirror, enterprise hostname from free text, arbitrary SDK base URL or
discovery-supplied address. A regional endpoint requires a qualified mapping.
Limit a signing-key refresh on an unknown key ID to a trusted source.

Apply [keychain custody](../decisions/0006-os-keychain-for-api-keys.md) and
the [CLI keychain boundary](../../apps/cli/src/secrets/keychain.ts) to every
persisted secret. Use a disjoint namespace. A plan connection must never
fall back to a standard API-key environment variable. Verify the size and
atomic visibility of realistic multi-token records on each OS. If one item
cannot hold them, stage independently named generation items and publish
one reference after complete read-back. Do not invent encryption or use
plaintext files. Qualify the storage and locking mechanism independently
on macOS, Linux and Windows. Existing [platform limits](../reference/shared-core/provider-and-model-resolution.md#binding-identity-and-credential-selection)
for reviewed routes prevent assuming cross-platform parity.

Keep secrets, stable upstream identifiers and authorization transcripts out
of history, SQLite write-ahead logs, model context, configuration, MCP environments,
subprocess arguments, crash reports, support exports and frontend events.
Validate and scrub provider labels before terminal rendering. Normalize
failures to a small vocabulary at the source. Test encoded values and
errors echoing headers or URLs. The [diagnostic backstop](../reference/shared-core/diagnostic-secret-backstop.md)
recognizes a finite set of shapes. Opaque OAuth values may have none of
them. The [diagnostics proposal](diagnose-mode-2026-12-16.md)
should see a category, operation, stage and outcome only.

### Renewal, races and removal

```mermaid
stateDiagram-v2
    [*] --> Pending: Operator chooses sign-in
    Pending --> Disconnected: Cancel or expiry
    Pending --> Limited: Identity only
    Pending --> Connected: Verified grant published
    Limited --> Pending: Explicit consent
    Connected --> Renewing: Renewal due
    Renewing --> Connected: Same authority and complete new generation
    Renewing --> Held: Ambiguous rotation or changed identity
    Connected --> Held: Revoked or policy changed
    Held --> Pending: Reconnect and review
    Connected --> Disconnected: Withdraw locally
    Renewing --> Disconnected: Withdraw locally
    Limited --> Disconnected: Remove
    Disconnected --> Pending: New user action
```

Connected means a grant exists. Model availability, remaining allowance
and spending permission still require their own checks.

1. Serialize renewal for the actual keychain owner and connection across
   processes and homes. Coalesce callers in one process. Re-read the active
   generation, grant revision, expiry and disconnect marker after acquiring
   the claim. Never hold a SQLite transaction across network I/O.
2. Record a durable, secret-free pending intent before a rotating exchange.
   Renew only for the approved resource. Where required, bind renewal to
   the provider's [proof-of-possession profile](https://www.rfc-editor.org/rfc/rfc9449.html).
   Bound nonce and clock correction to a documented challenge. Never weaken
   validation to recover from a lost proof key.
3. Stage the complete successor in the keychain, verify it, then compare
   and replace the expected generation under the current grant. Discard
   a late result if logout, replacement or cancellation won. Retire and
   collect old entries only after publication. A competing caller that
   finds a fresh generation uses it without another token request.
4. A proven pre-send failure can leave the previous usable generation intact.
   If a rotating exchange may have succeeded but its reply or durable write
   was lost, recover a verifiably complete staged successor or require
   reauthorization. Replaying the previous token can invalidate a token
   family. A confirmed terminal rejection stops use. Do not erase a good
   grant merely because a network is down.
5. Disconnect first fences new sends and queued work across processes.
   Attempt [remote revocation](https://www.rfc-editor.org/rfc/rfc7009.html)
   when supported, with a bounded deadline and the exact grant. Clean up
   local secrets and report remote confirmation and pending local cleanup
   independently. A failed deletion must leave an unusable record pending
   cleanup. Preserve account-independent accounting evidence. For an external
   runtime, disconnect the local association and direct the user to its own
   sign-out controls without deleting credentials used by other programs.

A rejected or late acquisition cannot resurrect a disconnected account.
A request already sent may have consumed allowance. Cancellation and
revocation cannot undo that fact.

## Dispatch, usage and failure handling

Follow [route-scoped spending](../decisions/0188-model-spend-uses-the-approved-route-and-records-its-basis.md)
and [one outcome per send](../decisions/0211-send-once-and-recover-by-operation-outcome.md).
Preserve the separate questions of whether a request ran, what it consumed
and who paid. The UI can show “Plan · 1,240 input tokens · charge unverified”
when those are the only supported facts.

| Evidence available | Admission and recording proposal |
|---|---|
| Confirmed included usage with no possible overage | Require independently scoped non-metered approval before applying a zero incremental rate. Keep token counters, missing fields and allowance usage visible. A subscription fee is outside per-request accounting. |
| Optional paid overflow or charge path unknown | Show the provider's possible credit use before connection. A local “included only” choice requires enforceable evidence. Otherwise refuse that promise. Ask whether [ADR-0208](../decisions/0208-provider-account-limits-govern-uncapped-byok.md) should extend to approved uncapped plan use. Preserve unknown charges even for a successful reply. |
| Metered credits | Require exact service, billing entity, unit, scale and qualified meters for a credit ceiling. Reserve against that account across concurrent calls. Keep credits out of USD totals. A displayed balance or quota change cannot settle a call. |
| Financial cap or strict pricing policy | Refuse generation before egress when a compatible worst-case reservation cannot be proved. Include every eligible physical request. A local stream limit, historical average, account label or API list price cannot supply that proof. |
| Usage incomplete after a send | Persist the measured portion and unknown remainder. Keep unresolved exposure when the outcome is uncertain. Retain the accounting identity through restart, disconnection and catalog changes. |

The [fallback chain](../../packages/llm/src/fallback-chain.ts) has an optional
one-time authentication recovery path. It checks the failure, binding,
credential and usage, excludes custom endpoints and can grant a bonus attempt.
It does not provide a complete plan renewal lifecycle. In particular, a
provider-wide callback could refresh B after A failed. Renew proactively
against A. Initially stop after any dispatched auth failure. Allow one
re-admitted attempt later only when the approved protocol proves no
execution, the same authority is still live and the original caller permits
another attempt. Disable SDK retries and implicit provider switches.

| Result | Action in the proposed CLI |
|---|---|
| Signed in, inference scope missing | Show “Plan access was not granted”. Offer explicit consent or leave the account inactive. Never issue a probe. |
| Expired token, explicit revocation or changed organization | Distinguish renewal from new authorization. Stop on a terminal rejection. A 403 can indicate a plan, policy or model restriction. Repeated login cannot resolve all three. |
| Account list empty, partial or inaccessible | Distinguish a complete empty result from a failed read. Keep the last good view with its age, mark stale permission unavailable where positive evidence is required and offer refresh. |
| Short throttle | Respect a trustworthy wait hint. Retry only under the operation's safe-repeat policy and remaining deadline. |
| App limit, monthly allowance or credits exhausted | Stop the affected scope. Show a provider-reported reset when available. Offer account management or a new, explicitly selected connection. Never rotate accounts or spend an API key. |
| Service temporarily cannot confirm eligibility | Preserve the credential. Bound retries for a safe read. Keep a potentially dispatched generation unresolved. |
| Unsupported parameter or tool | Explain the limitation and disable the incompatible action. Preserve the user's requested cap or permission. Do not remove it and retry. |
| Failure in SSE, EOF, timeout or interrupt after dispatch | Keep partial content and receipts. Suppress automatic repetition, fallback, outer retry and queue release. A user can deliberately start new work after seeing the uncertain outcome. |

For example, OpenAI's [error guide](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)
distinguishes `subscription_sharing_usage_limit_exceeded` from
`subscription_sharing_usage_unavailable`. Map documented codes in the
adapter before generic HTTP retry classification. A limit may apply to just
one app. A temporary failure may arrive after streaming begins. In neither
case does a status code alone establish whether a charge occurred.

### Which callers can use the connection

| Caller | Initial position | Evidence required to expand |
|---|---|---|
| Foreground chat | First candidate, text only, explicitly selected for the session | Approved wire profile, bounded input and output policy, usage receipt, cancellation and no hidden sends |
| Tool continuation | Disabled until separately tested | Relavium tool ownership, exact argument and result mapping, unchanged connection, fresh admission per round, compatible private reasoning replay |
| Summary, title, draft, sample and paid test | Disabled by default | Separate scope and limits per operation. A paid check needs a disclosed generation and diagnostic receipt. Never hide it in sign-in or model listing. |
| Auto reviewer | Unavailable until its bounds and isolation can be proven | Exact live connection, one attempt, output limit, separate usage and safe return to the operator under [ADR-0230](../decisions/0230-bind-the-reviewer-to-the-selected-chat-connection.md) |
| Workers and nested delegation | No inherited plan use in the initial profile | Provider permission, explicit user scope, exact root match, concurrency and [root-owned receipts](../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md). Preserve [today's reviewed-route rules](../decisions/0228-keep-interactive-model-support-on-the-chat-deployment.md) for existing connections. |
| One-shot, workflow, inline run, retry, resume and CI | No silent selection or sign-in | Caller-specific authorization, durable identity, replay protection and express background permission where applicable. A resume may open history without sending. A shared trigger cannot borrow a personal plan. |
| Search, MCP, media, cloud and managed services | Outside this profile | Independent product, credentials and authority. A model plan never authorizes another recipient. |

This narrow first profile is a recommendation. Keep worker choice, recorded
token budgets and diagnostics aligned with the [MVP-12 proposals](../roadmap/phases/mvp-12.md).
A local token counter cannot predict a provider's weekly allowance.

### Separate supervision for a provider runtime

A runtime experiment should begin with a synthetic, empty work directory
and no repository, network tools, plugins, hooks, inherited configuration,
ambient credentials or approvals. Verify the binary's provenance, exact
version, update behavior, executable path, settings and data directories.
Use a private local channel. Bound messages, stderr, process lifetime and
descendant cleanup. Deny tool requests by default. Confirm that disabling
tools actually suppresses file, shell, MCP and background actions. Require
the provider runtime to expose its actual model, account continuity, data
retention, retries and usage well enough for the promises on screen.

A permission callback cannot by itself enforce Relavium's pre-send ledger.
If the runtime can make invisible calls, execute unreviewed tools, retain
unexpected history or change credentials, keep it outside the normal
model picker and capped runs. If a separate delegated experience cannot
meet its own disclosed boundaries, leave it unavailable. Never label a
whole multi-call task as one verified model invocation.

## Connection experience

Use **Home → Providers** as the single owner. Add `/connect` as a proposed
Home alias that enters the method picker, preserving `/providers` for
management. Keep the chat pointer to Home under the existing
[command registry](../../apps/cli/src/commands/repl-commands.ts). A change in
chat availability would need its own surface decision. First run should
ask for a usable connection. Keep [model selection](../../apps/cli/src/popups/models-session.ts)
separate from account approval.

1. **Choose a provider and method.** Keep API key, eligible plan and
   local runtime visibly distinct. When a method is unavailable, name the
   reason and the action that could change it. No browser opens on focus.
2. **Review the recipient.** Name the service, workspace if known, operations,
   context that may leave the device, possible credits, applicable terms and
   how to disconnect. Leave background work off. Explain when a runtime can
   do more than return text.
3. **Sign in.** Show the provider domain, remaining time and cancellation.
   The host owns the browser and callback. Esc returns to the previous step
   without connecting a late callback. Restore the draft and current selection
   if authorization fails.
4. **Confirm the result.** Show a scrubbed local account label and separate
   outcomes for sign-in, plan access and model availability. If an account
   differs from the one being repaired, offer a fresh connection. Never
   overwrite the existing account implicitly.
5. **Choose a model.** Show the payer beside duplicate model names, constraints,
   listing age and incomplete cost where relevant. Default to “Use for this
   chat”. Saving a new default or changing a current session requires a
   distinct action. Do not silently enter a text-only chat when the selected
   agent requires tools.
6. **Manage.** Offer inspect, refresh models, view limits, reconnect, stop
   using locally and disconnect with revocation status. Keep account actions
   independent of deleting a transcript or removing an API key.

Example proposed copy after a provider stops a stream at an application limit.

```text
OpenAI · ChatGPT plan · Personal
This app reached its usage limit. Reset time unavailable.
The reply stopped. Some usage may have counted.
Your API key has not been used.

Review plan usage       Choose another connection       Back
```

For the scripting surface, consider explicit interactive
`relavium provider login` and `relavium provider logout` actions with
the same host owner. Both commands would be new.
Read-only status should work offline. Machine output may report the method,
readiness, reason and next action. Exclude account IDs, URLs containing
state, codes, keychain handles and raw errors. A noninteractive run needing
new consent exits with a classified repair path. No automatic browser,
plaintext token argument, new command for each vendor or hidden test call.

## Delivery and verification

### Proposed order

| Stage | Work and owner | Exit criterion |
|---|---|---|
| 0 · Eligibility | Product and provider relations confirm allowed client type, billing, data handling, integrations and distribution. Engineering records dated evidence. | A written decision per provider, including a refusal or expiry. For ChatGPT resolve free access and Go coverage explicitly. No other provider is blocked by a refusal. |
| 1 · Offline model | Shared types, DB and CLI implement synthetic grant state, a versioned selection reader, fake issuer and transport, and disabled Home states. | A plan, a key and another workspace can coexist on one provider/model without a send to the wrong account. Existing selections and totals are unchanged. |
| 2 · Local custody | CLI and DB qualify the browser or device flow, keychain, cross-process claims, cleanup, egress and diagnostics. | Complete sign-in, change, revoke, crash and restart tests on every enabled platform. No deployment activated by a catalog entry. |
| 3 · First direct profile | LLM and CLI implement an approved account list, route-specific serialization and foreground streaming. Start with OpenAI if admitted. | A deliberate real-account check verifies the advertised tiers, disabled states, usage and cancellation. No generation during discovery. No partial success classified as complete. |
| 4 · Tools and callers | Qualify tool rounds, summaries, reviewer, delegation and automation independently in that order where feasible. | Each enabled operation has compatible limits, explicit authority, complete recovery tests and a documented billable path. Others remain visibly unavailable. |
| 5 · Wider distribution | Coordinate public metadata only where needed. Update the CLI references, English and Turkish manuals, privacy notice, incident runbook and downgrade guidance. | Old and new clients pass publication, withdrawal, history and rollback fixtures. A release can disable one plan without breaking existing keys. |

Run the supervised Copilot investigation independently of stage 3. Do not
hold a direct-model release for an unrelated runtime. Introduce no
dependency or new service on the strength of this report. Capture decisions
on local grant identity and custody, protocol and spend semantics, any
runtime boundary and any publisher extension before their respective
implementation. Apply the [D64 acceptance tier](../roadmap/current.md) and
a separate [security review](../standards/security-review.md) to changes
affecting secrets, authorization, network, terminal or recovery behavior.

**Migration and rollback.** Add readers first. Existing key and local
connections keep their destinations and authorization. Require deliberate
opt-in for a new connection. Before enabling writes, demonstrate refusal
by older clients at the actual session, default and plan entry points.
A schema rejection in isolation cannot prevent an old writer from replacing
a new selection. Guard writes in storage, use revision checks and preserve
retained attempt records. A new client reading an unsupported selection
must keep the transcript readable and offer a compatible client or an
explicit new selection. On rollback, stop fresh use, leave pending attempts
recoverable and keep disconnect available. Never project a removed plan
back onto the old API-key pair. Follow the [reader and writer transition](../roadmap/phases/mvp-9/provider-model-execution.md#reader-and-writer-transition).

### Release tests that can falsify the design

| Exercise | Required observation |
|---|---|
| Same model, API key plus accounts A and B, repeated plan entries, changed default during DNS | Only the selected account can receive bytes. A changed grant prevents the send. A bare lookup or YAML import cannot select a private connection. |
| Forged callback host, wrong state, repeated code, wrong nonce, issuer, audience or client, expired token, identity-only success | No usable plan grant. Valid control succeeds once. A stale popup cannot publish. |
| Two CLIs renew together, disconnect during renewal, crash before and after token replacement, locked or full keychain | At most one live renewal per generation. No old-token replay after ambiguous rotation, no revived connection, no substitution from environment. |
| New endpoint, DNS change, leaked redirect, catalog mirror, malicious labels and captured diagnostics | The wrong destination receives no credential. Canary values stay out of DB, WAL, stdout, stderr, UI history, child environments and exports. |
| Complete empty list, partial pagination, stale response after account switch, denied tool later omitted, hidden tier | Preserve correct coverage and exclusions. No cross-account list, capability widening or selection from partial evidence. |
| Same request with and without a required cap, HTTP success followed by SSE failure, cancellation after first delta | Incompatible cap refused before send. Exactly one recorded send when dispatched, no replay and no tool execution from incomplete arguments. |
| Credit overflow enabled, weekly limit, transient throttle, missing usage, mixed USD and credits, parallel workers | Distinct messages, exact unit accounting and no fabricated zero. Reservations survive restart. A strict incompatible budget blocks egress. |
| Provider stop after preview, signed withdrawal with rejected object, expired pilot offline, downgraded or stale writer | Every new affected send stops. Unrelated API-key routes remain usable. Disconnect and historic receipts survive. |
| Runtime has a different logged-in user, inherited tool, hidden request or detached child | Fail qualification unless the declared boundary still holds. No runtime call becomes a normal model receipt by assumption. |

Use hermetic fixtures and disposable stores first. For live qualification,
use authorized test accounts, synthetic text, controlled cost and no
repository context. Record client and runtime versions, region, plan,
workspace policy, consent variation, model, outcome and sanitized evidence.
Repeat on a change to terms, registration, wire behavior, runtime or model
availability. Recheck Google's pilot before 2027-01-09.

### Evidence collected for this analysis

Relavium source at `a6393fa48` and `45530d22f` is identical for the
paths under test. The separate publisher checkout was `923705688`.
The local checks ran with Node 22.23.1 and pnpm 9.12.3. The contract export
matched all three pinned digests. The publisher's offline verifier accepted
`releases/stable/1-4/offline.json` using the exported contract, stable roots
and client version argument `0.1.1`. The manifest digest was
`f1b996f3379c125d90ee71d90777d305475aec1bbf7e53e099b1579de0c26c9b`.
This verifies the local exchange. It says nothing about the capabilities
of a separately installed CLI.

To reproduce the inventory, compare the verified, decompressed providers
with the parsed packaged setup by ID. For each model resolve its named
route or the provider default, then group by protocol and authentication
mode. Count model rows before deduplicating any labels. Compare prices and
evidence separately. See the [manual setup record](../roadmap/phases/mvp-9/implementation-log.md#manual-setup-14-2026-12-16)
and [catalog operations](../runbooks/operate-the-model-catalog.md).

**Existing baseline passed 269 tests across 11 files.** These commands
cover the behavior being extended.

```bash
pnpm check:catalog-contract
pnpm --dir packages/shared exec vitest run src/provider-definition.test.ts
pnpm --dir packages/llm exec vitest run \
  src/adapters/openai-responses.test.ts src/model-operation.test.ts
pnpm --dir packages/db exec vitest run \
  src/provider-key-store.test.ts src/route-spend-store.test.ts \
  src/provider-observation-store.test.ts
pnpm --dir apps/cli exec vitest run \
  src/engine/signed-catalog/setup-proposals.test.ts \
  src/engine/signed-catalog/catalog-install.test.ts \
  src/engine/official-responses-pilot.test.ts \
  src/chat/session-model-plan.test.ts src/chat/catalog-reviewer.test.ts
```

The proposed subscription flows remain unimplemented and untested. No
personal login, token acquisition, live model call, provider application,
terms acceptance or catalog publication occurred. Public documentation
and a working third-party implementation cannot establish Relavium's own
approval, actual account eligibility or per-request charges.
