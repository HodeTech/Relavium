# ADR-0283: Compose authored workflows under the root run

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [Engine ownership](../standards/architectural-principles.md#1-engine-first), [authored composition](../roadmap/phases/phase-2.6-conversational-authoring.md#26p--workflow-composition-the-subworkflow-node--schema_version-11), [D57](../roadmap/current.md#wave-gating-decisions), [admitted definitions](0195-workflow-resume-retains-the-admitted-catalog-contract.md), [producer profiles](0196-qualify-marked-workflow-admission-by-run-profile.md), [run identity](0280-correlate-delegated-costs-and-nested-workflow-runs.md)

## Context

A workflow author needs to call another checked-in procedure with a
specific input and use its named results. Inlining the second graph
loses independent history and makes a pause ambiguous. A host that
loads the next file only when it reaches the call could execute bytes
that nobody reviewed. A new engine per call with independent limits
could spend the root budget repeatedly. A resumed parent that restarts
an unfinished call could repeat a paid operation.

## Decision

Introduce the opt-in 1.1 document reader and the executable
`subworkflow` node together. Preserve the 1.0 default for fresh files,
exports and older automation. Accept existing 1.0 documents unchanged
and retain historical reader exceptions. Reject the new node under 1.0
with a version hint. Keep `loop` reserved. Do not silently upgrade or
rewrite a file. The [format](../reference/contracts/workflow-yaml-spec.md)
owns mapping syntax and the migration note.

The first producers are explicit local `relavium run` and Home launches
of operator-authored project workflows. Require a new interactive review
of the full tree before each launch. The first profile has no transferable
receipt for unattended launch. Refuse composed starts in CI, JSON and
other noninteractive modes before any dispatch. Preserve existing
non-composed launches, including automation. Apply the same admission test
to a referenced definition before following any of its own references. Preserve D57. Runtime selection by a model could choose
unreviewed effects without a corresponding cost decision. Reject
composition from generated, private, inline, saved-name chat, managed
and model-selected producers before reference resolution. Exclude
existing v1 and v2 admission profiles. Reject managed provenance on
any descendant as well as the root. Keep the
existing restrictions through save, import, export, launch, retry,
resume and copied artifacts. A separate producer review must qualify any
expansion. Selecting a new version alone does not grant new authority.

Require one literal project file reference or an unambiguous catalog
identity per call. Resolve files relative to their enclosing definition
under the host's approved project root. Resolve ids through the same
root's approved workflow catalog. Keep the reference type explicit.
Refuse remote, computed, ambiguous and out-of-scope targets. Pin every
workflow, external agent and binding transitively before approval.
Include source identity, canonical location, reviewed bytes, mappings,
invocation settings, tool ceilings, route choices and effective limits.
Bind each occurrence separately. Reject canonical cycles, missing
bindings and excessive expansion before starting work. Count repeated
definitions once per invocation against the aggregate graph limits.
Apply the existing [admission ceilings](../../packages/core/src/limits.ts)
to each graph and the expanded total. Limit nesting to three child
levels and admitted definition bytes to 8 MiB in total. Bound reads and
reject excess bytes before parsing. Retain the exact admitted plan for
recovery. A changed plan needs a fresh launch. Recheck current access
and ownership even when executing an approved snapshot.

The first profile supports manual text and structured-data work with
the ordinary input, output, parallel and built-in merge nodes, human
gates and tool-free text agents. Existing sandboxed conditions,
transforms and custom merges retain their own execution and isolation
rules. The restriction on mapping expressions applies to the two maps
on the call itself. Resolve
operator-authored external agent files under the same project policy.
Every route in the complete ordered fallback chain must be an approved
text route within every ancestor's ceiling and the operator's reviewed
selection. Require effective empty tool grants at every level after
resolution and intersection. Refuse unsupported tool declarations,
MCP, automatic instructions, implicit project context, media input or
output and `save_to`. Reject declared secret and file-path sources,
including values derived from them, regardless of their runtime scalar
type. Apply these checks transitively before loading credentials,
opening any MCP service or committing a gate for new work. No broader
capability follows from a node appearing in an otherwise valid 1.1 file.

Core consumes only the frozen graph and host ports. Resolve inputs
from direct references to declared parent inputs and completed visible
ancestor outputs. Require one complete typed value per mapping. Allow
no interpolation, expression or computed path in either map. Enforce
the child's declared inputs, defaults and validation rules before
allocating work. Expose only named outputs of completed child output
nodes through explicit aliases. Preserve typed JSON, ancestor
visibility, conditional skips, missing-value errors and normal output
size checks. Keep each graph's expression scope separate. Do not
inherit parent messages, authority, implicit workspace context or
objects representing secrets or files through a value mapping.
Reject combinations that require a host capability the selected
composition profile cannot preserve before launch. Use the existing
[run plan](../reference/shared-core/run-plan.md) and scheduler.

Bind the parent node dispatch attempt to one child under a current
parent lease. Commit the immutable association, frozen invocation and
child start together before any child effect. An exact repeat joins
that child or reads its terminal outcome. A mismatch refuses. Maintain
independent event order, lease and journal ownership per run. Apply
[ADR-0280](0280-correlate-delegated-costs-and-nested-workflow-runs.md)
to `parentRunId` on each child lifecycle event. Reserve admission
contract version 3 for this composition profile. Require matching
creation metadata and a first-owned-event barrier for every participant
including the root and nested 1.0 children. Preserve the no-backfill rule.
An absent, changed or unknown required binding blocks adoption.
A child requires its active root and immediate owner.
Prevent direct adoption as an unrelated root through startup recovery,
automation, resume, outbox repair or a previous reader. A display event
cannot authorize recovery. Keep the database write barrier in force
while parked. Test both a newly opened and an already open predecessor
writer against the migrated database. Require a compatible reader,
a separate D64 security sitting and passing predecessor tests before
activating either producer.

A call waits for its child without holding a physical request slot.
Persist the dependency and its child identity before suspension or
release of ownership. Restore a wait from its bound
child on reopen, including a crash between child completion and parent
acknowledgement. Reconcile existing effects before any further dispatch.
Never infer permission to rerun from missing output. Route a human gate
to the exact run, node and pending request with its original deadline.
Recheck enabled dispatches before committing the answer. Keep this gate
distinct from a child wait and a blocked dispatch. A changed catalog
parks new dispatch without losing the child wait or preventing eligible
settlement of accepted work. A terminal result can be collected from its
verified binding. Only the current fenced owner may release or abandon
a wait. Abandonment fences new work, propagates stop, reconciles pending
effects and releases ownership without converting them into successes.
Join all required children before declaring success. A missing mapped
output, cancellation or failure cannot produce a successful call.
Fence admissions before stopping a branch. Drain started work and
preserve late settlement. Preserve the ordinary workflow failure policy.

Use one admission path for the tree. At each physical attempt reserve
capacity atomically under every applicable ancestor and local ceiling.
Treat every pending reservation as occupied for siblings. Apply
[resource governance](0028-workflow-resource-governance.md) per owner.
Any failure refuses the attempt. Otherwise obtain every required pause
decision before proceeding and preserve each applicable warning.
Revalidate the whole set after each wait. Bind an
[allowance](0097-a-budget-approval-is-an-allowance-not-an-exemption.md)
to the exact limiting owner and approved descendant dispatch. Preserve
the original debit through recovery. A child cannot raise an ancestor
cap or spend an allowance issued to a sibling. Test cap-one nesting and
two siblings competing for the last eligible call. Recheck
route, effective grants, time and remaining budget. Keep the earliest
deadline. A waiting or paused branch cannot reset limits. Carry
unknown usage and conservative commitments separately from realized
charges. Restore per-owner absolute totals, count each once and retain
the original unit of each price. Child failures, repeated callbacks and
reopen cannot move a charge to another attempt. Report consumption
and pending outcomes under the original run.

## Consequences

### Positive

A reviewer can trace an output to one admitted graph and child attempt.
Unchanged workflows keep their existing version and behavior. A gate
or lost callback can be reconciled under the original owner.

### Negative

Approval needs the entire dependency tree. Bound expansion and show
the affected definitions and limits before launch. A damaged snapshot
or unsupported reader can prevent continuation. Preserve authorized
history and offer an explicit new run only after reconciliation.
Requiring stable ownership narrows the available launch routes.
Keep unsupported producers explicit in preflight and the manuals.
