# MVP-6 follow-up — author directly from chat, run privately, reuse a library

- **Status**: Accepted design; implementation in progress. Durable admission foundation and isolated private preview implemented; private launch and library acceptance remain open.
- **Date**: 2026-12-05
- **Baseline**: `development` at `04b5baf1` (PR #105). Observations include the earlier reporting baseline `bf7e08d3`; the concat guide correction has since landed.
- **Decisions**: [ADR-0194](../../../decisions/0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md) and its prerequisite [ADR-0195](../../../decisions/0195-workflow-resume-retains-the-admitted-catalog-contract.md).
- **Scope**: Interactive CLI Home and standalone chat; shared deterministic validation and existing run/session engines. User-operated local benign text/data work only; no model-initiated delegation, command delegation, general background orchestration, new dependency or new surface.

## Observed journey and root causes

| Observation | Code / contract | Disposition |
| --- | --- | --- |
| Ordinary chat interpreted a reusable workflow request as a request for the report immediately and asked for future `pr_aciklamasi`. | [ADR-0058](../../../decisions/0058-relavium-authoring-package-and-conversational-authoring.md); existing ordinary chat does not offer authoring. | Offer the person the isolated authoring flow at idle; future input is not a prerequisite. |
| Generic tools correctly refused project `.relavium/workflows`. | [ADR-0105](../../../decisions/0105-filesystem-roots-are-invocation-grants-not-project-authority.md). | Keep the protected-path floor; use reviewed host custody. |
| A credible pasted example parsed structurally but was not a valid generated artifact. | `packages/authoring/src/generated.ts`, `apps/cli/src/authoring/draft.ts`. | Deterministic, location-independent validation and safe diagnostics; generated template filters still refuse. |
| `object_merge` cannot join ordinary text branches. | [Workflow merge contract](../../../reference/contracts/workflow-yaml-spec.md#parallel-and-merge-nodes), `packages/core/src/engine/node-handlers/fan-in.ts`. | Existing guide now recommends `concat`; prove it with a runtime example and direct data references. |
| The guide and generator select workflow, not both artifact kinds. | `packages/core/src/engine/authoring-guide.ts`, `apps/cli/src/authoring/draft.ts`. | Kind-aware generation and validated examples. |
| Saved workflow launch uses project catalog; agents point to Home; standalone completion names the run but not the report. | `apps/cli/src/authoring/{flow,standalone-launch}.ts`, `apps/cli/src/run-core/{artifact-identity,prepare-run}.ts`. | New typed private launch source, same engines, visible result and independent Save. |
| Old global folders are not project catalogs. | `apps/cli/src/authoring/global-artifacts.ts`, `apps/cli/src/workflows/resolve.ts`. | Explicit source-qualified library; no implicit migration. |
| Resume applies legacy modality admission even to freshly admitted runs; augmentation changes effective tools after early admission. | `apps/cli/src/run-core/{prepare-run,resume-run}.ts`, `packages/core/src/validate-catalog.ts`. | Attest the exact effective admission and preserve checkpoint, authority and route semantics under ADR-0195. |

A corrected minimal example passed the generated-artifact validator locally (no
provider call). The filtered pattern parsed but failed that validator. Runtime
acceptance still requires offline recorded-provider fixtures and actual host
journeys. The design review does not establish a tested runtime result.

## Delivery order

Each increment has its own commits, independent cumulative review and dedicated
security sitting under D64; close all blocker/high/medium findings before
enabling its trust boundary. The separate 2.6.O generation-security and
measurement gate applies to Step 1. No delivery or release claim follows from
ADR acceptance.

| Step | Work and acceptance |
| --- | --- |
| 0 · Resume admission prerequisite (ADR-0195) | Add marker migration, exact post-augmentation graph admission, ordered replay barrier, route consistency, checkpoint-aware continuation and new-dispatch checks. Establish private/generated authority binding contract and test downgrade protection before enabling Step 1. Correct stale pre-augmentation comment. |
| 1 · Normal chat → reviewed private run → result (ADR-0194) | Isolated kind-aware authoring, paste validation, idle review, source identity, host-private custody, provenance and exact authority binding; wire private fresh workflow marker, pause/resume, one-shot result, explicit Keep/attach/publication, and shared /author and /create. Preserve Plan, queue and permission behavior. |
| 2 · Installed library and customization (ADR-0194) | Lazy offline templates and bounded personal custody; explicit source-qualified browse/search and review of variants. No implicit global migration, shadowing or publication. Provenance, source/route and confirmation rules apply unchanged; collect install/package evidence. |

## Step 0 acceptance — admission and recovery

- Additive migration leaves existing snapshot bytes, inputs, events and
  historical rows intact; marker is persisted-only (no logical RunSchema or
  CLI JSON row leakage). Test real current shell and Home creation, exact
  effective augmented graph including tools, inherited/overridden route and
  ordered fallbacks, and starter-atomic marker and pre-dispatch replay barrier. Failed preflight does
  not attest a run. Test all dispositions in ADR-0195, including unknown
  non-null, known prior contract and row/event mismatch.
- Use actual immutable predecessor executable/reader in downgrade acceptance;
  prove marked replay refuses before registration/scheduling/egress, releases
  lease, and read-only history works. Test interrupted initial publication
  leaves no resumable marked prefix without the barrier. Document minimum
  qualifying build and supported separate-home/backup rollback remedy.
- Legacy unmarked controls: explicit verified fallback satisfies modalities
  and tools on one candidate, unsupported/split-candidate/missing metadata
  refuses, no generative-primary fallback, inherited modality compatibility.
  Marked fallback-bearing workflow pauses and resumes; inherited capability
  loss refuses before gate/dispatch with parked state unchanged. Restored
  capability resumes from exact snapshot; otherwise explain fresh reviewed
  run remedy. Non-dispatching budget rejection needs no key/provider/MCP
  and preserves strict replay and existing ownership boundaries.
- Verify the same exact eligible custom/official route at preflight, fresh
  dispatch and resume; unknown custom capabilities never borrow official
  generative support. A verified pending paid job can be recovered when a
  completed or future node's capability changes, at its original route and
  frozen cost basis, without new submission. Mixed checkpoint recovery
  retains result and parks refused future work; retry requires fresh
  dispatch admission. Changed/unverifiable paid-job route refuses; no
  fallback reattachment. Test media-only, mixed and expired/retry cases,
  with no real provider expense. Local rejection precedes key/secret/MCP
  resolution. Preserve in-process gate and non-dispatching paths.

## Step 1 acceptance — reviewed authoring, private custody and result

- **Reported example:** enter the Turkish creation request in ordinary chat
  without PR content. At idle the person opens the offered action and
  reviews the exact request/kind. Prove isolated tool-free generation
  receives no transcript, repository context, prior tool results, Notes
  or attachments. A reviewable workflow declares only ordinary required
  `pr_aciklamasi`. Choose temporary run, paste multiline input and confirm.
  Use offline provider fixtures proving overlapping analysis nodes,
  type-correct join and direct references, a final Markdown report headed
  `## Değişiklik özeti`, `## Açık noktalar`, `## Doğrulama soruları`,
  each with at most three items, no fabricated facts, explicit empty tool
  grants and actual output shown. No project catalog before Save; repeat
  in verified project and non-project workspaces, on Home and standalone
  terminal at 80×24/no-color. A no-project view says run-only and Save
  requires explicit project selection/creation.
- **Authoring and review:** kind-specific standalone agent YAML, chosen route
  and effort, task text and named invocation inputs, one visible start,
  actual result, independent Save. Test review shows model/effort, effective
  input/output form, workspace/scope and destination; invocation values do
  not mutate definitions, run overrides freeze a new reviewed effective
  definition, and Edit makes a revalidated candidate. A second proposal
  does not silently replace the current slot. Validate pasted YAML with no
  provider call, write or run. Malformed repeated generation observes the
  finite correction budget; stale, interrupted, retired and auxiliary
  requests cannot surface a review, nor can ordinary non-authoring prompts,
  plain/JSON and `agent run` drivers. Plan can prepare in memory but cannot
  privately save, publish or launch; Auto never skips separate user actions.
- **Custody and authority:** test independent source/store/workspace identity,
  exact bytes, single-start ownership, source-change refusal, and generated
  ceiling/current parent grants. Private artifacts are self-contained;
  external reference refusal and explicit embedding from a verified project
  are distinct. Test protected paths unchanged, no model grant to private
  roots, no commands, external connections or secret slots. Test all
  fresh workflow creation paths with private review, marker and admitted
  authority metadata; pause/resume under original verified workspace,
  including resumer in a different cwd, missing/replaced original scope,
  changed scope/grant/route, refused escalation, explicit permitted
  reinspection and restore-or-restart remedy. A persisted ceiling never
  supplies a fresh grant. Test post-augmentation rejection even with
  successful earlier validation.
- **Lifecycle, recovery and limits:** 0700/0600, Windows ownership assumptions,
  bounded quotas, cross-process contention, atomic publish, identity and
  symlink refusal, interrupted publication recovery, ambiguous-state remedy,
  stale/concurrent confirmation, keep/reopen, owner-checked discard/export,
  active/parked retention, settled scratch release, unresolved-state
  preservation and isolation from other sessions. Refusing Save keeps
  results. No implicit private save. Simulate interruption around metadata
  and actual publication, recovery in another process, catalog reopen,
  rename/copy, direct shell file run, personal/project/private selections,
  explicit export/re-import, stale and missing/conflicting managed
  records; never lose generated ceiling on any supported reader.
- **Result provenance:** distinguish settled, partial, parked, failed and
  cancelled output with route/cost/status; workflow detail restores by
  owned association; one-shot result restores only when explicitly kept,
  never as resumable child transcript. Neither display-only projection nor
  export/compact/trim/reseat/reopen injects result into model context.
  Attach reviewed bounded result as labeled untrusted attachment data,
  separate from typed instruction; persist provenance through reconstruction
  and exclude it from Notes and approval-review evidence. Test no implied
  operator instruction or secret/named-context transfer; refuse Attach if
  separation cannot be proven.
- **Dedicated generation-security gate:** schema validity is necessary and
  insufficient; explicit grant clamp to current parent and narrower policy,
  no secret values/slots, generated prompt untrusted and ADR-0060 data
  boundaries preserved. Independent review of source/receipt, authority,
  protected storage, provenance, publication, results and resume. Prove
  no malformed draft reaches execution, no hidden context transfer and no
  implicit durable save. No remote live fixture needed.

## Step 2 acceptance — library

- Installed offline fixtures with no startup provisioning or scan; stable
  source-qualified names, no project shadowing or silent fallback, old global
  files untouched. Browse Project/Library/Temporary with distinct source
  and custody. All bundled templates are validated benign tool-free data
  tasks. Personal variants preserve generated origin/ceiling and the library
  scope; never write back or overwrite an installed template. Test route/
  effort override, ordinary task input, input/output inspection, definition
  Edit and reviewed copy, as well as limits and explicit discard/export.
- User-facing disclosure of private versus project versus library definition
  and history retention; refusing save preserves the reviewed source/result.
  Launching a hand-authored project artifact keeps the ordinary explicitly
  admitted path rather than a shortcut through the library.

## Whole follow-up exit criteria

- **Measurement:** lazy bounded guide/preflight/listing; no work on ordinary
  keystroke/render. Representative benign corpus for both artifact kinds,
  parallel and structured report tasks: report first-attempt and corrected
  validation success, local and provider latency separately, and observed
  usability in interactive turns. Establish acceptable latency with
  recorded measurements; never claim runtime success from parsing alone.
- **CLI surface:** native popups, bounded safe previews, readable route/
  cost/status, focus, Escape, queued prompt ownership, terminal geometry
  and durable detail. Home and standalone, no-color and plain/JSON controls.
- **Quality and evidence:** lint, typecheck, focused/full suites, coverage,
  installed CLI acceptance, applicable platform custody/terminal evidence
  and independent cumulative reviews. Update canonical references with code:
  [CLI chat](../../../reference/cli/chat-session.md), [CLI commands](../../../reference/cli/commands.md),
  [agent session](../../../reference/contracts/agent-session-spec.md),
  [workflow YAML](../../../reference/contracts/workflow-yaml-spec.md),
  [events](../../../reference/contracts/sse-event-schema.md),
  [database schema and non-DB store inventory](../../../reference/shared-core/database-schema.md).
  Add a canonical CLI artifact/library custody reference for concrete
  storage, caps, metadata, projection and recovery, linked from the inventory.
  Track each implementation checkpoint, focused results, deferred gates and
  reviewed revision in [implementation-log.md](implementation-log.md).
  Do not mark general 2.6.N/O/P complete.

## Design review disposition (2026-12-05)

Three supplied reviews of the original draft and source baseline identified
genuine design gaps. These are resolved as decisions above, not claims of
implementation/test passage.

| Finding | Decision / gate |
| --- | --- |
| Saved workspace fallback and current grant widening; private launch source incompatible with project-only identity | ADR-0194 B–C and ADR-0195 B: separate typed source/workspace, current fresh grants intersect original durable ceiling. Step 1 pause/resume. |
| Paid work blocked by whole-graph validation; unknown custom routes borrowing official capability; fallback candidate split | ADR-0195 A–C: exact route, checkpoint-leg-aware checks, continuation not dispatch. Step 0. |
| Marker hidden from predecessor; version semantics, local rejection ordering, persisted-only field | ADR-0195 A, C–D; strict replay barrier, explicit version table, parked remedies, additive migration and real-predecessor acceptance. |
| Generation seam/context, Plan and auxiliary ownership; 2.6.N/O boundary and generation review | ADR-0194 Scope/A: isolated user-started generation, validation-only paste, dedicated gate; no autonomous invocation. |
| Provenance lost on save/reopen; private-store concurrency, lifecycle, reference root, library ambiguity | ADR-0194 B–C/E: host-owned ledger, distinct sources, concrete custody/retention and quotas, no implicit references or global adoption. Step 1/2. |
| Result display/attachment mixed with model or operator evidence; overrides/edit and no-project review unspecified | ADR-0194 B/D: typed display projection, untrusted attachment provenance, separate edit/input/override, explicit destination; Step 1. |
| Planning and link/canonical consistency; stale baseline and vague example limits | ADR-0195 prerequisite, updated reviewed baseline, explicit report headings and limits; acceptance-stage roadmap/ADR linkage and implementation-stage canonical contract updates. |
