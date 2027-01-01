# Phase 2.7 decision register

> Review checkpoint · 2027-01-01 · [Workspace](README.md) · [Phase decision questions](../phase-2.7-agent-workflow-coordination.md#decisions-before-implementation) · [ADR index](../../../decisions/README.md)

Use this file to track the effect of a decision on implementation. Keep
the decision itself in its [canonical record](../../../standards/documentation-style.md#7-adrs-english-madr).
An open question or proposal grants no authority to change behavior.

## Decision template

### [Question to resolve]

- **Context** — [Phase section, affected packages and observed problem]
- **Current rule** — [Link the governing ADRs and contracts, including applicable amendments]
- **Required before** — [Operation or integration point that depends on the answer]
- **Options** — [Alternatives, trade-offs, compatibility and evidence needed]
- **Review** — [Decision owner, reviewers and any dedicated security review]
- **Disposition** — [Current state, date and authoritative link if resolved]
- **Impact** — [Affected dependency rows, tests, contracts and documentation]
- **While open** — [What remains unavailable and what is independently safe to evaluate]
- **Supersession** — [Link any later decision and identify assumptions to recheck]

## Decisions before integration · 2026-12-30

Codex has delegated decision authority for this phase. The
[decision questions](../phase-2.7-agent-workflow-coordination.md#decisions-before-implementation)
and [readiness assessment](implementation-readiness.md) govern the order.
The following choices scope the work. A new permission requires its own
reviewed ADR and canonical contract before use.

| Step | Choice and alternative considered | Gate |
|---|---|---|
| 1 · A | Use scripted streams and isolated data with exact identity checks. A timer or a count cannot prove collection. | Test-only, no new product decision. Separate simulated acknowledgements from actual requests. |
| 2 · B–D | Preserve project precedence and apply the default operator ceiling when absent under [ADR-0202](../../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md). Explicit zero stays meaningful. Use a bounded frozen input set for coherent reviews. Keep private working facts separate from notes. | See the dated clarification, [finite review admission](../../../decisions/0278-admit-finite-read-only-review-plans.md) and [task records](../../../decisions/0279-scope-live-assignment-guidance-and-facts.md). Check the actual reader and live permission before use. No group dispatch in this step. |
| 3 · E–H | Prefer lazy claims, existing [root accounting](../../../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md), reserved closing work and local verification. An assigned slot grants no right to send. | Resolve question residency, expiry, authority and exact seventh-start contingency. No implicit retry or wider audience. |
| 4 · I–K | Recompute affected selections against full allocation. Keep directed sharing one hop and blind work independent. Target recoverable evidence without automatic replay. | Decide peer permissions and retention before transfer or storage. Preserve [send-once outcomes](../../../decisions/0211-send-once-and-recover-by-operation-outcome.md). |
| 5 · L–N | One reviewed integration owner. Keep objective and tests distinct from [workflow YAML](../../../reference/contracts/workflow-yaml-spec.md). | Decide test custody before saving. Preserve separate preview, save and launch decisions and [producer profiles](../../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md). |
| 6 · O | Retain the simpler method when evidence is inconclusive. | Qualify each route and host separately. Production release remains under [ADR-0121](../../../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md). |

### Step 3 · Decisions after review

[ADR-0280](../../../decisions/0280-correlate-delegated-costs-and-nested-workflow-runs.md)
settles D52 for N and P. Preserve reversible history and the root money
owner. [ADR-0281](../../../decisions/0281-reserve-read-only-work-through-verification.md)
binds service, physical attempts and the consumer. The independent
review clarified the repair barrier, the effect of an explicit hold,
the one-probe reset, the exact version of a receipt and the distinction
between reading locally and consuming an answer in a model. Keep these
exercises isolated until [integration](dependency-matrix.md) is eligible.

[ADR-0282](../../../decisions/0282-review-child-work-and-retain-eligible-results.md)
applies to operator requests and the private result store. Decision
review separated question answers, approvals, live steering, local
inspection and any newly authorized continuation. The first storage
profile is limited to structured observations. It requires separate
consent. Preserve the level 1 default for ordinary workers. Check the
read-only projection before exposing any recovery claim.

[ADR-0283](../../../decisions/0283-compose-authored-workflows-under-the-root-run.md)
governs the authored P prerequisite. Preserve D57. A literal workflow
call has a distinct run and a durable parent dispatch. The reviewed
tree governs limits across calls. Admission version 3 keeps previous
readers out of recovery. Qualify both interactive producers separately
from generated work. The [syntax](../../../reference/contracts/workflow-yaml-spec.md#calling-another-workflow)
and [ownership](../../../reference/shared-core/database-schema.md#workflow-composition)
contracts are canonical.

[ADR-0284](../../../decisions/0284-review-generated-work-and-join-independent-children.md)
governs the generation and sibling prerequisites. A person reviews the
exact private invocation, destination, price limits, data and lifetime.
Keep standalone agent operations on the chat ledger and hosted graphs
on the workflow ledger. Sibling waits preserve position, assignment,
independent failure and question ownership. The generation sitting,
reader trials and latency checks precede exposure. See the
[analysis plan](implementation-plan.md#generation-analysis-plan).

[ADR-0285](../../../decisions/0285-resume-a-started-private-attempt-before-provider-entry.md)
distinguishes a started, proven unsent attempt from a fresh dispatch.
Preserve the original clock and the recorded spending state. A private
gate cannot restart an unfinished sibling without exact evidence. The
[writer guard](../../../reference/shared-core/database-schema.md#temporary-workflow-custody)
applies for the entire delivery period, including after release.

[ADR-0286](../../../decisions/0286-review-supplied-comparisons-in-the-foreground-chat.md)
covers the first operator review of a complete supplied collection.
One vote on the initial plan cannot activate a replacement. Show the
local calculation separately from independent coverage. Protect the
remaining spend on the same governor as foreground work and use the
originating worker tree. Keep live model admission gated by profile.

[ADR-0287](../../../decisions/0287-verify-one-review-input-in-the-root-session.md)
covers the optional root check after the local close. Keep the original
result and the new consumer separate. Require exact authorization and
verify the complete request after any parent compaction.

### Release, directed observations and recovery

[ADR-0288](../../../decisions/0288-allocate-independent-rechecks-across-a-pinned-release.md)
keeps the release selector separate from the original comparison and the
adaptive workflow. Test the conditional assignments, authority, actual
receipts and the 199-to-201 transition before enabling it.

[ADR-0289](../../../decisions/0289-deliver-one-reviewed-fact-to-named-readers.md)
requires independent original corroboration for shared premises. Use the
small reviewed audience first. Keep blind work separate and wider
synthetic routing out of live grants.

[ADR-0290](../../../decisions/0290-reopen-a-local-review-without-resuming-work.md)
requires a separately reviewed versioned manifest for group inspection
under the existing retention ceiling. Preserve original child accounting,
the old reader and the explicit two-read continuation. Do not resume group
work from the inspection view.

### Job controls, portable cases and integration

[ADR-0291](../../../decisions/0291-bind-job-controls-to-the-displayed-operation.md)
binds displayed choices to the exact owner and its live revision. Block
new spending at send time. Keep inspection and cancellation available
without new spending. Preserve in-flight settlement.

[ADR-0292](../../../decisions/0292-rehearse-portable-workflow-cases-without-launch-authority.md)
keeps the [optional cases](../../../reference/contracts/workflow-cases.md)
outside the ordinary workflow. Rehearse with the actual core under a
separate bounded admission. Keep both writes and actual use independent.

[ADR-0293](../../../decisions/0293-bind-integration-evidence-to-one-reviewed-candidate.md)
keeps one authorized editor and requires evidence for the actual tests on
the integrated candidate. Never pass uncertain work to another agent.

[ADR-0294](../../../decisions/0294-reorder-ready-sections-within-a-release-rotation.md)
separates the order of service from the release inventory. Require an
explicit move within one rotation and a separate resume action.

[ADR-0295](../../../decisions/0295-retire-a-worker-question-without-replaying-its-delivery.md)
keeps a retired card out of answer history. Scope its interruption to
the automatic delivery, preserve independent work and forbid replay.

[ADR-0296](../../../decisions/0296-verify-durable-predecessors-in-workflow-comparisons.md)
requires a checked durable predecessor for every comparison gap.
Keep transient activity out of local history.

[ADR-0297](../../../decisions/0297-review-additional-tests-with-a-blind-reader.md)
permits one predeclared pair of independent test readings in a separately
enabled live review. Reserve capacity at launch and require a fresh
decision to use it. Keep targeted checks and stored reviews separate.

[ADR-0298](../../../decisions/0298-stop-chat-spending-on-unknown-usage.md)
keeps a spending stop at chat admission and dispatch under operator
control. Preserve existing work and show incomplete replies on resume.
The [ADR-0117 amendment](../../../decisions/0117-a-denied-tool-call-returns-to-the-model.md#amendment--2026-12-31--protected-evidence)
distinguishes transfer refusal from a mode restriction.

[ADR-0299](../../../decisions/0299-verify-declared-tables-before-relying-on-a-summary.md)
keeps declared checks in the private editor. A calculation supplies
no independent review or launch authority.

### UAT follow-up · 2027-01-01

The [action register](remaining-action-plan.md#development-disposition--2027-01-01)
links the following decisions to tests and outstanding qualifications.

| Decision | Impact on this candidate | Preserved boundary |
|---|---|---|
| [ADR-0300](../../../decisions/0300-bound-a-direct-reader-and-explain-a-rejected-reply.md) and the dated amendments to ADR-0119 and ADR-0201 | A direct specialist can have a single-read allowance. A new width refusal can retain both counts | Ordinary tool grants and capacity are unchanged. No group launch, automatic retry or reconstruction of older counts |
| [ADR-0301](../../../decisions/0301-require-a-usable-text-answer-before-workflow-consumption.md) and its clarifications | Check fresh bindings before execution. Guard consumption and recheck stored evidence on an explicit required answer | Preserve ordinary empty results, existing checkpoint identity and the live JSON projection. No substitution of a human response for the agent |
| [ADR-0302](../../../decisions/0302-check-assigned-records-before-accepting-a-final-list.md) | Compare supplied observations and final selections separately against a local assignment | No change to data custody, dispatch or transfer. A match does not prove who collected the supplied records |
| [ADR-0303](../../../decisions/0303-finish-direct-launches-before-automatic-delivery.md) | Ask for consecutive launches during the user's turn. Restrict automatic batches of single-read results to status and text | No new launch authority, replacement reads or retries. Mixed batches retain the ordinary relay |
| [ADR-0304](../../../decisions/0304-separate-completed-direct-reads-from-new-assignments.md) | Keep completed direct reads separate from a new independent assignment | Preserve transfer checks when a result is reused. |

Earlier workflow, provider, grant, spending, publication and integration
decisions remain in force. Keep a new group tool, automatic expansion
and general workflow recovery outside this change. Neither a clean
review nor a controlled measurement promotes a new default.
