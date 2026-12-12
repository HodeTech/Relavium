# ADR-0213: Validate native model pages before publication

- **Status**: Accepted
- **Date**: 2026-12-12
- **Related**: [ADR-0064](0064-live-model-catalog.md) (supersedes only the Gemini list transport in sections 3, 8 and 9 and the lifetime amendment), [ADR-0011](0011-internal-llm-abstraction.md), [ADR-0212](0212-preserve-operator-intent-across-provider-refreshes.md)

## Context

The original Gemini SDK listing path in ADR-0064 cannot establish that a
page was present. Its pager maps a missing collection to an empty array.
A syntactically valid second response without a models field can therefore
replace an account's complete list with a partial observation. The
[installed SDK](../../pnpm-lock.yaml) also lacks a per-client fetch hook
for this call. The other native SDKs
expose a fetch hook but normalize incomplete pages too.

## Decision

Validate the response envelope and decoded size before a native SDK can
interpret a successful listing. Keep the existing injected fetch boundary
on Anthropic and OpenAI-compatible clients. For Gemini discovery alone,
use the fixed official [model list](https://ai.google.dev/api/models)
inside the adapter over the platform fetch implementation. Use the same
public host, [v1beta pagination contract](https://generativelanguage.googleapis.com/$discovery/rest?version=v1beta)
and header-only key transport. Refuse redirects. Keep generation, media
and job status on the official SDK. Preserve the injected Gemini transport
for qualified hosts and tests. No new dependency or network origin.

A page must belong to the same live account until collection ends. Retain
the original invocation through body consumption. Stop further requests and discard collected
rows if the connection changes. The [discovery contract](../reference/shared-core/llm-provider-seam.md#model-discovery--the-listmodels-capability-adr-0064)
defines transport behavior. Apply the [account refresh rules](../reference/shared-core/provider-and-model-resolution.md#account-discovery)
for publication. A returned list alone never proves access to a deployment or
loss of access to an omitted model. Keep SDK types and raw responses
inside the adapter and retain the [existing stack](../tech-stack.md).

An SDK-only check after mapping would still accept an omitted array and
allocate the unbounded body. Replacing global fetch would affect unrelated
requests. Replacing every SDK endpoint would duplicate authentication,
retry and wire behavior beyond the one operation that needs it.

## Consequences

### Positive

An explicit empty result stays distinguishable from missing evidence.
A refused or incomplete page invalidates the whole refresh. Discovery
does not need to initialize the Gemini generation client.

### Negative

Relavium owns the small Gemini listing contract. Keep recorded offline
cases for pagination, abort, schema drift and error classification. The
other SDKs parse a bounded response again after validation. Review that
cost and repeat conformance when their page contracts change.
