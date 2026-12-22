# ADR-0245: Preserve the origin of a delegated message across session readers

- **Status**: Accepted
- **Date**: 2026-12-18
- **Related**: [Local first](../standards/architectural-principles.md#3-local-first-by-default), [export](0026-session-export-to-workflow.md), [session history](0095-what-an-agent-session-remembers-across-turns.md), [display metadata](0123-restored-transcripts-use-host-recorded-display-text.md), [worker returns](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md), [recovery](0222-inspect-delegated-work-and-recover-without-replay.md), [recipient choice](0240-select-live-models-for-specialists-and-workflow-nodes.md), [session contract](../reference/contracts/agent-session-spec.md), [storage](../reference/shared-core/database-schema.md)

## Context

A worker can return a report to its parent in a user-role message.
Several results and a question can travel together. A person may also
choose a report to go with their next instruction. The role tells the
adapter where the text goes. It cannot say who supplied it or who may
receive it again. A reader that treats all of it as a prompt can create
a workflow step the person never requested.

## Decision

This refines what counts as a message for ADR-0026 and ADR-0095
and what ADR-0200 retains when a worker returns a result.

Use versioned parts in the closed session content contract. Record
positive origin for a person's instruction, separately from host-supplied
evidence. Keep a protected payload and its restrictions in the same
validated value. Removing the origin must leave no ordinary text that
a reader could use in its place. Bind each frame before batching to
its source, assignment, revision, purpose, intended recipient and
restrictions. Use stable historical identities that carry no authority.

Check retention before automatic delivery, tool-mediated inspection
and explicit attachment. Keep only a permitted, bounded, inert frame
in the parent exchange. Keep live routing wrappers out of that frame.
Construct any necessary references at the authorized send. Refuse
inseparable or unretainable data before use and preserve the draft.
A tool result remains transient. The receipt records structure. Keep
payloads out of display labels, scalar copies, command recall, titles
and logs. Never save grants, live handles, child transcripts or account
secrets. Write a retained exchange and its origin atomically.

Keep typed origin through the live engine, the session host and
the private persistence handoff. Bind it before folding adjacent
messages or measuring each attempt. A general event or an adapter
message cannot restore it. Authorize each output for its audience.
Protect echoes of live identifiers even in answers and summaries.

Carry the intersection of restrictions through answers, recorded
questions, tool interactions, summaries and further delegation. Include
results first seen inside an ordinary turn, including a status or control
call. Protect derived material even when written separately, as with
a compaction summary. Apply the combined restriction to a whole item
when attribution is inseparable. Keep interruption markers content-free.

A permitted return covers that delivery. For every later projection and
dispatch, check the current destination and purpose again, including
fallback, compaction, switching and resume. Keep authorized same-parent
work available. Indicate omissions and hold work that depends on withheld
evidence. Local history cannot revive permission. The
[ceiling on authority](../roadmap/phases/mvp-12/recovery.md#4d--reuse-a-result-deliberately)
for an attachment lasts one turn. A later instruction uses current
policy and still respects restrictions on earlier evidence.

Parse complete exchanges before selecting eligible content. Preserve
empty answers, interruption boundaries, tool identities, effect joins,
turn indices and compaction boundaries. Withholding text cannot bring
back a superseded summary or enlarge the memory window. Follow the
[export rules](../roadmap/phases/mvp-12/recovery.md#protect-attachments-during-ordinary-session-export)
for executable steps, embedded history and inherited agent grants,
including an empty tool list. Skip automatic steps and exclude direct
evidence. Keep separable instructions. Ordinary replies may quote a
source. Disclose that possibility and refuse export when a binding
restriction cannot be enforced.

Use the closed representation to reject affected transcripts on older
readers before resume or export. Check the complete history under the
writer claim before adoption. This protects writers that honor the
claim. [Active downgrade](../reference/shared-core/database-schema.md)
remains unsupported. Keep ordinary legacy messages readable. Labels
and matching phrases cannot prove who sent a message. Preserve genuine
typed lookalikes. When an earlier delivery is ambiguous, show the gap,
withhold the affected exchange and all untraceable derivatives from
reuse and refuse affected exports. Keep unrelated history available.

Before activating the producer, exercise old and current readers and
writers on isolated copies, stale adoption, interruption, damaged
derivatives and authorized replay. Include the [Q25 and Q29 rollback
and export checks](../roadmap/phases/mvp-12/verification.md#repeatable-integration-journeys).
Do not rewrite legacy history.

Storing an optional tag only in display metadata would let older readers
ignore it. Recognizing prose would let external text change the meaning
of someone's instructions. A second store would separate a message from
its restrictions during failure or recovery.

## Consequences

### Positive

- The engine, history readers and exporter share one interpretation.
- A model switch and a saved conversation confer no new rights.
- Ordinary workflow and provider messages keep their current contracts.

### Negative

- Opening a chat with the new parts requires a compatible reader.
- A reader can lose working context when live permission ends, even
  while a person can still inspect a local report.
