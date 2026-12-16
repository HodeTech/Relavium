# MVP-7 — Web search, page reading and network MCP in chat

> **2026-12-15 · Implementation complete on `main` through [PR #107](mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15). Production qualification remains open.** [Try it](mvp-7/qualification.md#try-the-standard-build) · [Production evidence](mvp-7/results.md) · [Implementation log](mvp-7/implementation-log.md)

[ADR-0224](../../decisions/0224-review-built-in-web-requests-at-use.md)
amends the earlier setup journeys. Built-in interactive chat offers public
page reads and account-free search on demand. Existing withdrawals,
restricted lists, selected accounts and registered tool choices retain
their scope. The [live adapter checks](mvp-7/results.md#live-adapter-checks)
found a display problem in the account-free route and a retrieval
shortfall in the personal account route. See the [remaining gates](mvp-7/results.md#what-remains-to-qualify)
before production use.

A developer asks, “Does the current migration guide still recommend this option?”
In Ask they see the **query** before it leaves. In every mode they can
tell a **search hit** from a **page
Relavium read**, and inspect the source of the answer without leaving the
[agent session](../../glossary.md#core-concepts). If the guide needs a team
documentation server, they can attach just its lookup tool. They can decline
the next request, keep working locally and take the permission back.

That journey is the phase's demonstration. Repeat it with a rejected request,
a stale connection and a second terminal withdrawing access. A clean install makes no Web request on startup. A page read never widens the global HTTP list.

## Selected search experience

[ADR-0215](../../decisions/0215-offer-account-free-search-through-one-selected-route.md) selects **Search the web**
as one project choice. Under [ADR-0224](../../decisions/0224-review-built-in-web-requests-at-use.md),
**Without an account** uses the fixed Exa MCP endpoint on demand without
server registration. An existing guided attachment keeps its own permissions.
Use **With my search key** only by explicit selection through the Exa
Search API. Keep **Read a page** independent. Key detection, quota exhaustion and model changes never select a paid account.

In Ask a person reviews one phrase. The host shows who receives it and what
can cost money. A server excerpt, a structured search hit and a page read
have different labels. Every mode preserves those distinctions. The
[implementation guide](mvp-7/search.md) takes the same request through
both hosts, including cancellation and repair.

### Auto during research

[ADR-0216](../../decisions/0216-run-enabled-web-and-mcp-tools-without-auto-prompts.md)
applies the existing Auto behavior to the entire task. With access in
place, **search, read permitted pages and call selected MCP tools without
a single approval card** for routine requests. Sensitive built-in research still asks. Show progress and sources in the transcript.
A blocked operation reports the gap without waiting for an answer. Continue
with the evidence available when safe. There is no permission renewal on
a new chat, a return to Auto or a sixth search across turns.

Read the [policy comparison and local check](../../analysis/auto-network-approvals-2026-12-13.md),
[operator journey](mvp-7/experience.md#4-auto-without-interruptions)
and [interruption test](mvp-7/qualification.md#auto-interruption-test).
The interaction decision alone permits no network activation.

### Account-free backups remain unqualified

**2026-12-14.** The [follow-up assessment](../../analysis/account-free-search-2026-12-14.md) could not qualify two independent account-free backups. [MVP-12 unit 7B](mvp-12/search-continuity.md) records the current UX, future ordered cases and reopening conditions. Retain ADR-0215 and require separate activation evidence even for Exa.

### Option under review

The [ordered backup proposal](mvp-7/search-routing.md) explores an
optional second account-free service after a confirmed limit, alongside
personal keys and an operator-managed search server. The [follow-up
pilot](../../analysis/search-provider-routing-2026-12-13.md) identifies
Firecrawl as the second candidate. The accepted single-provider choice
remains in force pending a superseding decision. No automatic switching
is authorized by this plan.

## Where to start

| Question | Read |
|---|---|
| What holds today, and why are the existing tools insufficient? | [Evidence and alternatives](mvp-7/baseline.md) |
| Can I search without a paid account? | [Service options, costs and a bilingual lookup trial](../../analysis/web-search-2026-12-13.md) |
| What does the operator see, decide and recover? | [Journeys and terminal sketches](mvp-7/experience.md) |
| How do search, page reads and changing grants fit the engine? | [Web execution](mvp-7/web-execution.md) |
| Which part of MVP-9 must land here? | [Network MCP and unattended permission](mvp-7/network-mcp.md) |
| What must be demonstrated before activation and handover? | [Qualification, performance and rollback](mvp-7/qualification.md) |

## Position in the roadmap

The [initial baseline](mvp-7/baseline.md) was `development` at `9709036f2`.
The search review covers code through `248b4355f` and the
[MVP-9 qualification record](mvp-9/qualification-2026-12-13.md) at
`398bb1ffd` on [PR #106](https://github.com/HodeTech/Relavium/pull/106).
The later [Auto check](../../analysis/auto-network-approvals-2026-12-13.md#local-check-at-3df14a3e8)
exercises policy at `3df14a3e8` and `53bf76f8e`.
Provider management and local MCP moved ahead of Web. The
[product sequence](../current.md#next-work--the-cli-mvp) still requires
network qualification before MVP-9 completion. [MVP-12](mvp-12.md) follows that handover and precedes MVP-10 release work.
[PR #106 merged](mvp-9/implementation-log.md#pr-106-merge-checkpoint-2026-12-13)
on 2026-12-13. The [unit 0](#delivery-order) baseline was `7d0c44f0e` and its
equivalent `development` tree at `b9cd41a5f`. ADR-0215 and ADR-0216 were Accepted at the merge.
No Web capability was enabled by PR #106.

| Existing obligation | MVP-7 deliverable | Limit |
|---|---|---|
| [G30, rows 13a–13c](phase-2.5.5-hardening-and-remediation.md#proposed-implementation-increments) and the [D65 order change](phase-2.5.5-hardening-and-remediation.md#mvp-priority-reset--2026-11-04) | Implement the accepted [ADR-0112](../../decisions/0112-chat-network-grants-and-onboarding-state-are-operator-owned.md) policy. Prove a permitted authored chat can reach approval and dispatch. | Recut 13c around the present Home. Leave decomposition steps 12 and 14 paused. G30 alone grants the default agent nothing. |
| [2.6.M](phase-2.6-conversational-authoring.md#26m--the-first-class-toolbelt-breadth--rendering), including the search-provider part of 2.6.I | Activate `web_search` in Home chat and standalone chat. Read a page through `http_request`. Ship setup, previews, source inspection, permissions and recovery. | Keep the workflow preflight. A result URL, a provider key and a permission to read a page are three different things. |
| [MVP-A14 and MVP-A21](phase-2.6-conversational-authoring.md#cli-mvp-additions--2026-11-04), D62 and [D90](../current.md#wave-gating-decisions) | Offer host-owned research on demand and keep Off and earlier restrictions effective. Deliver **network attachment, invocation, separate Auto permission and withdrawal** for the built-in agent under [ADR-0193 §5](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md#5-d90-network-activation-gate). | The existing stdio path remains independent. ADR-0224 enables supported profiles for interactive development validation. Saving an attachment and allowing its Auto use are separate decisions. Production qualification remains open. |
| [Home management](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) and [MVP-9 V6/V7](mvp-9.md#decisions-and-release-gates) | Extend the one `/permissions` popup with Web and effective outbound permissions. Reuse `/providers`, `/mcp` and the first run. Return integrated MCP evidence to MVP-9. | Catalog production trust, operating trial, platform qualification and release each retain their owner. |

## Decisions and remaining qualification

[ADR-0217](../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md) resolves D90 and D49.
The [implementation log](mvp-7/implementation-log.md) tracks the evidence.
Service rights, the HTML dependency and each activation remain separate.

| Review topic | Recommended ruling and reason | Blocks |
|---|---|---|
| D90 and the built-in grant | Apply ADR-0224 to public reads and account-free search in built-in chat. Permit revocable Web selections for the current project on this machine. Keep the existing operator and project scopes for MCP. Show Auto effects when enabling Web. Retain a separate setup decision for network MCP. Require a new Auto risk version. | First usable Web path, network MCP, risk copy and session compatibility |
| Consent and data handling | Add a bounded local inspection view of what will leave. Keep the public preview restricted. Require one decision per eligible call in Ask and Accept Edits and exclude these calls from tool-wide approval reuse. Protect tool events, saved history and output spill. | First positive G30 request, every new approval and result surface |
| Search activation | Retain the [selected routes](#selected-search-experience). Review the MCP projection and [typed POST and charge handling](mvp-7/web-execution.md#search-dispatch). Verify retention, service terms and quality per profile. | D90 and the respective route evidence. Success on one path cannot qualify the other. |
| Page reading | Narrow the built-in use of `http_request` to a credential-free GET. Keep the authored HTTP contract separate. Evaluate a streaming HTML parser behind the CLI boundary under the [dependency rule](../../standards/architectural-principles.md#9-build-in-house-minimize-third-party-dependencies). | Built-in page grant and HTML quality gate |
| D49 and target scope | Give no network command a default exemption. Record the [trade-off](mvp-7/baseline.md#ways-to-reach-the-web) in 2.6.M. Keep the general filesystem approval-cache redesign in its [existing follow-up](../deferred-tasks.md). | Default grant sign-off and 2.6.M disposition |
| Remote MCP | Enact the conditional ADR-0193 floor with exact tool selection, project precedence, independent Auto withdrawal and native admission for each supported transport. | MVP-A21 network portion and MVP-9 product handover |

<a id="proposed-mode-matrix"></a>

<a id="mode-matrix-after-qualification"></a>

### Interactive modes in the standard development build

Apply after the agent grant, surface, route, current authority and model tool
support all agree. A hidden capability also refuses a stale call. “Once” means
the exact inspected request, including its destination and data.

| Interactive request | Ask | Accept Edits | Plan | Auto with current risk acceptance |
|---|---|---|---|---|
| Built-in `web_search`, public or selected paid account | Once | Once | Once | Routine phrases run, sensitive phrases ask |
| Authored `web_search` grant | Once | Once | Hidden | Selected keyed route and binding only. Sensitive phrases ask |
| Built-in public page GET | Once | Once | Once | Routine reads run, sensitive links ask |
| Explicitly authored `http_request`, including GET | Once with full review | Once with full review | Hidden | Hidden |
| Registered network MCP, including an existing guided attachment | Once | Once | Hidden | Run without a card for the exact subset approved for Auto during setup |
| Existing stdio, authored MCP and ambient OS grants | Preserve current policy | Preserve current policy | Preserve current restrictions | Run granted tools without a card. Preserve independent setup and spawn consent |

- Interactive Auto requires version 6. A local check can require a
  private card for a specific request. Unavailable tools and stale
  calls stay blocked. A reviewer or project file grants no authority.
- Keep separate Auto approval for registered network tools. Show model
  recipients, possible charges and queued use at the point of decision.
- Plain, JSON, `agent run`, fixture replay and `chat -p` get no new Web or
  built-in network MCP authority. ADR-0217 records the Web exception to
  [one-shot Auto](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md#5-auto-without-a-person).
  Keep the existing no-MCP rule for `chat -p` and preserve other authorized automation.
- ADR-0217 narrows Auto for newly usable authored HTTP. Previously
  authorized authored MCP behavior remains unchanged.

### Activation sequence

The [standard build](mvp-7/qualification.md#try-the-standard-build)
uses [Auto version 6](../../../packages/shared/src/auto-mode.ts). An older
acceptance starts in Ask. [Web limits](../../reference/cli/settings.md#web-limits)
are opt-in. This includes personal Exa accounts selected before
[ADR-0226](../../decisions/0226-make-web-turn-limits-optional.md).
Preserve project choices, account selection and separate network MCP
grants. Raise the version again before any further expansion of unattended
capability and update all entry points together.

[Production qualification](mvp-7/results.md#activation-and-handover)
remains separate for G30, search, page reads and each network MCP
profile. A disabled path must fail at both offer and dispatch.

## Delivery order

```mermaid
flowchart TD
    A["0  Decisions and baseline"] --> B["1  Common policy and review"]
    B --> C["2  G30 in standalone and Home"]
    B --> D["3a  Search selection and review"]
    D --> K["3b  Keyed search"]
    B --> E["5a  Network MCP under D90"]
    D --> M["5b  Account-free search"]
    E --> M
    C --> F["4  Page reading and source inspection"]
    D --> F
    K --> G["6  Integrated journeys and qualification"]
    C --> G
    F --> G
    M --> G
    G --> H["MVP-9 evidence and handover"]
    H --> I["MVP-12 user journeys before MVP-10"]
```

The arrows describe technical dependencies. Start 3a and 5a together to
exercise the account-free journey first with controlled services. The
keyed route can qualify independently. An API-only build cannot claim
completion of the first-use journey.

Serialize edits to the session host, popup router, tool advertisement
and permissions UI. Give each change
a package scope and its own reviewable evidence. Implement the common
policy before any positive dispatch. Use controlled fixtures while individual
paths remain disabled. Activate only the paths covered by accepted decisions
and passing [qualification gates](mvp-7/qualification.md).

| Unit | Work and dependencies | Acceptance before moving on |
|---|---|---|
| 0 · Prepare | Recheck the integrated base, record ADRs and D90, confirm provider terms, exercise the parser and terminal sketches with synthetic data. | D49 disposition, review owners, prior behavior, supported profiles, limits and stop conditions recorded. No capability enabled. |
| 1 · Shared foundation | In `@relavium/shared` and `@relavium/core`, land 13a, restricted grants, disclosure boundaries, per-turn filtering and dispatch controls. Follow with host review and management primitives, Auto text and custody. | Target survives awaits unchanged. Prior risk acceptance gives no new power. Full review and refusal work with every producer, without connecting. |
| 2 · G30 | Land 13b then 13c as separate increments with real entry points, global policy editor, refresh, conflict and restart handling. | An authored request succeeds after approval. Concurrent or failed replacement never restores a domain. Default Home still has no grant. |
| 3a · Search experience | Build shared selection, review, limits and evidence with offline fixtures. | Both hosts offer at most one guided route. A deliberate switch and interrupted setup preserve the correct scope. |
| 3b · Keyed search | Add the typed adapter, masked setup and explicit test. Wire both hosts and a TTY opt-in. | One reviewed query reaches the configured destination. No result triggers another request. Prove user recovery from a missing key, quota and empty response. |
| 4 · Read and compare | Add the narrowed GET projection, bounded extraction, source trail, citation guidance and recovery for a domain saved for next launch. | Compare two documents from one session. Show which was read, which was only found and where the answer lacks support. |
| 5a · Network MCP | Land authority, management and withdrawal before connection and invocation. Reuse MVP-9 registration and custody. | Pass [the integrated MCP journey](mvp-7/network-mcp.md#one-acceptance-journey) including mixed servers, stale calls and two-process withdrawal. |
| 5b · First lookup | Combine the unit 3a selection with the exact guided attachment in 5a. | Demonstrate one phrase, a server excerpt, withdrawal, a rate limit and a working local chat with no search account, payment or fallback. |
| 6 · Close | Run the combined matrix, participant protocol, performance trials, rollback rehearsal and package checks. Update each [canonical home](mvp-7/qualification.md#publication-of-evidence). | Every exit criterion has evidence on the integrated revision or an explicit outstanding disposition. Keep unqualified paths closed. |

### Package responsibilities

| Boundary | Responsibility |
|---|---|
| `@relavium/shared` | Strict schemas, pure domain comparison and shared risk version. No platform access. |
| `@relavium/core` | One registry and session path for immutable admission, tool filtering, result bounds and untrusted data. Zero platform-specific imports. |
| `@relavium/db` | Existing validated network primitive and private storage guarantees. Review new persistent decisions and migrations here before host use. |
| `@relavium/mcp` | Connection lifecycle, discovery and admission through the fenced SDK. No SDK type crosses into the engine. |
| `apps/cli` | Operator authority, OS keychain, search translation, extraction, consent and all terminal entry points. Use the same operations in Home and standalone chat. |
| `@relavium/llm` | Verify compatibility with tool projection and budget accounting. Keep the provider seam and vendor adapters unchanged. |

## Scope boundaries and exit

No new browser, crawler, shell exemption, LLM-native search, implicit URL
preview, arbitrary credential forwarding or general proxy. No workflow Web
activation, additional delegation rights, changes to YAML, cloud service,
model catalog publication or npm release. A user can still invoke an independently
authorized command or use an authored server. “Web off” must never imply
complete network isolation.

- [x] Deliver the interactive implementation, integrated tests and review
  corrections in [PR #107](mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15).
  The remaining unchecked items below govern production qualification.
- [x] Controlled Ask and Auto turns can use [existing results](mvp-7/results.md#standard-build-validation)
  even if the model asks for more searches than the turn allows.
- [ ] The [G30](mvp-7/web-execution.md#g30-and-the-invocation-lifetime),
  search, page and network MCP obligations each pass through normal entry points.
- [x] In the [controlled matrix](mvp-7/results.md#combined-auto-exercise), the [mixed Auto task](mvp-7/qualification.md#auto-interruption-test)
  produces all four expected sends and an answer with zero approval
  prompts. A disabled capability never opens a permissions dialogue.
- [ ] The operator can explain and change what the next turn may send. A
  deferred, denied, interrupted or unknown outcome stays distinguishable.
- [ ] Source quality, usability, performance, platform, privacy and independent
  review evidence meet the [exit checklist](mvp-7/qualification.md#exit-checklist).
- [x] The maintainer can inspect the [network-policy ruling, remaining
  restrictions and MVP-9 handover](mvp-7/results.md#activation-and-handover)
  separately from any release decision.
