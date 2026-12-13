# Web search without a mandatory paid account

> Research snapshot · 2026-12-13 · [MVP-7 proposal](../roadmap/phases/mvp-7.md)

[ADR-0215](../decisions/0215-offer-account-free-search-through-one-selected-route.md) selects account-free Exa
[MCP](../glossary.md#providers--tools) first, the Exa API with a personal
key by explicit choice, and direct reads for known URLs. This study records
why. The [MVP-7 search design](../roadmap/phases/mvp-7/search.md) owns the
implementation plan. Service qualification and network activation are pending.

The [follow-up study](search-provider-routing-2026-12-13.md) adds a
third service to the comparison and checks another live MCP schema.
It informs the separate proposal for optional backups.

## What the user would be paying for

| Path | Who serves the request | What can run out |
|---|---|---|
| Known URL | Relavium contacts the permitted public site directly. | The site's access and rate limits apply. There is no search request. |
| Keyless search | A public service receives the query over the network. | Its shared or unpublished allowance can change. Access can fail on a shared network. No paid retry. |
| Search with a personal key | The operator's search account. | Its free credits, budget or rate limit. Other clients can consume that balance. A funded account may spend money. |
| Model-hosted search | The inference platform executes one or more searches. | Product usage or API allowance, then applicable tool charges and token costs. A consumer subscription conveys no assumed integration right. |
| Self-hosted metasearch | An operator runs an aggregator that consults upstream engines. | Hosting, maintenance, upstream limits and availability. Running locally does not keep a public query on the machine. |

All five paths can consume model context and inference budget. A question,
a model tool call, a provider request and a returned URL are different units.
Five hits can come from one request. A follow-up question may need several.
No local counter knows a remote account's remaining free balance by inference.

## Public documentation lookup trial

On 2026-12-13 we tried two documented, no-account routes with the same
six public topics in English and Turkish. The task was to find a specific
official page among the first five results. Each cell gives the first
matching rank in **English / Turkish** order. A dash means no match in five.

| Target page | Exa MCP | Tavily Basic |
|---|---:|---:|
| [React useOptimistic](https://react.dev/reference/react/useOptimistic) | 1 / 1 | — / — |
| [TypeScript 5.9 release notes](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-9.html) | 1 / 1 | 4 / — |
| [Python asyncio tasks](https://docs.python.org/3/library/asyncio-task.html) | 1 / 1 | — / — |
| [SQLite RETURNING](https://www.sqlite.org/lang_returning.html) | 1 / 1 | 3 / 3 |
| [Next.js 16 upgrade](https://nextjs.org/docs/app/guides/upgrading/version-16) | 1 / 1 | 4 / — |
| [MDN AbortSignal.timeout](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static) | 1 / 2 | — / 3 |
| First five, by language | 6/6 and 6/6 | 3/6 and 2/6 |
| First result, combined | 11/12 | 0/12 |
| Median / slowest request | 376 / 575 ms | 1,206 / 2,387 ms |
| Mean response body | 13,004 bytes | 7,579 bytes |

**Interpretation.** Start qualification with Exa MCP. It found the target
in all 12 trials, though its response was larger. The MDN Turkish case
illustrates why checking just the domain overstates success. A different
path on the right domain came first on one route. Relevance, excerpt
utility and token cost deserve separate measurements.

### Reproduction

These are synthetic test inputs, including the exact Turkish strings.

| English | Turkish |
|---|---|
| `React useOptimistic hook official API reference` | `React useOptimistic hook resmi API belgesi` |
| `TypeScript 5.9 release notes import defer` | `TypeScript 5.9 sürüm notları import defer` |
| `Python asyncio.TaskGroup cancellation documentation` | `Python asyncio.TaskGroup iptal davranışı belgeleri` |
| `SQLite RETURNING clause limitations documentation` | `SQLite RETURNING ifadesi kısıtlamaları dokümantasyon` |
| `Next.js 16 upgrade guide async request APIs` | `Next.js 16 yükseltme rehberi asenkron istek API'leri` |
| `MDN AbortSignal.timeout browser compatibility` | `MDN AbortSignal.timeout tarayıcı uyumluluğu` |

1. Run English, then Turkish, in table order. Alternate which service goes
   first, starting with Tavily. Use one fresh HTTPS client per request,
   a 15 s timeout, 1 MiB response ceiling, no redirect, retry or credentials.
   Connection checks and an exploratory React effect query are outside the sample.
2. Discover [Exa MCP](https://exa.ai/docs/get-started/exa-mcp) over
   Streamable HTTPS. The observed server advertised version 3.7.0 and
   required both `query` and `objective` on `web_search_exa`. Set each to
   the same test string and `numResults` to 5. Read the first five URL
   lines from the returned text for this offline scoring step. A URL line
   in untrusted text cannot establish that a page was read.
3. Use [Tavily keyless](https://docs.tavily.com/documentation/keyless)
   [Search](https://docs.tavily.com/documentation/api-reference/endpoint/search)
   with the same query, basic depth, five results, automatic parameters,
   answer, raw content and images all off. Read the first five result URLs.
4. Accept the target domain or a subdomain, ignoring an initial `www.`
   on the TypeScript target. Match the case-insensitive path fragment
   `/reference/react/useOptimistic`, `/docs/handbook/release-notes/typescript-5-9`,
   `/library/asyncio-task`, `/lang_returning`, `/upgrading/version-16` or
   `/docs/Web/API/AbortSignal/timeout_static` respectively. Ignore fragments
   and query strings. This heuristic accepts localized and versioned pages.
5. Record HTTP outcome, rank, body size and curl total time. All 24
   requests returned HTTP 200 and five parsable entries each. No model
   generation, result following, MCP setup time, CLI rendering or account
   calls entered the measurements. Keep derived counts only.

This is a single small convenience sample, with two languages for each
topic, one network and two different interfaces. Neither route received a
domain filter. Different ranking modes, network conditions, shared limits
and content formats matter. Matching a URL says nothing about freshness,
whether the excerpt answers the question, or general Turkish search.
There is **no** measured result here for authenticated Exa Lite or Auto.
Use the [larger qualification protocol](../roadmap/phases/mvp-7/qualification.md#search-quality-and-cost)
before making a product claim.

## Response shape and admission

Two follow-up checks on 2026-12-13 informed the design. Neither changed
the pilot ranks or timings.

- **Input.** Pass the public service's current `tools/list` result to
  [the local MCP mapper](../../packages/mcp/src/tool-mapping.ts)
  (`buildServerToolDefs` from the local build, server ID `exa`, allow
  only `web_search_exa`). Of two tools, one was admitted. Its compiled
  parser rejected a missing objective and an extra property. It accepted
  identical fields with five results, a different objective and a count
  of nine. These were local argument checks with no tool invocation.
  The guided profile must enforce its narrower data policy independently.
- **Output.** Request the English SQLite pilot query once more with the
  same MCP parameters. The response contained one text item, 13,597 UTF-8
  bytes, and no structured result list. The five URL lines started at
  byte offsets 17, 7,700, 8,103, 11,378 and 12,032. An 8 KiB prefix would
  lose at least the last two before any serialization overhead. This
  motivates [sharing space across excerpts](../roadmap/phases/mvp-7/search.md#preserve-useful-evidence-within-the-budget).
  These observations describe one response. The layout has no independent
  integrity guarantee.

These checks used public discovery, a local validator and a direct public
lookup. They did not exercise Relavium's built-in network attachment,
operator approval, model delivery or installed CLI.

## Candidate services

Prices below are USD snapshots. Recheck access, applicable terms, billing
units and quota behavior before activation. Keep prices out of static UI copy.

| Candidate | Evidence | Implication for this phase |
|---|---|---|
| [Exa MCP](https://exa.ai/mcp) | Hosted [keyless search and fetch](https://exa.ai/auth.md) have a limited free allowance. No dependable daily number is promised here. A rate limit can return 429 and some network paths get 403. | First no-account trial. Select only the search tool under network MCP. Preserve the actual argument review, including the objective. A user should never need to attach fetch or sign in to try search. |
| [Exa Search API](https://exa.ai/docs/reference/search) | [Starter](https://exa.ai/pricing) offers $10 monthly credit without a payment method. Up to ten results cost $4 per 1,000 Lite requests or $7 per 1,000 Auto requests, before extras. | Evaluate Lite and Auto separately. With all $10 available, up to 2,500 Lite or 1,428 full Auto calls fit. A one-time bonus is excluded. Lite uses an index, so measure update lag. A request needs a key and a fixed JSON POST. |
| [Tavily](https://docs.tavily.com/documentation/keyless) | Keyless search is rate-limited. A free key gives [1,000 credits per month](https://docs.tavily.com/documentation/api-credits) without a card. Basic costs one credit, advanced two. | Best direct alternative for an account-free JSON API. Keep basic depth fixed. Re-evaluate relevance before adoption. [Commercial application](https://help.tavily.com/articles/5880393096-permitted-use-customer-applications) and [output rights](https://help.tavily.com/articles/1612400809-storing-caching-retaining-output) are documented. Check [input terms](https://www.tavily.com/terms) independently. |
| [Parallel MCP](https://docs.parallel.ai/integrations/mcp/quickstart) | Allows keyless search with lower limits. Additional tools have their own access requirements. | Another user-selected server. Test the current unified endpoint and exact schema separately. |
| [Keenable](https://docs.keenable.ai/guides/keyless-access) | Public GET or POST with application identification. [Limits](https://docs.keenable.ai/rate-limits) are shared per IP. [Account allowances](https://docs.keenable.ai/pricing) vary. | Closest fit to the historical GET plan. Clarify [terms](https://keenable.ai/terms) on internal use, redistribution and disclosure of benchmarks before any product recommendation. |
| [TinyFish](https://www.tinyfish.ai/pricing) | Pricing lists 500 free searches per hour. The [documentation overview](https://docs.tinyfish.ai/) describes daily allowances and possible wallet usage. [Terms](https://www.tinyfish.ai/terms) include customer-data use for model improvement. | Resolve the discrepancy per route and account before offering any cost assurance. |
| [SearXNG](https://docs.searxng.org/dev/search_api.html) | GET and JSON are supported when enabled. Many public instances disable JSON. The query goes to upstream services. | An option for teams with approved infrastructure. No bundled public instance list. Private hosts require a separate decision for built-in search. |
| [Google services](#google-search-options) | Public results, managed site search, model grounding and developer documentation each have different access rules. | No confirmed general-purpose, keyless Google results API for a new CLI installation. |

The maintainer declined Brave as a provider. Its consumer site was not
part of this trial. Avoid scraping consumer search pages or adding an
unreviewed [metasearch library](https://github.com/deedy5/ddgs). Both
would make availability, destination control and parsing harder to verify.

## Google search options

For a coding assistant, “search Google” can mean finding arbitrary pages,
getting an answer with sources, or consulting a specific documentation set.
Only the first directly matches the general-purpose discovery requirement.

### Public web results

The [Custom Search JSON API](https://developers.google.com/custom-search/v1/overview)
is closed to new customers. Existing customers have 100 free searches per
day, then $5 per 1,000 up to the daily ceiling. Service ends 2027-01-01.
The [2026-01-20 product notice](https://programmablesearchengine.googleblog.com/2026/01/updates-to-our-web-search-products.html)
directs broader search use cases to a contact form for capabilities and
pricing. Public documentation does not establish a self-service entitlement,
redistribution rights or a free allowance for that offering.

The free Search Element is a website component targeting up to 50 domains
for new engines. It supplies no general CLI search contract. Third-party
results services have separate operators and terms. For example,
[Serper](https://serper.dev/) advertises 2,500 initial queries without a
card, with no monthly reset assumed here. [SerpApi](https://serpapi.com/pricing)
lists 250 free searches per month. Either would introduce another query
recipient. Neither is an official Google credential or entitlement.

### Selected websites

Google Cloud's [Agent Search](https://docs.cloud.google.com/generative-ai-app-builder/docs/create-datastore-ingest)
can restrict results to a documentation collection. Basic website search
allows [up to 50 inclusion patterns and 50 exclusions](https://docs.cloud.google.com/generative-ai-app-builder/docs/prepare-data).
It requires no domain verification. Advanced indexing requires verification.
Both paths require [Enterprise features](https://docs.cloud.google.com/generative-ai-app-builder/docs/about-advanced-features).
The [general pricing page](https://cloud.google.com/generative-ai-app-builder/pricing)
lists a trial of 10,000 queries per account per month excluding advanced
generative answers and $4 per 1,000 Enterprise queries under general pricing.
Check project eligibility, indexing and add-on charges independently.
This could serve a team with a stable list of sites. It cannot discover
an unlisted project's new release page across the open web.

### A generated answer with sources

[Grounding with Google Search](https://ai.google.dev/gemini-api/docs/google-search)
lets the model decide which queries to run. A response can include an
answer, source links, attribution and a search suggestion widget. One
prompt may cause multiple billable lookups, including uncited queries.

- The [pricing table](https://ai.google.dev/gemini-api/docs/pricing)
  lists a shared 500 requests per day on eligible Flash and Flash-Lite
  free use. The [lifecycle notice](https://ai.google.dev/gemini-api/docs/deprecations)
  restricts 2.5 Flash-Lite to prior 2.5 users. Since 2026-12-01,
  2.5 Flash routes to 3.5 Flash-Lite. The 3.5 Flash-Lite row marks
  grounding unavailable on the free API tier. Testing in AI Studio
  is a separate option. Never promise 500 free searches to a new user.
- On eligible paid Gemini 3 and newer API routes, the published allowance
  is 5,000 search requests per month shared across those models, then
  $14 per 1,000. Model tokens are accounted for separately. A single
  answer can spend several units.
- The [Gemini API terms](https://ai.google.dev/gemini-api/terms)
  address joint display of results and suggestions, restrictions on
  collecting links for other purposes, limited storage exceptions and
  30-day processing retention for grounding. They do not establish a
  general right to extract links, send them to an arbitrary second model
  or use them to seed automated page collection. The Google Cloud
  [enterprise grounding route](https://docs.cloud.google.com/gemini/platform/models/tools/grounding/web-grounding-enterprise)
  has distinct terms. Qualify display in the terminal, persistence and
  model handoff for the actual route before proposing a separate feature.

### Google developer documentation

The [Developer Knowledge MCP server](https://developers.google.com/knowledge/mcp)
separates document search, Markdown retrieval and generated answers.
It covers Google's own developer corpus. The [quotas](https://developers.google.com/knowledge/quota)
include 100 search requests per minute per project and a separate
document retrieval pool. Quotas alone do not establish a price.
The server documents Google API-key headers and OAuth options. Relavium's
[current MCP authentication contract](../reference/shared-core/mcp-integration.md#network-authentication)
has no arbitrary custom-header facility. Verify supported credentials,
refresh and admission before making a compatibility claim. Do not put
keys in URLs or introduce a general header editor for this service.

## What the implementation comparisons revealed

| Implementation pattern | Benefit | Failure case for a local-first CLI |
|---|---|---|
| Rotate anonymous providers | A first query can succeed without setup even if one service is busy. | A retry can disclose a query to a second company. Shared IP quotas can fail unpredictably. |
| Pin the service for a session | Stable routing and consistent ranking within a chat. | A sign-in or missing key can change the destination unless the actual endpoint and account state are pinned too. |
| Use the model's native search | Reuse an existing account on compatible routes. | Switching model, account or API protocol may remove search or introduce a new billing unit. |
| Delegate to a separate search model | Offers platform search to a wider set of chat models. | The utility model receives the query and may generate content. A generated summary should never acquire the status of a page read. |
| Use a client-operated relay | Simplifies credential setup for the user. | The operator receives queries, pays upstream costs and owns continuity. A relay URL alone gives no evidence of the upstream index. |
| Run a skill or a local metasearch library | Flexible on an operator-managed machine. | A library's automatic backend selection may contact multiple engines. The [DDGS implementation](https://github.com/deedy5/ddgs/blob/8e74959141106702645020dcb853c6453b5e5195/ddgs/ddgs.py) illustrates why a label is insufficient. |
| Delegate to the browser or read a known URL | Useful for interactive or already identified sources. | Navigation, page retrieval and ranked search each need their own evidence. |

For MVP-7, qualify a fixed recipient per selection. Make account-free use,
account-funded use and reading a page separate choices. If the product
promises to avoid a specific upstream index, verify the selected service's
own upstream policy first. An explicit first hop cannot prove that property.

## Lessons for the product

- **Make the choice visible.** Show the route, exact recipient and cost
  boundary at first use. Retain the choice per project. A rate limit should
  end this attempt. Changing servers sends the query to another party.
- **Separate lookup, reading and answering.** A search can return links,
  extracts or a generated summary. Keep them distinguishable. A hosted
  index can be stale. Every direct page read needs independent authorization.
- **Count at the right layer.** An inference backend can fan one request
  out into separately charged searches. A second search model introduces
  another recipient. Keep model-hosted search outside this phase.
- **Keep free access explicit.** The no-account route and a funded account
  are different permissions. Removing a key must never trigger a silent
  switch. A personal key belongs only to its selected search profile.
- **Treat public search as public disclosure.** Show the exact outgoing
  strings. Never infer zero retention from keyless use. Check the
  [Exa terms](https://exa.ai/terms), [privacy notice](https://exa.ai/privacy-policy)
  and [retention options](https://exa.ai/enterprise) separately for each
  route. Confirm model handoff, saved answers, attribution and export
  before enabling either path. Service-specific terms can change the result.

See the [phase baseline](../roadmap/phases/mvp-7/baseline.md#search-provider-choice)
for the selected profiles and remaining qualification work.
