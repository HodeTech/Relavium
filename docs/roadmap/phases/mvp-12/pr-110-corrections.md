# PR #110 review corrections

2026-12-20 · [Results and qualification](results.md#qualification-and-rollback) · [Review handoff](review-handoff.md) · [Implementation record](implementation-log.md)

Both the area review and the systematic review inspected
[`a367c3070`](https://github.com/HodeTech/Relavium/pull/110).
They used different comparison bases. The identifiers below come from
the systematic review. Related findings from both reports share an entry
even when the reviewers assigned different severities. The changes cover
one correction cycle on `development`. Qualification is still open.

## Blocking findings

- **B1 · Protected compaction.** The public `compact()` result and
  `session:compacted` event carry the protected gap marker. The host
  receives the private text only for persistence. Failure clears the
  pending handoff. Tests check both channels, rejection and ordinary
  summaries. See the [session contract](../../../reference/contracts/agent-session-spec.md)
  and [event contract](../../../reference/contracts/sse-event-schema.md).
- **B2 · Activity guidance.** The report wraps the warning and every
  variable field to the narrowest supported inner width. The test host
  checks the available width. The [interaction tests](../../../../apps/cli/src/chat/adaptive-project.test.ts)
  exercise reading, advance and confirmation. An inspector opened
  before a result arrived can now select that result.
- **B3 · CI and static analysis.** The [four failed checks and their jobs](results.md#qualification-and-rollback)
  belong to `a367c3070`. The 23 W8 mutations restored successfully on
  that run. One permanent case failed when the isolated Linux tree
  ran the logs command without its native asset. The control now stages
  the verified Unix asset. The new sanitizer test raises the permanent
  inventory from 651 to 652 cases with 71 native children. The workspace
  job had 25 failures across three CLI suites that sent the next key
  before buffered Escape could fire. Tests now advance the input clock
  through that boundary. The required aggregate also depends on W8.

### Static analysis on the reviewed revision

[SonarCloud](https://sonarcloud.io/dashboard?id=HodeTech_Relavium&pullRequest=110)
reported 11 bugs, reliability E, 929 code smells and no vulnerabilities
on new code. The correction changes the ten flagged TypeScript sites,
including explicit sort comparators, regular expression grouping, the
diagnostic library constructor check and title work settlement.
The analysis on `9a3d7796b` reported three bugs, 950 code smells
and no vulnerabilities. Two bugs pointed to the distinction between
refused entry and rejected title jobs. A failing regression test showed
that a rejected job could block the next suggestion. The [title follow-up](implementation-log.md#compiled-recording-and-title-follow-up)
covers the correction. The analysis on `eb649b099` cleared all ten
TypeScript findings. It reported one bug, 950 code smells and no
vulnerabilities. Only the new reliability rating failed the gate.

The remaining rule, `plsql:DeleteOrUpdateWithoutWhereCheck`, flagged the
unconditional update in [0064](../../../../packages/db/drizzle/0064_recoverable_run_history.sql).
The [pre-release correction](implementation-log.md#activity-backfill-and-sonarcloud)
limits the update to missing project keys. The [0064 tests](../../../../packages/db/src/history-archive-store.test.ts)
check the write count, visible and soft-deleted owners, physical deletion
and atomic rollback. The [0065 upgrade test](../../../../packages/db/src/migration-0065-upgrade.test.ts)
covers older writers and the new guards. No finding was suppressed or
waived. On `09241d059` the gate passed with zero bugs and zero
vulnerabilities. See the [published checks and subsequent findings](pr-110-follow-up.md#published-checks)
for the remaining workspace failure and the next review.

## Engine and delegated work

| Finding | Correction or decision |
| --- | --- |
| H1 · Auxiliary isolation | Auxiliary model calls use their own request context. A bound worker consistently uses its primary recipient on every turn. It cannot fail over to an unreviewed recipient. Busy, cancelled and reentrant title calls leave the unclaimed identity available. The [session tests](../../../../packages/core/src/engine/session-auxiliary-request.test.ts) cover nested eligibility and cancellation. |
| H2 · Request intent | English and Turkish exclusions apply before recipient and final-role selection. Tests include coordinated clauses, Turkish inflection, ordinary programming tasks and explicit requests for parallel review. This is a bounded rule set. |
| H3 · Linked authorization | Recheck the retained route and current grant at use. Closed grants cannot dispatch. Live model discovery is considered when validating the original facts. Keep the selected follow-up route. |
| H4 · Evidence | Changed sources make prior evidence stale. A new attempt can read current inputs. Local refusals before dispatch no longer imply unknown provider delivery. Reports reject control characters. Portable output is checked with the host's authoring facts. |
| H5 · Linked actions and scope | The linked action gate runs before handlers. Forged lookup cannot mutate the revision. Tests cover the offered set, path aliases, invalid characters, reviewer bounds and action variants. Omission reports exclude still-runnable work. |
| H11 · Model review | Show readable USD amounts, purpose labels and actual tool availability. Scrub consent text. Use deterministic comparisons in choices, activity and trees. An authored agent with omitted tools keeps an empty grant under the [agent contract](../../../reference/contracts/agent-yaml-spec.md). |
| Delivery and lifetime | At 32 pending questions refuse the newcomer and retire its wait. Observe follow-up failures, limit error text to 1,000 characters, retain 200 released rows plus needed ancestors and bound detail retention. Keep unresolved work visible. |
| Dispatch, receipts and spending | Cancellation can interrupt a hold. A refused hold is a host decision. Tests cover native repair accounting, fallback, late receipts, unsettled transport cancellation, pricing, wire limits, streaming refusal and request evidence. Partial MCP discovery is asserted directly. |
| Origin and events | Apply the attachment limit to frames. Imposing it on the original user body or instructions would reject previously valid protected turns. The restore disclosure uses the engine classifier. The event bus includes attempt evidence by default. The JSON host explicitly opts out and has a regression test. |

## Storage, Home and history

| Finding | Correction or decision |
| --- | --- |
| H6 · Upgrades | A missing name row on an older writer's insert has legacy semantics. Lists, search, deletion and name changes handle old data consistently. Invalid model provenance is hidden. Keep non-null legacy text hidden until the user supplies a display name. With a null legacy title, a new authored turn can supply a local label while export retains its ID fallback. The import API cannot authorize automatic spending. New interactive chats use the fresh-session path. |
| H7 · Hidden owners | Guard conservative commitments and releases. [Schema and upgrade rules](../../../reference/shared-core/database-schema.md) describe additive 0065, numeric and provenance checks, typed failures for invalid receipts, affected-row checks and secure deletion on title connections. |
| Activity and removal | Retry the whole write on SQLite contention. Batch settlement checks across a page. New inline runs use the engine run ID and retain their parent link. A historical receipt without a trustworthy join cannot be attributed by guessing from a separate CLI identifier. |
| H8 · Resume | A disappeared row requires a new choice. Other folders explain the restriction. Keep workflow selection by slug and path across catalog updates. Stale export and rename requests give a recovery action. Distinguish an unreadable destination from a changed one. |
| H9 · Unsent work | Staged result chips block a model change or tool refresh that would lose them and participate in discard review. The prompt names the actual destination, including ending the current session. Loading before an editor owns a draft retains the existing interrupt rule. |
| History availability | Retry busy reads through the shared reader. Surface fatal poll failures and distinguish the first unavailable read from a stale snapshot. Guard setup and sample navigation. Reset selection and paging together. Label the original archive date on restore. Setup clears draft credentials on failure. |
| Names and accounting | Recheck parent identity after the child acquires its own lock. Delay naming while a delivery is pending. Report storage failures, including revision reads. Tests cover live publication, manual supersession, one-time suggestion approval and identity refusals. A single trailing clipboard newline is accepted without submitting. The native editor can return to editing. |
| Offers and receipts | A resumed built-in chat can offer discovery after selection. See the [executable cases](results.md#outgoing-tool-offers). Missing cache fields show unknown. Tests pin cost copy, protected note exports and rejection of sensitive note content. |

## Operator experience and diagnostics

| Finding | Correction or decision |
| --- | --- |
| H10 · MCP | Shell and interactive changes retire cached observations, names and private interrupted stages under the operator claim. Incomplete cleanup is visible. An unresolvable stdio program returns a structured invocation error and exit 2. A blocked search attachment invalidates the reviewed selection. |
| H12 · Recovery | Standalone chat explains how to restart in this folder and open Resume in Home. Settings identifies Undo, workflow runs, Activity and platform limits. Updated labels distinguish unavailable decisions, forgotten approvals and saved Web grants. |
| Navigation | Returning from Stop keeps the inspector. Explain refused chords, skipped skills and stale actions. Test resizing, repeated confirmation, copied paths and host-driven MCP actions. A second Enter on an armed diagnostic row disarms it. The history reset already clears paging. |
| Rendering | Use terminal-cell widths for reflow, consistent plain legends, visible inspection shortcuts and readable prices, dates, credit states and delivery labels. The agent panel timer does not retain the process. Test history projections and decision scrolling. Expose unavailable evidence separately from empty results. |
| Diagnostics | Reserve replacement bytes and slots by net change. Recover recording after a lost reservation or uncertain poll. Do not merge unrelated node failures or record a recorder failure recursively. Tests include an unknown time and a lost reservation before a batch. |
| Private files | Refuse an unavailable marker check, report the actual private-file reason and clean up only verified newly created objects. Native tests exercise refusal and cleanup. On macOS the local `clock_gettime(3)` manual specifies that `CLOCK_MONOTONIC_RAW` includes sleep. The uptime clock excludes it. Keep the continuous clock. |
| Runtime | Only claim terminal restoration after it succeeds. Mask untrusted gate text. Preserve the fixed parser hint to avoid reflecting arguments. Cursorless terminals keep the documented supported entry paths. Adaptive assignments intentionally receive a read-only host. Classify missing capability and expired authorization. Report post-save failures separately from the save. |
| Catalog and overlays | Use the selected route to qualify its context limit and retain tariff time rules. Show one credit-billing state. Clarify initial MCP consent and the local record path. Keep plain help limited to usable examples. |
| Async and tests | Observe background delivery and settlement failures. The cleanup observer is initialized outside the protected work. Use controlled clocks for key and notification guards, unique test paths and direct negative checks. Keep the real SQLite child deadline for the process test. Retain unrelated generic throw assertions where the contract is rejection alone. |

### Platform coverage

The [CI workflow](../../../../.github/workflows/ci.yml) now includes
the compiled diagnostic writer in the advisory macOS arm64 job. Windows runs the manual
name-suggestion flow, the compiled title child admission checks and
the unsupported diagnostic path. The accounting owner requires a POSIX
user ID and private file modes. The export exclusions added in this PR
involve symlinks or a non-root permission change. The import and portable
setup suites acquired no additional Windows exclusions relative to
`24d861616`. These focused controls do not establish Windows parity for
the full import, export and private storage suites.

## Decisions, references and manuals

- **H13 and H15.** Private planning references identify the owning
  repository. [ADR-0251](../../../decisions/0251-align-managed-clients-and-account-ownership.md)
  remains Proposed. Phase 5 and 6 materials distinguish proposed
  boundaries, approval gates and the isolated development exception.
  The decision index records amendments. The 2026-12-18 amendment to
  ADR-0144 is dated by its own change at `8ae96aa01`, separately from
  ADR-0220 on 2026-12-14. Retain both dates.
- **H14.** The [outgoing tool record](results.md#outgoing-tool-offers)
  replaces unreproducible exploration totals with explicit tests and
  their limits. The handoff separates both independent planning commits
  from the MVP-12 verdict. Updated dates and dispositions distinguish
  the original findings from qualification.
- **H16.** [English](../../../usermanuals/en/workflows/approvals.md)
  and [Turkish](../../../usermanuals/tr/workflows/approvals.md) distinguish
  input scrolling from reading a clipped decision with `gate list`.
  The [manual checks](manuals.md) cover the generated site, exact labels,
  workflow runs, catalog references, diagnosis and recording. The CLI
  reference and tutorials distinguish published and development options,
  instruction consent, note labels and key behaviour.
- **History and conventions.** The original comparison reported 101
  commits outside the documented scope list. The [commit standard](../../../standards/commit-style.md)
  and both agent guides now agree on the established documentation,
  tooling and website scopes. Historical exceptions include `style(db)`,
  `docs(delegation)`, the two unscoped planning commits and 12 commits
  without an ADR token. A task reference is also permitted. Preserve
  the reviewed history. The corrective commits carry explicit references.

## Review and verification

The [final local checks](implementation-log.md#final-correction-checks)
passed 37,847 CLI tests, 14,138 package tests and all 23 W8 controls.
The W8 permanent group passed 652 cases at the `0c6b89def` checkpoint.
At `11bdf42d7` the [workload](../../../../tools/usage-coverage-controls/workload.mjs) had grown to 662 cases with 71 native children. Counts from focused runs
overlap these totals. Local packaging still requires CI assets.

Two rounds used independent reviewers. The first round covered storage,
adaptive work and native paths, with a separate security review. It led
to whole-transaction retry, inline identity, route and exclusion fixes,
recovery after a lost reservation, orphan retirement and repair-accounting
tests. Fresh reviewers then found interrupted MCP stages, inconsistent
legacy names, reentrant title admission and additional negative role
phrases. Regression tests cover each correction. A final cumulative check
also verified the shared rule for seven negative final-role phrases.

The CLI bundle check caught 258 emitted modules after integration.
The chat launcher was already reachable through static imports. Reusing
that path and the shared notation module reduced the graph to 247 modules at that checkpoint (253 of 256 at `11bdf42d7`)
under the unchanged limit of 256. See the [local test record](implementation-log.md#pr-110-review-corrections)
for the exact evidence and the [qualification list](results.md#qualification-and-rollback)
for the remaining platform, service and release work.
