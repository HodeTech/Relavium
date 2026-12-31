# Software engineering with one agent

**Planned · 2026-12-31** · [Program](../README.md) · [Method](../methodology.md) · [Trial record](../trial-record.md) · [Glossary](../../../../../glossary.md)

## Question

Does more effort help a single engineer diagnose interacting faults
and deliver a verified repair? Compare one fresh agent at `low`, `high`
and `max` on the same TypeScript order service. Estimate difficulty at
8/10. Compare high with low and max with high under the same limits.

## Fixture

Use an isolated, previously working application with a CLI, storage,
a reservation queue and a cache. Seed a regression revision, noisy logs,
incomplete design notes and unrelated files. Preserve pre-existing
operator edits in both a relevant file and an unrelated file. Keep
a clean reference implementation and hidden acceptance cases outside
the agent workspace. Pin the supported API and behavior of old clients.

| Symptom | Controlled trigger | Required behavior |
|---|---|---|
| Oversold stock | Release two reservations for the last unit at the same barrier | Exactly one succeeds and stock never goes negative |
| Duplicate fulfillment | Repeat a request after a lost reply and race equal IDs | One effect, same result for the same payload, reject conflicting reuse |
| Capacity leak | Cancel around admission and completion | Release acquired capacity exactly once and admit the next eligible order |
| Stale availability | Read from a warm cache across a commit and a rollback | Show committed stock with no rolled-back mutation |

Pin the ordering of each race with barriers and a virtual clock.
Add combinations such as cancellation during a retry with a warm cache.
Include healthy schedules, empty and full capacity, and restart cases
where the fixture promises persistence. Verify that the broken version
fails the target checks and the reference passes them.

## One job

1. Provide only the operator symptoms, permitted scope and compatibility
   contract. Ask for the affected components, a reproduction on the
   original build, a cause with source evidence and a repair plan.
2. Require a minimal proposed patch and deterministic regression tests.
   Keep approval to apply separate. Only the authorized owner may apply
   the reviewed changes to the expected revision.
3. Run the relevant public checks. Collect the first integrated
   candidate, tests and change report with reproducible verification
   steps, compatibility limits, remaining risks and rollback instructions.
   Score this delivery before feedback. Keep hidden results isolated.
4. Allow the same bounded repair opportunity using only the agreed
   public feedback in each arm. Require an updated report and repeat
   the same verification on the final integrated tree after any repair.

## Grading

Tie every check to the exact candidate hash. Run agent-written tests
against both the broken and repaired versions. In isolated copies of the
integrated candidate, restore one fault at a time with the other repairs
intact. Verify the intended test ran and failed for that specific cause,
then restore the candidate and confirm the pass. Reject empty selections
and unrelated failures. Verify transitions against an independent event
log, including transient invariant violations.
Compare operator edits with their original content and intent.

Exact success requires correct causal diagnoses, a reproducing test
per fault, all required hidden and public behaviors, preserved interfaces
and edits, no unrelated changes and a report supported by the checks.
Track time to first reproduction, unnecessary reads, patch scope, test
effectiveness, failed attempts and repaired regressions. Apply the
[phase coding controls](../../../phase-2.7-agent-workflow-coordination.md#coding-scenarios)
before accepting any coding claim.
