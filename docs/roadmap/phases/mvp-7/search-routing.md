# MVP-7 proposal for search with optional backups

> **2026-12-15 · [ADR-0224](../../../decisions/0224-review-built-in-web-requests-at-use.md)**
> amends the original design below. In built-in chat on the
> [standard build](qualification.md#try-the-standard-build), public page
> reads and account-free search are available on demand. Earlier project
> restrictions and registered connections retain their scope. See the
> [current mode rules](../../../reference/cli/command-permissions.md#interactive-network-actions).
> The fixed allowance in this historical proposal has since become
> [optional](../../../reference/cli/settings.md#web-limits).

> Design review · 2026-12-13 · No activation · [Phase plan](../mvp-7.md)

> **Disposition · 2026-12-14.** Retain this proposal as research history. The [updated assessment](../../../analysis/account-free-search-2026-12-14.md) leaves two independent backups unqualified. See [current choice and conditional tests](../mvp-12/search-continuity.md). [ADR-0217](../../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md) resolved D90's design question. Profile activation and a replacement for ADR-0215 remain separate prerequisites for automatic routing.

**Recommendation.** Let the person choose one project search mode. In
the account-free mode, start with Exa and offer Firecrawl as a backup
only with explicit consent. Prefer the first available approved provider
on each lookup. An ordinary success sends the phrase to one service.
A confirmed limit can trigger a second authorized attempt. Keep **Only
this provider** available for someone who wants a single recipient.

[ADR-0215](../../../decisions/0215-offer-account-free-search-through-one-selected-route.md)
remains the accepted baseline. It forbids automatic switching. The option
below deliberately changes that rule for one narrowly defined case. It
requires a superseding decision, the [D90 review](../../current.md#wave-gating-decisions)
and separate qualification before implementation. Existing selections
remain single-provider on upgrade. No migration adds a recipient.

## One task, three choices

```mermaid
flowchart TD
    A["Chat request"] --> S["Search the web"]
    A --> R["Read a known page"]
    S --> P{"Project selection"}
    P --> F["Without an account"]
    P --> K["My search key"]
    P --> H["My search server"]
    F --> E["Exa MCP"]
    E -->|Approved limit handling only| B["Firecrawl Search"]
    K --> X["One selected account"]
    H --> Y["One reviewed SearXNG instance"]
    R --> G["Restricted HTTP GET"]
```

| Mode | Proposed delivery | Boundary |
|---|---|---|
| Without an account | Exa MCP first. Qualify Firecrawl REST as the first optional backup. Permit a single approved provider without backups. | No key lookup, inherited headers, sign-in, billing, dynamic service discovery or rotation on success. |
| My search key | Exa Search API first. Consider separate Tavily, Serper and Parallel adapters after demand and qualification. | One selected account and revision. Free credits on an account still belong to this mode. A new key cannot switch modes. |
| My search server | A separately qualified [SearXNG](https://docs.searxng.org/dev/search_api.html) instance with JSON enabled. | No bundled public instances. Explain forwarding to upstream engines. A private or loopback destination requires separate endpoint policy. No general exception to validated egress. |
| Read a known page | The existing [direct page design](web-execution.md#reading-a-page), independent of Search. | Never send a known URL to the search list for extraction. Page failure never starts a vendor search or grants another site. |

Only show usable profiles as selectable. A single installed option needs
no provider picker. Put additional choices behind **Change provider**.
The [second-provider study](../../../analysis/search-provider-routing-2026-12-13.md)
explains why Parallel, Tavily and Keenable are outside the first list.
Neither installing a new version nor adding an MCP server enrolls it.

## First use and control

Keep the [existing setup](experience.md#search-setup) with Search off.
On the final account-free review add one optional line when a second
service qualifies. The operator never needs to enter server details for
a bundled public profile.

```text
── Search the web ──────────────────────────────── Project A ──
 Without an account
   First choice     Exa          mcp.exa.ai
 › [ ] If limited, try Firecrawl api.firecrawl.dev

 Both services may receive the same search text.
 No personal key will be used.

 Space change · Enter review · Esc back
───────────────────────────────────────────────────────────────
```

Show the exact endpoints, outgoing fields, service terms, possible
connection checks, model recipients and order before the project save.
Use the existing Exa attachment review. Firecrawl needs its own reviewed
public HTTPS profile. Saving an order cannot grant access. Start with the
backup unchecked. Cancellation preserves the previous selection. A failed
second setup offers **Keep Exa only** without changing anything silently.

For a search in Ask or Accept Edits, disclose the complete conditional
request. If reviewed destinations, limits or arguments do not fit, require
the existing inspection step. Permit a one-call restriction without
reopening settings.

```text
━━ Approval needed · ask mode ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 Search   Next.js 16 upgrade guide
 First    Exa · query and objective use this exact phrase
 Backup   Firecrawl · same phrase only if Exa is limited
 Up to 2 search requests · No search key
 Results go to Provider A.

 [Ctrl+Y] Allow once · [v] Inspect · [Ctrl+N] Deny
───────────────────────────────────────────────────────────────
```

Offer **First provider only** as an explicit choice in the approval
flow before Allow. Inspection stays read-only. Narrowing regenerates the
card and its input guard. Show the next eligible recipient as first if
Exa is already waiting. If only one attempt fits, omit the backup and
say why. No plan can grow after review. A person with only Exa enabled
can enable a backup between turns and deliberately issue a new request.
Do not retain their declined phrase for automatic submission.

If the proposal is accepted, apply [the Auto rule](experience.md#4-auto-without-interruptions).
Disclose the order, potential second recipient and trigger at project setup.
Require a current Auto acceptance and the exact unattended decision for
each eligible MCP tool. Record the approved order with the project choice.
No per-chat switch, runtime card or renewal. If only the primary has Auto
access, only it may run. A missing primary permission cannot promote a
backup. Changing the order invalidates the prepared plan and requires
explicit setup. Leaving Auto invalidates pending calls. Plan, one-shot,
workflow and delegated work gain no authority.

## Selection algorithm

1. Read the ordered, deduplicated, revisioned project selection. Exclude
   unqualified routes from setup. If the selected primary loses its
   permission, identity, eligibility or trust, stop and offer repair.
   A revoked backup may only narrow a future plan. An invalid reviewed
   plan cannot dispatch.
2. For a new lookup, skip a provider only during a previously established
   wait for that exact public profile. Never probe it with a search.
   Choose the first eligible entry, then at most one remaining backup.
   Keep the same order for subsequent questions. Do not round-robin.
3. Prepare the authorized fields for each potential recipient locally.
   Freeze one phrase and request at most five results. No
   translation, history, location, model identity or hidden subqueries.
   Bind the order, recipients, profile revisions, model plan, allowance
   and deadline to the mode decision. No network preflight to the backup.
4. Revalidate before each send. A confirmed limit for this exact attempt
   may advance once if the plan includes the next recipient, its authority is
   current, sufficient time and budget remain, and the first attempt is
   definitively settled. Never contact both in parallel. Deliver the
   first completed usable response with its actual provenance.
5. Keep one total 15-second search deadline within the turn budget and
   count each physical attempt against the existing three-search turn
   allowance. Exclude the human decision wait from network timing. Limit
   one attempt per provider per lookup. A two-provider lookup leaves at
   most one search send for this turn. No budget reset on model retry.
6. A reliable retry time governs future eligibility. Without one, use a
   provisional 60-second local pause after a confirmed limit, then allow
   one new user-initiated lookup to try again. This pause says nothing
   about actual quota reset. Never shorten a server wait. Keep wait state
   in memory by endpoint and profile revision, without phrases, secrets
   or user identifiers. Expose a reason, never a guessed quota balance.

| Observation | Same-query behavior | What the user sees |
|---|---|---|
| Valid results, weak matches, empty list or partial content | Stop. Do not shop for a different answer. | Actual service, source type and limitations. |
| Provider-confirmed search limit, such as a validated 429 on the search operation | Only the authorized next attempt can run. | **Exa limited · Trying Firecrawl**, then the actual outcome. |
| Primary already waiting before this lookup | Use the next eligible recipient under the effective mode. Zero calls to the waiting service. | **Exa waiting · Using Firecrawl** and a known retry time if present. |
| Only a free-text quota message, ambiguous MCP error or malformed result | Stop. Text cannot authorize another disclosure. | **Could not verify the response** and a manual choice for later. |
| Access or authentication refusal, 401, 402, 403, invalid input, connection failure, 5xx or timeout | Stop. Never infer a free limit from these outcomes. | Actual reason, possible prior send and a deliberate recovery action. |
| Cancellation, stale approval, permission change or unknown outcome | Stop all remaining work. No resume or model-triggered replay. | Distinguish before-send, already sent and unknown. |
| All selected services waiting or limited | Stop without payment or another destination. | **Search temporarily limited** with known retry times, **Read a URL** or **Continue locally**. |

In the transcript replace one progress row in place. On a successful
handoff show **Search completed · Firecrawl · Exa limited**. In
`/details` show attempts in order with status and time, which services
received text, which were skipped and which supplied the results.
A lookup disclosure is independent of the subsequent model and page
permissions. Never convert a provider response into a page read.

## Developer experience and release proof

Keep a single model-facing search intent for the proposed ordered mode.
The host owns selection. No model parameter can choose a provider or
request a retry. Keep [single-provider dispatch](search.md#one-task-with-distinct-execution-paths)
unchanged outside this option. A fallback-capable intent must be a
reviewed first-party operation with a prepared plan. An ordinary MCP
tool cannot silently invoke another service.

- **Plan in pure TypeScript.** Given a clock, immutable profile facts,
  current authority, mode and budget, derive the same ordered plan for
  Home, standalone chat and local review. Return a closed classification
  for advance, complete, stop or wait. Test with synthetic inputs.
- **Execute through existing boundaries.** Preserve the original admitted
  MCP definition, connection and exact attachment through
  [MCP dispatch](network-mcp.md#dispatch-and-revocation). Use a separate
  typed, credential-free search operation for the fixed Firecrawl POST.
  Never make a fallback a generic HTTP action or grant `mcp_call`.
- **Prove what failed.** The current [result projection](../../../../packages/mcp/src/result.ts)
  supplies content and an error flag. Capture trusted status for the
  matching tool call at the [transport boundary](../../../../packages/mcp/src/sdk-http.ts).
  Distinguish initialization, discovery and stream responses. If a
  service exposes only human-readable quota failures, disable automatic
  continuation from that profile. Show the explicit change option.
- **Preserve effect accounting.** Record the ordered plan separately from
  each actual attempt. The [tier-3 MCP attempt](../../../reference/shared-core/effect-journal.md#5-why-mcp-is-permanently-tier-3)
  keeps its original identity and at-most-once rule. Settle it before any
  next dispatch. Require explicit decisions for effect correlation and
  conditional consent. If this cannot be proved, retain separate manual
  searches. Raw text stays out of logs, saved receipts and diagnostics.

Run these cases through both hosts, including a controlled SDK transport
and an independent receiver for each destination. Use synthetic limit
responses instead of consuming real quotas. Compare the mode decision,
actual send sequence, counters, displayed evidence and next-turn behavior.
For the Auto variant require zero approval prompts even on a second send.
If only the primary has unattended permission, require zero backup sends.

| Scenario | Expected search recipients |
|---|---|
| Exa succeeds or returns no matches | Exa once |
| Single-provider permission and confirmed limit | Exa once |
| Approved backup and confirmed limit | Exa then Firecrawl, once each |
| Next lookup during the Exa wait, backup authorized | Firecrawl only |
| Both waiting | None |
| Wait expires with fresh permission | Exa first, no probing |
| One turn slot remaining and Exa limited | Exa once |
| User narrows consent, backup revoked after Exa, timeout, forged limit text, or crash between attempts | No second send |
| A key appears, a self-hosted server exists or a model fallback runs | No change to authorized recipients |
| A known URL is provided for reading | No search provider |

Before rollout, measure end-to-end time including first and second
attempts, eligibility checks, success rate during simulated limits,
and distinct recipients per task. Apply the [quality floor](qualification.md#search-quality-and-cost)
to each service independently. Block release on any unintended second
disclosure or automatic charge. Disable ordered search independently
without changing existing single-provider selections or replaying work.
