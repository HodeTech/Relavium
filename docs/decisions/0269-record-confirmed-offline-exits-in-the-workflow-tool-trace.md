# ADR-0269: Record confirmed offline exits in the workflow tool trace

- **Status**: Accepted
- **Date**: 2026-12-22
- **Related**: [Run detail](0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md), [Offline jobs](0267-run-project-tools-in-a-disposable-offline-linux-environment.md), [Workflow isolation](0268-scope-dependency-transfers-and-workflow-isolation-to-the-operation.md)

## Context

A tool can successfully report a failing test. The saved node view currently
shows only whether dispatch succeeded. An isolated workflow offers no other
durable indication of the test exit. The project controls console text and
can emit arbitrary messages. A summary cannot attest execution.

## Decision

Amend ADR-0140 section 4 with one optional integer, `offlineExit`, on a
successful built-in `run_command` result with a run ID and no attention
warning. Carry it to the matching paired, successful entry of the bounded
tool trace. Exclude session events. Keep the host observation out of the
model result, the replay journal and output mappings.
Record 0 through 255 only. Require an affirmative process host observation
from the direct workflow invocation after the checked private command exit
and verified job removal. The profile fixes the network to private loopback
and permits no publication for that invocation. The recorded exit implies
those conditions. Keep setup, failure to verify cleanup, cancellation,
replay and unpaired calls outside this observation. Never reconstruct the
field from stdout, arguments, a model response or an authored mapping.
Preserve the tool protocol's success and node outcome. In live and saved
command views display the private exit, including nonzero failures, without
painting dispatch success as test success. An absent field says nothing
about where a command ran.

Keep the existing fifty-entry and terminal-attempt limits. No new table,
new payload text, identities, inputs, package names, paths, command lines
or logs. Earlier logs stay readable. Older readers strip the optional key.
This observation conveys no authority and cannot be used for replay.

## Consequences

### Positive

An operator can distinguish the private test result from the tool delivery
when inspecting a completed workflow step without collecting output.

### Negative

An older client shows dispatch status alone. A missing or truncated entry
cannot establish success. A nonzero result can still be useful to the
agent and does not itself fail an entire workflow.

## Verification

Exercise real registry and engine dispatch, zero and nonzero exits,
unchanged older traces, malformed fields, replay, fake stdout and a saved
node reopened from local history. Check that existing host and session
outcomes keep their meanings.
