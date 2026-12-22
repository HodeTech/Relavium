# ADR-0247: Keep refused or uncertain actions from switching tools

- **Status**: Accepted
- **Date**: 2026-12-18
- **Related**: [ADR-0117](0117-a-denied-tool-call-returns-to-the-model.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [ADR-0215](0215-offer-account-free-search-through-one-selected-route.md), [ADR-0224](0224-review-built-in-web-requests-at-use.md), [Tool choice](../roadmap/phases/mvp-12/tool-choice.md), [Command permissions](../reference/cli/command-permissions.md)

## Context

A chat may offer both direct commands and attached server tools. A
person who declines one request reasonably expects the same action
to stop. After a timeout even the host may be unable to tell whether
an operation took effect. The executable name, the server's description
and the model's explanation cannot establish equivalence or absence of
an effect. Two calls in one reply can encounter the same problem.

## Decision

Prefer a direct command for equivalent tasks in the built-in chat
when both routes are eligible and no choice has been made. A preference
grants nothing. Keep each dedicated tool's policy. Keep authored
prompts and the current failure feedback, bounded corrections and
workflow behavior.

Keep a request scoped to the built-in root. When it has a choice of
commands and attached MCP, pause **both** general routes if a refusal
or an unresolved outcome makes a repeat possible. Include a different
executable or arguments, a sibling service tool and a change of server.
Use the model's actual offers after mode, grant and runtime filtering.
Retain the offers and the refusal across the request. A withdrawal
cannot erase a route already offered. Check a refusal again before
a second route that only becomes available later. Preserve ordinary
recovery when a request has only one general route. Exclude commands
started directly by the person with `!`. In either case a declined
or withdrawn built-in Web request must also prevent a general route
from repeating it. Preserve dedicated Web review and one selected search
service. An independently permitted inspection through a dedicated
reader can still help the person check the outcome.

For these general routes use trusted dispatch observations. Include
permission, policy and confinement refusals, revoked access and
uncertain execution such as a timeout, failed start after admission, unknown or unsuccessful
exit, failed server result or partial delivery with unknown effect.
A normal return from the dispatcher can still contain such a result.
Do not classify intent, charge or completion from output text. A
shortened display, malformed arguments, successful confinement or an
unrelated tool denial alone do not trigger a pause. Keep
the established distinction between fatal faults and recoverable
feedback. Leave the effect journal and exact denial replay rules intact.

Apply the pause before another review or dispatch, including the next
call of the same reply. Retain it through model corrections, automatic
worker deliveries, pauses and settings changes. Only a fresh instruction
from the person can release it. Require deliberate submission of
the person's own instructions after the pause. This can include a
manual release of waiting text. Automatically sending a queue does
not qualify, even when the person typed more while waiting. A status
message, attached data alone, a restored turn and a question answer
do not supply a new instruction. A new request still needs to meet
every independent authorization rule. For a held
call use fixed feedback without disclosing arguments, local state or
private targets. Tell the person what is paused and how to proceed.

If the host can establish a missing program or unsupported operation
before dispatch, the model can explain the option of an independently
eligible equivalent read. A missing program, a denied path and a host
inspection failure that share a single outcome do not establish that
fact. Keep that refusal intact. Never probe or run an alternative
automatically. Ask for a fresh choice before changing recipient, account,
data, possible charges or an explicit selection, or attempting a write.
Include the refusal and timeout cases in the
[controlled journey](../roadmap/phases/mvp-12/verification.md#repeatable-integration-journeys).

A prompt alone leaves enforcement to the model. Comparing tool names
or matching command arguments to free-form server fields misses many
equivalent effects. Blocking all work after a refusal would also prevent
the user from receiving an explanation or a permitted local inspection.

## Consequences

### Positive

A request that offered both routes cannot silently switch after a
refusal. Declined or withdrawn Web requests keep the same protection.
The permission checks remain with their existing owners.

### Negative

An unrelated operation, including one after a failing test command,
can also pause in a chat with both routes. Explain the reason
and the next available action. Any more selective pairing needs a
trusted mapping of effect, destination and account. Keep the hold
small and independent of the size of command output.
