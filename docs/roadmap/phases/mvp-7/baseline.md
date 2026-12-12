# MVP-7 baseline and design evidence

> Status: Pre-implementation observations · Reviewed 2026-12-13 · [phase plan](../mvp-7.md)

## What can be demonstrated today

The baseline is `9709036f2` on `development`. The sources below are the
shortest routes to reproduce each observation about [tools](../../../glossary.md#providers--tools).
Recheck them against the integration revision before changing the associated tests.

| Question | Evidence at this revision | Design consequence |
|---|---|---|
| Can an authored chat see an unusable tool? | The [session-host test](../../../../apps/cli/src/chat/session-host.test.ts) named “the advertise-filter keeps http_request” expects the tool solely because egress is wired. [Session assembly](../../../../apps/cli/src/chat/session-host.ts) builds `chatToolPolicy` from command settings. [Configuration](../../../../packages/shared/src/config.ts) lacks the approved chat domain setting. | Supply real authority before exposure. Test the captured provider request with no domains, then with one permitted host. Preserve the authored snapshot in both. |
| Would wiring a key fix search? | [AgentSession](../../../../packages/core/src/engine/agent-session.ts) sets an empty per-call config. The [built-in](../../../../packages/core/src/tools/builtins.ts) requires a config-only endpoint. The [registry](../../../../packages/core/src/tools/registry.ts) takes that field only from trusted parameters. | A normal chat can fail before a provider ever answers. The historical 401 scenario assumes an endpoint has already been supplied. Test both missing configuration and rejected credentials. |
| Does the current GET match a search API? | `buildSearchUrl` appends `q` and optional `maxResults`. The [CLI egress arm](../../../../apps/cli/src/engine/tool-host/egress.ts) sends a generic Bearer header, can continue anonymously after lookup failure and returns status, headers and decoded body. [Assembly](../../../../apps/cli/src/engine/tool-host/assemble.ts) exposes an optional resolver. | A provider-specific request and response translation is necessary. A missing required key must stop before send. Keep the generic HTTP contract separate. |
| Is an HTTP grant a page reader? | The same built-in accepts write methods, headers and body. Its live preview names method and host. GET and non-GET already have different [effect handling](../../../reference/shared-core/effect-journal.md). | Provide a narrower schema and enforce it at dispatch. A page approval cannot authorize a custom request. |
| Does a more helpful card change authority? | [Chat policy](../../../../apps/cli/src/chat/chat-mode.ts) combines a tool-ID cache, a blank-preview exception and an Auto pass for egress. The [approval preview](../../../reference/shared-core/tool-registry.md) is host-only for HTTP. Search and generic MCP can be blank. | Separate once-only network review from both cache lookup and insertion **before** adding information. Keep the local full view separate from the event. |
| Will a new session describe the feature truthfully? | The [default prompt](../../../../apps/cli/src/chat/default-agent.ts) inherits a denial of network capability. The same module recognizes historical definitions. The session host separates the saved agent from the runtime grant. | Update the current prompt and per-turn facts, retain prior recognition fixtures and test authored lookalikes, old sessions and text-only models. |
| Can the built-in agent attach a remote server once the policy is approved? | [Attachment targets](../../../../apps/cli/src/mcp/attachment-target.ts) and the [attached client](../../../../apps/cli/src/mcp/attached-client.ts) specialize in stdio. The [SDK manager](../../../../packages/mcp/src/manager.ts) has distinct authenticated discovery and dispatch. [PR corrections](../mvp-9/pr-106-corrections.md#dispatch-usage-and-recovery) retain the network gate. | Approval is a prerequisite. Complete the [network path](network-mcp.md) and prove it through the management, model and transport boundaries. |

On 2026-12-13 the comparison through `248b4355f` still left the search
builder, chat grant, MCP mapping and attached client changes outstanding.
The [model resolution contract](../../../reference/shared-core/provider-and-model-resolution.md)
now distinguishes invocation-only account observations. Recheck the
exact eligible model deployment at delivery. An earlier listing, matching
display label or supported text stream gives no proof of tool support.

The later [Auto policy check](../../../analysis/auto-network-approvals-2026-12-13.md#local-check-at-3df14a3e8)
exercised repeated decisions separately from registration or transport.
Use the [integrated check](qualification.md#auto-interruption-test) to
demonstrate that eligible work actually completes without a prompt.

## Reproducible local check

The following existing suites ran on the baseline with Node 22.23.1,
pnpm 9.12.3, macOS 27.0.1 arm64, Apple M5 Max. The optional report enables
the otherwise skipped environment timing case. Use a temporary output file.

```bash
report=$(mktemp)
RELAVIUM_CONTEXT_HOST_REPORT="$report" pnpm exec vitest run \
  packages/core/src/tools/{builtins,registry}.test.ts \
  apps/cli/src/chat/{default-agent,chat-mode,session-host}.test.ts \
  apps/cli/src/engine/tool-host/egress.test.ts \
  apps/cli/src/commands/mcp-management.test.ts \
  apps/cli/src/mcp/{attached-client,management-view}.test.ts
cat "$report"
rm "$report"

RELAVIUM_MCP_VIEW_TIMING=1 pnpm exec vitest run \
  apps/cli/src/mcp/management-view.test.ts -t 'lists 300'
```

All 491 tests across nine files passed. The second command separately
exercised the [300-registration fixture](../../../../apps/cli/src/mcp/management-view.test.ts).
Its first local read took **111.19 ms**. The next 30 reads measured
**90.11 ms p50 and 100.48 ms p95**. The fixture uses a temporary operator
directory, a populated authority store and no credential retrieval. It times
the local projection only. The [session host fixture](../../../../apps/cli/src/chat/session-host.test.ts)
measured a paired p95 difference of 0.197 ms over 200 pairs with and without
request context and an injected empty tool host. It excludes tool initialization.

On 2026-12-13 at `248b4355f` the first command with the additional
`packages/mcp/src/{tool-mapping,schema-compiler}.test.ts` suites passed
**557 tests across 11 files** with the report enabled. The paired p95
difference was 0.265 ms over 200 pairs. This repeat covers the existing
registry, mapper and chat hosts. The [public schema check](../../../analysis/web-search-2026-12-13.md#response-shape-and-admission)
was separate from the offline suite. Neither proves the proposed network
attachment or search UI.

Those measurements motivate separate budgets. Re-reading the complete MCP
projection on every filter key would already cost more than the proposed
50 ms input budget. Retain a bounded display snapshot for filtering. Never
use that snapshot to approve a connection. Neither fixture measures a terminal
paint, provider response, remote discovery, Web feature or participant outcome.
The [MVP-9 measurements](../mvp-9.md#acceptance-and-evidence) still need
their own paired comparison, including memory.

## Search provider choice

[ADR-0215](../../../decisions/0215-offer-account-free-search-through-one-selected-route.md) selects one opt-in
search task for built-in chat. The [2026-12-13 study](../../../analysis/web-search-2026-12-13.md)
supports Exa MCP for a first public lookup. The [implementation guide](search.md)
keeps the choice independent of the chat model.

| User choice | Selected path | What must hold |
|---|---|---|
| Search without an account | [Exa MCP](network-mcp.md#search-without-an-account), only the reviewed search tool | D90 review complete, endpoint and schema qualified, every outgoing field disclosed, no key or payment. |
| Search with my key | [Exa Search API](web-execution.md#search-dispatch), fixed `type: auto` with highlights | Qualify the typed POST, charge handling and keychain binding. Measure this profile independently. |
| Read a page | [Direct GET](web-execution.md#reading-a-page) to a reviewed site | No search request, server attachment, search account or remote extraction service. |

The [API reference](https://exa.ai/docs/reference/search) describes
`auto` as balanced and `lite` as index-only. The keyed option targets
mixed release and reference lookups. The higher per-request cost buys
access to the balanced mode without guaranteeing freshness. Measure it
against the same quality floor as the public tool. Keep Lite outside
the shipped selection. A working MCP route cannot close 2.6.M and a
working API cannot close network MCP. A failed profile stays unavailable.
Revisit the decision before substituting a service or mode.

Before activation document permitted display, transmission to the selected
model, provider retention, derived answers, citations in saved messages
and export for each route. If rights are unclear, keep that path disabled.
Use synthetic results in CI. No shared service account, implicit LLM
subscription reuse, public instance rotation or funding by Relavium.

## Ways to reach the Web

| Option | What a user gains | Why retain or decline it |
|---|---|---|
| Relavium-owned search and a separately reviewed page read | The same consent, evidence and behavior on tool-capable models. A known URL needs no search account. | Selected. Requires a keyed API adapter, a guided MCP profile and a text extractor. [ADR-0037](../../../decisions/0037-engine-tool-execution-boundary.md) already separates the destinations. |
| LLM-native search | Less setup for a model that offers it. | Would change billing, routing, source evidence and provider portability. Outside [2.6.M](../phase-2.6-conversational-authoring.md#26m--the-first-class-toolbelt-breadth--rendering). |
| Search through a separate team MCP server | A team can expose its own documentation and search tools. | Keep as an independent explicit attachment. A server cannot borrow the search key or turn its URLs into page grants. |
| Default-allow `curl`, `wget`, `httpie` or `xh` | Immediate access if the binary exists. | Recommend **no** for built-in and authored agents under D49. Installed tools and flags differ across systems. A process grant has different request, credential, redirect, size and evidence semantics. An explicitly authorized command retains its own policy. |
| A browser or implicit link previews | Can render dynamic pages. | Adds subrequests, state and opaque delay. Explicit single-page reads keep the destination and progress visible. |

### Page extraction and interaction choices

- [HTTP semantics](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.1)
  inform the GET-only profile. A server can observe a read and a URL can
  contain [sensitive information](https://www.rfc-editor.org/rfc/rfc9110.html#section-17.9).
  Show the reviewed destination and keep query text out of logs.
- [HTML parsing](https://html.spec.whatwg.org/multipage/parsing.html) has
  multiple text and error-recovery states. A regex that strips tags is
  inadequate. Compare a CLI-only [streaming parser](https://parse5.js.org/modules/parse5-sax-parser.html)
  with a bounded tree on the same malformed, code-heavy and long pages.
  Prefer streaming for bounded memory if it meets the [extraction rubric](qualification.md#answer-and-extraction-quality).
  An ADR, dependency review and packaged proof precede adoption.
- The [CLI guidelines](https://clig.dev/#robustness) favor early feedback.
  Apply the W3C guidance on [focus return](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/),
  [status without moving focus](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html)
  and [actionable corrections](https://www.w3.org/WAI/WCAG22/Understanding/error-suggestion.html)
  to the terminal. Validate with the inline renderer and assistive technology.
  These are design inputs, with no web conformance claim.
