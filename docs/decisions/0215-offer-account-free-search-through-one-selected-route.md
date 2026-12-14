# ADR-0215: Offer account-free search through one selected route

- **Status**: Accepted
- **Date**: 2026-12-13
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [ADR-0037](0037-engine-tool-execution-boundary.md), [ADR-0041](0041-external-action-governance-seam.md), [ADR-0112](0112-chat-network-grants-and-onboarding-state-are-operator-owned.md), [ADR-0193](0193-mcp-registration-and-default-agent-authority-are-separate.md), [MVP-7](../roadmap/phases/mvp-7.md).

> Amended 2026-12-14: [ADR-0224](0224-review-built-in-web-requests-at-use.md) changes built-in interactive Web availability and approval at use. Other scopes retain the decisions below.

## Context

A developer checking a release note may already know the URL. Someone
looking for the guide should be able to try search without creating a
second account. Neither should have to choose a protocol or change chat
models. Search can disclose project information, consume credits and
return excerpts that look like pages the agent opened.

In the [bilingual pilot](../analysis/web-search-2026-12-13.md#public-documentation-lookup-trial)
the public Exa MCP tool placed the target page in the first five on 12
of 12 requests. The other anonymous route managed 5 of 12. This small
sample supports a design choice for developer documentation. It gives
no assurance about general relevance, availability or the keyed API.

## Decision

We will offer **Search the web** as one opt-in task in built-in chat.
Start with **Without an account** using Exa's hosted MCP search tool.
Keep **With my search key** as an explicit alternative using Exa Search
API through the existing `web_search` built-in. Use the API's balanced
`auto` search type for mixed documentation and release queries. Hold that
choice fixed across calls. Offer **Read a page** independently for known
URLs through the restricted `http_request` path.

Keep search off on a new project. The operator selects at most one
guided route per project. Switching requires review. Never switch on
credential discovery, account changes, failure, throttling or model
fallback. Show the recipient, possible use of credits and the result's
origin. The model cannot select a search account or a different backend.

Share the task, request review, limits and evidence presentation. Preserve
the separate [MCP attachment](../reference/shared-core/mcp-integration.md#built-in-chat-agent-attachments)
and [built-in tool](../reference/shared-core/built-in-tools.md#config-only-parameters)
identities through admission and dispatch. Keep authored grants independent.
A known URL never triggers a search. A search result never permits a read.

This decision selects the product design. The [D90 network-policy review](../roadmap/current.md#wave-gating-decisions)
remains open. Network activation, the new keyed request and its effect
classification, custody, service rights and the [qualification gates](../roadmap/phases/mvp-7/qualification.md)
still require their own evidence and decisions. This ADR grants no access,
adds no dependency and changes no shipping contract.

We considered a single keyed API for all users. It gives structured
results but puts account setup before the first lookup. A single MCP
route would leave the built-in and authored search obligation unmet.
The cheaper Lite API profile is index-only. Prefer a balanced profile
for the optional keyed route and measure freshness, latency and cost
independently. A model-native route couples access and billing to the
selected model. A relay shifts query custody and cost to Relavium.
Rotating anonymous services sends data to another recipient on failure.
The [service comparison](../analysis/web-search-2026-12-13.md#candidate-services)
records the remaining options.

## Consequences

### Positive

- A first lookup needs no search key. A known site needs no search service.
- Changing chat providers preserves the user's search choice. Result
  delivery still depends on the reviewed model recipients.
- The host reuses MCP and HTTPS controls. No provider SDK, service
  credentials or provider selection logic enter the model interface.

### Negative

- The two routes share one service operator and may fail together. Keep
  local chat and permitted direct reads available. Report limits honestly.
- MCP discovery adds delay and text results can lose structure. Measure
  setup separately and label unverified suggestions in the live view.
- Two invocation paths can drift. Require the same [offline scenarios](../roadmap/phases/mvp-7/search.md#offline-development-loop)
  at both entry points plus transport-specific tests for each path.
- Account use can cost money. Require explicit selection and review of
  potential charges. A key is never a retry mechanism.
