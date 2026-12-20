# CLI incident source register

[Diagnose mode](diagnose-mode.md) · [Evidence rules](../../../decisions/0234-record-classified-cli-failures-without-user-content.md) · [Local custody](../../../decisions/0235-keep-diagnostic-recordings-under-local-operator-control.md)

## Observation boundary review

A classified failure can be invisible to the person or recovered before
the final result. Count the occurrence once at its origin when known.
A later parent failure without a proven cause remains distinct. Never
correlate by time, user text or rendered wording.

Before introducing an engine observation, exercise three existing
[suites](../../../../packages/core/src/engine/) at `ab294cb75`.
The turn, session and M2 end-to-end harness passed all 433 cases.

| Reproduction | Available information | Gap and owner |
|---|---|---|
| `agent-session.test.ts`, retries a retryable failure | One normalized rate limit, then a successful reply. The completed turn reports success. | Only `agent-turn.ts` receives that internal chain attempt. |
| `m2-e2e-harness.e2e.test.ts`, flagship retry and failover | Three provider failures across two dispatches, one node retry and one cost update. | Inferring provider failures from retries or billed calls loses individual attempts. |
| `agent-turn.test.ts`, recoverable host execution failure | A failed read can become a tool result and the turn can succeed. | `agent:tool_result.success` also covers a normal refusal. A fatal tool dispatch can omit a result. The live tool observer is optional, with consumer-specific coverage. The dispatch owner still knows the classification. |

**Reviewed port (2026-12-19).** Add one optional synchronous `onTurnFailure`
to the existing session and workflow dependencies. Forward it to the
shared turn implementation including compaction. It receives only
a new discriminated union with these fields.

- A failed provider attempt supplies the closed reason class, positional
  attempt number and a coarse delivery fact from the normalized chain
  result. Distinguish an unknown delivery from a confirmed refusal.
  Keep real failures separate from cooldown skips, late coverage and
  cancellation. Link a later recovery only inside the same chain
  operation. A successful call alone produces no observation.
  Independent review identified a native repair predecessor with the
  same position. Count each physical occurrence, including that predecessor.
  Ignore final receipts. Pass an ephemeral symbol per chain operation.
  The CLI assigns recording-local ordinals and never serializes the
  symbol. Give the recovery its own order, retaining the initial reason.
- A tool failure supplies a fixed class at the classified result or
  refusal boundary. Skip an ordinary user decision, a pause to ask a
  question and cancellation. A declined or failed operation with an
  uncertain effect needs its delivery qualification. Include no tool
  name, destination, ID, feedback or duration-derived guess.
  Include classified returned failures once, excluding journal replay.
  Keep approval wiring faults, unresolved effects and managed-command
  attention distinct even when cancellation wins.
- No full tool result, attempt record, exception, pipeline context or
  free text is an argument. A throwing observer cannot affect accounting,
  authorization, retries, error propagation or the public event stream.
  The host chooses the subscription. No new listener on a stream,
  general logging port, vendor type, platform import or producer-side
  persistence. The LLM seam already carries normalized outcomes.

After wiring, those cases and `turn-failure.test.ts` passed all 437
tests. The workflow harness saw three failures and the successful
fallback in two distinct operations. A throwing callback left the one
charge, retry, gate and resumed output intact. The session harness
saw the rate limit and recovery despite a rejecting observer. The tool
harness saw one recoverable execution failure and the successful reply.
Direct checks covered native repair, late acknowledgements, overlapping
operations, unsuccessful returns, refusals, replay, cancellation,
managed effects and getters. These are producer tests only.

## Register before wiring

