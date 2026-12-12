# Choosing a second account-free search provider

> Research · 2026-12-13 · [Original pilot](web-search-2026-12-13.md) · [MVP-7 design option](../roadmap/phases/mvp-7/search-routing.md)

The first pilot established a strong starting provider for technical
documentation. It left an availability question open. With a single
service, both an anonymous user at the limit and an operator unwilling
to register can lose search. A second recipient could help, at the cost
of another disclosure. How much of the first experience could it keep?

## Repeating the pilot with Firecrawl

We ran the [same 12 public prompts](web-search-2026-12-13.md#reproduction)
against [Firecrawl Search](https://www.firecrawl.dev/search) without
credentials. Use the same ordered English and Turkish inputs, timeout,
byte ceiling, domain and path scoring. Each call uses a fresh HTTPS
client with a JSON POST to [the search endpoint](https://docs.firecrawl.dev/api-reference/endpoint/search),
the original query, a limit of five and only the web source. Do not set
an Authorization header or request page scraping. Read the first five
URLs in the web result list. Stop on a refusal or invalid response.

All twelve calls returned HTTP 200 and five entries. The table shows
the first matching position for English / Turkish. The earlier pair
ran separately. These measurements are indicative, not a concurrent
comparison or a test of any service's ceiling.

| Official target | Exa MCP | Firecrawl | Tavily Basic |
|---|---:|---:|---:|
| React useOptimistic | 1 / 1 | 1 / 2 | — / — |
| TypeScript 5.9 | 1 / 1 | 1 / 1 | 4 / — |
| Python asyncio tasks | 1 / 1 | 1 / 1 | — / — |
| SQLite RETURNING | 1 / 1 | 1 / 1 | 3 / 3 |
| Next.js 16 upgrade | 1 / 1 | 1 / 1 | 4 / — |
| MDN AbortSignal.timeout | 1 / 2 | 1 / 1 | — / 3 |
| First five | 12/12 | 12/12 | 5/12 |
| First result | 11/12 | 11/12 | 0/12 |
| Median / slowest request | 376 / 575 ms | 1,367 / 2,279 ms | 1,206 / 2,387 ms |
| Mean response body | 13,004 bytes | 4,133 bytes | 7,579 bytes |

**Interpretation.** Exa remains a good first choice when latency matters.
Firecrawl found the same number of targets and supplied structured
destinations in smaller responses. It is the strongest second candidate
in this sample. Response bytes measure neither excerpt quality nor model
tokens. Timing excludes MCP startup, discovery, local consent, rendering
and model time. No account, model or private prompts were used. We did
not provoke a rate limit, measure correlated outages or observe a real
handoff. The small, repeated-topic sample cannot predict availability
or general search quality. Repeat on the [held-out set](../roadmap/phases/mvp-7/qualification.md#search-quality-and-cost).

## Compatibility and limits

| Candidate | Observed or documented constraint | Next step |
|---|---|---|
| [Exa public MCP](https://exa.ai/mcp) | A 429 can signal a free limit. A 403 may indicate a network access issue. The [initial check](web-search-2026-12-13.md#response-shape-and-admission) produced free text. | Prove that a trusted response classification survives the SDK and is bound to the actual search call. Treat untyped messages conservatively. |
| [Firecrawl public REST](https://docs.firecrawl.dev/rate-limits) | Daily per-IP limits apply to both requests and usage. A 429 does not establish the remaining daily balance or reset time. | Qualify the credential-free REST profile, service terms and output rights. Use a fixed search-only request without an extraction step. |
| [Parallel public MCP](https://docs.parallel.ai/integrations/mcp/quickstart) | The public endpoint supports search. The current tool failed local schema admission in the check below. | Keep out of the offered list until full compatibility is established. No ranking result recorded. |
| [Tavily keyless](https://docs.tavily.com/documentation/keyless) | A valid account key wins if both authentication modes are present. Limit responses can include human instructions. [Keyless error handling differs](https://docs.tavily.com/documentation/rate-limits) from keyed access. | Keep anonymous and keyed transports separate. Recheck relevance and structured failure handling before admission. |
| [Keenable](https://docs.keenable.ai/guides/keyless-access) | Public calls require application identification. [Terms](https://keenable.ai/terms) restrict third-party benchmark disclosure. | No public trial included. Establish permitted integration, storage and evaluation first. |
| [SearXNG](https://docs.searxng.org/dev/search_api.html) | An operator can enable JSON output. The instance passes searches to its configured upstream engines. | Offer a distinct operator-managed mode only after endpoint policy review. Never enumerate public instances for automatic failover. |

### Parallel discovery check

At code revision `848982a39`, initialize the documented
`https://mcp.parallel.ai/mcp` without credentials and request the live
tool list. Feed that result into the local build of
[`buildServerToolDefs`](../../packages/mcp/src/tool-mapping.ts) with
server ID `parallel` and only `web_search` allowed. Seven tools were listed.
The requested tool was skipped. Its optional `client_model` and
`session_id` properties used `anyOf`, which the [shared compiler](../../packages/shared/src/json-schema-compiler.ts)
rejects. The server also required an objective and a list of search
queries. No actual search was sent.

This is a local mapping check on one observed schema. It does not establish
that the service is generally unavailable. Preserve the complete schema
and admission rules. Do not erase unsupported properties, use a raw tool
call to bypass the mapper or silently switch to a legacy endpoint. A
future profile must disclose the objective and every query it would send.

## What provider order changes

A credential-first implementation can choose a paid account simply
because a key appeared. A rotating implementation can distribute even
successful requests across several independent recipients. Some designs
also try the next vendor on access denials and server errors. A preferred
first vendor alone does not constrain who receives the same phrase next.

A user-approved order with a narrow limit condition has a measurable
advantage for this use case. When the preferred service works, exactly
one search recipient sees the phrase. When it reaches an explicit limit,
another approved recipient can serve it. During a known wait, start at
the next allowed option. Record attempted and serving providers separately.
An anonymous limit can be shared with other people, so summing nominal
allowances cannot establish an individual entitlement.

Before any production trial verify the current [Exa terms](https://exa.ai/terms),
[Firecrawl terms](https://www.firecrawl.dev/terms-of-service), use of
returned material by the selected model, retention, attribution and
permitted integration at the intended scale. Treat service-side upstream
engines as a separate disclosure question. Choosing an endpoint establishes
only the first recipient.
