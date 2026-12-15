# MVP-7 search design for implementers

> **2026-12-15 · [ADR-0224](../../../decisions/0224-review-built-in-web-requests-at-use.md)**
> amends the original design below. In built-in chat on the
> [standard build](qualification.md#try-the-standard-build), public page
> reads and account-free search are available on demand. Earlier project
> restrictions and registered connections retain their scope. See the
> [current mode rules](../../../reference/cli/command-permissions.md#interactive-network-actions).

> Selected in [ADR-0215](../../../decisions/0215-offer-account-free-search-through-one-selected-route.md) · [Results and remaining gates](results.md) · 2026-12-15

Build the first vertical slice with a keyboard, a fresh test home, a
scripted chat model and a controlled MCP server. A person can choose
**Search the web**, review one public phrase, see where the answer came
from, then turn search off. They never have to type a server URL, edit
TOML, obtain a key, change models or learn the name of an MCP operation.
Repeat with the optional account and the same question. In [Auto](experience.md#4-auto-without-interruptions)
repeat both journeys with their setup complete. Require routine searches to
run without a manual step, including on a new chat.

Use the [interaction design](experience.md#search-setup) for the screens.
This page describes how to keep them consistent with execution. The
[mode matrix](../mvp-7.md#proposed-mode-matrix) and [qualification gates](qualification.md)
apply to both routes. The [D90 decision](../../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md) requires separate qualification for each route.

For the separate design question of sending a phrase to a second
service after a confirmed limit, see [Optional search backups](search-routing.md).
Keep that proposal outside the baseline implementation and tests.

## One task with distinct execution paths

| User intent | Model offer for built-in chat | Authority and result |
|---|---|---|
| Search without a prior decision | Host-owned `web_search` | Anonymous Exa MCP discovery only after admission. A saved Off or restricted choice blocks a return to this default. |
| Search with an existing guided attachment | One namespaced discovered tool for the selected `web_search_exa` | [Project attachment](network-mcp.md#search-without-an-account) with all normal MCP checks. Bounded untrusted text from the server. |
| Search with my key | The existing `web_search` | [Reviewed API profile](web-execution.md#search-dispatch) with an operator key binding. Structured hits from the JSON response. |
| Read a known URL | The restricted `http_request`, independently available | [Exact permitted destination](web-execution.md#reading-a-page). Only a successful direct read supplies page evidence. |

The first three rows are mutually exclusive for the guided feature. Neither
adds a generic `mcp_call`, a synthetic alias or a server-selected fetch.
Preserve the original tool definition and its effect identity. A separate
team server may also offer lookup tools under its own name and permission.
Keep those visible in MCP management. Turning off Search must describe that
boundary. An authored agent with `web_search` needs the keyed selection.
It cannot inherit the guided MCP attachment. A separately authored MCP
server keeps its existing policy.

## Ownership and change points

| Change | Implement once | Reuse and prove |
|---|---|---|
| Determine readiness | A pure resolver over the current project choice, binding, registry, mode, supported model operations, recipients and remaining allowance. Return one state and the next available action. | Both chat hosts, setup, `/agent`, `/permissions`, `/doctor` and the model offer agree. Local display performs no discovery, key read or request. |
| Prepare a call | Validate the public phrase and count. Freeze one validated request under the original tool identity, exact destination and revisions. Keep only a short-lived local handle in the UI. | An interactive review or Auto decision and the transport use identical values. A change invalidates the decision. Never reconstruct a send from screen text, a model reply or a cached status. |
| Send | The CLI owns service-specific mapping. Reuse [MCP discovery and dispatch](network-mcp.md#dispatch-and-revocation) or the typed [HTTPS search operation](web-execution.md#search-dispatch). | One native send admission under current authority. No second SDK, dispatch loop, callback from the renderer or search-specific LLM adapter. |
| Present results | A discriminated outcome carries the observed stage, provenance, completeness and a safe local action. Keep bounded evidence separate from its content-free receipt. | Both hosts render the same state. A truncated server excerpt cannot become a verified hit, a read or an empty result. |

Keep the resolver and generic admission logic platform-independent.
Give it closed, readonly inputs. A ready result distinguishes an exact MCP
attachment from a keyed profile. Fields for one route cannot appear on
the other. Keep wire parsing beside the host operation, handle unknown
responses explicitly and check every state exhaustively in TypeScript.
Use the existing [session tool filter](../../../../packages/core/src/engine/agent-session.ts)
and [registry](../../../../packages/core/src/tools/registry.ts). A ready
display snapshot supplies no dispatch authority.

### Project selection and failure recovery

Keep one revisioned choice of off, guided MCP or keyed search. It references
the exact approved record in the machine-local operator store. It can
narrow permission only. Follow [project precedence and withdrawal](network-mcp.md#complete-authority-and-management).
A guided attachment must remain restricted even if its project selection
is missing. Never rediscover it as a general attachment on restart.

1. Prepare the alternative without changing the current route. Show what
   is active while a new registration, tool selection or key is incomplete.
   A newly saved registration has no grant. Keep a newly prepared guided
   attachment inactive until its exact project selection commits.
2. At the idle boundary compare the expected project revision, destination,
   attachment or binding, policy and recipient set. Publish one new
   selection under the same local admission claim. A stale confirmation
   changes nothing. Discard obsolete pending confirmations and tool offers.
3. If a required proof is missing after partial publication, report
   **Needs review** and withhold search. Never restore permission from a
   previous selection. Preserve unrelated tools and the existing draft.
   A failed registry build leaves local chat usable. Offer **Refresh tools**
   explicitly, without resending the prior question.
4. **Turn off search** fences both guided paths for this project immediately.
   This includes Auto. Show any remaining MCP Auto approval and its
   separate withdrawal action. Switching away suspends use of that approval
   for guided search. Require a fresh explicit review before reactivating
   the project route. Preserve the exact MCP decision if still valid.
   Removing credentials or detaching a tool is a distinct operation.

A first-use registration can be operator-global while its guided attachment
is project-only. Never repurpose a general attachment or broaden one to
finish setup. If a conflicting active registration would expose the same
tool twice, show it and offer a separate review in MCP management. Do not
guess the operator's intent from a matching name or host.

### One request, one outcome

Track where the attempt stopped. A single generic “Search failed” loses
the distinction between a declined call and a request that consumed credit.

| Last observed fact | User action | Required developer assertion |
|---|---|---|
| Off, gated, incompatible, stale or over the local limit | Show the matching repair or next-turn limit | No search sent. An unsupported model gets no tool offer. |
| Approval declined or stopped before send | Keep working locally | No request or remote charge implied. Release unused reservation. |
| Remote send admitted, completion unknown | Inspect the attempt before trying again | Count the attempt once. No retry, alternate route or claim of cancellation at the service. |
| Explicit service refusal | Show account, network or rate-limit guidance | Preserve the choice. Only a valid retry time may be displayed. |
| Response unusable or result delivery blocked | Explain the completed attempt and possible cost | No fabricated zero results. No second request to repair delivery. |
| Usable evidence, partial evidence or a confirmed empty list | Inspect the source or refine the question | Record the route, evidence type and truncation. Zero hits requires a valid structured empty response. |

Keep setup discovery, optional account test, tool invocation and model
continuation as separate observations. A permitted check may consume
credits. A model continuation can fail after a successful search. Preserve
the live outcome for inspection. No automatic replay during repair.

## Preserve useful evidence within the budget

The [response check](../../../analysis/web-search-2026-12-13.md#response-shape-and-admission)
shows why a prefix alone loses useful alternatives. Apply the
[resource limits](web-execution.md#proposed-resource-envelope) to the
final escaped representation. Keep work linear in the bounded input.

- For MCP text, recognize the reviewed display layout only as a formatting
  hint. Reserve space for the provenance and truncation notice first.
  Keep up to five complete, short title and HTTPS URL lines in order.
  After the URL, allow an optional `Published` line and then an optional
  `Author` line, followed by `Text` or `Highlights`. Treat those labels
  as unverified text. The [live check](results.md#live-adapter-checks)
  illustrates the effect of a long first passage.
  Distribute remaining space across their excerpts before allowing one
  long passage to take the balance. Preserve the original associations
  and show omissions. Reserve a single separator after the label before
  dividing the excerpt budget. Never cut a link or split a Unicode scalar.
  A complete link earlier in the passage does not prevent a later cut
  between ideographs.
- If boundaries are ambiguous, nested, missing or out of budget, show a
  bounded text excerpt with **Unverified server text**. Suppress partial
  links. A forged header can resemble a real entry. The entire response
  remains a single MCP observation even with perfect formatting. Never
  mint hit IDs, infer counts, offer a domain grant or automatically visit
  a URL from it.
- For keyed results reserve space for the validated destinations before
  excerpts. Keep complete entries in provider order. If even the first
  destination cannot fit, report **No usable results within the limit**.
  Display the next step without silently increasing the model budget.

## Offline development loop

1. Start with [the current suites](baseline.md#reproducible-local-check).
   Use the same synthetic guide, query and model script in both hosts.
   Inject transport fixtures behind the existing host boundaries. Reject
   unexpected outside traffic in the test. No developer account, external
   service, personal home or provider response recording is necessary.
2. Exercise the resolver as a table. Change one fact at a time, then run
   the same rows through the real model request, action sheet, admitted
   target and rendered result. Assert destination, exact text and count
   in memory. Persist only the case name and content-free outcomes.
3. Give the MCP fixture a long first excerpt, separate query and objective
   inputs, an extra tool, changed schema, a false URL line and a throttle.
   Give the API fixture valid, empty, filtered, malformed, refused and
   late responses. Exercise cancellation before and after send on both.
4. Repeat with two operator processes switching and withdrawing the
   selection. Stop between writes and after admission. Assert recovered
   status, no dual offer, no stale new sends and no duplicate requests.
   Run the [integration matrix](qualification.md#integration-matrix)
   before a separately authorized live trial.

When changing a service profile, update its host mapper, bounded decoder,
review copy and synthetic fixtures together. Increment the profile revision,
invalidate affected reviews and rerun its independent gates. A new vendor
needs a separate decision about disclosure, cost, rights and quality.
Keep the set of supported routes closed for MVP-7.