These are producer checks to run with and without the recorder.
[Source inventory](../../../analysis/diagnose-mode-2026-12-16.md#source-inventory-and-implementation-owners)
owns the population. The [closed vocabulary](../../../../packages/shared/src/diagnostic-incident.ts)
owns the machine codes and fixed report wording. Do not count a
rendered notice, read from history or Activity update again.

| Family | Existing observation or missing fact | Evidence to reproduce |
|---|---|---|
| Startup, CLI, authoring | Command entry after the global parser, configuration and typed command refusals | Invalid config, validation failure, early grammar outside activation |
| Workflow | Driver after its run guard, inline workflows and Home sample | Warning, retry, failed or paused work, timeout, settled failure and normal cancel |
| Session | Existing stamped consumer for Home, standalone, plain, JSON, print and agent execution. Budget warning at the governor | Failed tool under a successful turn, failed compaction and turn, normal rejection, warning with no display |
| Delegation | Child observer and first settlement, then parent delivery | Launch failure, failed nested child, late or uncertain delivery with a successful parent |
| Provider | Chain attempt, explicit provider and route checks, account refresh and catalog fallback | Recovered refusal, unknown send, stale list, unreachable endpoint and caller stop |
| Tools and access | Tool owner, reviewed file writes, Web, MCP startup, discovery, result, teardown and key lookup | Unsupported operation, returned error, partial write, unexpected denial, failed close and routine refusal |
| Storage | Store boundary, persister, history readers, resume and maintenance | Unreadable store, partial append, skipped or failed sweep, same failure before a healthy DB |
| Runtime | Native exit and background owners, terminal output and process warnings | Suppressed warning, failed sink, recoverable rejection, late fault and process termination |

No reliable observation covers an import before admission, native abort,
hard kill, power loss or complete resource exhaustion. A missing close
record does not prove the cause of termination. A provider or child can
hide its own internal failure. Only the outcome exposed to Relavium
is in scope. Diagnostics cannot inspect opaque SDK or child output.

## Integrated register · 2026-12-19

Use the [recording contract](../../../reference/cli/diagnose-mode.md)
and [closed site registry](../../../../packages/shared/src/diagnostic-incident.ts).
Every row below uses the same boundary. Only the active generation
of a participating command admits events. Unless marked warning (W)
or fatal (F), a site is an error. Expect one row per observed occurrence,
zero for the named controls. Recovered attempts and separately failed
effects retain their own evidence. A symptom displayed by multiple
renderers has one producer.

Paths below are relative to [CLI source](../../../../apps/cli/src/)
unless qualified. **File** means the fixture uses the real private
adapter and reads canonical rows after drain through
[the recording harness](../../../../apps/cli/src/diagnostics/recording.test-support.ts).
It checks every managed name and body for synthetic private markers
and control bytes before comparing site codes. **Projection** exercises
the classified result at the consumer through that same harness.
**Command** starts the compiled entry and its own writer. Keep those
distinctions when reviewing evidence. An injected port failure
does not certify an external service or a packaged platform.

| Producer and scope | Accepted sites and controls | Evidence and responsibility |
| --- | --- | --- |
| `run.ts` at typed command exit, `process/owned-storage.ts` | `configuration_invalid`, `invocation_refused`, `command_failed`, `access_failed`, `storage_failed`, `recovery_failed`, `unknown_failure`. Exclude parser and meta operations before eligibility. A classified exception keeps its identity at the generic handler. | Command, `tools/cli-bootstrap/diagnostics.mjs` and the scripting matrix in the implementation log. The command witness is a missing workflow. CLI owners retain coverage of each individual exit mapping. |
| `commands/drive.ts`, `commands/provider-definition.ts`, `commands/provider-rebind.ts`, `commands/provider-route-key.ts`, `authoring/authoring.ts` | `validation_failed` for rejected definitions, whether returned or thrown. No payload from the parser, authoring or shared validation. | File, `commands/provider-definition.test.ts` and `commands/provider-rebind.test.ts`. Command, `tools/cli-bootstrap/diagnostics.mjs` exercises an unreadable synthetic registry through `commands/model-explain.ts` and `commands/provider-route-probe.ts` with recording Off and On. Returned registry and commit failures use `storage_failed`. Declining a change stays quiet. The direct return path establishes why the global throw handler alone is insufficient. |
| `commands/drive.ts`, `commands/agent-run.ts`, `chat/inline-workflow.ts`, `home/sample-workflow.ts`, `diagnostics/stream.ts` | `node_retry` (W), `node_failed`, `run_timeout`, `run_failed`, `budget_exhausted`. Exclude ordinary cancellation, propagated node failure and the terminal of an observed timeout. A node reference alone cannot suppress an unobserved root failure. | Projection, `diagnostics/stream.test.ts`. Separate streams can use the same sequence. Engine owns stamps and retry order. |
| `commands/drive.ts`, `commands/signed-catalog.ts` and `diagnostics/stream.ts` | `receipt_uncertain`, `effect_uncertain`, `run_fenced` and `terminal_uncertain` once per distinct final condition, even when exit 8 takes precedence. `catalog_unavailable` for blocked catalog use. `media_status_unavailable` (W) and `cleanup_pending` (W) at their own notices. | File, `commands/drive-final-health.test.ts`. Separate the final departure from provisional health reads, a dispatch hold and its eventual outcome. |
| `chat/session-presentation.ts`, `chat/session-host.ts`, `engine/build-engine.ts`, `diagnostics/stream.ts` | `turn_failed`, `compaction_failed` (W), `write_uncertain`, `delivery_unknown`, `budget_warning` (W), `budget_unpriced` (W), `budget_exhausted` and `usage_unknown` (W). Exclude ordinary abort and declined review. Preserve uncertainty on interruption. | File, `chat/session-host.test.ts`. Projection, `diagnostics/stream.test.ts`. Use only the existing subscriber. A deduplicated notice that a cost cap could not apply is distinct from missing usage. `render/tui/legacy-mouse.test.tsx` also checks original terminal input and paste across the invocation boundary. Restored presentation and redraw do not emit incidents. For an open partial receipt retain only the numeric ordinal within its stream until settlement. Retiring the same loss does not add a second warning. After 256 simultaneously open partial receipts per stream, prefer an extra warning to suppressing a distinct call. |
| `packages/core/src/engine/turn-failure.ts` and `diagnostics/source.ts`, including workflow, compaction and admitted auxiliary requests | `provider_preparation`, `provider_refused`, `provider_limited`, `provider_overloaded`, `provider_timeout`, `provider_transport`, `provider_protocol`, `provider_context`, `provider_request`, `provider_filter`, `provider_failed`, `delivery_unknown`, `provider_recovered` (W), `receipt_late` (W). One occurrence per physical failure. Wait for the normalized stop before linking recovery. A filter or error stop cannot establish recovery. No cooldown or final coverage duplicate. | Core `turn-failure.test.ts`, `late-receipt-ownership.test.ts` and the reproductions above. Projection, `diagnostics/stream.test.ts`, including repeated attempt numbers. LLM owns normalization. Adapter exceptions never cross this port. |
| Core dispatch and the same CLI consumer | `tool_invalid`, `tool_failed`, `tool_unavailable`, `access_failed`, `approval_missing`, `approval_failed`, `sandbox_failed`, `command_attention`, `command_timeout`, `effect_conflict`, `effect_unrecorded` and `effect_uncertain`. Exclude human refusal and journal replay. | File, `chat/session-structure.e2e.test.ts`, including a handled tool failure. Projection, `diagnostics/stream.test.ts`. Core owns effect and delivery classification. No claim about the contents of an external command. |
| `engine/mcp-servers.ts`, `mcp/test-connection.ts`, `chat/session-host.ts`, `engine/build-engine.ts` and network receipts | `mcp_failed`, `mcp_partial` (W), `mcp_returned_error`, `network_failed`, `cleanup_failed` (W). A fulfilled local call can report a failure. An accessor, intentional cancellation or unsupported optional listing is insufficient. Web and network MCP use the dispatch receipt. | File, `engine/mcp-servers.test.ts`, `mcp/live-registration.test.ts`, `chat/session-structure.e2e.test.ts`. Projection, `diagnostics/stream.test.ts`. MCP owns the server boundary. No echoed output, URL, query, secret or response classification by message text. |
| `providers/model-diagnostic.ts`, `providers/route-adapter.ts`, `engine/providers.ts` | Explicit attempts use provider codes, `usage_unknown` (W), `delivery_unknown` and `receipt_late` (W). A separately failed receipt write uses `persistence_failed`. Exclude unsupported or skipped checks and cancellation before dispatch. | Provider, route and receipt suites cover branch outcomes. File, `commands/provider.test.ts` covers refusal, filtering, missing usage and success. No live account or paid request is needed for a recording. |
| `engine/catalog-refresh.ts`, `engine/model-refresh.ts`, `providers/route-discovery.ts`, `secrets/os-keychain.ts` | `catalog_stale` (W), `discovery_failed`, `credential_failed`, `storage_failed` and `persistence_failed`. A failed shared refresh counts once at the owner. A missing key and normal cancellation are controls. | File, `engine/catalog-refresh.test.ts`, `engine/model-refresh.test.ts` and `secrets/keychain-diagnostics.test.ts`. Hosts keep raw credential and transport data. |
| `delegation/host.ts`, `delegation/report-history.ts`, `chat/reviewer-port.ts` | `worker_failed`, `child_report_failed`, `child_report_unknown` and `reviewer_failed`. A confirmed send retains that status for `child_report_clipped` (W), `child_response_interrupted` (W) and `child_frame_missing` (W). A successful parent does not erase a failed worker. A promised prior report expiring before delivery is a dropped return. Re-reading status or repeating the same delivery does not create another failure. | File, `delegation/host.test.ts` and `chat/reviewer-port.test.ts`. `delegation/session.test.ts` checks two incomplete receipts on the root stream without duplicates on forwarded child streams. Keep child outcome, parent delivery and cleanup distinct. |
| `chat/persister.ts`, `db/open.ts`, `history/open.ts`, `history/per-run-read.ts`, `engine/media-gc.ts`, `engine/effect-retention.ts` and `process/close-quietly.ts` | `cleanup_failed` (W), `storage_failed`, `persistence_failed`, `checkpoint_deferred` (W), `history_partial` (W), `media_cleanup_failed` (W). Failed sweep once, skipped sweep zero. Notice failure cannot erase the deferred checkpoint. | File, `chat/persister.test.ts`, `db/open.test.ts`, `history/per-run-read.test.ts` and `engine/media-gc.test.ts`. DB retains the original durability result and the CLI observes it outside the store. |
| `chat/session-ink-mount.ts`, `render/tui/ink-renderer.ts`, `process/native-invocation.ts`, `process/invocation-registry.ts` and `run-core/run-resources.ts` | `renderer_failed`, `output_failed`, `background_failed`, `runtime_warning` (W), `cleanup_failed` (W), `process_fatal` (F). Separate loss of output from failure to draw. A stream error followed by its close counts once. Repeated health samples count each owner failure code once per registration. Fatal is reserved for the process termination hook. | File, `chat/session-ink-mount.test.ts` and `process/native-invocation.test.ts`. Controller and queue tests cover warning pressure and immediate fatal flush. Runtime owns restoration, output and exit precedence. No recursive writer warning. |

`engine/effect-retention.test.ts` exercises run and one-shot cleanup,
a failed resumed disclosure with a failed notice sink, an inactive
owner and a failed preview close. Report the original condition once,
including when a fallback cannot display the warning. The shared
teardown notice also covers MCP close. `commands/provider.test.ts`
distinguishes authentication from a response ending in error. The
key check keeps its existing receipt and exit code.

[Import checks](../../../../apps/cli/src/commands/import.test.ts)
distinguish an incomplete content check (`scan_incomplete`, W),
an authored literal that needs review (`snapshot_review`, W) and
a definition advisory (`authoring_advisory`, W). Import and export
previews are repeatable. Record after publication, without the checked
value, count or explanatory text. A direct run and file creation
check their authored definition at preparation. A repeated
[effort notice](../../../../apps/cli/src/chat/effort-notice.test.ts)
produces `effort_withheld` (W) only when issued.

The [draft publication check](../../../../apps/cli/src/authoring/workflow-tool.test.ts)
covers the shared save used by the wizard and the workflow tool.
Keep classifications in memory while the review can change. Emit
them once after verifying the published file identity. A separate
[correction check](../../../../apps/cli/src/authoring/draft.test.ts)
and the [private path](../../../../apps/cli/src/authoring/private-drafts.test.ts)
count each rejected model candidate once, including recovery, exhaustion
and incomplete output. A provider filter or failed stop remains
one provider occurrence. Local catalog read failures keep their storage
classification. Error projection transfers an existing observation only
for the same object inside the same command. The compiled controls
distinguish a missing input (`invocation_refused`) from an invalid
definition and an unwired tool (`validation_failed` in both `run`
and `import`). The `agent run` control exercises an invalid agent file.
All these validation refusals retain exit 2.

[Turn checks](../../../../apps/cli/src/diagnostics/stream.test.ts)
cover a truncated terminal, including the absence of an exception.
A second notification of that terminal cannot create another
`turn_failed`. An aborted turn alone stays quiet. The
[Active tab](../../../../apps/cli/src/history/active-source.test.ts)
and [run detail](../../../../apps/cli/src/history/run-detail-source.test.ts)
each count a continuous unreadable terminal outbox once. Both keep
polling and can report another outage after a successful read.

The handled model result in `commands/model-command-result.ts` uses the
same site mapping as `run.ts`. Provider lifecycle failures are observed
at `providers/provider-lifecycle.ts` for command and interactive callers.
The price override in `commands/models-route-pricing.ts` distinguishes
a failed registry from an invalid price. Malformed provider, model
and MCP arguments after admission also have a returned-result path.
The compiled controls exercise a bad provider name, pricing route
and list offset in human and JSON mode. For `mcp test` an invalid
stdio digest gives `invocation_refused`. A requested connection whose
program cannot be resolved gives `mcp_failed`. Waiting for explicit
permission to run a valid program is quiet. The connection and
attachment review ports also classify resolution errors before
returning the existing refusal. With a healthy authority store the
compiled cases include both attachment scopes (structured `stdio_unavailable`, exit 2) and a test
using an alternate operator config (exit 2). Consent pending on
a valid program stays quiet on either config path.

The [program gate](../../../../apps/cli/src/engine/mcp-consent-gate.ts)
records `mcp_consent_unreadable` (W) before displaying a warning.
The [connection review](../../../../apps/cli/src/mcp/registration-review.test.ts)
and [program approvals](../../../../apps/cli/src/mcp/program-approvals.test.ts)
also distinguish an unavailable log from an absent one. An approval
append failure or an unconfirmed withdrawal produces one
`mcp_consent_unconfirmed` (E), including any failed immediate readback.
Count each new explicit inspection separately. Do not report absent
grants, a normal refusal, a stale review or a later reapproval as
storage failures. The [withdrawal popup](../../../../apps/cli/src/popups/mcp-registration-editor.test.ts)
reconciles the log automatically. Only a later explicit retry starts
another inspection after a failed precheck or interrupted append.
The compiled `run` control checks the same pending decision as
`mcp test`. Waiting and declining keep the existing exit without
adding an invocation error.

The [instruction ledger](../../../../apps/cli/src/instructions/ledger.test.ts)
reports `instruction_approvals_unreadable` (W) once per continuous
outage on a reader. A healthy read, including an empty store, resets
it. [Chat startup](../../../../apps/cli/src/commands/chat-instruction-dispatch.test.ts)
exercises the warning with no model request. For each batch, approval,
notice or withdrawal report a capacity refusal as
`instruction_approvals_full` (W) or an unconfirmed write as
`instruction_approval_unconfirmed` (W). Stale comparisons, retained
notices and ordinary decisions remain quiet.

The OS adapter marks its opaque
error so a credential refusal does not count the same access twice.
The attachment, test, registration and credential commands in `commands/mcp-*.ts`
cover handled authority, access and custody failures. A pending cleanup
after a committed change is a separate warning. Do not count a cancelled
review as a storage failure. The compiled startup control compares both
human and JSON streams, exits and recording counts for a broken registry,
a malformed configuration and a failed MCP authority read. The
[credential test](../../../../apps/cli/src/secrets/keychain-diagnostics.test.ts)
compares the native mock's single failed call with the closed recording.
In the compiled comparison, an unreadable history file and a failed
provider import preserve the storage cause through their user-facing
wrappers. An invalid page and an invalid price file exercise separate
invocation and validation outcomes. An unavailable output pipe gives one
`output_failed` even when its native notification follows normal completion.
The diagnostic child alone gives pending stream callbacks a turn before
ordinary sealing. The deadline for finite shutdown stays unchanged.
See [native invocation](../../../../apps/cli/src/process/native-invocation.test.ts)
and the [compiled controls](../../../../tools/cli-bootstrap/diagnostics.mjs).
A newer row skipped by the [log reader](../../../../apps/cli/src/commands/logs.test.ts)
or [run details](../../../../apps/cli/src/history/run-detail-source.test.ts)
counts as one partial read per reported batch, independent of row count.

Silent readback mismatches in [custom providers](../../../../apps/cli/src/commands/provider-route-key.test.ts),
[network or stdio MCP](../../../../apps/cli/src/mcp/network-custody.test.ts)
and [keyed search](../../../../apps/cli/src/web/keyed-account.test.ts)
also have a credential owner. A pending cleanup has its own warning,
including interactive changes. The tests use synthetic stores.

The [service tests](../../../../apps/cli/src/diagnostics/service.test.ts)
exercise an interruption with and without a subsequent event. A break
in coverage persists independently of numeric losses.

### Admitted user actions and interrupted changes

- The [chat host](../../../../apps/cli/src/commands/chat.ts) projects
  handled command errors using the same closed mapping as command exit.
  Two separately requested reads can each fail. One failure rethrown
  after projection counts once. A missing project, an ordinary decision
  and an inactive host stay quiet. The
  [chat cases](../../../../apps/cli/src/commands/chat-auto-start-notice.test.ts)
  exercise `/workflows` and `/export`, an over-limit catalog and
  the budget checks. Count `budget_unverified` for a failed policy
  read, `budget_usage_unverified` for an unresolved usage check and
  `budget_exhausted` for a reached cap at submission. A composer can
  refuse before the serialized check. Cost display and a manual recheck
  are probes. Do not add an invocation error for the printed refusal.
- A live [Auto acceptance](../../../../apps/cli/src/chat/auto-acceptance.ts)
  read emits `auto_consent_unreadable` (W) once until a healthy read or
  publication. This is independent of requests to accept or withdraw.
  A healthy absence and an ordinary withdrawal are controls. See the
  [consent cases](../../../../apps/cli/src/chat/auto-risks-store.test.ts).
- Operator writes, startup mode, Auto and defaults share
  [config publication](../../../../apps/cli/src/config/write.ts).
  Distinguish `configuration_invalid`, `access_failed` and
  `configuration_unsaved` from `configuration_uncertain` (W) after
  publication. Keep stale comparisons and cancelled changes quiet.
  The [file cases](../../../../apps/cli/src/config/operator-state.test.ts)
  include failed rename and unconfirmed directory sync. A separate
  [model default case](../../../../apps/cli/src/chat/default-model-save.test.ts)
  covers failure to read the effective choice after saving.
- The [permissions cases](../../../../apps/cli/src/permissions/chat-permissions.test.ts)
  separate `approvals_unreadable` (W) from a failed allowlist read.
  Pruning and appending the decision batch can fail independently
  (`cleanup_failed` (W), `persistence_failed`). History loss does
  not change the current decision. The agent catalog surfaces a
  refused explicit read through `invocation_refused`.
- A settings change can suspend intake. Keep a coverage gap if the
  same recording continues after an interrupted switch. Do not replay
  incidents into a different recording. The
  [review and receipt](../../../../apps/cli/src/popups/diagnostics-session.test.ts)
  keep losses separate from the number of pending events, including
  when that number is zero.

### Report popups, settings and retained activity

Observe actions at their owner. A live popup can handle a failure
before the line handler sees it. Its displayed text is never evidence
for the recording. [Popup work](../../../../apps/cli/src/popups/popup-work.ts)
uses the same typed exit vocabulary as the command. Entered work can
also reject with a storage or file access failure. Preserve an earlier
classification of that object. Do not count an ordinary cancellation,
a stale review, a redraw or an empty list.

- [Interactive chat](../../../../apps/cli/src/commands/chat-auto-start-notice.test.ts)
  covers report opening after changes to the config and the cost
  store. Count one failure per requested read, including an unavailable
  budget snapshot before submission. [Export](../../../../apps/cli/src/popups/export-session.test.ts)
  rechecks the target and [cost](../../../../apps/cli/src/popups/cost-session.test.ts)
  rechecks held estimates before a confirmed write. Failed comparison
  reads and failed writes have distinct owners. Home
  [agents](../../../../apps/cli/src/popups/home-agents-session.test.ts)
  and [workflows](../../../../apps/cli/src/popups/home-workflows-session.test.ts)
  use `invocation_refused` for a refused scan. Agent display, doctor,
  context, skills and permissions surface handled faults in the same
  closed vocabulary. These actions do not infer a failed request from
  an optional capability being absent.
- [Activity restoration](../../../../apps/cli/src/chat/session-activity.test.ts)
  reports `history_partial` (W) once per damaged batch and `storage_failed`
  for an unavailable read. Live settlements use `persistence_failed`
  per failed operation even if the host shows only the first notice.
  Do not count old failures again on resume. The active context and
  pin owners also use `persistence_failed` for a failed change.
  [Skill persistence](../../../../apps/cli/src/skills/session.test.ts)
  counts failed idle commits at the store boundary, even when the
  instruction loader handles the failure. A failed skill withdrawal
  leaves the previous choice in effect.
- [History maintenance](../../../../apps/cli/src/popups/chat-history-session.test.ts)
  and [project archives](../../../../apps/cli/src/popups/operator-settings-session.test.ts)
  use `storage_failed` for a lock or storage error. Use one
  `history_refresh_failed` (W) if the operation committed and its
  connection or display could not be rechecked. No replay. Rejected
  stale choices and the smaller-group prompt are controls.
  [Rename](../../../../apps/cli/src/home/resume-popup.test.ts) keeps a
  busy writer separate from a changed name. A failed title permission
  change is distinct from a replaced review. Do not count the immediate
  refresh again.
- A confirmed [project permission change](../../../../apps/cli/src/web/page-permissions.test.ts)
  can fail in local storage. The owner preserves the original exception.
  A refused admission, revision conflict and a successful retry stay
  quiet. [Notes](../../../../apps/cli/src/popups/notes-session.test.ts)
  and [model proposals](../../../../apps/cli/src/notes/notes.test.ts)
  record a failed or uncertain save at the storage boundary. The
  tool outcome remains a separate observation. A failed
  save, unavailable read, partial read and uncertain write have
  distinct outcomes. Include the initial project binding, either
  unavailable scope and reads at export preparation and confirmation.
  A changed digest or declined review stays quiet, including the
  final check after staging. A separate cleanup failure can still
  make the write uncertain.
- A [clipboard delivery](../../../../apps/cli/src/render/clipboard.test.ts)
  failure uses `output_failed`. The [session owner](../../../../apps/cli/src/chat/session-control-writes.test.ts)
  and the clipboard can receive the same rejection. Count it once.
  A refused empty selection is not a write.
- During [Undo](../../../../apps/cli/src/undo/journal.test.ts), a missing
  or damaged copy is a storage failure. After reverse intent, an
  uncertain apply uses `write_uncertain` with unknown delivery. Keep
  changed-since and scope refusals quiet. A fresh unreadable path or
  a file in use reports one access failure per failed operation.
  The [popup](../../../../apps/cli/src/popups/undo-session.test.ts)
  separates failures loading, checking and saving the journal from a
  stale turn. The [journal](../../../../apps/cli/src/undo/journal.ts)
  records failed opens and capacity reads as storage failures, failed
  captures, directory checkpoints, settlement and notices as
  persistence failures. Count a failed
  [sweep](../../../../apps/cli/src/undo/sweep.ts) once per pass,
  independent of the number of candidates. A failed image or charge
  release after restoration warns separately. Both use `cleanup_failed`
  (W). A skipped pass, reaching a time or name budget and an excluded
  size are controls. Do not include a name, reference,
  destination, selection or content.

### Change scan and limits

The TypeScript syntax scan of the seven source roots went from 1,332 to
1,359 files, 2,039 to 2,088 catch clauses (907 to 914 without a binding)
and 332 to 337 property calls to `catch`. Both scans saw 101 `writeErr`
calls and zero direct console calls. Exclude test, spec and declaration
suffixes, test and fixture directories and `test-support.ts`. Count
syntax with the workspace TypeScript parser. Review returned errors,
callbacks, timers, protocol statuses and typed events separately.

The changes include private writer, recovery, review, input and
presentation code. Handling an invalid candidate, losing a recording
claim, rejecting an expired review, refusing a stale answer or reporting
a writer timeout must not recursively create incidents. Routine
availability checks, cancellation, language fallbacks, empty searches,
expected denials and display clipping are controls. A host that
suppresses an outcome without exposing any typed fact cannot be covered
by counting catch clauses. The CLI owners above remain responsible for
family-specific qualification. The register covers the classified sites,
not every possible exception in an SDK, operating system or child.
