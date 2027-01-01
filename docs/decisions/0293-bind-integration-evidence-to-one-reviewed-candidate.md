# ADR-0293: Bind integration evidence to one reviewed candidate

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [Product constraints](../product-constraints.md#hard-constraints), [local-first](../standards/architectural-principles.md#3-local-first-by-default), [git-native workflows](../standards/architectural-principles.md#5-git-native-version-controllable-workflows), [Metadata preservation](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [write recovery](0126-native-write-admission-and-recovery-keep-explicit-lifetime-proof.md), [covered undo](0155-file-changes-are-snapshotted-and-can-be-undone.md), [approval scope](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [isolation](0266-separate-command-isolation-from-approval.md)

## Context

In [Phase
2.7.N](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#p27-n)
parallel investigators may disagree on a change or inspect different
revisions. A correct recommendation can become stale while the operator
edits. A successful verification process can select no relevant tests or
run on a different candidate.

## Decision

Designate a single already authorized root editing session per accepted
change. Read-only investigators supply source-linked findings and explicit
uncertainty. Preserve the baseline, user edits, known failures,
contradictory evidence, affected consumers, proposed file changes and
expected checks. Require an independently specified held-out check.
Resolve contradictory recommendations with their applicable rule and
current evidence. Discovery and recommendations confer no write or command
authority.

Bind the file review to current repository and directory identities, the
displayed scope, exact baseline and intended bytes, existing edits and
admitted metadata. Use the ordinary write owner and applicable approval
per operation. Check each target again at use. A stale target or a refused
or uncertain effect stops dependent writes and checks. Reconcile through
the existing [journal](../reference/shared-core/effect-journal.md) and
result owners. Matching bytes cannot establish which operation produced
them. Show unknown outcomes as such. Require fresh review of a changed
candidate before further work. Publication has its own authority. Preserve
unrelated changes and explain partial application per target. Keep a
separate outcome for uncertainty and offer only undo supported by the
existing snapshot owner. A batch is a sequence of admitted effects.
Commands cannot be undone by restoring a file.

Bind verification separately to the actual integrated candidate, including
relevant uncommitted and untracked inputs. Include the working directory,
declared environment, test selection, isolation, permissions, executable
identity and output scope. Require the current [command
permissions](../reference/cli/command-permissions.md). Do not use a
remembered grant or fall back silently to local execution. Specify
independent held-out expectations before seeing candidate outputs. A
refused or uncertain command stays visible to the integration owner. Never
send the same action to a worker after refusal or uncertainty. Apply
[ADR-0247](0247-keep-refused-or-uncertain-actions-from-switching-tools.md)
when its offer and refusal conditions hold across both general routes and
their aliases. Only a new deliberate operator instruction can lift that
pause. Independent policy restrictions continue. Never replay an uncertain
effect. Require independently specified test identities and trusted
evidence of actual selection, execution and outcomes on the same frozen
candidate. A different test, a skipped case, a cached report or an older
isolated copy provides no such evidence. A successful process exit alone
supports only its exit status. A local control may supply an independent
fixture observer. Bounded command output alone cannot prove a full test
claim. Partial, missing, changed and unreadable evidence cannot establish
success. Invalidate assertions on affected changes or unknown equivalence,
even after a previous passing run.

Display applied, proposed, skipped and uncertain effects separately.
Attribute each finding and each validation result to its actual inputs.
Keep sensitive command output, environment values, local permissions and
raw source out of the portable procedure. A person may separately choose a
reusable read-only objective under
[ADR-0292](0292-rehearse-portable-workflow-cases-without-launch-authority.md).

We considered letting each investigator apply its change in turn. That
design leaves the conflict policy and freshness of later recommendations
implicit. An automatic rollback across several targets could overwrite
subsequent edits.

## Consequences

### Positive

The operator can see the actual candidate, which claims were checked and
which change invalidated a result. Existing admission and recovery remain
authoritative.

### Negative

A conflict or an intervening edit can require a fresh review. Some
commands cannot report the exact cases that ran. Keep the corresponding
verification open and show the available evidence.
