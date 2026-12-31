# ADR-0303: Finish direct launches before automatic delivery

- **Status**: Accepted
- **Date**: 2027-01-01
- **Amends**: [ADR-0300](0300-bound-a-direct-reader-and-explain-a-rejected-reply.md)
- **Related**: [ADR-0245](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md), [ADR-0203](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [ADR-0295](0295-retire-a-worker-question-without-replaying-its-delivery.md)

## Context

In [a second chat](../roadmap/phases/phase-2.7/delegation-turn-limit.md#ten-starts-and-ten-refusals)
the parent launched ten workers, ended the user's turn, then tried to
launch the other ten on an automatic return. Each model response fit
the width restriction. The second had no launch authority. A failed
specialist was also described as two attempts after a status read and
an automatic notification.

## Decision

A single authorized turn can contain several consecutive tool rounds.
Make that distinction explicit before planning and in a direct reader's
launch receipt. Finish the requested starts within that turn, rechecking
capacity and accepted identities from launch receipts before reading
reports. A report read can restrict onward transfer. When appropriate
collect reports with a bounded status wait after the final launch. An early stop is still final. Do not infer or
automatically run the missing launches.

During ordinary automatic delivery omit tools that only start new work.
Keep the existing dispatch checks and the permitted question relay.
When the entire automatic batch consists of returns from direct
single-read assignments, permit only an already granted status check.
An empty notification has no such classification.
Enforce that restriction at the offer and again before dispatch.
Classify the batch from the host's transient return records for the
immediate parent. No report text, restored origin or task name can
supply authority. A mixed batch retains the existing relay and ordinary
checks. A new human turn gets its own normal admission.

Distinguish a successful tool execution that returned incomplete data
from no execution or an unconfirmed answer. A partial result still
cannot satisfy an assignment. Count each accepted worker once. A status
observation and a later notice of the same assignment are not two
attempts.

## Consequences

### Positive

The planner can finish the launches before handing back control.
A batch of only these returns cannot
trigger a substitute root read or create another worker. Earlier work remains inspectable.

### Negative

A model can still stop early or choose an unsuitable source. If the
turn ends, fresh starts require human direction and remain subject
to all current transfer and admission rules. Keeping an open mandate
across automatic turns would let returned data influence new work.
Inferring a count from prose or replaying a refused batch would risk
unintended starts. No global ceiling, new tool or retry is introduced.
