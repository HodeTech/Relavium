# ADR-0292: Rehearse portable workflow cases without launch authority

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [Product constraints](../product-constraints.md#hard-constraints), [local-first](../standards/architectural-principles.md#3-local-first-by-default), [git-native workflows](../standards/architectural-principles.md#5-git-native-version-controllable-workflows), [Workflow validation](0023-strict-authored-yaml-validation.md), [admission ceilings](0086-absolute-admission-ceilings-on-authored-values.md), [ancestor visibility](0093-an-expression-sees-only-what-it-is-ordered-after.md), [admission profiles](0196-qualify-marked-workflow-admission-by-run-profile.md), [model authorship](0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md), [authored composition](0283-compose-authored-workflows-under-the-root-run.md)

> Amended 2026-12-31: [ADR-0296](0296-verify-durable-predecessors-in-workflow-comparisons.md)
> checks continuity of durable events across transient stream numbers.
> Every unexplained gap still prevents historical comparison.

## Context

[Phase
2.7.M](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#p27-m)
requires two entry paths. A person can design a comparison before any
conversation or extract a repeatable question after an investigation. A
well-formed graph can omit a producer, mislabel a value or compare the
wrong inputs. A successful earlier run can conceal any of these mistakes.
Keeping the conversation or its test responses in the workflow would also
change what a future recipient sees.

## Decision

Keep existing workflow schemas, producer contracts and run entry points.
Make [example authoring, rehearsal and
comparison](../reference/contracts/config-spec.md#local-workflow-review)
separate, opt-in preferences in the selected operator file. Use the
existing Settings writer under
[ADR-0172](0172-settings-edits-operator-preferences-one-row-at-a-time.md).
Honor an explicit `--config` even within a repository. Reject these keys
in repository layers. Use the invocation's pinned reader for all layers,
including its live startup-mode and budget observations. Report failed
validation, withdraw optional actions and preserve revocation. Bind one
set of choices from opening the menu through the end of that review. New
settings affect the next opening. Recheck authority for every read, write
and launch. No switch confers a file or service grant. Follow the
[rollback
procedure](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#rollout-and-rollback)
and remove all three preferences before using an older strict reader. Keep
a compatible history reader if the older version cannot safely open the
store. Add an optional, versioned local [case
file](../reference/contracts/workflow-cases.md) owned by the operator
beside the workflow. Only an explicit selection may load a case file. Use
a strict, bounded data format. The first portable profile supports
supplied numeric comparisons and deterministic decision scenarios over a
fixed inventory. Record the expected producers, direction, ordered source
bindings, required observations and expected disposition for each case.
Independent provenance is a separate assertion. A predefined case may
exercise admission refusal or the permitted skip of an unselected decision
branch. A case contains no executable assertion or action.

Use the same objective from Home and from an eligible conversation.
Require fresh inputs. Reconstruct only the accepted question, input
contracts and tests. Start from an independently entered objective.
[Attended
comparisons](0286-review-supplied-comparisons-in-the-foreground-chat.md)
and their [optional
replies](0287-verify-one-review-input-in-the-root-session.md) supply no
reusable rows, identities, prompts, outputs, receipts or grants. Use new
operator-specified public examples even when entering from a chat. Keep
session export and [sample
creation](0198-reviewed-text-drafts-can-be-tested-with-supplied-samples.md)
separate. Show removed capabilities and recipients. Refuse an equivalent
conversion where discovery, role selection, authority or dynamic behavior
cannot travel. A person may choose a narrower procedure by approving that
exact difference. Refusal leaves the original investigation intact.
Preserve existing export provenance, private workflow markings and
generated launch restrictions. Never reclassify a model-authored procedure
by copying it into a blank draft.

Separate preview, deliberate rehearsal, each file write and fresh
execution. Give each its own change detection and decision. Preview uses
the real parser, validator and run plan. Bound any reference read to the
declaring directory's admitted project and source policy. Apply generated
and composition restrictions before resolution. Review the exact
materialized candidate, including inlined references, before each save.
Keep unsaved cases in memory. Explain dynamic uncertainties. An unknown
producer stays unverified until a suitable test establishes it for the
stated case.

Rehearse in an isolated host with the existing scheduler, evaluator, input
checks, node rules and event contracts. Supply a fresh in-memory store,
controlled time and explicitly selected substitutes. Independently bound
work, elapsed time and cancellation. Keep evaluator deadlines. Refuse
missing substitutes before execution. Rehearsal has no ambient grants,
workspace mutation, inherited tools or credential and network services. A
substitute cannot satisfy a real charge, approval or independent model
check. Broader operator-authored graphs retain their normal preflight.
Unsupported rehearsal leaves that action unavailable.

Save the exact reviewed workflow through its existing write owner. Offer
case data as an independent optional write. Refuse writing in Plan. Use
the existing native admission and atomic no-clobber publication for both
new artifacts under the same parent checks. If either destination exists,
require a new revision or leave it untouched. A saved procedure grants no
permission to write cases. Validate size, public synthetic values,
destination and current bytes before each publication. Preserve existing
no-overwrite rules. Identify a partial save per file and refuse stale
retry. An adjacent case file cannot change discovery, execution or the
meaning of YAML. Reading, reopening, editing or comparing has no execution
side effects.

Bind rehearsal results to the exact definition and approved references,
accepted objective, case bytes, oracle revision, engine build and
substitution profile. Retain reports only in the local review session.
Invalidate on change, clear at closure or restart and reopen as untested.
Keep saved examples until their owner removes them. Do not add a new event
type, database record or rehearsal history. Run all applicable cases on
the same effective candidate before reporting a passing suite. Keep
missing evidence visible. Require independent expected outcomes, including
one-input perturbations where two equal values can conceal an incorrect
source. A run comparison checks scope and stable identities before
classifying changes. Removed, ambiguous or unavailable checks cannot
establish resolution. No comparison can start a repair.

For two explicitly chosen [historical
runs](../reference/contracts/workflow-cases.md#historical-comparison),
reuse the
[History](0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md)
projection and a separate bounded read of each frozen definition. Require
a manual local 1.0 history with the ordinary unmarked start and no
custody, private binding, metadata or composition. Cross-check identity,
the contiguous log and a matching terminal. A null admission column alone
cannot establish eligibility. Never disclose stored inputs or derive
semantic equivalence from the absence of a recorded difference. The two
reads can neither authorize a new execution nor resume either run.

We considered embedding examples in YAML and using previous outputs as the
expected values. Embedded examples could reach the model and change
existing validation. Recorded outputs alone preserve the original mistake.
A second graph executor would give unreliable results when authorization,
joins or skipping differ.

## Consequences

### Positive

The operator can inspect exactly what a procedure promises, diagnose the
first observed divergence and rerun its cases in a clean project. A
previously saved workflow requires no additional artifact.

### Negative

A procedure and its cases can be saved independently. Keep their
individual outcomes visible. A moved or edited definition needs fresh
validation. New assertion kinds and any unattended interchange need their
own compatibility decision. A green rehearsal says nothing about a live
provider's extraction quality.
