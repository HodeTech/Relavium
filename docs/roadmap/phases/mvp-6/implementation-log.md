# MVP-6 implementation record

- **Status**: Complete and merged to `main` through [PR #105](https://github.com/HodeTech/Relavium/pull/105) on 2026-12-06 (merge commit `ee5514136`); the accepted authoring/private-run follow-up and the remaining qualification items stay open.
- **Date**: 2026-12-06
- **Plan**: [MVP-6](../mvp-6.md)
- **Decisions**: [ADR-0058](../../../decisions/0058-relavium-authoring-package-and-conversational-authoring.md), [ADR-0060](../../../decisions/0060-session-ctx-prompt-interpolation.md)

## Design and scope

Starting baseline `ed766d0d` on `development`. The maintainer supplied three document
reviews, followed by independent design review. Commit `15e3d922` records the revised
and accepted ADRs and contracts. No new runtime library was added. The phase is
limited to CLI conversational authoring, shared validation and session invocation
data; model-initiated execution and child/background agent orchestration retain their
separate phase-2.6 workstream homes.

## Implementation and review history

| Step | Implementation | Independent round 1 corrections | Fresh cumulative round 2 corrections / disposition |
| --- | --- | --- | --- |
| 1 · Shared preflight and portable references | `ec3c2a35` | `37034ecb`: admission order, artifact and catalog boundaries, reference preparation and compatibility | `b3f0c317`: reference/provider-qualified admission, legacy resume and model routing. Independent correctness and security review findings reconciled. |
| 2 · Reviewed authoring | `6fbec8ff` | `b77f638d`: independent standalone launch, artifact/workspace identity, configured-model starter, literal-preserving review and generated-schema policy | `d121690e`: bound review presentation, full destination inspection, checked directory provisioning, launch result visibility and real terminal-host focus. Two experience and two security reviews reconciled. |
| 3 · Named invocation data | `68d4e495` | `cf1ae819`: nonempty expanded prompts, cache-prefix accounting, transient ownership and cancellation, host reseat, and the export-tip preference regression test | Fresh correctness and separate security sittings both passed the cumulative Step 3 diff. The remaining low documentation finding is closed by this record and the live deferred-task update. |

Final integration correction: `8ef7c589` reconciles the full-gate expectations and removes
the duplicated native busy Escape hint. An independent close-out reviewer classified
all 44 failed assertions; reruns of the affected 556 tests passed.

This preserves the implementation and review history rather than squashing the
independent corrections. The security sittings checked generated workflow grants,
auxiliary-request authority, filesystem identity and publication, launch binding,
authored-vs-invocation provenance, event/history privacy and resume/export.
No provider SDK type crosses the seam; the shared package uses only core and shared.

## Behavioral evidence

- Step 1: focused authoring, catalog, CLI, core and database regressions passed.
  Referenced-agent workflow launched through the normal host, parked, and resumed
  after the source agent was removed using the frozen graph. Portable export/import
  retained the resolved content. Existing input refusal and legacy provider routes
  retained their behavior.
- Step 2: deterministic starter and configured-model examples, bounded model
  correction without tools, precise native no-overwrite save and separate launch
  confirmation. The deterministic standalone run exercised the real launch host and
  durable history without an API key. Both actual chat hosts rendered the authoring
  review at 80×24 with no color, refused Save in Plan, retained the draft and restored
  the composer on Esc. The real chat command and settings writer confirmed the export
  tip appears once when enabled and does not appear when disabled.
- Step 3: direct parser, constructor, provider-wire, fallback/tool-round, memory-none,
  historical resume, CLI model reseat, export and error-projection tests. Named inputs
  are absent from direct machine-event and durable-context projections; ordinary
  model output can quote supplied plaintext. The original no-input Anthropic wire
  fixture remains byte-identical. Independent second reviewer ran 201 targeted tests
  across core, shared and CLI, all passed; the separate sitting found no blocking issues.
- Existing no-TTY policy, credential custody, MCP consent, and effect authority are
  unchanged. See [the user-facing authoring contract](../../../reference/cli/chat-session.md#create-and-describe-an-artifact)
  and [session input contract](../../../reference/contracts/agent-session-spec.md#named-invocation-data-mvp-6-step-3).

## Performance evidence

Independent local measurement on `68d4e495`: Apple M5 Max arm64, Darwin 27.0.0,
Node v22.23.1, Vitest 3.2.6. Temporary isolated project/operator home, no DB or
provider calls. Each stage has one first call and 101 repeated calls. Times in ms;
nearest-rank p95. Fixture creation and initial workflow source parse excluded.
The isolated stages were measured after the combined calls; their first figures
are not cold-process or cold-filesystem claims.

| Workflow | Stage | First | Median | p95 |
| --- | --- | ---: | ---: | ---: |
| Inline agent, one node | Full preflight | 0.924 | 0.009 | 0.075 |
| | Resolve | 0.010 | <0.001 | 0.001 |
| | Validate | 0.017 | 0.008 | 0.010 |
| Eight external references, eight sequential agent nodes | Full preflight | 9.703 | 3.651 | 5.093 |
| | Resolve | 3.427 | 3.248 | 3.720 |
| | Validate | 0.074 | 0.028 | 0.037 |

Resolution includes verified descriptor reads, agent parsing and effective
serialization/reparse. Source inspection confirmed the reference count is
checked before I/O, distinct canonical files are opened once per preparation,
and cumulative bytes and YAML-token budgets are enforced. See the
[workflow reference contract](../../../reference/contracts/workflow-yaml-spec.md).
The guide and authoring scans are lazy: ordinary chat render and keystrokes do
not perform them.

## Repository and release gates

- Workspace lint, typecheck and builds: 21/21 tasks passed on the reviewed
  implementation, including the engine and authoring purity fences.
- Test isolation, DB migration sync, tools typecheck and lint, lint fixture
  fences, engine dependency allowlists, CLI bundle closure and compiled CLI
  bootstrap passed locally.
- Full workspace gate: shared 1,851, llm 2,712, core 6,320, db 1,358, authoring 9
  and mcp 251 passing tests (13 platform/fixture skips). The first complete CLI run
  passed 31,991 tests, skipped 82 and identified 44 failing assertions across 13 files.
  Corrected the literal palette/help inventory, geometric window counts, export-tip
  notification expectations, fixed catalog diagnostic and named-input descriptor.
  The legend guard caught a duplicate Escape instruction; the existing native footer
  is now the sole source. All 556 affected regression tests passed in focused reruns;
  the full CLI rerun at `8ef7c589` passed 32,035 tests (82 skipped; 1,251 files passed,
  nine skipped). The enforced package coverage gate passed 12,501 tests with 13
  skips across 474 files; overall line coverage was 95.16% (LLM 97.74% lines,
  95.50% branches; MCP 96.56% lines, 91.30% branches).
- Budget replay smoke and the package candidate/finalize/pipeline suite (102 tests)
  passed locally.
- PR #105's initial quality and CI checks caught new-code complexity and source
  tooling assumptions about the moved authoring parser. `4376d0af` addresses the
  25 Sonar annotations without weakening authority, bounds, or behavior; three
  independent reviewers found no regression. Focused follow-up tests passed
  across CLI, authoring, and core, including standalone wait and cancellation.
  The refactor also keeps the exact file identity check separate from single-link
  admission. `24d8c4c0` restores the source-only graph's authoring resolution. Packed map
  verification now requires seven distinct named call sites, preserving the
  original three CLI and two core sites and retaining both moved authoring sites.
  All 121 package-tool tests passed, followed by all 19 symbolication tests after
  strengthening the minimum. The install-only collection passed with 600 cases
  (two more than MVP-5), and the native-child inventory remains 71. The independent
  tooling reviewer confirmed the source chain and guard preservation, with both
  recommendations addressed. SonarCloud passed on `f8ef566f`; a complete
  hosted acceptance on the ultimate head is still required.
- PR #105's independent reference-admission observation is corrected in `c942042d`.
  A supplied external reference digest is validated independently of the source digest;
  source-only confirmation still binds the absence of references and unbound CLI
  invocations retain their behavior. The independent focused review found no
  correctness regression. All four binding combinations and normal host behavior
  are covered by 65 passing focused tests, with targeted lint and CLI typecheck.
  The subsequent stable-tree full CLI suite at `c942042d` passed 32,044 tests
  (82 skipped, 1,251 files passed and nine skipped). An intervening suite had
  collected a new test against an earlier transformed module while the PR
  correction was being edited; it is not counted as final acceptance. The
  repeated enforced package coverage gate after the Sonar correction passed
  all 474 files and 12,501 tests (13 skips), at 95.16% overall line coverage.
- The packed CLI and product-map jobs also passed on `f8ef566f`. The eight
  W8/Wave 2 jobs then reported the same remaining exact source-location drift
  in the existing create snapshot warning. `6e585999` uses one prepared parsed
  artifact for the write and the existing warning call, with no change in
  warning or admission behavior. All 49 focused create, project and notice tests
  passed. The hosted gates must confirm the final head.
- Compiled CLI smoke: isolated home/project, no provider key; `init` → `import` →
  `export` → deterministic `run` with a supplied text input produced valid NDJSON
  and `run:completed` (nine events). This exercises the bundled authoring preflight,
  not a release-complete packed artifact.
- Packed CLI acceptance requires the release-complete native platform asset
  matrix. Local assets are development-current only; the packed gate failed
  closed with `INCOMPLETE`. Do not treat the local partial artifact as a release
  candidate. The hosted package workflow owns full platform evidence.
- The two pre-existing CR-64 legacy resume-admission questions are not changes
  introduced by MVP-6; ADR-0058 preserves the legacy behavior and the existing
  dispatch-time authority. Their tracked scope remains in
  [deferred tasks](../../deferred-tasks.md#phase-265-w6-residuals--cr-64-adr-0094-2026-09-02).

No merge, published version or final-head CI success is claimed before the
maintainer PR review and checks.

## Maintainer follow-up review (2026-12-05)

The maintainer supplied 21 additional inline findings and a normal-chat
PR-description authoring journey. The reference-only digest finding duplicates
`c942042d`; the source-copy authoring package finding is already corrected by
`24d8c4c0`. Two resume-catalog findings require a durable distinction between
historical and newly admitted snapshots; the separate proposed decision awaits
maintainer approval rather than guessing from the snapshot or its timestamp.

The 17 other findings have been reconciled: `7cc56ee1` keeps safe pre-publication
refusals in review, retains native cleanup uncertainty, separates encoded and
literal preview markers after credential masking, repairs only missing catalog
children, relays standalone run notices, honors invocation-only model routes,
preserves historical variables only in durable persistence, and uses current
custom-route identity on resume. `958b4f92` walks only schema-valued positions
while retaining genuine regex refusal. `f6ad91e0` aligns official-route tool
capability checks with runtime and explains text-vs-object fan-in in the existing
authoring guide. `b5e1648e` preserves read-only native failure provenance;
`c8a5fcfd` names the existing session-context exports explicitly. The phase
plan and ADR-0058 clarification now match the delivered contracts.

A fixture based on the reported Turkish prompt passes generated preflight and
the real engine with an offline provider: both text-analysis branches overlap,
the report agent receives both outputs via direct references, and the final
report is present in the terminal event. It does not establish a live model's
quality or ordinary-chat immediate authoring support. The proposed follow-up
design keeps validation, private execution, result display and separate
publication as explicit host-owned operations; that implementation is not
claimed here.

Focused checks: 353 CLI tests passed (one existing skip), including persistence,
gate admission, authoring, native-stage cleanup, standalone launch and review.
The invocation-only Home starter journey and parallel report fixture each passed
separately; core catalog 27, authoring 12 and database client 25 tests passed.
Independent focused and cross-package reviewers confirmed the corrections.
Workspace lint/typecheck passed on the reviewed tree; hosted CI acceptance is
still separate. The preceding `bf7e08d3` hosted run passed SonarCloud but the
Linux x86 native metadata profile reported a Rust custody-test failure; the
dependent jobs refused the failed native asset prerequisite. No native test
ceiling or platform gate was changed in this follow-up.


## Follow-up design accepted (2026-12-05)

The maintainer reviewed and accepted the corrected [ADR-0194](../../../decisions/0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md), [ADR-0195](../../../decisions/0195-workflow-resume-retains-the-admitted-catalog-contract.md) and [delivery plan](authoring-from-chat-follow-up.md). The ten additional PR findings were corrected in `f1728ea2`, `7d0065e7`, `c89da3e4` and `4660e191` (destination identity, reference/key/route admission, generative capability, adapter authority and nested schema policy). The independently exercised targeted suites passed; Windows case-only reference evidence remains platform-bound. The three approved delivery steps have not yet completed.

### Follow-up implementation checkpoint (2026-12-05)

- ADR-0195 foundation: `029764b4` persists the first fenced admission event before node work; `8a8f92f7` introduces additive migration 0028 and exact one-run arming; `edeaf759` disallows an impossible completion before the barrier. The CLI verifies immutable row/replay agreement and pins the selected checkpoint sequence under the engine lease (`57ba5448`). No production caller arms marked creation yet, and `7002cb03` refuses unqualified marked dispatch before secret/key/MCP setup. The actual ordinary run/gate fixture (`3a15ba30`) confirms the refusal retains the event history unchanged. An archived `04b5baf1` shared parser and SQLite strict reader rejected the actual persisted marker in a local in-memory fixture. Full predecessor execution/discovery and route/candidate scheduling acceptance are not established by that result.
- ADR-0194 preview: `98cc66ba` adds selected-kind isolated drafting, local typed validation and session-owned private retention; `81f85f7e` advertises the explicit user-operated authoring action in attended chat. `2f7fed6c` fixes selected-route continuity, owner-scoped discard of obsolete drafts, stale receipt handling and review labels; `9610afec` distinguishes memory-only retention and carries existing advisories. The preview is not a launch or publication grant. It accepts single-line flow YAML/JSON through the current native field; complete multiline paste, private execution/result capture, provenance and library remain open.
- Additional PR-finding regression check: `c75f48c6` restores provider-independent tool refusal before the key service, while keeping the actual endpoint projection for capability checks. The existing ordinary workflow characterization and 200 chat tests passed. Integrated final CLI group: 270 passed and one existing Windows-only skip. The DB history/migration group passed 235; shared 1,859 (one existing skip), core engine/checkpoint 241, isolated authoring/guide and focused provider/package suites passed. Workspace lint/typecheck completed 20 tasks successfully; migration sync passed. Two independent review passes of the implemented increments were performed and verified local corrections applied. This is not full phase or hosted CI acceptance.
- The independent reviews identified two new qualification issues: the current media checkpoint lacks a sufficient stable account/credential continuity proof, and older interrupted-run discovery does not recognize a new blocked-only suspension. [ADR-0196](../../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md) records an explicit staged qualification option. Keep private launch unavailable and the MVP-6 follow-up open until its relevant qualification gates are met.

### ADR-0196 reviewed implementation checkpoint (2026-12-05)

The maintainer accepted the design following three independent document
reviews. The [review disposition](authoring-from-chat-follow-up.md#adr-0196-design-review-disposition-2026-12-05)
records the corrections. The review observation about duplicate MCP
documentation ownership belongs to the parallel MVP-9 decision: the
shared-core reference owns protocol/credentials/discovery/grants, while the
CLI reference owns the operator interaction and publication/cancellation
result. Its in-progress files were left with that work.

- `a95caee5` records acceptance. `c84728cd` implements positive tool-free
  classification, rejecting unqualified routes, implicit context,
  executable expressions, external references, secrets and media.
- `dc1f344c`, `748f14fc` and `118e6179` add the strict v2 marker,
  durable admission hold and release projection, retry witnesses, fenced
  write protection and migration 0029. `c282eb5f` isolates contradictory
  replay per run.
- `cb4338f3`, `148315aa`, `cb32a9c5` and `3ca07bca` distinguish held work
  in Active, status, logs and gate discovery, with independently confirmed
  no-dispatch abandonment. A user cannot confuse a hold for an actionable
  gate or media continuation.
- `36fed22a` exercises the parallel Turkish PR-description workflow through
  the marked engine and file-backed history with an offline provider.
  `45737a1a` restores the exact selected hold under the lease with the frozen
  graph, retained retry and deadline basis, and a reserved run identity.
  `cb5757d6` provides internal private source receipt, custody and quota
  isolation. `387ee016` adds the private prepare path, exercised with a genuine associated
  receipt through SQLite and the actual engine; no project source discovery,
  model tool grants, secret prompt or MCP connection is required.
- Archived predecessor evidence: actual built shared/core/DB code from
  `04b5baf1` and `d2e166c8` was used against the migrated SQLite history,
  with the old connection opened before migration. Old engine reconciliation
  after lease expiry refused terminal settlement of a v2 held run, made zero
  executor calls and preserved its history and paused status; the lease was
  released. This is executable engine/DB evidence, not full packed CLI
  predecessor acceptance. No minimum qualifying production build is asserted.
- Local verification includes marked classification, shared suspension and
  checkpoint replay, 243 DB history tests, migration sync, 294 final focused
  core tests and 245 focused CLI tests (including custody, source resolver,
  private prepare and parallel offline fixtures). Independent reviews corrected strict retry/replay, floating
  action selection, read-only discovery, clock basis, source custody and
  association quota. The workspace lint/typecheck gate passed all 20 tasks and the build gate
  passed all seven tasks.
  Hosted CI at the prior head `d2e166c8` was not green; its run reported a Home
  provider-picker timeout and incomplete secrets causal-control checks.
  The timeout was reproduced locally and traced to the fixture not
  answering the unsaved-draft replacement confirmation. The corrected
  isolated test passed in 17.8 seconds under the unchanged timeout. The
  causal-control results require a successful hosted check.
  This checkpoint does not claim full hosted CI, Step 0a/0b, or general MVP-6
  completion.

The initial private producer stays disabled. Outstanding qualification
includes already-released/unentered recovery, late-entered admission refusal
without inventing a retry, final provider-send admission and marked gate and
budget continuation. The attended temporary run/result and multiline entry,
source retirement and recovery inventory, explicit library and remaining
profile/producers under 0c are still open. No current production reader may
claim these as accepted or open a wider execution route.

### Direct conversational authoring correction (2026-12-05)

User feedback showed that the advertised authoring hint still sent an
ordinary chat request to the model, which referred the person to `/author`
and returned speculative, invalid YAML. The popups then asked for the same
description again. That was a real product-entry gap, not a malformed user
prompt. The correction implements the accepted ADR-0194 direct-offer
contract in the shared attended chat line handler; see the canonical
[chat authoring reference](../../../reference/cli/chat-session.md#create-and-describe-an-artifact).

Product comparison: [Claude Code custom subagents](https://code.claude.com/docs/en/sub-agents),
[OpenCode agents](https://opencode.ai/docs/agents/) and the
[Codex skill creator](https://developers.openai.com/plugins/build/skills)
make reusable definitions discoverable through product-owned flows rather
than requiring a user to invent configuration syntax. Relavium keeps its
separate validation, publication and execution review while removing the
unnecessary slash-command lookup and repeated description.

The direct offer is user-operated and does not introduce a model-facing
execution tool. It covers recognized literal requests in Turkish and
English, preserves unrelated ordinary chat and attachment/queue behavior,
and uses selected-kind strict generation and review. The existing project
workflow producer remains distinct from private custody. For a user-started
saved project workflow, both chat surfaces show the bounded completed
report from durable run history. The exact reported Turkish PR-description
request is exercised end to end with an offline, selected-model fixture,
three actual engine calls (two parallel analysis branches and report
aggregation), independent save and run confirmation, and all three displayed
report headings. Both compact chat hosts render the direct offer and restore
composer focus on cancellation. The report is display-only, not an
instruction or chat-context attachment. Private dispatch, one-shot agent
execution, complete result provenance and library acceptance remain open
under ADR-0194/0196; no private temporary execution route was enabled here.

The implementation is in `a17197e1` and `559b5725`. Two independent review
rounds tightened pre-generation selected-route validation, stale retry
handling, literal first-message custody, conservative recognition and the
accepted run identity (`f3bf361b`). Local workspace lint/typecheck/build
passed 21 tasks; final CLI typecheck, latest build, 262 direct/host/run tests,
256 additional CLI regression tests (some overlapping), the core hint
tests and 57 DB coverage/admission tests passed. Previous hosted CI
(`47522483651`) also exposed an incorrect assumption that the entire database
contains exactly the twelve session-coverage triggers. `d59c99d3` retains
the exact session table inventory and leaves the new independent admission
triggers intact. The hosted secrets causal-control gate remains unconfirmed;
do not claim final hosted or private-profile acceptance.

### Foreground authoring and sparse text-route correction (2026-12-05)

The supplied Haiku 5.5 failure was traced to a local `model_catalog` row
with empty capability JSON and a separate shipped `model_metadata` entry
explicitly stating text input/output. [ADR-0197](../../../decisions/0197-explicit-chat-drafting-does-not-need-a-choice-popup.md)
records the narrow tool-free preparation remedy and user-operated foreground
entry. The actual adapter's official identity is required; no capability
flags are invented and no credentials are retrieved for local inspection.
Both Home and standalone chat pass their pinned adapter facts. The sparse
row regression uses the real migrated SQLite shape and an offline model.

A literal creation request now prepares an in-memory definition without an
initial choice or generation popup. The chat reports status and supports
Escape; the previous draft remains until explicit replacement succeeds.
The normal review action still owns publication/launch; ordinary PR review
requests are not intercepted as artifact requests. The existing
user-started project workflow view displays bounded actual node progress
and supports stopping only its accepted leg. No model-facing autonomous
execution or private launch is activated; the remaining ADR-0194/0196
qualification obligations are not counted as delivered.

The foreground correction received two independent review rounds, including
actual Home controller wiring and compact terminal rendering. The follow-up
fixes retain the exact literal description only for recognized creation
requests, exclude more ambiguous/quoted requests, preserve the CLI credential
screen and normalize typed local metadata read failures without a second
paid generation attempt. Both real Ink surfaces test visible preparation,
readiness, Escape cancellation and retention of the previous draft at 80×24.
The final targeted CLI suite passed 381 tests across 25 files. The actual
Home sparse-catalog fixture passed separately; the complete authoring package
(51 tests), core context/auxiliary-call fixtures (24 tests), and workspace
lint, typecheck and build (21/21 tasks) passed locally. The project run fixture
uses offline model responses; this is not a live-provider qualification.

The preceding hosted run `47525497411` also exposed ordinary Home first-message
whitespace drift, strip-only constructor syntax in the native test host, and
stale checkpoint-wrapper assertions. These were corrected; all 17 targeted
native/custody/checkpoint tests passed. Its three secrets causal-control shards
reported stale complete-file workload counts. The ordinary gate and serializer
suites independently passed 78 and 29 cases respectively; only those declared
counts and the associated provenance assertion were synchronized (12 provenance
tests passed). The controls and their semantic witnesses are unchanged. Hosted
causal-control and combined CI results still require a new run; no hosted green
result is claimed.

#### Standalone agent diagnostics and live prompt visibility

A user reported the two-attempt rejection for a standalone text agent and
that the submitted prompt disappeared. The rejection proved that candidate
validation failed, not that the selected model was unavailable; the actual
rejected candidate was deliberately not retained. The shared foreground
handler now renders the redacted description as a live user row before
preparation, without creating an ordinary session message or including the
request in subsequent model context. The generator supplies a selected-route
standalone agent example, permits the equivalent JSON mapping, and returns
closed, value-free validation guidance to the single correction attempt and
then to the person. No validation rule, tool grant or launch admission is
relaxed. Tested success, invalid candidates, cancellation, credential-shaped
input, ordinary follow-up isolation and both compact chat surfaces; actual
Home sparse-catalog fixture and core auxiliary-context checks passed.

#### User-confirmed text sample and explicit project-agent preparation

[ADR-0198](../../../decisions/0198-reviewed-text-drafts-can-be-tested-with-supplied-samples.md)
separates a useful text-only sample test from actual private runtime admission.
The chat accepts an explicit `test draft:` / `taslağı dene:` composer request,
including multiline text, and the private agent review has a one-line sample
action. Both require a native independent confirmation. The exact current
minimal agent and sample are revalidated, including selected official route,
empty tool grants and current non-Plan mode. The request is one named,
accounted auxiliary on that route; results appear in a bounded separate view
and not in durable session messages or subsequent model context. The normal
project producer also accepts explicit project-agent intent at initial
creation without converting a private receipt. The normal project workflow
save/input/launch path is unchanged. Neither path qualifies private execution,
general delegation, durable result attachment, or the library.

Local evidence includes the actual Home Haiku 5.5 sparse-catalog fixture,
real shared chat-handler sample success and confirmation refusal with
multiline input, 80×24 tests of both mounted chat surfaces, and a real
project workflow engine run using offline provider responses. The broad
CLI increment regression passed 415 tests across 27 files; 26 core
context/auxiliary tests and all 21 workspace lint/typecheck/build tasks
passed. Two review rounds tightened exact input indentation and added
full generated-guidance review before confirmation. The 60 final focused
recognition, chat and native-flow tests passed. No live provider-call
qualification is claimed.

#### Explicit bundled and personal template library

The definition-only increment of ADR-0194 E adds `/library` to Home and
both interactive chats, with shared source-qualified selection in the
existing authoring review. Seven bounded offline templates are shipped
(five benign text agents and two parallel text/data report definitions).
Personal definitions use the separate checked `library-v1` snapshot store;
explicit Keep is idempotent for the original receipt, and discard is
identity-bound. The ordinary project catalogs and session-kept drafts are
not silently merged. Selected definitions are revalidated into fresh private
receipts. A minimal personal agent may be explicitly copied on the current
verified model, preserving the original. The personal list filters bounded
metadata locally. A successful text sample can offer independent
**Keep agent definition in library**; no result bytes are persisted.

Independent review corrected metadata/slug equality at selection, exact
variant eligibility, source labels and the personal search experience.
The actual Home landing and Home-chat library routes, the production
standalone authoring/report port, and both compact Ink surfaces are tested
with offline fixtures. Final targeted CLI regression: 832 tests across
37 files passed. The second independent review clarified the bare Home
owner boundary; the actual Home fixture passed separately with the review
notice and absence of personal Keep and sample actions pinned.
All 21 workspace lint/typecheck/build tasks passed after the final correction.
The template catalog is present in the built CLI. This is not managed
publication or launch qualification, private runtime acceptance or general
model-started orchestration; the corresponding ADR-0195/0196 gates remain open.

#### Operator transcript review of the library increment

Reviewed the reported findings against `e67b2abfb`, not only the original
feature commit. ADR-0194 C already defines separate private and personal
128-record / 64 MiB limits. The origin session identifier is existing exact
receipt provenance, not a session grant, and is retained only with the
personal copy. Separate snapshot bounds and recovery/discard coverage exist;
no quota redesign or schema migration was warranted.

Validated template preparation now precedes replacement consent, with
current route, exact definition and live receipt checked again after consent.
Unavailable bundled routes do not offer Load. The personal Keep action is
bound directly to a live draft owner and an empty tool ceiling; browse
choices are an explicit closed set. New private preparation and retention
use the same source screening as the personal library. Existing private
inventory compatibility remains separate from current re-admission. A benign
simulated policy change pins the ability to inspect/discard an old record
without reopening it. Typed discovery guidance and its fixed file-vs-directory
error explain the correct alternative; Git inspection guidance distinguishes
truncated coverage from a full fixed-commit review. No access policy changes.

Two independent review rounds were performed (four reviewers). The final
scoped CLI run passed 414 tests in 28 files, core tool tests passed 154 in two
files, and the focused actual Home fixture and final three-test legacy
custody suite passed. A broader earlier Home/authoring run passed 522 in 28
files; workspace lint/typecheck/build passed all 21 tasks. No independent
reviewer execution was activated by these fixes.

#### General-purpose supplied-text perspectives (ADR-0199)

The proposed commit-specific review was replaced before admission with an
accepted, fixed-purpose independent text-evaluation capability in the normal
interactive built-in Auto chat. The host admits only the current literal user
text on a verified official route. The model chooses two or three distinct
named benign text perspectives, not another agent prompt, source, external
operation or tool set. Each lens is an independent accounted no-tools model
request, serialized under the session auxiliary lock; the parent receives
bounded results. Content-free live progress includes partial, cancelled and
not-started work. The built-in snapshot recognition list remains append-only;
legacy snapshots receive a truthful runtime capability label, unsupported
routes do not claim it, and workflow export omits the interactive-only grant.
No general child-session activation, arbitrary model-started workflow, or
managed worker definition retention follows from this increment.

Two independent review rounds found and corrected fatal ledger settlement and
captured observer error classification, route-specific and legacy `/agent`
labels, and incomplete-work progress. The actual standalone shared handler
proves two independent requests, parent-visible results, partial settlement
and Escape cancellation; the actual Home chat fixture proves the success
path without an authoring popup. The final complete Core suite passed 6,385
in 224 files (one skipped). The broad CLI regression passed 675 in 35 files
(one skipped) before final review corrections, and the final focused CLI
regression passed 210 in four files (one skipped) plus the actual Home fixture.
All 21 final workspace lint/typecheck/build tasks passed.
The requests were scripted offline; no live provider-output quality claim is
made. General orchestration, private workflow launch and child session
qualification remain distinct open items.

#### PR #105 review and CI corrections (2026-12-05)

The two supplied independent review reports were checked against the current
development tree. Corrections cover exact launch receipts and one-use
preparation, deterministic catalog selection and current effective model
routes, selected-branch provider availability, referenced-agent context
validation, adapter capability checks, and durable private inventory
publication and retirement. Generated and pasted definitions retain distinct
route validation rules, as documented in
[artifact custody](../../../reference/cli/artifact-custody.md).
The generated-route binding already in place was retained; the conflicting
suggestion to bind an explicitly pasted definition to the generation route
was not adopted.

The run-event corrections preserve single-run replay identity, bounded retry
metadata, starter ownership and elapsed-time accounting, pending human gates
during dispatch holds, and durable departure. The first marked profile remains
unavailable for production dispatch. Provider-entry admission/deadline
revalidation, recovery of committed but not started continuations, and a
durable representation of an entered but unsent attempt remain qualification
requirements, not features enabled by this review. They need coherent
execution and replay contracts rather than relaxing the existing fail-closed
behavior. Private source retirement is an internal store operation, not an
operator-facing launch or recovery action.

The previous PR quality gate failed its new-code reliability condition.
Both reported reliability bugs were deterministic ordering omissions in the
private draft code. Explicit comparisons replace implicit sorts; related
maintainability findings were addressed through bounded extraction without
changing quality rules or thresholds. The previous CLI CI failures also
included stale palette and tool-count expectations, an outdated remedy,
and a test harness that could starve pending host work. The mounted export
regression passed all four cases after the scheduling correction. The W8
baseline failure was the same outdated headless tool count. Three serializer
control jobs reported a workload count mismatch following an added test;
their expected test cohort was corrected from 29 to 30 without weakening
the controls or their witnesses.

Two fresh independent review rounds checked the runtime, CLI, custody and CI
changes. The additional marked replay identity correction passed its focused
65-case suite; the second runtime review passed 745 focused package cases.
The mixed human-gate and dispatch-hold terminal interaction still needs
mounted acceptance coverage before marked dispatch is qualified. These
corrections do not enable general chat-initiated child workflows or
tool-capable arbitrary delegation. Remote CI and the quality gate must be
evaluated on the pushed revision, not inferred from local tests.

Local validation completed all 21 workspace lint/typecheck/build tasks.
The full workspace test invocation passed all non-CLI tasks. The CLI run
passed 32,261 cases (83 skipped) with two outdated assertions: the revised
Home remedy and the old expectation that a custom chat adapter could emit a
text/image output combination on resume. Both assertions were aligned with
the actual behavior, and the two affected test files then passed all 95
cases. The final checkpoint tests and affected type/lint checks also passed.
This is a full-suite run plus focused corrections, not a second complete
workspace test invocation.

#### PR #105 merge checkpoint (2026-12-06)

[PR #105](https://github.com/HodeTech/Relavium/pull/105) merged `development` into `main` as
`ee5514136` on 2026-12-06T20:27:45Z; the reviewed head was `e10cadb2e`. The merge carries MVP-6's
three steps and their review corrections, the bounded `/activity` history for `chat resume`
(migration `0030`, a newest-32 settled root-worker/inline-run journal, read-only after resume,
credentials scrubbed before the row is written), and
[ADR-0206](../../../decisions/0206-node-22-compatibility-is-verified-in-two-tiers.md)'s two-tier
Node 22 verification (a targeted per-commit slice, with the complete sharded suite nightly and on
demand).

The final-head CI run `47697680000` and the merge commit's `push` run `47697793767` were still
queued when this checkpoint was written; no green final-head claim is made. SonarCloud's analysis
of the final pre-merge head reported one new-security finding, `githubactions:S6505`, on the
`node-floor-full.yml` install step. Follow-up commit `c13cc7a76` on `development` replaces that
install with `--ignore-scripts` plus a recursive rebuild of the two packages the repository
allowlists (`better-sqlite3` and `esbuild`); `10b2f7e56` closes the remaining Sonar maintainability
findings in the authoring and activity code. Both are behaviour-preserving and pass the targeted
suites, typecheck and lint. The remaining open Sonar items are maintainability findings, mostly
cognitive complexity and formatting in large pre-existing functions, not new security findings.

The first full-suite dispatch on `development` (run `47698567783`, `cc340da35`) passed shards 1, 2
and 4; shard 3 found three Unicode-16 edge failures in `terminal-widths.test.ts`. Follow-up commit
`cab623de6` fixes the product fast path for U+11A3A and makes the two Unicode-17-specific assertions
runtime-aware, without lowering the product's tmux check; the test is now in the per-commit targeted
slice. The fresh full-suite dispatch is run `47702372554` (`cab623de6`).

The merge does not qualify the remaining private/generated launch profiles or general child-session
activation. The accepted [authoring and private-run follow-up](authoring-from-chat-follow-up.md) and
the ADR-0196 staged qualification remain open; the earlier sections of this record own the
qualification evidence and the items still owed.

## Attended private text pilot

The [coordination work](../phase-2.7/implementation-log.md#eh--generated-text-work-and-sibling-waits)
on 2026-12-30 covers the private producer only. The [operator contract](../../../reference/cli/artifact-custody.md#attended-private-execution)
and [rollback procedure](../../../reference/cli/commands.md#compatibility-and-rollback)
apply before starting. Keep this entry separate from the status of
the released CLI and other [follow-up profiles](authoring-from-chat-follow-up.md#step-0c-acceptance--remaining-profiles-and-all-fresh-producers).

The protected v2 attempt and delivery reader needs at least `eb8048aa0`
for the [writer witness](../../../reference/shared-core/database-schema.md#temporary-workflow-custody)
and `ec79a75b9` for the revised suspension, capacity and lease checks.
The first qualifying local text pilot uses the reviewed source at
`e9d34c451` plus the [43-file manifest](../phase-2.7/qualification-results.md#eh--attended-text-pilot).
On macOS arm64 with Node 22.23.1 the retained build has runtime
manifest SHA-256
`2f6bf60582235579128691c558f181177a092cd39823a68e41eb5398cadd896c`.
Require the entire matching build. The entry file or package version
alone cannot identify its reader. This qualifies the supervised
one-shot agent and private text workflow paths for local integration.
The [corrected integration](../phase-2.7/qualification-results.md#eh--integrated-attended-reader-and-sibling-waits)
at `0beda3676` preserves the legacy command description, includes the
sibling control and repeats the compatibility checks. Use its matching
archive for that revision.
It does not qualify general library launch, editing private receipts,
managed publication, a release package or other platforms.

The [predecessor evidence](../phase-2.7/qualification-results.md#eh--private-delivery-compatibility)
covers v2, a later profile, earlier public releases and pre-0073 writers
on isolated histories. Use the same compatible build for outstanding
work and preserve both the home and its original workspace. An earlier
executable requires its own home or a pre-upgrade backup. Service-side
effects survive a restore. Reconcile any unsettled charges first.
No upgrade of a legacy or media run to v2 occurs.
