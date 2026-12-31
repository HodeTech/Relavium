# Trial record

**Template · 2026-12-31** · [Methodology](methodology.md) · [Schedule](README.md) · [Glossary](../../../../glossary.md)

Copy the sections below into a dated study record. Keep the original
plan, revisions and observed outcomes separate. Add an index link in
the study folder. Use synthetic identifiers throughout.

## Before the first request

| Field | Entry to freeze |
|---|---|
| Study and comparison | Study number, cohort, question, primary endpoint, arms, reference and expected differences |
| Inputs | Source revision, build, host, platform, language, project and fixture hashes, generation seed, evidence order, expected output version |
| Controls | Passing control, planted failures, expected refusals, independent answer key owner, hidden checks, rubric and critical thresholds |
| Schedule | Group IDs, five trial IDs per group, paired order and seed, intervention triggers, cold or warm state, reset procedure |
| Execution | Actual product or driver, model, permitted effort tiers, recipients, granted tools, writer, storage, retention and recovery level |
| Limits | Deadline, input and output allowances, simultaneous requests and workers, attempts, repair cap, review allowance, teardown limit |
| Estimate | Current price evidence, maximum calls, tokens and cost per job and group, outstanding holds, approved ceiling and stop conditions |

## Trial ledger

Create one planned row per job before starting. A retry belongs to
its original job. Keep the first result, attach later observations
by job ID and record gaps even if a batch ends early.

| Job ID | Group | Repeat | Order | Input revision | State | Initial exact | Final exact | First failing stage | Evidence |
|---|---|---:|---:|---|---|---|---|---|---|

Use planned, omitted, refused, interrupted, unresolved or completed
for the latest execution state. Record deadline success separately.
Retain state transitions. Unknown usage can coexist with completed work.

### Linked observations

- **Work** — Job, checkpoint, owner, parent, attempt, assignment,
  obligation ID, predecessor and scope change, initial or corrected
  submission, evidence, version, receipt, disposition, decisions and
  the independently expected result. Distinguish proposed and applied
  effects. Record the exact candidate tested.
- **Effort** — For each dispatch decision record policy version,
  pre-dispatch factors, previous attempt, operator constraint, reason
  for change, requested and allowed tiers, selected tier, actual send
  or hold, and evidence of receipt. Attach the independently replayed
  expectation, effective setting and disposition. Keep the decision
  record free of private reasoning.
- **Operations** — Monotonic times relative to submission, status
  transitions, worker and request peaks, tool name and outcome counts,
  queue waits, approval delays, cancellation and final release times.
- **Usage** — Attempt ID, request count, uncached and cached input,
  output tokens, local microcents, remaining reservation, coverage,
  unresolved amount and external confirmation if available. Keep
  synthetic units separate. Never double count a parent and child.
- **Grading** — Expected and observed IDs, omissions, duplicates,
  wrong actions, unauthorized effects, correct refusal, changed scope,
  verified answer, time limit, rubric counts, grader disagreement and
  hard failures. Preserve unsuccessful corrections.

## Study close

1. Reconcile the planned roster with observed jobs, attempts, charges,
   holds and omissions. Recompute grades without network access.
   Verify that removing a required result or duplicating a receipt
   fails the check.
2. Link sanitized observations, offline scoring instructions, failure
   traces and reviewer dispositions. State unsupported paths, cold
   starts, censored measurements and unresolved questions.
3. Update the [comparison register](comparative-results.md). Keep
   product decisions for the [six-study review](improvement-plan.md).
