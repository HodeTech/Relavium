# MVP-6 follow-up — author directly from chat, run privately, reuse a library

- **Status**: Accepted design; implementation in progress. Durable admission foundation and isolated private preview implemented. ADR-0196 stages initial tool-free text/data qualification; no marked production producer, private launch or library acceptance yet.
- **Date**: 2026-12-05
- **Baseline**: `development` at `04b5baf1` (PR #105). Observations include the earlier reporting baseline `bf7e08d3`; the concat guide correction has since landed.
- **Decisions**: [ADR-0194](../../../decisions/0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md) and its prerequisite [ADR-0195](../../../decisions/0195-workflow-resume-retains-the-admitted-catalog-contract.md), amended by [ADR-0196](../../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md) and [ADR-0197](../../../decisions/0197-explicit-chat-drafting-does-not-need-a-choice-popup.md).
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
| 0a · Shared resume admission foundation (ADR-0195/0196) | Marker migration and version/barrier agreement, exact effective graph admission, ordered replay, route consistency and checkpoint-aware new-dispatch checks; general compatibility, private non-authorizing binding and mandatory durable block/DB guard. Foundation exists in part; finish and qualify it. |
| 0b · Initial text/data admission and recovery (ADR-0196) | Positively classify tool-free v2 and qualify its first private/generated producer under 0a and Step 1; actual predecessor mutation refusal, resume/retry/gate, explicit continue and abandon. No marked production before its gates pass. |
| 1 · Normal chat → reviewed private run → result (ADR-0194) | Isolated kind-aware authoring, paste validation, idle review, source identity, host-private custody, provenance and exact authority binding; wire only the qualified private workflow profile, pause/resume, separate one-shot result, explicit Keep/attach/publication, and shared /author and /create. Preserve Plan, queue and permission behavior. |
| 2 · Installed library and customization (ADR-0194) | Lazy offline templates and bounded personal custody; explicit source-qualified browse/search and review of variants. No implicit global migration, shadowing or publication. Provenance, source/route and confirmation rules apply unchanged; qualify each managed launch producer before enabling it and collect install/package evidence. |
| 0c · Remaining admission profiles and producers (ADR-0195/0196) | Separate qualification of workflow read-only-tool, asynchronous media and remaining general supported profiles and all fresh producers. May follow initial text/data activation; general resume and follow-up close-out remain open until complete. No widening of v2. |

## Step 0a acceptance — shared admission and recovery foundation

- Additive migration leaves existing snapshot bytes, inputs, events and
  historical rows intact; marker is persisted-only (no logical RunSchema or
  CLI JSON row leakage). Verify starter-atomic marker/snapshot and the
  first-owned-event barrier before dispatch, exact frozen graph and
  authority binding agreement. Opening DB or failed preflight does not
  attest a run. Test historical NULL, dispatch-disabled staging version 1,
  v2, unknown non-null, unsupported recognized version and row/event or
  binding mismatch; do not rewrite any old records.
- Preserve legacy unmarked controls: explicit verified fallback satisfies
  modalities and tools on one candidate, unsupported/split-candidate/missing
  metadata refuses, no generative-primary fallback, inherited modality
  compatibility. No silent change in existing shell/Home admission.
- Prove strict replay and lease release on incompatible continuation before
  registration/scheduling, key/secret/provider/MCP resolution, gate
  commitment or egress. Test interrupted initial publication leaves no
  resumable marked prefix without the barrier; read-only tolerant history
  remains inspectable. Pin exact checkpoint/gate selection under the lease.
  Preserve in-process gate paths and non-dispatching budget rejection with
  strict identity/replay/ownership, with no new dispatch or key/MCP setup.
- Implement ADR-0196 C's real admission-blocked suspension under paused
  status, with typed event and derived durable hold enforced atomically
  before releasing the lease. SQLite-enforced refusal of incompatible
  mutation (not just an application check), atomic fenced continue/release
  and confirmed abandonment; no fabricated gate/job and no release window.
  Preserve original graph, authority, checkpoint, outputs, attempts,
  deadline, cost and gate/budget state across interruption.
- Actual immutable predecessor executable acceptance: a connection opened
  before migration, a new connection and startup reconciliation after
  lease expiry cannot terminally settle, delete or otherwise mutate the
  held run, including replay of a stale outbox terminal. Prove
  no mutation or dispatch on incompatible continuation and durable successful
  current transitions; archived parser-only evidence is insufficient.
  Record actual executable/build, minimum qualifying build and supported
  separate-home/backup rollback remedy.

## Step 0b acceptance — initial v2 tool-free text/data profile

- Qualify only the profile and producer matrix defined by ADR-0196.
  Positive classification of the exact frozen effective graph and invocation
  follows generated policy and verifies all effective tool grants are empty,
  inputs and outputs are text/data, only the allowed built-in node kinds
  and merge strategies are present (no authored JavaScript transform or
  condition), no external artifact references or implicit context/effect,
  and only verified official chat route candidates are effective. Cover inherited model, node override, ordered fallback,
  eligible primary with ineligible or unknown fallback, custom endpoints
  borrowing official labels, changed endpoint, read-only-tool and other
  profile exclusions. Check effective eligibility at preflight, fresh and
  resumed dispatch and retry/fallback boundaries; earlier successful
  validation is not sufficient.
- Private/generated reviewed workflow only: exact source/receipt/digest,
  route/effort, workspace scope, current parent/host ceilings, original
  durable authority binding and separate user confirmation. Stale review
  returns to review. Ordinary shell/Home stay historical until their own
  qualifying evidence; known managed saved/library entries cannot be
  launched through an unmarked shortcut. Standalone AgentSession is not a
  marked workflow producer.
- Marked fallback-bearing text workflow pauses, resumes and selects exact
  checkpoint/gate under lease; capability/identity loss refuses before
  new gate commitment and provider dispatch. Verify later runnable work
  can park after completed work or a consumed retry; restart restores
  original deadline, settled output/cost, exactly the next eligible
  attempt and frozen snapshot/authority. Test restored route continuation,
  retry expiry/exhaustion and changed route/scope refusal; no renewed budget.
  Include non-dispatching budget rejection and independently confirmed
  durable abandonment with an unavailable original route/workspace, no
  key/model calls, preserved history and post-settlement-only scratch cleanup.
- Test v2 reader rejects a later-profile version before key/secret
  resolution or gate commitment. Retain the actual qualifying v2
  executable for later activation's predecessor tests. Record the initial
  profile and actual predecessor evidence, minimum qualifying build,
  user-facing disclosure/recovery reference and remaining gates before
  enabling this producer. Full D64 cumulative review and distinct security
  sitting, plus the Step 1 producer/custody and generation-security gates,
  remain mandatory.

## Step 0c acceptance — remaining profiles and all fresh producers

These are owed independently of initial 0b qualification and do not block
the first separately qualified tool-free private launch. They are not
implemented or accepted by ADR-0196 alone.

- Qualify a separately versioned read-only-tool profile under the generated
  ceiling and current parent grants, protected paths and verified scope;
  qualify other eligible general workflow capability classes without
  silently broadening v2. Verify exact post-augmentation graph including
  authorized MCP tools where applicable, inherited/overridden model and
  every eligible fallback under the relevant profile. No new effect
  authority follows from qualification. Verify eligible custom/official
  routes consistently at preflight, fresh dispatch and resume without
  inferring support from unknown custom capabilities.
- A verified pending paid job can be recovered when a completed or future
  node's capability changes, at its original route and frozen cost basis,
  without new submission. Prove stable original provider/account or
  non-secret credential continuity, not keychain/env source labels. Mixed
  checkpoint recovery retains result and parks refused future work; retry
  after loss/expiry requires fresh dispatch admission. Changed/unverifiable
  paid-job route refuses; no fallback reattachment. Test media-only, mixed
  and expired/retry cases with no real provider expense. Existing unmarked
  media recovery remains subject to safe original identity under ADR-0195 C.
- Test real shell, ordinary Home, managed saved/library and any other
  supported fresh producer with exact reviewed profile admission and
  provenance, marker, authority and frozen graph as applicable, continuation,
  gate and downgrade evidence. Prove earlier qualifying executables reject
  each later contract version and cannot mutate its held run. Record
  each version/producer's minimum actual build, applicable full D64
  reviews, security sitting, disclosure and release/rollback evidence.
  The temporary rollout ends only after the maintainer accepts these
  outstanding full ADR-0195 gates.

## Step 1 acceptance — reviewed authoring, private custody and result

ADR-0197 refines the entry acceptance below: a recognized individually
submitted literal creation request prepares a tool-free in-memory draft in
foreground without another choice popup, while its explicit review remains
a separate user action. Prove exact originating text, sparse official model
metadata, ordinary review/chat exclusion, cancellation without losing a
prior draft, and no file or execution on preparation. No private launch or
model-controlled delegation follows from this refinement. [ADR-0198](../../../decisions/0198-reviewed-text-drafts-can-be-tested-with-supplied-samples.md)
adds a separate operator-confirmed text sample test and explicit project-agent
preparation; neither is evidence of qualified private execution.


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
  roots, no tools in initial v2, no commands, external connections or secret
  slots. Test fresh private/generated workflow path with private review,
  v2 marker and admitted authority metadata; pause/resume under original
  verified workspace,
  including resumer in a different cwd, missing/replaced original scope,
  changed scope/grant/route, refused escalation, explicit permitted
  reinspection and restore-or-restart/abandon remedy. Other fresh producers
  and profiles require their own evidence before enablement under 0c.
  A persisted ceiling never supplies a fresh grant. Test post-augmentation rejection even with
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
  no secret values/slots, explicitly tool-free initial v2 effective graph,
  generated prompt untrusted and ADR-0060 data boundaries preserved. Independent review of source/receipt, authority,
  protected storage, provenance, publication, results and resume. Prove
  no malformed draft reaches execution, no hidden context transfer and no
  implicit durable save. No remote live fixture needed.

## Step 2 acceptance — library

The definition-browser increment implements explicit bundled and personal
selection, reviewed copies, operator-owned custody and a minimal text-agent
current-model variant. It does not qualify managed publication, execution,
general delegation, or automatic result delivery. Those acceptance gates
remain open.

- Installed offline fixtures with no startup provisioning or scan; stable
  source-qualified names, no project shadowing or silent fallback, old global
  files untouched. Browse Project/Library/Temporary with distinct source
  and custody. All bundled templates are validated benign tool-free data
  tasks. Personal variants preserve generated origin/ceiling and the library
  scope; never write back or overwrite an installed template. Template
  launch only after independent source/producer qualification under the
  admission profile; no historical shortcut for managed definitions. Test route/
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
  storage, caps, metadata, projection, profile/producer disclosure and
  recovery (restore/new-run/abandon), linked from the inventory, CLI
  commands and chat reference before enabling a producer.
  Track each implementation checkpoint, focused results, deferred gates,
  reviewed revision and actual qualifying/predecessor executable in
  [implementation-log.md](implementation-log.md); record the exact minimum
  qualifying build and supported rollback procedure in release evidence.
  General ADR-0195 qualification and this follow-up remain open until
  0c and all producer gates are accepted. Do not mark general 2.6.N/O/P
  complete.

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


## ADR-0196 design review disposition (2026-12-05)

The three supplied reviews converge on staging the initial profile but
require a non-reusable version, a positive capability check, and a durable
protected block. ADR-0196 is Accepted with these corrections; none is a
claim of implementation or acceptance-test passage.

| Finding | Decision / acceptance gate |
| --- | --- |
| Profile vs producer, initial ceiling, reviewed authority and positive route proof | ADR-0196 A–B: v2 explicitly tool-free subset of generated ceiling; all candidates verified official chat only; exact receipt and binding; matrix keeps other launches out until qualified. 0b/1 and later 0c. |
| Contract/profile identity and earlier readers | ADR-0196 A/C: v1 staging refuses dispatch, v2 never reused, later versions refuse before key/gate commitment. Shared barrier and actual executable evidence, 0a/0b/0c. |
| Tolerant predecessor reconciliation; durable retry, deadline and blocked run | ADR-0196 C: paused admission-blocked event, event-derived hold, mandatory database enforcement and fenced transitions; actual predecessor and pre-migration connection tests. 0a/0b. |
| Original identity lost or scope unavailable | Explicit no-dispatch abandonment with terminal history preserved and cleanup after settlement. 0b. |
| Delivery prerequisite, paid media continuity and outstanding qualification | 0a/0b before initial producer activation; 0c media, read-only-tool and remaining profiles/producers separately owed. ADR-0195 amended without weakening historical safe identity rule. |
| ADR format, amendment linkage, evidence/disclosure and exit criteria | Dated ADR amendments, plan and live-status linkage; implementation-stage canonical references, reviewed revisions, minimum build and D64 evidence required before activation; no general close-out yet. |
