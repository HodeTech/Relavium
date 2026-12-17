# ADR-0241: Coordinate dynamic workflows in the root chat

- **Status**: Accepted
- **Date**: 2026-12-17
- **Related**: [Git-native workflows](0009-git-native-workflow-yaml.md), [resource governance](0028-workflow-resource-governance.md), [admission ceilings](0086-absolute-admission-ceilings-on-authored-values.md), [inline and saved runs](0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md), [recovery](0222-inspect-delegated-work-and-recover-without-replay.md), [model selection](0240-select-live-models-for-specialists-and-workflow-nodes.md), [product constraints](../product-constraints.md), [conversational orchestration](../standards/architectural-principles.md#4a-a-conversational-agent-is-a-first-class-engine-entry-point)

## Context

A project review often needs discovery before anyone knows how many
specialists to assign. [Six observed runs](../analysis/dynamic-workflows-2026-12-17.md)
committed to the jobs in advance. One failure could end unrelated work
and the root could only respond after the run. Increasing retry limits
would repeat useful work and risk additional charges.

## Decision

Add an **interactive, foreground, read-only** orchestration path alongside
ADR-0204. The root proposes bounded typed tasks, dependencies, required
deliverables, model choices and completion criteria. The host validates
and admits each revision against the current state and the original
mandate. The pure engine schedules immutable admitted work. A scout can
finish before the root defines any reviewers. Files, reports and worker
requests remain untrusted evidence. Only the root can propose a revision
and only the host can commit one.

Use one owner, one budget and one deadline over all revisions, including
planning, corrections and synthesis. Return a live handle and bounded
observations to the root. Wake it on material changes, questions or user
direction. Allow inspection and changes to pending work while unrelated
tasks run. Never mutate a dispatched request. Preserve causal identities,
settle outstanding attempts and invalidate dependants before replacement.
Cancellation and withdrawal fence dispatch ahead of model proposals.

Allow independent branches to finish after a local failure. Require usable
outputs and satisfied dependencies. The default join requires every
required deliverable. A visibly partial synthesis needs an explicit
operator policy for missing coverage. Leave uncertain operations stopped.
A repair needs evidence that it is safe and fresh admission. No automatic
effect replay, hidden whole-run restart or reuse of an old grant.

Keep the existing inline grant ceiling, mode rules and host controls.
Questions are relayed through the root. This adds no workflow gate,
nested execution tool or autonomous background service. End live control
at exit. Retain bounded history under the existing owners and handle
reuse across messages under ADR-0222. Preserve static YAML, existing
failure semantics for ordinary graphs, reviewed saves and confirmed
saved launches. A reviewed snapshot can capture a representable plan.
It cannot silently turn a dynamic policy into a fixed graph.

We considered conditional branches alone, letting nodes run generated
subworkflows and rewriting a running DAG. Conditions require knowing the
jobs upfront. Recursive launch and mutable in-flight graphs obscure who
authorized a send and which results are still valid.

## Consequences

### Positive

- The root can adapt assignments and effort after discovery, respond to
  questions and repair individual gaps with traceable costs.
- [Unit 3I](../roadmap/phases/mvp-12/dynamic-workflows.md) can test
  orchestration independently of stored workflow format changes.

### Negative

- Planning adds latency, context and charges. Coalesce observations, use
  bounded waits and enforce aggregate admission before each request.
- A crash can lose live work. Show exactly what remains inspectable and
  what cannot resume. Never infer non-delivery from missing evidence.
