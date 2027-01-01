# Phase 2.7 implementation readiness

> Review checkpoint · 2026-12-31 · [Workspace](README.md) · [Phase ownership](../phase-2.7-agent-workflow-coordination.md#dependencies-and-phase-ownership)

Record what the implementing agent can establish on the inspected revision.
Separate observed behavior from design intent and prior qualification.

For [ADR-0304](decision-register.md), the later Activity and agent changes
and the two reviews of `24bd72070`, see the [implementation log](implementation-log.md)
and [follow-up](pr-118-follow-up.md). Earlier assessments retain their original scope.

## Assessment template

### [Workstream or capability under assessment]

- **Inspection** — [Agent, date, revision, relevant local differences and environment]
- **Required behavior** — [Phase section and the specific question being investigated]
- **Existing ownership** — [Package, earlier phase or other authoritative record]

| Capability | Source and test paths | Observation and evidence | Gap or uncertainty |
|---|---|---|---|
| [Behavior] | [Relative links] | [Command or inspection, actual result and limits] | [Missing behavior or unverified assumption] |

- **Reuse** — [What can be retained, extended or verified without a second implementation]
- **Constraints** — [Compatibility, permissions, data lifetime, supported hosts and resource limits]
- **Readiness judgment** — [What can proceed, what is blocked and the supporting evidence]
- **Follow-up** — [Link affected dependencies and decisions, identify who can resolve each gap]
- **Recheck trigger** — [Change that would invalidate this assessment]

## A through O · Inspection on 2026-12-30

Codex inspected clean `development` at `b58297aca0ec6f1c37ec2b1dbbfe1116e8de8d7c`
on macOS arm64. The [experiments](../../../analysis/agent-workflow-improvement/README.md)
predate this checkout. Reproduce them before relying on their counts.

| Capability | Owner and evidence | Finding and consequence |
|---|---|---|
| A–B · Request | [Intent](../../../../apps/cli/src/chat/work-mandate.ts), [limits](../../../../packages/core/src/limits.ts), [config tests](../../../../apps/cli/src/config/resolve.test.ts) | A response admits at most 16 calls. The default live count currently applies only after repository resolution. Exercise the absent-operator case before correcting it. |
| C–D · Child | [Factory](../../../../apps/cli/src/delegation/session.ts), [session tests](../../../../apps/cli/src/delegation/session.test.ts) | A real child has its own tools and conversation. Capture actual requests. A parent offer cannot establish a child grant. |
| E–G · Return | [Host](../../../../apps/cli/src/delegation/host.ts), [retention](../../../../apps/cli/src/delegation/agent-retention.ts), [delivery tests](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts) | Separate live, held and retired records. A worker can finish without a later eligible parent projection. Trace identities through both hosts. |
| H–J · Verification | [Assessment](../../../../packages/core/src/engine/deliverable.ts), [origin](../../../../packages/core/src/engine/session-evidence.ts) | Structural coverage cannot decide the truth of a comparison. A single list is bounded. Check each occurrence and the whole inventory independently. |
| K–L · Continuity | [Usage](../../../../packages/db/src/session-usage-receipt.ts), [activity](../../../../apps/cli/src/delegation/worker-activity.ts) | An accounting entry or display row cannot restore a grant or prove recoverable results. Test expiry across reopen. |
| M–N · Repeatability | [Engine tests](../../../../packages/core/src/engine/node-handlers/node-handlers.e2e.test.ts), [workflow schema](../../../../packages/shared/src/workflow.ts), [command isolation](../command-isolation.md) | Authored 1.0 handles a fixed comparison. Nested execution requires P. Recheck user edits and actual test selection at integration. |
| O · Qualification | [Previous results](../mvp-12/results.md), [release](../mvp-10.md) | Neither prior package checks nor a scripted stream qualifies a new route or capacity. |

Recheck on a reader, policy, limit, host or storage change. The isolated
baseline can proceed now. See [dependencies](dependency-matrix.md) and
[decisions](decision-register.md) before enabling a new operation.

## Reviewed implementation · 2026-12-31

Start with the [review checkpoint](README.md#review-checkpoint) for
the current evidence and the [decision register](decision-register.md)
for authority. The inspection above records the starting point.

- The controlled team checks validate the declared jobs through the
  [installed drivers](qualification-results.md#o--independent-installed-replay).
  Their injected transports cannot establish commercial model limits.
  Reopening returns eligible evidence only.
- [Portable examples](qualification-results.md#m--saved-examples-on-a-clean-installation)
  have separate creation and rehearsal controls. [Recorded decisions](qualification-results.md#m--parked-decisions-on-two-connections)
  and [effective workflow references](qualification-results.md#m--external-grants-and-durable-stream-gaps)
  require their own history checks. Keep the [model-backed comparison](qualification-results.md#m--checked-source-fields-and-recorded-gate-intervals)
  open.
- [Remaining qualification](README.md#what-remains-before-acceptance)
  determines whether these profiles can expand. Preserve the explicit
  operator choices and the documented rollback path.
