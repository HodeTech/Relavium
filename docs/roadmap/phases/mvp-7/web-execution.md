# MVP-7 Web execution and data lifetime

> **2026-12-15 · [ADR-0224](../../../decisions/0224-review-built-in-web-requests-at-use.md)**
> amends the original design below. In built-in chat on the
> [standard build](qualification.md#try-the-standard-build), public page
> reads and account-free search are available on demand. Earlier project
> restrictions and registered connections retain their scope. See the
> [current mode rules](../../../reference/cli/command-permissions.md#interactive-network-actions).

> Original design with development amendments · [Production checks still open](results.md) · 2026-12-15 · [phase plan](../mvp-7.md)

```mermaid
flowchart LR
    G["Saved agent and operator selections"] --> T["Effective turn tools"]
    M["Mode, model and live authority"] --> T
    T --> R["ToolRegistry admission"]
    R --> P["Review or automatic policy check"]
    P --> E["Prepare effect when applicable"]
    E --> C{"Still permitted?"}
    C -->|No| X["Refuse and discard preparation"]
    C -->|Yes| H["Trusted host"]
    H --> S["Pinned search adapter"]
    H --> F["Allowed HTTPS destination"]
    H --> A["Attached MCP capability"]
    S --> B["Bounded untrusted result"]
    F --> B
    A --> B
    B --> L["Model tool content"]
    B --> V["Filtered live evidence"]
```

This plan uses the existing [agent session](../../../glossary.md#core-concepts),
[tool registry](../../../reference/shared-core/tool-registry.md) and
[effect journal](../../../reference/shared-core/effect-journal.md).
One capability can be **configured**, **permitted**, **offered this turn**
or **admitted for this call**. The UI reports the last stage actually reached.
Each stage must still satisfy all earlier conditions. The MCP branch has
[additional live checks](network-mcp.md#dispatch-and-revocation).

## G30 and the invocation lifetime

This ceiling governs authored HTTP and prior restricted built-in selections.
[ADR-0224](../../../decisions/0224-review-built-in-web-requests-at-use.md)
also allows on-demand public GET in a recognized interactive built-in chat.
That path checks the public destination at use without requiring membership
in the global domain list. A suspended policy, withdrawal or missing proof
cannot restore public access. No page request edits the global list.

The approved [config rules](../../../reference/contracts/config-spec.md#proposed-wave-3-chat-policy-and-preferences)
and [tool requirements](../../../reference/shared-core/tool-registry.md#proposed-wave-3-http-authority-and-secret-provenance)
own the exact grammar and transition contract. Implement them in the
[recorded order](../phase-2.5.5-hardening-and-remediation.md#proposed-implementation-increments).

### 13a · Pure constraints and immutable target

- Put the bounded strict global field and canonical comparator in
  `@relavium/shared`. Reuse the [authority extraction](../../../../packages/shared/src/content.ts).
  Apply ASCII validation before folding, handle the optional root dot, then
  deduplicate. Reject `.internal` as required by row 13a. Exercise exact DNS, explicit punycode, numeric and private
  forms, suffixes, port handling and agreement with the actual host.
- Only hostname membership determines this ceiling. All permitted HTTPS
  ports remain possible. Show the actual port for each call. A narrower
  built-in project selection binds a canonical host and HTTPS port,
  defaulting to 443. An explicit port 443 and the default are equivalent.
  A different port needs its own saved selection. This never changes the
  global comparator or the authored HTTP ceiling.
- In [registry admission](../../../../packages/core/src/tools/registry.ts)
  capture the validated target once, own the known fields and freeze
  nested argument arrays before any await. Use the identical target in
  policy, inspection, effect handling and the additive pre-dispatch check.
  Bind the admitted request data to that review so a later mutation cannot
  change the bytes sent. Do not derive authority from a display string.
- Thread the target through [the dispatch context](../../../../packages/core/src/tools/types.ts),
  both registry invocations including command release, and every forwarding
  wrapper. Preserve old one-argument callers. Leave workflow domain
  semantics, command execution and independent egress kinds unchanged.

### 13b · Standalone ownership

Pin the lexical global selection against the startup directory in the
[loader](../../../../apps/cli/src/config/load.ts). A selected file is an
operator trust choice. Its contents may still be writable. Follow the
existing read-side intentional-link contract. Capture the initial ceiling
before the first host, key or MCP build. A genuinely absent initial file
means no domains. A failed read, dangling link or later disappearance
requires the documented diagnostic.

Give [standalone chat](../../../../apps/cli/src/commands/chat.ts), resume,
clear, model reseat and [agent run](../../../../apps/cli/src/commands/agent-run.ts)
the same invocation owner. Reuse it through fallback, early returns and
failed builds. Validate the global layer independently of the merged view.
Project, environment, agent, prompt and restored state cannot supply domains.
An unavailable confirmer remains unavailable.

| Event in one process | Effective result | Example for domains A and B |
|---|---|---|
| Initial validated read | Capture the owned ceiling | A and B |
| Refresh with B while an answer waits | Immediately intersect before asynchronous build work | Only B, including in the old host |
| Replacement fails | Retain usable chat with its narrower authority | A stays withdrawn |
| Next read fails | Suspend and refuse the build, preserve the last accepted set | Neither is usable |
| Successful refresh contains A and B | Recover by intersection and report ignored widening | Only B |
| Verified empty list, then B added | Empty remains empty | B waits for a fresh invocation |
| New process and validated B | Establish a new ceiling | B can reach the other checks |

Serialize policy reads in request order and apply restrictive observations
before later build work. Give each build a generation. A stale completion
cannot clear a later suspension, restore a revoked choice, publish a model
or retain orphaned connections.

### 13c · Home without Step 12b

Thread the same small policy owner into [Home's driver](../../../../apps/cli/src/home/drive-home.tsx)
and the [controller](../../../../apps/cli/src/render/tui/home-controller.ts).
Share only the selection, refresh and generation rules with the standalone
path. Cover initial setup, a fresh chat, the authored agent browser, resume,
clear, reseat and returning Home repeatedly. Keep the old session live until
a replacement is eligible. Dispose superseded candidates and observe the
host shutdown barrier. Do not move the REPL or rebuild the controller.

In [the session wrapper](../../../../apps/cli/src/chat/session-host.ts)
feed the approved ceiling into the usual early policy. After admission and
any awaited preparation, synchronously check the current, unsuspended view
for the admitted HTTP target **before** calling the forwarded callback.
Preserve durability, Undo, startup-mode, abort, admission and exposure
ordering. A refusal discards a prepared effect as today. An already admitted
HTTP request may finish. This is an explicit-refresh guarantee, without a
file watcher or network recall.

Use the existing typed [config writer](../../../../apps/cli/src/config/write.ts)
for a reviewed domain change. Preserve other policy, permissions and
round-trip validation. Check the revision again at publication, refuse
ambiguous edits or a final symlink, warn about comments and ordering, and
distinguish failure before publication from a later sync warning. For an
alternate file show the selected-source status and manual edit guidance.
Do not silently edit the standard file instead. Provide the compatibility
remedy before adding strict keys.

## Tool selection and consent

1. **Resolve identity.** For a new built-in session require the host's
   original selection and recognized definition. On resume require persisted
   built-in provenance as well as recognition. Preserve the exact historical
   definition in `RECOGNISED_BUILT_IN_DEFINITIONS`. A matching slug or
   copied prompt alone confers nothing. An authored agent keeps exactly its
   declared tools, subject to narrowing. Runtime additions never enter its
   YAML, saved definition or `/export`.
2. **Select authority.** Explicit Web selections are private
   operator records for the admitted project identity, separate from TOML
   and from MCP decisions. Bind keyed search to one approved profile and key
   revision, page use to selected HTTPS origins under the accepted
   host ceiling. Keep an independent revision for each scope, including withdrawal.
   Reuse the proven operator ownership and conditional publication primitives.
   Record the store and restore rules in the ADR before implementation.
   A copied checkout, invalid store, unsupported permissions backend or
   nonstandard config cannot silently inherit a built-in selection. G30's
   deliberate custom-agent HTTP path still reads its pinned global selection.
   If both guided MCP and keyed search are configured, require an explicit
   project choice for the built-in agent. This choice only narrows existing
   authority. Filter the inactive route before connection, advertisement
   and dispatch. Check its revision with the selected route at admission.
   A missing choice, blocked mode or failed call cannot select the other
   path. Switching invalidates prepared requests. Show existing MCP Auto
   choices and review the consequences before publishing the new selection.
   Reuse only a still-current decision for the identical attachment.
   Independent MCP registrations and authored tool grants retain their
   separate policy. An authored `web_search` never becomes an MCP call.
3. **Refresh effective tools.** Intersect the wired capability, runtime
   grant, active model and fallback tool support, mode and live selections.
   Combine the new predicate with `liveMcpAdvertisement` and the existing
   [turn filter](../../../../packages/core/src/engine/agent-session.ts).
   Keep the same facts in `/agent`, the model request and delegation
   eligibility. Never delegate new Web authority. A cleared or stale
   capability disappears on the next request. Refuse a prepared request
   whose tool advertisement is obsolete before provider entry.
4. **Communicate truthfully.** Replace the current unconditional no-network
   prompt for new built-ins. Use a bounded, host-authored capability
   observation for recognized resumed chats. Avoid listing allowed domains,
   filesystem locations, credentials or server instructions in the prompt.
   A new selection becomes usable only at an idle, revalidated boundary.
   If the effective registry must change, rebuild with the session's existing
   identity and turn history. If that fails, say which tool is pending.
5. **Apply the effective mode.** Use the [mode matrix](../mvp-7.md#proposed-mode-matrix)
   and [ADR-0216](../../../decisions/0216-run-enabled-web-and-mcp-tools-without-auto-prompts.md).
   Match the admitted operation and trusted origin of its definition.
   A tool name, prefix or preview cannot distinguish built-in page reads
   from authored HTTP. Exclude the new governed actions from both reads
   and writes of the [tool-wide cache](../../../../apps/cli/src/chat/chat-mode.ts),
   including a late `onDispatchSucceeded`.
   - **Ask and Accept Edits** review the frozen request once. Bind the
     answer to the exact bytes, recipient set and authorization revisions.
     **Plan** also asks once for host-owned built-in search and public GET,
     including a selected paid search with a charge warning. It omits
     authored HTTP, authored search and registered network MCP tools.
   - **Auto** takes the existing `auto_pass` branch only inside eligible
     scope for routine calls. Riskier research gets a reason and once-only
     review. For routine calls use the frozen request without prompt, renderer wait,
     reviewer, login, setup or payment flow. Recheck the current risk
     version, mode, model recipients, selection and authority after awaits
     and just before send. Invalidate pending work on withdrawal or change.
     A stale pass cannot be converted into an Ask prompt. Record the
     policy outcome separately from transport admission and completion.
     Use only qualified non-interactive credential access for new Auto
     routes. When an unlock or login is required, return a local repair
     status for an idle moment. Never cache a secret to avoid a prompt.
   - **Ordinary queued turns** re-evaluate their effective mode and grants.
     The [automatic parent turn delivering a delegated result](../../../../apps/cli/src/commands/chat.ts)
     retains its forced Ask policy (Plan stays Plan). When the operator
     selected Auto, omit these new tools on that delivery turn and refuse
     stale calls. This prevents unexpected cards without granting unattended
     access to the delivery turn. Leave unrelated actions unchanged.
6. **Record exposure.** Keep the registry's `noteExposure` at admission
   and [Notes behavior](../../../reference/cli/notes.md) on success, failure,
   clear, reseat and disk resume. A system instruction or an instruction on
   a fetched page cannot grant or widen a tool.

### Withdrawal across chats

Global file edits follow the explicit-refresh rule in 13b. Private project
permissions and search bindings have a separate, live revision check.
Read those revisions again after the mode decision and any awaited preparation
and check them under the same local claim as the final admission. Include
the post-keychain interval for search. A restrictive project change in
another terminal wins against every later admission. Release the claim
before waiting for the remote response. If current proof cannot be read,
withhold the capability and offer repair. Already admitted work can finish.

On managed global removal, invalidate dependent built-in selections before
publishing the wider-scope edit. If publication then fails, explain which
restrictions already took effect. On refresh, retire selections for observed
removals. Re-adding a removed domain needs a fresh invocation and a new
project selection. A manual removal and restoration entirely between
reads cannot be detected. Explain that distinction in the review. A user
who needs immediate cross-process withdrawal of built-in access should
withdraw the project selection. Authored HTTP remains subject to its
separate invocation ceiling.

## Search dispatch

The [shared search design](search.md) owns the selection and request lifecycle.
This section covers the keyed built-in only. [Keyless MCP search](network-mcp.md#search-without-an-account)
uses its own transport and authority. See the [provider comparison](baseline.md#search-provider-choice).
No third-party SDK or vendor type enters the model seam.

**Request and effect review required.** The [current tool](../../../../packages/core/src/tools/builtins.ts)
builds a GET URL and calls generic egress. The selected [Exa API](https://exa.ai/docs/reference/search)
uses JSON POST. Introduce a typed search operation on the trusted egress
arm. Route the admitted keyed profile directly to this operation, with
no fallback to the generic URL builder. Keep the logical query and count
in core. Bind the actual method, destination, fields and charge warning
before the mode decision. Leave general HTTP and workflow preflight intact.

Under [ADR-0217](../../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md), use
[journal tier 3](../../../reference/shared-core/effect-journal.md#3-what-is-journaled) for the potentially billable keyed call, including a failed
response after send. The observable risk is consuming account credits.
Avoid inferring the effect from the HTTP verb alone. Preserve a
content-free attempt and uncertain outcomes across interruption without
replaying the request. A test outside chat needs its own durable management
attempt. ADR-0224 permits testing a personally selected account on the standard development build. Production still needs effect, custody and service qualification.

1. The verified operator configuration selects a closed provider profile
   including the exact method and search mode. A named `search:*` account in the OS keychain
   holds its key. A separate trusted binding covers provider, HTTPS route,
   profile revision and credential revision. A project, imported definition,
   alternate file or model cannot choose the route or use a credential name
   as consent. Disable, rotation, deletion and lost custody fence new calls,
   invalidate prior checks and require reapproval of affected selections.
2. Supply the endpoint and opaque reference only for the actual built-in
   `web_search` definition in trusted dispatch configuration. A custom agent
   may grant that definition by name. It still needs the operator's active
   search route, key binding and explicit project Search selection. Preserve
   the registry's config-only exclusions. No generic per-tool parameter
   injection or workflow wiring.
3. Validate the proposed query and count before lookup. Propose a maximum
   of 600 Unicode scalar values and 75 words, valid UTF-8, no empty, control
   or secret-shaped query. Use five results by default, at most ten. Show
   the exact accepted query without silent rewrite. The test query uses the
   same path and custody with a distinct explicit user action.
4. Give the CLI search operation the admitted terms and count, fixed
   profile identity and opaque reference. Encode the frozen terms as
   `query`, count as `numResults`, fixed `type: auto` and only highlights
   in `contents`. The API type is independent of chat mode. A profile
   change invalidates the binding. No implicit
   defaults, AI summaries, user identifiers, project metadata or extra
   queries. Send JSON to `POST https://api.exa.ai/search`. Resolve through
   `egressCredentialResolver` at authorized send, recheck revision and
   cancellation after asynchronous work and set `x-api-key` inside the
   host. No generic Bearer fallback, user headers, cookies or redirection.
   Reuse [validated egress](../../../../packages/db/src/safe-egress.ts).
5. Check the bounded response for credential reflection before delivery,
   including decoded fields and errors. Accept only the expected JSON
   structure. Extract title, validated HTTPS destination and a short plain
   snippet from the highlights. Mark missing excerpts. Provider extraction
   never counts as a direct page read.
   Ignore unsupported verticals, decorative markup and opaque
   metadata. Keep provider order, drop duplicate destinations, report
   missing or unusable results. Zero matches differs from a malformed reply.
   Never fetch a hit, icon, canonical link or second result page implicitly.

A test confirms only that checked binding at that time. Surface search calls
as potentially billable operations, separately from LLM tokens. No invented
USD value, no “free” on missing cost evidence. The existing model budget
still applies when results increase the next request. Do not imply it caps
third-party charges. Map [provider errors](https://exa.ai/docs/admin/error-codes)
to separate key, budget, access and throttling outcomes. A 402 never
authorizes a payment, key change, alternative endpoint or retry.

### Who receives the result

Before requesting a search or page, resolve the finite set of model
destinations eligible to see tool data under the [provider and model
contract](../../../reference/shared-core/provider-and-model-resolution.md).
Include explicit fallback positions. Bind each request to this set and each
approved route revision. In Auto, stay inside the destinations covered by
the current setup. A model change cannot silently expand that set. Exclude any destination outside the permitted
storage and use terms. If the active model is ineligible or no safe plan
remains, do not send the search or page request.

Check again before every model handoff, including continuation, recovery
and fallback. No new recipient may inherit the approval. On a changed or
disallowed route, withhold the result, report the completed Web request
and possible charge locally, and allow a model repair between turns.
Never repeat the external request to repair model delivery. Reseat
discards live evidence and prepared calls. Re-evaluate saved selections
on the next eligible turn. Previously saved ordinary prose remains subject
to normal session-history disclosure.

## Reading a page

The built-in variant keeps the `http_request` identifier. Restrict the
offered schema and actual admission to one HTTPS GET, with no body, supplied
headers, credentials, cookies, client session, URL user information or
private-endpoint option. Omit fragments before admission and bind to the
resulting request. Refuse secret-shaped input. Preserve a query's order and
encoding. The actual host, port, path and query must correspond to the
frozen operation. Apply the exact-domain gate for restricted selections. Validate the connection,
allow cancellation and refuse redirects on every path.

For explicitly authored general HTTP, retain its method semantics and
effect brackets. Hide the entire authored HTTP tool in Auto and Plan, even for a
GET. A built-in Auto page allowance cannot enable the wider schema.
Review permitted headers and body locally. Never resolve a search
or provider key there. Refuse a payload
that cannot be reviewed safely. Restrict the new extraction behavior to
the built-in reading profile. Document any changes to authored output or
approval semantics before landing.

### Extract useful text

- Classify status, media type, charset, content encoding and size before
  presenting content. For the first increment support UTF-8 plain text,
  Markdown, JSON and static HTML. Request identity encoding. Refuse unsupported
  encodings and formats with a clear reason. Bound wire and decoded bytes
  if compression is later admitted. Binary files, PDFs, downloads, sign-in
  flows and client-rendered pages get no browser or secondary fetch.
- For HTML, parse inert tokens in the CLI. Prefer main or article content
  with a bounded body fallback. Omit script, style, template, navigation
  and hidden regions where identifiable. Preserve heading paths, list order,
  paragraph boundaries, code whitespace and simple table row relationships.
  Decode entities once. Do not run scripts, follow instructions, fetch assets
  or claim visual equivalence. A parser cannot certify that text is safe.
- Start with a compact, ordered excerpt. Keep the title, requested URL,
  retrieval time, section headings and whether text was cut. Preserve
  complete blocks where possible, mark incomplete code or tables and
  carry units with values. If the relevant section is absent the assistant
  must say so. Empty extraction or an error document is insufficient
  evidence. Full HTML support waits for the [quality gate](qualification.md#answer-and-extraction-quality).
- Limit retained evidence to the reviewed destination and bounded extracted
  material. Never render a URL taken from a page as the actual request
  destination. Merge a hit and read only by the same validated request URL,
  without equating different paths or query strings. A redirected URL
  creates no read. A new destination needs its own eligible call.

## Proposed resource envelope

These are trial limits, to be ratified against the corpus and the canonical
[tool limits](../../../reference/shared-core/built-in-tools.md). Apply the
stricter existing bound wherever one exists.

| Resource | Starting target | On exhaustion |
|---|---|---|
| Built-in page URL | 4 KiB UTF-8 | Refuse before review. Never shorten the transmitted URL. |
| Search or page request | 1 MiB raw per response, 15 s overall including lookup and body, bounded by remaining turn time | Abort, dispose and preserve whether send began. No automatic retry. |
| Built-in search returned to model | 8 KiB serialized, including identifiers and destinations | Reserve destinations before excerpts. Drop lower-ranked hits as complete units. Report omitted count. |
| Guided MCP search returned to model | 8 KiB serialized or a stricter MCP bound | Share space across [server excerpts](search.md#preserve-useful-evidence-within-the-budget), mark truncation and preserve MCP provenance. Never infer a hit count from free text. |
| Page returned to model | 16 KiB serialized, up to 400 lines | Cut at a safe boundary with an excerpt marker. |
| New Web calls | One active at a time per root chat. [Independent optional counts](../../../reference/cli/settings.md#web-limits) for searches across Exa routes and for built-in page reads. Both default to Off. Waiting messages sent together form one follow-up turn. | Reserve before work. Do not reset on correction or overflow. Stop that capability, show the limit and [answer from existing evidence](../../../decisions/0225-keep-web-evidence-at-the-turn-limit.md). Only another submitted user turn starts a new allowance. |
| Keyed search in Auto | Same turn limits. Count sent failures. Report potential charges independently of the model budget. No cross-turn permission counter. | Stop at an applicable account or turn limit without a card. Never infer payment permission, change provider or renew a grant. |
| Live source details | 32 source entries and 128 KiB per chat, both enforced | Evict oldest complete entries. Scope each ID to its live generation. Never silently fetch again. |

Count UTF-8 bytes after escaping, including labels and omissions. Reserve
within the existing context measurement before model dispatch. Do not
place an unbounded work queue in front of the approval sheet. Cancelling
a queued item releases its slot and cannot start a late send. A fresh user
turn gets a new turn allowance, never new permission. No cross-turn result
cache. The narrower budgets do not alter generic tool or MCP limits.

## Outcomes and data lifetime

| Boundary | What may cross |
|---|---|
| Local pending review | Bounded, sanitized on-screen projection of the admitted disclosure. Use a dedicated ephemeral channel under an ADR. Keep the existing public `ToolActionPreview` and unredacted classification fields restricted. Never reveal managed secrets. Clear on resolution, invalidation or host disposal. |
| Tool data returned to model | Admitted normalized result as untrusted tool content only. No system-role interpolation. No raw search headers or provider errors. Each new egress needs its own authorization even if a tool result requests it. |
| Live inspection | Host-observed source and outcome, with bounded user-readable details, subject to the provider's permitted lifetime. One reserved source ID per observation group. A model citation alone cannot establish a fact. |
| Events, decisions, logs, diagnostics and receipts | Approved content-free facts such as action, reason category, counts or timing. Audit actual call inputs, approval events, live previews, result summaries and error paths. Preserve [event names and `sequenceNumber`](../../../reference/contracts/sse-event-schema.md). No new raw query, payload, credential, URL or result projection. |
| Output store and history | Keep search and page data out of generic disk spill, raw history, Notes, export and compaction inputs. Respect [ADR-0128](../../../decisions/0128-content-free-tool-receipts-ground-later-chat-turns.md). Ordinary user messages and model prose may repeat facts and URLs and persist. State this before setup. Terminal scrollback can retain displayed text. |

Keep user, mode and headless decisions on the [ADR-0117](../../../decisions/0117-a-denied-tool-call-returns-to-the-model.md)
path. A real policy, confidentiality or transport-floor denial remains
fatal. A stale unavailable capability must fail before transport, without
revealing a private reason to the model. Record any new recoverable
classification in the governing ADR and [error taxonomy](../../../reference/shared-core/tool-registry.md#error-taxonomy).
For a missing domain, keep the registry denial fatal for this attempted
call under the current taxonomy. The host can offer the domain editor
after the turn, without reporting the allowlist to the model. For a
known unavailable site, prefer a search-only answer with its limitations.
A transport response is separate from useful content. Show empty hits,
provider refusals, unusable content and uncertainty accurately. Preserve
journal disposition for effects and active native work until settlement.
Offer an explicit retry only when the person can understand the previous
outcome. No implicit replay across interruption, provider fallback or resume.
