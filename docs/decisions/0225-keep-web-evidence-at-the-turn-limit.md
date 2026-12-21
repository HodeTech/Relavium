# ADR-0225: Keep Web evidence at the turn limit

- **Status**: Accepted
- **Date**: 2026-12-15
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [Denied calls](0117-a-denied-tool-call-returns-to-the-model.md), [Web at use](0224-review-built-in-web-requests-at-use.md)

> **Amended 2026-12-15 by [ADR-0226](0226-make-web-turn-limits-optional.md).**
> The Web limits are now opt-in. The exhaustion behavior still applies.

> **Amended 2026-12-21 by [ADR-0260](0260-finish-chat-after-a-failed-search.md).**
> A later search skipped after a definite failure can also return fixed feedback.

## Context

In both Ask and Auto, the maintainer saw three completed searches
followed by a fatal permission error and no answer. One model response
can request more calls than remain in a turn. Removing an exhausted
tool from later offers cannot prevent that batch. Raising the limit
would postpone the same failure and could spend more account credits.

## Decision

Apply [ADR-0117](0117-a-denied-tool-call-returns-to-the-model.md) to the
local search and page counters in interactive chat. Tell the model the
limits up front. When search is needed, start with one focused query.
Keep the [existing allowances](../roadmap/phases/mvp-7/web-execution.md#proposed-resource-envelope) and
hide an exhausted capability on later requests. Refuse each excess
call before approval, connection or charge. Report a fixed, target-independent
error for that call so the model can answer from earlier results and
state any gaps. Preserve the normal correction and tool-round budgets.

These calls never went through disclosure review. Replace the refused
arguments with an empty object in the active model conversation. Keep
the call and result paired, including any provider continuation token
under [ADR-0090](0090-a-continuation-token-rides-the-part-it-belongs-to.md).
Record a content-free denial. Keep recipient checks before each handoff.

Only the trusted host can identify exhaustion. Recover only if the
local counter is the sole reason for refusal. A stopped search route,
cancellation, changed authority or uncertainty about a send takes
precedence and retains its own handling. Never retry the skipped request,
change the search route or turn exhaustion into an approval. Leave
workflow and unattended execution unchanged.

## Consequences

### Positive

- The person can receive an answer without another message, an extra
  approval or another search. Account limits keep their meaning.
- A denied call cannot become evidence of a search or a page read.

### Negative

- A model can still request a hidden tool. Each unproductive round
  consumes the existing correction budget. A model call to finish the
  answer also consumes the normal model budget.
- The provider sees a refused call with redacted arguments. Keep the
  original identifiers and order and test mixed responses and retries.
