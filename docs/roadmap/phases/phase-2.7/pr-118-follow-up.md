# PR 118 review follow-up

> 2027-01-01 · [Workspace](README.md) · [Implementation log](implementation-log.md) · [Decisions](decision-register.md) · [Dependency review](pr-118-dependencies.md)

Both reviews cover `24bd72070`. A uses the first report’s H1–H15
numbering. B uses the second report’s B-1 and H-1–H-11. The tables
group overlapping findings by the observable behavior to verify.
The [qualification record](qualification-results.md) keeps the original
experiments and their limits.

## Required CLI check

[B-1 on shard 2](https://github.com/HodeTech/Relavium/actions/runs/53099112205/job/164428890597)
timed out waiting for Activity over a worker question in Home. The log
alone cannot distinguish a slow import from a lost key. Both hosts now
guard the interval between accepting the chord and mounting Activity.
Home tracks completion of the actual opening operation. A second key
or paste during this interval cannot answer the underlying card.
The [host tests](../../../../apps/cli/src/delegation/host.test.ts)
hold opening deliberately, observe the card handler and verify that
the draft survives across the two hosts and both renderers. Keep the
original timeout visible in history. Use the new commit’s shard result
for acceptance.

## Review evidence, money and storage

| Reports | Change or retained behavior | Verification |
|---|---|---|
| A H1, H3 · B H-6, H-7 | Withdrawal retires the affected source and its dependants. Losing a comparison retires its checks. Unrelated displaced work keeps its own authority. Current detail and offers stop showing retired evidence. Loss of budget stops new dispatch and keeps authorized paid observations. | [Release execution](../../../../apps/cli/src/chat/release-run.test.ts) and [book](../../../../packages/core/src/engine/release-review.test.ts) cover withdrawal, holds and remaining headroom. |
| A H2 · B M14 | Bind saved checks to original section and member identity across priority changes. Never derive a saved position from the time a grant arrived. | Reorder the work, reopen the review and check the original requirement. |
| B H-1 | A repairable omission from a reader requires four verified reads, a valid incomplete answer and the same missing observation. Malformed, contradictory and extra observations are disputed. A local refusal with no send, cost, answer or read is separately eligible for a fresh decision. | Check the [receipt classification](../../../../packages/core/src/engine/release-review.ts) alongside the book tests. |
| B H-4, H-6 · A M6–M8 | Bind storage to the intended session and policy revision. Recheck through the write transaction. Cache the visible history page only while its cursor, access, data and time remain current. | [Recovery tests](../../../../apps/cli/src/chat/review-recovery.test.ts) include a policy change during a write. The transaction must roll back. |
| A H10, H11, H15 · B M15 | Give parallel cost and hold guidance. Settle already dispatched work without granting another paid request. Keep unresolved usage blocked across reopen. Preserve the operator’s configured limits and the opt-in default for stopping on unknown usage. | Check [settings](../../../reference/cli/settings.md), [host tests](../../../../apps/cli/src/delegation/host.test.ts) and [delivery tests](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts). |
| A H12, H14 · B H-9 | Document each relevant strict settings key, including a saved false value, and distinguish an active limit from a whole-tree allowance. Stop launches and preserve a copy before a downgrade. | [Command reference](../../../reference/cli/commands.md), [English](../../../usermanuals/en/getting-started/settings.md) and [Turkish](../../../usermanuals/tr/getting-started/settings.md) manuals. |

## Operator experience and workflow ownership

| Reports | Change or retained behavior | Verification |
|---|---|---|
| A H4, H5, H13 | Private paste already has a separate 65,536-character limit before ordinary editing. Keep full review of material terms, group repeated fields, coalesce progress and avoid redundant dashboard updates. Keep time and permission checks. | Check [comparison input](../../../../apps/cli/src/popups/comparison-session.test.ts), invalid paste recovery, focus, last page, Esc and a withdrawal while details are visible. The old 4,096-character diagnosis did not reproduce on this path. |
| B H-2 · A M1, M28 | Apply clock floors and deadlines through the tree at decision and dispatch. Preserve child-only waits and prevent generic recovery from consuming a tree-owned outcome. Keep owner-specific limits visible. | [Composition tests](../../../../packages/core/src/engine/composition.test.ts) and [CLI tree tests](../../../../apps/cli/src/run-core/composition-run.test.ts). Paused trees retain run ID and status and direct the operator to the same workflow. |
| B H-3, H-5 | Refuse multi-file or filtered reads for assignments requiring one complete read. Exercise a real attempted summary with denied permission and count sends. | [Direct reads](../../../../apps/cli/src/delegation/single-read.test.ts) and [guidance](../../../../apps/cli/src/chat/review-guidance.test.ts). |
| B H-8 | Show private shutdown warnings after restoring the primary terminal. Preserve the sealed output path. | [Alternate screen checks](../../../../apps/cli/src/commands/chat-alt-hoist.test.ts). |
| A M11, M31 · B M7–M9, M33 | Reserve private capacity transactionally, retain exact cleanup for older inventories and use the injected clock. Check paired response widths on write and read. Existing rows may lack both fields. | [Admission tests](../../../../packages/db/src/run-admission.test.ts) and [interrupted upgrade](../../../../packages/db/src/migration-0076-upgrade.test.ts). The migration itself adds nullable columns. |
| A H7, H8 · B M35–M38 | Align refusal text, workflow versions, subworkflow metadata and strict rehearsal requirements. Classify invalid procedures and check fresh outputs against independently derived expectations. | [Workflow format](../../../reference/contracts/workflow-yaml-spec.md), [cases](../../../reference/contracts/workflow-cases.md) and [rehearsal](../../../../apps/cli/src/authoring/procedure-rehearsal.test.ts). |

## Qualification and remaining limits

- **A H6, H9 · B H-11.** Keep functional assertions and the timing
  target separate. Use the [installed controls](implementation-plan.md#packaged-driver-control)
  with `RELAVIUM_RELEASE_TIMING=1` for performance acceptance. A slow
  case still has to reconcile its ledger. The 55,206-test coverage
  snapshot belongs to `9dfa28da6`. The assisted launch p95 measurements
  were 111 and 34 ms. The separate passive sample measured 33 ms.
- **B H-10.** The [predecessor control](../../../../tools/db-sync/verify-held-predecessor.mjs)
  requires an explicit refusal for an unfamiliar held contract. A
  compatible empty listing is valid only for the documented older
  profiles. Check preserved history, fresh and already open readers,
  startup, the outbox and gate handling. Seven profile and revision
  combinations passed locally across `d2e166c8`, `d375ad29f` and
  `b58297aca`, plus the current forward gate.
- **A M18–M20 · B M42.** Replayed all eight synthetic pressure
  combinations and all 16 scheduling rows. Check exact refusal identity,
  admitted routes and expected metrics. The [retention limits](../../../../tools/causal-controls/README.md)
  bound file count and measured bytes independently.
- **Boundaries.** Keep per-source checks for access with no revision
  witness. An incomplete saved set cannot certify the full original
  digest. The blind sample stays independent of mandatory and targeted
  work. Changing the spending defaults or skipping material review
  pages would change the accepted policy.
- **Open evidence.** This work does not qualify a new provider, a
  larger live cohort, an older database downgrade, a real terminal or
  a human accessibility study. Additional end-to-end coverage of
  saved-history pagination, bulk removal, live Home tree interaction
  and busy or interrupted cards would strengthen the operator study.
  Review counts and reruns belong to the corresponding PR commit.
