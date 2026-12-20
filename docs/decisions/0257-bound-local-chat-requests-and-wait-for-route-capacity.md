# ADR-0257: Bound local chat requests and wait for route capacity

- **Status**: Accepted
- **Date**: 2026-12-20
- **Related**: [Local-first design](../standards/architectural-principles.md#3-local-first-by-default), [approved routes](0186-provider-identities-resolve-to-approved-routes.md), [spending](0188-model-spend-uses-the-approved-route-and-records-its-basis.md), [account limits](0208-provider-account-limits-govern-uncapped-byok.md), [shared Savant window](0246-reserve-answer-space-on-the-reviewed-savant-connection.md), [provider admission](../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission)

## Context

The CLI sends instructions, tool definitions and retained messages with the
current prompt. On a reviewed local model, a short follow-up after declining
a write can take the serialized request past one byte per context token.
The user sees little recorded usage and an unexplained refusal. Separately,
a burst of delegated work can reach the physical request limit while a
foreground call or a sibling still owns a slot.

## Decision

Use the engine's input estimate with space for output and a separate
bounded transport allowance for a keyless, explicitly local chat model
with a verified operator no-charge price. Check that price again for
each quote. Retain the existing byte protection on charged, unpriced and
catalog routes. Applying the larger allowance to them could expose the
operator to charges beyond the basis used to admit the call. Dropping
tools or history to fit would silently change the request.

Allow governed generation to wait in a bounded queue for the same route
under its original deadline. Keep authorization and dispatch checks at
the physical start. Cancellation removes a waiting request. Raising the
concurrency limit would ignore the reviewed capacity. Retrying a failed
request could repeat work that already reached the provider.

Explain a local size refusal only from a trusted check. Keep the
disposition of earlier tool calls, including refusals, intact.

## Consequences

### Positive

- Short follow-ups can reach the reviewed local model without changing
  its token ceiling, price evidence or approval requirements.
- A burst can drain in order as capacity becomes available. Discovery
  and probes keep their immediate capacity checks.

### Negative

- An estimate may disagree with the provider tokenizer. Keep the hard
  byte ceiling and verify reported usage against approved limits.
- Queued work consumes time and memory. Bound the waiting list, honor
  cancellation and refuse stale admissions even when a slot opens.
