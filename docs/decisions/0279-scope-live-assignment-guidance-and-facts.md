# ADR-0279: Scope live assignment guidance and facts

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [ADR-0149](0149-the-model-request-has-a-labelled-context-region.md), [ADR-0151](0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md), [ADR-0152](0152-skills-are-a-catalog-the-model-and-the-user-can-open.md), [ADR-0153](0153-relavium-keeps-project-and-global-notes.md), [ADR-0205](0205-relavium-ships-a-product-owned-built-in-skill-library.md), [ADR-0245](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md), [ADR-0278](0278-admit-finite-read-only-review-plans.md), [Local-first operation](../product-constraints.md#local-first-in-phase-1)

## Context

An instruction can apply to one subtree and a method can depend on a
specific tool. Including a catalog, a transcript or an earlier conclusion
can disclose unrelated material and compromise an independent recheck.
Dropping a single exception can reverse a verdict. [Phase 2.7.D](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#p27-d)
requires a way to check what each participant could actually use.

## Decision

We will keep each task record in bounded live memory under one host owner.
Give the root and each worker separate identities. Keep objectives,
outstanding checks, blockers, versioned facts and references, approved
decisions, refuted hypotheses and their counterevidence, open questions,
remaining limits and the next eligible check. Accept a proposed update
only for its owner, current base revision and checked sources. Keep a
contradiction open until its premises are reconciled. Reopen a rejected
hypothesis when those premises change. No hidden reasoning is requested,
stored or projected. Exhausted capacity holds mandatory work.

Use the existing [instruction](../reference/cli/instruction-files.md)
and [skill](../reference/cli/skills.md) owners for discovery and consent.
Only the foreground review owner and a dedicated read-only worker
bound to an admitted plan may receive these projections. Allow selected
project instructions and a single eligible built-in, project or operator
procedure. Carry them as labelled, untrusted data for one named reader.
Require the exact scope, source and version, complete exceptions and negative examples, a current audience
decision and space for tools, results and the answer. Resolve at most one
read-only procedure for the initial assignment. Distinguish built-in,
project and operator sources even with identical names. Refuse ambiguous
or changed mandatory methods. Require separate authority for each needed
companion and the actual tool offer for every required step.

Keep instruction loading off in children. Do not install a catalog or
skill tools there. The host may supply reviewed excerpts only when a
transient projection can enforce their origin through all subsequent uses.
Withhold them entirely if that proof is unavailable. Ordinary delegation,
workflow agents, Auto reviewers and invocation children remain excluded.
With `memory: none`, omit all guidance, skills and task facts. Honor
instruction and skill opt-outs, including the inherited instruction
switch. Hold the affected assignment if required material is unavailable.
Personal Notes stay private. A role, method or record cannot confer authority.

Only the local operator and the current eligible owner may inspect the
private record. A reviewed answer carries all contributor restrictions
and goes only to its approved recipient. If the host cannot preserve
those restrictions through the return, block it. No reviewer acquires
a sibling's private record.

Preserve one capture per turn. New nested guidance waits for a later
capture and review. Hold affected conclusions until reload and recheck.
Revalidate scope, audience, source versions, budget and exclusions on
every use, including compaction and model changes. Withdrawal stops
further disclosure. The operator can inspect eligible sources and
omissions locally. Exclude private records from sibling views, saved
tasks, titles, telemetry, diagnostics, summaries, exports and history.
Release them on close. Keep existing usage accounting intact.

We considered automatic child discovery and persistent shared notes.
Both broaden access beyond the task. A per-turn prompt alone loses
unresolved evidence during compaction and obscures its origin.

## Consequences

### Positive

- An investigator can preserve a decisive exception without giving
  another recipient access to the rest of its working material.
- The host can explain missing inputs and block unverified conclusions.

### Negative

- A missing method or uncertain audience can prevent a comparison.
  Show which check is blocked and offer a smaller independently valid one.
- Restart removes live task facts. Require new evidence or separate
  reviewed custody before promising recovery.
