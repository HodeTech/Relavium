# A coding task that crosses a package boundary

> Proposed developer journey · 2026-12-29 · [Index](README.md) · [Terms](../../glossary.md)

A developer asks, “Why did this project get 100 workers when I expected 20?
Show me the behavior before changing anything.” Later they may choose a
policy and ask for an implementation. This scenario builds on the
[observed configuration matrix](experiments-2026-12-29.md#confirm-what-controls-the-number-of-live-workers).
Everything after the initial finding is a design exercise. No policy change
has been made.

## First turn — investigate

An investigator can resolve the first question by comparing
[configuration resolution](../../../apps/cli/src/config/resolve.ts),
[tests](../../../apps/cli/src/config/resolve.test.ts),
[documented precedence](../../reference/contracts/config-spec.md#delegation-and-budgets--phase-26n)
and [ADR-0202](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md). If more help is useful, split two independent readings. One
agent describes the rule a developer would infer from the docs. Another
works from the resolver and cases without seeing that opinion. Give both
the same distinction between a live worker limit and a physical request
limit. No access to an actual provider or any account settings is needed.

```text
Worker limit · Explanation only                          No files changed
                       Project absent    Project 100    Project unlimited
Operator unset                20              100             Unlimited
Operator set to 20            20               20                    20

The project supplies the value when your preference is absent.
An explicit ceiling of 20 survives both project settings.
Open source     Compare the policy     Review a proposed change
```

Explain that “Unlimited” refers to this particular ceiling. Other capacity
and budget checks still apply. Changing the local preference is a distinct
operator action. The product should make each setting's source inspectable.
A project expecting today's fallback behavior could see less concurrency
after a change to the default. This is why a maintainer policy decision
belongs **before** a patch.

## Second turn — implement the decision

Suppose the maintainer chooses a protected default of 20 and preserves an
explicit unlimited choice. The root records the intended exceptions, the
current source versions and the requested verification. It can present
the proposed change against the observed table. Only the two cells in the
first row with project 100 and 0 should change in the original 16 cases.
Both become 20 under the proposal. Explicit operator 0 continues to permit
100 or no ceiling for those projects and still respects a project limit of 4.
Test the workspace layer and combinations of project and workspace separately.

| Parallel investigation | Required output | Dependency for implementation |
|---|---|---|
| Policy reader | Default, explicit positive value, explicit zero, layer precedence and an example that would change | One agreed decision with migration implications |
| Runtime reader | Exact resolution point and other callers of the same helper | Preserve depth and cost/token behavior. A shared helper change may affect unrelated settings |
| UX reader | What Settings, Activity and chat would each report for the same inputs | Distinguish a preference from an effective project limit and an actual active count |
| Independent test designer | A table of expected outcomes written from the chosen rule, plus project, workspace and absence controls | Give the implementer the contract. Keep a held-out check for a regression unrelated to worker count |

Use this roster only for an investigation large enough to justify the
overhead. The first trial can compare one capable agent against two readers
and one integrator. Under the current [skill rules](../../reference/cli/skills.md)
an invoked child inherits no skills. The parent can use an eligible skill
in preparing its own plan. An experiment with role-specific guidance needs
an authorized source, version and bounded excerpt for that recipient. Do
not send a full handbook to every reviewer or infer privileges from a role.

**Initial coding experience.** Read-only agents return evidence, affected
paths, suggested changes and how to disprove their recommendation. One
already authorized editing session chooses and applies a coherent change.
The operator sees one proposed integration with per-file details, unrelated
local modifications identified separately and a verification plan. Existing
tool approvals continue to apply to each operation. A plan-only request
leaves files alone. A proposed patch, approval and successful write have
different states.

```text
Change review · Preserve the default worker ceiling
2 existing cases change · 14 keep their observed behavior
Resolver and tests       Ready for review
Settings explanation     Waiting for updated wording
Existing local change    Kept apart · inspect before editing
Verification             Not run

Inspect plan     Compare expected behavior     Keep as analysis
```

If the developer changes a source during the review, refresh the affected
comparison and ask for resolution where edits conflict. Keep the unaffected
investigation, the old base identity and any prior expense. Never reset the
user's work to simplify an integration.

## Why a single integration owner matters

Two branches change disjoint files. One treats zero as an explicit unlimited
choice. The other renders it as the fallback 20. Both local suites pass if
each author copied their own interpretation into their tests. A useful
independent check drives the same operator inputs through resolution and
the effective-value display. Confirm separately that the stored preference
survives a repository-specific reduction. No count of successful agents
can replace that observation.

For every integration record which candidate was actually checked, what
ran, exit status, failed or skipped assertions, relevant environment and
what changed afterward. A successful command that selected zero tests
does not support a test-coverage claim. A check on a copied or isolated
tree needs evidence that the relevant content corresponds to the proposed
result. Recheck the integrated candidate if composition changes the bytes
or the relevant environment. Keep pre-existing failures distinguishable
from new ones. Do not expose raw command output across unrelated audiences.

Follow the current [command policy](../../reference/cli/command-permissions.md),
[platform qualification](../../roadmap/phases/command-isolation.md), [ADR-0266](../../decisions/0266-separate-command-isolation-from-approval.md)
and [ADR-0247](../../decisions/0247-keep-refused-or-uncertain-actions-from-switching-tools.md). A permitted command can still have effects. An unavailable test
leaves a named verification gap. Respect the existing write, metadata and
recovery decisions in [ADR-0125](../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) and [ADR-0126](../../decisions/0126-native-write-admission-and-recovery-keep-explicit-lifetime-proof.md).
Project write marks and remembered grants have retired under [ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md).
Check any session approval against the command's actual scope. Show actual
[undo coverage](../../reference/cli/chat-session.md#6-undo-in-a-session)
before relying on it. Command effects are outside file-tool undo.

## What would justify independent writers later?

Measure how much of the critical path is actually editing. In a synthetic
ten-minute run with two minutes of editable independent work and eight
minutes of discovery, review and verification in sequence, perfect division
of the two minutes over four writers saves at most 90 seconds before any
integration cost. Three extra minutes of coordination would make it slower.
If the shared verification dominates, optimize test selection, observation
reuse and incrementality first, retaining required integration tests.

A future writer experiment needs a separate product and safety decision.
Use the [evaluation protocol](evaluation-2026-12-29.md) to compare the
integrated result against one authorized editor on the same inputs.

| Stage | Condition for progress | Failure shown to the person |
|---|---|---|
| Prepare | Reviewed immutable base including treatment of local changes, explicit allowed work, physical isolation and a qualified host | Offer findings or a proposal only if a safe writer cannot be established |
| Partition | Identify actual file identities, aliases, renames, shared declarations, generated outputs, manifests and semantic dependencies | Serialize overlapping changes under one owner. Display what must wait |
| Produce | Bounded candidate per attempt with current authority, change size and cleanup limits | Keep uncertain outcomes distinct from rejected or confirmed candidates |
| Combine | One owner rechecks the base, resolves conflicts with the person, verifies the combined candidate and presents the actual difference | A changed base or review invalidates the affected proposal |
| Apply | Current authorization, existing publication checks, metadata preservation, verified outcome and explicit disposition per affected file | Show any partial publication and existing recovery options. Never promise all-file atomicity without support |
| Finish | Confirm postconditions and cleanup ownership. Charge attempts once | Show leftovers or an unresolved action. Never silently repeat a publication |

A directory or source-control worktree alone supplies no authority or
containment. Keep repository branch rules intact. Submitting changes for
review, publishing or merging requires its own authorization.

## Third turn — reuse the good part

Store the desired behavior as a reviewable example with new inputs for
future releases. The repeatable part may be the comparison of resolved and
expected values. A [fixed workflow](workflows-2026-12-29.md) can compare already
established inputs. Collecting them from a new build needs its own eligible
operation. The procedure must say which it does. Private findings, a test
command's approval and a previous project's configuration cannot become
a permanent instruction.

**Measure developer value** by time to the first correct explanation, time
to a verified change, unrelated files touched, differences missed at the
integration boundary, cost including review, unnecessary repeated checks
and work preserved after a user edit. Compare on the same base with the
same permissions and acceptance tests. Count a correct explanation with
zero edits as success for the original question.
