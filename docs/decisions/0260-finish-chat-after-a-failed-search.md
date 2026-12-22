# ADR-0260: Finish chat after a failed search

- **Status**: Accepted
- **Date**: 2026-12-21
- **Related**: [Local first](../standards/architectural-principles.md#3-local-first-by-default), [Web limits](0225-keep-web-evidence-at-the-turn-limit.md), [route changes](0247-keep-refused-or-uncertain-actions-from-switching-tools.md)

## Context

A single model response can request several searches. When a search
returns an error or unreadable data, the host closes Search for this
turn. Removing Search from later offers cannot recall the remaining
calls in that batch. Treating the first skipped call as a fatal error
leaves the person without an answer even when usable results arrived.

## Decision

Keep Search closed. In interactive chat, when a search returned a
definite failure and the host refuses a subsequent search locally for
that reason alone, return [fixed feedback](../reference/shared-core/built-in-tools.md#refusals-that-return-to-the-model)
to the model. Ask it to answer with what it has and explain any gaps.
Apply the same tool identity, recipient, argument withholding, pairing,
history and budget rules as for a local limit. Keep the two reasons
distinct. A skipped request cannot prompt, spend credits or supply evidence.

Keep the original failure visible. Only trusted classifications may
describe the cause. Never echo a service diagnostic. An uncertain send,
cancellation, stale authority or changed recipient retains its own
handling. Preserve the pause on commands and attached tools. Leave
workflows and unattended runs unchanged.

Retrying could duplicate a charge. Changing services would change who
receives a query. Ending the turn on a local refusal would force the
person to repeat the instruction and possibly the earlier searches.

## Consequences

### Positive

- The person can get a partial answer with explicit gaps without
  sending another query or approving a different route.

### Negative

- Finishing still uses model budget. Keep the ordinary tool round and
  correction limits, including when the model repeatedly asks to search.
