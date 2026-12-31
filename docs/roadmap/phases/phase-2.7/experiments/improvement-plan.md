# Relavium improvement plan after the experiments

**Awaiting evidence · 2026-12-31** · [Program](README.md) · [Results](comparative-results.md) · [Glossary](../../../../glossary.md)

Review the six studies together before selecting product changes.
Stop and investigate any immediate safety or accounting issue when
observed. Preserve the affected build and trials. A corrected build
starts a separate comparison.

## Questions to investigate

| Observation to look for | How to distinguish causes | Relavium area |
|---|---|---|
| Repeated extraction or arithmetic errors | Compare equal inputs with a deterministic checker and trace which result the owner used | Tools and verification |
| Excess effort or weak critical decisions | Compare identical task snapshots and confirmed outbound settings across fixed and adaptive arms | [Assignment and selection](../../phase-2.7-agent-workflow-coordination.md#p27-f) |
| Duplicated work or correlated errors | Compare a solo owner, smaller team and blind review with matched evidence | [Independent review](../../phase-2.7-agent-workflow-coordination.md#p27-j) |
| Stale citations or missing constraints | Trace presentation, retrieval, compaction, invalidation and use at the decision point | [Guidance and context](../../phase-2.7-agent-workflow-coordination.md#p27-d) |
| A patch passes alone and fails after integration | Replay the submitted revision, merged tree and final checks separately | [Coding and integration](../../phase-2.7-agent-workflow-coordination.md#p27-n) |
| Incorrect reuse or repeated effects | Trace input and obligation changes, ownership, receipt and recovery level | [Recovery](../../phase-2.7-agent-workflow-coordination.md#p27-k) and [procedures](../../phase-2.7-agent-workflow-coordination.md#p27-m) |
| Slow or confusing progress | Separate provider time, queueing, rendering, decision wait and physical cleanup. Validate with people | [Operator experience](../../phase-2.7-agent-workflow-coordination.md#p27-l) |

## Decision record for each finding

1. Link the smallest reproducible case, affected trials, expected and
   observed behavior, first failure, user impact, frequency and severity.
   Include counterexamples and the strongest eligible comparison.
2. Isolate the cause with one controlled difference. Distinguish model
   limits, task ambiguity, prompt or context, coordination architecture,
   runtime defects, interface design and grading errors. State remaining
   uncertainty. Keep an inconclusive result open with the next check.
3. Choose a disposition based on evidence. Record an owner, priority,
   affected surfaces, proposed change or reason to retain current
   behavior, dependencies, cost and rollback trigger. Link governing
   decisions and prepare an ADR if a new architectural decision is needed.
4. For a change, retain the failing regression, repeat the matched
   comparison and verify on a fresh unseen family. Recheck correctness,
   permissions, resource use, latency, usability and failure recovery.
   Compare the preceding build under the same conditions.
5. Record the implementation and independent reviews in the
   [phase log](../implementation-log.md). Link actual measurements in
   [qualification results](../qualification-results.md). Apply the
   [promotion criteria](../../phase-2.7-agent-workflow-coordination.md#promotion-criteria)
   before changing defaults. Preserve the last supported configuration
   if evidence is insufficient.

## Findings

| Evidence and user impact | Cause and confidence | Owner and priority | Disposition and rationale | Verification and rollback |
|---|---|---|---|---|
